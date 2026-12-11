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

```sh
dsh plugin --profile <profile> add dsh-approval-popup-mac
```

Or in the Web GUI: **Plugins → Add plugin**, paste `dsh-approval-popup-mac`. A page reload picks up the client module.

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

- DSH `>=0.2.2-rc.5 <0.3.0` (declared in `engines.dsh`; other versions are refused at install time).
- Desktop or Web GUI. System notifications use the browser `Notification` API, which the DSH desktop window is allowed to use; a plain browser asks once.
- Tested on macOS. Nothing here is macOS-only — notifications and the modal work in any Electron host — but macOS is what was verified.

## What it does not do

- **No "always allow".** DSH's approval seam only has one-shot grants; this bundle does not invent a persistent one.
- **No tool arguments.** An approval request carries the tool name, reason and call id, not the arguments, so the dialog explains *which tool and why*. Use **Open session →** to read the full call in the conversation.
- **Does not modify other plugins.** The inline card still exists; the dialog is portaled above it.
- **Stops at approvals.** `ask_user_question` and similar interactions keep DSH's own UI.

## Configure

None. There are no settings, no config schema, and no credentials. Remove the bundle to go back to the inline card only.

## Security

The bundle adds no Host code: it never executes commands, reads files, or talks to the network. It can only *present* an approval DSH already asked and answer it with allow-once or reject. Failing to answer never grants anything — DSH fails closed.

## License

MIT
