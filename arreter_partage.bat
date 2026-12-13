@echo off
rem EquiLigne - arreter le partage
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\arreter_partage.ps1"
echo.
pause
