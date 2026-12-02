@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
set "MPS_NODE=node.exe"
if exist "%~dp0runtime\node.exe" set "MPS_NODE=%~dp0runtime\node.exe"
"%MPS_NODE%" -e "process.exit(Number(process.versions.node.split('.')[0]) < 22 ? 1 : 0)" >nul 2>&1
if errorlevel 1 goto missing
set "MPS_ARGS="
if /I "%~1"=="--no-open" set "MPS_ARGS=--no-open"
"%MPS_NODE%" "%~dp0publisher\server.mjs" %MPS_ARGS%
if errorlevel 1 pause
exit /b
:missing
echo This package needs Node.js 22 or newer. Use the Windows release ZIP or install Node.js LTS.
echo https://nodejs.org/en/download
pause
exit /b 1
