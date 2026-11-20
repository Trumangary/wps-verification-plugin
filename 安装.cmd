@echo off
chcp 936 >nul
title WPS 校对助手 - 安装
cd /d "%~dp0"
setlocal

rem ============================================================
rem  安装需要写 WPS 安装目录下的 cfgs\oem.ini，必须管理员权限。
rem  未提权时自动弹出 UAC 重新以管理员身份运行本脚本。
rem  可附加参数：--key=sk-xxx  --skip-oem  --no-autostart  --dry-run
rem ============================================================

net session >nul 2>&1
if errorlevel 1 (
  echo 正在申请管理员权限…
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
  exit /b
)

set "NODE="
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
if not defined NODE (
  for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE set "NODE=%%I"
)
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE (
  for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%D\node.exe" set "NODE=%%D\node.exe"
)
if not defined NODE goto nonode

echo 运行时：%NODE%
"%NODE%" "%~dp0deploy\bootstrap.js" %*
set "RC=%ERRORLEVEL%"
echo.
if not "%RC%"=="0" echo [提示] 安装未完全成功，返回码 %RC%，请查看上方输出。
pause
exit /b %RC%

:nonode
echo.
echo [错误] 未找到 Node.js 运行时。
echo        请确认部署包内含 runtime\node.exe，或在本机安装 Node.js 18 以上版本。
echo.
pause
exit /b 1
