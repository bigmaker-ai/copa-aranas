# Câmeras extras — gravar a fonte só dela (take)

Serve pra **pegar um momento de uma câmera que não está no ar** e usar depois: uma
reação de torcedor numa câmera de arquibancada, um lance de outro ângulo, um bastidor.

Grava **só aquela fonte** do OBS num arquivo próprio — sem trocar a cena no ar, sem
gravar o programa junto. O arquivo entra na **lista de clipes** do card Replay (com 🎥,
com miniatura), e o operador joga no ar quando quiser com o **▶** — durante a transmissão
inteira, não só no replay.

```
Câmera (fonte no OBS)  ──filtro "Gravar"──►  arquivo no disco  ──►  clipe na lista do card Replay
                       (liga/desliga pelo painel ou pela doca no OBS)
```

---

## 1. Instalar o plugin (uma vez)

**obs-source-record** — <https://github.com/exeldro/obs-source-record/releases>

- **Use o ZIP** (`source-record-...-windows.zip`), não o instalador — o instalador é
  barrado pela Segurança do Windows.
- Feche o OBS → extraia o zip → copie as pastas `obs-plugins/` e `data/` pra dentro de
  `C:\Program Files\obs-studio\` (confirma mesclar/substituir) → abra o OBS.
- Confere: botão direito numa fonte → **Filtros** → **+** → tem **"Source Record"** na lista.

> ⚠️ Se a Segurança do Windows (Smart App Control) estiver ligada, ela também barra o ZIP
> e o próprio sistema não inicia (bloqueia o `esbuild`). Veja **INSTALL.md → Smart App Control**.

## 2. Configurar as câmeras (no PAINEL.bat)

Abre o **PAINEL.bat** → card **"Câmeras / OBS"**:

1. **Senha do WebSocket do OBS** — cola a senha (OBS → *Ferramentas → Config. do Servidor
   WebSocket → Mostrar Senha*) e clica **"salvar e conectar"**. O ponto fica verde.
2. **+ câmera** → digita um **rótulo** (ex: `Câmera Torcida`) e escolhe a **fonte do OBS**
   no menu (a lista vem do próprio OBS).
   - **linha de baixo (opcional)**: "trecho toca na cena" — cena de replay **só dessa
     câmera** (ex: `Replay-Take-Detalhes`). Vazio = usa a cena geral dos clipes de câmera
     (definida no card "Replay (OBS)" → "Clipes de câmera"), e se essa também estiver vazia,
     a cena do replay normal.
   - pra ter "dois modos" da mesma câmera física: cadastra ela **duas vezes** — uma sem cena
     própria, outra com. No `/cam` o cinegrafista escolhe qual usar.

> **A cena onde os clipes de câmera aparecem** normalmente é uma só pra todas — define no
> PAINEL.bat → card **"Replay (OBS)"** → **"Clipes de câmera (🎥 cinegrafista): cena / fonte"**.
> Só use a linha por-câmera acima quando UMA câmera precisa de uma cena diferente das outras.
3. **salvar câmeras** — vale na hora, sem reiniciar nada.
4. **criar gravadores no OBS** — cria (ou acha um que você já tenha, com qualquer nome —
   "Source Record", "Gravar", etc.) e deixa em **Modo "Sempre"**.
5. **conferir** — mostra, pra cada câmera, o filtro usado, o modo e a pasta onde ele salva.

## 3. Ajuste único no OBS: o encoder

O painel já cuida do **Modo "Sempre"**. Só falta o encoder, pra não pesar:

No OBS, em cada câmera → **Filtros** → o filtro Source Record → **Encoder**: **NVENC
(NVIDIA)**. É o que faz a gravação rodar na placa de vídeo e **não** na CPU.

Deixe a **caixinha do filtro desmarcada** (o sistema marca/desmarca na hora).

---

## 4. Usar no jogo

Duas formas de apertar gravar/parar:

### a) Doca dentro do OBS (recomendado pra câmera fixa)
Uma vez: OBS → menu **Docas → Docas de navegador personalizadas** → adiciona
**`http://localhost:4000/cam-dock`** (o link está no card do painel, botão "copiar").

No jogo: aparece um painelzinho no OBS com **● GRAVAR CÂMERA / ■ PARAR** por câmera.

### b) Celular do operador de câmera
No card "Câmeras / OBS" tem o link **"Pelo celular"** (botão copiar) — manda pro operador.
Ele abre no navegador do celular (tem que estar na **mesma Wi-Fi do PC**), botões grandes.
Só aparecem as câmeras marcadas como **"gravar"** na tabela.

### Depois de gravar
Cada **PARAR** fecha o arquivo → vira clipe (🎥, com miniatura) no card **Replay** do
painel/operador: **▶** joga no ar na hora. Pra usar num replay com troca de cenas, monte
uma **sequência** no PAINEL.bat → "Sequências de replay".

---

## Se der problema

| Sintoma | O que fazer |
|---|---|
| card "Câmeras / OBS" diz "ligue o servidor primeiro" | INICIAR TUDO no painel |
| ponto amarelo, "OBS não conectou" | senha do WebSocket errada — pega de novo no OBS e salva |
| menu de fontes vazio | OBS não conectado ainda, ou não tem fontes na cena |
| "criar gravadores" → ✗ "fonte não encontrada" | o nome no painel tem que ser **igual** ao da fonte no OBS |
| grava mas o take não aparece | clica em **conferir** — ele mostra o modo e a pasta. Modo tem que ser `1` ("Sempre") |
| take preto | a câmera não estava numa cena do OBS na hora |
| CPU do OBS subindo ao gravar | o filtro está em **x264** — troca pra **NVENC** |

Os arquivos dos takes ficam no disco (pasta de gravação do OBS) — limpe de vez em quando.
