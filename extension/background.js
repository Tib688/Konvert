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

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // A player's own address is often temporary (blob:…): the page is what Konvert can read
  const url = [info.linkUrl, info.pageUrl, tab?.url].find(isWebPage);
  if (url && tab?.id >= 0) chrome.tabs.update(tab.id, { url: konvertLink(url, info.menuItemId) });
});
