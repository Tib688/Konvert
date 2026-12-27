// Encrypted wardrobe extras. Nothing here can be read without its own key.
(() => {
  const W = window.KWardrobe;
  const enc = new TextEncoder();
  const from64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  const sha = (t) => crypto.subtle.digest('SHA-256', enc.encode(t));
  const home = new URL('konverto/extra/', document.currentScript.src).href;
  const get = async (path) => {
    const r = await fetch(home + path);
    if (!r.ok) throw new Error(path);
    return r;
  };
  async function unseal(key, data) {
    const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, k, data.subarray(12)));
  }
  const isId = (id) => /^[a-z0-9]{16}$/.test(id || '');
  const opened = new Map();
  // Decrypts one extra and adds it to the wardrobe
  function open(id) {
    if (!isId(id)) return Promise.reject(new Error('id'));
    if (!opened.has(id)) {
      const p = (async () => {
        const file = await get(`${hex(await sha(`file:${id}`)).slice(0, 24)}.bin`);
        const { name, def, tex } = JSON.parse(await unseal(await sha(`key:${id}`), new Uint8Array(await file.arrayBuffer())));
        const lang = (window.KV_LOCALE || 'en').slice(0, 2);
        W.SKINS[id] = { name: name[lang] || name.en, rarity: 'extra', role: true };
        return { def, tex: (n) => (tex[n] ? URL.createObjectURL(new Blob([from64(tex[n])], { type: 'image/webp' })) : null) };
      })();
      opened.set(id, p);
      p.catch(() => opened.delete(id));
    }
    return opened.get(id);
  }
  let index = null;
  async function attempt(text) {
    index ||= get('index.json').then((r) => r.json()).catch((e) => { index = null; throw e; });
    const { salt, doors } = await index;
    const m = await crypto.subtle.importKey('raw', enc.encode(text), 'PBKDF2', false, ['deriveBits']);
    const b = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: from64(salt), iterations: 600000 }, m, 384));
    const door = doors[hex(b.subarray(0, 16))];
    return door ? unseal(b.subarray(16), from64(door)) : null;
  }
  // Tries each text, returns the id it opens or null
  async function find(texts) {
    for (const t of texts) {
      const id = await attempt(t).catch(() => null);
      if (id) return id;
    }
    return null;
  }
  window.KExtra = { isId, open, find };
})();
