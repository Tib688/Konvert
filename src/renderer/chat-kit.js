// Messages vocaux et réactions : la même mécanique sur l'ordinateur et sur le téléphone. Chacun garde son allure.
(() => {
  const HOME = new URL('img/react/', document.currentScript.src).href;
  const REACTIONS = [['love', 'J’adore'], ['haha', 'Trop drôle'], ['wow', 'Étonnant'], ['cool', 'La classe'], ['party', 'Bravo'], ['sad', 'Triste']];
  const MAX = 180; // secondes
  const BARS = 32;
  const face = (id) => `${HOME}${id}.webp`;
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  // Les réactions d'un message : la plus choisie d'abord. marks : { personne : { message : réaction } }
  function tally(marks, mid, me) {
    const out = new Map();
    for (const [uid, list] of Object.entries(marks || {})) {
      const id = list?.[mid];
      if (!REACTIONS.some((r) => r[0] === id)) continue;
      const e = out.get(id) || { id, who: [], mine: false };
      e.who.push(uid);
      if (uid === me) e.mine = true;
      out.set(id, e);
    }
    return [...out.values()].sort((a, b) => b.who.length - a.who.length);
  }

  /* ---------- Enregistrer ---------- */
  const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  // tick(secondes, niveau de 0 à 1) dix fois par seconde. À trois minutes, l'enregistrement s'arrête et attend.
  async function record(tick) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 64000 });
    const parts = [];
    const levels = [];
    mr.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    let ctx = null;
    let ear = null;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume?.();
      ear = ctx.createAnalyser();
      ear.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(ear);
    } catch { /* sans dessin du son */ }
    const wave = new Uint8Array(1024);
    let spent = 0;
    let from = performance.now();
    const length = () => Math.min(MAX, spent + (mr.state === 'recording' ? (performance.now() - from) / 1000 : 0));
    mr.start(1000);
    from = performance.now();
    const timer = setInterval(() => {
      if (mr.state !== 'recording') return;
      let top = 0;
      if (ear) { ear.getByteTimeDomainData(wave); for (const v of wave) top = Math.max(top, Math.abs(v - 128) / 128); }
      levels.push(top);
      const s = length();
      tick(s, Math.min(1, top * 1.8));
      if (s >= MAX) { spent = MAX; mr.pause(); }
    }, 100);
    const shut = () => { clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); ctx?.close().catch(() => {}); };
    return {
      cancel() { mr.onstop = null; if (mr.state !== 'inactive') mr.stop(); shut(); },
      stop: () => new Promise((done) => {
        const d = length();
        const end = () => { shut(); done({ blob: new Blob(parts, { type: mr.mimeType || type || 'audio/mp4' }), d: Math.max(1, Math.round(d)), short: d < 0.6, l: shape(levels) }); };
        mr.onstop = end;
        if (mr.state === 'inactive') end(); else mr.stop();
      }),
    };
  }
  const tall = (c) => `${14 + Number(c) * 9.5}%`;
  function shape(levels, least = 0.05) {
    const top = Math.max(least, ...levels);
    return Array.from({ length: BARS }, (_, i) => {
      const part = levels.slice(Math.floor((i * levels.length) / BARS), Math.max(Math.floor((i * levels.length) / BARS) + 1, Math.floor(((i + 1) * levels.length) / BARS)));
      return Math.min(9, Math.round((Math.max(0, ...part) / top) * 9));
    }).join('');
  }

  /* ---------- Écouter ---------- */
  // Un seul lecteur : lancer un message arrête l'autre
  const QUIET = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
  const audio = new Audio();
  const shown = new Map(); // message : son dessin à l'écran
  const ready = new Map(); // message : son adresse, déjà là avant qu'on touche « Écouter »
  const lasts = new Map(); // durée des sons qui ne la disent pas d'avance
  const isSound = (name) => /\.(m4a|mp3|wav|ogg|oga|opus|aac|flac|weba)$/i.test(name || '');
  // Le vrai type du son, d'après ses premiers octets : le nom du fichier ne suffit pas
  // La vraie durée et les vrais pics d'un message vocal. Ceux écrits avec lui sont arrondis : la barre s'arrêtait avant la fin.
  const truth = new Map();
  async function measure(blob, id) {
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const s = await new Off(1, 1, 22050).decodeAudioData(await blob.arrayBuffer());
    const wave = s.getChannelData(0);
    if (!(s.duration > 0) || !wave.length) return;
    const step = Math.max(1, Math.floor(s.sampleRate / 50)); // un niveau tous les 20 ms
    const levels = [];
    for (let i = 0; i < wave.length; i += step) {
      let sum = 0;
      const to = Math.min(wave.length, i + step);
      for (let j = i; j < to; j++) sum += wave[j] * wave[j];
      levels.push(Math.sqrt(sum / (to - i)));
    }
    truth.set(id, { d: s.duration, l: shape(levels, 0.01) });
    settle(id);
  }
  function settle(id) {
    const s = shown.get(id);
    const v = truth.get(id);
    if (!s || !v) return;
    s.d = s.seek.max = v.d;
    s.known = true;
    [...s.bars.children].forEach((b, i) => { b.style.height = tall(v.l[i]); });
    draw(id);
  }
  // id : celui d'un message vocal, à mesurer
  async function sound(blob, id) {
    if (id && !truth.has(id)) await Promise.race([measure(blob, id).catch(() => { /* on garde la durée écrite */ }), new Promise((r) => { setTimeout(r, 2000); })]);
    const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const s = String.fromCharCode(...b);
    const type = b[0] === 0x1a && b[1] === 0x45 ? 'audio/webm' : s.slice(4, 8) === 'ftyp' ? 'audio/mp4' : s.startsWith('OggS') ? 'audio/ogg' : s.startsWith('RIFF') ? 'audio/wav' : s.startsWith('fLaC') ? 'audio/flac'
      : s.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2) ? 'audio/mpeg' : b[0] === 0xff && (b[1] & 0xf6) === 0xf0 ? 'audio/aac' : blob.type || 'audio/mp4';
    return new Blob([blob], { type });
  }
  // Un message vocal qui apparaît à l'écran se prépare tout seul
  const eyes = window.IntersectionObserver && new IntersectionObserver((l) => {
    for (const e of l) if (e.isIntersecting) { eyes.unobserve(e.target); e.target.early(); }
  }, { rootMargin: '200px' });
  let now = null; // message en cours
  let beat = 0;
  function draw(id) {
    const s = shown.get(id);
    if (!s) return;
    const on = now === id;
    const at = on ? audio.currentTime : 0;
    const go = on && !audio.paused && !s.wait;
    s.box.style.setProperty('--p', Math.min(1, at / s.d));
    s.box.classList.toggle('on', go);
    s.time.textContent = on && at ? clock(at) : s.known ? clock(s.d) : '';
    s.seek.value = on ? at : 0;
    // Redessiné seulement s'il change : un clic pendant la lecture n'est jamais perdu
    if (s.go !== go) {
      s.go = go;
      s.play.innerHTML = s.icon(go ? 'pause' : 'play');
      s.play.setAttribute('aria-label', go ? s.words[1] : s.words[0]);
    }
    const bars = s.bars.children;
    for (let i = 0; i < bars.length; i++) bars[i].classList.toggle('past', on && (i + 0.5) / bars.length <= at / s.d);
  }
  let rest = 0;
  const end = () => { clearInterval(beat); clearTimeout(rest); const id = now; now = null; if (id) draw(id); };
  // Arrivée au bout, la barre se voit pleine un instant avant de revenir au début
  audio.addEventListener('ended', () => {
    const s = shown.get(now);
    if (audio.src === QUIET || !s) return audio.src === QUIET ? undefined : end();
    for (const b of s.bars.children) b.classList.add('past');
    s.box.style.setProperty('--p', 1);
    clearTimeout(rest);
    rest = setTimeout(end, 200);
  });
  audio.addEventListener('durationchange', () => {
    const s = shown.get(now);
    if (!s || truth.has(now) || s.wait || !(audio.duration > 0) || !Number.isFinite(audio.duration)) return;
    s.d = s.seek.max = audio.duration;
    s.known = true;
    lasts.set(now, s.d);
    draw(now);
  });
  audio.addEventListener('pause', () => { clearInterval(beat); if (now) draw(now); });
  audio.addEventListener('playing', () => { clearInterval(beat); beat = setInterval(() => draw(now), 33); });
  function quiet() { audio.pause(); end(); }
  // m : { id, file: { d, l } } ; load() donne l'adresse du son ; words : écouter, mettre en pause, avancer ; fail(erreur) ; early : le préparer dès qu'il se voit
  function voice(m, { icon, load, words, fail, early }) {
    const box = document.createElement('div');
    box.className = 'vc';
    box.innerHTML = '<button class="vc-play" type="button"></button><span class="vc-line"><span class="vc-bars" aria-hidden="true"></span><input type="range" min="0" step="0.01" value="0"></span><time translate="no"></time>';
    const [play, line, time] = box.children;
    const [bars, seek] = line.children;
    const v = truth.get(m.id);
    const known = !!v || !!m.file.d || lasts.has(m.id);
    const d = v?.d || lasts.get(m.id) || Math.max(1, m.file.d || 1);
    const l = (v?.l || m.file.l || '').padEnd(BARS, '1').slice(0, BARS);
    for (const c of l) { const b = document.createElement('i'); b.style.height = tall(c); bars.append(b); }
    seek.max = d;
    seek.setAttribute('aria-label', words[2]);
    const s = { box, play, bars, seek, time, d, known, icon, words, wait: false };
    shown.set(m.id, s);
    async function start(at) {
      clearTimeout(rest);
      if (now !== m.id) {
        quiet();
        now = m.id;
        if (ready.has(m.id)) audio.src = ready.get(m.id);
        else {
          // Le téléphone n'accepte de jouer que ce qui part tout de suite après le toucher
          audio.src = QUIET;
          audio.play().catch(() => {});
          s.wait = true;
          box.classList.add('wait');
          try {
            const url = await load();
            if (now !== m.id) return;
            ready.set(m.id, url);
            audio.src = url;
          } catch (e) { if (now === m.id) { now = null; fail(e); } return; } finally { s.wait = false; box.classList.remove('wait'); draw(m.id); }
        }
      }
      if (at !== undefined) audio.currentTime = at;
      await audio.play().catch((e) => { if (e.name !== 'AbortError') { ready.delete(m.id); end(); fail({}); } });
      draw(m.id);
    }
    play.addEventListener('click', () => { if (now === m.id && !audio.paused && !s.wait) audio.pause(); else if (!s.wait) start(); });
    seek.addEventListener('change', () => { if (!s.wait) start(Number(seek.value)); });
    draw(m.id);
    if (early && eyes && !ready.has(m.id)) {
      box.early = () => load().then((url) => ready.set(m.id, url), () => { /* on réessaiera au toucher */ });
      eyes.observe(box);
    }
    return box;
  }

  /* ---------- Ce qu'un message porte en plus de son texte ---------- */
  // Réponse { re: { i, u, t } }, mentions { at: { personne : pseudo } }, sondage { poll: { q, o } }, jeu { game: { g, v } }, émote { emote: { e, l } }, invitation { watch: { n, s } }, soirée { party: { n, d } }
  const EMOTES = [['wave', 'Coucou', 1], ['joy', 'Youpi', 1], ['sad', 'Snif', 1], ['dance', 'Danse', 2], ['nap', 'Dodo', 3], ['spin', 'Toupie', 4], ['rock', 'Rock', 5], ['robot', 'Robot', 6], ['flip', 'Salto', 7], ['party', 'Champion', 8], ['disco', 'Disco', 9], ['moonwalk', 'Moonwalk', 10]];
  const KEYS = ['head', 'face', 'neck', 'outfit', 'back', 'ears', 'fx', 'body', 'accent', 'skin'];
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  // Écrit par quelqu'un d'autre : rien d'inconnu ne passe
  function more(v) {
    let m = v;
    if (typeof v === 'string') { try { m = JSON.parse(v); } catch { return null; } }
    if (!m || typeof m !== 'object') return null;
    const out = {};
    if (/^[a-f0-9]{32}$/.test(m.re?.i)) out.re = { i: m.re.i, u: str(m.re.u, 128), t: str(m.re.t, 120) };
    const o = (Array.isArray(m.poll?.o) ? m.poll.o : []).map((x) => str(x, 60)).filter(Boolean).slice(0, 6);
    if (str(m.poll?.q, 140) && o.length > 1) out.poll = { q: str(m.poll.q, 140), o };
    if (EMOTES.some((e) => e[0] === m.emote?.e)) out.emote = { e: m.emote.e, l: Object.fromEntries(KEYS.filter((k) => /^[a-z0-9]{1,16}$/.test(m.emote.l?.[k] ?? '')).map((k) => [k, m.emote.l[k]])) };
    if (['ttt', 'c4', 'rps'].includes(m.game?.g) && str(m.game.v, 128)) out.game = { g: m.game.g, v: str(m.game.v, 128) };
    const at = Object.entries(m.at && typeof m.at === 'object' ? m.at : {}).filter(([u, p]) => /^[A-Za-z0-9:_-]{6,128}$/.test(u) && /^[a-z0-9._]{3,24}$/.test(p)).slice(0, 10);
    if (at.length) out.at = Object.fromEntries(at);
    if (str(m.party?.n, 60) && Number.isSafeInteger(m.party.d) && m.party.d > 0) out.party = { n: str(m.party.n, 60), d: m.party.d };
    if (str(m.watch?.n, 200)) out.watch = { n: str(m.watch.n, 200), s: Number(m.watch.s) || 0 };
    return Object.keys(out).length ? out : null;
  }
  // La vidéo en cours, telle que la fiche de la discussion la garde
  function watched(v) {
    let w = null;
    try { w = JSON.parse(v || 'null'); } catch { /* illisible */ }
    const n = (x) => Math.min(360000, Math.max(0, Number(x) || 0));
    return str(w?.n, 200) ? { n: str(w.n, 200), s: Number(w.s) || 0, d: n(w.d), play: w.play === true, pos: n(w.pos), by: str(w.by, 128) } : null;
  }
  // En quelques mots, pour la citation
  const brief = (m, t) => (m.file?.voice ? `🎤 ${t('Message vocal')}` : m.file ? m.file.name : m.more?.emote ? `🕺 ${t(EMOTES.find((e) => e[0] === m.more.emote.e)[1])}` : m.more?.party ? `📅 ${m.more.party.n}` : m.text).replace(/\s+/g, ' ').slice(0, 120);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) { e.textContent = text; e.setAttribute('translate', 'no'); } if (tag === 'button') e.type = 'button'; return e; };

  // c : { t, me, marks, nameOf(uid), find(id), jump(id), vote(m, choix), join(m), three(), icon, fresh(m) }
  function quote(m, c) {
    const { i, u, t: kept } = m.more.re;
    const old = c.find(i);
    const b = el('button', 'ck-quote');
    b.append(el('b', '', c.nameOf(old ? old.from : u)), el('span', '', old ? brief(old, c.t) : kept));
    b.setAttribute('aria-label', c.t('Voir le message d’origine'));
    b.addEventListener('click', (e) => { e.stopPropagation(); c.jump(i); });
    return b;
  }
  function poll(m, c) {
    const { q, o } = m.more.poll;
    const votes = o.map(() => []);
    for (const [uid, l] of Object.entries(c.marks || {})) { const n = /^v[0-5]$/.test(l?.[m.id] || '') ? +l[m.id][1] : -1; if (votes[n]) votes[n].push(uid); }
    const all = votes.reduce((n, v) => n + v.length, 0);
    const box = el('div', 'ck-poll');
    box.append(el('b', '', q));
    o.forEach((text, i) => {
      const mine = votes[i].includes(c.me);
      const b = el('button', 'ck-opt');
      b.style.setProperty('--p', all ? votes[i].length / all : 0);
      b.setAttribute('aria-pressed', mine);
      b.append(el('span', '', text), el('em', '', votes[i].length ? String(votes[i].length) : ''));
      if (votes[i].length) b.title = votes[i].map(c.nameOf).join(', ');
      b.disabled = !!m.sending;
      b.addEventListener('click', (e) => { e.stopPropagation(); c.vote(m, mine ? '' : `v${i}`); });
      box.append(b);
    });
    box.append(el('small', '', all ? c.t(all > 1 ? `${all} votes` : '1 vote') : c.t('Personne n’a encore voté')));
    return box;
  }
  /* Soirée : une date, un compte à rebours, et qui vient (v0 : je viens, v1 : pas dispo) */
  const MIN = 60000;
  const LONG = 6 * 60 * MIN; // après ça, la soirée est finie
  const left = (d, t) => {
    const n = Math.ceil((d - Date.now()) / MIN);
    if (n < -LONG / MIN) return t('Soirée terminée');
    if (n <= 0) return t('C’est l’heure');
    const [j, h, m] = [Math.floor(n / 1440), Math.floor((n % 1440) / 60), n % 60];
    return t(j ? `Dans ${j} j ${h} h` : h ? `Dans ${h} h ${m} min` : `Dans ${m} min`);
  };
  const day = (d) => {
    const x = new Date(d);
    const l = document.documentElement.lang || 'fr';
    return `${x.toLocaleDateString(l, { weekday: 'long', day: 'numeric', month: 'long' })}, ${x.toLocaleTimeString(l, { hour: '2-digit', minute: '2-digit' })}`;
  };
  function party(m, c) {
    const { n, d } = m.more.party;
    const box = el('div', 'ck-poll ck-party');
    const head = el('span', 'ck-party-head');
    const small = el('small', 'ck-left', left(d, c.t));
    small.dataset.d = d;
    head.insertAdjacentHTML('beforeend', c.icon('calendar'));
    head.append(small);
    const votes = [[], []];
    for (const [uid, l] of Object.entries(c.marks || {})) votes[{ v0: 0, v1: 1 }[l?.[m.id]]]?.push(uid);
    const row = el('div', 'ck-party-row');
    ['Je viens', 'Pas dispo'].forEach((text, i) => {
      const mine = votes[i].includes(c.me);
      const b = el('button', 'ck-opt');
      b.style.setProperty('--p', 0);
      b.setAttribute('aria-pressed', mine);
      b.append(el('span', '', c.t(text)), el('em', '', votes[i].length ? String(votes[i].length) : ''));
      b.disabled = !!m.sending || Date.now() > d + LONG;
      b.addEventListener('click', (e) => { e.stopPropagation(); c.vote(m, mine ? '' : `v${i}`); });
      row.append(b);
    });
    box.append(head, el('b', '', n), el('span', 'ck-party-day', day(d)), row, el('small', '', votes[0].length ? votes[0].map(c.nameOf).join(', ') : c.t('Personne n’a encore répondu')));
    return box;
  }
  // Les comptes à rebours affichés avancent tout seuls
  let clockT = null;
  setInterval(() => { if (clockT) for (const e of document.querySelectorAll('.ck-left[data-d]')) { const x = left(+e.dataset.d, clockT); if (e.textContent !== x) e.textContent = x; } }, 5000);
  // Les soirées qui commencent dans un quart d'heure (« soon ») ou maintenant (« now »), une seule fois par appareil.
  // groups : [{ id, name, pins }]
  const SOON = 15 * MIN;
  const LATE = 10 * MIN;
  function due(groups) {
    let told = [];
    try { told = JSON.parse(localStorage.konvertParties || '[]'); } catch { /* illisible */ }
    const out = [];
    for (const g of groups) for (const p of pins(g.pins)) {
      const gap = p.d - Date.now();
      if (!p.d || gap > SOON || gap < -LATE) continue;
      const when = gap > MIN ? 'soon' : 'now';
      const key = `${p.i} ${when} ${p.d}`;
      if (told.includes(key)) continue;
      told.push(key);
      out.push({ id: p.i, name: p.t.replace(/^📅 /, ''), when, group: g, d: p.d });
    }
    if (out.length) localStorage.konvertParties = JSON.stringify(told.slice(-40));
    return out;
  }
  // La date proposée au départ : ce soir 21 h, ou demain si c'est passé
  function evening() {
    const x = new Date();
    if (x.getHours() >= 20) x.setDate(x.getDate() + 1);
    x.setHours(21, 0, 0, 0);
    return { day: x.toLocaleDateString('sv'), time: '21:00' };
  }
  // Ce qui est écrit dans les deux cases, ou pourquoi ça ne va pas
  function planned(name, date, time) {
    const n = str(name, 60);
    if (!n) return { error: 'Donne un nom à la soirée' };
    const d = new Date(`${date}T${time}`).getTime();
    if (!d) return { error: 'Choisis un jour et une heure' };
    if (d < Date.now() + MIN) return { error: 'Cette heure est déjà passée' };
    if (d > Date.now() + 366 * 1440 * MIN) return { error: 'Choisis une date dans l’année' };
    return { n, d };
  }
  // Une image fixe, et une seule vraie danse à la fois
  const stages = new Map(); // message : son dessin, gardé d'un affichage à l'autre
  const stills = new Map();
  let live = null;
  const BASE = { body: 'white', accent: 'orange' };
  const still = (three, look, e) => { const key = JSON.stringify([look, e]); if (!stills.has(key)) stills.set(key, three().then((K) => K.renderLook({ ...BASE, ...look }, 256, e)).catch((x) => { stills.delete(key); throw x; })); return stills.get(key); };
  // Une réaction, avec le Konverto de la personne. L'image d'avant tient la place le temps du dessin.
  const moodPics = new Map();
  function mood(c, uid, id) {
    const i = el('img');
    i.alt = '';
    const look = { ...BASE, ...(c.lookOf?.(uid) || {}) };
    const key = JSON.stringify([look, id]);
    const old = moodPics.get(key);
    i.src = typeof old === 'string' ? old : face(id);
    if (typeof old === 'string') return i;
    if (!old) moodPics.set(key, c.three().then((K) => K.renderMood(look, id)).then((src) => { moodPics.set(key, src); return src; }).catch((x) => { moodPics.delete(key); throw x; }));
    moodPics.get(key).then((src) => { i.src = src; }, () => { /* l'image d'avant reste */ });
    return i;
  }
  // Ceux qui ont choisi la même : jusqu'à trois visages, puis le nombre
  function crowd(c, x) {
    const s = el('span', 'ck-crowd');
    const who = x.mine ? [c.me, ...x.who.filter((u) => u !== c.me)] : x.who;
    s.append(...who.slice(0, 3).map((u) => mood(c, u, x.id)));
    return s;
  }
  function stop() { live?.end(); live = null; }
  function emote(m, c) {
    if (stages.has(m.id)) return stages.get(m.id);
    const { e, l } = m.more.emote;
    const b = el('button', 'ck-emote');
    const img = el('img');
    img.alt = c.t(EMOTES.find((x) => x[0] === e)[1]);
    b.append(img);
    still(c.three, l, e).then((src) => { img.src = src; b.classList.add('ok'); }, () => { b.textContent = '👻'; });
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    async function dance() {
      stop();
      const mine = live = { end() { clearTimeout(this.timer); this.k?.dispose(); this.canvas?.remove(); b.classList.remove('live'); } };
      try {
        const K = await c.three();
        const look = { ...BASE, ...l };
        await K.loadLook(look);
        if (live !== mine || !b.isConnected) return;
        mine.canvas = el('canvas');
        b.append(mine.canvas);
        mine.k = K.createKonverto(mine.canvas, { look, interactive: false, zoom: 1.1 });
        const len = mine.k.emote(e);
        b.classList.add('live');
        mine.timer = setTimeout(() => { if (live === mine) stop(); }, len * 1000);
      } catch { if (live === mine) stop(); }
    }
    b.addEventListener('click', (ev) => { ev.stopPropagation(); dance(); });
    if (c.fresh(m) && !calm) setTimeout(dance, 60);
    if (!m.sending) stages.set(m.id, b);
    return b;
  }
  function watch(m, c) {
    const b = el('div', 'ck-watch');
    const go = el('button', 'btn sm primary');
    go.textContent = c.t('Rejoindre');
    go.disabled = !!m.sending;
    go.addEventListener('click', (e) => { e.stopPropagation(); c.join(m); });
    const head = el('span');
    const small = el('small');
    small.textContent = c.t('Regarder ensemble');
    head.append(small, el('b', '', m.more.watch.n));
    b.insertAdjacentHTML('beforeend', c.icon('film'));
    b.append(head, go);
    return b;
  }
  // Le corps du message, ou rien si c'est un texte ordinaire
  const body = (m, c) => (m.more?.game ? window.KGames.draw(m, c) : m.more?.poll ? poll(m, c) : m.more?.party ? party(m, c) : m.more?.emote ? emote(m, c) : m.more?.watch ? watch(m, c) : null);

  /* ---------- Messages épinglés ---------- */
  const PINS = 5;
  // [{ i : message, u : son auteur, t : ses premiers mots, d : l'heure d'une soirée }], le plus récent en dernier
  function pins(text) {
    let l = null;
    try { l = JSON.parse(text || 'null'); } catch { /* illisible */ }
    return (Array.isArray(l) ? l : []).filter((p) => /^[a-f0-9]{32}$/.test(p?.i)).map((p) => ({ i: p.i, u: str(p.u, 128), t: str(p.t, 90), ...(Number.isSafeInteger(p.d) && { d: p.d }) })).filter((p) => !p.d || p.d > Date.now() - LONG).slice(-PINS);
  }
  const pinned = (text, m, t) => { const l = pins(text); const rest = l.filter((p) => p.i !== m.id); return JSON.stringify(rest.length < l.length ? rest : [...rest, { i: m.id, u: m.from, t: brief(m, t).slice(0, 90), ...(m.more?.party && { d: m.more.party.d }) }].slice(-PINS)); };
  // La barre en haut : un appui montre le message, l'appui suivant celui d'avant
  // c : { t, icon, nameOf(uid), jump(id), unpin(id) }
  function pinBar(box, c) {
    let l = [];
    let at = 0;
    let was = null;
    clockT = c.t;
    box.classList.add('ck-pins');
    box.innerHTML = `${c.icon('pin')}<button type="button"><small></small><span translate="no"></span></button><button class="ck-unpin" type="button">${c.icon('x')}</button>`;
    const [go, off] = box.querySelectorAll('button');
    off.setAttribute('aria-label', c.t('Ne plus épingler'));
    off.title = c.t('Ne plus épingler');
    const draw = () => {
      box.hidden = !l.length;
      if (!l.length) return;
      box.querySelector('small').textContent = l.length > 1 ? `${c.t('Message épinglé')} ${at + 1}/${l.length}` : c.t('Message épinglé');
      const s = box.querySelector('small');
      const { d } = l[at];
      s.classList.toggle('ck-left', !!d);
      if (d) { s.dataset.d = d; s.textContent = left(d, c.t); } else delete s.dataset.d;
      box.querySelector('span').textContent = d ? l[at].t.replace(/^📅 /, '') : `${c.nameOf(l[at].u)} : ${l[at].t}`;
    };
    go.addEventListener('click', () => { c.jump(l[at].i); at = (at || l.length) - 1; draw(); });
    off.addEventListener('click', () => c.unpin(l[at].i));
    return { set(text) { if (text === was) return; was = text; l = pins(text); at = l.length - 1; draw(); } };
  }
  // Change un texte partagé sans effacer ce qu'un autre vient d'y mettre. write(avant, après) → { ok } ou { text: ce qu'il est vraiment }
  async function swap(write, was, change) {
    let old = was;
    for (let i = 0; i < 6; i++) {
      const text = change(old);
      if (text === old) return old;
      const r = await write(old, text);
      if (r?.error) throw new Error(r.error);
      if (r?.ok) return text;
      old = r?.text || '';
    }
    throw new Error('La discussion vient de changer, réessaie');
  }

  /* ---------- Autocollants ---------- */
  // Konverto habillé, 512 × 512, fond transparent, avec le bord blanc des autocollants
  async function sticker(three, look, e) {
    const K = await three();
    const img = new Image();
    img.src = await K.renderLook({ ...BASE, ...look }, 960, e);
    await img.decode();
    const make = () => Object.assign(document.createElement('canvas'), { width: 512, height: 512 });
    // Konverto remplit tout l'autocollant, quelle que soit sa pose
    const probe = make().getContext('2d', { willReadFrequently: true });
    probe.drawImage(img, 0, 0, 512, 512);
    const px = probe.getImageData(0, 0, 512, 512).data;
    let [x0, y0, x1, y1] = [511, 511, 0, 0];
    for (let i = 0; i < 512 * 512; i++) if (px[i * 4 + 3] > 24) { const [a, b] = [i % 512, i >> 9]; x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); }
    const zoom = 464 / Math.max(1, x1 - x0, y1 - y0);
    const spot = [256 - ((x0 + x1) / 2) * zoom, 256 - ((y0 + y1) / 2) * zoom, 512 * zoom, 512 * zoom];
    const flat = make();
    const f = flat.getContext('2d');
    f.drawImage(img, ...spot);
    f.globalCompositeOperation = 'source-in';
    f.fillStyle = '#fff';
    f.fillRect(0, 0, 512, 512);
    const out = make();
    const x = out.getContext('2d');
    for (let a = 0; a < 48; a++) x.drawImage(flat, Math.cos((a * Math.PI) / 24) * 11, Math.sin((a * Math.PI) / 24) * 11);
    x.drawImage(img, ...spot);
    return out.toDataURL('image/png');
  }

  /* ---------- « Vu » et « écrit… » ---------- */
  // Les heures viennent du serveur : on regarde si elles bougent, sans se fier à l'horloge de l'appareil
  function follower() {
    let typed = {};
    let first = true;
    return {
      say({ live: l = {}, me, msgs, nameOf, t, others }) {
        const now = Date.now();
        const next = {};
        for (const [u, v] of Object.entries(l.typing || {})) if (u !== me) next[u] = typed[u]?.v === v ? typed[u] : { v, at: first ? 0 : now };
        typed = next;
        first = false;
        const last = (u) => Date.parse(msgs.filter((m) => m.from === u && m.at).at(-1)?.at || 0);
        const busy = Object.keys(typed).filter((u) => now - typed[u].at < 7000 && last(u) < Date.parse(typed[u].v));
        if (busy.length) return { typing: true, text: busy.length > 1 ? t('Plusieurs personnes écrivent…') : t(`${nameOf(busy[0])} écrit…`) };
        const m = msgs.at(-1);
        if (!m || m.from !== me || !m.at) return null;
        const seen = Object.entries(l.seen || {}).filter(([u, v]) => u !== me && others.includes(u) && Date.parse(v) >= Date.parse(m.at)).map(([u]) => u);
        if (!seen.length) return null;
        return { text: others.length < 2 ? t('Vu') : seen.length === others.length ? t('Vu par tout le monde') : t(`Vu par ${seen.map(nameOf).join(', ')}`) };
      },
    };
  }

  /* ---------- Mentions ---------- */
  const NAMED = /(^|[^\w.@])@([a-z0-9._]{3,24})/gi;
  const bare = (p) => p.toLowerCase().replace(/\.+$/, '');
  // Les membres nommés dans un texte : { personne : pseudo }, ou rien
  function named(text, people) {
    const out = {};
    for (const [,, p] of text.matchAll(NAMED)) {
      const m = people.find((x) => x.pseudo === p.toLowerCase()) || people.find((x) => x.pseudo === bare(p));
      if (m && Object.keys(out).length < 10) out[m.uid] = m.pseudo;
    }
    return Object.keys(out).length ? out : null;
  }
  // Le texte d'un message, avec les pseudos mentionnés mis en valeur
  function words(m, me) {
    const box = document.createDocumentFragment();
    const at = new Map(Object.entries(m.more?.at || {}).map(([u, p]) => [p, u]));
    let from = 0;
    if (at.size) for (const x of m.text.matchAll(NAMED)) {
      const p = at.has(x[2].toLowerCase()) ? x[2] : x[2].slice(0, bare(x[2]).length);
      if (!at.has(p.toLowerCase())) continue;
      const start = x.index + x[1].length;
      box.append(m.text.slice(from, start), el('span', `ck-at${at.get(p.toLowerCase()) === me ? ' you' : ''}`, `@${p}`));
      from = start + 1 + p.length;
    }
    box.append(m.text.slice(from));
    return box;
  }
  const calls = (m, me) => m.from !== me && !!m.more?.at && Object.hasOwn(m.more.at, me);
  // Écrire @ propose les membres du groupe. c : { t, people() → [{ uid, pseudo }], face(personne) → image }
  function asker(field, host, c) {
    const box = el('div', 'ck-ask');
    box.id = `${field.id}-ask`;
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', c.t('Mentionner quelqu’un'));
    box.hidden = true;
    host.append(box);
    let l = [];
    let on = 0;
    let start = 0;
    const close = () => { box.hidden = true; l = []; field.removeAttribute('aria-activedescendant'); };
    const mark = () => [...box.children].forEach((b, i) => { b.setAttribute('aria-selected', i === on); if (i === on) { field.setAttribute('aria-activedescendant', b.id); b.scrollIntoView({ block: 'nearest' }); } });
    function pick(p) {
      const end = field.selectionStart;
      field.value = `${field.value.slice(0, start)}@${p.pseudo} ${field.value.slice(end).replace(/^ /, '')}`;
      const at = start + p.pseudo.length + 2;
      close();
      field.focus();
      field.setSelectionRange(at, at);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function look() {
      const m = field.selectionStart === field.selectionEnd && /(^|[^\w.@])@([a-z0-9._]{0,24})$/i.exec(field.value.slice(0, field.selectionStart));
      const q = m ? m[2].toLowerCase() : '';
      const found = m ? c.people().filter((p) => p.pseudo.startsWith(q)) : [];
      // Le pseudo est écrit en entier : Entrée envoie le message
      if (!found.length || (found.length === 1 && found[0].pseudo === q)) return close();
      start = field.selectionStart - q.length - 1;
      if (!box.hidden && String(found.map((p) => p.uid)) === String(l.map((p) => p.uid))) return;
      l = found;
      on = 0;
      box.replaceChildren(...l.map((p, i) => {
        const b = el('button');
        b.id = `${box.id}-${i}`;
        b.tabIndex = -1;
        b.setAttribute('role', 'option');
        b.append(c.face(p), el('span', '', `@${p.pseudo}`));
        b.addEventListener('mousedown', (e) => e.preventDefault()); // le clavier du téléphone reste ouvert
        b.addEventListener('click', () => pick(p));
        return b;
      }));
      box.hidden = false;
      mark();
    }
    field.addEventListener('input', look);
    field.addEventListener('click', look);
    field.addEventListener('keyup', (e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) look(); });
    field.addEventListener('blur', close);
    field.addEventListener('keydown', (e) => {
      if (box.hidden || e.isComposing) return;
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) { on = (on + step + l.length) % l.length; mark(); } else if (e.key === 'Enter' || e.key === 'Tab') pick(l[on]); else if (e.key === 'Escape') close(); else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    return { close };
  }

  /* ---------- Album d'un groupe ---------- */
  const isVideo = (name) => /\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(name || '');
  // Ce que le serveur garde encore : les photos 30 jours, les vidéos 7
  const media = (list) => list.filter((m) => m.file && !m.file.voice && (m.file.image || isVideo(m.file.name)) && Date.now() - Date.parse(m.at) < (m.file.image ? 30 : 7) * 864e5);
  // c : { t, icon, locale, size(octets), load(m) → adresse de la photo, open(m, toutes) }
  function album(list, c) {
    const all = media(list);
    const box = el('div', 'ck-album');
    const line = (cls, text) => { const p = el('p', cls); p.textContent = text; return p; };
    const count = (n, one, many) => (n ? [c.t(n > 1 ? `${n} ${many}` : one)] : []);
    const photos = all.filter((m) => m.file.image).length;
    if (!all.length) box.append(line('ck-none', c.t('Pas encore de photo ni de vidéo. Celles que vous envoyez dans le groupe arrivent ici.')));
    else box.append(line('ck-count', [...count(photos, '1 photo', 'photos'), ...count(all.length - photos, '1 vidéo', 'vidéos')].join(' · ')));
    let month = '';
    let tiles = null;
    const see = window.IntersectionObserver && new IntersectionObserver((l) => { for (const e of l) if (e.isIntersecting) { see.unobserve(e.target); e.target.early(); } }, { rootMargin: '300px' });
    for (const m of all) {
      const d = new Date(m.at);
      const name = d.toLocaleDateString(c.locale, { month: 'long', year: 'numeric' });
      if (name !== month) { month = name; tiles = el('div', 'ck-tiles'); box.append(el('h3', '', name), tiles); }
      const b = el('button', 'ck-tile');
      b.setAttribute('aria-label', `${m.file.image ? c.t('Photo') : m.file.name}, @${m.by}, ${d.toLocaleDateString(c.locale, { day: 'numeric', month: 'long' })}`);
      b.title = `@${m.by}`;
      b.addEventListener('click', () => c.open(m, all));
      if (m.file.image) {
        b.early = () => c.load(m).then((src) => { const i = el('img'); i.alt = ''; i.src = src; b.append(i); }, () => { b.disabled = true; b.textContent = c.t('Image plus disponible'); });
        if (see) see.observe(b); else b.early();
      } else {
        b.classList.add('film');
        b.innerHTML = c.icon('play');
        b.append(el('b', '', m.file.name), el('small', '', c.size(m.file.size)));
      }
      tiles.append(b);
    }
    if (all.length) box.append(line('ck-kept', c.t('Les photos restent 30 jours, les vidéos 7 jours. Enregistre celles que tu veux garder.')));
    return box;
  }
  window.KChat = { named, words, calls, asker, album, isVideo, REACTIONS, EMOTES, MAX, face, mood, crowd, clock, tally, canRecord, record, voice, sound, isSound, quiet, more, watched, brief, quote, body, still, stop, follower, pins, pinned, pinBar, due, evening, planned, swap, sticker };
})();
