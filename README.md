# Relay Desktop

Relay is a Windows desktop client for model chat, scoped project work, local GGUF models, and Freefall screen guidance. Built with Rust, Tauri and system WebView2. It is an independent application, not affiliated with OpenAI, DeepSeek or OpenCode.

- **Chat and projects:** DeepSeek Harness and OpenCode sessions with one-time native approvals for sensitive file changes.
- **Local inference:** connect a trusted llama.cpp server and GGUF; no model weights are bundled.
- **Freefall:** select a window or image, review the exact destination before sending, and get a guide. It does not automatically click, type, or record the desktop.
- **Windows source build:** [BUILD-WINDOWS.md](BUILD-WINDOWS.md). The source checkout is not a self-contained installer.
- **Development snapshots:** [HISTORY.md](HISTORY.md). Seven genuine release source archives, including the Electron to WebView2 transition. Import dates are distinct from the earlier development dates.

Third-party authorship and license terms are recorded in [THIRD_PARTY.md](THIRD_PARTY.md). No new license for Relay-specific work is declared by this history import.
