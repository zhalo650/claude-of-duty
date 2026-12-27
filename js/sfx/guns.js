'use strict';
/* Scrap Storm: gun sounds.
   Every sound is built ONCE into a few short AudioBuffers (recordings and synthesis mixed, filtered and saturated here in
   JS), so playing one costs two nodes (source + gain) even at 12 shots a second on a phone. Each buffer starts and ends
   at zero (no clicks) and is normalised to its own peak, which is where the loudness balance between guns is set.
   A shot is layered: click + crack, saturated mid "bark", pitch-dropping body thump, the action cycling a few
   milliseconds later, then a tail and early reflections for the space.
   Reload foley is timed to the hands: a step's sound plays at the rules' step time, which is when the part SEATS, so its
   loud hit sits at the start of the buffer; what the hand does just before (pulling a bolt, sliding a rocket in) is its
   own buffer, scheduled ahead from the step before. A name with ':gun' is that gun's own version of the sound.
   The mechanical timeline (contract 19.5): every act of the hands has its own sound, listed per gun in TIMELINE below at
   the animation's own moment (js/vm/*.js). Each is scheduled from the rules' step before it, so it cannot drift far.
   Samples: SAMPLES lists files under assets/sfx/ by role. They are fetched and decoded as the page loads; until a role
   is ready (or if it never arrives) the synthesized layer stands in.
   Also wired here, from events: the lock-back on the last round, the dry-ringing rounds before it, and the scope clicks.
   The Twin Rivets (contract 19.3, G.ws.akimbo): shots, reload parts, casings and slides sit a little to their own side,
   and each hand's pistol has its own takes. Callers do not pass a pan for these: it is added here.
   SS.sfxGuns.prepare(done) renders every take without playing anything (it also starts by itself as the page loads). */
(function () {
  const SS = window.SS, A = SS.audio;
  if (!A || !A.define) return;

  let SR = 48000;
  let own = null;                                     /* a private generator while sounds are rendered ahead of need (see prewarm) */
  const TAU = Math.PI * 2, R = () => (own ? own() : Math.random());   /* read at call time: the test harness swaps Math.random around audio work */
  const rnd = (a, b) => a + (b - a) * R();

  /* ---------------- synthesis toolkit (writes into a Float32Array d) ---------------- */
  /* biquad coefficients, RBJ cookbook */
  function coef(type, f, q) {
    const w = TAU * Math.min(f, SR * 0.45) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
    let b0, b1, b2;
    if (type === 'ls') {                              /* low shelf: q is the gain in dB (slope 1) */
      const A2 = Math.pow(10, q / 40), r = 2 * Math.sqrt(A2) * Math.sin(w) / Math.SQRT2, m = A2 - 1, p = A2 + 1, z = p + m * c + r;
      return [A2 * (p - m * c + r) / z, 2 * A2 * (m - p * c) / z, A2 * (p - m * c - r) / z, -2 * (m + p * c) / z, (p + m * c - r) / z];
    }
    if (type === 'pk') {                              /* a bell at f: q is the gain in dB */
      const A2 = Math.pow(10, q / 40), a = Math.sin(w) / 1.6, a1 = 1 + a / A2;
      return [(1 + a * A2) / a1, -2 * c / a1, (1 - a * A2) / a1, -2 * c / a1, (1 - a / A2) / a1];
    }
    if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; }
    else if (type === 'hp') { b1 = -(1 + c); b0 = b2 = -b1 / 2; }
    else { b0 = al; b1 = 0; b2 = -al; }
    return [b0 / a0, b1 / a0, b2 / a0, -2 * c / a0, (1 - al) / a0];
  }
  /* envelope: linear attack, exponential decay (tau), 4 ms fade at the end of the layer */
  function env(i, n, att, tau) {
    let e = i < att ? i / att : Math.exp(-(i - att) / tau);
    const left = n - 1 - i, f = SR * 0.004;
    if (left < f) e *= left / f;
    return e;
  }
  /* filtered noise: o = { g, type, f0, f1, q, att, tau, dur, drive, am (rattle rate, Hz) } */
  function noise(d, t, o) {
    const s = Math.round(t * SR), att = Math.max(8, (o.att || 0.0004) * SR), tau = (o.tau || 0.03) * SR;
    const n = Math.min(d.length - s, Math.round((o.dur || (o.att || 0) + (o.tau || 0.03) * 6) * SR));
    const f0 = o.f0, f1 = o.f1 || f0, q = o.q || 0.8, type = o.type || 'bp', tmp = new Float32Array(Math.max(0, n));
    let c, x1 = 0, x2 = 0, y1 = 0, y2 = 0, pk = 1e-6, am = 1;
    for (let i = 0; i < n; i++) {
      if (!(i & 31)) c = coef(type, f0 * Math.pow(f1 / f0, i / n), q);
      const x = R() * 2 - 1, y = c[0] * x + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      if (o.am && !(i % Math.round(SR / o.am))) am = rnd(0.15, 1);
      tmp[i] = y * am; if (Math.abs(y) > pk) pk = Math.abs(y);
    }
    const k = o.drive || 0, norm = k ? 1 / Math.tanh(k) : 1;
    for (let i = 0; i < n; i++) {
      let v = tmp[i] / pk;
      if (k) v = Math.tanh(v * k) * norm;
      d[s + i] += v * o.g * env(i, n, att, tau);
    }
  }
  /* oscillator with a falling or rising pitch: o = { g, f0, f1, sweep (s), att, tau, dur, wave, drive } */
  function tone(d, t, o) {
    const s = Math.round(t * SR), att = Math.max(16, (o.att || 0.001) * SR), tau = (o.tau || 0.05) * SR;
    const n = Math.min(d.length - s, Math.round((o.dur || (o.att || 0) + (o.tau || 0.05) * 6) * SR));
    const f0 = o.f0, f1 = o.f1 || f0, sw = (o.sweep || 0.05) * SR, k = o.drive || 0, norm = k ? 1 / Math.tanh(k) : 1;
    let p = 0;
    for (let i = 0; i < n; i++) {
      p += (f1 + (f0 - f1) * Math.exp(-i / sw)) / SR;
      const u = p - Math.floor(p);
      let v = o.wave === 'saw' ? u * 2 - 1 : o.wave === 'tri' ? 1 - 4 * Math.abs(u - 0.5) : o.wave === 'sq' ? (u < 0.5 ? 0.7 : -0.7) : Math.sin(u * TAU);
      if (k) v = Math.tanh(v * k) * norm;
      d[s + i] += v * o.g * env(i, n, att, tau);
    }
  }
  /* metal on metal: a full-band contact spike, the two parts ringing briefly, the dull weight behind them */
  function strike(d, t, g, f, ring) {
    const k = rnd(0.95, 1.05), r = ring || 0.01;
    noise(d, t, { g: g, type: 'hp', f0: 1400, att: 0.0001, tau: 0.0007, dur: 0.008 });
    noise(d, t, { g: g * 0.75, f0: f * 1.5, q: 0.7, tau: 0.0028 });
    tone(d, t, { g: g * 0.26, f0: f * k, att: 0.0002, tau: r * 0.6, dur: r * 4 });
    tone(d, t, { g: g * 0.15, f0: f * 2.76 * k, att: 0.0002, tau: r * 0.4, dur: r * 3 });
    noise(d, t, { g: g * 0.5, type: 'lp', f0: 650, tau: 0.006 });
    tone(d, t, { g: g * 0.28, f0: f * 0.17, f1: f * 0.11, sweep: 0.008, tau: 0.007 });
  }
  /* a part that stops never stops once: it bounces a few milliseconds later */
  function clack(d, t, g, f, ring) {
    strike(d, t, g, f, ring);
    strike(d, t + rnd(0.0028, 0.0055), g * 0.32, f * rnd(1.2, 1.45), (ring || 0.01) * 0.5);
  }
  /* steel sliding on steel: grainy friction, with the small ticks of the parts passing each other */
  function scrape(d, t, dur, g, f0, f1) {
    noise(d, t, { g: g, f0: f0, f1: f1, q: 1.6, att: dur * 0.3, tau: dur * 0.6, dur: dur, am: 480 });
    for (let u = rnd(0.004, 0.012); u < dur - 0.004; u += rnd(0.006, 0.017)) {
      noise(d, t + u, { g: g * rnd(0.12, 0.34), type: 'hp', f0: rnd(2200, 4200), tau: 0.0005, dur: 0.004 });
    }
  }

  /* ---------------- recordings (contract 19.5) ----------------
     role: [files under assets/sfx/]. A role with no file, or whose file has not arrived, is simply synthesized. */
  const BASE = 'assets/sfx/';
  const SAMPLES = {
    /* [file, the millisecond of the file where the part strikes: that moment is put where the hands do it] */
    pistol_shot: [['pistol_shot_1', 3], ['pistol_shot_2', 3], ['pistol_shot_3', 3]],
    pistol_heavy: [['pistol_heavy_1', -1, 0.9], ['pistol_heavy_2', -1, 0.9]],       /* -1: found in the file itself (and so many ms after it) */
    smg_snap: [['smg_snap_1', -1], ['smg_snap_2', -1], ['smg_snap_3', -1], ['smg_snap_4', -1], ['smg_snap_5', -1]],
    shotgun_shot: [['shotgun_shot_1', 5], ['shotgun_shot_2', 4]],
    rail_shot: [['rifle_heavy_shot_1', 4], ['rifle_heavy_shot_2', 4]],
    dry: [['dry_fire_1', 5], ['dry_fire_2', 5], ['dry_fire_3', 5]],
    mag_catch: [['safety_click_1', 4], ['selector_click_smg_1', 199]],
    mag_out: [['pistol_mag_out_1', 9], ['pistol_mag_out_2', 9]],
    mag_in: [['pistol_mag_in_1', 66], ['pistol_mag_in_2', 41]],
    slide_release: [['pistol_slide_release_1', 12], ['pistol_slide_release_2', 19]],
    slide_home: [['pistol_slide_release_3', 20]],
    slide_lock: [['pistol_slide_lock_1', 43], ['pistol_slide_lock_2', 11], ['pistol_slide_lock_3', 27]],
    smg_mag_out: [['smg_mag_out_1', 2]],
    smg_mag_in: [['smg_mag_in_1', 151], ['smg_mag_in_2', 178]],
    rifle_mag_out: [['rifle_mag_out_1', 171]],
    rifle_mag_in: [['rifle_mag_in_1', 335]],
    bolt_pull: [['rifle_bolt_pull_1', 196], ['smg_bolt_pull_2', 225]],
    bolt_rack: [['rifle_bolt_release_1', 7]],
    latch: [['latch_heavy_3', 6]],
    /* pump guns opening and closing against their stops, and an ejector rod's stroke: the nearest cleared takes to a
       break-action (the library has none) */
    break_open: [['break_open_1', 111], ['break_open_2', 159]],
    break_close: [['break_close_1', 4], ['break_close_2', 4]],
    shell_eject: [['shell_eject_1', 5], ['shell_eject_2', 4]],
    /* the rail's handle: a full-bore rifle bolt, matching the report */
    heavy_bolt_back: [['heavy_bolt_back_1', 172]],
    heavy_bolt_home: [['heavy_bolt_home_1', 79]],
    /* leather and cloth */
    holster: [['holster_draw_2', 195]],
    cloth: [['cloth_rustle_1', 56], ['cloth_rustle_2', 55], ['cloth_rustle_3', 91]],
    shell_in: [['shell_insert_real_2', 81], ['shell_insert_real_3', 34], ['shell_insert_real_4', 7]],
    rocket_in: [['rocket_load_1', 372], ['rocket_load_2', 294], ['rocket_load_3', 317]],
    brass: [],
    shell_drop: []
  };
  const decoded = {};                                 /* role -> [Float32Array at 48 kHz, peak 1] */
  const wants = {};                                   /* sound name -> { role: 1 }: who to build again when a role lands */
  let building = '', take = 0;
  /* mix this take of a recording into d so that its strike lands at t. false: not there (the caller synthesizes) */
  let recorded = false;
  function smp(d, t, role, g, rate, pick) {
    (wants[building] || (wants[building] = {}))[role] = 1;
    const list = decoded[role];
    if (!list || !list.length) return false;
    const c = list[(pick === undefined ? take : pick) % list.length], x = c.x, r = rate || 1, step = r * 48000 / SR;
    const at = Math.max(t, 0.004), pre = Math.min(c.hit, at * r);              /* seconds of the file before the strike */
    const from = (c.hit - pre) * 48000, s = Math.round((at - pre / r) * SR);
    const n = Math.min(d.length - s, Math.floor((x.length - 1 - from) / step)), fade = SR * 0.012, rise = SR * 0.0015;
    for (let i = 0; i < n; i++) {
      const u = from + i * step, j = u | 0, f = u - j;
      let v = x[j] + (x[j + 1] - x[j]) * f;
      if (i < rise) v *= i / rise;
      if (n - i < fade) v *= (n - i) / fade;
      d[s + i] += v * g;
    }
    recorded = true;
    return true;
  }
  /* early reflections: a few darker, quieter copies of what is there, so a shot has a place around it */
  function space(d, taps, amt, cut) {
    const src = d.slice(), a = 1 - Math.exp(-TAU * cut / SR);
    taps.forEach((tap, k) => {
      const off = Math.round(tap * rnd(0.93, 1.07) * SR), g = amt * Math.pow(0.7, k);
      let lp = 0;
      for (let i = 0; i + off < d.length; i++) { lp += a * (src[i] - lp); d[i + off] += lp * g; }
    });
  }

  /* ---------------- finishing: applied to a finished take, after its saturation ----------------
     Both measure what is already there and mix in by energy, so a recording and its stand-in come out alike. */
  const energy = (x, n) => { let e = 1e-9; for (let i = 0; i < n; i++) e += x[i] * x[i]; return e; };
  function shelf(d, f, db, bell) {                    /* one biquad over the whole take: a low shelf (or a bell) of db, or 'hp' */
    const c = db === 'hp' ? coef('hp', f, 0.7) : coef(bell ? 'pk' : 'ls', f, db);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < d.length; i++) {
      const x = d[i], y = c[0] * x + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y; d[i] = y;
    }
  }
  /* the crack of a shot: a hard 2 to 9 kHz burst at the muzzle, gone within 30 ms (nothing is added to the tail).
     `share` is how much of those 30 ms should lie above 6 kHz. */
  function crackle(d, share, crisp) {               /* crisp: a shot of the crisp kind: earlier, shorter, more of it at 4 to 7 kHz */
    const head = Math.min(d.length, Math.round(0.03 * SR)), x = new Float32Array(head);
    const at = crisp ? SNAP : LEAD, cut = crisp ? 3500 : 6000;
    noise(x, at, { g: 1, f0: crisp ? 6200 : 7600, f1: crisp ? 4900 : 6200, q: 0.9, att: 0.00005, tau: crisp ? 0.0032 : 0.0042, dur: 0.022, drive: 2.5 });
    noise(x, at, { g: 0.55, f0: crisp ? 3900 : 3200, q: 0.7, att: 0.00005, tau: 0.0022, dur: 0.012, drive: 2 });
    /* how much of the burst it takes, from what this take already has up there */
    const top = (y) => { const h = y.slice(0, head); shelf(h, cut, 'hp'); shelf(h, cut, 'hp'); return energy(h, head); };
    const need = share * energy(d, head) - top(d), gain = top(x) - share * energy(x, head);
    if (need <= 0 || gain <= 0) return;
    const k = Math.min(2.4, Math.sqrt(need / gain));
    for (let i = 0; i < head; i++) d[i] += x[i] * k;
  }
  /* trimming the boom and adding a sharp peak would both leave a shot quieter once it is set to its peak again. So the
     body is first driven as dense as `dB` (the level of its first 100 ms under its peak), and only the tips of the burst
     are rounded off after it: the crack sits on top instead of pushing everything else down. */
  function dense(d, dB) {
    const n = Math.min(d.length, Math.round(0.1 * SR)), want = Math.pow(10, dB / 10) * n;
    let pk = 1e-6, k = 0.6;
    for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > pk) pk = Math.abs(d[i]);
    for (; k < 7; k *= 1.2) {
      const t = 1 / Math.tanh(k);
      let e = 0;
      for (let i = 0; i < n; i++) { const v = Math.tanh(d[i] / pk * k) * t; e += v * v; }
      if (e >= want) break;
    }
    const t = 1 / Math.tanh(k);
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] / pk * k) * t;
  }
  function limit(d, knee, max) {
    const room = max - knee;
    for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > knee) d[i] = Math.sign(d[i]) * (knee + room * Math.tanh((a - knee) / room)); }
  }
  /* the weight of a part in the hand: a 300 to 1200 Hz knock at each place something strikes.
     hits: [seconds, strength, Hz]. `share` is the knock's part of the whole sound. */
  function knock(d, hits, share) {
    const n = Math.min(d.length, 16384), x = new Float32Array(d.length), k0 = rnd(0.94, 1.06);
    for (const h of hits) {
      const t = h[0], g = h[1], f = h[2] * k0;       /* mostly filtered noise, so it reads as a clunk and not as a note */
      tone(x, t, { g: g * 0.5, f0: f * 1.1, f1: f, sweep: 0.006, att: 0.0005, tau: 0.009 });
      tone(x, t, { g: g * 0.22, f0: f * 2.31, att: 0.0004, tau: 0.006 });
      noise(x, t, { g: g, f0: f * 1.35, q: 1.3, tau: 0.012 });
      noise(x, t, { g: g * 0.7, f0: f * 0.75, q: 1.4, tau: 0.016 });
    }
    const k = Math.sqrt(share * energy(d, n) / ((1 - share) * energy(x, n)));
    for (let i = 0; i < d.length; i++) d[i] += x[i] * k;
  }

  /* ---------------- the guns ----------------
     A shot, in layers: the striker a few milliseconds ahead, the crack (a pressure spike and bright noise), the body by
     calibre, the action cycling, then the place it is fired in. A recording, when there is one, is the crack and body. */
  const LEAD = 0.007;
  function striker(d, g, f) { strike(d, 0, g, f, 0.004); }
  function shot(d, o, t) {
    const b = t === undefined ? LEAD : t;
    noise(d, b, { g: o.click * 1.3, type: 'hp', f0: 900, att: 0.00005, tau: 0.0009, dur: 0.008 });
    noise(d, b, { g: o.crack, type: 'hp', f0: o.crackF, tau: o.crackT, drive: 2 });
    noise(d, b + 0.001, { g: o.bark, f0: o.barkF, f1: o.barkF * 0.5, q: 0.8, tau: o.barkT, drive: 3.5 });
    tone(d, b, { g: o.thump, f0: o.th0, f1: o.th1, sweep: o.sweep, tau: o.thumpT, drive: 1.6 });
    noise(d, b + 0.004, { g: o.tail, type: 'lp', f0: o.tailF, f1: o.tailF * 0.12, q: 0.7, att: 0.008, tau: o.tailT });
  }

  const S = {};
  /* name: [seconds, peak, variants, saturation, build, pitch jitter, minimum gap] */
  /* The Rivet, its pair and the Buzzsaw are built the crisp way: here only the recorded report is laid down; the punch,
     the action and the crack go on afterwards, one by one, in `crisp` (below), so none of them is squashed by another.
     They start SNAP seconds in: nothing is heard before the crack. */
  const SNAP = 0.005;
  const rivet = (rate) => (d) => {                    /* a .45 for the weight, a 9 mm over it for the edge: 2 x 3 takes */
    if (smp(d, SNAP, 'pistol_heavy', 1, rate)) {
      const top = new Float32Array(d.length);
      if (smp(top, SNAP - 0.0009, 'pistol_shot', 0.7, rate * 1.06, take >> 1)) { shelf(top, 1500, 'hp'); for (let i = 0; i < d.length; i++) d[i] += top[i]; }
    } else shot(d, { click: 1.4, crack: 1.5, crackF: 2400 * rate, crackT: 0.006, bark: 0.95, barkF: 1700 * rate, barkT: 0.016, thump: 0.4, th0: 240, th1: 95, sweep: 0.016, thumpT: 0.025, tail: 0.16, tailF: 3200, tailT: 0.05 }, SNAP);
  };
  S.fire_pistol = [0.42, 0.9, 6, 2.2, rivet(1), 0.025, 0.05];
  S.fire_smg = [0.2, 0.7, 10, 2.4, (d) => {           /* five recordings, each at two speeds */
    if (!smp(d, SNAP, 'smg_snap', 1, take < 5 ? 1.02 : 1.1)) shot(d, { click: 0.9, crack: 0.95, crackF: 3200, crackT: 0.004, bark: 0.9, barkF: 2300, barkT: 0.009, thump: 0.35, th0: 230, th1: 115, sweep: 0.012, thumpT: 0.014, tail: 0.1, tailF: 3800, tailT: 0.02 }, SNAP);
  }, 0.03, 0.05];
  S.fire_shotgun = [1.8, 1.05, 3, 2.4, (d) => {
    striker(d, 0.35, 2100);
    const rec = smp(d, LEAD, 'shotgun_shot', 1.7);
    if (!rec) {
      shot(d, { click: 0.9, crack: 1.0, crackF: 1300, crackT: 0.012, bark: 1.0, barkF: 620, barkT: 0.07, thump: 1.25, th0: 170, th1: 40, sweep: 0.06, thumpT: 0.15, tail: 0.6, tailF: 2600, tailT: 0.3 });
      noise(d, LEAD, { g: 0.8, type: 'lp', f0: 5200, f1: 250, tau: 0.09, drive: 3 });
      noise(d, 0.1, { g: 0.22, type: 'lp', f0: 700, f1: 120, att: 0.08, tau: 0.36 });
    }
    tone(d, LEAD, { g: rec ? 0.36 : 0.5, wave: 'tri', f0: 120, f1: 46, sweep: 0.08, tau: 0.13 });      /* the thump under it */
    noise(d, LEAD, { g: 0.3, f0: 420, f1: 260, q: 0.9, tau: 0.045, drive: 2.5 });                      /* the chest of it */
    space(d, [0.093, 0.181, 0.317, 0.479], 0.29, 900);
  }, 0.035, 0.1];
  S.fire_launcher = [1.1, 0.92, 3, 1.5, (d) => {
    striker(d, 0.45, 1500);
    if (!smp(d, LEAD, 'launcher_shot', 1.4)) {
      noise(d, LEAD, { g: 0.55, type: 'hp', f0: 1500, tau: 0.004 });
      tone(d, LEAD, { g: 1.1, f0: 210, f1: 52, sweep: 0.05, att: 0.004, tau: 0.11 });                   /* thump */
      noise(d, LEAD, { g: 0.75, f0: 310, f1: 190, q: 5, att: 0.008, tau: 0.09, drive: 2 });             /* the tube */
      tone(d, LEAD, { g: 0.25, wave: 'tri', f0: 420, f1: 230, sweep: 0.08, tau: 0.07 });
    }
    noise(d, 0.035, { g: 0.4, f0: 4200, f1: 900, q: 0.9, att: 0.06, tau: 0.24, am: 400 });              /* the rocket leaving */
    clack(d, 0.085, 0.14, 1100, 0.02);
    space(d, [0.11, 0.23, 0.39], 0.18, 800);
  }, 0.03, 0.1];
  S.fire_rail = [1.4, 0.95, 3, 1.9, (d) => {
    striker(d, 0.4, 2400);
    if (smp(d, LEAD, 'rail_shot', 1.7)) tone(d, LEAD, { g: 0.4, f0: 140, f1: 38, sweep: 0.05, tau: 0.13 });
    else {
      noise(d, LEAD, { g: 1.7, type: 'hp', f0: 900, att: 0.00005, tau: 0.001, dur: 0.009 });
      noise(d, LEAD, { g: 1.5, type: 'hp', f0: 2600, tau: 0.012, drive: 3 });
      tone(d, LEAD, { g: 0.8, f0: 150, f1: 36, sweep: 0.05, tau: 0.13 });
    }
    tone(d, LEAD, { g: 0.5, wave: 'saw', f0: 4800, f1: 160, sweep: 0.075, tau: 0.13, drive: 2.5 });      /* the discharge */
    tone(d, LEAD + 0.002, { g: 0.26, wave: 'sq', f0: 2350, f1: 92, sweep: 0.11, tau: 0.17 });
    noise(d, LEAD + 0.003, { g: 0.95, f0: 6200, f1: 900, q: 1.8, tau: 0.13, am: 900, drive: 2 });
    for (let i = 0; i < 46; i++) { const t = 0.06 + Math.pow(R(), 1.6) * 0.8; noise(d, t, { g: 0.3 * (1 - t) * rnd(0.3, 1), f0: rnd(2500, 8000), q: 2, tau: 0.0018 }); }
    noise(d, 0.05, { g: 0.16, type: 'hp', f0: 4500, att: 0.05, tau: 0.24, am: 120 });
    clack(d, 0.032, 0.24, 1600, 0.012); clack(d, 0.082, 0.3, 1100, 0.016);                              /* bolt and flaps */
    space(d, [0.083, 0.171, 0.293, 0.47], 0.22, 2200);
  }, 0.02, 0.1];
  S.rail_charge = [0.54, 0.4, 2, 0, (d) => {
    const n = d.length;
    let p = 0, p2 = 0, p3 = 0, trem = 0, lp = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n, f = 190 * Math.pow(15, u * u * 0.45 + u * 0.55);
      p += f / SR; p2 += f * 2.012 / SR; p3 += 55 * (1 + u) / SR; trem += (14 + 70 * u) / SR;
      lp += 0.35 * ((p % 1) * 2 - 1 - lp);
      const v = lp * 0.5 + Math.sin(TAU * p2) * 0.32 + Math.sin(TAU * p * 3.99) * 0.16 * u + Math.sin(TAU * p3) * 0.25 + (R() * 2 - 1) * 0.12 * u * u;
      const e = Math.min(1, i / (SR * 0.02)) * (0.2 + 0.8 * u * u) * Math.min(1, (n - i) / (SR * 0.02));
      d[i] = v * e * (1 - 0.35 * (0.5 + 0.5 * Math.sin(TAU * trem)));
    }
  }, 0.008, 0.15];
  S.rail_vent = [0.85, 0.3, 2, 0, (d) => {
    clack(d, 0, 0.5, 1300, 0.03);
    noise(d, 0.02, { g: 0.7, type: 'hp', f0: 3600, f1: 2200, att: 0.035, tau: 0.22 });
    noise(d, 0.02, { g: 0.3, f0: 1500, f1: 500, att: 0.05, tau: 0.18 });
    for (let i = 0; i < 30; i++) { const t = 0.05 + R() * 0.65; noise(d, t, { g: 0.45 * (1 - t) * R(), f0: rnd(3000, 7000), q: 3, tau: 0.002 }); }
  }, 0.05];

  /* ---------------- the pair: two Rivets that are not quite alike ---------------- */
  /* right hand: a shade deeper and rounder; left hand: tighter and brighter, with a quicker slide */
  S['fire_pistol:akimbo0'] = [0.4, 0.88, 6, 2.2, rivet(0.94), 0.02, 0.05];
  S['fire_pistol:akimbo1'] = [0.4, 0.88, 6, 2.2, rivet(1.09), 0.02, 0.05];
  /* the unlock: two heavy clacks, one hand then the other, and a ring that climbs out of the second */
  S.akimbo_unlock = [0.95, 0.78, 1, 1.5, (d) => {
    const heavy = (t, f, g) => {
      noise(d, t, { g: 0.7 * g, type: 'hp', f0: 2800, tau: 0.003, drive: 2 });
      clack(d, t, 1.0 * g, f, 0.035);
      tone(d, t, { g: 1.0 * g, f0: 230, f1: 74, sweep: 0.022, tau: 0.05, drive: 1.5 });
      noise(d, t, { g: 0.45 * g, type: 'lp', f0: 1800, f1: 300, tau: 0.025 });
    };
    scrape(d, 0, 0.03, 0.25, 1400, 2600);
    heavy(0.028, 1050, 0.9); heavy(0.175, 860, 1.0);
    [[1, 0.3], [1.5, 0.2], [2.01, 0.14], [3.0, 0.07]].forEach((p) => {
      tone(d, 0.19, { g: p[1], f0: 620 * p[0], f1: 1480 * p[0], sweep: 0.2, att: 0.2, tau: 0.2, dur: 0.74 });
    });
    noise(d, 0.19, { g: 0.1, f0: 2500, f1: 8500, q: 2.5, att: 0.3, tau: 0.14, dur: 0.7 });
    clack(d, 0.47, 0.22, 3100, 0.02);
    space(d, [0.089, 0.167], 0.16, 2400);
  }, 0, 0.8];

  /* ---------------- reload and handling foley ----------------
     Where a sound is in UNDER (below), that sets its peak and the one written here is not used. */
  const rustle = (d, t, dur, g, f0, f1) => noise(d, t, { g: g, f0: f0, f1: f1, q: 0.8, att: dur * 0.4, tau: dur * 0.3, dur: dur, am: 90 });
  /* the trigger, then the striker falling on nothing */
  S.dry = [0.14, 0.2, 3, 0, (d) => { if (smp(d, 0, 'dry', 1)) return; clack(d, 0, 0.35, 3400, 0.003); clack(d, 0.018, 1.0, 2100, 0.008); }, 0.05];
  /* the thumb on the magazine catch: a small hard button, and the latch letting go */
  S.mag_catch = [0.12, 0.3, 3, 0, (d) => { if (smp(d, 0.012, 'mag_catch', 1)) return; strike(d, 0, 0.6, 3300, 0.004); clack(d, 0.017, 1.0, 2500, 0.007); }, 0.03];
  S.mag_out = [0.36, 0.35, 3, 1.2, (d) => {
    if (smp(d, 0, 'mag_out', 1)) return;
    clack(d, 0, 0.45, 1900, 0.006); scrape(d, 0.006, 0.085, 0.55, 2400, 1100); clack(d, 0.092, 0.7, 1050, 0.01);      /* slides, clears the well */
  }, 0.05];
  /* the magazine finding the well and riding up it (played just before it seats) */
  S.mag_guide = [0.13, 0.2, 3, 0, (d) => { strike(d, 0, 0.3, 2600, 0.004); scrape(d, 0.006, 0.075, 0.7, 1300, 2900); }, 0.05];
  /* the magazine seats as the step fires: the slap and the catch snapping into its notch */
  S.mag_in = [0.34, 0.42, 3, 1.5, (d) => {
    if (smp(d, 0.008, 'mag_in', 1)) return;
    noise(d, 0.004, { g: 0.55, type: 'lp', f0: 2400, f1: 500, tau: 0.01 });                             /* the palm */
    clack(d, 0.006, 1.0, 1150, 0.014); tone(d, 0.006, { g: 0.6, f0: 210, f1: 85, sweep: 0.02, tau: 0.028 }); clack(d, 0.034, 0.4, 2800, 0.005);
  }, 0.045];
  S['mag_out:smg'] = [0.34, 0.37, 3, 1.3, (d) => {
    if (smp(d, 0, 'smg_mag_out', 1)) return;
    clack(d, 0, 0.55, 1400, 0.008); scrape(d, 0.008, 0.09, 0.55, 1900, 800); clack(d, 0.1, 0.75, 750, 0.014);
  }, 0.05];
  S['mag_in:smg'] = [0.34, 0.44, 3, 1.6, (d) => {
    if (smp(d, 0.008, 'smg_mag_in', 1)) return;
    noise(d, 0.004, { g: 0.55, type: 'lp', f0: 1800, f1: 400, tau: 0.012 });
    clack(d, 0.006, 1.0, 820, 0.022); tone(d, 0.006, { g: 0.75, f0: 170, f1: 66, sweep: 0.025, tau: 0.04 }); clack(d, 0.048, 0.5, 2000, 0.007);
  }, 0.045];
  /* the energy cell: its charge winds down as it leaves, and winds up as the next one seats */
  S['mag_out:rail'] = [0.46, 0.33, 3, 0, (d) => {
    if (!smp(d, 0, 'rifle_mag_out', 1)) { clack(d, 0, 0.8, 1500, 0.012); scrape(d, 0.008, 0.11, 0.45, 2400, 1000); clack(d, 0.12, 0.45, 800, 0.012); }
    tone(d, 0.01, { g: 0.3, wave: 'tri', f0: 1150, f1: 170, sweep: 0.11, att: 0.008, tau: 0.13 });
    noise(d, 0.015, { g: 0.18, type: 'hp', f0: 3800, att: 0.01, tau: 0.05 });
  }, 0.05];
  S['mag_in:rail'] = [0.6, 0.44, 3, 1.4, (d) => {
    if (!smp(d, 0.008, 'rifle_mag_in', 1)) { clack(d, 0.006, 1.0, 880, 0.022); tone(d, 0.006, { g: 0.7, f0: 190, f1: 72, sweep: 0.02, tau: 0.04 }); clack(d, 0.04, 0.35, 2700, 0.006); }
    tone(d, 0.06, { g: 0.2, wave: 'tri', f0: 190, f1: 1250, sweep: 0.11, att: 0.1, tau: 0.09, dur: 0.4 });
    tone(d, 0.06, { g: 0.16, f0: 110, att: 0.12, tau: 0.1, dur: 0.45 });
  }, 0.045];
  /* a full rack: back against the stop, then home */
  S.slide_rack = [0.36, 0.42, 3, 1.4, (d) => {
        strike(d, 0, 0.3, 2800, 0.004); scrape(d, 0.006, 0.07, 0.55, 1800, 3800); clack(d, 0.078, 0.75, 1900, 0.01);
    scrape(d, 0.16, 0.045, 0.5, 3800, 2000); clack(d, 0.207, 1.0, 1450, 0.014);
  }, 0.04];
  /* the thumb trips the catch; the slide runs forward and slams shut 45 ms later, as it does on screen */
  S.slide_release = [0.24, 0.44, 3, 1.6, (d) => {
    if (smp(d, 0.044, 'slide_release', 1, 0.84)) { return; }      /* the catch, then the slam */
    clack(d, 0, 0.3, 3200, 0.004); scrape(d, 0.005, 0.036, 0.45, 3500, 2200); clack(d, 0.044, 1.0, 1650, 0.016);
    tone(d, 0.044, { g: 0.45, f0: 260, f1: 130, tau: 0.018 });
  }, 0.035];
  /* the slide slamming home after a shot (the shot itself carries the back stroke) */
  S.slide_home = [0.09, 0.36, 4, 1.2, (d) => { if (smp(d, 0, 'slide_home', 1)) return; clack(d, 0, 1.0, 2000, 0.008); noise(d, 0, { g: 0.3, type: 'lp', f0: 1500, tau: 0.008 }); }, 0.04];
  /* the hand has the handle at the back: bolt_pull is the way there, bolt_rack is letting it fly forward */
  S.bolt_pull = [0.24, 0.36, 3, 1.3, (d) => {
    if (smp(d, 0.132, 'bolt_pull', 1, 0.84)) return;
    clack(d, 0, 0.35, 2100, 0.006); scrape(d, 0.008, 0.12, 0.7, 1100, 2600); clack(d, 0.132, 0.95, 950, 0.016);
  }, 0.04];
  S.bolt_rack = [0.3, 0.44, 3, 1.5, (d) => {
    if (smp(d, 0.046, 'bolt_rack', 1, 0.84)) return;
    clack(d, 0, 0.3, 2600, 0.004); scrape(d, 0.004, 0.04, 0.55, 2600, 1300); clack(d, 0.046, 1.0, 1200, 0.022);
    tone(d, 0.046, { g: 0.45, f0: 230, f1: 100, sweep: 0.02, tau: 0.028 }); tone(d, 0.05, { g: 0.05, f0: 2750, tau: 0.045 });   /* the spring */
  }, 0.04];
  /* the rail's charging handle is a bigger thing: its own takes (the SMG and carbine ones stand in) */
  S['bolt_pull:rail'] = [0.3, 0.38, 3, 1.3, (d) => { if (smp(d, 0.132, 'heavy_bolt_back', 1)) return; S.bolt_pull[4](d); }, 0.04];
  S['bolt_rack:rail'] = [0.32, 0.46, 3, 1.5, (d) => {
    if (smp(d, 0.046, 'heavy_bolt_home', 1)) { tone(d, 0.046, { g: 0.25, f0: 200, f1: 90, sweep: 0.02, tau: 0.03 }); return; }
    S.bolt_rack[4](d);
  }, 0.04];
  /* the top lever (and any thumb latch): rolled over against its spring */
  S.lever = [0.3, 0.32, 3, 0, (d) => { if (smp(d, 0.034, 'latch', 1, 1.25)) return; strike(d, 0, 0.5, 2700, 0.005); scrape(d, 0.004, 0.025, 0.25, 1800, 2400); clack(d, 0.034, 1.0, 1800, 0.012); }, 0.05];
  /* lever over: the barrels drop on the hinge and hit the stop, on screen 0.18 s after the step */
  S.break_open = [0.45, 0.42, 3, 1.4, (d) => {
    if (smp(d, 0.165, 'break_open', 1)) {
      clack(d, 0, 0.35, 2200, 0.008); scrape(d, 0.03, 0.11, 0.12, 800, 450); tone(d, 0.167, { g: 0.35, f0: 240, f1: 110, sweep: 0.025, tau: 0.045 }); return;
    }
    clack(d, 0, 0.55, 2200, 0.008); scrape(d, 0.03, 0.14, 0.24, 800, 450);
    clack(d, 0.172, 1.0, 780, 0.028); tone(d, 0.172, { g: 0.55, f0: 240, f1: 110, sweep: 0.025, tau: 0.045 });
  }, 0.04];
  /* the snap shut, and the lever springing back to lock it */
  S.break_close = [0.3, 0.52, 3, 2, (d) => {
    if (smp(d, 0, 'break_close', 1)) { tone(d, 0.004, { g: 0.55, f0: 300, f1: 120, sweep: 0.02, tau: 0.045 }); return; }   /* weight */
    noise(d, 0, { g: 0.6, type: 'hp', f0: 1800, att: 0.00005, tau: 0.002 });
    clack(d, 0.001, 1.0, 950, 0.028); tone(d, 0.001, { g: 0.55, f0: 320, f1: 130, sweep: 0.02, tau: 0.045 }); clack(d, 0.03, 0.45, 2500, 0.008);
  }, 0.035];
  const hollow = (d, t, g, f) => {
    tone(d, t, { g: g, f0: f, f1: f * 0.72, sweep: 0.02, tau: 0.028 });
    tone(d, t, { g: g * 0.35, f0: f * 2.7, tau: 0.012 });
    noise(d, t, { g: g * 0.5, f0: f * 2, q: 3, tau: 0.006 });
  };
  /* the launcher's rear door: the latch, a breath of gas, the swing and its stop; then the slam and the lock */
  S['break_open:launcher'] = [0.55, 0.42, 3, 1.4, (d) => {
    if (smp(d, 0.115, 'latch', 0.9, 0.7)) { clack(d, 0, 0.55, 1300, 0.014); noise(d, 0.012, { g: 0.18, type: 'hp', f0: 3000, f1: 1600, att: 0.02, tau: 0.08 }); return; }
    clack(d, 0, 0.7, 1300, 0.014); noise(d, 0.012, { g: 0.35, type: 'hp', f0: 3000, f1: 1600, att: 0.02, tau: 0.08 });
    scrape(d, 0.02, 0.09, 0.3, 600, 400); clack(d, 0.115, 1.0, 520, 0.04); tone(d, 0.115, { g: 0.6, f0: 150, f1: 74, sweep: 0.03, tau: 0.065 });
  }, 0.04];
  S['break_close:launcher'] = [0.45, 0.5, 3, 1.8, (d) => {
    if (smp(d, 0.004, 'break_close', 1, 0.72)) { tone(d, 0.004, { g: 0.4, f0: 170, f1: 70, sweep: 0.03, tau: 0.06 }); clack(d, 0.095, 0.4, 2100, 0.01); return; }
    noise(d, 0, { g: 0.5, type: 'lp', f0: 2200, f1: 300, tau: 0.02 }); clack(d, 0, 1.0, 640, 0.045);
    tone(d, 0, { g: 0.7, f0: 190, f1: 70, sweep: 0.03, tau: 0.07 }); clack(d, 0.095, 0.6, 2100, 0.01);
  }, 0.035];
  S.shell_eject = [0.55, 0.34, 3, 0, (d) => {
    if (smp(d, 0, 'shell_eject', 1, 0.8)) {                       /* the extractor, then two empty hulls coming out */
      hollow(d, 0.05, 0.4, 430); hollow(d, rnd(0.075, 0.095), 0.32, 520); return;
    }
    clack(d, 0, 0.5, 1700, 0.008); hollow(d, 0.004, 1.0, 430); hollow(d, rnd(0.03, 0.05), 0.85, 520); scrape(d, 0, 0.045, 0.2, 3000, 4500);
  }, 0.06];
  /* a shell's brass entering the chamber, just before the rim stops it */
  S.shell_slide = [0.11, 0.17, 3, 0, (d) => { strike(d, 0, 0.3, 2900, 0.003); scrape(d, 0.008, 0.07, 0.6, 1100, 2100); }, 0.05];
  S.shell_in = [0.16, 0.37, 4, 1.3, (d) => {
    if (smp(d, 0.004, 'shell_in', 1)) return;
    hollow(d, 0.003, 0.9, 360); noise(d, 0.003, { g: 0.55, type: 'lp', f0: 1600, f1: 500, tau: 0.012 }); clack(d, 0.004, 0.6, 1900, 0.006);
  }, 0.02];                                          /* two shells, two sounds: nothing else plays this twice in a row */
  S.rocket_slide = [0.24, 0.26, 2, 1.2, (d) => { strike(d, 0, 0.35, 900, 0.012); scrape(d, 0.01, 0.16, 0.7, 500, 1500); }, 0.05];
  /* pushed home: the rim rides in, then stops dead 0.11 s later, where the rocket on screen does */
  S.rocket_load = [0.4, 0.46, 2, 1.4, (d) => {
    if (smp(d, 0.11, 'rocket_in', 1)) { scrape(d, 0, 0.1, 0.2, 700, 1300); return; }
    scrape(d, 0, 0.1, 0.35, 700, 1300); hollow(d, 0.11, 0.9, 190); clack(d, 0.11, 1.0, 700, 0.026); tone(d, 0.11, { g: 0.55, f0: 140, f1: 70, tau: 0.04 });
    clack(d, 0.17, 0.4, 2000, 0.008);
  }, 0.04];
  /* a hand in a pouch: canvas, webbing, one small buckle */
  S.pouch = [0.36, 0.072, 3, 0, (d) => { if (!smp(d, 0.06, 'cloth', 1, 0.85)) rustle(d, 0, 0.17, 0.8, 500, 1500); strike(d, rnd(0.06, 0.11), 0.18, 3200, 0.004); }, 0.07];
  /* the support hand taking hold again */
  S.regrip = [0.14, 0.13, 3, 0, (d) => { rustle(d, 0, 0.07, 0.5, 900, 1800); noise(d, 0.04, { g: 0.6, type: 'lp', f0: 1400, f1: 400, tau: 0.012 }); strike(d, 0.045, 0.2, 1500, 0.005); }, 0.07];
  S.ads_in = [0.14, 0.085, 3, 0, (d) => { rustle(d, 0, 0.11, 0.8, 900, 2200); clack(d, 0.085, 0.3, 2400, 0.004); }, 0.07];
  S.ads_out = [0.14, 0.065, 3, 0, (d) => { rustle(d, 0, 0.12, 0.8, 1900, 700); }, 0.07];
  /* holster and draw: cloth and webbing, the gun knocking on the gear, the grip slapping into the palm */
  S.swap = [0.34, 0.24, 3, 0, (d) => {
    if (!smp(d, 0.17, 'holster', 0.8)) rustle(d, 0, 0.17, 0.7, 600, 1900);
    clack(d, 0.05, 0.25, 1100, 0.01);
    noise(d, 0.19, { g: 0.6, type: 'lp', f0: 1500, f1: 400, tau: 0.014 }); clack(d, 0.192, 0.75, 1700, 0.008);
  }, 0.05];
  S.casing = [0.36, 0.11, 4, 0, (d) => {
    if (smp(d, 0, 'brass', 1)) return;
    const f = rnd(3900, 4600);
    [[0, 1], [rnd(0.07, 0.11), 0.55], [rnd(0.15, 0.19), 0.25]].forEach((h) => {
      tone(d, h[0], { g: h[1], f0: f, tau: 0.018, att: 0.0005 }); tone(d, h[0], { g: h[1] * 0.6, f0: f * 1.53, tau: 0.012 });
      noise(d, h[0], { g: h[1] * 0.45, type: 'hp', f0: 6000, tau: 0.0012 });
    });
  }, 0.13, 0.04];
  S.shell_drop = [0.55, 0.16, 3, 0, (d) => { if (smp(d, 0, 'shell_drop', 1)) return; hollow(d, 0, 1.0, rnd(600, 720)); hollow(d, rnd(0.1, 0.14), 0.5, 760); hollow(d, rnd(0.2, 0.25), 0.22, 800); }, 0.1, 0.04];
  S.mag_drop = [0.45, 0.26, 3, 0, (d) => {
    [[0, 1], [rnd(0.09, 0.13), 0.5], [rnd(0.18, 0.23), 0.3], [0.27, 0.14]].forEach((h) => {
      noise(d, h[0], { g: h[1], f0: rnd(900, 1800), q: 1.5, tau: 0.008 }); hollow(d, h[0], h[1] * 0.6, rnd(230, 380)); clack(d, h[0] + 0.008, h[1] * 0.2, 2600, 0.008);
    });
  }, 0.07];
  /* ---------------- the punch ---------------- */
  /* a sleeve snapping through air: loudest just before the fist lands, about a tenth of a second in */
  S.melee_swing = [0.26, 0.3, 3, 0, (d) => {
    noise(d, 0, { g: 0.95, f0: 420, f1: 2500, q: 1.5, att: 0.075, tau: 0.028 });
    noise(d, 0.012, { g: 0.4, f0: 1800, f1: 4200, q: 1.1, att: 0.055, tau: 0.03, am: 130 });       /* cloth */
    noise(d, 0, { g: 0.45, type: 'lp', f0: 260, f1: 520, att: 0.07, tau: 0.03 });                    /* shoved air */
    clack(d, 0.004, 0.09, 1600, 0.004);                                                                /* gauntlet shifting */
  }, 0.08];
  /* the old all-round thud (the grapple landing on a robot uses it too) */
  S.melee_hit = [0.5, 0.7, 3, 2.2, (d) => {
    noise(d, 0, { g: 0.9, type: 'lp', f0: 4000, f1: 500, tau: 0.022, drive: 3 });
    tone(d, 0, { g: 1.1, f0: 190, f1: 52, sweep: 0.025, tau: 0.07 });
    clack(d, 0.003, 0.8, 520, 0.09); clack(d, 0.006, 0.35, 1370, 0.05);
  }, 0.06];
  /* knuckles on concrete: a flat, dead, hard thud, then grit trickling off the wall */
  S.melee_hit_wall = [0.5, 0.66, 3, 1.6, (d) => {
    noise(d, 0, { g: 1.2, type: 'hp', f0: 2200, tau: 0.007, drive: 2 });                              /* skin of the wall breaking */
    noise(d, 0, { g: 1.1, f0: 950, f1: 380, q: 0.8, tau: 0.02, drive: 3 });
    tone(d, 0, { g: 0.9, f0: 160, f1: 68, sweep: 0.018, tau: 0.038 });
    noise(d, 0.012, { g: 0.22, f0: 3600, f1: 2400, q: 1.1, att: 0.012, tau: 0.07, am: 300 });        /* dust and crumbs */
    for (let i = 0; i < 70; i++) {
      const t = 0.008 + Math.pow(R(), 1.6) * 0.37;
      noise(d, t, { g: 0.7 * (1 - t * 2.3) * rnd(0.25, 1), f0: rnd(2200, 6800), q: 2, tau: rnd(0.0015, 0.005) });
    }
  }, 0.06];
  /* gauntlet on plate steel: a hard strike and a clank that keeps ringing */
  S.melee_hit_metal = [1.3, 0.62, 3, 1.3, (d) => {
    noise(d, 0, { g: 0.9, type: 'hp', f0: 2500, tau: 0.004, drive: 2 });
    noise(d, 0, { g: 0.55, f0: 3200, q: 0.8, tau: 0.012, drive: 3 });
    tone(d, 0, { g: 0.3, f0: 175, f1: 92, sweep: 0.02, tau: 0.04 });
    const k = rnd(0.93, 1.07);
    [[523, 0.15, 0.17], [1187, 0.26, 0.27], [1874, 0.36, 0.25], [2760, 0.46, 0.23], [3905, 0.42, 0.18], [5210, 0.3, 0.13]].forEach((p) => {
      tone(d, 0, { g: p[1], f0: p[0] * k, tau: p[2], att: 0.0004, dur: p[2] * 5 });
      tone(d, 0, { g: p[1] * 0.55, f0: p[0] * k * 1.008, tau: p[2] * 0.8, att: 0.0004, dur: p[2] * 4 });   /* beating, so it shimmers */
    });
    clack(d, 0.038, 0.25, 2600, 0.014);                                                                  /* the plate chatters once */
  }, 0.06];
  /* a fist on a wooden crate or an empty drum: two short hollow resonances and a creak */
  S.melee_hit_prop = [0.3, 0.64, 3, 1.5, (d) => {
    const f = rnd(178, 205);
    noise(d, 0, { g: 0.5, type: 'lp', f0: 2600, f1: 500, tau: 0.006 });
    tone(d, 0, { g: 1.0, f0: f * 1.15, f1: f, sweep: 0.012, tau: 0.036 });
    tone(d, 0, { g: 0.55, f0: f * 2.43, tau: 0.022 });
    tone(d, 0, { g: 0.22, f0: f * 4.2, tau: 0.01 });
    noise(d, 0, { g: 0.6, f0: f * 2.4, q: 7, tau: 0.028 });
    for (let i = 0; i < 6; i++) noise(d, 0.02 + R() * 0.07, { g: rnd(0.05, 0.14), f0: rnd(800, 1500), q: 4, tau: 0.003 });
  }, 0.06];
  /* ---------------- the scope: two small soft clicks, rising going in, falling coming out ---------------- */
  S.scope_in = [0.14, 0.13, 3, 0, (d) => {
    clack(d, 0, 0.55, 1900, 0.005); clack(d, 0.048, 0.9, 2700, 0.008); tone(d, 0.048, { g: 0.2, f0: 320, f1: 260, tau: 0.012 });
    rustle(d, 0, 0.07, 0.16, 1200, 2600);
  }, 0.45];
  S.scope_out = [0.14, 0.11, 3, 0, (d) => {
    clack(d, 0, 0.8, 1700, 0.007); clack(d, 0.044, 0.45, 1100, 0.006); rustle(d, 0.01, 0.09, 0.18, 2200, 800);
  }, 0.45];
  /* ---------------- the end of the magazine ---------------- */
  S.slide_lock = [0.22, 0.44, 3, 1.4, (d) => {
    if (smp(d, 0, 'slide_lock', 1, 0.84)) return;
    clack(d, 0, 1.0, 2500, 0.02); tone(d, 0, { g: 0.25, f0: 3900, tau: 0.035 }); tone(d, 0, { g: 0.3, f0: 290, f1: 160, tau: 0.016 }); clack(d, 0.022, 0.3, 3400, 0.006);
  }, 0.05];
  S.low_ammo = [0.12, 0.17, 3, 0, (d) => {
    noise(d, 0, { g: 0.35, type: 'hp', f0: 5000, tau: 0.001 });
    tone(d, 0, { g: 0.8, f0: 3100, tau: 0.018, att: 0.0004 }); tone(d, 0, { g: 0.35, f0: 4650, tau: 0.01, att: 0.0004 });
  }, 0.04, 0];
  S.inspect = [0.75, 0.13, 3, 0, (d) => {
    rustle(d, 0, 0.22, 0.45, 700, 1600); rustle(d, 0.4, 0.26, 0.35, 1500, 600);
    [0.09, 0.5].forEach((t) => strike(d, t + rnd(0, 0.04), 0.2, rnd(1500, 2600), 0.005));
  }, 0.05];

  /* ---------------- levels and finishing (contract 19.5) ----------------
     A part of a gun peaks 4 to 8 dB under that gun's own shot: [the shot, the ratio]. This replaces the peak in the
     table above for these; cloth, brass and the rest keep the table's. */
  const UNDER = {};
  [['fire_pistol', { mag_catch: 0.39, mag_out: 0.43, mag_guide: 0.37, mag_in: 0.49, slide_release: 0.58, slide_lock: 0.53, slide_home: 0.4, slide_rack: 0.58 }],
    ['fire_smg', { 'mag_out:smg': 0.46, 'mag_in:smg': 0.52, bolt_pull: 0.56, bolt_rack: 0.62 }],
    ['fire_shotgun', { lever: 0.48, break_open: 0.52, shell_eject: 0.43, shell_slide: 0.4, shell_in: 0.46, break_close: 0.58 }],
    ['fire_rail', { 'mag_out:rail': 0.45, 'mag_in:rail': 0.52, 'bolt_pull:rail': 0.52, 'bolt_rack:rail': 0.58 }],
    ['fire_launcher', { rocket_slide: 0.41, rocket_load: 0.5, 'break_open:launcher': 0.52, 'break_close:launcher': 0.6 }]
  ].forEach((row) => Object.keys(row[1]).forEach((n) => { UNDER[n] = [row[0], row[1][n]]; }));
  const LEVEL = { swap: 0.5, dry: 1.2 };       /* (audio.js lifts the dry click by 1.78: that puts it 6 dB under a shot) */
  const REC_LEVEL = { pouch: 1.35 };                  /* a recorded rustle sits higher than its stand-in */

  /* `low`: the weight below the crack, in dB, [with a recording, synthesized] */
  /* the big guns: the same, with the push of `u` laid under it before the crack goes on */
  const heavyShot = (share, dB, low, u) => (d, rec) => { shelf(d, 190, low[rec ? 0 : 1]); dense(d, dB); for (let i = 0; i < d.length; i++) d[i] *= 0.8; umph(d, LEAD, u); crackle(d, rec ? share : share + 0.03); limit(d, 0.9, 1.4); };
  const body = (share, hits) => (d) => knock(d, hits, share);
  /* one bright, dry click of steel at t: a spike, a millisecond of 3 kHz and up, and a very short ring */
  function tick(d, t, g, f) {
    const at = Math.round(t * SR), w = 0.00007 * SR;
    for (let i = 0; i < w * 10 && at + i < d.length; i++) { const u = i / w; d[at + i] += g * 0.6 * (Math.exp(-u) * 1.3 - Math.exp(-u * 0.4) * 0.4); }
    noise(d, t, { g: g * 0.6, type: 'hp', f0: 3000, att: 0.00005, tau: 0.0012, dur: 0.008 });
    noise(d, t, { g: g * 0.5, f0: f, q: 1.4, att: 0.00005, tau: 0.0028, dur: 0.016 });
    tone(d, t, { g: g * 0.24, f0: f, att: 0.0001, tau: 0.0055 }); tone(d, t, { g: g * 0.16, f0: f * 1.62, att: 0.0001, tau: 0.0036 });
  }
  const peakOf = (d) => { let pk = 1e-6; for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > pk) pk = Math.abs(d[i]); return pk; };
  /* magazines, catches and triggers of the Rivet and the Buzzsaw: less box (300 Hz), and a tick where each part strikes.
     hits: [seconds, strength, knock Hz, seconds of the tick when it differs] */
  const crispBody = (share, hits, g) => (d) => {
    knock(d, hits, share);
    shelf(d, 330, -2, true);
    const pk = peakOf(d);
    for (const h of hits) tick(d, h[3] === undefined ? h[0] : h[3], pk * h[1] * g * 0.6, rnd(2300, 2800));
  };
  /* heavy steel stopping against heavy steel at t: a blunt contact, the dull unrelated notes of a thick block (gone in a hundredth
     of a second, so it never rings like a small tin part), and the weight of it in the hand under 200 Hz. f: the block's lowest note */
  function clunk(d, t, g, f) {
    const k = rnd(0.95, 1.05);
    noise(d, t, { g: g * 1.15, f0: 2500, f1: 1500, q: 0.6, att: 0.00006, tau: 0.0032, dur: 0.02, drive: 2 });
    noise(d, t, { g: g * 0.85, f0: f * 2.2, f1: f * 1.4, q: 0.7, att: 0.0002, tau: 0.007, dur: 0.045, drive: 2 });
    [[1, 0.42, 0.013], [1.83, 0.3, 0.01], [2.71, 0.26, 0.008], [4.1, 0.17, 0.006]].forEach((m) => tone(d, t, { g: g * m[1], f0: f * m[0] * k * 1.04, f1: f * m[0] * k, sweep: 0.004, att: 0.0003, tau: m[2] }));
    tone(d, t, { g: g * 0.4, f0: 190 * k, f1: 96 * k, sweep: 0.012, att: 0.0008, tau: 0.016, drive: 1.6 });
    noise(d, t, { g: g * 0.4, type: 'lp', f0: 420, tau: 0.009 });
  }
  /* racking, on every gun: clunk ... clunk. The recording carries it; the slide between two strikes is turned down so they stand
     apart, and each strike gets the weight of the part. hits: [seconds, strength, the block's lowest note in Hz] */
  const racked = (share, hits) => (d) => {
    shelf(d, 5200, -3, true);
    let e = 0.42;
    const fall = Math.exp(-1 / (0.02 * SR));
    for (let i = 0; i < d.length; i++) {
      const t = i / SR;
      for (const c of hits) if (t >= c[0] - 0.0015 && t < c[0] + 0.012) e = 1;
      d[i] *= e; e = 0.42 + (e - 0.42) * fall;
    }
    const pk = peakOf(d);
    for (let i = 0; i < d.length; i++) d[i] *= 0.8;
    for (const c of hits) clunk(d, c[0], pk * c[1] * share, c[2]);
    limit(d, pk, pk * 1.6);
  };
  /* the weight of a shot. A note that drops through the chest (driven, so its overtones carry it on speakers with no real bass),
     and a short push of dark air with it. */
  function umph(d, t, o) {
    tone(d, t, { g: o.g, f0: o.f0, f1: o.f1, sweep: o.sw || 0.02, att: 0.0018, tau: o.tau, drive: 2.6 });
    noise(d, t, { g: o.g * 0.7, f0: 420, f1: 230, q: 0.7, att: 0.0008, tau: o.tau * 0.55, drive: 2.5 });
  }
  /* a crisp shot, from the recorded report outwards: the box taken out of it, its tail cut short, then a clean low punch, the
     action at work, and last the crack: a pressure spike a tenth of a millisecond wide with 3 to 8 kHz behind it. */
  const crisp = (o) => (d) => {
    const n = d.length, at = Math.round(SNAP * SR);
    shelf(d, 45, 'hp'); shelf(d, 350, o.mud, true); shelf(d, 190, o.low);
    dense(d, o.dens);
    for (let i = 0; i < n; i++) d[i] *= i < at ? 0 : 0.8;         /* room for the crack to be the first and highest thing heard */
    const hold = at + Math.round(0.012 * SR), tau = o.tail * SR;
    for (let i = hold; i < n; i++) d[i] *= Math.exp(-(i - hold) / tau);
    umph(d, SNAP + 0.001, { g: o.punch, f0: o.th0, f1: o.th1, tau: o.thT, sw: o.sw });
    o.act(d);
    const k = 1.3 * o.crack * rnd(0.92, 1.05), w = 0.00011 * SR;
    for (let i = 0; i < w * 14; i++) { const u = i / w; d[at + i] += k * (Math.exp(-u * 0.9) * 1.25 - Math.exp(-u * 0.28) * 0.35); }
    noise(d, SNAP, { g: k * 0.6, f0: 5200 * o.ring, f1: 4200 * o.ring, q: 0.7, att: 0.00005, tau: 0.0024, dur: 0.014 });
    noise(d, SNAP, { g: k * 0.28, type: 'hp', f0: 6500, att: 0.00005, tau: 0.0045, dur: 0.024 });
    crackle(d, o.bright, true);
    limit(d, 0.95, 1.45);
  };
  /* the Rivet's slide hitting its stop, recorded, and the case spinning away (slide_home, a voice of its own, follows) */
  function rivetSlide(r) {
    return (d) => {
      const x = new Float32Array(d.length);
      if (smp(x, 0.034 / r, 'slide_lock', 0.3, 1.15 * r)) shelf(x, 700, 'hp');
      clack(x, 0.034 / r, 0.15, 2600 * r, 0.008);
      const f = rnd(5200, 5900) * r, t = rnd(0.1, 0.135);
      tone(x, t, { g: 0.032, f0: f, att: 0.0003, tau: 0.015 }); tone(x, t, { g: 0.02, f0: f * 1.51, att: 0.0003, tau: 0.009 });
      for (let i = 0; i < d.length; i++) d[i] += x[i];
    };
  }
  /* the Buzzsaw: teeth. A bright band chopped a few hundred times a second, sliding down as it bites, over steel partials that
     ring for a hundredth of a second; then the bolt, back and home, leaving the last 20 ms before the next shot empty. */
  function sawBolt(d) {
    const s = Math.round((SNAP + 0.002) * SR), n = Math.round(0.044 * SR), x = new Float32Array(n + 400), v = rnd(0.94, 1.06);
    noise(x, 0, { g: 1, f0: 4300 * v, f1: 2700 * v, q: 1.5, att: 0.001, tau: 0.016, dur: 0.044 });
    [[1830, 0.3], [2910, 0.34], [4370, 0.26], [6130, 0.16]].forEach((p) => tone(x, 0, { g: p[1], f0: p[0] * v * 1.08, f1: p[0] * v * 0.94, sweep: 0.02, att: 0.0006, tau: 0.011, dur: 0.044, drive: 1.5 }));
    let ph = R();
    for (let i = 0; i < n; i++) { ph += (470 * v - 150 * i / n) / SR; const u = ph % 1; d[s + i] += x[i] * 0.42 * (0.12 + 0.88 * (1 - u) * Math.min(1, u * 12)); }
    const y = new Float32Array(d.length);
    clack(y, 0.027, 0.17, 3300 * v, 0.005);
    if (smp(y, 0.047, 'bolt_rack', 0.32, 1.35 * v)) shelf(y, 800, 'hp'); else clack(y, 0.047, 0.24, 2400 * v, 0.007);
    const q = Math.round(0.052 * SR);
    for (let i = 0; i < d.length; i++) d[i] += y[i] * (i < q ? 1 : Math.exp(-(i - q) / (0.006 * SR)));
  }
  const FINISH = {
    fire_pistol: crisp({ mud: -2, low: 2.5, dens: -12, punch: 0.56, th0: 210, th1: 68, thT: 0.058, sw: 0.022, crack: 1.0, ring: 0.8, bright: 0.34, tail: 0.1, act: rivetSlide(0.9) }),
    'fire_pistol:akimbo0': crisp({ mud: -2, low: 2.5, dens: -12, punch: 0.56, th0: 196, th1: 64, thT: 0.05, sw: 0.02, crack: 0.98, ring: 0.76, bright: 0.34, tail: 0.085, act: rivetSlide(0.86) }),
    'fire_pistol:akimbo1': crisp({ mud: -2, low: 2.5, dens: -12, punch: 0.52, th0: 222, th1: 74, thT: 0.046, sw: 0.02, crack: 1.02, ring: 0.88, bright: 0.36, tail: 0.085, act: rivetSlide(0.96) }),
    fire_smg: crisp({ mud: -3, low: 2, dens: -13, punch: 0.56, th0: 205, th1: 82, thT: 0.026, sw: 0.013, crack: 1.0, ring: 0.95, bright: 0.38, tail: 0.028, act: sawBolt }),
    fire_shotgun: heavyShot(0.13, -9.5, [2, 0], { g: 0.6, f0: 150, f1: 44, tau: 0.15, sw: 0.045 }),
    fire_rail: heavyShot(0.18, -9.5, [2, 0], { g: 0.52, f0: 165, f1: 46, tau: 0.13, sw: 0.04 }),
    fire_launcher: heavyShot(0.1, -8, [-4, -4], { g: 0.6, f0: 150, f1: 42, tau: 0.16, sw: 0.045 }),
    dry: crispBody(0.14, [[0.019, 1, 820, 0.004]], 0.5),
    mag_catch: crispBody(0.15, [[0.017, 1, 900, 0.012]], 0.4),
    mag_out: crispBody(0.2, [[0.004, 0.9, 560], [0.092, 0.6, 420]], 0.45),
    mag_guide: body(0.2, [[0.03, 1, 640]]),
    mag_in: crispBody(0.26, [[0.008, 1, 360], [0.034, 0.4, 800]], 0.5),
    slide_home: racked(0.7, [[0.004, 1, 480]]),
    'mag_out:smg': crispBody(0.2, [[0.004, 0.9, 480], [0.1, 0.6, 380]], 0.45),
    'mag_in:smg': crispBody(0.26, [[0.008, 1, 340], [0.048, 0.4, 740]], 0.5),
    'mag_out:rail': body(0.25, [[0.004, 1, 420]]),
    'mag_in:rail': body(0.3, [[0.008, 1, 360]]),
    /* the racks: the catch or the back stop, then the slam home and the lock */
    slide_release: racked(1, [[0.001, 0.25, 900], [0.044, 1, 430]]),
    slide_lock: racked(0.9, [[0.004, 1, 520]]),
    slide_rack: racked(1, [[0.078, 0.75, 520], [0.207, 1, 400]]),
    bolt_pull: racked(1, [[0.132, 1, 400]]),
    bolt_rack: racked(1.1, [[0.046, 1, 340], [0.086, 0.35, 620]]),
    'bolt_pull:rail': racked(1.1, [[0.132, 1, 320]]),
    'bolt_rack:rail': racked(1.2, [[0.046, 1, 270], [0.092, 0.4, 520]]),
    lever: racked(0.8, [[0.034, 1, 560]]),
    break_open: racked(1, [[0.001, 0.3, 700], [0.167, 1, 320]]),
    break_close: racked(1.2, [[0.004, 1, 290], [0.052, 0.35, 560]]),
    'break_open:launcher': racked(1.1, [[0.001, 0.4, 560], [0.115, 1, 270]]),
    'break_close:launcher': racked(1.25, [[0.004, 1, 240], [0.095, 0.45, 460]]),
    shell_eject: body(0.3, [[0.004, 1, 480]]),
    shell_slide: body(0.2, [[0.03, 1, 560]]),
    shell_in: body(0.34, [[0.005, 1, 400]]),
    rocket_slide: body(0.25, [[0.02, 0.6, 340]]),
    rocket_load: racked(1.1, [[0.11, 1, 260]])
  };
  const SHOT = 1;                                    /* audio.js has a gun bus that keeps transients: no extra push */

  /* ---------------- render once, then just play ---------------- */
  let owner = null, cache = {}, charging = null;
  const lastPick = {};

  function render(ctx, name, v) {
    const spec = S[name];
    SR = ctx.sampleRate; building = name; take = v || 0; recorded = false;
    const [dur, peak, , drive, build] = spec;
    const buf = ctx.createBuffer(1, Math.round(dur * SR), SR), d = buf.getChannelData(0), n = d.length;
    build(d);
    /* take out DC and rumble the small speaker cannot play */
    const hp = 1 - TAU * 24 / SR;
    let px = 0, py = 0, pk = 1e-6;
    for (let i = 0; i < n; i++) { const x = d[i]; py = x - px + hp * py; px = x; d[i] = py; if (Math.abs(py) > pk) pk = Math.abs(py); }
    /* a recording keeps its own attack: shots are only rounded off a little, the hands' sounds not at all */
    const sat = recorded ? Math.min(drive, name.indexOf('fire_') === 0 ? 1.3 : 0) : drive;
    const norm = sat ? 1 / Math.tanh(sat) : 1, f = SR * 0.012;
    let top = 1e-6;
    for (let i = 0; i < n; i++) {
      let v = d[i] / pk;
      if (sat) v = Math.tanh(v * sat) * norm;
      d[i] = v;
    }
    if (FINISH[name]) FINISH[name](d, recorded);
    for (let i = 0; i < n; i++) {
      let v = d[i];
      if (n - 1 - i < f) v *= (n - 1 - i) / f;
      if (i < 12) v *= i / 12;
      d[i] = v; if (Math.abs(v) > top) top = Math.abs(v);
    }
    const u = UNDER[name];
    const to = (u ? S[u[0]][1] * u[1] : peak * ((recorded && REC_LEVEL[name]) || LEVEL[name] || 1)) / top;
    for (let i = 0; i < n; i++) d[i] *= to;
    return buf;
  }

  /* (a rendered buffer belongs to no context: it plays on any of them, so the bank outlives a change of context) */
  function bank(ctx, name) {
    if (ctx !== owner) { owner = ctx; charging = null; }
    return cache[name] || (cache[name] = []);
  }

  /* set just before an A.play of our own to start it later, or at another pitch; `last` is what that play made */
  let later = 0, pitch = 1, last = [];
  const G = () => SS.game;
  const held = () => { const g = G(); return g && g.WEAPONS && g.ws ? g.WEAPONS[g.ws.index] : null; };

  let seed = 0x2F6E2B1;
  const lcg = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

  /* ---- the Twin Rivets: which side a sound comes from (0 right, 1 left) ---- */
  const PAN = 0.36, PAN_MAKEUP = 1.3;           /* a panned mono voice is quieter in the louder ear than a centred one */
  const paired = () => { const g = G(), w = held(); return !!(g && g.ws && g.ws.akimbo && w && w.id === 'pistol'); };
  const panOf = (side) => (side ? -PAN : PAN);
  let lastSide = 1, dropSide = 1;
  const flying = [];                           /* cases in the air, oldest first: { s: side, at: clock } */
  /* sounds that happen in both hands at once: two voices, this many seconds apart */
  const BOTH = { mag_catch: 0.035, mag_out: 0.045, slide_release: 0.06, slide_lock: 0.03, swap: 0.055, inspect: 0.21 };
  /* a shot or a seating magazine does not say whose it is when it is played: the event that follows in the same tick does.
     So it waits for that event; with no event (a teammate's shot) it goes out as usual, from the middle. */
  let pending = null;
  function hold(name, vol, ctx, out) {
    flush();
    pending = { name: name, vol: vol, ctx: ctx, out: out };
    Promise.resolve().then(flush);
  }
  function flush() { const p = pending; if (p) { pending = null; own = lcg; try { voice(p.name, p.name, p.vol, p.ctx, p.out); } finally { own = null; } } }
  function claim(side) {
    const p = pending;
    if (!p) return;
    pending = null;
    own = lcg;                                 /* never draw from the game's numbers in here */
    try { voice(p.name, p.name === 'fire_pistol' ? 'fire_pistol:akimbo' + side : p.name, p.vol, p.ctx, p.out, panOf(side)); }
    finally { own = null; }
  }

  function play(name, vol, ctx, out) {
    const w = held(), key = w && S[name + ':' + w.id] ? name + ':' + w.id : name;
    if (paired()) {
      if ((name === 'fire_pistol' || name === 'mag_in') && vol >= 0.9 && !later) { hold(name, vol, ctx, out); return; }
      if (BOTH[name] !== undefined) {
        voice(name, key, vol, ctx, out, panOf(0));
        voice(name, key, vol * 0.92, ctx, out, panOf(1), BOTH[name]);
        return;
      }
      if (name === 'casing') {
        while (flying.length && ctx.currentTime - flying[0].at > 1.6) flying.shift();
        const c = flying.shift();
        voice(name, key, vol, ctx, out, panOf(c ? c.s : (dropSide ^= 1)));
        return;
      }
      if (name === 'melee_swing') { voice(name, key, vol, ctx, out, panOf(1)); return; }     /* the whip is the left gun */
      if (name === 'dry') { voice(name, key, vol, ctx, out, panOf(G().ws.side === 1 ? 1 : 0)); return; }
      if (name === 'mag_drop') { voice(name, key, vol, ctx, out, panOf(dropSide ^= 1)); return; }
      if (name === 'low_ammo') { voice(name, key, vol, ctx, out, panOf(lastSide)); return; }
    }
    voice(name, key, vol, ctx, out);
  }

  const TAIL = { fire_pistol: 0.3, fire_smg: 0.15 };      /* how much of the last shot's tail a new one leaves */
  let shotNow = null;
  /* one buffer through one gain (and a panner when it has a side) */
  function voice(name, key, vol, ctx, out, pan, delay) {
    const spec = S[key], list = bank(ctx, key), count = spec[2], jit = spec[5];
    let i = Math.floor(R() * count);
    if (i === lastPick[key] && count > 1) i = (i + 1) % count;
    lastPick[key] = i;
    const src = ctx.createBufferSource(), g = ctx.createGain(), t = ctx.currentTime;
    /* a take that is not ready yet is not built during a play while another take of the same sound is. (The audio
       engine's own warm-up calls in with a stand-in game that has no mode: there every take asked for is built.) */
    const live = SS.game && SS.game.mode;
    src.buffer = list[i] || (live && list.find(Boolean)) || (list[i] = render(ctx, key, i));
    src.playbackRate.value = (1 + rnd(-jit, jit)) * pitch;
    let level = Math.max(0, Math.min(1.4, vol)) * rnd(0.9, 1);
    const panner = pan && ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) { panner.pan.value = pan; level *= PAN_MAKEUP; panner.connect(out); }
    if (name.indexOf('fire_') === 0) level *= SHOT;
    g.gain.value = level;
    if (TAIL[name] && vol >= 0.8) {              /* my own new shot cuts through what is left of my last one */
      const p = shotNow;
      if (p && p.ctx === ctx && p.end > t) p.g.gain.setTargetAtTime(p.level * TAIL[name], t, 0.003);
      shotNow = { ctx: ctx, g: g, level: level, end: t + src.buffer.duration };
    }
    src.connect(g); g.connect(panner || out);
    /* the lance replaces the whine, and a new charge replaces an old one */
    if (charging && ((name === 'fire_rail' && vol >= 0.7) || name === 'rail_charge')) {   /* (a quiet, far-off lance leaves mine alone) */
      const c = charging; charging = null;
      c.g.gain.setValueAtTime(c.level, t);
      c.g.gain.linearRampToValueAtTime(0, t + 0.025);
      try { c.src.stop(t + 0.03); } catch (e) { /* already over */ }
    }
    if (name === 'rail_charge') charging = { src: src, g: g, level: level };
    src.onended = () => { src.disconnect(); g.disconnect(); if (panner) panner.disconnect(); };
    const at = t + later + (delay || 0);
    src.start(at);
    if (A.lasts) A.lasts(at - t + src.buffer.duration / src.playbackRate.value);
    const made = { src: src, at: at, ctx: ctx, name: key };
    if (later) last.push(made);
    if (hook.log) hook.log.push({ name: key, wait: later + (delay || 0), vol: vol, pan: pan || 0 });
  }

  /* test hook: every variant of one sound, rendered on any context */
  A.gunBuffers = (ctx, name) => (S[name] ? Array.from({ length: S[name][2] }, (x, i) => render(ctx, name, i)) : []);

  const MIX = { fire_pistol: { space: 0.4 }, fire_smg: { space: 0.2 }, melee_hit_wall: { pri: 2, verb: 0.12 }, melee_hit_metal: { pri: 2, verb: 0.2 }, melee_hit_prop: { pri: 2, verb: 0.1 },
    akimbo_unlock: { pri: 3, max: 1, verb: 0.14 },
    scope_in: { max: 1, verb: 0 }, scope_out: { max: 1, verb: 0 }, slide_lock: { pri: 2, verb: 0.05 }, low_ammo: { pri: 2, max: 2, verb: 0.03 },
    bolt_pull: { pri: 2 }, rocket_slide: { pri: 2 }, rocket_load: { pri: 2 },
    mag_catch: { pri: 2, max: 2, verb: 0.03 }, mag_guide: { pri: 2, max: 2, verb: 0.03 }, lever: { pri: 2, max: 2, verb: 0.04 }, shell_slide: { max: 2, verb: 0.02 },
    shell_in: { pri: 2, max: 2 },
    slide_home: { pri: 2, max: 2, verb: 0.07 }, pouch: { max: 2, verb: 0 }, regrip: { max: 2, verb: 0 } };
  Object.keys(S).forEach((name) => {
    if (name.indexOf(':') >= 0) return;
    A.define(name, (vol, ctx, out) => play(name, vol, ctx, out), S[name][6], MIX[name]);
  });

  /* ---------------- sounds this file starts itself, from the rules' events ---------------- */
  /* play `name` in `delay` seconds; returns handles that can still be called off (none when nothing was made) */
  function soon(name, delay, vol, rate, pan) {
    later = Math.max(0.0001, delay); pitch = rate || 1; last = [];
    A.play(name, vol == null ? 1 : vol, pan);
    const h = last;
    later = 0; pitch = 1; last = [];
    return h;
  }
  const waiting = (h) => h.ctx.currentTime < h.at;
  function callOff(list) {
    let off = false;
    for (const h of list) if (waiting(h)) { off = true; try { h.src.stop(); } catch (e) { /* already over */ } }
    return off;
  }

  /* ---------------- the mechanical timeline (contract 19.5) ----------------
     One row per act of the hands during a reload: [seconds from the start of the reload, sound, volume, pan side].
     r is the gun's own step table (weapons.js), so the times are those of js/vm/<gun>.js. The steps' own sounds
     (magOut, magIn, rack, open, eject, shell1, shell2, rocket, close) are played by weapons.js on the step. */
  const TIMELINE = {
    pistol: (r, e) => [[0, 'pouch', 0.7], [r.magOut - 0.04, 'mag_catch', 1], [r.magOut + 0.17, 'pouch', 1], [r.magIn - 0.09, 'mag_guide', 1]]
      .concat(e ? [[r.rack - 0.16, 'regrip', 0.8]] : [[r.dur - 0.08, 'regrip', 1]]),
    akimbo: (r, e) => [[0, 'pouch', 0.8], [r.magOut - 0.04, 'mag_catch', 1], [r.magIn - 0.3, 'pouch', 1, 0], [r.magIn - 0.09, 'mag_guide', 1, 0],
      [r.magIn2 - 0.25, 'pouch', 1, 1], [r.magIn2 - 0.09, 'mag_guide', 1, 1]].concat(e ? [] : [[r.dur - 0.08, 'regrip', 0.9]]),
    smg: (r, e) => [[0, 'pouch', 0.7], [r.magOut - 0.04, 'mag_catch', 1], [r.magIn - 0.42, 'pouch', 1], [r.magIn - 0.12, 'mag_guide', 1]]
      .concat(e ? [[r.rack - 0.16, 'bolt_pull', 1], [r.dur - 0.06, 'regrip', 1]] : [[r.magIn + 0.4, 'regrip', 1]]),
    rail: (r, e) => [[0, 'pouch', 0.7], [r.magOut * 0.55, 'lever', 0.8], [r.magOut - 0.04, 'mag_catch', 1], [r.magOut + 0.44, 'pouch', 1],
      [r.magIn - 0.12, 'mag_guide', 1], [r.magIn + 0.22, 'slide_home', 0.9]]
      .concat(e ? [[r.rack - 0.19, 'bolt_pull', 1], [r.dur - 0.1, 'regrip', 1]] : [[r.dur - 0.2, 'regrip', 1]]),
    shotgun: (r) => [[r.open - 0.08, 'lever', 1], [r.eject + 0.15, 'pouch', 1], [r.shell1 - 0.09, 'shell_slide', 1],
      [(r.shell1 + r.shell2) / 2 + 0.02, 'pouch', 0.8], [r.shell2 - 0.09, 'shell_slide', 1], [r.dur - 0.08, 'regrip', 0.8]],
    launcher: (r) => [[0, 'pouch', 0.6], [r.open - 0.08, 'lever', 1], [r.open + 0.34, 'pouch', 1], [r.rocket - 0.07, 'rocket_slide', 1],
      [r.close - 0.2, 'regrip', 0.6], [r.dur - 0.1, 'regrip', 1]]
  };
  /* the look-over's own acts, in seconds of the look-over's own clock (js/vm/*.js, anims.inspect) */
  const LOOK = {
    pistol: [[1.93, 'mag_catch', 0.8], [2.0, 'mag_guide', 0.7], [2.37, 'mag_in', 0.7], [2.62, 'regrip', 0.8]],
    smg: [[1.16, 'mag_catch', 0.8], [1.2, 'mag_out', 0.6], [1.74, 'mag_guide', 0.7], [1.84, 'mag_in', 0.7], [2.2, 'regrip', 0.8]],
    shotgun: [[1.22, 'lever', 1], [1.45, 'break_open', 0.7], [2.12, 'break_close', 0.75], [2.34, 'regrip', 0.8]],
    rail: [[1.42, 'bolt_pull', 0.75], [1.86, 'bolt_rack', 0.7], [2.34, 'mag_in', 0.45]],
    launcher: [[1.44, 'lever', 1], [1.8, 'break_close', 0.55], [2.34, 'regrip', 0.8]],
    /* the pair: [.., .., .., hand (0 right, 1 left)] */
    twin: [[1.02, 'regrip', 0.9, 0], [1.3, 'bolt_pull', 0.75, 1], [1.6, 'slide_home', 1, 1], [1.82, 'mag_catch', 0.9, 0], [1.88, 'mag_guide', 0.7, 0], [2.1, 'mag_in', 0.8, 0], [2.8, 'regrip', 0.9, 1]]
  };
  let rows = [], cued = [], looking = [];
  function drop(list) { callOff(list); list.length = 0; }
  /* schedule the rows that fall between `from` (now, in reload seconds) and the rules' next step */
  function cue(from, to) {
    const pair = paired();
    for (const row of rows) {
      if (row[0] < from - 1e-6 || row[0] >= to - 1e-6) continue;
      const h = soon(row[1], row[0] - from, row[2], 0, pair && row[3] !== undefined ? panOf(row[3]) : 0);
      for (const x of h) cued.push(x);
    }
  }
  const stepNames = (w, empty) => (w.akimbo ? ['magOut', 'magIn', 'magIn2', 'rack']
    : w.id === 'shotgun' ? ['open', 'eject', 'shell1', 'shell2', 'close'] : w.id === 'launcher' ? ['open', 'rocket', 'close'] : ['magOut', 'magIn', 'rack'])
    .filter((n) => empty || n !== 'rack');
  function nextStep(r, names, after) { for (const n of names) if (r[n] > after + 1e-6) return r[n]; return 1e9; }
  let plan = null;                               /* { r, names } of the reload in hand */
  SS.on('reload', (w, info) => {
    drop(looking); drop(cued); plan = null;
    const make = w && w.reload && TIMELINE[w.akimbo ? 'akimbo' : w.id];
    if (!make) return;
    const empty = !!(info && info.empty);
    plan = { r: w.reload, names: stepNames(w, empty) };
    rows = make(w.reload, empty).map((x) => [Math.max(0, x[0]), x[1], x[2], x[3]]);
    if (info && info.dur) plan.r = w.reload;
    cue(0, nextStep(plan.r, plan.names, 0));
  });
  SS.on('reloadStep', (w, step) => {
    const g = G();
    /* the pair's magazines seat right hand first, then left. If the rules played nothing for the second, play it here
       (if they did, it is waiting for this very event). */
    if ((step === 'magIn' || step === 'magIn2') && paired()) {
      if (!pending) A.play('mag_in');
      claim(step === 'magIn2' ? 1 : 0);
    }
    const t = plan && plan.r[step];
    if (t !== undefined && t !== null && g) cue(t, nextStep(plan.r, plan.names, t));
  });
  SS.on('reloadCancel', () => { drop(cued); plan = null; });
  SS.on('reloadDone', () => { plan = null; });
  SS.on('die', () => { drop(cued); drop(looking); plan = null; });
  SS.on('start', () => { drop(cued); drop(looking); plan = null; });
  SS.on('swap', () => { drop(cued); drop(looking); plan = null; });
  SS.on('inspect', (w) => {
    drop(looking);
    const g = G();
    const pair = !!(w && g && g.ws && g.ws.akimbo && w.id === 'pistol'), look = w && LOOK[pair ? 'twin' : w.id];
    if (!look) return;
    const rate = (SS.bal && SS.bal('inspectRate', 0.78)) || 1;      /* the look-over's clock (weapons.js) runs this fast */
    for (const row of look) for (const x of soon(row[1], row[0] / rate, row[2], 0, pair ? panOf(row[3]) : 0)) looking.push(x);
  });
  SS.on('melee', () => drop(looking));
  SS.on('ads', () => drop(looking));

  /* the last few rounds ring thinner and higher, and the action catches open after the final one */
  SS.on('fire', (w, i, info) => {
    const g = G();
    drop(looking);
    if (!w || (w.id !== 'pistol' && w.id !== 'smg') || !g || !g.ws) return;
    if (w.id === 'pistol' && g.ws.akimbo) {
      lastSide = info && (info.side === 0 || info.side === 1) ? info.side : lastSide ^ 1;
      if (flying.length > 5) flying.shift();
      flying.push({ s: lastSide, at: A.ctx ? A.ctx.currentTime : 0 });
      claim(lastSide);
    }
    const n = g.ws.mag[i], warn = Math.ceil(w.mag * 0.22);
    /* the Rivet's slide slams home as it does on screen, or catches open on the last round */
    if (w.id === 'pistol' && n > 0) soon('slide_home', 0.074, 1, 0, g.ws.akimbo ? panOf(lastSide) : 0);
    if (n <= 0) soon('slide_lock', 0.028);
    else if (n <= warn) soon('low_ammo', 0.012, 0.55 + 0.45 * (1 - n / warn), 1 + 0.35 * (1 - n / warn));
  });

  /* the scope: clicks in as the scope picture arrives (the last fifth of the aim), clicks out when it leaves.
     Should the weapon rules call scope_in / scope_out as well, the minimum gap above makes it one click. */
  let scope = null;
  SS.on('ads', (on) => {
    const w = held();
    if (on) {
      if (!w || !w.ads || !(w.ads.scope || w.id === 'rail')) return;
      scope = soon('scope_in', (0.8 - (G().ws.ads || 0)) * w.ads.time);
      if (!scope.length) scope = null;
    } else if (scope) {
      if (callOff(scope)) delete A.last.scope_in;           /* let go before it came up: nothing to hear, and the next aim clicks */
      else A.play('scope_out');
      scope = null;
    }
  });

  /* test hook: one of these sounds `delay` seconds from now, through the whole mix */
  A.gunAt = (name, delay, vol, pan) => soon(name, delay, vol, 0, pan);

  /* ---------------- credit where it is due ----------------
     The recordings are CC0; the credit is by choice (assets/sfx/CREDITS.md has every file). If the page has no line of its own
     (#sound-credits), one is added at the foot of How to play. */
  const CREDIT = 'Gun sounds include public domain (CC0) recordings, trimmed and level adjusted: The Free Firearm Sound Library (Ben Jaszczak, Brian Nelson, Kevin Heras, Matthew Nanney), Kenney (kenney.nl) and GunLib.';
  function credit() {
    const list = window.document && document.querySelector && document.querySelector('#screen-how .how-more');
    if (!list || document.getElementById('sound-credits')) return;
    const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    row.id = 'sound-credits'; dt.textContent = 'Sound credits'; dd.textContent = CREDIT;
    row.appendChild(dt); row.appendChild(dd); list.appendChild(row);
  }

  /* ---------------- ahead of need ----------------
     Every take of every sound, rendered into the cache without playing anything and without a game. A short slice at a time,
     starting as the page loads. The order is what a player meets first, and every sound gets its first take before any
     sound gets its second, so a quick start never has to build a punch or a shot on the spot.
     For a loading bar: SS.sfxGuns.prepare(done) calls done once the recordings have arrived (or failed) AND every take is
     rendered; SS.sfxGuns.progress() is 0..1 and never goes back. Neither needs a game. */
  const FIRST = ('melee_hit_metal melee_hit_prop melee_hit_wall melee_hit melee_swing fire_pistol fire_smg dry mag_out mag_in slide_rack ' +
    'slide_release slide_lock slide_home mag_catch mag_guide pouch regrip low_ammo mag_out:smg mag_in:smg bolt_pull bolt_rack casing mag_drop ads_in ads_out swap ' +
    'fire_pistol:akimbo0 fire_pistol:akimbo1 akimbo_unlock').split(' ');
  const jobs = [], callbacks = [];
  let started = false, running = false, offline = null, sampled = false, rendered = 0, queued = 0, shown = 0;
  const hook = SS.sfxGuns = { credits: CREDIT, ready: false, ms: 0, worst: 0, left: 0, prepare: prepare, progress: progress };
  A.prepareGuns = prepare;
  function progress() {
    const f = hook.samples, got = sampled ? 1 : f && f.wanted ? f.got / f.wanted : 0;
    shown = hook.ready ? 1 : Math.max(shown, Math.min(0.99, 0.3 * got + 0.7 * (queued ? rendered / queued : 0)));
    return shown;
  }
  function settle() {
    if (jobs.length || running || !sampled) return;
    hook.ready = true;
    if (hook.samples) hook.samples.done = true;
    callbacks.splice(0).forEach((f) => { try { f(); } catch (e) { /* the caller's business */ } });
  }
  function prepare(done) {
    if (done) callbacks.push(done);
    if (!started) {
      started = true;
      const names = FIRST.filter((n) => S[n]).concat(Object.keys(S).filter((n) => FIRST.indexOf(n) < 0));
      const most = Math.max.apply(null, names.map((n) => S[n][2]));
      for (let v = 0; v < most; v++) names.forEach((n) => { if (v < S[n][2]) jobs.push([n, v]); });
      queued += jobs.length;
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      try { offline = OAC ? new OAC(1, 1, 48000) : null; } catch (e) { offline = null; }
    }
    if (jobs.length) { if (!running) { running = true; setTimeout(work, 0); } }
    else settle();
  }
  function work() {
    const ctx = offline || A.ctx;
    if (!ctx) { setTimeout(work, 200); return; }                  /* no offline context: wait for the live one */
    const t0 = performance.now();
    while (jobs.length && performance.now() - t0 < 8) {
      const job = jobs.shift(), list = cache[job[0]] || (cache[job[0]] = []);
      rendered++;
      if (list[job[1]] && !job[2]) continue;                   /* job[2]: build it again, a recording has landed */
      const before = performance.now();
      own = lcg;
      try { list[job[1]] = render(ctx, job[0], job[1]); } catch (e) { /* that one is built when it is played */ } finally { own = null; }
      hook.worst = Math.max(hook.worst, performance.now() - before);
    }
    hook.ms += performance.now() - t0; hook.left = jobs.length;
    if (jobs.length) { setTimeout(work, 4); return; }
    running = false;
    settle();
  }
  prepare();
  credit();

  /* ---------------- fetch and decode the recordings, while the title is up ----------------
     A role that fails is left to its synthesized stand-in. The first file is tried alone, so a page without the folder
     asks for it once and no more. */
  function decode(ctx, bytes) { return new Promise((ok, no) => { const p = ctx.decodeAudioData(bytes, ok, no); if (p && p.catch) p.catch(no); }); }
  function grab(ctx, file) {
    return fetch(BASE + file + '.mp3').then((res) => { if (!res.ok) throw new Error(res.status); return res.arrayBuffer(); })
      .then((bytes) => decode(ctx, bytes)).then((buf) => {
        const x = new Float32Array(buf.getChannelData(0));
        if (buf.numberOfChannels > 1) { const y = buf.getChannelData(1); for (let i = 0; i < x.length; i++) x[i] = (x[i] + y[i]) / 2; }
        let pk = 1e-6;
        for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > pk) pk = Math.abs(x[i]);
        for (let i = 0; i < x.length; i++) x[i] /= pk;
        return x;
      });
  }
  /* where a report begins: browsers disagree by a few ms on the silence an MP3 starts with */
  function onset(x) { let i = 0; while (i < x.length && Math.abs(x[i]) < 0.12) i++; return i < x.length ? i / 48000 : 0; }
  function rebuild() {
    for (const name in wants) {
      if (!Object.keys(wants[name]).some((role) => decoded[role]) || !S[name]) continue;
      for (let v = 0; v < S[name][2]; v++) jobs.push([name, v, true]);
    }
    hook.left = jobs.length; queued += jobs.length;
    if (jobs.length) { hook.ready = false; if (!running) { running = true; setTimeout(work, 0); } }
  }
  function load() {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext, roles = Object.keys(SAMPLES);
    hook.samples = { wanted: 0, got: 0, done: !roles.length };
    const settled = () => { sampled = true; prepare(); };
    if (!roles.length || !OAC || !window.fetch) { settled(); return; }
    const ctx = new OAC(1, 1, 48000), files = {};
    roles.forEach((role) => SAMPLES[role].forEach((f) => { files[f[0]] = null; }));
    const names = Object.keys(files);
    hook.samples.wanted = names.length;
    const one = (f) => grab(ctx, f).then((x) => { files[f] = x; hook.samples.got++; }).catch(() => {});
    one(names[0]).then(() => (files[names[0]] ? Promise.all(names.slice(1).map(one)) : null)).then(() => {
      roles.forEach((role) => {
        const list = SAMPLES[role].filter((f) => files[f[0]]).map((f) => ({ x: files[f[0]], hit: f[1] < 0 ? onset(files[f[0]]) + (f[2] || 0) / 1000 : f[1] / 1000 }));
        if (list.length) decoded[role] = list;
      });
      /* whatever was already built with a stand-in is built again; the rest of the queue picks the recordings up */
      rebuild();
      settled();
    }).catch(settled);
  }
  load();
})();
