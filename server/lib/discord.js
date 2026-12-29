// Parler à Discord : échanger un code de connexion, écrire à quelqu'un avec le bot Konvert.
// Secrets dans les variables de Vercel : DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN
const API = process.env.DISCORD_API || 'https://discord.com/api/v10';
const REDIRECT = 'http://127.0.0.1:53134/discord'; // la même adresse dans l'appli Discord

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Le code donné par Discord → la personne, ou { status, error }
async function whoIs(code) {
  const t = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.DISCORD_CLIENT_ID, client_secret: process.env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: REDIRECT }),
  });
  if (!t.ok) return { status: 401, error: 'Discord a refusé la connexion. Réessaie.' };
  const { access_token: access } = await t.json();
  const me = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${access}` } });
  if (!me.ok) return { status: 502, error: 'Discord ne répond pas pour le moment. Réessaie dans un moment.' };
  return { user: await me.json() };
}

async function bot(path, body) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${API}${path}`, { method: 'POST', headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) return d;
    if (r.status === 429 && d.retry_after < 20 && !d.global) { await wait(d.retry_after * 1000 + 250); continue; }
    // Messages fermés, bot bloqué ou pas ajouté : on passe à la personne suivante
    if ([50007, 50278].includes(d.code)) return null;
    // Tout le reste (jeton faux, Discord qui freine) arrête l'envoi
    const e = new Error(`Discord : ${r.status} ${d.code || ''}`);
    e.stop = true;
    e.again = [401, 429].includes(r.status); // pas la faute de cette personne : on lui écrira plus tard
    throw e;
  }
  const e = new Error('Discord : trop de demandes');
  e.stop = true;
  e.again = true;
  throw e;
}

// Vrai si le message est arrivé, faux si la personne ne peut pas en recevoir du bot
async function write(id, message) {
  const dm = await bot('/users/@me/channels', { recipient_id: id });
  return Boolean(dm && (await bot(`/channels/${dm.id}/messages`, message)));
}

// Une demande au nom du bot, pour le serveur Discord de Konvert (lib/guild.js). Attend quand Discord freine.
async function call(method, path, body) {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
    const d = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (r.ok) return d;
    if (r.status === 429 && d.retry_after < 60) { await wait(d.retry_after * 1000 + 250); continue; }
    throw new Error(`Discord : ${r.status} ${d.code || ''} ${JSON.stringify(d.errors || d.message || '').slice(0, 300)}`);
  }
  throw new Error('Discord : trop de demandes');
}

module.exports = { REDIRECT, wait, whoIs, write, call };
