// La maison d'un groupe : plus on se parle, plus elle se remplit. Tout le monde la décore.
// La fiche du groupe ne garde que ce qui a été changé de place ; le reste est à sa place d'origine.
(() => {
  // [nom, messages pour le gagner, place : pièce, x, z, huitième de tour (au mur : pièce, le long, hauteur, mur de gauche)]
  const ITEMS = {
    rug: ['Tapis', 0, [0, 0.5, 0.5, 0]], plant: ['Plante', 0, [0, -3.75, -3.75, 0]],
    pouf: ['Pouf', 15, [0, 3, 2.75, 0]], lamp: ['Lampe', 30, [0, 2.5, -3.75, 0]], sofa: ['Canapé', 50, [0, 0.25, -3.5, 0]],
    table: ['Table basse', 75, [0, 0.5, -1.25, 0]], tv: ['Télé', 100, [0, -3.75, -0.5, 2]], frame: ['Tableau', 130, [0, 0.25, 3.25, 0]],
    bed: ['Lit', 160, [1, -1.25, -2.5, 0]], lights: ['Guirlande', 200, [1, 1.25, 3.75, 0]], shelf: ['Étagère à livres', 250, [1, 1.75, -4, 0]],
    desk: ['Bureau', 310, [1, -3.75, 2.25, 2]], clock: ['Horloge néon', 380, [1, -0.25, 3.25, 1]], aquarium: ['Aquarium', 460, [1, 3.5, -3.75, 0]],
    tree: ['Oranger', 550, [2, -3, -3, 0]], fire: ['Feu de camp', 640, [2, 0.5, 0.25, 0]], bench: ['Banc', 740, [2, 0.5, -3.25, 0]],
    hammock: ['Hamac', 850, [2, -3.25, 1, 2]], arcade: ['Borne d’arcade', 980, [0, -3.75, 3.25, 2]], pool: ['Piscine', 1130, [2, 2.75, -2.5, 0]],
    jukebox: ['Jukebox', 1300, [0, 3.75, -3.75, 0]], fountain: ['Fontaine', 1500, [2, 3, 2.75, 0]], disco: ['Boule disco', 1750, [0, 0.5, 0.5, 0]],
    statue: ['Statue en or', 2100, [2, -3.25, 3.5, 1]],
  };
  const ROOMS = [['Salon', 0], ['Chambre', 160], ['Jardin', 550]];
  const WALL = ['frame', 'lights', 'clock'];
  const IDS = Object.keys(ITEMS);
  const won = (talk) => IDS.filter((id) => ITEMS[id][1] <= talk);
  const next = (talk) => { const id = IDS.find((x) => ITEMS[x][1] > talk); return id && { id, name: ITEMS[id][0], left: ITEMS[id][1] - talk, from: Math.max(0, ...IDS.map((x) => ITEMS[x][1]).filter((n) => n <= talk)), to: ITEMS[id][1] }; };
  // Écrit par n'importe qui dans le groupe : seules des places possibles passent. [-1] : rangé
  function parse(text) {
    let h = null;
    try { h = JSON.parse(text || 'null'); } catch { /* illisible */ }
    const p = {};
    for (const id of IDS) {
      const v = h?.p?.[id];
      if (!Array.isArray(v)) continue;
      if (v[0] === -1) { p[id] = [-1]; continue; }
      const [room, a, b, r] = v.map(Number);
      if (![0, 1, 2].includes(room) || ![a, b, r].every(Number.isFinite) || (WALL.includes(id) && room === 2)) continue;
      const lim = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
      p[id] = WALL.includes(id) ? [room, lim(a, -3.6, 3.6), lim(b, 1.4, 4.3), r ? 1 : 0] : [room, lim(a, -3.9, 3.9), lim(b, -3.9, 3.9), ((Math.round(r) % 8) + 8) % 8];
    }
    const w = [0, 1].map((i) => { const c = h?.w?.[i]; return Number.isInteger(c) && c >= 0 && c < 6 ? c : i; });
    return { p, w };
  }
  const look = (text) => {
    let l = text;
    if (typeof text === 'string') { try { l = JSON.parse(text); } catch { l = null; } }
    return { body: 'white', accent: 'orange', ...Object.fromEntries(Object.entries(l || {}).filter(([k, v]) => /^[a-z]{1,12}$/.test(k) && /^[a-z0-9]{1,16}$/.test(v))) };
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (tag === 'button') e.type = 'button'; if (text !== undefined) e.textContent = text; return e; };

  // d : { t, icon, kit3d(), people() → [{ uid, name, look, away }], swap(avant, après), fail(texte), saw(nombre), seen }
  function create(box, d) {
    const { t } = d;
    box.classList.add('hm');
    box.innerHTML = `<div class="hm-tabs" role="tablist"></div><div class="hm-stage"><canvas></canvas><div class="hm-names" translate="no"></div><div class="hm-wait"></div><div class="hm-tools" hidden></div></div>
      <div class="hm-next"><img alt=""><div><b></b><span class="hm-bar"><i></i></span></div><button class="btn sm ghost hm-edit" type="button"></button></div><div class="hm-walls" hidden></div><div class="hm-things"></div>`;
    const $ = (s) => box.querySelector(s);
    const [tabs, canvas, names, wait, tools, nextBox, editor, walls, grid] = ['.hm-tabs', 'canvas', '.hm-names', '.hm-wait', '.hm-tools', '.hm-next', '.hm-edit', '.hm-walls', '.hm-things'].map($);
    canvas.setAttribute('aria-label', t('La maison du groupe'));
    wait.textContent = t('Chargement…');
    let raw = '';
    let talk = 0;
    let room = 0;
    let edit = false;
    let view = null;
    let K = null;
    let shut = false;
    let drawn = '';
    const tags = new Map();
    const homeNow = () => parse(raw);
    const where = (h) => Object.fromEntries(won(talk).map((id) => [id, [...(h.p[id] || ITEMS[id][2])]]));
    // Applique mon changement sur ce que la maison est vraiment, même si quelqu'un décore en même temps
    async function change(fn) {
      let old = raw;
      for (let i = 0; i < 5; i++) {
        const h = parse(old);
        fn(h);
        const text = JSON.stringify(h);
        const r = await d.swap(old, text).catch((e) => ({ error: e.message }));
        if (shut) return;
        if (r?.error) { d.fail(r.error); break; }
        if (r?.ok) { raw = text; break; }
        old = raw = r?.text || '';
      }
      paint();
    }
    function tools2() {
      const id = view?.chosen;
      tools.hidden = !edit || !id;
      if (tools.hidden) return;
      const act = (icon, label, fn) => { const b = el('button', 'btn sm ghost'); b.innerHTML = d.icon(icon); b.append(t(label)); b.addEventListener('click', fn); return b; };
      tools.replaceChildren(el('b', '', t(ITEMS[id][0])), act('retry', 'Tourner', () => view.spin()), act('x', 'Ranger', () => { view.choose(''); change((h) => { h.p[id] = [-1]; }); }));
    }
    async function start() {
      try {
        K = await d.kit3d();
        if (shut) return;
        view = K.createHome(canvas, {
          moved: (id, p) => change((h) => { h.p[id] = [...p]; }),
          picked: () => tools2(),
          met: (uid) => { const e = tags.get(uid); e?.classList.add('on'); clearTimeout(e?.timer); if (e) e.timer = setTimeout(() => e.classList.remove('on'), 2500); },
          labels: (l) => l.forEach((p) => { const e = tags.get(p.uid); if (e) e.style.transform = `translate(${p.x * canvas.clientWidth}px, ${p.y * canvas.clientHeight}px) translate(-50%, -100%)`; }),
        });
        drawn = '';
        await scene();
        wait.hidden = true;
        paint();
      } catch { wait.textContent = t('La maison n’a pas pu s’ouvrir sur cet appareil'); }
    }
    async function scene() {
      if (!view) return;
      const h = homeNow();
      const people = d.people();
      const next3d = { room, wall: h.w[room], items: where(h), people };
      const key = JSON.stringify(next3d);
      if (key === drawn) return;
      drawn = key;
      names.replaceChildren(...people.map((p) => { const e = el('span', p.away ? 'away' : '', p.away ? `${p.name} · zzz` : p.name); tags.set(p.uid, e); return e; }));
      names.classList.toggle('many', people.length > 7);
      await view.set(next3d);
      if (!shut) tools2();
    }
    function paint() {
      if (shut) return;
      const h = homeNow();
      const have = won(talk);
      tabs.replaceChildren(...ROOMS.map(([name, need], i) => {
        const b = el('button', 'hm-tab');
        const open = talk >= need;
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', i === room);
        b.disabled = !open;
        if (!open) b.innerHTML = d.icon('lock');
        b.append(t(name));
        if (!open) b.title = t(`À ${need} messages`);
        b.addEventListener('click', () => { room = i; view?.choose(''); paint(); });
        return b;
      }));
      const n = next(talk);
      $('.hm-next b').textContent = n ? t(`${n.left > 1 ? `Encore ${n.left} messages` : 'Encore un message'} : ${t(n.name)}`) : t('Vous avez tout gagné. Quelle maison !');
      $('.hm-bar i').style.width = `${n ? ((talk - n.from) / (n.to - n.from)) * 100 : 100}%`;
      const img = $('.hm-next img');
      img.hidden = !n || !K;
      if (n && K && img.dataset.id !== n.id) { img.dataset.id = n.id; K.thing(n.id).then((u) => { img.src = u; }, () => {}); }
      editor.textContent = t(edit ? 'Terminé' : 'Décorer');
      editor.setAttribute('aria-pressed', edit);
      nextBox.classList.toggle('editing', edit);
      walls.hidden = !edit || room === 2;
      if (!walls.hidden && K) walls.replaceChildren(el('span', '', t('Murs')), ...K.WALLS.map((c, i) => { const b = el('button'); b.style.background = `#${c.toString(16).padStart(6, '0')}`; b.setAttribute('aria-label', `${t('Couleur')} ${i + 1}`); b.setAttribute('aria-pressed', h.w[room] === i); b.addEventListener('click', () => { const r = room; change((x) => { x.w[r] = i; }); }); return b; }));
      const pos = where(h);
      const max = d.seen || Infinity; // à la première visite, tout est nouveau : rien n'est signalé
      grid.replaceChildren(...IDS.map((id) => {
        const mine = have.includes(id);
        const b = el('button', `hm-it${mine ? '' : ' locked'}${mine && ITEMS[id][1] > max ? ' new' : ''}`);
        const small = el('small', '', mine ? (pos[id][0] < 0 ? t('Rangé') : t(ROOMS[pos[id][0]][0])) : t(`${ITEMS[id][1]} messages`));
        const pic = el('img');
        pic.alt = '';
        b.append(pic, el('span', '', t(ITEMS[id][0])), small);
        if (K) K.thing(id).then((u) => { pic.src = u; }, () => {});
        b.disabled = !mine;
        // En décorant : le poser dans la pièce affichée. Sinon : aller le voir.
        b.addEventListener('click', async () => {
          const at = pos[id][0];
          if (at === room) { if (edit) { view?.choose(id); tools2(); } return; }
          if (edit) {
            if (WALL.includes(id) && room === 2) return d.fail('Ce meuble s’accroche à un mur : choisis le salon ou la chambre');
            const home = ITEMS[id][2];
            const r = room;
            const p = home[0] === r ? [...home] : WALL.includes(id) ? [r, 0, 3, 0] : [r, 1.5, 1.5, 0];
            await change((x) => { x.p[id] = p; });
            view?.choose(id);
            return tools2();
          }
          if (at >= 0) { room = at; paint(); }
        });
        return b;
      }));
      scene();
    }
    editor.addEventListener('click', () => { edit = !edit; view?.edit(edit); tools2(); paint(); });
    start();
    return {
      // Ce que dit la fiche du groupe
      update(v) {
        const [a, b] = [won(talk).length, won(v.talk).length];
        const first = !drawn;
        if (!first && v.home === raw && v.talk === talk) return scene();
        raw = v.home || '';
        talk = v.talk || 0;
        paint();
        if (!first && b > a) view?.wave();
        d.saw(talk);
      },
      close() { shut = true; view?.dispose(); box.replaceChildren(); },
    };
  }
  window.KHome = { ITEMS, ROOMS, won, next, parse, look, create };
})();
