@echo off
powershell.exe -NoProfile -File "%~dp0tools\LocalSafety.ps1" Stop
if errorlevel 1 (
  pause
  exit /b 1
)
