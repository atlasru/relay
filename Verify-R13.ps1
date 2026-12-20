param([switch]$Verify)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$exe=Join-Path $root 'Relay-R13.exe'
if(-not (Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Build Relay-R13.exe before native smoke.'}
$proc=Start-Process -FilePath $exe -ArgumentList '--qa-hidden' -WorkingDirectory $root -WindowStyle Hidden -PassThru
$folder=Join-Path $root ('tests-r13\native-qa-'+$proc.Id)
$deadline=[DateTime]::UtcNow.AddSeconds(35)
$uiMarker=Join-Path $folder 'ready.json'
while(-not $proc.HasExited -and -not (Test-Path -LiteralPath $uiMarker) -and [DateTime]::UtcNow -lt $deadline){Start-Sleep -Milliseconds 250}
if(-not (Test-Path -LiteralPath $uiMarker)){
  if(-not $proc.HasExited){$proc.Kill();$proc.WaitForExit()}
  throw 'Hidden native renderer did not reach readiness.'
}
if(-not $proc.WaitForExit(220000)){
  $proc.Kill()
  $proc.WaitForExit()
  throw 'Hidden native readiness test timed out.'
}
$marker=Join-Path $folder 'ready.json'
if($proc.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $marker -PathType Leaf)){throw "Native startup not verified (exit $($proc.ExitCode))."}
$result=Get-Content -Raw -LiteralPath $marker | ConvertFrom-Json
if(-not $result.ready -or -not $result.bridgeStatus){throw 'Native bridge status missing.'}
$prewarm=Get-Content -Raw -LiteralPath (Join-Path $folder 'prewarm.json') | ConvertFrom-Json
if(-not $prewarm.dshReady){throw 'Real DSH prewarm not verified.'}
$desk=Get-Content -Raw -LiteralPath (Join-Path $folder 'deskmate-ready.json') | ConvertFrom-Json
if(-not $desk.native -or -not $desk.sameProcess){throw 'Native DeskMate renderer did not receive its state.'}
[pscustomobject]@{deskMateReadyMs=$desk.elapsedMs;uiReadyMs=$result.elapsedMs;native=$result.native;dshReady=$prewarm.dshReady;dshReadyMs=$prewarm.elapsedMs} | ConvertTo-Json -Compress


