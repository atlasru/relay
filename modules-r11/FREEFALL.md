# Visual guidance in DeskMate (Freefall)

DeskMate can answer a text question or help with a selected window or screenshot
file. Routing a question into the visual flow does not capture or send anything.
Select a visible supported Windows application window or pick an ordinary local
PNG/JPEG file. Check the model and recipient, then review one captured frame.
Relay sends exactly the reviewed JPEG and the task only after a separate native
confirmation. It does not click, type, stream the desktop or fall back to
another window, model, or endpoint. The result is manual guidance, with an
optional marker on the reviewed frame. Stop cancels current work but cannot
recall bytes the recipient already received.

## Available models

- **Running local GGUF:** Load a compatible model and its multimodal projector
  (`mmproj`) under Local models. Relay checks the already running, authenticated
  and privately owned `llama-server` instance for actual image input and text
  output. Recent builds advertise this in `/v1/models`; older builds with
  matching model alias may advertise image input in `/props`. A filename or
  a projector path alone does not make a model eligible. Opening the chooser
  does not start an engine or run an inference request. A restarted model
  needs a fresh selection and preview; approval cannot silently switch to its
  replacement. The launch alias and loopback authorization key stay private.
  One local inference slot is shared by chat and visual guidance.
- **Explicit OpenAI-compatible API:** Use a vision model ID, API base URL and
  optional API key. An explicit compatibility check uses `/models` to list
  model IDs, but an ID being listed is not proof of vision support. Remote API
  URLs require HTTPS with a valid server certificate; HTTP is allowed only on
  loopback. No redirects, proxies or hidden fallbacks. Only the exact displayed
  endpoint receives the key and the confirmed image/task. Account sessions
  from DeepSeek Harness and OpenCode are not silently reused for screen data:
  their image-capable attachment surfaces are not this direct, exact-recipient
  path. A provider may keep the image and prompt according to its own policies.

Relay does not store the API key, frame, or vision reply in its chat history.
For a window it checks the owning process, process start time, thread and window
identity before capture with Windows Graphics Capture; protected, minimized,
unavailable or otherwise unsupported windows fail closed. No whole-desktop
fallback. For a file it verifies the Windows picker grant and file identity
before WIC decodes it. The file must be a local ordinary PNG/JPEG up to 5 MiB,
8,192 px per side and 16 million pixels. Device/remote paths, alternate streams,
links, junctions and changed files are rejected. The local capture/decoder
strips metadata and can downscale the frame, and the file path stays local.

## Build and verification

The installed `freefall-capture.exe` is a small bundled helper built from
`freefall-capture.cpp`, not another runtime downloaded on launch. To build it
use `powershell -NoProfile -File modules-r11/Build-FreefallCapture.ps1 -VerifySynthetic`
with MSVC x64 and a Windows SDK containing C++/WinRT headers. If you intentionally
build the helper yourself, update the package-consistency pin in
`freefall-process.mjs` for that verified binary; the digest is not a publisher
signature. See the repository's build instructions for the full native app.

Run the following with the pinned Node 24 runtime:

```powershell
node --test tests-r11/freefall-local.test.mjs tests-r11/freefall-vision.test.mjs tests-r11/freefall-image.test.mjs tests-r11/local-engine.test.mjs
```

The local vision test runs the R11 bridge and native Windows WIC against an
isolated authenticated loopback contract fixture. It checks real JPG bytes,
frozen source/destination, exact frame digest, native gates, no serialized
credentials or history, a shared inference slot, cancellation, and stale
approval after restarting the same model. It does not prove actual model
quality, remote account authorization or capture of a real user window.

