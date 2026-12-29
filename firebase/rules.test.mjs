// Firestore rules, tried as an attacker would and as Konvert does.
// Needs only the local emulator, never the real database:
//   npx firebase-tools@14 emulators:exec --only firestore --project demo-konvert "node --test firebase/rules.test.mjs"
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
assert.match(HOST, /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/, 'only the emulator of this computer');
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-konvert';
const DOCS = `projects/${PROJECT}/databases/(default)/documents`;
const URL = `http://${HOST}/v1/${DOCS}`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (uid) => {
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: uid, user_id: uid, iat: now, exp: now + 3600, aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}` })}.`;
};
class Time { constructor(d) { this.iso = new Date(d).toISOString(); } }
const value = (v) => {
  if (v === null) return { nullValue: null };
  if (v instanceof Time) return { timestampValue: v.iso };
  if (v instanceof Uint8Array) return { bytesValue: Buffer.from(v).toString('base64') };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(value) } };
  if (typeof v === 'object') return { mapValue: { fields: fields(v) } };
  if (typeof v === 'number') return { integerValue: String(v) };
  return typeof v === 'boolean' ? { booleanValue: v } : { stringValue: v };
};
const fields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)]));
// A write, as Konvert sends it. now: fields set to the server's time. mask: only these change.
const put = (path, data, { now = [], mask, fresh } = {}) => ({
  update: { name: `${DOCS}/${path}`, fields: fields(data) },
  ...(mask ? { updateMask: { fieldPaths: mask } } : {}),
  ...(fresh ? { currentDocument: { exists: false } } : {}),
  ...(now.length ? { updateTransforms: now.map((fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })) } : {}),
});
const del = (path) => ({ delete: `${DOCS}/${path}` });
const call = async (who, url, body) => {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { ...(who ? { authorization: `Bearer ${who === 'console' ? 'owner' : token(who)}` } : {}), 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const write = (who, ...writes) => call(who, `${URL}:commit`, { writes });
const read = (who, path) => call(who, `${URL}/${path}`);
const all = (who, name, field, uid) => call(who, `${URL}:runQuery`, { structuredQuery: { from: [{ collectionId: name }], ...(field ? { where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: value(uid) } } } : {}) } });
const yes = async (p, why) => { const r = await p; assert.equal(r.status, 200, `${why}: ${JSON.stringify(r.body).slice(0, 300)}`); };
const no = async (p, why) => { const r = await p; assert.equal(r.status, 403, `${why}: ${r.status}`); };

const [A, B, C, X] = ['uidAlice1', 'uidBob111', 'discord:12345', 'uidMallory'];
const profile = (pseudo, more = {}) => ({ pseudo, name: pseudo, bio: '', avatar: '', birthdate: '2000-01-01', ...more });
const signUp = (uid, pseudo, more) => write(uid, put(`usernames/${pseudo}`, { uid }, { fresh: true }), put(`users/${uid}`, profile(pseudo, more), { fresh: true, now: ['createdAt'] }));
const ask = (from, to, fp, tp) => put(`requests/${from}_${to}`, { from, to, fromPseudo: fp, toPseudo: tp, at: '1' });
const pair = (a, b, pa, pb) => (a < b ? put(`friends/${a}_${b}`, { a, b, pa, pb, at: '1' }) : put(`friends/${b}_${a}`, { a: b, b: a, pa: pb, pb: pa, at: '1' }));
const chat = (a, b) => (a < b ? `chats/${a}_${b}` : `chats/${b}_${a}`);

before(async () => {
  await fetch(`http://${HOST}/emulator/v1/${DOCS}`, { method: 'DELETE' });
  for (const [u, p] of [[A, 'alice'], [B, 'bob'], [C, 'carol'], [X, 'mallory']]) await yes(signUp(u, p), `sign up ${p}`);
  // Alice and Bob are friends, Mallory is Bob's friend too, Carol is nobody's
  await yes(write(A, ask(A, B, 'alice', 'bob')), 'ask');
  await yes(write(B, pair(A, B, 'alice', 'bob'), del(`requests/${A}_${B}`)), 'accept');
  await yes(write(X, ask(X, B, 'mallory', 'bob')), 'ask');
  await yes(write(B, pair(X, B, 'mallory', 'bob'), del(`requests/${X}_${B}`)), 'accept');
});

test('accounts', async () => {
  await no(read(X, `users/${A}`), 'reads another account');
  await no(read(null, `users/${A}`), 'reads without signing in');
  await no(write(X, put(`users/${A}`, { bio: 'x' }, { mask: ['bio'] })), 'changes another account');
  await no(write(A, put(`users/${A}`, { birthdate: '1990-01-01' }, { mask: ['birthdate'] })), 'changes the birth date');
  await no(write(A, put(`users/${A}`, { role: 'owner' }, { mask: ['role'] })), 'adds a field');
  await no(write(A, put(`users/${A}`, { avatar: 'https://example.invalid/spy.png' }, { mask: ['avatar'] })), 'a picture that tells who looks');
  await yes(write(A, put(`users/${A}`, { avatar: 'data:image/jpeg;base64,AAAA', bio: 'salut' }, { mask: ['avatar', 'bio'] })), 'own picture');
  const child = `${new Date().getUTCFullYear() - 9}-01-01`;
  await no(signUp('uidChild01', 'petit', { birthdate: child }), 'under 13');
  await no(write(A, del(`users/${A}`)), 'deletes the profile alone');
});

test('pseudos', async () => {
  await no(write(X, put('usernames/alice', { uid: X })), 'takes a used pseudo');
  await no(write(X, put('usernames/reserve1', { uid: X }, { fresh: true })), 'collects pseudos');
  await no(write(X, del('usernames/mallory')), 'gives back the pseudo still in use');
  await no(write(X, del('usernames/alice')), "frees someone else's pseudo");
  await no(all(X, 'usernames'), 'lists every pseudo');
  // As the apps change it, all at once
  await yes(write(X, put(`users/${X}`, { pseudo: 'mallory2' }, { mask: ['pseudo'] }), put('usernames/mallory2', { uid: X }, { fresh: true }), del('usernames/mallory')), 'changes pseudo');
  await yes(write(X, put(`users/${X}`, { pseudo: 'mallory' }, { mask: ['pseudo'] }), put('usernames/mallory', { uid: X }, { fresh: true }), del('usernames/mallory2')), 'and back');
});

test('roles and what only the team may do', async () => {
  await no(write(X, put(`roles/${X}`, { role: 'owner' })), 'makes itself owner');
  await no(write(X, put('config/announce', { text: 'x', by: X }, { now: ['at'] })), 'speaks for the team');
  await yes(write('console', put(`roles/${A}`, { role: 'owner' })), 'set outside the app');
  await yes(read(A, `roles/${A}`), 'own role');
  await no(read(X, `roles/${A}`), 'finds out who is owner');
  await no(all(X, 'roles'), 'lists the roles');
  await no(read(X, 'extras/any'), 'reads the team skins');
  await no(all(X, 'reports'), 'reads the reports');
  await yes(write(A, put('config/announce', { text: 'Salut', by: A }, { now: ['at'] })), 'the owner speaks');
});

test('friends', async () => {
  await no(write(X, pair(X, A, 'mallory', 'alice')), 'a friend without asking');
  await no(write(X, ask(X, A, 'bob', 'alice')), 'asks under another pseudo');
  await yes(write(X, ask(X, A, 'mallory', 'alice')), 'asks');
  await no(write(X, pair(X, A, 'mallory', 'alice')), 'accepts its own request');
  await no(write(A, pair(X, A, 'bob', 'alice')), 'stores a false pseudo for the other');
  await no(write(A, pair(X, A, 'mallory', 'bob')), 'stores a false pseudo for itself');
  await no(read(C, `requests/${X}_${A}`), "reads others' request");
  await yes(write(A, put(`blocks/${A}_${X}`, { from: A, to: X, pseudo: 'mallory' }), del(`requests/${X}_${A}`)), 'blocks');
  await no(write(X, ask(X, A, 'mallory', 'alice')), 'asks again once blocked');
  await no(read(X, `blocks/${A}_${X}`), 'finds out it is blocked');
  // The pseudo changed between the request and the answer
  await yes(write(C, ask(C, B, 'carol', 'bob')), 'asks');
  await yes(write(C, put(`users/${C}`, { pseudo: 'carol2' }, { mask: ['pseudo'] }), put('usernames/carol2', { uid: C }, { fresh: true }), del('usernames/carol')), 'changes pseudo');
  await yes(write(B, pair(C, B, 'carol', 'bob'), del(`requests/${C}_${B}`)), 'accepted all the same');
  await yes(write(B, del(C < B ? `friends/${C}_${B}` : `friends/${B}_${C}`)), 'no longer friends');
});

test('cards and outfits: friends only', async () => {
  await yes(write(A, put(`cards/${A}`, { pseudo: 'alice', name: 'Alice', bio: '', avatar: 'data:image/png;base64,AAAA' })), 'own card');
  await no(write(A, put(`cards/${A}`, { pseudo: 'alice', name: 'Alice', bio: '', avatar: 'https://example.invalid/x' })), 'a card that tells who looks');
  await yes(read(B, `cards/${A}`), 'a friend');
  await no(read(C, `cards/${A}`), 'a stranger');
  await no(write(X, put(`cards/${X}`, { pseudo: 'alice', name: 'Alice', bio: '', avatar: '' })), "wears someone else's pseudo");
});

test('private messages', async () => {
  const c = chat(A, B);
  const [a, b] = [A, B].sort();
  await yes(write(A, put(c, { a, b, unreadFor: B }), put(`${c}/messages/m1`, { from: A, text: 'coucou' }, { now: ['at'] })), 'writes');
  await yes(read(B, `${c}/messages/m1`), 'the friend reads');
  for (const who of [C, X, null]) await no(read(who, `${c}/messages/m1`), 'someone else reads');
  await no(all(X, 'chats', 'a', a), "lists others' chats");
  await no(write(X, put(`${c}/messages/m2`, { from: X, text: 'x' }, { now: ['at'] })), 'writes in it');
  await no(write(B, put(`${c}/messages/m2`, { from: A, text: 'x' }, { now: ['at'] })), 'writes as the other');
  await no(write(B, put(`${c}/messages/m1`, { text: 'changed' }, { mask: ['text'], now: ['edited'] })), "changes the other's words");
  await no(write(B, del(`${c}/messages/m1`)), "deletes the other's message");
  await no(write(A, put(`${c}/messages/m3`, { from: A, text: 'x'.repeat(1001) }, { now: ['at'] })), 'too long');
  await no(write(C, put(`${chat(C, A)}/messages/m1`, { from: C, text: 'x' }, { now: ['at'] })), 'writes to a stranger');
});

test('groups', async () => {
  const id = `groups/g-${'a1'.repeat(16)}`;
  await yes(write(B, put(id, { name: 'Club', owner: B, members: [B], names: { [B]: 'bob' }, unread: [] }, { now: ['last'] })), 'creates');
  await no(read(X, id), 'reads without being in it');
  await no(write(X, put(id, { members: [B, X], names: { [B]: 'bob', [X]: 'mallory' } }, { mask: ['members', 'names'] })), 'lets itself in');
  await yes(write(B, put(id, { members: [B, A], names: { [B]: 'bob', [A]: 'alice' } }, { mask: ['members', 'names'] })), 'adds a friend');
  await no(write(B, put(id, { members: [B, A, C], names: { [B]: 'bob', [A]: 'alice', [C]: 'carol2' } }, { mask: ['members', 'names'] })), 'adds a stranger');
  await yes(write(A, put(`${id}/messages/m1`, { from: A, by: 'alice', text: 'yo' }, { now: ['at'] })), 'a member writes');
  await no(write(A, put(`${id}/messages/m2`, { from: A, by: 'bob', text: 'yo' }, { now: ['at'] })), 'writes under another name');
  await no(read(X, `${id}/messages/m1`), 'a stranger reads');
  await no(write(A, put(id, { owner: A }, { mask: ['owner'] })), 'takes the group');
  await no(write(A, put(id, { name: 'Hacked' }, { mask: ['name'] })), 'renames without being the owner');
  const pic = 'data:image/jpeg;base64,AAAA';
  await yes(write(B, put(id, { photo: pic }, { mask: ['photo'] })), 'the owner sets the photo');
  await no(write(A, put(id, { photo: pic + 'BBBB' }, { mask: ['photo'] })), 'sets the photo without being the owner');
  await no(write(B, put(id, { photo: 'https://example.com/track.png' }, { mask: ['photo'] })), 'sets a remote photo');
  await no(write(B, put(id, { photo: pic + 'A'.repeat(41000) }, { mask: ['photo'] })), 'sets a huge photo');
  await yes(write(B, put(id, { photo: '' }, { mask: ['photo'] })), 'the owner removes the photo');
  await no(write(A, put(id, { members: [A], names: { [A]: 'alice' } }, { mask: ['members', 'names'] })), 'throws the owner out');
  await no(write(A, del(id)), 'deletes the group');
});

test('files and pictures of a chat', async () => {
  const part = (n) => `parts/${n.repeat(32)}-0`;
  const soon = new Time(Date.now() + 864e5);
  const body = { chat: chat(A, B).slice(6), from: A, data: new Uint8Array(10), until: soon };
  await yes(write(A, put(part('a'), body)), 'sends');
  await yes(read(B, part('a')), 'the friend reads');
  await no(read(X, part('a')), 'a stranger reads');
  await no(write(X, put(part('b'), { ...body, from: X })), 'puts one in their chat');
  await no(write(A, put(part('c'), { ...body, until: new Time(Date.now() + 40 * 864e5) })), 'kept too long');
  await no(write(B, del(part('a'))), "deletes the other's");
});

test('direct sending', async () => {
  const t = { from: X, to: B, fromPseudo: 'mallory', name: 'clip.mp4', size: '10', offer: 'v=0', answer: '', status: 'offer', at: '1' };
  await no(write(X, put('transfers/t1', { ...t, fromPseudo: 'alice' })), 'offers a file as another friend');
  await no(write(X, put('transfers/t1', { ...t, from: A, fromPseudo: 'alice' })), 'offers a file as someone else');
  await no(write(X, put('transfers/t1', { ...t, to: A })), 'offers a file to a stranger');
  await yes(write(X, put('transfers/t1', t)), 'offers a file');
  await no(read(A, 'transfers/t1'), 'someone else sees it');
  await no(write(B, put('transfers/t1', { name: 'virus.exe', answer: 'v=0', status: 'answer' }, { mask: ['name', 'answer', 'status'] })), 'changes the offer');
  await yes(write(B, put('transfers/t1', { answer: 'v=0', status: 'answer' }, { mask: ['answer', 'status'] })), 'answers');
});

test('my own devices', async () => {
  const l = { uid: A, url: 'https://example.invalid/v', format: 'mp4', state: 'new', at: '1', kind: 'link', opts: '{}' };
  await yes(write(A, put('remote/r1', l)), 'sends a link');
  await no(read(X, 'remote/r1'), "reads someone's links");
  await no(write(X, put('remote/r2', { ...l, uid: A })), "sends a link to someone's computer");
  await no(write(A, put('remote/r3', { ...l, url: 'file:///etc/passwd' })), 'not a web link');
  await yes(write(A, put('remote/r1', { state: 'taken', percent: '40' }, { mask: ['state', 'percent'] })), 'moves on');
  await no(write(A, put('remote/r1', { percent: 'x'.repeat(5000) }, { mask: ['percent'] })), 'fills the database');
  await no(read(X, `saves/${A}`), 'reads the progress of another');
  await no(write(X, put(`prefs/${A}`, { discordNews: '1' })), "changes someone's choice");
});

test('nothing else is open', async () => {
  for (const p of ['admin/x', 'pair/x', 'links/x', 'push/x', `tokens/${A}`]) {
    await no(read(A, p), p);
    await no(write(A, put(p, { x: '1' })), p);
  }
});
