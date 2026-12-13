/**
 * Requirement worktree preference after the plugin stopped owning worktrees:
 * the flag persists, execution injects the native `enter_worktree` instruction,
 * and the removed worktree routes are gone.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  configureRoot,
  createHarness,
  expectOk,
  initWorkspace,
  makeWorkspace,
} from './helpers.js'

async function setupWorkspace() {
  const harness = await createHarness([])
  const workspace = await makeWorkspace(harness.tempRoot, 'w1', 'Isolated Project')
  harness.addWorkspace(workspace)
  await configureRoot(harness, path.join(harness.tempRoot, 'requirements-root'))
  await initWorkspace(harness, 'w1')
  return { harness, workspace }
}

async function createIsolatedRequirement(harness, title = 'Isolated Task') {
  const created = expectOk(await harness.request('POST', '/requirement/create', {
    workspaceId: 'w1',
    title: title,
    body: '# ' + title + '\n',
    worktree: true,
  }))
  return created.requirement
}

test('worktree preference persists without a plugin worktree description', async function () {
  const { harness } = await setupWorkspace()
  try {
    const requirement = await createIsolatedRequirement(harness)
    assert.equal(requirement.worktree, true)
    assert.match(requirement.id, /^REQ-\d{8}-\d{3,}$/)

    const detail = expectOk(await harness.request('POST', '/requirement/get', {
      workspaceId: 'w1',
      id: requirement.id,
    }))
    assert.equal(detail.requirement.worktree, true)
    assert.equal(Object.prototype.hasOwnProperty.call(detail, 'worktree'), false)

    const plain = expectOk(await harness.request('POST', '/requirement/create', {
      workspaceId: 'w1',
      title: 'Plain Task',
      body: '# Plain Task\n',
    }))
    assert.equal(plain.requirement.worktree, false)

    const invalid = await harness.request('POST', '/requirement/create', {
      workspaceId: 'w1',
      title: 'Bad Flag',
      worktree: 'yes',
    })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.data.error.code, 'bad-field')

    const state = expectOk(await harness.request('GET', '/state'))
    assert.equal(Object.prototype.hasOwnProperty.call(state.config, 'worktreeRoot'), false)
    assert.equal(Object.prototype.hasOwnProperty.call(state.config, 'defaultWorktreeRoot'), false)
  } finally {
    await harness.close()
  }
})

test('execute injects the native worktree instruction only when enabled', async function () {
  const { harness } = await setupWorkspace()
  try {
    const requirement = await createIsolatedRequirement(harness)
    const executed = expectOk(await harness.request('POST', '/requirement/execute', {
      workspaceId: 'w1',
      id: requirement.id,
      markRunning: false,
    }))
    assert.equal(typeof executed.prompt, 'string')
    assert.equal(executed.prompt.includes('enter_worktree'), true)
    assert.equal(executed.prompt.includes('不要退回主工作区'), true)
    assert.equal(Object.prototype.hasOwnProperty.call(executed, 'cwd'), false)
    assert.equal(Object.prototype.hasOwnProperty.call(executed, 'worktree'), false)

    expectOk(await harness.request('POST', '/requirement/worktree', {
      workspaceId: 'w1',
      id: requirement.id,
      enabled: false,
    }))
    const plain = expectOk(await harness.request('POST', '/requirement/execute', {
      workspaceId: 'w1',
      id: requirement.id,
      markRunning: false,
    }))
    assert.equal(plain.prompt.includes('enter_worktree'), false)

    const enabled = expectOk(await harness.request('POST', '/requirement/worktree', {
      workspaceId: 'w1',
      id: requirement.id,
      enabled: true,
    }))
    assert.equal(enabled.requirement.worktree, true)
    assert.equal(Object.prototype.hasOwnProperty.call(enabled, 'worktree'), false)
  } finally {
    await harness.close()
  }
})

test('removed worktree routes answer 404', async function () {
  const { harness } = await setupWorkspace()
  try {
    const requirement = await createIsolatedRequirement(harness)
    const removed = [
      ['GET', '/project/worktree/changes?workspaceId=w1&id=' + requirement.id],
      ['POST', '/project/worktree/remove'],
      ['POST', '/project/worktree/prune'],
      ['POST', '/requirement/worktree/remove'],
      ['POST', '/requirement/worktree/reveal'],
    ]
    for (const [method, url] of removed) {
      const result = await harness.request(method, url, {
        workspaceId: 'w1', id: requirement.id,
      })
      assert.equal(result.status, 404, method + ' ' + url)
      assert.equal(result.data.error.code, 'unknown-route')
    }
  } finally {
    await harness.close()
  }
})
