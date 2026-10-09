import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import type { OverlayState } from '@aranas/shared';
import { obsPreflight, obsSetupAll, reconnectObs, startReplayBuffer } from './obs.js';
import { ensurePy, missingPy } from './pydeps.js';
import { loadSettings, updateSettings } from './settings.js';

/**
 * PREPARAR O JOGO — a lista verde/vermelha que o painel mostra antes da transmissão,
 * com o conserto de cada item (quando dá pra consertar sozinho).
 *
 * E o MODO PRODUÇÃO: com SERVE_APP=1 este mesmo processo entrega o overlay (:5173) e o
 * painel (:5174) já compilados (app-build/), sem Vite/esbuild — as fontes do OBS e o
 * celular continuam nos mesmos endereços.
 */

const ROOT = path.resolve(process.cwd(), '..');

export type CheckState = 'ok' | 'warn' | 'fail';
export interface Check {
  id: string;
  group: 'obs' | 'jogo' | 'extra';
  title: string;
  state: CheckState;
  detail: string;
  /** botão de conserto automático (POST /api/preflight/fix/:fix) */
  fix?: string;
  fixLabel?: string;
  /** o painel mostra um campo pra preencher (senha do OBS, cena ao vivo) */
  input?: 'obsPassword' | 'liveScene';
  /** aba do painel que resolve (ex: escalação) */
  goto?: string;
  optional?: boolean;
}

export function vinhetaFile(): string | undefined {
  const cands = [
    process.env.OBS_VINHETA_PATH,
    path.join(ROOT, '..', '00 - Arquivos', '06 - Vinhetas transmissão', 'Replay-Vinheta.webm'),
    path.join(ROOT, 'assets', 'Replay-Vinheta.webm'),
  ].filter(Boolean) as string[];
  return cands.find((p) => fs.existsSync(p));
}

export function registerPreflight(
  app: Express,
  deps: {
    get: () => OverlayState;
    counts: () => { overlay: number; control: number };
    port: number;
    /** novo jogo: placar 0 x 0 + relógio no pré-jogo */
    resetGame: () => void;
  },
): void {
  app.get('/api/preflight', async (_req, res) => {
    const st = deps.get();
    const setupOpts = { overlayUrl: 'http://127.0.0.1:5173/?view=all', studioUrl: `http://127.0.0.1:${deps.port}/replay-out`, vinhetaFile: vinhetaFile() };
    const o = await obsPreflight(setupOpts);
    const c = deps.counts();
    const s = loadSettings();
    const checks: Check[] = [];
    const add = (x: Check) => checks.push(x);

    /* ── OBS ── */
    add(o.connected
      ? { id: 'obs', group: 'obs', title: 'OBS conectado', state: 'ok', detail: s.obs.url }
      : {
          id: 'obs', group: 'obs', title: 'Conectar no OBS', state: 'fail', input: 'obsPassword',
          detail: 'Abra o OBS → Ferramentas → Configurações do Servidor WebSocket → marque "Ativar servidor WebSocket" → "Mostrar informações de conexão" → copie a senha e cole aqui.',
        });
    if (o.connected) {
      add(o.liveExists
        ? { id: 'live', group: 'obs', title: `Cena ao vivo: "${o.liveScene}"`, state: 'ok', detail: 'a cena da câmera — o overlay fica por cima dela', input: 'liveScene' }
        : {
            id: 'live', group: 'obs', title: 'Escolher a cena ao vivo', state: 'fail', input: 'liveScene',
            detail: o.suggestedLive
              ? `Achei a câmera na cena "${o.suggestedLive}" — confira e clique em USAR ESSA. O placar vai por cima dela e o replay volta pra ela.`
              : 'Qual cena do OBS tem a câmera do jogo? O placar vai por cima dela e o replay volta pra ela.',
          });
      // o plano do "Montar tudo" (vazio = nada a fazer); ⚠ = precisa de algo antes (cena ao vivo)
      const todo = o.plan.filter((x) => !x.startsWith('⚠') && x !== 'ligar o Replay Buffer');
      add(!todo.length
        ? { id: 'setup', group: 'obs', title: 'Cenas e placar montados no OBS', state: 'ok', detail: `replay: "${o.replayScene.scene}" · Replay Studio: "${o.studioScene ? 'ok' : '—'}" · placar: ${o.overlaySources.join(', ') || '—'}`, fix: 'obs-setup', fixLabel: 'conferir de novo' }
        : {
            id: 'setup', group: 'obs', title: 'Montar as cenas no OBS', state: 'fail', fix: 'obs-setup', fixLabel: 'MONTAR TUDO NO OBS',
            detail: 'Vou: ' + todo.join(' · ') + '. Uso o que já existe e não apago nada; o que eu criar leva "[CA]" no nome.',
          });
      add(o.replayBuffer.active
        ? { id: 'rb', group: 'obs', title: 'Replay Buffer ligado', state: 'ok', detail: 'o botão GRAVAR REPLAY funciona' }
        : { id: 'rb', group: 'obs', title: 'Ligar o Replay Buffer', state: 'fail', fix: 'replay-buffer', fixLabel: 'LIGAR', detail: 'sem ele não dá pra gravar replay' });
      add(c.overlay > 0
        ? { id: 'ov', group: 'obs', title: 'Overlay aparecendo no OBS', state: 'ok', detail: `${c.overlay} tela(s) do overlay conectada(s)` }
        : { id: 'ov', group: 'obs', title: 'Overlay ainda não apareceu no OBS', state: 'warn', detail: 'depois de montar as cenas, deixe a cena ao vivo aberta no OBS (se continuar, clique com o botão direito na fonte "Overlay" → Atualizar)' });
    }

    /* ── JOGO ── */
    const named = st.teams.home.name !== 'Time da Casa' && st.teams.away.name !== 'Time Visitante';
    const m = st.match;
    const sameDay = (iso: string) => { const d = new Date(iso), n = new Date(); return d.toDateString() === n.toDateString(); };
    if (m) add(sameDay(m.date)
      ? { id: 'match', group: 'jogo', title: `Jogo de hoje: ${m.homeName} x ${m.awayName}`, state: 'ok', detail: `${m.round} · ${m.field.trim()} · ${new Date(m.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` }
      : { id: 'match', group: 'jogo', title: `Jogo configurado: ${m.homeName} x ${m.awayName}`, state: 'warn', detail: `é de ${new Date(m.date).toLocaleDateString('pt-BR')} — se for outro jogo, escolha no "Jogo de hoje" lá em cima` });
    add(named
      ? { id: 'teams', group: 'jogo', title: `${st.teams.home.name} x ${st.teams.away.name}`, state: 'ok', detail: 'times do jogo' }
      : { id: 'teams', group: 'jogo', title: 'Escolher os times', state: 'fail', goto: 'escalacao', detail: 'escolha os dois times do jogo na aba Escalação' });
    const ls = (st as OverlayState & { lineupStore?: Record<string, { starters?: unknown[] }> }).lineupStore ?? {};
    const lineups = ['home', 'away'].filter((k) => (ls[k]?.starters?.length ?? 0) > 0).length;
    add(lineups === 2
      ? { id: 'lineups', group: 'jogo', title: 'Escalações prontas', state: 'ok', detail: 'os dois times (o narrador usa os nomes)' }
      : { id: 'lineups', group: 'jogo', title: 'Montar as escalações', state: 'warn', goto: 'escalacao', detail: `${lineups} de 2 prontas — sem elas não tem foto/nome na substituição e o narrador não acha os jogadores` });
    add(st.clock.period === 'PRE' || st.clock.period === 'FT'
      ? { id: 'clock', group: 'jogo', title: 'Placar e relógio zerados', state: st.score.home + st.score.away === 0 ? 'ok' : 'warn', detail: st.score.home + st.score.away === 0 ? 'pronto pro "Começa o jogo"' : `placar ${st.score.home} x ${st.score.away} — zere antes de começar`, fix: st.score.home + st.score.away === 0 ? undefined : 'reset-game', fixLabel: 'ZERAR' }
      : { id: 'clock', group: 'jogo', title: 'Jogo em andamento', state: 'ok', detail: `${st.clock.period} · ${st.score.home} x ${st.score.away}`, fix: 'reset-game', fixLabel: 'zerar (novo jogo)' });

    /* ── EXTRAS ── */
    const miss = missingPy(['cv2', 'numpy', 'sounddevice', 'faster_whisper', 'imageio_ffmpeg']);
    add(!miss.length
      ? { id: 'py', group: 'extra', title: 'Ajudantes instalados', state: 'ok', detail: 'impedimento 3D, ouvinte do narrador e melhores momentos', optional: true }
      : { id: 'py', group: 'extra', title: 'Instalar os ajudantes', state: 'warn', fix: 'python', fixLabel: 'INSTALAR', optional: true, detail: `faltam: ${miss.join(', ')} (impedimento 3D / ouvinte do narrador) — demora uns minutos, só na 1ª vez` });
    add(c.control > 1
      ? { id: 'phone', group: 'extra', title: 'Celular / outros painéis conectados', state: 'ok', detail: `${c.control} painéis abertos`, optional: true }
      : { id: 'phone', group: 'extra', title: 'Celular do operador', state: 'warn', goto: 'ajustes', optional: true, detail: 'opcional: Ajustes → Conectar celular → escaneie o QR com o app' });

    const fails = checks.filter((x) => x.state === 'fail' && !x.optional).length;
    res.json({ ok: true, ready: fails === 0, fails, checks, scenes: o.scenes, liveScene: o.liveExists ? o.liveScene : o.suggestedLive });
  });

  app.post('/api/preflight/fix/:id', async (req, res) => {
    const id = req.params.id;
    if (id === 'obs-setup') {
      return res.json(await obsSetupAll({
        overlayUrl: 'http://127.0.0.1:5173/?view=all',
        studioUrl: `http://127.0.0.1:${deps.port}/replay-out`,
        vinhetaFile: vinhetaFile(),
      }));
    }
    if (id === 'replay-buffer') return res.json(await startReplayBuffer());
    if (id === 'python') return res.json(await ensurePy(['cv2', 'numpy', 'sounddevice', 'faster_whisper', 'imageio_ffmpeg']));
    if (id === 'obs-password') {
      const password = String(req.body?.password ?? '').trim();
      const url = String(req.body?.url ?? '').trim() || loadSettings().obs.url;
      updateSettings({ obs: { url, password } } as any);
      const r = await reconnectObs();
      return res.json({ ok: r.connected, error: r.connected ? undefined : `não conectou: ${r.error || 'confira a senha e se o WebSocket está ativado'}` });
    }
    if (id === 'reset-game') {
      deps.resetGame();
      return res.json({ ok: true });
    }
    if (id === 'live-scene') {
      updateSettings({ replay: { ...loadSettings().replay, liveScene: String(req.body?.scene ?? '') } } as any);
      return res.json({ ok: true });
    }
    res.json({ ok: false, error: 'conserto desconhecido' });
  });
}

/** modo produção: overlay e painel compilados nas portas de sempre */
export function serveApps(): void {
  const builds: Array<{ port: number; dir: string; pub: string; name: string }> = [
    { port: 5173, dir: path.join(ROOT, 'app-build', 'overlay'), pub: path.join(ROOT, 'overlay', 'public'), name: 'overlay' },
    { port: 5174, dir: path.join(ROOT, 'app-build', 'painel'), pub: path.join(ROOT, 'control-panel', 'public'), name: 'painel' },
  ];
  for (const b of builds) {
    if (!fs.existsSync(path.join(b.dir, 'index.html'))) {
      console.log(`[app] ${b.name}: sem versão compilada em ${b.dir} — rode "npm run build:app"`);
      continue;
    }
    const a = express();
    a.use(express.static(b.dir, { index: 'index.html' }));
    a.use(express.static(b.pub)); // fotos, escudos, patrocinadores (ficam fora do build)
    a.use((_req, res) => res.sendFile(path.join(b.dir, 'index.html')));
    a.listen(b.port, '0.0.0.0')
      .on('listening', () => console.log(`[app] ${b.name} em http://localhost:${b.port}`))
      .on('error', (e: NodeJS.ErrnoException) =>
        console.log(`[app] ${b.name}: porta ${b.port} ocupada (${e.code}) — feche o "npm run dev"`));
  }
}
