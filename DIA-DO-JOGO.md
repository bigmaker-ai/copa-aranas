# Dia do jogo — 5 passos

1. **Abra o OBS.**
2. Dê 2 cliques no ícone **Copa Aranãs** da área de trabalho.
   Ele liga tudo sozinho e abre o painel na aba **✅ Preparar**.
3. Siga a lista **de cima para baixo** até ficar tudo verde. Cada item vermelho tem o botão que conserta:
   - **Conectar no OBS:** só na primeira vez. No OBS, *Ferramentas → Configurações do Servidor
     WebSocket → Ativar*, copie a senha e cole no painel.
   - **Cena ao vivo:** escolha a cena da câmera do jogo.
   - **MONTAR TUDO NO OBS:** cria as cenas de replay, põe o placar por cima da câmera e liga o
     Replay Buffer. Não apaga nada seu.
   - **Times e escalações:** aba **Escalação**.
   - **Zerar:** se o placar estiver com o jogo anterior.
4. Quando aparecer **✅ TUDO PRONTO PRA TRANSMITIR**, comece a transmissão no OBS.
5. Durante o jogo, use a aba **Jogo**. Ela tem: **Começa o jogo / Intervalo / 2º tempo / Fim**,
   substituição, cartão e replay.
   Ou ligue o **🎙 Ouvinte do narrador** e só confirme o que ele sugerir.

**Não feche** a janela "Copa Aranãs — Painel de Controle" durante a transmissão. Ela mantém tudo ligado.

## Se algo der errado

| Problema | O que fazer |
|---|---|
| Painel diz "sem servidor" | Na janela Painel de Controle: **↻ REINICIAR TUDO** |
| Placar não aparece no OBS | Aba Preparar → **MONTAR TUDO NO OBS**. Se continuar: no OBS, botão direito na fonte "Overlay" → Atualizar |
| Não grava replay | Aba Preparar → **Ligar o Replay Buffer** |
| Celular não conecta | Mesmo Wi-Fi do PC; Ajustes → Conectar celular → QR de novo |
| Quero o jeito antigo | Janela Painel de Controle → marque **usar o MODO ANTIGO** → ↻ REINICIAR TUDO |

Guias detalhados: [INSTALL.md](INSTALL.md) (PC novo), [REPLAY-STUDIO.md](REPLAY-STUDIO.md),
[NARRADOR.md](NARRADOR.md).

---

### Para quem mexe no código

O ícone usa a versão **compilada** do overlay e do painel (`app-build/`). Depois de alterar
`overlay/` ou `control-panel/`, rode **`npm run build:app`** e faça commit do `app-build/`.
Senão, o ícone continua mostrando a versão anterior. O modo antigo (`npm run dev`) sempre usa o
código direto.
