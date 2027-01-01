# QA compiles TEST-only packages from inert bytes and installs into a dedicated scratch root.
# Neither the real Relay executable nor Node is run; no real user folders or registry touched.
[CmdletBinding()]param([string]$ScratchParent=$env:TEMP)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$repo=Split-Path -Parent $PSScriptRoot
$root=Join-Path ([IO.Path]::GetFullPath($ScratchParent)) ('Relay-Installer-QA-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
$a='1111111111111111111111111111111111111111';$b='2222222222222222222222222222222222222222'
$names=@('Relay-R13.exe','bridge-r13.mjs','README-R13.md','THIRD_PARTY.md','BUILD-WINDOWS.md','PRODUCT-QUALITY.md','PREVIEW.txt','tools/node-v24.24.0-win-x64/node.exe','tools/node-v24.24.0-win-x64/LICENSE','modules-r13/dsh-file-guard.exe','modules-r13/freefall-capture.exe')+@(git -C $repo ls-files modules-r13)
function Assert-True([bool]$value,[string]$message){if(!$value){throw $message}}
function Payload([string]$version) {
  $dir=Join-Path $root "payload-$version";New-Item -ItemType Directory $dir|Out-Null
  foreach($n in $names){$f=Join-Path $dir $n; New-Item -ItemType Directory -Force -Path (Split-Path -Parent $f)|Out-Null; [IO.File]::WriteAllText($f,$(if($n -eq 'PREVIEW.txt'){"Inert QA artifact.`nSource: $version"}else{"Fixture bytes for $version $n"}))}
  $lines=$names|ForEach-Object{(Get-FileHash -LiteralPath (Join-Path $dir $_)).Hash.ToLowerInvariant()+'  '+$_}
  [IO.File]::WriteAllLines((Join-Path $dir 'SHA256SUMS.txt'),$lines,[Text.UTF8Encoding]::new($false)); return $dir
}
function Build([string]$version,[string]$payload){$out=Join-Path $root "build-$version";& (Join-Path $PSScriptRoot 'Pack.ps1') -Payload $payload -Commit $version -Output $out -TestMode -TestFixture | Out-Host; return (Join-Path $out "RelaySetup-TEST-$version.exe")}
function Run([string]$exe,[bool]$expectFailure=$false,[string]$target=$root,[switch]$Verify) {
  $argv=@('--test-root',$target);if($Verify){$argv+='--verify-only'}
  & $exe @argv | Out-Host; $code=$LASTEXITCODE
  if (($expectFailure -and $code -eq 0) -or (!$expectFailure -and $code -ne 0)){throw "Unexpected setup exit code: $code"}
}
function Version([string]$v){Join-Path $root "Programs\Relay\versions\$v"}
function CheckShortcut([string]$v) {
  $shell=New-Object -ComObject WScript.Shell
  try { $l=$shell.CreateShortcut((Join-Path $root 'StartMenu\Relay\Relay.lnk'));try{Assert-True ($l.TargetPath -eq (Join-Path (Version $v) 'Relay-R13.exe')) 'Shortcut target mismatch';Assert-True ($l.Arguments -ceq '--installed') 'Shortcut argument mismatch'}finally{[Runtime.InteropServices.Marshal]::FinalReleaseComObject($l)|Out-Null} } finally {[Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell)|Out-Null}
}
$ap=Payload $a;$bp=Payload $b;$ae=Build $a $ap;$be=Build $b $bp
Run $ae -Verify;Assert-True (!(Test-Path (Version $a))) 'Verify-only wrote installation';Run $ae;Run $ae;CheckShortcut $a
$marker=Get-Content -LiteralPath (Join-Path (Version $a) 'INSTALLATION.json') -Raw|ConvertFrom-Json
Assert-True ($marker.schema -eq 1 -and $marker.version -ceq $a -and $marker.mode -ceq 'installed') 'Marker mismatch'
Write-Host 'PASS manifest verification, first install, idempotent install, shortcut and marker'
$stableData=Join-Path $root 'Relay\DesktopData';New-Item -ItemType Directory $stableData -Force|Out-Null;Set-Content -LiteralPath (Join-Path $stableData 'sentinel.txt') 'keep data'
$other=Join-Path $root 'Programs\Relay\unrelated.txt';Set-Content -LiteralPath $other 'keep unrelated'
Run $be;CheckShortcut $b;Assert-True (Test-Path -LiteralPath (Join-Path (Version $a) 'Relay-R13.exe')) 'Update removed previous version'
Write-Host 'PASS explicit update preserves earlier payload and stable data'
$helper=Join-Path $root 'QA-Uninstall.exe'; Copy-Item -LiteralPath (Join-Path (Version $b) 'Uninstall-Relay.exe') -Destination $helper
$changed=Join-Path (Version $b) 'bridge-r13.mjs';Add-Content -LiteralPath $changed 'tampered';Run $helper $true;Assert-True (Test-Path -LiteralPath (Join-Path (Version $a) 'Relay-R13.exe')) 'Invalid manifest caused partial uninstall'
Copy-Item -LiteralPath (Join-Path $bp 'bridge-r13.mjs') -Destination $changed -Force
# Unknown file inside a version is not in the manifest and must not be deleted.
$unknown=Join-Path (Version $b) 'user-note.txt'; Set-Content -LiteralPath $unknown 'keep note'
Run $helper;Assert-True (!(Test-Path -LiteralPath (Join-Path (Version $a) 'Relay-R13.exe'))) 'Old executable remains';Assert-True (!(Test-Path -LiteralPath (Join-Path (Version $b) 'Relay-R13.exe'))) 'New executable remains'; Assert-True (Test-Path -LiteralPath $unknown) 'Unknown file was removed';Assert-True (Test-Path -LiteralPath $other) 'Unrelated file was removed';Assert-True (Test-Path -LiteralPath (Join-Path $stableData 'sentinel.txt')) 'User data was removed';Assert-True (!(Test-Path -LiteralPath (Join-Path $root 'StartMenu\Relay\Relay.lnk'))) 'Own shortcut remains'
Write-Host 'PASS corrupt/modified file fail-closed, uninstall preserves unknown files and user data'
Assert-True (Test-Path -LiteralPath (Join-Path (Version $b) 'RELAY-REMOVED.txt')) 'Removal marker missing';Run $be $true;Run $ae;CheckShortcut $a;Assert-True (Test-Path -LiteralPath $unknown) 'Update overwrote unknown residual data';Run $helper;Write-Host 'PASS safe new installation after uninstall with residual files; exact residual version collision refused'
$conflict=Join-Path $root 'Relay-Installer-QA-conflict';New-Item -ItemType Directory -Path (Join-Path $conflict 'StartMenu\Relay') -Force|Out-Null;Set-Content -LiteralPath (Join-Path $conflict 'StartMenu\Relay\Relay.lnk') 'unrelated shortcut'
Run $ae $true $conflict;Assert-True (!(Test-Path -LiteralPath (Join-Path $conflict 'Programs\Relay\versions'))) 'Shortcut conflict wrote payload';Assert-True ((Get-Content -LiteralPath (Join-Path $conflict 'StartMenu\Relay\Relay.lnk')) -eq 'unrelated shortcut') 'Shortcut overwritten'
Write-Host 'PASS unrelated shortcut collision refused before writing payload'
$bad=Join-Path $ap 'bridge-r13.mjs';Add-Content -LiteralPath $bad 'changed after manifest';$rejected=$false;try {& (Join-Path $PSScriptRoot 'Pack.ps1') -Payload $ap -Commit $a -Output (Join-Path $root 'invalid-build') -TestMode -TestFixture}catch{$rejected=$true};Assert-True $rejected 'Pack accepted modified payload';Assert-True (!(Test-Path -LiteralPath (Join-Path $root 'invalid-build'))) 'Bad payload created output'
Write-Host "PASS tampered source payload rejected. All QA artifacts are in $root"
# Repeat with a deliberately path-escaping manifest member; it must fail before output.
[IO.File]::WriteAllText($bad,"Fixture bytes for $a bridge-r13.mjs")
$manifestPath=Join-Path $ap 'SHA256SUMS.txt'; Add-Content -LiteralPath $manifestPath (('0'*64)+'  ../outside.txt');$rejected=$false
try {& (Join-Path $PSScriptRoot 'Pack.ps1') -Payload $ap -Commit $a -Output (Join-Path $root 'traversal-build') -TestMode -TestFixture}catch{$rejected=$true}
Assert-True $rejected 'Pack accepted path traversal';Assert-True (!(Test-Path -LiteralPath (Join-Path $root 'traversal-build'))) 'Bad manifest created output'
Write-Host 'PASS path-escaping manifest rejected'
$junction=Join-Path $bp 'redirect';$linked=$false
try {New-Item -ItemType Junction -Path $junction -Target $stableData -ErrorAction Stop | Out-Null;$linked=$true}catch{Write-Host 'SKIP junction fixture unavailable'}
if($linked){$rejected=$false;try {& (Join-Path $PSScriptRoot 'Pack.ps1') -Payload $bp -Commit $b -Output (Join-Path $root 'junction-build') -TestMode -TestFixture}catch{$rejected=$true};Assert-True $rejected 'Pack accepted payload redirect';Assert-True (!(Test-Path -LiteralPath (Join-Path $root 'junction-build'))) 'Redirected payload created output';Write-Host 'PASS reparse-point payload refused';[IO.Directory]::Delete($junction,$false)}
