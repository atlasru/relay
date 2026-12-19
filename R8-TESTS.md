# Relay R8 validation

Validation uses disposable profiles, deterministic browser fixtures and loopback
models, not user chats, keys or paid provider requests.

- Chromium: 8/8 unified catalog cases, 13/13 end-to-end renderer groups, 7/7
  visual/motion groups, and 5/5 independent integration groups. Exact provider
  routing, duplicate model IDs, model/project races, history and permission
  isolation, DeskMate's private quick chat and handoff, Freefall review, light
  and dark, high DPI, keyboard and reduced motion were exercised. A focused
  stream-motion test verifies retained nodes and no fade reset across tokens.
- Actual pinned engines: both start and discover providers in an isolated
  profile. Real OpenCode and DeepSeek Harness tool/permission fixtures passed,
  including folder actions and R6 rollback. An independent OpenCode history
  and no-tools test passed four loopback turns with the private DeskMate route.
- Windows native file guard: 9/9 with actual cross-parent moves, junction and
  hard-link fixtures; ordinary restricted execution blocks some OS operations.
  Broker/weather/loopback local model tests: 22/22. Broker additionally rejects
  the whole Relay installation, including previous revisions.
- Freefall: 14 passed, 1 fixture junction test skipped under executor policy.
  Reused a real sanitized JPEG path and loopback vision service; one-shot
  approval of the exact reviewed bytes, no recapture after approval, stop,
  expiry and missing/changed sources checked. Real desktop window capture was
  not revalidated against the user's desktop. Guidance is not mouse control.
- Real provider OAuth and paid inference were not exercised with user accounts.
- DeskMate: 6/6 controller tests and 4 browser groups passed, including cancellation, stale context, handoff and inert rendered replies.

## Windows x64 executable smoke

`Verify-R8.ps1` passed on a fresh hidden profile with the actual WebView2
renderer and pinned DeepSeek Harness. From launch, the native renderer/bridge
reported ready at 2.403 s, the DeskMate renderer completed same-process IPC at
3.685 s, and asynchronous DSH startup completed at 23.995 s. These are results
from that smoke run, not startup guarantees for other PCs. This did not use a
live account, run inference, or capture a real window.

The tested `Relay-R8.exe` SHA-256 was
`587BE5045866B30581A0AEB79F4C77735D3544B88AD3DA68B4811015D30C61B7`.
