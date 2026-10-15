# Instalar num PC novo

Guia pra deixar tudo rodando num computador limpo (Windows).

> **Modo rápido:** copie a pasta **`03 - Copa Aranãs`** inteira pro PC novo, abra o
> **Claude Code** dentro de **`03 - Copa Aranãs\01 - Automação OBS`** e diga:
> *"segue o INSTALL.md e configura tudo"*. Ele faz a Parte A e a Parte C sozinho.
> A Parte B (OBS) tem cliques na tela que só você faz — ele te guia.

---

## Como a pasta fica organizada

```
03 - Copa Aranãs\
├── 00 - Arquivos\          ← material bruto do cliente (fotos, planilhas, artes)
└── 01 - Automação OBS\     ← o sistema (código, servidores, app)
    ├── PAINEL.bat          ← 2 cliques: painel de controle (liga/desliga/monitora)
    ├── INICIAR.bat         ← 2 cliques: mesma coisa, sem interface
    ├── monitor\            ← o programa do painel de controle (Python)
    └── ...
```

Tudo que você usa no dia a dia está em **`01 - Automação OBS`**.

---

## Parte A — o Claude faz (ou rode `scripts/setup.ps1`)

Instala o que falta e prepara o projeto. No PowerShell, **dentro de `01 - Automação OBS`**:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

O que ele faz:

1. **Node.js 20** (se não tiver) — `winget install OpenJS.NodeJS.LTS`
2. **OBS Studio** (se não tiver) — `winget install OBSProject.OBSStudio`
3. **Python 3.12** (se não tiver) — só pro `PAINEL.bat`
4. `npm install` (baixa as dependências)
5. Cria o **`server/.env`** a partir do `.env.example` (se não existir)
6. Cria a **regra de firewall** liberando o Node na rede local (pro celular conectar)
7. Mostra o **IP do PC** e os próximos passos

Se o Node/Python acabaram de ser instalados, **feche e reabra o PowerShell** antes de continuar.

### ⚠️ Smart App Control (Controle Inteligente de Aplicativos)

Se o Windows 11 estiver com o **Smart App Control** ligado, ele **bloqueia programa sem
assinatura** — e isso quebra várias coisas de uma vez:

- o instalador de plugins do OBS (obs-source-record) não instala
- o `esbuild` não roda → o **PAINEL.bat / INICIAR.bat não sobem o overlay nem o painel**
- `npm run build` falha

**Como saber:** Segurança do Windows → *Controle de app e navegador* → *Smart App Control*.
Se estiver **Ativado**, desligue: mesma tela → **Desativado**.

> É **permanente** (só volta reinstalando o Windows), mas este PC roda um toolchain de
> desenvolvimento + plugins de OBS — o Smart App Control é feito pra PC de escritório
> travado, não pra isso.

**Se não puder desligar agora:** o PAINEL.bat sobe **só o servidor** (`:4000`) por um
caminho alternativo (Node puro, sem esbuild) — dá pra usar câmeras, replay e a doca, mas
**o overlay gráfico não vai funcionar** até o Smart App Control ser desligado.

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
- Câmera lenta (½x/¼x) e fila de vários takes já funcionam sem config extra — ver
  **[OBS-REPLAY.md](OBS-REPLAY.md)**

### B5. Browser Sources do overlay
Na sua cena principal, adicione **Fontes de Navegador** (1920×1080 cada):

| Fonte | URL |
|---|---|
| Tudo junto (placar + gol + replay + escalação + arbitragem) | `http://localhost:5173/?view=all` |

> Uma fonte só com `?view=all` já mostra **todas** as animações na mesma tela — não precisa
> de várias portas nem várias fontes. Se quiser separar (ex.: escalação numa cena, placar
> noutra), dá pra usar `http://localhost:5173/?view=lineup`, `?view=referee` e `http://localhost:5173/`
> em fontes diferentes.
>
> Deixe **"Desligar a fonte quando não estiver visível"** = **DESMARCADO**.

### B6. (recomendado) IP fixo do PC
Pro QR code do celular não mudar toda vez:
- No **roteador**: reserva de DHCP pro PC, **ou**
- No **Windows**: Configurações → Rede → Wi-Fi → propriedades → Atribuição de IP → Manual

### B7. (opcional) Câmeras extras (grava a fonte só dela → take)
Pegar um momento de uma câmera que **não está no ar** e usar depois. Precisa do plugin
**obs-source-record**. As câmeras se configuram no **PAINEL.bat** (card "Câmeras / OBS"),
não no `.env`. Guia: **[REPLAY-CAMERAS.md](REPLAY-CAMERAS.md)**.

### B8. (opcional) Moldura de patrocínio estilo Cazé TV
Se o cliente quiser o jogo encolhendo dentro de uma moldura de patrocinador (com
rodízio automático) — guia completo em **[PATROCINIO-OBS.md](PATROCINIO-OBS.md)**.
Precisa instalar 2 plugins do OBS (estão em `00 - Arquivos\05 - Plugins OBS\`) e
rodar 2 scripts com o OBS aberto; só a transição "Move" tem que ser criada na
tela (o WebSocket do OBS não permite criar transição por fora).

---

## Parte C — rodar e testar

1. **Ligar**: 2 cliques no ícone **Copa Aranãs** da área de trabalho (o `Copa Aranas.bat` cria o
   ícone na 1ª vez). Ele liga tudo e abre o painel na aba **✅ Preparar o jogo**, que confere e
   monta o OBS sozinho (cenas, overlay, Replay Buffer). Ver **[DIA-DO-JOGO.md](DIA-DO-JOGO.md)**.
   Jeito antigo: 2 cliques em **`PAINEL.bat`** → botão **▶ INICIAR TUDO**.
   Espere as 3 luzes (Servidor / Overlay / Painel) ficarem **verdes**.
2. Botão **abrir Painel do Operador** (ou vá em `http://localhost:5174`).
3. **Checar OBS**: painel do operador → aba **Jogo** → card **"Replay (OBS)"** → 🟢 **OBS conectado**.
   (No painel de controle a luz **OBS** também fica verde.)
4. **Checar overlay**: acione algo no painel e veja aparecer na Browser Source do OBS.
5. **Celular**: instala o `copa-aranas-operador.apk` → abre → **Escanear QR code** →
   aponta pro QR em **Ajustes → Conectar celular** do painel. (Mesmo Wi-Fi do PC.)

Pronto. **Não feche o painel de controle durante a transmissão** — fechar desliga tudo.

---

## O painel de controle (`PAINEL.bat`)

O programa que salva de travamento. Tem:

- **luzes** de cada porta (verde = no ar) e do OBS
- **IP deste PC** já na tela, com botão *copiar*
- **▶ INICIAR / ↻ REINICIAR / ■ PARAR** tudo
- botões de **RESOLVER PROBLEMAS**:
  - *Reiniciar só o servidor* — travou o placar, dados não atualizam
  - *Limpar cache do Overlay/Painel* — tela branca, animação bugada
  - *Matar processos travados* — "porta ocupada", não inicia
  - *Reconstruir fotos dos times* — foto de jogador faltando/errada (lê de `00 - Arquivos`)
  - *Zerar placar e estado* — placar com lixo de teste
- um **log** ao vivo de tudo

Precisa do Python (a Parte A instala). Se não tiver Python, use o `INICIAR.bat`.

---

## Atualizações futuras

- **Código novo**: `git pull` dentro de `01 - Automação OBS` (se clonou do GitHub),
  depois `npm install`. Se copiou a pasta na mão, rode `npm install` de novo — mover a
  pasta quebra os atalhos internos das dependências.
- **App novo**: baixe o `.apk` mais recente em
  `github.com/dougbi/copa-aranas` → aba **Actions** → run mais recente → **Artifacts**.
  Instala por cima (a assinatura é fixa).

## Solução de problemas

| Sintoma | Causa provável / solução |
|---|---|
| App "sem servidor" | IP do PC mudou → reparear (trocar servidor + QR). Resolva com IP fixo (B6). |
| Tela branca no OBS / animação travada | Painel de controle → *Limpar cache do Overlay/Painel*. |
| Não inicia, "porta ocupada" | Painel de controle → *Matar processos travados* → *▶ INICIAR TUDO*. |
| "OBS não conectado" | WebSocket desligado, senha errada no `.env`, ou OBS fechado. |
| "Replay Buffer não está ligado" | Clique em "Iniciar Replay Buffer" na doca Controles do OBS. |
| Celular não acha o PC | Firewall (rode o setup de novo) ou celular em outro Wi-Fi. |
| Fotos não aparecem no celular | Abra cada time no app uma vez **no Wi-Fi do PC** pra baixar. |
| `@aranas/shared` não encontrado | Você moveu a pasta → rode `npm install` de novo. |

## Atualizar o programa (todos os PCs)

1. Neste PC (o do desenvolvimento) as mudanças vão pro GitHub como sempre.
2. No outro PC: abra o painel (ícone **Copa Aranãs** na área de trabalho) → aba **Preparar** →
   cartão **🔄 Atualizar o programa** → **⬇ ATUALIZAR AGORA**. Ele baixa, instala o que mudou e
   religa sozinho (uns segundos sem placar — nunca com a transmissão no ar; o botão recusa).
3. **Primeira vez num PC novo** (repositório é privado): no mesmo cartão abra
   "🔑 PC novo" → **CRIAR A CHAVE DESTE PC** → **copiar** → no GitHub, com o seu login:
   projeto → Settings → **Deploy keys** → **Add deploy key** → cole, **sem** marcar
   "Allow write access". Essa chave só consegue BAIXAR este projeto; a parte secreta fica só
   naquele PC (`C:\Users\<usuário>\.ssh\copa-aranas-atualizar`), nada da sua conta fica lá.
   PC perdido/vendido → apague a chave dele no GitHub.
