// Discord appelle cette adresse quand quelqu'un tape /konverto sur le serveur.
// Chaque demande est signée par Discord : sans la bonne signature, rien n'est lu.
import crypto from 'node:crypto';
import discord from '../lib/discord.js';
import firebase from '../lib/firebase.js';
import levels from '../lib/levels.js';

const API = process.env.DISCORD_API || 'https://discord.com/api/v10';
const TEXT = {
  en: { level: 'Level', trophies: 'achievements', trophy: 'achievement', none: 'I can’t find your Konverto yet. In Konvert, sign in and choose a username, then open Settings and connect your Discord. Open Konvert once more and try again here.', oops: 'I’m having a hiccup. Try again in a moment.' },
  fr: { level: 'Niveau', trophies: 'succès', trophy: 'succès', none: 'Je ne trouve pas encore ton Konverto. Dans Konvert, connecte-toi et choisis un pseudo, puis ouvre les réglages et connecte ton Discord. Rouvre Konvert une fois, puis réessaie ici.', oops: 'J’ai un petit souci. Réessaie dans un moment.' },
  de: { level: 'Level', trophies: 'Erfolge', trophy: 'Erfolg', none: 'Ich finde deinen Konverto noch nicht. Melde dich in Konvert an und wähle einen Benutzernamen, öffne dann die Einstellungen und verbinde dein Discord. Öffne Konvert noch einmal und versuch es hier erneut.', oops: 'Ich habe gerade ein Problem. Versuch es gleich noch einmal.' },
};

// La clé publique de l'application Discord, demandée une seule fois
let key;
const publicKey = () => (key ||= discord.call('GET', '/applications/@me').then((a) => crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(a.verify_key, 'hex')]), format: 'der', type: 'spki' })).catch((e) => { key = null; throw e; }));

async function signed(headers, raw) {
  const sig = headers.get('x-signature-ed25519') || '';
  const time = headers.get('x-signature-timestamp') || '';
  if (!/^[0-9a-f]{128}$/i.test(sig) || !/^\d{1,12}$/.test(time) || Math.abs(Date.now() / 1000 - Number(time)) > 300) return false;
  return crypto.verify(null, Buffer.from(time + raw), await publicKey(), Buffer.from(sig, 'hex'));
}

export async function POST(request) {
  const raw = await request.text();
  let ok = false;
  try { ok = raw.length < 100000 && (await signed(request.headers, raw)); } catch (e) { console.error('signature', e.message); return new Response('', { status: 500 }); }
  if (!ok) return new Response('invalid request signature', { status: 401 });
  const it = JSON.parse(raw);
  if (it.type === 1) return Response.json({ type: 1 });
  const t = TEXT[String(it.locale).slice(0, 2)] || TEXT.en;
  const only = (content) => Response.json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } }); // visible par la personne seulement
  if (it.type !== 2 || it.data?.name !== 'konverto') return only(t.oops);
  try {
    const id = (it.member?.user || it.user).id;
    const db = await firebase.openStore();
    const home = db.get('bot/server');
    home.catch(() => {}); // lue plus bas
    const uid = await levels.accountOf(db, id);
    const [look, face] = await Promise.all([db.get(`looks/${uid}`), db.get(`botfaces/${uid}`)]);
    if (!look) return only(t.none);
    const role = levels.levelRole(look.level);
    const n = Number(look.trophies) || 0;
    const answer = { type: 4, data: {
      embeds: [{ color: role.color, title: `${t.level} ${Number(look.level) || 1} · ${role.name}`, description: `<@${id}> · ${n} ${n === 1 ? t.trophy : t.trophies}`, ...(face?.png && { image: { url: 'attachment://konverto.png' } }) }],
      allowed_mentions: { parse: [] },
    } };
    // Discord n'attend que 3 secondes : la réponse part d'abord, le rôle suit
    const form = new FormData();
    form.append('payload_json', JSON.stringify(answer));
    if (face?.png) form.append('files[0]', new Blob([Buffer.from(face.png, 'base64')], { type: 'image/png' }), 'konverto.png');
    const r = await fetch(`${API}/interactions/${it.id}/${it.token}/callback`, { method: 'POST', body: form });
    if (!r.ok) throw new Error(`réponse ${r.status}`);
    await home.then((h) => levels.give(h, id, look.level)).catch((e) => console.error('rôle de niveau', e.message));
    return new Response(null, { status: 202 });
  } catch (e) {
    console.error('/konverto', e.message);
    return only(t.oops);
  }
}
