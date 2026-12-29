// Right-click menu: on a page, a link, a video or a sound
importScripts('link.js');

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const kind of ['video', 'audio']) {
      chrome.contextMenus.create({
        id: kind,
        title: chrome.i18n.getMessage(kind === 'video' ? 'menuVideo' : 'menuAudio'),
        contexts: ['page', 'link', 'video', 'audio'],
        documentUrlPatterns: ['http://*/*', 'https://*/*'],
      });
    }
  });
});

// Tabs that were already open when Konvert was installed or updated: the button comes without reloading them
chrome.runtime.onInstalled.addListener(async () => {
  const [{ matches, exclude_matches: not, js }] = chrome.runtime.getManifest().content_scripts;
  const out = new Set((await chrome.tabs.query({ url: not })).map((t) => t.id));
  for (const t of await chrome.tabs.query({ url: matches })) {
    if (out.has(t.id) || t.discarded) continue;
    try {
      const target = { tabId: t.id };
      const [there] = await chrome.scripting.executeScript({ target, func: () => typeof kvPanel === 'function' });
      if (!there.result) await chrome.scripting.executeScript({ target, files: js });
    } catch { /* a tab that is closing, or an error page */ }
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // A player's own address is often temporary (blob:…): the page is what Konvert can read
  const url = [info.linkUrl, info.pageUrl].find(isWebPage);
  if (url && tab?.id >= 0) chrome.tabs.update(tab.id, { url: konvertLink(url, info.menuItemId) });
});
