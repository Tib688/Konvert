// Freine les demandes répétées. Compté dans la mémoire de chaque instance du serveur : cela arrête une
// rafale, pas une attaque répartie, qui relève du pare-feu de Vercel.
const seen = new Map();

// Vrai tant que « key » n'a pas dépassé « max » demandes pendant les « ms » dernières millisecondes
function allow(key, max, ms, now = Date.now()) {
  if (seen.size > 5000) for (const [k, l] of seen) if (l.at(-1) < now - 600e3) seen.delete(k);
  if (seen.size > 20000) seen.clear();
  const list = (seen.get(key) || []).filter((t) => t > now - ms);
  if (list.length >= max) { seen.set(key, list); return false; }
  seen.set(key, [...list, now]);
  return true;
}
// L'adresse donnée par Vercel, que le visiteur ne choisit pas
const from = (req) => String(req.headers['x-real-ip'] || req.socket?.remoteAddress || '?').slice(0, 64);
const slow = (res) => res.setHeader('Retry-After', '60').status(429).json({ error: 'Trop d’essais. Attends quelques minutes et réessaie.' });

module.exports = { allow, from, slow };
