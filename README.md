# Copa Aranãs — Overlays de transmissão (Remotion + OBS)

Overlays animados para transmissão de futebol no OBS, **sem chroma key**: o overlay
roda como Browser Source com canal alpha real do Chromium.

| Pasta            | O que é                                                        | Porta |
|------------------|---------------------------------------------------------------|-------|
| `shared/`        | Schema do estado + protocolo WebSocket (TypeScript)           | —     |
| `server/`        | Backend local (Express + ws) — fonte da verdade do estado     | 4000  |
| `overlay/`       | React + `@remotion/player` — entra no OBS (fundo transparente)| 5173  |
| `control-panel/` | Interface do operador (não entra no OBS)                      | 5174  |

> **No dia da transmissão:** 2 cliques em **`PAINEL.bat`** → **▶ INICIAR TUDO**.
> É um painel de controle (Python/tkinter, `monitor/`) que liga/desliga/reinicia os
> servidores, mostra o IP do PC e as portas no ar, e tem botões pros travamentos comuns.
> Sem Python? Use o `INICIAR.bat`.

- **👉 Dia do jogo (5 passos, comece aqui):** [DIA-DO-JOGO.md](DIA-DO-JOGO.md)
- **Instalar num PC novo:** [INSTALL.md](INSTALL.md)
- **App do operador (Android):** [MOBILE.md](MOBILE.md)
- **App do operador (iPhone / Safari):** [IOS.md](IOS.md)
- **Replay instantâneo pelo OBS (câmera lenta, fila de takes):** [OBS-REPLAY.md](OBS-REPLAY.md)
- **Câmeras extras (grava a fonte só dela → take):** [REPLAY-CAMERAS.md](REPLAY-CAMERAS.md)
- **Moldura de patrocínio (estilo Cazé TV):** [PATROCINIO-OBS.md](PATROCINIO-OBS.md)
- **Replay Studio (pausa, zoom, linha de impedimento 2D/3D):** [REPLAY-STUDIO.md](REPLAY-STUDIO.md)
- **Ouvinte do narrador + momentos do jogo (substituição, cartão, intervalo, fim…):** [NARRADOR.md](NARRADOR.md)
- **Celulares da equipe (corte no ATEM, câmera sem fio, intercom):** [EQUIPE.md](EQUIPE.md)
- **Arquitetura, schema e protocolo:** [DESIGN.md](DESIGN.md)

---

## 1. Rodar tudo localmente

Pré-requisito: **Node 18+** (testado no Node 24).

```bash
npm install          # instala os 4 workspaces (o Remotion baixa bastante coisa; pode demorar)
npm run dev           # sobe server:4000 + overlay:5173 + control-panel:5174 juntos
```

- **Overlay:**  http://localhost:5173  (é o que vai no OBS)
- **Painel do operador:**  http://localhost:5174  (abrir numa janela normal do navegador)
- **Estado (debug):**  http://localhost:4000/api/state

Para rodar separadamente: `npm run dev:server`, `npm run dev:overlay`, `npm run dev:panel`.

### Fluxo rápido de teste (dados fictícios)

1. Abra o painel (5174) e o overlay (5173) lado a lado.
2. No painel: **Google Sheets → importar da planilha** (carrega times e escalações fictícios).
3. **No ar → Placar → mostrar** — o placar entra animado no overlay.
4. **Placar:** +/- gols. **Cronômetro:** iniciar / corrigir tempo / acréscimos.
5. **Vinheta de gol:** escolha o time, digite o autor, **TOCAR VINHETA DE GOL**.
6. **No ar → Escalação → ARA/RIV** para mostrar a escalação; **esconder** para sair.

Recarregar o overlay (F5) reconstrói o estado atual do servidor — o que estava "no ar" reaparece.

---

## 2. Configurar como Browser Source no OBS

1. **Sources → + → Browser**.
2. **URL:** `http://localhost:5173`
3. **Largura:** 1920 · **Altura:** 1080 · **FPS:** 30
4. Deixe **"Custom CSS"** vazio (o app já é transparente). Se aparecer fundo preto:
   `body { background: rgba(0,0,0,0); }`
5. Recomendado: desmarcar *"Shutdown source when not visible"* e *"Refresh browser when scene becomes active"* (para o overlay não reconectar toda hora).
6. O painel (`:5174`) **NÃO** deve ser adicionado no OBS — é só para o operador.

---

## 3. Render com canal alpha (opcional)

Elementos rodam ao vivo no Player. Se precisar pré-renderizar algum como vídeo:

```bash
cd overlay

# WebM VP8 com alpha
npm run render -- GoalStinger out/goal.webm --codec=vp8 --pixel-format=yuva420p

# ProRes 4444 com alpha
npm run render -- GoalStinger out/goal.mov --codec=prores --prores-profile=4444

# Preview visual das composições
npm run studio
```

---

## 4. Google Sheets (dados reais de pré-jogo)

Sem `GOOGLE_SHEETS_ID` + `credentials.json`, o servidor devolve **dados fictícios** — dá para
testar tudo sem configurar nada.

Para usar uma planilha real:

1. [console.cloud.google.com](https://console.cloud.google.com) → novo projeto → **habilitar Google Sheets API**.
2. **Credentials → Create Credentials → Service Account** → **Keys → Add Key → JSON**.
3. Salve o JSON como `server/credentials.json`.
4. Compartilhe a planilha com o e-mail da service account (permissão **Leitor**).
5. Copie `server/.env.example` para `server/.env` e preencha `GOOGLE_SHEETS_ID` e `GOOGLE_CREDENTIALS_PATH`.

**Formato da planilha** (nomes de aba configuráveis no `.env`):

- Aba **`Config`** — coluna A = chave, coluna B = valor:
  `competition`, `home.name`, `home.shortName`, `home.color`, `home.secondaryColor`, `home.logoUrl`,
  e os equivalentes `away.*`.
- Abas **`Casa`** e **`Visitante`** — cabeçalho + linhas:
  `numero | nome | posicao | titular | capitao`
  (`posicao` ∈ GK/DF/MF/FW; `titular`/`capitao` = sim/não; técnico = linha com `posicao` = `TEC`).

Ver seção 8 do [DESIGN.md](DESIGN.md) para o detalhe completo.

---

## Estado da implementação

MVP funcional com dados fictícios: placar, cronômetro, escalação, vinheta de gol, lower third,
importação de planilha (com fallback fictício), reconexão automática.
Próximos passos e decisões em aberto: seção 10 do [DESIGN.md](DESIGN.md).
