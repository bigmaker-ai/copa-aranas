/**
 * FUNÇÃO DO JOGADOR NO CAMPO, pela formação e pela ordem em que ele entrou na escalação
 * (titulares em ordem: goleiro, depois defesa → ataque, cada linha da esquerda pra direita).
 * Ex.: 4-2-3-1 → GOLEIRO · LATERAL ESQ. · ZAGUEIRO · ZAGUEIRO · LATERAL DIR. · VOLANTE · VOLANTE ·
 *      MEIA ESQ. · MEIA · MEIA DIR. · CENTROAVANTE
 * (a mesma regra está copiada no app da equipe — server/public/movel.html, funcaoNaFormacao)
 */
export function funcaoNaFormacao(formation: string, index: number): string {
  if (index === 0) return 'GOLEIRO';
  const linhas = String(formation ?? '').split('-').map((x) => Number(x)).filter((n) => n > 0);
  if (!linhas.length) return '';
  let i = index - 1;
  let L = 0;
  while (L < linhas.length && i >= linhas[L]) { i -= linhas[L]; L++; }
  if (L >= linhas.length) return '';
  const n = linhas[L];
  const k = linhas.length;
  const ponta = (esq: string, dir: string, meio: string) => (i === 0 ? esq : i === n - 1 ? dir : meio);
  if (L === 0) {
    // defesa
    if (n === 4) return ponta('LATERAL ESQ.', 'LATERAL DIR.', 'ZAGUEIRO');
    if (n >= 5) return ponta('ALA ESQ.', 'ALA DIR.', 'ZAGUEIRO');
    return 'ZAGUEIRO';
  }
  if (L === k - 1 && k > 1) {
    // ataque
    if (n === 1) return 'CENTROAVANTE';
    if (n === 3) return ponta('PONTA ESQ.', 'PONTA DIR.', 'CENTROAVANTE');
    return 'ATACANTE';
  }
  // meio-campo
  if (k === 3) {
    if (n <= 2) return 'VOLANTE';
    if (n === 3) return i === 1 ? 'VOLANTE' : 'MEIO-CAMPO';
    if (n === 4) return ponta('MEIA ESQ.', 'MEIA DIR.', 'VOLANTE');
    return ponta('ALA ESQ.', 'ALA DIR.', i === Math.floor(n / 2) ? 'VOLANTE' : 'MEIO-CAMPO');
  }
  if (L === 1) return n <= 2 ? 'VOLANTE' : i === Math.floor(n / 2) ? 'VOLANTE' : 'MEIO-CAMPO';
  if (n === 3) return ponta('MEIA ESQ.', 'MEIA DIR.', 'MEIA');
  return 'MEIA';
}
