@echo off
chcp 936 >nul
title WPS 校对助手 - 一键启动
cd /d "%~dp0"
echo ============================================
echo   WPS 校对助手 - 一键启动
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

echo [1/2] 启动本地校验服务...
set "SVCVER="
for /f "usebackq tokens=*" %%V in (`curl -s http://127.0.0.1:36666/ping`) do set "SVCVER=%%V"
echo %SVCVER% | findstr "1.4.0" >nul
if not errorlevel 1 goto svcok
echo       Old service detected, restarting...
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":36666" ^| findstr "LISTENING"') do taskkill /f /pid %%P >nul 2>&1
timeout /t 1 /nobreak >nul
:startsvc
set "HTTP_PROXY="
set "HTTPS_PROXY="
set "http_proxy="
set "https_proxy="
set "ALL_PROXY="
set "all_proxy="
start "WPS校对服务" /min "%NODE%" "%CD%\local-service\server.js"
set /a N=0
:waitloop
timeout /t 1 /nobreak >nul
netstat -ano | findstr ":36666" | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 goto svcok
set /a N=%N%+1
if %N% LSS 20 goto waitloop
:svcok
echo       服务就绪。
curl -s http://127.0.0.1:36666/ping
echo.
echo.

echo [2/2] 即将重启 WPS 以加载校对助手选项卡。
echo       请确保文档已保存，重启会关闭所有 WPS 窗口。
echo.
set /p "ANS=是否继续重启 WPS？(Y/N，默认 N): "
if /i "%ANS%"=="Y" goto dorestart
goto skiprestart
:dorestart
echo       正在关闭 WPS...
taskkill /f /t /im wps.exe >nul 2>&1
taskkill /f /t /im wpspdf.exe >nul 2>&1
taskkill /f /t /im et.exe >nul 2>&1
taskkill /f /t /im wpp.exe >nul 2>&1
timeout /t 2 /nobreak >nul
set "DOC="
if exist "%~dp0deploy\doc-path.txt" set /p "DOC=" < "%~dp0deploy\doc-path.txt"
set "WPS=C://Program Files (x86)\Kingsoft\WPS Office\11.8.6.11825\office6\wps.exe"
if not exist "%DOC%" goto justwps
echo       正在重新打开文档...
start "" "%WPS%" "%DOC%"
goto restarted
:justwps
echo       正在启动 WPS...
start "" "%WPS%"
:restarted
echo.
echo [完成] WPS 已重启。稍候片刻，功能区应出现「校对助手」选项卡。
echo        若未出现，请关闭文档后再次重开一次。
goto finish
:skiprestart
echo.
echo 已跳过重启。服务已在后台运行，你可手动关闭并重新打开 WPS。
echo 完成后功能区应出现「校对助手」选项卡。
:finish
echo.
pause
exit /b 0
