"""
BATIDAS DE UMA MÚSICA (pro editor do cinegrafista cortar no ritmo) — só numpy + ffmpeg.
Envelope de ataque (fluxo espectral) → BPM por autocorrelação → grade de batidas que "gruda" nos ataques.
Uso:  python scripts/batidas.py <musica>   →  {"bpm": 124.0, "beats": [0.48, 0.96, ...]}
"""
import json
import subprocess
import sys

import numpy as np

SR, HOP, N = 22050, 512, 2048


def main(f):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True).stdout
    x = np.frombuffer(raw, np.float32)
    if len(x) < SR * 2:
        return {'bpm': 0, 'beats': []}
    win = np.hanning(N).astype(np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(x, N)[::HOP] * win
    mag = np.log1p(np.abs(np.fft.rfft(frames, axis=1)) * 10)
    flux = np.maximum(0, np.diff(mag, axis=0)).sum(axis=1)
    flux = np.concatenate([[0], flux])
    flux -= np.convolve(flux, np.ones(16) / 16, mode='same')  # tira a tendência
    flux = np.maximum(flux, 0)
    fps = SR / HOP
    # BPM: autocorrelação entre 70 e 180 BPM, com preferência suave perto de 120
    ac = np.correlate(flux, flux, mode='full')[len(flux) - 1:]
    lags = np.arange(len(ac))
    bpms = 60 * fps / np.maximum(lags, 1)
    ok = (bpms >= 70) & (bpms <= 180)
    score = ac * np.exp(-0.5 * (np.log2(np.maximum(bpms, 1) / 120) / 0.9) ** 2)
    lag = int(lags[ok][np.argmax(score[ok])])
    # lag fracionário (interpolação parabólica do pico) → BPM preciso
    y0, y1, y2 = ac[lag - 1], ac[lag], ac[lag + 1]
    den = y0 - 2 * y1 + y2
    lagf = lag + (0.5 * (y0 - y2) / den if den else 0)
    bpm = 60 * fps / lagf
    # fase: o deslocamento da grade que mais cai em cima dos ataques
    best, phase = -1, 0.0
    for p in np.arange(0, lagf, 0.5):
        idx = np.round(np.arange(p, len(flux) - 1, lagf)).astype(int)
        sc = flux[idx].sum()
        if sc > best:
            best, phase = sc, p
    # cada batida "gruda" no ataque mais forte por perto (±12% do intervalo)
    w = max(1, int(lagf * 0.12))
    beats = []
    for g in np.arange(phase, len(flux) - 1, lagf):
        i = int(round(g))
        lo, hi = max(0, i - w), min(len(flux), i + w + 1)
        j = lo + int(np.argmax(flux[lo:hi])) if flux[lo:hi].max() > 0 else i
        beats.append(j / fps + N / 2 / SR)  # centro da janela de análise
    return {'bpm': round(float(bpm), 1), 'beats': [round(float(v), 3) for v in beats]}


if __name__ == '__main__':
    print(json.dumps(main(sys.argv[1])))
