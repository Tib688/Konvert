// Signs the files of a release with Konvert's own key, which stays on the owner's computer.
//   node build/sign-release.js --create <key.pem>            once: makes the key, prints its public part
//   node build/sign-release.js <key.pem> <version> <folder>  writes Konvert-<version>-signed.txt in the folder
// The private key must never be in the repository, on GitHub or in a CI secret: its whole point
// is that someone who gets into the GitHub account still cannot publish an update.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const raw = (key) => key.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
const [first, ...rest] = process.argv.slice(2);

if (first === '--create') {
  const file = path.resolve(rest[0] || '');
  const root = path.resolve(__dirname, '..');
  if (!rest[0] || file.startsWith(root + path.sep)) throw new Error('Choose a place outside the repository');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  // « wx »: never replaces a key that exists
  fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  console.log(`Public key, for UPDATE_KEYS in src-tauri/src/update.rs:\n${raw(publicKey)}`);
} else {
  const [version, folder] = rest;
  if (!folder || !/^\d+(\.\d+){1,3}$/.test(version)) throw new Error('node build/sign-release.js <key.pem> <version> <folder>');
  const key = crypto.createPrivateKey(fs.readFileSync(first));
  const files = fs.readdirSync(folder).filter((f) => f.startsWith('Konvert-') && f.includes(version) && /\.(exe|dmg|apk|zip)$/.test(f)).sort();
  if (!files.length) throw new Error(`No file of version ${version} in ${folder}`);
  const sum = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(folder, f))).digest('hex');
  const text = `konvert-update 1\n${version}\n${files.map((f) => `${sum(f)}  ${f}\n`).join('')}`;
  const out = path.join(folder, `Konvert-${version}-signed.txt`);
  fs.writeFileSync(out, `${crypto.sign(null, Buffer.from(text), key).toString('base64')}\n${text}`);
  console.log(`${out}: ${files.length} files signed`);
}
