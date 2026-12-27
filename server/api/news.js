// Le bot Konvert écrit sur Discord aux personnes connectées avec Discord, ou qui l'ont relié dans les réglages, quand une nouvelle version sort.
// Vercel appelle cette adresse une fois par jour (vercel.json). Rien ne part :
//   - si la personne a coupé « Nouveautés sur Discord » dans les réglages de Konvert ;
//   - si elle a déjà reçu cette version, ou si elle a créé son compte après la sortie.
// Variables d'environnement de Vercel, jamais dans ce fichier :
//   DISCORD_BOT_TOKEN, CRON_SECRET, FIREBASE_SERVICE_ACCOUNT
const crypto = require('crypto');
const { openStore } = require('../lib/firebase');
const { wait, write } = require('../lib/discord');

const GITHUB = process.env.GITHUB_API || 'https://api.github.com';
const PAUSE = Number(process.env.NEWS_PAUSE ?? 1500); // entre deux personnes
const TIME = 240000; // le reste attend le lendemain
const FRESH = 7 * 864e5; // une version plus vieille n'est plus une nouveauté

function allowed(req) {
  const secret = process.env.CRON_SECRET || '';
  const got = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from(`Bearer ${secret}`);
  return secret.length >= 16 && got.length === want.length && crypto.timingSafeEqual(got, want);
}

// Les nouveautés, sans la partie téléchargements : le lien suffit
function changelog(body) {
  const text = String(body || '').replace(/\r/g, '').split(/\n(?:-{3,}|## [^\n]*Download[^\n]*)(?=\n|$)/i)[0].replace(/^## .*\n+/, '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (text.length <= 3500) return text;
  return `${text.slice(0, text.lastIndexOf('\n', 3500))}\n…`;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!allowed(req)) return res.status(401).json({ error: 'Réservé à Konvert' });
  if (!process.env.DISCORD_BOT_TOKEN) return res.status(200).json({ sent: 0, why: 'bot pas encore réglé' });
  const start = Date.now();
  const count = { sent: 0, closed: 0, left: false };
  try {
    const g = await fetch(`${GITHUB}/repos/Tib688/Konvert/releases/latest`, { headers: { 'User-Agent': 'Konvert', Accept: 'application/vnd.github+json' } });
    if (!g.ok) throw new Error(`GitHub : ${g.status}`);
    const rel = await g.json();
    const version = String(rel.tag_name || '').replace(/^v/, '');
    const out = Date.parse(rel.published_at);
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('version illisible');

    const db = await openStore();
    const state = await db.get('bot/news');
    // Premier passage : rien ne part. Une version sortie depuis moins d'un jour attend le passage suivant
    if (!state) {
      await db.set('bot/news', { version: Date.now() - out < 864e5 ? '0' : version, done: '1', after: '' });
      return res.status(200).json({ ...count, why: 'premier passage', version });
    }
    if (state.version === version && state.done === '1') return res.status(200).json({ ...count, version });
    if (Date.now() - out > FRESH) {
      await db.set('bot/news', { version, done: '1', after: '' });
      return res.status(200).json({ ...count, why: 'version trop ancienne', version });
    }

    const message = {
      embeds: [{ title: `Konvert ${version} is out`, url: rel.html_url, description: changelog(rel.body), color: 0xc6f45c, footer: { text: 'You can turn these messages off in Konvert: Settings, then News on Discord' } }],
      components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Get the update', url: rel.html_url }] }],
      allowed_mentions: { parse: [] },
    };
    // Rend faux quand le temps est écoulé : la suite partira le lendemain
    const tell = async (id, since, mark, wants) => {
      if (Date.now() - start > TIME) { count.left = true; return false; }
      // La trace est au nom du compte Discord : une seule fois, même relié à deux comptes Konvert
      const seen = `botsent/discord:${id}`;
      if (!/^\d{5,25}$/.test(id) || since > out || (await db.get(seen))?.version === version || !(await wants())) return true;
      // Noté avant l'envoi : mieux vaut un message manqué qu'un message en double
      await db.set(seen, { version });
      await db.set('bot/news', { version, done: '0', after: mark });
      (await write(id, message)) ? count.sent++ : count.closed++;
      await wait(PAUSE);
      return true;
    };
    let after = (state.version === version && state.after) || 'discord:';
    if (after.startsWith('discord:')) {
      for (let list = await db.people(after); list.length; list = await db.people(after)) {
        for (const { uid, since } of list) {
          if (!(await tell(uid.slice('discord:'.length), since, uid, async () => (await db.get(`prefs/${uid}`))?.discordNews !== '0'))) return res.status(200).json({ ...count, version });
          after = uid;
        }
      }
      after = 'link:';
    }
    for (let list = await db.links(after.slice(5)); list.length; list = await db.links(after.slice(5))) {
      for (const { id, since } of list) {
        if (!(await tell(id, since, `link:${id}`, async () => true))) return res.status(200).json({ ...count, version });
        after = `link:${id}`;
      }
    }
    await db.set('bot/news', { version, done: '1', after: '' });
    return res.status(200).json({ ...count, version });
  } catch (e) {
    console.error('nouveautés', e.message);
    return res.status(e.stop ? 200 : 500).json({ ...count, error: e.message });
  }
};
