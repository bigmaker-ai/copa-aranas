/** GERADO por scripts/artes-rodape-ia.py — logos que têm arte de card (public/sponsors-arte/rodape/<logo>.jpg) */
export const SPONSOR_ARTS = new Set<string>([
  "aperam",
  "aranas-contabilidade-vertical-vermelha",
  "atual-comunicacao-colorida",
  "biosolo-agronegocios-verde-e-marrom",
  "bkp-net-colorida",
  "cafe-aranas",
  "centro-educacional-crescer-horizontal",
  "coc",
  "cordeiro-atacarejo-colorida",
  "dan-imports-dourada",
  "estruturas-rem-colorida",
  "fenix-seguranca-colorida",
  "garagem-sound-colorida",
  "malharia-capelinha-colorida",
  "minas-eventos-branca",
  "otica-bicalho-vermelha",
  "prefeitura-de-capelinha-horizontal-branca",
  "sao-geraldo-panificados-horizontal",
  "secretaria-municipal-de-esportes-e-lazer-colorida",
  "sicoob-credijequitinhonha-para-fundo-azul",
  "sorvetes-do-vale-vermelha",
  "tia-te-salgados-colorida",
  "vale-ticket-laranja",
  "vosale-temperos-colorida"
]);

/** arte do card do patrocinador (fundo + logo, 4.3:1) a partir da URL da logo — undefined se não tiver */
export function sponsorArt(url?: string): string | undefined {
  const m = url?.match(/\/sponsors\/([^/?#]+)\.png/i);
  const b = m ? decodeURIComponent(m[1]) : '';
  return b && SPONSOR_ARTS.has(b) ? `/sponsors-arte/rodape/${b}.jpg` : undefined;
}
