# ZillBill Print Agent - Remove ALL old versions (Windows 10, PowerShell 5.1)
# Publisher: Rektrs (Private) Limited
# Stops the blinking/restart loop: removes every old agent task, watchdog,
# tray, shortcut, auto-start entry, firewall rule and install folder.
#
# Safety order (production-grade):
#   1. Disable auto-start tasks and stop agent processes GRACEFULLY
#      (close window, wait, force only verified agent PIDs last).
#   2. Only then back up enrollment + local orders (DB/WAL are copied
#      with no writer running), hash-verify every file, and write a
#      JSON manifest. The backup folder ACL is restricted first
#      because it contains credentials; it never goes on the Desktop.
#   3. If the backup fails, NOTHING is deleted: tasks are re-enabled,
#      the old agent is restarted, and the script throws / exits 1.
#   4. Legacy data folders are migrated into the current data folder
#      with hash verification before any deletion; a folder whose
#      data could not be migrated and verified is kept, not deleted.
#   5. Removal is scoped to exact known names and verified paths.
#      Wildcard name matches never delete another program's task,
#      shortcut, rule, service or process.
#   6. Any removal failure is collected and thrown at the end, so the
#      installer aborts instead of reporting a false success.
#
# Dot-source this file and call Remove-AllOldZillBillAgent (installer),
# or run it directly (asks for admin itself, propagates the exit code).
param(
  [string]$BackupDir,
  [string]$DataDir,
  [string]$TargetLocalAppData,
  [switch]$Silent
)

$script:ZbDataFiles = @('agent-config.json', 'gui-token.txt', 'machine-id.txt',
  'edge-hub.db', 'edge-hub.db-wal', 'edge-hub.db-shm')
$script:ZbDataFolders = @('queue', 'edge-backups')
$script:ZbKnownTaskNames = @('ZillBill Print Agent', 'ZillBillPrintAgent',
  'ZillBill Print Agent Watchdog', 'ZillBillPrintAgentWatchdog',
  'ZillBill Watchdog', 'ZillBill Print Agent Tray', 'ZillBillPrintAgentTray')
$script:ZbKnownShortcutNames = @('ZillBill Print Agent.lnk', 'ZillBillPrintAgent.lnk',
  'ZillBill Local POS.lnk', 'ZillBill Print Agent.url', 'ZillBillPrintAgent.url',
  'ZillBill Local POS.url')
$script:ZbKnownFirewallNames = @('ZillBill Print Agent LAN Intake (Private)',
  'ZillBill Print Agent LAN Intake', 'ZillBillPrintAgent', 'Zill Bill Print Agent')
$script:ZbKnownServiceNames = @('ZillBillPrintAgent', 'ZillBill Print Agent',
  'ZillBillPrintAgentService')

function Get-ZbTargetPaths {
  param([string]$DataDir, [string]$TargetLocalAppData)
  $local = if ($TargetLocalAppData) { $TargetLocalAppData } else { $env:LOCALAPPDATA }
  $profileRoot = Split-Path $local -Parent
  $roaming = Join-Path $profileRoot 'Roaming'
  $data = if ($DataDir) { $DataDir } else { Join-Path $local 'ZillBillPrintAgent' }
  return [pscustomobject]@{
    LocalAppData = $local
    RoamingAppData = $roaming
    DataDir = $data
  }
}

function Get-ZbKnownInstallDirs {
  param($Paths)
  $dirs = @(
    (Join-Path $env:ProgramFiles 'ZillBillPrintAgent'),
    (Join-Path ${env:ProgramFiles(x86)} 'ZillBillPrintAgent'),
    (Join-Path $env:ProgramFiles 'ZillBill Print Agent'),
    (Join-Path ${env:ProgramFiles(x86)} 'ZillBill Print Agent'),
    (Join-Path $Paths.LocalAppData 'Programs\ZillBillPrintAgent'),
    (Join-Path $Paths.LocalAppData 'Programs\ZillBill Print Agent')
  )
  return @($dirs | Where-Object { $_ } | Select-Object -Unique)
}

function Test-ZbPathInside {
  param([string]$Path, [string]$Dir)
  if (-not $Path -or -not $Dir) { return $false }
  try {
    $p = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    $d = [IO.Path]::GetFullPath($Dir).TrimEnd('\')
    return ($p -eq $d) -or $p.StartsWith($d + '\', [StringComparison]::OrdinalIgnoreCase)
  } catch { return $false }
}

function Protect-ZbBackupDir {
  param([string]$Dir)
  # The backup contains the enrollment config and GUI token. Restrict
  # it to the current user, SYSTEM and Administrators BEFORE any
  # credential file is copied into it; failure aborts the backup.
  New-Item -ItemType Directory -Force -Path $Dir -ErrorAction Stop | Out-Null
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  & icacls.exe $Dir /inheritance:r /grant:r "*$sid`:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "Could not restrict permissions on the backup folder $Dir, so no credentials were copied into it."
  }
}

function Get-ZbSha256 {
  param([string]$Path)
  return (Get-FileHash -Path $Path -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
}

function Copy-ZbVerifiedFile {
  param([string]$Source, [string]$Dest)
  $sourceHash = Get-ZbSha256 $Source
  $destDir = Split-Path $Dest -Parent
  New-Item -ItemType Directory -Force -Path $destDir -ErrorAction Stop | Out-Null
  $tmp = "$Dest.tmp-$PID"
  Copy-Item $Source $tmp -Force -ErrorAction Stop
  if ((Get-ZbSha256 $tmp) -ne $sourceHash) {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    throw "Copy verification failed (hash mismatch): $Source"
  }
  Move-Item $tmp $Dest -Force -ErrorAction Stop
  return [ordered]@{
    name = $null  # filled by caller with the relative name
    sha256 = $sourceHash
    bytes = (Get-Item $Dest -ErrorAction Stop).Length
  }
}

function Backup-ZillBillData {
  param([string]$DataDir, [string]$BackupDir)
  # Caller must have stopped every writer first: copying a live
  # SQLite DB + WAL pair can capture a torn state.
  Protect-ZbBackupDir $BackupDir
  $entries = @()
  foreach ($name in $script:ZbDataFiles) {
    $src = Join-Path $DataDir $name
    if (Test-Path $src) {
      $entry = Copy-ZbVerifiedFile $src (Join-Path $BackupDir $name)
      $entry.name = $name
      $entries += $entry
    }
  }
  foreach ($folder in $script:ZbDataFolders) {
    $srcRoot = Join-Path $DataDir $folder
    if (-not (Test-Path $srcRoot)) { continue }
    foreach ($file in Get-ChildItem $srcRoot -Recurse -File -ErrorAction Stop) {
      $relative = $file.FullName.Substring($DataDir.Length).TrimStart('\')
      $entry = Copy-ZbVerifiedFile $file.FullName (Join-Path $BackupDir $relative)
      $entry.name = $relative.Replace('\', '/')
      $entries += $entry
    }
  }
  $manifest = [ordered]@{
    createdAt = (Get-Date -Format 'o')
    sourceDataDir = $DataDir
    files = $entries
  }
  $manifestTmp = Join-Path $BackupDir "backup-manifest.json.tmp-$PID"
  ($manifest | ConvertTo-Json -Depth 5) | Set-Content -Path $manifestTmp -Encoding UTF8 -ErrorAction Stop
  Move-Item $manifestTmp (Join-Path $BackupDir 'backup-manifest.json') -Force -ErrorAction Stop
  Write-Host "Enrollment and local-order backup verified ($($entries.Count) files) in $BackupDir"
  return $entries.Count
}

function Test-ZbConfigJsonValid {
  param([string]$Path)
  try {
    $raw = Get-Content $Path -Raw -ErrorAction Stop
    if (-not $raw -or $raw.Trim().Length -eq 0) { return $false }
    $null = $raw | ConvertFrom-Json -ErrorAction Stop
    return $true
  } catch { return $false }
}

function Restore-ZillBillEnrollmentBackup {
  param(
    [string]$BackupDir,
    [string]$DataDir,
    [string]$RecoveryDir
  )
  # Restores only what is missing, empty, or (for the config) invalid
  # JSON. Every restored file is copied to a temp name, hash-verified
  # against the backup, then moved into place. Any failure preserves
  # a verified copy of the whole backup in the recovery folder and
  # throws, so the installer can warn instead of starting fresh.
  if (-not $BackupDir -or -not (Test-Path $BackupDir)) { return 0 }
  $failures = @()
  $restored = 0
  try {
    New-Item -ItemType Directory -Force -Path $DataDir -ErrorAction Stop | Out-Null

    # If a manifest exists, the backup itself must verify first.
    $manifestPath = Join-Path $BackupDir 'backup-manifest.json'
    $manifestHashes = @{}
    if (Test-Path $manifestPath) {
      $manifest = Get-Content $manifestPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
      foreach ($entry in @($manifest.files)) {
        $manifestHashes[$entry.name.Replace('/', '\')] = $entry.sha256
        $backupFile = Join-Path $BackupDir $entry.name.Replace('/', '\')
        if (-not (Test-Path $backupFile)) { $failures += "Backup file missing: $($entry.name)"; continue }
        if ((Get-ZbSha256 $backupFile) -ne $entry.sha256) {
          $failures += "Backup file failed its hash check: $($entry.name)"
        }
      }
      if ($failures.Count -gt 0) { throw ($failures -join '; ') }
    }

    $relativeFiles = @()
    foreach ($name in $script:ZbDataFiles) {
      if (Test-Path (Join-Path $BackupDir $name)) { $relativeFiles += $name }
    }
    foreach ($folder in $script:ZbDataFolders) {
      $srcRoot = Join-Path $BackupDir $folder
      if (-not (Test-Path $srcRoot)) { continue }
      foreach ($file in Get-ChildItem $srcRoot -Recurse -File -ErrorAction Stop) {
        $relativeFiles += $file.FullName.Substring($BackupDir.Length).TrimStart('\')
      }
    }

    foreach ($relative in $relativeFiles) {
      $src = Join-Path $BackupDir $relative
      $dst = Join-Path $DataDir $relative
      $needsRestore = $false
      if (-not (Test-Path $dst)) { $needsRestore = $true }
      elseif ((Get-Item $dst).Length -eq 0 -and (Get-Item $src).Length -gt 0) { $needsRestore = $true }
      elseif ($relative -eq 'agent-config.json' -and -not (Test-ZbConfigJsonValid $dst) -and
              (Test-ZbConfigJsonValid $src)) {
        Copy-Item $dst "$dst.corrupt-$(Get-Date -Format 'yyyyMMddHHmmss')" -Force -ErrorAction SilentlyContinue
        $needsRestore = $true
      }
      if (-not $needsRestore) { continue }
      try {
        $null = Copy-ZbVerifiedFile $src $dst
        $restored++
      } catch {
        $failures += "Could not restore $relative`: $($_.Exception.Message)"
      }
    }
    if ($failures.Count -gt 0) { throw ($failures -join '; ') }
    return $restored
  } catch {
    $message = $_.Exception.Message
    $preserved = ''
    try {
      if (-not $RecoveryDir) {
        $RecoveryDir = Join-Path (Split-Path $DataDir -Parent) 'ZillBillPrintAgent-RecoveryBackup'
      }
      $stampDir = Join-Path $RecoveryDir (Get-Date -Format 'yyyyMMdd-HHmmss')
      Protect-ZbBackupDir $stampDir
      foreach ($file in Get-ChildItem $BackupDir -Recurse -File -ErrorAction Stop) {
        $relative = $file.FullName.Substring($BackupDir.Length).TrimStart('\')
        $null = Copy-ZbVerifiedFile $file.FullName (Join-Path $stampDir $relative)
      }
      $preserved = " A verified copy of the backup was preserved in $stampDir."
    } catch {
      $preserved = " The backup could not be preserved either: $($_.Exception.Message)"
    }
    throw "Enrollment restore failed: $message.$preserved"
  }
}

function Test-ZbIsAdmin {
  try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}

function Stop-ZbKnownServices {
  # A service-hosted agent keeps zillbill-print-agent.exe locked.
  # Services must be stopped and disabled BEFORE any folder removal,
  # otherwise deleting Program Files fails with access denied even
  # after the visible agent process was stopped. Exact names only.
  param([ref]$Failures)
  foreach ($service in Get-Service -ErrorAction SilentlyContinue |
           Where-Object { $script:ZbKnownServiceNames -contains $_.Name -or
                          $script:ZbKnownServiceNames -contains $_.DisplayName }) {
    try {
      Write-Host "Stopping Windows service: $($service.Name)"
      try { Set-Service -Name $service.Name -StartupType Disabled -ErrorAction Stop } catch { }
      Stop-Service -Name $service.Name -Force -ErrorAction Stop
      $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    } catch {
      $Failures.Value += "Could not stop service $($service.Name): $($_.Exception.Message)"
    }
  }
}

function Remove-ZbKnownServices {
  param([ref]$Failures)
  foreach ($service in Get-Service -ErrorAction SilentlyContinue |
           Where-Object { $script:ZbKnownServiceNames -contains $_.Name -or
                          $script:ZbKnownServiceNames -contains $_.DisplayName }) {
    try {
      Write-Host "Removing Windows service: $($service.Name)"
      Stop-Service -Name $service.Name -Force -ErrorAction SilentlyContinue
      & sc.exe delete $service.Name | Out-Null
      if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1060) {
        throw "sc.exe delete exited $LASTEXITCODE"
      }
    } catch { $Failures.Value += "Could not remove service $($service.Name): $($_.Exception.Message)" }
  }
}

function Get-ZbAgentProcesses {
  param($Paths)
  # Only processes verified to be this agent: exact exe name plus a
  # path inside a known install folder. Same-name processes elsewhere
  # and unrelated PowerShell sessions are never touched.
  $installDirs = Get-ZbKnownInstallDirs $Paths
  $result = @()
  $cim = @{}
  try {
    Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object { $cim[[int]$_.ProcessId] = $_ }
  } catch { }
  foreach ($proc in Get-Process -Name 'zillbill-print-agent' -ErrorAction SilentlyContinue) {
    $path = $null
    try { $path = $proc.Path } catch { }
    if (-not $path -and $cim.ContainsKey([int]$proc.Id)) {
      $path = $cim[[int]$proc.Id].ExecutablePath
    }
    $verified = $false
    if ($path) {
      foreach ($dir in $installDirs) {
        if (Test-ZbPathInside $path $dir) { $verified = $true; break }
      }
      if ($path -like '*\ZillBillPrintAgent\zillbill-print-agent.exe' -or
          $path -like '*\ZillBill Print Agent\zillbill-print-agent.exe') { $verified = $true }
    }
    $owner = $null; $sessionId = $null; $parentPid = $null
    if ($cim.ContainsKey([int]$proc.Id)) {
      $sessionId = $cim[[int]$proc.Id].SessionId
      $parentPid = $cim[[int]$proc.Id].ParentProcessId
      try {
        $ownerInfo = Invoke-CimMethod -InputObject $cim[[int]$proc.Id] -MethodName GetOwner -ErrorAction Stop
        if ($ownerInfo.User) { $owner = "$($ownerInfo.Domain)\$($ownerInfo.User)" }
      } catch { }
    }
    $result += [pscustomobject]@{ Process = $proc; Path = $path; Verified = $verified; Helper = $false;
      Owner = $owner; SessionId = $sessionId; ParentPid = $parentPid }
  }
  # Tray/watchdog helpers: powershell running exactly those script
  # files via -File, never this process or its ancestors.
  $ancestorIds = @($PID)
  $cursor = $PID
  while ($cim.ContainsKey([int]$cursor) -and $cim[[int]$cursor].ParentProcessId) {
    $cursor = [int]$cim[[int]$cursor].ParentProcessId
    if ($ancestorIds -contains $cursor) { break }
    $ancestorIds += $cursor
  }
  foreach ($entry in $cim.Values) {
    if ($ancestorIds -contains [int]$entry.ProcessId) { continue }
    if ($entry.Name -notlike 'powershell*' -and $entry.Name -notlike 'wscript*') { continue }
    $cmd = "$($entry.CommandLine)"
    # Helpers run either directly (powershell -File Tray/Watchdog...)
    # or through the hidden launcher (wscript Run-Hidden.vbs ...
    # Watchdog-ZillBill-Print-Agent.ps1). Both can restart the agent
    # and re-lock the exe, so both must stop before folder removal.
    if ($cmd -match '(?i)(Tray|Watchdog)-ZillBill-Print-Agent\.ps1' -or
        $cmd -match '(?i)Run-Hidden\.vbs.*ZillBill') {
      try {
        $proc = Get-Process -Id $entry.ProcessId -ErrorAction Stop
        $result += [pscustomobject]@{ Process = $proc; Path = $entry.ExecutablePath; Verified = $true; Helper = $true;
          Owner = $null; SessionId = $entry.SessionId; ParentPid = $entry.ParentProcessId }
      } catch { }
    }
  }
  return $result
}

function Stop-ZbProcessTree {
  param([int]$RootPid)
  # Force-stop a verified process and its children (children first,
  # so a helper cannot hold handles or restart the parent). The real
  # Windows error is returned, never swallowed: access denied here
  # usually means the old agent runs as SYSTEM or in another session
  # and this installer cannot terminate it.
  $errors = @()
  $children = @{}
  try {
    Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object {
      $parent = [int]$_.ParentProcessId
      if (-not $children.ContainsKey($parent)) { $children[$parent] = @() }
      $children[$parent] += [int]$_.ProcessId
    }
  } catch { }
  $order = @()
  $stack = @($RootPid)
  while ($stack.Count -gt 0) {
    $current = $stack[-1]
    $stack = @($stack | Select-Object -First ($stack.Count - 1))
    $order += $current
    if ($children.ContainsKey($current)) { $stack += $children[$current] }
  }
  [array]::Reverse($order)
  foreach ($pidToStop in $order) {
    if ($pidToStop -eq $PID) { continue }
    try {
      Stop-Process -Id $pidToStop -Force -ErrorAction Stop
    } catch {
      # Already exited is success; anything else is the real reason.
      if (Get-Process -Id $pidToStop -ErrorAction SilentlyContinue) {
        $errors += "PID $pidToStop`: $($_.Exception.Message)"
      }
    }
  }
  return $errors
}

function Stop-ZbAgentProcesses {
  param($Paths, [ref]$Failures)
  # Gentlest first: ask the agent API to stop its services so the
  # Edge Hub database closes cleanly before the process ends.
  try {
    $tokenPath = Join-Path $Paths.DataDir 'gui-token.txt'
    if (Test-Path $tokenPath) {
      $token = (Get-Content $tokenPath -Raw -ErrorAction Stop).Trim()
      $null = Invoke-RestMethod -Uri 'http://127.0.0.1:18182/api/agent/action' -Method Post `
        -Headers @{ 'x-zb-gui-token' = $token } -ContentType 'application/json' `
        -Body '{"action":"stop"}' -TimeoutSec 10 -ErrorAction Stop
      Write-Host 'Agent services stopped through the local API.'
    }
  } catch { }
  # Sweep in rounds and re-enumerate every round: a tray/watchdog
  # helper can restart the agent between the first stop and the
  # folder deletion minutes later, re-locking the exe (the field
  # failure: PID stopped, folder delete still access denied).
  # Helpers stop first so nothing is left to restart the agent.
  $reportedUnverified = @{}
  $reportedDiagnostics = @{}
  $forceErrors = @{}
  for ($round = 1; $round -le 6; $round++) {
    $entries = @(Get-ZbAgentProcesses $Paths)
    foreach ($entry in $entries) {
      if (-not $entry.Verified -and -not $reportedUnverified.ContainsKey([int]$entry.Process.Id)) {
        $reportedUnverified[[int]$entry.Process.Id] = $true
        $Failures.Value += "An agent-named process (PID $($entry.Process.Id)) could not be verified as this install, so it was not stopped. Close it manually and run the installer again."
      }
    }
    $verified = @($entries | Where-Object { $_.Verified })
    if ($verified.Count -eq 0) { return }
    $ordered = @($verified | Where-Object { $_.Helper }) + @($verified | Where-Object { -not $_.Helper })
    foreach ($entry in $ordered) {
      if (-not $reportedDiagnostics.ContainsKey([int]$entry.Process.Id)) {
        $reportedDiagnostics[[int]$entry.Process.Id] = $true
        $ownerText = if ($entry.Owner) { $entry.Owner } else { 'unknown' }
        Write-Host "Old process diagnostics: PID $($entry.Process.Id), owner $ownerText, session $($entry.SessionId), parent PID $($entry.ParentPid), path $($entry.Path)"
      }
    }
    $windowClosed = $false
    foreach ($entry in $ordered) {
      Write-Host "Stopping old process: $($entry.Process.ProcessName) (PID $($entry.Process.Id))"
      try { if ($entry.Process.CloseMainWindow()) { $windowClosed = $true } } catch { }
    }
    $waitSeconds = if ($windowClosed -and $round -eq 1) { 10 } else { 2 }
    $deadline = (Get-Date).AddSeconds($waitSeconds)
    while ((Get-Date) -lt $deadline) {
      $alive = @($ordered | Where-Object {
        try { $_.Process.Refresh() } catch { }
        -not $_.Process.HasExited
      })
      if ($alive.Count -eq 0) { break }
      Start-Sleep -Milliseconds 500
    }
    foreach ($entry in $ordered) {
      try { $entry.Process.Refresh() } catch { }
      if (-not $entry.Process.HasExited) {
        Write-Host "Process $($entry.Process.Id) did not exit gracefully; forcing that verified process tree."
        $treeErrors = @(Stop-ZbProcessTree -RootPid ([int]$entry.Process.Id))
        foreach ($treeError in $treeErrors) {
          Write-Host "Force-stop error: $treeError" -ForegroundColor Yellow
          $forceErrors[[int]$entry.Process.Id] = $treeError
        }
        try { $entry.Process.WaitForExit(10000) | Out-Null } catch { }
      }
    }
    Start-Sleep -Seconds 1
    # A process that survived a force-stop with a real Windows error
    # (for example access denied because it runs as SYSTEM or in
    # another session) will not die on blind retries: stop here and
    # report the actual reason instead of repeating the same attempt.
    $stillAlive = @(Get-ZbAgentProcesses $Paths | Where-Object { $_.Verified })
    $blocked = @($stillAlive | Where-Object { $forceErrors.ContainsKey([int]$_.Process.Id) })
    if ($blocked.Count -gt 0 -and $blocked.Count -eq $stillAlive.Count) { break }
  }
  $remaining = @(Get-ZbAgentProcesses $Paths | Where-Object { $_.Verified })
  foreach ($entry in $remaining) {
    $ownerText = if ($entry.Owner) { $entry.Owner } else { 'unknown' }
    $reason = if ($forceErrors.ContainsKey([int]$entry.Process.Id)) {
      " Windows refused the stop: $($forceErrors[[int]$entry.Process.Id])"
    } else { '' }
    $Failures.Value += "Old agent process $($entry.Process.Id) (owner $ownerText, session $($entry.SessionId)) is still running.$reason Nothing was deleted. Restart the PC, then run Install.bat again (right-click, Run as administrator) before opening anything else."
  }
}

function Remove-ZbFolderWithRetry {
  param([string]$Folder, $Paths)
  # Folder removal retries while re-stopping anything that restarted
  # and re-locked a file. Read-only attributes are cleared first.
  # As a last resort the locked exe is renamed aside (Windows allows
  # renaming a running exe) so the install folder can be removed;
  # the renamed file is then deleted in the same retry loop.
  $lastError = $null
  for ($attempt = 1; $attempt -le 10; $attempt++) {
    if (-not (Test-Path $Folder)) { return }
    try {
      Get-ChildItem $Folder -Recurse -Force -ErrorAction SilentlyContinue |
        ForEach-Object { try { $_.Attributes = $_.Attributes -band (-bnot [IO.FileAttributes]::ReadOnly) } catch { } }
      Remove-Item $Folder -Recurse -Force -ErrorAction Stop
      return
    } catch {
      $lastError = $_.Exception.Message
      Write-Host "Folder $Folder is still locked (attempt $attempt of 10); stopping agent processes again and retrying..."
      $retryFailures = @()
      Stop-ZbKnownServices ([ref]$retryFailures)
      Stop-ZbAgentProcesses $Paths ([ref]$retryFailures)
      if ($attempt -eq 5) {
        $lockedExe = Join-Path $Folder 'zillbill-print-agent.exe'
        if (Test-Path $lockedExe) {
          $renamed = "$lockedExe.old-$(Get-Date -Format 'yyyyMMddHHmmss')"
          try {
            Rename-Item $lockedExe $renamed -Force -ErrorAction Stop
            Write-Host "Locked exe renamed aside so the folder can be removed: $renamed"
          } catch { }
        }
      }
      Start-Sleep -Seconds ([Math]::Min(2 * $attempt, 10))
    }
  }
  if (Test-Path $Folder) {
    throw "Could not remove old folder $Folder after 10 attempts: $lastError. Restart the PC, then run Install.bat again (right-click, Run as administrator)."
  }
}

function Remove-AllOldZillBillAgent {
  param(
    [string]$BackupDir,
    [string]$DataDir,
    [string]$TargetLocalAppData
  )
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Stop'
  $failures = @()
  $paths = Get-ZbTargetPaths -DataDir $DataDir -TargetLocalAppData $TargetLocalAppData
  $installDirs = Get-ZbKnownInstallDirs $paths
  $disabledTasks = @()
  $quitFlag = Join-Path $paths.DataDir 'agent-quit.txt'
  $wroteQuitFlag = $false

  try {
    Write-Host 'Removing all old ZillBill Print Agent versions...'

    # Elevation check first: deleting under Program Files without
    # administrator rights fails with access denied mid-cleanup.
    $programFilesDirs = @($installDirs | Where-Object {
      (Test-ZbPathInside $_ $env:ProgramFiles) -or
      (Test-ZbPathInside $_ ${env:ProgramFiles(x86)})
    } | Where-Object { Test-Path $_ })
    if ($programFilesDirs.Count -gt 0 -and -not (Test-ZbIsAdmin)) {
      throw 'Administrator rights are required to remove the old version from Program Files. Right-click Install.bat and choose Run as administrator, then approve the Windows prompt.'
    }

    # Quit flag before anything else, so a watchdog/tray helper that
    # fires during cleanup does not restart the agent and re-lock
    # the exe while folders are being removed.
    try {
      New-Item -ItemType Directory -Force -Path $paths.DataDir -ErrorAction Stop | Out-Null
      Set-Content -Path $quitFlag -Value (Get-Date -Format 'o') -ErrorAction Stop
      $wroteQuitFlag = $true
    } catch { }

    # 1) Stop writers first: disable known auto-start tasks (not yet
    #    unregistered, so a backup failure can re-enable them), write
    #    the quit flag so a watchdog does not restart the agent, then
    #    stop verified processes gracefully.
    try {
      foreach ($task in Get-ScheduledTask -ErrorAction Stop) {
        $belongs = $script:ZbKnownTaskNames -contains $task.TaskName
        if (-not $belongs) {
          foreach ($action in @($task.Actions)) {
            $execute = "$($action.Execute)".Trim('"')
            $arguments = "$($action.Arguments)"
            if ([IO.Path]::GetFileName($execute) -eq 'zillbill-print-agent.exe') {
              foreach ($dir in $installDirs) {
                if (Test-ZbPathInside $execute $dir) { $belongs = $true; break }
              }
            }
            if ($arguments -match '(?i)-File\s+"?[^"]*\\(Tray|Watchdog)-ZillBill-Print-Agent\.ps1"?(\s|$)') {
              $belongs = $true
            }
          }
        }
        if ($belongs) {
          Write-Host "Disabling scheduled task: $($task.TaskName)"
          try { Stop-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop } catch { }
          Disable-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop | Out-Null
          $disabledTasks += $task
        }
      }
    } catch {
      # A task that could not be disabled could restart the agent
      # mid-backup and tear the DB/WAL copy: abort before backup.
      foreach ($task in $disabledTasks) {
        try { Enable-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath | Out-Null } catch { }
      }
      throw "Scheduled-task cleanup failed, so nothing was deleted: $($_.Exception.Message)"
    }

    $stopFailures = @()
    # Services before processes and long before folder removal: a
    # service-hosted agent locks the exe in Program Files.
    Stop-ZbKnownServices ([ref]$stopFailures)
    Stop-ZbAgentProcesses $paths ([ref]$stopFailures)
    $failures += $stopFailures

    # 2) Back up with no writer running. Failure aborts before any
    #    deletion and puts the old agent back.
    if ($BackupDir -and (Test-Path $paths.DataDir)) {
      try {
        $null = Backup-ZillBillData -DataDir $paths.DataDir -BackupDir $BackupDir
      } catch {
        foreach ($task in $disabledTasks) {
          try { Enable-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath | Out-Null } catch { }
        }
        if ($wroteQuitFlag) { Remove-Item $quitFlag -Force -ErrorAction SilentlyContinue }
        foreach ($task in $disabledTasks) {
          try { Start-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath; break } catch { }
        }
        throw "Backup failed, so nothing was deleted and the old agent was restarted: $($_.Exception.Message)"
      }
    }

    # A still-running unverified/wedged agent means files may be
    # locked and the DB may still be written: delete nothing.
    if ($stopFailures.Count -gt 0) {
      throw ("Old agent could not be stopped safely, so nothing was deleted: " + ($stopFailures -join '; '))
    }

    # 3) Unregister the disabled tasks for real.
    foreach ($task in $disabledTasks) {
      try {
        Write-Host "Removing scheduled task: $($task.TaskName)"
        Unregister-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -Confirm:$false -ErrorAction Stop
      } catch {
        $failures += "Could not remove scheduled task $($task.TaskName): $($_.Exception.Message)"
      }
    }

    # 3b) Delete the stopped services now, before any folder work,
    #     so no service can restart and re-lock the exe.
    Remove-ZbKnownServices ([ref]$failures)

    # 4) Shortcuts: exact known names, or a target inside a known
    #    install folder. Other ZillBill-named shortcuts stay.
    $shortcutDirs = @(
      [Environment]::GetFolderPath('Desktop'),
      [Environment]::GetFolderPath('CommonDesktopDirectory'),
      [Environment]::GetFolderPath('Startup'),
      [Environment]::GetFolderPath('CommonStartup'),
      [Environment]::GetFolderPath('Programs'),
      [Environment]::GetFolderPath('CommonPrograms')
    ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
    $shell = $null
    try { $shell = New-Object -ComObject WScript.Shell } catch { }
    foreach ($dir in $shortcutDirs) {
      foreach ($file in Get-ChildItem $dir -Recurse -File -ErrorAction SilentlyContinue |
               Where-Object { $_.Extension -in @('.lnk', '.url') }) {
        $belongs = $script:ZbKnownShortcutNames -contains $file.Name
        if (-not $belongs -and $shell -and $file.Extension -eq '.lnk') {
          try {
            $target = $shell.CreateShortcut($file.FullName).TargetPath
            foreach ($installDir in $installDirs) {
              if (Test-ZbPathInside $target $installDir) { $belongs = $true; break }
            }
          } catch { }
        }
        if ($belongs) {
          try {
            Write-Host "Removing shortcut: $($file.FullName)"
            Remove-Item $file.FullName -Force -ErrorAction Stop
          } catch { $failures += "Could not remove shortcut $($file.FullName): $($_.Exception.Message)" }
        }
      }
      foreach ($folder in Get-ChildItem $dir -Directory -ErrorAction SilentlyContinue |
               Where-Object { $_.Name -in @('ZillBill Print Agent', 'ZillBillPrintAgent') }) {
        try {
          Write-Host "Removing Start Menu folder: $($folder.FullName)"
          Remove-Item $folder.FullName -Recurse -Force -ErrorAction Stop
        } catch { $failures += "Could not remove folder $($folder.FullName): $($_.Exception.Message)" }
      }
    }

    # 5) Auto-start registry entries: exact value name, or a value
    #    pointing at the agent exe inside a known install folder.
    $runKeys = @(
      'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run',
      'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce',
      'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run',
      'HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce',
      'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
    )
    foreach ($key in $runKeys) {
      if (-not (Test-Path $key)) { continue }
      try {
        $props = Get-ItemProperty $key -ErrorAction Stop
        foreach ($prop in $props.PSObject.Properties) {
          if ($prop.Name -like 'PS*') { continue }
          $belongs = $prop.Name -in @('ZillBillPrintAgent', 'ZillBill Print Agent')
          if (-not $belongs) {
            $value = "$($prop.Value)"
            foreach ($installDir in $installDirs) {
              if ($value -like "*$installDir\zillbill-print-agent.exe*") { $belongs = $true; break }
            }
          }
          if ($belongs) {
            Write-Host "Removing auto-start entry: $key -> $($prop.Name)"
            Remove-ItemProperty -Path $key -Name $prop.Name -ErrorAction Stop
          }
        }
      } catch { $failures += "Auto-start cleanup failed for $key`: $($_.Exception.Message)" }
    }

    # 6) Firewall rules: exact known names, or a rule whose program
    #    is the agent exe in a known install folder.
    try {
      foreach ($rule in Get-NetFirewallRule -ErrorAction Stop) {
        # Candidate prefilter only (checking every rule's program
        # filter is very slow); deletion still requires an exact
        # known name or a verified program path below.
        if ($rule.DisplayName -notlike '*ZillBill*' -and
            $rule.DisplayName -notlike '*Zill Bill*') { continue }
        $belongs = $script:ZbKnownFirewallNames -contains $rule.DisplayName
        if (-not $belongs) {
          try {
            $program = ($rule | Get-NetFirewallApplicationFilter -ErrorAction Stop).Program
            foreach ($installDir in $installDirs) {
              if (Test-ZbPathInside $program $installDir) { $belongs = $true; break }
            }
          } catch { }
        }
        if ($belongs) {
          try {
            Write-Host "Removing firewall rule: $($rule.DisplayName)"
            Remove-NetFirewallRule -Name $rule.Name -ErrorAction Stop
          } catch { $failures += "Could not remove firewall rule $($rule.DisplayName): $($_.Exception.Message)" }
        }
      }
    } catch { $failures += "Firewall cleanup failed: $($_.Exception.Message)" }

    # 7) Folders. The current data folder is never deleted. Any other
    #    folder holding enrollment/order data is first migrated into
    #    the current data folder with hash verification; if migration
    #    cannot be verified (including a conflicting different file),
    #    the folder is kept and the failure is reported.
    $legacyDataDirs = @(
      (Join-Path $paths.RoamingAppData 'ZillBillPrintAgent'),
      (Join-Path $env:ProgramData 'ZillBillPrintAgent'),
      (Join-Path $paths.RoamingAppData 'ZillBill Print Agent'),
      (Join-Path $env:ProgramData 'ZillBill Print Agent')
    )
    $folders = @($installDirs) + @($legacyDataDirs)
    foreach ($folder in $folders | Select-Object -Unique) {
      if (-not $folder -or -not (Test-Path $folder)) { continue }
      if ([IO.Path]::GetFullPath($folder).TrimEnd('\') -eq [IO.Path]::GetFullPath($paths.DataDir).TrimEnd('\')) {
        continue  # the current data folder itself: never deleted
      }
      if ((Test-ZbPathInside $folder $paths.DataDir) -or (Test-ZbPathInside $paths.DataDir $folder)) {
        $failures += "Folder $folder overlaps the current data folder, so it was kept."
        continue
      }
      $dataMarkers = @()
      foreach ($name in $script:ZbDataFiles) {
        if (Test-Path (Join-Path $folder $name)) { $dataMarkers += $name }
      }
      foreach ($name in $script:ZbDataFolders) {
        if (Test-Path (Join-Path $folder $name)) { $dataMarkers += $name }
      }
      $safeToDelete = $true
      if ($dataMarkers.Count -gt 0) {
        Write-Host "Legacy data found in $folder; migrating into $($paths.DataDir) before removal."
        try {
          New-Item -ItemType Directory -Force -Path $paths.DataDir -ErrorAction Stop | Out-Null
          $relativeFiles = @()
          foreach ($name in $script:ZbDataFiles) {
            if (Test-Path (Join-Path $folder $name)) { $relativeFiles += $name }
          }
          foreach ($name in $script:ZbDataFolders) {
            $root = Join-Path $folder $name
            if (-not (Test-Path $root)) { continue }
            foreach ($file in Get-ChildItem $root -Recurse -File -ErrorAction Stop) {
              $relativeFiles += $file.FullName.Substring($folder.Length).TrimStart('\')
            }
          }
          foreach ($relative in $relativeFiles) {
            $src = Join-Path $folder $relative
            $dst = Join-Path $paths.DataDir $relative
            if (Test-Path $dst) {
              if ((Get-ZbSha256 $src) -ne (Get-ZbSha256 $dst)) {
                throw "Conflicting different file already exists in the current data folder: $relative"
              }
            } else {
              $null = Copy-ZbVerifiedFile $src $dst
            }
          }
          Write-Host "Legacy data migrated and verified from $folder."
        } catch {
          $safeToDelete = $false
          $failures += "Legacy data in $folder was kept because migration could not be verified: $($_.Exception.Message)"
        }
      }
      if (-not $safeToDelete) { continue }
      try {
        Write-Host "Removing old folder: $folder"
        Remove-ZbFolderWithRetry -Folder $folder -Paths $paths
      } catch { $failures += $_.Exception.Message }
    }

    # 8) Final service sweep (already stopped and deleted before
    #    folder removal; this only catches a late re-registration).
    Remove-ZbKnownServices ([ref]$failures)

    # 9) Old Inno Setup uninstall registration (exact AppId).
    $uninstallKeys = @(
      'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F9E3A64-4B1B-4F3C-9E88-7C5D2A9B1E42}_is1',
      'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F9E3A64-4B1B-4F3C-9E88-7C5D2A9B1E42}_is1'
    )
    foreach ($key in $uninstallKeys) {
      if (-not (Test-Path $key)) { continue }
      try {
        Remove-Item $key -Recurse -Force -ErrorAction Stop
        Write-Host "Removed old uninstall entry: $key"
      } catch { $failures += "Could not remove uninstall entry $key`: $($_.Exception.Message)" }
    }

    if ($failures.Count -gt 0) {
      throw ("Old-version cleanup finished with errors: " + ($failures -join '; '))
    }
    Write-Host 'All old ZillBill Print Agent versions removed. Enrollment and local orders were kept.'
    return $true
  } finally {
    $ErrorActionPreference = $previousPreference
  }
}

# Standalone mode: dot-sourcing only defines the functions above.
if ($MyInvocation.InvocationName -ne '.') {
  $exitCode = 0
  try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $check = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $check.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
      Write-Host 'Administrator rights needed - relaunching elevated...'
      $argLine = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
      if ($BackupDir) { $argLine += " -BackupDir `"$BackupDir`"" }
      if ($DataDir) { $argLine += " -DataDir `"$DataDir`"" }
      if ($TargetLocalAppData) { $argLine += " -TargetLocalAppData `"$TargetLocalAppData`"" }
      if ($Silent) { $argLine += ' -Silent' }
      $elevated = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList $argLine
      exit $elevated.ExitCode
    }
    if (-not $BackupDir) {
      # Never the Desktop: the backup contains credentials. It lives
      # in the user profile with a restricted ACL (set by the backup).
      $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
      $BackupDir = Join-Path $env:LOCALAPPDATA "ZillBillPrintAgent-RecoveryBackup\$stamp"
    }
    $null = Remove-AllOldZillBillAgent -BackupDir $BackupDir -DataDir $DataDir `
      -TargetLocalAppData $TargetLocalAppData
    Write-Host ''
    Write-Host 'Done. Old versions are removed; enrollment and local orders were kept.'
    Write-Host "Verified backup: $BackupDir"
    Write-Host 'Next: run the new installer to install the new version.'
  } catch {
    Write-Host "Cleanup FAILED: $($_.Exception.Message)" -ForegroundColor Red
    $exitCode = 1
  }
  if (-not $Silent -and [Environment]::UserInteractive) {
    Read-Host 'Press Enter to close'
  }
  exit $exitCode
}
