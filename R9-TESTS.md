# Relay R9 validation

All tests used disposable profiles, local/fixture models and synthetic/public
fixture data. No user chats, live model keys or microphone recordings were read.

- Unified DeskMate renderer: 5/5 full browser scenarios and 7/7 independent
  integration groups. Typed and ambiguous routing, editable speech transcript
  (no automatic submit), cancellation/stale events, model selection/pinning,
  one selected window, local preview, exact destination and send confirmation,
  visual guide and project handoff. 7/7 workflow/intent tests. R8 provider pins
  persist: a disconnected original provider fails closed rather than switching.
- Main UI: 13/13 Chromium groups, unified catalog 8/8, original orca/finite
  ASCII/glass/reduced motion 8/8. Real 125% DPI and narrow viewport fixtures;
  stable stream fade ages, finite form growth, no app egress or JS/CSP errors.
  Windows decoded the ICO in all nine embedded sizes.
- Speech: 15 pinned runtime files verified; official whisper.cpp 1.9.2 and
  multilingual tiny Q5_1 model. Clean installation with offline cache and
  idempotent manifest verification. Actual local CLI English and Russian
  speech fixtures tested; Rust unit tests of PCM/transcript and exact English
  fixture through local stdin and same-PID named pipe passed 3/3. No physical
  microphone was activated. UI transcript insertion tests 2/2. No audio files
  produced by speech flow, no external speech service.
- Freefall/local model: 29 passed, 1 pre-existing fixture junction skip.
  Real WIC sanitization and owned authenticated loopback fixture verify the
  bytes sent equal reviewed bytes, one-shot approval, same-model restart
  invalidation, no fallback, exclusive slot locking, cancellation and no image
  or key in chat history. No actual WGC desktop window or live weights tested.
- Native file guard: 9/9 real Windows operations; broker/weather/local baseline
  22/22. Actual pinned DeepSeek nine-turn scoped project suite and OpenCode
  nine project turns + private chat and R6 rollback suites passed. Independent
  real OpenCode four private/project requests confirmed no project disclosure.
- No real external vision or provider OAuth request, paid inference, or actual
  global keyboard shortcut invocation was performed during isolated QA.

## Verified Windows x64 package

The hidden native smoke used the real WebView2 renderer and same-process
DeskMate IPC on a fresh disposable profile. This run reached native
renderer/bridge readiness in 1.760 s, DeskMate IPC readiness in
2.778 s, and asynchronous pinned DeepSeek Harness startup in
20.186 s. These are measurements from one test, not a performance
guarantee. No physical microphone, actual desktop-window frame, external
model request or account sign-in was used by this smoke.

The compiled Windows native suite passed 13/13. Separate real speech fixtures went
through the native process and same-PID
local pipe: an English phrase in 1.12 s and a Russian phrase with auto
detection in 1.93 s. The optional installer verified all 15 runtime/model
files (42,152,087 bytes). A physical microphone was not tested.

The tested `Relay-R9.exe` was 10,970,624 bytes, SHA-256
`F766C5FBCA880A7F2A8B9E30DBEDF111990F8BA62E1643F0AC5DAC722E549839`.
