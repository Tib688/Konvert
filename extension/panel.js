// Konvert's panel: video or sound, quality, and the part to keep. The same one opens from the button on
// YouTube, TikTok… and from the toolbar. It lives in its own shadow, so a site's styles cannot reach it.
const KV_MARK = '<path d="M126.1 181A150 150 0 0 1 385.9 181M385.9 331A150 150 0 0 1 126.1 331" fill="none" stroke="currentColor" stroke-width="40"/><path d="M411.9 226 417.1 163 354.7 199zM100.1 286 94.9 349 157.3 313zM226 192v128l104-64z" fill="currentColor"/>';
const kvText = (k, ...a) => chrome.i18n.getMessage(k, a);

const KV_CSS = `
:host { all: initial; position: fixed; inset: auto; margin: 0; padding: 0; border: 0; background: none; overflow: visible; color-scheme: dark; }
:host([data-flat]) { position: static; display: block; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.p { --bg: #13161d; --raised: #1b1f28; --hover: #252a35; --line: rgba(214,224,255,.07); --line2: rgba(214,224,255,.13); --text: #f4f2eb; --text2: #a7abb7; --accent: #c6f45c; --ink: #0c0e13; --ease: cubic-bezier(.23,1,.32,1);
  width: 336px; padding: 16px; border: 1px solid var(--line2); border-radius: 16px; background: var(--bg); color: var(--text); box-shadow: 0 16px 40px rgba(0,0,0,.45);
  font: 400 14px/20px "Konvert Onest", system-ui, sans-serif; font-variant-numeric: tabular-nums; text-align: left; -webkit-font-smoothing: antialiased; user-select: none;
  transition: opacity 160ms var(--ease), transform 160ms var(--ease); }
.p.off { opacity: 0; transform: scale(.96); }
:host([data-flat]) .p { width: 100%; border: 0; border-radius: 0; box-shadow: none; }
button, input { margin: 0; border: 0; background: none; color: inherit; font: inherit; }
button { cursor: pointer; }
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
header { display: grid; grid-template-columns: 24px 1fr; gap: 12px; align-items: center; }
.mark { width: 24px; height: 24px; color: var(--accent); }
h2 { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 16px/24px "Konvert Bricolage", "Konvert Onest", system-ui, sans-serif; }
.seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; margin-top: 16px; padding: 4px; border-radius: 12px; background: var(--ink); }
.seg button { height: 32px; border-radius: 8px; color: var(--text2); font-weight: 500; transition: background-color 150ms, color 150ms; }
.seg button[aria-checked=true] { background: var(--raised); color: var(--text); box-shadow: inset 0 0 0 1px var(--line2); }
.chips { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 8px; margin-top: 8px; }
.chips button { height: 32px; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--line2); color: var(--text2); font-size: 13px; transition: background-color 150ms, color 150ms, box-shadow 150ms; }
.chips button[aria-checked=true] { box-shadow: inset 0 0 0 1px var(--accent); color: var(--accent); }
.part { margin-top: 20px; }
.track { position: relative; height: 32px; margin: 0 12px; border-radius: 4px; background: var(--ink); touch-action: none; cursor: pointer; }
.keep { position: absolute; top: 0; bottom: 0; background: rgba(198,244,92,.16); box-shadow: inset 0 2px 0 var(--accent), inset 0 -2px 0 var(--accent); }
.now { position: absolute; top: 4px; bottom: 4px; width: 2px; margin-left: -1px; border-radius: 1px; background: var(--text); pointer-events: none; }
.h { position: absolute; top: 0; bottom: 0; width: 12px; padding: 0; background: var(--accent); cursor: ew-resize; touch-action: none; }
.h::before { content: ""; position: absolute; inset: -6px -8px; }
.h::after { content: ""; position: absolute; left: 5px; top: 10px; bottom: 10px; width: 2px; border-radius: 1px; background: var(--ink); }
.a { margin-left: -12px; border-radius: 6px 0 0 6px; }
.b { border-radius: 0 6px 6px 0; }
.track[hidden] + .times { margin-top: 0; }
.times { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; }
.time { display: flex; align-items: center; height: 36px; padding: 0 4px 0 12px; border-radius: 10px; background: var(--raised); }
.time:focus-within { box-shadow: inset 0 0 0 1px var(--accent); }
.time span { color: var(--text2); font-size: 13px; }
.time input { flex: 1; width: 0; min-width: 0; padding: 0 8px; text-align: right; font-weight: 500; user-select: text; }
.time input:focus-visible { outline: none; }
.time input::placeholder { color: #7e8393; font-weight: 400; }
.time button { height: 28px; padding: 0 8px; border-radius: 6px; color: var(--text2); font-size: 13px; transition: background-color 150ms, color 150ms; }
.go { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; height: 44px; margin-top: 16px; border-radius: 12px; background: var(--accent); color: var(--ink); font-weight: 600; transition: background-color 150ms, transform 150ms var(--ease); }
.go:active { transform: scale(.98); }
.go .mark { width: 20px; height: 20px; color: inherit; }
.go.sent .mark { transform: rotate(360deg); transition: transform 600ms cubic-bezier(.77,0,.175,1); }
.foot:empty { display: none; }
.foot { margin: 12px 0 0; color: var(--text2); font-size: 12px; line-height: 16px; }
.foot a { color: var(--text); text-underline-offset: 2px; }
@media (hover: hover) { .seg button:hover, .chips button:hover, .time button:hover { color: var(--text); } .chips button:hover, .time button:hover { background: var(--hover); } .chips button[aria-checked=true]:hover { color: var(--accent); } .go:hover { background: #d3f87a; } }
@media (prefers-reduced-motion: reduce) { .p, .go, .go.sent .mark { transition: opacity 120ms; } .p.off { transform: none; } }
`;

let kvFonts;
const kvLoadFonts = () => (kvFonts ||= Promise.all([['Konvert Onest', 'onest', '100 900'], ['Konvert Bricolage', 'bricolage', '200 800']].map(async ([name, file, weight]) => {
  const f = new FontFace(name, await (await fetch(chrome.runtime.getURL(`fonts/${file}.woff2`))).arrayBuffer(), { weight });
  document.fonts.add(await f.load());
})).catch(() => {})); // the system font does the job

const kvClock = (s) => {
  const t = Math.max(0, Math.round(s));
  const two = (n) => String(n).padStart(2, '0');
  return t >= 3600 ? `${Math.floor(t / 3600)}:${two(Math.floor(t / 60) % 60)}:${two(t % 60)}` : `${Math.floor(t / 60)}:${two(t % 60)}`;
};
// "1:03", "1:02:03" or "63"; null when it is not a time
const kvSeconds = (x) => (/^\s*(\d{1,2}:)?(\d{1,3}:)?\d{1,5}\s*$/.test(x) ? x.trim().split(':').reduce((a, n) => a * 60 + Number(n), 0) : null);

const KV_CHOICES = { video: [['best', 'best'], ['1080', '1080p'], ['720', '720p'], ['480', '480p']], audio: [['mp3', 'MP3'], ['m4a', 'M4A'], ['flac', 'FLAC'], ['wav', 'WAV']] };

/**
 * info: { url, title, video, busy } — video: the page's player, for the part to keep; busy(): an advert is playing.
 * flat: drawn in place (toolbar) instead of floating next to a button.
 */
async function kvPanel(info, { flat, send, onClose } = {}) {
  const saved = await chrome.storage.local.get({ kind: 'video', res: 'best', format: 'mp3' }).catch(() => ({ kind: 'video', res: 'best', format: 'mp3' }));
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(KV_CSS);
  root.adoptedStyleSheets = [sheet];
  const mark = `<svg class="mark" viewBox="70 70 372 372" aria-hidden="true">${KV_MARK}</svg>`;
  root.innerHTML = `<div class="p" role="dialog">
    <header>${mark}<h2></h2></header>
    <div class="seg" role="radiogroup"><button role="radio" data-kind="video"></button><button role="radio" data-kind="audio"></button></div>
    <div class="chips" role="radiogroup"></div>
    <div class="part" hidden>
      <div class="track"><div class="keep"></div><div class="now"></div><button class="h a" role="slider"></button><button class="h b" role="slider"></button></div>
      <div class="times"><label class="time"><span></span><input inputmode="numeric" spellcheck="false" autocomplete="off"><button></button></label><label class="time"><span></span><input inputmode="numeric" spellcheck="false" autocomplete="off"><button></button></label></div>
    </div>
    <button class="go">${mark}<span></span></button>
    <p class="foot" role="status"></p>
  </div>`;
  const $ = (q) => root.querySelector(q);
  const panel = $('.p');
  const [inA, inB] = root.querySelectorAll('.time input');
  const [hA, hB] = root.querySelectorAll('.h');
  panel.setAttribute('aria-label', kvText('button'));
  $('h2').textContent = info.title || kvText('button');
  $('h2').title = info.title || '';
  root.querySelectorAll('[data-kind]').forEach((b) => { b.textContent = kvText(b.dataset.kind); });
  root.querySelectorAll('.time span').forEach((e, i) => { e.textContent = kvText(i ? 'end' : 'start'); });
  root.querySelectorAll('.time button').forEach((e) => { e.textContent = kvText('here'); e.title = kvText('hereHint'); });
  hA.setAttribute('aria-label', kvText('start'));
  hB.setAttribute('aria-label', kvText('end'));

  /* ---------- What to download ---------- */
  const draw = () => {
    root.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === saved.kind)));
    const field = saved.kind === 'video' ? 'res' : 'format';
    $('.chips').replaceChildren(...KV_CHOICES[saved.kind].map(([v, name]) => {
      const b = document.createElement('button');
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(saved[field] === v));
      b.textContent = v === 'best' ? kvText('best') : name;
      b.addEventListener('click', () => { saved[field] = v; keep(); draw(); });
      return b;
    }));
    label();
  };
  const keep = () => chrome.storage.local.set({ kind: saved.kind, res: saved.res, format: saved.format }).catch(() => {});
  root.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { saved.kind = b.dataset.kind; keep(); draw(); }));

  /* ---------- The part to keep ---------- */
  const v = info.video;
  let total = 0; // 0: length unknown (live, advert, toolbar)
  let from = 0;
  let to = 0;
  let back = null; // where the video was before the handles moved it
  const free = !v; // no player to follow: the times are typed
  const cut = () => (free ? from > 0 || to > 0 : total > 0 && (from > 0 || to < total));
  const label = () => { $('.go span').textContent = cut() ? (to ? kvText('getPart', kvClock(to - from)) : kvText('getFrom', kvClock(from))) : kvText(saved.kind === 'video' ? 'getVideo' : 'getAudio'); };
  const paint = () => {
    const at = (s) => `${(s / total) * 100}%`;
    hA.style.left = at(from);
    hB.style.left = at(to);
    $('.keep').style.left = at(from);
    $('.keep').style.right = `${100 - (to / total) * 100}%`;
    for (const [h, s, lo, hi] of [[hA, from, 0, to - 1], [hB, to, from + 1, total]]) {
      Object.entries({ valuemin: lo, valuemax: hi, valuenow: s, valuetext: kvClock(s) }).forEach(([k, x]) => h.setAttribute(`aria-${k}`, x));
    }
    if (root.activeElement !== inA) inA.value = kvClock(from);
    if (root.activeElement !== inB) inB.value = kvClock(to);
    label();
  };
  const show = (s) => { if (!v) return; back ??= v.currentTime; v.currentTime = Math.min(s, Math.max(0, v.duration - 0.1)); };
  const setA = (s, look) => { from = Math.min(Math.max(0, Math.round(s)), to - 1); if (look) show(from); paint(); };
  const setB = (s, look) => { to = Math.max(Math.min(total, Math.round(s)), from + 1); if (look) show(to); paint(); };
  const measure = () => {
    if (free) return;
    const d = v?.isConnected && !info.busy?.() && Number.isFinite(v.duration) ? Math.floor(v.duration) : 0;
    if (d !== total) {
      total = d >= 2 ? d : 0;
      from = 0;
      to = total;
      $('.part').hidden = !total;
      if (total) paint(); else label();
      place?.();
    }
    if (total) $('.now').style.left = `${Math.min(100, (v.currentTime / v.duration) * 100)}%`;
  };
  const drag = (h, set) => {
    h.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      h.setPointerCapture(e.pointerId);
      const r = $('.track').getBoundingClientRect();
      const slip = e.clientX - (h === hA ? h.getBoundingClientRect().right : h.getBoundingClientRect().left);
      const move = (m) => set(((m.clientX - slip - r.left) / r.width) * total, true);
      h.addEventListener('pointermove', move);
      h.addEventListener('lostpointercapture', () => h.removeEventListener('pointermove', move), { once: true });
    });
    h.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
      if (!step) return;
      e.preventDefault();
      set((h === hA ? from : to) + step, true);
    });
  };
  drag(hA, setA);
  drag(hB, setB);
  // A click on the bar brings the nearest handle
  $('.track').addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest('.h')) return;
    const r = $('.track').getBoundingClientRect();
    const s = ((e.clientX - r.left) / r.width) * total;
    if (Math.abs(s - from) <= Math.abs(s - to)) setA(s, true); else setB(s, true);
  });
  [[inA, setA], [inB, setB]].forEach(([i, set]) => {
    i.addEventListener('focus', () => i.select());
    const done = () => {
      const s = kvSeconds(i.value);
      if (free) {
        if (i === inA) from = s || 0; else to = s || 0;
        if (to && to <= from) to = 0;
        inA.value = from ? kvClock(from) : '';
        inB.value = to ? kvClock(to) : '';
        return label();
      }
      if (s !== null) set(s);
      i.value = kvClock(i === inA ? from : to);
      return undefined;
    };
    i.addEventListener('change', done);
    i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { done(); i.blur(); } });
    i.nextElementSibling.addEventListener('click', (e) => { e.preventDefault(); set(v.currentTime); });
  });

  if (free) {
    $('.part').hidden = false;
    $('.track').hidden = true;
    root.querySelectorAll('.time button').forEach((e) => { e.hidden = true; });
    inA.placeholder = '0:00';
    inB.placeholder = kvText('whole');
  }

  /* ---------- Send, close ---------- */
  const go = $('.go');
  go.addEventListener('click', () => {
    if (go.classList.contains('sent')) return;
    send(konvertLink(info.url, saved.kind, { ...(saved.kind === 'video' ? { res: saved.res } : { format: saved.format }), ...(cut() && { from, ...((free ? to : to < total) && { to }) }) }));
    go.classList.add('sent');
    $('.go span').textContent = kvText('sent');
    $('.foot').textContent = `${kvText('sentHint')} `;
    const a = document.createElement('a');
    a.href = 'https://github.com/Tib688/Konvert/releases/latest';
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = kvText('get');
    $('.foot').append(a);
    place?.();
  });
  let place = null;
  const tick = setInterval(measure, 250);
  let shut = false;
  const close = () => {
    if (shut) return;
    shut = true;
    clearInterval(tick);
    if (back !== null && v?.isConnected) v.currentTime = back;
    panel.classList.add('off');
    setTimeout(() => host.remove(), 160);
    onClose?.();
  };
  // Typing a time must not trigger the site's own shortcuts (on YouTube, digits jump in the video)
  for (const t of ['keydown', 'keyup', 'keypress', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'wheel']) {
    host.addEventListener(t, (e) => { if (e.key === 'Escape' && t === 'keydown' && !flat) close(); e.stopPropagation(); }, { passive: true });
  }
  kvLoadFonts();
  draw();
  measure();
  if (flat) host.dataset.flat = '';
  else panel.classList.add('off');
  return { host, panel, close, focus: () => go.focus({ focusVisible: false }), onPlace: (f) => { place = f; } };
}
