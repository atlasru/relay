# Relay Desktop R3

Native Desktop shell and workspace are based on the MIT-licensed DeepSeek Harness, pinned to `9e7a0955611d0ce6ad198b8b750cbb90ee1d120b` (`0.3.0-rc.4`). Relay is an independent fork, not a DeepSeek, OpenAI, OpenCode or Freefall product. This package is source and a bootstrap, not a signed Windows installer.

## Windows (x64)

Extract into a short, fresh path, e.g. `C:\src\Relay`. Install Git, Node.js 24.22.3+ in the 24.x line (or 26.13.1+), and pnpm 11.28.5. Git and pnpm must be on PATH. The upstream Desktop build can require Visual Studio C++ Build Tools, Python and a recent .NET SDK for optional native helpers. The first dependency/build pass needs network access and several GB. No model or sidecar is included or installed automatically. `node bootstrap.mjs package-windows` prepares a local **unsigned portable directory** with the Windows x64 native toolchain. This opt-in build does not use DeepSeek's release configuration, updater, or signing keys.

```powershell
node bootstrap.mjs prepare
node bootstrap.mjs install
node bootstrap.mjs build
node bootstrap.mjs run
```

`prepare` refuses to overwrite an existing checkout, fetches the exact commit, checks the patch, applies it, then copies the Relay overlay. The launcher fixes `DSH_HOME`, shared agents and Chromium paths to this folder's `.relay-state`. Release packages would use the OS application-data directory under `Relay Desktop`. There is no upstream updater or DSH URI registration. Relay does not inherit the upstream `~/.dsh` or open the original cl0udly database. This storage separation is not an OS sandbox; use a scratch workspace first and review shell/file permissions. DSH's custom cloud provider settings retain upstream credential storage rules (not automatically encrypted by Relay).

## Tools

Relay uses one desktop window: Chats, OpenCode, and Freefall share a persistent, collapsible left sidebar, appearance, and Settings. The active model selector sits in the chat composer. Tool content remains in private local renderers, not separate windows. Choose **Models** for local GGUF or custom API providers. Ctrl+1 / Ctrl+2 / Ctrl+3 select Chats, OpenCode, and Freefall (Command on macOS). For the OpenCode connection use the **Server** control inside its view.

- **Start local GGUF**: select a trusted `llama-server.exe` from an official llama.cpp distribution and a `.gguf` file. Relay opens an authenticated loopback endpoint and adds it to the DSH model selector on a controlled Host refresh. Existing DSH tasks must be idle. Stop it from Models or quit Relay. Only the current process uses the runtime. Models must support the requested chat format and capabilities; transport working does not mean a 1B model reliably understands tools. Do not select a 1B model for agent work without validating it first.
- **OpenCode**: connect explicitly to a running OpenCode server using its loopback URL and credentials when enabled. Sessions already on the server are read-only in this pane; create a Relay-managed session to send prompts. Review permission prompts. Switching views keeps the OpenCode connection and selected session until you disconnect, reload the workspace, or quit Relay. Stop a running request before quitting or disconnecting if needed: losing the connection does not stop an external server or a request it already accepted. No Android OpenCode data or profile is imported automatically.
- **Freefall preview**: select the verified installed Freefall 0.3.0 runtime folder. Synthetic preview does not read the screen. Selected-app mode is Windows-only, requires a running local OpenAI-compatible **vision** endpoint and an explicit per-run confirmation, and only produces a proposed plan. It never clicks, types, records audio, or uploads the screen to a cloud API. **Stop**, leaving the Freefall view, hiding/minimizing the window, and closing the application abort the preview. This is intentionally not full Skydive parity.

## Reproducibility and attribution

Read `LICENSE.DeepSeek-Harness`, `THIRD_PARTY_NOTICES.DeepSeek-Harness.md` and the upstream repository license and notices. Freefall is a separate MIT runtime by its upstream authors; its license is preserved with the adapter material. Relay dispatches to OpenCode via its documented server API. Download the optional runtimes only from their upstream signed/checksummed sources. The source archive excludes caches, credentials, binaries and user profiles. See VERIFICATION.md for coverage and remaining limits. For a disposable Windows packaged run, set `RELAY_DESKTOP_STATE_DIR` to an absolute, new folder before launch (for example a unique folder under `$env:TEMP`); this mode avoids native protocol registration. An unset override keeps settings in Relay Desktop’s normal application-data folder.
