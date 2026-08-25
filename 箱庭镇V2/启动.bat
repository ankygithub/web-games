@echo off
rem Diorama Town launcher: run the server in THIS foreground window.
rem ASCII-only so it parses on any Windows codepage.
setlocal
cd /d "%~dp0"
title Diorama Town - server (close this window to stop)
set PORT=8018

where node >nul 2>nul
if errorlevel 1 (
  echo [error] Node.js not found. Please install Node.js first.
  pause
  exit /b 1
)

rem already serving? open the page and tell the user how to stop it
powershell -NoProfile -Command "$c=New-Object Net.Sockets.TcpClient; try {$c.Connect('127.0.0.1',%PORT%); $c.Close(); exit 0} catch {exit 1}" >nul 2>nul
if not errorlevel 1 (
  echo Server already running at http://localhost:%PORT%
  echo To stop it: close its console window, or run:  taskkill /F /IM node.exe
  start "" "http://localhost:%PORT%/index.html"
  echo.
  echo Press any key to close this window...
  pause >nul
  exit /b 0
)

echo Starting Diorama Town at http://localhost:%PORT%
echo Server is running in THIS window. Close this window or press Ctrl+C to stop.
start "" "http://localhost:%PORT%/index.html"
node server.mjs

echo.
echo Server stopped. Press any key to close this window...
pause >nul
endlocal
