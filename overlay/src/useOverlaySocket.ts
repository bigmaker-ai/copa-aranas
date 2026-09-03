import { useEffect, useRef, useState } from 'react';
import {
  createInitialState,
  type Cue,
  type OutboundMessage,
  type OverlayState,
} from '@aranas/shared';

const WS_URL =
  new URLSearchParams(location.search).get('ws') ??
  `ws://${location.hostname}:4000/ws`;

export interface CueEvent {
  cue: Cue;
  id: string;
  ts: number;
}

export function useOverlaySocket() {
  const [state, setState] = useState<OverlayState>(() => createInitialState());
  const [connected, setConnected] = useState(false);
  const [lastCue, setLastCue] = useState<CueEvent | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;

    const connect = () => {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        ws.send(JSON.stringify({ type: 'hello', role: 'overlay', label: 'OBS' }));
      };

      ws.onmessage = (ev) => {
        let msg: OutboundMessage;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === 'state:snapshot') {
          setState(msg.state);
        } else if (msg.type === 'cue') {
          // ignora cues antigos (acúmulo após reconexão)
          if (Date.now() - msg.ts < 5000) {
            setLastCue({ cue: msg.cue, id: msg.id, ts: msg.ts });
          }
        }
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

  return { state, connected, lastCue };
}
