// Serveur de Konvert pour « Se connecter avec Discord » (Vercel, gratuit).
// Konvert envoie le code reçu de Discord ; le serveur, qui seul connaît le secret Discord,
// vérifie qui est la personne, puis signe un jeton de connexion Firebase pour elle.
// Les secrets sont dans les variables d'environnement de Vercel, jamais dans ce fichier :
//   DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, FIREBASE_SERVICE_ACCOUNT (le fichier JSON de la clé, en entier)
const { customToken } = require('../lib/firebase');

const REDIRECT = 'http://127.0.0.1:53134/discord'; // la même adresse dans l'appli Discord

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non prise en charge' });
  const { code, redirectUri } = req.body || {};
  if (typeof code !== 'string' || code.length > 200 || redirectUri !== REDIRECT) return res.status(400).json({ error: 'Demande invalide' });

  try {
    const t = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
      }),
    });
    if (!t.ok) return res.status(401).json({ error: 'Discord a refusé la connexion. Réessaie.' });
    const { access_token: access } = await t.json();

    const me = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${access}` } });
    if (!me.ok) return res.status(502).json({ error: 'Discord ne répond pas pour le moment. Réessaie dans un moment.' });
    const u = await me.json();

    return res.status(200).json({
      customToken: customToken(`discord:${u.id}`, { provider: 'discord' }),
      profile: {
        username: u.username || '',
        name: u.global_name || u.username || '',
        email: u.verified ? u.email || '' : '',
        avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=256` : '',
      },
    });
  } catch (e) {
    console.error('discord', e.message);
    return res.status(500).json({ error: 'Le serveur de Konvert a un souci. Réessaie dans un moment.' });
  }
};
