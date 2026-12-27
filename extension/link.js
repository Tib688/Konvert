// The address that opens Konvert with a link. Konvert checks it again on its side.
const isWebPage = (url) => /^https?:\/\//i.test(url || '');
const konvertLink = (url, kind) => `konvert://download?url=${encodeURIComponent(url)}&kind=${kind}`;
