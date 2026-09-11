# Replay instantâneo (app + OBS)

Fluxo: **gol → "GRAVAR REPLAY"** (o OBS salva os últimos segundos) → **"▶ Replay"**
(o OBS toca a **vinheta** e emenda o lance) → volta ao vivo sozinho quando acaba
(ou botão **"AO VIVO"**).

Botões no app: modo **operador** (seção placar/jogo) e no **painel** (aba Jogo → card "Replay (OBS)").

## São três coisas separadas no card

1. **Estilos** (`▶ Replay`, `▶ Câmera Lenta`…) — tocam **o último lance do programa** que
   você gravou com **GRAVAR REPLAY**, na cena/velocidade daquele estilo, e voltam ao vivo
   sozinhos. Cada estilo = cena do OBS + Media Source + velocidade + toca vinheta?.
   Configura no PAINEL.bat → card **"Replay (OBS)"**.
2. **Sequências** (`▶▶ Nome`) — trocas de cena **pré-montadas** no PAINEL.bat (ex: lance do
   programa → câmera do cinegrafista → uma cena de detalhe → volta). Um botão por sequência,
   troca automática. Configura em **"Sequências de replay"**.
3. **Clipes gravados** — a lista embaixo, cada um com a **miniatura** (um frame). Cada
   **GRAVAR REPLAY** e cada trecho de câmera vira um clipe aqui. **▶** joga aquele clipe
   no ar na hora — serve **durante a transmissão inteira**, com ou sem replay. 📼 = lance
   do programa, 🎥 = câmera independente.

Para gravar câmeras separadas (cinegrafista com celular, câmera extra), veja
**REPLAY-CAMERAS.md**.

---

## Configurar o OBS (uma vez)

Precisa de **OBS 28 ou mais novo** (o WebSocket já vem embutido).

### 1. Ligar o WebSocket do OBS
- Menu **Ferramentas → Configurações do Servidor WebSocket**
- Marque **Ativar servidor WebSocket**
- Porta: **4455** (padrão)
- Anote a **senha** (botão "Mostrar senha")

### 2. Ligar o Replay Buffer
- **Configurações → Saída** → seção **Replay Buffer** → marque **Ativar Replay Buffer**
- **Tempo máximo de replay**: quantos segundos o replay vai ter (ex.: `30`)
- OK. Na doca **Controles** (canto inferior direito), clique em **Iniciar Replay Buffer**
  (tem que estar ligado o jogo todo — ele grava sempre os últimos X segundos em memória)

### 3. Criar a cena e a fonte de replay
- Crie uma cena nova chamada **`REPLAY`**
- Dentro dela, adicione uma **Fonte de Mídia** chamada **`ReplayFile`**
  - pode deixar o arquivo em branco (o app preenche na hora)
  - desmarque "repetir"
- (opcional) coloque nessa cena a mesma câmera/placar que tem na cena ao vivo, pra
  transição ficar suave

### 3b. Vinheta de replay (opcional, já configurada)
A vinheta oficial (`00 - Arquivos\06 - Vinhetas transmissão\Replay-Vinheta.webm`) toca
**antes** do vídeo do replay, automático. Pra criar do zero num PC novo:
```
node server/setup-vinheta-replay.mjs
```
Isso cria a cena `REPLAY-VINHETA` com a Media Source `VinhetaFile` apontando pro
arquivo. Quando ela termina de tocar, o `server` troca sozinho pra cena `REPLAY` e
toca o replay de verdade — não precisa mexer em nada na hora do jogo. Se a cena
`REPLAY-VINHETA` não existir, o replay toca direto (sem vinheta), sem quebrar nada.

### 4. Configurar no PAINEL.bat (não é mais no `.env`)
Abre o **PAINEL.bat** → card **"Replay (OBS)"**:

- **Cena do replay** + **Fonte de Mídia** — onde toca o lance do programa (`REPLAY` / `ReplayFile`).
- **Clipes de câmera (🎥 cinegrafista)** — cena + fonte onde tocam os clipes das câmeras
  independentes (ex: `Replay-Take-Detalhes`, com outro visual). **Vazio = tocam na mesma
  cena do replay acima.** Uma câmera pode ter uma cena ainda mais específica na sua própria
  linha no card "Câmeras / OBS" — essa vence esta.
- **Cena "ao vivo"** — pra onde o replay volta quando acaba (menu com as cenas do OBS).
  Vazio = volta pra cena que estava no ar antes.
- **Vinheta** — cena + fonte de mídia da vinheta (padrão `REPLAY-VINHETA` / `VinhetaFile`).
- **Estilos** — a tabela: nome + velocidade + toca vinheta? Já vem com "Replay" (100%) e
  "Câmera Lenta" (50%).

Vale na hora, sem reiniciar. (O `.env` — `OBS_REPLAY_SCENE`, `OBS_REPLAY_CAM_SCENE`,
`OBS_VINHETA_*`, `OBS_LIVE_SCENE` — só semeia isso na primeira vez.)

### Conferir
No PAINEL.bat, card **"Câmeras / OBS"** deve mostrar o ponto **verde** ("OBS conectado").
Senão, confere a senha do WebSocket.

---

## Como usar no jogo

| Momento | Botão | O que acontece |
|---|---|---|
| Aconteceu o gol/lance | **● GRAVAR REPLAY** | OBS salva os últimos ~30s = um clipe novo na lista |
| Quer mostrar | **▶ Replay** (ou outro estilo) | vinheta + o último lance na cena/velocidade do estilo, wipe + selo |
| Vários ângulos / cenas | **▶▶ Sequência** | roda a sequência pré-montada no PAINEL.bat |
| Mostrar um clipe antigo / de câmera | **▶** no clipe da lista | joga aquele clipe no ar na hora |
| — | (automático) | quando o vídeo termina, volta pra cena ao vivo |
| Quer cortar antes | **◀ AO VIVO** | volta pra cena ao vivo na hora |

Cada "GRAVAR" salva um clipe novo (guarda os últimos 20). Os estilos tocam sempre o **último**
lance do programa.

## Observação

Os arquivos de replay ficam na pasta de gravação do OBS (Configurações → Saída → Gravação).
De vez em quando é bom limpar essa pasta.
