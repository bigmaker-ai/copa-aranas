import path from 'node:path';
import { Config } from '@remotion/cli/config';

// Render com canal alpha por padrão (sobrescreva via flags de CLI).
Config.setVideoImageFormat('png');
Config.setPixelFormat('yuva420p');
Config.setCodec('vp8');
Config.setPublicDir(path.resolve(process.cwd(), 'public'));

// Resolve @aranas/shared direto do fonte TS.
// (rodar sempre a partir do workspace overlay/, onde cwd === esta pasta)
const sharedEntry = path.resolve(process.cwd(), '../shared/src/index.ts');

Config.overrideWebpackConfig((current) => ({
  ...current,
  resolve: {
    ...current.resolve,
    // permite `import './X.js'` resolver para X.ts / X.tsx (como o Vite faz)
    extensionAlias: {
      ...(current.resolve?.extensionAlias ?? {}),
      '.js': ['.js', '.ts', '.tsx'],
    },
    alias: {
      ...(current.resolve?.alias ?? {}),
      '@aranas/shared': sharedEntry,
    },
  },
}));
