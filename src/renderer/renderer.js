(() => {
  const k = window.konvert;
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const IS_MAC = k.platform === 'darwin';

  document.body.classList.add(`platform-${k.platform}`);
  // Couleur de Konvert : appliquée tout de suite (mémorisée ici) pour éviter un flash au démarrage
  const setAccent = (a) => {
    document.documentElement.dataset.accent = ['lime', 'orange', 'pink', 'violet', 'blue', 'mint'].includes(a) ? a : 'lime';
    try { localStorage.setItem('kv-accent', a || 'lime'); } catch { /* sans gravité */ }
  };
  try { setAccent(localStorage.getItem('kv-accent')); } catch { /* sans gravité */ }

  const icon = (name, cls = 'ic') => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
  // Famille d'un format, pour sa couleur : vidéo (bleu), son (rose), image (jaune)
  const KINDS = {
    video: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'],
    audio: ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac'],
    image: ['gif', 'webp', 'jpg', 'jpeg', 'png'],
  };
  // Objet illustré d'un format (cassette pour .mp3…), sinon une icône
  const formatArt = (fmt, cls = 'ic') => (window.KonvertFormats.FORMATS[fmt] ? `<img class="fmt-mini" src="img/f-${fmt}.webp" alt="" />` : icon(FORMAT_ICON[fmt] || 'music', cls));
  const kindOf = (fmt) => Object.keys(KINDS).find((kd) => KINDS[kd].includes(String(fmt || '').toLowerCase())) || '';

  /* ---------- Notifications ---------- */

  function toast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = icon(type === 'err' ? 'alert' : type === 'ok' ? 'check' : 'check', 'ic sm');
    el.append(message);
    $('#toasts').append(el);
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 180);
    }, type === 'err' ? 4200 : 2400);
  }

  // Les actions qui renvoient un message d'erreur (ouvrir un fichier…) l'affichent ici
  async function run(promise) {
    const err = await promise;
    if (typeof err === 'string' && err) toast(err, 'err');
  }

  /* ---------- Navigation ---------- */

  let currentView = 'download';

  function moveIndicator() {
    // Profil et Réglages sont dans la barre du bas : rien à surligner dans le menu
    const active = $(`.nav-item[data-view="${currentView}"]`);
    $('.nav-indicator').classList.toggle('off', !active);
    if (active) {
      $('.nav-indicator').style.transform = `translateY(${active.offsetTop}px)`;
      $('.nav-indicator').style.setProperty('--ni', getComputedStyle(active).getPropertyValue('--nc'));
    }
  }

  let actPick = ''; // la colonne d'activité : '' se règle seule, sinon ce qu'on a choisi
  function showView(name, { animate = true } = {}) {
    if (name === currentView) return;
    if (currentView === 'friends') leaveTalk();
    currentView = name;
    $('.app').dataset.view = name;
    autoFold();
    $$('.go').forEach((b) => (b.dataset.view === name ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    $$('.view').forEach((v) => {
      const on = v.dataset.view === name;
      v.hidden = !on;
      v.classList.remove('entering');
      if (on && animate) {
        void v.offsetWidth; // relance l'animation d'entrée
        v.classList.add('entering');
      }
    });
    $('.content').scrollTop = 0;
    moveIndicator();
    scheduleTip(name);
    if (name === 'download') $('#url').focus();
    if (name === 'friends') { refreshFriends({ quiet: false }); refreshPeople(); backToTalk(); }
    if (name === 'settings') loadDiscordNews();
    if (name === 'profile') {
      renderLibrary();
      refreshBackup();
    }
    if (name === 'settings') {
      refreshBackup();
      loadAccess();
    }
    if (name === 'admin') loadAdmin();
    if (name === 'fame') renderFame();
    if (name === 'konverto') openKonverto(); else closeKonverto();
    if (name === 'help') $('#help-q').focus({ preventScroll: true });
  }

  $$('.go').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  // Raccourcis clavier : pas d'animation, on bascule instantanément
  document.addEventListener('keydown', (e) => {
    if (!(IS_MAC ? e.metaKey : e.ctrlKey)) return;
    const view = { 1: 'download', 2: 'convert', 3: 'profile', 4: 'settings', 5: 'help' }[e.key];
    if (view) {
      e.preventDefault();
      showView(view, { animate: false });
    }
  });

  /* ---------- Fiche et réglages du format choisi ---------- */

  const { FORMATS, fieldsFor, clean, estimateKbps } = window.KonvertFormats;
  const formatOptions = {}; // « dl:mp3 » → réglages, retenus pour chaque format
  const optionsOf = (ctx, fmt) => (formatOptions[`${ctx}:${fmt}`] ||= clean(fmt, ctx));
  const saveTimers = {};
  function saveOptions(ctx, fmt) {
    const key = `${ctx}:${fmt}`;
    clearTimeout(saveTimers[key]);
    saveTimers[key] = setTimeout(() => k.formatSave(ctx, fmt, formatOptions[key]), 250);
  }

  const nb = (n, d = 0) => n.toLocaleString(KV_LOCALE, { maximumFractionDigits: d });
  function formatNote(ctx, fmt, opts) {
    if (FORMATS[fmt].kind !== 'audio') return '';
    const kbps = estimateKbps(fmt, opts);
    const weight = kbps ? `Environ ${nb(kbps)} kbps, soit ${nb((kbps * 60) / 8 / 1000, 1)} Mo par minute de son. ` : '';
    if (opts.bitrate === 'source') return 'Le fichier garde le débit du site, sans aucune perte.';
    return weight + (ctx === 'dl'
      ? 'Les sites comme YouTube envoient souvent autour de 130 à 160 kbps : un débit plus haut évite d’en perdre, mais n’ajoute pas de détails.'
      : 'Le résultat ne peut pas être meilleur que le fichier de départ.');
  }

  function renderFormat(ctx, fmt) {
    const f = FORMATS[fmt];
    const opts = optionsOf(ctx, fmt);
    const panel = $(`#${ctx}-panel`);
    panel.dataset.kind = f.kind;
    $(`#${ctx}-art`).src = `img/f-${fmt}.webp`;
    $(`#${ctx}-ext`).textContent = `.${fmt}`;
    $(`#${ctx}-title`).textContent = f.title;
    $(`#${ctx}-about`).textContent = f.about;
    $(`#${ctx}-facts`).replaceChildren(...f.facts.map(([dt, dd]) => {
      const d = document.createElement('div');
      d.append(Object.assign(document.createElement('dt'), { textContent: dt }), Object.assign(document.createElement('dd'), { textContent: dd }));
      return d;
    }));

    const rows = fieldsFor(fmt, ctx).map((fd) => {
      const id = `${ctx}-o-${fd.id}`;
      const row = document.createElement(fd.type === 'switch' ? 'label' : 'div');
      row.className = 'row';
      row.innerHTML = '<div class="row-text"><b></b><span></span></div>';
      $('b', row).textContent = fd.label;
      const hint = $('span', row);
      let input;
      if (fd.type === 'switch') {
        input = Object.assign(document.createElement('input'), { type: 'checkbox', className: 'switch', checked: opts[fd.id] });
        row.append(input);
      } else if (fd.type === 'number') {
        const box = document.createElement('div');
        box.className = 'input-unit';
        input = Object.assign(document.createElement('input'), { type: 'number', min: fd.min, max: fd.max, value: opts[fd.id], placeholder: 'Originale' });
        box.append(input, Object.assign(document.createElement('em'), { textContent: fd.unit }));
        row.append(box);
      } else {
        const box = document.createElement('div');
        box.className = 'select';
        input = document.createElement('select');
        fd.options.forEach(([v, label]) => input.append(new Option(label, v)));
        input.value = opts[fd.id];
        box.append(input);
        box.insertAdjacentHTML('beforeend', icon('chevron', 'ic sm'));
        row.append(box);
      }
      input.id = id;
      input.setAttribute('aria-label', fd.label);
      const sync = () => {
        hint.textContent = fd.type === 'select' ? fd.options.find(([v]) => v === input.value)[2] : fd.hint;
      };
      sync();
      input.addEventListener(fd.type === 'number' ? 'input' : 'change', () => {
        opts[fd.id] = fd.type === 'switch' ? input.checked : input.value;
        sync();
        refresh();
        saveOptions(ctx, fmt);
        if (ctx === 'dl') updateDownloadOptions();
      });
      // Un nombre hors limites est corrigé en sortant du champ
      if (fd.type === 'number') input.addEventListener('blur', () => { input.value = opts[fd.id] = clean(fmt, ctx, opts)[fd.id]; });
      return { fd, row };
    });
    // Certains réglages n'ont de sens qu'avec d'autres (pas de débit si le son est retiré…)
    function refresh() {
      rows.forEach(({ fd, row }) => (row.hidden = !!fd.when && !fd.when(opts)));
      const note = formatNote(ctx, fmt, opts);
      $(`#${ctx}-note`).textContent = note;
      $(`#${ctx}-note`).hidden = !note;
    }
    $(`#${ctx}-fields`).replaceChildren(...rows.map((r) => r.row));
    refresh();
  }

  /* ---------- Télécharger ---------- */

  const PLATFORMS = [
    { re: /(youtube\.com|youtu\.be)/i, name: 'YouTube', color: '#ff3b3b' },
    { re: /tiktok\.com/i, name: 'TikTok', color: '#25f4ee' },
    { re: /(twitter\.com|\/\/(www\.)?x\.com)/i, name: 'X', color: '#e7e9ea' },
    { re: /instagram\.com/i, name: 'Instagram', color: '#e1306c' },
    { re: /(facebook\.com|fb\.watch)/i, name: 'Facebook', color: '#1877f2' },
    { re: /reddit\.com|redd\.it/i, name: 'Reddit', color: '#ff4500' },
    { re: /vimeo\.com/i, name: 'Vimeo', color: '#1ab7ea' },
    { re: /soundcloud\.com/i, name: 'SoundCloud', color: '#ff7700' },
    { re: /twitch\.tv/i, name: 'Twitch', color: '#9146ff' },
    { re: /dailymotion\.com|dai\.ly/i, name: 'Dailymotion', color: '#0a84ff' },
    { re: /pinterest\./i, name: 'Pinterest', color: '#e60023' },
    { re: /snapchat\.com/i, name: 'Snapchat', color: '#fffc00' },
    { re: /threads\.(net|com)/i, name: 'Threads', color: '#e7e9ea' },
    { re: /bilibili\.com/i, name: 'Bilibili', color: '#00a1d6' },
  ];
  const DEFAULT_HINT = 'Un lien collé n’importe où dans la fenêtre arrive ici';

  const urlInput = $('#url');
  let dlFormat = 'mp4';
  let badgeToken = 0;

  $$('#dl-format .format-card').forEach((card) =>
    card.addEventListener('click', () => {
      dlFormat = card.dataset.v;
      $$('#dl-format .format-card').forEach((c) => c.setAttribute('aria-checked', String(c === card)));
      renderFormat('dl', dlFormat);
      updateDownloadOptions();
    })
  );

  const parseUrls = (text) => (text || '').split(/\s+/).map((s) => s.trim()).filter((s) => /^https?:\/\/\S+\.\S+/i.test(s));
  const isTikTok = (u) => /tiktok\.com/i.test(u);

  function updateDownloadOptions() {
    const isVideo = FORMATS[dlFormat].kind === 'video';
    $('#dl-meta-hint').textContent = ['mp4', 'mp3', 'm4a', 'flac'].includes(dlFormat)
      ? 'Ajoutés dans le fichier' : `Le titre est ajouté. Un .${dlFormat} ne prend pas la miniature`;
    $('#dl-name-ext').textContent = `.${dlFormat}`;
    // Un fichier par chapitre : pas pour une playlist, et sans sous-titres incrustés
    $('#dl-chapters-row').hidden = $('#dl-playlist').checked;
    $('#dl-burn-row').hidden = !isVideo || ($('#dl-chapters').checked && !$('#dl-playlist').checked);

    const urls = parseUrls(urlInput.value);
    const platform = urls.length ? PLATFORMS.find((p) => p.re.test(urls[0])) : null;
    const badge = $('#platform-badge');
    if (platform) {
      const label = urls.length > 1 ? `${platform.name} +${urls.length - 1}` : platform.name;
      if (badge.hidden || badge.textContent !== label) {
        badge.hidden = true; // ré-affiché juste après pour rejouer l'apparition
        badge.textContent = label;
        badge.style.setProperty('--dot', platform.color);
        const token = ++badgeToken;
        requestAnimationFrame(() => token === badgeToken && (badge.hidden = false));
      }
    } else {
      badgeToken++;
      badge.hidden = true;
    }

    $('#dl-name-hint').textContent = urls.length > 1 ? 'Numéroté pour chaque lien : nom 1, nom 2…' : 'Vide : le titre de la vidéo';
    const hint = $('#composer-hint');
    if (urls.length > 1) hint.innerHTML = `<b>${urls.length} liens</b>, enregistrés en .${dlFormat}`;
    else if (urls.some(isTikTok) && isVideo) hint.innerHTML = optionsOf('dl', dlFormat).nowm ? '<b>TikTok</b>, version sans filigrane si elle existe' : '<b>TikTok</b>, filigrane conservé';
    else if (urls.length) hint.innerHTML = `<b>Entrée</b> pour enregistrer en .${dlFormat}`;
    else hint.textContent = DEFAULT_HINT;
  }

  urlInput.addEventListener('input', updateDownloadOptions);
  urlInput.addEventListener('keydown', (e) => e.key === 'Enter' && startDownloads());

  $('#paste').addEventListener('click', async () => {
    const text = (await k.readClipboard()).trim();
    if (!parseUrls(text).length) {
      toast('Aucun lien dans le presse-papiers', 'err');
      return;
    }
    urlInput.value = text;
    updateDownloadOptions();
    urlInput.focus();
  });
  $('#download-btn').addEventListener('click', () => startDownloads());

  // Lien copié puis « Télécharger » depuis l'icône de la barre des menus : la fenêtre peut rester fermée
  // Lien copié (barre des menus), partagé (Android) ou envoyé par l'extension du navigateur
  function receiveLink(ask) {
    const { url, kind, friend, res, format, from, to } = typeof ask === 'string' ? { url: ask } : ask || {};
    if (friend) return askFriend(friend);
    if (!url) return;
    showView('download');
    // « Vidéo » ou « Son » demandé : ton format s'il convient, sinon le plus courant
    const fmt = format || (!kind || FORMATS[dlFormat].kind === kind ? dlFormat : kind === 'audio' ? 'mp3' : 'mp4');
    urlInput.value = url;
    updateDownloadOptions();
    // Passage choisi sur la page, avec le bouton de l'extension
    const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    $('#dl-from').value = from || to ? clock(from || 0) : '';
    $('#dl-to').value = to ? clock(to) : '';
    startDownloads(fmt, res ? { res } : {});
    // Si Konvert a besoin d'un choix (playlist…), on montre la fenêtre
    setTimeout(() => { if ($$('.modal').some((m) => !m.hidden)) k.showWindow(); }, 2500);
  }
  k.onTrayDownload(receiveLink);

  // Playlist : on montre les vidéos et on garde celles qui sont cochées
  async function choosePlaylist(url) {
    const m = $('#pl-modal');
    $('#pl-title').textContent = 'Lecture de la playlist…';
    $('#pl-count').textContent = '';
    $('#pl-list').replaceChildren();
    $('#pl-ok').disabled = true;
    m.hidden = false;
    m.classList.remove('leaving');
    const r = await k.playlist(url);
    if (m.hidden) return null;
    if (r.error || !r.entries?.length) {
      closePl();
      toast(r.error || 'Aucune vidéo trouvée dans cette playlist', 'err');
      return null;
    }
    $('#pl-title').textContent = r.title || 'Playlist';
    $('#pl-list').replaceChildren(...r.entries.map((e) => {
      const li = document.createElement('li');
      li.innerHTML = '<label><input type="checkbox" checked /><span class="num"></span><b></b><em class="num"></em></label>';
      li.dataset.n = e.n;
      $('span', li).textContent = e.n;
      $('b', li).textContent = e.title;
      $('em', li).textContent = e.duration ? `${Math.floor(e.duration / 60)}:${String(Math.round(e.duration % 60)).padStart(2, '0')}` : '';
      return li;
    }));
    const count = () => {
      const n = $$('#pl-list input:checked').length;
      $('#pl-count').textContent = `${n} sur ${r.entries.length} vidéos`;
      $('#pl-ok').disabled = !n;
      $('#pl-all').checked = n === r.entries.length;
    };
    count();
    $('#pl-list').onchange = count;
    $('#pl-all').onchange = (e) => { $$('#pl-list input').forEach((i) => (i.checked = e.target.checked)); count(); };
    return new Promise((resolve) => {
      $('#pl-ok').onclick = () => {
        const picked = $$('#pl-list li').filter((li) => $('input', li).checked).map((li) => li.dataset.n);
        closePl();
        resolve(picked.length === r.entries.length ? '' : picked.join(','));
      };
      $('#pl-cancel').onclick = $('#pl-close').onclick = () => { closePl(); resolve(null); };
    });
  }
  function closePl() {
    const m = $('#pl-modal');
    if (m.hidden) return;
    m.classList.add('leaving');
    setTimeout(() => { m.hidden = true; m.classList.remove('leaving'); }, 150);
  }

  // « Tu as déjà cette vidéo » : rend les liens à télécharger, ou null si on ferme sans choisir
  function askAgain(urls, have) {
    const old = have.filter(Boolean);
    const others = urls.filter((_, i) => !have[i]);
    $('#dup-title').textContent = old.length === 1 ? 'Tu as déjà cette vidéo' : `Tu as déjà ${old.length} de ces vidéos`;
    $('#dup-list').replaceChildren(...old.map((x) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="dup-img"></span><span class="row-text"><b translate="no"></b><span></span></span><button class="btn ghost sm" type="button">Ouvrir</button>';
      $('b', li).textContent = x.title || baseName(x.file);
      $('.row-text span', li).textContent = x.format.toUpperCase();
      if (x.thumbnail) { const img = new Image(); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.src = x.thumbnail; $('.dup-img', li).append(img); } else $('.dup-img', li).innerHTML = icon('film');
      $('button', li).onclick = () => { $('#dup-close').click(); openPreview({ file: x.file, title: x.title, thumbnail: x.thumbnail }); };
      return li;
    }));
    $('#dup-skip').textContent = others.length ? (others.length === 1 ? 'Télécharger l’autre' : `Télécharger les ${others.length} autres`) : 'Ne pas télécharger';
    const m = $('#dup-modal');
    m.hidden = false;
    m.classList.remove('leaving');
    $('#dup-skip').focus();
    return new Promise((resolve) => {
      const end = (v) => () => { closeModal('#dup-modal'); resolve(v); };
      $('#dup-again').onclick = end(urls);
      $('#dup-skip').onclick = end(others);
      $('#dup-close').onclick = end(null);
    });
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#dup-modal').hidden) $('#dup-close').click(); });

  for (const id of ['#dl-playlist', '#dl-chapters']) $(id).addEventListener('change', updateDownloadOptions);
  // « Couper les sponsors » reste comme on l'a mis
  try { $('#dl-sponsors').checked = localStorage.getItem('kv-sponsors') === '1'; } catch { /* sans gravité */ }
  $('#dl-sponsors').addEventListener('change', (e) => { try { localStorage.setItem('kv-sponsors', e.target.checked ? '1' : ''); } catch { /* sans gravité */ } });

  async function startDownloads(fmt = dlFormat, chosen = {}) {
    let urls = parseUrls(urlInput.value);
    if (!urls.length) {
      const c = $('#composer');
      c.classList.remove('shake');
      void c.offsetWidth;
      c.classList.add('shake');
      urlInput.focus();
      toast(urlInput.value.trim() ? 'Ce texte n’est pas un lien' : 'Colle d’abord un lien', 'err');
      return;
    }
    const baseName = $('#dl-name').value.trim();
    let playlistItems = '';
    if ($('#dl-playlist').checked && urls.length === 1) {
      playlistItems = await choosePlaylist(urls[0]);
      if (playlistItems === null) return;
    }
    // Déjà téléchargé dans ce format : on le dit avant de recommencer
    if (!$('#dl-playlist').checked && !$('#dl-from').value && !$('#dl-to').value) {
      const have = await k.already(urls, fmt);
      const again = Array.isArray(have) && have.some(Boolean) ? await askAgain(urls, have) : urls;
      if (!again) return;
      if (!again.length) { urlInput.value = ''; updateDownloadOptions(); return; }
      urls = again;
    }
    urls.forEach((url, i) => {
      k.download({
        url,
        filename: baseName ? (urls.length > 1 ? `${baseName} ${i + 1}` : baseName) : '',
        clipStart: $('#dl-from').value,
        clipEnd: $('#dl-to').value,
        format: fmt,
        options: { ...optionsOf('dl', fmt), ...chosen },
        noWatermark: isTikTok(url) && !!optionsOf('dl', fmt).nowm,
        metadata: $('#dl-meta').checked,
        playlist: $('#dl-playlist').checked,
        playlistItems,
        subsFile: $('#dl-subs-file').checked,
        sponsors: $('#dl-sponsors').checked,
        chapters: $('#dl-chapters').checked && !$('#dl-playlist').checked,
        burnLang: FORMATS[fmt].kind === 'video' && !$('#dl-burn-row').hidden ? $('#dl-burn').value : '',
      });
    });
    urlInput.value = '';
    $('#dl-name').value = '';
    $('#dl-from').value = '';
    $('#dl-to').value = '';
    updateDownloadOptions();
  }

  /* ---------- Convertir ---------- */

  let files = [];
  let cvFormat = 'gif';
  $$('#cv-format .chips button').forEach((b) =>
    b.addEventListener('click', () => {
      cvFormat = b.dataset.v;
      $$('#cv-format .chips button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderFormat('cv', cvFormat);
      updateConvertOptions();
    })
  );

  // Préréglages : le bon format, la bonne taille et le bon cadrage en un clic
  const PRESETS = {
    discord: { format: 'mp4', target: '10', crop: '' },
    whatsapp: { format: 'mp4', target: '16', crop: '' },
    instagram: { format: 'mp4', target: '', crop: '4:5' },
    tiktok: { format: 'mp4', target: '', crop: '9:16' },
    sound: { format: 'mp3', target: '', crop: '' },
    gif: { format: 'gif', target: '', crop: '' },
  };
  $$('#cv-presets button').forEach((b) => b.addEventListener('click', () => {
    const p = PRESETS[b.dataset.preset];
    $(`#cv-format button[data-v="${p.format}"]`).click();
    $('#cv-target').value = p.target;
    $('#cv-crop').value = p.crop;
    $$('#cv-presets button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    toast(`Préréglage ${$('b', b).textContent} choisi`);
  }));
  const unpreset = () => $$('#cv-presets button').forEach((x) => x.setAttribute('aria-pressed', 'false'));
  $('#cv-target').addEventListener('change', unpreset);
  $('#cv-crop').addEventListener('change', unpreset);
  $('#cv-crop').addEventListener('change', () => { $('#cv-crop-hint').textContent = $('#cv-crop').value === '9:16b' ? 'Toute l’image reste visible, prête pour TikTok' : 'Garde le centre de l’image au format choisi'; });

  function updateConvertOptions() {
    const still = FORMATS[cvFormat].group === 'still';
    $('#cv-clip-label').textContent = still ? 'Instant capturé' : 'Passage';
    $('#cv-clip-hint').textContent = still ? 'Le moment de la vidéo à garder en image, par exemple 0:12' : 'Ne garder qu’une partie, par exemple de 0:05 à 0:12';
    $('#cv-clip-to').hidden = $('#cv-end').hidden = still;
    const kind = FORMATS[cvFormat].kind;
    $('#cv-crop-row').hidden = kind === 'audio';
    $('#cv-target-row').hidden = kind !== 'video' || cvFormat === 'avi';
    $('#cv-tempo-row').hidden = still;
    $('#cv-rotate-row').hidden = kind === 'audio';
    $('#cv-mute-row').hidden = kind !== 'video';
    $('#cv-steady-row').hidden = $('#cv-burn-row').hidden = kind !== 'video';
    $('#cv-name-ext').textContent = `.${cvFormat}`;
    $('#cv-name').placeholder = files.length > 1 ? 'Nom 1, nom 2…' : 'Nom d’origine';

    const n = files.length;
    $('#convert-btn').disabled = n === 0;
    $('#convert-label').textContent = n > 1 ? `Convertir ${n} fichiers en .${cvFormat}` : `Convertir en .${cvFormat}`;
    $('#convert-hint').textContent = n ? `${n} fichier${n > 1 ? 's' : ''} prêt${n > 1 ? 's' : ''}` : 'Aucun fichier pour l’instant';
    updateStrip();
  }

  /* ---------- Frise : choisir le passage en faisant glisser ---------- */

  const strip = { file: null, dur: 0, kind: '', a: 0, b: 0, token: 0 };
  const VIDEO_EXT = /\.(mp4|mov|mkv|webm|avi|m4v|flv|wmv|mpg|mpeg|3gp|ts)$/i;
  const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i;
  const clock = (t) => {
    t = Math.round(t * 10) / 10;
    const m = Math.floor(t / 60), sec = Math.round((t - m * 60) * 10) / 10;
    const ss = sec.toFixed(t < 60 && sec % 1 > 0.05 ? 1 : 0).replace('.', ',');
    return `${m}:${(sec < 10 ? '0' : '') + ss}`;
  };
  const parseClock = (v) => {
    if (!String(v).trim()) return null;
    const parts = String(v).trim().replace(',', '.').split(':').map(Number);
    return parts.some(isNaN) ? null : parts.reduce((acc, x) => acc * 60 + x, 0);
  };
  const stillOut = () => FORMATS[cvFormat].group === 'still';

  async function updateStrip() {
    const box = $('#cv-strip');
    const f = files.length === 1 ? files[0] : null;
    const usable = f && (VIDEO_EXT.test(f) || AUDIO_EXT.test(f));
    if (!usable) {
      box.hidden = true;
      strip.file = null;
      stopStrip();
      return;
    }
    if (strip.file !== f) {
      strip.file = f;
      strip.dur = 0;
      const token = ++strip.token;
      box.hidden = false;
      box.classList.add('loading');
      $('#cv-strip-img').removeAttribute('src');
      const r = await k.mediaStrip(f);
      if (token !== strip.token) return;
      box.classList.remove('loading');
      if (!r || !r.duration) { box.hidden = true; return; }
      strip.dur = r.duration;
      strip.kind = r.kind;
      box.classList.toggle('audio', r.kind === 'audio');
      if (r.img) $('#cv-strip-img').src = r.img;
      const v = $('#cv-strip-video');
      v.hidden = r.kind !== 'video';
      v.src = (await k.mediaUrl(f))?.url || '';
      v.onloadedmetadata = () => { v.currentTime = strip.a; };
      syncFromInputs();
    }
    box.hidden = false;
    box.classList.toggle('single', stillOut());
    renderStrip();
  }
  function syncFromInputs() {
    const a = parseClock($('#cv-start').value), b = parseClock($('#cv-end').value);
    strip.a = Math.min(Math.max(0, a ?? 0), strip.dur);
    strip.b = b === null || b <= strip.a ? strip.dur : Math.min(b, strip.dur);
  }
  function renderStrip() {
    if (!strip.dur) return;
    const pa = (strip.a / strip.dur) * 100, pb = (strip.b / strip.dur) * 100;
    const single = stillOut();
    $('#cv-h-start').style.left = `${pa}%`;
    $('#cv-h-end').style.left = `${pb}%`;
    $('#cv-shade-l').style.width = `${pa}%`;
    $('#cv-shade-r').style.left = `${single ? 100 : pb}%`;
    $('#cv-shade-r').style.width = single ? '0' : `${100 - pb}%`;
    $('#cv-strip-sel').style.left = `${pa}%`;
    $('#cv-strip-sel').style.width = single ? '0' : `${pb - pa}%`;
    $('#cv-t-start').textContent = clock(strip.a);
    $('#cv-t-end').textContent = single ? '' : clock(strip.b);
    const tempo = parseFloat($('#cv-tempo').value) || 1;
    $('#cv-t-len').textContent = single
      ? 'L’image prise à cet instant'
      : `Passage de ${clock((strip.b - strip.a) / tempo)}${tempo !== 1 ? ` (vitesse ×${String(tempo).replace('.', ',')})` : ''}`;
  }
  function writeInputs() {
    $('#cv-start').value = strip.a > 0.05 ? clock(strip.a) : '';
    $('#cv-end').value = strip.b < strip.dur - 0.05 ? clock(strip.b) : '';
  }
  ['#cv-start', '#cv-end'].forEach((sel) => $(sel).addEventListener('input', () => {
    if (!strip.dur) return;
    syncFromInputs();
    renderStrip();
  }));
  $('#cv-tempo').addEventListener('change', renderStrip);

  // Glisser une poignée, ou cliquer sur la frise pour y amener la plus proche
  const seekPreview = (t) => {
    const v = $('#cv-strip-video');
    if (strip.kind === 'video' && v.readyState >= 1) { v.pause(); v.currentTime = t; }
  };
  function dragHandle(which, e) {
    const track = $('#cv-strip-track');
    const rect = track.getBoundingClientRect();
    const move = (ev) => {
      const t = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)) * strip.dur;
      const gap = Math.min(0.2, strip.dur / 50);
      if (which === 'start') strip.a = stillOut() ? t : Math.min(t, strip.b - gap);
      else strip.b = Math.max(t, strip.a + gap);
      strip.a = Math.max(0, strip.a);
      strip.b = Math.min(strip.dur, strip.b);
      renderStrip();
      writeInputs();
      seekPreview(which === 'start' ? strip.a : strip.b);
    };
    const up = () => {
      track.classList.remove('dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      unpreset();
    };
    stopStrip();
    track.classList.add('dragging');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    move(e);
  }
  $('#cv-strip-track').addEventListener('pointerdown', (e) => {
    if (!strip.dur) return;
    e.preventDefault();
    let which = e.target.dataset?.h;
    if (!which) {
      const rect = e.currentTarget.getBoundingClientRect();
      const t = ((e.clientX - rect.left) / rect.width) * strip.dur;
      which = stillOut() || Math.abs(t - strip.a) <= Math.abs(t - strip.b) ? 'start' : 'end';
    }
    $(`#cv-h-${which}`).focus({ preventScroll: true });
    dragHandle(which, e);
  });
  // Flèches du clavier sur une poignée : un dixième de seconde (une seconde avec Maj)
  $$('.strip-h').forEach((h) => h.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || !strip.dur) return;
    e.preventDefault();
    const d = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1);
    if (h.dataset.h === 'start') strip.a = Math.min(Math.max(0, strip.a + d), stillOut() ? strip.dur : strip.b - 0.1);
    else strip.b = Math.max(Math.min(strip.dur, strip.b + d), strip.a + 0.1);
    renderStrip();
    writeInputs();
    seekPreview(h.dataset.h === 'start' ? strip.a : strip.b);
  }));

  // Lire le passage choisi, à la vitesse choisie
  let playTimer = null;
  function stopStrip() {
    const v = $('#cv-strip-video');
    v.pause();
    cancelAnimationFrame(playTimer);
    $('#cv-strip-head').hidden = true;
    $('#cv-strip-play').innerHTML = icon('play', 'ic sm');
    $('#cv-strip-play').title = 'Lire le passage';
  }
  $('#cv-strip-play').addEventListener('click', async () => {
    const v = $('#cv-strip-video');
    if (!v.paused) return stopStrip();
    if (!strip.dur) return;
    v.currentTime = strip.a;
    v.playbackRate = parseFloat($('#cv-tempo').value) || 1;
    v.muted = false;
    try { await v.play(); } catch { return; }
    $('#cv-strip-play').innerHTML = icon('pause', 'ic sm');
    $('#cv-strip-play').title = 'Arrêter';
    const head = $('#cv-strip-head');
    head.hidden = false;
    const end = stillOut() ? strip.dur : strip.b;
    const tick = () => {
      if (v.paused) return stopStrip();
      if (v.currentTime >= end) { stopStrip(); v.currentTime = strip.a; return; }
      head.style.left = `${(v.currentTime / strip.dur) * 100}%`;
      playTimer = requestAnimationFrame(tick);
    };
    tick();
  });

  function addFiles(paths) {
    const before = files.length;
    for (const p of paths) if (p && !files.includes(p)) files.push(p);
    k.allowMedia(paths);
    renderFiles();
    if (files.length > before) showView('convert');
  }

  function renderFiles() {
    const list = $('#file-list');
    const existing = new Map($$('.file-row', list).map((li) => [li.dataset.path, li]));
    for (const p of files) {
      if (existing.has(p)) {
        existing.delete(p);
        continue;
      }
      const li = document.createElement('li');
      li.className = 'file-row';
      li.dataset.path = p;
      const name = p.split(/[\\/]/).pop();
      const ext = name.includes('.') ? '.' + name.split('.').pop().toLowerCase() : '';
      li.innerHTML = `<span class="fthumb">${icon('file', 'ic sm')}</span><span class="name"></span><span class="ext"></span><button class="icon-btn" title="Retirer">${icon('x', 'ic sm')}</button>`;
      $('.name', li).textContent = name;
      $('.name', li).title = p;
      $('.ext', li).textContent = ext;
      $('.ext', li).hidden = !ext;
      $('button', li).addEventListener('click', () => {
        files = files.filter((f) => f !== p);
        renderFiles();
      });
      list.append(li);
      k.thumb(p).then((url) => {
        if (!url) return;
        const img = new Image();
        img.src = url;
        $('.fthumb', li).replaceChildren(img);
      });
    }
    // Les fichiers retirés sortent en douceur
    for (const li of existing.values()) {
      li.classList.add('leaving');
      setTimeout(() => li.remove(), 180);
    }
    updateConvertOptions();
  }

  const recorder = window.KRecord({ k, $, toast, show: (id) => show(id), close: (id) => closeModal(id), done: (path) => { if (document.body.classList.contains('compact')) toggleCompact(false); addFiles([path]); } });
  $('#dropzone').addEventListener('click', async () => addFiles(await k.chooseFiles()));

  // Fichiers lâchés sur l'icône de Konvert : direction Convertir
  const openFromIcon = (paths) => {
    if (!paths?.length) return;
    if (document.body.classList.contains('compact')) toggleCompact(false);
    showView('convert');
    addFiles(paths);
  };
  k.onOpenFiles(openFromIcon);
  setTimeout(() => k.openFilesReady().then(openFromIcon).then(() => k.linkReady()).then(receiveLink), 300);

  // Mode compact : le lien et l'activité, dans une petite fenêtre toujours devant
  async function toggleCompact(on) {
    document.body.classList.toggle('compact', on);
    $('#compact-btn').setAttribute('aria-pressed', String(on));
    $('#compact-btn').title = on ? 'Revenir à la grande fenêtre' : 'Mode compact : petite fenêtre toujours devant';
    if (on) showView('download');
    sizeUp();
    await k.compact(on);
  }
  // Activité réduite : une colonne étroite, une miniature et un pourcentage par tâche
  // Vide, ou pendant qu'on discute, elle se range d'elle-même ; un clic sur la flèche décide à sa place
  function autoFold() {
    if (!actPick) foldActivity(document.body.classList.contains('desk') && (currentView === 'friends' || !$('#empty').hidden), false);
  }
  function foldActivity(on, keep = true) {
    $('.app').classList.toggle('act-mini', on);
    $('#act-fold').setAttribute('aria-pressed', String(on));
    $('#act-fold').title = on ? 'Agrandir l’activité' : 'Réduire l’activité';
    if (!keep) return;
    actPick = on ? 'mini' : 'wide';
    try { localStorage.setItem('kv-act-mini', on ? '1' : ''); } catch { /* sans gravité */ }
  }
  // Ordinateur, fenêtre assez large : discussions en grand, à côté de la liste
  const roomy = matchMedia('(min-width: 841px)');
  function sizeUp() {
    document.body.classList.toggle('desk', roomy.matches && !document.body.classList.contains('platform-android') && !document.body.classList.contains('compact'));
    placeChat();
    autoFold();
  }
  try { if (localStorage.getItem('kv-act-mini') === '1') foldActivity(true); } catch { /* sans gravité */ }
  roomy.addEventListener('change', sizeUp);
  setTimeout(sizeUp);
  $('#act-fold').addEventListener('click', () => foldActivity(!$('.app').classList.contains('act-mini')));
  $('#compact-btn').addEventListener('click', () => toggleCompact(!document.body.classList.contains('compact')));

  // Les sous-titres à incruster : ceux que la vidéo contient, ou un fichier choisi ici
  let burnFile = '';
  let burnWas = '';
  const setBurn = (v, file = '') => {
    burnFile = file;
    burnWas = $('#cv-burn').value = v;
    $('#cv-burn-hint').textContent = file ? file.split(/[\\/]/).pop() : 'Toujours visibles, prêts pour TikTok ou Instagram';
  };
  $('#cv-burn').addEventListener('change', async (e) => {
    if (e.target.value !== 'file') return setBurn(e.target.value);
    const file = await k.chooseSubs();
    if (file) setBurn('file', file); else setBurn(burnWas === 'file' ? '' : burnWas);
  });

  $('#convert-btn').addEventListener('click', () => {
    if (!files.length) return;
    const baseName = $('#cv-name').value.trim();
    files.forEach((input, i) => {
      k.convert({
        input,
        filename: baseName ? (files.length > 1 ? `${baseName} ${i + 1}` : baseName) : '',
        format: cvFormat,
        options: { ...optionsOf('cv', cvFormat) },
        start: $('#cv-start').value,
        end: FORMATS[cvFormat].group === 'still' ? '' : $('#cv-end').value,
        crop: FORMATS[cvFormat].kind === 'audio' ? '' : $('#cv-crop').value,
        targetMB: FORMATS[cvFormat].kind === 'video' ? $('#cv-target').value : '',
        tempo: FORMATS[cvFormat].group === 'still' ? 1 : parseFloat($('#cv-tempo').value) || 1,
        rotate: FORMATS[cvFormat].kind === 'audio' ? '' : $('#cv-rotate').value,
        mute: FORMATS[cvFormat].kind === 'video' && $('#cv-mute').checked,
        steady: FORMATS[cvFormat].kind === 'video' && $('#cv-steady').checked,
        burn: FORMATS[cvFormat].kind === 'video' && !!$('#cv-burn').value,
        burnFile: $('#cv-burn').value === 'file' ? burnFile : '',
      });
    });
    $('#cv-name').value = '';
    setBurn('');
    toast(`${files.length > 1 ? `${files.length} conversions lancées` : 'Conversion lancée'} en .${cvFormat}`);
    files = [];
    renderFiles();
  });

  /* ---------- Glisser-déposer n'importe où ---------- */

  const overlay = $('#drop-overlay');
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    overlay.classList.add('show');
    $('#dropzone').classList.add('over');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    if (--dragDepth <= 0) {
      dragDepth = 0;
      overlay.classList.remove('show');
      $('#dropzone').classList.remove('over');
    }
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  // Rust version: the system hands over the paths of the dropped files
  if (k.onDragDrop) k.onDragDrop({
    enter: () => { overlay.classList.add('show'); $('#dropzone').classList.add('over'); },
    leave: () => { dragDepth = 0; overlay.classList.remove('show'); $('#dropzone').classList.remove('over'); },
    drop: (paths) => {
      dragDepth = 0;
      overlay.classList.remove('show');
      $('#dropzone').classList.remove('over');
      if (paths.length) addFiles(paths);
    },
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove('show');
    $('#dropzone').classList.remove('over');
    const dropped = [...e.dataTransfer.files].map((f) => k.pathForFile(f)).filter(Boolean);
    if (dropped.length) {
      addFiles(dropped);
      return;
    }
    // Un lien glissé depuis le navigateur
    const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (parseUrls(text).length) {
      urlInput.value = text.trim();
      showView('download');
      updateDownloadOptions();
    }
  });

  /* ---------- Activité ---------- */

  const jobEls = new Map();
  const jobState = new Map();
  const ACTIVE = ['queued', 'preparing', 'running', 'processing', 'paused'];
  const FINISHED = ['done', 'error', 'cancelled'];
  const FORMAT_ICON = { mp4: 'film', mov: 'film', webm: 'film', mkv: 'film', avi: 'film', gif: 'image', webp: 'image', jpg: 'image', png: 'image' };
  const STATUS_TEXT = { preparing: 'Préparation…', running: 'En cours…', processing: 'Finalisation…', done: 'Terminé', error: 'Échec', cancelled: 'Annulé' };

  function createJobEl(id) {
    const li = document.createElement('li');
    li.className = 'job';
    li.dataset.id = id;
    li.innerHTML = `
      <div class="job-top">
        <div class="thumb"></div>
        <div class="job-info">
          <div class="job-title" translate="no"></div>
          <div class="job-meta"><span class="status-icon">${icon('check')}</span><span class="badge"></span><span class="meta-text num"></span></div>
        </div>
        <div class="job-actions"></div>
      </div>
      <div class="job-error" hidden></div>
      <div class="job-steps" aria-hidden="true">
        <div class="step" data-step="0"><i></i><span>Lien</span></div>
        <div class="step" data-step="1"><i></i><span>Téléchargement</span></div>
        <div class="step" data-step="2"><i></i><span>Finition</span></div>
      </div>
      <div class="bar"><i></i></div>
      <p class="job-say" aria-live="polite"><span class="say-what"></span><span class="say-num num"></span></p>`;
    $('#jobs').prepend(li);
    jobEls.set(id, li);
    return li;
  }

  function renderJob(id) {
    const s = jobState.get(id);
    const el = jobEls.get(id) || createJobEl(id);
    const fmt = (s.format || '').toLowerCase();
    const shortTitle = s.kind === 'download' && s.title === s.source?.url ? s.title.replace(/^https?:\/\/(www\.)?/, '') : s.title;
    if (!el.querySelector('.job-title-input')) $('.job-title', el).textContent = s.status === 'done' && s.file ? baseName(s.file) : s.wish || shortTitle || '';
    $('.job-title', el).title = s.title || '';
    $('.badge', el).textContent = fmt ? `.${fmt}` : '';
    el.dataset.kind = kindOf(fmt);

    const thumb = $('.thumb', el);
    // Fichier terminé sans miniature en ligne : on la fabrique (un GIF reste animé)
    if (s.status === 'done' && s.file && !s.thumbAsked && (!s.thumbnail || s.kind === 'convert')) {
      s.thumbAsked = true;
      k.thumb(s.file).then((url) => {
        if (url && jobState.get(id) === s) {
          s.thumbnail = url;
          renderJob(id);
        }
      });
    }
    thumb.classList.toggle('clickable', s.status === 'done' && !!s.file);
    if (s.thumbnail && thumb.dataset.src !== s.thumbnail) {
      thumb.querySelector('img:not(.fmt-mini)')?.remove();
      thumb.dataset.src = s.thumbnail;
      const img = new Image();
      img.onload = () => img.classList.add('loaded');
      img.src = s.thumbnail;
      thumb.append(img);
    } else if (!thumb.dataset.icon) {
      thumb.dataset.icon = '1';
      thumb.insertAdjacentHTML('afterbegin', formatArt(fmt));
    }

    const known = typeof s.percent === 'number' && s.percent > 0;
    const active = ACTIVE.includes(s.status);
    el.className = `job ${s.status || ''}${active && !known ? ' indeterminate' : ''}`;
    const fill = active && known ? Math.min(1, s.percent / 100) : 0;
    $('.bar i', el).style.transform = fill ? `scaleX(${fill})` : '';
    el.style.setProperty('--p', s.status === 'done' ? 1 : fill);
    $('.thumb', el).dataset.pct = active && known ? `${Math.round(s.percent)}%` : '';

    // Étapes d'un téléchargement : lien, téléchargement, finition
    const step = { preparing: 0, running: 1, processing: 2 }[s.status] ?? (s.status === 'done' ? 3 : -1);
    if (s.kind === 'download') {
      if (step >= 0) s.lastStep = Math.min(step, 2);
      for (const st of $$('.step', el)) {
        const n = +st.dataset.step;
        st.classList.toggle('done', step > n);
        st.classList.toggle('now', step === n);
        st.classList.toggle('stuck', FINISHED.includes(s.status) && s.status !== 'done' && s.lastStep === n);
        $('i', st).style.setProperty('--f', step === n && known ? fill : 0);
      }
    }
    el.classList.toggle('stepped', s.kind === 'download');

    const say = progressText(s, known);
    $('.say-what', el).textContent = say.line;
    $('.say-num', el).textContent = say.num || '';
    $('.meta-text', el).textContent = say.meta;
    $('.meta-text', el).title = s.file || '';

    const errEl = $('.job-error', el);
    errEl.hidden = s.status !== 'error';
    if (s.status === 'error') errEl.textContent = s.error || 'Erreur inconnue';

    const actions = $('.job-actions', el);
    el.draggable = s.status === 'done' && !!s.file;
    const kept = library.some((it) => it.file === s.file);
    const key = `${s.status}|${s.file}|${kept}`;
    if (actions.dataset.key !== key) {
      actions.dataset.key = key;
      actions.replaceChildren();
      const add = (name, title, fn) => {
        const b = document.createElement('button');
        b.className = 'icon-btn';
        b.title = title;
        b.innerHTML = icon(name, 'ic sm');
        b.addEventListener('click', fn);
        actions.append(b);
        return b;
      };
      if (s.kind === 'download' && s.status === 'running') add('pause', 'Mettre en pause', () => k.pause(id));
      if (s.status === 'paused') add('play', 'Reprendre', () => k.resume(id));
      if (active && canName(s)) add('pencil', 'Renommer', () => startRename(id));
      if (active) add('x', 'Annuler', () => k.cancel(id));
      if (s.status === 'done' && s.file) {
        add('pencil', 'Renommer', () => startRename(id));
        add('bookmark', kept ? 'Dans la bibliothèque' : 'Garder dans la bibliothèque', () => keep(s)).classList.toggle('on', kept);
        add('folder', 'Afficher dans le dossier', () => run(k.showItem(s.file)));
      }
      if (s.status === 'error' && s.kind !== 'convert' && s.source?.url && !s.reported) {
        add('flag', 'Ça ne marche pas : prévenir l’équipe', async () => {
          const r = await k.report({ url: s.source.url, error: s.error || '' });
          if (r.error) return toast(r.error, 'err');
          s.reported = true;
          renderJob(id);
          toast('Merci ! Le lien a été envoyé à l’équipe Konvert.', 'ok');
        });
      }
      if ((s.status === 'error' || s.status === 'cancelled') && s.source) {
        add('retry', 'Réessayer', () => {
          removeJob(id);
          s.kind === 'convert' ? k.convert(s.source) : k.download(s.wish ? { ...s.source, filename: s.wish } : s.source);
        });
      }
    }
    refreshCounters();
  }

  // Ce qui se passe, dit simplement, et les chiffres utiles à côté
  const nice = {
    speed: (v) => (v && !/N\/A|Unknown/.test(v) ? v.replace(/([\d.]+)\s*([KMG])iB\/s/, (_, n, u) => `${(+n).toFixed(u === 'K' ? 0 : 1).replace('.', ',')} ${u}o/s`) : ''),
    eta: (sec) => (sec == null || !isFinite(sec) ? '' : sec < 60 ? `reste ${Math.max(1, Math.round(sec))} s` : `reste ${Math.floor(sec / 60)} min ${String(Math.round(sec % 60)).padStart(2, '0')}`),
    size: (b) => (b == null ? '' : b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} Ko` : b < 1e9 ? `${(b / 1e6).toFixed(1).replace('.', ',')} Mo` : `${(b / 1e9).toFixed(2).replace('.', ',')} Go`),
  };
  const etaSeconds = (v) => {
    if (!v || /N\/A|Unknown/.test(v)) return null;
    return v.split(':').reduce((t, x) => t * 60 + (+x || 0), 0);
  };
  // Estimation du temps restant quand l'outil n'en donne pas (mise au format, conversion)
  function guessEta(s) {
    const key = `${s.status}|${s.part || 0}|${s.item || 0}`;
    if (s.etaKey !== key || !(s.percent > 0)) {
      s.etaKey = key;
      s.etaStart = performance.now();
      s.etaFrom = s.percent || 0;
      return null;
    }
    const done = s.percent - s.etaFrom;
    const spent = (performance.now() - s.etaStart) / 1000;
    if (done < 3 || spent < 1.5) return null;
    return (spent / done) * (100 - s.percent);
  }
  function progressText(s, known) {
    const fmt = (s.format || '').toLowerCase();
    const pct = known ? `${Math.floor(s.percent)}\u00a0%` : '';
    const join = (...a) => a.filter(Boolean).join(' · ');
    const multi = s.item > 1 || s.source?.playlist ? `Vidéo ${s.item || 1} · ` : '';
    if (s.status === 'done') {
      // Conversion : la taille avant et après, pour voir le gain
      if (s.kind === 'convert' && s.inputSize && s.size) {
        const diff = Math.round((1 - s.size / s.inputSize) * 100);
        return { line: 'Prêt', num: `${nice.size(s.inputSize)} → ${nice.size(s.size)}${diff ? ` (${diff > 0 ? '−' : '+'}${Math.abs(diff)} %)` : ''}`, meta: '' };
      }
      const said = s.count > 1 ? `Prêt · ${s.count} fichiers` : 'Prêt';
      return { line: s.note ? `${KV.t(said)} · ${KV.t(s.note)}` : said, num: nice.size(s.size), meta: '' };
    }
    if (s.status === 'queued') return { line: 'Dans la file, en attente de son tour…', meta: 'En attente' };
    if (s.status === 'paused') return { line: 'En pause. Reprends quand tu veux, rien n’est perdu.', meta: 'En pause' };
    if (s.status === 'error') return { line: '', meta: 'Échec' };
    if (s.status === 'cancelled') return { line: '', meta: 'Annulé' };
    if (s.kind === 'convert') {
      return { line: known ? `Conversion en .${fmt}` : 'Lecture du fichier…', meta: pct, num: nice.eta(guessEta(s)) };
    }
    if (s.status === 'preparing') return { line: 'Konvert lit le lien et choisit la meilleure qualité…', meta: '' };
    if (s.status === 'running') {
      const what = s.part > 1 ? 'Le son' : DIRECT_FORMATS.includes(fmt) ? 'La vidéo' : 'Le fichier';
      return { line: multi + (known ? what : 'Connexion au site…'), meta: pct, num: join(nice.speed(s.speed), nice.eta(etaSeconds(s.eta))) };
    }
    const line = DIRECT_FORMATS.includes(fmt) ? 'Assemblage de l’image et du son…' : `Mise au format .${fmt}`;
    return { line: multi + line, meta: pct, num: nice.eta(guessEta(s)) || (known ? '' : 'Presque fini') };
  }
  const DIRECT_FORMATS = ['mp4', 'mkv'];

  function removeJob(id) {
    const el = jobEls.get(id);
    jobEls.delete(id);
    jobState.delete(id);
    if (el) {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 200);
    }
    refreshCounters();
  }

  const baseName = (p) => p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');

  // Clic sur la miniature : aperçu. Glisser la carte : le fichier part vers le Bureau, un mail…
  $('#jobs').addEventListener('click', (e) => {
    const t = e.target.closest('.thumb.clickable');
    if (!t) return;
    const id = [...jobEls].find(([, li]) => li.contains(t))?.[0];
    const s = jobState.get(id);
    if (s?.file) openPreview({ file: s.file, title: s.title, thumbnail: s.thumbnail, sourceUrl: s.source?.url });
  });
  $('#jobs').addEventListener('dragstart', (e) => {
    const li = e.target.closest('.job');
    const id = [...jobEls].find(([, el]) => el === li)?.[0];
    const s = jobState.get(id);
    e.preventDefault();
    if (s?.status === 'done' && s.file) k.startDrag(s.file);
  });

  // Un seul fichier à la fin, donc un seul nom à choisir. Pendant le téléchargement, le nom attend la fin.
  const canName = (s) => s.kind === 'download' && !s.source?.playlist && !s.source?.chapters;
  async function giveName(id, name) {
    const s = jobState.get(id);
    if (!s?.file || !name || name === baseName(s.file)) return;
    const r = await k.rename(s.file, name);
    if (r.error) return toast(r.error, 'err');
    await refreshLibrary();
    s.file = r.path;
    toast('Fichier renommé', 'ok');
  }
  function startRename(id) {
    const s = jobState.get(id);
    const el = jobEls.get(id);
    const titleEl = $('.job-title', el);
    const input = document.createElement('input');
    input.className = 'job-title-input';
    input.value = s.status === 'done' ? baseName(s.file) : s.wish || (s.title === s.source?.url ? '' : s.title || '');
    input.placeholder = 'Nom du fichier';
    input.spellcheck = false;
    titleEl.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const now = jobState.get(id); // il a pu se terminer pendant qu'on écrivait
      const name = input.value.trim();
      if (save && name && now) {
        if (now.status === 'done') await giveName(id, name); else if (name !== now.title) now.wish = name;
      }
      titleEl.replaceChildren();
      renderJob(id);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  }

  async function keep(item) {
    if (library.some((it) => it.file === item.file)) {
      showView('profile');
      return;
    }
    k.statBump('keeps');
    library = await k.libraryAdd({ file: item.file, title: item.title, thumbnail: /^https:/.test(item.thumbnail || '') ? item.thumbnail : null, sourceUrl: item.source?.url || item.sourceUrl });
    toast('Gardé dans la bibliothèque', 'ok');
    afterLibraryChange();
  }

  k.onJob((data) => {
    const prev = jobState.get(data.id);
    jobState.set(data.id, { ...(prev || {}), ...data });
    renderJob(data.id);
    if (data.status === 'done' && prev?.status !== 'done' && prev?.wish) giveName(data.id, prev.wish).then(() => renderJob(data.id));
    if (data.status === 'done' && prev?.status !== 'done') toast(prev?.kind === 'convert' ? 'Conversion terminée' : 'Téléchargement terminé', 'ok');
  });

  $('#clear-done').addEventListener('click', () => {
    for (const [id, s] of jobState) if (FINISHED.includes(s.status)) removeJob(id);
  });

  function refreshCounters() {
    const all = [...jobState.values()];
    const running = all.filter((s) => ACTIVE.includes(s.status)).length;
    for (const kind of ['download', 'convert']) {
      const n = all.filter((s) => s.kind === kind && ACTIVE.includes(s.status)).length;
      $(`#live-${kind}`).hidden = !n;
      $(`#live-${kind}`).textContent = n;
    }
    $('#empty').hidden = all.length > 0;
    autoFold();
    $('#jobs').hidden = all.length === 0;
    $('#clear-done').disabled = !all.some((s) => FINISHED.includes(s.status));
    $('#count').hidden = running === 0;
    $('#count').textContent = running;
  }

  /* ---------- Aperçu ---------- */

  let previewItem = null;
  async function openPreview(item) {
    const media = await k.mediaUrl(item.file);
    if (!media) {
      toast('Fichier introuvable : il a peut-être été déplacé ou supprimé.', 'err');
      return;
    }
    previewItem = item;
    const box = $('#preview-media');
    box.replaceChildren();
    if (media.kind === 'image') {
      const img = new Image();
      img.src = media.url; // un GIF s'anime tout seul
      box.append(img);
    } else if (media.kind === 'video') {
      const v = document.createElement('video');
      v.src = media.url;
      v.controls = true;
      v.autoplay = true;
      v.playsInline = true;
      box.append(v);
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'audio';
      const cover = item.thumbnail || (await k.thumb(item.file));
      if (cover) {
        const img = new Image();
        img.src = cover;
        wrap.append(img);
      } else wrap.insertAdjacentHTML('beforeend', `<span class="cover">${icon('music', 'ic lg')}</span>`);
      const a = document.createElement('audio');
      a.src = media.url;
      a.controls = true;
      a.autoplay = true;
      wrap.append(a);
      box.append(wrap);
    }
    $('#preview-name').value = baseName(item.file);
    $('#preview-ext').textContent = '.' + item.file.split('.').pop().toLowerCase();
    updatePreviewKeep();
    $('#preview-frame').hidden = media.kind !== 'video';
    const p = $('#preview');
    p.classList.remove('leaving');
    p.hidden = false;
  }
  // Extraire une image : on s'arrête, on avance image par image, et le moteur la reprend en pleine qualité
  const frameStep = (n) => { const v = $('#preview-media video'); if (!v) return; v.pause(); v.currentTime = Math.max(0, Math.min((v.duration || 0) - 0.02, v.currentTime + n / 30)); };
  $('#frame-back').addEventListener('click', () => frameStep(-1));
  $('#frame-next').addEventListener('click', () => frameStep(1));
  $('#frame-take').addEventListener('click', async (e) => {
    const v = $('#preview-media video');
    const b = e.currentTarget;
    if (!v || !previewItem) return;
    v.pause();
    b.disabled = true;
    const r = await k.mediaFrame(previewItem.file, v.currentTime);
    b.disabled = false;
    if (!r?.file) return toast(r?.error || 'Cette image n’a pas pu être extraite', 'err');
    toast('Image enregistrée avec tes téléchargements', 'ok');
    if (!$('#preview').hidden) openPreview({ file: r.file });
  });
  function updatePreviewKeep() {
    const kept = previewItem && library.some((it) => it.file === previewItem.file);
    $('#preview-keep').classList.toggle('on', !!kept);
    $('#preview-keep').title = kept ? 'Dans la bibliothèque' : 'Garder dans la bibliothèque';
  }
  function closePreview() {
    const p = $('#preview');
    if (p.hidden) return;
    p.querySelectorAll('video, audio').forEach((m) => m.pause());
    p.classList.add('leaving');
    setTimeout(() => {
      p.hidden = true;
      $('#preview-media').replaceChildren();
    }, 150);
    previewItem = null;
  }
  async function renamePreview() {
    if (!previewItem) return;
    const name = $('#preview-name').value.trim();
    if (!name || name === baseName(previewItem.file)) return;
    const old = previewItem.file;
    const r = await k.rename(old, name);
    if (r.error) {
      toast(r.error, 'err');
      $('#preview-name').value = baseName(old);
      return;
    }
    previewItem.file = r.path;
    for (const [id, s] of jobState) if (s.file === old) { s.file = r.path; renderJob(id); }
    await refreshLibrary();
    toast('Fichier renommé', 'ok');
  }
  $('#preview-close').addEventListener('click', closePreview);
  $('#preview').addEventListener('click', (e) => e.target.id === 'preview' && closePreview());
  $('#preview-open').addEventListener('click', () => previewItem && run(k.openPath(previewItem.file)));
  $('#preview-folder').addEventListener('click', () => previewItem && run(k.showItem(previewItem.file)));
  $('#preview-keep').addEventListener('click', async () => {
    if (!previewItem) return;
    if (library.some((it) => it.file === previewItem.file)) {
      const it = library.find((x) => x.file === previewItem.file);
      library = await k.libraryRemove(it.id);
      toast('Retiré de la bibliothèque');
    } else {
      await keep(previewItem);
      return updatePreviewKeep();
    }
    afterLibraryChange();
  });
  $('#preview-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') e.target.blur();
    if (e.key === 'Escape') {
      e.target.value = previewItem ? baseName(previewItem.file) : '';
      e.target.blur();
    }
  });
  $('#preview-name').addEventListener('blur', renamePreview);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#preview').hidden && document.activeElement?.id !== 'preview-name') closePreview();
  });

  /* ---------- Profil et bibliothèque ---------- */

  let library = [];
  async function refreshLibrary() {
    library = await k.libraryList();
    afterLibraryChange();
  }
  function afterLibraryChange() {
    for (const id of jobState.keys()) renderJob(id);
    updatePreviewKeep();
    if (currentView === 'profile') renderLibrary();
  }
  let libFilter = 'all';
  $('#lib-q').addEventListener('input', () => renderLibrary());

  // Statistiques perso, sous la bio du profil
  function renderStats(st) {
    const box = $('#my-stats');
    if (!st || !(st.downloads || st.conversions)) { box.hidden = true; return; }
    const top = Object.entries(st.formats || {}).sort((a, b) => b[1] - a[1])[0];
    box.hidden = false;
    box.innerHTML = '<span><b class="num"></b> téléchargements</span><span><b class="num"></b> conversions</span><span><b class="num"></b> au total</span><span class="st-top"></span>';
    const b = $$('b', box);
    b[0].textContent = st.downloads || 0;
    b[1].textContent = st.conversions || 0;
    b[2].textContent = nice.size(st.bytes || 0) || '0 Ko';
    $('.st-top', box).textContent = top ? `Format préféré : .${top[0]}` : '';
    fameOnStats(st);
  }
  k.stats().then(renderStats);
  k.onStats(renderStats);
  /* Les dossiers : un nom posé sur chaque fichier de la bibliothèque. Les fichiers ne bougent pas du disque. */
  let libFolder = null;
  const folders = () => [...new Set(library.map((it) => it.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b, window.KV_LOCALE));
  function drawFolders() {
    const names = folders();
    if (libFolder !== null && !names.includes(libFolder)) libFolder = null;
    const box = $('#lib-folders');
    box.hidden = !library.length;
    const chip = (name, n, on) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'folder-chip';
      b.setAttribute('aria-pressed', String(on));
      b.innerHTML = `${name === null ? '' : icon('folder', 'ic sm')}<span></span><span class="num">${n}</span>`;
      const s = $('span', b);
      if (name === null) s.textContent = 'Tous les dossiers'; else { s.textContent = name; s.translate = false; }
      b.onclick = () => { libFolder = name; renderLibrary(); };
      return b;
    };
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'folder-chip add';
    add.innerHTML = `${icon('plus', 'ic sm')}<span>Nouveau dossier</span>`;
    add.onclick = () => editFolder();
    const all = [...(names.length ? [chip(null, library.length, libFolder === null)] : []), ...names.map((n) => chip(n, library.filter((it) => it.folder === n).length, n === libFolder)), add];
    if (libFolder !== null) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'folder-chip add';
      edit.innerHTML = `${icon('pencil', 'ic sm')}<span>Modifier ce dossier</span>`;
      edit.onclick = () => editFolder(libFolder);
      all.push(edit);
    }
    box.replaceChildren(...all);
  }
  let folderWas = '';
  function editFolder(name = '', first = null) {
    folderWas = name;
    $('#folder-title').textContent = name ? 'Modifier le dossier' : 'Nouveau dossier';
    $('#folder-name').value = name;
    $('#folder-drop').hidden = !name;
    $('#folder-list').replaceChildren(...library.map((it) => {
      const li = document.createElement('li');
      li.innerHTML = `<label><input type="checkbox" /><span class="f-name" translate="no"></span><span class="f-in"></span></label>`;
      const box = $('input', li);
      box.value = it.id;
      box.checked = name ? it.folder === name : it.id === first;
      $('.f-name', li).textContent = `${baseName(it.file)}.${it.format}`;
      if (it.folder && it.folder !== name) { $('.f-in', li).textContent = it.folder; $('.f-in', li).translate = false; }
      return li;
    }));
    $('#folder-modal').hidden = false;
    $('#folder-modal').classList.remove('leaving');
    $('#folder-name').focus();
  }
  $('#folder-close').addEventListener('click', () => closeModal('#folder-modal'));
  $('#folder-drop').addEventListener('click', async () => {
    library = await k.libraryFolder('', [], folderWas);
    closeModal('#folder-modal');
    toast('Dossier supprimé, tes fichiers sont toujours là');
    afterLibraryChange();
  });
  $('#folder-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#folder-name').value.trim().replace(/\s+/g, ' ');
    const ids = $$('#folder-list input:checked').map((i) => i.value);
    if (!name) { $('#folder-name').focus(); return toast('Donne un nom au dossier', 'err'); }
    if (!ids.length) return toast('Choisis au moins un fichier', 'err');
    library = await k.libraryFolder(name, ids, folderWas);
    libFolder = name;
    closeModal('#folder-modal');
    afterLibraryChange();
  });
  // Ranger un seul fichier : un petit menu sous le bouton
  function putAway(it, at) {
    const names = folders();
    if (!names.length) return editFolder('', it.id);
    const put = (name) => async () => { library = await k.libraryFolder(name, [it.id], ''); afterLibraryChange(); };
    openMenu(at, [
      ...names.map((n) => [n, n === it.folder ? 'check' : 'folder', put(n), true]),
      ...(it.folder ? [['Sortir du dossier', 'x', put('')]] : []),
      ['Nouveau dossier', 'plus', () => editFolder('', it.id)],
    ]);
  }
  // Petit menu près d'un bouton. items : [texte, icône, action, texte de l'utilisateur]
  function openMenu(at, items) {
    $('.folder-menu')?.remove();
    const m = document.createElement('div');
    m.className = 'folder-menu';
    m.setAttribute('role', 'menu');
    const item = (label, ic, go, own) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.innerHTML = `${icon(ic, 'ic sm')}<span></span>`;
      $('span', b).textContent = label;
      if (own) $('span', b).translate = false;
      b.onclick = async () => { close(); await go(); };
      m.append(b);
    };
    for (const x of items) item(...x);
    const out = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !m.contains(e.target)) close(); };
    const close = () => { m.remove(); for (const t of ['pointerdown', 'keydown', 'wheel']) document.removeEventListener(t, out, true); };
    document.body.append(m);
    const r = at.getBoundingClientRect();
    m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8))}px`;
    m.style.top = `${r.bottom + 6 + m.offsetHeight > innerHeight ? r.top - m.offsetHeight - 6 : r.bottom + 6}px`;
    for (const t of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(t, out, true);
    $('button', m).focus();
  }

  function renderLibrary() {
    const list = $('#library');
    const counts = { video: 0, audio: 0, image: 0 };
    library.forEach((it) => counts[kindOf(it.format) || it.kind] !== undefined && counts[kindOf(it.format) || it.kind]++);
    $('#st-all').textContent = library.length;
    $('#st-video').textContent = counts.video;
    $('#st-audio').textContent = counts.audio;
    $('#st-image').textContent = counts.image;
    drawFolders();
    const q = ($('#lib-q').value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const shown = library
      .filter((it) => libFilter === 'all' || (libFilter === 'fav' ? it.fav : (kindOf(it.format) || it.kind) === libFilter))
      .filter((it) => libFolder === null || it.folder === libFolder)
      .filter((it) => !q || `${baseName(it.file)} ${it.title || ''} ${it.format}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q))
      .sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0));
    $('#lib-empty').hidden = shown.length > 0;
    $('#lib-empty-title').textContent = q ? `Rien ne correspond à « ${$('#lib-q').value.trim()} »` : { all: 'Rien d’enregistré pour l’instant', video: 'Aucune vidéo enregistrée', audio: 'Aucun son enregistré', image: 'Aucune image enregistrée', fav: 'Aucun favori : touche l’étoile d’un fichier' }[libFilter];
    list.hidden = shown.length === 0;
    const existing = new Map($$('.lib-item', list).map((li) => [li.dataset.id, li]));
    shown.forEach((it, idx) => {
      let li = existing.get(it.id);
      if (li && li.dataset.file === it.file && li.dataset.fav === String(!!it.fav) && li.dataset.folder === (it.folder || '')) {
        existing.delete(it.id);
        if (list.children[idx] !== li) list.insertBefore(li, list.children[idx] || null);
        return;
      }
      li?.remove();
      existing.delete(it.id);
      li = document.createElement('li');
      li.className = `lib-item${it.exists ? '' : ' missing'}`;
      li.dataset.id = it.id;
      li.dataset.file = it.file;
      li.dataset.kind = kindOf(it.format) || it.kind || '';
      li.dataset.fav = String(!!it.fav);
      li.dataset.folder = it.folder || '';
      li.innerHTML = `<button class="lib-thumb" type="button">${formatArt(it.format, 'ic lg')}</button>
        <span class="lib-ext mono"></span>
        <div class="lib-tools">
          <button class="lib-fav${it.fav ? ' on' : ''}" type="button" title="${it.fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}">${icon('star', 'ic sm')}</button>
          ${it.sourceUrl ? `<button class="lib-again" type="button" title="Re-télécharger ce lien">${icon('retry', 'ic sm')}</button>` : ''}
          <button class="lib-put" type="button" title="${it.folder ? 'Changer de dossier' : 'Ranger dans un dossier'}">${icon('folder', 'ic sm')}</button>
          <button class="lib-remove" type="button" title="Retirer du profil">${icon('trash', 'ic sm')}</button>
        </div>
        <div class="lib-info"><span class="lib-title" translate="no"></span></div>`;
      $('.lib-title', li).textContent = baseName(it.file);
      $('.lib-title', li).title = it.exists ? it.file : 'Fichier introuvable';
      $('.lib-ext', li).textContent = `.${it.format}`;
      const setImg = (url) => {
        if (!url) return;
        const img = new Image();
        img.onload = () => img.classList.add('loaded');
        img.src = url;
        $('.lib-thumb', li).append(img);
      };
      if (it.exists) (it.kind === 'image' ? Promise.resolve(it.url) : k.thumb(it.file)).then((u) => setImg(u || it.thumbnail));
      $('.lib-thumb', li).addEventListener('click', () => it.exists ? openPreview(it) : toast('Fichier introuvable : il a peut-être été déplacé ou supprimé.', 'err'));
      $('.lib-fav', li).addEventListener('click', async () => {
        if (!it.fav) k.statBump('favs');
        library = await k.libraryFav(it.id);
        afterLibraryChange();
      });
      $('.lib-again', li)?.addEventListener('click', () => {
        urlInput.value = it.sourceUrl;
        showView('download');
        updateDownloadOptions();
        urlInput.focus();
        toast('Lien remis dans la barre : choisis le format puis Entrée');
      });
      $('.lib-put', li).addEventListener('click', (e) => putAway(it, e.currentTarget));
      $('.lib-remove', li).addEventListener('click', async () => {
        library = await k.libraryRemove(it.id);
        afterLibraryChange();
      });
      list.insertBefore(li, list.children[idx] || null);
    });
    for (const li of existing.values()) {
      li.classList.add('leaving');
      setTimeout(() => li.remove(), 200);
    }
    moveTabIndicator();
  }

  // Onglets Tout / Vidéos / Sons / Images
  function moveTabIndicator() {
    const tab = $(`#lib-tabs .tab[aria-selected="true"]`);
    const ind = $('#lib-tabs .tab-indicator');
    if (!tab || !tab.offsetWidth) return;
    ind.style.width = `${tab.offsetWidth}px`;
    ind.style.transform = `translateX(${tab.offsetLeft}px)`;
  }
  $$('#lib-tabs .tab').forEach((tab) => tab.addEventListener('click', () => {
    libFilter = tab.dataset.f;
    $$('#lib-tabs .tab').forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
    $$('.lib-item', $('#library')).forEach((li) => li.remove());
    renderLibrary();
  }));

  // Profil : affichage + fenêtre « Modifier le profil »
  let profile = { name: '', handle: '', bio: '', avatar: null };
  function paintAvatar(el, name, url) {
    el.innerHTML = '';
    if (url) {
      const img = new Image();
      img.src = url;
      img.alt = '';
      el.append(img);
    } else if (name) el.textContent = name.trim()[0].toUpperCase();
    else el.innerHTML = icon('user', 'ic lg');
  }
  function renderProfile() {
    const name = profile.name || KV.t('Mon profil');
    $('#p-name').textContent = name;
    $('#p-handle').textContent = profile.handle ? `@${profile.handle}` : '@' + (profile.name ? profile.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '') || 'moi' : 'moi');
    $('#p-bio').textContent = profile.bio || 'Ajoute une bio avec « Modifier le profil »';
    $('#p-bio').classList.toggle('placeholder', !profile.bio);
    paintAvatar($('#avatar'), profile.name, profile.avatar);
    paintAvatar($('#me-avatar'), profile.name, profile.avatar);
    $('#me-name').textContent = name;
    $('#me-name').title = name;
    $('#me-handle').textContent = profile.handle ? `@${profile.handle}` : '';
    for (const el of [$('#p-role'), $('#me-role')]) {
      el.hidden = !profile.role;
      el.textContent = profile.role === 'owner' ? 'Owner' : 'Admin';
      el.classList.toggle('admin', profile.role === 'admin');
    }
    $('#admin-link').hidden = !profile.role;
    if (!profile.role && currentView === 'admin') showView('profile');
  }
  let draftPhoto; // undefined : inchangée, null : retirée, {path,url} : nouvelle
  function openEdit() {
    draftPhoto = undefined;
    $('#e-name').value = profile.name;
    $('#e-handle').value = profile.handle;
    $('#e-bio').value = profile.bio;
    $('#e-bio-count').textContent = `${profile.bio.length}/80`;
    paintAvatar($('#edit-avatar'), profile.name, profile.avatar);
    $('#photo-remove').hidden = !profile.avatar;
    $('#edit-modal').hidden = false;
    $('#edit-modal').classList.remove('leaving');
    setTimeout(() => $('#e-name').focus(), 50);
  }
  function closeEdit() {
    const m = $('#edit-modal');
    if (m.hidden) return;
    m.classList.add('leaving');
    setTimeout(() => { m.hidden = true; m.classList.remove('leaving'); }, 150);
  }
  $('#edit-profile').addEventListener('click', openEdit);
  $('#p-saved').addEventListener('click', () => {
    showView('settings');
    $('.set-backup').scrollIntoView({ block: 'start' });
  });
  $('#edit-close').addEventListener('click', closeEdit);
  $('#edit-cancel').addEventListener('click', closeEdit);
  $('#edit-modal').addEventListener('mousedown', (e) => e.target === e.currentTarget && closeEdit());
  $('#e-bio').addEventListener('input', (e) => ($('#e-bio-count').textContent = `${e.target.value.length}/80`));
  $('#e-handle').addEventListener('input', (e) => {
    const clean = e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '');
    if (clean !== e.target.value) e.target.value = clean;
  });
  $('#e-name').addEventListener('input', () => {
    if (draftPhoto === null || (draftPhoto === undefined && !profile.avatar)) paintAvatar($('#edit-avatar'), $('#e-name').value, null);
  });
  $('#photo-pick').addEventListener('click', async () => {
    const r = await k.pickPhoto();
    if (!r) return;
    if (r.error) return toast(r.error, 'err');
    draftPhoto = r;
    paintAvatar($('#edit-avatar'), '', r.url);
    $('#photo-remove').hidden = false;
  });
  $('#photo-remove').addEventListener('click', () => {
    draftPhoto = null;
    paintAvatar($('#edit-avatar'), $('#e-name').value, null);
    $('#photo-remove').hidden = true;
  });
  $('#edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = { name: $('#e-name').value, handle: $('#e-handle').value, bio: $('#e-bio').value };
    if (draftPhoto === null) patch.avatar = null;
    else if (draftPhoto) patch.avatar = draftPhoto.path;
    const r = await k.profileSave(patch);
    if (r.error) return toast(r.error, 'err');
    const { saved, ...next } = r;
    profile = next;
    renderProfile();
    refreshBackup();
    closeEdit();
    if (saved) toast('Profil enregistré et sauvegardé', 'ok');
    else toast('Profil enregistré, mais la copie de secours a échoué', 'err');
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeEdit());
  window.addEventListener('resize', moveTabIndicator);

  /* ---------- Lien copié détecté au retour dans l'app ---------- */

  let lastClip = '';
  async function checkClipboard() {
    const text = ((await k.readClipboard()) || '').trim();
    const url = parseUrls(text)[0];
    if (!url || text === lastClip || urlInput.value.includes(url)) return;
    lastClip = text;
    $('#clip-url').textContent = url.replace(/^https?:\/\/(www\.)?/, '');
    $('#clip-suggest').hidden = false;
  }
  $('#clip-use').addEventListener('click', async () => {
    urlInput.value = ((await k.readClipboard()) || '').trim();
    $('#clip-suggest').hidden = true;
    showView('download');
    updateDownloadOptions();
    urlInput.focus();
  });
  $('#clip-dismiss').addEventListener('click', () => ($('#clip-suggest').hidden = true));
  urlInput.addEventListener('input', () => ($('#clip-suggest').hidden = true));
  window.addEventListener('focus', checkClipboard);

  /* ---------- Préparation (outil de téléchargement, invisible pour l'utilisateur) ---------- */

  k.onSetup((s) => {
    $('#setup-banner').hidden = s.state !== 'downloading';
    if (s.state === 'downloading') {
      $('#setup-bar').style.transform = `scaleX(${(s.percent || 0) / 100})`;
      $('#setup-pct').textContent = `${Math.round(s.percent || 0)}\u00a0%`;
    }
    if (s.state === 'ready') checkReady();
  });

  async function checkReady() {
    const r = await k.ytdlpStatus();
    if (!r.ok) toast('Konvert n’arrive pas à se préparer. Vérifie ta connexion internet.', 'err');
  }

  $('#update-ytdlp').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    $('span', btn).textContent = 'Réparation…';
    const r = await k.ytdlpUpdate();
    btn.disabled = false;
    $('span', btn).textContent = 'Réparer';
    if (r.ok) toast('Téléchargements réparés', 'ok');
    else toast('Réparation impossible. Vérifie ta connexion internet.', 'err');
  });

  /* ---------- Réglages ---------- */

  let settingsCache = {};
  async function loadSettings() {
    const s = await k.getSettings();
    settingsCache = s;
    $('#out-dir').textContent = s.outputDir;
    $('#set-next').checked = s.convertNextToSource;
    $('#set-cookies').value = s.cookiesBrowser || '';
    $('#set-notify').checked = s.notify !== false;
    $('#set-tray').checked = s.tray !== false;
    $('#set-parallel').value = String(s.parallel || 2);
    $('#set-rate').value = s.rateLimit || '';
    if (s.lang && s.lang !== KV.lang) KV.setLang(s.lang);
    $('#set-lang').value = KV.lang;
    $('#set-name').value = s.nameTemplate || 'title-id';
    $('#set-tips').checked = tipsOn = s.tips !== false;
    $('#set-seen').checked = s.chatSeen !== false;
    paintLook(s.accent === 'white' ? 'lime' : s.accent || 'lime');
    checkNews(s);
    for (const key of Object.keys(formatOptions)) delete formatOptions[key];
    for (const [key, v] of Object.entries(s.formatOptions || {})) {
      const [ctx, fmt] = key.split(':');
      if (FORMATS[fmt]) formatOptions[key] = clean(fmt, ctx, v);
    }
    renderFormat('dl', dlFormat);
    renderFormat('cv', cvFormat);
    updateDownloadOptions();
  }

  $('#change-out').addEventListener('click', async () => {
    const dir = await k.chooseFolder();
    if (!dir) return;
    await k.setSettings({ outputDir: dir });
    await loadSettings();
    toast('Dossier mis à jour', 'ok');
  });
  $('#open-out').addEventListener('click', () => run(k.openOutput()));
  $('#open-out-2').addEventListener('click', () => run(k.openOutput()));
  // Nouveautés envoyées par le bot Discord : un interrupteur pour les comptes Discord,
  // un bouton pour relier Discord avec les autres comptes
  const DISCORD_SUB = 'Le bot Konvert t’écrit quand une nouvelle version sort. Sur notre serveur, ton niveau te donne un rôle et /konverto montre ton Konverto';
  let discordWait = false;
  let discordOn = false;
  function paintDiscordLink(d) {
    discordOn = d?.linked === true;
    const b = $('#set-discord-link');
    b.hidden = false;
    b.textContent = discordWait ? 'Annuler' : discordOn ? 'Déconnecter' : 'Connecter Discord';
    $('#discord-sub').textContent = discordWait ? 'Termine la connexion dans ton navigateur' : discordOn ? (d.name ? `Relié à @${d.name}` : 'Discord est relié') : DISCORD_SUB;
    $('#set-discord').hidden = true;
    $('#set-discord-add').hidden = !(discordOn && d.open === false);
  }
  async function loadDiscordNews() {
    if (discordWait) return;
    const on = await k.discordNews();
    if (typeof on === 'boolean') {
      $('#row-discord').hidden = false;
      $('#set-discord-link').hidden = true;
      $('#discord-sub').textContent = DISCORD_SUB;
      $('#set-discord').hidden = false;
      $('#set-discord').checked = on;
      $('#set-discord-add').hidden = !on;
      return;
    }
    const d = await k.discordLink();
    $('#row-discord').hidden = !d;
    if (d && !discordWait) paintDiscordLink(d);
  }
  $('#set-discord-link').addEventListener('click', async () => {
    if (discordWait) return k.accountCancel();
    if (discordOn) {
      const r = await k.discordLink('off');
      if (r?.error) return toast(r.error, 'err');
      newFace();
      return paintDiscordLink(r);
    }
    discordWait = true;
    paintDiscordLink();
    const r = await k.discordLink('on');
    discordWait = false;
    paintDiscordLink(r);
    if (r?.error) { if (r.error !== KV.t('Connexion annulée') && r.error !== 'Connexion annulée') toast(r.error, 'err'); return; }
    newFace();
    toast(r.open === false ? 'Discord est relié. Ajoute le bot pour qu’il puisse t’écrire.' : 'Discord est relié : regarde tes messages privés', 'ok');
  });
  $('#set-discord').addEventListener('change', async (e) => {
    const r = await k.discordNews(e.target.checked);
    if (r?.error) { e.target.checked = !e.target.checked; return toast(r.error, 'err'); }
    $('#set-discord-add').hidden = !e.target.checked;
  });
  $('#set-discord-add').addEventListener('click', () => k.openLink('https://discord.com/oauth2/authorize?client_id=1583085613790531647&scope=applications.commands&integration_type=1'));
  $('#set-notify').addEventListener('change', (e) => k.setSettings({ notify: e.target.checked }));
  $('#set-tray').addEventListener('change', (e) => k.setSettings({ tray: e.target.checked }));
  if (!IS_MAC) {
    $('#set-tray-title').textContent = 'Icône dans la zone de notification';
    $('#set-tray-hint').textContent = 'Fermer la fenêtre garde Konvert ouvert en bas à droite : les téléchargements continuent, et on colle un lien depuis l’icône';
  }
  function paintLook(accent) {
    setAccent(accent);
    if (k.platform === 'android') k.appIcon(document.documentElement.dataset.accent); // l'icône du téléphone aussi
    $$('#set-accent .swatch').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.accent === accent)));
  }
  $$('#set-accent .swatch').forEach((b) => b.addEventListener('click', () => {
    settingsCache.accent = b.dataset.accent;
    paintLook(b.dataset.accent);
    k.setSettings({ accent: b.dataset.accent });
  }));
  $('#set-parallel').addEventListener('change', (e) => k.setSettings({ parallel: e.target.value }));
  // Langue : affichée tout de suite, gardée dans les réglages
  $('#set-lang').value = KV.lang;
  $('#set-lang').addEventListener('change', (e) => {
    KV.setLang(e.target.value);
    k.setSettings({ lang: e.target.value });
  });
  $('#set-rate').addEventListener('change', (e) => k.setSettings({ rateLimit: e.target.value }));
  $('#set-name').addEventListener('change', (e) => k.setSettings({ nameTemplate: e.target.value }));
  $('#set-seen').addEventListener('change', async (e) => { settingsCache = await k.setSettings({ chatSeen: e.target.checked }) || settingsCache; });
  $('#set-tips').addEventListener('change', (e) => {
    tipsOn = e.target.checked;
    k.setSettings({ tips: tipsOn });
    if (!tipsOn) hideTip();
  });
  $('#set-next').addEventListener('change', (e) => k.setSettings({ convertNextToSource: e.target.checked }));
  $('#set-cookies').addEventListener('change', (e) => {
    k.setSettings({ cookiesBrowser: e.target.value });
    if (e.target.value) toast(`Cookies de ${e.target.selectedOptions[0].textContent} utilisés pour les prochains téléchargements`);
  });

  /* ---------- Sauvegarde ---------- */

  const WHY = { update: 'mise à jour', daily: 'auto', manual: 'manuelle', restore: 'avant retour', export: 'fichier', profile: 'profil' };
  const when = (t) => {
    const d = new Date(t);
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
    const day = days === 0 ? 'aujourd’hui' : days === 1 ? 'hier' : d.toLocaleDateString(KV_LOCALE, { day: 'numeric', month: 'long' });
    return `${day} à ${d.toLocaleTimeString(KV_LOCALE, { hour: '2-digit', minute: '2-digit' })}`;
  };
  const plural = (n, one, many) => `${nb(n)} ${n > 1 ? many : one}`;
  let backupState = null;

  async function refreshBackup() {
    const b = (backupState = await k.backupStatus());
    const last = b.list[0];
    $('#bk-last').textContent = last
      ? `Automatique chaque jour et à chaque nouvelle version. Dernière : ${when(last.createdAt)}`
      : 'Automatique chaque jour et à chaque nouvelle version';
    $('#p-saved').hidden = !last;
    if (last) $('#p-saved span').textContent = `Pseudo et profil sauvegardés ${when(last.createdAt)}`;
    const chosen = $('#bk-list').value;
    $('#bk-list').replaceChildren(...b.list.map((x) => new Option(`${KV.t(when(x.createdAt))} · ${KV.t(WHY[x.reason])}${x.handle ? ` · @${x.handle}` : ''}`, x.id)));
    if (b.list.some((x) => x.id === chosen)) $('#bk-list').value = chosen;
    $('#bk-restore-row').hidden = !b.list.length;
    $('#bk-media-dir').hidden = $('#bk-media-off').hidden = !b.mediaDir;
    $('#bk-media-dir').textContent = b.mediaDir;
    if (!b.mediaBusy) {
      $('#bk-media').disabled = false;
      $('#bk-media').textContent = b.mediaDir ? 'Copier maintenant' : 'Choisir un dossier…';
      $('#bk-media-hint').textContent = !b.mediaDir ? 'Copie aussi les fichiers sur un disque externe, une clé USB ou un dossier iCloud'
        : b.mediaAt ? `Copiés ${when(b.mediaAt)}. Les nouveaux s’ajoutent chaque jour` : 'Pas encore copiés';
    }
    return b;
  }

  // Une action risquée demande un second clic sur le même bouton
  function confirmClick(btn, label, action) {
    const normal = btn.textContent;
    let timer;
    const reset = () => { clearTimeout(timer); delete btn.dataset.armed; btn.textContent = normal; };
    btn.addEventListener('click', async () => {
      if (!btn.dataset.armed) {
        btn.dataset.armed = '1';
        btn.textContent = label;
        timer = setTimeout(reset, 4000);
        return;
      }
      reset();
      btn.disabled = true;
      await action();
      btn.disabled = false;
    });
  }

  async function afterRestore(r) {
    if (!r) return;
    if (r.error) return toast(r.error, 'err');
    await Promise.all([loadSettings(), refreshLibrary(), loadProfile(), refreshBackup()]);
    const parts = [`Sauvegarde restaurée : ${plural(r.items, 'fichier', 'fichiers')} dans la bibliothèque`];
    if (r.recovered) parts.push(`${plural(r.recovered, 'récupéré', 'récupérés')}`);
    if (r.missing) parts.push(`${plural(r.missing, 'introuvable', 'introuvables')} sur cet ordinateur`);
    toast(parts.map(KV.t).join(', '), 'ok');
  }

  $('#bk-now').addEventListener('click', async () => {
    const r = await k.backupNow();
    if (r.error) return toast(`Sauvegarde impossible : ${r.error}`, 'err');
    await refreshBackup();
    toast('Sauvegarde faite', 'ok');
  });
  confirmClick($('#bk-restore'), 'Confirmer ?', async () => afterRestore(await k.backupRestore($('#bk-list').value)));
  $('#bk-export').addEventListener('click', async () => {
    const r = await k.backupExport();
    if (r?.error) toast(`Export impossible : ${r.error}`, 'err');
    else if (r) toast('Fichier de sauvegarde enregistré', 'ok');
  });
  $('#bk-import').addEventListener('click', async () => afterRestore(await k.backupImport()));
  $('#bk-media-off').addEventListener('click', async () => {
    await k.backupMediaDir(true);
    await refreshBackup();
    toast('Copie arrêtée. Les fichiers déjà copiés restent dans le dossier');
  });
  $('#bk-media').addEventListener('click', async () => {
    if (!backupState?.mediaDir) {
      const r = await k.backupMediaDir();
      if (!r) return;
      if (r.error) return toast(r.error, 'err');
      await refreshBackup();
    }
    $('#bk-media').disabled = true;
    $('#bk-media').textContent = 'Copie…';
    const r = await k.backupMedia();
    await refreshBackup();
    if (r.error) return toast(r.error, 'err');
    const bad = r.failed + r.missing;
    toast(`${plural(r.copied, 'fichier copié', 'fichiers copiés')}, ${nb(r.kept)} déjà à jour${bad ? `, ${plural(bad, 'introuvable ou illisible', 'introuvables ou illisibles')}` : ''}`, r.failed ? 'err' : 'ok');
  });
  k.onBackup((p) => {
    if (p.done >= p.total) return void setTimeout(refreshBackup, 100);
    $('#bk-media').disabled = true;
    $('#bk-media').textContent = 'Copie…';
    $('#bk-media-hint').textContent = `${p.done + 1} sur ${p.total} : ${p.name}`;
  });

  /* ---------- Démarrage ---------- */

  // Coller un lien n'importe où l'envoie dans le champ de téléchargement
  document.addEventListener('paste', (e) => {
    if (document.activeElement?.tagName === 'INPUT') return;
    const text = e.clipboardData.getData('text');
    if (parseUrls(text).length) {
      showView('download');
      urlInput.value = text.trim();
      updateDownloadOptions();
    }
  });

  window.addEventListener('resize', moveIndicator);
  moveIndicator();
  loadSettings().then(() => scheduleTip(currentView));
  refreshLibrary();
  updateDownloadOptions();
  updateConvertOptions();
  refreshCounters();
  checkReady();
  k.cleanupResult().then((list) => {
    if (list?.length) toast(list.length === 1 ? 'Ancienne version de Konvert mise à la corbeille' : `${list.length} anciennes versions de Konvert mises à la corbeille`, 'ok');
  });
  async function loadProfile() {
    const p = await k.profileGet();
    profile = { ...p, name: p.name || '', handle: p.handle || '', bio: p.bio || '' };
    renderProfile();
  }
  loadProfile();

  // La version s'affiche dans les réglages ; le menu ne montre que les mises à jour à faire
  let version = { newer: false };
  let updating = false;
  let checkedAt = 0;
  async function checkVersion() {
    checkedAt = Date.now();
    const v = await k.appVersion();
    // Sans réponse, une mise à jour déjà trouvée reste affichée
    if (!v.latest && version.newer) return v;
    version = v;
    if (updating) return v;
    $('#update-pill').hidden = !v.newer;
    $('.me-gear[data-view="settings"]').classList.toggle('has-update', v.newer);
    $('#update-text').textContent = v.newer ? `Installer la ${v.latest}` : '';
    $('#app-version').textContent = `Konvert ${v.current}`;
    $('#app-version-hint').textContent = v.newer ? `La version ${v.latest} est disponible`
      : v.latest ? 'Tu as la dernière version' : 'Impossible de vérifier. Regarde ta connexion internet.';
    $('#check-update span').textContent = v.newer ? `Installer la ${v.latest}` : 'Rechercher une mise à jour';
    $('#check-update use').setAttribute('href', v.newer ? '#i-download' : '#i-retry');
    return v;
  }
  /* ---------- Astuces de Konverto ---------- */

  // Il sort du bas de l'écran une fois par page et par lancement, puis repart tout seul
  const TIPS = {
    download: [
      'Tu peux coller plusieurs liens d’un coup : ils se téléchargent les uns après les autres.',
      'Un lien copié ? Colle-le n’importe où dans la fenêtre, il arrive tout seul dans la barre.',
      'Pour de la musique, choisis .mp3 : ça se lit sur tous les appareils.',
      '« Passage » garde seulement un morceau de la vidéo, par exemple de 1:20 à 2:05.',
      'Instagram ou une vidéo privée ne passe pas ? Active les cookies du navigateur dans les réglages.',
      'Perdu ? La page Aide, dans le menu à gauche, montre tout en images.',
    ],
    convert: [
      'Glisse tes fichiers directement dans la fenêtre, pas besoin de les chercher.',
      'Une petite vidéo en .gif, c’est parfait pour un mème.',
      'Le fichier converti arrive à côté de l’original. Tu peux changer ça dans les réglages.',
    ],
    profile: [
      'Appuie sur le signet d’un fichier terminé pour le garder sur ton profil.',
      'Ton profil est sauvegardé dès que tu le modifies.',
    ],
    settings: [
      'Un site ne marche plus ? « Réparer » remet les téléchargements à jour.',
      'Tu changes d’ordinateur ? « Exporter » emporte ton profil et tes réglages.',
    ],
  };
  let tipsOn = true;
  let tipsClosed = false;
  let tipTimer = 0;
  let tipLeave = 0;
  const tipShown = new Set();
  const tipIndex = {};
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function hideTip() {
    clearTimeout(tipTimer);
    const dock = $('#tip');
    if (dock.hidden) return;
    dock.classList.add('leaving');
    setTimeout(() => { dock.hidden = true; dock.classList.remove('leaving'); }, reducedMotion.matches ? 0 : 200);
  }
  function showTip(view, next) {
    const list = TIPS[view];
    tipIndex[view] = next ? (tipIndex[view] + 1) % list.length : Math.floor(Math.random() * list.length);
    $('#tip-text').textContent = list[tipIndex[view]];
    $('#tip').dataset.view = view;
    $('#tip').dataset.mood = '';
    $('#tip-next').hidden = false;
    $('#tip').hidden = false;
    clearTimeout(tipLeave);
    tipLeave = setTimeout(() => { if (!$('#tip').matches(':hover')) hideTip(); }, 14000);
  }
  function scheduleTip(view) {
    clearTimeout(tipTimer);
    if (!$('#tip').hidden) hideTip();
    if (!tipsOn || tipsClosed || !TIPS[view] || tipShown.has(view)) return;
    tipTimer = setTimeout(() => {
      if (currentView !== view || $$('.job').length || authOpen() || touring()) return; // pas pendant un téléchargement ni la visite
      tipShown.add(view);
      showTip(view);
    }, 1400);
  }
  // Konverto réagit : content quand un gros téléchargement finit, inquiet en cas d'erreur
  const CHEERS = ['Et voilà, c’est prêt !', 'Bien joué, tout est arrivé.', 'Livraison terminée !', 'Hop, c’est dans ton dossier.'];
  const WORRIES = ['Oups, ça n’a pas marché. Le message sur la carte dit pourquoi.', 'Aïe, un souci. Tu peux réessayer avec le bouton de la carte.'];
  let doneCount = 0;
  function reactKonverto(mood, text) {
    if (!tipsOn || authOpen() || touring() || !['download', 'convert'].includes(currentView)) return;
    clearTimeout(tipTimer);
    const dock = $('#tip');
    dock.dataset.view = currentView;
    dock.dataset.mood = mood;
    $('#tip-text').textContent = text;
    $('#tip-next').hidden = true;
    dock.hidden = false;
    clearTimeout(tipLeave);
    tipLeave = setTimeout(() => { if (!dock.matches(':hover')) hideTip(); }, 6000);
  }
  k.onJob((d) => {
    if (d.status === 'done') {
      doneCount += 1;
      const big = (d.size || 0) > 150e6 || (d.count || 0) > 1;
      if (big || doneCount === 1 || doneCount % 5 === 0) reactKonverto('joy', d.count > 1 ? `${d.count} fichiers d’un coup, bravo !` : CHEERS[doneCount % CHEERS.length]);
    } else if (d.status === 'error') reactKonverto('worried', WORRIES[Math.floor(Math.random() * WORRIES.length)]);
  });

  $('#tip-next').addEventListener('click', () => showTip($('#tip').dataset.view, true));
  $('#tip-close').addEventListener('click', () => {
    tipsClosed = true;
    hideTip();
  });
  $('#tip').addEventListener('mouseleave', () => {
    clearTimeout(tipLeave);
    tipLeave = setTimeout(hideTip, 4000);
  });

  /* ---------- Nouveautés, une fois après chaque mise à jour ---------- */

  const NEWS = {
    '2.8.1': [
      ['home', 'Une vraie appli sur Windows', 'Konvert a sa propre barre en haut de la fenêtre, et le clic droit ouvre un menu Konvert : copier, coller, renommer, répondre…'],
      ['image', 'Une photo pour ton groupe', 'Celui qui a créé le groupe choisit sa photo. Et chaque message montre qui parle, avec sa photo et son nom.'],
      ['ghost', 'Des réactions à ton image', 'Tes réactions portent la couleur, le chapeau et la tenue de ton Konverto.'],
      ['mic', 'Des vocaux bien calés', 'La barre suit la voix jusqu’au bout, même sur les messages déjà envoyés.'],
      ['pencil', 'Renomme sans attendre', 'Touche le crayon dès que le téléchargement démarre : le fichier prend ce nom à la fin.'],
    ],
    '2.8.0': [
      ['download', 'Konvert dans YouTube, TikTok et Insta', 'Sur ordinateur, la nouvelle extension ajoute un bouton Konvert à côté de Partager, sur X, Reddit et d’autres sites aussi.'],
      ['scissors', 'Choisis le passage sur la page', 'Vidéo ou son, qualité, début et fin : tout se règle sans quitter la vidéo que tu regardes.'],
      ['spark', 'Une icône plus nette sur Mac', 'Le logo de Konvert dans la barre des menus est redessiné pour les écrans Retina.'],
    ],
    '2.7.0': [
      ['film', 'Enregistre ton écran', 'Sur ordinateur, dans Convertir : filme l’écran avec le son et ta voix, puis coupe ou convertis la vidéo aussitôt.'],
      ['ghost', 'Un nouvel accueil sur téléphone', 'Ton Konverto t’attend avec sa tenue, et l’icône de l’app prend la couleur choisie dans les réglages. Sur Android, elle change quand tu quittes Konvert.'],
      ['calendar', 'Prévois une soirée en groupe', 'Dans un groupe, touche + puis « Prévoir une soirée ». Chacun répond, le compte à rebours démarre et tout le monde reçoit un rappel.'],
      ['flame', 'Des habits de saison', 'Pendant quelques jours, un habit spécial se gagne dans le Hall of Fame. Le Nouvel An est déjà là, jusqu’au 6 janvier.'],
      ['trophy', 'Ton niveau sur Discord', 'Relie ton Discord dans les réglages : ton niveau te donne un rôle sur le serveur, et /konverto montre ton Konverto.'],
      ['users', 'Rejoins le Discord de Konvert', 'Demande de l’aide, propose tes idées et trouve des amis. Le bouton est dans l’aide et dans les réglages.'],
    ],
    '2.6.0': [
      ['grid', 'Un nouveau look sur ordinateur', 'Tes discussions s’affichent côte à côte, la maison du groupe est plus grande, et les formats se choisissent plus vite.'],
      ['image', 'L’album du groupe', 'Toutes les photos et vidéos envoyées dans le groupe, rangées par mois. Le bouton est en haut de la discussion.'],
      ['chat', 'Mentionne quelqu’un', 'Écris @ dans un groupe et choisis un nom : la personne reçoit une notification spéciale.'],
      ['retry', 'Des amis toujours à jour', 'Leur Konverto, leur niveau, leur photo et leur pseudo se mettent à jour partout. Ton profil te suit aussi sur tous tes appareils.'],
      ['download', 'Télécharge sur ton iPhone', 'Choisis « Ce téléphone » : le fichier arrive tout seul, reste dans ta bibliothèque et s’enregistre dans Photos ou Fichiers.'],
      ['users', 'Des discussions plus agréables', 'Les vraies photos de tes amis, un bouton pour ajouter des gens au groupe, et des vocaux qui se lisent tout de suite.'],
    ],
    '2.5.0': [
      ['home', 'La maison de votre groupe', 'Chaque groupe a sa maison, avec le Konverto de tout le monde. Plus vous parlez, plus vous gagnez de meubles : 24 à décorer ensemble, sur trois pièces.'],
      ['music', 'Écoutez de la musique ensemble', 'Dans une discussion, touche + puis « Écouter ensemble » : tout le monde entend le même son au même moment, et chacun ajoute les siens à la suite.'],
      ['game', 'Des mini-jeux entre amis', 'Morpion, puissance 4 et pierre-feuille-ciseaux, directement dans la discussion. Konverto fête la victoire.'],
      ['pin', 'Épingle et corrige tes messages', 'Garde l’essentiel en haut de la discussion, et corrige une faute après l’envoi.'],
      ['qr', 'Un ami en un scan', 'Montre ton QR code dans Amis : ton ami le vise avec son téléphone et la demande part.'],
      ['ghost', 'Konverto en autocollants', 'Ton Konverto, avec ses habits, sur fond transparent : à coller dans WhatsApp, Discord ou ailleurs.'],
      ['image', 'L’image exacte d’une vidéo', 'Ouvre une vidéo de ta bibliothèque, arrête-toi où tu veux, avance image par image, et garde-la en pleine qualité.'],
      ['convert', 'Vertical sans rien couper', 'Pour TikTok, Reels ou Shorts : toute l’image reste visible, avec des bords floutés autour.'],
    ],
    '2.4.0': [
      ['film', 'Regardez une vidéo ensemble', 'Dans une discussion, touche + puis « Regarder ensemble » : la vidéo démarre en même temps chez tout le monde, et une pause vaut pour tous.'],
      ['ghost', 'Konverto danse dans tes discussions', 'Douze émotes à envoyer, avec ton Konverto et ses habits. Tu en débloques en montant de niveau.'],
      ['chat', 'Réponses, « vu » et sondages', 'Réponds à un message précis, vois qui a lu et qui écrit, et lance un sondage dans un groupe. « Vu » se coupe dans les réglages.'],
      ['scissors', 'Sans sponsors, et par chapitres', 'Sur YouTube, Konvert enlève les passages sponsorisés et découpe un album ou un cours en un fichier par chapitre.'],
      ['convert', 'Sous-titres dans l’image et vidéos stables', 'Affiche les sous-titres directement dans la vidéo, prête pour TikTok ou Instagram, et stabilise une vidéo qui tremble.'],
      ['folder', 'Des dossiers dans ta bibliothèque', 'Range tes fichiers comme tu veux : Musique, Montage… Tes vrais fichiers ne bougent pas.'],
      ['users', 'Des groupes entre amis', 'Dans Amis, crée un groupe et écris à tout le monde en même temps, jusqu’à 20 personnes. Images, fichiers et vocaux compris.'],
      ['chat', 'Réagis avec Konverto', 'Passe sur un message, ou touche-le sur téléphone : Konverto y répond avec six têtes différentes.'],
      ['chat', 'Des messages vocaux', 'Touche le micro à côté de ton message, parle, envoie. Jusqu’à 3 minutes.'],
      ['trophy', 'Ta série de jours', 'Ouvre Konvert chaque jour : Konverto garde ta flamme, et gagne un habit de feu à 3, 7 et 30 jours.'],
      ['download', 'Fini les doublons', 'Si tu as déjà une vidéo, Konvert te le dit avant de la télécharger, et te l’ouvre en un clic.'],
    ],
    '2.3.1': [
      ['spark', 'Tout Konvert sur iPhone', 'Réglages, tous les formats, bibliothèque, profil, coffres, défis et garde-robe de Konverto : ouvre Profil dans Konvert sur ton iPhone.'],
      ['trophy', 'La même progression partout', 'Connecté à ton compte, tu retrouves tes niveaux, tes coffres et tes habits sur ton ordinateur et ton téléphone.'],
      ['convert', 'Convertis tes vidéos depuis l’iPhone', 'Choisis une vidéo : ton ordinateur la convertit et te la renvoie. Konvert doit être ouvert dessus.'],
      ['spark', 'Reçois les nouveautés sur Discord', 'Avec n’importe quel compte : dans les réglages, touche « Connecter Discord » et le bot Konvert t’écrit à chaque nouvelle version.'],
      ['chat', 'Des images et des fichiers dans tes discussions', 'Touche le trombone à côté de ton message, ou colle une image. Ton ami la voit dans la discussion, même s’il ouvre Konvert plus tard.'],
      ['spark', 'Des notifications sur iPhone', 'Ton iPhone te prévient quand un ami t’écrit ou quand ton fichier est prêt, même si Konvert est fermé. Active-les dans ton profil, sur l’iPhone.'],
      ['download', 'Un îlot pour suivre tes téléchargements', 'Sur iPhone, l’avancée s’affiche autour de la Dynamic Island tant que Konvert est à l’écran.'],
    ],
    '2.3.0': [
      ['chat', 'Écris à tes amis', 'Discute avec tes amis dans Konvert et ouvre leur profil pour voir leur photo, leur bio et leur Konverto.'],
      ['users', 'Trouve des gens que tu connais', 'Active les suggestions dans Amis pour voir les amis de tes amis. Tu peux bloquer quelqu’un à tout moment.'],
      ['download', 'Konvert sur iPhone', 'Dans les réglages de ton ordinateur, relie ton iPhone : envoie-lui un lien, il télécharge et te passe le fichier.'],
      ['spark', 'Les nouveautés sur Discord', 'Connecté avec Discord ? Le bot Konvert peut t’écrire à chaque nouvelle version. Tu peux le couper dans les réglages.'],
    ],
    '2.2.0': [
      ['ghost', 'Un tout nouveau Konverto', 'Konverto a été entièrement redessiné et animé : il bouge, il réagit, et il est plus beau sous tous les angles.'],
      ['trophy', 'Des coffres surprises', 'Gagne un coffre tous les 10 fichiers, à chaque niveau et à chaque semaine de défis terminée. Ouvre-les dans le Hall of Fame.'],
      ['spark', 'Une garde-robe bien plus grande', 'Plus de 90 habits et skins. Les skins changent Konverto de la tête aux pieds, et ce que tu n’as pas gagné reste une surprise.'],
      ['download', 'Télécharger depuis ton navigateur', 'Sur ordinateur, l’extension pour Chrome, Edge, Brave et Opera envoie la vidéo de la page à Konvert en un clic.'],
    ],
    '2.1.0': [
      ['download', 'Mise à jour en un clic', 'Dès la prochaine version, un clic sur « Mise à jour disponible » suffit : Konvert s’installe et redémarre tout seul.'],
      ['convert', 'Sur Android, ça continue sans toi', 'Change d’app ou éteins l’écran : tes téléchargements continuent, avec la progression dans une notification.'],
      ['spark', 'Un menu de téléphone plus simple', 'Sur Android, le menu du bas n’a plus que des icônes, et la page de profil a plus de place.'],
      ['users', 'Un profil plus lisible', 'Dans le menu, ton nom et ton pseudo ont toute la place. L’aide et les réglages sont juste en dessous.'],
    ],
    '2.0.0': [
      ['spark', 'Un tout nouveau Konvert', 'Nouveau look de la tête aux pieds, et un moteur refait à neuf : Konvert démarre plus vite et prend moins de place.'],
      ['users', 'Des amis', 'Ajoute tes amis par leur pseudo, regarde leur Konverto et envoie-leur des fichiers directement, d’ordinateur à ordinateur.'],
      ['search', 'Tout faire au clavier', 'Appuie sur ⌘K (Ctrl K sur Windows) : colle un lien, change de page, de format ou de couleur en quelques lettres.'],
      ['eye', 'English, français, Deutsch', 'Konvert parle anglais, français et allemand : change de langue dans Réglages > Apparence.'],
      ['download', 'Konvert sur Android', 'Installe Konvert sur ton téléphone et partage un lien depuis n’importe quelle app pour le télécharger.'],
    ],
    '1.5.0': [
      ['trophy', 'Hall of Fame et défis de la semaine', 'Relève des succès et 3 défis qui changent chaque lundi pour gagner des habits, de l’expérience et des niveaux.'],
      ['ghost', 'Konverto en 3D', 'Fais-le tourner, chatouille-le et habille-le. Partage-le et regarde celui des autres depuis le profil.'],
      ['convert', 'Convertir comme tu veux', 'Préréglages Discord, WhatsApp, TikTok… taille maximale, cadrage, vitesse, rotation, son coupé, et une frise pour choisir le passage.'],
      ['download', 'Télécharger plus facilement', 'File d’attente, pause, choix dans les playlists, sous-titres à part, et une icône dans la barre des menus pour continuer fenêtre fermée.'],
      ['help', 'Une page Aide', 'Des guides en images et les questions fréquentes, avec une recherche.'],
    ],
  };
  function checkNews(s) {
    if (!s.appVersion || s.seenVersion === s.appVersion) return;
    k.setSettings({ seenVersion: s.appVersion });
    if (!s.firstRun && NEWS[s.appVersion]) openNews(s.appVersion);
  }
  function openNews(v = settingsCache.appVersion) {
    if (!NEWS[v]) v = Object.keys(NEWS)[0];
    $('#news-version').textContent = `Version ${v}`;
    $('#news-list').replaceChildren(...NEWS[v].map(([ic, title, text], i) => {
      const li = document.createElement('li');
      li.style.setProperty('--i', i);
      li.innerHTML = `<span class="news-ic">${icon(ic)}</span><span><b></b><span></span></span>`;
      $('b', li).textContent = title;
      $('span > span', li).textContent = text;
      return li;
    }));
    const m = $('#news-modal');
    m.hidden = false;
    m.classList.remove('leaving');
    setTimeout(() => $('#news-ok').focus(), 50);
  }
  function closeNews() {
    const m = $('#news-modal');
    if (m.hidden) return;
    m.classList.add('leaving');
    setTimeout(() => { m.hidden = true; m.classList.remove('leaving'); }, 150);
  }
  $('#news-ok').addEventListener('click', closeNews);
  $('#news-close').addEventListener('click', closeNews);
  $('#news-help').addEventListener('click', () => { closeNews(); showView('help'); });
  $('#news-modal').addEventListener('mousedown', (e) => e.target === e.currentTarget && closeNews());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeNews());
  window.__openNews = openNews; // pour les tests

  /* ---------- Aide ---------- */

  // Recherche sans accents ni majuscules, et filtre par sujet
  const plain = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let helpTopic = 'all';
  function filterHelp() {
    const words = plain($('#help-q').value.trim()).split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const el of $$('#guides .guide, #faq details')) {
      const topicOk = helpTopic === 'all' || el.dataset.topic.split(' ').includes(helpTopic);
      const text = el.dataset.plain ||= plain(el.textContent);
      const ok = topicOk && words.every((w) => text.includes(w));
      el.hidden = !ok;
      if (ok) shown += 1;
      // Une recherche ouvre les réponses qui correspondent
      if (el.tagName === 'DETAILS') el.open = ok && words.length > 0;
    }
    $('#faq').hidden = !$$('#faq details').some((d) => !d.hidden);
    $('.help-faq-title').hidden = $('#faq').hidden;
    $('#help-empty').hidden = shown > 0;
  }
  $('#help-q').addEventListener('input', filterHelp);
  $('#help-q').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && e.target.value) {
      e.target.value = '';
      filterHelp();
    }
  });
  // Captures dans la langue de l'app
  const helpShots = () => $$('.guide-shot img').forEach((i) => {
    i.src = `img/help/${i.src.match(/([a-z]+)(-\w+)?\.webp$/)[1]}${KV.lang === 'en' ? '' : `-${KV.lang}`}.webp`;
  });
  helpShots();
  document.addEventListener('kv-lang', helpShots);
  $('#help-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    helpTopic = chip.dataset.topic;
    $$('#help-chips .chip').forEach((c) => c.setAttribute('aria-selected', String(c === chip)));
    filterHelp();
  });
  $$('.help-go').forEach((b) => b.addEventListener('click', () => {
    showView(b.dataset.go);
    if (b.dataset.focus) {
      const target = $(b.dataset.focus);
      target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 1600);
    }
  }));
  if (!IS_MAC) $$('.mod-key').forEach((k) => (k.textContent = 'Ctrl'));
  // Une seule réponse ouverte à la fois, sauf pendant une recherche
  $('#faq').addEventListener('toggle', (e) => {
    if (!e.target.open || $('#help-q').value.trim()) return;
    $$('#faq details[open]').forEach((d) => d !== e.target && (d.open = false));
  }, true);

  /* ---------- Compte : créer un compte ou se connecter, une seule fois par appareil ---------- */

  let account = { enabled: false, user: null };
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const authOpen = () => !$('#auth').hidden;

  function authStep(name) {
    const cur = $('.auth-step:not([hidden])');
    const next = $(`.auth-step[data-step="${name}"]`);
    if (cur === next) return;
    $$('.auth-error, .auth-ok').forEach((e) => (e.hidden = true));
    if (cur) cur.hidden = true;
    next.hidden = false;
    next.classList.remove('entering');
    void next.offsetWidth;
    next.classList.add('entering');
    // Le mail tapé suit d'un écran à l'autre
    const mail = $('#su-email').value || $('#si-email').value;
    if (name === 'signin' && !$('#si-email').value) $('#si-email').value = mail;
    if (name === 'reset') $('#rs-email').value = $('#si-email').value;
    if (name === 'signup' && !$('#su-pseudo').value && profile.handle) $('#su-pseudo').value = profile.handle;
    if (name === 'profile') {
      paintAvatar($('#sp-avatar'), profile.name, signupPhoto?.url || profile.avatar);
      $('#sp-bio').value = profile.bio || '';
      $('#sp-count').textContent = `${$('#sp-bio').value.length}/80`;
    }
    setTimeout(() => $('input, textarea, button.primary', next)?.focus(), 60);
  }
  function openAuth(step = 'welcome') {
    hideTip(true);
    $('#auth').hidden = false;
    $('#auth').classList.remove('leaving');
    $$('.auth-step').forEach((s) => (s.hidden = true));
    authStep(step);
  }
  function closeAuth() {
    const a = $('#auth');
    a.classList.add('leaving');
    setTimeout(() => { a.hidden = true; a.classList.remove('leaving'); }, reduced() ? 0 : 220);
  }
  $('#auth').addEventListener('click', (e) => {
    const to = e.target.closest('[data-to]');
    if (to) authStep(to.dataset.to);
    const eye = e.target.closest('.pw-eye');
    if (eye) {
      const input = eye.previousElementSibling;
      input.type = input.type === 'password' ? 'text' : 'password';
      eye.classList.toggle('on', input.type === 'text');
      eye.title = input.type === 'text' ? 'Cacher' : 'Afficher';
    }
  });

  function showError(id, msg) {
    const el = $(id);
    el.textContent = msg;
    el.hidden = !msg;
  }
  // Bouton occupé pendant l'appel au serveur
  async function busy(btn, fn) {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.classList.add('loading');
    try { return await fn(); } finally { btn.disabled = false; btn.classList.remove('loading'); }
  }
  // Une erreur montre aussi le champ en cause, avec un petit mouvement
  function shake(input) {
    input?.closest('.edit-field')?.classList.add('bad');
    if (input && !reduced()) input.closest('.edit-field').animate([{ translate: '0' }, { translate: '-5px' }, { translate: '4px' }, { translate: '-2px' }, { translate: '0' }], { duration: 280, easing: 'ease-out' });
    input?.focus();
  }
  $('#auth').addEventListener('input', (e) => {
    const field = e.target.closest('.edit-field');
    if (!field?.classList.contains('bad')) return;
    field.classList.remove('bad');
    $('.auth-error', e.target.closest('.auth-step')).hidden = true;
  });

  // Âge d'après la date de naissance, comme le serveur
  function ageFrom(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!m) return -1;
    const now = new Date();
    let age = now.getFullYear() - +m[1];
    if (now.getMonth() + 1 < +m[2] || (now.getMonth() + 1 === +m[2] && now.getDate() < +m[3])) age -= 1;
    return age;
  }
  $('#su-birth').max = new Date().toISOString().slice(0, 10);

  // Force du mot de passe : trois barres
  $('#su-pass').addEventListener('input', (e) => {
    const v = e.target.value;
    const level = !v ? 0 : v.length < 8 ? 1 : (/[a-z]/i.test(v) && /\d/.test(v) && (v.length >= 12 || /[^a-z0-9]/i.test(v))) ? 3 : 2;
    $('#su-meter').dataset.level = level;
    $('#su-pass-hint').textContent = ['Au moins 8 caractères', 'Trop court', 'Correct. Ajoute des chiffres ou des signes pour le renforcer.', 'Solide'][level];
  });

  // Pseudo : nettoyé en direct, puis on demande s'il est libre
  let pseudoTimer;
  const cleanHandle = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '.').replace(/[^a-z0-9._]/g, '').slice(0, 24);
  const watchPseudo = (input, hintSel) => input.addEventListener('input', (e) => {
    const clean = e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '');
    if (clean !== e.target.value) e.target.value = clean;
    const hint = $(hintSel);
    hint.className = '';
    hint.textContent = 'Lettres, chiffres, points et tirets bas';
    clearTimeout(pseudoTimer);
    if (clean.length < 3) return;
    pseudoTimer = setTimeout(async () => {
      const r = await k.accountPseudo(clean);
      if (input.value !== clean || r.error) return;
      hint.className = r.free ? 'ok' : 'bad';
      hint.textContent = r.free ? `@${clean} est libre` : `@${clean} est déjà pris`;
    }, 450);
  });
  watchPseudo($('#su-pseudo'), '#su-pseudo-hint');
  watchPseudo($('#cp-pseudo'), '#cp-pseudo-hint');
  $('#cp-birth').max = $('#su-birth').max;

  /* Google et Discord : la connexion se fait dans le navigateur, puis revient ici */
  let socialFrom = 'welcome';
  function renderSocial() {
    const p = account.providers || {};
    $$('.social').forEach((s) => (s.hidden = !p.google && !p.discord));
    $$('[data-social="google"]').forEach((b) => (b.hidden = !p.google));
    $$('[data-social="discord"]').forEach((b) => (b.hidden = !p.discord));
  }
  $('#auth').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-social]');
    if (!b) return;
    const which = b.dataset.social;
    socialFrom = $('.auth-step:not([hidden])').dataset.step;
    $('#oauth-title').textContent = which === 'google' ? 'Connexion avec Google' : 'Connexion avec Discord';
    authStep('oauth');
    const r = await (which === 'google' ? k.accountGoogle() : k.accountDiscord());
    if (r.error) {
      authStep(socialFrom);
      if (r.error !== 'Connexion annulée') showError(socialFrom === 'signin' ? '#si-error' : '#w-error', r.error);
      return;
    }
    afterAccount(r);
  });
  $('#oauth-cancel').addEventListener('click', () => k.accountCancel());

  // Après Google ou Discord : profil à compléter la première fois, sinon directement dans l'app
  async function afterAccount(r) {
    account = r;
    renderAccount();
    if (r.needsProfile) return openComplete(r.hints || {});
    profile = { ...profile, ...r.profile };
    renderProfile();
    closeAuth();
    toast(`Content de te revoir${profile.name ? `, ${profile.name}` : ''} !`, 'ok');
  }
  function openComplete(hints) {
    if ($('#auth').hidden) openAuth('complete');
    else authStep('complete');
    $('#cp-sub').textContent = hints.name ? `Bienvenue ${hints.name} ! Choisis ton pseudo et indique ta date de naissance.` : 'Choisis ton pseudo et indique ta date de naissance.';
    $('#cp-pseudo').value = cleanHandle(hints.pseudo || hints.name);
    $('#cp-pseudo').dispatchEvent(new Event('input', { bubbles: true }));
    $('#cp-birth').value = '';
    $('#cp-error').hidden = true;
    signupPhoto = null;
    socialPhoto = hints.photo || '';
  }
  let socialPhoto = '';
  $('#auth [data-step="complete"]').addEventListener('submit', (e) => {
    e.preventDefault();
    const birthdate = $('#cp-birth').value;
    const pseudo = $('#cp-pseudo').value.trim();
    const age = ageFrom(birthdate);
    const err = (msg, input) => { showError('#cp-error', msg); shake(input); };
    if (age < 0 || age > 120) return err('Indique ta date de naissance', $('#cp-birth'));
    if (age < 13) return err('Il faut avoir au moins 13 ans pour créer un compte', $('#cp-birth'));
    if (!/^[a-z0-9._]{3,24}$/.test(pseudo)) return err('Pseudo : 3 à 24 caractères, lettres, chiffres, points et tirets bas', $('#cp-pseudo'));
    busy($('#cp-submit'), async () => {
      const r = await k.accountComplete({ pseudo, birthdate });
      if (r.error) return err(r.error, /pseudo/i.test(r.error) ? $('#cp-pseudo') : /naissance|ans/.test(r.error) ? $('#cp-birth') : null);
      account = r;
      profile = { ...profile, ...r.profile };
      renderProfile();
      renderAccount();
      // La photo du compte Google ou Discord est proposée d'office
      if (socialPhoto) {
        const photo = await k.fetchPhoto(socialPhoto);
        if (photo) signupPhoto = photo;
      }
      authStep('profile');
      if (signupPhoto) paintAvatar($('#sp-avatar'), profile.name, signupPhoto.url);
    });
  });
  $('#cp-out').addEventListener('click', async () => {
    account = await k.accountSignOut();
    renderAccount();
    { const { role, extras } = await k.profileGet(); profile = { ...profile, role, extras }; }
    renderProfile();
    $('#cp-pseudo').value = '';
    authStep('welcome');
  });

  $('#auth [data-step="signup"]').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = $('#su-email').value.trim();
    const password = $('#su-pass').value;
    const birthdate = $('#su-birth').value;
    const pseudo = $('#su-pseudo').value.trim();
    const age = ageFrom(birthdate);
    const err = (msg, input) => { showError('#su-error', msg); shake(input); };
    if (!/^\S+@\S+\.\S+$/.test(email)) return err('Écris ton mail, par exemple toi@exemple.com', $('#su-email'));
    if (password.length < 8) return err('Mot de passe trop court : au moins 8 caractères', $('#su-pass'));
    if (age < 0 || age > 120) return err('Indique ta date de naissance', $('#su-birth'));
    if (age < 13) return err('Il faut avoir au moins 13 ans pour créer un compte', $('#su-birth'));
    if (!/^[a-z0-9._]{3,24}$/.test(pseudo)) return err('Pseudo : 3 à 24 caractères, lettres, chiffres, points et tirets bas', $('#su-pseudo'));
    busy($('#su-submit'), async () => {
      const r = await k.accountSignUp({ email, password, birthdate, pseudo });
      if (r.error) {
        const field = /pseudo/i.test(r.error) ? '#su-pseudo' : /mail|compte existe/i.test(r.error) ? '#su-email' : /passe/i.test(r.error) ? '#su-pass' : /naissance|ans/.test(r.error) ? '#su-birth' : null;
        return err(r.error, field && $(field));
      }
      account = r;
      profile = { ...profile, ...r.profile };
      renderProfile();
      renderAccount();
      $('#su-pass').value = '';
      authStep('profile');
    });
  });

  // Étape 2 : photo et bio, puis la visite avec Konverto
  let signupPhoto;
  $('#sp-photo').addEventListener('click', async () => {
    const r = await k.pickPhoto();
    if (!r) return;
    if (r.error) return showError('#sp-error', r.error);
    signupPhoto = r;
    paintAvatar($('#sp-avatar'), profile.name, r.url);
  });
  $('#sp-bio').addEventListener('input', (e) => ($('#sp-count').textContent = `${e.target.value.length}/80`));
  function finishSignup() {
    signupPhoto = undefined;
    closeAuth();
    setTimeout(startTour, reduced() ? 50 : 420);
  }
  $('#sp-skip').addEventListener('click', finishSignup);
  $('#sp-done').addEventListener('click', () => busy($('#sp-done'), async () => {
    const bio = $('#sp-bio').value;
    if (!signupPhoto && bio === (profile.bio || '')) return finishSignup();
    const r = await k.profileSave({ name: profile.name, handle: profile.handle, bio, avatar: signupPhoto?.path });
    if (r.error) return showError('#sp-error', r.error);
    const { saved, ...next } = r;
    profile = next;
    renderProfile();
    finishSignup();
  }));

  $('#auth [data-step="signin"]').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = $('#si-email').value.trim();
    const password = $('#si-pass').value;
    if (!email) return showError('#si-error', 'Écris ton mail'), shake($('#si-email'));
    if (!password) return showError('#si-error', 'Écris ton mot de passe'), shake($('#si-pass'));
    busy($('#si-submit'), async () => {
      const r = await k.accountSignIn({ email, password });
      if (r.error) return showError('#si-error', r.error), shake(/passe|incorrect/.test(r.error) ? $('#si-pass') : null);
      account = r;
      profile = { ...profile, ...r.profile };
      renderProfile();
      renderAccount();
      $('#si-pass').value = '';
      closeAuth();
      toast(`Content de te revoir${profile.name ? `, ${profile.name}` : ''} !`, 'ok');
    });
  });

  $('#auth [data-step="reset"]').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = $('#rs-email').value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return showError('#rs-error', 'Écris le mail de ton compte'), shake($('#rs-email'));
    busy($('#rs-submit'), async () => {
      const r = await k.accountReset(email);
      if (r?.error && !/incorrect/.test(r.error)) return showError('#rs-error', r.error);
      // On ne dit jamais si un compte existe pour ce mail
      showError('#rs-error', '');
      $('#rs-ok').hidden = false;
    });
  });

  // Réglages → Compte
  let toldUnsafe = false;
  function renderAccount() {
    $('#set-account').hidden = !account.enabled;
    renderSocial();
    const u = account.user;
    const via = { google: 'avec Google', discord: 'avec Discord' }[u?.provider] || '';
    $('#acc-email').textContent = u ? u.email || `@${u.pseudo || profile.handle}` : 'Pas connecté';
    $('#acc-hint').textContent = u ? `@${u.pseudo || profile.handle} · connecté ${via ? `${via} ` : ''}sur cet appareil, même après les mises à jour` : '';
    // Le coffre du système a refusé la connexion : elle n'est écrite nulle part, et on le dit
    const unsafe = !!(u && account.volatile);
    $('#acc-hint').classList.toggle('warn', unsafe);
    if (unsafe) $('#acc-hint').textContent = 'Le coffre-fort de ton appareil ne répond pas. Par sécurité, ta connexion n’est pas enregistrée : il faudra te reconnecter à la prochaine ouverture. Redémarrer l’appareil règle souvent le problème.';
    if (unsafe && !toldUnsafe) toast('Ta connexion n’a pas pu être enregistrée en sécurité. Plus d’infos dans Réglages, Compte.', 'err');
    toldUnsafe = unsafe;
    $('#acc-out').hidden = !u;
    setTimeout(scheduleFriends, 200);
  }
  function scheduleFriends() {
    clearTimeout(friendsTimer);
    friendsTimer = setTimeout(refreshFriends, 300);
  }
  $('#acc-out').addEventListener('click', async () => {
    account = await k.accountSignOut();
    renderAccount();
    // Le badge et le panneau admin suivent le compte
    { const { role, extras } = await k.profileGet(); profile = { ...profile, role, extras }; }
    renderProfile();
    toast('Tu es déconnecté', 'ok');
    openAuth('welcome');
  });

  async function startAccount() {
    account = await k.accountStatus();
    renderAccount();
    if (!account.enabled) return;
    if (!account.user) return openAuth('welcome');
    if (account.needsProfile) return openComplete(account.hints || {});
    // Déjà connecté sur cet appareil : on renouvelle en arrière-plan, sans rien demander
    const r = await k.accountRefresh();
    if (r.error) return;
    account = r;
    renderAccount();
    if (!r.user) return openAuth('signin');
    if (r.needsProfile) return openComplete(r.hints || {});
    profile = { ...profile, ...r.profile };
    renderProfile();
  }

  /* ---------- Visite guidée : Konverto vole d'un endroit à l'autre ---------- */

  const TOUR = [
    { title: 'Salut, moi c’est Konverto !', text: 'Je vais te montrer Konvert en quelques secondes. Suis-moi !' },
    { at: '#composer', view: 'download', text: 'Colle ici le lien d’une vidéo : YouTube, TikTok, Instagram… Tu peux aussi coller n’importe où dans la fenêtre.' },
    { at: '#view-download .col-format', view: 'download', text: 'Choisis le format. .mp4 pour une vidéo, .mp3 pour la musique. Dans le doute, garde .mp4.' },
    { at: '.activity', text: 'Tes téléchargements arrivent ici. Tu vois chaque étape, la vitesse et le temps restant.' },
    { at: '.nav-item[data-view="convert"]', text: 'Ici, tu changes le format d’un fichier que tu as déjà sur ton ordinateur.' },
    { at: '.me-help', text: 'Perdu ? L’Aide explique tout en images.' },
    { at: '.me', text: 'Ton profil est ici, et les réglages juste à côté.' },
    { title: 'À toi de jouer !', text: 'Je repasserai de temps en temps avec une astuce. Bon téléchargement !' },
  ];
  const GHOST = { w: 104, h: 114 };
  let tourAt = -1;
  let ghostPos = null;
  let flight = null;
  const touring = () => tourAt >= 0;

  function startTour() {
    hideTip(true);
    showView('download', { animate: false });
    $('#tour').hidden = false;
    $('#tour').classList.remove('leaving');
    $('#tour-dots').replaceChildren(...TOUR.map(() => document.createElement('i')));
    ghostPos = null;
    tourAt = -1;
    tourGo(0);
  }
  function endTour() {
    tourAt = -1;
    flight?.cancel();
    $('#tour').classList.add('leaving');
    setTimeout(() => { $('#tour').hidden = true; $('#tour').classList.remove('leaving'); }, reduced() ? 0 : 260);
  }

  // Où se poser : à côté de l'élément montré, du côté où il y a de la place
  function placeFor(step) {
    const W = innerWidth, H = innerHeight;
    const el = step.at && $(step.at);
    const r = el && el.getBoundingClientRect();
    const bubbleW = Math.min(300, W - 48);
    if (!r || !r.width) {
      const x = Math.round(W / 2 - (GHOST.w + 16 + bubbleW) / 2);
      return { spot: null, ghost: { x, y: Math.round(H / 2 - GHOST.h / 2) }, bubble: 'right', flip: false };
    }
    const clampY = (y) => Math.max(16, Math.min(H - GHOST.h - 16, y));
    const spot = { x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12 };
    const roomRight = W - r.right, roomLeft = r.left;
    const need = GHOST.w + 16 + bubbleW + 24;
    if (roomRight >= need || (roomRight >= roomLeft && roomRight >= GHOST.w + 32)) {
      return { spot, ghost: { x: r.right + 16, y: clampY(r.top + Math.min(r.height, 200) / 2 - GHOST.h / 2) }, bubble: roomRight >= need ? 'right' : 'below', flip: true };
    }
    if (roomLeft >= need) {
      return { spot, ghost: { x: r.left - 16 - GHOST.w, y: clampY(r.top + Math.min(r.height, 200) / 2 - GHOST.h / 2) }, bubble: 'left', flip: false };
    }
    // Pas de place sur les côtés : au-dessus ou en dessous de l'élément
    const below = H - r.bottom > r.top;
    const x = Math.max(16, Math.min(W - GHOST.w - bubbleW - 32, r.left + 24));
    return { spot, ghost: { x, y: below ? Math.min(H - GHOST.h - 16, r.bottom + 12) : Math.max(16, r.top - GHOST.h - 12) }, bubble: 'right', flip: false };
  }

  function placeBubble(p) {
    const b = $('#tour-bubble');
    const W = innerWidth, H = innerHeight;
    const bw = b.offsetWidth, bh = b.offsetHeight;
    let x, y;
    if (p.bubble === 'right') { x = p.ghost.x + GHOST.w + 12; y = p.ghost.y + 8; }
    else if (p.bubble === 'left') { x = p.ghost.x - bw - 12; y = p.ghost.y + 8; }
    else { x = p.ghost.x - bw / 2 + GHOST.w / 2; y = p.ghost.y + GHOST.h + 8; }
    x = Math.max(16, Math.min(W - bw - 16, x));
    y = Math.max(16, Math.min(H - bh - 16, y));
    b.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    b.dataset.side = p.bubble;
  }

  function placeSpot(spot) {
    const s = $('#tour-spot');
    s.classList.toggle('none', !spot);
    if (!spot) return;
    s.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
    s.style.width = `${spot.w}px`;
    s.style.height = `${spot.h}px`;
  }

  async function tourGo(i, { instant = false } = {}) {
    const step = TOUR[i];
    const first = tourAt < 0;
    tourAt = i;
    if (step.view) showView(step.view, { animate: false });
    if (step.at) $(step.at)?.scrollIntoView({ block: 'nearest' });
    await new Promise(requestAnimationFrame);
    const p = placeFor(step);

    $$('#tour-dots i').forEach((d, n) => d.classList.toggle('on', n === i));
    $('#tour-title').textContent = step.title || '';
    $('#tour-title').hidden = !step.title;
    $('#tour-text').textContent = step.text;
    $('#tour-next').textContent = i === TOUR.length - 1 ? 'Terminer' : i === 0 ? 'C’est parti' : 'Suivant';
    $('#tour-skip').hidden = i === TOUR.length - 1;
    $('#tour-ghost img').classList.toggle('flip', p.flip);

    const ghost = $('#tour-ghost');
    const bubble = $('#tour-bubble');
    const to = p.ghost;
    placeSpot(p.spot);
    bubble.classList.remove('show');

    if (first || instant || reduced() || !ghostPos) {
      // Arrivée : il monte doucement depuis le bas de l'écran
      flight?.cancel();
      ghost.style.transform = `translate(${to.x}px, ${to.y}px)`;
      if (first && !reduced()) {
        flight = ghost.animate([
          { transform: `translate(${to.x}px, ${innerHeight + 40}px) rotate(-6deg)`, opacity: 0 },
          { transform: `translate(${to.x}px, ${to.y - 14}px) rotate(3deg)`, opacity: 1, offset: 0.75 },
          { transform: `translate(${to.x}px, ${to.y}px) rotate(0deg)`, opacity: 1 },
        ], { duration: 900, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
        await flight.finished.catch(() => {});
      }
    } else {
      // Vol : il glisse en arc, penché dans le sens où il va
      const from = ghostPos;
      const dx = to.x - from.x, dy = to.y - from.y;
      const dist = Math.hypot(dx, dy);
      const lift = Math.min(90, 24 + dist * 0.18);
      const tilt = Math.max(-14, Math.min(14, dx * 0.03));
      const mid = (t, a, b) => a + (b - a) * t;
      flight?.cancel();
      flight = ghost.animate([
        { transform: `translate(${from.x}px, ${from.y}px) rotate(0deg)` },
        { transform: `translate(${mid(0.25, from.x, to.x)}px, ${mid(0.25, from.y, to.y) - lift * 0.75}px) rotate(${tilt}deg)`, offset: 0.25 },
        { transform: `translate(${mid(0.6, from.x, to.x)}px, ${mid(0.6, from.y, to.y) - lift}px) rotate(${tilt}deg)`, offset: 0.6 },
        { transform: `translate(${to.x}px, ${to.y - 6}px) rotate(${-tilt * 0.3}deg)`, offset: 0.9 },
        { transform: `translate(${to.x}px, ${to.y}px) rotate(0deg)` },
      ], { duration: Math.max(700, Math.min(1400, dist * 1.1)), easing: 'cubic-bezier(0.45, 0, 0.25, 1)' });
      ghost.style.transform = `translate(${to.x}px, ${to.y}px)`;
      await flight.finished.catch(() => {});
    }
    if (tourAt !== i) return;
    ghostPos = to;
    placeBubble(p);
    bubble.classList.add('show');
    $('#tour-next').focus({ preventScroll: true });
  }

  $('#tour-next').addEventListener('click', () => (tourAt >= TOUR.length - 1 ? endTour() : tourGo(tourAt + 1)));
  $('#tour-skip').addEventListener('click', endTour);
  document.addEventListener('keydown', (e) => {
    if (!touring()) return;
    if (e.key === 'Escape') endTour();
    if (e.key === 'ArrowRight' && tourAt < TOUR.length - 1) tourGo(tourAt + 1);
    if (e.key === 'ArrowLeft' && tourAt > 0) tourGo(tourAt - 1);
  });
  window.addEventListener('resize', () => touring() && tourGo(tourAt, { instant: true }));
  $('#help-tour').addEventListener('click', startTour);
  document.querySelectorAll('.join-discord').forEach((b) => b.addEventListener('click', () => k.openLink('https://discord.gg/FjZ4kPPBxm')));
  window.__startTour = startTour; // pour les tests


  /* ---------- Palette : tout faire au clavier (⌘K / Ctrl+K) ---------- */

  const cmdk = $('#cmdk');
  const cmdkQ = $('#cmdk-q');
  const cmdkList = $('#cmdk-list');
  let cmdkItems = [];
  let cmdkAt = 0;
  const fold = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const looksLikeLink = (t) => /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(t.trim()) && !/\s/.test(t.trim());

  function cmdkCommands() {
    const go = (view, label, ic, keys) => ({ group: 'Aller à', label, ic, keys, run: () => showView(view) });
    const dlFmt = ['mp4', 'mov', 'mkv', 'webm', 'mp3', 'm4a', 'opus', 'ogg', 'flac', 'wav'].map((f) => ({
      group: 'Télécharger en', label: `Télécharger en .${f}`, ic: kindOf(f) === 'audio' ? 'music' : 'film', words: `format ${f}`,
      run: () => { showView('download'); $(`#dl-format [data-v="${f}"]`)?.click(); urlInput.focus(); },
    }));
    const presets = $$('#cv-presets button').map((b) => ({
      group: 'Convertir pour', label: `Préréglage ${b.querySelector("b").textContent}`, ic: 'convert', words: b.textContent,
      run: () => { showView('convert'); b.click(); },
    }));
    const mod = IS_MAC ? '⌘' : 'Ctrl+';
    return [
      { group: 'Faire', label: 'Télécharger le lien copié', ic: 'clipboard', words: 'coller presse-papiers', run: async () => { showView('download'); $('#paste').click(); setTimeout(() => urlInput.value.trim() && startDownloads(), 120); } },
      { group: 'Faire', label: 'Choisir des fichiers à convertir', ic: 'upload', words: 'ouvrir fichier', run: () => { showView('convert'); $('#dropzone').click(); } },
      ...(recorder.can ? [{ group: 'Faire', label: 'Enregistrer l’écran', ic: 'record', words: 'capture filmer video ecran', run: () => recorder.ask() }] : []),
      { group: 'Faire', label: 'Ouvrir le dossier Konvert', ic: 'folder', words: 'téléchargements finder explorateur', run: () => run(k.openOutput()) },
      go('download', 'Télécharger', 'download', `${mod}1`),
      go('convert', 'Convertir', 'convert', `${mod}2`),
      go('profile', 'Mon profil et ma bibliothèque', 'user', `${mod}3`),
      go('settings', 'Réglages', 'settings', IS_MAC ? '⌘,' : `${mod}4`),
      go('help', 'Aide', 'help', `${mod}5`),
      go('fame', 'Hall of Fame et défis de la semaine', 'trophy'),
      go('konverto', 'Habiller Konverto', 'ghost'),
      ...dlFmt,
      ...presets,
      ...$$('#set-accent .swatch').map((b) => ({ group: 'Apparence', label: `Couleur ${b.title}`, ic: 'spark', words: 'accent couleur', swatch: b.dataset.accent, run: () => b.click() })),
      { group: 'Aide', label: 'Visite guidée avec Konverto', ic: 'ghost', words: 'tutoriel tour', run: () => { showView('help'); setTimeout(startTour, 200); } },
      { group: 'Aide', label: 'Voir les nouveautés', ic: 'spark', words: 'mise à jour version', run: () => openNews() },
    ];
  }

  function cmdkRender() {
    const q = cmdkQ.value.trim();
    const f = fold(q);
    let items = cmdkCommands();
    if (f) {
      const words = f.split(/\s+/);
      items = items
        .map((c) => {
          const hay = fold(`${c.label} ${c.words || ''} ${c.group}`);
          if (!words.every((w) => hay.includes(w))) return null;
          return { ...c, score: fold(c.label).startsWith(f) ? 0 : fold(c.label).includes(f) ? 1 : 2 };
        })
        .filter(Boolean)
        .sort((a, b) => a.score - b.score);
      items.push({ group: 'Aide', label: `Chercher « ${q} » dans l’aide`, ic: 'search', run: () => { showView('help'); $('#help-q').value = q; filterHelp(); } });
    }
    if (looksLikeLink(q)) items.unshift({ group: 'Faire', label: 'Télécharger ce lien', hint: q, ic: 'download', run: () => { showView('download'); urlInput.value = q; urlInput.dispatchEvent(new Event('input')); startDownloads(); } });
    cmdkItems = items.slice(0, 40);
    cmdkAt = 0;
    let last = '';
    cmdkList.replaceChildren(...cmdkItems.flatMap((c, i) => {
      const out = [];
      if (!f && c.group !== last) {
        const h = document.createElement('li');
        h.className = 'cmdk-group';
        h.textContent = c.group;
        out.push(h);
      }
      last = c.group;
      const li = document.createElement('li');
      li.className = 'cmdk-item';
      li.role = 'option';
      li.dataset.i = i;
      li.innerHTML = `<span class="cmdk-ic">${c.swatch ? `<i class="dot" data-accent-dot="${c.swatch}"></i>` : icon(c.ic)}</span><span class="cmdk-label"></span>${c.keys ? `<kbd>${c.keys}</kbd>` : ''}`;
      li.querySelector('.cmdk-label').textContent = c.label;
      if (c.hint) {
        const h = document.createElement('em');
        h.textContent = c.hint;
        li.querySelector('.cmdk-label').append(h);
      }
      li.addEventListener('pointermove', () => cmdkMark(i));
      li.addEventListener('click', () => cmdkRun(i));
      out.push(li);
      return out;
    }));
    cmdkMark(0);
  }

  function cmdkMark(i) {
    cmdkAt = i;
    $$('.cmdk-item', cmdkList).forEach((li) => li.setAttribute('aria-selected', String(+li.dataset.i === i)));
    $(`.cmdk-item[data-i="${i}"]`, cmdkList)?.scrollIntoView({ block: 'nearest' });
  }
  function cmdkRun(i) {
    const c = cmdkItems[i];
    if (!c) return;
    closeCmdk();
    c.run();
  }
  function openCmdk() {
    if (!cmdk.hidden) return;
    cmdk.hidden = false;
    cmdk.classList.remove('leaving');
    cmdkQ.value = '';
    cmdkRender();
    cmdkQ.focus();
  }
  function closeCmdk() {
    if (cmdk.hidden) return;
    cmdk.hidden = true; // instantané : la palette sert souvent, pas d'animation de sortie
  }
  cmdkQ.addEventListener('input', cmdkRender);
  cmdkQ.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); cmdkMark(Math.min(cmdkItems.length - 1, cmdkAt + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); cmdkMark(Math.max(0, cmdkAt - 1)); }
    if (e.key === 'Enter') { e.preventDefault(); cmdkRun(cmdkAt); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCmdk(); }
  });
  cmdk.addEventListener('pointerdown', (e) => e.target === cmdk && closeCmdk());
  $('#cmdk-open').addEventListener('click', openCmdk);
  $('#cmdk-key').textContent = IS_MAC ? '⌘K' : 'Ctrl K';
  document.addEventListener('keydown', (e) => {
    if (!(IS_MAC ? e.metaKey : e.ctrlKey)) return;
    if (e.key.toLowerCase() === 'k') { e.preventDefault(); cmdk.hidden ? openCmdk() : closeCmdk(); }
    if (e.key === ',') { e.preventDefault(); closeCmdk(); showView('settings', { animate: false }); }
  });
  window.__openCmdk = openCmdk; // pour les tests

  startAccount();

  /* ---------- Panneau admin ---------- */

  const day = (t) => new Date(t).toLocaleDateString(KV_LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
  const copy = async (text, done) => {
    await k.copyText(text);
    toast(done, 'ok');
  };
  async function loadAccess() {
    const a = await k.adminAccess();
    $('#device-id').textContent = a.id;
    $('#row-grant').hidden = a.role !== 'owner';
    $('#activate-form').hidden = a.role === 'owner';
    $('#activate-title').textContent = a.role === 'admin' ? 'Tu es admin' : 'Tu as une clé admin ?';
    $('#activate-hint').textContent = a.role === 'admin' ? `Jusqu’au ${day(a.exp)}. Colle une nouvelle clé pour prolonger` : 'Envoie ton identifiant à l’owner, puis colle ici la clé reçue';
  }
  async function loadStats(force) {
    const s = await k.adminStats(force);
    if (s.error) {
      $('#st-note').textContent = s.error;
      return;
    }
    $('#st-total').textContent = s.total.toLocaleString(KV_LOCALE);
    $('#st-win').textContent = s.win.toLocaleString(KV_LOCALE);
    $('#st-mac').textContent = s.mac.toLocaleString(KV_LOCALE);
    const max = Math.max(1, ...s.versions.map((v) => v.win + v.mac));
    $('#st-versions').replaceChildren(...s.versions.map((v) => {
      const li = document.createElement('li');
      li.title = `${day(v.date)} : ${v.win} Windows, ${v.mac} Mac`;
      li.innerHTML = '<span class="mono"></span><span class="track"><i class="win"></i><i class="mac"></i></span><b></b>';
      $('.mono', li).textContent = v.version;
      $('.win', li).style.width = `${(v.win / max) * 100}%`;
      $('.mac', li).style.width = `${(v.mac / max) * 100}%`;
      $('b', li).textContent = v.win + v.mac;
      return li;
    }));
    $('#st-note').textContent = `Compté par GitHub, mis à jour à ${new Date(s.at).toLocaleTimeString(KV_LOCALE, { hour: '2-digit', minute: '2-digit' })}. Une même personne peut compter plusieurs fois.`;
  }
  function renderAdmins({ canGrant, list }) {
    $$('#grant-form input, #grant-form select, #grant-form button').forEach((el) => { el.disabled = !canGrant; });
    const box = $('#admin-list');
    if (!list.length) {
      box.innerHTML = '<div class="row"><div class="row-text"><span></span></div></div>';
      $('span', box).textContent = canGrant ? 'Aucun admin pour le moment' : 'La clé owner est absente de cet ordinateur : impossible de nommer des admins ici';
      return;
    }
    box.replaceChildren(...list.map((a) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = '<div class="row-text"><b></b><span></span></div><div class="row-actions"><button class="btn ghost sm" type="button">Copier la clé</button><button class="btn ghost sm" type="button">Retirer</button></div>';
      $('b', row).textContent = a.name;
      $('.row-text span', row).textContent = `${a.id} · ${a.exp < Date.now() ? 'expirée le' : 'jusqu’au'} ${day(a.exp)}`;
      const [cp, rm] = $$('button', row);
      cp.addEventListener('click', () => copy(a.code, `Clé de ${a.name} copiée`));
      rm.addEventListener('click', async () => {
        const r = await k.adminForget(a.id);
        if (r.error) toast(r.error, 'err');
        else renderAdmins(r);
      });
      return row;
    }));
  }
  async function loadReports() {
    const r = await k.reports();
    const box = $('#report-list');
    if (r.error) { box.innerHTML = '<p class="admin-note"></p>'; $('p', box).textContent = r.error; return; }
    $('#rp-count').hidden = !r.reports.length;
    $('#rp-count').textContent = r.reports.length;
    if (!r.reports.length) { box.innerHTML = '<p class="admin-note">Aucun signalement</p>'; return; }
    box.replaceChildren(...r.reports.map((it) => {
      const row = document.createElement('div');
      row.className = 'row report';
      row.innerHTML = `<div class="row-text"><b class="mono"></b><span></span></div><button class="icon-btn" type="button" title="Ouvrir le lien">${icon('link', 'ic sm')}</button><button class="icon-btn" type="button" title="Traité, retirer">${icon('check', 'ic sm')}</button>`;
      $('b', row).textContent = it.url;
      $('span', row).textContent = `${it.error || 'Sans message'} · ${it.pseudo ? `@${it.pseudo}` : 'anonyme'} · ${it.os} ${it.version} · ${it.at ? new Date(it.at).toLocaleString(KV_LOCALE, { dateStyle: 'short', timeStyle: 'short' }) : ''}`;
      const [open, done] = $$('button', row);
      open.addEventListener('click', () => k.openLink(it.url));
      done.addEventListener('click', async () => {
        const d = await k.reportDelete(it.id);
        if (d.error) return toast(d.error, 'err');
        loadReports();
      });
      return row;
    }));
  }
  $('#an-text').addEventListener('input', (e) => ($('#an-count').textContent = `${e.target.value.length} / 280`));
  const sendAnnounce = async (text) => {
    const r = await k.announceSet(text);
    if (r.error) return toast(r.error, 'err');
    toast(text ? 'Message envoyé à tous les utilisateurs' : 'Message retiré', 'ok');
    if (r.announce) k.setSettings({ seenAnnounce: r.announce.at });
  };
  $('#announce-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('#an-text').value.trim();
    if (t) sendAnnounce(t);
  });
  $('#an-clear').addEventListener('click', () => { $('#an-text').value = ''; $('#an-count').textContent = '0 / 280'; sendAnnounce(''); });

  // Le message de l'équipe, affiché une fois chez chacun
  let shownAnnounce = 0;
  async function checkAnnounce() {
    const a = await k.announceGet();
    if (!a?.at || a.at === shownAnnounce) return;
    const s = await k.getSettings();
    if (s.seenAnnounce === a.at) return;
    shownAnnounce = a.at;
    $('#announce-text').textContent = a.text;
    $('#announce').hidden = false;
  }
  $('#announce-close').addEventListener('click', async () => {
    $('#announce').hidden = true;
    k.setSettings({ seenAnnounce: shownAnnounce });
  });
  setTimeout(checkAnnounce, 2500);
  setInterval(checkAnnounce, 30 * 60 * 1000);

  async function loadAdmin() {
    const owner = profile.role === 'owner';
    $('#admin-people').hidden = !owner;
    loadStats();
    if (!owner) return;
    loadReports();
    k.announceGet().then((a) => { if (a && !$('#an-text').value) { $('#an-text').value = a.text; $('#an-count').textContent = `${a.text.length} / 280`; } });
    const r = await k.adminList();
    if (!r.error) renderAdmins(r);
  }
  $('#stats-refresh').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    await loadStats(true);
    btn.disabled = false;
  });
  $('#copy-id').addEventListener('click', () => copy($('#device-id').textContent, 'Identifiant copié'));
  $('#open-admins').addEventListener('click', () => showView('admin'));
  $('#grant-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#g-name').value.trim();
    const r = await k.adminGrant({ name, id: $('#g-id').value, days: $('#g-days').value });
    if (r.error) return toast(r.error, 'err');
    renderAdmins(r);
    $('#g-name').value = $('#g-id').value = '';
    copy(r.code, `Clé de ${name} créée et copiée`);
  });
  $('#activate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await k.adminActivate($('#admin-code').value);
    if (r.error) return toast(r.error, 'err');
    $('#admin-code').value = '';
    profile = await k.profileGet();
    renderProfile();
    loadAccess();
    toast('Tu es maintenant admin', 'ok');
  });

  // Mise à jour en un clic : le moteur télécharge, remplace l'app et la relance
  function showUpdate(title, hint, pct) {
    $('#update-pill b').textContent = title;
    $('#update-text').textContent = hint;
    $('#check-update span').textContent = hint ? `${title} · ${hint}` : title;
    $('#update-pill').style.setProperty('--up', pct == null ? 0 : pct / 100);
  }
  k.onUpdate((u) => {
    if (!updating) return;
    if (u.state === 'downloading') showUpdate('Mise à jour en cours', `${u.percent} %`, u.percent);
    else showUpdate('Installation…', '', 100);
  });
  async function startUpdate() {
    if (updating) return;
    updating = true;
    const btns = [$('#update-pill'), $('#check-update')];
    btns.forEach((b) => { b.disabled = true; });
    showUpdate('Mise à jour en cours', '0 %', 0);
    const r = await k.appUpdate();
    if (r?.restart) { showUpdate('Konvert redémarre…', '', 100); return; }
    updating = false;
    btns.forEach((b) => { b.disabled = false; });
    showUpdate('Mise à jour disponible', '', null);
    checkVersion();
    if (r?.error) {
      toast(r.error, 'err');
      if (r.error.includes('sur GitHub')) k.openLink('https://github.com/Tib688/Konvert/releases/latest');
    }
  }
  $('#update-pill').addEventListener('click', startUpdate);
  $('#check-update').addEventListener('click', async (e) => {
    if (version.newer) return startUpdate();
    const btn = e.currentTarget;
    btn.disabled = true;
    $('span', btn).textContent = 'Recherche…';
    const v = await checkVersion();
    btn.disabled = false;
    if (v.newer) toast(`Nouvelle mise à jour disponible : ${v.latest}`, 'ok');
    else if (v.latest) toast('Tu as la dernière version', 'ok');
    else toast('Impossible de vérifier. Regarde ta connexion internet.', 'err');
  });
  checkVersion();
  // Revérifié toutes les 5 minutes, et au retour dans l'app après 3 minutes
  setInterval(checkVersion, 5 * 60 * 1000);
  window.addEventListener('focus', () => { if (Date.now() - checkedAt > 3 * 60 * 1000) checkVersion(); });
  refreshBackup().then((b) => {
    if (b.startup.error) toast('La sauvegarde automatique n’a pas pu se faire', 'err');
    else if (b.startup.updated) toast(`Konvert ${b.startup.version} est installé. Tes données sont sauvegardées`, 'ok');
  });

  /* ---------- Hall of Fame et Konverto ---------- */
  var W = window.KWardrobe;
  var fameStats = {};
  var fame = W.evaluate({}, {});
  var fameEarned = null; // { id: date }
  var kvLook = { body: 'white', accent: 'orange' };
  var kvViewer = null;
  var kvSlot = 'head';
  var kvNew = [];
  const kvOwned = () => W.owned(fame.done, [...(settingsCache.seasonal || []), ...(settingsCache.weeklyItems || []), ...(settingsCache.streakItems || []), ...(settingsCache.chestItems || []).filter((id) => W.ITEMS[id])]);
  // Skins : ceux d'admin et d'owner suivent le rôle du compte et ne sont jamais annoncés aux autres
  const kvSkins = () => new Set([...(settingsCache.chestItems || []).filter((id) => W.SKINS[id] && !W.SKINS[id].role), ...(settingsCache.extraSkins || []).filter((id) => !W.SKINS[id]),
    // L'owner et les admins ont tous les skins, tant que le compte garde son rôle
    ...(profile.role ? [...Object.keys(W.SKINS).filter((id) => !W.SKINS[id].role), ...(profile.extras || []), 'admin'] : []), ...(profile.role === 'owner' ? ['owner'] : [])]);
  // Le niveau compte les succès et les défis de la semaine réussis
  const withWeekly = (r) => ({ ...r, level: W.levelOf(r.xp + (settingsCache.weeklyXp || 0)) });
  const rarityChip = (r) => `<span class="rarity r-${r}">${W.RARITY[r]?.name || ({ dev: 'Dev Team', owner: 'Owner' }[r] || 'Secret')}</span>`;
  // Konverto en 3D (Three.js) n'est chargé qu'au moment où on en a besoin : l'app démarre plus vite
  let k3d;
  const whenK3D = () => (k3d ||= import('./konverto3d.js').then(async () => { await window.Konverto3D.ready; return window.Konverto3D; }));
  (window.requestIdleCallback || setTimeout)(() => whenK3D(), { timeout: 4000 });

  function fameOnStats(st) {
    fameStats = st || {};
    if (!fameEarned) return; // réglages pas encore chargés
    const r = withWeekly(W.evaluate(fameStats, fameEarned));
    const first = fame.done.length === 0 && r.fresh.length > 2 && !settingsCache.trophiesSeen;
    fame = r;
    handleWeekly(fameStats);
    handleStreak();
    syncSoon();
    if (r.fresh.length) {
      const now = Date.now();
      r.fresh.forEach((t) => (fameEarned[t.id] = now));
      const items = r.fresh.map((t) => t.reward).filter((id) => W.ITEMS[id]);
      kvNew = [...new Set([...kvNew, ...items])];
      settingsCache = { ...settingsCache, trophies: fameEarned, kvNew, trophiesSeen: true };
      k.setSettings({ trophies: fameEarned, kvNew, trophiesSeen: true });
      if (first) toast(`${r.fresh.length} succès débloqués grâce à ce que tu as déjà fait !`, 'ok');
      else r.fresh.forEach((t, i) => setTimeout(() => celebrate(t), i * 1800));
    }
    checkChests();
    updateFameBadges();
    if (currentView === 'fame') renderFame();
    if (currentView === 'konverto') renderWardrobe();
    publishLookSoon();
  }
  function updateFameBadges() {
    $('#kv-new').hidden = !kvNew.length;
    $('#chest-dot').hidden = !chestsLeft();
  }

  /* --- Coffres surprises --- */
  const chestHave = () => new Set([...(settingsCache.chestItems || []), ...kvSkins()]);
  const chestsEarned = () => W.chestsEarned(fameStats, fame.level.level, settingsCache.weeklyWins || 0);
  const chestPool = () => Object.keys(W.inChest).filter((id) => !chestHave().has(id)).length;
  function chestsLeft() {
    const c = settingsCache.chests;
    return c ? Math.max(0, Math.min(chestPool(), chestsEarned() - c.base - c.opened)) : 0;
  }
  let chestsSeen = null;
  function checkChests() {
    // Première fois : ce qu'on a déjà fait dans Konvert donne jusqu'à 5 coffres de bienvenue
    if (!settingsCache.chests) {
      const chests = { base: Math.max(0, chestsEarned() - 5), opened: 0 };
      settingsCache = { ...settingsCache, chests };
      k.setSettings({ chests });
    }
    const left = chestsLeft();
    if (left > (chestsSeen ?? 0)) toast(left === 1 ? 'Un coffre surprise t’attend dans le Hall of Fame' : `${left} coffres surprises t’attendent dans le Hall of Fame`, 'ok');
    chestsSeen = left;
  }
  const CHEST = `<svg viewBox="0 0 160 140" aria-hidden="true">
    <g class="chest-base"><path d="M18 66h124v52a10 10 0 0 1-10 10H28a10 10 0 0 1-10-10z" fill="#252a36"/><path d="M18 66h124v14H18z" fill="#12151c"/><path d="M38 66h14v62H38zM108 66h14v62h-14z" fill="#343b4b"/></g>
    <g class="chest-lid"><path d="M14 66V50a30 30 0 0 1 30-30h72a30 30 0 0 1 30 30v16z" fill="#2f3543"/><path d="M38 21q3-1 6-1h8v46H38zM108 20h8q3 0 6 1v45h-14z" fill="#424a5d"/><path d="M14 58h132v8H14z" fill="#c6f45c"/><rect x="66" y="50" width="28" height="30" rx="7" fill="#c6f45c"/><path d="M76 58v14l12-7z" fill="#0c0e13"/></g>
  </svg>`;
  $('#chest-mini').innerHTML = CHEST;
  function renderChests() {
    const left = chestsLeft();
    const none = !chestPool();
    const n = W.filesToChest(fameStats);
    $('#chest-title').textContent = none ? 'Tu as tout gagné, bravo !' : left > 1 ? `${left} coffres à ouvrir` : left ? 'Un coffre à ouvrir' : 'Coffres surprises';
    $('#chest-sub').textContent = none ? 'Tous les habits et skins des coffres sont dans ta garde-robe'
      : n === 1 ? 'Le prochain arrive avec ton prochain fichier, un nouveau niveau ou une semaine de défis réussie'
        : `Le prochain dans ${n} fichiers, ou avec un nouveau niveau ou une semaine de défis réussie`;
    $('#chest-open').hidden = !left;
    $('#chest-bar').classList.toggle('ready', !!left);
  }
  let chestWon = null, chestBusy = false;
  async function openChest() {
    if (chestBusy || !chestsLeft()) return;
    const id = W.openChest(chestHave());
    if (!id) return;
    chestBusy = true;
    chestWon = id;
    // Enregistré tout de suite : fermer l'app pendant l'ouverture ne fait rien perdre
    const chests = { ...settingsCache.chests, opened: settingsCache.chests.opened + 1 };
    const chestItems = [...(settingsCache.chestItems || []), id];
    kvNew = [...new Set([...kvNew, id])];
    settingsCache = { ...settingsCache, chests, chestItems };
    k.setSettings({ chests, chestItems, kvNew });
    chestsSeen = chestsLeft();
    updateFameBadges();
    renderChests();
    await revealItem(id, W.inChest[id], 'Coffre surprise');
  }
  async function revealItem(id, it, title) {
    $('#chest-kicker').textContent = title;
    const m = $('#chest-modal'), stage = $('#chest-stage');
    m.hidden = false;
    m.classList.remove('leaving');
    stage.className = `chest-stage r-${it.rarity}`;
    $('#chest-box').innerHTML = CHEST;
    $('#chest-img').removeAttribute('src');
    $('#chest-name').textContent = it.name;
    $('#chest-rarity').innerHTML = rarityChip(it.rarity);
    const shown = [$('#chest-won'), $('#chest-again'), $('#chest-wear')];
    shown.forEach((e) => (e.style.visibility = 'hidden'));
    const wait = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900;
    const img = whenK3D().then((K) => K.itemThumb(id, W.slotOf(id), cleanLook(kvLook).accent)).catch(() => '');
    await new Promise((r) => setTimeout(r, wait));
    const src = await img;
    chestBusy = false;
    if (chestWon !== id) return;
    if (src) $('#chest-img').src = src;
    stage.classList.add('open');
    shown.forEach((e) => (e.style.visibility = ''));
    $('#chest-again').hidden = it.rarity === 'extra' || !chestsLeft();
    $('#chest-wear').focus({ preventScroll: true });
  }
  /* --- Objets protégés : l'app ne sait pas lesquels existent ni comment on les ouvre --- */
  let extraBusy = false;
  async function tryExtra(kind, text) {
    if (extraBusy) return;
    extraBusy = true;
    try {
      const look = cleanLook(settingsCache.konvertoLook || {});
      const worn = W.SLOTS.map((s) => s.id).filter((s) => look[s]).sort().map((s) => `${s}:${look[s]}`).join(',');
      const id = await window.KExtra.find([`${kind}|${text}|${worn}`, `${kind}|${text}|${new Date().getHours()}|${worn}`]);
      if (!id || kvSkins().has(id)) return;
      await window.KExtra.open(id);
      const extraSkins = [...(settingsCache.extraSkins || []), id];
      kvNew = [...new Set([...kvNew, id])];
      settingsCache = { ...settingsCache, extraSkins };
      k.setSettings({ extraSkins, kvNew });
      updateFameBadges();
      if (currentView === 'konverto') renderWardrobe();
      if (chestBusy) return;
      closeCmdk();
      chestWon = id;
      chestBusy = true;
      await revealItem(id, W.SKINS[id], 'Tu as trouvé un secret');
    } catch { /* rien à ouvrir */ } finally { extraBusy = false; }
  }
  const tryWords = (t) => {
    const w = fold(t).replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
    if (w.length > 5 && w.length < 60) tryExtra('w', w);
  };
  for (const q of ['#help-q', '#cmdk-q']) $(q).addEventListener('keydown', (e) => e.key === 'Enter' && tryWords(e.target.value), true);
  let turns = '', turnsTimer = 0;
  function addMove(m) {
    turns = (turns + m).slice(-24);
    clearTimeout(turnsTimer);
    turnsTimer = setTimeout(() => {
      const done = turns;
      turns = '';
      if (done.length > 6) tryExtra('g', done);
    }, 1500);
  }
  const closeChest = () => { chestWon = null; closeModal('#chest-modal'); };
  $('#chest-open').addEventListener('click', openChest);
  $('#chest-again').addEventListener('click', openChest);
  $('#chest-close').addEventListener('click', closeChest);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#chest-modal').hidden) closeChest(); });
  $('#chest-wear').addEventListener('click', () => {
    const id = chestWon;
    closeChest();
    if (!id) return;
    kvSlot = W.slotOf(id);
    showView('konverto');
    wear(kvSlot, id);
    renderWardrobe();
  });

  // Petite fête quand un succès tombe
  function celebrate(t, kicker = 'Succès débloqué') {
    const el = document.createElement('div');
    el.className = `trophy-pop r-${t.rarity}`;
    const reward = W.ITEMS[t.reward]?.name || 'Couleur Or';
    el.innerHTML = `<span class="tp-cup">${icon('trophy')}</span><div><em></em><b></b><span></span></div>`;
    $('em', el).textContent = kicker;
    $('b', el).textContent = t.name;
    $('span:last-child', el).innerHTML = `${rarityChip(t.rarity)} `;
    $('span:last-child', el).append(`Récompense : ${reward}`);
    el.addEventListener('click', () => { showView('konverto'); el.remove(); });
    $$('.trophy-pop').forEach((p) => p.remove());
    document.body.append(el);
    setTimeout(() => { el.classList.add('leaving'); setTimeout(() => el.remove(), 250); }, 5200);
    kvViewer?.react('celebrate');
  }

  /* --- Défis de la semaine --- */
  var weeklyReady = false;
  function weeklyState(st) {
    const wk = W.weekly();
    let ws = settingsCache.weekly;
    // Nouvelle semaine : on note où en sont les compteurs pour compter à partir de là
    if (!ws || ws.key !== wk.key) {
      ws = { key: wk.key, base: W.baseOf(st || {}), done: {}, won: false };
      if (!weeklyReady) return { wk, ws }; // statistiques pas encore chargées : rien d'enregistré
      settingsCache = { ...settingsCache, weekly: ws };
      k.setSettings({ weekly: ws });
    }
    return { wk, ws };
  }
  function handleWeekly(st) {
    if (!fameEarned) return;
    weeklyReady = true;
    const { wk, ws } = weeklyState(st);
    const fresh = wk.challenges.filter((c) => !ws.done[c.id] && c.value(st, ws.base, wk.start) >= c.goal);
    if (!fresh.length) return;
    const now = Date.now();
    fresh.forEach((c) => (ws.done[c.id] = now));
    let weeklyXp = (settingsCache.weeklyXp || 0) + fresh.length * W.WEEKLY_XP;
    let weeklyItems = settingsCache.weeklyItems || [];
    const allDone = !ws.won && wk.challenges.every((c) => ws.done[c.id]);
    if (allDone) {
      ws.won = true;
      weeklyItems = [...new Set([...weeklyItems, wk.item])];
      kvNew = [...new Set([...kvNew, wk.item])];
    }
    const weeklyWins = (settingsCache.weeklyWins || 0) + (allDone ? 1 : 0);
    settingsCache = { ...settingsCache, weekly: ws, weeklyXp, weeklyItems, weeklyWins };
    k.setSettings({ weekly: ws, weeklyXp, weeklyItems, weeklyWins, kvNew });
    fame = withWeekly(fame);
    if (allDone) setTimeout(() => celebrate({ name: 'Les 3 défis de la semaine', rarity: 'epic', reward: wk.item }, 'Semaine réussie !'), 400);
    else fresh.forEach((c, i) => setTimeout(() => toast(`Défi de la semaine réussi : ${c.desc} · +${W.WEEKLY_XP} XP`, 'ok'), i * 1500));
    kvViewer?.react('joy');
  }
  /* --- Série de jours : ouvrir Konvert suffit à garder la flamme --- */
  function markToday() {
    if (fameEarned && !document.hidden && !(fameStats.days || []).includes(W.isoDay(new Date()))) k.statBump('day');
  }
  window.addEventListener('focus', markToday);
  document.addEventListener('visibilitychange', markToday);
  setInterval(markToday, 5 * 60e3);
  let streakTimer = 0;
  function handleStreak() {
    // Pas pendant le lancement : la progression des autres appareils arrive juste après
    clearTimeout(streakTimer);
    streakTimer = setTimeout(() => {
      markToday();
      handleSeason();
      const s = W.streakOf(fameStats.days);
      const today = W.isoDay(new Date());
      if (!s.today) return;
      const got = W.STREAK.filter((r) => s.n >= r.days && !(settingsCache.streakItems || []).includes(r.item)).map((r) => r.item);
      if (got.length) {
        const streakItems = [...(settingsCache.streakItems || []), ...got];
        kvNew = [...new Set([...kvNew, ...got])];
        settingsCache = { ...settingsCache, streakItems, streakSaid: today };
        k.setSettings({ streakItems, kvNew, streakSaid: today });
        const item = got.at(-1);
        celebrate({ name: `${s.n} jours d’affilée`, rarity: W.ITEMS[item].rarity, reward: item }, 'Konverto garde ta flamme');
        updateFameBadges();
        syncSoon();
      } else if (s.n > 1 && settingsCache.streakSaid !== today) {
        settingsCache = { ...settingsCache, streakSaid: today };
        k.setSettings({ streakSaid: today });
        toast(`${s.n} jours d’affilée ! Konverto garde ta flamme`, 'ok');
      }
      if (currentView === 'fame') renderStreak();
    }, 1500);
  }
  /* --- Saisons : l'habit du mois, et celui de l'événement en cours. Une fois gagnés, ils restent. --- */
  function handleSeason() {
    const had = settingsCache.seasonal || [];
    const got = W.seasonal(fameStats.days).filter((id) => !had.includes(id));
    if (!got.length) return;
    const seasonal = [...had, ...got];
    kvNew = [...new Set([...kvNew, ...got])];
    settingsCache = { ...settingsCache, seasonal };
    k.setSettings({ seasonal, kvNew });
    const won = got.find((id) => W.ITEMS[id].event);
    if (won) celebrate({ name: W.event().name, rarity: W.ITEMS[won].rarity, reward: won }, 'Habit de saison gagné');
    updateFameBadges();
    syncSoon();
    if (currentView === 'fame') renderSeason();
  }
  function renderSeason() {
    const e = W.event();
    const known = kvOwned().has(e.item);
    const n = e.on ? W.eventDays(fameStats.days, e) : 0;
    const wait = Math.ceil((e.starts - Date.now()) / 864e5);
    $('#season-title').textContent = e.on ? e.name : 'Habit de saison';
    $('#season-sub').textContent = !e.on ? `${KV.t(e.name)} : ${KV.t(wait > 1 ? `dans ${wait} jours` : 'demain')}`
      : known ? 'Gagné ! Il est dans ta garde-robe'
        : `Ouvre Konvert ${e.days} jours différents pour gagner l’habit. Fin dans ${timeLeft(e.ends - Date.now())}`;
    $('#season-days').hidden = !e.on;
    $('#season-days').replaceChildren(...Array.from({ length: e.days }, (_, i) => {
      const li = document.createElement('li');
      if (i < n || known) { li.className = 'on'; li.innerHTML = icon('check', 'ic'); } else li.textContent = i + 1;
      return li;
    }));
    $('#season-q').hidden = known;
    $('#season-img').hidden = !known;
    if (known) whenK3D().then((K) => K.itemThumb(e.item, W.ITEMS[e.item].slot, cleanLook(kvLook).accent)).then((src) => { $('#season-img').src = src; });
  }
  function renderStreak() {
    const s = W.streakOf(fameStats.days);
    $('#streak').classList.toggle('on', s.today);
    $('#streak-n').textContent = s.n;
    $('#streak-title').textContent = s.n > 1 ? `${s.n} jours d’affilée` : s.n ? 'Premier jour de ta série' : 'Série de jours';
    const left = s.next && s.next.days - s.n;
    $('#streak-sub').textContent = !s.next ? 'Tu as gagné tous les habits de feu. Konverto garde ta flamme !'
      : left === 1 ? 'Reviens demain : un nouvel habit t’attend' : `Ouvre Konvert chaque jour : un nouvel habit dans ${left} jours`;
    $('#streak-week').replaceChildren(...s.week.map((d, i) => {
      const li = document.createElement('li');
      li.className = `${d.on ? 'on' : ''}${i === 6 ? ' now' : ''}`;
      li.innerHTML = `<i>${d.on ? icon('check', 'ic') : ''}</i><span translate="no"></span>`;
      const [y, m, day] = d.day.split('-').map(Number);
      $('span', li).textContent = new Date(y, m - 1, day).toLocaleDateString(KV_LOCALE, { weekday: 'narrow' });
      return li;
    }));
  }
  function timeLeft(ms) {
    const h = Math.max(0, Math.floor(ms / 36e5));
    const d = Math.floor(h / 24);
    return d >= 1 ? `${d} j ${h % 24} h` : h >= 1 ? `${h} h` : 'moins d’une heure';
  }
  function renderWeekly() {
    const { wk, ws } = weeklyState(fameStats);
    const item = W.ITEMS[wk.item];
    const doneN = wk.challenges.filter((c) => ws.done[c.id]).length;
    $('#wk-left').textContent = `Nouveaux défis dans ${timeLeft(wk.ends - Date.now())}`;
    // Un habit pas encore gagné reste une surprise : ni son nom, ni son image
    const known = kvOwned().has(wk.item);
    $('#wk-prize-name').textContent = known ? item.name : 'Habit mystère';
    $('#wk-prize-state').textContent = ws.won ? 'Gagné ! Il est dans ta garde-robe' : `Réussis les 3 défis · ${doneN} / 3`;
    $('#fame-weekly').classList.toggle('won', !!ws.won);
    $('#wk-prize').classList.toggle('mystery', !known);
    if (known) whenK3D().then((K) => K.itemThumb(wk.item, item.slot, cleanLook(kvLook).accent)).then((src) => { $('#wk-prize-img').src = src; });
    else $('#wk-prize-img').removeAttribute('src');
    $('#wk-prize').onclick = () => { if (known) kvSlot = item.slot; showView('konverto'); };
    $('#wk-list').replaceChildren(...wk.challenges.map((c, i) => {
      const ok = !!ws.done[c.id];
      const val = ok ? c.goal : Math.min(c.goal, c.value(fameStats, ws.base, wk.start));
      const li = document.createElement('li');
      li.className = `weekly-item${ok ? ' done' : ''}`;
      li.innerHTML = `<span class="weekly-ic">${icon(ok ? 'check' : c.icon)}</span>
        <div class="weekly-body"><b></b><div class="weekly-prog"><div class="xp-bar sm"><i></i></div><span class="num"></span></div></div>
        <span class="weekly-xp">${ok ? 'Réussi' : `+${W.WEEKLY_XP} XP`}</span>`;
      $('b', li).textContent = c.desc;
      $('.weekly-prog i', li).style.transform = `scaleX(${val / c.goal})`;
      $('.weekly-prog span', li).textContent = `${val} / ${c.goal}`;
      li.title = ['Facile', 'Moyen', 'Difficile'][i];
      return li;
    }));
  }

  /* --- Page Hall of Fame --- */
  let fameFilter = 'all';
  $$('.fame-filters .chip-tab').forEach((b) => b.addEventListener('click', () => {
    fameFilter = b.dataset.ff;
    $$('.fame-filters .chip-tab').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderFame();
  }));
  function renderFame() {
    renderWeekly();
    renderChests();
    renderStreak();
    renderSeason();
    const lv = fame.level;
    $('#fame-lv').textContent = lv.level;
    $('#fame-ring').style.setProperty('--p', `${Math.round(lv.pct * 100)}%`);
    $('#fame-xp').textContent = `${lv.xp} XP`;
    $('#fame-xpbar').style.transform = `scaleX(${lv.pct})`;
    $('#fame-next').textContent = lv.next ? `Encore ${lv.next - lv.xp} XP pour le niveau ${lv.level + 1}` : 'Niveau maximum, bravo !';
    $('#fame-rarities').replaceChildren(...Object.keys(W.RARITY).map((r) => {
      const all = W.TROPHIES.filter((t) => t.rarity === r);
      const got = all.filter((t) => fame.done.includes(t.id)).length;
      const d = document.createElement('div');
      d.className = `fame-rar r-${r}`;
      d.innerHTML = `<span class="rarity r-${r}">${W.RARITY[r].name}</span><b class="num">${got} / ${all.length}</b><em>+${W.RARITY[r].xp} XP chacun</em>`;
      return d;
    }), Object.assign(document.createElement('div'), { className: 'fame-rar total', innerHTML: `<span>Succès</span><b class="num">${fame.done.length} / ${W.TROPHIES.length}</b><em>réussis</em>` }));
    const list = W.TROPHIES.filter((t) => fameFilter === 'all' || (fameFilter === 'done') === fame.done.includes(t.id))
      .sort((a, b) => (fameFilter === 'all' ? 0 : 0) || (fame.done.includes(b.id) - fame.done.includes(a.id)) * (fameFilter === 'all' ? 0 : 1));
    $('#fame-grid').replaceChildren(...list.map((t, i) => {
      const ok = fame.done.includes(t.id);
      const val = Math.min(t.goal, t.value(fameStats, fame.done));
      const li = document.createElement('li');
      li.className = `trophy r-${t.rarity}${ok ? ' done' : ''}`;
      li.style.setProperty('--i', Math.min(i, 12));
      const item = W.ITEMS[t.reward];
      li.innerHTML = `<div class="trophy-ic">${icon(ok ? t.icon : 'lock')}</div>
        <div class="trophy-body"><div class="trophy-top"><b></b>${rarityChip(t.rarity)}</div><p></p>
        <div class="trophy-prog"><div class="xp-bar sm"><i></i></div><span class="num"></span></div>
        <button class="trophy-reward" type="button">${icon('ghost', 'ic sm')}<span></span></button></div>`;
      $('b', li).textContent = t.name;
      $('p', li).textContent = t.desc;
      $('.trophy-prog i', li).style.transform = `scaleX(${val / t.goal})`;
      $('.trophy-prog span', li).textContent = ok ? `Réussi le ${new Date(fameEarned[t.id] || Date.now()).toLocaleDateString(KV_LOCALE)}` : `${val} / ${t.goal}`;
      $('.trophy-reward span', li).textContent = !ok ? 'Récompense surprise' : item ? item.name : 'Konverto en or';
      $('.trophy-reward', li).addEventListener('click', () => {
        if (ok) kvSlot = item ? item.slot : 'colors';
        showView('konverto');
      });
      return li;
    }));
  }

  /* --- Page Konverto --- */
  const PRAISE = ['Oh, c’est joli ça !', 'Trop classe !', 'Je me sens tout beau.', 'J’adore !', 'Ça me va bien, non ?', 'Wouah, quel style !'];
  const PRAISE_R = { epic: ['Épique ! Je suis un héros !', 'Regarde-moi ça, c’est épique !'], mythic: ['Waouh… je brille !', 'Mythique ! Personne n’a ça !'], extra: ['Chut… c’est notre secret !'] };
  const TICKLE = ['Hihi, ça chatouille !', 'Hé ! Arrête, hihi !', 'Encore !', 'Coucou toi !'];
  let bubbleTimer = 0;
  function say(text) {
    const b = $('#kv-bubble');
    b.textContent = text;
    b.hidden = false;
    b.classList.remove('pop');
    void b.offsetWidth;
    b.classList.add('pop');
    kvViewer?.react('talk');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => (b.hidden = true), 2600);
  }
  // Un canvas dont le contexte 3D a été libéré ne peut plus resservir : on en met un neuf à sa place
  function freshCanvas(sel) {
    const old = $(sel);
    const c = old.cloneNode(false);
    old.replaceWith(c);
    return c;
  }
  function cleanLook(l) {
    const owned = kvOwned();
    const out = { body: 'white', accent: 'orange' };
    W.SLOTS.forEach((s) => { if (l[s.id] && owned.has(l[s.id]) && W.ITEMS[l[s.id]].slot === s.id) out[s.id] = l[s.id]; });
    const lv = fame.level.level;
    const b = W.BODY.find((c) => c.id === l.body);
    if (b && (b.trophy ? fame.done.includes(b.trophy) : lv >= b.level)) out.body = b.id;
    const a = W.ACCENT.find((c) => c.id === l.accent);
    if (a && lv >= a.level) out.accent = a.id;
    if (kvSkins().has(l.skin)) out.skin = l.skin;
    return W.compatible(out);
  }
  async function openKonverto() {
    kvLook = cleanLook(settingsCache.konvertoLook || {});
    $('#kv-owner').textContent = profile.handle ? `Konverto de @${profile.handle}` : 'Mon Konverto';
    $('#kv-lv').textContent = `Niv. ${fame.level.level}`;
    renderWardrobe();
    const K = await whenK3D();
    if (currentView !== 'konverto' || kvViewer) return;
    kvViewer = K.createKonverto(freshCanvas('#kv-canvas'), { look: kvLook });
    $('#kv-canvas').onpointerdown = (e) => { tickleX = e.clientX; tickleY = e.clientY; };
    $('#kv-canvas').onpointerup = onTickle;
    setTimeout(() => say(kvNew.length ? 'J’ai de nouveaux habits ! On essaie ?' : 'Coucou ! On s’habille ?'), 500);
    kvViewer.react('wave');
  }
  let tickleAt = 0, tickleX = 0, tickleY = 0;
  function onTickle(e) {
    if (Math.hypot(e.clientX - tickleX, e.clientY - tickleY) <= 6) addMove('T');
    // Un clic sans glisser chatouille (le module le fait sautiller, ici il parle)
    if (Math.hypot(e.clientX - tickleX, e.clientY - tickleY) > 6 || Date.now() - tickleAt < 700) return;
    tickleAt = Date.now();
    say(TICKLE[Math.floor(Math.random() * TICKLE.length)]);
  }
  function closeKonverto() {
    if (!kvViewer) return;
    kvViewer.dispose();
    kvViewer = null;
  }
  $('#kv-left').addEventListener('click', () => { kvViewer?.turn(-0.12); addMove('L'); });
  $('#kv-right').addEventListener('click', () => { kvViewer?.turn(0.12); addMove('R'); });

  const rank = (it) => (W.RARITY[it.rarity] ? Object.keys(W.RARITY).indexOf(it.rarity) : ({ dev: 10, owner: 11 }[it.rarity] || 9));
  function renderWardrobe() {
    const owned = kvOwned();
    const total = Object.keys(W.ITEMS).length;
    $('#kv-count').textContent = `${[...owned].length} / ${total} habits`;
    $('#kv-lv').textContent = `Niv. ${fame.level.level}`;
    const tabs = [...W.SLOTS, { id: 'skin', name: 'Skins' }, { id: 'colors', name: 'Couleurs' }];
    $('#kv-slots').replaceChildren(...tabs.map((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'kv-slot';
      b.setAttribute('aria-pressed', String(s.id === kvSlot));
      b.textContent = s.name;
      const fresh = kvNew.some((id) => W.slotOf(id) === s.id);
      if (fresh) b.insertAdjacentHTML('beforeend', '<span class="nav-dot"></span>');
      b.addEventListener('click', () => { kvSlot = s.id; renderWardrobe(); });
      return b;
    }));
    const box = $('#kv-items');
    if (kvSlot === 'colors') return renderColors(box);
    const skins = kvSkins();
    const shut = [...skins].filter((id) => !W.SKINS[id]);
    if (shut.length && kvSlot === 'skin') Promise.all(shut.map((id) => window.KExtra.open(id))).then(() => kvSlot === 'skin' && renderWardrobe(), () => { /* fichier absent */ });
    const has = (id) => (kvSlot === 'skin' ? skins : owned).has(id);
    const inSlot = kvSlot === 'skin' ? Object.entries(W.SKINS).filter(([id, it]) => !it.role || skins.has(id)) : Object.entries(W.ITEMS).filter(([, it]) => it.slot === kvSlot);
    const hidden = inSlot.filter(([id]) => !has(id)).length;
    const items = inSlot.filter(([id]) => has(id))
      .sort(([, x], [, y]) => rank(x) - rank(y));
    const none = document.createElement('button');
    none.type = 'button';
    none.className = 'kv-item none';
    none.setAttribute('aria-pressed', String(!kvLook[kvSlot]));
    none.innerHTML = `<div class="kv-thumb">${icon('x', 'ic lg')}</div><b>Rien</b><span>Retirer</span>`;
    none.addEventListener('click', () => wear(kvSlot, null));
    box.replaceChildren(none, ...items.map(([id, it]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `kv-item r-${it.rarity}`;
      b.setAttribute('aria-pressed', String(kvLook[kvSlot] === id));
      b.innerHTML = `<div class="kv-thumb"><img alt="" /></div><b></b>${rarityChip(it.rarity)}${kvNew.includes(id) ? '<span class="kv-new">Nouveau</span>' : ''}`;
      $('b', b).textContent = it.name;
      whenK3D().then((K) => K.itemThumb(id, it.slot || 'skin', kvLook.accent)).then((src) => { $('img', b).src = src; });
      b.addEventListener('click', () => wear(kvSlot, kvLook[kvSlot] === id ? null : id));
      return b;
    }), ...(hidden ? [mysteryItem(hidden)] : []));
    // Les nouveautés de cette case ont été vues
    const seen = kvNew.filter((id) => W.slotOf(id) === kvSlot);
    if (seen.length) {
      kvNew = kvNew.filter((id) => !seen.includes(id));
      k.setSettings({ kvNew });
      updateFameBadges();
    }
  }
  // Les habits pas encore gagnés : une seule case avec leur nombre, rien dedans ne dit lesquels
  function mysteryItem(count) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'kv-item locked';
    b.innerHTML = '<div class="kv-thumb"><i aria-hidden="true">?</i></div><b>À découvrir</b><span class="num"></span>';
    $('span', b).textContent = `+${count}`;
    b.addEventListener('click', () => {
      kvViewer?.react('talk');
      say('Surprise ! Ouvre des coffres et réussis des succès pour le découvrir.');
    });
    return b;
  }
  function renderColors(box) {
    const lv = fame.level.level;
    const sw = (list, key, palette) => {
      const row = document.createElement('div');
      row.className = 'kv-colors';
      row.innerHTML = `<h3>${key === 'body' ? 'Couleur du corps' : 'Antenne et oreilles'}</h3><div class="kv-swatches"></div>`;
      $('.kv-swatches', row).append(...list.map((c) => {
        const ok = c.trophy ? fame.done.includes(c.trophy) : lv >= c.level;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `kv-swatch${ok ? '' : ' locked'}`;
        b.setAttribute('aria-pressed', String(kvLook[key] === c.id));
        b.title = ok ? c.name : c.trophy ? 'Succès « Hall of Fame »' : `Niveau ${c.level}`;
        if (ok) b.style.setProperty('--sw', `#${palette[c.id].toString(16).padStart(6, '0')}`);
        b.innerHTML = `<i>${ok ? '' : '?'}</i><span></span>`;
        $('span', b).textContent = ok ? c.name : c.trophy ? 'Tous les succès' : `Niv. ${c.level}`;
        b.addEventListener('click', () => {
          if (!ok) { kvViewer?.react('sad'); say(c.trophy ? 'Celle-là, il faut tous les succès !' : `Monte au niveau ${c.level} pour celle-là !`); return; }
          wear(key, c.id);
        });
        return b;
      }));
      return row;
    };
    // Si on a changé d'onglet entre-temps, on n'écrase pas la liste des habits
    whenK3D().then((K) => kvSlot === 'colors' && box.replaceChildren(sw(W.BODY, 'body', K.BODY_COLORS), sw(W.ACCENT, 'accent', K.ACCENT_COLORS)));
  }
  function wear(slot, id) {
    const before = kvLook[slot] || null;
    if (before === id) return;
    kvLook = { ...kvLook };
    if (id) kvLook[slot] = id; else delete kvLook[slot];
    kvLook = W.compatible(kvLook, slot);
    if (slot === 'body' || slot === 'accent') delete kvLook.skin; // choisir une couleur enlève le skin
    settingsCache = { ...settingsCache, konvertoLook: kvLook, lookAt: Date.now() };
    k.setSettings({ konvertoLook: kvLook, lookAt: settingsCache.lookAt });
    kvViewer?.setLook(kvLook, { celebrate: !!id });
    if (id) {
      const r = (slot === 'skin' ? W.SKINS[id] : W.ITEMS[id])?.rarity;
      const pool = PRAISE_R[r === 'dev' || r === 'owner' ? 'mythic' : r] || PRAISE;
      say(pool[Math.floor(Math.random() * pool.length)]);
      k.statBump('outfits');
    } else say('Hop, au naturel !');
    renderWardrobe();
    publishLookSoon();
    hello();
  }

  /* --- Partager --- */
  async function shareCard() {
    const K = await whenK3D();
    const shot = await (kvViewer ? kvViewer.snapshot(900) : K.renderLook(kvLook, 900));
    const img = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = shot; });
    const c = document.createElement('canvas');
    c.width = 1080;
    c.height = 1350;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 1080, 1350);
    bg.addColorStop(0, '#1c1f2e');
    bg.addColorStop(1, '#0d0e14');
    g.fillStyle = bg;
    g.fillRect(0, 0, 1080, 1350);
    const spot = g.createRadialGradient(540, 620, 40, 540, 620, 520);
    spot.addColorStop(0, 'rgba(164,140,255,0.35)');
    spot.addColorStop(1, 'rgba(164,140,255,0)');
    g.fillStyle = spot;
    g.fillRect(0, 0, 1080, 1350);
    g.drawImage(img, 90, 150, 900, 900);
    g.textAlign = 'center';
    g.fillStyle = '#ffffff';
    g.font = '700 64px system-ui, -apple-system, Segoe UI, sans-serif';
    g.fillText(profile.handle ? `Le Konverto de @${profile.handle}` : 'Mon Konverto', 540, 1140);
    g.fillStyle = 'rgba(255,255,255,0.65)';
    g.font = '500 38px system-ui, -apple-system, Segoe UI, sans-serif';
    g.fillText(`Niveau ${fame.level.level} · ${fame.done.length} succès · ${[...kvOwned()].length} habits`, 540, 1200);
    g.fillStyle = 'rgba(255,255,255,0.4)';
    g.font = '600 30px system-ui, -apple-system, Segoe UI, sans-serif';
    g.fillText('Konvert · gratuit, sans pub', 540, 1290);
    return c.toDataURL('image/png');
  }
  let shareUrl = '';
  $('#kv-share').addEventListener('click', async () => {
    shareUrl = await shareCard();
    $('#kvs-img').src = shareUrl;
    $('#kvs-note').textContent = profile.handle ? 'Les autres peuvent aussi le voir depuis leur profil, en cherchant ton pseudo.' : 'Crée un compte pour que les autres puissent le voir depuis leur profil.';
    const m = $('#kv-share-modal');
    m.hidden = false;
    m.classList.remove('leaving');
    kvViewer?.react('joy');
    say('Montre-moi à tout le monde !');
    publishLookSoon(0);
  });
  const closeModal = (id) => {
    const m = $(id);
    if (m.hidden) return;
    m.classList.add('leaving');
    setTimeout(() => { if (!m.classList.contains('leaving')) return; m.hidden = true; m.classList.remove('leaving'); }, 150); // rouverte entre-temps : elle reste
  };
  $('#kvs-close').addEventListener('click', () => closeModal('#kv-share-modal'));
  $('#kvs-copy').addEventListener('click', async () => {
    try {
      const blob = await (await fetch(shareUrl)).blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('Image copiée : colle-la où tu veux', 'ok');
      k.statBump('shares');
    } catch {
      toast('Impossible de copier l’image. Utilise « Enregistrer ».', 'err');
    }
  });
  $('#kvs-save').addEventListener('click', async () => {
    const r = await k.konvertoSave(shareUrl);
    if (r.error) return toast(r.error, 'err');
    if (r.path) { toast('Image enregistrée', 'ok'); k.statBump('shares'); }
  });

  // Ton Konverto, visible des autres (si tu as un compte)
  function publishLookSoon(delay = 4000) {
    if (profile.handle) syncSoon(delay);
  }
  // Toujours après la synchro : sinon la tenue de cet ordinateur remplaçait celle choisie depuis sur le téléphone
  let shownLook = '';
  async function publishLook() {
    const me = account.user?.uid;
    if (!me || !profile.handle) return;
    const d = { look: kvLook, level: fame.level.level, trophies: fame.done.length };
    hello();
    const text = JSON.stringify([me, profile.handle, d]);
    if (text !== shownLook) {
      const r = await k.konvertoPublish(d);
      if (!r?.ok) return; // à la prochaine synchro
      shownLook = text;
    }
    dressGroups();
    sendFace(me, d);
  }
  // Téléphone : l'accueil montre mon Konverto dans sa tenue. L'image est gardée : la 3D ne se charge que s'il a changé
  let helloBusy = false;
  async function hello() {
    if (helloBusy || !matchMedia('(max-width: 640px)').matches) return;
    const img = $('#hello img');
    const look = cleanLook(settingsCache.konvertoLook || {});
    const key = JSON.stringify(look);
    if (key === JSON.stringify({ body: 'white', accent: 'orange' })) { img.src = 'img/hello.webp'; return; }
    let had = null;
    try { had = JSON.parse(localStorage.getItem('kv-hello')); } catch { /* refaite */ }
    if (had?.key === key) { img.src = had.src; return; }
    helloBusy = true;
    try {
      img.src = await whenK3D().then((K) => K.renderLook(look, 480));
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: 480, height: 480 });
      c.getContext('2d').drawImage(img, 0, 0);
      localStorage.setItem('kv-hello', JSON.stringify({ key, src: c.toDataURL('image/webp', 0.86) }));
    } catch { /* il reste comme il était */ } finally { helloBusy = false; }
  }
  setTimeout(hello, 2500);
  // Pour /konverto sur Discord : l'image de mon Konverto, seulement si mon compte est relié à Discord.
  // Une fois par jour, ou dès qu'il change : le bot met aussi mon rôle de niveau à jour à ce moment-là
  let faceLinked = null;
  let faceBusy = false;
  async function sendFace(me, d) {
    const text = JSON.stringify([me, d, new Date().toDateString()]);
    if (faceBusy || faceLinked === false || localStorage.konvertFace === text) return;
    faceBusy = true;
    try {
      if (faceLinked === null) {
        const r = await k.konvertoFace();
        if (typeof r?.linked !== 'boolean') return; // à la prochaine synchro
        faceLinked = r.linked;
      }
      if (!faceLinked) return;
      const r = await k.konvertoFace(await whenK3D().then((K) => K.renderLook(d.look, 480)));
      if (r?.linked) localStorage.konvertFace = text;
    } catch { /* à la prochaine synchro */ } finally { faceBusy = false; }
  }
  // Discord vient d'être relié ou retiré
  function newFace() {
    faceLinked = null;
    localStorage.removeItem('konvertFace');
    publishLookSoon(500);
  }
  // Dans un groupe, tout le monde n'est pas ami : ma tenue y est notée aussi
  const dressed = new Map();
  function dressGroups() {
    const me = account.user?.uid;
    if (!me || !shownLook) return;
    const look = JSON.stringify(kvLook);
    for (const g of friends.groups) {
      const id = `${me}/${g.id}`;
      if (dressed.get(id) === look) continue;
      dressed.set(id, look);
      if (g.looks?.[me] !== look) k.groupLook(g.id, look).then((r) => { if (r?.error) dressed.delete(id); });
    }
  }

  /* --- La même progression sur le téléphone et l'ordinateur --- */
  const SAVED = ['trophies', 'chests', 'chestItems', 'seasonal', 'weekly', 'weeklyXp', 'weeklyItems', 'weeklyWins', 'streakItems', 'extraSkins', 'lookAt'];
  let syncTimer = 0;
  let syncing = null;
  function syncSoon(delay = 6000) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, delay);
  }
  async function progressHere() {
    const out = { stats: await k.stats() };
    for (const key of SAVED) if (settingsCache[key] !== undefined) out[key] = settingsCache[key];
    if (fameEarned) out.trophies = fameEarned;
    if (settingsCache.konvertoLook) out.look = settingsCache.konvertoLook;
    return out;
  }
  function syncNow() {
    if (!profile.handle || !fameEarned) return null;
    return (syncing ||= doSync().catch(() => null).finally(() => { syncing = null; }));
  }
  async function doSync() {
    const P = window.KProgress;
    const s = await k.getSettings();
    // Ce que le téléphone peut voir et changer de cet ordinateur
    const pc = JSON.stringify({ parallel: String(s.parallel || 2), rateLimit: s.rateLimit || '', nameTemplate: s.nameTemplate || 'title-id', version: s.appVersion || '' });
    let owner = '';
    let last = null;
    await P.sync({
      read: progressHere,
      seen: () => (s.synced?.uid && s.synced.uid === owner ? s.synced.data : null),
      get: async () => {
        const r = await k.saveGet();
        if (r.error) throw new Error(r.error);
        owner = r.uid;
        last = r;
        let data = null;
        try { data = JSON.parse(r.data || 'null'); } catch { /* illisible : remplacé */ }
        // La version de l'ordinateur a changé : on écrit même si la progression est la même
        return { data, time: r.time };
      },
      put: async (all, time) => {
        const r = await k.savePut(JSON.stringify(all), pc, time || null);
        if (r?.error) throw new Error(r.error);
        if (r === true) last.pc = pc;
        return r === true;
      },
      apply: async (m, all) => {
        const now = await k.stats();
        const more = { formats: {}, days: m.stats.days };
        for (const c of P.COUNT) if (m.stats[c] > (now[c] || 0)) more[c] = m.stats[c] - (now[c] || 0);
        for (const f of Object.keys(m.stats.formats)) if (m.stats.formats[f] > (now.formats?.[f] || 0)) more.formats[f] = m.stats.formats[f] - (now.formats?.[f] || 0);
        const had = new Set([...kvOwned(), ...kvSkins()]);
        const { stats, look, ...rest } = m;
        if (!settingsCache.konvertoLook || (m.lookAt || 0) > (settingsCache.lookAt || 0)) { if (look) { rest.konvertoLook = look; kvLook = cleanLook(look); } }
        fameEarned = { ...m.trophies };
        settingsCache = { ...settingsCache, ...rest };
        const fresh = [...kvOwned(), ...kvSkins()].filter((id) => !had.has(id) && [...m.chestItems, ...m.weeklyItems, ...m.streakItems, ...m.extraSkins].includes(id));
        if (fresh.length) kvNew = [...new Set([...kvNew, ...fresh])];
        await k.setSettings({ ...rest, kvNew, saveOwner: owner, synced: { uid: owner, data: all } });
        chestsSeen = chestsLeft(); // ouverts ou gagnés ailleurs : pas d'annonce
        if (Object.keys(more.formats).length || P.COUNT.some((c) => more[c]) || String(m.stats.days) !== String([...(now.days || [])].sort())) await k.statsAdd(more);
        else { fame = withWeekly(W.evaluate(fameStats, fameEarned)); if (currentView === 'fame') renderFame(); }
        if (rest.konvertoLook && kvViewer) { kvLook = cleanLook(look); kvViewer.setLook(kvLook, { celebrate: false }); renderWardrobe(); }
      },
    });
    await publishLook();
    if (last && last.pc !== pc && last.data) { const g = await k.saveGet(); if (!g.error && g.data) await k.savePut(g.data, pc, g.time); }
  }
  setTimeout(syncNow, 9000);
  setInterval(syncNow, 10 * 60e3);
  window.addEventListener('focus', () => { syncSoon(3000); refreshMe(); });

  /* --- Le profil d'un ami --- */
  // Ses amis sont à l'écran : on redemande plus souvent s'ils ont changé
  const near = () => currentView === 'friends' && !document.hidden;
  // Leur photo : gardée une minute (dix en arrière-plan), puis relue en fond. '' quand ils n'en ont pas.
  const photos = new Map();
  function photoOf(uid) {
    if (uid === account.user?.uid) return profile.avatar || '';
    const p = photos.get(uid) || { src: undefined, at: 0, wait: null };
    photos.set(uid, p);
    if (Date.now() - p.at > (near() ? 6e4 : 6e5) && !p.wait) p.wait = k.friendsProfile(uid).then((r) => {
      const was = p.src;
      if (r && !r.error) p.src = r.avatar || '';
      else p.src ??= '';
      if (was !== undefined && was !== p.src) setTimeout(() => repaint(uid));
    }, () => { p.src ??= ''; }).finally(() => { p.at = Date.now(); p.wait = null; });
    return p.src ?? p.wait.then(() => p.src);
  }
  // Remplit une image avec la photo de profil, ou le Konverto pour ceux qui n'en ont pas
  async function portrait(img, uid, look, px) {
    img.face = { uid, look, px };
    const p = photoOf(uid);
    const src = typeof p === 'string' ? p : await p;
    img.classList.toggle('photo', !!src);
    img.src = src || await whenK3D().then((K) => K.renderLook({ body: 'white', accent: 'orange', ...(look || {}) }, px));
  }
  // Quelqu'un a changé de photo ou de tenue : partout où on le voit, sans attendre
  function repaint(uid) {
    faces.delete(uid);
    for (const i of document.images) if (i.face?.uid === uid) portrait(i, uid, lookOf(uid) || i.face.look, i.face.px).catch(() => { /* sans image */ });
  }
  // Mon profil, s'il a changé sur un autre appareil
  let meAt = 0;
  async function refreshMe() {
    if (!signedIn() || Date.now() - meAt < 6e4) return;
    meAt = Date.now();
    const was = profile;
    const r = await k.accountRefresh();
    if (!r || r.error || !r.user || r.needsProfile || profile !== was) return;
    account = r;
    const next = { ...profile, ...r.profile };
    if (JSON.stringify(next) === JSON.stringify(profile)) return;
    profile = next;
    renderProfile();
    repaint(account.user.uid);
  }
  let otherViewer = null;
  let shown = null;
  async function showProfile(f) {
    shown = f;
    const since = f.since ? new Date(f.since).toLocaleDateString(KV_LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    $('#kvv-kicker').textContent = f.look ? `Niveau ${f.level} · ${f.trophies} succès` : 'Konverto pas encore habillé';
    $('#kvv-title').textContent = `@${f.pseudo}`;
    $('#pf-name').textContent = '';
    $('#pf-bio').textContent = '';
    $('#pf-photo').hidden = true;
    for (const id of ['#pf-remove', '#pf-block']) $(id).classList.remove('sure');
    const m = $('#kv-view-modal');
    m.hidden = false;
    m.classList.remove('leaving');
    k.friendsProfile(f.uid).then((p) => {
      if (shown !== f || !p || p.error) return;
      $('#pf-name').textContent = p.name || '';
      $('#pf-bio').textContent = p.bio || (since ? KV.t(`Ami depuis le ${since}`) : '');
      if (p.avatar) $('#pf-photo img').src = p.avatar;
      $('#pf-photo').hidden = !p.avatar;
    });
    const K = await whenK3D();
    if (shown !== f) return;
    otherViewer?.dispose();
    otherViewer = K.createKonverto(freshCanvas('#kvv-canvas'), { look: f.look || {} });
    setTimeout(() => otherViewer?.react('wave'), 300);
  }
  const closeProfile = () => {
    shown = null;
    closeModal('#kv-view-modal');
    setTimeout(() => { if (!shown) { otherViewer?.dispose(); otherViewer = null; } }, 160);
  };
  $('#kvv-close').addEventListener('click', closeProfile);
  $('#pf-chat').addEventListener('click', () => { const f = shown; closeProfile(); openChat(f); });
  $('#pf-send').addEventListener('click', () => { const f = shown; closeProfile(); pickAndSend(f); });
  // Deux clics pour les gestes qui coupent le lien
  const sure = (sel, ask, fn) => $(sel).addEventListener('click', (e) => {
    const b = e.currentTarget;
    const f = shown;
    if (!b.classList.contains('sure')) {
      b.classList.add('sure');
      toast(ask(f));
      setTimeout(() => b.classList.remove('sure'), 4000);
      return;
    }
    closeProfile();
    fn(f);
  });
  sure('#pf-remove', (f) => `Clique encore pour retirer @${f.pseudo} de tes amis`, (f) => act(() => k.friendsRemove(f.uid), `@${f.pseudo} n’est plus dans tes amis`)());
  sure('#pf-block', (f) => `Clique encore pour bloquer @${f.pseudo}`, async (f) => {
    await act(() => k.friendsBlock(f.uid, f.pseudo), `@${f.pseudo} est bloqué`)();
    refreshPeople(true);
  });

  /* ---------- Amis ---------- */
  // Demandes, liste d'amis, leur Konverto et l'envoi de fichiers d'ordinateur à ordinateur
  let friends = { friends: [], incoming: [], outgoing: [], transfers: [], groups: [] };
  let friendsTimer = 0;
  let seenAsks = null;
  let seenUnread = null;
  const moves = new Map(); // envois et réceptions en cours
  const signedIn = () => !!(account.user && profile.handle);

  async function refreshFriends({ quiet = true } = {}) {
    clearTimeout(friendsTimer);
    if (signedIn()) {
      if (near()) refreshMe();
      const r = await k.friendsState(near());
      if (r && !r.error) {
        const was = new Map(friends.friends.map((f) => [f.uid, JSON.stringify(f.look)]));
        friends = { ...r, groups: r.groups || [] };
        for (const f of friends.friends) if (was.has(f.uid) && was.get(f.uid) !== JSON.stringify(f.look)) repaint(f.uid);
        dressGroups();
        noticeNew();
      } else if (!quiet && r?.error) toast(r.error, 'err');
    }
    renderFriends();
    friendsTimer = setTimeout(refreshFriends, currentView === 'friends' && !document.hidden ? 8000 : 60000);
  }
  // Une demande ou un fichier arrive : petit message, une seule fois
  function noticeNew() {
    const ids = new Set([...friends.incoming.map((x) => `r${x.uid}`), ...friends.transfers.map((x) => `t${x.id}`)]);
    if (seenAsks) {
      for (const x of friends.incoming) if (!seenAsks.has(`r${x.uid}`)) toast(`@${x.pseudo} veut être ton ami`);
      for (const x of friends.transfers) if (!seenAsks.has(`t${x.id}`)) toast(`@${x.fromPseudo} veut t’envoyer ${x.name}`);
    }
    seenAsks = ids;
    // Un message arrive : dans Konvert, ou en notification si la fenêtre est derrière
    const waiting = new Set([...friends.friends.filter((f) => f.unread && f.uid !== chat?.uid).map((f) => f.uid), ...friends.groups.filter((g) => g.unread && g.id !== chat?.uid).map((g) => g.id)]);
    for (const g of friends.groups) if (waiting.has(g.id)) newInGroup(g, !!seenUnread && !seenUnread.has(g.id), !!seenUnread); else called.delete(g.id);
    if (seenUnread) for (const f of friends.friends) if (waiting.has(f.uid) && !seenUnread.has(f.uid)) {
      toast(`@${f.pseudo} t’a écrit`);
      k.notify(KV.t(`@${f.pseudo} t’a écrit`), KV.t('Ouvre Konvert pour lire son message'));
    }
    seenUnread = waiting;
  }

  // Un groupe a du nouveau : si quelqu'un m'y mentionne, c'est ça que je veux savoir
  const called = new Map(); // groupe : { last : dernier message regardé, id : celui qui me mentionne, by : son auteur }
  async function newInGroup(g, isNew, tell) {
    const old = called.get(g.id);
    if (old?.last === g.last) return;
    const now = { id: '', by: '', ...old, last: g.last };
    called.set(g.id, now);
    const r = await k.groupCalled(g.id, old?.last || g.seen || '');
    if (called.get(g.id) !== now) return;
    if (r?.id && r.id !== now.id && !blocked.has(r.from)) {
      Object.assign(now, { id: r.id, by: r.by });
      renderFriends();
      if (!tell) return;
      toast(`@${r.by} t’a mentionné dans « ${g.name} »`);
      return k.notify(KV.t(`@${r.by} t’a mentionné`), g.name);
    }
    if (!isNew) return;
    toast(`Du nouveau dans « ${g.name} »`);
    k.notify(KV.t(`Du nouveau dans « ${g.name} »`), KV.t('Ouvre Konvert pour lire le groupe'));
  }
  const newsOf = (x) => (called.get(x.id)?.by ? `@${called.get(x.id).by} t’a mentionné` : 'Nouveau message');

  function personRow(pseudo, sub, buttons) {
    const li = document.createElement('li');
    li.className = 'fr-row';
    li.innerHTML = `<span class="fr-av">${icon('user', 'ic sm')}</span><span class="row-text"><b translate="no"></b><span></span></span><span class="fr-acts"></span>`;
    $('b', li).textContent = `@${pseudo}`;
    $('.row-text span', li).textContent = sub;
    for (const [label, cls, fn] of buttons) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn sm ${cls}`;
      b.textContent = label;
      b.addEventListener('click', async () => {
        b.disabled = true;
        await fn();
        b.disabled = false;
      });
      $('.fr-acts', li).append(b);
    }
    return li;
  }
  const act = (fn, ok) => async () => {
    const r = await fn();
    if (r?.error) return toast(r.error, 'err');
    if (ok) toast(ok, 'ok');
    refreshFriends();
  };

  async function renderFriends() {
    const on = signedIn();
    $('#fr-out').hidden = on;
    $('#fr-in').hidden = !on;
    const asks = on ? friends.incoming.length + friends.transfers.length + friends.friends.filter((f) => f.unread && f.uid !== chat?.uid).length + friends.groups.filter((g) => g.unread && g.id !== chat?.uid).length : 0;
    $('#live-friends').hidden = !asks;
    $('#live-friends').textContent = asks;
    $('#p-fr-count').hidden = !on || !friends.friends.length;
    $('#p-fr-count').textContent = friends.friends.length;
    renderTalks(on);
    if (!on) return;

    // Demandes reçues
    $('#fr-request-list').replaceChildren(...friends.incoming.map((x) => personRow(x.pseudo, 'Veut être ton ami', [
      ['Accepter', 'primary', act(() => k.friendsAccept(x.uid), `@${x.pseudo} est maintenant ton ami`)],
      ['Refuser', 'ghost', act(() => k.friendsDecline(x.uid))],
    ])));
    $('#fr-requests').hidden = !friends.incoming.length;
    // Demandes envoyées
    $('#fr-sent-list').replaceChildren(...friends.outgoing.map((x) => personRow(x.pseudo, 'En attente de sa réponse', [
      ['Annuler', 'ghost', act(() => k.friendsCancel(x.uid))],
    ])));
    $('#fr-sent').hidden = !friends.outgoing.length;
    renderMoves();
    renderGroups();

    // Amis, avec leur photo ou leur Konverto
    $('#fr-count').textContent = friends.friends.length || '';
    $('#fr-empty').hidden = !!friends.friends.length;
    $('#fr-list').replaceChildren(...friends.friends.map((f) => {
      const li = document.createElement('li');
      li.className = 'fr-card';
      li.innerHTML = `
        <button class="fr-kv" type="button" title="Voir son profil"><img alt="" /></button>
        <div class="fr-info"><b translate="no"></b><span></span></div>
        <div class="fr-card-acts">
          <button class="btn primary sm fr-chat" type="button">${icon('chat', 'ic sm')}Écrire<i class="fr-dot" hidden></i></button>
          <button class="btn ghost sm icon-btn-sq fr-send" type="button" title="Envoyer un fichier" aria-label="Envoyer un fichier">${icon('send', 'ic sm')}</button>
          <button class="btn ghost sm icon-btn-sq fr-look" type="button" title="Voir son profil" aria-label="Voir son profil">${icon('user', 'ic sm')}</button>
        </div>`;
      $('b', li).textContent = `@${f.pseudo}`;
      const unread = f.unread && f.uid !== chat?.uid;
      $('.fr-dot', li).hidden = !unread;
      $('.fr-info span', li).textContent = unread ? 'Nouveau message' : f.look ? `Niveau ${f.level} · ${f.trophies} succès` : 'Konverto pas encore habillé';
      portrait($('img', li), f.uid, f.look, 160).catch(() => { /* sans image */ });
      $('.fr-kv', li).addEventListener('click', () => showProfile(f));
      $('.fr-look', li).addEventListener('click', () => showProfile(f));
      $('.fr-chat', li).addEventListener('click', () => openChat(f));
      $('.fr-send', li).addEventListener('click', () => pickAndSend(f));
      return li;
    }));
  }

  /* --- La liste des discussions, à gauche (ordinateur) --- */
  let chatLooks = {}; // tenues des membres du groupe ouvert, amis ou pas
  const faces = new Map(); // dernière image connue de chacun : pas de clignotement quand une liste est refaite
  const lookOf = (uid) => (uid === account.user?.uid ? kvLook : friends.friends.find((f) => f.uid === uid)?.look || dressOf(uid));
  // Pas un ami : la tenue notée dans un de nos groupes
  const dressOf = (uid) => { const l = chatLooks[uid] || friends.groups.find((g) => g.looks?.[uid])?.looks[uid]; return l && window.KHome.look(l); };
  function faceOf(uid, px = 96) {
    const i = new Image();
    i.alt = '';
    const old = faces.get(uid);
    if (old) { i.src = old.src; i.classList.toggle('photo', old.photo); }
    portrait(i, uid, lookOf(uid), px).then(() => faces.set(uid, { src: i.src, photo: i.classList.contains('photo') }), () => { /* sans image */ });
    return i;
  }
  const others = (g) => g.members.filter((m) => m.uid !== account.user?.uid);
  const levelOf = (f) => (f.look ? `Niveau ${f.level} · ${f.trophies} succès` : 'Konverto pas encore habillé');
  function groupFace(box, g) {
    if (g.photo) {
      const i = Object.assign(new Image(), { alt: '', className: 'photo', src: g.photo });
      box.classList.remove('two');
      return box.replaceChildren(i);
    }
    const two = others(g).slice(0, 2);
    box.classList.toggle('two', two.length === 2);
    if (two.length) box.replaceChildren(...two.map((m) => faceOf(m.uid))); else box.innerHTML = icon('users');
  }
  function talkRow(x, isGroup) {
    const uid = isGroup ? x.id : x.uid;
    const open = chat?.uid === uid;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `ms-row${x.unread && !open ? ' unread' : ''}`;
    if (open) b.setAttribute('aria-current', 'true');
    b.innerHTML = '<span class="ms-face"></span><span class="ms-text"><b translate="no"></b><small></small></span><i class="ms-dot"></i>';
    $('b', b).textContent = isGroup ? x.name : `@${x.pseudo}`;
    const sub = $('small', b);
    if (x.unread && !open) sub.textContent = isGroup ? newsOf(x) : 'Nouveau message';
    else if (isGroup) { sub.textContent = others(x).map((m) => `@${m.pseudo}`).join(', ') || KV.t('Toi'); sub.setAttribute('translate', 'no'); }
    else sub.textContent = levelOf(x);
    if (isGroup) groupFace($('.ms-face', b), x); else $('.ms-face', b).replaceChildren(faceOf(uid));
    b.addEventListener('click', () => openChat(isGroup ? roomOf(x) : x));
    return b;
  }
  function renderTalks(on) {
    $('#ms-rail').hidden = !on;
    if (!on || !document.body.classList.contains('desk')) return;
    const n = friends.incoming.length + friends.transfers.length;
    $('#ms-asks').hidden = !n;
    $('#ms-asks').textContent = n;
    if (chat) $('#ms-all').removeAttribute('aria-current'); else $('#ms-all').setAttribute('aria-current', 'true');
    $('.ms-find').hidden = friends.friends.length + friends.groups.length < 7;
    const q = $('.ms-find').hidden ? '' : $('#ms-q').value.trim().toLowerCase().replace(/^@/, '');
    const part = (title, list, isGroup) => {
      const some = list.filter((x) => (isGroup ? x.name : x.pseudo).toLowerCase().includes(q));
      if (!some.length) return [];
      const h = document.createElement('h3');
      h.textContent = title;
      // Ceux qui attendent une réponse passent devant
      return [h, ...some.sort((a, b) => !!b.unread - !!a.unread).map((x) => talkRow(x, isGroup))];
    };
    const list = $('#ms-list');
    const had = document.activeElement?.closest('#ms-list') ? [...list.children].indexOf(document.activeElement) : -1;
    list.replaceChildren(...part('Groupes', friends.groups, true), ...part('Amis', friends.friends, false));
    if (had >= 0) list.children[had]?.focus({ preventScroll: true });
  }
  $('#ms-q').addEventListener('input', () => renderTalks(signedIn()));
  $('#ms-all').addEventListener('click', () => { if (chat) closeChat(); });
  $('#ms-group').addEventListener('click', () => $('#gr-new').click());

  async function pickAndSend(f) {
    const file = await k.sendPick();
    if (!file) return;
    if (file.error) return toast(file.error, 'err');
    sendFile(f, file);
  }

  /* --- Suggestions et personnes bloquées --- */
  let peopleAt = 0;
  let blocked = new Set(); // dans un groupe, leurs messages ne sont pas montrés
  async function refreshPeople(now) {
    if (!signedIn() || (!now && Date.now() - peopleAt < 5 * 60000)) return;
    peopleAt = Date.now();
    const r = await k.friendsPeople();
    if (!r || r.error) { peopleAt = 0; return; }
    blocked = new Set(r.blocked.map((x) => x.uid));
    const K = r.suggestions.length ? await whenK3D() : null;
    $('#fr-meet-on').checked = r.on;
    $('#fr-meet-none').hidden = !r.on || !!r.suggestions.length;
    $('#fr-meet-list').replaceChildren(...r.suggestions.map((x) => {
      const via = x.via.map((p) => `@${p}`);
      const sub = via.length === 1 ? `Ami de ${via[0]}` : via.length === 2 ? `Ami de ${via[0]} et ${via[1]}` : `${via.length} amis en commun`;
      const li = personRow(x.pseudo, sub, [['Ajouter', 'primary', async () => {
        const a = await k.friendsAdd(x.pseudo);
        if (a?.error) return toast(a.error, 'err');
        toast(a.accepted ? `@${a.accepted} est maintenant ton ami` : `Demande envoyée à @${a.sent}`, 'ok');
        refreshFriends();
        refreshPeople(true);
      }]]);
      const img = new Image();
      img.alt = '';
      K.renderLook({ body: 'white', accent: 'orange', ...(x.look || {}) }, 96).then((src) => { img.src = src; $('.fr-av', li).replaceChildren(img); }, () => { /* sans image */ });
      return li;
    }));
    $('#fr-blocked-list').replaceChildren(...r.blocked.map((x) => personRow(x.pseudo, 'Ne peut plus t’écrire ni te demander en ami', [
      ['Débloquer', 'ghost', async () => {
        const u = await k.friendsUnblock(x.uid);
        if (u?.error) return toast(u.error, 'err');
        refreshPeople(true);
      }],
    ])));
    $('#fr-blocked').hidden = !r.blocked.length;
  }
  $('#fr-meet-on').addEventListener('change', async (e) => {
    const b = e.target;
    b.disabled = true;
    const r = await k.friendsMeet(b.checked);
    b.disabled = false;
    if (r?.error) { b.checked = !b.checked; return toast(r.error, 'err'); }
    refreshPeople(true);
  });

  /* --- Messages --- */
  let chat = null; // l'ami avec qui la conversation est ouverte
  let chatMsgs = [];
  let chatMarks = {}; // réactions : { personne : { message : réaction } }
  let chatMark = '';
  let chatTimer = 0;
  const C = window.KChat;
  const roomOf = (g) => ({ uid: g.id, group: true, pseudo: g.name });
  const nameOf = (uid) => (uid === account.user?.uid ? KV.t('Toi') : `@${friends.friends.find((f) => f.uid === uid)?.pseudo || friends.groups.find((g) => g.id === chat?.uid)?.members.find((m) => m.uid === uid)?.pseudo || chat?.pseudo}`);
  let chatWatch = null; // la vidéo regardée ensemble dans cette discussion
  let replyTo = null;
  let editing = null; // le message que je corrige
  let chatPins = '';
  let chatFixed = '';
  let chatTune = null; // la musique partagée de cette discussion
  const talks = new Map(); // groupe : messages comptés pour sa maison
  let follow = C.follower();
  let typedAt = 0;
  const kit = {
    t: KV.t, nameOf, three: () => whenK3D(), icon: (n) => icon(n),
    get me() { return account.user?.uid; }, get marks() { return chatMarks; },
    find: (id) => chatMsgs.find((m) => m.id === id),
    jump(id) {
      const li = $(`#chat-list [data-id="${id}"]`);
      if (!li) return toast('Ce message est trop ancien ou a été supprimé');
      li.scrollIntoView({ block: 'center', behavior: 'smooth' });
      li.classList.remove('ck-found');
      requestAnimationFrame(() => li.classList.add('ck-found'));
    },
    vote: (m, v) => react(m, v),
    lookOf: (uid) => lookOf(uid),
    mood: (uid, id) => C.mood(kit, uid, id),
    again: (g, v) => startGame(g, v),
    join: (m) => joinWatch(m.more.watch),
    fresh: (m) => { const f = !!m.fresh; m.fresh = false; return f; },
  };
  const crowd = () => (chat?.group ? (friends.groups.find((g) => g.id === chat.uid)?.members || []).map((m) => m.uid).filter((u) => u !== kit.me) : [chat?.uid]);
  function paintLive(live) {
    if (live) follow.last = live;
    const r = chat && follow.last && follow.say({ live: follow.last, me: kit.me, msgs: chatMsgs, nameOf, t: KV.t, others: crowd() });
    $('#chat-live').textContent = r?.text || '';
    $('#chat-live').classList.toggle('typing', !!r?.typing);
  }
  setInterval(() => { if (chat) paintLive(); }, 2000);
  function setReply(m, edit) {
    if (editing && !edit) $('#chat-text').value = '';
    replyTo = edit ? null : m;
    editing = edit ? m : null;
    $('#chat-reply').hidden = !m;
    if (!m) return;
    const q = document.createElement('div');
    q.className = 'ck-quote';
    q.setAttribute('translate', 'no');
    q.innerHTML = '<b></b><span></span>';
    $('b', q).textContent = edit ? KV.t('Modifier ton message') : nameOf(m.from);
    $('span', q).textContent = C.brief(m, KV.t);
    $('#chat-reply').firstElementChild.replaceWith(q);
    if (edit) $('#chat-text').value = m.text;
    growChat();
    $('#chat-text').focus();
  }
  $('#chat-reply-x').addEventListener('click', () => { setReply(null); growChat(); $('#chat-text').focus(); });
  const pinBar = C.pinBar($('#chat-pins'), {
    t: KV.t, icon: (n) => icon(n, 'ic sm'), nameOf, jump: (id) => kit.jump(id),
    unpin: (id) => togglePin({ id }),
  });
  // Tout le monde peut épingler et retirer
  async function togglePin(m) {
    const f = chat;
    if (!f) return;
    const had = C.pins(chatPins).some((p) => p.i === m.id);
    try {
      const text = await C.swap((a, b) => k.chatSwap(f.uid, 'pins', a, b), chatPins, (old) => (C.pins(old).some((p) => p.i === m.id) === had ? C.pinned(old, m, KV.t) : old));
      if (chat !== f) return;
      chatPins = text;
      pinBar.set(text);
      paintChat();
    } catch (e) { toast(e.message, 'err'); }
  }
  /* Sur ordinateur, la discussion est dans la page Amis ; sinon, dans sa fenêtre */
  const isDesk = () => document.body.classList.contains('desk');
  let lastTalk = null; // changer de page range la discussion, y revenir la rouvre
  const drafts = new Map();
  function placeChat() {
    const card = $('#chat-card');
    const to = isDesk() ? $('#ms-dock') : $('#chat-modal');
    $('#view-friends').classList.toggle('talking', isDesk() && !!chat);
    if (card.parentNode !== to) {
      to.append(card);
      card.setAttribute('role', isDesk() ? 'region' : 'dialog');
      card.toggleAttribute('aria-modal', !isDesk());
      if (!isDesk()) card.setAttribute('aria-modal', 'true');
      if (chat) { $('#chat-list').scrollTop = 1e9; if (isDesk()) showView('friends'); }
    }
    const m = $('#chat-modal');
    if (isDesk()) m.hidden = true;
    else if (chat) { m.hidden = false; m.classList.remove('leaving'); }
  }
  function leaveTalk() {
    if (!isDesk() || !chat) return;
    const f = chat;
    closeChat();
    lastTalk = f;
  }
  function backToTalk() {
    const f = lastTalk;
    lastTalk = null;
    if (f && isDesk()) openChat(f);
  }
  // Ce qui était en cours dans la discussion d'avant
  function tidyChat() {
    if (chat) { const t = editing ? '' : $('#chat-text').value; if (t.trim()) drafts.set(chat.uid, t); else drafts.delete(chat.uid); }
    leaveWatch();
    C.stop();
    asking.close();
    setReply(null);
    recDrop();
    C.quiet();
    closeMoods();
  }
  function headFace(g) {
    const box = $('#chat-group');
    box.dataset.photo = g?.photo || '';
    if (g && (g.photo || isDesk())) return groupFace(box, g);
    box.classList.remove('two');
    box.innerHTML = icon('users', 'ic sm');
  }
  async function openChat(f) {
    if (chat?.uid === f.uid) return isDesk() ? showView('friends') : undefined;
    if (chat) tidyChat();
    lastTalk = null;
    if (isDesk()) showView('friends');
    chat = f;
    chatWatch = null;
    chatPins = '';
    chatFixed = '';
    chatTune = null;
    pinBar.set('');
    $('#chat-home').hidden = $('#chat-add').hidden = $('#chat-album').hidden = !f.group;
    dockTune();
    follow = C.follower();
    setReply(null);
    paintLive();
    paintBanner();
    chatMsgs = [];
    chatMarks = {};
    chatMark = '';
    f.unread = false;
    const g = f.group && friends.groups.find((x) => x.id === f.uid);
    if (g) { g.unread = false; called.delete(g.id); }
    $('#chat-title').textContent = f.group ? f.pseudo : `@${f.pseudo}`;
    $('#chat-who').title = KV.t(f.group ? 'Voir le groupe' : 'Voir son profil');
    $('#chat-group').hidden = !f.group;
    $('#chat-who img').hidden = !!f.group;
    $('#chat-sub').textContent = g ? others(g).map((m) => `@${m.pseudo}`).join(', ') : KV.t(levelOf(f));
    $('#chat-group').classList.toggle('ms-face', isDesk());
    headFace(g);
    $('#chat-none').textContent = f.group ? 'Pas encore de message. Lance la discussion.' : 'Pas encore de message. Dis-lui bonjour.';
    $('#chat-mic').hidden = !C.canRecord();
    $('#chat-list').replaceChildren();
    $('#chat-none').hidden = true;
    $('#chat-text').value = drafts.get(f.uid) || '';
    growChat();
    placeChat();
    renderTalks(signedIn());
    if (!document.body.classList.contains('platform-android')) $('#chat-text').focus();
    if (!f.group) {
      const i = new Image();
      i.alt = '';
      $('#chat-who img').replaceWith(i); // une image neuve : celle de l'ami d'avant ne reste pas
      portrait(i, f.uid, f.look, 96).catch(() => { /* sans image */ });
    }
    await loadChat(true);
    renderFriends();
  }
  async function loadChat(first) {
    clearTimeout(chatTimer);
    const f = chat;
    if (!f) return;
    if (first || !document.hidden || together?.video) {
      // Depuis son dernier message à lui : le mien a pu partir juste après un des siens
      const last = chatMsgs.filter((m) => m.at && !m.mine).at(-1);
      const r = await k.chatList(f.uid, first ? '' : last?.at || '1970-01-01T00:00:00Z', chatMark, chatFixed);
      if (chat !== f) return;
      if (r?.list) {
        const known = new Set(chatMsgs.map((m) => m.id));
        const fresh = r.list.filter((m) => !known.has(m.id));
        // Un message a été corrigé : son nouveau texte remplace l'ancien
        if (r.again) for (const m of r.list) { const old = chatMsgs.find((x) => x.id === m.id); if (old) Object.assign(old, { text: m.text, edited: m.edited }); }
        const moved = r.again || r.pins !== chatPins;
        chatFixed = r.fixed || '';
        if (r.looks) chatLooks = r.looks;
        chatPins = r.pins || '';
        pinBar.set(chatPins);
        if (!first) fresh.forEach((m) => { m.fresh = true; });
        chatMark = r.mark;
        if (r.marks) chatMarks = r.marks;
        if (fresh.length || first || r.marks || moved) {
          // L'ordre du serveur pour ce qu'il connaît, puis ce qui est en train de partir
          chatMsgs = [...chatMsgs, ...fresh].sort((x, y) => (Date.parse(x.at) || Infinity) - (Date.parse(y.at) || Infinity));
          paintChat();
        }
        paintLive(r.live || {});
        chatWatch = r.watch;
        together?.update(r.watch);
        chatTune = r.tune;
        tune?.update(f.uid, r.tune || {});
        if (f.group) grew(f, r.talk || 0);
        paintBanner();
      } else if (r?.error && f.group && !(await k.friendsState())?.groups?.some((g) => g.id === f.uid)) {
        if (chat !== f) return;
        toast('Tu n’es plus dans ce groupe');
        return closeChat();
      } else if (first && r?.error) toast(r.error, 'err');
    }
    chatTimer = setTimeout(loadChat, together?.video ? 2000 : 4000);
  }
  function paintChat() {
    const list = $('#chat-list');
    const low = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    let day = '';
    const rows = [];
    closeMoods();
    for (const m of chatMsgs) {
      if (chat?.group && blocked.has(m.from)) continue;
      const d = m.at ? new Date(m.at) : new Date();
      const label = d.toLocaleDateString(KV_LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
      if (label !== day) {
        day = label;
        const li = document.createElement('li');
        li.className = 'chat-day';
        li.setAttribute('translate', 'no');
        li.textContent = label;
        rows.push(li);
      }
      const li = document.createElement('li');
      li.className = `chat-msg${m.mine ? ' mine' : ''}${m.sending ? ' sending' : ''}`;
      li.innerHTML = '<div class="chat-body"><p translate="no"></p></div><time translate="no"></time>';
      li.dataset.id = m.id;
      $('p', li).append(C.words(m, kit.me));
      li.classList.toggle('called', C.calls(m, kit.me));
      if (m.file) $('p', li).replaceWith(attachment(m));
      const extra = C.body(m, kit);
      if (extra) $('p', li).replaceWith(extra);
      if (m.more?.re) $('.chat-body', li).prepend(C.quote(m, kit));
      if (chat?.group && !m.mine) {
        const who = document.createElement('span');
        who.className = 'chat-by';
        who.setAttribute('translate', 'no');
        who.textContent = `@${m.by}`;
        $('.chat-body', li).prepend(who);
      }
      if (m.edited) $(':scope > time', li).dataset.edited = KV.t('modifié');
      const marks = C.tally(chatMarks, m.id, account.user?.uid);
      if (marks.length) {
        const row = document.createElement('div');
        row.className = 'chat-marks';
        row.append(...marks.map((x) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `chat-mark${x.mine ? ' mine' : ''}`;
          b.title = x.who.map(nameOf).join(', ');
          b.setAttribute('aria-label', `${KV.t(C.REACTIONS.find((r) => r[0] === x.id)[1])} : ${b.title}`);
          b.innerHTML = `<span translate="no">${x.who.length}</span>`;
          b.prepend(C.crowd(kit, x));
          b.addEventListener('click', () => react(m, x.mine ? '' : x.id));
          return b;
        }));
        $('.chat-body', li).append(row);
      }
      $(':scope > time', li).textContent = d.toLocaleTimeString(KV_LOCALE, { hour: '2-digit', minute: '2-digit' });
      const acts = document.createElement('span');
      acts.className = 'chat-acts';
      if (!m.sending && !m.more?.poll && !m.more?.party && !m.more?.game) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chat-del';
        b.title = 'Réagir';
        b.setAttribute('aria-label', 'Réagir');
        b.innerHTML = icon('smile', 'ic sm');
        b.addEventListener('click', (e) => { e.stopPropagation(); openMoods(m, b); });
        acts.append(b);
      }
      li.append(acts);
      if (!m.sending) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chat-del';
        b.title = 'Répondre';
        b.setAttribute('aria-label', 'Répondre');
        b.innerHTML = icon('reply', 'ic sm');
        b.addEventListener('click', () => { closeMoods(); setReply(m); });
        acts.append(b);
      }
      const act = (label, ic, go) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chat-del';
        b.title = label;
        b.setAttribute('aria-label', label);
        b.innerHTML = icon(ic, 'ic sm');
        b.addEventListener('click', () => { closeMoods(); go(); });
        acts.append(b);
      };
      if (!m.sending) {
        act(C.pins(chatPins).some((p) => p.i === m.id) ? 'Ne plus épingler' : 'Épingler', 'pin', () => togglePin(m));
        if (m.file && !m.file.voice && window.KTune.SOUND.test(m.file.name)) act('Écouter ensemble', 'music', () => queue(chat, m));
        if (m.mine && !m.file && (!m.more || Object.keys(m.more).every((x) => x === 're' || x === 'at'))) act('Modifier', 'pencil', () => setReply(m, true));
      }
      if ((m.mine || (chat?.group && friends.groups.find((g) => g.id === chat.uid)?.owner === account.user?.uid)) && !m.sending) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chat-del';
        b.title = 'Supprimer ce message';
        b.setAttribute('aria-label', 'Supprimer ce message');
        b.innerHTML = icon('trash', 'ic sm');
        b.addEventListener('click', async () => {
          b.disabled = true;
          closeMoods();
          const r = await k.chatDelete(chat.uid, m.id, m.file?.parts || 0);
          if (r?.error) { b.disabled = false; return toast(r.error, 'err'); }
          if (m.more?.party && C.pins(chatPins).some((p) => p.i === m.id)) togglePin(m);
          chatMsgs = chatMsgs.filter((x) => x !== m);
          paintChat();
        });
        acts.append(b);
      }
      // Au doigt : toucher le message (ou appuyer longtemps) propose les réactions et la corbeille
      if (!m.sending && matchMedia('(hover: none)').matches) {
        const touch = (e) => { e.preventDefault(); e.stopPropagation(); openMoods(m, $('.chat-body', li), [...acts.children].filter((b) => b.title !== 'Réagir')); };
        li.addEventListener('contextmenu', touch);
        li.addEventListener('click', (e) => { if (!e.target.closest('button, input') && !String(getSelection())) touch(e); });
      }
      rows.push(li);
    }
    // Les messages d'une même personne à la suite se tiennent : son visage et l'heure sont au dernier
    const shownMsgs = rows.filter((li) => li.dataset.id).map((li) => [li, kit.find(li.dataset.id)]);
    shownMsgs.forEach(([li, m], i) => {
      const near = (o) => o && (o[1].from || '') === (m.from || '') && !!o[1].mine === !!m.mine && Math.abs((Date.parse(o[1].at) || Date.now()) - (Date.parse(m.at) || Date.now())) < 3e5;
      li.classList.toggle('first', !near(shownMsgs[i - 1]) || li.previousSibling?.className === 'chat-day');
      const end = !near(shownMsgs[i + 1]);
      li.classList.toggle('last', end);
      if (!chat?.group || m.mine) return;
      // Dans un groupe, chaque message montre qui parle
      li.classList.add('named');
      const s = document.createElement('span');
      s.className = 'chat-face';
      s.append(faceOf(m.from));
      li.prepend(s);
    });
    list.replaceChildren(...rows);
    $('#chat-none').hidden = !!chatMsgs.length;
    if (low || chatMsgs.at(-1)?.mine) list.scrollTop = list.scrollHeight;
  }
  /* Réagir avec un Konverto */
  let moods = null;
  function closeMoods() { moods?.remove(); moods = null; }
  // more : au doigt, répondre et supprimer sont dans la même bulle
  function openMoods(m, from, more) {
    const again = moods?.dataset.id === m.id;
    closeMoods();
    if (again) return;
    const mine = chatMarks[account.user?.uid]?.[m.id];
    moods = document.createElement('div');
    moods.className = 'chat-moods';
    moods.dataset.id = m.id;
    if (!m.more?.poll && !m.more?.party && !m.more?.game) moods.append(...C.REACTIONS.map(([id, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.title = label;
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-pressed', mine === id);
      b.append(C.mood(kit, account.user?.uid, id));
      b.addEventListener('click', () => react(m, mine === id ? '' : id));
      return b;
    }));
    if (more) moods.append(...more);
    document.body.append(moods);
    const r = from.getBoundingClientRect();
    const box = $('#chat-list').getBoundingClientRect();
    const [w, h] = [moods.offsetWidth, moods.offsetHeight];
    moods.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, Math.max(box.left + 8, Math.min(box.right - w - 8, r.left + r.width / 2 - w / 2))))}px`;
    moods.style.top = `${r.top - h - 8 < box.top ? r.bottom + 8 : r.top - h - 8}px`;
    if (!more && !matchMedia('(hover: none)').matches) $('button', moods).focus({ preventScroll: true });
  }
  document.addEventListener('click', (e) => { if (moods && !moods.contains(e.target)) closeMoods(); });
  $('#chat-list').addEventListener('scroll', closeMoods);
  async function react(m, id) {
    const f = chat;
    const me = account.user?.uid;
    if (!f || !me) return;
    const old = chatMarks[me]?.[m.id];
    const put = (x) => { chatMarks = { ...chatMarks, [me]: { ...chatMarks[me], [m.id]: x } }; if (chat === f) paintChat(); };
    put(id);
    const r = await k.chatReact(f.uid, m.id, id);
    if (!r?.error) return;
    toast(r.error, 'err');
    if (chat === f) put(old);
  }

  /* Message vocal */
  const soundOf = async (m) => {
    if (!pics.has(m.id)) pics.set(m.id, k.chatGet(m.id, m.file.name, m.file.size, m.file.parts, false).then((r) => {
      if (!r?.data) { pics.delete(m.id); throw new Error(r?.error || 'Ce message vocal n’est plus disponible'); }
      return C.sound(new Blob([Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))]), m.file.voice && m.id).then((b) => URL.createObjectURL(b));
    }));
    return pics.get(m.id);
  };
  const spoken = (m) => C.voice(m, { icon: (n) => icon(n), load: () => soundOf(m), early: !m.sending, words: ['Écouter', 'Mettre en pause', 'Avancer dans le message'].map(KV.t), fail: (e) => toast(e.message || 'Ce message vocal n’a pas pu être lu', 'err') });
  let rec = null;
  function recShow(on) {
    $('#chat-form').hidden = on;
    $('#chat-rec').hidden = !on;
    $('#rec-line').replaceChildren();
    $('#rec-time').textContent = '0:00';
  }
  function recDrop() {
    rec?.cancel?.();
    if (rec) recShow(false);
    rec = null;
  }
  $('#chat-mic').addEventListener('click', async () => {
    if (rec || !chat) return;
    C.quiet();
    const mine = rec = {}; // fermer la discussion pendant la question du micro annule tout
    try {
      const r = await C.record((s, level) => {
        $('#rec-time').textContent = C.clock(s);
        const b = document.createElement('i');
        b.style.height = `${Math.round(12 + level * 88)}%`;
        $('#rec-line').append(b);
        while ($('#rec-line').children.length > 90) $('#rec-line').firstChild.remove();
        if (s >= C.MAX) toast('3 minutes, c’est le maximum. Tu peux l’envoyer.');
      });
      if (rec !== mine) return r.cancel();
      rec = r;
      recShow(true);
      $('#rec-send').focus();
    } catch (e) {
      if (rec === mine) rec = null;
      toast(e.name === 'NotFoundError' ? 'Aucun micro trouvé' : 'Konvert n’a pas accès au micro. Autorise-le dans les réglages de ton appareil.', 'err');
    }
  });
  $('#rec-drop').addEventListener('click', () => { recDrop(); $('#chat-text').focus(); });
  $('#rec-send').addEventListener('click', async () => {
    const f = chat;
    const r = rec;
    if (!r?.stop || !f) return;
    rec = null;
    recShow(false);
    const v = await r.stop();
    if (v.short || !v.blob.size) return toast('Trop court : parle un peu plus longtemps');
    const file = { name: `${KV.t('Message vocal')}.m4a`, size: v.blob.size, image: false, voice: true, d: v.d, l: v.l };
    send(f, file, v.blob, { voice: true });
  });
  const base64 = (blob) => new Promise((r) => { const d = new FileReader(); d.onload = () => r(d.result.split(',')[1]); d.readAsDataURL(blob); });

  /* Images et fichiers : jusqu'à 10 Mo ils attendent l'ami, au-delà ils partent en direct */
  const CHAT_MAX = 10e6;
  const pics = new Map(); // adresse locale de chaque image déjà arrivée
  const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', heic: 'image/heic', avif: 'image/avif' };
  const typeOf = (n) => TYPES[n.split('.').pop().toLowerCase()] || '';
  function picture(m) {
    if (!pics.has(m.id)) pics.set(m.id, k.chatGet(m.id, m.file.name, m.file.size, m.file.parts, false).then((r) => {
      if (!r?.data) { pics.delete(m.id); throw new Error(r?.error || 'Image plus disponible'); }
      return URL.createObjectURL(new Blob([Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))], { type: typeOf(m.file.name) || 'image/jpeg' }));
    }));
    return pics.get(m.id);
  }
  async function saveAttached(m) {
    if (m.saved) return k.showItem(m.saved);
    const r = await k.chatGet(m.id, m.file.name, m.file.size, m.file.parts, true);
    if (r?.error || !r?.file) return toast(r?.error || 'Ce fichier n’est plus disponible', 'err');
    m.saved = r.file;
    toast('Enregistré dans tes téléchargements', 'ok');
    refreshLibrary();
  }
  let picShown = null;
  function attachment(m) {
    const f = m.file;
    if (f.voice) return spoken(m);
    const b = document.createElement('button');
    b.type = 'button';
    if (f.image) {
      b.className = 'chat-pic';
      b.setAttribute('aria-label', f.name);
      const s = Math.min(1, 280 / (f.w || 280), 320 / (f.h || 280));
      b.style.width = `${Math.max(80, Math.round((f.w || 280) * s))}px`;
      b.style.aspectRatio = `${f.w || 1} / ${f.h || 1}`;
      picture(m).then((src) => {
        const img = document.createElement('img');
        img.alt = '';
        img.src = src;
        b.replaceChildren(img);
        b.onclick = () => showPic(m);
      }, () => { b.disabled = true; b.textContent = KV.t('Image plus disponible'); });
      return b;
    }
    b.className = 'chat-doc';
    b.innerHTML = `${icon(m.sending ? 'upload' : 'download', 'ic')}<span><b translate="no"></b><small></small></span>`;
    $('b', b).textContent = f.name;
    const say = (s) => { $('small', b).textContent = `${nice.size(f.size)} · ${KV.t(s)}`; };
    say(m.sending ? 'Envoi…' : m.saved ? 'Afficher' : 'Enregistrer');
    b.addEventListener('click', async () => {
      if (m.sending || b.disabled) return;
      b.disabled = true;
      if (!m.saved) say('Réception…');
      await saveAttached(m);
      b.disabled = false;
      say(m.saved ? 'Afficher' : 'Enregistrer');
    });
    // Un son s'écoute sur place, comme un message vocal
    if (C.isSound(f.name) && !m.sending) {
      const box = document.createElement('div');
      box.className = 'snd';
      box.append(C.voice({ id: m.id, file: { l: '3'.repeat(40) } }, { icon: (n) => icon(n), load: () => soundOf(m), early: f.size < 3e6, words: ['Écouter', 'Mettre en pause', 'Avancer dans le son'].map(KV.t), fail: (e) => toast(e.message || 'Cet appareil ne sait pas lire ce son', 'err') }), b);
      return box;
    }
    return b;
  }
  // Une photo ou une vidéo en grand. set : toutes celles de l'album, pour passer de l'une à l'autre
  let picSet = [];
  const clipOf = (m) => {
    if (!pics.has(m.id)) pics.set(m.id, k.chatGet(m.id, m.file.name, m.file.size, m.file.parts, false).then((r) => {
      if (!r?.data) { pics.delete(m.id); throw new Error(r?.error || 'Cette vidéo n’est plus disponible'); }
      return URL.createObjectURL(new Blob([Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))], { type: /\.webm$/i.test(m.file.name) ? 'video/webm' : 'video/mp4' }));
    }));
    return pics.get(m.id);
  };
  async function showPic(m, set = []) {
    picShown = m;
    picSet = set;
    const [img, video] = [$('#pic-img'), $('#pic-video')];
    video.pause();
    video.removeAttribute('src');
    img.removeAttribute('src');
    img.hidden = !m.file.image;
    video.hidden = m.file.image;
    $('#pic-name').textContent = m.file.name;
    $('#pic-prev').hidden = $('#pic-next').hidden = set.length < 2;
    $('#pic-prev').disabled = set[0] === m;
    $('#pic-next').disabled = set.at(-1) === m;
    const o = $('#pic-modal');
    o.classList.remove('leaving');
    if (o.hidden) { o.hidden = false; $('#pic-save').focus(); }
    $('.pic-stage').classList.add('wait');
    try {
      const src = await (m.file.image ? picture(m) : clipOf(m));
      if (picShown !== m || o.hidden) return;
      (m.file.image ? img : video).src = src;
      if (!m.file.image) video.play().catch(() => {});
    } catch (e) { if (picShown === m) toast(e.message, 'err'); } finally { if (picShown === m) $('.pic-stage').classList.remove('wait'); }
  }
  const turnPic = (n) => { const m = picSet[picSet.indexOf(picShown) + n]; if (m) showPic(m, picSet); };
  function closePic() { picShown = null; $('#pic-video').pause(); closeModal('#pic-modal'); }
  $('#pic-prev').addEventListener('click', () => turnPic(-1));
  $('#pic-next').addEventListener('click', () => turnPic(1));
  $('#pic-video').addEventListener('error', () => { if (picShown && !picShown.file.image && $('#pic-video').hasAttribute('src')) toast('Cette vidéo ne se lit pas ici. Enregistre-la pour la regarder.', 'err'); });
  document.addEventListener('keydown', (e) => {
    if ($('#pic-modal').hidden || e.target === $('#pic-video')) return;
    if (e.key === 'ArrowLeft') turnPic(-1); else if (e.key === 'ArrowRight') turnPic(1);
  });
  $('#pic-close').addEventListener('click', closePic);
  /* Album du groupe */
  let albumOf = '';
  async function openAlbum(g) {
    if (!g) return;
    const box = $('#album-list');
    albumOf = g.id;
    $('#album-name').textContent = g.name;
    box.innerHTML = '<p class="ck-none">Chargement…</p>';
    show('#album-modal');
    $('#album-close').focus();
    const r = await k.groupAlbum(g.id);
    if (albumOf !== g.id) return;
    if (!Array.isArray(r)) { closeAlbum(); return toast(r?.error || 'L’album n’a pas pu s’ouvrir', 'err'); }
    box.replaceChildren(C.album(r.filter((m) => !blocked.has(m.from)), { t: KV.t, icon: (n) => icon(n), locale: KV_LOCALE, size: nice.size, load: picture, open: showPic }));
    box.scrollTop = 0;
  }
  function closeAlbum() { albumOf = ''; closeModal('#album-modal'); }
  $('#album-close').addEventListener('click', closeAlbum);
  $('#chat-album').addEventListener('click', () => openAlbum(friends.groups.find((x) => x.id === chat?.uid)));
  $('#gr-album').addEventListener('click', () => openAlbum(group));
  $('#pic-save').addEventListener('click', async (e) => { const b = e.currentTarget; b.disabled = true; await saveAttached(picShown); b.disabled = false; });
  // Une image est réduite, et perd le lieu et la date que l'appareil photo y met. Un GIF part tel quel.
  async function lighten(blob, name) {
    if (!blob.type.startsWith('image/')) return null;
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const [w, h] = [img.naturalWidth, img.naturalHeight];
      if (blob.type === 'image/gif') return blob.size <= CHAT_MAX ? { blob, name, w, h } : null;
      for (let max = 1600, q = 0.84; max > 300; max *= 0.8, q -= 0.05) {
        const s = Math.min(1, max / Math.max(w, h));
        const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) });
        const x = c.getContext('2d');
        x.fillStyle = '#fff';
        x.fillRect(0, 0, c.width, c.height);
        x.drawImage(img, 0, 0, c.width, c.height);
        const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
        if (out && out.size <= 600000) return { blob: out, name: `${name.replace(/\.[^.]+$/, '')}.jpg`, w: c.width, h: c.height };
      }
    } catch { /* image illisible ici : elle part comme un fichier */ } finally { URL.revokeObjectURL(url); }
    return null;
  }
  async function attach(f, { blob, path, name, size }) {
    const type = typeOf(name);
    if (!blob && type && size < 60e6) {
      const parts = [];
      for (let o = 0; o < size;) {
        const b = await T.core.invoke('send_chunk', { path, offset: o, len: 1024 * 1024 });
        if (!b.byteLength) break;
        parts.push(b);
        o += b.byteLength;
      }
      blob = new Blob(parts, { type });
    }
    const pic = blob && await lighten(blob, name);
    if (!pic && !path) return toast('Cette image n’a pas pu être lue', 'err');
    if (!pic && !size) return toast('Ce fichier est vide', 'err');
    if (!pic && size > CHAT_MAX && f.group) return toast('Dans un groupe, un fichier peut faire 10 Mo au maximum', 'err');
    if (!pic && size > CHAT_MAX) {
      toast('Gros fichier : il part en direct, dès que ton ami accepte');
      return sendFile(f, { path, name, size });
    }
    const file = pic ? { name: pic.name, size: pic.blob.size, image: true, w: pic.w, h: pic.h } : { name, size, image: false };
    send(f, file, pic?.blob, { path });
  }
  // blob : ce que l'app a en main (photo réduite, voix) ; sinon le moteur lit le fichier choisi
  async function send(f, file, blob, { path, voice }) {
    const m = { id: `local${Date.now()}`, from: account.user?.uid, mine: true, text: '', at: '', sending: true, file };
    if (blob) pics.set(m.id, Promise.resolve(URL.createObjectURL(blob)));
    if (chat === f) { chatMsgs.push(m); paintChat(); }
    const r = await k.chatFile(f.uid, { ...file, ...(blob ? { data: await base64(blob) } : { path }) });
    if (r?.error) {
      chatMsgs = chatMsgs.filter((x) => x !== m);
      toast(r.error, 'err');
    } else {
      if (blob && !voice) pics.set(r.id, pics.get(m.id));
      Object.assign(m, { id: r.id, at: r.at || '', sending: false, file: r.file || file });
    }
    if (chat === f) paintChat();
    return r?.error ? null : m;
  }
  async function clip() {
    const f = chat;
    const file = await k.sendPick();
    if (!f || !file) return;
    if (file.error) return toast(file.error, 'err');
    attach(f, file);
  }
  $('#chat-clip').addEventListener('click', (e) => {
    const at = e.currentTarget;
    if ($('.folder-menu')) return;
    openMenu(at, [
      ['Image ou fichier', 'attach', clip],
      ['Émote de Konverto', 'ghost', openEmotes],
      ['Regarder ensemble', 'film', openWatch],
      ['Écouter ensemble', 'music', openTune],
      ['Mini-jeux', 'game', openGames],
      ...(chat?.group ? [['Sondage', 'poll', openPoll], ['Prévoir une soirée', 'calendar', openParty]] : []),
    ]);
  });

  /* Émotes : une par niveau, ou presque */
  function show(id) { const m = $(id); m.hidden = false; m.classList.remove('leaving'); }
  function openEmotes() {
    const lv = fame.level?.level || 1;
    $('#emote-list').replaceChildren(...C.EMOTES.map(([id, name, need]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.disabled = lv < need;
      b.innerHTML = '<img alt=""><span></span>';
      $('span', b).textContent = b.disabled ? `Niveau ${need}` : name;
      b.title = name;
      C.still(kit.three, kvLook, id).then((src) => { $('img', b).src = src; }, () => {});
      b.addEventListener('click', () => { closeModal('#emote-modal'); say(`🕺 ${KV.t(name)}`, { emote: { e: id, l: kvLook } }); });
      return b;
    }));
    show('#emote-modal');
    $('#emote-list button').focus();
  }
  $('#emote-close').addEventListener('click', () => closeModal('#emote-modal'));

  /* Sondages, dans les groupes */
  function pollRow(focus) {
    const n = $('#poll-list').children.length + 1;
    const i = document.createElement('input');
    i.type = 'text';
    i.maxLength = 60;
    i.placeholder = `Choix ${n}`;
    i.setAttribute('aria-label', `Choix ${n}`);
    // Remplir le dernier en ajoute un
    i.addEventListener('input', () => { if (i.value && i === $('#poll-list').lastElementChild && $('#poll-list').children.length < 6) pollRow(); });
    $('#poll-list').append(i);
    if (focus) i.focus();
  }
  function openPoll() {
    $('#poll-q').value = '';
    $('#poll-list').replaceChildren();
    pollRow();
    pollRow();
    show('#poll-modal');
    $('#poll-q').focus();
  }
  $('#poll-close').addEventListener('click', () => closeModal('#poll-modal'));
  $('#poll-card').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#poll-q').value.trim();
    const o = [...new Set($$('#poll-list input').map((i) => i.value.trim()).filter(Boolean))];
    if (!q) { $('#poll-q').focus(); return toast('Écris une question', 'err'); }
    if (o.length < 2) return toast('Il faut au moins deux choix', 'err');
    closeModal('#poll-modal');
    say(`📊 ${q}`, { poll: { q, o } });
  });

  /* Soirées, dans les groupes : le message s'épingle, et c'est l'épingle que chacun surveille */
  function openParty() {
    const { day, time } = C.evening();
    $('#party-name').value = '';
    $('#party-day').min = new Date().toLocaleDateString('sv');
    $('#party-day').value = day;
    $('#party-time').value = time;
    show('#party-modal');
    $('#party-name').focus();
  }
  $('#party-close').addEventListener('click', () => closeModal('#party-modal'));
  $('#party-card').addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = C.planned($('#party-name').value, $('#party-day').value, $('#party-time').value);
    if (p.error) return toast(p.error, 'err');
    const f = chat;
    closeModal('#party-modal');
    const m = await say(`📅 ${p.n}`, { party: p });
    if (m && chat === f) await togglePin(m);
  });
  async function checkParties() {
    if (!signedIn()) return;
    for (const p of C.due(friends.groups)) {
      const r = await k.groupParty(p.group.id, p.id);
      if (r?.answer === 'v1') continue;
      const text = p.when === 'now' ? `« ${p.name} » commence maintenant` : `« ${p.name} » commence bientôt`;
      toast(text);
      k.notify(KV.t(text), p.group.name);
    }
  }
  setInterval(checkParties, 20000);

  /* Regarder ensemble : chacun lit son fichier, au même endroit */
  let together = null;
  const player = () => (together ||= window.KTogether.create($('#chat-together'), {
    t: KV.t, icon: (n) => icon(n), nameOf, me: () => kit.me,
    send: (w) => k.chatWatch(chat.uid, w),
    alive: () => (chat ? k.chatAlive(chat.uid, 'here') : Promise.resolve(null)),
    fail: (text) => toast(text, 'err'),
    quit: () => leaveWatch(),
    over: (ended) => { $('#chat-card').classList.remove('watching'); toast(ended ? 'La vidéo est finie pour tout le monde' : 'Une autre vidéo a été lancée'); paintBanner(); },
  }));
  function paintBanner() {
    const l = chat && !together?.video && chatWatch?.what ? player().people(chatWatch) : [];
    $('#chat-banner').hidden = !l.length;
    if (l.length) $('#chat-banner span').textContent = KV.t(`${l.map(nameOf).join(', ')} regarde « ${chatWatch.what.n} »`);
    // Sinon, la musique que les autres écoutent
    const song = !l.length && chat && tune?.room?.uid !== chat.uid && window.KTune.parse(chatTune?.text);
    const there = song ? player2().people(chatTune.ears) : [];
    $('#chat-banner').dataset.kind = there.length ? 'tune' : 'watch';
    if (!there.length) return;
    $('#chat-banner').hidden = false;
    $('#chat-banner span').textContent = KV.t(`${there.map(nameOf).join(', ')} écoute « ${window.KTune.title(song.q[song.k].n)} »`);
  }
  $('#chat-banner').addEventListener('click', () => { if ($('#chat-banner').dataset.kind === 'tune') { player2().join({ ...chat }, chatTune); paintBanner(); } else if (chatWatch?.what) joinWatch(chatWatch.what); });
  function leaveWatch() {
    if (!together?.video) return;
    const alone = together.ready && !together.people(chatWatch).length;
    const f = chat;
    together.close();
    $('#chat-card').classList.remove('watching');
    if (alone && f) k.chatWatch(f.uid, null);
    chatWatch = null;
  }
  async function playWatch(file, what) {
    const f = chat;
    const media = await k.mediaUrl(file);
    if (!media?.url) { toast('Fichier introuvable : il a peut-être été déplacé ou supprimé.', 'err'); return false; }
    if (chat !== f) return false;
    tune?.leave();
    $('#chat-card').classList.add('watching');
    try { await player().open(media.url, what); } catch (e) { if (chat === f) { together.close(); $('#chat-card').classList.remove('watching'); toast(e.message, 'err'); } return false; }
    $('#chat-list').scrollTop = 1e9;
    return chat === f;
  }
  async function hostWatch(file) {
    closeModal('#watch-modal');
    const i = await k.sendInfo(file);
    if (!i || i.error) return toast(i?.error || 'Fichier introuvable : il a peut-être été déplacé ou supprimé.', 'err');
    leaveWatch();
    if (!await playWatch(file, { n: i.name, s: i.size })) return;
    await together.start();
    say(`🎬 ${i.name}`, { watch: { n: i.name, s: i.size } });
    loadChat();
  }
  async function joinWatch(w) {
    if (together?.ready && together.video.n === w.n && together.video.s === w.s) return;
    const f = chat;
    const now = chatWatch?.what;
    if (!now || now.n !== w.n || now.s !== w.s) return toast('Cette séance est terminée. Relance la vidéo avec le bouton +.');
    leaveWatch();
    const enter = async (file) => { if (await playWatch(file, now)) loadChat(); };
    const file = await k.watchFind(now.n, now.s);
    if (chat !== f) return;
    if (file) return enter(file);
    $('#chat-card').classList.add('watching');
    player().ask(now, 'Pour regarder ensemble, il te faut la même vidéo sur cet appareil.', [
      ['Choisir le fichier', async () => { const x = await k.sendPick(); if (x?.error) return toast(x.error, 'err'); if (x && chat === f) enter(x.path); }],
      ['Demander le fichier', () => say(KV.t(`Tu peux m’envoyer « ${now.n} » ?`))],
      ['Fermer', () => leaveWatch()],
    ]);
  }
  function openWatch() {
    const videos = library.filter((it) => FORMATS[it.file.split('.').pop().toLowerCase()]?.kind === 'video').slice(0, 30);
    $('#watch-list').hidden = !videos.length;
    $('#watch-list').replaceChildren(...videos.map((it) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `${icon('film', 'ic sm')}<span translate="no"></span>`;
      $('span', b).textContent = it.title || it.file.split(/[\\/]/).pop();
      b.addEventListener('click', () => hostWatch(it.file));
      li.append(b);
      return li;
    }));
    show('#watch-modal');
    ($('#watch-list button') || $('#watch-pick')).focus();
  }
  $('#watch-close').addEventListener('click', () => closeModal('#watch-modal'));
  $('#watch-pick').addEventListener('click', async () => {
    const x = await k.sendPick();
    if (x?.error) return toast(x.error, 'err');
    if (x) hostWatch(x.path);
  });

  /* Écouter ensemble : la musique continue quand la discussion est fermée */
  let tune = null;
  const player2 = () => {
    if (tune) return tune;
    tune = window.KTune.create({
      t: KV.t, icon: (n) => icon(n, 'ic sm'), me: () => kit.me,
      nameOf: (uid, r) => (uid === kit.me ? KV.t('Toi') : `@${friends.friends.find((f) => f.uid === uid)?.pseudo || friends.groups.find((g) => g.id === r?.uid)?.members.find((m) => m.uid === uid)?.pseudo || r?.pseudo || ''}`),
      peek: (id) => k.chatPeek(id), swap: (id, a, b) => k.chatSwap(id, 'tune', a, b), alive: (id) => k.chatAlive(id, 'ears'),
      load: async (x) => {
        if (!pics.has(x.i)) pics.set(x.i, k.chatGet(x.i, x.n, x.s, x.p, false).then((r) => {
          if (!r?.data) { pics.delete(x.i); throw new Error(r?.error || 'Ce son n’est plus disponible'); }
          return URL.createObjectURL(new Blob([Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))], { type: SOUNDS[x.n.split('.').pop().toLowerCase()] || 'audio/mpeg' }));
        }));
        return pics.get(x.i);
      },
      more: (r) => { if (chat?.uid === r.uid) openTune(); else { const f = friends.friends.find((x) => x.uid === r.uid); const g = friends.groups.find((x) => x.id === r.uid); if (f || g) openChat(g ? roomOf(g) : f).then(openTune); } },
      fail: (text) => toast(text, 'err'),
      moved: () => { dockTune(); paintBanner(); },
    });
    dockTune();
    return tune;
  };
  const SOUNDS = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg' };
  // Dans la discussion ouverte, sinon en bas de la fenêtre
  function dockTune() {
    if (!tune) return;
    const to = chat ? $('#chat-tune') : document.body;
    if (tune.box.parentNode !== to) to.append(tune.box);
    tune.box.classList.toggle('floating', !chat);
  }
  async function queue(f, m) {
    if (together?.video) leaveWatch();
    await player2().add({ uid: f.uid, group: !!f.group, pseudo: f.pseudo }, chat === f ? chatTune : null, { i: m.id, n: m.file.name, s: m.file.size, p: m.file.parts });
  }
  async function hostTune(path) {
    const f = chat;
    closeModal('#tune-modal');
    const i = await k.sendInfo(path);
    if (!i || i.error) return toast(i?.error || 'Fichier introuvable : il a peut-être été déplacé ou supprimé.', 'err');
    if (!window.KTune.SOUND.test(i.name)) return toast('Choisis un son : MP3, M4A, WAV, FLAC, OGG ou OPUS', 'err');
    if (i.size > CHAT_MAX) return toast('Ce son dépasse 10 Mo. Convertis-le en MP3, il passera.', 'err');
    const m = await send(f, { name: i.name, size: i.size, image: false }, null, { path });
    if (m) queue(f, m);
  }
  function openTune() {
    const sounds = library.filter((it) => window.KTune.SOUND.test(it.file)).slice(0, 40);
    $('#tune-list').hidden = !sounds.length;
    $('#tune-list').replaceChildren(...sounds.map((it) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `${icon('music', 'ic sm')}<span translate="no"></span>`;
      $('span', b).textContent = it.title || it.file.split(/[\\/]/).pop();
      b.addEventListener('click', () => hostTune(it.file));
      li.append(b);
      return li;
    }));
    show('#tune-modal');
    ($('#tune-list button') || $('#tune-pick')).focus();
  }
  $('#tune-close').addEventListener('click', () => closeModal('#tune-modal'));
  $('#tune-pick').addEventListener('click', async () => {
    const x = await k.sendPick();
    if (x?.error) return toast(x.error, 'err');
    if (x) hostTune(x.path);
  });

  /* Mini-jeux */
  const startGame = (g, v) => say(`🎮 ${KV.t(window.KGames.NAMES[g])}`, { game: { g, v } });
  function openGames() {
    const g = chat.group && friends.groups.find((x) => x.id === chat.uid);
    const who = g ? g.members.filter((m) => m.uid !== kit.me) : [chat];
    if (!who.length) return toast('Il faut être au moins deux pour jouer');
    $('#game-who').hidden = !g;
    $('#game-vs').replaceChildren(...who.map((m) => new Option(`@${m.pseudo}`, m.uid)));
    $('#game-list').replaceChildren(...[['ttt', '⭕️'], ['c4', '🔴'], ['rps', '✌️']].map(([id, e]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<i>${e}</i><span></span>`;
      $('span', b).textContent = window.KGames.NAMES[id];
      b.addEventListener('click', () => { closeModal('#game-modal'); startGame(id, $('#game-vs').value); });
      return b;
    }));
    show('#game-modal');
    $('#game-list button').focus();
  }
  $('#game-close').addEventListener('click', () => closeModal('#game-modal'));

  /* La maison du groupe */
  let house = null; // { id, view, timer }
  const homeSeen = () => { try { return JSON.parse(localStorage.konvertHomes || '{}'); } catch { return {}; } };
  const seeHome = (id, n) => { localStorage.konvertHomes = JSON.stringify({ ...homeSeen(), [id]: Math.max(n, homeSeen()[id] || 0) }); };
  // Un meuble gagné pendant qu'on parle
  function grew(f, talk) {
    const was = talks.get(f.uid);
    talks.set(f.uid, talk);
    const H = window.KHome;
    const won = H.won(talk);
    $('#chat-home').classList.toggle('new', won.length > H.won(homeSeen()[f.uid] || 0).length);
    if (was !== undefined && won.length > H.won(was).length) toast(`Nouveau meuble pour la maison : ${KV.t(H.ITEMS[won.at(-1)][0])}`, 'ok');
  }
  function openHome(g) {
    closeHome();
    $('#home-title').textContent = KV.t(`Maison de « ${g.name} »`);
    $('#home-title').setAttribute('translate', 'no');
    let last = { looks: {}, live: {} };
    const mine = house = { id: g.id, seen: homeSeen()[g.id] || 0 };
    const members = () => friends.groups.find((x) => x.id === g.id)?.members || g.members;
    const DAY = 864e5;
    mine.view = window.KHome.create($('#home-box'), {
      t: KV.t, icon: (n) => icon(n, 'ic sm'),
      kit3d: async () => { await whenK3D(); return import('./home3d.js'); },
      people: () => members().map((m) => ({
        uid: m.uid, name: m.uid === kit.me ? KV.t('Toi') : `@${m.pseudo}`,
        look: window.KHome.look(m.uid === kit.me ? kvLook : friends.friends.find((f) => f.uid === m.uid)?.look || last.looks?.[m.uid]),
        // Pas vu depuis un jour : il dort
        away: m.uid !== kit.me && !!last.live?.seen?.[m.uid] && Date.now() - Date.parse(last.live.seen[m.uid]) > DAY,
      })),
      swap: (a, b) => k.chatSwap(g.id, 'home', a, b),
      fail: (text) => toast(text, 'err'),
      seen: mine.seen,
      saw: (n) => { seeHome(g.id, n); $('#chat-home').classList.remove('new'); },
    });
    show('#home-modal');
    const look = JSON.stringify(kvLook);
    let told = false;
    (async function turn() {
      const v = await k.chatPeek(g.id);
      if (house !== mine) return;
      if (v?.gone) { closeHome(); return toast('Tu n’es plus dans ce groupe'); }
      if (v?.error) toast(v.error, 'err');
      else if (v) {
        last = v;
        mine.view.update(v);
        if (!told && v.looks?.[kit.me] !== look) k.groupLook(g.id, look);
        told = true;
      }
      mine.timer = setTimeout(turn, v?.error ? 15000 : 4000);
    })();
  }
  function closeHome() {
    if (!house) return;
    clearTimeout(house.timer);
    house.view.close();
    house = null;
    closeModal('#home-modal');
  }
  $('#home-close').addEventListener('click', closeHome);
  $('#chat-home').addEventListener('click', () => { const g = friends.groups.find((x) => x.id === chat?.uid); if (g) openHome(g); });
  $('#gr-home').addEventListener('click', () => { if (group?.id) openHome(group); });

  // Coller une capture d'écran l'envoie
  $('#chat-text').addEventListener('paste', (e) => {
    const x = [...(e.clipboardData?.files || [])].find((y) => y.type.startsWith('image/'));
    if (!x || !chat) return;
    e.preventDefault();
    attach(chat, { blob: x, name: x.name || 'image.png', size: x.size });
  });
  const growChat = () => { const t = $('#chat-text'); t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 120)}px`; };
  $('#chat-text').addEventListener('input', () => {
    growChat();
    if (!chat || !$('#chat-text').value.trim() || Date.now() - typedAt < 4000 || settingsCache.chatSeen === false) return;
    typedAt = Date.now();
    k.chatAlive(chat.uid, 'typing');
  });
  // Écrire @ dans un groupe propose ses membres
  const members = () => (chat?.group && others(friends.groups.find((g) => g.id === chat.uid) || { members: [] })) || [];
  const asking = C.asker($('#chat-text'), $('#chat-form'), { t: KV.t, people: () => (editing ? [] : members()), face: (p) => faceOf(p.uid) });
  $('#chat-text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#chat-form').requestSubmit(); }
  });
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#chat-text').value.trim();
    if (!chat || !text) return;
    if (editing) {
      const m = editing;
      const f = chat;
      setReply(null);
      growChat();
      if (text === m.text) return;
      const was = [m.text, m.edited];
      Object.assign(m, { text, edited: true });
      paintChat();
      k.chatEdit(f.uid, m.id, text).then((r) => {
        if (!r?.error) return;
        [m.text, m.edited] = was;
        toast(r.error, 'err');
        if (chat === f) paintChat();
      });
      return;
    }
    const to = replyTo;
    const at = chat.group && C.named(text, members());
    $('#chat-text').value = '';
    growChat();
    setReply(null);
    typedAt = 0;
    say(text, (to || at) && { ...(to && { re: { i: to.id, u: to.from, t: C.brief(to, KV.t) } }), ...(at && { at }) });
  });
  // Un message, avec ce qu'il porte : réponse, sondage, émote ou invitation
  async function say(text, more) {
    const f = chat;
    if (!f) return;
    const m = { id: `local${Date.now()}`, from: account.user?.uid, mine: true, text, more: more || null, at: '', sending: true };
    chatMsgs.push(m);
    paintChat();
    const r = await k.chatSend(f.uid, text, more || null);
    if (chat !== f) return r?.error ? toast(r.error, 'err') : undefined;
    if (r?.error) {
      chatMsgs = chatMsgs.filter((x) => x !== m);
      if (!$('#chat-text').value && (!more || more.re || more.at)) $('#chat-text').value = text; // rien n'est perdu
      growChat();
      toast(r.error, 'err');
    } else {
      m.id = r.id;
      m.at = r.at || '';
      m.sending = false;
      m.fresh = !!more?.emote;
    }
    paintChat();
    paintLive();
    return r?.error ? null : m;
  }
  $('#chat-who').addEventListener('click', () => {
    const f = chat;
    const g = f.group && friends.groups.find((x) => x.id === f.uid);
    closeChat();
    if (g) openGroup(g); else if (!f.group) showProfile(f);
  });

  /* --- Groupes --- */
  let group = null; // le groupe affiché dans sa fenêtre ; {} pour un nouveau
  function renderGroups() {
    $('#fr-groups').hidden = !friends.friends.length && !friends.groups.length;
    $('#gr-none').hidden = !!friends.groups.length;
    $('#fr-group-list').replaceChildren(...friends.groups.map((g) => {
      const unread = g.unread && g.id !== chat?.uid;
      const li = personRow('', unread ? newsOf(g) : g.members.map((m) => (m.uid === account.user?.uid ? KV.t('Toi') : `@${m.pseudo}`)).join(', '), [
        ['Écrire', 'primary', () => openChat(roomOf(g))],
        ['Ajouter', 'ghost', () => openGroup(g, true)],
        ['Voir', 'ghost', () => openGroup(g)],
      ]);
      $('b', li).textContent = g.name;
      if (!unread) $('.row-text span', li).setAttribute('translate', 'no');
      if (unread) $('b', li).insertAdjacentHTML('beforeend', '<i class="fr-dot"></i>');
      if (g.photo) groupFace($('.fr-av', li), g); else $('.fr-av', li).innerHTML = icon('users', 'ic sm');
      return li;
    }));
    const now = chat?.group && friends.groups.find((g) => g.id === chat.uid);
    if (now && (now.photo || '') !== $('#chat-group').dataset.photo) headFace(now);
    // La fenêtre du groupe suit ce que font les autres
    if (group?.id) {
      const g = friends.groups.find((x) => x.id === group.id);
      if (!g) closeGroup(); else if (JSON.stringify([g.members, g.photo]) !== JSON.stringify([group.members, group.photo])) { group = g; paintGroup(); }
    }
  }
  const smallFace = (li, uid, look) => { const i = new Image(); i.alt = ''; portrait(i, uid, look, 96).then(() => $('.fr-av', li).replaceChildren(i), () => { /* sans image */ }); };
  // adding : les amis à ajouter passent en premier
  function openGroup(g, adding = false) {
    group = g;
    $('#group-modal').classList.toggle('adding', adding);
    $('#gr-name').value = g.name || '';
    for (const b of [$('#gr-leave')]) if (b.dataset.armed) { delete b.dataset.armed; b.textContent = 'Quitter le groupe'; }
    paintGroup();
    const m = $('#group-modal');
    m.hidden = false;
    m.classList.remove('leaving');
    if (!g.id) $('#gr-name').focus();
  }
  function closeGroup() { group = null; closeModal('#group-modal'); }
  function paintGroup() {
    const g = group;
    const me = account.user?.uid;
    const fresh = !g.id;
    const mine = g.owner === me;
    $('#gr-title').textContent = fresh ? 'Nouveau groupe' : g.name;
    $('#gr-title').toggleAttribute('translate', false);
    if (!fresh) $('#gr-title').setAttribute('translate', 'no');
    $('#gr-form').hidden = !fresh && !mine;
    groupFace($('#gr-face'), { members: g.members || [], photo: g.draft?.url || g.photo });
    $('#gr-photo').disabled = !fresh && !mine;
    $('#gr-rename').hidden = fresh;
    $('#gr-in').hidden = fresh;
    $('#gr-leave').hidden = fresh;
    $('#gr-home').hidden = $('#gr-add').hidden = $('#gr-album').hidden = fresh;
    $('#gr-make').hidden = !fresh;
    const inside = new Set((g.members || []).map((m) => m.uid));
    $('#gr-members').replaceChildren(...(g.members || []).map((m) => {
      const pal = friends.friends.find((f) => f.uid === m.uid);
      const acts = [];
      if (m.uid !== me && !pal) acts.push(['Ajouter', 'ghost', async () => { const a = await k.friendsAdd(m.pseudo); if (a?.error) return toast(a.error, 'err'); toast(a.accepted ? `@${a.accepted} est maintenant ton ami` : `Demande envoyée à @${a.sent}`, 'ok'); }]);
      const li = personRow(m.pseudo, m.uid === g.owner ? 'A créé le groupe' : pal ? 'Ton ami' : m.uid === me ? 'Toi' : 'Pas encore ton ami', acts);
      if (mine && m.uid !== me) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn ghost sm';
        b.textContent = 'Retirer';
        confirmClick(b, 'Retirer ?', act(() => k.groupRemove(g.id, m.uid), `@${m.pseudo} n’est plus dans le groupe`));
        $('.fr-acts', li).append(b);
      }
      if (pal) smallFace(li, m.uid, pal.look);
      else if (m.uid === me) smallFace(li, me, kvLook);
      return li;
    }));
    const others = friends.friends.filter((f) => !inside.has(f.uid));
    $('#gr-more').hidden = fresh && !others.length;
    $('#gr-alone').hidden = !!others.length;
    $('#gr-alone').textContent = fresh ? 'Ajoute d’abord des amis pour créer un groupe' : friends.friends.length ? 'Tous tes amis sont déjà dans ce groupe. Pour quelqu’un d’autre, demande-le d’abord en ami.' : 'Tu n’as pas encore d’ami à ajouter';
    $('#gr-make').disabled = fresh && !others.length;
    $('#gr-friends').replaceChildren(...others.map((f) => {
      const li = personRow(f.pseudo, f.look ? `Niveau ${f.level}` : 'Ton ami', fresh ? [] : [['Ajouter', 'ghost', act(() => k.groupAdd(g.id, f.uid), `@${f.pseudo} est dans le groupe`)]]);
      if (fresh) {
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.className = 'switch';
        c.value = f.uid;
        c.setAttribute('aria-label', `@${f.pseudo}`);
        $('.fr-acts', li).append(c);
        li.classList.add('gr-pick');
        li.addEventListener('click', (e) => { if (e.target !== c) c.click(); });
      }
      smallFace(li, f.uid, f.look);
      return li;
    }));
  }
  $('#gr-add').addEventListener('click', () => { $('#group-modal').classList.add('adding'); $('.gr-scroll').scrollTop = 0; $('#gr-friends button')?.focus(); });
  $('#chat-add').addEventListener('click', () => { const g = friends.groups.find((x) => x.id === chat?.uid); if (!g) return; closeChat(); openGroup(g, true); });
  $('#gr-new').addEventListener('click', () => openGroup({}));
  $('#gr-close').addEventListener('click', closeGroup);
  // La photo du groupe : choisie par celui qui l'a créé, comme le nom
  $('#gr-photo').addEventListener('click', async () => {
    const g = group;
    const pick = async () => {
      const p = await k.pickPhoto();
      if (!p) return;
      if (p.error) return toast(p.error, 'err');
      if (group !== g) return;
      if (!g.id) { g.draft = p; return paintGroup(); }
      put(p.path, 'Photo du groupe changée');
    };
    const put = async (path, said) => {
      const r = await k.groupPhoto(g.id, path);
      if (r?.error) return toast(r.error, 'err');
      if (group?.id === g.id) { group = { ...group, photo: r.photo }; paintGroup(); }
      toast(said, 'ok');
      refreshFriends();
    };
    if (!g.photo && !g.draft) return pick();
    openMenu($('#gr-photo'), [['Changer la photo', 'image', pick], ['Retirer la photo', 'trash', () => { if (g.id) return put('', 'Photo du groupe retirée'); delete g.draft; paintGroup(); }]]);
  });
  $('#gr-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!group.id) return $('#gr-make').click();
    const g = group;
    const name = $('#gr-name').value.trim();
    if (!name || name === g.name) return;
    const r = await k.groupRename(g.id, name);
    if (r?.error) return toast(r.error, 'err');
    if (group === g) { group = { ...g, name }; paintGroup(); }
    toast('Groupe renommé', 'ok');
    refreshFriends();
  });
  $('#gr-make').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    const name = $('#gr-name').value.trim();
    const who = [...$('#gr-friends').querySelectorAll('input:checked')].map((c) => c.value);
    if (!name) { $('#gr-name').focus(); return toast('Donne un nom au groupe'); }
    if (!who.length) return toast('Choisis au moins un ami');
    if (who.length > 19) return toast('Un groupe peut réunir 20 personnes au maximum');
    b.disabled = true;
    const { draft } = group;
    const r = await k.groupCreate(name, who);
    if (draft && r?.id) { const p = await k.groupPhoto(r.id, draft.path); if (p?.error) toast(p.error, 'err'); }
    b.disabled = false;
    if (r?.error) return toast(r.error, 'err');
    if (r.missing) toast(r.missing > 1 ? `${r.missing} amis n’ont pas pu être ajoutés` : 'Un ami n’a pas pu être ajouté', 'err');
    closeGroup();
    await refreshFriends();
    const g = friends.groups.find((x) => x.id === r.id);
    if (g) openChat(roomOf(g));
  });
  confirmClick($('#gr-leave'), 'Clique encore pour quitter', async () => {
    const g = group;
    const r = await k.groupRemove(g.id, account.user?.uid);
    if (r?.error) return toast(r.error, 'err');
    closeGroup();
    toast(`Tu as quitté « ${g.name} »`, 'ok');
    refreshFriends();
  });

  function closeChat() {
    tidyChat();
    chat = null;
    lastTalk = null;
    if (isDesk()) placeChat();
    clearTimeout(chatTimer);
    dockTune();
    closeModal('#chat-modal');
    refreshFriends();
  }
  $('#chat-close').addEventListener('click', closeChat);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || document.fullscreenElement) return;
    const top = ['#record-modal', '#emote-modal', '#poll-modal', '#party-modal', '#watch-modal', '#tune-modal', '#game-modal', '#add-modal', '#sticker-modal', '#qr-modal'].find((id) => !$(id).hidden);
    if (top) closeModal(top); else if (house) closeHome(); else if (!$('#pic-modal').hidden) closePic(); else if (!$('#album-modal').hidden) closeAlbum(); else if (moods) closeMoods(); else if (rec) recDrop(); else if (editing || replyTo) { setReply(null); growChat(); } else if (group) closeGroup(); else if (chat) closeChat(); else if (shown) closeProfile();
  });

  /* --- Ajouter un ami : le QR code et son lien --- */
  $('#fr-qr').addEventListener('click', () => {
    const me = account.user?.pseudo || profile.handle;
    if (!me) return toast('Choisis d’abord un pseudo dans ton profil', 'err');
    $('#qr-code').innerHTML = window.KQr.svg(window.KQr.friend(me));
    $('#qr-name').textContent = `@${me}`;
    $('#qr-asks').replaceChildren();
    show('#qr-modal');
    // Les demandes arrivent sous le code tant qu'il est affiché
    (async function turn() {
      if ($('#qr-modal').hidden) return;
      await refreshFriends();
      $('#qr-asks').replaceChildren(...friends.incoming.map((x) => personRow(x.pseudo, 'Veut être ton ami', [['Accepter', 'primary', act(() => k.friendsAccept(x.uid), `@${x.pseudo} est maintenant ton ami`)]])));
      setTimeout(turn, 4000);
    })();
  });
  $('#qr-close').addEventListener('click', () => closeModal('#qr-modal'));
  $('#qr-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(window.KQr.friend($('#qr-name').textContent.slice(1))); toast('Lien copié : envoie-le à ton ami', 'ok'); } catch { toast('Impossible de copier le lien', 'err'); }
  });
  let asked = '';
  // Un lien d'ami a été ouvert : rien ne part sans un oui
  function askFriend(pseudo) {
    if (!/^[a-z0-9._]{3,24}$/.test(pseudo)) return;
    showView('friends');
    if (!account.user) return toast(`Connecte-toi pour ajouter @${pseudo}`);
    asked = pseudo;
    $('#add-who').textContent = `@${pseudo}`;
    show('#add-modal');
    $('#add-yes').focus();
  }
  for (const id of ['#add-close', '#add-no']) $(id).addEventListener('click', () => closeModal('#add-modal'));
  $('#add-yes').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    const r = await k.friendsAdd(asked);
    b.disabled = false;
    closeModal('#add-modal');
    if (r.error) return toast(r.error, 'err');
    toast(r.accepted ? `@${r.accepted} est maintenant ton ami` : `Demande envoyée à @${r.sent}`, 'ok');
    refreshFriends();
  });

  /* --- Konverto en autocollants --- */
  let stickerUrl = '';
  async function pickSticker(id) {
    for (const b of $$('#sticker-list button')) b.setAttribute('aria-pressed', b.dataset.id === id);
    stickerUrl = await C.sticker(whenK3D, kvLook, id);
    $('#sticker-big').src = stickerUrl;
  }
  $('#kvs-stickers').addEventListener('click', () => {
    const lv = fame.level?.level || 1;
    $('#sticker-list').replaceChildren(...C.EMOTES.map(([id, name, need]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.id = id;
      b.disabled = lv < need;
      b.innerHTML = '<img alt=""><span></span>';
      $('span', b).textContent = b.disabled ? `Niveau ${need}` : name;
      C.still(kit.three, kvLook, id).then((src) => { $('img', b).src = src; }, () => {});
      b.addEventListener('click', () => pickSticker(id));
      return b;
    }));
    closeModal('#kv-share-modal');
    show('#sticker-modal');
    pickSticker('wave');
  });
  $('#sticker-close').addEventListener('click', () => closeModal('#sticker-modal'));
  $('#sticker-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await (await fetch(stickerUrl)).blob() })]);
      toast('Autocollant copié : colle-le où tu veux', 'ok');
      k.statBump('shares');
    } catch { toast('Impossible de copier l’image. Utilise « Enregistrer ».', 'err'); }
  });
  $('#sticker-save').addEventListener('click', async () => {
    const r = await k.konvertoSave(stickerUrl);
    if (r.error) return toast(r.error, 'err');
    if (r.path) { toast('Image enregistrée', 'ok'); k.statBump('shares'); }
  });

  $('#fr-signin').addEventListener('click', () => (account.user ? showView('profile') : openAuth('welcome')));
  $('#fr-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('#fr-add-q').value.trim();
    if (!q) return $('#fr-add-q').focus();
    const r = await k.friendsAdd(q);
    if (r.error) return toast(r.error, 'err');
    $('#fr-add-q').value = '';
    toast(r.accepted ? `@${r.accepted} est maintenant ton ami` : `Demande envoyée à @${r.sent}`, 'ok');
    refreshFriends();
  });

  /* --- Envois : la liste --- */
  function renderMoves() {
    const rows = [];
    for (const t of friends.transfers) {
      if (moves.has(t.id)) continue;
      rows.push(personRow(t.fromPseudo, `${t.name} · ${nice.size(t.size)}`, [
        ['Recevoir', 'primary', () => receiveFile(t)],
        ['Refuser', 'ghost', act(() => k.sendDelete(t.id))],
      ]));
    }
    for (const m of moves.values()) {
      const li = personRow(m.who, '', m.done ? [] : [['Annuler', 'ghost', async () => m.stop('Envoi annulé')]]);
      if (m.phone) $('b', li).textContent = KV.t('Ton iPhone');
      li.classList.add('fr-move');
      $('.row-text span', li).textContent = `${m.name} · ${KV.t(m.text)}`;
      $('.fr-av', li).innerHTML = icon(m.out ? 'upload' : 'download', 'ic sm');
      const bar = document.createElement('span');
      bar.className = 'fr-bar';
      bar.style.setProperty('--p', m.size ? Math.min(1, m.sent / m.size) : 0);
      li.append(bar);
      if (m.file) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn ghost sm';
        b.textContent = 'Afficher';
        b.addEventListener('click', () => k.showItem(m.file));
        $('.fr-acts', li).append(b);
      }
      rows.push(li);
    }
    $('#fr-move-list').replaceChildren(...rows);
    $('#fr-moves').hidden = !rows.length;
  }
  let movePaint = 0;
  // Pas de requestAnimationFrame : il s'arrête quand la fenêtre est cachée, et l'envoi continue
  const paintMoves = () => { if (!movePaint) movePaint = setTimeout(() => { movePaint = 0; renderMoves(); }, 120); };

  /* --- Envois : la connexion directe --- */
  const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
  const PIECE = 16 * 1024; // morceaux que les deux systèmes acceptent
  const READ = 1024 * 1024;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const T = window.__TAURI__;
  function gathered(pc) {
    return new Promise((res) => {
      if (pc.iceGatheringState === 'complete') return res();
      const t = setTimeout(res, 5000);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
    });
  }
  function opened(dc, ms) {
    return new Promise((res, rej) => {
      if (dc.readyState === 'open') return res();
      const t = setTimeout(() => rej(new Error('Connexion directe impossible avec ton ami. Réessaie, ou depuis un autre réseau.')), ms);
      dc.addEventListener('open', () => { clearTimeout(t); res(); }, { once: true });
    });
  }
  const drained = (dc) => new Promise((res) => { dc.bufferedAmountLowThreshold = READ; dc.addEventListener('bufferedamountlow', res, { once: true }); });
  function newMove(m) {
    const move = { sent: 0, text: 'Connexion…', done: false, stopped: false, ...m };
    move.stop = (why) => { if (move.done) return; move.stopped = why; move.finish(why, true); };
    move.finish = (text, bad) => {
      if (move.done) return;
      move.done = true;
      move.text = text;
      try { move.pc?.close(); } catch { /* déjà fermée */ }
      move.cleanup?.(!bad);
      if (bad) toast(text, 'err');
      paintMoves();
      setTimeout(() => { moves.delete(move.id); paintMoves(); }, bad ? 8000 : 60000);
    };
    moves.set(move.id, move);
    paintMoves();
    return move;
  }
  const rate = (m) => {
    const s = (performance.now() - m.t0) / 1000;
    return `${Math.floor((m.sent / Math.max(1, m.size)) * 100)} % · ${nice.size(s > 0.5 ? m.sent / s : 0)}/s`;
  };

  // Le fichier part morceau par morceau, puis l'autre appareil confirme
  async function pump(dc, file, m) {
    const ack = new Promise((res) => dc.addEventListener('message', (e) => res(typeof e.data === 'string' ? JSON.parse(e.data) : {})));
    dc.send(JSON.stringify({ name: file.name, size: file.size }));
    m.t0 = performance.now();
    while (m.sent < file.size) {
      if (m.stopped) throw new Error(m.stopped);
      if (dc.readyState !== 'open') throw new Error('La connexion avec ton ami a été coupée');
      const buf = new Uint8Array(await T.core.invoke('send_chunk', { path: file.path, offset: m.sent, len: READ }));
      if (!buf.length) throw new Error('Le fichier n’a pas pu être lu');
      for (let i = 0; i < buf.length; i += PIECE) {
        if (dc.bufferedAmount > 4 * READ) await drained(dc);
        dc.send(buf.subarray(i, i + PIECE));
      }
      m.sent += buf.length;
      m.text = rate(m);
      paintMoves();
    }
    dc.send(JSON.stringify({ end: true }));
    m.text = 'Vérification…';
    paintMoves();
    const done = await Promise.race([ack, wait(120000).then(() => ({}))]);
    if (!done.ok) throw new Error(done.error || 'Ton ami n’a pas reçu le fichier en entier');
  }

  async function sendFile(f, file) {
    if (!window.RTCPeerConnection || !T) return toast('L’envoi direct n’est pas disponible sur cet ordinateur', 'err');
    const m = newMove({ id: `out-${Date.now()}`, out: true, who: f.pseudo, name: file.name, size: file.size });
    try {
      const pc = (m.pc = new RTCPeerConnection(ICE));
      const dc = pc.createDataChannel('konvert', { ordered: true });
      dc.binaryType = 'arraybuffer';
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      const r = await k.sendCreate(f.uid, file.name, file.size, pc.localDescription.sdp);
      if (r.error) throw new Error(r.error);
      m.doc = r.id;
      m.cleanup = () => k.sendDelete(r.id);
      m.text = `En attente de @${f.pseudo}…`;
      paintMoves();
      const until = Date.now() + 5 * 60e3;
      for (;;) {
        await wait(2000);
        if (m.stopped) return;
        const g = await k.sendGet(r.id);
        if (g.status === 'answer') { await pc.setRemoteDescription({ type: 'answer', sdp: g.answer }); break; }
        if (g.status === 'gone') return m.finish(`@${f.pseudo} a refusé le fichier`, true);
        if (Date.now() > until) return m.finish(`@${f.pseudo} n’a pas répondu`, true);
      }
      await opened(dc, 25000);
      await pump(dc, file, m);
      m.finish(`Envoyé à @${f.pseudo}`);
      toast(`${file.name} envoyé à @${f.pseudo}`, 'ok');
    } catch (e) {
      m.finish(e.message || 'L’envoi n’a pas marché', true);
    }
  }

  async function receiveFile(t) {
    if (!window.RTCPeerConnection || !T) return toast('L’envoi direct n’est pas disponible sur cet ordinateur', 'err');
    const m = newMove({ id: t.id, out: false, who: t.fromPseudo, name: t.name, size: t.size });
    let begun = false;
    m.cleanup = (ok) => { if (begun && !ok) k.recvEnd(t.id, false); k.sendDelete(t.id); };
    try {
      const g = await k.sendGet(t.id);
      if (g.status !== 'offer') throw new Error('Cet envoi n’existe plus');
      const b = await k.recvBegin(t.id, g.name, g.size);
      if (b.error) throw new Error(b.error);
      begun = true;
      const pc = (m.pc = new RTCPeerConnection(ICE));
      const channel = new Promise((res) => (pc.ondatachannel = (e) => res(e.channel)));
      await pc.setRemoteDescription({ type: 'offer', sdp: g.offer });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      const a = await k.sendAnswer(t.id, pc.localDescription.sdp);
      if (a.error) throw new Error(a.error);
      const dc = await Promise.race([channel, wait(30000).then(() => null)]);
      if (!dc) throw new Error('Connexion directe impossible avec ton ami. Réessaie, ou depuis un autre réseau.');
      dc.binaryType = 'arraybuffer';
      m.t0 = performance.now();
      m.file = await drain(dc, t.id, m, () => { begun = false; });
      m.finish(`Reçu de @${t.fromPseudo}`);
      toast(`${t.name} reçu de @${t.fromPseudo}`, 'ok');
      refreshLibrary();
    } catch (e) {
      m.finish(e.message || 'La réception n’a pas marché', true);
    }
  }
  // Le fichier arrive morceau par morceau et s'écrit au fur et à mesure
  async function drain(dc, id, m, written) {
      let pending = [];
      let pendingLen = 0;
      let chain = Promise.resolve();
      let file = '';
      const flush = () => {
        if (!pendingLen) return chain;
        const all = new Uint8Array(pendingLen);
        let o = 0;
        for (const p of pending) { all.set(p, o); o += p.length; }
        pending = [];
        pendingLen = 0;
        chain = chain.then(() => T.core.invoke('recv_chunk', all, { headers: { 'x-id': id } }));
        return chain;
      };
      await new Promise((res, rej) => {
        dc.addEventListener('close', () => rej(new Error('La connexion avec ton ami a été coupée')));
        dc.addEventListener('message', async (e) => {
          if (typeof e.data === 'string') {
            const msg = JSON.parse(e.data);
            if (!msg.end) return;
            try {
              await flush();
              const r = await k.recvEnd(id, true);
              written();
              dc.send(JSON.stringify(r.error ? { ok: false, error: r.error } : { ok: true }));
              if (r.error) return rej(new Error(r.error));
              file = r.file;
              res();
            } catch (err) { rej(err); }
            return;
          }
          const piece = new Uint8Array(e.data);
          pending.push(piece);
          pendingLen += piece.length;
          m.sent += piece.length;
          if (pendingLen >= READ) flush().catch(rej);
          m.text = rate(m);
          paintMoves();
        });
      });
      return file;
  }

  /* --- Liens envoyés depuis l'iPhone --- */
  // Le téléphone laisse un lien, cet ordinateur le télécharge puis lui passe le fichier en direct
  const remotes = new Map(); // id du lien -> { job, file, until, busy, said, queue, last }
  // Une écriture à la fois par lien : lancées ensemble, « 40 % » et « prêt » se gênent et l'une des deux se perd
  function tellPhone(id, patch) {
    const o = remotes.get(id) || {};
    return (o.queue = (o.queue || Promise.resolve()).then(() => k.remoteSet(id, patch)).catch((e) => ({ error: String(e) })));
  }
  // La fin (prêt ou erreur) doit arriver : tant qu'elle n'est pas passée, watchPhone la renvoie
  async function endPhone(id, patch) {
    const o = remotes.get(id);
    if (!o) return;
    o.last = patch;
    const r = await tellPhone(id, patch);
    if (!r?.error && o.last === patch) o.last = null;
  }
  let remoteTimer = 0;
  async function watchPhone() {
    clearTimeout(remoteTimer);
    if (signedIn()) {
      const r = await k.remoteList();
      $('#phone-off').hidden = !r?.on;
      if (!r || r.on === false) return; // aucun iPhone relié : on ne demande plus rien
      for (const x of r.list || []) {
        if (x.state === 'new' && !remotes.has(x.id)) takeLink(x);
        if (x.state === 'want') handOver(x);
        const last = remotes.get(x.id)?.last;
        if (x.state === 'taken' && last) await endPhone(x.id, last);
      }
      const known = new Set((r.list || []).map((x) => x.id));
      if (r.list) for (const id of remotes.keys()) if (!known.has(id)) remotes.delete(id);
    }
    // Un fichier attend d'être récupéré : on regarde plus souvent
    const soon = [...remotes.values()].some((o) => o.last || o.job && (!o.over || o.until > Date.now()));
    remoteTimer = setTimeout(watchPhone, soon ? 4000 : 15000);
  }
  async function takeLink(x) {
    const o = {};
    remotes.set(x.id, o);
    const t = await k.remoteSet(x.id, { state: 'taken' });
    if (t?.error) return; // un autre ordinateur l'a déjà pris
    const ctx = x.kind === 'convert' ? 'cv' : 'dl';
    if (x.kind === 'set') return phoneSet(x);
    if ((ctx === 'dl' && !/^https?:\/\//.test(x.url)) || !FORMATS[x.format]) return endPhone(x.id, { state: 'error', error: KV.t('Lien refusé') });
    const w = phoneOpts(x);
    const text = (v, n) => String(v ?? '').slice(0, n);
    const options = w.o ? clean(x.format, ctx, w.o) : { ...optionsOf(ctx, x.format) };
    if (ctx === 'cv') return phoneConvert(x, o, { filename: text(w.n, 120), format: x.format, options, start: text(w.a, 12), end: text(w.b, 12), crop: /^\d+:\d+b?$/.test(w.crop) ? w.crop : '', targetMB: /^\d{1,4}$/.test(w.mb) ? String(w.mb) : '', tempo: [0.5, 0.75, 1, 1.25, 1.5, 2].includes(+w.tempo) ? +w.tempo : 1, rotate: PHONE_TURNS.has(w.rot) ? w.rot : '', mute: !!w.mute, steady: !!w.st, burn: !!w.bo && FORMATS[x.format].kind === 'video', phone: true });
    toast('Ton iPhone t’envoie un lien');
    o.many = !!(w.pl || w.ch);
    o.job = await k.download({ url: x.url, remote: true, filename: text(w.n, 120), clipStart: text(w.a, 12), clipEnd: text(w.b, 12), format: x.format, options, noWatermark: isTikTok(x.url) && !!options.nowm, metadata: w.meta !== false, playlist: !!w.pl, playlistItems: '', subsFile: !!w.subs, sponsors: !!w.sp, chapters: !!w.ch && !w.pl, burnLang: ['fr', 'en', 'de', 'es'].includes(w.bl) ? w.bl : '' });
    if (jobState.has(o.job)) phoneJob(jobState.get(o.job));
  }
  const PHONE_TURNS = new Set([...$('#cv-rotate').options].map((e) => e.value));
  function phoneOpts(x) {
    try { return JSON.parse(x.opts || '{}') || {}; } catch { return {}; }
  }
  // Un fichier à convertir : il arrive en direct, l'ordinateur le convertit, puis il repart comme un téléchargement
  async function phoneConvert(x, o, job) {
    const m = newMove({ id: `phone-in-${x.id}`, out: false, who: '', phone: true, name: x.name || KV.t('Fichier'), size: +x.size || 0 });
    let begun = false;
    m.cleanup = (ok) => { if (begun && !ok) k.recvEnd(x.id, false); };
    try {
      if (!window.RTCPeerConnection || !T) throw new Error('L’envoi direct n’est pas disponible sur cet ordinateur');
      const b = await k.recvBegin(x.id, x.name, +x.size || 0, true);
      if (b.error) throw new Error(b.error);
      begun = true;
      const pc = (m.pc = new RTCPeerConnection(ICE));
      const channel = new Promise((res) => (pc.ondatachannel = (e) => res(e.channel)));
      await pc.setRemoteDescription({ type: 'offer', sdp: x.offer });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      const r = await tellPhone(x.id, { state: 'taken', percent: '0', answer: pc.localDescription.sdp });
      if (r?.error) throw new Error(r.error);
      const dc = await Promise.race([channel, wait(30000).then(() => null)]);
      if (!dc) throw new Error('Connexion directe impossible avec ton iPhone. Mets-les sur le même Wi-Fi.');
      dc.binaryType = 'arraybuffer';
      m.t0 = performance.now();
      const input = await drain(dc, x.id, m, () => { begun = false; });
      m.finish('Reçu de ton iPhone');
      o.job = await k.convert({ ...job, input });
      if (jobState.has(o.job)) phoneJob(jobState.get(o.job));
    } catch (e) {
      m.finish(e.message || 'La réception n’a pas marché', true);
      o.over = true;
      endPhone(x.id, { state: 'error', error: KV.t(e.message || 'La réception n’a pas marché') });
    }
  }
  // Réglages de cet ordinateur changés depuis le téléphone
  async function phoneSet(x) {
    const w = phoneOpts(x);
    const patch = {};
    for (const [key, sel] of [['parallel', '#set-parallel'], ['rateLimit', '#set-rate'], ['nameTemplate', '#set-name']]) {
      if ([...$(sel).options].some((e) => e.value === String(w[key]))) patch[key] = String(w[key]);
    }
    if (Object.keys(patch).length) { await k.setSettings(patch); await loadSettings(); toast('Réglages changés depuis ton iPhone'); }
    const r = w.repair ? await k.ytdlpUpdate() : null;
    await endPhone(x.id, r?.error ? { state: 'error', error: KV.t(r.error) } : { state: 'done', name: 'ok' });
    syncSoon(500);
  }
  async function phoneJob(d) {
    const e = [...remotes].find(([, o]) => o.job === d.id);
    if (!e || e[1].file || e[1].over) return;
    const [id, o] = e;
    // jobState peut ne pas encore avoir ce message : l'ordre des écoutes change d'un lancement à l'autre
    const s = { ...jobState.get(d.id), ...d };
    if (s.status === 'done') {
      o.over = true;
      // Une playlist reste sur l'ordinateur : trop de fichiers à passer un par un
      if (o.many && s.count > 1) return endPhone(id, { state: 'done', name: s.title || 'Playlist', size: '0' });
      const f = s.file ? await k.sendInfo(s.file) : { error: 'Fichier introuvable' };
      if (f.error) return endPhone(id, { state: 'error', error: KV.t(f.error) });
      o.file = f;
      o.until = Date.now() + 10 * 60e3;
      await endPhone(id, { state: 'done', name: f.name, size: String(f.size) });
      watchPhone();
    } else if (s.status === 'error' || s.status === 'cancelled') {
      o.over = true;
      endPhone(id, { state: 'error', error: KV.t(s.status === 'cancelled' ? 'Annulé sur l’ordinateur' : s.error || 'Le téléchargement n’a pas marché') });
    } else if (s.percent > 0 && !(Date.now() - o.said < 4000)) {
      o.said = Date.now();
      tellPhone(id, { state: 'taken', percent: String(Math.round(s.percent)) });
    }
  }
  k.onJob(phoneJob);
  async function handOver(x) {
    const o = remotes.get(x.id);
    if (!o?.file || o.busy) return;
    if (!window.RTCPeerConnection || !T) return k.remoteSet(x.id, { state: 'error', error: KV.t('L’envoi direct n’est pas disponible sur cet ordinateur') });
    o.busy = true;
    const m = newMove({ id: `phone-${x.id}`, out: true, who: '', phone: true, name: o.file.name, size: o.file.size });
    try {
      const pc = (m.pc = new RTCPeerConnection(ICE));
      const channel = new Promise((res) => (pc.ondatachannel = (e) => res(e.channel)));
      await pc.setRemoteDescription({ type: 'offer', sdp: x.offer });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      const r = await tellPhone(x.id, { state: 'go', answer: pc.localDescription.sdp });
      if (r?.error) throw new Error(r.error);
      const dc = await Promise.race([channel, wait(30000).then(() => null)]);
      if (!dc) throw new Error('Connexion directe impossible avec ton iPhone. Mets-les sur le même Wi-Fi.');
      dc.binaryType = 'arraybuffer';
      await opened(dc, 25000);
      await pump(dc, o.file, m);
      m.finish('Envoyé à ton iPhone');
    } catch (e) {
      m.finish(e.message || 'L’envoi n’a pas marché', true);
      o.until = Date.now() + 10 * 60e3; // il peut réessayer
    }
    o.busy = false;
  }
  $('#phone-link').addEventListener('click', async (e) => {
    if (!signedIn()) return account.user ? showView('profile') : openAuth('welcome');
    const b = e.currentTarget;
    b.disabled = true;
    const r = await k.phoneCode();
    b.disabled = false;
    if (r?.error) return toast(r.error, 'err');
    $('#phone-code').textContent = `${r.code.slice(0, 4)} ${r.code.slice(4)}`;
    const m = $('#phone-modal');
    m.hidden = false;
    m.classList.remove('leaving');
    watchPhone();
  });
  $('#phone-off').addEventListener('click', async () => {
    await k.phoneOff();
    $('#phone-off').hidden = true;
    toast('Konvert ne prend plus les liens de ton iPhone', 'ok');
  });
  $('#phone-close').addEventListener('click', () => closeModal('#phone-modal'));
  setTimeout(watchPhone, 5000);

  // Démarrage : réglages puis statistiques
  (async () => {
    const s = await k.getSettings();
    settingsCache = { ...s, ...settingsCache };
    fameEarned = { ...(s.trophies || {}) };
    kvNew = s.kvNew || [];
    fame = withWeekly(W.evaluate({}, fameEarned));
    kvLook = s.konvertoLook || kvLook;
    fameOnStats(await k.stats());
  })();

  urlInput.focus();
})();
