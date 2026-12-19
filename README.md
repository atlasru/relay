# Relay Desktop

Relay is a Windows desktop client for model chat, scoped project work, local GGUF models, and Freefall screen guidance. Built with Rust, Tauri and system WebView2. It is an independent application, not affiliated with OpenAI, DeepSeek or OpenCode.

- **Models:** one provider-grouped picker for DeepSeek Harness, OpenCode, and local models.
- **Chat and projects:** choose a workspace and review sensitive file changes in a native permission prompt.
- **DeskMate:** quick chat and Freefall in the same native companion. Project work uses Relay's existing workspace and permission flow. No separate Electron process or old DeskMate credentials.
- **Local inference:** connect a trusted llama.cpp server and GGUF; no model weights are bundled.
- **Freefall:** select a window or image, review the exact destination before sending, and get a guide. It does not automatically click, type, or record the desktop.
- **Visuals:** original [orca artwork and bounded ASCII intro](ui-r9/ORCA.md), with reduced-motion support.
- **Windows source build:** [BUILD-WINDOWS.md](BUILD-WINDOWS.md). The source checkout is not a self-contained installer.
- **Development snapshots:** [HISTORY.md](HISTORY.md). Nine genuine release source archives, including the Electron to WebView2 transition. Import dates are distinct from the earlier development dates.

Third-party authorship and license terms are recorded in [THIRD_PARTY.md](THIRD_PARTY.md). No new license for Relay-specific work is declared by this history import.

See [R9 optional setup](R9-OPTIONAL.md) for offline voice and Freefall model requirements.
