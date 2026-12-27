// Notifications de l'app iPhone (Web Push : RFC 8291 pour le chiffrement, RFC 8292 pour la signature).
// La clé qui signe est tirée de FIREBASE_SERVICE_ACCOUNT : aucun secret de plus à garder.
const crypto = require('crypto');

const b64 = (b) => Buffer.from(b).toString('base64url');
const hkdf = (key, salt, info, n) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, n));

let pair = null;
function keys() {
  if (pair) return pair;
  const seed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT).private_key;
  const ec = crypto.createECDH('prime256v1');
  for (let i = 0; ; i++) {
    try { ec.setPrivateKey(hkdf(seed, 'konvert', `notifications ${i}`, 32)); break; } catch { /* hors de la courbe : la suivante */ }
  }
  const pub = ec.getPublicKey();
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)), d: b64(ec.getPrivateKey()) } });
  return (pair = { pub: b64(pub), key });
}

// Seuls les services de notification connus : le serveur n'appelle jamais une adresse quelconque
const HOSTS = /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
function goodSub(s) {
  try {
    const u = new URL(s.endpoint);
    return (process.env.PUSH_TEST === u.origin || (u.protocol === 'https:' && !u.port && HOSTS.test(u.hostname))) && s.endpoint.length < 1000
      && Buffer.from(s.keys.p256dh, 'base64url').length === 65 && Buffer.from(s.keys.auth, 'base64url').length === 16;
  } catch { return false; }
}

function seal(text, sub, salt = crypto.randomBytes(16), own) {
  const ec = crypto.createECDH('prime256v1');
  own ? ec.setPrivateKey(own) : ec.generateKeys();
  const theirs = Buffer.from(sub.keys.p256dh, 'base64url');
  const mine = ec.getPublicKey();
  const ikm = hkdf(ec.computeSecret(theirs), Buffer.from(sub.keys.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const c = crypto.createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const body = Buffer.concat([c.update(text), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, body]);
}

// Vrai si la notification est partie, « gone » si ce téléphone n'en veut plus
async function send(sub, what) {
  const { pub, key } = keys();
  const claim = `${b64('{"typ":"JWT","alg":"ES256"}')}.${b64(JSON.stringify({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://konvert-auth.vercel.app' }))}`;
  const jwt = `${claim}.${crypto.sign('sha256', Buffer.from(claim), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  const r = await fetch(sub.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000), headers: { Authorization: `vapid t=${jwt}, k=${pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' }, body: seal(JSON.stringify(what), sub) });
  if ([404, 410].includes(r.status)) return 'gone';
  if (!r.ok) console.error('notification', r.status, (await r.text()).slice(0, 200));
  return r.ok;
}

module.exports = { keys, goodSub, seal, send };
