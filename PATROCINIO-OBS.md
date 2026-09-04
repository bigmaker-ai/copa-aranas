# Moldura de patrocínio (estilo Cazé TV)

O jogo encolhe pra uma janela e entra uma arte de patrocinador em volta, trocando
sozinha a cada X segundos, com o jogo **deslizando** suave (não corta seco).

```
┌─────────────────────────────────────┐
│  ░░░░░░░  [ logo do patrocinador ]   │   ← bordas = arte do patrocinador
│  ░ JOGO ░                            │
│  ░ 1360 ░  OFERECIMENTO              │
│  ░ x765 ░                            │
│  ░░░░░░░  faixa inferior             │
└─────────────────────────────────────┘
```

---

## Pré-requisitos

### 1. As 25 artes padronizadas
As artes em `00 - Arquivos\02 - Patrocinadores\artes lado tela` **não servem como estão** —
a janela verde está num lugar diferente em cada uma. O designer precisa refazer as 25
usando o molde **`00 - Arquivos\02 - Patrocinadores\MOLDE - janela do jogo.png`**:

- Canvas **1920 × 1080**
- Janela do jogo **SEMPRE** em: **x 150 · y 145 · 1360 × 765** (16:9)
- A janela pode ser **verde chroma puro** (`#00B84A`) **ou transparente** (melhor: transparente)
- O resto da arte (logo, textos, faixas) nas bordas: 150px à esquerda, 145 em cima,
  410 à direita, 170 embaixo
- Exportar PNG, nome `Moldura - <Patrocinador>.png`
- Salvar em `00 - Arquivos\02 - Patrocinadores\molduras-padronizadas\`

### 2. Plugin Move Transition
O **Source Switcher** já está instalado. Falta o **Move Transition**:
1. **Feche o OBS**
2. Rode `00 - Arquivos\05 - Plugins OBS\Transição patrocinadores lado da tela\move-transition-3.2.1-windows-installer.exe` → Next / Next / Finish
3. Abra o OBS

---

## Montar no OBS (uma vez)

### Passo 1 — cena `JOGO + PATROCÍNIO`
Crie uma cena nova com esse nome. Adicione as fontes (de baixo pra cima):

| Fonte | De onde | Transformação |
|---|---|---|
| `Cor` | mesma da cena `Cena` (clique direito → copiar / colar referência) | tela cheia |
| `Dispositivo de captura de vídeo` | copiar referência da cena `Cena` | **Editar transformação:** Posição `150, 145` · Tamanho da caixa `1360 × 765` · Tipo de limite **"Escalar para dentro"** |
| `Navegador` (o overlay do jogo) | copiar referência | **mesma transformação:** `150,145` · `1360×765` · escalar para dentro (o placar fica dentro da janela) |
| **Apresentação de slides** (nova) | — | tela cheia — ver passo 2 |

> Copiar **referência** (não duplicar) faz o Move Transition reconhecer que é a mesma
> fonte nas duas cenas e animar entre os dois tamanhos.

### Passo 2 — a arte que gira (Apresentação de slides)
Na cena `JOGO + PATROCÍNIO`, adicione fonte **"Apresentação de slides de imagens"**:
- **Tipo**: Diretório → aponte pra `00 - Arquivos\02 - Patrocinadores\molduras-padronizadas`
- **Modo de reprodução**: automático
- **Tempo entre imagens**: `15s` (ou o que você quiser)
- **Transição**: Esmaecer, `500ms`
- **Aleatório**: a gosto
- Deixe a fonte em tela cheia (1920×1080)

*(Se quiser controlar manualmente qual patrocinador aparece, use o Source Switcher no lugar
da Apresentação de Slides — mas pro rodízio automático a Apresentação de Slides já resolve.)*

### Passo 3 — a transição Move
- Na caixa de **Transições** (parte de baixo, onde tem "Cortar" e "Esmaecer") → **+** → **Move**
- Nomeie **`Patrocínio`**
- **Propriedades** (botão de engrenagem):
  - **Duração**: `700ms`
  - **Easing**: "Cubic" / "Ease In and Out"
  - Para a fonte **Apresentação de slides** (que só existe na cena de destino):
    - **Position In**: entra deslizando — escolha o lado (ex.: da direita → `Move In` = `Right`)
    - ou **Zoom In** se quiser que ela cresça no lugar
  - As outras fontes (jogo, overlay) ele anima sozinho entre os tamanhos das duas cenas

### Passo 4 — trocar entre as cenas
Duas formas:

**a) Atalho de teclado** — Configurações → Atalhos:
- "Trocar para cena `Cena`" → escolha uma tecla (ex.: F9)
- "Trocar para cena `JOGO + PATROCÍNIO`" → outra tecla (ex.: F10)
- Antes de apertar, deixe **`Patrocínio`** selecionada na caixa de transições

**b) Botão no app do operador** — peça pro Claude ligar isso (fica igual ao replay:
um botão "PATROCÍNIO" que entra e volta sozinho depois de X segundos).

---

## Ajuste fino
- **Placar sumindo atrás da borda**: como o overlay está com a mesma transformação do
  jogo (dentro da janela), o placar encolhe junto e não vaza. Se preferir o placar
  grande, tire o `Navegador` da cena `JOGO + PATROCÍNIO` (fica sem placar nos 15s).
- **Vídeo esticado**: confira que o "Tipo de limite" do jogo é **"Escalar para dentro"**
  e a caixa é exatamente `1360×765`.
- **Duração do deslize**: mexe em Propriedades da transição Move → Duração.
