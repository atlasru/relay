# Windows installer (preview)

## Build and verification

The installer is built from checked-in `Installer.cs` with the Windows x64 .NET Framework C# compiler, a manifest requiring ordinary user privileges and the Relay icon. It embeds the portable client payload, its SHA-256 manifest, the full source revision and a separate small uninstaller. There is no installer-time download, driver, runtime installation, registry edit, certificate import, or app launch. Windows 11 already has .NET Framework; Relay itself still requires the installed Microsoft WebView2 runtime.

The `Windows installer` workflow looks up the successful `Windows effort preview` workflow for **the same repository, branch and full source SHA**, downloads exactly the named artifact from that run, validates its expected tracked-file layout and hashes (including the official pinned Node executable), builds the setup and verifies its embedded archive. The artifact contains `RelaySetup-<full-source-SHA>.exe` and `SHA256SUMS.txt`; it is not Authenticode-signed. A hash checks integrity, not publisher identity. Obtain the EXE and hash from the trusted GitHub run; do not bypass Windows SmartScreen, security prompts or policies.

A developer with an already extracted, verified portable CI payload and matching source checkout can build it without contacting a model provider:

```powershell
.\installer\Pack.ps1 -Payload <verified-portable-directory> -Commit <40-character-source-SHA> -Output <new-output-directory>
```

Run `installer/Test.ps1` to exercise the TEST-only setup in a scratch directory with inert payload bytes, two independent revisions and scratch-only Start Menu shortcuts. Test builds are named `RelaySetup-TEST-...`, accept a dedicated scratch root and must never be published. Production setup does not accept a directory override or silent install switch; `--verify-only` checks resources and returns an exit code without writing app files. The CI job runs this non-installing entry point on the production setup. It does not start Node or the packaged EXE.

## Install, update and remove

Close Relay before setup; setup refuses to terminate the app or its Node processes. Confirm the full source revision of the downloaded installer. Installation of that specific revision is per-user:

```text
%LOCALAPPDATA%\Programs\Relay\versions\<full-source-SHA>\Relay-R13.exe
%LOCALAPPDATA%\Relay\DesktopData\
```

The Start Menu has `Relay` and `Uninstall Relay` shortcuts in the Relay group. Relay's shortcut passes `--installed`; the setup-generated `INSTALLATION.json` marker also identifies the versioned payload. It includes schema `1`, the source revision, mode `installed`, and the verified manifest/uninstaller hashes. The setup never copies, migrates, reads or removes the user profile. The stable data directory is managed by Relay, not setup.

A subsequent explicit installer can activate another verified revision in the Start Menu. Previous version directories remain intact; setup does **not** silently overwrite an installed revision, change the working application in place, or fetch a version from the internet. To activate an earlier version, rerun its original verified installer. Reinstall of exactly the same bytes is idempotent. Setup fails if a version directory already contains different bytes, a corrupt marker/manifest, a reparse point, or an unrelated shortcut. Do not repair by blindly deleting those directories.

Use `Uninstall Relay` from the Start Menu to remove verified payload files of all retained managed versions and their own shortcuts. Before deletion it checks every managed version, known-file hashes and running processes; it refuses modified files or unreadable/invalid installation metadata. It deletes only the verified manifest-listed payload files and the setup's metadata/uninstaller, then removes empty directories. It never uses recursive directory deletion. Unknown files, unrelated shortcuts and user data remain untouched. If an unknown file was placed inside a version directory, that directory is deliberately left behind with a removal marker. A different explicit revision can be installed without touching those residual files. Reinstalling the same residual revision is refused until you move the unknown files elsewhere and remove the leftover directory. The uninstaller runs from a temporary copy so it can remove its installed image. This small disposable copy can be cleaned by normal Windows temporary-file cleanup. No uninstall registry entry or system-wide service is registered.

## Scope and limitations

- This is a source-built unsigned preview installer, not an Authenticode-signed MSI or enterprise deployment package. It does not change Windows Installer registration or automatically install WebView2.
- Integrity checks are for accidental corruption and path safety. A malicious administrator or local actor with the same user's full access can change both application bytes and its metadata; this is not an OS-enforced trust boundary.
- The isolated scratch tests run real installer code with inert files and validate actual `.lnk` arguments, explicit update, fail-closed corruption detection, uninstall preservation, unrelated shortcut collision and tampered package rejection. They do not prove the real Relay WebView, privileged interactions, antivirus reputation or an actual end-user install.
