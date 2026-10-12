import type { WebSocket } from 'ws';
import type { OutboundMessage, Role } from '@aranas/shared';

interface Client {
  socket: WebSocket;
  role: Role;
  label?: string;
  /** assinou o espelho do Replay Studio (página /replay-out ou outro Studio) */
  studio?: boolean;
  /** intercom: id/nome/posto de quem entrou (celulares da equipe) */
  ic?: { id: string; name: string; posto?: string; talking: boolean; to?: string };
  /** câmera de celular: o celular que manda (pub) ou a tela do OBS que recebe (sub) */
  cel?: { cam: string; role: 'pub' | 'sub'; key: string };
}

export class WsHub {
  private clients = new Set<Client>();

  add(socket: WebSocket): Client {
    const client: Client = { socket, role: 'control' };
    this.clients.add(client);
    return client;
  }

  remove(client: Client): void {
    this.clients.delete(client);
  }

  list(): Client[] {
    return [...this.clients];
  }

  counts(): { overlay: number; control: number } {
    let overlay = 0;
    let control = 0;
    for (const c of this.clients) c.role === 'overlay' ? overlay++ : control++;
    return { overlay, control };
  }

  send(client: Client, msg: OutboundMessage): void {
    if (client.socket.readyState === client.socket.OPEN) {
      client.socket.send(JSON.stringify(msg));
    }
  }

  broadcast(msg: OutboundMessage, filter?: (c: Client) => boolean): void {
    const data = JSON.stringify(msg);
    for (const c of this.clients) {
      if (filter && !filter(c)) continue;
      if (c.socket.readyState === c.socket.OPEN) c.socket.send(data);
    }
  }
}

export type { Client };
