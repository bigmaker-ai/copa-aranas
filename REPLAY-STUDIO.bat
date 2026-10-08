@echo off
chcp 65001 >nul
title Copa Aranas - Replay Studio

rem  Abre o REPLAY STUDIO numa janela propria (sem barra do navegador).
rem  O servidor precisa estar rodando (PAINEL.bat ou INICIAR.bat).
rem  Em outro PC da rede: passe o IP do PC do OBS, ex:  REPLAY-STUDIO.bat 192.168.0.10

set "HOST=127.0.0.1"
if not "%~1"=="" set "HOST=%~1"
set "URL=http://%HOST%:4000/replay-studio"

powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%URL%' | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo.
  echo   O servidor nao esta respondendo em %URL%
  echo   Abra o PAINEL.bat ^(ou INICIAR.bat^) primeiro e tente de novo.
  echo.
  pause
  exit /b 1
)

rem  Edge vem em todo Windows; se tiver Chrome, usa ele
set "BR="
for %%P in (
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
  "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
) do if exist %%~P if not defined BR set "BR=%%~P"

if defined BR (
  start "" "%BR%" --app=%URL% --window-size=1500,900 --autoplay-policy=no-user-gesture-required
) else (
  start "" %URL%
)
exit /b 0
