@echo off
rem EquiLigne - partage avec d'autres personnes : lien HTTPS public, protege par identifiant et mot de passe.
rem Laissez la fenetre ouverte pendant le partage ; fermez-la pour l'arreter.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0partager.ps1"
echo.
pause
