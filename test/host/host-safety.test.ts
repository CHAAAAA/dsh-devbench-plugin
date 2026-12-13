/**
 * Host safety hardening regression tests (P0/P1 of the UX implementation contract):
 * task-kind restrictions, active-task delete guards, markRunning semantics,
 * expectedUpdatedAt conflicts, per-session task dedupe, and corrupt task storage
 * degradation.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import {
  configureRoot,
  createHarness,
  expectOk,
  initWorkspace,
  makeWorkspace,
} from './helpers.js'
import {
  createTask,
  readTasks,
  toTaskDto,
  updateTask,
} from '../../src/host/storage/tasks.js'
import { messages } from '../../src/host/messages/index.js'

function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms) })
}

async function createReq(harness: any, workspaceId: any, title: any) {
  const created = expectOk(await harness.request('POST', '/requirement/create', {
    workspaceId,
    title,
    body: '# ' + title + '\n',
  }))
  return created.requirement
}

async function setupPlainRequirement() {
  const harness = await createHarness([])
  const workspace = await makeWorkspace(harness.tempRoot, 'w1', 'Workspace 1')
  harness.addWorkspace(workspace)
  await configureRoot(harness, path.join(harness.tempRoot, 'requirements-root'))
  await initWorkspace(harness, 'w1')
  return { harness, workspace }
}

test('task cancel and retry reject requirement tasks with task-kind-mismatch', async function () {
  const harness = await createHarness([])
  try {
    const workspace = await makeWorkspace(harness.tempRoot, 'w1', 'Workspace 1')
    harness.addWorkspace(workspace)
    const running = await createTask({
      kind: 'requirement',
      status: 'running',
      workspaceId: 'w1',
      projectPath: workspace.path,
      requirementId: 'REQ-20261026-001',
      title: 'Requirement task',
    })
    const failed = await createTask({
      kind: 'requirement',
      status: 'failed',
      workspaceId: 'w1',
      projectPath: workspace.path,
      requirementId: 'REQ-20261026-002',
      title: 'Failed requirement task',
    })

    let response = await harness.request('POST', '/project/task/cancel', {
      workspaceId: 'w1',
      taskId: running.id,
    })
    assert.equal(response.status, 409)
    assert.equal(response.data.error.code, 'task-kind-mismatch')
    assert.equal(response.data.error.message, messages.projectTaskKindMismatch)

    response = await harness.request('POST', '/project/task/retry', {
      workspaceId: 'w1',
      taskId: failed.id,
    })
    assert.equal(response.status, 409)
    assert.equal(response.data.error.code, 'task-kind-mismatch')

    // Commit/review tasks keep their existing cancel/retry behaviour.
    const commitTask = await createTask({
      kind: 'commit',
      status: 'running',
      workspaceId: 'w1',
      projectPath: workspace.path,
    })
    response = await harness.request('POST', '/project/task/cancel', {
      workspaceId: 'w1',
      taskId: commitTask.id,
    })
    assert.equal(response.status, 200)
    assert.equal(response.data.value.task.status, 'cancelled')
  } finally {
    await harness.close()
  }
})

test('requirement delete is blocked while one of its tasks is active', async function () {
  const { harness } = await setupPlainRequirement()
  try {
    const requirement = await createReq(harness, 'w1', 'Delete Guard')
    const task = await createTask({
      kind: 'requirement',
      status: 'running',
      workspaceId: 'w1',
      projectPath: '/tmp/project',
      requirementId: requirement.id,
    })

    let response = await harness.request('POST', '/requirement/delete', {
      workspaceId: 'w1',
      id: requirement.id,
    })
    assert.equal(response.status, 409)
    assert.equal(response.data.error.code, 'requirement-task-active')
    assert.equal(response.data.error.message, messages.requirementTaskActive)
    expectOk(await harness.request('POST', '/requirement/get', {
      workspaceId: 'w1',
      id: requirement.id,
    }))

    await updateTask(task.id, 'w1', function () { return { status: 'succeeded' } })
    response = await harness.request('POST', '/requirement/delete', {
      workspaceId: 'w1',
      id: requirement.id,
    })
    const value = expectOk(response)
    assert.equal(value.deleted, true)
    assert.equal(value.filesPreserved, true)
  } finally {
    await harness.close()
  }
})

test('requirement execute honours markRunning:false and defaults to running', async function () {
  const { harness } = await setupPlainRequirement()
  try {
    const requirement = await createReq(harness, 'w1', 'Execute Semantics')
    let value = expectOk(await harness.request('POST', '/requirement/execute', {
      workspaceId: 'w1',
      id: requirement.id,
      markRunning: false,
    }))
    assert.equal(value.requirement.status, 'new')
    assert.equal(value.prompt.includes('Execute Semantics'), true)

    value = expectOk(await harness.request('POST', '/requirement/execute', {
      workspaceId: 'w1',
      id: requirement.id,
    }))
    assert.equal(value.requirement.status, 'running')

    const invalid = await harness.request('POST', '/requirement/execute', {
      workspaceId: 'w1',
      id: requirement.id,
      markRunning: 'yes',
    })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.data.error.code, 'bad-field')
  } finally {
    await harness.close()
  }
})

test('requirement save rejects stale expectedUpdatedAt and force bypasses it', async function () {
  const { harness } = await setupPlainRequirement()
  try {
    const requirement = await createReq(harness, 'w1', 'Conflict Guard')
    const detail = expectOk(await harness.request('POST', '/requirement/get', {
      workspaceId: 'w1',
      id: requirement.id,
    }))
    const firstUpdatedAt = detail.requirement.updatedAt
    await delay(20)

    let response = await harness.request('POST', '/requirement/save', {
      workspaceId: 'w1',
      id: requirement.id,
      title: 'Conflict Guard v2',
      expectedUpdatedAt: firstUpdatedAt,
    })
    let saved = expectOk(response)
    assert.equal(saved.requirement.title, 'Conflict Guard v2')
    assert.notEqual(saved.requirement.updatedAt, firstUpdatedAt)

    response = await harness.request('POST', '/requirement/save', {
      workspaceId: 'w1',
      id: requirement.id,
      body: '# stale overwrite\n',
      expectedUpdatedAt: firstUpdatedAt,
    })
    assert.equal(response.status, 409)
    assert.equal(response.data.error.code, 'requirement-conflict')
    assert.equal(response.data.error.message, messages.requirementConflict)

    response = await harness.request('POST', '/requirement/save', {
      workspaceId: 'w1',
      id: requirement.id,
      body: '# forced overwrite\n',
      expectedUpdatedAt: firstUpdatedAt,
      force: true,
    })
    saved = expectOk(response)
    assert.equal(saved.requirement.id, requirement.id)
    const finalDetail = expectOk(await harness.request('POST', '/requirement/get', {
      workspaceId: 'w1',
      id: requirement.id,
    }))
    assert.equal(finalDetail.body.includes('forced overwrite'), true)
  } finally {
    await harness.close()
  }
})

test('recordRequirementTask deduplicates concurrent reports of one session', async function () {
  const live = new Map()
  const harness = await createHarness([], {
    services: {
      agents: {
        get(sessionId) { return live.get(sessionId) || null },
      },
    },
  })
  try {
    const workspace = await makeWorkspace(harness.tempRoot, 'w1', 'Workspace 1')
    harness.addWorkspace(workspace)
    await configureRoot(harness, path.join(harness.tempRoot, 'requirements-root'))
    await initWorkspace(harness, 'w1')
    const requirement = await createReq(harness, 'w1', 'Dedupe Requirement')
    const sessionId = 'session-dedupe-1'
    live.set(sessionId, {
      status: 'running',
      whenIdle() { return new Promise(function () {}) },
    })
    expectOk(await harness.request('POST', '/requirement/link-session', {
      workspaceId: 'w1',
      id: requirement.id,
      sessionId,
    }))

    const responses = await Promise.all([
      harness.request('POST', '/requirement/execute/task', {
        workspaceId: 'w1', id: requirement.id, sessionId,
      }),
      harness.request('POST', '/requirement/execute/task', {
        workspaceId: 'w1', id: requirement.id, sessionId,
      }),
    ])
    assert.deepEqual(responses.map(function (item) { return item.status }), [200, 200])
    const ids = responses.map(function (item) {
      return item.data.value.task.id
    })
    assert.equal(ids[0], ids[1])
    const tasks = await readTasks()
    const matching = tasks.filter(function (task) { return task.sessionId === sessionId })
    assert.equal(matching.length, 1)
  } finally {
    await harness.close()
  }
})

test('project task endpoints degrade to 503 tasks-unavailable on corrupt task storage', async function () {
  const harness = await createHarness([], {
    async beforeApply(context) {
      await fsp.mkdir(context.configDir, { recursive: true })
      await fsp.writeFile(path.join(context.configDir, 'tasks.json'), '{not valid json')
    },
  })
  try {
    const workspace = await makeWorkspace(harness.tempRoot, 'w1', 'Workspace 1')
    harness.addWorkspace(workspace)

    let response = await harness.request('GET',
      '/project/tasks?workspaceId=' + encodeURIComponent('w1'))
    assert.equal(response.status, 503)
    assert.equal(response.data.error.code, 'tasks-unavailable')
    assert.equal(response.data.error.message, messages.tasksUnavailable)

    response = await harness.request('GET',
      '/project/overview?workspaceId=' + encodeURIComponent('w1'))
    assert.equal(response.status, 503)
    assert.equal(response.data.error.code, 'tasks-unavailable')

    // /state stays tolerant and reports no task indicators instead of failing.
    const state = expectOk(await harness.request('GET', '/state'))
    assert.equal(state.workspaces.length, 1)
    assert.equal(state.workspaces[0].activeTaskCount, 0)

    const file = path.join(harness.configDir, 'tasks.json')
    const base = { id: 'legacy-task', kind: 'commit', status: 'succeeded' }
    const stringFields = [
      'workspaceId', 'projectPath', 'projectTitle', 'title', 'sessionId', 'prompt', 'diffText',
      'baseHead', 'fingerprint', 'proposedMessage', 'commitHash', 'commitShort', 'commitSubject',
      'reviewFile', 'worktreePath', 'worktreeBranch', 'requirementId', 'error', 'createdAt', 'updatedAt',
    ]
    const nullableFields = Object.fromEntries(
      stringFields.concat(['changedFiles', 'pushed', 'reviewTarget']).map(function (field) { return [field, null] }),
    )
    // Both legacy array storage and omitted/null optional fields retain their DTO defaults.
    for (const payload of [[base], { version: 1, tasks: [{ ...base, ...nullableFields }] }]) {
      const text = JSON.stringify(payload)
      await fsp.writeFile(file, text)
      const [stored] = await readTasks()
      const dto = toTaskDto(stored)
      for (const field of stringFields) {
        if (field !== 'prompt' && field !== 'diffText') assert.equal(dto[field], '')
      }
      assert.deepEqual(dto.changedFiles, [])
      assert.equal(dto.pushed, false)
      assert.equal(dto.reviewTarget, 'commit')
      assert.equal(await fsp.readFile(file, 'utf8'), text)
    }
    const valid = {
      ...base,
      ...Object.fromEntries(stringFields.map(function (field) { return [field, 'value'] })),
      workspaceId: 'w1', changedFiles: ['src/file.ts'], pushed: true, reviewTarget: 'uncommitted',
    }
    await fsp.writeFile(file, JSON.stringify({ version: 1, tasks: [valid] }))
    assert.deepEqual(await readTasks(), [valid])
    const taskDto = expectOk(await harness.request('GET', '/project/tasks?workspaceId=w1')).tasks[0]
    assert.equal(taskDto.reviewTarget, 'uncommitted')
    assert.equal(taskDto.pushed, true)
    assert.deepEqual(taskDto.changedFiles, ['src/file.ts'])

    const invalidFields: Array<Record<string, unknown>> = stringFields.map(function (field) { return { [field]: 123 } })
    invalidFields.push(
      { changedFiles: 'file.ts' }, { changedFiles: ['file.ts', 123] }, { changedFiles: [null] },
      { pushed: 'false' }, { pushed: 0 }, { reviewTarget: '' }, { reviewTarget: 'other' },
    )
    for (const fields of invalidFields) {
      const text = JSON.stringify({ version: 1, tasks: [{ ...base, workspaceId: 'w1', ...fields }] })
      await fsp.writeFile(file, text)
      await assert.rejects(readTasks(), { status: 500, code: 'tasks-corrupt' })
      const failed = await harness.request('GET', '/project/tasks?workspaceId=w1')
      assert.equal(failed.status, 503)
      assert.equal(failed.data.error.code, 'tasks-unavailable')
      assert.equal(failed.data.error.message, messages.tasksUnavailable)
      assert.equal(await fsp.readFile(file, 'utf8'), text)
    }
  } finally {
    await harness.close()
  }
})
