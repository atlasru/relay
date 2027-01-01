# Native DeepSeek effort and verified retry

Experiment on 2026-12-30. These are synthetic, read-only SQL engineering tasks, not a general model ranking or a benchmark of an autonomous agent. The API was called directly; the Relay adapter and DSH Host were not used for these paid measurements.

## Fixed paired experiment

Twelve SQL tasks, five held-out synthetic database seeds each (17, 31, 43, 71, 101). A task passes only when every expected row matches on all five databases. Truncation counts as failure. The task fixtures, prompts, model IDs and effort order were fixed before the first request. Independent reference SQL matched all 60 held-out fixtures and all 36 separate development fixtures. Candidate queries run in restricted, in-memory, read-only SQLite with an authorizer and computation limit.

| Model | Effort | Tasks | Hidden checks | Median seconds | Length finishes | Estimated off-peak USD |
|---|---|---:|---:|---:|---:|---:|
| deepseek-flash | high | 12/12 | 60/60 | 5.96 | 0 | 0.011094 |
| deepseek-flash | max | 11/12 | 55/60 | 10.23 | 1 | 0.017167 |
| deepseek-v4-pro | high | 5/12 | 25/60 | 114.22 | 6 | 0.116491 |
| deepseek-v4-pro | max | 8/12 | 40/60 | 57.64 | 4 | 0.095402 |

48 distinct API calls. Token caps (including thinking): Flash 4,000, Pro 6,500. No automatic retries. The first run stopped at the predeclared 20-minute batch boundary after 43 calls; the remaining five distinct calls ran in a continuation. Concurrency 3 and 4 respectively. No unknown or completed call was repeated. The paired set cost approximately $0.240154 off-peak ($0.480308 peak equivalent), using response usage and documented rates, not a billing receipt.

## Verifier-gated adaptive retry

The policy uses the high baseline and checks a disjoint developer set (seeds 19, 37, 59). A failing developer check supplies one concrete counterexample, or a format-failure witness; the next call uses native max, once. Accept a retry only if it passes all three development checks, otherwise mark unresolved. Held-out scores are not used in selecting retry tasks or accepting candidates. Flash high needed no retry. Pro high needed seven.

| Pro task | Developer checks | Hidden checks | Outcome |
|---|---:|---:|---|
| asof-price | 3/3 | 5/5 | accepted |
| longest-streak | 0/3 | 0/5 | unresolved, length |
| conditional-ledger | 3/3 | 5/5 | accepted |
| interval-union | 0/3 | 0/5 | unresolved, length |
| bounded-routes | 0/3 | 0/5 | unresolved, length |
| purchase-attribution | 0/3 | 0/5 | unresolved, length |
| nearest-owner | 0/3 | 0/5 | unresolved, length |

Seven retries, median 115.886 seconds, 252.1 seconds wall time, 38,849 completion tokens including thinking. Pro high plus one verified retry solves 7/12 tasks (35/60), leaving five unresolved. It does not beat single-pass Pro max (8/12); Flash high remains 12/12. The retry experiment cost approximately $0.079210 off-peak. Total: 55 calls, estimated $0.319364 off-peak ($0.638728 peak equivalent). The initial preflight peak ceiling was $0.77644080; the second experiment reserved $0.20098848 on top of the measured peak-equivalent initial ledger, combined ceiling $0.681296048. No additional calls were made.

## Implications for Relay

Use provider-advertised effort levels, not invented native modes. High is the economical default for this Flash workload. A bounded, verified retry is an experimental policy for tasks with a trusted deterministic verifier, not a universal improvement. Do not retry side-effecting tool actions, silently spend more tokens, or expose a retry as native Persistent. Truncation here is a first-class failure mode and may depend on the imposed output cap. Larger and different workloads, quotas, live desktop integration, and native DSH measurements remain untested. No evidence supports a four-pass policy as the default.

See the official [thinking-mode documentation](https://api-docs.deepseek.com/guides/thinking_mode/) and [pricing](https://api-docs.deepseek.com/quick_start/pricing/). Prices are the values used for this experiment, not a future price promise.

## Reproduction, no network by default

Python 3.11+:

```sh
python benchmark-sql-effort.py --selftest
python verify-reference.py
python verify-saved-results.py
```

The saved result files contain only synthetic model SQL outputs, usage and scores, not reasoning traces or credentials. The original locked script SHA-256 was 86833721171525099b5ed92e891f1f6d8a9a93fe4acf5f5ab959ebb54d064d8d. The portable copy uses process environment authentication and an explicit live/budget gate; SHA-256 798a8103c32c94f8591b83c0f39ac07e11eddec28d163ff9fcd71ddac5081fc9. The task plan and grading are unchanged.

Live reproduction is optional, paid, and requires a separately supplied DeepSeek API key in the process environment and explicit budget. Recheck current prices before running; the fixed safety estimates are historical. Never repeat a paid or possibly paid request after interruption. If a distinct continuation is needed, review the plan produced by prepare-continuation.py and assemble-runner.py continuation; the generated script is dry-run by default, requiring explicit live and budget flags. After confirming 48 unique baseline result rows in live-results.jsonl, generate the adaptive plan with prepare-adaptive.py and assemble-runner.py adaptive. The generated adaptive runner is also dry-run by default. Local run logs, plans and generated scripts are ignored by Git.
