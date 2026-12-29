// Groupes : écrire à plusieurs amis à la fois. On y ajoute ses amis, une personne à la fois (la base vérifie chaque amitié).
window.groups = (() => {
  const K = window.Konvert;
  const { t, $, get, put, del, commit, find, toast, ask, token, BASE, NAME, plain, row, fresh } = K;
  const { open, ui, menu, input } = window.pages;
  const { el } = ui;
  const MAX = 20;
  const path = (id) => `groups/${id}`;
  const gone = () => new Error('Ce groupe n’existe plus');
  let list = [];
  const named = new Map();

  async function load() {
    const me = K.ses.uid;
    // Vide tant que la base ne connaît pas les groupes
    const l = await find('groups', 'members', me, 'ARRAY_CONTAINS').catch((e) => { if (e.status === 403) return []; throw e; });
    // Mon nouveau pseudo, dans les groupes qui montrent encore l'ancien
    const by = K.ses.me.pseudo;
    for (const g of l) if (g.names[me] !== by && named.get(g.id) !== by) {
      named.set(g.id, by);
      commit([{ update: { name: `${NAME}/${path(g.id)}`, fields: { names: { mapValue: { fields: { [me]: { stringValue: by } } } } } }, updateMask: { fieldPaths: [`names.\`${me}\``] }, currentDocument: { exists: true } }]).catch(() => {});
    }
    list = l.map((g) => ({ ...g, unread: g.unread.includes(me) })).sort((a, b) => Date.parse(b.last) - Date.parse(a.last));
    for (const g of list) if (g.unread && K.who?.uid !== g.id) whoCalls(g, told); else called.delete(g.id);
    told = true;
    return list;
  }
  // Quelqu'un me mentionne dans un groupe pas encore lu : { last : dernier message regardé, id, by }
  const called = new Map();
  let told = false;
  async function whoCalls(g, tell) {
    const old = called.get(g.id);
    if (old?.last === g.last) return;
    const now = { id: '', by: '', ...old, last: g.last };
    called.set(g.id, now);
    const me = K.ses.uid;
    const rows = await K.asked(path(g.id), { from: [{ collectionId: 'messages' }], where: { fieldFilter: { field: { fieldPath: 'at' }, op: 'GREATER_THAN', value: { timestampValue: old?.last || g.seen?.[me] || '1970-01-01T00:00:00Z' } } }, orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }], limit: 10 }).catch(() => []);
    if (called.get(g.id) !== now) return;
    for (const r of rows) {
      if (!r.document) continue;
      const m = plain(r.document);
      if (m.from === me) return; // j'étais là après
      if (K.blocked?.has(m.from) || !window.KChat.calls({ ...m, more: window.KChat.more(m.more) }, me)) continue;
      if (m.id === now.id) return;
      Object.assign(now, { id: m.id, by: m.by });
      if (tell) toast(t(`@${m.by} t’a mentionné dans « ${g.name} »`));
      return draw();
    }
  }
  const one = (id) => list.find((g) => g.id === id);
  const room = (id) => { const g = one(id); return g && { uid: g.id, group: true, pseudo: g.name }; };
  const names = (id) => { const g = one(id); return g ? g.members.map((u) => (u === K.ses.uid ? t('Toi') : `@${g.names[u]}`)).join(', ') : ''; };

  // Change le groupe à partir de ce qu'il est maintenant ; recommence si quelqu'un vient de le changer
  async function change(id, edit) {
    for (let i = 0; i < 4; i++) {
      const d = await ask(`${BASE}/${path(id)}`, null, 'GET', await token()).catch((e) => { throw e.status === 404 || e.status === 403 ? gone() : e; });
      const o = edit(plain(d));
      try { return await commit([{ ...put(path(id), o), updateMask: { fieldPaths: Object.keys(o) }, currentDocument: { updateTime: d.updateTime } }]); } catch (e) { if (e.status !== 400 && e.status !== 409) throw e; }
    }
    throw new Error('Le groupe vient de changer, réessaie');
  }
  // La photo du groupe, ou l'icône. Écrite par quelqu'un d'autre : une vraie image, petite, ou rien.
  const photoOf = (g) => ((g?.photo || '').length <= 40000 ? K.photoOf(g?.photo) : '');
  function face(s, g) { const p = photoOf(g); K.face(s, '', p); if (!p) s.innerHTML = ui.ic('users'); }
  async function picture(file) {
    let p = '';
    for (const side of [192, 144, 96]) { p = await K.square(file, side); if (p.length <= 40000) return p; }
    throw new Error('Cette image ne peut pas être utilisée');
  }
  const setPhoto = (id, photo) => change(id, () => ({ photo })).catch((e) => { throw e.status === 403 ? new Error('La photo de groupe n’est pas encore ouverte. Réessaie un peu plus tard.') : e; });
  // Un bouton qui ouvre les photos du téléphone
  function chooser(use) {
    const i = Object.assign(el('input'), { type: 'file', accept: 'image/*', hidden: true });
    i.addEventListener('change', async () => { try { if (i.files[0]) await use(await picture(i.files[0])); } catch (e) { toast(e.message); } i.value = ''; });
    return i;
  }
  const only = (g, l) => Object.fromEntries(l.map((u) => [u, g.names[u]]));
  async function add(id, f) {
    const pseudo = K.looks.get(f.uid)?.pseudo || f.pseudo; // celui d'aujourd'hui
    await change(id, (g) => {
      if (g.members.includes(f.uid)) throw new Error('Cette personne est déjà dans le groupe');
      if (g.members.length >= MAX) throw new Error('Ce groupe est complet : 20 personnes au maximum');
      const members = [...g.members, f.uid];
      return { members, names: { ...only(g, g.members), [f.uid]: pseudo }, unread: [...g.unread, f.uid] };
    }).catch((e) => { throw e.status === 403 ? new Error('Tu peux seulement ajouter tes amis') : e; });
  }
  // Retirer quelqu'un, ou partir. Le dernier efface le groupe et ses messages.
  async function remove(id, uid) {
    const g = await get(path(id));
    if (!g) throw gone();
    if (g.members.length === 1 && g.members[0] === uid) {
      for (let i = 0; i < 40; i++) {
        const r = await ask(`${BASE}/${path(id)}/messages?pageSize=100&mask.fieldPaths=from`, null, 'GET', await token());
        const l = (r.documents || []).map((d) => ({ delete: d.name }));
        if (!l.length) break;
        for (let k = 0; k < l.length; k += 8) await commit(l.slice(k, k + 8));
      }
      return commit([del(path(id))]);
    }
    return change(id, (x) => {
      const members = x.members.filter((u) => u !== uid);
      return { members, names: only(x, members), unread: x.unread.filter((u) => u !== uid), owner: x.owner === uid ? members[0] : x.owner };
    });
  }
  const seen = (id) => { const g = one(id); if (g) g.unread = false; called.delete(id); return commit([{ ...put(path(id), {}), updateMask: {}, updateTransforms: [{ fieldPath: 'unread', removeAllFromArray: { values: [{ stringValue: K.ses.uid }] } }, ...(localStorage.konvertSeen === '0' ? [] : [{ fieldPath: `seen.\`${K.ses.uid}\``, setToServerValue: 'REQUEST_TIME' }])], currentDocument: { exists: true } }]); };
  async function deliver(f, id, o) {
    const me = K.ses.uid;
    const by = K.ses.me.pseudo;
    for (let i = 0; ; i++) {
      const g = await get(path(f.uid)).catch((e) => { throw e.status === 403 ? new Error('Tu n’es plus dans ce groupe') : e; });
      if (!g) throw gone();
      if (g.names[me] !== by) await change(f.uid, (x) => ({ names: { ...only(x, x.members), [me]: by } }));
      const others = g.members.filter((u) => u !== me).map((u) => ({ stringValue: u }));
      // Plus on parle, plus la maison se remplit. Refusé si c'est trop rapproché : renvoyé sans.
      const grows = !i && Date.now() - Date.parse(g.last) > 11000;
      try {
        const r = await commit([
          put(`${path(f.uid)}/messages/${id}`, { from: me, by, ...o }, { currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }),
          { ...put(path(f.uid), {}), updateMask: {}, currentDocument: { exists: true }, updateTransforms: [{ fieldPath: 'last', setToServerValue: 'REQUEST_TIME' }, ...(grows ? [{ fieldPath: 'talk', increment: { integerValue: '1' } }] : []), ...(others.length ? [{ fieldPath: 'unread', appendMissingElements: { values: others } }] : [])] },
        ]);
        const at = Object.keys(window.KChat.more(o.more)?.at || {});
        window.pings.ring(token, { kind: 'group', to: f.uid, ...(at.length && { at }) });
        return r.writeResults[0].transformResults[0].timestampValue;
      } catch (e) { if (e.status !== 403) throw e; if (i) throw new Error('Tu n’es plus dans ce groupe'); } // quelqu'un est peut-être parti au même moment
    }
  }

  /* ---------- À l'écran ---------- */
  function draw() {
    const box = $('#groups');
    if (!K.pals.length && !list.length) return box.replaceChildren();
    const ul = el('ul', 'list');
    ul.append(...list.map((g) => {
      const li = row(g.name, g.unread ? t(called.get(g.id)?.by ? `@${called.get(g.id).by} t’a mentionné` : 'Nouveau message') : names(g.id), [['Écrire au groupe', 'btn sm ghost', () => K.openChat(room(g.id))]], true);
      face($('.av', li), g);
      $('.btn', li).innerHTML = ui.ic('send');
      $('.btn', li).setAttribute('aria-label', t('Écrire au groupe'));
      const b = el('button', 'open');
      b.type = 'button';
      b.setAttribute('aria-label', g.name);
      b.addEventListener('click', () => page(g.id));
      li.prepend(b);
      return fresh(g.id, li);
    }));
    box.replaceChildren(ui.head('Groupes'), ul, ui.group(ui.line('Nouveau groupe', 'Écris à plusieurs amis en même temps', make, { icon: 'plus' })));
    if (shown && !one(shown.id)) shown.page.close(); else shown?.page.draw();
  }
  const pal = (f) => { const li = row(`@${f.pseudo}`, `${t('Niveau')} ${K.looks.get(f.uid)?.level || 1}`, [], true); window.people.portrait($('.av', li), f.uid, f.pseudo, K.looks.get(f.uid)?.look || '{}'); return li; };

  // Une liste d'amis à cocher
  function picker(people) {
    const who = new Set();
    const ul = el('ul', 'list pickers');
    ul.append(...people.map((x) => {
      const li = pal(x);
      const b = el('button', 'open');
      b.type = 'button';
      b.setAttribute('role', 'checkbox');
      b.setAttribute('aria-checked', 'false');
      b.setAttribute('aria-label', `@${x.pseudo}`);
      b.addEventListener('click', () => { const on = !who.has(x.uid); who[on ? 'add' : 'delete'](x.uid); b.setAttribute('aria-checked', on); });
      li.prepend(b);
      li.insertAdjacentHTML('beforeend', `<i class="tick">${ui.ic('check')}</i>`);
      return li;
    }));
    return { ul, who };
  }

  // Ajouter des gens : ses amis à cocher, ou un pseudo à demander en ami. Ouvert depuis la discussion, on y revient.
  async function invite(id, back) {
    if (K.who) await K.closeChat();
    if (!one(id)) return;
    let g = one(id);
    const p = open('Ajouter au groupe', (body) => {
      g = one(id) || g;
      const left = MAX - g.members.length;
      const others = K.pals.filter((f) => !g.members.includes(f.uid));
      if (left < 1) return body.append(ui.note('Ce groupe est complet : 20 personnes au maximum'));
      if (others.length) {
        const { ul, who } = picker(others);
        body.append(ui.head('Choisis tes amis'), ul, ui.button('btn wide', t('Ajouter au groupe'), async () => {
          if (!who.size) return toast('Choisis au moins un ami');
          if (who.size > left) return toast('Un groupe peut réunir 20 personnes au maximum');
          let why = null;
          let n = 0;
          for (const f of others.filter((x) => who.has(x.uid))) await add(id, f).then(() => { n++; }, (e) => { why = e; });
          await K.loadFriends();
          if (why) { toast(why.message); return p.draw(); }
          toast(n > 1 ? t(`${n} personnes ajoutées au groupe`) : 'Ajouté au groupe');
          await p.close();
        }));
      } else body.append(ui.note(K.pals.length ? 'Tous tes amis sont déjà dans ce groupe' : 'Tu n’as pas encore d’ami à ajouter'));
      const f = el('form', 'fields');
      const i = Object.assign(el('input'), { maxLength: 25, placeholder: '@pseudo', autocapitalize: 'off', spellcheck: false });
      i.setAttribute('aria-label', t('Pseudo'));
      f.append(i, el('button', 'btn ghost wide', t('Demander en ami')));
      K.busy(f, async () => { await K.addFriend(i.value); i.value = ''; });
      body.append(ui.head('Pas encore ton ami ?'), ui.note('Demande-le en ami. Dès qu’il accepte, tu peux l’ajouter ici.'), f);
    }, () => { if (back && one(id) && !K.who) K.openChat(room(id)); });
  }

  function make() {
    const p = open('Nouveau groupe', (body) => {
      const f = el('form', 'fields');
      const i = Object.assign(el('input'), { maxLength: 40, placeholder: t('Nom du groupe') });
      i.setAttribute('aria-label', t('Nom du groupe'));
      const { ul, who } = picker(K.pals);
      const go = el('button', 'btn wide', t('Créer le groupe'));
      let photo = '';
      const av = el('span', 'av');
      face(av);
      const pick = chooser((p) => { photo = p; face(av, { photo }); });
      const top = el('div', 'gr-top');
      top.append(av, pick, Object.assign(ui.button('btn ghost sm', t('Choisir une photo'), () => pick.click()), { type: 'button' }));
      f.append(top, i, ui.head('Choisis tes amis'), ul, go);
      if (!K.pals.length) f.append(ui.note('Ajoute d’abord des amis pour créer un groupe'));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = i.value.trim().replace(/\s+/g, ' ');
        if (!name) { i.focus(); return toast('Donne un nom au groupe'); }
        if (!who.size) return toast('Choisis au moins un ami');
        if (who.size >= MAX) return toast('Un groupe peut réunir 20 personnes au maximum');
        go.disabled = true;
        try {
          const me = K.ses.uid;
          const id = `g-${crypto.randomUUID().replaceAll('-', '')}`;
          await commit([put(path(id), { name, owner: me, members: [me], names: { [me]: K.ses.me.pseudo }, unread: [] }, { currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'last', setToServerValue: 'REQUEST_TIME' }] })]);
          let lost = 0;
          for (const x of K.pals.filter((y) => who.has(y.uid))) await add(id, x).catch(() => { lost++; });
          if (lost) toast(lost > 1 ? `${lost} amis n’ont pas pu être ajoutés` : 'Un ami n’a pas pu être ajouté');
          if (photo) await setPhoto(id, photo).catch((e) => toast(e.message));
          await K.loadFriends();
          await p.close();
          if (one(id)) K.openChat(room(id));
        } catch (x) { toast(x.status === 403 ? 'Les groupes ne sont pas encore ouverts. Réessaie un peu plus tard.' : x.message); }
        go.disabled = false;
      });
      body.append(f);
    });
  }

  // Les photos et les vidéos envoyées dans le groupe
  async function files(id) {
    const all = [];
    for (let i = 0, last = null; i < 10; i++) {
      const rows = (await K.asked(path(id), {
        from: [{ collectionId: 'messages' }], where: { fieldFilter: { field: { fieldPath: 'file' }, op: 'GREATER_THAN', value: { stringValue: '' } } },
        orderBy: ['file', '__name__'].map((f) => ({ field: { fieldPath: f }, direction: 'DESCENDING' })), limit: 200,
        ...(last && { startAt: { before: false, values: [last.fields.file, { referenceValue: last.name }] } }),
      })).filter((r) => r.document).map((r) => r.document);
      all.push(...rows.map(plain));
      if (rows.length < 200) break;
      last = rows.at(-1);
    }
    return all.map((m) => ({ id: m.id, from: m.from, by: m.by, at: m.at, file: K.attached(m) })).filter((m) => m.file && !K.blocked?.has(m.from)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }
  function album(id) {
    let list = null;
    const p = open('Album du groupe', (body) => {
      body.append(list ? window.KChat.album(list, { t, icon: ui.ic, locale: window.KV_LOCALE, size: K.size, load: K.mediaOf, open: (m, all) => K.look(m, m.file, all) }) : ui.note('Chargement…'));
    });
    files(id).then((l) => { list = l; if (p.open) p.draw(); }, (e) => { toast(e.message); p.close(); });
  }

  let shown = null;
  async function page(id) {
    if (K.who) await K.closeChat();
    if (!one(id)) return;
    const again = async (fn, ok) => { await fn(); if (ok) toast(ok); await K.loadFriends(); };
    const p = open(one(id).name, (body) => {
      const g = one(id);
      if (!g) return;
      const me = K.ses.uid;
      const mine = g.owner === me;
      const title = body.parentNode.querySelector('.title');
      title.textContent = g.name;
      const top = el('div', 'gr-top');
      const av = el('span', 'av');
      face(av, g);
      top.append(av);
      if (mine) {
        const pick = chooser((p) => again(() => setPhoto(id, p), t('Photo du groupe changée')));
        const two = el('div', 'two');
        two.append(ui.button('btn ghost sm', t('Changer la photo'), () => pick.click()));
        if (photoOf(g)) two.append(ui.button('btn ghost sm', t('Retirer'), () => again(() => setPhoto(id, ''), t('Photo du groupe retirée'))));
        top.append(pick, two);
      }
      body.append(top);
      const ul = el('ul', 'list');
      ul.append(...g.members.map((u) => {
        const f = K.pals.find((x) => x.uid === u);
        const acts = [];
        if (u !== me && !f) acts.push(['Ajouter', 'btn sm ghost', () => K.addFriend(g.names[u])]);
        if (mine && u !== me) acts.push(['Retirer', 'x', () => menu(`@${g.names[u]}`, [['Retirer du groupe', () => again(() => remove(id, u), t(`@${g.names[u]} n’est plus dans le groupe`)), true]])]);
        const li = row(`@${g.names[u]}`, t(u === g.owner ? 'A créé le groupe' : u === me ? 'Toi' : f ? 'Ton ami' : 'Pas encore ton ami'), acts, true);
        if (f || u === me) window.people.portrait($('.av', li), u, g.names[u], (u === me ? window.grow.look : K.looks.get(u)?.look) || '{}');
        else if (g.looks?.[u]) window.people.paint($('.av', li), g.looks[u]);
        return li;
      }));
      body.append(ui.button('btn wide', t('Écrire au groupe'), async () => { await p.close(); K.openChat(room(id)); }), ui.group(ui.line('Ajouter des gens', 'Tes amis, jusqu’à 20 personnes', () => invite(id), { icon: 'user-plus' }), ui.line('La maison du groupe', 'Plus vous parlez, plus vous gagnez de meubles', () => window.play.openHome(id), { icon: 'home' }), ui.line('Album du groupe', 'Vos photos et vos vidéos', () => album(id), { icon: 'image' })), ui.head('Dans le groupe'), ul);
      if (mine) body.append(ui.button('btn ghost wide', t('Renommer le groupe'), async () => {
        const name = (await input('Nom du groupe', g.name))?.replace(/\s+/g, ' ').slice(0, 40);
        if (name && name !== g.name) await again(() => change(id, () => ({ name })), t('Groupe renommé'));
      }));
      body.append(ui.button('btn ghost wide bad', t('Quitter le groupe'), () => menu(g.name, [['Quitter le groupe', async () => { shown = null; await remove(id, me); await p.close(); toast(t(`Tu as quitté « ${g.name} »`)); K.loadFriends(); }, true]])));
    }, () => { if (shown?.page === p) shown = null; });
    shown = { id, page: p };
  }
  return { face, get all() { return list; }, load, draw, page, invite, room, names, get: one, seen, deliver };
})();
