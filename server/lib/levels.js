// Les rôles de niveau du serveur Discord, et la commande /konverto.
//   botfaces/{compte Konvert} : l'image du Konverto que l'app envoie, seulement quand le compte est relié à Discord.
const { call } = require('./discord');

const HOME = 'https://konvert-auth.vercel.app';
// Du plus petit au plus grand. Une personne n'en porte qu'un
const LEVELS = [
  { from: 1, key: 'l1', name: 'Rookie', color: 0x9aa3b2 },
  { from: 3, key: 'l3', name: 'Regular', color: 0x4fb3ff },
  { from: 5, key: 'l5', name: 'Explorer', color: 0xa77bff },
  { from: 7, key: 'l7', name: 'Expert', color: 0xff8a3d },
  { from: 10, key: 'l10', name: 'Legend', color: 0xffd23f },
];
const levelRole = (level) => LEVELS.filter((l) => Number(level) >= l.from).pop() || LEVELS[0];

const COMMAND = {
  name: 'konverto', type: 1, description: 'Show your Konverto and your level',
  description_localizations: { fr: 'Montre ton Konverto et ton niveau', de: 'Zeig deinen Konverto und dein Level' },
};
const HINT = {
  embeds: [{ color: 0xc6f45c, title: 'Show your Konverto here', description: [
    'Type **/konverto** and the bot shows your Konverto with your level.',
    'To link your account: in Konvert, open **Settings**, then connect your Discord.',
    `Your level also gives you a role on this server: ${LEVELS.map((l) => `**${l.name}** (level ${l.from})`).join(', ')}.`,
  ].join('\n\n') }],
  allowed_mentions: { parse: [] },
};

// Les rôles, la commande et le message d'explication. On peut relancer : rien n'est créé deux fois.
async function setup(guild) {
  const G = `/guilds/${guild.id}`;
  const had = await call('GET', `${G}/roles`);
  const ids = {};
  for (const l of LEVELS) {
    ids[l.key] = (had.find((r) => r.name === l.name && !r.managed) || (await call('POST', `${G}/roles`, { name: l.name, color: l.color, permissions: '0', hoist: false, mentionable: false }))).id;
  }
  const app = await call('GET', '/applications/@me');
  // Discord vérifie l'adresse tout de suite : elle doit déjà être en ligne
  if (app.interactions_endpoint_url !== `${HOME}/api/bot`) await call('PATCH', '/applications/@me', { interactions_endpoint_url: `${HOME}/api/bot` });
  await call('POST', `/applications/${app.id}/guilds/${guild.id}/commands`, COMMAND);
  const channel = (await call('GET', `${G}/channels`)).find((c) => c.type === 0 && /konverto-looks/.test(c.name));
  if (channel) {
    const list = await call('GET', `/channels/${channel.id}/messages?limit=50`);
    if (!list.some((m) => m.author?.bot && m.embeds?.[0]?.title === HINT.embeds[0].title)) await call('POST', `/channels/${channel.id}/messages`, HINT);
  }
  return ids;
}

// Donne le rôle du niveau et retire les autres. Sans niveau : les retire tous. Vrai si la personne est sur le serveur.
async function give(home, id, level) {
  if (!home?.guild || !home.l1) return false;
  const G = `/guilds/${home.guild}/members/${id}`;
  let member;
  try { member = await call('GET', G); } catch (e) { if (/ 404 /.test(e.message)) return false; throw e; }
  const want = level ? home[levelRole(level).key] : '';
  // Le nouveau d'abord : si la suite échoue, la personne garde au moins le bon
  if (want && !member.roles.includes(want)) await call('PUT', `${G}/roles/${want}`);
  for (const l of LEVELS) if (home[l.key] !== want && member.roles.includes(home[l.key])) await call('DELETE', `${G}/roles/${home[l.key]}`);
  return true;
}

// Le compte Konvert d'une personne sur Discord : relié dans les réglages, sinon créé avec Discord
async function accountOf(db, id) {
  const link = await db.get(`botlinks/${id}`);
  return link?.uid || `discord:${id}`;
}
// Et l'inverse : son identifiant Discord, ou rien
async function discordOf(db, uid) {
  if (uid.startsWith('discord:')) return uid.slice('discord:'.length);
  return (await db.find('botlinks', 'uid', uid))[0]?.id || '';
}

module.exports = { LEVELS, levelRole, setup, give, accountOf, discordOf };
