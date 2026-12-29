// The ffmpeg shipped inside Konvert must be exactly the one checked by hand: a changed file stops the build.
//   node build/check-ffmpeg.js <rust target>
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ffmpeg-static b6.1.1, sums published by GitHub for each file of the release
const SUMS = {
  'aarch64-apple-darwin': 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584',
  'x86_64-apple-darwin': 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
  'x86_64-pc-windows-msvc': '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00',
};
const target = process.argv[2];
const file = path.join(__dirname, '..', 'node_modules', 'ffmpeg-static', target?.includes('windows') ? 'ffmpeg.exe' : 'ffmpeg');
const sum = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if (!SUMS[target] || sum !== SUMS[target]) {
  console.error(`Unexpected ffmpeg for ${target}: ${sum}`);
  process.exit(1);
}
console.log(`ffmpeg for ${target}: as expected`);
