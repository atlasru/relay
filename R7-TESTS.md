# Relay R7 validation

- Windows native Rust checks: 7 passed. This includes engine/session/request
  binding for one-time consent, and native path, URL, and image stamp checks.
- Real pinned sidecar smoke: all four engine statuses; actual DeepSeek
  Harness and OpenCode start, provider discovery, new sessions, unavailable
  billing where appropriate, and orderly stop, using isolated profiles.
- GFM/Markdown regression: 7 browser scenarios passed (streaming, bold,
  tables, fenced code, inline copying, strict CSP, inert raw HTML and links).
- Local/GGUF bridge, Freefall selected-file and vision transport, Open-Meteo
  transport: 28 passed, one junction check skipped under executor policy.
  Used isolated loopback fixtures, native WIC conversion and certificate
  checking. No user windows, real provider credentials, or live requests.

Detailed integration and visual results are below. No reauthentication with
the user's account was performed and real window capture was not revalidated.
- Windows filesystem broker: 16/16 native helper and broker tests passed
  (scoped disposable fixtures). Covered nested mkdir, real file edits,
  nonempty same-parent and cross-parent moves, Unicode case-only renames,
  empty directory deletion, singly approved file deletion, no overwrite,
  replacement/stale target and parent identity, junctions and hardlinks,
  rejection and cancellation, and all three permission modes.
- OpenCode 2.6.3, actual runtime with loopback model: all three modes,
  private chat without project tools, verified directory and file changes,
  forged/cross-session/replayed decisions rejected. Independent real-engine
  run covered Stop during a pending approval and subsequent prompt, common
  restart behavior, and rejection when switched to a different directory.
  The normal scoped mode does not offer native shell and unrestricted tools.
- Independent Chromium UI: normal and compact screens (including 125% scale),
  dark and light, nonblocking auto-start after event listener, opt-out, no
  unsolicited prompt or auth window, access dialog, formatting, and reduced
  motion. Used an inert synthetic chat dataset, not the live user's data.
- DeepSeek Harness, actual pinned runtime with loopback model: nine turns
  across private chat and all three permission modes; create, edit, rename,
  delete, and after restart, preserved history/binding and required the
  workspace picker again. Independent fixture covered native approvals.
- Actual OpenCode R6 -> R7 -> R6 rollback retained the prior tool policy
  and all three conversation turns in a shared disposable profile.
- A second independent real DeepSeek Harness run passed 18 fixture turns through
  the file/permission matrix and isolated engine restart/rebind.
- Preliminary native packaged WebView2 smoke, fresh profile: UI ready in
  3.40 s; actual DSH ready in 38.06 s, asynchronously, without model calls.
- Final production renderer: 13/13 Chromium UI groups, no JS/CSP violations
  or application egress in the fixture. Screen sizes 1280 and 1920, a 125%
  scaled 1280x800 capture, dark and light, controls, responsive overlays,
  startup/opt-out/manual stop, project permissions, and other routes.
- Motion assertions: real active/waiting light band disappears on completion
  and Stop; an existing streamed article stays mounted while a newly received
  fragment fades in. Composer size transition is 165 ms. System reduced motion
  suppresses the animations; there is no synthetic typing delay.
- Final verified native package: WebView2/bridge ready at 3.014 s and the
  actual DSH engine ready at 39.521 s on a fresh isolated QA profile.
  EXE 10176512 bytes, SHA-256:
  0F20246DB483AADF5D6E3E00A63AEB8F8563F89C9D8EBBF9AC448EE3C6D3923D.
  R6 executable hash unchanged.
