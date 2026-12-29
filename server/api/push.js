// Notifications sur l'iPhone : message d'un ami, demande d'ami, fichier à recevoir, téléchargement prêt.
//   GET : la clé publique. POST { idToken, sub, lang } : ce téléphone veut être prévenu. POST { idToken, off } : il ne veut plus.
//   POST { idToken, kind, to | id } : prévenir quelqu'un. Le serveur vérifie d'abord dans la base que c'est vrai.
// Le contenu des messages n'est jamais lu ni envoyé.
const crypto = require('crypto');
const { openStore } = require('../lib/firebase');
const { keys, goodSub, send } = require('../lib/push');
const { allow, slow } = require('../lib/limit');

const AUTH = process.env.AUTH_URL || 'https://identitytoolkit.googleapis.com/v1';
const KEY = 'AIzaSyAmxn3CwAJI51TSnSxEA2w5ZMeD8gaj4bI'; // clé publique du projet, la même que dans l'app
const ID = /^[A-Za-z0-9:-]{6,64}$/;
const SAY = {
  message: { fr: ['@{p} t’a écrit', 'Ouvre Konvert pour lire son message'], en: ['@{p} wrote to you', 'Open Konvert to read the message'], de: ['@{p} hat dir geschrieben', 'Öffne Konvert, um die Nachricht zu lesen'] },
  group: { fr: ['{g}', '@{p} a écrit dans le groupe'], en: ['{g}', '@{p} wrote in the group'], de: ['{g}', '@{p} hat in der Gruppe geschrieben'] },
  call: { fr: ['{g}', '@{p} t’a mentionné'], en: ['{g}', '@{p} mentioned you'], de: ['{g}', '@{p} hat dich erwähnt'] },
  ask: { fr: ['@{p} veut être ton ami', 'Réponds dans Konvert'], en: ['@{p} wants to be your friend', 'Answer in Konvert'], de: ['@{p} möchte dein Freund sein', 'Antworte in Konvert'] },
  file: { fr: ['@{p} t’envoie un fichier', 'Ouvre Konvert dans les 5 minutes pour le recevoir'], en: ['@{p} is sending you a file', 'Open Konvert within 5 minutes to get it'], de: ['@{p} schickt dir eine Datei', 'Öffne Konvert innerhalb von 5 Minuten, um sie zu empfangen'] },
  soon: { fr: ['{g}', 'Votre soirée commence bientôt'], en: ['{g}', 'Your party starts soon'], de: ['{g}', 'Eure Party beginnt bald'] },
  now: { fr: ['{g}', 'Votre soirée commence maintenant'], en: ['{g}', 'Your party is starting now'], de: ['{g}', 'Eure Party beginnt jetzt'] },
  ready: { fr: ['Ton fichier est prêt', 'Ouvre Konvert pour le recevoir'], en: ['Your file is ready', 'Open Konvert to get it'], de: ['Deine Datei ist bereit', 'Öffne Konvert, um sie zu empfangen'] },
};
const place = (endpoint) => `subs/${crypto.createHash('sha256').update(endpoint).digest('hex')}`;

// Une soirée de groupe commence dans un quart d'heure, ou maintenant. N'importe quel Konvert ouvert le signale,
// le serveur vérifie la date dans l'épingle du groupe et n'écrit qu'une fois à chacun, sauf à qui a répondu « pas dispo ».
const MIN = 60000;
async function party(db, me, to, id) {
  if (!/^g-[0-9a-f]{32}$/.test(to || '') || !/^[0-9a-f]{32}$/.test(id || '')) return 0;
  const g = await db.get(`groups/${to}`);
  if (!g?.members?.includes(me)) return 0;
  const parse = (x) => { try { const l = JSON.parse(x || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
  const pin = parse(g.pins).find((p) => p?.i === id && Number.isSafeInteger(p.d));
  const gap = pin ? pin.d - Date.now() : NaN;
  if (!(gap <= 16 * MIN && gap >= -10 * MIN) || !(await db.has(`groups/${to}/messages/${id}`))) return 0;
  const say = gap > MIN ? 'soon' : 'now';
  if (!(await db.once(`parties/${id}-${say}`, Date.now() + 86400000))) return 0;
  const sent = await Promise.all(g.members.slice(0, 20).map(async (u) => {
    if (parse((await db.get(`groups/${to}/marks/${u}`))?.list).some(([m, a]) => m === id && a === 'v1')) return 0;
    const list = await db.find('subs', 'uid', u);
    const done = await Promise.all(list.map(async (s) => {
      const [title, body] = SAY[say][s.lang] || SAY[say].en;
      const ok = await send(JSON.parse(s.sub), { title: title.replace('{g}', () => g.name), body, tag: `party-${id}`, open: to }).catch(() => false);
      if (ok === 'gone') await db.take(`subs/${s.id}`);
      return ok === true;
    }));
    return done.filter(Boolean).length;
  }));
  return sent.reduce((a, b) => a + b, 0);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') return res.status(200).json({ key: keys().pub });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non prise en charge' });
    const { idToken, sub, off, lang, kind, to, id, at } = req.body || {};
    if (typeof idToken !== 'string' || idToken.length > 5000) return res.status(401).json({ error: 'Reconnecte-toi dans Konvert, puis réessaie.' });
    const r = await fetch(`${AUTH}/accounts:lookup?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
    const me = r.ok && (await r.json()).users?.[0]?.localId;
    if (!me) return res.status(401).json({ error: 'Reconnecte-toi dans Konvert, puis réessaie.' });
    if (!allow(`push ${me}`, 60, 60e3)) return slow(res);
    const db = await openStore();

    if (sub) {
      if (!goodSub(sub)) return res.status(400).json({ error: 'Les notifications ne marchent pas sur ce téléphone' });
      await db.set(place(sub.endpoint), { uid: me, sub: JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }), lang: ['fr', 'de'].includes(lang) ? lang : 'en' });
      return res.status(200).json({ on: true });
    }
    if (off) {
      const p = place(String(off));
      if ((await db.get(p))?.uid === me) await db.take(p);
      return res.status(200).json({ on: false });
    }

    if (kind === 'party') return res.status(200).json({ sent: await party(db, me, to, id) });
    const who = kind === 'ready' ? me : to;
    if (['call', 'soon', 'now'].includes(kind) || !Object.hasOwn(SAY, kind) || !ID.test(who || '') || (id !== undefined && !ID.test(id))) return res.status(400).json({ error: 'Demande incomplète' });
    // La même personne n'est pas dérangée sans fin : sa notification est déjà affichée
    if (!allow(`push ${me} ${who}`, 12, 60e3)) return res.status(200).json({ sent: 0 });
    // Un groupe : tous ceux qui ont quelque chose à y lire, si j'en fais partie
    const group = kind === 'group' && who.startsWith('g-') ? await db.get(`groups/${who}`) : null;
    if (kind === 'group' && !group?.members?.includes(me)) return res.status(200).json({ sent: 0 });
    // Rien ne part sans la trace correspondante dans la base : elle n'existe qu'entre amis
    const pair = me < who ? `${me}_${who}` : `${who}_${me}`;
    const real = kind === 'group' || (kind === 'message' ? (await db.get(`chats/${pair}`))?.unreadFor === who && (await db.get(`friends/${pair}`))
      : kind === 'ask' ? await db.get(`requests/${me}_${who}`)
        : await db.get(`${kind === 'file' ? 'transfers' : 'remote'}/${id}`).then((d) => (kind === 'file' ? d?.from === me && d.to === who : d?.uid === me && d.state === 'done')));
    if (!real) return res.status(200).json({ sent: 0 });
    const list = group ? (await Promise.all(group.unread.filter((u) => u !== me && group.members.includes(u)).slice(0, 20).map((u) => db.find('subs', 'uid', u)))).flat() : await db.find('subs', 'uid', who);
    if (!list.length) return res.status(200).json({ sent: 0 });
    const pseudo = kind === 'ready' ? '' : (await db.get(`users/${me}`))?.pseudo || '?';
    const done = await Promise.all(list.map(async (s) => {
      // Mentionné dans un groupe : sa notification le dit, et la suivante ne la remplace pas
      const say = group && Array.isArray(at) && at.includes(s.uid) ? 'call' : kind;
      const [title, body] = SAY[say][s.lang] || SAY[say].en;
      const ok = await send(JSON.parse(s.sub), { title: title.replace('{p}', pseudo).replace('{g}', () => group?.name), body: body.replace('{p}', pseudo), tag: `${say}-${kind === 'ready' ? id : group ? who : me}`, open: kind === 'message' ? me : group ? who : kind === 'ready' ? 'dl' : 'fr' }).catch((e) => { console.error('notification', e.message); return false; });
      if (ok === 'gone') await db.take(`subs/${s.id}`);
      return ok === true;
    }));
    return res.status(200).json({ sent: done.filter(Boolean).length });
  } catch (e) {
    console.error('notifications', e.message);
    return res.status(500).json({ error: 'Le serveur de Konvert a un souci. Réessaie dans un moment.' });
  }
};
