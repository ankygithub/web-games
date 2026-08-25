@echo off
rem SmartWorkshop launcher: start local server and open the page in browser.
rem ASCII-only content so it parses correctly on any Windows codepage.
setlocal
cd /d "%~dp0"

rem ---- locate Node.js (PATH first, then common install path) ----
set "NODE=node"
where node >nul 2>nul
if errorlevel 1 goto no_node

rem ---- if port 8017 already serving, just open the page ----
call :port_check
if not errorlevel 1 goto open

echo Starting SmartWorkshop server: http://localhost:8017
start "SmartWorkshop-Server" /min "%NODE%" server.mjs

rem ---- wait up to ~15s for the port to become ready ----
set "ready="
for /L %%i in (1,1,15) do (
    call :port_check
    if not errorlevel 1 set "ready=1"
    if defined ready goto open
    timeout /t 1 /nobreak >nul
)

:open
if not defined ready echo [WARN] Port 8017 not ready in 15s, opening browser anyway.
start "" "http://localhost:8017"
echo Opened: http://localhost:8017
echo Close the minimized "SmartWorkshop-Server" window to stop the server.
endlocal
exit /b 0

:no_node
echo [ERROR] Node.js not found. Please install from https://nodejs.org
pause
exit /b 1

:port_check
powershell -NoProfile -Command "$c=New-Object Net.Sockets.TcpClient; try {$c.Connect('127.0.0.1',8017); $c.Close(); exit 0} catch {exit 1}"
exit /b %errorlevel%
