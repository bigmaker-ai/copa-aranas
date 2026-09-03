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
      New-NetFirewallRule -DisplayName $fwName -Direction Inbound -Program $nodeExe `
        -Action Allow -Profile Private -ErrorAction Stop | Out-Null
      Write-Host "[ok] regra de firewall criada (Node liberado na rede local)"
    } catch {
      Write-Host "[!!] não consegui criar a regra de firewall (precisa rodar como Administrador)." -ForegroundColor Yellow
      Write-Host "     Quando abrir o 'npm run dev' pela 1ª vez, o Windows vai perguntar — clique em 'Permitir'."
    }
  }
} else {
  Write-Host "[ok] regra de firewall já existe"
}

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
Write-Host "  3. Dê 2 cliques em INICIAR.bat"
Write-Host "  4. No painel (aba Jogo) confira 'Replay (OBS)' verde"
Write-Host "  5. No celular: instale o .apk e escaneie o QR (Ajustes -> Conectar celular)"
Write-Host ""
