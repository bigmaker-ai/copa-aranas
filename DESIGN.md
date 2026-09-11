# Design — Overlays animados para transmissão (Remotion + OBS, sem chroma key)

Status: **proposta para aprovação**. Implementação começa após seu OK.

---

## 1. Visão geral

```
┌──────────────────┐     WebSocket      ┌──────────────────┐     WebSocket     ┌──────────────────┐
│  control-panel   │  (patches / cues)  │      server      │  (state / cues)   │     overlay      │
│  React / Vite    │ ─────────────────▶ │  Node/Express/ws │ ────────────────▶ │  React + Remotion│
│  :5174           │                    │  :4000           │                   │  Player  :5173   │
│  (operador)      │ ◀───────────────── │  estado em RAM   │                   │  fundo transparente
└──────────────────┘   state:snapshot   └────────┬─────────┘                   └────────┬─────────┘
                                                 │                                     │
                                        ┌────────▼─────────┐                   ┌────────▼─────────┐
                                        │  Google Sheets   │                   │  OBS Browser     │
                                        │  API (pré-jogo)  │                   │  Source (alpha)  │
                                        └──────────────────┘                   └──────────────────┘
```

- **Sem fundo verde.** O overlay renderiza no navegador com `background: transparent`, e o OBS Browser Source respeita o canal alpha do Chromium (CEF). Nada de chroma key.
- **`server` é a única fonte da verdade.** Se o operador atualizar a tela, ou se o OBS recarregar o Browser Source, o estado é reconstruído a partir do último `state:snapshot`.
- **Monorepo com npm workspaces.** `shared/` contém o schema e o protocolo em TypeScript, importado pelos três apps (`@aranas/shared`).

---

## 2. Estrutura de pastas

```
/
├── package.json            # workspaces + scripts "dev" (roda os 3 juntos)
├── DESIGN.md               # este arquivo
├── README.md               # como rodar tudo + OBS
├── shared/                 # ✅ já criado — schema + protocolo (TS puro)
│   └── src/
│       ├── state.ts        #   OverlayState, TeamInfo, Player, Lineup, ClockState...
│       ├── messages.ts     #   InboundMessage, OutboundMessage, Cue, ClockAction
│       ├── clock.ts        #   modelo de cronômetro (âncora + timestamp) + helpers
│       ├── defaults.ts     #   createInitialState(), CANVAS (1920x1080@30)
│       └── index.ts
├── server/                 # ⏳ Node + Express + ws + googleapis
│   ├── .env.example        # ✅ já criado
│   └── src/
│       ├── index.ts        #   HTTP + WS no mesmo processo
│       ├── state-store.ts  #   estado em RAM + deep-merge + rev++
│       ├── ws-hub.ts       #   registro de clientes, broadcast, relay de cues
│       └── sheets.ts       #   integração Google Sheets
├── overlay/                # ⏳ Vite + React + @remotion/player + Remotion CLI
│   └── src/
│       ├── main.tsx        #   monta <OverlayRoot/>, CSS root transparente
│       ├── OverlayRoot.tsx #   1 <Player> por elemento + controlador de cues
│       ├── useOverlaySocket.ts
│       ├── remotion/
│       │   ├── Root.tsx    #   registerRoot — <Composition> de cada elemento
│       │   ├── Scoreboard.tsx
│       │   ├── GameClock.tsx
│       │   ├── Lineup.tsx
│       │   └── GoalStinger.tsx
│       └── index.ts        #   entry do Remotion CLI (registerRoot)
└── control-panel/          # ⏳ Vite + React
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── useControlSocket.ts
        └── panels/ (ScorePanel, ClockPanel, LineupPanel, CuePanel, SheetsPanel)
```

---

## 3. Schema do estado (`OverlayState`)

Definição completa e comentada em [`shared/src/state.ts`](shared/src/state.ts). Resumo:

```ts
interface OverlayState {
  rev: number;                       // revisão monotônica (server incrementa a cada mudança)
  competition: string;               // "COPA ARANÃS"
  teams: {
    home: TeamInfo;                  // { id, name, shortName, color, secondaryColor, logoUrl? }
    away: TeamInfo;
  };
  score: { home: number; away: number };
  clock: {
    period: 'PRE'|'1H'|'HT'|'2H'|'ET1'|'ET2'|'PEN'|'FT';
    running: boolean;
    baseMs: number;                  // ms decorridos NA fase, no instante updatedAt
    updatedAt: number;               // epoch ms
    stoppageMin: number;             // acréscimos exibidos (+3); 0 = escondido
  };
  lineups: {
    home: { formation: string; coach: string; players: Player[] };
    away: { ... };
  };
  visibility: {
    scoreboard: boolean;
    clock: boolean;
    lineup: 'home' | 'away' | null;  // qual escalação está no ar
    lowerThird: boolean;
  };
  lowerThird: { title: string; subtitle?: string };
}

interface Player {
  number: number;
  name: string;
  position: 'GK'|'DF'|'MF'|'FW';
  starter: boolean;                  // titular x banco
  captain?: boolean;
}
```

### 3.1. Por que o cronômetro é "âncora + timestamp"

Guardar `minuto atual` obrigaria o servidor a transmitir ~1×/s. Em vez disso:

- `baseMs` = tempo decorrido na fase **quando o operador mexeu pela última vez**
- `updatedAt` = quando isso aconteceu
- `running` = se está correndo

O overlay calcula localmente, a 60fps, sem tráfego de rede:

```ts
elapsed = running ? baseMs + (Date.now() - updatedAt) : baseMs
```

Ações do operador (`start`, `pause`, `set`, `period`, `stoppage`) só re-ancoram esses 3 campos. Ver `shared/src/clock.ts`. O offset de exibição (2º tempo mostra 45:00+) vive em `PERIOD_DISPLAY_OFFSET_MS`.

### 3.2. Estado vs. efêmero

| Persistente (mora no estado)                  | Efêmero (é um `cue`, não fica salvo)        |
|----------------------------------------------|--------------------------------------------|
| placar, nomes, cores, escudos                | vinheta de gol                             |
| cronômetro (fase, running, base)             | wipe de replay                             |
| **visibilidade** de placar/relógio/escalação | animação de cartão / substituição (toast)  |
| conteúdo do lower third                      | —                                          |

Cues que têm efeito duradouro (`scoreboard:show`, `lineup:show`, ...) fazem **as duas coisas**: o servidor relaya o cue *e* atualiza `visibility`. Assim, se o OBS recarregar o Browser Source no meio do jogo, o overlay lê o snapshot e reaparece no estado certo — sem re-tocar a animação de entrada (aparece "já montado").

---

## 4. Protocolo WebSocket

Um socket em `ws://localhost:4000/ws`. Toda mensagem é JSON com campo `type`. Definição em [`shared/src/messages.ts`](shared/src/messages.ts).

### 4.1. Handshake

```jsonc
// cliente -> servidor, primeira mensagem
{ "type": "hello", "role": "overlay", "label": "OBS-PGM" }
{ "type": "hello", "role": "control", "label": "Operador" }

// servidor -> cliente, imediatamente após o hello
{ "type": "state:snapshot", "state": { /* OverlayState completo */ } }
{ "type": "clients", "overlay": 1, "control": 1 }
```

### 4.2. Cliente → Servidor (`InboundMessage`)

| `type`           | payload                                             | efeito |
|------------------|----------------------------------------------------|--------|
| `hello`          | `{ role, label? }`                                  | registra o papel |
| `state:request`  | —                                                  | pede um novo snapshot |
| `state:patch`    | `{ patch: DeepPartial<OverlayState> }`              | deep-merge no estado, `rev++`, broadcast snapshot |
| `score`          | `{ team, delta? , value? }`                         | atalho: `delta:+1` ou `value:3` no placar |
| `clock`          | `{ op: { action: 'start'\|'pause'\|'set'\|'period'\|'stoppage', ... } }` | re-ancora o cronômetro |
| `cue`            | `{ cue: Cue }`                                      | servidor relaya + (se aplicável) mexe em `visibility` |
| `sheets:import`  | `{ parts?: ['config'\|'lineup:home'\|'lineup:away'] }` | importa da planilha |

Exemplos:

```jsonc
{ "type": "score", "team": "home", "delta": 1 }

{ "type": "state:patch", "patch": {
    "teams": { "home": { "name": "Aranãs FC", "shortName": "ARA", "color": "#0b6e4f" } }
} }

{ "type": "clock", "op": { "action": "start" } }
{ "type": "clock", "op": { "action": "set", "ms": 2520000 } }      // 42:00
{ "type": "clock", "op": { "action": "period", "period": "2H" } }
{ "type": "clock", "op": { "action": "stoppage", "minutes": 3 } }

{ "type": "cue", "cue": { "name": "goal", "team": "home", "player": "9 - Cauã", "assist": "10 - Léo" } }
{ "type": "cue", "cue": { "name": "scoreboard:show" } }
{ "type": "cue", "cue": { "name": "lineup:show", "team": "home" } }

{ "type": "sheets:import", "parts": ["config", "lineup:home", "lineup:away"] }
```

### 4.3. Servidor → Cliente (`OutboundMessage`)

| `type`            | payload                                    | quando |
|-------------------|-------------------------------------------|--------|
| `state:snapshot`  | `{ state: OverlayState }`                  | no connect + após qualquer alteração |
| `cue`             | `{ cue, id, ts }`                          | relay de um cue (`ts` = `Date.now()` do servidor, p/ sincronizar) |
| `sheets:result`   | `{ ok, error?, summary? }`                 | fim de uma importação |
| `clients`         | `{ overlay, control }`                     | conexão/desconexão de clientes |
| `error`           | `{ message }`                              | patch inválido, planilha ilegível, etc. |

O overlay **ignora** `cue` cujo `ts` seja muito antigo (ex: > 5 s) para não disparar animações acumuladas após reconexão.

### 4.4. Catálogo de cues (`Cue`)

```ts
{ name: 'scoreboard:show' | 'scoreboard:hide' }          // + visibility.scoreboard
{ name: 'clock:show' | 'clock:hide' }                    // + visibility.clock
{ name: 'lineup:show', team } | { name: 'lineup:hide' }  // + visibility.lineup
{ name: 'lowerThird:show', title, subtitle? } | { name: 'lowerThird:hide' }  // + estado
{ name: 'goal', team, player?, assist? }                 // vinheta temporária, auto-hide
{ name: 'card', team, player?, card: 'yellow'|'red' }    // toast temporário
{ name: 'sub', team, playerIn, playerOut }               // toast temporário
{ name: 'replayWipe' }                                   // transição de replay
{ name: 'replay:enter' | 'replay:seam' | 'replay:exit' } // wipe entrar / trocar take / sair
```

> Replay: o `server` guarda uma lista de **takes** (arquivos gravados pelo Replay Buffer
> ou por câmeras independentes via plugin obs-source-record) em `state.replay.takes`, uma
> `queue` de ids pra tocar em sequência e `speed` (100/50/25 = câmera lenta). `obs.ts`
> emenda os takes e emite `seam`/`live` pro `index.ts` disparar os cues. Ver OBS-REPLAY.md
> e REPLAY-CAMERAS.md.

---

## 5. Como o overlay toca as animações

**Um `<Player>` por elemento visual**, todos `position: absolute` sobre um root transparente, cada um com seu `playerRef`.

Cada composição tem uma linha do tempo em 3 trechos:

```
frame 0 ───────── IN ───────────── HOLD ──────────── OUT ───────── durationInFrames
        entrada (spring)   estado fixo (loop-safe)     saída (spring)
```

Constantes por composição: `IN_FRAMES`, `HOLD_FRAME` (= IN_FRAMES), `OUT_START`.

| Situação                                  | Ação no `playerRef` |
|-------------------------------------------|---------------------|
| cue `scoreboard:show`                     | `seekTo(0); play()` → `pause()` ao chegar em `OUT_START` (via `timeupdate`) |
| cue `scoreboard:hide`                     | `seekTo(OUT_START); play()` → para no fim |
| snapshot com `visibility.scoreboard=true` e player parado no 0 | `seekTo(HOLD_FRAME)` sem `play()` (aparece montado, sem re-animar) — caso do refresh do OBS |
| snapshot com `visibility.scoreboard=false` | `seekTo(0)` |
| cue `goal`                               | Player do stinger: `seekTo(0); play()`, `onEnded` → esconde sozinho |
| dados mudaram (placar, nome)             | só atualiza `inputProps`; sem tocar no timeline |

Isso te dá **preview no Remotion Studio** (`npm run studio`) e **controle ao vivo** via Player, como você pediu.

---

## 6. Composições Remotion iniciais

| Composição      | id             | Props (do estado)                                              | Notas |
|-----------------|----------------|---------------------------------------------------------------|-------|
| Placar          | `Scoreboard`   | `competition, teams, score`                                    | entra e fica fixo; troca de número anima só o dígito |
| Cronômetro      | `GameClock`    | `clock` (calcula tempo local), `periodLabel`                   | pode ser sub-elemento do placar ou peça separada |
| Escalação       | `Lineup`       | `team: TeamInfo, lineup: Lineup`                               | entrada em cascata (stagger) dos 11 titulares + técnico |
| Vinheta de gol  | `GoalStinger`  | `team: TeamInfo, player?, assist?`                             | ~4 s, chamativa, `durationInFrames` fixo, auto-hide |

Todas em **1920×1080 @ 30fps** (`CANVAS` em `shared/src/defaults.ts`), fundo transparente.

---

## 7. Render com canal alpha (pré-render opcional)

Elementos ao vivo rodam no Player. Se algum precisar ser pré-renderizado como vídeo (ex: stinger muito pesado), o mesmo projeto Remotion do `overlay/` renderiza via CLI:

```bash
# WebM VP8 com alpha (recomendado p/ Browser Source do OBS via arquivo local)
npm run render -- GoalStinger out/goal.webm --codec=vp8 --pixel-format=yuva420p

# WebM VP9 com alpha (menor, mais lento)
npm run render -- GoalStinger out/goal.webm --codec=vp9 --pixel-format=yuva420p

# ProRes 4444 com alpha (p/ edição / máxima qualidade)
npm run render -- GoalStinger out/goal.mov --codec=prores --prores-profile=4444
```

`script "render"` no `overlay/package.json` = `remotion render src/index.ts`.
Para usar no OBS: **Media Source** apontando para o `.webm` (marcar "loop" só se fizer sentido).

---

## 8. Google Sheets — formato e setup

### 8.1. Setup da API (Service Account, sem OAuth interativo)

1. [console.cloud.google.com](https://console.cloud.google.com) → criar projeto.
2. **APIs & Services → Enable APIs** → habilitar **Google Sheets API**.
3. **Credentials → Create Credentials → Service Account** → criar (sem papéis).
4. Na service account → **Keys → Add Key → JSON** → baixar. Salvar como `server/credentials.json` (já no `.gitignore`).
5. Copiar o e-mail da service account (algo como `overlay-bot@projeto.iam.gserviceaccount.com`).
6. Abrir a planilha no Google Sheets → **Compartilhar** → colar esse e-mail com permissão **Leitor**.
7. Preencher `server/.env` a partir de `server/.env.example` (`GOOGLE_SHEETS_ID`, `GOOGLE_CREDENTIALS_PATH`).

### 8.2. Formato esperado da planilha

Três abas (nomes configuráveis no `.env`):

**Aba `Config`** — pares chave/valor (coluna A = chave, coluna B = valor):

| chave              | valor          |
|--------------------|----------------|
| competition        | COPA ARANÃS    |
| home.name          | Aranãs FC      |
| home.shortName     | ARA            |
| home.color         | #0b6e4f        |
| home.secondaryColor| #ffffff        |
| home.logoUrl       | /logos/ara.png |
| away.name          | Rival EC       |
| away.shortName     | RIV            |
| away.color         | #b3282d        |
| away.secondaryColor| #ffffff        |
| away.logoUrl       | /logos/riv.png |

**Abas `Casa` e `Visitante`** — uma linha de cabeçalho + jogadores:

| numero | nome        | posicao | titular | capitao |
|--------|-------------|---------|---------|---------|
| 1      | Cauã        | GK      | sim     |         |
| 4      | Rodrigo     | DF      | sim     | sim     |
| 10     | Léo         | MF      | sim     |         |
| 23     | Vitinho     | FW      | não     |         |

- `posicao` ∈ `GK, DF, MF, FW` (aceita também `goleiro/zagueiro/meia/atacante`).
- `titular` / `capitao`: `sim/não`, `x`, `true/false`, `1/0`.
- Técnico: linha com `numero` vazio e `posicao` = `TEC` (ou aba tem célula `coach` em `Config`: `home.coach` / `away.coach`).

### 8.3. Fluxo de importação

```
control-panel  ──{sheets:import, parts}──▶  server
                                             │ googleapis → lê abas
                                             │ parseia → StatePatch (teams + lineups)
                                             │ merge no estado, rev++
                                             ├──{state:snapshot}──▶  todos
                                             └──{sheets:result, ok, summary}──▶ control-panel
```

Também exposto como `POST http://localhost:4000/api/sheets/import` (body `{ parts?: [...] }`) para teste via curl.

---

## 9. Rodando localmente (resumo — detalhe no README após implementação)

```bash
npm install                    # instala os 4 workspaces
cp server/.env.example server/.env   # e preencher
npm run dev                     # sobe server:4000, overlay:5173, control-panel:5174
```

**OBS → Sources → + → Browser**:
- URL: `http://localhost:5173`
- Largura 1920, Altura 1080
- Marcar **"Shutdown source when not visible"** desmarcado; **"Refresh browser when scene becomes active"** opcional
- Custom CSS: deixar vazio (o app já é transparente). Se aparecer fundo preto, adicionar `body { background: rgba(0,0,0,0); }`.
- FPS: 30 (bater com `CANVAS.fps`).

Abrir `http://localhost:5174` numa janela normal do navegador (segunda tela do operador) — **não** adicionar no OBS.

---

## 10. Decisões abertas para você confirmar

1. **Cronômetro dentro do placar** ou peça separada com show/hide independente? (proposta: separada, `visibility.clock`)
2. **Escudos**: servidos como arquivos locais em `overlay/public/logos/` (proposta) ou URLs externas na planilha?
3. **Formação visual** na escalação: lista simples (proposta inicial) ou desenho do campo com posições?
4. **Persistência**: estado só em RAM (proposta — reinício do server zera) ou snapshot em `server/state.json` a cada mudança para sobreviver a restart?
5. **Autenticação do painel**: nenhuma, tudo em `localhost` (proposta), ou um token simples?
6. **fps**: 30 (proposta) ou 60?
7. Stack do painel e overlay: **React + Vite + TypeScript** (proposta). OK?
