# DeskMate for Relay Desktop

DeskMate is Relay's compact companion, adapted from
[atlasru/deskmate 3.1.1](https://github.com/atlasru/deskmate/tree/2b0900b00349c2e4fb5b84631f16204f1db3fbec).
The classic blue mascot with paired white eyes and the short answer / open-chat
interaction come from the original; see [the MIT notice](../ui-r8/DeskMate-LICENSE.txt).
No Electron, additional model account, second agent process, or migration of
DeskMate's standalone application data is involved.

## Open and use

- Click **DeskMate** in Relay's sidebar, or use **Ctrl+Shift+Space** while Relay
  is focused. To use that shortcut from other windows, enable **DeskMate из
  любого окна** in Relay's settings. Registration only lasts while Relay is
  running, is optional, conflicts fail visibly, and doesn't install a keyboard
  hook or add Relay to Windows startup.
- **Вопрос** uses the active model from Relay's single model catalog, including
  a loaded GGUF. It creates a separate chat with no project tools; the prompt
  and completed answer are in Relay's corresponding history. A short preview
  appears in DeskMate, and **Открыть этот чат** opens the full result in Relay.
  Closing the window cancels its current answer. Stop never replays a prompt.
- **Проект** hands the typed task to Relay as a draft. It uses the existing
  scoped workspace agent rather than granting DeskMate filesystem access.
  If a draft already exists, Relay asks before appending. Choose a model and
  workspace there and send the task manually. File writes follow the selected
  session permission mode. No tools are enabled in the separate quick chat.
- **По окну** opens Freefall with the task as a draft. Choose an ordinary
  visible app window or a PNG/JPEG, and a model with image support (local or
  external OpenAI-compatible API). The screenshot is first reviewed locally.
  No task or image is sent without a second explicit approval. The exact
  reviewed JPEG is sent once, regardless of what is later visible in that
  window. The response gives manual steps and can highlight visible controls
  on that same screenshot. Freefall does not click or type.
- Native Freefall's capture dialog identifies the single window before taking
  one frame, and tests and screenshot fixtures use no actual user windows.
  The selected source may be unsupported by Windows Graphics Capture; then
  Freefall explains the failure instead of using the desktop.
- Provider shortcuts fill explicit API addresses; they don't log into a
  provider or guarantee that a selected model supports images. A **Check
  models** click only makes an authenticated model-list request to the
  indicated API. Stop, discard, leaving Freefall and expiration clear the
  staged image and native grant. A transmitted frame cannot be recalled.

## Isolation and verification

The compact local WebView2 opens lazily in the same Relay process, with only
its typed actions exposed. It cannot invoke the generic engine bridge, file
picker, outside links, screen capture or permission commands. Trusted Relay
handles narrow intents (new quick chat, stop, open a model, open chat, project
draft or screen-help draft). This is not a process-wide Windows sandbox.
OpenCode quick chats use the engine-owned empty workspace and are recognized
as tool-free after reopen/restart. A granted project and its permissions aren't
inherited by a quick chat.

Run the following with Node 24:

    node --test tests-r8/deskmate-workflow.test.mjs tests-r8/freefall-vision.test.mjs tests-r8/freefall-image.test.mjs
    node tests-r8/deskmate-browser.mjs <path to playwright index.mjs> <path to Chromium exe>

The browser test uses the actual application renderers with local synthetic
IPC/model and image fixtures. Verify-R8.ps1 checks native hidden WebView2
startup and the DeskMate state roundtrip without reading the live profile.

