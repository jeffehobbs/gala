/*
 * GALA - renderer, input and DOM glue.
 *
 * Draws the GalaEngine state into a 224x288 offscreen buffer and blits it to
 * the visible canvas with nearest-neighbor scaling (crisp arcade pixels).
 * Owns: starfield, particles, beams, HUD/banners, keyboard + touch input,
 * Web Audio wiring, overlays, pause handling and the high score.
 */
(function () {
  'use strict';

  var W = GalaEngine.W, H = GalaEngine.H;

  // ---------- DOM ----------
  var stage = document.getElementById('stage');
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayOver = document.getElementById('overlay-over');
  var overlayPause = document.getElementById('overlay-pause');
  var overStats = document.getElementById('over-stats');
  var btnStart = document.getElementById('btn-start');
  var btnRetry = document.getElementById('btn-retry');
  var btnMusic = document.getElementById('btn-music');
  var btnSfx = document.getElementById('btn-sfx');
  var btnRestart = document.getElementById('btn-restart');
  var titleBest = document.getElementById('title-best');

  function show(el) { el.classList.remove('hidden'); }
  function hide(el) { el.classList.add('hidden'); }

  // ---------- offscreen buffer ----------
  var buf = document.createElement('canvas');
  buf.width = W;
  buf.height = H;
  var g = buf.getContext('2d');

  // ---------- persistence ----------
  var BEST_KEY = 'gala-best';
  var MUSIC_KEY = 'gala-music';
  var SFX_KEY = 'gala-sfx';

  function loadNum(key, dflt) {
    try {
      var v = parseInt(localStorage.getItem(key), 10);
      return isFinite(v) && v >= 0 ? v : dflt;
    } catch (e) { return dflt; }
  }
  function loadFlag(key, dflt) {
    try {
      var v = localStorage.getItem(key);
      return v === null ? dflt : v === '1';
    } catch (e) { return dflt; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, String(val)); } catch (e) {}
  }

  var best = loadNum(BEST_KEY, 0);

  // ---------- audio ----------
  var audio = new GalaAudio();
  var musicOn = loadFlag(MUSIC_KEY, false);
  var sfxOn = loadFlag(SFX_KEY, true);
  audio.setSfx(sfxOn);
  audio.setMusic(musicOn);

  function setMusic(on) {
    musicOn = on;
    save(MUSIC_KEY, on ? 1 : 0);
    audio.setMusic(on);
    btnMusic.textContent = 'MUSIC ' + (on ? 'ON' : 'OFF');
    btnMusic.classList.toggle('off', !on);
  }
  function setSfx(on) {
    sfxOn = on;
    save(SFX_KEY, on ? 1 : 0);
    audio.setSfx(on);
    btnSfx.textContent = 'SFX ' + (on ? 'ON' : 'OFF');
    btnSfx.classList.toggle('off', !on);
  }
  btnMusic.addEventListener('click', function () { audio.ensure(); setMusic(!musicOn); });
  btnSfx.addEventListener('click', function () { audio.ensure(); setSfx(!sfxOn); });
  setMusic(musicOn);
  setSfx(sfxOn);

  // ---------- game ----------
  var game = GalaEngine.create({ best: best });
  window.__gala = game; // debug/test handle

  // ---------- attract mode (sequential screens: title → scores → rules → demo) ----------
  var demoActive = false;
  var offAttract = null;
  var attractLive = false;
  var attractGraceUntil = 0;

  // Runs before every physics step (after applyInput), so AI-chosen
  // targetX/fire survive into the simulation.
  var origUpdate = game.update;
  game.update = function (dt) {
    if (demoActive) {
      try { aiThink(); } catch (err) { /* demo must never break the game */ }
    }
    return origUpdate.call(game, dt);
  };

  // Swallow gameOver while the demo runs: restart silently instead of
  // reaching the game-over handler (no SFX, no best-save, no overlay,
  // no HighScores.check).
  var origConsume = game.consumeEvents;
  game.consumeEvents = function () {
    var evs = origConsume.call(game);
    if (!demoActive) return evs;
    var kept = [];
    for (var i = 0; i < evs.length; i++) {
      if (evs[i].type === 'gameOver') game.start();
      else kept.push(evs[i]);
    }
    return kept;
  };

  function aiThink() {
    var p = game.player;
    if (!p || p.state !== 'ok') { game.input.fire = false; return; }
    // steer toward the nearest active enemy…
    var target = null, bestD = Infinity;
    for (var i = 0; i < game.enemies.length; i++) {
      var e = game.enemies[i];
      if (!e.alive || e.state === 'waiting' || e.y < -6 || e.y > game.H + 6) continue;
      var d = Math.abs(e.x - p.x) + Math.abs(e.y - p.y) * 0.35;
      if (d < bestD) { bestD = d; target = e; }
    }
    if (target) {
      game.input.targetX = target.x;
      // …but slide away from bombs dropping right on top of us.
      for (var b = 0; b < game.bombs.length; b++) {
        var bomb = game.bombs[b];
        if (bomb.y > p.y - 90 && bomb.y < p.y && Math.abs(bomb.x - p.x) < 26) {
          game.input.targetX = p.x + (bomb.x > p.x ? -46 : 46);
          break;
        }
      }
    } else {
      game.input.targetX = game.W / 2 + Math.sin(game.time * 0.7) * 40;
    }
    game.input.fire = true;
  }

  function demoStart() {
    if (demoActive) return;
    demoActive = true;
    hide(overlayTitle);
    game.start(); // fresh demo game; the component's demo screen is transparent
  }

  function demoStop() {
    demoActive = false;
    // the input that ended attract shouldn't also start the game —
    // land on INSERT COIN first, like a tap would.
    attractGraceUntil = performance.now() + 350;
    game.input.targetX = null;
    game.input.fire = false;
    game.enemies = [];
    game.bullets = [];
    game.bombs = [];
    game.phase = 'title';
    game.phaseT = 0;
    show(overlayTitle);
  }

  function onAttractScreen(name) {
    if (name === 'demo') demoStart();
    else if (name === 'title') demoStop();
    else hide(overlayTitle); // scores/rules: hosted screen covers the stage — hide own title
  }

  function startAttract() {
    if (attractLive || !window.HighScores) return;
    attractLive = true;
    HighScores.attract('gala', {
      rules: [
        'DRAG to move · touch to fire',
        'Arrows / WASD + SPACE · P pauses',
        'Rescue a captured fighter to go DOUBLE',
        'Beware the bosses and their tractor beams'
      ],
      tagline: 'ARCADE GALACTIC DEFENSE',
      prompt: 'INSERT COIN',
      ownTitle: true,
      host: '#stage', // attract screens draw inside the game stage, not the viewport
      onScreen: onAttractScreen,
    });
    offAttract = HighScores.onFirstInput(endAttract);
  }

  function endAttract() {
    if (!attractLive) return;
    attractLive = false;
    HighScores.attractStop();
    if (offAttract) { offAttract(); offAttract = null; }
    demoStop();
  }

  // ---------- pause ----------
  var paused = false;
  function isPaused() { return paused; }
  function pause() {
    if (demoActive) return; // attract mode keeps playing (tab-blur etc.)
    if (paused) return;
    if (game.phase !== 'play' && game.phase !== 'stageIntro') return;
    paused = true;
    audio.pause();
    show(overlayPause);
  }
  function resumeGame() {
    if (!paused) return;
    paused = false;
    hide(overlayPause);
    audio.resume();
    audio.ensure();
    last = performance.now();
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) pause();
  });
  window.addEventListener('blur', pause);
  window.addEventListener('pagehide', function () { pause(); });

  // ---------- input ----------
  var keys = {};
  var pointerDown = false;
  var pointerX = 0;          // logical x of the pointer
  var pointerStartX = 0;
  var playerStartX = 0;      // player x when the touch began

  function toLogicalX(clientX) {
    var rect = canvas.getBoundingClientRect();
    return (clientX - rect.left) / rect.width * W;
  }

  document.addEventListener('keydown', function (e) {
    keys[e.code] = true;
    if (e.code === 'KeyP' || e.code === 'Escape') {
      e.preventDefault();
      if (paused) resumeGame(); else pause();
      return;
    }
    if (e.code === 'Space' || e.code === 'Enter' || e.code.indexOf('Arrow') === 0) {
      e.preventDefault();
    }
    audio.ensure();
    if ((e.code === 'Space' || e.code === 'Enter') && !paused) {
      if (game.phase === 'title') startGame();
      else if (game.phase === 'gameOver') restart();
    }
  });
  document.addEventListener('keyup', function (e) { keys[e.code] = false; });

  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    audio.ensure();
    if (paused) { resumeGame(); return; }
    if (game.phase === 'title') { startGame(); return; }
    if (game.phase === 'gameOver') { restart(); return; }
    pointerDown = true;
    pointerStartX = toLogicalX(e.clientX);
    playerStartX = game.player.x;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!pointerDown) return;
    e.preventDefault();
    var dx = toLogicalX(e.clientX) - pointerStartX;
    game.input.targetX = Math.max(8, Math.min(W - 8, playerStartX + dx * 1.6));
  });
  function endPointer(e) {
    pointerDown = false;
    game.input.targetX = null;
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  function applyInput() {
    var left = keys.ArrowLeft || keys.KeyA;
    var right = keys.ArrowRight || keys.KeyD;
    var fire = keys.Space || keys.KeyJ || keys.KeyZ || pointerDown;
    game.input.left = !!left;
    game.input.right = !!right;
    game.input.fire = !!fire;
    if (left || right) game.input.targetX = null;
  }

  // ---------- buttons ----------
  function startGame() {
    if (performance.now() < attractGraceUntil) return; // just ended attract — land on INSERT COIN
    audio.ensure();
    hide(overlayTitle);
    game.start();
  }
  function restart() {
    audio.ensure();
    hide(overlayOver);
    game.start();
  }
  btnStart.addEventListener('click', startGame);
  btnRetry.addEventListener('click', restart);
  btnRestart.addEventListener('click', restart);

  // ---------- starfield ----------
  var stars = [];
  (function () {
    var palette = ['#3a4bd8', '#d8d8ff', '#ffffff', '#ffd23a', '#ff5a3a', '#3ad8ff'];
    for (var i = 0; i < 64; i++) {
      stars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        speed: 12 + Math.random() * 26,
        size: Math.random() < 0.25 ? 2 : 1,
        color: palette[(Math.random() * palette.length) | 0],
        tw: Math.random() * Math.PI * 2
      });
    }
  })();

  function updateStars(dt) {
    var boost = 1 + (game.entryIntensity || 0) * 2.2;
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      s.y += s.speed * boost * dt;
      s.tw += dt * 4;
      if (s.y > H + 2) {
        s.y = -2;
        s.x = Math.random() * W;
      }
    }
  }

  function drawStars() {
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var a = 0.55 + 0.45 * Math.sin(s.tw);
      g.globalAlpha = a;
      g.fillStyle = s.color;
      g.fillRect(s.x | 0, s.y | 0, s.size, s.size);
    }
    g.globalAlpha = 1;
  }

  // ---------- particles / rings ----------
  var particles = [];
  var rings = [];

  function burst(x, y, colors, n, power) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = (0.3 + Math.random() * 0.7) * power;
      particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.35 + Math.random() * 0.45,
        t: 0,
        color: colors[(Math.random() * colors.length) | 0],
        size: Math.random() < 0.3 ? 2 : 1
      });
    }
  }
  function ring(x, y, color, maxR) {
    rings.push({ x: x, y: y, t: 0, life: 0.35, maxR: maxR, color: color });
  }

  function updateFx(dt) {
    var i;
    for (i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.t += dt;
      if (p.t >= p.life) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.98;
      p.vy *= 0.98;
    }
    for (i = rings.length - 1; i >= 0; i--) {
      rings[i].t += dt;
      if (rings[i].t >= rings[i].life) rings.splice(i, 1);
    }
  }

  function drawFx() {
    var i;
    for (i = 0; i < particles.length; i++) {
      var p = particles[i];
      g.globalAlpha = 1 - p.t / p.life;
      g.fillStyle = p.color;
      g.fillRect(p.x | 0, p.y | 0, p.size, p.size);
    }
    for (i = 0; i < rings.length; i++) {
      var r = rings[i];
      var k = r.t / r.life;
      g.globalAlpha = 1 - k;
      g.strokeStyle = r.color;
      g.lineWidth = 1;
      g.beginPath();
      g.arc(r.x, r.y, 2 + k * r.maxR, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  // ---------- sprite drawing ----------
  function drawSprite(grid, pal, x, y, flip) {
    // grid: array of 16 strings; pal: code -> css color. Drawn at integer pos.
    var px = Math.round(x) - 8;
    var py = Math.round(y) - 8;
    for (var row = 0; row < grid.length; row++) {
      var line = grid[row];
      var col = 0;
      while (col < 16) {
        var c = line.charAt(flip ? 15 - col : col);
        if (c === ' ' || c === '.') { col++; continue; }
        // run-length for speed
        var run = 1;
        while (col + run < 16 && line.charAt(flip ? 15 - col - run : col + run) === c) run++;
        var fill = pal[c];
        if (fill) {
          g.fillStyle = fill;
          g.fillRect(px + (flip ? 15 - col - run + 1 : col), py + row, run, 1);
        }
        col += run;
      }
    }
  }

  var SPR = GalaSprites;

  function wingGrid(e) {
    var s = SPR.sprites;
    if (e.kind === 'zako') return (e.wingT % 0.36 < 0.18) ? s.zako[0] : s.zako[1];
    if (e.kind === 'goei') return (e.wingT % 0.36 < 0.18) ? s.goei[0] : s.goei[1];
    return (e.wingT % 0.44 < 0.22) ? s.boss[0] : s.boss[1];
  }

  function drawEnemy(e) {
    var pal;
    if (e.kind === 'boss') {
      pal = e.hp > 1 ? SPR.palettes.boss : SPR.palettes.bossHurt;
    } else if (e.kind === 'goei') {
      pal = SPR.palettes.goei;
    } else {
      pal = SPR.palettes.zako;
    }
    var grid = wingGrid(e);
    // flash white when hit
    if (e.flash > 0 && (Math.floor(e.flash * 30) % 2 === 0)) {
      var flashPal = {};
      for (var k in pal) if (pal.hasOwnProperty(k)) flashPal[k] = '#ffffff';
      drawSprite(grid, flashPal, e.x, e.y, false);
      return;
    }
    drawSprite(grid, pal, e.x, e.y, false);
    // captured fighter dangling under a carrying boss
    if (e.carries) {
      drawSprite(SPR.sprites.player[0], SPR.palettes.captured, e.x, e.y + 14, false);
    }
  }

  function drawPlayer() {
    var p = game.player;
    if (p.state === 'dead' || p.state === 'captured') return;
    if (p.invT > 0 && Math.floor(p.invT * 12) % 2 === 0) return; // blink while invulnerable
    if (p.dual) {
      drawSprite(SPR.sprites.player[0], SPR.palettes.player, p.x - 7, p.y, false);
      drawSprite(SPR.sprites.player[0], SPR.palettes.player, p.x + 7, p.y, false);
    } else {
      drawSprite(SPR.sprites.player[0], SPR.palettes.player, p.x, p.y, false);
    }
  }

  function drawBullets() {
    g.fillStyle = '#ffffff';
    for (var i = 0; i < game.bullets.length; i++) {
      var b = game.bullets[i];
      g.fillRect(Math.round(b.x) - 1, Math.round(b.y) - 4, 2, 6);
    }
  }

  function drawBombs() {
    for (var i = 0; i < game.bombs.length; i++) {
      var b = game.bombs[i];
      var bx = Math.round(b.x), by = Math.round(b.y);
      g.fillStyle = '#ff5a3a';
      g.fillRect(bx - 1, by - 2, 3, 5);
      g.fillStyle = '#ffd23a';
      g.fillRect(bx - 1, by - 2, 1, 2);
    }
  }

  // ---------- tractor beam ----------
  function drawBeam(e, now) {
    if (e.state !== 'beaming' || !e.beam) return;
    var ox = e.x, oy = e.y + 8;
    var len = 92;
    var down = Math.PI / 2;
    if (e.beam.phase === 'charge') {
      // pulsing narrow cone while charging
      var pulse = 0.5 + 0.5 * Math.sin(now * 0.02);
      var half = 0.16 + 0.06 * pulse;
      g.globalAlpha = 0.25 + 0.3 * pulse;
      g.fillStyle = '#7ad7ff';
      g.beginPath();
      g.moveTo(ox, oy);
      g.lineTo(ox + Math.cos(down - half) * len * 0.5, oy + Math.sin(down - half) * len * 0.5);
      g.lineTo(ox + Math.cos(down + half) * len * 0.5, oy + Math.sin(down + half) * len * 0.5);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
    } else if (e.beam.phase === 'active') {
      // bright full cone
      var grad = g.createLinearGradient(ox, oy, ox, oy + len);
      grad.addColorStop(0, 'rgba(160,230,255,0.85)');
      grad.addColorStop(1, 'rgba(80,140,255,0.15)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(ox, oy);
      g.lineTo(ox + Math.cos(down - 0.46) * len, oy + Math.sin(down - 0.46) * len);
      g.lineTo(ox + Math.cos(down + 0.46) * len, oy + Math.sin(down + 0.46) * len);
      g.closePath();
      g.fill();
      // inner bright core
      g.globalAlpha = 0.5 + 0.3 * Math.sin(now * 0.03);
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.moveTo(ox, oy);
      g.lineTo(ox + Math.cos(down - 0.14) * len, oy + Math.sin(down - 0.14) * len);
      g.lineTo(ox + Math.cos(down + 0.14) * len, oy + Math.sin(down + 0.14) * len);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
    }
  }

  // ---------- HUD & banners ----------
  var FONT = '8px "Press Start 2P", monospace';

  function text(str, x, y, color, align) {
    g.font = FONT;
    g.fillStyle = color;
    g.textAlign = align || 'left';
    g.textBaseline = 'top';
    g.fillText(str, x, y);
  }

  function pad(n, len) {
    var s = String(n);
    while (s.length < len) s = '0' + s;
    return s;
  }

  function drawHUD(now) {
    var shownBest = Math.max(best, game.score);
    text('1UP', 4, 3, (Math.floor(now / 400) % 2 === 0) ? '#ff3b4d' : '#ffffff');
    text(pad(game.score, 6), 4, 12, '#ffffff');
    text('HI-SCORE', W / 2, 3, '#ffd23e', 'center');
    text(pad(shownBest, 6), W / 2, 12, '#ffffff', 'center');
    text(pad(game.stage, 2), W - 4, 3, '#3ad8ff', 'right');
    // lives as little ships, bottom-left
    var lives = Math.min(game.lives, 5);
    for (var i = 0; i < lives; i++) {
      drawSprite(SPR.sprites.player[0], SPR.palettes.player, 10 + i * 14, H - 8, false);
    }
    if (game.lives > 5) text('x' + game.lives, 10 + 5 * 14, H - 12, '#ffffff');
  }

  function banner(str, y, color) {
    text(str, W / 2, y, color, 'center');
  }

  function drawBanners(now) {
    if (game.phase === 'stageIntro') {
      var t = game.phaseT;
      if (game.challenge) {
        banner('CHALLENGING', H / 2 - 18, '#ffd23e');
        banner('STAGE', H / 2 - 6, '#ffd23e');
      } else {
        banner('STAGE ' + pad(game.stage, 2), H / 2 - 12, '#3ad8ff');
      }
      if (t > 0.9) banner('READY', H / 2 + 6, (Math.floor(now / 200) % 2 === 0) ? '#ff3b4d' : '#ffffff');
    } else if (game.phase === 'stageClear') {
      if (game.challenge) {
        if (sawPerfect) banner('PERFECT!', H / 2 - 12, '#ffd23e');
        banner('BONUS ' + pad(game.challenge.bonus, 4), H / 2 + 2, '#ffffff');
      } else {
        banner('STAGE ' + pad(game.stage, 2) + ' CLEAR', H / 2 - 6, '#3ad8ff');
      }
    }
  }

  // ---------- render ----------
  function render(now) {
    // offscreen scene
    g.fillStyle = '#04040c';
    g.fillRect(0, 0, W, H);
    drawStars();

    var i;
    for (i = 0; i < game.enemies.length; i++) {
      var e = game.enemies[i];
      if (!e.alive || e.state === 'waiting') continue;
      drawEnemy(e);
    }
    for (i = 0; i < game.enemies.length; i++) {
      var e2 = game.enemies[i];
      if (e2.alive) drawBeam(e2, now);
    }
    drawBullets();
    drawBombs();
    drawPlayer();
    drawFx();

    if (game.phase !== 'title') {
      drawHUD(now);
      drawBanners(now);
    }

    // blit with screen shake
    var sx = 0, sy = 0;
    if (game.shake > 0.2) {
      sx = (Math.random() - 0.5) * game.shake;
      sy = (Math.random() - 0.5) * game.shake;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(buf, 0, 0, W, H, sx, sy, W, H);
  }

  // ---------- events -> sfx / particles / overlays ----------
  var sawPerfect = false;

  var EXPLODE_COLORS = {
    zako: ['#3d8bff', '#ffd23e', '#ffffff'],
    goei: ['#ff4152', '#3d8bff', '#ffd23e'],
    boss: ['#3fe05f', '#b06bff', '#ffffff']
  };

  function handleEvents(events) {
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      switch (ev.type) {
        case 'stageStart':
          sawPerfect = false;
          audio.play('stage');
          break;
        case 'fire':
          audio.play('fire');
          break;
        case 'beamCharge':
          audio.play('beamCharge');
          break;
        case 'beamOn':
          audio.play('beamOn');
          break;
        case 'captured':
          audio.play('captured');
          burst(ev.x, ev.y, ['#ffd23e', '#ff8a2e', '#ffffff'], 14, 70);
          break;
        case 'gameOver':
          audio.play('over');
          if (game.score > best) {
            best = game.score;
            save(BEST_KEY, best);
          }
          overStats.textContent = 'SCORE ' + pad(game.score, 6) +
            '   HIGH ' + pad(best, 6) +
            '   STAGE ' + pad(game.stage, 2);
          paused = false;
          hide(overlayPause);
          show(overlayOver);
          if (window.HighScores) HighScores.check('gala', game.score);
          break;
        case 'dive':
          audio.play('dive');
          break;
        case 'bomb':
          audio.play('bomb');
          break;
        case 'crash':
          audio.play('crash');
          burst(ev.x, ev.y, ['#ffffff', '#ffd23e'], 10, 70);
          break;
        case 'playerDie':
          audio.play('playerDie');
          burst(ev.x, ev.y, ['#ff3b4d', '#ffffff', '#ffd23e'], 30, 120);
          ring(ev.x, ev.y, '#ff3b4d', 26);
          break;
        case 'enemyDie':
          audio.play('enemyDie');
          burst(ev.x, ev.y, EXPLODE_COLORS[ev.kind] || ['#ffffff'], ev.kind === 'boss' ? 24 : 16, ev.kind === 'boss' ? 100 : 85);
          ring(ev.x, ev.y, '#ffffff', ev.kind === 'boss' ? 20 : 13);
          break;
        case 'enemyHit':
          audio.play('enemyHit');
          burst(ev.x, ev.y, ['#ffffff', '#ffd23e'], 5, 45);
          break;
        case 'extraLife':
          audio.play('extra');
          break;
        case 'rescue':
          audio.play('rescue');
          ring(ev.x, ev.y, '#ffd23e', 22);
          burst(ev.x, ev.y, ['#ffd23e', '#ffffff'], 12, 60);
          break;
        case 'docked':
          audio.play('docked');
          break;
        case 'groupBonus':
          audio.play('bonus');
          break;
        case 'perfect':
          sawPerfect = true;
          audio.play('perfect');
          break;
        case 'stageClear':
          audio.play('clear');
          if (ev.perfect) sawPerfect = true;
          break;
        // 'groupStart' and 'respawn' are silent
      }
    }
  }

  // ---------- main loop ----------
  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!paused) {
      applyInput();
      game.update(dt);
      handleEvents(game.consumeEvents());
      updateStars(dt);
      updateFx(dt);
      render(now);
    }
    requestAnimationFrame(frame);
  }

  // ---------- resize ----------
  function resize() {
    var rect = stage.getBoundingClientRect();
    var scale = Math.min(rect.width / W, rect.height / H);
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    var cssW = Math.max(1, Math.round(W * scale));
    var cssH = Math.max(1, Math.round(H * scale));
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    var t = canvas.width / W;
    ctx.setTransform(t, 0, 0, t, 0, 0);
    ctx.imageSmoothingEnabled = false;
  }

  // ---------- init ----------
  function init() {
    if (titleBest) titleBest.textContent = pad(best, 6);
    resize();
    window.addEventListener('resize', resize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
    if (document.fonts && document.fonts.load) {
      document.fonts.load('8px "Press Start 2P"');
    }
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
    requestAnimationFrame(frame);
    startAttract();
  }

  init();
})();
