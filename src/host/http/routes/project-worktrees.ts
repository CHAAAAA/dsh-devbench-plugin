/** Project worktree listing and the DSH-native worktree creation prompt. */
import {
  buildProjectWorktreeCreatePrompt,
  ensureProjectWorktreeSession,
  listProjectWorktrees,
  openProjectWorktree,
} from '../../services/project-worktrees.js'
import { readStringField } from '../body.js'

export const projectWorktreeRoutes = []

function workspaceIdFromQuery(context) {
  return context.url.searchParams.get('workspaceId') || ''
}

projectWorktreeRoutes.push({
  method: 'GET',
  path: '/project/worktrees',
  async handle(context) {
    return listProjectWorktrees(context.ctx, workspaceIdFromQuery(context))
  },
})

projectWorktreeRoutes.push({
  method: 'POST',
  path: '/project/worktree/create',
  async handle(context) {
    const body = await context.readBody()
    const workspaceId = readStringField(body, 'workspaceId', { required: true })
    const base = Object.prototype.hasOwnProperty.call(body, 'base')
      ? readStringField(body, 'base', { allowEmpty: true, trim: true, maxLength: 200 })
      : ''
    const name = Object.prototype.hasOwnProperty.call(body, 'name')
      ? readStringField(body, 'name', { allowEmpty: true, trim: true, maxLength: 100 })
      : ''
    return buildProjectWorktreeCreatePrompt(context.ctx, workspaceId, base, name)
  },
})

projectWorktreeRoutes.push({
  method: 'POST',
  path: '/project/worktree/open',
  async handle(context) {
    const body = await context.readBody()
    return openProjectWorktree(context.ctx,
      readStringField(body, 'workspaceId', { required: true }),
      readStringField(body, 'path', { required: true }),
      readStringField(body, 'target', { required: true }))
  },
})

projectWorktreeRoutes.push({
  method: 'POST',
  path: '/project/worktree/session',
  async handle(context) {
    const body = await context.readBody()
    return ensureProjectWorktreeSession(context.ctx,
      readStringField(body, 'workspaceId', { required: true }),
      readStringField(body, 'path', { required: true }),
      readStringField(body, 'sessionId', { required: true }))
  },
})
