"""
OUVINTE DO NARRADOR — escuta o microfone do narrador, corta em frases e transcreve.

  - Groq (whisper-large-v3) no plano GRÁTIS quando existe GROQ_API_KEY: rápido e preciso.
    Fica de olho no limite (pedidos/minuto e áudio/hora); se o Groq recusar (429) ou a
    internet cair, usa o Whisper LOCAL por um tempo e depois tenta o Groq de novo.
  - Whisper local (faster-whisper) como reserva — ou o principal, se não tiver chave.

Cada frase vai pro servidor (/api/narrador/heard), que transforma em sugestão
("GOL do Aranãs?") pro operador confirmar. Os nomes dos jogadores do jogo são passados
como vocabulário pro Whisper (acerta muito mais os nomes).

Uso (o servidor roda sozinho):
  python narrador.py --server http://127.0.0.1:4000 [--device "nome do microfone"]
  python narrador.py --list                       (lista os microfones em JSON)
  python narrador.py --file narracao.mp3 --server ...   (testa com um áudio gravado)
"""
import argparse
import collections
import io
import json
import os
import queue
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
import wave

import numpy as np


def _add_cuda_dlls():
    """cuBLAS/cuDNN instalados pelo pip (nvidia-*-cu12) entram no caminho de DLL antes do
    faster-whisper carregar — sem isso: 'cublas64_12.dll not found' (mesmo truque do Ditado)"""
    try:
        import site
        bases = list(site.getsitepackages())
        try:
            bases.append(site.getusersitepackages())
        except Exception:  # noqa: BLE001
            pass
        for base in bases:
            for sub in ('cublas', 'cudnn', 'cuda_nvrtc', 'cuda_runtime'):
                p = os.path.join(base, 'nvidia', sub, 'bin')
                if os.path.isdir(p):
                    os.add_dll_directory(p)
                    os.environ['PATH'] = p + os.pathsep + os.environ.get('PATH', '')
    except Exception as e:  # noqa: BLE001
        print('[narrador] aviso ao mapear DLLs do CUDA:', e, file=sys.stderr)


_add_cuda_dlls()

SR = 16000
BLOCK = 480                # 30 ms
MAX_SEG = 4.5              # corta frases longas (narrador não para de falar) — menor = responde antes
MIN_SPEECH = 0.5           # menos que isso = barulho
SHOUT_MIN = float(os.environ.get('NARRADOR_SHOUT_MIN') or 1.4)  # grito de gol: vogal sustentada (s)
AUDIO_KEEP = 30            # guarda as últimas frases em server/narrador-audio (pra ajustar o detector)
SILENCE_END = 0.55         # pausa que fecha a frase
GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
GROQ_MODEL = 'whisper-large-v3'
# limites do plano grátis (com folga): ver console.groq.com → Settings → Limits
GROQ_MAX_REQ_MIN = 18
GROQ_MAX_AUDIO_HOUR = 6800


def log(*a):
    print('[narrador]', *a, file=sys.stderr, flush=True)


# ───────────────────────── servidor ─────────────────────────

class Server:
    def __init__(self, base):
        self.base = base.rstrip('/')
        self.vocab = ''
        self.vocab_at = 0

    def post(self, path, body):
        try:
            req = urllib.request.Request(self.base + path, data=json.dumps(body).encode('utf-8'),
                                         headers={'content-type': 'application/json'})
            urllib.request.urlopen(req, timeout=5).read()
        except Exception as e:  # noqa: BLE001
            log('não falei com o servidor:', e)

    def get_vocab(self):
        """nomes dos times/jogadores do jogo (renova a cada minuto)"""
        if time.time() - self.vocab_at < 60:
            return self.vocab
        try:
            r = json.loads(urllib.request.urlopen(self.base + '/api/narrador/vocab', timeout=5).read())
            names = list(dict.fromkeys([*r.get('teams', []), *r.get('players', [])]))
            # (nada de "Gooooool!" aqui: o Whisper passava a INVENTAR gol em trecho que não entendia)
            self.vocab = ', '.join(n.title() for n in names if n)[:700]
        except Exception:  # noqa: BLE001
            pass
        self.vocab_at = time.time()
        return self.vocab


# ───────────────────────── transcrição ─────────────────────────

def wav_bytes(audio):
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())
    return buf.getvalue()


class Groq:
    def __init__(self, key):
        self.key = key
        self.reqs = collections.deque()    # horários dos pedidos
        self.audio = collections.deque()   # (horário, segundos de áudio)
        self.off_until = 0.0

    def usage(self):
        now = time.time()
        while self.reqs and now - self.reqs[0] > 60:
            self.reqs.popleft()
        while self.audio and now - self.audio[0][0] > 3600:
            self.audio.popleft()
        return len(self.reqs), sum(s for _, s in self.audio)

    def available(self, seconds):
        if not self.key or time.time() < self.off_until:
            return False
        n, a = self.usage()
        return n < GROQ_MAX_REQ_MIN and a + seconds < GROQ_MAX_AUDIO_HOUR

    def transcribe(self, audio, prompt):
        boundary = uuid.uuid4().hex
        parts = []

        def field(name, value):
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode('utf-8'))
        field('model', GROQ_MODEL)
        field('language', 'pt')
        field('temperature', '0')
        field('response_format', 'json')
        if prompt:
            field('prompt', prompt)
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="frase.wav"\r\n'
                     f'Content-Type: audio/wav\r\n\r\n'.encode('utf-8'))
        parts.append(wav_bytes(audio))
        parts.append(f'\r\n--{boundary}--\r\n'.encode('utf-8'))
        req = urllib.request.Request(GROQ_URL, data=b''.join(parts), headers={
            'Authorization': f'Bearer {self.key}',
            'Content-Type': f'multipart/form-data; boundary={boundary}',
            'User-Agent': 'copa-aranas-narrador/1.0',
        })
        now = time.time()
        self.reqs.append(now)
        self.audio.append((now, max(10.0, len(audio) / SR)))  # o Groq cobra no mínimo 10 s por pedido
        try:
            r = json.loads(urllib.request.urlopen(req, timeout=15).read())
            return r.get('text', '').strip()
        except urllib.error.HTTPError as e:
            if e.code == 429:
                self.off_until = time.time() + 60
                raise RuntimeError('Groq: limite do plano grátis — usando o local por 1 min') from e
            if e.code in (401, 403):
                self.key = ''
                raise RuntimeError('Groq: chave inválida — usando só o local') from e
            raise RuntimeError(f'Groq: erro {e.code}') from e
        except Exception as e:  # noqa: BLE001 (internet caiu)
            self.off_until = time.time() + 30
            raise RuntimeError(f'Groq fora ({e}) — usando o local') from e


class Local:
    """faster-whisper — carrega em segundo plano pra não atrasar o começo"""

    def __init__(self, model_name):
        self.name = model_name
        self.model = None
        self.err = ''
        self.lock = threading.Lock()
        threading.Thread(target=self._load, daemon=True).start()

    def _load(self):
        from faster_whisper import WhisperModel
        for dev, ct in (('cuda', 'int8_float16'), ('cuda', 'int8'), ('cpu', 'int8')):
            try:
                t = time.time()
                m = WhisperModel(self.name, device=dev, compute_type=ct)
                # a placa só falha na hora de transcrever (DLL faltando) → testa já
                list(m.transcribe(np.zeros(SR, np.float32), language='pt', beam_size=1)[0])
                self.model = m
                log(f'Whisper local "{self.name}" pronto em {dev}/{ct} ({time.time() - t:.1f}s)')
                return
            except Exception as e:  # noqa: BLE001
                self.err = str(e)[:160]
        log('não carreguei o Whisper local:', self.err)

    def transcribe(self, audio, prompt):
        for _ in range(300):  # espera até 30 s o modelo terminar de carregar
            if self.model or self.err:
                break
            time.sleep(0.1)
        if not self.model:
            raise RuntimeError(f'Whisper local indisponível: {self.err}')
        extra = {'hotwords': prompt} if prompt else {}
        with self.lock:  # um de cada vez na placa (a frase inteira tem prioridade sobre a espiada)
            # só "hotwords" (sem initial_prompt): medido 2,0 s × 2,3 s, e o initial_prompt fazia o
            # Whisper INVENTAR nomes da lista no começo da frase ("Ranca Toco, daqui a pouco…")
            segs, _ = self.model.transcribe(audio, language='pt', beam_size=1, vad_filter=False,
                                            condition_on_previous_text=False, **extra)
            return ' '.join(s.text.strip() for s in segs).strip()

    def peek(self, audio):
        """espiada rápida (escuta do início): só se a placa estiver LIVRE — nunca faz a frase esperar"""
        if not self.model or not self.lock.acquire(blocking=False):
            return None
        try:
            segs, _ = self.model.transcribe(audio, language='pt', beam_size=1, vad_filter=False,
                                            condition_on_previous_text=False, without_timestamps=True)
            return ' '.join(s.text.strip() for s in segs).strip()
        finally:
            self.lock.release()


# ───────────────────────── grito de gol ─────────────────────────

def shout_seconds(audio):
    """GOOOOOL: som com TOM contínuo e VOLUME cheio sem quedas. Na fala, mesmo quando o tom
    segue, o volume despenca entre as sílabas (consoantes) — não passa de ~1 s seguido.
    Calibrado (fala normal/rápida/com torcida: até 1,05 s · gritos de 2-4 s: 1,8-3,8 s).
    O Whisper não sabe escrever o grito (vira "Gomes", "Go", nada…) — por isso medimos no som."""
    n = len(audio) // BLOCK
    if n < 15:
        return 0.0
    fr = audio[:n * BLOCK].reshape(n, BLOCK).astype(np.float32)
    rms = np.sqrt((fr * fr).mean(axis=1)) + 1e-9
    thr = max(float(np.percentile(rms, 90)) * 0.35, 0.01)
    f0 = np.zeros(n)
    lo, hi = SR // 650, SR // 85
    for i in np.nonzero(rms >= thr)[0]:
        x = fr[i] - fr[i].mean()
        ac = np.correlate(x, x, 'full')[BLOCK - 1:]
        if ac[0] <= 0:
            continue
        ac = ac / ac[0]
        k = lo + int(np.argmax(ac[lo:hi]))
        if ac[k] > 0.5:
            f0[i] = SR / k

    def near(a, b):
        return any(abs(a * m - b) / b < 0.12 for m in (1, 2, 0.5))

    best = run = bad = 0
    prev, lv = 0.0, []
    for i in range(n):
        ok = f0[i] > 0 and (prev == 0 or near(f0[i], prev))
        if ok and lv:
            ok = rms[i] >= 0.6 * float(np.median(lv[-10:]))   # sem queda de volume (sílaba)
        if ok:
            run += 1 + bad
            bad = 0
            prev = f0[i]
            lv.append(rms[i])
        else:
            bad += 1
            if bad > 1:
                best, run, bad, prev, lv = max(best, run), 0, 0, 0.0, []
    best = max(best, run)
    return round(best * BLOCK / SR, 2)


def keep_audio(audio, secs_shout, text):
    """guarda as últimas frases (wav) — se um grito escapar, dá pra ouvir e ajustar"""
    try:
        import wave
        d = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'server', 'narrador-audio')
        os.makedirs(d, exist_ok=True)
        safe = ''.join(c for c in (text or '-')[:30] if c.isalnum() or c in ' -').strip() or '-'
        f = os.path.join(d, f'{time.strftime("%H%M%S")}_grito{secs_shout:.1f}s_{safe}.wav')
        with wave.open(f, 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())
        old = sorted(os.listdir(d))
        for x in old[:-AUDIO_KEEP]:
            os.remove(os.path.join(d, x))
    except Exception as e:  # noqa: BLE001
        log('não consegui guardar o áudio:', e)


# ───────────────────────── escuta rápida (início do jogo) ─────────────────────────

PARTIAL_EVERY = 0.3   # s entre uma espiada e outra
PARTIAL_WIN = 6.0     # s: lê a FRASE INTEIRA desde o começo (com 2,5 s, "daqui a pouco | começa o
                      # jogo" perdia o "daqui a pouco" e dava início falso — visto no teste)


class Partial:
    """ANTES do jogo e no INTERVALO (quando o servidor diz que quer), o MESMO Whisper das frases espia
    a fala ENQUANTO ela acontece — só quando a placa está livre (um modelo só: dois modelos juntos
    engasgaram a placa no teste, a frase chegou a levar 30 s). Procura "começa o jogo / bola rolando"
    sem esperar a frase terminar. Com a bola rolando, fica desligado."""

    def __init__(self, srv, local):
        self.srv = srv
        self.local = local
        self.want = False
        self.want_at = 0.0
        self.busy = False
        self.last = 0.0
        self.last_text = ''

    def _wanted(self):
        # DESLIGADA por padrão: medido nesta máquina (GTX 1650 + OBS), as espiadas ocupam a placa e as
        # frases normais passam a demorar 10-30 s. Liga com NARRADOR_FAST=1 numa placa com folga.
        if os.environ.get('NARRADOR_FAST') != '1':
            return False
        if time.time() - self.want_at > 2:
            self.want_at = time.time()
            try:
                r = json.loads(urllib.request.urlopen(self.srv.base + '/api/narrador/partial', timeout=2).read())
                self.want = bool(r.get('want'))
            except Exception:  # noqa: BLE001
                self.want = False
        return self.want

    def maybe(self, seg):
        if self.busy or not seg.active or time.time() - self.last < PARTIAL_EVERY or self.local.lock.locked():
            return
        if not self._wanted():
            return
        n = int(PARTIAL_WIN * SR / BLOCK)
        audio = np.concatenate(seg.buf[-n:]) if seg.buf else None
        if audio is None or len(audio) < 0.9 * SR:
            return
        self.busy = True
        self.last = time.time()
        threading.Thread(target=self._run, args=(audio,), daemon=True).start()

    def _run(self, audio):
        try:
            t0 = time.time()
            text = self.local.peek(audio)
            ms = round((time.time() - t0) * 1000)
            if text is None:
                return
            if os.environ.get('NARRADOR_FAST_LOG'):
                log(f'⚡ {len(audio) / SR:.1f}s→{ms}ms: {text}')
            if text and text != self.last_text:
                self.last_text = text
                self.srv.post('/api/narrador/partial', {'text': text, 'ms': ms})
        except Exception as e:  # noqa: BLE001
            log('escuta rápida falhou:', e)
        finally:
            self.busy = False


# ───────────────────────── cortar frases ─────────────────────────

class Segmenter:
    """liga quando a voz passa bem do ruído de fundo, fecha numa pausa ou em MAX_SEG"""

    def __init__(self, on_phrase):
        self.on_phrase = on_phrase
        self.floor = 0.01
        self.buf = []
        self.speech = 0.0
        self.silence = 0.0
        self.active = False
        self.pre = collections.deque(maxlen=8)  # 240 ms antes da voz (não come o começo da palavra)

    def feed(self, block):
        rms = float(np.sqrt(np.mean(block * block)) + 1e-9)
        loud = rms > max(self.floor * 2.8, 0.008)
        if not loud:
            self.floor = 0.97 * self.floor + 0.03 * rms  # ruído de fundo (torcida) se adapta
        dt = len(block) / SR
        if not self.active:
            self.pre.append(block)
            if loud:
                self.active = True
                self.buf = list(self.pre)
                self.speech, self.silence = dt, 0.0
            return
        self.buf.append(block)
        if loud:
            self.speech += dt
            self.silence = 0.0
        else:
            self.silence += dt
        dur = len(self.buf) * BLOCK / SR
        if self.silence >= SILENCE_END or (dur >= MAX_SEG and not loud) or dur >= MAX_SEG + 1.5:
            if self.speech >= MIN_SPEECH:
                self.on_phrase(np.concatenate(self.buf))
            self.active = False
            self.buf = []
            self.pre.clear()


# ───────────────────────── principal ─────────────────────────

def list_devices():
    import sounddevice as sd
    out = []
    default_in = sd.default.device[0]
    for i, d in enumerate(sd.query_devices()):
        if d['max_input_channels'] > 0:
            api = sd.query_hostapis(d['hostapi'])['name']
            if 'MME' not in api:  # o mesmo microfone aparece em várias APIs; MME basta
                continue
            out.append({'index': i, 'name': d['name'], 'default': i == default_in})
    print(json.dumps(out, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--server', default='http://127.0.0.1:4000')
    ap.add_argument('--device', default='')
    ap.add_argument('--file', default='')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--speed', type=float, default=1.0, help='arquivo: 1 = tempo real')
    ap.add_argument('--shout-test', nargs='*', help='mede o grito de cada arquivo .wav e sai')
    a = ap.parse_args()
    if a.list:
        return list_devices()
    if a.shout_test:
        import wave
        for f in a.shout_test:
            with wave.open(f, 'rb') as w:
                raw = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
                if w.getnchannels() == 2:
                    raw = raw[::2]
                rate = w.getframerate()
            if rate != SR:
                raw = np.interp(np.arange(0, len(raw), rate / SR), np.arange(len(raw)), raw).astype(np.float32)
            print(f'{shout_seconds(raw):5.2f}s  {os.path.basename(f)}')
        return

    srv = Server(a.server)
    groq = Groq(os.environ.get('GROQ_API_KEY', '').strip())
    # medido numa GTX 1650 (trecho de 6 s): small 0,7 s mas erra "sai/entra"; medium 1,6 s e acerta;
    # large-v3 2,8 s, mesmo resultado do medium → medium é o padrão
    local_name = os.environ.get('NARRADOR_LOCAL_MODEL') or 'medium'
    local = Local(local_name)
    log('Groq (grátis):', 'LIGADO' if groq.key else 'sem chave — só Whisper local', '| local:', local_name)

    phrases = queue.Queue()

    def worker():
        while True:
            audio = phrases.get()
            if audio is None:
                return
            secs = len(audio) / SR
            shout = shout_seconds(audio)
            prompt = srv.get_vocab()
            text, engine, err = '', '', ''
            t0 = time.time()
            if groq.available(secs):
                try:
                    text, engine = groq.transcribe(audio, prompt), 'groq'
                except Exception as e:  # noqa: BLE001
                    err = str(e)
                    log(err)
            if not engine:
                try:
                    text, engine = local.transcribe(audio, prompt), f'local:{local.name}'
                except Exception as e:  # noqa: BLE001
                    err = str(e)
                    log(err)
            ms = round((time.time() - t0) * 1000)
            n, aud = groq.usage()
            if text or shout >= SHOUT_MIN:
                log(f'{engine} {secs:.1f}s→{ms}ms: {text}' + (f'   📣 GRITO {shout:.1f}s' if shout >= SHOUT_MIN else ''))
            keep_audio(audio, shout, text)
            srv.post('/api/narrador/heard', {'text': text, 'engine': engine, 'ms': ms, 'error': err if not text else '',
                                             'lag': round(time.time() - t0 + secs, 2),
                                             'shout': shout if shout >= SHOUT_MIN else 0, 'secs': round(secs, 2),
                                             'groqReqLastMin': n, 'groqAudioSecLastHour': round(aud)})

    th = threading.Thread(target=worker, daemon=True)
    th.start()
    seg = Segmenter(lambda audio: phrases.put(audio))
    fast = Partial(srv, local)

    if a.file:
        from faster_whisper.audio import decode_audio
        audio = decode_audio(a.file, sampling_rate=SR)
        log(f'arquivo de teste: {os.path.basename(a.file)} ({len(audio) / SR:.0f}s)')
        t0 = time.time()
        for i in range(0, len(audio) - BLOCK, BLOCK):
            seg.feed(audio[i:i + BLOCK])
            fast.maybe(seg)
            # tempo real: espera o relógio alcançar o áudio
            ahead = (i + BLOCK) / SR / a.speed - (time.time() - t0)
            if ahead > 0:
                time.sleep(ahead)
        seg.feed(np.zeros(int(SR * 1.0), np.float32))
        phrases.put(None)          # acabou: o worker termina a fila e sai
        th.join(timeout=300)
        log('fim do arquivo de teste')
        return

    import sounddevice as sd
    dev = None
    if a.device:
        for i, d in enumerate(sd.query_devices()):
            if d['max_input_channels'] > 0 and a.device.lower() in d['name'].lower():
                dev = i
                break
        if dev is None:
            log(f'microfone "{a.device}" não encontrado — usando o padrão do Windows')
    blocks = queue.Queue()
    with sd.InputStream(samplerate=SR, channels=1, dtype='float32', blocksize=BLOCK, device=dev,
                        callback=lambda d, *_: blocks.put(d[:, 0].copy())):
        name = sd.query_devices(dev if dev is not None else sd.default.device[0])['name']
        log('ouvindo:', name)
        while True:
            seg.feed(blocks.get())
            fast.maybe(seg)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
