; Portable distribution shell. GPT-6-Astra / Osis.ScrollborneDawn, 2026-09-22.
; PayloadFiles and PayloadChecks are generated from the verified signed manifest.
#ifndef InstallerSuffix
  #define InstallerSuffix ""
#endif
[Setup]
AppId=Cloudig.Portable.Windows
AppName=Cloudig
AppVersion={#ProductVersion}
AppVerName=Cloudig {#ProductVersion} DawnGlow
AppPublisher=ChenXing.CyberVenus
AppPublisherURL=https://github.com/ChenXing-CyberVenus/Cloudig
VersionInfoVersion={#ProductVersion}.0
DefaultDirName={%USERPROFILE}\Cloudig
DisableDirPage=no
DisableProgramGroupPage=yes
UsePreviousAppDir=no
UsePreviousTasks=no
UsePreviousLanguage=no
PrivilegesRequired=lowest
Uninstallable=no
CreateUninstallRegKey=no
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern dynamic
SetupIconFile={#ProjectRoot}\src\desktop\Cloudig.Desktop\Assets\Cloudig-Taskbar.ico
LicenseFile={#PayloadRoot}\LICENSE
Compression=lzma2/normal
SolidCompression=yes
DiskSpanning=no
CloseApplications=no
RestartApplications=no
AlwaysRestart=no
#ifdef UpdateOnly
OutputBaseFilename=Cloudig-{#ProductVersion}-Update
#else
OutputBaseFilename=Cloudig-{#ProductVersion}-Setup{#InstallerSuffix}
#endif

[Languages]
Name: "zh"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
zh.PortableInfo=采云安装后仍是可搬迁的完整目录。请选择自己可写的位置；更新时选择原采云目录。关闭采云后，复制整个目录即可备份或搬家。无需卸载器；删除整个目录也会删除其中的用户资料，请先备份。
en.PortableInfo=Cloudig remains a portable folder. Choose a writable location, or your existing Cloudig folder to update. Close Cloudig before copying the whole folder to back up or move it. There is no uninstaller. Deleting the folder also deletes its user data; back it up first.
zh.DesktopShortcut=创建桌面快捷方式（可选）
en.DesktopShortcut=Create a desktop shortcut (optional)
zh.RuntimeMissing=采云需要 Microsoft Edge WebView2 Runtime。请先从微软官方网站安装运行时，再返回并继续。程序文件与资料库尚未改动。
en.RuntimeMissing=Cloudig requires Microsoft Edge WebView2 Runtime. Install it from Microsoft's website, then return and continue. No program or Library files have been changed.
zh.RuntimeDownload=打开微软 WebView2 下载页
en.RuntimeDownload=Open Microsoft's WebView2 download page
zh.InvalidDirectory=请选择可写的独立文件夹，不要选择磁盘根目录、含目录链接的路径或已有同名文件的位置。
en.InvalidDirectory=Choose a writable dedicated folder, not a drive root, a linked path, or a location occupied by a file.
zh.BusyFile=此程序文件正在使用或不可写。请关闭这份采云后重试：
en.BusyFile=This program file is in use or not writable. Close this copy of Cloudig and try again:
zh.NewerVersion=所选目录中的采云版本较新，不能用此安装包降级。
en.NewerVersion=This folder contains a newer Cloudig version. This installer will not downgrade it.
#ifdef UpdateOnly
zh.NeedFull=安装目录中缺少可复用的程序文件，或文件已被改动。尚未写入更新。请使用完整安装包。
en.NeedFull=Required files are missing or have changed. No update has been applied. Please use the full installer.
zh.GetFull=下载完整安装包
en.GetFull=Download full installer
zh.UpdateOnly=这是差量更新包。请关闭采云并选择原安装目录。首次安装或修复请下载完整安装包。
en.UpdateOnly=This is a delta update. Close Cloudig and select the existing installation folder. For a new installation or repair, download the full installer.
#endif
zh.SelectInstallFolder=选择采云所在文件夹
en.SelectInstallFolder=Choose the Cloudig folder

[Tasks]
Name: "desktopicon"; Description: "{cm:DesktopShortcut}"; Flags: unchecked

[Files]
#include PayloadFiles

[Icons]
Name: "{userdesktop}\Cloudig"; Filename: "{app}\Cloudig.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Code]
const
  RuntimeKey = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  RuntimeURL = 'https://developer.microsoft.com/microsoft-edge/webview2/';
  ReparsePoint = $400;

function FileAttributes(Name: String): Cardinal;
  external 'GetFileAttributesW@kernel32.dll stdcall';
function OpenExclusive(Name: String; Access, Share: Cardinal; Security: NativeInt;
  Disposition, Attributes: Cardinal; Template: NativeInt): NativeInt;
  external 'CreateFileW@kernel32.dll stdcall';
function CloseFileHandle(Handle: NativeInt): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';

var RuntimeLink: TNewButton;
#ifdef UpdateOnly
    FullLink: TNewButton;

procedure OpenFull(Sender: TObject);
var ErrorCode: Integer;
begin
  ShellExec('open', 'https://github.com/ChenXing-CyberVenus/Cloudig/releases/download/v{#ProductVersion}/Cloudig-{#ProductVersion}-Full.exe', '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode);
end;
#endif

function HasWebView2: Boolean;
var Version: String;
begin
  Result := (RegQueryStringValue(HKLM32, RuntimeKey, 'pv', Version) and
    (Version <> '') and (Version <> '0.0.0.0'));
  if not Result then
    Result := (RegQueryStringValue(HKCU, RuntimeKey, 'pv', Version) and
      (Version <> '') and (Version <> '0.0.0.0'));
end;

procedure OpenRuntime(Sender: TObject);
var ErrorCode: Integer;
begin
  ShellExec('open', RuntimeURL, '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode);
end;

procedure BrowseInstallFolder(Sender: TObject);
var Selected, Parent: String;
begin
  Selected := WizardForm.DirEdit.Text;
  { The default Cloudig folder may not exist yet. Start in its nearest existing
    parent; BrowseForFolder uses Windows IFileDialog, not Inno's eager tree. }
  while not DirExists(Selected) do begin
    Parent := ExtractFileDir(RemoveBackslashUnlessRoot(Selected));
    if (Parent = '') or (CompareText(Parent, Selected) = 0) then begin
      Selected := ExpandConstant('{%USERPROFILE}'); Break;
    end;
    Selected := Parent;
  end;
  if BrowseForFolder(CustomMessage('SelectInstallFolder'), Selected, False) then begin
    { Choosing an existing Cloudig root updates it, without Cloudig\Cloudig. }
    if (CompareText(ExtractFileName(RemoveBackslashUnlessRoot(Selected)), 'Cloudig') <> 0)
       and (not FileExists(AddBackslash(Selected) + 'Cloudig.exe')) then
      Selected := AddBackslash(Selected) + 'Cloudig';
    WizardForm.DirEdit.Text := Selected;
  end;
end;

function SafeAncestors(Name: String): Boolean;
var Parent: String; Attributes: Cardinal;
begin
  Result := False;
  repeat
    Attributes := FileAttributes(Name);
    if (Attributes <> $FFFFFFFF) and ((Attributes and ReparsePoint) <> 0) then Exit;
    Parent := ExtractFileDir(Name);
    if CompareText(Parent, Name) = 0 then Break;
    Name := Parent;
  until Name = '';
  Result := True;
end;

function CheckFile(RelativePath: String): String;
var Name: String; Handle: NativeInt;
begin
  Result := '';
  Name := ExpandConstant('{app}\') + RelativePath;
  if (not SafeAncestors(Name)) or DirExists(Name) then begin
    Result := CustomMessage('InvalidDirectory') + #13#10 + Name;
    Exit;
  end;
  if FileExists(Name) then begin
    Handle := OpenExclusive(Name, $40000000, 0, 0, 3, $80, 0);
    if Handle = -1 then Result := CustomMessage('BusyFile') + #13#10 + Name
    else CloseFileHandle(Handle);
  end;
end;

#ifdef UpdateOnly
{ Check against the target hash, including when the installed version string matches. }
function CheckReuse(RelativePath, Expected: String): String;
var Name: String;
begin
  Result := CustomMessage('NeedFull');
  Name := ExpandConstant('{app}\') + RelativePath;
  if (not SafeAncestors(Name)) or (not FileExists(Name)) then Exit;
  try
    if CompareText(GetSHA256OfFile(Name), Expected) = 0 then Result := '';
  except
    Log('Cannot verify local program file: ' + RelativePath);
  end;
end;
#endif

#include PayloadChecks

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Root: String; ExistingMS, ExistingLS: Cardinal;
begin
  Result := '';
  if not HasWebView2 then begin
    Result := CustomMessage('RuntimeMissing');
    RuntimeLink.Visible := True;
    Exit;
  end;
  Root := RemoveBackslashUnlessRoot(ExpandConstant('{app}'));
  if (Length(Root) <= 3) or FileExists(Root) or (not SafeAncestors(Root)) then begin
    Result := CustomMessage('InvalidDirectory'); Exit;
  end;
  if GetVersionNumbers(Root + '\Cloudig.exe', ExistingMS, ExistingLS) then
    if (ExistingMS > {#VersionMS}) or
       ((ExistingMS = {#VersionMS}) and (ExistingLS > {#VersionLS})) then begin
      Result := CustomMessage('NewerVersion'); Exit;
    end;
  Result := CheckPayloadFiles;
#ifdef UpdateOnly
  if Result <> '' then Exit;
  if not FileExists(Root + '\Cloudig.exe') then Result := CustomMessage('NeedFull')
  else Result := CheckReusedFiles;
  if Result <> '' then begin
    Log(Result);
    { A silent, already installed client must never silently fetch a second, large file. }
    if WizardSilent then begin
      if SuppressibleMsgBox(Result + #13#10 + CustomMessage('GetFull') + '?', mbConfirmation, MB_YESNO, IDNO) = IDYES then
        OpenFull(nil);
    end;
  end;
#endif
end;

procedure InitializeWizard;
var PortablePage: TOutputMsgWizardPage;
begin
  WizardForm.DirBrowseButton.OnClick := @BrowseInstallFolder;
#ifdef UpdateOnly
  PortablePage := CreateOutputMsgPage(wpLicense, 'Cloudig', 'DawnGlow', CustomMessage('UpdateOnly'));
  FullLink := TNewButton.Create(WizardForm);
  FullLink.Parent := PortablePage.Surface;
  FullLink.Top := ScaleY(120);
  FullLink.Width := ScaleX(230);
  FullLink.Caption := CustomMessage('GetFull');
  FullLink.OnClick := @OpenFull;
#else
  PortablePage := CreateOutputMsgPage(wpLicense, 'Cloudig', 'DawnGlow', CustomMessage('PortableInfo'));
#endif
  RuntimeLink := TNewButton.Create(WizardForm);
  RuntimeLink.Parent := WizardForm.PreparingPage;
  RuntimeLink.Caption := CustomMessage('RuntimeDownload');
  RuntimeLink.Left := 0;
  RuntimeLink.Top := WizardForm.PreparingPage.Height - ScaleY(40);
  RuntimeLink.Width := ScaleX(280);
  RuntimeLink.Height := ScaleY(28);
  RuntimeLink.Visible := False;
  RuntimeLink.OnClick := @OpenRuntime;
end;
