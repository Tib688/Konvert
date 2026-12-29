// Serveur de Konvert pour Discord (Vercel, gratuit).
//   POST { code, redirectUri } : « Se connecter avec Discord ». Le serveur, qui seul connaît le secret Discord,
//     vérifie qui est la personne, puis signe un jeton de connexion Firebase pour elle.
//   POST { idToken } : ce compte Konvert reçoit-il les nouveautés sur Discord ? Avec code : les recevoir. Avec off : ne plus les recevoir.
// Les secrets sont dans les variables d'environnement de Vercel, jamais dans ce fichier :
//   DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN, FIREBASE_SERVICE_ACCOUNT (le fichier JSON de la clé, en entier)
const { customToken, openStore } = require('../lib/firebase');
const { REDIRECT, whoIs, write } = require('../lib/discord');
const { give } = require('../lib/levels');

const AUTH = process.env.AUTH_URL || 'https://identitytoolkit.googleapis.com/v1';
const KEY = 'AIzaSyAmxn3CwAJI51TSnSxEA2w5ZMeD8gaj4bI'; // clé publique du projet, la même que dans l'app
const HELLO = {
  fr: 'C’est bon, ton Discord est relié à Konvert ! Je t’écrirai ici quand une nouvelle version sort. Tu peux couper ces messages dans les réglages de Konvert.',
  en: 'All set, your Discord is linked to Konvert! I’ll write to you here when a new version comes out. You can turn these messages off in Konvert’s settings.',
  de: 'Alles klar, dein Discord ist mit Konvert verbunden! Ich schreibe dir hier, wenn eine neue Version erscheint. Du kannst diese Nachrichten in den Einstellungen von Konvert ausschalten.',
};

// botlinks/{identifiant Discord} : le compte Konvert qui veut les nouveautés à cet endroit
async function link({ idToken, code, off, lang }, res) {
  const r = await fetch(`${AUTH}/accounts:lookup?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
  const me = r.ok && (await r.json()).users?.[0]?.localId;
  if (!me) return res.status(401).json({ error: 'Reconnecte-toi dans Konvert, puis réessaie.' });
  const db = await openStore();
  const had = await db.find('botlinks', 'uid', me);
  if (off) {
    const home = had.length && (await db.get('bot/server'));
    for (const l of had) {
      await db.take(`botlinks/${l.id}`);
      await give(home, l.id, 0).catch((e) => console.error('rôle de niveau', e.message));
    }
    await db.take(`botfaces/${me}`); // l'image de /konverto part avec
    return res.status(200).json({ linked: false });
  }
  if (!code) return res.status(200).json({ linked: had.length > 0, name: had[0]?.name || '' });
  const { user, status, error } = await whoIs(code);
  if (!user) return res.status(status).json({ error });
  if (!/^\d{5,25}$/.test(user.id)) return res.status(502).json({ error: 'Discord ne répond pas pour le moment. Réessaie dans un moment.' });
  for (const l of had) if (l.id !== user.id) {
    await db.take(`botlinks/${l.id}`);
    await give(await db.get('bot/server'), l.id, 0).catch((e) => console.error('rôle de niveau', e.message));
  }
  const name = String(user.username || '').slice(0, 60);
  await db.set(`botlinks/${user.id}`, { uid: me, name, since: had.find((l) => l.id === user.id)?.since || String(Date.now()) });
  // Un premier message : la personne voit tout de suite si le bot peut lui écrire
  const open = await write(user.id, { content: HELLO[lang] || HELLO.en, allowed_mentions: { parse: [] } }).catch((e) => { console.error('discord', e.message); return true; });
  return res.status(200).json({ linked: true, name, open });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non prise en charge' });
  const { code, redirectUri, idToken } = req.body || {};
  const good = typeof code === 'string' && code.length <= 200 && redirectUri === REDIRECT;
  if (idToken === undefined ? !good : typeof idToken !== 'string' || idToken.length > 5000 || (code !== undefined && !good)) return res.status(400).json({ error: 'Demande invalide' });

  try {
    if (idToken !== undefined) return await link(req.body, res);
    const { user: u, status, error } = await whoIs(code);
    if (!u) return res.status(status).json({ error });
    return res.status(200).json({
      customToken: customToken(`discord:${u.id}`, { provider: 'discord' }),
      profile: {
        username: u.username || '',
        name: u.global_name || u.username || '',
        email: u.verified ? u.email || '' : '',
        avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=256` : '',
      },
    });
  } catch (e) {
    console.error('discord', e.message);
    return res.status(500).json({ error: 'Le serveur de Konvert a un souci. Réessaie dans un moment.' });
  }
};
