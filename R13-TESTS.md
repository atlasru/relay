# Relay Desktop R13 verification

R13 keeps the Rust/Tauri shell and system WebView2 runtime. Validation of the
release candidate uses isolated fixtures and does not sign in to a real
provider, send production requests, or access the existing Relay profile.
Results from a previous release are not evidence for this build.

## Renderer and bridge (isolated fixtures)

- Main chat UI 13/13, unified model catalog 8/8; no application network
  requests, browser errors or CSP violations.
- Long composer 3 viewport groups: 1280×800 dark, 640×520 light at 125%,
  420×440 dark at 150%; 65-line drafts remain scrollable across the full
  input width with controls below and thin scrollbars without arrows.
- Independent integration 5/5: English default, no ready badge, scoped
  project drafts, settings/provider navigation, language persistence and
  narrow 125% layout. Named project renderer 8/8, OpenCode folder UI 4/4.
- Settings browser regression: English/Russian persistence, draft protection,
  provider overlay return, search, three theme modes, independent UI/chat/code
  size, reduced motion, accent contrast across six dark/light combinations
  and reset without changing selected language. Localized UI test also checks
  English default on a Russian browser locale, Russian project form and
  startup-only DeepSeek status.
- DeskMate renderer 15/15: English/Russian, quick/reply/visual/return layouts,
  mocked voice, 100/125/150% DPI, forced colors and pixel alpha checks against
  a synthetic wallpaper. Browser output does not prove desktop DWM behavior.
- Fonts 6/6, motion continuity 5/5, Markdown 7/7 (GFM, copy, CSP).
  Native language IPC receives exactly en/ru, with English as the process
  default; native approval dialog text was inspected and compiled, not opened.
- 55 Node tests passed (project registry, DeskMate workflow and dictation,
  directory broker, local engine fixture, vision routes and DSH weather).
  An independent stdio bridge review passed 6/6 with inert adapters.
- Separately, directory guard suite: 6 pass, 1 fail, 2 skip. Cross-parent
  move returned Windows error 6, without moving entries, on both unchanged
  R12 and R13 helper binaries (identical SHA-256). Junction and hard-link
  fixture creation unavailable in this sandbox. Not a new R13 change;
  successful cross-parent move is not claimed for this environment.


## Native Windows release

- Final locked offline release build succeeded (1m46s after source freeze).
  Relay-R13.exe: 11,785,728 bytes, SHA-256
  8E3CCBF12229C8B222A763A1E23A1A4E6EDB3E26D034B905A6322E9B6E9E2835.
- Actual hidden disposable WebView2 verification passed: main UI 1640 ms,
  DeskMate 3356 ms, real DSH prewarm 28841 ms. At 125% scale, compact
  428x140 px (342.4x112 DIP), answer expanded to 428x273, visual mode
  to 718x744, restored precisely to 428x140; anchor stable throughout.
  All surfaces frameless, clipped, inside work area; actual native chrome
  flags false and no full-window Acrylic requested or accepted.
- Hidden QA does not prove the actual live desktop composition; no physical
  hotkey, microphone, user window capture, or live OAuth/API accounts were
  exercised. The previous R12 EXE remains intact, with original SHA-256
  CBE99BB5D5F196CB8E605F48B89BC77ECD2783C4D6EE046F2899790A4E6983E4.
