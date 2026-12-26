// Exports the format catalogue (src/renderer/formats.js) as JSON for the Rust engine.
//   node build/formats-json.js
const fs = require('fs');
const path = require('path');
const { FORMATS } = require('../src/renderer/formats');
const out = {};
for (const [fmt, f] of Object.entries(FORMATS)) {
  out[fmt] = {
    kind: f.kind,
    cvOnly: !!f.cvOnly,
    fields: f.fields.map((x) => ({
      id: x.id, type: x.type, def: x.def, on: x.on || null,
      options: x.options ? x.options.map((o) => o[0]) : null,
      min: x.min ?? null, max: x.max ?? null,
    })),
  };
}
fs.writeFileSync(path.join(__dirname, '..', 'src-tauri', 'formats.json'), JSON.stringify(out, null, 1) + '\n');
console.log(Object.keys(out).length, 'formats');
