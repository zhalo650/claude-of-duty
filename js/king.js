/* The Junk King's brain (contract sections 17.5, 19, 19.2): a stalker. bots.js owns his body and health and calls
   SS.king.update(bot, dt, ctx) each tick and SS.king.onDamage(bot, dmg, crit) on a hit. Two modes:
     hunt     he cannot be killed: damage fills bot.stagger, a full meter drops him to a knee, after enough of those he leaves
     showdown he can die; armour phases add attacks
   He stalks at a walk that does not stop, his head on you the whole way. Then his heartbeat goes quiet, he drops into a
   crouch (the clear warning: a lane on the floor, a rev) and comes in a sprinting PLOW through crates and barrels that
   throws whoever it hits. Step aside and he skids past, dazed and open, then he is after you again.
   Showdowns: each adds one thing to those before it (feats()). 1st (wave 5): henchmen, called with a roar. 2nd (10): his
   shoulder plate breaks off at the first phase and he is faster. 3rd (15): lights out between the phases, only his furnace
   glows. 4th (20): a rage run, up to three plows in a row. His plate thins with every phase (b.armor), no blow skips a
   phase, and after boss.showdown.wearAt seconds he comes apart faster, so a fight ends.
   Lights, broken plate and rage are worked out from his health and the wave on every machine (mood()), so a co-op guest
   sees them without a message. For the model: bot.s.broken 0..1 (the shoulder plate is gone), bot.s.look also while he
   stalks (where his target is, seen from his chest), bot.s.dark 0..1.
   He comes over the yard's wall where the player can see it: about 2 s of hauling himself up behind it (crown, eyes,
   furnace, claws on the edge), a 0.9 s vault, a landing, a roar. Then he lets you be afraid: boss.grace.enter seconds
   before the first charge, slam or shell, and boss.grace.hit seconds after every hit he lands.
   He hunts by sight and sound: a FIX on his target is kept by line of sight, by a shot within 40 m, a sprint or a landing
   within 14 m, a grapple within 25 m. Without one he walks to the last known spot, shells THAT, sweeps body and head
   (bot.s.search 0..1, bot.s.look radians, for the model), looks behind the nearest cover, and after boss.grace.refix
   seconds finds you again with a bark. No hit of his is ever above boss.cap.<difficulty> once every multiplier is in;
   and a perch is no shelter (lobbed shells, then a stomp that shakes you off).
   Cost (19.1): the numbers read every tick are looked up once when he arrives (tune()), line-of-sight casts are
   skipped when they cannot change the answer, and the heartbeat loop is fed 12 times a second, not every tick.
   His body is solid to the eye: after every tick (solo, host and a guest's mirror) a player inside his footprint is moved out
   the shortest open way (keepOut); a charge that lands throws you clear in front of him, and the death view backs away from him.
   Test hooks: bot.brain is his state (act, at, hits, wp, fix, fx, fz, lost), SS.king.leave(bot). */
(function () {
  'use strict';
  const SS = window.SS, W = SS.world, B = SS.bots;
  const K = SS.king = {};
  const bal = (path, d) => SS.bal('boss.' + path, d);
  const clamp = SS.clamp, angDiff = SS.angDiff, hypot = Math.hypot;
  const snd = (n, v) => { if (SS.audio && SS.audio.play) SS.audio.play(n, v); };
  const say = (what, b) => SS.emit('boss', what, b);

  /* a boss that arrives in play gets an entrance: init() picks the spot and warns first (scripts that pass
     { instant: true } keep the place they asked for) */
  if (B && B.spawn) {
    const spawn = B.spawn;
    B.spawn = function (type, x, z, o) {
      const arrive = type === 'boss' && SS.game.mode === 'play' && !(o && o.instant);
      const b = spawn.call(this, type, x, z, arrive ? Object.assign({}, o, { instant: true }) : o);
      if (b && arrive) {                 /* not a frame of him at the caller's spot before the warning */
        b.wantEntry = true;
        if (b.group) b.group.visible = false;
        if (b.shadow) b.shadow.visible = false;
      }
      return b;
    };
  }

  /* The numbers used on every tick. SS.bal builds and splits a string on each call, so they are read when he arrives
     (and again at every new run), never inside the tick. */
  const N_ = {};
  function tune() {
    N_.climb = bal('climb', 2.7); N_.turn = bal('turn', 1.35); N_.farDist = bal('farDist', 14); N_.farStride = bal('farStride', 1.35);
    N_.speed = SS.bal('bots.boss.speed', 4.6); N_.stride = bal('stride', 2.8); N_.reach = bal('clawReach', 3.4);
    N_.flush = bal('flush.height', 3.5); N_.alone = bal('hunt.aloneLeave', 10); N_.maxTime = bal('hunt.maxTime', 80);
    N_.ringSpeed = bal('ringSpeed', 13); N_.charge = bal('chargeSpeed', 19);
    /* boss.grace: { enter, hit, refix }, each { chill, normal, hard } in seconds */
    const g = bal('grace', null) || {}, df = SS.game.diff || 'normal';
    const pick = (o, d) => (o && typeof o[df] === 'number' ? o[df] : d[df] !== undefined ? d[df] : d.normal);
    N_.gEnter = pick(g.enter, { chill: 6, normal: 4, hard: 2.5 });
    N_.gHit = pick(g.hit, { chill: 2.5, normal: 1.5, hard: 0.8 });
    N_.refix = pick(g.refix, { chill: 6, normal: 4, hard: 2.5 });
    N_.hush = bal('hush', 1.1); N_.far2 = bal('farRun', 24); N_.stride2 = bal('farRunStride', 1.7);
    N_.crouch = pick(bal('plow.crouch', null), { chill: 1.35, normal: 1.1, hard: 0.95 });       /* seconds of warning */
    N_.steer = pick(bal('plow.steer', null), { chill: 0.15, normal: 0.32, hard: 0.5 });          /* radians a second he can bend a run */
    N_.again = pick(bal('plow.again', null), { chill: 3.4, normal: 2.2, hard: 1.4 });            /* after a miss: seconds to the next one */
    N_.chain = pick(bal('plow.rage', null), { chill: 1, normal: 2, hard: 2 });                   /* rage run: how many follow the first */
    N_.gang = pick(bal('henchmen.max', null), { chill: 2, normal: 3, hard: 3 });                 /* alive at once */
    N_.gangCd = bal('henchmen.again', 24); N_.broken = bal('showdown.brokenSpeed', 1.25);
    N_.wearAt = bal('showdown.wearAt', 75); N_.wearBy = bal('showdown.wearBy', 40);
    N_.phases = bal('showdown.phases', [0.66, 0.33]);
    N_.gLow = typeof g.low === 'number' ? g.low : 2;         /* the breath after a hit is this much longer on somebody nearly down */
  }

  /* things said once a run, and only to somebody who wants tips */
  const said = {};
  function tip(key, text) {
    if (said[key] || !SS.settings || !SS.settings.hints || !SS.hud || !SS.hud.toast) return;
    said[key] = true;
    SS.hud.toast(text, 3.2);
  }

  /* The heartbeat. audio.js fades a loop that has not been asked for in 0.3 s, so 12 calls a second keep it going. */
  let dreadAt = 0;
  function dread(v) {
    if (clock < dreadAt || !SS.audio || !SS.audio.loop) return;
    dreadAt = clock + 0.08;
    SS.audio.loop('dread', v);
  }

  /* ---------- drawn warnings: a shock wall, a ground ring and a lane, built when a run starts ---------- */
  let wall = null, ring = null, lane = null, veil = null;
  const lobs = [];
  for (let i = 0; i < 6; i++) lobs.push({ on: false, t: 0, T: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, dmg: 0, m: null, r: null });
  const LOB_G = 18;
  function build() {
    if (wall || !W.scene || !window.THREE) return;
    const T = window.THREE;
    const mat = (c, o) => new T.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, fog: false });
    wall = new T.Mesh(new T.CylinderGeometry(1, 1, 1, 48, 1, true), mat(0xff7a2a, 0.75));
    const rg = new T.RingGeometry(0.88, 1, 48); rg.rotateX(-Math.PI / 2);
    ring = new T.Mesh(rg, mat(0xff4a2a, 0.8));
    const lg = new T.PlaneGeometry(1, 1); lg.rotateX(-Math.PI / 2); lg.translate(0, 0, 0.5);
    lane = new T.Mesh(lg, mat(0xff3a20, 0.3));
    const ball = new T.SphereGeometry(0.17, 10, 8), ballMat = new T.MeshBasicMaterial({ color: 0xffe0a0, fog: false }), haloMat = mat(0xff7a20, 0.3), ringMat = mat(0xff4a2a, 0.7);
    const extra = [wall, ring, lane];
    for (const q of lobs) { q.m = new T.Mesh(ball, ballMat); const halo = new T.Mesh(ball, haloMat); halo.scale.setScalar(2.1); halo.frustumCulled = false; q.m.add(halo); q.r = new T.Mesh(rg, ringMat); extra.push(q.m, q.r); }
    veil = new T.Mesh(new T.SphereGeometry(150, 16, 10), new T.MeshBasicMaterial({ color: 0x030408, transparent: true, opacity: 0, depthWrite: false, side: T.BackSide, fog: false }));
    veil.renderOrder = -7; extra.push(veil);            /* over the sky and the far skyline, behind everything in the yard */
    for (const m of extra) { m.visible = false; m.frustumCulled = false; W.scene.add(m); }
    /* their shaders are made now, not on the first slam */
    try { if (W.renderer && W.camera) W.renderer.compile(W.scene, W.camera); } catch (e) { /* made on first use instead */ }
  }
  function hideMarks() { if (wall) wall.visible = ring.visible = lane.visible = false; }
  function clearLobs() { for (const q of lobs) { q.on = false; if (q.m) q.m.visible = q.r.visible = false; } }
  function mark(x, y, z, r) { if (ring) { ring.visible = true; ring.position.set(x, y + 0.08, z); ring.scale.set(r, 1, r); } }

  /* ---------- the yard grid ---------- */
  let dist = null, queue = null, flowKey = -1, flowClimb = 0, flowAge = 0;
  const cellX = (c) => c * W.CELL - W.HALF + W.CELL / 2;
  const passable = (c, r, climb) => W.cellH(c, r) <= climb;
  function flow(tx, tz, climb) {
    const N = W.N;
    if (!dist || dist.length !== N * N) { dist = new Int16Array(N * N); queue = new Int16Array(N * N); flowKey = -1; }
    let tc = clamp(W.toCell(tx), 0, N - 1), tr = clamp(W.toCell(tz), 0, N - 1);
    if (!passable(tc, tr, climb)) {               /* target on something tall: walk to the foot of it */
      let best = 1e9, bc = tc, br = tr;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
        const c = tc + dc, r = tr + dr, d = dc * dc + dr * dr;
        if (d < best && passable(c, r, climb)) { best = d; bc = c; br = r; }
      }
      tc = bc; tr = br;
    }
    const key = tr * N + tc;
    /* the yard does not move: the field stands until the goal changes cell (or he decides to break through) */
    if (key === flowKey && climb === flowClimb && flowAge < 5) return;
    flowKey = key; flowClimb = climb; flowAge = 0;
    dist.fill(-1); dist[key] = 0; queue[0] = key;
    let head = 0, tail = 1;
    while (head < tail) {
      const i = queue[head++], c = i % N, r = (i / N) | 0;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const c2 = c + dc, r2 = r + dr, j = r2 * N + c2;
        if ((!dc && !dr) || c2 < 0 || r2 < 0 || c2 >= N || r2 >= N || dist[j] >= 0 || !passable(c2, r2, climb)) continue;
        if (dc && dr && (!passable(c2, r, climb) || !passable(c, r2, climb))) continue;
        dist[j] = dist[i] + 1; queue[tail++] = j;
      }
    }
  }
  /* can a body this wide walk straight from a to b? */
  function clearWalk(ax, az, bx, bz, climb, half) {
    const dx = bx - ax, dz = bz - az, d = hypot(dx, dz);
    if (d < 0.5) return true;
    const px = -dz / d * half, pz = dx / d * half;
    for (let s = 1; s <= d; s += 1.2) {
      const x = ax + dx * s / d, z = az + dz * s / d;
      if (W.heightAt(x, z) > climb || W.heightAt(x + px, z + pz) > climb || W.heightAt(x - px, z - pz) > climb) return false;
    }
    return true;
  }
  /* where to walk now: straight at the goal when the way is clear, else the furthest visible step of the route */
  function waypoint(b, gx, gz, climb, out) {
    out.x = gx; out.z = gz;
    if (clearWalk(b.x, b.z, gx, gz, climb, 1.5)) return true;
    flow(gx, gz, climb);
    const N = W.N;
    let c = clamp(W.toCell(b.x), 0, N - 1), r = clamp(W.toCell(b.z), 0, N - 1), here = dist[r * N + c];
    if (here < 0) here = 32000;
    for (let step = 0; step < 6; step++) {
      let bc = -1, br = -1;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const c2 = c + dc, r2 = r + dr;
        if (c2 < 0 || r2 < 0 || c2 >= N || r2 >= N) continue;
        const v = dist[r2 * N + c2];
        if (v < 0 || v >= here || (dc && dr && (!passable(c2, r, climb) || !passable(c, r2, climb)))) continue;
        here = v; bc = c2; br = r2;
      }
      if (bc < 0) return step > 0;
      c = bc; r = br;
      const x = cellX(c), z = cellX(r);
      if (step && !clearWalk(b.x, b.z, x, z, climb, 1.5)) break;
      out.x = x; out.z = z;
    }
    return true;
  }

  /* ---------- who he is after ---------- */
  const solo = { id: 0, x: 0, y: 0, z: 0, vx: 0, vz: 0, alive: true };
  let soloList = [solo], clock = 0;
  const mercy = {};                       /* target id -> time before which he cannot hurt them again */
  function targets(ctx) {
    if (ctx.targets && ctx.targets.length) return ctx.targets;
    solo.x = ctx.tx; solo.y = ctx.ty; solo.z = ctx.tz; solo.vx = ctx.tvx || 0; solo.vz = ctx.tvz || 0; solo.alive = ctx.attack !== false;
    return soloList;
  }
  function pickTarget(b, k, ctx, dt) {
    const list = targets(ctx);
    let cur = null, near = null, nd = 1e9;
    for (const t of list) {
      if (t.alive === false) continue;
      const d = hypot(t.x - b.x, t.z - b.z);
      if (d < nd) { nd = d; near = t; }
      if (t.id === k.tid) cur = t;
    }
    k.stick -= dt;
    if (!cur || (k.stick <= 0 && near && near !== cur && nd < hypot(cur.x - b.x, cur.z - b.z) * 0.7)) { cur = near; k.stick = 5; if (cur) k.tid = cur.id; }
    return cur || list[0];
  }
  /* THE CAP (19.2): player.js (and a guest's) multiplies by the difficulty row, the last multiplier there is, so the
     raw number handed over is held to cap / that row */
  const CAPS = { chill: 40, normal: 60, hard: 85 };
  const rawCap = () => (bal('cap.' + SS.game.diff, CAPS[SS.game.diff] || 60) / ((SS.game.D && SS.game.D.dmg) || 1)) * 0.9999;
  function hurt(b, ctx, t, name, dmg, knock, fx, fz) {
    if (ctx.attack === false || t.alive === false || mercy[t.id] > clock) return false;
    mercy[t.id] = clock + bal('mercy', 1.1);
    dmg = Math.min(dmg, rawCap());
    if (fx === undefined) { fx = b.x; fz = b.z; }
    if (ctx.targets && ctx.targets.length && ctx.hurtTarget) ctx.hurtTarget(t.id, dmg, fx, fz, knock);
    else if (ctx.hurt) ctx.hurt(dmg, fx, fz, knock);
    b.brain.hits[name] = (b.brain.hits[name] || 0) + 1;
    /* he has drawn blood: a breath before the next attack can start, a longer one over prey that is nearly down */
    const p = SS.game.p, low = p && !(ctx.targets && ctx.targets.length > 1) && p.hp > 0 && p.hp < 35;
    b.brain.hold = clock + N_.gHit * (low ? N_.gLow : 1);
    return true;
  }
  const hit = (b, name) => Math.min(rawCap(), SS.bal('bots.boss.' + name, 40) * Math.max(b.dmgMul || 1, 1 + 0.08 * b.brain.level));

  /* the body is whatever the model says it is: nothing below knows how many legs he has or how tall he stands */
  const spec = (b) => (b.model && b.model.spec) || null;
  const height = (b) => { const q = spec(b); return q && q.height ? q.height : 6.4; };
  const eyeY = (b) => { const q = spec(b), a = q && q.anchors && q.anchors.eye; return b.y + (a ? Math.max(2, a[1]) : 4.5); };

  /* ---------- state ---------- */
  /* what this showdown has, by its number (0 = wave 5): each one adds a thing to those before it */
  const feats = (b, level) => (b.mode === 'showdown' ? level : -1);
  const GANG = 0, PLATE = 1, DARK = 2, RAGE = 3;
  const worn = (b) => { const f = b.hp / b.maxHp, ph = N_.phases; return f <= ph[0] ? (f <= ph[1] ? 2 : 1) : 0; };
  /* his health in a showdown: by its number, not by a formula, so that it can be set against the guns of that wave */
  const HP_BY = [5400, 9600, 14000, 18500];
  function health(b, level, hard) {
    const l = bal('showdown.hpBy', HP_BY), n = l.length - 1, pals = SS.net && SS.net.active && SS.net.mates ? SS.net.mates.length : 0;
    return l[Math.min(level, n)] * (1 + 0.25 * Math.max(0, level - n)) * hard * (1 + bal('showdown.coop', 0.6) * pals);
  }
  const diffRow = () => (SS.balance.diffs[SS.game.diff] || SS.balance.diffs.normal);
  function init(b) {
    tune();
    const d = diffRow(), level = b.level !== undefined ? b.level : Math.max(0, Math.floor(((SS.game.wave || 1) - 1) / 5));
    b.mode = b.mode === 'hunt' ? 'hunt' : 'showdown';
    const k = b.brain = {
      level, hard: d.boss || 1, speed: d.speed || 1, act: '', at: 0, dur: 0, struck: false,
      cd: { sweep: 0.5, slam: 3, charge: 4, cannon: 2.5, stomp: 2, quake: 0 }, gcd: 0.5, anger: 1, phase: 0, tid: 0, stick: 0,
      high: 0, blind: 0, flashAt: -9, ex0: 0, ez0: 0, beat: 0, stride: 0, steps: 0, hug: 0, air: 0, age: 0, alone: 0, stuckT: 0, stuckN: 0, sx: b.x, sz: b.z, detour: 0, breakT: 0, smashT: 0,
      wp: { x: b.x, z: b.z }, wpT: 0, dirX: 0, dirZ: 1, shots: 0, shotT: 0, ringT: -1, ringN: 0, ringDone: {}, losT: 0, los: true, hits: {},
      show: feats(b, level), chain: 0, skV: 0, skX: 0, skZ: 0, missT: 0, near: false, quiet: 0, call: 0, called: 0, gangT: 0, fightT: 0, armor: b.armor, body: height(b) + 0.5,
      hold: 0, graceT: 0, landed: false, en: null, vy0: 0, burst: false, vaulted: false,
      /* the hunt: fix = he knows where his target is; (fx, fy, fz) the last known spot; lost = seconds without a fix */
      fix: true, guess: false, fid: -1, fx: b.x, fy: 0, fz: b.z, fixT: 0, lost: 0, foundT: 0, sPhase: 0, sT: 0, yaw0: 0, cx: 0, cz: 0, shelled: false, idle: 0
    };
    b.kingClimb = N_.climb;
    if (k.show >= 0) b.hp = b.maxHp = health(b, level, k.hard);
    b.stagger = 0; b.staggered = 0; b.staggers = 0; b.rage = false;
    const s = b.s || (b.s = {});
    for (const n of ['t', 'move', 'turn', 'attack', 'charge', 'hit', 'dying', 'aim']) if (s[n] === undefined) s[n] = 0;
    if (s.spawn === undefined) s.spawn = 1;
    if (s.seed === undefined) s.seed = 0.37;
    s.open = 0; s.openBy = 'brain'; s.search = 0; s.look = 0; if (s.climb !== undefined) delete s.climb;
    try { B.boss = b; } catch (e) { /* bots.js keeps it itself */ }
    build(); hideMarks();
    if (b.wantEntry) { b.wantEntry = false; warn(b); } else arrive(b);
    return k;
  }

  /* ---------- the entrance: over the yard's wall ---------- */
  /* The border is a wall of containers 7.2 m high with a chain-link fence standing on its inner edge. He hauls himself
     up behind it in four heaves (each a thud: more of him over the top, a claw on the edge, sparks and scrap falling
     down the face), goes over in a 0.9 s vault through the fence, lands and roars. bot.s.mode is 'enter' all the way;
     bot.s.climb (0..1, present only until he lands) is for the model: 0 hanging under the edge, 0.7 chest on the wall
     with both claws on the edge, 1 landed; bot.s.edgeY / bot.s.edgeZ are where that edge is, in metres above his feet
     and in front of him. Today's model has no climb pose: bot.s.spawn holds its 'enter' pose in the low,
     shoulder-first half until he is down. */
  const WALL_TOP = 7.2, BEHIND = 4.7, LAND = 3.4, VAULT = 0.9;      /* BEHIND: far enough back that the leaning pose stays inside the wall */
  const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];              /* the way into the yard from each wall */
  const RISE = [2.9, 4.1, 5.3, 6.3];                             /* his crown over the wall top after each heave, for a body of 6.9 (the low pose eats 1.5 of it) */
  const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  /* Where to come over: a stretch of wall 18 to 45 m from the player whose top they can see, in front of them for
     choice (the warning names the side when it is not), with open ground under it. About 27 m reads best; past 30 m he
     is a small shape against the sky, so distance out there costs far more than distance close in (the upper limit
     stays 45: cutting it puts him behind the player much more often). False when this place has no such wall. */
  function entrySpot(b, k) {
    const p = SS.game.p, N = W.N, face = W.HALF - W.CELL, climb = N_.climb;
    if (!p || W.cellH(0, 0) < WALL_TOP || W.cellH(N - 1, N - 1) < WALL_TOP) return false;
    const ex = p.x, ey = p.y + 1.62, ez = p.z, fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const e = k.en || (k.en = { x0: 0, z0: 0, wx: 0, wz: 0, lx: 0, lz: 0, nx: 0, nz: 1 });
    let best = 1e18, found = false;
    for (let pass = 0; pass < 2 && !found; pass++) {
      const lo = pass ? 9 : 18, hi = pass ? 80 : 45;
      for (let s = 0; s < 4; s++) {
        const nx = SIDES[s][0], nz = SIDES[s][1];
        for (let i = 1; i < N - 1; i++) {
          const a = cellX(i), wx = nx ? -nx * face : a, wz = nz ? -nz * face : a;        /* on the wall's inner face */
          if (W.cellH(W.toCell(wx - nx * 2), W.toCell(wz - nz * 2)) < WALL_TOP) continue;
          const lx = wx + nx * LAND, lz = wz + nz * LAND;                                 /* where he comes down */
          if (W.heightAt(lx, lz) > 0.3 || W.heightAt(lx - nz * 1.7, lz + nx * 1.7) > climb || W.heightAt(lx + nz * 1.7, lz - nx * 1.7) > climb ||
            W.heightAt(lx + nx * 3.5, lz + nz * 3.5) > climb) continue;
          const dx = wx - ex, dz = wz - ez, d = hypot(dx, dz);
          if (d < lo || d > hi) continue;
          const ang = Math.acos(clamp((dx * fx + dz * fz) / d, -1, 1)) * 180 / Math.PI;
          const rest = (ang > 70 ? 500 + ang : ang > 50 ? 250 + ang : ang * 0.6) + Math.abs(d - 27) * 2 + Math.max(0, d - 30) * 20;
          if (rest >= best) continue;                          /* cannot win even if fully seen: no casts */
          const qx = wx + nx * 0.4, qz = wz + nz * 0.4;
          let seen = 0;                                        /* the wall top where his head comes up, both shoulders, where he lands */
          if (W.los(ex, ey, ez, qx, WALL_TOP + 0.6, qz)) seen += 3;
          if (W.los(ex, ey, ez, qx - nz * 1.8, WALL_TOP + 0.3, qz + nx * 1.8)) seen++;
          if (W.los(ex, ey, ez, qx + nz * 1.8, WALL_TOP + 0.3, qz - nx * 1.8)) seen++;
          const chest = W.los(ex, ey, ez, lx, k.body * 0.5, lz);
          if (chest) seen++;
          /* and better not a spot where he is gone again the moment he lands (neither chest nor head in sight) */
          const score = (seen >= 3 ? (6 - seen) * 30 : seen ? 600 : 5000) + rest + (chest || W.los(ex, ey, ez, lx, k.body * 0.87, lz) ? 0 : 60);
          if (score < best) {
            best = score; found = true;
            e.wx = wx; e.wz = wz; e.lx = lx; e.lz = lz; e.nx = nx; e.nz = nz; e.x0 = wx - nx * BEHIND; e.z0 = wz - nz * BEHIND;
          }
        }
      }
    }
    return found;
  }
  /* the wall is not always in front of you: the warning says which way to turn */
  function whereIs(p, dx, dz) {
    const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw), right = dx * cos - dz * sin;
    const a = Math.abs(Math.atan2(right, -dx * sin - dz * cos));
    return a < 0.87 ? 'ahead' : a > 2.36 ? 'behind you' : right > 0 ? 'on your right' : 'on your left';
  }
  function show(b, body, shadow) { if (b.group) b.group.visible = body; if (b.shadow) b.shadow.visible = shadow; }
  function warn(b) {
    const k = b.brain, p = SS.game.p;
    if (!entrySpot(b, k)) { show(b, true, true); arrive(b); return; }       /* no wall here: he is simply there, roaring */
    const e = k.en;
    b.x = e.x0; b.z = e.z0; b.y = WALL_TOP - k.body - 0.4; b.yaw = Math.atan2(e.nx, e.nz);
    k.sx = b.x; k.sz = b.z; k.wp.x = e.lx; k.wp.z = e.lz;
    show(b, true, false);
    enter(b, 'warn', bal('warn', 2.1)); k.at = -N_.hush;             /* first nothing at all: no heartbeat, no step */
    b.s.mode = 'enter'; b.s.climb = 0; b.s.spawn = 0.3; b.s.edgeY = WALL_TOP - b.y; b.s.edgeZ = BEHIND; k.beat = 0; k.burst = false;
    show(b, false, false);
    say('warn', b);
  }
  /* behind the wall: up it, a heave to every thud */
  function warning(b, k, dt, ctx) {
    if (k.at < 0) return;                                       /* the short silence */
    const e = k.en, s = b.s, u = Math.min(1, k.at / k.dur), n = RISE.length, f = Math.min(n - 0.001, u * n), i = f | 0;
    const q = k.body / 6.9, from = (i ? RISE[i - 1] : 0) * q, base = WALL_TOP - k.body - 0.4;
    b.x = e.x0; b.z = e.z0; b.yaw = Math.atan2(e.nx, e.nz);
    b.y = base + from + (RISE[i] * q - from) * ease((f - i) / 0.6);
    show(b, true, false);
    s.mode = 'enter'; s.climb = 0.7 * u; s.spawn = 0.58; s.edgeY = WALL_TOP - b.y; s.edgeZ = BEHIND; s.move = 0;
    if (ctx.attack !== false) dread(0.3 + 0.6 * u);
    if (k.at >= k.beat) {
      const p = SS.game.p;
      if (!k.beat && p && SS.hud && SS.hud.toast) SS.hud.toast('He is coming over the wall ' + whereIs(p, e.wx - p.x, e.wz - p.z), 2.4);
      k.beat += k.dur / n;
      snd('boss_step', 0.6 + 0.4 * u); shakeBy(b, null, 0.3 + 0.3 * u);
      /* the claw that has just taken hold of the edge, and what it breaks off */
      const side = (i & 1 ? 1.7 : -1.7), cx = e.wx - e.nz * side + e.nx * 0.15, cz = e.wz + e.nx * side + e.nz * 0.15;
      if (SS.fx.sparks) SS.fx.sparks(cx, WALL_TOP + 0.15, cz, 14 + 5 * i, 0xffa040, 7, 0.55);
      if (SS.fx.scrap) SS.fx.scrap(cx + e.nx * 0.3, WALL_TOP - 0.3, cz + e.nz * 0.3, 7 + 3 * i, 0x7b8499, 4.5, 0.32);
      if (SS.fx.stomp) SS.fx.stomp(e.wx + e.nx * 1.2, W.heightAt(e.lx, e.lz), e.wz + e.nz * 1.2, 1.2 + 0.4 * i);
    }
    if (k.at >= k.dur) {
      k.vy0 = b.y;
      enter(b, 'vault', VAULT); s.mode = 'enter';
      snd('bot_windup', 1);
    }
  }
  /* over the top, through the fence, down */
  function vaulting(b, k, dt, ctx) {
    const e = k.en, s = b.s, v = Math.min(1, k.at / k.dur), P = 0.36, top = WALL_TOP + 1.2, g = W.heightAt(e.lx, e.lz);
    b.x = e.x0 + (e.lx - e.x0) * v; b.z = e.z0 + (e.lz - e.z0) * v;
    b.y = v < P ? k.vy0 + (top - k.vy0) * (1 - (1 - v / P) * (1 - v / P)) : g + (top - g) * (1 - ((v - P) / (1 - P)) * ((v - P) / (1 - P)));
    const p = SS.game.p;
    if (p) turn(b, k, dt, Math.atan2(p.x - b.x, p.z - b.z), 2.2);
    show(b, true, false);
    s.mode = 'enter'; s.climb = 0.7 + 0.3 * v; s.spawn = 0.58 - 0.28 * v; s.edgeY = WALL_TOP - b.y; s.edgeZ = BEHIND - (BEHIND + LAND) * v; s.move = 0;
    if (ctx.attack !== false) dread(0.95);
    if (!k.burst && v >= P * 0.7) {                              /* the fence goes */
      k.burst = true; snd('boss_slam', 0.55);
      if (SS.fx.sparks) SS.fx.sparks(e.wx, WALL_TOP + 2.6, e.wz, 36, 0xffc060, 11, 0.6);
      if (SS.fx.scrap) SS.fx.scrap(e.wx + e.nx * 0.5, WALL_TOP + 2, e.wz + e.nz * 0.5, 26, 0x74602e, 9, 0.35);
    }
    if (v < 1) return;
    b.x = e.lx; b.z = e.lz; b.y = g; k.sx = b.x; k.sz = b.z; k.vaulted = true;
    delete s.climb; delete s.edgeY; delete s.edgeZ; s.spawn = 0.3;
    show(b, true, true);
    snd('boss_slam', 1); shakeBy(b, null, 1);
    if (SS.fx.stomp) SS.fx.stomp(b.x, g, b.z, 4);
    if (SS.fx.shockwave) SS.fx.shockwave(b.x, g + 0.1, b.z, 7, 0xff7a2a);
    if (SS.fx.scrap) SS.fx.scrap(b.x, g + 1.2, b.z, 40, 0x7b8499, 11, 0.45);
    if (SS.fx.sparks) SS.fx.sparks(b.x, g + 0.6, b.z, 30, 0xffa040, 12, 0.5);
    if (SS.fx.smoke) for (let i = 0; i < 4; i++) SS.fx.smoke(b.x + Math.sin(i * 1.6) * 2.4, g + 0.5, b.z + Math.cos(i * 1.6) * 2.4, 3.2, 1.4);
    arrive(b);
  }

  /* ---------- the hunt: what he knows ---------- */
  /* noise the local player makes: a shot carries 40 m, a landing 14 (sprinting and the rope are read from the player) */
  let noiseT = -9, noiseR = 0;
  SS.on('fire', () => { noiseT = clock; noiseR = 40; });
  SS.on('land', () => { if (clock - noiseT > 0.15 || noiseR < 14) { noiseT = clock; noiseR = 14; } });
  const ghost = { id: 0, x: 0, y: 0, z: 0, vx: 0, vz: 0, alive: true };
  function found(b, k, real, cue) {
    k.fx = real.x; k.fy = real.y; k.fz = real.z; k.fixT = 1.5; k.guess = cue;      /* guess: a fix he did not see or hear */
    if (k.fix) return;
    k.fix = true; k.sPhase = 0;
    if (k.lost > 0.6 || cue) {
      k.foundT = 1.2; k.gcd = Math.max(k.gcd, 0.6);              /* the bark is a tell too */
      snd('boss_roar', 0.5); shakeBy(b, null, 0.3);
      say('found', b);
    }
    k.lost = 0;
  }
  /* the target he acts on: the real one while he sees it, else a ghost at the last known spot */
  function track(b, k, dt, ctx, real) {
    if (ctx.attack === false || k.leaving) { k.fix = true; k.lost = 0; k.fx = real.x; k.fy = real.y; k.fz = real.z; return real; }
    const p = SS.game.p, mine = !(ctx.targets && ctx.targets.length) || !SS.net || real.id === SS.net.myId;
    let heard = false;
    if (mine && p) {
      const d = hypot(real.x - b.x, real.z - b.z);
      heard = (clock - noiseT < 0.12 && d < noiseR) || (p.grappling && d < 25) || (p.sprinting && p.grounded && d < 14 && hypot(p.vx, p.vz) > 5);
    }
    if (real.id !== k.fid) { k.fid = real.id; k.fix = true; k.lost = 0; k.fx = real.x; k.fy = real.y; k.fz = real.z; k.fixT = 1.5; }
    if (k.los || heard) found(b, k, real, false);
    else if (k.fix && (k.fixT -= dt) <= 0) {
      k.fix = false; k.lost = 0; k.sPhase = 0; k.sT = 0; k.shelled = false;
      say('lost', b); tip('lost', 'He lost you. Stay quiet or move.');
    }
    if (!k.fix && (k.lost += dt) >= N_.refix) found(b, k, real, true);      /* hiding is a breather, never a way out */
    if (k.los) return real;
    ghost.id = real.id; ghost.x = k.fx; ghost.y = k.fy; ghost.z = k.fz; ghost.alive = real.alive;
    return ghost;
  }
  /* somewhere to look next: open ground beside the nearest cover round the last known spot that he cannot see from here */
  function cover(b, k) {
    const N = W.N, c0 = clamp(W.toCell(k.fx), 1, N - 2), r0 = clamp(W.toCell(k.fz), 1, N - 2);
    let best = 1e9;
    k.cx = clamp(k.fx + Math.sin(b.yaw) * 8, -W.HALF + 6, W.HALF - 6); k.cz = clamp(k.fz + Math.cos(b.yaw) * 8, -W.HALF + 6, W.HALF - 6);
    for (let dr = -3; dr <= 3; dr++) for (let dc = -3; dc <= 3; dc++) {
      const c = c0 + dc, r = r0 + dr;
      if (c < 1 || r < 1 || c > N - 2 || r > N - 2 || W.cellH(c, r) < 1.2) continue;
      for (let j = 0; j < 4; j++) {
        const c2 = c + SIDES[j][0], r2 = r + SIDES[j][1];
        if (c2 < 1 || r2 < 1 || c2 > N - 2 || r2 > N - 2 || W.cellH(c2, r2) > 0.3) continue;
        const x = cellX(c2), z = cellX(r2), d = hypot(x - k.fx, z - k.fz) + hypot(x - b.x, z - b.z) * 0.3;
        if (d >= best || hypot(x - b.x, z - b.z) < 5) continue;
        if (W.los(b.x, eyeY(b), b.z, x, 1.2, z)) continue;       /* he can see that one is empty */
        best = d; k.cx = x; k.cz = z;
      }
    }
  }
  /* no fix: to the last known spot, a sweep of body and head, then behind the nearest cover, and again */
  function search(b, k, dt, ctx, t, d) {
    const s = b.s;
    k.sT += dt;
    /* one volley at the place he last had you, when it is far off: you see where he thinks you are */
    if (!k.shelled && k.lost > 0.8 && d > 11 && k.cd.cannon <= 0 && k.gcd <= 0 && clock >= k.hold && clock >= k.graceT) {
      k.shelled = true; startAttack(b, k, 'cannon', 1.1); return;
    }
    if (k.sPhase === 0) {
      walk(b, k, dt, t.x, t.z, 1);
      s.look = Math.sin(k.sT * 2.2) * 0.55;
      if (d < b.r + 3.2 || k.stuckN > 1) { k.sPhase = 1; k.sT = 0; k.yaw0 = b.yaw; }
    } else if (k.sPhase === 1) {
      turn(b, k, dt, k.yaw0 + Math.sin(k.sT * 2.1) * 1.3, N_.turn * 1.4);
      move(b, k, dt, Math.sin(b.yaw) * 1.1, Math.cos(b.yaw) * 1.1, b.kingClimb);
      s.move = 0.3;
      if ((k.stride += 1.1 * dt) >= N_.stride * 0.5 && (!b.model || typeof s.steps !== 'number')) { k.stride = 0; footfall(b); }
      s.look = Math.sin(k.sT * 3.1 + 1) * 0.95;
      if (k.sT > 2.2) { cover(b, k); k.sPhase = 2; k.sT = 0; k.wpT = 0; }
    } else {
      walk(b, k, dt, k.cx, k.cz, 0.85);
      s.look = Math.sin(k.sT * 2.2) * 0.6;
      if (hypot(k.cx - b.x, k.cz - b.z) < b.r + 1.4 || k.sT > 5 || k.stuckN > 1) { k.sPhase = 1; k.sT = 0; k.yaw0 = b.yaw; }
    }
  }

  function arrive(b) {
    enter(b, 'enter', 2.2);
    snd('boss_roar', 1); shakeBy(b, null, 0.7);
    if (b.mode === 'hunt') tip('heavy', 'Heavy guns stagger him');
    say('enter', b);
  }
  function enter(b, act, dur) {
    const k = b.brain;
    k.act = act; k.at = 0; k.dur = dur; k.struck = false;
    if (act !== 'recover') b.s.mode = act === 'stomp' || act === 'quake' ? 'slam' : act;
    b.invuln = act === 'warn' || act === 'vault' || act === 'enter' || act === 'leave' || (b.mode === 'hunt' && act === 'roar');
    if (act !== 'recover') hideMarks();
    k.landed = false;
  }
  function recover(b, dur, open) {
    enter(b, 'recover', dur);
    b.s.open = open ? 1 : 0;
    b.brain.gcd = dur + bal('gap', 0.9) / (b.brain.hard * b.brain.anger);
  }
  let shakeFn = null;
  function shakeBy(b, t, amount) {
    const p = SS.game.p, d = t ? hypot(t.x - b.x, t.z - b.z) : p ? hypot(p.x - b.x, p.z - b.z) : 10;
    const k = d < 5 ? 1 : d < 50 ? Math.pow(1 - (d - 5) / 45, 1.8) : 0;      /* you feel how far off he is */
    if (k && (shakeFn || SS.player)) (shakeFn || SS.player.shake)(amount * k);
  }
  const listenerDist = (b) => { const p = SS.game.p; return p ? hypot(p.x - b.x, p.z - b.z) : 10; };

  function footfall(b) {
    const d = listenerDist(b);
    const run = b.s.mode === 'charge' && b.brain && b.brain.struck;
    snd('boss_step', clamp(1 - d / 55, 0.14, 1));
    shakeBy(b, null, run ? 0.55 : 0.28);
    if (SS.fx.stomp) SS.fx.stomp(b.x, b.y, b.z, run ? 2 : 1.1);
  }
  /* barrels and crates in his way go; he does not notice */
  function smash(b) {
    const P = SS.props;
    if (!P || !P.list) return;
    const fx = b.x + Math.sin(b.yaw) * 1.5, fz = b.z + Math.cos(b.yaw) * 1.5;
    for (let i = P.list.length - 1; i >= 0; i--) {
      const q = P.list[i];
      if (q && q.state !== 'dead' && (q.kind === 'barrel' || q.kind === 'crate') && hypot(q.x - fx, q.z - fz) < b.r + (q.r || 0.8)) P.damage(q, 999, q.x, (q.y || 0) + 0.6, q.z);
    }
  }

  /* one walking tick toward (gx, gz); returns how fast he went */
  function walk(b, k, dt, gx, gz, mul) {
    /* you are down: he stands over the spot, he does not walk into the death view */
    if (SS.game.mode !== 'play' && !k.leaving && hypot(gx - b.x, gz - b.z) < SEEN) { b.s.move *= Math.max(0, 1 - 6 * dt); return 0; }
    const climb = k.breakT > 0 ? 6.9 : b.kingClimb;
    if ((k.wpT -= dt) <= 0) { k.wpT = 0.2; waypoint(b, gx, gz, climb, k.wp); }
    let dx = k.wp.x - b.x, dz = k.wp.z - b.z, want = Math.atan2(dx, dz);
    if (k.detour) { want += k.detour * 1.5; }
    const err = turn(b, k, dt, want, N_.turn * Math.sqrt(k.anger));
    const off = hypot(gx - b.x, gz - b.z), far = off > N_.far2 ? N_.stride2 : off > N_.farDist ? N_.farStride : 1;
    let v = N_.speed * k.speed * k.anger * (1 + 0.08 * k.phase) * (k.phase && k.show >= PLATE ? N_.broken : 1) * far * mul;
    v *= Math.abs(err) > 1.7 ? 0.3 : Math.abs(err) > 0.8 ? 0.65 : 1;
    move(b, k, dt, Math.sin(b.yaw) * v, Math.cos(b.yaw) * v, climb);
    b.s.move = clamp(v / 4.6, 0, 1);
    if ((!b.model || typeof b.s.steps !== 'number') && (k.stride += v * dt) >= N_.stride) { k.stride = 0; footfall(b); }
    if ((k.smashT -= dt) <= 0) { k.smashT = 0.3; smash(b); }
    return v;
  }
  function turn(b, k, dt, want, rate) {
    const err = angDiff(want, b.yaw), step = clamp(err, -rate * dt, rate * dt);
    b.yaw += step;
    b.s.turn += (clamp(err, -1, 1) - b.s.turn) * Math.min(1, 6 * dt);
    return err;
  }
  /* move and collide; false when something too tall (or the edge of the yard) stopped him */
  function move(b, k, dt, vx, vz, climb) {
    const x = b.x + vx * dt, z = b.z + vz * dt, lim = W.HALF - 1.5;
    b.x = clamp(x, -lim, lim); b.z = clamp(z, -lim, lim);
    const tx = b.x, tz = b.z;
    W.resolveCircle(b, Math.min(1.7, b.r), climb);
    return tx === x && tz === z && hypot(b.x - tx, b.z - tz) < 0.02;
  }

  /* ---------- the attacks ---------- */
  function startAttack(b, k, name, dur, again) {
    enter(b, name, dur * clamp(1.2 - 0.2 * k.hard, 0.95, 1.08));
    k.cd[name] = bal('cd.' + name, { sweep: 2.4, slam: 8, charge: 7.5, cannon: 8, stomp: 4, quake: 3.5 }[name]) / (k.hard * k.anger);
    snd(name === 'charge' ? 'boss_charge' : name === 'cannon' ? 'bot_charge' : 'bot_windup', 1);
    if (name === 'charge') {
      say('charge', b); tip('charge', 'He crouches, then he runs: step aside');
      k.missT = 0; k.near = false; k.quiet = 0; k.turnIn = 1.3;
      if (k.show >= RAGE && k.phase >= 2 && !again) k.chain = N_.chain;
    }
    if (name === 'slam') tip('slam', 'JUMP the ring');
  }
  function choose(b, k, ctx, t, d, dt) {
    /* a hop is not a perch: jumping on the spot does not keep him off */
    const under = W.heightAt(t.x, t.z), dy = (t.y - under < 3.5 ? under : t.y) - b.y, ang = Math.abs(angDiff(Math.atan2(t.x - b.x, t.z - b.z), b.yaw));
    k.hug = d < b.r + 2.4 && ang > 1.1 && Math.abs(dy) < 3 ? k.hug + dt : 0;
    if (k.gcd > 0 || clock < k.hold) return false;
    const cd = k.cd, reach = b.r + N_.reach, calm = clock < k.graceT;      /* after the entrance: he only walks at you */
    if (cd.stomp <= 0 && k.hug > 0.8) { startAttack(b, k, 'stomp', 0.85); return true; }
    if (cd.sweep <= 0 && d < reach - 0.5 && ang < 1 && Math.abs(dy) < 3.6) { startAttack(b, k, 'sweep', 0.9); return true; }
    if (calm) return false;
    if (cd.slam <= 0 && d < 10 && d > reach - 1.5 && Math.abs(dy) < 2) { startAttack(b, k, 'slam', 1.2); return true; }
    if (cd.charge <= 0 && d > 8 && d < 36 && Math.abs(dy) < 1.2 && ang < 0.8 && clearWalk(b.x, b.z, t.x, t.z, 0.1 + N_.climb, 1)) { startAttack(b, k, 'charge', N_.crouch); return true; }
    /* over cover he shells only what he has seen or heard, or a perch: a fix that came with the bark sends him walking */
    const blind = k.blind > 3 && !k.guess;
    if (cd.cannon <= 0 && (((d > 16 && cd.charge > 1.5) || dy > 2 || k.air > 1.2 || blind) && (k.los || dy > 2 || blind))) { startAttack(b, k, 'cannon', 1.1); return true; }
    return false;
  }

  function sweep(b, k, dt, ctx, t) {
    const s = b.s, reach = b.r + N_.reach, wind = k.dur;
    if (!k.struck) {
      s.attack = Math.min(1, k.at / wind);
      /* he keeps coming while the claw goes back: standing your ground does not work */
      turn(b, k, dt, Math.atan2(t.x - b.x, t.z - b.z), 0.8);
      if (hypot(t.x - b.x, t.z - b.z) > b.r + 2.3) move(b, k, dt, Math.sin(b.yaw) * 2.4, Math.cos(b.yaw) * 2.4, b.kingClimb);
      mark(b.x + Math.sin(b.yaw) * (b.r + 1.4), b.y, b.z + Math.cos(b.yaw) * (b.r + 1.4), 0.6 + 1.6 * s.attack);
      if (k.at >= wind) {
        k.struck = true; s.attack = 1; hideMarks(); snd('melee_swing', 1); shakeBy(b, t, 0.3);
        for (const q of targets(ctx)) {
          const d = hypot(q.x - b.x, q.z - b.z);
          if (d < reach && Math.abs(q.y - b.y) < 3.8 && Math.abs(angDiff(Math.atan2(q.x - b.x, q.z - b.z), b.yaw)) < 1.2) hurt(b, ctx, q, 'sweep', hit(b, 'claw'), 14);
        }
        const hx = b.x + Math.sin(b.yaw) * reach * 0.75, hz = b.z + Math.cos(b.yaw) * reach * 0.75;
        if (SS.fx.sparks) SS.fx.sparks(hx, b.y + 1, hz, 16, 0xffb050, 10, 0.3);
        smash(b);
      }
    } else if (k.at > wind + 0.2) recover(b, 0.6, false);
  }

  function slam(b, k, dt, ctx, t) {
    const s = b.s, stomp = k.act === 'stomp', wind = k.dur, full = !stomp || k.phase >= 2;
    const radius = stomp ? b.r + 2.4 : 5.6;
    s.attack = Math.min(1, k.at / wind);
    /* the closing ring shows the moment, the circle shows how far the fists reach */
    mark(b.x, b.y, b.z, radius * (1 + (1 - s.attack) * 0.9));
    if (k.at < wind) return;
    s.attack = 1; hideMarks(); snd('boss_slam', 1); shakeBy(b, t, 0.6);
    if (SS.fx.stomp) SS.fx.stomp(b.x, b.y, b.z, 3);
    for (const q of targets(ctx)) {
      if (hypot(q.x - b.x, q.z - b.z) < radius && q.y - b.y < 2 && q.y - b.y > -2.5) hurt(b, ctx, q, k.act, hit(b, stomp ? 'stomp' : 'slam') * (full ? 1 : 0.5), 13);
    }
    if (!stomp) { k.ringT = 0; k.ringN = b.mode === 'showdown' && k.phase >= 1 ? 2 : 1; k.ringDone = {}; k.rx = b.x; k.ry = b.y; k.rz = b.z; }
    smash(b);
    recover(b, stomp ? 0.7 : 1.1, true);
  }

  /* the shock ring rolls out from a slam whatever he does next; be off the ground when it reaches you */
  function shockRing(b, k, dt, ctx) {
    if (k.ringT < 0) return;
    k.ringT += dt;
    const SPEED = N_.ringSpeed, R0 = 3, R1 = 16, R = R0 + SPEED * k.ringT, prev = R - SPEED * dt;
    if (R > R1) {
      if (--k.ringN > 0) { k.ringT = 0; k.ringDone = {}; snd('boss_slam', 0.7); } else { k.ringT = -1; if (wall) wall.visible = false; }
      return;
    }
    if (wall) {
      const fade = 1 - (R - R0) / (R1 - R0);
      wall.visible = true; wall.position.set(k.rx, k.ry + 0.22, k.rz); wall.scale.set(R, 0.44, R); wall.material.opacity = 0.3 + 0.55 * fade;
    }
    for (const q of targets(ctx)) {
      const d = hypot(q.x - k.rx, q.z - k.rz);
      if (k.ringDone[q.id] || d > R || d < prev - 1) continue;
      k.ringDone[q.id] = true;
      if (q.y - W.heightAt(q.x, q.z) < 0.55 && Math.abs(q.y - k.ry) < 1.5) hurt(b, ctx, q, 'ring', hit(b, 'ring'), 8);
    }
  }

  /* THE PLOW. Crouched he turns after you and draws his lane; the last 0.45 s the lane stands still. Then he runs, bending a
     little toward you until you are beside him. He stops for nothing he can step over; crates and barrels go under him. */
  function charge(b, k, dt, ctx, t) {
    const s = b.s, wind = k.dur, set = Math.min(0.45, wind * 0.5);
    if (k.at < wind) {
      s.attack = s.charge = k.at / wind;
      if (k.at < wind - set) turn(b, k, dt, Math.atan2(t.x - b.x, t.z - b.z), k.turnIn);
      k.dirX = Math.sin(b.yaw); k.dirZ = Math.cos(b.yaw);
      if (lane) {
        lane.visible = true; lane.position.set(b.x, b.y + 0.07, b.z); lane.rotation.y = b.yaw;
        lane.scale.set(b.r * 1.7, 1, 6 + 26 * s.attack); lane.material.opacity = k.at < wind - set ? 0.3 : 0.7;
      }
      return;
    }
    if (!k.struck) { k.struck = true; hideMarks(); k.skV = 0; snd('boss_roar', 0.75); shakeBy(b, t, 0.5); if (SS.fx.stomp) SS.fx.stomp(b.x, b.y, b.z, 3); }
    s.attack = 1; s.move = 1;
    const run = k.at - wind, v = N_.charge * (k.show >= PLATE && k.phase ? 1.08 : 1) * Math.min(1, 0.6 + 1.6 * run);
    const ox = t.x - b.x, oz = t.z - b.z, ahead = ox * k.dirX + oz * k.dirZ;
    if (ahead > 3 && !k.missT) {
      turn(b, k, dt, Math.atan2(ox, oz), N_.steer);
      k.dirX = Math.sin(b.yaw); k.dirZ = Math.cos(b.yaw);
    }
    const free = move(b, k, dt, k.dirX * v, k.dirZ * v, b.kingClimb);
    if ((!b.model || typeof s.steps !== 'number') && (k.stride += v * dt) >= 4) { k.stride = 0; footfall(b); }
    if ((k.smashT -= dt) <= 0) {
      k.smashT = 0.06; smash(b);
      if (SS.fx.smoke) SS.fx.smoke(b.x - k.dirX * 1.5, b.y + 0.4, b.z - k.dirZ * 1.5, 1.8, 0.7);
    }
    for (const q of targets(ctx)) {
      const qx = q.x - b.x, qz = q.z - b.z, on = qx * k.dirX + qz * k.dirZ, R = b.r + 0.7;
      if (on <= 0 || q.y - b.y >= 3 || q.y - b.y <= -2.5) continue;
      if (hypot(qx, qz) >= R) {
        /* his chest is not there yet, but the arms he carries in front of it are. They land it for him, unless you are on
           your way out: whoever would be clear when the chest arrives has dodged, as ever */
        const off = qx * k.dirZ - qz * k.dirX, slip = (q.vx || 0) * k.dirZ - (q.vz || 0) * k.dirX;
        if (Math.abs(off) >= R || !within(b, q.x, q.y + EYE, q.z, GAP + v * dt)) continue;
        if (Math.abs(off + slip * Math.max(0, on - Math.sqrt(R * R - off * off)) / v) >= R) continue;
      }
      if (hurt(b, ctx, q, 'charge', hit(b, 'charge'), 20)) {
        s.charge = 0; k.chain = 0; recover(b, 1, false); k.landed = true; shakeBy(b, q, 1); snd('boss_slam', 1);
        if (isMe(ctx, q)) fling(b, k.dirX, k.dirZ);
        return;
      }
    }
    if (!free) {                               /* into something he cannot step over: the free window */
      s.charge = 0; s.attack = 0; k.chain = 0; shakeBy(b, t, 0.9); snd('boss_slam', 1); snd('boss_stagger', 0.7);
      if (SS.fx.stomp) SS.fx.stomp(b.x + k.dirX * 2, b.y, b.z + k.dirZ * 2, 2.6);
      if (SS.fx.scrap) SS.fx.scrap(b.x + k.dirX * 2.4, b.y + 2.5, b.z + k.dirZ * 2.4, 18, 0x7b8499, 8, 0.3);
      k.hits.crash = (k.hits.crash || 0) + 1;
      daze(b, k, bal('dazed', 2.4));
      return;
    }
    /* you stepped aside: the wind of him, then he digs his heels in, dazed, still sliding */
    if (ahead < 0 && !k.missT) {
      k.missT = k.at;
      if (hypot(ox, oz) < 6) { k.near = true; shakeBy(b, t, 0.7); snd('melee_swing', 1); }
    }
    if ((k.missT && k.at > k.missT + 0.22) || run > 2.6) {
      s.charge = 0; k.hits.miss = (k.hits.miss || 0) + 1;
      k.skV = v; k.skX = k.dirX; k.skZ = k.dirZ;
      snd('boss_slam', 0.6);
      if (SS.fx.sparks) SS.fx.sparks(b.x + k.dirX * 1.5, b.y + 0.3, b.z + k.dirZ * 1.5, 24, 0xffa040, 9, 0.5);
      if (k.chain > 0) { k.chain--; startAttack(b, k, 'charge', bal('plow.turn', 0.95), true); k.turnIn = 4.2; snd('boss_roar', 0.5); }
      else daze(b, k, k.show >= RAGE && k.phase >= 2 ? bal('dazedRage', 2.8) : bal('dazedMiss', 1.6));
    }
  }
  function daze(b, k, secs) {
    enter(b, 'dazed', secs); b.s.open = 1; b.s.attack = 0;
    k.cd.charge = Math.min(k.cd.charge, secs + N_.again);       /* a miss does not send him away: the next one is already coming */
  }
  /* heels dug in: what is left of a run */
  function skid(b, k, dt) {
    if (k.skV < 0.5) return;
    if (!move(b, k, dt, k.skX * k.skV, k.skZ * k.skV, b.kingClimb)) k.skV = 0;
    if (SS.fx.sparks && (k.at * 20 | 0) !== ((k.at - dt) * 20 | 0)) SS.fx.sparks(b.x + k.skX, b.y + 0.15, b.z + k.skZ, 4, 0xffa040, 5, 0.35);
    k.skV *= Math.max(0, 1 - 5.5 * dt);
  }

  /* shells: B.fireShot does the direct hit; a near miss still splashes */
  const shells = [];
  for (let i = 0; i < 12; i++) shells.push({ on: false, t: 0, x: 0, y: 0, z: 0, dmg: 0 });
  function fireShell(b, k, ctx, t, n) {
    const arc = t.y - b.y > 2.5 || !k.los;          /* over the lip and over the containers */
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
    const a = b.model && b.model.spec && b.model.spec.anchors && b.model.spec.anchors.muzzle;
    const sc = a && b.group.scale ? b.group.scale.x : 1;
    const lx = a ? a[0] * sc : -1.8, lz = a ? a[2] * sc : 2.2;
    const x = b.x + fz * lx + fx * lz, y = b.y + (a ? a[1] * sc : 3.6), z = b.z - fx * lx + fz * lz;
    const speed = bal('shellSpeed', 21) * (ctx.shotMul || 1);
    /* one where you are, one that leads you, the rest beside you: standing is bad, so is running straight */
    const lead = n === 2 ? 0.9 : 0, flight = hypot(t.x - x, t.z - z) / speed;
    const side = n === 1 || n === 3 ? 3.4 : n === 4 ? -3.4 : 0;
    let tx = t.x + t.vx * flight * lead - fz * side, tz = t.z + t.vz * flight * lead + fx * side;
    /* no fix: he is guessing. The volley brackets the last known spot, 3 m out all round, never dead on it */
    if (!k.fix) { const a = k.age + n * 2.1; tx = t.x + Math.sin(a) * 3; tz = t.z + Math.cos(a) * 3; }
    /* two can land on somebody standing still, so each is at most half the cap */
    const ty = t.y + 0.9, dmg = Math.min(hit(b, 'shell'), rawCap() * 0.5);
    if (arc) { lob(x, y, z, tx, t.y, tz, dmg, ctx.shotMul || 1); snd('boss_cannon', clamp(1 - listenerDist(b) / 70, 0.3, 1)); return; }
    if (B.fireShot) B.fireShot(x, y, z, tx, ty, tz, speed, dmg, true, true);
    for (const q of shells) if (!q.on) { q.on = true; q.t = hypot(tx - x, ty - y, tz - z) / speed; q.x = tx; q.y = ty; q.z = tz; q.dmg = dmg * 0.5; break; }
    snd('boss_cannon', clamp(1 - listenerDist(b) / 70, 0.3, 1));
  }
  function lob(x, y, z, tx, ty, tz, dmg, mul) {
    for (const q of lobs) {
      if (q.on) continue;
      const T = clamp(hypot(tx - x, tz - z) / 18, 0.8, 1.6) / mul;
      q.on = true; q.t = 0; q.T = T; q.x = x; q.y = y; q.z = z; q.dmg = dmg;
      q.vx = (tx - x) / T; q.vz = (tz - z) / T; q.vy = (ty - y + LOB_G * T * T / 2) / T;
      q.tx = tx; q.ty = ty; q.tz = tz;
      return;
    }
  }
  function flyLobs(b, dt, ctx) {
    for (const q of lobs) {
      if (!q.on) continue;
      q.t += dt;
      const u = q.t, done = u >= q.T;
      if (q.m) {
        q.m.visible = q.r.visible = !done;
        q.m.position.set(q.x + q.vx * u, q.y + q.vy * u - LOB_G * u * u / 2, q.z + q.vz * u);
        const s0 = 2.4 - 1.4 * Math.min(1, u / q.T);
        /* never a big flat disc: it shrinks away as it comes up to your eyes */
        if (W.camera) q.m.scale.setScalar(clamp((q.m.position.distanceTo(W.camera.position) - 1.2) / 5, 0.01, 1));
        q.r.position.set(q.tx, q.ty + 0.1, q.tz); q.r.scale.set(s0, 1, s0);
      }
      if (SS.fx.sparks && !done && (q.t * 20 | 0) !== ((q.t - dt) * 20 | 0)) SS.fx.sparks(q.x + q.vx * u, q.y + q.vy * u - LOB_G * u * u / 2, q.z + q.vz * u, 1, 0xffa040, 0.8, 0.3);
      if (!done) continue;
      q.on = false;
      if (SS.fx.sparks) SS.fx.sparks(q.tx, q.ty + 0.4, q.tz, 18, 0xffa040, 9, 0.4);
      if (SS.fx.stomp) SS.fx.stomp(q.tx, q.ty, q.tz, 1.2);
      snd('boss_slam', 0.4);
      for (const t of targets(ctx)) if (hypot(t.x - q.tx, t.z - q.tz) < 2.2 && Math.abs(t.y - q.ty) < 2) hurt(b, ctx, t, 'lob', q.dmg, 5, q.tx, q.tz);
    }
  }
  function splashes(b, dt, ctx) {
    for (const q of shells) {
      if (!q.on || (q.t -= dt) > 0) continue;
      q.on = false;
      if (SS.fx.sparks) SS.fx.sparks(q.x, Math.max(0.3, q.y - 0.8), q.z, 12, 0xffa040, 8, 0.35);
      for (const t of targets(ctx)) {
        const d = hypot(t.x - q.x, t.z - q.z);
        if (d > 1 && d < 2.6 && Math.abs(t.y + 0.9 - q.y) < 2) hurt(b, ctx, t, 'splash', q.dmg, 7);
      }
    }
  }
  function cannon(b, k, dt, ctx, t, d) {
    const s = b.s, wind = k.dur, count = b.mode === 'showdown' && k.phase >= 2 ? 5 : 3;
    /* he walks while the cannon spins up */
    walk(b, k, dt, t.x, t.z, d > b.r + 4 ? 0.6 : 0);
    turn(b, k, dt, Math.atan2(t.x - b.x, t.z - b.z), 0.5);
    if (k.at < wind) {
      s.charge = s.attack = k.at / wind;
      mark(t.x, W.heightAt(t.x, t.z), t.z, 0.8 + 2.4 * (1 - s.attack));
      k.shots = 0; k.shotT = 0;
      return;
    }
    hideMarks(); s.attack = 1;
    if ((k.shotT -= dt) <= 0) {
      if (k.shots >= count) { s.charge = 0; recover(b, 0.5, false); return; }
      fireShell(b, k, ctx, t, k.shots++); k.shotT = 0.32;
    }
  }

  /* ---------- nowhere to sit: the yard-shaking stomp ---------- */
  /* the shortest way off what (x, z) stands on; a flat roof with no drop near pushes away from him */
  const away = { x: 0, z: 0, d: 0 };
  function nearestDrop(b, t) {
    const d0 = hypot(t.x - b.x, t.z - b.z) || 1;
    away.x = (t.x - b.x) / d0; away.z = (t.z - b.z) / d0; away.d = 3;
    let best = 99;
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8, dx = Math.sin(a), dz = Math.cos(a);
      for (let r = 0.5; r <= 7; r += 0.5) {
        const h = W.heightAt(t.x + dx * r, t.z + dz * r);
        if (h > t.y + 0.6) break;                    /* a wall that way */
        if (h < t.y - 1.5) { if (r < best) { best = r; away.x = dx; away.z = dz; away.d = r; } break; }
      }
    }
    return away;
  }
  function quake(b, k, dt, ctx, t) {
    const s = b.s, wind = k.dur, high = N_.flush;
    s.attack = Math.min(1, k.at / wind);
    turn(b, k, dt, Math.atan2(t.x - b.x, t.z - b.z), 1.2);
    /* the tell is under the player's own feet: rings closing in, the ledge shuddering */
    mark(t.x, t.y, t.z, 0.8 + 2.6 * (1 - s.attack));
    if (k.at >= k.beat) { k.beat += 0.3; shakeAll(0.12 + 0.25 * s.attack); snd('boss_step', 0.5 + 0.5 * s.attack); }
    if (k.at < wind) return;
    s.attack = 1; hideMarks(); snd('boss_slam', 1); shakeAll(0.9);
    if (SS.fx.stomp) SS.fx.stomp(b.x, b.y, b.z, 3.5);
    for (const q of targets(ctx)) {
      if (q.alive === false || q.y < high - 0.6) continue;
      const e = nearestDrop(b, q);
      mercy[q.id] = 0;                               /* the shove must happen: it had its own long warning */
      /* ground friction eats a shove at about 7 a second, so this carries just past the edge */
      hurt(b, ctx, q, 'quake', bal('flush.dmg', 18), clamp(e.d * 7 + 6, 12, 26), q.x - e.x * 4, q.z - e.z * 4);
      if (SS.fx.stomp) SS.fx.stomp(q.x, q.y, q.z, 1.6);
    }
    k.high = 0;
    recover(b, 0.4, false);
  }
  const shakeAll = (v) => { const f = shakeFn || (SS.player && SS.player.shake); if (f) f(v); };

  /* ---------- leaving ---------- */
  function exitPoint(b, k, t) {
    let best = -1e9;
    for (const f of W.freeCells) {
      const score = hypot(f.x - t.x, f.z - t.z) + Math.max(Math.abs(f.x), Math.abs(f.z)) * 0.8 - hypot(f.x - b.x, f.z - b.z) * 0.6;
      if (score > best) { best = score; k.ex = f.x; k.ez = f.z; }
    }
  }
  K.leave = function (b) {
    if (b && !b.brain) { b.wantLeave = true; return; }      /* asked to go while still arriving */
    if (!b || b.dead || b.brain.leaving) return;
    const k = b.brain;
    if (k.act === 'warn' || k.act === 'vault') { k.leaving = true; gone(b); return; }
    k.leaving = true; b.staggered = 0; b.s.attack = b.s.charge = 0; k.ringT = -1; if (wall) wall.visible = false;
    enter(b, 'roar', 1.3); b.invuln = true;
    snd('boss_leave', 1); shakeBy(b, null, 0.35);
    say('leave', b);
  };
  function gone(b) {
    if (SS.fx.stomp) SS.fx.stomp(b.x, b.y, b.z, 3.5);
    if (SS.fx.scrap) SS.fx.scrap(b.x, b.y + 2, b.z, 30, 0x3b2b30, 9, 0.35);
    shakeBy(b, null, 0.4);
    b.dead = true; b.left = true; clearLobs();
    if (B.remove) B.remove(b);
    if (SS.game.boss === b) SS.game.boss = null;
    hideMarks();
  }

  /* ---------- one tick ---------- */
  K.update = function (b, dt, ctx) {
    const k = b.brain || init(b), s = b.s;
    if (b.wantLeave) { b.wantLeave = false; K.leave(b); }
    shakeFn = ctx.shake || null;
    clock += dt; flowAge += dt; k.at += dt; k.age += dt; k.gcd -= dt;
    for (const n in k.cd) k.cd[n] -= dt;
    if (k.breakT > 0) k.breakT -= dt;
    b.vx = 0; b.vz = 0;
    /* under steady fire bots.js's hit flash kept him solid white: let him blink twice a second at most */
    if (b.flash > 0) {
      if (clock - k.flashAt > 0.5) { k.flashAt = clock; b.flash = Math.min(b.flash, 0.03); } else if (clock - k.flashAt > 0.035) b.flash = 0.001;
    }
    if (k.act === 'warn') { warning(b, k, dt, ctx); return; }
    if (k.act === 'vault') { vaulting(b, k, dt, ctx); return; }
    const real = pickTarget(b, k, ctx, dt);
    k.air = real.y - W.heightAt(real.x, real.z) > 0.8 ? k.air + dt : 0;
    if ((k.losT -= dt) <= 0) { k.losT = 0.25; k.los = W.los(b.x, eyeY(b), b.z, real.x, real.y + 1.3, real.z); }
    k.blind = k.los ? 0 : k.blind + dt;
    /* everything below aims at t: the target itself while he sees it, else the place he last knew */
    const t = track(b, k, dt, ctx, real), dx = t.x - b.x, dz = t.z - b.z, d = hypot(dx, dz) || 0.01;
    s.search += ((k.fix ? 0 : 1) - s.search) * Math.min(1, 5 * dt);
    /* he watches you: his head stays on you while his body takes the long way round */
    if (k.fix) s.look += ((k.act === 'walk' && !k.leaving ? clamp(angDiff(Math.atan2(dx, dz), b.yaw), -1.2, 1.2) : 0) - s.look) * Math.min(1, 6 * dt);
    /* time spent sitting high up; dropping off for a hop does not reset it */
    k.high = real.y >= N_.flush ? k.high + dt : Math.max(0, k.high - 2 * dt);
    if (k.high > (SS.game.diff === 'chill' ? 3.8 : 2.4) && k.cd.quake <= 0 && !k.leaving && ctx.attack !== false && k.fix && clock >= k.hold &&
      (k.act === 'walk' || k.act === 'recover' || k.act === 'cannon')) {
      s.open = 0; s.charge = 0; k.beat = 0;
      startAttack(b, k, 'quake', 1.2);
    }
    s.aim = clamp(Math.atan2(t.y + 1.2 - eyeY(b), d), -0.7, 0.7);
    /* the heartbeat drops while he has lost you and jumps when he finds you */
    if (k.foundT > 0) k.foundT -= dt;
    /* the heartbeat stops before he drops into his crouch */
    const due = k.act === 'walk' && k.fix && k.cd.charge < 0.7 && k.gcd < 0.7 && d > 8 && d < 36 && clock >= k.graceT - 0.7 && k.quiet < 1.6;
    if (due) k.quiet += dt; else if (k.act === 'walk' && k.cd.charge > 1) k.quiet = 0;
    k.fightT += dt; skid(b, k, dt);
    if (ctx.attack !== false && !due) dread(k.foundT > 0 ? 1 : clamp(1 - (listenerDist(b) - 4) / 41, 0.04, 1) * (k.fix ? 1 : 0.3));
    shockRing(b, k, dt, ctx);
    splashes(b, dt, ctx);
    flyLobs(b, dt, ctx);

    if (b.mode === 'hunt' && !k.leaving && ctx.attack !== false) {
      /* the job is done (nothing else left in the yard) or he has been here long enough */
      let others = SS.game.queue && SS.game.queue.length ? 1 : 0;
      for (const o of B.list) if (o !== b && !o.dead) { others++; break; }
      k.alone = others ? 0 : k.alone + dt;
      if (k.alone > N_.alone || k.age > N_.maxTime) K.leave(b);
    }

    const act = k.act;
    if (act !== 'walk' && act !== 'cannon' && act !== 'leave') s.move *= Math.max(0, 1 - 6 * dt);
    switch (act) {
      case 'enter':
        turn(b, k, dt, Math.atan2(dx, dz), 3);
        s.attack = Math.sin(Math.min(1, k.at / k.dur) * Math.PI) * 0.8;
        if (k.vaulted) s.spawn = Math.min(1, 0.3 + k.at * 1.1);          /* up out of the landing crouch, into the roar */
        if (k.at >= k.dur) { s.attack = 0; k.graceT = clock + N_.gEnter; enter(b, 'walk', 0); }
        break;
      case 'walk': {
        gang(b, k, t);
        if (k.act !== 'walk') break;
        if (!k.fix && !k.leaving) { search(b, k, dt, ctx, t, d); break; }
        if (choose(b, k, ctx, t, d, dt)) break;
        /* close enough to claw, far enough that his bulk is not inside your eyes */
        const stop = b.r + 2.3, high = t.y - b.y > 2;
        let gx = t.x, gz = t.z, mul = 1;
        /* he cannot reach you: he circles underneath, he does not stand and wait */
        if (d < (high ? 8 : stop) || k.stuckN > 2) {
          const a = Math.atan2(-dx, -dz) + 0.7, R = high ? 8 : stop + 0.2;
          gx = t.x + Math.sin(a) * R; gz = t.z + Math.cos(a) * R; mul = high ? 0.7 : 0.45;
        }
        walk(b, k, dt, gx, gz, mul);
        if (!high && d < stop + 1) turn(b, k, dt, Math.atan2(dx, dz), 0.6);
        break;
      }
      case 'recover':
        /* the blow stays on the body for a beat, so the model can follow it through */
        if (k.at > 0.35) { s.mode = 'walk'; s.attack = Math.max(0, s.attack - dt * 2.5); }
        turn(b, k, dt, Math.atan2(dx, dz), 0.7);
        if (k.landed) {                      /* after a charge that landed he gives ground, so that you see what hit you */
          const v = 4 * clamp((SEEN - d) / 1.5, 0, 1);
          move(b, k, dt, -dx / d * v, -dz / d * v, b.kingClimb); s.move = Math.min(0.6, v / 4.6);
        } else if (d > b.r + 2.4) walk(b, k, dt, t.x, t.z, 0.5);
        else { move(b, k, dt, Math.cos(b.yaw) * 0.9, -Math.sin(b.yaw) * 0.9, b.kingClimb); s.move = 0.3; }   /* shifts his weight round you */
        if (k.at >= k.dur) { s.open = 0; s.attack = 0; enter(b, 'walk', 0); }
        break;
      case 'sweep': sweep(b, k, dt, ctx, t); break;
      case 'quake': quake(b, k, dt, ctx, t); break;
      case 'slam': case 'stomp': slam(b, k, dt, ctx, t); break;
      case 'charge': charge(b, k, dt, ctx, t); break;
      case 'cannon': cannon(b, k, dt, ctx, t, d); break;
      case 'dazed':
        if (k.at >= k.dur) { s.open = 0; recover(b, 0.3, false); }
        break;
      case 'stagger':
        b.staggered = Math.max(0.001, k.dur - k.at);
        b.stagger = 1 - k.at / k.dur;
        if (k.at >= k.dur) {
          b.staggered = 0; b.stagger = 0; s.open = 0;
          say('recover', b);
          if (b.staggers >= bal('hunt.leaveAfter', 2)) K.leave(b);
          else { k.anger *= bal('hunt.angrier', 1.15); b.rage = true; k.phase = 1; enter(b, 'roar', 1.2); snd('boss_roar', 1); shakeBy(b, t, 0.5); }
        }
        break;
      case 'roar':
        s.attack = Math.sin(Math.min(1, k.at / k.dur) * Math.PI);
        if (k.at >= k.dur) {
          s.attack = 0;
          if (k.leaving) { exitPoint(b, k, t); enter(b, 'leave', 6); k.wpT = 0; }
          else { k.gcd = 0.4; enter(b, 'walk', 0); }
        }
        break;
      case 'leave':
        walk(b, k, dt, k.ex, k.ez, 1.15);
        if (k.at >= k.dur || hypot(k.ex - b.x, k.ez - b.z) < 2.5) gone(b);
        break;
    }

    if (b.model && typeof s.steps === 'number') {
      if (s.steps > k.steps) footfall(b);
      k.steps = s.steps;
    }

    /* never stuck: no ground covered while he means to walk */
    if ((k.stuckT += dt) >= 1) {
      const gone1 = hypot(b.x - k.sx, b.z - k.sz);
      k.detour = 0;
      if ((k.act === 'walk' || k.act === 'leave') && gone1 < 0.8 && d > b.r + 2 && (k.fix || k.sPhase !== 1)) {
        k.stuckN++; k.wpT = 0;
        if (k.stuckN === 1) k.detour = Math.random() < 0.5 ? 1 : -1; else k.breakT = 1.6;
        smash(b);
      } else if (gone1 > 2) k.stuckN = 0;
      k.stuckT = 0; k.sx = b.x; k.sz = b.z;
    }

    /* he climbs: his feet follow what is under him */
    const g = W.heightAt(b.x, b.z);
    b.y += ((g <= N_.climb ? g : 0) - b.y) * Math.min(1, 5 * dt);
    s.rage = !!b.rage;
  };

  /* a punch or a blast that would rock a small robot: he only flinches */
  K.stagger = function (b) { if (b && b.s) b.s.hit = 1; };

  /* ---------- being hit ---------- */
  K.onDamage = function (b, dmg, crit) {
    const k = b.brain;
    if (!k) return b.mode === 'hunt' ? true : undefined;
    if (b.invuln) return true;
    b.hitT = Math.max(b.hitT || 0, 0.45);                   /* a small flinch says the hit landed */
    const open = k.act === 'dazed';
    if (b.mode === 'hunt') {
      if (k.act === 'stagger') return true;
      const need = bal('hunt.stagger', 900) * (1 + bal('hunt.staggerPerLoop', 0.5) * k.level) * k.hard;
      b.stagger = Math.min(1, b.stagger + dmg * (crit ? 2 : 1) * (open ? bal('dazedBonus', 1.6) : 1) / need);
      if (b.stagger >= 1) {
        b.staggers++; clearLobs(); k.ringT = -1; if (wall) wall.visible = false;
        b.s.attack = b.s.charge = 0;
        const kneel = bal('hunt.kneel', 6);
        enter(b, 'stagger', kneel); b.s.open = 1; b.staggered = kneel;
        snd('boss_stagger', 1); shakeBy(b, null, 0.6);
        if (SS.fx.stomp) SS.fx.stomp(b.x, b.y, b.z, 2.5);
        say('stagger', b);
      }
      return true;
    }
    /* he comes apart: past wearAt seconds every hit counts for more, so a fight never drags on */
    let amount = (open ? dmg * bal('dazedBonus', 1.6) : dmg) * (1 + Math.max(0, k.fightT - N_.wearAt) / N_.wearBy);
    const ph = N_.phases;
    if (k.phase < ph.length) amount = Math.min(amount, Math.max(0, b.hp - b.maxHp * ph[k.phase]) + 0.001);      /* no blow skips a phase */
    const left = b.hp - amount;
    if (left <= 0) {
      if (!k.over) { k.over = true; hideMarks(); clearLobs(); k.ringT = -1; say('dead', b); }
    } else if (k.phase < ph.length && left <= b.maxHp * ph[k.phase]) {
      k.phase++; b.rage = true; k.anger = 1 + 0.08 * k.phase; k.ringT = -1; if (wall) wall.visible = false;
      b.s.charge = 0; b.s.open = 0;
      enter(b, 'roar', 1.3); snd('boss_roar', 1); shakeBy(b, null, 0.6);
      say('phase', b);
      k.skV = 0; k.chain = 0; k.call = 1 + k.phase; k.cd.charge = Math.min(k.cd.charge, 2.5);      /* henchmen: from the next tick */
    }
    return amount;
  };

  /* ---------- henchmen: light fast ones that hound you while he comes on ---------- */
  const thugs = () => { let n = 0; for (const o of B.list) if (o.type === 'bruiser' && !o.dead) n++; return n; };
  /* between phases: an opening call from the second showdown on, and another when the last lot is scrap */
  function gang(b, k, t) {
    if (k.show < PLATE || k.leaving || k.call > 0 || clock < k.graceT || clock < k.gangT || k.called >= 4 + 2 * k.show || thugs()) return;
    k.call = 2;
    enter(b, 'roar', 1); snd('boss_roar', 0.8); shakeBy(b, t, 0.4);
  }
  const at = { x: 0, y: 0, z: 0 };
  /* outside onDamage and the attacks: the robot list must not grow under a shot */
  function callIn(b, k, ctx) {
    const n = Math.min(k.call, N_.gang - thugs());
    k.call = 0; k.gangT = clock + N_.gangCd;
    if (n <= 0) return;
    k.called += n;
    tip('gang', 'Henchmen: fast, but thin');
    say('henchmen', b);
    if (B.henchmen) { B.henchmen(b, n); return; }
    for (let i = 0, done = 0; i < 12 && done < n; i++) {
      const a = b.yaw + (i & 1 ? -1 : 1) * (0.9 + 0.45 * (i >> 1)), R = b.r + 2.2;
      at.x = clamp(b.x + Math.sin(a) * R, -W.HALF + 4, W.HALF - 4); at.z = clamp(b.z + Math.cos(a) * R, -W.HALF + 4, W.HALF - 4);
      if (W.heightAt(at.x, at.z) > 0.3) continue;
      if (ctx.spawn) ctx.spawn('bruiser', at.x, at.z); else B.spawn('bruiser', at.x, at.z, {});
      done++;
    }
  }
  const baseUpdate = K.update;
  K.update = function (b, dt, ctx) {
    baseUpdate(b, dt, ctx);
    if (b.brain.call > 0 && !b.dead) callIn(b, b.brain, ctx);
  };

  /* ---------- what everybody sees of a showdown (host, solo and guest alike), from his health and the wave alone ---------- */
  const NIGHT = { fog: null, base: null, near: 0, far: 0, lamps: [], gun: [], halo: [], k: 0, on: false, flick: 0 };
  const lampsOf = (sc, out, low) => { out.length = 0; if (sc) for (const l of sc.children) if (l.isHemisphereLight || l.isAmbientLight || l.isDirectionalLight) out.push({ l, v: l.intensity, low }); };
  /* the yard's flood lamps are glowing pictures: found once when a run starts, faded by their opacity (the cyan hook marks stay lit) */
  function halos() {
    if (NIGHT.halo.length || !W.scene || !W.tex) return;
    W.scene.traverse((o) => {
      const m = o.material;
      if (m && m.map && m.map === W.tex.glow && m.transparent && !m.isSpriteMaterial && m.color && m.color.r > 0.9 && m.color.b < 0.5 && (o.isPoints || o.isMesh) && !NIGHT.halo.some((q) => q.m === m)) NIGHT.halo.push({ m, v: m.opacity });
    });
  }
  function night(on, dt) {
    const f = W.scene && W.scene.fog;
    if (!f || !veil) return;
    if (W.layout !== 'yard') {                    /* another place has set its own light: only the gun's is ours to give back */
      if (NIGHT.k > 0) { NIGHT.k = 0; NIGHT.on = false; veil.visible = false; for (const q of NIGHT.gun) q.l.intensity = q.v; for (const q of NIGHT.halo) q.m.opacity = q.v; }
      return;
    }
    if (!NIGHT.k) {
      if (!on) return;
      if (!NIGHT.fog) { NIGHT.fog = f.color.clone(); NIGHT.base = f.color.clone().setHex(0x04050a); }
      NIGHT.fog.copy(f.color); NIGHT.near = f.near; NIGHT.far = f.far;
      lampsOf(W.scene, NIGHT.lamps, bal('dark.light', 0.16)); lampsOf(SS.vm && SS.vm.scene, NIGHT.gun, 0.4);
    }
    if (on !== NIGHT.on) {
      NIGHT.on = on; snd('breaker', 1);
      if (SS.game.mode === 'play' && SS.hud && SS.hud.toast) SS.hud.toast(on ? 'Lights out. Watch for his fire' : 'The lights are back', 2.4);
    }
    NIGHT.k = clamp(NIGHT.k + (on ? dt / 1.1 : -dt / 0.8), on ? 0.001 : 0, 1);
    NIGHT.flick += dt;
    let k = NIGHT.k;
    if (on && k < 1) k *= Math.sin(NIGHT.flick * 31) + Math.sin(NIGHT.flick * 19) > -0.2 ? 1 : 0.35;      /* the lamps fail, they are not dimmed */
    for (const q of NIGHT.lamps) q.l.intensity = q.v * (1 - k * (1 - q.low));
    for (const q of NIGHT.gun) q.l.intensity = q.v * (1 - k * (1 - q.low));
    for (const q of NIGHT.halo) q.m.opacity = q.v * (1 - 0.92 * k);
    f.color.copy(NIGHT.fog).lerp(NIGHT.base, k); f.near = NIGHT.near + (9 - NIGHT.near) * k; f.far = NIGHT.far + (62 - NIGHT.far) * k;
    veil.visible = k > 0; veil.material.opacity = 0.93 * k;
    if (W.camera) veil.position.copy(W.camera.position);
  }
  let moodId = -1, moodPh = 0;
  function mood(dt) {
    const G = SS.game, b = G.mode === 'menu' ? null : upKing(), show = b ? (b.brain ? b.brain.show : feats(b, Math.max(0, Math.floor(((G.wave || 1) - 1) / 5)))) : -1;
    if (show < 0) { night(false, dt); moodId = -1; return; }
    const ph = worn(b), s = b.s;
    if (b.id !== moodId) { moodId = b.id; moodPh = 0; if (!b.brain) b.kingPlate = b.armor; }
    /* every phase takes a layer of plate off him */
    b.armor = Math.max(1, (b.brain ? b.brain.armor : b.kingPlate) - ph);
    if (!b.brain) { s.rage = ph > 0; if (s.open !== undefined) { s.openBy = 'brain'; s.open = s.mode === 'dazed' || s.mode === 'stagger' ? 1 : 0; } }
    s.broken = show >= PLATE && ph > 0 ? 1 : 0;
    if (ph > moodPh && G.mode === 'play') {
      if (ph === 1 && show >= PLATE) {
        shoulder(b);
        if (SS.fx.scrap) SS.fx.scrap(at.x, at.y, at.z, 34, 0x4a4f5c, 9, 0.42);
        if (SS.fx.sparks) SS.fx.sparks(at.x, at.y, at.z, 40, 0xffc060, 11, 0.6);
        snd('boss_stagger', 0.8);
        if (show < DARK && SS.hud && SS.hud.toast) SS.hud.toast('His shoulder plate is off. He is faster', 2.6);
      }
      if (ph === 2 && show >= RAGE && SS.hud && SS.hud.toast) SS.hud.toast('RAGE RUN: keep stepping aside', 2.8);
    }
    moodPh = ph;
    night(show >= DARK && (ph === 1 || (ph === 2 && show > RAGE)), dt);
    s.dark = NIGHT.k;
    /* his furnace is the only lamp left: the effects' own spare light (no new light, no new shader), carried in his chest */
    if (NIGHT.k > 0.2 && SS.fx.flash) {
      const a = spec(b) && spec(b).anchors && spec(b).anchors.core, sin = Math.sin(b.yaw), cos = Math.cos(b.yaw), z = (a ? a[2] : 1.8) + 0.9;
      SS.fx.flash(b.x + (a ? a[0] : 0) * cos + z * sin, b.y + (a ? a[1] : 2.7), b.z - (a ? a[0] : 0) * sin + z * cos, 0xff6a24, NIGHT.k * (2.1 + 0.35 * Math.sin(b.t * 9)), 0.25);
    }
  }
  /* the widest thing high up on him */
  function shoulder(b) {
    let h = null;
    for (const q of b.def.hit) if (!q.crit && q.y > height(b) * 0.5 && (!h || Math.abs(q.x) > Math.abs(h.x))) h = q;
    const sin = Math.sin(b.yaw), cos = Math.cos(b.yaw), x = h ? h.x : 1.5, z = h ? h.z : 0;
    at.x = b.x + x * cos + z * sin; at.y = b.y + (h ? h.y + 0.4 : 4); at.z = b.z - x * sin + z * cos;
  }
  if (W && W.update) {
    const tick = W.update;
    W.update = function (dt) { tick.apply(this, arguments); mood(dt); };
  }

  /* ---------- solid to the eye ---------- */
  /* The player's collision knows only the yard, so the King could walk his plates over the camera. His footprint at eye
     height is a set of circles: every hit sphere cut at that height, his trunk, and hind legs if this body has them. */
  const GAP = 0.6, EYE = 1.62, SEEN = 7;             /* SEEN: from here he fits in the view */
  const cut = [];
  for (let i = 0; i < 16; i++) cut.push({ x: 0, z: 0, r: 0 });
  let cuts = 0;
  function put(b, sin, cos, lx, lz, r) {
    if (cuts >= cut.length) return;
    const c = cut[cuts++];
    c.x = b.x + lx * cos + lz * sin; c.z = b.z - lx * sin + lz * cos; c.r = r;
  }
  function slice(b, ey, gap) {
    const sin = Math.sin(b.yaw), cos = Math.cos(b.yaw), up = ey - b.y;
    cuts = 0;
    for (const h of b.def.hit) {
      const R = h.r + gap, dy = h.y - up;
      if (Math.abs(dy) < R) put(b, sin, cos, h.x, h.z, Math.sqrt(R * R - dy * dy));
    }
    if (up > -1 && up < height(b) * 0.82) put(b, sin, cos, 0, 0, b.r + gap);
    if (up > -1 && up < 3.4 && b.model && b.model.parts && b.model.parts.thigh2) {          /* a body on four legs */ put(b, sin, cos, 2.4, -2.2, 0.5 + gap); put(b, sin, cos, -2.4, -2.2, 0.5 + gap); }
  }
  const inCut = (x, z) => { for (let i = 0; i < cuts; i++) { const c = cut[i], dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz < c.r * c.r - 1e-6) return true; } return false; };
  function within(b, x, y, z, gap) { slice(b, y, gap); return inCut(x, z); }
  /* how far along (ux, uz) until (x, z) is out of every circle */
  function exit(x, z, ux, uz) {
    let t = 0;
    for (let again = true, n = 0; again && n < 12; n++) {
      again = false;
      for (let i = 0; i < cuts; i++) {
        const c = cut[i], dx = x + ux * t - c.x, dz = z + uz * t - c.z, q = dx * dx + dz * dz - c.r * c.r;
        if (q >= -1e-6) continue;
        const along = dx * ux + dz * uz;
        t += -along + Math.sqrt(along * along - q) + 0.01; again = true;
      }
    }
    return t;
  }
  /* may the player be moved from here to t metres along (ux, uz)? never into or through a wall, never into the sludge */
  const foot = { x: 0, y: 0, z: 0, vy: 0 };
  function room(p, ux, uz, t) {
    const step = p.y + 0.5;
    for (let s = 0.5; s < t; s += 0.5) if (W.heightAt(p.x + ux * s, p.z + uz * s) > step) return false;
    foot.x = p.x + ux * t; foot.y = p.y; foot.z = p.z + uz * t; foot.vy = 0;
    const x = foot.x, z = foot.z;
    if (W.hazardAt && W.hazardAt(x, z)) return false;
    W.resolveCircle(foot, p.r, step);
    return hypot(foot.x - x, foot.z - z) < 0.02;
  }
  const isMe = (ctx, q) => !(ctx.targets && ctx.targets.length) || !SS.net || q.id === SS.net.myId;
  const RAYS = 32;
  function keepOut(b, gap) {
    const p = SS.game.p, ey = p.y + p.eyeH;
    slice(b, ey, gap);
    if (!inCut(p.x, p.z)) return;
    let best = 1e9, bx = 0, bz = 0, back = 1e9, kx = 0, kz = 0;
    const a0 = Math.atan2(p.x - b.x, p.z - b.z);                    /* the first ray points straight away from him */
    for (let i = 0; i < RAYS; i++) {
      const a = a0 + (i & 1 ? -1 : 1) * ((i + 1) >> 1) * 2 * Math.PI / RAYS, ux = Math.sin(a), uz = Math.cos(a), t = exit(p.x, p.z, ux, uz);
      if (t < best && room(p, ux, uz, t)) { best = t; bx = ux; bz = uz; }
      if (t < back && W.heightAt(b.x - ux * t, b.z - uz * t) <= Math.max(N_.climb, b.y + 0.5)) { back = t; kx = ux; kz = uz; }
    }
    if (best > (gap > 1 ? 3 : 1.2) && back < best - 0.3) {             /* your back is to a wall: he is the one who gives way */
      b.x -= kx * back; b.z -= kz * back;
      if (b.group) { b.group.position.x = b.x; b.group.position.z = b.z; }
      if (b.shadow) { b.shadow.position.x = b.x; b.shadow.position.z = b.z; }
      return;
    }
    if (best > 1e8) return;
    p.x += bx * best; p.z += bz * best;
    const into = p.vx * bx + p.vz * bz;                             /* and no speed left that carries you back in */
    if (into < 0 && !p.mantling) { p.vx -= bx * into; p.vz -= bz * into; }
  }
  /* a charge that lands: off your feet and away in front of him, down whichever way is open */
  function fling(b, dx, dz) {
    const p = SS.game.p;
    if (!p || p.mantling || p.hp <= 0) return;
    let ux = p.x - b.x, uz = p.z - b.z, l = hypot(ux, uz) || 1;
    ux = ux / l + dx; uz = uz / l + dz; l = hypot(ux, uz) || 1;
    const a0 = Math.atan2(ux / l, uz / l);
    let a = a0, far = -1;
    for (let i = 0; i < 7; i++) {
      const w = a0 + (i & 1 ? -1 : 1) * ((i + 1) >> 1) * 0.35;
      let r = 0;
      while (r < 6 && room(p, Math.sin(w), Math.cos(w), r + 1)) r++;
      if (r > far) { far = r; a = w; }
      if (far >= 6) break;
    }
    if (p.sliding) { p.sliding = false; SS.emit('slide', false); }
    p.vx = Math.sin(a) * 15; p.vz = Math.cos(a) * 15; p.vy = Math.max(p.vy, 9); p.grounded = false;
  }
  const upKing = () => { for (const b of B.list) if (b.type === 'boss' && !b.dead && b.brain !== null && b.def) return b; return null; };
  function solid(name) {
    const tick = B[name];
    if (!tick) return;
    B[name] = function () {
      const playing = SS.game.mode === 'play';
      const out = tick.apply(this, arguments);
      if (playing) {
        const b = upKing();
        /* the blow that ends the run, and the tick a charge lands: a longer way out, so the picture that stays is of him */
        if (b) keepOut(b, SS.game.mode !== 'play' || (b.brain && b.brain.landed && b.brain.at === 0) ? 2.2 : GAP);
      }
      return out;
    };
  }
  if (B) { solid('update'); solid('mirror'); }
  /* a guest is hit by message, on his own screen: thrown there */
  SS.on('hurt', () => {
    if (!SS.net || !SS.net.guest || !SS.net.guest()) return;
    const b = upKing(), p = SS.game.p;
    if (b && b.s.mode === 'charge' && hypot(p.x - b.x, p.z - b.z) < b.r + 3) fling(b, Math.sin(b.yaw), Math.cos(b.yaw));
  });

  /* The death view (game.js) rises to 9 m beside you, on a side that depends on where you were looking: straight through him
     half the time. Near him it goes the other way, stays out of his body and looks at the two of you. */
  const lens = { x: 0, y: 0, z: 0 };
  function deathView() {
    const G = SS.game, view = G.deathCam;
    if (!view || view.king) return;
    G.deathCam = function (dt) {
      const p = G.p, b = upKing(), cam = W.camera, near = b && hypot(b.x - p.x, b.z - p.z) < 14;
      if (near && G.ctx.attack) {                                   /* its first tick: it reads the yaw to choose its side */
        const yaw = p.yaw, a0 = Math.atan2(p.z - b.z, p.x - b.x);
        let a = a0;
        for (const w of [0, 0.5, -0.5, 1, -1]) if (W.los(p.x, p.y + p.eyeH, p.z, p.x + Math.cos(a0 + w) * 9, 10.5, p.z + Math.sin(a0 + w) * 9)) { a = a0 + w; break; }
        p.yaw = a - Math.PI / 2;
        view.apply(this, arguments);
        p.yaw = yaw;
      } else view.apply(this, arguments);
      if (!near || b.dead) return;
      const c = cam.position, sin = Math.sin(b.yaw), cos = Math.cos(b.yaw);
      for (let n = 0; n < 3; n++) for (const h of b.def.hit) {
        lens.x = b.x + h.x * cos + h.z * sin; lens.y = b.y + h.y; lens.z = b.z - h.x * sin + h.z * cos;
        const dx = c.x - lens.x, dy = c.y - lens.y, dz = c.z - lens.z, d = hypot(dx, dy, dz) || 0.01, R = h.r + GAP + 0.3;
        if (d < R) { const q = R / d; c.set(lens.x + dx * q, lens.y + dy * q, lens.z + dz * q); }
      }
      cam.lookAt(p.x + (b.x - p.x) * 0.6, 2.4, p.z + (b.z - p.z) * 0.6);
    };
    G.deathCam.king = true;
  }

  K.lobs = lobs;                               /* test hook: the lobbed shells in flight (on, tx, tz, t, T) */
  K.reset = function () {
    for (const q of shells) q.on = false;
    for (const id in mercy) delete mercy[id];
    clock = 0; dreadAt = 0; moodId = -1; NIGHT.on = false; night(false, 9); flowKey = -1; noiseT = -9;
    for (const n in said) delete said[n];
    tune();
    hideMarks(); clearLobs();
  };
  tune();
  SS.on('start', () => { build(); halos(); deathView(); K.reset(); });
})();
