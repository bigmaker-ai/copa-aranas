import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { isNative, normalizeBase, saveBase } from './serverAddr.js';

/**
 * Tela de pareamento (1ª vez no celular / app). Lê o QR code que o editor mostra,
 * ou aceita o endereço digitado. Salva e chama onPaired().
 *
 * O scan usa a câmera da WebView (getUserMedia + jsQR) — funciona no navegador E
 * dentro do app Capacitor. No app, primeiro pede a permissão de câmera pelo plugin
 * (que dispara o prompt nativo do Android); depois abre a mesma câmera web.
 */
export function PairScreen({ onPaired }: { onPaired: () => void }) {
  const [mode, setMode] = useState<'idle' | 'camera' | 'manual'>('idle');
  const [manual, setManual] = useState('');
  const [err, setErr] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const accept = useCallback(
    (raw: string) => {
      const b = saveBase(raw);
      if (!b) {
        setErr('endereço inválido — tente de novo');
        return false;
      }
      stopCamera();
      onPaired();
      return true;
    },
    [onPaired, stopCamera],
  );

  const openWebCamera = useCallback(async () => {
    setMode('camera');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();

      const tick = () => {
        const v = videoRef.current;
        const c = canvasRef.current;
        if (v && c && v.readyState === v.HAVE_ENOUGH_DATA) {
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(v, 0, 0, c.width, c.height);
            const img = ctx.getImageData(0, 0, c.width, c.height);
            const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (code?.data && accept(code.data)) return;
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setErr('não consegui abrir a câmera — use o campo de endereço abaixo');
      setMode('manual');
    }
  }, [accept]);

  const startCamera = useCallback(async () => {
    setErr('');
    // no app: garante a permissão nativa de câmera antes de abrir a WebView cam
    if (isNative) {
      try {
        const { BarcodeScanner } = await import('@capacitor-mlkit/barcode-scanning');
        const perm = await BarcodeScanner.requestPermissions();
        if (perm.camera !== 'granted' && perm.camera !== 'limited') {
          setErr('permissão de câmera negada — habilite nas configurações do app ou digite o endereço');
          setMode('manual');
          return;
        }
      } catch {
        /* segue mesmo assim — o getUserMedia tenta pedir a permissão */
      }
    }
    return openWebCamera();
  }, [openWebCamera]);

  useEffect(() => () => stopCamera(), [stopCamera]);

  // no iPhone via Safari (rede local, sem HTTPS) a câmera não abre — já começa no manual
  const canScan =
    isNative || (typeof window !== 'undefined' && window.isSecureContext);
  useEffect(() => {
    if (!canScan) setMode('manual');
  }, [canScan]);

  return (
    <div className="pair">
      <div className="pair-box">
        <div className="pair-mark">▶</div>
        <h1>Copa Aranãs · Operador</h1>
        <p className="pair-sub">
          Conecte ao computador do OBS. No painel do editor, abra <b>Ajustes → Conectar celular</b> e
          aponte a câmera para o QR code.
        </p>

        {mode === 'camera' ? (
          <div className="pair-cam">
            <video ref={videoRef} playsInline muted />
            <canvas ref={canvasRef} style={{ display: 'none' }} />
            <div className="pair-scanline" />
          </div>
        ) : canScan ? (
          <button className="big-next" onClick={startCamera}>
            📷 Escanear QR code
          </button>
        ) : (
          <p className="pair-hint" style={{ marginBottom: 4 }}>
            Escaneie o QR com a <b>câmera do iPhone</b> (abre no Safari), ou digite o endereço:
          </p>
        )}

        {canScan && (
          <button
            className="pair-link"
            onClick={() => {
              stopCamera();
              setMode(mode === 'manual' ? 'idle' : 'manual');
            }}
          >
            {mode === 'manual' ? '‹ voltar' : 'ou digitar o endereço'}
          </button>
        )}

        {mode === 'manual' && (
          <form
            className="pair-manual"
            onSubmit={(e) => {
              e.preventDefault();
              accept(manual);
            }}
          >
            <input
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="ex.: 192.168.0.101"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
            />
            <button className="good" type="submit">
              conectar
            </button>
            <span className="pair-hint">
              {manual && normalizeBase(manual) ? `→ ${normalizeBase(manual)}` : 'IP do computador na rede'}
            </span>
          </form>
        )}

        {err && <p className="pair-err">{err}</p>}
      </div>
    </div>
  );
}
