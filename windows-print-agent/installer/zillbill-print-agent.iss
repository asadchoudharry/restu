; Zill Bill Windows Print Agent — Inno Setup Installer Script
; Publisher: Rektrs (Private) Limited
;
; IMPORTANT CODE-SIGNING NOTICE:
; Windows 11 Smart App Control blocks unsigned installers and unsigned .exe binaries.
; Before distributing to customer PCs, sign both the compiled agent binary and this
; installer with a valid Authenticode OV/EV certificate issued to Rektrs (Private) Limited
; (or via Microsoft Azure Trusted Signing) with an RFC 3161 timestamp server.

#define MyAppName "Zill Bill Print Agent"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "Rektrs (Private) Limited"
#define MyAppURL "https://zillbill.com"
#define MyAppExeName "zillbill-print-agent.exe"

[Setup]
AppId={{8F9E3A64-4B1B-4F3C-9E88-7C5D2A9B1E42}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\ZillBillPrintAgent
DefaultGroupName={#MyAppName}
PrivilegesRequired=lowest
OutputBaseFilename=ZillBillPrintAgent-Setup-{#MyAppVersion}
Compression=lzma
SolidCompression=yes
WizardStyle=modern
; Uncomment when signing in CI/CD with a real Authenticode certificate:
; SignTool=signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /n "Rektrs (Private) Limited" $f
; SignedUninstaller=yes

[Files]
Source: "..\dist\*"; DestDir: "{app}\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion

[Registry]
; Auto-start Zill Bill Print Agent on Windows user sign-in
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "ZillBillPrintAgent"; ValueData: """{app}\{#MyAppExeName}"""; Flags: uninsdeletevalue

[Run]
; Add Windows Defender Firewall rule ONLY for the Private network profile (same router Wi-Fi).
; Public and Domain profiles remain blocked. Requires elevation if run by admin; documented in README.
Filename: "netsh.exe"; Parameters: "advfirewall firewall add rule name=""Zill Bill Print Agent (Private LAN KOT Intake)"" dir=in action=allow protocol=TCP localport=18181 profile=private"; Flags: runhidden; StatusMsg: "Configuring Private LAN Firewall rule (port 18181)..."

[UninstallRun]
Filename: "netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Zill Bill Print Agent (Private LAN KOT Intake)"""; Flags: runhidden
