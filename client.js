/**
 * dsh-approval-popup-mac — Client module.
 *
 * DSH's own browser answerer (`@deepseek-ai/dsh-client-ui-approval`) renders a
 * pending approval as a composer takeover — an inline card where the input box
 * is. That is the right surface when you are already looking at the Session that
 * asked. It is invisible from any other Session, any other panel, or another
 * application.
 *
 * So this module mirrors the *same* pending interaction with three behaviours:
 *
 * 1. The asking Session is the one on screen → nothing extra. The inline card
 *    sits exactly where you are typing, and a second prompt would be noise.
 * 2. Another DSH Session (or another panel) while the window is focused → a
 *    centered modal with "查看会话", which opens the asking Session.
 * 3. The window is not focused → no modal (you could not see it); a system
 *    notification instead. Clicking the notification brings the window forward
 *    and opens the asking Session.
 *
 * It does not answer the Host waterfall itself: it reads the interaction
 * `ui-session` already publishes (`SessionStatus.pendingInteraction`) and
 * answers through the very same `PendingApproval.answer()`, so the inline card
 * and this dialog share one pending-request lock — whichever is answered first
 * wins and a withdrawn request cannot be answered twice.
 *
 * The dialog is portaled to `document.body`: the `shell.overlay` seat lives in
 * the frame's own stacking context, where a fixed layer would sit *below* the
 * sidebar drawer and every host dialog. The portal keeps the modal on top, which
 * is also what makes intercepting Enter/Esc safe — the dialog that answers is
 * always the one you can see.
 *
 * Nothing here imports a Harness Client package: React comes from the browser
 * module table, state from the standard slot hooks, and styles from theme
 * tokens only.
 */
window.__ModuleLoader__.load({
  id: 'dsh-approval-popup-mac',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    // Optional: without a portal the dialog still renders, just inside the seat.
    let createPortal = null
    try {
      createPortal = require('react-dom').createPortal
    } catch (_error) {
      createPortal = null
    }

    /** Locale namespace shared by the dictionaries and the slot seat. */
    const NS = 'approval-popup'

    /**
     * Delay before Enter can grant. A keystroke already in flight when the
     * dialog appears (habitually "send") must not become an escalation grant.
     */
    const ARM_DELAY_MS = 400

    /** Longest body a system notification shows before it is truncated. */
    const NOTIFY_BODY_MAX = 240

    /** Simplified Chinese dictionary; the key set is the source of truth. */
    const zh = {
      waiting: '等待审批',
      title: '这个操作需要你的批准',
      requests: '请求越权执行',
      fallbackReason: '该操作超出了当前沙箱范围，需要你授权后才能继续。',
      allowOnce: '允许一次',
      reject: '拒绝',
      reveal: '查看会话 →',
      later: '稍后处理',
      laterTitle: '关掉弹窗但不回答；输入框上方的审批卡片仍然保留',
      submitting: '提交中…',
      hint: 'Enter 允许一次 · Esc 拒绝（焦点不在输入框时）',
      queued: '还有 {count} 个审批请求在排队',
      session: '会话：{title}',
      sessionFallback: '会话：{id}…',
      failed: '没有提交成功，可以重试；这个请求可能已经在别处被回答。',
      notifyTitle: '需要审批：{toolName}',
      notifyUnknownSession: '另一个会话',
      notifyProblem: '系统通知没能发出（{reason}），你在别的应用里时可能收不到提醒。',
      aria: '审批请求',
    }

    /** English dictionary. */
    const en = {
      waiting: 'Waiting for approval',
      title: 'This action needs your approval',
      requests: 'requests privileged execution',
      fallbackReason: 'This action exceeds the current sandbox and needs your authorization to continue.',
      allowOnce: 'Allow once',
      reject: 'Reject',
      reveal: 'Open session →',
      later: 'Decide later',
      laterTitle: 'Close the dialog without answering; the inline approval card stays',
      submitting: 'Submitting…',
      hint: 'Enter allows once · Esc rejects (focus outside a text field)',
      queued: '{count} more approval request(s) waiting',
      session: 'Session: {title}',
      sessionFallback: 'Session: {id}…',
      failed: 'The answer was not submitted; retry, or it may already have been decided elsewhere.',
      notifyTitle: 'Approval needed: {toolName}',
      notifyUnknownSession: 'Another session',
      notifyProblem: 'The system notification could not be shown ({reason}), so an approval may go unseen while you are in another app.',
      aria: 'Approval request',
    }

    /** Stable selector: the whole Session-status map, replaced on any change. */
    const selectStatuses = snapshot => snapshot
    /** Stable selector: the Session list, whose rows carry titles and retention. */
    const selectById = snapshot => snapshot.byId

    /** Live system notifications, one per approval request key. */
    const liveNotifications = new Map()

    /**
     * Request keys whose notification the user has already clicked or
     * dismissed while the request is still pending. Clicking only opens the
     * Session, so the request survives it: without this mark the sync that the
     * reveal itself triggers posts the same notification again before the
     * window has focus. Cleared once the window is focused.
     */
    const acknowledged = new Set()

    const CSS = `
.dsh-ap-layer{position:fixed;inset:0;z-index:10000;box-sizing:border-box;
  display:flex;align-items:center;justify-content:center;padding:24px 16px;
  background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.46));
  -webkit-backdrop-filter:var(--dsw-mask-blur,blur(2px));
  backdrop-filter:var(--dsw-mask-blur,blur(2px));
  pointer-events:auto;overscroll-behavior:contain;
  font-size:var(--dsh-content-font-size,14px);line-height:1.5;
  color:var(--dsw-alias-label-primary,#111);animation:dsh-ap-in .14s ease-out}
@keyframes dsh-ap-in{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.dsh-ap-layer{animation:none}}
.dsh-ap-dialog{box-sizing:border-box;width:min(460px,100%);max-height:calc(100vh - 48px);
  overflow:auto;display:flex;flex-direction:column;gap:10px;padding:20px 22px 15px;outline:none;
  border-radius:var(--dsw-radius-lg,14px);background:var(--dsw-alias-bg-layer-1,#fff);
  border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.28));
  box-shadow:var(--dsw-elevation-prominent,var(--dsw-shadow-lv3,0 18px 48px rgba(0,0,0,.3)))}
.dsh-ap-head{display:flex;align-items:center;gap:8px;margin:0;
  color:var(--dsw-alias-state-warn-primary,#b26a00);
  font-size:calc(var(--dsh-content-font-size,14px) - 2px);font-weight:500;letter-spacing:.01em}
.dsh-ap-dot{flex:none;width:8px;height:8px;border-radius:50%;background:currentColor;
  box-shadow:0 0 0 3px color-mix(in srgb,currentColor 20%,transparent)}
.dsh-ap-title{margin:0;font-size:1.16em;font-weight:600;color:var(--dsw-alias-label-primary,#111)}
.dsh-ap-tool,.dsh-ap-reason,.dsh-ap-meta,.dsh-ap-queued,.dsh-ap-hint,.dsh-ap-error{margin:0}
.dsh-ap-tool{color:var(--dsw-alias-label-secondary,#555);font-size:.96em}
.dsh-ap-name{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;
  color:var(--dsw-alias-label-primary,#111)}
.dsh-ap-reason{padding:9px 11px;border-radius:var(--dsw-radius-md,8px);
  background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.1));
  color:var(--dsw-alias-label-secondary,#444);white-space:pre-wrap;word-break:break-word}
.dsh-ap-meta,.dsh-ap-queued{color:var(--dsw-alias-label-secondary,#666);
  font-size:calc(var(--dsh-content-font-size,14px) - 3px)}
.dsh-ap-queued{color:var(--dsw-alias-label-tertiary,#888)}
.dsh-ap-error{color:var(--dsw-alias-state-error-primary,#c0392b);
  font-size:calc(var(--dsh-content-font-size,14px) - 2px)}
.dsh-ap-warn{color:var(--dsw-alias-state-warn-primary,#b26a00);
  font-size:calc(var(--dsh-content-font-size,14px) - 2px)}
.dsh-ap-actions{display:flex;align-items:center;gap:8px;margin-top:4px}
.dsh-ap-spacer{flex:1}
.dsh-ap-btn{font:inherit;padding:6px 16px;border-radius:var(--dsw-radius-md,8px);cursor:pointer;
  border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.36));background:transparent;
  color:var(--dsw-alias-label-primary,#111)}
.dsh-ap-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}
.dsh-ap-btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color,#3a7bfd);outline-offset:2px}
.dsh-ap-btn:disabled{opacity:.55;cursor:default}
.dsh-ap-reveal{padding:6px 14px;border-color:var(--dsw-alias-border-l1,rgba(128,128,128,.28));
  background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.08));
  color:var(--dsw-alias-label-secondary,#555);font-weight:500}
.dsh-ap-reveal:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16));
  color:var(--dsw-alias-label-primary,#111)}
.dsh-ap-allow{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#2f6feb));
  border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff);font-weight:500}
.dsh-ap-allow:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary,#2f6feb))}
.dsh-ap-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:2px}
.dsh-ap-hint{color:var(--dsw-alias-label-tertiary,#999);min-width:0;
  font-size:calc(var(--dsh-content-font-size,14px) - 3px)}
.dsh-ap-later{flex:none;font:inherit;padding:2px 4px;border:none;border-radius:var(--dsw-radius-sm,6px);
  background:transparent;color:var(--dsw-alias-label-tertiary,#888);cursor:pointer;
  font-size:calc(var(--dsh-content-font-size,14px) - 3px)}
.dsh-ap-later:hover{color:var(--dsw-alias-label-primary,#111);
  background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}
.dsh-ap-later:focus-visible{outline:2px solid var(--dsw-focus-ring-color,#3a7bfd);outline-offset:2px}
`

    /** Monotonic request sequence encoded in `PendingApproval.key` (`approval:7`). */
    function sequenceOf(key) {
      const value = Number(String(key).split(':').pop())
      return Number.isFinite(value) ? value : 0
    }

    /** Whether the currently focused element is a text-entry surface. */
    function focusedInField() {
      const active = typeof document === 'undefined' ? null : document.activeElement
      return active !== null && typeof active.closest === 'function'
        && active.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') !== null
    }

    /** Whether this page is the foreground window, not hidden or minimized. */
    function windowFocused() {
      if (typeof document === 'undefined') return true
      return document.hasFocus() && document.visibilityState !== 'hidden'
    }

    /**
     * Session the user is looking at: the one the main view retains. Absent
     * while a non-Conversation panel owns the main area.
     * @param byId - Session list rows.
     * @returns the selected Session id, or undefined.
     */
    function currentSessionId(byId) {
      if (byId === undefined || byId === null) return undefined
      for (const id of Object.keys(byId)) {
        const row = byId[id]
        if (row !== null && row !== undefined && (row.retainedBy?.mainView ?? 0) > 0) return id
      }
      return undefined
    }

    /**
     * Resolve the request's localized presentation copy without depending on
     * the locale face being present.
     * @param text - requester-supplied localized text, when provided.
     * @param rawReason - audit reason used when no localized copy exists.
     * @param translate - namespace translator from the slot seat.
     * @param resolveReason - locale face resolver injected by the registration.
     * @returns text for the active UI language.
     */
    function reasonText(text, rawReason, translate, resolveReason) {
      if (text !== undefined && text !== null) {
        if (typeof resolveReason === 'function') {
          try {
            return String(resolveReason(text))
          } catch (_error) {
            /* Fall through to the dictionary lookup below. */
          }
        }
        if (typeof text === 'object') return String(text.en ?? text.zh ?? '')
        return String(text)
      }
      return rawReason === undefined || rawReason === null || rawReason === ''
        ? translate('fallbackReason')
        : String(rawReason)
    }

    /** Why the last background notification could not be shown, if it could not. */
    let notificationProblem = null

    /** Close every live system notification. */
    function closeNotifications() {
      const notifications = [...liveNotifications.values()]
      // Drop the records first: a `close` event fired by these calls is the
      // plugin closing a notification, never the user dismissing one.
      liveNotifications.clear()
      for (const notification of notifications) {
        try { notification.close() } catch (_error) { /* already closed */ }
      }
    }

    /**
     * Collect every answerable pending approval, oldest request first.
     * @param statuses - Session status snapshot, or absence before the source mounts.
     * @returns pending approval entries with their Session ids.
     */
    function collectPending(statuses) {
      const pending = []
      if (statuses === undefined || statuses === null) return pending
      for (const [sessionId, status] of statuses) {
        const interaction = status === undefined || status === null ? undefined : status.pendingInteraction
        if (interaction === undefined || interaction === null) continue
        if (interaction.kind !== 'approval') continue
        if (typeof interaction.answer !== 'function') continue
        pending.push({ sessionId, approval: interaction })
      }
      pending.sort((left, right) => sequenceOf(left.approval.key) - sequenceOf(right.approval.key))
      return pending
    }

    /**
     * Keep system notifications in step with the live queue.
     *
     * Deliberately imperative: this runs from the status subscription in
     * `apply`, not from a React effect, so a background or occluded window
     * cannot defer it behind a paused render loop — and the focus test is read
     * at call time, so no stale state can decide it.
     *
     * One notification per request key per absence: a key that is already
     * live, or that the user has clicked or dismissed while it stays pending,
     * is not posted again until the window has been focused.
     * @param pending - every pending approval, oldest first.
     * @param translate - namespace translator bound in `apply`.
     * @param resolve - locale face resolver for requester copy.
     * @param reveal - opens a Session by id.
     * @param titleOf - Session title lookup.
     */
    function syncNotifications(pending, translate, resolve, reveal, titleOf) {
      const live = new Set(pending.map(entry => entry.approval.key))
      for (const [key, notification] of [...liveNotifications]) {
        if (live.has(key)) continue
        liveNotifications.delete(key)
        try { notification.close() } catch (_error) { /* already closed */ }
      }
      for (const key of [...acknowledged]) {
        if (!live.has(key)) acknowledged.delete(key)
      }
      if (windowFocused()) {
        // Keep the last failure reason: the modal shows it once you are back,
        // which is the only moment it is useful.
        closeNotifications()
        // Back in the window: a request still pending may be announced again
        // the next time the user leaves.
        acknowledged.clear()
        return
      }
      if (typeof Notification === 'undefined') {
        notificationProblem = 'unsupported'
        return
      }
      if (Notification.permission !== 'granted') {
        notificationProblem = `permission=${Notification.permission}`
        if (Notification.permission === 'default') {
          try { void Notification.requestPermission() } catch (_error) { /* refused */ }
        }
        return
      }
      for (const entry of pending) {
        const key = entry.approval.key
        if (liveNotifications.has(key) || acknowledged.has(key)) continue
        const subject = titleOf(entry.sessionId) || translate('notifyUnknownSession')
        const reason = reasonText(entry.approval.displayReason, entry.approval.reason, translate, resolve)
        let notification
        try {
          notification = new Notification(translate('notifyTitle', { toolName: entry.approval.toolName }), {
            body: `${reason}\n${subject}`.slice(0, NOTIFY_BODY_MAX),
            tag: key,
          })
        } catch (error) {
          notificationProblem = error && error.message ? String(error.message) : String(error)
          continue
        }
        notification.onclick = () => {
          // The request stays pending, and `reveal` re-renders this seat before
          // the window has focus: remember the click so that sync does not post
          // the same notification a second time.
          acknowledged.add(key)
          liveNotifications.delete(key)
          try { notification.close() } catch (_error) { /* already closed */ }
          try { window.focus() } catch (_error) { /* focus is best-effort */ }
          reveal(entry.sessionId)
        }
        // Only a close the user caused (a swipe, a cleared banner) is a
        // dismissal; the plugin drops the record before closing one itself.
        notification.onclose = () => {
          if (liveNotifications.get(key) !== notification) return
          liveNotifications.delete(key)
          acknowledged.add(key)
        }
        liveNotifications.set(key, notification)
        notificationProblem = null
      }
    }

    /** Track window focus so the mirror can choose modal, notification, or silence. */
    function useWindowFocus() {
      const [focused, setFocused] = React.useState(windowFocused)
      React.useEffect(() => {
        const update = () => { setFocused(windowFocused()) }
        window.addEventListener('focus', update)
        window.addEventListener('blur', update)
        document.addEventListener('visibilitychange', update)
        update()
        return () => {
          window.removeEventListener('focus', update)
          window.removeEventListener('blur', update)
          document.removeEventListener('visibilitychange', update)
        }
      }, [])
      return focused
    }

    /**
     * One modal decision for one pending approval interaction.
     * @param props - approval interaction, owning Session identity, and copy seats.
     */
    function ApprovalDialog(props) {
      const { approval, queue, sessionTitle, sessionId, t, resolveReason, onReveal } = props
      const [busy, setBusy] = React.useState(false)
      const [hidden, setHidden] = React.useState(false)
      const [failure, setFailure] = React.useState(null)
      const [armed, setArmed] = React.useState(false)
      const boxRef = React.useRef(null)

      const answerable = approval.answerable !== false

      const focusDialog = React.useCallback(() => {
        const box = boxRef.current
        if (box !== null && typeof box.focus === 'function') box.focus()
      }, [])

      const answer = React.useCallback(decision => {
        if (busy || !answerable) return
        setBusy(true)
        setFailure(null)
        // `answer()` may throw synchronously (already settled) or reject.
        Promise.resolve()
          .then(() => approval.answer(decision))
          .catch(error => {
            setBusy(false)
            // A hidden dialog must not swallow the failure: bring it back.
            setHidden(false)
            setFailure(error)
          })
      }, [approval, answerable, busy])

      // Esc always works; Enter only after the arming delay.
      React.useEffect(() => {
        const timer = setTimeout(() => { setArmed(true) }, ARM_DELAY_MS)
        return () => { clearTimeout(timer) }
      }, [])

      // Do not steal focus out of a text field the user is typing in: the modal
      // is an interruption, and the keystroke they are composing is not an
      // answer to it.
      React.useEffect(() => {
        if (!focusedInField()) focusDialog()
      }, [focusDialog])

      React.useEffect(() => {
        const onKey = event => {
          // A hidden dialog owns no keys: otherwise Enter/Esc would answer a
          // request the user cannot see and swallow the key app-wide.
          if (hidden) return
          if (event.defaultPrevented) return
          if (event.ctrlKey || event.metaKey || event.altKey) return
          if (event.isComposing || event.keyCode === 229) return
          if (focusedInField()) return
          const target = event.target
          if (event.key === 'Tab') {
            // Keep focus inside the dialog: the rest of the page is inert behind it.
            const box = boxRef.current
            if (box === null) return
            const buttons = [...box.querySelectorAll('button:not([disabled])')]
            if (buttons.length === 0) return
            event.preventDefault()
            const index = buttons.indexOf(document.activeElement)
            if (index === -1) {
              buttons[event.shiftKey ? buttons.length - 1 : 0].focus()
              return
            }
            const step = event.shiftKey ? -1 : 1
            buttons[(index + step + buttons.length) % buttons.length].focus()
            return
          }
          if (event.key !== 'Enter' && event.key !== 'Escape') return
          if (event.key === 'Enter' && !armed) {
            event.preventDefault()
            event.stopPropagation()
            return
          }
          const onButton = target !== null && typeof target.closest === 'function'
            && target.closest('button, a[href], [role="button"]') !== null
          if (event.key === 'Enter' && onButton) return
          event.preventDefault()
          event.stopPropagation()
          answer(event.key === 'Enter' ? 'allowed-once' : 'rejected')
        }
        window.addEventListener('keydown', onKey, true)
        return () => { window.removeEventListener('keydown', onKey, true) }
      }, [answer, armed, hidden])

      if (hidden) return null

      const sessionLine = sessionTitle
        ? t('session', { title: sessionTitle })
        : sessionId === undefined
          ? null
          : t('sessionFallback', { id: String(sessionId).slice(0, 8) })

      const layer = h(
        'div',
        {
          className: 'dsh-ap-layer',
          // Clicking the mask never answers; it only returns focus to the dialog
          // so the next Enter/Esc is unambiguous.
          onMouseDown: event => {
            if (event.target !== event.currentTarget) return
            event.preventDefault()
            focusDialog()
          },
        },
        h(
          'div',
          {
            className: 'dsh-ap-dialog',
            role: 'alertdialog',
            'aria-modal': 'true',
            'aria-label': t('aria'),
            tabIndex: -1,
            ref: boxRef,
          },
          h('p', { className: 'dsh-ap-head' },
            h('span', { className: 'dsh-ap-dot', 'aria-hidden': 'true' }),
            h('span', null, t('waiting'))),
          h('h2', { className: 'dsh-ap-title' }, t('title')),
          h('p', { className: 'dsh-ap-tool' },
            h('span', { className: 'dsh-ap-name' }, approval.toolName),
            ' ',
            h('span', null, t('requests'))),
          h('p', { className: 'dsh-ap-reason' },
            reasonText(approval.displayReason, approval.reason, t, resolveReason)),
          sessionLine === null ? null : h('p', { className: 'dsh-ap-meta' }, sessionLine),
          queue > 0 ? h('p', { className: 'dsh-ap-queued' }, t('queued', { count: queue })) : null,
          notificationProblem === null
            ? null
            : h('p', { className: 'dsh-ap-warn', role: 'status' },
              t('notifyProblem', { reason: notificationProblem })),
          failure === null
            ? null
            : h('p', {
              className: 'dsh-ap-error',
              role: 'alert',
              title: failure && failure.message ? String(failure.message) : undefined,
            }, t('failed')),
          h('div', { className: 'dsh-ap-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-ap-btn dsh-ap-reveal',
              disabled: sessionId === undefined || busy,
              onClick: () => { if (sessionId !== undefined) onReveal(sessionId) },
            }, t('reveal')),
            h('span', { className: 'dsh-ap-spacer' }),
            h('button', {
              type: 'button',
              className: 'dsh-ap-btn dsh-ap-reject',
              disabled: busy || !answerable,
              onClick: () => answer('rejected'),
            }, t('reject')),
            h('button', {
              type: 'button',
              className: 'dsh-ap-btn dsh-ap-allow',
              disabled: busy || !answerable,
              onClick: () => answer('allowed-once'),
            }, busy ? t('submitting') : t('allowOnce'))),
          h('div', { className: 'dsh-ap-foot' },
            h('p', { className: 'dsh-ap-hint' }, t('hint')),
            h('button', {
              type: 'button',
              className: 'dsh-ap-later',
              title: t('laterTitle'),
              onClick: () => { setHidden(true) },
            }, t('later'))),
        ),
      )

      return typeof document !== 'undefined' && typeof createPortal === 'function'
        ? createPortal(layer, document.body)
        : layer
    }

    /**
     * Frame-wide host: mirrors pending approvals into a modal (focused window,
     * another Session) or a system notification (window not focused).
     * @param props - standard Session sources plus this seat's locale and actions.
     */
    function ApprovalPopup(props) {
      const { useSessionStatus, useSessions, t, resolveReason, onReveal } = props
      const statuses = useSessionStatus(selectStatuses)
      const byId = useSessions(selectById)
      const focused = useWindowFocus()

      const pending = collectPending(statuses)

      // Backstop for the imperative subscription in `apply`: the same idempotent
      // sync, driven by the render that is happening anyway.
      React.useEffect(() => {
        syncNotifications(pending, t, resolveReason, onReveal, sessionId => {
          const row = byId === undefined || byId === null ? undefined : byId[sessionId]
          return row !== undefined && row !== null && typeof row.title === 'string' ? row.title : undefined
        })
      })

      const current = currentSessionId(byId)
      // The asking Session is the one on screen: its inline card is the right
      // surface, so stay silent here.
      const elsewhere = pending.filter(entry => entry.sessionId !== current)

      if (!focused) return null
      if (elsewhere.length === 0) return null

      const head = elsewhere[0]
      const row = byId === undefined || byId === null ? undefined : byId[head.sessionId]

      return h(
        React.Fragment,
        null,
        h('style', null, CSS),
        h(ApprovalDialog, {
          key: head.approval.key,
          approval: head.approval,
          queue: elsewhere.length - 1,
          sessionId: head.sessionId,
          sessionTitle: row && typeof row.title === 'string' && row.title !== '' ? row.title : undefined,
          t,
          resolveReason,
          onReveal,
        }),
      )
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'uiSession', 'uiSession.sessionStatus'],
      apply(ctx) {
        /** Open the asking Session through the workspace navigator. */
        const onReveal = sessionId => {
          const workspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : ctx.uiWorkspace
          if (workspace !== undefined && workspace !== null && typeof workspace.openSession === 'function') {
            workspace.openSession(sessionId)
          }
        }
        ctx.effect(
          () => ctx.locale.register(NS, { zh, en }),
          'approval-popup: dictionaries',
        )

        // Background notifications run on the status subscription instead of a
        // React effect: an occluded window throttles the render loop, and a
        // deferred effect would miss the very moment the user is away. The
        // focus test is read when the request arrives, never cached.
        const statuses = ctx.uiSession === undefined ? undefined : ctx.uiSession.sessionStatus
        if (statuses !== undefined && statuses !== null && typeof statuses.subscribe === 'function') {
          ctx.effect(() => {
            const translate = ctx.locale.bind(NS)
            const sync = () => {
              const byId = ctx.sessions.list.getSnapshot().byId
              syncNotifications(
                collectPending(statuses.getSnapshot()),
                translate,
                text => ctx.locale.resolveText(text),
                onReveal,
                sessionId => {
                  const row = byId === undefined || byId === null ? undefined : byId[sessionId]
                  return row !== undefined && row !== null && typeof row.title === 'string' ? row.title : undefined
                },
              )
            }
            const onFocusChange = () => { sync() }
            const unsubscribe = statuses.subscribe(sync)
            window.addEventListener('focus', onFocusChange)
            window.addEventListener('blur', onFocusChange)
            document.addEventListener('visibilitychange', onFocusChange)
            sync()
            return () => {
              unsubscribe()
              window.removeEventListener('focus', onFocusChange)
              window.removeEventListener('blur', onFocusChange)
              document.removeEventListener('visibilitychange', onFocusChange)
              closeNotifications()
            }
          }, 'approval-popup: background notifications')
        }

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'approval-popup',
          locale: NS,
          inject: () => ({
            resolveReason: text => ctx.locale.resolveText(text),
            onReveal,
          }),
        }, ApprovalPopup))
      },
    }
  },
})
