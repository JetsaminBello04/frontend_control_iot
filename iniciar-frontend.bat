@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ============================================================
echo   Iniciando Frontend Estático Control IoT (Puerto 5500)
echo ============================================================
echo URL Local : http://127.0.0.1:5500/
echo Presiona Ctrl+C para detener el servidor.
echo.

where python >nul 2>nul
if %errorlevel%==0 (
    python -m http.server 5500 --bind 127.0.0.1
    goto :check_error
)

where py >nul 2>nul
if %errorlevel%==0 (
    py -m http.server 5500 --bind 127.0.0.1
    goto :check_error
)

echo [ERROR] No se encontro Python en el PATH del sistema.
pause
exit /b 1

:check_error
if errorlevel 1 (
    echo.
    echo [ERROR] El servidor frontend termino con errores.
    pause
    exit /b 1
)
