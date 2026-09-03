// Carrega as fontes via @remotion/google-fonts: funciona no <Player> (browser)
// e no render por CLI (o Remotion segura o frame até a fonte carregar).
import { loadFont as loadAnton } from '@remotion/google-fonts/Anton';
import { loadFont as loadRoboto } from '@remotion/google-fonts/RobotoCondensed';

const anton = loadAnton();
const roboto = loadRoboto('normal', { weights: ['400', '500', '700'] });

export const FONT_DISPLAY = `${anton.fontFamily}, 'Arial Narrow', system-ui, sans-serif`;
export const FONT_CONDENSED = `${roboto.fontFamily}, 'Arial Narrow', system-ui, sans-serif`;
