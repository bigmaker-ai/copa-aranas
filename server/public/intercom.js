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
 */
(() => {
  window.Intercom = function Intercom(o) {
    let myId = null;
    let mic = null;
    let talking = false;
    let volume = 1;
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
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        this.talk(false);
        o.send({ type: 'ic:join', name: o.name(), posto: o.posto?.() });
      },
      leave() {
        o.send({ type: 'ic:leave' });
        closeAll();
        mic?.getTracks().forEach((t) => t.stop());
        mic = null;
      },
      talk(on) {
        talking = on;
        mic?.getAudioTracks().forEach((t) => (t.enabled = on));
        o.send({ type: 'ic:talk', on });
      },
      setVolume(v) { volume = v; pcs.forEach((x) => (x.audio.volume = v)); },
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
