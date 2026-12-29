# Exercise the actual tested build without contacting the signing service.
param([string]$Payload='artifacts/v1-desktop/payload')
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '../../../scripts/evsign/BuildIdentity.ps1')
if ($Payload -ceq 'artifacts/v1-desktop/payload' -and !(Test-Path -LiteralPath $Payload)) {
    & node (Join-Path $PSScriptRoot '../../../scripts/restore-build-copy.mjs') payload
    if ($LASTEXITCODE) { throw 'Cannot restore test build' }
}
$base=(Resolve-Path -LiteralPath $Payload).Path
$p=Get-Content (Join-Path $base 'app/build-provenance.json') -Raw | ConvertFrom-Json
$v=$p.product
$commit=$p.source.commit
$digest=$p.inputs.aggregate_sha256
function MustReject([scriptblock]$Check,[string]$Reason) {
    try { $null=& $Check } catch { if ($_.Exception.Message.StartsWith($Reason)) {return}; throw }
    throw "Did not reject $Reason"
}
if ([Version]$v -lt [Version]'1.0.15') {throw 'Requires a stable-version host build'}
if ((Get-CloudigExpectedPeVersion $base '1.0.14' $commit $digest) -cne "1.0.14+$commit") {throw 'Legacy PE version'}
$expected=Get-CloudigExpectedPeVersion $base $v $commit $digest
foreach ($file in 'Cloudig.exe','app/Cloudig.dll','app/Cloudig.Desktop.Core.dll','app/Cloudig.Bookmarks.dll') {
    $path=Join-Path $base $file
    Assert-CloudigPeVersion $path $v $expected $v
    MustReject { Assert-CloudigPeVersion $path $v $expected "$v+$commit" } 'Build version mismatch'
}
MustReject { Get-CloudigExpectedPeVersion $base $v ('0'*40) $digest } 'Build provenance'
MustReject { Get-CloudigExpectedPeVersion $base $v $commit ('0'*64) } 'Build provenance'
MustReject { Get-CloudigExpectedPeVersion $base '1.0.99' $commit $digest } 'Build provenance'
'PASS stable and legacy versions, frozen PE records, commit, input digest and product'
