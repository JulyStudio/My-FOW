@echo off
setlocal
cd /d "%~dp0"

wscript.exe //nologo "%~dp0scripts\\launch-fow-map.vbs"
exit /b 0
