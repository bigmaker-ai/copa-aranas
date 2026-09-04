/**
 * Varre  00 - Arquivos/03 - Times/Jogadores/<TIME>/  e monta:
 *   - overlay/public/players/<slug>/<numero>.<ext>   (fotos recortadas dos jogadores)
 *   - overlay/public/coaches/<slug>/<slug-nome>.<ext>(fotos da comissão técnica)
 *   - overlay/public/rosters.json                    (elenco de cada time)
 *
 * Rode:  node scripts/build-rosters.mjs
 * (idempotente — pode rodar sempre que as pastas de fotos mudarem)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cutoutToPng } from './cutout.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
// "00 - Arquivos" fica um nível acima da pasta do projeto ("01 - Automação OBS")
const SRC = path.join(ROOT, '..', '00 - Arquivos', '03 - Times', 'Jogadores');
const OUT_PLAYERS = path.join(ROOT, 'overlay', 'public', 'players');
const OUT_COACHES = path.join(ROOT, 'overlay', 'public', 'coaches');
const OUT_JSON = path.join(ROOT, 'overlay', 'public', 'rosters.json');

/** normaliza acentos/espaços -> slug ascii */
function slugify(s) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const POS_MAP = [
  [/goleiro|goalkeeper/i, 'GK'],
  [/zagueiro|lateral|z[aá]ga|defensor|beque/i, 'DF'],
  [/volante|meia|meio[- ]?campo|armador|midfield/i, 'MF'],
  [/atacante|centroavante|ponta|artilheiro|forward|9\b/i, 'FW'],
];
function mapPosition(raw) {
  if (!raw || /nao informada|não informada|informar/i.test(raw)) return 'MF';
  for (const [re, code] of POS_MAP) if (re.test(raw)) return code;
  return 'MF';
}

/** "01 - Fulano De Tal - 28 anos - Goleiro" -> {number, name, age, position} */
function parsePlayerFile(base) {
  const parts = base.split(/\s*-\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const number = parseInt(parts[0], 10);
  if (!Number.isFinite(number)) return null;
  let rest = parts.slice(1);
  const posRaw = rest[rest.length - 1];
  rest = rest.slice(0, -1);
  let age = null;
  if (rest.length && /^\d+\s*anos$/i.test(rest[rest.length - 1])) {
    age = parseInt(rest[rest.length - 1], 10);
    rest = rest.slice(0, -1);
  }
  const name = rest.join(' - ').replace(/\s+/g, ' ').trim();
  return { number, name, age, position: mapPosition(posRaw), rawPosition: posRaw };
}

/** nome curto pro card (último sobrenome; ignora conectivos) */
function shortName(full) {
  const toks = full.split(/\s+/).filter(Boolean);
  const skip = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'del']);
  const meaningful = toks.filter((t) => !skip.has(t.toLowerCase()));
  const last = meaningful[meaningful.length - 1] ?? toks[toks.length - 1] ?? full;
  return last.toUpperCase();
}

function copyImg(srcFile, destNoExt) {
  const ext = path.extname(srcFile).toLowerCase().replace('.jpeg', '.jpg');
  const dest = destNoExt + ext;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(srcFile, dest);
  return dest;
}

/** recorta o fundo e salva sempre como .png transparente */
async function writeCutout(srcFile, destNoExt) {
  const dest = destNoExt + '.png';
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.writeFileSync(dest, await cutoutToPng(srcFile));
  } catch (e) {
    console.warn('  ⚠ recorte falhou:', path.basename(srcFile), '—', String(e.message ?? e));
    // sem recorte, mas pelo menos redimensiona pra não ficar 2MB
    try {
      const { Jimp } = await import('jimp');
      const im = await Jimp.read(srcFile);
      if (im.bitmap.width > 520) im.resize({ w: 520 });
      fs.writeFileSync(dest, await im.getBuffer('image/png'));
    } catch {
      fs.copyFileSync(srcFile, dest);
    }
  }
  return dest;
}

if (!fs.existsSync(SRC)) {
  console.error('Pasta de fotos não encontrada:', SRC);
  process.exit(1);
}

const rosters = {};
const teamDirs = fs
  .readdirSync(SRC, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

const ONLY = process.argv.slice(2); // ex: node build-rosters.mjs aranas aston-villa

for (const teamName of teamDirs) {
  if (ONLY.length && !ONLY.includes(slugify(teamName))) continue;
  const slug = slugify(teamName);
  const teamDir = path.join(SRC, teamName);
  // prefere as fotos em alta ("-originais"); cai pras recortadas 150px se não houver
  const playersHi = path.join(teamDir, 'jogadores-originais');
  const playersLo = path.join(teamDir, 'jogadores');
  const playersDir = fs.existsSync(playersHi) ? playersHi : playersLo;
  const coachesHi = path.join(teamDir, 'comissao-tecnica-originais');
  const coachesLo = path.join(teamDir, 'comissao-tecnica');
  const coachesDir = fs.existsSync(coachesHi) ? coachesHi : coachesLo;

  const players = [];
  if (fs.existsSync(playersDir)) {
    for (const f of fs.readdirSync(playersDir)) {
      if (!/\.(png|jpe?g|webp)$/i.test(f)) continue;
      const parsed = parsePlayerFile(path.basename(f, path.extname(f)));
      if (!parsed) continue;
      const rel =
        '/players/' +
        slug +
        '/' +
        path.basename(
          await writeCutout(path.join(playersDir, f), path.join(OUT_PLAYERS, slug, String(parsed.number))),
        );
      players.push({
        number: parsed.number,
        name: parsed.name,
        short: shortName(parsed.name),
        age: parsed.age,
        position: parsed.position,
        photo: rel,
      });
    }
  }
  players.sort((a, b) => a.number - b.number);

  const coaches = [];
  if (fs.existsSync(coachesDir)) {
    for (const f of fs.readdirSync(coachesDir)) {
      if (!/\.(png|jpe?g|webp)$/i.test(f)) continue;
      const nm = path.basename(f, path.extname(f)).replace(/\s*-\s*Comiss[aã]o.*$/i, '').replace(/!$/, '').trim();
      const rel =
        '/coaches/' +
        slug +
        '/' +
        path.basename(await writeCutout(path.join(coachesDir, f), path.join(OUT_COACHES, slug, slugify(nm))));
      coaches.push({ name: nm, short: shortName(nm), photo: rel });
    }
  }

  rosters[slug] = { slug, name: teamName.toUpperCase(), players, coaches };
  console.log(`${slug.padEnd(18)} ${players.length} jogadores, ${coaches.length} comissão`);
}

fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(rosters, null, 2), 'utf8');
console.log('\nrosters.json ->', OUT_JSON);
