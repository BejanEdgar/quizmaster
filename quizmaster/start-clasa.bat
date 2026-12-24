@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo EROARE: Node.js nu este instalat. Descarca de la https://nodejs.org
  pause
  exit /b 1
)
node online.js --local
if errorlevel 1 pause
