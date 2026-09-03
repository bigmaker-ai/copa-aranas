import type { Lineup, TeamInfo } from '@aranas/shared';

export const sampleHome: TeamInfo = {
  id: 'home',
  name: 'ARANÃS',
  shortName: 'ARA',
  city: 'CAPELINHA-MG',
  color: '#1f9b46',
  secondaryColor: '#ffffff',
  logoUrl: '/logos/aranas.png',
  logoScale: 1,
};

export const sampleAway: TeamInfo = {
  id: 'away',
  name: 'ASTON VILLA',
  shortName: 'AVP',
  city: 'PEÇANHA-MG',
  color: '#7a1f3d',
  secondaryColor: '#ffffff',
  logoUrl: '/logos/aston-villa.png',
  logoScale: 1,
};

export const sampleLineup: Lineup = {
  formation: '4-3-3',
  coach: 'Prof. Aranha',
  players: [
    { number: 1, name: 'Cauã', position: 'GK', starter: true },
    { number: 2, name: 'Rhuan', position: 'DF', starter: true },
    { number: 3, name: 'Diego', position: 'DF', starter: true, captain: true },
    { number: 4, name: 'Marcão', position: 'DF', starter: true },
    { number: 6, name: 'Pedrinho', position: 'DF', starter: true },
    { number: 5, name: 'Léo', position: 'MF', starter: true },
    { number: 8, name: 'Ferreira', position: 'MF', starter: true },
    { number: 10, name: 'Juninho', position: 'MF', starter: true },
    { number: 7, name: 'Vitinho', position: 'FW', starter: true },
    { number: 9, name: 'Cauê', position: 'FW', starter: true },
    { number: 11, name: 'Robson', position: 'FW', starter: true },
  ],
};
