#Requires -Version 7.4
# This is a local release tool. No key parameters, no publication and no arbitrary file list.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('\A(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\z')][string]$Version,
    [ValidatePattern('\A[a-z0-9][a-z0-9-]{0,63}\z')][string]$CandidateName,
    [ValidatePattern('\A(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\z')][string]$FromVersion,
    [ValidatePattern('\A[a-z0-9][a-z0-9-]{0,63}\z')][string]$FromCandidate,
    [switch]$Execute,
    [switch]$RetryPending
)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
. (Join-Path $PSScriptRoot 'evsign/Stages.ps1')
. (Join-Path $PSScriptRoot 'evsign/Delta.ps1')
$paired=[Version]$Version -ge [Version]'1.0.16'
. (Join-Path $PSScriptRoot 'evsign/InstallerTests.ps1')
$release=Join-Path $root "releases/$Version"
$route=@{Version=$Version}
if ($CandidateName) { $release=Join-Path $release $CandidateName; $route.CandidateName=$CandidateName }
Assert-CloudigPlainPath $release
$manifestFile=Join-Path $release 'SHA256-before-signing.json'
Assert-CloudigPlainPath $manifestFile
$setupReceipt=Join-Path $release 'installer-before-signing.json'
$signedFile=Join-Path $release 'SHA256-signed-payload.json'
$publishFile=Join-Path $release 'github-publication.json'
$setup=Join-Path $release "Cloudig-$Version-Setup.exe"
$final=Join-Path $release 'installer-test/signed-final.json'
$closed=($publishFile,$final,(Join-Path $release "Cloudig-$Version-release-manifest.json")) |
    Where-Object {Test-Path -LiteralPath $_}
if ($Execute -and ($closed -or [Version]$Version -lt [Version]'1.0.15')){throw 'CLOUDIG_RELEASE_CLOSED: historical or verified release; never re-sign it.'}

function Assert-ReleaseInputs {
    if (!$FromVersion -or [Version]$FromVersion -ge [Version]$Version){throw 'Specify the previous published -FromVersion for the upgrade trial'}
    $old=Join-Path $root "releases/$FromVersion"
    if($FromCandidate){$old=Join-Path $old $FromCandidate}
    Assert-CloudigPlainPath $old
    $previous=Get-Content -LiteralPath (Join-Path $old 'github-publication.json') -Raw | ConvertFrom-Json
    $oldManifest=Get-Content -LiteralPath (Join-Path $old 'SHA256-signed-payload.json') -Raw|ConvertFrom-Json
    if($previous.tag -ne "v$FromVersion" -or $previous.status -ne 'published-and-verified' -or $oldManifest.product_version -ne $FromVersion){throw 'Previous candidate is not the published release'}
    $spec=Get-Content -LiteralPath (Join-Path $root 'release/v1-preflight-spec.json') -Raw | ConvertFrom-Json
    if($spec.product.version -ne $Version){throw 'Release spec/version mismatch'}
    $approval=Get-Content -LiteralPath (Join-Path $root $spec.candidate_files.candidate_manifest) -Raw|ConvertFrom-Json
    if($approval.directory -cne [IO.Path]::GetRelativePath($root,(Join-Path $release 'Cloudig')).Replace('\','/') -or
       $approval.source_commit -cne $frozen.source_build.commit -or !$approval.source_was_clean -or
       $approval.sha256 -ne $frozen.unsigned_backup.sha256 -or !$approval.all_archive_entries_sha_verified -or
       $approval.product_version -cne $Version -or $approval.status -ne 'awaiting-owner-signature'){
        throw 'Candidate is not the designated tested build'
    }
    & node (Join-Path $PSScriptRoot 'v1-release-preflight.mjs') --require-ready
    if($LASTEXITCODE){throw 'Release preflight failed'}
    $tree=Join-Path $root $spec.package_root
    Assert-CloudigPlainPath $tree
    foreach($item in $frozen.files){
        if((Get-CloudigHash (Join-Path $tree $item.path)) -ne $item.sha256){throw "Tested unsigned payload no longer matches: $($item.path)"}
    }
    Assert-EvClient $root
    Add-Type -Path (Join-Path $PSScriptRoot 'evsign/Vault.cs'),(Join-Path $PSScriptRoot 'evsign/Cli.cs')
    if(![Cloudig.Release.Vault]::Exists()){throw 'CLOUDIG_EV_NOT_CONFIGURED: open the local signing settings first.'}
}

$lock=$null
Push-Location $root
try {
    if($Execute){
        $lock=[Threading.Mutex]::new($false,'Local\Cloudig.Release.EvSign')
        try{$owned=$lock.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owned=$true}
        if(!$owned){throw 'A Cloudig signing job is already active'}
        if(@(Get-ChildItem -LiteralPath $release -Force -Recurse|Where-Object {$_.Attributes -band [IO.FileAttributes]::ReparsePoint}).Count){throw 'Linked release input'}
    }
    $frozen=Get-Content -LiteralPath $manifestFile -Raw|ConvertFrom-Json
    $inner=@(Get-CloudigInnerTargets $release $frozen $Version)
    $plan=Invoke-CloudigSigningRound $root $release $inner
    $built=Test-Path -LiteralPath $setupReceipt
    if (!$built -and ((Test-Path -LiteralPath $setup) -or (Test-Path -LiteralPath $signedFile))){
        throw 'Incomplete installer build. Preserve existing outputs and inspect before proceeding.'
    }
    if(!$Execute) {
        $outer=if($built){
            $targets=@(Get-CloudigSetupTarget $release $Version)
            if($paired -and (Test-Path "$release/update-before-signing.json")){$targets+=Get-CloudigDeltaTarget $release $Version}
            Invoke-CloudigSigningRound $root $release $targets
        }
        [ordered]@{mode='read-only';release=$release;version=$Version;closed=[bool]$closed;inner=$plan;installer=$outer;published=(Test-Path -LiteralPath $publishFile)}|ConvertTo-Json -Depth 6
        return
    }
    Assert-ReleaseInputs
    if(!$built){
        Invoke-CloudigSigningRound $root $release $inner -Execute -RetryPending:$RetryPending
        & (Join-Path $PSScriptRoot 'build-windows-installer.ps1') @route
    }elseif($plan.verified.Count -ne 4){throw 'Cannot resume: installer exists without all four valid internal signatures'}
    $outer=@(Get-CloudigSetupTarget $release $Version)
    $payload=Get-Content -LiteralPath $signedFile -Raw | ConvertFrom-Json
    if($payload.source_build.commit -ne $frozen.source_build.commit -or $payload.product_version -ne $Version -or
        $payload.files.Count -ne $frozen.file_count -or $payload.signatures.Count -ne 4){throw 'Signed payload receipt mismatch'}
    for ($i=0;$i -lt $payload.files.Count;$i++){
        $f=$payload.files[$i]
        if($f.path -cne $frozen.files[$i].path -or (Get-CloudigHash (Join-Path $release "Cloudig/$($f.path)")) -ne $f.sha256){throw 'Installed payload drift'}
    }
    if($paired){
        if(!(Test-Path "$release/update-before-signing.json")){
            & node scripts/windows-delta.mjs --frozen $release
            if($LASTEXITCODE -ne 0){throw 'Delta build failed'}
        }
        $outer+=Get-CloudigDeltaTarget $release $Version
        $updatePlan=Get-Content "$release/update-before-signing.json" -Raw|ConvertFrom-Json
        if($FromVersion -notin $updatePlan.from){throw 'Upgrade base missing from delta'}
    }
    Invoke-CloudigInstallerTrials $root $release $Version $CandidateName $FromVersion $FromCandidate
    Invoke-CloudigSigningRound $root $release @($outer) -Execute -RetryPending:$RetryPending
    & (Join-Path $PSScriptRoot 'verify-windows-release.ps1') @route
    $result=Get-Content -LiteralPath $final -Raw | ConvertFrom-Json
    if($result.status -ne 'passed' -or $result.installer_sha256 -ne (Get-CloudigHash $setup) -or !$result.unsigned_content_unchanged) {throw 'Missing signed installation evidence'}
    if($paired -and $result.update_sha256 -cne (Get-CloudigHash $outer[1].Path)){throw 'Missing signed delta evidence'}
    Write-Host "Verified locally. NOT published. Full installer: $setup"
    if($paired){Write-Host "Verified delta: $($outer[1].Path)"}
} finally {
    if($lock){if($owned){$lock.ReleaseMutex()};$lock.Dispose()}
    Pop-Location
}
