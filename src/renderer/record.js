// Enregistrer l'écran (ordinateur). Mac : l'enregistreur du système, lancé par le moteur.
// Windows : la fenêtre choisit quoi montrer, enregistre ici, et le moteur écrit le fichier au fur et à mesure.
window.KRecord = (h) => {
  const { k, $, toast, done, show, close } = h;
  const T = window.__TAURI__;
  const say = (r) => { if (r?.error) throw new Error(r.error); return r; };
  const pref = (key, off) => (localStorage[key] ?? (off ? '0' : '1')) === '1';
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  let can = null;
  let live = null; // { from, web }
  let step = ''; // '', 'count', 'live', 'end'
  let timer = 0;

  k.recordOptions().then((o) => {
    if (!o || typeof o.native !== 'boolean') return;
    can = o;
    $('#record-open').hidden = false;
    $('#rec-screen').replaceChildren(...Array.from({ length: o.screens }, (_, i) => new Option(i ? `Écran ${i + 1}` : 'Écran principal', i + 1)));
    $('#rec-screen-row').hidden = !o.native || o.screens < 2;
    $('#rec-sound-row').hidden = !o.sound;
    $('#rec-hint').textContent = o.native
      ? 'La première fois, le Mac te demande d’autoriser l’enregistrement de l’écran'
      : 'Tu choisis l’écran ou la fenêtre juste après. Pour le son, coche aussi l’audio dans cette fenêtre';
  });

  function ask() {
    if (!can) return;
    if (step) return toast('Un enregistrement est déjà en cours');
    $('#rec-mic').checked = pref('konvertRecMic', true);
    $('#rec-sound').checked = pref('konvertRecSound');
    show('#record-modal');
  }
  $('#record-open').addEventListener('click', ask);
  $('#record-close').addEventListener('click', () => close('#record-modal'));
  $('#record-card').addEventListener('submit', (e) => {
    e.preventDefault();
    const o = { screen: Number($('#rec-screen').value) || 1, mic: $('#rec-mic').checked, sound: Boolean(can.sound) && $('#rec-sound').checked };
    localStorage.konvertRecMic = o.mic ? '1' : '0';
    localStorage.konvertRecSound = o.sound ? '1' : '0';
    close('#record-modal');
    start(o);
  });

  /* ---------- La petite barre : compte à rebours, durée, arrêter ---------- */
  const bar = $('#rec-bar');
  function paint(now, text = '') {
    step = now;
    clearInterval(timer);
    bar.hidden = !now;
    bar.dataset.step = now;
    $('#rec-stop').hidden = now === 'end';
    $('#rec-stop').textContent = now === 'count' ? 'Annuler' : 'Arrêter';
    $('#rec-text').textContent = text;
    if (now !== 'live') return;
    const tick = () => { $('#rec-text').textContent = clock((Date.now() - live.from) / 1000); };
    tick();
    timer = setInterval(tick, 500);
  }
  let giveUp = null;
  const wait = (ms) => new Promise((ok, no) => { const t = setTimeout(ok, ms); giveUp = () => { clearTimeout(t); no(null); }; });
  $('#rec-stop').addEventListener('click', () => (step === 'count' ? giveUp?.() : stop()));

  async function start(o) {
    let web = null;
    try {
      paint('count', 'Prépare ce que tu veux montrer');
      if (!can.native) web = await prepare(o);
      for (let n = 3; n; n--) { paint('count', `Ça commence dans ${n}`); await wait(1000); }
      // Konvert se range d'abord, pour ne pas être sur la vidéo
      await k.minimize();
      await wait(450);
      giveUp = null;
      if (web) { say(await k.recordOpen(web.ext)); web.go(); } else say(await k.recordStart(o));
      live = { from: Date.now(), web };
      paint('live');
    } catch (e) {
      giveUp = null;
      web?.free();
      paint('');
      if (e) { k.showWindow(); toast(problem(e), 'err'); }
    }
  }
  const problem = (e) => (e.name === 'NotAllowedError' ? 'Rien n’a été enregistré : aucun écran choisi, ou accès refusé' : e.name === 'NotFoundError' ? 'Aucun micro trouvé' : e.message);

  async function stop() {
    if (step !== 'live') return;
    const { web } = live;
    paint('end', 'Je prépare ta vidéo');
    try {
      const lost = web && (await web.end());
      const r = say(await k.recordStop());
      paint('');
      k.showWindow();
      done(r.path);
      toast(lost ? 'L’enregistrement s’est arrêté avant la fin. Ce qui a été filmé est gardé' : 'Ta vidéo est prête : coupe-la ou convertis-la', lost ? 'err' : 'ok');
    } catch (e) {
      paint('');
      k.showWindow();
      toast(e.message, 'err');
    }
    live = null;
  }
  k.onTrayRecord?.((on) => (on ? stop() : ask()));

  /* ---------- Windows : enregistrer depuis la fenêtre ---------- */
  async function prepare(o) {
    const open = [];
    let ctx = null;
    const free = () => { open.forEach((s) => s.getTracks().forEach((t) => t.stop())); ctx?.close().catch(() => {}); };
    try {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 60 } }, audio: o.sound, ...(o.sound && { systemAudio: 'include' }), selfBrowserSurface: 'exclude' });
      open.push(screen);
      if (o.mic) open.push(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }));
      const voices = open.filter((s) => s.getAudioTracks().length);
      let sound = voices[0]?.getAudioTracks() || [];
      if (voices.length > 1) {
        ctx = new AudioContext();
        await ctx.resume();
        const out = ctx.createMediaStreamDestination();
        voices.forEach((s) => ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())).connect(out));
        sound = out.stream.getAudioTracks();
      }
      const video = screen.getVideoTracks()[0];
      const { width = 1920, height = 1080 } = video.getSettings();
      const type = ['video/mp4;codecs=avc1.640034,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
      const mr = new MediaRecorder(new MediaStream([video, ...sound]), { mimeType: type, videoBitsPerSecond: Math.min(16e6, Math.max(4e6, Math.round(width * height * 4))), audioBitsPerSecond: 160000 });
      let chain = Promise.resolve();
      let lost = false;
      mr.ondataavailable = (e) => {
        if (!e.data.size) return;
        chain = chain.then(async () => T.core.invoke('record_chunk', new Uint8Array(await e.data.arrayBuffer()))).catch(() => { lost = true; if (mr.state !== 'inactive') stop(); });
      };
      mr.onerror = () => { lost = true; };
      const ended = new Promise((ok) => { mr.onstop = ok; });
      return {
        ext: type.includes('mp4') ? 'mp4' : 'webm',
        free,
        go() {
          // « Arrêter le partage », fenêtre filmée fermée, ou enregistreur qui s'arrête : on finit proprement
          video.addEventListener('ended', () => stop());
          ended.then(() => { if (step === 'live') { lost = true; stop(); } });
          mr.start(1000);
        },
        async end() {
          if (mr.state !== 'inactive') mr.stop();
          await ended;
          await chain;
          free();
          return lost;
        },
      };
    } catch (e) { free(); throw e; }
  }

  return { ask, get can() { return Boolean(can); } };
};
