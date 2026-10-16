"""
MOLDURAS DE PATROCÍNIO (1672x941, janela 16:9 transparente pra câmera) — design limpo, sem IA:
fundo grafite com o listrado diagonal da logo da Copa, janela com borda verde, OFERECIMENTO + logo do
patrocinador num card (claro/escuro conforme o brilho da logo) e a LOGO OFICIAL da Copa Aranãs.
Uso:  python scripts/molduras-patrocinio.py [filtro]
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SP = os.path.join(ROOT, 'overlay', 'public', 'sponsors')
SEM_FUNDO = os.path.join(ROOT, 'overlay', 'public', 'sponsors-arte', 'sem-fundo')
COPA = os.path.join(ROOT, 'overlay', 'public', 'competition', 'copa-aranas.png')
OUT = r'D:\Freelas\03 - Copa Aranãs\00 - Arquivos\02 - Patrocinadores\molduras-patrocinio\novas'
FONT = r'C:\Windows\Fonts\bahnschrift.ttf'

S = 2  # desenha em 2x e reduz (bordas suaves)
W, H = 1672, 941
GREEN = (51, 224, 42)
# janela da câmera (16:9)
WX, WY, WW = 40, 40, 1240
WH = round(WW * 9 / 16)
COL_X = WX + WW + 30          # coluna da direita
COL_W = W - COL_X - 40
BAR_Y = WY + WH + 30          # faixa de baixo
BAR_H = H - BAR_Y - 40


def s(v):
    return round(v * S)


def font(px, weight='Bold'):
    f = ImageFont.truetype(FONT, s(px))
    try:
        f.set_variation_by_name(weight)
    except Exception:
        pass
    return f


def trim(im):
    return im.crop(im.getchannel('A').point(lambda a: 255 if a > 10 else 0).getbbox())


def fit(im, mw, mh):
    k = min(mw / im.width, mh / im.height)
    return im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)


def logo_clara(im):
    """brilho médio da parte visível da logo (a logo já sem fundo) → True = logo clara (vai em card escuro)"""
    sm = im.copy()
    sm.thumbnail((200, 200))
    px = [(r, g, b) for r, g, b, a in sm.getdata() if a > 128]
    lum = sum(0.299 * r + 0.587 * g + 0.114 * b for r, g, b in px) / max(1, len(px)) / 255
    return lum > 0.6


def centro_y(im):
    """centro vertical pelo CORPO da logo (perna do p / acentos não puxam)"""
    a = im.getchannel('A')
    w, h = a.size
    px = a.load()
    rows = [sum(1 for x in range(0, w, 3) if px[x, y] > 128) for y in range(h)]
    mx = max(rows) or 1
    core = [y for y, c in enumerate(rows) if c >= mx * 0.30]
    return (core[0] + core[-1]) / 2 if core else h / 2


def fit_corpo(im, mw, mh):
    """cabe em mw x mh CENTRADO PELO CORPO: o lado mais comprido a partir do corpo (perna do p) também cabe"""
    cy = centro_y(im)
    k = min(mw / im.width, mh / im.height, (mh / 2) / max(cy, im.height - cy, 1))
    return im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)


def fundo():
    w, h = s(W), s(H)
    bg = Image.new('RGB', (w, h), (9, 14, 11))
    # degradê vertical grafite
    g = Image.linear_gradient('L').resize((w, h))
    bg = Image.composite(Image.new('RGB', (w, h), (6, 9, 7)), Image.new('RGB', (w, h), (17, 25, 20)), g)
    # listrado diagonal (o mesmo da logo da Copa), bem discreto
    st = Image.new('L', (w + h, h), 0)
    d = ImageDraw.Draw(st)
    for x in range(0, w + h, s(46)):
        d.polygon([(x, 0), (x + s(16), 0), (x + s(16) - h, h), (x - h, h)], fill=12)
    bg.paste((40, 70, 48), (0, 0), st.crop((0, 0, w, h)))
    # brilho verde suave nos cantos
    glow = Image.new('L', (w, h), 0)
    gd = ImageDraw.Draw(glow)
    gd.ellipse((-s(500), -s(500), s(500), s(400)), fill=60)
    gd.ellipse((w - s(420), h - s(380), w + s(420), h + s(380)), fill=70)
    glow = glow.filter(ImageFilter.GaussianBlur(s(140)))
    bg.paste(GREEN, (0, 0), glow)
    return bg.convert('RGBA')


def card(base, box, light, radius=22):
    x0, y0, x1, y1 = [s(v) for v in box]
    sh = Image.new('RGBA', base.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((x0, y0 + s(8), x1, y1 + s(8)), s(radius), fill=(0, 0, 0, 150))
    base.alpha_composite(sh.filter(ImageFilter.GaussianBlur(s(14))))
    d = ImageDraw.Draw(base)
    if light:
        d.rounded_rectangle((x0, y0, x1, y1), s(radius), fill=(244, 247, 244), outline=(255, 255, 255), width=s(2))
    else:
        d.rounded_rectangle((x0, y0, x1, y1), s(radius), fill=(12, 21, 18), outline=GREEN + (150,), width=s(2))


def tag(base, cx, y, text, px=30):
    """aba verde (mesma linguagem do placar/OFERECIMENTO do overlay)"""
    f = font(px)
    tw = base_text_w(text, f, s(4))
    h, pad, cut = s(px * 1.55), s(34), s(14)
    x0, x1 = s(cx) - tw // 2 - pad, s(cx) + tw // 2 + pad
    y0 = s(y)
    gl = Image.new('RGBA', base.size, (0, 0, 0, 0))
    ImageDraw.Draw(gl).rectangle((x0, y0, x1, y0 + h), fill=GREEN + (150,))
    base.alpha_composite(gl.filter(ImageFilter.GaussianBlur(s(12))))
    d = ImageDraw.Draw(base)
    d.polygon([(x0 + cut, y0), (x1 - cut, y0), (x1, y0 + h // 2), (x1 - cut, y0 + h), (x0 + cut, y0 + h), (x0, y0 + h // 2)], fill=GREEN)
    draw_spaced(d, (s(cx) - tw // 2, y0 + h // 2), text, f, s(4), (4, 16, 4))


def base_text_w(text, f, sp):
    return sum(f.getlength(c) for c in text) + sp * (len(text) - 1)


def draw_spaced(d, xy, text, f, sp, fill):
    x, cy = xy
    for c in text:
        d.text((x, cy), c, font=f, fill=fill, anchor='lm')
        x += f.getlength(c) + sp


def moldura(logo_file, light_logo, out):
    img = fundo()
    w, h = img.size
    # ── janela da câmera: borda verde com brilho + recorte transparente
    x0, y0, x1, y1 = s(WX), s(WY), s(WX + WW), s(WY + WH)
    R = s(18)
    gl = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(gl).rounded_rectangle((x0 - s(3), y0 - s(3), x1 + s(3), y1 + s(3)), R + s(3), outline=GREEN + (230,), width=s(6))
    img.alpha_composite(gl.filter(ImageFilter.GaussianBlur(s(10))))
    ImageDraw.Draw(img).rounded_rectangle((x0 - s(3), y0 - s(3), x1 + s(3), y1 + s(3)), R + s(3), outline=GREEN, width=s(4))
    hole = Image.new('L', img.size, 255)
    ImageDraw.Draw(hole).rounded_rectangle((x0, y0, x1, y1), R, fill=0)
    img.putalpha(hole)

    logo = trim(Image.open(logo_file).convert('RGBA'))
    copa = trim(Image.open(COPA).convert('RGBA'))
    cx = COL_X + COL_W / 2

    light_card = not light_logo
    # ── coluna: logo oficial da Copa em cima, OFERECIMENTO + card do patrocinador embaixo
    cp = fit(copa, s(COL_W - 10), s(250))
    sh = Image.new('RGBA', img.size, (0, 0, 0, 0))
    cpx, cpy = s(cx) - cp.width // 2, s(WY)
    sh.paste((0, 0, 0, 170), (cpx, cpy + s(10)), cp)
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(s(12))))
    img.alpha_composite(cp, (cpx, cpy))
    cy0, cy1 = WY + 250 + 70, WY + WH
    card(img, (COL_X, cy0, COL_X + COL_W, cy1), light_card)
    tag(img, cx, cy0 - 26, 'OFERECIMENTO', 28)
    lg = fit_corpo(logo, s(COL_W - 60), s(cy1 - cy0 - 90))
    img.alpha_composite(lg, (s(cx) - lg.width // 2, s((cy0 + cy1) / 2 + 8) - round(centro_y(lg))))

    # ── faixa de baixo: a logo do patrocinador, grande, num card do mesmo tom
    by0, by1 = BAR_Y, BAR_Y + BAR_H
    card(img, (WX, by0, W - 40, by1), light_card, 18)
    d = ImageDraw.Draw(img)
    for xa in (WX + 40, W - 40 - 40 - 220):
        d.rounded_rectangle((s(xa), s((by0 + by1) / 2) - s(2), s(xa + 220), s((by0 + by1) / 2) + s(2)), s(2), fill=GREEN)
    lg2 = fit_corpo(logo, s(W - 80 - 2 * 300 - 80), s(BAR_H - 40))
    img.alpha_composite(lg2, (s((WX + W - 40) / 2) - lg2.width // 2, s((by0 + by1) / 2) - round(centro_y(lg2))))
    img = img.resize((W, H), Image.LANCZOS)
    img.save(out)


def main():
    filt = sys.argv[1].lower() if len(sys.argv) > 1 else ''
    os.makedirs(OUT, exist_ok=True)
    man = {e['file']: e for e in json.load(open(os.path.join(SP, 'manifest.json'), encoding='utf-8-sig'))}
    man.setdefault('aperam.png', {'name': 'Aperam', 'tone': 'light'})
    for f in sorted(os.listdir(SP)):
        if not f.endswith('.png') or (filt and filt not in f.lower()):
            continue
        e = man.get(f, {})
        src = os.path.join(SEM_FUNDO, f) if os.path.exists(os.path.join(SEM_FUNDO, f)) else os.path.join(SP, f)
        name = (e.get('name') or f[:-4]).replace('.png', '')
        out = os.path.join(OUT, f'Moldura - {name}.png')
        moldura(src, logo_clara(trim(Image.open(src).convert('RGBA'))), out)
        print('ok', out)


if __name__ == '__main__':
    main()
