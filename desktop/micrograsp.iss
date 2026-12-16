; Inno Setup script for the Windows installer; desktop\build-windows.ps1 passes AppVersion,
; AppDir (the PyInstaller folder) and the output folder.
; Installs for the current user (no admin): the app, a Start menu entry and an uninstaller.

[Setup]
AppId={{6F3C2A1E-8B4D-4E7A-9C5F-2D1B0A9E8F37}
AppName=microGRASP
AppVersion={#AppVersion}
AppPublisher=microGRASP
AppPublisherURL=https://github.com/nhgowtham/microGRASP
DefaultDirName={autopf}\microGRASP
DefaultGroupName=microGRASP
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
LicenseFile={#AppDir}\LICENSE
OutputBaseFilename=microGRASP-{#AppVersion}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
UninstallDisplayIcon={app}\microGRASP.exe

[Files]
Source: "{#AppDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\microGRASP"; Filename: "{app}\microGRASP.exe"
Name: "{autodesktop}\microGRASP"; Filename: "{app}\microGRASP.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Run]
Filename: "{app}\microGRASP.exe"; Description: "{cm:LaunchProgram,microGRASP}"; Flags: nowait postinstall skipifsilent
