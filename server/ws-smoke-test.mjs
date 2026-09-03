import WebSocket from 'ws';

const URL = 'ws://localhost:4000/ws';
const log = (...a) => console.log('[test]', ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const overlay = new WebSocket(URL);
const control = new WebSocket(URL);
const overlayMsgs = [];
const controlMsgs = [];
overlay.on('message', (d) => overlayMsgs.push(JSON.parse(d.toString())));
control.on('message', (d) => controlMsgs.push(JSON.parse(d.toString())));

await Promise.all([
  new Promise((r) => overlay.once('open', r)),
  new Promise((r) => control.once('open', r)),
]);
overlay.send(JSON.stringify({ type: 'hello', role: 'overlay', label: 'OBS' }));
control.send(JSON.stringify({ type: 'hello', role: 'control', label: 'op' }));
await wait(300);

let pass = 0;
let fail = 0;
const check = (name, cond) => {
  if (cond) { pass++; log('PASS', name); } else { fail++; log('FAIL', name); }
};
const lastSnapshot = () => [...overlayMsgs].reverse().find((m) => m.type === 'state:snapshot');

check('overlay recebeu snapshot no connect', !!lastSnapshot());
check('control recebeu contagem de clients',
  controlMsgs.some((m) => m.type === 'clients' && m.overlay === 1 && m.control === 1));

control.send(JSON.stringify({ type: 'score', team: 'home', delta: 1 }));
control.send(JSON.stringify({ type: 'score', team: 'home', delta: 1 }));
control.send(JSON.stringify({ type: 'score', team: 'away', delta: 1 }));
await wait(200);
check('placar propagou 2x1', lastSnapshot().state.score.home === 2 && lastSnapshot().state.score.away === 1);
check('rev incrementou', lastSnapshot().state.rev >= 3);

control.send(JSON.stringify({ type: 'state:patch', patch: { teams: { home: { name: 'Aranãs FC', shortName: 'ARA' } } } }));
await wait(150);
check('deep-merge preservou cor ao trocar nome',
  lastSnapshot().state.teams.home.name === 'Aranãs FC' &&
  lastSnapshot().state.teams.home.shortName === 'ARA' &&
  lastSnapshot().state.teams.home.color === '#1e5aa8');

control.send(JSON.stringify({ type: 'clock', op: { action: 'period', period: '1H' } }));
control.send(JSON.stringify({ type: 'clock', op: { action: 'start' } }));
await wait(600);
control.send(JSON.stringify({ type: 'clock', op: { action: 'pause' } }));
await wait(150);
const c = lastSnapshot().state.clock;
check('relógio correu e pausou (~0.6s)', c.running === false && c.baseMs >= 400 && c.baseMs < 2000);

overlayMsgs.length = 0;
control.send(JSON.stringify({ type: 'cue', cue: { name: 'scoreboard:show' } }));
await wait(150);
check('cue scoreboard:show chegou no overlay',
  overlayMsgs.some((m) => m.type === 'cue' && m.cue.name === 'scoreboard:show'));
check('visibility.scoreboard virou true', lastSnapshot()?.state.visibility.scoreboard === true);

control.send(JSON.stringify({ type: 'cue', cue: { name: 'goal', team: 'home', player: '9 - Cauê' } }));
await wait(150);
check('cue goal com player chegou no overlay',
  overlayMsgs.some((m) => m.type === 'cue' && m.cue.name === 'goal' && m.cue.player === '9 - Cauê'));

control.send(JSON.stringify({ type: 'sheets:import' }));
await wait(600);
check('sheets:result ok', controlMsgs.some((m) => m.type === 'sheets:result' && m.ok === true));
check('escalação importada (>=11 titulares casa)',
  lastSnapshot().state.lineups.home.players.filter((p) => p.starter).length >= 11);

log(`\n== ${pass} passaram, ${fail} falharam ==`);
overlay.close();
control.close();
process.exit(fail ? 1 : 0);
