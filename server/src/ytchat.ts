import type { Express } from 'express';
import type { OverlayState } from '@aranas/shared';

/**
 * COMENTÁRIOS DO YOUTUBE (nosso, não a página do YouTube dentro do OBS — aquela travava e não animava):
 * o servidor lê o chat da live como a própria página de chat faz (sem senha/chave), e o overlay desenha
 * cada comentário entrando com animação:
 *  - "canto": pequenos no canto da tela do jogo (os 3 últimos)
 *  - "dividida": grandes do lado do jogo (fonte 'chat' da tela dividida → overlay ?view=chat)
 * O app também lista os últimos comentários (pro narrador ler).
 */

export type ChatMsg = { id: string; autor: string; texto: string; foto?: string; at: number; super?: string };
type Modo = 'off' | 'canto';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** texto de uma mensagem (texto + emoji) */
const textoDe = (m: any): string => (m?.runs ?? []).map((r: any) => r.text ?? (r.emoji?.isCustomEmoji ? '' : r.emoji?.emojiId ?? r.emoji?.shortcuts?.[0] ?? '')).join('').trim();

export function registerYtChat(app: Express, deps: { videoId: () => string; get: () => OverlayState; patch: (p: Partial<OverlayState>) => void }) {
  let modo: Modo = 'off';
  let msgs: ChatMsg[] = [];
  let erro = '';
  let lendo = '';
  let pedidoApp = 0; // o app pediu a lista há pouco (lê mesmo com o chat fora da tela)
  let ultimaTela = '';

  function publica() {
    // a tela só precisa dos últimos (o overlay anima os que chegam)
    const ult = msgs.slice(-8);
    const k = `${modo}|${ult.map((m) => m.id).join(',')}`;
    if (k === ultimaTela) return;
    ultimaTela = k;
    deps.patch({ ytchat: { modo, msgs: ult } } as Partial<OverlayState>);
  }

  async function inicio(id: string) {
    const r = await fetch(`https://www.youtube.com/live_chat?is_popout=1&v=${id}`, { headers: { 'user-agent': UA, 'accept-language': 'pt-BR,pt;q=0.9' } });
    const html = await r.text();
    const key = /"INNERTUBE_API_KEY":"([^"]+)"/.exec(html)?.[1];
    const ver = /"INNERTUBE_CLIENT_VERSION":"([^"]+)"/.exec(html)?.[1] ?? /"clientVersion":"([^"]+)"/.exec(html)?.[1];
    const cont = /"continuations":\[\{"(?:invalidation|timed|reload)ContinuationData":\{[^}]*?"continuation":"([^"]+)"/.exec(html)?.[1] ?? /"continuation":"([^"]+)"/.exec(html)?.[1];
    if (!key || !ver || !cont) throw new Error('o chat dessa transmissão não está aberto (a live já começou? o chat está ligado?)');
    return { key, ver, cont };
  }

  /** lê o chat do vídeo `id` até trocar de vídeo ou ninguém precisar */
  async function ler(id: string) {
    lendo = id;
    let falhas = 0;
    while (lendo === id) {
      if (modo === 'off' && Date.now() - pedidoApp > 60_000 && deps.get().split?.label !== 'COMENTÁRIOS') { await sleep(1500); continue; }
      try {
        let { key, ver, cont } = await inicio(id);
        erro = '';
        let primeira = true;
        while (lendo === id) {
          const r = await fetch(`https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${key}&prettyPrint=false`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': UA },
            body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: ver, hl: 'pt', gl: 'BR' } }, continuation: cont }),
          });
          if (!r.ok) throw new Error(`YouTube respondeu ${r.status}`);
          const j: any = await r.json();
          const lc = j?.continuationContents?.liveChatContinuation;
          if (!lc) throw new Error('o chat terminou ou foi fechado');
          const novos: ChatMsg[] = [];
          for (const a of lc.actions ?? []) {
            const it = a?.addChatItemAction?.item;
            const m = it?.liveChatTextMessageRenderer ?? it?.liveChatPaidMessageRenderer;
            if (!m?.id) continue;
            const texto = textoDe(m.message);
            if (!texto) continue;
            novos.push({
              id: m.id, autor: m.authorName?.simpleText ?? '', texto: texto.slice(0, 200),
              foto: m.authorPhoto?.thumbnails?.slice(-1)?.[0]?.url, at: Number(m.timestampUsec) / 1000 || Date.now(),
              super: it?.liveChatPaidMessageRenderer ? m.purchaseAmountText?.simpleText : undefined,
            });
          }
          // na 1ª leitura vêm os antigos: guarda pro app, mas não "chegam" animados na tela
          if (novos.length) {
            const vistos = new Set(msgs.map((m) => m.id));
            const add = novos.filter((m) => !vistos.has(m.id)).map((m) => (primeira ? { ...m, at: 0 } : m));
            msgs = [...msgs, ...add].slice(-60);
            publica();
          }
          primeira = false;
          const c = lc.continuations?.[0] ?? {};
          const d = c.invalidationContinuationData ?? c.timedContinuationData ?? c.reloadContinuationData;
          if (!d?.continuation) throw new Error('o chat terminou');
          cont = d.continuation;
          falhas = 0;
          await sleep(Math.min(5000, Math.max(1500, Number(d.timeoutMs) || 2000)));
          if (modo === 'off' && Date.now() - pedidoApp > 60_000 && deps.get().split?.label !== 'COMENTÁRIOS') break;
        }
      } catch (e) {
        erro = (e as Error).message;
        falhas++;
        await sleep(Math.min(30_000, 3000 * falhas));
      }
    }
  }
  // troca de jogo / link salvo depois: começa a ler o vídeo novo
  setInterval(() => {
    const id = deps.videoId();
    if (id && id !== lendo) { msgs = []; publica(); void ler(id); }
    if (!id) lendo = '';
  }, 3000);

  app.get('/api/ytchat', (_req, res) => {
    pedidoApp = Date.now();
    res.json({ ok: true, modo, videoId: deps.videoId(), erro, msgs: msgs.slice(-30).reverse() });
  });
  app.post('/api/ytchat/modo', (req, res) => {
    modo = req.body?.modo === 'canto' ? 'canto' : 'off';
    if (modo !== 'off' && !deps.videoId()) return res.json({ ok: false, error: 'salve o link da transmissão do YouTube deste jogo (painel → YouTube)' });
    ultimaTela = '';
    publica();
    res.json({ ok: true, modo });
  });
}
