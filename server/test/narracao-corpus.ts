/**
 * BATERIA DE FRASES DE NARRADOR — cada frase com a fase do jogo e o que DEVERIA acontecer.
 * Roda com:  node --experimental-transform-types --loader ../scripts/ts-hooks.mjs test/narracao-check.ts
 * Serve pra medir as regras (match.ts) e não piorar ao mexer: acertos, alarmes falsos e o que escapou.
 * As frases imitam o que o Whisper escreve de verdade (inclusive os erros: "Gou do", "A Pita"…).
 */
export type Esperado = 'kickoff' | 'second_half' | 'halftime' | 'fulltime' | 'goal' | 'nada';
export interface Caso { fase: 'PRE' | '1H' | 'HT' | '2H' | 'FT'; frase: string; esperado: Esperado }

const C = (fase: Caso['fase'], esperado: Esperado, ...frases: string[]): Caso[] => frases.map((frase) => ({ fase, frase, esperado }));

export const CORPUS: Caso[] = [
  // ── PRÉ-JOGO: começou ──
  ...C('PRE', 'kickoff',
    'Rola a bola!', 'Bola rolando!', 'Rola a bola, começa o jogo!', 'Começa o jogo!', 'Começou!', 'Tá valendo!',
    'Apita o árbitro e rola a bola na Copa Aranãs', 'A Pita o Árbitro, rola a bola.', 'Damos início ao jogo!', 'Bola em jogo!',
    'Saída de bola do Ranca Toco', 'Autoriza o árbitro, começa a partida', 'E tá valendo, bola rolando aqui!',
    'Comeão ao jogo!', 'Começa a partida!', 'Vai rolando a bola', 'Rolou a bola na Copa Aranãs!', 'É dada a saída!',
  ),
  // ── PRÉ-JOGO: conversa (não começou) ──
  ...C('PRE', 'nada',
    'Boa tarde, amigos, estamos aqui na Copa Aranãs', 'Daqui a pouco começa o jogo', 'Vai começar o jogo aqui na Copa',
    'Daqui a pouco a bola vai rolar', 'Os times já estão em campo', 'O árbitro confere as redes', 'Vamos comentar o jogo de hoje',
    'A bola vai rolar em instantes', 'Quando a bola rolar, o Ranca Toco vai pra cima', 'Comemoração antes do jogo',
    'Ainda não começou, estamos aguardando o árbitro', 'Logo mais tem bola rolando', 'Os capitães se cumprimentam',
    'O Ranca Toco vem de vitória, o Aston Villa precisa vencer', 'Daqui a pouco o árbitro apita',
    'Esperando o apito inicial', 'Já já começa', 'Jogo valendo a liderança do grupo', 'Partida valendo vaga na final',
  ),
  // ── INTERVALO: começou o 2º tempo ──
  ...C('HT', 'second_half',
    'Rola a bola para o segundo tempo!', 'Começa o segundo tempo!', 'Bola rolando no segundo tempo', 'Rola a bola!',
    'Apita o árbitro, recomeça o jogo', 'Recomeça a partida!', 'Damos início à segunda etapa', 'Tá valendo o segundo tempo!',
    'Bola rolando!', 'Começou a etapa final', 'Rola a bola, damos início ao segundo tempo',
  ),
  // ── INTERVALO: comentário (não começou) ──
  ...C('HT', 'nada',
    'Com a bola rolando o Ranca Toco foi muito melhor', 'Quando a bola rolou o Aston Villa sentiu', 'No primeiro tempo deu Ranca Toco',
    'Vamos ver como vai ser o segundo tempo', 'Daqui a pouco começa o segundo tempo', 'Vai começar a segunda etapa',
    'Os times voltam pro gramado', 'Enquanto a bola rolava, o placar não mudou', 'O técnico conversa com os jogadores no vestiário',
    'Intervalo aqui na Copa Aranãs', 'Foi um primeiro tempo de bola rolando o tempo todo', 'Daqui a pouco tem bola rolando de novo',
    'Placar de dois a zero no intervalo', 'Que primeiro tempo, hein, meus amigos',
  ),
  // ── JOGO ROLANDO: gol ──
  ...C('1H', 'goal',
    'Gol do Ranca Toco!', 'Goooool do Aston Villa!', 'É gol do Ranca Toco!', 'Gou do Ranca Toco', 'Goal do Ranca Toco', 'Gouda, Raca, Toco',
    'Goldo, Hanca Toco', 'Go do Hanca Toco', 'Golo, Ranca Toco', 'É gol! Ranca Toco abre o placar!', 'Balança a rede o Aston Villa!',
    'Gol do Aston Villa, camisa 9!', 'Golaço do Ranca Toco!', 'Pra dentro do gol, Ranca Toco!',
  ),
  // ── JOGO ROLANDO: não é gol ──
  ...C('1H', 'nada',
    'Quase gol do Ranca Toco', 'Gol perdido pelo Ranca Toco', 'Desperdiçou o gol do Ranca Toco', 'O goleiro do Ranca Toco defende',
    'Na trave! Ranca Toco', 'Pra fora, quase o gol do Aston Villa', 'Gol anulado do Ranca Toco', 'Não foi gol, impedimento',
    'Gosto muito do Ranca Toco', 'Goiás do Ranca Toco', 'O Ranca Toco procura o gol', 'O Aston Villa precisa do gol',
    'Rola a bola no meio de campo', 'Com a bola rolando o Ranca Toco toca', 'Bola rolando, Ranca Toco ataca',
    'Revendo o gol do Ranca Toco no replay', 'Lembrando o gol do Ranca Toco no começo do jogo', 'Ranca Toco ataca pela esquerda',
    'O goleiro sai do gol e salva', 'E o Ranca Toco.', 'Vai, vai, vai, Ranca Toco',
  ),
  // ── fim de tempo (1º tempo, 20 min jogados) ──
  ...C('1H', 'halftime',
    'Fim do primeiro tempo!', 'Apita o árbitro, fim do primeiro tempo', 'Vamos para o intervalo', 'Encerrou o primeiro tempo',
    'Terminou o primeiro tempo', 'Apitou o árbitro, encerrado!', 'A Pita ou Arta? O Fim de Primeiro Tempo.', 'Acabou o primeiro tempo!',
  ),
  ...C('1H', 'nada',
    'O juiz apita a falta no meio campo', 'Acabou a jogada ali, lateral', 'Apita o árbitro, falta para o Ranca Toco',
    'Terminou a jogada com o goleiro', 'Fim da linha pro ataque do Aston Villa',
  ),
  // ── fim de jogo (2º tempo, 20 min jogados) ──
  ...C('2H', 'fulltime',
    'Fim de jogo!', 'Acabou! Fim de papo!', 'Apita o árbitro, termina a partida', 'Encerrado o jogo aqui na Copa Aranãs', 'Apito final!',
    'Terminou o jogo!', 'O árbitro encerra a partida',
  ),
  ...C('2H', 'nada',
    'O juiz apita a falta', 'Acabou a jogada', 'O Aston Villa precisa terminar bem', 'Fim da jogada, tiro de meta',
  ),
  // ── depois do fim: recapitulação (não pode começar outro jogo) ──
  ...C('FT', 'nada',
    'Quando a bola rolou, o Ranca Toco dominou', 'Começou bem o Ranca Toco e terminou melhor ainda', 'Rola a bola e o Ranca Toco já marcou',
    'Bola rolando, o Aston Villa não achou o jogo', 'Lembrando os gols do jogo de hoje', 'Fim de jogo aqui na Copa Aranãs',
  ),
];
