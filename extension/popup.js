const $ = (id) => document.getElementById(id);
document.documentElement.lang = chrome.i18n.getUILanguage();
document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = chrome.i18n.getMessage(e.dataset.t); });

chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (!isWebPage(tab?.url)) {
    $('nothing').hidden = false;
    return;
  }
  $('ready').hidden = false;
  $('page').textContent = tab.title || tab.url;
  document.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
    chrome.tabs.update(tab.id, { url: konvertLink(tab.url, b.dataset.kind) });
    $('ready').hidden = true;
    $('sent').hidden = false;
  }));
  document.querySelector('.primary').focus({ focusVisible: false });
});
