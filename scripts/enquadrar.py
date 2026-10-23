"""
ENQUADRAR (Google Meet na tela de bate-papo): acha os rostos numa foto da janela do Meet.
Uso: python enquadrar.py <imagem>  →  imprime JSON {"w":..,"h":..,"faces":[[x,y,w,h,score],...]}
(YuNet do OpenCV, o mesmo modelo dos rostos dos jogadores; OpenCV não abre caminho com acento → copia pro temp)
"""
import json
import os
import shutil
import sys
import tempfile

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL = os.path.join(ROOT, 'scripts', 'models', 'face_detection_yunet_2023mar.onnx')


def main():
    img = cv2.imdecode(np.fromfile(sys.argv[1], dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        print(json.dumps({'error': 'imagem não abriu'}))
        return
    h, w = img.shape[:2]
    tmp_model = os.path.join(tempfile.gettempdir(), 'copa_yunet.onnx')
    if not os.path.exists(tmp_model):
        shutil.copyfile(MODEL, tmp_model)
    # detecta numa cópia menor (rápido) e devolve nas coordenadas da imagem original
    k = min(1.0, 960.0 / max(w, h))
    small = cv2.resize(img, (int(w * k), int(h * k))) if k < 1 else img
    det = cv2.FaceDetectorYN.create(tmp_model, '', (small.shape[1], small.shape[0]), 0.6, 0.3, 50)
    _, faces = det.detect(small)
    out = []
    if faces is not None:
        for f in faces:
            x, y, fw, fh = (float(v) / k for v in f[:4])
            out.append([round(x), round(y), round(fw), round(fh), round(float(f[-1]), 3)])
    print(json.dumps({'w': w, 'h': h, 'faces': out}))


if __name__ == '__main__':
    main()
