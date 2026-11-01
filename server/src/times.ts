import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import type { Side } from '@aranas/shared';
import { buildLineupBoard, getRoster, listRosters, restaurarJogador, salvarJogador } from './lineup.js';

/**
 * SITE DOS TIMES (GitHub Pages): o treinador corrige o elenco e monta a escalação, e manda um LINK por
 * WhatsApp com as alterações dentro. O operador, no Wi-Fi da transmissão, abre /receber-time aqui no PC
 * (o site é https e não consegue falar direto com o PC na rede: quem aplica é esta página, daqui mesmo).
 *  - valida TUDO antes de aplicar: número repetido recusa o pacote inteiro
 *  - elenco: elenco-ajustes.json (vale pros próximos jogos) · foto: players/<time> + rostos
 *  - escalação: entra no jogo de agora se o time estiver no placar; sempre fica guardada pro ⚡ preencher
 */

const RECEBIDAS = path.resolve(process.cwd(), 'escalacoes-recebidas.json');
/** escalação enviada pelo treinador vale pro ⚡ preencher automático por este tempo */
const VALIDADE_MS = 7 * 24 * 3600_000;

type Jog = { o?: string | null; num?: number | string; nome?: string; pos?: string; f?: string; x?: boolean };
type Esc = { form?: string; tit?: Array<number | null>; res?: number[]; tec?: string };
type Recebida = { at: number; formacao?: string; tecnico?: string; titulares: Array<{ number: number; name: string }>; reservas: Array<{ number: number; name: string }> };

const lerRecebidas = (): Record<string, Recebida> => { try { return JSON.parse(fs.readFileSync(RECEBIDAS, 'utf8')); } catch { return {}; } };

/** a escalação que o treinador mandou (pro ⚡ preencher automático), se for recente */
export function escalacaoRecebida(slug: string): Recebida | null {
  const r = lerRecebidas()[slug];
  return r && Date.now() - r.at < VALIDADE_MS ? r : null;
}

/** foto nova: a original (até 1200 px) em players/<time> e o "rosto" (320 px) que o app e o overlay usam */
export async function salvarFotoJogador(slug: string, orig: string, dataUrl: string): Promise<{ ok: boolean; error?: string }> {
  const s = slug.replace(/[^a-z0-9-]/gi, '');
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(dataUrl ?? ''));
  if (!s || !orig || !m) return { ok: false, error: 'foto inválida' };
  const nome = `app-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}.jpg`;
  const pub = path.resolve(process.cwd(), '../overlay/public');
  const dir = path.join(pub, 'players', s), dirR = path.join(pub, 'rostos', 'players', s);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(dirR, { recursive: true });
  const tmp = path.join(os.tmpdir(), `copa-foto-${Date.now()}${Math.random().toString(36).slice(2, 5)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
  fs.writeFileSync(tmp, Buffer.from(m[2], 'base64'));
  const ff = (args: string[]) => new Promise<boolean>((ok) => { const p = spawn('ffmpeg', ['-v', 'error', '-y', '-i', tmp, ...args], { windowsHide: true }); p.on('exit', (c) => ok(c === 0)); p.on('error', () => ok(false)); });
  const ok1 = await ff(['-vf', "scale='min(1200,iw)':-2", '-q:v', '3', path.join(dir, nome)]);
  const ok2 = await ff(['-vf', "crop='min(iw,ih)':'min(iw,ih)':'(iw-min(iw,ih))/2':0,scale=320:320", '-q:v', '3', path.join(dirR, nome)]);
  fs.rmSync(tmp, { force: true });
  if (!ok1 || !ok2) return { ok: false, error: 'não consegui salvar a foto' };
  return salvarJogador(s, { orig, photo: `/players/${s}/${nome}` });
}

const numDe = (v: unknown) => { const n = Number(v); return v !== '' && v != null && Number.isInteger(n) && n >= 0 && n <= 999 ? n : null; };

export function registerTimes(app: Express, deps: {
  /** o time está no jogo de agora? de que lado */
  ladoDe: (slug: string) => Side | null;
  /** escalação pronta: entra no jogo de agora */
  aplicaEscalacao: (lado: Side, board: unknown) => void;
}) {
  app.get('/receber-time', (_req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(path.resolve(process.cwd(), 'public/receber-time.html')); });

  app.post('/api/times/receber', async (req, res) => {
    const b = req.body ?? {};
    const slug = String(b.slug ?? '');
    const time = getRoster(slug);
    if (!time) return res.json({ ok: false, error: 'time desconhecido neste PC' });
    // o treinador trouxe de volta da lixeira
    if (Array.isArray(b.restaurar)) for (const o of b.restaurar) restaurarJogador(slug, String(o));
    const lista = (listRosters() as Array<{ slug: string; players: Array<{ orig: string; number: number; name: string }> }>).find((t) => t.slug === slug)!.players;
    // o mesmo link pode ser aberto duas vezes (ou o treinador manda de novo com mais coisa): não duplica nem recusa
    const nomeIgual = (a: unknown, c: string) => String(a ?? '').trim().replace(/\s+/g, ' ').toUpperCase() === c.toUpperCase();
    const jogs: Jog[] = (Array.isArray(b.jogadores) ? (b.jogadores as Jog[]) : [])
      .filter((j) => !(j.x && j.o != null && !lista.some((p) => p.orig === j.o)))
      .map((j) => {
        if (j.o != null) return j;
        const ja = lista.find((p) => p.number === numDe(j.num) && nomeIgual(j.nome, p.name));
        return ja ? { ...j, o: ja.orig } : j;
      });

    /* ── confere TUDO antes de mexer em qualquer coisa ── */
    const finais = new Map(lista.map((p) => [p.orig, p.number]));
    const erros: string[] = [];
    for (const j of jogs) {
      if (j.o == null) continue;
      if (!finais.has(j.o)) { erros.push(`jogador não encontrado neste PC: ${j.o.split('|')[1] ?? j.o}`); continue; }
      if (j.x) finais.delete(j.o);
      else if (j.num !== undefined) {
        const n = numDe(j.num);
        if (n == null) erros.push(`número inválido: ${j.nome ?? j.o.split('|')[1]}`); else finais.set(j.o, n);
      }
    }
    const novos = jogs.filter((j) => j.o == null);
    for (const j of novos) {
      if (numDe(j.num) == null || !String(j.nome ?? '').trim()) erros.push(`jogador novo sem nome ou número: ${j.nome || '(sem nome)'}`);
    }
    // só reclama de repetido em quem está sendo mexido (o elenco do iFut já vem com número repetido)
    const contagem = new Map<number, number>();
    for (const n of finais.values()) contagem.set(n, (contagem.get(n) ?? 0) + 1);
    for (const j of novos) { const n = numDe(j.num); if (n != null) contagem.set(n, (contagem.get(n) ?? 0) + 1); }
    for (const j of [...jogs.filter((x) => x.o != null && !x.x && x.num !== undefined), ...novos]) {
      const n = numDe(j.num);
      if (n != null && (contagem.get(n) ?? 0) > 1) erros.push(`número ${n} repetido`);
    }
    if (erros.length) return res.json({ ok: false, error: [...new Set(erros)].join(' · ') + ' — nada foi alterado' });

    /* ── aplica: tirados → números temporários (dá pra trocar A↔B) → definitivos → novos → fotos ── */
    const falhas: string[] = [];
    const conta = { alterados: 0, novos: 0, removidos: 0, fotos: 0 };
    const nota = (r: { ok: boolean; error?: string }, quem: string) => { if (!r.ok) falhas.push(`${quem}: ${r.error}`); return r.ok; };
    for (const j of jogs) if (j.o != null && j.x && nota(salvarJogador(slug, { orig: j.o, remover: true }), String(j.nome ?? j.o))) conta.removidos++;
    const mudos = jogs.filter((j) => j.o != null && !j.x);
    // o id de quem foi criado no app é "novo:<número>": muda junto com o número
    const idAgora = new Map<string, string>();
    const idDe = (j: Jog) => idAgora.get(j.o!) ?? j.o!;
    const muda = (j: Jog, n: number) => { if (j.o!.startsWith('novo:')) idAgora.set(j.o!, `novo:${n}`); };
    const trocam = mudos.filter((j) => j.num !== undefined && numDe(j.num) !== lista.find((p) => p.orig === j.o)?.number);
    trocam.forEach((j, i) => { if (salvarJogador(slug, { orig: idDe(j), number: 900 + i }).ok) muda(j, 900 + i); });
    for (const j of mudos) {
      const n = j.num !== undefined ? numDe(j.num) ?? undefined : undefined;
      if (j.num === undefined && j.nome === undefined && j.pos === undefined) continue;
      if (nota(salvarJogador(slug, { orig: idDe(j), name: j.nome, number: n, position: j.pos }), String(j.nome ?? j.o))) { conta.alterados++; if (n != null) muda(j, n); }
    }
    for (const j of novos) if (nota(salvarJogador(slug, { name: String(j.nome), number: numDe(j.num)!, position: j.pos ?? '' }), String(j.nome))) conta.novos++;
    for (const j of jogs) {
      if (!j.f || j.x) continue;
      const orig = j.o != null ? idDe(j) : `novo:${numDe(j.num)}`;
      if (nota(await salvarFotoJogador(slug, orig, j.f), `foto de ${j.nome ?? orig}`)) conta.fotos++;
    }

    /* ── escalação: só completa (11) ── */
    let escalacao: string | null = null;
    const e: Esc | undefined = b.esc;
    if (e?.tit?.length) {
      const tit = e.tit.map(numDe);
      if (tit.length === 11 && tit.every((n) => n != null)) {
        try {
          const board = buildLineupBoard({ team: slug, formation: e.form, coach: e.tec || undefined, starters: tit as number[], reserves: (e.res ?? []).map(numDe).filter((n): n is number => n != null) });
          const t = lerRecebidas();
          t[slug] = { at: Date.now(), formacao: e.form, tecnico: e.tec, titulares: board.starters.map((s) => ({ number: s.number, name: s.name })), reservas: board.reserves.map((s) => ({ number: s.number, name: s.name })) };
          fs.writeFileSync(RECEBIDAS, JSON.stringify(t, null, 1));
          const lado = deps.ladoDe(slug);
          if (lado) { deps.aplicaEscalacao(lado, { ...board, side: lado, visible: false, step: 1 }); escalacao = 'já está no jogo de agora (fora do ar: é só colocar quando quiser)'; }
          else escalacao = 'guardada: esse time não está no placar agora — no jogo dele, use ⚡ preencher automático';
        } catch (er) { falhas.push(`escalação: ${(er as Error).message}`); }
      } else escalacao = `não entrou: incompleta (${tit.filter((n) => n != null).length} de 11)`;
    }
    console.log(`[times] ${slug}: ${conta.alterados} alterados, ${conta.novos} novos, ${conta.removidos} tirados, ${conta.fotos} fotos${escalacao ? `, escalação ${escalacao}` : ''}`);
    res.json({ ok: !falhas.length, ...conta, escalacao, falhas, error: falhas.join(' · ') || undefined });
  });
}
