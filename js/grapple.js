'use strict';
/* Scrap Storm: the arm-mounted grapple. Aim assist, the flying hook, the swing, robot yanks and the rope you see. */
(function () {
  const SS = window.SS;
  const bal = (path, def) => (SS.bal ? SS.bal(path, def) : def);

  const HOOK_SPEED = 110, RANGE = 45, MAX_SPEED = 34, MAX_TIME = 3, MIN_PULL = 0.22, ARRIVE = 2.5;
  const SPRING = 34, DAMP = 5, REEL = 13, WINCH = 13, BOOST = 10, MAX_TENSION = 85, EASE = 0.14, SUB = 1 / 480;
  const HANG = 0.72, HOP = 9;              /* share of gravity felt on the rope; the little jump when it bites with you on the floor */
  const CONE_GROUND = Math.cos(9 * Math.PI / 180), CONE_AIR = Math.cos(14 * Math.PI / 180), CONE_BOT = Math.cos(4 * Math.PI / 180);
  const SMALL = { scuttler: 1, drone: 1 };
  /* the outer wall is not a ledge: how far under its top the hook bites, and how fast you may still drift into it on letting go */
  const BORDER_DROP = 0.4, BORDER_IN = 6;

  const tgt = { x: 0, y: 0, z: 0 };
  const state = {
    phase: 'idle', cd: 0, ax: 0, ay: 0, az: 0, charges: 2, maxCharges: 2,
    target: null, targetKind: null          /* 'anchor' | 'bot' | 'world' */
  };

  /* what the last targeting pass found, and what the hook now in the air / attached is holding */
  const aim = { kind: null, x: 0, y: 0, z: 0, bot: null, ledge: false, border: false, nx: 0, nz: 0 };
  const held = { kind: null, x: 0, y: 0, z: 0, bot: null, ledge: false, border: false, nx: 0, nz: 0 };

  let maxCharges = 2, recharge = 2.2, fillT = 0, lockT = 0;
  let flyT = 0, flyDur = 0, pullT = 0, restLen = 0, losT = 0, letGo = false, toggle = false, leftover = 0, hop = false;
  const vel = { x: 0, y: 0, z: 0 }, wrote = { x: 0, y: 0, z: 0 }, last = { x: 0, y: 0, z: 0 };
  let haveWrote = false;
  let lipT = 0, lipY = 0, lipX = 0, lipZ = 0;       /* a ledge we are hopping onto */
  let roped = false;                                /* in the air because of the rope: the outer wall's top stays out of reach */

  /* ---------------- targeting ---------------- */
  const probe = { x: 0, y: 0, z: 0 }, botPt = { x: 0, y: 0, z: 0 };
  let rayBot = null, rayT = 0;
  const rayPick = (b, t) => { if (t < rayT) { rayT = t; rayBot = b; } };

  /* clear line from the eye to a point, stopping a little short so a point on a surface does not block itself */
  function sees(ex, ey, ez, x, y, z, short) {
    const dx = x - ex, dy = y - ey, dz = z - ez, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d <= short) return true;
    return !SS.world.raycast(ex, ey, ez, dx / d, dy / d, dz / d, d - short);
  }

  function found(kind, x, y, z) {
    aim.kind = kind; aim.x = tgt.x = x; aim.y = tgt.y = y; aim.z = tgt.z = z;
    state.target = tgt; state.targetKind = kind;
  }

  function findTarget() {
    const G = SS.game, p = G.p, W = SS.world, B = SS.bots, V = G.view, e = V.eye, f = V.fwd;
    aim.kind = null; aim.bot = null; aim.ledge = false; aim.border = false; aim.nx = aim.nz = 0;
    state.target = null; state.targetKind = null;

    /* 1. a hanging anchor near the crosshair */
    let best = p.grounded ? CONE_GROUND : CONE_AIR, hit = null;
    const an = W.anchors;
    if (an) for (let i = 0; i < an.length; i++) {
      const a = an[i], dx = a.x - e.x, dy = a.y - e.y, dz = a.z - e.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > RANGE + 3 || d < 3) continue;
      const c = (dx * f.x + dy * f.y + dz * f.z) / d;
      if (c > best && sees(e.x, e.y, e.z, a.x, a.y, a.z, 0.8)) { best = c; hit = a; }
    }
    if (hit) return found('anchor', hit.x, hit.y, hit.z);

    const wall = W.raycast(e.x, e.y, e.z, f.x, f.y, f.z, RANGE);
    const wallT = wall ? wall.t : RANGE;

    /* 2. a robot */
    if (B && B.rayEach) {
      rayBot = null; rayT = wallT;
      B.rayEach(e.x, e.y, e.z, f.x, f.y, f.z, wallT, rayPick);
      let b = rayBot;
      if (b) { botPoint(b, botPt); }
      else if (B.nearestToAim) b = B.nearestToAim(e.x, e.y, e.z, f.x, f.y, f.z, CONE_BOT, Math.min(RANGE, wallT + 1), botPt);
      if (b) { aim.bot = b; return found('bot', botPt.x, botPt.y, botPt.z); }
    }

    /* 3. the world. (nearestToAim casts its own rays and W.hit is shared, so cast again.) */
    const h = W.raycast(e.x, e.y, e.z, f.x, f.y, f.z, RANGE);
    if (!h || h.t < 2.5) return;
    let x = h.x + h.nx * 0.12, y = h.y + h.ny * 0.12, z = h.z + h.nz * 0.12;
    const nx = h.nx, nz = h.nz;
    const col = W.toCell(h.x - nx * 0.3), row = W.toCell(h.z - nz * 0.3), last = W.N - 1;
    if (col <= 0 || row <= 0 || col >= last || row >= last) {
      /* the outer wall: the hook only ever holds on its inner face, even when you aim at its top from above */
      const face = W.HALF - W.CELL - 0.12;
      aim.border = true;
      if (nx || nz) { aim.nx = nx; aim.nz = nz; }
      else {
        x = SS.clamp(x, -face, face); z = SS.clamp(z, -face, face);
        aim.nx = col <= 0 ? 1 : col >= last ? -1 : 0; aim.nz = row <= 0 ? 1 : row >= last ? -1 : 0;
        const l = Math.hypot(aim.nx, aim.nz) || 1; aim.nx /= l; aim.nz /= l;
        y = h.y - BORDER_DROP;                      /* h.y is the top you can see, which may not be where bodies stop */
      }
      y = Math.min(y, W.cellH(col, row) - BORDER_DROP);
    } else if (nx || nz) {
      /* aimed at a wall just under its top: catch the edge, so you end up standing on it */
      const hx = h.x, hy = h.y, hz = h.z, top = W.heightAt(hx - nx * 0.3, hz - nz * 0.3);
      if (top > p.y + 0.6 && top - hy < 2.2 && top >= hy - 0.01 && sees(e.x, e.y, e.z, hx + nx * 0.15, top + 0.1, hz + nz * 0.15, 0.5)) {
        x = hx + nx * 0.15; y = top + 0.1; z = hz + nz * 0.15; aim.ledge = true; aim.nx = nx; aim.nz = nz;
      }
    }
    found('world', x, y, z);
  }

  function botPoint(b, out) {
    out.x = b.x; out.z = b.z;
    out.y = b.fly ? b.y : (b.y || 0) + (b.def && b.def.mid != null ? b.def.mid : 1);
  }

  /* ---------------- where the rope leaves the wrist ---------------- */
  let handV = null;
  function handPos(out) {
    const V = SS.game.view, e = V.eye, r = V.rgt, u = V.upv, f = V.fwd;
    if (SS.vm && SS.vm.handWorld) {
      handV.set(NaN, NaN, NaN);
      const got = SS.vm.handWorld(handV) || handV;
      if (got && isFinite(got.x) && isFinite(got.y) && isFinite(got.z) && Math.hypot(got.x - e.x, got.y - e.y, got.z - e.z) < 3) return out.set(got.x, got.y, got.z);
    }
    return out.set(e.x - r.x * 0.36 - u.x * 0.4 + f.x * 0.55, e.y - r.y * 0.36 - u.y * 0.4 + f.y * 0.55, e.z - r.z * 0.36 - u.z * 0.4 + f.z * 0.55);
  }

  /* ---------------- sound and events ---------------- */
  const snd = (n, v) => { if (SS.audio) SS.audio.play(n, v); };
  const reel = (v) => { if (SS.audio && SS.audio.loop) SS.audio.loop('reel', v); };
  const tell = (stage) => SS.emit('grapple', stage, held.x, held.y, held.z);

  /* ---------------- states ---------------- */
  function fire() {
    if (lockT > 0 || state.charges < 1) { if (lockT <= 0) { snd('grapple_miss', 0.35); lockT = 0.3; } return; }
    const G = SS.game, p = G.p, e = G.view.eye, f = G.view.fwd;
    held.kind = aim.kind; held.bot = aim.bot; held.ledge = aim.ledge; held.border = aim.border; held.nx = aim.nx; held.nz = aim.nz;
    if (aim.kind) { held.x = aim.x; held.y = aim.y; held.z = aim.z; }
    else { held.x = e.x + f.x * RANGE * 0.8; held.y = e.y + f.y * RANGE * 0.8; held.z = e.z + f.z * RANGE * 0.8; }
    state.phase = 'fly'; flyT = 0; letGo = false; lipT = 0;
    flyDur = Math.max(0.05, Math.hypot(held.x - e.x, held.y - e.y, held.z - e.z) / HOOK_SPEED);
    const I = SS.input;
    toggle = !!(I.isTouch && !I.padActive);
    state.ax = held.x; state.ay = held.y; state.az = held.z;
    retractT = 0;
    snd('grapple_fire'); tell('fire');
  }

  function attach(p) {
    state.charges--;
    state.phase = 'pull'; pullT = 0; losT = 0; haveWrote = false; roped = true;
    p.airJumps = 0; p.grappling = true; p.sliding = false;
    const d = Math.hypot(held.x - p.x, held.y - (p.y + 1), held.z - p.z);
    restLen = d;
    leftover = Math.max(0, flyT - flyDur); hop = p.grounded && held.y > p.y - 0.5;
    last.x = p.x; last.y = p.y; last.z = p.z;
    if (SS.fx) {
      if (SS.fx.flash) SS.fx.flash(held.x, held.y, held.z, 0x7ff0ff, 2.2, 0.16);
      if (SS.fx.sparks) { SS.fx.sparks(held.x, held.y, held.z, 14, 0xffe0a0, 8, 0.35); SS.fx.sparks(held.x, held.y, held.z, 6, 0x7ff0ff, 4, 0.25); }
    }
    snd('grapple_hit'); tell('attach');
  }

  function retract(stage, sound) {
    const was = state.phase;
    state.phase = 'idle';
    if (SS.game.p) SS.game.p.grappling = false;
    if (was === 'idle') return;
    if (hook) { tip.copy(hook.position); retractT = RETRACT; }
    reel(0);
    if (sound) snd(sound);
    tell(stage);
    held.bot = null;
  }

  function miss() { lockT = 0.3; retract('miss', 'grapple_miss'); }

  /* Let go. The speed is kept, with a small hop. why: 'letgo' | 'arrive' | 'los' | 'time' | 'kick' */
  function release(why) {
    const p = SS.game.p;
    const dx = held.x - p.x, dy = held.y - (p.y + 1), dz = held.z - p.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    let h = Math.hypot(p.vx, p.vz);
    if (why === 'arrive' && held.ledge) {
      /* hop over the lip: enough lift to clear it, a small push onto it */
      const need = Math.sqrt(2 * gravity() * Math.max(0.4, held.y + 0.7 - p.y));
      p.vy = Math.max(Math.min(p.vy, need + 2), need);
      p.vx = -held.nx * 7; p.vz = -held.nz * 7;
      lipT = 0.7; lipY = held.y - 0.1; lipX = -held.nx; lipZ = -held.nz;
    } else if (why === 'arrive' && held.border) {
      /* the outer wall: the normal pop, but no higher than its face, keeping the speed along it so a wall run or kick can follow */
      const into = -(p.vx * held.nx + p.vz * held.nz);
      if (into > BORDER_IN) { p.vx += held.nx * (into - BORDER_IN); p.vz += held.nz * (into - BORDER_IN); h = Math.hypot(p.vx, p.vz); }
      if (h > 18) { p.vx *= 18 / h; p.vz *= 18 / h; }
      const room = Math.max(0.35, borderTop() - 0.5 - p.y);
      p.vy = Math.min(14, Math.max(p.vy, 0) + 4.5, Math.sqrt(2 * gravity() * room));
    } else if (why === 'arrive') {
      if (h > 18) { p.vx *= 18 / h; p.vz *= 18 / h; }
      p.vy = Math.min(14, Math.max(p.vy, 0) + 4.5);
    } else {
      if (why === 'letgo') {
        /* the slingshot: let go low in the swing while fast and you are flung further */
        const low = SS.clamp((dy / d - 0.45) / 0.4, 0, 1), fast = SS.clamp((h - 11) / 10, 0, 1), k = 1 + 0.22 * low * fast;
        p.vx *= k; p.vz *= k;
        p.vy += 4.5 + 2 * low * fast;
      } else p.vy += 2.5;
      h = Math.hypot(p.vx, p.vz);
      const s = Math.hypot(h, p.vy);
      if (s > MAX_SPEED) { const k = MAX_SPEED / s; p.vx *= k; p.vz *= k; p.vy *= k; }
    }
    p.grounded = false;
    retract('release', 'grapple_release');
  }

  function kick(b, p) {
    const dmg = bal('grapple.kick', 30);
    botPoint(b, botPt);
    const dead = SS.bots.damage(b, dmg, botPt.x, botPt.y, botPt.z, false, bal('grapple.kickPen', 1));
    SS.emit('hit', b, dead, false, !!b.lastArmored);
    if (SS.fx && SS.fx.sparks) SS.fx.sparks(botPt.x, botPt.y, botPt.z, 18, 0xffc060, 10, 0.4);
    if (SS.player.shake) SS.player.shake(0.22);
    snd('melee_hit');
    /* bounce off it: up and back, ready to shoot down or hook again */
    p.vx *= -0.2; p.vz *= -0.2; p.vy = 10; p.grounded = false; p.airJumps = 0;
    retract('release', 'grapple_release');
  }

  const gravity = () => (SS.player && SS.player.GRAV) || 27;
  const borderTop = () => SS.world.cellH(0, 0);

  /* one axis of a speed that would carry you past the outer wall's inner face; already beyond it, you are left alone */
  function stopAtFace(at, v, lim, dt) {
    if (Math.abs(at) > lim + 0.1) return v;
    const next = at + v * dt;
    return next > lim ? (lim - at) / dt : next < -lim ? (-lim - at) / dt : v;
  }

  /* Until your feet are down again after a rope ride, the outer wall goes on up: no fling over its top, no mantle onto it.
     Below its top the wall itself stops you as ever, so wall runs, kicks and bounces off it are untouched. */
  function keepOffBorder(p, dt) {
    if (!roped) return;
    if (p.grounded && state.phase !== 'pull') { roped = false; return; }
    const W = SS.world, lim = W.HALF - W.CELL - p.r - 0.05, top = borderTop();
    const high = p.y + Math.max(0, p.vy) * dt;
    if (high > top - 1) { p.vx = stopAtFace(p.x, p.vx, lim, dt); p.vz = stopAtFace(p.z, p.vz, lim, dt); }
    /* player.js starts no mantle while p.grappling is set */
    const reach = (SS.player && SS.player.REACH) || 1.7;
    if (high > top - reach - 0.5 && Math.max(Math.abs(p.x), Math.abs(p.z)) > lim - 1.8) p.grappling = true;
  }

  /* small robots get reeled in toward you */
  function dragBot(b, p, dt) {
    const dx = p.x - b.x, dz = p.z - b.z, d = Math.hypot(dx, dz);
    if (d < 0.01) return;
    const step = Math.min(d, 18 * Math.min(1, pullT / EASE) * dt);
    b.x += dx / d * step; b.z += dz / d * step;
    if (b.fly) b.y += SS.clamp(p.y + 1.4 - b.y, -10 * dt, 10 * dt);
    else if (SS.world.resolveCircle) SS.world.resolveCircle(b, b.def.r || 0.6, 0.6);
    if (b.group) { b.group.position.x = b.x; b.group.position.z = b.z; }
  }

  function pull(dt) {
    const G = SS.game, p = G.p, e = G.view.eye, f = G.view.fwd, g = gravity();
    const b = held.bot;
    if (held.kind === 'bot') {
      if (!b || b.dead || SS.bots.list.indexOf(b) < 0) return release('los');
      if (SMALL[b.type] && SS.bots.boss !== b) dragBot(b, p, dt);
      botPoint(b, botPt); held.x = botPt.x; held.y = botPt.y; held.z = botPt.z;
      state.ax = held.x; state.ay = held.y; state.az = held.z;
    }
    /* something else moved the player (respawn): drop the line. A mantle does not: the rope pulls you out of it (player.js
       ends a mantle while p.grappling is set), so a hook fired off a climb is never wasted */
    if (Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) > 6) { retract('release', 'grapple_release'); return; }

    /* the true velocity is ours, plus whatever the walking code changed since we wrote it */
    if (haveWrote) {
      if (!p.grounded) {
        vel.x += p.vx - wrote.x; vel.z += p.vz - wrote.z;
        vel.y += p.vy - wrote.y + g * dt;
      } else if (vel.y < 0) vel.y = 0;
    } else {
      vel.x = p.vx; vel.y = p.grounded ? 0 : p.vy + g * dt; vel.z = p.vz;
      if (hop) { vel.y = Math.max(vel.y, HOP); p.grounded = false; }
    }

    /* let go? (a quick tap still gives a short yank) */
    if (!toggle && !SS.input.grapple) letGo = true;
    const blocked = !sees(e.x, e.y, e.z, held.x, held.y, held.z, held.kind === 'bot' ? 1.5 : 0.8);
    losT = blocked ? losT + dt : 0;
    const why = (letGo && pullT >= MIN_PULL) ? 'letgo' : losT > 0.15 ? 'los' : pullT >= MAX_TIME ? 'time' : null;
    if (why) {
      p.vx = vel.x; p.vz = vel.z; if (haveWrote && !p.grounded) p.vy = vel.y - g * dt;
      return release(why);
    }

    const reach = held.kind === 'bot' ? ARRIVE + ((b.def && b.def.r) || 0.6) : ARRIVE;
    const n = Math.max(1, Math.ceil(dt / SUB - 1e-6)), h = dt / n;
    let x = p.x, y = p.y, z = p.z, arrived = false;
    for (let i = 0; i < n; i++) {
      const dx = held.x - x, dy = held.y - (y + 1), dz = held.z - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
      const ux = dx / d, uy = dy / d, uz = dz / d;
      /* on the first tick the rope only acts for the part of the tick after the hook arrived */
      const on = haveWrote || (i + 0.5) * h >= dt - leftover;
      if (on) pullT += h;
      let k = Math.min(1, pullT / EASE); k = k * k * (3 - 2 * k);
      const inward = vel.x * ux + vel.y * uy + vel.z * uz;
      /* rope: shortens steadily, never stretches far, and only ever pulls */
      restLen = Math.max(1.5, Math.min(restLen - REEL * h, d + 0.5), d - 2.2);
      let t = d > restLen ? SPRING * (d - restLen) - DAMP * inward : 0;
      t = SS.clamp(t, 0, MAX_TENSION) * k;
      const winch = (inward < 24 ? WINCH : 0) * k;
      vel.x += (ux * (t + winch) + f.x * BOOST * k) * h;
      vel.y += (uy * (t + winch) + f.y * BOOST * k - g * (on ? HANG : 1)) * h;
      /* up against the face of a ledge: the winch walks you up it */
      if (held.ledge && y < held.y && Math.hypot(held.x - x, held.z - z) < 1.6) vel.y = Math.max(vel.y, 11);
      vel.z += (uz * (t + winch) + f.z * BOOST * k) * h;
      const s = Math.sqrt(vel.x * vel.x + vel.y * vel.y + vel.z * vel.z);
      if (s > MAX_SPEED) { const c = MAX_SPEED / s; vel.x *= c; vel.y *= c; vel.z *= c; }
      x += vel.x * h; y += vel.y * h; z += vel.z * h;
      if (y < 0 && vel.y < 0) { y = 0; vel.y = 0; }
      if (Math.hypot(held.x - x, held.y - (y + 1), held.z - z) < reach ||
        /* a ledge counts as reached once you are right under or over its lip */
        (held.ledge && y > held.y - 1.8 && Math.hypot(held.x - x, held.z - z) < 1.3)) { arrived = true; break; }
    }
    /* hand the player a velocity that lands on the simulated spot when player.js applies it */
    wrote.x = (x - p.x) / dt; wrote.y = (y - p.y) / dt; wrote.z = (z - p.z) / dt;
    haveWrote = true;
    if (p.grounded && wrote.y > 0.5) p.grounded = false;
    p.vx = wrote.x; p.vz = wrote.z;
    if (!p.grounded) p.vy = wrote.y;
    last.x = p.x; last.y = p.y; last.z = p.z;
    p.grappling = true;

    if (arrived) {
      p.vx = vel.x; p.vy = vel.y; p.vz = vel.z;
      if (held.kind === 'bot') kick(b, p); else release('arrive');
      return;
    }
    reel(0.35 + 0.65 * SS.clamp(Math.hypot(vel.x, vel.y, vel.z) / MAX_SPEED, 0, 1));
  }

  /* ---------------- the rope and hook you see ---------------- */
  const SEGS = 22, RETRACT = 0.16;
  let scene = null, rope = null, hook = null, retractT = 0, drawClock = 0;
  let tip = null, from = null, a = null, c = null, dir = null, mid = null, scl = null, quat = null, mat = null, side = null, ZAXIS = null;

  /* several shapes into one geometry (position and normal only) */
  function merged(list) {
    const pos = [], nor = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler();
    for (const it of list) {
      const g = it.g.index ? it.g.toNonIndexed() : it.g;
      m.compose(new THREE.Vector3(it.x || 0, it.y || 0, it.z || 0), q.setFromEuler(eu.set(it.rx || 0, it.ry || 0, it.rz || 0, 'ZYX')), new THREE.Vector3(1, 1, 1));
      g.applyMatrix4(m);
      for (const v of g.attributes.position.array) pos.push(v);
      for (const v of g.attributes.normal.array) nor.push(v);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return out;
  }

  /* a three-pronged hook that points along +Z, its tip at the origin */
  function buildHook() {
    const g = new THREE.Group();
    const cyl = (r0, r1, len) => { const q = new THREE.CylinderGeometry(r0, r1, len, 8); q.rotateX(Math.PI / 2); return q; };
    const steel = [{ g: cyl(0.035, 0.045, 0.3), z: -0.17 }, { g: cyl(0.07, 0.07, 0.06), z: -0.08 }, { g: cyl(0.004, 0.035, 0.09), z: 0.02 }];
    const glow = [{ g: cyl(0.075, 0.075, 0.022), z: -0.125 }];
    const trim = [{ g: cyl(0.052, 0.052, 0.05), z: -0.3 }];
    for (let i = 0; i < 3; i++) {
      const an = i * Math.PI * 2 / 3 + Math.PI / 2;
      const put = (list, geo, rad, z, tilt) => {
        geo.rotateX(tilt); geo.translate(0, rad, z); geo.rotateZ(an - Math.PI / 2);
        list.push({ g: geo });
      };
      put(steel, new THREE.BoxGeometry(0.032, 0.032, 0.13), 0.095, -0.075, -0.72);   /* arm sweeping out */
      put(steel, new THREE.BoxGeometry(0.03, 0.03, 0.11), 0.145, 0.02, 0.05);        /* claw running forward */
      put(steel, cyl(0.002, 0.02, 0.075), 0.128, 0.1, 0.45);                         /* barb curling in */
    }
    g.add(new THREE.Mesh(merged(steel), new THREE.MeshPhongMaterial({ color: 0x8d9aac, specular: 0xbfd8ff, shininess: 60, emissive: 0x1a2230 })));
    g.add(new THREE.Mesh(merged(glow), new THREE.MeshBasicMaterial({ color: 0x52ecff })));
    g.add(new THREE.Mesh(merged(trim), new THREE.MeshPhongMaterial({ color: 0xf0b429, emissive: 0x2a1c00 })));
    g.traverse((o) => { o.frustumCulled = false; });
    return g;
  }

  /* Runs right before the scene is drawn, after the camera and hands have moved, so the rope never lags. */
  function drawRope() {
    const now = performance.now(), ft = Math.min(0.05, Math.max(0, (now - drawClock) / 1000));
    drawClock = now;
    if (state.phase === 'pull' && SS.game.mode !== 'play') reel(0);     /* no reel noise over the pause menu */
    const out = state.phase !== 'idle' || retractT > 0;
    rope.visible = hook.visible = out;
    if (!out) return;
    handPos(from);
    let sag = 0;
    if (state.phase === 'fly') {
      const k = SS.clamp(flyT / flyDur, 0.04, 1);
      a.set(held.x, held.y, held.z); a.sub(from).multiplyScalar(k).add(from);
      sag = Math.min(0.9, from.distanceTo(a) * 0.03) * (1 - k * 0.7);
    } else if (state.phase === 'pull') {
      a.set(held.x, held.y, held.z);
      sag = 0.25 * Math.max(0, 1 - pullT / EASE);
    } else {
      const k = retractT / RETRACT;
      a.copy(tip).sub(from).multiplyScalar(k).add(from);
      sag = 0.4 * (1 - k);
      if (!SS.game || SS.game.mode !== 'pause') retractT = Math.max(0, retractT - (ft || 1 / 60));
    }
    hook.position.copy(a);
    dir.copy(a).sub(from);
    const len = dir.length() || 1;
    dir.multiplyScalar(1 / len);
    hook.quaternion.setFromUnitVectors(ZAXIS, dir);
    const eye = SS.game.view.eye;
    /* a little larger when far off so you can still see where it bit */
    hook.scale.setScalar(SS.clamp(0.55 + Math.hypot(a.x - eye.x, a.y - eye.y, a.z - eye.z) * 0.1, 0.6, 3));
    hook.updateMatrixWorld(true);
    side.set(-dir.z, 0, dir.x); if (side.lengthSq() < 0.01) side.set(1, 0, 0); side.normalize();
    const end = state.phase === 'fly' ? 0.12 : 0;
    c.copy(from);
    for (let i = 0; i < SEGS; i++) {
      /* segments bunch up near the hand so the close part tapers smoothly */
      const t = Math.pow((i + 1) / SEGS, 1.6), w = 4 * t * (1 - t);
      mid.copy(dir).multiplyScalar(Math.max(0, len - 0.25 * hook.scale.x) * t).add(from);
      mid.y -= sag * w;
      if (end) mid.addScaledVector(side, Math.sin(t * 19 - flyT * 60) * end * w);
      scl.copy(mid).sub(c);
      const sl = scl.length();
      if (sl > 1e-5) quat.setFromUnitVectors(ZAXIS, scl.multiplyScalar(1 / sl));
      const r = SS.clamp(0.0045 + Math.hypot((c.x + mid.x) / 2 - eye.x, (c.y + mid.y) / 2 - eye.y, (c.z + mid.z) / 2 - eye.z) * 0.0021, 0.0055, 0.05);
      c.add(mid).multiplyScalar(0.5);
      mat.compose(c, quat, scl.set(r, r, sl * 1.03));
      rope.setMatrixAt(i, mat);
      c.copy(mid);
    }
    rope.instanceMatrix.needsUpdate = true;
  }

  function build(sc) {
    scene = sc;
    handV = new THREE.Vector3(); tip = new THREE.Vector3(); from = new THREE.Vector3(); a = new THREE.Vector3(); c = new THREE.Vector3();
    dir = new THREE.Vector3(); mid = new THREE.Vector3(); scl = new THREE.Vector3(); side = new THREE.Vector3();
    quat = new THREE.Quaternion(); mat = new THREE.Matrix4(); ZAXIS = new THREE.Vector3(0, 0, 1);
    const g = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true); g.rotateX(Math.PI / 2);
    rope = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), SEGS);
    const col = new THREE.Color();
    for (let i = 0; i < SEGS; i++) rope.setColorAt(i, col.setHex(i % 2 ? 0x9fdbe8 : 0x6fa9bd));      /* braided cable */
    rope.frustumCulled = false; rope.visible = false;
    hook = buildHook(); hook.visible = false;
    scene.add(rope); scene.add(hook);
    const before = scene.onBeforeRender;
    scene.onBeforeRender = function (r, s, cam, t) { if (before) before.call(this, r, s, cam, t); if (SS.game.view) drawRope(); };
  }

  /* ---------------- the public object ---------------- */
  SS.grapple = {
    state,
    RANGE, MAX_SPEED,

    init(sc) {
      if (!rope && sc) build(sc);
      if (SS.on) { SS.on('die', () => SS.grapple.reset()); SS.on('respawn', () => SS.grapple.reset()); SS.on('land', () => { if (state.phase !== 'pull') roped = false; }); }
      SS.grapple.init = function () {};
    },

    reset() {
      maxCharges = Math.max(1, Math.round(bal('grapple.charges', 2))); recharge = bal('grapple.recharge', 2.2);
      state.phase = 'idle'; state.cd = 0; state.charges = state.maxCharges = maxCharges;
      state.target = null; state.targetKind = null; state.ax = state.ay = state.az = 0;
      fillT = 0; lockT = 0; lipT = 0; retractT = 0; pullT = 0; haveWrote = false; held.bot = null; aim.bot = null; roped = false;
      if (SS.game && SS.game.p) SS.game.p.grappling = false;
      if (rope) rope.visible = hook.visible = false;
      reel(0);
    },

    update(dt) {
      const G = SS.game, p = G.p, I = SS.input;
      if (!p || !G.view || dt <= 0) return;
      if (lockT > 0) lockT -= dt;
      /* the wall stops the push until your feet clear the lip, so give it again then */
      if (lipT > 0) {
        lipT -= dt;
        if (p.y >= lipY) { p.vx = lipX * 7; p.vz = lipZ * 7; lipT = 0; }
      }
      /* refill one charge at a time */
      if (state.charges < maxCharges) {
        fillT += dt;
        if (fillT >= recharge) { fillT -= recharge; state.charges++; }
      } else fillT = 0;
      state.cd = state.charges >= maxCharges ? 0 : SS.clamp(1 - fillT / recharge, 0, 1);

      /* the eye as of this tick (the shared one is last tick's until player.js refreshes it) */
      if (SS.player && SS.player.basis) SS.player.basis();
      findTarget();

      if (I.grapplePressed) {
        if (state.phase === 'idle') fire();
        else if (toggle) { if (state.phase === 'pull') letGo = true, pullT = Math.max(pullT, MIN_PULL); else retract('release', 'grapple_release'); }
      }

      if (state.phase === 'fly') {
        if (!toggle && !I.grapple) letGo = true;
        flyT += dt;
        if (held.kind === 'bot' && held.bot) {
          if (held.bot.dead) held.kind = null;
          else { botPoint(held.bot, botPt); held.x = botPt.x; held.y = botPt.y; held.z = botPt.z; state.ax = held.x; state.ay = held.y; state.az = held.z; }
        }
        if (flyT >= flyDur) {
          const e = G.view.eye;
          if (!held.kind || !sees(e.x, e.y, e.z, held.x, held.y, held.z, held.kind === 'bot' ? 1.5 : 0.8)) miss();
          else attach(p);
        }
      }
      if (state.phase === 'pull') pull(dt);
      else p.grappling = false;
      keepOffBorder(p, dt);
    }
  };
})();
