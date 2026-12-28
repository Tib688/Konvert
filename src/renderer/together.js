// Regarder ensemble : chacun lit son propre fichier, et tout le monde reste au même endroit.
// La fiche de la discussion garde { play, pos } et l'heure du serveur à laquelle c'était vrai : chacun en déduit où il doit en être.
(() => {
  const HERE = 45000; // sans nouvelles depuis ce temps, la personne ne regarde plus
  const clock = (s) => { const n = Math.max(0, Math.floor(s || 0)); const [h, m, x] = [Math.floor(n / 3600), Math.floor(n / 60) % 60, String(n % 60).padStart(2, '0')]; return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };

  // box : où dessiner. d : { t, icon, me, nameOf(uid), quit(), send(vidéo) → { now, at }, alive() → { now }, fail(texte), over() }
  function create(box, d) {
    const { t } = d;
    box.classList.add('tg');
    box.innerHTML = `<div class="tg-stage"><video playsinline preload="auto"></video><button class="btn tg-tap" type="button" hidden></button><div class="tg-ask" hidden></div></div>
      <div class="tg-bar"><button class="tg-play" type="button"></button><input class="tg-seek" type="range" min="0" max="1" step="0.1" value="0"><time translate="no"></time><input class="tg-vol" type="range" min="0" max="1" step="0.05" value="1"><button class="tg-full" type="button"></button><button class="tg-quit" type="button"></button></div><p class="tg-who" translate="no"></p>`;
    const $ = (s) => box.querySelector(s);
    const [v, tap, ask, play, seek, time, vol, full, quit, who] = ['video', '.tg-tap', '.tg-ask', '.tg-play', '.tg-seek', 'time', '.tg-vol', '.tg-full', '.tg-quit', '.tg-who'].map($);
    tap.textContent = t('Appuie pour rejoindre');
    seek.setAttribute('aria-label', t('Avancer dans la vidéo'));
    vol.setAttribute('aria-label', t('Volume'));
    full.setAttribute('aria-label', t('Plein écran'));
    full.innerHTML = d.icon('pip');
    quit.innerHTML = d.icon('x');
    quit.setAttribute('aria-label', t('Arrêter de regarder'));
    quit.addEventListener('click', () => d.quit());
    let off = 0; // écart avec l'heure du serveur
    let video = null; // { n, s, d }
    let state = { play: false, pos: 0, at: 0 };
    let sending = 0;
    let drag = false;
    let beat = 0;
    let pulse = 0;
    let turn = 0;
    const now = () => Date.now() + off;
    const length = () => (Number.isFinite(v.duration) ? v.duration : 0);
    const target = () => Math.min(length() || Infinity, Math.max(0, state.play ? state.pos + (now() - state.at) / 1000 : state.pos));
    const learn = (r, from) => { const s = Date.parse(r?.now); if (s) off = s - (from + Date.now()) / 2; };

    function sync() {
      if (!v.src || v.readyState < 1 || v.seeking) return draw();
      const to = target();
      const gap = v.currentTime - to;
      if (state.play && to < length() - 0.1) {
        if (Math.abs(gap) > 0.8) v.currentTime = to;
        v.playbackRate = Math.abs(gap) > 0.8 || Math.abs(gap) < 0.12 ? 1 : gap > 0 ? 0.95 : 1.05; // un petit écart se rattrape sans saut
        if (v.paused && tap.hidden) v.play().catch((e) => { if (e.name === 'NotAllowedError') tap.hidden = false; });
      } else {
        if (!v.paused) v.pause();
        v.playbackRate = 1;
        if (Math.abs(gap) > 0.2) v.currentTime = to;
      }
      draw();
    }
    function draw() {
      const at = drag ? Number(seek.value) : v.currentTime || 0;
      const on = state.play && target() < length() - 0.1;
      if (play.dataset.on !== String(on)) { play.dataset.on = on; play.innerHTML = d.icon(on ? 'pause' : 'play'); play.setAttribute('aria-label', t(on ? 'Mettre en pause pour tout le monde' : 'Lancer pour tout le monde')); }
      seek.max = length() || 1;
      if (!drag) seek.value = at;
      time.textContent = `${clock(at)} / ${clock(length())}`;
    }
    // Lancer, mettre en pause ou avancer : pour tout le monde
    async function act(go, pos) {
      if (!video || !v.src) return;
      state = { play: go, pos, at: now() };
      const mine = ++turn;
      sync();
      sending += 1;
      const from = Date.now();
      let r;
      try { r = await d.send({ ...video, play: go, pos: Math.round(pos * 100) / 100 }); } catch (e) { r = { error: e.message }; }
      sending -= 1;
      if (r?.error) return d.fail(r.error);
      learn(r, from);
      if (mine === turn && Date.parse(r?.at)) state.at = Date.parse(r.at);
    }
    const flip = () => { const end = length() && target() >= length() - 0.1; act(end ? true : !state.play, end ? 0 : target()); };
    play.addEventListener('click', flip);
    v.addEventListener('click', flip);
    seek.addEventListener('input', () => { drag = true; draw(); });
    seek.addEventListener('change', () => { drag = false; act(state.play, Number(seek.value)); });
    vol.addEventListener('input', () => { v.volume = Number(vol.value); });
    full.addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : $('.tg-stage').requestFullscreen?.())?.catch?.(() => {}));
    tap.addEventListener('click', () => { tap.hidden = true; v.play().then(sync, () => { tap.hidden = false; }); });
    const here = async () => { const from = Date.now(); learn(await d.alive().catch(() => null), from); };

    function shut() {
      clearInterval(beat);
      clearInterval(pulse);
      v.pause();
      v.removeAttribute('src');
      v.load();
      if (document.fullscreenElement && box.contains(document.fullscreenElement)) document.exitFullscreen().catch(() => {});
      tap.hidden = true;
      video = null;
      box.hidden = true;
    }
    return {
      get video() { return video; },
      get ready() { return !!v.src; },
      // Il manque le fichier : ce qu'on peut faire. acts : [texte, action]
      ask(what, text, acts) {
        video = { n: what.n, s: what.s, d: what.d || 0 };
        box.hidden = false;
        box.classList.add('tg-off');
        const p = document.createElement('span');
        p.textContent = t(text);
        const b = document.createElement('b');
        b.textContent = what.n;
        b.setAttribute('translate', 'no');
        const row = document.createElement('div');
        row.append(...acts.map(([label, fn], i) => { const x = Object.assign(document.createElement('button'), { type: 'button', className: `btn sm${i ? ' ghost' : ' primary'}`, textContent: t(label) }); x.addEventListener('click', fn); return x; }));
        ask.replaceChildren(b, p, row);
        ask.hidden = false;
        who.textContent = '';
      },
      // Ouvre le fichier. Rend sa durée, ou lance une erreur si on ne peut pas le lire ici.
      async open(src, what) {
        clearInterval(beat);
        clearInterval(pulse);
        ask.hidden = true;
        tap.hidden = true;
        box.hidden = false;
        box.classList.remove('tg-off');
        video = { n: what.n, s: what.s, d: what.d || 0 };
        state = { play: false, pos: 0, at: 0 };
        const mine = video;
        await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error('Cette vidéo ne se lit pas ici. Convertis-la en MP4 et réessaie.')); v.src = src; v.load(); });
        v.onerror = null;
        if (video !== mine) return 0;
        if (!v.videoWidth) throw new Error('Cette vidéo ne se lit pas ici. Convertis-la en MP4 et réessaie.');
        if (video.d && Math.abs(video.d - length()) > 2) d.fail('Cette vidéo n’a pas la même durée que celle de ton ami. Vous risquez d’être décalés.');
        video.d ||= Math.round(length() * 100) / 100;
        beat = setInterval(sync, 400);
        pulse = setInterval(here, 20000);
        here();
        draw();
        return length();
      },
      start: () => act(false, 0),
      // Ce que dit la fiche de la discussion : { what, at, here }
      update(w) {
        if (!video) return;
        if (!w?.what) { if (!sending && state.at) { shut(); d.over(true); } return; }
        const at = Date.parse(w.at);
        if (v.src && !sending && at > state.at) {
          if (w.what.s !== video.s || w.what.n !== video.n) { shut(); d.over(false); return; }
          state = { play: w.what.play, pos: w.what.pos, at };
          sync();
        }
        const l = this.people(w);
        who.textContent = l.length ? t(`Avec ${l.map(d.nameOf).join(', ')}`) : t('En attente des autres…');
      },
      people: (w) => Object.entries(w?.here || {}).filter(([u, x]) => u !== d.me() && now() - Date.parse(x) < HERE).map(([u]) => u),
      close: shut,
    };
  }
  window.KTogether = { create };
})();
