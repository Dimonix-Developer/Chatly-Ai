@echo off
chcp 65001 >nul
title Chatly AI - Model Server
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Chatly-Model-Server.ps1"
