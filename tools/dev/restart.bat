@echo off
rem restart.bat - restart hajkigo on this machine and open the map, for testing.
rem
rem Stops the node processes listening on hajkigo's ports, rebuilds the pages, starts
rem   - hajkigo (app\server\start.mjs, settings from .env) on HAJKIGO_PORT, and
rem   - the test sign-in proxy (tools\signin\dev_proxy.mjs) and its own hajkigo,
rem each in its own minimised window (close the window to stop it), then opens the map
rem through the proxy. Only node processes are stopped; anything else on a port is left alone.
rem A shortcut on the desktop can call this file; it finds the repository from its own path.

setlocal
rem The ports are the defaults in app\server\main.mjs (8080) and tools\signin\dev_proxy.mjs
rem (8081 proxy, 8082 its hajkigo); change them there and here together.
set "MAIN_PORT=8080"
set "PROXY_PORT=8081"
set "UPSTREAM_PORT=8082"
set "READY_SECONDS=30"
set "MAP_URL=http://127.0.0.1:%PROXY_PORT%/"
set "SIGNIN_URL=http://127.0.0.1:%PROXY_PORT%/_signin"

rem %~dp0 is this file's folder (tools\dev\); the repository is two levels up.
for %%r in ("%~dp0..\..") do set "ROOT=%%~fr"

rem node: the one on PATH, else the default install folder.
set "NODE="
for /f "delims=" %%n in ('where node 2^>nul') do if not defined NODE set "NODE=%%n"
if not defined NODE set "NODE=%ProgramFiles%\nodejs\node.exe"
if not exist "%NODE%" (
  echo node.exe not found on PATH or in "%ProgramFiles%\nodejs". Install Node.js first.
  goto :fail
)

echo Stopping hajkigo on ports %MAIN_PORT%, %PROXY_PORT%, %UPSTREAM_PORT% ...
powershell -NoProfile -Command "Get-NetTCPConnection -State Listen -LocalPort %MAIN_PORT%,%PROXY_PORT%,%UPSTREAM_PORT% -ErrorAction SilentlyContinue | ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue } | Where-Object ProcessName -eq 'node' | Sort-Object Id -Unique | ForEach-Object { Write-Host ('  stopping node ' + $_.Id); Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }"

cd /d "%ROOT%"
echo Building the pages ...
"%NODE%" app\build.mjs >nul || (echo The build failed; run "%NODE%" app\build.mjs to see why. & goto :fail)

echo Starting hajkigo and the test sign-in proxy ...
start "hajkigo :%MAIN_PORT%" /min "%NODE%" app\server\start.mjs
start "hajkigo test sign-in :%PROXY_PORT%" /min "%NODE%" tools\signin\dev_proxy.mjs

rem Wait until the proxy and its hajkigo answer (curl.exe ships with Windows 10 and 11).
rem ping waits about a second per extra echo; timeout /t fails when input is redirected.
set /a WAITED=0
:wait
curl.exe -s -o nul -f "%MAP_URL%api/maps" && goto :ready
set /a WAITED+=1
if %WAITED% geq %READY_SECONDS% (
  echo hajkigo did not answer within %READY_SECONDS% s. Look in the minimised hajkigo windows for the error.
  goto :fail
)
ping -n 2 127.0.0.1 >nul
goto :wait

:ready
echo.
echo Map:      %MAP_URL%
echo Sign in:  %SIGNIN_URL%   (test users: anna, per)
echo Admin:    %MAP_URL%admin  (as per)
start "" "%MAP_URL%"
ping -n 6 127.0.0.1 >nul
exit /b 0

:fail
pause
exit /b 1
