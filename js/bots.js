'use strict';
/* Scrap Storm: the robots (bodies, group behaviour, their shots) and the pickups they drop. Owned by the "bots" package.
   Every number a designer tunes comes from SS.balance (health, armour, damage, tiers); looks come from the kit models
   'bot:<type>' when they are registered, else from the built-in boxes. The boss's brain is js/king.js (SS.king). */
(function () {
  const SS = window.SS, W = SS.world, F = SS.fx, A = SS.audio, G = SS.game;
  const B = SS.bots = { list: [], shots: [], rings: [], dying: [], boss: null, ghosts: 0, lost: 0 };
  const P = SS.pickups = { list: [] };
  const BAL = () => SS.balance;
  const bal = (path, d) => (SS.bal ? SS.bal(path, d) : d);
  const rand = SS.rand, clamp = SS.clamp;
  let scene, GEO, MAT, shotGeo, arcGeo, trailGeo, nextId = 1, squadStamp = 0, squadOpen = false;
  let clock = 0, lastStart = -9, attackers = 0, nFoes = 1;
  const tmp = { x: 0, z: 0 }, mz = { x: 0, y: 0, z: 0 };
  const GRAV = 22;
  /* how well shots lead a runner: the difficulty's own lead, and what the late waves add (0 on Chill until wave 5) */
  const leadOf = () => FA.leadOf;

  /* FAIRNESS (bots.fair.<difficulty>.<key>): survival depends on moving.
     tokens = robots that may be attacking at the same instant (+1 from wave bots.fair.lateWave);  gap = seconds between two attacks starting;
     recover = cooldown after an attack x;  windup = warning time x;  shot = projectile speed x;  aim = random aim error in radians against
     a player at bots.fair.aimSpeed m/s (none against one who stands);  lead = how much of the difficulty's shot lead is used */
  const FAIR = {
    chill:  { tokens: 1, gap: 1.25, recover: 1.8,  windup: 1.35, shot: 0.6,  aim: 0.16, lead: 0 },
    normal: { tokens: 2, gap: 0.6,  recover: 1.35, windup: 1.15, shot: 0.72, aim: 0.12, lead: 0.5 },
    hard:   { tokens: 3, gap: 0.3,  recover: 1,    windup: 1,    shot: 0.95, aim: 0.05, lead: 1 }
  };
  /* PRESSURE GROWS WITH THE WAVE, on every difficulty: each number above slides in a straight line to the one here (bots.fair.<d>.late.<key>)
     between wave bots.fair.ramp.from and bots.fair.ramp.to. Up to `from` the game is exactly as gentle as the row above.
     leadOf = the least shot lead at the end of the ramp;  camp = how much of the camper rules below holds before the ramp begins;
     pad = extra attackers while their target stands on the hold pad */
  const LATE = {
    chill:  { tokens: 3, gap: 0.75, recover: 1.35, windup: 1.15, shot: 0.75, aim: 0.09, lead: 0.5, leadOf: 0.35, camp: 0,  pad: 2 },
    normal: { tokens: 5, gap: 0.4,  recover: 1.1,   windup: 1,    shot: 0.85, aim: 0.06, lead: 0.8, leadOf: 0.5, camp: 0.35, pad: 1 },
    hard:   { tokens: 9, gap: 0.2,  recover: 0.85, windup: 0.9,  shot: 1.05, aim: 0.03, lead: 1,   leadOf: 0.8, camp: 0.6, pad: 2 }
  };
  /* worked out again only when the wave or the difficulty changes: read every tick by every robot */
  const FA = { wave: -1, diff: '', k: 0, more: 0, camp: 0, pad: 0, leadOf: 0, tokens: 1, gap: 1, recover: 1, windup: 1, shot: 1, aim: 0, lead: 0 };
  function refreshFair() {
    if (FA.wave === G.wave && FA.diff === G.diff) return;
    FA.wave = G.wave; FA.diff = G.diff;
    const d = FAIR[G.diff] ? G.diff : 'normal', from = bal('bots.fair.ramp.from', 4), to = bal('bots.fair.ramp.to', 16);
    const k = FA.k = clamp(((G.wave || 1) - from) / Math.max(1, to - from), 0, 1);
    for (const key in FAIR.normal) { const a = bal('bots.fair.' + d + '.' + key, FAIR[d][key]); FA[key] = a + (bal('bots.fair.' + d + '.late.' + key, LATE[d][key]) - a) * k; }
    FA.tokens = Math.floor(FA.tokens + 1e-6);
    FA.leadOf = Math.max((BAL().diffs[G.diff] || BAL().diffs.normal).lead, bal('bots.fair.' + d + '.late.leadOf', LATE[d].leadOf) * k);
    const c = bal('bots.fair.' + d + '.camp', LATE[d].camp);
    FA.camp = c + (1 - c) * k;
    FA.pad = Math.round(bal('bots.fair.' + d + '.pad', LATE[d].pad) + k);
    FA.more = Math.floor(3 * k + 1e-6);
    FA.leash = bal('bots.camp.leash', 5.5); FA.after = bal('bots.camp.after', 3); FA.grow = bal('bots.camp.grow', 5);
  }
  const fair = (k) => FA[k];
  /* may one more attack start now?  `take` claims the token.  heat (0..1) = the target is camping, onPad = it stands on the hold pad */
  let heat = 0, onPad = false;
  const may = () => attackers < (FA.tokens + (onPad ? FA.pad : heat > 0.85 && FA.k > 0.3 ? 2 : heat > 0.5 ? 1 : 0)) * nFoes && clock - lastStart >= FA.gap * (1 - 0.35 * (onPad ? 1 : heat)) / nFoes;
  const take = () => { attackers++; lastStart = clock; };

  /* ---------- threats (contract 19.8): the HUD points an edge arrow at what is coming from off screen ----------
     threat(x, y, z, kind, seconds) goes out as each wind-up that can hurt THIS player begins; kind is 'shot' | 'dive' | 'charge' |
     'leap' | 'slam', and `seconds` is the wind-up plus the flight, the earliest the blow can land. */
  const WARN = { crouch: 'leap', bite: 'leap', orb: 'shot', aim: 'shot', volley: 'shot', cannon: 'shot', divetell: 'dive', rear: 'charge', charge: 'charge', slam: 'slam', sweep: 'slam', stomp: 'slam', quake: 'slam' };
  function threat(b, kind, seconds) { SS.emit('threat', b.x, b.fly ? b.y : b.y + b.def.mid, b.z, kind, seconds); }
  function warnOf(b, T, d, ctx) {
    const boss = b.type === 'boss' && b.brain, m = boss ? b.brain.act : b.mode;
    if (m === b.warned) return;
    b.warned = m;
    const kind = WARN[m];
    if (!kind || !ctx.attack) return;
    /* in a shared game: only what is aimed at this player, or a ground blow close enough to catch them too */
    const p = G.p, shared = ctx.targets && ctx.targets.length > 1;
    if (shared && T.id !== (SS.net && SS.net.myId) && !(kind === 'slam' && p && Math.hypot(p.x - b.x, p.z - b.z) < 12)) return;
    let s = boss ? b.brain.dur : b.dur;
    if (m === 'crouch') s += clamp(d / 12, 0.34, 0.65);
    else if (m === 'divetell') s += d / 17;
    else if (m === 'orb' || m === 'aim' || m === 'volley') s += d / ((m === 'orb' ? bal('bots.zapper.orbSpeed', 15) : m === 'aim' ? 22 : 13) * (ctx.shotMul || 1) * fair('shot') * (1 + flakGain(b, T)));
    else if (m === 'rear') s += Math.max(0, d - b.r - 0.75) / RUSH;
    else if (m === 'cannon') s += 0.6;
    threat(b, kind, s);
  }
  /* a guest has only the host's poses: a wind-up by a robot that faces this player is taken as meant for them */
  const GUEST = { bite: ['leap', 0.5], crouch: ['leap', 0.8], orb: ['shot', 1.1], aim: ['shot', 0.8], volley: ['shot', 1], cannon: ['shot', 1.6], dive: ['dive', 1], charge: ['charge', 1.1], slam: ['slam', 0.9], sweep: ['slam', 0.9] };
  function guestWarn(b) {
    const m = b.s.mode, p = G.p;
    if (m === b.warned) return;
    b.warned = m;
    const g = GUEST[m];
    if (!g || !p) return;
    const d = Math.hypot(p.x - b.x, p.z - b.z);
    if (d < 30 && (g[0] === 'slam' ? d < 12 : Math.abs(SS.angDiff(Math.atan2(p.x - b.x, p.z - b.z), b.yaw)) < 0.6)) threat(b, g[0], g[1]);
  }

  /* ---------- nobody arrives in a player's lap or pops up before their eyes ----------
     A robot that walks or flies into a running game starts at least bots.spawn.near (12 m) from every player, and at least
     bots.spawn.seen (25 m) from one who is looking that way. A spot that breaks this is swapped for the nearest free one that does not. */
  const eyes = [];
  function watchers() {
    eyes.length = 0;
    if (G.p) eyes.push(G.p);
    const N = SS.net;
    if (N && N.active && N.mates) for (const m of N.mates) if (m.alive !== false) eyes.push(m);
    return eyes;
  }
  function spawnOk(x, z, cone) {
    const near = bal('bots.spawn.near', 12), far = bal('bots.spawn.seen', 25), c = W.camera;
    /* half the width of the view, and a little over */
    const half = c && c.fov ? Math.min(1.45, Math.atan(Math.tan(c.fov * Math.PI / 360) * (c.aspect || 1.78)) + 0.08) : 1.02;
    for (const w of eyes) {
      const dx = x - w.x, dz = z - w.z, d = Math.hypot(dx, dz);
      if (d < near) return false;
      if (cone && d < far && -Math.sin(w.yaw || 0) * dx - Math.cos(w.yaw || 0) * dz > d * Math.cos(half)) return false;
    }
    return true;
  }
  const probe = { x: 0, z: 0 }, fairAt = { x: 0, z: 0 };
  /* null = (x, z) will do as it is. No dice are thrown here: the game's random sequence is left alone. */
  function fairSpot(x, z, r, n) {
    watchers();
    if (spawnOk(x, z, true)) return null;
    const ox = Math.sin(n * 2.4) * 0.9, oz = Math.cos(n * 2.4) * 0.9;      /* so that two sent to one square do not stand in each other */
    for (let pass = 0; pass < 2; pass++) {                                   /* boxed in: the distance alone */
      let bd = 1e9;
      for (const f of W.freeCells || []) {
        const cx = f.x + ox, cz = f.z + oz, dd = (cx - x) * (cx - x) + (cz - z) * (cz - z);
        if (dd >= bd || !spawnOk(cx, cz, !pass)) continue;
        probe.x = cx; probe.z = cz; W.resolveCircle(probe, r, 0.3);
        if (Math.abs(probe.x - cx) + Math.abs(probe.z - cz) > 0.05 || W.heightAt(cx, cz) > 0.1 || W.hazardAt(cx, cz)) continue;
        bd = dd; fairAt.x = cx; fairAt.z = cz;
      }
      if (bd < 1e9) return fairAt;
    }
    return null;
  }
  B.spawnOk = (x, z) => { watchers(); return spawnOk(x, z, true); };         /* test hook */

  /* one that has left the yard, or is falling for ever, would hold the wave open: after 2 s it is taken out and counted as a kill */
  function lost(b, dt) {
    const out = !(Math.abs(b.x) <= W.HALF + 1 && Math.abs(b.z) <= W.HALF + 1 && b.y > -6 && b.y < 90);      /* NaN is out too */
    b.outT = out ? (b.outT || 0) + dt : 0;
    if (b.outT < bal('bots.lostAfter', 2)) return false;
    if (!isFinite(b.x + b.y + b.z)) b.x = b.y = b.z = 0;
    b.dead = true; putBody(b); B.lost++;
    if (B.onKill) B.onKill(b);
    return true;
  }

  /* the first moments of a wave are free: nothing can hurt while the banner is up */
  if (SS.on) SS.on('wave', () => { const p = G.p; if (p) p.safeT = Math.max(p.safeT || 0, bal('bots.grace', 1.5)); });

  /* ---------- colour-safe cues (settings.colorSafe): a shape and a blink, not only a hue ---------- */
  const colorSafe = () => !!(SS.settings && SS.settings.colorSafe);
  let warnMap = null, weakMat = null;
  const marked = [];                      /* bodies that own a mark: one taken out of the scene by someone else loses it too */
  function drawTex(draw) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    draw(c.getContext('2d'));
    const keep = Math.random; Math.random = buildRandom;
    try { return new THREE.CanvasTexture(c); } finally { Math.random = keep; }
  }
  const warnTex = () => warnMap || (warnMap = drawTex((g) => {             /* a warning triangle with a bar in it */
    g.strokeStyle = '#fff'; g.lineWidth = 7; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(32, 5); g.lineTo(60, 56); g.lineTo(4, 56); g.closePath(); g.stroke();
    g.fillStyle = '#fff'; g.fillRect(28, 23, 8, 18); g.fillRect(28, 45, 8, 7);
  }));
  function weakSprite() {                                                  /* a white diamond with a dark edge: "shoot here" */
    if (!weakMat) {
      const map = drawTex((g) => {
        const d = (w, col) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(32, 8); g.lineTo(56, 32); g.lineTo(32, 56); g.lineTo(8, 32); g.closePath(); g.stroke(); };
        d(14, '#000'); d(6, '#fff');
      });
      weakMat = new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false });
    }
    return new THREE.Sprite(weakMat);
  }
  function weakMark(b, on) {
    let m = b.body3.weak;
    const h = on && b.spawnT <= 0 && !b.dead ? b.def.hit.find((q) => q.crit) : null;
    if (!h) { if (m) m.visible = false; return; }
    if (!m) { m = b.body3.weak = weakSprite(); marked.push(b.body3); }
    if (!m.parent) scene.add(m);
    local(b, h.x, h.y, h.z, mz);
    const c = W.camera, dx = c.position.x - mz.x, dy = c.position.y - mz.y, dz = c.position.z - mz.z, d = Math.hypot(dx, dy, dz) || 1;
    const k = Math.min(0.9, (h.r + 0.08) / d);                              /* on the near side of the body, never through a wall */
    m.position.set(mz.x + dx * k, mz.y + dy * k, mz.z + dz * k);
    m.scale.setScalar(clamp(h.r * 1.1, 0.2, Math.max(0.2, capAt(d, 0.06))));
    m.visible = d > 1.2 && d < 40;
  }

  function part(g, mat, sx, sy, sz, x, y, z) {
    const m = new THREE.Mesh(GEO, mat);
    m.scale.set(sx, sy, sz); m.position.set(x, y, z); m.userData.m = mat;
    g.add(m);
    return m;
  }

  /* Fallback bodies: a few boxes each. Local +Z is the front. `plates` is the armour that shows on tier 1 and 2. */
  const BUILD = {
    scuttler(g, b) {
      b.body = part(g, MAT.red, 1.1, 0.55, 1.3, 0, 0.62, 0);
      part(g, MAT.dark, 0.7, 0.25, 0.8, 0, 1.0, -0.1);
      part(g, MAT.eyeY, 0.5, 0.3, 0.12, 0, 0.68, 0.68);
      part(g, MAT.steel, 0.9, 0.14, 0.3, 0, 0.36, 0.72);
      b.wheels = [part(g, MAT.dark, 0.22, 0.62, 0.62, 0.66, 0.31, 0.25), part(g, MAT.dark, 0.22, 0.62, 0.62, -0.66, 0.31, 0.25),
        part(g, MAT.dark, 0.2, 0.5, 0.5, 0.62, 0.25, -0.45), part(g, MAT.dark, 0.2, 0.5, 0.5, -0.62, 0.25, -0.45)];
      part(g, MAT.steel, 0.06, 0.5, 0.06, 0.3, 1.3, -0.3);
      part(g, MAT.eyeY, 0.14, 0.14, 0.14, 0.3, 1.58, -0.3);
      part(b.plates, MAT.plate, 1.26, 0.16, 0.7, 0, 0.95, 0.2); part(b.plates, MAT.plate, 0.12, 0.42, 1.1, 0.62, 0.72, 0); part(b.plates, MAT.plate, 0.12, 0.42, 1.1, -0.62, 0.72, 0);
    },
    zapper(g, b) {
      b.legs = [part(g, MAT.dark, 0.26, 0.9, 0.3, 0.28, 0.45, 0), part(g, MAT.dark, 0.26, 0.9, 0.3, -0.28, 0.45, 0)];
      part(g, MAT.gun, 0.8, 0.25, 0.5, 0, 0.95, 0);
      part(g, MAT.purple, 0.95, 0.95, 0.65, 0, 1.5, 0);
      part(g, MAT.eyeP, 0.3, 0.3, 0.08, 0, 1.55, 0.35);
      part(g, MAT.white, 0.62, 0.5, 0.6, 0, 2.25, 0);
      part(g, MAT.eyeP, 0.5, 0.16, 0.1, 0, 2.28, 0.31);
      part(g, MAT.gun, 0.26, 0.26, 1.0, 0.66, 1.55, 0.3);
      part(g, MAT.eyeP, 0.18, 0.18, 0.1, 0.66, 1.55, 0.84);
      part(g, MAT.gun, 0.22, 0.8, 0.22, -0.62, 1.35, 0);
      part(b.plates, MAT.plate, 1.08, 0.5, 0.12, 0, 1.3, 0.4); part(b.plates, MAT.plate, 0.34, 0.16, 0.72, 0.58, 2.0, 0); part(b.plates, MAT.plate, 0.34, 0.16, 0.72, -0.58, 2.0, 0);
    },
    drone(g, b) {
      part(g, MAT.white, 1.0, 0.32, 1.0, 0, 0, 0);
      part(g, MAT.dark, 0.6, 0.3, 0.6, 0, -0.28, 0);
      part(g, MAT.eyeC, 0.34, 0.22, 0.12, 0, -0.28, 0.34);
      part(g, MAT.red, 0.12, 0.2, 0.7, 0.56, 0, 0); part(g, MAT.red, 0.12, 0.2, 0.7, -0.56, 0, 0);
      b.rotor = new THREE.Group(); b.rotor.position.y = 0.24; g.add(b.rotor);
      part(b.rotor, MAT.dark, 1.8, 0.05, 0.16, 0, 0, 0); part(b.rotor, MAT.dark, 0.16, 0.05, 1.8, 0, 0, 0);
      part(b.plates, MAT.plate, 0.82, 0.1, 0.82, 0, 0.2, 0); part(b.plates, MAT.plate, 0.7, 0.34, 0.1, 0, -0.02, 0.54);
    },
    bruiser(g, b) {
      b.legs = [part(g, MAT.dark, 0.6, 1.0, 0.7, 0.55, 0.5, 0), part(g, MAT.dark, 0.6, 1.0, 0.7, -0.55, 0.5, 0)];
      part(g, MAT.steel, 2.0, 1.6, 1.5, 0, 1.8, 0);
      part(g, MAT.hazard, 1.4, 0.7, 0.1, 0, 1.9, 0.78);
      part(g, MAT.gun, 0.75, 0.55, 0.7, 0, 2.9, 0.1);
      part(g, MAT.eyeR, 0.55, 0.14, 0.1, 0, 2.92, 0.47);
      part(g, MAT.red, 0.7, 0.7, 0.9, 1.35, 2.3, 0); part(g, MAT.red, 0.7, 0.7, 0.9, -1.35, 2.3, 0);
      b.arms = [part(g, MAT.dark, 0.55, 1.3, 0.6, 1.4, 1.35, 0.15), part(g, MAT.dark, 0.55, 1.3, 0.6, -1.4, 1.35, 0.15)];
      part(g, MAT.gun, 0.3, 0.9, 0.3, 0.5, 2.9, -0.6); part(g, MAT.gun, 0.3, 0.9, 0.3, -0.5, 2.9, -0.6);
      part(b.plates, MAT.plate, 2.16, 0.55, 0.14, 0, 1.3, 0.82); part(b.plates, MAT.plate, 0.9, 0.2, 1.1, 1.35, 2.75, 0); part(b.plates, MAT.plate, 0.9, 0.2, 1.1, -1.35, 2.75, 0);
    },
    boss(g, b) {
      BUILD.bruiser(g, b);
      for (let i = -2; i <= 2; i++) part(g, MAT.gold, 0.14, 0.42 - Math.abs(i) * 0.08, 0.14, i * 0.17, 3.36 - Math.abs(i) * 0.04, 0.1);
      part(g, MAT.gold, 0.85, 0.12, 0.8, 0, 3.2, 0.1);
      part(g, MAT.eyeR, 0.5, 0.5, 0.12, 0, 1.9, 0.86);
      part(g, MAT.gold, 0.4, 0.4, 0.5, 1.35, 2.3, 0.6); part(g, MAT.gold, 0.4, 0.4, 0.5, -1.35, 2.3, 0.6);
    }
  };

  /* Looks, sizes and hit spheres of the fallback bodies (a kit model replaces them). Health, armour and damage: SS.balance.bots.
     hit: spheres in robot space, metres (y up, z forward); crit = the weak point. */
  const TYPES = B.TYPES = {
    scuttler: { r: 0.62, scale: 1, color: 0xff7a3d, tell: 0xffb020, scrap: [0xff5a36, 0x23263a, 0xfff06a], scrapN: 9, boom: 0.75, mid: 0.6, muzzle: [0, 0.68, 0.75], hit: [{ x: 0, y: 0.62, z: 0, r: 0.8 }] },
    zapper: { r: 0.6, scale: 1, color: 0xb07aff, tell: 0xff3d7f, scrap: [0x9b5cff, 0xe8f0ff, 0x23263a], scrapN: 12, boom: 0.95, mid: 1.4, muzzle: [0.66, 1.55, 0.95], hit: [{ x: 0, y: 1.2, z: 0, r: 0.74 }, { x: 0, y: 2.2, z: 0, r: 0.46, crit: true }] },
    drone: { r: 0.6, scale: 1, fly: true, color: 0x7fe9ff, tell: 0xff4a2a, scrap: [0xe8f0ff, 0x23263a, 0xff5a36], scrapN: 8, boom: 0.8, mid: 0, muzzle: [0, -0.3, 0.5], hit: [{ x: 0, y: -0.05, z: 0, r: 0.72 }, { x: 0, y: -0.3, z: 0.42, r: 0.24, crit: true }] },
    bruiser: { r: 0.72, scale: 0.6, color: 0xff7a2a, tell: 0xff5a1a, scrap: [0x3c3a42, 0xff7a2a, 0x23232b, 0xf0b429], scrapN: 14, boom: 1.05, mid: 1.3, muzzle: [0, 2.2, 0.9], hit: [{ x: 0, y: 1.2, z: 0, r: 0.75 }, { x: 0, y: 1.4, z: 0.5, r: 0.36, crit: true }] },
    boss: { r: 2.3, scale: 1.85, color: 0xffc21a, tell: 0xff2a2a, scrap: [0x7b8499, 0xf0b429, 0xff5a36, 0x23263a], scrapN: 60, boom: 3, mid: 3.3, muzzle: [1.35, 2.3, 0.95], hit: [{ x: 0, y: 3.24, z: 0, r: 2.3 }, { x: 0, y: 5.4, z: 0.37, r: 1.0, crit: true }] }
  };
  /* THE HENCHMAN (type key 'bruiser'): the Junk King's runner. Lean, fast, vicious, and thin: he annoys, he does not soak. His numbers are
     bots.henchman.<key>; the old slow brute's row, bots.bruiser, is no longer read. No tier or wave ever gives him more than one armour. */
  const RUSH = 16.5;
  const HENCH = { hp: 160, armor: 1, speed: 9.6, claw: 13, charge: 22, score: 200 };
  let henchRow = null, henchOf = null;
  function rowOf(type) {
    if (type !== 'bruiser') return BAL().bots[type];
    if (!henchRow || henchOf !== BAL()) { henchOf = BAL(); henchRow = {}; for (const k in HENCH) henchRow[k] = bal('bots.henchman.' + k, HENCH[k]); }
    return henchRow;
  }
  const NAMES = ['scuttler', 'drone', 'zapper', 'bruiser', 'boss'];
  const PREBUILD = { scuttler: 18, drone: 16, zapper: 10, bruiser: 5, boss: 1 };
  const POOL = {}, DEFS = {}, BROKEN = {};

  /* ---------- bodies: built once, pooled, reused ---------- */
  /* builds are done in idle time and must not touch the game's random sequence (three.js draws ids from Math.random) */
  let buildSeed = 12345;
  const buildRandom = () => (buildSeed = (buildSeed * 16807) % 2147483647) / 2147483647;
  function makeBody(type) {
    const keep = Math.random; Math.random = buildRandom;
    try {
      const body = buildBody(type);
      if (!WARM[type]) { WARM[type] = true; warmDraw(body); }
      return body;
    } finally { Math.random = keep; }
  }
  const WARM = {};
  let warmRT = null;
  /* draw a body once into a tiny off-screen target, so its shaders and buffers exist before it is first seen in play */
  function warmDraw(body) {
    const R = W.renderer, cam = W.camera;
    if (!R || !cam || !scene) return;
    try {
      const objs = [body.group, body.tell], was = [];
      body.tell.visible = true; body.tell.position.set(0, 1, 0);
      for (const o of objs) { scene.add(o); o.traverse((c) => { was.push(c, c.frustumCulled); c.frustumCulled = false; }); }
      warmRT = warmRT || new THREE.WebGLRenderTarget(4, 4);
      const old = R.getRenderTarget();
      R.setRenderTarget(warmRT); R.render(scene, cam);
      if (body.rig) { setFar(body, true); R.render(scene, cam); setFar(body, false); }
      R.setRenderTarget(old);
      for (let i = 0; i < was.length; i += 2) was[i].frustumCulled = was[i + 1];
      for (const o of objs) scene.remove(o);
      body.tell.visible = false;
    } catch (e) { /* drawn at first sight instead */ }
  }
  const QUEUE = [], DROPS = '$drops';
  function pump() {
    const type = QUEUE.shift();
    if (type === undefined) return;
    if (type === DROPS) P.warm();
    else if (POOL[type].length < PREBUILD[type]) POOL[type].push(makeBody(type));
    later();
  }
  function later() {
    if (!QUEUE.length) return;
    if (window.requestIdleCallback) window.requestIdleCallback(pump, { timeout: 500 }); else setTimeout(pump, 30);
  }
  /* ---------- what a robot costs to draw ----------
     A kit model is 10 to 24 meshes. They stay where they are (the model's own code moves, hides, tints and lights them), but on a layer no
     camera looks at; what is drawn is ONE skinned mesh per kind of material, each vertex bound rigidly to the mesh it came from. Every frame
     the robot is on screen, the skeleton copies each source mesh's place, visibility, colour and glow. Same picture, 2 to 4 draw calls.
     The far level is the same vertices with a shorter index list: points closer than bots.lod.cell are welded per piece, which is under a
     pixel where it is used. The Junk King is left as he is. */
  const RIG_N = 32, HIDDEN = 31, RIGS = {};
  const RIG_DECL = 'uniform vec4 botTint[' + RIG_N + '];\nuniform vec3 botEmi[' + RIG_N + '];\nvarying vec4 vBotTint;\nvarying vec3 vBotEmi;\n';
  function weld(geo, range, cell) {
    const pos = geo.attributes.position, nor = geo.attributes.normal, col = geo.attributes.color, seen = new Map(), out = [], id = [0, 0, 0];
    for (let i = range[0]; i < range[1]; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = i + k;
          let key = Math.round(pos.getX(v) / cell) + ',' + Math.round(pos.getY(v) / cell) + ',' + Math.round(pos.getZ(v) / cell);
          if (nor) { const x = nor.getX(v), y = nor.getY(v), z = nor.getZ(v), ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z); key += ax >= ay && ax >= az ? (x > 0 ? 'a' : 'b') : ay >= az ? (y > 0 ? 'c' : 'd') : (z > 0 ? 'e' : 'f'); }
          if (col) key += Math.round(col.getX(v) * 31) + '.' + Math.round(col.getY(v) * 31) + '.' + Math.round(col.getZ(v) * 31);
          let r = seen.get(key);
          if (r === undefined) seen.set(key, r = v);
          id[k] = r;
        }
        if (id[0] !== id[1] && id[1] !== id[2] && id[0] !== id[2]) out.push(id[0], id[1], id[2]);
    }
    return out;
  }
  /* the merged vertices of one group of meshes, made once per type and worn by every robot of it. `pieces[0]` are the triangles of
     each source mesh, `pieces[1]` the same welded: an index is put together from the pieces that are showing, so a hidden part (the
     armour of a plain robot, an unlit arc) costs no triangles */
  function mergeGeo(list, bones, sphere) {
    const src = list.map((m) => (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry));
    const names = Object.keys(src[0].attributes), base = new THREE.BufferGeometry(), part = [];
    let n = 0;
    for (const g of src) { part.push([n, n + g.attributes.position.count]); n += g.attributes.position.count; }
    for (const name of names) {
      const size = src[0].attributes[name].itemSize, a = new Float32Array(n * size);
      for (let i = 0; i < src.length; i++) a.set(src[i].attributes[name].array.subarray(0, (part[i][1] - part[i][0]) * size), part[i][0] * size);
      base.setAttribute(name, new THREE.BufferAttribute(a, size));
    }
    const si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4);
    for (let i = 0; i < src.length; i++) for (let v = part[i][0]; v < part[i][1]; v++) { si[v * 4] = bones[i]; sw[v * 4] = 1; }
    base.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    base.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    const whole = part.map(([from, to]) => { const a = []; for (let v = from; v < to; v++) a.push(v); return a; });
    const cell = bal('bots.lod.cell', 0.045), welded = part.map((p) => weld(base, p, cell));
    return { base, sphere, bones, pieces: [whole, welded], made: [new Map(), new Map()] };
  }
  /* the geometry for one level with the pieces named in `mask` (bit = bone) */
  function variant(m, far, mask) {
    let own = 0;
    for (let i = 0; i < m.bones.length; i++) own |= mask & (1 << m.bones[i]);
    let geo = m.made[far].get(own);
    if (geo) return geo;
    const index = [];
    for (let i = 0; i < m.bones.length; i++) if (own & (1 << m.bones[i])) { const p = m.pieces[far][i]; for (let k = 0; k < p.length; k++) index.push(p[k]); }
    const keep = Math.random; Math.random = buildRandom;          /* three.js draws ids from it: not the game's sequence */
    try { geo = new THREE.BufferGeometry(); } finally { Math.random = keep; }
    for (const name in m.base.attributes) geo.setAttribute(name, m.base.attributes[name]);
    geo.setIndex(index);
    geo.boundingSphere = m.sphere;
    m.made[far].set(own, geo);
    return geo;
  }
  function rigMaterial(src, tint, emi) {
    const m = src.clone(), base = m.onBeforeCompile, kit = base !== THREE.Material.prototype.onBeforeCompile;
    m.skinning = true; m.color.setRGB(1, 1, 1); m.opacity = 1;
    if (m.emissive) m.emissive.setRGB(0, 0, 0);
    if (src.envMap) m.envMap = src.envMap;
    m.onBeforeCompile = function (shader, renderer) {
      base.call(this, shader, renderer);
      shader.uniforms.botTint = { value: tint }; shader.uniforms.botEmi = { value: emi };
      shader.vertexShader = RIG_DECL + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvBotTint = botTint[int(skinIndex.x + 0.5)];\nvBotEmi = botEmi[int(skinIndex.x + 0.5)];');
      shader.fragmentShader = 'varying vec4 vBotTint;\nvarying vec3 vBotEmi;\n' + shader.fragmentShader
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor *= vBotTint;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vBotEmi;');
    };
    m.customProgramCacheKey = () => (kit ? 'botrig-kit' : 'botrig');
    return m;
  }
  function rigBody(body) {
    const R = W.renderer;
    if (!R || !R.capabilities || !R.capabilities.floatVertexTextures) return;
    const root = body.group, sources = [], groups = [];
    root.updateMatrixWorld(true);
    body.model.group.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || sources.length >= RIG_N || Array.isArray(o.material)) return;
      const mt = o.material;
      if (!mt.color) return;                      /* a shader of its own: drawn as it is */
      const key = mt.type + '|' + (mt.map ? mt.map.uuid : '') + '|' + mt.transparent + mt.side + mt.blending + mt.depthWrite + '|' + Object.keys(o.geometry.attributes).join();
      let g = groups.find((q) => q.key === key);
      if (!g) groups.push(g = { key, list: [], bones: [] });
      g.list.push(o); g.bones.push(sources.length);
      sources.push(o);
    });
    if (!sources.length) return;
    let made = RIGS[body.type];
    if (!made) {
      const box = new THREE.Box3().setFromObject(body.model.group), c = box.getCenter(new THREE.Vector3());
      const sphere = new THREE.Sphere(c, box.getSize(new THREE.Vector3()).length() * 0.9 + 0.5);
      made = RIGS[body.type] = groups.map((g) => mergeGeo(g.list, g.bones, sphere));
    }
    const tint = new Float32Array(RIG_N * 4).fill(1), emi = new Float32Array(RIG_N * 3);
    const skel = new THREE.Skeleton(sources, sources.map(() => new THREE.Matrix4())), unit = new THREE.Matrix4();
    skel.update = function () {
      const out = this.boneMatrices;
      let mask = 0;
      for (let i = 0; i < sources.length; i++) {
        const s = sources[i], mt = s.material;
        let on = mt.visible, o = s;
        while (on && o && o !== root) { on = o.visible; o = o.parent; }
        if (on) { s.matrixWorld.toArray(out, i * 16); mask |= 1 << i; }
        const c = mt.color, e = mt.emissive, k = i * 4, j = i * 3;
        tint[k] = c.r; tint[k + 1] = c.g; tint[k + 2] = c.b; tint[k + 3] = mt.opacity;
        if (e) { const q = mt.emissiveIntensity; emi[j] = e.r * q; emi[j + 1] = e.g * q; emi[j + 2] = e.b * q; }
      }
      if (this.boneTexture) this.boneTexture.needsUpdate = true;
      /* (this runs before the renderer reads the geometry of the meshes that wear the skeleton) */
      const far = body.far ? 1 : 0;
      for (let i = 0; i < body.rig.length; i++) body.rig[i].geometry = variant(made[i], far, mask);
    };
    body.rig = groups.map((g, i) => {
      const mesh = new THREE.SkinnedMesh(variant(made[i], 0, -1), rigMaterial(g.list[0].material, tint, emi));
      mesh.name = 'rig'; mesh.userData.lod = made[i];
      root.add(mesh); mesh.bind(skel, unit);
      return mesh;
    });
    for (const s of sources) s.layers.set(HIDDEN);
  }
  function setFar(body, far) { body.far = far; }

  /* Which level each robot wears: far beyond 22 m, and beyond 15 m for all but the 12 nearest (never nearer, so nothing changes where it
     could be seen). A scope counts as walking closer. No more than 3 change in one frame. */
  const ranked = [];
  function lodUpdate() {
    const c = W.camera;
    if (!c) return;
    const zoom = Math.min(1, Math.tan((c.fov || 75) * Math.PI / 360) / 0.767);
    let n = 0;
    for (let i = 0; i < B.list.length; i++) {
      const b = B.list[i];
      if (b.dead || b.type === 'boss') continue;
      b.camD = Math.hypot(b.x - c.position.x, b.y - c.position.y, b.z - c.position.z) * zoom;
      let k = n++;
      while (k > 0 && ranked[k - 1].camD > b.camD) { ranked[k] = ranked[k - 1]; k--; }
      ranked[k] = b;
    }
    const at = bal('bots.lod.far', 22), crowd = bal('bots.lod.crowd', 15), full = bal('bots.lod.full', 12);
    let left = 3;
    for (let k = 0; k < n && left > 0; k++) {
      const b = ranked[k], was = !!b.body3.far;
      const far = was ? b.camD > at - 2 || (k >= full - 1 && b.camD > crowd) : b.camD > at || (k >= full && b.camD > crowd + 1);
      if (far !== was) { setFar(b.body3, far); left--; }
    }
  }

  /* every blob shadow in one draw call: body.shadow stays the thing that says where and whether */
  let blobs = null;
  const BLOBS = 64;
  function drawShadows() {
    if (!blobs) return;
    let n = 0;
    for (let k = 0; k < 2; k++) {
      const list = k ? B.dying : B.list;
      for (let i = 0; i < list.length && n < BLOBS; i++) {
        const s = list[i].shadow;
        if (!s.visible) continue;
        s.updateMatrix(); blobs.setMatrixAt(n++, s.matrix);
      }
    }
    blobs.count = n;
    blobs.instanceMatrix.needsUpdate = true;
  }

  /* the pose a body was built in: a body that died is put back into it before the next robot wears it */
  function keepRest(body) {
    const r = body.rest = [];
    body.group.traverse((o) => r.push({ o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(), v: o.visible }));
  }
  function restore(body) {
    for (const e of body.rest) { e.o.position.copy(e.p); e.o.quaternion.copy(e.q); e.o.scale.copy(e.s); e.o.visible = e.v; }
    body.used = false;
    if (body.far) setFar(body, false);
  }
  function buildBody(type) {
    const base = TYPES[type], body = { type, group: new THREE.Group(), model: null, plates: null };
    const id = 'bot:' + type;
    if (SS.kit && SS.kit.has(id) && !BROKEN[type]) {
      try {
        const m = SS.kit.build(id);
        if (m.spec.animate) m.spec.animate(m, animState(0), 1 / 60);
        body.model = m; body.group.add(m.group); body.heavy = m.group.getObjectByName('heavy') || null;
        if (type !== 'boss') { try { rigBody(body); } catch (e) { console.warn('bot rig ' + id + ' failed: ' + e.message); } }
      } catch (e) { BROKEN[type] = true; console.warn('bot model ' + id + ' failed, using boxes: ' + e.message); }
    }
    if (!body.model) {
      body.plates = new THREE.Group();
      const boxes = new THREE.Group();
      BUILD[type](boxes, body);
      boxes.add(body.plates); boxes.scale.setScalar(base.scale);
      body.group.add(boxes);
    }
    body.shadow = new THREE.Mesh(B.blobGeo, MAT.blob);
    body.shadow.rotation.x = -Math.PI / 2;
    /* the warning light: a glow that swells at the muzzle / eye while an attack winds up, whatever the body looks like */
    body.tell = new THREE.Sprite(new THREE.SpriteMaterial({ map: W.tex.glow, color: base.tell, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    body.tell.visible = false;
    if (type === 'scuttler') {
      body.glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: glintTex(), color: 0xfff6c8, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
      body.glint.visible = false;
    }
    keepRest(body);
    return body;
  }
  let glintMap = null;
  function glintTex() {                    /* a four-pointed star */
    if (glintMap) return glintMap;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.translate(32, 32);
    for (let i = 0; i < 4; i++) {
      const gr = g.createLinearGradient(0, 0, 31, 0);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(0, -4); g.lineTo(31, 0); g.lineTo(0, 4); g.fill();
      g.rotate(Math.PI / 2);
    }
    g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 6, 0, 6.3); g.fill();
    return (glintMap = new THREE.CanvasTexture(c));
  }
  function defFor(type, body) {
    const id = type + (body.model ? ':kit' : '');
    if (DEFS[id]) return DEFS[id];
    const d = Object.assign({}, TYPES[type]), row = rowOf(type);
    d.hp = row.hp; d.speed = row.speed; d.score = row.score;
    if (body.model) {
      const s = body.model.spec, an = s.anchors || {};
      d.scale = 1;
      if (s.hit && s.hit.length) d.hit = s.hit.map((h) => ({ x: h.x || 0, y: h.y || 0, z: h.z || 0, r: h.r, crit: !!h.crit }));
      if (s.radius) d.r = s.radius;
      if (s.mid !== undefined) d.mid = s.mid;
      if (an.muzzle) d.muzzle = an.muzzle;
    } else if (d.scale !== 1) d.muzzle = d.muzzle.map((v) => v * d.scale);
    return (DEFS[id] = d);
  }
  const animState = (seed) => ({ t: 0, move: 0, turn: 0, attack: 0, charge: 0, hit: 0, spawn: 1, rage: false, dying: 0, aim: 0, seed, mode: '', tier: 0 });
  function getBody(type) {
    const body = (POOL[type] && POOL[type].pop()) || makeBody(type);
    if (body.used) restore(body);
    return body;
  }
  function putBody(b) {
    if (b.removed) return;               /* once only: a body in the pool twice would be worn by two robots */
    b.removed = true;
    b.body3.used = true;
    scene.remove(b.body3.group); scene.remove(b.body3.tell);
    if (b.body3.glint) { b.body3.glint.visible = false; scene.remove(b.body3.glint); }
    if (b.body3.weak) scene.remove(b.body3.weak);
    (POOL[b.type] || (POOL[b.type] = [])).push(b.body3);
  }

  B.init = function (sc) {
    scene = sc;
    GEO = new THREE.BoxGeometry(1, 1, 1);
    shotGeo = new THREE.IcosahedronGeometry(1, 1);
    const L = (c) => new THREE.MeshLambertMaterial({ color: c }), E = (c) => new THREE.MeshBasicMaterial({ color: c });
    MAT = {
      dark: L(0x2a2d45), steel: L(0x8a93aa), red: L(0xff5a36), purple: L(0x9b5cff), white: L(0xe8f0ff), gun: L(0x565d7a), gold: L(0xf0b429),
      plate: L(0xb9c2d4), plate2: L(0x7a2320),
      hazard: new THREE.MeshLambertMaterial({ map: W.tex.hazard }),
      eyeY: E(0xfff06a), eyeP: E(0xff3d7f), eyeC: E(0x39e6ff), eyeR: E(0xff2a2a), flash: new THREE.MeshLambertMaterial({ color: 0xffb070, emissive: 0x3a2008 }),
      blob: new THREE.MeshBasicMaterial({ map: W.tex.blob, transparent: true, depthWrite: false })
    };
    B.blobGeo = new THREE.PlaneGeometry(1, 1);
    blobs = new THREE.InstancedMesh(B.blobGeo, MAT.blob, BLOBS);
    blobs.count = 0; blobs.frustumCulled = false; blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(blobs);
    arcGeo = makeArcs();
    trailGeo = new THREE.ConeGeometry(1, 1, 7, 1, true); trailGeo.translate(0, 0.5, 0); trailGeo.rotateX(-Math.PI / 2);   /* base at the shot, tip behind (-Z) */
    for (const type of NAMES) POOL[type] = [];
    for (let i = B.shots.length; i < 70; i++) B.shots.push(makeShot());
    for (let i = 0; i < 6; i++) B.rings.push({ on: false, x: 0, y: 0, z: 0, r: 0, max: 0, speed: 0, dmg: 0, hit: [] });
    P.init();
    /* one projectile drawn now, for its shaders; bodies: one of each first, then the copies, one per idle slice */
    const s0 = B.shots[0];
    s0.m.visible = true;
    P.stage(true);                             /* one drop of each kind is in the scene while it is compiled */
    try { if (W.renderer && W.camera) W.renderer.compile(scene, W.camera); } catch (e) { /* compiled at first draw instead */ }
    P.stage(false);
    s0.m.visible = false;
    QUEUE.length = 0;
    QUEUE.push(DROPS);                         /* and drawn once, first thing while the title screen idles */
    for (let n = 0; n < 20; n++) for (const type of NAMES) if (n < PREBUILD[type]) QUEUE.push(type);
    later();
  };

  const guest = () => !!(SS.net && SS.net.active && !SS.net.isHost);

  function rollTier(wave) {
    let p1 = 0, p2 = 0;
    for (const t of BAL().waves.tier) if (wave >= t.from) { if (t.tier === 1) p1 = t.chance; else p2 = t.chance; }
    const r = Math.random();
    return r < p2 ? 2 : r < p2 + p1 ? 1 : 0;
  }

  B.spawn = function (type, x, z, o) {
    const opt = o || {}, row = rowOf(type), waves = BAL().waves;
    /* (placed robots, the guest's mirror and the boss, who has an entrance of his own, stay where they are put) */
    if (G.mode === 'play' && type !== 'boss' && !opt.instant && !opt.id && !opt.exact) {
      const f = fairSpot(x, z, TYPES[type].r, nextId);
      if (f) { x = f.x; z = f.z; }
    }
    const body = getBody(type), def = defFor(type, body), wave = Math.max(1, G.wave || 1);
    let tier = opt.tier !== undefined ? opt.tier : (type === 'boss' || opt.instant || G.mode !== 'play') ? 0 : rollTier(wave);
    const thin = type === 'bruiser';
    if (thin && tier > 1 && opt.tier === undefined) tier = 1;      /* (a stage that asks for a Heavy one gets the look and the health, not the armour) */
    const T = BAL().tiers[tier] || BAL().tiers[0], diff = BAL().diffs[G.diff] || BAL().diffs.normal;
    if (!squadOpen) { squadStamp++; squadOpen = true; }
    const b = {
      id: opt.id || nextId++, type, def, body3: body, model: body.model, group: body.group, shadow: body.shadow,
      x, z, y: def.fly ? 3.4 : 0, vx: 0, vy: 0, vz: 0, yaw: Math.random() * 6.28, r: def.r, fly: !!def.fly, dead: false,
      tier, armor: thin ? Math.min(1, row.armor) : Math.min(3, row.armor + T.armor),
      hp: row.hp * T.hp * (thin ? Math.min(opt.hpMul || 1, bal('bots.henchman.hpMulCap', 1.8)) : opt.hpMul || 1) * (type === 'boss' ? diff.boss || 1 : 1),
      dmgMul: opt.dmgMul !== undefined ? opt.dmgMul : Math.min(waves.dmgCap, 1 + waves.dmgPerWave * (wave - 1)) * T.dmg,
      speed: row.speed * T.speed * rand(0.93, 1.07),
      t: Math.random() * 10, cd: rand(0.6, 1.8), cd2: rand(2.5, 4), mode: '', mt: 0, dur: 0, stun: 0, flash: 0, hitT: 0,
      spawnT: opt.instant ? 0 : 0.8, sees: false, losT: Math.random() * 0.2, strafe: Math.random() < 0.5 ? 1 : -1, strafeT: rand(1.5, 4),
      slot: rand(-1, 1), orbit: Math.random() * 6.28, seed: Math.random(), squad: squadStamp, burst: 0, burstT: 0, pat: 0,
      ax: 0, ay: 0, az: 0, struck: false, scatterT: 0, target: null, tid: null, invuln: 0, stagger: 0, staggered: 0, staggers: 0,
      braceT: 0, counter: 0, backT: 0, pulse: false, sy: Math.sin(0), cy: 1, lastArmored: false, shove: 0.1, coreNext: 0, s: null
    };
    /* while js/king.js is missing the stand-in boss has no stagger or opening weak points: thinner plate, so a run can get past him (as tough as the old one) */
    if (type === 'boss' && !(SS.king && SS.king.update)) { b.armor = bal('bots.standinBoss.armor', 0); b.hp *= bal('bots.standinBoss.hpMul', 0.21); }
    b.maxHp = b.hp;
    b.s = animState(b.seed); b.s.tier = tier; b.s.spawn = opt.instant ? 1 : 0;
    if (type === 'boss') { b.mode = opt.mode || ''; b.path = opt.path; b.level = opt.level; B.boss = b; }
    body.group.rotation.set(0, b.yaw, 0, def.fly ? 'XYZ' : 'YXZ');      /* (a ground robot's lean and rock are in its own frame) */
    body.group.scale.setScalar(opt.instant ? tierScale(b) : 0.01); body.group.visible = !!opt.instant;
    body.shadow.scale.setScalar(def.r * 3.2); body.shadow.visible = !!opt.instant;
    body.tell.visible = false;
    dress(b); paint(b, 0);
    scene.add(body.group); scene.add(body.tell);
    if (body.glint) { body.glint.visible = false; scene.add(body.glint); }
    trig(b); place(b);
    if (!opt.instant) {
      F.ring(x, 0.1, z, def.color, def.r * 3, 0.4, 0.9);
      F.tracer(x, 0, z, x, 14, z, def.color, 0.5, 0.9);
      A.play('spawn');
    }
    B.list.push(b);
    return b;
  };

  /* THE HEAVY is told apart at a glance: a fifth larger, its whole hull burnt black, and a pair of tall furnace vents glowing on its back
     (each model's own part 'heavy'). Plated ones keep their paint and wear bare steel plates. */
  const HEAVY = 1.2;
  const tierScale = (b) => (b.tier === 2 ? HEAVY : 1);
  function dress(b) {
    if (b.model) {
      if (SS.kit.pose) SS.kit.pose(b.model, 'armor', b.tier ? 1 : 0);
      if (b.body3.heavy) b.body3.heavy.visible = b.tier === 2;
      if (b.type !== 'boss') { const m = b.model.mats, c = b.tier === 2 ? 0.3 : 1; for (let i = 0; i < m.length; i++) if (m[i].emissive && m[i].color) m[i].color.setRGB(c, c * 0.92, c * 0.92); }
      return;
    }
    const pl = b.body3.plates;
    pl.visible = b.tier > 0;
    const mat = b.tier === 2 ? MAT.plate2 : MAT.plate;
    for (let i = 0; i < pl.children.length; i++) { pl.children[i].material = mat; pl.children[i].userData.m = mat; }
  }
  /* a short warm lift when hit (k = 1), low enough that the shading stays; otherwise the trim tint of its tier */
  function paint(b, k) {
    if (b.model) {
      const m = b.model.mats;
      if (k) { for (let i = 0; i < m.length; i++) if (m[i].emissive) m[i].emissive.setRGB(0.2, 0.11, 0.035); }
      else for (let i = 0; i < m.length; i++) if (m[i].emissive) {
        if (b.tier === 1) m[i].emissive.setRGB(0.03, 0.06, 0.11);
        else if (b.tier === 2) m[i].emissive.setRGB(0.035, 0.012, 0.004);
        else m[i].emissive.setRGB(0, 0, 0);
      }
    } else {
      b.group.traverse((o) => { if (o.isMesh && o.userData.m) o.material = k ? MAT.flash : o.userData.m; });
    }
  }

  function trig(b) { b.sy = Math.sin(b.yaw); b.cy = Math.cos(b.yaw); }
  function local(b, lx, ly, lz, out) {
    out.x = b.x + lx * b.cy + lz * b.sy; out.y = b.y + ly; out.z = b.z - lx * b.sy + lz * b.cy;
    return out;
  }
  function place(b) {
    b.group.position.set(b.x, b.y, b.z);
    b.shadow.position.set(b.x, (b.fly || b.y < 0.05 ? W.heightAt(b.x, b.z) : b.y) + 0.03, b.z);
    if (b.fly && b.shadow.position.y > 3) b.shadow.position.y = 0.03;
  }

  /* ground robots walk round barrels, crates and jammers: the nearest one in the way turns the heading to its tangent, and the side chosen
     is kept for a moment, so a whole row is walked round at one end instead of zig-zagging against it */
  const dir = { x: 0, z: 0 };
  function avoid(b, dx, dz) {
    dir.x = dx; dir.z = dz;
    const list = SS.props && SS.props.list;
    if (!list || !list.length || b.ghostT > 0) return dir;
    const l = Math.hypot(dx, dz);
    if (l < 1e-4) return dir;
    const ux = dx / l, uz = dz / l;
    let near = null, nd = 1e9;
    for (let i = 0; i < list.length; i++) {
      const o = list[i], ex = o.x - b.x, ez = o.z - b.z, along = ex * ux + ez * uz, min = o.r + b.r;
      if (along <= 0 || along > min + 1.6 || Math.abs(ex * uz - ez * ux) > min + 0.1) continue;
      const d = ex * ex + ez * ez;
      if (d < nd) { nd = d; near = o; }
    }
    if (near) {
      if (!(b.asideT > 0)) b.aside = (near.x - b.x) * uz - (near.z - b.z) * ux > 0 ? -1 : 1;
      b.asideT = 0.7;
    }
    if (!(b.asideT > 0)) return dir;
    let tx = -uz * b.aside, tz = ux * b.aside;               /* sideways of the wanted heading, toward the chosen side */
    if (near) {
      const ex = near.x - b.x, ez = near.z - b.z, el = Math.hypot(ex, ez) || 1;
      let px = ez / el, pz = -ex / el;                       /* the tangent of the thing in the way */
      if (px * tx + pz * tz < 0) { px = -px; pz = -pz; }
      tx = px; tz = pz;
    }
    const mix = near ? 0.15 : 0.6;
    dir.x = tx + ux * mix; dir.z = tz + uz * mix;
    const n = l / (Math.hypot(dir.x, dir.z) || 1);
    dir.x *= n; dir.z *= n;
    return dir;
  }
  function steer(b, dx, dz, speed, dt, accel) {
    if (!b.fly && speed > 0.1 && b.y < 1.2) { const a = avoid(b, dx, dz); dx = a.x; dz = a.z; }
    const k = Math.min(1, (accel || 6) * dt);
    b.vx += (dx * speed - b.vx) * k; b.vz += (dz * speed - b.vz) * k;
  }
  /* ---------- the way round ----------
     The world's flow field does not know about barrels, crates and jammers. When one is on a robot's line, the robot follows a finer
     field (0.75 m squares, walls and props filled in, a little fatter than a small robot) made from the target outwards. It is made only
     while somebody is hindered, shared by all of them, and remade when the target changes square (at most 3 times a second). */
  const NAV_C = 0.75, NAV_NB = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]];
  const NAV_Q = [];
  for (let i = 0; i < 15; i++) NAV_Q.push([]);
  let navN = 0, navGrid = null, navBase = null, navBaseAt = -9, navBaseWave = -1, navSum = null, navAt = -9, navStamp = 0;
  const navFields = [];
  const solidProps = () => (SS.props && SS.props.list) || [];
  function navWalls() {
    let sum = 0;
    const list = solidProps();
    for (let i = 0; i < list.length; i++) sum += Math.round(list[i].x * 4) * 31 + Math.round(list[i].z * 4) * 7 + 1009;
    /* (a barrel being shoved changes the sum every tick: twice a second is often enough) */
    if (navGrid && (clock - navAt < 0.5 || (sum === navSum && clock - navAt < 3))) return;
    navN = Math.ceil(2 * W.HALF / NAV_C);
    if (!navGrid || navGrid.length !== navN * navN) { navGrid = new Uint8Array(navN * navN); navBase = new Uint8Array(navN * navN); navFields.length = 0; navBaseAt = -9; }
    navSum = sum; navAt = clock; navStamp++;
    if (navBaseWave !== G.wave || clock - navBaseAt > 8 || clock < navBaseAt) {
      navBaseWave = G.wave; navBaseAt = clock;
      const e = 0.42;
      for (let r = 0; r < navN; r++) for (let c = 0; c < navN; c++) {
        const x = (c + 0.5) * NAV_C - W.HALF, z = (r + 0.5) * NAV_C - W.HALF;
        navBase[r * navN + c] = W.heightAt(x - e, z - e) > 0.35 || W.heightAt(x + e, z - e) > 0.35 || W.heightAt(x - e, z + e) > 0.35 || W.heightAt(x + e, z + e) > 0.35 || W.hazardAt(x, z) ? 1 : 0;
      }
    }
    navGrid.set(navBase);
    for (let i = 0; i < list.length; i++) {
      const o = list[i], rr = o.r + 0.55, k = Math.ceil(rr / NAV_C), oc = Math.floor((o.x + W.HALF) / NAV_C), or = Math.floor((o.z + W.HALF) / NAV_C);
      for (let r = or - k; r <= or + k; r++) for (let c = oc - k; c <= oc + k; c++) {
        if (r < 0 || c < 0 || r >= navN || c >= navN) continue;
        if (Math.hypot((c + 0.5) * NAV_C - W.HALF - o.x, (r + 0.5) * NAV_C - W.HALF - o.z) < rr) navGrid[r * navN + c] = 1;
      }
    }
  }
  const navCell = (v) => clamp(Math.floor((v + W.HALF) / NAV_C), 0, navN - 1);
  function navField(id, x, z) {
    navWalls();
    let f = null;
    for (let i = 0; i < navFields.length; i++) if (navFields[i].id === id) { f = navFields[i]; break; }
    if (!f) navFields.push(f = { id, dist: new Int32Array(navN * navN), cell: -1, stamp: 0, at: -9 });
    const tc = navCell(x), tr = navCell(z), cell = tr * navN + tc;
    if (f.stamp === navStamp && (f.cell === cell || clock - f.at < 0.33) && clock >= f.at) return f;
    f.cell = cell; f.stamp = navStamp; f.at = clock;
    const dist = f.dist;
    dist.fill(-1); dist[cell] = 0; NAV_Q[0].push(cell);
    for (let n = 1, d = 0; n > 0; d++) {
      const q = NAV_Q[d % 15];
      while (q.length) {
        const i = q.pop(); n--;
        if (dist[i] !== d) continue;
        const c = i % navN, r = (i - c) / navN;
        for (let k = 0; k < 8; k++) {
          const nb = NAV_NB[k], c2 = c + nb[0], r2 = r + nb[1];
          if (c2 < 0 || r2 < 0 || c2 >= navN || r2 >= navN) continue;
          const j = r2 * navN + c2;
          /* (a target tucked in among the props is still reached: the first metre and a half round it ignores what is filled) */
          if (navGrid[j] && d > 20) continue;
          if (k >= 4 && d > 20 && (navGrid[r * navN + c2] || navGrid[r2 * navN + c])) continue;
          const nd = d + nb[2];
          if (dist[j] < 0 || nd < dist[j]) { dist[j] = nd; NAV_Q[nd % 15].push(j); n++; }
        }
      }
    }
    return f;
  }
  B.navField = navField;                                    /* test hook: cost */
  /* the heading two squares down the field from where the robot stands; null when there is no way */
  const way = { x: 0, z: 0 };
  function navDir(b, T) {
    const f = navField(T.id, T.x, T.z), dist = f.dist;
    let c = navCell(b.x), r = navCell(b.z), i = r * navN + c;
    if (dist[i] < 0) {
      let best = 1e9, bi = -1;
      for (let k = 1; k <= 3 && bi < 0; k++) for (let dr = -k; dr <= k; dr++) for (let dc = -k; dc <= k; dc++) {
        const c2 = c + dc, r2 = r + dr;
        if (c2 < 0 || r2 < 0 || c2 >= navN || r2 >= navN) continue;
        const v = dist[r2 * navN + c2];
        if (v >= 0 && v < best) { best = v; bi = r2 * navN + c2; }
      }
      if (bi < 0) return null;
      i = bi; c = i % navN; r = (i - c) / navN;
    } else {
      for (let step = 0; step < 2; step++) {
        let best = dist[i], bi = -1;
        for (let k = 0; k < 8; k++) {
          const nb = NAV_NB[k], c2 = c + nb[0], r2 = r + nb[1];
          if (c2 < 0 || r2 < 0 || c2 >= navN || r2 >= navN) continue;
          if (k >= 4 && (navGrid[r * navN + c2] || navGrid[r2 * navN + c])) continue;
          const v = dist[r2 * navN + c2];
          if (v >= 0 && v < best) { best = v; bi = r2 * navN + c2; }
        }
        if (bi < 0) break;
        i = bi; c = i % navN; r = (i - c) / navN;
      }
    }
    const x = (c + 0.5) * NAV_C - W.HALF - b.x, z = (r + 0.5) * NAV_C - W.HALF - b.z, l = Math.hypot(x, z);
    if (l < 0.05) return null;
    way.x = x / l; way.z = z / l;
    return way;
  }
  /* is a prop on the next `len` metres of this heading?  */
  function hindered(b, ux, uz, len) {
    const list = solidProps();
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      const ex = o.x - b.x, ez = o.z - b.z, along = ex * ux + ez * uz;
      if (along <= 0 || along > len + o.r) continue;
      if (Math.abs(ex * uz - ez * ux) < o.r + b.r * 0.9 - 0.05) return true;
    }
    return false;
  }
  /* walk to the target: the world's flow, and the finer way while a prop is in the road.  `wide` is a sideways swing (the scuttlers' weave) */
  function chase(b, T, dt, speed, accel, wide) {
    b.chasing = true;
    const dx = T.x - b.x, dz = T.z - b.z, d = Math.hypot(dx, dz) || 1;
    W.flowDir(b.x, b.z, T.x, T.z, tmp);
    if (hindered(b, dx / d, dz / d, Math.min(d - 0.5, 4.5)) || hindered(b, tmp.x, tmp.z, Math.min(d - 0.5, 2.5))) b.navT = 0.9;
    if (b.navT > 0) {
      const w = navDir(b, T);
      if (w) {
        /* (no side-stepping here: the field already goes round, and the nudge would only fight it) */
        const k = Math.min(1, (accel || 6) * 1.5 * dt);
        b.vx += (w.x * speed - b.vx) * k; b.vz += (w.z * speed - b.vz) * k;
        return;
      }
    }
    let fx = tmp.x, fz = tmp.z;
    if (wide) { fx -= tmp.z * wide; fz += tmp.x * wide; const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l; }
    steer(b, fx, fz, speed, dt, accel);
  }
  /* a henchman in full charge does not go round crates and barrels: a crate bursts and a barrel is shouldered aside (one with nowhere to go goes off) */
  function crush(b) {
    const list = solidProps(), P2 = SS.props;
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i];
      if (!o || (o.kind !== 'crate' && o.kind !== 'barrel')) continue;
      const ex = o.x - b.x, ez = o.z - b.z, e = Math.hypot(ex, ez), min = b.r * 0.9 + o.r + 0.05;
      if (e >= min || b.y > o.y + 1) continue;
      F.sparks(o.x, o.y + 0.5, o.z, 5, 0xffd27a, 5, 0.25);
      if (o.kind === 'crate') { if (P2.damage) P2.damage(o, 999, o.x, o.y + 0.5, o.z); continue; }
      const ux = e > 1e-3 ? ex / e : b.sy, uz = e > 1e-3 ? ez / e : b.cy;
      o.x = b.x + ux * min; o.z = b.z + uz * min;
      W.resolveCircle(o, o.r, o.y + 0.3);
      if (o.data) o.data.wobble = 0.2;
      if (Math.hypot(o.x - b.x, o.z - b.z) < min - 0.04 && o.state !== 'on' && P2.damage) P2.damage(o, o.hp + 1, o.x, o.y + 0.5, o.z);
    }
  }

  /* ---------- the last three of a wave must not be a search ----------
     One that stays further than 25 m from every player for 5 s is called in: it walks straight for the nearest at full speed and wears the
     HUD's edge marker.  If it still has not come near after 8 more seconds (walled in somewhere) it is dropped in again closer. */
  const lastMk = { x: 0, y: 0, z: 0, label: 'Last robot' };
  let lastOn = false, stageHooked = false;
  function hookStage() {
    const ST = SS.stage;
    if (stageHooked || !ST || !ST.update) return;
    stageHooked = true;
    const inner = ST.update;
    /* the stage writes G.stage.marker afresh each tick, after the robots: ours goes in behind it, only when it has nothing of its own */
    ST.update = function () { const r = inner.apply(this, arguments); if (lastOn && G.stage && !G.stage.marker) G.stage.marker = lastMk; return r; };
  }
  function relocate(b, T) {
    const fwd = G.view && G.view.fwd;
    let spot = null;
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * 6.283, r = rand(12, 19), x = T.x + Math.sin(a) * r, z = T.z + Math.cos(a) * r;
      if (Math.abs(x) > W.HALF - 4.5 || Math.abs(z) > W.HALF - 4.5) continue;
      const q = { x, z };
      if (W.resolveCircle(q, b.r + 0.2, 0.3), Math.hypot(q.x - x, q.z - z) > 0.01) continue;
      if (W.heightAt(x, z) > 0.1 || W.hazardAt(x, z)) continue;
      if (i < 40 && !B.spawnOk(x, z)) continue;       /* out of the view, like any other arrival */
      spot = q;
      if (!fwd || fwd.x * (x - T.x) + fwd.z * (z - T.z) < 0 || i > 40) break;       /* behind the player if possible */
    }
    if (!spot) return false;
    b.x = spot.x; b.z = spot.z; b.y = b.fly ? b.y : 0; b.vx = b.vz = b.vy = 0; b.mode = ''; b.spawnT = 0.7; b.group.visible = b.shadow.visible = false;
    F.ring(b.x, 0.1, b.z, b.def.color, b.def.r * 3, 0.4, 0.9);
    F.tracer(b.x, 0, b.z, b.x, 14, b.z, b.def.color, 0.5, 0.9);
    A.play('spawn');
    return true;
  }
  function lastOnes(dt, ctx) {
    hookStage();
    const list = B.list;
    let n = 0;
    for (let i = 0; i < list.length; i++) if (!list[i].dead && list[i].type !== 'boss') n++;
    const few = G.mode === 'play' && G.waveState === 'fight' && G.queue && !G.queue.length && n > 0 && n <= bal('bots.last.count', 3);
    let mark = null, md = 1e9;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.dead || b.type === 'boss') continue;
      if (!few) { b.farT = 0; b.called = 0; continue; }
      const T = pickTarget(b, ctx), d = Math.hypot(T.x - b.x, T.z - b.z);
      if (!b.called) {
        b.farT = d > bal('bots.last.far', 25) ? (b.farT || 0) + dt : 0;
        if (b.farT >= bal('bots.last.after', 5)) b.called = 0.001;
      } else {
        b.called = d > 20 ? b.called + dt : 0.001;
        if (b.called > bal('bots.last.drop', 8) && relocate(b, T)) b.called = 0.001;
      }
      if (b.called && d > 7 && d < md) { md = d; mark = b; }
    }
    lastOn = !!mark;
    if (mark) { lastMk.x = mark.x; lastMk.z = mark.z; lastMk.y = mark.fly ? mark.y - 1.4 : 0.4; }
  }

  function face(b, x, z, dt, rate) {
    const d = SS.angDiff(Math.atan2(x - b.x, z - b.z), b.yaw), k = Math.min(1, rate * dt);
    b.yaw += d * k; b.s.turn = clamp(d * 2, -1, 1);
  }
  const vol = (b, T) => clamp(1.3 - Math.hypot(T.x - b.x, T.z - b.z) / 34, 0.2, 1);
  const say = (b, T, name, k) => A.play(name, vol(b, T) * (k || 1));
  /* start a timed action: the wind-up of an attack is s.attack rising 0 -> 1 over `dur` */
  function begin(b, mode, dur) { b.mode = mode; b.mt = 0; b.dur = dur; b.struck = false; }
  function end(b, cd) { b.mode = ''; b.mt = 0; b.cd = cd * fair('recover'); }
  /* an objective that ties the player to one spot (pad, cart): whoever keeps fighting there takes this share of every blow */
  const tied = () => { const o = SS.stage && SS.stage.objective || G.stage && G.stage.objective; return !!o && (o.kind === 'hold' || o.kind === 'escort') && fighting(); };
  function hurt(ctx, T, dmg, fx, fz, knock) {
    if (tied()) dmg *= bal('bots.fair.' + G.diff + '.tied', G.diff === 'chill' ? 0.35 : G.diff === 'hard' ? 0.6 : 0.4);
    if (ctx.targets && ctx.hurtTarget) ctx.hurtTarget(T.id, dmg, fx, fz, knock);
    else ctx.hurt(dmg, fx, fz, knock);
  }

  /* ---------- shots: a small white-hot core, a soft glow, a short streak; the zapper's orb crackles like ball lightning. Never wider on
     screen than 8% of its height however close it is, and gone before it reaches the lens ---------- */
  const hash = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
  function makeArcs() {                       /* jagged spokes on the unit sphere, built once; turned at random while it flies */
    const v = [];
    for (let a = 0; a < 7; a++) {
      let x = 0, y = 0, z = 0;
      const u = hash(a + 1) * 2 - 1, th = hash(a + 11) * 6.283, q = Math.sqrt(1 - u * u), dx = q * Math.cos(th), dy = u, dz = q * Math.sin(th);
      for (let k = 1; k <= 4; k++) {
        const r = k / 4, j = 0.34 * (k < 4 ? 1 : 0.5);
        const nx = dx * r + (hash(a * 9 + k) - 0.5) * j, ny = dy * r + (hash(a * 9 + k + 31) - 0.5) * j, nz = dz * r + (hash(a * 9 + k + 67) - 0.5) * j;
        v.push(x, y, z, nx, ny, nz); x = nx; y = ny; z = nz;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    return g;
  }
  function makeShot() {
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false };
    const s = { on: false, m: new THREE.Group() };
    s.core = new THREE.Mesh(shotGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, fog: false }));
    s.glow = new THREE.Sprite(new THREE.SpriteMaterial(Object.assign({ map: W.tex.glow, color: 0xff3d7f }, add)));
    s.arcs = new THREE.LineSegments(arcGeo, new THREE.LineBasicMaterial(Object.assign({ color: 0xffc4ff }, add)));
    s.trail = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial(Object.assign({ color: 0xff3d7f }, add)));
    s.m.add(s.core); s.m.add(s.glow); s.m.add(s.arcs); s.m.add(s.trail);
    s.m.visible = false; scene.add(s.m);
    return s;
  }
  /* the widest a thing at distance d may be drawn: `frac` of the screen's height */
  function capAt(d, frac) { const c = W.camera; return frac * 2 * d * Math.tan(((c && c.fov) || 70) * Math.PI / 360); }
  const camDist = (x, y, z) => { const c = W.camera; return c ? Math.hypot(x - c.position.x, y - c.position.y, z - c.position.z) : 10; };
  const nearFade = (d) => clamp((d - 0.35) / 0.85, 0, 1);
  function dressShot(s) {
    s.m.position.set(s.x, s.y, s.z);
    const d = camDist(s.x, s.y, s.z), k = nearFade(d), max = capAt(d, 0.075);
    s.m.visible = k > 0;
    if (!k) return;
    const orb = s.kind === 2, bolt = s.kind === 1;
    const fl = s.flak ? 1 : 0;                 /* flak at a flyer: hotter, and a tracer two and a half times as long */
    const glow = Math.min(max, (orb ? 1.0 : bolt ? 0.42 : 0.66) * (1 + 0.3 * fl) * (1 + 0.12 * Math.sin(s.age * 40)));
    s.glow.scale.setScalar(glow); s.glow.material.opacity = k * (orb ? 0.8 : 0.9);
    s.core.scale.setScalar(Math.min(max * 0.17, orb ? 0.14 : bolt ? 0.065 : 0.11)); s.core.material.opacity = k;
    s.arcs.visible = !bolt;
    if (!bolt) {
      const step = Math.floor(s.age * 22) + s.n * 13;
      s.arcs.rotation.set(hash(step) * 6.3, hash(step + 3) * 6.3, hash(step + 7) * 6.3);
      s.arcs.scale.setScalar(glow * (orb ? 0.62 : 0.4) * (0.75 + 0.5 * hash(step + 9))); s.arcs.material.opacity = k * (orb ? 1 : 0.6);
    }
    const w = Math.min(max * 0.13, (orb ? 0.1 : 0.05) * (1 + 0.6 * fl));
    s.trail.scale.set(w, w, Math.min(capAt(d, fl ? 0.3 : 0.14), (bolt ? 0.8 : 0.6) * (1 + 1.6 * fl))); s.trail.material.opacity = (fl ? 0.9 : 0.55) * k;
    s.m.lookAt(s.x + s.vx, s.y + s.vy, s.z + s.vz);
  }
  B.fireShot = function (x, y, z, tx, ty, tz, speed, dmg, big, orange, flak) {
    let s = null, n = 0;
    for (let i = 0; i < B.shots.length; i++) if (!B.shots[i].on) { s = B.shots[i]; n = i; break; }
    if (!s) return;
    const dx = tx - x, dy = ty - y, dz = tz - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    s.on = true; s.x = x; s.y = y; s.z = z; s.vx = dx / d * speed; s.vy = dy / d * speed; s.vz = dz / d * speed;
    s.dmg = dmg; s.big = !!big; s.orange = !!orange; s.r = big ? 0.3 : orange ? 0.14 : 0.22; s.life = 7; s.ox = x; s.oz = z; s.age = 0; s.n = n; s.flak = !!flak;
    look(s); dressShot(s);
  };
  function look(s) {
    s.col = s.orange ? 0xffa040 : s.big ? 0xc64bff : 0xff3d7f;
    s.kind = s.big ? 2 : s.orange ? 1 : 0;
    s.glow.material.color.setHex(s.col); s.trail.material.color.setHex(s.flak ? (s.orange ? 0xffd9a0 : 0xf0b0ff) : s.col);
    s.core.material.color.setHex(s.flak ? 0xffffff : s.orange ? 0xfff0c8 : 0xf6e8ff);
    s.arcs.material.color.setHex(s.big ? 0xe0b8ff : 0xffb0d0);
  }

  /* 19.9: nobody is safe by staying in the air. SS.game.p.exposed (0..1, kept by movement) rises while the feet are off the ground.
     At 0 every aim below is as it always was. Towards 1 the speed spread shrinks to bots.exposed.spread, the lead rises to
     bots.exposed.lead.<difficulty> and follows the runner's curve. A teammate's value is T.exposed, when the net layer sends it. */
  const localT = (T) => T === solo || T.id === 0 || (SS.net && T.id === SS.net.myId);
  const exposedOf = (T) => { const e = localT(T) ? (G.p && G.p.exposed) : T.exposed; return e > 0 ? Math.min(1, e) : 0; };
  const goalLead = () => (G.diff === 'chill' ? bal('bots.exposed.lead.chill', 0.6) : bal('bots.exposed.lead.' + (G.diff === 'hard' ? 'hard' : 'normal'), 1));
  /* how fast each target's heading is turning (rad/s), so a long shot can follow a curving run. A snap (a wall kick) is not a curve. */
  const turns = new Map();
  function trackTurns(list, dt) {
    for (let i = 0, n = list && list.length ? list.length : 1; i < n; i++) {
      const T = list && list.length ? list[i] : solo;
      let k = turns.get(T.id);
      if (!k) turns.set(T.id, (k = { h: 0, w: 0, on: false }));
      const vx = T.vx || 0, vz = T.vz || 0;
      if (vx * vx + vz * vz < 9 || dt <= 0) { k.on = false; k.w = 0; continue; }
      const h = Math.atan2(vx, vz), w = k.on ? SS.angDiff(h, k.h) / dt : 0;
      if (Math.abs(w) < 6) k.w += (w - k.w) * Math.min(1, 8 * dt);
      k.h = h; k.on = true;
    }
  }
  /* STAYING PUT. Each target drags a point behind it on a leash of bots.camp.leash metres; while the point does not move the target is not
     really going anywhere, however much it hops or circles on the spot. After bots.camp.after seconds that begins to count and it is whole
     bots.camp.grow seconds later; running on wears it off in about a second. campOf = 0..1, already scaled by the wave (FA.camp). */
  const camps = new Map();
  function trackCamp(list, dt) {
    const leash = FA.leash;
    for (let i = 0, n = list && list.length ? list.length : 1; i < n; i++) {
      const T = list && list.length ? list[i] : solo;
      let c = camps.get(T.id);
      if (!c) camps.set(T.id, (c = { x: T.x, z: T.z, mx: T.x, mz: T.z, t: 0, k: 0 }));
      const dx = T.x - c.x, dz = T.z - c.z, d = Math.hypot(dx, dz);
      if (d > leash) { c.x += dx * (1 - leash / d); c.z += dz * (1 - leash / d); c.t = d > leash + 8 ? 0 : Math.max(0, c.t - 7 * dt); } else c.t = Math.min(12, c.t + dt);
      const m = Math.min(1, dt / 0.9); c.mx += (T.x - c.mx) * m; c.mz += (T.z - c.mz) * m;      /* where it has been on average */
      c.k = clamp((c.t - FA.after) / FA.grow, 0, 1) * FA.camp;
    }
  }
  /* somebody who keeps hitting robots is fighting, not camping: a hit within the last bots.camp.fight seconds switches the camper rules
     and the pad's extra attackers off */
  let foughtAt = -99;
  SS.on('hit', () => { foughtAt = clock; });
  const fighting = () => clock - foughtAt < 4 && clock >= foughtAt;
  const campOf = (T) => { if (fighting()) return 0; const c = camps.get(T.id); return c ? c.k : 0; };
  B.campOf = (id) => { const c = camps.get(id || 0); return c ? c.k : 0; };       /* test hook */

  /* THE HOLD PAD (stage.js's objective 'hold'): the circle, or null while there is none.  Looked for four times a second */
  const pad = { on: false, x: 0, z: 0, y: 0, r: 5, t: 0 };
  function findPad(dt) {
    if ((pad.t -= dt) > 0) return;
    pad.t = 0.25; pad.on = false;
    const ob = G.stage && G.stage.objective, P2 = SS.props;
    if (G.mode !== 'play' || !ob || ob.kind !== 'hold' || !P2) return;
    const l = P2.floor || P2.list;
    for (let i = 0; l && i < l.length; i++) if (l[i].kind === 'holdpad' && l[i].state !== 'dead') { pad.on = true; pad.x = l[i].x; pad.y = l[i].y || 0; pad.z = l[i].z; pad.r = l[i].r > 1.5 ? l[i].r : 5; return; }
  }
  const inPad = (q, slack) => pad.on && Math.hypot(q.x - pad.x, q.z - pad.z) <= pad.r + (slack || 0) && q.y < pad.y + 3.5;
  /* how many living ground robots stand in a circle (for the stage's pad rules) */
  B.countIn = function (x, z, r) { let n = 0; for (let i = 0; i < B.list.length; i++) { const b = B.list[i]; if (!b.dead && !b.fly && b.spawnT <= 0 && Math.hypot(b.x - x, b.z - z) <= r) n++; } return n; };

  const at = { x: 0, z: 0 };
  function along(T, w, t) {          /* where T is in t seconds if it goes on turning at w */
    const vx = T.vx || 0, vz = T.vz || 0;
    if (Math.abs(w) < 0.05) { at.x = T.x + vx * t; at.z = T.z + vz * t; return at; }
    const a = clamp(w * t, -3.14, 3.14), s = Math.sin(a) / w, c = (1 - Math.cos(a)) / w;
    at.x = T.x + vx * s + vz * c; at.z = T.z + vz * s - vx * c;
    return at;
  }
  /* the local player in the air. `second` is the clock time of the second jump of the present flight, -1 when there has been none (the
     ground, a wall, the rope and a mantle all end the flight). A shot whose wind-up began after it (b.windAt) follows the whole arc: the
     player has had their last say. A shot that was already winding up when they jumped keeps the aim it had, so jumping at the tell works. */
  const air = { second: -1 };
  function trackAir() {
    const p = G.p;
    if (!p) return;
    if (p.grounded || p.grappling || p.wallrun || p.mantling || !(p.airJumps >= 1)) air.second = -1; else if (air.second < 0) air.second = clock;
  }
  const committed = (b) => ((b.type === 'zapper' || b.type === 'drone') && air.second >= 0 && b.windAt > air.second ? bal('bots.exposed.sure', 1) : 0);
  /* THE ROPE. A player being pulled is faster than a shot and goes toward the anchor, not where their speed points. The pull is played
     forward (toward the anchor under part gravity, then the little hop off its end) until a shot of this speed can meet them; the answer
     is left in `at` (at.y = their feet). */
  const ROPE_GAIN = { zapper: 3.2, drone: 2 };
  const roped = (b, T) => !!(ROPE_GAIN[b.type] && localT(T) && G.p && G.p.grappling && !G.p.grounded && SS.grapple && SS.grapple.state);
  function ropeMeet(p, T, speed, o) {
    const r = SS.grapple.state, pull = bal('bots.exposed.ropePull', 14), g = (SS.player && SS.player.GRAV) || 27, h = 0.04;
    let x = T.x, y = T.y, z = T.z, vx = T.vx || 0, vy = p.vy || 0, vz = T.vz || 0, held = true;
    for (let t = h; t < 3; t += h) {
      if (held) {
        const dx = r.ax - x, dy = r.ay - (y + 1), dz = r.az - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        if (d < 5) { held = false; vy = Math.min(14, Math.max(vy, 0) + 4.5); }
        else { vx += dx / d * pull * h; vy += (dy / d * pull - g * 0.72) * h; vz += dz / d * pull * h; const s = Math.sqrt(vx * vx + vy * vy + vz * vz); if (s > 34) { vx *= 34 / s; vy *= 34 / s; vz *= 34 / s; } }
      } else vy -= g * h;
      x += vx * h; y += vy * h; z += vz * h;
      if (y < 0) { y = 0; vy = 0; }
      if (Math.hypot(x - o.x, y + 1.15 - o.y, z - o.z) <= speed * t) break;
    }
    at.x = x; at.y = y; at.z = z;
    return at;
  }
  function flakGain(b, T) {
    const share = G.diff === 'chill' ? bal('bots.exposed.chillShare', 0.5) : 1;
    if (roped(b, T)) return (bal('bots.exposed.rope.' + b.type, ROPE_GAIN[b.type]) - 1) * share;
    const e = exposedOf(T);
    if (e < 0.6 || (b.type !== 'zapper' && b.type !== 'drone')) return 0;
    return (bal('bots.exposed.shot', 1.5) - 1) * share * clamp((e - 0.6) / 0.2, 0, 1);
  }
  /* the height of an airborne player's feet in t seconds: the jump's arc, never under the floor at (x, z). A wall in the way is not a
     floor: the floor is then what they are over now. */
  function heightIn(p, T, t, x, z) {
    const g = (SS.player && SS.player.GRAV) || 27;
    const y = T.y + p.vy * t - 0.5 * g * t * t;
    let f = W.heightAt(x, z);
    if (!(f <= T.y + 1.5)) { f = W.heightAt(T.x, T.z); if (!(f <= T.y + 1.5)) f = 0; }
    return y > f ? y : f;
  }
  /* fire from the robot's muzzle at T, leading a moving target by `lead` (0..1) */
  function shootAt(b, T, ctx, speed, dmg, lead, spread, big, orange) {
    local(b, b.def.muzzle[0], b.def.muzzle[1], b.def.muzzle[2], mz);
    speed *= (ctx.shotMul || 1) * fair('shot');
    lead *= fair('lead');
    const e = exposedOf(T);
    const camp = campOf(T);                                           /* hopping about on one spot is not moving: it is aimed at as if it stood */
    const moving = clamp(Math.hypot(T.vx || 0, T.vz || 0) / bal('bots.fair.aimSpeed', 8), 0, 1) * (1 - 0.85 * camp);
    const roll = rand(-1, 1);
    const pl = localT(T) && G.p && !G.p.grounded ? G.p : null;
    const rope = pl && roped(b, T);
    const sure = pl && !rope ? committed(b) : 0;
    const e2 = Math.max(e, sure);                                     /* e, or the committed jump */
    spread = (spread || 0) + roll * fair('aim') * moving * (1 - (1 - bal('bots.exposed.spread', 0.3)) * e2);
    let tx = T.x, tz = T.z, ty = T.y, flak = false;
    /* (a) the rope: a shot at a player who is being pulled flies much faster and is led along the rope.
       (b) the arc: against a player who has been off the ground for a while (exposed 0.3, whole by 0.6), or with a shot whose wind-up
       began after their second jump, the shot goes to where the jump will have carried them, never under the floor there.
       (c) flak: from exposed 0.6 a Zapper's orb and a drone's bolt fly up to bots.exposed.shot times faster and are dressed to show it.
       Below exposed 0.3, off the rope and before a second jump nothing differs from a shot at a runner. */
    const arc = pl ? Math.max(clamp((e - 0.3) / 0.3, 0, 1), sure) : 0;
    const gain = flakGain(b, T);
    if (gain > 0.05) { speed *= 1 + gain; flak = true; }
    if (rope) {
      const share = G.diff === 'chill' ? goalLead() : bal('bots.exposed.ropeLead', 1);
      ropeMeet(pl, T, speed, mz);
      tx = T.x + (at.x - T.x) * share; tz = T.z + (at.z - T.z) * share; ty += (at.y - T.y) * share;
    } else if (e2 > 0 && (moving > 0 || arc > 0)) {
      let goal = goalLead();
      /* a chain of hops led to the full is hit far more often than a sprint: on Normal such a shot leads a little short */
      if (arc > 0 && !sure && G.diff === 'normal') goal *= bal('bots.exposed.hopLead', 0.82);
      /* below full lead a runner on a curve is never touched: one shot in four at a long-exposed player takes the whole lead */
      if (goal < 1 && e >= 0.5 && ((roll + 1) * 8) % 1 < bal('bots.exposed.rangeShare', 0.25)) goal = 1;   /* (no extra dice) */
      lead += (Math.max(lead, goal) - lead) * e2;
      const k = turns.get(T.id), w = k ? k.w * e : 0;
      let t = 0.05;                                  /* the first moment the shot can be where the runner will be */
      if (arc > 0) {
        const up = T.low ? 0.6 : 1.15;
        for (; t < 4.5; t += 0.04) { along(T, w, t); if (Math.hypot(at.x - mz.x, heightIn(pl, T, t, at.x, at.z) + up - mz.y, at.z - mz.z) <= speed * t) break; }
      } else for (; t < 4.5; t += 0.04) { along(T, w, t); if (Math.hypot(at.x - mz.x, at.z - mz.z) <= speed * t) break; }
      along(T, w, t * lead);
      tx = at.x; tz = at.z;
      if (pl) {
        const nudge = pl.vy ? clamp(pl.vy * Math.min(0.3, t), -1, 1) * e : 0;          /* (all there is below exposed 0.3 and before a second jump) */
        ty += arc > 0 ? nudge * (1 - arc) + (heightIn(pl, T, t * lead, tx, tz) - T.y) * arc : nudge;
      }
    } else if (lead) {
      let t = 0;
      for (let k = 0; k < 2; k++) t = Math.hypot(tx - mz.x, tz - mz.z) / speed, tx = T.x + T.vx * t * lead, tz = T.z + T.vz * t * lead;
    }
    if (camp > 0 && !rope) {                          /* and the shot goes to the middle of where it has been, not to where one hop points */
      const c = camps.get(T.id), k = 0.55 * camp;
      tx += ((c.mx + T.x) * 0.5 - tx) * k; tz += ((c.mz + T.z) * 0.5 - tz) * k;
    }
    if (spread) { const a = Math.atan2(tx - mz.x, tz - mz.z) + spread, d = Math.hypot(tx - mz.x, tz - mz.z); tx = mz.x + Math.sin(a) * d; tz = mz.z + Math.cos(a) * d; }
    B.fireShot(mz.x, mz.y, mz.z, tx, ty + (T.low ? 0.6 : 1.15), tz, speed, dmg, big, orange, flak);
    F.puff(mz.x, mz.y, mz.z, orange ? 0xffa040 : 0xff3d7f, flak ? 0.9 : 0.6, flak ? 2.6 : 1.8, 0.12);
    say(b, T, 'bot_shot', big ? 1 : 0.7);
  }

  /* a ground shock ring that travels outward: it only catches feet on the ground, so a jump clears it */
  function shockRing(x, y, z, max, speed, dmg) {
    for (let i = 0; i < B.rings.length; i++) {
      const g = B.rings[i];
      if (g.on) continue;
      g.on = true; g.x = x; g.y = y; g.z = z; g.r = 0.8; g.max = max; g.speed = speed; g.dmg = dmg; g.hit.length = 0;
      if (F.shockwave) F.shockwave(x, y + 0.05, z, max, 0xff9a3d); else F.ring(x, y + 0.1, z, 0xff9a3d, 0.8, max, max / speed);
      return;
    }
  }

  /* how many robots are in each attack right now: the group takes turns instead of all striking at once */
  const busy = { bite: 0, leap: 0, dive: 0, strafe: 0, charge: 0, orb: 0, volley: 0 };
  let nDrone = 0, nScut = 0, nZap = 0;
  function census() {
    busy.bite = busy.leap = busy.dive = busy.strafe = busy.charge = busy.orb = busy.volley = 0; nDrone = nScut = nZap = 0;
    for (let i = 0; i < B.list.length; i++) {
      const b = B.list[i], m = b.mode;
      if (b.type === 'drone') nDrone++; else if (b.type === 'scuttler') nScut++; else if (b.type === 'zapper') nZap++;
      if (m === 'crouch' || m === 'leap') busy.leap++;
      else if (m === 'bite') busy.bite++;
      else if (m === 'volley') busy.volley++;
      else if (m === 'divetell' || m === 'dive') busy.dive++;
      else if (m === 'aim' || m === 'strafe') busy.strafe++;
      else if (m === 'rear' || m === 'rush') busy.charge++;
      else if (m === 'orb') busy.orb++;
    }
    attackers = busy.bite + busy.leap + busy.volley + busy.dive + busy.strafe + busy.charge + busy.orb;
    for (let i = 0; i < B.list.length; i++) if (B.list[i].mode === 'slam' && B.list[i].type !== 'boss') attackers++;
  }

  /* ---------- behaviours. Modes are what s.mode shows to the model. ---------- */
  const AI = {
    /* scuttlers come from different sides, zig-zag, and pounce after a crouch */
    scuttler(b, dt, ctx, T, dx, dz, d) {
      const dy = T.y - b.y, ground = b.vy === 0, row = BAL().bots.scuttler;
      b.cd -= dt;
      if (b.hopT > 0) b.hopT -= dt;
      if (b.mode === 'crouch') {
        steer(b, 0, 0, 0, dt, 14); face(b, T.x, T.z, dt, 10);
        b.s.attack = Math.min(1, b.mt / b.dur);
        if (b.mt >= b.dur) {
          /* aim a little ahead of the runner, then commit: the flight cannot turn.  It is aimed to arrive a body's length short of the
             target at CHEST height, so the bite is in the middle of the view and never under the gun */
          const lead = Math.max(0.25 + 0.4 * leadOf(), 0.7 * heat), air = clamp(d / 12, 0.34, 0.65);
          const gx = T.x + T.vx * air * lead, gz = T.z + T.vz * air * lead, len = Math.hypot(gx - b.x, gz - b.z) || 1, far = clamp(len - b.r - 0.45, 0.5, 9);
          b.vx = (gx - b.x) / len * far / air; b.vz = (gz - b.z) / len * far / air;
          let ty = T.y;
          if (heat > 0.3 && localT(T) && G.p && !G.p.grounded) ty = heightIn(G.p, T, air, gx, gz);      /* a camper's jump is met where it will be */
          b.vy = (clamp(ty + bal('bots.scuttler.chest', 0.8) - b.y, -2.4, 3.4) + 0.5 * GRAV * air * air) / air;
          begin(b, 'leap', air); say(b, T, 'bot_leap');
        }
      } else if (b.mode === 'leap') {
        b.s.attack = 1; face(b, b.x + b.vx, b.z + b.vz, dt, 8);
        if (!b.struck && d < b.r + 0.85 && b.y < T.y + 1.9 && b.y + 1.2 > T.y) {
          b.struck = true; say(b, T, 'bot_bite'); hurt(ctx, T, bal('bots.scuttler.pounce', 11) * b.dmgMul, b.x, b.z, 3);
          F.sparks(b.x + dx / d * 0.55, b.y + 0.75, b.z + dz / d * 0.55, 8, 0xfff06a, 5, 0.25);
          b.vx = -dx / d * 6.5; b.vz = -dz / d * 6.5; b.vy = Math.max(b.vy, 3);        /* springs off, back into sight */
        }
        if (b.mt > 0.15 && b.vy === 0) { b.vx *= 0.3; b.vz *= 0.3; end(b, rand(1.2, 1.9) / ctx.rateMul); }
      } else if (b.mode === 'bite') {
        /* the answer to a punch: it squares up where it stands (the crouch's glint, a snap of the jaws), then lunges half a metre */
        steer(b, 0, 0, 0, dt, 14); face(b, T.x, T.z, dt, b.mt < b.dur - 0.12 ? 12 : 0);
        b.s.attack = Math.min(1, b.mt / b.dur);
        if (!b.struck && b.mt >= b.dur) {
          b.struck = true; say(b, T, 'bot_bite'); b.vx = b.sy * 9; b.vz = b.cy * 9;
          if (d < bal('bots.counter.reach', 2.5) && dy < 1.7 && dy > -1.5 && dx * b.sy + dz * b.cy > 0) {
            hurt(ctx, T, row.bite * b.dmgMul, b.x, b.z, 4);
            F.sparks(b.x + dx / d * 0.55, b.y + 0.75, b.z + dz / d * 0.55, 8, 0xfff06a, 5, 0.25);
          }
        }
        if (b.mt >= b.dur + 0.18) { end(b, rand(0.6, 1) / ctx.rateMul); b.vx = -b.sy * 5.5; b.vz = -b.cy * 5.5; b.vy = 4; b.hopT = 0.35; }
      } else {
        b.s.attack = 0;
        const hopping = b.hopT > 0;
        if (hopping) { /* a back-hop keeps its speed */ }
        else if (d > 4.6 || !b.sees || dy > 2.6 || dy < -2.6) {
          /* far out each one swings wide to its own side; all of them weave */
          const wide = onPad ? 0 : clamp((d - 5) / 8, 0, 1) * b.slot * 1.1 + (d > 3.2 ? Math.sin(b.t * 5.5 + b.seed * 9) * 0.6 : 0);
          chase(b, T, dt, b.speed * ctx.speedMul * (onPad && d > 5 ? 1.25 : 1), 6, wide);
        } else if (d > 2.9) {                       /* at pouncing distance: it circles in front, waiting its turn */
          const inw = clamp((d - 3.3) * 0.7, -0.5, 0.9);
          steer(b, -dz / d * b.strafe + dx / d * inw, dx / d * b.strafe + dz / d * inw, b.speed * 0.45 * ctx.speedMul, dt, 7);
          if ((b.strafeT -= dt) <= 0 || b.blocked) { b.strafe = -b.strafe; b.strafeT = rand(1, 2.5); }
        } else steer(b, -dx / d, -dz / d, b.speed * 0.8 * ctx.speedMul, dt, 9);       /* too close: back out */
        face(b, T.x, T.z, dt, 9);
        if (ctx.attack && ground && !hopping && b.cd <= 0 && b.sees && dy < 2.6 && dy > -2.6 && d < 7.5) {
          if (d >= 2.5 || b.hops >= 2) {
            if (busy.leap < 1 + (nScut / 5 | 0) + FA.more + (onPad ? 1 : 0) && may()) { take(); busy.leap++; b.hops = 0; begin(b, 'crouch', Math.max(0.4, 0.4 * fair('windup'))); say(b, T, 'bot_alert'); say(b, T, 'bot_windup', 0.5); }
          } else {                                  /* under the player's nose: spring back first, then crouch where it can be seen */
            b.vx = -dx / d * 6.5; b.vz = -dz / d * 6.5; b.vy = 5; b.hopT = 0.45; b.hops = (b.hops || 0) + 1; say(b, T, 'bot_leap', 0.5);
          }
        }
      }
      if (b.body3.wheels) { for (const wh of b.body3.wheels) wh.rotation.x += dt * 14; b.body3.body.position.y = 0.62 + Math.sin(b.t * 18) * 0.03; }
    },

    /* zappers keep their distance, sidestep, and charge one heavy orb that leads a moving player */
    zapper(b, dt, ctx, T, dx, dz, d) {
      b.cd -= dt;
      if ((b.strafeT -= dt) <= 0) { b.strafe = -b.strafe; b.strafeT = rand(1.2, 3); }
      if (b.mode === 'orb') {
        steer(b, 0, 0, 0, dt, 10); face(b, T.x, T.z, dt, 5);
        b.s.charge = b.s.attack = Math.min(1, b.mt / b.dur);
        if (b.pulse) {
          /* the answer to a punch: the charge goes off round its own feet. The ring on the floor is the reach: step out of it */
          if (b.mt >= b.dur) {
            const R3 = bal('bots.counter.pulse', 3.2);
            b.pulse = false; say(b, T, 'zap'); say(b, T, 'bot_shot');
            F.ring(b.x, b.y + 0.12, b.z, 0xe0b8ff, 0.5, R3, 0.18); F.sparks(b.x, b.y + 1, b.z, 16, 0xe0b8ff, 9, 0.3);
            if (d < R3 && Math.abs(T.y - b.y) < 2.2) hurt(ctx, T, bal('bots.counter.pulseDmg', 12) * b.dmgMul, b.x, b.z, 9);
            end(b, rand(1.2, 1.8) / ctx.rateMul); b.backT = 1;
          }
        } else if (b.mt >= b.dur) { shootAt(b, T, ctx, bal('bots.zapper.orbSpeed', 15), BAL().bots.zapper.orb * b.dmgMul, leadOf() ? clamp(0.35 + leadOf(), 0, 1) : 0, 0, true); end(b, rand(2.8, 4) / ctx.rateMul); }
      } else {
        b.s.charge = b.s.attack = 0;
        /* (a barrel right in front of it is also a reason to move up and round) */
        if (b.backT > 0) b.backT -= dt;
        if (onPad && !(b.backT > 0) && (!b.sees || d > 6.5 || !inPad(b, -0.6))) chase(b, T, dt, b.speed * 1.7 * ctx.speedMul, 6);      /* onto the pad, and shoots at the holder from inside */
        else if (onPad && !(b.backT > 0) && d > 3) steer(b, -dz / d * b.strafe, dx / d * b.strafe, b.speed * 0.5 * ctx.speedMul, dt);
        else if (!b.sees || d > 18 || (b.called && d > 12) || b.navT > 0 || (d > 8 && hindered(b, dx / d, dz / d, 2.5))) chase(b, T, dt, b.speed * ctx.speedMul, 6);
        else if (d < 8) {
          const side = b.strafe * 0.7, rx = -dx / d - dz / d * side, rz = -dz / d + dx / d * side;
          steer(b, rx, rz, b.speed * 0.9 * ctx.speedMul, dt);
        } else steer(b, -dz / d * b.strafe, dx / d * b.strafe, b.speed * 0.6 * ctx.speedMul, dt);
        face(b, T.x, T.z, dt, 6);
        if (ctx.attack && b.sees && d < 28 && b.cd <= 0 && busy.orb < 1 + (nZap / 3 | 0) + FA.more && may()) { take(); busy.orb++; begin(b, 'orb', 0.9 * fair('windup')); b.windAt = clock; say(b, T, 'bot_charge'); }
      }
      if (b.body3.legs) { const sw = Math.sin(b.t * 9) * 0.22 * Math.min(1, Math.hypot(b.vx, b.vz) / 2); b.body3.legs[0].position.z = sw; b.body3.legs[1].position.z = -sw; }
    },

    /* drones: a squadron rings the target at different heights, takes turns to strafe and dive, and scatters when one falls */
    drone(b, dt, ctx, T, dx, dz, d) {
      b.cd -= dt; b.cd2 -= dt;
      const sp = b.speed * ctx.speedMul * (b.called && d > 12 ? 1.5 : 1);
      let wantY = T.y + 2.3 + b.seed * 1.9 + Math.sin(b.t * 1.7 + b.seed * 6) * 0.35;
      if (b.mode === 'divetell') {
        /* stop, rise, whine: then commit to where the player stands at the end of the warning */
        steer(b, 0, 0, 0, dt, 5); face(b, T.x, T.z, dt, 9);
        b.s.attack = Math.min(1, b.mt / b.dur); wantY += 1;
        if (b.mt >= b.dur) {
          let lead = 0.35 * leadOf();                 /* seconds of the runner's travel */
          const e = exposedOf(T);
          if (e > 0) lead += Math.max(0, goalLead() * Math.min(1, Math.hypot(T.x - b.x, T.z - b.z) / 17) - lead) * e;
          b.ax = T.x + T.vx * lead - b.x; b.ay = T.y + 0.9 - b.y; b.az = T.z + T.vz * lead - b.z;
          const l = Math.hypot(b.ax, b.ay, b.az) || 1;
          b.ax /= l; b.ay /= l; b.az /= l;
          begin(b, 'dive', Math.min(1.1, (l + 2.5) / 17)); say(b, T, 'bot_dive');
        }
      } else if (b.mode === 'dive') {
        b.s.attack = 1;
        b.vx = b.ax * 17; b.vz = b.az * 17;
        b.y += b.ay * 17 * dt;
        const floor = Math.max(0, W.heightAt(b.x, b.z) < 3 ? W.heightAt(b.x, b.z) : 0) + 0.55;
        if (b.y < floor) b.y = floor;
        if (!b.struck && Math.hypot(dx, dz) < 1.05 && Math.abs(b.y - (T.y + 0.9)) < 1.15) {
          b.struck = true; hurt(ctx, T, BAL().bots.drone.dive * b.dmgMul, b.x - b.vx, b.z - b.vz, 5); F.sparks(b.x, b.y, b.z, 10, 0xffa040, 7, 0.3);
        }
        if (b.mt >= b.dur) { end(b, rand(1.5, 2.5)); b.cd2 = rand(5, 9); b.scatterT = 0.5; b.ax = b.vx * 0.04; b.az = b.vz * 0.04; }
      } else {
        const want = onPad ? 5 + b.seed * 2.5 : 7.5 + b.seed * 4;
        if (b.scatterT > 0) { b.scatterT -= dt; steer(b, b.ax, b.az, sp * 1.5, dt, 7); wantY += 1.2; }
        else {
          if ((b.strafeT -= dt) <= 0) { b.strafe = -b.strafe; b.strafeT = rand(2, 5); }
          /* circle at its own radius; a strafing drone flies a fast pass sideways */
          const radial = clamp((d - want) / 3, -1, 1), tang = b.mode === 'strafe' ? 1.25 : 0.8;
          let gx = dx / d * radial - dz / d * b.strafe * tang, gz = dz / d * radial + dx / d * b.strafe * tang;
          if (!b.sees && d > 9) { W.flowDir(b.x, b.z, T.x, T.z, tmp); gx = tmp.x; gz = tmp.z; }
          const l = Math.hypot(gx, gz) || 1;
          steer(b, gx / l, gz / l, sp * (b.mode === 'aim' ? 0.35 : 1), dt, 3.2);
        }
        face(b, T.x, T.z, dt, 8);
        if (b.mode === 'aim') {
          b.s.attack = Math.min(1, b.mt / b.dur);
          if (b.mt >= b.dur) { b.burst = 3; b.burstT = 0; begin(b, 'strafe', 0.7); }
        } else if (b.mode === 'strafe') {
          b.s.attack = 1;
          if (b.burst > 0 && (b.burstT -= dt) <= 0) { b.burst--; b.burstT = 0.16; shootAt(b, T, ctx, 22, BAL().bots.drone.bolt * b.dmgMul, 0.7 * leadOf(), rand(-0.05, 0.05), false, true); }
          if (b.mt >= b.dur) end(b, rand(2.2, 4) / ctx.rateMul);
        } else {
          b.s.attack = 0;
          if (ctx.attack && b.sees && d < 24 && b.cd <= 0) {
            if (!may()) { /* waits its turn */ }
            else if (b.cd2 <= 0 && d < 15 && busy.dive < 1 + (nDrone / 7 | 0) + (FA.more >> 1)) { take(); busy.dive++; begin(b, 'divetell', 0.7 * fair('windup')); say(b, T, 'bot_dive', 0.7); say(b, T, 'bot_alert'); }
            else if (busy.strafe < 1 + (nDrone / 4 | 0) + FA.more) { take(); busy.strafe++; begin(b, 'aim', 0.45 * fair('windup')); b.windAt = clock; say(b, T, 'bot_charge', 0.4); }
          }
        }
      }
      if (b.mode !== 'dive') {
        const h = W.heightAt(b.x, b.z);
        if (h < 6 && wantY < h + 1) wantY = h + 1;
        b.y += (wantY - b.y) * Math.min(1, 2.6 * dt);
      }
      if (b.body3.rotor) b.body3.rotor.rotation.y += dt * 30;
      b.group.rotation.z = clamp(-(b.vx * b.cy - b.vz * b.sy) * 0.055, -0.5, 0.5);
      b.group.rotation.x = b.mode === 'dive' ? clamp(-b.ay * 1.1, -0.2, 0.9) : b.mode === 'divetell' ? -0.35 * b.s.attack : clamp((b.vx * b.sy + b.vz * b.cy) * 0.03, -0.3, 0.3);
    },

    /* THE HENCHMAN ('bruiser'). Quick on his feet: he comes in on a weave, circles at five or six metres with sudden side steps, then drops
       low, his chest cage springs open on the furnace cell (the weak point, straight at you), and he goes: a shoulder tackle along a line that is
       fixed a fifth of a second before. A hit throws you and he backs out at once; a miss leaves him skidding with the cage still open; a
       wall knocks him silly. In reach of his arm he rakes instead. Modes: '' | slam (the rake) | rear (the crouch) | rush (the tackle). */
    bruiser(b, dt, ctx, T, dx, dz, d) {
      const row = rowOf('bruiser'), dy = T.y - b.y, sp = b.speed * ctx.speedMul;
      b.cd -= dt; b.cd2 -= dt;
      if (b.mode === 'slam') {
        const go = b.mt < b.dur && d > 1.7 ? 0.6 : 0;
        steer(b, dx / d * go, dz / d * go, sp, dt, 10); face(b, T.x, T.z, dt, b.mt < b.dur - 0.1 ? 11 : 0);
        b.s.attack = Math.min(1, b.mt / b.dur);
        if (!b.struck && b.mt >= b.dur) {
          b.struck = true; say(b, T, 'bot_bite'); say(b, T, 'melee_swing', 0.7);
          if (d < 2.7 && dy < 2 && dy > -2 && dx * b.sy + dz * b.cy > 0) { hurt(ctx, T, row.claw * b.dmgMul, b.x, b.z, 7); ctx.shake(0.2); F.sparks(b.x + dx / d * 0.9, b.y + 1.3, b.z + dz / d * 0.9, 9, 0xffc060, 7, 0.3); }
        }
        if (b.mt >= b.dur + 0.22) { end(b, rand(0.5, 0.9) / ctx.rateMul); b.backT = rand(0.7, 1.1); }
      } else if (b.mode === 'rear') {
        steer(b, 0, 0, 0, dt, 12);
        b.s.attack = 0; b.s.charge = Math.min(0.98, b.mt / b.dur);
        const lead = Math.max(exposedOf(T) * goalLead(), 0.5 * leadOf()) * Math.min(1, 0.2 + d / RUSH);
        if (b.mt < b.dur - 0.2) { face(b, T.x + T.vx * lead, T.z + T.vz * lead, dt, 10); b.ax = Math.sin(b.yaw); b.az = Math.cos(b.yaw); }
        if ((b.burstT -= dt) <= 0) { b.burstT = 0.1; const n = clamp(d - 1.8, 1.5, 9); F.tracer(b.x + b.ax, b.y + 0.1, b.z + b.az, b.x + b.ax * n, b.y + 0.1, b.z + b.az * n, 0xff5a1a, 0.4, 0.12); F.sparks(b.x - b.ax * 0.6, b.y + 0.1, b.z - b.az * 0.6, 2, 0xffc060, 4, 0.25); }
        if (b.mt >= b.dur) {
          begin(b, 'rush', clamp((d + 3) / RUSH, 0.3, 0.95)); say(b, T, 'bot_leap');
          if (dy > 0.7) { const t = Math.max(0.3, d / RUSH); b.vy = (Math.min(3, dy + 0.3) + 0.5 * GRAV * t * t) / t; }      /* up onto a box after them */
        }
      } else if (b.mode === 'rush') {
        b.s.attack = 0; b.s.charge = 1;
        b.vx = b.ax * RUSH; b.vz = b.az * RUSH;
        if (!b.struck && d < b.r + 0.8 && dy < 2 && dy > -2) {
          b.struck = true; hurt(ctx, T, row.charge * b.dmgMul, b.x - b.ax * 2, b.z - b.az * 2, 14); ctx.shake(0.45); say(b, T, 'slam', 0.8);
          F.sparks(b.x + dx / d * 0.7, b.y + 1.3, b.z + dz / d * 0.7, 14, 0xffc060, 8, 0.35);
          b.vx = -b.ax * 5; b.vz = -b.az * 5; end(b, rand(0.9, 1.5) / ctx.rateMul); b.cd2 = rand(1.6, 2.6) / ctx.rateMul; b.backT = rand(1, 1.5);
        } else if (b.mt > 0.1 && b.blocked) {             /* into a wall: silly for a moment, the cage hanging open */
          b.vx = -b.ax * 3; b.vz = -b.az * 3; end(b, 0.8); b.cd2 = rand(1.5, 2.5); b.stun = 1.2;
          say(b, T, 'slam', 0.8); F.sparks(b.x + b.ax * 0.7, b.y + 1.2, b.z + b.az * 0.7, 16, 0xffd27a, 8, 0.4); F.ring(b.x, b.y + 0.1, b.z, 0xffd27a, 0.6, 2.6, 0.25);
        } else if (b.mt >= b.dur) { end(b, 0.6); b.cd2 = rand(1.4, 2.4) / ctx.rateMul; b.stun = 0.55; b.skid = true; }       /* missed: skids to a stop, open */
      } else {
        b.s.attack = b.s.charge = 0;
        if (b.backT > 0) {                                 /* out again, still facing you, a step to one side */
          b.backT -= dt;
          if (b.blocked) b.strafe = -b.strafe;
          steer(b, -dx / d * 0.85 - dz / d * b.strafe * 0.6, -dz / d * 0.85 + dx / d * b.strafe * 0.6, sp, dt, 8);
          face(b, T.x, T.z, dt, 9);
          if (d > 9) b.backT = 0;
        } else {
          /* the side step: every half second or so a hard cut to the other side */
          if ((b.strafeT -= dt) <= 0 || (b.blocked && b.strafeT < 0.4)) { b.strafe = -b.strafe; b.strafeT = rand(0.38, 0.95); b.dart = 0.24; }
          if (b.dart > 0) b.dart -= dt;
          const cut = b.dart > 0 ? 1.7 : 0.55;
          if (d > 8 || !b.sees || dy > 2.8) { chase(b, T, dt, sp * (b.called ? 1.2 : 1), 9, d > 5 ? b.strafe * cut * 0.6 : 0); face(b, b.x + b.vx + dx / d * 3, b.z + b.vz + dz / d * 3, dt, 9); }
          else {
            const inw = clamp((d - (onPad ? 3.5 : 5)) * 0.5, -1, 1);
            let gx = dx / d * inw - dz / d * b.strafe * cut, gz = dz / d * inw + dx / d * b.strafe * cut;
            const l = Math.max(1, Math.hypot(gx, gz));
            steer(b, gx / l, gz / l, sp * (b.dart > 0 ? 1.1 : 0.8), dt, b.dart > 0 ? 14 : 7);
            face(b, T.x, T.z, dt, 9);
          }
        }
        if (ctx.attack && b.cd <= 0 && !(b.backT > 0)) {
          if (d < 2.7 && dy < 2 && dy > -2) { if (may()) { take(); begin(b, 'slam', Math.max(0.36, 0.38 * fair('windup'))); say(b, T, 'bot_windup', 0.8); } }
          else if (b.cd2 <= 0 && b.sees && d > 3 && d < 11 && dy < 2.8 && dy > -3 && busy.charge < 1 + FA.more + (onPad ? 1 : 0) && may()) { take(); busy.charge++; begin(b, 'rear', Math.max(0.5, 0.55 * fair('windup'))); b.burstT = 0; b.ax = b.sy; b.az = b.cy; say(b, T, 'bot_windup', 1.2); say(b, T, 'bot_alert', 0.7); }
        }
      }
      if (b.body3.legs) { const sw = Math.sin(b.t * 14) * 0.3 * Math.min(1, Math.hypot(b.vx, b.vz) / 3); b.body3.legs[0].position.z = sw; b.body3.legs[1].position.z = -sw; }
    },

    /* the stand-in Junk King, only while js/king.js is missing: walk, slam, volleys, a ring of shot, scuttlers */
    boss(b, dt, ctx, T, dx, dz, d) {
      const row = BAL().bots.boss;
      b.s.rage = b.hp < b.maxHp * 0.5;
      b.cd -= dt;
      if (b.mode === 'slam') {
        steer(b, 0, 0, 0, dt, 10);
        b.s.attack = Math.min(1, b.mt / b.dur);
        if (!b.struck && b.mt >= b.dur) { b.struck = true; say(b, T, 'slam'); ctx.shake(d < 14 ? 0.4 : 0.15); shockRing(b.x, b.y, b.z, 11, 11, row.ring * b.dmgMul); if (d < 6) hurt(ctx, T, row.slam * b.dmgMul, b.x, b.z, 10); }
        if (b.mt >= b.dur + 0.5) end(b, 1.6);
      } else {
        b.s.attack = 0;
        if (d > 6) { W.flowDir(b.x, b.z, T.x, T.z, tmp); steer(b, tmp.x, tmp.z, b.speed * 0.55 * ctx.speedMul * (b.s.rage ? 1.3 : 1), dt, 4); }
        else steer(b, 0, 0, 0, dt, 6);
        face(b, T.x, T.z, dt, 2.5);
        if (ctx.attack && d < 6.5 && b.cd <= 0) { begin(b, 'slam', 0.9); say(b, T, 'bot_windup'); }
      }
      if (b.body3.arms) for (const a of b.body3.arms) a.position.y = 1.35 + b.s.attack * 1.3;
      if (!ctx.attack) return;
      if (b.burst > 0) {
        if ((b.burstT -= dt) <= 0) { b.burst--; b.burstT = 0.22; shootAt(b, T, ctx, 15, 11 * b.dmgMul, 0.3, rand(-0.05, 0.05), false, true); }
        return;
      }
      if ((b.cd2 -= dt) > 0) return;
      b.cd2 = (b.s.rage ? 2.5 : 3.3) / ctx.rateMul;
      const pat = b.pat++ % 3;
      if (pat === 0) { b.burst = b.s.rage ? 7 : 5; b.burstT = 0.6; say(b, T, 'bot_charge'); }
      else if (pat === 1) {
        const n = b.s.rage ? 16 : 12, off = Math.random() * 6.28;
        for (let i = 0; i < n; i++) { const a = off + i / n * 6.283; B.fireShot(b.x + Math.sin(a) * 2.4, 0.9, b.z + Math.cos(a) * 2.4, b.x + Math.sin(a) * 30, 0.9, b.z + Math.cos(a) * 30, 9 * ctx.shotMul, 10 * b.dmgMul, true); }
        A.play('boss', 0.5);
      } else {
        for (let i = 0; i < (b.s.rage ? 4 : 3) && B.list.length < 6; i++) { const a = Math.random() * 6.28, q = { x: b.x + Math.sin(a) * 4.5, z: b.z + Math.cos(a) * 4.5 }; W.resolveCircle(q, 0.7, 0); if (W.heightAt(q.x, q.z) === 0) ctx.spawn('scuttler', q.x, q.z); }
      }
    }
  };
  const isOn = (g) => g.on && g.r <= 0.8;

  /* a heavy hit: the attack is broken off and the robot reels along (dx, dz) */
  function reel(b, seconds, dx, dz) {
    if (b.type === 'bruiser' && b.mode === 'rush') return;         /* nothing but his open core stops a tackle */
    b.stun = Math.max(b.stun, (seconds || 0.4) * (b.type === 'drone' ? 1.2 : 1));
    b.mode = ''; b.mt = 0; b.burst = 0; b.pulse = false; b.s.attack = b.s.charge = 0; b.cd = Math.max(b.cd, 0.7);
    b.vx = (dx || 0) * 7; b.vz = (dz || 0) * 7;
    b.hitT = 1; b.hitNew = true; b.s.hit = 1;
  }
  /* a punch (or a blast). THE PUNCH LOCK IS GONE: the first one breaks the attack and rocks the robot as it always did; for bots.counter.brace
     seconds after it the robot is braced: punches still hurt but neither push it about nor break what it is doing, and as soon as it has its
     feet under it again it ANSWERS (counter() below), whoever else is attacking. */
  B.stagger = function (b, seconds, dx, dz) {
    if (!b || b.dead) return;
    if (b.type === 'boss') { if (SS.king && SS.king.stagger) SS.king.stagger(b, seconds, dx, dz); return; }
    if (b.braceT > 0) {
      if (b.mode !== 'rush' && b.mode !== 'dive' && b.mode !== 'leap') { b.vx = (dx || 0) * 1.5; b.vz = (dz || 0) * 1.5; }
      b.hitT = Math.max(b.hitT, 0.6); b.hitNew = true; b.s.hit = b.hitT;
      if (!b.counter && b.mode === '' && b.stun <= 0) b.counter = 1;
      return;
    }
    reel(b, seconds, dx, dz);
    b.braceT = b.stun + bal('bots.counter.brace', 2.4); b.counter = 1;
  };
  /* the quick answer at arm's length, always announced: a crouch, a glow and a sound for four tenths of a second or more */
  function counter(b, T, d, ctx) {
    b.counter = 0;
    if (!ctx.attack || d > 7 || (!b.sees && d > 3)) return;
    const w = clamp(bal('bots.counter.windup', 0.4) * fair('windup'), 0.36, 0.46);
    b.cd = 0;
    if (b.type === 'scuttler') begin(b, d < 2.8 && Math.abs(T.y - b.y) < 1.8 ? 'bite' : 'crouch', w);
    else if (b.type === 'zapper') {
      begin(b, 'orb', w + 0.05); b.windAt = clock; b.pulse = d < 5;
      if (b.pulse) F.ring(b.x, b.y + 0.1, b.z, 0xc64bff, bal('bots.counter.pulse', 3.2), bal('bots.counter.pulse', 3.2) * 0.9, w + 0.05);
    } else if (b.type === 'drone') begin(b, 'divetell', w);
    else if (b.type === 'bruiser') { b.backT = 0; if (d < 2.9) begin(b, 'slam', w); else { begin(b, 'rear', w + 0.1); b.burstT = 0; b.ax = b.sy; b.az = b.cy; } }
    else return;
    take(); say(b, T, 'bot_alert'); say(b, T, 'bot_windup', 0.6);
  }
  /* wading into a crowd: each punch that lands calls in an idle robot from close by as well, already braced.  (A punch or two on a lone robot costs nothing, as before) */
  if (SS.on) SS.on('melee', (hit, info) => {
    if (!hit || !info || info.kind !== 'robot' || G.mode !== 'play' || guest() || (SS.duel && SS.duel.active)) return;
    const p = G.p, reach = bal('bots.counter.call', 7);
    /* not the nearest one, which is the next to be hit, but the one behind it; in a crowd of four or more, two come */
    let a = null, c = null, e = null, ad = reach, cd = reach, ed = reach, crowd = 0;
    for (let i = 0; i < B.list.length; i++) {
      const o = B.list[i];
      if (o === info.bot || o.dead || o.type === 'boss' || o.spawnT > 0) continue;
      const q = Math.hypot(o.x - p.x, o.z - p.z);
      if (q < 5) crowd++;
      if (o.stun > 0 || o.mode !== '' || o.counter || q >= ed) continue;
      if (q < ad) { e = c; ed = cd; c = a; cd = ad; a = o; ad = q; } else if (q < cd) { e = c; ed = cd; c = o; cd = q; } else { e = o; ed = q; }
    }
    call(c || a);
    if (c && (crowd >= 4 || FA.k >= 0.5)) call(e || a);
  });
  function call(o) { if (o) { o.counter = 1; o.braceT = Math.max(o.braceT, bal('bots.counter.callBrace', 1.5)); } }      /* it is coming, and one fist will not stop it */

  /* THE KING'S HENCHMEN: up to n of them at his sides, now (js/king.js calls it; bots.henchman.max live at once). Returns those that came. */
  B.henchmen = function (boss, n) {
    const out = [];
    if (!boss || boss.dead || guest()) return out;
    let live = 0;
    for (let i = 0; i < B.list.length; i++) if (!B.list[i].dead && B.list[i].type === 'bruiser') live++;
    const max = bal('bots.henchman.max', 4), mul = SS.stage && SS.stage.hpMul ? SS.stage.hpMul() : 1, q = { x: 0, z: 0 };
    for (let k = 0; k < (n || 1) && live < max; k++) {
      for (let tryN = 0; tryN < 10; tryN++) {
        /* his left, his right, then further round behind him */
        const side = (k + tryN) % 2 ? -1 : 1, a = (boss.yaw || 0) + side * (Math.PI / 2 + 0.5 * (tryN >> 1)), r = (boss.r || 2) + 1.6 + 0.9 * (k >> 1);
        const x = boss.x + Math.sin(a) * r, z = boss.z + Math.cos(a) * r;
        q.x = x; q.z = z; W.resolveCircle(q, 0.8, 0.3);
        if (Math.hypot(q.x - x, q.z - z) > 0.6 || W.heightAt(q.x, q.z) > 0.1 || W.hazardAt(q.x, q.z)) continue;
        const b = B.spawn('bruiser', q.x, q.z, { exact: true, hpMul: mul, tier: 0 });
        b.yaw = boss.yaw || 0; b.strafe = side; b.cd = 0.5 + 0.7 * k; b.cd2 = 0.6 + 0.9 * k; b.guard = boss.id;
        out.push(b); live++;
        break;
      }
    }
    return out;
  };

  /* gone without a kill (the king walking off): the body goes back to the pool, the list drops it at the end of the tick */
  B.remove = function (b) {
    if (!b) return;
    b.dead = true; putBody(b);
    if (B.boss === b) B.boss = null;
  };

  B.byId = function (id) { for (let i = 0; i < B.list.length; i++) if (B.list[i].id === id) return B.list[i]; return null; };

  /* nearest living target, held onto until another is clearly closer */
  const solo = { id: 0, x: 0, y: 0, z: 0, vx: 0, vz: 0, low: false, alive: true };
  function pickTarget(b, ctx) {
    const list = ctx.targets;
    if (!list || !list.length) return solo;
    let best = null, bd = 1e9;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.alive === false) continue;
      const d = Math.hypot(t.x - b.x, t.z - b.z) - (t.id === b.tid ? 4 : 0) - (b.type === 'drone' && exposedOf(t) > 0.6 ? 1000 : 0);
      if (d < bd) { bd = d; best = t; }
    }
    if (!best) return solo;
    b.tid = best.id;
    return best;
  }

  /* a rock of the whole body on each hit, turned about the weak point so that the drawn weak point stays in its hit sphere.
     Radians at s.hit = 1, alternating sides; unjolt() takes it off again before the robot next moves */
  const JOLT = { scuttler: 0.26, drone: 0.34, zapper: 0.17, bruiser: 0.16 };
  const jv = new THREE.Vector3(), jw = new THREE.Vector3();
  function jolt(b) {
    const k = JOLT[b.type];
    if (!k || b.jx || !(b.hitT > 0.01)) return;
    const g = b.group, w = b.def.weak || (b.def.weak = b.def.hit.find((h) => h.crit) || b.def.hit[0]);
    jv.set(w.x, w.y, w.z).multiplyScalar(g.scale.x).applyEuler(g.rotation);
    b.jx = -k * b.hitT; b.jz = k * b.hitT * (b.joltSide || 1);
    g.rotation.x += b.jx; g.rotation.z += b.jz;
    jw.set(w.x, w.y, w.z).multiplyScalar(g.scale.x).applyEuler(g.rotation);
    g.position.add(jv.sub(jw));
  }
  function unjolt(b) {
    if (!b.jx) return;
    b.group.rotation.x -= b.jx; b.group.rotation.z -= b.jz; b.jx = b.jz = 0;
  }
  /* a hit that lands: the pose value jumps (body 0.35, weak point 0.7; a stagger is 1) and decays before the next round, and the robot
     is nudged away from it. The nudge is paid from a small budget that refills at a tenth of its speed, so it can never pin it down. */
  function flinch(b, amount, hx, hz, crit) {
    b.hitT = b.type === 'boss' ? 1 : Math.max(crit ? 0.7 : 0.35, Math.min(1, b.hitT + 0.15));
    b.hitNew = true; b.s.hit = b.hitT;
    b.joltSide = -(b.joltSide || -1);
    if (b.type === 'boss' || b.mode === 'rush' || hx === undefined) return;
    const ex = b.x - hx, ez = b.z - hz, l = Math.hypot(ex, ez);
    if (!(l > 0.05)) return;
    const push = Math.min(b.shove, 0.3 * amount / b.maxHp);
    const nx = b.x + ex / l * push, nz = b.z + ez / l * push;
    if (push > 0 && (b.fly || !W.hazardAt(nx, nz))) { b.x = nx; b.z = nz; b.shove -= push; }
  }
  /* weak-point damage within one second adds up: enough of it drops a henchman to a knee, even out of a tackle */
  function coreHit(b, amount, hx, hz) {
    const r = b.core || (b.core = []);
    r.push(clock, amount);
    while (r.length && clock - r[0] > 1) r.splice(0, 2);
    let sum = 0;
    for (let i = 1; i < r.length; i += 2) sum += r[i];
    if (sum < b.maxHp * bal('bots.henchman.coreShare', 0.3) || clock < b.coreNext) return;
    b.coreNext = clock + bal('bots.henchman.coreEvery', 2.5); if (b.mode === 'rush') b.mode = ''; r.length = 0;
    const ex = b.x - hx, ez = b.z - hz, l = Math.hypot(ex, ez) || 1;
    reel(b, bal('bots.henchman.coreStagger', 0.8), ex / l * 0.4, ez / l * 0.4);
  }

  /* the animate state, the model, the warning light and the hit flash */
  function dressFrame(b, dt, T, king) {
    const s = b.s;
    s.t = b.t; s.tier = b.tier;
    const fresh = b.hitNew;                       /* the tick of a hit is posed at its full value, near or far */
    if (fresh) b.hitNew = false;
    else if (b.hitT > 0) b.hitT = Math.max(0, b.hitT - dt * 5);
    s.hit = b.hitT;
    jolt(b);
    if (!king) {
      s.move = Math.min(1, Math.hypot(b.vx, b.vz) / (b.speed || 1));
      s.mode = b.mode === '' && b.stun > 0 ? 'stagger' : b.mode === 'divetell' || b.mode === 'dive' ? 'dive' : b.mode === 'rear' || b.mode === 'rush' ? 'charge' : b.mode;
      if (b.type !== 'boss') s.rage = b.tier === 2;
      s.aim = clamp(Math.atan2(T.y + 1.3 - (b.y + b.def.mid), Math.hypot(T.x - b.x, T.z - b.z) || 1), -0.9, 0.9);
    }
    if (b.flash > 0 && (b.flash -= dt) <= 0) paint(b, 0);
    const spec = b.model && b.model.spec;
    if (spec && spec.animate && !BROKEN[b.type]) {
      /* a far robot is posed every other frame, never under 30 times a second; its place and heading are set every frame */
      b.poseT = (b.poseT || 0) + dt;
      if (!b.body3.far || fresh || b.spawnT > 0 || b.poseT + dt > 1 / 30 + 1e-4) {
        const step = b.poseT; b.poseT = 0;
        try { spec.animate(b.model, s, step); } catch (e) { BROKEN[b.type] = true; console.warn('bot:' + b.type + ' animate failed: ' + e.message); }
      }
    } else if (!b.model) {
      /* the boxes have no animation of their own: crouch and lean sell the wind-up */
      const g = b.group.children[0], a = s.attack, sc = b.def.scale;
      if (g && b.type !== 'drone') {
        g.scale.y = sc * (b.mode === 'crouch' || b.mode === 'bite' ? 1 - 0.35 * a : 1);
        g.rotation.x = b.mode === 'rear' ? -0.28 * a : b.mode === 'rush' ? 0.3 : b.mode === 'leap' ? -0.4 : b.stun > 0 ? -0.22 * Math.min(1, b.stun * 3) : 0;
      }
    }
    const glint = b.body3.glint;
    if (glint) {
      const g = !b.struck && (b.mode === 'crouch' || s.mode === 'crouch' || b.mode === 'bite') ? clamp((s.attack - 0.2) * 1.5, 0, 1) : 0;
      glint.visible = g > 0;
      if (g > 0) {
        local(b, 0, 0.74, 0.74, mz);
        glint.position.set(mz.x, mz.y, mz.z);
        glint.scale.setScalar(Math.min(capAt(camDist(mz.x, mz.y, mz.z), 0.15), 1.8) * Math.sin(g * Math.PI * 0.8));
        glint.material.rotation = g * 1.4;
      }
    }
    const tell = b.body3.tell, a = Math.max(s.attack, s.charge);
    const show = a > 0.02 && !b.struck && b.mode !== 'rush' && b.mode !== 'leap' && b.mode !== 'strafe';
    tell.visible = show;
    if (show) {
      const m = b.def.muzzle;
      local(b, m[0], m[1], m[2], mz);
      tell.position.set(mz.x, mz.y, mz.z);
      const cd = camDist(mz.x, mz.y, mz.z);
      tell.scale.setScalar(Math.min(capAt(cd, b.type === 'boss' ? 0.2 : 0.12), (b.type === 'boss' ? 3 : b.type === 'bruiser' ? 1.3 : b.type === 'zapper' ? 1.7 : b.type === 'drone' ? 0.85 : 1.6) * a * (a > 0.75 ? 1 + 0.35 * Math.sin(b.t * 45) : 1) + 0.2));
      tell.visible = cd > 1.2;
    }
    const cs = colorSafe();
    if (cs !== !!tell.userData.cs) {
      tell.userData.cs = cs;
      tell.material.map = cs ? warnTex() : W.tex.glow; tell.material.color.setHex(cs ? 0xfff6a0 : b.def.tell); tell.material.opacity = 1;
    }
    if (cs && show) {                                   /* a blink that quickens as the blow comes */
      tell.material.opacity = Math.sin(b.t * (a > 0.7 ? 38 : 16)) > -0.35 ? 1 : 0.3;
      tell.scale.multiplyScalar(1.1);
    }
    if (cs || b.body3.weak) weakMark(b, cs);
  }

  B.update = function (dt, ctx) {
    if (guest()) return;                  /* a guest shows the host's robots: B.mirror does that */
    const list = B.list;
    squadOpen = false;
    clock += dt;
    nFoes = 1;
    if (ctx.targets && ctx.targets.length > 1) { nFoes = 0; for (let i = 0; i < ctx.targets.length; i++) if (ctx.targets[i].alive !== false) nFoes++; nFoes = nFoes || 1; }
    solo.x = ctx.tx; solo.y = ctx.ty; solo.z = ctx.tz; solo.vx = ctx.tvx || 0; solo.vz = ctx.tvz || 0; solo.low = ctx.low;
    refreshFair(); findPad(dt);
    trackTurns(ctx.targets, dt); trackCamp(ctx.targets, dt);
    trackAir();
    census();
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.dead) continue;
      b.t += dt;
      unjolt(b);
      b.shove = Math.min(0.1, b.shove + 0.1 * b.speed * dt);
      if (b.asideT > 0) b.asideT -= dt;
      if (b.navT > 0) b.navT -= dt;
      if (b.braceT > 0) b.braceT -= dt;
      const T = pickTarget(b, ctx);
      if (b.spawnT > 0) {
        b.spawnT -= dt;
        const k = clamp(1 - b.spawnT / 0.45, 0.01, 1);
        b.group.visible = b.shadow.visible = b.spawnT < 0.45;
        b.group.scale.setScalar(tierScale(b) * (b.model ? 0.4 + 0.6 * k : k));
        b.s.spawn = k;
        if (b.model) dressFrame(b, dt, T, false);
        trig(b); place(b); b.group.rotation.y = b.yaw;
        continue;
      }
      b.s.spawn = 1;
      const dx = T.x - b.x, dz = T.z - b.z, d = Math.hypot(dx, dz) || 0.001;
      if ((b.losT -= dt) <= 0) { b.losT = 0.2 + b.seed * 0.06; b.sees = W.los(b.x, b.fly ? b.y : b.y + b.def.mid + 0.5, b.z, T.x, T.y + 1.3, T.z); }
      const king = b.type === 'boss' && SS.king && SS.king.update;
      trig(b);
      b.chasing = false;
      if (king) SS.king.update(b, dt, ctx);
      else if (b.stun > 0) {
        b.stun -= dt; b.cd -= dt; b.cd2 -= dt;
        const k = Math.max(0, 1 - 5 * dt); b.vx *= k; b.vz *= k;
        if (b.fly) b.y += Math.sin(b.t * 30) * 0.6 * dt;
        b.s.attack = b.s.charge = 0;
      } else {
        b.mt += dt; b.skid = false;
        heat = campOf(T); onPad = pad.on && !fighting() && inPad(T);
        if (b.counter && (b.mode === '' || b.mode === 'aim')) counter(b, T, d, ctx);
        AI[b.type](b, dt, ctx, T, dx, dz, d);
      }
      const nx = b.x + b.vx * dt, nz = b.z + b.vz * dt;
      if (b.fly || !W.hazardAt(nx, nz)) { b.x = nx; b.z = nz; }
      for (let j = i + 1; j < list.length; j++) {
        const o = list[j];
        if (o.dead || o.fly !== b.fly || o.spawnT > 0.5) continue;
        const ex = o.x - b.x, ez = o.z - b.z, e2 = ex * ex + ez * ez, rr = b.fly ? 2.1 : b.r + o.r;
        if (e2 < rr * rr && e2 > 1e-6 && Math.abs(o.y - b.y) < (b.fly ? 1.2 : 1.5)) {
          const e = Math.sqrt(e2), push = (rr - e) / e * (b.fly ? Math.min(1, 4 * dt) : 1);
          let wb = o.r / (b.r + o.r);
          if (b.type === 'boss') wb = 0; else if (o.type === 'boss') wb = 1;
          b.x -= ex * push * wb; b.z -= ez * push * wb; o.x += ex * push * (1 - wb); o.z += ez * push * (1 - wb);
        }
      }
      if (!b.fly && ctx.attack && b.mode !== 'leap' && b.mode !== 'rush' && Math.abs(T.y - b.y) < 1) {
        const min = b.r + 0.5, px = b.x - T.x, pz = b.z - T.z, pd = Math.hypot(px, pz);
        if (pd < min && pd > 1e-4) { b.x = T.x + px / pd * min; b.z = T.z + pz / pd * min; }
      }
      if (!king) {
        if (!b.fly) {
          /* feet: blocks lower than the body's height are floor, taller ones are walls */
          /* barrels, crates and jammers are solid to them too (a leap goes over) */
          /* last resort only: one that has tried to get somewhere for 6 s and has not moved walks through the props for a moment */
          if (b.chasing && d > 6) {
            if (b.markX === undefined) { b.markX = b.x; b.markZ = b.z; b.markT = 0; }
            if ((b.markT += dt) > 6) { if (Math.hypot(b.x - b.markX, b.z - b.markZ) < 2.2) { b.ghostT = 4; B.ghosts++; } b.markX = b.x; b.markZ = b.z; b.markT = 0; }
          } else if (!b.chasing && b.mode === '') b.markX = undefined;
          if (b.ghostT > 0) b.ghostT -= dt;
          if (b.mode === 'rush') { crush(b); if (b.dead) continue; }
          if (SS.props && SS.props.resolve && b.y < 1.2 && b.mode !== 'leap' && !(b.hopT > 0) && !(b.ghostT > 0)) SS.props.resolve(b, b.r * 0.9);
          const wantX = b.x, wantZ = b.z;
          W.resolveCircle(b, Math.min(1.7, b.r), b.y + 0.3);
          b.blocked = Math.abs(b.x - wantX) + Math.abs(b.z - wantZ) > 0.04;
          if (b.blocked && b.asideT > 0 && (b.wallT = (b.wallT || 0) + dt) > 0.35) { b.aside = -b.aside; b.asideT = 1.4; b.wallT = 0; }   /* that end is a dead end */
          const h = W.heightAt(b.x, b.z), floor = h <= b.y + 0.35 ? h : 0;
          if (b.y > floor || b.vy > 0) {
            b.vy -= GRAV * dt; b.y += b.vy * dt;
            if (b.y <= floor && b.vy <= 0) { b.y = floor; b.vy = 0; }
          } else { b.y = floor; b.vy = 0; }
        } else W.resolveCircle(b, b.r, 5);
      }
      trig(b); place(b); b.group.rotation.y = b.yaw;
      warnOf(b, T, d, ctx);
      dressFrame(b, dt, T, king);
      if (b.type !== 'boss' && G.mode === 'play') lost(b, dt);
    }
    for (let i = list.length - 1; i >= 0; i--) if (list[i].dead) { if (!list[i].dieDur) putBody(list[i]); list.splice(i, 1); }
    for (let i = 0; i < marked.length; i++) if (!marked[i].group.parent) marked[i].weak.visible = false;
    lastOnes(dt, ctx);
    dyingUpdate(dt);
    lodUpdate();
    drawShadows();

    /* shock rings */
    for (let i = 0; i < B.rings.length; i++) {
      const g = B.rings[i];
      if (!g.on) continue;
      const was = g.r;
      g.r += g.speed * dt;
      if (ctx.attack) {
        const list2 = ctx.targets;
        for (let k = 0, n = list2 && list2.length ? list2.length : 1; k < n; k++) {
          const T = list2 && list2.length ? list2[k] : solo;
          if (T.alive === false || g.hit.indexOf(T.id) >= 0) continue;
          const d = Math.hypot(T.x - g.x, T.z - g.z);
          if (d >= was - 0.4 && d <= g.r && T.y - g.y < 0.35 && T.y - g.y > -1) { g.hit.push(T.id); hurt(ctx, T, g.dmg, g.x, g.z, 5); }
        }
      }
      if (g.r >= g.max) g.on = false;
    }

    /* enemy shots */
    for (let i = 0; i < B.shots.length; i++) {
      const s = B.shots[i];
      if (!s.on) continue;
      s.life -= dt; s.age += dt;
      /* stopped by what is solid to sight (the ray), not by the collision height: the yard fence is see-through and shots pass it */
      const sp = Math.hypot(s.vx, s.vy, s.vz) || 1, wall = W.raycast(s.x, s.y, s.z, s.vx / sp, s.vy / sp, s.vz / sp, sp * dt);
      if (wall) { s.x = wall.x; s.y = wall.y; s.z = wall.z; } else { s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; }
      let hit = !!wall || s.life <= 0 || s.y < 0.12, onPlayer = false;
      if (!hit && ctx.attack) {
        const list2 = ctx.targets;
        for (let k = 0, n = list2 && list2.length ? list2.length : 1; k < n; k++) {
          const T = list2 && list2.length ? list2[k] : solo;
          if (T.alive === false) continue;
          if (Math.hypot(s.x - T.x, s.z - T.z) < 0.42 + s.r * 0.7 && s.y > T.y - 0.15 && s.y < T.y + (T.low ? 1.1 : 1.95)) { hit = onPlayer = true; hurt(ctx, T, s.dmg, s.ox, s.oz); break; }
        }
      }
      if (hit) {
        s.on = false; s.m.visible = false;
        /* a burst right on the lens would be the flat disc again: the HUD's damage arrow says it */
        if (!onPlayer && camDist(s.x, s.y, s.z) > 2.5) { F.sparks(s.x, s.y, s.z, 7, s.col, 5, 0.3); F.puff(s.x, s.y, s.z, s.col, 0.4, 1.4, 0.16); }
      } else dressShot(s);
    }
  };

  function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
    const lx = cx - ox, ly = cy - oy, lz = cz - oz, l2 = lx * lx + ly * ly + lz * lz;
    if (l2 < r * r) return 0.01;
    const tca = lx * dx + ly * dy + lz * dz;
    if (tca < 0) return -1;
    const d2 = l2 - tca * tca;
    return d2 > r * r ? -1 : tca - Math.sqrt(r * r - d2);
  }

  /* Calls fn(bot, t, crit) for every robot the ray touches closer than maxT. A weak point sits on the body's surface, so a ray that
     enters the weak-point sphere within a little of the body counts as the weak point. */
  B.rayEach = function (ox, oy, oz, dx, dy, dz, maxT, fn) {
    for (let i = 0; i < B.list.length; i++) {
      const b = B.list[i];
      if (b.dead || b.spawnT > 0.5) continue;
      let best = -1, weak = -1;
      const hit = b.def.hit, ts = tierScale(b);       /* a Heavy robot is drawn larger: its spheres are too */
      trig(b);
      const open = b.type === 'bruiser' && (b.mode === 'rear' || b.mode === 'rush' || b.stun > 0);        /* the cage is open: the cell is easy to hit */
      const low = !open ? 0 : b.mode === 'rear' ? 0.25 * clamp(b.mt * 8, 0, 1) : b.mode === 'rush' ? 0.1 : 0.2;                    /* and it is down there with the crouch */
      for (let k = 0; k < hit.length; k++) {
        const h = hit[k];
        local(b, h.x * ts, h.y * ts - low, h.z * ts, mz);
        const t = raySphere(ox, oy, oz, dx, dy, dz, mz.x, mz.y, mz.z, h.r * ts * (open && h.crit ? 1.45 : 1));
        if (t < 0 || t >= maxT) continue;
        if (h.crit) { if (weak < 0 || t < weak) weak = t; } else if (best < 0 || t < best) best = t;
      }
      if (weak >= 0 && (best < 0 || weak <= best + 0.3)) fn(b, weak, true);
      else if (best >= 0) fn(b, best, false);
    }
  };

  /* Closest robot to the aim line inside a cone. Used for touch and gamepad aim help. */
  B.nearestToAim = function (ox, oy, oz, dx, dy, dz, cosCone, maxD, out) {
    let found = null, best = cosCone;
    for (let i = 0; i < B.list.length; i++) {
      const b = B.list[i];
      if (b.dead || b.spawnT > 0.5) continue;
      const h = b.def.hit[0], ts = tierScale(b);
      trig(b); local(b, h.x * ts, h.y * ts, h.z * ts, mz);
      const lx = mz.x - ox, ly = mz.y - oy, lz = mz.z - oz, l = Math.sqrt(lx * lx + ly * ly + lz * lz);
      if (l > maxD || l < 0.01) continue;
      /* widen the cone by the robot's own size so big or close ones are easy to catch */
      const c = (lx * dx + ly * dy + lz * dz) / l, slack = Math.min(0.25, (h.r * 0.75) / l);
      const eff = Math.min(1, c * (1 - slack * slack * 0.5) + slack * Math.sqrt(Math.max(0, 1 - c * c)));
      if (eff > best && W.los(ox, oy, oz, mz.x, mz.y, mz.z)) {
        best = eff; found = b; out.x = mz.x; out.y = mz.y; out.z = mz.z;
      }
    }
    return found;
  };

  /* ---------- dying ----------
     A kill counts at once (the robot leaves B.list, so score, drop and the wave never wait), but the body stays in B.dying: no brain, no hit
     spheres, s.dying 0..1 driving the model's come-apart, a small burst now and the scrap burst when it is over */
  const DIE = { scuttler: 0.75, drone: 0.8, zapper: 0.8, bruiser: 0.75, boss: 2.5 };
  function die(b) {
    b.dead = true;
    unjolt(b);
    if (B.boss === b) B.boss = null;
    const y = b.fly ? b.y : b.y + b.def.mid;
    b.dieDur = bal('bots.die.' + b.type, DIE[b.type]); b.dieT = 0; b.y0 = b.y; b.popT = 0.25;
    b.spawnT = 0; b.group.visible = b.shadow.visible = true; b.group.scale.setScalar(tierScale(b));
    b.body3.tell.visible = false;
    if (b.body3.glint) b.body3.glint.visible = false;
    if (b.body3.weak) b.body3.weak.visible = false;
    b.s.spawn = 1; b.s.attack = b.s.charge = 0; b.s.hit = 1; b.s.mode = ''; b.s.dying = 0.001;
    B.dying.push(b);
    if (B.dying.length > 24) finish(B.dying.shift());
    F.sparks(b.x, y, b.z, b.type === 'boss' ? 40 : 14, 0xffd27a, 8, 0.35);
    if (camDist(b.x, y, b.z) > 2.5) F.puff(b.x, y, b.z, 0xffb060, 0.3, 1 + b.def.boom * 0.6, 0.14);
    F.scrap(b.x, y, b.z, Math.ceil(b.def.scrapN * 0.25), b.def.scrap, 4 + b.def.boom * 2, 0.14 + b.def.boom * 0.04);
    A.play('kill');
    /* a squadron that loses one breaks up and darts away */
    if (b.fly) for (let i = 0; i < B.list.length; i++) {
      const o = B.list[i];
      if (o === b || o.dead || !o.fly || o.squad !== b.squad || o.mode === 'dive') continue;
      const ex = o.x - b.x, ez = o.z - b.z, l = Math.hypot(ex, ez) || 1;
      o.ax = ex / l; o.az = ez / l; o.scatterT = 0.7; o.mode = ''; o.burst = 0; o.s.attack = 0; o.cd = Math.max(o.cd, 0.8);
    }
  }
  /* the body goes: the scrap burst, and back to the pool */
  function finish(b) {
    const y = b.fly ? b.y : b.y + b.def.mid * 0.7;
    F.explosion(b.x, y, b.z, b.def.boom * 0.8, b.def.color);
    F.scrap(b.x, y, b.z, b.def.scrapN, b.def.scrap, 6 + b.def.boom * 3, 0.2 + b.def.boom * 0.07);
    if (b.def.boom > 1.2) A.play('explode');
    putBody(b);
    /* the boss's model keeps state of its own after it has come apart: the next one gets a new body, built in idle time */
    if (b.type === 'boss') { POOL.boss.length = 0; QUEUE.push('boss'); later(); }
  }
  function dyingUpdate(dt) {
    for (let i = B.dying.length - 1; i >= 0; i--) {
      const b = B.dying[i];
      b.dieT += dt; b.t += dt;
      const k = Math.min(1, b.dieT / b.dieDur), drag = Math.max(0, 1 - 4 * dt);
      b.vx *= drag; b.vz *= drag;
      b.x += b.vx * dt; b.z += b.vz * dt;
      if (b.fly) {                                  /* out of the air: the model drops 1.7 m of its own accord, the group does the rest */
        const floor = (W.heightAt(b.x, b.z) < b.y0 ? W.heightAt(b.x, b.z) : 0) + 0.4;
        b.y = Math.max(Math.min(b.y0, floor + 1.7 * k * k), b.y0 - 11 * b.dieT * b.dieT);
      } else {
        W.resolveCircle(b, Math.min(1.7, b.r), b.y + 0.3);
        const h = W.heightAt(b.x, b.z), floor = h <= b.y + 0.35 ? h : 0;
        if (b.y > floor) { b.vy -= GRAV * dt; b.y = Math.max(floor, b.y + b.vy * dt); }
      }
      if (b.hitT > 0) b.hitT = Math.max(0, b.hitT - dt * 5);
      b.s.dying = Math.max(0.001, k); b.s.hit = b.hitT; b.s.t = b.t; b.s.move = 0; b.s.turn = 0;
      if (b.flash > 0 && (b.flash -= dt) <= 0) paint(b, 0);
      trig(b); place(b); b.group.rotation.y = b.yaw;
      const spec = b.model && b.model.spec;
      if (spec && spec.animate && !BROKEN[b.type]) {
        try { spec.animate(b.model, b.s, dt); } catch (e) { BROKEN[b.type] = true; console.warn('bot:' + b.type + ' animate failed: ' + e.message); }
      } else if (!b.model) { b.group.rotation.z = k * 1.3; b.group.scale.setScalar(tierScale(b) * (1 - 0.4 * k)); }
      b.shadow.scale.setScalar(b.def.r * 3.2 * (1 - 0.6 * k * k));
      /* something inside keeps popping while it comes apart */
      if ((b.popT -= dt) <= 0 && k < 0.9) { b.popT = b.type === 'boss' ? 0.28 : 0.3; F.sparks(b.x + rand(-0.5, 0.5) * b.r, b.y + (b.fly ? 0 : b.def.mid * rand(0.4, 1.3)), b.z + rand(-0.5, 0.5) * b.r, b.type === 'boss' ? 20 : 6, 0xffc060, 6, 0.3); if (b.type === 'boss') A.play('explode', 0.4); }
      if (b.dieT >= b.dieDur + 0.08) { B.dying.splice(i, 1); finish(b); }
    }
  }

  /* The one damage formula (contract 17.2). amount = raw damage of the hit; crit = weak point; pen = the weapon's penetration. */
  B.damage = function (b, amount, hx, hy, hz, crit, pen) {
    if (b.dead) return false;
    /* 19.2: a weak point is one armour step thinner, not armour-free */
    const R = BAL(), cut = Math.max(0, Math.min(3, (b.armor || 0) - (pen || 0) - (crit ? 1 : 0))), raw = amount;
    amount *= R.armor[cut] * (crit ? R.crit : 1);
    b.lastArmored = cut > 0;
    if (guest()) {
      b.flash = 0.07; paint(b, 1); flinch(b, amount, undefined, 0, crit);
      SS.net.send('botDmg', [b.id, raw, crit ? 1 : 0, hx, hy, hz, pen || 0]);
      return amount >= b.hp;
    }
    if (b.type === 'boss' && SS.king && SS.king.onDamage) {            // the boss's brain may take the hit over (contract 17.5)
      const kr = SS.king.onDamage(b, amount, crit);
      if (kr === true) { b.flash = 0.07; paint(b, 1); return false; }
      if (typeof kr === 'number') amount = kr;
    }
    if (b.invuln > 0 || b.invuln === true) { b.flash = 0.07; paint(b, 1); return false; }
    b.hp -= amount; b.flash = 0.07; paint(b, 1); flinch(b, amount, hx, hz, crit);
    F.sparks(hx, hy, hz, crit ? 10 : 5, crit ? 0xffe14a : cut ? 0xaab2c4 : 0x9fefff, 7, 0.3);
    if (b.hp > 0) {
      /* a hit that takes a quarter of its health in one go rocks a small robot off its attack */
      if (amount >= b.maxHp * 0.25 && b.type !== 'boss' && b.type !== 'bruiser' && !(b.braceT > 0)) { const ex = b.x - hx, ez = b.z - hz, l = Math.hypot(ex, ez) || 1; reel(b, 0.25, ex / l * 0.5, ez / l * 0.5); }
      else if (crit && b.type === 'bruiser') coreHit(b, amount, hx, hz);
      return false;
    }
    die(b);
    if (B.onKill) B.onKill(b);
    return true;
  };

  B.clear = function () {
    for (const b of B.list) putBody(b);
    for (const b of B.dying) { putBody(b); if (b.type === 'boss') { POOL.boss.length = 0; QUEUE.push('boss'); later(); } }
    B.list.length = 0; B.dying.length = 0; B.boss = null; squadOpen = false; lastStart = -9; clock = 0; B.lost = 0;
    camps.clear(); foughtAt = -99; pad.on = false; pad.t = 0; FA.wave = -1; lastOn = false; navSum = null; navAt = -9; navBaseAt = -9; navFields.length = 0; B.ghosts = 0;
    for (const s of B.shots) { s.on = false; s.m.visible = false; }
    for (const g of B.rings) g.on = false;
    drawShadows();
  };

  /* ---------- co-op (contract 14): the host's robots as flat arrays of whole numbers (tenths of a metre) ---------- */
  const MODES = ['', 'bite', 'crouch', 'leap', 'orb', 'aim', 'strafe', 'divetell', 'dive', 'slam', 'rear', 'rush', 'stagger', 'enter', 'walk', 'sweep', 'charge', 'dazed', 'cannon', 'roar', 'leave', 'volley'];
  const n10 = (v) => Math.round(v * 10);
  B.snapshot = function () {
    const bots = [], shots = [];
    for (const b of B.list) {
      const m = b.type === 'boss' ? b.s.mode : b.stun > 0 ? 'stagger' : b.mode;
      const row = [b.id, NAMES.indexOf(b.type), n10(b.x), n10(b.y), n10(b.z), n10(b.yaw), Math.ceil(100 * b.hp / b.maxHp), b.tier, Math.max(0, MODES.indexOf(m)), n10(Math.max(b.s.attack, b.s.charge))];
      if (b.type === 'boss') row.push(Math.round(b.maxHp), n10(b.stagger || 0), n10(b.staggered || 0), b.mode === 'hunt' ? 1 : 0);
      bots.push(row);
    }
    for (const s of B.shots) if (s.on && shots.length < 24 * 7) shots.push(n10(s.x), n10(s.y), n10(s.z), n10(s.vx), n10(s.vy), n10(s.vz), (s.big ? 1 : 0) + (s.orange ? 2 : 0) + (s.flak ? 4 : 0));
    return [bots, shots];
  };
  let lastSnap = null;
  const seen = new Set();
  B.mirror = function (snap, dt) {
    if (!snap) return;
    if (snap !== lastSnap) {
      lastSnap = snap; seen.clear();
      for (const r of snap[0]) {
        const type = NAMES[r[1]];
        seen.add(r[0]);
        let b = B.byId(r[0]);
        if (!b) { b = B.spawn(type, r[2] / 10, r[4] / 10, { id: r[0], tier: r[7], instant: true }); b.y = r[3] / 10; }
        b.nx = r[2] / 10; b.ny = r[3] / 10; b.nz = r[4] / 10; b.nyaw = r[5] / 10;
        if (type === 'boss') { b.maxHp = r[10]; b.stagger = r[11] / 10; b.staggered = r[12] / 10; }
        b.hp = r[6] / 100 * b.maxHp; b.mode = MODES[r[8]] || ''; b.s.attack = r[9] / 10; b.s.charge = b.mode === 'orb' || b.mode === 'rear' || b.mode === 'rush' || b.mode === 'volley' ? r[9] / 10 : 0;
        if (b.mode === 'rear' || b.mode === 'rush' || b.mode === 'volley') b.s.attack = 0;
        b.s.mode = b.mode === 'divetell' ? 'dive' : b.mode === 'rear' || b.mode === 'rush' ? 'charge' : b.mode;
        if (type === 'boss') b.mode = r[13] ? 'hunt' : 'showdown';            /* the HUD reads this; the pose is in s.mode */
      }
      for (let i = B.list.length - 1; i >= 0; i--) {
        const g = B.list[i];
        if (seen.has(g.id)) continue;
        if (g.s.mode === 'leave') { g.dead = true; putBody(g); if (B.boss === g) B.boss = null; } else die(g);     /* walking off is not dying */
        B.list.splice(i, 1);
      }
      const s = snap[1];
      for (let i = 0; i < B.shots.length; i++) {
        const q = B.shots[i], k = i * 7;
        if (!q.on) q.age = 0;
        q.on = k < s.length; q.m.visible = q.on; q.n = i;
        if (!q.on) continue;
        q.x = s[k] / 10; q.y = s[k + 1] / 10; q.z = s[k + 2] / 10; q.vx = s[k + 3] / 10; q.vy = s[k + 4] / 10; q.vz = s[k + 5] / 10;
        q.big = !!(s[k + 6] & 1); q.orange = !!(s[k + 6] & 2); q.flak = !!(s[k + 6] & 4); q.r = q.big ? 0.42 : q.orange ? 0.18 : 0.28;
        look(q);
      }
    }
    const k = Math.min(1, 14 * dt);
    for (const b of B.list) {
      const px = b.x, pz = b.z;
      b.t += dt;
      unjolt(b);
      b.x += (b.nx - b.x) * k; b.y += (b.ny - b.y) * k; b.z += (b.nz - b.z) * k; b.yaw += SS.angDiff(b.nyaw, b.yaw) * k;
      b.vx = (b.x - px) / dt; b.vz = (b.z - pz) / dt;
      if (b.type === 'boss') b.s.move = Math.min(1, Math.hypot(b.vx, b.vz) / b.speed);
      else b.s.move = Math.min(1, Math.hypot(b.vx, b.vz) / b.speed);
      trig(b); place(b); b.group.rotation.y = b.yaw;
      guestWarn(b);
      dressFrame(b, dt, solo, true);
      if (b.hitT > 0) b.s.hit = b.hitT;
    }
    for (const s of B.shots) if (s.on) { s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.age += dt; dressShot(s); }
    dyingUpdate(dt);
    lodUpdate();
    drawShadows();
  };
  B.remote = function (kind, data, mate) {
    if (kind !== 'botDmg' || !data) return;
    const b = B.byId(data[0]);
    if (b) B.damage(b, +data[1] || 0, data[3], data[4], data[5], !!data[2], data[6] || 0);
  };

  /* ---------- pickups ---------- */
  const KINDS = P.KINDS = {
    health: { color: 0x5dff8f, label: 'Armor +25' },
    rounds: { color: 0xd9c27a, label: 'SMG rounds' },
    shells: { color: 0xff6a3a, label: 'Scatter shells' },
    cells: { color: 0x39e6ff, label: 'Rail cells' },
    rockets: { color: 0x9ccf4a, label: 'Boom rockets' },
    kit: { color: 0xffc21a, label: 'Upgrade kit' },
    overdrive: { color: 0xffe14a, label: 'Overdrive!' }
  };
  const PNAMES = Object.keys(KINDS), PPOOL = {};
  let pid = 1;
  /* a drop never moves inside itself: its boxes and tubes become one mesh per colour (up to 12 draw calls down to 3) */
  const PGEO = {};
  function mergeStatic(g, kind) {
    let made = PGEO[kind];
    if (!made) {
      const by = [];
      for (const q of g.children) {
        q.updateMatrix();
        const src = q.geometry.index ? q.geometry.toNonIndexed() : q.geometry.clone();
        src.applyMatrix4(q.matrix);
        let e = by.find((o) => o.mat === q.material);
        if (!e) by.push(e = { mat: q.material, pos: [], nor: [] });
        const p = src.attributes.position.array, n = src.attributes.normal.array;
        for (let i = 0; i < p.length; i++) { e.pos.push(p[i]); e.nor.push(n[i]); }
        src.dispose();
      }
      made = PGEO[kind] = by.map((e) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(e.pos, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(e.nor, 3));
        return { geo, mat: e.mat };
      });
    }
    for (let i = g.children.length - 1; i >= 0; i--) g.remove(g.children[i]);
    for (const e of made) g.add(new THREE.Mesh(e.geo, e.mat));
  }
  /* each kind has its own shape, so a drop can be told from across the yard */
  function pickupBody(kind) {
    const K = KINDS[kind], g = new THREE.Group(), main = K.mat, dark = P.dark, white = P.white;
    const box = (m, sx, sy, sz, x, y, z) => { const q = new THREE.Mesh(P.bar, m); q.scale.set(sx, sy, sz); q.position.set(x || 0, y || 0, z || 0); g.add(q); return q; };
    const cyl = (m, r, h, x, y, z, geo) => { const q = new THREE.Mesh(geo || P.cyl, m); q.scale.set(r, h, r); q.position.set(x || 0, y || 0, z || 0); g.add(q); return q; };
    if (kind === 'health') { box(main, 0.5, 0.5, 0.36); for (const z of [-0.2, 0.2]) { box(white, 0.34, 0.1, 0.05, 0, 0, z); box(white, 0.1, 0.34, 0.05, 0, 0, z); } }
    else if (kind === 'rounds') { box(dark, 0.56, 0.34, 0.3); box(main, 0.58, 0.08, 0.32, 0, 0.04, 0); for (let i = -2; i <= 2; i++) { cyl(main, 0.035, 0.14, i * 0.1, 0.24, 0); cyl(white, 0.032, 0.06, i * 0.1, 0.34, 0, P.cone); } }
    else if (kind === 'shells') { for (let i = -1; i <= 1; i++) { cyl(main, 0.09, 0.34, i * 0.2, 0.05, 0); cyl(P.brass, 0.095, 0.12, i * 0.2, -0.18, 0); } box(dark, 0.66, 0.08, 0.14, 0, -0.06, 0); }
    else if (kind === 'cells') { for (const x of [-0.14, 0.14]) { cyl(main, 0.1, 0.34, x, 0, 0); cyl(dark, 0.115, 0.08, x, 0.2, 0); cyl(dark, 0.115, 0.08, x, -0.2, 0); } }
    else if (kind === 'rockets') { cyl(main, 0.13, 0.44, 0, -0.06, 0); cyl(P.brass, 0.13, 0.22, 0, 0.27, 0, P.cone); for (let i = 0; i < 4; i++) { const f = box(dark, 0.02, 0.16, 0.14, Math.cos(i * 1.57) * 0.14, -0.26, Math.sin(i * 1.57) * 0.14); f.rotation.y = -i * 1.57 + 1.57; } }
    else if (kind === 'kit') { box(main, 0.66, 0.34, 0.34); box(dark, 0.68, 0.05, 0.36, 0, 0.07, 0); box(dark, 0.06, 0.14, 0.06, -0.16, 0.23, 0); box(dark, 0.06, 0.14, 0.06, 0.16, 0.23, 0); box(dark, 0.38, 0.05, 0.06, 0, 0.31, 0); for (const z of [-0.18, 0.18]) { box(white, 0.16, 0.05, 0.02, 0, -0.06, z); box(white, 0.05, 0.16, 0.02, 0, -0.06, z); } }
    else g.add(new THREE.Mesh(P.gem, main));
    mergeStatic(g, kind);
    const s = new THREE.Sprite(K.glow); s.scale.setScalar(kind === 'kit' || kind === 'overdrive' ? 3 : 2.1); g.add(s);
    return g;
  }
  P.init = function () {
    P.bar = new THREE.BoxGeometry(1, 1, 1);
    P.cyl = new THREE.CylinderGeometry(1, 1, 1, 14);
    P.cone = new THREE.ConeGeometry(1, 1, 14);
    P.gem = new THREE.OctahedronGeometry(0.5, 0);
    const L = (c, e) => new THREE.MeshLambertMaterial({ color: c, emissive: e });
    P.white = new THREE.MeshBasicMaterial({ color: 0xffffff });
    P.dark = L(0x2a2d3c, 0x101118); P.brass = L(0xd9a441, 0x3a2a08);
    for (const k in KINDS) {
      KINDS[k].mat = L(KINDS[k].color, new THREE.Color(KINDS[k].color).multiplyScalar(0.45));
      KINDS[k].glow = new THREE.SpriteMaterial({ map: W.tex.glow, color: KINDS[k].color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.45 });
      PPOOL[k] = [];
      for (let i = 0, n = k === 'kit' || k === 'overdrive' ? 2 : 4; i < n; i++) PPOOL[k].push(pickupBody(k));
    }
  };
  /* 19.1: nothing of a drop is made at the first kill. One of each kind stands in the scene while B.init compiles it (P.stage), and is
     drawn once into the four-pixel warm-up target (P.warm) so its buffers exist too; the pool hands out bodies that share all of it. */
  let staged = null;
  P.stage = function (on) {
    if (!scene) return;
    if (on && !staged) {
      staged = [];
      for (const k in PPOOL) { const g = PPOOL[k][0]; g.position.set(0, 1, 0); g.visible = true; g.traverse((c) => { c.frustumCulled = false; }); scene.add(g); staged.push(g); }
    } else if (!on && staged) {
      for (const g of staged) { scene.remove(g); g.traverse((c) => { c.frustumCulled = true; }); }
      staged = null;
    }
  };
  P.warm = function () {
    const R = W.renderer, cam = W.camera;
    if (P.warmed || !R || !cam || !scene || G.mode === 'play') return;       /* (in play the first frame that shows a drop does it) */
    P.warmed = true;
    try {
      P.stage(true);
      warmRT = warmRT || new THREE.WebGLRenderTarget(4, 4);
      const old = R.getRenderTarget();
      R.setRenderTarget(warmRT); R.render(scene, cam); R.setRenderTarget(old);
    } catch (e) { /* drawn at first sight instead */ }
    P.stage(false);
  };
  P.spawn = function (kind, x, z, id) {
    if (!KINDS[kind]) return null;
    const g = PPOOL[kind].pop() || pickupBody(kind);
    g.position.set(x, 0.9, z); g.visible = true; scene.add(g);
    const p = { id: id || pid++, kind, x, z, y: W.heightAt(x, z) < 3 ? W.heightAt(x, z) : 0, g, t: Math.random() * 6, life: kind === 'kit' ? 60 : 26 };
    P.list.push(p);
    return p;
  };
  function unpick(i) {
    const p = P.list[i];
    scene.remove(p.g); PPOOL[p.kind].push(p.g); P.list.splice(i, 1);
  }
  P.update = function (dt, px, pz, collect) {
    for (let i = P.list.length - 1; i >= 0; i--) {
      const p = P.list[i];
      p.t += dt; p.life -= dt;
      const dx = px - p.x, dz = pz - p.z, d = Math.hypot(dx, dz);
      /* a drop he cannot use is not pulled (it stuck to him at eye height all through a slide) and is not drawn in his face */
      const no = d < 4 && collect.wants && !collect.wants(p.kind);
      if (d < 4 && d > 0.01 && !no) { const pull = (4 - d) * 4.5 * dt; p.x += dx / d * pull; p.z += dz / d * pull; }
      p.g.position.set(p.x, p.y + 0.85 + Math.sin(p.t * 3) * 0.16, p.z);
      p.g.rotation.y = p.t * 2.2;
      p.g.visible = (p.life > 5 || Math.sin(p.life * 14) > 0) && !(no && d < 2);
      if (d < 1.3 && collect(p.kind, p)) { if (guest()) SS.net.send('pickup', [p.id]); unpick(i); }
      else if (p.life <= 0) unpick(i);
    }
  };
  P.clear = function () { while (P.list.length) unpick(P.list.length - 1); };
  P.snapshot = function () { const out = []; for (const p of P.list) out.push(p.id, PNAMES.indexOf(p.kind), n10(p.x), n10(p.z)); return out; };
  P.mirror = function (snap) {
    if (!snap) return;
    for (let i = P.list.length - 1; i >= 0; i--) { let found = false; for (let k = 0; k < snap.length; k += 4) if (snap[k] === P.list[i].id) { found = true; break; } if (!found) unpick(i); }
    for (let k = 0; k < snap.length; k += 4) if (!P.list.some((p) => p.id === snap[k])) P.spawn(PNAMES[snap[k + 1]], snap[k + 2] / 10, snap[k + 3] / 10, snap[k]);
  };
  P.remote = function (kind, data) {
    if (kind !== 'pickup' || !data) return;
    for (let i = 0; i < P.list.length; i++) if (P.list[i].id === data[0]) { unpick(i); return; }
  };
})();
