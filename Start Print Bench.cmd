@echo off
title Print Bench
cd /d "%~dp0"
where node >nul 2>nul || (echo Print Bench needs Node.js 22.13 or newer. Get it from https://nodejs.org and try again. & pause & exit /b 1)
if not exist node_modules\ffmpeg-static\ffmpeg.exe (echo Setting up, this happens once... & call npm install --omit=dev || (pause & exit /b 1))
if /i not "%~1"=="quiet" start "" /min cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8484"
:run
node server.js
if %errorlevel%==2 (pause & exit /b 2)
echo Print Bench stopped. Starting it again in 5 seconds. Close this window to stop it for good.
timeout /t 5 /nobreak >nul
goto run
