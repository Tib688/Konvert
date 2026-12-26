// Renders the README banner and the social preview: black background, neon logo, and the app itself.
//   npx electron build/make-banner.js   (assets/app.png = app screenshot, 2480 × 1600; assets/phone.png = Android screenshot)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const b64 = (f) => fs.readFileSync(path.join(root, f)).toString('base64');
const shot = b64('assets/app.png');
const phone = b64('assets/phone.png');
const display = b64('src/renderer/fonts/bricolage.woff2');
const sans = b64('src/renderer/fonts/onest.woff2');
const mark = `<svg viewBox="0 0 512 512"><path d="M126.1 181 A150 150 0 0 1 385.9 181M385.9 331 A150 150 0 0 1 126.1 331" fill="none" stroke="#0c0e13" stroke-width="40"/><path d="M411.9 226 417.1 163 354.7 199zM100.1 286 94.9 349 157.3 313zM226 192v128l104-64z" fill="#0c0e13"/></svg>`;
const html = `<meta charset="utf-8"><style>
  @font-face { font-family: D; src: url(data:font/woff2;base64,${display}); font-weight: 200 800; }
  @font-face { font-family: S; src: url(data:font/woff2;base64,${sans}); font-weight: 100 900; }
  body { margin: 0; width: 1280px; height: 640px; overflow: hidden; position: relative; background: #07080c; color: #f4f2eb; font-family: S, sans-serif; }
  .logo { position: absolute; left: 80px; top: 152px; display: flex; align-items: center; gap: 20px; }
  .mark { width: 76px; height: 76px; padding: 14px; box-sizing: border-box; border-radius: 20px; background: #c6f45c; }
  .mark svg { display: block; width: 100%; height: 100%; }
  h1 { margin: 0; font: 600 84px/1 D; letter-spacing: -2px; }
  p { position: absolute; left: 82px; top: 276px; margin: 0; width: 420px; font-size: 30px; line-height: 40px; color: #f4f2eb; }
  small { position: absolute; left: 82px; top: 396px; font-size: 20px; line-height: 28px; color: #a7abb7; }
  small b { color: #c6f45c; font-weight: 500; }
  .win { position: absolute; left: 560px; top: 72px; width: 900px; border-radius: 14px; overflow: hidden; box-shadow: 0 0 0 1px rgba(214,224,255,.12), 0 30px 80px rgba(0,0,0,.6); }
  .win img { display: block; width: 100%; }
  .phone { position: absolute; left: 1010px; top: 250px; width: 200px; padding: 8px; border-radius: 30px; background: #15171d; box-shadow: 0 0 0 1px rgba(214,224,255,.14), 0 30px 70px rgba(0,0,0,.7); }
  .phone img { display: block; width: 100%; border-radius: 22px; }
</style>
<div class="logo"><div class="mark">${mark}</div><h1>Konvert</h1></div>
<p>Download and convert your videos and music</p>
<small>Free, no ads, everything stays on your computer<br><b>Windows, Mac and Android</b></small>
<div class="win"><img src="data:image/png;base64,${shot}"></div>
<div class="phone"><img src="data:image/png;base64,${phone}"></div>`;
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 640, useContentSize: true, show: false, webPreferences: { offscreen: true } });
  const tmp = path.join(app.getPath('temp'), 'konvert-banner.html');
  fs.writeFileSync(tmp, html);
  await win.loadFile(tmp);
  await new Promise((r) => setTimeout(r, 800));
  const img = (await win.webContents.capturePage()).resize({ width: 1280, height: 640, quality: 'best' }).toPNG();
  for (const f of ['banner-2.png', 'social-preview.png']) fs.writeFileSync(path.join(root, 'assets', f), img);
  fs.unlinkSync(tmp);
  app.quit();
});
