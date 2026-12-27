// Notifications de l'iPhone : seulement pour l'app posée sur l'écran d'accueil (iOS 16.4 et plus).
window.pings = (() => {
  const can = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const raw = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  const say = (body) => fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Le serveur ne répond pas. Réessaie dans un moment.'); return d; });
  // L'iPhone ne répond parfois jamais : on n'attend pas sans fin
  const soon = (p) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(new Error('L’iPhone n’a pas activé les notifications. Ferme Konvert, rouvre-le et réessaie.')), 15000); })]);
  const current = async () => (can() ? (await navigator.serviceWorker.ready).pushManager.getSubscription() : null);
  async function join(token) {
    const { key } = await fetch('/api/push').then((r) => r.json());
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    const old = sub?.options?.applicationServerKey;
    if (old && String(new Uint8Array(old)) !== String(raw(key))) { await sub.unsubscribe(); sub = null; }
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw(key) });
    await say({ idToken: await token(), sub: sub.toJSON(), lang: document.documentElement.lang });
    localStorage.konvertPings = '1';
  }
  return {
    can,
    on: () => can() && Notification.permission === 'granted' && localStorage.konvertPings === '1',
    // À appeler pendant un toucher : l'iPhone ne pose la question qu'à ce moment-là
    async enable(token) {
      if (!can()) throw new Error('Ouvre Konvert depuis ton écran d’accueil pour activer les notifications');
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications refusées. Tu peux les autoriser dans les Réglages de l’iPhone, à la page Konvert.');
      await soon(join(token));
    },
    async disable(token) {
      localStorage.removeItem('konvertPings');
      const sub = await current();
      if (!sub) return;
      await say({ idToken: await token(), off: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
    },
    // À chaque ouverture : l'iPhone change parfois d'adresse tout seul
    refresh(token) { if (this.on()) join(token).catch(() => {}); },
    // Prévenir quelqu'un : rien n'attend la réponse
    async ring(token, what) { try { await say({ idToken: await token(), ...what }); } catch { /* le message est déjà parti */ } },
  };
})();
