# App do operador no iPhone (Safari)

No iPhone não dá pra "instalar" um `.apk` como no Android — a Apple exige conta paga
(US$ 99/ano) pra isso. Mas dá pra **adicionar o painel na tela de início** pelo Safari,
que funciona quase igual a um app (ícone próprio, tela cheia).

## Instalar (uma vez, por iPhone)

1. **Pegue a URL** do painel. No PC, abra o painel → aba **Ajustes → Conectar celular**.
   A URL do operador aparece embaixo do QR (ex.: `http://192.168.0.50:5174/?role=operator`).
2. **Passe a URL pro iPhone**: pela câmera do iPhone (aponta pro QR → toca na notificação),
   ou por WhatsApp / anotação.
3. No **Safari**, abra essa URL. Vai aparecer o modo operador.
4. Toque no botão **Compartilhar** (quadrado com seta pra cima, embaixo).
5. Escolha **"Adicionar à Tela de Início"** → **Adicionar**.
6. Pronto — o ícone verde aparece na tela inicial. Tocando nele abre em tela cheia.

Pro **editor** (montar escalação, ajustes), faça o mesmo com a URL sem `?role=operator`:
`http://192.168.0.50:5174/`

## Diferenças vs. o app Android

- **Sem scanner de QR embutido** — use a câmera normal do iPhone pra ler o QR (ela abre a
  URL no Safari), ou digite o IP.
- O resto (prévia ao vivo, controles, placar, replay, arbitragem) funciona igual.

## ⚠️ IP fixo é obrigatório no iPhone

O ícone na tela de início guarda a URL **com o IP do PC**. Se o IP do PC mudar, o ícone
para de funcionar e você tem que apagar e adicionar de novo.

**Configure IP fixo pro PC** (ver INSTALL.md, Parte B6): reserva de DHCP no roteador, ou
IP manual no Windows. Com IP fixo, o ícone funciona pra sempre.

## Requisitos

- iPhone no **mesmo Wi-Fi** do PC
- `npm run dev` rodando no PC (o `INICIAR.bat`)
- iOS 15+ (qualquer iPhone dos últimos anos)
