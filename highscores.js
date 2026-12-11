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
 *   HighScores.attract(game, opts)   Start the attract-mode sequence: one full
 *                                    screen at a time, looping until stopped —
 *                                    TITLE → HIGH SCORES (skipped when the
 *                                    table is empty) → HOW TO PLAY (skipped
 *                                    when no rules are given) → DEMO (the
 *                                    game's own self-playing demo).
 *                                    opts: { rules, tagline, prompt, ownTitle,
 *                                    onScreen, durations, firstDelay, host,
 *                                    noTitle, noRules }
 *                                      ownTitle  the game draws its own title
 *                                                screen; for it the component
 *                                                only fires onScreen('title').
 *                                      onScreen  fn(name) fired as each screen
 *                                                activates — 'title' | 'scores'
 *                                                | 'rules' | 'demo'. React by
 *                                                showing/hiding your title
 *                                                overlay and demo AI.
 *                                      durations per-screen ms overrides.
 *                                      host      CSS selector or element that
 *                                                becomes the attract screens'
 *                                                box: screens draw absolutely
 *                                                inside it (the game's screen
 *                                                area) instead of covering the
 *                                                viewport.
 *                                      noTitle / noRules
 *                                              omit those screens from the
 *                                              loop (2048 runs scores → demo
 *                                              only).
 *   HighScores.attractStop()         Stop the attract sequence (silent).
 *   HighScores.onFirstInput(cb)      One-shot capture listener for the first
 *                                    keydown/pointerdown/touchstart (the event
 *                                    passes through to the game). Returns off().
 *   HighScores.version               Component version string.
 *
 * Optional config (set before calling check):
 *   window.HIGHSCORES_API = 'http://127.0.0.1:8787';  // override API base
 *
 * Font: all hs UI renders in var(--hs-font, 'Press Start 2P', monospace).
 * Games that don't load Press Start 2P set --hs-font in their CSS to keep
 * their own font (tetris and 2048 do — they stay on their system stacks).
 */
(function () {
  'use strict';

  var VERSION = '1.3.0';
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
    "font-family:var(--hs-font,'Press Start 2P',monospace);color:#fff;",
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
    '.hs-hint{font-size:clamp(8px,1.7vw,10px);color:#7c86ad;letter-spacing:.5px;line-height:1.8;margin-bottom:16px}',
    '.hs-btn{font-family:inherit;font-size:clamp(13px,3vw,16px);font-weight:700;letter-spacing:2px;',
    'color:#0c1022;background:var(--hs-accent,#ffd028);border:0;border-radius:8px;padding:12px 28px;cursor:pointer}',
    '.hs-btn[disabled]{opacity:.4;cursor:default}',
    '.hs-board{margin:0 0 14px}',
    '.hs-row{display:grid;grid-template-columns:3em 4.5em 1fr auto;gap:8px;align-items:baseline;',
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
    '#hs-attract-root{position:fixed;inset:0;z-index:2147482000;pointer-events:none;',
    "font-family:var(--hs-font,'Press Start 2P',monospace)}",
    '#hs-attract-root.hs-hidden{display:none}',
    '#hs-attract-root.hs-hosted{position:absolute;overflow:hidden}',
    '#hs-attract-screen{position:absolute;inset:0;display:flex;flex-direction:column;',
    'align-items:center;justify-content:center;gap:clamp(10px,2.4vh,20px);padding:24px;',
    'box-sizing:border-box;text-align:center;color:#fff;',
    'background:radial-gradient(ellipse at 50% 40%,#0c1230 0%,#04060e 78%);',
    'opacity:0;transition:opacity .35s ease}',
    '#hs-attract-screen.hs-show{opacity:1}',
    '.hs-attract-screen-title{color:var(--hs-accent,#ffd028);',
    'font-size:clamp(13px,3vw,18px);letter-spacing:3px;margin-bottom:clamp(2px,1vh,10px)}',
    '.hs-attract-rows{width:min(92vw,430px)}',
    '.hs-attract-rows .hs-row{font-size:clamp(9px,2vw,12px);padding:5px 6px}',
    '.hs-attract-rules{font-size:clamp(9px,2.1vw,12px);line-height:2.1;color:#cdd4f0;',
    'letter-spacing:1px;max-width:min(92vw,540px)}',
    '.hs-attract-name{font-size:clamp(24px,7vw,44px);letter-spacing:6px;',
    'text-shadow:0 0 24px rgba(255,208,40,0.35)}',
    '.hs-attract-tagline{font-size:clamp(9px,2.2vw,13px);letter-spacing:2px;color:#9aa3c7}',
    '.hs-attract-prompt{font-size:clamp(10px,2.4vw,14px);letter-spacing:3px;',
    'margin-top:clamp(6px,2vh,18px);color:var(--hs-accent,#ffd028);',
    'animation:hs-blink 1.1s steps(2,start) infinite}',
    '@keyframes hs-blink{0%,100%{opacity:1}50%{opacity:.15}}',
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

  // ------------------------------------------------------------- attract
  var attractState = null;
  var ATTRACT_DUR = { title: 4000, scores: 5000, rules: 4500, demo: 10000 };

  function attract(game, opts) {
    ensure();
    attractStop();

    game = String(game || '').toLowerCase();
    opts = opts || {};

    var root = document.createElement('div');
    root.id = 'hs-attract-root';
    root.className = 'hs-hidden';
    root.setAttribute('aria-hidden', 'true');

    // Hosted mode: draw the attract screens inside the game's own screen area
    // (opts.host) instead of taking over the whole viewport.
    var hostEl = null;
    if (opts.host) {
      hostEl = typeof opts.host === 'string' ? document.querySelector(opts.host) : opts.host;
    }
    if (hostEl) {
      if (getComputedStyle(hostEl).position === 'static') hostEl.style.position = 'relative';
      root.classList.add('hs-hosted');
      hostEl.appendChild(root);
    } else {
      document.body.appendChild(root);
    }

    var st = {
      game: game,
      opts: opts,
      root: root,
      screen: null,
      current: null,
      seq: [],
      idx: 0,
      timer: null,
      stopped: false,
      durations: {},
    };
    Object.keys(ATTRACT_DUR).forEach(function (k) {
      st.durations[k] =
        opts.durations && opts.durations[k] != null ? opts.durations[k] : ATTRACT_DUR[k];
    });
    attractState = st;

    // Sequence: title first, then the scores table (only when it actually has
    // scores), then rules, then the game's self-playing demo. Loop.
    fetchTop(game).then(function (res) {
      if (attractState !== st || st.stopped) return;
      st.seq = [];
      if (!opts.noTitle) st.seq.push('title');
      if (res.board && res.board.length) st.seq.push('scores');
      if (opts.rules && opts.rules.length && !opts.noRules) st.seq.push('rules');
      st.seq.push('demo');
      st.timer = setTimeout(tick, opts.firstDelay != null ? opts.firstDelay : 600);
    });
  }

  function tick() {
    var st = attractState;
    if (!st || st.stopped) return;

    if (mode !== null) {
      // A modal (initials/board) is open — wait it out.
      st.timer = setTimeout(tick, 500);
      return;
    }
    if (!st.seq.length) {
      st.timer = setTimeout(tick, 1000);
      return;
    }

    activate(st, st.seq[st.idx % st.seq.length]);
  }

  function activate(st, name) {
    var prev = st.screen;
    if (prev) prev.classList.remove('hs-show');

    function swap() {
      if (attractState !== st || st.stopped) return;
      if (prev && prev.parentNode) prev.parentNode.removeChild(prev);
      st.screen = null;
      st.current = name;

      // Tell the game which screen is live so it can react: show/hide its own
      // title overlay and start/stop its demo AI.
      if (typeof st.opts.onScreen === 'function') {
        try {
          st.opts.onScreen(name);
        } catch (err) {
          /* a game callback must never break attract mode */
        }
      }

      if (name === 'demo' || (name === 'title' && st.opts.ownTitle)) {
        // The game draws this screen itself — get out of the way.
        st.root.classList.add('hs-hidden');
      } else {
        st.root.classList.remove('hs-hidden');
        var el = buildScreen(st, name);
        st.screen = el;
        st.root.appendChild(el);
        requestAnimationFrame(function () {
          if (attractState !== st || st.stopped) return;
          el.classList.add('hs-show');
        });
      }

      st.idx += 1;
      st.timer = setTimeout(tick, st.durations[name]);
    }

    if (prev) setTimeout(swap, 360);
    else swap();
  }

  function buildScreen(st, name) {
    var el = document.createElement('div');
    el.id = 'hs-attract-screen';

    if (name === 'title') {
      var nm = document.createElement('div');
      nm.className = 'hs-attract-name';
      nm.textContent = titleFor(st.game);
      el.appendChild(nm);

      if (st.opts.tagline) {
        var tg = document.createElement('div');
        tg.className = 'hs-attract-tagline';
        tg.textContent = st.opts.tagline;
        el.appendChild(tg);
      }

      var pr = document.createElement('div');
      pr.className = 'hs-attract-prompt';
      pr.textContent = st.opts.prompt || 'PRESS START';
      el.appendChild(pr);
      return el;
    }

    var head = document.createElement('div');
    head.className = 'hs-attract-screen-title';
    head.textContent = name === 'scores' ? 'HIGH SCORES' : 'HOW TO PLAY';
    el.appendChild(head);

    if (name === 'scores') {
      var rows = document.createElement('div');
      rows.className = 'hs-attract-rows';
      el.appendChild(rows);
      renderAttractRows(rows, loadBoard(st.game));

      // Keep the screen fresh from the network.
      fetchTop(st.game).then(function (res) {
        if (!attractState || attractState.stopped) return;
        if (attractState.current !== 'scores') return;
        if (res.board && res.board.length) renderAttractRows(rows, res.board);
      });
      return el;
    }

    var rules = document.createElement('div');
    rules.className = 'hs-attract-rules';
    (st.opts.rules || []).forEach(function (line) {
      var d = document.createElement('div');
      d.textContent = line;
      rules.appendChild(d);
    });
    el.appendChild(rules);
    return el;
  }

  function renderAttractRows(container, board) {
    container.innerHTML = '';
    if (!board || !board.length) {
      var empty = document.createElement('div');
      empty.className = 'hs-empty';
      empty.textContent = 'NO SCORES YET — BE THE FIRST!';
      container.appendChild(empty);
      return;
    }
    board.slice(0, TOP_N).forEach(function (row, i) {
      var li = document.createElement('div');
      li.className = 'hs-row';

      var r = document.createElement('span');
      r.className = 'hs-rank';
      r.textContent = i + 1 + '.';

      var ini = document.createElement('span');
      ini.className = 'hs-initials';
      ini.textContent = row.initials;

      var pts = document.createElement('span');
      pts.className = 'hs-points';
      pts.textContent = fmt(row.score);

      li.appendChild(r);
      li.appendChild(ini);
      li.appendChild(pts);
      container.appendChild(li);
    });
  }

  function attractStop() {
    if (!attractState) return;
    attractState.stopped = true;
    if (attractState.timer) clearTimeout(attractState.timer);
    if (attractState.root && attractState.root.parentNode) {
      attractState.root.parentNode.removeChild(attractState.root);
    }
    attractState = null;
  }

  // One-shot capture listener for the first user input of any kind. The
  // event is NOT swallowed — it passes through to the game as usual.
  function onFirstInput(cb) {
    var done = false;
    function handler(e) {
      if (done) return;
      done = true;
      off();
      cb(e);
    }
    function off() {
      done = true;
      window.removeEventListener('keydown', handler, true);
      window.removeEventListener('pointerdown', handler, true);
      window.removeEventListener('touchstart', handler, true);
    }
    window.addEventListener('keydown', handler, true);
    window.addEventListener('pointerdown', handler, true);
    window.addEventListener('touchstart', handler, true);
    return off;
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
    attract: attract,
    attractStop: attractStop,
    onFirstInput: onFirstInput,
    version: VERSION,
  };

  // Flush queued scores from a previous session, best-effort.
  retryPending();
})();