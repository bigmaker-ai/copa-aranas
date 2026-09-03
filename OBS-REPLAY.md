# Replay instantâneo (app + OBS)

Fluxo: **gol → "GRAVAR REPLAY"** (o OBS salva os últimos segundos) → **"REPLAY NO AR"**
(o OBS troca pra cena de replay e toca o vídeo, com o wipe animado por cima) → volta ao
vivo sozinho quando o vídeo acaba (ou botão **"AO VIVO"**).

Botões no app: modo **operador** (seção placar/jogo) e no **painel** (aba Jogo → card "Replay (OBS)").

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

### 4. Apontar o server pro OBS
No arquivo **`server/.env`** (crie se não existir), adicione:

```
OBS_URL=ws://127.0.0.1:4455
OBS_PASSWORD=cole-a-senha-do-passo-1-aqui
OBS_REPLAY_SCENE=REPLAY
OBS_REPLAY_SOURCE=ReplayFile
OBS_LIVE_SCENE=Ao Vivo
```

- `OBS_LIVE_SCENE` = o nome exato da sua cena principal. Se deixar em branco, o app volta
  pra cena que estava no ar antes do replay.

Reinicie o `npm run dev` depois de mexer no `.env`.

### Conferir
No painel → aba **Jogo** → card **"Replay (OBS)"** deve mostrar **● OBS conectado** (verde).
Se ficar vermelho, a mensagem diz o motivo (senha errada, WebSocket desligado, etc).

---

## Como usar no jogo

| Momento | Botão | O que acontece |
|---|---|---|
| Aconteceu o gol/lance | **● GRAVAR REPLAY** | OBS salva os últimos ~30s num arquivo |
| Quer mostrar | **▶ REPLAY NO AR** | OBS vai pra cena REPLAY, toca o vídeo, wipe + selo "REPLAY" |
| — | (automático) | quando o vídeo termina, volta pra cena ao vivo |
| Quer cortar antes | **◀ AO VIVO** | volta pra cena ao vivo na hora |

Dá pra gravar vários replays seguidos — cada "GRAVAR" salva um arquivo novo, e "REPLAY NO
AR" sempre toca o **último** que foi gravado.

## Observação

Os arquivos de replay ficam na pasta de gravação do OBS (Configurações → Saída → Gravação).
De vez em quando é bom limpar essa pasta.
