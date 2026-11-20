@echo off
chcp 936 >nul
title WPS 校对助手 - 卸载
cd /d "%~dp0"
setlocal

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
"%NODE%" "%~dp0deploy\bootstrap.js" --uninstall %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%

:nonode
echo.
echo [错误] 未找到 Node.js 运行时，无法执行卸载脚本。
echo        可手动清理：
echo          1) 结束所有 node.exe 进程
echo          2) 删除 %%APPDATA%%\kingsoft\wps\jsaddons\jsplugins.xml 中的 wps-proofreader 节点
echo          3) 删除注册表 HKCU\Software\Microsoft\Windows\CurrentVersion\Run 下的 WPSProofreaderHost
echo          4) 删除 Startup 目录下的 wps-proofreader-host.vbs
echo.
pause
exit /b 1
