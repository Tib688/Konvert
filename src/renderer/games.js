// Mini-jeux dans les discussions. Chacun n'écrit que ses propres coups : la partie se rejoue à partir des deux listes.
// L'adversaire commence, le tour se déduit du nombre de coups, et un coup impossible est ignoré.
(() => {
  const NAMES = { ttt: 'Morpion', c4: 'Puissance 4', rps: 'Pierre-feuille-ciseaux' };
  const HANDS = ['✊', '✋', '✌️'];
  const HAND_NAMES = ['Pierre', 'Feuille', 'Ciseaux'];
  const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; if (tag === 'button') e.type = 'button'; return e; };

  function four(b) {
    for (let c = 0; c < 7; c++) for (let r = 0; r < 6; r++) {
      const p = b[c * 6 + r];
      if (!p) continue;
      for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
        const line = [0, 1, 2, 3].map((i) => [c + dc * i, r + dr * i]);
        if (line.every(([x, y]) => x >= 0 && x < 7 && y >= 0 && y < 6 && b[x * 6 + y] === p)) return line.map(([x, y]) => x * 6 + y);
      }
    }
    return null;
  }
  // a : coups de celui qui a lancé la partie ; b : ceux de l'adversaire. Rend l'état du jeu.
  function replay(g, a, b) {
    if (g === 'rps') {
      const rounds = [];
      const score = { a: 0, b: 0 };
      for (let i = 0; i < Math.min(a.length, b.length) && score.a < 2 && score.b < 2; i++) {
        const d = (+a[i] - +b[i] + 3) % 3;
        const won = a[i] > 2 || b[i] > 2 || !d ? '' : d === 1 ? 'a' : 'b';
        if (won) score[won] += 1;
        rounds.push([+a[i] % 3, +b[i] % 3, won]);
      }
      const win = score.a > 1 ? 'a' : score.b > 1 ? 'b' : '';
      return { rounds, score, win, over: !!win, waits: { a: a.length > rounds.length, b: b.length > rounds.length } };
    }
    const size = g === 'ttt' ? 9 : 42;
    const board = Array(size).fill('');
    let turn = 'b';
    let line = null;
    let last = -1;
    const at = { a: 0, b: 0 };
    for (let n = 0; n < size && !line; n++) {
      const m = (turn === 'a' ? a : b)[at[turn]];
      if (m === undefined) break;
      let to = +m;
      if (g === 'c4') { const h = [0, 1, 2, 3, 4, 5].find((r) => !board[to * 6 + r]); to = to > 6 || h === undefined ? -1 : to * 6 + h; }
      if (to < 0 || to >= size || board[to]) break;
      board[to] = turn;
      last = to;
      at[turn] += 1;
      line = g === 'ttt' ? LINES.find((l) => l.every((i) => board[i] === turn)) || null : four(board);
      if (!line) turn = turn === 'a' ? 'b' : 'a';
    }
    return { board, line, last, turn, win: line ? turn : '', over: !!line || !board.includes('') };
  }

  // c : { t, me, marks, nameOf(uid), face(id), vote(m, valeur), again(jeu, adversaire) }
  function draw(m, c) {
    const { g, v } = m.more.game;
    const { t } = c;
    const who = { a: m.from, b: v };
    const moves = (uid) => { const x = c.marks?.[uid]?.[m.id] || ''; return /^g\d*$/.test(x) ? x.slice(1) : ''; };
    const s = replay(g, moves(who.a), moves(who.b));
    const mine = c.me === who.a ? 'a' : c.me === who.b ? 'b' : '';
    const play = (n) => c.vote(m, `g${moves(c.me)}${n}`);
    const box = el('div', `gm gm-${g}`);
    const head = el('div', 'gm-head');
    const title = el('b');
    title.textContent = t(NAMES[g]);
    const versus = el('span');
    versus.setAttribute('translate', 'no');
    versus.append(...['b', 'a'].flatMap((x, i) => { const n = el('i', `gm-p gm-${x}${!s.over && g !== 'rps' && s.turn === x ? ' on' : ''}`); n.textContent = c.nameOf(who[x]) + (g === 'rps' ? ` ${s.score[x]}` : ''); return i ? [' ', n] : [n]; }));
    head.append(title, versus);
    box.append(head);
    const can = !m.sending && !s.over && mine && (g === 'rps' ? !s.waits[mine] : s.turn === mine);
    if (g === 'rps') {
      const list = el('div', 'gm-rounds');
      list.setAttribute('translate', 'no');
      list.append(...s.rounds.slice(-5).map(([a, b, w]) => { const r = el('span'); r.innerHTML = `<i class="${w === 'b' ? 'won' : ''}">${HANDS[b]}</i><i class="${w === 'a' ? 'won' : ''}">${HANDS[a]}</i>`; return r; }));
      if (s.rounds.length) box.append(list);
      if (!s.over && mine) {
        const row = el('div', 'gm-hands');
        row.append(...HANDS.map((h, i) => { const b = el('button'); b.textContent = h; b.setAttribute('aria-label', t(HAND_NAMES[i])); b.disabled = !can; b.setAttribute('aria-pressed', !can && moves(c.me).at(-1) === String(i)); b.addEventListener('click', (e) => { e.stopPropagation(); play(i); }); return b; }));
        box.append(row);
      }
    } else {
      const grid = el('div', 'gm-board');
      const cell = (i, tag) => { const x = el(tag, `gm-c${s.board[i] ? ` gm-${s.board[i]}` : ''}${s.line?.includes(i) ? ' win' : ''}${s.last === i ? ' last' : ''}`); return x; };
      if (g === 'ttt') s.board.forEach((p, i) => { const b = cell(i, 'button'); b.disabled = !can || !!p; b.setAttribute('aria-label', `${i + 1}${p ? ` ${c.nameOf(who[p])}` : ''}`); b.addEventListener('click', (e) => { e.stopPropagation(); play(i); }); grid.append(b); });
      else for (let k = 0; k < 7; k++) {
        const col = el('button', 'gm-col');
        col.setAttribute('aria-label', `${t('Colonne')} ${k + 1}`);
        col.disabled = !can || !!s.board[k * 6 + 5];
        for (let r = 5; r >= 0; r--) col.append(cell(k * 6 + r, 'span'));
        col.addEventListener('click', (e) => { e.stopPropagation(); play(k); });
        grid.append(col);
      }
      box.append(grid);
    }
    const foot = el('div', 'gm-foot');
    const say = el('span');
    if (s.over) {
      const img = el('img');
      img.alt = '';
      img.src = c.face(!s.win ? 'cool' : !mine || s.win === mine ? 'party' : 'sad');
      foot.append(img);
      say.textContent = !s.win ? t('Égalité') : s.win === mine ? t('Tu as gagné') : t(`${c.nameOf(who[s.win])} a gagné`);
    } else say.textContent = can ? t(g === 'rps' ? 'Choisis en secret' : 'À toi de jouer') : t(`Au tour de ${c.nameOf(g === 'rps' ? who[mine ? (mine === 'a' ? 'b' : 'a') : s.waits.a ? 'b' : 'a'] : who[s.turn])}`);
    foot.append(say);
    if (s.over && mine) {
      const b = el('button', 'btn sm ghost');
      b.textContent = t('Revanche');
      b.addEventListener('click', (e) => { e.stopPropagation(); b.disabled = true; c.again(g, who[mine === 'a' ? 'b' : 'a']); });
      foot.append(b);
    }
    box.append(foot);
    return box;
  }
  window.KGames = { NAMES, replay, draw };
})();
