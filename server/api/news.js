// Le bot Konvert écrit sur Discord aux personnes connectées avec Discord, ou qui l'ont relié dans les réglages, quand une nouvelle version sort.
// Vercel appelle cette adresse toutes les dix minutes (vercel.json). Rien ne part :
//   - si la personne a coupé « Nouveautés sur Discord » dans les réglages de Konvert ;
//   - si elle a déjà reçu cette version, ou si elle a créé son compte après la sortie.
// Variables d'environnement de Vercel, jamais dans ce fichier :
//   DISCORD_BOT_TOKEN, CRON_SECRET, FIREBASE_SERVICE_ACCOUNT
const crypto = require('crypto');
const { openStore } = require('../lib/firebase');
const { wait, write, call } = require('../lib/discord');
const { newsMessage } = require('../lib/guild');
const { changelog, latest } = require('../lib/release');

const PAUSE = Number(process.env.NEWS_PAUSE ?? 1500); // entre deux personnes
const TIME = 240000; // le reste attend le passage suivant ; moins que l'écart entre deux passages
const FRESH = 7 * 864e5; // une version plus vieille n'est plus une nouveauté

function allowed(req) {
  const secret = process.env.CRON_SECRET || '';
  const got = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from(`Bearer ${secret}`);
  return secret.length >= 16 && got.length === want.length && crypto.timingSafeEqual(got, want);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!allowed(req)) return res.status(401).json({ error: 'Réservé à Konvert' });
  if (!process.env.DISCORD_BOT_TOKEN) return res.status(200).json({ sent: 0, why: 'bot pas encore réglé' });
  const start = Date.now();
  const count = { sent: 0, closed: 0, left: false };
  try {
    const rel = await latest();
    const version = String(rel.tag_name || '').replace(/^v/, '');
    const out = Date.parse(rel.published_at);
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('version illisible');

    const db = await openStore();
    // Le serveur Discord de Konvert, s'il est installé : un message par version, sans gêner les messages privés
    const home = await db.get('bot/server');
    if (home?.news && home.said !== version && Date.now() - out < FRESH) {
      await db.set('bot/server', { ...home, said: version });
      await call('POST', `/channels/${home.news}/messages`, newsMessage(rel, changelog(rel.body), home.role)).catch((e) => console.error('annonce', e.message));
    }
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
    // Rend faux quand le temps est écoulé : la suite partira au passage suivant
    const tell = async (id, since, mark, wants) => {
      if (Date.now() - start > TIME) { count.left = true; return false; }
      // La trace est au nom du compte Discord : une seule fois, même relié à deux comptes Konvert
      const seen = `botsent/discord:${id}`;
      if (!/^\d{5,25}$/.test(id) || since > out) return true;
      const old = (await db.get(seen))?.version || '';
      if (old === version || !(await wants())) return true;
      // Noté avant l'envoi : mieux vaut un message manqué qu'un message en double
      await db.set(seen, { version });
      await db.set('bot/news', { version, done: '0', after: mark });
      try {
        (await write(id, message)) ? count.sent++ : count.closed++;
      } catch (e) {
        // Discord a refusé le bot lui-même : rien n'est arrivé, cette personne sera la première au passage suivant
        if (e.again) {
          await db.set(seen, { version: old });
          await db.set('bot/news', { version, done: '0', after });
        }
        throw e;
      }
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
