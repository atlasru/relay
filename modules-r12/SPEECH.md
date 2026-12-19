# DeskMate offline dictation (Windows x64)

Click the microphone once to record, click again to stop. Recording has a hard
20-second cap. Escape / close / focus loss cancels. The same button works for
text chat, project handoff and on-window requests because the result is inserted
into the editable prompt only. Nothing is submitted until you send it.

The built-in mic path records the Windows default input into a bounded 16 kHz
mono memory buffer and passes WAV to a short-lived, hidden CPU Whisper process
through stdin. The transcript returns through a random local Windows pipe,
restricted to the child PID; remote pipe clients are rejected. No recording or
transcript file is created by this path. There is no cloud dictation fallback,
no audio sent to providers, no microphone access in headless QA, and no idle
recording. If Windows denies microphone access, use text or enable desktop app
microphone access in Windows Settings.

## Optional, explicit installation

From the Relay client directory on Windows:

```powershell
.\modules-r12\Install-DeskVoice.ps1
```

The script verifies the official [Whisper.cpp v1.9.2 CPU x64 ZIP](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.2)
(SHA-256 `49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a`),
extracts only the fixed CLI and CPU libraries and fetches the original converter's
[multilingual Tiny Q5_1 weights](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-tiny-q5_1.bin)
(32,152,673 bytes, SHA-256 `818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7`).
Files live in `runtime/speech-r9` and are checked against `speech-manifest.json`
before launch. The program rejects mismatched files, links and extra DLLs.
Existing installations are verified rather than overwritten. Downloads are not
required to build Relay and are not embedded in the EXE or public Git history.
Use `-OfflineCache <folder>` if the original pinned ZIP and `.bin` are already
available locally. After installation, transcription works offline.

Speech language is detected automatically with the multilingual model, including
English and Russian. Very short/noisy clips can be misrecognized; edit the
recognized draft before sending. This feature does not install Windows speech
packs and is separate from Windows cloud voice typing. No spoken response/tts.

`Whisper-LICENSE.txt` retains whisper.cpp's MIT license. OpenAI's [original
Whisper model weights](https://github.com/openai/whisper#license) are MIT licensed;
this setup uses the converter's quantized redistribution.

## Test without recording

`voice::tests::actual_local_whisper_transcribes_public_audio` runs the real
native helper path with `RELAY_TEST_VOICE_WAV`, a local public WAV fixture.
It is ignored by default, checks for an expected phrase, and never opens the
microphone. `RELAY_TEST_VOICE_LANG` (default `en`) and `RELAY_TEST_VOICE_EXPECT`
provide the language and expected phrase for other public fixtures.
