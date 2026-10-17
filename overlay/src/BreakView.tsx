import { useEffect, useState } from 'react';
import type { Side } from '@aranas/shared';
import { useOverlaySocket } from './useOverlaySocket.js';
import { SponsorCarousel } from './SponsorCarousel.js';

/**
 * TELAS DE PAUSA (fonte navegador das cenas "[CA] Intervalo" e "[CA] Começaremos em instantes").
 *  ?view=intervalo | ?view=inicio · &ads=1 = tem propaganda tocando por baixo → só uma faixa em cima;
 *  &ads=0 = tela inteira (título, confronto, placar/gols ou rodada/local, logos dos patrocinadores).
 */
const GREEN = '#33E02A';

export function BreakView({ kind }: { kind: 'intervalo' | 'inicio' }) {
  const { state } = useOverlaySocket();
  const ads = new URLSearchParams(location.search).get('ads') === '1';
  // &video=1: o vídeo animado da tela toca por baixo (ex.: "Começaremos em instantes.mp4") → aqui só os
  // cards dos patrocinadores passando em loop, embaixo da caixa do título
  if (new URLSearchParams(location.search).get('video') === '1') {
    return (
      <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}>
        <SponsorCarousel width={540} label={false} style={{ position: 'absolute', left: 700, bottom: 14, transform: 'translateX(-50%)' }} />
      </div>
    );
  }
  const [, tick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(i);
  }, []);

  const T = (s: Side) => state.teams[s];
  const title = kind === 'intervalo' ? 'INTERVALO' : 'COMEÇAREMOS EM INSTANTES';
  const goals = (s: Side) => (state.goalsLog ?? []).filter((g) => g.team === s)
    .map((g) => `${g.player ? g.player.toUpperCase() : g.number ? `CAMISA ${g.number}` : 'GOL'}${g.minute ? ` ${g.minute}` : ''}`);
  const sponsors = (state.sponsorRotation?.slots ?? []).filter((s) => s.enabled).slice(0, 14);
  const m = state.match;
  const when = m?.date ? new Date(m.date) : null;
  const info = [state.competition, m?.round, m?.field, when ? when.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '']
    .filter(Boolean).join(' · ');

  const crest = (s: Side, size: number) =>
    T(s).logoUrl ? <img src={T(s).logoUrl} style={{ width: size, height: size, objectFit: 'contain', filter: 'drop-shadow(0 6px 16px rgba(0,0,0,.6))' }} /> : <span style={{ width: size }} />;

  /* com propaganda por baixo: faixa compacta em cima */
  if (ads) {
    return (
      <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}>
        <div style={{
          position: 'absolute', top: 36, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 22,
          padding: '10px 34px', background: 'linear-gradient(180deg, rgba(14,22,16,.94), rgba(4,8,6,.94))', border: `3px solid ${GREEN}`,
          borderRadius: 14, boxShadow: `0 0 24px ${GREEN}55`, whiteSpace: 'nowrap',
        }}>
          <span style={{ fontFamily: "'Anton', sans-serif", fontSize: 30, letterSpacing: 3, color: '#04140a', background: GREEN, padding: '2px 16px', borderRadius: 6 }}>{title}</span>
          {crest('home', 56)}
          <span style={{ fontFamily: "'Anton', sans-serif", fontSize: 44, color: '#fff' }}>
            {(T('home').shortName || T('home').name).toUpperCase()}
            {kind === 'intervalo' ? <span style={{ margin: '0 16px' }}>{state.score.home} <span style={{ color: GREEN }}>×</span> {state.score.away}</span> : <span style={{ margin: '0 16px', color: GREEN }}>×</span>}
            {(T('away').shortName || T('away').name).toUpperCase()}
          </span>
          {crest('away', 56)}
        </div>
      </div>
    );
  }

  /* sem propaganda: tela inteira */
  return (
    <div style={{
      position: 'fixed', inset: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 34,
      background: 'radial-gradient(ellipse at 50% 40%, #12301a 0%, #07110b 55%, #030604 100%)',
    }}>
      <style>{`@keyframes bk-glow { 0%,100% { opacity: .35 } 50% { opacity: .8 } } @keyframes bk-dots { 0% { content: '' } 33% { content: '.' } 66% { content: '..' } 100% { content: '...' } }`}</style>
      <div style={{ position: 'absolute', inset: 0, background: `repeating-linear-gradient(-55deg, transparent 0 80px, ${GREEN}0a 80px 84px)` }} />
      <div style={{ position: 'absolute', top: -200, left: '50%', width: 1400, height: 500, marginLeft: -700, background: `radial-gradient(ellipse, ${GREEN}33, transparent 70%)`, animation: 'bk-glow 4s ease-in-out infinite' }} />
      <div style={{ fontFamily: "'Anton', sans-serif", fontSize: kind === 'intervalo' ? 150 : 104, letterSpacing: 8, color: '#fff', textShadow: `0 0 40px ${GREEN}88`, zIndex: 1 }}>{title}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 60, zIndex: 1 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, width: 380 }}>
          {crest('home', 200)}
          <span style={{ fontFamily: "'Anton', sans-serif", fontSize: 54, color: '#fff', textAlign: 'center' }}>{T('home').name.toUpperCase()}</span>
        </div>
        <div style={{ fontFamily: "'Anton', sans-serif", fontSize: kind === 'intervalo' ? 170 : 110, color: '#fff' }}>
          {kind === 'intervalo' ? <>{state.score.home}<span style={{ color: GREEN, margin: '0 24px' }}>×</span>{state.score.away}</> : <span style={{ color: GREEN }}>×</span>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, width: 380 }}>
          {crest('away', 200)}
          <span style={{ fontFamily: "'Anton', sans-serif", fontSize: 54, color: '#fff', textAlign: 'center' }}>{T('away').name.toUpperCase()}</span>
        </div>
      </div>
      {kind === 'intervalo' && (goals('home').length > 0 || goals('away').length > 0) && (
        <div style={{ display: 'flex', gap: 300, zIndex: 1 }}>
          {(['home', 'away'] as Side[]).map((s) => (
            <div key={s} style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: s === 'home' ? 'flex-end' : 'flex-start', minWidth: 300 }}>
              {goals(s).map((g, i) => <span key={i} style={{ fontFamily: "'Roboto Condensed', sans-serif", fontWeight: 800, fontSize: 32, color: '#fff' }}>⚽ {g}</span>)}
            </div>
          ))}
        </div>
      )}
      {kind === 'inicio' && info && <div style={{ fontFamily: "'Roboto Condensed', sans-serif", fontWeight: 800, fontSize: 34, letterSpacing: 4, color: `${GREEN}dd`, zIndex: 1 }}>{info.toUpperCase()}</div>}
      {sponsors.length > 0 && (
        <div style={{ position: 'absolute', bottom: 40, left: 0, right: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
          <span style={{ fontFamily: "'Roboto Condensed', sans-serif", fontWeight: 800, fontSize: 20, letterSpacing: 8, color: '#ffffff88' }}>OFERECIMENTO</span>
          <div style={{ display: 'flex', gap: 34, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', maxWidth: 1700 }}>
            {sponsors.map((s) => <img key={s.url} src={s.url} style={{ height: 64, maxWidth: 170, objectFit: 'contain', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.6))' }} />)}
          </div>
        </div>
      )}
    </div>
  );
}
