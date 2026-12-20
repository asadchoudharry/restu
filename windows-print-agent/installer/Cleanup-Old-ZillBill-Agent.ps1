# ZillBill Print Agent v1.4.2 - Remove ALL old versions (Windows 10, PowerShell 5.1)
# Publisher: Rektrs (Private) Limited
# Stops the blinking/restart loop: removes every old agent task, watchdog,
# tray, shortcut, auto-start entry, firewall rule and install folder.
# Enrollment config is backed up first and restored by the installer.
# Run through Stop-Blinking-And-Clean-Old-Agent.bat (asks for admin itself),
# or dot-source this file and call Remove-AllOldZillBillAgent.
$ErrorActionPreference = 'SilentlyContinue'

function Remove-AllOldZillBillAgent {
  param([string]$BackupDir)

  Write-Host 'Removing all old ZillBill Print Agent versions...'

  # 1) Back up enrollment AND local orders before deleting anything.
  #    The data folder itself is never deleted below, so enrollment
  #    stays in place; this backup is the second safety copy and the
  #    installer restores from it if anything is missing afterwards.
  $dataDir = Join-Path $env:LOCALAPPDATA 'ZillBillPrintAgent'
  if ($BackupDir -and (Test-Path $dataDir)) {
    New-Item -ItemType Directory -Force -Path $BackupDir -ErrorAction Stop | Out-Null
    foreach ($name in @('agent-config.json', 'gui-token.txt', 'edge-hub.db', 'edge-hub.db-wal', 'edge-hub.db-shm')) {
      $src = Join-Path $dataDir $name
      if (Test-Path $src) { Copy-Item $src (Join-Path $BackupDir $name) -Force -ErrorAction Stop }
    }
    foreach ($folder in @('queue', 'edge-backups')) {
      $src = Join-Path $dataDir $folder
      if (Test-Path $src) { Copy-Item $src (Join-Path $BackupDir $folder) -Recurse -Force -ErrorAction Stop }
    }
    Write-Host "Enrollment and local-order backup saved to $BackupDir"
  }

  # 2) Stop, disable and unregister every scheduled task that belongs to any
  #    old agent version (by name or by what the task runs).
  try {
    Get-ScheduledTask | ForEach-Object {
      $task = $_
      $belongs = $task.TaskName -like '*ZillBill*' -or $task.TaskName -like '*Zill Bill*'
      if (-not $belongs) {
        foreach ($action in $task.Actions) {
          $text = "$($action.Execute) $($action.Arguments)"
          if ($text -like '*zillbill-print-agent*' -or $text -like '*ZillBillPrintAgent*' -or
              $text -like '*Watchdog-ZillBill*' -or $text -like '*Tray-ZillBill*') { $belongs = $true }
        }
      }
      if ($belongs) {
        Write-Host "Removing scheduled task: $($task.TaskName)"
        Stop-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath
        Disable-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath | Out-Null
        Unregister-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -Confirm:$false
      }
    }
  } catch { Write-Host "Task cleanup note: $($_.Exception.Message)" }

  # 3) Kill every running agent copy (any folder, any old version) and the
  #    old tray/watchdog PowerShell helpers. Never kill this installer.
  try {
    Get-CimInstance Win32_Process | ForEach-Object {
      $proc = $_
      if ($proc.ProcessId -eq $PID) { return }
      $cmd = "$($proc.CommandLine)"
      $isAgent = $proc.Name -like 'zillbill-print-agent*'
      $isHelper = $proc.Name -like 'powershell*' -and
        ($cmd -like '*Tray-ZillBill-Print-Agent*' -or $cmd -like '*Watchdog-ZillBill-Print-Agent*')
      if ($isAgent -or $isHelper) {
        Write-Host "Stopping old process: $($proc.Name) (PID $($proc.ProcessId))"
        Stop-Process -Id $proc.ProcessId -Force
      }
    }
  } catch { Write-Host "Process cleanup note: $($_.Exception.Message)" }
  Start-Sleep -Seconds 2

  # 4) Remove shortcuts: Desktop, Startup and Start Menu (user + all users).
  $shortcutDirs = @(
    [Environment]::GetFolderPath('Desktop'),
    [Environment]::GetFolderPath('CommonDesktopDirectory'),
    [Environment]::GetFolderPath('Startup'),
    [Environment]::GetFolderPath('CommonStartup'),
    [Environment]::GetFolderPath('Programs'),
    [Environment]::GetFolderPath('CommonPrograms')
  )
  foreach ($dir in $shortcutDirs) {
    if (-not $dir -or -not (Test-Path $dir)) { continue }
    Get-ChildItem $dir -Filter '*.lnk' -Recurse | Where-Object {
      $_.Name -like '*ZillBill*' -or $_.Name -like '*Zill Bill*'
    } | ForEach-Object {
      Write-Host "Removing shortcut: $($_.FullName)"
      Remove-Item $_.FullName -Force
    }
  }

  # 5) Remove auto-start registry entries (Run / RunOnce, user + machine).
  $runKeys = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run',
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
  )
  foreach ($key in $runKeys) {
    if (-not (Test-Path $key)) { continue }
    $props = Get-ItemProperty $key
    $props.PSObject.Properties | Where-Object {
      $_.Name -like '*ZillBill*' -or "$($_.Value)" -like '*zillbill-print-agent*' -or "$($_.Value)" -like '*ZillBillPrintAgent*'
    } | ForEach-Object {
      Write-Host "Removing auto-start entry: $key -> $($_.Name)"
      Remove-ItemProperty -Path $key -Name $_.Name
    }
  }

  # 6) Remove every old firewall rule for the agent.
  try {
    Get-NetFirewallRule | Where-Object {
      $_.DisplayName -like '*ZillBill*' -or $_.DisplayName -like '*Zill Bill Print Agent*'
    } | ForEach-Object {
      Write-Host "Removing firewall rule: $($_.DisplayName)"
      Remove-NetFirewallRule -Name $_.Name
    }
  } catch { Write-Host "Firewall cleanup note: $($_.Exception.Message)" }

  # 7) Remove old install/data folders in every known location.
  $folders = @(
    (Join-Path $env:ProgramFiles 'ZillBillPrintAgent'),
    (Join-Path ${env:ProgramFiles(x86)} 'ZillBillPrintAgent'),
    (Join-Path $env:LOCALAPPDATA 'Programs\ZillBillPrintAgent'),
    # NOTE: $env:LOCALAPPDATA\ZillBillPrintAgent is the DATA folder
    # (enrollment, local orders, queue). It is deliberately NOT in
    # this list: cleanup-first must never delete enrollment.
    (Join-Path $env:APPDATA 'ZillBillPrintAgent'),
    (Join-Path $env:ProgramData 'ZillBillPrintAgent'),
    (Join-Path $env:ProgramFiles 'ZillBill Print Agent'),
    (Join-Path ${env:ProgramFiles(x86)} 'ZillBill Print Agent'),
    (Join-Path $env:LOCALAPPDATA 'Programs\ZillBill Print Agent')
  )
  foreach ($folder in $folders) {
    if ($folder -and (Test-Path $folder) -and ($folder -like '*ZillBillPrintAgent' -or $folder -like '*ZillBill Print Agent')) {
      Write-Host "Removing old folder: $folder"
      Remove-Item $folder -Recurse -Force
    }
  }

  # 7b) Remove any Windows service an old version may have registered.
  try {
    Get-Service | Where-Object {
      $_.Name -like '*ZillBill*' -or $_.DisplayName -like '*ZillBill*' -or $_.DisplayName -like '*Zill Bill Print Agent*'
    } | ForEach-Object {
      Write-Host "Removing Windows service: $($_.Name)"
      Stop-Service -Name $_.Name -Force -ErrorAction SilentlyContinue
      & sc.exe delete $_.Name | Out-Null
    }
  } catch { Write-Host "Service cleanup note: $($_.Exception.Message)" }

  # 7c) Remove .url shortcuts and Start Menu folders of old versions.
  foreach ($dir in $shortcutDirs) {
    if (-not $dir -or -not (Test-Path $dir)) { continue }
    Get-ChildItem $dir -Filter '*.url' -Recurse | Where-Object {
      $_.Name -like '*ZillBill*' -or $_.Name -like '*Zill Bill*'
    } | ForEach-Object {
      Write-Host "Removing shortcut: $($_.FullName)"
      Remove-Item $_.FullName -Force
    }
    Get-ChildItem $dir -Directory | Where-Object {
      $_.Name -like '*ZillBill*' -or $_.Name -like '*Zill Bill*'
    } | ForEach-Object {
      Write-Host "Removing Start Menu folder: $($_.FullName)"
      Remove-Item $_.FullName -Recurse -Force
    }
  }

  # 8) Remove the old Inno Setup uninstall registration if present.
  $uninstallKeys = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F9E3A64-4B1B-4F3C-9E88-7C5D2A9B1E42}_is1',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F9E3A64-4B1B-4F3C-9E88-7C5D2A9B1E42}_is1'
  )
  foreach ($key in $uninstallKeys) {
    if (Test-Path $key) { Remove-Item $key -Recurse -Force; Write-Host "Removed old uninstall entry: $key" }
  }

  $still = Get-Process -Name 'zillbill-print-agent' -ErrorAction SilentlyContinue
  if ($still) {
    Write-Host 'WARNING: an agent process is still running. Restart the PC, then run the installer again.' -ForegroundColor Yellow
  } else {
    Write-Host 'All old ZillBill Print Agent versions removed. No agent process is running.'
  }
}

# Standalone mode: dot-sourcing only defines the function above.
if ($MyInvocation.InvocationName -ne '.') {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $check = New-Object Security.Principal.WindowsPrincipal($identity)
  if (-not $check.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Administrator rights needed - relaunching elevated...'
    Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    exit 0
  }
  $backup = Join-Path ([Environment]::GetFolderPath('Desktop')) 'ZillBill-Agent-Config-Backup'
  Remove-AllOldZillBillAgent -BackupDir $backup
  Write-Host ''
  Write-Host 'Done. Old versions are removed; enrollment and local orders were kept.'
  Write-Host 'Next: run Install.bat from the new package to install the new version.'
  Read-Host 'Press Enter to close'
}
