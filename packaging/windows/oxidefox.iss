; OxideFox installer for Windows (Inno Setup 6), built by the release
; workflow from the standalone package and published as
; OxideFox-<tag>-windows-x64-setup.exe beside the zip of the same name.
;
;   iscc /DAppVersion=0.13.0-preview.1 /DNumericVersion=0.13.0.1 ^
;        /DTag=v0.13.0-preview.1 ^
;        /DSourceDir=dist\OxideFox-v0.13.0-preview.1-windows-x64 ^
;        /DOutputDir=dist packaging\windows\oxidefox.iss
;
; A per-user install, no administrator rights (the folder `oxidefox
; install` uses: %LOCALAPPDATA%\Programs\OxideFox), a Start-menu shortcut,
; an optional desktop one, and an entry in Installed apps. Profiles and
; settings live in %LOCALAPPDATA%\OxideFox, outside the program folder:
; uninstalling keeps them, as upgrading does. Silent install for scripts:
; `OxideFox-...-setup.exe /VERYSILENT /SUPPRESSMSGBOXES /CURRENTUSER`.
; Not signed yet: SmartScreen may warn on first start (docs/SIGNING.md).

#ifndef AppVersion
  #define AppVersion "0.0.0-dev"
#endif
#ifndef Tag
  #define Tag "v" + AppVersion
#endif
#ifndef NumericVersion
  #define NumericVersion "0.0.0.0"
#endif
#ifndef SourceDir
  #error Pass /DSourceDir=<the standalone package folder>
#endif
#ifndef OutputDir
  #define OutputDir "."
#endif

[Setup]
AppId={{C8457945-B8BB-4880-89D0-4851A822A969}
AppName=OxideFox
AppVersion={#AppVersion}
AppVerName=OxideFox {#AppVersion}
AppPublisher=Pineapple Dev's
AppPublisherURL=https://github.com/Pineapple-Dev-s/oxidefox
AppSupportURL=https://github.com/Pineapple-Dev-s/oxidefox/issues
AppUpdatesURL=https://github.com/Pineapple-Dev-s/oxidefox/releases
VersionInfoVersion={#NumericVersion}
VersionInfoProductName=OxideFox
VersionInfoDescription=OxideFox installer
; Per user by default ({autopf} is then %LOCALAPPDATA%\Programs); the
; dialog offers an install for everyone, which asks for administrator rights.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
DefaultDirName={autopf}\OxideFox
DisableProgramGroupPage=yes
DisableReadyPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SetupIconFile=..\..\engine\branding\oxidefox.ico
UninstallDisplayIcon={app}\OxideFox.exe
UninstallDisplayName=OxideFox
WizardStyle=modern
; The engine is most of the size: LZMA2 at its maximum setting, on every
; core, keeps the download small while the build stays short (the release
; workflow's jobs stay under two minutes; CI prints the size and the time).
Compression=lzma2/max
SolidCompression=yes
LZMANumBlockThreads=4
OutputDir={#OutputDir}
OutputBaseFilename=OxideFox-{#Tag}-windows-x64-setup
; A running OxideFox holds its files open.
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\OxideFox"; Filename: "{app}\OxideFox.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\OxideFox"; Filename: "{app}\OxideFox.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\OxideFox.exe"; Description: "{cm:LaunchProgram,OxideFox}"; Flags: nowait postinstall skipifsilent
