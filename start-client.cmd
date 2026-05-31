@echo off
setlocal
cd /d "%~dp0"
echo Starting SharedChat Responses Proxy...
echo.
start "" powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "Start-Sleep -Seconds 1; Start-Process 'http://127.0.0.1:8787/'"
node src\server.js
echo.
echo Proxy stopped.
pause
