@echo off
cd /d "%~dp0"
echo === Infinity Launcher Build ===
if not exist "node_modules\electron-builder" (
    echo Telepites: npm install...
    call npm.cmd install
)
echo Buildeles: InfinityLauncher.exe...
call npm.cmd run build
echo.
echo Kesz! Az exe itt talalhato: %~dp0dist\InfinityLauncher.exe
pause
