# DSH engine in Relay R4

The Windows R4 app starts the pinned Desktop Host on plain Node 24, as a private child. Its Web/RPC server receives a per-launch cookie through upstream's process IPC handshake and listens on an OS-selected 127.0.0.1 port. Relay's WebView does not receive the cookie or navigate to the Host.

## User flows

- Choose DSH for chat. The Host is launched on demand; the Relay window need not wait for it. The opened DSH profile is independent of the earlier Relay install and is not imported.
- DeepSeek Account uses the upstream browser authorization, PKCE, and loopback callback. Relay asks upstream for the supported web completion variant to avoid handing off to upstream Desktop; after committing the grant, the Host redirects the browser to the official platform confirmation https://platform.deepseek.com/dsh/authorized, with login_source=web. Relay polls the local account state. A live provider webpage or sign-in has not been tested with a real account.
- DeepSeek API is a distinct credential method. The native settings layer stores an API key in the upstream DSH credential provider. No key is returned to the frontend. A custom OpenAI-compatible provider can be saved using HTTPS or an explicit HTTP 127.0.0.1 port.
- The DSH preset is chat-only with no declared tools and an isolated read-only policy. Files, terminal, project actions and their permission prompts are OpenCode's responsibility in the native UI. Existing R3 mode is unchanged.

## Dependencies and checks

This adapter needs the already-prepared R3 runtime under the Relay Windows base directory: source/apps/desktop/.desktop-build/development/project, the matching targets/win-x64 runtime, and the pinned regular Node executable in tools. It does not import Electron, copy the old profile or download runtimes. The sidecar invocation includes --experimental-transform-types for the pinned upstream profile and authentication helpers.

Run tests/dsh-native.test.mjs with Node's --test. Run tests/dsh-smoke.mjs with --experimental-transform-types on the staged machine to test the actual Host. The latter uses a fresh diagnostic profile, a loopback-only compatible test provider, and a synthetic key; it does not call DeepSeek or a paid provider.
