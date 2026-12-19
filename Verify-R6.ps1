param([switch]$Verify)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$exe=Join-Path $root 'Relay-R6.exe'
if(-not (Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Build Relay-R6.exe before native smoke.'}
$proc=Start-Process -FilePath $exe -ArgumentList '--qa-hidden' -WorkingDirectory $root -WindowStyle Hidden -PassThru
$folder=Join-Path $root ('tests\native-qa-'+$proc.Id)
if(-not $proc.WaitForExit(90000)){
  $proc.Kill()
  $proc.WaitForExit()
  throw 'Hidden native readiness test timed out.'
}
$marker=Join-Path $folder 'ready.json'
if($proc.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $marker -PathType Leaf)){throw "Native startup not verified (exit $($proc.ExitCode))."}
$result=Get-Content -Raw -LiteralPath $marker | ConvertFrom-Json
if(-not $result.ready -or -not $result.bridgeStatus){throw 'Native bridge status missing.'}
$result | ConvertTo-Json -Compress


