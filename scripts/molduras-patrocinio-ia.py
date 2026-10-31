"""
MOLDURAS DE PATROCÍNIO COM ARTE 3D (1672x941, janela 16:9 transparente pra câmera).
A IA (OpenAI) gera SÓ a cena 3D do patrocinador (sem texto/logos); por cima vão: a janela com borda
metálica/verde, painéis de vidro fosco com a LOGO ORIGINAL do patrocinador em destaque e a logo oficial
da Copa Aranãs (menor). Nada de ícones, tópicos ou slogans inventados.
Uso:  python scripts/molduras-patrocinio-ia.py <filtro>     (TEMA por patrocinador no dicionário abaixo)
"""
import base64
import importlib.util
import io
import json
import os
import re
import sys
import urllib.request

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('mold', os.path.join(HERE, 'molduras-patrocinio.py'))
M = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(M)
s, font, trim, fit_corpo, centro_y, logo_clara, tag = M.s, M.font, M.trim, M.fit_corpo, M.centro_y, M.logo_clara, M.tag
W, H, WX, WY, WW, WH, COL_X, COL_W, BAR_Y, BAR_H, GREEN = M.W, M.H, M.WX, M.WY, M.WW, M.WH, M.COL_X, M.COL_W, M.BAR_Y, M.BAR_H, M.GREEN

KEY_FILE = r'D:\Documentos\Big Editor\api key\api gpt.txt'
MODEL = os.environ.get('MODELO', 'gpt-image-1')

# tema 3D de cada patrocinador (o que aparece na arte) + cor de destaque
TEMA = {
    'aperam.png': ('polished stainless steel coils, stacked brushed steel sheets and curved chrome metal ribbons, '
                   'molten orange glow and sparks like a modern steel mill', 'orange (#f47a20)'),
    'centro-educacional-crescer-horizontal.png': (
        'a cheerful modern school scene in 3D: stacked colorful books, giant pencils, a glossy world globe, a graduation cap '
        'with tassel, paper airplanes and floating alphabet blocks (blank faces, no letters), soft playful shapes',
        'turquoise (#2bb5b8) and warm orange (#f26b3a)'),
}


def key():
    m = re.search(r'sk-[A-Za-z0-9_\-]{20,}', open(KEY_FILE, encoding='utf-8', errors='ignore').read())
    if not m:
        sys.exit('chave da OpenAI não encontrada')
    return m.group(0)


def gerar(tema, cor):
    prompt = (
        'Premium 3D sports TV broadcast sponsor frame artwork, photorealistic octane render, cinematic lighting, '
        f'night football stadium with bokeh lights in the far background. Hero 3D elements: {tema}, with {cor} light accents '
        'and a subtle emerald green rim light. LAYOUT (very important): the image is a frame around a video. '
        'The LEFT 78% of the width and TOP 80% of the height is completely EMPTY plain dark (no objects at all, the video covers it). '
        'All hero 3D elements live ONLY in a narrow vertical column on the far right (the rightmost 20% of the width, from top to bottom) '
        'and in a low horizontal strip along the bottom edge (the bottom 18% of the height), forming an L shape; scale the objects '
        'small enough to fit inside that narrow column (stack them vertically), and let them be cut by the right and bottom edges. '
        'rich, detailed and dynamic, extending to the edges. Absolutely NO text, NO letters, NO numbers, NO logos, NO icons, NO UI.')
    body = json.dumps({'model': MODEL, 'prompt': prompt, 'size': '1536x1024', 'quality': 'high', 'n': 1}).encode()
    req = urllib.request.Request('https://api.openai.com/v1/images/generations', data=body,
                                 headers={'Authorization': 'Bearer ' + key(), 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            d = json.loads(r.read())
    except urllib.error.HTTPError as e:
        sys.exit('OpenAI: ' + re.sub(r'sk-[A-Za-z0-9_\-]+', 'sk-***', e.read().decode(errors='ignore')[:400]))
    return Image.open(io.BytesIO(base64.b64decode(d['data'][0]['b64_json']))).convert('RGB')


def cobrir(im, w, h):
    k = max(w / im.width, h / im.height)
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    x, y = (im.width - w) // 2, (im.height - h) // 2
    return im.crop((x, y, x + w, y + h))


def vidro(img, box, r, light=False):
    """painel de vidro fosco: desfoca o que está atrás, escurece (ou clareia), borda chanfrada"""
    x0, y0, x1, y1 = [s(v) for v in box]
    R = s(r)
    sh = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((x0, y0 + s(10), x1, y1 + s(10)), R, fill=(0, 0, 0, 170))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(s(18))))
    reg = img.crop((x0, y0, x1, y1)).filter(ImageFilter.GaussianBlur(s(14)))
    tint = Image.new('RGBA', reg.size, (246, 248, 246, 225) if light else (6, 12, 9, 150))
    reg = Image.alpha_composite(reg, tint)
    # brilho de vidro em cima
    g = Image.linear_gradient('L').resize(reg.size).point(lambda v: int((255 - v) * 0.16))
    reg.paste((255, 255, 255), (0, 0), g)
    mask = Image.new('L', reg.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, reg.width - 1, reg.height - 1), R, fill=255)
    img.paste(reg, (x0, y0), mask)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x0, y0, x1, y1), R, outline=(255, 255, 255, 90), width=s(2))
    d.rounded_rectangle((x0 + s(3), y0 + s(3), x1 - s(3), y1 - s(3)), R - s(3), outline=(0, 0, 0, 60), width=s(1))


def moldura(logo_file, tema, cor, out, fundo_ia=None):
    fundo = fundo_ia or gerar(tema, cor)
    img = cobrir(fundo, s(W), s(H)).convert('RGBA')
    logo = trim(Image.open(logo_file).convert('RGBA'))
    copa = trim(Image.open(M.COPA).convert('RGBA'))
    light_card = not logo_clara(logo)
    cx = COL_X + COL_W / 2

    # ── janela: aro metálico + brilho verde, recorte transparente
    x0, y0, x1, y1 = s(WX), s(WY), s(WX + WW), s(WY + WH)
    R = s(18)
    sh = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((x0 - s(8), y0 - s(4), x1 + s(8), y1 + s(16)), R + s(8), fill=(0, 0, 0, 200))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(s(16))))
    gl = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(gl).rounded_rectangle((x0 - s(6), y0 - s(6), x1 + s(6), y1 + s(6)), R + s(6), outline=GREEN + (255,), width=s(6))
    img.alpha_composite(gl.filter(ImageFilter.GaussianBlur(s(12))))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x0 - s(8), y0 - s(8), x1 + s(8), y1 + s(8)), R + s(8), outline=(200, 206, 210), width=s(5))  # aro de aço
    d.rounded_rectangle((x0 - s(8), y0 - s(8), x1 + s(8), y1 + s(8)), R + s(8), outline=(255, 255, 255, 120), width=s(1))
    d.rounded_rectangle((x0 - s(3), y0 - s(3), x1 + s(3), y1 + s(3)), R + s(3), outline=GREEN, width=s(3))

    # ── coluna: OFERECIMENTO + placa com a logo do patrocinador (o destaque); a arte 3D aparece embaixo
    py0, py1 = WY + 40, WY + 300
    vidro(img, (COL_X, py0, COL_X + COL_W, py1), 22, light_card)
    tag(img, cx, py0 - 24, 'OFERECIMENTO', 26)
    lg = fit_corpo(logo, s(COL_W - 40), s(py1 - py0 - 70))
    img.alpha_composite(lg, (s(cx) - lg.width // 2, s((py0 + py1) / 2 + 10) - round(centro_y(lg))))
    # logo oficial da Copa no canto de baixo (sobre a arte)
    cp = M.fit(copa, s(COL_W - 40), s(BAR_H + 10))
    cpx, cpy = s(cx) - cp.width // 2, s(BAR_Y + BAR_H / 2 + 4) - cp.height // 2
    shc = Image.new('RGBA', img.size, (0, 0, 0, 0))
    shc.paste((0, 0, 0, 200), (cpx, cpy + s(8)), cp)
    img.alpha_composite(shc.filter(ImageFilter.GaussianBlur(s(12))))
    img.alpha_composite(cp, (cpx, cpy))

    # ── faixa de baixo: logo do patrocinador de novo, grande
    by0, by1 = BAR_Y + 4, BAR_Y + BAR_H
    vidro(img, (WX, by0, WX + WW, by1), 18, light_card)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((s(WX + 26), s(by0), s(WX + 246), s(by0) + s(4)), s(2), fill=GREEN)
    lg2 = fit_corpo(logo, s(WW - 300), s(BAR_H - 44))
    img.alpha_composite(lg2, (s(WX + WW / 2) - lg2.width // 2, s((by0 + by1) / 2) - round(centro_y(lg2))))

    hole = Image.new('L', img.size, 255)
    ImageDraw.Draw(hole).rounded_rectangle((x0, y0, x1, y1), R, fill=0)
    img.putalpha(hole)
    img.resize((W, H), Image.LANCZOS).save(out)
    fundo.save(os.path.splitext(out)[0] + ' - fundo ia.png')


def main():
    filt = sys.argv[1].lower()
    os.makedirs(M.OUT, exist_ok=True)
    man = {e['file']: e for e in json.load(open(os.path.join(M.SP, 'manifest.json'), encoding='utf-8-sig'))}
    man.setdefault('aperam.png', {'name': 'Aperam'})
    for f in sorted(os.listdir(M.SP)):
        if not f.endswith('.png') or filt not in f.lower():
            continue
        tema, cor = TEMA.get(f, ('elegant abstract 3D glossy shapes and light ribbons', 'the brand color'))
        src = os.path.join(M.SEM_FUNDO, f) if os.path.exists(os.path.join(M.SEM_FUNDO, f)) else os.path.join(M.SP, f)
        name = (man.get(f, {}).get('name') or f[:-4]).replace('.png', '')
        out = os.path.join(M.OUT, f'Moldura - {name}.png')
        reuse = os.environ.get('REUSAR') and os.path.exists(os.path.splitext(out)[0] + ' - fundo ia.png')
        moldura(src, tema, cor, out, Image.open(os.path.splitext(out)[0] + ' - fundo ia.png').convert('RGB') if reuse else None)
        print('ok', out)


if __name__ == '__main__':
    main()
