# Developer-side routines. No credentials are read into PowerShell.
. (Join-Path $PSScriptRoot 'BuildIdentity.ps1')
function Get-CloudigHash([string]$Path) {
    $f = [IO.File]::OpenRead($Path)
    try { [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($f)).ToLowerInvariant() }
    finally { $f.Dispose() }
}

function Assert-CloudigPlainPath([string]$Path) {
    $cursor=[IO.Path]::GetFullPath($Path)
    while ($cursor) {
        if ((Test-Path -LiteralPath $cursor) -and
           ([IO.File]::GetAttributes($cursor) -band [IO.FileAttributes]::ReparsePoint)) { throw "Linked path refused: $cursor" }
        $cursor=[IO.Path]::GetDirectoryName($cursor)
    }
}

function Assert-EvClient([string]$Root) {
    $exe=Join-Path $Root 'manager/.cache/evsign/3.0.2/evsign_cli_v3.0.2.exe'
    Assert-CloudigPlainPath $exe
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'EvSign CLI 3.0.2 missing. See scripts/evsign/README.md.' }
    if ((Get-CloudigHash $exe) -ne '0a004a07dbd3fa6233b3f2cc5b7e4557bbad02352ab060f7223540cc13434c11') { throw 'EvSign CLI hash mismatch' }
    $trust=Get-AuthenticodeSignature -LiteralPath $exe
    if ($trust.Status -ne 'Valid' -or !$trust.TimeStamperCertificate -or !$trust.SignerCertificate) { throw 'EvSign CLI signature invalid' }
}

function Invoke-EvClient([string]$Root,[string[]]$Files) {
    [Cloudig.Release.Cli]::SignCopies($Root,$Files)
}

# Validate the entire original file, including any installer overlay. Restore
# only the two fields changed by Authenticode, using the frozen unsigned header.
function Assert-CloudigSignedCopy($Spec,[string]$Path) {
    $sig=Get-AuthenticodeSignature -LiteralPath $Path
    if ($sig.Status -ne 'Valid' -or !$sig.SignerCertificate -or !$sig.TimeStamperCertificate) {
        throw "Invalid signature or timestamp: $($Spec.Name) ($($sig.Status))"
    }
    $stream=[IO.File]::OpenRead($Path)
    $h=[Security.Cryptography.IncrementalHash]::CreateHash([Security.Cryptography.HashAlgorithmName]::SHA256)
    try {
        $head=[byte[]]::new($Spec.Header.Length)
        $stream.ReadExactly($head,0,$head.Length)
        $opt=[BitConverter]::ToInt32($Spec.Header,60)+24
        $magic=[BitConverter]::ToUInt16($Spec.Header,$opt)
        $at=$opt+$(if($magic -eq 0x20b){112}elseif($magic -eq 0x10b){96}else{throw 'PE header'})+32
        if ([BitConverter]::ToUInt64($Spec.Header,$at) -ne 0) { throw 'Original already signed' }
        $start=[long][BitConverter]::ToUInt32($head,$at)
        $size=[long][BitConverter]::ToUInt32($head,$at+4)
        if (!$size -or $start -lt $Spec.Bytes -or $start -gt $Spec.Bytes+7 -or $start+$size -ne $stream.Length) { throw "Signature layout changed: $($Spec.Name)" }
        [Array]::Copy($Spec.Header,$opt+64,$head,$opt+64,4)
        [Array]::Copy($Spec.Header,$at,$head,$at,8)
        $h.AppendData($head)
        $buf=[byte[]]::new(1048576)
        while ($stream.Position -lt $Spec.Bytes) {
            $n=[int][Math]::Min([long]$buf.Length,([long]$Spec.Bytes-$stream.Position))
            $stream.ReadExactly($buf,0,$n)
            $h.AppendData($buf,0,$n)
        }
        while ($stream.Position -lt $start) { if($stream.ReadByte() -ne 0){throw 'Invalid signature padding'} }
        if ([Convert]::ToHexString($h.GetHashAndReset()) -ne $Spec.Hash) { throw "Signed bytes differ from frozen input: $($Spec.Name)" }
    } finally { $stream.Dispose(); $h.Dispose() }
}

function New-CloudigSignTarget([string]$Path,$Source,[IO.Stream]$Original) {
    $n=[long]$Source.bytes
    if($n -lt 4096 -or $Source.sha256 -cnotmatch '\A[0-9a-f]{64}\z'){throw 'Invalid frozen target'}
    $header=[byte[]]::new(4096)
    $Original.ReadExactly($header,0,$header.Length)
    [pscustomobject]@{Path=$Path;Name=[IO.Path]::GetFileName($Path);Header=$header;Hash=$Source.sha256;Bytes=$n}
}

function Get-CloudigInnerTargets([string]$Release,$Manifest,[string]$Version) {
    $fixed=@('Cloudig.exe','app/Cloudig.dll','app/Cloudig.Desktop.Core.dll','app/Cloudig.Bookmarks.dll')
    $payload=Join-Path $Release 'Cloudig'
    $backup=Join-Path $Release "Cloudig-$Version-unsigned-backup.zip"
    if ($Manifest.product_version -cne $Version -or $Manifest.status -ne 'awaiting-owner-signature' -or
        $Manifest.source_build.working_tree_clean -ne $true -or $Manifest.source_build.commit -cnotmatch '\A[0-9a-f]{40}\z' -or
        ($Manifest.signing_targets.path -join '|') -cne ($fixed -join '|') -or
        $Manifest.unsigned_backup.path -cne [IO.Path]::GetFileName($backup) -or !$Manifest.unsigned_backup.all_zip_entries_verified) { throw 'Unexpected signing manifest or target list' }
    Assert-CloudigPlainPath $backup
    Assert-CloudigPlainPath $payload
    if ((Get-CloudigHash $backup) -ne $Manifest.unsigned_backup.sha256) { throw 'Unsigned backup mismatch' }
    $entries=Get-ChildItem -LiteralPath $payload -Force -Recurse
    if (@($entries|Where-Object {$_.Attributes -band [IO.FileAttributes]::ReparsePoint}).Count){throw 'Linked payload entry'}
    $disk=@{}
    foreach($f in $entries){if(!$f.PSIsContainer){$disk.Add([IO.Path]::GetRelativePath($payload,$f.FullName).Replace('\','/'),$f.FullName)}}
    $expectedPe=Get-CloudigExpectedPeVersion $payload $Version $Manifest.source_build.commit $Manifest.source_inputs.aggregate_sha256
    if($disk.Count -ne $Manifest.file_count -or $Manifest.files.Count -ne $disk.Count){throw 'Frozen inventory changed'}
    $zip=[IO.Compression.ZipFile]::OpenRead($backup)
    try {
        $targets=@{}
        foreach($item in $Manifest.files) {
            $name=$item.path
            if (!$disk.ContainsKey($name) -or $name.Contains('\') -or $name.Contains(':')) {throw 'Duplicate or unexpected payload path'}
            $full=$disk[$name];$disk.Remove($name)
            if ($name -cnotin $fixed) {
                if((Get-CloudigHash $full) -ne $item.sha256){throw "Changed payload: $name"}
                continue
            }
            $spec=$Manifest.signing_targets | Where-Object path -CEQ $name
            if ($spec.sha256_before -ne $item.sha256 -or $spec.status_before -ne 'NotSigned') {throw "Build mismatch: $name"}
            Assert-CloudigPeVersion $full $Version $expectedPe $spec.product_version
            $found=@($zip.Entries|Where-Object {$_.FullName.Replace('\','/') -ceq "Cloudig/$name"})
            if($found.Count -ne 1 -or $found[0].Length -ne $item.bytes){throw 'Backup target missing'}
            $stream=$found[0].Open()
            try { $targets[$name]=New-CloudigSignTarget $full $item $stream } finally {$stream.Dispose()}
        }
        if($targets.Count -ne 4 -or $disk.Count){throw 'Incomplete frozen payload'}
        foreach($name in $fixed){$targets[$name]}
    } finally { $zip.Dispose() }
}

function Get-CloudigSetupTarget([string]$Release,[string]$Version) {
    $receipt=Get-Content -LiteralPath (Join-Path $Release 'installer-before-signing.json') -Raw | ConvertFrom-Json
    $exe=Join-Path $Release "Cloudig-$Version-Setup.exe"
    $backup=Join-Path $Release "installer-build/Cloudig-$Version-Setup-unsigned.exe"
    Assert-CloudigPlainPath $backup
    Assert-CloudigPlainPath $exe
    if ($receipt.product_version -cne $Version -or $receipt.installer.signature -cne 'NotSigned' -or
        $receipt.installer.path -ne $exe -or [Diagnostics.FileVersionInfo]::GetVersionInfo($exe).FileVersion.Trim() -ne "$Version.0" -or
        $receipt.payload_manifest_sha256 -ne (Get-CloudigHash (Join-Path $Release 'SHA256-signed-payload.json')) -or
        $receipt.installer.bytes -ne (Get-Item -LiteralPath $backup).Length -or
        (Get-CloudigHash $backup) -ne $receipt.installer.sha256){throw 'Installer receipt or backup mismatch'}
    $stream=[IO.File]::OpenRead($backup)
    try { New-CloudigSignTarget $exe $receipt.installer $stream } finally {$stream.Dispose()}
}

function Invoke-CloudigSigningRound([string]$Root,[string]$Release,[object[]]$Targets,[switch]$Execute,[switch]$RetryPending) {
    $folder=Join-Path $Release 'evsign-staging'
    Assert-CloudigPlainPath $folder
    $todo=@();$restore=@();$done=@()
    foreach ($spec in $Targets) {
        $staged=Join-Path $folder $spec.Name
        Assert-CloudigPlainPath $staged
        if((Get-CloudigHash $spec.Path) -ne $spec.Hash) {
            Assert-CloudigSignedCopy $spec $spec.Path
            $done+=$spec.Name
            continue
        }
        if((Get-AuthenticodeSignature -LiteralPath $spec.Path).Status -ne 'NotSigned'){throw "Unexpected signature: $($spec.Name)"}
        if(Test-Path -LiteralPath $staged) {
            if((Get-CloudigHash $staged) -ne $spec.Hash) {
                Assert-CloudigSignedCopy $spec $staged
                $restore+=$spec
                continue
            }
            if ($Execute -and !$RetryPending) {throw "Interrupted request for $($spec.Name). Review provider status before -RetryPending."}
        }
        $todo+=$spec
    }
    $state=[ordered]@{verified=$done;recoverable=@($restore|ForEach-Object Name);pending=@($todo|ForEach-Object Name)}
    if(!$Execute){return [pscustomobject]$state}
    $exitCode=0
    if ($todo.Count) {
        $null=[IO.Directory]::CreateDirectory($folder)
        $files=@(foreach($spec in $todo){
            $staged=Join-Path $folder $spec.Name
            if(!(Test-Path -LiteralPath $staged)){[IO.File]::Copy($spec.Path,$staged,$false)}
            if((Get-CloudigHash $staged) -ne $spec.Hash){throw 'Staging bytes changed'}
            $staged
        })
        Write-Host "Signing frozen copies: $($state.pending -join ', ')"
        $exitCode=Invoke-EvClient $Root $files
    }
    $failed=@()
    foreach($spec in @($restore+$todo)) {
        $staged=Join-Path $folder $spec.Name
        Assert-CloudigPlainPath $staged
        if(!(Test-Path -LiteralPath $staged) -or (Get-CloudigHash $staged) -eq $spec.Hash) { $failed+=$spec.Name;continue }
        Assert-CloudigSignedCopy $spec $staged
        if((Get-CloudigHash $spec.Path) -ne $spec.Hash){throw 'Candidate changed while waiting for EvSign'}
        [IO.File]::Move($staged,$spec.Path,$true)
        Assert-CloudigSignedCopy $spec $spec.Path
    }
    if($exitCode -ne 0 -or $failed.Count){throw "CLOUDIG_EVSIGN_FAILED (exit=$exitCode). Unsigned: $($failed -join ', '). Check status before retry. No provider output logged."}
}
