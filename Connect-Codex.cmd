@echo off
setlocal
cd /d "%~dp0"
where codex >nul 2>&1
if errorlevel 1 (
  echo Install Codex CLI or use the manual configuration in README.md.
  pause
  exit /b 1
)
if not exist "dist\main.cjs" call Start.cmd
if not exist "dist\main.cjs" exit /b 1
call codex mcp get shotweave >nul 2>&1
if not errorlevel 1 (
  echo A server named shotweave is already configured. It has not been changed.
  call codex mcp get shotweave
  pause
  exit /b 0
)
set "NODE_PATH_EXE=%~dp0bin\node.exe"
if exist "%~dp0runtime\node.exe" set "NODE_PATH_EXE=%~dp0runtime\node.exe"
if not exist "%NODE_PATH_EXE%" for %%I in (node.exe) do set "NODE_PATH_EXE=%%~$PATH:I"
call codex mcp add shotweave -- "%NODE_PATH_EXE%" "%~dp0dist\main.cjs" mcp
if not errorlevel 1 echo ShotWeave registered. Start a new Codex conversation.
pause
