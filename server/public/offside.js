/*
 * LINHA DE IMPEDIMENTO — geometria + desenho, usado pelo /replay-studio e pelo /replay-out.
 *
 * Método do ponto de fuga: no campo, a linha de impedimento é PARALELA à linha de fundo.
 * Na imagem, retas paralelas no chão se encontram num ponto de fuga V. O operador traça
 * 2 linhas do campo paralelas à linha de fundo (linha de fundo, grande área, pequena área,
 * meio-campo…) → V = interseção delas. A linha de cada jogador é a reta que passa pelo pé
 * dele e por V. Funciona com qualquer câmera e não depende do tamanho do campo.
 *
 * Coordenadas: tudo em "vídeo normalizado" (0–1 na largura/altura do quadro do vídeo).
 * Contas em coordenadas homogêneas → V no infinito (câmera de frente pra área) também funciona.
 */
(() => {
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const H = (p) => [p[0], p[1], 1];

  /** ponto de fuga das 2 retas de referência (ref = 4 pontos: reta A = 0–1, reta B = 2–3) */
  function vanishing(ref) {
    if (!ref || ref.length < 4) return null;
    const la = cross(H(ref[0]), H(ref[1]));
    const lb = cross(H(ref[2]), H(ref[3]));
    const v = cross(la, lb);
    if (Math.hypot(v[0], v[1], v[2]) < 1e-12) return null;
    return v;
  }

  /** reta (homogênea) pelo ponto p na direção do ponto de fuga v */
  function lineThrough(p, v) {
    const l = cross(H(p), v);
    return Math.hypot(l[0], l[1]) < 1e-12 ? null : l;
  }

  /** corta a reta ax+by+c=0 no retângulo [0,1]² (um pouco maior, pra sair da borda) → [p1, p2] */
  function clipUnit(l, m = 0.02) {
    const [a, b, c] = l;
    const lo = -m, hi = 1 + m;
    const pts = [];
    if (Math.abs(b) > 1e-12) {
      for (const x of [lo, hi]) { const y = -(a * x + c) / b; if (y >= lo && y <= hi) pts.push([x, y]); }
    }
    if (Math.abs(a) > 1e-12) {
      for (const y of [lo, hi]) { const x = -(b * y + c) / a; if (x >= lo && x <= hi) pts.push([x, y]); }
    }
    if (pts.length < 2) return null;
    // os 2 pontos mais distantes entre si (cantos podem repetir)
    let best = null, bd = -1;
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
        if (d > bd) { bd = d; best = [pts[i], pts[j]]; }
      }
    return best;
  }

  /** onde o quadro do vídeo cai dentro do elemento (object-fit: contain) */
  function contentRect(video, W, Hh) {
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const a = vw / vh, A = W / Hh;
    if (a > A) { const h = W / a; return { x: 0, y: (Hh - h) / 2, w: W, h }; }
    const w = Hh * a;
    return { x: (W - w) / 2, y: 0, w, h: Hh };
  }

  /** vídeo normalizado → pixel da tela (com o zoom: s = escala, x/y = centro visível) */
  function toScreen(p, rect, z, W, Hh) {
    const ex = (rect.x + p[0] * rect.w) / W;
    const ey = (rect.y + p[1] * rect.h) / Hh;
    return [((ex - z.x) * z.s + 0.5) * W, ((ey - z.y) * z.s + 0.5) * Hh];
  }
  function fromScreen(u, rect, z, W, Hh) {
    const ex = (u[0] / W - 0.5) / z.s + z.x;
    const ey = (u[1] / Hh - 0.5) / z.s + z.y;
    return [(ex * W - rect.x) / rect.w, (ey * Hh - rect.y) / rect.h];
  }

  const COLORS = { def: '#18d6ff', atk: '#ff2d55' };
  const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  /** ponto (cartesiano) da interseção de 2 retas homogêneas, ou null */
  function meet(l1, l2) {
    const q = cross(l1, l2);
    return Math.abs(q[2]) < 1e-12 ? null : [q[0] / q[2], q[1] / q[2]];
  }

  /**
   * As linhas prontas pra desenhar: [{ role, p, seg:[perto, longe], fade }] (vazio sem calibração).
   * Por padrão a linha vai de borda a borda da imagem. Com `lines.limit` (um clique na lateral
   * do OUTRO lado do campo), ela para ali e esmaece — não invade arquibancada/placas.
   * O corte é uma reta pelo `limit` na direção que liga as pontas das 2 referências do lado
   * do ponto de fuga (≈ direção da lateral, se o operador clicou perto das pontas).
   */
  function offsideLines(lines) {
    const ref = lines?.ref;
    const v = vanishing(ref);
    if (!v) return [];
    const finite = Math.abs(v[2]) > 1e-9;
    const V = finite ? [v[0] / v[2], v[1] / v[2]] : null;
    // limite do fundo: reta que liga as pontas das 2 referências do lado de V
    let far = null;
    if (V && lines.limit) {
      const fa = dist(ref[0], V) < dist(ref[1], V) ? ref[0] : ref[1];
      const fb = dist(ref[2], V) < dist(ref[3], V) ? ref[2] : ref[3];
      if (dist(fa, fb) > 1e-6) {
        const d = cross(H(fa), H(fb)); // reta pelas pontas → paralela a ela passando pelo limite
        far = [d[0], d[1], -(d[0] * lines.limit[0] + d[1] * lines.limit[1])];
      }
    }
    const out = [];
    for (const m of lines.marks || []) {
      const P = [m.x, m.y];
      const l = lineThrough(P, v);
      const seg = l && clipUnit(l);
      if (!seg) continue;
      let [a, b] = seg;
      let fade = false;
      if (V) {
        if (dist(a, V) < dist(b, V)) [a, b] = [b, a]; // a = lado da câmera, b = lado do ponto de fuga
        const F = far && meet(l, far);
        // só corta se o limite estiver entre o pé do jogador e o ponto de fuga
        if (F && dist(F, V) < dist(P, V) && dist(a, F) < dist(a, b)) { b = F; fade = true; }
      }
      out.push({ role: m.role, p: P, seg: [a, b], fade });
    }
    return out;
  }

  /**
   * Desenha tudo no canvas (já do tamanho W×H do palco).
   *  o.lines   estado das linhas ({ ref, marks, band })
   *  o.reveal  0–1: animação de entrada (a linha cresce a partir do pé)
   *  o.editor  true no Studio: mostra referências, alças e o ponto em edição
   */
  function draw(ctx, o) {
    const { W, H: Hh, video, zoom, lines } = o;
    ctx.clearRect(0, 0, W, Hh);
    if (!lines || !video) return;
    if (lines.geo && lines.geo.H && window.FieldGeo) return draw3d(ctx, o);
    const rect = contentRect(video, W, Hh);
    const S = (p) => toScreen(p, rect, zoom, W, Hh);
    const px = Math.max(2, Hh / 260); // espessura base (≈4 px em 1080)
    const r = o.editor ? 1 : ease(o.reveal ?? 1);

    // recorta no quadro do vídeo (não pinta a tarja preta)
    ctx.save();
    const c0 = S([0, 0]), c1 = S([1, 1]);
    ctx.beginPath();
    ctx.rect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]);
    ctx.clip();

    const ls = offsideLines(lines);
    const grow = (L) => {
      // cresce do pé do jogador até as bordas
      const a = [L.p[0] + (L.seg[0][0] - L.p[0]) * r, L.p[1] + (L.seg[0][1] - L.p[1]) * r];
      const b = [L.p[0] + (L.seg[1][0] - L.p[0]) * r, L.p[1] + (L.seg[1][1] - L.p[1]) * r];
      return [S(a), S(b)];
    };

    // faixa entre o último defensor e o atacante
    const def = ls.filter((l) => l.role === 'def').pop();
    const atk = ls.filter((l) => l.role === 'atk').pop();
    if (lines.band && def && atk && r > 0.98) {
      const [d1, d2] = [S(def.seg[0]), S(def.seg[1])];
      const [a1, a2] = [S(atk.seg[0]), S(atk.seg[1])];
      // ordena as pontas pelo mesmo lado (evita a faixa "torcida")
      const same = Math.hypot(d1[0] - a1[0], d1[1] - a1[1]) < Math.hypot(d1[0] - a2[0], d1[1] - a2[1]);
      const q = same ? [d1, d2, a2, a1] : [d1, d2, a1, a2];
      ctx.beginPath();
      ctx.moveTo(...q[0]); ctx.lineTo(...q[1]); ctx.lineTo(...q[2]); ctx.lineTo(...q[3]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 45, 85, 0.22)';
      ctx.fill();
    }

    for (const L of ls) {
      const [a, b] = grow(L);
      const col = COLORS[L.role] || '#fff';
      ctx.lineCap = 'round';
      // contorno escuro → a linha aparece em grama clara e escura
      // ponta do fundo esmaece (a linha "some" no campo em vez de acabar seca)
      const paint = (c) => {
        if (!L.fade) return c;
        const g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
        g.addColorStop(0, c); g.addColorStop(0.85, c); g.addColorStop(1, 'rgba(0,0,0,0)');
        return g;
      };
      ctx.strokeStyle = paint('rgba(0,0,0,.55)');
      ctx.lineWidth = px * 2.2;
      ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
      ctx.strokeStyle = paint(col);
      ctx.lineWidth = px;
      ctx.shadowColor = col; ctx.shadowBlur = px * 3;
      ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
      ctx.shadowBlur = 0;
      // marca no pé do jogador
      const f = S(L.p);
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(f[0], f[1], px * 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, px / 2); ctx.stroke();
    }
    ctx.restore();

    if (!o.editor) return;
    // ─── só no Studio: referências tracejadas + alças ───
    const ref = lines.ref || [];
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffd400';
    for (let i = 0; i + 1 < ref.length; i += 2) {
      const l = cross(H(ref[i]), H(ref[i + 1]));
      const seg = clipUnit(l, 0);
      if (!seg) continue;
      ctx.beginPath(); ctx.moveTo(...S(seg[0])); ctx.lineTo(...S(seg[1])); ctx.stroke();
    }
    ctx.setLineDash([]);
    ref.forEach((p, i) => {
      const s = S(p);
      ctx.fillStyle = '#ffd400';
      ctx.beginPath(); ctx.arc(s[0], s[1], 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#000';
      ctx.font = 'bold 10px Consolas, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(i < 2 ? 'A' : 'B', s[0], s[1] + 0.5);
    });
    if (lines.limit) {
      const s = S(lines.limit);
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(s[0], s[1] - 8); ctx.lineTo(s[0] + 8, s[1]); ctx.lineTo(s[0], s[1] + 8); ctx.lineTo(s[0] - 8, s[1]); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
    for (const m of lines.marks || []) {
      const s = S([m.x, m.y]);
      ctx.strokeStyle = COLORS[m.role]; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(s[0], s[1], 9, 0, Math.PI * 2); ctx.stroke();
    }
  }

  /* ─────────────── modo 3D (campo calibrado) ───────────────
   * lines.geo = { H: campo(m) → quadro normalizado, region, template? }
   * O pé de cada jogador vira coordenada do campo; a linha é x = constante (paralela à linha
   * de fundo) de lateral a lateral, a parede sobe 2,2 m, e mede a distância em metros.
   */
  let camKey = '', camCache = null;
  function cameraFor(geo, video) {
    const k = geo.H.join(',') + video.videoWidth;
    if (k !== camKey) { camKey = k; camCache = FieldGeo.camera(geo.H, video.videoWidth || 1920, video.videoHeight || 1080); }
    return camCache;
  }
  /** linhas 3D prontas: [{ role, X (campo), x }] */
  function lines3d(lines) {
    const G = lines.geo;
    const out = [];
    for (const m of lines.marks || []) {
      const X = FieldGeo.toField(G.H, [m.x, m.y]);
      if (X && X[2] > 0) out.push({ role: m.role, X, foot: [m.x, m.y] });
    }
    return out;
  }
  function fmtM(d) {
    return d < 1 ? `${Math.round(d * 100)} cm` : `${d.toFixed(2).replace('.', ',')} m`;
  }

  function draw3d(ctx, o) {
    const { W, H: Hh, video, zoom, lines } = o;
    const G = lines.geo;
    const rect = contentRect(video, W, Hh);
    const S = (p) => toScreen(p, rect, zoom, W, Hh);
    const px = Math.max(2, Hh / 260);
    const r = o.editor ? 1 : ease(o.reveal ?? 1);
    const cam = cameraFor(G, video);
    const Y0 = G.y0 ?? -36, Y1 = G.y1 ?? 36; // laterais (sem medida: ~ campo de 72 m de largura)
    const img = (X) => { const q = FieldGeo.toImage(G.H, X); return q[2] > 0 ? [q[0], q[1]] : null; };

    ctx.save();
    const c0 = S([0, 0]), c1 = S([1, 1]);
    ctx.beginPath(); ctx.rect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]); ctx.clip();

    // modelo do campo por cima (só no Studio, pra conferir o encaixe)
    if (o.editor && G.template !== false) {
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
      for (const poly of FieldGeo.templatePolys(G.region)) {
        ctx.beginPath();
        let pen = false;
        for (const X of poly) {
          const q = img(X);
          if (!q) { pen = false; continue; }
          const s = S(q);
          if (pen) ctx.lineTo(...s); else { ctx.moveTo(...s); pen = true; }
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    const ls = lines3d(lines);
    const ends = (L) => {
      // cresce do pé do jogador pras duas laterais
      const yA = L.X[1] + (Y0 - L.X[1]) * r, yB = L.X[1] + (Y1 - L.X[1]) * r;
      return [img([L.X[0], yA]), img([L.X[0], yB])];
    };
    const def = ls.filter((l) => l.role === 'def').pop();
    const atk = ls.filter((l) => l.role === 'atk').pop();

    // faixa no gramado entre os dois
    if (lines.band && def && atk && r > 0.98) {
      const q = [img([def.X[0], Y0]), img([def.X[0], Y1]), img([atk.X[0], Y1]), img([atk.X[0], Y0])];
      if (q.every(Boolean)) {
        ctx.beginPath(); q.map(S).forEach((s, i) => (i ? ctx.lineTo(...s) : ctx.moveTo(...s))); ctx.closePath();
        ctx.fillStyle = 'rgba(255, 45, 85, 0.20)'; ctx.fill();
      }
    }

    for (const L of ls) {
      const col = COLORS[L.role] || '#fff';
      // parede em pé (precisa da câmera 3D)
      if (cam && lines.wall !== false) {
        const hz = 2.2 * r;
        const q = [[L.X[0], Y0, 0], [L.X[0], Y1, 0], [L.X[0], Y1, hz], [L.X[0], Y0, hz]].map((X) => FieldGeo.project3(cam, X));
        if (q.every(Boolean)) {
          const s = q.map(S);
          const g = ctx.createLinearGradient(...s[0], ...s[3]);
          g.addColorStop(0, hexA(col, 0.38)); g.addColorStop(1, hexA(col, 0.04));
          ctx.beginPath(); s.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath();
          ctx.fillStyle = g; ctx.fill();
          ctx.strokeStyle = hexA(col, 0.5); ctx.lineWidth = Math.max(1, px / 2);
          ctx.beginPath(); ctx.moveTo(...s[3]); ctx.lineTo(...s[2]); ctx.stroke();
        }
      }
      // linha no chão
      const [a, b] = ends(L);
      if (a && b) {
        const A = S(a), B = S(b);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = px * 2.2;
        ctx.beginPath(); ctx.moveTo(...A); ctx.lineTo(...B); ctx.stroke();
        ctx.strokeStyle = col; ctx.lineWidth = px; ctx.shadowColor = col; ctx.shadowBlur = px * 3;
        ctx.beginPath(); ctx.moveTo(...A); ctx.lineTo(...B); ctx.stroke();
        ctx.shadowBlur = 0;
      }
      // anel no chão debaixo do jogador (em perspectiva)
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const t = (i / 40) * Math.PI * 2;
        const q = img([L.X[0] + 0.6 * Math.cos(t), L.X[1] + 0.6 * Math.sin(t)]);
        if (!q) continue;
        const s = S(q);
        i ? ctx.lineTo(...s) : ctx.moveTo(...s);
      }
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.5, px * 0.8); ctx.stroke();
    }

    // distância entre defensor e atacante (metros, ao longo do campo)
    if (def && atk && lines.dist !== false && r > 0.98) {
      const d = Math.abs(def.X[0] - atk.X[0]);
      const fa = S(atk.foot), fd = S(def.foot);
      const x = (fa[0] + fd[0]) / 2, y = Math.min(fa[1], fd[1]) - px * 22;
      const txt = fmtM(d);
      ctx.font = `800 ${Math.round(px * 6)}px "Segoe UI", system-ui, sans-serif`;
      const tw = ctx.measureText(txt).width;
      const ph = px * 9, pw = tw + px * 6;
      ctx.fillStyle = 'rgba(8,12,20,.82)';
      roundRect(ctx, x - pw / 2, y - ph / 2, pw, ph, ph / 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, x, y + 1);
    }
    ctx.restore();

    if (!o.editor) return;
    for (const m of lines.marks || []) {
      const s = S([m.x, m.y]);
      ctx.strokeStyle = COLORS[m.role]; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(s[0], s[1], 9, 0, Math.PI * 2); ctx.stroke();
    }
  }
  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  /** tem linha pra mostrar? (2D ou 3D) */
  function hasLines(lines) {
    if (!lines) return false;
    if (lines.geo && lines.geo.H && window.FieldGeo) return lines3d(lines).length > 0;
    return offsideLines(lines).length > 0;
  }

  window.Offside = { hasLines, lines3d, fmtM, vanishing, lineThrough, clipUnit, contentRect, toScreen, fromScreen, offsideLines, draw, COLORS };
})();
