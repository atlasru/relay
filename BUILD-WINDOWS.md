# Build Relay Desktop on Windows x64

This is source, not an installer. The native shell is Rust/Tauri and uses WebView2. Direct DeepSeek API chat requires only pinned Node and the bridge modules; the portable CI candidate includes Node and starts without a DSH Host. Never put an existing Relay profile, project registry, a model, or credentials into this checkout. See [PRODUCT-QUALITY.md](PRODUCT-QUALITY.md).

## Portable direct layout

The new candidate is a self-contained folder with `Relay-R13.exe`, `bridge-r13.mjs`, `modules-r13/`, and `tools/node-v24.24.0-win-x64/node.exe` plus Node's license. The pinned Node checksum below applies. The optional pinned OpenCode fallback stays under `runtime/opencode/`; scoped OpenCode workspace tools also need the packaged WebSocket dependency. The existing sibling layout below remains supported for developers. No DSH credentials or Host are necessary for the direct route.

## Legacy developer layout (only with --legacy-dsh)

Use a new, short, non-synchronized directory for the build. Run all PowerShell fragments in the same shell. Example layout:

```text
RelayStage/
  client/                         # Git checkout and built Relay-R13.exe
    bridge-r13.mjs
    modules-r13/                   # includes helpers built from source below
    runtime/opencode/opencode.exe
  source/                         # pinned, patched DeepSeek Harness checkout
    apps/desktop/.desktop-build/
      development/project/desktop-runtime.json
      targets/win-x64/runtime/primary-runtime/runtime.json
  tools/node-v24.24.0-win-x64/node.exe
```

When launched with `--legacy-dsh`, Relay resolves the Node binary and Harness directory relative to the parent of the EXE's folder. Direct mode prefers its own bundled Node and does not launch Harness. The pinned OpenCode fallback is under the client folder itself; a verified local npm install takes precedence. Do not move the EXE on its own.

Install a Rust stable x86_64 MSVC toolchain, Visual Studio C++ Build Tools (x64 and a Windows SDK with C++/WinRT headers), the .NET Framework x64 C# compiler, Git, and Microsoft WebView2. Upstream Harness's artifact/primary-runtime scripts can also need Python, .NET 10 SDK and their documented native tools; use an empty build profile and plan for several GB. Downloading pinned build dependencies needs network access; chat using local models does not.

## 1. Create a build area and stage the official runtimes

```powershell
$ErrorActionPreference = 'Stop'
$stage = Join-Path $env:LOCALAPPDATA 'RelayStage'
if (Test-Path -LiteralPath $stage) { throw 'Choose a new stage directory.' }
New-Item -ItemType Directory -Path $stage | Out-Null
$client = Join-Path $stage 'client'
$source = Join-Path $stage 'source'
git clone https://github.com/atlasru/relay.git $client
if ($LASTEXITCODE) { throw 'Relay clone failed.' }
```

Download [Node.js 24.24.0 Windows x64](https://nodejs.org/en/blog/release/v24.24.0)
and extract the `node-v24.24.0-win-x64` directory into `$stage\tools`.
Check the publisher checksum before execution:

| Artifact | SHA-256 |
| --- | --- |
| Node Windows x64 ZIP | `97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc` |
| Extracted `node.exe` | `48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e` |
| [OpenCode v2.6.3 Windows x64 **baseline** ZIP](https://github.com/anomalyco/opencode/releases/expanded_assets/v2.6.3) | `53688462b53f541ed44f375f011753e1b9bbda5ded79c3d3b0ab28b385ccc760` |
| Extracted `opencode.exe` expected by Relay | `fa835dbab886b31ae05fd706e1a603131024d3a7c8abd9ab9ab0330074506080` |

Check using `Get-FileHash -Algorithm SHA256 -LiteralPath <path>`. Place the extracted OpenCode binary in `$client\runtime\opencode`. Keep its [MIT license](https://github.com/anomalyco/opencode/blob/v2.6.3/LICENSE). The OpenCode Desktop installer or non-baseline binary is not a substitute.

Relay also detects the locally installed official Windows x64 npm `@opencode/cli` runtime in the user's normal `%APPDATA%\npm\node_modules` installation (no PATH/CMD/PowerShell npm shim, downloads or auto-updates). It accepts stable 2.x versions at least as new as the 2.6.3 fallback, validates the CLI/native package metadata and native executable hardlink, verifies the embedded Authenticode signature against the expected Anomaly Innovations publisher and Microsoft verified code-signing issuer using Windows cache-only trust policy, and checks file identity/hash before startup. The runtime's authenticated loopback API must report that exact selected version, process ID and URL before Relay becomes ready; incompatible APIs fail closed. Local certificate-chain/revocation data must already be cached; if verification fails, the exact pinned bundled runtime is used when available. Alternative package-manager layouts, unsigned executables and redirected install roots are not automatically trusted. This fallback does not execute an unverified local file.

The detected install paths are discovery-only; the launched OpenCode still receives the isolated Relay home/config/cache/data environment, no project config, disabled updates, and exact deny-rule enforcement. The reported `ready.version` is the actual checked runtime rather than the bundled version. `ready.source` distinguishes `installed` and `bundled`, with `fallbackReason` for rejected local candidates.

## 2. Prepare DeepSeek Harness's Host

The pinned version is [0.3.0-rc.4 at 9e7a095](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b). The Relay Host patch is extracted from the actual historical R3 patch in `snapshot/r3`; it carries forward startup/profile isolation, the local model overlay and disabled session upload defaults. The old Electron UI overlay is not needed by Relay's native renderer.

```powershell
$pin = '9e7a0955611d0ce6ad198b8b750cbb90ee1d120b'
$patch = Join-Path $client 'patches\dsh-native-host.patch'
git init --template= $source
if ($LASTEXITCODE) { throw 'Could not initialize a new Harness checkout.' }
git -C $source config --local core.autocrlf false
git -C $source config --local core.longpaths true
git -C $source fetch --depth=1 --no-tags https://github.com/deepseek-ai/deepseek-harness.git $pin
if ($LASTEXITCODE) { throw 'Could not fetch the pinned Harness source.' }
git -C $source checkout --detach FETCH_HEAD
if ($LASTEXITCODE -or (git -C $source rev-parse HEAD) -cne $pin) { throw 'Harness pin mismatch.' }
git -C $source apply --check $patch
if ($LASTEXITCODE) { throw 'Relay patch does not match that source.' }
git -C $source apply $patch
if ($LASTEXITCODE) { throw 'Relay patch was not applied.' }

$node = Join-Path $stage 'tools\node-v24.24.0-win-x64\node.exe'
$env:PATH = "$(Split-Path -Parent $node);$env:PATH"
$env:DSH_TELEMETRY_DISABLED = '1'
Push-Location -LiteralPath $source
try {
  corepack pnpm@11.28.5 install --frozen-lockfile --ignore-scripts
  if ($LASTEXITCODE) { throw 'Harness dependency installation failed.' }
  corepack pnpm@11.28.5 run build:artifacts --serial
  if ($LASTEXITCODE) { throw 'Harness host build failed.' }
  corepack pnpm@11.28.5 --filter @deepseek-ai/dsh-desktop run prepare:primary-runtime
  if ($LASTEXITCODE) { throw 'Harness primary runtime build failed.' }
} finally { Pop-Location }

& $node --experimental-transform-types (Join-Path $client 'scripts\prepare-dsh-host.mjs') --prepare
if ($LASTEXITCODE) { throw 'Harness development project setup failed.' }
& $node (Join-Path $client 'scripts\prepare-dsh-host.mjs') --check $stage $client
if ($LASTEXITCODE) { throw 'Required staged runtime is incomplete.' }
```

The helper generates the workspace-linked Host project from already built artifacts using the pinned upstream development-project API. It does not open Electron or start a session. It refuses to replace an existing development project. The complete fresh Harness install/build remains an external staging step; the checked files are not recreated merely by compiling the client.

## 3. Build and test the client

```powershell
Set-Location -LiteralPath $client
$revision = 'r13'
.\scripts\Build-RelayHelpers.ps1 -Revision $revision
$env:CARGO_TARGET_DIR = Join-Path $client 'relay-build'
cargo build --locked --release --manifest-path "src-tauri-$revision\Cargo.toml"
if ($LASTEXITCODE) { throw 'Relay build failed.' }
Copy-Item -LiteralPath (Join-Path $env:CARGO_TARGET_DIR 'release\relay-native.exe') -Destination "Relay-$($revision.ToUpperInvariant()).exe"
.\Verify-R13.ps1
```

The helper builder runs the checked-in C# and C++ build scripts and pins the hashes of the locally built results. Different toolchains/build paths can produce different binaries; a hash in the source is a consistency pin, not a publisher signature. The scripts default to the MSVC/SDK paths used for the reference build; pass `-Msvc`, `-SdkRoot` or `-SdkVersion` to `Build-RelayHelpers.ps1` when needed. After Rust dependencies are cached, you can add `--offline` to the Cargo build.

`Verify-R13.ps1` launches the native WebView and DSH with a disposable hidden profile. It does not open a sign-in page or query a provider. Launch the EXE from this folder after closing another Relay instance; do not uninstall your older version merely to test. On a clean build, Node + app can still host a local GGUF model even when upstream provider logins have not been configured. GGUF requires a trusted external `llama-server.exe` and model file; neither is included.

Source-only/loopback tests after building helpers:

```powershell
& $node --test tests-r13/dsh-weather.test.mjs tests-r13/freefall-vision.test.mjs tests-r13/local-engine.test.mjs
cargo metadata --locked --offline --no-deps --manifest-path src-tauri-r13/Cargo.toml
python scripts/audit-release.py
```

History through R9 includes imported release snapshots with honest import dates. R10 onward records new development. See [HISTORY.md](HISTORY.md) and [THIRD_PARTY.md](THIRD_PARTY.md).

The app embeds the licensed [Google Sans WOFF2 fonts](ui-r13/fonts/README.md) from this checkout; the Windows build needs no font download or conversion tool.

Local dictation is optional and not part of the required dependencies above. R13 reuses the verified R9 speech runtime at `runtime/speech-r9`; do not rename it. See [R13-OPTIONAL.md](R13-OPTIONAL.md).
