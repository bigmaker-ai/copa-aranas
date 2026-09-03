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

/**
 * Encolhe a foto antes de guardar. As fotos do servidor têm ~520px / ~400KB, mas no
 * app são exibidas a 40–52px — 160px de webp (~8–15KB) sobra. Reduz o cache de
 * ~15MB/time para <1MB/time.
 */
async function shrink(blob: Blob, max = 160): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale >= 1 && blob.size < 40_000) {
      bmp.close?.();
      return blob;
    }
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close?.();
      return blob;
    }
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const out = await new Promise<Blob | null>((res) =>
      canvas.toBlob(res, 'image/webp', 0.82),
    );
    return out && out.size < blob.size ? out : blob;
  } catch {
    return blob;
  }
}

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
        if (res.ok) await idbPut(p, await shrink(await res.blob()));
      } catch {
        /* rede caiu no meio — segue */
      }
      done += 1;
      onProgress?.(done, missing.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/** quantos MB o cache de fotos ocupa (aprox.) */
export async function cacheSizeMB(): Promise<number> {
  try {
    const d = await db();
    const total = await new Promise<number>((resolve, reject) => {
      let sum = 0;
      const r = d.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
      r.onsuccess = () => {
        const c = r.result;
        if (c) {
          const v = c.value as Blob;
          sum += v.size ?? 0;
          c.continue();
        } else resolve(sum);
      };
      r.onerror = () => reject(r.error);
    });
    return Math.round((total / 1024 / 1024) * 10) / 10;
  } catch {
    return 0;
  }
}

/** apaga todas as fotos baixadas */
export async function clearPhotos(): Promise<void> {
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls.clear();
  try {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore */
  }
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
