@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 Node.js。请先安装 Node.js 22.13 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)
if not exist ".env" copy ".env.example" ".env" >nul
echo 正在启动秒发 MIAOFA，启动后用浏览器打开 http://localhost:3000/
echo 按 Ctrl+C 停止服务。
node --disable-warning=ExperimentalWarning server\index.js
pause
