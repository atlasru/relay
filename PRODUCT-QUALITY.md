# Relay product quality gates

Relay is a desktop application, not a collection of development runtimes.
Source remains open; "product quality" describes engineering and interaction quality, not a license change.

## Scope of the first self-contained candidate

- Windows x64, WebView2, native Tauri shell and pinned bundled Node.
- DeepSeek official API text chat without a DSH Host. Flash and Pro with declared native effort.
- DSH 0.3.0-rc.4 remains an explicit legacy developer option, not a required component.
- Own local, bounded history, rename/restore/archive and native no-overwrite TXT/JSON export. Incomplete answers are not represented as successful responses.
- Optional current-Windows-user DPAPI credential storage; no key import, no credential returned to renderer.
- Optional OpenCode, GGUF, voice and DeskMate remain separate capabilities. Missing optional runtimes must not block chat. Unsupported buttons/states must be explained, not disguised.
- Unsigned per-user installer candidate for an exact verified source revision; stable installed data is separate from portable profiles. Explicit newer-version setup, no silent updater or deletion of old user data.
- No new claim of generic Persistent quality. Native high/max is not Persistent; local multi-pass remains experimental. A future adapter may do bounded, verified read-only retries, with explicit budget and cancellation, only after it demonstrates measurable value.

## Release gates (all required before calling a build stable)

| Area | Acceptance |
|---|---|
| Startup | First launch on a clean Windows profile, no DSH, no dev toolchain, no API key; usable UI before network. Offline starts and settings work. |
| Packaging | Reproducible locked build, self-contained required dependencies, SHA-256 manifest, license notices, safe install/uninstall and upgrade paths. No personal data bundled. |
| Provider | Explicit API key entry, correct statement about billing, authenticated request through official endpoint, streamed response, token metrics, actionable authentication/rate-limit/network failures, no silent fallback or retries. |
| Persistence | Restart/reopen history and interrupted turn status; process exit clears session-only key; optional encrypted key restored only on the same Windows account; disconnect removes saved key. |
| Cancellation | Abort request stops display and transport; incomplete text is shown honestly; no background paid retry. |
| Permissions | Direct chat cannot access project files or tools. Existing optional project engines preserve their explicit scoped permissions. Foreign/untrusted text cannot alter tool permissions. |
| Appearance | First-run, chat, model picker, settings, error and empty states on both themes and narrow+wide windows; clear hierarchy, restrained surfaces, readable contrast and keyboard focus; no sales language in working UI. |
| Reliability | Synthetic API contract tests, real bridge integration, native Windows tests, browser UI flows, clean-machine acceptance. Live tests require explicit approved credentials/budget. |
| Distribution | Installer, signing, update/rollback, data export/backup, support diagnostics and accessibility checks before public stable release. |

A local preview is not a stable release merely because it compiles. Keep the existing installation and profile untouched until acceptance is done.

## Developer verification

Run the direct provider tests and a real offline bridge integration from the root:

```powershell
node --test tests-r13/deepseek-direct.test.mjs
node tests-r13/direct-bridge-smoke.mjs
```

The direct bridge test does not send an API request. It starts the real bridge with an empty base folder, configures a synthetic key without validating it remotely, checks rejected project actions, then reopens local history. The provider tests inject a synthetic transport. Native CI also tests Windows credential protection independently. Running production DeepSeek requires a key explicitly supplied by the user; no real inference is needed to validate startup.
