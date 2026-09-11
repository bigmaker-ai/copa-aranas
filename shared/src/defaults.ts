import type { OverlayState } from './state.js';

/** Estado inicial do servidor ao subir (antes de qualquer import/edição). */
export function createInitialState(now: number = Date.now()): OverlayState {
  return {
    rev: 0,
    competition: 'COPA ARANÃS',
    season: '2026',
    sponsorName: 'aperam',
    sponsorLogoUrl: '/sponsors/aperam.png',
    competitionLogoUrl: '/competition/copa-aranas.png',
    scoreboardScale: 0.28,
    activeSponsor: null,
    sponsorRotation: {
      enabled: false,
      intervalSec: 90,
      holdSec: 6,
      slots: [],
    },
    nameSwap: {
      enabled: false,
      intervalSec: 20,
      holdSec: 6,
    },
    teams: {
      home: {
        id: 'home',
        name: 'Time da Casa',
        shortName: 'CAS',
        city: '',
        color: '#1e5aa8',
        secondaryColor: '#ffffff',
        logoScale: 1,
      },
      away: {
        id: 'away',
        name: 'Time Visitante',
        shortName: 'VIS',
        city: '',
        color: '#b3282d',
        secondaryColor: '#ffffff',
        logoScale: 1,
      },
    },
    score: { home: 0, away: 0 },
    clock: {
      period: 'PRE',
      running: false,
      baseMs: 0,
      updatedAt: now,
      stoppageMin: 0,
    },
    lineups: {
      home: { formation: '4-3-3', coach: '', players: [] },
      away: { formation: '4-3-3', coach: '', players: [] },
    },
    lineupBoard: {
      visible: false,
      step: 0,
      side: 'home',
      teamSlug: '',
      teamName: '',
      teamCity: '',
      teamLogoUrl: '',
      formation: '4-3-3',
      coachName: '',
      coachPhoto: '',
      staff: [],
      starters: [],
      reserves: [],
    },
    lineupStore: {},
    referee: { visible: false, main: '', assistant1: '', assistant2: '', fourth: '' },
    replay: { active: false, label: 'REPLAY', takes: [], queue: [], speed: 100, nowPlaying: null },
    visibility: {
      scoreboard: false,
      clock: false,
      centerMode: 'score',
      nameMode: 'name',
      lineup: null,
      lowerThird: false,
    },
    lowerThird: { title: '', subtitle: '' },
  };
}

/** Resolução base das composições Remotion. */
export const CANVAS = { width: 1920, height: 1080, fps: 30 } as const;
