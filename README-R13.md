# Relay Desktop R13 / 0.2.9

Relay is an independent Windows x64 AI workspace using Rust, Tauri and the
system WebView2 runtime. It is not an OpenAI or other provider product.

## Portable direct API candidate (side-by-side)

Extract the complete folder into a new directory, then open `Relay-R13.exe`.
The portable artifact includes Node; no prepared DSH Host is needed. Connect a
DeepSeek API key in the first-run UI. It is not sent until you submit a chat
request. The key can optionally be saved using Windows-user DPAPI; otherwise
it stays in process memory. API billing applies. The direct adapter supports
text chat only, with persistent local history and native low/high/max effort.
The chat actions menu can rename a conversation, archive/restore it, or save
a text/JSON export through the native Windows save dialog. Existing files are
never overwritten; archived chats remain searchable in the Archived tab.

The older DSH account/runtime integration is preserved only through the explicit
developer launch option `--legacy-dsh` and the exact older prepared layout.
Do not overwrite existing installations or import account secrets. Direct API
history is separate. OpenCode and GGUF are optional; no model weights are
bundled. On Windows, Relay discovers a verified, compatible locally installed
OpenCode npm CLI (stable 2.x), using its signed executable directly rather than
a shell shim. Relay never downloads or updates it. The verified legacy bundle
is only a fallback. See [product quality gates](PRODUCT-QUALITY.md).

## Installer candidate

The unsigned per-user setup installs a verified version folder and Start Menu
shortcuts. Installed versions share their own `%LOCALAPPDATA%\Relay\DesktopData`
profile; portable profiles are not migrated or overwritten. Running setup for
an explicit newer revision changes the launch shortcut without deleting the
previous payload. Uninstall removes only known application files and preserves
user data. See [installer documentation](installer/README.md). Optional OpenCode,
voice and local weights are not embedded in the base installer.

## Settings

English is the default interface language; choose Russian under Settings to
change it. Provider configuration now lives in Settings rather than the chat
sidebar. The model picker remains in the composer. Appearance supports system,
light and dark modes, four accent presets, separate UI/chat/code sizing, reduced
motion and resetting appearance without touching chat or provider data. Language
changes reload the renderer only when no draft or active operation would be lost.

## Workspace (IDE view)

The workbench uses a compact editor-first layout informed by the official
[Antigravity IDE agent panel screenshots](https://antigravity.google/docs/ide/agent-side-panel/)
and [IDE interface guide](https://codelabs.developers.google.com/getting-started-agy-ide#3).
The IDE is the only main layout. The activity bar switches the sidebar between
Explorer and Agent conversations (existing projects and conversations), opens
conversation search, reviews real draft changes and opens Settings. The agent
panel can be hidden independently; the Explorer and Agent widths can be dragged
or adjusted with the keyboard (Enter or double-click resets). Narrow windows
switch between the editor and agent within the same IDE. The conversation, provider/model, effort and
project stores remain unchanged. Freefall is a separate tool panel inside the
workbench, not an alternate chat layout.

The IDE includes a local file explorer and draft editor. Select a folder or individual text file in the
native picker. The tree has type-specific icons, nested keyboard navigation,
folder actions, path copying and explicit creation of a new empty file through
the native Save As picker. Ctrl+P opens Quick Open over already-listed names
and retained local drafts (no recursive scan); expand folders to list more.
Ctrl+Shift+P opens commands. Directory names are listed lazily; each file is
read only when opened. Browse up to 160 entries per directory and keep up to 32 file snapshots
(128 KiB UTF-8/10,000 lines each). Once the folder's cache fills, a successful
explicit file read may evict a clean, closed, still-listed snapshot. Dirty,
open, or no-longer-listed snapshots are retained. The locally bundled CodeMirror 6
editor provides syntax highlighting, line numbers, code folding where supported,
matching brackets, search and indentation; no runtime network dependency. Use tabs,
undo/redo and compare draft lines against the opened snapshot. Editor actions
are available via the command palette, tab context menu and keyboard shortcuts
(Ctrl+S or Ctrl+Shift+S for a copy, Ctrl+W to close, Ctrl+Tab to switch).
Save as creates only a new file under the
selected root, never overwriting the original. Drafts are held in memory;
close/reload operations confirm changes before discarding them. Mixed line
endings are normalized to LF in a changed copy; BOM and uniform line endings
are retained.

The explorer does not grant model tools, include file contents in messages,
or automatically restore a folder after restart/project switching. No
terminal, language server, autocomplete, Git staging or model-driven file
writes are included. In an older unsupported native shell, an explicit
individual-file picker can import supported text files into local drafts
without disk writes; file-policy refusals never enable this fallback.

## Projects

Projects group separate conversations with their own system instructions and
explicit shared project notes. Normal and DeskMate quick chats remain personal.
The selected model receives the project's instructions and notes on a project
turn. Other chats are not automatically inserted into a new conversation.
A project folder identifies a workspace, not a permission grant. File-agent
access in legacy DSH/OpenCode still uses the existing native folder approval and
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
finish. The interface uses full, locally bundled Google Sans variable Roman and Italic
faces ([license and pins](ui-r13/fonts/README.md)), with Cyrillic and Latin
support and no font CDN.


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
