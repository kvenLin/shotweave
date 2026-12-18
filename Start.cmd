@echo off
setlocal
cd /d "%~dp0"
if exist "bin\node.exe" (
  "bin\node.exe" "dist\main.cjs" open
  if errorlevel 1 pause
  exit /b
)
set "PATH=%~dp0runtime;%PATH%"
node.exe -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" >nul 2>&1
if errorlevel 1 (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\prepare-runtime.ps1"
  if errorlevel 1 goto failure
)
if not exist "dist\main.cjs" (
  call npm ci
  if errorlevel 1 goto failure
  call npm run build
  if errorlevel 1 goto failure
)
node.exe "dist\main.cjs" open
if not errorlevel 1 exit /b 0
:failure
pause
exit /b 1
