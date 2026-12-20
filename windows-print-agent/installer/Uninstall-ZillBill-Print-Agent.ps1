# ZillBill Print Agent - Uninstall ALL versions (owner/admin only)
# Windows 10, PowerShell 5.1. Publisher: Rektrs (Private) Limited
# Removes every agent task, watchdog, tray, shortcut, auto-start entry,
# firewall rule and install folder. Enrollment config is backed up to the
# Desktop first (ZillBill-Agent-Config-Backup).
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$check = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $check.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  exit 0
}
$ErrorActionPreference = 'SilentlyContinue'
$cleanupScript = Join-Path $PSScriptRoot 'Cleanup-Old-ZillBill-Agent.ps1'
if (Test-Path $cleanupScript) {
  . $cleanupScript
  $backup = Join-Path ([Environment]::GetFolderPath('Desktop')) 'ZillBill-Agent-Config-Backup'
  Remove-AllOldZillBillAgent -BackupDir $backup
  Write-Host 'ZillBill Print Agent fully uninstalled (all versions).'
  Write-Host "Enrollment backup is on the Desktop: $backup"
} else {
  Write-Host 'Cleanup-Old-ZillBill-Agent.ps1 is missing next to this file.'
  Write-Host 'Run the uninstaller from the extracted installer package instead.'
}
Read-Host 'Press Enter to close'
