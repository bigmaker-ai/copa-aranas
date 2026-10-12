/*
 * INTERCOM dos celulares da equipe — WebRTC de áudio em malha (cada um fala com todos),
 * só na rede local. O servidor só repassa a negociação (ic:join / ic:signal / ic:talk).
 * Usado por /movel (operador) e /cel (câmera de celular).
 *
 *   const ic = Intercom({ send, name, posto, onPeers, onMsg });
 *   ic.handle(msg)        // mensagens ic:* que chegarem no WebSocket
 *   await ic.join()       // pede o microfone e entra
 *   ic.talk(true/false)   // segure pra falar
 *   ic.leave(); ic.setVolume(0–1); ic.reconnected()
 *   await ic.devices()    // { mics, outs } (nomes aparecem depois de liberar o microfone)
 *   await ic.setMic(id)   // troca o microfone (na hora, mesmo conectado)
 *   await ic.setOutput(id)// onde ouvir (fone, alto-falante, Bluetooth…) — se o celular deixar
 *   ic.level()            // 0–1: volume do microfone agora (pro medidor)
 */
(() => {
  window.Intercom = function Intercom(o) {
    let myId = null;
    let mic = null;
    let talking = false;
    let volume = 1;
    const KEY_MIC = 'aranas.ic.mic', KEY_OUT = 'aranas.ic.out';
    const load = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
    const store = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* */ } };
    let micId = load(KEY_MIC);
    let outId = load(KEY_OUT);
    let meter = null; // { ctx, an, buf }
    const pcs = new Map(); // id -> { pc, audio }
    let peers = [];
    const num = (id) => parseInt(String(id).slice(1), 36);

    function makePc(id) {
      const pc = new RTCPeerConnection({ iceServers: [] });
      mic.getTracks().forEach((t) => pc.addTrack(t, mic));
      const audio = new Audio();
      audio.autoplay = true;
      audio.playsInline = true;
      audio.volume = volume;
      if (outId && audio.setSinkId) audio.setSinkId(outId).catch(() => {});
      document.body.appendChild(audio);
      pc.ontrack = (e) => {
        audio.srcObject = e.streams[0];
        audio.play().catch(() => o.onMsg?.('toque na tela para ativar o som'));
      };
      pc.onicecandidate = (e) => { if (e.candidate) o.send({ type: 'ic:signal', to: id, data: { cand: e.candidate } }); };
      const x = { pc, audio };
      pcs.set(id, x);
      return x;
    }
    async function call(id) {
      const { pc } = makePc(id);
      await pc.setLocalDescription(await pc.createOffer());
      o.send({ type: 'ic:signal', to: id, data: { sdp: pc.localDescription } });
    }
    async function onSignal(from, data) {
      if (!mic) return;
      let x = pcs.get(from);
      if (data.sdp) {
        if (data.sdp.type === 'offer') {
          if (!x) x = makePc(from);
          await x.pc.setRemoteDescription(data.sdp);
          await x.pc.setLocalDescription(await x.pc.createAnswer());
          o.send({ type: 'ic:signal', to: from, data: { sdp: x.pc.localDescription } });
        } else if (x) await x.pc.setRemoteDescription(data.sdp);
      } else if (data.cand && x) {
        try { await x.pc.addIceCandidate(data.cand); } catch { /* candidato velho */ }
      }
    }
    function onPeers(list) {
      peers = list;
      o.onPeers?.(list, myId);
      if (!mic || !myId) return;
      const ids = new Set(list.map((p) => p.id));
      for (const [id, x] of pcs) if (!ids.has(id)) { x.pc.close(); x.audio.remove(); pcs.delete(id); }
      // quem chegou depois (id maior) liga pros que já estavam
      for (const p of list) if (p.id !== myId && !pcs.has(p.id) && num(myId) > num(p.id)) call(p.id);
    }
    async function openMic() {
      const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: micId ? { ...base, deviceId: { exact: micId } } : base });
      } catch (e) {
        if (!micId) throw e;
        micId = ''; // o escolhido sumiu (fone desconectado): volta pro padrão
        store(KEY_MIC, '');
        return navigator.mediaDevices.getUserMedia({ audio: base });
      }
    }
    function watchLevel() {
      try {
        meter?.ctx.close();
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        // medidor ouve o microfone mesmo com o "segure pra falar" solto (cópia da trilha, sempre ligada)
        const t = mic.getAudioTracks()[0]?.clone();
        if (!t) return;
        ctx.createMediaStreamSource(new MediaStream([t])).connect(an);
        meter = { ctx, an, buf: new Uint8Array(an.fftSize), track: t };
      } catch { meter = null; }
    }
    function closeAll() { for (const [, x] of pcs) { x.pc.close(); x.audio.remove(); } pcs.clear(); }
    document.addEventListener('click', () => pcs.forEach((x) => x.audio.paused && x.audio.play().catch(() => {})));

    return {
      handle(m) {
        if (m.type === 'ic:hello') myId = m.id;
        else if (m.type === 'ic:peers') onPeers(m.peers);
        else if (m.type === 'ic:signal') onSignal(m.from, m.data);
      },
      async join() {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('este navegador não libera o microfone aqui — abra pelo link seguro (https)');
        mic = await openMic();
        watchLevel();
        this.talk(false);
        o.send({ type: 'ic:join', name: o.name(), posto: o.posto?.() });
      },
      leave() {
        o.send({ type: 'ic:leave' });
        closeAll();
        mic?.getTracks().forEach((t) => t.stop());
        mic = null;
        try { meter?.track.stop(); meter?.ctx.close(); } catch { /* */ }
        meter = null;
      },
      talk(on) {
        talking = on;
        mic?.getAudioTracks().forEach((t) => (t.enabled = on));
        o.send({ type: 'ic:talk', on });
      },
      setVolume(v) { volume = v; pcs.forEach((x) => (x.audio.volume = v)); },
      async devices() {
        const all = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) || [];
        const name = (d, i, w) => d.label || `${w} ${i + 1}`;
        const mics = all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: name(d, i, 'Microfone') }));
        const outs = all.filter((d) => d.kind === 'audiooutput').map((d, i) => ({ id: d.deviceId, label: name(d, i, 'Saída') }));
        return { mics, outs, canOut: 'setSinkId' in HTMLMediaElement.prototype, mic: micId, out: outId };
      },
      async setMic(id) {
        micId = id || '';
        store(KEY_MIC, micId);
        if (!mic) return;
        const fresh = await openMic();
        const nt = fresh.getAudioTracks()[0];
        nt.enabled = talking;
        // troca a trilha em todas as conexões (sem derrubar ninguém)
        for (const [, x] of pcs) for (const sd of x.pc.getSenders()) if (sd.track?.kind === 'audio') await sd.replaceTrack(nt).catch(() => {});
        mic.getTracks().forEach((t) => t.stop());
        mic = fresh;
        try { meter?.track.stop(); } catch { /* */ }
        watchLevel();
      },
      async setOutput(id) {
        outId = id || '';
        store(KEY_OUT, outId);
        const all = [...pcs.values()].map((x) => x.audio);
        if (!all.length || !all[0].setSinkId) return 'setSinkId' in HTMLMediaElement.prototype;
        await Promise.all(all.map((a) => a.setSinkId(outId).catch(() => {})));
        return true;
      },
      level() {
        if (!meter) return 0;
        meter.an.getByteTimeDomainData(meter.buf);
        let m = 0;
        for (const v of meter.buf) m = Math.max(m, Math.abs(v - 128));
        return Math.min(1, m / 90);
      },
      /** toca um bipe na saída escolhida (pra conferir onde o som sai) */
      async testOutput() {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const dest = ctx.createMediaStreamDestination();
        const o2 = ctx.createOscillator();
        const g = ctx.createGain();
        o2.frequency.value = 880;
        g.gain.value = 0.25;
        o2.connect(g).connect(dest);
        const a = new Audio();
        a.srcObject = dest.stream;
        if (outId && a.setSinkId) await a.setSinkId(outId).catch(() => {});
        o2.start();
        await a.play().catch(() => {});
        setTimeout(() => { o2.stop(); a.pause(); ctx.close(); }, 450);
      },
      /** o WebSocket caiu e voltou: entra de novo */
      reconnected() { myId = null; closeAll(); if (mic) o.send({ type: 'ic:join', name: o.name(), posto: o.posto?.() }); },
      get joined() { return !!mic; },
      get talking() { return talking; },
      pcs,
      peers: () => peers,
      id: () => myId,
    };
  };
})();
