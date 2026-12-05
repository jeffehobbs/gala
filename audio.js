/*
 * GALA - synthesized sound effects + ambient music (Web Audio, no assets)
 * UMD: browser global GalaAudio / Node module.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.GalaAudio = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function note(n) {
    // Note name like 'C4' / 'F#3' -> frequency (Hz)
    var m = /^([A-G])(#|b)?(-?\d)$/.exec(n);
    if (!m) return 440;
    var base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
    if (m[2] === '#') base += 1;
    else if (m[2] === 'b') base -= 1;
    var oct = parseInt(m[3], 10);
    var semis = base + (oct + 1) * 12; // MIDI note number (C4 = 60)
    return 440 * Math.pow(2, (semis - 69) / 12);
  }

  // The ambient loop: the original Galaga has no BGM, so this is a subtle
  // optional space-drone — a slow bass pulse with sparse upper pings.
  var BPM = 92;
  var STEPS_PER_BAR = 16; // 4 beats at 16th-note resolution
  var BARS = [
    { bass: 'A1', pings: [['E4', 4], ['A4', 12]] },
    { bass: 'F1', pings: [['C4', 4], ['F4', 12]] },
    { bass: 'C2', pings: [['G4', 4], ['E4', 10]] },
    { bass: 'G1', pings: [['D4', 6], ['B3', 14]] }
  ];

  function GalaAudio() {
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.musicOn = false;
    this.sfxOn = true;
    this._timer = null;
    this._step = 0;
    this._nextTime = 0;
    this._paused = false; // while paused the context is suspended and silent
  }

  GalaAudio.prototype.ensure = function () {
    if (this.ctx) {
      if (!this._paused && this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    // iOS 17+ / Safari 17+: route Web Audio through the "playback" channel so
    // the hardware mute switch does not silence the game. Guarded: older
    // browsers ignore it; iOS < 17 cannot bypass the mute switch.
    if (typeof navigator !== 'undefined' && navigator.audioSession) {
      try { navigator.audioSession.type = 'playback'; } catch (e) {}
    }
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.09;
    this.musicGain.connect(this.master);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.5;
    this.sfxGain.connect(this.master);
    if (this.musicOn) this.startMusic();
    return true;
  };

  GalaAudio.prototype.setMusic = function (on) {
    this.musicOn = on;
    if (on) this.startMusic();
    else this.stopMusic();
  };

  GalaAudio.prototype.setSfx = function (on) { this.sfxOn = on; };

  GalaAudio.prototype._tone = function (freq, dur, type, gain, dest, slideTo) {
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = type || 'square';
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(dest || this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  };

  GalaAudio.prototype._noise = function (dur, gain, filterFreq, slideTo) {
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    var src = ctx.createBufferSource();
    src.buffer = buf;
    var filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(filterFreq || 1200, t);
    if (slideTo) filt.frequency.exponentialRampToValueAtTime(Math.max(60, slideTo), t + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxGain);
    src.start(t);
  };

  // Small delayed-phrase helper: schedule a sequence of tones.
  GalaAudio.prototype._seq = function (seq, wave, dur, gap, gain) {
    var self = this;
    for (var i = 0; i < seq.length; i++) {
      (function (f, delay) {
        setTimeout(function () { if (self.ctx) self._tone(f, dur, wave, gain); }, delay);
      })(seq[i], i * gap);
    }
  };

  GalaAudio.prototype.play = function (name) {
    if (!this.ctx || !this.sfxOn) return;
    var self = this;
    switch (name) {
      case 'fire':
        // Classic rapid double-blip pew.
        this._tone(1560, 0.06, 'square', 0.16, null, 420);
        break;
      case 'enemyDie':
        // Bright pop + noise burst.
        this._tone(680 + Math.random() * 120, 0.1, 'square', 0.26, null, 180);
        this._noise(0.16, 0.2, 3200, 400);
        break;
      case 'enemyHit':
        // Boss armor: metallic clink (not a kill).
        this._tone(2100, 0.05, 'square', 0.2, null, 1400);
        this._tone(3100, 0.04, 'triangle', 0.12);
        break;
      case 'crash':
        // Ship-bumped-an-enemy collision thud.
        this._noise(0.2, 0.22, 900, 120);
        this._tone(140, 0.18, 'sawtooth', 0.2, null, 60);
        break;
      case 'playerDie':
        // Long descending explosion.
        this._noise(0.6, 0.34, 2400, 90);
        this._tone(420, 0.55, 'sawtooth', 0.22, null, 55);
        this._tone(210, 0.5, 'square', 0.16, null, 40);
        break;
      case 'beamCharge':
        // Rising warble as the tractor beam spins up.
        this._tone(180, 0.7, 'sawtooth', 0.1, null, 900);
        this._tone(362, 0.7, 'sawtooth', 0.06, null, 1804);
        break;
      case 'beamOn':
        // Full beam hum: two detuned squares held briefly.
        this._tone(95, 0.9, 'square', 0.1);
        this._tone(99, 0.9, 'square', 0.1);
        this._tone(1500, 0.5, 'triangle', 0.05, null, 500);
        break;
      case 'captured':
        // Descending sweep as the fighter is pulled in.
        this._tone(1200, 0.8, 'sawtooth', 0.16, null, 90);
        break;
      case 'docked':
        // Low-confirm thud (enemy took the fighter home).
        this._tone(180, 0.25, 'square', 0.22, null, 70);
        this._noise(0.15, 0.12, 700, 150);
        break;
      case 'rescue':
        // Triumphant rising arpeggio for the dual fighter.
        this._seq([note('C5'), note('E5'), note('G5'), note('C6'), note('E6')], 'triangle', 0.14, 85, 0.3);
        break;
      case 'dive':
        // Whoosh as an enemy swoops past.
        this._noise(0.28, 0.1, 2600, 500);
        this._tone(500, 0.25, 'sawtooth', 0.07, null, 160);
        break;
      case 'bomb':
        this._tone(300, 0.08, 'square', 0.1, null, 90);
        break;
      case 'stage':
        // Stage-start fanfare.
        this._seq([note('C4'), note('G4'), note('C5')], 'square', 0.13, 110, 0.2);
        break;
      case 'clear':
        // Stage-clear jingle.
        this._seq([note('C5'), note('E5'), note('G5'), note('C6'), note('G5'), note('C6')], 'triangle', 0.15, 100, 0.3);
        break;
      case 'over':
        // Game over: slow descending minor phrase.
        this._seq([note('E4'), note('C4'), note('A3'), note('F3')], 'sawtooth', 0.3, 210, 0.18);
        break;
      case 'extra':
        // Extra fighter chime.
        this._seq([note('E5'), note('B5'), note('G6')], 'triangle', 0.12, 90, 0.28);
        break;
      case 'bonus':
        // Challenge-stage group bonus.
        this._seq([note('G5'), note('C6')], 'triangle', 0.11, 95, 0.26);
        break;
      case 'perfect':
        // Perfect challenge: big sparkle run.
        this._seq([note('C5'), note('D5'), note('E5'), note('G5'), note('A5'), note('C6'), note('E6'), note('G6')], 'triangle', 0.12, 75, 0.3);
        this._noise(0.5, 0.08, 6000, 10000);
        break;
      case 'click':
        this._tone(990, 0.05, 'square', 0.14);
        break;
      default:
        break;
    }
  };

  GalaAudio.prototype.startMusic = function () {
    if (!this.ctx || this._timer || this._paused) return;
    this._step = 0;
    this._nextTime = this.ctx.currentTime + 0.12;
    var self = this;
    this._timer = setInterval(function () { self._schedule(); }, 90);
  };

  GalaAudio.prototype.stopMusic = function () {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  };

  // Freeze the whole audio engine: stop the scheduler and suspend the
  // context so no music or SFX can play while the game is paused.
  GalaAudio.prototype.pause = function () {
    this._paused = true;
    this.stopMusic();
    if (this.ctx && this.ctx.state === 'running') {
      try {
        var p = this.ctx.suspend();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      } catch (e) {}
    }
  };

  // Unfreeze: resume the context, then restart the music loop if enabled.
  GalaAudio.prototype.resume = function () {
    this._paused = false;
    var self = this;
    if (!this.ctx) return;
    var start = function () {
      if (!self._paused && self.musicOn) self.startMusic();
    };
    try {
      var p = this.ctx.resume();
      if (p && typeof p.then === 'function') {
        p.then(start).catch(start);
      } else {
        start();
      }
    } catch (e) { start(); }
  };

  // Ambient drone scheduler: slow sine bass pulse per bar, sparse triangle
  // pings, and a very soft noise "air" bed. Deliberately quiet and slow.
  GalaAudio.prototype._schedule = function () {
    if (!this.ctx || !this.musicOn) return;
    var ctx = this.ctx;
    var stepDur = 60 / BPM / 4; // 16th at 92 BPM
    var loopSteps = STEPS_PER_BAR * BARS.length;
    while (this._nextTime < ctx.currentTime + 0.28) {
      var i = this._step % loopSteps;
      var bar = BARS[Math.floor(i / STEPS_PER_BAR)];
      var stepInBar = i % STEPS_PER_BAR;
      var t = this._nextTime;
      // bass pulse on the bar downbeat and the halfway point
      if (stepInBar === 0 || stepInBar === 8) {
        var bsc = ctx.createOscillator();
        var bg = ctx.createGain();
        bsc.type = 'sine';
        bsc.frequency.setValueAtTime(note(bar.bass), t);
        bg.gain.setValueAtTime(0.0001, t);
        bg.gain.linearRampToValueAtTime(stepInBar === 0 ? 0.5 : 0.3, t + 0.06);
        bg.gain.exponentialRampToValueAtTime(0.001, t + stepDur * 7);
        bsc.connect(bg); bg.connect(this.musicGain);
        bsc.start(t); bsc.stop(t + stepDur * 7.2);
      }
      // sparse pings
      for (var k = 0; k < bar.pings.length; k++) {
        if (bar.pings[k][1] === stepInBar) {
          var p = ctx.createOscillator();
          var pg = ctx.createGain();
          p.type = 'triangle';
          p.frequency.setValueAtTime(note(bar.pings[k][0]), t);
          pg.gain.setValueAtTime(0.0001, t);
          pg.gain.exponentialRampToValueAtTime(0.32, t + 0.03);
          pg.gain.exponentialRampToValueAtTime(0.001, t + stepDur * 3.4);
          p.connect(pg); pg.connect(this.musicGain);
          p.start(t); p.stop(t + stepDur * 3.6);
        }
      }
      this._nextTime += stepDur;
      this._step += 1;
    }
  };

  return GalaAudio;
});