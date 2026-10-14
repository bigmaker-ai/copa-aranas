/**
 * Onde está o servidor (:4000). Resolve nesta ordem:
 *   1. ?server= / ?http= na URL  (e salva)
 *   2. endereço salvo (pareamento por QR / digitado)
 *   3. no navegador comum: o próprio host da página (dev no PC, ou PWA aberta via QR da câmera)
 *
 * Dentro do app nativo (Capacitor) a página roda em localhost, então NUNCA usa o passo 3 —
 * precisa de pareamento.
 */

export const API_PORT = 4000;
export const PANEL_PORT = 5174;
export const OVERLAY_PORT = 5173;

const KEY = 'aranas.serverBase';

export const isNative = !!(
  typeof window !== 'undefined' &&
  ((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
    ?.isNativePlatform?.() ??
    false)
);

/** aceita "192.168.0.5", "192.168.0.5:4000", "http://192.168.0.5:5174/?role=operator" → "http://192.168.0.5:4000" */
export function normalizeBase(raw: string): string | null {
  let s = (raw || '').trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  try {
    const u = new URL(s);
    if (!u.hostname) return null;
    return `http://${u.hostname}:${API_PORT}`;
  } catch {
    return null;
  }
}

export function getSavedBase(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function saveBase(raw: string): string | null {
  const b = normalizeBase(raw);
  if (b) {
    try {
      localStorage.setItem(KEY, b);
    } catch {
      /* ignore */
    }
  }
  return b;
}

export function clearBase(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

function isLanHost(h: string): boolean {
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    /^192\.168\./.test(h) ||
    /^10\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  );
}

/** endereço do servidor, ou null se ainda precisa parear */
export function resolveBase(): string | null {
  if (typeof window === 'undefined') return null;
  // aberto pelo próprio servidor (ex.: https://192.168.x.x:4443/painel/ dentro do app do celular):
  // o servidor é o mesmo endereço — e assim funciona no https sem bloquear
  if (location.pathname.startsWith('/painel')) return location.origin;
  const q = new URLSearchParams(location.search);
  const param = q.get('server') ?? q.get('http');
  if (param) {
    const b = saveBase(param);
    if (b) return b;
  }
  const saved = getSavedBase();
  if (saved) return saved;
  if (!isNative && isLanHost(location.hostname)) {
    return `http://${location.hostname || 'localhost'}:${API_PORT}`;
  }
  return null;
}

export function httpBase(): string {
  return resolveBase() ?? `http://${typeof location !== 'undefined' ? location.hostname : 'localhost'}:${API_PORT}`;
}

export function wsUrl(): string {
  return httpBase().replace(/^http/i, 'ws') + '/ws';
}

/** base do overlay (:5173) — mesmo host do servidor. Usado na prévia ao vivo. */
export function overlayBase(): string {
  try {
    const u = new URL(httpBase());
    return `http://${u.hostname}:${OVERLAY_PORT}`;
  } catch {
    return `http://localhost:${OVERLAY_PORT}`;
  }
}

export function needsPairing(): boolean {
  return resolveBase() === null;
}
