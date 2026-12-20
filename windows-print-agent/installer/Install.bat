@echo off
setlocal
title ZillBill Print Agent Installer - Rektrs (Private) Limited
cd /d "%~dp0"
REM Self-elevate: double-click is enough, no right-click needed.
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Requesting administrator rights...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
echo Installing ZillBill Print Agent for Windows 10...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-ZillBill-Print-Agent.ps1"
set RC=%errorlevel%
echo.
if %RC% neq 0 echo INSTALLER ENDED WITH ERROR CODE %RC%. Please photograph this window and the log file named above, and send it for support.
if %RC% equ 0 echo Installer finished. Read the final status above before closing.
pause
exit /b %RC%
