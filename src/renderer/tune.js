// Écouter ensemble : la même musique au même moment, avec une file où chacun ajoute ses sons.
// Les sons sont envoyés dans la discussion : personne n'a besoin de les avoir déjà.
// La fiche de la discussion garde { file, numéro, lecture, position } et l'heure du serveur à laquelle c'était vrai.
(() => {
  const HERE = 45000;
  const MAX = 20;
  const QUIET = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
  const SOUND = /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i;
  const clock = (s) => { const n = Math.max(0, Math.floor(s || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  // Écrit par quelqu'un d'autre : rien d'inconnu ne passe
  function parse(text) {
    let w = null;
    try { w = JSON.parse(text || 'null'); } catch { /* illisible */ }
    const q = (Array.isArray(w?.q) ? w.q : []).filter((x) => /^[a-f0-9]{32}$/.test(x?.i) && x.p >= 1 && x.p <= 17 && x.s > 0 && x.s <= 1e7)
      .slice(0, MAX).map((x) => ({ i: x.i, n: String(x.n || '').slice(0, 80), s: Math.floor(x.s), p: Math.floor(x.p), u: String(x.u || '').slice(0, 128) }));
    if (!q.length) return null;
    return { q, k: Math.min(q.length - 1, Math.max(0, Math.floor(w.k) || 0)), play: w.play === true, pos: Math.min(36000, Math.max(0, Number(w.pos) || 0)) };
  }
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (tag === 'button') e.type = 'button'; if (text !== undefined) { e.textContent = text; e.setAttribute('translate', 'no'); } return e; };
  const title = (n) => n.replace(/\.[^.]+$/, '');

  // d : { t, icon, me(), nameOf(uid, salon), peek(id), swap(id, avant, après), alive(id), load(son) → adresse, more(salon), fail(texte), moved() }
  function create(d) {
    const { t } = d;
    const box = el('div', 'tn');
    box.setAttribute('role', 'region');
    box.hidden = true;
    box.setAttribute('aria-label', t('Écouter ensemble'));
    box.innerHTML = `<div class="tn-top"><button class="tn-play" type="button"></button><div class="tn-now"><b translate="no"></b><small translate="no"></small></div><button class="tn-next" type="button">${d.icon('play')}</button><button class="tn-more" type="button" aria-expanded="false"></button><button class="tn-x" type="button">${d.icon('x')}</button></div>
      <div class="tn-line"><input type="range" min="0" max="1" step="0.1" value="0"><time translate="no"></time></div><div class="tn-list" hidden><ol></ol><button class="btn sm ghost" type="button"></button></div>`;
    const $ = (s) => box.querySelector(s);
    const [play, name, sub, next, more, quit, seek, time, list, rows, add] = ['.tn-play', '.tn-now b', '.tn-now small', '.tn-next', '.tn-more', '.tn-x', '.tn-line input', '.tn-line time', '.tn-list', '.tn-list ol', '.tn-list .btn'].map($);
    next.setAttribute('aria-label', t('Son suivant'));
    quit.setAttribute('aria-label', t('Arrêter d’écouter'));
    more.setAttribute('aria-label', t('File d’attente'));
    seek.setAttribute('aria-label', t('Avancer dans le son'));
    add.textContent = t('Ajouter un son');
    const audio = new Audio();
    audio.preload = 'auto';
    let room = null; // { uid, pseudo, group }
    let raw = '';
    let s = null;
    let at = 0;
    let ears = {};
    let off = 0;
    let loaded = '';
    let drag = false;
    let blocked = false;
    let busy = 0;
    let beat = 0;
    let poll = 0;
    let lastAlive = 0;
    const now = () => Date.now() + off;
    const learn = (r, from) => { const x = Date.parse(r?.now); if (x) off = x - (from + Date.now()) / 2; };
    const length = () => (Number.isFinite(audio.duration) && loaded === s?.q[s.k]?.i ? audio.duration : 0);
    const target = () => (!s ? 0 : Math.min(length() || Infinity, s.play ? s.pos + Math.max(0, now() - at) / 1000 : s.pos));

    // Change la file à partir de ce qu'elle est vraiment ; recommence si quelqu'un vient d'y toucher
    async function change(r, was, fn) {
      let old = was;
      busy += 1;
      try {
        for (let i = 0; i < 6; i++) {
          const n = fn(parse(old));
          if (n === undefined) return null;
          const text = n ? JSON.stringify(n) : '';
          const from = Date.now();
          const a = await d.swap(r.uid, old, text);
          if (a?.error) throw new Error(a.error);
          if (a?.ok) { learn(a, from); if (room?.uid === r.uid) take(text, a.at); return n; }
          old = a?.text || '';
        }
        throw new Error('La discussion vient de changer, réessaie');
      } catch (e) { d.fail(e.message); return null; } finally { busy -= 1; }
    }
    const act = (fn) => { if (room) return change(room, raw, fn); };
    function take(text, when) {
      const x = Date.parse(when) || 0;
      if (x < at) return;
      raw = text || '';
      at = x;
      s = parse(raw);
      if (!s) { if (room) stop(); return; }
      load();
      draw();
    }
    async function load() {
      const x = s?.q[s.k];
      if (!x || loaded === x.i) return sync();
      loaded = x.i;
      sub.textContent = t('Chargement…');
      try {
        const url = await d.load(x);
        if (loaded !== x.i) return;
        audio.src = url;
        audio.load();
      } catch (e) {
        if (loaded !== x.i) return;
        d.fail(e.message);
        // Le son n'est plus là : on passe au suivant pour tout le monde
        skip(x.i);
      }
    }
    const skip = (id) => act((n) => {
      if (!n || n.q[n.k].i !== id) return undefined; // quelqu'un l'a déjà fait
      return n.k + 1 < n.q.length ? { ...n, k: n.k + 1, play: true, pos: 0 } : { ...n, play: false, pos: 0 };
    });
    function sync() {
      if (!s) return;
      if (Date.now() - lastAlive > 20000 && room) { lastAlive = Date.now(); const from = Date.now(); d.alive(room.uid).then((r) => learn(r, from), () => {}); }
      if (loaded === s.q[s.k].i && audio.readyState >= 1 && !audio.seeking) {
        const to = target();
        const gap = audio.currentTime - to;
        if (s.play && to >= length() - 0.15 && !busy) skip(loaded);
        else if (s.play) {
          if (Math.abs(gap) > 0.6) audio.currentTime = to;
          audio.playbackRate = Math.abs(gap) > 0.6 || Math.abs(gap) < 0.08 ? 1 : gap > 0 ? 0.97 : 1.03;
          if (audio.paused && !blocked) audio.play().catch((e) => { if (e.name === 'NotAllowedError') { blocked = true; draw(); } });
        } else {
          if (!audio.paused) audio.pause();
          if (Math.abs(gap) > 0.2) audio.currentTime = to;
        }
      }
      line();
    }
    function line() {
      const x = drag ? Number(seek.value) : length() ? audio.currentTime : 0;
      seek.max = length() || 1;
      if (!drag) seek.value = x;
      time.textContent = `${clock(x)} / ${clock(length())}`;
    }
    const people = (e) => Object.entries(e || {}).filter(([u, x]) => u !== d.me() && now() - Date.parse(x) < HERE).map(([u]) => u);
    function draw() {
      if (!s || !room) return;
      const x = s.q[s.k];
      const on = s.play && !blocked;
      name.textContent = title(x.n);
      play.innerHTML = d.icon(on ? 'pause' : 'play');
      play.setAttribute('aria-label', t(blocked ? 'Appuie pour écouter' : on ? 'Mettre en pause pour tout le monde' : 'Lancer pour tout le monde'));
      const l = people(ears);
      sub.textContent = blocked ? t('Appuie pour écouter') : l.length ? t(`Avec ${l.map((u) => d.nameOf(u, room)).join(', ')}`) : t('En attente des autres…');
      next.disabled = s.k + 1 >= s.q.length;
      more.textContent = `${s.k + 1}/${s.q.length}`;
      rows.replaceChildren(...s.q.map((y, i) => {
        const li = el('li', i === s.k ? 'on' : i < s.k ? 'past' : '');
        const b = el('button', 'tn-go');
        b.append(el('b', '', title(y.n)), el('small', '', d.nameOf(y.u, room)));
        b.addEventListener('click', () => act((n) => { const k = n?.q.findIndex((z) => z.i === y.i); return k >= 0 ? { ...n, k, play: true, pos: 0 } : undefined; }));
        li.append(b);
        if (i !== s.k) {
          const r = el('button', 'tn-del');
          r.innerHTML = d.icon('x');
          r.setAttribute('aria-label', t('Retirer de la file'));
          r.addEventListener('click', () => act((n) => { const k = n?.q.findIndex((z) => z.i === y.i); return k >= 0 && k !== n.k ? { ...n, q: n.q.filter((z) => z.i !== y.i), k: n.k - (k < n.k ? 1 : 0), pos: target() } : undefined; }));
          li.append(r);
        }
        return li;
      }));
      line();
    }
    async function look() {
      clearTimeout(poll);
      const r = room;
      if (!r) return;
      const v = await d.peek(r.uid).catch(() => null);
      if (room !== r) return;
      if (v?.gone) return stop();
      if (v?.tune) api.update(r.uid, v.tune);
      if (room === r) poll = setTimeout(look, 3000);
    }
    function stop() {
      clearInterval(beat);
      clearTimeout(poll);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      [room, s, raw, at, ears, loaded, blocked] = [null, null, '', 0, {}, '', false];
      list.hidden = true;
      box.hidden = true;
      d.moved();
    }
    play.addEventListener('click', () => {
      if (blocked) { blocked = false; audio.play().then(sync, () => { blocked = true; }).finally(draw); return; }
      act((n) => n && { ...n, play: !n.play, pos: target() >= length() - 0.2 ? 0 : target() });
    });
    next.addEventListener('click', () => { if (s) skip(s.q[s.k].i); });
    more.addEventListener('click', () => { list.hidden = !list.hidden; more.setAttribute('aria-expanded', !list.hidden); });
    seek.addEventListener('input', () => { drag = true; line(); });
    seek.addEventListener('change', () => { drag = false; const pos = Number(seek.value); act((n) => n && { ...n, pos }); });
    add.addEventListener('click', () => d.more(room));
    quit.addEventListener('click', () => api.leave());
    audio.addEventListener('ended', () => { if (loaded && s?.play && audio.src !== QUIET) skip(loaded); });

    audio.addEventListener('error', () => { if (room && loaded && audio.src !== QUIET) d.fail('Cet appareil ne sait pas lire ce son'); });
    const api = {
      box, people, parse,
      get room() { return room; },
      // À appeler pendant le toucher : le téléphone n'accepte de jouer qu'à ce moment-là
      join(r, tune) {
        if (room && room.uid !== r.uid) api.leave();
        if (!room) { audio.src = QUIET; audio.play().catch(() => {}); }
        room = r;
        lastAlive = 0;
        box.hidden = false;
        clearInterval(beat);
        beat = setInterval(sync, 400);
        if (tune) api.update(r.uid, tune);
        d.moved();
        look();
      },
      // Ce que dit la fiche de la discussion
      update(uid, v) {
        if (room?.uid !== uid) return;
        ears = v.ears || {};
        if (!busy && v.text !== raw) take(v.text, v.at); else if (s) draw();
      },
      // Ajoute un son déjà envoyé dans la discussion. Le premier lance la musique.
      async add(r, tune, x) {
        const item = { ...x, n: x.n.slice(0, 80), u: d.me() };
        const mine = room?.uid === r.uid;
        if (!room) { audio.src = QUIET; audio.play().catch(() => {}); } // pendant le toucher, voir join
        const n = await change(r, mine ? raw : tune?.text || '', (o) => {
          if (!o) return { q: [item], k: 0, play: true, pos: 0 };
          let { q, k } = o;
          if (q.length >= MAX) { if (!k) return undefined; q = q.slice(1); k -= 1; } // les sons déjà passés laissent la place
          const done = !o.play && !o.pos && k === q.length - 1;
          return done ? { q: [...q, item], k: q.length, play: true, pos: 0 } : { ...o, q: [...q, item], k, pos: mine ? target() : o.play ? o.pos + Math.max(0, now() - Date.parse(tune?.at || 0)) / 1000 : o.pos };
        });
        if (n && !mine) api.join(r);
        return !!n;
      },
      leave() {
        const r = room;
        if (!r) return;
        const alone = !people(ears).length;
        const was = raw;
        stop();
        if (alone) d.swap(r.uid, was, '').catch(() => {});
      },
    };
    return api;
  }
  window.KTune = { create, parse, SOUND, title };
})();
