@echo off
rem EquiLigne - one-click launcher (Flask API + React build served on http://127.0.0.1:5000)
cd /d "%~dp0backend"

if not exist ".venv\Scripts\python.exe" (
  echo [1/3] Creation de l'environnement Python...
  python -m venv .venv || goto :error
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt || goto :error
)

if not exist "..\frontend\dist\index.html" (
  echo [2/3] Construction de l'interface React...
  pushd "..\frontend"
  call npm install || goto :error
  call npm run build || goto :error
  popd
)

echo [3/3] Demarrage du serveur sur http://127.0.0.1:5000  (Ctrl+C pour arreter)
start "" cmd /c "timeout /t 4 >nul & start http://127.0.0.1:5000"
".venv\Scripts\python.exe" app.py
goto :eof

:error
echo.
echo Echec du lancement. Verifiez que Python 3.11+ et Node.js 18+ sont installes.
pause
