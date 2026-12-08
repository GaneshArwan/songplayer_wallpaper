@echo off
setlocal
"%SystemRoot%\System32\chcp.com" 65001 >nul 2>nul

set "ROOT=%~dp0"
if not "%ROOT:~-2%"==":\" if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

set "WHERE_EXE=%SystemRoot%\System32\where.exe"

if exist "%ProgramFiles%\nodejs\node.exe" (
    set "NODE_BIN=%ProgramFiles%\nodejs\node.exe"
    goto :run_node
)

if exist "%ProgramFiles(x86)%\nodejs\node.exe" (
    set "NODE_BIN=%ProgramFiles(x86)%\nodejs\node.exe"
    goto :run_node
)

"%WHERE_EXE%" node >nul 2>nul
if errorlevel 1 goto :no_node
set "NODE_BIN=node"
goto :run_node

:run_node
"%NODE_BIN%" "%ROOT%\scripts\local_setup.js" %*
exit /b %ERRORLEVEL%

:no_node
if /I "%~1"=="--uninstall" (
    echo Node.js is required for --uninstall.
    exit /b 1
)
if /I "%~1"=="--reset-defaults" (
    echo Node.js is required for --reset-defaults.
    exit /b 1
)
if /I "%~1"=="--autostart" exit /b 1

set "WINGET_BIN="
if exist "%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe" (
    set "WINGET_BIN=%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe"
) else (
    for /f "delims=" %%W in ('"%WHERE_EXE%" winget 2^>nul') do if not defined WINGET_BIN set "WINGET_BIN=%%W"
)

echo Node.js is required to run SongPlayer Wallpaper Local Server.
if defined WINGET_BIN (
    set "INSTALL_NODE="
    set /p "INSTALL_NODE=Install Node.js LTS via Windows winget now? [Y/N]: "
    if /I "%INSTALL_NODE%"=="Y" goto :do_winget_install
    if /I "%INSTALL_NODE%"=="YES" goto :do_winget_install
)

echo Manual install:
echo   winget install --id OpenJS.NodeJS.LTS -e
pause
exit /b 1

:do_winget_install
"%WINGET_BIN%" install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
if exist "%ProgramFiles%\nodejs\node.exe" (
    set "NODE_BIN=%ProgramFiles%\nodejs\node.exe"
    goto :run_node
)
if exist "%ProgramFiles(x86)%\nodejs\node.exe" (
    set "NODE_BIN=%ProgramFiles(x86)%\nodejs\node.exe"
    goto :run_node
)
"%WHERE_EXE%" node >nul 2>nul
if not errorlevel 1 (
    set "NODE_BIN=node"
    goto :run_node
)
echo Node.js installation did not complete. Please install Node.js LTS and retry.
pause
exit /b 1
