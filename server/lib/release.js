// La dernière version de Konvert sur GitHub, et ses nouveautés
const GITHUB = process.env.GITHUB_API || 'https://api.github.com';

async function latest() {
  const g = await fetch(`${GITHUB}/repos/Tib688/Konvert/releases/latest`, { headers: { 'User-Agent': 'Konvert', Accept: 'application/vnd.github+json' } });
  if (!g.ok) throw new Error(`GitHub : ${g.status}`);
  return g.json();
}

// Les nouveautés, sans la partie téléchargements : le lien suffit
function changelog(body) {
  const text = String(body || '').replace(/\r/g, '').split(/\n(?:-{3,}|## [^\n]*Download[^\n]*)(?=\n|$)/i)[0].replace(/^## .*\n+/, '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (text.length <= 3500) return text;
  return `${text.slice(0, text.lastIndexOf('\n', 3500))}\n…`;
}

module.exports = { latest, changelog };
