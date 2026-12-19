# Relay Desktop R7 / 0.2.3

Close the previous Relay window before launching Relay-R7.exe from the existing
r4-native folder. This is a new revision in the same Windows application and
uses the existing profile, history and provider logins. Do not move the EXE
without its adjacent bridge-r7.mjs, modules-r7, and the prepared runtimes.
R6 and older executables remain in place.

## Desktop workflow

- DeepSeek Harness starts in the background when Relay opens. This does not
  issue a chat request or initiate sign-in. Turn off startup in Settings.
- The rebuilt desktop shell uses a neutral light/dark palette, a collapsible
  rail, chat history and search, and a centered composer. It retains Relay's
  own identity; it is not an OpenAI product. Visual references:
  https://help.openai.com/en/articles/9982051-using-the-chatgpt-windows-app
  https://developers.openai.com/plugins/concepts/ui-guidelines
- Select a workspace using the Windows folder picker, then a project session.
  Use the shield next to the composer to change that session's access:
  read-only, ask before changes, or scoped workspace edits.
- The file broker is restricted to that folder. Models can create folders,
  rename/move within the selected workspace, and remove empty directories.
  Deleting files or folders is individually confirmed. There is no recursive
  deletion, shell escape, or automatic overwrite of a move destination.
  If a remote model reads a file, that provider receives the returned text.
- The Windows source bundle includes implementation and tests, not the user
  profile or credentials, and not the third-party model/runtime downloads.
  Existing Freefall limitations remain: choose a window or a PNG/JPEG and
  review what is sent; it produces guidance, not automatic clicks or typing.

## Build and verify

  $env:CARGO_TARGET_DIR = "$PWD\src-tauri\target"
  cargo build --locked --offline --release --manifest-path src-tauri-r7/Cargo.toml -j 2
  Copy-Item -LiteralPath src-tauri/target/release/relay-native.exe -Destination Relay-R7.exe
  .\Verify-R7.ps1

The hidden native check uses fresh test state, not the live profile, and
requires both the WebView bridge and a real pinned DeepSeek Harness startup.
See R7-TESTS.md for coverage and remaining limits.
Motion follows live work: recent text fades in as the engine sends it, the
composer expands smoothly, and the status highlight appears only while
starting, working, or waiting for approval. Reduced-motion mode disables it.
