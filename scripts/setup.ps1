# Setup automático do PC novo — ver INSTALL.md
# Uso:  powershell -ExecutionPolicy Bypass -File scripts\setup.ps1

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Have($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
              [Environment]::GetEnvironmentVariable('Path', 'User')
}

Write-Host "`n=== Copa Aranãs — setup ===`n" -ForegroundColor Green

# 1. Node.js
Refresh-Path
if (Have node) {
  Write-Host "[ok] Node $(node -v)"
} else {
  Write-Host "[..] instalando Node.js 20 (winget)..."
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements --silent
  Refresh-Path
  if (Have node) { Write-Host "[ok] Node $(node -v) instalado" }
  else { Write-Host "[!!] Node não entrou no PATH — feche e reabra o PowerShell e rode de novo" -ForegroundColor Yellow }
}

# 2. OBS Studio
if (Test-Path "$env:ProgramFiles\obs-studio\bin\64bit\obs64.exe") {
  Write-Host "[ok] OBS Studio já instalado"
} else {
  Write-Host "[..] instalando OBS Studio (winget)..."
  winget install --id OBSProject.OBSStudio -e --accept-source-agreements --accept-package-agreements --silent
  Write-Host "[ok] OBS instalado — configure ele depois (ver INSTALL.md Parte B)"
}

# 2b. Python 3 (só pro PAINEL.bat — o painel de controle com interface)
Refresh-Path
if (Have python -or (Test-Path "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe")) {
  Write-Host "[ok] Python já instalado (painel de controle)"
} else {
  Write-Host "[..] instalando Python 3.12 (winget)..."
  winget install --id Python.Python.3.12 -e --accept-source-agreements --accept-package-agreements --silent
  Refresh-Path
  Write-Host "[ok] Python instalado"
}

# 2c. bibliotecas Python (impedimento 3D + ouvinte do narrador) — o servidor também
#     instala sozinho na 1ª vez que precisar, isto só adianta
Refresh-Path
$py = "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe"
if (-not (Test-Path $py)) { $py = 'python' }
Write-Host "[..] bibliotecas Python (OpenCV, Whisper, microfone)..."
& $py -m pip install --disable-pip-version-check -q -r requirements.txt
if ($LASTEXITCODE -eq 0) { Write-Host "[ok] bibliotecas Python instaladas" }
else { Write-Host "[!!] pip falhou — o servidor tenta de novo sozinho quando precisar" -ForegroundColor Yellow }
# placa NVIDIA: bibliotecas do CUDA pro Whisper rodar na placa (bem mais rápido que no processador)
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  Write-Host "[..] placa NVIDIA encontrada: instalando cuBLAS/cuDNN pro Whisper (~1 GB)..."
  & $py -m pip install --disable-pip-version-check -q nvidia-cublas-cu12 nvidia-cudnn-cu12
  Write-Host "[ok] CUDA pro Whisper"
}

# 3. dependências do projeto
if (Have npm) {
  Write-Host "[..] npm install (pode demorar alguns minutos)..."
  npm install
  Write-Host "[ok] dependências instaladas"
} else {
  Write-Host "[!!] npm não disponível — reabra o PowerShell e rode este script de novo" -ForegroundColor Yellow
}

# 4. server/.env
if (-not (Test-Path "server\.env")) {
  Copy-Item "server\.env.example" "server\.env"
  Write-Host "[ok] server\.env criado — falta preencher OBS_PASSWORD e OBS_LIVE_SCENE (ver INSTALL.md B2)"
} else {
  Write-Host "[ok] server\.env já existe"
}

# 5. regra de firewall (libera o Node na rede local, pro celular conectar)
$fwName = "Copa Aranãs - Node (LAN)"
if (-not (Get-NetFirewallRule -DisplayName $fwName -ErrorAction SilentlyContinue)) {
  $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
  if ($nodeExe) {
    try {
      # Private + Public: Wi-Fi novo (de evento/campo) costuma vir marcado como "Público" no Windows —
      # sem isso os celulares não conectam nem acham o endereço fixo copa-aranas.local
      New-NetFirewallRule -DisplayName $fwName -Direction Inbound -Program $nodeExe `
        -Action Allow -Profile Private,Public -ErrorAction Stop | Out-Null
      Write-Host "[ok] regra de firewall criada (Node liberado na rede local)"
    } catch {
      Write-Host "[!!] não consegui criar a regra de firewall (precisa rodar como Administrador)." -ForegroundColor Yellow
      Write-Host "     Quando abrir o 'npm run dev' pela 1ª vez, o Windows vai perguntar — clique em 'Permitir'."
    }
  }
} else {
  # regra antiga (só rede Privada): passa a valer também em rede Pública
  try { Set-NetFirewallRule -DisplayName $fwName -Profile Private,Public -ErrorAction Stop } catch { }
  Write-Host "[ok] regra de firewall já existe"
}

# 5b. atalho "Copa Aranãs" na área de trabalho (ícone único)
& (Join-Path $PSScriptRoot 'criar-atalho.ps1') -SeFaltar

# 6. IP e próximos passos
$ip = (Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -match '^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))\.' } |
  Select-Object -First 1).IPAddress

Write-Host "`n=== Pronto! ===" -ForegroundColor Green
Write-Host "IP deste PC na rede: $ip"
Write-Host ""
Write-Host "Agora:" -ForegroundColor Cyan
Write-Host "  1. Configure o OBS (INSTALL.md Parte B) — WebSocket, Replay Buffer, cenas, Browser Sources"
Write-Host "  2. Preencha server\.env com a senha do OBS"
Write-Host "  3. Dê 2 cliques no ícone 'Copa Aranãs' da área de trabalho — liga tudo e abre a lista 'Preparar o jogo'"
Write-Host "     — ou em INICIAR.bat, se preferir sem interface"
Write-Host "  4. No painel de controle: botão ▶ INICIAR TUDO, espere as 3 portas ficarem verdes"
Write-Host "  5. No painel do operador (aba Jogo) confira 'Replay (OBS)' verde"
Write-Host "  6. No celular: instale o .apk e escaneie o QR (Ajustes -> Conectar celular)"
Write-Host ""
