/** Read-only project worktree listing and the DSH-native creation prompt. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import {
  createHarness,
  expectOk,
  makeWorkspace,
} from './helpers.js'
import { git, makeGitProject } from './project-helpers.js'

test('lists the main checkout and linked worktrees with branch, HEAD and status', async function () {
  const harness = await createHarness([])
  const project = await makeGitProject(harness, { commits: 2, title: 'Worktree Project' })
  try {
    const linkedPath = path.join(harness.tempRoot, 'linked-worktree')
    await git(project.projectPath, ['worktree', 'add', '-q', '-b', 'feature', linkedPath])
    await fsp.writeFile(path.join(linkedPath, 'dirty.txt'), 'pending\n')

    const data = expectOk(await harness.request('GET',
      '/project/worktrees?workspaceId=' + encodeURIComponent(project.workspaceId)))
    assert.equal(data.git.available, true)
    assert.equal(data.git.initialized, true)
    assert.equal(data.worktrees.length, 2)
    const main = data.worktrees.find(function (item) { return item.isProject === true })
    const linked = data.worktrees.find(function (item) { return item.isProject !== true })
    assert.equal(main.path, await fsp.realpath(project.projectPath))
    assert.equal(main.branch, data.currentBranch)
    assert.equal(main.exists, true)
    assert.equal(main.head.length > 0, true)
    assert.equal(main.headShort.length, 8)
    assert.equal(main.statusKnown, true)
    assert.equal(main.dirty, 0)
    assert.equal(linked.branch, 'feature')
    assert.equal(linked.path, await fsp.realpath(linkedPath))
    assert.equal(linked.exists, true)
    assert.equal(linked.detached, false)
    assert.equal(linked.locked, false)
    assert.equal(linked.prunable, false)
    assert.equal(linked.statusKnown, true)
    assert.equal(linked.dirty, 1)
    assert.equal(linked.subject, 'commit 2')
    assert.equal(linked.committedAt.length > 0, true)
    assert.equal(data.branches.includes('feature'), true)
    assert.equal(data.branches.includes(data.currentBranch), true)
  } finally {
    await harness.close()
  }
})

test('a non-Git project reports uninitialized worktrees instead of failing', async function () {
  const harness = await createHarness([])
  const workspace = await makeWorkspace(harness.tempRoot, 'w1', 'Plain Workspace')
  harness.addWorkspace(workspace)
  try {
    const data = expectOk(await harness.request('GET', '/project/worktrees?workspaceId=w1'))
    assert.equal(data.git.initialized, false)
    assert.equal(data.currentBranch, '')
    assert.deepEqual(data.branches, [])
    assert.deepEqual(data.worktrees, [])
  } finally {
    await harness.close()
  }
})

test('worktree creation returns a prompt for the DSH enter_worktree tool', async function () {
  const harness = await createHarness([])
  const project = await makeGitProject(harness, { commits: 1, title: 'Prompt Project' })
  try {
    const created = expectOk(await harness.request('POST', '/project/worktree/create', {
      workspaceId: project.workspaceId,
      base: 'master',
      name: 'fix-login-retry',
    }))
    assert.equal(created.workspaceId, project.workspaceId)
    assert.equal(created.prompt.includes('enter_worktree'), true)
    assert.equal(created.prompt.includes('基础分支或提交：master'), true)
    assert.equal(created.prompt.includes('fix-login-retry'), true)
    assert.equal(created.prompt.includes('不要使用 git worktree add'), true)

    const plain = expectOk(await harness.request('POST', '/project/worktree/create', {
      workspaceId: project.workspaceId,
    }))
    assert.equal(plain.prompt.includes('不要传入 name'), true)
    assert.equal(plain.prompt.includes('不要传入 from'), true)

    const duplicate = await harness.request('POST', '/project/worktree/create', {
      workspaceId: project.workspaceId,
      name: 'master',
    })
    assert.equal(duplicate.status, 409)
    assert.equal(duplicate.data.error.code, 'worktree-branch-exists')

    const missing = await harness.request('POST', '/project/worktree/create', {
      workspaceId: project.workspaceId,
      base: 'no-such-branch',
    })
    assert.equal(missing.status, 400)
    assert.equal(missing.data.error.code, 'worktree-base-missing')

    const invalidName = await harness.request('POST', '/project/worktree/create', {
      workspaceId: project.workspaceId,
      name: 'Bad Name',
    })
    assert.equal(invalidName.status, 400)
    assert.equal(invalidName.data.error.code, 'bad-worktree-name')

    const invalidBase = await harness.request('POST', '/project/worktree/create', {
      workspaceId: project.workspaceId,
      base: '-bad',
    })
    assert.equal(invalidBase.status, 400)
    assert.equal(invalidBase.data.error.code, 'bad-worktree-base')
  } finally {
    await harness.close()
  }
})

test('opening a worktree only accepts registered checkouts and known targets', async function () {
  const harness = await createHarness([])
  const project = await makeGitProject(harness, { commits: 1, title: 'Open Project' })
  try {
    const linkedPath = path.join(harness.tempRoot, 'open-worktree')
    await git(project.projectPath, ['worktree', 'add', '-q', '-b', 'open-feature', linkedPath])
    const registered = await fsp.realpath(linkedPath)

    const badTarget = await harness.request('POST', '/project/worktree/open', {
      workspaceId: project.workspaceId,
      path: registered,
      target: 'unknown',
    })
    assert.equal(badTarget.status, 400)
    assert.equal(badTarget.data.error.code, 'bad-open-target')

    const unknown = await harness.request('POST', '/project/worktree/open', {
      workspaceId: project.workspaceId,
      path: path.join(harness.tempRoot, 'not-a-worktree'),
      target: 'system',
    })
    assert.equal(unknown.status, 404)
    assert.equal(unknown.data.error.code, 'worktree-not-found')

    const outside = await fsp.mkdtemp(path.join(harness.tempRoot, 'outside-'))
    const notRegistered = await harness.request('POST', '/project/worktree/open', {
      workspaceId: project.workspaceId,
      path: outside,
      target: 'system',
    })
    assert.equal(notRegistered.status, 404)
    assert.equal(notRegistered.data.error.code, 'worktree-not-found')
  } finally {
    await harness.close()
  }
})

test('a worktree session is pinned to its checkout directory', async function () {
  const setCalls = []
  let agent = null
  const agents = {
    get(id) {
      return id === 'session-worktree' ? agent : undefined
    },
  }
  let currentCwd = ''
  const workingDirectory = {
    get() { return currentCwd },
    async set(agent, path) {
      setCalls.push(path)
      currentCwd = path
      return path
    },
  }
  const harness = await createHarness([], { services: { agents, workingDirectory } })
  const project = await makeGitProject(harness, { commits: 1, title: 'Session Project' })
  currentCwd = project.projectPath
  agent = { session: { header: { cwd: project.projectPath } } }
  try {
    const linkedPath = path.join(harness.tempRoot, 'session-worktree')
    await git(project.projectPath, ['worktree', 'add', '-q', '-b', 'session-feature', linkedPath])
    const real = await fsp.realpath(linkedPath)

    const pinned = expectOk(await harness.request('POST', '/project/worktree/session', {
      workspaceId: project.workspaceId,
      path: real,
      sessionId: 'session-worktree',
    }))
    assert.deepEqual(pinned, { cwd: real, changed: true })
    assert.deepEqual(setCalls, [real])

    const again = expectOk(await harness.request('POST', '/project/worktree/session', {
      workspaceId: project.workspaceId,
      path: real,
      sessionId: 'session-worktree',
    }))
    assert.deepEqual(again, { cwd: real, changed: false })
    assert.deepEqual(setCalls, [real])

    const missing = await harness.request('POST', '/project/worktree/session', {
      workspaceId: project.workspaceId,
      path: real,
      sessionId: 'session-unknown',
    })
    assert.equal(missing.status, 409)
    assert.equal(missing.data.error.code, 'session-agent-missing')

  } finally {
    await harness.close()
  }
})

test('worktree creation rejects a non-Git project', async function () {
  const harness = await createHarness([])
  const workspace = await makeWorkspace(harness.tempRoot, 'w1', 'Plain Workspace')
  harness.addWorkspace(workspace)
  try {
    const response = await harness.request('POST', '/project/worktree/create', {
      workspaceId: 'w1',
    })
    assert.equal(response.status, 400)
    assert.equal(response.data.error.code, 'worktree-not-git')
  } finally {
    await harness.close()
  }
})
