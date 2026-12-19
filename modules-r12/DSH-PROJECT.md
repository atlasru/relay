# DSH Project in Relay R12 (Windows x64)

Select **Project**, pick the specific folder and select a DSH model. Basic
operations include listing and reading, creating text files and folders,
targeted text edits, renaming or moving folders, and deleting an explicitly
approved text file or empty folder. **Chat** continues to use the same DSH
account/model flow with no tools. OpenCode uses the same workspace broker for
these operations when a specific local folder is granted.

- Picking a folder permits model-requested reads of permitted text within that
  folder for the project session. If the model is remote, requested contents
  go to that provider. Don't select a project with sensitive data you would not
  send to that model. The guard blocks common credential paths but does not
  classify every file's actual contents.
- Permissions apply to this selected project session, not globally. **Read
  only** allows listing and reads, but no project mutations. **Ask first**
  (the default) shows a native confirmation for each mutation. **Workspace
  edits**, enabled explicitly for this session, lets the model create new
  folders or text files and make ordinary bounded text edits without asking
  every time. Permissions are frozen for an active turn and reset on restart.
- Folder moves and renames always require one native confirmation showing the
  exact source and destination. They move the selected directory entry and
  its contents as a unit without opening the contents or replacing the
  destination. Create one missing parent at a time: the destination's parent
  must already exist. Relative paths use `/` separators; the workspace root
  itself cannot be moved, deleted, or replaced.
- Deletions always require one native confirmation, even with **Workspace
  edits**. A folder must be empty, including hidden files. There is no
  recursive deletion. Individual file deletion works only for supported
  regular, singly linked UTF-8 project text with a matching version; its
  approval lists the exact path, byte count and SHA-256. Removal is permanent,
  not via the Recycle Bin. Empty or substantial fragment removals also ask;
  replacing the entire file with nothing is not an edit.
- The folder guard pins the workspace and all traversed parents on Windows.
  At commit it rechecks the approved parents and selected object's identity
  or content version. File creation and folder moves cannot overwrite an
  existing destination. No shell, direct access via a symlink or junction,
  alternate data stream, hardlink, or non-text content is available. If an
  online-only folder is rejected, choose a local checkout without reparse
  points. Ordinary Windows access controls and open-file locks still apply.
- Reviewed writes show the full proposed text/fragments, exact path and
  SHA-256. No hidden tail is written. The proposal limit is 4 KiB per
  fragment and at most 9,000 bytes for the entire escaped review. Files can be
  up to 128 KiB; excessively long lines can be truncated when read. Edits
  recheck the exact preimage. Use separate turns for changes that exceed the
  limit of eight mutation calls per turn.
- The only DSH network tool is public, noncommercial-use Open-Meteo weather. The
  user reviews one exact HTTPS URL per lookup (city coordinates, if needed;
  then 1–24 hourly forecast values). HTTPS is connected to a checked DNS IPv4
  address with normal hostname authentication. No redirects, user endpoints,
  credentials, cookies, file uploads, or generic web search are supported.
  Report the upstream source URL and local time zone when used. See
  [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api),
  [hourly forecast parameters](https://open-meteo.com/en/docs), and
  [service terms](https://open-meteo.com/en/terms).
- An approved write may already be committing when Stop arrives. Stop is not
  undo. Edits use a single exclusive writer handle and restore original bytes
  on handled I/O failures; they are not power-loss atomic.
- Reopened sessions remember which folder was used, not authority to touch it.
  Pick the same folder again after restarting Relay. A replaced folder needs
  a new project session. The R6 project binding format and old chat histories
  remain intact. R6 does not expose the new R12 tools or access modes.
- The official account and chat history are not rewritten. Project plugin
  registration is in the owned Host's temporary R12 patch. The DSH process
  itself uses its private CWD; the user's path is not a DSH working directory.
- Token totals come from DSH session projections; input tokens exclude cached
  reads. No money amount is inferred when DSH doesn't report one.

To rebuild the guard on Windows x64, run `modules-r12\Build-DshFileGuard.ps1`
with the stock .NET Framework 4.x C# compiler. It updates the pinned helper
binary hash in the adapter. The shipped guard's initial SHA-256 is
`1bc448fdbe3c2777d794366380aee95f0945d0070370d0fa74bd9fd517af3dce`.

Tests use the pinned DSH desktop Host and a synthetic OpenAI-compatible provider
on 127.0.0.1. Weather tests use a synthetic DNS/HTTPS transport. No personal
account, file or real provider is used.

The new folder suites exercise the native worker and the broker using separate
disposable Windows fixtures. Testing cross-parent rename or creating Windows
junction/hard-link fixtures requires a runner not blocking those Win32 calls.
The normal app has no special privilege requirement; it uses the user's
ordinary filesystem permissions.

