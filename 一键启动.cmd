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

echo [1/2] 注册并启动「随 Word 启停」宿主...
"%NODE%" "%CD%\deploy\register-host.js" --now
echo       完成：打开 Word 自动启动服务（弹出状态窗口，显示后台 AI 状态）；
echo       关闭 Word 服务自动退出；若自动退出失效，宿主 1 分钟后强制关闭。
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
echo 已跳过重启。服务随 Word 自动启停，直接打开 Word 文档即可使用。
:finish
echo.
tasklist /FI "IMAGENAME eq wps.exe" /NH 2>nul | findstr "wps.exe" >nul 2>&1
if errorlevel 1 goto nowps
set /a N=0
:waitloop
timeout /t 1 /nobreak >nul
netstat -ano | findstr ":36666" | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 goto svcok
set /a N=%N%+1
if %N% LSS 20 goto waitloop
echo       服务暂未就绪。打开 Word 文档时会自动启动（弹出状态窗口）。
goto finish2
:svcok
echo       服务就绪：
curl -s http://127.0.0.1:36666/ping
echo.
goto finish2
:nowps
echo       WPS 未运行。服务将在打开 Word 时自动启动（弹出「WPS校对服务」状态窗口）。
:finish2
echo.
pause
exit /b 0