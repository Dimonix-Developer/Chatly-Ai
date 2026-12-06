@echo off
chcp 65001 >nul
setlocal
title Chatly AI - Update Search
cd /d "%~dp0"

echo ==========================================
echo       CHATLY AI - SEARCH UPDATE
echo ==========================================
echo.
echo Downloading the latest Chatly search proxy...

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/Dimonix-Developer/Chatly-Ai/main/chatly-ai-proxy.py' -OutFile (Join-Path (Get-Location) 'chatly-ai-proxy.py')"
if errorlevel 1 (
  echo [ERROR] Could not download the update.
  pause
  exit /b 1
)

echo.
echo Stopping only the local proxy on port 8090...
for /f "tokens=5" %%P in ('netstat -ano ^| findstr "127.0.0.1:8090" ^| findstr "LISTENING"') do taskkill /PID %%P /F >nul 2>nul

timeout /t 2 /nobreak >nul
echo Starting the updated local proxy...
start "Chatly AI Local Proxy" cmd /k py -3 "%~dp0chatly-ai-proxy.py"

echo.
echo Updated. The LocalTunnel window should remain open.
echo If the proxy reports that port 8090 is already in use, close its old window and run this updater again.
pause
endlocal
