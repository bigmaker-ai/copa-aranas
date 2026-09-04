# Moldura de patrocínio (estilo Cazé TV)

O jogo encolhe pra uma janela e entra uma arte de patrocinador em volta, trocando
sozinha a cada 10s, com o jogo **deslizando** suave (não corta seco).

Botão no app do operador: **🏷️ PATROCÍNIO** — mostra por ~10s e volta ao vivo sozinho.
Duração no `server/.env` → `OBS_SPONSOR_SECONDS`.

---

## Como funciona

As 25 artes (`00 - Arquivos\02 - Patrocinadores\artes lado tela`) têm a janela verde
em posições diferentes. Em vez de refazer as artes, a cena põe **o jogo POR CIMA da
arte**, numa janela grande (1500×844) que cobre a janela verde de qualquer arte — as
**bordas** do patrocinador aparecem em volta, o verde some atrás do jogo.

```
cena "JOGO + PATROCINIO" (de baixo pra cima):
  Cor .................. fundo
  PATROCINIO-SLIDES ... arte girando (25 imagens, 10s cada, fade)
  jogo (captura) ...... janela 1500×844 @ 60,45   ← cobre o verde
  overlay (navegador) . mesma janela (placar encolhe junto)
```

---

## Montar (Claude faz o grosso)

### 1. Plugin Move Transition
Você já instalou. Confirme: caixa de **Transições** (parte de baixo do OBS) → **+** →
deve aparecer **"Move"** na lista.

### 2. Claude cria a cena
Com o **OBS aberto** (e o WebSocket ligado), o Claude roda um script que:
- copia as 25 artes pra `00 - Arquivos\02 - Patrocinadores\molduras-patrocinio\`
- cria a cena `JOGO + PATROCINIO` com o jogo/overlay na janela + o slideshow das artes

### 3. Você cria a transição Move (1 minuto, na UI)
1. Caixa de **Transições** → **+** → **Move** → nome **`Patrocínio`**
2. Engrenagem (Propriedades):
   - **Duração**: `700 ms`
   - **Movement type**: algo tipo "Ease In and Out"
   - Para a fonte **PATROCINIO-SLIDES**: **Position In** → entra deslizando de um lado
     (ex.: da direita). As outras fontes o Move anima sozinho entre os dois tamanhos.

### 4. Ligar o botão
- Deixe **`Patrocínio`** selecionada na caixa de transições (ela vira a transição padrão)
- Pronto: o botão **🏷️ PATROCÍNIO** no app troca pra cena `JOGO + PATROCINIO` e volta
  sozinho depois de `OBS_SPONSOR_SECONDS` (padrão 10s), sempre com o Move.

> Alternativa sem app: Configurações → **Atalhos** → tecla pra "Trocar para `Cena`" e
> outra pra "Trocar para `JOGO + PATROCINIO`".

---

## Ajuste fino
- **Placar some atrás da borda**: o overlay está na mesma janela do jogo, então o placar
  encolhe junto e não vaza. Quer o placar grande nos 10s? Tire o `Navegador` da cena
  `JOGO + PATROCINIO`.
- **Sobra um fiozinho de verde na borda**: aumente a janela do jogo (no script, `GAME`)
  ou peça o ajuste — dá pra medir a maior janela verde das 25 e cravar.
- **Trocar quais patrocinadores entram**: apague/adicione PNGs em
  `00 - Arquivos\02 - Patrocinadores\molduras-patrocinio\` e o slideshow acompanha.
- **Tempo de cada arte**: propriedades da fonte `PATROCINIO-SLIDES` → "Tempo entre imagens".
- **Tempo total no ar por clique**: `server/.env` → `OBS_SPONSOR_SECONDS`.
