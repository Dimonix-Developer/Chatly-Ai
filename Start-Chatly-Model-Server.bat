@echo off
chcp 65001 >nul
title Chatly AI - Model Switcher
cd /d "%~dp0"
powershell.exe -NoProfile -Command "Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File ""%~dp0Chatly-Model-Server.ps1""'"
