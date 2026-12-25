# From 1.0.15, a pure compatibility update must not change the host's PE version.
# The source commit and input digest travel in the hash-checked payload instead.
function Get-CloudigExpectedPeVersion([string]$Payload,[string]$Version,[string]$Commit,[string]$InputHash) {
    if ($Commit -cnotmatch '\A[0-9a-f]{40}\z') { throw 'Invalid build commit' }
    if ([Version]$Version -lt [Version]'1.0.15') { return "$Version+$Commit" }
    $record=Get-Content -LiteralPath (Join-Path $Payload 'app/build-provenance.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($record.schema -cne 'cloudig/build-provenance/1.0.0' -or $record.product -cne $Version -or
        $record.source.working_tree_clean -isnot [bool] -or !$record.source.working_tree_clean -or
        $record.source.commit -cne $Commit -or $InputHash -cnotmatch '\A[0-9a-f]{64}\z' -or
        $record.inputs.aggregate_sha256 -cne $InputHash) { throw 'Build provenance differs from release evidence' }
    return $Version
}

function Assert-CloudigPeVersion([string]$Path,[string]$Version,[string]$Expected,[string]$Frozen) {
    $info=[Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
    if ($info.ProductVersion -cne $Expected -or $Frozen -cne $Expected -or $info.FileVersion -cne "$Version.0") {
        throw "Build version mismatch: $([IO.Path]::GetFileName($Path))"
    }
}
