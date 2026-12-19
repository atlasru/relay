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
