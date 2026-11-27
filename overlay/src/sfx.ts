/**
 * EFEITOS SONOROS das animações (gerados na hora — sem arquivo de áudio).
 * Só tocam dentro do OBS (fonte navegador com "controlar o áudio pelo OBS", que o MONTAR TUDO liga)
 * ou com ?sfx=1 na URL — a prévia no painel fica muda.
 */
const enabled = () => {
  const q = new URLSearchParams(location.search).get('sfx');
  if (q === '0') return false;
  return q === '1' || 'obsstudio' in window;
};

let ctx: AudioContext | null = null;
function ac(): AudioContext | null {
  if (!enabled()) return null;
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(c: AudioContext, freq: number, at: number, dur: number, gain: number, type: OscillatorType = 'sine') {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.05);
}

/** "whoosh" suave (ruído filtrado subindo) + um acorde leve — a tabela se mexendo */
export function sfxTable() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + 0.02;
  const len = 0.7;
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * len), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / d.length);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 0.9;
  f.frequency.setValueAtTime(500, t);
  f.frequency.exponentialRampToValueAtTime(3200, t + len);
  const g = c.createGain();
  g.gain.value = 0.12;
  src.connect(f).connect(g).connect(c.destination);
  src.start(t);
  tone(c, 784, t + 0.32, 0.9, 0.07); // sol
  tone(c, 1175, t + 0.4, 1.0, 0.05); // ré
}

/** "plim-plim" mais alto (sem exagero) + um baque grave — gol em outro jogo */
export function sfxOtherGoal() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + 0.02;
  tone(c, 110, t, 0.35, 0.28, 'triangle'); // baque da bola quicando
  tone(c, 988, t + 0.05, 0.6, 0.22); // si
  tone(c, 1976, t + 0.05, 0.4, 0.05);
  tone(c, 1319, t + 0.23, 0.9, 0.22); // mi (sobe)
  tone(c, 2637, t + 0.23, 0.5, 0.05);
}

/** CAMPEÃO: estouro (ruído grave) + fanfarra subindo (dó-mi-sol-dó) e um acorde final segurado */
export function sfxChampion() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + 0.02;
  const len = 1.4;
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * len), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-4 * i) / d.length);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(2400, t);
  f.frequency.exponentialRampToValueAtTime(300, t + len);
  const g = c.createGain();
  g.gain.value = 0.22;
  src.connect(f).connect(g).connect(c.destination);
  src.start(t);
  tone(c, 65, t, 0.6, 0.3, 'triangle'); // baque
  const notes = [523, 659, 784, 1047];
  notes.forEach((n, i) => {
    tone(c, n, t + 0.5 + i * 0.16, 0.5, 0.07, 'sawtooth');
    tone(c, n, t + 0.5 + i * 0.16, 0.5, 0.09);
  });
  const end = t + 0.5 + notes.length * 0.16;
  [523, 659, 784, 1047].forEach((n) => {
    tone(c, n, end, 2.2, 0.06, 'sawtooth');
    tone(c, n * 2, end, 1.6, 0.03);
  });
}

/** ★ estrela do título aparecendo: "pling" brilhante subindo + cintilado */
export function sfxStar() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + 0.02;
  tone(c, 1568, t, 0.5, 0.12); // sol
  tone(c, 2093, t + 0.07, 0.6, 0.1); // dó
  tone(c, 3136, t + 0.14, 0.9, 0.06); // sol agudo
  [0.25, 0.36, 0.47, 0.6].forEach((d, i) => tone(c, 2637 + i * 330, t + d, 0.25, 0.03));
}
