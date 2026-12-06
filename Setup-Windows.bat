@echo off
rem Double-click to set up Claude Remote on Windows.
cd /d "%~dp0"
if not exist setup.py (
  echo Unzip the whole folder first ^(right-click the ZIP ^> Extract All^), then run this file from there.
  pause
  exit /b 1
)
set PY=
where py >nul 2>nul && py -3 -c "import sys" >nul 2>nul && set PY=py -3
if not defined PY (
  where python >nul 2>nul && python -c "import sys" >nul 2>nul && set PY=python
)
if not defined PY (
  echo Python is not installed.
  echo Opening python.org: download Python, and in the installer TICK
  echo "Add python.exe to PATH" before clicking Install. Then run this again.
  start "" "https://www.python.org/downloads/windows/"
  pause
  exit /b 1
)
%PY% setup.py %*
echo.
pause
