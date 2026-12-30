[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Payload,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
  [Parameter(Mandatory)][string]$Output,
  [switch]$TestMode,
  [switch]$TestFixture
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($TestFixture -and !$TestMode) { throw 'Synthetic payloads can only produce a TEST binary.' }
$repo = Split-Path -Parent $PSScriptRoot
function Assert-SafePath([string]$Path) {
  $current = [IO.Path]::GetFullPath($Path)
  if ($current.StartsWith('\\')) { throw 'UNC/redirected paths are unsupported.' }
  while ($current) {
    if (Test-Path -LiteralPath $current) {
      $i = Get-Item -LiteralPath $current -Force
      if ($i.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Reparse point: $current" }
    }
    $parent = Split-Path -Parent $current
    if ($parent -eq $current) { break }; $current = $parent
  }
}
$payloadPath = (Resolve-Path -LiteralPath $Payload).Path
$outputPath = [IO.Path]::GetFullPath($Output)
Assert-SafePath $payloadPath; Assert-SafePath $outputPath
if ($outputPath -eq $payloadPath -or $outputPath.StartsWith($payloadPath.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Output must be outside the payload.' }
if (Test-Path -LiteralPath $outputPath) { throw 'Choose a new, empty output directory.' }
if (!$TestFixture -and ((git -C $repo rev-parse HEAD) -cne $Commit -or $LASTEXITCODE)) { throw 'Source checkout does not match artifact revision.' }
$set = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$required = @('Relay-R13.exe','bridge-r13.mjs','README-R13.md','THIRD_PARTY.md','BUILD-WINDOWS.md','PRODUCT-QUALITY.md','PREVIEW.txt','tools/node-v24.24.0-win-x64/node.exe','tools/node-v24.24.0-win-x64/LICENSE','modules-r13/dsh-file-guard.exe','modules-r13/freefall-capture.exe')
$required += @(git -C $repo ls-files modules-r13)
if($LASTEXITCODE) {throw 'Could not list tracked modules.'}
foreach($f in $required) { if (!$set.Add($f)) { throw 'Duplicate expected payload path.' } }
$pending = [Collections.Generic.Stack[string]]::new(); $pending.Push($payloadPath)
$files = [Collections.Generic.List[IO.FileInfo]]::new()
while ($pending.Count) {
  foreach ($f in Get-ChildItem -LiteralPath ($pending.Pop()) -Force) {
    if ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Reparse point in payload: $($f.Name)" }
    Assert-SafePath $f.FullName
    if ($f.PSIsContainer) { $pending.Push($f.FullName) } else { $files.Add($f) }
  }
}
$manifest = Join-Path $payloadPath 'SHA256SUMS.txt'
if (!(Test-Path -LiteralPath $manifest -PathType Leaf) -or (Get-Item -LiteralPath $manifest).Length -gt 131072) {throw 'Missing or oversized payload manifest.'}
$map = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach($line in Get-Content -LiteralPath $manifest) {
  if ($line -cnotmatch '^([0-9a-f]{64})  ([A-Za-z0-9/_\.-]+)$') { throw 'Malformed manifest line.' }
  $hash=$Matches[1];$name=$Matches[2]
  if(!$set.Contains($name) -or $map.ContainsKey($name)) {throw "Unexpected or duplicate file: $name"}
  $map.Add($name,$hash)
}
if ($map.Count -ne $set.Count -or $map.Count -gt 256 -or $files.Count -ne ($map.Count+1)) {throw 'Manifest does not describe the exact expected payload.'}
foreach($f in $files) {
  $name=$f.FullName.Substring($payloadPath.TrimEnd('\').Length+1).Replace('\','/')
  if($name -eq 'SHA256SUMS.txt'){continue}
  if(!$map.ContainsKey($name) -or (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $map[$name]){throw "Payload checksum mismatch: $name"}
}
if ($map['tools/node-v24.24.0-win-x64/node.exe'] -ne '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e' -and !$TestFixture) { throw 'Pinned Node executable checksum mismatch.' }
if (!(Get-Content -LiteralPath (Join-Path $payloadPath 'PREVIEW.txt') | Where-Object { $_ -ceq "Source: $Commit" })) {throw 'Payload source revision mismatch.'}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $csc -PathType Leaf)) { throw 'Windows .NET Framework x64 C# compiler not found.' }
New-Item -ItemType Directory -Path $outputPath | Out-Null
$payloadZip = Join-Path $outputPath 'payload.zip';$revision = Join-Path $outputPath 'source-revision.txt';$maintenance = Join-Path $outputPath 'maintenance.exe'
$setup = Join-Path $outputPath $(if($TestMode){"RelaySetup-TEST-$Commit.exe"}else{"RelaySetup-$Commit.exe"})
try {
  [IO.File]::WriteAllText($revision,$Commit,[Text.UTF8Encoding]::new($false))
  $zipStream=[IO.File]::Open($payloadZip,[IO.FileMode]::CreateNew)
  try {$zip=[IO.Compression.ZipArchive]::new($zipStream,[IO.Compression.ZipArchiveMode]::Create,$true)
    try {foreach($name in ($map.Keys | Sort-Object)) { [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $payloadPath $name),$name,[IO.Compression.CompressionLevel]::Optimal)|Out-Null }} finally {$zip.Dispose()}
  } finally {$zipStream.Dispose()}
  $source = Join-Path $PSScriptRoot 'Installer.cs'
  $common = @('/nologo','/platform:x64','/optimize+',('/win32manifest:'+(Join-Path $PSScriptRoot 'setup.manifest')),('/win32icon:'+(Join-Path $repo 'src-tauri-r13/icons/icon.ico')),'/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:Microsoft.CSharp.dll')
  if($TestMode){$common += '/target:exe';$defines='/define:MAINTENANCE,RELAY_TEST'}else{$common += '/target:winexe';$defines='/define:MAINTENANCE'}
  & $csc @common $defines "/out:$maintenance" $source
  if($LASTEXITCODE -ne 0){throw 'Maintenance compilation failed.'}
  $resources=@("/resource:$manifest,payload-manifest","/resource:$payloadZip,payload","/resource:$revision,source-revision","/resource:$maintenance,maintenance")
  $args = $common + $resources + @("/out:$setup",$source)
  if($TestMode){$args += '/define:RELAY_TEST'}
  & $csc @args
  if($LASTEXITCODE -ne 0){throw 'Setup compilation failed.'}
  $checksum=(Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
  [IO.File]::WriteAllText((Join-Path $outputPath 'SHA256SUMS.txt'),($checksum+'  '+[IO.Path]::GetFileName($setup)+"`n"),[Text.UTF8Encoding]::new($false))
  Write-Host "Built $(Split-Path -Leaf $setup); SHA-256 $checksum"
} finally {
  foreach($p in @($payloadZip,$revision,$maintenance)){if(Test-Path -LiteralPath $p){Assert-SafePath $p;Remove-Item -LiteralPath $p -Force}}
}
