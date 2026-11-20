@echo off
chcp 936 >nul
title WPS 校对助手 - 后台状态（关闭本窗口不影响后台服务）
cd /d "%~dp0"
setlocal enabledelayedexpansion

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

set "LOG=%~dp0local-service\service.log"
set "AUTO=%~dp0local-service\autostart.txt"
set "LOCK=%~dp0local-service\host.lock"

:loop
cls
echo ============================================================
echo   WPS 校对助手 - 后台状态（服务全程无窗口运行）
echo   Ctrl+C 或关闭本窗口即可退出查看，不影响后台服务
echo ============================================================
netstat -ano | findstr ":36666" | findstr "LISTENING" >nul 2>&1
if errorlevel 1 (echo   本地服务：未运行 —— 双击 静默启动.vbs 拉起) else (echo   本地服务：运行中（端口 36666）)
set "HPID="
if exist "%LOCK%" set /p HPID=<"%LOCK%"
if not defined HPID (echo   常驻宿主：未运行) else (
  tasklist /FI "PID eq !HPID!" /NH 2>nul | findstr "node.exe" >nul && (echo   常驻宿主：运行中（PID !HPID!）) || (echo   常驻宿主：未运行（锁文件残留）)
)
echo ------------------------------------------------------------
if exist "%AUTO%" (type "%AUTO%") else (echo   开机自启：未注册（双击 安装.cmd 或 静默启动.vbs）)
echo ------------------------------------------------------------
if not exist "%LOG%" echo   （暂无日志，服务尚未运行过）
if exist "%LOG%" if defined NODE "%NODE%" -e "const fs=require('fs');try{const s=fs.readFileSync(process.argv[1],'utf8').replace(/\s+$/,'');const l=s.split(/\r?\n/);console.log(l.slice(-18).join('\n'))}catch(e){console.log('（读取日志失败）')}" "%LOG%"
echo.
ping -n 4 127.0.0.1 >nul
goto loop
