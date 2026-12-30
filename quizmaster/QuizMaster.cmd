@echo off
:: QuizMaster - un singur lansator pentru modurile start / clasa / online / online zrok
:: Dublu-click: alegi modul cu 1, 2, 3 sau 7. Optiunea 4 activeaza butoanele din pagina web (GitHub Pages).
setlocal
cd /d "%~dp0"
title QuizMaster
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "QML=%~dp0launcher\qm-launch.ps1"
if not exist "%QML%" (
  echo EROARE: lipseste fisierul launcher\qm-launch.ps1 din folderul aplicatiei.
  pause
  exit /b 1
)

:menu
cls
set "ST=off"
for /f "usebackq delims=" %%s in (`%PS% -NoProfile -ExecutionPolicy Bypass -File "%QML%" -Status`) do set "ST=%%s"
set "SY=off"
if exist "%~dp0data\.git" set "SY=on"
echo =========================================================
echo    QuizMaster - alege cum pornesti aplicatia
echo =========================================================
echo.
echo    1   Doar pe acest calculator     - pregatesti teste
echo    2   Clasa - retea locala / Wi-Fi - elevii din aceeasi retea
echo    3   Online - de oriunde          - link Cloudflare pentru elevi
echo    7   Online zrok - de oriunde     - link zrok, acelasi la fiecare pornire
echo.
echo    4   Activeaza butoanele din pagina web pe acest calculator
echo    5   Dezactiveaza butoanele din pagina web
echo    6   Sincronizeaza datele intre calculatoare - depozit GitHub privat
echo    0   Iesire
echo.
if /i "%ST%"=="on" echo    Pagina web: butoanele sunt ACTIVE si pornesc aplicatia din acest folder.
if /i "%ST%"=="off" echo    Pagina web: butoanele nu sunt active pe acest calculator - alege 4.
if /i "%ST%"=="other" echo    Pagina web: butoanele pornesc ALT folder QuizMaster - alege 4 ca sa foloseasca acest folder.
if /i "%SY%"=="on" echo    Datele: se sincronizeaza cu GitHub la fiecare pornire si oprire.
if /i "%SY%"=="off" echo    Datele: doar pe acest calculator - alege 6 ca sa le ai pe toate calculatoarele.
echo.
choice /c 12345607 /n /m "Alege 1, 2, 3 sau 7 pentru pornire (4, 5, 6 sau 0): "
set "K=%errorlevel%"
if "%K%"=="1" set "MODE=local"& goto run
if "%K%"=="2" set "MODE=clasa"& goto run
if "%K%"=="3" set "MODE=online"& goto run
if "%K%"=="4" goto install
if "%K%"=="5" goto uninstall
if "%K%"=="6" goto sync
if "%K%"=="8" set "MODE=zrok"& goto run
exit /b 0

:run
:: serverul porneste in fereastra lui; meniul se inchide
start "" %PS% -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%QML%" -Mode %MODE% -NoConfirm
exit /b 0

:install
%PS% -NoProfile -ExecutionPolicy Bypass -File "%QML%" -Install >nul
if errorlevel 1 (
  echo Nu am putut activa butoanele din pagina web.
  pause
  goto menu
)
echo.
echo Gata! Butoanele din pagina web pornesc acum QuizMaster din folderul:
echo    %~dp0
echo.
echo La primul clic, browserul intreaba daca deschide QuizMaster:
echo bifeaza "Permite intotdeauna" pentru pagina ta si alege Deschide.
echo Daca muti folderul aplicatiei, ruleaza din nou QuizMaster.cmd si alege 4.
echo.
pause
goto menu

:sync
%PS% -NoProfile -ExecutionPolicy Bypass -File "%QML%" -SetupSync
echo.
pause
goto menu

:uninstall
%PS% -NoProfile -ExecutionPolicy Bypass -File "%QML%" -Uninstall >nul
echo.
echo Butoanele din pagina web nu mai pornesc nimic pe acest calculator.
echo.
pause
goto menu
