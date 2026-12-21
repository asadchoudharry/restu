@echo off
setlocal
title ZillBill Print Agent Installer - Rektrs (Private) Limited
cd /d "%~dp0"
REM Self-elevate: double-click is enough, no right-click needed.
REM The check reads the real elevated token; net session is unreliable
REM under UAC filtered tokens and previously let a non-elevated window
REM continue while cleanup failed on access denied.
powershell -NoProfile -ExecutionPolicy Bypass -Command "if ((New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 0 } else { exit 1 }"
if %errorlevel% neq 0 (
  echo Requesting administrator rights...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Start-Process -FilePath '%~f0' -Verb RunAs -Wait -PassThru; exit $p.ExitCode"
  exit /b %errorlevel%
)
echo Installing ZillBill Print Agent for Windows 10...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-ZillBill-Print-Agent.ps1"
set RC=%errorlevel%
echo.
if %RC% neq 0 echo INSTALLER ENDED WITH ERROR CODE %RC%. Please photograph this window and the log file named above, and send it for support.
if %RC% equ 0 echo Installer finished. Read the final status above before closing.
pause
exit /b %RC%
