param([string]$RuntimeDir=(Join-Path $PSScriptRoot '..\runtime'))
$ErrorActionPreference='Stop'
$RuntimeDir=(Resolve-Path -LiteralPath $RuntimeDir).Path
$pkg=Join-Path $RuntimeDir 'Freefall-windows-x64.msi'
$dst=Join-Path $RuntimeDir 'freefall'
$expected='3d8e58fe9de50db96f83176f8855cac56ed002b3a0c885660820832f03c96da9'
if((Get-FileHash -LiteralPath $pkg -Algorithm SHA256).Hash -ne $expected){throw 'Official published Freefall v0.3.0 SHA-256 mismatch.'}
if(Test-Path -LiteralPath $dst){throw 'Freefall target already exists; no files were overwritten.'}
Add-Type -Path (Join-Path $PSScriptRoot 'freefall-msi-reader.cs')
$stage=Join-Path $RuntimeDir ('freefall-extract-'+[guid]::NewGuid().ToString('N'))
$raw=Join-Path $stage 'cabinet'
$payload=Join-Path $stage 'payload'
$prefix=[IO.Path]::GetFullPath($payload).TrimEnd('\')+'\'
New-Item -ItemType Directory -Path $stage,$raw,$payload | Out-Null
$media=[MsiPayload]::Read($pkg,'SELECT `Cabinet` FROM `Media`',1)
if($media.Count -ne 1 -or $media[0][0] -ne '#cab1.cab'){throw 'Unexpected pinned package layout.'}
$cab=Join-Path $stage 'cab1.cab'
[MsiPayload]::CopyCabinet($pkg,'cab1.cab',$cab)
& (Join-Path $env:SystemRoot 'System32\expand.exe') '-F:*' $cab $raw | Out-Null
if($LASTEXITCODE -ne 0){throw 'Embedded CAB could not be extracted.'}
$dirs=@{}
foreach($row in [MsiPayload]::Read($pkg,'SELECT `Directory`,`Directory_Parent`,`DefaultDir` FROM `Directory`',3)){ $dirs[$row[0]]=$row }
$comps=@{}
foreach($row in [MsiPayload]::Read($pkg,'SELECT `Component`,`Directory_` FROM `Component`',2)){ $comps[$row[0]]=$row[1] }
function LongName([string]$n){($n.Split(':')[0].Split('|') | Select-Object -Last 1)}
function SafeName([string]$n){$n -and $n -notin @('.','..') -and $n -notmatch '[\\/:*?"<>|\x00-\x1f]' -and $n -notmatch '[ .]$'}
$memo=@{INSTALLFOLDER='.'}
function ResolveDir([string]$key,[int]$depth){
  if($depth -gt 120 -or -not $key){throw 'Freefall MSI path is not a child of INSTALLFOLDER.'}
  if($memo.ContainsKey($key)){return $memo[$key]}
  $row=$dirs[$key]
  if($null -eq $row){throw 'Invalid Freefall MSI directory.'}
  $parent=ResolveDir $row[1] ($depth+1)
  $name=LongName $row[2]
  if(-not(SafeName $name)){throw 'Invalid Freefall MSI component path.'}
  $out=Join-Path $parent $name
  $memo[$key]=$out
  $out
}
$rows=[MsiPayload]::Read($pkg,'SELECT `File`,`Component_`,`FileName` FROM `File`',3)
if($rows.Count -ne 2546 -or (Get-ChildItem -LiteralPath $raw -File).Count -ne 2546){throw 'Unexpected embedded file count.'}
$count=0
foreach($row in $rows){
  $file=$row[0]
  $filename=LongName $row[2]
  if($file -notmatch '^[A-Za-z0-9._-]+$' -or -not (SafeName $filename)){throw 'Invalid MSI filename.'}
  $logical=[IO.Path]::GetFullPath((Join-Path (Join-Path $payload (ResolveDir $comps[$row[1]] 0)) $filename))
  if(-not $logical.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or [IO.File]::Exists($logical)){throw 'Unsafe or duplicate MSI destination.'}
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($logical))
  [IO.File]::Move((Join-Path $raw $file),$logical)
  $count++
}
$exe=Join-Path $payload 'bin\freefall-windows.exe'
$python=Join-Path $payload 'brain\python\python.exe'
$brain=Join-Path $payload 'brain\python\Lib\site-packages\freefall\server\__init__.py'
if(-not ([IO.File]::Exists($exe) -and [IO.File]::Exists($python) -and [IO.File]::Exists($brain))){throw 'Extracted release is incomplete.'}
[IO.Directory]::Move($payload,$dst)
$st=[IO.Path]::GetFullPath((Resolve-Path -LiteralPath $stage).Path)
$rp=[IO.Path]::GetFullPath($RuntimeDir).TrimEnd('\')+'\'
if($st.StartsWith($rp,[StringComparison]::OrdinalIgnoreCase) -and $st -notlike '*..*'){Remove-Item -LiteralPath $st -Recurse -Force}
$hashes=(Get-FileHash -LiteralPath @((Join-Path $dst 'bin\freefall-windows.exe'),(Join-Path $dst 'brain\python\python.exe'),(Join-Path $dst 'brain\python\Lib\site-packages\freefall\server\__init__.py')) -Algorithm SHA256).Hash
"Extracted $count files without Windows Installer execution. Key hashes: $($hashes -join ', ')"
