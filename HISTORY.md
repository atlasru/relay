# Relay Desktop release snapshots

These commits were imported from nine saved release source archives. Commit dates
are the import dates, not claimed original development dates; unrecorded edit-level
history is not reconstructed. The tags preserve the order of the source snapshots.
The same release can have a separately staged Windows build; runtime binaries and
local test outputs are deliberately not in Git.

| Snapshot | What changed | Original source archive SHA-256 |
| --- | --- | --- |
| `snapshot/unified` | Unified desktop shell with DSH chat, OpenCode and Freefall | `66dbc28fef78887172ee33e6b8eb7af184046f76039bb8235302faf99dfc1362` |
| `snapshot/r2` | Windows packaging and desktop verification | `6c50926ec6d20c50761f68670c25ac2b3ce1af4f926532bcdc4fbd510682f88b` |
| `snapshot/r3` | Single-window Electron refinement and guarded Windows packaging | `860f22934414ae90b0493d6ba8500b6540f4da6418235dc69f9c34bbaf46c302` |
| `snapshot/r4` | Switch from Electron to native Rust/Tauri and WebView2 | `6569444aaa1cb16a885700112228c0b1f2e247e5ee66baeb1b974f453c13cc08` |
| `snapshot/r5` | Native terminal-inspired workspace, providers and usage | `80dfdea73a2c663418a0f5e04ddfcfaffb5357930615dc0f97b246bdb41a4cf7` |
| `snapshot/r6` | Scoped DSH project tools, Markdown and Freefall screenshot vision | `b5f0c6215e5cbbdfe9862b9a1927e1bab928a4190fcfec70ad866983db4f7476` |
| `snapshot/r7` | Desktop redesign, scoped directories, native permissions and live motion | `55373d17eef38c3600ce11db820016db465f72639ef893aa9f904fcf104c31f3` |
| `snapshot/r8` | Unified model picker, native DeskMate and blue-accented desktop shell | `7ef1a413b13021754fd5508a85cb1587f68551a2451bb8fd0c9921777fa7b6e0` |
| `snapshot/r9` | Unified DeskMate and Freefall; local dictation and original ASCII orca | `7dac20eb6c800b3dc6f52704dbdb065ae41d39281de2468f2c48ddd17b294a90` |

Git omits compiled helper executables and machine-local diagnostic outputs. Third-party license texts are retained even where a later archive omitted a duplicate.

## Current development

R10 (0.2.6) is a new development release on top of the recovered R9 history,
not another reconstructed historical snapshot. The existing `snapshot/*` tags
remain the original import records. The R10 release notes identify the
verified source and test coverage. R11 continues normal development.

| Release | What changed | Verified source archive SHA-256 |
| --- | --- | --- |
| 0.2.6 | Compact DeskMate mascot overlay and contextual controls | `59414fc4619f88f3dc37e46fed04f306644283eddbf3deef8ffaab032fbb3fdc` |
| 0.2.7 | Translucent desktop and DeskMate surfaces with locally bundled typography | `ddc7842795b5ada51324c706129c1ce5d77680c7a8ce595cbcfa62c7350b38db` |
| 0.2.8 | Matte workspace, focused glass, and persistent scoped projects | `747efd57c0f01103d226f23588ef0a535891eaab7b5fcdef01790a264a2bee95` |
| 0.2.9 | Settings, localization, and desktop layout fixes | `3055d857fcc8e215337c3a12977acb51172d2708d72dad120f405df0b5d5d900` |

The independently checked local package `Relay-R10.exe` (11,011,072 bytes)
had SHA-256 `3A6C5F609D769BA311AC52BC6DB4AAD568E95C8909E6595FF211BB6F2FC03F31`.
The executable is not tracked in this repository.

Local `Relay-R11.exe` (11,703,808 bytes) had SHA-256
`39D171A42AD09C708B8652E76489DF5FC7232854AF8CB91A75D338178F2B4C09`. The executable is not tracked.

Local `Relay-R12.exe` (11,756,544 bytes) had SHA-256
`CBE99BB5D5F196CB8E605F48B89BC77ECD2783C4D6EE046F2899790A4E6983E4`. The executable is not tracked.

Local `Relay-R13.exe` (11,785,728 bytes) had SHA-256
`8E3CCBF12229C8B222A763A1E23A1A4E6EDB3E26D034B905A6322E9B6E9E2835`. The executable is not tracked.
