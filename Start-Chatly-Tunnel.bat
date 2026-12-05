@echo off
chcp 65001 >nul
title Chatly AI - HTTPS Tunnel
cd /d "%~dp0"

where py >nul 2>nul
if errorlevel 1 (
  echo Python 3 is not installed or the py launcher is unavailable.
  echo Install Python 3, then run this file again.
  pause
  exit /b 1
)

where ssh >nul 2>nul
if errorlevel 1 (
  echo Windows OpenSSH Client was not found.
  echo Enable OpenSSH Client in Windows Optional Features.
  pause
  exit /b 1
)

if not exist "chatly-ai-proxy.py" (
  echo chatly-ai-proxy.py must be in the same folder as this file.
  pause
  exit /b 1
)

start "Chatly AI Local Proxy" cmd /k py -3 "%~dp0chatly-ai-proxy.py"
timeout /t 2 /nobreak >nul

echo.
echo Starting Pinggy HTTPS tunnel to the local proxy...
echo Keep this window and the proxy window open.
echo The HTTPS URL will appear below.
echo.
ssh -p 443 -R0:127.0.0.1:8090 free.pinggy.io

echo.
echo Tunnel stopped.
pause
