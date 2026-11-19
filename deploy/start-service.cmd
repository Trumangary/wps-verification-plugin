@echo off
chcp 936 >nul
title WPS 校对助手 - 本地服务
cd /d "%~dp0.."
echo ============================================
echo   WPS 校对助手 - 本地校验服务
echo ============================================
echo.
set "NODE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"
if not exist "%NODE%" goto findnode
goto nodeok
:findnode
for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%D\node.exe" set "NODE=%%D\node.exe"
if not exist "%NODE%" goto nonode
goto nodeok
:nonode
echo [错误] 未找到 Node.js 运行时。
pause
exit /b 1
:nodeok
echo [环境] Node: %NODE%
echo.
netstat -ano | findstr ":36666" | findstr "LISTENING" >nul 2>&1
if errorlevel 1 goto startsvc
goto svcok
:startsvc
echo [启动] 正在启动本地校验服务...
start "WPS校对服务" /min "%NODE%" "%CD%\local-service\server.js"
set /a N=0
:waitloop
timeout /t 1 /nobreak >nul
netstat -ano | findstr ":36666" | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 goto svcok
set /a N=%N%+1
if %N% LSS 20 goto waitloop
:svcok
echo [检测] 服务健康检查：
curl -s http://127.0.0.1:36666/ping
echo.
echo.
echo [完成] 服务就绪。请完全退出 WPS 后重新打开文档，功能区出现「校对助手」选项卡。
echo.
echo 提示：本窗口可关闭，服务在后台最小化运行。空闲 30 分钟后自动退出。
echo.
pause
exit /b 0
