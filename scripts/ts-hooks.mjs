import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Node 24 já tira os tipos de .ts sozinho; só falta ele aceitar imports
// terminados em .js que na verdade apontam pra .ts (o padrão do projeto).
export async function resolve(specifier, context, next) {
  if (/^\.{1,2}\//.test(specifier) && specifier.endsWith('.js') && context.parentURL) {
    const tsSpec = specifier.slice(0, -3) + '.ts';
    try {
      const url = new URL(tsSpec, context.parentURL);
      if (existsSync(fileURLToPath(url))) return next(tsSpec, context);
    } catch {}
  }
  return next(specifier, context);
}
