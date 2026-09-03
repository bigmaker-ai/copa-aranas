import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { httpBase, PANEL_PORT } from './serverAddr.js';
import { cacheSizeMB, clearPhotos } from './photoCache.js';

interface NetInfo {
  ips: string[];
  apiPort: number;
  panelPort: number;
}

/** Card no painel do editor: QR code p/ o celular/app do operador parear. */
export function ConnectCard() {
  const [info, setInfo] = useState<NetInfo | null>(null);
  const [pick, setPick] = useState(0);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const [photoMB, setPhotoMB] = useState<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    cacheSizeMB().then(setPhotoMB);
  }, []);

  useEffect(() => {
    fetch(`${httpBase()}/api/netinfo`)
      .then((r) => r.json())
      .then((d: { ok: boolean; ips: string[]; apiPort: number; panelPort: number }) => {
        if (!d.ok || !d.ips?.length) {
          setErr('o servidor não achou nenhum IP de rede — o PC está no Wi-Fi?');
          return;
        }
        setInfo({ ips: d.ips, apiPort: d.apiPort, panelPort: d.panelPort ?? PANEL_PORT });
      })
      .catch(() => setErr('não consegui falar com o servidor (:4000 no ar?)'));
  }, []);

  const ip = info?.ips[pick];
  const operatorUrl = ip ? `http://${ip}:${info.panelPort}/?role=operator` : '';

  useEffect(() => {
    if (!operatorUrl || !canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, operatorUrl, { width: 240, margin: 1 }, (e) => {
      if (e) setErr('falha ao gerar o QR');
    });
  }, [operatorUrl]);

  return (
    <section className="card">
      <h2>Conectar celular / app do operador</h2>
      {err && <p className="muted">{err}</p>}
      {info && (
        <>
          <div className="qr-wrap">
            <canvas ref={canvasRef} />
          </div>
          <p className="hint" style={{ textAlign: 'center' }}>
            No app <b>Copa Aranãs · Operador</b> toque em <b>Escanear QR code</b>.<br />
            Sem o app: a câmera do celular abre direto no navegador.
          </p>

          {info.ips.length > 1 && (
            <div className="row" style={{ justifyContent: 'center' }}>
              <label className="field">rede</label>
              <select value={pick} onChange={(e) => setPick(Number(e.target.value))}>
                {info.ips.map((x, i) => (
                  <option key={x} value={i}>
                    {x}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="row" style={{ justifyContent: 'center' }}>
            <code className="mono" style={{ fontSize: 13, wordBreak: 'break-all' }}>
              {operatorUrl}
            </code>
            <button
              className="ghost"
              onClick={() => {
                navigator.clipboard?.writeText(operatorUrl).then(
                  () => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  },
                  () => {},
                );
              }}
            >
              {copied ? 'copiado ✓' : 'copiar'}
            </button>
          </div>
          <p className="hint">
            O celular precisa estar no <b>mesmo Wi-Fi</b> deste computador.
          </p>
        </>
      )}

      <div className="row" style={{ marginTop: 8 }}>
        <span className="muted" style={{ flex: 1 }}>
          fotos salvas no aparelho: <b>{photoMB == null ? '…' : `${photoMB} MB`}</b>
        </span>
        <button
          className="ghost"
          disabled={!photoMB}
          onClick={async () => {
            await clearPhotos();
            setPhotoMB(0);
          }}
        >
          limpar
        </button>
      </div>
    </section>
  );
}
