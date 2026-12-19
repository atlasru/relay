# Third-party notices and source history

This repository publishes Relay's source snapshots, not installed third-party runtimes. Original asset and project names identify their authors only. The public repo does not imply affiliation with or endorsement by DeepSeek, OpenAI, OpenCode or other vendors.

| Component | Provenance |
| --- | --- |
| DeepSeek Harness | [Pinned source and MIT license](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/LICENSE). Full R3 desktop overlay and patch in `snapshot/r3`; necessary Host parts in `patches/dsh-native-host.patch`. [License text](licenses/DSH-LICENSE.txt) and [upstream notices](licenses/DSH-THIRD-PARTY-NOTICES.md) retained. |
| OpenCode | [v2.6.3 MIT license](https://github.com/anomalyco/opencode/blob/v2.6.3/LICENSE), also [retained here](licenses/OpenCode-LICENSE.txt). Relay calls the documented local server. Official binaries are staged separately; no OpenCode runtime is redistributed by this repository. |
| Freefall | Upstream MIT notice preserved with the adapters. R7 uses Relay's own compiled helper from checked-in source; R2–R5 depended on separately installed upstream Freefall. See [R7 notice](modules-r7/LICENSE.freefall). |
| Marked 18.0.11 and entities 8.0.0 | Vendored Markdown lexer and entity decoder; [provenance and notices](ui-r7/markdown-VENDOR.md), including MIT and BSD-2-Clause license texts in the same folder. |
| Build/runtime dependencies | Rust/Tauri and Node retain their upstream licenses. [Build guide](BUILD-WINDOWS.md) documents how to obtain staged dependencies; no dependency executable, model weights or signed packaging material goes into Git. |

No blanket license is asserted for new, project-specific work by importing these snapshots. The individual upstream notices continue to govern the parts to which they apply.
