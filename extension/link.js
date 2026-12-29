// The address that opens Konvert with a link. Konvert checks everything again on its side.
const isWebPage = (url) => /^https?:\/\//i.test(url || '');
// more: res (height) or format, from and to (seconds). An older Konvert leaves out what it does not know.
const konvertLink = (url, kind, more = {}) => `konvert://download?${new URLSearchParams({ url, kind, ...more }).toString().replaceAll('+', '%20')}`;
