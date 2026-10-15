# Replay Studio — navegar no replay ao vivo (pausa, câmera lenta, zoom)

Programa à parte, estilo "EVS": lista **todos** os vídeos de replay, você navega no lance
(pausa, quadro a quadro, câmera lenta, zoom) e **tudo sai igual e na hora no OBS**.

```
REPLAY-STUDIO.bat ──► janela do operador  (http://127.0.0.1:4000/replay-studio)
                         │  cada ação vai pelo WebSocket do servidor
                         ▼
OBS: cena "REPLAY MANUAL" ──► fonte navegador  (http://127.0.0.1:4000/replay-out)
                               toca o MESMO arquivo e copia posição/pausa/velocidade/zoom
```

Diferente do replay "automático" (estilos/sequências, Media Source): aqui a velocidade muda
**sem recarregar** o vídeo, o zoom é suave e o quadro a quadro é exato.

## Primeira vez (2 min)

1. Abra o **PAINEL.bat** (servidor ligado) e o OBS.
2. Abra o **REPLAY-STUDIO.bat**.
3. Clique em **⚙** e depois em **Montar / atualizar cena no OBS**. Isso cria a cena `REPLAY MANUAL`
   com a fonte navegador no tamanho e fps do canvas, já com o áudio no mixer do OBS.
4. (Opcional) Arraste o **overlay** (selo REPLAY / placar) para dentro da cena `REPLAY MANUAL`,
   por cima da fonte.
5. O formato de gravação do OBS deve ser **MP4 fragmentado** ou **MKV** (Configurações → Saída →
   Gravação). Os dois tocam no Studio.

## Na transmissão

| Ação | Como |
|---|---|
| Gravar o lance | **⏺ GRAVAR REPLAY** (Replay Buffer ligado no OBS) — fora do ar já abre o clipe novo |
| Abrir um clipe | clique na lista (no ar: **duplo clique**, pra não trocar sem querer) |
| Tocar / pausar | `Espaço` · `K` pausa |
| Quadro a quadro | `←` `→` · `Shift`+`←` `→` = 1 segundo |
| Arrastar na linha do tempo | clique e arraste na barra |
| Câmera lenta | botões 0.1 … 2x, a barra de velocidade, `J`/`L`, ou as teclas `1`–`8` |
| Zoom | **roda do mouse** no ponto que quer ampliar · arrastar move · duplo clique = sem zoom · `+` `−` `0` |
| Trecho | `I` marca entrada · `O` marca saída · `R` repete o trecho |
| Colocar no ar | **▶ NO AR** ou `Enter` |
| Voltar ao vivo | **AO VIVO** ou `Esc` |

- **selo + wipe** marcado: ao entrar e ao sair do ar, o overlay toca o wipe e mostra o selo REPLAY.
- **suave**: o zoom desliza até o ponto. Desmarcado, o zoom corta seco.
- **Som no ar**: "só em 1x" (o padrão) deixa a saída muda na câmera lenta.
- O mini-mapa (canto) aparece com zoom e mostra o quadro inteiro. Clique nele para mover o zoom.
- Fora do ar a saída **continua seguindo** o Studio. Então, ao apertar NO AR, já entra no quadro certo.
- Fechar e reabrir o Studio retoma o mesmo clipe e o mesmo ponto, sem mexer no que está no ar.

## Impedimento 3D (campo calibrado): o jeito principal

Com a câmera num tripé (ela só gira e dá zoom), basta calibrar **uma vez no começo de cada
jogo**. Depois, em qualquer replay, o programa se acha sozinho: ele compara o fundo do quadro
(placas, alambrado, arquibancada) com os quadros calibrados e segue a câmera quadro a quadro
dentro do clipe. Você só clica no pé do defensor e do atacante.

**No começo do jogo (aba CAMPO 3D):**
1. **＋ novo jogo (campo novo)**.
2. Abra um clipe com a câmera **bem aberta**. Pause num quadro que mostre uma grande área e clique
   em **＋ grande área**. A foto desse quadro vira uma "referência".
3. Escolha a marcação na lista (G1, G3, PK…) e clique nela no quadro. Dê zoom com a roda do mouse
   para acertar o ponto. Marque **pelo menos 4** pontos que apareçam e, se der, vários pontos ao
   longo da **linha de fundo**. As linhas tracejadas do modelo têm que cair em cima das linhas do
   campo. O painel mostra o erro médio (bom: abaixo de 2 px) e a altura estimada da câmera.
4. **Concluir**. Faça o mesmo com a **outra grande área** e com o **meio de campo**
   (+ meio de campo: precisa da **marca do centro C**, de M1/M2 e de 4+ pontos no círculo).
   O programa usa a referência mais perto do lance.
5. Mudou de campo? **＋ novo jogo**. Jogos anteriores ficam na lista.

**No replay:** abra o clipe. O selo "3D" mostra "mapeando câmera…" e depois "câmera mapeada".
Pause no passe, aperte `D`, clique no pé do último defensor, aperte `A` e clique no atacante.
`V` coloca no ar. Aparecem:
- as linhas no gramado, de lateral a lateral;
- a **parede** translúcida em pé (2,2 m);
- a marca no chão sob cada jogador;
- a **distância** entre os dois (ex: "1,38 m").

As caixas **parede** e **distância** ligam e desligam cada uma. Se você mudar de quadro, as
linhas se relocalizam sozinhas.

Testado com um vídeo sintético de câmera em tripé girando e com zoom de até 2x: o pé do jogador
caiu a 0–8 cm da posição real no campo e a distância saiu com 2 cm de erro.

**Limites:**
- Zoom muito fechado, só com gramado, pode não ter fundo para comparar. Nesse caso, marque uma
  referência mais perto daquele enquadramento ou use o modo 2 linhas (abaixo).
- O meio de campo sem a marca do centro é matematicamente ambíguo, por isso ela é obrigatória.
- Precisa do Python com OpenCV (`pip install opencv-python numpy`) no PC do servidor.

## Linha de impedimento (modo 2 linhas, sem calibração)

No quadro pausado, o programa desenha as linhas **na perspectiva do campo**: uma azul no último
defensor, uma vermelha no atacante e a faixa entre elas. Não precisa de IA nem das medidas do campo.

1. Pause no momento do passe (quadro a quadro com `←` `→`).
2. **📐 calibrar** (`C`): clique 2 pontos numa linha do campo **paralela à linha de fundo**
   (linha A). Depois, 2 pontos de **outra** linha paralela (linha B). Bons pares:
   - linha da grande área + linha de fundo;
   - linha da grande área + linha da pequena área;
   - linha do meio-campo + linha da grande área (lance longe da área).
   Quanto mais longe uma linha da outra e mais compridos os trechos clicados, mais precisa fica a calibração.
3. **+ defensor** (`D`): clique no chão, debaixo da parte do corpo do último defensor mais perto do gol.
   **+ atacante** (`A`): o mesmo para o atacante.
4. **LINHAS NO AR** (`V`): as linhas entram na saída com animação. Elas só aparecem com o vídeo
   **pausado**. Se der play, elas somem, e voltam quando pausar de novo.
5. Opcional, **fim** (`F`): clique na lateral do outro lado do campo para as linhas pararem ali,
   em vez de irem até a borda da imagem e entrarem na arquibancada.

- Todos os pontos (amarelos A/B, círculos dos jogadores, losango do fim) podem ser **arrastados**
  para ajustar, com as linhas no ar ou não. `Backspace` desfaz o último ponto e `X` apaga tudo.
- O zoom continua funcionando: dá para ampliar o lance com as linhas por cima.
- Trocar de clipe apaga a calibração, porque ela vale só para aquele enquadramento.
- A calibração considera a imagem "reta". Lente grande-angular muito curva (olho de peixe) entorta
  as linhas do campo e pode tirar alguns centímetros de precisão nas bordas.

## De onde vêm os vídeos

Da pasta de gravação do OBS (Replay Buffer + gravações), da pasta `OBS_CAM_DIR` (se tiver) e
das pastas dos takes da lista (câmeras). O servidor só entrega vídeo dessas pastas.

## Outro PC na rede

`REPLAY-STUDIO.bat 192.168.0.10` (IP do PC do OBS/servidor). O endereço aparece no **⚙**.

## Problemas

- **"não consegui abrir esse vídeo"**: troque o formato de gravação para MP4 fragmentado ou MKV
  (H.264). HEVC/AV1 podem não tocar no navegador.
- **Saída preta no OBS**: clique com o botão direito na fonte → *Atualizar*. Ou clique em
  **Montar / atualizar cena** de novo.
- **Ver se a saída está seguindo**: abra `http://127.0.0.1:4000/replay-out?debug` (mostra o tempo e o zoom).


## Visual do replay (overlay)

- **Transição:** barras diagonais rápidas (0,6 s) cruzando a tela — sem texto.
- **Durante o replay:** tela limpa — o placar sai sozinho e volta quando o replay acaba.
- **Selo:** "REPLAY" animado no canto de cima (faixas correndo + bolinha piscando).

## Autor do gol

Painel → aba Jogo → **⚽ Autor do gol**. Uns minutos depois de cada gol (padrão 3 min; dá pra
escolher 30 s a 5 min), entra no canto de baixo a animação com quem fez o gol — **nunca em cima
do replay/vinheta/patrocínio** (espera voltar pro ao vivo).
- Jogador do cadastro (achado pelo número e/ou nome) → versão com **foto**, escudo, minuto e placar.
- Não achou (apelido, jogador novo) → o **nome que o narrador falou** (+ número, se falou).
- Antes de ir pro ar dá pra **corrigir o nome/número**, mandar **agora** ou **cancelar**.
  Gol anulado tira o autor da fila. Botões 🧪 testam as duas versões.


## 📺 Intervalo e Começaremos em instantes

Montadas pelo **MONTAR TUDO NO OBS** (aba Preparar), junto com replay, Replay Studio, placar e a tela de
patrocínio: cenas **"[CA] Começaremos em instantes"** e **"[CA] Intervalo"**.
- Propagandas: os vídeos da pasta escolhida (painel → Jogo → 📺 → ⚙) tocam um atrás do outro, em loop.
  Com propaganda, por cima só uma faixa ("INTERVALO · RAN 0×0 AVP"); sem pasta, tela inteira com
  confronto, placar/gols ou rodada/estádio/horário e as logos dos patrocinadores.
- **Mic mutado sozinho**: entrou numa dessas cenas (pelo botão ou direto no OBS) → as capturas de áudio
  (microfones, desktop, câmera) são mutadas — só fica o som das propagandas; saiu → volta só o que o
  sistema mutou. Dá pra escolher exatamente quais fontes mutar.


## Os dois replays

1. **Replay do lance (o do dia a dia)** — depois do lance, conte até 5 e aperte **● GRAVAR REPLAY**;
   **▶ REPLAY** mostra só os **últimos 12 s** (ajustável: 8–30 s, cartão "🎥 Replay e gravação do jogo"),
   com as barras na entrada e na saída, e volta sozinho. Apertou ▶ logo depois do GRAVAR? Ele espera o
   arquivo ficar pronto (não toca o anterior).
   **Gol** (marcado no painel ou pela voz): o lance em **1x** e depois o **mesmo lance em câmera lenta**, sozinho.
2. **Gravação do jogo inteiro (backup)** — começa sozinha quando a bola rola e para no fim de jogo,
   em partes de 5 min (3–15). Cada parte pronta aparece no **Replay Studio** como "🎥 Jogo · parte N · 11'–15'"
   pra rever qualquer lance antigo. **📂 FECHAR A PARTE AGORA**: fecha e começa outra na hora (~1 s de
   corte) — o trecho até agora fica disponível já. Parou à mão no meio do jogo: não religa sozinho.

3. **Gravação completa de cada celular** — cada câmera de celular grava o jogo todo (pedaços de 5 min);
   aparecem no Replay Studio como "📱 Nome · 14:05–14:10 (gravação completa)". Ficam 2 dias no PC
   (pasta da gravação → `celulares/<nome>`), depois saem sozinhas.
- Câmeras da ATEM uma por uma: a ATEM Mini Pro só entrega pro PC o que está NO AR (isso já é a
  "gravação do jogo inteiro"). Pra ter cada câmera separada: ATEM Mini Pro **ISO** (grava as 4 entradas
  no SSD) ou o cartão de memória de cada câmera.

## 🔲 Multiview da ATEM (backup de lance polêmico)

A ATEM Mini Pro (sem ISO) não grava cada câmera. A saída **HDMI OUT** dela mostra o multiview
(todas as câmeras juntas); um cabo HDMI OUT → **Cam Link 4K** traz isso pro PC e o servidor grava
com o ffmpeg (x264 leve, sem passar pelo OBS), em partes de 5 min, na pasta `multiview` da gravação.

- liga sozinho quando a bola rola e para no fim de jogo (cartão 🎥 → "multiview da ATEM")
- cada lance (⚑ marcar lance, ● gravar replay, gol) vira um take **🔲 Multiview — 23' …** no Studio;
  é só dar zoom na câmera que pegou o lance
- a gravação completa aparece como "🔲 Multiview · 14:05–14:10 (gravação completa)"
- o painel mostra uma foto do que a placa recebe: "NO SIGNAL" = o cabo da ATEM não está chegando
- o botão "HDMI da ATEM → multiview" coloca a saída HDMI no multiview (o sistema também confere ao gravar)

## 🎥 Replay limpo e um vídeo por câmera (out/2026)

- **Câmera limpa**: a Câmera Virtual do OBS mostra só a fonte da câmera (sem placar) — configurada no
  Preparar → "Câmera limpa pros replays" (CONFIGURAR, com o OBS fechado; ou no OBS: ⚙ da Câmera
  Virtual → Tipo de saída: Fonte). O servidor grava essa imagem o jogo inteiro (`gravador.ts`).
- **Replays saem dela**: ● GRAVAR REPLAY, o celular dos comentaristas e os lances/gols recortam da
  gravação limpa. Sem a câmera limpa gravando, volta pro Replay Buffer do OBS (com placar).
- **Um vídeo por câmera** no Replay Studio (aba JOGO INTEIRO): câmera limpa, multiview e cada
  celular. Por baixo são pedaços de 1 min; o servidor junta tudo num vídeo só com índice
  (`fmp4.ts`) — abre na hora e pula pra qualquer ponto, mesmo gravando.
- **Ao vivo, sem emenda**: enquanto grava, a lista oferece uma versão maior do mesmo vídeo a cada
  ~10 s (id `g~câmera~sessão~N`). Studio, celular (`/replay-mobile`) e a saída do OBS trocam pra
  versão maior sozinhos (`liveclip.js`: congela o quadro, troca, volta no mesmo ponto) — pausado é
  invisível; tocando, ~0,1 s de quadro segurado. No celular, **⏩ agora** pula pro momento atual.
- **Celular dos comentaristas** (app da equipe → aba ⏺ Replay): conta até 5 depois do lance e
  aperta; o replay entra no ar sozinho X s depois (painel → Replay: "📱 replay do celular vai pro ar").
- **Áudio**: o MONTAR TUDO muta o som dos vídeos de replay; fica só o áudio ao vivo (Mic/Aux + o
  áudio da câmera da ATEM, levado pras cenas de replay fora da tela).
- **Hierarquia**: com replay no ar, o botão do cinegrafista não corta (aparece "⛔ REPLAY NO AR").
