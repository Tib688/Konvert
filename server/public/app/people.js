// Amis : leur profil avec leur Konverto, les suggestions et les personnes bloquées.
window.people = (() => {
  const K = window.Konvert;
  const { t, $, get, put, del, commit, find, toast, pair, photoOf, row } = K;
  const { open, ui, menu } = window.pages;
  const { el } = ui;
  const KEYS = ['head', 'face', 'neck', 'outfit', 'back', 'ears', 'fx', 'body', 'accent', 'skin'];
  // Un Konverto écrit par quelqu'un d'autre : rien d'inconnu ne passe
  function lookOf(text) {
    let l = {};
    try { l = typeof text === 'string' ? JSON.parse(text || '{}') : text || {}; } catch { /* illisible */ }
    return Object.fromEntries(KEYS.filter((k) => /^[a-z0-9]{0,16}$/.test(l?.[k] ?? '!')).map((k) => [k, l[k]]));
  }
  // Konverto en 3D n'est chargé qu'au moment où on en a besoin
  let k3d = null;
  const three = () => (k3d ||= import('/app/k/konverto3d.js').then(async () => { await window.Konverto3D.ready; return window.Konverto3D; }).catch((e) => { k3d = null; throw e; }));
  const DEF = { body: 'white', accent: 'orange' };
  const faces = new Map();
  async function paint(node, text) {
    const look = { ...DEF, ...lookOf(text) };
    const key = JSON.stringify(look);
    try {
      if (!faces.has(key)) faces.set(key, three().then((D) => D.renderLook(look, 128)).catch((e) => { faces.delete(key); throw e; }));
      const src = await faces.get(key);
      node.textContent = '';
      node.classList.add('kv');
      node.style.backgroundImage = `url("${src}")`;
    } catch { /* la lettre reste */ }
  }

  // La photo de profil quand il y en a une, sinon le Konverto
  async function portrait(node, uid, name, look) {
    const p = K.photo(uid);
    const src = typeof p === 'string' ? p : await p;
    if (src) K.face(node, name, src);
    else if (look) await paint(node, look);
  }

  function profile(f) {
    let viewer = null;
    let over = false;
    const page = open(`@${f.pseudo}`, (body) => {
      const stage = el('div', 'stage kv3d');
      const canvas = el('canvas');
      stage.append(canvas);
      const who = el('div', 'me');
      const av = el('span', 'av');
      const words = el('div');
      words.append(el('b', '', ''), el('span', '', f.level ? `${t(`Niveau ${f.level}`)} · ${t('Succès')} ${f.trophies || 0}` : t('Konverto pas encore habillé')));
      who.append(av, words);
      const bio = el('p');
      body.append(stage, who, bio,
        ui.button('btn wide', t('Écrire'), async () => { await page.close(); K.openChat(f); }),
        ui.button('btn ghost wide', t('Envoyer un fichier'), () => { page.close(); K.openChat(f); $('#clip-in').click(); }),
        ui.button('btn ghost wide bad', t('Retirer ou bloquer'), () => menu(`@${f.pseudo}`, [
          ['Retirer de mes amis', async () => { await commit([del(`friends/${pair(K.ses.uid, f.uid)}`)]); toast(t(`@${f.pseudo} n’est plus dans tes amis`)); page.close(); K.loadFriends(); }, true],
          ['Bloquer', async () => { await block(f); toast(t(`@${f.pseudo} est bloqué`)); page.close(); K.loadFriends(); }, true],
        ])));
      K.face(av, f.pseudo);
      get(`cards/${f.uid}`).then((c) => {
        if (!c) return;
        words.firstChild.textContent = c.name || '';
        bio.textContent = c.bio || '';
        K.face(av, f.pseudo, photoOf(c.avatar));
      }, () => {});
      three().then((D) => {
        if (over) return;
        viewer = D.createKonverto(canvas, { look: { ...DEF, ...lookOf(f.look) } });
        setTimeout(() => viewer?.react('wave'), 300);
      }, () => stage.remove());
    }, () => { over = true; viewer?.dispose(); viewer = null; });
  }
  async function block(f) {
    const me = K.ses.uid;
    await commit([put(`blocks/${me}_${f.uid}`, { from: me, to: f.uid, pseudo: f.pseudo }), del(`friends/${pair(me, f.uid)}`), del(`requests/${f.uid}_${me}`), del(`requests/${me}_${f.uid}`)]);
  }

  /* ---------- Suggestions : seulement si on les active, et seulement des amis d'amis d'accord eux aussi ---------- */
  let on = false;
  let at = 0;
  let last = { friends: [], known: [] };
  const few = (l, n) => l.slice(0, n);
  const agreed = async (u) => !!(await get(`discover/${u}`).catch(() => null));
  async function publish(friends) {
    const me = K.ses.uid;
    const mine = await get(`looks/${me}`);
    const ok = await Promise.all(few(friends, 100).map((f) => agreed(f.uid)));
    const list = few(friends, 100).filter((_, i) => ok[i]).map((f) => [f.uid, f.pseudo]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    await commit([put(`discover/${me}`, { pseudo: K.ses.me.pseudo, look: JSON.stringify(lookOf(mine?.look)), level: mine?.level || '1' }), put(`circles/${me}`, { list: JSON.stringify(list) })]);
  }
  async function suggest(friends, known) {
    const skip = new Set([K.ses.uid, ...friends.map((f) => f.uid), ...known]);
    const found = new Map();
    const circles = await Promise.all(few(friends, 40).map(async (f) => [f.pseudo, await get(`circles/${f.uid}`).catch(() => null)]));
    for (const [via, c] of circles) {
      let list = [];
      try { list = JSON.parse(c?.list || '[]'); } catch { /* illisible */ }
      for (const x of few(Array.isArray(list) ? list : [], 100)) {
        const [u, p] = Array.isArray(x) ? x : [];
        if (!/^[A-Za-z0-9:-]{6,64}$/.test(u) || !/^[a-z0-9._]{3,24}$/.test(p) || skip.has(u)) continue;
        const e = found.get(u) || { uid: u, pseudo: p, via: [] };
        e.via.push(via);
        found.set(u, e);
      }
    }
    const best = few([...found.values()].sort((a, b) => b.via.length - a.via.length || a.pseudo.localeCompare(b.pseudo)), 12);
    const docs = await Promise.all(best.map((x) => get(`discover/${x.uid}`).catch(() => null)));
    return best.map((x, i) => ({ ...x, ...docs[i], uid: x.uid })).filter((x, i) => docs[i]);
  }
  async function refresh(now) {
    if (!now && Date.now() - at < 5 * 60e3) return;
    at = Date.now();
    try {
      const blocked = await find('blocks', 'from', K.ses.uid);
      K.blocked = new Set(blocked.map((b) => b.to));
      on = await agreed(K.ses.uid);
      let list = [];
      if (on) {
        await publish(last.friends);
        list = await suggest(last.friends, [...last.known, ...blocked.map((b) => b.to)]);
      }
      draw(list, blocked);
    } catch { at = 0; }
  }
  function draw(list, blocked) {
    const box = $('#meet');
    box.replaceChildren(ui.flip('Suggestions d’amis', 'Tu vois les amis de tes amis, et ils peuvent te voir aussi. Seuls ton pseudo et ton Konverto sont montrés.', on, async (v) => {
      if (v) await publish(last.friends);
      else await commit([del(`circles/${K.ses.uid}`), del(`discover/${K.ses.uid}`)]);
      await refresh(true);
    }));
    if (on) {
      const ul = el('ul', 'list');
      ul.append(...list.map((x) => {
        const sub = x.via.length === 1 ? `Ami de @${x.via[0]}` : x.via.length === 2 ? `Ami de @${x.via[0]} et @${x.via[1]}` : `${x.via.length} amis en commun`;
        const li = row(`@${x.pseudo}`, t(sub), [['Ajouter', 'btn sm', async () => { await K.addFriend(x.pseudo); K.loadFriends(); refresh(true); }]], true);
        paint($('.av', li), x.look);
        return li;
      }));
      box.append(ul);
      if (!list.length) box.append(ui.note('Personne à te proposer pour l’instant'));
    }
    if (blocked.length) {
      const ul = el('ul', 'list');
      ul.append(...blocked.map((b) => row(`@${b.pseudo}`, t('Ne peut plus t’écrire ni te demander en ami'), [['Débloquer', 'x', async () => { await commit([del(`blocks/${K.ses.uid}_${b.to}`)]); refresh(true); }]], true)));
      box.append(ui.head('Personnes bloquées'), ul);
    }
  }
  K.on('friends', (x) => { last = x; refresh(); });
  return { profile, paint, portrait, three, lookOf };
})();
