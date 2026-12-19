# Relay Desktop R4

Windows x64. Rust + Tauri 2 and the existing system WebView2 runtime; no Electron window or Electron dependency at launch. This is a local, side-by-side build, not a standalone installer. The native shell opens first; the separate engines are started when needed.

## Run

Open Relay.exe in this directory after the build completes. Keep the directory together, inside its original RelayWin-20261219 parent: the pinned Node runtime and the prepared DSH runtime are reused from the parent and are not copied again. R3 and the old RelayData profile are independent and unchanged. New engine state lives in Data (the WebView2 browser profile also has its own new native application identifier). Do not uninstall R3 to test R4.

## Engines

- OpenCode 2.6.3, official x64 baseline binary, SHA-256 verified. Start from the workspace picker or its private default workspace; it runs on authenticated loopback. Account methods are the upstream model provider integrations. Complete sign-in in the official browser flow; account entitlement/provider availability still matters. Project tool approvals are explicit once/reject. This permission layer is not a Windows filesystem sandbox.
- DeepSeek Harness 0.3.0-rc.4, pinned source commit 9e7a0955611d0ce6ad198b8b750cbb90ee1d120b, runs under ordinary Node. The browser sign-in uses the official DeepSeek account page, with the web callback and upstream PKCE. The DSH route is chat-only with no agent tools; use OpenCode for project operations. Custom OpenAI-compatible provider configuration is retained.
- Local GGUF: select a trusted llama-server.exe and a GGUF (optional mmproj). Inference is loopback-only, authenticated, with cancellation and local history. No model is downloaded or bundled.
- Freefall 0.3.0: genuine official runtime (portable extraction from checksum-verified MSI, not MSI installation). Run the offline example first; real window preview needs a local vision-capable OpenAI-compatible endpoint and explicit native consent for the exact target and model. This is a preview, not automatic clicking/typing or voice, and not a cloud screen-upload service.

## Security and source

The renderer is local-only, with restricted native commands, scoped path selection, checked provider OAuth URLs and native confirmation for screen preview. An owned Windows Job contains the Node sidecar and its children; the job closes on app exit. Do not copy tokens or previous profile contents into the source archive.

Build from this checkout:
  cargo build --locked --offline --release --manifest-path src-tauri/Cargo.toml

Copy the built src-tauri/target/release/relay-native.exe to Relay.exe beside bridge.mjs and modules/. The existing RelayWin-20261219/tools/node-v24.24.0-win-x64 and prepared source/apps/desktop/.desktop-build must remain available. No standalone binary is claimed without those resources. See licenses/, runtime/opencode/LICENSE, modules/LICENSE.freefall and modules/FREEFALL.md for third-party provenance. The native shell uses Tauri under its upstream license. The R3 source/patch archive retained in the parent identifies the prepared DSH dependency.
