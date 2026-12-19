# DeskMate for Relay Desktop

**Ctrl+Shift+Space** opens the tiny DeskMate mascot and one glass input capsule
while Relay is running. There is no full-size chat surface at launch. The
compact native profile is **342×112 Windows logical pixels**; at normal rest
the mascot and capsule are the only visible pieces. It uses the original
compact interaction and classic blue mascot/eye geometry from
[atlasru/deskmate 3.1.1](https://github.com/atlasru/deskmate/tree/2b0900b00349c2e4fb5b84631f16204f1db3fbec).
[DeskMate’s MIT notice](../ui-r12/DeskMate-LICENSE.txt) is included. It runs
inside Relay's WebView2 process, without Electron, another resident server,
a keyboard hook, or an added Windows startup entry.

- Type in the capsule, or click the microphone to dictate (up to 20 seconds).
  Whisper runs locally when its runtime is installed. The transcript stays in
  the editable input until you choose to send it. Closing the popup, loss of
  focus during dictation, and Esc cancel microphone work.
- Click the mascot for **Модель**, **По окну**, **В проект**, **Открыть Relay**
  or **Закрыть**. The action menu, status and short answer expand only as
  needed, at the same width. Short answers are in a speech bubble; **Открыть
  чат** opens the saved response. Reopening the hidden companion resets the
  surface to the small input and preserves the draft. Double-clicking the
  mascot opens Relay.
- A normal question uses the current model and a fresh text-only chat. That
  chat remains pinned to the actual original provider and model on follow-up
  and never gets project tools. **В проект** explicitly hands off an editable
  task to Relay's existing scoped agent, without overwriting another draft.
- The global shortcut can be disabled under **Настройки → DeskMate из любого
  окна**. A conflict with another app leaves the in-window shortcut and
  sidebar entry available. Outside Relay, no shortcut works after Relay closes.

## Screen help

Visual requests and **По окну** use the same DeskMate. Ambiguous requests ask
**Выбрать окно** or **Ответить текстом** before accessing any provider.
Classification is local; typing or recording alone does not list windows or
take a screenshot. The popup expands only for guide setup, exact-frame review
and the guide. It does not turn into the full Relay chat.

Choose exactly one visible window or a PNG/JPEG and a running vision GGUF with
a matched **mmproj**, or configure an explicit compatible vision API. Clicking
**Показать снимок** requests permission to obtain a single selected frame,
without sending it. Check the local JPEG, then confirm the separate native
**Отправить модели** action with its exact model and destination. The reviewed
bytes, not a subsequent frame, go to that model once. Steps and optional
markers are displayed on the same image. DeskMate does not click or type,
capture the full desktop as a fallback, or send frames while dictating.

Windows builds and themes may vary in native backdrop strength. The capsule
has its own tinted transparent fill, contrast and highlights; reduced-motion
mode disables decorative motion. Capture and microphone permission still
depend on the selected application, Windows, and device.

## Verification

- `node --test tests-r12/deskmate-workflow.test.mjs`
- `node tests-r12/deskmate-browser.mjs <Playwright index.mjs> <Chromium exe>`

The renderer tests cover the 342×112 quick viewport, transparent body and
actual component bounds, bounded speech bubble and microphone states,
collapse on reopen preserving the draft, provider pinning, exact-frame
review, late cancellation and reduced motion. Voice, window and provider
tests use isolated fixtures unless explicitly called out as native.

