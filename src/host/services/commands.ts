/** User-defined slash commands: parse the settings text and keep the Host command catalog in sync. */
import { randomUUID } from 'node:crypto'
import { messages } from '../messages/index.js'
import type { HostContext } from '../context.js'

const COMMAND_NAME = /^[a-z][a-z0-9_-]*$/u
const MAX_COMMANDS = 50
const MAX_NAME_LENGTH = 32
const MAX_DESCRIPTION_LENGTH = 120
const MAX_PROMPT_LENGTH = 8000
/** Names already served by first-party Host commands or client contributions; a collision breaks the `/` menu. */
const RESERVED_NAMES = new Set([
  'goal', 'plan', 'feedback', 'compact', 'permission', 'export', 'file', 'model',
])

/** One command as written in the settings textarea. */
export interface CustomCommand {
  readonly name: string
  readonly description: string
  readonly prompt: string
}

/** Parser outcome: the commands, plus the first problem and its 1-based line. */
export interface CustomCommandsParse {
  readonly commands: readonly CustomCommand[]
  readonly problem: CustomCommandProblem
  readonly line: number
}

export type CustomCommandProblem =
  | '' | 'structure' | 'label-order' | 'label-repeat' | 'label-unknown' | 'label-value'
  | 'missing-separator' | 'name' | 'description' | 'prompt' | 'reserved' | 'duplicate' | 'too-many'

let disposers: Array<() => void> = []

/** Human text for one parser problem; Host copy owns the wording. */
export function customCommandProblemText(problem: CustomCommandProblem): string {
  switch (problem) {
    case 'structure': return messages.badCustomCommands
    case 'label-order': return messages.customCommandLabelOrder
    case 'label-repeat': return messages.customCommandLabelRepeat
    case 'label-unknown': return messages.customCommandLabelUnknown
    case 'label-value': return messages.customCommandLabelValue
    case 'missing-separator': return messages.customCommandMissingSeparator
    case 'name': return messages.badCustomCommandName
    case 'description': return messages.badCustomCommandDescription
    case 'prompt': return messages.badCustomCommandPrompt
    case 'reserved': return messages.reservedCustomCommand
    case 'duplicate': return messages.duplicateCustomCommand
    case 'too-many': return messages.tooManyCustomCommands
    default: return messages.badCustomCommands
  }
}

/** A block separator: a line of at least four dashes, nothing else. */
const SEPARATOR = /^\s*-{4,}\s*$/u

/** Any bracketed label line, so a misspelled label reports itself instead of becoming prompt text. */
const LABEL_SHAPE = /^\[[^\]\n]*\]\s*:/u

const LABEL = /^\[(name|desc|prompt)\]\s*:\s*(.*)$/u

interface BlockState {
  readonly name: string
  readonly line: number
  promptLine: number
  description: string
  prompt: string[]
  /** Expected next label, or `body` once the prompt starts. */
  stage: 'desc' | 'prompt' | 'body'
}

/**
 * Parse the settings text. Each command is a block of `[name]:`, `[desc]:` and
 * `[prompt]:` lines in that order; blocks are separated by a line of at least
 * four dashes. Everything after `[prompt]:` until the next separator is prompt
 * text, so a prompt keeps its line breaks.
 * @param text - raw textarea value from the settings page or config file.
 * @returns the parsed commands, or the first problem with its line.
 */
export function parseCustomCommands(text: string): CustomCommandsParse {
  const commands: CustomCommand[] = []
  const seen = new Set<string>()
  let block: BlockState | null = null

  const settle = (): CustomCommandsParse | null => {
    if (block === null) return null
    const current = block
    block = null
    if (current.stage !== 'body') return { commands: [], problem: 'structure', line: current.line }
    const prompt = current.prompt.join('\n').trim()
    if (prompt.length === 0 || prompt.length > MAX_PROMPT_LENGTH) {
      return { commands: [], problem: 'prompt', line: current.promptLine }
    }
    commands.push({ name: current.name, description: current.description, prompt })
    return null
  }

  const failed = (problem: CustomCommandProblem, line: number): CustomCommandsParse =>
    ({ commands: [], problem, line })

  const lines = typeof text === 'string' ? text.split('\n') : []
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index]
    const line = index + 1
    const trimmed = raw.trim()
    if (SEPARATOR.test(raw)) {
      const settled = settle()
      if (settled !== null) return settled
      continue
    }
    if (trimmed.length === 0) {
      // Blank lines matter only inside a prompt.
      if (block !== null && block.stage === 'body') block.prompt.push('')
      continue
    }
    const label = LABEL.exec(trimmed)
    if (label === null) {
      if (LABEL_SHAPE.test(trimmed)) return failed('label-unknown', line)
      if (block === null) return failed('structure', line)
      if (block.stage === 'body') {
        block.prompt.push(raw)
        continue
      }
      return failed('label-value', line)
    }
    const kind = label[1]
    const value = label[2].trim()
    if (block === null) {
      if (kind !== 'name') return failed('structure', line)
      if (COMMAND_NAME.test(value) === false || value.length > MAX_NAME_LENGTH) return failed('name', line)
      if (RESERVED_NAMES.has(value)) return failed('reserved', line)
      if (seen.has(value)) return failed('duplicate', line)
      if (commands.length >= MAX_COMMANDS) return failed('too-many', line)
      seen.add(value)
      block = { name: value, line, promptLine: 0, description: '', prompt: [], stage: 'desc' }
      continue
    }
    if (block.stage === 'body') return failed('missing-separator', line)
    if (kind === 'name') return failed('label-repeat', line)
    if (kind === 'desc') {
      if (block.stage !== 'desc') return failed('label-repeat', line)
      if (value.length === 0 || value.length > MAX_DESCRIPTION_LENGTH) return failed('description', line)
      block.description = value
      block.stage = 'prompt'
      continue
    }
    if (block.stage !== 'prompt') return failed('label-order', line)
    block.prompt = [value]
    block.promptLine = line
    block.stage = 'body'
  }
  const settled = settle()
  return settled ?? { commands, problem: '', line: 0 }
}

/** The full problem text, including the line when the input names one. */
export function customCommandErrorText(parsed: CustomCommandsParse): string {
  const text = customCommandProblemText(parsed.problem)
  return parsed.line > 0 ? text + '（第 ' + parsed.line + ' 行）' : text
}

/** Fill the prompt template with the text typed after the command name. */
function commandMessage(command: CustomCommand, rawInput: string): unknown {
  const input = rawInput.trim()
  const text = command.prompt.includes('{input}')
    ? command.prompt.replaceAll('{input}', input)
    : input.length > 0 ? command.prompt + '\n\n' + input : command.prompt
  return {
    role: 'user',
    id: randomUUID(),
    content: [{ type: 'text', text }],
    source: { kind: 'devbench-command' },
  }
}

/**
 * Replace the registered custom commands with those parsed from `text`.
 * @param ctx - Host context carrying the command catalog.
 * @param text - current settings text; invalid text leaves the catalog empty.
 */
export function syncCustomCommands(ctx: HostContext, text: string): void {
  disposeCustomCommands()
  const parsed = parseCustomCommands(text)
  if (parsed.problem !== '') {
    ctx.logger?.warn?.('devbench-manager: ' + customCommandErrorText(parsed))
    return
  }
  for (const command of parsed.commands) {
    try {
      disposers.push(ctx.commands.register({
        name: command.name,
        description: command.description,
        // Always advertise free-form input: a menu pick then claims `/name ` in the
        // composer instead of executing, so the user can type before Enter.
        input: {
          hint: command.prompt.includes('{input}')
            ? messages.customCommandInputHint
            : messages.customCommandInputAppendHint,
        },
        handler(invocation) {
          invocation.agent.followup(commandMessage(command, invocation.rawInput))
          return { kind: 'success', text: messages.customCommandSent + command.name }
        },
      }))
    } catch (error) {
      const detail = error && typeof error === 'object' && 'message' in error
        ? String(error.message)
        : String(error)
      ctx.logger?.warn?.('devbench-manager: cannot register /' + command.name + ': ' + detail)
    }
  }
}

/** Unregister every custom command this plugin owns. */
export function disposeCustomCommands(): void {
  for (const dispose of disposers) dispose()
  disposers = []
}