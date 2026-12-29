# A published installation is the frozen ZIP with only the signed binaries replaced.
# Verify in place, or materialize in an empty private test directory.
function Read-CloudigPublishedProgram([string]$Release, [string]$Destination, [switch]$Inventory) {
    Assert-CloudigPlainPath $Release
    $core=Join-Path $Release 'signed-core'
    Assert-CloudigPlainPath $core
    foreach($receipt in 'SHA256-before-signing.json','SHA256-signed-payload.json','github-publication.json'){
        Assert-CloudigPlainPath (Join-Path $Release $receipt)
    }
    $raw=Get-Content -LiteralPath (Join-Path $Release 'SHA256-before-signing.json') -Raw | ConvertFrom-Json
    $signed=Get-Content -LiteralPath (Join-Path $Release 'SHA256-signed-payload.json') -Raw | ConvertFrom-Json
    $pub=Get-Content -LiteralPath (Join-Path $Release 'github-publication.json') -Raw | ConvertFrom-Json
    $v=$signed.product_version
    if ($v -cnotmatch '^\d+\.\d+\.\d+$' -or $pub.tag -cne "v$v" -or $pub.status -cne 'published-and-verified' -or
        $raw.product_version -cne $v -or $signed.file_count -ne $raw.file_count -or
        $signed.files.Count -ne $signed.file_count -or $raw.files.Count -ne $raw.file_count -or
        $raw.unsigned_backup.path -cne "Cloudig-$v-unsigned-backup.zip") {throw 'Not a frozen published inventory'}
    $files=@{}; $sources=@{}; $overlay=@{}
    foreach($f in $signed.files){$files.Add($f.path,$f)}
    foreach($f in $raw.files){$sources.Add($f.path,$f)}
    $required=@('Cloudig.exe','app/Cloudig.dll','app/Cloudig.Desktop.Core.dll','app/Cloudig.Bookmarks.dll')
    if (!(Test-Path -LiteralPath $core)) {
        # A recently published release may still have the expanded program.
        # Only the four signed files may replace the unsigned ZIP's originals.
        foreach ($name in $required) {
            $file=Join-Path $Release "Cloudig/$name"
            Assert-CloudigPlainPath $file
            if (![IO.File]::Exists($file)) {throw "Missing signed file: $name"}
            $overlay.Add($name,$file)
        }
    } else {
        foreach($f in Get-ChildItem -LiteralPath $core -Recurse -Force){
            if($f.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked archive member'}
            if(!$f.PSIsContainer){$overlay.Add([IO.Path]::GetRelativePath($core,$f.FullName).Replace('\','/'),$f.FullName)}
        }
    }
    foreach($name in $required){if(!$overlay.ContainsKey($name)){throw "Missing signed file: $name"}}
    if ($Destination) {
        $Destination=[IO.Path]::GetFullPath($Destination)
        $private=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../tests/private'))
        if(!$Destination.StartsWith($private+'\',[StringComparison]::OrdinalIgnoreCase) -or
           (Test-Path -LiteralPath $Destination)){throw 'Choose a new directory under tests/private'}
        Assert-CloudigPlainPath $Destination
        $null=New-Item -ItemType Directory -Path $Destination -ErrorAction Stop
    }
    $file=Join-Path $Release $raw.unsigned_backup.path
    Assert-CloudigPlainPath $file
    $source=Open-CloudigFrozenZip $file $raw
    try {
        if($source.Length -ne $raw.unsigned_backup.bytes -or
           [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($source)) -ne $raw.unsigned_backup.sha256){throw 'Unsigned ZIP mismatch'}
        $source.Position=0
        $zip=[IO.Compression.ZipArchive]::new($source,'Read',$true)
        try {
            foreach($entry in $zip.Entries){
                $path=$entry.FullName.Replace('\','/')
                if(!$path.StartsWith('Cloudig/',[StringComparison]::Ordinal) -or $path -match '[:*?"<>|]|//|/(?:\.|\.\.)/|[. ](/|$)'){throw 'Invalid archived path'}
                $name=$path.Substring(8)
                $original=$sources[$name]; $final=$files[$name]
                if($name -cne $original.path -or $name -cne $final.path -or $entry.Length -ne $original.bytes){throw "Unexpected ZIP member: $name"}
                $files.Remove($name)
                $member=$overlay[$name]
                if($member){$overlay.Remove($name)}
                if($name -cnotin $required -and $final.sha256 -ne $original.sha256){throw "Non-signing change: $name"}
                $stream=if($member){[IO.File]::OpenRead($member)}else{$entry.Open()}
                try {
                    if($Destination){
                        $dest=Join-Path $Destination $name
                        $null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
                        $out=[IO.File]::Open($dest,'CreateNew','Write','None')
                        try {$stream.CopyTo($out)} finally {$out.Dispose()}
                        $digest=Get-CloudigHash $dest
                    } else {
                        $digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))
                    }
                    if($digest -ne $final.sha256){throw "Published file mismatch: $name"}
                } finally {$stream.Dispose()}
            }
            if($files.Count -or $overlay.Count){throw 'Incomplete or extra published files'}
        } finally {$zip.Dispose()}
    } finally {$source.Dispose()}
    if($Inventory){return $signed.files}
}

# Published archives only. A live signing job must still have the full original ZIP.
function Open-CloudigFrozenZip([string]$File,$Manifest) {
    Assert-CloudigPlainPath $File
    if ([IO.File]::Exists($File)) {return [IO.File]::OpenRead($File)}
    $meta=$Manifest.unsigned_backup
    if(![IO.File]::Exists("$File.zst")){
        return Open-CloudigColdZip "releases/$($Manifest.product_version)/$($meta.path)" $meta.bytes
    }
    $root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../releases'))
    $relative=[IO.Path]::GetRelativePath($root,$File).Replace('\','/')
    $index=Join-Path $root 'cold/preserved-deltas-20261225.json'
    Assert-CloudigPlainPath $index
    $item=@(Get-Content -LiteralPath $index -Raw | ConvertFrom-Json | Where-Object {$_.original.path -ceq $relative})
    if($item.Count -ne 1 -or $item[0].original.sha256 -cne $meta.sha256 -or $item[0].original.bytes -ne $meta.bytes -or
       $meta.bytes -lt 1 -or $meta.bytes -gt 1GB -or $item[0].reference.path -cnotmatch '^\d+\.\d+\.\d+/rc\d+/Cloudig-\d+\.\d+\.\d+-unsigned-backup\.zip$'){
        throw 'Wrong archived ZIP receipt'
    }
    $base=Join-Path $root $item[0].reference.path
    Assert-CloudigPlainPath $base
    Assert-CloudigPlainPath "$File.zst"
    if((Get-CloudigHash $base) -cne $item[0].reference.sha256 -or (Get-CloudigHash "$File.zst") -cne $item[0].delta_sha256){throw 'Archive inputs changed'}
    $start=[Diagnostics.ProcessStartInfo]::new((Get-Command zstd.exe -CommandType Application | Select-Object -First 1).Source)
    $start.UseShellExecute=$false; $start.CreateNoWindow=$true; $start.RedirectStandardOutput=$true
    foreach($a in '-q','-dc','--long=30',"--patch-from=$base","$File.zst"){$start.ArgumentList.Add($a)}
    $process=[Diagnostics.Process]::Start($start)
    try {
        $bytes=[byte[]]::new([int]$meta.bytes)
        $stream=$process.StandardOutput.BaseStream
        $stream.ReadExactly($bytes,0,$bytes.Length)
        if($stream.ReadByte() -ne -1){throw 'Unexpected archive length'}
        $process.WaitForExit()
        if($process.ExitCode -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)) -ne $meta.sha256){throw 'Invalid restored ZIP'}
        return [IO.MemoryStream]::new($bytes,$false)
    } finally {$process.StandardOutput.Dispose();$process.Dispose()}
}

# The earliest unsigned backups were consolidated into a local tar.zst.
function Open-CloudigColdZip([string]$Name, [long]$Bytes) {
    $path=Join-Path $PSScriptRoot '../../releases/cold/Cloudig-pre-signing-to-1.0.14-first.tar.zst'
    Assert-CloudigPlainPath $path
    $params=[Diagnostics.ProcessStartInfo]::new((Get-Command zstd.exe -CommandType Application | Select-Object -First 1).Source)
    $params.UseShellExecute=$false; $params.CreateNoWindow=$true; $params.RedirectStandardOutput=$true
    foreach($a in '-q','-dc','--long=30',$path){$params.ArgumentList.Add($a)}
    $process=[Diagnostics.Process]::Start($params)
    $reader=[System.Formats.Tar.TarReader]::new($process.StandardOutput.BaseStream,$true)
    $copy=$null
    try {
        while($null -ne ($entry=$reader.GetNextEntry())){
            if($entry.Name -cne $Name){continue}
            if($copy -or $entry.Length -ne $Bytes -or $Bytes -gt 1GB){throw 'Invalid historical ZIP'}
            $copy=[IO.MemoryStream]::new([int]$Bytes)
            $entry.DataStream.CopyTo($copy)
        }
        $process.StandardOutput.BaseStream.CopyTo([IO.Stream]::Null)
        $process.WaitForExit()
        if($process.ExitCode -or !$copy){throw 'Cannot read historical ZIP'}
        $copy.Position=0
        return $copy
    } catch {if($copy){$copy.Dispose()};throw}
    finally {$reader.Dispose();$process.Dispose()}
}
