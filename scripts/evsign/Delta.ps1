# Extend the existing signing transaction with a second outer PE. The public
# name Setup.exe belongs to the old client contract, not to the build directory.
function Get-CloudigDeltaTarget([string]$Release,[string]$Version) {
    $file=Join-Path $Release "Cloudig-$Version-Update.exe"
    $backup=Join-Path $Release 'update-build/unsigned.exe'
    $proof=Join-Path $Release 'update-before-signing.json'
    foreach($p in $file,$backup,$proof){ Assert-CloudigPlainPath $p }
    $r=Get-Content -LiteralPath $proof -Raw|ConvertFrom-Json
    $payload=Join-Path $Release 'SHA256-signed-payload.json'
    if ($r.trial -isnot [bool] -or $r.trial -or $r.version -cne $Version -or
        $r.installer.file -cne [IO.Path]::GetFileName($file) -or
        $r.installer.template_sha256 -cne (Get-CloudigHash (Join-Path $PSScriptRoot '../../release/windows/Cloudig.iss')) -or
        $r.manifest -cne (Get-CloudigHash $payload) -or
        $r.installer.sha256 -cne (Get-CloudigHash $backup) -or
        $r.installer.bytes -ne (Get-Item -LiteralPath $backup).Length -or
        $r.reused -lt 1 -or !$r.from.Count -or
        $r.reused+$r.included.Count -ne (Get-Content $payload -Raw|ConvertFrom-Json).file_count -or
        [Diagnostics.FileVersionInfo]::GetVersionInfo($file).FileVersion.Trim() -ne "$Version.0"){
        throw 'Invalid or changed delta installer evidence'
    }
    $s=[IO.File]::OpenRead($backup)
    try {New-CloudigSignTarget $file $r.installer $s}finally{$s.Dispose()}
}

function Test-CloudigSignedDelta([string]$Project,[string]$Release,[string]$Version,[string]$Scope,[hashtable]$CandidateArgs){
    $target=Get-CloudigDeltaTarget $Release $Version
    Assert-CloudigSignedCopy $target $target.Path
    $tested=Get-Content -LiteralPath "$Release/installer-test/evsign-tested.json" -Raw|ConvertFrom-Json
    $record=Get-Content -LiteralPath "$Release/update-before-signing.json" -Raw|ConvertFrom-Json
    if($tested.status -ne 'passed' -or $tested.previous -notin $record.from -or
        $tested.previous -cnotmatch '^\d+\.\d+\.\d+$' -or
        ($tested.candidate -and $tested.candidate -cnotmatch '^[a-z0-9][a-z0-9-]{0,63}$') -or
        $tested.results.upgrade -ne (Get-CloudigHash "$Release/installer-test/upgrade.json") -or
        (Get-Content "$Release/installer-test/upgrade.json" -Raw|ConvertFrom-Json).upgrade_sha256 -ne $target.Hash){
        throw 'Unverified upgrade trial'
    }
    $old=Join-Path $Project "releases/$($tested.previous)"
    if($tested.candidate){$old=Join-Path $old $tested.candidate}
    $dest=Join-Path $Scope 'signed-upgrade'
    Read-CloudigPublishedProgram $old $dest | Out-Null
    $log=Join-Path $Release 'installer-test/signed-upgrade.log'
    $h=Get-CloudigHash $target.Path
    $trial=& (Join-Path $Project 'scripts/test-windows-installer-native.ps1') -Installer $target.Path -Destination $dest -Log $log -Version $Version @CandidateArgs | ConvertFrom-Json
    if($trial.exit_code -ne 0 -or $trial.temporary_files -ne 0 -or $trial.signatures.Count -ne 4 -or (Get-CloudigHash $target.Path) -cne $h){throw 'Signed delta installation failed'}
    [pscustomobject]@{destination=$dest;installed=$trial;from=$record.from;changed=$record.included.Count;reused=$record.reused;sha256=$h;bytes=(Get-Item -LiteralPath $target.Path).Length}
}
