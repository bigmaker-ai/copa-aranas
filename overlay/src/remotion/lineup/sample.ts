import type { LineupBoardProps } from './LineupBoard.js';

const p = (number: number, name: string) => ({
  number,
  name,
  photo: `/players/aranas/${number}.png`,
});

/** Escalação de exemplo (Aranãs 4-2-3-1) para o Studio / render de teste. */
export const sampleLineupBoard: LineupBoardProps = {
  teamName: 'ARANÃS',
  teamCity: 'CAPELINHA-MG',
  teamLogoUrl: '/logos/aranas.png',
  formation: '4-2-3-1',
  step: 14, // tudo revelado (p/ o Studio / render de teste)
  coachName: 'ALLEF HÉRICLES',
  coachPhoto: '/coaches/aranas/allef-hericles-costa-paulo.png',
  starters: [
    p(1, 'ROMÃO'), // GK
    p(2, 'SANTOS'),
    p(4, 'PASCOAL'),
    p(13, 'SOUZA'),
    p(6, 'FREITAS'), // DF x4
    p(8, 'MALTA'),
    p(5, 'EVANGELISTA'), // MF x2
    p(7, 'ERICK'),
    p(10, 'BARROS'),
    p(9, 'PAULINHO'), // AM x3
    p(11, 'LOURENÇO'), // ST
  ],
  reserves: [
    p(30, 'GUILHERME'),
    p(3, 'FERREIRA'),
    p(22, 'GUEDES'),
    p(12, 'CORDEIRO'),
    p(15, 'FONSECA'),
    p(21, 'XAVIER'),
    p(26, 'SENA'),
  ],
};
