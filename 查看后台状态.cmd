@echo off
chcp 936 >nul
title WPS 校对助手 - 后台状态（关闭本窗口不影响后台服务）
cd /d "%~dp0"
setlocal enabledelayedexpansion

set "NODE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"
if not exist "%NODE%" for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%D\node.exe" set "NODE=%%D\node.exe"
set "LOG=%~dp0local-service\service.log"

:loop
cls
echo ============================================================
echo   WPS 校对助手 - 后台状态（服务全程无窗口运行）
echo   Ctrl+C 或关闭本窗口即可退出查看，不影响后台服务
echo ============================================================
netstat -ano | findstr ":36666" | findstr "LISTENING" >nul 2>&1
if errorlevel 1 (echo   端口 36666：未监听 - 打开 Word 即自动启动服务) else (echo   端口 36666：监听中，服务运行正常)
echo ------------------------------------------------------------
if not exist "%LOG%" echo   （暂无日志，服务尚未运行过）
if exist "%LOG%" "%NODE%" -e "const fs=require('fs');try{const s=fs.readFileSync(process.argv[1],'utf8').replace(/\s+$/,'');const l=s.split(/\r?\n/);console.log(l.slice(-22).join('\n'))}catch(e){console.log('（读取日志失败）')}" "%LOG%"
echo.
ping -n 4 127.0.0.1 >nul
goto loop
