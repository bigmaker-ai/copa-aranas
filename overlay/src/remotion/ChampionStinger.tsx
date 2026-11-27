import { useEffect, useState } from 'react';
import { AbsoluteFill, continueRender, delayRender, interpolate, random, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { asset, trimLogo } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

/*
 * CAMPEÃO — tela cheia por cima do jogo (o jogo continua aparecendo atrás):
 *   clarão na cor do time → fumaça abrindo → raios de luz girando →
 *   escudo do campeão entra pela esquerda, troféu da Copa sobe à direita →
 *   "CAMPEÃO" prateado letra por letra em cima, faixa com o nome do time,
 *   "COPA ARANÃS 2026" embaixo → chuva de papel picado → sai.
 */
/** quadro em que a estrela nova (a do título) aparece com o pop — o som toca junto */
export const CHAMPION_STAR_FRAME = 120;
export const CHAMPION_HOLD = 390; // 13 s na tela
const OUT = 24;
export const CHAMPION_DURATION = CHAMPION_HOLD + OUT;

export interface ChampionStingerProps {
  teamName?: string;
  teamLogo?: string;
  teamColor?: string;
  /** título de baixo (padrão: COPA ARANÃS) */
  competition?: string;
  season?: string;
  trophy?: string;
}

/** cores de cada time (o estado do jogo às vezes vem com a cor padrão) */
const PALETTE: Record<string, [string, string]> = {
  'ARANÃS': ['#16a548', '#ffffff'],
  'ARANAS': ['#16a548', '#ffffff'],
  'SANTA CRUZ': ['#e0222b', '#111111'],
};
const norm = (s: string) => s.toUpperCase().replace(/^E\.?\s*C\.?\s+/, '').trim();

const GOLD = '#f6c945';

/** texto prateado com volume (camada de trás = extrusão, da frente = metal) */
export const Silver: React.FC<{ children: string; size: number; glow: string; spacing?: number }> = ({ children, size, glow, spacing = 0 }) => {
  const depth = Math.max(4, Math.round(size / 26));
  const ext = Array.from({ length: depth }, (_, i) => `0 ${i + 1}px 0 ${i < depth - 2 ? '#6d767e' : '#3b4248'}`).join(', ');
  const base: React.CSSProperties = {
    fontFamily: FONT_DISPLAY, fontSize: size, lineHeight: 1.32, letterSpacing: spacing, whiteSpace: 'nowrap', display: 'block',
  };
  return (
    <span style={{ position: 'relative', display: 'inline-block' }}>
      <span style={{ ...base, color: '#8d969e', WebkitTextStroke: `${Math.round(size / 40)}px #59626a`,
        textShadow: `${ext}, 0 ${depth + 6}px 18px rgba(0,0,0,0.75), 0 0 40px ${glow}aa` }}>{children}</span>
      <span style={{
        ...base, position: 'absolute', left: 0, top: 0, color: 'transparent',
        background: 'linear-gradient(180deg, #ffffff 0%, #f3f5f7 34%, #b9c1c8 50%, #ffffff 62%, #d5dbe0 82%, #9aa3ab 100%)',
        WebkitBackgroundClip: 'text', backgroundClip: 'text',
      }}>{children}</span>
    </span>
  );
};

/** escudo sem a margem transparente + proporção real (pra alinhar pelo desenho, não pela caixa) */
function useTrimmed(url?: string): { src?: string; ratio: number } {
  const [v, setV] = useState<{ src?: string; ratio: number }>({ src: undefined, ratio: 0.85 });
  useEffect(() => {
    if (!url) return;
    const h = delayRender('escudo recortado');
    trimLogo(url).then((src) => {
      const img = new Image();
      img.onload = () => { setV({ src, ratio: img.naturalWidth / Math.max(1, img.naturalHeight) }); continueRender(h); };
      img.onerror = () => { setV({ src: url, ratio: 0.85 }); continueRender(h); };
      img.src = src;
    });
  }, [url]);
  return v;
}

/* LAYOUT (tudo centralizado em x = 960):
 *   CAMPEÃO (título) → 2026 → estrela → [ESCUDO  TROFÉU] apoiados na mesma linha de base → faixa com o nome */
const BASE = 924; // linha de base onde escudo e troféu "pisam"
const CREST_H = 500;
const TROPHY_H = 570;
const TROPHY_RATIO = 390 / 1300; // trofeu.png já recortado
const GAP = -50;
const TITLE_TOP = 86;
const YEAR_TOP = 298;
const RIBBON_TOP = 904;
/** inclinação final (graus): escudo virado pra esquerda, troféu pra direita */
const TILT = 7;

export const ChampionStinger: React.FC<ChampionStingerProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const sp = (d: number, dur = 20, cfg: { damping: number; mass?: number } = { damping: 13, mass: 0.9 }) =>
    spring({ frame: frame - d, fps, durationInFrames: dur, config: cfg });
  const seg = (a: number, b: number, x: number, y: number) =>
    interpolate(frame, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const name = (p.teamName || 'CAMPEÃO').toUpperCase();
  const pal = PALETTE[norm(name)];
  const color = pal?.[0] ?? p.teamColor ?? copa.green;
  const second = pal?.[1] ?? '#ffffff';
  const trimmed = useTrimmed(asset(p.teamLogo));
  const crest = trimmed.src;
  const crestW = Math.round(CREST_H * trimmed.ratio);
  const trophyW = Math.round(TROPHY_H * TROPHY_RATIO);
  const groupW = crestW + GAP + trophyW;
  const crestL = Math.round(960 - groupW / 2);
  const trophyL = crestL + crestW + GAP;
  const heroCY = BASE - CREST_H / 2; // centro do conjunto (luz e raios)
  const trophy = p.trophy ? asset(p.trophy) : staticFile('competition/trofeu.png');
  const season = p.season || '2026';

  /* tempos */
  const flash = seg(0, 4, 0, 1) * (1 - seg(4, 26, 0, 1));
  const dim = seg(0, 14, 0, 1);
  const rays = seg(6, 30, 0, 1);
  const crestIn = sp(14, 26, { damping: 10, mass: 1.1 });
  const trophyIn = sp(24, 30, { damping: 12, mass: 1.2 });
  const ribbon = sp(70, 18, { damping: 14, mass: 0.8 });
  const exit = seg(CHAMPION_HOLD, CHAMPION_HOLD + OUT - 1, 0, 1);
  const exitE = exit * exit;
  const bob = Math.sin(frame / 18);

  /* ESTRELA NOVA (a deste título): Aranãs = dourada, recortada do próprio escudo, acima das outras 8;
     outro time = a mesma estrela em prata, acima do escudo. Surge depois que tudo entrou: grande → pop. */
  const isAranas = norm(name).startsWith('ARAN');
  const starSrc = staticFile(isAranas ? 'competition/estrela-ouro.png' : 'competition/estrela-prata.png');
  const starTone = isAranas ? GOLD : '#e8eef4';
  const SF = CHAMPION_STAR_FRAME;
  const starS = sp(SF, 16, { damping: 6, mass: 0.45 });
  const starScale = frame < SF ? 0 : 3 - 2 * starS; // grande e diminui rápido (passa um pouco e volta)
  const starOp = seg(SF, SF + 3, 0, 1);
  const starRing = seg(SF + 4, SF + 26, 0, 1);
  const starFlash = seg(SF + 3, SF + 6, 0, 1) * (1 - seg(SF + 6, SF + 20, 0, 1));
  const twinkle = frame > SF + 20 ? Math.max(0, Math.sin(((frame - SF - 20) / 70) * Math.PI * 2)) ** 6 : 0;
  const STAR = isAranas ? 80 : 88;
  const starY = isAranas ? -40 : -50; // centro, acima do topo do escudo recortado (Aranãs: acima das 8 estrelas)

  /* fumaça: nuvens que abrem a partir do centro e vão sumindo devagar */
  const smoke = Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2 + random(`sa${i}`) * 0.6;
    const dist = 260 + random(`sd${i}`) * 520;
    const t = seg(8 + i * 0.6, 120 + i * 4, 0, 1);
    const e = 1 - (1 - t) ** 3;
    const size = 360 + random(`ss${i}`) * 420;
    return {
      x: 960 + Math.cos(a) * dist * e - size / 2,
      y: heroCY + Math.sin(a) * dist * 0.62 * e - size / 2 - e * 60,
      size: size * (0.5 + 0.7 * e),
      o: seg(8, 18, 0, 1) * (1 - seg(40, 170 + i * 5, 0, 1)) * (0.3 + random(`so${i}`) * 0.25),
    };
  });

  /* papel picado: uma explosão do centro + chuva do alto o tempo todo */
  const confettiColors = [color, second, GOLD, '#ffffff', color, GOLD];
  const burst = Array.from({ length: 90 }, (_, i) => {
    const t0 = 18;
    const t = Math.max(0, frame - t0) / fps;
    const a = -Math.PI / 2 + (random(`ba${i}`) - 0.5) * Math.PI * 1.5;
    const v = 900 + random(`bv${i}`) * 1300;
    const drag = 1 - Math.exp(-t * 2.2);
    const x = 960 + Math.cos(a) * v * drag / 2.2 + Math.sin(t * 3 + i) * 30;
    const y = heroCY + Math.sin(a) * v * drag / 2.2 + 260 * t * t * 0.5 + t * 120;
    return { x, y, i, show: frame >= t0, c: confettiColors[i % confettiColors.length] };
  });
  const rain = Array.from({ length: 130 }, (_, i) => {
    const start = 30 + random(`rs${i}`) * 260;
    const t = Math.max(0, frame - start) / fps;
    const speed = 170 + random(`rv${i}`) * 200;
    const x = random(`rx${i}`) * 1920 + Math.sin(t * (1.2 + random(`rw${i}`)) + i) * 60;
    const y = -40 + t * speed;
    return { x, y, i: i + 100, show: frame >= start && y < 1120, c: confettiColors[(i * 7) % confettiColors.length] };
  });

  const letters = 'CAMPEÃO'.split('');
  const sweep = ((frame - 60) % 110) / 110;

  return (
    <AbsoluteFill style={{
      pointerEvents: 'none', overflow: 'hidden',
      opacity: 1 - exitE, transform: `scale(${1 + exitE * 0.06})`,
    }}>
      {/* escurece o jogo atrás (bordas mais escuras, centro aberto) */}
      <AbsoluteFill style={{
        background: `radial-gradient(ellipse at 50% 52%, rgba(0,0,0,0.25) 0%, rgba(0,0,0,0.55) 55%, rgba(0,0,0,0.82) 100%)`,
        opacity: dim,
      }} />
      {/* brilho da cor do time no centro */}
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% ${(heroCY / 1080) * 100}%, ${color}66 0%, ${color}22 35%, transparent 60%)`, opacity: dim }} />

      {/* raios de luz girando atrás do escudo e do troféu */}
      <div style={{
        position: 'absolute', left: 960 - 1300, top: heroCY - 1300, width: 2600, height: 2600, borderRadius: '50%',
        background: `repeating-conic-gradient(from ${frame * 0.35}deg, ${color}00 0deg, ${color}55 5deg, ${color}00 11deg, rgba(255,255,255,0) 15deg, rgba(255,255,255,0.10) 19deg, rgba(255,255,255,0) 24deg)`,
        WebkitMaskImage: 'radial-gradient(circle, #000 0%, rgba(0,0,0,0.7) 25%, transparent 55%)',
        maskImage: 'radial-gradient(circle, #000 0%, rgba(0,0,0,0.7) 25%, transparent 55%)',
        opacity: rays * 0.9, transform: `scale(${0.6 + 0.4 * rays})`,
      }} />

      {/* fumaça */}
      {smoke.map((s, i) => (
        <div key={`s${i}`} style={{
          position: 'absolute', left: s.x, top: s.y, width: s.size, height: s.size, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(235,238,240,0.85) 0%, rgba(220,225,228,0.45) 30%, rgba(210,215,220,0) 68%)',
          opacity: s.o,
        }} />
      ))}

      {/* CAMADAS (de baixo pra cima): CAMPEÃO → chão/troféu/escudo → papel picado → 2026 e nome do time (nada cobre) */}
      {/* CAMPEÃO — letra por letra */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: TITLE_TOP, display: 'flex', justifyContent: 'center', alignItems: 'flex-end', gap: 4 }}>
        {letters.map((ch, i) => {
          const s = sp(36 + i * 3, 16, { damping: 9, mass: 0.75 });
          return (
            <span key={i} style={{
              display: 'inline-block', opacity: Math.min(1, s * 2),
              transform: `translateY(${(1 - s) * -160}px) scale(${0.3 + 0.7 * s}) rotate(${(1 - s) * (i % 2 ? 14 : -14)}deg)`,
            }}><Silver size={200} glow={color}>{ch}</Silver></span>
          );
        })}
      </div>
      {/* chão de luz onde escudo e troféu se apoiam */}
      <div style={{
        position: 'absolute', left: 960 - (groupW + 260) / 2, top: BASE - 40, width: groupW + 260, height: 80, borderRadius: '50%',
        background: `radial-gradient(ellipse, rgba(255,255,255,0.55) 0%, ${color}66 30%, transparent 70%)`, opacity: Math.min(crestIn, trophyIn),
      }} />

      {/* TROFÉU (sobe à direita do escudo, com brilho verde da bola) */}
      <div style={{
        position: 'absolute', left: trophyL, top: BASE - TROPHY_H, width: trophyW, height: TROPHY_H,
        transform: `translateY(${(1 - trophyIn) * 420}px) rotate(${TILT * trophyIn}deg) scale(${0.7 + 0.3 * trophyIn})`,
        transformOrigin: '50% 100%', opacity: Math.min(1, trophyIn * 2),
      }}>
        <div style={{
          position: 'absolute', left: -110, right: -110, top: -50, height: 260, borderRadius: '50%',
          background: `radial-gradient(circle, ${copa.greenGlow}77 0%, ${copa.greenGlow}22 40%, transparent 70%)`,
          opacity: 0.6 + 0.4 * Math.sin(frame / 9),
        }} />
        <img src={trophy} alt="" style={{
          width: '100%', height: '100%', objectFit: 'contain',
          filter: `drop-shadow(0 0 26px rgba(255,255,255,0.35)) drop-shadow(0 24px 30px rgba(0,0,0,0.8))`,
        }} />
        {/* reflexo passando no troféu */}
        <div style={{
          position: 'absolute', inset: 0,
          WebkitMaskImage: `url(${trophy})`, maskImage: `url(${trophy})`,
          WebkitMaskSize: 'contain', maskSize: 'contain', WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat',
          WebkitMaskPosition: 'center', maskPosition: 'center',
          background: `linear-gradient(105deg, transparent ${sweep * 160 - 40}%, rgba(255,255,255,0.75) ${sweep * 160 - 25}%, transparent ${sweep * 160 - 10}%)`,
        }} />
      </div>

      {/* ESCUDO do campeão (entra pela esquerda girando) */}
      <div style={{
        position: 'absolute', left: crestL, top: BASE - CREST_H, width: crestW, height: CREST_H, display: 'grid', placeItems: 'center', transformOrigin: '50% 100%',
        opacity: Math.min(1, crestIn * 2),
        transform: `translateX(${(1 - crestIn) * -700}px) rotate(${(1 - crestIn) * -40 - TILT * crestIn}deg) scale(${(0.6 + 0.4 * crestIn) * (1 + bob * 0.012 * crestIn)})`,
      }}>
        <div style={{ position: 'absolute', width: '125%', height: '110%', borderRadius: '50%', background: `radial-gradient(circle, ${color}aa 0%, ${color}33 50%, transparent 72%)` }} />
        {crest ? (
          <img src={crest} alt="" style={{
            width: '100%', height: '100%', objectFit: 'contain',
            filter: `drop-shadow(0 0 30px ${color}) drop-shadow(0 26px 30px rgba(0,0,0,0.85))`,
          }} />
        ) : (
          <span style={{ fontFamily: FONT_DISPLAY, fontSize: 220, color: '#fff' }}>{name.slice(0, 3)}</span>
        )}

        {/* ★ estrela do título (anda junto com o escudo) */}
        {frame >= SF && (
          <div style={{ position: 'absolute', left: crestW / 2 - STAR / 2, top: starY - STAR / 2, width: STAR, height: STAR }}>
            {/* onda de luz do pop */}
            <div style={{
              position: 'absolute', left: '50%', top: '50%', width: 260, height: 260, marginLeft: -130, marginTop: -130, borderRadius: '50%',
              border: `6px solid ${starTone}`, boxShadow: `0 0 24px ${starTone}`,
              transform: `scale(${0.2 + starRing * 1.3})`, opacity: (1 - starRing) * 0.9,
            }} />
            {/* raios curtos saindo */}
            {Array.from({ length: 10 }, (_, i) => (
              <div key={i} style={{
                position: 'absolute', left: '50%', top: '50%', width: 6, height: 46, marginLeft: -3, marginTop: -23, borderRadius: 3,
                background: `linear-gradient(180deg, #fff, ${starTone})`,
                transform: `rotate(${i * 36 + 18}deg) translateY(${-(50 + starRing * 70)}px) scaleY(${1 - starRing * 0.6})`,
                opacity: (1 - starRing) * starOp,
              }} />
            ))}
            {/* brilho atrás */}
            <div style={{
              position: 'absolute', inset: -40, borderRadius: '50%',
              background: `radial-gradient(circle, ${starTone}cc 0%, ${starTone}44 35%, transparent 68%)`,
              opacity: starOp * (0.55 + 0.45 * Math.sin(frame / 10)) + starFlash,
            }} />
            <img src={starSrc} alt="" style={{
              position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', opacity: starOp,
              transform: `scale(${starScale}) rotate(${(1 - starS) * -35}deg)`,
              filter: `drop-shadow(0 0 ${10 + starFlash * 30}px ${starTone}) drop-shadow(0 6px 8px rgba(0,0,0,.7)) brightness(${1 + starFlash * 0.8})`,
            }} />
            {/* cintilar de vez em quando */}
            <div style={{
              position: 'absolute', left: '50%', top: '50%', width: 150, height: 150, marginLeft: -75, marginTop: -75,
              background: 'radial-gradient(closest-side, #fff 0%, transparent 100%)',
              clipPath: 'polygon(50% 0, 54% 46%, 100% 50%, 54% 54%, 50% 100%, 46% 54%, 0 50%, 46% 46%)',
              transform: `scale(${0.3 + twinkle}) rotate(${frame * 0.8}deg)`, opacity: twinkle,
            }} />
          </div>
        )}
      </div>

      {/* papel picado */}
      {[...burst, ...rain].map((c) => c.show && (
        <div key={`c${c.i}`} style={{
          position: 'absolute', left: c.x, top: c.y, width: 12 + (c.i % 3) * 5, height: 20 + (c.i % 4) * 4,
          background: c.c, borderRadius: c.i % 5 === 0 ? '50%' : 2,
          transform: `rotate(${frame * (4 + (c.i % 7)) + c.i * 40}deg) rotateX(${frame * (8 + (c.i % 5)) }deg)`,
          boxShadow: c.c === GOLD ? `0 0 8px ${GOLD}` : undefined,
        }} />
      ))}

      {/* ano, centralizado embaixo do título */}
      <div style={{
        position: 'absolute', left: 0, right: 0, top: YEAR_TOP, display: 'flex', justifyContent: 'center', opacity: sp(64, 14), transform: `translateY(${(1 - sp(64, 14)) * -30}px) scale(${0.7 + 0.3 * sp(64, 14)})`,
      }}><Silver size={76} glow={color} spacing={6}>{season}</Silver></div>

      {/* faixa com o nome do campeão */}
      <div style={{
        position: 'absolute', left: '50%', top: RIBBON_TOP, transform: `translateX(-50%) scaleX(${ribbon})`, opacity: Math.min(1, ribbon * 2),
      }}>
        <div style={{
          background: `linear-gradient(180deg, ${color} 0%, ${color} 60%, rgba(0,0,0,0.35) 140%)`,
          padding: '6px 70px 4px', whiteSpace: 'nowrap',
          clipPath: 'polygon(30px 0, calc(100% - 30px) 0, 100% 50%, calc(100% - 30px) 100%, 30px 100%, 0 50%)',
          boxShadow: `0 0 40px ${color}`, border: `3px solid ${second}`,
          fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 54, letterSpacing: 6,
          color: '#fff', textShadow: '0 3px 6px rgba(0,0,0,0.6)',
        }}>{name}</div>
      </div>

      {/* clarão inicial */}
      <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 50%, #ffffff 0%, ${color} 40%, transparent 85%)`, opacity: flash }} />
    </AbsoluteFill>
  );
};
