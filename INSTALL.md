# Instalar num PC novo

Guia pra deixar tudo rodando num computador limpo (Windows).

> **Modo rápido:** copie a pasta do projeto pro PC novo, abra o **Claude Code** dentro
> dela e diga: *"segue o INSTALL.md e configura tudo"*. Ele faz a Parte A e a Parte C
> sozinho. A Parte B (OBS) tem cliques na tela que só você faz — ele te guia.

---

## Parte A — o Claude faz (ou rode `scripts/setup.ps1`)

Instala o que falta e prepara o projeto. No PowerShell, dentro da pasta do projeto:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

O que ele faz:

1. **Instala o Node.js 20** (se não tiver) — `winget install OpenJS.NodeJS.LTS`
2. **Instala o OBS Studio** (se não tiver) — `winget install OBSProject.OBSStudio`
3. `npm install` na pasta do projeto (baixa as dependências)
4. Cria o **`server/.env`** a partir do `.env.example` (se não existir)
5. Cria a **regra de firewall** liberando o Node na rede local (pro celular conectar)
6. Mostra o **IP do PC** e os próximos passos

Depois disso, reinicie o PowerShell (pro Node entrar no PATH) se ele acabou de ser instalado.

---

## Parte B — você faz no OBS (uma vez)

### B1. Ligar o WebSocket do OBS
- **Ferramentas → Configurações do Servidor WebSocket**
- Marque **Ativar servidor WebSocket** · porta **4455**
- **Mostrar senha** → copie

### B2. Colocar a senha no `.env`
- Abra `server\.env` num editor
- Na linha `OBS_PASSWORD=` cole a senha (sem espaço)
- Na linha `OBS_LIVE_SCENE=` coloque o nome **exato** da sua cena principal (ex.: `OBS_LIVE_SCENE=Cena`)

### B3. Replay Buffer
- **Configurações → Saída → Replay Buffer** → ativar · **Tempo máximo** = segundos do replay (ex.: `30`)
- Na doca **Controles** → **Iniciar Replay Buffer** (deixe ligado o jogo todo)

### B4. Cena e fonte de replay
- Crie uma cena chamada **`REPLAY`**
- Dentro dela, uma **Fonte de Mídia** chamada **`ReplayFile`** (arquivo vazio, não repetir)

### B5. Browser Sources do overlay
Na sua cena principal, adicione **Fontes de Navegador** (1920×1080 cada):

| Fonte | URL |
|---|---|
| Placar / gol / replay | `http://localhost:5173/` |
| Escalação | `http://localhost:5173/?view=lineup` |
| Arbitragem (se usar) | `http://localhost:5173/?view=referee` |

> Marque **"Desligar a fonte quando não estiver visível"** = **DESMARCADO**, e
> **"Atualizar navegador quando a cena ficar ativa"** = a gosto.

### B6. (recomendado) IP fixo do PC
Pro QR code do celular não mudar toda vez:
- No **roteador**: reserva de DHCP pro PC, **ou**
- No **Windows**: Configurações → Rede → Wi-Fi → propriedades → Atribuição de IP → Manual

---

## Parte C — rodar e testar (o Claude faz)

1. **Iniciar tudo**: dê 2 cliques em **`INICIAR.bat`** (ou `npm run dev`). Deixe a janela aberta.
2. Abre sozinho `http://localhost:5174` (o painel).
3. **Checar OBS**: painel → aba **Jogo** → card **"Replay (OBS)"** → deve estar 🟢 **OBS conectado**.
4. **Checar overlay**: as Browser Sources do OBS mostram o placar/escalação quando você aciona no painel.
5. **Celular**: instala o `copa-aranas-operador.apk` → abre → **Escanear QR code** → aponta pro QR em
   **Ajustes → Conectar celular** do painel. (Mesmo Wi-Fi do PC.)

Pronto.

---

## Atualizações futuras

- **Código novo**: `git pull` (se clonou do GitHub) ou copie a pasta de novo (menos `node_modules`),
  depois `npm install`.
- **App novo**: baixe o `.apk` mais recente em
  `github.com/dougbi/copa-aranas` → aba **Actions** → run mais recente → **Artifacts**.
  Instala por cima (a assinatura é fixa).

## Solução de problemas

| Sintoma | Causa provável |
|---|---|
| App "sem servidor" | IP do PC mudou → reparear (trocar servidor + QR). Resolva com IP fixo (B6). |
| "OBS não conectado" no painel | WebSocket desligado, senha errada no `.env`, ou OBS fechado. |
| "Replay Buffer não está ligado" | Clique em "Iniciar Replay Buffer" na doca Controles do OBS. |
| Celular não acha o PC | Firewall (rode o setup de novo) ou celular em outro Wi-Fi. |
| Fotos não aparecem no celular | Abra cada time no app uma vez **no Wi-Fi do PC** pra baixar. |
