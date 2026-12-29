// Les réglages, le profil, l'aide et le panneau de l'équipe : tout ce qui part de l'onglet Profil.
(() => {
  const K = window.Konvert;
  const { t, $, toast, get, put, del, commit, size } = K;
  const { open, menu, ui, still } = window.pages;
  const { el, button } = ui;
  const G = window.grow;
  const saved = (k, def) => { try { return localStorage[k] ?? def; } catch { return def; } };
  const native = !!window.webkit?.messageHandlers?.island; // l'app iPhone ne reçoit pas les notifications d'une page web

  const join = (opts) => ui.line('Discord de Konvert', 'Demande de l’aide, propose tes idées et montre ton Konverto', () => { window.open('https://discord.gg/FjZ4kPPBxm', '_blank', 'noopener'); }, opts);

  /* ---------- Onglet Profil ---------- */
  function mine() {
    if (!K.ses) return;
    const n = G.chests;
    $('#me-more').replaceChildren(
      ui.group(
        ui.line('Mon Konverto', 'Habits, skins et couleurs', () => G.wardrobe(), { icon: 'ghost', badge: G.news ? String(G.news) : '' }),
        ui.line('Hall of Fame', 'Succès, défis et coffres', () => G.hall(), { icon: 'trophy', value: t(`Niv. ${G.level}`), badge: n ? String(n) : '' }),
        ui.line('Bibliothèque', 'Tes fichiers gardés sur ce téléphone', () => window.shelf.library(), { icon: 'bookmark' }),
      ),
      ui.group(
        ui.line('Modifier le profil', '', edit, { icon: 'pen' }),
        ui.line('Statistiques', '', numbers, { icon: 'chart' }),
        ui.line('Réglages', '', settings, { icon: 'gear' }),
        ui.line('Aide', '', help, { icon: 'help' }),
        join({ icon: 'discord' }),
        G.role && ui.line('Équipe Konvert', '', crew, { icon: 'user', value: G.role === 'owner' ? 'Owner' : 'Admin' }),
      ),
    );
  }
  K.on('grown', mine);
  K.on('pings', () => { if (setPage?.open) setPage.draw(); });

  /* ---------- Modifier le profil ---------- */
  // Photo carrée et légère, comme sur l'ordinateur
  async function square(file, side = 320) {
    const url = URL.createObjectURL(file);
    try {
      const i = new Image();
      i.src = url;
      await i.decode().catch(() => { throw new Error('Ton iPhone n’a pas pu lire cette image'); });
      const c = Object.assign(el('canvas'), { width: side, height: side });
      const s = Math.min(i.naturalWidth, i.naturalHeight);
      c.getContext('2d').drawImage(i, (i.naturalWidth - s) / 2, (i.naturalHeight - s) / 2, s, s, 0, 0, side, side);
      return c.toDataURL('image/jpeg', 0.86);
    } finally { URL.revokeObjectURL(url); }
  }
  K.square = square;
  function edit() {
    const me = K.ses.me;
    let avatar = me.avatar || '';
    const p = open('Modifier le profil', (body) => {
      const f = el('form', 'fields');
      const av = el('span', 'av big-av');
      const show = () => K.face(av, me.name || me.pseudo, K.photoOf(avatar));
      show();
      const pick = Object.assign(el('input'), { type: 'file', accept: 'image/*' });
      pick.hidden = true;
      pick.addEventListener('change', async () => { try { if (pick.files[0]) avatar = await square(pick.files[0]); show(); } catch (e) { toast(e.message); } });
      const row = el('div', 'two');
      row.append(button('btn ghost sm', t('Changer la photo'), () => pick.click()), button('btn ghost sm', t('Retirer'), () => { avatar = ''; show(); }));
      const field = (label, name, value, more = {}) => {
        const l = el('label');
        const i = Object.assign(el(more.rows ? 'textarea' : 'input'), { name, value, ...more });
        l.append(el('span', '', t(label)), i);
        return l;
      };
      f.append(av, pick, row, field('Nom', 'name', me.name || '', { maxLength: 30 }), field('Pseudo', 'pseudo', me.pseudo, { maxLength: 24, autocapitalize: 'off', spellcheck: false }), field('Bio', 'bio', me.bio || '', { maxLength: 80, rows: 2 }), el('button', 'btn', t('Enregistrer')));
      K.busy(f, async () => {
        const pseudo = K.pseudoOf(f.elements.pseudo.value);
        const next = { pseudo, name: f.elements.name.value.trim().slice(0, 30) || pseudo, bio: f.elements.bio.value.replace(/\s+/g, ' ').trim().slice(0, 80), avatar };
        const uid = K.ses.uid;
        const moved = pseudo !== me.pseudo;
        if (moved) await K.pseudoFree(pseudo);
        await commit([
          ...(moved ? [put(`usernames/${pseudo}`, { uid }, { currentDocument: { exists: false } })] : []),
          put(`users/${uid}`, next, { updateMask: { fieldPaths: Object.keys(next) } }),
          ...(moved ? [del(`usernames/${me.pseudo}`)] : []),
        ]);
        K.ses.me = { ...me, ...next };
        K.keep();
        await commit([put(`cards/${uid}`, next)]).catch(() => {}); // ce que voient tes amis
        K.paintMe();
        G.syncNow();
        toast('Profil enregistré');
        p.close();
      });
      body.append(f);
    });
  }

  /* ---------- Statistiques ---------- */
  function numbers() {
    open('Statistiques', (body) => {
      const s = G.stats;
      const n = (k) => (s[k] || 0).toLocaleString(window.KV_LOCALE);
      const box = el('div', 'numbers');
      for (const [v, name] of [[n('downloads'), 'Téléchargements'], [n('conversions'), 'Conversions'], [size(s.bytes || 0), 'Enregistrés'], [String((s.days || []).length), 'Jours avec Konvert'], [n('sounds'), 'Sons'], [n('gifs'), 'GIF']]) {
        const d = el('div', 'card');
        d.append(el('b', '', v), el('span', 'small', t(name)));
        box.append(d);
      }
      body.append(box);
      const f = Object.entries(s.formats || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
      if (f.length) {
        const max = f[0][1];
        const list = el('div', 'card bars');
        for (const [name, v] of f) {
          const g = el('div', 'gauge');
          const i = el('i');
          i.style.transform = `scaleX(${v / max})`;
          g.append(i);
          list.append(el('span', '', `.${name}`), g, el('span', 'num', String(v)));
        }
        body.append(ui.head('Tes formats'), list);
      }
      body.append(ui.note('Ces chiffres comptent ton téléphone et ton ordinateur'));
    });
  }

  /* ---------- Réglages ---------- */
  let setPage = null;
  // Un réglage de l'ordinateur : il part comme un lien, l'ordinateur l'applique et répond
  async function tell(opts) {
    const id = K.newId();
    await commit([put(`remote/${id}`, { uid: K.ses.uid, url: '', format: 'set', state: 'new', at: Date.now(), kind: 'set', opts: JSON.stringify(opts) }, { currentDocument: { exists: false } })]);
    const end = Date.now() + (opts.repair ? 120000 : 40000);
    try {
      while (Date.now() < end) {
        await K.wait(2500);
        const d = await get(`remote/${id}`);
        if (d?.state === 'done') return;
        if (d?.state === 'error') throw new Error(d.error);
      }
      throw new Error('Ton ordinateur ne répond pas. Vérifie que Konvert est ouvert.');
    } finally { commit([del(`remote/${id}`)]).catch(() => {}); }
  }
  function settings() {
    let news = null; // nouveautés Discord : on attend la réponse du compte
    const discord = K.ses.uid.startsWith('discord:');
    setPage = open('Réglages', (body, p) => {
      const dots = el('div', 'dots');
      const names = { lime: 'Citron', orange: 'Orange', pink: 'Rose', violet: 'Violet', blue: 'Bleu', mint: 'Menthe' };
      for (const [id, c] of Object.entries(window.ACCENTS)) {
        const b = button('dot', undefined, () => { localStorage.konvertAccent = id; window.tint(id); p.draw(); });
        const i = el('i');
        i.style.background = c;
        b.append(i, el('span', '', t(names[id])));
        b.setAttribute('aria-pressed', saved('konvertAccent', 'lime') === id);
        dots.append(b);
      }
      const color = el('div', 'set tall');
      const cw = el('span');
      cw.append(el('b', '', t('Couleur de Konvert')), el('span', '', t(window.webkit?.messageHandlers?.island ? 'Boutons, sélection et icône de l’app' : 'Boutons, sélection et icône. Sur un iPhone, l’icône prend cette couleur quand tu ajoutes Konvert à l’écran d’accueil.')));
      color.append(cw, dots);

      const pc = G.pc;
      const ask = (key) => async (v, note) => { const old = note.textContent; note.hidden = false; note.textContent = t('Envoyé à ton ordinateur…'); try { await tell({ [key]: v }); if (G.pc) G.pc[key] = v; note.textContent = old; toast('Réglage changé sur ton ordinateur'); } catch (e) { note.textContent = old; if (p.open) p.draw(); throw e; } };
      const wide = (text, fn) => button('btn ghost wide', t(text), fn);
      const file = Object.assign(el('input'), { type: 'file', accept: '.json,application/json' });
      file.hidden = true;
      file.addEventListener('change', async () => { try { await restore(file.files[0]); toast('Sauvegarde remise en place'); p.draw(); } catch (e) { toast(e.message); } });

      body.append(
        ui.head('Apparence'),
        ui.group(color, ui.select('Langue', 'Celle de toute l’application', [['', 'Automatique'], ['en', 'English'], ['fr', 'Français'], ['de', 'Deutsch']], saved('konvertLang', ''), (v) => { if (v) localStorage.konvertLang = v; else localStorage.removeItem('konvertLang'); G.syncNow(); location.reload(); })),
        ui.head('Notifications'),
        ui.group(
          !native && (window.pings.can() ? ui.flip('Notifications', 'Messages, demandes d’amis et fichiers prêts', window.pings.on(), async (v) => { await K.ringMe(v); p.draw(); })
            : ui.line('Notifications', 'Ajoute Konvert à ton écran d’accueil pour les recevoir (iOS 16.4 ou plus)', () => {})),
          ui.flip('« Vu » et « écrit… » dans les discussions', 'Tes amis voient quand tu as lu et quand tu écris. Si tu coupes, tu ne le vois plus pour eux non plus', saved('konvertSeen', '1') === '1', async (v) => { localStorage.konvertSeen = v ? '1' : '0'; }),
          ui.flip('Astuces de Konverto', 'Il sort de temps en temps du bas de l’écran pour donner un conseil', saved('konvertTips', '1') === '1', async (v) => { localStorage.konvertTips = v ? '1' : '0'; }),
          !discord && news !== null && (news ? ui.flip('Nouveautés sur Discord', 'Le bot Konvert t’écrit quand une nouvelle version sort', true, async () => { await K.ask('/api/discord', { idToken: await K.token(), off: true }); news = false; p.draw(); })
            : ui.line('Nouveautés sur Discord', 'Connecte ton Discord dans les réglages de Konvert, sur ton ordinateur', () => {})),
          discord && news !== null && ui.flip('Nouveautés sur Discord', 'Le bot Konvert t’écrit quand une nouvelle version sort', news, async (v) => { await commit([put(`prefs/${K.ses.uid}`, { discordNews: v ? '1' : '0' })]); news = v; }),
          discord && ui.line('Ajouter le bot Discord', 'Il faut l’ajouter une fois pour qu’il puisse t’écrire', () => { window.open('https://discord.com/oauth2/authorize?client_id=1583085613790531647&scope=applications.commands&integration_type=1', '_blank', 'noopener'); }),
        ),
        ui.head('Ton ordinateur'),
      );
      if (pc) body.append(ui.group(
        ui.select('Téléchargements en même temps', 'Les autres attendent leur tour dans la file', ['1', '2', '3', '5'].map((n) => [n, n]), pc.parallel, ask('parallel')),
        ui.select('Vitesse maximale', 'Pour ne pas ralentir le reste de ta connexion', [['', 'Sans limite'], ['500K', '0,5 Mo/s'], ['1M', '1 Mo/s'], ['2M', '2 Mo/s'], ['5M', '5 Mo/s'], ['10M', '10 Mo/s']], pc.rateLimit, ask('rateLimit')),
        ui.select('Nom des fichiers', 'Quand tu ne donnes pas de nom toi-même', [['title-id', 'Titre [identifiant]'], ['title', 'Titre'], ['artist-title', 'Artiste - Titre'], ['channel-title', 'Chaîne - Titre'], ['date-title', 'Date Titre']], pc.nameTemplate, ask('nameTemplate')),
      ), wide('Réparer les téléchargements', async () => { toast('Réparation lancée sur ton ordinateur…'); await tell({ repair: true }); toast('Téléchargements réparés'); }),
      ui.note('Konvert doit être ouvert sur ton ordinateur. Le dossier, les cookies du navigateur et la clé admin se règlent directement dessus.'));
      else body.append(ui.note('Ouvre Konvert 2.3.1 ou plus récent sur ton ordinateur, avec le même compte : ses réglages apparaîtront ici.'));

      body.append(
        ui.head('Sauvegarde'),
        ui.note('Ta progression et ton Konverto sont gardés dans ton compte. Tu peux aussi en garder une copie.'),
      );
      const two = el('div', 'two even');
      two.append(button('btn ghost', t('Exporter'), backup), button('btn ghost', t('Ouvrir…'), () => file.click()));
      body.append(two, file,
        ui.head('Compte'),
        ui.group(...[
          el('div', 'set'),
          discord || !K.ses.mail ? null : ui.line('Changer de mot de passe', 'Un lien arrive dans tes mails', async () => { await K.ask(`${K.AUTH}/accounts:sendOobCode?key=${K.KEY}`, { requestType: 'PASSWORD_RESET', email: K.ses.mail }); toast('Regarde tes mails : un lien t’attend pour changer ton mot de passe'); }),
          ui.line('Se déconnecter', '', () => menu(t('Se déconnecter de Konvert sur ce téléphone ?'), [['Se déconnecter', K.signOut, true]])),
        ]),
        ui.head('Version'),
        ui.group(
          ui.line(`Konvert ${window.VERSION}`, 'Se met à jour toute seule à l’ouverture', whatsNew, { value: t('Nouveautés') }),
          join(),
          ui.line('Confidentialité', '', () => { window.open('/privacy', '_blank', 'noopener'); }),
        ),
        ui.note('Konvert ne contient ni pub ni traqueur. Télécharge uniquement des contenus que tu as le droit d’utiliser.'),
      );
      const who = body.querySelector('div.set:not(.tall)');
      const w = el('span');
      w.append(el('b', '', `@${K.ses.me.pseudo}`), el('span', '', K.ses.mail || t(discord ? 'Connecté avec Discord' : 'Connecté')));
      who.append(w);
    }, () => { setPage = null; });
    const p = setPage;
    const redraw = () => { if (p.open) p.draw(); };
    if (!discord) K.token().then((id) => K.ask('/api/discord', { idToken: id })).then((r) => { news = r.linked === true; redraw(); }, () => {});
    if (discord) get(`prefs/${K.ses.uid}`).then((d) => { news = d?.discordNews !== '0'; redraw(); }, () => {});
    // Les comptes reliés par code ne gardaient pas le mail
    if (!discord && !K.ses.mail) K.token().then((id) => K.ask(`${K.AUTH}/accounts:lookup?key=${K.KEY}`, { idToken: id })).then((r) => { const m = r.users?.[0]?.email; if (m) { K.ses.mail = m; K.keep(); redraw(); } }).catch(() => {});
    const had = JSON.stringify(G.pc);
    Promise.resolve(G.syncNow()).then(() => { if (JSON.stringify(G.pc) !== had) redraw(); });
  }
  async function backup() {
    const data = { konvert: 'iphone', version: window.VERSION, at: new Date().toISOString(), progress: G.export(), settings: { accent: saved('konvertAccent', 'lime'), tips: saved('konvertTips', '1'), opts: saved('konvertOpts', '') } };
    window.shelf.view(new File([JSON.stringify(data, null, 1)], `konvert-${data.at.slice(0, 10)}.json`, { type: 'application/json' }));
  }
  async function restore(f) {
    let d = null;
    try { d = JSON.parse(await f.text()); } catch { /* pas une sauvegarde */ }
    if (d?.konvert !== 'iphone' || !d.progress?.stats) throw new Error('Ce fichier n’est pas une sauvegarde de Konvert sur iPhone');
    await G.import(d.progress);
    if (window.ACCENTS[d.settings?.accent]) { localStorage.konvertAccent = d.settings.accent; window.tint(d.settings.accent); }
    if (d.settings?.tips) localStorage.konvertTips = d.settings.tips === '0' ? '0' : '1';
  }
  function whatsNew() {
    open('Nouveautés', (body) => {
      const list = el('ul', 'list tasks');
      list.append(...window.ABOUT.news.map(([, title, text]) => {
        const li = el('li', 'ok');
        li.innerHTML = ui.ic('spark');
        const w = el('div');
        w.append(el('b', 'wrap', t(title)), el('span', 'wrap', t(text)));
        li.append(w);
        return li;
      }));
      body.append(ui.note(`Version ${window.VERSION}`), list);
    });
  }

  /* ---------- Aide ---------- */
  const PHONE = [
    ['Comment télécharger depuis mon iPhone ?', 'Colle un lien dans Télécharger et choisis le format. Ton ordinateur le télécharge, puis tu touches « Recevoir ». Konvert doit être ouvert sur ton ordinateur, avec le même compte.'],
    ['Où sont mes fichiers sur l’iPhone ?', 'Touche « Enregistrer », puis choisis Photos ou Fichiers. Tu peux aussi les garder dans ta bibliothèque, dans Profil.'],
    ['Convertir une vidéo depuis mon iPhone', 'Choisis-la dans Convertir, puis « Tous les formats ». Elle part en direct sur ton ordinateur, qui la convertit et te la rend. Mets les deux sur le même Wi-Fi.'],
    ['Ma progression est-elle la même sur l’ordinateur ?', 'Oui. Succès, coffres, habits et Konverto suivent ton compte, sur tous tes appareils.'],
    ['Pourquoi une playlist reste sur mon ordinateur ?', 'Elle contient souvent beaucoup de fichiers. Konvert les range dans le dossier de ton ordinateur.'],
  ];
  function help() {
    open('Aide', (body) => {
      const q = Object.assign(el('input'), { type: 'search', placeholder: t('Chercher : mp3, Instagram, sauvegarde…'), enterKeyHint: 'search', autocapitalize: 'off' });
      q.setAttribute('aria-label', t('Chercher dans l’aide'));
      const list = el('div', 'help');
      const none = ui.note('Rien trouvé');
      const add = (title, rows) => {
        const box = el('div');
        box.append(ui.head(title));
        for (const [ask, answer] of rows) {
          const d = el('details');
          d.append(el('summary', '', t(ask)), el('p', '', [answer].flat().map(t).join('')));
          box.append(d);
        }
        list.append(box);
      };
      add('Sur ton iPhone', PHONE);
      add('Sur ton ordinateur', window.ABOUT.faq);
      const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const sift = () => {
        const w = plain(q.value.trim());
        let n = 0;
        for (const box of list.children) {
          let here = 0;
          for (const d of box.querySelectorAll('details')) { d.hidden = !!w && !plain(d.textContent).includes(w); here += !d.hidden; }
          box.hidden = !here;
          n += here;
        }
        none.hidden = n > 0;
      };
      q.addEventListener('input', sift);
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { G.words(q.value); q.blur(); } });
      sift();
      body.append(q, list, none);
    });
  }

  /* ---------- Équipe Konvert ---------- */
  async function rows(from) {
    const r = await K.ask(`${K.BASE}:runQuery`, { structuredQuery: { from: [{ collectionId: from }], orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }], limit: 100 } }, 'POST', await K.token());
    return r.filter((x) => x.document).map((x) => K.plain(x.document));
  }
  function crew() {
    const boss = G.role === 'owner';
    let counts = null;
    let bad = null;
    let said = null;
    const p = open('Équipe Konvert', (body) => {
      const box = el('div', 'numbers');
      for (const [k, name] of [['total', 'Téléchargements de Konvert'], ['win', 'Windows'], ['mac', 'Mac'], ['apk', 'Android']]) {
        const d = el('div', 'card');
        d.append(el('b', '', counts ? counts[k].toLocaleString(window.KV_LOCALE) : '…'), el('span', 'small', t(name)));
        box.append(d);
      }
      body.append(box);
      if (counts?.versions.length) {
        const ul = el('ul', 'list');
        ul.append(...counts.versions.slice(0, 8).map((v) => K.row(v.name, `Windows ${v.win} · Mac ${v.mac} · Android ${v.apk}`)));
        body.append(ui.head('Par version'), ul);
      }
      if (boss) {
        const f = el('form', 'fields');
        const a = Object.assign(el('textarea'), { rows: 3, maxLength: 280, value: said?.text || '', placeholder: t('Un message pour tous ceux qui ouvrent Konvert') });
        a.setAttribute('aria-label', t('Annonce'));
        f.append(a, el('button', 'btn', t('Publier l’annonce')));
        K.busy(f, () => new Promise((res) => {
          const text = a.value.trim();
          menu(t(text ? 'Tout le monde verra cette annonce dans Konvert.' : 'L’annonce disparaît chez tout le monde.'), [[text ? 'Publier pour tout le monde' : 'Retirer l’annonce', async () => {
            try {
              await commit([put('config/announce', { text, by: K.ses.uid }, { updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] })]);
              toast(text ? 'Annonce publiée' : 'Annonce retirée');
            } catch (e) { toast(e.message); }
          }]]);
          res();
        }));
        body.append(ui.head('Annonce'), f, ui.head('Liens signalés'));
        const ul = el('ul', 'list');
        ul.append(...(bad || []).map((r) => {
          const li = K.row(r.url.replace(/^https?:\/\/(www\.)?/, ''), `@${r.pseudo} · ${r.os} ${r.version} · ${r.error}`, [['…', 'x more', () => menu(r.url, [['Copier le lien', async () => { await navigator.clipboard.writeText(r.url); toast('Lien copié'); }], ['Supprimer', async () => { await commit([del(`reports/${r.id}`)]); bad = bad.filter((x) => x !== r); p.draw(); }, true]])]]);
          li.querySelector('span').classList.add('wrap');
          return li;
        }));
        body.append(ul);
        if (bad && !bad.length) body.append(ui.note('Aucun lien signalé'));
      }
      body.append(ui.note('Les clés admin se donnent depuis Konvert sur ton ordinateur.'));
    });
    const redraw = () => { if (p.open) p.draw(); };
    fetch('https://api.github.com/repos/Tib688/Konvert/releases?per_page=100').then((r) => r.json()).then((l) => {
      const versions = l.filter((r) => !r.draft).map((r) => {
        const sum = (end) => r.assets.filter((a) => a.name.toLowerCase().endsWith(end)).reduce((n, a) => n + a.download_count, 0);
        return { name: r.tag_name.replace(/^v/, ''), win: sum('.exe'), mac: sum('.dmg'), apk: sum('.apk') };
      });
      const all = (k) => versions.reduce((n, v) => n + v[k], 0);
      counts = { versions, win: all('win'), mac: all('mac'), apk: all('apk'), total: all('win') + all('mac') + all('apk') };
      redraw();
    }).catch(() => toast('Les statistiques ne sont pas arrivées. Réessaie plus tard.'));
    if (boss) Promise.all([get('config/announce'), rows('reports')]).then(([a, r]) => { said = a; bad = r; redraw(); }, (e) => toast(e.message));
  }

  /* ---------- Annonce de l'équipe ---------- */
  async function announce() {
    const a = await get('config/announce').catch(() => null);
    const box = $('#say');
    box.hidden = !a?.text || saved('konvertSaid', '') === a.at;
    if (box.hidden) return;
    $('p', box).textContent = a.text;
    $('button', box).onclick = () => { localStorage.konvertSaid = a.at; box.hidden = true; };
  }

  /* ---------- Astuces de Konverto ---------- */
  const TIPS = {
    dl: ['Tu peux coller plusieurs liens d’un coup : ils se téléchargent les uns après les autres.', 'Pour de la musique, choisis .mp3 : ça se lit sur tous les appareils.', '« Passage » garde seulement un morceau de la vidéo, par exemple de 1:20 à 2:05.'],
    cv: ['Une vidéo trop lourde pour Discord ? Le préréglage la fait tenir en 10 Mo.', 'Une photo ou un son se convertit sur ton téléphone, même sans ordinateur.'],
    fr: ['Touche un ami pour voir son Konverto en 3D.', 'Touche un de tes messages pour le copier ou le supprimer.'],
    me: ['Un coffre t’attend tous les 10 fichiers. Regarde dans le Hall of Fame !'],
  };
  const told = new Set();
  let tipTimer = 0;
  function tip(v) {
    clearTimeout(tipTimer);
    $('#tip')?.remove();
    if (!K.ses || saved('konvertTips', '1') !== '1' || told.has(v) || !TIPS[v]) return;
    tipTimer = setTimeout(() => {
      if (K.view !== v || window.pages.top || !$('#chat').hidden || document.activeElement?.matches('input, textarea')) return;
      told.add(v);
      const b = button('', undefined, () => gone());
      b.id = 'tip';
      const img = el('img');
      img.src = '/app/ghost.webp';
      img.alt = '';
      b.append(img, el('span', '', t(TIPS[v][Math.floor(Math.random() * TIPS[v].length)])));
      $('nav').before(b);
      const gone = () => { b.classList.add('off'); setTimeout(() => b.remove(), still.matches ? 0 : 240); };
      setTimeout(gone, 9000);
    }, 6000);
  }
  K.on('show', tip);
  K.on('start', () => { mine(); announce(); tip(K.view); });
})();
