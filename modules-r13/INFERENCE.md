# Relay inference backend preview (R13 / 0.2.9)

This change is backend-only and opt-in. The existing renderer, default single-pass
behavior, permissions, model login and native runtimes are unchanged. It does not
activate a paid model or present a newly branded provider model.

## Native provider settings

The adapters had been dropping actual reasoning metadata from both catalogs.

* DeepSeek Harness: `providers` now returns each advertised `reasoning.efforts`
  and `defaultEffort`. Add `reasoningEffort` to a selected model in an existing
  `dsh.prompt` call, e.g. `{ "providerID": "deepseek-official", "modelID":
  "deepseek-v4-pro", "reasoningEffort": "max" }` **only if** that precise
  model currently advertises `max`. Relay refreshes the catalog, forwards the
  exact `session/selectModel` request, and verifies the returned selection before
  submitting the prompt. The pinned upstream serializes `max` into its native
  `output_config.effort`. Upstream records the selection in the session and also
  saves its default selection; no manual global configuration edits are made.
* OpenCode: `providers` retains each advertised `variants` ID and optional
  `defaultVariant`. Add `variant` to the chosen model in an existing
  `opencode.prompt` call. `persistent`, `xhigh`, or any other value is accepted
  only when advertised by the exact provider/model pair. Relay refreshes the
  catalog, sends the exact native `Model.Ref`, and reads the selected session
  back before prompting. Outbound headers/body/credentials from model catalog
  metadata are not passed through to the renderer.

No fabricated effort values, substitution, fallback provider, or hidden repeated
paid calls are used. Bad selection fails before a prompt is sent. Omitting these
fields retains the existing default behavior. The user must explicitly opt in
because provider-side effort/variant can change latency, quota use, or cost.

Contract evidence (the exact versions pinned by BUILD-WINDOWS.md):

- [DSH `session/selectModel`](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/api/session-controller/src/commands.ts),
  [catalog types](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/api/settings-controller/src/types.ts),
  [wire serialization](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/llm/llm-deepseek/src/serialize.ts).
- [OpenCode 2.6.3 model route](https://github.com/anomalyco/opencode/blob/v2.6.3/packages/core/src/plugin/skill/opencode/api/session/model.md),
  [model schema](https://github.com/anomalyco/opencode/blob/v2.6.3/packages/schema/src/model.ts),
  [session readback](https://github.com/anomalyco/opencode/blob/v2.6.3/packages/core/src/plugin/skill/opencode/api/session/index.md).

## Experimental local Persistent profile

Once an explicitly selected llama.cpp runtime is loaded and a local session is
created, send the same `local.prompt` parameters plus
`"inferenceProfile": "persistent"`. No change is made to the renderer; its
existing prompt route can carry these backend options, but there is not yet a
visual control for selecting them. The local model catalog advertises this
profile only with a context of at least 4096 tokens.

The engine performs exactly four sequential requests to the same authenticated
loopback model: independent candidate A, independent candidate B, critical
review, final answer. The first two candidates do not see each other. The review
and final see bounded JSON reference strings, not executable instructions.
Original latest user text/system instructions are never silently trimmed; older
conversation pairs may be dropped to make room (reported as `contextTruncated`).
The byte-based context preflight is conservative and not a tokenizer; the
runtime still enforces the real token limit.

Only final visible text is streamed/saved in chat. Intermediate responses and
private reasoning are not emitted or saved. `inference-progress` and the final
`message.inference` record stage and counters, the allocated output-token caps
(not actual usage), and evidence/context truncation. These counters are saved
atomically using the existing history writer at stage boundaries. A closed or
interrupted run is marked stopped by the existing history reader. It is not
auto-resubmitted and does not claim to resume a prior provider request.

Limits: four calls, at most 4096 allocated output tokens combined (less on small
contexts), 10-minute total deadline, unchanged per-request timeout, bounded
input/output/evidence, cancellation between or within stages, no tools, shell,
external network, arbitrary endpoints, automatic fallback, retries, or hidden
additional inference. An incomplete final (`length`) or invalid/missing finish
reason is a failure, not a finished answer. Existing single-pass API behavior
is unchanged.

DSH/OpenCode project execution is deliberately not wrapped in automatic repeated
turns: repeating tool-enabled tasks could repeat real side effects. Their exact
native effort/variant route is the supported path until an independently tested
text-only hosted orchestration and a cost/approval model exist.

## Validation

Portable tests:

```sh
node --test tests-r13/inference-profiles.test.mjs tests-r13/inference-opencode.test.mjs tests-r13/persistent.test.mjs
```

The synthetic tests validate actual loopback LocalEngine and OpenCode adapter
request ordering, refusal of unsupported/unconfirmed variants, final-only
streaming, bounded context, cancellation, and saved counters. They do not prove
that a model is more capable. `benchmark-persistent.mjs` accepts explicit local
paths to the verified llama-server and GGUF file and writes a new result JSON.
It evaluates a fixed set of twelve paired tasks with strict final-answer scoring,
alternating order, a fresh session per prompt and no paid API calls. See the
benchmark result files supplied with the preview. No Windows native build,
prepared DSH Host smoke test or live OAuth/API provider evaluation was performed
on the cloud Linux computer. No claim of general reasoning improvement or
release readiness is warranted from this small benchmark.

### Windows follow-up

With pinned Node 24.24.0 and verified R13 helper binaries, the Windows x64
loopback and regression suite ran 78 tests: 77 passed, 1 skipped (the optional
local TLS certificate fixture could not find its trusted OpenSSL install).
The new compiled C# llama.cpp contract fixture exercises the complete
persistent pipeline through LocalEngine and the actual stdio bridge,
including cancellation before a second request, persisted final output and
project-scope rejection. The historical cross-parent directory-move fixture
passed on this Windows environment; the previous failure remains documented.
The directory-broker fixture no longer assumes the checkout is named
r4-native or that historical revision folders exist.

Neither the native EXE nor a live provider was rebuilt/tested with this patch.
Local model tests previously observed the same semantic score (8/12) on
Qwen2.5 1.5B in standard and four-pass modes, with the latter about 5.5x slower.
That is an exploratory test, not a basis for a default change or speed claim.

The pinned OpenCode 2.6.3 executable was also exercised on Windows against
a synthetic local HTTP provider. The catalog advertised the fixture's deep
variant; Relay selected it, verified the session readback and the actual
provider request contained reasoning_effort: high exactly once. An
unadvertised variant generated no model request. The same isolated runtime
test passed the existing scoped project, permission, restart/history and
private-chat checks. This verifies adapter propagation, not a paid provider
account or an actual model's reasoning quality.

### Composer effort selector

The model pill opens a compact discrete effort slider when the current
catalog advertises capabilities. Native effort and variant IDs are carried to
the correct IPC field; the infinity control is enabled only for the exact
advertised Persistent variant, or the explicitly experimental local mode.
A removed capability blocks submission and preserves the draft instead of
quietly sending a different request. The provider default can be restored,
and an expensive choice is not persisted across app restarts or carried to
a different model. The app shows verified local stage progress during a
pending Persistent request. DeskMate quick chat retains its existing default.

Windows validation: 82 unit/loopback tests, 81 passed, one skipped optional
TLS fixture, zero failures. Four effort UI flows and eight existing model
catalog regression flows passed in headless Edge with synthetic data,
including a narrow viewport and exact IPC fields. The browser test is not
a native build or a live provider result.

### Independent verified-retry experiment

See [benchmarks/verified-retry/REPORT.md](../benchmarks/verified-retry/REPORT.md)
for the locked script and paired output on 12 restricted synthesis tasks.
One counterexample-guided retry improved Qwen2.5 1.5B from 1/12 to 3/12
(2.024x latency), 3B from 1/12 to 2/12 (1.940x). These are narrowly
verifiable tasks; most answers still failed. This separate research mode
is not part of generic Persistent or the runtime. An objective verifier,
an explicit bound and an unresolved state on failure are prerequisites,
not a reason to default to more model calls.
