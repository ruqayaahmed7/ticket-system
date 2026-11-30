@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed.
  echo  Download the LTS version from https://nodejs.org then run this file again.
  echo.
  pause
  exit /b 1
)
rem First run only: add the 4 test employees
if not exist "data\helpdesk.db" node --no-warnings src\demo.js
echo.
echo Helpdesk is running on http://localhost:3000  (close this window to stop)
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node --no-warnings src\server.js
pause
