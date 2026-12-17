@echo off
rem Double-click launcher for OxideFox on Windows. Runs OxideFox.ps1 next to
rem this file without changing the machine's PowerShell execution policy.
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0OxideFox.ps1" %*
if errorlevel 1 (
  echo.
  echo OxideFox stopped with an error. See the messages above.
  pause
)
endlocal
