#requires -Version 7.4
# Developer-only. No update activation, upload or EvSign access.
using namespace System.Security.Cryptography
using namespace System.IO
using namespace System.Text
[CmdletBinding()]
param(
    [ValidateSet('Status','Initialize','Backup','Restore','Sign')][string]$Action='Status',
    [string]$Recipe, [string]$Review, [string]$OutputDirectory,
    [string]$RecoveryFile
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (!$IsWindows) { throw 'Requires Windows CurrentUser data protection.' }
$root=[Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$vault=Join-Path $root '.cloudig-signing'
$pin=Join-Path $root 'release/compatibility-public.pem'
$pem=Join-Path $vault 'update.pem'
$unlock=Join-Path $vault 'unlock.dpapi'
$entropy=[Encoding]::ASCII.GetBytes('Cloudig/compatibility-publisher/v1')
foreach ($path in @($vault,$pem,$unlock,(Split-Path $pin),$pin)) {
    if ((Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path -Force).Attributes -band [FileAttributes]::ReparsePoint)) {
        throw 'Refusing a redirected signing path.'
    }
}
function Write-NewBytes([string]$Path,[byte[]]$Bytes) {
    $stream=[File]::Open($Path,[FileMode]::CreateNew,[FileAccess]::Write,[FileShare]::None)
    try { $stream.Write($Bytes,0,$Bytes.Length);$stream.Flush($true) } finally { $stream.Dispose() }
}
function Get-PublicPem([ECDsa]$Signer) {
    return $Signer.ExportSubjectPublicKeyInfoPem().Replace("`r`n","`n").TrimEnd()+"`n"
}
function Assert-Pin([ECDsa]$Signer) {
    if ($Signer.ExportParameters($false).Curve.Oid.Value -ne [ECCurve+NamedCurves]::nistP256.Oid.Value -or
        ![File]::Exists($pin) -or [File]::ReadAllText($pin) -cne (Get-PublicPem $Signer)) {
        throw 'The local signing key does not match the project public key. No changes made.'
    }
}
function Import-Checked([ECDsa]$Signer,[string]$Encrypted,[byte[]]$Password) {
    if (!$Encrypted.StartsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----')) { throw 'Encrypted PKCS#8 required.' }
    try { $Signer.ImportFromEncryptedPem($Encrypted,$Password) }
    catch { throw 'Cannot open the encrypted key. Check the backup and recovery code.' }
}
function New-LocalKey([ECDsa]$Signer) {
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit, ObjectInherit','None','Allow'))
    $acl.SetOwner($sid)
    $password=[Encoding]::ASCII.GetBytes([Convert]::ToHexString([RandomNumberGenerator]::GetBytes(32)))
    try {
        $pbe=[PbeParameters]::new([PbeEncryptionAlgorithm]::Aes256Cbc,[HashAlgorithmName]::SHA256,600000)
        $encrypted=$Signer.ExportEncryptedPkcs8PrivateKeyPem($password,$pbe)
        $protected=[ProtectedData]::Protect($password,$entropy,[DataProtectionScope]::CurrentUser)
        $verify=[ECDsa]::Create()
        try {
            Import-Checked $verify $encrypted $password
            if ((Get-PublicPem $verify) -cne (Get-PublicPem $Signer)) { throw 'Key round trip failed.' }
        } finally { $verify.Dispose() }
        [FileSystemAclExtensions]::Create([DirectoryInfo]::new($vault),$acl)
        Write-NewBytes $unlock $protected
        Write-NewBytes $pem ([Encoding]::ASCII.GetBytes($encrypted))
    } finally { [Array]::Clear($password) }
}
function Get-BackupPath([string]$FileName) {
    # WPF treats a multi-part filter as an extension and may append it on each read.
    # Own the suffix once. Never rewrite an existing backup.
    $stem=[Path]::GetFileName($FileName) -replace '(?i)(?:\.cloudig-recovery(?:\.pem)?|\.pem)+$',''
    if ([string]::IsNullOrWhiteSpace($stem)) { throw '请填写备份文件名。' }
    return [Path]::Combine([Path]::GetDirectoryName($FileName), $stem+'.cloudig-recovery.pem')
}
function Save-PortableBackup([byte[]]$Password) {
    Add-Type -AssemblyName PresentationFramework
    $save=[Microsoft.Win32.SaveFileDialog]::new()
    $save.Title='备份采云组件更新密钥 · 请选工程以外的私人位置'
    $save.FileName='Cloudig-'+(Get-FileHash -LiteralPath $pin).Hash.Substring(0,12)+'.cloudig-recovery.pem'
    $save.Filter='加密密钥|*.pem'
    $save.AddExtension=$false
    $save.OverwritePrompt=$false
    if (!$save.ShowDialog()) { return }
    $destination=Get-BackupPath $save.FileName
    if ($destination.StartsWith($root+[Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) {
        throw '请将备份保存在工程目录之外。'
    }
    $bytes=[File]::ReadAllBytes($pem)
    if (Test-Path -LiteralPath $destination) { throw '备份文件已存在，请另选文件名。' }
    Write-NewBytes $destination $bytes
    if ((Get-FileHash -LiteralPath $destination).Hash -ne (Get-FileHash -LiteralPath $pem).Hash) {
        throw '加密备份写入后校验失败。'
    }
    # The recovery code is never printed, logged or copied to the clipboard by this tool.
    $window=[Windows.Window]@{Title='采云 · 备份更新密钥';SizeToContent='WidthAndHeight';WindowStartupLocation='CenterScreen';ResizeMode='NoResize'}
    $stack=[Windows.Controls.StackPanel]@{Margin='24'}
    $window.Content=$stack
    [void]$stack.Children.Add([Windows.Controls.TextBlock]@{Text='备份文件已核验。请把下面的恢复码另存到密码管理器。';FontSize=16})
    $box=[Windows.Controls.TextBox]@{IsReadOnly=$true;FontFamily='Consolas';FontSize=15;Margin='0,16';Padding='8';Text=[Encoding]::ASCII.GetString($Password)}
    [void]$stack.Children.Add($box)
    [void]$stack.Children.Add([Windows.Controls.TextBlock]@{Text='换电脑时两者缺一不可。请勿发到聊天里，也不要与备份文件放在一起。'})
    $close=[Windows.Controls.Button]@{Content='关闭';Padding='14,5';Margin='0,18,0,0';HorizontalAlignment='Right'}
    $close.Add_Click({$window.Close()})
    [void]$stack.Children.Add($close)
    try { [void]$window.ShowDialog() } finally { $box.Clear() }
}
function Invoke-LocalPublisher([byte[]]$Password) {
    if (!$Recipe -or $Review -cnotmatch '^[a-f0-9]{64}$' -or !$OutputDirectory) {
        throw 'Supply -Recipe, -Review and a new -OutputDirectory.'
    }
    $info=[Diagnostics.ProcessStartInfo]::new((Get-Command node.exe -CommandType Application|Select-Object -First 1).Source)
    $info.UseShellExecute=$false
    $info.RedirectStandardInput=$true
    $info.WorkingDirectory=(Get-Location).ProviderPath
    foreach ($arg in @((Join-Path $PSScriptRoot 'build-compatibility-update.mjs'),$Recipe,$Review,$pem,$OutputDirectory)) {
        $info.ArgumentList.Add($arg)
    }
    $proc=[Diagnostics.Process]::Start($info)
    try {
        $proc.StandardInput.BaseStream.Write($Password,0,$Password.Length)
        $proc.StandardInput.Close()
        $proc.WaitForExit()
        if ($proc.ExitCode) { throw 'The offline publisher rejected this batch.' }
    } finally { $proc.Dispose() }
}

$signer=[ECDsa]::Create([ECCurve+NamedCurves]::nistP256)
$password=$null
try {
    if ($Action -eq 'Restore') {
        if ((Test-Path -LiteralPath $vault) -or ![File]::Exists($pin)) {
            throw 'Restore needs an existing public key and a clean local vault location.'
        }
        $source=(Resolve-Path -LiteralPath $RecoveryFile).ProviderPath
        $code=Read-Host '请粘贴备份时单独保存的恢复码' -AsSecureString
        try {
            $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($code)
            try { $password=[Encoding]::ASCII.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) }
            finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
            Import-Checked $signer ([File]::ReadAllText($source)) $password
            Assert-Pin $signer
        } finally { $code.Dispose();if ($password) { [Array]::Clear($password) } }
        New-LocalKey $signer
    } elseif ($Action -eq 'Initialize' -and !(Test-Path -LiteralPath $vault)) {
        if (Test-Path -LiteralPath $pin) { throw 'A project public key already exists. Restore its backup instead.' }
        New-LocalKey $signer
    }
    if (![File]::Exists($unlock) -or ![File]::Exists($pem)) {
        throw 'Local signing material is missing or incomplete. No replacement key was generated.'
    }
    try {
        $password=[ProtectedData]::Unprotect([File]::ReadAllBytes($unlock),$entropy,[DataProtectionScope]::CurrentUser)
    } catch { throw 'Cannot unlock under this Windows account. Use the original account or restore the backup.' }
    Import-Checked $signer ([File]::ReadAllText($pem)) $password
    if ($Action -eq 'Initialize' -and !(Test-Path -LiteralPath $pin)) {
        Write-NewBytes $pin ([Encoding]::ASCII.GetBytes((Get-PublicPem $signer)))
    }
    Assert-Pin $signer
    if ($Action -eq 'Backup') { Save-PortableBackup $password }
    if ($Action -eq 'Sign') { Invoke-LocalPublisher $password }
    [pscustomobject]@{PublicKeySHA256=(Get-FileHash -LiteralPath $pin).Hash;Verified=$true}
} finally {
    if ($password) { [Array]::Clear($password) }
    $signer.Dispose()
}
