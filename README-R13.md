# Relay Desktop R13 / 0.2.9

Relay is an independent Windows x64 AI workspace using Rust, Tauri and the
system WebView2 runtime. It is not an OpenAI or other provider product.

## Upgrade an existing installation

Close earlier Relay windows, then launch `Relay-R13.exe` in the existing
prepared client directory. Keep it beside `bridge-r13.mjs`, `modules-r13` and the
prepared runtimes. The same profile/history/provider logins are retained; old
executables stay available. Do not move this development EXE by itself.

## Settings

English is the default interface language; choose Russian under Settings to
change it. Provider configuration now lives in Settings rather than the chat
sidebar. The model picker remains in the composer. Appearance supports system,
light and dark modes, four accent presets, separate UI/chat/code sizing, reduced
motion and resetting appearance without touching chat or provider data. Language
changes reload the renderer only when no draft or active operation would be lost.

## Projects

Projects group separate conversations with their own system instructions and
explicit shared project notes. Normal and DeskMate quick chats remain personal.
The selected model receives the project's instructions and notes on a project
turn. Other chats are not automatically inserted into a new conversation.
A project folder identifies a workspace, not a permission grant. File-agent
access in DeepSeek/OpenCode still uses the existing native folder approval and
scoped tools; local GGUF text chats do not receive project file tools. Different
projects using the same real folder still share that physical filesystem.
Switching OpenCode folder is explicit and blocked during active work. A project
with existing sessions keeps its original folder. Projects may be renamed and
their instructions/notes edited for subsequent turns; earlier same-session
model context can still contain earlier instructions.

Existing conversations are not silently reassigned. Older Relay versions do
not understand project membership and instructions; do not use them to
continue project sessions created with R12 or newer.

## DeskMate

The hotkey opens a mascot and a small glass input, not a conversation window.
The companion grows only for an answer, explicit visual setup or other actions;
voice dictation remains available directly from the composer. Open it from the sidebar or Ctrl+Shift+Space while
Relay is running. The global shortcut can be disabled; an existing opt-out is
retained. The unified model catalog still groups live text models by provider.

A clear question about the screen opens local visual setup. Ambiguous requests
ask which mode to use. Ordinary questions use a fresh isolated chat, without
workspace tools. Project tasks hand off to the existing scoped project agent.

Visual guidance needs explicit source selection, local preview of one frame,
and native confirmation of the exact model/destination. The active local GGUF
is offered only after verification of image capability and only if loaded with
a compatible vision projector. Otherwise explicitly configure a vision-capable
OpenAI-compatible API. Existing text-only/OAuth sessions are not silently used
for images. No background recording, automatic screenshots or automatic clicks.

Optional local speech dictation uses the pinned whisper.cpp CPU runtime and
multilingual model; the user explicitly starts/stops the microphone, reviews
and edits the transcript, then submits. There is no automatic message send.
The optional speech assets are not included in public Git; see the speech
manifest and setup documentation for the exact runtime and model hashes.

## Visuals

R13 uses matte, clean surfaces in the main shell and leaves the glass material
for the model picker and DeskMate only. DeskMate remains the 342 x 112 logical-pixel mascot
and composer at rest. The native window has no whole-window system Acrylic
backdrop or nonclient title bar; individual panels provide a restrained glass
finish. The interface uses a locally bundled typeface with real
Cyrillic and Latin support; no font CDN is required.


Original orca launcher/menu artwork and a short, nonblocking ASCII animation,
respecting reduced motion. Model picker uses restrained glass styling. The
rest retains the neutral, blue-accent desktop shell. No third-party artwork or
OpenAI logo is bundled; see `ui-r13/ORCA.md` for provenance and references.

## Build an existing prepared checkout

  $env:CARGO_TARGET_DIR = "$PWD\src-tauri\target"
  cargo build --locked --offline --release --manifest-path src-tauri-r13/Cargo.toml -j 2
  Copy-Item -LiteralPath src-tauri/target/release/relay-native.exe -Destination Relay-R13.exe
  .\Verify-R13.ps1

R13-TESTS.md records independent validation and limits. The source archive is
an overlay for the prepared runtime layout, not a standalone installer.
