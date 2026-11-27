import { Composition } from 'remotion';
import { CANVAS } from '@aranas/shared';
import { Scoreboard } from './Scoreboard.js';
import { GameClock, CLOCK_IN, CLOCK_OUT } from './GameClock.js';
import { Lineup, LINEUP_IN, LINEUP_OUT } from './Lineup.js';
import { GoalStinger, GOAL_DURATION_SPONSOR } from './GoalStinger.js';
import { ReplaySting, REPLAY_STING_DURATION } from './ReplaySting.js';
import { LowerThird, LOWER_IN, LOWER_OUT } from './LowerThird.js';
import { LineupBoard, LINEUPBOARD_IN, LINEUPBOARD_OUT } from './lineup/LineupBoard.js';
import { sampleLineupBoard } from './lineup/sample.js';
import { sampleAway, sampleHome, sampleLineup } from './sample.js';
import { SubStinger, SUB_DURATION } from './SubStinger.js';
import { CardStinger, CARD_DURATION } from './CardStinger.js';
import { PeriodCard, PERIOD_DURATION } from './PeriodCard.js';
import { GroupTable, TABLE_DURATION } from './GroupTable.js';
import { ChampionStinger, CHAMPION_DURATION } from './ChampionStinger.js';
import { AwardStinger, AWARD_DURATION } from './AwardStinger.js';
import { BolhaPrevia, BOLHA_PREVIA_DURATION } from './BolhaPrevia.js';

const { fps, width, height } = CANVAS;

const scoreboardSample = {
  competition: 'COPA ARANÃS',
  season: '2026',
  sponsorName: 'aperam',
  sponsorLogo: '/sponsors/aperam.png',
  homeName: sampleHome.name,
  awayName: sampleAway.name,
  homeCity: sampleHome.city,
  awayCity: sampleAway.city,
  homeColor: sampleHome.color,
  awayColor: sampleAway.color,
  homeScore: 2,
  awayScore: 1,
  homeLogo: sampleHome.logoUrl,
  awayLogo: sampleAway.logoUrl,
  time: '23:41',
  period: '1ºT',
  stoppage: 3,
  showClock: true,
  centerMode: 'score' as const,
  centerSponsorTone: 'dark' as const,
  nameSwap: false,
  nameMode: 'name' as const,
  scale: 0.55,
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition id="Substituicao" component={SubStinger} durationInFrames={SUB_DURATION} fps={fps} width={width} height={height}
        defaultProps={{ teamName: sampleHome.name, teamLogo: sampleHome.logoUrl, teamColor: sampleHome.color,
          playerOut: 'FREITAS', numberOut: 6, playerIn: 'CORDEIRO', numberIn: 12 }} />
      <Composition id="Cartao" component={CardStinger} durationInFrames={CARD_DURATION} fps={fps} width={width} height={height}
        defaultProps={{ card: 'yellow' as const, player: 'PASCOAL', number: 4, teamName: sampleHome.name, teamLogo: sampleHome.logoUrl }} />
      {/* tabela do grupo (exemplo pra conferir no Studio) */}
      <Composition id="Tabela" component={GroupTable} durationInFrames={TABLE_DURATION} fps={fps} width={width} height={height}
        defaultProps={{ title: 'COPA ARANÃS 2026 · GRUPO B', before: [{ id: 1, name: 'ARANÃS', pts: 10, j: 4, v: 3, sg: 4 },{ id: 2, name: 'RANCA TOCO', pts: 6, j: 4, v: 2, sg: 0 },{ id: 3, name: 'ASTON VILLA', pts: 4, j: 4, v: 1, sg: -2 },{ id: 4, name: 'THE DOGS', pts: 4, j: 4, v: 1, sg: -2 },{ id: 5, name: 'TDG', pts: 1, j: 4, v: 0, sg: -5 }], after: [{ id: 1, name: 'ARANÃS', pts: 10, j: 4, v: 3, sg: 4 },{ id: 2, name: 'RANCA TOCO', pts: 6, j: 4, v: 2, sg: 0 },{ id: 3, name: 'ASTON VILLA', pts: 4, j: 4, v: 1, sg: -2 },{ id: 4, name: 'THE DOGS', pts: 4, j: 4, v: 1, sg: -2 },{ id: 5, name: 'TDG', pts: 1, j: 4, v: 0, sg: -5 }] }} />
      {/* CAMPEÃO da Copa (um por time, pra render em vídeo) */}
      <Composition id="Campeao-Aranas" component={ChampionStinger} durationInFrames={CHAMPION_DURATION} fps={fps} width={width} height={height}
        defaultProps={{ teamName: 'ARANÃS', teamLogo: '/logos/aranas.png', competition: 'COPA ARANÃS', season: '2026' }} />
      <Composition id="Campeao-SantaCruz" component={ChampionStinger} durationInFrames={CHAMPION_DURATION} fps={fps} width={width} height={height}
        defaultProps={{ teamName: 'SANTA CRUZ', teamLogo: '/logos/santa-cruz.png', competition: 'COPA ARANÃS', season: '2026' }} />
      <Composition id="Premio" component={AwardStinger} durationInFrames={AWARD_DURATION} fps={fps} width={width} height={height}
        defaultProps={{ kind: 'artilheiro' as const, person: 'ROMÃO', photo: '/players/aranas/1.png', number: 1, teamName: 'ARANÃS', teamLogo: '/logos/aranas.png', detail: '12 GOLS' }} />
      <Composition id="Bolha" component={BolhaPrevia} durationInFrames={BOLHA_PREVIA_DURATION} fps={fps} width={width} height={height} defaultProps={{ every: 4, size: 130 }} />
      <Composition id="Periodo" component={PeriodCard} durationInFrames={PERIOD_DURATION} fps={fps} width={width} height={height}
        defaultProps={{ kind: 'halftime' as const, competition: 'COPA ARANÃS 2026', homeName: sampleHome.name, awayName: sampleAway.name,
          homeLogo: sampleHome.logoUrl, awayLogo: sampleAway.logoUrl, homeColor: sampleHome.color, awayColor: sampleAway.color,
          homeScore: 1, awayScore: 0 }} />
      <Composition
        id="Scoreboard"
        component={Scoreboard}
        durationInFrames={130}
        fps={fps}
        width={width}
        height={height}
        defaultProps={scoreboardSample}
      />

      <Composition
        id="LineupBoard"
        component={LineupBoard}
        durationInFrames={180}
        fps={fps}
        width={width}
        height={height}
        defaultProps={sampleLineupBoard}
      />

      <Composition
        id="GameClock"
        component={GameClock}
        durationInFrames={CLOCK_IN + CLOCK_OUT}
        fps={fps}
        width={width}
        height={height}
        defaultProps={{
          clock: {
            period: '2H' as const,
            running: false,
            baseMs: 8 * 60_000,
            updatedAt: 0,
            stoppageMin: 3,
          },
          now: 0,
        }}
      />

      <Composition
        id="Lineup"
        component={Lineup}
        durationInFrames={LINEUP_IN + LINEUP_OUT + 40}
        fps={fps}
        width={width}
        height={height}
        defaultProps={{
          team: sampleHome,
          lineup: sampleLineup,
          side: 'home' as const,
        }}
      />

      <Composition
        id="GoalStinger"
        component={GoalStinger}
        durationInFrames={GOAL_DURATION_SPONSOR}
        fps={fps}
        width={width}
        height={height}
        defaultProps={{
          team: sampleHome,
          player: '9 - Cauê',
          assist: '10 - Juninho',
          score: '2 - 1',
          scale: 0.5,
        }}
      />

      <Composition
        id="ReplaySting"
        component={ReplaySting}
        durationInFrames={REPLAY_STING_DURATION}
        fps={fps}
        width={width}
        height={height}
        defaultProps={{}}
      />

      <Composition
        id="LowerThird"
        component={LowerThird}
        durationInFrames={LOWER_IN + LOWER_OUT}
        fps={fps}
        width={width}
        height={height}
        defaultProps={{
          title: 'Estádio Municipal',
          subtitle: 'Copa Aranãs — Semifinal',
          accentColor: '#facc15',
        }}
      />
    </>
  );
};
