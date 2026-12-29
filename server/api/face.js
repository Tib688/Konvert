// Le Konverto d'un compte relié à Discord, pour la commande /konverto, et son rôle de niveau sur le serveur.
//   POST { idToken } : ce compte est-il relié ? L'app n'envoie rien de plus si la réponse est non.
//   POST { idToken, image } : garde l'image et met le rôle à jour. Le niveau est lu dans la base, jamais dans la demande.
const { openStore } = require('../lib/firebase');
const { give, discordOf } = require('../lib/levels');

const AUTH = process.env.AUTH_URL || 'https://identitytoolkit.googleapis.com/v1';
const KEY = 'AIzaSyAmxn3CwAJI51TSnSxEA2w5ZMeD8gaj4bI'; // clé publique du projet, la même que dans l'app
const PNG = /^data:image\/png;base64,(iVBORw0KGgo[A-Za-z0-9+/]+={0,2})$/;
const MAX = 700000; // un document de la base s'arrête à 1 Mo

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non prise en charge' });
  const { idToken, image } = req.body || {};
  const png = typeof image === 'string' && image.length <= MAX && PNG.exec(image)?.[1];
  if (typeof idToken !== 'string' || idToken.length > 5000 || (image !== undefined && !png)) return res.status(400).json({ error: 'Demande invalide' });
  try {
    const r = await fetch(`${AUTH}/accounts:lookup?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
    const uid = r.ok && (await r.json()).users?.[0]?.localId;
    if (!uid) return res.status(401).json({ error: 'Reconnecte-toi dans Konvert, puis réessaie.' });
    const db = await openStore();
    const id = await discordOf(db, uid);
    if (!id || !png) return res.status(200).json({ linked: Boolean(id) });
    await db.set(`botfaces/${uid}`, { png });
    const [look, home] = await Promise.all([db.get(`looks/${uid}`), db.get('bot/server')]);
    // Un compte Discord relié à un autre compte Konvert : c'est l'autre qui compte
    const other = uid.startsWith('discord:') && (await db.get(`botlinks/${id}`));
    if (look && !other) await give(home, id, look.level).catch((e) => console.error('rôle de niveau', e.message));
    return res.status(200).json({ linked: true });
  } catch (e) {
    console.error('konverto', e.message);
    return res.status(500).json({ error: 'Le serveur de Konvert a un souci. Réessaie dans un moment.' });
  }
};
