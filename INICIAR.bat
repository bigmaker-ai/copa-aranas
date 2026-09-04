@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Copa Aranas - servidores (NAO FECHE durante a transmissao)

rem  Fallback sem Python. O jeito recomendado e o PAINEL.bat.

rem  --- fecha servidores antigos que possam ter travado as portas ---
taskkill /F /IM node.exe >nul 2>nul

if not exist node_modules (
  echo Primeira vez: instalando dependencias, aguarde alguns minutos...
  call npm install
)

echo.
echo   ==================================================
echo    PAINEL DO OPERADOR:  http://localhost:5174
echo    OVERLAY (vai no OBS): http://localhost:5173
echo.
echo    IP deste PC (para o celular):
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do echo      %%a
echo   ==================================================
echo.
echo   Deixe esta janela aberta. Feche para desligar tudo.
echo.

start "" cmd /c "timeout /t 7 >nul & start "" http://localhost:5174"

call npm run dev

echo.
echo Servidores encerrados.
pause
