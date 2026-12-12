; Per-user installer: no administrator prompt, and the folder stays writable for in-app updates.
#ifndef AppVersion
  #error Pass /DAppVersion=X.Y.Z
#endif
#ifndef SourceExe
  #define SourceExe "..\target\release\cyrus.exe"
#endif

[Setup]
AppId={{6F1B7C0A-3E54-4C3B-9A7D-5C1E2B8D4A10}
AppName=Cyrus
AppVersion={#AppVersion}
AppPublisher=Cyrus
DefaultDirName={localappdata}\Programs\Cyrus
DefaultGroupName=Cyrus
UninstallDisplayIcon={app}\cyrus.ico
UninstallDisplayName=Cyrus
SetupIconFile=..\desktop\cyrus.ico
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
CloseApplications=force
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
OutputDir=..\dist
OutputBaseFilename=Cyrus-{#AppVersion}-Setup

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: checkedonce

[Files]
Source: "{#SourceExe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\desktop\cyrus.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Cyrus"; Filename: "{app}\cyrus.exe"; IconFilename: "{app}\cyrus.ico"
Name: "{autodesktop}\Cyrus"; Filename: "{app}\cyrus.exe"; IconFilename: "{app}\cyrus.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\cyrus.exe"; Description: "Open Cyrus"; Flags: nowait postinstall skipifsilent

[Code]
// Cyrus draws its window with the Edge WebView2 Runtime, which Windows 11 and current Windows 10 already include.
function WebView2Installed: Boolean;
var Version: String;
begin
  Result :=
    RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) or
    RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version);
  Result := Result and (Version <> '') and (Version <> '0.0.0.0');
end;

procedure CurPageChanged(CurPageID: Integer);
var Code: Integer;
begin
  if (CurPageID = wpFinished) and not WebView2Installed then
    if MsgBox('Cyrus needs the Microsoft Edge WebView2 Runtime, which was not found on this computer. Open the download page now?', mbConfirmation, MB_YESNO) = IDYES then
      ShellExec('open', 'https://developer.microsoft.com/microsoft-edge/webview2/#download', '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;
