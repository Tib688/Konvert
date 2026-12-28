// Ce que l'app iPhone partage avec celle de l'ordinateur (polices, images, formats, garde-robe, Konverto en 3D) :
// pris à côté sur un ordinateur de travail, sinon dans le dépôt de Konvert, à une version fixe.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, inflateSync, crc32 } from 'node:zlib';

const REF = process.env.KONVERT_REF || 'v2.6.0';
const TO = 'public/app/';
async function home() {
  if (existsSync('../src/renderer/wardrobe.js')) return '..';
  const r = await fetch(`https://codeload.github.com/Tib688/Konvert/tar.gz/${REF}`);
  if (!r.ok) throw new Error(`${REF} : ${r.status}`);
  const dir = mkdtempSync(join(tmpdir(), 'konvert-'));
  writeFileSync(join(dir, 'k.tgz'), Buffer.from(await r.arrayBuffer()));
  execFileSync('tar', ['-xzf', 'k.tgz', '--strip-components=1'], { cwd: dir });
  return dir;
}
const SRC = await home();
const take = (p) => readFileSync(join(SRC, p));

// L'icône aux couleurs du logo de l'app, sans transparence (l'iPhone mettrait du noir) :
// le fond sombre devient vert, le dessin blanc devient sombre.
// Le vert est un dégradé : avec les icônes sombres, l'iPhone efface un fond uni et l'icône devient toute noire
const LIME = [[228, 255, 146], [156, 216, 42]];
const DARK = [12, 14, 19];
function fill(png) {
  const parts = [];
  let w = 0;
  let h = 0;
  for (let o = 8; o < png.length; o += 12 + png.readUInt32BE(o)) {
    const type = png.toString('latin1', o + 4, o + 8);
    const data = png.subarray(o + 8, o + 8 + png.readUInt32BE(o));
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6 || data[12]) throw new Error('icône inattendue');
    }
    if (type === 'IDAT') parts.push(data);
  }
  const raw = inflateSync(Buffer.concat(parts));
  const row = w * 4;
  const px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) {
    const kind = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const a = x > 3 ? px[y * row + x - 4] : 0;
      const b = y ? px[(y - 1) * row + x] : 0;
      const c = x > 3 && y ? px[(y - 1) * row + x - 4] : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const near = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      px[y * row + x] = raw[y * (row + 1) + 1 + x] + [0, a, b, (a + b) >> 1, near][kind];
    }
  }
  const out = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * row + x * 4;
      const k = Math.max(0, Math.min(1, ((px[i] / 255) * (px[i + 3] / 255) - 0.2) / 0.8));
      const d = (x / (w - 1) + y / (h - 1)) / 2;
      for (let c = 0; c < 3; c++) out[y * (w * 3 + 1) + 1 + x * 3 + c] = Math.round(DARK[c] * k + (LIME[0][c] + (LIME[1][c] - LIME[0][c]) * d) * (1 - k));
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const ends = Buffer.alloc(8);
    ends.writeUInt32BE(data.length, 0);
    ends.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', head), chunk('IDAT', deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync(`${TO}fonts`, { recursive: true });
for (const f of ['onest.woff2', 'bricolage.woff2', 'LICENSES.txt']) writeFileSync(`${TO}fonts/${f}`, take(`src/renderer/fonts/${f}`));
writeFileSync(`${TO}ghost.webp`, take('src/renderer/img/peek.webp'));
writeFileSync(`${TO}icon.png`, fill(take('src-tauri/icons/icon.png')));
mkdirSync(`${TO}k`, { recursive: true });
for (const f of ['formats.js', 'wardrobe.js', 'extra.js', 'progress.js', 'chat-kit.js', 'chat-kit.css', 'together.js', 'games.js', 'tune.js', 'home.js', 'home3d.js', 'qr.js', 'img/react', 'lang-data.js', 'i18n.js', 'konverto3d.js', 'konverto.glb', 'vendor', 'konverto']) cpSync(join(SRC, 'src/renderer', f), `${TO}k/${f}`, { recursive: true });

// Version, nouveautés et questions fréquentes : reprises de l'app d'ordinateur
const code = take('src/renderer/renderer.js').toString();
const news = new Function(`return ${code.match(/const NEWS = (\{[\s\S]*?\n {2}\});/)[1]}`)();
const plain = (h) => h.split(/<[^>]+>/).map((x) => x.replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')).filter(Boolean);
const faq = [...take('src/renderer/index.html').toString().matchAll(/<details data-topic="[^"]*"><summary>(.*?)<\/summary><div class="faq-a">(.*?)<\/div><\/details>/g)]
  .filter(([, , a]) => !a.includes('<kbd')).map(([, q, a]) => [plain(q).join(''), plain(a)]);
if (!faq.length) throw new Error('questions introuvables');
const { version } = JSON.parse(take('package.json'));
writeFileSync(`${TO}k/about.js`, `window.VERSION = ${JSON.stringify(version)};\nwindow.ABOUT = ${JSON.stringify({ news: news[version] || [], faq })};\n`);
