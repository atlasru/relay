# Build user-owned helpers from the checked-in source, then pin the new local binaries.
[CmdletBinding()]
param(
    [ValidateSet('r7','r8','r9','r10','r11','r12')][string]$Revision = 'r12',
    [string]$Msvc,
    [string]$SdkRoot,
    [string]$SdkVersion
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$modules = Join-Path $root "modules-$Revision"
$buildGuard = Join-Path $modules 'Build-DshFileGuard.ps1'
$buildCapture = Join-Path $modules 'Build-FreefallCapture.ps1'
$captureAdapter = Join-Path $modules 'freefall-process.mjs'
$helper = Join-Path $modules 'freefall-capture.exe'
foreach ($file in @($buildGuard,$buildCapture,$captureAdapter)) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Pick an included Relay revision.' }
}
$pattern = "const CAPTURE_SHA256 = '[a-f0-9]{64}'"
$original = [IO.File]::ReadAllText($captureAdapter)
if ([regex]::Matches($original,$pattern).Count -ne 1) { throw 'Expected exactly one Freefall helper pin.' }

$captureArgs = @{}
foreach ($name in @('Msvc','SdkRoot','SdkVersion')) {
    if ($PSBoundParameters.ContainsKey($name)) { $captureArgs[$name] = $PSBoundParameters[$name] }
}
& $buildGuard
& $buildCapture @captureArgs
$built = Get-Item -LiteralPath $helper
if (($built.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $built.Length -lt 1024) { throw 'Invalid local Freefall build output.' }
$hash = (Get-FileHash -LiteralPath $helper -Algorithm SHA256).Hash.ToLowerInvariant()
if ([IO.File]::ReadAllText($captureAdapter) -cne $original) { throw 'Freefall adapter changed during the build.' }
[IO.File]::WriteAllText($captureAdapter,[regex]::Replace($original,$pattern,"const CAPTURE_SHA256 = '$hash'"),[Text.UTF8Encoding]::new($false))
Write-Output 'Built native file and screen helpers. Their local consistency pins were updated.'
