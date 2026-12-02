@echo off
cd /d "%~dp0"
echo === Infinity Launcher Manifest Generator ===
node generate-manifest.js
echo.
pause
