// Bridge between the interface and the Rust engine (Tauri).
// Exposes the same `window.konvert` API the interface has always used.
(() => {
  const T = window.__TAURI__;
  if (!T || window.konvert) return;
  const invoke = T.core.invoke;
  const listen = T.event.listen;
  const call = (name, ...args) => invoke('call', { name, args });
  const on = (event) => (fn) => listen(event, (e) => fn(e.payload));
  const ua = navigator.userAgent;
  const platform = /Android/.test(ua) ? 'android' : /Mac/.test(ua) ? 'darwin' : /Windows/.test(ua) ? 'win32' : 'linux';

  // Each interface action maps to an engine action of the same name
  const api = { platform };
  const actions = {
    appVersion: 'app:version', appUpdate: 'app:update', accountStatus: 'account:status', accountRefresh: 'account:refresh',
    accountSignUp: 'account:signUp', accountSignIn: 'account:signIn', accountSignOut: 'account:signOut',
    accountReset: 'account:reset', accountPseudo: 'account:pseudo', accountGoogle: 'account:google',
    accountDiscord: 'account:discord', accountCancel: 'account:cancel', accountComplete: 'account:complete',
    fetchPhoto: 'profile:fetchPhoto', getSettings: 'settings:get', setSettings: 'settings:set', appIcon: 'app:icon',
    chooseFolder: 'dialog:folder', chooseFiles: 'dialog:files', readClipboard: 'clipboard:read',
    showItem: 'shell:showItem', openPath: 'shell:openPath', openOutput: 'shell:openOutput',
    download: 'download:start', convert: 'convert:start', cancel: 'job:cancel', pause: 'job:pause',
    resume: 'job:resume', playlist: 'playlist:list', libraryFav: 'library:fav', libraryFolder: 'library:folder', chooseSubs: 'dialog:subs', statBump: 'stats:bump',
    konvertoSave: 'konverto:save', konvertoPublish: 'konverto:publish', konvertoFace: 'konverto:face',
    announceGet: 'announce:get', announceSet: 'announce:set', report: 'report:send', reports: 'reports:list',
    reportDelete: 'reports:delete', openFilesReady: 'open-files:ready', linkReady: 'link:ready', compact: 'window:compact', minimize: 'window:minimize', maximize: 'window:maximize', maximized: 'window:maximized', closeWindow: 'window:close',
    recordOptions: 'record:options', recordStart: 'record:start', recordOpen: 'record:open', recordStop: 'record:stop',
    stats: 'stats:get', showWindow: 'window:show', ytdlpStatus: 'ytdlp:status', ytdlpUpdate: 'ytdlp:update',
    allowMedia: 'media:allow', thumb: 'media:thumb', mediaUrl: 'media:url', mediaStrip: 'media:strip', mediaFrame: 'media:frame',
    rename: 'file:rename', startDrag: 'file:drag', libraryList: 'library:list', libraryAdd: 'library:add',
    libraryRemove: 'library:remove', already: 'library:already', profileGet: 'profile:get', profileSave: 'profile:save',
    pickPhoto: 'profile:pickPhoto', adminAccess: 'admin:access', adminActivate: 'admin:activate',
    adminStats: 'admin:stats', adminList: 'admin:list', adminGrant: 'admin:grant', adminForget: 'admin:forget',
    copyText: 'clipboard:write', cleanupResult: 'cleanup:result', formatSave: 'format:save',
    backupStatus: 'backup:status', backupNow: 'backup:now', backupRestore: 'backup:restore',
    backupExport: 'backup:export', backupImport: 'backup:import', backupMediaDir: 'backup:mediaDir',
    backupMedia: 'backup:media', openLink: 'link:open',
    friendsState: 'friends:state', friendsAdd: 'friends:add', friendsAccept: 'friends:accept',
    friendsDecline: 'friends:decline', friendsCancel: 'friends:cancel', friendsRemove: 'friends:remove',
    friendsProfile: 'friends:profile', friendsPeople: 'friends:people', friendsMeet: 'friends:meet',
    friendsBlock: 'friends:block', friendsUnblock: 'friends:unblock',
    chatList: 'chat:list', chatSend: 'chat:send', chatDelete: 'chat:delete', chatFile: 'chat:file', chatGet: 'chat:get', chatReact: 'chat:react', chatAlive: 'chat:alive', chatWatch: 'chat:watch', chatPeek: 'chat:peek', chatSwap: 'chat:swap', chatEdit: 'chat:edit', watchFind: 'watch:find',
    groupCreate: 'group:create', groupAdd: 'group:add', groupRemove: 'group:remove', groupRename: 'group:rename', groupPhoto: 'group:photo', groupLook: 'group:look', groupCalled: 'group:called', groupAlbum: 'group:album', groupParty: 'group:party',
    discordNews: 'discord:news', discordLink: 'discord:link', notify: 'app:notify',
    phoneCode: 'phone:code', phoneOff: 'phone:off', remoteList: 'remote:list', remoteGet: 'remote:get', remoteSet: 'remote:set',
    saveGet: 'save:get', savePut: 'save:put', statsAdd: 'stats:add',
    sendPick: 'send:pick', sendInfo: 'send:info', sendCreate: 'send:create', sendGet: 'send:get',
    sendAnswer: 'send:answer', sendDelete: 'send:delete', recvBegin: 'recv:begin', recvEnd: 'recv:end',
  };
  for (const [fn, name] of Object.entries(actions)) api[fn] = (...args) => call(name, ...args);

  api.onOpenFiles = on('open-files');
  api.onStats = on('stats');
  api.onTrayDownload = on('tray:download');
  api.onTrayRecord = on('tray:record');
  api.onBackup = on('backup');
  api.onJob = on('job');
  api.onSetup = on('setup');
  api.onUpdate = on('update');
  // Files dropped on the window: the system gives their paths directly
  api.pathForFile = () => '';
  api.onDragDrop = (h) => {
    listen('tauri://drag-enter', () => h.enter && h.enter());
    listen('tauri://drag-leave', () => h.leave && h.leave());
    listen('tauri://drag-drop', (e) => h.drop && h.drop(e.payload.paths || []));
  };
  window.konvert = api;
})();
