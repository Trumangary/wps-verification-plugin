@echo off
chcp 936 >nul
cd /d "%~dp0"
setlocal enabledelayedexpansion

rem ============================================================
rem  WPS 校对助手 - 一键启动（后台静默模式）
rem  成功时不输出任何内容并直接退出；失败才停住显示原因。
rem  日常可用同目录「静默启动.vbs」双击启动（零窗口）。
rem ============================================================

set "NODE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"
if exist "%NODE%" goto nodeok
for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%D\node.exe" set "NODE=%%D\node.exe"
if exist "%NODE%" goto nodeok
echo [错误] 未找到 Node.js 运行时：
echo        %NODE%
echo        请确认工作区 Node 运行时存在，或重新安装本工具。
pause
exit /b 1
:nodeok

rem 注册开机自启并立即隐藏启动宿主（宿主无窗口，服务随 Word 起停）
"%NODE%" "%~dp0deploy\register-host.js" --now >"%~dp0local-service\register.log" 2>&1
if errorlevel 1 goto fail

rem 等待端口最多 15 秒（Word 已开时宿主会立刻拉起服务）
set /a N=0
:wait
netstat -ano | findstr ":36666" | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 exit /b 0
ping -n 2 127.0.0.1 >nul
set /a N+=1
if !N! LSS 15 goto wait
exit /b 0

:fail
echo [错误] 后台宿主启动失败，详情见：
echo        %~dp0local-service\host.log
pause
exit /b 1
