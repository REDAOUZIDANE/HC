@echo off
rem EquiLigne - lien permanent GitHub (a lancer une seule fois)
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0lien_permanent.ps1"
echo.
pause
