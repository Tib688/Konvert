// La bibliothèque : les fichiers gardés dans Konvert, sur ce téléphone.
window.shelf = (() => {
  const K = window.Konvert;
  const { t, size, toast, save, menu, typeOf, newId } = K;
  const { open, ui, input } = window.pages;
  const { el } = ui;
  let base = null;
  const db = () => (base ||= new Promise((res, rej) => {
    const r = indexedDB.open('konvert', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => { base = null; rej(new Error('Ton iPhone n’a pas pu ouvrir la bibliothèque')); };
  }));
  const act = async (mode, fn) => {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction('files', mode);
      const r = fn(tx.objectStore('files'));
      tx.oncomplete = () => res(r.result);
      tx.onerror = tx.onabort = () => rej(new Error(tx.error?.name === 'QuotaExceededError' ? 'Plus assez de place sur ton iPhone' : 'La bibliothèque n’a pas pu être enregistrée'));
    });
  };
  const all = async () => (await act('readonly', (s) => s.getAll())).filter((f) => f.uid === K.ses?.uid).sort((a, b) => b.at - a.at);
  const write = (f) => act('readwrite', (s) => s.put(f));
  async function keep(file, link) {
    await write({ id: newId(), uid: K.ses.uid, name: file.name, size: file.size, type: file.type || typeOf(file.name), at: Date.now(), fav: false, blob: file, ...(link && { link }) });
    navigator.storage?.persist?.();
    K.fire('kept');
  }
  const asFile = (f) => new File([f.blob], f.name, { type: f.type });
  const sort = (type) => (type.startsWith('video') ? 'film' : type.startsWith('audio') ? 'music' : type.startsWith('image') ? 'image' : 'file');

  // Extraire une image : on s'arrête, on avance image par image, et on la garde telle qu'elle est dans la vidéo
  function frames(v, file) {
    const step = (n) => { v.pause(); v.currentTime = Math.max(0, Math.min((v.duration || 0) - 0.02, v.currentTime + n / 30)); };
    const go = (cls, label, n) => { const b = ui.button(`orb ${cls}`, '', () => step(n)); b.innerHTML = ui.ic(n < 0 ? 'back' : 'next'); b.setAttribute('aria-label', t(label)); return b; };
    const row = el('div', 'two');
    row.append(go('', 'Image précédente', -1), ui.button('btn ghost', t('Extraire cette image'), async () => {
      v.pause();
      if (v.seeking) await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
      if (!v.videoWidth) throw new Error('Cette image n’a pas pu être extraite');
      const c = Object.assign(el('canvas'), { width: v.videoWidth, height: v.videoHeight });
      c.getContext('2d').drawImage(v, 0, 0);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      if (!blob) throw new Error('Cette image n’a pas pu être extraite');
      const f = new File([blob], `${file.name.replace(/\.[^.]+$/, '')} ${window.KChat.clock(v.currentTime).replace(':', '-')}.png`, { type: 'image/png' });
      await keep(f);
      toast('Image gardée dans ta bibliothèque');
      view(f);
    }), go('', 'Image suivante', 1));
    return row;
  }

  // Voir un fichier : image, vidéo ou son
  function view(file, buttons = []) {
    const url = URL.createObjectURL(file);
    const type = file.type || typeOf(file.name);
    open(file.name, (body) => {
      const kind = sort(type);
      const box = el('div', 'stage');
      const tools = [];
      if (kind === 'image') { const i = el('img'); i.src = url; i.alt = ''; box.append(i); }
      else if (kind === 'file') box.innerHTML = ui.ic('file');
      else {
        const m = el(kind === 'film' ? 'video' : 'audio');
        Object.assign(m, { src: url, controls: true, preload: 'metadata' });
        m.setAttribute('playsinline', '');
        m.addEventListener('error', () => { box.replaceChildren(el('p', '', t('Ton iPhone ne sait pas lire ce format. Tu peux quand même l’enregistrer.'))); });
        box.append(m);
        if (kind === 'film') tools.push(frames(m, file));
      }
      body.append(box, ...tools, el('p', 'small', `${size(file.size)}`), ui.button('btn wide', t('Enregistrer'), () => save(file)), ...buttons);
    }, () => URL.revokeObjectURL(url));
  }

  let only = 'all';
  let inside = null; // le dossier ouvert
  function library() {
    let list = [];
    const p = open('Bibliothèque', (body) => {
      const chips = el('div', 'chips');
      for (const [id, name] of [['all', 'Tout'], ['fav', 'Favoris'], ['film', 'Vidéos'], ['music', 'Sons'], ['image', 'Images']]) {
        const b = ui.button('chip', t(name), () => { only = id; p.draw(); });
        b.setAttribute('aria-pressed', only === id);
        chips.append(b);
      }
      // Les dossiers : un nom posé sur chaque fichier
      const names = [...new Set(list.map((f) => f.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      if (inside && !names.includes(inside)) inside = null;
      const dirs = el('div', 'chips');
      for (const name of names) {
        const b = ui.button('chip', undefined, () => { inside = inside === name ? null : name; p.draw(); });
        b.innerHTML = ui.ic('folder');
        b.append(name);
        b.setAttribute('aria-pressed', inside === name);
        dirs.append(b);
      }
      const shown = list.filter((f) => !inside || f.folder === inside).filter((f) => only === 'all' || (only === 'fav' ? f.fav : sort(f.type) === only));
      const ul = el('ul', 'list');
      ul.append(...shown.map((f) => {
        const li = K.row(f.name, `${size(f.size)} · ${new Date(f.at).toLocaleDateString(window.KV_LOCALE)}`, [['…', 'x more', () => more(f)]]);
        const av = el('span', 'av');
        av.innerHTML = ui.ic(sort(f.type));
        const go = ui.button('open', '', () => view(asFile(f)));
        go.setAttribute('aria-label', `${t('Voir')} ${f.name}`);
        li.prepend(go, av);
        if (f.fav) li.querySelector('.more').insertAdjacentHTML('beforebegin', '<svg class="ic star"><use href="#i-star"/></svg>');
        return li;
      }));
      body.append(chips, ...(names.length ? [dirs] : []), ul);
      if (!shown.length) body.append(ui.note(list.length ? 'Rien ici pour l’instant' : 'Les fichiers que tu télécharges sur ce téléphone arrivent ici.'));
      else body.append(ui.note('Ces fichiers sont gardés sur ce téléphone. Enregistre les plus importants dans Photos ou Fichiers.'));
    });
    const load = async () => { try { list = await all(); } catch (e) { toast(e.message); } if (p.open) p.draw(); };
    const putAway = async (f) => {
      const put = (name) => async () => { f.folder = name; await write(f); load(); };
      const fresh = async () => { const name = await input('Nouveau dossier', ''); if (name?.trim()) await put(name.trim().replace(/\s+/g, ' ').slice(0, 40))(); };
      const names = [...new Set(list.map((x) => x.folder).filter(Boolean))].filter((n) => n !== f.folder);
      if (!names.length && !f.folder) return fresh();
      menu('Ranger dans un dossier', [...names.slice(0, 8).map((n) => [n, put(n)]), ...(f.folder ? [['Sortir du dossier', put('')]] : []), ['Nouveau dossier', fresh]]);
    };
    const more = (f) => menu(f.name, [
      ['Enregistrer', () => save(asFile(f))],
      [f.fav ? 'Retirer des favoris' : 'Ajouter aux favoris', async () => { f.fav = !f.fav; await write(f); if (f.fav) K.fire('fav'); load(); }],
      [f.folder ? 'Changer de dossier' : 'Ranger dans un dossier', () => putAway(f)],
      ['Renommer', async () => {
        const end = f.name.match(/\.[^.]+$/)?.[0] || '';
        const name = await input('Nouveau nom', f.name.slice(0, f.name.length - end.length));
        if (!name) return;
        f.name = name.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 120) + end;
        await write(f);
        load();
      }],
      ['Supprimer', async () => { await act('readwrite', (s) => s.delete(f.id)); load(); }, true],
    ]);
    load();
  }
  // À l'accueil : les trois derniers, sauf ceux qui sont déjà dans la liste des liens
  async function recent() {
    const list = (await all().catch(() => [])).filter((f) => !K.shows(f.link)).slice(0, 3);
    K.$('#recent').hidden = !list.length;
    K.$('#recent ul').replaceChildren(...list.map((f) => {
      const li = K.row(f.name, `${size(f.size)} · ${new Date(f.at).toLocaleDateString(window.KV_LOCALE)}`);
      const av = el('span', 'av');
      av.innerHTML = ui.ic(sort(f.type));
      const go = ui.button('open', '', () => view(asFile(f)));
      go.setAttribute('aria-label', `${t('Voir')} ${f.name}`);
      li.prepend(go, av);
      return li;
    }));
  }
  K.$('#recent-all').addEventListener('click', library);
  K.on('start', recent);
  K.on('kept', recent);
  K.on('show', (v) => { if (v === 'dl') recent(); });
  return { keep, view, library, all };
})();
