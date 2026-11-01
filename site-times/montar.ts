/**
 * Gera o site dos times com o elenco de AGORA (é uma foto: mudou o elenco no sistema, gera e publica de novo).
 * Só lê os dados do sistema. Rodar de server/:
 *   node --experimental-transform-types --loader ../scripts/ts-hooks.mjs ../site-times/montar.ts "<pasta do site>"
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { listRosters, loadRosters } from '../server/src/lineup.js';

if (!process.argv[2]) throw new Error('diga a pasta do site');
const destino = path.resolve(process.argv[2]);
const PUB = path.resolve('../overlay/public');
const AQUI = path.resolve('../site-times');

/* escudos gravados no sistema com nome diferente do time */
const ESCUDO: Record<string, string> = { 'guinda-f-c': '/logos/guinda.png', 'the-dogs': '/logos/thr-dogs.png' };

const achaArquivo = (f: string) => [f, f.replace(/\.png$/i, '.jpg'), f.replace(/\.jpe?g$/i, '.png')].find((x) => fs.existsSync(x));
function imagem(url: string, saida: string, lado: number, quadrada: boolean): boolean {
  const rel = decodeURIComponent(url).replace(/^\//, '');
  const origem = achaArquivo(path.join(PUB, 'rostos', rel)) ?? achaArquivo(path.join(PUB, rel));
  if (!origem) return false;
  fs.mkdirSync(path.dirname(saida), { recursive: true });
  const vf = quadrada ? `crop='min(iw,ih)':'min(iw,ih)':'(iw-min(iw,ih))/2':0,scale=${lado}:${lado}` : `scale=${lado}:-2`;
  return spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', origem, '-vf', vf, ...(saida.endsWith('.png') ? [] : ['-q:v', '5']), saida], { windowsHide: true }).status === 0;
}

for (const nome of ['dados', 'fotos', 'logos']) fs.rmSync(path.join(destino, nome), { recursive: true, force: true });
fs.mkdirSync(path.join(destino, 'dados'), { recursive: true });
for (const f of ['index.html', 'anexos.js', 'app.js', 'style.css']) fs.copyFileSync(path.join(AQUI, f), path.join(destino, f));
fs.writeFileSync(path.join(destino, '.nojekyll'), '');

loadRosters();
const times = listRosters().slice().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
const indice = [];
let semFoto = 0;
for (const t of times) {
  const logo = imagem(ESCUDO[t.slug] ?? t.logo, path.join(destino, 'logos', `${t.slug}.png`), 128, false) ? `logos/${t.slug}.png` : '';
  if (!logo) console.log(`sem escudo: ${t.name}`);
  const players = t.players.map((p, i) => {
    const arq = `fotos/${t.slug}/${i}.jpg`;
    const tem = !!p.photo && imagem(p.photo, path.join(destino, arq), 200, true);
    if (p.photo && !tem) { semFoto++; console.log(`sem foto: ${t.name} ${p.number} ${p.name} (${p.photo})`); }
    return { orig: p.orig, number: p.number, name: p.name, position: p.position ?? '', photo: tem ? arq : '' };
  });
  fs.writeFileSync(path.join(destino, 'dados', `${t.slug}.json`), JSON.stringify({ slug: t.slug, name: t.name, city: t.city, logo, players, coaches: t.coaches.map((c) => ({ name: c.name })) }));
  indice.push({ slug: t.slug, name: t.name, logo, jogadores: players.length });
  console.log(`${t.slug}: ${players.length} jogadores`);
}
fs.writeFileSync(path.join(destino, 'times.json'), JSON.stringify(indice));
console.log(`pronto: ${times.length} times; fotos não encontradas: ${semFoto}`);
