// Verre liquide : la loupe qui glisse sous le doigt (barre du bas, choix de format) et le reflet des boutons.
// Les icônes, les mots et la loupe sont dessinés ensemble par la carte graphique : la déformation est continue du bord
// au centre, donc rien n'est coupé ni doublé, même en glissant très lentement. Les vrais boutons restent dessous,
// invisibles, pour le doigt, le clavier et VoiceOver.
(() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const PAD = 18; // la loupe soulevée et son ombre dépassent de la barre

  /* ---------- Le dessin, un seul pour toutes les barres ---------- */
  const VERTEX = 'attribute vec2 at; varying vec2 uv; void main() { uv = at * 0.5 + 0.5; gl_Position = vec4(at, 0.0, 1.0); }';
  const FRAGMENT = `precision highp float;
    varying vec2 uv;
    uniform vec2 size;   // la barre, sans la marge
    uniform vec2 mid;    // centre de la loupe
    uniform vec2 half_;  // sa demi-taille
    uniform float up;    // 0 posée, 1 soulevée
    uniform float dpr;
    uniform sampler2D plain;
    uniform sampler2D lit;
    float shape(vec2 p, vec2 h) { vec2 q = abs(p) - h + h.y; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - h.y; }
    vec4 read(sampler2D t, vec2 p) {
      vec2 c = p / size;
      vec2 in_ = step(vec2(0.0), c) * step(c, vec2(1.0));
      return texture2D(t, clamp(c, 0.0, 1.0)) * in_.x * in_.y;
    }
    vec4 over(vec4 top, vec4 low) { return top + low * (1.0 - top.a); }
    void main() {
      vec2 p = vec2(uv.x, 1.0 - uv.y) * (size + ${2 * PAD}.0) - ${PAD}.0;
      vec2 v = p - mid;
      float d = shape(v, half_);
      vec4 color = read(plain, p);
      // L'ombre de la loupe, seulement autour
      float far = max(shape(v - vec2(0.0, 5.0 * up), half_), 0.0);
      color = over(vec4(0.0, 0.0, 0.0, 0.34 * up * exp(-far / 6.0)), color);
      float inside = clamp(0.5 - d * dpr, 0.0, 1.0);
      if (inside > 0.0) {
        // Au bord on voit juste ce qui est dessous ; plus on va vers le centre, plus ça grossit
        float deep = clamp(-d / (half_.y * 0.8), 0.0, 1.0);
        float bend = sin(deep * 1.5708);
        float zoom = 1.0 - 0.17 * up * bend;
        // Un soupçon d'arc-en-ciel là où le verre courbe le plus
        float split = 0.007 * up * bend * (1.0 - deep);
        vec4 g = read(lit, mid + v * zoom);
        vec4 r = read(lit, mid + v * (zoom - split));
        vec4 b = read(lit, mid + v * (zoom + split));
        vec4 seen = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
        vec4 glass = vec4(vec3(1.0), 1.0) * (mix(0.13, 0.055, up) + 0.13 * up * pow(1.0 - deep, 3.0));
        glass = over(seen, glass);
        // La lumière accroche le bord en haut à gauche et en bas à droite
        vec2 e = vec2(0.5, 0.0);
        vec2 n = normalize(vec2(shape(v + e.xy, half_) - shape(v - e.xy, half_), shape(v + e.yx, half_) - shape(v - e.yx, half_)) + 1e-5);
        float side = dot(n, normalize(vec2(-0.55, -0.83)));
        float rim = smoothstep(-1.5, -0.4, d) * mix(0.16, 0.2, up);
        rim += smoothstep(-1.7, -0.3, d) * up * (0.62 * pow(max(side, 0.0), 2.0) + 0.4 * pow(max(-side, 0.0), 3.0));
        glass = over(vec4(1.0) * min(rim, 0.9), glass);
        color = mix(color, glass, inside);
      }
      gl_FragColor = color;
    }`;
  const pen = (() => {
    const canvas = document.createElement('canvas');
    let gl = null;
    let at = null;
    const users = new Set();
    function start() {
      const make = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
      const prog = gl.createProgram();
      gl.attachShader(prog, make(gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(prog, make(gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const spot = gl.getAttribLocation(prog, 'at');
      gl.enableVertexAttribArray(spot);
      gl.vertexAttribPointer(spot, 2, gl.FLOAT, false, 0, 0);
      at = Object.fromEntries(['size', 'mid', 'half_', 'up', 'dpr', 'plain', 'lit'].map((k) => [k, gl.getUniformLocation(prog, k)]));
      gl.uniform1i(at.plain, 0);
      gl.uniform1i(at.lit, 1);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      return true;
    }
    try {
      gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
      if (gl && !start()) gl = null;
    } catch { gl = null; }
    // L'iPhone peut reprendre la carte graphique quand l'app est en arrière-plan
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => { if (start()) users.forEach((again) => again()); });
    return {
      get ok() { return Boolean(gl); },
      users,
      texture(img, old) {
        if (gl.isContextLost()) return null;
        if (old) gl.deleteTexture(old);
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        return t;
      },
      free(...list) { for (const t of list) if (t) gl.deleteTexture(t); },
      draw(out, o) {
        if (gl.isContextLost() || !o.plain || !o.lit) return;
        const { width: w, height: h } = out.canvas;
        if (canvas.width < w || canvas.height < h) { canvas.width = Math.max(canvas.width, w); canvas.height = Math.max(canvas.height, h); }
        gl.viewport(0, 0, w, h);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, o.plain);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, o.lit);
        gl.uniform2f(at.size, o.w, o.h);
        gl.uniform2f(at.mid, o.x, o.y);
        gl.uniform2f(at.half_, o.hw, o.hh);
        gl.uniform1f(at.up, o.up);
        gl.uniform1f(at.dpr, o.dpr);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        out.clearRect(0, 0, w, h);
        out.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h);
      },
    };
  })();

  /* ---------- L'image des boutons : leurs icônes et leurs mots, au même endroit que les vrais ---------- */
  function icon(x, svg, from, color) {
    const symbol = document.querySelector(svg.querySelector('use')?.getAttribute('href') || '#rien');
    if (!symbol) return;
    const [vx, vy, vw, vh] = symbol.getAttribute('viewBox').split(/[ ,]+/).map(Number);
    const r = svg.getBoundingClientRect();
    const k = Math.min(r.width / vw, r.height / vh);
    x.save();
    x.translate(r.left - from.left + (r.width - vw * k) / 2 - vx * k, r.top - from.top + (r.height - vh * k) / 2 - vy * k);
    x.scale(k, k);
    x.lineCap = x.lineJoin = 'round';
    for (const n of symbol.children) {
      const num = (a) => Number(n.getAttribute(a) || 0);
      const path = new Path2D(n.tagName === 'path' ? n.getAttribute('d') : undefined);
      if (n.tagName === 'circle') path.arc(num('cx'), num('cy'), num('r'), 0, 7);
      if (n.tagName === 'rect') path.roundRect(num('x'), num('y'), num('width'), num('height'), num('rx'));
      if (n.getAttribute('fill') === 'currentColor') { x.fillStyle = color; x.fill(path); }
      if (n.getAttribute('stroke') !== 'none') { x.strokeStyle = color; x.lineWidth = Number(n.getAttribute('stroke-width')) || 1.6; x.stroke(path); }
    }
    x.restore();
  }
  function words(x, node, from, color) {
    const style = getComputedStyle(node.parentElement);
    x.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    x.fillStyle = color;
    x.textBaseline = 'alphabetic';
    const m = x.measureText('x');
    const range = document.createRange();
    for (const word of node.data.matchAll(/\S+/g)) {
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const r = range.getBoundingClientRect();
      x.fillText(word[0], r.left - from.left, r.top - from.top + (r.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent);
    }
  }
  function picture(row, from, w, h, scale, color) {
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(w * scale), height: Math.round(h * scale) });
    const x = c.getContext('2d');
    x.scale(c.width / w, c.height / h);
    const walk = (n) => {
      if (n.nodeType === 3) { if (n.data.trim()) words(x, n, from, color); return; }
      if (n.nodeType !== 1 || n.hidden) return;
      if (n.tagName === 'svg') { icon(x, n, from, color); return; }
      if (n.id === 'dot') {
        const r = n.getBoundingClientRect();
        x.fillStyle = getComputedStyle(n).backgroundColor;
        x.beginPath();
        x.arc(r.left - from.left + r.width / 2, r.top - from.top + r.height / 2, r.width / 2, 0, 7);
        x.fill();
        return;
      }
      n.childNodes.forEach(walk);
    };
    walk(row);
    return c;
  }

  /* ---------- Une rangée de boutons avec une loupe. Appuyer la soulève, la glisser choisit ---------- */
  window.glide = (box) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.append(...box.children);
    // Sans carte graphique : une simple pastille derrière les mots
    const lens = document.createElement(pen.ok ? 'canvas' : 'div');
    lens.className = pen.ok ? 'glass' : 'lens';
    lens.setAttribute('aria-hidden', 'true');
    if (pen.ok) box.append(row, lens); else box.append(lens, row);
    box.classList.add('glide', pen.ok ? 'drawn' : 'flat');
    const out = pen.ok ? lens.getContext('2d') : null;

    let slots = [];
    let w = 0; let h = 0; let top = 0; let W = 0; let H = 0; let dpr = 1;
    let plain = null; let lit = null;
    let x = 0; let vx = 0; let to = 0; // position
    let p = 0; let vp = 0; let up = 0; // loupe soulevée
    let raf = 0; let last = 0; let ready = false; let later = 0;
    const chosen = () => Math.max(0, [...row.children].findIndex((b) => b.getAttribute('aria-current') || b.getAttribute('aria-checked') === 'true'));

    function draw() {
      // Elle s'étire un peu quand elle file, et garde sa forme quand on va lentement
      const s = Math.min(0.16, Math.max(0, Math.abs(vx) - 60) / 6400);
      const grow = 1 + p * 0.16;
      if (!out) { lens.style.transform = `translate3d(${x}px,0,0) scale(${1 + s}, ${1 - s * 0.6})`; return; }
      pen.draw(out, { plain, lit, w: W, h: H, dpr, x: x + w / 2, y: top + h / 2, hw: (w / 2) * grow * (1 + s), hh: (h / 2) * grow * (1 - s * 0.6), up: Math.max(0, Math.min(1, p)) });
    }
    function step(now) {
      // Ressort calculé par petits pas réguliers : même mouvement à 60 et à 120 images par seconde
      let dt = Math.min(0.05, Math.max(0, now - last) / 1000);
      last = now;
      const hard = drag?.moved ? 1500 : 420; // sous le doigt, elle colle au doigt
      const soft = drag?.moved ? 74 : 33;
      for (; dt > 0; dt -= 0.002) {
        const t = Math.min(dt, 0.002);
        vx += ((to - x) * hard - vx * soft) * t;
        x += vx * t;
        vp += ((up - p) * 420 - vp * 34) * t;
        p += vp * t;
      }
      const still = Math.abs(to - x) < 0.05 && Math.abs(vx) < 2 && Math.abs(up - p) < 0.003 && Math.abs(vp) < 0.03;
      if (still) { x = to; p = up; vx = vp = 0; }
      draw();
      raf = still ? 0 : requestAnimationFrame(step);
    }
    function go() {
      if (calm.matches) { x = to; p = 0; vx = vp = 0; return draw(); }
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
    }
    function sync() {
      if (!slots.length || drag) return;
      to = slots[chosen()] ?? 0;
      if (ready) return go();
      ready = true;
      x = to;
      draw();
    }
    function paint() {
      if (!out || !W) return;
      const from = box.getBoundingClientRect();
      const zoom = from.width / box.offsetWidth || 1; // pendant une animation d'ouverture, la page peut être plus petite
      if (Math.abs(zoom - 1) > 0.002) { clearTimeout(later); later = setTimeout(paint, 250); return; }
      const css = getComputedStyle(box);
      const scale = Math.min(dpr * 2, 4096 / W);
      const edge = { left: from.left + box.clientLeft, top: from.top + box.clientTop };
      plain = pen.texture(picture(row, edge, W, H, scale, css.getPropertyValue('--ink').trim()), plain);
      lit = pen.texture(picture(row, edge, W, H, scale, css.getPropertyValue('--ink-lit').trim()), lit);
      draw();
    }
    function measure() {
      const b = [...row.children];
      if (!b.length || !box.offsetWidth) {
        // Barre retirée ou cachée : sa mémoire est rendue
        if (out) { pen.free(plain, lit); plain = lit = null; W = 0; }
        if (box.isConnected) pen.users.add(measure); else pen.users.delete(measure);
        return;
      }
      pen.users.add(measure);
      slots = b.map((e) => row.offsetLeft + e.offsetLeft);
      w = b[0].offsetWidth;
      h = b[0].offsetHeight;
      top = row.offsetTop + b[0].offsetTop;
      W = box.clientWidth;
      H = box.clientHeight;
      dpr = Math.min(3, window.devicePixelRatio || 1);
      if (out) {
        lens.width = Math.round((W + 2 * PAD) * dpr);
        lens.height = Math.round((H + 2 * PAD) * dpr);
        Object.assign(lens.style, { width: `${W + 2 * PAD}px`, height: `${H + 2 * PAD}px`, left: `${-PAD}px`, top: `${-PAD}px` });
      } else Object.assign(lens.style, { width: `${w}px`, height: `${h}px`, top: `${top}px` });
      ready = false;
      sync();
      paint();
    }

    let drag = null;
    let tapped = 0;
    const near = (px) => slots.reduce((best, s, i) => (Math.abs(s - px) < Math.abs(slots[best] - px) ? i : best), 0);
    box.addEventListener('pointerdown', (e) => {
      if (!slots.length || e.button || drag) return;
      const left = box.getBoundingClientRect().left;
      const slot = near(e.clientX - left - w / 2);
      drag = { id: e.pointerId, from: e.clientX, slot, moved: false };
      box.setPointerCapture(e.pointerId);
      up = 1;
      to = slots[slot];
      go();
    });
    box.addEventListener('pointermove', (e) => {
      if (drag?.id !== e.pointerId) return;
      if (!drag.moved) {
        if (Math.abs(e.clientX - drag.from) < 5) return;
        // On part de là où est la loupe : aucun saut au premier mouvement
        drag.moved = true;
        drag.from = e.clientX - x;
      }
      const want = e.clientX - drag.from;
      const end = slots[slots.length - 1];
      // Au bout, la loupe résiste comme un élastique
      to = want < slots[0] ? slots[0] - (slots[0] - want) * 0.12 : want > end ? end + (want - end) * 0.12 : want;
      go();
    });
    const drop = (e) => {
      if (drag?.id !== e.pointerId) return;
      const pick = drag.moved ? near(to) : drag.slot;
      drag = null;
      up = 0;
      tapped = performance.now();
      if (e.type === 'pointerup') row.children[pick].click();
      sync();
    };
    box.addEventListener('pointerup', drop);
    box.addEventListener('pointercancel', drop);
    // Le doigt est déjà compté ci-dessus ; le clavier et VoiceOver passent par ici
    box.addEventListener('click', (e) => { if (e.isTrusted && performance.now() - tapped < 700) { e.stopPropagation(); e.preventDefault(); } }, true);
    new ResizeObserver(measure).observe(box);
    // Un mot traduit, une pastille de message, une autre couleur : l'image est refaite, une seule fois par changement
    let asked = 0;
    const redo = () => { asked ||= requestAnimationFrame(() => { asked = 0; paint(); }); };
    if (out) {
      new MutationObserver(redo).observe(row, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
      new MutationObserver(() => (box.isConnected ? redo() : null)).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-accent'] });
      document.fonts?.ready.then(measure);
    }
    measure();
    return { sync, set: (...b) => { row.replaceChildren(...b); measure(); } };
  };

  // La lumière suit le doigt sur les boutons de verre
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('.btn, .orb');
    if (!b) return;
    const r = b.getBoundingClientRect();
    b.style.setProperty('--mx', `${e.clientX - r.left}px`);
    b.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });
  document.addEventListener('touchstart', () => {}, { passive: true }); // sans ça, Safari ignore :active
})();
