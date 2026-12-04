@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo =======================================================
echo   OmniFly Pro - Building Windows Desktop Application
echo =======================================================
echo.
call node scripts/safe-npm-install.mjs
if errorlevel 1 (
  echo [ERROR] Dependency installation failed.
  pause
  exit /b 1
)
call npm run electron:package
if errorlevel 1 (
  echo [ERROR] Desktop packaging failed.
  pause
  exit /b 1
)
echo.
echo [SUCCESS] Build completed! Output: dist-desktop\OmniFly_Pro-win32-x64\OmniFly_Pro.exe
pause
