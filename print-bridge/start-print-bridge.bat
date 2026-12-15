@echo off
title AKSARA Print Bridge - EPSON LX-310
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
pause
