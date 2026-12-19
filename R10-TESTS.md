# Relay R10 validation

R10 changes the DeskMate window and UI while retaining R9's voice and vision
backends. All checks use disposable profiles, test fixtures and loopback services;
no live chat history, keys, microphone recordings or screenshots of the user's
screen are used.

## Rechecked in R10

- 36/36 Node test cases across dictation text insertion, DeskMate workflow,
  Freefall vision, local inference adapters, weather and rich Markdown rendering.

- 16/17 native-backed Node cases passed; one pre-existing Windows junction
  fixture could not be created by the sandbox. Exact approved image bytes,
  consent, stale vision model, exclusive local slot and directory scoping
  were tested through the actual bridge and WIC helper.
- Main renderer: 13/13 Chrome smoke groups, catalog 8/8, and 5 motion
  continuity assertions, including reduced motion and 125% DPI. No egress,
  JavaScript or CSP errors in the main renderer tests.

- Actual compact DeskMate renderer: owner suite 6/6 and independent 9/9
  scenarios, including 342x112 logical pixels with only mascot/input,
  125% scale, keyboard controls, dictation/cancel without autosend, reply
  expansion, menu, reopen/retained draft, visual scope and reviewed-frame
  marker accuracy. Voice fixture 342x140; sample reply 342x216; explicit
  vision 574x595. Browser screenshot uses a synthetic wallpaper, not the
  user's screen. No JS/CSP or external app requests.
- Native geometry math 3/3: DPI and monitor work-area constraints, fixed
  compact width and stable bottom-right anchor on expansion, invalid or
  oversized layout inputs constrained. 

- Release EXE built offline with locked dependencies; independent native
  hidden `tests-r10/Verify-R10-CompactNative.ps1` passed. Actual WebView2
  ready 1.753s, DeskMate 2.926s, isolated DSH prewarm 29.712s. At 125% DPI
  quick 428x140 physical pixels, expanded 718x744, restored 428x140. Native
  windows were frameless and entirely within monitor work area, fixed margin
  72/16 DIP. The unused upper-left region is absent in quick mode. Windows
  accepted the transient backdrop API; the actual effect over a live desktop
  has not been inspected. Physical global hotkey and microphone not invoked.

## Prior R9 baseline (not claimed as R10 reruns)

R9 tested the pinned local speech runtime on English and Russian public audio
fixtures and exact-byte visual review with Windows WIC and loopback endpoints.
See the snapshot/r9 validation report for the full results. A live microphone,
provider login, external paid inference and actual screen capture have not been
verified in this revision.
