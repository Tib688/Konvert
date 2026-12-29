// L'ouverture sur téléphone : les flèches tournent, Konverto arrive, attrape l'app et la tire depuis le bas.
// Le même fichier sert à l'app Android et à la page iPhone (server/public/app/intro.js) : garder les deux copies identiques.
(() => {
  // Chargé en tout premier dans la page, pour que l'app ne se voie pas avant les flèches
  const android = !/\/app\/intro\.js/.test(document.currentScript.src);
  const wanted = android
    ? /Android/.test(navigator.userAgent)
    : navigator.standalone || matchMedia('(display-mode: standalone)').matches || window.KONVERT_TEST;
  if (!wanted || !Element.prototype.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Une seule fois par lancement, pas après une connexion qui recharge la page
  try { if (sessionStorage.intro) return; sessionStorage.intro = '1'; } catch { /* stockage coupé */ }

  const el = (parent, css, tag = 'div') => { const n = document.createElement(tag); Object.assign(n.style, css); parent.append(n); return n; };
  const NS = 'http://www.w3.org/2000/svg';
  const layer = (z) => { const n = el(document.body, { position: 'fixed', inset: '0', zIndex: z, overflow: 'hidden' }); n.setAttribute('aria-hidden', 'true'); return n; };

  // Les flèches ont la couleur choisie dans Konvert, comme l'icône
  const COLORS = { lime: '#c6f45c', orange: '#ff8a4c', pink: '#ff79a8', violet: '#ac94ff', blue: '#6aa5ff', mint: '#3fdcb0' };
  let color = '';
  try { color = COLORS[localStorage.getItem(android ? 'kv-accent' : 'konvertAccent')]; } catch { /* stockage coupé */ }

  const back = layer(9000);
  back.style.background = '#07080c';
  const logo = document.createElementNS(NS, 'svg');
  logo.setAttribute('viewBox', '0 0 512 512');
  Object.assign(logo.style, { position: 'absolute', left: 'calc(50% - 56px)', top: 'calc(50% - 56px)', width: '112px', height: '112px', color: color || COLORS.lime, willChange: 'transform' });
  const g = document.createElementNS(NS, 'g');
  const path = (parent, d, line) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', line ? 'none' : 'currentColor'); if (line) { p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '40'); } parent.append(p); };
  path(g, 'M126.1 181 A150 150 0 0 1 385.9 181M385.9 331 A150 150 0 0 1 126.1 331', true);
  path(g, 'M411.9 226 417.1 163 354.7 199zM100.1 286 94.9 349 157.3 313z');
  path(logo, 'M226 192v128l104-64z');
  g.style.transformOrigin = '256px 256px';
  logo.append(g);
  back.append(logo);
  // Le logo est identique après un demi-tour : chaque élan en fait un, sans raccord visible
  g.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(180deg)' }], { duration: 420, iterations: Infinity, easing: 'cubic-bezier(.5,0,.2,1)' });

  const front = layer(9002);
  const src = android ? 'img/pull.webp' : '/app/pull.webp';
  const img = new Image();
  img.src = src;
  let sheet = null;
  let kept = '';
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    back.remove();
    front.remove();
    if (sheet) { sheet.getAnimations().forEach((a) => { if (a.id === 'intro') a.cancel(); }); sheet.style.cssText = kept; }
  };
  const quit = () => {
    if (over) return;
    front.style.pointerEvents = 'none';
    Promise.all([back, front].map((n) => n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).finished)).then(end, end);
  };
  front.addEventListener('pointerdown', quit, { once: true });

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  Promise.all([Promise.race([img.decode().then(() => true, () => false), wait(1200)]), wait(840)]).then(([ready]) => {
    if (over) return;
    if (!ready) { quit(); return; }
    play();
  });

  function play() {
    const W = innerWidth;
    const H = innerHeight;
    const w = Math.min(280, W * 0.62);
    const h = w * 1.196;
    const GRIP = 0.65; // hauteur des mains dans le dessin
    const T = { arrive: 420, dive: 700, grab: 830, top: 1400, gone: 1500 };
    // L'écran qui attend derrière : la connexion si elle est ouverte, sinon l'app
    sheet = ['#auth', '#install', '#app', '.app'].map((q) => document.querySelector(q)).find((n) => n && !n.hidden);
    if (!sheet) { quit(); return; }

    const clamp = (v) => Math.max(0, Math.min(1, v));
    const out = (v) => 1 - (1 - v) ** 3;
    const both = (v) => (v < 0.5 ? 4 * v ** 3 : 1 - (2 - 2 * v) ** 3 / 2);
    const back2 = (v) => 1 + 2.4 * (v - 1) ** 3 + 1.4 * (v - 1) ** 2;
    const mid = H / 2 - h * 0.756; // le logo tombe pile sur son ventre
    const low = H - h * GRIP - 10;
    const lift = (t) => { const v = clamp((t - T.grab) / (T.top - T.grab)); return v < 0.5 ? 8 * v ** 4 : 1 - (2 - 2 * v) ** 4 / 2; };
    const sheetY = (t) => (t < T.dive ? H : t < T.grab ? H - 10 * out((t - T.dive) / 60 > 1 ? 1 : (t - T.dive) / 60) : (H - 10) * (1 - lift(t)));
    const ghostY = (t) => {
      if (t < T.arrive) return -h + (mid + h) * back2(t / T.arrive);
      if (t < T.dive) return mid + (low - mid) * both((t - T.arrive) / (T.dive - T.arrive));
      // Il se tasse un peu avant de tirer, puis lâche en haut
      const crouch = t < T.grab ? 8 * Math.sin((Math.PI * (t - T.dive)) / (T.grab - T.dive)) : 0;
      return sheetY(t) - h * GRIP + crouch - h * 0.5 * clamp((t - T.top + 160) / 260) ** 2;
    };
    const lean = (t) => (t < T.dive ? 7 * Math.sin((Math.PI * t) / T.dive) : 0);

    const steps = [];
    for (let t = 0; t <= T.gone; t += 1000 / 60) steps.push(t);
    const run = (n, frames) => { const a = n.animate(frames, { duration: T.gone, easing: 'linear', fill: 'both' }); a.id = 'intro'; return a; };
    const moves = steps.map((t) => {
      const speed = (ghostY(t + 8) - ghostY(t - 8 < 0 ? 0 : t - 8)) / 16;
      const s = Math.min(0.09, Math.abs(speed) * 0.035);
      return { transform: `translate3d(0, ${ghostY(t).toFixed(1)}px, 0) rotate(${lean(t).toFixed(2)}deg) scale(${(1 - s * 0.6).toFixed(3)}, ${(1 + s).toFixed(3)})` };
    });

    // Le corps passe derrière l'app, les mains devant : il la tient vraiment
    const ghost = (parent, clip) => {
      const box = el(parent, { position: 'absolute', left: `${(W - w) / 2}px`, top: '0', width: `${w}px`, height: `${h}px`, transformOrigin: `50% ${GRIP * 100}%`, willChange: 'transform' });
      const view = el(box, { position: 'absolute', inset: '0', overflow: 'hidden', clipPath: clip || 'none' });
      const pic = el(view, { position: 'absolute', left: '0', top: '0', width: '200%', height: '100%', maxWidth: 'none' }, 'img');
      pic.src = src;
      pic.alt = '';
      // Les yeux se plissent de joie au moment où il tire
      pic.animate([{ transform: 'none' }, { transform: 'translateX(-50%)' }], { duration: 1, delay: T.grab + 40, fill: 'both', easing: 'step-end' });
      run(box, moves);
    };
    ghost(back);
    const hands = 'polygon(0 55%, 17% 55%, 17% 73%, 81.5% 73%, 81.5% 55%, 100% 55%, 100% 73%, 0 73%)';
    ghost(front, hands);

    logo.animate([
      { transform: 'none', opacity: 1, offset: 0 },
      { transform: 'none', opacity: 1, offset: 0.35 },
      { transform: `scale(${((w * 0.18) / 70).toFixed(2)})`, opacity: 1, offset: 0.9 },
      { transform: `scale(${((w * 0.18) / 70).toFixed(2)})`, opacity: 0, offset: 1 },
    ], { duration: T.arrive, fill: 'forwards', easing: 'cubic-bezier(.4,0,.2,1)' });

    kept = sheet.style.cssText;
    const glow = getComputedStyle(document.body, '::before').backgroundImage;
    Object.assign(sheet.style, {
      position: getComputedStyle(sheet).position === 'fixed' ? 'fixed' : 'relative', zIndex: 9001, willChange: 'transform',
      backgroundColor: getComputedStyle(document.documentElement).backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.body).backgroundColor : getComputedStyle(document.documentElement).backgroundColor,
      backgroundImage: android || glow === 'none' ? '' : glow,
      boxShadow: '0 -1px 0 rgba(255,255,255,.16), 0 -12px 40px rgba(0,0,0,.35)',
      borderRadius: '32px 32px 0 0',
    });
    run(sheet, steps.map((t) => ({ transform: `translate3d(0, ${sheetY(t).toFixed(1)}px, 0)` }))).finished.then(end, end);
  }
})();
