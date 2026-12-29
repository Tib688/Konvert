// Génère les icônes de la barre des menus (Mac) et de la zone de notification (Windows).
//   npx electron build/make-tray.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const mark = (c) => `<path d="M126.1 181 A150 150 0 0 1 385.9 181M385.9 331 A150 150 0 0 1 126.1 331" fill="none" stroke="${c}" stroke-width="46"/>
  <path d="M411.9 226 417.1 163 354.7 199zM100.1 286 94.9 349 157.3 313zM226 192v128l104-64z" fill="${c}" stroke="${c}" stroke-width="10" stroke-linejoin="round"/>`;
// Mac : gabarit noir sur transparent, macOS le colore selon le thème. La barre l'affiche sur 18 points de haut,
// soit 36 pixels sur un écran Retina : à cette taille exacte, rien n'est étiré. Traits un peu plus pleins, bouts ronds.
const mac = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="46 46 420 420"><path d="M126.1 181A150 150 0 0 1 385.9 181M385.9 331A150 150 0 0 1 126.1 331" fill="none" stroke="#000" stroke-width="46" stroke-linecap="round"/><path d="M416.9 234.7 342.6 206 429.2 156zM95.1 277.3 169.4 306 82.8 356zM214 190v132l110-66z" fill="#000" stroke="#000" stroke-width="14" stroke-linejoin="round"/></svg>`;
// Windows : le logo de l'app, blanc sur carré sombre
const winIco = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 512 512"><rect x="8" y="8" width="496" height="496" rx="110" fill="#141415"/><g transform="translate(256 256) scale(1.12) translate(-256 -256)">${mark('#fff')}</g></svg>`;
const OUT = path.join(__dirname, '..', 'src', 'tray');
const jobs = [['trayTemplate.png', mac(18)], ['trayTemplate@2x.png', mac(36)], ['tray.png', winIco(16)], ['tray@2x.png', winIco(32)]];

app.commandLine.appendSwitch('force-device-scale-factor', '1'); // sinon l'image est agrandie puis réduite, donc floue
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 64, height: 64, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  for (const [name, svg] of jobs) {
    const s = +/width="(\d+)"/.exec(svg)[1];
    await win.loadURL('data:text/html,' + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`));
    await new Promise((r) => setTimeout(r, 300));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: s, height: s });
    if (img.getSize().width !== s) throw new Error(`${name} : ${img.getSize().width} pixels au lieu de ${s}`);
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
    console.log(name, img.getSize());
  }
  app.quit();
});
