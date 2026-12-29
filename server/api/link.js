// Relier un iPhone au compte Konvert, sans retaper de mot de passe.
//   L'ordinateur envoie { idToken } : il reçoit un code court.
//   Le téléphone envoie { code } : il est connecté au même compte.
// Le code marche une seule fois, pendant 10 minutes. Seule son empreinte est gardée.
const crypto = require('crypto');
const { customToken, openStore } = require('../lib/firebase');
const { allow, from, slow } = require('../lib/limit');

const AUTH = process.env.AUTH_URL || 'https://identitytoolkit.googleapis.com/v1';
const KEY = 'AIzaSyAmxn3CwAJI51TSnSxEA2w5ZMeD8gaj4bI'; // clé publique du projet, la même que dans l'app
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans I, O, 0 ni 1
const LAST = 10 * 60e3;

const place = (code) => `pair/${crypto.createHash('sha256').update(code).digest('hex')}`;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non prise en charge' });
  const { idToken, code } = req.body || {};
  try {
    if (typeof idToken === 'string' && idToken.length < 5000) {
      const r = await fetch(`${AUTH}/accounts:lookup?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
      const uid = r.ok && (await r.json()).users?.[0]?.localId;
      if (uid && !allow(`code ${uid}`, 10, 600e3)) return slow(res);
      if (!uid) return res.status(401).json({ error: 'Reconnecte-toi dans Konvert, puis réessaie.' });
      const fresh = Array.from({ length: 8 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
      await (await openStore()).set(place(fresh), { uid, until: String(Date.now() + LAST) });
      return res.status(200).json({ code: fresh });
    }
    const typed = typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
    // Un code a mille milliards de possibilités : dix essais suffisent à qui l'a sous les yeux
    if (!allow(`try ${from(req)}`, 10, 600e3)) return slow(res);
    if (typed.length !== 8) return res.status(400).json({ error: 'Code incorrect' });
    const db = await openStore();
    const doc = await db.get(place(typed));
    if (!doc || !(await db.take(place(typed))) || Number(doc.until) < Date.now()) return res.status(401).json({ error: 'Ce code n’est plus bon. Demande-en un nouveau dans Konvert.' });
    return res.status(200).json({ customToken: customToken(doc.uid) });
  } catch (e) {
    console.error('téléphone', e.message);
    return res.status(500).json({ error: 'Le serveur de Konvert a un souci. Réessaie dans un moment.' });
  }
};
