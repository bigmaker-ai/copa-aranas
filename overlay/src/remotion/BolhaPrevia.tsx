import { AbsoluteFill, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { BubbleView, type BubbleSlot } from '../SponsorBubble.js';
import manifest from '../../public/sponsors/manifest.json';

/** prévia em vídeo da BOLINHA DOS PATROCINADORES (o mesmo desenho do ar), 4 s por logo */
export const BOLHA_PREVIA_DURATION = 30 * 26;
export const BolhaPrevia: React.FC<{ every?: number; size?: number }> = ({ every = 4, size = 130 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const slots: BubbleSlot[] = (manifest as Array<{ file: string; tone: 'light' | 'dark' }>).map((m) => ({ url: staticFile(`sponsors/${m.file}`), tone: m.tone }));
  const el = (frame / fps) * 1000;
  const idx = Math.floor(el / (every * 1000));
  const vis = Math.min(1, frame / 18) * Math.min(1, (BOLHA_PREVIA_DURATION - frame) / 18);
  return (
    <AbsoluteFill>
      <BubbleView slots={slots} idx={idx} t={el - idx * every * 1000} every={every} size={size} vis={vis} clock={el} />
    </AbsoluteFill>
  );
};
