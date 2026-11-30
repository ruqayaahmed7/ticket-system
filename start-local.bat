@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed. Download the LTS version from https://nodejs.org
  echo.
  pause
  exit /b 1
)
rem Local only: reachable from THIS computer only (http://localhost:3000), whatever the network IP is.
set HOST=127.0.0.1
if not exist "data\helpdesk.db" node --no-warnings src\demo.js
echo.
echo Helpdesk (local only) on http://localhost:3000  (close this window to stop)
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node --no-warnings src\server.js
pause
