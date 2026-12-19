# Rebuild the Relay Windows x64 file guard and update the owned sidecar hash.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem -or $env:OS -ne 'Windows_NT') {
    throw 'Build the DSH file guard on Windows x64.'
}
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$source = Join-Path $PSScriptRoot 'dsh-file-guard.cs'
$target = Join-Path $PSScriptRoot 'dsh-file-guard.exe'
$adapter = Join-Path $PSScriptRoot 'dsh-project-files.mjs'
if (-not (Test-Path -LiteralPath $csc -PathType Leaf)) {
    throw 'The Windows .NET Framework 4.x x64 C# compiler is missing.'
}
$text = [IO.File]::ReadAllText($adapter)
$pattern = 'const guardHash = ''[a-f0-9]{64}'''
if ([regex]::Matches($text,$pattern).Count -ne 1) { throw 'Expected one project guard hash in the adapter.' }
& $csc /nologo /target:exe /optimize+ /platform:x64 /r:System.Web.Extensions.dll "/out:$target" $source
if ($LASTEXITCODE -ne 0) { throw "The project guard could not be built ($LASTEXITCODE)." }
$hash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($adapter,[regex]::Replace($text,$pattern,"const guardHash = '$hash'"),[Text.UTF8Encoding]::new($false))
Get-FileHash -LiteralPath $target -Algorithm SHA256

