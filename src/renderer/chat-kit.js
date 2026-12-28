// Messages vocaux et réactions : la même mécanique sur l'ordinateur et sur le téléphone. Chacun garde son allure.
(() => {
  const HOME = new URL('img/react/', document.currentScript.src).href;
  const REACTIONS = [['love', 'J’adore'], ['haha', 'Trop drôle'], ['wow', 'Étonnant'], ['cool', 'La classe'], ['party', 'Bravo'], ['sad', 'Triste']];
  const MAX = 180; // secondes
  const BARS = 32;
  const face = (id) => `${HOME}${id}.webp`;
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  // Les réactions d'un message : la plus choisie d'abord. marks : { personne : { message : réaction } }
  function tally(marks, mid, me) {
    const out = new Map();
    for (const [uid, list] of Object.entries(marks || {})) {
      const id = list?.[mid];
      if (!REACTIONS.some((r) => r[0] === id)) continue;
      const e = out.get(id) || { id, who: [], mine: false };
      e.who.push(uid);
      if (uid === me) e.mine = true;
      out.set(id, e);
    }
    return [...out.values()].sort((a, b) => b.who.length - a.who.length);
  }

  /* ---------- Enregistrer ---------- */
  const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  // tick(secondes, niveau de 0 à 1) dix fois par seconde. À trois minutes, l'enregistrement s'arrête et attend.
  async function record(tick) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 64000 });
    const parts = [];
    const levels = [];
    mr.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    let ctx = null;
    let ear = null;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume?.();
      ear = ctx.createAnalyser();
      ear.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(ear);
    } catch { /* sans dessin du son */ }
    const wave = new Uint8Array(1024);
    let spent = 0;
    let from = performance.now();
    const length = () => Math.min(MAX, spent + (mr.state === 'recording' ? (performance.now() - from) / 1000 : 0));
    mr.start(1000);
    from = performance.now();
    const timer = setInterval(() => {
      if (mr.state !== 'recording') return;
      let top = 0;
      if (ear) { ear.getByteTimeDomainData(wave); for (const v of wave) top = Math.max(top, Math.abs(v - 128) / 128); }
      levels.push(top);
      const s = length();
      tick(s, Math.min(1, top * 1.8));
      if (s >= MAX) { spent = MAX; mr.pause(); }
    }, 100);
    const shut = () => { clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); ctx?.close().catch(() => {}); };
    return {
      cancel() { mr.onstop = null; if (mr.state !== 'inactive') mr.stop(); shut(); },
      stop: () => new Promise((done) => {
        const d = length();
        const end = () => { shut(); done({ blob: new Blob(parts, { type: mr.mimeType || type || 'audio/mp4' }), d: Math.max(1, Math.round(d)), short: d < 0.6, l: shape(levels) }); };
        mr.onstop = end;
        if (mr.state === 'inactive') end(); else mr.stop();
      }),
    };
  }
  function shape(levels) {
    const top = Math.max(0.05, ...levels);
    return Array.from({ length: BARS }, (_, i) => {
      const part = levels.slice(Math.floor((i * levels.length) / BARS), Math.max(Math.floor((i * levels.length) / BARS) + 1, Math.floor(((i + 1) * levels.length) / BARS)));
      return Math.min(9, Math.round((Math.max(0, ...part) / top) * 9));
    }).join('');
  }

  /* ---------- Écouter ---------- */
  // Un seul lecteur : lancer un message arrête l'autre
  const QUIET = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
  const audio = new Audio();
  const shown = new Map(); // message : son dessin à l'écran
  let now = null; // message en cours
  let beat = 0;
  function draw(id) {
    const s = shown.get(id);
    if (!s) return;
    const on = now === id;
    const at = on ? audio.currentTime : 0;
    const go = on && !audio.paused && !s.wait;
    s.box.style.setProperty('--p', Math.min(1, at / s.d));
    s.box.classList.toggle('on', go);
    s.time.textContent = clock(on && at ? at : s.d);
    s.seek.value = on ? at : 0;
    s.play.innerHTML = s.icon(go ? 'pause' : 'play');
    s.play.setAttribute('aria-label', go ? s.words[1] : s.words[0]);
    const bars = s.bars.children;
    for (let i = 0; i < bars.length; i++) bars[i].classList.toggle('past', on && (i + 0.5) / bars.length <= at / s.d);
  }
  const end = () => { clearInterval(beat); const id = now; now = null; if (id) draw(id); };
  audio.addEventListener('ended', () => { if (audio.src !== QUIET) end(); });
  audio.addEventListener('pause', () => { clearInterval(beat); if (now) draw(now); });
  audio.addEventListener('playing', () => { clearInterval(beat); beat = setInterval(() => draw(now), 80); });
  function quiet() { audio.pause(); end(); }
  // m : { id, file: { d, l } } ; load() donne l'adresse du son ; words : écouter, mettre en pause, avancer ; fail(erreur)
  function voice(m, { icon, load, words, fail }) {
    const box = document.createElement('div');
    box.className = 'vc';
    box.innerHTML = '<button class="vc-play" type="button"></button><span class="vc-line"><span class="vc-bars" aria-hidden="true"></span><input type="range" min="0" step="0.1" value="0"></span><time translate="no"></time>';
    const [play, line, time] = box.children;
    const [bars, seek] = line.children;
    const d = Math.max(1, m.file.d || 1);
    const l = (m.file.l || '').padEnd(BARS, '1').slice(0, BARS);
    for (const c of l) { const b = document.createElement('i'); b.style.height = `${14 + Number(c) * 9.5}%`; bars.append(b); }
    seek.max = d;
    seek.setAttribute('aria-label', words[2]);
    const s = { box, play, bars, seek, time, d, icon, words, wait: false };
    shown.set(m.id, s);
    async function start(at) {
      if (now !== m.id) {
        quiet();
        now = m.id;
        // Le téléphone n'accepte de jouer que ce qui part tout de suite après le toucher
        audio.src = QUIET;
        audio.play().catch(() => {});
        s.wait = true;
        box.classList.add('wait');
        try {
          const url = await load();
          if (now !== m.id) return;
          audio.src = url;
        } catch (e) { if (now === m.id) { now = null; fail(e); } return; } finally { s.wait = false; box.classList.remove('wait'); draw(m.id); }
      }
      if (at !== undefined) audio.currentTime = at;
      await audio.play().catch((e) => { if (e.name !== 'AbortError') { end(); fail(e); } });
      draw(m.id);
    }
    play.addEventListener('click', () => { if (now === m.id && !audio.paused && !s.wait) audio.pause(); else if (!s.wait) start(); });
    seek.addEventListener('change', () => { if (!s.wait) start(Number(seek.value)); });
    draw(m.id);
    return box;
  }
  window.KChat = { REACTIONS, MAX, face, clock, tally, canRecord, record, voice, quiet };
})();
