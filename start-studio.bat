@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

title AI Test Studio - 本地多项目自动化测试工作台

echo ==================================================
echo   AI Test Studio - 本地多项目自动化测试工作台
echo   工作目录: %cd%
echo ==================================================
echo.
echo   [1] 本机模式 (http://127.0.0.1:9527)  [默认]
echo   [2] 局域网协作模式 (开放本机 IP 给团队访问)
echo.
set "CHOICE=1"
set /p "CHOICE=请选择启动模式 (1/2，直接回车选 1): "

where node >nul 2>nul
if errorlevel 1 goto :NO_NODE

if not exist ".env" (
  if exist ".env.example" (
    echo [提示] 尚未检测到 .env，请确认已复制 .env.example 为 .env 并填写 MySQL 连接信息。
    echo.
  )
)

if not exist "node_modules" goto :INSTALL_DEPS
goto :CHECK_BUILD

:INSTALL_DEPS
echo.
echo [初始化] 首次运行，正在安装依赖...
call npm.cmd install
if errorlevel 1 goto :ERR

:CHECK_BUILD
if not exist "dist\server\index.js" goto :DO_BUILD
if not exist "web\dist\index.html" goto :DO_BUILD
goto :SELECT_MODE

:DO_BUILD
echo.
echo [构建中] 正在编译前后端产物...
call npm.cmd run build
if errorlevel 1 goto :ERR

:SELECT_MODE
set "STUDIO_PORT=9527"
if "%CHOICE%"=="2" goto :MODE_LAN
set "STUDIO_HOST=127.0.0.1"
title AI Test Studio - 本机模式 :9527
goto :LAUNCH

:MODE_LAN
set "STUDIO_HOST=0.0.0.0"
title AI Test Studio - 局域网协作模式 :9527
goto :LAUNCH

:LAUNCH
echo.
echo [启动中] 正在拉起 AI Test Studio 服务...
echo [提示] 2 秒后将自动打开 http://127.0.0.1:9527
echo [提示] 保持此窗口开启即可持续使用，按 Ctrl+C 可停止服务
echo.
if not "%STUDIO_NO_OPEN%"=="1" start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:9527"
node dist/server/index.js
if errorlevel 1 goto :ERR
goto :END

:NO_NODE
echo.
echo [错误] 未检测到 node 命令，请确认已安装 Node.js 并加入环境变量 PATH。
pause
exit /b 1

:ERR
echo.
echo [错误] 启动或构建失败，请查看上方报错信息。
pause
exit /b 1

:END
pause
