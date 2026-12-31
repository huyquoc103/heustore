@echo off
chcp 65001 >nul
cd /d "%~dp0"
title HeuStore - Chuan hoa anh ^& cap nhat manifest.json

where python >nul 2>nul
if errorlevel 1 (
    echo [LOI] May chua cai Python hoac chua them Python vao PATH.
    if /I not "%~1"=="--no-pause" pause
    exit /b 1
)

python -c "import PIL" >nul 2>nul
if errorlevel 1 (
    echo Dang cai dat thu vien xu ly anh Pillow...
    python -m pip install --user --disable-pip-version-check Pillow pillow-heif
)

python "%~dp0sync_images.py"
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if /I not "%~1"=="--no-pause" pause
exit /b %EXIT_CODE%
