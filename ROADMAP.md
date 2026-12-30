# Roadmap

Relay is a model-agnostic Windows desktop workspace for chat and scoped project work.
The priority is inference quality, reliability and distribution rather than another visual redesign.
Versions below are targets, not release dates or promises. A milestone ships only after its exit criteria are met.

## Current baseline — 0.2.9 (R13)

- Native Rust/Tauri shell using system WebView2; Windows x64.
- Provider adapters for DeepSeek Harness, OpenCode and local GGUF (external llama.cpp).
- Scoped projects, conversation history, model picker, DeskMate, Freefall and optional offline dictation.
- Source and historical snapshots are published. A self-contained, tested public Windows download is not yet available.
- [R13 verification](R13-TESTS.md) records the historical native and fixture tests. It also records the existing cross-parent directory-move failure and the limits of hidden UI testing. Live provider and clean-machine compatibility are not established by those tests.

## 0.3.0 — Desktop distribution (next)

- [ ] Create a reproducible Windows x64 release stage from a tagged source revision. Separate application files, pinned runtimes and per-user profile data.
- [ ] Make first-run setup explicit: detect WebView2, Node and provider runtimes, install or guide setup only where required, and explain missing provider dependencies. Do not start a provider or download a model merely by opening the app.
- [ ] Validate an isolated fresh profile, normal and repeated startup, offline/error states, provider discovery, cancellation, and safe project permissions. Resolve the known cross-parent move limitation or keep the unsupported operation disabled.
- [ ] Publish a versioned **preview** on GitHub Releases with a documented install path, supported providers, dependency/license notices, SHA-256 manifest, source commit, upgrade/rollback notes and explicit limitations. Do not place bulky runtime binaries or credentials in Git history.

**Exit criterion:** a tester on a clean Windows x64 environment can install, open and use every advertised mode with the documented prerequisites. Unsupported modes are clearly unavailable, not silently broken. See [release checklist](RELEASE-CHECKLIST.md).

## 0.3.x — Inference engine and effort profiles

- [ ] Normalize the actual provider model/effort catalogs; expose native reasoning levels only where advertised for the exact model and confirm the selection before a request.
- [ ] Add an opt-in high-effort profile (working name: Persistent), with cancellation, elapsed-time/token budgets, visible stage progress and reliable final-response delivery. Never silently loop, bill more calls, change provider, or extend tool permissions.
- [ ] Benchmark default vs highest supported native effort on fixed, independent tasks using fresh sessions. Record successful acceptance tests, scope compliance, failures, latency, usage and cost when available.
- [ ] Evaluate verifier-guided retries separately, with bounded attempts and independent tests. Do not ship repeated prompting as a quality improvement without evidence. Keep default effort unchanged unless results justify a change.
- [ ] Establish a reproducible local-inference baseline for context length, throughput, memory use, quality, and cancellation on supported GGUF setups.

**Exit criterion:** measured improvements for the supported model/task class, explicit cost and delay tradeoffs, a clean rollback to default, and no new permission bypasses. Local or hosted outcomes must be labeled separately.

## 0.4.x — Reliable project workflows

- [ ] Explicit scoped workspace context, selective file retrieval, repository maps and versioned project notes. Keep persistent project memory distinct from inference effort.
- [ ] Safe task checkpoints and interrupted-task recovery that never automatically replays writes, requests or paid operations.
- [ ] Test-guided editing, reviewable diffs, immutable audit records and predictable rollback behavior. Extend regression fixtures for permission prompts, path boundaries and untrusted tool output.
- [ ] Provider-neutral diagnostics with redacted logs, export/import and clear configuration recovery.

**Exit criterion:** reproducible project tasks complete against isolated acceptance tests, cancellation and restart do not duplicate writes, and the user can see what changed and why.

## 0.5.x — Companion and polish

- [ ] Tie DeskMate animation to actual recording/request/response states. Evaluate an optional local mascot renderer with reduced-motion and no-WebGL fallbacks; preserve the current chat, hotkey, project and Freefall behavior.
- [ ] Verify desktop composition, accessibility, DPI, keyboard navigation and resource cleanup on real Windows surfaces.
- [ ] Improve onboarding, status presentation and update experience without adding advertising text to the working interface.

**Exit criterion:** measured improvements in startup, resource use or interaction quality without compromising earlier release gates.

## Out of scope for now

- An all-new UI or a new Electron rewrite.
- Unbounded autonomous agent loops, silent external actions or automatic permission escalation.
- Claims of a faster or smarter model without task-specific results.
- macOS/Linux builds, custom model training and bundled model weights until the Windows baseline is dependable.
