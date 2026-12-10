/*
 * highscores.js — shared arcade high-score component.
 *
 * Canonical copy lives in the arcade-highscores worker project:
 *   Scripts/arcade-highscores/public/highscores.js
 * When you change it, copy it into every game folder that uses it:
 *   Scripts/tetris  Scripts/2048  Scripts/bejewel
 *   Scripts/ark  Scripts/gala  Scripts/peg  Scripts/zum
 * (2048 and bejewel are PWAs — bump their service-worker cache versions
 *  after updating, see arcade-highscores/README.md.)
 *
 * Usage — include before the game script, then call on game over:
 *   <script src="highscores.js"></script>
 *   ...
 *   HighScores.check('tetris', score);
 *
 * API:
 *   HighScores.check(game, score)    Show the initials entry if the score
 *                                    qualifies for the top 10, then the
 *                                    top-10 board. Always safe to call.
 *   HighScores.showBoard(game, opts) Show the board directly.
 *                                    opts: { board, highlight, note, offline }
 *   HighScores.inputActive()         True while the initials entry is open
 *                                    (games may use this to ignore input).
 *   HighScores.version               Component version string.
 *
 * Optional config (set before calling check):
 *   window.HIGHSCORES_API = 'http://127.0.0.1:8787';  // override API base
 */
(function () {
  'use strict';

  var VERSION = '1.0.2';
  var API_DEFAULT = 'https://arcade-highscores.jeffehobbs.workers.dev';
  var TOP_N = 10;
  var CYCLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  var TITLES = {
    tetris: 'TETRIS',
    '2048': '2048',
    bejewel: 'BEJEWEL',
    ark: 'ARK',
    gala: 'GALA',
    peg: 'PEG',
    zum: 'ZUM',
  };

  // ----------------------------------------------------------- utilities
  function apiBase() {
    return window.HIGHSCORES_API || API_DEFAULT;
  }

  function titleFor(game) {
    return TITLES[game] || String(game).toUpperCase();
  }

  function fmt(n) {
    try {
      return Number(n).toLocaleString('en-US');
    } catch (e) {
      return String(n);
    }
  }

  function lsGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }
  function lsSet(key, val) {
    try {
      window.localStorage.setItem(key, val);
    } catch (e) {
      /* storage full/blocked — scores just won't cache */
    }
  }

  function loadBoard(game) {
    try {
      var b = JSON.parse(lsGet('hs.board.' + game));
      return Array.isArray(b) ? b : [];
    } catch (e) {
      return [];
    }
  }
  function saveBoard(game, board) {
    lsSet('hs.board.' + game, JSON.stringify(board));
  }

  function loadPending() {
    try {
      var p = JSON.parse(lsGet('hs.pending'));
      return p && typeof p === 'object' ? p : {};
    } catch (e) {
      return {};
    }
  }
  function savePending(p) {
    lsSet('hs.pending', JSON.stringify(p));
  }

  // -------------------------------------------------------------- styles
  var CSS = [
    '#hs-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;',
    'justify-content:center;background:rgba(4,6,14,0.88);padding:16px;box-sizing:border-box;',
    "font-family:var(--hs-font,'Courier New',Courier,monospace);color:#fff;",
    '-webkit-tap-highlight-color:transparent}',
    '#hs-overlay,#hs-overlay *{touch-action:manipulation}',
    '#hs-overlay.hs-hidden{display:none}',
    '.hs-card{background:#0c1022;border:3px solid var(--hs-accent,#ffd028);border-radius:12px;',
    'padding:clamp(20px,4vw,36px);max-width:440px;width:100%;text-align:center;box-sizing:border-box;',
    'box-shadow:0 0 0 6px rgba(0,0,0,0.35),0 12px 48px rgba(0,0,0,0.7);animation:hs-pop .18s ease-out}',
    '@keyframes hs-pop{from{transform:scale(.92);opacity:0}to{transform:scale(1);opacity:1}}',
    '.hs-kicker{color:var(--hs-accent,#ffd028);font-size:clamp(14px,3vw,20px);letter-spacing:2px;margin-bottom:8px}',
    '.hs-game{font-size:clamp(11px,2.4vw,14px);letter-spacing:3px;color:#9aa3c7;margin-bottom:14px}',
    '.hs-score{font-size:clamp(26px,6vw,40px);margin-bottom:14px}',
    '.hs-prompt{font-size:clamp(11px,2.6vw,14px);letter-spacing:2px;color:#cdd4f0;margin-bottom:16px}',
    '.hs-slots{display:flex;gap:12px;justify-content:center;margin-bottom:14px}',
    '.hs-slot{width:clamp(52px,14vw,68px);height:clamp(60px,16vw,78px);font-family:inherit;',
    'font-size:clamp(26px,7vw,36px);font-weight:700;color:var(--hs-accent,#ffd028);background:#060812;',
    'border:2px solid #3a4370;border-radius:8px;cursor:pointer;padding:0}',
    '.hs-slot.hs-active{border-color:var(--hs-accent,#ffd028)}',
    '.hs-hint{font-size:clamp(9px,2vw,11px);color:#7c86ad;letter-spacing:1px;line-height:1.8;margin-bottom:16px}',
    '.hs-btn{font-family:inherit;font-size:clamp(13px,3vw,16px);font-weight:700;letter-spacing:2px;',
    'color:#0c1022;background:var(--hs-accent,#ffd028);border:0;border-radius:8px;padding:12px 28px;cursor:pointer}',
    '.hs-btn[disabled]{opacity:.4;cursor:default}',
    '.hs-board{margin:0 0 14px}',
    '.hs-row{display:grid;grid-template-columns:2.2em 4.5em 1fr auto;gap:8px;align-items:baseline;',
    'padding:6px 10px;font-size:clamp(13px,3vw,16px);border-radius:6px}',
    '.hs-row:nth-child(odd){background:rgba(255,255,255,0.04)}',
    '.hs-row.hs-new{background:rgba(255,208,40,0.16);color:var(--hs-accent,#ffd028);font-weight:700}',
    '.hs-rank{text-align:right;color:#8891b8}',
    '.hs-row.hs-new .hs-rank{color:var(--hs-accent,#ffd028)}',
    '.hs-initials{letter-spacing:3px;text-align:left}',
    '.hs-points{text-align:right}',
    '.hs-mark{font-size:.8em;letter-spacing:1px}',
    '.hs-empty{color:#8891b8;padding:18px 0;font-size:clamp(12px,2.6vw,14px)}',
    '.hs-note{font-size:clamp(9px,2vw,11px);color:#7c86ad;letter-spacing:1px;min-height:1.2em;margin-bottom:12px}',
    '.hs-section.hs-hidden{display:none}',
  ].join('\n');

  function injectStyles() {
    if (document.getElementById('hs-style')) return;
    var style = document.createElement('style');
    style.id = 'hs-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------- overlay DOM
  var els = {};
  var built = false;
  var mode = null; // 'initials' | 'board' | null
  var curGame = null;
  var curScore = 0;
  var slots = ['A', 'A', 'A'];
  var slotIdx = 0;
  var initialsResolve = null;
  var activeFlow = null; // { game, score } of the flow in progress (dedupe)

  function ensure() {
    if (built) return;
    built = true;
    injectStyles();

    var overlay = document.createElement('div');
    overlay.id = 'hs-overlay';
    overlay.className = 'hs-hidden';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'High scores');

    overlay.innerHTML =
      '<div class="hs-card">' +
      '  <div id="hs-initials" class="hs-section">' +
      '    <div class="hs-kicker">NEW HIGH SCORE!</div>' +
      '    <div id="hs-game-i" class="hs-game"></div>' +
      '    <div id="hs-score" class="hs-score"></div>' +
      '    <div class="hs-prompt">ENTER YOUR INITIALS</div>' +
      '    <div class="hs-slots">' +
      '      <button type="button" class="hs-slot">A</button>' +
      '      <button type="button" class="hs-slot">A</button>' +
      '      <button type="button" class="hs-slot">A</button>' +
      '    </div>' +
      '    <div class="hs-hint">TYPE LETTERS &middot; &uarr;&darr; CHANGE &middot; &larr;&rarr; MOVE<br>ENTER SUBMIT &middot; ESC SKIP</div>' +
      '    <button type="button" id="hs-submit" class="hs-btn">SUBMIT</button>' +
      '  </div>' +
      '  <div id="hs-boardview" class="hs-section hs-hidden">' +
      '    <div class="hs-kicker">HIGH SCORES</div>' +
      '    <div id="hs-game-b" class="hs-game"></div>' +
      '    <div id="hs-rows" class="hs-board"></div>' +
      '    <div id="hs-note" class="hs-note"></div>' +
      '    <button type="button" id="hs-close" class="hs-btn">CLOSE</button>' +
      '  </div>' +
      '</div>';

    document.body.appendChild(overlay);

    els.overlay = overlay;
    els.sectionInitials = overlay.querySelector('#hs-initials');
    els.sectionBoard = overlay.querySelector('#hs-boardview');
    els.gameI = overlay.querySelector('#hs-game-i');
    els.gameB = overlay.querySelector('#hs-game-b');
    els.score = overlay.querySelector('#hs-score');
    els.slotButtons = Array.prototype.slice.call(overlay.querySelectorAll('.hs-slot'));
    els.submit = overlay.querySelector('#hs-submit');
    els.close = overlay.querySelector('#hs-close');
    els.rows = overlay.querySelector('#hs-rows');
    els.note = overlay.querySelector('#hs-note');

    els.slotButtons.forEach(function (btn, i) {
      btn.addEventListener('click', function () {
        if (mode !== 'initials') return;
        slotIdx = i;
        cycleSlot(i, 1);
      });
    });
    els.submit.addEventListener('click', function () {
      if (mode === 'initials') submitScore();
    });
    els.close.addEventListener('click', function () {
      if (mode === 'board') close();
    });
  }

  function open() {
    els.overlay.classList.remove('hs-hidden');
  }

  function close() {
    els.overlay.classList.add('hs-hidden');
    mode = null;
    activeFlow = null;
  }

  // ------------------------------------------------------------- initials
  function showInitials(game, score) {
    ensure();
    curGame = game;
    curScore = score;
    slots = ['A', 'A', 'A'];
    slotIdx = 0;
    mode = 'initials';

    els.gameI.textContent = titleFor(game);
    els.score.textContent = fmt(score);
    els.sectionInitials.classList.remove('hs-hidden');
    els.sectionBoard.classList.add('hs-hidden');
    renderSlots();
    open();

    return new Promise(function (resolve) {
      initialsResolve = resolve;
    });
  }

  function renderSlots() {
    var valid = true;
    els.slotButtons.forEach(function (btn, i) {
      btn.textContent = slots[i] || '?';
      btn.classList.toggle('hs-active', i === slotIdx);
      if (!slots[i]) valid = false;
    });
    els.submit.disabled = !valid;
  }

  function cycleSlot(i, dir) {
    var cur = slots[i] ? CYCLE.indexOf(slots[i]) : -1;
    var next = cur < 0 ? (dir > 0 ? 0 : CYCLE.length - 1) : (cur + dir + CYCLE.length) % CYCLE.length;
    slots[i] = CYCLE[next];
    renderSlots();
  }

  function submitScore() {
    var initials = slots.join('');
    if (!/^[A-Z0-9 ]{3}$/.test(initials)) return;

    var resolve = initialsResolve;
    initialsResolve = null;

    postScore(curGame, initials, curScore).then(function (res) {
      mode = null; // showBoard() will set it again
      if (resolve) {
        resolve(res.ok ? { status: 'ok', rank: res.rank } : { status: 'queued', rank: res.rank });
      }
    });
  }

  function skipInitials() {
    var resolve = initialsResolve;
    initialsResolve = null;
    mode = null;
    if (resolve) resolve({ status: 'skipped' });
  }

  // ---------------------------------------------------------------- board
  function showBoard(game, opts) {
    ensure();
    opts = opts || {};
    curGame = game;
    mode = 'board';

    var board = Array.isArray(opts.board) ? opts.board : loadBoard(game);
    var highlight = opts.highlight || 0;

    els.gameB.textContent = titleFor(game);
    els.sectionInitials.classList.add('hs-hidden');
    els.sectionBoard.classList.remove('hs-hidden');

    els.rows.innerHTML = '';
    if (!board.length) {
      var empty = document.createElement('div');
      empty.className = 'hs-empty';
      empty.textContent = opts.offline ? 'NO SCORES YET — COME BACK WHEN ONLINE' : 'NO SCORES YET — BE THE FIRST!';
      els.rows.appendChild(empty);
    } else {
      board.slice(0, TOP_N).forEach(function (row, i) {
        var rank = i + 1;
        var li = document.createElement('div');
        li.className = 'hs-row' + (rank === highlight ? ' hs-new' : '');

        var r = document.createElement('span');
        r.className = 'hs-rank';
        r.textContent = rank + '.';

        var ini = document.createElement('span');
        ini.className = 'hs-initials';
        ini.textContent = row.initials;

        var pts = document.createElement('span');
        pts.className = 'hs-points';
        pts.textContent = fmt(row.score);

        var mark = document.createElement('span');
        mark.className = 'hs-mark';
        mark.textContent = rank === highlight ? '\u25C4 NEW' : '';

        li.appendChild(r);
        li.appendChild(ini);
        li.appendChild(pts);
        li.appendChild(mark);
        els.rows.appendChild(li);
      });
    }

    els.note.textContent =
      opts.note || (opts.offline ? 'OFFLINE — SHOWING LAST KNOWN SCORES' : '');

    open();
  }

  // ------------------------------------------------------------- keyboard
  function onKeydown(e) {
    if (!mode) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    var k = e.key;

    if (mode === 'initials') {
      if (k === 'Enter') return submitScore();
      if (k === 'Escape') return skipInitials();
      if (k === 'Backspace') {
        slots[slotIdx] = '';
        renderSlots();
        return;
      }
      if (k === 'ArrowLeft') {
        slotIdx = (slotIdx + 2) % 3;
        renderSlots();
        return;
      }
      if (k === 'ArrowRight') {
        slotIdx = (slotIdx + 1) % 3;
        renderSlots();
        return;
      }
      if (k === 'ArrowUp') return cycleSlot(slotIdx, 1);
      if (k === 'ArrowDown') return cycleSlot(slotIdx, -1);
      if (/^[a-zA-Z0-9 ]$/.test(k)) {
        slots[slotIdx] = k.toUpperCase();
        if (slotIdx < 2) slotIdx += 1;
        renderSlots();
      }
      return;
    }

    // board mode
    if (k === 'Enter' || k === 'Escape' || k === ' ') close();
  }

  window.addEventListener('keydown', onKeydown, true); // capture: games never see these keys

  // -------------------------------------------------------------- network
  function fetchTop(game) {
    return fetch(apiBase() + '/top/' + encodeURIComponent(game) + '?limit=' + TOP_N)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        var board = Array.isArray(data.scores) ? data.scores : [];
        saveBoard(game, board);
        return { board: board, offline: false };
      })
      .catch(function () {
        return { board: loadBoard(game), offline: true };
      });
  }

  function postScore(game, initials, score) {
    return fetch(apiBase() + '/score', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: game, initials: initials, score: score }),
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        return { ok: true, rank: data.rank || 1 };
      })
      .catch(function () {
        // Offline or server error: queue the score and retry later.
        var pending = loadPending();
        if (!Array.isArray(pending[game])) pending[game] = [];
        pending[game].push({ initials: initials, score: score, ts: Date.now() });
        savePending(pending);
        return { ok: false, rank: estimateRank(game, score) };
      });
  }

  function estimateRank(game, score) {
    var board = loadBoard(game).map(function (r) {
      return { initials: r.initials, score: r.score };
    });
    board.push({ initials: '', score: score });
    board.sort(function (a, b) {
      return b.score - a.score;
    });
    for (var i = 0; i < board.length; i++) {
      if (board[i].score === score && board[i].initials === '') {
        return i < TOP_N ? i + 1 : 0;
      }
    }
    return 0;
  }

  function retryPending() {
    var pending = loadPending();
    Object.keys(pending).forEach(function (game) {
      var queue = pending[game];
      if (!Array.isArray(queue) || !queue.length) return;
      var item = queue[0];
      fetch(apiBase() + '/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game: game, initials: item.initials, score: item.score }),
      })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var p = loadPending();
          if (Array.isArray(p[game])) {
            p[game].shift();
            if (!p[game].length) delete p[game];
            savePending(p);
          }
        })
        .catch(function () {
          /* still offline — try again next time */
        });
    });
  }

  // ----------------------------------------------------------- public API
  function check(game, score) {
    ensure();
    if (mode === 'initials') return Promise.resolve(); // mid-entry — ignore

    game = String(game || '').toLowerCase();
    score = Math.floor(Number(score) || 0);
    if (!(score >= 0)) score = 0;

    // Dedupe: some engines re-deliver the same game-over event (and a burst
    // of check() calls can race the first fetch). Ignore repeats of the
    // flow already in progress; a genuinely different score still replaces
    // an open board.
    if (activeFlow && activeFlow.game === game && activeFlow.score === score) {
      return Promise.resolve();
    }
    if (mode === 'board') close();
    activeFlow = { game: game, score: score };

    return fetchTop(game).then(function (res) {
      retryPending(); // opportunistic flush of anything queued earlier

      var board = res.board;
      var qualifies = score > 0 && (board.length < TOP_N || score > board[board.length - 1].score);

      if (!qualifies) {
        showBoard(game, { board: board, offline: res.offline });
        return undefined;
      }

      return showInitials(game, score).then(function (submitted) {
        if (submitted.status === 'skipped') {
          showBoard(game, { board: board, offline: res.offline });
          return undefined;
        }
        if (submitted.status === 'queued') {
          showBoard(game, {
            board: board,
            highlight: submitted.rank,
            note: 'OFFLINE — SCORE SAVED, WILL SUBMIT WHEN ONLINE',
            offline: res.offline,
          });
          return undefined;
        }
        // Score recorded: re-fetch so the board includes the new entry.
        return fetchTop(game).then(function (fresh) {
          showBoard(game, { board: fresh.board, highlight: submitted.rank, offline: fresh.offline });
          return undefined;
        });
      });
    });
  }

  window.HighScores = {
    check: check,
    showBoard: function (game, opts) {
      ensure();
      showBoard(String(game || '').toLowerCase(), opts || {});
    },
    inputActive: function () {
      return mode === 'initials';
    },
    version: VERSION,
  };

  // Flush queued scores from a previous session, best-effort.
  retryPending();
})();