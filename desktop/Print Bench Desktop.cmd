@echo off
title Print Bench Desktop
cd /d "%~dp0"
if not exist app\desktop\desktop.js (echo Right-click the zip file, choose Extract All, and open this from the folder that makes. & pause & exit /b 1)
where node >nul 2>nul || (echo Print Bench Desktop needs Node.js 22.13 or newer. Get it from https://nodejs.org and try again. & pause & exit /b 1)
:run
node app\desktop\desktop.js
if %errorlevel%==2 (pause & exit /b 2)
echo Print Bench Desktop stopped. Starting it again in 5 seconds. Close this window to stop it for good.
timeout /t 5 /nobreak >nul
goto run
