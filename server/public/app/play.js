// Écouter ensemble, mini-jeux, maison de groupe et QR code d'ami.
window.play = (() => {
  const K = window.Konvert;
  const { t, $, commit, NAME, toast } = K;
  const { open, sheet, ui } = window.pages;
  const { el } = ui;
  const C = window.KChat;

  /* ---------- Écouter ensemble : la musique continue quand la discussion est fermée ---------- */
  let tune = null;
  const nameOf = (uid, r) => (uid === K.ses?.uid ? t('Toi') : `@${window.groups.get(r?.uid)?.names[uid] || K.pals.find((f) => f.uid === uid)?.pseudo || r?.pseudo || ''}`);
  const player = () => {
    if (tune) return tune;
    tune = window.KTune.create({
      t, icon: ui.ic, me: () => K.ses?.uid, nameOf,
      peek: K.peek, swap: (id, a, b) => K.swapText(id, 'tune', a, b), alive: (id) => K.live({ uid: id, group: id.startsWith('g-') }, 'ears'),
      load: K.soundOf,
      more: async (r) => { const f = window.groups.room(r.uid) || K.pals.find((x) => x.uid === r.uid); if (!f) return; if (K.who?.uid !== r.uid) await K.openChat(f); openTune(); },
      fail: toast,
      moved: () => { dock(); K.paintBanner(); },
    });
    dock();
    return tune;
  };
  // Dans la discussion ouverte, sinon juste au-dessus du menu
  function dock() {
    if (!tune) return;
    const to = K.who ? $('#c-tune') : $('#app');
    if (tune.box.parentNode !== to) to.append(tune.box);
    tune.box.classList.toggle('floating', !K.who);
  }
  const queue = async (f, m, file) => {
    K.leaveWatch();
    return player().add({ uid: f.uid, group: !!f.group, pseudo: f.pseudo }, K.who === f ? K.song : null, { i: m.id, n: file.name, s: file.size, p: file.parts });
  };
  async function host(file) {
    const f = K.who;
    if (!f) return;
    if (!window.KTune.SOUND.test(file.name)) return toast('Choisis un son : MP3, M4A, WAV, FLAC, OGG ou OPUS');
    if (file.size > 10e6) return toast('Ce son dépasse 10 Mo. Convertis-le en MP3, il passera.');
    const m = await K.attach(f, file);
    if (m) await queue(f, m, K.attached(m));
  }
  async function openTune() {
    const list = (await window.shelf.all().catch(() => [])).filter((x) => window.KTune.SOUND.test(x.name)).slice(0, 30);
    const pick = $('#tune-in');
    pick.onchange = () => { const x = pick.files[0]; pick.value = ''; if (x) host(x); };
    K.menu(t('Tout le monde entend la même musique au même moment, et chacun peut ajouter la sienne.'), [...list.map((x) => [x.name, () => host(new File([x.blob], x.name, { type: x.type }))]), ['Choisir un son du téléphone', () => pick.click()]]);
  }

  /* ---------- Mini-jeux ---------- */
  const start = (g, v) => K.say(`🎮 ${t(window.KGames.NAMES[g])}`, { game: { g, v } }).catch((e) => toast(e.message));
  function openGames() {
    const f = K.who;
    const me = K.ses.uid;
    const who = f.group ? window.groups.get(f.uid).members.filter((u) => u !== me).map((u) => [u, nameOf(u, f)]) : [[f.uid, `@${f.pseudo}`]];
    if (!who.length) return toast('Il faut être au moins deux pour jouer');
    let v = who[0][0];
    sheet((box, close) => {
      const grid = el('div', 'gm-pick');
      grid.append(...[['ttt', '⭕️'], ['c4', '🔴'], ['rps', '✌️']].map(([id, e]) => {
        const b = ui.button('', '', () => { close(); return start(id, v); });
        b.append(el('i', '', e), el('span', '', t(window.KGames.NAMES[id])));
        return b;
      }));
      box.append(el('b', '', t('Mini-jeux')));
      if (f.group) box.append(ui.select('Contre qui ?', '', who, v, (x) => { v = x; }));
      box.append(grid, ui.button('x', t('Fermer'), close));
    });
  }

  /* ---------- La maison du groupe ---------- */
  const seen = () => { try { return JSON.parse(localStorage.konvertHomes || '{}'); } catch { return {}; } };
  const see = (id, n) => { localStorage.konvertHomes = JSON.stringify({ ...seen(), [id]: Math.max(n, seen()[id] || 0) }); };
  const talks = new Map();
  // Un meuble gagné pendant qu'on parle
  function grew(id, talk) {
    const H = window.KHome;
    const won = H.won(talk);
    const was = talks.get(id);
    talks.set(id, talk);
    $('#c-home').classList.toggle('new', won.length > H.won(seen()[id] || 0).length);
    if (was !== undefined && won.length > H.won(was).length) toast(t(`Nouveau meuble pour la maison : ${t(H.ITEMS[won.at(-1)][0])}`));
  }
  function openHome(id) {
    const g = window.groups.get(id);
    if (!g) return;
    $('#msg').blur();
    const me = K.ses.uid;
    const mine = window.people.lookOf(window.grow.look);
    let last = {};
    let timer = 0;
    let view = null;
    let over = false;
    const page = open(g.name, (body) => {
      const box = el('div');
      body.append(box);
      view = window.KHome.create(box, {
        t, icon: ui.ic,
        kit3d: async () => { await window.people.three(); return import('/app/k/home3d.js'); },
        people: () => (window.groups.get(id) || g).members.map((u) => ({
          uid: u, name: nameOf(u, { uid: id }), look: window.KHome.look(u === me ? mine : K.looks.get(u)?.look || last.looks?.[u]),
          // Pas vu depuis un jour : il dort
          away: u !== me && !!last.seen?.[u] && Date.now() - Date.parse(last.seen[u]) > 864e5,
        })),
        swap: (a, b) => K.swapText(id, 'home', a, b),
        fail: toast, seen: seen()[id] || 0,
        saw: (n) => { see(id, n); $('#c-home').classList.remove('new'); },
      });
    }, () => { over = true; clearTimeout(timer); view.close(); });
    page.node.classList.add('over');
    let told = false;
    (async function turn() {
      let v = null;
      if (!document.hidden) try { v = await K.peek(id); } catch (e) { if (!last.talk) toast(e.message); }
      if (over) return;
      if (v?.gone) { toast('Tu n’es plus dans ce groupe'); return page.close(); }
      if (v) {
        last = v;
        view.update(v);
        const look = JSON.stringify(mine);
        if (!told && v.looks?.[me] !== look) commit([{ update: { name: `${NAME}/groups/${id}`, fields: { looks: { mapValue: { fields: { [me]: { stringValue: look } } } } } }, updateMask: { fieldPaths: [`looks.\`${me}\``] }, currentDocument: { exists: true } }]).catch(() => {});
        told = true;
      }
      timer = setTimeout(turn, 4000);
    })();
  }

  /* ---------- Le QR code ---------- */
  function myCode() {
    const link = window.KQr.friend(K.ses.me.pseudo);
    let over = false;
    const page = open('Ton code d’ami', (body) => {
      const code = el('div', 'qr-code');
      code.innerHTML = window.KQr.svg(link);
      const name = el('b', 'qr-name', `@${K.ses.me.pseudo}`);
      const asks = el('ul', 'list');
      body.append(code, name, ui.note('Ton ami le vise avec l’appareil photo de son téléphone, et sa demande arrive ici.'), asks,
        ui.button('btn wide', t('Envoyer le lien'), async () => {
          if (navigator.share) return navigator.share({ url: link }).catch((e) => { if (e.name !== 'AbortError') throw e; });
          await navigator.clipboard.writeText(link);
          toast('Lien copié : envoie-le à ton ami');
        }),
        ui.button('btn ghost wide', t('Scanner le code d’un ami'), async () => { await page.close(); scan(); }));
      // Les demandes arrivent sous le code tant qu'il est affiché
      (async function turn() {
        if (over) return;
        if (!document.hidden) await K.loadFriends().catch(() => {});
        if (over) return;
        asks.replaceChildren(...K.asks.map((r) => K.row(`@${r.fromPseudo}`, t('Veut être ton ami'), [['Accepter', 'btn sm', async () => { await K.accept(r); toast(t(`@${r.fromPseudo} est maintenant ton ami`)); }]], true)));
        setTimeout(turn, 4000);
      })();
    }, () => { over = true; });
  }
  function scan() {
    let stop = null;
    const page = open('Scanner le code d’un ami', (body) => {
      const box = el('div', 'stage scan');
      const v = Object.assign(el('video'), { muted: true });
      v.setAttribute('playsinline', '');
      box.append(v, el('i'));
      body.append(box, ui.note('Vise le QR code affiché dans le Konvert de ton ami. L’image reste sur ton téléphone.'));
      stop = window.KQr.scan(v, async (p) => { navigator.vibrate?.(30); await page.close(); ask(p); }, (e) => {
        box.replaceChildren(el('p', '', t(e.name === 'NotFoundError' ? 'Aucune caméra trouvée' : 'Konvert n’a pas accès à la caméra. Autorise-la dans les réglages de ton appareil.')));
      });
    }, () => stop?.());
  }
  // Un lien d'ami a été ouvert : rien ne part sans un oui
  function ask(pseudo) {
    if (!/^[a-z0-9._]{3,24}$/.test(pseudo)) return;
    K.show('fr');
    sheet((box, close) => {
      box.append(el('b', '', t('Ajouter un ami ?')), el('p', 'qr-name', `@${pseudo}`),
        ui.button('btn', t('Envoyer la demande'), async () => { close(); await K.addFriend(pseudo); K.loadFriends(); }),
        ui.button('btn ghost', t('Non merci'), close));
    });
  }
  $('#qr-mine').addEventListener('click', myCode);
  $('#qr-scan').addEventListener('click', scan);
  $('#c-home').addEventListener('click', () => { if (K.who?.group) openHome(K.who.uid); });
  K.on('start', () => { const p = sessionStorage.konvertAdd; delete sessionStorage.konvertAdd; if (p) ask(p); });

  return {
    openTune, openGames, openHome, grew, ask, start, queue, dock,
    get tune() { return tune; }, player,
    canHear: (name) => window.KTune.SOUND.test(name),
    leave() { tune?.leave(); },
  };
})();
