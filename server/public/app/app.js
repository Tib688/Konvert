// Konvert sur téléphone, sans boutique d'apps : liens envoyés à son ordinateur, conversions sur place, amis et messages.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const t = window.tr;
  const { menu, ui, edge } = window.pages;
  document.documentElement.lang = window.LANG;
  // Les autres fichiers se branchent ici : on('start', …), on('converted', …)
  const hooks = {};
  const on = (name, fn) => (hooks[name] ||= []).push(fn);
  const fire = (name, x) => { for (const fn of hooks[name] || []) fn(x); };
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.textContent);
  for (const e of document.querySelectorAll('[data-ph]')) { e.placeholder = t(e.dataset.ph); e.setAttribute('aria-label', t(e.dataset.ph)); }
  for (const e of document.querySelectorAll('[data-al]')) e.setAttribute('aria-label', t(e.dataset.al));

  let toastTimer = 0;
  function toast(m) {
    $('#toast').textContent = t(m);
    $('#toast').classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 3500);
  }
  // Les éléments nouveaux arrivent en douceur, ceux déjà vus ne bougent plus
  const seen = new Set();
  const fresh = (key, el) => { if (!seen.has(key)) { seen.add(key); el.classList.add('in'); } return el; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const [KO, MO, GO] = window.LANG === 'fr' ? ['Ko', 'Mo', 'Go'] : ['KB', 'MB', 'GB'];
  const dec = (n) => n.toLocaleString(window.KV_LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const size = (n) => (n >= 1e9 ? `${dec(n / 1e9)} ${GO}` : n >= 1e6 ? `${dec(n / 1e6)} ${MO}` : `${n ? Math.max(1, Math.round(n / 1e3)) : 0} ${KO}`);

  /* ---------- Compte et base ---------- */
  const X = window.KONVERT_TEST || {}; // adresses des essais
  const KEY = 'AIzaSyAmxn3CwAJI51TSnSxEA2w5ZMeD8gaj4bI';
  const AUTH = X.auth || 'https://identitytoolkit.googleapis.com/v1';
  const TOKEN = X.token || 'https://securetoken.googleapis.com/v1';
  const STORE = X.store || 'https://firestore.googleapis.com/v1';
  const NAME = 'projects/konvert-63c0a/databases/(default)/documents';
  const BASE = `${STORE}/${NAME}`;
  let ses = null;
  try { ses = JSON.parse(localStorage.konvert || 'null'); } catch { /* rien de gardé */ }
  const keep = () => { localStorage.konvert = JSON.stringify(ses); };

  async function ask(url, body, method = body ? 'POST' : 'GET', bearer) {
    let r;
    try {
      r = await fetch(url, { method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...(bearer && { Authorization: `Bearer ${bearer}` }) }, body: body && JSON.stringify(body) });
    } catch { throw new Error('Pas de connexion Internet'); }
    const d = await r.json().catch(() => ({}));
    if (r.ok) return d;
    const code = d.error?.message || d.error || '';
    const e = new Error(/INVALID_LOGIN|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL/.test(code) ? 'Mail ou mot de passe incorrect' : /TOO_MANY/.test(code) ? 'Trop d’essais. Attends quelques minutes.' : /EMAIL_EXISTS/.test(code) ? 'Un compte existe déjà avec ce mail. Connecte-toi plutôt.' : /WEAK_PASSWORD/.test(code) ? 'Mot de passe trop court : au moins 8 caractères' : window.TEXTS[code] ? code : 'Le serveur ne répond pas. Réessaie dans un moment.');
    e.status = r.status;
    e.code = String(code);
    throw e;
  }
  let renewing = null;
  async function token() {
    if (Date.now() < ses.until) return ses.id;
    renewing ||= ask(`${TOKEN}/token?key=${KEY}`, { grant_type: 'refresh_token', refresh_token: ses.refresh }).then((r) => {
      Object.assign(ses, { id: r.id_token, refresh: r.refresh_token, until: Date.now() + (r.expires_in - 60) * 1000 });
      keep();
    }, (e) => {
      if (/TOKEN_EXPIRED|INVALID_REFRESH|USER_NOT_FOUND|USER_DISABLED/.test(e.code)) signOut();
      throw e;
    }).finally(() => { renewing = null; });
    await renewing;
    return ses.id;
  }
  const enc = (p) => p.replaceAll(':', '%3A');
  // Du texte partout, sauf les listes (membres d'un groupe) et les tableaux de noms
  const val = (v) => (Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : v && typeof v === 'object' ? { mapValue: { fields: str(v) } } : { stringValue: String(v) });
  const str = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)]));
  const read = (v) => (v.arrayValue ? (v.arrayValue.values || []).map(read) : v.mapValue ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, read(x)])) : v.stringValue ?? v.timestampValue ?? v.integerValue ?? '');
  const plain = (d) => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, read(v)])) });
  const get = async (p) => ask(`${BASE}/${enc(p)}`, null, 'GET', await token()).then(plain, (e) => { if (e.status === 404) return null; throw e; });
  const commit = async (writes) => ask(`${BASE}:commit`, { writes }, 'POST', await token());
  const put = (p, o, more) => ({ update: { name: `${NAME}/${p}`, fields: str(o) }, ...more });
  // Un morceau de fichier, en octets
  const b64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.split(',')[1] || ''); r.onerror = () => rej(new Error('Le fichier n’a pas pu être lu')); r.readAsDataURL(blob); });
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const del = (p) => ({ delete: `${NAME}/${p}` });
  const find = async (from, field, value, op = 'EQUAL') => {
    const rows = await ask(`${BASE}:runQuery`, { structuredQuery: { from: [{ collectionId: from }], where: { fieldFilter: { field: { fieldPath: field }, op, value: { stringValue: value } } }, limit: 200 } }, 'POST', await token());
    return rows.filter((r) => r.document).map((r) => plain(r.document));
  };
  const pair = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  const jwtOf = (r) => { // L'identifiant est dans le jeton
    const part = JSON.parse(atob(r.idToken.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
    return { uid: r.localId || part.user_id || part.sub, mail: r.email || part.email || '', id: r.idToken, refresh: r.refreshToken, until: Date.now() + (r.expiresIn - 60) * 1000 };
  };
  async function enter(r) {
    const s = (ses = jwtOf(r));
    try { ses.me = await get(`users/${ses.uid}`); } catch (e) { ses = null; throw e; }
    // Un compte sans pseudo : on le finit ici
    if (!ses.me?.pseudo) { ses = null; half = s; return gate('f-end'); }
    delete ses.me.birthdate; // pas besoin ici
    keep();
    navigator.storage?.persist?.();
    start();
  }
  async function signOut() {
    window.play?.leave();
    await Promise.race([window.pings.disable(token).catch(() => {}), wait(3000)]);
    ses = null;
    localStorage.removeItem('konvert');
    location.reload();
  }

  const busy = (form, fn) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = $('.btn', form);
    if (b.disabled) return;
    b.disabled = true;
    try { await fn(form); } catch (err) { toast(err.message); }
    b.disabled = false;
  });
  busy($('#f-code'), async () => {
    const { customToken } = await ask('/api/link', { code: $('#code').value });
    await enter(await ask(`${AUTH}/accounts:signInWithCustomToken?key=${KEY}`, { token: customToken, returnSecureToken: true }));
  });
  busy($('#f-in'), async (f) => enter(await ask(`${AUTH}/accounts:signInWithPassword?key=${KEY}`, { email: f.email.value.trim(), password: f.password.value, returnSecureToken: true })));
  let half = null; // connecté, mais sans profil
  const gate = (id) => { for (const f of document.querySelectorAll('#auth form')) f.hidden = f.id !== id; };
  for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => gate(b.dataset.go));
  const pseudoOf = (v) => {
    const p = v.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{3,24}$/.test(p)) throw new Error('Pseudo : 3 à 24 caractères, lettres, chiffres, points et tirets bas');
    return p;
  };
  function oldEnough(v) {
    const d = new Date(`${v}T00:00:00`);
    const now = new Date();
    const age = now.getFullYear() - d.getFullYear() - (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate()) ? 1 : 0);
    if (!/^\d{4}-\d\d-\d\d$/.test(v) || !(age >= 0 && age <= 120)) throw new Error('Date de naissance invalide');
    if (age < 13) throw new Error('Il faut avoir au moins 13 ans pour créer un compte');
    return v;
  }
  const pseudoFree = async (p) => { const r = await ask(`${BASE}/usernames/${p}`).then(plain, (e) => { if (e.status === 404) return null; throw e; }); if (r) throw new Error('Ce pseudo est déjà pris'); };
  // Pseudo réservé et profil écrits ensemble : l'un ne va pas sans l'autre
  async function firstProfile(s, pseudo, birthdate) {
    try {
      await ask(`${BASE}:commit`, { writes: [
        put(`usernames/${pseudo}`, { uid: s.uid }, { currentDocument: { exists: false } }),
        put(`users/${s.uid}`, { pseudo, name: pseudo, bio: '', avatar: '', birthdate }, { currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] }),
      ] }, 'POST', s.id);
    } catch (e) { throw e.status ? new Error('Ce pseudo vient d’être pris. Choisis-en un autre.') : e; }
  }
  const back = (s) => ({ idToken: s.id, refreshToken: s.refresh, localId: s.uid, email: s.mail, expiresIn: 3600 });
  busy($('#f-up'), async (f) => {
    const p = pseudoOf(f.pseudo.value);
    const birth = oldEnough(f.birth.value);
    if (f.password.value.length < 8) throw new Error('Mot de passe trop court : au moins 8 caractères');
    await pseudoFree(p);
    const s = jwtOf(await ask(`${AUTH}/accounts:signUp?key=${KEY}`, { email: f.email.value.trim(), password: f.password.value, returnSecureToken: true }));
    // Pseudo pris entre-temps : le compte est retiré, pour que le mail reste libre
    try { await firstProfile(s, p, birth); } catch (e) { await ask(`${AUTH}/accounts:delete?key=${KEY}`, { idToken: s.id }).catch(() => {}); throw e; }
    await enter(back(s));
  });
  busy($('#f-end'), async (f) => {
    const p = pseudoOf(f.pseudo.value);
    const birth = oldEnough(f.birth.value);
    await pseudoFree(p);
    await firstProfile(half, p, birth);
    await enter(back(half));
  });
  busy($('#f-lost'), async (f) => {
    await ask(`${AUTH}/accounts:sendOobCode?key=${KEY}`, { requestType: 'PASSWORD_RESET', email: f.email.value.trim() });
    toast('Regarde tes mails : un lien t’attend pour changer ton mot de passe');
    gate('f-in');
  });

  /* ---------- Pages ---------- */
  let view = 'dl';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const slide = (el, frames, ms) => el.animate(still.matches ? [{ opacity: 0 }, { opacity: 1 }] : frames, { duration: still.matches ? 120 : ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  const bar = window.glide($('nav'));
  function show(v) {
    const tabs = [...document.querySelectorAll('nav button')];
    const at = (n) => tabs.findIndex((b) => b.dataset.v === n);
    const way = Math.sign(at(v) - at(view));
    view = v;
    for (const s of document.querySelectorAll('section')) s.hidden = s.id !== `v-${v}`;
    for (const b of tabs) b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
    if (way) slide($(`#v-${v}`), [{ opacity: 0, transform: `translateX(${way * 28}px)` }, { opacity: 1, transform: 'none' }], 320);
    bar.sync();
    tick(true);
    fire('show', v);
  }
  for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => show(b.dataset.v));
  // Mon profil, s'il a changé sur un autre appareil. Sa date d'abord : la photo est lourde.
  const dateOf = (p) => token().then((k) => ask(`${BASE}/${enc(p)}?mask.fieldPaths=pseudo`, null, 'GET', k)).then((d) => d.updateTime, (e) => { if (e.status === 404) return ''; throw e; });
  let meAt = 0;
  let meWas = '';
  async function refreshMe() {
    if (!ses || Date.now() - meAt < 6e4) return;
    meAt = Date.now();
    const { uid, me } = ses;
    try {
      const at = await dateOf(`users/${uid}`);
      if (!at || at === meWas) return;
      const [p, card] = await Promise.all([get(`users/${uid}`), get(`cards/${uid}`)]);
      if (ses?.uid !== uid || ses.me !== me || !p?.pseudo) return; // je viens de le modifier ici
      delete p.birthdate;
      ses.me = p;
      keep();
      paintMe();
      const KEPT = ['pseudo', 'name', 'bio', 'avatar'];
      const next = Object.fromEntries(KEPT.map((f) => [f, p[f] || '']));
      if (KEPT.some((f) => next[f] !== (card?.[f] ?? null))) await commit([put(`cards/${uid}`, next)]); // ce que voient mes amis
      meWas = at;
    } catch { /* la prochaine fois */ }
  }
  // Les photos de mes amis : gardées une minute, puis relues en fond si elles ont changé
  const photos = new Map();
  function photo(uid) {
    if (uid === ses?.uid) return photoOf(ses.me.avatar);
    const p = photos.get(uid) || { src: undefined, at: 0, wait: null, date: null };
    photos.set(uid, p);
    if (Date.now() - p.at > 6e4 && !p.wait) p.wait = dateOf(`cards/${uid}`).then(async (date) => {
      if (date === p.date) return;
      p.src = date ? photoOf((await get(`cards/${uid}`))?.avatar) : '';
      p.date = date;
    }).catch(() => { p.src ??= ''; }).finally(() => { p.at = Date.now(); p.wait = null; });
    return p.src ?? p.wait.then(() => p.src);
  }
  const face = (el, name, photo) => { el.classList.remove('kv'); el.textContent = photo ? '' : (name || '?')[0].toUpperCase(); el.style.backgroundImage = photo ? `url("${photo}")` : ''; };
  const photoOf = (a) => (/^data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+$/.test(a || '') ? a : '');
  function row(title, sub, buttons = [], av) {
    const li = document.createElement('li');
    if (av) li.append(Object.assign(document.createElement('span'), { className: 'av' }));
    if (av) face(li.firstChild, title.replace('@', ''));
    const d = document.createElement('div');
    d.append(Object.assign(document.createElement('b'), { textContent: title }), Object.assign(document.createElement('span'), { textContent: sub }));
    li.append(d);
    for (const [label, cls, fn] of buttons) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label === '…' ? '' : t(label) });
      if (label === '…') { b.innerHTML = ui.ic('more'); b.setAttribute('aria-label', t('Plus d’actions')); }
      b.addEventListener('click', async () => { b.disabled = true; try { await fn(); } catch (e) { toast(e.message); } b.disabled = false; });
      li.append(b);
    }
    return li;
  }

  let timer = 0;
  let turn = 0;
  async function tick(now) {
    clearTimeout(timer);
    const mine = ++turn;
    if (!ses) return;
    if (now || !document.hidden || window.webkit?.messageHandlers?.island) {
      refreshMe();
      try {
        if (view === 'dl' || working()) await loadLinks();
        if (view === 'fr' && !who) await loadFriends();
        else if (!who) $('#dot').hidden = !(await find('chats', 'unreadFor', ses.uid)).length && !(await window.groups.load()).some((g) => g.unread);
      } catch { /* on réessaie au prochain tour */ }
    }
    if (mine !== turn) return;
    const active = working() || (view === 'dl' && links.some((l) => l.state === 'done'));
    timer = setTimeout(() => tick(), active ? 4000 : 15000);
  }
  const working = () => links.some((l) => l.state === 'taken' || (l.state === 'new' && Date.now() - l.at < 60000));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { navigator.clearAppBadge?.().catch(() => {}); tick(); } });

  /* ---------- L'îlot : ce qui est en train d'arriver ou de partir ---------- */
  const told = new Map(); // dernier état vu de chaque lien, pour dire « prêt » une seule fois
  let news = null;
  function pulse() {
    for (const l of links) {
      if (told.get(l.id) === 'taken' && l.state === 'done') {
        news = { key: l.id, title: l.name || t('Ton fichier'), text: t(atHome(l) ? 'Enregistré sur ton ordinateur' : 'Prêt : touche pour le recevoir'), done: true, go: () => { closeChat(); show('dl'); if (!atHome(l) && !moving.has(l.id) && !got.has(l.id)) receive(l); } };
        setTimeout(() => { news = null; pulse(); }, 6000);
      }
      told.set(l.id, l.state);
    }
    const [id, m] = [...moving].at(-1) || [];
    const d = [...moves.values()].find((x) => !x.over);
    const l = links.find((x) => x.state === 'taken');
    window.island.set(m ? { key: `in-${id}`, title: links.find((x) => x.id === id)?.name || t('Ton fichier'), text: t('Arrive sur ton iPhone'), p: m.p, go: () => { closeChat(); show('dl'); } }
      : d ? { key: d.id, title: d.name, text: d.p ? t('Garde Konvert ouvert') : d.text, p: d.p || undefined, go: () => { closeChat(); show('fr'); } }
        : news || (l && { key: l.id, title: nameOf(l), text: t(l.kind === 'convert' ? 'Ton ordinateur convertit' : 'Ton ordinateur télécharge'), p: l.percent ? l.percent / 100 : undefined, go: () => { closeChat(); show('dl'); } }));
  }

  /* ---------- Liens envoyés à l'ordinateur ---------- */
  let links = [];
  const got = new Map(); // fichiers arrivés, gardés tant que l'app est ouverte
  const moving = new Map();
  const nameOf = (l) => l.name || l.url.replace(/^https?:\/\/(www\.)?/, '');
  const optsOf = (l) => { try { return JSON.parse(l.opts || '{}'); } catch { return {}; } };
  async function loadLinks() {
    const all = await find('remote', 'uid', ses.uid);
    // Ce qui part vers l'ordinateur n'est pas encore dans la base
    await recall();
    links = [...all.filter((l) => l.kind !== 'set'), ...links.filter((l) => l.here && !all.some((x) => x.id === l.id))].sort((a, b) => b.at - a.at);
    paintLinks();
    // Demandé pour ce téléphone : le fichier vient tout seul, un à la fois
    const next = links.find((l) => l.state === 'done' && optsOf(l).to === 'phone' && +l.size > 0 && +l.size < 1e9 && !got.has(l.id) && !moving.has(l.id) && !tried.has(l.id));
    if (next && !moving.size) receive(next);
  }
  // Ce qui est déjà arrivé une fois est dans la bibliothèque : on le retrouve en rouvrant l'app
  const kept = new Set();
  const tried = new Set(); // une seule arrivée automatique par fichier
  try { for (const id of JSON.parse(localStorage.konvertGot || '[]')) tried.add(id); } catch { /* liste illisible */ }
  let recalled = false;
  async function recall() {
    if (recalled) return;
    recalled = true;
    for (const f of await window.shelf.all().catch(() => [])) if (f.link && !got.has(f.link)) { got.set(f.link, new File([f.blob], f.name, { type: f.type })); kept.add(f.link); }
  }
  async function dropLink(l) {
    links = links.filter((x) => x !== l);
    got.delete(l.id);
    sources.delete(l.id);
    paintLinks();
    await commit([del(`remote/${l.id}`)]);
  }
  const atHome = (l) => l.state === 'done' && l.size !== '0' && optsOf(l).to === 'pc'; // demandé pour l'ordinateur
  function linkMenu(l, file) {
    const acts = [];
    if (file) acts.push(['Voir', () => window.shelf.view(file)], ...(kept.has(l.id) ? [] : [['Garder dans ma bibliothèque', async () => { await window.shelf.keep(file, l.id); kept.add(l.id); toast('Gardé dans ta bibliothèque'); }]]));
    else if (atHome(l) && !moving.has(l.id)) acts.push(['Mettre aussi sur ce téléphone', () => receive(l)]);
    if (l.url) acts.push(['Copier le lien', async () => { await navigator.clipboard.writeText(l.url); toast('Lien copié'); }]);
    if (l.state === 'error' && l.url) acts.push(['Signaler que ça ne marche pas', () => report(l)]);
    acts.push(['Supprimer', () => dropLink(l), true]);
    menu(nameOf(l), acts);
  }
  // « Ça ne marche pas » : le lien part à l'équipe de Konvert
  async function report(l) {
    await commit([put(`reports/${newId()}`, { url: l.url.slice(0, 2000), error: String(l.error || '').slice(0, 500), version: window.VERSION, os: 'iPhone', uid: ses.uid, pseudo: ses.me.pseudo }, { currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] })]);
    toast('Merci ! Le lien est signalé');
  }
  async function again(l) {
    const src = sources.get(l.id);
    if (l.kind === 'convert' && !src) throw new Error('Choisis à nouveau le fichier dans Convertir');
    await dropLink(l);
    if (src) convertThere(src, l.format, optsOf(l));
    else await sendLink(l.url, l.format, optsOf(l));
  }
  function linkRow(l) {
    const m = moving.get(l.id);
    const file = got.get(l.id);
    const conv = l.kind === 'convert';
    const late = l.state === 'new' && Date.now() - l.at > 60000;
    const stays = l.state === 'done' && l.size === '0'; // une playlist reste sur l'ordinateur
    const sub = m ? m.text : file ? `${t(kept.has(l.id) ? 'Sur ce téléphone' : 'Bien reçu')} · ${size(file.size)}`
      : l.state === 'error' ? t(l.error) : late ? t('Ton ordinateur ne répond pas. Vérifie que Konvert est ouvert.')
        : l.state === 'new' ? t('En attente de ton ordinateur') : l.state === 'taken' ? `${t(conv ? 'Ton ordinateur convertit' : 'Ton ordinateur télécharge')}${l.percent ? ` · ${l.percent} %` : '…'}`
          : stays ? t('Playlist enregistrée sur ton ordinateur') : atHome(l) ? `${t('Enregistré sur ton ordinateur')} · ${size(+l.size)}` : `${t('Prêt')} · ${size(+l.size)}`;
    const acts = [];
    if (file) acts.push(['Enregistrer', 'btn sm', () => save(file)]);
    else if (!m && !stays && !atHome(l) && ['done', 'want', 'go'].includes(l.state)) acts.push(['Recevoir', 'btn sm', () => receive(l)]);
    else if (!m && l.state === 'error') acts.push(['Réessayer', 'btn sm ghost', () => again(l)]);
    if (!m && ['new', 'taken'].includes(l.state)) acts.push(['Annuler', 'x', () => dropLink(l)]);
    else if (!m) acts.push(['…', 'x more', () => linkMenu(l, file)]);
    const li = row(nameOf(l), sub, acts);
    const s = $('span', li);
    if (l.state === 'error' || late) s.classList.add('wrap');
    s.classList.toggle('bad', l.state === 'error');
    const bar = document.createElement('i');
    bar.style.setProperty('--p', m ? m.p : l.state === 'taken' ? (l.percent || 0) / 100 : 0);
    li.append(bar);
    return fresh(l.id, li);
  }
  function paintLinks() {
    pulse();
    const down = links.filter((l) => l.kind !== 'convert');
    $('#links').replaceChildren(...down.map(linkRow));
    $('#cv-links').replaceChildren(...links.filter((l) => l.kind === 'convert').map(linkRow));
  }
  const newId = () => crypto.randomUUID().replaceAll('-', '');
  const sendLink = (url, format, opts = {}) => commit([put(`remote/${newId()}`, { uid: ses.uid, url, format, state: 'new', at: Date.now(), kind: 'link', opts: JSON.stringify(opts) }, { currentDocument: { exists: false } })]);
  busy($('#f-link'), async () => {
    const urls = [...new Set($('#url').value.match(/https?:\/\/\S+/g) || [])].filter((u) => u.length <= 2000).slice(0, 10);
    if (!urls.length) throw new Error('Ce n’est pas un lien');
    const { format, opts } = window.choice.dl(urls.length);
    for (const url of urls) await sendLink(url, format, { ...opts, to: dest() });
    window.choice.reset('dl');
    $('#url').value = '';
    filled();
    $('#url').blur();
    tick();
  });

  /* ---------- Convertir avec l'ordinateur : le fichier part en direct, puis revient converti ---------- */
  const sources = new Map(); // fichier de départ, pour réessayer
  async function convertThere(file, format, opts) {
    const id = newId();
    const m = { text: t('Connexion à ton ordinateur…'), p: 0 };
    const l = { id, uid: ses.uid, url: '', kind: 'convert', format, state: 'new', at: Date.now(), name: file.name, opts: JSON.stringify({ ...opts, to: 'phone' }), here: true };
    sources.set(id, file);
    moving.set(id, m);
    links.unshift(l);
    paintLinks();
    const pc = new RTCPeerConnection(ICE);
    const lock = await awake();
    try {
      const dc = pc.createDataChannel('konvert', { ordered: true });
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      await commit([put(`remote/${id}`, { uid: ses.uid, url: '', format, state: 'new', at: l.at, kind: 'convert', opts: l.opts, name: file.name.slice(0, 300), size: file.size, offer: pc.localDescription.sdp }, { currentDocument: { exists: false } })]);
      for (let i = 0; ; i++) {
        if (i > 25) throw new Error('Ton ordinateur ne répond pas. Vérifie que Konvert est ouvert.');
        await wait(2000);
        const d = await get(`remote/${id}`);
        if (!d) throw new Error('Annulé');
        // Avant la 2.3.1, l'ordinateur ne sait pas convertir pour le téléphone et refuse le « lien »
        if (d.state === 'error') throw new Error(['Lien refusé', 'Link refused', 'Link abgelehnt'].includes(d.error) ? 'Mets Konvert à jour sur ton ordinateur pour convertir depuis ton iPhone' : d.error);
        if (d.answer) { await pc.setRemoteDescription({ type: 'answer', sdp: d.answer }); break; }
      }
      await opened(dc, 'Connexion directe impossible. Mets les deux sur le même Wi-Fi.');
      await pour(dc, file, (p) => { m.p = p; m.text = `${Math.floor(p * 100)} % · ${t('Garde Konvert ouvert')}`; paintLinks(); });
      l.state = 'taken';
    } catch (e) {
      toast(e.message);
      // Rien n'est parti : la ligne disparaît, sauf si l'ordinateur a dit pourquoi
      const d = await get(`remote/${id}`).catch(() => null);
      if (d?.state !== 'error') { links = links.filter((x) => x.id !== id); if (d) commit([del(`remote/${id}`)]).catch(() => {}); }
    }
    pc.close();
    lock?.release?.();
    l.here = false;
    moving.delete(id);
    paintLinks();
    tick(true);
  }

  function choose(box) {
    const g = window.glide(box);
    box.addEventListener('click', (e) => {
      const on = e.target.closest('button');
      if (on) for (const b of box.querySelectorAll('button')) b.setAttribute('aria-checked', b === on);
      g.sync();
    });
    return g;
  }
  const quick = choose($('#fmt'));
  // Sur ce téléphone ou seulement sur l'ordinateur : gardé d'une fois sur l'autre
  // « Coller » laisse la place au lien
  const filled = () => { $('#paste').hidden = !!$('#url').value; };
  $('#url').addEventListener('input', filled);
  const dest = () => $('#dest [aria-checked="true"]').dataset.to;
  if (localStorage.konvertDest === 'pc') for (const b of $('#dest').children) b.setAttribute('aria-checked', b.dataset.to === 'pc');
  const where = choose($('#dest'));
  const sayDest = () => { $('#links-none').textContent = t(dest() === 'pc' ? 'Ton ordinateur télécharge le lien et garde le fichier. Konvert doit être ouvert dessus.' : 'Le fichier arrive tout seul sur ce téléphone. C’est ton ordinateur qui va le chercher : Konvert doit être ouvert dessus.'); };
  $('#dest').addEventListener('click', () => { localStorage.konvertDest = dest(); sayDest(); });
  sayDest();
  $('#fmt').addEventListener('click', () => window.choice.kind($('#fmt [aria-checked="true"]').dataset.f));
  const kinds = choose($('#cv-to'));
  $('#paste').addEventListener('click', async () => {
    try { $('#url').value = await navigator.clipboard.readText(); filled(); } catch { $('#url').focus(); toast('Colle le lien dans la case'); }
  });

  const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
  const gathered = (pc) => new Promise((r) => { if (pc.iceGatheringState === 'complete') return r(); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && r(); setTimeout(r, 5000); });
  const opened = (dc, why) => Promise.race([new Promise((r) => { if (dc.readyState === 'open') r(); dc.onopen = r; }), wait(25000).then(() => { throw new Error(why); })]);
  // Ce qui arrive par la connexion directe, remis en un fichier
  const collect = (dc, onStep) => new Promise((res, rej) => {
    let info = null;
    let parts = [];
    const blobs = [];
    let n = 0;
    let held = 0;
    let paint = 0;
    dc.onclose = () => rej(new Error('La connexion a été coupée'));
    dc.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const x = JSON.parse(e.data);
        if (!x.end) { info = x; return; }
        const ok = info && n === info.size;
        dc.send(JSON.stringify(ok ? { ok: true } : { ok: false }));
        if (!ok) return rej(new Error('La connexion a été coupée'));
        blobs.push(new Blob(parts));
        return res(new File(blobs, info.name, { type: typeOf(info.name) }));
      }
      parts.push(e.data);
      n += e.data.byteLength;
      held += e.data.byteLength;
      // Par paquets de 8 Mo : le téléphone peut les sortir de sa mémoire
      if (held > 8e6) { blobs.push(new Blob(parts)); parts = []; held = 0; }
      if (Date.now() - paint > 250 && info) { paint = Date.now(); onStep(n / info.size); }
    };
  });
  // Le fichier vient directement de l'ordinateur ; la base ne sert qu'à se mettre d'accord
  async function receive(l) {
    tried.add(l.id);
    const m = { text: t('Connexion à ton ordinateur…'), p: 0 };
    moving.set(l.id, m);
    paintLinks();
    const pc = new RTCPeerConnection(ICE);
    let lock;
    try {
      lock = await awake();
      const dc = pc.createDataChannel('konvert', { ordered: true });
      dc.binaryType = 'arraybuffer';
      const done = collect(dc, (p) => { m.p = p; m.text = `${Math.floor(p * 100)} % · ${t('Garde Konvert ouvert')}`; paintLinks(); });
      done.catch(() => {});
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      await commit([{ ...put(`remote/${l.id}`, { state: 'want', offer: pc.localDescription.sdp, answer: '' }), updateMask: { fieldPaths: ['state', 'offer', 'answer'] }, currentDocument: { exists: true } }]);
      for (let i = 0; ; i++) {
        if (i > 20) throw new Error('Ton ordinateur ne répond pas. Vérifie que Konvert est ouvert.');
        await wait(2000);
        const d = await get(`remote/${l.id}`);
        if (d?.state === 'error') throw new Error(d.error);
        if (d?.state === 'go' && d.answer) { await pc.setRemoteDescription({ type: 'answer', sdp: d.answer }); break; }
      }
      await opened(dc, 'Connexion directe impossible. Mets les deux sur le même Wi-Fi.');
      const file = await done;
      got.set(l.id, file);
      localStorage.konvertGot = JSON.stringify([...tried].slice(-100));
      // Gardé tout de suite : fermer l'app ne le perd pas
      try { await window.shelf.keep(file, l.id); kept.add(l.id); toast('C’est arrivé ! « Enregistrer » le met dans Photos ou Fichiers'); } catch (e) { toast(e.message); }
      if (news?.key === l.id) news = null;
    } catch (e) { toast(e.message); }
    await wait(300); // le temps que la confirmation parte
    pc.close();
    lock?.release?.();
    moving.delete(l.id);
    paintLinks();
  }
  const typeOf = (n) => ({ gif: 'image/gif', webp: 'image/webp', jpeg: 'image/jpeg', heic: 'image/heic', pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', jpg: 'image/jpeg', png: 'image/png' })[n.split('.').pop().toLowerCase()] || 'application/octet-stream';
  // La feuille de partage de l'iPhone : « Enregistrer la vidéo » ou « Enregistrer dans Fichiers »
  async function save(file) {
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') throw e; }
      return;
    }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  /* ---------- Convertir sur le téléphone ---------- */
  let source = null;
  let result = null;
  $('#file').addEventListener('change', (e) => {
    source = e.target.files[0];
    e.target.value = '';
    if (!source) return;
    const image = source.type.startsWith('image/') || /\.hei[cf]$/i.test(source.name);
    $('#cv-name').textContent = `${source.name} · ${size(source.size)}`;
    kinds.set(...(image ? ['jpg', 'png'] : ['wav']).map((f, i) => { const b = Object.assign(document.createElement('button'), { type: 'button', textContent: f.toUpperCase() }); b.dataset.f = f; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', !i); return b; }));
    $('#cv').hidden = false;
    $('#cv-out').hidden = true;
  });
  $('#cv-more').addEventListener('click', () => window.choice.convert(source, (format, opts) => { $('#cv').hidden = true; convertThere(source, format, opts); }));
  async function toImage(file, f) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const x = c.getContext('2d');
      if (f === 'jpg') { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
      x.drawImage(img, 0, 0);
      const out = await new Promise((r) => c.toBlob(r, f === 'jpg' ? 'image/jpeg' : 'image/png', 0.92));
      if (!out) throw new Error('vide');
      return out;
    } finally { URL.revokeObjectURL(url); }
  }
  async function toWav(file) {
    if (file.size > 200e6) throw Object.assign(new Error('Fichier trop gros pour ton téléphone. Convertis-le sur ton ordinateur.'), { said: true });
    const a = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await file.arrayBuffer());
    const ch = Math.min(2, a.numberOfChannels);
    const data = Array.from({ length: ch }, (_, i) => a.getChannelData(i));
    const buf = new DataView(new ArrayBuffer(44 + a.length * ch * 2));
    const w = (o, s) => [...s].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); buf.setUint32(4, 36 + a.length * ch * 2, true); w(8, 'WAVEfmt '); buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, ch, true);
    buf.setUint32(24, a.sampleRate, true); buf.setUint32(28, a.sampleRate * ch * 2, true); buf.setUint16(32, ch * 2, true); buf.setUint16(34, 16, true); w(36, 'data'); buf.setUint32(40, a.length * ch * 2, true);
    for (let i = 0, o = 44; i < a.length; i++) for (const d of data) { const v = Math.max(-1, Math.min(1, d[i])); buf.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
    return new Blob([buf], { type: 'audio/wav' });
  }
  $('#cv-go').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    const f = $('#cv-to [aria-checked="true"]').dataset.f;
    b.disabled = true;
    b.textContent = t('Conversion…');
    await wait(50);
    try {
      const out = f === 'wav' ? await toWav(source) : await toImage(source, f);
      result = new File([out], `${source.name.replace(/\.[^.]+$/, '')}.${f}`, { type: out.type });
      $('#cv-res').textContent = `${result.name} · ${size(result.size)}`;
      $('#cv').hidden = true;
      $('#cv-out').hidden = false;
      fire('converted', { format: f, image: f !== 'wav', size: result.size });
    } catch (err) { toast(err.said ? err.message : 'Ce format n’est pas lisible par ton téléphone'); }
    b.disabled = false;
    b.textContent = t('Convertir');
  });
  $('#cv-save').addEventListener('click', () => save(result).catch((e) => toast(e.message)));
  $('#cv-keep').addEventListener('click', () => window.shelf.keep(result).then(() => toast('Gardé dans ta bibliothèque'), (e) => toast(e.message)));

  /* ---------- Amis et messages ---------- */
  const looks = new Map();
  const looksAt = new Map(); // une tenue est relue au bout de 45 secondes
  let pals = [];
  let wanted = []; // les demandes d'amis reçues
  async function loadFriends() {
    const me = ses.uid;
    const [a, b, asks, unread, sends, sent, rooms] = await Promise.all([find('friends', 'a', me), find('friends', 'b', me), find('requests', 'to', me), find('chats', 'unreadFor', me), find('transfers', 'to', me), find('requests', 'from', me), window.groups.load()]);
    if (!ses) return;
    wanted = asks;
    offers = sends.filter((x) => x.status === 'offer' && Date.now() - x.at < 6 * 60e3);
    paintMoves();
    $('#tell').hidden = !window.pings.can() || window.pings.on() || Notification.permission === 'denied' || !!localStorage.konvertLater;
    const list = pals = [...a.map((d) => ({ uid: d.b, pseudo: d.pb })), ...b.map((d) => ({ uid: d.a, pseudo: d.pa }))].sort((x, y) => x.pseudo.localeCompare(y.pseudo));
    await Promise.all(list.filter((f) => Date.now() - (looksAt.get(f.uid) || 0) > 45e3).map(async (f) => {
      const l = await get(`looks/${f.uid}`).catch(() => undefined);
      if (l === undefined && looks.has(f.uid)) return; // hors ligne : on garde l'ancienne
      looks.set(f.uid, l || {});
      looksAt.set(f.uid, Date.now());
    }));
    for (const f of list) f.pseudo = looks.get(f.uid).pseudo || f.pseudo; // celui d'aujourd'hui
    const wrote = new Set(unread.map((c) => (c.a === me ? c.b : c.a)));
    $('#dot').hidden = !wrote.size && !asks.length && !offers.length && !rooms.some((g) => g.unread);
    $('#fr-none').hidden = list.length + asks.length > 0;
    $('#asks').replaceChildren(...asks.map((r) => fresh(`ask-${r.from}`, row(`@${r.fromPseudo}`, t('Veut être ton ami'), [
      ['Accepter', 'btn sm', () => accept(r)],
      ['Refuser', 'x', async () => { await commit([del(`requests/${r.from}_${me}`)]); loadFriends(); }],
    ], true))));
    $('#sent').replaceChildren(...sent.map((r) => fresh(`sent-${r.to}`, row(`@${r.toPseudo}`, t('En attente de sa réponse'), [['Annuler', 'x', async () => { await commit([del(`requests/${me}_${r.to}`)]); loadFriends(); }]], true))));
    $('#friends').replaceChildren(...list.map((f) => fresh(f.uid, row(`@${f.pseudo}`, wrote.has(f.uid) ? t('Nouveau message') : `${t('Niveau')} ${looks.get(f.uid).level || 1}`, [['Écris un message', 'btn sm ghost', () => openChat(f)]], true))));
    for (const b of $('#friends').querySelectorAll('.btn')) b.innerHTML = '<svg class="ic"><use href="#i-send"/></svg>', b.setAttribute('aria-label', t('Écris un message'));
    [...$('#friends').children].forEach((li, i) => {
      const f = Object.assign(list[i], looks.get(list[i].uid));
      const who = document.createElement('button');
      who.type = 'button';
      who.className = 'open';
      who.setAttribute('aria-label', `${t('Voir son profil')} @${f.pseudo}`);
      who.addEventListener('click', () => window.people.profile(f));
      li.prepend(who);
      window.people.portrait($('.av', li), f.uid, f.pseudo, f.look || '{}');
    });
    window.groups.draw();
    fire('friends', { friends: list, known: [...asks.map((r) => r.from), ...sent.map((r) => r.to)] });
  }
  async function accept(r) {
    const me = ses.uid;
    const [x, y] = me < r.from ? [me, r.from] : [r.from, me];
    const name = { [me]: ses.me.pseudo, [r.from]: r.fromPseudo };
    await commit([put(`friends/${x}_${y}`, { a: x, b: y, pa: name[x], pb: name[y], at: Date.now() }), del(`requests/${r.from}_${me}`)]);
    loadFriends();
  }
  busy($('#f-add'), async () => {
    await addFriend($('#pseudo').value);
    $('#pseudo').value = '';
    loadFriends();
  });
  async function addFriend(name) {
    const p = name.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{3,24}$/.test(p)) throw new Error('Personne n’a ce pseudo');
    const o = await get(`usernames/${p}`);
    if (!o?.uid) throw new Error('Personne n’a ce pseudo');
    if (o.uid === ses.uid) throw new Error('C’est toi !');
    if (await get(`requests/${ses.uid}_${o.uid}`).catch(() => null)) throw new Error('Déjà fait');
    try {
      await commit([put(`requests/${ses.uid}_${o.uid}`, { from: ses.uid, to: o.uid, fromPseudo: ses.me.pseudo, toPseudo: p, at: Date.now() })]);
    } catch (e) { throw e.status === 403 ? new Error('Tu ne peux pas ajouter cette personne') : e; }
    toast('Demande envoyée');
    window.pings.ring(token, { kind: 'ask', to: o.uid });
  }

  /* ---------- Gros fichiers entre amis : en direct, les deux ont Konvert ouvert ---------- */
  let offers = [];
  const moves = new Map(); // envois et réceptions
  function paintMoves() {
    pulse();
    $('#moves').replaceChildren(...offers.filter((x) => !moves.has(x.id)).map((x) => fresh(x.id, row(x.name, `@${x.fromPseudo} · ${size(+x.size)}`, [['Recevoir', 'btn sm', () => take(x)], ['Refuser', 'x', async () => { await commit([del(`transfers/${x.id}`)]); offers = offers.filter((y) => y !== x); paintMoves(); }]]))),
      ...[...moves.values()].map((m) => {
        const li = row(m.name, m.text, m.file ? [['Enregistrer', 'btn sm', () => save(m.file)]] : m.over ? [] : [['Annuler', 'x', async () => m.stop()]]);
        const bar = document.createElement('i');
        bar.style.setProperty('--p', m.over ? 0 : m.p);
        li.append(bar);
        return fresh(m.id, li);
      }));
  }
  function newMove(id, name) {
    const m = { id, name, p: 0, text: t('Connexion…'), stop() { m.no = true; m.pc.close(); m.end(t('Annulé')); }, end(text, file) { if (m.over) return; m.over = true; m.text = text; m.file = file; paintMoves(); if (!file) setTimeout(() => { moves.delete(id); paintMoves(); }, 6000); } };
    m.pc = new RTCPeerConnection(ICE);
    m.step = (p) => { m.p = p; m.text = `${Math.floor(p * 100)} % · ${t('Garde Konvert ouvert')}`; paintMoves(); };
    moves.set(id, m);
    paintMoves();
    return m;
  }
  const awake = () => navigator.wakeLock?.request('screen').catch(() => null);
  const NOLINK = 'Connexion directe impossible avec ton ami. Réessaie, ou depuis un autre réseau.';
  // Le fichier part morceau par morceau, puis l'autre appareil confirme
  async function pour(dc, file, step) {
    const ack = new Promise((res) => { dc.onmessage = (e) => res(typeof e.data === 'string' ? JSON.parse(e.data) : {}); });
    dc.send(JSON.stringify({ name: file.name, size: file.size }));
    dc.bufferedAmountLowThreshold = 1e6;
    for (let o = 0; o < file.size;) {
      const buf = await file.slice(o, o + 1048576).arrayBuffer();
      for (let i = 0; i < buf.byteLength; i += 16384) {
        if (dc.readyState !== 'open') throw new Error('La connexion a été coupée');
        if (dc.bufferedAmount > 4e6) await Promise.race([new Promise((r) => { dc.onbufferedamountlow = r; }), wait(3000)]);
        dc.send(buf.slice(i, i + 16384));
      }
      o += buf.byteLength;
      step(o / file.size);
    }
    dc.send(JSON.stringify({ end: true }));
    if (!(await Promise.race([ack, wait(120000).then(() => ({}))])).ok) throw new Error('La connexion a été coupée');
  }
  async function direct(f, file) {
    const id = crypto.randomUUID().replaceAll('-', '');
    const m = newMove(id, file.name);
    const lock = await awake();
    try {
      const dc = m.pc.createDataChannel('konvert', { ordered: true });
      await m.pc.setLocalDescription(await m.pc.createOffer());
      await gathered(m.pc);
      await commit([put(`transfers/${id}`, { from: ses.uid, to: f.uid, fromPseudo: ses.me.pseudo, name: file.name.slice(0, 200), size: file.size, offer: m.pc.localDescription.sdp, answer: '', status: 'offer', at: Date.now() }, { currentDocument: { exists: false } })]);
      window.pings.ring(token, { kind: 'file', to: f.uid, id });
      m.text = `${t('En attente de')} @${f.pseudo}`;
      paintMoves();
      for (const until = Date.now() + 5 * 60e3; ;) {
        await wait(2000);
        if (m.no) return;
        const d = await get(`transfers/${id}`);
        if (!d) throw new Error('Ton ami a refusé le fichier');
        if (d.status === 'answer') { await m.pc.setRemoteDescription({ type: 'answer', sdp: d.answer }); break; }
        if (Date.now() > until) throw new Error('Ton ami n’a pas répondu');
      }
      await opened(dc, NOLINK);
      await pour(dc, file, m.step);
      m.end(`${t('Envoyé à')} @${f.pseudo}`);
      toast(`${t('Envoyé à')} @${f.pseudo}`);
    } catch (e) { if (!m.no) { toast(e.message); m.end(t(e.message)); } } finally {
      m.pc.close();
      lock?.release?.();
      commit([del(`transfers/${id}`)]).catch(() => {});
    }
  }
  async function take(x) {
    const m = newMove(x.id, x.name);
    const lock = await awake();
    try {
      const channel = new Promise((r) => { m.pc.ondatachannel = (e) => { const dc = e.channel; dc.binaryType = 'arraybuffer'; r({ file: collect(dc, m.step) }); }; });
      await m.pc.setRemoteDescription({ type: 'offer', sdp: x.offer });
      await m.pc.setLocalDescription(await m.pc.createAnswer());
      await gathered(m.pc);
      await commit([{ ...put(`transfers/${x.id}`, { answer: m.pc.localDescription.sdp, status: 'answer' }), updateMask: { fieldPaths: ['answer', 'status'] }, currentDocument: { exists: true } }]);
      const c = await Promise.race([channel, wait(30000).then(() => { throw new Error(NOLINK); })]);
      const file = await c.file;
      m.end(`${t('Bien reçu')} · ${size(file.size)}`, file);
      await wait(300); // le temps que la confirmation parte
    } catch (e) { if (!m.no) { const why = e.status === 404 || e.status === 400 ? 'Cet envoi n’existe plus' : e.message; toast(why); m.end(t(why)); } }
    m.pc.close();
    lock?.release?.();
  }

  /* ---------- Photos et petits fichiers dans la discussion ---------- */
  const MAX = 10e6;
  const PART = 600000;
  const blobs = new Map(); // fichier de chaque message, gardé tant que l'app est ouverte
  function attached(m) {
    try {
      const f = JSON.parse(m.file);
      if (f.p >= 1 && f.p <= 17 && f.s <= MAX) return { name: String(f.n).slice(0, 200), size: +f.s, image: f.k === 'image', voice: f.k === 'voice', d: Math.min(180, +f.d || 1), l: String(f.l || '').replace(/\D/g, '').slice(0, 40), parts: Math.floor(f.p), w: +f.w || 0, h: +f.h || 0 };
    } catch { /* message sans fichier */ }
    return null;
  }
  // Une photo est réduite, et perd le lieu et la date que l'iPhone y met. Un GIF part tel quel.
  async function lighten(file) {
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') return null;
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const [w, h] = [img.naturalWidth, img.naturalHeight];
      if (file.type === 'image/gif') return file.size <= MAX ? { blob: file, name: file.name, w, h } : null;
      for (let max = 1600, q = 0.84; max > 300; max *= 0.8, q -= 0.05) {
        const k = Math.min(1, max / Math.max(w, h));
        const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
        const x = c.getContext('2d');
        x.fillStyle = '#fff';
        x.fillRect(0, 0, c.width, c.height);
        x.drawImage(img, 0, 0, c.width, c.height);
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
        if (blob && blob.size <= PART) return { blob, name: `${file.name.replace(/\.[^.]+$/, '')}.jpg`, w: c.width, h: c.height };
      }
    } catch { /* image illisible : elle part comme un fichier */ } finally { URL.revokeObjectURL(url); }
    return null;
  }
  // Écrire un message dans la discussion et prévenir : rend l'heure du serveur
  const room = (f) => (f.group ? `groups/${f.uid}` : `chats/${pair(ses.uid, f.uid)}`);
  async function deliver(f, id, o) {
    if (f.group) return window.groups.deliver(f, id, o);
    const c = pair(ses.uid, f.uid);
    const [a, b] = c.split('_');
    const r = await commit([
      put(`chats/${c}/messages/${id}`, { from: ses.uid, ...o }, { currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }),
      { ...put(`chats/${c}`, { a, b, unreadFor: f.uid }), updateMask: { fieldPaths: ['a', 'b', 'unreadFor'] } },
    ]).catch((e) => { throw e.status === 403 ? new Error('Vous n’êtes plus amis') : e; });
    window.pings.ring(token, { kind: 'message', to: f.uid });
    return r.writeResults[0].transformResults[0].timestampValue;
  }
  async function attach(f, file, spoken) {
    if (!file.size) return toast('Ce fichier est vide');
    const pic = spoken ? null : await lighten(file);
    if (!pic && file.size > MAX && f.group) return toast('Dans un groupe, un fichier peut faire 10 Mo au maximum');
    if (!pic && file.size > MAX) {
      toast('Gros fichier : il part en direct. Gardez Konvert ouvert tous les deux.');
      return direct(f, file);
    }
    const blob = pic?.blob || file;
    const id = crypto.randomUUID().replaceAll('-', '');
    const c = f.group ? f.uid : pair(ses.uid, f.uid);
    const what = { n: (pic?.name || file.name).slice(0, 120), s: blob.size, k: pic ? 'image' : spoken ? 'voice' : 'file', p: Math.ceil(blob.size / PART), w: pic?.w || 0, h: pic?.h || 0, ...spoken };
    blobs.set(id, new File([blob], what.n, { type: blob.type || typeOf(what.n) }));
    const m = { id, from: ses.uid, text: '', file: JSON.stringify(what), at: new Date().toISOString(), up: 0 };
    msgs.push(m);
    if (who === f) paintChat();
    const sent = [];
    try {
      const until = new Date(Date.now() + (pic || spoken ? 30 : 7) * 864e5).toISOString();
      for (let i = 0; i < what.p; i++) {
        const p = `parts/${id}-${i}`;
        await commit([{ update: { name: `${NAME}/${p}`, fields: { chat: { stringValue: c }, from: { stringValue: ses.uid }, data: { bytesValue: await b64(blob.slice(i * PART, (i + 1) * PART)) }, until: { timestampValue: until } } }, currentDocument: { exists: false } }]);
        sent.push(p);
        m.up = (i + 1) / (what.p + 1);
        $(`#msgs [data-id="${id}"]`)?.style.setProperty('--p', m.up);
      }
      // Le texte est pour les anciennes versions de Konvert, qui ne connaissent que les messages
      m.at = await deliver(f, id, { text: spoken ? '🎤 Message vocal' : `📎 ${what.n}`, file: m.file });
      delete m.up;
      if (who === f) paintChat();
      return m;
    } catch (e) {
      msgs = msgs.filter((x) => x !== m);
      if (sent.length) commit(sent.map(del)).catch(() => {});
      toast(e.status !== 403 ? e.message : f.group ? 'Tu n’es plus dans ce groupe' : 'Vous n’êtes plus amis');
    }
    if (who === f) paintChat();
    return null;
  }
  const loading = new Map();
  function fileOf(m, a) {
    if (blobs.has(m.id)) return Promise.resolve(blobs.get(m.id));
    if (!loading.has(m.id)) loading.set(m.id, (async () => {
      const parts = [];
      for (let i = 0; i < a.parts; i++) {
        const d = await ask(`${BASE}/parts/${m.id}-${i}`, null, 'GET', await token()).catch((e) => { throw e.status === 404 ? new Error('Ce fichier n’est plus disponible') : e; });
        parts.push(unb64(d.fields?.data?.bytesValue || ''));
      }
      const f = new File(parts, a.name, { type: typeOf(a.name) });
      if (f.size !== a.size) throw new Error('La connexion a été coupée');
      blobs.set(m.id, f);
      return f;
    })().finally(() => loading.delete(m.id)));
    return loading.get(m.id);
  }
  const pictures = new Map(); // adresse locale de chaque image affichée
  // Un son de la discussion, par son numéro
  async function soundOf(x) {
    const f = await fileOf({ id: x.i }, { name: x.n, size: x.s, parts: x.p });
    if (!pictures.has(x.i)) pictures.set(x.i, URL.createObjectURL(f));
    return pictures.get(x.i);
  }
  let shown = null;
  let shownMsg = null;
  async function heard(m, a) {
    const f = await fileOf(m, a);
    if (!pictures.has(m.id)) pictures.set(m.id, URL.createObjectURL(await C.sound(f, a.voice && m.id)));
    return pictures.get(m.id);
  }
  function bubble(m, a) {
    if (a.voice) return C.voice({ id: m.id, file: a }, {
      icon: ui.ic, words: ['Écouter', 'Mettre en pause', 'Avancer dans le message'].map(t), fail: (e) => toast(e.message || 'Ce message vocal n’a pas pu être lu'),
      load: () => heard(m, a), early: m.up === undefined,
    });
    const b = document.createElement('button');
    b.type = 'button';
    if (a.image) {
      b.className = 'pic';
      b.setAttribute('aria-label', a.name);
      const k = Math.min(1, 240 / (a.w || 240), 300 / (a.h || 240));
      b.style.width = `${Math.max(80, Math.round((a.w || 240) * k))}px`;
      b.style.aspectRatio = `${a.w || 1} / ${a.h || 1}`;
      const img = document.createElement('img');
      img.alt = '';
      b.append(img);
      const put = (f) => { if (!pictures.has(m.id)) pictures.set(m.id, URL.createObjectURL(f)); img.src = pictures.get(m.id); b.classList.add('ok'); };
      if (blobs.has(m.id)) put(blobs.get(m.id));
      else fileOf(m, a).then(put, () => { b.textContent = t('Image plus disponible'); b.disabled = true; });
      b.addEventListener('click', () => { if (pictures.has(m.id)) look(m, a); });
      return b;
    }
    b.className = 'doc';
    b.innerHTML = '<svg class="ic"><use href="#i-file"/></svg><span><b></b><small></small></span>';
    $('b', b).textContent = a.name;
    const say = (s) => { $('small', b).textContent = `${size(a.size)} · ${t(s)}`; };
    say(m.up !== undefined ? 'Envoi…' : blobs.has(m.id) ? 'Enregistrer' : 'Recevoir');
    b.addEventListener('click', async () => {
      if (m.up !== undefined) return;
      if (blobs.has(m.id) && m.from === ses.uid) return menu(a.name, [['Enregistrer', () => save(blobs.get(m.id))], ['Supprimer pour nous deux', wipe(m), true]]);
      // L'iPhone n'ouvre le partage que juste après un toucher : d'abord recevoir, puis enregistrer
      if (blobs.has(m.id)) return save(blobs.get(m.id)).catch((e) => toast(e.message));
      say('Réception…');
      try { await fileOf(m, a); say('Enregistrer'); } catch (e) { say('Recevoir'); toast(e.message); }
    });
    // Un son s'écoute sur place, comme un message vocal
    if (C.isSound(a.name) && m.up === undefined) {
      const box = ui.el('div', 'snd');
      box.append(C.voice({ id: m.id, file: { l: '3'.repeat(40) } }, {
        icon: ui.ic, words: ['Écouter', 'Mettre en pause', 'Avancer dans le son'].map(t), fail: (e) => toast(e.message || 'Ton téléphone ne sait pas lire ce son'),
        load: async () => { const url = await heard(m, a); say('Enregistrer'); return url; }, early: a.size < 3e6,
      }), b);
      return box;
    }
    return b;
  }
  // En grand. set : les photos et vidéos de l'album, [{ id, file }] ; on glisse de l'une à l'autre
  let lookSet = [];
  const mediaOf = async (m) => { const f = await fileOf(m, m.file); if (!pictures.has(m.id)) pictures.set(m.id, URL.createObjectURL(f)); return pictures.get(m.id); };
  async function look(m, a, set = []) {
    const box = $('#look');
    const [img, video] = [$('#look img'), $('#look video')];
    shownMsg = m;
    lookSet = set;
    shown = blobs.get(m.id) || null;
    video.pause();
    video.removeAttribute('src');
    img.removeAttribute('src');
    img.hidden = !a.image;
    video.hidden = !!a.image;
    $('#look-del').hidden = !!set.length || !canWipe(m);
    $('#look-save').disabled = !shown;
    const at = set.findIndex((x) => x.id === m.id);
    $('#look-at').textContent = set.length > 1 ? `${at + 1} / ${set.length}` : '';
    if (box.hidden) { box.hidden = false; $('#msg').blur(); slide(box, [{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'none' }], 260); }
    if (!shown) $('#look-at').textContent += `  ${t('Réception…')}`;
    try {
      const src = await mediaOf({ id: m.id, file: a });
      if (shownMsg !== m || box.hidden) return;
      shown = blobs.get(m.id);
      $('#look-save').disabled = false;
      $('#look-at').textContent = set.length > 1 ? `${at + 1} / ${set.length}` : '';
      (a.image ? img : video).src = src;
      if (!a.image) video.play().catch(() => {});
    } catch (e) { if (shownMsg === m) { $('#look-at').textContent = ''; toast(e.message); } }
  }
  function lookOut() { $('#look').hidden = true; $('#look video').pause(); shownMsg = null; }
  const turn1 = (n) => { const m = lookSet[lookSet.findIndex((x) => x.id === shownMsg?.id) + n]; if (m) look(m, m.file, lookSet); };
  let swipe = null;
  $('#look').addEventListener('touchstart', (e) => { swipe = e.touches.length === 1 && !e.target.closest('button, video') ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
  $('#look').addEventListener('touchend', (e) => {
    if (!swipe) return;
    const [x, y] = [e.changedTouches[0].clientX - swipe[0], e.changedTouches[0].clientY - swipe[1]];
    swipe = null;
    if (Math.abs(x) > 48 && Math.abs(x) > Math.abs(y) * 1.5) turn1(x < 0 ? 1 : -1);
  }, { passive: true });
  $('#look video').addEventListener('error', () => { if ($('#look video').hasAttribute('src')) toast('Cette vidéo ne se lit pas ici. Enregistre-la pour la regarder.'); });
  $('#look-x').addEventListener('click', lookOut);
  $('#look-del').addEventListener('click', () => { const m = shownMsg; lookOut(); wipe(m)().catch((e) => toast(e.message)); });
  $('#look-save').addEventListener('click', () => save(shown).catch((e) => toast(e.message)));
  $('#clip').addEventListener('click', () => {
    if (!who) return;
    $('#msg').blur();
    menu('', [
      ['Photo ou fichier', () => $('#clip-in').click()],
      ['Émote de Konverto', emotes],
      ['Regarder ensemble', pickWatch],
      ['Écouter ensemble', () => window.play.openTune()],
      ['Mini-jeux', () => window.play.openGames()],
      ...(who.group ? [['Sondage', newPoll], ['Prévoir une soirée', newParty]] : []),
    ]);
  });
  $('#clip-in').addEventListener('change', async (e) => {
    const f = who;
    const files = [...e.target.files];
    e.target.value = '';
    if (f) for (const x of files) await attach(f, x);
  });

  let who = null;
  const C = window.KChat;
  let marks = {}; // réactions : { personne : { message : réaction } }
  let mark = '';
  let msgs = [];
  let chatTimer = 0;
  const tidy = (d) => { const m = plain(d); return { ...m, more: C.more(m.more) }; };
  const whoIs = (u) => (u === ses.uid ? t('Toi') : `@${(who?.group && window.groups.get(who.uid)?.names[u]) || pals.find((p) => p.uid === u)?.pseudo || who?.pseudo}`);
  const full = (m) => m && { ...m, file: attached(m) };
  let replyTo = null;
  let editing = null; // le message que je corrige
  let pins = '';
  let fixed = '';
  let readAt = ''; // jusqu'où j'ai lu, d'après le serveur
  let song = null; // la musique partagée de cette discussion
  let follow = C.follower();
  let typedAt = 0;
  let theirs = null; // la vidéo regardée ensemble dans cette discussion
  const shy = () => localStorage.konvertSeen === '0';
  const stamp = (what) => ({ fieldPath: `${what}.\`${ses.uid}\``, setToServerValue: 'REQUEST_TIME' });
  // écrit…, regarde, ou une vidéo lancée pour tous. Rend l'heure du serveur.
  async function live(f, what, watch) {
    const o = watch === undefined ? {} : { watch: watch ? JSON.stringify({ ...watch, by: ses.uid }) : '' };
    const r = await commit([{ ...put(room(f), o), updateMask: { fieldPaths: Object.keys(o) }, updateTransforms: [...(watch === undefined ? [] : [{ fieldPath: 'watchAt', setToServerValue: 'REQUEST_TIME' }]), stamp(what)], currentDocument: { exists: true } }]);
    return { now: r.commitTime, at: r.writeResults[0].transformResults[0].timestampValue };
  }
  const roomOf = (uid) => (uid.startsWith('g-') ? `groups/${uid}` : `chats/${pair(ses.uid, uid)}`);
  const around = (d) => ({ tune: { text: d.tune || '', at: d.tuneAt || '', ears: d.ears || {} }, home: d.home || '', talk: +d.talk || 0, looks: d.looks || {}, seen: shy() ? {} : d.seen || {} });
  // Ce qui entoure les messages, sans les lire : la musique et la maison
  const peek = async (uid) => { const d = await get(roomOf(uid)).catch((e) => { if (e.status === 403) return null; throw e; }); return d ? around(d) : { gone: true }; };
  // Écrit un texte partagé seulement s'il n'a pas bougé : deux personnes ne s'effacent jamais. Sinon, rend ce qu'il est.
  async function swapText(uid, field, was, text) {
    for (let i = 0; i < 5; i++) {
      const d = await ask(`${BASE}/${enc(roomOf(uid))}`, null, 'GET', await token());
      const now = plain(d)[field] || '';
      if (now !== was) return { text: now };
      try {
        const r = await commit([{ ...put(roomOf(uid), { [field]: text }), updateMask: { fieldPaths: [field] }, ...(field === 'tune' && { updateTransforms: [{ fieldPath: 'tuneAt', setToServerValue: 'REQUEST_TIME' }, stamp('ears')] }), currentDocument: { updateTime: d.updateTime } }]);
        return { ok: true, now: r.commitTime, at: r.writeResults[0].transformResults?.[0].timestampValue };
      } catch (e) { if (e.status !== 400 && e.status !== 409) throw e; } // quelqu'un lit ou écrit en même temps
    }
    throw new Error('La discussion vient de changer, réessaie');
  }
  const pinBar = C.pinBar($('#c-pins'), { t, icon: ui.ic, nameOf: whoIs, jump: (id) => kit.jump(id), unpin: (id) => togglePin({ id }).catch((e) => toast(e.message)) });
  const isPinned = (id, l = pins) => C.pins(l).some((p) => p.i === id);
  async function togglePin(m) {
    const f = who;
    const had = isPinned(m.id);
    const text = await C.swap((a, b) => swapText(f.uid, 'pins', a, b), pins, (old) => (isPinned(m.id, old) === had ? C.pinned(old, full(m), t) : old));
    if (who !== f) return;
    pins = text;
    pinBar.set(pins);
  }
  const kit = {
    t, nameOf: whoIs, three: () => window.people.three(), icon: ui.ic,
    get me() { return ses.uid; }, get marks() { return marks; },
    find: (id) => full(msgs.find((m) => m.id === id)),
    jump(id) {
      const e = $(`#msgs [data-id="${id}"]`);
      if (!e) return toast('Ce message est trop ancien ou a été supprimé');
      e.scrollIntoView({ block: 'center', behavior: still.matches ? 'auto' : 'smooth' });
      e.classList.remove('ck-found');
      requestAnimationFrame(() => e.classList.add('ck-found'));
    },
    vote: (m, v) => react(m, v),
    lookOf: (uid) => window.people.lookOf(uid === ses.uid ? window.grow.look : looks.get(uid)?.look || (who?.group && window.groups.get(who.uid)?.looks?.[uid]) || '{}'),
    mood: (uid, id) => C.mood(kit, uid, id),
    again: (g, v) => window.play.start(g, v),
    join: (m) => joinWatch(m.more.watch),
    fresh: (m) => { const f = !!m.fresh; m.fresh = false; return f; },
  };
  function paintLive(l) {
    if (l) follow.last = l;
    const others = who?.group ? (window.groups.get(who.uid)?.members || []).filter((u) => u !== ses.uid) : [who?.uid];
    const r = who && !shy() && follow.last && follow.say({ live: follow.last, me: ses.uid, msgs, nameOf: whoIs, t, others });
    $('#live').textContent = r?.text || '';
    $('#live').classList.toggle('typing', !!r?.typing);
  }
  setInterval(() => { if (who) paintLive(); }, 2000);
  function setReply(m, edit) {
    if (editing && !edit) { $('#msg').value = ''; swap(); }
    replyTo = edit ? null : m;
    editing = edit ? m : null;
    $('#re').hidden = !m;
    if (!m) return;
    $('#re b').textContent = edit ? t('Modifier ton message') : whoIs(m.from);
    if (edit) { $('#msg').value = m.text; swap(); }
    $('#re span').textContent = C.brief(full(m), t);
    $('#msg').focus();
  }
  $('#re-x').addEventListener('click', () => setReply(null));
  // Écrire @ dans un groupe propose ses membres
  const members = () => { const g = who?.group && window.groups.get(who.uid); return g ? g.members.filter((u) => u !== ses.uid).map((u) => ({ uid: u, pseudo: g.names[u] })) : []; };
  const asking = C.asker($('#msg'), $('#f-msg'), {
    t, people: () => (editing ? [] : members()),
    face(p) {
      const s = ui.el('span', 'av');
      if (pals.some((f) => f.uid === p.uid)) window.people.portrait(s, p.uid, p.pseudo, looks.get(p.uid)?.look || '{}');
      else { face(s, p.pseudo); const l = window.groups.get(who.uid)?.looks?.[p.uid]; if (l) window.people.paint(s, l); }
      return s;
    },
  });

  /* ---------- Émotes et sondages ---------- */
  function emotes() {
    const lv = window.grow.level;
    const look = window.people.lookOf(window.grow.look);
    window.pages.sheet((box, close) => {
      const grid = ui.el('div', 'ck-emotes');
      grid.append(...C.EMOTES.map(([id, name, need]) => {
        const b = ui.button('', '', () => { close(); return say(`🕺 ${t(name)}`, { emote: { e: id, l: look } }); });
        b.disabled = lv < need;
        b.innerHTML = '<img alt=""><span></span>';
        $('span', b).textContent = t(b.disabled ? `Niveau ${need}` : name);
        b.setAttribute('aria-label', t(name));
        C.still(kit.three, look, id).then((src) => { $('img', b).src = src; }, () => {});
        return b;
      }));
      box.append(ui.el('b', '', t('Émotes de Konverto')), grid, ui.el('p', 'small', t('Monte de niveau dans le Hall of Fame pour en débloquer d’autres.')), ui.button('x', t('Fermer'), close));
    });
  }
  function newPoll() {
    window.pages.sheet((box, close) => {
      const f = ui.el('form');
      const field = (label, max) => { const i = Object.assign(ui.el('input'), { maxLength: max, placeholder: label }); i.setAttribute('aria-label', label); return i; };
      const q = field(t('On regarde quoi ce soir ?'), 140);
      q.setAttribute('aria-label', t('Question'));
      const list = ui.el('div', 'two up');
      const add = () => {
        const i = field(t(`Choix ${list.children.length + 1}`), 60);
        i.addEventListener('input', () => { if (i.value && i === list.lastElementChild && list.children.length < 6) add(); });
        list.append(i);
      };
      add();
      add();
      f.append(ui.el('b', '', t('Nouveau sondage')), q, list, ui.el('button', 'btn', t('Envoyer le sondage')));
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        const o = [...new Set([...list.children].map((i) => i.value.trim()).filter(Boolean))];
        if (!q.value.trim()) { q.focus(); return toast('Écris une question'); }
        if (o.length < 2) return toast('Il faut au moins deux choix');
        close();
        say(`📊 ${q.value.trim()}`, { poll: { q: q.value.trim(), o } }).catch((x) => toast(x.message));
      });
      box.append(f, ui.button('btn ghost', t('Annuler'), close));
      setTimeout(() => q.focus(), 60);
    });
  }

  // Une soirée : le message s'épingle, et c'est l'épingle que chacun surveille
  function newParty() {
    window.pages.sheet((box, close) => {
      const f = ui.el('form', 'party');
      const field = (type, label, value) => { const i = Object.assign(ui.el('input'), { type, value }); i.setAttribute('aria-label', t(label)); return i; };
      const at = C.evening();
      const name = field('text', 'Nom', '');
      name.maxLength = 60;
      name.placeholder = t('Film et pizza');
      const date = field('date', 'Jour', at.day);
      date.min = new Date().toLocaleDateString('sv');
      const time = field('time', 'Heure', at.time);
      const row = ui.el('div', 'party-when');
      row.append(date, time);
      f.noValidate = true;
      f.append(ui.el('b', '', t('Prévoir une soirée')), name, row, ui.el('p', 'small', t('Tout le groupe est prévenu un quart d’heure avant, puis au début.')), ui.el('button', 'btn', t('Prévoir la soirée')));
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        const p = C.planned(name.value, date.value, time.value);
        if (p.error) return toast(p.error);
        close();
        const g = who;
        say(`📅 ${p.n}`, { party: p }).then((m) => m && who === g && togglePin(m)).catch((x) => toast(x.message));
      });
      box.append(f, ui.button('btn ghost', t('Annuler'), close));
      setTimeout(() => name.focus(), 60);
    });
  }
  async function checkParties() {
    if (!ses || document.hidden) return;
    for (const p of C.due(window.groups.all.map((g) => (g.id === who?.uid ? { ...g, pins } : g)))) {
      window.pings.ring(token, { kind: 'party', to: p.group.id, id: p.id });
      if (window.pings.on()) continue; // la notification arrive aussi ici
      const l = JSON.parse((await get(`groups/${p.group.id}/marks/${ses.uid}`).catch(() => null))?.list || '[]');
      if (!l.some(([m, a]) => m === p.id && a === 'v1')) toast(t(p.when === 'now' ? `« ${p.name} » commence maintenant` : `« ${p.name} » commence bientôt`));
    }
  }
  setInterval(checkParties, 20000);

  /* ---------- Regarder ensemble ---------- */
  let tg = null;
  let tgUrl = '';
  const player = () => (tg ||= window.KTogether.create($('#tg'), {
    t, icon: (n) => ui.ic(n), nameOf: whoIs, me: () => ses.uid,
    send: (w) => live(who, 'here', w), alive: () => (who ? live(who, 'here') : Promise.resolve(null)),
    fail: toast, quit: () => leaveWatch(),
    over: (ended) => { $('#chat').classList.remove('watching'); toast(ended ? 'La vidéo est finie pour tout le monde' : 'Une autre vidéo a été lancée'); paintBanner(); },
  }));
  new ResizeObserver(() => { $('#chat').style.setProperty('--tg', `${$('#tg').offsetHeight}px`); $('#msgs').scrollTop = 1e9; }).observe($('#tg'));
  // Épingle, musique et invitation : les messages commencent dessous
  new ResizeObserver(() => { const low = $('#msgs').scrollHeight - $('#msgs').scrollTop - $('#msgs').clientHeight < 120; $('#chat').style.setProperty('--top', `${$('#c-top').offsetHeight}px`); if (low) $('#msgs').scrollTop = 1e9; }).observe($('#c-top'));
  function paintBanner() {
    const l = who && !tg?.video && theirs?.what ? player().people(theirs) : [];
    $('#watching').hidden = !l.length;
    if (l.length) $('#watching span').textContent = t(`${l.map(whoIs).join(', ')} regarde « ${theirs.what.n} »`);
    // Sinon, la musique que les autres écoutent
    const s = !l.length && who && window.play.tune?.room?.uid !== who.uid && window.KTune.parse(song?.text);
    const there = s ? window.play.player().people(song.ears) : [];
    $('#watching').dataset.kind = there.length ? 'tune' : '';
    $('#watching use').setAttribute('href', there.length ? '#i-music' : '#i-film');
    if (!there.length) return;
    $('#watching').hidden = false;
    $('#watching span').textContent = t(`${there.map(whoIs).join(', ')} écoute « ${window.KTune.title(s.q[s.k].n)} »`);
  }
  $('#watching').addEventListener('click', () => { if ($('#watching').dataset.kind) window.play.player().join({ uid: who.uid, group: !!who.group, pseudo: who.pseudo }, song); else if (theirs?.what) joinWatch(theirs.what); });
  function leaveWatch(f = who) {
    if (!tg?.video) return;
    const alone = tg.ready && !tg.people(theirs).length;
    tg.close();
    URL.revokeObjectURL(tgUrl);
    $('#chat').classList.remove('watching');
    if (alone && f) live(f, 'here', null).catch(() => {});
    theirs = null;
  }
  async function playWatch(file, what) {
    window.play.leave(); // un seul son à la fois
    const f = who;
    URL.revokeObjectURL(tgUrl);
    tgUrl = URL.createObjectURL(file);
    $('#chat').classList.add('watching');
    try { await player().open(tgUrl, what); } catch (e) { if (who === f) { tg.close(); $('#chat').classList.remove('watching'); toast(e.message); } return false; }
    return who === f;
  }
  // Une vidéo de la bibliothèque, ou une autre du téléphone
  async function chooseVideo(title, use) {
    const list = (await window.shelf.all().catch(() => [])).filter((x) => /^video/.test(x.type)).slice(0, 6);
    const pick = $('#watch-in');
    pick.onchange = () => { const x = pick.files[0]; pick.value = ''; if (x) use(x); };
    menu(t(title), [...list.map((x) => [x.name, () => use(new File([x.blob], x.name, { type: x.type }))]), ['Choisir une vidéo du téléphone', () => pick.click()]]);
  }
  const pickWatch = () => chooseVideo('Chacun lit la vidéo depuis son appareil : tout le monde doit avoir le même fichier.', async (file) => {
    leaveWatch();
    const w = { n: file.name.slice(0, 200), s: file.size };
    if (!await playWatch(file, w)) return;
    try {
      // La fiche de la discussion naît avec le premier message
      await say(`🎬 ${w.n}`, { watch: w });
      await tg.start();
    } catch (e) { toast(e.message); }
    loadChat();
  });
  async function joinWatch(w) {
    if (tg?.ready && tg.video.n === w.n && tg.video.s === w.s) return;
    const now = theirs?.what;
    if (!now || now.n !== w.n || now.s !== w.s) return toast('Cette séance est terminée. Relance la vidéo avec le bouton +.');
    const f = who;
    leaveWatch();
    const enter = async (file) => { if (who === f && await playWatch(file, now)) loadChat(); };
    const kept = (await window.shelf.all().catch(() => [])).find((x) => x.size === now.s);
    if (who !== f) return;
    if (kept) return enter(new File([kept.blob], kept.name, { type: kept.type }));
    $('#chat').classList.add('watching');
    player().ask(now, 'Pour regarder ensemble, il te faut la même vidéo sur cet appareil.', [
      ['Choisir le fichier', () => chooseVideo('Choisir le fichier', enter)],
      ['Demander le fichier', () => say(t(`Tu peux m’envoyer « ${now.n} » ?`)).catch((e) => toast(e.message))],
      ['Fermer', () => leaveWatch()],
    ]);
  }

  async function openChat(f) {
    who = f;
    theirs = null;
    follow = C.follower();
    setReply(null);
    paintLive();
    paintBanner();
    msgs = [];
    marks = {};
    mark = pins = fixed = '';
    song = null;
    pinBar.set('');
    window.play.dock();
    $('#c-home').hidden = $('#c-add').hidden = !f.group;
    $('#c-home').classList.remove('new');
    $('#c-who').textContent = f.group ? f.pseudo : `@${f.pseudo}`;
    $('#c-bio').textContent = f.group ? window.groups.names(f.uid) : '';
    $('#mic').hidden = !C.canRecord();
    swap();
    face($('#c-av'), f.pseudo);
    $('#msgs').replaceChildren();
    $('#chat').hidden = false;
    document.body.classList.add('chatting');
    slide($('#chat'), [{ transform: 'translateX(100%)' }, { transform: 'none' }], 420);
    if (f.group) window.groups.face($('#c-av'), window.groups.get(f.uid));
    else {
      window.people.portrait($('#c-av'), f.uid, f.pseudo, f.look || '{}');
      get(`cards/${f.uid}`).then((c) => { if (who === f && c) $('#c-bio').textContent = c.bio || c.name; }, () => {});
    }
    loadChat(true);
  }
  async function loadChat(first) {
    clearTimeout(chatTimer);
    const f = who;
    if (!f) return;
    try {
      if (first || !document.hidden || tg?.video) {
        const flag = await get(room(f)).catch((e) => { if (f.group && e.status === 403) return null; throw e; });
        if (who !== f) return;
        if (f.group && !flag) { toast('Tu n’es plus dans ce groupe'); return closeChat(); }
        const waiting = f.group ? flag.unread.includes(ses.uid) : flag?.unreadFor === ses.uid;
        // Marqué lu avant de lire : un message arrivé entre-temps sera signalé à nouveau
        // Lu depuis un autre de mes appareils : ces messages me manquent ici
        const elsewhere = !first && !waiting && (flag?.seen?.[ses.uid] || '') !== readAt;
        readAt = flag?.seen?.[ses.uid] || '';
        if (waiting) readAt = (await (f.group ? window.groups.seen(f.uid) : commit([{ ...put(room(f), { a: flag.a, b: flag.b, unreadFor: '' }), updateMask: { fieldPaths: ['a', 'b', 'unreadFor'] }, ...(shy() ? {} : { updateTransforms: [stamp('seen')] }) }])))?.writeResults?.[0].transformResults?.at(-1)?.timestampValue || readAt;
        const moved = !!flag && (first || (flag.mark || '') !== mark);
        if (moved) {
          const r = await ask(`${BASE}/${enc(room(f))}/marks?pageSize=30`, null, 'GET', await token()).catch(() => null);
          if (who !== f) return;
          mark = flag.mark || '';
          if (r) marks = Object.fromEntries((r.documents || []).map((d) => { let l = []; try { l = JSON.parse(plain(d).list); } catch { /* illisible */ } return [plain(d).id, Object.fromEntries((Array.isArray(l) ? l : []).filter(Array.isArray))]; }));
        }
        // Un message a été corrigé : on relit les derniers
        const again = !!flag && !first && (flag.fixed || '') !== fixed;
        if ((waiting || first || again || elsewhere) && flag) {
          const r = await ask(`${BASE}/${enc(room(f))}/messages?pageSize=${first || again ? 60 : 20}&orderBy=at%20desc`, null, 'GET', await token());
          if (who !== f) return;
          fixed = flag.fixed || '';
          const known = new Map(msgs.map((m) => [m.id, m]));
          for (const m of (r.documents || []).map(tidy)) if (known.has(m.id)) Object.assign(known.get(m.id), { text: m.text, edited: m.edited });
          msgs = [...msgs, ...(r.documents || []).map(tidy).filter((m) => !known.has(m.id)).map((m) => ({ ...m, fresh: !first }))].sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
          paintChat();
        } else if (moved) paintChat();
        paintLive({ seen: flag?.seen || {}, typing: flag?.typing || {} });
        theirs = { what: C.watched(flag?.watch), at: flag?.watchAt || '', here: flag?.here || {} };
        tg?.update(theirs);
        pins = flag?.pins || '';
        pinBar.set(pins);
        const a = around(flag || {});
        song = a.tune;
        window.play.tune?.update(f.uid, song);
        if (f.group) window.play.grew(f.uid, a.talk);
        paintBanner();
      }
    } catch (e) { if (!e.status) console.error(e); if (first) toast(e.message); }
    if (who === f) chatTimer = setTimeout(loadChat, tg?.video ? 2000 : 4000);
  }
  // Le visage de chacun, gardé d'un dessin à l'autre pour ne pas clignoter
  const heads = new Map();
  function portraitOf(m) {
    const s = ui.el('span', 'av');
    s.setAttribute('aria-hidden', 'true');
    const old = heads.get(m.from);
    if (old) { s.className = old.className; s.textContent = old.textContent; s.style.backgroundImage = old.style.backgroundImage; } else face(s, m.by);
    heads.set(m.from, s);
    if (pals.some((f) => f.uid === m.from)) window.people.portrait(s, m.from, m.by, looks.get(m.from)?.look || '{}').catch(() => {});
    else { const l = window.groups.get(who.uid)?.looks?.[m.from]; if (l) window.people.paint(s, l); }
    return s;
  }
  function paintChat() {
    let day = '';
    const first = !$('#msgs').children.length; // à l'ouverture, seul le panneau glisse
    const out = [];
    const low = first || $('#msgs').scrollHeight - $('#msgs').scrollTop - $('#msgs').clientHeight < 120;
    const li = (cls, text) => { const e = Object.assign(document.createElement('li'), { className: cls, textContent: text }); out.push(e); return e; };
    for (const m of msgs) {
      if (who?.group && window.Konvert.blocked?.has(m.from)) continue;
      const d = new Date(m.at);
      const l = d.toLocaleDateString(window.KV_LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
      if (l !== day) { li('day', (day = l)); }
      // Dans un groupe, chaque message montre qui parle
      const named = !!who?.group && m.from !== ses.uid;
      if (named) li('by', `@${m.by}`);
      const a = attached(m);
      const extra = a ? null : C.body(m, kit);
      const e = li(`${m.from === ses.uid ? 'mine' : ''}${a || extra ? ' att' : ''}${m.up !== undefined ? ' up' : ''}`, a || extra ? '' : m.text);
      if (!a && !extra) e.replaceChildren(C.words(m, ses.uid));
      if (C.calls(m, ses.uid)) e.classList.add('called');
      e.dataset.id = m.id;
      if (extra) e.append(extra);
      if (m.edited) e.append(ui.el('small', 'edited', t('modifié')));
      if (m.more?.re) e.prepend(C.quote(m, kit));
      if (a) { e.style.setProperty('--p', m.up || 0); e.append(bubble(m, a)); }
      if (named) { e.classList.add('named'); e.append(portraitOf(m)); }
      if (first) seen.add(m.id); else fresh(m.id, e);
      if (!a && !extra) e.addEventListener('click', () => ownMenu(m));
      else if (m.up === undefined) {
        const b = ui.button('mood', '', () => ownMenu(m));
        b.innerHTML = ui.ic('smile');
        b.setAttribute('aria-label', t('Réagir'));
        e.append(b);
      }
      const got = C.tally(marks, m.id, ses.uid);
      if (got.length) {
        e.classList.add('marked');
        const row = ui.el('span', 'marks');
        row.append(...got.map((x) => {
          const b = ui.button(x.mine ? 'mine' : '', '', () => react(m, x.mine ? '' : x.id));
          b.append(C.crowd(kit, x), String(x.who.length));
          b.setAttribute('aria-label', `${t(C.REACTIONS.find((r) => r[0] === x.id)[1])} ${x.who.length}`);
          b.addEventListener('click', (ev) => ev.stopPropagation());
          return b;
        }));
        e.append(row);
      }
      e.title = d.toLocaleTimeString(window.KV_LOCALE, { hour: '2-digit', minute: '2-digit' });
    }
    const was = $('#msgs').scrollTop;
    $('#msgs').replaceChildren(...out);
    if (low || msgs.at(-1)?.from === ses.uid) $('#msgs').scrollTop = 1e9; else $('#msgs').scrollTop = was;
  }
  // Toucher un de ses messages : le copier ou l'effacer pour les deux
  const wipe = (m) => async () => {
    const f = who;
    const parts = attached(m)?.parts || 0;
    if (parts) await commit(Array.from({ length: parts }, (_, i) => del(`parts/${m.id}-${i}`))).catch(() => {});
    await commit([del(`${room(f)}/messages/${m.id}`)]);
    if (m.more?.party && who === f && isPinned(m.id)) togglePin(m).catch(() => {});
    msgs = msgs.filter((x) => x !== m);
    if (who === f) paintChat();
  };
  function ownMenu(m) {
    if (m.up !== undefined) return;
    const a = attached(m);
    const mine = marks[ses.uid]?.[m.id];
    window.pages.sheet((box, close) => {
      const row = ui.el('div', 'moods');
      row.append(...C.REACTIONS.map(([id, label]) => {
        const b = ui.button('', '', () => { close(); return react(m, mine === id ? '' : id); });
        b.append(C.mood(kit, ses.uid, id));
        b.setAttribute('aria-label', t(label));
        b.setAttribute('aria-pressed', mine === id);
        return b;
      }));
      if (!m.more?.poll && !m.more?.party && !m.more?.game) box.append(row);
      const act = (label, fn, bad) => box.append(ui.button(`btn ghost${bad ? ' bad' : ''}`, t(label), async () => { close(); await fn(); }));
      act('Répondre', async () => setReply(m));
      if (!a && !m.more?.poll && !m.more?.party && !m.more?.emote && !m.more?.watch && !m.more?.game) {
        act('Copier', async () => { await navigator.clipboard.writeText(m.text); toast('Message copié'); });
        if (m.from === ses.uid) act('Modifier', async () => setReply(m, true));
      }
      if (a && !a.voice && window.play.canHear(a.name)) act('Écouter ensemble', () => window.play.queue(who, m, a));
      act(isPinned(m.id) ? 'Ne plus épingler' : 'Épingler', () => togglePin(m));
      if (canWipe(m)) act(who?.group ? 'Supprimer pour tout le monde' : 'Supprimer pour nous deux', wipe(m), true);
      box.append(ui.button('x', t('Fermer'), close));
    });
  }
  const canWipe = (m) => m.from === ses.uid || (!!who?.group && window.groups.get(who.uid)?.owner === ses.uid);
  // Chacun garde ses 60 dernières réactions dans sa propre fiche
  async function react(m, id) {
    const f = who;
    const old = marks[ses.uid]?.[m.id];
    const show1 = (x) => { marks = { ...marks, [ses.uid]: { ...marks[ses.uid], [m.id]: x } }; if (who === f) paintChat(); };
    show1(id);
    try {
      let l = [];
      try { l = JSON.parse((await get(`${room(f)}/marks/${ses.uid}`))?.list || '[]'); } catch (e) { if (e.status) throw e; }
      l = l.filter((x) => Array.isArray(x) && x[0] !== m.id);
      if (id) l.push([m.id, id]);
      await commit([put(`${room(f)}/marks/${ses.uid}`, { list: JSON.stringify(l.slice(-60)) }), { ...put(room(f), {}), updateMask: {}, updateTransforms: [{ fieldPath: 'mark', setToServerValue: 'REQUEST_TIME' }], currentDocument: { exists: true } }]);
      // L'autre joueur a quelque chose à voir
      if (/^g\d/.test(id) && !f.group) { const [a, b] = pair(ses.uid, f.uid).split('_'); await commit([{ ...put(room(f), { a, b, unreadFor: f.uid }), updateMask: { fieldPaths: ['a', 'b', 'unreadFor'] } }]); }
    } catch (e) { if (who === f) show1(old); toast(e.message); }
  }

  /* ---------- Message vocal ---------- */
  let rec = null;
  // Rien d'écrit : le micro. Du texte : l'envoi.
  const swap = () => { const on = !!$('#msg').value.trim() || $('#mic').hidden; $('#send').hidden = !on; $('#mic').classList.toggle('off', on); };
  $('#msg').addEventListener('input', () => {
    swap();
    if (!who || !$('#msg').value.trim() || Date.now() - typedAt < 4000 || shy() || !msgs.length || editing) return; // la fiche naît avec le premier message
    typedAt = Date.now();
    live(who, 'typing').catch(() => {});
  });
  const recShow = (on) => { $('#rec').hidden = !on; $('#f-msg').classList.toggle('rec', on); $('#rec-line').replaceChildren(); $('#rec-time').textContent = '0:00'; };
  function recDrop() { rec?.cancel?.(); if (rec) recShow(false); rec = null; }
  $('#mic').addEventListener('click', async () => {
    if (rec || !who) return;
    C.quiet();
    $('#msg').blur();
    const mine = rec = {};
    try {
      const r = await C.record((s, level) => {
        $('#rec-time').textContent = C.clock(s);
        const b = document.createElement('i');
        b.style.height = `${Math.round(12 + level * 88)}%`;
        $('#rec-line').append(b);
        while ($('#rec-line').children.length > 50) $('#rec-line').firstChild.remove();
        if (s >= C.MAX) toast('3 minutes, c’est le maximum. Tu peux l’envoyer.');
      });
      if (rec !== mine) return r.cancel();
      rec = r;
      recShow(true);
    } catch (e) {
      if (rec === mine) rec = null;
      toast(e.name === 'NotFoundError' ? 'Aucun micro trouvé' : 'Konvert n’a pas accès au micro. Autorise-le dans les réglages de ton appareil.');
    }
  });
  $('#rec-drop').addEventListener('click', recDrop);
  $('#rec-send').addEventListener('click', async () => {
    const f = who;
    const r = rec;
    if (!r?.stop || !f) return;
    rec = null;
    recShow(false);
    const v = await r.stop();
    if (v.short || !v.blob.size) return toast('Trop court : parle un peu plus longtemps');
    attach(f, new File([v.blob], `${t('Message vocal')}.m4a`, { type: v.blob.type }), { d: v.d, l: v.l });
  });
  $('#c-add').addEventListener('click', () => { if (who?.group) window.groups.invite(who.uid, true); });
  $('#chat .who').addEventListener('click', () => { if (who?.group) window.groups.page(who.uid); });
  $('#send').addEventListener('mousedown', (e) => e.preventDefault()); // le clavier reste ouvert quand on envoie
  busy($('#f-msg'), async () => {
    const f = who;
    const text = $('#msg').value.trim();
    if (!text) return;
    if (editing) {
      const m = editing;
      if (text !== m.text) {
        const now = (fieldPath) => [{ fieldPath, setToServerValue: 'REQUEST_TIME' }];
        const r = await commit([
          { ...put(`${room(f)}/messages/${m.id}`, { text }), updateMask: { fieldPaths: ['text'] }, updateTransforms: now('edited'), currentDocument: { exists: true } },
          { ...put(room(f), {}), updateMask: {}, updateTransforms: now('fixed'), currentDocument: { exists: true } },
        ]);
        Object.assign(m, { text, edited: r.commitTime });
      }
      if (who !== f) return;
      setReply(null);
      paintChat();
      return swap();
    }
    const at = C.named(text, members());
    await say(text, (replyTo || at) && { ...(replyTo && { re: { i: replyTo.id, u: replyTo.from, t: C.brief(full(replyTo), t) } }), ...(at && { at }) });
    $('#msg').value = '';
    typedAt = 0;
    if (who !== f) return;
    setReply(null);
    $('#msg').focus();
    swap();
  });
  // Un message, avec ce qu'il porte : réponse, sondage, émote ou invitation
  async function say(text, more) {
    const f = who;
    const id = newId();
    const at = await deliver(f, id, { text, ...(more && { more: JSON.stringify(more) }) });
    if (who !== f) return;
    const m = { id, from: ses.uid, text, at, more: C.more(more), fresh: !!more?.emote };
    msgs.push(m);
    paintChat();
    paintLive();
    return m;
  }
  async function closeChat(from = 0) {
    if (!who) return;
    leaveWatch();
    C.stop();
    asking.close();
    who = null;
    recDrop();
    C.quiet();
    document.body.classList.remove('chatting');
    clearTimeout(chatTimer);
    window.play.dock();
    $('#msg').blur();
    const c = $('#chat');
    c.style.transform = '';
    if (!still.matches) await c.animate([{ transform: `translateX(${from}px)` }, { transform: 'translateX(100%)' }], { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }).finished.catch(() => {});
    if (who) return; // rouverte entre-temps
    c.hidden = true;
    tick();
  }
  $('#back').addEventListener('click', () => closeChat());
  edge($('#chat'), closeChat);
  // Le clavier de l'iPhone passe par-dessus la page : la conversation prend la place qui reste
  let tall = 0;
  const fit = () => {
    const c = $('#chat');
    const h = visualViewport.height;
    const by = tall && !c.hidden ? h - tall : 0;
    tall = h;
    c.style.setProperty('--vh', `${h}px`);
    c.style.top = `${visualViewport.offsetTop}px`;
    // La case et les messages montent avec le clavier au lieu de sauter
    if (Math.abs(by) > 80 && !still.matches) for (const e of [$('#msgs'), $('#f-msg')]) {
      Object.assign(e.style, { transition: 'none', transform: `translateY(${-by}px)`, opacity: '' });
      requestAnimationFrame(() => requestAnimationFrame(() => Object.assign(e.style, { transition: 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)', transform: '' })));
    }
    if (by < -80) $('#msgs').scrollTop = 1e6;
  };
  // Safari fait défiler toute la page pour montrer la case : pendant un instant, on la lui montre tout en haut
  $('#msg').addEventListener('focus', () => {
    const f = $('#f-msg');
    f.style.transform = 'translateY(-200vh)';
    f.style.opacity = 0;
    requestAnimationFrame(() => { f.style.transform = f.style.opacity = ''; });
  });
  window.visualViewport?.addEventListener('resize', fit);
  window.visualViewport?.addEventListener('scroll', fit);

  // Un lien d'ami ouvert dans Safari : gardé le temps de se connecter
  const added = /^#add=([a-z0-9._]{3,24})$/.exec(location.hash)?.[1];
  if (added) { sessionStorage.konvertAdd = added; history.replaceState(null, '', '/app'); }

  /* ---------- Démarrage ---------- */
  function start() {
    $('#install').hidden = $('#auth').hidden = true;
    $('#app').hidden = false;
    paintMe();
    // Un raccourci de l'iPhone peut ouvrir /app?url=… avec le lien déjà en place
    const u = new URLSearchParams(location.search).get('url');
    if (/^https?:\/\//.test(u || '')) { $('#url').value = u; filled(); history.replaceState(null, '', '/app'); }
    show('dl');
    window.pings.refresh(token);
    navigator.clearAppBadge?.().catch(() => {});
    const o = new URLSearchParams(location.search).get('open');
    if (o) { history.replaceState(null, '', '/app'); goTo(o); }
    fire('start');
  }
  function paintMe() {
    const p = ses.me;
    face($('#me-av'), p.name || p.pseudo, photoOf(p.avatar));
    $('#me-name').textContent = p.name || p.pseudo;
    $('#me-pseudo').textContent = `@${p.pseudo}`;
    $('#me-bio').textContent = p.bio || '';
  }
  window.konvertGo = (o) => { if (ses) goTo(o); }; // un toucher sur la Dynamic Island, dans l'app iPhone
  // Une notification touchée ouvre le bon endroit : les téléchargements, les amis ou une discussion
  async function goTo(o) {
    await window.pages.closeAll();
    if (o.startsWith('add:')) { await closeChat(); return window.play.ask(o.slice(4)); }
    if (o === 'dl' || o === 'fr') { await closeChat(); return show(o); }
    if (who?.uid === o) return loadChat(true);
    if (!pals.length) await loadFriends().catch(() => {});
    const f = o.startsWith('g-') ? window.groups.room(o) : pals.find((x) => x.uid === o);
    show('fr');
    if (f) openChat(f);
  }
  navigator.serviceWorker?.addEventListener('message', (e) => { if (ses && e.data?.open) goTo(e.data.open); });
  async function ringMe(on) {
    try {
      await (on ? window.pings.enable(token) : window.pings.disable(token));
      toast(on ? 'Notifications activées' : 'Notifications coupées');
    } catch (e) { toast(e.message); }
    fire('pings');
  }
  $('#tell-yes').addEventListener('click', () => { $('#tell').hidden = true; ringMe(true); });
  $('#tell-no').addEventListener('click', () => { $('#tell').hidden = true; localStorage.konvertLater = '1'; });
  window.Konvert = { AUTH, KEY, shows: (id) => links.some((l) => l.id === id), $, t, toast, wait, size, fresh, row, busy, face, photo, photoOf, ask, token, get, put, del, commit, find, plain, enc, pair, BASE, NAME, on, fire, keep, save, typeOf, newId, menu, show, tick, paintMe, loadFriends, addFriend, accept, attach, say, peek, swapText, live, paintBanner, leaveWatch, soundOf, openChat, closeChat, read, ringMe, get who() { return who; }, signOut, pseudoOf, pseudoFree, quick, where, get ses() { return ses; }, get pals() { return pals; }, get asks() { return wanted; }, get song() { return song; }, attached, look, mediaOf, asked: (path, q) => token().then((k) => ask(`${BASE}/${path}:runQuery`, { structuredQuery: q }, 'POST', k)), get view() { return view; }, looks };
  // Les autres fichiers sont chargés après celui-ci : on démarre quand tout est là
  addEventListener('DOMContentLoaded', () => {
    const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    if (ses) start();
    else if (!installed && /iPhone|iPad|Android/.test(navigator.userAgent)) $('#install').hidden = false;
    else $('#auth').hidden = false;
    // Avant l'installation : la couleur choisie ici est celle de l'icône
    $('#tones').append(...Object.entries({ lime: 'Citron', orange: 'Orange', pink: 'Rose', violet: 'Violet', blue: 'Bleu', mint: 'Menthe' }).map(([id, name]) => {
      const b = Object.assign(document.createElement('button'), { type: 'button' });
      b.append(Object.assign(document.createElement('img'), { src: `/app/icon${id === 'lime' ? '' : `-${id}`}.png`, alt: t(name) }));
      const mark = () => b.setAttribute('aria-pressed', (localStorage.konvertAccent || 'lime') === id);
      b.addEventListener('click', () => { localStorage.konvertAccent = id; window.tint(id); for (const x of $('#tones').children) x.setAttribute('aria-pressed', x === b); });
      mark();
      return b;
    }));
    $('#skip').addEventListener('click', () => { $('#install').hidden = true; $('#auth').hidden = false; });
    if ('serviceWorker' in navigator && !X.store) navigator.serviceWorker.register('/app/sw.js', { scope: '/app' });
  });
})();
