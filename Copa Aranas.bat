@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Copa Aranas

rem  ICONE UNICO: liga tudo (servidor + overlay + painel num processo so) e abre
rem  o painel do operador na lista "Preparar o jogo". O jeito antigo continua no PAINEL.bat.

rem  1a vez: cria o atalho "Copa Aranas" na area de trabalho (o PowerShell demora ~2 s pra abrir:
rem  roda so na primeira vez neste PC — depois fica a marca scripts\.atalho-ok)
if not exist "%~dp0scripts\.atalho-ok" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\criar-atalho.ps1" -SeFaltar >nul 2>nul
  echo ok> "%~dp0scripts\.atalho-ok"
)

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

if defined PYW (
  start "" "%PYW%" "%~dp0monitor\monitor.pyw" --auto
  exit /b 0
)

rem  sem Python: sobe direto pelo Node (sem a janela do painel de controle)
echo.
echo   Python nao encontrado - ligando direto pelo Node.
echo   Deixe esta janela aberta durante a transmissao.
echo.
if not exist node_modules call npm install
start "" cmd /c "timeout /t 6 >nul & start "" http://localhost:5174/?tab=preparar"
cd server
set SERVE_APP=1
node --experimental-transform-types --no-warnings --loader ../scripts/ts-hooks.mjs src/index.ts
pause
