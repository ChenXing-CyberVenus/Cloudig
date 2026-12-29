#Requires -Version 7.4
# Local regression only. No client or vault assembly is loaded. Substitute real
# historical signed bytes on throwaway unsigned copies, never a new signature.
[CmdletBinding()]
param(
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version='1.0.14',
    [ValidatePattern('^[a-z0-9][a-z0-9-]{0,63}$')][string]$CandidateName='rc2'
)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
. (Join-Path $root 'scripts/evsign/Stages.ps1')
$published=Join-Path $root "releases/$Version/$CandidateName"
$manifest=Get-Content -LiteralPath (Join-Path $published 'SHA256-before-signing.json') -Raw|ConvertFrom-Json
$receipt=Get-Content -LiteralPath (Join-Path $published 'github-publication.json') -Raw|ConvertFrom-Json
if($receipt.status -ne 'published-and-verified'){throw 'Require a verified historical fixture'}
$inputTargets=@(Get-CloudigInnerTargets $published $manifest $Version)
$private=Join-Path $root 'tests/private'
$test=Join-Path $private ('evsign-replay-'+[Guid]::NewGuid().ToString('N'))
Assert-CloudigPlainPath $test
$null=New-Item -ItemType Directory -Path $test
$dest=[IO.File]::Open((Join-Path $test "Cloudig-$Version-Setup.exe"),'CreateNew','Write','None')
try { $setup=Get-CloudigSetupTarget $published $Version -ReplayCopy $dest } finally { $dest.Dispose() }
$all=@($inputTargets)+@($setup)
foreach($t in $all){Assert-CloudigSignedCopy $t $t.Path}
$original=@{};$signed=@{};$trial=@()
$archive=[IO.Compression.ZipArchive]::new((Open-CloudigFrozenZip (Join-Path $published $manifest.unsigned_backup.path) $manifest),'Read')
try {
    foreach($f in $all){
        $copy=$f.PSObject.Copy()
        $signed[$f.Name]=$f.Path
        $copy.Path=Join-Path $test $f.Name
        if($f.Name -ne $setup.Name){
            $entry=@($archive.Entries|Where-Object {$_.Name -ceq $f.Name})
            if($entry.Count -ne 1){throw 'Missing ZIP entry'}
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry[0],$copy.Path,$false)
        }
        $trial+=$copy;$original[$f.Name]=Get-CloudigHash $f.Path
        if((Get-CloudigHash $copy.Path) -ne $f.Hash){throw 'Wrong test input'}
    }
} finally { $archive.Dispose() }
$four=$trial[0..3]
function Assert-Rejected([scriptblock]$action,[string]$Expected) {
    try { & $action } catch { if ($_.Exception.Message -match $Expected){return};throw }
    throw 'Unexpected success'
}
$script:calls=@()
function Invoke-EvClient([string]$Root,[string[]]$Files) {
    if($Root -cne $test -or ('Cloudig.Release.Cli' -as [type])){throw 'Real CLI must not be loaded'}
    $script:calls+=@($Files.Count)
    foreach($path in $Files){
        if([IO.Path]::GetDirectoryName($path) -cne (Join-Path $test 'evsign-staging')){throw 'Escaped test'}
        if($script:mode -eq 'empty'){return 0}
        $name=[IO.Path]::GetFileName($path)
        $source=if($script:mode -eq 'wrong'){$signed['Cloudig.exe']}else{$signed[$name]}
        [IO.File]::Copy($source,$path,$true)
        if($script:mode -eq 'partial'){return 1}
    }
    return 0
}
$script:mode='partial'
Assert-Rejected {Invoke-CloudigSigningRound $test $test $four -Execute} 'CLOUDIG_EVSIGN_FAILED'
$p=Invoke-CloudigSigningRound $test $test $four
if ($p.verified.Count -ne 1 -or $p.pending.Count -ne 3){throw 'Partial success not recognized'}
Assert-Rejected {Invoke-CloudigSigningRound $test $test $four -Execute} 'Interrupted request'
$script:mode='empty'
Assert-Rejected {Invoke-CloudigSigningRound $test $test $four -Execute -RetryPending} 'CLOUDIG_EVSIGN_FAILED'
$script:mode='wrong'
Assert-Rejected {Invoke-CloudigSigningRound $test $test $four -Execute -RetryPending} 'Signature layout changed|Signed bytes differ'
foreach($spec in $four[1..3]){
    if((Get-CloudigHash $spec.Path) -ne $spec.Hash){throw 'Bad staging copy reached target'}
    [IO.File]::Copy($spec.Path,(Join-Path $test "evsign-staging/$($spec.Name)"),$true)
}
# A valid staged file left behind by an interrupted run must be recovered without another request.
[IO.File]::Copy($signed[$four[1].Name],(Join-Path $test "evsign-staging/$($four[1].Name)"),$true)
$script:mode='normal'
Invoke-CloudigSigningRound $test $test $four -Execute -RetryPending
Invoke-CloudigSigningRound $test $test $four -Execute
Invoke-CloudigSigningRound $test $test @($trial[4]) -Execute
if(($script:calls -join ',') -ne '4,3,3,2,1'){throw 'Unexpected resubmission'}
foreach($item in $trial){
    if((Get-CloudigHash $item.Path) -ne $original[$item.Name] -or
        (Get-CloudigHash $signed[$item.Name]) -ne $original[$item.Name]){throw 'Replay mismatch'}
}
$disk=@(Get-ChildItem -LiteralPath $test -Force -Recurse)
if($disk.Count -ne 6 -or @($disk|Where-Object {$_.Attributes -band [IO.FileAttributes]::ReparsePoint}).Count -or
    [IO.Path]::GetDirectoryName((Resolve-Path -LiteralPath $test).Path) -cne $private){throw 'Cleanup scope'}
Assert-CloudigPlainPath $test
$size=($disk|Where-Object {!$_.PSIsContainer}|Measure-Object -Property Length -Sum).Sum
Remove-Item -LiteralPath $test -Recurse
if(Test-Path -LiteralPath $test){throw 'Replay scratch retained'}
"PASS five signatures replayed; partial, no-op, mismatch, retry, recovery, no double sign; removed 5 test copies ($size bytes) under $test"
