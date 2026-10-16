"""
ROSTOS: gera uma versão QUADRADA de cada foto de jogador/técnico com o ROSTO no centro
(pra bolinha do app e das animações mostrarem o rosto, não o peito).

  overlay/public/players/<time>/<n>.png|jpg  →  overlay/public/rostos/players/<time>/<n>.png|jpg
  overlay/public/coaches/<time>/<x>.png|jpg  →  overlay/public/rostos/coaches/<time>/<x>.png|jpg

Acha o rosto com o detector YuNet do OpenCV (scripts/models). Sem rosto achado: corta o topo
central (as fotos recortadas têm a cabeça no alto). Só refaz o que mudou.
Uso:  python scripts/rostos.py
"""
import os
import sys

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(ROOT, 'overlay', 'public')
OUT = os.path.join(PUB, 'rostos')
MODEL = os.path.join(ROOT, 'scripts', 'models', 'face_detection_yunet_2023mar.onnx')
SIZE = 320  # lado do quadrado gerado
EXTS = ('.png', '.jpg', '.jpeg', '.webp')


def read(path):
    data = np.fromfile(path, dtype=np.uint8)  # caminho com acento no Windows
    return cv2.imdecode(data, cv2.IMREAD_UNCHANGED)


def write(path, img):
    ext = os.path.splitext(path)[1].lower()
    ok, buf = cv2.imencode('.png' if ext == '.png' else '.jpg', img, [] if ext == '.png' else [cv2.IMWRITE_JPEG_QUALITY, 88])
    if ok:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        buf.tofile(path)


def face_box(det, img):
    """maior rosto (x, y, w, h) ou None"""
    bgr = img[:, :, :3] if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    if img.ndim == 3 and img.shape[2] == 4:
        # fundo transparente vira branco (o detector não entende alfa)
        a = img[:, :, 3:4].astype(np.float32) / 255
        bgr = (bgr.astype(np.float32) * a + 255 * (1 - a)).astype(np.uint8)
    h, w = bgr.shape[:2]
    scale = 640 / max(h, w) if max(h, w) > 640 else 1.0
    small = cv2.resize(bgr, (int(w * scale), int(h * scale))) if scale != 1 else bgr
    det.setInputSize((small.shape[1], small.shape[0]))
    _, faces = det.detect(small)
    if faces is None or not len(faces):
        return None
    f = max(faces, key=lambda r: r[2] * r[3] * r[14])  # maior × mais confiável
    if f[14] < 0.6:
        return None
    x, y, fw, fh = (f[:4] / scale).tolist()
    return x, y, fw, fh


def crop_square(img, box):
    h, w = img.shape[:2]
    if box:
        x, y, fw, fh = box
        cx, cy = x + fw / 2, y + fh / 2 + fh * 0.12  # um pouco abaixo do centro do rosto (pega o queixo)
        side = max(fw, fh) * 2.3  # cabeça inteira + começo do ombro
    else:
        side = min(w, h * 0.62)
        cx, cy = w / 2, side / 2
    side = min(side, w, h)
    x0 = int(round(min(max(cx - side / 2, 0), w - side)))
    y0 = int(round(min(max(cy - side / 2, 0), h - side)))
    s = int(round(side))
    sq = img[y0:y0 + s, x0:x0 + s]
    return cv2.resize(sq, (SIZE, SIZE), interpolation=cv2.INTER_AREA)


def main():
    # o OpenCV não abre caminho com acento ("Aranãs", "Automação"): usa uma cópia num caminho simples
    import shutil, tempfile
    tmp_model = os.path.join(tempfile.gettempdir(), 'copa_yunet.onnx')
    if not os.path.exists(tmp_model) or os.path.getsize(tmp_model) != os.path.getsize(MODEL):
        shutil.copyfile(MODEL, tmp_model)
    det = cv2.FaceDetectorYN.create(tmp_model, '', (320, 320), 0.6, 0.3, 50)
    made = skipped = noface = 0
    for kind in ('players', 'coaches'):
        base = os.path.join(PUB, kind)
        if not os.path.isdir(base):
            continue
        for dirpath, _, files in os.walk(base):
            for fn in files:
                if not fn.lower().endswith(EXTS):
                    continue
                src = os.path.join(dirpath, fn)
                rel = os.path.relpath(src, PUB)
                dst = os.path.join(OUT, rel)
                if fn.lower().endswith('.webp'):
                    dst = os.path.splitext(dst)[0] + '.png'
                if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(src):
                    skipped += 1
                    continue
                img = read(src)
                if img is None:
                    continue
                box = face_box(det, img)
                if not box:
                    noface += 1
                write(dst, crop_square(img, box))
                made += 1
    print(f'rostos: {made} gerados, {skipped} já estavam prontos, {noface} sem rosto achado (corte do topo)')


if __name__ == '__main__':
    sys.exit(main())
