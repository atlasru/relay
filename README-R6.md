# Relay R6 / 0.2.2 (Windows)

This is the R6 revision of Relay R5. The native app uses Rust/Tauri and system WebView2; no Electron. Launch Relay-R6.exe from this existing r4-native folder after fully closing Relay-R5.exe. All three builds share the same application identity and Data profile. R6 uses its own bridge-r6.mjs, modules-r6 and ui-r6; R5 binaries and sources are retained for rollback. Existing chats/authorization are unchanged. R6 project-specific DSH sessions require R6; do not assume earlier versions can run their tools.

## Changes

- The home retains the terminal composition. Conversation typography and Markdown now use a more readable ChatGPT-style presentation, with real headings, emphasis, links, lists, tables and literal fenced code. There is no raw HTML execution or auto-loaded image. HTTPS links require explicit native confirmation.
- DeepSeek Harness chat remains chat. A new explicitly selected Project session uses scoped file tools. Select a folder to grant it, and reselect the bound folder after restarting. The selected model provider can receive relevant file text; writes/edits show the full bounded proposed text and exact path, and need one-time native review. No arbitrary shell for DSH. Large edits must use the separate OpenCode project engine. Open-Meteo geocoding/short hourly weather is a narrowly scoped public HTTPS tool; each exact URL requires review. Test fixture only, no live forecast/account used. DSH token counts are upstream reported usage, not invented billing.
- Freefall uses a selected window or a manually selected local PNG/JPEG screenshot, then one native confirmation identifying the exact image source and selected local/HTTPS vision endpoint. The app does not click or type. Any visual guide markers are suggestions. Windows Graphics Capture helper compiled and rejects unrelated HWND identities; actual screen capture could not be verified in the restricted executor. The chosen-image path is an alternative, not a tutorial. Remote transport and capture consent were tested against isolated HTTP/TLS fixture endpoints, not paid real services. API key is held for the run, not persisted in plaintext by Freefall.
- API spending is an OpenCode-reported estimate for a selected session where available. Other providers may report tokens without money; the application does not replace missing data with $0.

## Staging/build

Keep the surrounding prepared RelayWin-20261219 parent containing the pinned Node and DSH runtime, and existing pinned OpenCode runtime. R6 helper executables are built from included modules-r6/dsh-file-guard.cs and modules-r6/freefall-capture.cpp; see Build-DshFileGuard.ps1, Build-FreefallCapture.ps1, DSH-PROJECT.md and FREEFALL.md. R4 engine docs/license notices remain historical; R6 project and Freefall docs take precedence for R6.

  $env:CARGO_TARGET_DIR = "$PWD\src-tauri\target"
  cargo build --locked --offline --release --manifest-path src-tauri-r6/Cargo.toml
  Copy-Item -LiteralPath src-tauri/target/release/relay-native.exe -Destination Relay-R6.exe
  .\Verify-R6.ps1

Hidden native smoke uses a separate QA state and never user windows, accounts or active profiles. Source archive excludes Data, user keys, live screenshots, compiled Rust caches, and temporary upstream probes.
