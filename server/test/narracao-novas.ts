import type { Caso, Esperado } from './narracao-corpus.ts';

/** frases NOVAS (não usadas pra ajustar as regras) — medem como o sistema se sai com o inesperado */
const C = (fase: Caso['fase'], esperado: Esperado, ...frases: string[]): Caso[] => frases.map((frase) => ({ fase, frase, esperado }));

export const NOVAS: Caso[] = [
  ...C('PRE', 'kickoff', 'E começa o espetáculo, bola rolando na Copa Aranãs!', 'Autorizou o juiz, rolou!', 'Valendo! Começa o jogo!',
    'Saiu o Aston Villa com a bola, começa a partida', 'O árbitro apita e tá valendo!', 'Bola no pé, rola a bola aqui!'),
  ...C('PRE', 'nada', 'Faltam cinco minutos para começar', 'O jogo começa às quatro horas', 'Antes do jogo, um minuto de silêncio',
    'Vamos com tudo para mais uma partida', 'O árbitro ainda não autorizou', 'Os goleiros fazem o aquecimento'),
  ...C('HT', 'second_half', 'Volta o jogo!', 'Começa a etapa complementar!', 'E recomeça, bola rolando!', 'Apitou, segundo tempo valendo!'),
  ...C('HT', 'nada', 'O segundo tempo promete', 'Ranca Toco volta para o campo', 'Na volta do intervalo a gente conversa',
    'Com a bola rolando o Aston Villa sumiu do jogo', 'O primeiro tempo terminou empatado'),
  ...C('1H', 'goal', 'Gooooool! É do Ranca Toco!', 'Gol do Aston Villa, que golaço!', 'Abre o placar o Ranca Toco, gol!',
    'Gou do Aston Villa', 'Gol, gol, gol do Ranca Toco!', 'Estufou a rede o Aston Villa! Gol!'),
  ...C('1H', 'nada', 'Que defesa do goleiro do Ranca Toco!', 'O Aston Villa quase marca', 'Bola na trave do Ranca Toco!',
    'O Ranca Toco está melhor no jogo', 'Cartão amarelo para o Aston Villa', 'Gol que ele perdeu, hein?', 'Por pouco não sai o gol do Ranca Toco'),
  ...C('1H', 'halftime', 'Final do primeiro tempo aqui na Copa', 'Acabou a primeira etapa!', 'Encerra-se o primeiro tempo'),
  ...C('2H', 'fulltime', 'Fim de partida!', 'Acabou o jogo, Ranca Toco vence!', 'Terminou! Fim de jogo aqui!'),
];
