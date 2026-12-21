# ZillBill Print Agent - System Tray (Windows 10, PowerShell 5.1)
# Publisher: Rektrs (Private) Limited
# The tray is only an icon with options; the real app is the full desktop
# window. Cloud, Edge Hub (local), printers and sync are separate
# states and the tooltip names each one. Icon colour tells the truth:
#   green = cloud connected, Edge Hub running, every enabled printer connected
#   amber = setup incomplete, cloud reconnecting/offline, Edge Hub off,
#           a printer reconnecting or missing, sync waiting, OR the
#           agent process is running but its status check is failing
#   red   = agent process is not running at all
# A failed status request alone never shows "Not Running" while the
# agent process is alive: a busy agent, a rotated token, or the wrong
# Windows profile must not look like a stopped agent.
# Left-click opens the full app window. Right-click: Open, Printer
# Settings, Test Print, Check for Updates, Restart, Quit. Closing the
# window keeps the app running in the tray; auto-start is the
# scheduled task at sign-in.
$ErrorActionPreference = 'Continue'

# Tray belongs to the interactive desktop session only. In session 0
# or a non-interactive context there is no desktop to show an icon on
# and the token file would be another profile's: exit quietly.
if (-not [Environment]::UserInteractive) { exit 0 }
try {
  $mySession = [Diagnostics.Process]::GetCurrentProcess().SessionId
  if ($mySession -eq 0) { exit 0 }
  $explorerHere = Get-Process -Name 'explorer' -ErrorAction SilentlyContinue |
    Where-Object { $_.SessionId -eq $mySession }
  if (-not $explorerHere) { exit 0 }
} catch { }

# Session-local mutex: one tray per signed-in desktop session.
$mutex = New-Object System.Threading.Mutex($false, 'Local\ZillBillPrintAgentTray')
try { if (-not $mutex.WaitOne(0)) { exit 0 } }
catch [System.Threading.AbandonedMutexException] { }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$InstallDir = $PSScriptRoot
$DataDir = Join-Path $env:LOCALAPPDATA 'ZillBillPrintAgent'
$QuitFlag = Join-Path $DataDir 'agent-quit.txt'
$script:busy = $false
$script:statusCheckRunning = $false
$script:failCount = 0

function Get-Token {
  $tokenPath = Join-Path $DataDir 'gui-token.txt'
  if (Test-Path $tokenPath) {
    try { return (Get-Content $tokenPath -Raw -ErrorAction Stop).Trim() } catch { return '' }
  }
  return ''
}
function Get-GuiUrl($hash) {
  return "http://127.0.0.1:18182/?t=$(Get-Token)$hash"
}
function Open-AppWindow($hash) {
  $url = Get-GuiUrl $hash
  $browsers = @(
    'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Google\Chrome\Application\chrome.exe',
    'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  )
  foreach ($b in $browsers) {
    if (Test-Path $b) {
      Start-Process $b -ArgumentList "--app=$url", '--window-size=1280,860', '--start-maximized'
      return
    }
  }
  Start-Process $url
}

function Get-AgentExePath {
  # Never trust a hardcoded/old folder: the scheduled task action is
  # the installed truth, then the uninstall registration, then this
  # script's own folder. The file must exist to be used.
  try {
    $task = Get-ScheduledTask -TaskName 'ZillBill Print Agent' -ErrorAction Stop
    foreach ($action in @($task.Actions)) {
      $execute = "$($action.Execute)".Trim('"')
      if ($execute -and (Test-Path $execute)) { return $execute }
    }
  } catch { }
  foreach ($key in @(
      'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F9E3A64-4B1B-4F3C-9E88-7C5D2A9B1E42}_is1',
      'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F9E3A64-4B1B-4F3C-9E88-7C5D2A9B1E42}_is1')) {
    try {
      $location = (Get-ItemProperty $key -ErrorAction Stop).InstallLocation
      if ($location) {
        $candidate = Join-Path $location 'zillbill-print-agent.exe'
        if (Test-Path $candidate) { return $candidate }
      }
    } catch { }
  }
  $local = Join-Path $InstallDir 'zillbill-print-agent.exe'
  if (Test-Path $local) { return $local }
  return $null
}

function Get-AgentProcesses {
  # Verified agent processes only: exact name and a path that is the
  # resolved installed exe (or the known install-folder shape). A
  # same-name process from another folder is not ours to stop.
  $exePath = Get-AgentExePath
  $result = @()
  foreach ($proc in Get-Process -Name 'zillbill-print-agent' -ErrorAction SilentlyContinue) {
    $path = $null
    try { $path = $proc.Path } catch { }
    $verified = $false
    if ($path) {
      if ($exePath -and $path -eq $exePath) { $verified = $true }
      elseif ($path -like '*\ZillBillPrintAgent\zillbill-print-agent.exe' -or
              $path -like '*\ZillBill Print Agent\zillbill-print-agent.exe') { $verified = $true }
    }
    $result += [pscustomobject]@{ Process = $proc; Path = $path; Verified = $verified }
  }
  return $result
}

function Load-Icon($name) {
  $path = Join-Path $InstallDir $name
  if (Test-Path $path) {
    try { return New-Object System.Drawing.Icon($path) } catch { }
  }
  $exe = Get-AgentExePath
  if ($exe) {
    try { return [System.Drawing.Icon]::ExtractAssociatedIcon($exe) } catch { }
  }
  return [System.Drawing.SystemIcons]::Application
}
$iconGreen = Load-Icon 'zillbill-green.ico'
$iconAmber = Load-Icon 'zillbill-amber.ico'
$iconRed   = Load-Icon 'zillbill-red.ico'

$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = $iconAmber
$notify.Text = 'ZillBill Print Agent - checking...'
$notify.Visible = $true

function Set-TrayText($tooltip, $statusText) {
  # NotifyIcon.Text throws over 63 characters; truncate, never throw.
  if ($tooltip.Length -gt 63) { $tooltip = $tooltip.Substring(0, 63) }
  try { $notify.Text = $tooltip } catch { }
  $statusItem.Text = $statusText
}

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$statusItem = $menu.Items.Add('Checking...')
$statusItem.Enabled = $false
[void]$menu.Items.Add('-')
$openItem = $menu.Items.Add('Open ZillBill Print Agent')
$settingsItem = $menu.Items.Add('Printer Settings')
$testMenu = New-Object System.Windows.Forms.ToolStripMenuItem('Test Print')
$testBill = $testMenu.DropDownItems.Add('Bill Printer')
$testKot1 = $testMenu.DropDownItems.Add('Kitchen 1 KOT Printer')
$testKot2 = $testMenu.DropDownItems.Add('Kitchen 2 KOT Printer')
[void]$menu.Items.Add($testMenu)
$updateItem = $menu.Items.Add('Check for Updates')
[void]$menu.Items.Add('-')
$restartItem = $menu.Items.Add('Restart Agent')
$quitItem = $menu.Items.Add('Quit')
$notify.ContextMenuStrip = $menu

function Set-Busy($value) {
  $script:busy = $value
  foreach ($item in @($testMenu, $updateItem, $restartItem, $quitItem)) {
    $item.Enabled = -not $value
  }
}

function Invoke-AgentApi($path, $body, $timeoutSec = 30) {
  try {
    $headers = @{ 'x-zb-gui-token' = (Get-Token) }
    return Invoke-RestMethod -Uri "http://127.0.0.1:18182$path" -Method Post `
      -Headers $headers -ContentType 'application/json' `
      -Body ($body | ConvertTo-Json -Compress) -TimeoutSec $timeoutSec
  } catch {
    return $null
  }
}

function Test-AgentHttp {
  # Returns @{ Ok; StatusCode } so callers can tell "process down"
  # apart from "process up but token rejected / busy".
  try {
    $headers = @{ 'x-zb-gui-token' = (Get-Token) }
    $null = Invoke-RestMethod -Uri 'http://127.0.0.1:18182/api/status' `
      -Headers $headers -TimeoutSec 4
    return @{ Ok = $true; StatusCode = 200 }
  } catch {
    $code = 0
    try { $code = [int]$_.Exception.Response.StatusCode } catch { }
    return @{ Ok = $false; StatusCode = $code }
  }
}

function Wait-AgentHealthy($timeoutSec) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    [System.Windows.Forms.Application]::DoEvents()
    if ((Test-AgentHttp).Ok) { return $true }
    Start-Sleep -Milliseconds 700
  }
  return $false
}

function Stop-AgentGracefully {
  # Close-window first, wait, force only verified agent PIDs as the
  # last resort. Returns $true when no verified process remains.
  $entries = @(Get-AgentProcesses | Where-Object { $_.Verified })
  $windowClosed = $false
  foreach ($entry in $entries) {
    try { if ($entry.Process.CloseMainWindow()) { $windowClosed = $true } } catch { }
  }
  # A service process has no window to close; services were already
  # stopped through the API, so a short wait is enough before the
  # last-resort force of verified PIDs only.
  $deadline = (Get-Date).AddSeconds($(if ($windowClosed) { 8 } else { 2 }))
  while ((Get-Date) -lt $deadline) {
    [System.Windows.Forms.Application]::DoEvents()
    if (@($entries | Where-Object { -not $_.Process.HasExited }).Count -eq 0) { return $true }
    Start-Sleep -Milliseconds 400
  }
  foreach ($entry in $entries) {
    if (-not $entry.Process.HasExited) {
      Stop-Process -Id $entry.Process.Id -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Milliseconds 800
  return (@(Get-AgentProcesses | Where-Object { $_.Verified }).Count -eq 0)
}

function Start-Agent {
  if (Test-Path $QuitFlag) { Remove-Item $QuitFlag -Force -ErrorAction SilentlyContinue }
  try {
    Start-ScheduledTask -TaskName 'ZillBill Print Agent' -ErrorAction Stop
    return $true
  } catch { }
  $exe = Get-AgentExePath
  if ($exe) {
    try {
      Start-Process $exe -ArgumentList '--service' `
        -WorkingDirectory (Split-Path $exe -Parent) -WindowStyle Hidden
      return $true
    } catch { }
  }
  return $false
}

function Send-TestPrint($target, $label) {
  if ($script:busy) { return }
  Set-Busy $true
  try {
    $notify.ShowBalloonTip(3000, 'ZillBill Print Agent', "Sending test print: $label", [System.Windows.Forms.ToolTipIcon]::Info)
    $r = Invoke-AgentApi '/api/test-print' @{ target = $target }
    if ($r -and $r.ok) {
      $notify.ShowBalloonTip(4000, 'ZillBill Print Agent', "Test print sent: $label", [System.Windows.Forms.ToolTipIcon]::Info)
    } else {
      $msg = if ($r -and $r.message) { $r.message } else { 'Test print could not be sent. Open the app and check the printer.' }
      $notify.ShowBalloonTip(6000, 'ZillBill Print Agent', $msg, [System.Windows.Forms.ToolTipIcon]::Warning)
    }
  } finally { Set-Busy $false }
}

$openItem.add_Click({ Open-AppWindow '' })
$settingsItem.add_Click({ Open-AppWindow '#settings' })
$notify.add_MouseClick({
  param($sender, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Open-AppWindow '' }
})
$testBill.add_Click({ Send-TestPrint 'BILL' 'Bill Printer' })
$testKot1.add_Click({ Send-TestPrint 'KOT1' 'Kitchen 1 KOT Printer' })
$testKot2.add_Click({ Send-TestPrint 'KOT2' 'Kitchen 2 KOT Printer' })

$updateItem.add_Click({
  if ($script:busy) { return }
  Set-Busy $true
  try {
    # The check runs inside the agent with its own token; the tray
    # never downloads or runs an installer itself. Download/install
    # in the app window, where SHA-256 verification happens.
    $notify.ShowBalloonTip(3000, 'ZillBill Print Agent', 'Checking for updates...', [System.Windows.Forms.ToolTipIcon]::Info)
    $r = Invoke-AgentApi '/api/agent/action' @{ action = 'check-update' } 30
    if ($r -and $r.message) {
      $notify.ShowBalloonTip(6000, 'ZillBill Print Agent', $r.message, [System.Windows.Forms.ToolTipIcon]::Info)
    } else {
      $notify.ShowBalloonTip(6000, 'ZillBill Print Agent',
        'Update check could not be completed. Open the app and try from there.',
        [System.Windows.Forms.ToolTipIcon]::Warning)
    }
  } finally { Set-Busy $false }
})

$restartItem.add_Click({
  if ($script:busy) { return }
  Set-Busy $true
  try {
    $notify.ShowBalloonTip(3000, 'ZillBill Print Agent', 'Restarting the agent...', [System.Windows.Forms.ToolTipIcon]::Info)
    # Gentlest first: in-process service restart, verified by health.
    $r = Invoke-AgentApi '/api/agent/action' @{ action = 'restart' } 15
    if ($r -and $r.ok -and (Wait-AgentHealthy 15)) {
      $script:failCount = 0
      $notify.ShowBalloonTip(4000, 'ZillBill Print Agent', 'Agent restarted and answering.', [System.Windows.Forms.ToolTipIcon]::Info)
      return
    }
    # Process restart: stop services through the API first (clean
    # database close), then graceful stop of verified PIDs only,
    # start through the task, and verify it actually answers.
    $null = Invoke-AgentApi '/api/agent/action' @{ action = 'stop' } 10
    $stopped = Stop-AgentGracefully
    if (-not $stopped) {
      $notify.ShowBalloonTip(6000, 'ZillBill Print Agent',
        'The old agent process could not be stopped. Restart the computer, then open the app.',
        [System.Windows.Forms.ToolTipIcon]::Warning)
      return
    }
    if (-not (Start-Agent)) {
      $notify.ShowBalloonTip(6000, 'ZillBill Print Agent',
        'The agent could not be started. Open ZillBill Print Agent from the desktop.',
        [System.Windows.Forms.ToolTipIcon]::Warning)
      return
    }
    if (Wait-AgentHealthy 30) {
      $script:failCount = 0
      $notify.ShowBalloonTip(4000, 'ZillBill Print Agent', 'Agent restarted and answering.', [System.Windows.Forms.ToolTipIcon]::Info)
    } else {
      $notify.ShowBalloonTip(6000, 'ZillBill Print Agent',
        'The agent was started but is not answering yet. Wait a minute, then open the app.',
        [System.Windows.Forms.ToolTipIcon]::Warning)
    }
  } finally { Set-Busy $false }
})

$quitItem.add_Click({
  if ($script:busy) { return }
  $answer = [System.Windows.Forms.MessageBox]::Show(
    'Quit ZillBill Print Agent? Printing and offline orders will stop until the app is opened again.',
    'ZillBill Print Agent', [System.Windows.Forms.MessageBoxButtons]::YesNo,
    [System.Windows.Forms.MessageBoxIcon]::Warning)
  if ($answer -ne [System.Windows.Forms.DialogResult]::Yes) { return }
  Set-Busy $true
  try {
    # Quit means fully stopped: write the flag so the watchdog does
    # not restart it, stop services through the API, then close the
    # process gracefully. The desktop shortcut or Restart starts it
    # again (and clears the flag).
    try {
      New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
      Set-Content -Path $QuitFlag -Value (Get-Date -Format 'o')
    } catch { }
    $null = Invoke-AgentApi '/api/agent/action' @{ action = 'stop' } 10
    if (-not (Stop-AgentGracefully)) {
      # Do not pretend it quit: keep the tray and say so.
      if (Test-Path $QuitFlag) { Remove-Item $QuitFlag -Force -ErrorAction SilentlyContinue }
      $notify.ShowBalloonTip(6000, 'ZillBill Print Agent',
        'The agent process could not be stopped, so it is still running.',
        [System.Windows.Forms.ToolTipIcon]::Warning)
      return
    }
    $notify.Visible = $false
    $notify.Dispose()
    [System.Windows.Forms.Application]::Exit()
  } finally { Set-Busy $false }
})

# Status every 5 seconds: icon colour and tooltip tell the truth.
# Overlapping checks are impossible (guard flag), and a failed HTTP
# check is cross-checked against the process list before any
# "Not Running" claim is shown.
function Update-TrayStatus {
  if ($script:statusCheckRunning -or $script:busy) { return }
  $script:statusCheckRunning = $true
  try {
    $status = $null
    $httpCode = 0
    try {
      $headers = @{ 'x-zb-gui-token' = (Get-Token) }
      $status = Invoke-RestMethod -Uri 'http://127.0.0.1:18182/api/status' `
        -Headers $headers -TimeoutSec 4 -ErrorAction Stop
    } catch {
      $status = $null
      try { $httpCode = [int]$_.Exception.Response.StatusCode } catch { }
    }
    if (-not $status) {
      $script:failCount++
      $running = @(Get-AgentProcesses | Where-Object { $_.Verified }).Count -gt 0
      if ($httpCode -eq 401 -or $httpCode -eq 403) {
        # Process answered but rejected this profile's token: the
        # agent is running under another Windows user, or the token
        # rotated. That is not "Not Running".
        $notify.Icon = $iconAmber
        Set-TrayText 'ZillBill Print Agent - Sign-in mismatch' `
          'Agent running under another Windows user - open the app from that user, or reinstall'
        return
      }
      if ($running) {
        $notify.Icon = $iconAmber
        if ($script:failCount -ge 6) {
          Set-TrayText 'ZillBill Print Agent - Running, not answering' `
            'Agent running but not answering - Restart'
        } else {
          Set-TrayText 'ZillBill Print Agent - Checking...' 'Checking...'
        }
        return
      }
      if ($script:failCount -eq 1) {
        $notify.Icon = $iconAmber
        Set-TrayText 'ZillBill Print Agent - Checking...' 'Checking...'
      }
      if ($script:failCount -ge 2) {
        $notify.Icon = $iconRed
        Set-TrayText 'ZillBill Print Agent - Not Running' 'Not Running - Restart'
      }
      return
    }
    $script:failCount = 0
    $connected = @($status.printers | Where-Object { $_.enabled -and $_.connected }).Count
    $enabled = @($status.printers | Where-Object { $_.enabled }).Count
    # Separate states from the agent; fall back to the legacy fields
    # only when talking to an older agent without them.
    $cloudState = if ($status.states) { $status.states.cloud }
      elseif ($status.cloudConnected -eq $true) { 'CONNECTED' }
      elseif ($status.cloudConnected -eq $false) { 'OFFLINE' } else { 'CHECKING' }
    $edgeState = if ($status.states) { $status.states.edge }
      elseif ($status.edge -and $status.edge.available) { 'RUNNING' } else { 'NOT_RUNNING' }
    $syncState = if ($status.states) { $status.states.sync } else { 'SYNCED' }
    $pendingSync = if ($status.edge) { [int]$status.edge.pendingSync } else { 0 }
    $cloudText = @{ CONNECTED = 'Cloud connected'; RECONNECTING = 'Cloud reconnecting';
      OFFLINE = 'Cloud offline'; CHECKING = 'Cloud checking' }[$cloudState]
    $edgeText = @{ RUNNING = 'Edge Hub running'; NOT_RUNNING = 'Edge Hub not running';
      NOT_SET_UP = 'Edge Hub not set up' }[$edgeState]
    $syncText = @{ SYNCED = 'Sync up to date'; SYNCING = "$pendingSync syncing";
      WAITING_FOR_CLOUD = "$pendingSync waiting to sync";
      EDGE_OFF = 'Sync unavailable' }[$syncState]
    $detail = "$cloudText - Printers $connected/$enabled - $edgeText - $syncText"
    if (-not $status.enrolled) {
      $notify.Icon = $iconAmber
      Set-TrayText 'ZillBill Print Agent - Setup incomplete' 'Setup incomplete - Enroll this PC'
    } elseif ($status.running -and $cloudState -eq 'CONNECTED' -and $edgeState -eq 'RUNNING' -and $enabled -gt 0 -and $connected -eq $enabled) {
      $notify.Icon = $iconGreen
      Set-TrayText "ZillBill Print Agent - Connected ($connected/$enabled printers)" "Connected - $detail"
    } elseif ($status.running) {
      $notify.Icon = $iconAmber
      $headline = if ($status.summary -and $status.summary.title) { $status.summary.title } else { 'Check status' }
      Set-TrayText "ZillBill Print Agent - $headline" "$headline - $detail"
    } else {
      $notify.Icon = $iconAmber
      Set-TrayText 'ZillBill Print Agent - Services stopped' 'Services stopped - Restart'
    }
  } finally {
    $script:statusCheckRunning = $false
  }
}
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.add_Tick({ Update-TrayStatus })
$timer.Start()
Update-TrayStatus

[System.Windows.Forms.Application]::Run()
