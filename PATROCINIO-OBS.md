# Tela de patrocínio (estilo Cazé TV) — pelo app ✅

**Painel → aba Jogo → 🏷️ Tela de patrocínio → PATROCÍNIO NO AR.** O jogo **encolhe** pra
dentro da janela da arte do patrocinador (a arte desliza por cima), fica uns segundos e
**cresce de volta** pra cena que estava no ar. O botão 🏷️ PATROCÍNIO do modo operador faz o mesmo.

- **Pasta das artes:** "⚙ ajustar" → 📁 ESCOLHER… (ou cole o caminho). Artes com a janela do
  jogo em verde (ou já transparente). O sistema acha a janela de **cada** arte sozinho e
  encaixa o jogo nela — artes com janelas de tamanhos diferentes funcionam.
- **Ajuste fino por arte:** na prévia, ‹ › escolhe a arte; *tamanho*, ← → e ↑ ↓ mexem no jogo;
  👁 VER ESTA NO OBS deixa ela no ar enquanto ajusta (o OBS acompanha). ↺ automático desfaz.
- **Tempo no ar**, **troca de arte a cada** e **velocidade da animação** no mesmo lugar.
  Cada clique mostra a próxima arte do rodízio (todo patrocinador aparece). Desmarque
  "entra no rodízio" pra tirar uma arte.
- No OBS fica a cena **`[CA] Patrocínio`** (o app monta sozinho; não precisa de transição Move).


## Nas paradas do jogo (narrador)

No cartão, **🎙 nas paradas do jogo**:
- **avisar no painel pra eu confirmar** (padrão): quando o jogo para, aparece no topo do painel
  "🏷️ Parada: … — pôr a tela de patrocínio?" → **PÔR NO AR** ou **agora não**.
- **automático**: na parada a tela **entra e sai sozinha** (fica o "tempo no ar", espera
  "espera entre uma entrada e outra", entra de novo com a próxima arte…).
- **desligado**: só pelo botão.

O que abre uma parada: o narrador falar de **atendimento, jogador no chão, sentiu, cãibra, médico,
maca, jogo parado/paralisado, hidratação**; e (se marcado) o placar estar em **intervalo, fim de
jogo ou antes do jogo**. Fecha quando o narrador diz **bola rolando, recomeça o jogo, tá valendo,
jogo segue** (a tela sai na hora), quando o relógio do placar volta a correr, no máximo 4 min
depois de um atendimento, ou no botão **▶ o jogo voltou**. Nunca entra em cima de replay/vinheta.


## Quando o narrador fala a marca

Cartão → **🗣 quando o narrador falar a marca** (avisar / automático / desligado; "fica no ar" X s).
Ex.: “…conheça os temperos Vosale…” → entra **a arte da Vosale** (se já estiver no ar com outra,
troca pra ela e dá mais tempo; falou de novo, estende).
- O nome da marca vem do **nome do arquivo da arte** ("Moldura - Vosale Temperos.png").
- Reconhece com erro de escrita ("Vossale"); palavras genéricas sozinhas ("temperos", "salgados")
  e nomes que também são de jogador/time não disparam.
- Se o narrador falar de outro jeito, preencha **"também chamado de"** na arte (⚙ ajustar).
- As palavras das marcas vão como dica pro Whisper escrever certo.
- Nunca entra em cima de replay/vinheta. Campo "testar frase" mostra qual marca foi reconhecida.

**Voltar ao jeito antigo:** se não houver nenhuma arte configurada, o botão volta a usar a
cena `JOGO + PATROCINIO` descrita abaixo.

---

# (antigo) Moldura de patrocínio montada por scripts

O jogo aparece encaixado dentro da moldura do patrocinador (bordas com logo, slogan,
ícones), trocando sozinho a cada 10s, com o jogo **deslizando** suave.

**Botão no app do operador:** 🏷️ **PATROCÍNIO** — mostra por ~10s e volta ao vivo
sozinho. Duração em `server/.env` → `OBS_SPONSOR_SECONDS`.

---

## Como foi montado

As 25 artes (`00 - Arquivos\02 - Patrocinadores\artes lado tela`) tinham a janela do
jogo em posição/tamanho diferente cada uma — não precisou padronizar nenhuma:

1. **`scripts/molduras-janela-transparente.mjs`** — deixa a janela verde de cada arte
   **transparente** (só a janela; o resto da arte fica igual), salva em
   `00 - Arquivos\02 - Patrocinadores\molduras-patrocinio\`.
2. **`server/setup-patrocinio.mjs`** — cria a cena `JOGO + PATROCINIO` no OBS (via
   WebSocket): jogo numa janela grande (1500×844 @ 60,45 — cobre a janela de
   qualquer arte) → overlay (placar) na mesma janela → em cima, a **arte girando**
   (fonte "Apresentação de slides", 10s cada, fade). Como a janela de cada arte já é
   transparente, o jogo aparece recortado **exatamente no formato daquela arte**,
   sem precisar padronizar nada.

```
cena "JOGO + PATROCINIO" (de baixo pra cima):
  Cor .......................... fundo
  Dispositivo de captura ....... janela 1500×844 @ 60,45
  Navegador (overlay/placar) .... mesma janela
  PATROCINIO-SLIDES ............. arte girando, por cima (janela já transparente)
```

Se mudar as artes: rode os dois scripts de novo (nessa ordem) — ou só solte novos
PNG em `molduras-patrocinio\` (o slideshow lê a pasta toda).

---

## Falta só isso (1 clique, na UI do OBS)

A transição **Move** precisa ser criada na UI — o WebSocket não cria transição:

1. Caixa de **Transições** (parte de baixo do OBS) → **+** → **Move** → nome `Patrocínio`
2. Engrenagem (Propriedades):
   - **Duração**: `700 ms`
   - Fonte **PATROCINIO-SLIDES**: **Position In** → desliza de um lado (ex.: direita)
   - As outras fontes (jogo, placar) o Move anima sozinho entre os dois tamanhos
3. Deixe **`Patrocínio`** selecionada como transição ativa (é ela que roda quando o
   botão do app troca de cena)

Sem isso o botão já funciona — só troca de cena **seco** (corte) em vez de deslizar.

---

## Ajuste fino

- **Sobrou um fiozinho verde** numa arte específica: aumente `GAME` em
  `server/setup-patrocinio.mjs` (ex.: `1550×880`) e rode de novo.
- **Placar some atrás da borda**: normal — ele está na mesma janela do jogo. Se quiser
  o placar em tamanho normal durante o patrocínio, tire uma das duas fontes
  `Navegador` da cena `JOGO + PATROCINIO` (deixe só a do placar de fora).
- **Trocar quais patrocinadores entram**: apague/adicione PNGs em
  `00 - Arquivos\02 - Patrocinadores\molduras-patrocinio\`.
- **Tempo de cada arte**: propriedades da fonte `PATROCINIO-SLIDES` → "Tempo entre imagens".
- **Tempo total por clique do botão**: `server/.env` → `OBS_SPONSOR_SECONDS`.
- **Sem app**: Configurações → Atalhos → tecla pra "Trocar para `Cena`" / "Trocar para
  `JOGO + PATROCINIO`".
