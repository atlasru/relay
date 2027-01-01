# Relay Desktop

Relay is a Windows desktop client for model chat, scoped project work, local GGUF models, and Freefall screen guidance. Built with Rust, Tauri and system WebView2. It is an independent application, not affiliated with OpenAI, DeepSeek or OpenCode.

- **Settings:** English by default, Russian available, with providers managed in Settings, appearance presets, separate UI/chat/code sizing, keyboard shortcuts and reduced motion.
- **History:** rename, archive/restore and export direct DeepSeek text chats to TXT or JSON; no automatic deletion or overwrite.
- **Models:** one provider-grouped picker for the direct DeepSeek API, optional OpenCode, and local models. The legacy DSH adapter is opt-in.
- **Projects:** separate named projects with an optional workspace folder, their own instructions and notes, and explicitly bound conversations. See [project setup](PROJECTS.md).
- **Chat and project permissions:** choose a workspace and review sensitive file changes in a native permission prompt.
- **DeskMate:** a compact mascot opens quick chat, project handoff, and Freefall in the same native companion. Project work uses Relay's existing workspace and permission flow. No separate Electron process or old DeskMate credentials.
- **Local inference:** connect a trusted llama.cpp server and GGUF; no model weights are bundled.
- **Inference backend preview:** native provider effort/variant selection and experimental bounded local persistent mode. See [inference contracts and limits](modules-r13/INFERENCE.md).
- **Freefall:** select a window or image, review the exact destination before sending, and get a guide. It does not automatically click, type, or record the desktop.
- **Visuals:** matte workspace and opaque model picker, glass for DeskMate only, bundled Cyrillic and Latin typography, original [orca artwork and bounded ASCII intro](ui-r13/ORCA.md), and reduced-motion support. Long prompts use a full-width scrollable composer. DeskMate uses panel-only glass rather than whole-window Acrylic.
- **Windows source build:** [BUILD-WINDOWS.md](BUILD-WINDOWS.md). The portable Windows candidate ships its required Node runtime; the experimental per-user installer packages the exact same verified source revision and preserves user data. See [installer documentation](installer/README.md). See the [product quality gates](PRODUCT-QUALITY.md) before calling a build stable.
- **Development snapshots:** [HISTORY.md](HISTORY.md). Nine genuine release snapshots through R9 show the Electron to WebView2 transition. R10 onward records new development; prior import dates are not presented as original commit dates.

Third-party authorship and license terms are recorded in [THIRD_PARTY.md](THIRD_PARTY.md). The repository does not assign a blanket license to Relay-specific work.

See [R13 optional setup](R13-OPTIONAL.md) for offline voice and Freefall model requirements.
