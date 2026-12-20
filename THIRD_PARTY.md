# Third-party notices and source history

This repository publishes Relay's source snapshots, not installed third-party runtimes. Original asset and project names identify their authors only. The public repo does not imply affiliation with or endorsement by DeepSeek, OpenAI, OpenCode or other vendors.

| Component | Provenance |
| --- | --- |
| DeepSeek Harness | [Pinned source and MIT license](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/LICENSE). Full R3 desktop overlay and patch in `snapshot/r3`; necessary Host parts in `patches/dsh-native-host.patch`. [License text](licenses/DSH-LICENSE.txt) and [upstream notices](licenses/DSH-THIRD-PARTY-NOTICES.md) retained. |
| OpenCode | [v2.6.3 MIT license](https://github.com/anomalyco/opencode/blob/v2.6.3/LICENSE), also [retained here](licenses/OpenCode-LICENSE.txt). Relay calls the documented local server. Official binaries are staged separately; no OpenCode runtime is redistributed by this repository. |
| Freefall | Upstream MIT notice preserved with the adapters. R13 uses Relay's own compiled helper from checked-in source; R2–R5 depended on separately installed upstream Freefall. See [R13 notice](modules-r13/LICENSE.freefall). |
| Marked 18.0.11 and entities 8.0.0 | Vendored Markdown lexer and entity decoder; [provenance and notices](ui-r13/markdown-VENDOR.md), including MIT and BSD-2-Clause license texts in the same folder. |
| DeskMate | Compact mascot styling and quick companion interactions adapted from [atlasru/deskmate](https://github.com/atlasru/deskmate), under its [retained MIT license](ui-r13/DeskMate-LICENSE.txt). The old Electron runtime, cached app state, and API keys are not carried over. |
| Orca artwork | Original SVG and ASCII artwork for Relay, informed by [NOAA Fisheries' killer-whale guide](https://www.fisheries.noaa.gov/species/killer-whale). [asciiwall](https://github.com/kesakuuta/asciiwall), [SmoothUI](https://github.com/educlopez/smoothui), and [Liquid Glass](https://liquidglass.onemorethink.dev/) were reference material only. No third-party art or interface code from them is shipped. macOS and Skydive are visual references only; no Apple fonts or proprietary interface assets are bundled. |
| Whisper.cpp | Optional offline dictation uses the separate official [v1.9.2 Windows x64 CPU runtime](https://github.com/ggml-org/whisper.cpp/releases/expanded_assets/v1.9.2) and multilingual GGML model. The [MIT notice](modules-r13/Whisper-LICENSE.txt) is retained. R13 reuses the unchanged `runtime/speech-r9` layout from R9. Runtime executables and weights are not in Git. |
| Inter 4.1 | Unmodified official upright and italic WOFF2 files are bundled locally under [SIL OFL 1.1](ui-r13/fonts/Inter-LICENSE.txt). See [source URLs and SHA-256 pins](ui-r13/fonts/README.md). Relay Sans is a CSS alias only, not a renamed font distribution. |
| Build/runtime dependencies | Rust/Tauri and Node retain their upstream licenses. [Build guide](BUILD-WINDOWS.md) documents how to obtain staged dependencies; no dependency executable, model weights or signed packaging material goes into Git. |

No blanket license is asserted for new, project-specific work by importing these snapshots. The individual upstream notices continue to govern the parts to which they apply.
