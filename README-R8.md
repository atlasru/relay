# Relay Desktop R8 / 0.2.4

Relay is an independently developed Windows desktop AI workspace. It is not
an OpenAI, DeepSeek, Anthropic, or GitHub product. The native shell uses Rust,
Tauri 2 and the system WebView2 runtime, not Electron.

## Updating an existing local installation

Close R7 (or an earlier Relay window) before launching `Relay-R8.exe` in the
existing `r4-native` folder. The shared profile, chat history and provider
logins are retained. Keep the executable together with `bridge-r8.mjs`,
`modules-r8` and the prepared runtimes; this is a side-by-side development
build, not a standalone installer. The previous executables remain unchanged.

## Daily use

- The model selector groups the real available models by provider, regardless
  of whether they are served by DeepSeek Harness, OpenCode or local GGUF.
  Search in the selector or press Ctrl+M. Provider authentication and GGUF
  loading remain explicit. Switching engine/provider from an existing chat
  opens a draft without transferring messages or project permissions.
- DeepSeek Harness starts in the background unless disabled in Settings. It
  does not issue a chat request or launch a sign-in flow at startup.
- Chat has no project tools; a chosen remote model still receives its prompt. Project mode asks for a Windows
  folder and a per-session permission mode. Read-only, ask before changes,
  and scoped workspace edits are supported by the same native file broker.
  Safe folder creation and bounded file edits are supported; move/rename and
  deletion require exact native approval. Folder deletion is empty-only.
  There is no arbitrary shell or operating-system sandbox in this mode.
- DeskMate is an optional native quick window in the same Relay process,
  adapted from atlasru/deskmate (MIT). It shares the selected model and can
  hand off a draft to Project or Freefall. Quick chat is always a new private
  conversation, and does not inherit a workspace or prior chat contents.
- Freefall is a visual guidance workflow for a selected window or image.
  Screen content is not sent without explicit native confirmation of the
  exact source and destination/model. It does not click or type for you.
- User interface: neutral graphite, blue action accents, light/dark/system
  themes, real streamed text, active progress labels, smooth form growth,
  and respect for system reduced-motion settings. Inspiration:
  https://help.openai.com/en/articles/9982051-using-the-chatgpt-windows-app
  and https://developers.openai.com/plugins/concepts/ui-guidelines.

## Build and verify a prepared checkout

  $env:CARGO_TARGET_DIR = "$PWD\src-tauri\target"
  cargo build --locked --offline --release --manifest-path src-tauri-r8/Cargo.toml -j 2
  Copy-Item -LiteralPath src-tauri/target/release/relay-native.exe -Destination Relay-R8.exe
  .\Verify-R8.ps1

The native smoke uses fresh disposable state, not the live profile. R8-TESTS.md
records validation and the known limits. Third-party engines and model weights
are not included in the public source repository. See upstream notices in
`licenses/` and `ui-r8/DeskMate-LICENSE.txt` for original DeskMate authorship.
