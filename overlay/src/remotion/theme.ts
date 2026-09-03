export const FONT_STACK =
  "'Rubik', 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif";

// Anton (placar/nomes) e Roboto Condensed (infos) — carregadas via @remotion/google-fonts
export { FONT_DISPLAY, FONT_CONDENSED } from './fonts.js';

/** Identidade visual da Copa Aranãs */
export const copa = {
  green: '#33E02A',
  greenSoft: '#1c7d17',
  greenGlow: '#59ff4d',
  panelTop: '#12190f',
  panelBottom: '#050805',
  ink: '#ffffff',
  inkDim: '#bcc9be',

  // variações sutis por módulo (pra separar sem borda forte)
  panelBar: '#0B1111',
  panelBarLow: '#060a0a',
  panelHeader: '#080A0A',
  panelCenter: '#050707',
  panelCenterLow: '#030404',
  panelWing: '#0a1410',
};

export const palette = {
  panel: '#0d1117',
  panelSoft: '#161b22',
  stroke: 'rgba(255,255,255,0.14)',
  text: '#ffffff',
  textDim: 'rgba(255,255,255,0.65)',
  accent: '#facc15',
};

export const shadow = '0 18px 50px rgba(0,0,0,0.45)';

/** Contraste rápido: escolhe texto claro/escuro conforme a cor de fundo. */
export function readableOn(hex: string): string {
  const c = hex.replace('#', '');
  if (c.length !== 6) return '#ffffff';
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? '#0d1117' : '#ffffff';
}
