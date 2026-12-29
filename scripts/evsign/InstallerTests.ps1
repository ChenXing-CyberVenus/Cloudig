# Reuse the release's native installer and real portable Reader tests.
# Only retire directories created by this invocation, after all expected files
# and the corresponding evidence have been verified. Preserve failures.
function Get-CloudigTrialInventory([string]$Root) {
    Assert-CloudigPlainPath $Root
    $out=@{}
    foreach ($item in Get-ChildItem -LiteralPath $Root -Force -Recurse) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked trial file'}
        if (!$item.PSIsContainer) {
            $out.Add([IO.Path]::GetRelativePath($Root,$item.FullName).Replace('\','/'),(Get-CloudigHash $item.FullName))
        }
    }
    return $out
}

function Assert-CloudigTrialClosed([string]$Scope) {
    $using=@(Get-Process | Where-Object {$_.Path -and $_.Path.StartsWith($Scope+'\',[StringComparison]::OrdinalIgnoreCase)})
    if($using.Count){throw 'Temporary installation still running. Trial retained.'}
}

function Invoke-CloudigInstallerTrials([string]$Root,[string]$Release,[string]$Version,[string]$Candidate,
                                       [string]$Previous,[string]$PreviousCandidate) {
    $base=[IO.Path]::GetFullPath((Join-Path $Root 'tests/private'))
    $label="windows-installer-$Version"
    $options=@('--version',$Version)
    if($Candidate){$label+="-$Candidate";$options+=@('--candidate',$Candidate)}
    if ($label -cnotmatch '\Awindows-installer-\d+\.\d+\.\d+(?:-[a-z0-9][a-z0-9-]{0,63})?\z'){throw 'Invalid trial label'}
    $scope=[IO.Path]::GetFullPath((Join-Path $base $label))
    $original=Join-Path $scope '原始 Cloudig'
    $moved=Join-Path $scope 'Moved Cloudig'
    $ev=Join-Path $Release 'installer-test'
    $ready=Join-Path $ev 'evsign-tested.json'
    $before=Join-Path $Release 'installer-before-signing.json'
    $manifest=Get-Content (Join-Path $Release 'SHA256-signed-payload.json') -Raw|ConvertFrom-Json
    $binding=Get-CloudigHash $before
    $delta = [Version]$Version -ge [Version]'1.0.16'
    $updateHash = if ($delta) { (Get-CloudigDeltaTarget $Release $Version).Hash }
    Assert-CloudigPlainPath $scope
    Assert-CloudigPlainPath $ev
    if ((Test-Path -LiteralPath $scope) -or [IO.Path]::GetDirectoryName($scope) -ne $base) {throw "Prior trial present or unexpected location: $scope"}
    if (Test-Path -LiteralPath $ready) {
        $saved=Get-Content -LiteralPath $ready -Raw|ConvertFrom-Json
        if($saved.status -ne 'passed' -or $saved.input -ne $binding -or $saved.previous -ne $Previous -or
           [string]$saved.candidate -ne $PreviousCandidate){throw 'Trial evidence mismatch'}
        if($delta -and (Get-Content (Join-Path $ev 'upgrade.json') -Raw|ConvertFrom-Json).upgrade_sha256 -cne $updateHash){throw 'Wrong delta trial'}
        foreach($name in 'install','after-removal','upgrade'){
            if($saved.results.$name -ne (Get-CloudigHash (Join-Path $ev "$name.json"))){throw 'Trial result changed'}
        }
        return
    }
    if(Test-Path -LiteralPath $ev){throw "Prior installer tests exist. Preserve them and review: $ev"}
    if((Get-CloudigHash (Join-Path $Release "Cloudig-$Version-Setup.exe")) -ne
        (Get-Content $before -Raw|ConvertFrom-Json).installer.sha256){throw 'Must test the unsigned installer before outer signing'}
    $results=@{}
    foreach($phase in 'install','after-removal','upgrade'){
        $extra=@()
        if($phase -eq 'upgrade'){
            $extra=@('--from-version',$Previous)
            if($PreviousCandidate){$extra+=@('--from-candidate',$PreviousCandidate)}
            if($delta){$extra+='--delta'}
        }
        & node (Join-Path $Root 'scripts/test-windows-installer.mjs') $phase @options @extra
        if($LASTEXITCODE -ne 0){throw "Installer $phase failed. Keep trial evidence."}
        $path=Join-Path $ev "$phase.json"
        $proof=Get-Content -LiteralPath $path -Raw|ConvertFrom-Json
        if($proof.status -ne 'passed' -or !$proof.visual.ready -or !$proof.visual.profile_retired){throw "Missing $phase verification"}
        $results[$phase]=Get-CloudigHash $path
        Assert-CloudigTrialClosed $scope
        $trial=if($phase -eq 'after-removal'){$moved}else{$original}
        if ((Resolve-Path -LiteralPath $scope).Path -cne $scope -or
            (Resolve-Path -LiteralPath $trial).Path -cne $trial -or [IO.Path]::GetDirectoryName($trial) -cne $scope) {throw 'Trial scope mismatch'}
        $inventory=Get-CloudigTrialInventory $trial
        foreach($f in $manifest.files){if($inventory[$f.path] -ne $f.sha256){throw "Installed byte mismatch: $($f.path)"}}
        $retire=$scope
        switch ($phase) {
            'install' {
                if(!$proof.same_volume_copy -or $proof.fresh.destination -ne $original){throw 'Invalid fresh receipt'}
                $other=Get-CloudigTrialInventory $moved
                if($inventory.Count -ne $other.Count){throw 'Copy count mismatch'}
                foreach($k in $inventory.Keys){if($inventory[$k] -ne $other[$k]){throw 'Copy mismatch'}}
                $retire=$original
            }
            'after-removal' {
                if(!$proof.original_removed -or !$proof.moved_copy_runs_independently -or !$proof.mark_retained){throw 'Move result incomplete'}
                if((Get-Content -LiteralPath (Join-Path $scope 'owner.json') -Raw|ConvertFrom-Json).purpose -ne "Windows installer $Version test"){throw 'Unknown owner'}
            }
            'upgrade' {
                if($delta -and $proof.upgrade_sha256 -cne $updateHash){throw 'Unexpected update bytes'}
                if($proof.from -ne $Previous -or $proof.to -ne $Version -or $proof.installation.destination -ne $original -or
                   !$proof.mark_retained -or !$proof.conversation_id_retained -or !$proof.preserved_user_files){throw 'Upgrade evidence incomplete'}
            }
        }
        $expected=if($phase -eq 'upgrade'){@('原始 Cloudig','setup-temp')}else{@('Moved Cloudig','owner.json','setup-temp')}
        if($phase -eq 'install'){$expected+='原始 Cloudig'}
        $top=Get-ChildItem -LiteralPath $scope -Force
        if(($top|Where-Object {$_.Attributes -band [IO.FileAttributes]::ReparsePoint}) -or
            (Compare-Object $expected @($top.Name)) -or (Get-ChildItem (Join-Path $scope 'setup-temp') -Force)){throw 'Unexpected content in trial'}
        Assert-CloudigPlainPath $retire
        $measure=Get-ChildItem -LiteralPath $retire -Force -File -Recurse | Measure-Object Length -Sum
        if($measure.Count -ne ($inventory.Count+[int]($phase -eq 'after-removal'))){throw 'Temporary file inventory changed'}
        Write-Host "Verified trial $phase. Retiring $($measure.Count) files, $($measure.Sum) bytes from $retire"
        Remove-Item -LiteralPath $retire -Recurse
        if((Test-Path -LiteralPath $retire) -or (Resolve-Path -LiteralPath $base).Path -cne $base){throw 'Trial cleanup incomplete'}
    }
    if((Get-CloudigHash $before) -ne $binding){throw 'Installer input receipt changed during tests'}
    $record=@{status='passed';input=$binding;previous=$Previous;candidate=$PreviousCandidate;results=$results}
    [IO.File]::WriteAllText($ready,($record|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
}
