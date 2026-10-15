/*
 * JOGO INTEIRO AO VIVO — a gravação contínua é UM vídeo que vai crescendo. O navegador só enxerga o
 * tamanho que o arquivo tinha quando abriu, então de tempos em tempos o servidor oferece uma versão
 * maior (mesmo começo, id g~câmera~sessão~N com N maior). Aqui a troca é feita sem emenda visível:
 * congela o quadro atual por cima (canvas), troca o vídeo, volta pro MESMO ponto e só então tira a
 * foto. Pausado = troca invisível; tocando = no máximo um "segurar" de ~0,2 s.
 */
(function () {
  /** "g~limpa~20261014-170000~120" → "g~limpa~20261014-170000" (mesma gravação, outro tamanho) */
  function base(id) {
    const m = /^([gc]~[^~]+~[^~]+)~\d+$/.exec(String(id || ''));
    return m ? m[1] : null;
  }
  function size(id) {
    const m = /~(\d+)$/.exec(String(id || ''));
    return m ? Number(m[1]) : 0;
  }
  /** é uma versão maior da mesma gravação? */
  function isNewer(oldId, newId) {
    return !!base(oldId) && base(oldId) === base(newId) && size(newId) > size(oldId);
  }

  let busy = false;
  /**
   * troca o src de `v` por `src` mantendo o ponto (t) e o play/pausa, sem tela preta.
   * opts.t = posição (padrão: a atual) · opts.play = continuar tocando (padrão: como estava)
   * devolve uma Promise que resolve quando terminou (true = trocou)
   */
  function swap(v, src, opts) {
    opts = opts || {};
    if (busy) return Promise.resolve(false);
    busy = true;
    const t = opts.t != null ? opts.t : v.currentTime || 0;
    // chegou no fim do que estava gravado (o "agora"): continua tocando no vídeo maior
    const play = opts.play != null ? opts.play : !v.paused || v.ended;
    const rate = v.playbackRate;
    // foto do quadro atual, no mesmo lugar e com o mesmo zoom do vídeo
    let cv = null;
    try {
      if (v.videoWidth && v.readyState >= 2) {
        cv = document.createElement('canvas');
        cv.width = v.videoWidth;
        cv.height = v.videoHeight;
        cv.getContext('2d').drawImage(v, 0, 0);
        cv.className = v.className;
        cv.style.cssText = v.style.cssText;
        const cs = getComputedStyle(v);
        for (const k of ['position', 'left', 'top', 'width', 'height', 'objectFit', 'transformOrigin', 'zIndex']) cv.style[k] = cs[k];
        cv.style.pointerEvents = 'none';
        v.insertAdjacentElement('afterend', cv);
      }
    } catch (e) { cv = null; }
    // o zoom continua andando enquanto a foto está na tela
    let raf = 0;
    const follow = () => { if (cv) cv.style.transform = v.style.transform; raf = requestAnimationFrame(follow); };
    follow();
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        cancelAnimationFrame(raf);
        // tira a foto no próximo quadro pintado (o vídeo novo já está desenhado)
        const rm = () => { if (cv) cv.remove(); busy = false; resolve(ok); };
        if (v.requestVideoFrameCallback && play) v.requestVideoFrameCallback(rm);
        else requestAnimationFrame(() => requestAnimationFrame(rm));
      };
      const tmo = setTimeout(() => finish(false), 6000);
      v.addEventListener('loadedmetadata', () => {
        v.playbackRate = rate;
        v.currentTime = Math.min(t, v.duration || t);
        v.addEventListener('seeked', () => {
          clearTimeout(tmo);
          if (play) v.play().catch(() => {});
          finish(true);
        }, { once: true });
      }, { once: true });
      v.src = src;
      v.load();
    });
  }

  window.LiveClip = { base, size, isNewer, swap, busy: () => busy };
})();

/**
 * segue a gravação: chame a cada atualização da lista. Se houver uma versão maior do vídeo aberto,
 * troca quando não atrapalha (pausado, ou a menos de `near` s do fim, ou force) e chama done(novoId).
 */
window.LiveClip.extend = function (v, curId, clips, done, opts) {
  opts = opts || {};
  if (window.LiveClip.busy() || !window.LiveClip.base(curId)) return false;
  const nw = clips.find((c) => window.LiveClip.isNewer(curId, c.id));
  if (!nw) return false;
  const left = (v.duration || 0) - (v.currentTime || 0);
  if (!opts.force && !v.paused && left > (opts.near || 20)) return false;
  window.LiveClip.swap(v, `/studio-media/${nw.id}`, { t: opts.t }).then((ok) => { if (ok) done(nw.id); });
  return true;
};
