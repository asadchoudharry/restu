; ZillBill Print Agent — Inno Setup Installer Script (v1.4.2)
; Publisher: Rektrs (Private) Limited
;
; Build: stage the packaged desktop exe first, then compile, e.g.
;   iscc /DMyExeSource=..\..\package-v142\zillbill-print-agent.exe zillbill-print-agent.iss
; The exe is the self-contained desktop application (full window + tray
; helper). This script deliberately does NOT ship dist\*.js: without the
; exe there is no app, and a silent broken install is worse than a
; compile-time error when the exe is missing.
;
; Install order (owner rule): cleanup-first. Every old version (tasks,
; watchdog/tray helpers, shortcuts, auto-start entries, firewall rules,
; install folders) is removed before the new version is installed.
; Enrollment and local orders live in %LOCALAPPDATA%\ZillBillPrintAgent,
; which cleanup never deletes; they are also backed up before cleanup
; and restored afterwards if anything is missing.
;
; Auto-start has exactly ONE path: the "ZillBill Print Agent" scheduled
; task at sign-in. No HKCU Run entry is created (two auto-start paths
; fighting each other caused the screen-blinking loop); any old Run
; entry is removed.
;
; CODE SIGNING: Windows 11 Smart App Control blocks unsigned installers
; and unsigned .exe binaries. Sign both the exe and this installer with
; an Authenticode OV/EV certificate issued to Rektrs (Private) Limited
; (or Microsoft Azure Trusted Signing) with an RFC 3161 timestamp
; before distributing to customer PCs. Never ask a customer to turn
; Smart App Control off.

#define MyAppName "ZillBill Print Agent"
#define MyAppVersion "1.4.2"
#define MyAppPublisher "Rektrs (Private) Limited"
#define MyAppURL "https://zillbill.com"
#define MyAppExeName "zillbill-print-agent.exe"
#ifndef MyExeSource
  #define MyExeSource "..\..\package-v142\zillbill-print-agent.exe"
#endif

[Setup]
AppId={{8F9E3A64-4B1B-4F3C-9E88-7C5D2A9B1E42}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={autopf}\ZillBillPrintAgent
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=ZillBillPrintAgent-Setup-{#MyAppVersion}
Compression=lzma
SolidCompression=yes
WizardStyle=modern
SetupIconFile=assets\zillbill.ico
UninstallDisplayIcon={app}\zillbill.ico
UninstallDisplayName={#MyAppName}
CloseApplications=yes
RestartApplications=no
; Uncomment when signing in CI/CD with a real Authenticode certificate:
; SignTool=signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /n "Rektrs (Private) Limited" $f
; SignedUninstaller=yes

[Messages]
WelcomeLabel2=This will install [name/ver] on your computer.%n%nAny older version is removed first. Your enrollment, printer settings and local orders are kept.%n%nIt is recommended that you close all other applications before continuing.

[Files]
Source: "{#MyExeSource}"; DestDir: "{app}"; DestName: "{#MyAppExeName}"; Flags: ignoreversion
Source: "Tray-ZillBill-Print-Agent.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "Cleanup-Old-ZillBill-Agent.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "assets\zillbill.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "assets\zillbill-green.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "assets\zillbill-amber.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "assets\zillbill-red.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion
; Cleanup runs BEFORE install (PrepareToInstall), so it is also
; extracted to {tmp} and never depends on the old install folder.
Source: "Cleanup-Old-ZillBill-Agent.ps1"; DestDir: "{tmp}"; Flags: dontcopy

[Icons]
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\zillbill.ico"; Comment: "Open ZillBill Print Agent"
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\zillbill.ico"; Comment: "Open ZillBill Print Agent"
Name: "{autodesktop}\ZillBill Local POS"; Filename: "http://127.0.0.1:18181/app"; IconFilename: "{app}\zillbill.ico"; Comment: "Local waiter and cashier orders on this computer"
Name: "{group}\ZillBill Local POS"; Filename: "http://127.0.0.1:18181/app"; IconFilename: "{app}\zillbill.ico"; Comment: "Local waiter and cashier orders on this computer"

[Registry]
; Remove the old auto-start Run entry; the scheduled task is the only
; auto-start path now. (deletevalue runs at install time.)
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "ZillBillPrintAgent"; Flags: deletevalue uninsdeletevalue

[Run]
; Firewall: LAN intake only on the Private network profile (same
; router Wi-Fi). Public and Domain profiles stay blocked. The old
; rules were already removed by cleanup-first.
Filename: "netsh.exe"; Parameters: "advfirewall firewall add rule name=""ZillBill Print Agent LAN Intake (Private)"" dir=in action=allow protocol=TCP localport=18181 profile=private program=""{app}\{#MyAppExeName}"""; Flags: runhidden waituntilterminated; StatusMsg: "Allowing local Wi-Fi orders on the Private network..."
Filename: "{app}\{#MyAppExeName}"; Description: "Open ZillBill Print Agent"; Flags: nowait postinstall skipifsilent unchecked

[UninstallRun]
; Stop auto-start and the firewall rule. Enrollment and local orders
; in %LOCALAPPDATA%\ZillBillPrintAgent are deliberately KEPT so a
; reinstall stays enrolled; delete that folder manually only if the
; restaurant wants a completely fresh start.
Filename: "schtasks.exe"; Parameters: "/Delete /TN ""ZillBill Print Agent"" /F"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveAutoStartTask"
Filename: "netsh.exe"; Parameters: "advfirewall firewall delete rule name=""ZillBill Print Agent LAN Intake (Private)"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveFirewallRule"
Filename: "taskkill.exe"; Parameters: "/IM {#MyAppExeName} /F"; Flags: runhidden waituntilterminated; RunOnceId: "StopAgentProcess"

[Code]
var
  BackupDir: string;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  CleanupScript: string;
begin
  Result := '';
  BackupDir := ExpandConstant('{tmp}\ZillBillEnrollmentBackup');
  ExtractTemporaryFile('Cleanup-Old-ZillBill-Agent.ps1');
  CleanupScript := ExpandConstant('{tmp}\Cleanup-Old-ZillBill-Agent.ps1');
  { Cleanup-first: back up enrollment + local orders, then remove
    every old version. If the backup itself fails the script stops
    with an error and the install aborts before anything is deleted. }
  if not Exec('powershell.exe',
      '-NoProfile -ExecutionPolicy Bypass -Command ". ''' + CleanupScript +
      '''; Remove-AllOldZillBillAgent -BackupDir ''' + BackupDir + '''"',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
  begin
    Result := 'Old versions could not be removed safely, so nothing was changed. ' +
      'Restart the computer and run this installer again. If it keeps happening, ' +
      'send a photo of this message to support.';
  end;
end;

procedure RestoreEnrollmentBackup;
var
  ResultCode: Integer;
  DataDir: string;
  Cmd: string;
begin
  DataDir := ExpandConstant('{localappdata}\ZillBillPrintAgent');
  if not DirExists(BackupDir) then
    Exit;
  { Restore only what is missing: the live data folder is never
    overwritten, so a healthy enrollment stays exactly as it was. }
  Cmd := 'New-Item -ItemType Directory -Force -Path ''' + DataDir + ''' | Out-Null; ' +
    'foreach ($n in @(''agent-config.json'',''gui-token.txt'',''edge-hub.db'',''edge-hub.db-wal'',''edge-hub.db-shm'')) { ' +
    '$src = Join-Path ''' + BackupDir + ''' $n; $dst = Join-Path ''' + DataDir + ''' $n; ' +
    'if ((Test-Path $src) -and -not (Test-Path $dst)) { Copy-Item $src $dst -Force } }; ' +
    'foreach ($f in @(''queue'',''edge-backups'')) { ' +
    '$src = Join-Path ''' + BackupDir + ''' $f; $dst = Join-Path ''' + DataDir + ''' $f; ' +
    'if ((Test-Path $src) -and -not (Test-Path $dst)) { Copy-Item $src $dst -Recurse -Force } }';
  Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass -Command "' + Cmd + '"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

procedure RegisterAutoStartAndStart;
var
  ResultCode: Integer;
  ExePath: string;
begin
  ExePath := ExpandConstant('{app}\{#MyAppExeName}');
  { One auto-start path: scheduled task at sign-in, limited rights so
    the app window and Windows Settings buttons work for the cashier. }
  Exec('schtasks.exe',
    '/Create /TN "ZillBill Print Agent" /SC ONLOGON /RL LIMITED /TR "\"' +
    ExePath + '\" --service" /F',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  { Start now (also on silent update installs) without opening a
    window; the owner opens the full window from the desktop or tray. }
  Exec('schtasks.exe', '/Run /TN "ZillBill Print Agent"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
  begin
    RestoreEnrollmentBackup;
    RegisterAutoStartAndStart;
  end;
end;
