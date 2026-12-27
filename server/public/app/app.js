// Konvert sur téléphone, sans boutique d'apps : liens envoyés à son ordinateur, conversions sur place, amis et messages.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const lang = ['en', 'de'].indexOf(navigator.language.slice(0, 2));
  const fr = navigator.language.startsWith('fr');
  const t = (s) => (fr ? s : window.TEXTS[s]?.[lang < 0 ? 0 : lang] || s);
  document.documentElement.lang = fr ? 'fr' : lang === 1 ? 'de' : 'en';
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
  const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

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
    const e = new Error(/INVALID_LOGIN|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL/.test(code) ? 'Mail ou mot de passe incorrect' : /TOO_MANY/.test(code) ? 'Trop d’essais. Attends quelques minutes.' : window.TEXTS[code] ? code : 'Le serveur ne répond pas. Réessaie dans un moment.');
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
  const str = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { stringValue: String(v) }]));
  const plain = (d) => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, v.stringValue ?? v.timestampValue ?? ''])) });
  const get = async (p) => ask(`${BASE}/${enc(p)}`, null, 'GET', await token()).then(plain, (e) => { if (e.status === 404) return null; throw e; });
  const commit = async (writes) => ask(`${BASE}:commit`, { writes }, 'POST', await token());
  const put = (p, o, more) => ({ update: { name: `${NAME}/${p}`, fields: str(o) }, ...more });
  const del = (p) => ({ delete: `${NAME}/${p}` });
  const find = async (from, field, value) => {
    const rows = await ask(`${BASE}:runQuery`, { structuredQuery: { from: [{ collectionId: from }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } }, limit: 200 } }, 'POST', await token());
    return rows.filter((r) => r.document).map((r) => plain(r.document));
  };
  const pair = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  async function enter(r) {
    // L'identifiant est dans le jeton
    const part = JSON.parse(atob(r.idToken.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
    ses = { uid: r.localId || part.user_id || part.sub, id: r.idToken, refresh: r.refreshToken, until: Date.now() + (r.expiresIn - 60) * 1000 };
    ses.me = await get(`users/${ses.uid}`);
    if (!ses.me?.pseudo) { ses = null; throw new Error('Finis de créer ton profil dans Konvert sur ton ordinateur'); }
    delete ses.me.birthdate; // pas besoin ici
    keep();
    navigator.storage?.persist?.();
    start();
  }
  function signOut() {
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
  for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => { for (const f of ['f-code', 'f-in']) $(`#${f}`).hidden = f !== b.dataset.go; });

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
  }
  for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => show(b.dataset.v));
  const face = (el, name, photo) => { el.textContent = photo ? '' : (name || '?')[0].toUpperCase(); el.style.backgroundImage = photo ? `url("${photo}")` : ''; };
  const photoOf = (a) => (/^data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+$/.test(a || '') ? a : '');
  function row(title, sub, buttons = [], av) {
    const li = document.createElement('li');
    if (av) li.append(Object.assign(document.createElement('span'), { className: 'av' }));
    if (av) face(li.firstChild, title.replace('@', ''));
    const d = document.createElement('div');
    d.append(Object.assign(document.createElement('b'), { textContent: title }), Object.assign(document.createElement('span'), { textContent: sub }));
    li.append(d);
    for (const [label, cls, fn] of buttons) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: t(label) });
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
    if (now || !document.hidden) {
      try {
        if (view === 'dl') await loadLinks();
        if (view === 'fr' && !who) await loadFriends();
        else if (!who) $('#dot').hidden = !(await find('chats', 'unreadFor', ses.uid)).length;
      } catch { /* on réessaie au prochain tour */ }
    }
    if (mine !== turn) return;
    const active = view === 'dl' && links.some((l) => ['new', 'taken', 'done'].includes(l.state));
    timer = setTimeout(() => tick(), active ? 4000 : 15000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  /* ---------- Liens envoyés à l'ordinateur ---------- */
  let links = [];
  const got = new Map(); // fichiers arrivés, gardés tant que l'app est ouverte
  const moving = new Map();
  async function loadLinks() {
    links = (await find('remote', 'uid', ses.uid)).sort((a, b) => b.at - a.at);
    paintLinks();
  }
  function paintLinks() {
    $('#links-none').hidden = links.length > 0;
    $('#links').replaceChildren(...links.map((l) => {
      const m = moving.get(l.id);
      const file = got.get(l.id);
      const late = l.state === 'new' && Date.now() - l.at > 60000;
      const sub = m ? m.text : file ? `${t('Bien reçu')} · ${size(file.size)}`
        : l.state === 'error' ? t(l.error) : late ? t('Ton ordinateur ne répond pas. Vérifie que Konvert est ouvert.')
          : l.state === 'new' ? t('En attente de ton ordinateur') : l.state === 'taken' ? `${t('Ton ordinateur télécharge')}${l.percent ? ` · ${l.percent} %` : '…'}`
            : `${t('Prêt')} · ${size(+l.size)}`;
      const acts = [];
      if (file) acts.push(['Enregistrer', 'btn sm', () => save(file)]);
      else if (!m && ['done', 'want', 'go'].includes(l.state)) acts.push(['Recevoir', 'btn sm', () => receive(l)]);
      if (!m) acts.push(['Supprimer', 'x', async () => { await commit([del(`remote/${l.id}`)]); got.delete(l.id); links = links.filter((x) => x !== l); paintLinks(); }]);
      const li = row(l.name || l.url.replace(/^https?:\/\/(www\.)?/, ''), sub, acts);
      const s = $('span', li);
      if (l.state === 'error' || late) s.classList.add('wrap');
      s.classList.toggle('bad', l.state === 'error');
      const bar = document.createElement('i');
      bar.style.setProperty('--p', m ? m.p : l.state === 'taken' ? (l.percent || 0) / 100 : 0);
      li.append(bar);
      return fresh(l.id, li);
    }));
  }
  busy($('#f-link'), async () => {
    const url = $('#url').value.match(/https?:\/\/\S+/)?.[0];
    if (!url || url.length > 2000) throw new Error('Ce n’est pas un lien');
    const id = crypto.randomUUID().replaceAll('-', '');
    await commit([put(`remote/${id}`, { uid: ses.uid, url, format: $('#fmt [aria-checked="true"]').dataset.f, state: 'new', at: Date.now() }, { currentDocument: { exists: false } })]);
    $('#url').value = '';
    $('#url').blur();
    tick();
  });
  function choose(box) {
    const g = window.glide(box);
    box.addEventListener('click', (e) => {
      const on = e.target.closest('button');
      if (on) for (const b of box.querySelectorAll('button')) b.setAttribute('aria-checked', b === on);
      g.sync();
    });
    return g;
  }
  choose($('#fmt'));
  const kinds = choose($('#cv-to'));
  $('#paste').addEventListener('click', async () => {
    try { $('#url').value = await navigator.clipboard.readText(); } catch { $('#url').focus(); toast('Colle le lien dans la case'); }
  });

  // Le fichier vient directement de l'ordinateur ; la base ne sert qu'à se mettre d'accord
  async function receive(l) {
    const m = { text: t('Connexion à ton ordinateur…'), p: 0 };
    moving.set(l.id, m);
    paintLinks();
    const pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] });
    let lock;
    try {
      lock = await navigator.wakeLock?.request('screen').catch(() => null);
      const dc = pc.createDataChannel('konvert', { ordered: true });
      dc.binaryType = 'arraybuffer';
      const done = new Promise((res, rej) => {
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
          if (Date.now() - paint > 250 && info) { paint = Date.now(); m.p = n / info.size; m.text = `${Math.floor(m.p * 100)} % · ${t('Garde Konvert ouvert')}`; paintLinks(); }
        };
      });
      done.catch(() => {});
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((r) => { if (pc.iceGatheringState === 'complete') return r(); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && r(); setTimeout(r, 5000); });
      await commit([{ ...put(`remote/${l.id}`, { state: 'want', offer: pc.localDescription.sdp, answer: '' }), updateMask: { fieldPaths: ['state', 'offer', 'answer'] }, currentDocument: { exists: true } }]);
      for (let i = 0; ; i++) {
        if (i > 20) throw new Error('Ton ordinateur ne répond pas. Vérifie que Konvert est ouvert.');
        await wait(2000);
        const d = await get(`remote/${l.id}`);
        if (d?.state === 'error') throw new Error(d.error);
        if (d?.state === 'go' && d.answer) { await pc.setRemoteDescription({ type: 'answer', sdp: d.answer }); break; }
      }
      await Promise.race([new Promise((r) => { if (dc.readyState === 'open') r(); dc.onopen = r; }), wait(25000).then(() => { throw new Error('Connexion directe impossible. Mets les deux sur le même Wi-Fi.'); })]);
      got.set(l.id, await done);
    } catch (e) { toast(e.message); }
    await wait(300); // le temps que la confirmation parte
    pc.close();
    lock?.release?.();
    moving.delete(l.id);
    paintLinks();
  }
  const typeOf = (n) => ({ mp4: 'video/mp4', mov: 'video/quicktime', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', jpg: 'image/jpeg', png: 'image/png' })[n.split('.').pop().toLowerCase()] || 'application/octet-stream';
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
    } catch (err) { toast(err.said ? err.message : 'Ce format n’est pas lisible par ton téléphone'); }
    b.disabled = false;
    b.textContent = t('Convertir');
  });
  $('#cv-save').addEventListener('click', () => save(result).catch((e) => toast(e.message)));

  /* ---------- Amis et messages ---------- */
  const looks = new Map();
  async function loadFriends() {
    const me = ses.uid;
    const [a, b, asks, unread] = await Promise.all([find('friends', 'a', me), find('friends', 'b', me), find('requests', 'to', me), find('chats', 'unreadFor', me)]);
    const list = [...a.map((d) => ({ uid: d.b, pseudo: d.pb })), ...b.map((d) => ({ uid: d.a, pseudo: d.pa }))].sort((x, y) => x.pseudo.localeCompare(y.pseudo));
    await Promise.all(list.filter((f) => !looks.has(f.uid)).map(async (f) => looks.set(f.uid, (await get(`looks/${f.uid}`).catch(() => null)) || {})));
    const wrote = new Set(unread.map((c) => (c.a === me ? c.b : c.a)));
    $('#dot').hidden = !wrote.size && !asks.length;
    $('#fr-none').hidden = list.length + asks.length > 0;
    $('#asks').replaceChildren(...asks.map((r) => fresh(`ask-${r.from}`, row(`@${r.fromPseudo}`, t('Veut être ton ami'), [
      ['Accepter', 'btn sm', async () => {
        const [x, y] = me < r.from ? [me, r.from] : [r.from, me];
        const name = { [me]: ses.me.pseudo, [r.from]: r.fromPseudo };
        await commit([put(`friends/${x}_${y}`, { a: x, b: y, pa: name[x], pb: name[y], at: Date.now() }), del(`requests/${r.from}_${me}`)]);
        loadFriends();
      }],
      ['Refuser', 'x', async () => { await commit([del(`requests/${r.from}_${me}`)]); loadFriends(); }],
    ], true))));
    $('#friends').replaceChildren(...list.map((f) => fresh(f.uid, row(`@${f.pseudo}`, wrote.has(f.uid) ? t('Nouveau message') : `${t('Niveau')} ${looks.get(f.uid).level || 1}`, [['Écris un message', 'btn sm ghost', () => openChat(f)]], true))));
    for (const b of $('#friends').querySelectorAll('.btn')) b.innerHTML = '<svg class="ic"><use href="#i-send"/></svg>', b.setAttribute('aria-label', t('Écris un message'));
  }
  busy($('#f-add'), async () => {
    const p = $('#pseudo').value.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{3,24}$/.test(p)) throw new Error('Personne n’a ce pseudo');
    const o = await get(`usernames/${p}`);
    if (!o?.uid) throw new Error('Personne n’a ce pseudo');
    if (o.uid === ses.uid) throw new Error('C’est toi !');
    if (await get(`requests/${ses.uid}_${o.uid}`).catch(() => null)) throw new Error('Déjà fait');
    try {
      await commit([put(`requests/${ses.uid}_${o.uid}`, { from: ses.uid, to: o.uid, fromPseudo: ses.me.pseudo, toPseudo: p, at: Date.now() })]);
    } catch (e) { throw e.status === 403 ? new Error('Tu ne peux pas ajouter cette personne') : e; }
    $('#pseudo').value = '';
    toast('Demande envoyée');
  });

  let who = null;
  let msgs = [];
  let chatTimer = 0;
  async function openChat(f) {
    who = f;
    msgs = [];
    $('#c-who').textContent = `@${f.pseudo}`;
    $('#c-bio').textContent = '';
    face($('#c-av'), f.pseudo);
    $('#msgs').replaceChildren();
    $('#chat').hidden = false;
    slide($('#chat'), [{ transform: 'translateX(100%)' }, { transform: 'none' }], 420);
    get(`cards/${f.uid}`).then((c) => { if (who === f && c) { $('#c-bio').textContent = c.bio || c.name; face($('#c-av'), f.pseudo, photoOf(c.avatar)); } }, () => {});
    loadChat(true);
  }
  async function loadChat(first) {
    clearTimeout(chatTimer);
    const f = who;
    if (!f) return;
    try {
      if (first || !document.hidden) {
        const c = pair(ses.uid, f.uid);
        const flag = await get(`chats/${c}`);
        const waiting = flag?.unreadFor === ses.uid;
        // Marqué lu avant de lire : un message arrivé entre-temps sera signalé à nouveau
        if (waiting) await commit([put(`chats/${c}`, { a: flag.a, b: flag.b, unreadFor: '' })]);
        if ((waiting || first) && flag) {
          const r = await ask(`${BASE}/${enc(`chats/${c}`)}/messages?pageSize=${first ? 60 : 20}&orderBy=at%20desc`, null, 'GET', await token());
          if (who !== f) return;
          const known = new Set(msgs.map((m) => m.id));
          msgs = [...msgs, ...(r.documents || []).map(plain).filter((m) => !known.has(m.id))].sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
          paintChat();
        }
      }
    } catch (e) { if (first) toast(e.message); }
    if (who === f) chatTimer = setTimeout(loadChat, 4000);
  }
  function paintChat() {
    let day = '';
    const first = !$('#msgs').children.length; // à l'ouverture, seul le panneau glisse
    const out = [];
    const li = (cls, text) => { const e = Object.assign(document.createElement('li'), { className: cls, textContent: text }); out.push(e); return e; };
    for (const m of msgs) {
      const d = new Date(m.at);
      const l = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
      if (l !== day) li('day', (day = l));
      const e = li(m.from === ses.uid ? 'mine' : '', m.text);
      if (first) seen.add(m.id); else fresh(m.id, e);
      e.title = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    }
    $('#msgs').replaceChildren(...out);
    $('#msgs').scrollTop = 1e9;
  }
  $('#f-msg .btn').addEventListener('mousedown', (e) => e.preventDefault()); // le clavier reste ouvert quand on envoie
  busy($('#f-msg'), async () => {
    const f = who;
    const text = $('#msg').value.trim();
    if (!text) return;
    const c = pair(ses.uid, f.uid);
    const [a, b] = c.split('_');
    const id = crypto.randomUUID().replaceAll('-', '');
    try {
      const r = await commit([
        put(`chats/${c}/messages/${id}`, { from: ses.uid, text }, { currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }),
        put(`chats/${c}`, { a, b, unreadFor: f.uid }),
      ]);
      $('#msg').value = '';
      if (who !== f) return;
      msgs.push({ id, from: ses.uid, text, at: r.writeResults[0].transformResults[0].timestampValue });
      paintChat();
      $('#msg').focus();
    } catch (e) { throw e.status === 403 ? new Error('Vous n’êtes plus amis') : e; }
  });
  async function closeChat(from = 0) {
    if (!who) return;
    who = null;
    clearTimeout(chatTimer);
    $('#msg').blur();
    const c = $('#chat');
    c.style.transform = '';
    if (!still.matches) await c.animate([{ transform: `translateX(${from}px)` }, { transform: 'translateX(100%)' }], { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }).finished.catch(() => {});
    if (who) return; // rouverte entre-temps
    c.hidden = true;
    tick();
  }
  $('#back').addEventListener('click', () => closeChat());
  // Glisser depuis le bord gauche ferme la conversation, comme dans les apps de l'iPhone
  let pull = null;
  $('#chat').addEventListener('touchstart', (e) => { const p = e.touches[0]; pull = navigator.standalone && e.touches.length === 1 && p.clientX < 28 ? { x: p.clientX, t: e.timeStamp, d: 0 } : null; }, { passive: true });
  $('#chat').addEventListener('touchmove', (e) => {
    if (!pull) return;
    e.preventDefault();
    pull.d = Math.max(0, e.touches[0].clientX - pull.x);
    $('#chat').style.transform = `translateX(${pull.d}px)`;
  }, { passive: false });
  for (const n of ['touchend', 'touchcancel']) $('#chat').addEventListener(n, (e) => {
    if (!pull) return;
    const { d, t: t0 } = pull;
    pull = null;
    if (n === 'touchend' && (d > innerWidth * 0.35 || (d > 40 && d / (e.timeStamp - t0) > 0.5))) return closeChat(d);
    $('#chat').style.transform = '';
    if (d) slide($('#chat'), [{ transform: `translateX(${d}px)` }, { transform: 'none' }], 260);
  });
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

  /* ---------- Démarrage ---------- */
  $('#out').addEventListener('click', signOut);
  function start() {
    $('#install').hidden = $('#auth').hidden = true;
    $('#app').hidden = false;
    const p = ses.me;
    face($('#me-av'), p.name || p.pseudo, photoOf(p.avatar));
    $('#me-name').textContent = p.name || p.pseudo;
    $('#me-pseudo').textContent = `@${p.pseudo}`;
    $('#me-bio').textContent = p.bio || '';
    // Un raccourci de l'iPhone peut ouvrir /app?url=… avec le lien déjà en place
    const u = new URLSearchParams(location.search).get('url');
    if (/^https?:\/\//.test(u || '')) { $('#url').value = u; history.replaceState(null, '', '/app'); }
    show('dl');
  }
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (ses) start();
  else if (!installed && /iPhone|iPad|Android/.test(navigator.userAgent)) $('#install').hidden = false;
  else $('#auth').hidden = false;
  $('#skip').addEventListener('click', () => { $('#install').hidden = true; $('#auth').hidden = false; });
  if ('serviceWorker' in navigator && !X.store) navigator.serviceWorker.register('/app/sw.js', { scope: '/app' });
})();
