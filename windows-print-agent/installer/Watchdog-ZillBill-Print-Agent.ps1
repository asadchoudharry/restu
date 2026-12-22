# ZillBill Print Agent Watchdog v1.5.5 - Windows 10, PowerShell 5.1
# Background only: restarts the agent service if it died. It NEVER opens the
# application window. The window opens only when the owner double-clicks the
# desktop shortcut or the tray icon.
# Always connected (v1.5.0): the watchdog never gives up. It previously
# stopped after 5 restarts per hour and the Edge Hub stayed down; now
# repeated restarts only slow down (10-minute gap) and never stop.
$ErrorActionPreference = 'SilentlyContinue'
$InstallDir = Join-Path $env:ProgramFiles 'ZillBillPrintAgent'
$TargetExe = Join-Path $InstallDir 'zillbill-print-agent.exe'
$DataDir = Join-Path $env:LOCALAPPDATA 'ZillBillPrintAgent'
$StateFile = Join-Path $DataDir 'watchdog-restarts.txt'
$LogFile = Join-Path $DataDir 'watchdog.log'

function Write-WatchdogLog($msg) {
  try {
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    Add-Content -Path $LogFile -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $msg"
  } catch { }
}

if (-not (Test-Path $TargetExe)) { exit 0 }

# Tray Quit: if the owner stopped the agent deliberately, the watchdog
# must not restart it. Starting from the shortcut clears the flag.
if (Test-Path (Join-Path $DataDir 'agent-quit.txt')) { exit 0 }

# Only the installed exe counts. A stray old copy elsewhere is not the agent.
$running = Get-CimInstance Win32_Process -Filter "Name='zillbill-print-agent.exe'" |
  Where-Object { $_.ExecutablePath -eq $TargetExe }

if ($running) {
  # The process may be alive but hung (GUI page and heartbeat down).
  # Probe the local GUI port: any response, including 401, is healthy.
  $healthy = $false
  try {
    $req = [System.Net.WebRequest]::Create('http://127.0.0.1:18182/')
    $req.Timeout = 3000
    $resp = $req.GetResponse(); $resp.Close(); $healthy = $true
  } catch [System.Net.WebException] {
    if ($_.Exception.Response) { $healthy = $true }
  } catch { }
  if ($healthy) {
    if (Test-Path $StateFile) { Remove-Item $StateFile -Force }
    exit 0
  }
  Write-WatchdogLog 'Agent process is not responding. Restarting it.'
  $running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}

# Count restarts in the last hour.
$now = Get-Date
$recent = @()
if (Test-Path $StateFile) {
  $recent = Get-Content $StateFile | ForEach-Object {
    try { [DateTime]::Parse($_) } catch { }
  } | Where-Object { $_ -and ($now - $_).TotalMinutes -lt 60 }
}
if ($recent.Count -ge 5) {
  $lastRestart = ($recent | Measure-Object -Maximum).Maximum
  if (($now - $lastRestart).TotalMinutes -lt 10) {
    Write-WatchdogLog 'Agent keeps stopping; next attempt in 10 minutes (the watchdog will not give up).'
    exit 0
  }
  Write-WatchdogLog 'Agent had stopped repeatedly; restarting after the 10-minute pause.'
}

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$recent += $now
$recent | ForEach-Object { $_.ToString('o') } | Set-Content -Path $StateFile
Write-WatchdogLog "Agent not running. Restarting in background (attempt $($recent.Count) this hour). No window will open."
Start-Process -FilePath $TargetExe -ArgumentList '--service' -WorkingDirectory $InstallDir -WindowStyle Hidden
