// Le QR code d'un ami : toujours la même taille (version 4, 33 × 33, correction faible), jusqu'à 78 caractères.
// On sait le dessiner, et le lire avec la caméra du téléphone.
(() => {
  const N = 33;
  const DATA = 80;
  const ECC = 20;
  const HOME = 'https://konvert-auth.vercel.app/ami#';
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
  const MASKS = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2, (r, c) => ((r * c) % 2) + ((r * c) % 3), (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2];

  function ecc(data) {
    let gen = [1];
    for (let i = 0; i < ECC; i++) { const n = [...gen, 0]; gen.forEach((g, j) => { n[j + 1] ^= mul(g, EXP[i]); }); gen = n; }
    const rest = new Uint8Array(ECC);
    for (const d of data) { const f = d ^ rest[0]; rest.copyWithin(0, 1); rest[ECC - 1] = 0; for (let i = 0; i < ECC; i++) rest[i] ^= mul(gen[i + 1], f); }
    return rest;
  }
  // Les cases qui ne portent pas de texte : repères, pointillés, format
  function frame() {
    const m = Array.from({ length: N }, () => new Int8Array(N).fill(-1));
    const eye = (r, c, s) => { for (let y = -1; y <= s; y++) for (let x = -1; x <= s; x++) if (m[r + y]?.[c + x] !== undefined) { const k = Math.max(Math.abs(y - (s - 1) / 2), Math.abs(x - (s - 1) / 2)); m[r + y][c + x] = s === 7 ? +(k !== 2 && k !== 4) : +(k !== 1); } };
    eye(0, 0, 7); eye(0, N - 7, 7); eye(N - 7, 0, 7);
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) m[26 + y][26 + x] = +(Math.max(Math.abs(y), Math.abs(x)) !== 1);
    for (let i = 8; i < N - 8; i++) m[6][i] = m[i][6] = +(i % 2 === 0);
    for (let i = 0; i < 9; i++) { if (m[8][i] < 0) m[8][i] = 0; if (m[i][8] < 0) m[i][8] = 0; }
    for (let i = 0; i < 8; i++) { m[8][N - 1 - i] = 0; m[N - 1 - i][8] = 0; }
    m[N - 8][8] = 1;
    return m;
  }
  const FIXED = frame();
  // L'ordre des cases : par colonnes doubles, de droite à gauche, en montant puis en descendant
  const ORDER = [];
  for (let c = N - 1, up = true; c > 0; c -= 2, up = !up) {
    if (c === 6) c -= 1;
    for (let i = 0; i < N; i++) for (const x of [c, c - 1]) { const r = up ? N - 1 - i : i; if (FIXED[r][x] < 0) ORDER.push([r, x]); }
  }
  function format(mask) {
    const d = (1 << 3) | mask; // « 01 » : correction faible
    let r = d << 10;
    for (let i = 14; i >= 10; i--) if (r & (1 << i)) r ^= 0x537 << (i - 10);
    return ((d << 10) | r) ^ 0x5412;
  }
  function encode(text) {
    const b = new TextEncoder().encode(text);
    if (b.length > 78) throw new Error('trop long');
    const bits = [0, 1, 0, 0];
    const push = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
    push(b.length, 8);
    b.forEach((x) => push(x, 8));
    push(0, Math.min(4, DATA * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let i = 0; data.length < DATA; i++) data.push(i % 2 ? 0x11 : 0xec);
    const all = [...data, ...ecc(data)];
    let best = null;
    for (let k = 0; k < 8; k++) {
      const m = FIXED.map((r) => [...r]);
      ORDER.forEach(([r, c], i) => { m[r][c] = ((i < all.length * 8 ? (all[i >> 3] >> (7 - (i % 8))) & 1 : 0) ^ +!MASKS[k](r, c)); });
      const f = format(k);
      const bit = (i) => (f >> i) & 1;
      for (let i = 0; i < 6; i++) { m[i][8] = bit(i); m[8][i] = bit(14 - i); }
      m[7][8] = bit(6); m[8][8] = bit(7); m[8][7] = bit(8);
      for (let i = 0; i < 8; i++) m[8][N - 1 - i] = bit(i);
      for (let i = 0; i < 7; i++) m[N - 1 - i][8] = bit(14 - i);
      const s = penalty(m);
      if (!best || s < best.s) best = { s, m };
    }
    return best.m;
  }
  // Le masque le plus facile à lire : ni longues files, ni gros carrés, autant de noir que de blanc
  function penalty(m) {
    let s = 0;
    let dark = 0;
    for (let i = 0; i < N; i++) for (const get of [(j) => m[i][j], (j) => m[j][i]]) {
      let run = 1;
      for (let j = 1; j <= N; j++) { if (j < N && get(j) === get(j - 1)) run += 1; else { if (run >= 5) s += run - 2; run = 1; } }
      const line = Array.from({ length: N }, (_, j) => get(j)).join('');
      s += 40 * ((line.match(/(?=10111010000)/g) || []).length + (line.match(/(?=00001011101)/g) || []).length);
    }
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { dark += m[r][c]; if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) s += 3; }
    return s + Math.floor(Math.abs((dark / (N * N)) * 20 - 10)) * 10;
  }
  // Un dessin net à toutes les tailles, avec sa marge blanche
  function svg(text) {
    const m = encode(text);
    let d = '';
    m.forEach((r, y) => r.forEach((v, x) => { if (v) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N + 8} ${N + 8}" shape-rendering="crispEdges" role="img"><rect width="100%" height="100%" rx="2.5" fill="#fff"/><path d="${d}" fill="#0c0e13"/></svg>`;
  }

  /* ---------- Lire avec la caméra ---------- */
  function text(m) {
    // Le numéro du masque, écrit près du premier repère
    let f = 0;
    for (let i = 0; i < 6; i++) f |= m(i, 8) << i;
    f |= (m(7, 8) << 6) | (m(8, 8) << 7) | (m(8, 7) << 8);
    for (let i = 0; i < 6; i++) f |= m(8, i) << (14 - i);
    let mask = -1;
    for (let k = 0; k < 8; k++) { let x = f ^ format(k); let n = 0; while (x) { n += x & 1; x >>= 1; } if (n <= 3) mask = k; }
    if (mask < 0) return null;
    const all = new Uint8Array(DATA + ECC);
    ORDER.forEach(([r, c], i) => { if (i < all.length * 8 && (m(r, c) ^ +!MASKS[mask](r, c))) all[i >> 3] |= 128 >> (i % 8); });
    // Une image abîmée est jetée : la caméra en donne une autre tout de suite
    if (ecc(all.subarray(0, DATA)).some((v, i) => v !== all[DATA + i]) || all[0] >> 4 !== 4) return null;
    const n = ((all[0] & 15) << 4) | (all[1] >> 4);
    if (n > 78) return null;
    return new TextDecoder().decode(Uint8Array.from({ length: n }, (_, i) => ((all[i + 1] & 15) << 4) | (all[i + 2] >> 4)));
  }
  // img : { data, width, height } en couleurs. Rend le texte, ou rien.
  function decode(img) {
    const { width: w, height: h, data } = img;
    const g = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 151 + data[i * 4 + 2] * 28) >> 8;
    // Noir ou blanc, comparé à la lumière autour
    const sum = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) { row += g[y * w + x]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row; }
    const R = Math.max(8, Math.round(Math.min(w, h) / 10));
    const on = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const [y0, y1] = [Math.max(0, y - R), Math.min(h, y + R)];
      for (let x = 0; x < w; x++) {
        const [x0, x1] = [Math.max(0, x - R), Math.min(w, x + R)];
        const mean = (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) / ((y1 - y0) * (x1 - x0));
        on[y * w + x] = +(g[y * w + x] < mean * 0.92);
      }
    }
    const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? on[Math.floor(y) * w + Math.floor(x)] : 0);
    const eyeLike = (r) => { const u = (r[0] + r[1] + r[2] + r[3] + r[4]) / 7; return u >= 1 && [1, 1, 3, 1, 1].every((k, i) => Math.abs(r[i] - k * u) < k * u * 0.6) && u; };
    // Depuis un point noir, les cinq bandes d'un repère le long d'une direction
    const cross = (x, y, dx, dy) => {
      const r = [0, 0, 0, 0, 0];
      const walk = (s, v) => { let k = s === 1 ? 1 : 0; for (const i of s === 1 ? [2, 3, 4] : [2, 1, 0]) { while (at(x + dx * s * k, y + dy * s * k) === v[i] && k < 400) { r[i] += 1; k += 1; } } return k; };
      const a = walk(-1, [1, 0, 1, 0, 1]);
      const b = walk(1, [1, 0, 1, 0, 1]);
      const u = eyeLike(r);
      return u && { u, shift: ((b - r[4] - r[3]) - (a - r[0] - r[1])) / 2 };
    };
    const eyes = [];
    for (let y = 0; y < h; y += 2) {
      let run = [0, 0, 0, 0, 0];
      let v = 0;
      let len = 0;
      for (let x = 0; x <= w; x++) {
        const c = x < w ? on[y * w + x] : 2;
        if (c === v) { len += 1; continue; }
        run = [...run.slice(1), len];
        if (v === 1 && eyeLike(run)) {
          let cx = x - run[4] - run[3] - run[2] / 2;
          const up = cross(cx, y, 0, 1);
          if (up) {
            const cy = y + up.shift;
            const side = cross(cx, cy, 1, 0);
            if (side) {
              cx += side.shift;
              const e = eyes.find((z) => Math.hypot(z.x - cx, z.y - cy) < z.u * 3);
              if (e) { e.x = (e.x * e.n + cx) / (e.n + 1); e.y = (e.y * e.n + cy) / (e.n + 1); e.u = (e.u * e.n + side.u) / (e.n + 1); e.n += 1; } else eyes.push({ x: cx, y: cy, u: (side.u + up.u) / 2, n: 1 });
            }
          }
        }
        v = c;
        len = 1;
      }
    }
    const l = eyes.sort((a, b) => b.n - a.n).slice(0, 7);
    for (let i = 0; i < l.length; i++) for (let j = 0; j < l.length; j++) for (let k = 0; k < l.length; k++) {
      if (i === j || j === k || i === k) continue;
      const [o, a, b] = [l[i], l[j], l[k]]; // coin, à droite, en bas
      const [ax, ay, bx, by] = [a.x - o.x, a.y - o.y, b.x - o.x, b.y - o.y];
      const [la, lb] = [Math.hypot(ax, ay), Math.hypot(bx, by)];
      if (ax * by - ay * bx <= 0 || Math.abs(la - lb) > Math.max(la, lb) * 0.35 || Math.abs(ax * bx + ay * by) > la * lb * 0.35) continue;
      const s = N - 7; // cases entre deux repères
      if (Math.abs(la / o.u - s) > s * 0.45) continue;
      // Le quatrième point : le petit repère, cherché autour de sa place attendue. Il corrige la perspective.
      const flat = (r, c) => [o.x + (ax * (c - 3)) / s + (bx * (r - 3)) / s, o.y + (ay * (c - 3)) / s + (by * (r - 3)) / s];
      const [gx, gy] = flat(26, 26);
      const spots = [];
      const reach = Math.ceil(o.u * 5);
      for (let dy = -reach; dy <= reach; dy += Math.max(1, o.u / 4)) for (let dx = -reach; dx <= reach; dx += Math.max(1, o.u / 4)) {
        let ok = 0;
        for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) ok += +(at(gx + dx + (ax * c + bx * r) / s, gy + dy + (ay * c + by * r) / s) === +(Math.max(Math.abs(r), Math.abs(c)) !== 1));
        if (ok >= 22) spots.push([ok * 100 - Math.hypot(dx, dy) / o.u, gx + dx, gy + dy]);
      }
      spots.sort((x, y) => y[0] - x[0]);
      const z = spots.filter((x) => x[0] > spots[0][0] - 90);
      const middle = z.length ? [[z.reduce((n, x) => n + x[1], 0) / z.length, z.reduce((n, x) => n + x[2], 0) / z.length]] : [];
      for (const p of [...middle, ...spots.slice(0, 3).map((x) => x.slice(1)), [gx, gy]]) {
        const H = plane([[3, 3, o.x, o.y], [N - 4, 3, a.x, a.y], [3, N - 4, b.x, b.y], [26, 26, ...p]]);
        const t = H && text((r, c) => { const z = H[6] * c + H[7] * r + 1; return at((H[0] * c + H[1] * r + H[2]) / z, (H[3] * c + H[4] * r + H[5]) / z); });
        if (t) return t;
      }
    }
    return null;
  }
  // La transformation qui envoie quatre cases sur quatre points de l'image
  function plane(p) {
    const A = p.flatMap(([c, r, x, y]) => [[c, r, 1, 0, 0, 0, -c * x, -r * x, x], [0, 0, 0, c, r, 1, -c * y, -r * y, y]]);
    for (let i = 0; i < 8; i++) {
      const b = A.slice(i).reduce((m, r, k) => (Math.abs(r[i]) > Math.abs(A[m][i]) ? i + k : m), i);
      [A[i], A[b]] = [A[b], A[i]];
      if (Math.abs(A[i][i]) < 1e-9) return null;
      for (let j = 0; j < 8; j++) if (j !== i) { const f = A[j][i] / A[i][i]; for (let k = i; k < 9; k++) A[j][k] -= f * A[i][k]; }
    }
    return A.map((r, i) => r[8] / r[i]);
  }
  const friend = (pseudo) => HOME + pseudo;
  // Le pseudo écrit dans un code Konvert, ou rien
  const who = (s) => (String(s || '').startsWith(HOME) && /^[a-z0-9._]{3,24}$/.test(s.slice(HOME.length)) ? s.slice(HOME.length) : '');
  // Filme jusqu'à trouver un code d'ami. Rend une fonction qui arrête tout.
  function scan(video, found, fail) {
    let on = true;
    let stream = null;
    const c = document.createElement('canvas');
    const x = c.getContext('2d', { willReadFrequently: true });
    const stop = () => { on = false; stream?.getTracks().forEach((k) => k.stop()); video.srcObject = null; };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
        if (!on) return stream.getTracks().forEach((k) => k.stop());
        video.srcObject = stream;
        await video.play();
        while (on) {
          const k = 480 / Math.min(video.videoWidth || 480, video.videoHeight || 480);
          c.width = Math.round(video.videoWidth * k);
          c.height = Math.round(video.videoHeight * k);
          if (c.width && c.height) {
            x.drawImage(video, 0, 0, c.width, c.height);
            const p = who(decode(x.getImageData(0, 0, c.width, c.height)));
            if (p && on) { stop(); return found(p); }
          }
          await new Promise((r) => setTimeout(r, 120));
        }
      } catch (e) { if (on) { stop(); fail(e); } }
    })();
    return stop;
  }
  window.KQr = { svg, encode, decode, friend, who, scan };
})();
