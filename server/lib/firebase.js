// Firebase côté serveur : signer une connexion, lire et écrire dans la base.
// La clé du compte de service est dans la variable Vercel FIREBASE_SERVICE_ACCOUNT, jamais ici.
const crypto = require('crypto');

const STORE = process.env.STORE_URL || 'https://firestore.googleapis.com/v1';
const AUDIENCE = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';

// Une liste de textes reste une liste ; le reste est du texte
const plain = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.arrayValue ? (v.arrayValue.values || []).map((x) => x.stringValue ?? '') : v.stringValue ?? '']));
const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

// Jeton personnalisé Firebase, signé avec la clé du compte de service (valable une heure)
function customToken(uid, claims) {
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const head = b64url({ alg: 'RS256', typ: 'JWT' });
  const body = b64url({ iss: sa.client_email, sub: sa.client_email, aud: AUDIENCE, iat: now, exp: now + 3600, uid, ...(claims && { claims }) });
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

async function storeToken(sa) {
  if (process.env.STORE_URL) return 'owner'; // émulateur, pour les essais
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(body).sign(sa.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${body}.${sig}` }) });
  if (!r.ok) throw new Error(`jeton Firebase : ${r.status}`);
  return (await r.json()).access_token;
}

function store(project, token) {
  const name = `projects/${project}/databases/(default)/documents`;
  const ask = async (url, init = {}) => {
    const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    if (r.status === 404 && !init.method) return null;
    if (!r.ok) throw new Error(`Firestore : ${r.status}`);
    return r.json();
  };
  return {
    get: async (p) => {
      const d = await ask(`${STORE}/${name}/${p.replaceAll(':', '%3A')}`);
      return d && plain(d.fields);
    },
    // Ce document existe-t-il ? Rien de ce qu'il contient n'est lu.
    has: async (p) => !!(await ask(`${STORE}/${name}/${p.replaceAll(':', '%3A')}?mask.fieldPaths=from`)),
    set: (p, o) => ask(`${STORE}/${name}:commit`, { method: 'POST', body: JSON.stringify({ writes: [{ update: { name: `${name}/${p}`, fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { stringValue: v }])) } }] }) }),
    // Crée le document s'il n'existe pas encore ; faux si quelqu'un l'a déjà fait. « until » : sa date de ménage.
    once: async (p, until) => {
      const r = await fetch(`${STORE}/${name}:commit`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ writes: [{ update: { name: `${name}/${p}`, fields: { until: { timestampValue: new Date(until).toISOString() } } }, currentDocument: { exists: false } }] }) });
      return r.ok;
    },
    // Supprime le document ; faux s'il n'existait déjà plus (un code ne sert qu'une fois)
    take: async (p) => {
      const r = await fetch(`${STORE}/${name}:commit`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ writes: [{ delete: `${name}/${p}`, currentDocument: { exists: true } }] }) });
      return r.ok;
    },
    find: async (from, field, value) => {
      const rows = await ask(`${STORE}/${name}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery: { from: [{ collectionId: from }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } }, limit: 10 } }) });
      return rows.filter((r) => r.document).map((r) => ({ id: r.document.name.split('/').pop(), ...plain(r.document.fields) }));
    },
    // Les noms des documents dont la date est passée, puis leur suppression. « before » : la date est un texte, en millisecondes.
    expired: async (from, field, limit, before) => {
      const rows = await ask(`${STORE}/${name}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery: { from: [{ collectionId: from }], select: { fields: [{ fieldPath: '__name__' }] }, where: { fieldFilter: { field: { fieldPath: field }, op: 'LESS_THAN', value: before ? { stringValue: String(before) } : { timestampValue: new Date().toISOString() } } }, limit } }) });
      return rows.filter((r) => r.document).map((r) => r.document.name);
    },
    drop: (names) => ask(`${STORE}/${name}:commit`, { method: 'POST', body: JSON.stringify({ writes: names.map((n) => ({ delete: n })) }) }),
    // Comptes Discord : leur identifiant commence par « discord: ». Rien d'autre que la date n'est lu.
    people: async (after) => {
      const ref = (id) => ({ referenceValue: `${name}/users/${id}` });
      const cond = (op, id) => ({ fieldFilter: { field: { fieldPath: '__name__' }, op, value: ref(id) } });
      const rows = await ask(`${STORE}/${name}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: 'users' }],
        select: { fields: [{ fieldPath: 'createdAt' }] },
        where: { compositeFilter: { op: 'AND', filters: [cond('GREATER_THAN', after), cond('LESS_THAN', 'discord;')] } },
        orderBy: [{ field: { fieldPath: '__name__' } }],
        limit: 200,
      } }) });
      return rows.filter((r) => r.document).map((r) => ({ uid: r.document.name.split('/').pop(), since: Date.parse(r.document.fields?.createdAt?.timestampValue) || 0 }));
    },
    // Comptes Discord reliés dans les réglages, dans l'ordre de leur identifiant
    links: async (after) => {
      const rows = await ask(`${STORE}/${name}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: 'botlinks' }],
        ...(after && { where: { fieldFilter: { field: { fieldPath: '__name__' }, op: 'GREATER_THAN', value: { referenceValue: `${name}/botlinks/${after}` } } } }),
        orderBy: [{ field: { fieldPath: '__name__' } }],
        limit: 200,
      } }) });
      return rows.filter((r) => r.document).map((r) => ({ id: r.document.name.split('/').pop(), since: Number(r.document.fields?.since?.stringValue) || 0 }));
    },
  };
}

async function openStore() {
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  return store(sa.project_id, await storeToken(sa));
}

module.exports = { customToken, openStore };
