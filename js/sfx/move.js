'use strict';
/* Scrap Storm: movement and grapple sounds, all synthesized.
   One-shots: jump jump2 land land_hard step slide wallrun wallkick bounce bounce_perfect mantle mantle_boost vault
   grapple_fire grapple_hit grapple_reel grapple_release grapple_miss sludge tech_ok tech_miss.
   Loops (A.loop(name, 0..1) every tick): wind slide wallrun reel. A loop that is no longer called fades out by itself
   after a quarter of a second, so a pause, a death or a forgotten stop never leaves it droning. */
(function () {
  const SS = window.SS;
  const A = SS && SS.audio;
  if (!A || !A.define) return;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const now = (ctx) => ctx.currentTime + 0.005;

  /* ---------------------------------------------------------------- buffers, baked once per audio context */
  const BAKED = new WeakMap();
  function lcg(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
  function bake(ctx, key, seconds, fill) {
    let set = BAKED.get(ctx);
    if (!set) BAKED.set(ctx, set = {});
    if (set[key]) return set[key];
    const sr = ctx.sampleRate, n = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
    fill(d, sr, n, lcg(key.length * 7919 + 17));
    return (set[key] = buf);
  }
  const white = (ctx) => bake(ctx, 'white', 1.5, (d, sr, n, r) => { for (let i = 0; i < n; i++) d[i] = r() * 2 - 1; });
  /* pink noise: the body of the wind */
  const pink = (ctx) => bake(ctx, 'pink', 3.7, (d, sr, n, r) => {
    let b0 = 0, b1 = 0, b2 = 0;
    const next = () => {
      const w = r() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      return (b0 + b1 + b2 + w * 0.1848) * 0.2;
    };
    const tail = Math.floor(sr * 0.1), extra = new Float32Array(tail);
    for (let i = 0; i < 2000; i++) next();
    for (let i = 0; i < n; i++) d[i] = next();
    for (let i = 0; i < tail; i++) extra[i] = next();
    for (let i = 0; i < tail; i++) { const k = i / tail; d[i] = d[i] * Math.sqrt(k) + extra[i] * Math.sqrt(1 - k); } /* seamless loop */
  });
  /* grit: a bed of hiss with random little catches, for scraping steel */
  const grit = (ctx) => bake(ctx, 'grit', 2.3, (d, sr, n, r) => {
    for (let i = 0; i < n; i++) d[i] = (r() * 2 - 1) * 0.22;
    for (let g = 0; g < 190; g++) {
      const at = Math.floor(r() * n), len = Math.floor(sr * (0.003 + r() * 0.014)), amp = 0.25 + r() * r() * 0.75;
      for (let i = 0; i < len; i++) d[(at + i) % n] += (r() * 2 - 1) * amp * (1 - i / len) * Math.min(1, i / 24);
    }
  });
  /* fast boots on a metal wall */
  const boots = (ctx) => bake(ctx, 'boots', 1.8, (d, sr, n, r) => {
    const count = 12;
    for (let s = 0; s < count; s++) {
      const at = Math.floor((s + 0.06 + (r() - 0.5) * 0.12) / count * n);
      const amp = 0.7 + r() * 0.3, side = s % 2 ? 1.1 : 0.94;
      const f1 = (430 + r() * 90) * side, f2 = (1120 + r() * 240) * side, thud = 120 * side;
      let lp = 0, ph = 0;
      const len = Math.floor(sr * 0.12);
      for (let i = 0; i < len; i++) {
        const t = i / sr, a = Math.min(1, t / 0.0015);
        lp += 0.28 * ((r() * 2 - 1) - lp);
        ph += 2 * Math.PI * (thud - 500 * Math.min(t, 0.12)) / sr;
        const v = Math.sin(ph) * Math.exp(-t / 0.022) * 0.55 + lp * Math.exp(-t / 0.009) * 0.9 +
          Math.sin(2 * Math.PI * f1 * t) * Math.exp(-t / 0.03) * 0.16 + Math.sin(2 * Math.PI * f2 * t) * Math.exp(-t / 0.018) * 0.1;
        d[(at + i + n) % n] += v * a * amp * 0.8;
      }
    }
  });

  /* ---------------------------------------------------------------- one-shot building blocks */
  /* attack to peak, decay away, and end on a true zero so nothing clicks */
  function envelope(ctx, out, t, peak, attack, dur) {
    const g = ctx.createGain(), p = Math.max(0.0002, peak);
    g.gain.value = 0;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(p, t + attack);
    g.gain.exponentialRampToValueAtTime(p * 0.006, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.012);
    g.connect(out);
    return g;
  }
  function filter(ctx, type, f0, f1, t, dur, q) {
    const f = ctx.createBiquadFilter();
    f.type = type; f.Q.value = q == null ? 0.7 : q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    return f;
  }
  /* filtered noise burst. o: { d delay, dur, g gain, a attack, type, f0, f1, q } */
  function hiss(ctx, out, t0, o) {
    const t = t0 + (o.d || 0), s = ctx.createBufferSource(), buf = white(ctx);
    s.buffer = buf; s.loop = true;
    const f = filter(ctx, o.type || 'bandpass', o.f0, o.f1 || o.f0, t, o.dur, o.q);
    s.connect(f); f.connect(envelope(ctx, out, t, o.g, o.a || 0.003, o.dur));
    s.start(t, Math.random() * (buf.duration - 0.1));
    s.stop(t + o.dur + 0.03);
  }
  /* swept tone. o: { d, dur, g, a, type, f0, f1, wob (Hz), depth (Hz of wobble) } */
  function beep(ctx, out, t0, o) {
    const t = t0 + (o.d || 0), osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 && o.f1 !== o.f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    if (o.wob) {
      const lfo = ctx.createOscillator(), dg = ctx.createGain();
      lfo.frequency.value = o.wob;
      dg.gain.setValueAtTime(o.depth, t);
      dg.gain.exponentialRampToValueAtTime(o.depth * 0.08, t + o.dur);
      lfo.connect(dg); dg.connect(osc.frequency);
      lfo.start(t); lfo.stop(t + o.dur + 0.03);
    }
    osc.connect(envelope(ctx, out, t, o.g, o.a || 0.004, o.dur));
    osc.start(t); osc.stop(t + o.dur + 0.03);
  }
  /* struck steel: uneven partials, the high ones die first */
  const STEEL = [1, 1.59, 2.31, 3.14];
  function clang(ctx, out, t0, base, g, dur, d, partials) {
    const n = partials || STEEL.length;
    for (let i = 0; i < n; i++) {
      const f = base * STEEL[i] * rnd(0.99, 1.01);
      beep(ctx, out, t0, { d, f0: f, f1: f * 0.995, g: g / (1 + i * 0.75), dur: dur / (1 + i * 0.55), a: 0.0015 });
    }
  }
  /* a soft weight hitting the deck */
  function thud(ctx, out, t0, g, f, dur, d) {
    beep(ctx, out, t0, { d, f0: f, f1: f * 0.45, g, dur, a: 0.003 });
    hiss(ctx, out, t0, { d, type: 'lowpass', f0: f * 5.5, f1: f * 1.4, g: g * 0.9, dur: dur * 0.85 });
  }

  /* every one-shot goes through here: volume is applied once, on its own gain */
  function def(name, gap, fn) {
    A.define(name, function (vol, ctx, out) {
      const v = vol == null || !isFinite(vol) ? 1 : clamp(vol, 0, 1.5);
      if (!ctx || v <= 0.001) return;
      const bus = ctx.createGain(); bus.gain.value = v; bus.connect(out);
      fn(ctx, bus, now(ctx), v);
    }, gap);
  }

  /* ---------------------------------------------------------------- feet and body */
  let foot = 0;
  def('step', 0.13, (ctx, out, t) => {
    foot ^= 1;
    const side = foot ? 1.09 : 0.93, f = rnd(230, 390) * side;
    hiss(ctx, out, t, { type: 'lowpass', f0: f * rnd(2.2, 3), f1: f, g: rnd(0.135, 0.17), dur: rnd(0.05, 0.075) });
    hiss(ctx, out, t, { f0: rnd(650, 900) * side, g: rnd(0.034, 0.048), dur: 0.03, q: 1.4 });       /* sole on steel */
    beep(ctx, out, t, { f0: rnd(100, 130) * side, f1: 55, g: rnd(0.028, 0.04), dur: 0.055 });
    hiss(ctx, out, t, { d: rnd(0.004, 0.016), f0: rnd(2000, 4200), g: rnd(0.012, 0.028), dur: rnd(0.02, 0.045), q: 1.6 });
    if (Math.random() < 0.22) beep(ctx, out, t, { d: 0.012, f0: rnd(900, 1500), g: 0.008, dur: 0.035 }); /* a loose buckle */
  });

  def('jump', 0.08, (ctx, out, t) => {
    const k = rnd(0.93, 1.07);
    hiss(ctx, out, t, { f0: 520 * k, f1: 1500 * k, g: 0.28, a: 0.018, dur: 0.15, q: 0.9 });  /* soft thrust */
    hiss(ctx, out, t, { f0: 3000 * k, f1: 2000, g: 0.068, a: 0.012, dur: 0.08, q: 0.7 });     /* cloth */
    hiss(ctx, out, t, { d: 0.05, f0: 2300 * k, f1: 3300, g: 0.02, a: 0.015, dur: 0.07, q: 1 });
    beep(ctx, out, t, { f0: 150 * k, f1: 85, g: 0.076, dur: 0.08 });                           /* boot push */
  });

  def('jump2', 0.1, (ctx, out, t) => {
    const k = rnd(0.95, 1.05);
    beep(ctx, out, t, { f0: 210 * k, f1: 52, g: 0.24, dur: 0.16 });                           /* the kit kicks */
    hiss(ctx, out, t, { type: 'lowpass', f0: 4200 * k, f1: 420, g: 0.24, a: 0.004, dur: 0.26, q: 1.1 });
    hiss(ctx, out, t, { type: 'highpass', f0: 4800, f1: 3200, g: 0.06, a: 0.006, dur: 0.18 });
    hiss(ctx, out, t, { d: 0.02, f0: 700 * k, f1: 1900 * k, g: 0.11, a: 0.03, dur: 0.22, q: 2.2 });
    hiss(ctx, out, t, { type: 'highpass', f0: 2500, g: 0.09, a: 0.0008, dur: 0.018 });        /* valve snap */
  });

  def('land', 0.1, (ctx, out, t) => {
    const k = rnd(0.92, 1.08);
    thud(ctx, out, t, 0.17, 105 * k, 0.13);
    hiss(ctx, out, t, { f0: 720 * k, f1: 430, g: 0.11, a: 0.0015, dur: 0.05, q: 1.3 });        /* sole slap */
    hiss(ctx, out, t, { d: 0.012, f0: 2600 * k, g: 0.035, dur: 0.04, q: 2.5 });                /* kit rattle */
    hiss(ctx, out, t, { d: 0.038, f0: 3400 * k, g: 0.02, dur: 0.03, q: 3 });
  });

  def('land_hard', 0.15, (ctx, out, t) => {
    const k = rnd(0.94, 1.06);
    thud(ctx, out, t, 0.36, 88 * k, 0.3);
    hiss(ctx, out, t, { f0: 640 * k, f1: 300, g: 0.24, a: 0.0015, dur: 0.09, q: 1 });           /* slam of boots */
    beep(ctx, out, t, { f0: 56 * k, f1: 34, g: 0.22, dur: 0.34 });
    clang(ctx, out, t, 215 * k, 0.07, 0.24, 0.006, 3);
    hiss(ctx, out, t, { d: 0.02, f0: 1600, f1: 500, g: 0.09, a: 0.01, dur: 0.32, q: 0.6 });    /* grit thrown up */
    hiss(ctx, out, t, { d: 0.05, f0: 2900 * k, g: 0.05, dur: 0.045, q: 3 });
    hiss(ctx, out, t, { d: 0.095, f0: 2200 * k, g: 0.038, dur: 0.05, q: 3 });
  });

  /* ---------------------------------------------------------------- slide, walls, ledges */
  def('slide', 0.15, (ctx, out, t) => {
    const k = rnd(0.93, 1.07);
    thud(ctx, out, t, 0.1, 120 * k, 0.09);
    hiss(ctx, out, t, { f0: 2900 * k, f1: 900, g: 0.17, a: 0.02, dur: 0.3, q: 0.9 });
    hiss(ctx, out, t, { type: 'lowpass', f0: 700, f1: 220, g: 0.11, a: 0.03, dur: 0.28 });
    hiss(ctx, out, t, { d: 0.015, f0: 4300 * k, f1: 3000, g: 0.035, a: 0.02, dur: 0.16, q: 5 });
  });

  def('wallrun', 0.18, (ctx, out, t) => {
    const k = rnd(0.94, 1.06);
    thud(ctx, out, t, 0.15, 130 * k, 0.085);
    clang(ctx, out, t, 390 * k, 0.05, 0.12, 0, 3);
    hiss(ctx, out, t, { d: 0.02, f0: 1900 * k, f1: 3000, g: 0.07, a: 0.04, dur: 0.18, q: 1.3 });
  });

  def('wallkick', 0.1, (ctx, out, t) => {
    const k = rnd(0.94, 1.06);
    thud(ctx, out, t, 0.24, 150 * k, 0.11);                                                    /* boot */
    clang(ctx, out, t, 295 * k, 0.1, 0.23, 0.002);                                             /* on metal */
    hiss(ctx, out, t, { d: 0.025, f0: 620 * k, f1: 2400 * k, g: 0.16, a: 0.035, dur: 0.24, q: 1.2 }); /* thrust away */
    hiss(ctx, out, t, { d: 0.02, type: 'highpass', f0: 4200, g: 0.035, a: 0.02, dur: 0.14 });
  });

  function spring(ctx, out, t, k, g) {
    thud(ctx, out, t, g * 0.75, 140 * k, 0.09);
    beep(ctx, out, t, { type: 'triangle', f0: 235 * k, f1: 610 * k, g, dur: 0.27, wob: 31, depth: 75 }); /* boing */
    clang(ctx, out, t, 690 * k, g * 0.55, 0.3, 0.003);                                         /* ping */
    hiss(ctx, out, t, { type: 'highpass', f0: 3000, g: g * 0.4, a: 0.0008, dur: 0.02 });
  }

  def('bounce', 0.1, (ctx, out, t) => {
    spring(ctx, out, t, rnd(0.97, 1.03), 0.15);
    hiss(ctx, out, t, { d: 0.03, f0: 700, f1: 2200, g: 0.07, a: 0.04, dur: 0.2, q: 1.4 });
  });

  def('bounce_perfect', 0.1, (ctx, out, t) => {
    spring(ctx, out, t, 1.06, 0.17);
    const notes = [1318.5, 1661.2, 1975.5, 2637];                                              /* a bright rising chime */
    for (let i = 0; i < notes.length; i++) {
      const d = 0.045 + i * 0.052, last = i === notes.length - 1;
      beep(ctx, out, t, { d, f0: notes[i], g: 0.085 - i * 0.008, dur: last ? 0.46 : 0.2, a: 0.005 });
      beep(ctx, out, t, { d, f0: notes[i] * 2.006, g: 0.018, dur: last ? 0.3 : 0.12, a: 0.005 });
    }
    hiss(ctx, out, t, { d: 0.08, type: 'highpass', f0: 6500, f1: 9000, g: 0.035, a: 0.09, dur: 0.34 });
  });

  function glove(ctx, out, t, d, k, g) {
    thud(ctx, out, t, g, 165 * k, 0.07, d);
    clang(ctx, out, t, 470 * k, g * 0.28, 0.11, d, 3);
  }

  def('mantle', 0.15, (ctx, out, t) => {
    const k = rnd(0.93, 1.07);
    glove(ctx, out, t, 0, k, 0.14);                                                            /* one hand */
    glove(ctx, out, t, 0.062, k * 1.13, 0.11);                                                 /* the other */
    hiss(ctx, out, t, { d: 0.11, f0: 1500 * k, f1: 2500 * k, g: 0.09, a: 0.06, dur: 0.24, q: 1.1 }); /* scrape */
    hiss(ctx, out, t, { d: 0.11, type: 'lowpass', f0: 500, f1: 900, g: 0.06, a: 0.07, dur: 0.22 });
  });

  def('mantle_boost', 0.12, (ctx, out, t) => {
    const k = rnd(0.96, 1.04);
    glove(ctx, out, t, 0, k * 0.92, 0.15);                                                     /* shove off */
    hiss(ctx, out, t, { d: 0.01, f0: 450 * k, f1: 3400 * k, g: 0.19, a: 0.07, dur: 0.34, q: 1.3 });
    beep(ctx, out, t, { d: 0.01, f0: 190 * k, f1: 58, g: 0.18, dur: 0.16 });
    beep(ctx, out, t, { d: 0.03, type: 'triangle', f0: 520 * k, f1: 1040 * k, g: 0.07, dur: 0.24, a: 0.03 });
    beep(ctx, out, t, { d: 0.09, f0: 1560 * k, g: 0.04, dur: 0.18 });
  });

  def('vault', 0.12, (ctx, out, t) => {
    const k = rnd(0.93, 1.07);
    glove(ctx, out, t, 0, k, 0.14);
    hiss(ctx, out, t, { d: 0.035, f0: 800 * k, f1: 2000 * k, g: 0.085, a: 0.06, dur: 0.2, q: 0.9 });
    hiss(ctx, out, t, { d: 0.07, f0: 3100 * k, f1: 2200, g: 0.028, a: 0.03, dur: 0.11 });
  });

  /* ---------------------------------------------------------------- grapple */
  /* the cable paying out: a narrow singing band, fluttering as the drum spins */
  function whizz(ctx, out, t, o) {
    const am = ctx.createGain(); am.gain.value = 0.65; am.connect(out);
    const lfo = ctx.createOscillator(), depth = ctx.createGain();
    lfo.type = 'triangle'; depth.gain.value = 0.35;
    lfo.frequency.setValueAtTime(o.r0, t + (o.d || 0));
    lfo.frequency.exponentialRampToValueAtTime(o.r1, t + (o.d || 0) + o.dur);
    lfo.connect(depth); depth.connect(am.gain);
    lfo.start(t); lfo.stop(t + (o.d || 0) + o.dur + 0.05);
    hiss(ctx, am, t, { d: o.d, f0: o.f0, f1: o.f1, g: o.g, a: o.a || 0.015, dur: o.dur, q: o.q || 7 });
  }
  function ratchet(ctx, out, t, start, gap, grow, count, g) {
    let d = start, step = gap;
    for (let i = 0; i < count; i++) {
      hiss(ctx, out, t, { d, f0: rnd(2500, 3100), g: g * (1 - i / (count * 1.4)), dur: 0.016, a: 0.001, q: 4 });
      d += step; step *= grow;
    }
  }

  def('grapple_fire', 0.12, (ctx, out, t) => {
    const k = rnd(0.95, 1.05);
    beep(ctx, out, t, { f0: 185 * k, f1: 48, g: 0.3, dur: 0.14 });                            /* pneumatic thunk */
    hiss(ctx, out, t, { type: 'lowpass', f0: 2600 * k, f1: 300, g: 0.23, a: 0.0015, dur: 0.11 });
    hiss(ctx, out, t, { d: 0.015, type: 'highpass', f0: 3600, f1: 2400, g: 0.06, a: 0.008, dur: 0.13 });
    clang(ctx, out, t, 520 * k, 0.06, 0.09, 0, 3);
    whizz(ctx, out, t, { d: 0.025, f0: 1600 * k, f1: 4600 * k, g: 0.3, dur: 0.27, r0: 70, r1: 120 }); /* cable */
  });

  def('grapple_hit', 0.08, (ctx, out, t) => {
    const k = rnd(0.95, 1.05);
    hiss(ctx, out, t, { type: 'highpass', f0: 2200, g: 0.16, a: 0.0006, dur: 0.02 });
    clang(ctx, out, t, 610 * k, 0.16, 0.33, 0);
    thud(ctx, out, t, 0.16, 175 * k, 0.09);
    clang(ctx, out, t, 915 * k, 0.04, 0.12, 0.045, 2);                                         /* claws bite */
  });

  def('grapple_reel', 0.15, (ctx, out, t) => {
    const k = rnd(0.96, 1.04);
    beep(ctx, out, t, { type: 'sawtooth', f0: 130 * k, f1: 390 * k, g: 0.045, dur: 0.17, a: 0.03 });
    beep(ctx, out, t, { type: 'triangle', f0: 260 * k, f1: 780 * k, g: 0.055, dur: 0.18, a: 0.03 });
    ratchet(ctx, out, t, 0, 0.04, 0.8, 5, 0.12);
  });

  def('grapple_release', 0.1, (ctx, out, t) => {
    const k = rnd(0.95, 1.05);
    beep(ctx, out, t, { type: 'triangle', f0: 720 * k, f1: 170 * k, g: 0.12, dur: 0.24, wob: 24, depth: 70 }); /* spring unwind */
    ratchet(ctx, out, t, 0.01, 0.024, 1.3, 6, 0.11);                                           /* drum slowing */
    hiss(ctx, out, t, { f0: 2600 * k, f1: 800, g: 0.055, a: 0.01, dur: 0.2, q: 2 });
    hiss(ctx, out, t, { type: 'highpass', f0: 3000, g: 0.07, a: 0.0006, dur: 0.016 });
  });

  def('grapple_miss', 0.15, (ctx, out, t) => {
    const k = rnd(0.95, 1.05);
    whizz(ctx, out, t, { f0: 3800 * k, f1: 750, g: 0.36, dur: 0.26, r0: 100, r1: 28 });
    ratchet(ctx, out, t, 0.07, 0.038, 1.22, 4, 0.11);
    thud(ctx, out, t, 0.12, 115 * k, 0.08, 0.25);                                              /* empty clunk home */
  });

  /* ---------------------------------------------------------------- sludge and timing */
  def('sludge', 0.4, (ctx, out, t) => {
    hiss(ctx, out, t, { type: 'lowpass', f0: 1900, f1: 220, g: 0.34, a: 0.008, dur: 0.34, q: 1 });   /* splash */
    beep(ctx, out, t, { f0: 150, f1: 46, g: 0.22, dur: 0.22 });
    hiss(ctx, out, t, { d: 0.05, type: 'highpass', f0: 3800, f1: 6200, g: 0.055, a: 0.05, dur: 0.75 }); /* fizz */
    for (let i = 0; i < 16; i++) {                                                              /* bubbles popping */
      const d = 0.06 + Math.pow(i / 16, 1.2) * 0.62 + rnd(0, 0.03), f = rnd(280, 950);
      beep(ctx, out, t, { d, f0: f, f1: f * rnd(1.6, 2.3), g: 0.07 * (1 - i / 20), dur: rnd(0.028, 0.055) });
      hiss(ctx, out, t, { d: d + 0.01, f0: rnd(4000, 7500), g: 0.03, dur: 0.014, a: 0.001, q: 3 });
    }
  });

  def('tech_ok', 0.04, (ctx, out, t) => {
    beep(ctx, out, t, { f0: 1760, g: 0.085, dur: 0.045, a: 0.0015 });
    beep(ctx, out, t, { d: 0.028, f0: 2637, g: 0.06, dur: 0.06, a: 0.0015 });
  });
  def('tech_miss', 0.04, (ctx, out, t) => {
    beep(ctx, out, t, { type: 'triangle', f0: 330, f1: 230, g: 0.1, dur: 0.07, a: 0.002 });
    hiss(ctx, out, t, { type: 'lowpass', f0: 900, f1: 400, g: 0.045, dur: 0.035 });
  });

  /* ---------------------------------------------------------------- loops */
  if (!A.defineLoop) return;

  /* The shared part of every loop: a level gain that glides, fades itself out when the calls stop, and never jumps. */
  function voice(ctx, out, build) {
    const amp = ctx.createGain();
    amp.gain.value = 0;
    amp.connect(out);
    const shape = build(amp);
    let lastV = -1, lastT = -1;
    return {
      level(v) {
        v = isFinite(v) ? clamp(v, 0, 1) : 0;
        const t = ctx.currentTime;
        if (Math.abs(v - lastV) < 0.012 && (v > 0) === (lastV > 0) && t - lastT < 0.08) return;
        lastV = v; lastT = t;
        const g = amp.gain;
        g.cancelScheduledValues(t);
        g.setTargetAtTime(v > 0 ? shape.gain(v) : 0, t, v > 0 ? shape.rise : shape.fall);
        if (v > 0) { g.setTargetAtTime(0, t + 0.25, shape.fall); shape.tune(v, t); }
      }
    };
  }
  function source(ctx, buf, rate, offset) {
    const s = ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.playbackRate.value = rate || 1;
    s.start(ctx.currentTime, (offset || 0) % buf.duration);
    return s;
  }
  function node(ctx, type, freq, q) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q == null ? 0.7 : q; return f; }
  function gainNode(ctx, v, to) { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }
  function osc(ctx, type, freq) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.start(); return o; }
  const chain = (...n) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); };

  /* wind: this is how speed is felt. Louder and much brighter as the value rises. */
  A.defineLoop('wind', (ctx, out) => voice(ctx, out, (amp) => {
    const tone = node(ctx, 'lowpass', 260, 0.5);
    const floor = node(ctx, 'highpass', 90, 0.5);
    chain(tone, floor, amp);
    const air = node(ctx, 'bandpass', 900, 3.2), airGain = gainNode(ctx, 0, amp);   /* rush past the ears */
    air.connect(airGain);
    const buf = pink(ctx);
    [-0.65, 0.65].forEach((pan, i) => {
      const s = source(ctx, buf, i ? 1.13 : 0.97, i * 1.7);
      const gust = gainNode(ctx, 1);
      const lfo = osc(ctx, 'sine', i ? 0.71 : 0.47), depth = gainNode(ctx, 0.17);
      chain(lfo, depth); depth.connect(gust.gain);
      s.connect(gust);
      let end = gust;
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; gust.connect(p); end = p; }
      end.connect(tone);
      gust.connect(air);
    });
    return {
      rise: 0.09, fall: 0.11,
      gain: (v) => 0.28 * Math.pow(v, 1.35),
      tune(v, t) {
        tone.frequency.setTargetAtTime(260 + 3600 * Math.pow(v, 1.5), t, 0.1);
        air.frequency.setTargetAtTime(650 + 1500 * v, t, 0.12);
        airGain.gain.setTargetAtTime(0.55 * v * v, t, 0.1);
      }
    };
  }));

  /* slide: a gritty scrape of armour on the deck */
  A.defineLoop('slide', (ctx, out) => voice(ctx, out, (amp) => {
    const buf = grit(ctx), a = source(ctx, buf, 1, 0), b = source(ctx, buf, 0.43, 0.9);
    const body = node(ctx, 'bandpass', 1500, 0.8);
    chain(a, body, gainNode(ctx, 0.95, amp));
    const low = node(ctx, 'lowpass', 280, 0.9);
    chain(b, low, gainNode(ctx, 1.1, amp));
    const sing = node(ctx, 'bandpass', 3100, 9);                                      /* steel singing */
    chain(a, sing, gainNode(ctx, 0.3, amp));
    return {
      rise: 0.04, fall: 0.06,
      gain: (v) => 0.13 + 0.27 * v,
      tune(v, t) {
        body.frequency.setTargetAtTime(1000 + 1500 * v, t, 0.08);
        sing.frequency.setTargetAtTime(2500 + 1200 * v, t, 0.1);
        a.playbackRate.setTargetAtTime(0.75 + 0.55 * v, t, 0.08);
      }
    };
  }));

  /* wall run: quick boots on metal and the drag of a shoulder */
  A.defineLoop('wallrun', (ctx, out) => voice(ctx, out, (amp) => {
    const feet = source(ctx, boots(ctx), 1, 0);
    chain(feet, node(ctx, 'lowpass', 4200, 0.5), gainNode(ctx, 1, amp));
    const drag = source(ctx, grit(ctx), 0.9, 0.4), band = node(ctx, 'bandpass', 2100, 1.2);
    chain(drag, band, gainNode(ctx, 0.3, amp));
    return {
      rise: 0.025, fall: 0.05,
      gain: (v) => 0.17 + 0.15 * v,
      tune(v, t) {
        feet.playbackRate.setTargetAtTime(0.88 + 0.3 * v, t, 0.08);
        band.frequency.setTargetAtTime(1700 + 900 * v, t, 0.1);
      }
    };
  }));

  /* reel: the cable motor, whining higher the harder it pulls */
  A.defineLoop('reel', (ctx, out) => voice(ctx, out, (amp) => {
    const chop = gainNode(ctx, 0.78, amp);                                            /* gear teeth */
    const teeth = osc(ctx, 'triangle', 38), bite = gainNode(ctx, 0.22);
    teeth.connect(bite); bite.connect(chop.gain);
    const lp = node(ctx, 'lowpass', 1100, 2.5);
    lp.connect(chop);
    const low = osc(ctx, 'sawtooth', 170), mid = osc(ctx, 'triangle', 340), high = osc(ctx, 'sine', 1010);
    chain(low, gainNode(ctx, 0.42, lp));
    chain(mid, gainNode(ctx, 0.6, lp));
    chain(high, gainNode(ctx, 0.14, chop));
    const cable = source(ctx, white(ctx), 1, 0.3), band = node(ctx, 'bandpass', 2600, 5);
    chain(cable, band, gainNode(ctx, 0.35, chop));
    return {
      rise: 0.04, fall: 0.05,
      gain: (v) => 0.052 + 0.044 * v,
      tune(v, t) {
        const f = 150 + 330 * v;
        low.frequency.setTargetAtTime(f, t, 0.09);
        mid.frequency.setTargetAtTime(f * 2.01, t, 0.09);
        high.frequency.setTargetAtTime(f * 5.93, t, 0.09);
        teeth.frequency.setTargetAtTime(32 + 56 * v, t, 0.09);
        lp.frequency.setTargetAtTime(850 + 2000 * v, t, 0.09);
        band.frequency.setTargetAtTime(2000 + 2400 * v, t, 0.09);
      }
    };
  }));
})();
