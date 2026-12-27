/* Scrap Storm: the rules of the 1v1 arena (contract 19.4). Loads after js/stage.js; everything later is reached lazily.

   Each page runs its own copy and is the authority on its own player: position, armour, death. The SHOOTER decides a hit
   (hitFoe), the VICTIM applies it (onNet 'hit') and reports its own death ('died'); my score is the other side's deaths.

   API (19.4): start({ foe, spawn }), end(reason), update(dt), onNet(kind, data), hitFoe(mate, raw, crit, weaponId, x, y, z),
     active, state 'countdown'|'live'|'respawn'|'over', score {me, foe}, firstTo, countdown, respawnT, safeT. Mirror: G.duel.
   Additions: rematch()  (the result screen's button: both players must press it)
              rocket(id, x, y, z, vx, vy, vz) and boom(id, x, y, z)  (weapons.js calls them for MY rocket: its launch and its
              burst; the opponent draws a copy from them).
   G.duel: countdown and respawnT are seconds left (show Math.ceil); result is null | 'win' | 'lose' | 'draw';
     rematch is { me, foe }. In a duel armour climbs back by itself: duel.regen { delay, rate, floor } (also D.regenFloor).
   RESPAWN: the farthest spawn the opponent's eye cannot see, at least duel.spawnMin (15) m from them (pickSpawn; after a
   trade the two pages still take different ones). The opponent's feet are heard within duel.hearRange (24) m.
   COVER BEATS LAG (bullets only): a shot that arrives after I have been out of the shooter's sight for duel.coverGrace
   seconds does nothing (D.refused counts them). 0 switches the rule off.
   Events: duel('countdown', n), duel('start'), duel('kill', {by, weapon}), duel('respawn', s),
     duel('over', {win, draw, forfeit}), duel('end', reason). */
(function () {
  'use strict';
  const SS = window.SS, W = SS.world, PL = SS.player, I = SS.input, G = SS.game, p = G.p;

  const DMG = { pistol: 1, smg: 0.85, shotgun: 0.55, rail: 0.5, launcher: 0.4, melee: 1 };
  const bal = (k, d) => (SS.bal ? SS.bal('duel.' + k, d) : d);
  const play = (name, vol, pan) => { if (SS.audio) SS.audio.play(name, vol, pan); };
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const finite3 = (o) => o && isFinite(o.x) && isFinite(o.y) && isFinite(o.z);

  const D = SS.duel = {
    active: false, state: 'over', score: { me: 0, foe: 0 }, firstTo: 7, countdown: 0, respawnT: 0, safeT: 0, result: null
  };
  const M = G.duel = { on: false, state: 'over', me: 0, foe: 0, firstTo: 7, foeName: '', countdown: 0, respawnT: 0, safeT: 0, result: null, rematch: { me: false, foe: false } };

  let foeRef = null, spawnOpt, fresh = false, lastN = 4, foeSafe = 0, verdict = 0, lastBy = null, lastWeapon = null, shotSeq = null;
  const hold = { x: 0, y: 0, z: 0, vy: 0 };
  const seen = typeof WeakSet === 'function' ? new WeakSet() : null;     /* one message, however many ways it is delivered */

  /* ---------- the opponent ---------- */
  function foe() {
    const list = SS.net && SS.net.mates;
    if (list && list.length) { for (const m of list) if (m.foe) return m; return list[0]; }
    return typeof foeRef === 'object' ? foeRef : null;
  }
  const myId = () => (SS.net && (SS.net.myId || (SS.net.lobby && SS.net.lobby.me && SS.net.lobby.me.id))) || 'me';
  const foeId = () => { const f = foe(); return f ? f.id : typeof foeRef === 'string' ? foeRef : 'foe'; };
  const send = (kind, data) => { if (SS.net && SS.net.send) SS.net.send(kind, data); };

  /* ---------- armour comes back between fights ---------- */
  let regen = { delay: 5, rate: 25, floor: 100 };
  function readRegen() {
    const r = bal('regen', regen) || regen;
    regen = { delay: num(r.delay, 5), rate: num(r.rate, 25), floor: num(r.floor, 100) };
    D.regenFloor = M.regenFloor = regen.floor;
  }
  function heal(dt) {
    if (D.state === 'live' && p.alive !== false && p.sinceHurt > regen.delay && p.hp < regen.floor) p.hp = Math.min(regen.floor, p.hp + regen.rate * dt);
  }

  /* ---------- cover beats lag ----------
     The shooter aims at where I was: on a slow link, well over half a second ago. Without a limit I die behind a wall I had
     already reached. So I keep a short trail of where I have just been, and a bullet counts only if the shooter's eye could
     see some of me, now or within the last `grace` seconds. Rockets (they burst round corners) and punches are not asked. */
  const BULLET = { pistol: 1, smg: 1, shotgun: 1, rail: 1 };
  const trail = [];                                   /* { t, x, y, z, eye }, oldest first */
  let clock = 0, grace = 0.3;
  function mark() {
    const last = trail[trail.length - 1];
    if (!last || clock - last.t >= 0.04) trail.push({ t: clock, x: p.x, y: p.y, z: p.z, eye: p.eyeH || 1.6 });
    while (trail.length && clock - trail[0].t > grace + 0.05) trail.shift();
  }
  function seenAt(ex, ey, ez, q) {
    const d = Math.hypot(q.x - ex, q.z - ez) || 1, sx = -(q.z - ez) / d * 0.4, sz = (q.x - ex) / d * 0.4;     /* a shoulder's width, across their view */
    const chest = q.y + Math.min(1.0, q.eye);
    return W.los(ex, ey, ez, q.x, q.y + q.eye + 0.1, q.z) || W.los(ex, ey, ez, q.x, chest, q.z) || W.los(ex, ey, ez, q.x, q.y + 0.35, q.z) ||
      W.los(ex, ey, ez, q.x + sx, chest, q.z + sz) || W.los(ex, ey, ez, q.x - sx, chest, q.z - sz);
  }
  function behindCover(d) {
    if (!(grace > 0) || !W.los || BULLET[d.weapon] !== 1 || !isFinite(d.fx) || !isFinite(d.ey) || !isFinite(d.fz)) return false;
    if (seenAt(d.fx, d.ey, d.fz, { x: p.x, y: p.y, z: p.z, eye: p.eyeH || 1.6 })) return false;
    for (let i = trail.length - 1; i >= 0; i--) if (clock - trail[i].t <= grace && seenAt(d.fx, d.ey, d.fz, trail[i])) return false;
    return true;
  }

  /* ---------- places ---------- */
  function spawns() {
    if (W.duel && W.duel.spawns && W.duel.spawns.length) return W.duel.spawns;
    return yard().spawns;
  }
  function pickupList() {
    if (W.duel && W.duel.pickups && (!W.layout || W.layout === 'arena')) return W.duel.pickups;
    return yard().pickups;
  }
  /* a build without the arena: the duel runs in the yard, on open cells */
  let yardSet = null;
  function yard() {
    if (yardSet) return yardSet;
    const z = (W.zones && W.zones[W.zone]) || { cx: 0, cz: 0 };
    const free = (dx, dz) => {
      let x = z.cx + dx, y = z.cz + dz;
      if (W.heightAt(x, y) > 0 && W.randomFree) { const f = W.randomFree(x, y, 0); x = f.x; y = f.z; }
      return { x, y: W.heightAt(x, y), z: y };
    };
    const s = [[-16, -16], [16, 16], [16, -16], [-16, 16], [0, -18], [0, 18]].map((q) => Object.assign(free(q[0], q[1]), { yaw: Math.atan2(q[0], q[1]) }));
    const k = [['armor', 0, 0, 30], ['armor', -12, 0, 20], ['armor', 12, 0, 20], ['shells', 0, -10, 25], ['cells', 0, 10, 25], ['rockets', 7, 7, 25]]
      .map((q) => Object.assign(free(q[1], q[2]), { kind: q[0], every: q[3] }));
    return (yardSet = { spawns: s, pickups: k });
  }
  /* Where I come back (a pure function of where the opponent is: no dice, the first of equals in the list wins). The farthest
     spawn their eye cannot see that is at least duel.spawnMin away; when there is none, the farthest by distance. Their eye
     is taken standing: from a slide they are up again in a moment. */
  function pickSpawn(o) {
    const list = spawns(), oy = num(o.y, 0), ey = oy + num(PL.EYE, 1.62), min = bal('spawnMin', 15);
    let far = list[0], fd = -1, best = null, bd = -1;
    for (const s of list) {
      const sy = num(s.y, 0), d = Math.hypot(s.x - o.x, sy - oy, s.z - o.z);
      if (d > fd) { fd = d; far = s; }
      if (d >= min && d > bd && W.los && !seenAt(o.x, ey, o.z, { x: s.x, y: sy, z: s.z, eye: num(PL.EYE, 1.62) })) { bd = d; best = s; }
    }
    return best || far;
  }
  D.pickSpawn = pickSpawn;                            /* tests */
  /* my respawn. p is still where I fell. */
  function respawnSpot() {
    const f = foe();
    if (!f || !isFinite(f.x) || !isFinite(f.z)) return pickSpawn(p);      /* practice: away from where I fell */
    if (f.alive !== false) return pickSpawn(f);
    /* Both down (a trade): each page would pick from the other's body, and two bodies close together give the same spot.
       So the lower id picks as usual, and the higher id works out that pick and keeps out of its sight. */
    return String(myId()) < String(foeId()) ? pickSpawn(f) : pickSpawn(pickSpawn(p));
  }
  function startSpawn() {
    const list = spawns();
    let s = spawnOpt;
    if (Array.isArray(s)) s = s[String(myId()) < String(foeId()) ? 0 : 1];      /* both pages get the same pair: take different ends */
    if (s && typeof s === 'object') return s;
    if (typeof s !== 'number') s = String(myId()) < String(foeId()) ? 0 : 1;
    return list[((s % list.length) + list.length) % list.length];
  }

  /* ---------- pickups on timers ---------- */
  const LOOK = { armor: 0x3fd6ff, shells: 0xff8a2a, cells: 0xb678ff, rockets: 0xff4038, rounds: 0xf0c030 };     /* the colours of the arena's floor pads */
  const items = [];                  /* { kind, x, y, z, every, amount, t (0 = there to take), g } */
  const shapes = {};                 /* kind -> a pool of meshes, built before the fight, never during it */
  let geo = null;
  function mesh(kind) {
    if (!window.THREE || !W.scene) return null;
    if (!geo) geo = { box: new THREE.BoxGeometry(1, 1, 1), cyl: new THREE.CylinderGeometry(1, 1, 1, 12), cone: new THREE.ConeGeometry(1, 1, 12), ring: new THREE.TorusGeometry(0.5, 0.035, 6, 24) };
    const c = LOOK[kind] || 0xffffff, g = new THREE.Group(), body = new THREE.Group();
    const lit = new THREE.MeshLambertMaterial({ color: c, emissive: new THREE.Color(c).multiplyScalar(0.55) });
    const dark = new THREE.MeshLambertMaterial({ color: 0x2a2d3c, emissive: 0x101118 });
    const parts = new Map();                           /* one merged mesh per material: two draw calls a pickup, not five */
    const add = (ge, m, sx, sy, sz, x, y, z) => {
      const src = ge.index ? ge.toNonIndexed() : ge.clone();
      src.scale(sx, sy, sz); src.translate(x || 0, y || 0, z || 0);
      let e = parts.get(m); if (!e) parts.set(m, e = { pos: [], nor: [] });
      const at = src.attributes.position.array, n = src.attributes.normal.array;
      for (let i = 0; i < at.length; i++) { e.pos.push(at[i]); e.nor.push(n[i]); }
      src.dispose();
    };
    if (kind === 'armor') { add(geo.box, dark, 0.46, 0.56, 0.16); for (const z of [-0.1, 0.1]) { add(geo.box, lit, 0.32, 0.11, 0.04, 0, 0, z); add(geo.box, lit, 0.11, 0.38, 0.04, 0, 0, z); } }
    else if (kind === 'shells') { for (let i = -1; i <= 1; i++) add(geo.cyl, lit, 0.09, 0.36, 0.09, i * 0.2); add(geo.box, dark, 0.64, 0.1, 0.2, 0, -0.14); }
    else if (kind === 'cells') { for (const x of [-0.14, 0.14]) { add(geo.cyl, lit, 0.1, 0.34, 0.1, x); add(geo.cyl, dark, 0.115, 0.08, 0.115, x, 0.2); add(geo.cyl, dark, 0.115, 0.08, 0.115, x, -0.2); } }
    else if (kind === 'rockets') { add(geo.cyl, lit, 0.13, 0.44, 0.13, 0, -0.06); add(geo.cone, dark, 0.13, 0.22, 0.13, 0, 0.27); add(geo.box, dark, 0.4, 0.14, 0.03, 0, -0.24); }
    else { add(geo.box, dark, 0.5, 0.3, 0.28); add(geo.box, lit, 0.52, 0.09, 0.3, 0, 0.05); }
    parts.forEach((e, m) => {
      const b = new THREE.BufferGeometry();
      b.setAttribute('position', new THREE.Float32BufferAttribute(e.pos, 3));
      b.setAttribute('normal', new THREE.Float32BufferAttribute(e.nor, 3));
      body.add(new THREE.Mesh(b, m));
    });
    g.add(body);
    if (!W.duel) {                                    /* the arena paints its own pads; in the yard a ring says "something comes back here" */
      const ring = new THREE.Mesh(geo.ring, new THREE.MeshBasicMaterial({ color: c }));
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.06;
      g.add(ring);
    }
    g.userData.body = body;
    return g;
  }
  function clearItems() {
    for (const it of items) if (it.g) { W.scene.remove(it.g); shapes[it.kind].push(it.g); }
    items.length = 0;
  }
  function buildItems() {
    clearItems();
    for (const q of pickupList()) {
      const pool = shapes[q.kind] || (shapes[q.kind] = []);
      const g = pool.pop() || mesh(q.kind), every = num(q.every, 25);
      if (g) { g.position.set(q.x, num(q.y, 0), q.z); g.userData.body.visible = true; W.scene.add(g); }
      items.push({ kind: q.kind, x: q.x, y: num(q.y, 0), z: q.z, every, amount: num(q.amount, q.kind === 'armor' ? (every >= 30 ? bal('armor', 50) : bal('armorSmall', 25)) : 0), t: 0, g });
    }
  }
  function take(it) {
    if (it.kind === 'armor') {
      const max = SS.bal ? SS.bal('player.hp', 100) : 100;
      if (p.hp >= max) return false;
      p.hp = Math.min(max, p.hp + it.amount);
      play('heal');
    } else {
      if (!SS.weapons || !SS.weapons.give || !SS.weapons.give(it.kind)) return false;
      play('pickup');
    }
    SS.emit('pickup', it.kind);
    return true;
  }
  let spin = 0;
  function updateItems(dt) {
    spin += dt;
    for (const it of items) {
      if (it.t > 0) it.t = Math.max(0, it.t - dt);
      else if (D.state === 'live' && Math.hypot(p.x - it.x, p.z - it.z) < 1.3 && Math.abs(p.y - it.y) < 1.8 && take(it)) { it.t = it.every; send('took', { i: items.indexOf(it), kind: it.kind }); }
      if (it.g) { const b = it.g.userData.body; b.visible = it.t <= 0 && (Math.hypot(p.x - it.x, p.z - it.z) > 2 || (it.kind === 'armor' ? p.hp < 100 : !SS.weapons || !SS.weapons.wants || SS.weapons.wants(it.kind))); b.position.y = 0.85 + Math.sin(spin * 3) * 0.12; b.rotation.y = spin * 2.2; }
    }
  }

  /* ---------- the opponent's rockets: a copy to see and dodge; the damage comes as a 'hit' ---------- */
  const rockets = [];
  function rocketSlot() {
    for (const r of rockets) if (!r.on) return r;
    const r = { on: false, id: null, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, tr: 0, m: null };
    if (window.THREE && W.scene) {
      r.m = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.6, 8), new THREE.MeshBasicMaterial({ color: 0xff7a3d }));
      r.m.geometry.rotateX(Math.PI / 2);
      r.m.visible = false; W.scene.add(r.m);
    }
    rockets.push(r);
    return r;
  }
  rocketSlot(); rocketSlot();
  const burst = [];                                   /* ids already burst, so a late 'boom' does not burst twice */
  function explode(x, y, z, id) {
    if (id !== undefined) { burst.push(id); if (burst.length > 12) burst.shift(); }
    if (SS.fx && SS.fx.explosion) SS.fx.explosion(x, y, z, 1.7, 0xff7a3d);
    play('explode', Math.max(0.3, 1 - Math.hypot(p.x - x, p.z - z) / 50));
    const near = 1 - Math.hypot(p.x - x, p.y + 1 - y, p.z - z) / 8;
    if (near > 0 && PL.shake) PL.shake(0.3 * near);
  }
  function stopRocket(r) { r.on = false; if (r.m) r.m.visible = false; }
  function updateRockets(dt) {
    for (const r of rockets) {
      if (!r.on) continue;
      const v = Math.hypot(r.vx, r.vy, r.vz) || 1, step = v * dt, dx = r.vx / v, dy = r.vy / v, dz = r.vz / v;
      const wall = W.raycast && W.raycast(r.x, r.y, r.z, dx, dy, dz, step);
      const atMe = p.alive && Math.hypot(p.x - r.x, p.y + 1 - r.y, p.z - r.z) < 0.8;
      if (wall || atMe || (r.t -= dt) <= 0) { const t = wall ? wall.t : 0; stopRocket(r); explode(r.x + dx * t, r.y + dy * t, r.z + dz * t, r.id); continue; }
      r.x += r.vx * dt; r.y += r.vy * dt; r.z += r.vz * dt;
      if (r.m) r.m.position.set(r.x, r.y, r.z);
      if ((r.tr -= dt) <= 0 && SS.fx) {
        r.tr = 0.03;
        if (SS.fx.sparks) SS.fx.sparks(r.x - dx * 0.6, r.y - dy * 0.6, r.z - dz * 0.6, 1, 0xffa040, 1.2, 0.3, 0);
        if (SS.fx.smoke) SS.fx.smoke(r.x - dx * 0.6, r.y - dy * 0.6, r.z - dz * 0.6, 0.22, 0.55);
      }
    }
  }

  D.rocket = (id, x, y, z, vx, vy, vz) => { if (D.active) send('rocket', typeof id === 'object' ? id : { id, x, y, z, vx, vy, vz }); };
  D.boom = (id, x, y, z) => { if (D.active) send('boom', typeof id === 'object' ? id : { id, x, y, z }); };

  /* ---------- the match ---------- */
  function mirror() {
    M.on = D.active; M.state = D.state; M.me = D.score.me; M.foe = D.score.foe; M.firstTo = D.firstTo;
    M.countdown = D.countdown; M.respawnT = D.respawnT; M.safeT = D.safeT; M.result = D.result;
    const f = foe(); if (f && f.name) M.foeName = f.name;
  }

  /* armour, magazines and reserves as every life starts: all five guns, Mk I */
  function loadout() {
    const WP = SS.weapons;
    let top = 1;
    if (G.WEAPONS) for (const w of G.WEAPONS) top = Math.max(top, w.unlock);
    G.wave = top;                                     /* every gun is "unlocked"; below the wave of the Twin Rivets */
    if (!WP) return;
    WP.reset();
    if (G.ws.akimbo && WP.setAkimbo) WP.setAkimbo(false);
    const start = bal('start', { shells: 6, cells: 3, rockets: 2 }), a = G.ws.ammo;
    a.rounds = SS.bal ? SS.bal('ammo.rounds.start', 120) : 120;
    a.shells = num(start.shells, 6); a.cells = num(start.cells, 3); a.rockets = num(start.rockets, 2);
  }
  function place(s, safe) {
    PL.respawn(s.x, s.y || 0, s.z, s.yaw || 0);
    p.pitch = 0; p.hp = SS.bal ? SS.bal('player.hp', 100) : 100; p.alive = true; p.hurtT = 0; p.sinceHurt = 99; p.shake = 0; p.od = 0;
    p.safeT = D.safeT = safe;
    hold.x = p.x; hold.y = p.y; hold.z = p.z; hold.vy = 0;
    lastBy = lastWeapon = null;
    trail.length = 0;                                 /* where the last life stood is not where this one can be shot */
  }
  /* the arena, an empty world, my player at my end */
  function setup() {
    if (W.setLayout) W.setLayout('arena');
    if (W.resetFlow) W.resetFlow();
    if (SS.bots && SS.bots.clear) SS.bots.clear();
    if (SS.bots && SS.bots.shotsClear) SS.bots.shotsClear();
    if (SS.pickups && SS.pickups.clear) SS.pickups.clear();
    if (SS.props && SS.props.clear) SS.props.clear();
    if (SS.fx && SS.fx.clear) SS.fx.clear();
    if (SS.grapple && SS.grapple.reset) SS.grapple.reset();
    for (const r of rockets) stopRocket(r);
    G.boss = null; G.diff = 'normal';
    if (G.DIFFS && (!G.D || G.D.dmg !== 1)) G.D = G.DIFFS.normal;      /* players hurt each other the same whatever was picked on the title */
    if (PL.reset) PL.reset();
    loadout();
    place(startSpawn(), 0);
    buildItems();
  }
  function begin() {
    D.score.me = D.score.foe = 0; D.result = null;
    D.firstTo = bal('firstTo', 7);
    readRegen();
    grace = num(bal('coverGrace', 0.3), 0.3); D.refused = 0;
    D.state = 'countdown'; D.countdown = bal('countdown', 3); D.respawnT = 0;
    M.rematch.me = M.rematch.foe = false;
    lastN = Math.ceil(D.countdown) + 1; foeSafe = 0; verdict = 0; shotSeq = null; burst.length = 0;
    setup();
    mirror();
  }

  D.start = function (opt) {
    opt = opt || {};
    foeRef = opt.foe || null; spawnOpt = opt.spawn;
    D.active = true; fresh = true;
    wrapGameOver();
    D.practice = !!opt.practice;
    M.foeName = opt.practice ? 'Practice' : (foeRef && foeRef.name) || (opt.foe && SS.net && SS.net.mates && SS.net.mates[0] && SS.net.mates[0].name) || 'Opponent';
    if (G.mode !== 'play') G.mode = 'play';
    begin();
  };

  D.end = function (reason) {
    if (!D.active) return;
    if ((reason === 'timeout' || reason === 'forfeit' || reason === 'foeLeft') && D.state !== 'over') over(true, false, true);
    D.active = false; D.state = 'over'; D.countdown = D.respawnT = D.safeT = 0;
    p.safeT = 0;
    clearItems();
    for (const r of rockets) stopRocket(r);
    if (SS.weapons && SS.weapons.clear) SS.weapons.clear();
    if (W.setLayout && reason !== 'restart') { W.setLayout('yard'); if (W.resetFlow) W.resetFlow(); }
    mirror();
    SS.emit('duel', 'end', reason);
  };

  function over(win, draw, forfeit) {
    D.state = 'over'; D.respawnT = D.countdown = 0; verdict = 0;
    D.result = draw ? 'draw' : win ? 'win' : 'lose';
    hold.x = p.x; hold.y = p.y; hold.z = p.z;
    for (const r of rockets) stopRocket(r);
    play(win && !draw ? 'wave' : 'over');
    mirror();
    SS.emit('duel', 'over', { win: win && !draw, draw: !!draw, forfeit: !!forfeit });
  }
  /* Both pages count the same deaths. Before I call the match lost, a moment's wait: their death may still be on the wire,
     so both pages end on the same score, and two last deaths read as a draw on BOTH, not a loss on both. */
  function checkWin() {
    const me = D.score.me >= D.firstTo, them = D.score.foe >= D.firstTo;
    if (me) over(true, them);
    else if (them && !verdict) verdict = bal('verdict', 0.6);
  }

  D.rematch = function () {
    if (!D.active || D.state !== 'over' || M.rematch.me) return;
    M.rematch.me = true;
    send('rematch', {});
    if (M.rematch.foe) begin();
  };

  /* ---------- my death ---------- */
  SS.on('die', () => {
    if (!D.active || D.state !== 'live') return;
    D.score.foe++;
    D.state = 'respawn'; D.respawnT = bal('respawn', 2.5);
    hold.x = p.x; hold.y = p.y; hold.z = p.z;
    const weapon = lastWeapon || 'launcher', by = lastBy || myId();     /* no hit to blame: my own rocket */
    send('died', { by, weapon });
    SS.emit('duel', 'kill', { by: 'foe', weapon });
    SS.emit('duel', 'respawn', D.respawnT);
    checkWin();
    mirror();
  });
  /* dying in a duel is not the end of the run */
  let wrapped = null;
  function wrapGameOver() {
    if (G.onGameOver === wrapped && wrapped) return;
    const run = G.onGameOver;
    wrapped = G.onGameOver = function () { if (!D.active && run) return run.apply(this, arguments); };
  }

  /* ---------- damage out ---------- */
  D.hitFoe = function (mate, rawDamage, crit, weaponId, x, y, z) {
    if (!D.active || D.safeT > 0 || !(rawDamage > 0)) return 0;
    if (D.state !== 'live' && !(D.state === 'respawn' && weaponId === 'launcher')) return 0;     /* a rocket already in the air still counts */
    const m = mate || foe();
    if ((m && m.alive === false) || foeSafe > 0) return 0;          /* down or just back: no damage and no marker to mislead */
    const dmg = Math.round(rawDamage * bal('dmg.' + weaponId, DMG[weaponId] !== undefined ? DMG[weaponId] : 1) * (crit ? bal('head', 1.5) : 1) * 10) / 10;
    send('hit', { dmg, crit: !!crit, weapon: weaponId, x: num(x, 0), y: num(y, 0), z: num(z, 0), fx: p.x, fz: p.z, ey: p.y + (p.eyeH || 1.6) });
    play(crit ? 'crit' : 'hit');
    if (SS.hud && SS.hud.hitmark) SS.hud.hitmark(false, !!crit, false);
    if (SS.mates && SS.mates.flash && m) SS.mates.flash(m);
    SS.emit('hit', m, false, !!crit, false);
    return dmg;
  };

  /* ---------- what arrives (from the other page: every field is checked) ---------- */
  const IN = {
    hit(d) {
      if (D.state !== 'live' || D.safeT > 0 || !(d.dmg > 0) || !isFinite(d.dmg)) return;
      if (behindCover(d)) { D.refused++; return; }     /* I was already round the corner: not dead on their late picture of me */
      lastBy = foeId(); lastWeapon = typeof d.weapon === 'string' ? d.weapon : null;
      const mode = G.mode, f = foe(), k = G.D && G.D.dmg ? G.D.dmg : 1;
      if (mode === 'pause') G.mode = 'play';          /* a pause menu is not a shield */
      /* PL.hurt tells the HUD which way it came from */
      PL.hurt(Math.min(400, d.dmg) / k, num(d.fx, f ? f.x : p.x), num(d.fz, f ? f.z : p.z), 0);
      if (mode === 'pause') G.mode = mode;
      mirror();
    },
    died(d) {
      if (D.state === 'countdown' || D.state === 'over') return;
      D.score.me++;
      /* They are safe for `safe` seconds after THEIR respawn, and hold that themselves. My block only spares me a false
         marker, and it must not run past theirs: their death reached me late and my shots reach them late, so take the round
         trip off it. Left in, a slow link gives whoever just respawned a free first shot. */
      const rtt = num(SS.net && SS.net.sync && SS.net.sync.rtt, 0);
      foeSafe = bal('respawn', 2.5) + bal('safe', 1) - (rtt > 0 && rtt < 3 ? Math.min(rtt, bal('safe', 1)) : 0);
      play('kill');
      if (SS.hud && SS.hud.hitmark) SS.hud.hitmark(true, false, false);
      SS.emit('duel', 'kill', { by: 'me', weapon: typeof d.weapon === 'string' ? d.weapon : null });
      checkWin();
      mirror();
    },
    rocket(d) {
      if (D.state === 'countdown' || D.state === 'over' || !finite3(d) || !isFinite(d.vx + d.vy + d.vz)) return;
      const r = rocketSlot();
      r.on = true; r.id = d.id; r.x = d.x; r.y = d.y; r.z = d.z; r.vx = d.vx; r.vy = d.vy; r.vz = d.vz; r.t = 4; r.tr = 0.05;
      if (r.m) { r.m.position.set(d.x, d.y, d.z); r.m.lookAt(d.x + d.vx, d.y + d.vy, d.z + d.vz); r.m.visible = true; }
    },
    took(d) {                                          /* they have it: the same spot is empty here until its timer */
      const it = items[d.i | 0];
      if (it && it.kind === d.kind && (D.state === 'live' || D.state === 'respawn')) it.t = it.every;
    },
    boom(d) {
      if (!finite3(d)) return;
      for (const r of rockets) if (r.on && r.id === d.id) { stopRocket(r); explode(d.x, d.y, d.z, d.id); return; }
      if (burst.indexOf(d.id) < 0) explode(d.x, d.y, d.z, d.id);
    },
    rematch() {
      M.rematch.foe = true;
      if (D.state === 'over' && M.rematch.me) begin();
    },
    leave() { if (D.state !== 'over') over(true, false, true); }      /* a walkover; my Leave button (or net.js) ends it */
  };
  D.onNet = function (kind, data) {
    if (!D.active || !Object.prototype.hasOwnProperty.call(IN, kind)) return;
    if (data && typeof data === 'object' && seen) { if (seen.has(data)) return; seen.add(data); }
    IN[kind](data || {});
  };
  SS.on('net', (kind, data) => D.onNet(kind, data));

  /* ---------- one tick (game.js calls it where it calls the stage in a solo game) ---------- */
  D.update = function (dt) {
    if (!D.active) return;
    if (fresh) { fresh = false; if (D.state === 'countdown') setup(); }      /* whatever the game's own start did after start() */
    if (foeSafe > 0) foeSafe = Math.max(0, foeSafe - dt);
    if (D.safeT > 0) D.safeT = Math.max(0, D.safeT - dt);
    if (D.state === 'countdown') {
      D.countdown = Math.max(0, D.countdown - dt);
      const n = Math.ceil(D.countdown - 1e-6);
      if (n > 0 && n < lastN) { lastN = n; play('ui'); SS.emit('duel', 'countdown', n); }
      if (D.countdown <= 1e-6) { D.countdown = 0; D.state = 'live'; if (G.ws) G.ws.cool = 0; play('wave'); SS.emit('duel', 'start'); }
    } else if (D.state === 'respawn') {
      if (verdict > 0) { if ((verdict -= dt) <= 0) over(false); }
      else D.respawnT = Math.max(0, D.respawnT - dt);
      if (D.state === 'respawn' && D.respawnT <= 1e-6 && !(verdict > 0)) {
        D.respawnT = 0; D.state = 'live';
        loadout();
        place(respawnSpot(), bal('safe', 1));
      }
    }
    if (D.state !== 'live') freeze(dt);
    clock += dt;
    if (D.state === 'live') mark();
    heal(dt);
    updateItems(dt);
    updateRockets(dt);
    hearFoe();
    hearFeet(dt);
    mirror();
  };

  /* standing still: waiting for the count, down, or done. Looking around stays free.
     Caught in the air (killed mid jump, or the match ends there), the body still falls: nobody hangs in the sky. */
  function freeze(dt) {
    const floor = W.heightAt ? W.heightAt(hold.x, hold.z) : 0;
    if (hold.y > floor) { hold.vy -= 22 * dt; hold.y = Math.max(floor, hold.y + hold.vy * dt); }
    p.x = hold.x; p.y = hold.y; p.z = hold.z; p.vx = p.vy = p.vz = 0; p.speed = 0;
    if (G.ws) G.ws.cool = Math.max(G.ws.cool, 0.3);
    if (p.grappling && SS.grapple) SS.grapple.reset();
  }
  if (I && I.poll) {
    const poll = I.poll;
    I.poll = function () {
      const r = poll.apply(this, arguments);
      if (D.active && D.state !== 'live') {
        I.moveX = I.moveY = 0;
        I.fire = I.firePressed = I.jumpHeld = I.slide = I.slideHeld = I.sprint = I.melee = I.grapple = I.grapplePressed = false;
        if (D.state !== 'over') I.jump = false;          /* a pad presses A for Rematch */
      }
      return r;
    };
  }

  /* Their feet too: in a duel the ear finds them first. Read from what their page already sends (place, speed, slide, rope):
     a stride is a step, a spring off the floor a jump, a second spring in the air the jump kit, a fast arrival a landing.
     Silent past duel.hearRange; below 3 m/s no step, like my own feet. */
  const ear = { on: false, x: 0, y: 0, z: 0, vy: 0, fall: 0, air: false, slide: false, hook: false, walk: 0 };
  function heard(name, f, loud) {
    const dx = f.x - p.x, dz = f.z - p.z, near = 1 - Math.hypot(dx, num(f.y, 0) - p.y, dz) / bal('hearRange', 24);
    if (near > 0) play(name, loud * (0.25 + 0.75 * near), Math.max(-0.8, Math.min(0.8, (dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw)) / (Math.hypot(dx, dz) || 1))));
  }
  function hearFeet(dt) {
    const f = foe();
    if (!f || f.alive === false || D.state === 'countdown' || D.state === 'over' || !isFinite(f.x + f.y + f.z)) { ear.on = false; return; }
    const vy = num(f.vy, 0), speed = Math.hypot(num(f.vx, 0), num(f.vz, 0));
    const air = !f.wallrun && f.y - (W.heightAt ? W.heightAt(f.x, f.z) : 0) > 0.15;
    if (ear.on && Math.hypot(f.x - ear.x, f.y - ear.y, f.z - ear.z) < 4) {        /* (a respawn is not a stride) */
      if (air && !ear.air && vy > 3) heard('jump', f, 0.9);
      else if (air && ear.air && !f.grappling && vy > 3 && vy - ear.vy > 6) heard('jump2', f, 0.9);
      else if (!air && ear.air && ear.fall < -6) heard(ear.fall < -14 ? 'land_hard' : 'land', f, 1);
      if (f.sliding && !ear.slide) heard('slide', f, 0.9);
      if (f.grappling && !ear.hook) heard('grapple_fire', f, 0.8);
      if (!air && !f.sliding && speed > 3) {
        ear.walk += speed * dt;
        if (ear.walk >= 2.85) { ear.walk = 0; heard('step', f, 1); }                /* my own stride */
      }
    } else ear.walk = 0;
    ear.on = true; ear.x = f.x; ear.y = f.y; ear.z = f.z; ear.vy = vy; ear.air = air; ear.slide = !!f.sliding; ear.hook = !!f.grappling;
    ear.fall = air ? Math.min(ear.fall, vy) : 0;
  }

  /* the opponent's gun is heard: quieter with distance, to the side it is on */
  function hearFoe() {
    const f = foe();
    if (!f || f.shotSeq === undefined) return;
    if (shotSeq !== null && f.shotSeq > shotSeq &&      /* (it drops back to 0 as they respawn: no shot) */
        f.alive !== false && D.state !== 'countdown' && G.WEAPONS && G.WEAPONS[f.weapon]) {
      const dx = f.x - p.x, dz = f.z - p.z, d = Math.hypot(dx, dz) || 1;
      play('fire_' + G.WEAPONS[f.weapon].id, Math.max(0.15, 0.7 - d / 70), Math.max(-0.8, Math.min(0.8, (dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw)) / d)));
    }
    shotSeq = f.shotSeq;
  }
})();
