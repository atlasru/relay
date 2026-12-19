# Relay R11 validation

R11 presents a premium glass treatment and a bundled user-interface typeface.
The previous R10 compact shape, stage dimensions, application data and
provider/capture/voice boundaries are preserved.

All validation below uses isolated fixture profiles and synthetic backgrounds.
No user desktop capture, private chats, secret keys, microphone recordings
or paid provider calls are used.

## R11 checks

- 52 Node cases passed, one pre-existing Windows junction fixture skipped. Dictation insertion, DeskMate workflow, Freefall WIC and exact review, local inference, directory scoping, weather and Markdown rendering exercised.

- Main renderer: 13/13 UI smoke, 8/8 catalog, 8/8 visual-review. Includes
  static material, banner, loaded local font, real in-app popover blur,
  opaque reduced-transparency fallback, 125% DPI, keyboard, safe Markdown,
  existing response motion and zero application egress/JS/CSP errors.
- DeskMate renderer: 7/7, including exact 342x112 launch footprint, voice
  cancellation/no autosend, staged one-frame review and model scope,
  opaque fallback/restoration, reduced motion and narrow layouts.
- Independent actual renderer: 15/15 across both surfaces, keyboard,
  permission boundaries, Cyrillic, 100%/125% DPI, 290-DIP forced-colors
  DeskMate with visible mascot eyes, 660-DIP main, opaque high contrast.
- Dedicated actual font glyph audit: 6/6 Chromium CDP checks in both
  surfaces at 12 px and 125% (Latin, Cyrillic incl. Ё, italic). Actual
  bundled Inter Variable, no fallback glyphs or application egress.
  Both WOFF2 and OFL notice hashes recorded in ui-r11/fonts/README.md.
- Native Windows policy and geometry: 4/4; high contrast, effects disabled,
  energy saver, unsupported/unknown DWM fail closed to solid. Read-only
  WinRT on MateBook reports effects enabled and high contrast disabled.
  `cargo check --locked --offline --release` passed.
- Final locked release built offline in 3m32s. Actual hidden Windows
  `tests-r11/Verify-R11-CompactNative.ps1` passed. WebView2 ready 2.373s,
  DeskMate 3.426s, disposable DSH prewarm 38.118s. Win11 DWM accepted
  requested acrylic material in quick, visual and restored modes. At 125%
  actual HWND quick 428x140 px (342.4x112 DIP), visual 718x744, restored
  exactly 428x140, all within work area with same margins, clipped unused
  upper-left in quick/restored, frameless. Actual appearance over a live
  desktop, physical hotkey/microphone and live provider authentication
  remain unverified. Browser screenshots use synthetic backdrops and data.

Previous R10 EXE preserved byte-for-byte (SHA-256
3a6c5f609d769ba311ac52bc6db4aad568e95c8909e6595ff211bb6f2fc03f31).
