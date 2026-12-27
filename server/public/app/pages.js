// Les pages qui glissent par-dessus l'app (réglages, garde-robe…), les menus du bas et les lignes de réglages.
window.pages = (() => {
  const t = window.tr;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const stack = [];
  const el = (tag, cls = '', text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const ic = (name) => `<svg class="ic"><use href="#i-${name}"/></svg>`;
  const button = (cls, text, fn) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (fn) b.addEventListener('click', async () => { if (b.disabled) return; b.disabled = true; try { await fn(b); } catch (e) { window.Konvert.toast(e.message); } b.disabled = false; });
    return b;
  };

  // Glisser depuis le bord gauche ferme, comme dans les apps de l'iPhone
  function edge(node, close) {
    let pull = null;
    node.addEventListener('touchstart', (e) => { const p = e.touches[0]; pull = navigator.standalone && e.touches.length === 1 && p.clientX < 28 ? { x: p.clientX, t: e.timeStamp, d: 0 } : null; }, { passive: true });
    node.addEventListener('touchmove', (e) => {
      if (!pull) return;
      e.preventDefault();
      pull.d = Math.max(0, e.touches[0].clientX - pull.x);
      node.style.transform = `translateX(${pull.d}px)`;
    }, { passive: false });
    for (const n of ['touchend', 'touchcancel']) node.addEventListener(n, (e) => {
      if (!pull) return;
      const { d, t: t0 } = pull;
      pull = null;
      if (n === 'touchend' && (d > innerWidth * 0.35 || (d > 40 && d / (e.timeStamp - t0) > 0.5))) return close(d);
      node.style.transform = '';
      if (d && !still.matches) node.animate([{ transform: `translateX(${d}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    });
  }

  function open(title, build, gone) {
    const node = el('div', 'page');
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-label', t(title));
    const head = el('header');
    const back = button('orb', '', () => page.close());
    back.setAttribute('aria-label', t('Retour'));
    back.innerHTML = ic('back');
    head.append(back, el('b', 'who title', t(title)));
    const body = el('div', 'body');
    node.append(head, body);
    const page = {
      node, body, open: true,
      draw() { const y = body.scrollTop; body.replaceChildren(); build(body, page); body.scrollTop = y; },
      async close(from = 0) {
        if (!page.open) return;
        page.open = false;
        stack.splice(stack.indexOf(page), 1);
        document.activeElement?.blur?.();
        node.style.transform = '';
        if (!still.matches) await node.animate([{ transform: `translateX(${from}px)` }, { transform: 'translateX(100%)' }], { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }).finished.catch(() => {});
        node.remove();
        gone?.();
      },
    };
    stack.push(page);
    document.querySelector('#chat').before(node);
    build(body, page);
    edge(node, page.close);
    node.animate(still.matches ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(100%)' }, { transform: 'none' }], { duration: still.matches ? 120 : 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    return page;
  }

  /* ---------- Menu du bas ---------- */
  function sheet(fill) {
    const back = el('div', 'veil');
    const box = el('div', 'sheet');
    box.setAttribute('role', 'dialog');
    back.append(box);
    let over = false;
    const close = () => {
      if (over) return;
      over = true;
      back.classList.add('off');
      setTimeout(() => back.remove(), still.matches ? 0 : 220);
    };
    back.addEventListener('click', (e) => { if (e.target === back) close(); });
    fill(box, close);
    document.body.append(back);
    return close;
  }
  // acts : [texte, action, dangereux]
  const menu = (title, acts) => sheet((box, close) => {
    if (title) box.append(el('p', 'small', title));
    for (const [label, fn, bad] of acts) box.append(button(`btn ghost${bad ? ' bad' : ''}`, t(label), async () => { close(); await fn(); }));
    box.append(button('x', t('Fermer'), close));
  });
  const input = (title, value, label = 'Enregistrer') => new Promise((res) => {
    sheet((box, close) => {
      const f = el('form');
      const i = el('input');
      i.value = value;
      i.setAttribute('aria-label', t(title));
      const ok = el('button', 'btn', t(label));
      f.append(el('b', '', t(title)), i, ok);
      f.addEventListener('submit', (e) => { e.preventDefault(); close(); res(i.value.trim()); });
      box.append(f, button('btn ghost', t('Annuler'), () => { close(); res(null); }));
      setTimeout(() => i.focus(), 60);
    });
  });

  /* ---------- Lignes ---------- */
  const words = (title, sub) => { const s = el('span'); s.append(el('b', '', t(title)), el('span', '', sub ? t(sub) : '')); if (!sub) s.lastChild.hidden = true; return s; };
  const ui = {
    head: (text) => el('h2', '', t(text)),
    note: (text) => el('p', 'small', t(text)),
    group: (...rows) => { const g = el('div', 'group'); g.append(...rows.filter(Boolean)); return g; },
    // Une ligne qui ouvre quelque chose
    line(title, sub, fn, { icon, value, badge } = {}) {
      const b = button('set go', undefined, fn);
      if (icon) b.insertAdjacentHTML('beforeend', ic(icon));
      b.append(words(title, sub));
      if (value) b.append(el('em', '', value));
      if (badge) b.append(el('u', '', badge));
      b.insertAdjacentHTML('beforeend', '<svg class="ic end"><use href="#i-next"/></svg>');
      return b;
    },
    flip(title, sub, on, fn) {
      const b = button('set', undefined, async () => {
        const next = b.getAttribute('aria-checked') !== 'true';
        b.setAttribute('aria-checked', next);
        try { await fn(next); } catch (e) { b.setAttribute('aria-checked', !next); throw e; }
      });
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-checked', !!on);
      b.append(words(title, sub), el('i'));
      return b;
    },
    select(title, sub, options, value, fn) {
      const l = el('label', 'set');
      const s = el('select');
      s.append(...options.map(([v, text]) => new Option(t(text), v, false, String(v) === String(value))));
      const w = words(title, sub);
      s.addEventListener('change', async () => { try { await fn(s.value, w.lastChild); } catch (e) { window.Konvert.toast(e.message); } });
      l.append(w, s);
      return l;
    },
    type(title, sub, value, fn, more = {}) {
      const l = el('label', 'set tall');
      const i = Object.assign(el('input'), { value, ...more });
      i.addEventListener('input', () => fn(i.value));
      l.append(words(title, sub), i);
      return l;
    },
    button, el, ic,
  };
  return { open, menu, input, sheet, edge, ui, still, get top() { return stack.at(-1); }, closeAll: () => Promise.all([...stack].map((p) => p.close())) };
})();
