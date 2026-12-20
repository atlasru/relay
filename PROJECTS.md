# Projects in Relay 0.2.9

A project groups explicitly bound conversations and gives them their own saved
instructions and shared note. These are separate projects even if two use the
same workspace folder. That isolates conversations, instructions and notes,
not the physical filesystem: projects using one folder share the files in it.
The folder is optional.

- In the left sidebar, use **+** beside **Projects** to create a project.
  Select it before starting a chat; the header identifies the active project
  and opens its settings.
- Start a new conversation inside the desired project to bind it there. A
  normal conversation, legacy session, or DeskMate quick chat is outside any
  project. Existing chats are not moved or reinterpreted merely by creating
  a project.
- Set instructions that describe how the model should work and put manually
  maintained shared facts in the project note (up to 12,000 and 16,000
  characters respectively). Edits apply to subsequent turns, not earlier text. Relay does not automatically
  share chat history across different conversations or summarize it into notes.
- Project instructions are supplied to that conversation's selected backend on
  each submitted message. If you choose a remote model, don't place credentials
  or other secrets in these fields; they are model inputs, not a secret store.
- Choosing a project folder does not bypass native permission prompts or allow
  access to arbitrary files. Plain chat has no file grant. File-enabled mode
  asks you to pick exactly the saved project folder using the system picker.
  Once a project has conversations its workspace stays fixed, rather than
  silently redirecting them to a different path. This revision does not delete
  projects or move existing chats between projects.

An upgrade keeps the existing profile, preferences and conversations. Older
builds don't understand project membership or instructions; don't continue R13
project conversations from an older executable.

The registry is stored with the app's existing local profile data, not in the
source checkout or a workspace folder. Project names, paths, notes,
instructions and session bindings are not bundled with the release. The
source-only audit rejects project registry exports.
