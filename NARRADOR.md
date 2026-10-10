# Ouvinte do narrador + momentos do jogo

O sistema **escuta o narrador**, entende o que aconteceu e deixa a animação pronta. No painel
aparece uma faixa no topo, por exemplo "⚽ GOL do ARANÃS — 10 BARROS", com um botão grande
**CONFIRMAR**. Um toque e vai ao ar, com o placar já atualizado. Sem digitar nada.

Custo **zero**: Groq no plano grátis (sem cartão) e Whisper no próprio PC como reserva.

## O que ele reconhece

| O narrador fala… | Vira… |
|---|---|
| "vamos às escalações do Aranãs" (antes do jogo) | 📋 escalação do time na tela |
| "autoriza o árbitro, começa o jogo" / "bola rolando" | ▶ placar entra + relógio corre + tela COMEÇA O JOGO |
| "gol do Aranãs! Barros, camisa 10" | ⚽ placar +1 + vinheta de gol com o autor |
| "cartão amarelo para o Pascoal" / "expulso" | 🟨/🟥 animação do cartão com foto |
| "sai o Freitas, entra o Cordeiro" / "entra X no lugar de Y" / "sai o camisa 6, entra o 12" | 🔁 animação de substituição (quem sai ▼, quem entra ▲, com foto) |
| "fim do primeiro tempo" | ⏸ relógio para + tela INTERVALO com o placar + placar sai |
| "começa o segundo tempo" | ▶ placar volta + relógio do 2º tempo |
| "apita o árbitro, fim de jogo" | 🏁 relógio para + tela FIM DE JOGO + placar sai |

Ele **ignora** "quase o gol", "na trave", "pra fora", "gol anulado", "impedido", replay…
Os nomes vêm das escalações salvas (aba Escalação). Por isso ele acerta "Barros" e
"camisa 10", e não confunde quando o narrador só cita um jogador num lance comum.

Os mesmos momentos também têm **botões** no cartão "Momentos do jogo" (aba Jogo) e no modo
operador do celular. Funcionam sem o narrador.

## Como usar

1. Painel → aba **Jogo** → cartão **🎙 Ouvinte do narrador**.
2. Escolha o **microfone do narrador** (o ideal é um microfone só dele, não o som misturado com a torcida).
3. **▶ OUVIR O NARRADOR**. Na 1ª vez ele instala o que falta e carrega o Whisper (uns segundos).
4. As sugestões aparecem no topo do painel. **CONFIRMAR** põe no ar, **✕** descarta.
   Uma sugestão parada some sozinha em 90 s.
5. Opcional: marque o que pode ir **sozinho**. Ele espera 5 s mostrando "VAI EM 5s" e dá
   para cancelar. Recomendado: deixar gol, cartão e substituição só confirmando.
6. Sem microfone, dá para testar digitando uma frase em "testar uma frase".

## Groq grátis (opcional, mais preciso)

Sem a chave, tudo roda no PC (Whisper "medium" na placa de vídeo: ~1,5 s por frase).
Com a chave do Groq (whisper-large-v3 na nuvem) fica mais preciso com grito e torcida.

1. Crie a conta em **console.groq.com** (grátis, sem cartão) → **API Keys** → **Create API Key**.
2. No Windows: Iniciar → "variáveis de ambiente" → **Variáveis de usuário** → Novo:
   nome `GROQ_API_KEY`, valor = a chave. Não precisa reiniciar o PC.
3. Desligue e ligue o ouvinte. O painel mostra "Groq: ligado".

O plano grátis tem limite (~20 pedidos/minuto e ~2 h de áudio por hora; confira em
console.groq.com → Settings → Limits). O ouvinte só manda áudio quando o narrador **fala**,
em frases de até 6 s, e fica abaixo de 18 por minuto. Se mesmo assim bater no limite ou a
internet cair, ele passa sozinho para o Whisper do PC e volta ao Groq depois. O painel mostra
quantos pedidos foram usados no último minuto.

## Testado

Narração sintética de um jogo inteiro (voz em pt-BR + barulho de torcida, em tempo real,
Whisper local): os **8 acontecimentos** saíram certos (escalação, início, gol com autor,
amarelo, intervalo, 2º tempo, substituição e fim), com **nenhum** alarme falso nos
"quase gol" e "pra fora". O placar terminou 1 x 0 e o relógio parou no fim.
Ainda falta testar com o **áudio de um narrador de verdade**.

## Por dentro

- `narrador/narrador.py`: microfone → frases (corta nas pausas da voz, até 6 s) → Groq ou Whisper local.
- `server/src/match.ts`: frase → acontecimento (regras + nomes dos elencos) e os pacotes de ações de cada momento.
- `server/src/narrador.ts`: liga/desliga o ouvinte, sugestões, modo automático, rotas `/api/narrador/*` e `/api/match/event`.
- Overlay: `SubStinger`, `CardStinger`, `PeriodCard` (Remotion), tocados pelo `OneShotLayer`.

## PC novo

`git pull` e abrir o **PAINEL.bat**. Ele roda o `npm install` sozinho quando falta algo, e o
servidor instala as bibliotecas Python (`requirements.txt`) na primeira vez que o ouvinte ou o
impedimento 3D precisam. O `scripts/setup.ps1` também instala tudo, inclusive o CUDA do
Whisper se tiver placa NVIDIA.


## 🤖 Claude tira as dúvidas (opcional)

No cartão **🎙 Ouvinte do narrador**, marque **"Claude tira as dúvidas"**. As regras grátis continuam
fazendo o óbvio, na hora. As frases que elas **não** entenderam mas têm cara de acontecimento
(uma peneira larga com ~150 expressões: gírias de gol, cartão, substituição, atendimento, volta do
jogo, começo/fim de tempo) vão em lotes pro Claude, usando a **conta do Claude Code deste PC**
(`claude -p`, modelo Haiku, sem ferramentas). Cada lote gasta ~1–3 mil tokens e leva alguns segundos.

- O que o Claude achar vira sugestão marcada **🤖** — **nunca vai sozinha pro ar**, você confirma.
- Parada/volta do jogo achadas pelo Claude abrem/fecham a parada do patrocínio.
- O cartão mostra quantas consultas, frases e tokens o jogo já usou.
- Desmarcar volta ao jeito de antes (só as regras).
- Precisa do Claude Code instalado e logado no PC da transmissão.


## 📣 Grito de gol (medido no som)

O "GOOOOOL" esticado o Whisper não sabe escrever (vira "Gomes", "Go", nada). Por isso o ouvinte
mede o grito no próprio som: **tom contínuo com volume cheio, sem as quedas das sílabas, por 1,4 s
ou mais** (fala normal não passa de ~1 s; calibrado com fala normal, rápida, com torcida e gritos
de 2–4 s). Aí:
- o time vem da frase do grito ou das seguintes (“…do Ranca Toco”) em até 15 s → sugestão de gol;
- se ninguém falar o time → sugere **os dois** com “de quem foi?” (nunca vai sozinho pro ar);
- “uuuuh / quase” não conta; o lance fica marcado na hora do grito (replay certo).
- Ajuste fino: variável `NARRADOR_SHOUT_MIN` (segundos). As últimas 30 frases ficam em
  `server/narrador-audio/` (nome mostra quanto de grito foi medido) pra calibrar.


## ❌ Gol anulado

Se o narrador falar **anulou / anulado / não valeu / impedimento / mão na bola / VAR anula…**:
- o gol ainda estava só **sugerido** (ou era um grito pendente) → a sugestão some sozinha, nada vai pro placar;
- o gol **já foi pro placar** há até 5 min → aparece **❌ GOL ANULADO — tira 1 do <time>** (nunca vai
  sozinho; você confirma). Confirmando, o placar volta e o lance vira “❌ anulado” (sai do replay
  automático se ainda não tinha ido pro ar).
- Manual: **Momentos do jogo → gol anulado → ❌ ANULAR GOL DO <time>** (pede confirmação).
- O Claude (se ligado) também reconhece anulações ditas de outro jeito.


## Fim de tempo pelo apito

"Apitou o fim", "encerrou", "terminou o tempo", "acabou o jogo", "fim de papo", "o árbitro encerra a
partida"… → o sistema decide pelo placar: **1º tempo → INTERVALO**, **2º tempo → FIM DE JOGO**.
Por segurança, essas frases genéricas só valem depois de **15 min** de bola rolando ("fim do primeiro
tempo" dito por inteiro vale sempre). "O juiz apita a falta" e "acabou a jogada" não disparam.
Começo, intervalo, 2º tempo e fim marcados como automático vão **na hora** (sem os 5 s de espera).

## Gols na tela de intervalo / fim

Cada gol confirmado fica registrado (nome + minuto). Na tela grande de **intervalo** e **fim de jogo**,
embaixo de cada time: "⚽ VILARINO 12'" (sem nome: "CAMISA 9 38'"). Gol anulado sai da lista; corrigir
o nome no cartão "Autor do gol" corrige aqui também. Zera ao escolher o jogo do dia.


## Quanto demora o início automático (medido, GTX 1650 + OBS)

- "Bola rolando!" / "Começa o jogo!" com uma pausa depois → **~2,5 s** até o início entrar.
- Narrador emendando sem pausa → **5–8 s** (espera a frase fechar; frase longa é cortada a cada 4,5 s).
- **O cronômetro já começa contando o atraso** — o tempo do jogo fica certo mesmo com a demora.
- "Daqui a pouco começa", "vai começar", "comentar o jogo" não disparam.
- Quer o placar/“COMEÇA O JOGO” no instante exato? Aperte **▶ Começa o jogo** (Momentos do jogo);
  o automático fica de reserva (se você já apertou, ele não repete).
- "Escuta rápida" (espiar a fala enquanto acontece): testada e **desligada** — nesta placa as espiadas
  atrasavam as frases normais (10–30 s). Liga com `NARRADOR_FAST=1` numa placa com folga.
- A dica de nomes vai só como *hotwords*: mais rápido (2,0 s × 2,3 s) e sem o Whisper inventar
  nomes no começo da frase. Tirado o "Gooooool!" da dica (fazia o Whisper inventar gol).


## 🥅 Disputa de pênaltis

Painel → aba Jogo → **🥅 Disputa de pênaltis** → **COMEÇAR** (escolhe quem bate primeiro). Entra um
placar próprio embaixo da tela (o placar normal sai): bolinhas ✓ (gol) / ✕ (perdeu) por cobrança, total,
seta em quem bate agora, faixa do vencedor. Regras: 5 alternadas; acaba antes se um não alcança mais;
empate → morte súbita. Botões **✅ GOL / ❌ PERDEU** (de quem está na vez), desfazer, tirar da tela.
O narrador também marca, na hora: "converteu", "bateu e marcou", "deslocou o goleiro" → gol;
"defendeu", "pegou", "pra fora", "na trave", "isolou", "perdeu" → perdeu. Gol de pênalti não mexe no
placar do jogo.

## Precisão da voz (medido com as frases reais do narrador)

O Whisper escreve o "gol" curto torto ("Gou do", "Goal do", "Gouda", "Goldo", "Go do") e o nome do time
também ("Raca Toco", "Hanca Toco"): o sistema agora entende essas formas e acha o time por semelhança.
Testado o modelo maior (large-v3-turbo): mais lento (3,8 s × 2,4 s) e não acerta melhor o "gol" — fica o medium.


## Bateria de testes das regras (não piorar ao mexer)

`server/test/narracao-corpus.ts` (127 frases) + `narracao-novas.ts` (40) — cada frase com a fase do jogo e o
que deveria acontecer (inclusive os erros do Whisper e as armadilhas: "com a bola rolando o time foi
melhor" no intervalo, "lembrando o gol", "jogo valendo a liderança", "procura o gol"). Rodar:

    cd server
    node --experimental-transform-types --no-warnings --loader ../scripts/ts-hooks.mjs test/narracao-check.ts

Mostra acertos, ALARMES FALSOS (o pior: mexe no jogo sem ter acontecido) e o que escapou.
Sempre que um narrador falar algo que o sistema errar, acrescente a frase aqui antes de ajustar a regra.


## O manual manda

O que o operador já fez pelo painel, a voz não repete: +1 no placar (ou o botão de gol/cartão/
substituição/momento) trava o mesmo acontecimento vindo do narrador por um tempo — "Gol do Ranca Toco!"
logo depois de você somar o gol é ignorado (não soma de novo). Início/intervalo/fim já eram protegidos
pela fase do placar.

## 🪑 Reservas no rodapé

Painel → aba Jogo → **🪑 Reservas no rodapé**. O sistema vigia o RELÓGIO: começou o 1º tempo (pelo botão
ou pela voz) → 1 min depois (30 s a 3 min) entra embaixo a faixa com os reservas do mandante e, logo
depois, a do visitante. Opção "também no 2º tempo". Nunca em cima de replay/patrocínio. Os reservas vêm
da escalação montada na aba **Escalação** (sem escalação, o painel avisa). Botões "mostrar agora".
