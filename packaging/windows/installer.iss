; Inno Setup script: wraps dist/LiquidLAMMPS/ into LiquidLAMMPS-Setup-<version>.exe
; Build: iscc /DAppVersion=0.1.0 packaging\windows\installer.iss
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{8F2E3C1A-5B7D-4E9F-A6C2-1D3B5F7A9E0C}
AppName=LiquidLAMMPS
AppVersion={#AppVersion}
AppPublisher=Sai Hardhik Reddy
AppPublisherURL=https://github.com/saihardhikreddy/Lammps-AI
DefaultDirName={autopf}\LiquidLAMMPS
DefaultGroupName=LiquidLAMMPS
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\..\dist
OutputBaseFilename=LiquidLAMMPS-Setup-{#AppVersion}
SetupIconFile=liquidlammps.ico
UninstallDisplayIcon={app}\LiquidLAMMPS.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
LicenseFile=..\..\LICENSE

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\..\dist\LiquidLAMMPS\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\LiquidLAMMPS"; Filename: "{app}\LiquidLAMMPS.exe"
Name: "{group}\Uninstall LiquidLAMMPS"; Filename: "{uninstallexe}"
Name: "{autodesktop}\LiquidLAMMPS"; Filename: "{app}\LiquidLAMMPS.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\LiquidLAMMPS.exe"; Description: "{cm:LaunchProgram,LiquidLAMMPS}"; Flags: nowait postinstall skipifsilent
