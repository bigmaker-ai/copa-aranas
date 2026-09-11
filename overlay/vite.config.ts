import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@aranas/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
    },
  },
  server: {
    host: true, // escuta em 0.0.0.0 — necessário pra abrir de outro PC / celular na rede
    port: 5173,
    strictPort: true,
    fs: { allow: ['..'] },
  },
});
