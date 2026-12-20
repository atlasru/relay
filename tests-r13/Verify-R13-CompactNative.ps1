# Compare reported first/expanded/restored Win32 windows from the hidden QA flow.
# Only a disposable QA profile runs; user desktop, hotkey, microphone and live profile stay untouched.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$verify=Join-Path $root 'Verify-R13.ps1'
$before=@(Get-ChildItem -LiteralPath $PSScriptRoot -Directory -Filter 'native-qa-*' | ForEach-Object Name)
$start=[DateTime]::UtcNow
$base=& $verify | ConvertFrom-Json
if (-not $base.native -or -not $base.dshReady) {throw 'Hidden native baseline verification failed.'}
if ($base.PSObject.Properties.Name -contains 'deskGeometry') {
    $desk=$base.deskGeometry
} else {
    $runs=@(Get-ChildItem -LiteralPath $PSScriptRoot -Directory -Filter 'native-qa-*' | Where-Object {$_.Name -notin $before})
    $markers=@(foreach ($run in $runs) {
        $p=Join-Path $run.FullName 'deskmate-ready.json'
        if (Test-Path -LiteralPath $p -PathType Leaf) {
            $item=Get-Item -LiteralPath $p
            if ($item.LastWriteTimeUtc -ge $start.AddSeconds(-1)) {$item}
        }
    })
    $matched=@(foreach ($marker in $markers) {
        $candidate=Get-Content -Raw -LiteralPath $marker.FullName | ConvertFrom-Json
        $siblingReady=Join-Path $marker.DirectoryName 'ready.json'
        $siblingDsh=Join-Path $marker.DirectoryName 'prewarm.json'
        if ((Test-Path -LiteralPath $siblingReady -PathType Leaf) -and (Test-Path -LiteralPath $siblingDsh -PathType Leaf)) {
            $ready=Get-Content -Raw -LiteralPath $siblingReady | ConvertFrom-Json
            $dsh=Get-Content -Raw -LiteralPath $siblingDsh | ConvertFrom-Json
            if ($candidate.elapsedMs -eq $base.deskMateReadyMs -and $ready.elapsedMs -eq $base.uiReadyMs -and $dsh.elapsedMs -eq $base.dshReadyMs) {$candidate}
        }
    })
    if ($matched.Count -ne 1) {throw "Expected one matching native DeskMate marker; found $($matched.Count)."}
    $desk=$matched[0]
}
function Check-State($b,[string]$kind,[int]$w,[int]$h,[bool]$clear) {
    foreach($prop in @('surface','logicalWidth','logicalHeight','physicalWidth','physicalHeight','decorated','visible','clipped','clearUpperLeft','withinWorkArea','acrylicAccepted','acrylicRequested','nativeChrome','material','rightMarginDip','bottomMarginDip')) {
        if ($null -eq $b -or $b.PSObject.Properties.Name -notcontains $prop) {throw "Missing native $kind field $prop."}
    }
    if ($b.material -ne 'panel-glass' -or $b.acrylicAccepted -or $b.acrylicRequested -or $b.nativeChrome) {
        throw "Invalid native material result: $($b|ConvertTo-Json -Compress -Depth 4)"
    }
    if ($b.surface -ne $kind -or $b.decorated -or $b.visible -or -not $b.clipped -or -not $b.withinWorkArea -or $b.clearUpperLeft -ne $clear) {
        throw "Wrong native $kind flags: $($b|ConvertTo-Json -Compress -Depth 4)"
    }
    if ([math]::Abs([double]$b.logicalWidth-$w) -gt 1 -or [math]::Abs([double]$b.logicalHeight-$h) -gt 1 -or $b.physicalWidth -lt 1 -or $b.physicalHeight -lt 1) {
        throw "Wrong native $kind bounds: $($b.logicalWidth) x $($b.logicalHeight) DIP; $($b.physicalWidth) x $($b.physicalHeight) px."
    }
}
if (-not $desk.native -or -not $desk.sameProcess) {throw 'Native DeskMate evidence not from the Relay process.'}
Check-State $desk 'quick' 342 112 $true
Check-State $desk.expanded 'visual' 574 595 $false
Check-State $desk.reply 'ask' 342 218 $false
Check-State $desk.restored 'quick' 342 112 $true
if ($desk.physicalWidth -ne $desk.restored.physicalWidth -or $desk.physicalHeight -ne $desk.restored.physicalHeight) {
    throw 'Restored quick popup changed physical geometry.'
}
foreach($b in @($desk.expanded,$desk.reply,$desk.restored)){
    if ([math]::Abs([double]$desk.rightMarginDip-[double]$b.rightMarginDip) -gt 1 -or [math]::Abs([double]$desk.bottomMarginDip-[double]$b.bottomMarginDip) -gt 1) {
        throw 'Visual expansion or restoration shifted the native right/bottom anchor.'
    }
}
[pscustomobject]@{
    verify=$base
    initial=$desk | Select-Object surface,logicalWidth,logicalHeight,physicalWidth,physicalHeight,decorated,visible,clipped,clearUpperLeft,withinWorkArea,acrylicAccepted,acrylicRequested,material,rightMarginDip,bottomMarginDip
    reply=$desk.reply
    expanded=$desk.expanded
    restored=$desk.restored
} | ConvertTo-Json -Depth 8 -Compress
