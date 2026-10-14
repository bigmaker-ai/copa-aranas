import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // caminhos relativos: o mesmo painel abre em :5174/ e em /painel/ do servidor (https do celular)
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@aranas/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
    },
  },
  server: {
    host: true, // escuta em 0.0.0.0 — necessário pra abrir de outro PC / celular na rede
    port: 5174,
    strictPort: true,
    fs: { allow: ['..'] },
  },
});
