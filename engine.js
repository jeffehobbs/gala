/*
 * GALA — Galaga-style shoot-'em-up simulation core.
 * DOM-free: browser global GalaEngine / Node module (dev/logic-test.js).
 *
 * Usage:
 *   var g = GalaEngine.create({ best: 0 });
 *   g.start();                    // new game from title
 *   g.update(dt);                 // seconds; renderer reads state below
 *   var evts = g.consumeEvents(); // sfx / particles hooks
 *   g.input = { left, right, fire, targetX }; // targetX = touch steer px or null
 *
 * Read for rendering: phase, stage, score, lives, player, bullets, bombs,
 * enemies, entryIntensity, shake, swayX.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.GalaEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var W = 224, H = 288;

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function dist2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }

  // Catmull-Rom spline through waypoints, resampled to a polyline with
  // cumulative arc lengths so enemies can march at constant speed.
  function makePath(points) {
    var n = points.length;
    if (n < 2) return null;
    var pts = [], SUB = 12, i, j;
    function P(k) { return points[clamp(k, 0, n - 1)]; }
    for (i = 0; i < n - 1; i++) {
      var p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
      for (j = 0; j < SUB; j++) {
        var t = j / SUB, t2 = t * t, t3 = t2 * t;
        pts.push({
          x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
        });
      }
    }
    pts.push({ x: points[n - 1].x, y: points[n - 1].y });
    var cum = [0];
    for (i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    var total = cum[cum.length - 1];
    return {
      len: total,
      at: function (d) {
        if (d <= 0) d = 0; else if (d >= total) d = total;
        var lo = 0, hi = cum.length - 1;
        while (lo < hi) { var mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid + 1; else hi = mid; }
        var i1 = Math.max(1, lo);
        var seg = (cum[i1] - cum[i1 - 1]) || 1;
        var tt = (d - cum[i1 - 1]) / seg;
        var a = pts[i1 - 1], b = pts[i1];
        return { x: a.x + (b.x - a.x) * tt, y: a.y + (b.y - a.y) * tt };
      }
    };
  }

  var ENEMY = {
    zako: { score: 50, diveScore: 100, hp: 1, r: 8 },
    goei: { score: 80, diveScore: 160, hp: 1, r: 8 },
    boss: { score: 150, diveScore: 400, hp: 2, r: 9 }
  };

  // Formation grid: 10 cols x 5 rows. row0 bosses (cols 3-6), rows1-2 goei
  // (cols 1-8), rows3-4 zako (cols 0-9).
  var PITCH = 20, X0 = 22, ROWH = 17, Y0 = 44;
  function slotPos(row, col) { return { x: X0 + col * PITCH, y: Y0 + row * ROWH }; }

  function isChallengeStage(n) { return n >= 3 && (n - 3) % 4 === 0; }
  function challengeIndex(n) { return Math.floor((n - 3) / 4) + 1; }
  var GROUP_BONUS = [1000, 1500, 2000, 3000];

  function makePlayer() {
    return { x: W / 2, y: H - 26, dual: false, state: 'ok', invT: 2, fireCd: 0, respawnT: 0, captureT: 0, capturedBy: null };
  }

  function Game(opts) {
    opts = opts || {};
    this.W = W; this.H = H;
    this.events = [];
    this.phase = 'title';       // title | stageIntro | play | stageClear | gameOver
    this.phaseT = 0;
    this.stage = 0;
    this.stageT = 0;
    this.time = 0;
    this.score = 0;
    this.lives = 3;
    this.extraAt = 20000;
    this.best = opts.best || 0;
    this.player = makePlayer();
    this.bullets = [];
    this.bombs = [];
    this.enemies = [];
    this.input = { left: false, right: false, fire: false, targetX: null };
    this.shake = 0;
    this.entryIntensity = 0;    // 0..1 — starfield speed hint for renderer
    this.swayX = 0;
    this.challenge = null;      // { index, group, groupKills, kills, escaped, nextGroupAt, pending }
    this._diveTimer = 2;
    this._pendingDual = false;
    this._id = 1;
  }

  Game.prototype.ev = function (e) { this.events.push(e); };
  Game.prototype.consumeEvents = function () { var e = this.events; this.events = []; return e; };

  Game.prototype.start = function () {
    this.score = 0; this.lives = 3; this.extraAt = 20000;
    this.stage = 0; this.enemies = []; this.bullets = []; this.bombs = [];
    this.player = makePlayer();
    this._pendingDual = false;
    this._nextStage();
  };

  Game.prototype._nextStage = function () {
    this.stage++;
    this.stageT = 0;
    this._buildStage();
    this.phase = 'stageIntro';
    this.phaseT = 0;
    this.ev({ type: 'stageStart', stage: this.stage, challenge: !!this.challenge });
  };

  function mkEnemy(kind, row, col) {
    var s = slotPos(row, col);
    return {
      id: 0, kind: kind, hp: ENEMY[kind].hp, row: row, col: col,
      slot: s, x: s.x, y: s.y, state: 'waiting',
      path: null, pathD: 0, speed: 90, enterAt: 0,
      bombCd: 0, wingT: Math.random() * 2, flash: 0,
      beam: null, carries: false, willBeam: false, alive: true
    };
  }

  // ---- stage construction ------------------------------------------------

  Game.prototype._buildStage = function () {
    if (isChallengeStage(this.stage)) this._buildChallenge();
    else this._buildFormation();
    this._diveTimer = 2.2;
    for (var i = 0; i < this.enemies.length; i++) this.enemies[i].id = this._id++;
  };

  Game.prototype._buildFormation = function () {
    this.challenge = null;
    var list = [], c;
    for (c = 3; c <= 6; c++) list.push(mkEnemy('boss', 0, c));
    for (c = 1; c <= 8; c++) { list.push(mkEnemy('goei', 1, c)); list.push(mkEnemy('goei', 2, c)); }
    for (c = 0; c <= 9; c++) { list.push(mkEnemy('zako', 3, c)); list.push(mkEnemy('zako', 4, c)); }
    this.enemies = list;

    // Six entry groups (40 total). Members fly a spline, then settle into
    // their formation slot.
    var byKind = { zako: [], goei: [], boss: [] };
    list.forEach(function (e) { byKind[e.kind].push(e); });

    var L = function (x, y) { return { x: x, y: y }; };
    var mirror = function (pts) { return pts.map(function (p) { return L(W - p.x, p.y); }); };

    var leftLoop = [L(-18, 128), L(24, 92), L(62, 54), L(96, 62), L(98, 98), L(62, 112), L(36, 92), L(50, 62), L(84, 48), L(112, 34)];
    var rise = [L(70, -18), L(64, 48), L(84, 92), L(106, 62), L(116, 40)];
    var leftStream = [L(-18, 190), L(36, 168), L(76, 128), L(66, 84), L(38, 62), L(60, 40), L(96, 34)];
    var bossCenter = [L(112, -18), L(102, 40), L(88, 76), L(112, 98), L(136, 76), L(122, 42)];

    var groups = [
      { members: byKind.zako.slice(0, 8), path: makePath(leftLoop), delay: 0.4, gap: 0.34, speed: 96 },
      { members: byKind.zako.slice(8, 16), path: makePath(mirror(leftLoop)), delay: 1.3, gap: 0.34, speed: 96 },
      { members: byKind.zako.slice(16, 20).concat(byKind.goei.slice(0, 4)), path: makePath(rise), delay: 2.2, gap: 0.4, speed: 88 },
      { members: byKind.goei.slice(4, 10), path: makePath(leftStream), delay: 3.1, gap: 0.38, speed: 90 },
      { members: byKind.goei.slice(10, 16), path: makePath(mirror(leftStream)), delay: 3.9, gap: 0.38, speed: 90 },
      { members: byKind.boss.slice(0, 4), path: makePath(bossCenter), delay: 4.8, gap: 0.55, speed: 72 }
    ];

    // Slot assignment mirrors entry sides so flights land near their slots.
    var zakoSlots = [
      [4, 0], [4, 1], [4, 2], [4, 3], [3, 0], [3, 1], [3, 2], [3, 3],
      [4, 6], [4, 7], [4, 8], [4, 9], [3, 6], [3, 7], [3, 8], [3, 9],
      [4, 4], [4, 5], [3, 4], [3, 5]
    ];
    var zi = 0;
    groups[0].members.concat(groups[1].members, groups[2].members.slice(0, 4)).forEach(function (e) {
      var s = zakoSlots[zi++]; e.row = s[0]; e.col = s[1]; e.slot = slotPos(s[0], s[1]);
    });
    var goeiSlots = [
      [2, 4], [2, 5], [2, 6], [2, 7],
      [1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [2, 3],
      [1, 6], [1, 7], [1, 8], [2, 6], [2, 8], [1, 4]
    ];
    // Re-assign goei rows/cols cleanly per group.
    var gAssign = [
      groups[2].members.slice(4), // 4 goei -> middle
      groups[3].members,          // 6 goei -> left
      groups[4].members           // 6 goei -> right
    ];
    var gSlots = [
      [[2, 4], [2, 5], [1, 4], [1, 5]],
      [[1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [2, 3]],
      [[1, 6], [1, 7], [1, 8], [2, 6], [2, 7], [2, 8]]
    ];
    gAssign.forEach(function (members, gi) {
      members.forEach(function (e, k) {
        var s = gSlots[gi][k]; e.row = s[0]; e.col = s[1]; e.slot = slotPos(s[0], s[1]);
      });
    });

    groups.forEach(function (g) {
      g.members.forEach(function (e, i) {
        e.path = g.path;
        e.speed = g.speed * rand(0.92, 1.08);
        e.enterAt = g.delay + i * g.gap;
      });
    });
  };

  // Challenging stage: 5 groups of 8 fly scripted paths; no enemy fire.
  function L2(x, y) { return { x: x, y: y }; }
  var CHALLENGE_PATHS = [
    [L2(-18, 210), L2(36, 150), L2(88, 96), L2(148, 76), L2(198, 96), L2(238, 150)],
    [L2(242, 210), L2(188, 150), L2(136, 96), L2(76, 76), L2(26, 96), L2(-14, 150)],
    [L2(112, -18), L2(64, 84), L2(40, 140), L2(84, 108), L2(140, 116), L2(184, 160), L2(160, 204), L2(112, 168), L2(88, 84), L2(100, -18)],
    [L2(-18, 60), L2(48, 44), L2(120, 60), L2(180, 44), L2(242, 64), L2(196, 120), L2(120, 140), L2(44, 120), L2(-14, 160)],
    [L2(242, 70), L2(170, 50), L2(100, 70), L2(40, 54), L2(-14, 80), L2(50, 130), L2(130, 150), L2(200, 130), L2(240, 180)]
  ];

  Game.prototype._buildChallenge = function () {
    this.challenge = { index: challengeIndex(this.stage), group: -1, groupKills: 0, kills: 0, escaped: 0, nextGroupAt: 0.8, groupTotal: 0, bonus: 0 };
    var kinds = ['zako', 'goei', 'mixed', 'goei', 'zako'];
    var list = [];
    for (var g = 0; g < 5; g++) {
      for (var i = 0; i < 8; i++) {
        var kind = kinds[g] === 'mixed' ? (i < 4 ? 'goei' : 'boss') : kinds[g];
        var e = mkEnemy(kind, 0, 0);
        e.hp = 1; // challenge enemies all die in one hit
        e.challenge = true;
        e.path = makePath(CHALLENGE_PATHS[g]);
        e.speed = rand(88, 100);
        e.group = g;
        e.enterAt = -1; // set when group launches
        e.row = 9; e.col = 0; // unused
        list.push(e);
      }
    }
    this.enemies = list;
    this.challenge.groupTotal = 8;
  };

  // ---- update ------------------------------------------------------------

  Game.prototype.update = function (dt) {
    if (!(dt > 0)) return;
    if (dt > 0.05) dt = 0.05;
    this.time += dt;
    this.phaseT += dt;
    this.stageT += dt;
    this.swayX = Math.sin(this.time * 0.6) * 3;

    this._updateSpawns();
    this._updatePlayer(dt);
    this._updateBullets(dt);
    this._updateBombs(dt);
    this._updateEnemies(dt);
    this._collide();
    this._checkPhase(dt);

    var entering = 0;
    for (var i = 0; i < this.enemies.length; i++) if (this.enemies[i].state === 'entering' || this.enemies[i].state === 'waiting') entering++;
    var target = entering > 0 ? 1 : 0;
    this.entryIntensity += (target - this.entryIntensity) * Math.min(1, dt * 2);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 26);
  };

  Game.prototype._updateSpawns = function () {
    if (this.challenge) {
      var ch = this.challenge;
      if (ch.group < 4) {
        var active = this.enemies.some(function (e) { return e.group === ch.group && e.alive; });
        if (!active && this.stageT >= ch.nextGroupAt) {
          ch.group++;
          ch.groupKills = 0;
          var base = this.stageT + 0.2;
          // Stagger entries by array order for a consistent look:
          var members = this.enemies.filter(function (e) { return e.group === ch.group && e.alive; });
          members.forEach(function (e, i) { e.enterAt = base + i * 0.36; });
          this.ev({ type: 'groupStart', group: ch.group });
        }
      }
    }
    // Promote due enemies from waiting to entering. Runs for normal entry
    // flights and challenge groups alike; challenge members stay at
    // enterAt = -1 until their group launches.
    for (var i = 0; i < this.enemies.length; i++) {
      var e = this.enemies[i];
      if (e.state === 'waiting' && e.enterAt >= 0 && this.stageT >= e.enterAt) {
        e.state = 'entering';
        e.pathD = 0;
        var p = e.path.at(0);
        e.x = p.x; e.y = p.y;
      }
    }
  };

  Game.prototype._updatePlayer = function (dt) {
    var p = this.player;
    if (p.state === 'captured') {
      p.captureT += dt;
      var e = p.capturedBy;
      if (e && e.alive) {
        p.x += (e.x - p.x) * Math.min(1, dt * 3.2);
        p.y += ((e.y + 12) - p.y) * Math.min(1, dt * 3.2);
      }
      if (p.captureT > 1.0) this._resolveCapture(e);
      return;
    }
    if (p.state === 'dead') {
      p.respawnT -= dt;
      if (p.respawnT <= 0) {
        if (this.lives <= 0) {
          // Emit exactly once. The player stays in the 'dead' branch with
          // respawnT <= 0, so without this guard update() re-fires the
          // event every frame — restarting the over jingle and re-running
          // the high-score flow in an endless loop.
          if (this.phase !== 'gameOver') {
            this.phase = 'gameOver'; this.phaseT = 0;
            this.ev({ type: 'gameOver', score: this.score });
          }
        } else {
          this.player = makePlayer();
          this.player.dual = this._pendingDual;
          this._pendingDual = false;
          this.ev({ type: 'respawn' });
        }
      }
      return;
    }
    if (p.invT > 0) p.invT -= dt;

    // Horizontal-only movement, like the original.
    if (this.input.targetX != null) {
      var dx = this.input.targetX - p.x;
      p.x += clamp(dx, -280 * dt, 280 * dt);
    } else {
      var dir = (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
      p.x += dir * 132 * dt;
    }
    p.x = clamp(p.x, 10, W - 10);

    p.fireCd -= dt;
    var canFire = this.phase === 'play' || this.phase === 'stageIntro';
    if (canFire && this.input.fire && p.fireCd <= 0) {
      var maxB = p.dual ? 6 : 2;
      if (this.bullets.length < maxB) {
        if (p.dual) { this.bullets.push({ x: p.x - 7, y: p.y - 10 }, { x: p.x + 7, y: p.y - 10 }); }
        else this.bullets.push({ x: p.x, y: p.y - 10 });
        p.fireCd = 0.16;
        this.ev({ type: 'fire', x: p.x, y: p.y - 12 });
      }
    }
  };

  Game.prototype._updateBullets = function (dt) {
    for (var i = this.bullets.length - 1; i >= 0; i--) {
      var b = this.bullets[i];
      b.y -= 330 * dt;
      if (b.y < -10) this.bullets.splice(i, 1);
    }
  };

  Game.prototype._updateBombs = function (dt) {
    for (var i = this.bombs.length - 1; i >= 0; i--) {
      var b = this.bombs[i];
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.y > H + 10 || b.x < -10 || b.x > W + 10 || b.y < -10) this.bombs.splice(i, 1);
    }
  };

  Game.prototype._formedTarget = function (e) {
    return {
      x: e.slot.x + this.swayX * (1 + e.row * 0.05),
      y: e.slot.y + Math.sin(this.time * 1.3 + e.row * 0.9) * 1.2
    };
  };

  Game.prototype._updateEnemies = function (dt) {
    var p = this.player, i, e;
    var self = this;

    if (this.phase === 'play' && !this.challenge) this._scheduleDives(dt);

    for (i = this.enemies.length - 1; i >= 0; i--) {
      e = this.enemies[i];
      if (e.flash > 0) e.flash -= dt;
      e.wingT += dt * 8;

      switch (e.state) {
        case 'entering': {
          e.pathD += e.speed * dt;
          var q = e.path.at(e.pathD);
          e.x = q.x; e.y = q.y;
          if (e.pathD >= e.path.len) {
            if (e.challenge) { this._resolveEnemy(e, i, false); }
            else { e.state = 'forming'; }
          }
          break;
        }
        case 'forming': {
          var t = this._formedTarget(e);
          var k = Math.min(1, dt * 3.4);
          e.x += (t.x - e.x) * k;
          e.y += (t.y - e.y) * k;
          if (dist2(e.x, e.y, t.x, t.y) < 2.2) { e.state = 'formed'; e.x = t.x; e.y = t.y; }
          break;
        }
        case 'formed': {
          var ft = this._formedTarget(e);
          e.x += (ft.x - e.x) * Math.min(1, dt * 8);
          e.y += (ft.y - e.y) * Math.min(1, dt * 8);
          break;
        }
        case 'diving': {
          e.pathD += e.speed * dt;
          var dq = e.path.at(e.pathD);
          e.x = dq.x; e.y = dq.y;
          e.bombCd -= dt;
          if (!this.challenge && e.pathD / e.path.len > 0.3 && e.y > 16 && e.y < H - 26 &&
              e.bombCd <= 0 && p.state === 'ok') {
            e.bombCd = rand(1.0, 1.9);
            if (Math.random() < clamp(0.45 + this.stage * 0.05, 0.45, 0.9)) this._dropBomb(e);
          }
          if (e.pathD >= e.path.len) {
            if (e.willBeam) {
              e.willBeam = false;
              e.state = 'beaming';
              e.beam = { phase: 'charge', t: 0 };
              this.ev({ type: 'beamCharge', x: e.x, y: e.y });
            } else {
              // exit bottom, re-enter top, fly home
              e.x = clamp(e.x + rand(-18, 18), 12, W - 12);
              e.y = -14;
              e.state = 'returning';
              e.path = makePath([{ x: e.x, y: e.y }, { x: e.x, y: 26 }, { x: e.slot.x, y: e.slot.y - 26 }, { x: e.slot.x, y: e.slot.y }]);
              e.pathD = 0;
              e.speed = 130;
            }
          }
          break;
        }
        case 'beaming': {
          e.y += Math.sin(this.time * 5) * 6 * dt;
          var bm = e.beam;
          bm.t += dt;
          if (bm.phase === 'charge' && bm.t > 0.7) { bm.phase = 'active'; bm.t = 0; this.ev({ type: 'beamOn', x: e.x, y: e.y }); }
          else if (bm.phase === 'active') {
            if (p.state === 'ok' && p.invT <= 0 && inBeam(e, p)) {
              p.state = 'captured';
              p.captureT = 0;
              p.capturedBy = e;
              bm.phase = 'done';
              this.ev({ type: 'captured', x: p.x, y: p.y });
            } else if (bm.t > 2.4) {
              bm.phase = 'done';
              e.state = 'returning';
              e.path = makePath([{ x: e.x, y: e.y }, { x: e.x, y: e.y + 30 }, { x: e.slot.x, y: e.slot.y - 26 }, { x: e.slot.x, y: e.slot.y }]);
              e.pathD = 0;
              e.speed = e.carries ? 80 : 120;
            }
          }
          break;
        }
        case 'returning': {
          e.pathD += e.speed * dt;
          var rq = e.path.at(e.pathD);
          e.x = rq.x; e.y = rq.y;
          if (e.pathD >= e.path.len) {
            e.state = 'formed';
            if (e.carries) { e.carries = false; this.ev({ type: 'docked', x: e.x, y: e.y }); }
          }
          break;
        }
        default: break;
      }
    }
  };

  function inBeam(e, p) {
    var dx = p.x - e.x, dy = p.y - (e.y + 8);
    if (dy <= 4) return false;
    if (dx * dx + dy * dy > 92 * 92) return false;
    return Math.abs(Math.atan2(dx, dy)) < 0.46;
  }

  Game.prototype._dropBomb = function (e) {
    var p = this.player;
    var ang = Math.atan2(p.y - e.y, p.x - e.x) + rand(-0.12, 0.12);
    var sp = clamp(95 + this.stage * 5, 95, 165);
    this.bombs.push({ x: e.x, y: e.y + 6, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp });
    this.ev({ type: 'bomb', x: e.x, y: e.y });
  };

  Game.prototype._scheduleDives = function (dt) {
    this._diveTimer -= dt;
    if (this._diveTimer > 0) return;
    var interval = clamp(2.4 - this.stage * 0.15, 0.8, 2.4);
    this._diveTimer = interval * rand(0.75, 1.35);

    var diving = this.enemies.filter(function (e) { return e.state === 'diving' || e.state === 'beaming'; }).length;
    if (diving >= 3) return;
    var formed = this.enemies.filter(function (e) { return e.state === 'formed'; });
    if (!formed.length || this.player.state !== 'ok') return;
    var front = formed.filter(function (e) { return e.row >= 2; });
    var pool = front.length ? front : formed;

    var n = 1;
    if (this.stage >= 3 && Math.random() < 0.35) n = 2;
    if (this.stage >= 6 && Math.random() < 0.25) n = 3;
    for (var k = 0; k < n && pool.length; k++) {
      var idx = Math.floor(Math.random() * pool.length);
      var e = pool.splice(idx, 1)[0];
      if (e.kind === 'boss' && !e.carries && Math.random() < clamp(0.3 + this.stage * 0.04, 0.3, 0.75)) this._startBeamDive(e);
      else this._startDive(e);
    }
  };

  Game.prototype._startDive = function (e) {
    var tx = clamp(this.player.x + rand(-34, 34), 16, W - 16);
    var dir = tx >= e.x ? 1 : -1;
    e.path = makePath([
      { x: e.x, y: e.y },
      { x: e.x + dir * 14, y: e.y + 26 },
      { x: tx, y: e.y + 78 },
      { x: tx + dir * 18, y: H * 0.66 },
      { x: tx, y: H + 24 }
    ]);
    e.pathD = 0;
    e.speed = clamp(105 + this.stage * 7, 105, 175) * rand(0.9, 1.1);
    e.bombCd = rand(0.15, 0.7);
    e.willBeam = false;
    e.state = 'diving';
    this.ev({ type: 'dive', x: e.x, y: e.y });
  };

  Game.prototype._startBeamDive = function (e) {
    var hx = clamp(this.player.x + rand(-26, 26), 36, W - 36);
    var hy = rand(88, 116);
    e.path = makePath([
      { x: e.x, y: e.y },
      { x: e.x, y: e.y + 26 },
      { x: hx, y: hy - 26 },
      { x: hx, y: hy }
    ]);
    e.pathD = 0;
    e.speed = 100;
    e.willBeam = true;
    e.state = 'diving';
    this.ev({ type: 'dive', x: e.x, y: e.y });
  };

  Game.prototype._resolveCapture = function (e) {
    var p = this.player;
    this.lives--;
    p.state = 'dead';
    p.respawnT = 1.4;
    p.capturedBy = null;
    if (e && e.alive) e.carries = true; // boss flies the prize home
    this.shake = 6;
  };

  Game.prototype._killPlayer = function (x, y) {
    var p = this.player;
    if (p.state !== 'ok' || p.invT > 0) return;
    this.ev({ type: 'playerDie', x: p.x, y: p.y });
    this.lives--;
    p.dual = false;
    p.state = 'dead';
    p.respawnT = 1.3;
    this.shake = 7;
  };

  Game.prototype._addScore = function (sc) {
    this.score += sc;
    while (this.score >= this.extraAt) {
      this.lives++;
      this.extraAt += 70000;
      this.ev({ type: 'extraLife' });
    }
  };

  Game.prototype._resolveEnemy = function (e, idx, killed) {
    // Remove from array; mark dead. killed=false => escaped (challenge only).
    e.alive = false;
    this.enemies.splice(idx, 1);
    if (this.challenge) {
      if (killed) {
        this.challenge.kills++;
        this.challenge.groupKills++;
        if (this.challenge.groupKills >= 8) {
          var bonus = GROUP_BONUS[Math.min(this.challenge.index - 1, GROUP_BONUS.length - 1)];
          this.challenge.bonus += bonus;
          this._addScore(bonus);
          this.ev({ type: 'groupBonus', amount: bonus, group: this.challenge.group });
        }
      } else {
        this.challenge.escaped++;
      }
    }
  };

  Game.prototype._killEnemy = function (e, idx) {
    var wasAir = e.state === 'diving' || e.state === 'returning' || e.state === 'beaming';
    var sc;
    if (this.challenge) {
      sc = 100;
    } else if (e.kind === 'boss') {
      if (wasAir) {
        var escorts = 0;
        for (var i = 0; i < this.enemies.length; i++) {
          var o = this.enemies[i];
          if (o !== e && o.state === 'diving' && dist2(o.x, o.y, e.x, e.y) < 56 * 56) escorts++;
        }
        sc = 400 + 400 * Math.min(escorts, 2);
      } else sc = ENEMY.boss.score;
    } else {
      sc = wasAir ? ENEMY[e.kind].diveScore : ENEMY[e.kind].score;
    }
    this._addScore(sc);
    this.ev({ type: 'enemyDie', kind: e.kind, x: e.x, y: e.y, score: sc, air: wasAir });
    if (e.carries) {
      // Rescued fighter!
      this._addScore(1000);
      if (this.player.state === 'ok') {
        this.player.dual = true;
        this.ev({ type: 'rescue', x: e.x, y: e.y, dual: true });
      } else {
        this._pendingDual = true;
        this.ev({ type: 'rescue', x: e.x, y: e.y, dual: false });
      }
    }
    this._resolveEnemy(e, idx, true);
  };

  Game.prototype._collide = function () {
    var i, j, e, b, p = this.player;

    // Player bullets vs enemies
    for (i = this.bullets.length - 1; i >= 0; i--) {
      b = this.bullets[i];
      var hit = false;
      for (j = this.enemies.length - 1; j >= 0; j--) {
        e = this.enemies[j];
        if (e.state === 'waiting') continue;
        if (e.y < -6 || e.y > H + 6) continue;
        var r = ENEMY[e.kind].r + 2;
        if (dist2(b.x, b.y, e.x, e.y) < r * r) {
          hit = true;
          if (e.hp > 1) {
            e.hp--;
            e.flash = 0.15;
            this.ev({ type: 'enemyHit', kind: e.kind, x: e.x, y: e.y });
          } else {
            this._killEnemy(e, j);
          }
          break;
        }
      }
      if (hit) this.bullets.splice(i, 1);
    }

    if (p.state !== 'ok' || p.invT > 0) return;

    // Enemies vs player
    var pxs = p.dual ? [p.x - 7, p.x + 7] : [p.x];
    for (j = this.enemies.length - 1; j >= 0; j--) {
      e = this.enemies[j];
      if (e.state === 'waiting' || e.y < 0 || e.y > H) continue;
      for (i = 0; i < pxs.length; i++) {
        if (dist2(pxs[i], p.y, e.x, e.y) < 11 * 11) {
          this.ev({ type: 'crash', x: e.x, y: e.y, kind: e.kind });
          this._resolveEnemy(e, j, false);
          this._killPlayer(p.x, p.y);
          return;
        }
      }
    }

    // Bombs vs player
    for (i = this.bombs.length - 1; i >= 0; i--) {
      b = this.bombs[i];
      for (j = 0; j < pxs.length; j++) {
        if (dist2(pxs[j], p.y, b.x, b.y) < 8 * 8) {
          this.bombs.splice(i, 1);
          this._killPlayer(p.x, p.y);
          return;
        }
      }
    }
  };

  Game.prototype._checkPhase = function () {
    if (this.phase === 'stageIntro' && this.phaseT > 2.0) {
      this.phase = 'play'; this.phaseT = 0;
    } else if (this.phase === 'play') {
      if (this.challenge) {
        var ch = this.challenge;
        var pending = this.enemies.some(function (e) { return e.alive; });
        var moreGroups = ch.group < 4 && !pending;
        if (!pending && !moreGroups && this.stageT > ch.nextGroupAt + 6) {
          var perfect = ch.kills >= 40;
          if (perfect) { this._addScore(10000); this.ev({ type: 'perfect' }); }
          this.phase = 'stageClear'; this.phaseT = 0;
          this.ev({ type: 'stageClear', stage: this.stage, kills: ch.kills, bonus: ch.bonus, perfect: perfect });
        }
      } else if (this.enemies.length === 0) {
        this.phase = 'stageClear'; this.phaseT = 0;
        this.ev({ type: 'stageClear', stage: this.stage });
      }
    } else if (this.phase === 'stageClear') {
      var hold = this.challenge ? 3.2 : 1.8;
      if (this.phaseT > hold) this._nextStage();
    }
  };

  function create(opts) { return new Game(opts); }

  return { create: create, Game: Game, W: W, H: H, isChallengeStage: isChallengeStage };
});