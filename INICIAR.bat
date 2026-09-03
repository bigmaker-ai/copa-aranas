@echo off
cd /d "%~dp0"
title Copa Aranas - servidores (NAO FECHE durante a transmissao)

if not exist node_modules (
  echo Primeira vez: instalando dependencias, aguarde...
  call npm install
)

echo.
echo   ==================================================
echo    PAINEL DO OPERADOR:  http://localhost:5174
echo    OVERLAY (vai no OBS): http://localhost:5173
echo   ==================================================
echo.
echo   Deixe esta janela aberta. Feche para desligar tudo.
echo.

rem abre o painel no navegador depois de alguns segundos
start "" cmd /c "timeout /t 6 >nul & start "" http://localhost:5174"

call npm run dev

echo.
echo Servidores encerrados.
pause