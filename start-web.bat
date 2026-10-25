@echo off
setlocal
cd /d "%~dp0"

if not exist "dist-web\index.html" (
  echo dist-web\index.html not found.
  echo Run: npm install ^&^& npm run build:web
  pause
  exit /b 1
)

start "" "%~dp0dist-web\index.html"
