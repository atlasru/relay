# Relay R5 / 0.2.1 (Windows)

This is the terminal-style interface revision of Relay R4, based on the user's layout sketch (the original sketch is not included in this archive). It keeps the native Tauri + system WebView2 window and the four local engine adapters. The upstream OpenCode terminal UI is a visual reference, not the Relay UI's rendering implementation.

Run Relay-R5.exe from the original r4-native folder. Exit Relay.exe (R4) first: the two builds share the same application ID, state, and single-instance protection. R5 uses bridge-r5.mjs and modules-r5/; R4 keeps its previous bridge and modules. Rollback: exit R5 and run Relay.exe. Existing profiles, accounts and sessions are not copied externally or reset.

The local runtimes are reused from the prepared RelayWin-20261219 tree; use the existing pinned Node, DSH project/runtime, official OpenCode, and portable Freefall runtime. See the R4 README for engine provenance and limitations. DSH is chat-only; OpenCode is the project engine. OpenCode costs shown by Relay are the engine's reported estimates for the selected session where available, not an invoice, quota balance, or calculated bill. Unknown data must stay unknown. Freefall is a consent-gated preview, not automatic clicking.

To build from this staged tree:
  $env:CARGO_TARGET_DIR = "$PWD\src-tauri\target"
  cargo build --locked --offline --release --manifest-path src-tauri-r5/Cargo.toml
  Copy-Item -LiteralPath src-tauri/target/release/relay-native.exe -Destination Relay-R5.exe
  .\Verify-R5.ps1

The hidden native smoke uses a separate QA state directory and bypasses singleton registration only for the test. The normal executable retains single-instance protection. It does not open or sign into user accounts during QA.
