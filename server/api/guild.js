// Installe le serveur Discord de Konvert : la page a un bouton, le bot fait le reste.
// Sans mot de passe, et sans danger : le bot n'agit que sur un serveur dont le nom contient « Konvert » et dont le propriétaire
// est aussi celui du bot. Relancer ne change rien à ce qui existe déjà.
const { openStore } = require('../lib/firebase');
const { find, install, about } = require('../lib/guild');
const { owner } = require('../lib/owner');
const { setup } = require('../lib/levels');
const { latest, changelog } = require('../lib/release');

const BUSY = 5 * 60000;
const DONE = '4'; // 1 : installé avant le rôle Owner. 2 : avant les rôles de niveau et /konverto. 3 : avant le salon « what is konvert »
const safe = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title, text, more = '') => `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0d11;color:#f4f2ec;font:16px/1.5 system-ui,sans-serif}main{max-width:440px;padding:32px}h1{margin:0 0 8px;font-size:24px;font-weight:600}p,li{color:#a9acb5}a{color:#c6f45c}button{height:44px;padding:0 20px;border:0;border-radius:10px;background:#c6f45c;color:#111;font:500 16px system-ui,sans-serif;cursor:pointer}</style><main><h1>${title}</h1><p>${text}</p>${more}</main></html>`;
const go = (label) => `<form method="post"><button>${label}</button></form>`;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const say = (status, ...a) => res.status(status).send(page(...a));
  if (req.method === 'GET') return say(200, 'Serveur Discord de Konvert', 'Le bot va créer les salons, les rôles, les règles et les messages. Compte une minute, sans fermer cette page.', go('Installer'));
  if (req.method !== 'POST') return say(405, 'Oups', 'Ouvre cette page normalement.');
  let db;
  let mine = false;
  try {
    db = await openStore();
    const was = (await db.get('bot/server')) || {};
    if (Date.now() - Number(was.busy || 0) < BUSY) return say(409, 'C’est en cours', 'L’installation tourne déjà. Attends une minute, puis regarde ton serveur.');
    const { guild, others, boss } = await find();
    if (!guild) return say(404, 'Serveur introuvable', others ? 'Le bot est bien sur ton serveur, mais son nom ne contient pas « Konvert ». Renomme-le, puis réessaie.' : 'Le bot n’est pas encore sur un serveur qui t’appartient. Invite-le d’abord, puis réessaie.', go('Réessayer'));
    const known = was.guild === guild.id;
    const ready = (title) => say(200, title, was.invite ? `Le lien à partager : <a href="${was.invite}">${was.invite}</a>` : 'Ouvre Discord pour le voir.');
    if (known && was.done === DONE) return ready('Ton serveur est déjà prêt');
    // Déjà installé : seulement ce qui a été ajouté depuis, un salon que tu as supprimé ne revient pas
    if (known && ['1', '2', '3'].includes(was.done)) {
      if (!guild.channels) return say(403, 'Il manque un droit au bot', 'Donne à son rôle « Gérer les salons » et « Gérer les rôles » dans les réglages de ton serveur, puis réessaie.', go('Réessayer'));
      if (was.done === '1') await owner(guild, boss);
      const levels = was.done === '3' ? {} : await setup(guild);
      await about(guild);
      await db.set('bot/server', { ...was, ...levels, done: DONE });
      return ready('Le salon « what is konvert » est prêt');
    }
    if (!guild.admin) return say(403, 'Il manque un droit au bot', 'Il lui faut « Administrateur » pendant l’installation. Donne-le à son rôle dans les réglages de ton serveur, puis réessaie.', go('Réessayer'));
    if (known && Date.now() - Number(was.first || 0) > 864e5) return ready('Ton serveur est déjà prêt');
    const first = (known && was.first) || String(Date.now());
    await db.set('bot/server', { ...was, guild: guild.id, first, busy: String(Date.now()) });
    mine = true;
    const rel = await latest().catch(() => null);
    const { notes, ...done } = await install(guild, boss, rel, rel && changelog(rel.body));
    await owner(guild, boss).catch((e) => notes.push(`le rôle Owner (${e.message})`));
    const levels = await setup(guild).catch((e) => { notes.push(`les rôles de niveau (${e.message})`); return {}; });
    await db.set('bot/server', { ...done, ...levels, first, done: notes.length ? '0' : DONE, said: rel ? String(rel.tag_name).replace(/^v/, '') : was.said || '', busy: '0' });
    notes.forEach((n) => console.error('serveur', n));
    return say(200, 'Ton serveur est prêt', done.invite ? `Le lien à partager : <a href="${done.invite}">${done.invite}</a>` : 'Ouvre Discord pour le voir.', notes.length ? `<p>À revoir :</p><ul>${notes.map((n) => `<li>${safe(n)}</li>`).join('')}</ul>${go('Réessayer')}` : '');
  } catch (e) {
    console.error('serveur', e.message);
    if (mine) await db.get('bot/server').then((b) => db.set('bot/server', { ...b, busy: '0' })).catch(() => {});
    return say(500, 'Ça n’a pas marché', safe(e.message), go('Réessayer'));
  }
};
