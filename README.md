# dsh-approval-popup-mac

Approvals that only interrupt you when you actually cannot see them.

[DeepSeek Harness](https://github.com/deepseek-ai) (DSH) asks the human before a tool runs outside the sandbox. The built-in answerer renders that question as an inline card where the message composer is — perfect while you are looking at the asking Session, invisible from anywhere else.

This bundle adds three behaviours on top of the same pending request:

| Where you are | What happens |
|---|---|
| In the Session that asked | **Nothing extra.** The inline card sits where you are typing. |
| In another DSH Session or panel, window focused | A centered modal with **Open session →**, which jumps straight to the asking Session. |
| In another application | No modal — a **macOS notification** instead. Clicking it brings DSH forward and opens the asking Session. |

It mirrors the pending interaction DSH already publishes and answers through the same `PendingApproval.answer()`, so the inline card and the dialog share one lock: whichever is answered first wins, and a withdrawn request cannot be answered twice.

## Install

The bundle is plain JavaScript with no build step, so a git install needs no
build permission:

```sh
dsh plugin --profile <profile> add -w github:franckLRH/dsh-approval-popup-mac#v0.3.4
```

(`-w` is pnpm's workspace-root flag, which `dsh plugin` forwards: a profile is
its own pnpm workspace root, so without it pnpm refuses with
`ERR_PNPM_ADDING_TO_ROOT`. The **Plugins → Add plugin** dialog in the GUI passes
it for you.)

Or download `dsh-approval-popup-mac-0.3.4.tgz` from the release and install the
file:

```sh
dsh plugin --profile <profile> add -w ./dsh-approval-popup-mac-0.3.4.tgz
```

In the Web GUI both forms are available under **Plugins → Add plugin**. Quit and
reopen DSH afterwards: a new bundle's client module is loaded at process start,
not by a page reload.

## Use

| Action | Result |
|---|---|
| **Allow once** / `Enter` | grants this one action |
| **Reject** / `Esc` | refuses it |
| **Open session →** | jumps to the asking Session |
| **Decide later** | closes the dialog without answering; the inline card stays |
| `Tab` / `Shift+Tab` | cycles the buttons |
| Click the mask | never answers; returns focus to the dialog |

`Enter` is armed 400 ms after the dialog appears, so a keystroke already in flight (habitually "send") cannot become an approval. The dialog does not steal focus while you are typing in a text field.

## Requirements

- DSH `>=0.4.0-rc.1 <0.5.0-0` (declared in `engines.dsh`; other versions are refused at install time).
- Desktop or Web GUI. System notifications use the browser `Notification` API, which the DSH desktop window is allowed to use; a plain browser asks once.
- Tested on macOS. Nothing here is macOS-only — notifications and the modal work in any Electron host — but macOS is what was verified.

### Notification behaviour on macOS

A notification stays on screen for as long as macOS says, not the bundle: with the **Banner** alert style it disappears after a few seconds, with **Alerts** it waits until you dismiss it. Set it in *System Settings → Notifications → DeepSeek Harness → alert style*. The in-page dialog itself never expires — it closes only when you answer it, choose **Decide later**, or the request goes away.

Notifications are posted from the session-status subscription rather than from a React effect, so an occluded window (Chromium defers rendering for it) still gets them. If one cannot be posted — unsupported API, denied permission, a throwing constructor — the reason appears in the dialog instead of failing silently.

## What it does not do

- **No "always allow".** DSH's approval seam only has one-shot grants; this bundle does not invent a persistent one.
- **No tool arguments.** An approval request carries the tool name, reason and call id, not the arguments, so the dialog explains *which tool and why*. Use **Open session →** to read the full call in the conversation.
- **Does not modify other plugins.** The inline card still exists; the dialog is portaled above it.
- **Stops at approvals.** `ask_user_question` and similar interactions keep DSH's own UI.

## Configure

None. There are no settings, no config schema, and no credentials. Remove the bundle to go back to the inline card only.

## Releasing

```sh
pnpm version patch --no-git-tag-version   # or edit package.json
git commit -am "release: vX.Y.Z"
git tag -a vX.Y.Z -m "vX.Y.Z"
node scripts/update-index.mjs             # pins the index to this commit
git commit -am "docs: index vX.Y.Z"
git push origin main vX.Y.Z
```

Then publish a GitHub release with `pnpm pack`'s tarball. The index in
`market/index.json` is what DSH's Discover tab reads; serve it over https
(GitHub Pages, or the `raw.githubusercontent.com` URL).

## Security

The bundle adds no Host code: it never executes commands, reads files, or talks to the network. It can only *present* an approval DSH already asked and answer it with allow-once or reject. Failing to answer never grants anything — DSH fails closed.

## License

MIT
