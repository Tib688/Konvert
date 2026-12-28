// Progression (statistiques, succès, coffres, garde-robe) : la même sur l'ordinateur et sur le téléphone.
// Chaque appareil garde ce qu'il a vu la dernière fois ; en se retrouvant, on ajoute seulement ce qui a changé depuis.
(() => {
  const COUNT = ['downloads', 'conversions', 'bytes', 'photos', 'keeps', 'outfits', 'gifs', 'sounds', 'playlists', 'shares', 'favs', 'night'];
  const LISTS = ['chestItems', 'seasonal', 'weeklyItems', 'streakItems', 'extraSkins'];
  const WEEKLY_XP = 15;
  const num = (v) => Math.max(0, Number(v) || 0);
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  const union = (a, b) => [...new Set([...list(a), ...list(b)])].sort();
  const clone = (v) => (v ? JSON.parse(JSON.stringify(v)) : null);
  // l : ici, s : vu la dernière fois, r : dans le compte. Sans dernière fois, on garde le plus grand : rien n'est compté deux fois.
  const add = (l, s, r) => (s === undefined ? Math.max(num(l), num(r)) : num(r) + Math.max(0, num(l) - num(s)));

  function counts(l = {}, s, r = {}) {
    const out = {};
    for (const k of COUNT) out[k] = add(l[k], s && num(s[k]), r[k]);
    out.formats = {};
    for (const f of Object.keys({ ...l.formats, ...r.formats }).sort()) out.formats[f] = add(l.formats?.[f], s && num(s.formats?.[f]), r.formats?.[f]);
    return out;
  }
  // Ce qui a été fait depuis le début de la semaine
  const since = (st = {}, base = {}) => {
    const out = { formats: {} };
    for (const k of COUNT) out[k] = Math.max(0, num(st[k]) - num(base[k]));
    for (const f of Object.keys(st.formats || {})) out.formats[f] = Math.max(0, num(st.formats[f]) - num(base.formats?.[f]));
    return out;
  };
  const baseFrom = (st, done) => {
    const out = { formats: {} };
    for (const k of COUNT) out[k] = Math.max(0, st[k] - num(done[k]));
    for (const f of Object.keys(st.formats)) out.formats[f] = Math.max(0, st.formats[f] - num(done.formats?.[f]));
    return out;
  };

  function merge(l, s, r) {
    l = l || {};
    if (!r) { s = null; r = {}; }
    const m = {};
    m.stats = counts(l.stats, s ? s.stats || {} : undefined, r.stats);
    m.stats.days = union(l.stats?.days, r.stats?.days).slice(-370);

    m.trophies = {};
    for (const [id, at] of [...Object.entries(l.trophies || {}), ...Object.entries(r.trophies || {})]) m.trophies[id] = Math.min(m.trophies[id] || Infinity, num(at)) || 1;

    // Défis : la semaine la plus récente, avec les progrès des deux appareils
    const [lw, rw, sw] = [l.weekly, r.weekly, s?.weekly];
    let twice = 0; // défis réussis des deux côtés : l'expérience n'est donnée qu'une fois
    let wonTwice = 0;
    if (lw || rw) {
      const key = !lw ? rw.key : !rw ? lw.key : lw.key > rw.key ? lw.key : rw.key;
      const mine = lw?.key === key;
      const theirs = rw?.key === key;
      const here = mine ? since(l.stats, lw.base) : s ? since(l.stats, s.stats) : {};
      const there = theirs ? since(r.stats, rw.base) : {};
      const seen = mine && sw?.key === key ? since(s.stats, sw.base) : s && !mine ? {} : undefined;
      const done = counts(here, seen, there);
      m.weekly = { key, base: baseFrom(m.stats, done), done: {}, won: !!((mine && lw.won) || (theirs && rw.won)) };
      if (mine) Object.assign(m.weekly.done, lw.done);
      if (theirs) for (const [id, at] of Object.entries(rw.done || {})) m.weekly.done[id] = Math.min(m.weekly.done[id] || Infinity, num(at));
      if (s && mine && theirs) {
        const old = sw?.key === key ? sw : {};
        twice = Object.keys(lw.done || {}).filter((id) => !old.done?.[id] && rw.done?.[id]).length;
        wonTwice = lw.won && !old.won && rw.won ? 1 : 0;
      }
    }
    m.weeklyXp = add(l.weeklyXp, s && num(s.weeklyXp), r.weeklyXp) - twice * WEEKLY_XP;
    m.weeklyWins = add(l.weeklyWins, s && num(s.weeklyWins), r.weeklyWins) - wonTwice;
    for (const k of LISTS) m[k] = union(l[k], r[k]);
    const chest = r.chests || l.chests;
    if (chest) m.chests = { base: Math.max(num(l.chests?.base), num(r.chests?.base)), opened: Math.max(add(l.chests?.opened, s && num(s.chests?.opened), r.chests?.opened), m.chestItems.length) };
    // La dernière tenue choisie
    const newer = num(l.lookAt) >= num(r.lookAt) && (l.look || !r.look) ? l : r;
    if (newer.look) { m.look = newer.look; m.lookAt = num(newer.lookAt); }
    return clone(m);
  }

  const text = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
  const same = (a, b) => text(a) === text(b);

  // d : { read, seen, get, put, apply }. put rend false quand un autre appareil vient d'écrire : on recommence.
  async function sync(d) {
    for (let i = 0; i < 4; i++) {
      const local = clone(await d.read());
      const doc = await d.get();
      const all = merge(local, clone(d.seen()), doc?.data || null);
      if (!same(all, doc?.data) && !(await d.put(all, doc?.time))) continue;
      await d.apply(merge(await d.read(), local, all), all);
      return all;
    }
    return null;
  }
  window.KProgress = { COUNT, merge, same, sync, clone };
})();
