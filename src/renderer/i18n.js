// Interface language: English by default, French and German in Settings.
// The interface is written in French; every text shown is swapped for the chosen
// language as it appears (texts in lang-data.js, keyed by the French text).
(() => {
  const D = window.KV_LANG_DATA || { words: {}, patterns: [] };
  const LOCALES = { en: 'en-US', fr: 'fr-FR', de: 'de-DE' };
  const COL = { en: 0, de: 1 };
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
  const SKIP = 'script, style, [translate="no"], [contenteditable="true"]';

  let lang = 'en';
  try { lang = localStorage.getItem('kv-lang') || 'en'; } catch { /* sans gravité */ }
  if (!LOCALES[lang]) lang = 'en';

  // Texts are compared with ordinary spaces: a non-breaking one in lang-data.js must not hide a translation
  const flat = (s) => s.replace(/\s+/g, ' ');
  const words = Object.assign(Object.create(null), Object.fromEntries(Object.entries(D.words).map(([fr, to]) => [flat(fr), to])));

  // {1}… : any text · {n} : a number · {t} : a time like 14:05
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = D.patterns.map(([fr, en, de]) => {
    const keys = [];
    const src = flat(fr).split(/(\{(?:\d|n|t)\})/).map((part) => {
      if (/^\{\d\}$/.test(part)) { keys.push(part); return '(.+?)'; }
      if (part === '{n}') { keys.push(part); return '([\\d\\s.,\\u00a0\\u202f]+)'; }
      if (part === '{t}') { keys.push(part); return '(\\d{1,2}[:.h]\\d{2}(?:\\s?[AP]M)?)'; }
      return esc(part);
    }).join('');
    return { re: new RegExp(`^${src}$`), keys, out: [en, de] };
  });

  // Sizes and speeds: 12,5 Mo → 12.5 MB
  const units = (s) => s.replace(/(\d+)(?:,(\d+))?(\s|\u00a0)?(Ko|Mo|Go)(\/s)?(?![\p{L}])/gu, (_, a, b, sp, u, ps) =>
    `${a}${b ? (lang === 'en' ? '.' : ',') + b : ''}${sp || ''}${{ Ko: 'KB', Mo: 'MB', Go: 'GB' }[u]}${ps || ''}`);

  function tr(text) {
    if (lang === 'fr' || !text) return text;
    const core = flat(text).trim();
    if (!core || !/\p{L}/u.test(core)) return text;
    const lead = text.match(/^\s*/)[0];
    const trail = text.match(/\s*$/)[0];
    const col = COL[lang];
    const w = words[core];
    if (w) return lead + w[col] + trail;
    for (const p of patterns) {
      const m = core.match(p.re);
      if (!m) continue;
      let out = p.out[col];
      p.keys.forEach((k, i) => { out = out.replace(k, tr(m[i + 1])); });
      return lead + units(out) + trail;
    }
    const u = units(core);
    return u === core ? text : lead + u + trail;
  }

  /* ---------- Swapping the texts on the page ---------- */

  const skipped = (el) => !el || el.closest?.(SKIP);

  function doText(node) {
    if (node.parentElement?.tagName === 'TEXTAREA') return;
    if (node.__kvOut !== node.data) node.__kvFr = node.data; // new text from the app
    const out = tr(node.__kvFr);
    node.__kvOut = out;
    if (out !== node.data) node.data = out;
  }
  function doAttrs(el) {
    const kept = (el.__kvAttr ||= {});
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v == null) continue;
      const k = kept[a];
      const fr = k && k.out === v ? k.fr : v;
      const out = tr(fr);
      kept[a] = { fr, out };
      if (out !== v) el.setAttribute(a, out);
    }
  }
  function walk(root) {
    if (root.nodeType === 3) {
      if (!skipped(root.parentElement)) doText(root);
      return;
    }
    if (root.nodeType !== 1 || skipped(root)) return;
    doAttrs(root);
    const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = it.nextNode(); n; n = it.nextNode()) (n.nodeType === 3 ? doText(n) : doAttrs(n));
  }

  const observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') { if (!skipped(m.target.parentElement)) doText(m.target); }
      else if (m.type === 'attributes' && !skipped(m.target)) doAttrs(m.target);
    }
  });

  function start() {
    walk(document.body);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  // Drawn texts (the shared Konverto picture)
  const fill = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { return fill.call(this, tr(String(text)), ...rest); };

  function apply() {
    window.KV_LOCALE = LOCALES[lang];
    document.documentElement.lang = lang;
  }
  apply();

  window.KV = {
    t: tr,
    get lang() { return lang; },
    setLang(l) {
      if (!LOCALES[l] || l === lang) return;
      lang = l;
      try { localStorage.setItem('kv-lang', l); } catch { /* sans gravité */ }
      apply();
      walk(document.body);
      document.dispatchEvent(new CustomEvent('kv-lang', { detail: l }));
    },
  };

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
