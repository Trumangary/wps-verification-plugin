@echo off
title WPS Proofreader - Sync to Gitee
cd /d "%~dp0"
set "NODE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"
if not exist "%NODE%" goto findnode
goto run
:findnode
for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%D\node.exe" set "NODE=%%D\node.exe"
if not exist "%NODE%" goto nonode
goto run
:nonode
echo [ERROR] Node.js runtime not found.
pause
exit /b 1
:run
"%NODE%" "%CD%\deploy\sync-repo.js"
echo.
pause
