# Verified Persistent core: offline replay

This is an experimental, provider-independent text-only verifier-first controller, not an advertised DeepSeek native Persistent mode. It is not connected to the direct-chat composer and does not execute tools. The caller must provide a **trusted deterministic task-specific verifier**, a trusted generator honoring a hard output-token cap and cancellation, and explicit attempt/time/token limits. Failed checks can provide a bounded concrete witness. Repeated candidates/witnesses, invalid usage, timeout, cancellation, missing verifier feedback and exhausted budgets stop; only a verified candidate is returned. Unknown generation usage conservatively consumes the attempted reservation. The terminal checkpoint contains metadata, not internal reasoning, candidate or witness text. There is no automatic paid resume.

## Replay of the pre-existing paired and adaptive DeepSeek trial

The replay reads the immutable 55-call synthetic SQL results recorded earlier. For each of the 24 high baselines it recomputes development feedback using only the three separate developer seeds; the corresponding seven recorded adaptive outputs are available only after a failed developer check. Held-out scores are recomputed by the restricted test fixture and used only after the controller selects a verified candidate. The replay's callbacks do not contact any provider or run additional model-generated programs; they return recorded outputs and cached deterministic developer-check verdicts.

| Model | Baseline tasks | Recorded requests replayed | Verified / hidden tasks passed | Hidden checks | Unresolved | Recorded output tokens |
|---|---:|---:|---:|---:|---:|---:|
| Flash high + conditional retry | 12 | 12 | 12/12 | 60/60 | 0 | 17,840 |
| Pro high + one verified retry | 12 | 19 | 7/12 | 35/60 | 5 | 96,902 |

New API requests: zero. All 31 recorded requests were replayed. Each of the five unresolved Pro tasks terminated on a repeated incomplete-output candidate rather than pretending success. The result reproduces the earlier adaptive policy, which is **worse than single-pass Pro max (8/12)** on this dataset. Flash high needed no retry. It validates orchestration behavior, not a new improvement in model quality or a universal Persistent mode.

## Reproduce

From the checkout root, Python 3.11+ and Node 24:

```sh
python -B benchmarks/verified-persistent-replay/prepare-replay.py | node benchmarks/verified-persistent-replay/replay.mjs
node --test benchmarks/verified-persistent-replay/core.test.mjs
```

Preparation verifies the previous benchmark's locked source digest before recalculating the synthetic developer/held-out scores. No keys, network or paid requests are needed. Do not select or tune a strategy based on the held-out grade. A user-facing verified mode still needs a legitimate explicit verifier contract, provider-specific budget handling and fresh independent quality evaluation before production release.
