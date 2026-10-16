import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OverlayState } from '@aranas/shared';
import { pickSponsor, sponsorCard, type PickedSponsor } from './sponsorPick.js';
import { sponsorArt } from './sponsorArts.js';

const HOLD_MS = 5000;

/**
 * ACRÉSCIMOS COM PATROCINADOR — o operador lança "+3": antes do número mudar no placar, surge
 * embaixo dele uma barrinha com uma logo sorteada (5 s); quando ela sai, entra o "+3".
 * Devolve o número que o placar deve mostrar agora e a logo da barra (null = sem barra).
 */
export function useStoppageSponsor(state: OverlayState): { shown: number; bar: PickedSponsor | null } {
  const target = state.clock.stoppageMin ?? 0;
  const [shown, setShown] = useState(target);
  const [bar, setBar] = useState<PickedSponsor | null>(null);
  const prev = useRef(target);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stRef = useRef(state);
  stRef.current = state;

  useEffect(() => {
    if (target === prev.current) return;
    const old = prev.current;
    prev.current = target;
    if (timer.current) clearTimeout(timer.current);
    const st = stRef.current;
    // só quando AUMENTA com o placar na tela (zerar / tirar / replay: muda na hora)
    const sp = target > old && st.visibility.scoreboard && !st.replay?.active ? pickSponsor(st) : undefined;
    if (!sp) {
      setBar(null);
      setShown(target);
      return;
    }
    setBar(sp);
    timer.current = setTimeout(() => {
      setBar(null);
      setShown(prev.current);
    }, HOLD_MS);
  }, [target]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return { shown, bar };
}

/* a barra é desenhada em unidades do placar (aba do cronômetro = 780 de largura) e posicionada
   embaixo da aba medida na tela — acompanha o tamanho/posição do placar sozinha */
const TIMER_W = 780;
const BW = 1500;
const BH = 250;

export function StoppageSponsor({ bar, state }: { bar: PickedSponsor | null; state: OverlayState }) {
  // guarda a última logo pra animar a saída
  const last = useRef<PickedSponsor | null>(null);
  if (bar) last.current = bar;
  const sp = bar ?? last.current;
  const on = !!bar;
  const [geo, setGeo] = useState<{ left: number; top: number; scale: number } | null>(null);
  useLayoutEffect(() => {
    if (!bar) return;
    const el = document.querySelector('[data-sb="timer"]');
    if (!el) return;
    const r = el.getBoundingClientRect();
    const k = r.width / TIMER_W;
    if (k > 0) setGeo({ left: r.left + r.width / 2 - (BW * k) / 2, top: r.bottom + 14 * k, scale: k });
  }, [bar]);
  // antes de medir: estimativa pela escala do placar
  const scale = geo?.scale ?? (state.scoreboardScale ?? 0.55) * 0.5;
  const left = geo?.left ?? 52;
  const top = geo?.top ?? 120;
  const logos = (state.sponsorRotation?.slots ?? []).filter((x) => x.enabled).map((x) => sponsorArt(x.url) ?? x.url);
  const art = sponsorArt(sp?.url);
  // fica sempre montada (fechada) — assim a entrada anima
  return (
    <>
      {/* pré-carrega as logos (a sorteada aparece na hora) */}
      <div style={{ display: 'none' }}>{logos.map((u) => <img key={u} src={u} alt="" />)}</div>
      <div style={{ position: 'absolute', left, top, width: BW, height: BH, transform: `scale(${scale})`, transformOrigin: 'top left', pointerEvents: 'none' }}>
        <div
          style={{
            width: BW,
            height: BH,
            display: 'flex',
            alignItems: 'center',
            gap: 44,
            padding: '0 40px 0 60px',
            boxSizing: 'border-box',
            background: 'linear-gradient(180deg, #0b130e, #040806)',
            borderTop: '10px solid #33E02A',
            clipPath: on
              ? 'polygon(0 0, 100% 0, calc(100% - 60px) 100%, 60px 100%)'
              : 'polygon(0 0, 100% 0, calc(100% - 60px) 0, 60px 0)',
            transition: on ? 'clip-path 420ms cubic-bezier(0.16,1,0.3,1)' : 'clip-path 300ms ease-in',
            filter: 'drop-shadow(0 20px 40px rgba(0,0,0,0.55)) drop-shadow(0 0 24px rgba(51,224,42,0.35))',
          }}
        >
          <span style={{ fontFamily: "'Barlow Condensed', 'Oswald', sans-serif", fontWeight: 700, fontSize: 54, letterSpacing: 8, color: '#33E02A', lineHeight: 1.15, whiteSpace: 'nowrap' }}>
            ACRÉSCIMOS
            <br />
            <span style={{ color: '#cfe9d3', letterSpacing: 5 }}>OFERECIMENTO</span>
          </span>
          <span
            style={{
              flex: 1,
              height: 180,
              borderRadius: 26,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: art ? 0 : '16px 36px',
              boxSizing: 'border-box',
              ...(art ? { background: '#0c1512', border: '5px solid rgba(51,224,42,0.55)', overflow: 'hidden' } : sp ? sponsorCard(sp.tone) : {}),
              borderWidth: 5,
            }}
          >
            {/* arte do patrocinador (fundo + logo) recortada dentro do card; sem arte → só a logo */}
            {art ? (
              <img src={art} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            ) : (
              sp && <img src={sp.url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            )}
          </span>
        </div>
      </div>
    </>
  );
}
