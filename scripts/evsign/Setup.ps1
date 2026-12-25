# Developer-only local configuration. Windows PowerShell 5.1, STA.
[CmdletBinding()]
param([switch]$Preview)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
try {
    if (!$Preview) { Add-Type -Path (Join-Path $PSScriptRoot 'Vault.cs') }
    $xaml = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'Setup.xaml'))
    $window = [Windows.Markup.XamlReader]::Parse($xaml)
    $ico = [Uri](Join-Path $root 'src\desktop\Cloudig.Desktop\Assets\Cloudig-Taskbar.ico')
    $icoSet = [Windows.Media.Imaging.BitmapDecoder]::Create($ico,'PreservePixelFormat','OnLoad')
    $icon = $icoSet.Frames | Where-Object PixelWidth -ge 64 | Sort-Object PixelWidth | Select-Object -First 1
    $window.Icon = $icon
    $window.FindName('Logo').Source = $icon
    $keyBox=$window.FindName('KeyBox')
    $passBox=$window.FindName('PassBox')
    $status=$window.FindName('Status')
    $feedback=$window.FindName('Feedback')
    $save=$window.FindName('Save')
    $forget=$window.FindName('Forget')
    function Show-ConfigState([bool]$configured) {
        $status.Text=if ($configured) {'本机已配置'} else {'尚未配置'}
        $save.Content=if ($configured) {'更新本机凭据'} else {'保存到本机'}
        $forget.Visibility=if ($configured) {'Visible'} else {'Collapsed'}
    }
    if ($Preview) {
        # Render a blank, non-interactive copy. Never connect to the credential store.
        Show-ConfigState $false
        $surface=$window.Content
        $surface.Measure([Windows.Size]::new(562,1200))
        $h=[Math]::Ceiling($surface.DesiredSize.Height)
        $surface.Arrange([Windows.Rect]::new(0,0,562,$h))
        $surface.UpdateLayout()
        $bitmap=[Windows.Media.Imaging.RenderTargetBitmap]::new(562,$h,96,96,[Windows.Media.PixelFormats]::Pbgra32)
        $bitmap.Render($surface)
        $png=[Windows.Media.Imaging.PngBitmapEncoder]::new()
        $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
        $buffer=[IO.MemoryStream]::new()
        $png.Save($buffer)
        [Convert]::ToBase64String($buffer.ToArray())
        return
    }
    Show-ConfigState ([Cloudig.Release.Vault]::Exists())
    $window.Add_ContentRendered({$keyBox.Focus() | Out-Null})
    $window.Add_Closed({$keyBox.Clear();$passBox.Clear()})
    $window.FindName('CloseButton').Add_Click({$window.Close()})
    $forget.Add_Click({
        if ([Windows.MessageBox]::Show($window,'移除本机保存的采云签名凭据？不会修改 EvSign 账户。','采云 · 移除凭据','YesNo','Question','No') -ne 'Yes'){return}
        try {
            [Cloudig.Release.Vault]::Forget()
            $keyBox.Clear();$passBox.Clear()
            Show-ConfigState $false
            $feedback.Text='已移除。下次签名前需重新配置。'
        }catch{$feedback.Text='未能移除，请检查 Windows 凭据管理器。'}
    })
    $save.Add_Click({
        $feedback.Foreground='#A1382A'
        $key=$keyBox.SecurePassword
        $pass=$passBox.SecurePassword
        try {
            if ($key.Length -ne 36) {$feedback.Text='请填入完整的 UUID，共 36 个字符，含 4 个短横线。';return}
            if ([Cloudig.Release.Vault]::Exists() -and
                [Windows.MessageBox]::Show($window,'覆盖本机原凭据？签名密码留空会清除原密码。','采云 · 更新凭据','YesNo','Question','No') -ne 'Yes'){return}
            [Cloudig.Release.Vault]::Store($key,$pass)
            $keyBox.Clear();$passBox.Clear()
            if (![Cloudig.Release.Vault]::Exists()){throw 'SAVE'}
            Show-ConfigState $true
            $feedback.Foreground='#236453'
            $feedback.Text='已保存，可以关闭。尚未联网或验证账户。'
        }catch{
            $feedback.Text=switch -Regex ($_.Exception.GetBaseException().Message){
                'KEY_FORMAT' {'密钥格式不正确，请检查短横线和首尾空格。';break}
                'PASSWORD_FORMAT' {'签名密码格式不正确，请检查长度和换行。';break}
                default {'保存失败，请检查 Windows 凭据管理器。'}
            }
        }finally{$key.Dispose();$pass.Dispose()}
    })
    [void]$window.ShowDialog()
}catch{
    if ($Preview){throw}
    [void][Windows.MessageBox]::Show('无法打开本机设置。请确认工程文件完整，并检查 Windows 凭据管理器。','采云 · 签名配置','OK','Error')
    exit 1
}
