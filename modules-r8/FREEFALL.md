# Freefall for Relay Desktop R8

Freefall gives visual guidance on one image at a time. Select a visible, supported Windows app window, or intentionally choose a local PNG/JPEG screenshot with the file picker. Enter a task, an OpenAI-compatible base URL, a vision-capable model ID, and an API key if required. Model discovery is optional: **Check model** uses only the submitted endpoint and key to call `/models`; it sends no task or image. A model being listed does not guarantee vision support.

**Показать снимок окна** first asks permission to capture a single selected window.
**Проверить снимок** decodes just the selected local file. Neither action sends an
image or task to a model. Review that exact JPEG in Relay, then choose **Отправить
модели**. A native confirmation shows the selected source, exact destination and
model, and a task summary. Only after approval does the model receive the displayed
JPEG; it is not re-captured from a window or re-read from disk. **Не отправлять**,
Stop, leaving Freefall and expiration discard the staged image. The response is a
manual guide; if the model gives a valid coordinate, Relay marks it on the same
image. A follow-up requires a new review and confirmation. Freefall does not click,
type, record audio, stream the desktop, or use desktop capture as a fallback. Stop
cannot retract data already sent.

- A remote endpoint must use HTTPS and a valid certificate; local HTTP is restricted to loopback. Redirects are rejected. Only the explicit endpoint gets the submitted key. If the provider is remote, its own policies determine what happens to the image and task after receipt. The key, capture and preview are not written to disk by Freefall. Avoid windows containing private information the chosen provider should not receive.
- Relay's `freefall-capture.exe` is a small app-specific Windows x64 helper built from `freefall-capture.cpp`. [`CreateForWindow`](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow) targets a single HWND. Relay revalidates the target including its owning process, process start time, and window identity, and fails closed if it cannot get that exact window. A desktop capture is never used as a fallback. Only a supported visible, non-minimized window on the current active input desktop can be captured. Protected or unavailable frames fail closed.
- Screenshot files must be ordinary local PNG or JPEG files up to 5 MiB, 8,192 px per side and 16 million pixels. No remote paths, alternate streams, symlinks, junctions or cloud-only files. Relay probes file identity and timestamps at selection and again before preparing the preview. The chosen file is revalidated by Windows handle identity before reading image bytes. A file replaced or changed in between requires a new selection. The resulting JPEG is downscaled if needed, strips original metadata, and only the image and task (not its local path) go to the vision endpoint.
- Native Windows WIC decode/encode and file-to-loopback vision were tested with synthetic PNG and JPEG files, including re-encoding and exact marker previews. Native capture permission was not confirmed: an offscreen synthetic WGC trial was denied, and no user windows were tested. Provider sign-in and live paid model sessions were not tested. This is visual guidance, not a desktop-action executor.

## Build and verification

From the checkout root, run `.\scripts\Build-RelayHelpers.ps1 -Revision r8` on Windows with MSVC x64 and a Windows SDK containing C++/WinRT headers. The script supports `-Msvc`, `-SdkRoot`, and `-SdkVersion`. The tested versions were MSVC 14.39 / SDK 10.0.22621.0. A different toolchain can produce a different hash; update the package-consistency pin in `freefall-process.mjs` only when intentionally packaging a rebuilt helper. The hash is not a publisher signature. This app does not download the helper at use time or require third-party Freefall runtime installation.

Run Node 24 with `--test tests-r8/freefall-vision.test.mjs tests-r8/freefall-image.test.mjs` for transport, consent and synthetic file tests. The TLS fixtures use OpenSSL and an ephemeral test-specific CA, never the system trust store. The Windows-backed image test verifies JPEG encoding with a synthetic image. These tests do not capture any live windows. Synthetic tests are not exposed in the app UI.
