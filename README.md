# Relay Desktop

Relay is a Windows desktop client for model chat, scoped project work, local GGUF models, and Freefall screen guidance. Built with Rust, Tauri and system WebView2. It is an independent application, not affiliated with OpenAI, DeepSeek or OpenCode.

- **Settings:** English by default, Russian available, with providers managed in Settings, appearance presets, separate UI/chat/code sizing, keyboard shortcuts and reduced motion.
- **Models:** one provider-grouped picker for DeepSeek Harness, OpenCode, and local models.
- **Projects:** separate named projects with an optional workspace folder, their own instructions and notes, and explicitly bound conversations. See [project setup](PROJECTS.md).
- **Chat and project permissions:** choose a workspace and review sensitive file changes in a native permission prompt.
- **DeskMate:** a compact mascot opens quick chat, project handoff, and Freefall in the same native companion. Project work uses Relay's existing workspace and permission flow. No separate Electron process or old DeskMate credentials.
- **Local inference:** connect a trusted llama.cpp server and GGUF; no model weights are bundled.
- **Freefall:** select a window or image, review the exact destination before sending, and get a guide. It does not automatically click, type, or record the desktop.
- **Visuals:** matte workspace, glass for the model picker and DeskMate only, bundled Cyrillic and Latin typography, original [orca artwork and bounded ASCII intro](ui-r13/ORCA.md), and reduced-motion support. Long prompts use a full-width scrollable composer. DeskMate uses panel-only glass rather than whole-window Acrylic.
- **Windows source build:** [BUILD-WINDOWS.md](BUILD-WINDOWS.md). The source checkout is not a self-contained installer.
- **Roadmap and releases:** [ROADMAP.md](ROADMAP.md) and [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md). The current public source is a development baseline, not a validated downloadable installer.
- **Development snapshots:** [HISTORY.md](HISTORY.md). Nine genuine release snapshots through R9 show the Electron to WebView2 transition. R10 onward records new development; prior import dates are not presented as original commit dates.

Third-party authorship and license terms are recorded in [THIRD_PARTY.md](THIRD_PARTY.md). The repository does not assign a blanket license to Relay-specific work.

See [R13 optional setup](R13-OPTIONAL.md) for offline voice and Freefall model requirements.
