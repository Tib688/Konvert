// Le rôle Owner du serveur Discord : noir, affiché à part, au-dessus des autres rôles posés par le bot.
const { call } = require('./discord');

const BLACK = 0x010101; // Discord comprend 0 comme « pas de couleur »

async function owner(guild, boss) {
  const G = `/guilds/${guild.id}`;
  const me = await call('GET', '/users/@me');
  const had = await call('GET', `${G}/roles`);
  const role = had.find((r) => r.name === 'Owner' && !r.managed) || (await call('POST', `${G}/roles`, { name: 'Owner', color: BLACK, hoist: true, mentionable: false, permissions: '0' }));
  await call('PUT', `${G}/members/${boss}/roles/${role.id}`);
  // Le bot ne peut ranger que les rôles placés sous le sien. L'ordre des autres ne change pas
  const roles = await call('GET', `${G}/roles`);
  const top = roles.find((r) => r.tags?.bot_id === me.id)?.position || 0;
  const mine = roles.find((r) => r.id === role.id);
  if (mine.position > top) return;
  const under = roles.filter((r) => r.id !== guild.id && r.id !== role.id && r.position < top).sort((a, b) => a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? 1 : -1));
  await call('PATCH', `${G}/roles`, [...under, mine].map((r, i) => ({ id: r.id, position: i + 1 })));
}

module.exports = { owner };
