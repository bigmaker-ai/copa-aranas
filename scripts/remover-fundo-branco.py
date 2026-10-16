"""
REMOVE O FUNDO BRANCO de logos que vieram sem transparência (ex.: Cordeiro, COC).
 - modo "borda": apaga só o branco ligado à borda da imagem (mantém branco DENTRO da logo, ex.: letras do Cordeiro)
 - modo "tudo":  apaga todo branco (logo sem branco nenhum, ex.: COC — inclusive o miolo do "o")
Nas bordas, "desmistura" o branco (alpha + cor corrigida) pra não ficar halo branco em fundo escuro.
Uso: python scripts/remover-fundo-branco.py <entrada.png> <saida.png> [borda|tudo]
"""
import sys

import cv2
import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
modo = sys.argv[3] if len(sys.argv) > 3 else 'borda'
im = np.asarray(Image.open(src).convert('RGB')).astype(np.float32)
dist = 255 - im.min(axis=2)              # 0 = branco puro
quase = dist < 40                        # "fundo" candidato
if modo == 'tudo':
    fundo = quase
else:
    _, lab = cv2.connectedComponents(quase.astype(np.uint8), connectivity=4)
    ids = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    fundo = np.isin(lab, ids[ids > 0])
# faixa de transição: fundo + 3px em volta → alpha suave pela "distância do branco"
faixa = cv2.dilate(fundo.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=3).astype(bool) if modo != 'tudo' else np.ones_like(fundo)
a = np.ones(dist.shape, np.float32)
soft = np.clip((dist - 8) / 90, 0, 1)    # branco→0, cor→1
a[faixa] = soft[faixa]
a[fundo & (dist < 8)] = 0
# desmistura: c = a*F + (1-a)*255  →  F = (c - (1-a)*255)/a
A = np.maximum(a, 1e-3)[..., None]
F = np.clip((im - (1 - A) * 255) / A, 0, 255)
out = np.dstack([np.where(faixa[..., None], F, im), a * 255]).astype(np.uint8)
Image.fromarray(out, 'RGBA').save(dst)
print('ok', dst)
