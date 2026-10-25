@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node 18+。
  pause
  exit /b 1
)
start "DeepSeek 对话整理器 · 桌面中转" cmd /k node companion\server.mjs
