# Relay R6 Markdown

markdown.mjs renders a small, explicit allowlist of document nodes from GFM
tokens. It does not call the HTML renderer, set innerHTML, render remote images,
or initiate network requests. Literal/raw HTML, unsafe/relative destinations,
and unrecognized Markdown are shown as inert text. HTTP(S) links are buttons
only when the app explicitly supplies a click callback; supply onCopy rather
than an automatic navigator. Code fences retain literal content, including
Markdown files, and copy the original fence content rather than highlighted HTML.
The lexer and DOM rendering budgets give oversized/exceptional answers a
faithful plaintext fallback; streaming code is not highlighted until settled.

Vendor files were prepared offline from the existing pinned DSH dependency
installation, not fetched while working on R6:

- markdown-marked.vendor.mjs: Marked 18.0.11, MIT, unmodified lib/marked.esm.js
  except removal of the unavailable source-map reference. Source SHA256:
  05e41134d075ad3a009a748d6c779c3d83cea9b942be911c2d9abade36d1dd31.
  Copyright and license: markdown-LICENSE-marked.txt. Only Lexer is imported.
- markdown-entities.vendor.mjs: decodeHTMLStrict from entities 8.0.0,
  BSD-2-Clause, bundled for browsers with the locally installed esbuild
  0.28.2 (format=esm, platform=browser, target=es2022, minify).
  Copyright and license: markdown-LICENSE-entities.txt. Strict entity
  decoding produces text only; it is not an HTML parser.

tests-r6/markdown-smoke.mjs runs a self-contained loopback fixture in
headless Chromium. Optional positional arguments: absolute Playwright
index.mjs and Chrome executable. It uses no signed-in browser or API account.
