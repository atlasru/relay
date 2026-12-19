# DSH Project in Relay R6 (Windows x64)

Select **Project**, pick the specific folder and select a DSH model. Basic
operations are listing a directory, reading UTF-8 text, creating a new text
file, and replacing one exact, unique fragment in an existing text file.
**Chat** continues to use the same DSH account/model flow with no tools. The
ordinary OpenCode path is separate.

- Picking a folder permits model-requested reads of permitted text within that
  folder for the project session. If the model is remote, requested contents
  go to that provider. Don't select a project with sensitive data you would not
  send to that model. The guard blocks common credential paths but does not
  classify every file's actual contents.
- Each write requires one native confirmation and shows its full proposed
  text/fragments, exact path and SHA-256. No hidden tail is written.
  The proposal limit is 4 KiB per fragment and at most 9,000 bytes for the
  entire escaped review. Files can be up to 128 KiB. Excessively long lines
  may be truncated when read. Existing destination files cannot be overwritten
  via the create tool; edits check the exact preimage again.
- No shell, folder creation, delete, move, symlink, junction, alternate data
  stream, hardlink or non-text access from this project mode. If an online-only
  folder is rejected, choose a local checkout without reparse points.
- The only network tool is public, noncommercial-use Open-Meteo weather. The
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
  a new project session. Installing or reverting to R5 does not change any old
  chat, but the newer project mode and its sessions require R6.
- The official account and chat history are not rewritten. Project plugin
  registration is in the owned Host's temporary R6 patch. The DSH process
  itself uses its private CWD; the user's path is not a DSH working directory.
- Token totals come from DSH session projections; input tokens exclude cached
  reads. No money amount is inferred when DSH doesn't report one.

To rebuild the guard on Windows x64, run `modules-r6\Build-DshFileGuard.ps1`
with the stock .NET Framework 4.x C# compiler. It updates the pinned helper
binary hash in the adapter. The shipped guard's initial SHA-256 is
`ef1a0025781b983bc377714dce9d6218bf2c97888e5cb781c53a65a8ad846c0f`.

Tests use the pinned DSH desktop Host and a synthetic OpenAI-compatible provider
on 127.0.0.1. Weather tests use a synthetic DNS/HTTPS transport. No personal
account, file or real provider is used.

