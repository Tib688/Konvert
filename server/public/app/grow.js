// La progression : succès, défis, coffres et Konverto. La même que sur l'ordinateur (k/wardrobe.js, k/progress.js).
window.grow = (() => {
  const K = window.Konvert;
  const { t, $, toast, get, put, commit } = K;
  const W = window.KWardrobe;
  const { open, sheet, ui, still } = window.pages;
  const { el, ic, button } = ui;
  const { three, lookOf } = window.people;
  const DAY = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const SOUNDS = ['mp3', 'm4a', 'opus', 'ogg', 'flac', 'wav', 'aac'];
  const own = (n) => `konvertGrow-${n}`;

  let d = { stats: {}, trophies: {} }; // la progression, telle qu'elle voyage entre les appareils
  let seen = null; // ce qu'il y avait dans le compte la dernière fois
  let fresh = []; // habits pas encore vus
  let ready = false; // le compte a été lu au moins une fois : avant, rien n'est annoncé
  let fame = W.evaluate({}, {});
  let look = { body: 'white', accent: 'orange' };
  let role = '';
  let extras = [];
  let page = null; // page ouverte qui montre la progression
  const store = () => { try { localStorage[own(K.ses.uid)] = JSON.stringify({ d, seen, fresh, ready, role, extras }); } catch { /* plein : le compte garde tout */ } };

  const items = () => W.owned(fame.done, [...(d.seasonal || []), ...(d.weeklyItems || []), ...(d.streakItems || []), ...(d.chestItems || []).filter((id) => W.ITEMS[id])]);
  // Les skins d'admin et d'owner suivent le rôle du compte
  const skins = () => new Set([...(d.chestItems || []).filter((id) => W.SKINS[id] && !W.SKINS[id].role), ...(d.extraSkins || []),
    ...(role ? [...Object.keys(W.SKINS).filter((id) => !W.SKINS[id].role), ...extras, 'admin'] : []), ...(role === 'owner' ? ['owner'] : [])]);
  function clean(l) {
    const mine = items();
    const out = { body: 'white', accent: 'orange' };
    for (const s of W.SLOTS) if (l[s.id] && mine.has(l[s.id]) && W.ITEMS[l[s.id]].slot === s.id) out[s.id] = l[s.id];
    const lv = fame.level.level;
    const b = W.BODY.find((c) => c.id === l.body);
    if (b && (b.trophy ? fame.done.includes(b.trophy) : lv >= b.level)) out.body = b.id;
    const a = W.ACCENT.find((c) => c.id === l.accent);
    if (a && lv >= a.level) out.accent = a.id;
    if (skins().has(l.skin)) out.skin = l.skin;
    return W.compatible(out);
  }

  /* ---------- Compter ---------- */
  function bump(more) {
    if (!K.ses) return;
    const st = d.stats;
    for (const [k, n] of Object.entries(more)) if (k !== 'format') st[k] = (st[k] || 0) + n;
    if (more.format) (st.formats ||= {})[more.format] = (st.formats[more.format] || 0) + 1;
    check();
  }
  K.on('converted', (x) => bump({ conversions: 1, bytes: x.size, format: x.format, ...(x.image && { photos: 1 }), ...(SOUNDS.includes(x.format) && { sounds: 1 }) }));
  K.on('kept', () => bump({ keeps: 1 }));
  K.on('fav', () => bump({ favs: 1 }));

  const levelled = () => { const r = W.evaluate(d.stats, d.trophies); fame = { ...r, level: W.levelOf(r.xp + (d.weeklyXp || 0)) }; return r.fresh; };
  function week() {
    const wk = W.weekly();
    if (d.weekly?.key !== wk.key) d.weekly = { key: wk.key, base: W.baseOf(d.stats), done: {}, won: false };
    return { wk, ws: d.weekly };
  }
  // Regarde ce qui vient d'être gagné, l'annonce et l'enregistre
  function check(quiet) {
    if (!ready) return store();
    const won = levelled();
    const now = Date.now();
    for (const x of won) { d.trophies[x.id] = now; if (W.ITEMS[x.reward]) fresh.push(x.reward); }
    // L'habit du mois, et celui de l'événement en cours : une fois gagnés, ils restent
    const season = W.seasonal(d.stats.days).filter((id) => !(d.seasonal || []).includes(id));
    d.seasonal = [...(d.seasonal || []), ...season];
    fresh.push(...season);

    const { wk, ws } = week();
    const did = wk.challenges.filter((c) => !ws.done[c.id] && c.value(d.stats, ws.base, wk.start) >= c.goal);
    for (const c of did) ws.done[c.id] = now;
    d.weeklyXp = (d.weeklyXp || 0) + did.length * W.WEEKLY_XP;
    const all = !ws.won && wk.challenges.every((c) => ws.done[c.id]);
    if (all) {
      ws.won = true;
      d.weeklyWins = (d.weeklyWins || 0) + 1;
      d.weeklyItems = [...new Set([...(d.weeklyItems || []), wk.item])];
      fresh.push(wk.item);
    }
    const run = W.streakOf(d.stats.days);
    const fire = run.today ? W.STREAK.filter((r) => run.n >= r.days && !(d.streakItems || []).includes(r.item)).map((r) => r.item) : [];
    if (fire.length) { d.streakItems = [...(d.streakItems || []), ...fire]; fresh.push(...fire); }
    levelled();
    const had = left();
    if (!d.chests) d.chests = { base: Math.max(0, earned() - 5), opened: 0 };
    fresh = [...new Set(fresh)];
    look = clean(d.look || {});
    if (!quiet) {
      const says = won.length > 2 ? [t(`${won.length} succès débloqués grâce à ce que tu as déjà fait !`)] : won.map((x) => `${t('Succès débloqué')} : ${t(x.name)}`);
      if (all) says.push(t('Semaine réussie !'));
      else says.push(...did.map((c) => t(`Défi de la semaine réussi : ${c.desc} · +${W.WEEKLY_XP} XP`)));
      const party = season.find((id) => W.ITEMS[id].event);
      if (party) says.push(`${t('Habit de saison gagné')} : ${t(W.ITEMS[party].name)}`);
      if (fire.length) says.push(t(`${run.n} jours d’affilée : Konverto a un nouvel habit de feu`));
      if (left() > had) says.push(t(left() === 1 ? 'Un coffre surprise t’attend dans le Hall of Fame' : `${left()} coffres surprises t’attendent dans le Hall of Fame`));
      says.forEach((s, i) => setTimeout(() => toast(s), i * 2600));
    }
    store();
    paint();
    syncSoon();
  }
  function paint() { if (page?.open) page.draw(); K.fire('grown'); }

  /* ---------- Le même compte sur tous les appareils ---------- */
  let timer = 0;
  let running = null;
  const syncSoon = (ms = 4000) => { clearTimeout(timer); timer = setTimeout(syncNow, ms); };
  const syncNow = () => (K.ses && (running ||= doSync().catch(() => null).finally(() => { running = null; })));
  let pc = null; // réglages de l'ordinateur, tels qu'il les a laissés
  async function doSync() {
    const me = K.ses.uid;
    const first = !ready;
    await window.KProgress.sync({
      read: () => d,
      seen: () => seen,
      get: async () => {
        const doc = await ask();
        pc = null;
        try { pc = JSON.parse(doc?.pc || 'null'); } catch { /* illisible */ }
        let data = null;
        try { data = JSON.parse(doc?.data || 'null'); } catch { /* illisible : remplacé */ }
        return { data, time: doc?.time };
      },
      put: async (all, time) => {
        try {
          await commit([put(`saves/${me}`, { data: JSON.stringify(all), pc: pc ? JSON.stringify(pc) : '' }, { currentDocument: time ? { updateTime: time } : { exists: false } })]);
          return true;
        } catch (e) { if ([400, 409].includes(e.status)) return false; throw e; }
      },
      apply: (m, all) => {
        if (K.ses?.uid !== me) return;
        const before = new Set([...items(), ...skins()]);
        d = m;
        seen = all;
        ready = true;
        levelled();
        if (!first) fresh.push(...[...items(), ...skins()].filter((id) => !before.has(id)));
        store();
      },
    });
    if (first && ready) check(true);
    else { levelled(); look = clean(d.look || {}); paint(); }
    publish();
  }
  const ask = async () => {
    try {
      const r = await K.ask(`${K.BASE}/saves/${K.enc(K.ses.uid)}`, null, 'GET', await K.token());
      return { ...K.plain(r), time: r.updateTime };
    } catch (e) { if (e.status === 404) return null; throw e; }
  };
  // Ton Konverto, visible de tes amis
  let shown = '';
  async function publish() {
    const doc = { pseudo: K.ses.me.pseudo, look: JSON.stringify(look), level: fame.level.level, trophies: fame.done.length };
    const text = JSON.stringify(doc);
    if (text !== shown) try { await commit([put(`looks/${K.ses.uid}`, doc)]); shown = text; } catch { return; /* la prochaine fois */ }
    dressGroups();
    hello();
    sendFace(text);
  }
  // Pour /konverto sur Discord : l'image de mon Konverto, seulement si mon compte est relié à Discord
  let linked = null;
  let sending = false;
  async function sendFace(doc) {
    const text = JSON.stringify([K.ses.uid, doc, new Date().toDateString()]);
    if (sending || linked === false || localStorage.konvertFace === text) return;
    sending = true;
    try {
      const idToken = await K.token();
      linked ??= (await K.ask('/api/face', { idToken })).linked;
      if (!linked) return;
      const image = await three().then((D) => D.renderLook(look, 480));
      if ((await K.ask('/api/face', { idToken, image })).linked) localStorage.konvertFace = text;
    } catch { /* la prochaine fois */ } finally { sending = false; }
  }
  // Dans un groupe, tout le monde n'est pas ami : ma tenue y est notée aussi
  const dressed = new Map();
  function dressGroups() {
    if (!K.ses || !shown) return;
    const me = K.ses.uid;
    const text = JSON.stringify(look);
    for (const g of window.groups.all) {
      const id = `${me}/${g.id}`;
      if (dressed.get(id) === text) continue;
      dressed.set(id, text);
      if (g.looks?.[me] !== text) commit([{ update: { name: `${K.NAME}/groups/${g.id}`, fields: { looks: { mapValue: { fields: { [me]: { stringValue: text } } } } } }, updateMask: { fieldPaths: [`looks.\`${me}\``] }, currentDocument: { exists: true } }]).catch(() => dressed.delete(id));
    }
  }
  K.on('friends', () => dressGroups());

  /* ---------- Coffres ---------- */
  const have = () => new Set([...(d.chestItems || []), ...skins()]);
  const pool = () => Object.keys(W.inChest).filter((id) => !have().has(id)).length;
  function earned() { return W.chestsEarned(d.stats, fame.level.level, d.weeklyWins || 0); }
  function left() { return d.chests ? Math.max(0, Math.min(pool(), earned() - d.chests.base - d.chests.opened)) : 0; }
  const CHEST = '<svg class="chest" viewBox="0 0 160 140" aria-hidden="true"><g class="chest-base"><path d="M18 66h124v52a10 10 0 0 1-10 10H28a10 10 0 0 1-10-10z" fill="#252a36"/><path d="M18 66h124v14H18z" fill="#12151c"/><path d="M38 66h14v62H38zM108 66h14v62h-14z" fill="#343b4b"/></g><g class="chest-lid"><path d="M14 66V50a30 30 0 0 1 30-30h72a30 30 0 0 1 30 30v16z" fill="#2f3543"/><path d="M38 21q3-1 6-1h8v46H38zM108 20h8q3 0 6 1v45h-14z" fill="#424a5d"/><path d="M14 58h132v8H14z" fill="var(--accent)"/><rect x="66" y="50" width="28" height="30" rx="7" fill="var(--accent)"/><path d="M76 58v14l12-7z" fill="#0c0e13"/></g></svg>';
  const rarity = (r) => { const s = el('span', `rare r-${r}`, t(W.RARITY[r]?.name || { dev: 'Dev Team', owner: 'Owner' }[r] || 'Secret')); return s; };
  function reveal(id, it, kicker) {
    sheet((box, close) => {
      box.classList.add('won', `r-${it.rarity}`);
      const stage = el('div', 'chest-stage');
      stage.innerHTML = CHEST;
      const img = el('img');
      img.alt = '';
      stage.append(img);
      const words = el('div', 'chest-words');
      words.append(el('p', 'small', t(kicker)), el('b', '', t(it.name)), rarity(it.rarity));
      const acts = el('div', 'two');
      acts.append(button('btn ghost', t('Fermer'), close));
      if (it.rarity !== 'extra' && left()) acts.append(button('btn ghost', t('Encore un'), () => { close(); openChest(); }));
      acts.append(button('btn', t('Le mettre'), () => { close(); slot = W.slotOf(id); wear(slot, id); wardrobe(); }));
      box.append(stage, words, acts);
      const thumb = three().then((D) => D.itemThumb(id, W.slotOf(id), look.accent)).catch(() => '');
      setTimeout(async () => { const src = await thumb; if (src) img.src = src; box.classList.add('lifted'); }, still.matches ? 0 : 800);
    });
  }
  function openChest() {
    const id = left() && W.openChest(have());
    if (!id) return;
    d.chests.opened += 1;
    d.chestItems = [...(d.chestItems || []), id];
    fresh.push(id);
    store();
    syncSoon(500);
    paint();
    reveal(id, W.inChest[id], 'Coffre surprise');
  }

  /* ---------- Objets protégés : l'app ne sait pas lesquels existent ni comment on les ouvre ---------- */
  let trying = false;
  async function attempt(kind, text) {
    if (trying || !ready) return;
    trying = true;
    try {
      const l = clean(d.look || {});
      const worn = W.SLOTS.map((s) => s.id).filter((s) => l[s]).sort().map((s) => `${s}:${l[s]}`).join(',');
      const id = await window.KExtra.find([`${kind}|${text}|${worn}`, `${kind}|${text}|${new Date().getHours()}|${worn}`]);
      if (!id || skins().has(id)) return;
      await window.KExtra.open(id);
      d.extraSkins = [...(d.extraSkins || []), id];
      fresh.push(id);
      store();
      syncSoon(500);
      paint();
      reveal(id, W.SKINS[id], 'Tu as trouvé un secret');
    } catch { /* rien à ouvrir */ } finally { trying = false; }
  }
  const words = (s) => {
    const w = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
    if (w.length > 5 && w.length < 60) attempt('w', w);
  };
  let turns = '';
  let turnsTimer = 0;
  function move(m) {
    turns = (turns + m).slice(-24);
    clearTimeout(turnsTimer);
    turnsTimer = setTimeout(() => { const done = turns; turns = ''; if (done.length > 6) attempt('g', done); }, 1500);
  }

  /* ---------- Hall of Fame ---------- */
  const barOf = (p) => { const b = el('div', 'gauge'); const i = el('i'); i.style.transform = `scaleX(${Math.min(1, p)})`; b.append(i); return b; };
  let filter = 'all';
  function hall() {
    page = open('Hall of Fame', (body) => {
      const lv = fame.level;
      const top = el('div', 'card level');
      const num = el('b', 'num', String(lv.level));
      const say = el('div');
      say.append(el('b', '', `${t('Niveau')} ${lv.level}`), barOf(lv.pct), el('span', 'small', lv.next ? t(`Encore ${lv.next - lv.xp} XP pour le niveau ${lv.level + 1}`) : t('Niveau maximum, bravo !')));
      top.append(num, say);

      const n = left();
      const none = !pool();
      const more = W.filesToChest(d.stats);
      const chest = el('div', `card chest-card${n ? ' ready' : ''}`);
      chest.innerHTML = CHEST;
      const cw = el('div');
      cw.append(el('b', '', t(none ? 'Tu as tout gagné, bravo !' : n > 1 ? `${n} coffres à ouvrir` : n ? 'Un coffre à ouvrir' : 'Coffres surprises')),
        el('span', 'small', t(none ? 'Tous les habits et skins des coffres sont dans ta garde-robe' : more === 1 ? 'Le prochain arrive avec ton prochain fichier, un nouveau niveau ou une semaine de défis réussie' : `Le prochain dans ${more} fichiers, ou avec un nouveau niveau ou une semaine de défis réussie`)));
      chest.append(cw);
      if (n) chest.append(button('btn sm', t('Ouvrir'), openChest));

      const run = W.streakOf(d.stats.days);
      const fire = el('div', `card streak${run.today ? ' on' : ''}`);
      const flame = el('span', 'flame');
      flame.innerHTML = ic('flame');
      flame.append(el('b', '', String(run.n)));
      const fw = el('div');
      const wait = run.next && run.next.days - run.n;
      fw.append(el('b', '', t(run.n > 1 ? `${run.n} jours d’affilée` : run.n ? 'Premier jour de ta série' : 'Série de jours')),
        el('span', 'small', t(!run.next ? 'Tu as gagné tous les habits de feu. Konverto garde ta flamme !' : wait === 1 ? 'Reviens demain : un nouvel habit t’attend' : `Ouvre Konvert chaque jour : un nouvel habit dans ${wait} jours`)));
      const dots = el('ol');
      dots.append(...run.week.map((x) => {
        const li = el('li', x.on ? 'on' : '');
        const [y, m, day] = x.day.split('-').map(Number);
        li.innerHTML = `<i>${x.on ? ic('check') : ''}</i>`;
        li.append(el('span', '', new Date(y, m - 1, day).toLocaleDateString(window.KV_LOCALE, { weekday: 'narrow' })));
        return li;
      }));
      fire.append(flame, fw, dots);

      const ev = W.event();
      const got = items().has(ev.item);
      const season = el('div', 'card season');
      const prize1 = el('span', 'season-prize', got ? undefined : '?');
      if (got) three().then((D) => D.itemThumb(ev.item, W.slotOf(ev.item), look.accent)).then((src) => { const i = el('img'); i.alt = ''; i.src = src; prize1.append(i); }, () => {});
      const sw = el('div');
      const wait1 = Math.ceil((ev.starts - Date.now()) / 864e5);
      const h1 = Math.max(0, Math.floor((ev.ends - Date.now()) / 36e5));
      sw.append(el('b', '', t(ev.on ? ev.name : 'Habit de saison')), el('span', 'small', !ev.on ? `${t(ev.name)} : ${t(wait1 > 1 ? `dans ${wait1} jours` : 'demain')}`
        : got ? t('Gagné ! Il est dans ta garde-robe') : t(`Ouvre Konvert ${ev.days} jours différents pour gagner l’habit. Fin dans ${h1 >= 24 ? `${Math.floor(h1 / 24)} j ${h1 % 24} h` : h1 ? `${h1} h` : 'moins d’une heure'}`)));
      season.append(prize1, sw);
      if (ev.on) {
        const n1 = W.eventDays(d.stats.days, ev);
        const ol = el('ol');
        ol.append(...Array.from({ length: ev.days }, (_, i) => { const li = el('li', i < n1 || got ? 'on' : '', i < n1 || got ? undefined : String(i + 1)); if (i < n1 || got) li.innerHTML = ic('check'); return li; }));
        season.append(ol);
      }

      const { wk, ws } = week();
      const hours = Math.max(0, Math.floor((wk.ends - Date.now()) / 36e5));
      const time = hours >= 24 ? `${Math.floor(hours / 24)} j ${hours % 24} h` : hours ? `${hours} h` : 'moins d’une heure';
      const list = el('ul', 'list tasks');
      list.append(...wk.challenges.map((c) => {
        const ok = !!ws.done[c.id];
        const v = ok ? c.goal : Math.min(c.goal, c.value(d.stats, ws.base, wk.start));
        const li = el('li', ok ? 'ok' : '');
        li.innerHTML = ic(ok ? 'ok' : c.icon);
        const w = el('div');
        w.append(el('b', '', t(c.desc)), barOf(v / c.goal), el('span', '', ok ? t('Réussi') : `${v} / ${c.goal} · +${W.WEEKLY_XP} XP`));
        li.append(w);
        return li;
      }));
      const done = wk.challenges.filter((c) => ws.done[c.id]).length;
      const known = items().has(wk.item);
      const prize = ui.line(known ? W.ITEMS[wk.item].name : 'Habit mystère', ws.won ? 'Gagné ! Il est dans ta garde-robe' : `Réussis les 3 défis · ${done} / 3`, () => { if (known) slot = W.ITEMS[wk.item].slot; wardrobe(); }, { icon: 'ghost' });

      const chips = el('div', 'chips');
      for (const [id, name] of [['all', 'Tous'], ['done', 'Réussis'], ['todo', 'À faire']]) {
        const b = button('chip', t(name), () => { filter = id; page.draw(); });
        b.setAttribute('aria-pressed', filter === id);
        chips.append(b);
      }
      const grid = el('ul', 'list tasks');
      grid.append(...W.TROPHIES.filter((x) => filter === 'all' || (filter === 'done') === fame.done.includes(x.id)).map((x) => {
        const ok = fame.done.includes(x.id);
        const v = Math.min(x.goal, x.value(d.stats, fame.done));
        const li = el('li', ok ? 'ok' : '');
        li.innerHTML = ic(ok ? x.icon : 'lock');
        const w = el('div');
        const head = el('p', 'head');
        head.append(el('b', '', t(x.name)), rarity(x.rarity));
        const reward = W.ITEMS[x.reward];
        w.append(head, el('span', 'wrap', t(x.desc)), barOf(v / x.goal), el('span', '', ok ? `${t(`Réussi le ${new Date(d.trophies[x.id] || Date.now()).toLocaleDateString(window.KV_LOCALE)}`)} · ${t(reward ? reward.name : 'Konverto en or')}` : `${v} / ${x.goal} · ${t('Récompense surprise')}`));
        li.append(w);
        return li;
      }));
      body.append(top, chest, fire, season, ui.head('Défis de la semaine'), ui.note(`Nouveaux défis dans ${time}`), list, prize, ui.head(`${t('Succès')} · ${fame.done.length} / ${W.TROPHIES.length}`), chips, grid);
    }, () => { page = null; });
    syncNow();
  }

  /* ---------- Konverto et sa garde-robe ---------- */
  const PRAISE = ['Oh, c’est joli ça !', 'Trop classe !', 'Je me sens tout beau.', 'J’adore !', 'Ça me va bien, non ?', 'Wouah, quel style !'];
  const PRAISE_R = { epic: ['Épique ! Je suis un héros !', 'Regarde-moi ça, c’est épique !'], mythic: ['Waouh… je brille !', 'Mythique ! Personne n’a ça !'], extra: ['Chut… c’est notre secret !'] };
  const TICKLE = ['Hihi, ça chatouille !', 'Hé ! Arrête, hihi !', 'Encore !', 'Coucou toi !'];
  const any = (l) => l[Math.floor(Math.random() * l.length)];
  let slot = 'head';
  let viewer = null;
  let room = null; // la page de la garde-robe
  let bubble = null;
  let bubbleTimer = 0;
  function say(text) {
    if (!bubble) return;
    bubble.textContent = t(text);
    bubble.classList.add('on');
    viewer?.react('talk');
    clearTimeout(bubbleTimer);
    const b = bubble;
    bubbleTimer = setTimeout(() => b.classList.remove('on'), 2600);
  }
  function wear(s, id) {
    if ((look[s] || null) === id) return;
    const l = { ...look };
    if (id) l[s] = id; else delete l[s];
    look = W.compatible(l, s);
    if (s === 'body' || s === 'accent') delete look.skin; // choisir une couleur enlève le skin
    d.look = look;
    d.lookAt = Date.now();
    viewer?.setLook(look, { celebrate: !!id });
    if (id) {
      const r = (s === 'skin' ? W.SKINS[id] : W.ITEMS[id])?.rarity;
      say(any(PRAISE_R[r === 'dev' || r === 'owner' ? 'mythic' : r] || PRAISE));
      bump({ outfits: 1 });
    } else { say('Hop, au naturel !'); store(); syncSoon(); K.fire('grown'); }
    room?.shelves();
  }
  function wardrobe() {
    if (room) return room.shelves();
    let over = false;
    const stage = el('div', 'stage kv3d');
    const canvas = el('canvas');
    bubble = el('p', 'bubble');
    const turn = (dir, m, label) => { const b = button('orb', '', () => { viewer?.turn(dir); move(m); }); b.setAttribute('aria-label', t(label)); b.innerHTML = ic(m === 'L' ? 'back' : 'next'); return b; };
    stage.append(canvas, bubble, turn(-0.12, 'L', 'Tourner à gauche'), turn(0.12, 'R', 'Tourner à droite'));
    let from = null;
    let tickled = 0;
    canvas.addEventListener('pointerdown', (e) => { from = [e.clientX, e.clientY]; });
    canvas.addEventListener('pointerup', (e) => {
      if (!from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 6) return;
      move('T');
      if (Date.now() - tickled < 700) return;
      tickled = Date.now();
      say(any(TICKLE));
    });
    const tabs = el('div', 'chips');
    const box = el('div', 'grid');
    const count = el('p', 'small');
    const p = open('Mon Konverto', (body) => body.append(stage, tabs, box, count, button('btn ghost wide', t('Partager'), share), button('btn ghost wide', t('Autocollants'), stickers)), () => {
      over = true;
      room = null;
      bubble = null;
      viewer?.dispose();
      viewer = null;
      paint();
    });
    room = { page: p, shelves: () => { if (p.open) shelves(tabs, box, count); } };
    room.shelves();
    three().then((D) => {
      if (over) return;
      viewer = D.createKonverto(canvas, { look });
      viewer.react('wave');
      setTimeout(() => say(fresh.length ? 'J’ai de nouveaux habits ! On essaie ?' : 'Coucou ! On s’habille ?'), 500);
    }, () => { count.textContent = t('Konverto n’a pas pu se charger. Vérifie ta connexion.'); });
  }
  const rank = (it) => (W.RARITY[it.rarity] ? Object.keys(W.RARITY).indexOf(it.rarity) : { dev: 10, owner: 11 }[it.rarity] || 9);
  function shelves(tabs, box, count) {
    const mine = items();
    const sk = skins();
    count.textContent = `${t(`${mine.size} / ${Object.keys(W.ITEMS).length} habits`)} · ${t(`Niv. ${fame.level.level}`)}`;
    tabs.replaceChildren(...[...W.SLOTS, { id: 'skin', name: 'Skins' }, { id: 'colors', name: 'Couleurs' }].map((s) => {
      const b = button(`chip${fresh.some((id) => W.slotOf(id) === s.id) ? ' new' : ''}`, t(s.name), () => { slot = s.id; shelves(tabs, box, count); });
      b.setAttribute('aria-pressed', s.id === slot);
      return b;
    }));
    tabs.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    box.classList.toggle('colors', slot === 'colors');
    if (slot === 'colors') return colors(box);
    const shut = [...sk].filter((id) => !W.SKINS[id]);
    if (shut.length && slot === 'skin') Promise.all(shut.map((id) => window.KExtra.open(id))).then(() => slot === 'skin' && shelves(tabs, box, count), () => {});
    const here = slot;
    const has = (id) => (here === 'skin' ? sk : mine).has(id);
    const all = here === 'skin' ? Object.entries(W.SKINS).filter(([id, it]) => !it.role || sk.has(id)) : Object.entries(W.ITEMS).filter(([, it]) => it.slot === here);
    const none = button('item', undefined, () => wear(here, null));
    none.innerHTML = '<span class="thumb none"></span>';
    none.append(el('b', '', t('Rien')));
    none.setAttribute('aria-pressed', !look[here]);
    const got = all.filter(([id]) => has(id)).sort(([, a], [, b]) => rank(a) - rank(b));
    box.replaceChildren(none, ...got.map(([id, it]) => {
      const b = button(`item${fresh.includes(id) ? ' new' : ''}`, undefined, () => wear(here, look[here] === id ? null : id));
      b.setAttribute('aria-pressed', look[here] === id);
      const img = el('img', 'thumb');
      img.alt = '';
      b.append(img, el('b', '', t(it.name)), rarity(it.rarity));
      three().then((D) => D.itemThumb(id, it.slot || 'skin', look.accent)).then((src) => { img.src = src; }, () => {});
      return b;
    }));
    if (all.length > got.length) {
      const b = button('item', undefined, () => say('Surprise ! Ouvre des coffres et réussis des succès pour le découvrir.'));
      b.append(el('span', 'thumb ask', '?'), el('b', '', t('À découvrir')), el('span', 'small', `+${all.length - got.length}`));
      box.append(b);
    }
    // Les nouveautés de cette case ont été vues
    const rest = fresh.filter((id) => W.slotOf(id) !== here);
    if (rest.length !== fresh.length) { fresh = rest; store(); K.fire('grown'); }
  }
  function colors(box) {
    const lv = fame.level.level;
    three().then((D) => {
      if (slot !== 'colors') return;
      const part = (list, key, palette, title) => {
        const row = el('div', 'dots');
        row.append(...list.map((c) => {
          const ok = c.trophy ? fame.done.includes(c.trophy) : lv >= c.level;
          const b = button('dot', undefined, () => { if (ok) return wear(key, c.id); viewer?.react('sad'); say(c.trophy ? 'Celle-là, il faut tous les succès !' : `Monte au niveau ${c.level} pour celle-là !`); });
          const i = el('i', '', ok ? '' : '?');
          if (ok) i.style.background = `#${palette[c.id].toString(16).padStart(6, '0')}`;
          b.append(i, el('span', '', ok ? t(c.name) : c.trophy ? t('Tous les succès') : t(`Niv. ${c.level}`)));
          b.setAttribute('aria-pressed', look[key] === c.id);
          return b;
        }));
        return [ui.head(title), row];
      };
      box.replaceChildren(...part(W.BODY, 'body', D.BODY_COLORS, 'Couleur du corps'), ...part(W.ACCENT, 'accent', D.ACCENT_COLORS, 'Antenne et oreilles'));
    }, () => {});
  }

  /* ---------- Autocollants ---------- */
  function stickers() {
    const C = window.KChat;
    let src = '';
    let on = 'wave';
    open('Autocollants', (body, page) => {
      const big = el('img', 'sticker-big');
      big.alt = '';
      const grid = el('div', 'ck-emotes');
      const pick = async (id) => {
        on = id;
        for (const b of grid.children) b.setAttribute('aria-pressed', b.dataset.id === id);
        const s = await C.sticker(three, look, id);
        if (on === id && page?.open !== false) big.src = src = s;
      };
      grid.append(...C.EMOTES.map(([id, name, need]) => {
        const b = button('', '', () => pick(id));
        b.dataset.id = id;
        b.disabled = fame.level.level < need;
        b.innerHTML = '<img alt=""><span></span>';
        $('span', b).textContent = t(b.disabled ? `Niveau ${need}` : name);
        C.still(three, look, id).then((s) => { $('img', b).src = s; }, () => {});
        return b;
      }));
      const blob = () => new Blob([Uint8Array.from(atob(src.split(',')[1]), (c) => c.charCodeAt(0))], { type: 'image/png' });
      const ready = () => { if (!src) throw new Error('Un instant, Konverto prend la pose'); };
      body.append(big, el('p', 'small', t('Ton Konverto du moment, avec un fond transparent. Colle-le dans WhatsApp, Discord ou ailleurs.')), grid,
        button('btn wide', t('Copier'), async () => { ready(); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob() })]); toast('Autocollant copié : colle-le où tu veux'); bump({ shares: 1 }); }),
        button('btn ghost wide', t('Enregistrer'), async () => { ready(); await K.save(new File([blob()], `konverto-${on}.png`, { type: 'image/png' })); bump({ shares: 1 }); }));
      pick('wave').catch((e) => toast(e.message));
    });
  }

  /* ---------- Partager ---------- */
  async function share() {
    const D = await three();
    const src = await (viewer ? viewer.snapshot(900) : D.renderLook(look, 900));
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = Object.assign(el('canvas'), { width: 1080, height: 1350 });
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 1080, 1350);
    bg.addColorStop(0, '#1b1f28');
    bg.addColorStop(1, '#07080c');
    g.fillStyle = bg;
    g.fillRect(0, 0, 1080, 1350);
    const glow = g.createRadialGradient(540, 620, 40, 540, 620, 520);
    glow.addColorStop(0, 'rgba(198,244,92,0.28)');
    glow.addColorStop(1, 'rgba(198,244,92,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, 1080, 1350);
    g.drawImage(img, 90, 150, 900, 900);
    g.textAlign = 'center';
    const line = (text, y, font, color) => { g.font = `${font} "Onest", -apple-system, sans-serif`; g.fillStyle = color; g.fillText(text, 540, y); };
    line(t(`Le Konverto de @${K.ses.me.pseudo}`), 1140, '600 60px', '#fff');
    line(t(`Niveau ${fame.level.level} · ${fame.done.length} succès · ${items().size} habits`), 1200, '500 38px', 'rgba(255,255,255,0.65)');
    line(t('Konvert · gratuit, sans pub'), 1290, '500 30px', 'rgba(255,255,255,0.4)');
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    window.shelf.view(new File([blob], 'konverto.png', { type: 'image/png' }));
    say('Montre-moi à tout le monde !');
    bump({ shares: 1 });
  }

  /* ---------- Démarrage ---------- */
  // Le rôle vient du compte : personne ne peut se le donner
  async function team() {
    const r = await get(`roles/${K.ses.uid}`).catch((e) => (e.status === 403 ? null : undefined));
    if (r === undefined) return; // hors ligne : on garde l'ancien
    role = ['owner', 'admin'].includes(r?.role) ? r.role : '';
    extras = role ? (((await get('extras/skins').catch(() => null))?.ids || '').split(/\s+/).filter(window.KExtra.isId)) : [];
    store();
    look = clean(d.look || {});
    paint();
  }
  K.on('start', async () => {
    let old = null;
    try { old = JSON.parse(localStorage[own(K.ses.uid)] || 'null'); } catch { /* illisible */ }
    if (old?.d) ({ d, seen, fresh, ready, role, extras } = { fresh: [], extras: [], role: '', ...old });
    d.stats ||= {};
    d.trophies ||= {};
    const day = DAY();
    if (!(d.stats.days || []).includes(day)) d.stats.days = [...(d.stats.days || []), day].slice(-60);
    levelled();
    look = clean(d.look || {});
    K.fire('grown');
    await team();
    await syncNow();
    check();
  });
  setInterval(() => { if (!document.hidden) syncNow(); }, 5 * 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncSoon(1500); else if (K.ses) syncNow(); });

  // L'accueil montre mon Konverto dans sa tenue. L'image est gardée : la 3D ne se charge que s'il a changé
  let dressing = false;
  async function hello() {
    if (!K.ses || dressing) return;
    const img = K.$('#hello img');
    const key = JSON.stringify(look);
    let had = null;
    try { had = JSON.parse(localStorage.konvertHello || 'null'); } catch { /* refaite */ }
    if (key === JSON.stringify({ body: 'white', accent: 'orange' })) { img.src = '/app/hello.webp'; return; }
    if (had?.key === key) { img.src = had.src; return; }
    dressing = true;
    try {
      const src = await three().then((D) => D.renderLook(look, 480));
      img.src = src;
      const c = Object.assign(el('canvas'), { width: 480, height: 480 });
      await img.decode();
      c.getContext('2d').drawImage(img, 0, 0);
      const small = c.toDataURL('image/webp', 0.86);
      try { localStorage.konvertHello = JSON.stringify({ key, src: small.length < src.length ? small : src }); } catch { /* plein : refaite la prochaine fois */ }
    } catch { /* il reste comme il était */ } finally { dressing = false; }
  }
  K.$('#hello').addEventListener('click', wardrobe);
  K.on('start', () => setTimeout(hello, 1200));
  K.on('show', (v) => { if (v === 'dl') hello(); });
  K.on('grown', hello);

  return {
    hall, wardrobe, words, syncNow, lookOf,
    get pc() { return pc; }, get role() { return role; }, get stats() { return d.stats; }, get level() { return fame.level.level; }, get done() { return fame.done.length; }, get look() { return look; }, get chests() { return left(); }, get news() { return fresh.length; },
    // Le fichier de sauvegarde : reprendre une ancienne progression ne fait jamais rien perdre
    export: () => d,
    async import(old) { d = window.KProgress.merge(d, null, old); seen = null; levelled(); store(); await syncNow(); check(true); },
  };
})();
