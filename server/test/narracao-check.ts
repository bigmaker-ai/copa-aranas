import fs from 'node:fs';
import path from 'node:path';
import { parseNarration } from '../src/match.ts';
import { CORPUS, type Caso, type Esperado } from './narracao-corpus.ts';
import { NOVAS } from './narracao-novas.ts';

/** mede as regras do narrador na bateria de frases (sem servidor, sem microfone) */
const base = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'state.json'), 'utf8'));
const KINDS: Esperado[] = ['kickoff', 'second_half', 'halftime', 'fulltime', 'goal'];
function medir(nome: string, lista: Caso[]) {
  let ok = 0;
  const falsos: string[] = [];
  const escapou: string[] = [];
  for (const c of lista) {
    const st = { ...base, penalties: undefined, clock: { ...base.clock, period: c.fase, running: true, baseMs: 20 * 60_000, updatedAt: Date.now() } };
    const evs = parseNarration(c.frase, st).map((e) => e.kind).filter((k) => KINDS.includes(k as Esperado));
    const got: Esperado = (evs[0] as Esperado) ?? 'nada';
    if (got === c.esperado) ok++;
    else if (c.esperado === 'nada') falsos.push(`[${c.fase}] "${c.frase}" → virou ${got}`);
    else escapou.push(`[${c.fase}] "${c.frase}" → esperado ${c.esperado}, deu ${got}`);
  }
  console.log(`
===== ${nome}: ${ok}/${lista.length} (${Math.round((ok / lista.length) * 100)}%)`);
  console.log(`ALARMES FALSOS (${falsos.length}):`);
  for (const f of falsos) console.log('  ✗ ' + f);
  console.log(`ESCAPOU (${escapou.length}):`);
  for (const e of escapou) console.log('  · ' + e);
}
medir('bateria principal', CORPUS);
medir('frases NOVAS (nunca vistas)', NOVAS);
