// Une fois par jour (vercel.json) : efface les images et fichiers des discussions dont la date est passée,
// les codes pour relier un iPhone qui n’ont pas servi, et les envois directs restés sans réponse depuis un jour.
const crypto = require('crypto');
const { openStore } = require('../lib/firebase');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET || '';
  const got = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from(`Bearer ${secret}`);
  if (secret.length < 16 || got.length !== want.length || !crypto.timingSafeEqual(got, want)) return res.status(401).json({ error: 'Réservé à Konvert' });
  try {
    const db = await openStore();
    let n = 0;
    for (let i = 0; i < 40; i++) {
      const old = (await Promise.all([db.expired('parts', 'until', 250), db.expired('parties', 'until', 100),
        db.expired('pair', 'until', 100, Date.now()), db.expired('transfers', 'at', 100, Date.now() - 864e5)])).flat();
      if (!old.length) break;
      await db.drop(old);
      n += old.length;
    }
    return res.status(200).json({ removed: n });
  } catch (e) {
    console.error('ménage', e.message);
    return res.status(500).json({ error: e.message });
  }
};
