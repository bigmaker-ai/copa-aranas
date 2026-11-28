import { useEffect, useState } from 'react';
import { AbsoluteFill, continueRender, delayRender, interpolate, random, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { asset } from './broadcast.js';
import { Silver } from './ChampionStinger.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';
import type { AwardKind } from '@aranas/shared';

/*
 * PRÊMIOS DA COPA (melhor jogador, goleiro, artilheiro, técnico, revelação) — tela cheia por cima do jogo:
 *   clarão dourado → raios girando atrás do premiado → a foto recortada dele sobe da base →
 *   medalha + título do prêmio prateado à direita → nome grande, escudo e time → número/detalhe
 *   ("12 GOLS") → papel picado dourado → sai.
 */
export const AWARD_HOLD = 330; // 11 s na tela
const OUT = 22;
export const AWARD_DURATION = AWARD_HOLD + OUT;

export interface AwardStingerProps {
  kind?: AwardKind;
  person?: string;
  /** foto recortada (a de corpo, /players/... ou /coaches/...) */
  photo?: string;
  number?: number;
  teamName?: string;
  teamLogo?: string;
  teamColor?: string;
  /** linha extra opcional: "12 GOLS", "7 JOGOS SEM SOFRER GOL"… */
  detail?: string;
  competition?: string;
  season?: string;
}

export const AWARD_TITLE: Record<AwardKind, [string, string]> = {
  mvp: ['MELHOR', 'JOGADOR'],
  goleiro: ['MELHOR', 'GOLEIRO'],
  artilheiro: ['', 'ARTILHEIRO'],
  tecnico: ['MELHOR', 'TÉCNICO'],
  revelacao: ['JOGADOR', 'REVELAÇÃO'],
};

const PALETTE: Record<string, string> = { 'ARANÃS': '#16a548', 'ARANAS': '#16a548', 'SANTA CRUZ': '#e0222b' };
const GOLD = '#f6c945';
const GOLD_DARK = '#9a6a12';

/** medalha dourada com o símbolo do prêmio */
const Medal: React.FC<{ kind: AwardKind; size: number }> = ({ kind, size }) => {
  const star = 'M50 18 L58.8 39.5 L82 41 L64 56 L70 79 L50 66.5 L30 79 L36 56 L18 41 L41.2 39.5 Z';
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" style={{ display: 'block', filter: `drop-shadow(0 0 18px ${GOLD}aa) drop-shadow(0 8px 10px rgba(0,0,0,.6))` }}>
      <defs>
        <linearGradient id="md-g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff3b8" /><stop offset="0.45" stopColor={GOLD} /><stop offset="1" stopColor={GOLD_DARK} />
        </linearGradient>
      </defs>
      <circle cx="50" cy="50" r="47" fill="url(#md-g)" />
      <circle cx="50" cy="50" r="38" fill="none" stroke="#7a520c" strokeWidth="2.5" opacity="0.7" />
      {kind === 'artilheiro' ? (
        <g>
          <circle cx="50" cy="50" r="24" fill="#fff" stroke="#3a2a06" strokeWidth="2.5" />
          <polygon points="50,38 61,46 57,59 43,59 39,46" fill="#3a2a06" />
        </g>
      ) : kind === 'goleiro' ? (
        // luva
        <path d="M36 74 L36 50 Q36 44 41 44 L41 30 Q41 26 45 26 Q49 26 49 30 L49 42 L49 26 Q49 22 53 22 Q57 22 57 26 L57 42 L57 29 Q57 25 61 25 Q65 25 65 29 L65 50 L69 44 Q72 40 75 43 Q77 46 75 50 L66 66 Q62 74 56 74 Z" fill="#3a2a06" />
      ) : kind === 'tecnico' ? (
        // prancheta
        <g fill="#3a2a06">
          <rect x="31" y="26" width="38" height="50" rx="5" />
          <rect x="42" y="21" width="16" height="9" rx="3" />
          <path d="M38 40 L46 48 M46 40 L38 48" stroke={GOLD} strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="57" cy="61" r="5" fill="none" stroke={GOLD} strokeWidth="3.2" />
          <path d="M44 61 Q50 50 56 46" fill="none" stroke={GOLD} strokeWidth="2.6" strokeDasharray="3 3" />
        </g>
      ) : (
        <path d={star} fill="#3a2a06" transform={kind === 'revelacao' ? 'rotate(-8 50 50)' : undefined} />
      )}
    </svg>
  );
};

export const AwardStinger: React.FC<AwardStingerProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const sp = (d: number, dur = 20, cfg: { damping: number; mass?: number } = { damping: 13, mass: 0.9 }) =>
    spring({ frame: frame - d, fps, durationInFrames: dur, config: cfg });
  const seg = (a: number, b: number, x: number, y: number) =>
    interpolate(frame, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const kind: AwardKind = p.kind ?? 'mvp';
  const [t1, t2] = AWARD_TITLE[kind];
  const team = (p.teamName ?? '').toUpperCase();
  const color = PALETTE[team.replace(/^E\.?\s*C\.?\s+/, '')] ?? p.teamColor ?? copa.green;
  const person = (p.person || '').toUpperCase();
  const photo = asset(p.photo);
  // foto recortada (fundo transparente) → de corpo; foto com fundo (técnicos, alguns jogadores) → medalhão redondo
  const [cutout, setCutout] = useState(true);
  useEffect(() => {
    if (!photo) return;
    const h = delayRender('foto do premiado');
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const x = c.getContext('2d')!;
        x.drawImage(img, 0, 0);
        const a = (px: number, py: number) => x.getImageData(px, py, 1, 1).data[3];
        setCutout(a(2, 2) < 60 && a(c.width - 3, 2) < 60);
      } catch { setCutout(true); }
      continueRender(h);
    };
    img.onerror = () => { setCutout(true); continueRender(h); };
    img.src = photo;
  }, [photo]);
  const crest = asset(p.teamLogo);
  const competition = (p.competition || 'COPA ARANÃS').toUpperCase().replace(/\s*\d{4}\s*$/, '');
  const season = p.season || '2026';

  /* tempos */
  const flash = seg(0, 4, 0, 1) * (1 - seg(4, 24, 0, 1));
  const dim = seg(0, 14, 0, 1);
  const rays = seg(4, 30, 0, 1);
  const photoIn = sp(10, 30, { damping: 14, mass: 1.1 });
  const medal = sp(26, 20, { damping: 9, mass: 0.8 });
  const title1 = sp(34, 16);
  const title2 = sp(40, 18, { damping: 10, mass: 0.8 });
  const sub = sp(54, 16);
  const nameIn = sp(70, 18, { damping: 12, mass: 0.8 });
  const teamIn = sp(84, 16);
  const detailIn = sp(98, 16, { damping: 9, mass: 0.7 });
  const exit = seg(AWARD_HOLD, AWARD_HOLD + OUT - 1, 0, 1);
  const exitE = exit * exit;
  const sweep = ((frame - 50) % 120) / 120;

  /* papel picado dourado (chuva) + faíscas subindo atrás da foto */
  const colors = [GOLD, '#ffffff', color, GOLD, '#fff3b8'];
  const rain = Array.from({ length: 110 }, (_, i) => {
    const start = 16 + random(`ar${i}`) * 240;
    const t = Math.max(0, frame - start) / fps;
    const x = random(`ax${i}`) * 1920 + Math.sin(t * (1.1 + random(`aw${i}`)) + i) * 50;
    const y = -40 + t * (150 + random(`av${i}`) * 190);
    return { x, y, i, show: frame >= start && y < 1120, c: colors[i % colors.length] };
  });
  const sparks = Array.from({ length: 36 }, (_, i) => {
    const life = 70 + random(`kl${i}`) * 60;
    const born = 14 + ((i * 9) % 300);
    const t = (frame - born) / life;
    return {
      x: 420 + random(`kx${i}`) * 420 + Math.sin(frame / 14 + i) * 14,
      y: 1000 - t * (520 + random(`ky${i}`) * 300),
      s: 4 + random(`ks${i}`) * 6,
      o: t > 0 && t < 1 ? Math.sin(t * Math.PI) : 0,
    };
  });

  const nameSize = person.length > 16 ? 96 : person.length > 11 ? 116 : 136;

  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden', opacity: 1 - exitE, transform: `scale(${1 + exitE * 0.05})` }}>
      {/* escurece o jogo (mais forte à direita, onde fica o texto) */}
      <AbsoluteFill style={{
        background: 'linear-gradient(90deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.55) 40%, rgba(0,0,0,0.82) 100%)', opacity: dim,
      }} />
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 28% 62%, ${GOLD}44 0%, ${color}33 28%, transparent 58%)`, opacity: dim }} />

      {/* BLOCO (foto + texto) centralizado na tela: foto 155→915, texto 955→1765 (155 px de cada lado) */}
      <AbsoluteFill style={{ transform: 'translateX(-95px)' }}>
      {/* raios dourados atrás do premiado */}
      <div style={{
        position: 'absolute', left: 630 - 1200, top: 560 - 1200, width: 2400, height: 2400, borderRadius: '50%',
        background: `repeating-conic-gradient(from ${frame * -0.3}deg, ${GOLD}00 0deg, ${GOLD}50 4deg, ${GOLD}00 9deg, ${color}00 13deg, ${color}40 17deg, ${color}00 22deg)`,
        WebkitMaskImage: 'radial-gradient(circle, #000 0%, rgba(0,0,0,0.6) 22%, transparent 48%)',
        maskImage: 'radial-gradient(circle, #000 0%, rgba(0,0,0,0.6) 22%, transparent 48%)',
        opacity: rays * 0.85, transform: `scale(${0.6 + 0.4 * rays})`,
      }} />
      {/* pedestal de luz */}
      <div style={{
        position: 'absolute', left: 630 - 380, top: 930, width: 760, height: 160, borderRadius: '50%',
        background: `radial-gradient(ellipse, ${GOLD}aa 0%, ${GOLD}33 40%, transparent 70%)`, opacity: rays,
      }} />
      {sparks.map((s, i) => (
        <div key={`k${i}`} style={{
          position: 'absolute', left: s.x, top: s.y, width: s.s, height: s.s, borderRadius: '50%',
          background: '#fff6c8', boxShadow: `0 0 10px ${GOLD}`, opacity: s.o * rays,
        }} />
      ))}

      {/* FOTO do premiado (recortada), subindo da base */}
      <div style={{
        position: 'absolute', left: 630 - 380, bottom: 0, width: 760, height: 920,
        transform: `translateY(${(1 - photoIn) * 420}px) scale(${0.85 + 0.15 * photoIn})`, transformOrigin: '50% 100%',
        opacity: Math.min(1, photoIn * 2),
      }}>
        {photo && !cutout ? (
          // medalhão: foto com fundo dentro do círculo com aro dourado
          <div style={{
            position: 'absolute', left: 380 - 270, top: 150, width: 540, height: 540, borderRadius: '50%', padding: 12,
            background: `conic-gradient(from ${frame * 1.5}deg, #fff3b8, ${GOLD}, ${GOLD_DARK}, ${GOLD}, #fff3b8)`,
            boxShadow: `0 0 50px ${GOLD}99, 0 24px 40px rgba(0,0,0,.7)`, boxSizing: 'border-box',
          }}>
            <div style={{ width: '100%', height: '100%', borderRadius: '50%', overflow: 'hidden', border: `6px solid ${color}`, boxSizing: 'border-box', background: '#0a0f0c' }}>
              <img src={photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 20%' }} />
            </div>
          </div>
        ) : photo ? (
          <>
            <img src={photo} alt="" style={{
              position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', objectPosition: '50% 100%',
              filter: `drop-shadow(0 0 24px ${GOLD}88) drop-shadow(0 0 4px rgba(255,255,255,.6))`,
              WebkitMaskImage: 'linear-gradient(180deg, #000 78%, transparent 100%)', maskImage: 'linear-gradient(180deg, #000 78%, transparent 100%)',
            }} />
            {/* reflexo passando */}
            <div style={{
              position: 'absolute', inset: 0,
              WebkitMaskImage: `url(${photo})`, maskImage: `url(${photo})`, WebkitMaskSize: 'contain', maskSize: 'contain',
              WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat', WebkitMaskPosition: '50% 100%', maskPosition: '50% 100%',
              background: `linear-gradient(110deg, transparent ${sweep * 170 - 45}%, rgba(255,255,255,0.35) ${sweep * 170 - 30}%, transparent ${sweep * 170 - 15}%)`,
            }} />
          </>
        ) : (
          // sem foto: camisa com o número
          <div style={{ position: 'absolute', left: 130, right: 130, bottom: 40, top: 220, borderRadius: '120px 120px 30px 30px', background: `linear-gradient(180deg, ${color}, #0a0f0c)`, display: 'grid', placeItems: 'center', boxShadow: `0 0 40px ${GOLD}66` }}>
            <span style={{ fontFamily: FONT_DISPLAY, fontSize: 300, color: '#fff', opacity: 0.9 }}>{p.number ?? (person.slice(0, 1) || '?')}</span>
          </div>
        )}
      </div>

      {/* coluna do texto */}
      <div style={{ position: 'absolute', left: 1050, right: 60, top: 70, bottom: 70, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ transform: `scale(${medal}) rotate(${(1 - medal) * -120}deg)`, opacity: Math.min(1, medal * 2), marginBottom: -6 }}>
          <Medal kind={kind} size={150} />
        </div>
        {t1 && (
          <div style={{ opacity: title1, transform: `translateY(${(1 - title1) * -40}px)`, marginBottom: -44 }}>
            <Silver size={110} glow={GOLD} spacing={6}>{t1}</Silver>
          </div>
        )}
        <div style={{ opacity: Math.min(1, title2 * 2), transform: `scale(${0.5 + 0.5 * title2})`, marginBottom: -20 }}>
          <Silver size={t2.length > 9 ? 158 : 190} glow={GOLD} spacing={2}>{t2}</Silver>
        </div>
        <div style={{
          opacity: sub, transform: `translateY(${(1 - sub) * 20}px)`,
          fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 40, letterSpacing: 10, color: GOLD, textShadow: `0 0 16px ${GOLD}88, 0 3px 6px rgba(0,0,0,.8)`,
          whiteSpace: 'nowrap', marginBottom: 26,
        }}>{`DA ${competition} ${season}`}</div>

        {/* nome */}
        <div style={{
          opacity: Math.min(1, nameIn * 2), transform: `translateX(${(1 - nameIn) * 80}px)`,
          fontFamily: FONT_DISPLAY, fontSize: nameSize, lineHeight: 1.05, color: '#fff', whiteSpace: 'nowrap', maxWidth: 800, overflow: 'hidden', textOverflow: 'ellipsis',
          textShadow: `0 0 22px ${color}aa, 0 6px 14px rgba(0,0,0,.85)`, borderBottom: `8px solid ${color}`, paddingBottom: 6,
        }}>{person || '—'}</div>

        {/* time */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginTop: 18, opacity: teamIn, transform: `translateY(${(1 - teamIn) * 24}px)` }}>
          {crest && <img src={crest} alt="" style={{ height: 92, width: 92, objectFit: 'contain', filter: 'drop-shadow(0 6px 10px rgba(0,0,0,.7))' }} />}
          <span style={{ fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 54, letterSpacing: 4, color: '#fff', textShadow: '0 3px 8px rgba(0,0,0,.8)', whiteSpace: 'nowrap' }}>
            {team}{kind !== 'tecnico' && p.number != null ? <span style={{ color: copa.inkDim }}>{`  ·  Nº ${p.number}`}</span> : null}
          </span>
        </div>

        {/* detalhe (ex.: 12 GOLS) */}
        {p.detail?.trim() && (
          <div style={{
            marginTop: 24, opacity: Math.min(1, detailIn * 2), transform: `scale(${0.6 + 0.4 * detailIn})`,
            background: `linear-gradient(180deg, #fff3b8, ${GOLD} 45%, ${GOLD_DARK})`, color: '#2a1d04',
            fontFamily: FONT_DISPLAY, fontSize: 62, letterSpacing: 3, padding: '4px 44px 2px', whiteSpace: 'nowrap',
            clipPath: 'polygon(22px 0, calc(100% - 22px) 0, 100% 50%, calc(100% - 22px) 100%, 22px 100%, 0 50%)',
            boxShadow: `0 0 30px ${GOLD}`,
          }}>{p.detail.trim().toUpperCase()}</div>
        )}
      </div>
      </AbsoluteFill>

      {/* papel picado */}
      {rain.map((c) => c.show && (
        <div key={`c${c.i}`} style={{
          position: 'absolute', left: c.x, top: c.y, width: 11 + (c.i % 3) * 5, height: 18 + (c.i % 4) * 4,
          background: c.c, borderRadius: c.i % 5 === 0 ? '50%' : 2,
          transform: `rotate(${frame * (4 + (c.i % 7)) + c.i * 40}deg) rotateX(${frame * (8 + (c.i % 5))}deg)`,
        }} />
      ))}

      <AbsoluteFill style={{ background: `radial-gradient(circle at 33% 60%, #ffffff 0%, ${GOLD} 40%, transparent 85%)`, opacity: flash }} />
    </AbsoluteFill>
  );
};
