# Run on Windows. Deliberately compile a separate type against a unique
# disposable target. Never read, write or even query the release credential.
param([switch]$WithCli,[switch]$WithForm)
$ErrorActionPreference='Stop'
$dir=Join-Path $PSScriptRoot '../../../scripts/evsign'
$code=[IO.File]::ReadAllText((Join-Path $dir 'Vault.cs'))
$id='Cloudig.Test/EvSign/' + [Guid]::NewGuid().ToString('N')
$testCode=$code.Replace('Cloudig.Release/EvSign/v1',$id)
if ($testCode -eq $code -or $testCode.Contains('Cloudig.Release/EvSign/')) {throw 'Credential test target not isolated'}
$aux=@'
namespace Cloudig.Release {
    public static class VaultCheck {
        public static bool Match(System.Guid expected, string expectedPassword) {
            char[] data = Vault.ReadForSigning();
            try {
                return new string(data,0,36)==expected.ToString() &&
                       new string(data,37,data.Length-37)==expectedPassword;
            } finally {System.Array.Clear(data,0,data.Length);}
        }
    }
}
'@
if ($WithCli) {
    $runner=[IO.File]::ReadAllText((Join-Path $dir 'Cli.cs'))
    $testCode=$runner.Substring(0,$runner.IndexOf('namespace Cloudig.Release')) -replace 'using System;\s*',''
    $testCode+=$code.Replace('Cloudig.Release/EvSign/v1',$id)
    $testCode+=$runner.Substring($runner.IndexOf('namespace Cloudig.Release'))
    $aux+=@'
namespace Cloudig.Release {
    public static class ArgumentCheck {
        public static void Check(System.Guid expected, string password) {
            var data=Vault.ReadForSigning();
            try {
                var path=@"G:\签名 文件\Cloudig.exe";
                var p=Cli.Build("not-launched.exe", new[]{path}, data);
                if (p.UseShellExecute || !p.RedirectStandardError || !p.RedirectStandardOutput ||
                    p.ArgumentList.Count!=(password.Length==0?8:9) ||
                    p.ArgumentList[0]!="sign" || p.ArgumentList[1]!=path ||
                    p.ArgumentList[7]!=expected.ToString() ||
                    (password.Length!=0 && p.ArgumentList[8]!="--password="+password))
                    throw new System.Exception("Argument assertion");
            } finally {System.Array.Clear(data,0,data.Length);}
        }
    }
}
'@
}
if ($testCode.Contains('Cloudig.Release/EvSign/') -or !$testCode.Contains($id)){throw 'Unsafe vault test'}
Add-Type -TypeDefinition ($testCode+"$([Environment]::NewLine)"+$aux)
if([Cloudig.Release.Vault]::Exists()){throw 'Test target in use'}
function Write-SyntheticKey([string]$Value,[string]$Extra) {
    $key=[Security.SecureString]::new();$pass=[Security.SecureString]::new()
    try {
        foreach($char in $Value.ToCharArray()){$key.AppendChar($char)}
        foreach($char in $Extra.ToCharArray()){$pass.AppendChar($char)}
        [Cloudig.Release.Vault]::Store($key,$pass)
    }finally{$key.Dispose();$pass.Dispose()}
}
try {
    foreach($extra in @('-dummy! "quotes" 中文 \','')){
        $guid=[Guid]::NewGuid()
        Write-SyntheticKey $guid.ToString() $extra
        if (![Cloudig.Release.Vault]::Exists() -or ![Cloudig.Release.VaultCheck]::Match($guid,$extra)){throw 'Roundtrip failed'}
        if ($WithCli) { [Cloudig.Release.ArgumentCheck]::Check($guid,$extra) }
    }
    foreach($invalid in @('not a uuid',[Guid]::Empty.ToString(),('X'*36))){
        try {Write-SyntheticKey $invalid '';throw 'Accepted invalid value'}
        catch {if($_.Exception.GetBaseException().Message -ne 'CLOUDIG_EV_KEY_FORMAT'){throw}}
    }
    if(![Cloudig.Release.VaultCheck]::Match($guid,'')){throw 'Invalid input damaged existing data'}
}finally{[Cloudig.Release.Vault]::Forget()}
if([Cloudig.Release.Vault]::Exists()){throw 'Unexpected credential remains'}
if ($WithForm) {
    # Use this process's isolated Vault type, exercise real WPF bindings offscreen.
    $body=[IO.File]::ReadAllText((Join-Path $dir 'Setup.ps1'))
    $body=$body.Replace('if (!$Preview) { Add-Type -Path (Join-Path $PSScriptRoot ''Vault.cs'') }','')
    $body=$body.Replace('$PSScriptRoot', '$dir').Replace('[void]$window.ShowDialog()', 'Test-LocalForm')
    $body=$body.Replace('if ($Preview){throw}', 'throw')
    if($body.Contains('ShowDialog') -or $body.Contains('Vault.cs') -or !$body.Contains('Test-LocalForm')){throw 'Isolation failed'}
    function Test-LocalForm {
        $press=[Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent)
        $keyBox.Password='malformed'
        $save.RaiseEvent($press)
        if([Cloudig.Release.Vault]::Exists()){throw 'Malformed key persisted'}
        $testKey=[Guid]::NewGuid()
        $keyBox.Password=$testKey.ToString()
        $passBox.Password='test value'
        $save.RaiseEvent($press)
        if(![Cloudig.Release.VaultCheck]::Match($testKey,'test value') -or
            $keyBox.SecurePassword.Length -or $passBox.SecurePassword.Length -or
            $forget.Visibility -ne 'Visible'){throw 'Save or input clearing failed'}
        $window.Close()
    }
    try {& ([scriptblock]::Create($body))}finally{[Cloudig.Release.Vault]::Forget()}
    if([Cloudig.Release.Vault]::Exists()){throw 'WPF credential remains'}
    'PASS offscreen WPF invalid input / save / mask clear / state refresh'
}
"PASS disposable credential create, replace, read, reject malformed, remove; CLI arguments=$WithCli; no network"
