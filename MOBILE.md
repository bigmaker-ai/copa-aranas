# App do operador (Android)

O app é o mesmo painel (`control-panel`) empacotado com Capacitor. A interface fica
dentro do app; ele só conversa com o servidor (`:4000`) pela rede local.

## Como o operador usa

1. Instala o `copa-aranas-operador.apk` (link/WhatsApp → "instalar de fonte desconhecida").
2. Abre o app → toca em **Escanear QR code**.
3. No PC, abre o painel do editor → aba **Ajustes → Conectar celular** → aponta a câmera pro QR.
4. Pronto. O endereço fica salvo. Nas próximas vezes abre e já conecta.
   (Se o PC mudar de rede/IP: no app, "trocar servidor" e escaneia de novo.)

O celular precisa estar no **mesmo Wi-Fi** do PC do OBS.

## Como gerar o .apk (GitHub Actions)

Feito uma vez. Depois é automático a cada mudança.

### 1. Instalar o git (só a primeira vez)
Baixe em <https://git-scm.com/download/win> e instale (next, next, next).

### 2. Criar o repositório e subir o código
No PowerShell, dentro da pasta do projeto:

```powershell
git init
git add .
git commit -m "projeto copa aranas"
```

Crie um repositório **privado** vazio em <https://github.com/new> (ex.: `copa-aranas`), sem README.
Depois:

```powershell
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/copa-aranas.git
git push -u origin main
```

### 3. Baixar o APK
- No GitHub, abra a aba **Actions**.
- O workflow **"App Android (operador)"** roda sozinho no push (leva ~5–8 min).
- Abra o run mais recente → seção **Artifacts** → baixe **copa-aranas-operador-apk**.
- Dentro do .zip está o `copa-aranas-operador.apk`.

### Atualizar o app depois
Qualquer mudança no painel:

```powershell
git add .
git commit -m "ajustes"
git push
```

O GitHub gera um APK novo. Reinstala por cima no celular (os dados de pareamento
continuam).

## Observações

- É um APK **de debug** (não assinado pra loja). Instala direto no celular, serve pro uso interno.
  Pra publicar na Play Store depois é preciso assinar — dá pra fazer no mesmo workflow.
- iPhone não está incluído (precisa de conta Apple Developer paga).
- O repositório tem ~250 MB por causa das fotos dos jogadores em `overlay/public/`.
  Se quiser deixar leve, dá pra tirar essa pasta do git (elas são geradas por
  `node scripts/build-rosters.mjs`).
