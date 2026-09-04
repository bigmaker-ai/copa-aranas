@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Copa Aranas - abrindo painel de controle

rem  --- acha o pythonw (janela sem console) ---
set "PYW="
for %%P in (
  "%LOCALAPPDATA%\Programs\Python\Python312\pythonw.exe"
  "%LOCALAPPDATA%\Programs\Python\Python313\pythonw.exe"
  "%LOCALAPPDATA%\Programs\Python\Python311\pythonw.exe"
  "%ProgramFiles%\Python312\pythonw.exe"
  "%ProgramFiles%\Python313\pythonw.exe"
) do if exist %%~P set "PYW=%%~P"

if not defined PYW (
  where pythonw >nul 2>nul && for /f "delims=" %%P in ('where pythonw') do set "PYW=%%P"
)
if not defined PYW (
  py -3 --version >nul 2>nul && set "PYW=py -3"
)

if not defined PYW (
  echo.
  echo   O Python nao esta instalado neste PC.
  echo   Precisa dele so pro painel de controle ^(o INICIAR.bat funciona sem^).
  echo.
  choice /c SN /m "Instalar o Python agora com o winget (precisa de internet)"
  if errorlevel 2 goto :end
  winget install -e --id Python.Python.3.12 --accept-source-agreements --accept-package-agreements
  echo.
  echo   Instalado. Feche esta janela e abra o PAINEL.bat de novo.
  goto :end
)

start "" %PYW% "%~dp0monitor\monitor.pyw"
exit /b 0

:end
pause
