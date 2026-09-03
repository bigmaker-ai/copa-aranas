import type { CapacitorConfig } from '@capacitor/cli';

/**
 * App Android do operador (empacota o painel :5174).
 * - `androidScheme: 'http'` + `cleartext`: a página roda em http://localhost, então a
 *   conexão WebSocket ws:// com o servidor da rede local (:4000) não é bloqueada por mixed-content.
 * - `webDir`: saída do `vite build` do control-panel.
 */
const config: CapacitorConfig = {
  appId: 'br.com.copaaranas.operador',
  appName: 'Copa Aranãs Operador',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;
