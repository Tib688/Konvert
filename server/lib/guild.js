// Le serveur Discord de Konvert : ses salons, ses rôles, ses règles, installés par le bot.
// On peut relancer l'installation autant de fois qu'on veut : ce qui existe déjà est gardé, rien n'est jamais supprimé.
const { call } = require('./discord');

const SITE = 'https://github.com/Tib688/Konvert';
const RAW = 'https://raw.githubusercontent.com/Tib688/Konvert/main/assets';
const LIME = 0xc6f45c;
const quiet = { parse: [] };
// Droits Discord
const P = { invite: 1n, kick: 2n, react: 64n, log: 128n, view: 1024n, send: 2048n, manage: 8192n, embed: 16384n, attach: 32768n, history: 65536n, connect: 1n << 20n, speak: 1n << 21n, voiceMute: 1n << 22n, threads: 1n << 34n, newThread: 1n << 35n, inThread: 1n << 38n, timeout: 1n << 40n };
const sum = (...k) => k.reduce((a, x) => a | P[x], 0n).toString();
const TALK = ['send', 'newThread', 'inThread'];

const ROLES = [
  { key: 'team', name: 'Konvert team', color: LIME, hoist: true, permissions: sum('kick', 'log', 'manage', 'threads', 'timeout', 'voiceMute') },
  { key: 'mod', name: 'Moderator', color: 0x6aa5ff, hoist: true, permissions: sum('manage', 'log', 'threads', 'timeout', 'voiceMute') },
  { key: 'news', name: 'Updates' }, { key: 'win', name: 'Windows' }, { key: 'mac', name: 'Mac' }, { key: 'android', name: 'Android' }, { key: 'iphone', name: 'iPhone' },
  { key: 'en', name: 'English' }, { key: 'fr', name: 'Français' }, { key: 'de', name: 'Deutsch' },
];

// type : 0 texte, 2 vocal, 4 catégorie, 5 annonces, 15 forum. read : seul le bot y écrit. team : caché aux autres.
// was : le salon que Discord crée tout seul, repris au lieu d'en faire un second
const CHANNELS = [
  { key: 'c-start', type: 4, name: 'Start here' },
  { key: 'rules', type: 0, in: 'c-start', name: '📜・rules', topic: 'Short rules to keep this place pleasant', read: true },
  { key: 'about', type: 0, in: 'c-start', name: '👋・what-is-konvert', topic: 'What Konvert is, and what you can do with it', read: true },
  { key: 'start', type: 0, in: 'c-start', name: '🚀・get-konvert', topic: 'Download Konvert and take your first steps', read: true },
  { key: 'news', type: 5, in: 'c-start', name: '📣・updates', topic: 'New versions of Konvert, posted by the bot', read: true },
  { key: 'c-talk', type: 4, name: 'Community', was: ['text channels', 'salons textuels', 'textkanäle'] },
  { key: 'chat', type: 0, in: 'c-talk', name: '💬・general', topic: 'Talk about Konvert, or anything else', was: ['general', 'général', 'allgemein'] },
  { key: 'fr', type: 0, in: 'c-talk', name: '🇫🇷・français', topic: 'Le salon en français' },
  { key: 'de', type: 0, in: 'c-talk', name: '🇩🇪・deutsch', topic: 'Der Kanal auf Deutsch' },
  { key: 'friends', type: 0, in: 'c-talk', name: '👥・find-friends', topic: 'Share your Konvert username to add each other and make groups' },
  { key: 'looks', type: 0, in: 'c-talk', name: '👻・konverto-looks', topic: 'Show your Konverto, its outfits and your group house' },
  { key: 'c-help', type: 4, name: 'Help' },
  { key: 'help', type: 15, in: 'c-help', name: '🛟・help', topic: 'One post per question. Say which device you use and which version of Konvert.', emoji: '👋', tags: [['Windows', '🪟'], ['Mac', '🍎'], ['Android', '🤖'], ['iPhone', '📱'], ['Download', '📥'], ['Convert', '🔄'], ['Friends', '👥'], ['Solved', '✅']] },
  { key: 'bugs', type: 15, in: 'c-help', name: '🐛・bugs', topic: 'What you did, what happened, what you expected. A screenshot helps a lot. Hide anything private first.', emoji: '🐛', tags: [['Windows', '🪟'], ['Mac', '🍎'], ['Android', '🤖'], ['iPhone', '📱'], ['Fixed', '✅', true], ['In progress', '🔧', true]] },
  { key: 'ideas', type: 15, in: 'c-help', name: '💡・ideas', topic: 'One idea per post. React to the ones you want to see in Konvert.', emoji: '👍', sort: 0, tags: [['Download', '📥'], ['Convert', '🔄'], ['Friends', '👥'], ['Konverto', '👻'], ['Planned', '📌', true], ['Done', '✅', true]] },
  { key: 'c-voice', type: 4, name: 'Voice', was: ['voice channels', 'salons vocaux', 'sprachkanäle'] },
  { key: 'lounge', type: 2, in: 'c-voice', name: '🔊・Lounge', was: ['general', 'général', 'allgemein'] },
  { key: 'watch', type: 2, in: 'c-voice', name: '🍿・Watch together' },
  { key: 'c-team', type: 4, name: 'Team', team: true },
  { key: 'staff', type: 0, in: 'c-team', name: '🔒・team', topic: 'Only the team can see this', team: true },
  { key: 'log', type: 0, in: 'c-team', name: '🛡️・mod-log', topic: 'What the automatic moderation blocked, and messages from Discord', team: true },
];

const RULES = [
  { color: LIME, title: 'Welcome to Konvert', description: 'Konvert is a free app, with no ads, to save videos and music from a link and convert your files.' },
  { color: LIME, title: 'The rules', description: [
    '**1. Be kind.** No insults, harassment, hate or discrimination.',
    '**2. Keep it clean.** No sexual, violent or shocking content.',
    '**3. No spam.** No ads, no invites to other servers, no mass mentions, and no selling.',
    '**4. Respect creators.** Only download what you have the right to use. No links to pirated films, series, music or software.',
    '**5. Protect your private life.** Never post a password, a sign-in code, an address or someone else’s photo. The team will never ask for your password.',
    '**6. Download Konvert only from our GitHub page.** Never open a “Konvert” file sent by someone here.',
    '**7. Listen to the team.** Discord’s own rules and its minimum age apply here too.',
  ].join('\n') },
  { color: 0x6aa5ff, title: 'En français', description: 'Sois sympa, pas de contenu choquant, pas de pub ni de spam. Ne télécharge que ce que tu as le droit d’utiliser. Ne partage jamais ton mot de passe ni tes infos privées. Télécharge Konvert uniquement depuis notre page GitHub.' },
  { color: 0x6aa5ff, title: 'Auf Deutsch', description: 'Sei freundlich, keine schockierenden Inhalte, keine Werbung und kein Spam. Lade nur herunter, was du nutzen darfst. Teile nie dein Passwort oder private Daten. Lade Konvert nur von unserer GitHub-Seite herunter.' },
];
const button = (label, url) => ({ type: 2, style: 5, label, url });
const startMessage = (c) => ({
  embeds: [
    { color: LIME, title: 'Get Konvert', image: { url: `${RAW}/discord-banner.png` }, description: `**Windows, Mac and Android:** take the file for your device on the download page.\n**iPhone:** open the Konvert page in Safari, then Share and **Add to Home Screen**.\n\nYour computer blocks the app the first time? The install guide shows what to do.` },
    { color: LIME, title: 'First steps', description: `📥 Paste a link in Konvert, pick a format, done.\n👻 Dress up your Konverto and show it in <#${c.looks}>.\n👥 Swap usernames in <#${c.friends}> and make a group.\n🛟 Stuck? Open a post in <#${c.help}>.\n🐛 Found a problem? Tell us in <#${c.bugs}>.\n💡 Got an idea? Share it in <#${c.ideas}>.` },
  ],
  components: [{ type: 1, components: [button('Download', `${SITE}/releases/latest`), button('Konvert on iPhone', 'https://konvert-auth.vercel.app/app'), button('Install guide', `${SITE}#1-which-file-to-download`)] }],
  allowed_mentions: quiet,
});

const aboutMessage = (c) => ({
  embeds: [
    { color: LIME, title: 'What is Konvert?', image: { url: `${RAW}/banner-3.png` }, description: 'Konvert is a free app that **saves videos and music from a link** and **changes the format of your files**.\n\nNo ads, no subscription. It works on **Windows, Mac and Android**, and you can add it to your **iPhone** too.' },
    { color: LIME, title: 'What you can do with it', description: [
      '📥 **Download.** Paste a link from YouTube, TikTok, Instagram, X, Twitch, SoundCloud and 1,000+ other sites. Choose video or sound, the quality, and only the part you want.',
      '🧩 **From your browser.** On a computer, the extension puts a Konvert button right next to Share.',
      '🔄 **Convert.** Turn a video into a GIF, a clip into an MP3, or make a file small enough for Discord.',
      '🎥 **Record your screen.** On Windows and Mac, with the sound and your voice.',
      '👥 **Have fun with friends.** Chat, make groups, watch a video or listen to music together, and play mini-games.',
    ].join('\n\n') },
    { color: LIME, title: 'And who is Konverto?', description: `Konverto 👻 is the little ghost robot who lives in the app. Use Konvert, win outfits and dress him up${c.looks ? `, then show him in <#${c.looks}>` : ''}.` },
    { color: LIME, title: 'Is it private?', description: 'Your files are converted **on your own device**, and there are no ads following you. The code is open: anyone can read it on GitHub.\n\nOnly download what you have the right to use.' },
    { color: 0x6aa5ff, title: 'En français', description: 'Konvert est une appli gratuite et sans pub. Tu colles un lien, elle enregistre la vidéo ou le son. Elle change aussi le format de tes fichiers, filme ton écran et te permet de discuter, regarder des vidéos et jouer avec tes amis. Konverto, le petit fantôme-robot, t’accompagne : tu gagnes des tenues pour l’habiller.' },
    { color: 0x6aa5ff, title: 'Auf Deutsch', description: 'Konvert ist eine kostenlose App ohne Werbung. Füge einen Link ein, und sie speichert das Video oder den Ton. Sie wandelt auch deine Dateien um, nimmt deinen Bildschirm auf und lässt dich mit Freunden chatten, Videos schauen und spielen. Konverto, der kleine Geisterroboter, begleitet dich: Du gewinnst Outfits für ihn.' },
  ],
  components: [{ type: 1, components: [button('Download', `${SITE}/releases/latest`), button('See everything it does', `${SITE}#-what-konvert-does`)] }],
  allowed_mentions: quiet,
});

const newsMessage = (rel, text, role) => ({
  content: role ? `<@&${role}>` : '',
  embeds: [{ title: `Konvert ${String(rel.tag_name).replace(/^v/, '')} is out`, url: rel.html_url, description: text, color: LIME }],
  components: [{ type: 1, components: [button('Get the update', rel.html_url)] }],
  allowed_mentions: { parse: [], roles: role ? [role] : [] },
});

// Le serveur de la personne à qui appartient le bot. Un autre serveur qui aurait ajouté le bot est ignoré.
async function find() {
  const app = await call('GET', '/applications/@me');
  const boss = app.team?.owner_user_id || app.owner?.id;
  const mine = [];
  for (const g of await call('GET', '/users/@me/guilds')) {
    const guild = await call('GET', `/guilds/${g.id}`);
    if (boss && guild.owner_id === boss) mine.push({ ...guild, admin: Boolean(BigInt(g.permissions || 0) & 8n), channels: (BigInt(g.permissions || 0) & 8n) > 0n || (BigInt(g.permissions || 0) & 0x10000010n) === 0x10000010n });
  }
  return { guild: mine.find((g) => /konvert/i.test(g.name)), others: mine.length, boss };
}

// Un salon où seul le bot écrit : les autres lisent et réagissent
const readOnly = (all, me) => [
  { id: all, type: 0, allow: sum('view', 'history', 'react'), deny: sum(...TALK) },
  { id: me, type: 1, allow: sum('view', 'send', 'embed', 'attach'), deny: '0' },
];
// Un message du bot : une seule fois par salon
async function once(me, channel, body) {
  const list = await call('GET', `/channels/${channel}/messages?limit=20`);
  if (!list.some((m) => m.author.id === me && m.embeds?.length)) await call('POST', `/channels/${channel}/messages`, body);
}

// Pour un serveur installé avant ce salon : l'ajoute juste sous les règles, sans toucher au reste
async function about(guild) {
  const G = `/guilds/${guild.id}`;
  const me = (await call('GET', '/users/@me')).id;
  const seen = await call('GET', `${G}/channels`);
  const named = (key) => { const c = CHANNELS.find((x) => x.key === key); return seen.find((x) => x.name === c.name); };
  const c = CHANNELS.find((x) => x.key === 'about');
  const near = named('rules') || named('start');
  const at = named('about') || (await call('POST', `${G}/channels`, { name: c.name, type: 0, topic: c.topic, ...(near && { parent_id: near.parent_id, position: near.position }), permission_overwrites: readOnly(guild.id, me) }));
  await once(me, at.id, aboutMessage({ looks: named('looks')?.id }));
  // Les nouveaux venus ne voient que les salons proposés à l'arrivée : celui-ci en fait partie
  const first = await call('GET', `${G}/onboarding`).catch(() => null);
  if (first?.enabled && !first.default_channel_ids.includes(at.id)) {
    await call('PUT', `${G}/onboarding`, { enabled: true, mode: first.mode, prompts: first.prompts, default_channel_ids: [...first.default_channel_ids, at.id] }).catch((e) => console.error('salon à l’arrivée', e.message));
  }
}

async function install(guild, boss, rel, text) {
  const G = `/guilds/${guild.id}`;
  const me = await call('GET', '/users/@me');
  const notes = [];
  // Une partie facultative qui échoue n'arrête pas le reste
  const maybe = async (what, job) => { try { return await job(); } catch (e) { notes.push(`${what} (${e.message})`); return null; } };

  const had = await call('GET', `${G}/roles`);
  const role = {};
  for (const { key, ...r } of ROLES) {
    role[key] = (had.find((x) => x.name === r.name && !x.managed) || (await call('POST', `${G}/roles`, { permissions: '0', mentionable: false, ...r }))).id;
  }
  await maybe('ton rôle', () => call('PUT', `${G}/members/${boss}/roles/${role.team}`));

  const all = guild.id; // le rôle « tout le monde » porte l'identifiant du serveur
  const rights = (c) => (c.team ? [
    { id: all, type: 0, allow: '0', deny: sum('view') },
    ...[role.team, role.mod].map((id) => ({ id, type: 0, allow: sum('view'), deny: '0' })),
    { id: me.id, type: 1, allow: sum('view', 'send', 'embed'), deny: '0' },
  ] : c.read ? readOnly(all, me.id) : []);
  const seen = await call('GET', `${G}/channels`);
  const id = {};
  const make = async (c, i) => {
    const kinds = [0, 5].includes(c.type) ? [0, 5] : [c.type];
    const low = (s) => s.toLowerCase();
    const old = seen.find((x) => kinds.includes(x.type) && low(x.name) === low(c.name)) || seen.find((x) => kinds.includes(x.type) && c.was?.includes(low(x.name)));
    const want = { name: c.name, position: i, ...(c.in && { parent_id: id[c.in] }), ...(c.topic && { topic: c.topic }) };
    if (old) {
      id[c.key] = old.id;
      if (low(old.name) !== low(c.name)) await call('PATCH', `/channels/${old.id}`, want);
      return;
    }
    const made = await call('POST', `${G}/channels`, {
      ...want, type: c.type, permission_overwrites: rights(c),
      ...(c.type === 15 && { available_tags: c.tags.map(([name, emoji_name, moderated = false]) => ({ name, emoji_name, moderated })), default_reaction_emoji: { emoji_name: c.emoji }, default_sort_order: c.sort ?? 0, default_forum_layout: 1 }),
    });
    id[c.key] = made.id;
  };
  const later = [];
  // D'abord les salons simples : le mode Communauté a besoin des règles et du salon de l'équipe
  for (const [i, c] of CHANNELS.entries()) ([5, 15].includes(c.type) ? later.push([c, i]) : await make(c, i));

  if (!guild.features.includes('COMMUNITY')) {
    await call('PATCH', G, {
    features: [...new Set([...guild.features, 'COMMUNITY'])], verification_level: Math.max(1, guild.verification_level || 0), explicit_content_filter: 2, default_message_notifications: 1,
    rules_channel_id: id.rules, public_updates_channel_id: id.log, safety_alerts_channel_id: id.log, preferred_locale: 'en-US', description: 'The home of Konvert: free, no ads, for your videos and music.',
    });
  }
  for (const [c, i] of later) await make(c, i);

  if (!guild.icon) {
    await maybe('l’image du serveur', async () => {
      const r = await fetch(`${RAW}/discord-avatar.png`);
      if (!r.ok) throw new Error(`image ${r.status}`);
      await call('PATCH', G, { icon: `data:image/png;base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}` });
    });
  }

  await once(me.id, id.rules, { embeds: RULES, allowed_mentions: quiet });
  await once(me.id, id.about, aboutMessage(id));
  await once(me.id, id.start, startMessage(id));
  if (rel) await once(me.id, id.news, newsMessage(rel, text));

  const rules = await maybe('la modération automatique', () => call('GET', `${G}/auto-moderation/rules`));
  if (rules) {
    const alert = { type: 2, metadata: { channel_id: id.log } };
    const block = (custom_message) => ({ type: 1, metadata: { custom_message } });
    const safe = { event_type: 1, enabled: true, exempt_roles: [role.team, role.mod] };
    for (const r of [
      { name: 'Spam', trigger_type: 3, actions: [block('This looks like spam.'), alert] },
      { name: 'Hateful or sexual words', trigger_type: 4, trigger_metadata: { presets: [2, 3] }, actions: [block('This word is not allowed here.'), alert] },
      { name: 'Too many mentions', trigger_type: 5, trigger_metadata: { mention_total_limit: 6 }, actions: [block('Too many mentions in one message.'), alert] },
      { name: 'Invites to other servers', trigger_type: 1, trigger_metadata: { keyword_filter: ['*discord.gg/*', '*discord.com/invite/*', '*discordapp.com/invite/*'] }, actions: [block('Invites to other servers are not allowed here.'), alert] },
    ]) if (!rules.some((x) => x.name === r.name || (r.trigger_type !== 1 && x.trigger_type === r.trigger_type))) await maybe(`la règle « ${r.name} »`, () => call('POST', `${G}/auto-moderation/rules`, { ...safe, ...r }));
  }

  await maybe('l’écran d’accueil', () => call('PATCH', `${G}/welcome-screen`, { enabled: true, description: 'Free, no ads: save videos and music, and convert your files.', welcome_channels: [
    ['start', 'Download Konvert', '🚀'], ['help', 'Ask for help', '🛟'], ['ideas', 'Share an idea', '💡'], ['friends', 'Find friends on Konvert', '👥'], ['chat', 'Say hello', '💬'],
  ].map(([k, description, emoji_name]) => ({ channel_id: id[k], description, emoji_name })) }));
  await maybe('les questions d’arrivée', async () => {
    if ((await call('GET', `${G}/onboarding`)).enabled) return;
    let n = BigInt(Date.now() - 1420070400000) << 22n; // Discord veut un identifiant pour chaque question
    const next = () => String(n++);
    const ask = (title, single_select, options) => ({ id: next(), type: 0, title, single_select, required: false, in_onboarding: true, options: options.map(([t, emoji_name, r, c]) => ({ id: next(), title: t, description: null, emoji_name, role_ids: [role[r]], channel_ids: c ? [id[c]] : [] })) });
    await call('PUT', `${G}/onboarding`, {
      enabled: true, mode: 0,
      default_channel_ids: ['rules', 'about', 'start', 'news', 'chat', 'friends', 'looks', 'fr', 'de', 'help', 'bugs', 'ideas'].map((k) => id[k]),
      prompts: [
        ask('Where do you use Konvert?', false, [['Windows', '🪟', 'win'], ['Mac', '🍎', 'mac'], ['Android', '🤖', 'android'], ['iPhone', '📱', 'iphone']]),
        ask('Which languages do you speak?', false, [['English', '🇬🇧', 'en', 'chat'], ['Français', '🇫🇷', 'fr', 'fr'], ['Deutsch', '🇩🇪', 'de', 'de']]),
        ask('Want a ping when a new version is out?', true, [['Yes, tell me', '📣', 'news', 'news']]),
      ],
    });
  });

  const invites = await maybe('le lien d’invitation', () => call('GET', `/channels/${id.start}/invites`));
  const link = invites && (invites.find((v) => v.inviter?.id === me.id && !v.max_age && !v.max_uses) || (await maybe('le lien d’invitation', () => call('POST', `/channels/${id.start}/invites`, { max_age: 0, max_uses: 0, unique: true }))));
  return { guild: guild.id, news: id.news, role: role.news, invite: link ? `https://discord.gg/${link.code}` : '', notes };
}

module.exports = { find, install, about, newsMessage };
