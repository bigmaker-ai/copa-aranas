import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { PERIOD_SHORT, displayMs, formatClock, type Side } from '@aranas/shared';
import { PlayerLayer } from './PlayerLayer.js';
import { GoalLayer } from './GoalLayer.js';
import { ReplayLayer } from './ReplayLayer.js';
import { PenaltyBoard } from './PenaltyBoard.js';
import { CraqueLayer } from './CraqueLayer.js';
import { LITE } from './env.js';
import { useOverlaySocket } from './useOverlaySocket.js';
import { Scoreboard, SCOREBOARD_IN, SCOREBOARD_OUT } from './remotion/Scoreboard.js';
import { Lineup, LINEUP_IN, LINEUP_OUT } from './remotion/Lineup.js';
import { LowerThird, LOWER_IN, LOWER_OUT } from './remotion/LowerThird.js';
import { OneShotLayer } from './OneShotLayer.js';
import { MascoteLayer } from './MascoteLayer.js';
import { ChatCanto } from './ChatLayer.js';
import { TarjaLayer } from './TarjaLayer.js';
import { SubStinger, SUB_DURATION } from './remotion/SubStinger.js';
import { CardStinger, CARD_DURATION } from './remotion/CardStinger.js';
import { PeriodCard, PERIOD_DURATION } from './remotion/PeriodCard.js';
import { ScorerCard, SCORER_DURATION } from './remotion/ScorerCard.js';
import { BenchStrip, BENCH_DURATION } from './remotion/BenchStrip.js';
import type { Cue } from '@aranas/shared';
import { sponsorFor } from './sponsorPick.js';
import { StoppageSponsor, useStoppageSponsor } from './StoppageSponsor.js';
import { HighlightsSting, HIGHLIGHTS_STING_DURATION } from './remotion/HighlightsSting.js';
import { GroupTable, TABLE_DURATION, TABLE_MOVE_FRAME } from './remotion/GroupTable.js';
import { BracketCard, BRACKET_DURATION } from './remotion/BracketCard.js';
import { OtherGoal, OTHER_GOAL_DURATION } from './remotion/OtherGoal.js';
import { ChampionStinger, CHAMPION_DURATION, CHAMPION_HOLD, CHAMPION_STAR_FRAME } from './remotion/ChampionStinger.js';
import { AwardStinger, AWARD_DURATION, AWARD_HOLD } from './remotion/AwardStinger.js';
import { SponsorBubble } from './SponsorBubble.js';
import { sfxChampion, sfxOtherGoal, sfxStar, sfxTable } from './sfx.js';
import { CANVAS } from '@aranas/shared';

type CueOf<N extends Cue['name']> = Extract<Cue, { name: N }>;
const isSub = (c: Cue): c is CueOf<'sub'> => c.name === 'sub';
const isCard = (c: Cue): c is CueOf<'card'> => c.name === 'card';
const isPeriod = (c: Cue): c is CueOf<'period'> => c.name === 'period';
const isScorer = (c: Cue): c is CueOf<'scorer'> => c.name === 'scorer';
const isBench = (c: Cue): c is CueOf<'bench'> => c.name === 'bench';
const isHl = (c: Cue): c is CueOf<'hl:enter'> | CueOf<'hl:exit'> => c.name === 'hl:enter' || c.name === 'hl:exit';
const isTable = (c: Cue): c is CueOf<'table'> => c.name === 'table';
const isBracket = (c: Cue): c is CueOf<'bracket'> => c.name === 'bracket';
const isOtherGoal = (c: Cue): c is CueOf<'otherGoal'> => c.name === 'otherGoal';
const isChampion = (c: Cue): c is CueOf<'champion'> => c.name === 'champion';
const isAward = (c: Cue): c is CueOf<'award'> => c.name === 'award';
const isPremiosOff = (c: Cue) => c.name === 'premios:off';
/** "VILARINO 23'" — sem nome: "CAMISA 9 23'" / só o minuto */
const goalLines = (st: import('@aranas/shared').OverlayState, side: Side) =>
  (st.goalsLog ?? []).filter((g) => g.team === side).map((g) =>
    `${g.player ? g.player.toUpperCase() : g.number ? `CAMISA ${g.number}` : 'GOL'}${g.minute ? ` ${g.minute}` : ''}${TEMPO[g.period ?? ''] ? ` ${TEMPO[g.period ?? '']}` : ''}`);
/** em que tempo foi o gol (no fim de jogo um "6'" sozinho não dizia se era do 1º ou do 2º) */
const TEMPO: Record<string, string> = { '1H': '1ºT', HT: '1ºT', '2H': '2ºT', ET1: 'PRORR.', ET2: 'PRORR.' };

/**
 * Se um render quebrar (ex: snapshot com formato antigo logo após um hot-reload),
 * NÃO congela o overlay inteiro até dar F5. Quando `resetKey` muda (novo snapshot),
 * o boundary limpa o erro e tenta renderizar de novo — sem remontar os <Player>.
 */
class LayerBoundary extends Component<
  { children: ReactNode; resetKey: number },
  { failed: boolean; seenKey: number }
> {
  state = { failed: false, seenKey: this.props.resetKey };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(
    props: { resetKey: number },
    state: { failed: boolean; seenKey: number },
  ) {
    // chegou snapshot novo -> limpa o erro e tenta renderizar de novo
    return props.resetKey !== state.seenKey ? { failed: false, seenKey: props.resetKey } : null;
  }
  componentDidCatch(err: unknown) {
    console.error('[overlay] render falhou, tentando de novo no próximo snapshot:', err);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function OverlayApp() {
  const { state, connected, lastCue, cueLog } = useOverlaySocket();

  // relógio de parede para o cronômetro (o Player fica pausado no hold)
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), LITE ? 1000 : 250);
    return () => clearInterval(i);
  }, []);

  // mantém o último time exibido na escalação durante a animação de saída
  const [lineupSide, setLineupSide] = useState<Side>('home');
  useEffect(() => {
    if (state.visibility.lineup) setLineupSide(state.visibility.lineup);
  }, [state.visibility.lineup]);

  const { teams, clock } = state;
  const vis = state.visibility;
  // acréscimos: o número só muda no placar depois da barrinha do patrocinador (5 s)
  const stop = useStoppageSponsor(state);
  // animação de gol na tela: o placar do canto sai e volta atualizado no fim
  const [goalOn, setGoalOn] = useState(false);

  // BOLINHA DOS PATROCINADORES: some enquanto algo ocupa o canto de baixo / a tela inteira
  const [busyUntil, setBusyUntil] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const fr = (n: number) => (n / CANVAS.fps) * 1000;
    const dur: Partial<Record<Cue['name'], number>> = {
      champion: fr(CHAMPION_DURATION), award: fr(AWARD_DURATION), bench: fr(BENCH_DURATION), table: fr(TABLE_DURATION),
      bracket: fr(BRACKET_DURATION), 'hl:enter': fr(HIGHLIGHTS_STING_DURATION), 'hl:exit': fr(HIGHLIGHTS_STING_DURATION),
      period: fr(PERIOD_DURATION),
    };
    let until = 0;
    let cut = 0; // "tirar do ar" (campeão/prêmio): a bolinha volta logo depois
    for (const e of cueLog) {
      const d = dur[e.cue.name];
      if (d) until = Math.max(until, e.ts + d + 600);
      if (e.cue.name === 'premios:off') { cut = e.ts + 1500; until = Math.min(until, cut); }
    }
    setBusyUntil((u) => (cut ? Math.min(Math.max(u, until), Math.max(until, cut)) : Math.max(u, until)));
  }, [cueLog]);
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const mascoteOn = !!state.mascote && nowTick < state.mascote.at + state.mascote.dur * 1000 + 500;
  const bubbleHidden = nowTick < busyUntil || goalOn || mascoteOn || !!state.replay?.active || !!state.penalties?.active || state.visibility.lineup !== null;

  // som das animações: gol em outro jogo na hora; tabela no momento em que as linhas deslizam
  const heard = useRef(new Set<string>());
  useEffect(() => {
    for (const e of cueLog) {
      if (heard.current.has(e.id)) continue;
      heard.current.add(e.id);
      if (Date.now() - e.ts > 4000) continue; // cue velho (reconectou): sem som
      if (e.cue.name === 'otherGoal') sfxOtherGoal();
      if (e.cue.name === 'champion' || e.cue.name === 'award') sfxChampion();
      if (e.cue.name === 'champion') setTimeout(sfxStar, (CHAMPION_STAR_FRAME / CANVAS.fps) * 1000);
      if (e.cue.name === 'table' && e.cue.mover != null) setTimeout(sfxTable, (TABLE_MOVE_FRAME / CANVAS.fps) * 1000);
    }
  }, [cueLog]);

  return (
    <LayerBoundary resetKey={state.rev}>
      <PlayerLayer
        component={Scoreboard}
        // tela limpa no replay: o placar sai e volta sozinho
        visible={!!vis.scoreboard && !state.replay?.active && !state.penalties?.active && !goalOn}
        inFrames={SCOREBOARD_IN}
        outFrames={SCOREBOARD_OUT}
        inputProps={{
          competition: state.competition,
          season: state.season,
          sponsorName: state.sponsorName,
          sponsorLogo: state.sponsorLogoUrl,
          homeName: teams.home.name,
          awayName: teams.away.name,
          homeShort: teams.home.shortName,
          awayShort: teams.away.shortName,
          homeCity: teams.home.city,
          awayCity: teams.away.city,
          homeColor: teams.home.color,
          awayColor: teams.away.color,
          homeScore: state.score.home,
          awayScore: state.score.away,
          homeLogo: teams.home.logoUrl,
          awayLogo: teams.away.logoUrl,
          homeLogoScale: teams.home.logoScale ?? 1,
          awayLogoScale: teams.away.logoScale ?? 1,
          time: formatClock(displayMs(clock, now)),
          period: PERIOD_SHORT[clock.period],
          stoppage: stop.shown,
          showClock: !!vis.clock,
          centerMode: vis.centerMode ?? 'score',
          centerSponsorUrl: state.activeSponsor?.url ?? state.centerSponsorUrl,
          centerSponsorTone: state.activeSponsor?.tone ?? 'none',
          nameSwap: state.nameSwap?.enabled ?? false,
          nameMode: vis.nameMode ?? 'name',
          scale: state.scoreboardScale ?? 0.55,
        }}
      />

      <StoppageSponsor bar={vis.scoreboard && !state.replay?.active && !goalOn ? stop.bar : null} state={state} />

      <PlayerLayer
        component={Lineup}
        visible={state.visibility.lineup !== null}
        inFrames={LINEUP_IN}
        outFrames={LINEUP_OUT}
        extraHoldFrames={40}
        inputProps={{
          team: state.teams[lineupSide],
          lineup: state.lineups[lineupSide],
          side: lineupSide,
        }}
      />

      <PlayerLayer
        component={LowerThird}
        visible={state.visibility.lowerThird}
        inFrames={LOWER_IN}
        outFrames={LOWER_OUT}
        inputProps={{
          title: state.lowerThird.title,
          subtitle: state.lowerThird.subtitle,
          accentColor: state.teams.home.color,
        }}
      />

      {/* substituição / cartão / telas de período (momentos do jogo) */}
      <OneShotLayer cues={cueLog} state={state} match={isPeriod} component={PeriodCard} duration={PERIOD_DURATION}
        toProps={(c, st) => ({
          kind: c.kind, competition: st.competition,
          homeName: st.teams.home.name, awayName: st.teams.away.name,
          homeLogo: st.teams.home.logoUrl, awayLogo: st.teams.away.logoUrl,
          homeColor: st.teams.home.color, awayColor: st.teams.away.color,
          homeScore: st.score.home, awayScore: st.score.away,
          homeGoals: goalLines(st, 'home'), awayGoals: goalLines(st, 'away'),
          // no fim vira a barra com uma logo sorteada (só sorteia pro cue de verdade)
          sponsor: c.kind ? sponsorFor(c, st) : undefined,
        })} />
      <OneShotLayer cues={cueLog} state={state} match={isSub} component={SubStinger} duration={SUB_DURATION}
        toProps={(c, st) => ({
          teamName: c.team ? st.teams[c.team].name : '', teamLogo: c.team ? st.teams[c.team].logoUrl : undefined,
          teamColor: c.team ? st.teams[c.team].color : undefined,
          playerOut: c.playerOut, numberOut: c.numberOut, photoOut: c.photoOut,
          playerIn: c.playerIn, numberIn: c.numberIn, photoIn: c.photoIn,
        })} />
      <OneShotLayer cues={cueLog} state={state} match={isCard} component={CardStinger} duration={CARD_DURATION}
        toProps={(c, st) => ({
          card: c.card, player: c.player, number: c.number, photo: c.photo,
          teamName: c.team ? st.teams[c.team].name : '', teamLogo: c.team ? st.teams[c.team].logoUrl : undefined,
        })} />

      <OneShotLayer cues={cueLog} state={state} match={isScorer} component={ScorerCard} duration={SCORER_DURATION}
        toProps={(c, st) => ({
          // a camada monta vazia (sem gol ainda): tudo opcional
          player: c.player, number: c.number, photo: c.photo, found: c.found, minute: c.minute,
          teamName: c.team ? st.teams[c.team].name : '', teamLogo: c.team ? st.teams[c.team].logoUrl : undefined,
          teamColor: c.team ? st.teams[c.team].color : undefined,
          score: `${st.teams.home.shortName || st.teams.home.name} ${st.score.home} × ${st.score.away} ${st.teams.away.shortName || st.teams.away.name}`,
        })} />

      <PenaltyBoard state={state} />
      <CraqueLayer state={state} />
      {/* MARCA D'ÁGUA: logo pequena no canto superior direito durante o jogo (o placar fica à esquerda) */}
      {(() => {
        const m = state.marca ?? { on: true, url: '/competition/copa-aranas.png', size: 80, opacity: 0.85 };
        // o tempo TODO (não depende do placar)
        const show = m.on && !!m.url;
        return (
          <img src={m.url} alt="" style={{
            position: 'absolute', top: 42, right: 52, height: m.size, maxWidth: m.size * 2.2, objectFit: 'contain',
            opacity: show ? m.opacity : 0, transform: show ? 'none' : 'translateY(-14px)', transition: 'opacity 600ms ease, transform 600ms ease',
            filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.55))', pointerEvents: 'none',
          }} />
        );
      })()}

      <OneShotLayer cues={cueLog} state={state} match={isBench} component={BenchStrip} duration={BENCH_DURATION}
        toProps={(c, st) => ({
          // a camada monta vazia: tudo opcional
          teamName: c.team ? st.teams[c.team].name : '', teamShort: c.team ? st.teams[c.team].shortName : '',
          teamLogo: c.team ? st.teams[c.team].logoUrl : undefined, teamColor: c.team ? st.teams[c.team].color : undefined,
          reserves: c.team ? (st.lineupStore?.[c.team]?.reserves ?? []) : [],
        })} />

      {/* vinheta MELHORES MOMENTOS (entrada e saída — o corte de cena acontece com a tela coberta) */}
      <OneShotLayer cues={cueLog} state={state} match={isHl} component={HighlightsSting} duration={HIGHLIGHTS_STING_DURATION}
        toProps={(_c, st) => ({ competition: st.competition })} />

      {/* tabela ao vivo (alguém passou alguém) e gol em outro jogo do dia */}
      <OneShotLayer cues={cueLog} state={state} match={isTable} component={GroupTable} duration={TABLE_DURATION}
        toProps={(c) => ({ title: c.title, before: c.before, after: c.after, mover: c.mover })} />
      {/* mata-mata: o chaveamento */}
      <OneShotLayer cues={cueLog} state={state} match={isBracket} component={BracketCard} duration={BRACKET_DURATION}
        toProps={(c) => ({ title: c.title, fases: c.fases })} />
      <OneShotLayer cues={cueLog} state={state} match={isOtherGoal} component={OtherGoal} duration={OTHER_GOAL_DURATION}
        toProps={(c) => ({ home: c.home, away: c.away, homeShort: c.homeShort, awayShort: c.awayShort, homeLogo: c.homeLogo, awayLogo: c.awayLogo, homeScore: c.homeScore, awayScore: c.awayScore, side: c.side })} />

      {/* CAMPEÃO da Copa: tela cheia (por cima de tudo menos gol/replay) */}
      <OneShotLayer cues={cueLog} state={state} match={isChampion} component={ChampionStinger} duration={CHAMPION_DURATION}
        stop={isPremiosOff} stopAt={CHAMPION_HOLD}
        toProps={(c, st) => ({
          teamName: c.team ? st.teams[c.team].name : '', teamLogo: c.team ? st.teams[c.team].logoUrl : undefined,
          teamColor: c.team ? st.teams[c.team].color : undefined,
          competition: 'COPA ARANÃS', season: String(new Date().getFullYear()),
        })} />

      <OneShotLayer cues={cueLog} state={state} match={isAward} component={AwardStinger} duration={AWARD_DURATION}
        stop={isPremiosOff} stopAt={AWARD_HOLD}
        toProps={(c) => ({
          kind: c.kind, person: c.person, photo: c.photo, number: c.number, teamName: c.teamName, teamLogo: c.teamLogo,
          teamColor: c.teamColor, detail: c.detail, competition: 'COPA ARANÃS', season: String(new Date().getFullYear()),
        })} />

      {/* bolinha dos patrocinadores (canto inferior esquerdo) — some quando o canto/tela está ocupado */}
      <SponsorBubble state={state} hide={bubbleHidden} />

      <MascoteLayer state={state} />
      <TarjaLayer state={state} />
      <ChatCanto state={state} />
      <GoalLayer event={lastCue} state={state} onActive={setGoalOn} />
      <ReplayLayer event={lastCue} state={state} />

      {!connected && <div className="conn-badge">overlay desconectado — tentando reconectar…</div>}
    </LayerBoundary>
  );
}
