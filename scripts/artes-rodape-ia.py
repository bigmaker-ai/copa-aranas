"""
CARDS DE PATROCINADOR DO RODAPÉ (barra OFERECIMENTO) — uma arte por empresa, 1720x400.
Fundo gerado pela OpenAI (gpt-image-1-mini) + a LOGO ORIGINAL por cima, grande e centralizada pelo
"corpo" da logo (a perna do p / partes que descem não puxam o centro).
Contraste: logo clara → fundo escuro; logo escura/colorida → fundo claro (manifest "tone").
A luz de destaque usa a cor da própria marca + um toque do verde da Copa.
Uso:  python scripts/artes-rodape-ia.py [filtro]      (sem filtro = todos)
Também copia pra overlay/public/sponsors-arte/rodape/<logo>.jpg e atualiza overlay/src/sponsorArts.ts.
"""
import base64
import colorsys
import concurrent.futures as cf
import io
import json
import os
import re
import sys
import urllib.request

from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SP = os.path.join(ROOT, 'overlay', 'public', 'sponsors')
OUT = r'D:\Freelas\03 - Copa Aranãs\00 - Arquivos\04 - Artes transmissão\cards patrocinios\Rodapé'
KEY_FILE = r'D:\Documentos\Big Editor\api key\api gpt.txt'
W, H = 1720, 400
# logos que vieram com fundo branco: versão sem fundo (scripts/remover-fundo-branco.py) + fundo da arte forçado
ARTE_OVERLAY = os.path.join(ROOT, 'overlay', 'public', 'sponsors-arte', 'rodape')
SEM_FUNDO = os.path.join(ROOT, 'overlay', 'public', 'sponsors-arte', 'sem-fundo')
FUNDO_CLARO = {'cordeiro-atacarejo-colorida.png', 'coc.png'}  # face branca encosta na borda / verde escuro → fundo claro


def key():
    k = os.environ.get('OPENAI_API_KEY') or ''
    if not k:
        m = re.search(r'sk-[A-Za-z0-9_\-]{20,}', open(KEY_FILE, encoding='utf-8', errors='ignore').read())
        k = m.group(0) if m else ''
    if not k:
        sys.exit('chave da OpenAI não encontrada')
    return k


def trim(im):
    bb = im.getchannel('A').point(lambda a: 255 if a > 10 else 0).getbbox()
    return im.crop(bb)


def accent(im):
    """cor mais marcante da logo (saturada, nem branca nem preta) → hex; None se a logo for neutra"""
    small = im.copy()
    small.thumbnail((160, 160))
    best = {}
    for r, g, b, a in list(small.getdata()):
        if a < 128:
            continue
        h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
        if s < 0.35 or l < 0.15 or l > 0.85:
            continue
        k = (round(h * 12) % 12)
        best.setdefault(k, []).append((r, g, b))
    if not best:
        return None
    grp = max(best.values(), key=len)
    if len(grp) < 30:
        return None
    r, g, b = [sum(c[i] for c in grp) // len(grp) for i in range(3)]
    return '#%02x%02x%02x' % (r, g, b)


def optical_center_y(logo):
    """centro vertical pelo CORPO da logo: linhas com bastante tinta (ignora perna do p, acentos, pontas)"""
    a = logo.getchannel('A')
    w, h = a.size
    px = a.load()
    rows = [sum(1 for x in range(0, w, 2) if px[x, y] > 128) for y in range(h)]
    mx = max(rows) or 1
    core = [y for y, c in enumerate(rows) if c >= mx * 0.30]
    if not core:
        return h / 2
    return (core[0] + core[-1]) / 2


def prompt_for(tone_dark_bg, cor):
    acc = f'accent light color {cor} (the brand color)' if cor else 'accent light in elegant silver'
    if tone_dark_bg:
        base = ('deep charcoal and graphite brushed metal surface with depth, '
                f'dynamic glowing light trails and chrome blades in {acc}, plus a subtle touch of emerald green neon, ')
        center = 'a calm, darker clean zone in the exact center'
    else:
        base = ('bright clean white and light silver satin brushed aluminum surface, soft studio lighting with gentle shadows, '
                f'elegant flowing light ribbons and glossy panels in {acc}, plus a very subtle touch of emerald green, ')
        center = 'a calm, very light, clean near-white zone in the exact center'
    return ('Ultra wide premium sports broadcast sponsor banner background, cinematic high-end TV graphics, ' + base +
            'COMPOSITION: it will be cropped to a very wide horizontal strip (4.3:1) from the MIDDLE third of the image, so put all '
            'the visual interest inside that middle band, entering from the left and right edges toward the center, with '
            + center + ' reserved for a logo placed later: the central 65% of the width must stay free of strong shapes, panels or '
            'saturated color (decorations only at the far left and far right ends). Absolutely NO text, NO letters, NO numbers, NO logos, NO watermarks. '
            'Sharp, detailed, 4k.')


def gerar(prompt):
    body = json.dumps({'model': 'gpt-image-1-mini', 'prompt': prompt, 'size': '1536x1024', 'quality': 'high', 'n': 1}).encode()
    req = urllib.request.Request('https://api.openai.com/v1/images/generations', data=body,
                                 headers={'Authorization': 'Bearer ' + key(), 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=240) as r:
        d = json.loads(r.read())
    return Image.open(io.BytesIO(base64.b64decode(d['data'][0]['b64_json']))).convert('RGB')


def montar(fundo, logo, dark_bg, out):
    fw, fh = fundo.size
    band_h = round(fw * H / W)
    y0 = (fh - band_h) // 2
    bg = fundo.crop((0, y0, fw, y0 + band_h)).resize((W, H), Image.LANCZOS).convert('RGBA')
    # logo GRANDE: até 62% da largura e 66% da altura do card
    k = min(W * 0.62 / logo.width, H * 0.66 / logo.height)
    # centrado pelo CORPO e ainda com margem: o lado mais comprido a partir do corpo (ex.: perna do p) cabe
    M = 30
    cy = optical_center_y(logo)
    k = min(k, (H / 2 - M) / max(cy, logo.height - cy, 1))
    lg = logo.resize((round(logo.width * k), round(logo.height * k)), Image.LANCZOS)
    x = (W - lg.width) // 2
    y = round(H / 2 - optical_center_y(lg))
    sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    alpha = lg.getchannel('A').point(lambda v: v * (0.75 if dark_bg else 0.35))
    sh.paste(Image.new('RGBA', lg.size, (0, 0, 0, 255)), (x, y + 6), alpha)
    sh = sh.filter(ImageFilter.GaussianBlur(14))
    img = Image.alpha_composite(bg, sh)
    img.alpha_composite(lg, (x, y))
    img.convert('RGB').save(out, quality=95)


def job(f, name, tone):
    src = os.path.join(SEM_FUNDO, f) if os.path.exists(os.path.join(SEM_FUNDO, f)) else os.path.join(SP, f)
    logo = trim(Image.open(src).convert('RGBA'))
    dark_bg = tone != 'dark' and f not in FUNDO_CLARO  # tone = brilho da LOGO: clara (light) → fundo escuro
    cor = accent(logo)
    fundo = gerar(prompt_for(dark_bg, cor))
    out = os.path.join(OUT, f'{name}.jpg')
    montar(fundo, logo, dark_bg, out)
    # cópia pro overlay (cards de patrocínio usam a arte pelo nome do arquivo da logo)
    Image.open(out).save(os.path.join(ARTE_OVERLAY, os.path.splitext(f)[0] + '.jpg'), quality=88)
    return f'{name} ({"fundo escuro" if dark_bg else "fundo claro"}, cor {cor or "neutra"})'


def main():
    filt = sys.argv[1].lower() if len(sys.argv) > 1 else ''
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(ARTE_OVERLAY, exist_ok=True)
    man = {e['file']: e for e in json.load(open(os.path.join(SP, 'manifest.json'), encoding='utf-8-sig'))}
    man.setdefault('aperam.png', {'name': 'APERAM', 'tone': 'light'})
    todos = []
    for f in sorted(os.listdir(SP)):
        if not f.endswith('.png'):
            continue
        e = man.get(f, {})
        name = (e.get('name') or os.path.splitext(f)[0]).replace('.png', '').upper()
        if filt and filt not in (f + name).lower():
            continue
        if os.environ.get('PULAR') and os.environ['PULAR'].lower() in (f + name).lower():
            continue
        todos.append((f, name, e.get('tone', 'light')))
    with cf.ThreadPoolExecutor(3) as ex:
        futs = {ex.submit(job, *t): t for t in todos}
        for fu in cf.as_completed(futs):
            try:
                print('ok', fu.result(), flush=True)
            except Exception as e:
                print('ERRO', futs[fu][1], re.sub(r'sk-[A-Za-z0-9_\-]+', 'sk-***', str(e)), flush=True)
    escrever_lista()


def escrever_lista():
    """overlay/src/sponsorArts.ts: quais logos têm arte (depois rode npm run build:app)"""
    bases = sorted(os.path.splitext(f)[0] for f in os.listdir(ARTE_OVERLAY) if f.endswith('.jpg'))
    ts = os.path.join(ROOT, 'overlay', 'src', 'sponsorArts.ts')
    s = open(ts, encoding='utf-8').read()
    s = re.sub(r'new Set<string>\(\[.*?\]\)', 'new Set<string>(' + json.dumps(bases, indent=2) + ')', s, flags=re.S)
    open(ts, 'w', encoding='utf-8').write(s)


if __name__ == '__main__':
    main()
