'use strict';
/* Scrap Storm: sound engine and every sound that is not a gun or a movement noise. All synthesized with WebAudio.
   No sound is built while you play: every one-shot is rendered to a buffer while the title screen is up (see "bake
   ahead" below), so a play is one buffer source and one gain. The start buttons wait for that, 6 s at most.
   Nodes are made and wired in idle time too (see "ready ahead"): creating or connecting a node can wait on the audio
   thread for tens of milliseconds on a busy machine, so a play should only have to set a gain and call start().
   After the soft clipper: fade (hidden tab) -> volume (SS.settings.volume) -> speakers.
   Signal path, two buses that meet at a soft clipper (the brick wall: nothing ever leaves above 0.98):
     world:  voice -> sfxGain -> master -> highpass -> compressor -> trim -> worldDuck -> soft clip -> speakers
             voice -> send -> reverb -> sfxGain          music -> musicGain -> musicDuck -> master
     guns:   voice -> gunGain -> limiter (only catches stacks) -> soft clip     (no squeeze: a gun keeps its attack)
             voice -> send -> space (three slap-backs off the containers and a short dark tail) -> gunGain
             (hands and mechanisms go in through handGain, +2.3 dB, so every click is heard beside the shots)
   Your own shot pushes the world bus down 3.5 to 5 dB for 150 ms. Guns, hands, blasts and hit feedback are on the gun bus.
   Other files add sounds with A.define / A.defineLoop and the helpers A.tone / A.noise / A.fm / A.metal / A.thump. */
(function () {
  const SS = window.SS;
  const A = SS.audio = { ctx: null, last: {}, offline: false, mood: 'menu', stats: { played: 0, dropped: 0, peakVoices: 0, ready: 0, wired: 0, built: 0 } };

  /* own random numbers: sound must never disturb the game's Math.random */
  let seed = 0x2F6E2B1;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const rr = (a, b) => a + (b - a) * rnd();
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  A.rand = rr;
  const set = (words) => words.split(' ').reduce((o, w) => (o[w] = 1, o), {});

  const MAX_VOICES = 24, PER_NAME = 4;
  const LIMIT_DB = 0, GUN_LEVEL = 0.95, HAND_LEVEL = 1.3;   // the gun bus: where its limiter takes hold, and its fader
  let worldDuck = null, spaceIn = null;
  let voices = [], VOICE = null, verbIn = null, musicDuck = null, watchdog = null, driveCurves = {};
  const LOOPS = {};
  const DIP = { until: 0, amt: 0, dread: 0 };

  /* ---------------------------------------------------------------- engine */
  function makeNoise(ctx, secs, brown) {
    const n = Math.floor(ctx.sampleRate * secs), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = rnd() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = clamp(last * 3.5, -1, 1); } else d[i] = w;
    }
    return buf;
  }

  /* a small scrapyard echo: 1 second of darkening noise after a short pre-delay */
  function makeImpulse(ctx) {
    const sr = ctx.sampleRate, n = Math.floor(sr * 1.0), pre = Math.floor(sr * 0.014), buf = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = pre; i < n; i++) {
        const t = (i - pre) / (n - pre);
        lp += (rnd() * 2 - 1 - lp) * (0.75 - 0.6 * t);
        d[i] = lp * Math.pow(1 - t, 3);
      }
      for (let k = 0; k < 4; k++) d[pre + Math.floor(sr * (0.011 + 0.019 * k + 0.007 * ch))] += 0.6 / (k + 1);
    }
    return buf;
  }

  /* the space a shot is fired in: three slap-backs off the containers, a little different left and right, then a short
     dark tail out of doors. One stereo impulse, made once; a play only pays for its send. */
  const SLAPS = [[[0.023, 0.34], [0.044, 0.22], [0.061, 0.15]], [[0.029, 0.3], [0.051, 0.23], [0.069, 0.13]]];
  const TAIL = { secs: 0.85, tau: 0.2, pre: 0.035, gain: 0.42 };
  function makeSpace(ctx) {
    const sr = ctx.sampleRate, n = Math.floor(sr * TAIL.secs), pre = Math.floor(sr * TAIL.pre), buf = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0, lp2 = 0, energy = 0;
      for (let i = pre; i < n; i++) {
        const t = (i - pre) / sr, a = 0.06 + 0.2 * Math.exp(-t / 0.12);       // darker as it goes: about 4 kHz down to 500 Hz
        lp += a * (rnd() * 2 - 1 - lp); lp2 += a * (lp - lp2);
        const fade = Math.min(1, t / 0.03) * Math.min(1, (n - i) / (sr * 0.12));
        d[i] = lp2 * Math.exp(-t / TAIL.tau) * fade;
        energy += d[i] * d[i];
      }
      const k = TAIL.gain / Math.sqrt(energy || 1);                            // the tail's level does not depend on the dice
      for (let i = pre; i < n; i++) d[i] *= k;
      for (const [at, g] of SLAPS[ch]) {                                        // each slap smeared over a few samples: off steel, not a mirror
        const j = Math.floor(sr * at);
        for (let m = 0; m < 9; m++) d[j + m] += g * [0.3, 0.26, 0.17, 0.1, 0.07, 0.04, 0.03, 0.02, 0.01][m];
      }
    }
    return buf;
  }

  /* transparent up to 0.7, then bends over and never passes 0.98. The input is halved first, so 2.0 still fits. */
  function clipCurve() {
    const n = 2049, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = (i / (n - 1) * 2 - 1) * 2, a = Math.abs(v);
      c[i] = a <= 0.7 ? v : Math.sign(v) * (0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
    }
    return c;
  }

  /* build the whole graph on a context (the live one, or an OfflineAudioContext for tests) */
  A.setup = function (ctx) {
    A.ctx = ctx;
    A.offline = typeof ctx.startRendering === 'function';
    A.last = {}; voices = []; VOICE = null; driveCurves = {}; sends = {}; spaceSends = {};
    armed = new Map(); armedCount = 0; toArm.length = 0; trash.length = 0; spares.length = 0;
    DIP.until = 0; DIP.amt = 0; DIP.dread = 0;
    for (const k in LOOPS) { LOOPS[k].live = null; LOOPS[k].gain = null; LOOPS[k].on = false; }

    A.master = ctx.createGain(); A.master.gain.value = 0.9;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 28; hp.Q.value = 0.5;
    const comp = A.comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 5; comp.attack.value = 0.002; comp.release.value = 0.18;
    const trim = ctx.createGain(); trim.gain.value = 0.62;            // takes back the compressor's automatic make-up gain
    const half = ctx.createGain(); half.gain.value = 0.5;
    const clip = ctx.createWaveShaper(); clip.curve = clipCurve();
    const duck = worldDuck = ctx.createGain();
    const fade = A.fadeGain = ctx.createGain(), vol = A.volGain = ctx.createGain();
    A.master.connect(hp); hp.connect(comp); comp.connect(trim); trim.connect(duck); duck.connect(half); half.connect(clip);
    clip.connect(fade); fade.connect(vol); vol.connect(ctx.destination);
    volNow = volumeGain(); vol.gain.value = volNow;

    /* the gun bus: no fast compressor. The limiter sits above a single shot and only takes hold when shots pile up. */
    A.gunGain = ctx.createGain();
    const lim = A.limiter = ctx.createDynamicsCompressor();
    lim.threshold.value = LIMIT_DB; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.09;
    const unmake = ctx.createGain();                  // takes back exactly the make-up gain WebAudio adds by itself
    unmake.gain.value = Math.pow(Math.pow(10, LIMIT_DB * (1 - 1 / 20) / 20), 0.6);
    A.gunGain.gain.value = GUN_LEVEL; A.gunGain.connect(lim); lim.connect(unmake); unmake.connect(half);

    A.handGain = ctx.createGain(); A.handGain.gain.value = HAND_LEVEL; A.handGain.connect(A.gunGain);   // hands sit up against the shots

    spaceIn = ctx.createGain();
    const space = ctx.createConvolver(); space.normalize = false; space.buffer = makeSpace(ctx);
    spaceIn.connect(space); space.connect(A.gunGain);

    A.sfxGain = ctx.createGain(); A.sfxGain.connect(A.master);
    A.musicGain = ctx.createGain(); A.musicGain.connect(musicDuck = ctx.createGain()); musicDuck.connect(A.master);

    verbIn = ctx.createGain();
    const verb = ctx.createConvolver(); verb.buffer = makeImpulse(ctx);
    const back = ctx.createGain(); back.gain.value = 0.9;
    verbIn.connect(verb); verb.connect(back); back.connect(A.sfxGain);

    A.noiseBuf = makeNoise(ctx, 2, false);
    A.brownBuf = makeNoise(ctx, 3, true);
    A.applySettings();
    if (!A.offline) { keepSpares(ctx); warmArm(); }
  };

  function wake() {
    const c = A.ctx;
    if (c && !A.offline && c.state !== 'running' && c.state !== 'closed') { const p = c.resume(); if (p && p.catch) p.catch(() => {}); }
  }

  /* call from any user gesture, as often as you like. Passing a context (tests) rebuilds the engine on it. */
  A.init = function (context) {
    if (context && context.createGain) { A.setup(context); return; }
    if (A.ctx && A.ctx.state !== 'closed') { wake(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      let ctx;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { ctx = new AC(); }
      A.setup(ctx);
      wake();
      /* iOS only unlocks a context when something starts inside the gesture */
      const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate); s.connect(ctx.destination); s.start(0);
      startLoops();
    } catch (e) { A.ctx = null; }
  };

  /* SS.settings.volume (0..1, the Options screen's). Missing means full, as before. Squared, so half way on the slider
     sounds about half as loud. */
  let volNow = 1;
  function volumeGain() {
    const v = SS.settings && SS.settings.volume;
    return typeof v === 'number' && v === v ? Math.pow(clamp(v, 0, 1), 2) : 1;
  }
  function applyVolume() {
    const want = volumeGain();
    if (want === volNow || !A.ctx || !A.volGain) return;
    volNow = want;
    const g = A.volGain.gain, now = A.ctx.currentTime;
    g.cancelScheduledValues(now); g.setTargetAtTime(want, now, 0.015);
  }
  if (SS.on) SS.on('settings', (key) => { if (key === 'volume') applyVolume(); else if (key === 'sound' || key === 'music' || key === undefined) A.applySettings(); });

  A.applySettings = function () {
    if (!A.ctx) return;
    applyVolume();
    A.sfxGain.gain.value = SS.settings.sound ? 1 : 0;
    A.gunGain.gain.value = SS.settings.sound ? GUN_LEVEL : 0;
    A.musicGain.gain.value = SS.settings.music ? (A.ducked ? 0.08 : 0.3) : 0;
  };
  A.duck = function (on) { A.ducked = on; A.applySettings(); };

  /* push the music down for a moment so a big sound can be heard */
  function musicLevel() { return 1 - 0.35 * DIP.dread; }
  A.dip = function (amount, secs) {
    if (!musicDuck) return;
    const now = A.ctx.currentTime, g = musicDuck.gain;
    if (now < DIP.until && amount < DIP.amt) return;
    DIP.amt = amount; DIP.until = now + secs;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(musicLevel() * (1 - amount), now, 0.02);
    g.setTargetAtTime(musicLevel(), now + secs, 0.3);
  };

  /* ---------------------------------------------------------------- helpers */
  function when(delay, dur) {
    const t = A.ctx.currentTime + (delay || 0);
    if (VOICE) { const e = t + dur; if (!VOICE.timed || e > VOICE.end) VOICE.end = e; VOICE.timed = true; }
    return t;
  }
  const output = (dest) => dest || (VOICE ? VOICE.out : A.sfxGain);

  function env(param, t, peak, attack, dur) {
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(attack, dur * 0.6));
    param.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  function tone(type, f0, f1, dur, gain, delay, dest, attack) {
    const ctx = A.ctx, t = when(delay, dur);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(10, f0), t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    env(g.gain, t, gain, attack || 0.008, dur);
    o.connect(g); g.connect(output(dest));
    o.start(t); o.stop(t + dur + 0.03);
    return { osc: o, gain: g };
  }

  function noise(dur, gain, f0, f1, q, delay, type, dest, attack) {
    const ctx = A.ctx, t = when(delay, dur);
    const s = ctx.createBufferSource(); s.buffer = A.noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type || 'bandpass'; f.Q.value = q || 1;
    f.frequency.setValueAtTime(Math.max(30, f0), t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = ctx.createGain();
    if (attack) env(g.gain, t, gain, attack, dur);
    else { g.gain.setValueAtTime(Math.max(0.0002, gain), t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); }
    s.connect(f); f.connect(g); g.connect(output(dest));
    s.start(t, rnd() * 1.5); s.stop(t + dur + 0.03);
    return { src: s, filter: f, gain: g };
  }

  /* FM: carrier gliding c0 -> c1, modulator at carrier * ratio, modulation index i0 -> i1. Metal, electricity, growls. */
  function fm(c0, c1, ratio, i0, i1, dur, gain, delay, dest, type, attack) {
    const ctx = A.ctx, t = when(delay, dur);
    const c = ctx.createOscillator(), m = ctx.createOscillator(), mg = ctx.createGain(), g = ctx.createGain();
    c.type = type || 'sine';
    c.frequency.setValueAtTime(c0, t); c.frequency.exponentialRampToValueAtTime(Math.max(20, c1), t + dur);
    m.frequency.setValueAtTime(c0 * ratio, t); m.frequency.exponentialRampToValueAtTime(Math.max(1, c1 * ratio), t + dur);
    mg.gain.setValueAtTime(Math.max(0.01, i0 * c0 * ratio), t); mg.gain.exponentialRampToValueAtTime(Math.max(0.01, i1 * c1 * ratio), t + dur);
    env(g.gain, t, gain, attack || 0.006, dur);
    m.connect(mg); mg.connect(c.frequency); c.connect(g); g.connect(output(dest));
    m.start(t); c.start(t); m.stop(t + dur + 0.03); c.stop(t + dur + 0.03);
    return { carrier: c, mod: m, gain: g };
  }

  /* a struck piece of metal: several partials, the higher ones quieter and shorter */
  function metal(freqs, dur, gain, delay, dest, type) {
    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i] * rr(0.985, 1.015);
      tone(type || 'sine', f, f * 0.995, dur * (1 - i * 0.14), gain / (1 + i * 0.55), delay, dest, 0.002);
    }
  }

  /* a waveshaper in front of dest: adds harmonics, so low hits can be heard on phone speakers */
  function drive(dest, amount) {
    const ctx = A.ctx, k = amount || 3;
    let curve = driveCurves[k];
    if (!curve) {
      curve = driveCurves[k] = new Float32Array(1025);
      for (let i = 0; i < 1025; i++) curve[i] = Math.tanh((i / 512 - 1) * k) / Math.tanh(k);
    }
    const w = ctx.createWaveShaper(); w.curve = curve; w.connect(output(dest));
    return w;
  }

  /* a heavy low hit: driven sine dropping f0 -> f1 */
  function thump(f0, f1, dur, gain, delay, dest) {
    const level = A.ctx.createGain(); level.gain.value = gain; level.connect(output(dest));
    tone('sine', f0, f1, dur, 0.9, delay, drive(level, 2.5), 0.004);
  }

  function notes(type, freqs, step, dur, gain, delay, dest) {
    for (let i = 0; i < freqs.length; i++) if (freqs[i]) tone(type, freqs[i], freqs[i], dur, gain, (delay || 0) + i * step, dest);
  }
  /* small bits of debris: short random clicks spread over `span` seconds */
  function debris(count, span, gain, lo, hi, delay, dest) {
    for (let i = 0; i < count; i++) {
      const f = rr(lo, hi);
      noise(rr(0.012, 0.035), gain * rr(0.4, 1), f, f * 0.6, 5, (delay || 0) + (i + rnd()) * span / count, 'bandpass', dest);
    }
  }
  /* a detuned pair through a lowpass: the brassy voice used for horns and engines */
  function brass(f0, f1, dur, gain, delay, cut0, cut1, attack, dest) {
    const ctx = A.ctx, t = when(delay, dur);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(cut0, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, cut1), t + dur);
    f.connect(output(dest));
    tone('sawtooth', f0, f1, dur, gain, delay, f, attack || 0.03);
    tone('sawtooth', f0 * 1.008, f1 * 1.008, dur, gain * 0.8, delay, f, attack || 0.03);
  }

  A.tone = tone; A.noise = noise; A.fm = fm; A.metal = metal; A.thump = thump; A.drive = drive;
  A.notes = notes; A.debris = debris; A.env = env;

  /* ---------------------------------------------------------------- the sounds. Each gets v (0..1.5) and scales by it. */
  let ringN = 0, ringT = -9;
  function ringStep(now) { ringN = now - ringT < 4 ? Math.min(7, ringN + 1) : 0; ringT = now; return ringN; }
  const SFX = {
    /* --- feedback --- */
    hit(v) { const k = rr(0.95, 1.06); noise(0.009, 0.42 * v, 6200, 4800, 0.8, 0); tone('square', 2300 * k, 1300 * k, 0.032, 0.1 * v, 0, null, 0.0004); tone('sine', 3450 * k, 3300 * k, 0.045, 0.06 * v, 0, null, 0.0004); },
    crit(v) { noise(0.02, 0.3 * v, 7000, 5000, 1, 0, 'highpass'); metal([2093, 3136, 4699], 0.16, 0.16 * v); tone('sine', 1568, 2637, 0.07, 0.11 * v, 0.02); },
    armor_tink(v) {
      const d = A.ctx.createBiquadFilter(); d.type = 'lowpass'; d.frequency.value = 1700; d.connect(output());
      const k = rr(0.94, 1.05);
      metal([415 * k, 688 * k, 1130 * k], 0.11, 0.3 * v, 0, d, 'triangle');
      noise(0.035, 0.22 * v, 900, 500, 3, 0, 'bandpass', d);
    },
    kill(v) {
      noise(0.012, 0.5 * v, 5600, 4200, 0.7, 0);                       // the snap that says it is done, then the wreck
      metal([2489, 3729, 5274], 0.09, 0.12 * v, 0.004);
      noise(0.2, 0.42 * v, 4200, 320, 0.8, 0, 'lowpass');
      thump(200, 62, 0.15, 0.27 * v);
      debris(5, 0.2, 0.3 * v, 1800, 5200, 0.04);
      tone('square', 520, 130, 0.14, 0.07 * v);
      metal([1319, 1976], 0.22, 0.1 * v, 0.075);
    },
    hurt(v) {
      thump(150, 55, 0.18, 0.4 * v);
      brass(233 * rr(0.95, 1.05), 90, 0.22, 0.2 * v, 0, 1800, 300, 0.008);
      noise(0.09, 0.3 * v, 1500, 400, 1, 0); noise(0.13, 0.4 * v, 750, 330, 1.1, 0);
    },

    /* --- pickups and upgrades --- */
    pickup(v) { notes('sine', [988, 1480], 0.06, 0.1, 0.18 * v); notes('triangle', [1976, 2960], 0.06, 0.07, 0.04 * v); },
    heal(v) { notes('sine', [523, 659, 784, 1047], 0.07, 0.22, 0.15 * v); noise(0.4, 0.05 * v, 3000, 6500, 2, 0, 'bandpass', null, 0.18); },
    power(v) {
      notes('square', [330, 415, 523, 659, 831], 0.055, 0.1, 0.085 * v);
      brass(165, 330, 0.45, 0.09 * v, 0, 500, 4000, 0.1);
      tone('sine', 1319, 1319, 0.3, 0.1 * v, 0.28);
    },
    upgrade(v) {
      for (let i = 0; i < 4; i++) { noise(0.022, 0.26 * v, 2600 + i * 500, 1800, 4, i * 0.065); tone('square', 300 + i * 90, 260 + i * 90, 0.03, 0.06 * v, i * 0.065); }
      metal([784, 1175, 1568], 0.5, 0.13 * v, 0.28);
      notes('triangle', [523, 784, 1047], 0.06, 0.35, 0.11 * v, 0.28);
      thump(160, 80, 0.14, 0.22 * v, 0.27);
    },
    kit(v) {
      noise(0.03, 0.34 * v, 1700, 1200, 3, 0); noise(0.04, 0.3 * v, 2800, 2000, 3, 0.085);
      metal([622, 933], 0.12, 0.13 * v, 0.085, null, 'triangle');
      notes('sine', [880, 1319], 0.075, 0.18, 0.13 * v, 0.16);
    },

    /* --- run of the game --- */
    wave(v) {
      brass(294, 294, 0.2, 0.13 * v, 0, 700, 3000); brass(440, 440, 0.45, 0.13 * v, 0.18, 900, 3500);
      brass(147, 147, 0.62, 0.07 * v, 0, 400, 900);
      noise(0.4, 0.09 * v, 500, 4000, 1.2, 0, 'bandpass', null, 0.3); thump(130, 60, 0.2, 0.25 * v, 0.18);
    },
    clear(v) {
      notes('triangle', [523, 659, 784], 0.1, 0.18, 0.2 * v);
      notes('triangle', [1047, 784, 659], 0, 0.55, 0.11 * v, 0.3); notes('sine', [2093], 0, 0.4, 0.05 * v, 0.3);
    },
    boss(v) {
      brass(73, 69, 1.3, 0.2 * v, 0, 250, 1600, 0.2); brass(110, 104, 1.3, 0.11 * v, 0, 250, 1800, 0.25);
      brass(155, 147, 0.9, 0.09 * v, 0.35, 400, 2000, 0.2); brass(220, 207, 1.1, 0.09 * v, 0.05, 350, 1900, 0.2);
      thump(100, 35, 0.6, 0.45 * v); noise(0.9, 0.16 * v, 700, 90, 0.8, 0, 'lowpass');
    },
    over(v) {
      notes('triangle', [392, 311, 262], 0.26, 0.4, 0.2 * v); brass(196, 65, 1.4, 0.1 * v, 0.55, 1200, 120, 0.1);
      thump(90, 30, 0.7, 0.35 * v, 0.78);
    },
    objective(v) { metal([988, 1976], 0.18, 0.13 * v); metal([1319, 2637], 0.34, 0.13 * v, 0.12); noise(0.015, 0.15 * v, 4000, 3000, 2, 0); },
    checkpoint(v) { metal([880, 1760, 2640], 0.14, 0.15 * v); metal([1319, 2637, 3951], 0.34, 0.15 * v, 0.085); },
    run_start(v) {
      notes('square', [587, 587], 0.13, 0.08, 0.09 * v); tone('square', 1175, 1175, 0.24, 0.1 * v, 0.26);
      noise(0.35, 0.1 * v, 600, 5000, 1.5, 0.26, 'bandpass', null, 0.08);
    },
    run_done(v) {
      notes('square', [392, 523, 659], 0.085, 0.11, 0.08 * v);
      notes('triangle', [784, 988, 1319], 0, 0.6, 0.11 * v, 0.26); brass(196, 196, 0.6, 0.08 * v, 0.26, 600, 1500);
      noise(0.5, 0.06 * v, 7000, 9000, 1, 0.26, 'highpass', null, 0.05);
    },
    medal(v) {
      [1047, 1319, 1568, 2093].forEach((f, i) => metal([f, f * 2.01], 0.45, 0.11 * v, i * 0.095));
      noise(0.6, 0.04 * v, 8000, 9500, 3, 0.2, 'bandpass', null, 0.2);
    },
    gate_open(v) {
      noise(0.05, 0.3 * v, 1500, 700, 2, 0);
      brass(55, 110, 0.75, 0.13 * v, 0.03, 500, 1400, 0.15);
      for (let i = 0; i < 9; i++) noise(0.02, 0.16 * v, 2200, 1500, 4, 0.06 + i * 0.075);
      metal([233, 377, 610, 988], 0.4, 0.16 * v, 0.76); thump(120, 55, 0.22, 0.3 * v, 0.76);
    },
    gate_close(v) {
      brass(120, 55, 0.4, 0.12 * v, 0, 1200, 300);
      thump(130, 35, 0.45, 0.55 * v, 0.38); metal([196, 313, 521, 857], 0.6, 0.26 * v, 0.38); noise(0.3, 0.3 * v, 2000, 150, 0.8, 0.38, 'lowpass'); noise(0.2, 0.3 * v, 700, 300, 1, 0.38);
    },
    breaker(v) {
      noise(0.03, 0.4 * v, 2500, 1500, 2, 0); thump(170, 70, 0.12, 0.3 * v, 0.05); metal([466, 741], 0.14, 0.12 * v, 0.05, null, 'triangle');
      fm(60, 120, 2, 1.5, 3, 0.42, 0.1 * v, 0.08, null, 'square', 0.1); tone('sine', 400, 1600, 0.36, 0.07 * v, 0.1, null, 0.2);
    },
    barrel(v) {            /* a spit of fuse, then an oil drum going up */
      noise(0.09, 0.14 * v, 6000, 8000, 2, 0, 'highpass');
      metal([172, 287, 449, 683], 0.55, 0.22 * v, 0.07, null, 'triangle');
      noise(0.6, 0.7 * v, 2600, 90, 0.7, 0.07, 'lowpass'); thump(140, 36, 0.5, 0.55 * v, 0.07); debris(6, 0.35, 0.22 * v, 900, 3500, 0.18);
    },
    barrel_fuse(v) {
      noise(0.7, 0.34 * v, 3000, 5500, 1.2, 0, 'bandpass', null, 0.25);
      for (let i = 0; i < 5; i++) tone('square', 1100 + i * 180, 1100 + i * 180, 0.035, 0.07 * v, i * (0.17 - i * 0.012));
    },
    explode(v) {
      noise(0.85, 0.75 * v, 5000, 70, 0.6, 0, 'lowpass'); noise(0.06, 0.35 * v, 3000, 1500, 0.7, 0);
      thump(130, 30, 0.6, 0.6 * v); debris(9, 0.55, 0.2 * v, 700, 4000, 0.1);
    },
    crate(v) {
      tone('triangle', 260 * rr(0.9, 1.1), 110, 0.09, 0.3 * v, 0, null, 0.002);
      noise(0.07, 0.45 * v, 1400, 600, 1.2, 0); noise(0.18, 0.2 * v, 3200, 900, 0.8, 0.015);
      debris(7, 0.24, 0.3 * v, 600, 2600, 0.04);
    },
    pad(v) {
      fm(170, 700, 0.5, 2.5, 0.2, 0.3, 0.2 * v, 0); tone('triangle', 110, 440, 0.18, 0.22 * v);
      noise(0.45, 0.2 * v, 500, 3500, 1.3, 0.04, 'bandpass', null, 0.12);
    },
    ring(v) {              /* each ring in a quick row rings a step higher */
      const step = VOICE && VOICE.bake !== undefined ? VOICE.bake : ringStep(A.ctx.currentTime);
      const k = Math.pow(2, [0, 2, 4, 7, 9, 12, 14, 16][step] / 12);
      metal([1047 * k, 1568 * k], 0.38, 0.15 * v); tone('sine', 2093 * k, 2093 * k, 0.2, 0.05 * v, 0.06);
      noise(0.28, 0.12 * v, 1500, 6000, 2, 0, 'bandpass', null, 0.1);
    },

    /* --- co-op and menus --- */
    revive(v) {
      tone('sine', 220, 880, 0.55, 0.13 * v, 0, null, 0.2); notes('triangle', [440, 554, 659, 880], 0.09, 0.3, 0.13 * v, 0.12);
      noise(0.6, 0.06 * v, 800, 6000, 2, 0, 'bandpass', null, 0.35);
    },
    mate_down(v) { notes('square', [659, 494], 0.17, 0.16, 0.1 * v); tone('sawtooth', 247, 110, 0.4, 0.11 * v, 0.34); },
    mate_join(v) { tone('sine', 300, 900, 0.06, 0.18 * v); notes('triangle', [659, 988], 0.09, 0.2, 0.17 * v, 0.07); },
    ui(v) { tone('sine', 1250, 900, 0.035, 0.14 * v, 0, null, 0.002); noise(0.012, 0.1 * v, 4500, 3500, 2, 0); },
    spawn(v) { fm(180, 720, 1.5, 2, 0.3, 0.3, 0.09 * v, 0, null, 'sine', 0.12); noise(0.3, 0.05 * v, 900, 4000, 3, 0, 'bandpass', null, 0.2); },

    /* --- robots --- */
    slam(v) {
      noise(0.35, 0.55 * v, 1100, 70, 0.7, 0, 'lowpass'); thump(120, 34, 0.35, 0.55 * v);
      debris(5, 0.25, 0.2 * v, 500, 2200, 0.06); noise(0.2, 0.75 * v, 650, 260, 0.9, 0); tone('triangle', 300, 90, 0.18, 0.3 * v); metal([147, 233], 0.3, 0.1 * v, 0.01, null, 'triangle');
    },
    zap(v) { const k = rr(0.9, 1.1); fm(900 * k, 260 * k, 1.41, 5, 1, 0.16, 0.09 * v, 0, null, 'square'); noise(0.06, 0.1 * v, 5000, 2500, 3, 0); },
    bot_charge(v) { fm(120, 760, 2.01, 3, 1, 0.6, 0.11 * v, 0, null, 'sine', 0.35); noise(0.6, 0.07 * v, 700, 5000, 4, 0, 'bandpass', null, 0.45); },
    bot_shot(v) { tone('square', 620, 170, 0.12, 0.09 * v); fm(1200, 400, 0.5, 3, 0.5, 0.1, 0.09 * v); noise(0.04, 0.14 * v, 2500, 1200, 1, 0); },
    bot_leap(v) { tone('sawtooth', 220, 640, 0.14, 0.07 * v); noise(0.18, 0.16 * v, 700, 2600, 2, 0, 'bandpass', null, 0.07); },
    bot_bite(v) { noise(0.04, 0.34 * v, 2600, 1400, 3, 0); noise(0.035, 0.3 * v, 1900, 1000, 3, 0.055); metal([740, 1180], 0.09, 0.1 * v, 0.055, null, 'triangle'); },
    bot_dive(v) { fm(1100, 330, 0.25, 4, 2, 0.5, 0.1 * v, 0, null, 'triangle', 0.15); noise(0.5, 0.11 * v, 3000, 700, 2, 0, 'bandpass', null, 0.3); },
    bot_whir(v) { fm(420, 470, 0.11, 6, 6, 0.3, 0.05 * v, 0, null, 'triangle', 0.1); },
    bot_step(v) { noise(0.035, 0.34 * v, 1100 * rr(0.8, 1.2), 700, 3, 0); },
    bot_windup(v) { brass(70, 180, 0.6, 0.13 * v, 0, 250, 1600, 0.35); for (let i = 0; i < 6; i++) noise(0.018, 0.13 * v, 1600, 1100, 5, i * (0.11 - i * 0.009)); },
    bot_alert(v) { notes('square', [740, 988], 0.07, 0.055, 0.07 * v); fm(500, 900, 3.1, 1.5, 0.3, 0.12, 0.06 * v, 0.14); },
    bot_die(v) { noise(0.2, 0.3 * v, 2800, 300, 0.9, 0, 'lowpass'); fm(600, 70, 1.7, 3, 6, 0.28, 0.11 * v, 0, null, 'square'); debris(4, 0.18, 0.2 * v, 1500, 4500, 0.05); },
    bot_armor(v) { metal([196, 317, 533], 0.3, 0.19 * v, 0, null, 'triangle'); noise(0.08, 0.22 * v, 1200, 400, 1, 0); },

    /* --- the Junk King --- */
    boss_step(v) {         /* vol carries the distance: far steps are a dull thud, near ones add metal and rattling junk */
      const near = clamp(v, 0, 1);
      thump(74, 30, 0.42, 0.4 * v);
      thump(165, 62, 0.17, 0.3 * v);                    // these two are the part small speakers can play
      noise(0.14, 0.95 * v, 430, 210, 1.2, 0); tone('triangle', 270, 95, 0.15, 0.36 * v, 0, null, 0.004);
      noise(0.26, 0.45 * v, 260 + 1500 * near * near, 70, 0.8, 0, 'lowpass');
      if (near > 0.3) { debris(5, 0.25, 0.16 * v * near, 900, 2800, 0.05); metal([131, 209, 353], 0.3, 0.11 * v * near, 0.015, null, 'triangle'); }
    },
    boss_roar(v) {
      growl(92, 58, 1.7, 0.4 * v, 0, 380, 950, 260);
      brass(46, 36, 1.7, 0.16 * v, 0, 200, 500, 0.12);
      fm(310, 140, 2.76, 2, 5, 1.3, 0.07 * v, 0.12, null, 'sine', 0.3);
      noise(1.5, 0.19 * v, 1400, 300, 1.4, 0.04, 'bandpass', null, 0.3); thump(90, 30, 0.6, 0.4 * v);
    },
    boss_charge(v) {
      brass(48, 175, 0.95, 0.22 * v, 0, 250, 2400, 0.45);
      growl(70, 140, 0.9, 0.17 * v, 0, 300, 700, 1100);
      notes('square', [233, 233, 233], 0.17, 0.11, 0.1 * v); notes('square', [247, 247, 247], 0.17, 0.11, 0.08 * v);
      noise(0.9, 0.2 * v, 900, 5500, 1.2, 0.08, 'bandpass', null, 0.6);
    },
    boss_slam(v) {
      thump(105, 24, 0.9, 0.8 * v); thump(230, 70, 0.25, 0.35 * v);
      noise(1.0, 0.65 * v, 3200, 55, 0.7, 0, 'lowpass'); noise(0.38, 0.8 * v, 850, 220, 0.9, 0);
      metal([98, 163, 271, 449], 0.8, 0.18 * v, 0.01, null, 'triangle'); debris(12, 0.7, 0.22 * v, 600, 3600, 0.08);
    },
    boss_cannon(v) {
      noise(0.05, 0.5 * v, 2400, 1000, 0.7, 0); thump(150, 32, 0.5, 0.65 * v);
      noise(0.24, 0.7 * v, 700, 250, 1, 0); tone('square', 230, 70, 0.2, 0.13 * v);
      noise(0.5, 0.4 * v, 1600, 100, 0.8, 0, 'lowpass'); metal([233, 388], 0.45, 0.13 * v, 0.03, null, 'triangle');
      noise(0.55, 0.11 * v, 3500, 900, 1.5, 0.08, 'bandpass', null, 0.1);
    },
    boss_stagger(v) {
      metal([139, 227, 367, 601, 977], 0.7, 0.24 * v, 0, null, 'triangle'); noise(0.25, 0.35 * v, 2600, 300, 0.8, 0, 'lowpass');
      fm(320, 62, 1.37, 4, 7, 1.05, 0.13 * v, 0.1, null, 'sine', 0.2);       // metal groaning as he folds
      noise(0.9, 0.12 * v, 6000, 1800, 1, 0.25, 'highpass', null, 0.1);      // steam
      thump(100, 26, 0.6, 0.7 * v, 0.72); noise(0.35, 0.3 * v, 800, 70, 0.7, 0.72, 'lowpass'); debris(6, 0.3, 0.17 * v, 800, 3000, 0.76);
    },
    boss_leave(v) {
      growl(80, 40, 1.5, 0.27 * v, 0, 700, 500, 180); brass(55, 33, 1.5, 0.11 * v, 0, 500, 120, 0.2);
      for (let i = 0; i < 3; i++) { thump(80, 32, 0.32, (0.42 - i * 0.12) * v, 1.25 + i * 0.42); noise(0.18, (0.22 - i * 0.06) * v, 420 - i * 110, 70, 0.8, 1.25 + i * 0.42, 'lowpass'); }
    },

    /* --- stand-ins until the gun and movement files define their own --- */
    fire_pistol(v) { noise(0.09, 0.5 * v, 3500, 500, 0.8, 0, 'lowpass'); thump(200, 70, 0.09, 0.28 * v); tone('square', 880, 220, 0.06, 0.06 * v); },
    fire_smg(v) { noise(0.065, 0.36 * v, 4200, 700, 0.8, 0, 'lowpass'); thump(230, 90, 0.06, 0.2 * v); },
    fire_shotgun(v) { noise(0.26, 0.65 * v, 2400, 150, 0.7, 0, 'lowpass'); thump(150, 42, 0.24, 0.45 * v); },
    fire_rail(v) { tone('sawtooth', 200, 2400, 0.1, 0.12 * v); tone('sine', 2400, 120, 0.45, 0.18 * v, 0.08); noise(0.35, 0.2 * v, 6000, 800, 2, 0.08); },
    fire_launcher(v) { thump(170, 50, 0.28, 0.45 * v); noise(0.3, 0.35 * v, 1200, 250, 0.8, 0, 'lowpass'); },
    dry(v) { noise(0.018, 0.3 * v, 3000, 2400, 4, 0); tone('square', 190, 150, 0.035, 0.07 * v); },
    swap(v) { noise(0.03, 0.18 * v, 1800, 1200, 3, 0); noise(0.035, 0.2 * v, 3000, 2200, 3, 0.07); },
    jump(v) { tone('sine', 230, 420, 0.09, 0.08 * v); noise(0.08, 0.08 * v, 900, 1900, 1, 0); },
    land(v) { noise(0.11, 0.3 * v, 420, 90, 0.8, 0, 'lowpass'); thump(110, 60, 0.08, 0.14 * v); },
    dash(v) { noise(0.32, 0.24 * v, 500, 3000, 1.5, 0, 'bandpass', null, 0.08); }
  };
  SFX.empty = SFX.dry; SFX.slide = SFX.dash; SFX.blaster = SFX.fire_pistol; SFX.scatter = SFX.fire_shotgun; SFX.rail = SFX.fire_rail; SFX.boom = SFX.fire_launcher;

  /* a throat of metal: a saw chopped about 30 times a second, pushed through a moving formant and driven */
  function growl(f0, f1, dur, gain, delay, c0, c1, c2) {
    const ctx = A.ctx, t = when(delay, dur);
    const out = ctx.createGain(); env(out.gain, t, gain, 0.14, dur); out.connect(output());
    const d = drive(out, 4);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(c0, t); bp.frequency.linearRampToValueAtTime(c1, t + dur * 0.35); bp.frequency.exponentialRampToValueAtTime(c2, t + dur);
    bp.connect(d);
    const chop = ctx.createGain(); chop.gain.value = 0.9; chop.connect(bp);
    const lfo = ctx.createOscillator(), depth = ctx.createGain();
    lfo.frequency.setValueAtTime(34, t); lfo.frequency.linearRampToValueAtTime(23, t + dur); depth.gain.value = 0.8;
    lfo.connect(depth); depth.connect(chop.gain);
    for (let i = 0; i < 2; i++) {
      const o = ctx.createOscillator(); o.type = i ? 'square' : 'sawtooth';
      o.frequency.setValueAtTime(f0 * (i ? 1.52 : 1), t); o.frequency.exponentialRampToValueAtTime(f1 * (i ? 1.49 : 1), t + dur);
      o.connect(chop); o.start(t); o.stop(t + dur + 0.03);
    }
    lfo.start(t); lfo.stop(t + dur + 0.03);
  }

  /* ---------------------------------------------------------------- the mix: level trim for the sounds above */
  const GAIN = {
    hit: 1.8, armor_tink: 0.75, run_start: 1.9, mate_down: 1.8, mate_join: 1.3, heal: 1.4, power: 1.4, revive: 1.4, medal: 1.25, zap: 1.3,
    swap: 1.8, bot_leap: 2.2, bot_whir: 1.5, bot_alert: 2, bot_charge: 1.6, bot_dive: 1.6, bot_bite: 1.3, bot_windup: 1.4, boss_roar: 1.45,
    boss_leave: 1.3, boss_charge: 1.2, spawn: 1.2
  };

  /* level corrections measured from the rendered sounds: each one's loudest 100 ms was more than 6 dB away from the
     middle of its group (shots, handling, melee, movement, robots, blasts, boss, interface). Very short clicks are
     matched by their peak instead, so bot_step, ui and the tech blips stay under the rest on the 100 ms figure. */
  const TRIM = {
    fire_shotgun: 0.79, fire_launcher: 0.89, dry: 1.78, mag_out: 1.12, low_ammo: 1.19, break_close: 0.89, rocket_load: 0.89, swap: 1.33, inspect: 2.51,
    ads_in: 1.78, ads_out: 2.24, scope_in: 2.66, scope_out: 2.99, melee_swing: 1.88, step: 2.66, land_hard: 0.50, jump2: 0.94, grapple_fire: 0.89,
    grapple_hit: 0.94, sludge: 0.89, bot_whir: 1.12, bot_step: 3.55, boss_charge: 1.41, hit: 1.12, hurt: 0.84, over: 0.56, ui: 2.24,
    tech_ok: 2.11, tech_miss: 2.11
  };

  /* ---------------------------------------------------------------- how often, how many, how important */
  const MIN_GAP = {
    hit: 0.045, crit: 0.06, armor_tink: 0.07, kill: 0.06, hurt: 0.09, explode: 0.08, barrel: 0.08, zap: 0.08, slam: 0.12, spawn: 0.15,
    pickup: 0.05, ui: 0.04, jump: 0.08, land: 0.08, boss_step: 0.12, boss_roar: 0.6, boss_charge: 0.4, boss_slam: 0.2, boss_cannon: 0.12,
    boss_stagger: 0.5, boss_leave: 1, boss: 0.5, wave: 0.3, clear: 0.3, over: 0.5, medal: 0.3, run_done: 0.3, upgrade: 0.15, crate: 0.06, ring: 0.08
  };
  const MAX_OF = { hit: 3, crit: 3, armor_tink: 3, zap: 3, spawn: 2, boss_step: 3, boss_roar: 1, boss_charge: 1, boss_stagger: 1, boss_leave: 1, boss: 1, ui: 2, bot_step: 3, bot_whir: 2 };
  const PRI = {                        // when too much is sounding, low numbers are dropped first (default 1)
    spawn: 0, bot_step: 0, bot_whir: 0, casing: 0, shell_drop: 0, mag_drop: 0, step: 0, mag_out: 2, mag_in: 2, slide_rack: 2,
    slide_release: 2, bolt_rack: 2, break_open: 2, break_close: 2, shell_in: 2, shell_eject: 2, hit: 2, crit: 2, armor_tink: 2, kill: 2, fire_pistol: 2, fire_smg: 2, fire_shotgun: 2, fire_rail: 2, fire_launcher: 2,
    hurt: 3, over: 3, wave: 3, clear: 3, boss: 3, boss_step: 3, boss_roar: 3, boss_charge: 3, boss_slam: 3, boss_cannon: 3, boss_stagger: 3,
    boss_leave: 3, objective: 3, medal: 3, run_done: 3, checkpoint: 3, upgrade: 3, revive: 3, mate_down: 3
  };
  const VERB = {                       // send to the echo (default 0.07)
    hit: 0, crit: 0.05, armor_tink: 0.05, ui: 0, dry: 0, swap: 0, jump: 0, land: 0.03, bot_step: 0, hurt: 0.03, pickup: 0.05, fire_smg: 0.08,
    fire_pistol: 0.12, step: 0, casing: 0.03, shell_drop: 0.04, mag_drop: 0.04, fire_shotgun: 0.18, fire_rail: 0.3, explode: 0.28, barrel: 0.28, crate: 0.14, slam: 0.22, kill: 0.14,
    checkpoint: 0.22, ring: 0.3, medal: 0.3, run_done: 0.22, clear: 0.22, wave: 0.2, objective: 0.18, gate_open: 0.25, gate_close: 0.3, boss: 0.35,
    over: 0.35, boss_step: 0.2, boss_roar: 0.4, boss_charge: 0.2, boss_slam: 0.3, boss_cannon: 0.3, boss_stagger: 0.3, boss_leave: 0.55
  };
  const DIPS = {                       // music is pushed down by [amount, seconds]
    hurt: [0.3, 0.3], explode: [0.3, 0.4], barrel: [0.3, 0.4], wave: [0.45, 0.8], clear: [0.5, 0.9], boss: [0.6, 1.4], over: [0.6, 1.8],
    medal: [0.45, 1], run_done: [0.45, 0.9], upgrade: [0.4, 0.7], boss_roar: [0.65, 1.6], boss_slam: [0.5, 0.8], boss_stagger: [0.45, 1.1],
    boss_charge: [0.35, 0.9], boss_leave: [0.5, 2]
  };

  /* ---------------------------------------------------------------- which bus, how much space */
  /* A sound says it itself with A.define(name, fn, gap, { bus: 'shot' | 'gun' | 'world', space: 0..1 }). One that does
     not is placed by its name. 'shot' ducks the world and rings in the space; 'gun' is hands on steel: unducked, dry. */
  const BUS = {}, busCache = {};
  const SHOT_NAME = /^(fire_|blaster$|scatter$|rail$|boom$)/;
  const HAND_NAME = /^(dry|empty|swap|inspect|ads_|scope_|low_ammo|akimbo|mag_|slide_|bolt_|break_|shell|rocket_|rail_|casing|brass|cell_|charge_|charging_|hammer|striker|trigger|sear|catch|latch|lever|door|safety|rack|chamber|eject|load|seat|draw|holster|gear|cloth|gun_|click|pouch|regrip)/;
  const FEEDBACK = set('hit crit armor_tink kill hurt');        // what you must still read while you are shooting
  function busOf(key) {
    let b = busCache[key];
    if (!b) b = busCache[key] = BUS[key] || (SHOT_NAME.test(key) ? 'shot' : key === 'explode' || key === 'barrel' ? 'blast' : HAND_NAME.test(key) || FEEDBACK[key] ? 'gun' : 'world');
    return b;
  }
  A.busOf = function (name) { const k = resolve(name); return k ? busOf(k) : null; };
  const SPACE = {                      // send from the gun bus into the space
    fire_pistol: 0.6, blaster: 0.6, fire_smg: 0.35, fire_shotgun: 1, scatter: 1, fire_rail: 0.95, rail: 0.95, fire_launcher: 0.85, boom: 0.85,
    explode: 0.8, barrel: 0.8, casing: 0.14, shell_drop: 0.16, mag_drop: 0.14, akimbo_unlock: 0.2
  };
  const BLAST_LEVEL = 0.75;            // a blast's buffer peaks at full scale: this puts it level with the shotgun
  const DUCK = { fire_smg: 0.67, fire_pistol: 0.65, blaster: 0.65 };     // world level under a shot (-3.5 dB); others 0.57 (-5 dB)
  const ROBOT_SHOT = set('bot_shot zap boss_cannon');

  function duckWorld(key, now) {
    if (!worldDuck) return;
    const g = worldDuck.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(DUCK[key] || 0.57, now, 0.004);
    g.setTargetAtTime(1, now + 0.15, 0.05);
  }
  function sendTo(store, key, out, amount, into) {
    if (!(amount > 0)) return;
    let s = store[key];
    if (!s) { s = store[key] = A.ctx.createGain(); s.gain.value = amount; s.connect(into); }
    out.connect(s);
  }

  /* connect one play's own gain to where it belongs. A shot below 0.8 is not yours: the other player's, or far off, so
     it loses its top end with distance, sends less and pushes nothing down. `wire` makes the connections (it can be done
     before the play), `tune` sets what only the play itself knows. */
  function isFar(key, level) { return (busOf(key) === 'shot' && level < 0.8) || (ROBOT_SHOT[key] && level < 0.95); }
  function wire(v, key, far, panned) {
    const ctx = A.ctx, kind = busOf(key), out = v.out;
    let head = out;
    if (far && ctx.createBiquadFilter) {
      v.lp = ctx.createBiquadFilter(); v.lp.type = 'lowpass'; v.lp.Q.value = 0.5;
      out.connect(v.lp); head = v.lp;
    }
    const bus = kind === 'world' ? A.sfxGain : kind === 'gun' && !FEEDBACK[key] ? A.handGain : A.gunGain;
    if (panned && ctx.createStereoPanner) { v.pan = ctx.createStereoPanner(); head.connect(v.pan); v.pan.connect(bus); }
    else head.connect(bus);
    if (kind === 'world') {
      sendTo(sends, key, head, VERB[key] === undefined ? 0.07 : VERB[key], verbIn);
      if (ROBOT_SHOT[key]) sendTo(spaceSends, key, head, 0.18, spaceIn);
      return;
    }
    const amount = SPACE[key] !== undefined ? SPACE[key] : kind === 'shot' ? 0.6 : kind === 'blast' ? 0.8 : 0;
    sendTo(spaceSends, far ? key + '~far' : key, head, far ? amount * 0.35 : amount, spaceIn);
  }
  function tune(v, key, far, level, pan, now) {
    if (v.lp) v.lp.frequency.value = 700 + 9500 * level * level;
    if (v.pan) v.pan.pan.value = clamp(+pan || 0, -1, 1);
    const kind = busOf(key);
    if (!far && level >= 0.8 && (kind === 'shot' || kind === 'blast')) duckWorld(key, now);
  }

  /* ---------------------------------------------------------------- ready ahead: nodes made and wired in idle time */
  /* Three queues, worked off a few ms at a time when the page has nothing to do:
       trash    finished voices, to be disconnected
       toArm    buffer sounds to wire up again, so their next play is one gain and one start()
       spares   unconnected gains, sources and panners, for sounds that build their own (the guns) */
  const ARM_MAX = 90, trash = [], toArm = [], spares = [];
  let armed = new Map(), armedCount = 0, tidying = false;
  const whenIdle = typeof window.requestIdleCallback === 'function'
    ? (fn) => window.requestIdleCallback(fn, { timeout: 120 }) : (fn) => setTimeout(fn, 20);
  function tidySoon() { if (!tidying && !A.offline) { tidying = true; whenIdle(tidy); } }
  const SPARE = [['createGain', 24], ['createBufferSource', 24], ['createStereoPanner', 6]];
  function keepSpares(ctx) {
    for (const [name, want] of SPARE) {
      if (typeof ctx[name] !== 'function') continue;
      const make = ctx[name].bind(ctx), list = [];
      spares.push({ list, make, want });
      ctx[name] = () => { const n = list.pop(); tidySoon(); return n || make(); };   // a spare is new: never set, never connected
    }
    tidySoon();
  }
  function arm(job) {
    const B = BANK[job.key], ctx = A.ctx;
    if (!B || !B.list.length) return;
    let list = armed.get(job.id);
    if (!list) armed.set(job.id, list = []);
    if (list.length >= job.want) return;
    let take = job.take;
    if (take === undefined) {                                    // any take but the last one heard or one already waiting
      const n = B.list.length;
      take = Math.floor(rnd() * n);
      for (let k = 0; k < n && (take === B.turn || list.some((w) => w.take === take)); k++) take = (take + 1) % n;
    } else if (list.some((w) => w.take === take)) return;
    const buf = B.list[take];
    if (!buf) return;
    if (armedCount >= ARM_MAX) {                                 // drop the longest-unused one
      for (const [id, old] of armed) if (old.length && id !== job.id) { const w = old.shift(); trash.push(w); armedCount--; armed.delete(id); if (old.length) armed.set(id, old); break; }
    }
    const w = { take, out: ctx.createGain(), src: ctx.createBufferSource(), pan: null, lp: null };
    w.src.buffer = buf;
    wire(w, job.key, job.far, job.panned);
    w.src.connect(w.out);
    list.push(w); armedCount++;
  }
  function wantArmed(key, far, panned, take) {
    if (A.offline) return;
    const id = key + (far ? '~f' : '') + (panned ? '~p' : '');
    toArm.push({ id, key, far, panned, take, want: take === undefined && OFTEN[key] ? 2 : 1 });
    tidySoon();
  }
  function takeArmed(key, far, panned, take) {
    const id = key + (far ? '~f' : '') + (panned ? '~p' : ''), list = armed.get(id);
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      if (take === undefined || list[i].take === take) {
        const w = list.splice(i, 1)[0];
        armedCount--;
        armed.delete(id); armed.set(id, list);                  // used now: last in line to be dropped
        return w;
      }
    }
    return null;
  }
  function disarm(name) {
    for (const [id, list] of armed) {
      if (id !== name && id.lastIndexOf(name + '~', 0) !== 0) continue;
      for (const w of list) trash.push(w);
      armedCount -= list.length; armed.delete(id);
    }
  }
  /* the sounds of the first seconds of a fight, wired before the first of them is asked for */
  function warmArm() {
    if (!A.ctx || A.offline) return;
    for (const key of FIRST) if (BANK[key] && key !== 'step') wantArmed(key, false, false);
    for (const key of ['bot_alert', 'bot_step', 'bot_shot', 'bot_die']) if (BANK[key]) wantArmed(key, false, true);
  }
  function tidy() {
    tidying = false;
    const ctx = A.ctx;
    if (!ctx || ctx.state === 'closed') return;
    const t0 = performance.now();
    let more = true;
    while (more && performance.now() - t0 < 3) {
      if (trash.length) release(trash.shift());
      else if (toArm.length) { try { arm(toArm.shift()); } catch (e) { /* that one is wired when it is played */ } }
      else {
        const low = spares.find((p) => p.list.length < p.want);
        if (low) low.list.push(low.make()); else more = false;
      }
    }
    if (more) tidySoon();
  }

  /* robot sounds are named by the robot code; any bot_ name we do not have is matched to the nearest one */
  const BOT_WORDS = [
    [/armor|tink|clang|shield/, 'bot_armor'], [/die|dead|death|break|scrap/, 'bot_die'], [/step|walk|skitter/, 'bot_step'],
    [/dive|swoop/, 'bot_dive'], [/leap|jump|lunge|pounce/, 'bot_leap'], [/bite|claw|melee|snap|chomp/, 'bot_bite'],
    [/slam|stomp|ring|smash/, 'slam'], [/wind|rev|tell|roar|rush/, 'bot_windup'], [/charge|aim|lock/, 'bot_charge'],
    [/fire|shot|shoot|bolt|orb|spit/, 'bot_shot'], [/whir|hover|fly|idle|hum|buzz|drone/, 'bot_whir'], [/spawn|assemble|arrive/, 'spawn']
  ];
  const botAlias = {};
  function resolve(name) {
    if (SFX[name]) return name;
    if (typeof name !== 'string' || name.lastIndexOf('bot_', 0) !== 0) return null;
    if (!botAlias[name]) {
      let found = 'bot_alert';
      for (let i = 0; i < BOT_WORDS.length; i++) if (BOT_WORDS[i][0].test(name.slice(4))) { found = BOT_WORDS[i][1]; break; }
      botAlias[name] = found;
    }
    return botAlias[name];
  }

  /* ---------------------------------------------------------------- voices */
  let sends = {}, spaceSends = {};     // one echo send per sound, kept and shared by its plays
  function release(v) { try { v.out.disconnect(); if (v.lp) v.lp.disconnect(); if (v.pan) v.pan.disconnect(); if (v.src) v.src.disconnect(); } catch (e) { /* already gone */ } }
  function steal(v, now) {
    v.out.gain.setTargetAtTime(0, now, 0.008);
    if (v.src) { try { v.src.stop(now + 0.06); } catch (e) { /* already over */ } }
    v.stolen = true; v.end = now; v.free = now + 0.06;
    A.stats.dropped++;
  }
  /* forget finished voices, then make room. Returns false when the new sound is the least important one. */
  function room(name, pri, vol, now) {
    let n = 0, live = 0, same = 0, oldest = null, weakest = null;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i];
      if (now > v.free) { if (A.offline) release(v); else { trash.push(v); tidySoon(); } continue; }
      voices[n++] = v;
      if (v.stolen || v.end <= now) continue;
      live++;
      if (v.name === name) { same++; if (!oldest || v.t0 < oldest.t0) oldest = v; }
      if (!weakest || v.pri < weakest.pri || (v.pri === weakest.pri && (v.vol < weakest.vol || (v.vol === weakest.vol && v.t0 < weakest.t0)))) weakest = v;
    }
    voices.length = n;
    if (same >= (MAX_OF[name] || PER_NAME)) { steal(oldest, now); return true; }
    if (live >= MAX_VOICES) {
      if (weakest.pri > pri || (weakest.pri === pri && weakest.vol > vol)) return false;
      steal(weakest, now);
    }
    return true;
  }

  /* A.play(name, vol, pan): vol 0..1.5, pan -1 (left) .. 1 (right), both optional */
  A.play = function (name, vol, pan) {
    const ctx = A.ctx;
    if (!ctx || !SS.settings.sound || (ctx.state !== 'running' && !A.offline)) return;
    const key = resolve(name);
    if (!key) return;
    const level = vol == null ? 1 : clamp(+vol || 0, 0, 1.5);
    if (level <= 0.005) return;
    const now = ctx.currentTime, last = A.last[name];
    if (last !== undefined && now - last < (MIN_GAP[name] || (name.lastIndexOf('bot_', 0) === 0 ? 0.07 : 0.03))) return;
    const pri = PRI[key] === undefined ? 1 : PRI[key];
    if (!room(key, pri, level, now)) { A.stats.dropped++; return; }
    A.last[name] = now;
    const trim = A.trimOf(key), far = isFar(key, level), panned = !!(pan && ctx.createStereoPanner), B = BANK[key];
    const v = { name: key, pri, vol: level, t0: now, end: now + 2.5, timed: false, free: 0, stolen: false, out: null, src: null, pan: null, lp: null };
    if (B && B.list.length) playBaked(ctx, key, B, v, level, trim, far, panned, pan, now);
    else {                              // self-buffered (guns), or not rendered yet: build it now
      A.stats.built++;
      v.out = ctx.createGain();
      wire(v, key, far, panned);
      tune(v, key, far, level, pan, now);
      v.out.gain.value = trim;
      const outer = VOICE;              // a sound may be built out of other sounds
      VOICE = v;
      try { SFX[key](level); } catch (e) { /* a dropped sound is fine */ }
      VOICE = outer;
    }
    v.free = v.end + (v.src ? 0.1 : 0.8);   // some slack for nodes a sound file builds by itself
    voices.push(v);
    A.stats.played++;
    if (voices.length > A.stats.peakVoices) A.stats.peakVoices = voices.length;
    const dip = DIPS[key];
    if (dip && level > 0.3) A.dip(dip[0], dip[1]);
  };

  function playBaked(ctx, key, B, v, level, trim, far, panned, pan, now) {
    const n = B.list.length;
    let i, gain = level * trim, rate = 1, w = null, again;
    if (key === 'ring') { i = ringStep(now); again = (i + 1) % n; }
    else if (key === 'boss_step') {                          // vol is the distance: three distances, two takes each
      const band = level < 0.42 ? 0 : level < 0.82 ? 1 : 2;
      B.turn ^= 1; i = band * 2 + B.turn; gain = level / STEP_AT[band] * trim; again = band * 2 + (B.turn ^ 1);
    } else if (key === 'step') { i = B.turn = (B.turn + 1) % n; again = (i + 1) % n; }   // left foot, right foot
    else {
      w = takeArmed(key, far, panned);
      if (w) i = w.take;
      else {
        i = Math.floor(rnd() * n);
        if (i === B.turn && n > 1) i = (i + 1) % n;
      }
      B.turn = i;
    }
    if (!w && again !== undefined) w = takeArmed(key, far, panned, i);
    const buf = B.list[i] || B.list.find(Boolean);
    if (!TUNE[key]) rate = 1 + (rnd() - 0.5) * 0.06;
    A.stats[w ? 'ready' : 'wired']++;
    if (w) { v.out = w.out; v.src = w.src; v.pan = w.pan; v.lp = w.lp; }
    else {
      v.out = ctx.createGain(); v.src = ctx.createBufferSource();
      v.src.buffer = buf;
      wire(v, key, far, panned);
      v.src.connect(v.out);
    }
    tune(v, key, far, level, pan, now);
    v.out.gain.value = gain;
    v.src.playbackRate.value = rate;
    v.src.start(now);
    v.end = now + buf.duration / rate;
    wantArmed(key, far, panned, again);
  }
  /* a sound file that plays its own buffer says how long it lasts, so its voice is not counted for the whole 2.5 s */
  A.lasts = function (secs) { if (VOICE) { const e = A.ctx.currentTime + secs; if (!VOICE.timed || e > VOICE.end) VOICE.end = e; VOICE.timed = true; } };
  A.voiceCount = function () { const now = A.ctx ? A.ctx.currentTime : 0; return voices.filter((v) => !v.stolen && v.end > now).length; };

  /* A.define('fire_pistol', function (vol, ctx, out) { ... }, minGapSeconds, { max, pri, verb, bus, space }):
     connect to `out` (this play's own gain). bus: 'shot' | 'gun' | 'world' (see "which bus" above); a sound that names
     'shot' or 'gun' brings its own level: what is in its buffer is what leaves, times vol. */
  A.define = function (name, fn, minGap, opts) {
    SFX[name] = function (v) { fn(v, A.ctx, VOICE ? VOICE.out : A.sfxGain); };
    delete GAIN[name];                 // a replaced sound brings its own level
    disarm(name);
    delete BANK[name]; delete sends[name]; delete spaceSends[name]; delete spaceSends[name + '~far']; delete busCache[name];
    if (minGap) MIN_GAP[name] = minGap;
    if (opts) {
      if (opts.max) MAX_OF[name] = opts.max; if (opts.pri !== undefined) PRI[name] = opts.pri; if (opts.verb !== undefined) VERB[name] = opts.verb;
      if (opts.bus) { BUS[name] = opts.bus; if (opts.bus !== 'world') delete TRIM[name]; }
      if (opts.space !== undefined) SPACE[name] = opts.space;
    }
    if (baking.started) later(name);   // a sound defined after the start is rendered too
  };
  A.has = function (name) { return !!resolve(name); };
  A.trimOf = function (name) { return (GAIN[name] || 1) * (TRIM[name] || 1) * (busOf(name) === 'blast' ? BLAST_LEVEL : 1); };   // the mix gain on top of a sound's own level
  A.names = function () { return Object.keys(SFX); };

  /* ---------------------------------------------------------------- continuous sounds */
  /* A.defineLoop('wind', function (ctx, out) { ...start nodes...; return { level(v) {...}, stop() {...optional} }; }),
     then A.loop('wind', 0..1) every tick it should sound. It fades away by itself when the calls stop. */
  A.defineLoop = function (name, start) { LOOPS[name] = { start, live: null, gain: null, on: false, seen: 0, level: 0 }; };

  A.loop = function (name, vol) {
    const L = LOOPS[name], ctx = A.ctx;
    if (!L || !ctx || (ctx.state !== 'running' && !A.offline)) return;
    const v = SS.settings.sound ? clamp(+vol || 0, 0, 1) : 0, now = ctx.currentTime;
    if (!L.live) {
      if (v <= 0) return;
      try {
        L.gain = ctx.createGain(); L.gain.gain.value = 0; L.gain.connect(A.sfxGain);
        L.live = L.start(ctx, L.gain); L.on = true; L.level = -1;
      } catch (e) { delete LOOPS[name]; return; }
    }
    if (v > 0 && !L.on) { L.gain.connect(A.sfxGain); L.on = true; L.level = -1; }
    if (!L.on) return;
    L.seen = now;
    if ((v > 0) !== (L.level > 0) || L.level < 0) L.gain.gain.setTargetAtTime(v > 0 ? 1 : 0, now, 0.05);
    L.level = v;
    try { L.live.level(v); } catch (e) { /* keep playing */ }
    if (name === 'dread') setDread(v);
    if (!watchdog && !A.offline) watchdog = setInterval(A.sweep, 100);
  };

  function setDread(v) {
    if (Math.abs(v - DIP.dread) < 0.04 && v !== 0) return;
    DIP.dread = v;
    if (A.ctx.currentTime >= DIP.until) musicDuck.gain.setTargetAtTime(musicLevel(), A.ctx.currentTime, 0.4);
  }

  /* stop loops nobody has asked for in 0.3 s (runs on its own timer; tests call it by hand) */
  A.sweep = function () {
    if (!A.ctx) return;
    const now = A.ctx.currentTime;
    let busy = 0;
    for (const name in LOOPS) {
      const L = LOOPS[name];
      if (!L.live || !L.on) continue;
      const idle = now - L.seen;
      if (idle > 0.3) {
        if (L.level !== 0) { L.level = 0; L.gain.gain.setTargetAtTime(0, now, 0.06); try { L.live.level(0); } catch (e) { /* fine */ } if (name === 'dread') setDread(0); }
        if (idle > 0.8) {
          try { L.gain.disconnect(); if (L.live.stop) { L.live.stop(); L.live = null; } } catch (e) { L.live = null; }
          L.on = false;
          continue;
        }
      }
      busy++;
    }
    if (!busy && watchdog) { clearInterval(watchdog); watchdog = null; }
  };

  /* dread: a slow heartbeat over a low rumble. 0..1 is how close the Junk King is. */
  function thud(g, d, dest) {                          // one half of a heartbeat
    tone('sine', 92, 44, 0.17, 0.42 * g, d, dest, 0.006);
    tone('triangle', 196, 82, 0.1, 0.17 * g, d, dest, 0.005);
    noise(0.07, 0.2 * g, 520, 160, 0.9, d, 'lowpass', dest);
  }
  SFX.dread_beat = function (v) { thud(v, 0); };       // baked with the other one-shots; the loop below plays it
  A.defineLoop('dread', (ctx, out) => {
    const rumble = ctx.createGain(); rumble.gain.value = 0; rumble.connect(out);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 120; lp.Q.value = 0.8; lp.connect(rumble);
    const n = ctx.createBufferSource(); n.buffer = A.brownBuf; n.loop = true; n.connect(lp); n.start();
    const low = ctx.createGain(); low.gain.value = 0.22; low.connect(lp);
    for (const f of [41.2, 43.6, 82.9]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(low); o.start(); }
    let next = 0, take = 0;
    /* a beat is the thud rendered ahead (SFX.dread_beat), twice: a source and a gain each, not 14 nodes built mid-fight */
    function beat(delay, v) {
      const a = 0.3 + 0.7 * v, B = BANK.dread_beat;
      for (let i = 0; i < 2; i++) {                       // lub, then a softer dub
        const d = delay + i * (0.19 - 0.05 * v), g = a * (i ? 0.66 : 1);
        const buf = B && B.list[take = (take + 1) % B.list.length];
        if (!buf) { thud(g, d, out); continue; }          // not rendered yet: built as before
        const s = ctx.createBufferSource(), gn = ctx.createGain();
        s.buffer = buf; gn.gain.value = g * 0.87; s.connect(gn); gn.connect(out);       // 0.87: measured level match after the world bus
        s.onended = () => { s.disconnect(); gn.disconnect(); };
        s.start(ctx.currentTime + d);
      }
    }
    return {
      level(v) {
        const now = ctx.currentTime;
        rumble.gain.setTargetAtTime(v > 0 ? 0.07 + 0.27 * v * v : 0, now, 0.12);
        lp.frequency.setTargetAtTime(95 + 210 * v, now, 0.2);
        if (v <= 0) { next = 0; return; }
        const gap = 60 / (50 + 80 * v);
        if (next < now || next > now + gap) next = now + 0.02;
        if (next < now + 0.12) { beat(next - now, v); next += gap; }
      }
    };
  });

  /* ---------------------------------------------------------------- bake ahead: no sound is built while you play */
  /* Each one-shot is run once against an offline context per take and kept as a buffer. A sound that only plays
     buffers of its own (the guns) is left as it is: it is called with every take so its own cache fills now. */
  const BANK = {};                                   // name -> { list: [AudioBuffer], turn }
  const SR = 48000, STEP_AT = [0.25, 0.65, 1], HELD = ['pistol', 'smg', 'shotgun', 'rail', 'launcher'];
  const TUNE = set('ring pickup heal power upgrade kit wave clear boss over medal run_start run_done checkpoint objective revive mate_down mate_join ui tech_ok tech_miss bounce_perfect');
  const OFTEN = set('jump jump2 land hit crit kill hurt armor_tink slide wallrun wallkick mantle vault crate explode zap slam bot_shot bot_bite bot_step bot_die');
  const FIRST = ('jump land step swap hit kill hurt fire_pistol fire_smg dry mag_out mag_in slide_rack slide_release slide_lock low_ammo ' +
    'casing mag_drop ads_in ads_out melee_swing melee_hit melee_hit_wall melee_hit_metal melee_hit_prop crit armor_tink land_hard jump2 slide ' +
    'wallrun wallkick mantle vault grapple_fire grapple_hit wave bot_alert bot_step bot_shot bot_bite bot_die spawn pickup').split(' ');
  const baking = { started: false, todo: [], flying: 0, probe: null, noise: null, brown: null, t0: 0, ms: 0, waiting: [], posting: false, busy: 0, worst: 0 };
  A.ready = false;                                   // true when every sound is rendered
  /* 0..1 for a loading bar (also sent as the event audio('progress', n)). Never goes back. */
  const load = { total: 0, left: new Map(), told: -1, at: 0 };
  A.loadProgress = () => (A.ready ? 1 : load.at);
  function progressed() {
    if (load.total) load.at = Math.max(load.at, Math.min(0.99, 1 - load.left.size / load.total));
    const n = A.ready ? 1 : load.at;
    if (n - load.told < 0.02 && !(n === 1 && load.told < 1)) return;
    load.told = n;
    if (SS.emit) SS.emit('audio', 'progress', n);
  }
  function jobDone(key) {
    const n = load.left.get(key);
    if (n === undefined) return;
    if (n > 1) load.left.set(key, n - 1); else load.left.delete(key);
    progressed();
  }
  A.levels = {};                                     // name -> { peak, loud } of the first take at vol 1 (loud: loudest 100 ms RMS)

  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const port = typeof MessageChannel === 'function' ? new MessageChannel() : null;
  function post() {
    if (baking.posting) return;
    baking.posting = true;
    if (port) port.port2.postMessage(0); else setTimeout(pump, 0);
  }
  if (port) port.port1.onmessage = () => pump();

  /* run a sound's builder against `ctx` as if it were the live one, with our own random numbers */
  function build(ctx, key, level, variant, pick) {
    const out = ctx.createGain();
    const keep = [A.ctx, A.noiseBuf, A.brownBuf, VOICE, Math.random, driveCurves];
    let first = pick !== undefined;
    A.ctx = ctx; A.noiseBuf = baking.noise; A.brownBuf = baking.brown;
    VOICE = { name: key, out, end: 0, timed: false, bake: variant };
    Math.random = () => { if (first) { first = false; return pick; } return rnd(); };
    try { SFX[key](level); }
    finally { A.ctx = keep[0]; A.noiseBuf = keep[1]; A.brownBuf = keep[2]; VOICE = keep[3]; Math.random = keep[4]; }
    return out;
  }

  /* one context used only to find out what a sound is made of and how long it lasts */
  function probe() {
    const ctx = new OAC(1, 1, SR), seen = { made: 0, end: 0 };
    for (const k of ['createOscillator', 'createBufferSource', 'createBiquadFilter', 'createWaveShaper']) {
      const make = ctx[k];
      ctx[k] = function () {
        const node = make.call(ctx);
        if (k !== 'createBufferSource') seen.made++;
        if (node.stop) { const stop = node.stop; node.stop = function (t) { if (t > seen.end) seen.end = t; stop.call(node, t || 0); }; }
        return node;
      };
    }
    ctx.seen = seen;
    return ctx;
  }

  function measure(buf) {
    const d = buf.getChannelData(0), w = Math.floor(buf.sampleRate * 0.1);
    let peak = 0, sum = 0, best = 0, last = 0;
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
      if (a > 0.0006) last = i;
      sum += d[i] * d[i];
      if (i >= w) sum -= d[i - w] * d[i - w];
      if (sum > best) best = sum;
    }
    return { peak, loud: Math.sqrt(Math.max(0, best) / w), last };
  }

  function render(job) {
    const key = job.key, B = BANK[key], i = job.i;
    const level = key === 'boss_step' ? STEP_AT[i >> 1] : 1;
    const off = new OAC(1, job.len, SR);
    build(off, key, level, i).connect(off.destination);
    baking.flying++;
    const done = (buf) => {
      baking.flying--;
      jobDone(key);
      if (buf && BANK[key] === B) {
        const m = measure(buf);
        const n = Math.min(buf.length, m.last + Math.floor(SR * 0.005));       // cut the silent end
        if (n > 0 && n < buf.length - 2400) {
          const short = off.createBuffer(1, n, SR);
          short.getChannelData(0).set(buf.getChannelData(0).subarray(0, n));
          buf = short;
        }
        B.list[i] = buf;
        if (i === (key === 'boss_step' ? 4 : 0)) A.levels[key] = { peak: m.peak, loud: m.loud, secs: +(buf.length / SR).toFixed(2) };
      }
      post();
    };
    const p = off.startRendering();
    if (p && p.then) p.then(done, () => done(null)); else off.oncomplete = (e) => done(e.renderedBuffer);
  }

  /* look at a sound and queue its takes */
  function prepare(key) {
    const P = baking.probe;
    P.seen.made = 0; P.seen.end = 0;
    build(P, key, 1, 0, 0.1);
    if (!P.seen.made) {                              // it plays buffers of its own: ask for every take, with every gun in hand
      for (const id of HELD) for (const pick of [0.1, 0.3, 0.5, 0.7, 0.9]) baking.todo.push({ key, id, pick });
      load.left.set(key, HELD.length * 5);
      return;
    }
    const n = key === 'ring' ? 8 : key === 'boss_step' || key === 'step' ? 6 : TUNE[key] ? 1 : OFTEN[key] ? 3 : 2;
    BANK[key] = { list: [], turn: 0 };
    load.left.set(key, n);
    const len = Math.max(64, Math.ceil((P.seen.end + 0.02) * SR));
    for (let i = 0; i < n; i++) baking.todo.push({ key, i, len: key === 'boss_step' ? len + SR / 4 : len });
  }

  function warmOwn(job) {
    const game = SS.game;
    SS.game = { WEAPONS: [{ id: job.id }], ws: { index: 0 } };
    try { build(baking.probe, job.key, 1, 0, job.pick); } finally { SS.game = game; }
  }

  function pump() {
    baking.posting = false;
    if (!baking.probe && baking.todo.length) baking.probe = probe();
    const t0 = performance.now();
    const playing = SS.game && SS.game.mode === 'play';           // started before it was done: stay out of the frame's way
    while (baking.todo.length && baking.flying < (playing ? 2 : 6) && performance.now() - t0 < (playing ? 3 : 10)) {
      const job = baking.todo.shift();
      try {
        if (typeof job === 'string') { if (SFX[job]) prepare(job); else load.left.delete(job); }
        else if (job.id) { warmOwn(job); jobDone(job.key); }
        else if (BANK[job.key]) render(job);
      } catch (e) { const k = job.key || job; delete BANK[k]; load.left.delete(k); /* that one is built when it is played */ }
    }
    if (baking.todo.length) {
      if (playing) { if (!baking.later) baking.later = setTimeout(() => { baking.later = 0; post(); }, 40); }
      else if (baking.flying < 6) post();
    }
    else if (!baking.flying && !A.ready) finished();
    const took = performance.now() - t0;
    baking.busy += took; if (took > baking.worst) baking.worst = took;
    A.bakeWork = { busy: Math.round(baking.busy), worst: Math.round(baking.worst) };
  }

  function later(name) {
    A.ready = false;
    if (!load.left.has(name)) { load.total++; load.left.set(name, 1); }
    baking.todo.push(name);
    post();
  }
  function finished() {
    A.ready = true;
    baking.probe = null;                             // lets go of everything the probing made
    baking.ms = A.bakeMs = Math.round(performance.now() - baking.t0);
    load.left.clear(); progressed();
    startButtons(false);
    warmArm();
  }

  /* the start buttons say "Loading" until the sounds are ready: the page stays alive, and no first jump hitches */
  function startButtons(wait) {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    if (wait) {
      baking.waiting = Array.from(document.querySelectorAll('button[data-diff]')).filter((b) => !b.disabled);
      for (const b of baking.waiting) {
        const small = b.querySelector('small');
        b.disabled = true; b.setAttribute('aria-busy', 'true');
        if (small) { b.dataset.words = small.textContent; small.textContent = 'Loading sounds'; }
      }
    } else {
      for (const b of baking.waiting) {
        const small = b.querySelector('small');
        b.disabled = false; b.removeAttribute('aria-busy');
        if (small && b.dataset.words) small.textContent = b.dataset.words;
      }
      baking.waiting = [];
    }
  }

  A.bake = function () {
    if (baking.started || !OAC) return;
    try {
      baking.probe = probe();
      baking.noise = makeNoise(baking.probe, 2, false);
      baking.brown = makeNoise(baking.probe, 3, true);
    } catch (e) { return; }
    baking.started = true; baking.t0 = performance.now();
    const names = Object.keys(SFX);
    baking.todo = FIRST.filter((n) => SFX[n]).concat(names.filter((n) => FIRST.indexOf(n) < 0));
    load.total = baking.todo.length;
    for (const n of baking.todo) load.left.set(n, 1);
    if (!SS.settings || SS.settings.sound) startButtons(true);      // sound off: nothing to wait for
    setTimeout(() => startButtons(false), 6000);     // a slow machine starts anyway: the rest is rendered in idle slices
    post();
  };

  /* loops make their noise beds when first started: do that once, silent, at the first click instead of mid-run */
  function startLoops() {
    if (A.offline) return;
    setTimeout(() => {
      const ctx = A.ctx;
      if (!ctx) return;
      for (const name in LOOPS) {
        const L = LOOPS[name];
        if (L.live) continue;
        try { L.gain = ctx.createGain(); L.gain.gain.value = 0; L.live = L.start(ctx, L.gain); L.on = false; L.level = -1; }
        catch (e) { L.live = null; }
      }
    }, 0);
  }

  /* ---------------------------------------------------------------- low armour: two soft pips, again and again */
  SFX.low_armor = function (v) { for (let i = 0; i < 2; i++) tone('triangle', i ? 392 : 523, i ? 370 : 494, 0.11, 0.13 * v, i * 0.15, null, 0.012); };
  BUS.low_armor = 'gun'; PRI.low_armor = 3; VERB.low_armor = 0;
  const LOW_AT = 35, CRITICAL_AT = 18;                 // the same marks as the HUD's warning
  let lowNext = 0;
  A.lowArmorTick = function () {
    const G = SS.game, p = G && G.p, ctx = A.ctx;
    applyVolume();                                     // (a screen that changed the setting without saying so)
    if (!ctx || !p || G.mode !== 'play' || !(p.hp > 0) || p.hp > LOW_AT) { lowNext = 0; return; }
    const now = ctx.currentTime;
    if (now < lowNext) return;
    lowNext = now + (p.hp <= CRITICAL_AT ? 0.9 : 1.6);
    A.play('low_armor', p.hp <= CRITICAL_AT ? 1 : 0.75);
  };

  /* ---------------------------------------------------------------- music hooks and the fallback groove */
  const M = { on: false, step: 0, next: 0, timer: null, intensity: 0 };
  const BASS = [1, 0, 13, 0, 4, 0, 11, 0, 1, 0, 13, 0, 6, 0, 8, 11];
  const ARP = [0, 7, 12, 15, 12, 7, 19, 15];
  const BARS = [0, 0, -4, -2];
  const BPM = { menu: 96, calm: 92, fight: 108, run: 128, boss: 132, hunt: 76 };

  A.setMood = function (name) { A.mood = name; };      /* 'menu' | 'fight' | 'run' | 'boss' | 'hunt' | 'calm' */

  function musicTick() {
    const ctx = A.ctx;
    if (!ctx || ctx.state !== 'running' || !SS.settings.music) return;      // music off: build nothing at all
    if (M.next < ctx.currentTime - 0.3) M.next = ctx.currentTime + 0.05;
    const mood = A.mood, quiet = mood === 'calm' || mood === 'menu', hunt = mood === 'hunt';
    const sixteenth = 60 / ((BPM[mood] || 108) + (hunt ? 0 : M.intensity * 16)) / 4;
    while (M.next < ctx.currentTime + 0.2) {
      const s = M.step % 16, bar = (M.step >> 4) % 4, d = Math.max(0, M.next - ctx.currentTime);
      const root = 55 * Math.pow(2, (hunt ? (bar === 3 ? 1 : 0) : BARS[bar]) / 12);
      if (hunt) {
        if (s === 0) { tone('sawtooth', root, root, sixteenth * 15, 0.09, d, A.musicGain, 0.4); tone('triangle', root * 1.5 * 0.944, root * 1.5 * 0.944, sixteenth * 14, 0.07, d, A.musicGain, 0.6); }
        if (s === 0 || s === 3) tone('sine', 100, 38, 0.2, 0.45, d, A.musicGain);
        if (s === 10) tone('square', root * 8, root * 8, sixteenth * 2, 0.02, d, A.musicGain);
      } else {
        if (BASS[s] && !(quiet && s % 4)) { const f = root * Math.pow(2, (BASS[s] - 1) / 12); tone('triangle', f, f, sixteenth * 1.7, 0.3, d, A.musicGain); }
        if (!quiet && s % 4 === 0) tone('sine', 130, 42, 0.13, 0.5, d, A.musicGain);
        if (!quiet && M.intensity > 0.25 && s % 2 === 1) noise(0.03, 0.06, 8000, 6000, 1, d, 'highpass', A.musicGain);
        if ((M.intensity > 0.5 || (quiet && s % 4 === 2)) && s % 2 === 0) { const f = root * 4 * Math.pow(2, ARP[(M.step >> 1) % 8] / 12); tone('square', f, f, sixteenth * 0.9, 0.03, d, A.musicGain); }
      }
      M.step++; M.next += sixteenth;
    }
  }
  A.musicStart = function () {
    if (!A.ctx || M.on) return;
    M.on = true; M.step = 0; M.next = A.ctx.currentTime + 0.1;
    M.timer = setInterval(musicTick, 50);
  };
  A.musicStop = function () { M.on = false; clearInterval(M.timer); };
  A.setIntensity = function (v) { M.intensity = SS.clamp(v, 0, 1); };

  /* ---------------------------------------------------------------- the page: unlock, hidden tab, menu clicks */
  if (typeof document !== 'undefined' && document.addEventListener) {
    /* every other sound file has loaded by the time the page is parsed */
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => A.bake());
    else setTimeout(() => A.bake(), 0);
    const unlock = () => { A.init(); };
    for (const ev of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(ev, unlock, { capture: true, passive: true });
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('.screen button')) { A.init(); A.play('ui'); }
    }, true);
    /* a hidden tab fades out and then stops the context; coming back fades in */
    let sleeper = 0;
    function fadeTo(value, secs) {
      const g = A.fadeGain.gain, now = A.ctx.currentTime;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(value, now + secs);
    }
    document.addEventListener('visibilitychange', () => {
      if (!A.ctx || A.offline || !A.fadeGain) return;
      clearTimeout(sleeper);
      if (document.hidden) {
        fadeTo(0, 0.15);
        sleeper = setTimeout(() => { const p = document.hidden && A.ctx.suspend && A.ctx.suspend(); if (p && p.catch) p.catch(() => {}); }, 220);
      } else { wake(); fadeTo(1, 0.35); }
    });
    setInterval(() => A.lowArmorTick(), 200);
  }
})();
