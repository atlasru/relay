# Local CodeMirror 6 bundle

The Relay editor imports `ui-r13/workspace-codemirror.vendor.mjs`, an ESM browser
bundle of official CodeMirror and Lezer modules from the public npm registry.
The exact direct versions are in `package.json`; the lock file pins every
transitive package and SHA-512 registry integrity. esbuild 0.28.2 is build-only.
No runtime package install, CDN, remote grammar, or model service is used.
The pinned legacy stream modes cover C-family languages, TOML/YAML/shell, XML
(including project/XAML/SVG source), Go, standard SQL, Lua, Dockerfile, Ruby,
and Swift. These modes provide syntax highlighting, not a language server or
compiler.
All runtime dependency notices are retained in `ui-r13/workspace-codemirror-LICENSES.txt`
and in the distribution's `THIRD_PARTY.md`.

To regenerate from the checked-in source entry (Node 24.24.0, npm 11.21.3):

```sh
cd scripts/workspace-editor-vendor
npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/
node build.mjs
```

Expected SHA-256:

- `workspace-codemirror.vendor.mjs`: `ec2f7fbceec20c5e2a60ff6d39a21f73d031e8c1b4dd11b2f20cd866348701f1`
- `workspace-codemirror-LICENSES.txt`: `e8b4ba8affe9829421043f76179b7a8c00a1ec2378587acb1d5b4ef8dcbf72ed`

The adapter uses an open ShadowRoot and style-mod's constructed stylesheet
support rather than inline `<style>` or a relaxed CSP. Native file drops and
file clipboard items are blocked before editor handlers. All document changes
flow through Relay's bounded local draft validation and existing undo/redo.
Saving uses the existing explicit native Save As operation, never overwriting
an original. The bundle contains parsers and widgets, not an execution engine.
