# ZillBill Print Agent Watchdog v1.4.0 - Windows 10, PowerShell 5.1
# Background only: restarts the agent service if it died. It NEVER opens the
# application window. The window opens only when the owner double-clicks the
# desktop shortcut or the tray icon.
# Hamesha connected (v1.4.0): watchdog kabhi haar nahi manta. Pehle
# 5 restarts/hour ke baad ruk jata tha aur Edge Hub band rehta tha;
# ab zyada restarts par sirf raftaar kam hoti hai (10 minute gap),
# band kabhi nahi hota.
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

# Tray Quit: owner ne khud band kiya hai to watchdog dobara na uthaye.
# Desktop shortcut / Restart se agent chalega aur flag khud saaf ho jayega.
if (Test-Path (Join-Path $DataDir 'agent-quit.txt')) { exit 0 }

# Only the installed exe counts. A stray old copy elsewhere is not the agent.
$running = Get-CimInstance Win32_Process -Filter "Name='zillbill-print-agent.exe'" |
  Where-Object { $_.ExecutablePath -eq $TargetExe }

if ($running) {
  # Process zinda hai lekin hang ho sakta hai (GUI page/heartbeat band).
  # Local GUI port probe karo: jawab aye (401 bhi) to healthy hai.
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
  Write-WatchdogLog 'Agent process hai lekin jawab nahi de raha (hang). Band karke dobara chala raha hun.'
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
    Write-WatchdogLog 'Agent bar bar band ho raha hai; agli koshish 10 minute baad hogi (watchdog rukega nahi).'
    exit 0
  }
  Write-WatchdogLog 'Agent bar bar band hua tha; 10 minute baad dobara chala raha hun.'
}

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$recent += $now
$recent | ForEach-Object { $_.ToString('o') } | Set-Content -Path $StateFile
Write-WatchdogLog "Agent not running. Restarting in background (attempt $($recent.Count) this hour). No window will open."
Start-Process -FilePath $TargetExe -ArgumentList '--service' -WorkingDirectory $InstallDir -WindowStyle Hidden
