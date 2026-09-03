// Popula o servidor com um cenário de exemplo, pra ver algo no overlay na hora.
import WebSocket from 'ws';

const ws = new WebSocket('ws://localhost:4000/ws');
const send = (m) => ws.send(JSON.stringify(m));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

ws.on('open', async () => {
  send({ type: 'hello', role: 'control', label: 'demo' });
  await wait(200);

  send({ type: 'sheets:import' });                       // times + escalações fictícias
  await wait(600);

  send({ type: 'score', team: 'home', value: 2 });
  send({ type: 'score', team: 'away', value: 1 });
  send({ type: 'clock', op: { action: 'period', period: '1H' } });
  send({ type: 'clock', op: { action: 'set', ms: 23 * 60_000 + 41_000 } });
  send({ type: 'clock', op: { action: 'start' } });
  await wait(200);

  send({ type: 'cue', cue: { name: 'scoreboard:show' } });
  await wait(400);
  send({ type: 'cue', cue: { name: 'clock:show' } });
  await wait(2000);

  console.log('overlay populado: placar 2x1, cronômetro rodando no 2T, placar+relógio no ar.');
  ws.close();
  process.exit(0);
});
ws.on('error', (e) => {
  console.error('erro:', e.message, '\nO servidor está rodando? (npm run dev)');
  process.exit(1);
});
