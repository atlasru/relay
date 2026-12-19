# Optional R11 setup

The Windows shell, DeepSeek Harness and OpenCode build are documented in
[BUILD-WINDOWS.md](BUILD-WINDOWS.md). Model weights and optional executables
are not included. You can use ordinary chat without setting up vision or speech.

## DeskMate

While Relay is running, `Ctrl+Shift+Space` opens the companion even
when another app has focus. You can turn the desktop shortcut off in Settings;
if it is disabled or Windows reports a conflict, select **DeskMate** in the sidebar.

DeskMate opens as the mascot and one input capsule, not a settings window.
Click the mascot to show actions; double-click it to open the main Relay window.
Reopening DeskMate returns to the compact layout and keeps an unsent draft.
Recording, replies and visual setup grow the same window only as needed.
The translucent treatment keeps the same compact target: 342 × 112 logical pixels, clamped to the monitor's usable area.

A quick question starts a new chat without inheriting an existing thread or
workspace. For project file work, send the draft to Relay's normal project
workflow and choose a folder and permissions there.

## Freefall visual guidance

Ask about the window or select **По окну** in the same DeskMate composer.
If it is unclear whether the question needs a screenshot, DeskMate asks
whether to use text or the window before any model/capture call.

Freefall can use the **currently running local GGUF** if it was started with
the model's matching `mmproj` and the app's own authenticated `llama-server`
reports image input and text output. It is not enough that a text-only model
exists in the picker. Restarting the local runtime invalidates the old run
and any pending image approval.

For another vision model, explicitly configure an OpenAI-compatible vision
endpoint and model ID. Use HTTPS for remote hosts or HTTP only on loopback.
The key is optional if that endpoint accepts requests without it. OpenCode
and DeepSeek Harness account logins are not reused as a vision credential
or silently selected as a destination.

1. In Freefall, select one window or choose a local PNG/JPEG.
2. Review the exact sanitized image shown in Relay.
3. Confirm the exact model and destination in the native dialogue, then send.
   No recapture or file reread is used to replace the reviewed bytes, and the
   image does not enter ordinary chat history.

Freefall gives instructions and can mark a suggested control on that frame.
It does not click, type, record continuously, or silently fall back to
capturing the desktop. If a target is unavailable, select another window or
choose an image explicitly. Test results distinguish synthetic/loopback
coverage from real-provider and actual desktop-window behavior.

## Local dictation

Dictation is optional. Run `.\modules-r11\Install-DeskVoice.ps1` from the
client checkout to set up the checksum-pinned Windows x64 CPU Whisper runtime
and multilingual Tiny Q5_1 model. See [the speech setup guide](modules-r11/SPEECH.md)
for the exact upstream files and SHA-256 pins, offline-cache setup and the
license. R11 intentionally uses `runtime/speech-r9`: an existing, verified
R9 speech installation is reused without a second download or rename.
A fresh install uses the R11 setup script above; Relay does not download
the runtime or weights on startup.

In DeskMate, click the microphone to record, and click it again to stop.
The limit is 20 seconds; Escape, closing or focus loss cancels. Russian and
English are detected automatically. Transcription stays local and inserts
editable text into the composer. It never automatically sends the draft.
R9 verified these same runtime files with public WAV fixtures; that test
did not open a physical microphone. See the R11 test report for current checks.
