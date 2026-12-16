@echo off
chcp 65001 >nul
title Chatly AI - Model Server
set "CHATLY_SCRIPT=%~dp0Chatly-Model-Server.ps1"
echo Updating Chatly AI local model launcher...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; try { Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/Dimonix-Developer/Chatly-Ai/main/Chatly-Model-Server.ps1' -OutFile $env:CHATLY_SCRIPT; & $env:CHATLY_SCRIPT } catch { Write-Host ('Не удалось обновить или запустить сервер: ' + $_.Exception.Message) -ForegroundColor Red; Read-Host 'Нажми Enter, чтобы закрыть' }"
