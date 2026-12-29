// Puts Konvert's button in the page, and opens the panel next to it. Nothing is read or sent before a click.
const NS = 'http://www.w3.org/2000/svg';
let open = null; // { panel, near }

function shut() { open?.panel.close(); open = null; }

async function show(info, near, side) {
  if (open?.near === near) return shut();
  shut();
  if (!info?.url) return;
  info.title ||= document.title.replace(/^\(\d+\)\s*/, '').replace(/\s+[-|/]\s+(YouTube|TikTok|X)$/, '');
  const mine = { near };
  open = mine;
  const panel = await kvPanel(info, {
    send: (link) => { location.href = link; },
    onClose: () => { near.removeAttribute('aria-expanded'); if (open === mine) open = null; },
  });
  mine.panel = panel;
  if (open !== mine) return; // closed or replaced meanwhile
  // In the top layer: above the site's own windows
  panel.host.popover = 'manual';
  document.documentElement.append(panel.host);
  panel.host.showPopover();
  near.setAttribute('aria-expanded', 'true');
  const place = () => {
    if (!near.isConnected || !near.getClientRects().length) return shut();
    const b = near.getBoundingClientRect();
    const w = panel.panel.offsetWidth;
    const h = panel.panel.offsetHeight;
    const [W, H] = [document.documentElement.clientWidth, innerHeight];
    const fit = (x, max) => Math.max(12, Math.min(x, max - 12));
    let x = fit(b.right - w, W - w);
    let y;
    let origin;
    if (side) y = null; // a column of buttons: leave it and the video in sight
    else if (b.bottom + 8 + h < H - 12) { y = b.bottom + 8; origin = 'top'; }
    else if (b.top - 8 - h > 12) { y = b.top - 8 - h; origin = 'bottom'; }
    if (y == null) { // beside it, on the free side
      y = fit(b.top + b.height / 2 - h / 2, H - h);
      x = b.right + 12 + w < W - 12 ? b.right + 12 : Math.max(12, b.left - w - 12);
      origin = `${Math.round(b.top + b.height / 2 - y)}px`;
    }
    panel.host.style.left = `${Math.round(x)}px`;
    panel.host.style.top = `${Math.round(y)}px`;
    panel.panel.style.transformOrigin = `${Math.round(Math.max(0, Math.min(w, b.left + b.width / 2 - x)))}px ${origin}`;
  };
  panel.onPlace(place);
  mine.place = place;
  place();
  requestAnimationFrame(() => requestAnimationFrame(() => panel.panel.classList.remove('off')));
  panel.focus();
}
addEventListener('pointerdown', (e) => { if (open?.panel && !e.composedPath().includes(open.panel.host) && !open.near.contains(e.target)) shut(); }, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) shut(); }, true);
let moving = 0;
const follow = () => { if (open?.place && !moving) moving = requestAnimationFrame(() => { moving = 0; open?.place?.(); }); };
addEventListener('scroll', follow, { capture: true, passive: true });
addEventListener('resize', follow);

// Konvert's two arrows, drawn like the icons around them: in lines, or full (solid) where the site's are full.
// One mask for the whole drawing: its parts overlap, and would show with a see-through colour.
const MARKS = {
  line: { box: '56 56 400 400', arc: 34, join: 12, d: 'M413.9 229.5 349.5 202 422.3 160zM98.1 282.5 162.5 310 89.7 352zM222 204v104l86-52z' },
  solid: { box: '62 62 388 388', arc: 50, join: 16, d: 'M416.9 234.7 342.6 206 429.2 156zM95.1 277.3 169.4 306 82.8 356zM214 190v132l110-66z' },
};
let marks = 0;
function mark(size, solid) {
  const m = MARKS[solid ? 'solid' : 'line'];
  const el = (name, attrs, ...kids) => {
    const n = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    n.append(...kids);
    return n;
  };
  const id = `konvert-mark-${++marks}`;
  const all = { x: 0, y: 0, width: 512, height: 512 };
  const s = el('svg', { viewBox: m.box, 'aria-hidden': 'true' },
    el('mask', { id, maskUnits: 'userSpaceOnUse', ...all },
      el('path', { d: 'M126.1 181A150 150 0 0 1 385.9 181M385.9 331A150 150 0 0 1 126.1 331', fill: 'none', stroke: '#fff', 'stroke-width': m.arc, 'stroke-linecap': 'round' }),
      el('path', { d: m.d, fill: '#fff', stroke: '#fff', 'stroke-width': m.join, 'stroke-linejoin': 'round' })),
    el('rect', { ...all, fill: 'currentColor', mask: `url(#${id})` }));
  s.style.cssText = `display:block;width:${size}px;height:${size}px;color:inherit;pointer-events:none`;
  return s;
}

// The same element as the site's, emptied of its behaviour: classes and boxes stay, icon and text become ours
function copyLook(like, text, solid) {
  let icon = false;
  let said = false;
  const copy = (n) => {
    if (n.localName === 'svg') {
      if (icon) return null;
      icon = true;
      const m = mark(Math.round(n.getBoundingClientRect().width) || 24, solid);
      if (n.getAttribute('color')) m.style.color = n.getAttribute('color');
      else if (n.style.color) m.style.color = n.style.color;
      return m;
    }
    const own = n.localName.includes('-');
    const e = document.createElement(own || n.localName === 'a' ? 'div' : n.localName);
    if (n.classList.length) e.className = n.className;
    if (n.getAttribute('style')) e.style.cssText = n.style.cssText; // sizes and colours, sometimes set there
    if (own) e.style.display = getComputedStyle(n).display;
    if (n.hasAttribute('data-tux-color-scheme')) e.dataset.tuxColorScheme = n.dataset.tuxColorScheme;
    if (e.localName === 'button') e.type = 'button';
    const kids = [...n.children].map(copy).filter(Boolean);
    if (kids.length) e.append(...kids);
    else if (words(n)) {
      if (!text || said) return null; // a counter, for example
      said = true;
      e.textContent = text;
    }
    return e;
  };
  const e = copy(like);
  return icon ? e : null;
}

// The site changes the size of its buttons with the window: ours is then made again
const sizeOf = (e) => `${innerWidth >= 1000} ${Math.round(e.querySelector('svg')?.getBoundingClientRect().width || 0)} ${Math.round(e.offsetHeight / 12)}`;
const madeAt = new WeakMap();
let later = () => {};
const resized = new ResizeObserver(() => later());

function make(spot) {
  // A tight column has no room for one more word
  const e = copyLook(spot.like, spot.menu || spot.like.offsetHeight > 60 ? spot.text : '', spot.solid);
  if (!e) return;
  madeAt.set(e, sizeOf(spot.like));
  resized.observe(spot.like);
  e.dataset.konvert = '';
  if (spot.gap) e.style.marginLeft = spot.gap;
  const main = e.matches('button') ? e : e.querySelector('button') || e;
  if (main.localName !== 'button') { main.setAttribute('role', spot.menu ? 'menuitem' : 'button'); main.tabIndex = 0; }
  main.setAttribute('aria-label', kvText('button'));
  // A round icon alone goes unnoticed among the site's own: our name beside it, where there is room
  if (spot.name && innerWidth >= 1000) {
    const t = document.createElement('span');
    t.textContent = 'Konvert';
    t.style.cssText = 'font:500 14px/36px Roboto,Arial,sans-serif;color:inherit;white-space:nowrap;pointer-events:none';
    e.style.width = 'auto';
    for (let n = main; n !== e && n; n = n.parentElement) n.style.width = 'auto';
    main.style.cssText += ';display:inline-flex;align-items:center;gap:6px;width:auto;padding:0 16px 0 10px';
    main.append(t);
  }
  main.setAttribute('aria-haspopup', 'dialog');
  if (!spot.menu) e.title = kvText('button');
  e.style.cursor = 'pointer';
  const act = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (!ev.isTrusted) return; // a real person only
    const info = spot.info();
    if (spot.menu) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    show(info, spot.menu ? spot.near() : main, spot.side);
  };
  e.addEventListener('click', act);
  e.addEventListener('keydown', (ev) => { if (main.localName !== 'button' && (ev.key === 'Enter' || ev.key === ' ')) act(ev); else if (ev.key !== 'Escape' && ev.key !== 'Tab') ev.stopPropagation(); });
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick']) e.addEventListener(t, (ev) => ev.stopPropagation(), { passive: true });
  if (spot.after) spot.after.after(e); else spot.before.before(e);
}

if (site) {
  const scan = () => {
    for (const s of site.spots()) {
      const mine = [...s.like.parentElement.children].find((c) => c.dataset.konvert !== undefined);
      if (mine && (mine.contains(open?.near) || madeAt.get(mine) === sizeOf(s.like))) continue;
      mine?.remove();
      try { make(s); } catch { /* this site changed: no button rather than a broken page */ }
    }
  };
  // These sites redraw all the time: at most one look every 250 ms, and none in a hidden tab
  let due = 0;
  later = () => { if (!due && !document.hidden) due = setTimeout(() => { due = 0; scan(); }, 250); };
  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', later);
  addEventListener('resize', later);
  if (site.press) addEventListener('click', (e) => site.press(e), true);
  addEventListener('yt-navigate-start', shut);
  scan();
}
if (pageOf) {
  // One button for the page, laid over the video under the pointer
  let host;
  let button;
  let video = null;
  let gone = 0;
  const build = () => {
    host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    const css = new CSSStyleSheet();
    css.replaceSync(`:host{all:initial;position:fixed;z-index:2147483000}button{display:grid;place-items:center;width:36px;height:36px;margin:0;padding:0;border:0;border-radius:10px;background:rgba(12,14,19,.82);color:#f4f2eb;cursor:pointer;opacity:0;transition:opacity 150ms,color 150ms,transform 150ms cubic-bezier(.23,1,.32,1)}button.on{opacity:1}button:hover,button[aria-expanded]{color:#c6f45c}button:active{transform:scale(.97)}button:focus-visible{outline:2px solid #c6f45c;outline-offset:2px}`);
    root.adoptedStyleSheets = [css];
    button = document.createElement('button');
    button.title = kvText('button');
    button.setAttribute('aria-label', kvText('button'));
    button.append(mark(24));
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      const v = video;
      if (e.isTrusted && v) show({ url: pageOf(v), title: document.title, video: v.localName === 'video' ? v : v.querySelector('video') }, button);
    });
    root.append(button);
    document.documentElement.append(host);
  };
  let last = 0;
  const over = (e) => {
    if (e.timeStamp - last < 100 || (host && e.composedPath().includes(host))) return;
    last = e.timeStamp;
    // Players cover their video with buttons: look for it under the pointer, open shadows included
    const under = (r) => { for (const n of r.elementsFromPoint(e.clientX, e.clientY)) { if (n.localName === 'video' || n.id === 'movie_player' || (n.localName === 'iframe' && n.src.startsWith('https://geo.dailymotion.com/player'))) return n; const v = n.shadowRoot && n.shadowRoot !== r && under(n.shadowRoot); if (v) return v; } return null; };
    const v = under(document);
    const r = v?.getBoundingClientRect();
    if (v && r.width >= 240 && r.height >= 130 && pageOf(v)) {
      if (!host) build();
      video = v;
      host.style.left = `${Math.min(r.right, innerWidth) - 48}px`;
      host.style.top = `${Math.max(r.top, 0) + 12}px`;
      host.style.visibility = 'visible';
      button.classList.add('on');
      clearTimeout(gone);
      // A frame keeps the pointer's moves to itself: the button stays until it leaves
      if (v.localName !== 'iframe') gone = setTimeout(hide, 2500);
    } else if (host) hide();
  };
  for (const t of ['pointermove', 'pointerover']) addEventListener(t, over, { capture: true, passive: true });
  const hide = () => { if (!open) { button.classList.remove('on'); clearTimeout(gone); gone = setTimeout(() => { host.style.visibility = 'hidden'; }, 160); } else gone = setTimeout(hide, 1000); };
}
