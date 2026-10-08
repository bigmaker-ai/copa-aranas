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
