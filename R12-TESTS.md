# Relay R12 validation

R12 adds project organization and isolated project-specific instructions and
shared context; the main shell returns to matte surfaces with glass limited
to the model picker and DeskMate.

All R12 validation below uses disposable profiles, synthetic data and fixture
providers. No real user project paths, notes, API keys, chats, microphone
recordings or desktop images are read.

## R12 checks

- Matte style renderer pass 8/8 before project UI integration: correct contrast,
  real local Inter, model popover blur, opaque rest and reduced transparency.

- 58 Node cases passed, one pre-existing Windows junction fixture skipped;
  includes 6 project registry tests: atomic persistence/restart, same-folder
  distinct project IDs, no forged or missing scope, unknown/corrupt state fails
  closed, immutable folder after chat creation, concurrent folder edit and
  latest instructions on future turns. WIC/vision, local, dictation and
  directory scoping regressions covered.
- Independent actual stdio bridge: 6/6 scoped groups with isolated inert
  adapters, including all three engines, mismatch of projectId/session, forged
  system/context, bound reads/usage/abort/prompt and permission/approval, exact
  folder, edit/restart; legacy sessions remain personal.
- Main renderer 13/13, unified catalog 8/8, DeskMate 7/7 and dedicated named
  OpenCode folder UI 4/4 after project integration. Independent actual renderer
  8/8: separate same-folder histories, search, drafts, editor, delayed creation
  guard, exact native-folder picker simulation, pending approvals, wrong-folder
  rejection, different project without inherited tools, dark/light 125% with
  no app network requests/JS/CSP errors.
- Actual pinned OpenCode runtime loopback: nine existing scoped permission
  turns, named A/B projects with distinct system instructions even on the same
  folder, update and restart, private plain chat, named text-only without tool
  declarations and no other project's context. R6-to-R12-to-R6 rollback smoke
  retained existing history and permissions.
- Actual pinned DeepSeek Harness loopback: nine scoped permission turns,
  fresh A/B project-specific system guidance (including literal braces),
  named text-only with zero tools, update after restart. Leading-only system
  providers receive DSH's native superseding system reminder on later turns.
- Local GGUF loopback: 10/10; actual model request has per-project system role
  and explicit shared notes; not saved into local conversation turns.
- Project prompts/notes are sent only with selected project turns, not
  automatically copied from other chats. Older same-thread messages may retain
  previous instructions according to provider history behavior. Named projects
  do not provide OS-level filesystem isolation when deliberately pointed at the
  same real folder. Old binaries preserve the underlying history but do not
  understand project bindings; do not use them to continue named R12 chats.
- Locked release EXE built offline in 2m19s; independent actual hidden
  Verify-R12-CompactNative PASS. Main WebView2 1.658s, DeskMate 2.847s,
  disposable DSH prewarm 19.397s. Acrylic accepted, window frameless and
  clipped 428x140 px at 125% (342.4x112 DIP), visual 718x744, restored
  exact original size/margins. No user process/profile touched. Physical
  hotkey/microphone/desktop appearance and live provider login/inference
  remain unverified. R11 EXE unchanged SHA256
  39d171a42ad09c708b8652e76489df5fc7232854af8cb91a75d338178f2b4c09.
