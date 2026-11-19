@echo off
chcp 936 >nul
title WPS 校对助手 - 加载诊断
cd /d "%~dp0.."
echo ============================================
echo   WPS 校对助手 - 加载诊断
echo   自动：启动服务 - 重启 WPS - 检查加载请求
echo ============================================
echo.
echo 注意：本诊断会关闭并重新打开 WPS，请先保存文档。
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
"%NODE%" "deploy\verify-load.js"
echo.
echo ============================================
echo 诊断结束。请把上面的服务请求日志内容发给技术支持。
echo ============================================
pause
exit /b 0
