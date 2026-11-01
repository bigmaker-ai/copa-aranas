import { useEffect, useState } from 'react';
import type { OverlayState } from '@aranas/shared';
import { useOverlaySocket } from './useOverlaySocket.js';

/**
 * COMENTÁRIOS DO YOUTUBE desenhados por nós (cada um ENTRA com animação):
 *  - ChatCanto: pequenos no canto esquerdo da tela do jogo, os 3 mais novos; cada um some depois de 14 s
 *  - ChatView (?view=chat): grandes, pra janela da tela dividida (890×501), os 5 mais novos
 */

type Msg = NonNullable<OverlayState['ytchat']>['msgs'][number];
const GREEN = '#33e02a';
const COND = '"Barlow Condensed", "Bahnschrift", "Arial Narrow", sans-serif';
const VIDA_MS = 14_000;

const CSS = `
@keyframes ytc-in { 0% { opacity: 0; transform: translateX(-60px) scale(.85); } 60% { opacity: 1; transform: translateX(6px) scale(1.03); } 100% { opacity: 1; transform: none; } }
@keyframes ytc-up { 0% { opacity: 0; transform: translateY(40px) scale(.9); } 70% { opacity: 1; transform: translateY(-4px) scale(1.02); } 100% { opacity: 1; transform: none; } }
@keyframes ytc-glow { 0% { box-shadow: 0 0 0 0 ${GREEN}aa; } 100% { box-shadow: 0 0 0 14px ${GREEN}00; } }
`;

function Foto({ src, size }: { src?: string; size: number }) {
  return src
    ? <img src={src} alt="" referrerPolicy="no-referrer" style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, border: `2px solid ${GREEN}` }} />
    : <div style={{ width: size, height: size, borderRadius: '50%', background: '#1c2a22', flexShrink: 0, border: `2px solid ${GREEN}` }} />;
}

function Balao({ m, grande, anim }: { m: Msg; grande: boolean; anim: string }) {
  const f = grande ? 1 : 0.62;
  return (
    <div style={{
      display: 'flex', gap: 14 * f, alignItems: 'flex-start', padding: `${12 * f}px ${16 * f}px`, borderRadius: 16 * f,
      background: m.super ? 'linear-gradient(135deg, #3d2c00, #1a1300)' : 'linear-gradient(135deg, rgba(18,28,22,.94), rgba(6,10,8,.94))',
      border: `2px solid ${m.super ? '#ffd45a' : `${GREEN}88`}`, animation: anim, maxWidth: grande ? '100%' : 560,
    }}>
      <Foto src={m.foto} size={44 * f} />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontFamily: COND, fontWeight: 700, fontSize: 22 * f, color: m.super ? '#ffd45a' : GREEN, letterSpacing: 0.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {m.autor.replace(/^@/, '')}{m.super ? ` · ${m.super}` : ''}
        </div>
        <div style={{ fontFamily: '"Inter", "Segoe UI", sans-serif', fontWeight: 600, fontSize: 26 * f, color: '#fff', lineHeight: 1.25, wordBreak: 'break-word' }}>{m.texto}</div>
      </div>
    </div>
  );
}

/** no canto da tela do jogo (dentro do overlay principal) */
export function ChatCanto({ state }: { state: OverlayState }) {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setAgora(Date.now()), 1000); return () => clearInterval(t); }, []);
  const c = state.ytchat;
  if (!c || c.modo !== 'canto') return null;
  // só os que chegaram agora (at = hora do comentário); os antigos da 1ª leitura (at 0) não aparecem
  const vivos = c.msgs.filter((m) => m.at && agora - m.at < VIDA_MS).slice(-3);
  return (
    <div style={{ position: 'absolute', left: 40, bottom: 250, width: 580, display: 'flex', flexDirection: 'column', gap: 10, pointerEvents: 'none' }}>
      <style>{CSS}</style>
      {vivos.map((m) => {
        const sai = VIDA_MS - (agora - m.at) < 900;
        return (
          <div key={m.id} style={{ opacity: sai ? 0 : 1, transition: 'opacity .8s' }}>
            <Balao m={m} grande={false} anim="ytc-in .6s cubic-bezier(.2,.9,.3,1.2) both" />
          </div>
        );
      })}
    </div>
  );
}

/** página própria (?view=chat) pra tela dividida */
export function ChatView() {
  const { state } = useOverlaySocket();
  const msgs = (state?.ytchat?.msgs ?? []).slice(-5);
  return (
    <div style={{ position: 'fixed', inset: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', gap: 12, padding: 18, boxSizing: 'border-box' }}>
      <style>{CSS}</style>
      {msgs.length === 0 && (
        <div style={{ margin: 'auto', fontFamily: COND, fontWeight: 700, fontSize: 30, color: '#9fb3a8', letterSpacing: 2 }}>COMENTE NO YOUTUBE! 💬</div>
      )}
      {msgs.map((m, i) => (
        <div key={m.id} style={i === msgs.length - 1 ? { animation: 'ytc-glow 1.2s ease-out 1', borderRadius: 16 } : undefined}>
          <Balao m={m} grande anim="ytc-up .55s cubic-bezier(.2,.9,.3,1.2) both" />
        </div>
      ))}
    </div>
  );
}
