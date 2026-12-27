'use strict';
/* Scrap Storm: the local player. Looking, movement (run, sprint, slide, hop, air strafe, mantle, vault, double jump, wall run,
   wall kick, timed wall bounce, mantle boost), momentum, sludge, taking damage and the smooth world camera. */
(function () {
  const SS = window.SS, W = SS.world, A = SS.audio, I = SS.input, G = SS.game;
  /* movement numbers, in arena units (one floor panel is 4 wide) */
  const RUN = 8.6, SPRINT = 12.8, TOP = 21, GRAV = 27, JUMP = 8.6, AIR_CAP = 1.2, EYE = 1.62, SLIDE_EYE = 0.95;
  const JUMP2 = 10.2, MAXV = 30, STEP = 0.6, REACH = 1.7, VAULT = 1.35;
  const BUF = 0.15, COYOTE = 0.12, HZ = 240;
  /* a press this close (seconds) before the feet touch is a ground jump on landing, not a double jump */
  const LAND_BUF = 0.12;
  /* wall run: the top must be this far above the feet to start one; a low-gravity arc (up, then a long float) */
  const RUNWALL = 1.2, WALL_UP = 3.6, WALL_G_UP = 6, WALL_G_DOWN = 2;
  /* above this height the border cells are solid for the player whatever the collision grid says */
  const BORDER_Y = 6.8;
  /* a corridor (two runnable walls 5 m apart or less) catches a jump from this far off a wall, body to face */
  const CORRIDOR = 5, CATCH = 1.8;
  /* a chain of kicks up a corridor tops out this far above the floor it left: over a 4.8 deck, not over the yard */
  const ALLEY_TOP = 6;
  /* and nothing done in the air (double jump, bounce, kick, wall run) lifts the feet past this above the floor left:
     jump, double jump, one bounce and another double jump fit under it; a ladder up a wall does not */
  const AIR_TOP = 7.5;
  /* a mantle boost is for a real climb: a step up of this much or less never opens the window */
  const BOOST_STEP = 1.3;
  /* hops (contract 19.7): only a jump PRESSED as the feet land adds speed, this much, up to HOP_MAX; a held jump adds none.
     Speed carried into a chain of hops bleeds off in the air at HOP_BLEED (held: to sprint speed; timed: to HOP_MAX) */
  const HOP_T = 0.12, HOP_ADD = 0.8, HOP_MAX = 16, HOP_BLEED = 2.3;
  /* a wall run meant by the player (stick toward the wall, or flying into it this fast) may add this much; a catch adds nothing */
  const RUN_GAIN = 1.5, RUN_INTO = 2;
  /* the wall bounce: how long its window lasts and its sweet part (seconds from the contact). The window holds you on the wall by
     lightening gravity, but only from this rise (m/s) down, so a jump made right at the wall is held and never floated upward */
  const BNC_T = 0.32, BNC_SWEET = 0.11, HOLD_VY = 6.2;
  /* wall grip (contract 19.9): a run drains it by the second, a kick and a bounce cost a piece, only the ground gives it back.
     A run needs GRIP_RUN seconds' worth to catch; the GRIP_MOVES-th kick or bounce of one air time takes whatever is left */
  const GRIP0 = { run: 0.30, kick: 0.15, bounce: 0.25, perfect: 0.15, delay: 0.25, refill: 1.0 }, GRIP_RUN = 0.25, GRIP_MOVES = 5;
  /* firing takes the sprint (contract 19.7). The ground speed goes to the walk and comes back at this rate (m/s a second),
     never in one step: about 0.2 s each way */
  const GUN_EASE = 22;
  /* how fast each gun lets you move in aim, as a share of the walk (never more than the old 0.75) */
  const AIM0 = { pistol: 0.75, smg: 0.70, shotgun: 0.68, rail: 0.55, launcher: 0.50 }, AIM_MAX = 0.75;
  const PL = SS.player = { RUN, SPRINT, TOP, GRAV, JUMP, EYE, SLIDE_EYE, REACH, STEP };

  if (SS.settings.assist === undefined) SS.settings.assist = true;
  (SS.settingsSpec = SS.settingsSpec || []).push({ key: 'assist', label: 'Easier timing on touch and gamepad', type: 'toggle' });
  /* assist is the Options slider 0..1 (old builds: true / false); the default 0.6 and above give the full 1.35, 0 gives none */
  const assist = () => (I.isTouch || I.padActive ? 1 + 0.35 * SS.clamp((+SS.settings.assist || 0) / 0.6, 0, 1) : 1);
  /* options (contract 19.8): a missing or odd value is always today's behaviour */
  const num = (k, d) => (typeof SS.settings[k] === 'number' && SS.settings[k] >= 0 ? Math.min(1, SS.settings[k]) : d);

  /* every field a fresh run starts with; other modules may read all of them */
  const FRESH = {
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, hp: 100, alive: true,
    bob: 0, shake: 0, hurtT: 0, sinceHurt: 99, od: 0, safeT: 0,
    grounded: true, groundT: 1, airT: 0, jumpBuf: 0, sincePress: 9, ownPress: 9, coyote: 0, slideBuf: 0, sliding: false, slideT: 0, slideCd: 0, sprinting: false,
    eyeH: EYE, landDip: 0, tilt: 0, hops: 0, speed: 0,
    airJumps: 0, wallrun: 0, wallT: 0, wallNx: 0, wallNz: 0, mantling: 0, mantleY: 0, grappling: false,
    grip: 1, exposed: 0,   /* wall grip left 0..1, and how long the feet have been off the ground 0..1 (robots read it) */
    tech: null          /* a timing window on screen: { kind, t, dur, sweet0, sweet1, result } or null */
  };
  const p = G.p = Object.assign({ r: 0.45, fov: 74 }, FRESH);
  const V = G.view, fwd = V.fwd, rgt = V.rgt, upv = V.upv, eye = V.eye;

  /* critically damped springs: the camera never snaps, position and velocity stay continuous */
  const sEye = { x: EYE, v: 0 }, sDip = { x: 0, v: 0 }, sStep = { x: 0, v: 0 }, sRoll = { x: 0, v: 0 }, sFov = { x: 74, v: 0 }, sBob = { x: 0, v: 0 }, sNod = { x: 0, v: 0 };
  function spring(s, target, w, h) {
    const x = s.x - target, e = Math.exp(-w * h), t = (s.v + w * x) * h;
    s.v = (s.v - w * t) * e; s.x = target + (x + t) * e;
  }

  /* private movement state */
  const M = { on: false, t: 0, ts: 0, dur: 0.36, vault: false, x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, mx0: 0, mz0: 0, mx1: 0, mz1: 0,
    ux: 0, uz: 0, two: false, cut: false, easing: false, yA: 0, m0y: 0, mMid: 0, held: false, fast: 0, slow: 0, nod: 0, boost: 0, cd: 0,
    hvx: 0, hvz: 0, hvT: 0, push: 0, wvy: 0, chain: false,
    floorY: 0, reach: 0.9, runKey: -1, runY: 0, alley: false, cap: 0, dip: 0 };
  const used = [];                                    /* wall faces bounced off since the feet or a run on another face cleared them */
  const bnc = { vx: 0, vz: 0, nx: 0, nz: 0, cd: 0, key: -1, wait: 0 };          /* wait: seconds left of a contact whose window is not shown yet */
  const lock = { nx: 0, nz: 0, plane: 0, t: 0 };
  const safe = { x: 0, y: 0, z: 0, t: 0, has: false };
  let wallCoy = 0, noSteer = 0, techHold = 0, stepPhase = 0, wx = 0, wz = 0, wm = 0, sx = 0, sz = 0;   /* wish direction (sx,sz), amount wm */

  /* v, cut so that the arc it starts tops out at `top` metres above the floor last stood on (or roped from) */
  const headroom = (top, g) => Math.sqrt(2 * g * Math.max(0, M.floorY + top - p.y));
  const airVy = (v) => Math.min(v, headroom(AIR_TOP, GRAV));
  const alleyVy = (v) => Math.min(v, Math.max(2.5, headroom(ALLEY_TOP, GRAV)));
  function freshFaces() { used.length = 0; M.runKey = -1; }
  function clearMoves() {
    freshFaces(); M.floorY = p.y; M.reach = p.r + 0.45;
    M.on = false; M.cut = M.easing = false; M.cd = 0; M.boost = 0; M.hvT = 0; M.push = 0; M.chain = false; sNod.x = sNod.v = 0; bnc.cd = bnc.wait = 0; lock.t = 0; wallCoy = 0; noSteer = 0; techHold = 0;
    sEye.x = EYE; sDip.x = sStep.x = sRoll.x = sBob.x = 0; sEye.v = sDip.v = sStep.v = sRoll.v = sBob.v = sFov.v = 0;
  }

  const bal = (k, d) => (SS.balance && SS.balance.player && SS.balance.player[k] !== undefined ? SS.balance.player[k] : d);

  /* ---------- wall grip, and the numbers read from the balance table when a run starts ---------- */
  const GR = Object.assign({}, GRIP0), aimMove = Object.assign({}, AIM0);
  let gripSent = 1, gripT = 0, slipped = false, wallMoves = 0, hopTo = 0;
  function readBal() {
    if (!SS.bal) return;
    const g = SS.bal('move.grip', GRIP0) || GRIP0;
    for (const k in GRIP0) GR[k] = typeof g[k] === 'number' && g[k] >= 0 ? g[k] : GRIP0[k];
    for (const id in AIM0) { const v = +SS.bal('weapons.' + id + '.aimMove', AIM0[id]); aimMove[id] = v > 0 ? Math.min(AIM_MAX, v) : AIM0[id]; }
  }
  readBal();
  function freshGrip() {
    p.grip = 1; p.exposed = 0; gripT = 0; slipped = false; wallMoves = 0; hopTo = 0;
    if (gripSent !== 1) { gripSent = 1; SS.emit('grip', 1); }
  }
  /* a kick or a bounce: pay for it; the last one an air time allows takes the rest */
  function spend(cost) {
    p.grip = Math.max(0, p.grip - cost);
    if (++wallMoves >= GRIP_MOVES) p.grip = 0;
  }
  /* too little grip: the wall does not take you. Said once per time in the air */
  function slip() {
    if (slipped) return;
    slipped = true; gripSent = 0;
    A.play('tech_miss', 0.5); SS.emit('grip', 0);
  }
  /* the meter fills only with the feet down, after an unbroken moment of it; a touch-and-go hop gives nothing back */
  function tickGrip(h) {
    if (p.grounded && !M.on) {
      slipped = false;
      if ((gripT += h) >= GR.delay) { wallMoves = 0; if (p.grip < 1) p.grip = Math.min(1, p.grip + GR.refill * h); }
      if (p.exposed > 0) p.exposed = Math.max(0, p.exposed - h / 1.47);
    } else {
      gripT = 0;
      if (p.exposed < 1) p.exposed = Math.min(1, p.exposed + h / 2.96);
    }
  }
  /* 0..1: how far the sight is up (weapons.js owns it) */
  const aim = () => (G.ws && G.ws.ads > 0 ? Math.min(1, G.ws.ads) : 0);

  PL.reset = function () {
    Object.assign(p, FRESH); p.hp = bal('hp', 100); V.zoom = 1; V.kick = 0;
    const s = W.zones && W.zones[W.zone] && W.zones[W.zone].spawn;      /* start where the active yard says */
    if (s) { p.x = s.x; p.y = s.y || 0; p.z = s.z; p.yaw = s.yaw || 0; }
    clearMoves(); sFov.x = 74;
    readBal(); freshGrip(); burstT = 0;
    safe.x = p.x; safe.y = p.y; safe.z = p.z; safe.has = true; safe.t = 0;
  };

  PL.respawn = function (x, y, z, yaw) {
    if (p.wallrun) SS.emit('wallrun', 0);
    if (p.sliding) SS.emit('slide', false);
    p.x = x; p.y = y || 0; p.z = z; if (yaw !== undefined) p.yaw = yaw;
    p.vx = p.vy = p.vz = 0; p.speed = 0; p.grounded = true; p.groundT = 1; p.airT = 0;
    p.sliding = false; p.wallrun = 0; p.wallT = 0; p.mantling = 0; p.airJumps = 0; p.jumpBuf = 0; p.slideBuf = 0; p.tech = null;
    p.eyeH = EYE; p.landDip = 0; p.tilt = 0; p.safeT = 1.5;
    clearMoves(); freshGrip(); burstT = 0; PL.basis();
    SS.emit('respawn');
  };

  PL.basis = function () {
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw), sp = Math.sin(p.pitch), cp = Math.cos(p.pitch);
    fwd.x = -sy * cp; fwd.y = sp; fwd.z = -cy * cp;
    rgt.x = cy; rgt.y = 0; rgt.z = -sy;
    upv.x = sy * sp; upv.y = cp; upv.z = cy * sp;
    eye.x = p.x; eye.y = p.y + p.eyeH - p.landDip + sStep.x; eye.z = p.z;
  };

  PL.shake = function (v) { p.shake = Math.max(p.shake, v); };

  /* The full-armour floor (contract 19.2, for every source): a hit with no window open starts one, `window` seconds of game
     time, and notes whether the armour was (nearly) full. While a window that began full runs, no hit takes the armour below
     `floor`: a boss hit and the barrel it smashes cannot kill together. Later hits do not stretch the window. Every other hit
     is as hard as ever. A duel and the sludge drain are left alone. */
  let burstT = 0, burstFull = false, draining = false;
  function armourAfter(cost) {
    if (draining || (SS.duel && SS.duel.active)) return p.hp - cost;
    if (burstT <= 0) {
      burstT = SS.bal('player.burst.window', 0.6);
      burstFull = p.hp >= SS.bal('player.burst.full', 0.9) * SS.bal('player.hp', 100);
    }
    return burstFull ? Math.max(p.hp - cost, Math.min(p.hp, SS.bal('player.burst.floor', 10))) : p.hp - cost;
  }

  /* dmg is before the difficulty multiplier; fx/fz is where it came from; knock pushes the player away */
  PL.hurt = function (dmg, fx, fz, knock) {
    if (G.mode !== 'play' || p.hp <= 0 || p.safeT > 0) return;
    p.hp = armourAfter(dmg * G.D.dmg); p.sinceHurt = 0; p.hurtT = 1; p.shake = Math.max(p.shake, 0.22);
    A.play('hurt');
    const hx = (fx === undefined ? p.x : fx) - p.x, hz = (fz === undefined ? p.z : fz) - p.z, sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    if (SS.hud && SS.hud.damageFrom) SS.hud.damageFrom(Math.atan2(hx * cy - hz * sy, -hx * sy - hz * cy));
    if (knock && !M.on) { const l = Math.hypot(hx, hz) || 1; p.vx -= hx / l * knock; p.vz -= hz / l * knock; }
    SS.emit('hurt', dmg);
    if (p.hp <= 0) { p.hp = 0; p.alive = false; SS.emit('die'); if (G.onGameOver) G.onGameOver(); }
  };

  if (SS.on) SS.on('grapple', (what) => { if (what === 'attach') { p.airJumps = 0; hopTo = 0; freshFaces(); } });

  const smoke = (x, y, z, size, life) => { if (SS.fx && SS.fx.smoke) SS.fx.smoke(x, y, z, size, life); };

  const FEET = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
  /* the top of a crate or barrel under a point, or -Infinity (the props package answers; a build without it has none) */
  const propTop = (x, z, y) => (SS.props && SS.props.groundAt ? SS.props.groundAt(x, z, y) : -Infinity);
  /* Highest floor, block top or prop top under the player's feet that is within stepping reach. */
  function groundUnder(reach) {
    const lim = p.y + reach;
    let g = 0;
    for (const f of FEET) {
      const x = p.x + f[0] * p.r * 0.9, z = p.z + f[1] * p.r * 0.9, h = W.heightAt(x, z), q = propTop(x, z, p.y);
      if (h <= lim && h > g) g = h;
      if (q <= lim && q > g) g = q;
    }
    return g;
  }

  /* Add speed along a direction, but never past `wish` in that direction. In the air `wish` is tiny,
     which is what makes strafing while turning build speed. */
  function accelerate(ux, uz, wish, accel, dt) {
    const add = wish - (p.vx * ux + p.vz * uz);
    if (add <= 0) return;
    const a = Math.min(add, accel * dt);
    p.vx += ux * a; p.vz += uz * a;
  }
  /* Turn the current velocity toward a direction and keep the speed. */
  function steerVel(ux, uz, rate, dt) {
    const s = Math.hypot(p.vx, p.vz);
    if (s < 0.5) return;
    const k = Math.min(1, rate * dt), nx = p.vx / s + (ux - p.vx / s) * k, nz = p.vz / s + (uz - p.vz / s) * k, n = Math.hypot(nx, nz);
    if (n < 0.2) return;
    p.vx = nx / n * s; p.vz = nz / n * s;
  }
  function setSpeed(s) {
    const c = Math.hypot(p.vx, p.vz);
    if (c > 0.001) { p.vx *= s / c; p.vz *= s / c; }
  }

  /* ---------- timing windows (the HUD draws p.tech) ---------- */
  function openTech(kind, dur, sweet0, sweet1) {
    const k = assist();
    p.tech = { kind, t: 0, dur: dur * k, sweet0, sweet1: sweet1 * k, result: null };
  }
  const isOpen = (kind) => p.tech && p.tech.kind === kind && p.tech.result === null;
  function resolveTech(result) { if (p.tech) { p.tech.result = result; techHold = 0.35; } }
  function tickTech(h) {
    const t = p.tech;
    if (!t) return;
    if (t.result === null) {
      t.t += h;
      /* only the timed wall bounce can be missed: an unused boost or kick window just closes (moving is not failing) */
      if (t.t > t.dur && !(t.kind === 'mantle' && M.on)) {
        if (t.kind === 'bounce') { resolveTech('miss'); A.play('tech_miss', 0.6); } else p.tech = null;
      }
    } else if ((techHold -= h) <= 0) p.tech = null;
  }

  /* ---------- wall bounce ----------
     It needs a press of its own, made in the air: p.ownPress is the time since such a press (the press that made a jump, a kick or
     a boost is spent, and never counts here; p.sincePress is the time since any press) */
  /* pushing square into a wall whose top this arc still brings into reach: that is a climb, never a bounce */
  function climbing(nx, nz) {
    if (wm <= 0.3 || sx * nx + sz * nz > -0.6 || !climbOk()) return false;
    const x = p.x - nx * (p.r + 0.1), z = p.z - nz * (p.r + 0.1);
    if (CL(W.toCell(x)) || CL(W.toCell(z)) || hz(x, z)) return false;
    const up = Math.max(0, p.vy);
    return W.heightAt(x, z) < p.y + up * up / (2 * GRAV) + REACH - 0.05;
  }
  /* the contact is remembered, and its window opens while a press would really bounce: feet off the ground, no top to climb */
  function openBounce() {
    if (p.grounded || p.wallrun || p.grappling || isOpen('bounce')) return;
    const nx = bnc.nx, nz = bnc.nz;
    if (climbing(nx, nz) || W.heightAt(p.x - nx * (p.r + 0.25), p.z - nz * (p.r + 0.25)) <= p.y + REACH) return;
    openTech('bounce', BNC_T, 0, BNC_SWEET);
    p.tech.t = Math.max(0, p.tech.dur - bnc.wait); bnc.wait = 0;      /* the clock runs from the contact */
    p.vy = Math.max(p.vy, 0);
    if (p.ownPress <= BUF * assist()) bounce(p.ownPress <= 0.07 * assist());    /* pressed just before contact */
  }
  function bounce(perfect) {
    const s = Math.hypot(bnc.vx, bnc.vz), nx = bnc.nx, nz = bnc.nz, vn = bnc.vx * nx + bnc.vz * nz;
    let dx = (bnc.vx - 2 * vn * nx) / s, dz = (bnc.vz - 2 * vn * nz) / s;
    const lx = -Math.sin(p.yaw), lz = -Math.cos(p.yaw);
    if (lx * nx + lz * nz > 0.1) { dx += (lx - dx) * 0.5; dz += (lz - dz) * 0.5; }
    let l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const away = dx * nx + dz * nz;
    if (away < 0.4) { dx += nx * (0.4 - away); dz += nz * (0.4 - away); l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
    const out = Math.min(MAXV, s * (perfect ? 1.25 : 1.12));
    p.vx = dx * out; p.vz = dz * out; p.vy = airVy(perfect ? 9.2 : 7.2);
    p.grounded = false; p.coyote = 0; p.jumpBuf = 0; p.sincePress = p.ownPress = 9; p.airJumps = 0; p.sliding = false; bnc.cd = 0.2; bnc.wait = 0; noSteer = 0.6;
    const key = bnc.key;
    used.push(key); M.runKey = key; M.runY = p.y; hopTo = 0;
    spend(perfect ? GR.perfect : GR.bounce);
    resolveTech(perfect ? 'perfect' : 'good');
    A.play(perfect ? 'bounce_perfect' : 'bounce'); A.play('tech_ok', perfect ? 1 : 0.6);
    smoke(p.x - nx * 0.4, p.y + 0.4, p.z - nz * 0.4, perfect ? 0.5 : 0.3, 0.4);
    PL.shake(perfect ? 0.14 : 0.09);
    SS.emit('bounce', perfect ? 1 : 0.6);
  }

  /* ---------- mantle and vault ---------- */
  /* with automatic climbing off, a ledge is climbed only while the jump button is in use */
  const climbOk = () => SS.settings.autoMantle !== false || I.jumpHeld || p.sincePress < 0.65;
  const hz = (x, z) => W.hazardAt && W.hazardAt(x, z);
  const CL = (c) => c <= 0 || c >= W.N - 1;                        /* a border column or row: never a ledge */
  const onTop = (x, z, h) => Math.abs(W.heightAt(x, z) - h) < 0.05;
  /* the way from here to (tx, tz) is open and the whole footprint fits there */
  function clearPath(tx, tz, h) {
    const r = p.r, l = Math.hypot(tx - p.x, tz - p.z) || 1, ox = -(tz - p.z) / l * r, oz = (tx - p.x) / l * r;
    for (let i = 1; i <= 8; i++) {
      const x = p.x + (tx - p.x) * i / 8, z = p.z + (tz - p.z) * i / 8;
      if (W.heightAt(x, z) > h + 0.05 || (i > 4 && (W.heightAt(x + ox, z + oz) > h + STEP || W.heightAt(x - ox, z - oz) > h + STEP))) return false;
    }
    for (let i = 1; i < FEET.length; i++) if (W.heightAt(tx + FEET[i][0] * r, tz + FEET[i][1] * r) > h + STEP) return false;
    return !hz(tx, tz) && onTop(tx, tz, h);
  }
  const cap = (v, max) => (v > max ? max / v : 1);                 /* scale that keeps a curve tangent from overshooting */

  /* how: undefined = automatic, 'walk' = pushed into a low block, 'wall' = forward and jump out of a wall run */
  /* the velocity we arrived with: a wall that stopped us a moment ago must not turn the climb into a standstill */
  const arrival = { x: 0, z: 0 };
  function arrive(dx, dz, walk) {
    arrival.x = p.vx; arrival.z = p.vz;
    if (!walk && M.hvT > 0 && wm > 0.3 && M.hvx * dx + M.hvz * dz > 0 && Math.hypot(M.hvx, M.hvz) > Math.hypot(p.vx, p.vz)) { arrival.x = M.hvx; arrival.z = M.hvz; }
    return arrival;
  }

  /* a crate or barrel in the way: same rules as a low block, and the climb ends on its lid */
  function tryProp(dx, dz, how, far) {
    if (!(SS.props && SS.props.groundAt)) return false;
    const air = !p.grounded, r = p.r, walk = how === 'walk';
    let top = -Infinity;
    for (let i = 0; i < 4; i++) {
      const t = r + 0.05 + far * i / 3, q = propTop(p.x + dx * t, p.z + dz * t, p.y);
      if (q - p.y > (air ? 0.3 : STEP)) { top = q; break; }
    }
    const rise = top - p.y;
    if (!(rise <= (air ? REACH : VAULT))) return false;
    const a = arrive(dx, dz, walk), vx = a.x, vz = a.z, speed = Math.hypot(vx, vz), into = vx * dx + vz * dz;
    if (!how && !air && !(into > 9.5 || (p.sprinting && into > 6))) return false;
    if (!how && air && into < 0) return false;
    let ux = dx, uz = dz;
    if (!how && speed > 3 && into > speed * 0.85) { ux = vx / speed; uz = vz / speed; }
    let t0 = -1, t1 = -1;
    for (let t = 0.1; t <= far + r + 2.2; t += 0.05) {
      if (Math.abs(propTop(p.x + ux * t, p.z + uz * t, top) - top) < 0.05) { if (t0 < 0) t0 = t; t1 = t; } else if (t0 >= 0) break;
    }
    if (t0 < 0) return false;
    const dist = (t0 + t1) / 2, tx = p.x + ux * dist, tz = p.z + uz * dist;
    for (let i = 1; i <= 4; i++) if (W.heightAt(p.x + (tx - p.x) * i / 4, p.z + (tz - p.z) * i / 4) > top + 0.05) return false;
    const vault = !how && rise <= VAULT && speed >= 9.5 && into > speed * 0.5;
    let dur = vault ? SS.clamp(0.2 + rise * 0.04, 0.2, 0.28) : walk ? 0.34 : Math.min(0.43, 0.3 + rise * 0.06);
    if (vault && dist < speed * dur) dur = Math.max(0.14, dist / speed);
    beginMantle(tx, tz, top, dist, ux, uz, dur, vault, wm > 0.3 && sx * ux + sz * uz > 0.2, vx, vz);
    return true;
  }

  function tryLedge(dx, dz, how) {
    const air = !p.grounded, r = p.r, walk = how === 'walk';
    const far = air ? 0.8 : 0.35 + Math.min(0.55, Math.hypot(p.vx, p.vz) * 0.035);
    if (tryProp(dx, dz, how, far)) return true;
    let px = 0, pz = 0, h = 0, found = false;
    for (let i = 0; i < 4 && !found; i++) {
      px = p.x + dx * (r + 0.05 + far * i / 3); pz = p.z + dz * (r + 0.05 + far * i / 3);
      h = W.heightAt(px, pz);
      found = h - p.y > (air ? 0.3 : STEP);
    }
    if (!found) return false;
    const rise = h - p.y;
    if (rise > (air ? REACH : VAULT)) return false;
    const CELL = W.CELL, c = W.toCell(px), rr = W.toCell(pz), minX = c * CELL - W.HALF, minZ = rr * CELL - W.HALF, pad = r + 0.06;
    if (CL(c) || CL(rr)) return false;
    const a = arrive(dx, dz, walk), vx = a.x, vz = a.z;
    const speed = Math.hypot(vx, vz), into = vx * dx + vz * dz;
    if (!how && !air && !(into > 9.5 || (p.sprinting && into > 6))) return false;
    /* which face of the block is in front of us */
    const ox = Math.max(minX - p.x, p.x - minX - CELL), oz = Math.max(minZ - p.z, p.z - minZ - CELL);
    const fx = ox > oz ? (p.x < minX ? -1 : 1) : 0, fz = ox > oz ? 0 : (p.z < minZ ? -1 : 1);
    if (!how && air) {
      const vn = vx * fx + vz * fz;
      if (vn > 1) return false;                                    /* leaving it (after a kick) */
      /* passing a wall at a shallow angle is a wall run, not a climb (unless the stick points into it) */
      if (speed >= 7 && rise >= RUNWALL && -vn < 0.75 * Math.sqrt(Math.max(0, speed * speed - vn * vn)) &&
          !(wm > 0.3 && sx * fx + sz * fz < (lock.t > 0 && lock.nx === fx && lock.nz === fz && lock.plane === (fx ? c : rr) ? -0.35 : -0.6)) &&
          p.y - groundUnder(0.3) >= 0.35) return false;
    }
    const vault = !how && rise <= VAULT && speed >= 9.5 && into > speed * 0.5;

    /* direction of travel, then walk it across the top: the landing stays on this surface, 0.6 short of its far edge */
    let ux = dx, uz = dz;
    if (!how && speed > 3 && into > speed * 0.6) { ux = vx / speed; uz = vz / speed; }
    const held = wm > 0.3 && sx * ux + sz * uz > 0.2;
    let dur = vault ? SS.clamp(0.2 + rise * 0.04, 0.2, 0.28) : walk ? 0.34 : Math.min(0.43, 0.3 + rise * 0.06);
    let face = -1;
    for (let t = 0; t <= far + r + 1.2; t += 0.05) if (onTop(p.x + ux * t, p.z + uz * t, h)) { face = t; break; }
    let dist = -1;
    if (face >= 0) {
      const want = vault ? Math.max(face + 0.4, speed * dur) : walk ? face + 0.75 : held ? Math.max(face + 0.5, 0.82 * speed * dur) : face + 0.9;
      const ex = Math.abs(ux) > 0.3 ? Math.sign(ux) * 0.6 : 0, ez = Math.abs(uz) > 0.3 ? Math.sign(uz) * 0.6 : 0;
      for (let t = face + 0.15; t <= want + 0.05; t += 0.1) {
        const x = p.x + ux * t, z = p.z + uz * t;
        if (!onTop(x, z, h)) break;
        if (onTop(x + ex, z, h) && onTop(x, z + ez, h)) dist = t;
      }
    }
    let tx = p.x + ux * dist, tz = p.z + uz * dist;
    if (dist < 0 || !clearPath(tx, tz, h)) {      /* a corner or a tight spot: a short step onto the block */
      tx = SS.clamp(p.x + dx * (r + 0.3), minX + pad, minX + CELL - pad); tz = SS.clamp(p.z + dz * (r + 0.3), minZ + pad, minZ + CELL - pad);
      if (!clearPath(tx, tz, h)) return false;
    }
    dist = Math.hypot(tx - p.x, tz - p.z) || 0.01; ux = (tx - p.x) / dist; uz = (tz - p.z) / dist;
    /* a short surface means a shorter climb, not a slower one */
    if (vault) { if (dist < speed * dur) dur = Math.max(0.14, dist / speed); }
    else if (!walk && held && speed > 11) dur = SS.clamp(dist / (0.94 * speed), 0.18, dur);     /* a sprint never slows on the way up */
    else if (!walk && speed > 3 && dist < 0.76 * speed * dur) dur = Math.max(0.24 + rise * 0.02, dist / (0.8 * speed));
    beginMantle(tx, tz, h, dist, ux, uz, dur, vault, held, vx, vz);
    return true;
  }

  function beginMantle(tx, tz, h, dist, ux, uz, dur, vault, held, vx, vz) {
    const speed = Math.hypot(vx, vz), rise = h - p.y;

    M.on = true; M.t = 0; M.ts = 0; M.dur = dur; M.vault = vault; M.boost = 0; M.push = 0; M.hvT = 0;
    M.x0 = p.x; M.y0 = p.y; M.z0 = p.z; M.x1 = tx; M.y1 = h; M.z1 = tz; M.ux = ux; M.uz = uz; M.held = held;
    M.fast = vault ? speed : SS.clamp(speed * (held && speed > 11 ? 0.95 : 0.92), 5, 16); M.slow = vault ? speed : 1.5;
    const out = held || vault ? M.fast : M.slow;
    const k0 = dur * cap(speed * dur, dist * 2.4), k1 = dur * cap(out * dur, dist * 2.4);
    M.mx0 = vx * k0; M.mz0 = vz * k0; M.mx1 = ux * out * k1; M.mz1 = uz * out * k1;
    /* height: from the vertical speed we had. Caught low, the eye waits just over the edge (the hands show) and then presses up */
    M.yA = h + 0.5 - EYE; M.two = !vault && p.y < M.yA - 0.05;
    if (M.two) {
      M.m0y = SS.clamp(p.vy * dur, -0.3, 8 * (M.yA - p.y));
      M.mMid = Math.min((h - p.y) * 1.2, 8 * (M.yA - p.y), 4 * (h - M.yA));
    } else M.m0y = SS.clamp(p.vy * dur * 0.75, -1.2, rise * 2.2);
    M.nod = SS.clamp(0.06 + rise * 0.03, 0.08, 0.11);
    if (p.wallrun) endWall(false);
    if (p.sliding) { p.sliding = false; SS.emit('slide', false); }
    hopTo = 0;
    p.mantling = 0.001; p.mantleY = h; p.airJumps = 0; p.vx = vx; p.vz = vz; p.vy = 0; p.grounded = false; p.coyote = 0;
    if (p.tech && p.tech.result === null) p.tech = null;
    A.play(vault ? 'vault' : 'mantle');
    if (!vault) sDip.v = Math.max(sDip.v, 0.9);
    SS.emit('mantle', vault ? 'vault' : 'start');
  }

  /* walking square into a waist-high block climbs it after a short push; strafing or brushing past never does */
  function pushClimb(h) {
    if (I.moveY > 0.6 && Math.abs(I.moveX) < 0.45 && !p.sliding && !p.grappling) {
      const lx = -Math.sin(p.yaw), lz = -Math.cos(p.yaw);
      for (const d of DIRS) {
        if (lx * d[0] + lz * d[1] < 0.866) continue;
        const x = p.x + d[0] * (p.r + 0.12), z = p.z + d[1] * (p.r + 0.12);
        const rise = Math.max(W.heightAt(x, z), propTop(x, z, p.y)) - p.y;
        if (rise <= STEP || rise > VAULT + 0.01) continue;
        M.push += h;
        return M.push >= 0.25 && tryLedge(d[0], d[1], 'walk');
      }
    }
    M.push = 0;
    return false;
  }

  function findLedge() {
    let dx = sx, dz = sz;
    if (wm < 0.3) { const s = Math.hypot(p.vx, p.vz); if (s < 1) return false; dx = p.vx / s; dz = p.vz / s; }
    if (tryLedge(dx, dz)) return true;
    if (Math.abs(dx) > 0.45 && Math.abs(dx) < 0.999 && tryLedge(Math.sign(dx), 0)) return true;
    return Math.abs(dz) > 0.45 && Math.abs(dz) < 0.999 && tryLedge(0, Math.sign(dz));
  }

  const herm = (a, b, ma, mb, s) => { const s2 = s * s, s3 = s2 * s; return a * (2 * s3 - 3 * s2 + 1) + ma * (s3 - 2 * s2 + s) + b * (3 * s2 - 2 * s3) + mb * (s3 - s2); };

  /* is the way free for the next 3 m from (x, z) at floor height y */
  function freeAhead(x, z, ux, uz, y) {
    const ox = -uz * p.r, oz = ux * p.r;
    for (let t = 0.5; t <= 3.01; t += 0.25) {
      const ax = x + ux * t, az = z + uz * t;
      if (W.heightAt(ax, az) > y + STEP || W.heightAt(ax + ox, az + oz) > y + STEP || W.heightAt(ax - ox, az - oz) > y + STEP) return false;
    }
    return true;
  }
  function boost(q) {
    const s = Math.hypot(p.vx, p.vz);
    const dx = s > 3 ? p.vx / s : -Math.sin(p.yaw), dz = s > 3 ? p.vz / s : -Math.cos(p.yaw);
    if (!freeAhead(p.x, p.z, dx, dz, p.y)) { M.boost = 0; return; }
    const out = Math.min(MAXV, Math.max(s, SPRINT) + (q > 0.8 ? 7.5 : 5));
    p.vx = dx * out; p.vz = dz * out; p.vy = q > 0.8 ? 6.8 : 5.5; p.grounded = false; p.coyote = 0; M.boost = 0; M.cd = 0.1; hopTo = 0;
    A.play('mantle_boost'); A.play('tech_ok', q > 0.8 ? 1 : 0.6);
    smoke(p.x - dx * 0.3, p.y + 0.3, p.z - dz * 0.3, 0.4, 0.4);
    SS.emit('mantle', 'boost');
  }
  function pressBoost() {
    const t = p.tech, q = t.t >= t.sweet0 && t.t <= t.sweet1 ? 1 : 0.6;
    p.jumpBuf = 0; p.slideBuf = 0; p.ownPress = 9;
    resolveTech(q > 0.8 ? 'perfect' : 'good');
    if (M.on) M.boost = q; else boost(q);
  }

  function stepMantle(h) {
    M.t += h;
    const s = Math.min(1, M.t / M.dur), moving = wm > 0.3 && sx * M.ux + sz * M.uz > 0.2;
    /* stick let go early in the climb: bend the rest of the curve to a stop, from where we are and as fast as we are */
    if (M.held && !M.vault && wm < 0.2 && s < 0.6) {
      const left = M.dur - M.t + h, dist = Math.hypot(M.x1 - p.x, M.z1 - p.z) || 0.01;
      const k = left * cap(Math.hypot(p.vx, p.vz) * left, dist * 2.4);
      M.held = false; M.ts = M.t - h; M.x0 = p.x; M.z0 = p.z;
      M.mx0 = p.vx * k; M.mz0 = p.vz * k; M.mx1 = M.ux * M.slow * left; M.mz1 = M.uz * M.slow * left;
    }
    const u = Math.min(1, (M.t - M.ts) / (M.dur - M.ts));
    const x = herm(M.x0, M.x1, M.mx0, M.mx1, u), z = herm(M.z0, M.z1, M.mz0, M.mz1, u);
    const px = p.x, pz = p.z;
    p.x = x; p.z = z;
    W.resolveCircle(p, p.r, M.y1 + STEP);                /* the curve may bulge sideways: never into a taller front */
    p.vx = (p.x - px) / h; p.vz = (p.z - pz) / h;        /* the speed others read is the real one */
    if (!M.two) p.y = herm(M.y0, M.y1, M.m0y, 0, Math.min(1, s / 0.75));
    else if (s < 1 / 3) p.y = herm(M.y0, M.yA, M.m0y / 3, M.mMid / 3, s * 3);
    else { const L = 0.85 - 1 / 3; p.y = herm(M.yA, M.y1, M.mMid * L, 0, Math.min(1, (s - 1 / 3) / L)); }
    p.mantling = Math.max(0.001, s);
    if (!M.vault && !p.tech && M.dur - M.t <= 0.1 && M.y1 - M.floorY > BOOST_STEP && freeAhead(M.x1, M.z1, M.ux, M.uz, M.y1)) openTech('mantle', 0.36, 0.06, 0.21);
    if (isOpen('mantle') && (p.jumpBuf > 0 || p.slideBuf > 0.2)) pressBoost();
    if (s >= 1) {
      const out = moving || M.vault ? M.fast : M.slow;
      const spare = Math.min(h, Math.max(0, M.t - M.dur));          /* the part of this slice past the end still moves */
      p.x += M.ux * out * spare; p.z += M.uz * out * spare;
      M.on = false; p.mantling = 0; p.y = M.y1; p.vx = M.ux * out; p.vz = M.uz * out; p.vy = 0; p.grounded = true; p.groundT = 0.001; p.coyote = COYOTE;
      SS.emit('mantle', 'end');
      if (M.boost) boost(M.boost);
    }
  }

  /* ---------- wall run ---------- */
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const planeOf = (nx, nz) => W.toCell(nx ? p.x - nx * M.reach : p.z - nz * M.reach);
  const wallTop = (nx, nz) => W.heightAt(p.x - nx * M.reach, p.z - nz * M.reach);
  const faceKey = (nx, nz) => (nx + 1) * 1000 + (nz + 1) * 100 + planeOf(nx, nz);
  /* the face behind a contact normal that may lean off the axis at a corner */
  const faceOf = (nx, nz) => (Math.abs(nx) > Math.abs(nz) ? faceKey(Math.sign(nx), 0) : faceKey(0, Math.sign(nz)));
  /* from the player's middle to the edge of this cell on the wall's side (normal nx, nz points out of the wall) */
  function faceDist(nx, nz) {
    const v = nx ? p.x : p.z, lo = W.toCell(v) * W.CELL - W.HALF;
    return (nx || nz) > 0 ? v - lo : lo + W.CELL - v;
  }
  /* a runnable wall on this side and another facing it, close enough to cross with one kick */
  function corridorSide(nx, nz) {
    if (W.CELL > CORRIDOR) return false;
    const d = faceDist(nx, nz), e = W.CELL - d, y = p.y + RUNWALL;
    return W.heightAt(p.x - nx * (d + 0.1), p.z - nz * (d + 0.1)) >= y && W.heightAt(p.x + nx * (e + 0.1), p.z + nz * (e + 0.1)) >= y;
  }
  const corridor = () => corridorSide(1, 0) || corridorSide(0, 1);

  /* out of the end of an alley chain with a ledge below and ahead: the chain is over, so settle onto it */
  function deckAhead() {
    if (!M.alley || corridor()) return false;
    const s = Math.hypot(p.vx, p.vz) || 1;
    for (let t = 0; t <= 6; t++) {
      const h = W.heightAt(p.x + p.vx / s * t, p.z + p.vz / s * t);
      if (h >= 2 && h <= p.y + 0.2 && h > p.y - 3.5) return true;
    }
    return false;
  }

  function startWall() {
    const speed = Math.hypot(p.vx, p.vz);
    if (speed < 7 || p.vy > 9 || p.airT < 0.08 || p.y - groundUnder(0.3) < 0.35) return;
    let best = -1e9, bx = 0, bz = 0, breach = 0, bkey = -1, bmeant = false;
    for (const d of DIRS) {
      const nx = -d[0], nz = -d[1], near = p.r + 0.45;
      const into = -(p.vx * nx + p.vz * nz), tx = p.vx + nx * into, tz = p.vz + nz * into, along = Math.hypot(tx, tz);
      const stick = wm > 0.3 ? sx * nx + sz * nz : 0;
      /* the player means this wall: the stick leans to it, or the body is flying into it (a diagonal run-up with forward alone) */
      const meant = -stick * wm > 0.3 || into >= RUN_INTO;
      let reach = near;
      /* between two walls the catch reaches much further, so the middle of an alley is not dead: but only for a wall that is
         meant. A plain jump down a lane stays a plain jump */
      if (meant && corridorSide(nx, nz)) {
        const f = faceDist(nx, nz);
        if (f - p.r <= CATCH) reach = Math.max(near, f + 0.2);
      }
      M.reach = reach;
      if (wallTop(nx, nz) < p.y + RUNWALL) continue;
      if (along < 6 || into > along || into < (reach > near ? -1.5 : -3.5)) continue;
      if (stick > 0.6) continue;
      const key = faceKey(nx, nz);
      if (lock.t > 0 && lock.nx === nx && lock.nz === nz && lock.plane === planeOf(nx, nz)) continue;
      if (key === M.runKey && p.y > M.runY + 0.3) continue;       /* the same face again, with nothing between, gains no height */
      /* the wall we are moving or pushing toward, then the nearer one */
      const score = into - stick * 6 - faceDist(nx, nz) * 0.5;
      if (score > best) { best = score; bx = nx; bz = nz; breach = reach; bkey = key; bmeant = meant; }
    }
    M.reach = p.r + 0.45;
    if (bkey < 0) return;
    if (p.grip < GR.run * GRIP_RUN) { slip(); return; }           /* no grip: the wall does not take you, you slide down it */
    const nx = bx, nz = bz, into = -(p.vx * nx + p.vz * nz), tx = p.vx + nx * into, tz = p.vz + nz * into, along = Math.hypot(tx, tz);
    M.reach = breach;
    /* a run that was meant adds a small burst (the rest of the gain is the kick); a catch never adds to the speed it met */
    M.cap = Math.min(MAXV, speed + (bmeant ? RUN_GAIN : 0)); M.dip = 0; hopTo = 0;
    const keep = Math.min(M.cap, speed + 0.6 + Math.min(3, Math.max(0, -p.vy) * 0.22));
    p.vx = tx / along * keep; p.vz = tz / along * keep;
    /* keep most of the rise (stepWall eases to it); falling fast, the wall catches you with a smaller one. Out of a kick the
       run is flatter, so a chain does not climb off the top of its walls */
    M.wvy = M.chain ? 1.8 : p.vy > -2 ? SS.clamp(p.vy * 0.8, WALL_UP, 4.6) : SS.clamp(3.2 + p.vy * 0.15, 1.2, 3);
    if (bkey !== M.runKey) { M.runKey = bkey; M.runY = p.y; used.length = 0; }
    p.wallNx = nx; p.wallNz = nz; p.wallT = 0; p.airJumps = 0; wallCoy = 0;
    p.wallrun = nx * Math.cos(p.yaw) - nz * Math.sin(p.yaw) > 0 ? -1 : 1;
    openTech('kick', 0.4, 0, 0.25);
    A.play('wallrun'); SS.emit('wallrun', p.wallrun);
  }

  function endWall(coyote) {
    lock.nx = p.wallNx; lock.nz = p.wallNz; lock.plane = planeOf(p.wallNx, p.wallNz); lock.t = 0.6;
    M.dip = 0;
    p.wallrun = 0; p.wallT = 0; wallCoy = coyote ? COYOTE + 0.03 : 0;
    if (isOpen('kick') && coyote) p.tech = null;
    SS.emit('wallrun', 0);
  }

  function stepWall(h) {
    const nx = p.wallNx, nz = p.wallNz;
    p.wallT += h;
    const off = faceDist(nx, nz), gap = off - p.r;
    M.reach = Math.max(p.r + 0.45, Math.min(off + 0.2, p.r + CATCH + 0.2));
    const top = wallTop(nx, nz);
    p.grip = Math.max(0, p.grip - GR.run * h);          /* out of grip, the run ends as one that ran out of time does */
    if (p.grounded || p.wallT > 1.8 * assist() || p.grip <= 0 || top < p.y + 0.2 || (wm > 0.3 && sx * nx + sz * nz > 0.55) ||
        -Math.sin(p.yaw) * nx - Math.cos(p.yaw) * nz > 0.88 || Math.hypot(p.vx, p.vz) + M.dip < 4) { endWall(true); return; }
    const vn = p.vx * nx + p.vz * nz;
    p.vx -= vn * nx; p.vz -= vn * nz;
    let s = Math.hypot(p.vx, p.vz);
    if (M.dip > 0) { if (s > 0.5) { s += M.dip; setSpeed(s); } M.dip = 0; }
    const lim = Math.min(SPRINT + 2, M.cap);
    if (s < lim) setSpeed(s = Math.min(lim, s + 3.5 * h)); else if (s > TOP) setSpeed(s -= (s - TOP) * 0.6 * h);
    /* a small pull, so the wall holds (removed again by the collision); caught from further off, it draws you in, eased */
    const pull = gap > 0.08 ? Math.max(1.2, Math.min(8, gap * 14, 1.2 + p.wallT * 90)) : 1.2;
    /* the pull TURNS the run toward the wall (most of all when it draws you in from further off): it never adds to the speed */
    if (s > pull + 0.5) { const t = Math.sqrt(s * s - pull * pull); M.dip = s - t; setSpeed(t); }
    p.vx -= nx * pull; p.vz -= nz * pull;
    if (p.wallT < 0.1 && Math.abs(p.vy - M.wvy) > 0.3) p.vy += SS.clamp(M.wvy - p.vy, -70 * h, 70 * h);
    else p.vy = Math.max(-4, p.vy - (p.vy > 0 ? WALL_G_UP : WALL_G_DOWN / assist()) * h);
    /* never rise over the top of a low wall: slow into it */
    if (p.vy > 0) p.vy = Math.min(p.vy, Math.sqrt(2 * WALL_G_UP * Math.max(0, top - 0.35 - p.y)), headroom(AIR_TOP, WALL_G_UP));
  }

  function kick() {
    const nx = p.wallNx, nz = p.wallNz, perfect = p.wallrun !== 0 && p.wallT <= 0.25 * assist();
    const vn = p.vx * nx + p.vz * nz, t0 = Math.hypot(p.vx - vn * nx, p.vz - vn * nz), speed = t0 + (p.wallrun ? M.dip : 0);   /* still being drawn in: the run's own speed */
    const tk = t0 > 0.01 ? speed / t0 : 1, tx = (p.vx - vn * nx) * tk, tz = (p.vz - vn * nz) * tk;
    const lx = -Math.sin(p.yaw), lz = -Math.cos(p.yaw), lk = lx * nx + lz * nz > -0.2 ? 5 : 0;
    let dx = tx + nx * 11 + lx * lk, dz = tz + nz * 11 + lz * lk, l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const away = dx * nx + dz * nz;
    if (away < 0.53) { dx += nx * (0.53 - away); dz += nz * (0.53 - away); l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
    const out = Math.max(speed, Math.min(26, Math.max(speed, SPRINT) + (perfect ? 3.5 : 1.4)));
    p.vx = dx * out; p.vz = dz * out; p.vy = perfect ? 9.8 : 8.6;
    if (corridorSide(nx, nz)) M.alley = true;
    p.vy = M.alley ? alleyVy(p.vy) : airVy(p.vy);
    if (p.wallrun) endWall(false);
    wallCoy = 0; noSteer = 0.75; p.jumpBuf = 0; p.ownPress = 9; p.airJumps = 0; p.airT = 0.05; M.cd = 0.15; M.hvT = 0; M.chain = true; hopTo = 0;
    spend(GR.kick);
    if (isOpen('kick')) resolveTech(perfect ? 'perfect' : 'good');
    A.play('wallkick'); if (perfect) A.play('tech_ok');
    smoke(p.x - nx * 0.4, p.y + 0.3, p.z - nz * 0.4, 0.35, 0.4);
    SS.emit('walljump', perfect);
  }

  /* ---------- jumps, in priority order; a press stays buffered until one of them can use it ---------- */
  function jumpInput() {
    if (p.jumpBuf > 0) {
      if (isOpen('mantle')) { pressBoost(); return; }
      if (isOpen('bounce') && !p.grounded && !climbing(bnc.nx, bnc.nz)) { bounce(p.tech.t <= p.tech.sweet1); return; }
      if (p.wallrun && I.moveY > 0.5 && Math.sin(p.yaw) * p.wallNx + Math.cos(p.yaw) * p.wallNz > 0.5 && wallTop(p.wallNx, p.wallNz) - p.y <= REACH) {
        /* facing a wall whose top is in reach, forward and jump: climb it instead of kicking off */
        let dx = -p.wallNx + p.vx / (Math.hypot(p.vx, p.vz) || 1), dz = -p.wallNz + p.vz / (Math.hypot(p.vx, p.vz) || 1);
        const l = Math.hypot(dx, dz) || 1;
        if (tryLedge(dx / l, dz / l, 'wall')) { p.jumpBuf = 0; return; }
      }
      if (p.wallrun || wallCoy > 0) {
        if (p.grip >= GR.kick) { kick(); return; }
        /* no grip for a kick: the wall lets go, and the press is left for the double jump */
        slip(); if (p.wallrun) endWall(false); wallCoy = 0;
      }
    }
    if ((p.jumpBuf > 0 && p.coyote > 0) || (p.grounded && I.jumpHeld)) {
      let speed = Math.hypot(p.vx, p.vz);
      /* a jump PRESSED as the feet land (the buffer counts) is the hop: it keeps the speed and adds a little, up to HOP_MAX,
         and nothing with the sight up. A HELD jump re-jumps too but earns nothing. Either way the speed a chain of hops
         carries bleeds off in the air (below), never in a snap on landing */
      const hop = p.grounded && p.groundT < HOP_T, timed = hop && p.jumpBuf > 0;
      hopTo = hop ? (timed ? HOP_MAX : SPRINT) : 0;
      /* the touch of a hop still pushes off like a step: a chain of hops from a standstill gets to the speed of a run, never past it */
      if (hop && wm > 0.1 && !p.sliding) {
        const wish = (p.sprinting && !M.cut ? SPRINT : RUN) * wm * (V.zoom < 0.99 ? aimFactor() : 1), top = Math.max(speed, wish);
        accelerate(sx, sz, wish, 95, 0.05);
        speed = Math.hypot(p.vx, p.vz);
        if (speed > top) setSpeed(speed = top);          /* a sideways stick turns the hop, it does not add to it */
      }
      if (timed && wm > 0.1 && speed > RUN * 0.85) { if (speed < HOP_MAX && aim() <= 0.5) setSpeed(Math.min(HOP_MAX, speed + HOP_ADD)); p.hops++; } else p.hops = 0;
      p.vy = JUMP; p.grounded = false; p.coyote = 0; p.jumpBuf = 0; p.ownPress = 9; p.airT = 0;
      if (p.sliding) { p.sliding = false; p.slideCd = 0.3; SS.emit('slide', false); }
      A.play('jump'); SS.emit('jump', false);
      return;
    }
    if (p.jumpBuf > 0 && !p.grounded && p.airJumps < 1) {
      if (M.chain && noSteer > 0.45 && corridor()) return;               /* just kicked across an alley: the press is for the next wall */
      if (deckAhead()) { p.jumpBuf = 0; return; }                         /* a rhythm tap must not hop clean over the deck */
      if (p.vy < 0 && p.y - groundUnder(0.3) < -p.vy * LAND_BUF + 0.5 * GRAV * LAND_BUF * LAND_BUF) return;    /* about to land: keep the press for the ground */
      p.airJumps++; p.jumpBuf = 0; p.vy = Math.max(p.vy, M.alley ? alleyVy(JUMP2) : airVy(JUMP2));
      if (wm > 0.2) {
        const s = Math.hypot(p.vx, p.vz), out = Math.max(s, RUN * wm);
        let dx = (s > 0.1 ? p.vx / s : sx) * 0.35 + sx * 0.65, dz = (s > 0.1 ? p.vz / s : sz) * 0.35 + sz * 0.65;
        const l = Math.hypot(dx, dz);
        if (l > 0.2) { p.vx = dx / l * out; p.vz = dz / l * out; }
      }
      A.play('jump2');
      smoke(p.x, p.y + 0.1, p.z, 0.4, 0.5); smoke(p.x - p.vx * 0.03, p.y - 0.15, p.z - p.vz * 0.03, 0.3, 0.4);
      SS.emit('jump', true);
    }
  }

  function sludge() {
    const mul = G.D.dmg || 1;
    if (p.hp > 1) {                                  /* the drain stops at 1 by itself; it neither uses nor opens a burst window */
      p.safeT = 0; draining = true; PL.hurt(Math.min(8, (p.hp - 1) / mul)); draining = false;
      if (p.hp < 1 && p.alive) p.hp = 1;
    }
    const r = G.stage && G.stage.respawn;
    A.play('sludge'); SS.emit('sludge');
    if (r) PL.respawn(r.x, r.y, r.z, r.yaw); else PL.respawn(safe.x, safe.y, safe.z);
  }

  /* high up, the outer ring of cells is a wall that never ends: nobody stands on the border or leaves the yard */
  function keepInside() {
    const lim = W.HALF - W.CELL - p.r;
    if (p.x > lim) { p.x = lim; if (p.vx > 0) p.vx = 0; } else if (p.x < -lim) { p.x = -lim; if (p.vx < 0) p.vx = 0; }
    if (p.z > lim) { p.z = lim; if (p.vz > 0) p.vz = 0; } else if (p.z < -lim) { p.z = -lim; if (p.vz < 0) p.vz = 0; }
  }

  /* ---------- safety net: a body inside something, under the floor or outside the walls is set on the nearest free ground ---------- */
  let stuckT = 0, slideWasHeld = false;
  const playHalf = () => (W.layout === 'arena' ? 22 : W.HALF - W.CELL);
  function buried() {
    const lim = playHalf();
    return p.y < -0.05 || W.heightAt(p.x, p.z) > p.y + STEP + 0.1 || Math.abs(p.x) > lim || Math.abs(p.z) > lim;
  }
  /* the floor height at (x, z) when the whole body fits there, else -1 */
  function standAt(x, z) {
    const lim = playHalf() - p.r;
    if (Math.abs(x) > lim || Math.abs(z) > lim || hz(x, z)) return -1;
    const h = W.heightAt(x, z);
    if (h > 10) return -1;
    for (let i = 1; i < FEET.length; i++) if (W.heightAt(x + FEET[i][0] * p.r, z + FEET[i][1] * p.r) > h + STEP) return -1;
    return h;
  }
  function unstick() {
    let x = safe.x, y = safe.y, z = safe.z, found = false;
    const lim = playHalf() - p.r, cx = SS.clamp(p.x, -lim, lim), cz = SS.clamp(p.z, -lim, lim), level = Math.max(0, p.y) + STEP;
    /* first nothing higher than where we are (never a free ride onto a roof), then anything */
    for (let pass = 0; pass < 2 && !found; pass++) {
      for (let d = 0; d <= 12 && !found; d += 0.25) {
        for (let k = 0; k < 16 && !found; k++) {
          const ax = cx + Math.cos(k * Math.PI / 8) * d, az = cz + Math.sin(k * Math.PI / 8) * d, h = standAt(ax, az);
          if (h >= 0 && (pass || h <= level)) { x = ax; y = h; z = az; found = true; }
        }
      }
    }
    if (p.wallrun) endWall(false);
    if (p.sliding) { p.sliding = false; SS.emit('slide', false); }
    p.x = x; p.y = y; p.z = z; p.vx = p.vy = p.vz = 0; p.grounded = true; p.groundT = 1; p.airT = 0; p.airJumps = 0; p.mantling = 0; p.tech = null;
    clearMoves();
  }

  /* a heavy gun is slow to carry with the sight up */
  function aimFactor() {
    const ws = G.ws, w = ws && G.WEAPONS && G.WEAPONS[ws.index], v = w && aimMove[w.id];
    return v > 0 ? v : AIM_MAX;
  }

  /* one small slice of movement; the same slices at every frame rate give the same result */
  function move(h, grappleDt) {
    tickGrip(h);
    p.coyote = p.grounded ? COYOTE : Math.max(0, p.coyote - h);
    if (M.cd > 0) M.cd -= h;
    if (bnc.cd > 0) bnc.cd -= h;
    if (bnc.wait > 0) bnc.wait -= h;
    if (lock.t > 0) lock.t -= h;
    if (wallCoy > 0) wallCoy -= h;
    if (noSteer > 0) noSteer -= h;
    if (M.hvT > 0) M.hvT -= h;
    p.slideCd -= h;

    if (M.on) { bnc.wait = 0; stepMantle(h); if (grappleDt) SS.grapple.update(grappleDt); if (p.grappling && M.on) { M.on = false; p.mantling = 0; } return; }

    let speed = Math.hypot(p.vx, p.vz);
    jumpInput();
    if (M.on) { if (grappleDt) SS.grapple.update(grappleDt); return; }
    speed = Math.hypot(p.vx, p.vz);

    if (p.grounded && !p.grappling) {
      if (p.slideBuf > 0 && !p.sliding && p.slideCd <= 0 && speed > 5 && (wm > 0.1 || speed > 9)) {
        p.sliding = true; p.slideT = 1.1; p.slideBuf = 0;
        if (wm > 0.1) steerVel(sx, sz, 1, 1);
        if (speed < TOP) { speed = Math.min(TOP, Math.max(speed, SPRINT) + 4.5); setSpeed(speed); }
        A.play('slide'); SS.emit('slide', true);
        smoke(p.x, p.y + 0.1, p.z, 0.35, 0.4);
      }
      if (p.sliding) {
        p.slideT -= h;
        setSpeed(Math.max(0, speed - (speed > TOP ? 9 : 5) * h));
        if (wm > 0.1) steerVel(sx, sz, 1.3, h);
        if (p.slideT <= 0 || speed < 5) { p.sliding = false; p.slideCd = 0.45; SS.emit('slide', false); }
      } else {
        const slow = V.zoom < 0.99 ? aimFactor() : 1, wish = (p.sprinting ? SPRINT : RUN) * wm * slow;
        if (speed > Math.max(wish, SPRINT) + 0.3) {          /* speed from tech bleeds off over about a second */
          if (p.groundT > 0.1) setSpeed(speed - (3 + (speed - Math.max(wish, RUN)) * (wm > 0.1 ? 1.6 : 3)) * h);
          if (wm > 0.1) steerVel(sx, sz, 4, h);
        } else {
          /* a busy gun: the walk is the target, and the way down to it and back up is eased */
          let to = wish;
          if (M.cut) to = Math.max(RUN * wm * slow, speed - GUN_EASE * h);
          else if (M.easing) {
            if (speed < wish - 0.3) to = Math.min(wish, Math.max(speed + GUN_EASE * h, RUN * wm * slow));
            else M.easing = false;
          }
          if (p.groundT > 0.06 || speed < RUN) setSpeed(Math.max(0, speed - Math.max(speed, 2.6) * 7 * h));
          accelerate(sx, sz, to, 95, h);
        }
      }
      p.groundT += h;
      if (hopTo > 0 && p.groundT > HOP_T) hopTo = 0;       /* the feet stayed down: the chain of hops is over */
    }
    if (!p.grounded) {
      if (p.wallrun) stepWall(h);
      if (!p.wallrun) {
        /* out of the end of the alley the sideways kick is bled off toward the stick, so the exit goes where you look */
        if (M.alley && wm > 0.3 && Math.abs(I.moveX) < 0.3 && !p.grappling && !corridor()) steerVel(sx, sz, 7, h);
        if (!p.grappling && deckAhead()) { const v = Math.hypot(p.vx, p.vz); if (v > 16) setSpeed(v - (v - 16) * 7 * h); }
        if (hopTo > 0) {
          if (p.grappling) hopTo = 0;
          else {                                      /* a chain of hops spends its speed; with the sight up it is no way to travel */
            const to = aim() > 0.5 ? RUN * aimFactor() : hopTo, v = Math.hypot(p.vx, p.vz);
            if (v > to) setSpeed(Math.max(to, v - (HOP_BLEED + Math.max(0, v - 17.5) * 1.5) * h));
          }
        }
        const before = Math.hypot(p.vx, p.vz);
        /* just after a kick or bounce, a stick still held toward the wall must not brake you */
        if (noSteer <= 0 || p.vx * sx + p.vz * sz >= 0) accelerate(sx, sz, Math.min(AIR_CAP, RUN * wm), 90, h);
        const airRun = RUN * (V.zoom < 0.99 ? aimFactor() : 1);     /* with the sight up the air gives no more than the ground does */
        if (before < airRun) {                        /* plain air control, but only up to running speed */
          accelerate(sx, sz, airRun * wm, 24, h);
          if (Math.hypot(p.vx, p.vz) > airRun) setSpeed(airRun);
        }
        if (wm > 0.1 && Math.abs(I.moveX) < 0.3 && !p.grappling && noSteer <= 0) steerVel(sx, sz, 1.5, h);
        /* a window on the wall holds you there for a moment */
        p.vy -= GRAV * (isOpen('bounce') && p.vy <= HOLD_VY ? 0.25 : 1) * h; p.airT += h;
      } else p.airT += h;
      if (!p.grappling) { const s = Math.hypot(p.vx, p.vz); if (s > TOP) setSpeed(Math.min(MAXV, s - (s - TOP) * 0.6 * h)); }
    }

    /* the grapple may change the velocity here, after normal movement and before the move is applied */
    if (grappleDt) SS.grapple.update(grappleDt);
    if (p.grappling && p.wallrun) endWall(false);

    const pvx = p.vx, pvz = p.vz;
    p.x += p.vx * h; p.z += p.vz * h;
    const ix = p.x, iz = p.z;
    W.resolveCircle(p, p.r, p.y + (p.grounded ? STEP : 0.3));
    const cx = p.x - ix, cz = p.z - iz, cl = Math.hypot(cx, cz);
    let hitWall = false, nx = 0, nz = 0;
    if (cl > 1e-6) {                               /* ran into something: lose only the speed that points into it */
      nx = cx / cl; nz = cz / cl;
      const vn = p.vx * nx + p.vz * nz;
      if (vn < 0) { p.vx -= nx * vn; p.vz -= nz * vn; hitWall = true; }
      const was = Math.hypot(pvx, pvz);
      if (was > Math.hypot(p.vx, p.vz) + 2 && (M.hvT <= 0 || was > Math.hypot(M.hvx, M.hvz))) { M.hvx = pvx; M.hvz = pvz; M.hvT = 0.3; }
    }
    if (p.y > BORDER_Y) keepInside();
    if (p.grounded || p.grappling) { M.chain = false; M.alley = false; freshFaces(); }
    if (p.grounded || p.grappling) M.floorY = p.y;
    if (!p.wallrun) M.reach = p.r + 0.45;

    if (!p.grounded) p.y += p.vy * h;
    const g = groundUnder(p.grounded ? STEP : 0.3);
    if (p.grounded) {
      if (p.y - g > STEP) {                        /* ran off an edge */
        p.grounded = false; p.airT = 0; p.vy = 0;
        if (p.sliding) { p.sliding = false; SS.emit('slide', false); setSpeed(Math.min(MAXV, Math.hypot(p.vx, p.vz) + 2.5)); p.vy = 3; A.play('jump', 0.5); }
      } else if (g !== p.y) { sStep.x += p.y - g; p.y = g; }
    } else if (p.y <= g && p.vy <= 0) {
      const down = -p.vy;
      if (g - p.y > 0.02 && g - p.y > down * h + 0.01) sStep.x += p.y - g;
      if (M.alley && g >= 2) { p.jumpBuf = 0; if (Math.hypot(p.vx, p.vz) > 16) setSpeed(16); }
      p.y = g; p.vy = 0; p.grounded = true; p.groundT = 0; p.airJumps = 0; p.coyote = COYOTE; noSteer = 0;
      if (p.wallrun) endWall(false);
      wallCoy = 0;
      if (down > 3) {
        sDip.v = Math.max(sDip.v, Math.min(down, 8));
        A.play(down > 17 ? 'land_hard' : 'land', Math.min(1, down / 13));
        if (down > 9) { smoke(p.x + 0.3, p.y + 0.1, p.z, 0.35, 0.4); smoke(p.x - 0.3, p.y + 0.1, p.z, 0.35, 0.4); }
      }
      SS.emit('land', down);
    }

    const canClimb = climbOk();
    if (!canClimb) M.push = 0;
    if (canClimb && !p.grappling && !p.wallrun && M.cd <= 0 && findLedge()) return;
    if (canClimb && p.grounded && M.cd <= 0 && pushClimb(h)) return;

    /* a square hit on a tall wall is a contact to bounce from (openBounce); a glancing one just slides along */
    if (hitWall && bnc.cd <= 0 && !p.grappling && !p.wallrun && !isOpen('bounce')) {
      const s = Math.hypot(pvx, pvz), into = -(pvx * nx + pvz * nz);
      /* one bounce per face until the feet or a run on another face: a wall can never be laddered */
      if (s >= 10 && into > s * 0.71 && W.heightAt(p.x - nx * (p.r + 0.1), p.z - nz * (p.r + 0.1)) > p.y + REACH &&
          used.indexOf(faceOf(nx, nz)) < 0) {
        if (p.grip < Math.max(GR.bounce, GR.perfect)) slip(); else {
        bnc.key = faceOf(nx, nz); bnc.vx = pvx; bnc.vz = pvz; bnc.nx = nx; bnc.nz = nz; bnc.cd = 0.45; bnc.wait = BNC_T * assist();
        if (p.sliding) { p.sliding = false; SS.emit('slide', false); }
        }
      }
    }
    if (bnc.wait > 0) openBounce();

    /* a square hit is a bounce or a climb, never the start of a run along the wall */
    if (!p.grounded && !p.wallrun && !p.grappling && !isOpen('bounce') && bnc.wait <= 0) startWall();
  }

  PL.update = function (dt) {
    const sens = 0.0023 * SS.settings.sens * V.zoom;
    p.yaw -= I.lookX * sens;
    p.pitch = SS.clamp(p.pitch - I.lookY * sens * (SS.settings.invert ? -1 : 1), -1.4, 1.4);
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    wx = -sy * I.moveY + cy * I.moveX; wz = -cy * I.moveY - sy * I.moveX;
    const wl = Math.hypot(wx, wz);
    wm = Math.min(1, wl); sx = wl > 0.001 ? wx / wl : 0; sz = wl > 0.001 ? wz / wl : 0;
    /* always-sprint steps aside for the gun, as the automatic sprint in input.js does */
    const ws = G.ws, auto = SS.settings.autoSprint === true && !I.ads && !I.fire && !(ws && (ws.reload || ws.sinceShot < 0.35));
    p.sprinting = (I.sprint || auto) && !I.ads && I.moveY > 0.1 && wm > 0.3 && !p.sliding;      /* aim takes priority over sprint (input.js says so too) */
    /* a held sprint steps aside for the trigger too (weapons.js sets noSprint, one tick behind). p.sprinting stays what the
       player asks for: weapons.js clears it after this, and a reload must not see a "new" sprint when the gun goes quiet.
       Only the ground speed reads the cut; slides, hops, the air, walls and the rope are untouched.
       The raw trigger counts too: "press to sprint" drops its switch on the same tick the trigger goes down */
    const busy = !!ws && (I.fire || ws.noSprint === true || (SS.settings.autoSprint === true && (!!ws.reload || ws.sinceShot < 0.35)));
    M.cut = busy && !I.ads && I.moveY > 0.1 && wm > 0.3;
    if (M.cut) M.easing = true; else if (!p.sprinting || I.ads) M.easing = false;
    /* slide set to "press to start and stop": letting the switch go (the second press) stands you up */
    if (SS.settings.slideMode === 'toggle' && slideWasHeld && !I.slideHeld && !I.jump) {
      p.slideBuf = 0;
      if (p.sliding) { p.sliding = false; p.slideCd = 0.2; SS.emit('slide', false); }
    }
    slideWasHeld = !!I.slideHeld;
    if (I.jump) { p.jumpBuf = BUF * assist(); p.sincePress = p.ownPress = 0; }
    if (I.slide) p.slideBuf = 0.25;

    const n = Math.max(1, Math.ceil(dt * HZ - 1e-6)), h = dt / n, fromX = p.x, fromZ = p.z;
    let climbed = M.on;
    for (let i = 0; i < n; i++) {
      const wasSafe = p.safeT;
      move(h, i === 0 ? dt : 0);
      if (p.safeT > wasSafe) break;                /* respawned */
      p.jumpBuf = Math.max(0, p.jumpBuf - h); p.slideBuf = Math.max(0, p.slideBuf - h); p.sincePress += h; p.ownPress += h;
      p.safeT = Math.max(0, p.safeT - h);
      tickTech(h);
      /* camera springs */
      spring(sEye, p.sliding ? SLIDE_EYE : EYE, 17, h);
      spring(sDip, 0, 19, h);
      spring(sStep, 0, 15, h);
      const side = p.vx * Math.cos(p.yaw) - p.vz * Math.sin(p.yaw);
      const lvl = aim();                              /* the sight picture stays level: no strafe roll in aim, and what there was goes quickly */
      spring(sRoll, p.wallrun ? p.wallrun * 0.19 : (p.sliding ? 0.05 : 0) - SS.clamp(side * 0.0032, -0.045, 0.045) * (1 - lvl), p.wallrun ? 11 : 11 + 14 * lvl, h);
      const wide = 74 + num('fovKick', 1) * ((p.sprinting && !M.cut ? 7 * SS.clamp((p.speed - 5) / (SPRINT - 5), 0, 1) : 0) + (p.sliding ? 10 : 0) + SS.clamp((p.speed - 10) / 14, 0, 1) * 16);
      spring(sFov, Math.min(100, wide), 8, h);
      spring(sBob, p.grounded && !p.sliding && !M.on ? Math.min(1, p.speed / RUN) : 0, 14, h);
      /* the head dips toward the ledge and comes back (view only: aim is untouched, and it gives way to aiming and firing) */
      spring(sNod, M.on && !M.vault && !I.ads && !I.fire ? M.nod * Math.sin(Math.PI * Math.min(1, M.t / M.dur / 0.85)) : 0, 24, h);
      if (M.on) climbed = true;
    }

    if (Math.abs(p.grip - gripSent) >= 0.02 || (p.grip !== gripSent && (p.grip <= 0 || p.grip >= 1))) { gripSent = p.grip; SS.emit('grip', p.grip); }

    p.speed = climbed && p.safeT < 1.4 ? Math.hypot(p.x - fromX, p.z - fromZ) / dt : Math.hypot(p.vx, p.vz);
    p.eyeH = sEye.x; p.landDip = sDip.x; p.tilt = sRoll.x;
    if (p.grounded && !p.sliding && !M.on) {
      p.bob += p.speed * dt * 1.1;
      const k = Math.floor(p.bob / Math.PI);
      if (k !== stepPhase) { stepPhase = k; if (p.speed > 3) A.play('step', Math.min(1, p.speed / SPRINT)); }
    }
    if (A.loop) {
      A.loop('wind', SS.clamp((p.speed - 10) / 16, 0, 1));
      A.loop('slide', p.sliding ? SS.clamp(p.speed / TOP, 0.3, 1) : 0);
      A.loop('wallrun', p.wallrun ? 0.8 : 0);
    }

    if (!Number.isFinite(p.x + p.y + p.z + p.vx + p.vy + p.vz)) { p.x = p.y = p.z = 0; unstick(); }
    stuckT = !M.on && buried() ? stuckT + dt : 0;
    if (stuckT >= 0.2) { unstick(); stuckT = 0; }

    /* sludge, and the last safe standing spot */
    if (p.grounded && !M.on && !stuckT) {
      if (hz(p.x, p.z)) sludge();
      else if ((safe.t -= dt) <= 0 && !hz(p.x + 0.9, p.z) && !hz(p.x - 0.9, p.z) && !hz(p.x, p.z + 0.9) && !hz(p.x, p.z - 0.9)) {
        safe.x = p.x; safe.y = p.y; safe.z = p.z; safe.t = 0.2; safe.has = true;
      }
    }

    p.shake = Math.max(0, p.shake - dt * 1.6);
    p.hurtT = Math.max(0, p.hurtT - dt * 1.8);
    p.sinceHurt += dt;
    if (burstT > 0) burstT -= dt;                 /* game time, so a pause or a hand-stepped test counts it the same */
    if (p.od > 0) p.od -= dt;
    const row = SS.balance && SS.balance.diffs && SS.balance.diffs[G.diff];
    const floor = G.D.regenFloor !== undefined ? G.D.regenFloor : row ? row.regenFloor : bal('regenFloor', 35);
    if (p.alive && p.sinceHurt > bal('regenDelay', 6) && p.hp < floor) p.hp = Math.min(floor, p.hp + bal('regenRate', 5) * dt);
  };

  PL.placeCamera = function (dt) {
    const cam = W.camera, sh = p.shake * p.shake * num('shake', 1);
    const bob = Math.abs(Math.sin(p.bob)) * 0.05 * sBob.x * num('bob', 1);
    cam.position.set(p.x + (Math.random() - 0.5) * sh * 0.9, p.y + p.eyeH - p.landDip + sStep.x + bob + (Math.random() - 0.5) * sh * 0.9, p.z + (Math.random() - 0.5) * sh * 0.9);
    cam.rotation.set(p.pitch + V.kick - sNod.x, p.yaw, p.tilt + (Math.random() - 0.5) * sh * 0.25);
    /* the view widens with speed (eased above); aiming down sights narrows it (V.zoom) */
    const fov = sFov.x * V.zoom;
    p.fov = fov;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    SS.vm.update(dt);
  };
})();
