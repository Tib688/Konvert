// Verre liquide : la loupe qui glisse sous le doigt (barre du bas, choix de format) et le reflet des boutons.
// Safari ne sait pas déformer ce qui est derrière un élément : la loupe contient une copie des icônes, et c'est la copie qui se courbe.
(() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const NS = 'http://www.w3.org/2000/svg';
  let count = 0;

  // Carte de déformation d'une capsule : au bord, on montre ce qui est plus à l'intérieur
  function bend(w, h) {
    const band = h * 0.34;
    const max = band * 0.62;
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const x = c.getContext('2d');
    const img = x.createImageData(w, h);
    const r = h / 2;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const px = i + 0.5;
      const py = j + 0.5;
      const dx = px - Math.max(r, Math.min(w - r, px));
      const dy = py - r;
      const l = Math.hypot(dx, dy) || 1;
      const k = Math.max(0, 1 - Math.max(0, r - l) / band) ** 2;
      const o = (j * w + i) * 4;
      img.data[o] = 128 - (dx / l) * k * 127;
      img.data[o + 1] = 128 - (dy / l) * k * 127;
      img.data[o + 2] = 128;
      img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const id = `bend-${++count}`; // Safari garde l'ancien filtre si le nom ne change pas
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'defs');
    svg.innerHTML = `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${c.toDataURL()}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="${(max * 2).toFixed(1)}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
    return { id, svg };
  }

  // Une rangée de boutons avec une loupe. Appuyer la soulève, la glisser choisit.
  window.glide = (box) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.append(...box.children);
    const lens = document.createElement('div');
    lens.className = 'lens';
    lens.setAttribute('aria-hidden', 'true');
    const view = document.createElement('div');
    const copy = document.createElement('div');
    copy.className = 'row';
    view.append(copy);
    lens.append(view);
    box.append(row, lens);
    box.classList.add('glide');

    let slots = [];
    let w = 0;
    let filter = null;
    let x = 0; let vx = 0; let to = 0; // position
    let p = 0; let vp = 0; let up = 0; // loupe soulevée
    let raf = 0; let last = 0; let ready = false;
    const chosen = () => Math.max(0, [...row.children].findIndex((b) => b.getAttribute('aria-current') || b.getAttribute('aria-checked') === 'true'));

    function draw() {
      const s = Math.min(0.22, Math.abs(vx) / 5200);
      const grow = 1 + p * 0.22;
      lens.style.transform = `translate3d(${x}px,0,0) scale(${grow * (1 + s)}, ${grow * (1 - s * 0.7)})`;
      copy.style.transform = `translate3d(${row.offsetLeft - x}px,0,0)`;
      lens.style.setProperty('--p', Math.max(0, Math.min(1, p)).toFixed(3));
      view.style.filter = p > 0.04 && filter ? `url(#${filter.id})` : 'none';
      // Le vrai texte s'efface sous la loupe, sinon on le verrait en double
      const extra = (w * (grow - 1)) / 2;
      row.style.setProperty('--l', `${x - row.offsetLeft - extra + 6}px`);
      row.style.setProperty('--r', `${x - row.offsetLeft + w + extra - 6}px`);
    }
    function step(now) {
      // Ressort calculé par petits pas réguliers : même mouvement à 60 et à 120 images par seconde
      let dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (; dt > 0; dt -= 0.004) {
        const h = Math.min(dt, 0.004);
        vx += ((to - x) * 420 - vx * 31) * h;
        x += vx * h;
        vp += ((up - p) * 520 - vp * 27) * h;
        p += vp * h;
      }
      const still = Math.abs(to - x) < 0.1 && Math.abs(vx) < 4 && Math.abs(up - p) < 0.004 && Math.abs(vp) < 0.04;
      if (still) { x = to; p = up; vx = vp = 0; }
      draw();
      raf = still ? 0 : requestAnimationFrame(step);
    }
    function go() {
      if (calm.matches) { x = to; p = 0; vx = vp = 0; return draw(); }
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
    }
    function sync() {
      if (!slots.length) return;
      to = slots[chosen()] ?? 0;
      if (ready) return go();
      ready = true;
      x = to;
      draw();
    }
    function measure() {
      const b = [...row.children];
      if (!b.length || !box.offsetWidth) return;
      slots = b.map((e) => e.offsetLeft);
      const h = b[0].offsetHeight;
      w = b[0].offsetWidth;
      Object.assign(lens.style, { width: `${w}px`, height: `${h}px`, top: `${b[0].offsetTop}px` });
      copy.style.width = `${row.offsetWidth}px`;
      filter?.svg.remove();
      filter = bend(w, h);
      document.body.append(filter.svg);
      ready = false;
      sync();
    }
    function fill() {
      copy.replaceChildren(...[...row.children].map((b) => {
        const s = document.createElement('span');
        for (const n of b.childNodes) if (n.id !== 'dot') s.append(n.cloneNode(true));
        return s;
      }));
      measure();
    }

    let drag = null;
    let tapped = 0;
    box.addEventListener('pointerdown', (e) => {
      if (!slots.length || e.button) return;
      const left = box.getBoundingClientRect().left;
      const over = (cx) => Math.max(0, Math.min(slots.length - 1, slots.findLastIndex((s) => cx - left >= s)));
      drag = { id: e.pointerId, from: e.clientX, over, left, moved: false };
      box.setPointerCapture(e.pointerId);
      up = 1;
      to = slots[over(e.clientX)];
      go();
    });
    box.addEventListener('pointermove', (e) => {
      if (drag?.id !== e.pointerId) return;
      if (!drag.moved && Math.abs(e.clientX - drag.from) < 6) return;
      drag.moved = true;
      const end = slots[slots.length - 1];
      const want = e.clientX - drag.left - w / 2;
      // Au bout, la loupe résiste comme un élastique
      to = want < slots[0] ? slots[0] - (slots[0] - want) * 0.12 : want > end ? end + (want - end) * 0.12 : want;
      go();
    });
    const drop = (e) => {
      if (drag?.id !== e.pointerId) return;
      const d = drag;
      drag = null;
      up = 0;
      tapped = performance.now();
      if (e.type === 'pointerup') row.children[d.over(e.clientX)].click();
      sync();
    };
    box.addEventListener('pointerup', drop);
    box.addEventListener('pointercancel', drop);
    // Le doigt est déjà compté ci-dessus ; le clavier et VoiceOver passent par ici
    box.addEventListener('click', (e) => { if (e.isTrusted && performance.now() - tapped < 700) { e.stopPropagation(); e.preventDefault(); } }, true);
    new ResizeObserver(measure).observe(box);
    fill();
    return { sync, set: (...b) => { row.replaceChildren(...b); fill(); } };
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
