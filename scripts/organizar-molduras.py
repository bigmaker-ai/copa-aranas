"""
ORGANIZA AS MOLDURAS DE PATROCÍNIO (as artes da tela de patrocínio, com a janela transparente do jogo)
 1) renomeia pra "Moldura - <Patrocinador>.png" (mapa abaixo: nome que veio → patrocinador)
 2) conserta transparência FORA da janela do jogo (vazamentos na borda): preenche com a imagem ao redor
 3) a pasta "artes lado tela" (a que o sistema usa) passa a ter SÓ estas; as antigas vão pra "_molduras antigas"
Uso: python scripts/organizar-molduras.py
"""
import os
import shutil
from datetime import date

import cv2
import numpy as np
from PIL import Image

BASE = r'D:\Freelas\03 - Copa Aranãs\00 - Arquivos\02 - Patrocinadores'
SRC = os.path.join(BASE, 'molduras-patrocinio')
USO = os.path.join(BASE, 'artes lado tela')
ANTIGAS = os.path.join(BASE, '_molduras antigas', date.today().isoformat())

# palavra do nome que veio → nome final (mesmos nomes que o sistema já conhece)
MAPA = [
    ('Café Aranãs', 'Café Aranãs'), ('preto e vermelho', 'Malharia Capelinha'), ('Estruturas REM', 'Estruturas REM'),
    ('Sicoob', 'Sicoob Credijequitinhonha'), ('Vale Ticket', 'Vale Ticket'), ('pão artesanal', 'Sao Geraldo Panificados'),
    ('coxinhas', 'Tia Te Salgados'), ('Vosale', 'Vosale Temperos'), ('Cordeiro', 'Cordeiro Atacarejo'), ('COC', 'COC'),
    ('gelados', 'Sorvetes do Vale'), ('Atual Comunica', 'Atual Comunicacao'), ('BioSolo', 'BioSolo Agronegocios'),
    ('BKP NET', 'BKP Net'), ('eucalipto', 'Aperam'), ('Fénix', 'Fenix Seguranca'), ('som automóvel', 'Garagem Sound'),
    ('preto e dourado', 'DAN Imports'), ('vermelho com janela', 'Aranas Contabilidade'), ('municipal de Capelinha', 'Prefeitura de Capelinha'),
    ('municipal de desporto', 'Secretaria de Esportes e Lazer'), ('Ótica Bicalho', 'Otica Bicalho'), ('troféu', 'Minas Eventos'),
]


def nome_final(f):
    if f.startswith('Moldura - '):
        return f
    for chave, nome in MAPA:
        if chave.lower() in f.lower():
            return f'Moldura - {nome}.png'
    return None


def consertar(path):
    """transparência fora da janela (a área ligada ao centro) → opaca, preenchida com a imagem ao redor"""
    im = np.asarray(Image.open(path).convert('RGBA')).copy()
    a = im[..., 3]
    h, w = a.shape
    furo = (a < 16).astype(np.uint8)
    # janela = componente transparente que contém o ponto mais perto do centro
    n, lab = cv2.connectedComponents(furo, connectivity=4)
    ys, xs = np.where(furo > 0)
    if not len(ys):
        return 0
    k = np.argmin((ys - h * 0.45) ** 2 + (xs - w * 0.4) ** 2)
    janela = lab == lab[ys[k], xs[k]]
    # janela + uma margem de 3 px (a borda suave dela fica como está)
    janela_m = cv2.dilate(janela.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
    vaza = (a < 250) & ~janela_m
    qtd = int(vaza.sum())
    if qtd == 0:
        return 0
    rgb = cv2.cvtColor(im[..., :3], cv2.COLOR_RGB2BGR)
    rgb = cv2.inpaint(rgb, vaza.astype(np.uint8) * 255, 9, cv2.INPAINT_TELEA)
    im[..., :3] = cv2.cvtColor(rgb, cv2.COLOR_BGR2RGB)
    im[..., 3][vaza] = 255
    Image.fromarray(im, 'RGBA').save(path)
    return qtd


def main():
    feitos = []
    for f in sorted(os.listdir(SRC)):
        if not f.lower().endswith('.png'):
            continue
        novo = nome_final(f)
        if not novo:
            print('⚠ não reconheci:', f)
            continue
        if novo != f:
            os.replace(os.path.join(SRC, f), os.path.join(SRC, novo))
        px = consertar(os.path.join(SRC, novo))
        feitos.append(novo)
        print(f'{novo:52s} {"(consertei " + str(px) + " px vazados)" if px else ""}')
    # pasta que o sistema usa: só as novas (as antigas vão pro arquivo)
    os.makedirs(USO, exist_ok=True)
    velhas = [f for f in os.listdir(USO) if f.lower().endswith(('.png', '.jpg', '.jpeg', '.webp'))]
    if velhas:
        os.makedirs(ANTIGAS, exist_ok=True)
        for f in velhas:
            shutil.move(os.path.join(USO, f), os.path.join(ANTIGAS, f))
    for f in feitos:
        shutil.copy2(os.path.join(SRC, f), os.path.join(USO, f))
    print(f'\n{len(feitos)} molduras → "{USO}"  ({len(velhas)} antigas guardadas em "{ANTIGAS}")')


if __name__ == '__main__':
    main()
