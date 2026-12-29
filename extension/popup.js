document.documentElement.lang = chrome.i18n.getUILanguage();
document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = chrome.i18n.getMessage(e.dataset.t); });

chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
  if (!isWebPage(tab?.url)) {
    document.getElementById('nothing').hidden = false;
    return;
  }
  const panel = await kvPanel({ url: tab.url, title: tab.title }, { flat: true, send: (link) => chrome.tabs.update(tab.id, { url: link }) });
  document.body.append(panel.host);
  panel.focus();
});
