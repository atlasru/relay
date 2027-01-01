# Relay Persistent: verifier-guided retry, paired offline experiment

**Not production validation.** These tests use restricted integer-expression synthesis, not real project coding or hosted model reasoning. A correct answer must satisfy all held-out inputs for its task. 12 task specifications were locked before running either model; 62 development examples, 9,552 disjoint held-out cases (9,611 inputs in finite evaluation domains, plus 3 development inputs outside those domains). The evaluator's own reference expressions passed all finite-domain cases; malformed syntax/unsupported calls were rejected without executing generated code.

## Results

| Model | First-pass correct | Bounded verified retry correct | Retries | First pass total | Combined total | Ratio | Completion tokens first → combined |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qwen2.5 1.5B Q4_K_M | 1/12 | 3/12 | 11 | 18.219s | 36.870s | 2.024× | 191 → 371 |
| Qwen2.5 3B Q4_K_M | 1/12 | 2/12 | 11 | 50.273s | 97.519s | 1.940× | 395 → 726 |

Gains and regressions:
- Qwen2.5 1.5B Q4_K_M: corrected range-multiples, checkerboard; regressions none.
- Qwen2.5 3B Q4_K_M: corrected checkerboard; regressions none.

## Method

- Both models use the same fixed script and exact prompt; the first generated candidate is literally shared between baseline and adaptive measurement. Temperature 0, seed 12345, 192 maximum output tokens per call; 4 CPU threads, 4096 context, one slot. Fresh prompt per task. The benchmark reports measured request time, not startup/download overhead; server prefix-cache behavior was not disabled.
- If first candidate fails the development verifier, retry exactly once with only its first concrete failure witness as data. Select the retry only if it passes all development cases; otherwise retain baseline for paired diagnostic scoring. A product should report unresolved verification, not claim success or silently choose the failed answer. Held-out examples are never included in the prompt or retry.
- The verifier interprets a bounded safe integer-expression AST; it never evaluates arbitrary Python or shell. The task description and model-generated answer should remain separate from any trusted verifier policy. The script intentionally tests only a narrow class: no hosted requests, project edits, tool loops, or arbitrary model code execution.
- No improvement in general reasoning can be claimed. Both models remain poor for this test (9/12 or 10/12 wrong after retry). These results support investigating verifier-guided bounded retries, not shipping them as a generic high-intelligence tier. Next: test stronger native high/max advertised effort against independent real coding fixtures under an explicit budget. Keep default effort unchanged. For opt-in local verifier mode, use a trusted explicit acceptance test with bounded witnesses, cancel, at most one retry initially, and unresolved state on failure.

## Provenance / reproduction

- llama.cpp b13793 official Linux x64 archive SHA-256: da8a63ff2969aa01519ce9e8d4c33af58bc44f36edc59f46a1c306d715eb2879
- Qwen/Qwen2.5-1.5B-Instruct-GGUF, qwen2.5-1.5b-instruct-q4_k_m.gguf SHA-256: 6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e
- Qwen/Qwen2.5-3B-Instruct-GGUF, qwen2.5-3b-instruct-q4_k_m.gguf SHA-256 from the official repository LFS metadata, verified against download: 626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d
- Same locked benchmark script SHA-256 b1da4acfaa54fc534aa2c5d140a1fceb09bda8aaa80a3241be26d5c4d4b773e7.
- Point an owned pinned llama-server at the verified file, alias qwen, host 127.0.0.1, port 18482, offline mode, context 4096, one parallel slot, 4 CPU threads, no WebUI/slots. Set PB_KEY and LLAMA_API_KEY to the same ephemeral value, set NO_PROXY=127.0.0.1; run the benchmark in a fresh directory. Server requests time out after 35s; benchmark stops beginning tasks after 180s; external timeout 210s and process teardown were applied in the runs.
- Files contain synthetic inputs and model responses only, no keys, real prompts, user data or binaries. Both servers terminated after runs.
