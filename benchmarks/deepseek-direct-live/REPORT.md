# Direct DeepSeek live transport acceptance

Source candidate: `e16b8343b4766d6d2725f0cd2a6f131d11a8fe00`. Exact direct module SHA-256 `4f7f837a6c3d24ece858d3bd93cc549a45391a1dd4aeb7601db90da8f593e09a`. Node 24.24.0, Linux x64; official Node archive hash verified. The actual provider adapter, not a mocked HTTP response, called the official DeepSeek Chat Completions API on 2026-12-30. This was an isolated synthetic test, not a Windows WebView live-key test or a model-quality comparison.

| Native effort | HTTP | Expected response | Stream = stored response | Duration | Input / output tokens |
|---|---:|---|---|---:|---:|
| low | 200 | pass | pass | 844 ms | 49 / 25 |
| high | 200 | pass | pass | 560 ms | 75 / 32 |
| max | 200 | pass | pass | 1,062 ms | 104 / 60 |

The second request recalled the marker from the first user message. The third ran after closing and reopening the adapter from the same local history, confirming the prior four message rows and explicit reauthorization. All three responses finished normally, all streamed text matched stored text, usage was reported (228 input, 117 output, 94 reasoning tokens included in output). The credential was absent from the saved history and emitted events. No tool calls, no account import, no retries.

Peak-price reservation for the three exact payloads: $0.0352206 under the approved hard $0.05 ceiling. Estimated usage: $0.0002088 at peak rates ($0.0001044 at the historical off-peak rates). This is an estimate based on usage and [published pricing](https://api-docs.deepseek.com/quick_start/pricing/), not a billing receipt. The [thinking-mode contract](https://api-docs.deepseek.com/guides/thinking_mode/) provides native low/high/max. These trivial correctness probes do not establish Persistent performance or general model quality.

The separate [Windows CI run](https://github.com/atlasru/relay/actions/runs/52786583567) passed 49 backend tests, the real no-DSH bridge smoke, a native Windows DPAPI test, compilation and artifact creation. The exact portable ZIP was verified against its CI SHA-256, 40 file digests and ZIP CRC. Local native WebView2 and DeskMate QA passed in a fresh profile without a DSH host; optional OpenCode start/catalog/blank session/stop also passed. The application still needs a user-provided API key for actual desktop inference. Installer/update, migration, data export/backup, and verified Persistent are separate release gates.

## Reproduce

From the repository root with Node 24.24.0:

```sh
node benchmarks/deepseek-direct-live/smoke.mjs
```

This prints the plan with **no network or credential access**. Live execution is optional, paid and must be explicitly authorized:

```sh
node benchmarks/deepseek-direct-live/smoke.mjs --live --budget-usd 0.05
```

Supply a dedicated key via the process environment (`DEEPSEEK_API_KEY`), never through source or CLI arguments. The runner restricts destination, model, effort, maximum tokens, exact synthetic prompts and request count; it refuses calls outside the hard peak-price reservation and does not retry failures. Review current rates before any paid reproduction. The portable runner differs only in how it gets an explicitly supplied key, temporary directory handling, and its dry-run/budget gate.
