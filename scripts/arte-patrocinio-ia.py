"""
ARTE DE PATROCINADOR POR IA — fundo gerado pela OpenAI (gpt-image-1-mini) + a LOGO ORIGINAL por cima.
Tamanho do card do patrocínio (tela de período / OFERECIMENTO): área 860x200 → gera 1720x400.
A chave é lida de D:\\Documentos\\Big Editor\\api key\\api gpt.txt (nunca é impressa).
Uso:  python scripts/arte-patrocinio-ia.py <logo.png> <saida.png> ["descrição do estilo"]
"""
import base64
import io
import json
import os
import re
import sys
import urllib.request

from PIL import Image, ImageFilter

KEY_FILE = r'D:\Documentos\Big Editor\api key\api gpt.txt'
W, H = 1720, 400
N = int(os.environ.get('OPCOES', '1'))  # quantas opções gerar de uma vez


def key():
    k = os.environ.get('OPENAI_API_KEY') or ''
    if not k:
        m = re.search(r'sk-[A-Za-z0-9_\-]{20,}', open(KEY_FILE, encoding='utf-8', errors='ignore').read())
        k = m.group(0) if m else ''
    if not k:
        sys.exit('chave da OpenAI não encontrada')
    return k


def gerar_fundo(estilo):
    prompt = (
        'Ultra wide premium sports broadcast sponsor banner background, cinematic, high-end TV graphics. '
        + estilo +
        ' COMPOSITION: this will be cropped to a very wide horizontal strip (4.3:1) taken from the MIDDLE third of the image, '
        'so put ALL the visual interest inside the middle horizontal band: dynamic elements must cross that band from the left edge '
        'and from the right edge toward the center (light trails, chrome blades, glowing lines, metal panels with depth). '
        'Top and bottom thirds can be plain dark. Leave a calm darker zone in the exact center of the band for a white logo placed later. '
        'Absolutely NO text, NO letters, NO numbers, NO logos, NO watermarks. Sharp, detailed, 4k quality.'
    )
    body = json.dumps({'model': 'gpt-image-1-mini', 'prompt': prompt, 'size': '1536x1024', 'quality': 'high', 'n': N}).encode()
    req = urllib.request.Request('https://api.openai.com/v1/images/generations', data=body,
                                 headers={'Authorization': 'Bearer ' + key(), 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=180) as r:
        d = json.loads(r.read())
    return [Image.open(io.BytesIO(base64.b64decode(x['b64_json']))).convert('RGB') for x in d['data']]


def montar(fundo, logo_path, out):
    # recorta a faixa larga do meio (proporção do card) e amplia pra 1720x400
    fw, fh = fundo.size
    band_h = round(fw * H / W)
    y0 = (fh - band_h) // 2
    bg = fundo.crop((0, y0, fw, y0 + band_h)).resize((W, H), Image.LANCZOS)
    logo = Image.open(logo_path).convert('RGBA')
    bb = logo.getchannel('A').point(lambda a: 255 if a > 10 else 0).getbbox()
    logo = logo.crop(bb)
    # logo GRANDE: até 62% da largura e 62% da altura do card
    k = min(W * 0.62 / logo.width, H * 0.62 / logo.height)
    logo = logo.resize((round(logo.width * k), round(logo.height * k)), Image.LANCZOS)
    x, y = (W - logo.width) // 2, (H - logo.height) // 2
    # sombra suave atrás da logo (destaca do fundo)
    sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    a = logo.getchannel('A').point(lambda v: v * 0.75)
    sh.paste(Image.new('RGBA', logo.size, (0, 0, 0, 255)), (x, y + 6), a)
    sh = sh.filter(ImageFilter.GaussianBlur(14))
    img = Image.alpha_composite(bg.convert('RGBA'), sh)
    img.alpha_composite(logo, (x, y))
    img.convert('RGB').save(out, quality=95)
    fundo.save(os.path.splitext(out)[0] + '-fundo-ia.png')


if __name__ == '__main__':
    logo, out = sys.argv[1], sys.argv[2]
    estilo = sys.argv[3] if len(sys.argv) > 3 else (
        'Brushed stainless steel and polished chrome surfaces with elegant diagonal reflections, deep charcoal and graphite tones, '
        'subtle emerald green neon light streaks and soft green glow at the edges (football tournament vibe), '
        'fine metallic texture, modern industrial luxury.')
    for i, fundo in enumerate(gerar_fundo(estilo), 1):
        o = out if N == 1 else os.path.splitext(out)[0] + f'-opcao{i}' + os.path.splitext(out)[1]
        montar(fundo, logo, o)
        print('ok', o)
