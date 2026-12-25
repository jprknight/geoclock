#ifndef Target
  #define Target "x64"
#endif

[Setup]
AppId=GeoClock
AppName=GeoClock
AppVersion=0.1.0
DefaultDirName={localappdata}\Programs\GeoClock
DefaultGroupName=GeoClock
PrivilegesRequired=lowest
ArchitecturesAllowed={#Target}
OutputDir=..\build\installers
OutputBaseFilename=GeoClock-windows-{#Target}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
UninstallDisplayIcon={app}\geoclock.exe

[Files]
Source: "..\build\geoclock.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\build\THIRD-PARTY-NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\GeoClock"; Filename: "{app}\geoclock.exe"
Name: "{group}\Quit GeoClock"; Filename: "{app}\geoclock.exe"; Parameters: "quit"

[Run]
Filename: "{app}\geoclock.exe"; Description: "Open GeoClock"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\geoclock.exe"; Parameters: "quit"; Flags: runhidden; RunOnceId: "QuitGeoClock"
