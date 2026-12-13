/**
 * Project worktrees: a read-only list of every Git worktree, with a new session
 * per checkout. Creation is delegated to DSH's native `enter_worktree` tool:
 * the plugin only starts a session and sends the prepared prompt.
 */
import { h, useState, useEffect, useRef, errorText, isAbortError, getRuntimeContext } from '../../runtime.js'
import type { ReactElement } from 'react'
import type { Translate } from '../../runtime.js'
import type { OpenTarget, ProjectWorktrees as ProjectWorktreesDto, ProjectWorktree } from '../../../shared/api-types.js'
import * as api from '../../core/api.js'
import { Banner, Modal, formatShortTime } from '../../ui/common.js'
import { IconRefresh } from '../../ui/icons.js'

const EMPTY_STATE = { loading: false, error: '', data: null, key: '' }

function newSessionTitle(t, worktree) {
  if (worktree.bare === true) return t('project.worktrees.bareHint')
  if (worktree.exists !== true) return t('project.worktrees.missingHint')
  return t('project.worktrees.newSessionHint')
}

function worktreeChips(worktree, t) {
  const chips = []
  chips.push(h('span', {
    className: 'devbench-pill' + (worktree.isProject ? ' succeeded' : ''),
    key: 'kind',
  }, worktree.isProject ? t('project.worktrees.project') : t('project.worktrees.linked')))
  if (worktree.detached === true) {
    chips.push(h('span', { className: 'devbench-pill', key: 'detached' }, t('project.worktrees.detached')))
  }
  if (worktree.locked === true) {
    chips.push(h('span', { className: 'devbench-pill running', key: 'locked' }, t('project.worktrees.locked')))
  }
  if (worktree.prunable === true) {
    chips.push(h('span', { className: 'devbench-pill', key: 'prunable' }, t('project.worktrees.prunable')))
  }
  if (worktree.exists !== true) {
    chips.push(h('span', { className: 'devbench-pill', key: 'missing' }, t('project.worktrees.missing')))
  } else if (worktree.statusKnown !== true) {
    chips.push(h('span', { className: 'devbench-pill', key: 'unknown' }, t('project.worktrees.statusUnknown')))
  } else if (worktree.dirty > 0) {
    chips.push(h('span', {
      className: 'devbench-pill running', key: 'dirty',
    }, t('project.worktrees.dirty', { count: worktree.dirty })))
  } else {
    chips.push(h('span', { className: 'devbench-pill succeeded', key: 'clean' }, t('project.worktrees.clean')))
  }
  return chips
}

export function ProjectWorktrees(props: {
  t: Translate
  workspaceId: string | null
  revision?: number
  openTargets?: string[]
  showToast?: (kind: string, text: string) => void
  onChanged?: () => void
}): ReactElement {
  const t = props.t
  const [state, setState] = useState(EMPTY_STATE)
  const [reload, setReload] = useState(0)
  const [busyPath, setBusyPath] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [createBase, setCreateBase] = useState('')
  const [createName, setCreateName] = useState('')
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState('')
  const [openBusy, setOpenBusy] = useState('')
  const requestSeq = useRef(0)
  const openBusyRef = useRef('')
  const createBusyRef = useRef(false)
  const sessionBusyRef = useRef(false)

  function toast(kind, text) {
    if (typeof props.showToast === 'function') props.showToast(kind, text)
  }

  useEffect(function () {
    const workspaceId = props.workspaceId
    if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
      requestSeq.current += 1
      setState(EMPTY_STATE)
      return
    }
    const seq = requestSeq.current + 1
    requestSeq.current = seq
    setState(function (prev) {
      return { loading: true, error: '', data: prev.key === workspaceId ? prev.data : null, key: workspaceId }
    })
    api.getProjectWorktrees(workspaceId).then(function (data: ProjectWorktreesDto) {
      if (requestSeq.current !== seq) return
      setState({ loading: false, error: '', data: data, key: workspaceId })
    }, function (err) {
      if (requestSeq.current !== seq || isAbortError(err)) return
      setState({ loading: false, error: errorText(err), data: null, key: workspaceId })
    })
  }, [props.workspaceId, props.revision, reload])

  function refresh() {
    setReload(function (value) { return value + 1 })
  }

  function newSession(worktree: ProjectWorktree) {
    const ctx = getRuntimeContext()
    const workspaceId = props.workspaceId
    if (!ctx || sessionBusyRef.current || worktree.exists !== true || worktree.bare === true) return
    if (worktree.isProject === true && typeof workspaceId !== 'string') return
    sessionBusyRef.current = true
    setBusyPath(worktree.path)
    // The main checkout is the project workspace itself; linking it keeps the
    // session under the project in DSH. Linked worktrees only accept a cwd.
    const options = worktree.isProject === true
      ? { workspaceId: workspaceId as string }
      : { cwd: worktree.path }
    ctx.sessions.create(options).then(function (sessionId) {
      // The Host verifies the live Agent's directory and moves it when the
      // session did not actually land in the worktree.
      if (worktree.isProject === true) return sessionId
      return api.ensureProjectWorktreeSession({
        workspaceId: workspaceId as string,
        path: worktree.path,
        sessionId: sessionId,
      }).then(function () {
        return sessionId
      }, function (err) {
        toast('error', errorText(err))
        return sessionId
      })
    }).then(function (sessionId) {
      sessionBusyRef.current = false
      setBusyPath('')
      if (typeof ctx.uiWorkspace.openSession === 'function') ctx.uiWorkspace.openSession(sessionId)
      toast('info', t('project.worktrees.sessionCreated', {
        target: worktree.branch || worktree.path,
      }))
    }, function (err) {
      sessionBusyRef.current = false
      setBusyPath('')
      toast('error', errorText(err))
    })
  }

  function openIn(worktree: ProjectWorktree, target: OpenTarget) {
    const workspaceId = props.workspaceId
    if (typeof workspaceId !== 'string' || openBusyRef.current !== '' || worktree.exists !== true) return
    const key = worktree.path + ':' + target
    openBusyRef.current = key
    setOpenBusy(key)
    api.openProjectWorktree({ workspaceId: workspaceId, path: worktree.path, target: target }).then(function () {
      openBusyRef.current = ''
      setOpenBusy('')
    }, function (err) {
      openBusyRef.current = ''
      setOpenBusy('')
      toast('error', errorText(err))
    })
  }

  function openCreate() {
    const data = state.data
    setCreateBase(data && typeof data.currentBranch === 'string' ? data.currentBranch : '')
    setCreateName('')
    setCreateError('')
    setCreateOpen(true)
  }

  function closeCreate() {
    if (createBusyRef.current) return
    setCreateOpen(false)
  }

  function submitCreate() {
    const ctx = getRuntimeContext()
    const workspaceId = props.workspaceId
    if (createBusyRef.current || !ctx || typeof workspaceId !== 'string') return
    createBusyRef.current = true
    setCreateBusy(true)
    setCreateError('')
    api.createProjectWorktree({
      workspaceId: workspaceId,
      base: createBase.trim(),
      name: createName.trim(),
    }).then(function (result) {
      return ctx.sessions.create({ workspaceId: workspaceId }).then(function (sessionId) {
        return { result: result, sessionId: sessionId }
      })
    }).then(function (value) {
      const requestId = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)
      return ctx.remote.session.prompt({
        requestId: requestId, sessionId: value.sessionId, mode: 'queue',
        content: [{ type: 'text', text: value.result.prompt }],
        clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }).then(function (result) {
        if (result && result.ok === false) throw new Error(result.error.message)
        createBusyRef.current = false
        setCreateBusy(false)
        setCreateOpen(false)
        if (typeof ctx.uiWorkspace.openSession === 'function') ctx.uiWorkspace.openSession(value.sessionId)
        toast('info', t('project.worktrees.createStarted'))
        if (typeof props.onChanged === 'function') props.onChanged()
        refresh()
      })
    }, function (err) {
      createBusyRef.current = false
      setCreateBusy(false)
      setCreateError(errorText(err))
    })
  }

  const data = state.data
  const worktrees = data && Array.isArray(data.worktrees) ? data.worktrees : []
  const branches = data && Array.isArray(data.branches) ? data.branches : []
  const gitReady = data !== null && data.git && data.git.initialized === true
  const openTargets = Array.isArray(props.openTargets) && props.openTargets.length > 0
    ? props.openTargets
    : ['system']
  const head = h('div', { className: 'devbench-wt-toolbar' },
    h('div', { className: 'devbench-inline', style: { gap: '8px', minWidth: 0 } },
      h('div', { className: 'devbench-section-title', style: { margin: 0 } }, t('project.worktrees.title')),
      data !== null && worktrees.length > 0
        ? h('span', { className: 'devbench-muted' }, t('project.worktrees.count', { count: worktrees.length }))
        : null),
    h('span', { className: 'spacer' }),
    h('button', {
      className: 'devbench-btn',
      disabled: state.loading || props.workspaceId === null,
      title: t('project.worktrees.refresh'),
      'aria-label': t('project.worktrees.refresh'),
      onClick: refresh,
    }, h(IconRefresh, null)),
    h('button', {
      className: 'devbench-btn primary',
      disabled: gitReady !== true || createBusy,
      title: gitReady === true ? t('project.worktrees.create') : t('project.worktrees.notGit'),
      onClick: openCreate,
    }, t('project.worktrees.create')))
  let body = null
  if (state.loading && data === null) {
    body = h('div', { className: 'devbench-inline-loading' }, t('panel.loading'))
  } else if (state.error) {
    body = h('div', { className: 'devbench-flexcol' },
      h(Banner, { kind: 'error' }, state.error),
      h('button', { className: 'devbench-btn', onClick: refresh }, t('panel.retry')))
  } else if (data !== null && gitReady !== true) {
    body = h('div', { className: 'devbench-empty-panel' }, t('project.worktrees.notGit'))
  } else if (worktrees.length === 0) {
    body = h('div', { className: 'devbench-empty-panel' }, t('project.worktrees.empty'))
  } else {
    body = h('div', { className: 'devbench-wt-list' }, worktrees.map(function (worktree) {
      const newSessionDisabled = busyPath !== '' || worktree.exists !== true || worktree.bare === true
      return h('div', { className: 'devbench-wt-row', key: worktree.path },
        h('div', { className: 'devbench-wt-head' },
          h('span', { className: 'devbench-data-title devbench-mono', title: worktree.path },
            worktree.branch || t('project.worktrees.detached')),
          worktreeChips(worktree, t)),
        h('div', { className: 'devbench-wt-path' },
          h('span', { className: 'devbench-wt-label' }, t('project.worktrees.directory')),
          h('span', { className: 'devbench-wt-dir devbench-mono', title: worktree.path }, worktree.path)),
        h('div', { className: 'devbench-wt-meta' },
          worktree.headShort !== ''
            ? h('span', { className: 'devbench-mono', title: worktree.head }, worktree.headShort)
            : null,
          worktree.subject !== ''
            ? h('span', { className: 'devbench-wt-subject', title: worktree.subject }, worktree.subject)
            : null,
          worktree.committedAt !== ''
            ? h('span', { className: 'devbench-muted' }, formatShortTime(worktree.committedAt))
            : null),
        h('div', { className: 'devbench-wt-actions' },
          h('button', {
            className: 'devbench-btn primary',
            disabled: newSessionDisabled,
            title: newSessionTitle(t, worktree),
            onClick: function () { newSession(worktree) },
          }, busyPath === worktree.path
            ? t('project.worktrees.newSessionBusy')
            : t('project.worktrees.newSession')),
          openTargets.includes('system')
            ? h('button', {
              className: 'devbench-btn',
              disabled: worktree.exists !== true || openBusy !== '',
              onClick: function () { openIn(worktree, 'system') },
            }, openBusy === worktree.path + ':system'
              ? t('project.worktrees.opening')
              : t('project.worktrees.openDirectory'))
            : null,
          openTargets.includes('iterm')
            ? h('button', {
              className: 'devbench-btn',
              disabled: worktree.exists !== true || openBusy !== '',
              onClick: function () { openIn(worktree, 'iterm') },
            }, openBusy === worktree.path + ':iterm'
              ? t('project.worktrees.opening')
              : t('project.worktrees.openIterm'))
            : null))
    }))
  }
  const createElement = createOpen
    ? h(Modal, {
      t: t,
      title: t('project.worktrees.createTitle'),
      confirmText: createBusy ? t('project.worktrees.creating') : t('project.worktrees.create'),
      confirmDisabled: createBusy,
      onCancel: closeCreate,
      onConfirm: submitCreate,
    }, h('div', { className: 'devbench-flexcol' },
      h('div', { className: 'devbench-hint' }, t('project.worktrees.createHint')),
      h('label', { className: 'devbench-hint' }, t('project.worktrees.createBase')),
      h('select', {
        className: 'devbench-input',
        value: createBase,
        disabled: createBusy,
        onChange(event) { setCreateBase(event.target.value) },
      },
      h('option', { value: '' }, t('project.worktrees.createBaseHead')),
      branches.map(function (branch) {
        return h('option', { key: branch, value: branch }, branch)
      })),
      h('label', { className: 'devbench-hint' }, t('project.worktrees.createName')),
      h('input', {
        className: 'devbench-input devbench-mono',
        value: createName,
        disabled: createBusy,
        placeholder: t('project.worktrees.createNamePlaceholder'),
        onChange(event) { setCreateName(event.target.value) },
        onKeyDown(event) {
          if (event.key === 'Enter') submitCreate()
        },
      }),
      h('div', { className: 'devbench-hint' }, t('project.worktrees.createNameHint')),
      createError ? h(Banner, { kind: 'error' }, createError) : null))
    : null
  return h('div', { className: 'devbench-worktrees' },
    head,
    body,
    createElement)
}
