# Windows release checklist

This checklist applies to a downloadable Relay Desktop preview, not merely a source snapshot. Start with [BUILD-WINDOWS.md](BUILD-WINDOWS.md) and the [roadmap](ROADMAP.md).

## Stage and build

- [ ] Freeze the source revision, app version and runtime pins. Use a fresh stage; never package a developer workspace or existing Relay profile.
- [ ] Build required helpers and the native client from source. Record toolchain versions, source revision and build output hashes.
- [ ] Run the stage preflight. A missing DSH Host must be reported as unavailable; a standalone EXE is not the complete Relay runtime.
- [ ] Decide which provider runtimes the release actually supports. Include only redistributable components and their license notices, or document the exact verified installation steps for external dependencies. Keep model weights, provider credentials and private signing material out of all artifacts.
- [ ] Record signing status accurately; do not imply a self-signed or unsigned executable has a trusted publisher identity.

## Test the advertised download

- [ ] Verify package structure and hashes after extraction in a fresh directory, including non-default install paths.
- [ ] Run source and isolated loopback regression tests. Record skips and failures. Recheck the existing cross-parent move problem from [R13-TESTS.md](R13-TESTS.md); do not claim support if it remains unresolved.
- [ ] Exercise the actual native WebView2 app with a disposable profile: first run, subsequent run, shutdown, cancellation, empty/missing provider catalog, and no-provider offline behavior.
- [ ] Smoke-test every advertised provider capability with a harmless fixture. Paid/live tests require an explicit budget and fresh test credentials; fixture-only tests are not proof of live API compatibility.
- [ ] Verify sensitive workspace changes require approval; no unattended file writes, capture, or transmission occurs merely by starting the app.
- [ ] Check Windows DPI/accessibility, clean exit, and update/rollback without destroying an existing profile.

## Publish

- [ ] Inspect archive membership from the actual output, not the build directory. No user chats, .env, tokens, cookies, account databases, private keys, local logs, test profiles, absolute machine-local paths or model weights. Run the existing release audit and a final artifact-specific check.
- [ ] Keep source, notices and third-party obligations intact. [THIRD_PARTY.md](THIRD_PARTY.md) documents component provenance; it does not license Relay-specific work as a whole.
- [ ] Attach the validated versioned package, SHA-256 checksum file and concise release notes to a GitHub Release marked pre-release until clean-machine checks justify a stable label. Tag the exact tested source revision.
- [ ] Verify the actual uploaded assets and their hashes using a fresh download. Document supported/unsupported modes, prerequisites and known failures in the release notes.
- [ ] Keep the prior version available. If validation fails, do not publish or mark the release stable.
