/** ?lite=1 — modo leve (usado pela prévia do celular): sem blur pesado no fundo,
 *  sombras reduzidas, cronômetro atualiza mais devagar. */
export const LITE =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('lite');
