import { obsRaw } from './obs.js';

/**
 * GRAVAR UMA CENA DO OBS FORA DO AR (plugin "Source Record") — sem Câmera Virtual. Cada câmera
 * ganha uma cena "[CA] … · gravação" só com ela (a MESMA fonte da cena ao vivo, sem placar/overlay)
 * e um filtro Source Record nessa cena, no modo TRANSMITIR pra um endereço RTMP aqui do próprio PC
 * (127.0.0.1 — não sai pra internet). O gravador (gravador.ts → listen) recebe e só copia pros
 * pedaços de 1 min que o Replay Studio lê enquanto grava. O OBS codifica com a placa de vídeo
 * (NVENC), quadro-chave a cada 1 s.
 * Bônus: fonte navegador numa cena que o plugin está mandando fica "visível" pro OBS → a imagem do
 * celular não congela fora do ar.
 */

const FILTER = '[CA] Gravar jogo inteiro';

export interface ObsRecTarget {
  /** cena só de gravação (criada se faltar) */
  scene: string;
  /** fonte que vai dentro dela (a câmera / a imagem do celular) */
  source: () => Promise<string | null>;
  /** rtmp://127.0.0.1:porta/live/chave — onde o gravador está ouvindo */
  url: string;
}

async function baseSize(): Promise<{ w: number; h: number }> {
  try {
    const v = (await (await obsRaw()).call('GetVideoSettings')) as { baseWidth: number; baseHeight: number };
    return { w: v.baseWidth, h: v.baseHeight };
  } catch {
    return { w: 1920, h: 1080 };
  }
}

/** cria a cena (se faltar) com a fonte ocupando a tela toda, e o filtro Source Record */
async function ensure(t: ObsRecTarget): Promise<void> {
  const obs = await obsRaw();
  const src = await t.source();
  if (!src) throw new Error(`não achei a fonte da câmera pra cena "${t.scene}"`);
  const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
  if (!scenes.includes(t.scene)) await obs.call('CreateScene', { sceneName: t.scene });
  const items = ((await obs.call('GetSceneItemList', { sceneName: t.scene })) as unknown as { sceneItems: Array<{ sourceName: string }> }).sceneItems;
  if (!items.some((i) => i.sourceName === src)) {
    const { sceneItemId } = (await obs.call('CreateSceneItem', { sceneName: t.scene, sourceName: src, sceneItemEnabled: true })) as { sceneItemId: number };
    const { w, h } = await baseSize();
    await obs.call('SetSceneItemTransform', {
      sceneName: t.scene, sceneItemId,
      sceneItemTransform: { positionX: 0, positionY: 0, alignment: 5, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsAlignment: 0, boundsWidth: w, boundsHeight: h } as any,
    }).catch(() => {});
  }
  const filters = ((await obs.call('GetSourceFilterList', { sourceName: t.scene })) as unknown as { filters: Array<{ filterName: string }> }).filters;
  if (!filters.some((f) => f.filterName === FILTER)) {
    await obs.call('CreateSourceFilter', { sourceName: t.scene, filterName: FILTER, filterKind: 'source_record_filter', filterSettings: { record_mode: 0, stream_mode: 0 } as any });
  }
}

/** o que o gravador (gravador.ts → listen) usa pra ligar/desligar a imagem vinda do OBS */
export function obsRecListen(t: ObsRecTarget) {
  const m = /^(rtmp:\/\/[^/]+\/[^/]+)\/(.+)$/.exec(t.url)!;
  return {
    url: t.url,
    /**
     * liga o envio da cena pro gravador. SEGURANÇA: o plugin Source Record (0.4.8, a mais nova) TRAVA E FECHA O OBS
     * quando uma gravação dele é parada (desligar o filtro). Então: se o filtro já está ligado mandando pro
     * endereço certo, NÃO mexe — o OBS reconecta sozinho no gravador novo. Só desliga/religa quando `forcar`
     * (o vigia, depois de 90 s sem imagem = o plugin já desistiu, não tem gravação rodando pra parar).
     */
    async afterSpawn(forcar = false) {
      const obs = await obsRaw();
      // o VIGIA (forcar) só religa um filtro que JÁ existe: sem a cena/filtro aqui = o OBS está noutra coleção
      // de cenas (aula, reunião…) — não cria cena nem liga gravação do plugin na coleção dos outros
      // (e uma gravação dele ligada lá travaria o OBS quando trocassem de volta pra Copa)
      if (forcar && !(await obs.call('GetSourceFilter', { sourceName: t.scene, filterName: FILTER }).catch(() => null))) return;
      await ensure(t);
      const f = (await obs.call('GetSourceFilter', { sourceName: t.scene, filterName: FILTER }).catch(() => null)) as { filterEnabled: boolean; filterSettings: Record<string, unknown> } | null;
      const certo = !!f && f.filterSettings?.server === m[1] && f.filterSettings?.key === m[2] && Number(f.filterSettings?.stream_mode) === 1;
      if (f?.filterEnabled && certo && !forcar) return;
      if (f?.filterEnabled && !certo && !forcar) {
        console.log(`[obsrec] "${t.scene}": o envio está ligado pra outro endereço — deixo como está (desligar pode travar o OBS)`);
        return;
      }
      // desliga (só se forçado ou já desligado) → aponta pro gravador → liga (stream_mode 1 = "Sempre")
      if (f?.filterEnabled) await obs.call('SetSourceFilterEnabled', { sourceName: t.scene, filterName: FILTER, filterEnabled: false }).catch(() => {});
      await obs.call('SetSourceFilterSettings', {
        sourceName: t.scene, filterName: FILTER, overlay: true,
        filterSettings: {
          record_mode: 0, stream_mode: 1, server: m[1], key: m[2],
          encoder: 'nvenc', rate_control: 'CBR', bitrate: 8000, max_bitrate: 8000, keyint_sec: 1, bf: 0, preset: 'p4', lookahead: false,
        } as any,
      });
      await obs.call('SetSourceFilterEnabled', { sourceName: t.scene, filterName: FILTER, filterEnabled: true });
    },
    /** confere (sem parar nada) se a fonte ATUAL da câmera está na cena gravada — se a fonte foi recriada
     *  (troca de nome, fonte órfã), ela some da cena e a gravação fica PRETA; aqui volta */
    async check() {
      const src = await t.source().catch(() => '');
      if (!src) return;
      const obs = await obsRaw();
      const items = ((await obs.call('GetSceneItemList', { sceneName: t.scene })) as unknown as { sceneItems: Array<{ sourceName: string; sceneItemId: number }> }).sceneItems;
      if (items.some((i) => i.sourceName === src)) return;
      // tira o que sobrou de outra fonte e põe a atual em tela cheia
      for (const i of items) await obs.call('RemoveSceneItem', { sceneName: t.scene, sceneItemId: i.sceneItemId }).catch(() => {});
      const { sceneItemId } = (await obs.call('CreateSceneItem', { sceneName: t.scene, sourceName: src, sceneItemEnabled: true })) as { sceneItemId: number };
      const { w, h } = await baseSize();
      await obs.call('SetSceneItemTransform', {
        sceneName: t.scene, sceneItemId,
        sceneItemTransform: { positionX: 0, positionY: 0, alignment: 5, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsAlignment: 0, boundsWidth: w, boundsHeight: h } as any,
      }).catch(() => {});
      console.log(`[obsrec] a fonte "${src}" tinha sumido de "${t.scene}" (gravação preta) — recolocada`);
    },
    /** o gravador parou: NÃO desliga o filtro no OBS (parar a gravação do plugin trava o OBS) — ele fica tentando
     *  reconectar e volta sozinho quando o gravador religar */
    async onStop() { /* de propósito: nada */ },
    async snap(file: string) {
      await (await obsRaw()).call('SaveSourceScreenshot', { sourceName: t.scene, imageFormat: 'jpg', imageFilePath: file.replace(/\\/g, '/'), imageWidth: 640, imageCompressionQuality: 70 });
    },
  };
}
