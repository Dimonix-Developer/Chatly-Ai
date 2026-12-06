@echo off
chcp 65001 >nul
setlocal
title Chatly AI - Cloudflare Tunnel
cd /d "%~dp0"

echo ==========================================
echo          CHATLY AI - STARTUP
echo ==========================================
echo.

where py >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python 3 or the py launcher was not found.
  echo Install Python 3 and try again.
  pause
  exit /b 1
)

if not exist "%~dp0chatly-ai-proxy.py" (
  echo [ERROR] chatly-ai-proxy.py is missing.
  pause
  exit /b 1
)

if not exist "%~dp0cloudflared.exe" (
  echo [ERROR] cloudflared.exe is missing.
  echo Download the Windows AMD64 version from:
  echo https://github.com/cloudflare/cloudflared/releases/latest
  echo Rename it to cloudflared.exe and put it next to this BAT file.
  pause
  exit /b 1
)

if exist "%~dp0Start-Chatly-Model-Server.bat" (
  echo [1/3] Starting Chatly model switcher...
  start "Chatly AI Model Server" "%~dp0Start-Chatly-Model-Server.bat"
  timeout /t 3 /nobreak >nul
) else (
  echo [INFO] Model-server launcher not found. Start your model server separately.
)

echo [2/3] Starting local Chatly proxy...
start "Chatly AI Local Proxy" cmd /k py -3 "%~dp0chatly-ai-proxy.py"
timeout /t 3 /nobreak >nul

echo [3/3] Starting Cloudflare Quick Tunnel...
echo.
echo Wait for a URL ending in trycloudflare.com.
echo Keep all Chatly AI windows open while using the service.
echo Press Ctrl+C in this window to stop the tunnel.
echo.
"%~dp0cloudflared.exe" tunnel --protocol http2 --url http://127.0.0.1:8090

echo.
echo Cloudflare Tunnel stopped.
pause
endlocal
