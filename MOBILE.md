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

### ✅ Já feito nesta máquina
- git instalado
- `git init` + primeiro commit na branch `main` (tudo já versionado)

### 1. Criar o repositório no GitHub
- Acesse <https://github.com/new>
- Nome: `copa-aranas` (ou o que quiser), visibilidade **Private**
- **NÃO** marque "Add a README" / .gitignore / license — deixe vazio
- Clique em *Create repository*

### 2. Subir o código
Copie o endereço que o GitHub mostra (algo como `https://github.com/SEU-USUARIO/copa-aranas.git`) e, no
PowerShell dentro da pasta do projeto:

```powershell
git remote add origin https://github.com/SEU-USUARIO/copa-aranas.git
git push -u origin main
```

Vai pedir login do GitHub na primeira vez (abre uma janela do navegador — é só autorizar).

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

## "App não foi instalado" ao atualizar?

Acontece se a assinatura mudou. O projeto usa um **keystore de debug fixo**
(`control-panel/android/app/debug.keystore`, versionado) — então da 3ª versão em diante
as atualizações instalam por cima normalmente. Se ainda der erro: **desinstala o app e
instala de novo** (o pareamento você refaz em 5s escaneando o QR).

## Observações

- É um APK **de debug** (assinado com keystore de debug fixo, não pra loja). Instala direto
  no celular, serve pro uso interno. Pra publicar na Play Store depois é preciso um keystore
  de release — dá pra adicionar no mesmo workflow.
- iPhone não está incluído (precisa de conta Apple Developer paga).
- O repositório tem ~250 MB por causa das fotos dos jogadores em `overlay/public/`.
  Se quiser deixar leve, dá pra tirar essa pasta do git (elas são geradas por
  `node scripts/build-rosters.mjs`).
