# ZillBill Print Agent - Windows 10 Installer v1.5.3 - Desktop Application
# Publisher: Rektrs (Private) Limited | Windows PowerShell 5.1 compatible.
$ErrorActionPreference = 'Stop'

$InstallDir = Join-Path $env:ProgramFiles 'ZillBillPrintAgent'
$DataDir = Join-Path $env:LOCALAPPDATA 'ZillBillPrintAgent'
$ExeName = 'zillbill-print-agent.exe'
$SourceExe = Join-Path $PSScriptRoot $ExeName
$TargetExe = Join-Path $InstallDir $ExeName
$TaskName = 'ZillBill Print Agent'
$WatchdogTaskName = 'ZillBill Print Agent Watchdog'
$LogFile = Join-Path ([Environment]::GetFolderPath('Desktop')) 'ZillBill-Install-Log.txt'

try { Start-Transcript -Path $LogFile -Force | Out-Null } catch { }
Write-Host '=== ZillBill Print Agent Installer (Windows 10) ==='
Write-Host "Log file: $LogFile"

function Fail($msg) {
  Write-Host ''
  Write-Host "ERROR: $msg" -ForegroundColor Red
  Write-Host 'Please send a photo of this window and ZillBill-Install-Log.txt from the Desktop.'
  try { Stop-Transcript | Out-Null } catch { }
  exit 1
}

# Admin check with automatic relaunch (Install.bat also self-elevates).
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principalCheck = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principalCheck.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Administrator rights needed - relaunching elevated and waiting for it to finish...'
  $elevated = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  exit $elevated.ExitCode
}

# Windows 10 + 64-bit checks with clear messages.
$os = Get-CimInstance Win32_OperatingSystem
Write-Host "Windows: $($os.Caption) build $($os.BuildNumber), $($os.OSArchitecture)"
if ([int]$os.BuildNumber -lt 10240) { Fail 'This installer needs Windows 10 or newer.' }
if (-not [Environment]::Is64BitOperatingSystem) { Fail 'This PC is 32-bit Windows. The agent exe is 64-bit and cannot run here. A 32-bit build is required.' }

if (-not (Test-Path $SourceExe)) { Fail "Missing $ExeName next to this installer. Extract the whole zip first, then run Install.bat from the extracted folder." }

# Remove Mark-of-the-Web so SmartScreen/Defender do not treat files as blocked downloads.
try { Unblock-File -Path $SourceExe -ErrorAction SilentlyContinue } catch { }
Get-ChildItem $PSScriptRoot -Filter '*.ps1' | ForEach-Object { try { Unblock-File $_.FullName -ErrorAction SilentlyContinue } catch { } }

# Preflight: run the exe BEFORE changing anything. Catches SmartScreen/Defender
# blocks and architecture problems early, with a clear explanation.
Write-Host 'Checking the agent exe can run on this PC...'
try {
  # GUI-subsystem exe: PowerShell does not reliably wait for it or capture
  # stdout with &, so use Start-Process -Wait with redirected output.
  $verOut = Join-Path $env:TEMP 'zillbill-agent-version.txt'
  $verErr = Join-Path $env:TEMP 'zillbill-agent-version-err.txt'
  $proc = Start-Process -FilePath $SourceExe -ArgumentList '--version' -Wait -PassThru -NoNewWindow -RedirectStandardOutput $verOut -RedirectStandardError $verErr
  $ver = ''
  if (Test-Path $verOut) { $ver = (Get-Content $verOut -Raw).Trim() }
  if ($proc.ExitCode -ne 0) { throw "exit code $($proc.ExitCode) : $ver" }
  if ($ver -notmatch 'ZillBill Print Agent v1.5.3') { throw "unexpected version output: $ver" }
  Write-Host "Exe OK: $ver"
} catch {
  Write-Host ''
  Write-Host 'The agent exe could not start on this PC.' -ForegroundColor Red
  Write-Host "Detail: $($_.Exception.Message)"
  Write-Host 'On Windows 10 this is usually SmartScreen or Windows Defender blocking an unsigned exe.'
  Write-Host 'If a blue SmartScreen window appears: click More info, then Run anyway.'
  Write-Host 'If Defender blocked it, allow zillbill-print-agent.exe in Windows Security > Protection history.'
  Fail 'Exe preflight failed - see the guidance above.'
}

# Remove ALL old versions first (owner order 2026-12-18): every old task,
# watchdog, tray, shortcut, auto-start entry, firewall rule and install
# folder is deleted, then only this new version is installed. Enrollment
# config is backed up and restored below, so the PC stays enrolled.
$backupDir = Join-Path $env:TEMP 'ZillBillAgentConfigBackup'
if (Test-Path $backupDir) { Remove-Item $backupDir -Recurse -Force -ErrorAction SilentlyContinue }
$cleanupScript = Join-Path $PSScriptRoot 'Cleanup-Old-ZillBill-Agent.ps1'
if (-not (Test-Path $cleanupScript)) { Fail 'Missing Cleanup-Old-ZillBill-Agent.ps1. Extract the whole zip first, then run Install.bat.' }
# Dot-sourcing binds the cleanup script's param() block in this scope;
# pass explicit values and restore installer paths afterwards so its
# empty parameter defaults can never overwrite them (v1.5.0 field
# failure: $DataDir became an empty string and New-Item failed).
$savedInstallDir = $InstallDir
$savedDataDir = $DataDir
. $cleanupScript -BackupDir $backupDir -DataDir $DataDir -TargetLocalAppData $env:LOCALAPPDATA
$InstallDir = $savedInstallDir
$DataDir = $savedDataDir
Remove-AllOldZillBillAgent -BackupDir $backupDir -DataDir $DataDir -TargetLocalAppData $env:LOCALAPPDATA
if ([string]::IsNullOrWhiteSpace($InstallDir)) { $InstallDir = Join-Path $env:ProgramFiles 'ZillBillPrintAgent' }
if ([string]::IsNullOrWhiteSpace($DataDir)) { $DataDir = Join-Path $env:LOCALAPPDATA 'ZillBillPrintAgent' }
if ([string]::IsNullOrWhiteSpace($InstallDir) -or [string]::IsNullOrWhiteSpace($DataDir)) {
  Fail 'The install or data folder path could not be resolved on this PC. No further changes were made.'
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
try {
  Copy-Item $SourceExe $TargetExe -Force
  Copy-Item (Join-Path $PSScriptRoot 'Watchdog-ZillBill-Print-Agent.ps1') $InstallDir -Force
  Copy-Item (Join-Path $PSScriptRoot 'Run-Hidden.vbs') $InstallDir -Force
  Copy-Item (Join-Path $PSScriptRoot 'Tray-ZillBill-Print-Agent.ps1') $InstallDir -Force
  foreach ($ico in @('zillbill.ico','zillbill-green.ico','zillbill-amber.ico','zillbill-red.ico')) {
    $icoSrc = Join-Path $PSScriptRoot $ico
    if (Test-Path $icoSrc) { Copy-Item $icoSrc $InstallDir -Force }
  }
  Copy-Item (Join-Path $PSScriptRoot 'Uninstall-ZillBill-Print-Agent.ps1') $InstallDir -Force
  Copy-Item (Join-Path $PSScriptRoot 'README-INSTALL.md') $InstallDir -Force
  Copy-Item $cleanupScript $InstallDir -Force
} catch { Fail "Could not copy files to $InstallDir : $($_.Exception.Message)" }
Write-Host "Installed to $InstallDir"
# Restore enrollment config backed up during old-version cleanup.
if (Test-Path $backupDir) {
  foreach ($name in @('agent-config.json', 'gui-token.txt')) {
    $src = Join-Path $backupDir $name
    if (Test-Path $src) { Copy-Item $src (Join-Path $DataDir $name) -Force; Write-Host "Restored $name - this PC stays enrolled." }
  }
  $queueBackup = Join-Path $backupDir 'queue'
  if (Test-Path $queueBackup) { Copy-Item $queueBackup (Join-Path $DataDir 'queue') -Recurse -Force }
  Remove-Item $backupDir -Recurse -Force -ErrorAction SilentlyContinue
}
# A stale single-instance lock from an old copy must not block the new agent.
Remove-Item (Join-Path $DataDir 'agent.lock') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $DataDir 'agent-quit.txt') -Force -ErrorAction SilentlyContinue

# Firewall: LAN intake TCP 18181, Private profile only. Non-fatal if it fails.
$ruleName = 'ZillBill Print Agent LAN Intake (Private)'
try {
  Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort 18181 -Profile Private -Action Allow -Program $TargetExe | Out-Null
  Write-Host 'Firewall rule added: TCP 18181, Private profile only.'
} catch {
  Write-Host "WARNING: firewall rule could not be added ($($_.Exception.Message)). LAN intake from mobiles may not work until it is allowed." -ForegroundColor Yellow
}

# Scheduled tasks (Windows 10 cmdlets). NOTE: RepetitionDuration must be a
# bounded timespan; [TimeSpan]::MaxValue makes Register-ScheduledTask fail
# with an incorrectly formatted task XML error, so use 10 years.
$userId = $identity.Name
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
# RunLevel Limited on purpose: an elevated (admin) agent cannot open Windows
# Settings (ms-settings:) or the browser app window - those buttons failed
# silently. The agent only needs COM ports, LAN and cloud, none need admin.
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
try {
  $action = New-ScheduledTaskAction -Execute $TargetExe -Argument '--service' -WorkingDirectory $InstallDir
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  Write-Host 'Auto-start task registered (at log on, restart on failure).'
  # Watchdog runs through wscript + Run-Hidden.vbs: powershell.exe with
  # -WindowStyle Hidden still flashes a blue console window every run.
  $wdAction = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$InstallDir\Run-Hidden.vbs`" `"powershell.exe`" `"-NoProfile`" `"-ExecutionPolicy`" `"Bypass`" `"-WindowStyle`" `"Hidden`" `"-File`" `"$InstallDir\Watchdog-ZillBill-Print-Agent.ps1`""
  $wdTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)
  Register-ScheduledTask -TaskName $WatchdogTaskName -Action $wdAction -Trigger $wdTrigger -Settings $settings -Principal $principal -Force | Out-Null
  Write-Host 'Watchdog task registered (background check every 1 minute, never gives up, never opens a window, crash-loop guard on).'
} catch { Fail "Could not register auto-start tasks: $($_.Exception.Message)" }

# No Startup shortcut: ONE auto-start path only (the scheduled task above).
# Multiple auto-start paths fighting each other caused the screen blinking.

# Desktop shortcut: double-click opens the application window (front end).
try {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $shell2 = New-Object -ComObject WScript.Shell
  $desk = $shell2.CreateShortcut((Join-Path $desktop 'ZillBill Print Agent.lnk'))
  $desk.TargetPath = $TargetExe
  $desk.WorkingDirectory = $InstallDir
  $desk.Description = 'Open ZillBill Print Agent application (Rektrs (Private) Limited)'
  $deskIcon = Join-Path $InstallDir 'zillbill.ico'
  if (Test-Path $deskIcon) { $desk.IconLocation = "$deskIcon,0" }
  $desk.Save()
  Write-Host 'Desktop shortcut created: ZillBill Print Agent.'
  $localPos = $shell2.CreateShortcut((Join-Path $desktop 'ZillBill Local POS.url'))
  $localPos.TargetPath = 'http://127.0.0.1:18181/app'
  $localPos.Save()
  Write-Host 'Desktop shortcut created: ZillBill Local POS (local link, works without internet).'
} catch { Write-Host 'WARNING: Desktop shortcut could not be created.' -ForegroundColor Yellow }

# Enrollment happens in the application window now (front end), not CLI prompts.
# Enrollment: validated, skippable, and a failure here does NOT fail the install.
$configPath = Join-Path $DataDir 'agent-config.json'
$enrolled = Test-Path $configPath
if ($enrolled) {
  Write-Host 'Already enrolled - keeping existing config.'
} else {
  Write-Host ''
  Write-Host '--- Enrollment ---'
  Write-Host 'Enrollment is done in the application window, not here.'
  Write-Host 'Pair your Bluetooth printer in Windows first and note its outgoing COM port.'
  Write-Host 'Printer assignment (Bill, Kitchen 1 KOT, Kitchen 2 KOT - USB/Bluetooth/LAN) is set by you in Printer Settings.'
  Write-Host 'Generate the code in the web app: Hardware and Peripherals > Desktop Print Agent > Generate Enrollment Code.'
  Write-Host 'The application window will open after install; fill Enrollment there.'
}

# Start now and verify.
try { Start-ScheduledTask -TaskName $TaskName } catch { Write-Host "WARNING: could not start task now: $($_.Exception.Message)" -ForegroundColor Yellow }
Start-Sleep -Seconds 3
$running = Get-Process -Name 'zillbill-print-agent' -ErrorAction SilentlyContinue
Write-Host ''
if ($running -and @($running).Count -gt 1) {
  Write-Host "WARNING: $(@($running).Count) agent processes are running; only one should run. Restart the PC and check again." -ForegroundColor Yellow
}
if ($running) { Write-Host 'SUCCESS: ZillBill Print Agent is running and will auto-start at every log on.' -ForegroundColor Green }
elseif ($enrolled) { Write-Host 'Installed and enrolled, but the agent process is not running yet. The watchdog will start it within 1 minute. If it still does not run, send the log file.' -ForegroundColor Yellow }
else { Write-Host 'Installed. Complete Enrollment in the application window that opens next; the agent will then run and auto-start.' -ForegroundColor Yellow }
Write-Host 'Opening the ZillBill Print Agent application window...'
try { Start-Process $TargetExe -WorkingDirectory $InstallDir } catch { Write-Host 'Open the desktop shortcut: ZillBill Print Agent.' -ForegroundColor Yellow }
Write-Host 'Keep PC sleep set to Never and printers on charger.'
Write-Host 'Printers: you set Bill, Kitchen 1 KOT and Kitchen 2 KOT yourself in Printer Settings (USB/Bluetooth/LAN). No hard lock.'
try { Stop-Transcript | Out-Null } catch { }
exit 0
