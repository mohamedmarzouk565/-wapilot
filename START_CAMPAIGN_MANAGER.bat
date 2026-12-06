@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Campaign Manager Pro V3
if not exist "server.py" goto missing
if not exist "app_template.html" goto missing

py -3 -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul
if not errorlevel 1 goto run_py
python -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul
if not errorlevel 1 goto run_python
echo Python 3.9+ is not installed. Download it from https://www.python.org/downloads/windows/
echo (tick "Add python.exe to PATH" during setup)
goto done

:run_py
py -3 "%~dp0server.py"
goto done

:run_python
python "%~dp0server.py"
goto done

:missing
echo Extract ALL files from the ZIP into one folder first, then run this file again.

:done
echo.
pause
