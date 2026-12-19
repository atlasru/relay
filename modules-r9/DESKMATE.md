# DeskMate for Relay Desktop

DeskMate is Relay’s compact assistant. It adapts the classic blue mascot and
quick-answer handoff from [atlasru/deskmate 3.1.1](https://github.com/atlasru/deskmate/tree/2b0900b00349c2e4fb5b84631f16204f1db3fbec).
The included [MIT notice](../ui-r9/DeskMate-LICENSE.txt) remains with the port.
DeskMate opens lazily in Relay's native process. No Electron, separate login,
standalone DeskMate data migration or extra resident chat engine is required.

## Use one popup

1. With Relay running, press **Ctrl+Shift+Space**, or click **DeskMate** in the
   sidebar. The shortcut can be disabled under **Настройки → DeskMate из любого
   окна**. A conflict with another application leaves the in-app shortcut and
   sidebar available. No keyboard hook or system startup entry is added.
2. Type in the single field. If offline dictation is available, press the
   microphone to start and again to finish. The transcript goes into that same
   editable draft; it is never automatically sent.
3. A normal question makes a new text-only chat through Relay's selected model.
   **Открыть этот чат** opens the full saved answer. Follow-ups are pinned to
   the original provider/model, even if you switch to another one in Relay.
   The quick chat never gets workspace tools.
4. For screen help, describe a visible control in the current window, or choose
   **По окну** before submitting. If it is unclear which you want, DeskMate
   asks **Выбрать окно** or **Ответить текстом**. Classification is local.
   It does not enumerate windows, record audio, capture, or call a provider on
   a partially typed or dictated request.
5. **В проект** puts the typed task in the existing Relay agent as a draft.
   A draft already in Relay is preserved unless you explicitly append to it.
   Pick the working folder and permissions in Relay, then send there.

## Screen help (Freefall)

The same popup lets you choose a visible window or a local PNG/JPEG file and
select a vision model. A vision-capable running GGUF with matched **mmproj**
is shown when the local engine confirms that path; an explicit **Свой vision
API** supports compatible HTTPS servers and HTTP loopback. It does not
silently use a text model or forward the API credentials of another account.
A **Проверить** click asks the chosen API for its model list, without an image.

**Показать снимок** asks permission to capture one selected window or opens the
previously picked file. No image is sent during this preview step. Verify the
exact JPEG and destination in DeskMate. **Отправить модели** opens a separate
native confirmation with the selected model, address and task. Relay then
sends the already reviewed bytes once, not another screenshot. The returned
steps and optional on-image markers are a guide; they do not click or type.

A screenshot, voice recording, and API key are not saved by DeskMate's
visual assistance. Cancel, close, or expired review releases pending work.
Already transmitted data cannot be recalled. Unsupported, minimized or
protected windows fail closed, with no capture of the entire screen instead.

## Test evidence

Node 24 runs the intent and session tests:

    node --test tests-r9/deskmate-workflow.test.mjs
    node tests-r9/deskmate-browser.mjs <Playwright index.mjs> <Chromium exe>

The five browser groups exercise the real app renderer against controlled
native, model, voice, and synthetic screenshot fixtures. They include
provider continuity (quick A → choose B → reopen A and follow up still on A),
ambiguous intents, dictation into an unsent draft, staged capture/egress,
late cancellation, project draft protection and reduced motion. The native
hidden smoke verifies real WebView2 bridge startup and DeskMate roundtrip.
Browser tests do not record the user's microphone, capture their windows or
use actual external model accounts.

