// L'îlot : il sort de la Dynamic Island de l'iPhone pour montrer un transfert en cours, tant que Konvert est à l'écran.
// Petit, il entoure la Dynamic Island ; grand, il s'ouvre dessous. Sur un iPhone sans Dynamic Island, il se pose sous l'heure.
window.island = (() => {
  // Dans l'app iPhone, c'est la vraie Dynamic Island d'Apple qui montre le transfert (dossier ios)
  const app = window.webkit?.messageHandlers?.island;
  if (app) {
    let sent = '';
    return { set(s) {
      const what = s ? { key: s.key, title: s.title, text: s.text, ...(s.p === undefined ? {} : { p: s.p }), done: !!s.done } : null;
      const now = JSON.stringify(what);
      if (now !== sent) { sent = now; app.postMessage(what); }
    } };
  }
  const el = document.createElement('button');
  el.type = 'button';
  el.id = 'island';
  el.hidden = true;
  el.innerHTML = '<span class="tiny"><i class="spin"><svg class="ic"><use href="#i-loop"/></svg></i><b></b></span><span class="full"><i class="spin"><svg class="ic"><use href="#i-loop"/></svg></i><span><b></b><small></small></span><em></em><u></u></span>';
  document.body.append(el);
  // Hauteur de la barre de l'heure : 59 points et plus, c'est un iPhone avec Dynamic Island
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;height:env(safe-area-inset-top);visibility:hidden';
  document.body.append(probe);
  const place = () => { const h = probe.offsetHeight; el.classList.toggle('real', h >= 58); el.style.setProperty('--at', `${h >= 58 ? h - 51 : h + 6}px`); };

  const $ = (s) => el.querySelector(s);
  let now = null;
  let shut = 0;
  let gone = 0;
  let tap = null;
  function grow(ms) {
    clearTimeout(shut);
    el.classList.add('wide');
    shut = setTimeout(shrink, ms);
  }
  function shrink() {
    clearTimeout(shut);
    el.classList.remove('wide');
  }
  // s : { key, title, text, p (0 à 1, ou absent), done, go } ; rien : l'îlot rentre
  function set(s) {
    if (!s) {
      if (!now) return;
      now = null;
      shrink();
      el.classList.remove('on');
      clearTimeout(gone);
      gone = setTimeout(() => { el.hidden = true; }, 420);
      return;
    }
    clearTimeout(gone);
    const fresh = !now || now.key !== s.key || !!now.done !== !!s.done;
    if (el.hidden) { place(); el.hidden = false; el.offsetWidth; }
    now = s;
    tap = s.go;
    const pc = s.done || s.p === undefined ? '' : `${Math.floor(s.p * 100)}`;
    $('.tiny b').textContent = pc && `${pc} %`;
    $('.full b').textContent = s.title;
    $('small').textContent = s.text;
    $('em').textContent = pc && `${pc} %`;
    el.style.setProperty('--p', s.done ? 1 : s.p || 0);
    el.classList.toggle('done', !!s.done);
    for (const u of el.querySelectorAll('use')) if (u.getAttribute('href') !== (s.done ? '#i-ok' : '#i-loop')) u.setAttribute('href', s.done ? '#i-ok' : '#i-loop');
    el.setAttribute('aria-label', `${s.title}, ${s.text}`);
    el.classList.add('on');
    if (fresh) grow(s.done ? 5000 : 3200);
  }
  el.addEventListener('click', () => { if (el.classList.contains('wide')) { shrink(); tap?.(); } else grow(4000); });
  addEventListener('resize', place);
  return { set };
})();
