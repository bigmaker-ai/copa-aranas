import { rosto } from '../broadcast.js';
import {
  AbsoluteFill,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { funcaoNaFormacao, type LineupSlot, type StaffMember } from '@aranas/shared';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from '../theme.js';
import { fieldMarkings, formationSlots, type SlotPos } from './fieldLayout.js';
import { LITE } from '../../env.js';

export const LINEUPBOARD_IN = 40;
export const LINEUPBOARD_OUT = 22;

export type LineupBoardProps = {
  teamName: string;
  teamCity: string;
  teamLogoUrl?: string;
  formation: string;
  coachName: string;
  coachPhoto?: string;
  /** comissão técnica completa (técnico é o 1º). Se ausente, usa coachName/coachPhoto */
  staff?: StaffMember[];
  starters: LineupSlot[];
  reserves: LineupSlot[];
  /** passo do slide: 1 = campo + cabeçalho + comissão técnica + reservas · 2+i revela titular i */
  step: number;
};

/** anima entrada por CSS (funciona com o Player pausado) */
const reveal = (shown: boolean, dy = 34): React.CSSProperties => ({
  opacity: shown ? 1 : 0,
  transform: shown ? 'translateY(0) scale(1)' : `translateY(${dy}px) scale(0.95)`,
  transition: 'opacity 420ms ease, transform 560ms cubic-bezier(0.16, 1, 0.3, 1)',
});

const asset = (url?: string) => {
  if (!url) return undefined;
  if (/^(https?:|blob:|data:)/.test(url)) return url;
  try {
    return staticFile(url.replace(/^\/+/, ''));
  } catch {
    return url;
  }
};

const HEADER_H = 150;
const COL_W = 318; // ~16.5% de 1920 — devolve largura pro campo
const CARD_W = 168; // +~13% (pedido do cliente: mais presença humana)
const CARD_H = 132;
const NAMEBAR_H = 46; // placa do nome ~+28% de altura
const NAMEBAR_EXT = 30; // barra do nome mais larga que a foto (cada lado) — largura mantida

/* ───────────────────────── campo tático ───────────────────────── */

const FieldGraphic: React.FC<{ shown: boolean }> = ({ shown }) => {
  const marks = fieldMarkings();
  const line = 'rgba(206,255,220,0.44)';
  return (
    <AbsoluteFill style={{ ...reveal(shown, 0), transformOrigin: 'center' }}>
      <svg
        width={1920}
        height={1080}
        viewBox="0 0 1920 1080"
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'visible',
          filter: LITE
            ? 'none'
            : 'drop-shadow(0 0 24px rgba(51,224,42,0.32)) drop-shadow(0 0 60px rgba(51,224,42,0.16))',
        }}
      >
        <defs>
          <linearGradient id="lf-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#04150b" />
            <stop offset="1" stopColor="#020a05" />
          </linearGradient>
        </defs>
        {/* superfície = 1º marking (contorno) */}
        <polygon points={marks[0].pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="url(#lf-fill)" />
        {marks.map((m, i) => {
          const d = m.pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
          return m.closed ? (
            <polygon key={i} points={d} fill="none" stroke={line} strokeWidth={i === 0 ? 2.6 : 2} />
          ) : (
            <polyline key={i} points={d} fill="none" stroke={line} strokeWidth={2} />
          );
        })}
      </svg>
    </AbsoluteFill>
  );
};

/* ───────────────────────── card de jogador ───────────────────────── */

const PlayerCard: React.FC<{ slot: SlotPos; player: LineupSlot; shown: boolean; funcao?: string }> = ({
  slot,
  player,
  shown,
  funcao,
}) => {
  const src = asset(player.photo);
  // IMPORTANTE: compõe a âncora -50%/-70% COM a animação (não sobrescrever o transform)
  const anchor = 'translate(-50%, -70%)';
  return (
    <div
      style={{
        position: 'absolute',
        left: slot.x,
        top: slot.y,
        zIndex: 20 + Math.round(slot.y),
        opacity: shown ? 1 : 0,
        transform: shown ? anchor : `${anchor} translateY(40px) scale(0.95)`,
        transition: 'opacity 420ms ease, transform 560ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      <div style={{ width: CARD_W, height: CARD_H, position: 'relative' }}>
        {/* foto recortada transparente — sem caixa/moldura, 100% opaca */}
        {src ? (
          <Img
            src={src}
            style={{
              position: 'absolute',
              left: '50%',
              bottom: NAMEBAR_H - 10,
              transform: 'translateX(-50%)',
              width: CARD_W - 2,
              maxHeight: CARD_H + 6,
              objectFit: 'contain',
              objectPosition: '50% 100%',
              filter: LITE
                ? 'brightness(1.05) contrast(1.03) drop-shadow(0 6px 8px rgba(0,0,0,0.5))'
                : 'brightness(1.05) contrast(1.03) drop-shadow(0 10px 12px rgba(0,0,0,0.5)) drop-shadow(0 0 9px rgba(51,224,42,0.22))',
            }}
          />
        ) : null}

        {/* placa do nome — mais alta, com moldura completa */}
        <div
          style={{
            position: 'absolute',
            left: -NAMEBAR_EXT,
            right: -NAMEBAR_EXT,
            bottom: 0,
            height: NAMEBAR_H,
            clipPath: 'polygon(12px 0, 100% 0, calc(100% - 12px) 100%, 0 100%)',
            background: 'linear-gradient(180deg, #12261a, #04100a)',
            border: `2px solid ${copa.green}`,
            display: 'grid',
            placeItems: 'center',
            boxShadow: '0 0 14px rgba(51,224,42,0.3)',
          }}
        >
          <span
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: 26,
              color: '#fff',
              letterSpacing: 0.5,
              whiteSpace: 'nowrap',
              padding: '0 12px',
              textShadow: '0 2px 4px rgba(0,0,0,0.6)',
            }}
          >
            {player.name}
          </span>
        </div>

        {/* FUNÇÃO no campo (pela formação e pela ordem da escalação) — etiqueta em cima da placa do nome */}
        {funcao ? (
          <div
            style={{
              position: 'absolute',
              left: '50%',
              bottom: NAMEBAR_H - 9,
              transform: 'translateX(-50%)',
              background: copa.green,
              color: '#041004',
              fontFamily: FONT_CONDENSED,
              fontWeight: 700,
              fontSize: 15,
              letterSpacing: 1.5,
              padding: '1px 9px',
              borderRadius: 6,
              whiteSpace: 'nowrap',
              boxShadow: '0 2px 8px rgba(0,0,0,0.6)',
              zIndex: 2,
            }}
          >
            {funcao}
          </div>
        ) : null}

        {/* número — sobreposto ao ombro sup. esquerdo: número + foto + nome = um conjunto */}
        <div
          style={{
            position: 'absolute',
            left: 4,
            top: 4,
            width: 54,
            height: 54,
            borderRadius: 11,
            background: '#060d09',
            border: `2px solid ${copa.green}`,
            boxShadow: '0 0 14px rgba(51,224,42,0.55)',
            display: 'grid',
            placeItems: 'center',
          }}
        >
          <span style={{ fontFamily: FONT_DISPLAY, fontSize: 31, color: '#fff' }}>{player.number}</span>
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── cabeçalho ───────────────────────── */

const Header: React.FC<{ props: LineupBoardProps; shown: boolean }> = ({ props, shown }) => {
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        height: HEADER_H,
        ...reveal(shown, -50),
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'linear-gradient(180deg, #0a0f0d 0%, #05100a 100%)',
          clipPath: 'polygon(0 0, 100% 0, 100% 72%, 80% 100%, 20% 100%, 0 72%)',
          borderBottom: `2px solid ${copa.green}`,
          boxShadow: '0 6px 26px rgba(0,0,0,0.5)',
        }}
      />
      <div style={{ position: 'absolute', left: 40, right: 40, top: 12, height: 1, background: 'rgba(51,224,42,0.35)' }} />

      {/* time — logo maior, colada no nome */}
      <div style={{ position: 'absolute', left: 40, top: 16, bottom: 18, display: 'flex', alignItems: 'center', gap: 10 }}>
        {props.teamLogoUrl ? (
          <Img
            src={asset(props.teamLogoUrl)!}
            style={{ height: 146, width: 146, objectFit: 'contain', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.5))' }}
          />
        ) : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span style={{ fontFamily: FONT_DISPLAY, fontSize: 62, color: '#fff', lineHeight: 1 }}>{props.teamName}</span>
          <span style={{ fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 26, letterSpacing: 2, color: copa.green }}>
            {props.teamCity}
          </span>
        </div>
      </div>

      {/* escalação + formação — mais pra dentro e um pouco mais baixo; diagonais depois */}
      <div
        style={{
          position: 'absolute',
          right: 258,
          top: 12,
          bottom: 20,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          justifyContent: 'center',
          gap: 0,
        }}
      >
        <span style={{ fontFamily: FONT_DISPLAY, fontSize: 32, color: '#fff', letterSpacing: 3 }}>ESCALAÇÃO</span>
        <span style={{ fontFamily: FONT_DISPLAY, fontSize: 62, color: copa.green, lineHeight: 1 }}>{props.formation}</span>
      </div>
      <div style={{ position: 'absolute', right: 56, top: 22, bottom: 42, width: 64 }}>
        <div style={{ position: 'absolute', inset: 0, borderRight: `5px solid ${copa.green}`, transform: 'skewX(-20deg)', boxShadow: `4px 0 12px rgba(51,224,42,0.4)` }} />
        <div style={{ position: 'absolute', top: 0, bottom: 0, right: 24, borderRight: `5px solid ${copa.green}`, transform: 'skewX(-20deg)', opacity: 0.55 }} />
      </div>
    </div>
  );
};

/* ───────────────────────── coluna esquerda ───────────────────────── */

/** miniatura de foto recortada — <img> puro (não quebra o render se a foto faltar) */
const Thumb: React.FC<{ src?: string; size: number; radius?: number }> = ({ src, size, radius = 9 }) => {
  const url = asset(rosto(src));
  return (
    <div
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: radius,
        overflow: 'hidden',
        background: 'linear-gradient(180deg, #16241b, #0a1310)',
        border: `1.5px solid rgba(51,224,42,0.55)`,
      }}
    >
      {url ? (
        <img
          src={url}
          alt=""
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).style.display = 'none';
          }}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            objectPosition: 'center',
            filter: 'brightness(1.12) contrast(1.05)',
          }}
        />
      ) : null}
    </div>
  );
};

const SideColumn: React.FC<{ props: LineupBoardProps; coachShown: boolean; reservesShown: boolean }> = ({
  props,
  coachShown,
  reservesShown,
}) => {
  const panel: React.CSSProperties = {
    background: 'linear-gradient(180deg, rgba(9,17,13,0.95), rgba(4,10,7,0.95))',
    border: `1.5px solid rgba(51,224,42,0.55)`,
    borderRadius: 16,
    boxShadow: '0 0 22px rgba(51,224,42,0.16), 0 14px 30px rgba(0,0,0,0.5)',
  };

  // comissão: usa props.staff; se não vier, monta a partir do técnico único
  const staff =
    props.staff && props.staff.length
      ? props.staff
      : props.coachName
        ? [{ name: props.coachName, role: 'TÉCNICO', photo: props.coachPhoto }]
        : [];
  const head = staff[0];
  const rest = staff.slice(1, 5);

  const RES_MAX = 8;
  const shownReserves = props.reserves.slice(0, RES_MAX);
  const moreReserves = props.reserves.length - shownReserves.length;

  const heading = (txt: string) => (
    <>
      <span style={{ fontFamily: FONT_DISPLAY, fontSize: 22, color: copa.green, letterSpacing: 3 }}>{txt}</span>
      <div style={{ height: 1, background: 'rgba(51,224,42,0.4)', margin: '6px 0 9px' }} />
    </>
  );

  return (
    <div
      style={{
        position: 'absolute',
        left: 34,
        top: HEADER_H + 26,
        width: COL_W,
        bottom: 34,
        display: 'flex',
        flexDirection: 'column',
        gap: 15,
        pointerEvents: 'none',
        zIndex: 60,
      }}
    >
      {/* comissão técnica */}
      <div
        style={{
          ...panel,
          ...reveal(coachShown, 20),
          flexShrink: 0,
          padding: '11px 13px 13px',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {heading(staff.length > 1 ? 'COMISSÃO TÉCNICA' : 'TÉCNICO')}

        {/* técnico — destaque */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
          <Thumb src={head?.photo} size={68} radius={11} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
            <span style={{ fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 16, letterSpacing: 2, color: copa.green }}>
              {head?.role || 'TÉCNICO'}
            </span>
            <span style={{ fontFamily: FONT_DISPLAY, fontSize: 29, color: '#fff', lineHeight: 1.02 }}>
              {head?.name || '—'}
            </span>
          </div>
        </div>

        {/* auxiliares */}
        {rest.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 10 }}>
            {rest.map((m, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                <Thumb src={m.photo} size={40} />
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  {m.role ? (
                    <span
                      style={{
                        fontFamily: FONT_CONDENSED,
                        fontWeight: 700,
                        fontSize: 12,
                        letterSpacing: 1.5,
                        color: copa.green,
                      }}
                    >
                      {m.role}
                    </span>
                  ) : null}
                  <span
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontSize: 21,
                      color: '#fff',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {m.name}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* reservas */}
      <div
        style={{
          ...panel,
          ...reveal(reservesShown, 24),
          flexShrink: 1,
          minHeight: 0,
          overflow: 'hidden',
          padding: '11px 13px 13px',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {heading('RESERVAS')}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {shownReserves.map((r, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
              <span
                style={{
                  width: 44,
                  height: 40,
                  flexShrink: 0,
                  borderRadius: 8,
                  border: `1.5px solid ${copa.green}`,
                  background: '#070f0a',
                  display: 'grid',
                  placeItems: 'center',
                  fontFamily: FONT_DISPLAY,
                  fontSize: 22,
                  color: '#fff',
                }}
              >
                {r.number}
              </span>
              <Thumb src={r.photo} size={50} />
              <span
                style={{
                  fontFamily: FONT_DISPLAY,
                  fontSize: 24,
                  color: '#fff',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {r.name}
              </span>
            </div>
          ))}
          {moreReserves > 0 && (
            <span style={{ fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 17, color: copa.green, letterSpacing: 1, marginTop: 2 }}>
              +{moreReserves} no banco
            </span>
          )}
          {shownReserves.length === 0 && (
            <span style={{ fontFamily: FONT_CONDENSED, fontSize: 18, color: 'rgba(255,255,255,0.5)' }}>—</span>
          )}
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── composição ───────────────────────── */

export const LineupBoard: React.FC<LineupBoardProps> = (props) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();

  // o Player só faz aparecer/sumir o bloco todo; o "slide" é controlado pelo `step` (CSS)
  const fadeIn = interpolate(frame, [0, 8], [0, 1], { extrapolateRight: 'clamp' });
  const exit = interpolate(frame, [durationInFrames - LINEUPBOARD_OUT, durationInFrames - 1], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const step = props.step ?? 0;
  const slots = formationSlots(props.formation);
  const starters = props.starters.slice(0, 11);

  return (
    <AbsoluteFill style={{ background: '#02060420', opacity: fadeIn * (1 - exit) }}>
      <AbsoluteFill>
        <Img
          src={asset('/lineup/bg-stadium.png')!}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            filter: LITE ? 'brightness(0.44) saturate(0.85)' : 'brightness(0.44) saturate(0.85) blur(2px)',
          }}
        />
        <AbsoluteFill style={{ background: 'radial-gradient(130% 100% at 55% 20%, transparent 30%, rgba(0,0,0,0.74) 100%)' }} />
      </AbsoluteFill>

      <FieldGraphic shown={step >= 1} />

      {starters.map((p, i) => (
        <PlayerCard key={`${i}-${p.number}`} slot={slots[i]} player={p} shown={step >= 2 + i} funcao={funcaoNaFormacao(props.formation, i)} />
      ))}

      <Header props={props} shown={step >= 1} />
      <SideColumn props={props} coachShown={step >= 1} reservesShown={step >= 1} />
    </AbsoluteFill>
  );
};
