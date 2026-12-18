@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\connect.ps1"
if errorlevel 1 (
  echo Failed to connect. Check the message above.
  pause
  exit /b 1
)
pause
