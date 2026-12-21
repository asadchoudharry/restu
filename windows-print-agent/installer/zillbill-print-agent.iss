; ZillBill Print Agent — Inno Setup Installer Script
; Publisher: Rektrs (Private) Limited
;
; The release version and the default packaged-exe path are derived
; from ..\package.json at compile time (single source of truth), so
; the installer can never silently ship a previous version's exe.
; Build: stage the packaged desktop exe for the package.json version
; first, then compile. An explicit exe path may still be passed, e.g.
;   iscc /DMyExeSource=..\..\package-v<version-digits>\zillbill-print-agent.exe zillbill-print-agent.iss
; and the staged exe file version is checked against package.json.
; The exe is the self-contained desktop application (full window + tray
; helper). This script deliberately does NOT ship dist\*.js: without the
; exe there is no app, and a silent broken install is worse than a
; compile-time error when the exe is missing.
;
; Install order (owner rule): cleanup-first. Every old version (tasks,
; watchdog/tray helpers, shortcuts, auto-start entries, firewall rules,
; install folders) is removed before the new version is installed.
; Cleanup stops the old agent gracefully BEFORE backing up, verifies
; the backup by hash, and aborts the install if the backup fails.
; Enrollment and local orders live in the CASHIER's
; %LOCALAPPDATA%\ZillBillPrintAgent. The installer runs elevated, so
; it resolves the signed-in interactive user (console session) and
; restores data into that user's profile and registers auto-start
; for that user — never into the administrator profile that happened
; to approve the UAC prompt. Restore, firewall and scheduled-task
; failures are checked and reported; the agent is not started
; against a failed restore (that would create a fresh enrollment
; shadowing the preserved backup).
;
; Auto-start has exactly ONE path: the "ZillBill Print Agent" scheduled
; task at sign-in. No Run entry is created (two auto-start paths
; fighting each other caused the screen-blinking loop); any old Run
; entry is removed from both the installing and the cashier hive.
;
; CODE SIGNING IS REQUIRED FOR RELEASES. Windows 11 Smart App Control
; blocks unsigned installers and unsigned .exe binaries. A release
; compile must define ZBRequireSigning and provide the named sign
; tool, e.g.:
;   iscc /DZBRequireSigning /Szbsign="signtool.exe sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /n $qRektrs (Private) Limited$q $f" zillbill-print-agent.iss
; with an Authenticode OV/EV certificate issued to Rektrs (Private)
; Limited (or Microsoft Azure Trusted Signing). The staged exe must
; be signed by the packaging step before compiling. A local dev build
; may explicitly define ZBAllowUnsignedDevBuild instead; without one
; of the two defines compilation fails, so an unsigned installer can
; never be produced by accident. Never ask a customer to turn Smart
; App Control off.

#define MyAppName "ZillBill Print Agent"
#define MyAppPublisher "Rektrs (Private) Limited"
#define MyAppURL "https://zillbill.com"
#define MyAppExeName "zillbill-print-agent.exe"

; Read the version from ..\package.json. The version key sits near
; the top of the file; scan the first lines for it and fail the
; compile loudly instead of guessing a version.
#define PkgFile
#expr PkgFile = FileOpen(AddBackslash(SourcePath) + "..\package.json")
#if PkgFile == 0
  #error "package.json not found next to the installer folder; cannot derive the release version."
#endif
#define PkgLine1
#define PkgLine2
#define PkgLine3
#define PkgLine4
#define PkgLine5
#define PkgLine6
#expr PkgLine1 = FileRead(PkgFile)
#expr PkgLine2 = FileRead(PkgFile)
#expr PkgLine3 = FileRead(PkgFile)
#expr PkgLine4 = FileRead(PkgFile)
#expr PkgLine5 = FileRead(PkgFile)
#expr PkgLine6 = FileRead(PkgFile)
#expr FileClose(PkgFile)
#define VersionLine Pos('"version"', PkgLine1) ? PkgLine1 : (Pos('"version"', PkgLine2) ? PkgLine2 : (Pos('"version"', PkgLine3) ? PkgLine3 : (Pos('"version"', PkgLine4) ? PkgLine4 : (Pos('"version"', PkgLine5) ? PkgLine5 : (Pos('"version"', PkgLine6) ? PkgLine6 : "")))))
#if VersionLine == ""
  #error "No version key found in package.json; cannot derive the release version."
#endif
#define MyAppVersion Trim(StringChange(StringChange(Copy(VersionLine, Pos(":", VersionLine) + 1, Len(VersionLine)), '"', ""), ",", ""))
#if MyAppVersion == ""
  #error "Empty version in package.json; cannot derive the release version."
#endif
#ifndef MyExeSource
  #define MyExeSource "..\..\package-v" + StringChange(MyAppVersion, ".", "") + "\zillbill-print-agent.exe"
#endif
#if !FileExists(MyExeSource)
  #error "Staged desktop exe for the package.json version was not found. Stage the current version package first; a previous version exe is never substituted."
#endif
#define StagedExeVersion GetVersionNumbersString(MyExeSource)
#if StagedExeVersion != "" && StagedExeVersion != MyAppVersion && StagedExeVersion != MyAppVersion + ".0"
  #error "Staged desktop exe version does not match package.json. Stage the current version exe; a previous version exe is never substituted."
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
#ifdef ZBRequireSigning
SignTool=zbsign
SignedUninstaller=yes
#else
#ifndef ZBAllowUnsignedDevBuild
#error "Signing is required: compile a release with /DZBRequireSigning and the zbsign sign tool, or explicitly define ZBAllowUnsignedDevBuild for a local dev build only."
#endif
#endif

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
; Cleanup runs BEFORE install (PrepareToInstall) and restore runs
; after it, so the script is also extracted to {tmp} and never
; depends on the old install folder.
Source: "Cleanup-Old-ZillBill-Agent.ps1"; DestDir: "{tmp}"; Flags: dontcopy

[Icons]
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\zillbill.ico"; Comment: "Open ZillBill Print Agent"
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\zillbill.ico"; Comment: "Open ZillBill Print Agent"
Name: "{autodesktop}\ZillBill Local POS"; Filename: "http://127.0.0.1:18181/app"; IconFilename: "{app}\zillbill.ico"; Comment: "Local waiter and cashier orders on this computer"
Name: "{group}\ZillBill Local POS"; Filename: "http://127.0.0.1:18181/app"; IconFilename: "{app}\zillbill.ico"; Comment: "Local waiter and cashier orders on this computer"

; No [Registry] Run entry and no [Run] section: auto-start, the
; firewall rule and Run-entry removal are done in [Code] so every
; result is checked and the cashier profile (not the elevated
; administrator profile) is the one touched. The post-install launch
; checkbox is deliberately absent for the same reason: launching
; from the elevated installer would enroll the wrong profile. The
; agent is started through its scheduled task as the cashier.

[UninstallRun]
; Stop auto-start and the firewall rule. Enrollment and local orders
; in the cashier's %LOCALAPPDATA%\ZillBillPrintAgent are deliberately
; KEPT so a reinstall stays enrolled; a verified backup copy is also
; made before uninstall (see [Code]). Delete that folder manually
; only if the restaurant wants a completely fresh start. There is
; deliberately no taskkill here: the process is stopped gracefully
; in [Code], scoped to this install's exe path.
Filename: "schtasks.exe"; Parameters: "/Delete /TN ""ZillBill Print Agent"" /F"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveAutoStartTask"
Filename: "netsh.exe"; Parameters: "advfirewall firewall delete rule name=""ZillBill Print Agent LAN Intake (Private)"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveFirewallRule"

[Code]
var
  BackupDir: string;
  TargetUserName: string;       { DOMAIN\user of the console session }
  TargetSid: string;
  TargetLocalAppData: string;   { cashier profile, not the admin's }
  TargetDataDir: string;

function PsQuote(S: string): string;
begin
  { PowerShell single-quoted literal; embedded quotes are doubled.
    Paths are never concatenated into a command unescaped. }
  Result := '''' + StringChange(S, '''', '''''') + '''';
end;

function ExpandProfilePath(S: string): string;
begin
  Result := StringChange(S, '%SystemDrive%', GetEnv('SystemDrive'));
  Result := StringChange(Result, '%SystemRoot%', GetEnv('SystemRoot'));
  Result := StringChange(Result, '%USERPROFILE%', GetEnv('USERPROFILE'));
end;

procedure ResolveTargetUser;
var
  Locator, Service, Items, Item: Variant;
  ConsoleUser, DomainPart, NamePart, ProfilePath: string;
  SlashPos: Integer;
begin
  { Defaults: the installing user. Overridden below with the
    signed-in console user when that is someone else (UAC approved
    with administrator credentials on the cashier's PC). }
  TargetUserName := GetEnv('USERDOMAIN') + '\' + GetUserNameString;
  TargetSid := '';
  TargetLocalAppData := ExpandConstant('{localappdata}');
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Locator.ConnectServer('.', 'root\cimv2');
    Items := Service.ExecQuery('SELECT UserName FROM Win32_ComputerSystem');
    if Items.Count > 0 then
    begin
      Item := Items.ItemIndex(0);
      ConsoleUser := Item.UserName;
    end;
    if ConsoleUser <> '' then
    begin
      SlashPos := Pos('\', ConsoleUser);
      if SlashPos > 0 then
      begin
        DomainPart := Copy(ConsoleUser, 1, SlashPos - 1);
        NamePart := Copy(ConsoleUser, SlashPos + 1, Length(ConsoleUser));
      end
      else
      begin
        DomainPart := GetEnv('COMPUTERNAME');
        NamePart := ConsoleUser;
      end;
      Items := Service.ExecQuery(
        'SELECT SID FROM Win32_UserAccount WHERE Name=''' +
        StringChange(NamePart, '''', '\''') + ''' AND Domain=''' +
        StringChange(DomainPart, '''', '\''') + '''');
      if Items.Count > 0 then
      begin
        Item := Items.ItemIndex(0);
        TargetSid := Item.SID;
      end;
      if TargetSid <> '' then
      begin
        if RegQueryStringValue(HKLM,
            'SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\' + TargetSid,
            'ProfileImagePath', ProfilePath) then
        begin
          TargetUserName := DomainPart + '\' + NamePart;
          TargetLocalAppData := ExpandProfilePath(ProfilePath) + '\AppData\Local';
        end;
      end;
    end;
  except
    Log('Could not resolve the signed-in user; using the installing user profile: ' +
      GetExceptionMessage);
  end;
  TargetDataDir := TargetLocalAppData + '\ZillBillPrintAgent';
  Log('Target user: ' + TargetUserName + '; data folder: ' + TargetDataDir);
end;

function RunPowerShell(Cmd: string): Boolean;
var
  ResultCode: Integer;
begin
  ResultCode := -1;
  Result := Exec('powershell.exe',
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' + Cmd + '"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
  if not Result then
    Log('PowerShell step failed (exit ' + IntToStr(ResultCode) + '): ' + Cmd);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  CleanupScript: string;
begin
  Result := '';
  ResolveTargetUser;
  BackupDir := ExpandConstant('{tmp}\ZillBillEnrollmentBackup');
  ExtractTemporaryFile('Cleanup-Old-ZillBill-Agent.ps1');
  CleanupScript := ExpandConstant('{tmp}\Cleanup-Old-ZillBill-Agent.ps1');
  { Cleanup-first: stop writers, back up enrollment + local orders
    from the CASHIER profile with hash verification, then remove
    every old version. Any failure throws in the script, exits
    non-zero, and aborts the install before anything is deleted. }
  if not RunPowerShell(
      'try { . ' + PsQuote(CleanupScript) +
      '; $ok = Remove-AllOldZillBillAgent -BackupDir ' + PsQuote(BackupDir) +
      ' -DataDir ' + PsQuote(TargetDataDir) +
      ' -TargetLocalAppData ' + PsQuote(TargetLocalAppData) +
      '; if (-not $ok) { exit 1 } } catch { Write-Host $_.Exception.Message; exit 1 }') then
  begin
    Result := 'Old versions could not be removed safely, so nothing was changed. ' +
      'Restart the computer and run this installer again. If it keeps happening, ' +
      'send a photo of this message to support.';
  end;
end;

function RestoreEnrollmentBackup: Boolean;
var
  CleanupScript, RecoveryDir: string;
begin
  Result := True;
  if not DirExists(BackupDir) then
    Exit;
  CleanupScript := ExpandConstant('{tmp}\Cleanup-Old-ZillBill-Agent.ps1');
  RecoveryDir := TargetLocalAppData + '\ZillBillPrintAgent-RecoveryBackup';
  { Restore only what is missing/empty/invalid, hash-verified per
    file, into the cashier profile. On failure the script preserves
    a verified copy under RecoveryDir and exits non-zero; the
    caller then refuses to start the agent against fresh data. }
  Result := RunPowerShell(
    'try { . ' + PsQuote(CleanupScript) +
    '; $null = Restore-ZillBillEnrollmentBackup -BackupDir ' + PsQuote(BackupDir) +
    ' -DataDir ' + PsQuote(TargetDataDir) +
    ' -RecoveryDir ' + PsQuote(RecoveryDir) +
    ' } catch { Write-Host $_.Exception.Message; exit 1 }');
  if not Result then
    SuppressibleMsgBox(
      'Your saved enrollment and local orders could not be restored automatically. ' +
      'A verified copy was preserved in ' + RecoveryDir + '. ' +
      'The agent was NOT started, so nothing was overwritten. ' +
      'Please contact support before opening the app.',
      mbError, MB_OK, IDOK);
end;

function RegisterFirewallRule: Boolean;
var
  ResultCode: Integer;
  ExePath: string;
begin
  ResultCode := -1;
  ExePath := ExpandConstant('{app}\{#MyAppExeName}');
  { Replace any same-name rule, then allow LAN intake only from the
    local subnet, only on the Private profile, only this exe/port. }
  Exec('netsh.exe',
    'advfirewall firewall delete rule name="ZillBill Print Agent LAN Intake (Private)"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := Exec('netsh.exe',
    'advfirewall firewall add rule name="ZillBill Print Agent LAN Intake (Private)" ' +
    'dir=in action=allow protocol=TCP localport=18181 remoteip=localsubnet ' +
    'profile=private program="' + ExePath + '"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
  if Result then
    Result := Exec('netsh.exe',
      'advfirewall firewall show rule name="ZillBill Print Agent LAN Intake (Private)"',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
  if not Result then
  begin
    Log('Firewall rule registration failed (exit ' + IntToStr(ResultCode) + ').');
    SuppressibleMsgBox(
      'The Windows Firewall rule for local Wi-Fi orders could not be added. ' +
      'Cloud printing still works, but waiter phones on Wi-Fi may not reach this PC. ' +
      'Allow ZillBill Print Agent on Private networks in Windows Firewall, or contact support.',
      mbInformation, MB_OK, IDOK);
  end;
end;

procedure RemoveOldRunEntries;
begin
  { The scheduled task is the only auto-start path. Remove the old
    Run entry from the installing hive AND the cashier hive (the
    elevated HKCU is the administrator's, not the cashier's). }
  RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run',
    'ZillBillPrintAgent');
  if TargetSid <> '' then
    RegDeleteValue(HKU, TargetSid + '\Software\Microsoft\Windows\CurrentVersion\Run',
      'ZillBillPrintAgent');
end;

procedure RegisterAutoStartAndStart(RestoreOk: Boolean);
var
  ResultCode: Integer;
  ExePath, CreateParams, InstallingUser: string;
  Created: Boolean;
begin
  ExePath := ExpandConstant('{app}\{#MyAppExeName}');
  if not FileExists(ExePath) then
  begin
    SuppressibleMsgBox(
      'The application file was not installed correctly. Run this installer again. ' +
      'If it keeps happening, contact support.',
      mbError, MB_OK, IDOK);
    Exit;
  end;
  { One auto-start path: scheduled task at sign-in, limited rights so
    the app window and Windows Settings buttons work for the cashier.
    When UAC was approved with different administrator credentials,
    the task is registered for the signed-in cashier (/RU + /IT:
    runs only while that user is signed in, no password stored). }
  CreateParams := '/Create /TN "ZillBill Print Agent" /SC ONLOGON /RL LIMITED ' +
    '/TR "\"' + ExePath + '\" --service" /F';
  InstallingUser := GetEnv('USERDOMAIN') + '\' + GetUserNameString;
  if CompareText(TargetUserName, InstallingUser) <> 0 then
    CreateParams := CreateParams + ' /RU "' + TargetUserName + '" /IT';
  Created := Exec('schtasks.exe', CreateParams, '', SW_HIDE,
    ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
  if Created then
    Created := Exec('schtasks.exe', '/Query /TN "ZillBill Print Agent"',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
  if not Created then
  begin
    Log('Scheduled-task registration failed (exit ' + IntToStr(ResultCode) + ').');
    SuppressibleMsgBox(
      'Automatic start at sign-in could not be set up. The app is installed, ' +
      'but it will not start by itself after a restart. Open ZillBill Print Agent ' +
      'from the desktop now, and contact support to fix auto-start.',
      mbError, MB_OK, IDOK);
    Exit;
  end;
  if not RestoreOk then
  begin
    Log('Agent not started: enrollment restore failed (see recovery backup).');
    Exit;
  end;
  { Start now (also on silent update installs) as the cashier,
    without opening a window; the owner opens the full window from
    the desktop or tray. }
  if not (Exec('schtasks.exe', '/Run /TN "ZillBill Print Agent"',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0)) then
  begin
    Log('Scheduled-task start failed (exit ' + IntToStr(ResultCode) + ').');
    SuppressibleMsgBox(
      'The app was installed but could not be started automatically. ' +
      'Open ZillBill Print Agent from the desktop to start printing.',
      mbInformation, MB_OK, IDOK);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  RestoreOk: Boolean;
begin
  if CurStep = ssPostInstall then
  begin
    RestoreOk := RestoreEnrollmentBackup;
    RemoveOldRunEntries;
    RegisterFirewallRule;
    RegisterAutoStartAndStart(RestoreOk);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  CleanupScript, RecoveryDir, ExePath: string;
begin
  if CurUninstallStep = usUninstall then
  begin
    ResolveTargetUser;
    ExePath := ExpandConstant('{app}\{#MyAppExeName}');
    CleanupScript := ExpandConstant('{app}\Cleanup-Old-ZillBill-Agent.ps1');
    RecoveryDir := TargetLocalAppData + '\ZillBillPrintAgent-RecoveryBackup\' +
      GetDateTimeString('yyyyMMdd-hhnnss', '-', '-');
    { Verified backup before uninstall, even though the data folder
      itself is kept: if the folder is later deleted by hand, the
      enrollment and local orders still exist in the cashier
      profile with a restricted ACL (never on the Desktop). }
    if DirExists(TargetDataDir) and FileExists(CleanupScript) then
    begin
      if not RunPowerShell(
          'try { . ' + PsQuote(CleanupScript) +
          '; $null = Backup-ZillBillData -DataDir ' + PsQuote(TargetDataDir) +
          ' -BackupDir ' + PsQuote(RecoveryDir) +
          ' } catch { Write-Host $_.Exception.Message; exit 1 }') then
        SuppressibleMsgBox(
          'A backup of your enrollment and local orders could not be made. ' +
          'The data folder itself is being kept, so a reinstall stays enrolled.',
          mbInformation, MB_OK, IDOK);
    end;
    { Graceful stop, scoped to this install's exe path only: close
      the window, wait, force only those PIDs as a last resort.
      Never a blanket taskkill by image name (WAL corruption and
      other sessions' processes). }
    RunPowerShell(
      'try { $tokenPath = ' + PsQuote(TargetDataDir + '\gui-token.txt') + '; ' +
      'if (Test-Path $tokenPath) { $token = (Get-Content $tokenPath -Raw).Trim(); ' +
      '$null = Invoke-RestMethod -Uri ''http://127.0.0.1:18182/api/agent/action'' -Method Post ' +
      '-Headers @{ ''x-zb-gui-token'' = $token } -ContentType ''application/json'' ' +
      '-Body (@{ action = ''stop'' } | ConvertTo-Json -Compress) -TimeoutSec 10 } } catch { }; ' +
      '$exe = ' + PsQuote(ExePath) + '; ' +
      '$procs = @(Get-Process -Name ''zillbill-print-agent'' -ErrorAction SilentlyContinue | ' +
      'Where-Object { try { $_.Path -eq $exe } catch { $false } }); ' +
      'foreach ($p in $procs) { try { [void]$p.CloseMainWindow() } catch { } }; ' +
      '$deadline = (Get-Date).AddSeconds(10); ' +
      'while ((Get-Date) -lt $deadline -and @($procs | Where-Object { -not $_.HasExited }).Count -gt 0) ' +
      '{ Start-Sleep -Milliseconds 500 }; ' +
      'foreach ($p in $procs) { if (-not $p.HasExited) ' +
      '{ Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } }');
  end;
end;
