/**
 * Project worktrees: a read-only listing of every Git worktree of a project and
 * the prompt that starts DSH-native worktree creation in a new session.
 *
 * The plugin never runs `git worktree add/remove`: creation goes through DSH's
 * `enter_worktree` tool, so DSH owns the branch, directory, cleanup, and
 * restoration. Here we only read `git worktree list` and per-checkout Git state.
 */
import { promises as fsp } from 'node:fs'
import type * as Api from '../../shared/api-types.js'
import type { HostContext } from '../context.js'
import { apiError } from '../errors.js'
import { messages } from '../messages/index.js'
import { assertGitRoot, runGit } from '../integrations/git.js'
import { openProjectDirectory } from '../platform/open.js'
import { buildWorktreeCreatePrompt } from '../prompts/project.js'
import { requireProject } from './projects.js'

interface ParsedWorktree {
  path: string
  head: string
  branch: string
  detached: boolean
  bare: boolean
  locked: boolean
  prunable: boolean
}

function parseWorktreeList(text: string): ParsedWorktree[] {
  const entries: ParsedWorktree[] = []
  let current: ParsedWorktree | null = null
  for (const raw of text.split('\0')) {
    const line = raw.replace(/\r?\n$/, '')
    if (line.length === 0) continue
    if (line.startsWith('worktree ')) {
      current = {
        path: line.slice('worktree '.length),
        head: '',
        branch: '',
        detached: false,
        bare: false,
        locked: false,
        prunable: false,
      }
      entries.push(current)
      continue
    }
    if (current === null) continue
    if (line.startsWith('HEAD ')) current.head = line.slice('HEAD '.length).trim()
    else if (line.startsWith('branch ')) {
      const ref = line.slice('branch '.length).trim()
      const prefix = 'refs/heads/'
      current.branch = ref.startsWith(prefix) ? ref.slice(prefix.length) : ref
    } else if (line === 'detached') current.detached = true
    else if (line === 'bare') current.bare = true
    else if (line.startsWith('locked')) current.locked = true
    else if (line.startsWith('prunable')) current.prunable = true
  }
  return entries
}

function shortHash(value: string) {
  return value.length > 8 ? value.slice(0, 8) : value
}

/** One checkout's status, last commit subject and commit time; failures stay unknown. */
async function readCheckoutState(entry: ParsedWorktree) {
  const [status, log] = await Promise.all([
    runGit(entry.path, ['status', '--porcelain'], { timeout: 10000 }),
    runGit(entry.path, ['log', '-1', '--pretty=format:%s%x1f%ad', '--date=iso'], { timeout: 10000 }),
  ])
  let dirty = 0
  let statusKnown = false
  if (status.code === 0) {
    statusKnown = true
    dirty = status.stdout.split(/\r?\n/).filter(function (line) {
      return line.trim().length > 0
    }).length
  }
  let subject = ''
  let committedAt = ''
  if (log.code === 0) {
    const separator = log.stdout.indexOf('\u001f')
    subject = (separator >= 0 ? log.stdout.slice(0, separator) : log.stdout).trim()
    committedAt = separator >= 0 ? log.stdout.slice(separator + 1).trim() : ''
  }
  return { dirty, statusKnown, subject, committedAt }
}

async function existsAsDirectory(target) {
  try {
    const stat = await fsp.stat(target)
    return stat.isDirectory()
  } catch {
    return false
  }
}

/**
 * List every Git worktree of one project with its directory, branch, HEAD and
 * working-tree state. A non-Git project reports `initialized: false` instead of
 * failing; malformed or missing checkouts stay in the list as `exists: false`.
 */
export async function listProjectWorktrees(ctx: HostContext, workspaceId: string): Promise<Api.ProjectWorktrees> {
  const current = await requireProject(ctx, workspaceId)
  const unavailable: Api.ProjectWorktrees = {
    git: { available: true, initialized: false },
    currentBranch: '',
    branches: [],
    worktrees: [],
  }
  let gitRoot
  try {
    gitRoot = await assertGitRoot(current.canonicalPath)
  } catch {
    return unavailable
  }
  const listed = await runGit(gitRoot.root, ['worktree', 'list', '--porcelain', '-z'])
  if (listed.code !== 0) {
    return unavailable
  }
  const [branchResult, currentResult] = await Promise.all([
    runGit(gitRoot.root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads']),
    runGit(gitRoot.root, ['symbolic-ref', '--short', '-q', 'HEAD']),
  ])
  const branches = branchResult.code === 0
    ? branchResult.stdout.split(/\r?\n/).map(function (line) { return line.trim() })
      .filter(function (line) { return line.length > 0 }).slice(0, 200)
    : []
  const entries = parseWorktreeList(listed.stdout)
  const worktrees = await Promise.all(entries.map(async function (entry) {
    const exists = await existsAsDirectory(entry.path)
    let state = { dirty: 0, statusKnown: false, subject: '', committedAt: '' }
    if (exists === true && entry.bare === false) {
      try {
        state = await readCheckoutState(entry)
      } catch {
        // Keep the checkout listed even when its Git state cannot be read.
      }
    }
    return {
      path: entry.path,
      branch: entry.branch,
      head: entry.head,
      headShort: shortHash(entry.head),
      detached: entry.detached === true,
      bare: entry.bare === true,
      locked: entry.locked === true,
      prunable: entry.prunable === true,
      isProject: entry.path === current.canonicalPath,
      exists,
      statusKnown: state.statusKnown,
      dirty: state.dirty,
      subject: state.subject,
      committedAt: state.committedAt,
    }
  }))
  worktrees.sort(function (left, right) {
    if (left.isProject !== right.isProject) return left.isProject ? -1 : 1
    return (left.branch || left.path).localeCompare(right.branch || right.path)
  })
  return {
    git: { available: true, initialized: true },
    currentBranch: currentResult.code === 0 ? currentResult.stdout.trim() : '',
    branches,
    worktrees,
  }
}

function requireGitProject() {
  return apiError(400, 'worktree-not-git', messages.worktreeNotGit)
}

function validateBase(value: string) {
  // `from` accepts a local revision; reject values that could smuggle prompt text.
  if (value.length > 200 || /\s/.test(value) || value.startsWith('-') || value.includes('..')) {
    throw apiError(400, 'bad-worktree-base', messages.worktreeBaseInvalid)
  }
}

async function validateName(projectRoot: string, name: string) {
  if (name.length > 100) throw apiError(400, 'bad-worktree-name', messages.worktreeNameInvalid)
  const checked = await runGit(projectRoot, ['check-ref-format', '--branch', name])
  if (checked.code !== 0) throw apiError(400, 'bad-worktree-name', messages.worktreeNameInvalid)
  const existing = await runGit(projectRoot, ['show-ref', '--verify', '--quiet', 'refs/heads/' + name])
  if (existing.code === 0) throw apiError(409, 'worktree-branch-exists', messages.worktreeBranchExists)
}

function optionalService(ctx: HostContext, name: string): any {
  if (typeof ctx.get !== 'function') return null
  return ctx.get(name) || null
}

/** Canonical path of one checkout Git still registers for this project. */
async function registeredWorktreePath(
  ctx: HostContext,
  workspaceId: string,
  pathInput: string,
): Promise<string> {
  const current = await requireProject(ctx, workspaceId)
  let gitRoot
  try {
    gitRoot = await assertGitRoot(current.canonicalPath)
  } catch {
    throw requireGitProject()
  }
  const requested = typeof pathInput === 'string' ? pathInput.trim() : ''
  if (requested.length === 0) throw apiError(400, 'bad-field', messages.invalidField + ': path')
  let real = ''
  try {
    real = await fsp.realpath(requested)
  } catch {
    throw apiError(404, 'worktree-not-found', messages.worktreeNotFound)
  }
  const listed = await runGit(gitRoot.root, ['worktree', 'list', '--porcelain', '-z'])
  if (listed.code !== 0) throw apiError(404, 'worktree-not-found', messages.worktreeNotFound)
  for (const entry of parseWorktreeList(listed.stdout)) {
    if (await existsAsDirectory(entry.path) === false) continue
    try {
      if (await fsp.realpath(entry.path) === real) return real
    } catch {
      // An unreadable checkout cannot be opened or used as a session directory.
    }
  }
  throw apiError(404, 'worktree-not-found', messages.worktreeNotFound)
}

/**
 * Open one registered worktree directory in the OS file manager, VS Code, or
 * iTerm. Only checkouts that Git still registers for this project are accepted.
 */
export async function openProjectWorktree(
  ctx: HostContext,
  workspaceId: string,
  pathInput: string,
  target: string,
): Promise<{ opened: boolean; target: string }> {
  const real = await registeredWorktreePath(ctx, workspaceId, pathInput)
  await openProjectDirectory(real, target)
  return { opened: true, target: target }
}

/**
 * Pin a just-created session's working directory to a registered worktree.
 * The client creates the session with that cwd, but the Host verifies the live
 * Agent's header and moves it when it differs, so a worktree session never
 * silently keeps the project checkout as its working directory.
 */
export async function ensureProjectWorktreeSession(
  ctx: HostContext,
  workspaceId: string,
  pathInput: string,
  sessionInput: string,
): Promise<Api.WorktreeSessionResult> {
  const real = await registeredWorktreePath(ctx, workspaceId, pathInput)
  const sessionId = typeof sessionInput === 'string' ? sessionInput.trim() : ''
  if (sessionId.length === 0) throw apiError(400, 'bad-field', messages.invalidField + ': sessionId')
  const agents = optionalService(ctx, 'agents')
  const agent = agents !== null && typeof agents.get === 'function' ? agents.get(sessionId) : null
  if (agent === null || agent === undefined) {
    throw apiError(409, 'session-agent-missing', messages.sessionAgentMissing)
  }
  const header = agent.session && agent.session.header ? agent.session.header : {}
  const workingDirectory = optionalService(ctx, 'workingDirectory')
  const current = workingDirectory !== null && typeof workingDirectory.get === 'function'
    ? workingDirectory.get(agent.session)
    : (typeof header.cwd === 'string' ? header.cwd : '')
  if (current === real) return { cwd: real, changed: false }
  if (workingDirectory === null || typeof workingDirectory.set !== 'function') {
    throw apiError(500, 'working-directory-unavailable', messages.workingDirectoryUnavailable)
  }
  let next = real
  try {
    next = await workingDirectory.set(agent, real)
  } catch {
    throw apiError(500, 'working-directory-unavailable', messages.workingDirectoryUnavailable)
  }
  return { cwd: next, changed: next !== current }
}

/**
 * Build the prompt that asks the Agent to create and enter a worktree with
 * DSH's native `enter_worktree` tool, then return the session's first message.
 */
export async function buildProjectWorktreeCreatePrompt(
  ctx: HostContext,
  workspaceId: string,
  baseInput?: string,
  nameInput?: string,
): Promise<Api.WorktreeCreatePrompt> {
  const current = await requireProject(ctx, workspaceId)
  let gitRoot
  try {
    gitRoot = await assertGitRoot(current.canonicalPath)
  } catch {
    throw requireGitProject()
  }
  const base = typeof baseInput === 'string' ? baseInput.trim() : ''
  const name = typeof nameInput === 'string' ? nameInput.trim() : ''
  if (base.length > 0) {
    validateBase(base)
    const resolved = await runGit(gitRoot.root,
      ['rev-parse', '--verify', '--quiet', base + '^{commit}'])
    if (resolved.code !== 0) throw apiError(400, 'worktree-base-missing', messages.worktreeBaseMissing)
  }
  if (name.length > 0) {
    await validateName(gitRoot.root, name)
  }
  return {
    prompt: buildWorktreeCreatePrompt({ base, name }),
    workspaceId: current.workspace.id,
  }
}
