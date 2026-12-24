@echo off
echo =========================================
echo    QuizMaster - Pornire aplicatie
echo =========================================

:: Check if Node.js is installed
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo EROARE: Node.js nu este instalat!
    echo Descarca de la: https://nodejs.org
    pause
    exit /b 1
)

:: Install dependencies if needed
set NEED_INSTALL=0
if not exist "node_modules\pyodide" set NEED_INSTALL=1
if not exist "node_modules\mssql" set NEED_INSTALL=1
if %NEED_INSTALL%==1 (
    echo Instalare dependente...
    call npm install
    if %ERRORLEVEL% NEQ 0 (
        echo EROARE la instalare!
        pause
        exit /b 1
    )
)

echo.
echo Pornire server...
echo Profesor : http://localhost:3000/teacher.html
echo Elevi    : http://localhost:3000/student.html
echo (Daca portul 3000 este blocat, serverul alege singur altul - adresa exacta apare mai jos.)
echo.
echo Apasa CTRL+C pentru a opri serverul.
echo =========================================

node server.js
if errorlevel 1 pause
