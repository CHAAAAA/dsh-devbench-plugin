/** State, config, root-open, and workspace-initialize routes. */
import path from 'node:path'
import {
  DEFAULT_COMMIT_PROMPT_TEMPLATE,
  DEFAULT_DISCUSSION_PROMPT_TEMPLATE,
  DEFAULT_ORGANIZE_PROMPT_TEMPLATE,
  DEFAULT_PROMPT_TEMPLATE,
  DEFAULT_REVIEW_PROMPT_TEMPLATE,
} from '../../constants.js'
import { apiError } from '../../errors.js'
import { messages } from '../../messages/index.js'
import { buildState } from '../../services/state.js'
import { customCommandErrorText, parseCustomCommands, syncCustomCommands } from '../../services/commands.js'
import { requireRoot, updateConfig } from '../../storage/config.js'
import {
  ensureMetaDirectory,
  ensureRootDirectory,
  ensureWorkspaceFolder,
} from '../../storage/workspaces.js'
import { openInSystem } from '../../platform/open.js'
import { readStringField } from '../body.js'
import { findWorkspace } from './common.js'

export const configRoutes: any[] = [
  {
    method: 'GET',
    path: '/state',
    async handle(context) {
      return buildState(context.ctx, context.config)
    },
  },
  {
    method: 'GET',
    path: '/config',
    async handle(context) {
      return context.config
    },
  },
  {
    method: 'POST',
    path: '/config',
    async handle(context) {
      const body = await context.readBody()
      const next = await updateConfig(async function (current) {
        const value = { ...current }
        if (Object.prototype.hasOwnProperty.call(body, 'rootDir')) {
          let root = readStringField(body, 'rootDir', { allowEmpty: true, trim: true, maxLength: 4096 })
          if (root.length > 0) {
            if (path.isAbsolute(root) === false) throw apiError(400, 'bad-root', messages.badRoot)
            root = path.resolve(root)
            await ensureRootDirectory(root)
            await ensureMetaDirectory(root)
            value.rootDir = root
          } else {
            value.rootDir = ''
          }
        }
        if (Object.prototype.hasOwnProperty.call(body, 'promptTemplate')) {
          const template = readStringField(body, 'promptTemplate', { allowEmpty: true })
          const trimmed = template.trim()
          value.promptTemplate = trimmed.length === 0 || template === DEFAULT_PROMPT_TEMPLATE ? '' : template
        }
        if (Object.prototype.hasOwnProperty.call(body, 'reviewPromptTemplate')) {
          const template = readStringField(body, 'reviewPromptTemplate', { allowEmpty: true })
          const trimmed = template.trim()
          const isDefault = trimmed.length === 0 || trimmed === DEFAULT_REVIEW_PROMPT_TEMPLATE
          if (isDefault === false && trimmed.includes('{taskId}') === false) {
            throw apiError(400, 'bad-review-template', messages.badReviewTemplate)
          }
          value.reviewPromptTemplate = isDefault ? '' : template
        }
        if (Object.prototype.hasOwnProperty.call(body, 'commitPromptTemplate')) {
          const template = readStringField(body, 'commitPromptTemplate', { allowEmpty: true })
          const trimmed = template.trim()
          const isDefault = trimmed.length === 0 || trimmed === DEFAULT_COMMIT_PROMPT_TEMPLATE
          const required = ['{taskId}', '{changedFiles}', '{diffText}']
          const missing = required.some(function (token) {
            return trimmed.includes(token) === false
          })
          if (isDefault === false && missing) {
            throw apiError(400, 'bad-commit-template', messages.badCommitPromptTemplate)
          }
          value.commitPromptTemplate = isDefault ? '' : template
        }
        if (Object.prototype.hasOwnProperty.call(body, 'organizePromptTemplate')) {
          const template = readStringField(body, 'organizePromptTemplate', { allowEmpty: true })
          const trimmed = template.trim()
          const isDefault = trimmed.length === 0 || trimmed === DEFAULT_ORGANIZE_PROMPT_TEMPLATE
          if (isDefault === false && trimmed.includes('{workspaceId}') === false) {
            throw apiError(400, 'bad-organize-template', messages.badOrganizeTemplate)
          }
          value.organizePromptTemplate = isDefault ? '' : template
        }
        if (Object.prototype.hasOwnProperty.call(body, 'discussionPromptTemplate')) {
          const template = readStringField(body, 'discussionPromptTemplate', { allowEmpty: true })
          const trimmed = template.trim()
          const isDefault = trimmed.length === 0 || trimmed === DEFAULT_DISCUSSION_PROMPT_TEMPLATE
          value.discussionPromptTemplate = isDefault ? '' : template
        }
        if (Object.prototype.hasOwnProperty.call(body, 'autoOpenSidebar')) {
          if (typeof body.autoOpenSidebar !== 'boolean') {
            throw apiError(400, 'bad-auto-open-sidebar', messages.autoOpenSidebarInvalid)
          }
          value.autoOpenSidebar = body.autoOpenSidebar
        }
        if (Object.prototype.hasOwnProperty.call(body, 'customCommands')) {
          const text = readStringField(body, 'customCommands', { allowEmpty: true, maxLength: 65536 })
          const parsed = parseCustomCommands(text)
          if (parsed.problem !== '') {
            throw apiError(400, 'bad-custom-commands', customCommandErrorText(parsed))
          }
          value.customCommands = text.trim()
        }
        return value
      })
      syncCustomCommands(context.ctx, next.customCommands)
      return buildState(context.ctx, next)
    },
  },
]

configRoutes.push({
  method: 'POST',
  path: '/root/open',
  async handle(context) {
    const root = requireRoot(context.config)
    return openInSystem(root, false)
  },
})

configRoutes.push({
  method: 'POST',
  path: '/root/reveal',
  async handle(context) {
    const root = requireRoot(context.config)
    return openInSystem(root, true)
  },
})

configRoutes.push({
  method: 'POST',
  path: '/workspace/init',
  async handle(context) {
    const root = requireRoot(context.config)
    const body = await context.readBody()
    const workspaceId = readStringField(body, 'workspaceId', { required: true })
    const workspace = findWorkspace(context.ctx, workspaceId)
    const result = await ensureWorkspaceFolder(root, workspace)
    return { folder: result.folder, folderPath: result.folderPath }
  },
})
