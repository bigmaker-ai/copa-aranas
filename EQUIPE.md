# Celulares da equipe: corte no ATEM, câmera sem fio e intercom

Tudo fica na aba **✅ Preparar → 📱 Celulares da equipe** do painel.

## Entrar pelo celular (Android ou iPhone)

1. O celular precisa estar no **mesmo Wi-Fi** do PC da transmissão (o roteador de vocês).
2. **Escaneie o QR** do cartão com a câmera do celular.
3. Na primeira vez aparece "conexão não é particular": toque em **Avançado → Continuar**.
   É o PC da transmissão na sua rede, e precisa ser conexão segura para o celular liberar o microfone.
4. Digite seu nome, escolha o seu **posto** (a sua câmera) e toque em **ENTRAR**.

No celular, o operador tem:
- **🔴 PÔR MINHA CÂMERA NO AR:** corta direto para a câmera dele;
- **VOLTAR PRA CÂMERA PRINCIPAL;**
- **a luz de no ar:** a tela fica com borda **vermelha** quando a câmera dele está no ar e **verde** quando está no preview;
- **🎧 Intercom:** fone com fio ou Bluetooth, **segure para falar** (ou "microfone aberto"); mostra quem está falando;
- **⚑ MARCAR LANCE**, para o replay.

## ATEM (mesa de corte)

- O ATEM precisa estar no roteador **por cabo de rede**. O sistema procura sozinho;
  se não achar, digite o IP (aparece no ATEM Software Control, Configurações → Rede).
- Em **postos**, crie um para cada câmera: nome, "câmera no ATEM" e a **entrada** (HDMI 1–4).
- **"voltar" vai pra entrada…:** a câmera principal.

## 📸 Câmera de celular SEM APP (o jeito principal)

1. O cinegrafista escaneia o **QR "câmeras de celular"** do cartão (Android ou iPhone, no Wi-Fi do roteador).
2. Na primeira vez: "conexão não é particular" → **Avançado → Continuar**. Depois, **permitir a câmera**.
3. Digita o **nome** → **CONFIRMAR E LIGAR A CÂMERA**. O sistema **cria a cena "[CA] Cel — Nome" no OBS**,
   com a imagem do celular chegando sem fio (WebRTC na rede local, ~0,2 s, até 1080p / 8 Mbps) e o placar por cima.
4. No celular ele tem: **PÔR MINHA CÂMERA NO AR**, **VOLTAR**, a luz de no ar, **trocar câmera**, **zoom**,
   **lanterna**, qualidade (1080p ou 720p para Wi-Fi fraco), **intercom** e **⚑ LANCE**. Ao reabrir o link,
   ele já volta transmitindo.
5. Use o celular **deitado**. Se ele estiver em pé, a tela avisa.

A estabilização **óptica** do celular (física) funciona sempre, mas pelo navegador não dá para ligar a
estabilização **eletrônica**. Se precisar dela, use o Larix (abaixo).

**Precisa do navegador do OBS funcionando.** Com dois OBS abertos ao mesmo tempo, o segundo não carrega
fontes navegador, e então somem o placar, o Replay Studio e a câmera de celular. A aba Preparar avisa.

## Celular como câmera sem fio (alternativa: app Larix, com estabilização eletrônica)

O celular não entra no ATEM sem fio, porque o ATEM só recebe HDMI. A imagem dele vai para o **OBS**:

1. Crie um posto do tipo **"celular sem fio (Larix → OBS)"** e clique em **SALVAR POSTOS**.
   O sistema cria a cena **"[CA] Sem fio — nome"** no OBS, já esperando a imagem.
2. No celular, instale o **Larix Broadcaster** (grátis, Android e iPhone). Ele usa a câmera e a
   **estabilização do próprio celular**.
3. Escaneie o **QR do Larix** que aparece no posto: o app já fica configurado.
   Ou configure à mão: `srt://IP-do-PC:9001`, modo caller, latência 300 ms.
4. "PÔR MINHA CÂMERA NO AR", nesse posto, corta o **OBS** para essa cena.

Wi-Fi do roteador de vocês, 1080p a 6 Mbps, atraso ~0,5 s. Se a imagem travar, aproxime o celular do roteador
ou baixe para 720p no Larix.

O QR do Larix usa o formato de configuração automática do app. Se alguma versão não aceitar, use a configuração à mão.

## Pasta dos replays

Na mesma aba, **Pasta dos replays**: escolha a pasta base (ex: `D:\Replays Copa Aranãs`) e marque
**uma subpasta por jogo**. Ao escolher o jogo do dia, o OBS passa a salvar em
`…\2026-10-17 TDG x ARANÃS`.

## Testado

- **Intercom:** dois celulares simulados, pela conexão segura. Conectaram, o áudio passou nos dois sentidos e o
  "falando" acende e apaga certo.
- **Ainda não testado:** com o ATEM de verdade (não estava na rede) e com o Larix num celular de verdade.
