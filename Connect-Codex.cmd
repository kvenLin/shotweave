@echo off
setlocal
cd /d "%~dp0"
echo Optional one-time Codex grant for ShotWeave. Applies to future chats.
echo Includes reading, editing, media import, generation and cancelling AI jobs.
echo Model installation and film export will still ask. N keeps current settings.
choice /C YN /M "Authorize creative tools"
set "grant="
if "%errorlevel%"=="1" set "grant=-AuthorizeCreation"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\connect.ps1" %grant%
if errorlevel 1 (
  echo Failed to connect. Check the message above.
  pause
  exit /b 1
)
pause
