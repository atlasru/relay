# Relay Desktop

Relay is a Windows desktop client for model chat, scoped project work, local GGUF models, and Freefall screen guidance. Built with Rust, Tauri and system WebView2. It is an independent application, not affiliated with OpenAI, DeepSeek or OpenCode.

- **Models:** one provider-grouped picker for DeepSeek Harness, OpenCode, and local models.
- **Chat and projects:** choose a workspace and review sensitive file changes in a native permission prompt.
- **DeskMate:** a compact mascot opens quick chat, project handoff, and Freefall in the same native companion. Project work uses Relay's existing workspace and permission flow. No separate Electron process or old DeskMate credentials.
- **Local inference:** connect a trusted llama.cpp server and GGUF; no model weights are bundled.
- **Freefall:** select a window or image, review the exact destination before sending, and get a guide. It does not automatically click, type, or record the desktop.
- **Visuals:** translucent desktop and companion surfaces, offline Cyrillic and Latin typography, and original [orca artwork and bounded ASCII intro](ui-r11/ORCA.md), with reduced-motion support.
- **Windows source build:** [BUILD-WINDOWS.md](BUILD-WINDOWS.md). The source checkout is not a self-contained installer.
- **Development snapshots:** [HISTORY.md](HISTORY.md). Nine genuine release snapshots through R9 show the Electron to WebView2 transition. R10 onward records new development; prior import dates are not presented as original commit dates.

Third-party authorship and license terms are recorded in [THIRD_PARTY.md](THIRD_PARTY.md). The repository does not assign a blanket license to Relay-specific work.

See [R11 optional setup](R11-OPTIONAL.md) for offline voice and Freefall model requirements.
