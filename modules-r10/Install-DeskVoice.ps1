<#
.SYNOPSIS
Install the optional checksum-pinned offline Windows speech runtime for DeskMate.
Run by hand; Relay never downloads software or model weights automatically.
#>
[CmdletBinding()]
param([string]$OfflineCache, [string]$RuntimeParent = (Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime'))
$ErrorActionPreference='Stop'
if($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem){throw 'DeskMate offline speech requires Windows x64.'}
$manifest=Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $PSScriptRoot 'speech-manifest.json') | ConvertFrom-Json
$runtime=[IO.Path]::GetFullPath($RuntimeParent)
$destination=Join-Path $runtime $manifest.directory
function Confirm-Files([string]$Folder){
  $items=@(Get-ChildItem -LiteralPath $Folder -Force)
  $files=@($manifest.files.PSObject.Properties)
  if($items.Count -ne $files.Count){throw 'Speech package contents differ from the pinned manifest.'}
  foreach($entry in $files){
    $path=Join-Path $Folder $entry.Name
    $f=Get-Item -LiteralPath $path -Force
    if($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $f.Length -ne $entry.Value.bytes -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $entry.Value.sha256){
      throw ('Speech checksum does not match: '+$entry.Name)
    }
  }
}
if(Test-Path -LiteralPath $destination){
  if((Get-Item -LiteralPath $destination -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Refusing a linked speech directory.'}
  Confirm-Files $destination
  Write-Output 'Verified offline speech already installed.'
  return
}
[IO.Directory]::CreateDirectory($runtime) | Out-Null
if((Get-Item -LiteralPath $runtime -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Refusing a linked runtime directory.'}
$staging=Join-Path $runtime ('.stage-speech-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null
try{
  $package=Join-Path $staging 'whisper-bin-x64.zip'
  $folder=Join-Path $staging 'content'
  New-Item -ItemType Directory -Path $folder | Out-Null
  $model=Join-Path $folder $manifest.model
  if($OfflineCache){
    Copy-Item -LiteralPath (Join-Path $OfflineCache 'whisper-bin-x64.zip') -Destination $package
    Copy-Item -LiteralPath (Join-Path $OfflineCache $manifest.model) -Destination $model
  }else{
    & curl.exe --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 180 $manifest.archiveUrl -o $package
    if($LASTEXITCODE -ne 0){throw 'Could not download the pinned Whisper archive.'}
    & curl.exe --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 210 $manifest.modelUrl -o $model
    if($LASTEXITCODE -ne 0){throw 'Could not download the pinned speech model.'}
  }
  if((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash.ToLowerInvariant() -cne $manifest.archiveSha256){throw 'Official Whisper ZIP checksum mismatch.'}
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip=[IO.Compression.ZipFile]::OpenRead($package)
  try{
    foreach($entry in @($manifest.files.PSObject.Properties)){
      $name=$entry.Name
      if($name -eq $manifest.model){continue}
      if($name -ceq 'whisper-LICENSE.txt'){
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Whisper-LICENSE.txt') -Destination (Join-Path $folder $name)
        continue
      }
      if($name -cnotmatch '^(whisper-cli\.exe|whisper\.dll|ggml(?:-[a-z0-9-]+)?\.dll)$'){throw 'Unexpected executable in the pinned speech manifest.'}
      $f=$zip.GetEntry('Release/'+$name)
      if($null -eq $f -or $f.Length -ne $entry.Value.bytes){throw ('Missing pinned file in Whisper ZIP: '+$name)}
      [IO.Compression.ZipFileExtensions]::ExtractToFile($f,(Join-Path $folder $name),$false)
    }
  }finally{$zip.Dispose()}
  Confirm-Files $folder
  if(Test-Path -LiteralPath $destination){throw 'Another setup already created the speech directory; not overwriting it.'}
  $src=(Resolve-Path -LiteralPath $folder).Path
  if(-not $src.StartsWith(($staging+'\'),[StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Parent $destination) -ne $runtime){throw 'Unexpected speech staging location.'}
  Move-Item -LiteralPath $src -Destination $destination
  Confirm-Files $destination
  Write-Output ('Installed verified Whisper.cpp '+$manifest.version+' and multilingual Tiny Q5_1. No network is needed for dictation.')
}finally{
  if(Test-Path -LiteralPath $staging){
    $root=(Resolve-Path -LiteralPath $staging).Path
    if($root -eq $staging -and (Split-Path -Parent $root) -eq $runtime -and (Split-Path -Leaf $root) -match '^\.stage-speech-[a-f0-9]{32}$'){Remove-Item -LiteralPath $root -Force -Recurse}
  }
}
