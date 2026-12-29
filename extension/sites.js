// Where Konvert's button goes on each site. Every entry finds the site's own Share button and copies its look,
// so ours follows the site's theme and size. Nothing here depends on the language of the page.
// spots(): [{ like, after | before, text, info }] — like: the element to copy, info(): what to send,
// read at the click. side: the panel opens beside a column. solid: the site's icons are full, not lines. menu, near(): a line in the site's own menu, and what the panel opens next to.
const all = (q, r = document) => [...r.querySelectorAll(q)];
const words = (e) => (e?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 200);
// How much of an element is on screen, in pixels
const inView = (e) => { const r = e.getBoundingClientRect(); return Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)); };
const mostInView = (list) => list.map((e) => [inView(e), e]).sort((a, b) => b[0] - a[0]).find(([n]) => n > 0)?.[1];
// The player on screen: the next videos are often loaded in advance, outside the window
const player = (r = document) => mostInView(all('video', r).filter((v) => v.offsetWidth > 100));
const path = () => location.pathname;

const youtube = {
  tile: null, // the video whose "…" menu was opened last
  watch() {
    const id = new URLSearchParams(location.search).get('v');
    return id && { url: `https://www.youtube.com/watch?v=${id}`, title: words(document.querySelector('ytd-watch-metadata h1')), video: document.querySelector('#movie_player video'), busy: () => Boolean(document.querySelector('#movie_player.ad-showing')) };
  },
  press(e) {
    const b = e.target.closest?.('button');
    if (!b || b.closest('ytd-popup-container')) return;
    const t = b.closest('yt-lockup-view-model, ytm-shorts-lockup-view-model, ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer');
    const a = t && all('a[href*="/watch?v="], a[href^="/shorts/"]', t).find((x) => !x.closest('ytd-popup-container'));
    const u = a && new URL(a.href);
    const id = u && (u.searchParams.get('v') || u.pathname.split('/')[2]);
    const url = id && (u.pathname === '/watch' ? `https://www.youtube.com/watch?v=${id}` : `https://www.youtube.com/shorts/${id}`);
    this.tile = url ? { near: b, info: { url, title: words(t.querySelector('h3, #video-title')) } } : b.closest('ytd-watch-metadata') && this.watch() ? { near: b, info: this.watch() } : null;
  },
  spots() {
    const out = [];
    if (path() === '/watch') for (const box of all('ytd-watch-metadata')) {
      const free = (e) => e.dataset.konvert === undefined && e.localName !== 'segmented-like-dislike-button-view-model' && e.offsetWidth && e.querySelector('svg');
      const row = box.querySelector('#top-level-buttons-computed');
      const like = row && [...row.children].filter(free).pop();
      if (like) { out.push({ like, after: like, info: () => this.watch(), gap: '8px', name: true }); break; }
      if (row?.querySelector('[data-konvert]')?.offsetWidth) break;
      // A narrow window or another layout: Share is folded away. Next to what is left of the buttons.
      const other = [...all('#flexible-item-buttons > *', box), ...all('#actions yt-button-view-model, #actions button-view-model, #actions yt-button-shape', box)].find((e) => free(e) && !e.closest('[data-konvert], segmented-like-dislike-button-view-model'));
      if (other) { out.push({ like: other, before: other, info: () => this.watch(), gap: '8px', name: true }); break; }
    }
    // Shorts: the column on the right, just before Remix or the sound
    for (const col of path().startsWith('/shorts/') ? all('reel-action-bar-view-model') : []) {
      const like = [...col.children].filter((c) => c.localName === 'button-view-model' && !c.dataset.konvert && !c.querySelector('[disabled]')).pop();
      if (like) out.push({ like, after: like, text: 'Konvert', side: true, info: () => ({ url: `https://www.youtube.com${path().split('/').slice(0, 3).join('/')}`, title: words(document.querySelector('ytd-reel-video-renderer[is-active] h2')), video: player() }) });
    }
    // The "…" menu of a video, in the lists
    for (const list of all('ytd-popup-container yt-list-view-model')) {
      const like = [...list.children].filter((c) => c.localName === 'yt-list-item-view-model').pop();
      if (like && this.tile) out.push({ like, before: list.firstElementChild, text: kvText('button'), menu: true, near: () => this.tile.near, info: () => this.tile?.info });
    }
    return out;
  },
};

const tiktok = {
  // In the wide layout the buttons are outside the video's block: then it is the one on screen
  itemOf: (e) => e.closest('article, [data-e2e=recommend-list-item-container]') || mostInView(all('article, [data-e2e=recommend-list-item-container]')) || document,
  about(e) {
    const item = this.itemOf(e);
    const here = path().match(/^\/(@[^/]+)\/video\/(\d+)/);
    const id = item.querySelector('[id^=xgwrapper]')?.id.split('-').pop().match(/^\d{8,}$/)?.[0] || item.querySelector('[data-more-menu-item-id]')?.dataset.moreMenuItemId || here?.[2];
    // The author's name does not matter to TikTok, the number does
    const who = item.querySelector('a[data-e2e=video-author-avatar], a[href^="/@"]')?.getAttribute('href')?.match(/^\/(@[^/?]+)/)?.[1] || (here?.[2] === id && here?.[1]) || '@_';
    return id && { url: `https://www.tiktok.com/${who}/video/${id}`, title: words(item.querySelector('[data-e2e=video-desc], [data-e2e=browse-video-desc]')), video: player(item) };
  },
  press(e) {
    const b = e.target.closest?.('[data-e2e=more-menu-icon]');
    if (b) this.more = b;
  },
  spots() {
    const out = all('[data-e2e=share-icon]').map((s) => {
      const like = s.parentElement.childElementCount === 1 ? s.parentElement : s;
      return { like, after: like, text: 'Konvert', side: true, solid: true, info: () => this.about(s) };
    });
    for (const m of all('[data-e2e=more-menu-popover]')) {
      const like = m.querySelector('[data-e2e=more-menu-popover_mini-player], [data-e2e=more-menu-popover_not-interested], [data-e2e=more-menu-popover_report]');
      const near = document.querySelector('[data-e2e=more-menu-icon][aria-expanded=true]') || this.more;
      if (like && near) out.push({ like, before: like.parentElement.firstElementChild, text: kvText('button'), menu: true, side: true, near: () => this.itemOf(near).querySelector('[data-konvert] button') || near, info: () => this.about(near) });
    }
    return out;
  },
};

// Whose post it is, when the page gives no other title
const by = (box) => { const name = all('a[href^="/"]', box).map((a) => a.getAttribute('href').match(/^\/([\w.]+)\/$/)?.[1]).find((n) => n && !['explore', 'reels', 'direct', 'accounts'].includes(n)); return name ? `@${name}` : ''; };

const instagram = {
  spots() {
    // The Share icon, recognised by its drawing
    return all('svg line[x1="7.488"], svg polygon[points^="20 21 12 13.44"]').map((n) => n.closest('svg')).map((svg) => {
      const share = svg.querySelector('line');
      const button = svg.closest('[role=button], button');
      const box = button?.closest('article') || button?.closest('[role=dialog]') || document.querySelector('main') || document;
      if (!button || !box.querySelector('video') || (!share && box.querySelector('svg line[x1="7.488"]'))) return null; // Save only when Share is missing
      let like = button;
      while (like.parentElement?.childElementCount === 1) like = like.parentElement;
      return { like, after: like, info: () => {
        const link = all('a[href*="/p/"], a[href*="/reel/"]', box).map((a) => new URL(a.href).pathname).find((p) => /\/(p|reel)\/[\w-]+\/?$/.test(p));
        const [, kind, id] = (path().match(/\/(p|reels?)\/([\w-]{5,})/) || link?.match(/\/(p|reel)\/([\w-]+)/) || []);
        return id && { url: `https://www.instagram.com/${kind === 'p' ? 'p' : 'reel'}/${id}/`, title: words(box.querySelector('h1')) || document.title.replace(/^.*?Instagram\W*/, '').trim() || by(box), video: player(box) };
      } };
    }).filter(Boolean);
  },
};

const twitter = {
  spots() {
    return all('article').map((post) => {
      if (!post.querySelector('video, [data-testid=videoPlayer], [data-testid=videoComponent]')) return null;
      // Two versions of the site live side by side
      const share = post.querySelector('[data-engagement-action=share]') || all('[role=group]', post).filter((g) => g.querySelector('[data-testid=reply]')).map((g) => all('button', g).pop())[0];
      if (!share) return null;
      let like = share;
      while (like.parentElement?.childElementCount === 1) like = like.parentElement;
      return { like, after: like, info: () => {
        const link = [...all('a[href*="/status/"]', post).filter((a) => a.querySelector('time')), ...all('a[href*="/status/"]', post)].map((a) => new URL(a.href).pathname.match(/^\/[^/]+\/status\/\d+/)?.[0]).find(Boolean) || path().match(/^\/[^/]+\/status\/\d+/)?.[0];
        return link && { url: `https://x.com${link}`, title: words(post.querySelector('[data-testid=tweetText]')), video: player(post) };
      } };
    }).filter(Boolean);
  },
};

// Elsewhere: a small button on the video itself, when the pointer is over it. page(video): its address, or nothing.
const onVideo = {
  // YouTube changed its page and none of our buttons is in sight: on the video, so that there is always one
  'youtube.com': () => !all('[data-konvert]').some((e) => e.offsetWidth) && (youtube.watch()?.url || (path().startsWith('/shorts/') && location.origin + path().split('/').slice(0, 3).join('/'))),
  'reddit.com': (v) => { const p = v.getRootNode().host?.closest?.('shreddit-post')?.getAttribute('permalink') || path(); return /\/comments\//.test(p) && `https://www.reddit.com${p}`; },
  'twitch.tv': () => /^\/(videos\/\d+|[^/]+\/clip\/)/.test(path()) || location.hostname.startsWith('clips.') ? location.origin + path() : null,
  'vimeo.com': () => /\/\d{5,}/.test(path()) && location.origin + path(),
  'dailymotion.com': () => path().startsWith('/video/') && location.origin + path(),
  'facebook.com': (v) => {
    const p = v.closest('[role=article]');
    const link = p && all('a[href*="/reel/"], a[href*="/videos/"], a[href*="/watch/?v="]', p)[0]?.href;
    return link || (/^\/(reel|watch|[^/]+\/videos)\b/.test(path()) && location.href);
  },
  'pinterest.com': () => /^\/pin\//.test(path()) && location.origin + path(),
};

const isOn = (d) => location.hostname === d || location.hostname.endsWith(`.${d}`);
const site = isOn('youtube.com') ? youtube : isOn('tiktok.com') ? tiktok : isOn('instagram.com') ? instagram : isOn('x.com') || isOn('twitter.com') ? twitter : null;
const pageOf = Object.entries(onVideo).find(([d]) => isOn(d))?.[1] || (/(^|\.)pinterest\./.test(location.hostname) ? onVideo['pinterest.com'] : null);
