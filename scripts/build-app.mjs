// Gera a versão PRONTA (compilada) do overlay e do painel em app-build/ — é o que o ícone
// "Copa Aranãs" usa (modo produção, sem Vite/esbuild rodando no dia do jogo).
// Rode depois de mexer no overlay/painel:  npm run build:app   (e faça commit do app-build/)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = [
  // overlay: fotos/escudos/patrocinadores ficam em overlay/public (o servidor entrega de lá)
  { app: 'overlay', out: 'app-build/overlay', copyPublicDir: false },
  { app: 'control-panel', out: 'app-build/painel', copyPublicDir: true },
];
// só uma parte:  node scripts/build-app.mjs painel   (ou overlay) — o overlay novo faz a fonte do
// OBS recarregar sozinha (o placar pisca), então dá pra publicar só o painel no meio de uma gravação
const only = process.argv[2];
for (const t of targets.filter((x) => !only || x.out.endsWith(only))) {
  const root = path.join(ROOT, t.app);
  console.log(`\n== ${t.app} → ${t.out}`);
  await build({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    logLevel: 'warn',
    build: { outDir: path.join(ROOT, t.out), emptyOutDir: true, copyPublicDir: t.copyPublicDir, chunkSizeWarningLimit: 4000 },
  });
}
console.log('\npronto: app-build/ (faça commit dele)');
