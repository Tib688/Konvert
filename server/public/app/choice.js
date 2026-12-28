// Le choix du format et de ses réglages : les mêmes que sur l'ordinateur (k/formats.js), qui fait le travail.
window.choice = (() => {
  const K = window.Konvert;
  const { t, $ } = K;
  const { FORMATS, fieldsFor, clean, estimateKbps } = window.KonvertFormats;
  const { open, ui } = window.pages;
  const { el } = ui;
  const GROUPS = [
    ['Vidéo', (f) => f.kind === 'video'],
    ['Son compressé', (f) => f.group === 'lossy'],
    ['Son sans perte', (f) => f.group === 'lossless'],
    ['Image animée', (f) => f.group === 'anim'],
    ['Image fixe', (f) => f.group === 'still'],
  ];
  const PRESETS = [
    ['Discord', '.mp4, moins de 10 Mo', { f: 'mp4', mb: '10' }],
    ['WhatsApp', '.mp4, moins de 16 Mo', { f: 'mp4', mb: '16' }],
    ['Instagram', '.mp4 en 4:5', { f: 'mp4', crop: '4:5' }],
    ['TikTok', '.mp4 vertical 9:16', { f: 'mp4', crop: '9:16' }],
    ['TikTok sans couper', '.mp4 vertical, bords floutés', { f: 'mp4', crop: '9:16b' }],
    ['Le son seul', '.mp3', { f: 'mp3' }],
    ['GIF', '.gif animé', { f: 'gif' }],
  ];
  // Gardés d'une fois sur l'autre : le format et ses réglages. Le reste ne vaut que pour l'envoi en cours.
  let kept = {};
  try { kept = JSON.parse(localStorage.konvertOpts || '{}') || {}; } catch { /* rien de gardé */ }
  kept.dl = { f: 'mp4', o: {}, ...kept.dl };
  kept.cv = { f: 'gif', o: {}, ...kept.cv };
  if (!FORMATS[kept.dl.f] || FORMATS[kept.dl.f].cvOnly) kept.dl.f = 'mp4';
  if (!FORMATS[kept.cv.f]) kept.cv.f = 'gif';
  const remember = () => { localStorage.konvertOpts = JSON.stringify(kept); };
  const once = { dl: {}, cv: {} }; // remis à zéro après chaque envoi
  const optionsOf = (ctx, f = kept[ctx].f) => clean(f, ctx, kept[ctx].o[f]);

  /* ---------- La page des formats ---------- */
  function page(ctx, title, foot) {
    const one = once[ctx];
    return open(title, (body, p) => {
      const f = kept[ctx].f;
      const F = FORMATS[f];
      const all = (more) => { Object.assign(one, more); };
      if (ctx === 'cv') {
        const row = el('div', 'chips');
        for (const [name, sub, set] of PRESETS) {
          const b = ui.button('chip two-lines', undefined, () => { kept.cv.f = set.f; remember(); Object.assign(one, { mb: '', crop: '' }, set); delete one.f; one.preset = name; p.draw(); });
          b.append(el('b', '', t(name)), el('span', '', t(sub)));
          b.setAttribute('aria-pressed', one.preset === name);
          row.append(b);
        }
        body.append(ui.head('Préréglages'), row);
      }
      body.append(ui.head(ctx === 'cv' ? 'Convertir en' : 'Format'));
      const grid = el('div', 'formats');
      for (const [name, is] of GROUPS) {
        const list = Object.entries(FORMATS).filter(([, x]) => is(x) && (ctx === 'cv' || !x.cvOnly));
        if (!list.length) continue;
        const row = el('div', 'chips wrap');
        for (const [id] of list) {
          const b = ui.button('chip', `.${id}`, () => { kept[ctx].f = id; one.preset = ''; remember(); p.draw(); });
          b.setAttribute('aria-pressed', id === f);
          row.append(b);
        }
        grid.append(el('p', 'small', t(name)), row);
      }
      const card = el('div', 'about');
      card.append(el('b', '', t(F.title)), el('p', '', t(F.about)));
      const facts = el('dl');
      for (const [a, b] of F.facts) facts.append(el('dt', '', t(a)), el('dd', '', t(b)));
      card.append(facts);
      body.append(grid, card, ui.head('Réglages du format'));

      // Les réglages du format : certains en cachent d'autres
      const o = optionsOf(ctx);
      const set = (id, v, again) => { o[id] = v; kept[ctx].o[f] = clean(f, ctx, o); remember(); if (again) p.draw(); };
      const rows = fieldsFor(f, ctx).filter((x) => !x.when || x.when(o)).map((x) => {
        if (x.type === 'switch') return ui.flip(x.label, x.hint, o[x.id], async (v) => set(x.id, v));
        if (x.type === 'number') return ui.type(`${t(x.label)} (${x.unit})`, x.hint, o[x.id], (v) => set(x.id, v), { type: 'number', inputMode: 'numeric', min: x.min, max: x.max });
        const cur = x.options.find(([v]) => v === o[x.id]);
        return ui.select(x.label, cur?.[2] || '', x.options.map(([v, l]) => [v, l]), o[x.id], (v) => set(x.id, v, true));
      });
      if (rows.length) body.append(ui.group(...rows));
      const kbps = F.kind === 'audio' ? estimateKbps(f, o) : null;
      if (kbps) body.append(ui.note(`${t('Débit prévu')} : ${kbps} kbps`));

      const still = F.group === 'still';
      const clip = el('div', 'set tall');
      const w = el('span');
      w.append(el('b', '', t(still ? 'Instant capturé' : 'Passage')), el('span', '', t(still ? 'Le moment de la vidéo à garder en image, par exemple 0:12' : 'Ne garder qu’une partie, par exemple de 0:05 à 0:12')));
      const ends = el('div', 'line');
      const time = (key, label) => { const i = Object.assign(el('input'), { value: one[key] || '', placeholder: key === 'a' ? '0:00' : t('fin'), inputMode: 'numeric', maxLength: 12 }); i.setAttribute('aria-label', t(label)); i.addEventListener('input', () => all({ [key]: i.value.trim() })); return i; };
      ends.append(time('a', 'Début'), ...(still ? [] : [time('b', 'Fin')]));
      clip.append(w, ends);
      const flip = (label, sub, key, def) => ui.flip(label, sub, one[key] ?? def, async (v) => all({ [key]: v }));
      const pick = (label, sub, key, options) => ui.select(label, sub, options, one[key] || '', (v) => all({ [key]: v, preset: '' }));
      body.append(ui.head('Pour tous les formats'), ui.group(
        ui.type('Nom du fichier', 'Vide : le nom d’origine', one.n || '', (v) => all({ n: v.trim() }), { placeholder: t('Nom d’origine'), maxLength: 120, autocapitalize: 'off' }),
        clip,
        ...(ctx === 'dl' ? [
          flip('Playlist entière', 'Les fichiers restent sur ton ordinateur', 'pl', false),
          flip('Titre, artiste et pochette', 'Ajoutés dans le fichier quand le site les donne', 'meta', true),
          F.kind === 'video' && flip('Sous-titres à part', 'Un fichier .srt à côté de la vidéo', 'subs', false),
          F.kind === 'video' && pick('Sous-titres dans l’image', 'Toujours visibles, prêts pour TikTok ou Instagram', 'bl', [['', 'Aucun'], ['fr', 'Français'], ['en', 'Anglais'], ['de', 'Allemand'], ['es', 'Espagnol']]),
          flip('Couper les sponsors', 'Sur YouTube : enlève les pubs glissées dans la vidéo, signalées par les spectateurs', 'sp', false),
          flip('Un fichier par chapitre', 'Un album ou un cours arrive découpé, sur ton ordinateur', 'ch', false),
        ] : [
          F.kind !== 'audio' && pick('Cadrage', 'Coupe les bords pour remplir la forme', 'crop', [['', 'Original'], ['1:1', 'Carré 1:1'], ['9:16', 'Vertical 9:16'], ['9:16b', 'Vertical, bords floutés'], ['4:5', 'Portrait 4:5'], ['16:9', 'Horizontal 16:9']]),
          F.kind === 'video' && pick('Taille maximale', 'Konvert règle la qualité pour que la vidéo tienne dedans', 'mb', [['', 'Pas de limite'], ...['8', '10', '16', '25', '50', '100'].map((n) => [n, `${n} Mo`])]),
          !still && pick('Vitesse', 'Accélère ou ralentit l’image et le son', 'tempo', [['0.5', 'Ralenti ×0,5'], ['0.75', 'Un peu lent ×0,75'], ['', 'Normale'], ['1.25', 'Un peu vite ×1,25'], ['1.5', 'Rapide ×1,5'], ['2', 'Très rapide ×2']]),
          F.kind !== 'audio' && pick('Rotation', 'Pour une vidéo filmée de travers ou à l’envers', 'rot', [['', 'Aucune'], ['cw', 'Quart de tour à droite'], ['ccw', 'Quart de tour à gauche'], ['180', 'Demi-tour'], ['hflip', 'Miroir gauche-droite'], ['vflip', 'Miroir haut-bas']]),
          F.kind === 'video' && flip('Couper le son', 'La vidéo devient muette', 'mute', false),
          F.kind === 'video' && flip('Stabiliser', 'Pour une vidéo qui tremble. Les bords sont un peu rognés', 'st', false),
          F.kind === 'video' && flip('Sous-titres dans l’image', 'Ceux que la vidéo contient, toujours visibles', 'bo', false),
        ]),
      ));
      if (foot) body.append(foot(p));
    }, paint);
  }
  function payload(ctx, many) {
    const { preset, ...one } = once[ctx];
    const out = { o: optionsOf(ctx) };
    for (const [key, v] of Object.entries(one)) if (v || (key === 'meta' && v === false)) out[key] = v;
    if (many) delete out.n; // un même nom pour plusieurs liens n'aurait pas de sens
    return { format: kept[ctx].f, opts: out };
  }

  /* ---------- La ligne sous « Vidéo / Son » ---------- */
  const line = ui.line('Format et réglages', ' ', () => page('dl', 'Format et réglages', () => ui.button('btn wide', t('C’est bon'), () => window.pages.top.close())));
  $('#dl-more').append(line);
  function paint() {
    const { f } = kept.dl;
    const o = optionsOf('dl');
    const one = once.dl;
    const first = fieldsFor(f, 'dl')[0];
    const said = first?.type === 'select' ? t(first.options.find(([v]) => v === o[first.id])[1]) : '';
    $('span span', line).textContent = [`.${f}`, said, one.a || one.b ? `${one.a || '0:00'} – ${one.b || t('fin')}` : '', one.pl ? t('Playlist entière') : '', one.n].filter(Boolean).join(' · ');
    const video = FORMATS[f].kind === 'video';
    for (const b of document.querySelectorAll('#fmt button')) b.setAttribute('aria-checked', (b.dataset.f === 'mp4') === video);
    K.quick.sync();
    K.where.sync();
  }
  paint();
  return {
    dl: (n) => payload('dl', n > 1),
    // « Vidéo » ou « Son » touché : on garde le format déjà choisi s'il est de cette sorte
    kind(f) { if ((FORMATS[kept.dl.f].kind === 'video') !== (f === 'mp4')) { kept.dl.f = f; remember(); } paint(); },
    reset(ctx) { once[ctx] = {}; paint(); },
    convert(file, go) {
      page('cv', 'Convertir', (p) => ui.button('btn wide', t('Convertir sur mon ordinateur'), () => { const { format, opts } = payload('cv'); once.cv = {}; p.close(); go(format, opts); }));
    },
  };
})();
