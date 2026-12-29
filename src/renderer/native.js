// Konvert on a computer behaves like a program, not like a web page: its own title bar on Windows,
// its own right-click menus, none of the browser's shortcuts, and pictures that cannot be dragged away by accident.
(() => {
  const k = window.konvert;
  if (!k || k.platform === 'android') return;
  const body = document.body;
  body.classList.add('os');
  const svg = (d, cls) => `<svg class="${cls}" viewBox="0 0 10 10" aria-hidden="true"><path d="${d}"/></svg>`;

  /* ---------- Title bar (Windows) ---------- */
  if (k.platform === 'win32') {
    const bar = document.createElement('header');
    bar.className = 'winbar';
    bar.setAttribute('data-tauri-drag-region', '');
    bar.innerHTML = `<svg class="winbar-mark" viewBox="70 70 372 372" aria-hidden="true"><path d="M126.1 181 A150 150 0 0 1 385.9 181M385.9 331 A150 150 0 0 1 126.1 331" fill="none" stroke="currentColor" stroke-width="40"/><path d="M411.9 226 417.1 163 354.7 199zM100.1 286 94.9 349 157.3 313zM226 192v128l104-64z" fill="currentColor"/></svg><b translate="no">Konvert</b><span class="winbar-acts"></span>`;
    const acts = bar.querySelector('.winbar-acts');
    const FULL = svg('M.5.5h9v9h-9z', 'win-ic');
    const BACK = svg('M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2', 'win-ic');
    const add = (label, html, go, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.className = cls;
      b.setAttribute('aria-label', label);
      b.innerHTML = html;
      b.addEventListener('click', go);
      acts.append(b);
      return b;
    };
    add('Réduire', svg('M0 5h10', 'win-ic'), () => k.minimize());
    const max = add('Agrandir', FULL, async () => paint(await k.maximize()));
    add('Fermer', svg('M.5.5l9 9M9.5.5l-9 9', 'win-ic'), () => k.closeWindow(), 'close');
    let was = null;
    const paint = (on) => {
      if (was === on) return;
      was = on;
      max.innerHTML = on ? BACK : FULL;
      max.setAttribute('aria-label', on ? 'Restaurer' : 'Agrandir');
    };
    let due = 0;
    const look = () => { clearTimeout(due); due = setTimeout(async () => paint(await k.maximized() === true), 120); };
    addEventListener('resize', look);
    addEventListener('blur', () => bar.classList.add('away'));
    addEventListener('focus', () => bar.classList.remove('away'));
    body.prepend(bar);
    look();
  }

  /* ---------- Right click ---------- */
  let menu = null;
  let from = null;
  const shut = (back) => { if (!menu) return; menu.remove(); menu = null; if (back) from?.focus?.({ preventScroll: true }); };
  // items : [text, action, { off, bad, key }] or null for a line
  function open(x, y, items) {
    shut();
    from = document.activeElement;
    menu = document.createElement('div');
    menu.className = 'os-menu';
    menu.setAttribute('role', 'menu');
    menu.append(...items.map((it) => {
      if (!it) return document.createElement('hr');
      const [text, go, o = {}] = it;
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.disabled = !!o.off;
      if (o.bad) b.className = 'bad';
      b.innerHTML = '<span></span>';
      b.firstChild.textContent = text;
      if (o.key) b.insertAdjacentHTML('beforeend', `<small translate="no">${o.key}</small>`);
      b.addEventListener('pointerdown', (e) => e.preventDefault()); // the field keeps its selection
      b.addEventListener('click', () => { shut(true); go(); });
      return b;
    }));
    body.append(menu);
    const [w, h] = [menu.offsetWidth, menu.offsetHeight];
    menu.style.left = `${Math.max(4, x + w > innerWidth - 4 ? x - w : x)}px`;
    menu.style.top = `${Math.max(4, y + h > innerHeight - 4 ? y - h : y)}px`;
  }
  const mod = (c) => (k.platform === 'darwin' ? `⌘${c}` : `Ctrl+${c}`);
  const field = (t) => t.closest?.('textarea, [contenteditable=true], input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=file], [type=color])');
  const lineOf = (b) => (b.title || b.getAttribute('aria-label') || b.textContent).trim();
  document.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented) return; // a finger on a message: its own bubble
    e.preventDefault();
    const f = field(e.target);
    if (f) {
      f.focus({ preventScroll: true });
      const text = f.isContentEditable ? String(getSelection()) : (f.value || '').slice(f.selectionStart ?? 0, f.selectionEnd ?? 0);
      const locked = f.readOnly || f.disabled;
      const secret = f.type === 'password';
      return open(e.clientX, e.clientY, [
        ['Couper', async () => { await k.copyText(text); document.execCommand('delete'); }, { off: !text || locked || secret, key: mod('X') }],
        ['Copier', () => k.copyText(text), { off: !text || secret, key: mod('C') }],
        ['Coller', async () => { const t = await k.readClipboard(); if (t) document.execCommand('insertText', false, t); }, { off: locked, key: mod('V') }],
        null,
        ['Tout sélectionner', () => (f.isContentEditable ? document.execCommand('selectAll') : f.select()), { off: !(f.value || f.textContent), key: mod('A') }],
      ]);
    }
    const said = String(getSelection()).trim();
    const items = said ? [['Copier', () => k.copyText(said), { key: mod('C') }]] : [];
    // What the buttons of a download, a message or a kept file do is also under the right click
    const thing = e.target.closest?.('.job, .chat-msg, .lib-item');
    const acts = thing ? [...thing.querySelectorAll('.job-actions button, .chat-acts button, .lib-tools button')].filter((b) => !b.disabled && lineOf(b)) : [];
    const words = !said && thing?.matches('.chat-msg') && thing.querySelector('.chat-body > p')?.textContent;
    if (words) items.push(['Copier le texte', () => k.copyText(words)]);
    if (items.length && acts.length) items.push(null);
    items.push(...acts.map((b) => [lineOf(b), () => b.click(), { bad: /^(Supprimer|Annuler|Retirer|Delete|Cancel|Remove|Löschen|Abbrechen|Entfernen)/.test(lineOf(b)) }]));
    if (items.length) open(e.clientX, e.clientY, items); else shut();
  });
  addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) shut(); }, true);
  addEventListener('blur', () => shut());
  addEventListener('resize', () => shut());
  addEventListener('wheel', () => shut(), { passive: true });
  addEventListener('keydown', (e) => {
    if (menu) {
      const all = [...menu.querySelectorAll('button:not(:disabled)')];
      const at = all.indexOf(document.activeElement);
      const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? all.length - 1 : at - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); e.stopPropagation(); all[(to + all.length) % all.length]?.focus(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(true); return; }
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Tab') shut();
    }
    // Reload, print, save the page, look for a word, show the source: a browser's business
    const c = e.key.toLowerCase();
    const cmd = e.ctrlKey || e.metaKey;
    if (/^f(3|5|7)$/.test(c) || (cmd && !e.altKey && ['r', 'p', 's', 'u', 'g', 'j', '+', '-', '=', '0'].includes(c)) || (e.altKey && !field(e.target) && ['arrowleft', 'arrowright'].includes(c))) e.preventDefault();
  }, true);

  // Middle click opens tabs, and dragging a link or a picture tears it out of the page: neither exists here
  addEventListener('auxclick', (e) => { if (e.target.closest?.('a')) e.preventDefault(); }, true);
  addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }, true);
  addEventListener('dragstart', (e) => { if (!e.target.closest?.('[draggable=true]')) e.preventDefault(); });
})();
