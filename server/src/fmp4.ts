import fs from 'node:fs';
import type { Request, Response } from 'express';

/**
 * VÍDEO VIRTUAL "JOGO INTEIRO" — junta os pedaços (MP4 fragmentado) de uma câmera e entrega pro
 * navegador como UM arquivo só: o começo (ftyp+moov) do 1º pedaço + um índice "sidx" gerado aqui +
 * todos os fragmentos em ordem. Com o índice o navegador abre na hora e pula pra qualquer ponto
 * (sem ele, um jogo de 2 h levava segundos lendo fragmento por fragmento).
 *
 * Os pedaços precisam ter o MESMO formato (mesmo encoder/resolução). Cada pedaço começa o relógio do
 * zero: aqui o tempo de cada fragmento é reescrito (caixa tfdt) pra continuar de onde o anterior
 * parou — o resultado é uma linha do tempo só. Funciona com o arquivo ainda crescendo.
 */

/** t = tempo na linha do tempo do grupo; rt = tempo gravado no arquivo; tfdtOff/tfdtV1 = onde reescrever */
export interface Frag { file: string; pos: number; size: number; t: number; rt: number; tfdtOff: number; tfdtV1: boolean }
interface PartIdx { file: string; scanned: number; initLen: number; timescale: number; frags: Frag[]; size: number }

const cache = new Map<string, PartIdx>();

function readAt(fd: number, pos: number, len: number): Buffer {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, pos);
  return n === len ? b : b.subarray(0, n);
}
/** caixas (boxes) de [start, end): tipo, posição, tamanho */
function boxes(fd: number, start: number, end: number): Array<{ type: string; pos: number; size: number }> {
  const out: Array<{ type: string; pos: number; size: number }> = [];
  let p = start;
  while (p + 8 <= end) {
    const h = readAt(fd, p, 16);
    if (h.length < 8) break;
    let sz = h.readUInt32BE(0);
    const type = h.toString('latin1', 4, 8);
    if (sz === 1) { if (h.length < 16) break; sz = Number(h.readBigUInt64BE(8)); } else if (sz === 0) sz = end - p;
    if (sz < 8) break;
    out.push({ type, pos: p, size: sz });
    p += sz;
  }
  return out;
}
function videoTimescale(fd: number, moov: { pos: number; size: number }): number {
  for (const trak of boxes(fd, moov.pos + 8, moov.pos + moov.size).filter((b) => b.type === 'trak')) {
    const mdia = boxes(fd, trak.pos + 8, trak.pos + trak.size).find((b) => b.type === 'mdia');
    if (!mdia) continue;
    const mdhd = boxes(fd, mdia.pos + 8, mdia.pos + mdia.size).find((b) => b.type === 'mdhd');
    if (!mdhd) continue;
    const d = readAt(fd, mdhd.pos + 8, 32);
    return d[0] === 1 ? d.readUInt32BE(20) : d.readUInt32BE(12);
  }
  return 0;
}

/** índice de um pedaço (incremental: num arquivo crescendo, só lê o que entrou desde a última vez) */
export function partIndex(file: string): PartIdx | null {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return null; }
  let idx = cache.get(file);
  if (idx && idx.size === st.size) return idx;
  // índice SALVO de um pedaço que já terminou: o servidor reiniciado não relê o vídeo inteiro
  // (no HD do notebook isso levava minutos e travava tudo)
  if (!idx) {
    try {
      const salvo = JSON.parse(fs.readFileSync(file + '.idx.json', 'utf8')) as Omit<PartIdx, 'file' | 'frags'> & { frags: Array<Omit<Frag, 'file' | 't'>> };
      if (salvo.size === st.size) {
        idx = { ...salvo, file, frags: salvo.frags.map((f) => ({ ...f, file, t: f.rt })) };
        cache.set(file, idx);
        return idx;
      }
    } catch { /* sem índice salvo */ }
  }
  const fd = fs.openSync(file, 'r');
  try {
    if (!idx) {
      const top = boxes(fd, 0, Math.min(st.size, 1 << 20));
      const moov = top.find((b) => b.type === 'moov');
      if (!moov || moov.pos + moov.size > st.size) return null;
      idx = { file, scanned: moov.pos + moov.size, initLen: moov.pos + moov.size, timescale: videoTimescale(fd, moov), frags: [], size: 0 };
      cache.set(file, idx);
    }
    // a partir de onde parou: moof + mdat completos viram um fragmento
    let p = idx.scanned;
    for (;;) {
      const bx = boxes(fd, p, Math.min(st.size, p + 64));
      const moof = bx[0];
      if (!moof || moof.type !== 'moof' || moof.pos + moof.size > st.size) break;
      const next = boxes(fd, moof.pos + moof.size, Math.min(st.size, moof.pos + moof.size + 16))[0];
      if (!next || next.type !== 'mdat' || next.pos + next.size > st.size) break;
      const traf = boxes(fd, moof.pos + 8, moof.pos + moof.size).find((b) => b.type === 'traf');
      const tfdt = traf && boxes(fd, traf.pos + 8, traf.pos + traf.size).find((b) => b.type === 'tfdt');
      if (!tfdt) break;
      const d = readAt(fd, tfdt.pos + 8, 12);
      const v1 = d[0] === 1;
      const t = v1 ? Number(d.readBigUInt64BE(4)) : d.readUInt32BE(4);
      const end = next.pos + next.size;
      idx.frags.push({ file, pos: moof.pos, size: end - moof.pos, t, rt: t, tfdtOff: tfdt.pos + 12 - moof.pos, tfdtV1: v1 });
      p = end;
    }
    idx.scanned = p;
    idx.size = st.size;
    // pedaço terminado (parado há 20 s; o fim pode ter uma caixa extra depois do último fragmento): guarda o índice do lado
    if (Date.now() - st.mtimeMs > 20_000 && idx.frags.length) {
      try {
        const { file: _f, ...resto } = idx;
        fs.writeFileSync(file + '.idx.json', JSON.stringify({ ...resto, frags: idx.frags.map(({ file: _x, t: _t, ...f }) => f) }));
      } catch { /* sem permissão: tudo bem, só relê */ }
    }
    return idx;
  } finally {
    fs.closeSync(fd);
  }
}

export interface Group { initFile: string; initLen: number; timescale: number; frags: Frag[] }

/** junta os pedaços (em ordem) numa linha do tempo só — o começo vem do 1º; pedaço que não abre fica de fora */
export function groupIndex(files: string[]): Group | null {
  let g: Group | null = null;
  let offset = 0; // onde o pedaço atual começa na linha do tempo do grupo
  for (const f of files) {
    const p = partIndex(f);
    if (!p || !p.timescale || !p.frags.length) continue;
    if (!g) g = { initFile: f, initLen: p.initLen, timescale: p.timescale, frags: [] };
    if (p.timescale !== g.timescale) continue;
    const base = p.frags[0].rt;
    for (const fr of p.frags) g.frags.push({ ...fr, t: offset + (fr.rt - base) });
    const n = p.frags.length;
    const step = n > 1 ? p.frags[n - 1].rt - p.frags[n - 2].rt : p.timescale;
    offset += p.frags[n - 1].rt - base + step;
  }
  return g && g.frags.length ? g : null;
}

/** bytes de um fragmento [off, off+n) com o tempo (tfdt) reescrito pro da linha do tempo do grupo */
function fragBytes(fd: number, f: Frag, off: number, n: number): Buffer {
  const buf = readAt(fd, f.pos + off, n);
  if (f.t === f.rt) return buf;
  const w = f.tfdtV1 ? 8 : 4;
  const a = f.tfdtOff - off;
  if (a + w <= 0 || a >= buf.length) return buf;
  const val = Buffer.alloc(8);
  val.writeBigUInt64BE(BigInt(f.t));
  const src = f.tfdtV1 ? val : val.subarray(4);
  const out = Buffer.from(buf); // cópia (não mexe em cache de ninguém)
  for (let k = 0; k < w; k++) if (a + k >= 0 && a + k < out.length) out[a + k] = src[k];
  return out;
}

/** segundos de vídeo que o grupo já tem (pro painel / lista) */
export function groupSeconds(g: Group): number {
  const f = g.frags;
  if (f.length < 2) return f.length;
  const step = f[f.length - 1].t - f[f.length - 2].t;
  return (f[f.length - 1].t + step - f[0].t) / g.timescale;
}

function sidxBox(g: Group, frags: Frag[]): Buffer {
  const n = frags.length;
  const b = Buffer.alloc(40 + n * 12); // cabeçalho do sidx v1 = 40 bytes
  let o = 0;
  b.writeUInt32BE(b.length, o); o += 4;
  b.write('sidx', o, 'latin1'); o += 4;
  b.writeUInt32BE(0x01000000, o); o += 4; // versão 1
  b.writeUInt32BE(1, o); o += 4; // reference_ID
  b.writeUInt32BE(g.timescale, o); o += 4;
  b.writeBigUInt64BE(BigInt(frags[0].t), o); o += 8;
  b.writeBigUInt64BE(0n, o); o += 8; // first_offset
  b.writeUInt16BE(0, o); o += 2;
  b.writeUInt16BE(n, o); o += 2;
  for (let i = 0; i < n; i++) {
    const dur = i + 1 < n ? frags[i + 1].t - frags[i].t : i > 0 ? frags[i].t - frags[i - 1].t : g.timescale;
    b.writeUInt32BE(frags[i].size & 0x7fffffff, o); o += 4;
    b.writeUInt32BE(Math.max(0, dur), o); o += 4;
    b.writeUInt32BE(0x90000000, o); o += 4; // começa com quadro-chave
  }
  return b;
}

/**
 * Entrega o vídeo virtual com Range. `limit` = quantos fragmentos (fotografia do momento em que a
 * lista foi montada): a mesma URL sempre dá os mesmos bytes, mesmo com a gravação crescendo.
 */
export function serveGroup(req: Request, res: Response, files: string[], limit?: number) {
  const g = groupIndex(files);
  if (!g) return res.status(404).end();
  // sidx guarda até 65535 fragmentos (≈ 18 h com fragmentos de 1 s)
  const frags = g.frags.slice(0, Math.min(65535, limit && limit > 0 ? limit : g.frags.length));
  const fd0 = fs.openSync(g.initFile, 'r');
  const init = readAt(fd0, 0, g.initLen);
  fs.closeSync(fd0);
  const sidx = sidxBox(g, frags);
  // mapa virtual: [init][sidx][fragmentos…]
  const pieces: Array<{ v: number; len: number; buf?: Buffer; frag?: Frag }> = [];
  let v = 0;
  pieces.push({ v, len: init.length, buf: init }); v += init.length;
  pieces.push({ v, len: sidx.length, buf: sidx }); v += sidx.length;
  for (const f of frags) { pieces.push({ v, len: f.size, frag: f }); v += f.size; }
  const total = v;

  const m = /bytes=(\d*)-(\d*)/.exec(String(req.headers.range ?? ''));
  let a = 0, b = total - 1;
  if (m) {
    if (m[1] === '' && m[2] !== '') { a = Math.max(0, total - Number(m[2])); } else { a = Number(m[1] || 0); if (m[2] !== '') b = Math.min(total - 1, Number(m[2])); }
    if (a > b || a >= total) { res.status(416).setHeader('content-range', `bytes */${total}`); return res.end(); }
  }
  res.status(m ? 206 : 200);
  res.setHeader('content-type', 'video/mp4');
  res.setHeader('accept-ranges', 'bytes');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-length', String(b - a + 1));
  if (m) res.setHeader('content-range', `bytes ${a}-${b}/${total}`);
  if (req.method === 'HEAD') return res.end();

  // escreve os pedaços que caem em [a, b], com contrapressão
  let i = pieces.findIndex((p) => p.v + p.len > a);
  let pos = a;
  const fds = new Map<string, number>();
  const close = () => { for (const fd of fds.values()) try { fs.closeSync(fd); } catch { /* */ } fds.clear(); };
  res.on('close', close);
  const pump = () => {
    while (i >= 0 && i < pieces.length && pos <= b) {
      const p = pieces[i];
      const off = pos - p.v;
      const n = Math.min(p.len - off, b - pos + 1, 1 << 20);
      let chunk: Buffer;
      if (p.buf) chunk = p.buf.subarray(off, off + n);
      else {
        const f = p.frag!;
        let fd = fds.get(f.file);
        if (fd === undefined) { fd = fs.openSync(f.file, 'r'); fds.set(f.file, fd); }
        chunk = fragBytes(fd, f, off, n);
      }
      pos += n;
      if (off + n >= p.len) i++;
      if (!res.write(chunk)) { res.once('drain', pump); return; }
    }
    close();
    res.end();
  };
  pump();
}

/** copia os fragmentos que cobrem [t0, t1] (segundos no tempo da gravação) pra um MP4 fragmentado */
export function extractFragments(g: Group, t0: number, t1: number, out: string): { from: number; to: number } | null {
  const ts = g.timescale;
  const fr = g.frags;
  let i0 = fr.findIndex((f, i) => (i + 1 < fr.length ? fr[i + 1].t / ts : Infinity) > t0);
  if (i0 < 0) return null;
  let i1 = i0;
  while (i1 + 1 < fr.length && fr[i1 + 1].t / ts < t1) i1++;
  const fd0 = fs.openSync(g.initFile, 'r');
  const w = fs.openSync(out, 'w');
  try {
    fs.writeSync(w, readAt(fd0, 0, g.initLen));
    const fds = new Map<string, number>();
    for (let i = i0; i <= i1; i++) {
      const f = fr[i];
      let fd = fds.get(f.file);
      if (fd === undefined) { fd = fs.openSync(f.file, 'r'); fds.set(f.file, fd); }
      fs.writeSync(w, fragBytes(fd, f, 0, f.size));
    }
    for (const fd of fds.values()) fs.closeSync(fd);
  } finally {
    fs.closeSync(w);
    fs.closeSync(fd0);
  }
  const end = i1 + 1 < fr.length ? fr[i1 + 1].t : fr[i1].t + (i1 > 0 ? fr[i1].t - fr[i1 - 1].t : ts);
  return { from: fr[i0].t / ts, to: end / ts };
}

/** esquece o índice de arquivos apagados */
export function forget(file: string) { cache.delete(file); }
