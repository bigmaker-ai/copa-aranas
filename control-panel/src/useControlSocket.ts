import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createInitialState,
  type ClockAction,
  type Cue,
  type ImportPart,
  type InboundMessage,
  type MatchEvent,
  type NarradorStatus,
  type Suggestion,
  type OutboundMessage,
  type OverlayState,
  type Side,
  type StatePatch,
} from '@aranas/shared';

import { httpBase, wsUrl } from './serverAddr.js';

const wsOverride = new URLSearchParams(location.search).get('ws');

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export interface SheetsResult {
  ok: boolean;
  error?: string;
  summary?: { competition?: string; home?: { players: number }; away?: { players: number } };
}

export function useControlSocket() {
  const [state, setState] = useState<OverlayState>(() => createInitialState());
  const [connected, setConnected] = useState(false);
  const [clients, setClients] = useState({ overlay: 0, control: 0 });
  const [sheets, setSheets] = useState<SheetsResult | null>(null);
  const [narrador, setNarrador] = useState<{
    status: NarradorStatus | null;
    suggestions: Suggestion[];
    heard: Array<{ t: number; text: string; engine: string; did?: string[] }>;
  }>({ status: null, suggestions: [], heard: [] });
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;

    const connect = () => {
      const ws = new WebSocket(wsOverride ?? wsUrl());
      wsRef.current = ws;
      ws.onopen = () => {
        setConnected(true);
        ws.send(JSON.stringify({ type: 'hello', role: 'control', label: 'Operador' }));
      };
      ws.onmessage = (ev) => {
        let msg: OutboundMessage;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === 'state:snapshot') setState(msg.state);
        else if (msg.type === 'clients') setClients({ overlay: msg.overlay, control: msg.control });
        else if (msg.type === 'sheets:result')
          setSheets({ ok: msg.ok, error: msg.error, summary: msg.summary });
        else if (msg.type === 'narrador')
          setNarrador({ status: msg.status, suggestions: msg.suggestions, heard: msg.heard });
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(connect, 1500);
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      wsRef.current?.close();
    };
  }, []);

  const send = useCallback((msg: InboundMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const post = async (path: string, body?: unknown) => {
    try {
      const r = await fetch(`${httpBase()}${path}`, {
        method: 'POST',
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return (await r.json()) as { ok: boolean; error?: string; [k: string]: unknown };
    } catch {
      return { ok: false, error: 'sem conexão com o servidor' };
    }
  };

  const api = {
    patch: (patch: StatePatch) => send({ type: 'state:patch', patch }),
    score: (team: Side, opts: { delta?: number; value?: number }) =>
      send({ type: 'score', team, ...opts }),
    clock: (op: ClockAction) => send({ type: 'clock', op }),
    cue: (cue: Cue) => send({ type: 'cue', cue }),
    importSheets: (parts?: ImportPart[]) => send({ type: 'sheets:import', parts }),
    uploadLogo: async (target: 'home' | 'away' | 'sponsor', file: File) => {
      const dataUrl = await readFileAsDataUrl(file);
      const r = await fetch(`${httpBase()}/api/upload/logo`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ target, dataUrl }),
      });
      return (await r.json()) as { ok: boolean; url?: string; error?: string };
    },
    reloadSponsors: async () => {
      const r = await fetch(`${httpBase()}/api/sponsors/reload`, { method: 'POST' });
      return (await r.json()) as { ok: boolean; count?: number };
    },

    /* ─── replay ─── */
    replaySave: () => post('/api/replay/save'),
    /** coloca take(s) no ar. `target` = estilo (cena+fonte+velocidade); `speed` sobrepõe */
    replayAir: (opts?: { ids?: string[]; speed?: number; target?: string }) =>
      post('/api/replay/air', opts),
    /** roda uma sequência pré-montada (câmera → câmera → cena → encerra) */
    replaySequence: (id: string) => post('/api/replay/sequence', { id }),
    replayLive: () => post('/api/replay/live'),
    /** operar o replay no ar: pausar / velocidade / pular */
    replayControl: (body: {
      action: 'pause' | 'play' | 'speed' | 'seek';
      speed?: number;
      toMs?: number;
      offsetMs?: number;
    }) => post('/api/replay/control', body),
    replayQueue: (ids: string[]) => post('/api/replay/queue', { ids }),
    replayDeleteTake: (id: string) => post(`/api/replay/take/${id}/delete`),
    camRec: (id: string, on: boolean) => post(`/api/cam/${id}/${on ? 'start' : 'stop'}`),

    /* ─── momentos do jogo + ouvinte do narrador ─── */
    matchEvent: (ev: MatchEvent) => post('/api/match/event', ev),
    narradorStart: (device: string) => post('/api/narrador/start', { device }),
    narradorStop: () => post('/api/narrador/stop'),
    narradorConfirm: (id: string) => post(`/api/narrador/confirm/${id}`),
    narradorDismiss: (id: string) => post(`/api/narrador/dismiss/${id}`),
    narradorAuto: (auto: Partial<Record<MatchEvent['kind'], boolean>>) => post('/api/narrador/auto', auto),
    narradorTest: (text: string) => post('/api/narrador/test', { text }),
    narradorInfo: async () => {
      try {
        return (await (await fetch(`${httpBase()}/api/narrador`)).json()) as {
          ok: boolean; status: NarradorStatus; suggestions: Suggestion[];
          heard: Array<{ t: number; text: string; engine: string; did?: string[] }>; device: string; groq: boolean;
        };
      } catch {
        return null;
      }
    },
    narradorDevices: async () => {
      try {
        return (await (await fetch(`${httpBase()}/api/narrador/devices`)).json()) as {
          ok: boolean; error?: string; devices?: Array<{ index: number; name: string; default: boolean }>;
        };
      } catch {
        return { ok: false, error: 'sem conexão com o servidor' };
      }
    },

    httpBase: httpBase(),
  };

  return { state, connected, clients, sheets, narrador, api };
}
