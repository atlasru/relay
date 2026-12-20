[CmdletBinding()]
param(
  [string]$Msvc='C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.39.33519',
  [string]$SdkRoot='C:\Program Files (x86)\Windows Kits\10',
  [string]$SdkVersion='10.0.22621.0',
  [switch]$VerifySynthetic
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $PSScriptRoot).ProviderPath
$src=Join-Path $root 'freefall-capture.cpp'
$out=Join-Path $root 'freefall-capture.exe'
$cl=Join-Path $Msvc 'bin\Hostx64\x64\cl.exe'
$inc=Join-Path $SdkRoot "Include\$SdkVersion"
$lib=Join-Path $SdkRoot "Lib\$SdkVersion"
foreach($p in @($src,$cl,(Join-Path $inc 'cppwinrt\winrt\Windows.Graphics.Capture.h'))) {
  if(!(Test-Path -LiteralPath $p -PathType Leaf)){throw 'Build requires MSVC x64 and a Windows SDK with C++/WinRT headers.'}
}
$prevPath=$env:PATH; $prevInc=$env:INCLUDE; $prevLib=$env:LIB; $prevCL=$env:CL; $prev_CL=$env:_CL_; $prevLink=$env:LINK
try {
  $env:PATH=(Split-Path -Parent $cl)+';'+(Join-Path $env:SystemRoot 'System32')
  $env:INCLUDE=@((Join-Path $Msvc 'include'),(Join-Path $inc 'ucrt'),(Join-Path $inc 'shared'),(Join-Path $inc 'um'),(Join-Path $inc 'winrt'),(Join-Path $inc 'cppwinrt')) -join ';'
  $env:LIB=@((Join-Path $Msvc 'lib\x64'),(Join-Path $lib 'ucrt\x64'),(Join-Path $lib 'um\x64')) -join ';'
  $env:CL='';$env:_CL_='';$env:LINK=''
  $build=Join-Path (Split-Path -Parent $root) 'tests-r6\freefall-build'
  if(!(Test-Path -LiteralPath $build)){New-Item -ItemType Directory -Path $build | Out-Null}
  $obj=Join-Path $build 'freefall-capture.obj'
  & $cl '/nologo' '/std:c++17' '/EHsc' '/O2' '/MT' '/utf-8' '/DUNICODE' '/D_UNICODE' ('/Fo'+$obj) ('/Fe'+$out) $src '/link' '/INCREMENTAL:NO' '/Brepro' 'd3d11.lib' 'dwmapi.lib' 'dxgi.lib' 'windowscodecs.lib' 'windowsapp.lib' 'ole32.lib' 'oleaut32.lib' 'user32.lib'
  if($LASTEXITCODE -ne 0){throw 'Freefall capture helper build failed.'}
  Get-FileHash -LiteralPath $out -Algorithm SHA256
  if($VerifySynthetic) {
    $fixtureSrc=Join-Path (Split-Path -Parent $build) 'freefall-native-fixture.cpp'
    $fixture=Join-Path $build 'freefall-native-fixture.exe'
    $fixtureObj=Join-Path $build 'freefall-native-fixture.obj'
    & $cl '/nologo' '/std:c++17' '/EHsc' '/O2' '/MT' '/utf-8' '/DUNICODE' '/D_UNICODE' ('/Fo'+$fixtureObj) ('/Fe'+$fixture) $fixtureSrc '/link' '/INCREMENTAL:NO' '/Brepro' 'd3d11.lib' 'dwmapi.lib' 'dxgi.lib' 'windowscodecs.lib' 'windowsapp.lib' 'ole32.lib' 'oleaut32.lib' 'user32.lib' 'gdi32.lib'
    if($LASTEXITCODE -ne 0){throw 'Freefall native fixture build failed.'}
    & $fixture $out
    if($LASTEXITCODE -ne 0){throw 'Freefall native synthetic test failed.'}
  }
}finally{
  $env:PATH=$prevPath;$env:INCLUDE=$prevInc;$env:LIB=$prevLib;$env:CL=$prevCL;$env:_CL_=$prev_CL;$env:LINK=$prevLink
}
