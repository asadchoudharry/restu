# ZillBill Print Agent - System Tray v1.4.2 (Windows 10, PowerShell 5.1)
# Publisher: Rektrs (Private) Limited
# The tray is only an icon with options; the real app is the full desktop
# window. Icon colour tells the truth:
#   green = enrolled, cloud connected, every enabled printer connected
#   amber = setup incomplete, running locally, or a printer is missing
#   red   = agent stopped or not responding
# Left-click opens the full app window. Right-click: Open, Printer
# Settings, Test Print, Restart, Quit. Closing the window keeps the app
# running in the tray; auto-start is the scheduled task at sign-in.
$ErrorActionPreference = 'SilentlyContinue'

$mutex = New-Object System.Threading.Mutex($false, 'ZillBillPrintAgentTray')
try { if (-not $mutex.WaitOne(0)) { exit 0 } }
catch [System.Threading.AbandonedMutexException] { }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$InstallDir = $PSScriptRoot
$DataDir = Join-Path $env:LOCALAPPDATA 'ZillBillPrintAgent'
$QuitFlag = Join-Path $DataDir 'agent-quit.txt'

function Get-Token {
  $tokenPath = Join-Path $DataDir 'gui-token.txt'
  if (Test-Path $tokenPath) { return (Get-Content $tokenPath -Raw).Trim() }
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
function Load-Icon($name) {
  $path = Join-Path $InstallDir $name
  if (Test-Path $path) {
    try { return New-Object System.Drawing.Icon($path) } catch { }
  }
  $exe = Join-Path $InstallDir 'zillbill-print-agent.exe'
  if (Test-Path $exe) {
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
[void]$menu.Items.Add('-')
$restartItem = $menu.Items.Add('Restart Agent')
$quitItem = $menu.Items.Add('Quit')
$notify.ContextMenuStrip = $menu

function Invoke-AgentApi($path, $body) {
  try {
    $headers = @{ 'x-zb-gui-token' = (Get-Token) }
    return Invoke-RestMethod -Uri "http://127.0.0.1:18182$path" -Method Post `
      -Headers $headers -ContentType 'application/json' `
      -Body ($body | ConvertTo-Json -Compress) -TimeoutSec 30
  } catch {
    return $null
  }
}
function Send-TestPrint($target, $label) {
  $notify.ShowBalloonTip(3000, 'ZillBill Print Agent', "Sending test print: $label", [System.Windows.Forms.ToolTipIcon]::Info)
  $r = Invoke-AgentApi '/api/test-print' @{ target = $target }
  if ($r -and $r.ok) {
    $notify.ShowBalloonTip(4000, 'ZillBill Print Agent', "Test print sent: $label", [System.Windows.Forms.ToolTipIcon]::Info)
  } else {
    $msg = if ($r -and $r.message) { $r.message } else { 'Test print could not be sent. Open the app and check the printer.' }
    $notify.ShowBalloonTip(6000, 'ZillBill Print Agent', $msg, [System.Windows.Forms.ToolTipIcon]::Warning)
  }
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
$restartItem.add_Click({
  if (Test-Path $QuitFlag) { Remove-Item $QuitFlag -Force -ErrorAction SilentlyContinue }
  Stop-Process -Name 'zillbill-print-agent' -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 800
  try { Start-ScheduledTask -TaskName 'ZillBill Print Agent' } catch {
    $exe = Join-Path $InstallDir 'zillbill-print-agent.exe'
    if (Test-Path $exe) { Start-Process $exe -ArgumentList '--service' -WorkingDirectory $InstallDir -WindowStyle Hidden }
  }
  $notify.ShowBalloonTip(3000, 'ZillBill Print Agent', 'Restarting the agent...', [System.Windows.Forms.ToolTipIcon]::Info)
})
$quitItem.add_Click({
  $answer = [System.Windows.Forms.MessageBox]::Show(
    'Quit ZillBill Print Agent? Printing and offline orders will stop until the app is opened again.',
    'ZillBill Print Agent', [System.Windows.Forms.MessageBoxButtons]::YesNo,
    [System.Windows.Forms.MessageBoxIcon]::Warning)
  if ($answer -ne [System.Windows.Forms.DialogResult]::Yes) { return }
  # Quit means fully stopped: write the flag so the watchdog does not
  # restart it. The desktop shortcut or Restart starts it again.
  try {
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    Set-Content -Path $QuitFlag -Value (Get-Date -Format 'o')
  } catch { }
  Stop-Process -Name 'zillbill-print-agent' -Force -ErrorAction SilentlyContinue
  $notify.Visible = $false
  $notify.Dispose()
  [System.Windows.Forms.Application]::Exit()
})

# Status every 5 seconds: icon colour and tooltip tell the truth.
# One missed reply shows amber (checking); two in a row show red.
$script:failCount = 0
function Update-TrayStatus {
  $status = $null
  try {
    $headers = @{ 'x-zb-gui-token' = (Get-Token) }
    $status = Invoke-RestMethod -Uri 'http://127.0.0.1:18182/api/status' `
      -Headers $headers -TimeoutSec 4
  } catch { $status = $null }
  if (-not $status) {
    $script:failCount++
    if ($script:failCount -eq 1) {
      $notify.Icon = $iconAmber
      $notify.Text = 'ZillBill Print Agent - Checking...'
      $statusItem.Text = 'Checking...'
    }
    if ($script:failCount -ge 2) {
      $notify.Icon = $iconRed
      $notify.Text = 'ZillBill Print Agent - Not Running'
      $statusItem.Text = 'Not Running - Restart'
    }
    return
  }
  $script:failCount = 0
  $connected = @($status.printers | Where-Object { $_.enabled -and $_.connected }).Count
  $enabled = @($status.printers | Where-Object { $_.enabled }).Count
  if (-not $status.enrolled) {
    $notify.Icon = $iconAmber
    $notify.Text = 'ZillBill Print Agent - Setup incomplete'
    $statusItem.Text = 'Setup incomplete - Enroll this PC'
  } elseif ($status.running -and $status.cloudConnected -eq $true -and $enabled -gt 0 -and $connected -eq $enabled) {
    $notify.Icon = $iconGreen
    $notify.Text = "ZillBill Print Agent - Connected ($connected/$enabled printers)"
    $statusItem.Text = "Connected - $connected/$enabled printers"
  } elseif ($status.running) {
    $notify.Icon = $iconAmber
    $why = if ($connected -lt $enabled) { "Check printer ($connected/$enabled connected)" } else { 'Cloud offline, running locally' }
    $notify.Text = "ZillBill Print Agent - $why"
    $statusItem.Text = $why
  } else {
    $notify.Icon = $iconRed
    $notify.Text = 'ZillBill Print Agent - Not Running'
    $statusItem.Text = 'Not Running - Restart'
  }
}
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.add_Tick({ Update-TrayStatus })
$timer.Start()
Update-TrayStatus

[System.Windows.Forms.Application]::Run()
