@echo off
cd /d "%~dp0"
echo Starting CHT-1 local gateway...
py -3 cht1_server.py
if errorlevel 1 (
  echo.
  echo Could not start CHT-1. Make sure Python 3 is installed.
  pause
)
