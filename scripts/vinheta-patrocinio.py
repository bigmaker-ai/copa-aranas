"""
VINHETAS COM O CARD DO PATROCINADOR
  cards  → overlay/public/sponsors-arte/card-png/<logo>.png  (arte do card com cantos arredondados,
           borda verde e sombra — pronto pra pôr por cima de um vídeo)
  show <saida_dir> <video.webm> [logo]  → uma cópia do "Show do intervalo" POR patrocinador, com o card
           cobrindo a logo de baixo (entra junto com ela), opaca no meio e sumindo suave no fim
           (o sistema sorteia uma cópia na ida e outra na volta da tela de intervalo)
Uso: python scripts/vinheta-patrocinio.py cards
     python scripts/vinheta-patrocinio.py show "<pasta saída>" "<Show do intervalo.webm>" [só-este-logo]
"""
import os
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARTE = os.path.join(ROOT, 'overlay', 'public', 'sponsors-arte', 'rodape')
CARD = os.path.join(ROOT, 'overlay', 'public', 'sponsors-arte', 'card-png')
GREEN = (51, 224, 42)

# Show do intervalo: onde fica a logo de baixo (Troféu Minas Eventos) e os tempos (medidos no vídeo)
SHOW_CX, SHOW_CY, SHOW_W = 960, 868, 520   # centro e largura do card (cobre a logo inteira)
SHOW_IN, SHOW_IN_D = 1.50, 0.25            # o card entra antes da logo aparecer (ela fica coberta)
OPACO_A = 180                              # alpha ≥ isso vira 100% (tira a "transparência de compressão")


def cards():
    os.makedirs(CARD, exist_ok=True)
    n = 0
    for f in sorted(os.listdir(ARTE)):
        if not f.endswith('.jpg'):
            continue
        out = os.path.join(CARD, f[:-4] + '.png')
        src = os.path.join(ARTE, f)
        if os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(src):
            continue
        im = Image.open(src).convert('RGBA').resize((1000, round(1000 * 400 / 1720)), Image.LANCZOS)
        w, h = im.size
        pad, r, bw = 28, 26, 5
        W, H = w + pad * 2, h + pad * 2
        # sombra
        sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(sh).rounded_rectangle((pad, pad + 8, pad + w, pad + h + 8), r, fill=(0, 0, 0, 170))
        sh = sh.filter(ImageFilter.GaussianBlur(14))
        # brilho verde
        gl = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(gl).rounded_rectangle((pad - 2, pad - 2, pad + w + 2, pad + h + 2), r + 2, outline=GREEN + (200,), width=8)
        gl = gl.filter(ImageFilter.GaussianBlur(8))
        base = Image.alpha_composite(sh, gl)
        mask = Image.new('L', (w, h), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), r, fill=255)
        base.paste(im, (pad, pad), mask)
        ImageDraw.Draw(base).rounded_rectangle((pad, pad, pad + w - 1, pad + h - 1), r, outline=GREEN + (255,), width=bw)
        base.save(out)
        n += 1
    print(f'cards: {n} novos em {CARD}')


def show(out_dir, video, only=''):
    cards()
    os.makedirs(out_dir, exist_ok=True)
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', video],
                               capture_output=True, text=True).stdout or 5)
    fade_st = max(0.0, dur - 0.6)
    base = os.path.splitext(os.path.basename(video))[0]
    feitos = 0
    for f in sorted(os.listdir(CARD)):
        if not f.endswith('.png') or (only and only != f[:-4]):
            continue
        out = os.path.join(out_dir, f'{base} - {f[:-4]}.webm')
        card = os.path.join(CARD, f)
        if os.path.exists(out) and os.path.getmtime(out) >= max(os.path.getmtime(card), os.path.getmtime(video)):
            continue
        cw = Image.open(card).size
        # largura do card visível = SHOW_W (o png tem margem pra sombra)
        scale = SHOW_W / (cw[0] - 56)
        W, H = round(cw[0] * scale), round(cw[1] * scale)
        x, y = SHOW_CX - W // 2, SHOW_CY - H // 2
        fc = (f"[0:v]format=yuva420p,lutyuv=a='if(gte(val,{OPACO_A}),255,val)'[v];"
              f"[1:v]scale={W}:{H},format=yuva420p,fade=t=in:st={SHOW_IN}:d={SHOW_IN_D}:alpha=1[c];"
              f"[v][c]overlay={x}:{y}:format=auto,format=yuva420p,fade=t=out:st={fade_st:.2f}:d=0.6:alpha=1[o]")
        tmp = out + '.tmp.webm'
        r = subprocess.run(['ffmpeg', '-y', '-v', 'error', '-c:v', 'libvpx-vp9', '-i', video, '-loop', '1', '-t', f'{dur:.3f}', '-i', card,
                            '-filter_complex', fc, '-map', '[o]', '-map', '0:a?', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
                            '-b:v', '6M', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-auto-alt-ref', '0',
                            '-c:a', 'copy', '-t', f'{dur:.3f}', tmp], capture_output=True, text=True)
        if r.returncode != 0:
            print('ERRO', f, r.stderr[-400:])
            continue
        os.replace(tmp, out)
        feitos += 1
        print('ok', os.path.basename(out), flush=True)
    print(f'show: {feitos} novas')


if __name__ == '__main__':
    if sys.argv[1] == 'cards':
        cards()
    elif sys.argv[1] == 'show':
        show(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else '')
