/*
 * GEOMETRIA DO CAMPO (impedimento 3D) — usado pelo /replay-studio e pelo /replay-out.
 *
 * Só marcações de tamanho OFICIAL (não precisa saber o tamanho do campo):
 *   - "area": grande área / pequena área / pênalti / arco. Origem no meio da linha de fundo,
 *             x = metros da linha de fundo pra dentro do campo, y = lateral (negativo = lado da câmera).
 *   - "meio": círculo central. Origem na marca do meio, x = ao longo do campo, y = lateral.
 *
 * Calibrar um quadro = achar a homografia H (campo em metros → imagem normalizada 0–1)
 * que encaixa os cliques do operador. Com H + câmera de pixel quadrado e centro no meio
 * da imagem, sai a câmera 3D (foco, rotação, posição) → dá pra desenhar a "parede" do
 * impedimento em pé e medir a distância em metros.
 */
(() => {
  /* ───────── álgebra 3×3 ───────── */
  const mul = (A, B) => {
    const C = new Array(9).fill(0);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j];
    return C;
  };
  const inv = (m) => {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-18) return null;
    return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((x) => x / det);
  };
  const app = (H, p) => {
    const w = H[6] * p[0] + H[7] * p[1] + H[8];
    return [(H[0] * p[0] + H[1] * p[1] + H[2]) / w, (H[3] * p[0] + H[4] * p[1] + H[5]) / w, w];
  };
  const diag = (a, b) => [a, 0, 0, 0, b, 0, 0, 0, 1];

  /** resolve A x = b (Gauss com pivô) */
  function solve(A, b) {
    const n = b.length;
    const M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-14) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((r, i) => r[n] / r[i]);
  }

  /** normalização de Hartley (centro na média, distância média √2) */
  function hartley(pts) {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const d = pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length || 1;
    const k = Math.SQRT2 / d;
    return [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1];
  }

  /** homografia por ≥4 pares (src → dst), mínimos quadrados com h33 = 1 */
  function dlt(src, dst) {
    if (src.length < 4) return null;
    const Ts = hartley(src), Td = hartley(dst);
    const s = src.map((p) => app(Ts, p)), d = dst.map((p) => app(Td, p));
    const A = [], b = [];
    for (let i = 0; i < s.length; i++) {
      const [x, y] = s[i], [u, v] = d[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const AtA = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => A.reduce((S, r) => S + r[i] * r[j], 0)));
    const Atb = Array.from({ length: 8 }, (_, i) => A.reduce((S, r, k) => S + r[i] * b[k], 0));
    const h = solve(AtA, Atb);
    if (!h) return null;
    const Ti = inv(Td);
    const Hn = mul(Ti, mul([...h, 1], Ts));
    return Hn.map((x) => x / Hn[8]);
  }

  /* ───────── modelos do campo (metros) ───────── */
  const R = 9.15; // raio do círculo / arco
  const AREA_POINTS = {
    G1: { p: [0, -20.16], name: 'Canto da grande área na linha de fundo — lado da câmera' },
    G2: { p: [0, 20.16], name: 'Canto da grande área na linha de fundo — lado de lá' },
    G3: { p: [16.5, -20.16], name: 'Canto da frente da grande área — lado da câmera' },
    G4: { p: [16.5, 20.16], name: 'Canto da frente da grande área — lado de lá' },
    P1: { p: [0, -9.16], name: 'Canto da pequena área na linha de fundo — lado da câmera' },
    P2: { p: [0, 9.16], name: 'Canto da pequena área na linha de fundo — lado de lá' },
    P3: { p: [5.5, -9.16], name: 'Canto da frente da pequena área — lado da câmera' },
    P4: { p: [5.5, 9.16], name: 'Canto da frente da pequena área — lado de lá' },
    T1: { p: [0, -3.66], name: 'Pé da trave — lado da câmera' },
    T2: { p: [0, 3.66], name: 'Pé da trave — lado de lá' },
    PK: { p: [11, 0], name: 'Marca do pênalti' },
    A1: { p: [16.5, -Math.sqrt(R * R - 5.5 * 5.5)], name: 'Onde o arco encosta na grande área — lado da câmera' },
    A2: { p: [16.5, Math.sqrt(R * R - 5.5 * 5.5)], name: 'Onde o arco encosta na grande área — lado de lá' },
  };
  const MEIO_POINTS = {
    C: { p: [0, 0], name: 'Marca do meio de campo (centro do círculo)' },
    M1: { p: [0, -R], name: 'Círculo cruzando a linha do meio — lado da câmera' },
    M2: { p: [0, R], name: 'Círculo cruzando a linha do meio — lado de lá' },
  };
  const LINES = {
    area: {
      fundo: { axis: 'x', v: 0, name: 'Linha de fundo' },
      frente: { axis: 'x', v: 16.5, name: 'Linha da frente da grande área' },
      pequena: { axis: 'x', v: 5.5, name: 'Linha da frente da pequena área' },
    },
    meio: { meio: { axis: 'x', v: 0, name: 'Linha do meio de campo' } },
  };

  /** desenho do modelo (polilinhas em metros) pra conferir o encaixe */
  function templatePolys(region) {
    const seg = (a, b, n = 24) => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
    const arc = (c, r, a0, a1, n = 72) => Array.from({ length: n + 1 }, (_, i) => {
      const a = a0 + (a1 - a0) * i / n;
      return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
    });
    if (region === 'meio') return [seg([0, -45], [0, 45], 60), arc([0, 0], R, 0, Math.PI * 2, 96)];
    const g = Math.acos(5.5 / R);
    return [
      seg([0, -45], [0, 45], 60),
      seg([0, -20.16], [16.5, -20.16]), seg([16.5, -20.16], [16.5, 20.16], 40), seg([16.5, 20.16], [0, 20.16]),
      seg([0, -9.16], [5.5, -9.16]), seg([5.5, -9.16], [5.5, 9.16]), seg([5.5, 9.16], [0, 9.16]),
      arc([11, 0], R, -g, g, 32),
      arc([11, 0], 0.25, 0, Math.PI * 2, 12),
    ];
  }

  /* ───────── encaixe (calibração de um quadro) ─────────
   * cal = { region, pts: {G3: [u,v], ...}, circle: [[u,v]...], lines: {fundo: [[u,v]...]} }
   * (u,v normalizados 0–1). W,Hh = tamanho do vídeo (px) pros resíduos em pixel.
   */
  function constraints(cal) {
    const P = cal.region === 'meio' ? MEIO_POINTS : AREA_POINTS;
    const pts = Object.entries(cal.pts || {}).filter(([k]) => P[k]).map(([k, q]) => ({ X: P[k].p, q }));
    const lines = [];
    const L = LINES[cal.region] || {};
    for (const [k, qs] of Object.entries(cal.lines || {})) if (L[k]) for (const q of qs) lines.push({ ...L[k], q });
    const circ = cal.region === 'meio' ? (cal.circle || []).map((q) => ({ q })) : [];
    return { pts, lines, circ };
  }

  /** resíduos (px) de uma homografia em pixels Hp (campo → px) */
  function residuals(Hp, c) {
    const Hi = inv(Hp);
    if (!Hi) return null;
    const r = [];
    for (const { X, q } of c.pts) {
      const p = app(Hp, X);
      if (p[2] <= 0) return null;
      r.push(p[0] - q[0], p[1] - q[1]);
    }
    const scale = (X, dir) => {
      const a = app(Hp, [X[0] - dir[0] * 0.5, X[1] - dir[1] * 0.5]);
      const b = app(Hp, [X[0] + dir[0] * 0.5, X[1] + dir[1] * 0.5]);
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    for (const L of c.lines) {
      const X = app(Hi, L.q);
      if (L.axis === 'x') r.push((X[0] - L.v) * scale(X, [1, 0]));
      else r.push((X[1] - L.v) * scale(X, [0, 1]));
    }
    for (const { q } of c.circ) {
      const X = app(Hi, q);
      const d = Math.hypot(X[0], X[1]);
      const dir = d > 1e-6 ? [X[0] / d, X[1] / d] : [1, 0];
      r.push((d - R) * scale(X, dir));
    }
    return r;
  }
  const cost = (r) => (r ? r.reduce((s, x) => s + x * x, 0) : Infinity);

  /** Levenberg–Marquardt nos 8 parâmetros da homografia (h33 = 1) */
  function refine(Hp0, c, iters = 60) {
    let h = Hp0.map((x) => x / Hp0[8]);
    let r = residuals(h, c), e = cost(r), mu = 1e-3;
    for (let it = 0; it < iters && r; it++) {
      const J = [];
      for (let k = 0; k < 8; k++) {
        const d = Math.max(1e-7, Math.abs(h[k]) * 1e-6);
        const hp = h.slice(); hp[k] += d;
        const hm = h.slice(); hm[k] -= d;
        const rp = residuals(hp, c), rm = residuals(hm, c);
        if (!rp || !rm) return h;
        J.push(rp.map((x, i) => (x - rm[i]) / (2 * d)));
      }
      const JtJ = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => J[i].reduce((s, x, n) => s + x * J[j][n], 0)));
      const Jtr = Array.from({ length: 8 }, (_, i) => J[i].reduce((s, x, n) => s + x * r[n], 0));
      let improved = false;
      for (let tries = 0; tries < 8; tries++) {
        const A = JtJ.map((row, i) => row.map((x, j) => x + (i === j ? mu * (JtJ[i][i] || 1) : 0)));
        const dlt8 = solve(A, Jtr.map((x) => -x));
        if (!dlt8) { mu *= 10; continue; }
        const hn = h.map((x, k) => (k < 8 ? x + dlt8[k] : x));
        const rn = residuals(hn, c), en = cost(rn);
        if (en < e) { h = hn; r = rn; e = en; mu = Math.max(mu / 3, 1e-9); improved = true; break; }
        mu *= 10;
      }
      if (!improved) break;
    }
    return h;
  }

  /* ───────── câmera física (7 parâmetros: foco, rotação, posição) ───────── */
  function rodrigues(v) {
    const th = Math.hypot(...v);
    if (th < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const [x, y, z] = v.map((a) => a / th), c = Math.cos(th), s1 = Math.sin(th), C = 1 - c;
    return [c + x * x * C, x * y * C - z * s1, x * z * C + y * s1,
      y * x * C + z * s1, c + y * y * C, y * z * C - x * s1,
      z * x * C - y * s1, z * y * C + x * s1, c + z * z * C];
  }
  function logRot(R) {
    const tr = Math.max(-1, Math.min(3, R[0] + R[4] + R[8]));
    const th = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2)));
    if (th < 1e-9) return [0, 0, 0];
    if (Math.PI - th < 1e-6) {
      // ~180°: eixo pela diagonal
      const x = Math.sqrt(Math.max(0, (R[0] + 1) / 2)), y = Math.sqrt(Math.max(0, (R[4] + 1) / 2)) * Math.sign(R[1] || 1), z = Math.sqrt(Math.max(0, (R[8] + 1) / 2)) * Math.sign(R[2] || 1);
      return [x * th, y * th, z * th];
    }
    const k = th / (2 * Math.sin(th));
    return [(R[7] - R[5]) * k, (R[2] - R[6]) * k, (R[3] - R[1]) * k];
  }
  /** params [logf, rx, ry, rz, Cx, Cy, Cz] → homografia campo → px (W×H) */
  function paramsToHp(q, W, Hh) {
    const f = Math.exp(q[0]), R = rodrigues([q[1], q[2], q[3]]), C = [q[4], q[5], q[6]];
    const t = [0, 1, 2].map((i) => -(R[i * 3] * C[0] + R[i * 3 + 1] * C[1] + R[i * 3 + 2] * C[2]));
    // K [r1 r2 t], K com centro no meio da imagem
    const M = [R[0], R[1], t[0], R[3], R[4], t[1], R[6], R[7], t[2]];
    const K = [f, 0, W / 2, 0, f, Hh / 2, 0, 0, 1];
    const Hp = mul(K, M);
    return Hp.map((x) => x / Hp[8]);
  }
  /** homografia em px → params da câmera (ou null se não for uma câmera possível) */
  function hpToParams(Hp, W, Hh) {
    const cam = camera(mul(diag(1 / W, 1 / Hh), Hp), W, Hh);
    if (!cam) return null;
    const R = [...cam.r1, ...cam.r2, ...cam.r3];
    // r1, r2, r3 são as COLUNAS de R
    const Rm = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
    // garante rotação própria (det +1): se espelhou, não serve
    const det = Rm[0] * (Rm[4] * Rm[8] - Rm[5] * Rm[7]) - Rm[1] * (Rm[3] * Rm[8] - Rm[5] * Rm[6]) + Rm[2] * (Rm[3] * Rm[7] - Rm[4] * Rm[6]);
    if (det < 0) return null;
    return [Math.log(cam.f), ...logRot(Rm), ...cam.C];
  }
  /** LM nos 7 parâmetros da câmera */
  function refineCam(q0, c, W, Hh, iters = 80) {
    let q = q0.slice();
    const res = (qq) => residuals(paramsToHp(qq, W, Hh), c);
    let r = res(q), e = cost(r), mu = 1e-3;
    for (let it = 0; it < iters && r; it++) {
      const J = [];
      for (let k = 0; k < 7; k++) {
        const d = k === 0 ? 1e-5 : k < 4 ? 1e-6 : 1e-4;
        const qp = q.slice(); qp[k] += d;
        const qm = q.slice(); qm[k] -= d;
        const rp = res(qp), rm = res(qm);
        if (!rp || !rm) return q;
        J.push(rp.map((x, i) => (x - rm[i]) / (2 * d)));
      }
      const JtJ = Array.from({ length: 7 }, (_, i) => Array.from({ length: 7 }, (_, j) => J[i].reduce((s2, x, n) => s2 + x * J[j][n], 0)));
      const Jtr = Array.from({ length: 7 }, (_, i) => J[i].reduce((s2, x, n) => s2 + x * r[n], 0));
      let improved = false;
      for (let tries = 0; tries < 8; tries++) {
        const A = JtJ.map((row, i) => row.map((x, j) => x + (i === j ? mu * (JtJ[i][i] || 1) : 0)));
        const dq = solve(A, Jtr.map((x) => -x));
        if (!dq) { mu *= 10; continue; }
        const qn = q.map((x, k) => x + dq[k]);
        const rn = res(qn), en = cost(rn);
        if (en < e) { q = qn; r = rn; e = en; mu = Math.max(mu / 3, 1e-9); improved = true; break; }
        mu *= 10;
      }
      if (!improved) break;
    }
    return q;
  }

  /**
   * Calibra: devolve { H (campo → imagem normalizada), rms (px), n } ou { error }.
   * Encaixa uma CÂMERA física (7 parâmetros) — mais robusto que homografia solta e resolve
   * o caso "só meio círculo + linha do meio" (sem a marca do centro).
   */
  function fit(cal, W, Hh) {
    const c = constraints(cal);
    const toPx = (q) => [q[0] * W, q[1] * Hh];
    c.pts = c.pts.map((x) => ({ ...x, q: toPx(x.q) }));
    c.lines = c.lines.map((x) => ({ ...x, q: toPx(x.q) }));
    c.circ = c.circ.map((x) => ({ q: toPx(x.q) }));
    const dof = c.pts.length * 2 + c.lines.length + c.circ.length;

    let H0 = null;
    if (cal.region === 'meio') {
      // círculo: M1, M2 (+C) + 2 cliques do círculo em ângulos desconhecidos → testa uma grade
      const base = c.pts;
      // sem a marca do centro o círculo é ambíguo (testado: encaixa perfeito e a câmera sai errada)
      if (!cal.pts?.C) return { error: 'meio de campo: precisa da marca do centro (C) — use um quadro em que ela apareça' };
      if (base.length < 2 || c.circ.length < 4) return { error: 'meio de campo: marque C, M1 ou M2, e pelo menos 4 pontos no círculo' };
      let a = 0, b = 1, best = -1;
      for (let i = 0; i < c.circ.length; i++)
        for (let j = i + 1; j < c.circ.length; j++) {
          const d = Math.hypot(c.circ[i].q[0] - c.circ[j].q[0], c.circ[i].q[1] - c.circ[j].q[1]);
          if (d > best) { best = d; a = i; b = j; }
        }
      let bestE = Infinity;
      for (let ta = 0; ta < 360; ta += 12)
        for (let tb = 0; tb < 360; tb += 12) {
          if (Math.abs(ta - tb) < 20) continue;
          const A = (ta * Math.PI) / 180, B = (tb * Math.PI) / 180;
          const src = [...base.map((x) => x.X), [R * Math.cos(A), R * Math.sin(A)], [R * Math.cos(B), R * Math.sin(B)]];
          const dst = [...base.map((x) => x.q), c.circ[a].q, c.circ[b].q];
          const Hc = dlt(src, dst);
          if (!Hc) continue;
          // projeta pra câmera física (resolve a ambiguidade de só círculo + linha)
          const q = hpToParams(Hc, W, Hh);
          const Hq = q ? paramsToHp(q, W, Hh) : Hc;
          const e = cost(residuals(Hq, c)) * (q ? 1 : 4);
          if (e < bestE) { bestE = e; H0 = Hq; }
        }
    } else {
      if (c.pts.length < 4) return { error: `marque pelo menos 4 pontos da área (tem ${c.pts.length})` };
      H0 = dlt(c.pts.map((x) => x.X), c.pts.map((x) => x.q));
    }
    if (!H0) return { error: 'os pontos não fecham — confira se cada um está no lugar certo' };
    if (dof < 8) return { error: 'faltam pontos' };
    let Hp = null;
    let q0 = hpToParams(H0, W, Hh);
    if (!q0) { const Hh0 = refine(H0, c, 30); q0 = hpToParams(Hh0, W, Hh); if (!q0) Hp = Hh0; }
    if (q0) {
      const q = refineCam(q0, c, W, Hh);
      Hp = paramsToHp(q, W, Hh);
    }
    const r = residuals(Hp, c);
    if (!r) return { error: 'encaixe impossível — algum ponto trocado?' };
    const rms = Math.sqrt(cost(r) / Math.max(1, r.length));
    const Hn = mul(diag(1 / W, 1 / Hh), Hp);
    return { H: Hn.map((x) => x / Hn[8]), rms, n: r.length, cam: camera(Hn.map((x) => x / Hn[8]), W, Hh) };
  }

  /* ───────── câmera 3D a partir da homografia ─────────
   * Hn: campo (m) → imagem normalizada. Supõe pixel quadrado e centro óptico no meio.
   */
  function camera(Hn, W, Hh) {
    const T = [W, 0, -W / 2, 0, Hh, -Hh / 2, 0, 0, 1]; // normalizada → px centrado
    const Hc = mul(T, Hn);
    const [h11, h12, , h21, h22, , h31, h32] = Hc;
    // v1ᵀ ω v2 = 0  e  v1ᵀωv1 = v2ᵀωv2, com ω = diag(w, w, 1), w = 1/f²
    const a1 = h11 * h12 + h21 * h22, b1 = h31 * h32;
    const a2 = h11 * h11 + h21 * h21 - h12 * h12 - h22 * h22, b2 = h31 * h31 - h32 * h32;
    const w = -(a1 * b1 + a2 * b2) / (a1 * a1 + a2 * a2);
    if (!(w > 0)) return null;
    const f = 1 / Math.sqrt(w);
    if (f < 0.2 * W || f > 40 * W) return null;
    const Ki = [1 / f, 0, 0, 0, 1 / f, 0, 0, 0, 1];
    const M = mul(Ki, Hc);
    const k1 = [M[0], M[3], M[6]], k2 = [M[1], M[4], M[7]], k3 = [M[2], M[5], M[8]];
    let lam = 2 / (Math.hypot(...k1) + Math.hypot(...k2));
    if (k3[2] * lam < 0) lam = -lam; // campo na FRENTE da câmera
    const r1 = k1.map((x) => x * lam), r2 = k2.map((x) => x * lam), t = k3.map((x) => x * lam);
    let r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
    // posição da câmera C = -Rᵀ t ; "pra cima" = lado onde a câmera está
    const Rt = (v) => [r1[0] * v[0] + r1[1] * v[1] + r1[2] * v[2], r2[0] * v[0] + r2[1] * v[1] + r2[2] * v[2], r3[0] * v[0] + r3[1] * v[1] + r3[2] * v[2]];
    let C = Rt(t).map((x) => -x);
    if (C[2] < 0) { r3 = r3.map((x) => -x); C = Rt(t).map((x) => -x); }
    return { f, r1, r2, r3, t, C, W, H: Hh, height: C[2] };
  }

  /** ponto 3D do campo (x, y, z metros; z = altura) → imagem normalizada (ou null se atrás) */
  function project3(cam, X) {
    const p = [0, 1, 2].map((i) => cam.r1[i] * X[0] + cam.r2[i] * X[1] + cam.r3[i] * X[2] + cam.t[i]);
    if (p[2] <= 1e-6) return null;
    return [(cam.f * p[0] / p[2] + cam.W / 2) / cam.W, (cam.f * p[1] / p[2] + cam.H / 2) / cam.H];
  }

  const toField = (Hn, q) => { const Hi = inv(Hn); return Hi ? app(Hi, q) : null; };
  const toImage = (Hn, X) => app(Hn, X);

  window.FieldGeo = {
    mul, inv, app, dlt, fit, camera, project3, toField, toImage, templatePolys,
    AREA_POINTS, MEIO_POINTS, LINES, R,
  };
})();
