/**
 * Cache de fotos de jogadores no aparelho (IndexedDB) — funciona offline e no
 * navegador comum (IndexedDB não exige contexto seguro, ao contrário do Cache API).
 *
 * Uso: quando online, `prefetch()` baixa as fotos que faltam. Sempre, `photoUrl()`
 * devolve um blob URL local se a foto está no cache, senão a URL de rede.
 */

const DB_NAME = 'aranas-photos';
const STORE = 'photos';

let dbP: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (dbP) return dbP;
  dbP = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbP;
}

async function idbGet(key: string): Promise<Blob | undefined> {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const r = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result as Blob | undefined);
      r.onerror = () => reject(r.error);
    });
  } catch {
    return undefined;
  }
}

async function idbPut(key: string, blob: Blob): Promise<void> {
  try {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* quota / indisponível */
  }
}

async function idbKeys(): Promise<Set<string>> {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const r = d.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys();
      r.onsuccess = () => resolve(new Set((r.result as string[]) ?? []));
      r.onerror = () => reject(r.error);
    });
  } catch {
    return new Set();
  }
}

// blob URLs vivos nesta sessão (path -> objectURL)
const urls = new Map<string, string>();

/** baixa as fotos que ainda não estão no cache. `onProgress(feito, total)` opcional. */
export async function prefetch(
  paths: string[],
  base: string,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const have = await idbKeys();
  const missing = [...new Set(paths)].filter((p) => p && !have.has(p));
  let done = 0;
  onProgress?.(0, missing.length);
  // 4 de cada vez
  const queue = [...missing];
  const worker = async () => {
    for (;;) {
      const p = queue.shift();
      if (!p) return;
      try {
        const res = await fetch(`${base}${p}`);
        if (res.ok) await idbPut(p, await res.blob());
      } catch {
        /* rede caiu no meio — segue */
      }
      done += 1;
      onProgress?.(done, missing.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/** devolve blob URLs (do cache) para os paths pedidos que existirem localmente */
export async function cachedUrls(paths: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(
    [...new Set(paths)].map(async (p) => {
      if (!p) return;
      if (urls.has(p)) {
        out[p] = urls.get(p)!;
        return;
      }
      const blob = await idbGet(p);
      if (blob) {
        const u = URL.createObjectURL(blob);
        urls.set(p, u);
        out[p] = u;
      }
    }),
  );
  return out;
}
