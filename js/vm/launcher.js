'use strict';
/* First-person animation data for the launcher (format: see js/vm/pistol.js). A breech loader: the support hand works the
   latch, the rear door swings open, a rocket comes up from below, is laid on the bore line, slid in and pushed home with the
   palm, and the door is swung shut. Hand keys on 'magwell' are metres from the middle of the breech face, in gun space. */
(function () {
  const SS = window.SS, R = [0, 0, 0];
  const HIP = [0.232, -0.272, -0.6], ROT = [-0.035, -0.005, -0.16], AIM = 0.42;
  /* a gun pose given as where it is and how it is turned on screen -> the offset from the hip that the track wants */
  const at = (x, y, z) => [x - HIP[0], y - HIP[1], z - HIP[2]];
  const turn = (p, yaw, roll) => [p - ROT[0], yaw - ROT[1], roll - ROT[2]];
  SS.vm.define('launcher', {
    hip: HIP, hipRot: ROT, aim: AIM, flash: 0.3, smoke: 4, kick: { z: 1.5, pitch: 2.3, roll: 1.2 },
    anims: { reload: reload, reloadEmpty: reload, inspect: inspect }
  });
  /* The push home. The hand's keys go to the rocket's tail and drive it up the bore; this says how far out of its seat the
     rocket still is (metres back along the bore) from the start of the push, so that it moves because the palm does. */
  let dur = 1, pushKeys = null, tipKeys = null, gunKeys = null, scrubbed = null;
  function now() {                                                       /* where the reload's film stands, -1 = none runs */
    const g = SS.game && SS.game.ws;
    if (scrubbed) return scrubbed.name.indexOf('reload') === 0 ? scrubbed.t : -1;
    return g && g.reload && g.index === 4 ? g.reload.t * dur / (g.reload.dur || dur) : -1;
  }
  function keyed(keys) {
    const t = now();
    if (!keys || t < keys[0][0] || t > keys[keys.length - 1][0]) return 0;
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
    const a = keys[i], b = keys[i + 1];
    return a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0])));
  }
  /* The view poses every part back to rest and then by the reload's keys BEFORE it fits the hands, so the slide is added
     there: the fingers and the clipping meter see the rocket where it is drawn. */
  const pose = SS.kit.pose;
  SS.kit.pose = function (model, part, v) {
    if (off.on && SS.vm.models && model === SS.vm.models[4]) { off.on = false; offTheEye(model); }
    const out = pose.apply(this, arguments);
    if (part === 'rocket' && model && SS.vm.models && model === SS.vm.models[4]) {
      const n = model.parts.rocket.node;
      n.position.z += keyed(pushKeys); n.rotation.x -= keyed(tipKeys);
    }
    return out;
  };
  const scrub = SS.vm.scrub;
  SS.vm.scrub = function (name, t) {
    scrubbed = name ? { name: name, t: t || 0 } : null;
    return scrub.apply(this, arguments);
  };
  /* A breech loader cannot be loaded at the eye: the door would be beside the player's cheek and the hands out of the picture.
     So the DRAWN tube comes off the eye for the reload when it is held aimed, and goes back at the end. The rules' own aim
     (G.ws.ads) is only read, never touched: the view first places the gun for that aim, and this moves the drawn gun from there
     toward the place it would have at the hip, before the parts and the hands are put on it (the first part posed in a frame).
     The arms follow through the def's own aimed arm pose (aimArm), which is set so that shoulders and elbows match.
     The flip-up sight lies folded at the hip (standing, it was the tallest thing on screen) and stands up as the tube comes
     to the eye. The view poses every part back to rest on each update, so this goes on after it. */
  const update = SS.vm.update, clamp01 = (k) => Math.max(0, Math.min(1, k)), ramp = (k) => { k = clamp01(k); return k * k * (3 - 2 * k); };
  const off = { on: false, t: 0, dur: 1, k: 0, left: 0, was: 0, real: 0, want: 0, clock: 0, p: [0, 0, 0], r: [0, 0, 0] };
  const ARM = { L: { sho: [0, 0, 0], pole: [0, 0, 0] }, R: { sho: [0, 0, 0], pole: [0, 0, 0] } };
  /* the gun track, read the way the view reads it (an even curve through the keys) */
  function track(keys, t, col, n) {
    let i = 0;
    while (i < keys.length - 2 && keys[i + 1][0] <= t) i++;
    const A = keys[Math.max(0, i - 1)], B = keys[i], C = keys[i + 1], D = keys[Math.min(keys.length - 1, i + 2)], h = C[0] - B[0], k = clamp01((t - B[0]) / h);
    const d = (C[col][n] - B[col][n]) / h, da = B[0] > A[0] ? (B[col][n] - A[col][n]) / (B[0] - A[0]) : 0, db = D[0] > C[0] ? (D[col][n] - C[col][n]) / (D[0] - C[0]) : 0;
    const m = (q) => q * d > 0 ? Math.sign(d) * Math.min(Math.abs(q + d) / 2, 3 * Math.abs(d)) : 0;
    return B[col][n] * (2 * k * k * k - 3 * k * k + 1) + m(da) * h * (k * k * k - 2 * k * k + k) + C[col][n] * (3 * k * k - 2 * k * k * k) + m(db) * h * (k * k * k - k * k);
  }
  function plan(g, dt) {
    const r = g && g.index === 4 && !scrubbed ? g.reload : null, d = SS.vm.defs.launcher, anim = r && gunKeys;
    off.on = false; d.aimArm = null;
    off.clock += dt || 0;
    off.real = g ? g.ads || 0 : 0;
    if (anim) {
      const t = off.t = r.t * dur / (r.dur || dur);
      off.dur = dur; off.k = off.was = ramp(t / 0.3) * ramp((dur - t) / 0.42); off.left = 1;
      for (let n = 0; n < 3; n++) { off.p[n] = track(gunKeys, t, 1, n); off.r[n] = track(gunKeys, t, 2, n); }
    } else if (off.left > 0) {                                           /* cut short (a punch, a change of weapon): back to the eye over a quarter of a second */
      off.left = !g || scrubbed ? 0 : Math.max(0, off.left - (dt || 0) / 0.25); off.k = off.was * ramp(off.left);
    } else off.k = 0;
    off.want = off.real * (1 - off.k);
    const eye = ramp(off.real);
    HOME[0] = 0.078 - 0.067 * eye; HOME[1] = -0.35 + 0.005 * eye; HOME[2] = -0.71 + 0.05 * eye; WAY[1] = -0.25 + 0.014 * eye; WAY[2] = -0.595 + 0.01 * eye;
    if (off.k <= 0 || off.real <= 0) return;
    off.on = true;
    const s = ramp(off.real), q = ramp(off.want) / s - 1;                 /* arms: as they stand for the aim that is shown */
    for (const S of ['L', 'R']) {
      const u = s * (S === 'L' ? 1 - 0.7 * Math.min(1, off.k * 1.5) : 1) + q, A = ARM[S];
      A.sho[0] = 0.27 - 0.13 * u; A.sho[1] = -0.47 - 0.3 * u; A.sho[2] = 0.03 - 0.04 * u;
      A.pole[0] = 0.7 - 0.5 * u; A.pole[1] = -0.72 - 0.28 * u; A.pole[2] = 0.06;
    }
    d.aimArm = ARM;
  }
  const hv = new THREE.Vector3(), he = new THREE.Euler();
  function offTheEye(m) {
    const gun = m.group.parent, S = m.anchors.sight, asp = SS.vm.cam.aspect, move = ramp(off.real) - ramp(off.want), T = off.clock, e = off.left < 1 ? ramp(off.left) : 1;
    /* a breath, as when it is loaded from the hip */
    let x = HIP[0] * Math.min(1, asp / 1.3) + off.p[0] * e + 0.0018 * Math.sin(T * 2.7), y = HIP[1] + off.p[1] * e + 0.0022 * Math.sin(T * 3.4 + 1), z = HIP[2] + off.p[2] * e;
    const rx = ROT[0] + off.r[0] * e + 0.011 * Math.sin(T * 2.2 + 2), ry = ROT[1] + off.r[1] * e + 0.022 * Math.sin(T * 1.7), rz = ROT[2] + off.r[2] * e + 0.017 * Math.sin(T * 2.9 + 0.5);
    const a = m.anchors.magwell;                                           /* the view's own rule: the loading stays in the picture */
    hv.set(a[0], a[1], a[2]).applyEuler(he.set(rx, ry, rz, 'YXZ')); hv.x += x; hv.y += y; hv.z += z;
    const over = hv.x + hv.z * 0.466 * asp * 0.3;
    if (over > 0) { const k = ramp(off.t / 0.45) * ramp((off.dur - off.t) / 0.45) * e; x -= Math.min(0.2, over) * k; z -= Math.min(0.09, over * 0.7) * k; }
    gun.position.x += (x + S[0]) * move; gun.position.y += (y + S[1]) * move; gun.position.z += (z + AIM + S[2]) * move;
    gun.rotation.set(gun.rotation.x + rx * move, gun.rotation.y + ry * move, gun.rotation.z + rz * move, 'YXZ');
  }
  SS.vm.update = function (dt) {
    const g = SS.game && SS.game.ws;
    plan(g, dt); live();
    const out = update.apply(this, arguments);
    off.on = false;
    const m = SS.vm.models && SS.vm.models[4];
    if (m && m.parts.sight && m.group.visible && g) SS.kit.pose(m, 'sight', 1 - ramp((off.want - 0.05) / 0.6));
    return out;
  };
  /* ---------- where the hand is, said by what it holds ----------
     face(P, F): the turn (gun space) of a left hand whose palm looks along P and whose fingers point along F.
     from(rot, q): the palm's place seen from the thing it holds, when that thing lies at q in the hand's own space (metres). */
  const EU = new THREE.Euler(), QT = new THREE.Quaternion(), MX = new THREE.Matrix4(), va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const face = (P, F) => {
    vc.set(-F[0], -F[1], -F[2]).normalize();
    va.set(P[0], P[1], P[2]); va.addScaledVector(vc, -va.dot(vc)).normalize();
    EU.setFromRotationMatrix(MX.makeBasis(va, vb.crossVectors(vc, va), vc), 'YXZ');
    return [EU.x, EU.y, EU.z];
  };
  const from = (rot, q) => { va.set(-q[0], -q[1], -q[2]).applyQuaternion(QT.setFromEuler(EU.set(rot[0], rot[1], rot[2], 'YXZ'))); return [va.x, va.y, va.z]; };
  const add = (a, b, c) => [a[0] + b[0] + (c ? c[0] : 0), a[1] + b[1] + (c ? c[1] : 0), a[2] + b[2] + (c ? c[2] : 0)];
  /* THE LATCH BAR: held like a drawer handle, bar across the roots of the fingers, thumb round it from the other side. One
     turn of the hand serves the whole swing: the bar turns inside the fist. ('part:' keys count from under the part, see viewmodel.js.) */
  const BAR = face([0.92, 0, -0.38], [-0.35, 0.42, -0.84]);
  const onBar = (out, back) => add([0, 0.053, -0.008], from(BAR, [0.022 + (out || 0), 0.008, -0.029 - (back || 0)])), ON_BAR = onBar(), NEAR_BAR = onBar(0.012, 0.035);
  /* the way back: come at from above, over the bar's free end, so that the fingers do not meet the open door's edge */
  const OVER_BAR = add(NEAR_BAR, [0, 0.03, 0]);
  const LEAVE = face([0.92, 0, -0.38], [-0.3, 0.8, -0.55]);            /* off the opened door: the wrist drops first */
  const TRAVEL = face([0.9, 0, 0.4], [0.3, 0.5, -0.8]);                /* on the way (seen from the eye): fingers ahead, thumb up */
  /* THE ROCKET, carried: the palm under its near side, thumb forward, fingers up the near side and over the top. at (x, y, z) of the
     rocket's middle from the breech; HELD_AT is where the view puts a carried piece in the hand */
  const TUBE = face([-0.82, 0.57, 0], [0.5, 0.72, -0.48]), HELD_AT = from(TUBE, [0.0517, -0.0035, -0.0176]);
  const mid = (x, y, z) => add([x, y, z], HELD_AT);
  /* it comes up nose down (TIP radians, the hand with it), so that the hand is in the picture as soon as the warhead is */
  const TIP = 0.45, dive = (v) => [v[0], v[1] * Math.cos(TIP) - v[2] * -Math.sin(TIP), v[1] * -Math.sin(TIP) + v[2] * Math.cos(TIP)];
  const TUBE_D = face(dive([-0.82, 0.57, 0]), dive([0.5, 0.72, -0.48])), HELD_D = from(TUBE_D, [0.0517, -0.0035, -0.0176]);
  const midD = (x, y, z) => add([x, y, z], HELD_D);
  /* THE PUSH: heel of the hand on the rocket's tail. The same hand, flatter, shuts the door */
  const HEEL = face([0, -0.1, -1], [-0.05, 1, -0.1]), ON_TAIL = add([0, 0.0567, 0.194], from(HEEL, [0.002, 0, 0.012]));
  /* ROUND THE TAIL: from the grip on the body to the heel on the tail without letting go. The hand is drawn back along the near
     side, follows the taper in, and rolls over the tail's edge. One pair of arrays is the place and the turn of both keys of this
     stretch; it is worked out for each frame. [share of the stretch, metres back from the rocket's middle, the axis seen from the hand, share of the turn] */
  const ROUND = [[0, 0, [0.0517, -0.0035, -0.0176], 0], [0.38, 0.062, [0.0505, -0.0035, -0.012], 0.1], [0.68, 0.125, [0.046, -0.002, -0.002], 0.45], [0.86, 0.172, [0.032, -0.001, 0.006], 0.65], [1, 0.194, [0.002, 0, 0.012], 1]];
  const LAY = 0.085, SL = { p: [0, 0, 0], r: [0, 0, 0] }, qA = new THREE.Quaternion(), qB = new THREE.Quaternion();
  let slideAt = [0, 1];
  function live() {
    const u = clamp01((now() - slideAt[0]) / (slideAt[1] - slideAt[0]));
    let i = 0;
    while (i < ROUND.length - 2 && u > ROUND[i + 1][0]) i++;
    const A = ROUND[i], B = ROUND[i + 1], k = (u - A[0]) / (B[0] - A[0]), mix = (a, b) => a + (b - a) * k;
    qA.setFromEuler(EU.set(TUBE[0], TUBE[1], TUBE[2], 'YXZ')); qB.setFromEuler(EU.set(HEEL[0], HEEL[1], HEEL[2], 'YXZ'));
    EU.setFromQuaternion(qA.slerp(qB, mix(A[3], B[3])), 'YXZ');
    SL.r[0] = EU.x; SL.r[1] = EU.y; SL.r[2] = EU.z;
    const f = from(SL.r, [mix(A[2][0], B[2][0]), mix(A[2][1], B[2][1]), mix(A[2][2], B[2][2])]);
    SL.p[0] = f[0]; SL.p[1] = f[1]; SL.p[2] = f[2] + LAY + mix(A[1], B[1]);
  }
  /* on the way home, seen from the eye: the last two stops before the foregrip, which is somewhere else when the tube is aimed */
  const HOME = [0.078, -0.35, -0.71], WAY = [0.026, -0.25, -0.595];
  const PALM = face([0, 0, -1], [-0.1, 1, 0]), TURNING = face([0.55, 0.1, -0.6], [0.05, 1, -0.45]);   /* flat on the door, and coming off it */
  /* the middle of the door's outer face when the door is at v, from the breech */
  const HX = 0.072 * 0.85, SWING = 2.45;
  const onDoor = (v, x, y, z) => {
    const a = v * SWING, co = Math.cos(a), si = Math.sin(a), px = -HX + 0.008, pz = 0.028;
    return add([HX + px * co + pz * si + (x || 0), (y || 0) - 0.01, -px * si + pz * co + (z || 0)], from(PALM, [0.0132, 0, 0]));
  };
  const C_HAND = [0.5, 0.5, 0.4];                                     /* travelling: a ready, half-closed hand */
  const OPENED = [0.3, 0.35, 0.3], FIST = [0.8, 0.95, 0.8], T_FIST = [0.8, 0.5, 0.6];   /* reaching for the bar; closed on it, thumb over the other side */
  const WRAP = [0.6, 0.6, 0.6];                                       /* round the rocket */
  const SLIP = [0.5, 0.45, 0.45], HEEL_C = [0.3, 0.4, 0.35], PALM_C = [0.08, 0.16, 0.12];
  const withM = (f) => { f.m = f.i; return f; };                     /* the other fingers go with the index */
  const SEAT = 0.205;                                                 /* the seated rocket's middle is this far inside the breech */

  /* Written once, for the plain reload (door at 0.36 s, rocket at 1.35, shut at 1.98, over at 2.4); a quicker one (upgrades) is the
     same film run faster, stretch by stretch, so that each of the rules' own moments still falls on its picture. */
  const PLAIN = { open: 0.36, rocket: 1.35, close: 1.98, dur: 2.4 }, SLIDE_T = [1.07, 1.255];
  function reload(r) {
    const a = film(PLAIN), from = [0, 0.36, 1.35, 1.98, 2.4], to = [0, r.open, r.rocket, r.close, r.dur];
    const at = (t) => { let i = 0; while (i < 3 && t > from[i + 1]) i++; return to[i] + (t - from[i]) * (to[i + 1] - to[i]) / (from[i + 1] - from[i]); };
    const warp = (keys) => keys.map((q) => [at(q[0])].concat(q.slice(1)));
    for (const n in a.parts) a.parts[n] = warp(a.parts[n]);
    for (const n in a.carry) a.carry[n] = warp(a.carry[n]);
    for (const n in a.fingers.L) a.fingers.L[n] = warp(a.fingers.L[n]);
    for (const n in a.hide) a.hide[n] = [a.hide[n][0], at(a.hide[n][1])];
    a.gun = warp(a.gun); a.L = warp(a.L); a.dur = dur = r.dur; gunKeys = a.gun; slideAt = [at(SLIDE_T[0]), at(SLIDE_T[1])];
    pushKeys = warp(pushKeys); tipKeys = warp(tipKeys);
    return a;
  }
  function film(r) {
    const o = r.open, k = r.rocket, c = r.close, d = r.dur;
    const lay = LAY, h0 = k - 0.28, up = o + 0.54, p0 = k - 0.07;                 /* where the hand lets go of the body, when, and when it starts to push */
    tipKeys = [[o + 0.3, 1], [up, 1], [up * 0.75 + (k - 0.36) * 0.25, 0.85], [up * 0.5 + (k - 0.36) * 0.5, 0.34], [up * 0.25 + (k - 0.36) * 0.75, 0.01], [k - 0.36, 0]].map((q) => [q[0], q[1] * TIP]); pushKeys = [[h0 - 0.02, lay + SEAT], [p0, lay + SEAT], [p0 + 0.03, (lay + SEAT) * 0.92], [k + 0.075, 0.03], [k + 0.11, 0], [k + 0.16, 0]];   /* seated at k + 0.11, on the thunk of rocket_load */
    const P = at(0.20, -0.165, -0.69), Q = turn(-0.02, -0.72, -0.1);              /* rear door turned up to the loading hand */
    const near = (dx, dy, dz) => [P[0] + dx, P[1] + dy, P[2] + dz];
    const tilt = (a, b, e) => [Q[0] + a, Q[1] + b, Q[2] + e];
    /* the door and its latch bar, one set of keys: drawn open with the bar in the fist, drawn back, let go ajar, and still until the palm is on it and
       pushes it shut */
    const AJAR = 0.27;
    const b0 = c - 0.32, b1 = c - 0.166;                               /* the fist is on the bar for the way back */
    const swing = [[0, 0], [o - 0.015, 0], [o + 0.027, 0.07], [o + 0.18, 0.88], [o + 0.24, 1], [b0 + 0.012, 1], [b0 + 0.057, 0.87], [b1, 0.35], [b1 + 0.022, AJAR], [c - 0.057, AJAR], [c, 0]];
    return {
      dur: d,
      gun: [[0, R, R], [0.09, [-0.01, 0.02, 0.0], [0.05, -0.1, 0.02]], [o - 0.1, near(0, 0, -0.02), Q], [o + 0.13, near(0.0, -0.012, -0.06), tilt(0.03, 0.02, -0.07)],
        [o + 0.3, near(-0.01, 0, -0.05), Q], [k - 0.36, near(-0.012, 0.006, 0), tilt(-0.03, 0.03, 0.06)], [k - 0.2, near(-0.004, 0, 0), tilt(-0.04, 0, 0.03)],
        [k - 0.04, near(0.0, -0.01, -0.008), tilt(-0.05, 0, 0)], [k + 0.14, near(0.012, -0.012, -0.04), tilt(-0.08, -0.03, -0.03)],
        [b0, near(0, -0.01, -0.06), tilt(-0.04, 0.03, 0.02)], [c - 0.08, near(0, -0.01, -0.03), tilt(-0.05, 0, 0)], [c + 0.02, near(0.012, -0.012, -0.04), tilt(-0.08, -0.03, -0.05)],
        [c + 0.13, near(0.004, 0.0, -0.01), tilt(0.01, 0.02, 0.02)], [d - 0.14, [0.012, -0.014, 0], [0.05, -0.05, 0.05]], [d, R, R]],
      parts: { breech: swing, handle: swing },
      hide: { rocket: [-1, o + 0.4] },
      carry: { rocket: [[0, 0], [o + 0.37, 0], [o + 0.38, 1], [h0, 1], [h0 + 0.02, 0]] },
      /* the shape is made on the way, a tenth of a second before the touch, and held until the hand is clear */
      fingers: { L: withM({
        i: [[0, 'hold'], [0.012, 'hold'], [0.07, OPENED], [o - 0.13, OPENED], [o - 0.05, FIST], [o + 0.24, FIST], [o + 0.29, OPENED], [o + 0.36, C_HAND],
          [o + 0.44, WRAP], [h0 - 0.01, WRAP], [h0 + 0.05, SLIP], [p0 - 0.07, HEEL_C], [k + 0.12, HEEL_C], [b0 - 0.13, OPENED], [b0 - 0.08, OPENED], [b0, FIST],
          [b1, FIST], [b1 + 0.04, PALM_C], [c + 0.12, PALM_C], [d - 0.14, 'hold'], [d, 'hold']],
        t: [[0, 'hold'], [0.012, 'hold'], [0.07, 'open'], [o - 0.13, 'open'], [o - 0.08, T_FIST], [o + 0.24, T_FIST], [o + 0.29, 'open'], [o + 0.44, 'hold'],
          [h0 - 0.01, 'hold'], [h0 + 0.07, 'open'], [k + 0.12, 'open'], [b0 - 0.08, 'open'], [b0, T_FIST], [b1, T_FIST], [b1 + 0.04, 'open'], [c + 0.04, 'open'],
          [d - 0.14, 'hold'], [d, 'hold']]
      }) },
      L: [[0, 'rest'], [0.05, 'gripL', [-0.062, -0.06, 0.038], [0.1, -0.9, 1.15], 'hold'], [0.14, 'away', [0.066, -0.288, -0.727], TRAVEL, 'hold', 'linear'], [0.222, 'away', [-0.002, -0.182, -0.628], TRAVEL, 'hold', 'linear'],
        [o - 0.06, 'part:handle', NEAR_BAR, BAR, 'hold'],
        [o - 0.024, 'part:handle', ON_BAR, BAR, 'hold'], [o + 0.24, 'part:handle', ON_BAR, BAR, 'hold'],
        [o + 0.272, 'part:handle', onBar(0.012, 0.04), LEAVE, 'hold'],
        [o + 0.45, 'magwell', midD(0, -0.19, 0.24), TUBE_D, 'hold'], [up, 'magwell', midD(0, -0.092, 0.24), TUBE_D, 'hold'],
        [k - 0.36, 'magwell', mid(0, -0.004, 0.208), TUBE, 'hold'], [h0, 'magwell', mid(0, 0, lay), TUBE, 'hold'], [h0 + 0.0001, 'magwell', SL.p, SL.r, 'hold', 'linear'], [p0 - 0.0251, 'magwell', SL.p, SL.r, 'hold', 'linear'],
        [p0 - 0.025, 'part:rocket', ON_TAIL, HEEL, 'hold'], [k + 0.12, 'part:rocket', ON_TAIL, HEEL, 'hold'],
        [b0 - 0.052, 'part:handle', OVER_BAR, BAR, 'hold'],
        [b0 - 0.012, 'part:handle', ON_BAR, BAR, 'hold'], [b1 + 0.01, 'part:handle', ON_BAR, BAR, 'hold', 'linear'],
        [c - 0.09, 'magwell', onDoor(AJAR, -0.034, -0.01, 0.028), PALM, 'hold'], [c - 0.06, 'magwell', onDoor(AJAR), PALM, 'hold'],
        [c - 0.031, 'magwell', onDoor(AJAR * 0.5), PALM, 'hold'], [c, 'magwell', onDoor(0), PALM, 'hold'], [c + 0.012, 'magwell', onDoor(0), PALM, 'hold'], [c + 0.082, 'magwell', onDoor(0.07, -0.02, -0.065, 0.05), TURNING, 'hold'],
        [c + 0.186, 'away', WAY, TRAVEL, 'hold'], [c + 0.275, 'away', HOME, TRAVEL, 'hold'],
        [d - 0.05, 'gripL', [-0.045, -0.085, 0.03], [0.1, -0.9, 1.15], 'hold'], [d, 'rest']]
    };
  }

  /* three beats: lay it across to read the far side, turn the back end up and tug the latch (the door cracks and snaps
     shut), then roll it home with a bounce onto the shoulder */
  function inspect() {
    const A = at(0.12, -0.15, -0.66), B = at(0.19, -0.16, -0.64), C = at(0.20, -0.165, -0.66);
    const crack = [[0, 0], [1.46, 0], [1.62, 0.14], [1.72, 0.12], [1.82, 0, 'in']];
    return {
      dur: 2.9,
      gun: [[0, R, R], [0.34, at(0.15, -0.17, -0.62), turn(0.1, 0.55, 0.28)], [0.62, A, turn(0.14, 0.92, 0.5)], [0.86, at(0.11, -0.142, -0.655), turn(0.19, 1.02, 0.62)],
        [1.08, B, turn(0.05, 0.1, -0.2)], [1.34, C, turn(-0.03, -0.66, -0.16)], [1.58, at(0.19, -0.172, -0.655), turn(0.02, -0.75, -0.05)],
        [1.84, C, turn(-0.04, -0.68, -0.2)], [2.12, at(0.2, -0.155, -0.56), turn(0.2, -0.1, 0.34)], [2.36, at(0.21, -0.2, -0.5), turn(0.3, 0.12, -0.52)],
        [2.6, at(0.215, -0.232, -0.45), turn(-0.04, -0.03, -0.08)], [2.9, R, R]],
      parts: { breech: crack, handle: crack },
      fingers: { L: withM({
        i: [[0, 'hold'], [0.84, 'hold'], [0.92, OPENED], [1.26, OPENED], [1.36, FIST], [1.84, FIST], [1.94, OPENED], [2.1, C_HAND], [2.5, 'hold'], [2.9, 'hold']],
        t: [[0, 'hold'], [0.84, 'hold'], [0.92, 'open'], [1.26, 'open'], [1.36, T_FIST], [1.84, T_FIST], [1.94, 'open'], [2.5, 'hold'], [2.9, 'hold']] }) },
      L: [[0, 'rest'], [0.86, 'rest'], [0.94, 'gripL', [-0.065, -0.05, 0.042], [0.1, -0.9, 1.15], 'hold'], [1.24, 'part:handle', NEAR_BAR, BAR, 'hold'], [1.36, 'part:handle', ON_BAR, BAR, 'hold'],
        [1.85, 'part:handle', ON_BAR, BAR, 'hold'], [1.95, 'part:handle', NEAR_BAR, LEAVE, 'hold'], [2.36, 'gripL', [-0.07, -0.06, 0.05], [0.1, -0.9, 1.15], 'hold'], [2.46, 'rest'], [2.9, 'rest']]
    };
  }
})();
