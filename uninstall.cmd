@echo off
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo Error: Node.js ^(^>= 22.13^) not found in PATH. 1>&2
  exit /b 1
)
node "%~dp0scripts\uninstall.mjs" %*
exit /b %errorlevel%
