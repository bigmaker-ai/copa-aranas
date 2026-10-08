"""
LOCALIZADOR DE CÂMERA do Replay Studio (linha de impedimento 3D).

A câmera da transmissão fica num tripé: só GIRA e dá ZOOM. Então qualquer quadro se liga
a um quadro de referência ("keyframe", calibrado no começo do jogo) por uma homografia.
Este worker descobre essa homografia pra um quadro pausado de um clipe:

  1. máscara do que é OVERLAY (placar, logo): pixels que ficam parados enquanto a imagem
     mexe ao longo do clipe → ignorados na comparação;
  2. tenta ligar o quadro direto a cada keyframe (SIFT + RANSAC + checagem de sanidade);
  3. se não der (zoom fechado, câmera girou pra longe), procura no clipe um quadro vizinho
     que ligue com um keyframe ("âncora") e SEGUE A CÂMERA quadro a quadro (fluxo óptico)
     da âncora até o quadro pausado.

Fala com o servidor Node por stdin/stdout, uma linha JSON por pedido:
  {"id": 1, "cmd": "locate", "video": "C:/...mp4", "t": 3.2, "keys": [{"id": "k1", "image": "...jpg"}]}
  → {"id": 1, "ok": true, "key": "k1", "H": [9 números], "via": "direto"|"seguindo", ...}
  {"id": 2, "cmd": "frame", "video": "...", "t": 3.2, "out": "C:/.../k1.jpg"}  (salva o quadro)
Homografias em coordenadas NORMALIZADAS (0–1) — mapeiam keyframe → quadro.
"""
import json
import os
import sys
import time

import cv2
import numpy as np

WORK_W = 960  # resolução de trabalho (rápido e suficiente)
SIFT = cv2.SIFT_create(nfeatures=3000)
MATCHER = cv2.BFMatcher()

_key_cache = {}   # caminho -> (mtime, kps, desc, (w, h))
_mask_cache = {}  # vídeo -> (mtime, máscara)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# o OpenCV no Windows não abre/grava imagem em pasta com acento ("Aranãs", "Automação"):
# lê e grava os bytes pelo Python
def imread_u(path, flags=cv2.IMREAD_COLOR):
    try:
        data = np.fromfile(path, dtype=np.uint8)
    except OSError:
        return None
    return cv2.imdecode(data, flags) if data.size else None


def imwrite_u(path, img, params=None):
    ext = os.path.splitext(path)[1] or '.png'
    ok, buf = cv2.imencode(ext, img, params or [])
    if not ok:
        raise RuntimeError(f'não consegui codificar {ext}')
    buf.tofile(path)
    if not os.path.exists(path):
        raise RuntimeError(f'não gravou {path}')


# ───────────────────────── vídeo ─────────────────────────

def read_frames(video, t0, t1, step):
    """quadros (cinza, WORK_W) de t0 a t1 a cada `step` segundos → [(t, img)]"""
    cap = cv2.VideoCapture(video)
    if not cap.isOpened():
        raise RuntimeError('não abri o vídeo')
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    out = []
    cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, t0) * 1000)
    next_t = max(0.0, t0)
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
        if t + 0.5 / fps < next_t:
            continue
        if t > t1 + 0.5 / fps:
            break
        out.append((t, prep(fr)))
        next_t = t + step
    cap.release()
    return out


def frame_at(video, t):
    cap = cv2.VideoCapture(video)
    cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, t) * 1000)
    ok, fr = cap.read()
    cap.release()
    if not ok:
        raise RuntimeError('não li o quadro')
    return fr


def prep(fr):
    h, w = fr.shape[:2]
    g = cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY) if fr.ndim == 3 else fr
    return cv2.resize(g, (WORK_W, round(WORK_W * h / w)), interpolation=cv2.INTER_AREA)


def duration(video):
    cap = cv2.VideoCapture(video)
    n = cap.get(cv2.CAP_PROP_FRAME_COUNT)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    cap.release()
    return n / fps if n > 0 else 0


# ───────────────────────── overlay ─────────────────────────

def overlay_mask(video):
    """255 = pode usar · 0 = overlay (parado enquanto o resto mexe)"""
    mt = os.path.getmtime(video)
    c = _mask_cache.get(video)
    if c and c[0] == mt:
        return c[1]
    dur = duration(video)
    ts = np.linspace(0, max(0, dur - 0.1), 14)
    frs = []
    cap = cv2.VideoCapture(video)
    for t in ts:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, fr = cap.read()
        if ok:
            frs.append(prep(fr).astype(np.float32))
    cap.release()
    mask = None
    if len(frs) >= 4:
        st = np.std(np.stack(frs), axis=0)
        static = (st < 4.0).astype(np.uint8)
        # só conta como overlay se tiver BORDA (placar/logo têm desenho; gramado liso não)
        edges = cv2.Canny(frs[0].astype(np.uint8), 60, 160)
        edges = cv2.dilate(edges, np.ones((5, 5), np.uint8))
        ov = static & (edges > 0)
        ov = cv2.morphologyEx(ov, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
        ov = cv2.dilate(ov, np.ones((11, 11), np.uint8))
        frac = ov.mean()
        if frac < 0.35:  # câmera parada o clipe todo → tudo "parado": não mascara
            mask = np.where(ov > 0, 0, 255).astype(np.uint8)
        log(f'[calib] máscara de overlay: {frac * 100:.1f}% da tela')
    if mask is None:
        mask = np.full(frs[0].shape if frs else (540, WORK_W), 255, np.uint8)
    _mask_cache[video] = (mt, mask)
    return mask


# ───────────────────────── comparação ─────────────────────────

def key_features(path):
    mt = os.path.getmtime(path)
    c = _key_cache.get(path)
    if c and c[0] == mt:
        return c[1:]
    raw = imread_u(path)
    if raw is None:
        raise RuntimeError('não abri o quadro de referência')
    img = prep(raw)
    mpath = os.path.splitext(path)[0] + '.mask.png'
    mask = imread_u(mpath, cv2.IMREAD_GRAYSCALE) if os.path.exists(mpath) else None
    if mask is not None and mask.shape != img.shape:
        mask = cv2.resize(mask, (img.shape[1], img.shape[0]), interpolation=cv2.INTER_NEAREST)
    k, d = SIFT.detectAndCompute(img, mask)
    _key_cache[path] = (mt, k, d, (img.shape[1], img.shape[0]))
    return k, d, (img.shape[1], img.shape[0])


def sane(H, size_a, size_b):
    """a homografia parece de uma câmera que só girou/zoomou? (descarta lixo do RANSAC)"""
    if H is None or not np.all(np.isfinite(H)):
        return False
    wa, ha = size_a
    c = np.float32([[0, 0], [wa, 0], [wa, ha], [0, ha]]).reshape(-1, 1, 2)
    p = cv2.perspectiveTransform(c, H).reshape(-1, 2)
    # quadrilátero convexo e sem espelhar
    cr = []
    for i in range(4):
        a, b, cc = p[i], p[(i + 1) % 4], p[(i + 2) % 4]
        cr.append((b[0] - a[0]) * (cc[1] - b[1]) - (b[1] - a[1]) * (cc[0] - b[0]))
    if not (all(x > 0 for x in cr) or all(x < 0 for x in cr)):
        return False
    if cr[0] < 0:  # espelhou
        return False
    area = cv2.contourArea(p.astype(np.float32))
    ratio = area / (wa * ha) * (size_a[0] * size_a[1]) / (size_b[0] * size_b[1])
    return 0.04 < ratio < 25  # zoom de até ~5x pra cada lado


def match(kd_a, img_b, mask_b, min_inl=35):
    """homografia A→B (pixels de trabalho) ou None. kd_a = (kps, desc, size)"""
    ka, da, sa = kd_a
    kb, db = SIFT.detectAndCompute(img_b, mask_b)
    if da is None or db is None or len(kb) < 10:
        return None, 0
    m = MATCHER.knnMatch(da, db, k=2)
    good = [x[0] for x in m if len(x) == 2 and x[0].distance < 0.72 * x[1].distance]
    if len(good) < min_inl:
        return None, len(good)
    A = np.float32([ka[g.queryIdx].pt for g in good])
    B = np.float32([kb[g.trainIdx].pt for g in good])
    H, inl = cv2.findHomography(A, B, cv2.RANSAC, 3.0)
    n = int(inl.sum()) if inl is not None else 0
    sb = (img_b.shape[1], img_b.shape[0])
    if n < min_inl or not sane(H, sa, sb):
        return None, n
    # pontos bons espalhados (não só um pedaço da tela)
    P = B[inl.ravel() > 0]
    spread = (np.ptp(P[:, 0]) / sb[0]) * (np.ptp(P[:, 1]) / sb[1])
    if spread < 0.06:
        return None, n
    return H, n


def flow_step(a, b, mask):
    """homografia do quadro a → b (vizinhos) por fluxo óptico"""
    pa = cv2.goodFeaturesToTrack(a, 600, 0.01, 8, mask=mask)
    if pa is None or len(pa) < 20:
        return None
    pb, st, _ = cv2.calcOpticalFlowPyrLK(a, b, pa, None, winSize=(21, 21), maxLevel=4)
    ok = st.ravel() == 1
    if ok.sum() < 20:
        return None
    H, inl = cv2.findHomography(pa[ok], pb[ok], cv2.RANSAC, 2.0)
    if H is None or inl.sum() < 15:
        return None
    return H


def norm_h(H, size_a, size_b):
    """homografia em pixels → normalizada (0–1 nos dois lados)"""
    Sa = np.diag([size_a[0], size_a[1], 1.0])
    Sb_inv = np.diag([1.0 / size_b[0], 1.0 / size_b[1], 1.0])
    Hn = Sb_inv @ H @ Sa
    return (Hn / Hn[2, 2]).ravel().tolist()


# ───────────────────────── pedidos ─────────────────────────

_track_cache = {}  # (vídeo, mtime, chaves) -> resultado do track


def _keys_sig(keys):
    return tuple(sorted((k['id'], os.path.getmtime(k['image'])) for k in keys))


def track(req):
    """
    Mapeia a câmera no CLIPE INTEIRO (roda em segundo plano quando o clipe abre):
      - segue a câmera quadro a quadro (fluxo óptico, ~20 quadros/s);
      - a cada 0,5 s tenta ligar o quadro direto a um keyframe (âncora);
      - cada quadro herda a âncora mais perto pela corrente de movimento.
    → {"samples": [{"t", "key", "H", "dist"}...]}  (dist = passos até a âncora; 0 = direto)
    """
    video = req['video']
    keys = [k for k in req['keys'] if os.path.exists(k['image'])]
    if not keys:
        return {'ok': False, 'error': 'nenhum quadro de referência calibrado'}
    sig = (video, os.path.getmtime(video), _keys_sig(keys))
    if sig in _track_cache:
        return _track_cache[sig]
    t_start = time.time()
    mask = overlay_mask(video)
    kfeat = {k['id']: key_features(k['image']) for k in keys}
    step = float(req.get('step', 0.05))

    cap = cv2.VideoCapture(video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    ts, rel, anchors = [], [], {}
    prev = None
    next_t = 0.0
    size = None
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
        if t + 0.5 / fps < next_t:
            continue
        next_t = t + step
        img = prep(fr)
        if size is None:
            size = (img.shape[1], img.shape[0])
            if mask.shape != img.shape:
                mask = cv2.resize(mask, size, interpolation=cv2.INTER_NEAREST)
        i = len(ts)
        ts.append(t)
        rel.append(flow_step(prev, img, mask) if prev is not None else None)
        if i % 10 == 0:
            best = (None, None, 0)
            for kid, kd in kfeat.items():
                H, n = match(kd, img, mask)
                if H is not None and n > best[2]:
                    best = (kid, H, n)
            if best[0]:
                anchors[i] = best
        prev = img
    cap.release()

    n = len(ts)
    # propaga das âncoras pros dois lados pela corrente de movimento (para onde a corrente quebra)
    out = [None] * n
    for j, (kid, Ha, ninl) in anchors.items():
        out_j = (kid, Ha, 0)
        if out[j] is None or out[j][2] > 0:
            out[j] = out_j
        H = Ha.copy()
        for i in range(j + 1, n):  # pra frente
            if rel[i] is None:
                break
            H = rel[i] @ H
            if out[i] is None or out[i][2] > i - j:
                out[i] = (kid, H.copy(), i - j)
        H = Ha.copy()
        for i in range(j - 1, -1, -1):  # pra trás
            if rel[i + 1] is None:
                break
            H = np.linalg.inv(rel[i + 1]) @ H
            if out[i] is None or out[i][2] > j - i:
                out[i] = (kid, H.copy(), j - i)
    samples = []
    for i in range(n):
        if out[i] is None:
            continue
        kid, H, d = out[i]
        if not sane(H, kfeat[kid][2], size):
            continue
        samples.append({'t': round(ts[i], 4), 'key': kid, 'H': norm_h(H, kfeat[kid][2], size), 'dist': d})
    res = {'ok': True, 'samples': samples, 'frames': n, 'anchors': len(anchors),
           'ms': round((time.time() - t_start) * 1000)}
    log(f"[calib] track {os.path.basename(video)}: {len(samples)}/{n} quadros localizados, "
        f"{len(anchors)} âncoras, {res['ms']} ms")
    _track_cache[sig] = res
    return res


def locate(req):
    """localiza o quadro EXATO de t: usa o mapa do clipe (track) e afina com 1 passo de fluxo"""
    video, t = req['video'], float(req['t'])
    tr = track(req)
    if not tr.get('ok'):
        return tr
    ss = tr['samples']
    if not ss:
        return {'ok': False, 'error': 'não achei a câmera neste clipe — marque uma referência mais perto deste enquadramento'}
    near = min(ss, key=lambda s: abs(s['t'] - t))
    if abs(near['t'] - t) > 0.6:
        return {'ok': False, 'error': 'não achei a câmera neste trecho do clipe — marque uma referência mais perto deste enquadramento'}
    res = {'ok': True, 'key': near['key'], 'H': near['H'], 'via': 'direto' if near['dist'] == 0 else 'seguindo',
           'dist': near['dist'], 'dt': round(t - near['t'], 3)}
    if abs(near['t'] - t) > 0.004:
        # afina: amostra → quadro exato
        a = prep(frame_at(video, near['t']))
        b = prep(frame_at(video, t))
        mask = overlay_mask(video)
        if mask.shape != a.shape:
            mask = cv2.resize(mask, (a.shape[1], a.shape[0]), interpolation=cv2.INTER_NEAREST)
        Hs = flow_step(a, b, mask)
        if Hs is not None:
            sz = (a.shape[1], a.shape[0])
            Sa = np.diag([sz[0], sz[1], 1.0])
            Hs_n = np.linalg.inv(Sa) @ Hs @ Sa  # normalizada
            Hn = Hs_n @ np.array(near['H']).reshape(3, 3)
            res['H'] = (Hn / Hn[2, 2]).ravel().tolist()
    return res


def save_frame(req):
    fr = frame_at(req['video'], float(req['t']))
    imwrite_u(req['out'], fr, [cv2.IMWRITE_JPEG_QUALITY, 92])
    # máscara do overlay junto (o keyframe também tem placar)
    m = overlay_mask(req['video'])
    imwrite_u(os.path.splitext(req['out'])[0] + '.mask.png', m)
    return {'ok': True, 'w': fr.shape[1], 'h': fr.shape[0]}


def link(req):
    """liga 2 keyframes entre si (A→B) — propaga calibração de um pro outro"""
    ka = key_features(req['a'])
    img_b = prep(imread_u(req['b']))
    H, n = match(ka, img_b, None, min_inl=25)
    if H is None:
        return {'ok': False, 'error': 'as 2 referências não têm fundo em comum suficiente', 'inliers': n}
    return {'ok': True, 'H': norm_h(H, ka[2], (img_b.shape[1], img_b.shape[0])), 'inliers': n}


def main():
    log('[calib] pronto (OpenCV', cv2.__version__ + ')')
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            continue
        try:
            fn = {'locate': locate, 'track': track, 'frame': save_frame, 'link': link}.get(req.get('cmd'))
            res = fn(req) if fn else {'ok': False, 'error': 'comando desconhecido'}
        except Exception as e:  # noqa: BLE001
            res = {'ok': False, 'error': str(e)}
        res['id'] = req.get('id')
        sys.stdout.write(json.dumps(res) + '\n')
        sys.stdout.flush()


if __name__ == '__main__':
    main()
