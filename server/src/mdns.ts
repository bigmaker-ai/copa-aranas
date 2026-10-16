import dgram from 'node:dgram';
import os from 'node:os';

/**
 * NOME FIXO NA REDE: "copa-aranas.local" → o IP que este PC tiver AGORA, em qualquer Wi-Fi.
 * É o mDNS (o mesmo jeito que impressora/Chromecast se acham na rede): o celular pergunta
 * "quem é copa-aranas.local?" pra rede inteira e este PC responde com o endereço dele. Assim o
 * ícone do app no celular guarda o NOME (não o número) e continua abrindo quando a rede muda.
 * Sem internet, sem instalar nada.
 */

export const MDNS_NAME = 'copa-aranas.local';
const GROUP = '224.0.0.251';
const PORT = 5353;

/** IPv4 de cada placa de rede ativa (com a máscara, pra escolher a da mesma rede de quem perguntou) */
function lanAddrs(): Array<{ ip: string; mask: string }> {
  const out: Array<{ ip: string; mask: string }> = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) if (ni.family === 'IPv4' && !ni.internal && !ni.address.startsWith('169.254.')) out.push({ ip: ni.address, mask: ni.netmask });
  }
  return out;
}
const toInt = (ip: string) => ip.split('.').reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
function bestIp(from: string): string | null {
  const all = lanAddrs();
  const f = toInt(from);
  return (all.find((a) => (toInt(a.ip) & toInt(a.mask)) === (f & toInt(a.mask))) ?? all[0])?.ip ?? null;
}

/** lê um nome DNS (com compressão) a partir de `off` → { nome, próximo offset } */
function readName(b: Buffer, off: number): { name: string; next: number } {
  const labels: string[] = [];
  let next = -1;
  for (let guard = 0; guard < 64 && off < b.length; guard++) {
    const len = b[off];
    if (len === 0) { off++; break; }
    if ((len & 0xc0) === 0xc0) { if (next < 0) next = off + 2; off = ((len & 0x3f) << 8) | b[off + 1]; continue; }
    labels.push(b.toString('utf8', off + 1, off + 1 + len));
    off += 1 + len;
  }
  return { name: labels.join('.').toLowerCase(), next: next >= 0 ? next : off };
}
function encName(name: string): Buffer {
  const parts = name.split('.').map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)]));
  return Buffer.concat([...parts, Buffer.from([0])]);
}

/** resposta com o registro A (nome → IP); `id`/pergunta só na consulta "legada" (porta ≠ 5353) */
function answer(ip: string, legacy: { id: number; q: Buffer } | null): Buffer {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(legacy ? legacy.id : 0, 0);
  head.writeUInt16BE(0x8400, 2); // resposta, autoritativa
  head.writeUInt16BE(legacy ? 1 : 0, 4);
  head.writeUInt16BE(1, 6);
  const rr = Buffer.alloc(10);
  rr.writeUInt16BE(1, 0); // A
  rr.writeUInt16BE(legacy ? 1 : 0x8001, 2); // IN (+ "cache flush" no multicast)
  rr.writeUInt32BE(120, 4); // vale 2 min (troca de rede atualiza rápido)
  rr.writeUInt16BE(4, 8);
  const addr = Buffer.from(ip.split('.').map(Number));
  return Buffer.concat([head, legacy ? legacy.q : Buffer.alloc(0), encName(MDNS_NAME), rr, addr]);
}

export function startMdns(): { stop: () => void; status: () => { ok: boolean; error: string; answered: number } } {
  let ok = false;
  let error = '';
  let answered = 0;
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const join = () => {
    for (const a of lanAddrs()) { try { sock.addMembership(GROUP, a.ip); } catch { /* já entrou nessa placa */ } }
  };
  sock.on('error', (e) => { error = String(e.message); ok = false; });
  sock.on('message', (b, rinfo) => {
    try {
      if (b.length < 12 || b.readUInt16BE(2) & 0x8000) return; // só perguntas
      const qd = b.readUInt16BE(4);
      let off = 12;
      for (let i = 0; i < qd; i++) {
        const start = off;
        const { name, next } = readName(b, off);
        const type = b.readUInt16BE(next);
        off = next + 4;
        if (name !== MDNS_NAME || (type !== 1 && type !== 255)) continue;
        const ip = bestIp(rinfo.address);
        if (!ip) return;
        const unicastAsked = (b.readUInt16BE(next + 2) & 0x8000) !== 0;
        // responde na rede (multicast) E direto pra quem perguntou — chega mesmo se o multicast falhar
        if (rinfo.port === PORT) { try { sock.send(answer(ip, null), PORT, rinfo.address); } catch { /* */ } }
        if (rinfo.port !== PORT) {
          // consulta "legada" (resolvedor comum): responde direto pra quem perguntou, com a pergunta junto
          sock.send(answer(ip, { id: b.readUInt16BE(0), q: Buffer.concat([encName(MDNS_NAME), b.subarray(next, next + 4)]) }), rinfo.port, rinfo.address);
        } else {
          sock.send(answer(ip, null), PORT, unicastAsked ? rinfo.address : GROUP);
        }
        answered++;
        void start;
        return;
      }
    } catch { /* pacote estranho: ignora */ }
  });
  sock.bind(PORT, () => {
    try { sock.setMulticastTTL(255); sock.setMulticastLoopback(true); } catch { /* */ }
    join();
    ok = true;
    console.log(`[mdns] respondendo "${MDNS_NAME}" na rede (${lanAddrs().map((a) => a.ip).join(', ')})`);
  });
  // ANÚNCIO: avisa a rede sozinho a cada 60 s ("copa-aranas.local é este IP") — os celulares guardam
  // e não dependem de perguntar na hora (a pergunta às vezes se perde no Wi-Fi)
  const announce = () => {
    for (const a of lanAddrs()) {
      try { sock.setMulticastInterface(a.ip); sock.send(answer(a.ip, null), PORT, GROUP); } catch { /* */ }
    }
  };
  setTimeout(announce, 1500);
  const ta = setInterval(announce, 60_000);
  // trocou de Wi-Fi / cabo: entra no grupo pela placa nova
  const t = setInterval(join, 15_000);
  return { stop: () => { clearInterval(t); clearInterval(ta); try { sock.close(); } catch { /* */ } }, status: () => ({ ok, error, answered }) };
}
