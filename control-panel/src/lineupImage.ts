/**
 * IMAGEM DA ESCALAÇÃO pro WhatsApp (o narrador usa pra narrar): 1080×1350 (formato de post), desenhada
 * no próprio celular — campo com a formação, foto/número e nome de cada titular, reservas e técnico.
 */

export interface ImgJogador { number: number; nome: string; photo?: string }
export interface ImgEscalacao {
  time: string;
  logo?: string;
  cor?: string;
  formacao: string;
  /** posições no campo (0–1), na mesma ordem dos titulares */
  slots: { x: number; y: number }[];
  titulares: (ImgJogador | null)[];
  reservas: ImgJogador[];
  tecnico?: string;
  /** "x ADVERSÁRIO · 01/11" */
  sub?: string;
  copaLogo?: string;
}

const W = 1080;
const H = 1350;
const GREEN = '#33e02a';
const FONT = '"Bahnschrift", "Arial Narrow", "Arial", sans-serif';

function carrega(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((ok) => {
    const img = new Image();
    if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
    setTimeout(() => ok(null), 6000);
  });
}

/** texto que não passa da largura (diminui a fonte) */
function texto(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, max: number, size: number, peso = 800) {
  let s = size;
  do { ctx.font = `${peso} ${s}px ${FONT}`; s -= 2; } while (ctx.measureText(t).width > max && s > 12);
  ctx.fillText(t, x, y);
}

function contain(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const k = Math.min(w / img.width, h / img.height);
  ctx.drawImage(img, x + (w - img.width * k) / 2, y + (h - img.height * k) / 2, img.width * k, img.height * k);
}

export async function gerarImagemEscalacao(e: ImgEscalacao): Promise<Blob> {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const cor = e.cor || GREEN;

  // fundo da Copa (verde escuro com faixas)
  const g = ctx.createRadialGradient(W / 2, H * 0.42, 50, W / 2, H * 0.42, H * 0.8);
  g.addColorStop(0, '#12341c');
  g.addColorStop(0.58, '#07130b');
  g.addColorStop(1, '#030806');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 26;
  for (let i = -H; i < W + H; i += 72) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + H, H); ctx.stroke(); }
  ctx.restore();

  const [logo, copa, ...fotos] = await Promise.all([carrega(e.logo), carrega(e.copaLogo), ...e.titulares.map((p) => carrega(p?.photo))]);

  // cabeçalho: escudo + ESCALAÇÃO + time
  if (logo) contain(ctx, logo, 48, 40, 150, 150);
  if (copa) contain(ctx, copa, W - 210, 44, 160, 140);
  ctx.textAlign = 'left';
  ctx.fillStyle = GREEN;
  ctx.font = `700 32px ${FONT}`;
  ctx.fillText('ESCALAÇÃO', 220, 74);
  ctx.fillStyle = '#fff';
  texto(ctx, e.time.toUpperCase(), 220, 134, W - 220 - 230, 62, 900);
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  texto(ctx, `${e.formacao}${e.sub ? ` · ${e.sub}` : ''}`, 220, 172, W - 220 - 230, 30, 600);
  // o técnico fica em cima, junto do time
  if (e.tecnico) {
    ctx.font = `700 26px ${FONT}`;
    ctx.fillStyle = GREEN;
    ctx.fillText('TÉCNICO', 220, 212);
    const lTec = ctx.measureText('TÉCNICO').width + 16;
    ctx.fillStyle = '#fff';
    texto(ctx, e.tecnico.toUpperCase(), 220 + lTec, 212, W - 220 - 230 - lTec, 28, 700);
  }

  // reservas: mede antes, e o campo vai até onde elas começam (aproveita a tela toda)
  ctx.font = `600 27px ${FONT}`;
  const linhas: string[] = [];
  let atual = '';
  for (const r of e.reservas) {
    const t = `${r.number} ${r.nome.toUpperCase()}`;
    const prova = atual ? `${atual}  ·  ${t}` : t;
    if (ctx.measureText(prova).width > W - 120) { linhas.push(atual); atual = t; } else atual = prova;
  }
  if (atual) linhas.push(atual);
  if (!linhas.length) linhas.push('—');
  const mostrar = linhas.slice(0, 4);
  const blocoReservas = 44 + mostrar.length * 36 + 22;

  // campo
  const fx = 50, fy = 232, fw = W - 100, fh = H - fy - blocoReservas;
  const cg = ctx.createLinearGradient(0, fy, 0, fy + fh);
  cg.addColorStop(0, '#0f4a20');
  cg.addColorStop(1, '#0a3517');
  ctx.fillStyle = cg;
  roundRect(ctx, fx, fy, fw, fh, 26);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.22)';
  ctx.lineWidth = 3;
  roundRect(ctx, fx + 20, fy + 20, fw - 40, fh - 40, 10);
  ctx.stroke();
  ctx.beginPath(); ctx.moveTo(fx + 20, fy + fh / 2); ctx.lineTo(fx + fw - 20, fy + fh / 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(W / 2, fy + fh / 2, 90, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeRect(W / 2 - 170, fy + fh - 20 - 130, 340, 130);
  ctx.strokeRect(W / 2 - 170, fy + 20, 340, 130);

  // jogadores
  const R = 50;
  e.slots.forEach((s, i) => {
    const p = e.titulares[i];
    const cx = fx + 30 + s.x * (fw - 60);
    const cy = fy + 40 + s.y * (fh - 110);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = '#0b1117';
    ctx.fill();
    ctx.clip();
    const f = fotos[i];
    if (f) {
      const k = Math.max((2 * R) / f.width, (2 * R) / f.height);
      ctx.drawImage(f, cx - (f.width * k) / 2, cy - R, f.width * k, f.height * k);
    } else {
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.font = `900 46px ${FONT}`;
      ctx.fillText(p ? String(p.number) : '?', cx, cy + 16);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = cor;
    ctx.lineWidth = 5;
    ctx.stroke();
    if (!p) return;
    // número no canto + nome embaixo
    ctx.beginPath();
    ctx.arc(cx + R * 0.78, cy - R * 0.72, 20, 0, Math.PI * 2);
    ctx.fillStyle = cor;
    ctx.fill();
    ctx.fillStyle = '#041004';
    ctx.textAlign = 'center';
    ctx.font = `900 22px ${FONT}`;
    ctx.fillText(String(p.number), cx + R * 0.78, cy - R * 0.72 + 8);
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,.8)';
    ctx.shadowBlur = 8;
    texto(ctx, p.nome.toUpperCase(), cx, cy + R + 34, 190, 28, 800);
    ctx.shadowBlur = 0;
  });

  // reservas
  ctx.textAlign = 'left';
  let y = fy + fh + 44;
  ctx.fillStyle = GREEN;
  ctx.font = `700 28px ${FONT}`;
  ctx.fillText('RESERVAS', 60, y);
  ctx.fillStyle = '#fff';
  ctx.font = `600 27px ${FONT}`;
  for (const l of mostrar) { y += 36; ctx.fillText(l, 60, y); }

  return new Promise((ok, ko) => cv.toBlob((b) => (b ? ok(b) : ko(new Error('não consegui gerar a imagem'))), 'image/png'));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** WhatsApp/compartilhar no celular; no PC (ou se não der) baixa o arquivo */
export async function compartilharOuBaixar(blob: Blob, nome: string): Promise<'compartilhado' | 'baixado'> {
  const file = new File([blob], nome, { type: 'image/png' });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: nome });
      return 'compartilhado';
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return 'compartilhado';
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return 'baixado';
}
