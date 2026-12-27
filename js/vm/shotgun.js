'use strict';
/* First-person animation data for the double barrel (format: see js/vm/pistol.js).
   The support hand works this gun: it follows the fore-end as the action breaks open and as it is snapped shut
   (the empty part 'fore' of the model rides on the barrels), and it takes each shell from below to its chamber. */
(function () {
  const SS = window.SS, R = [0, 0, 0];
  /* the model is tipped muzzle-up (see js/guns/shotgun.js). Data below is written for the LEVEL gun: V turns a gun-space
     offset and T a gun-space hand turn by the same angle. */
  const TIP = SS.shotgunTip || 0, QT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), TIP);
  const V = (p) => new THREE.Vector3(p[0], p[1], p[2]).applyQuaternion(QT).toArray();
  const T = (r) => new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'YXZ')).premultiply(QT), 'YXZ').toArray().slice(0, 3);
  /* THE SUPPORT HAND (C14-05): cupped under the wooden fore-end, palm flat against its belly, the fingers wrapped up the
     far (right) side and the thumb lying FORWARD along the near side. No part of it stands off the wood, so no floor or
     sky shows through the grip. REST_OFF (from the gripL anchor) and REST_ROT were fitted against today's arms (palm 13 mm
     under the wood's belly, thumb root 1 mm off its flank). FORE_AT(k) is the same hold on the 'fore' part while the barrels
     hang a fraction k open: place and turn swing with the barrels, so the hand never changes its grip. */
  const REST_OFF = [-0.0048, -0.013, -0.013], REST_LAY = 0.25;
  /* (C15-02: turned REST_LAY radians about the palm's normal, so the fingers cross the wood at a slant and the wrist follows the arm) */
  const REST_ROT = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.049, -1.391, 1.562, 'YXZ'))
    .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(REST_LAY, 0, 0))), 'YXZ').toArray().slice(0, 3);
  const OPEN = 0.611, X = new THREE.Vector3(1, 0, 0);
  const FORE = (k) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(REST_ROT[0], REST_ROT[1], REST_ROT[2], 'YXZ'))
      .premultiply(new THREE.Quaternion().setFromAxisAngle(X, -OPEN * k));
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    return T([e.x, e.y, e.z]);
  };
  /* (the viewmodel aims a 'part:fore' key at the part's own point plus (0, -0.022, 0.008) in gun space, 0.004 up in the part) */
  const FORE_AT = (k, d) => {
    const p = new THREE.Vector3(0.0042, -0.018, -0.001).applyAxisAngle(X, -OPEN * k);   /* seated palm from the part */
    const o = V([p.x, p.y, p.z]);
    o[1] += 0.022; o[2] -= 0.008;
    return d ? o.map((v, i) => v + V(d)[i]) : o;
  };
  /* ---------- this gun's own finger poses (C14-05), taught to the arms model through its public pose() ----------
     base: one of the arms' poses; i, m: curls in radians; td: direction of the thumb's first bone, tc: way its tip bends
     (both [toward the palm side, toward the thumb side = forward along the gun, along the fingers = across the gun]);
     tj: curl of the two outer thumb joints. */
  const POSES = {
    /* the fore-end hold: fingers round the far side, only a little past where they meet the wood (asked to curl much further,
       a finger jumps that far for a frame whenever it is fitted again), thumb along the wood */
    'scatter-hold': { base: 'hold', i: [1.22, 0.84, 0.58], m: [1.24, 0.9, 0.63], td: [0.4, 0.83, 0.41], tc: [0.2, -0.24, 0.95], tj: [0.1, 0.1] },
    /* a shell between the thumb's pad and the pads of the fingers, 40 mm out from the palm */
    /* the last push: the thumb's tip on the shell's base, the fingers folding in behind it */
    'scatter-push': { base: 'pinch', i: [0.97, 1.14, 0.68], m: [0.39, 1.27, 0.25], td: [0.54, 0.015, 0.842], tc: [1, 0, -0.3], tj: [0, 0] },
    'scatter-pinch': { base: 'pinch', i: [0.72, 0.78, 0.7], m: [0.74, 0.8, 0.72], td: [0.27, -0.1, 0.96], tc: [1, 0, -0.3], tj: [0.1, 0.15] }
  };
  const tx = new THREE.Vector3(), ty = new THREE.Vector3(), tz = new THREE.Vector3(), tm = new THREE.Matrix4();
  function shapeHand(model, side, d) {
    const sx = side === 'R' ? 1 : -1, pt = model.parts;
    for (const f of ['i', 'm']) if (d[f]) for (let j = 0; j < 3; j++) {
      const n = pt[side + f + (j + 1)];
      if (n) n.node.rotation.set(n.node.rotation.x, sx * d[f][j], 0);
    }
    const t1 = pt[side + 't1'], t2 = pt[side + 't2'], t3 = pt[side + 't3'];
    if (!d.td || !t1 || !t2 || !t3) return;
    tz.set(sx * d.td[0], -d.td[1], d.td[2]).normalize();
    tx.set(d.tc[0], -sx * d.tc[1], sx * d.tc[2]);
    tx.addScaledVector(tz, -tx.dot(tz)).normalize();
    ty.crossVectors(tz, tx);
    t1.node.quaternion.setFromRotationMatrix(tm.makeBasis(tx, ty, tz));
    t2.node.rotation.set(0, sx * d.tj[0], 0);
    t3.node.rotation.set(0, sx * d.tj[1], 0);
  }
  let taught = null;
  function learn() {
    const arms = SS.vm.arms, spec = arms && arms.spec;
    if (!spec || !spec.pose || taught === spec) return !!taught;
    const base = spec.pose;
    spec.pose = function (model, side, n) {
      const own = POSES[n];
      if (!own) return base.apply(this, arguments);
      base.call(this, model, side, own.base);
      shapeHand(model, side, own);
    };
    taught = spec;
    return true;
  }
  const own = (name, or) => (learn() ? name : or);
  /* THE SHELL IN THE HAND (C15-02). The shell itself travels (parts feedL / feedR bring it from the belt to its chamber's line,
     shellL / shellR push it home) and the hand rides on it with ONE grip: thumb on the near side, index and middle finger
     over the far side, on the rear half, so the front half can enter the chamber. In hand space the shell lies along
     +Y (forward = the thumb side) with the centre of its rim at NIPS. ROLL turns the hand round the shell, SWAY turns it
     about its palm's normal (both found by search for a wrist in line with the arm and a palm clear of the action).
     onShell(place): the hand's key when the rim is at `place`; HOME = slipped back, the thumb's tip on the shell's base for the last push.
     BACK: how far out the shell still is when the fingers reach the breech face and slip back. */
  const NIPS = new THREE.Vector3(0.0405, 0.0163, -0.0546), HOME = new THREE.Vector3(0.0465, 0.0425, -0.0357);
  const ROLL = 1.84, SWAY = -0.03, TILT = 0.53, BACK = 0.0485;
  const QB = new THREE.Quaternion().setFromAxisAngle(X, TIP - OPEN);                       /* the open barrels in gun space */
  const QH = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(Math.cos(ROLL), Math.sin(ROLL), 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-Math.sin(ROLL), Math.cos(ROLL), 0)))
    .premultiply(QB).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(SWAY, 0, TILT)));
  const NIPROT = new THREE.Euler().setFromQuaternion(QH, 'YXZ').toArray().slice(0, 3);
  /* (a 'part:' key starts from the middle of the shell's underside plus (0, -0.022, 0.008) in gun space) */
  const onShell = (at) => {
    const p = new THREE.Vector3(0, 0.0073, 0.0347).applyQuaternion(QB).sub(at.clone().applyQuaternion(QH));
    return [p.x, p.y + 0.022, p.z - 0.008];
  };
  /* the same grip on a shell that is `v` (metres, in the barrels' own space) away from its seat, from the chamber's anchor: for the
     way to the belt, while the part itself is still elsewhere */
  const offSeat = (at, v) => new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(QB).sub(at.clone().applyQuaternion(QH)).toArray();
  /* THE TOP LEVER: the firing hand climbs the wrist of the stock until the thumb lies on the lever's tail, then rolls it
     to the right. (Palm places and turns measured on the tipped model: the thumb tip goes from the tail to 17 mm across.) */
  const rest = 'rest';
  const Q9 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), TIP - 0.09);   /* (they were taken at a tip of 0.09) */
  const W = (p) => new THREE.Vector3(p[0], p[1], p[2]).applyQuaternion(Q9).toArray();
  const onLever = (t) => [t, 'gripR', W([0.010, 0.040, -0.036]), [TIP - 0.38, 0, -0.3], 'hold'];
  const across = (t) => [t, 'gripR', W([0.010, 0.050, -0.046]), [TIP - 0.58, 0, -0.5], 'hold'];
  const thumbLever = (at, to, dur) => [[0, rest], [Math.max(0.01, at - 0.12), rest], onLever(at), across(to), across(to + 0.13), [to + 0.36, rest], [dur, rest]];

  /* ONE TRIGGER A BARREL (the optional fire track; an older viewmodel ignores it): the front one fires the first, then the
     index slides back to the rear one for the second */
  const still = [[0, 0]], pull = [[0, 0], [0.016, 1], [0.11, 1], [0.2, 0]];
  const back = [[0, [0.3, 0.92, 0.78]], [0.13, [0.3, 0.95, 0.8]], [0.24, 'trigger']];
  const fire = [
    { dur: 0.24, parts: { trigger: [[0, 1], [0.11, 1], [0.2, 0]], trigger2: still } },
    { dur: 0.24, parts: { trigger: still, trigger2: pull }, fingers: { R: { i: back } } }
  ];

  const DEF = {
    fire,
    hip: [0.163, -0.134, -0.395], hipRot: [-TIP, 0.04, 0], aim: 0.21, flash: 0.28, smoke: 3, kick: { z: 1.7, pitch: 4.0, roll: 2.3 },
    /* aimed, the support elbow stands out to the left, on the line of the hand (it hung under the gun: the wrist folded 80 degrees) */
    aimArm: { L: { sho: [0.27, -0.54, 0], pole: [0.9, -0.5, 0] } },
    handR: { off: V([0.018, 0, 0.004]), rot: T([0.12, 0, 0]) },
    handL: { off: V(REST_OFF), rot: T(REST_ROT) },
    anims: { reload: reload, reloadEmpty: reload, inspect: lookOver }
  };
  SS.vm.define('shotgun', DEF);
  /* (define() copies the spec: the live one gets the getter) */
  Object.defineProperty(SS.vm.defs.shotgun, 'poseL', { configurable: true, enumerable: true, get: () => own('scatter-hold', 'hold') });

  /* three beats: the flat of the action, a look into the chambers, snap it shut and roll it back to the shoulder */
  function lookOver() {
    const f = 'part:fore', HOLD = own('scatter-hold', 'hold');
    return {
      dur: 2.95,
      R: thumbLever(1.22, 1.34, 2.95),
      fingers: {},                      /* the thumb is placed by the hand keys above */
      gun: [[0, R, R], [0.42, [-0.072, 0.042, 0], [0.1, 0.72, 0.32]], [0.98, [-0.088, 0.062, -0.012], [0.25, 0.98, 0.6]],
        [1.38, [-0.072, 0.08, -0.08], [0.28, 0.36, -0.36]], [1.74, [-0.064, 0.086, -0.074], [0.44, 0.24, -0.48]],
        [2.0, [-0.076, 0.062, -0.082], [0.14, 0.3, -0.36], 'in'], [2.17, [-0.052, 0.1, -0.062], [0.52, 0.12, -0.12], 'out'],
        [2.5, [-0.025, 0.045, -0.02], [0.06, -0.24, -0.62]], [2.95, R, R]],
      parts: {
        latch: [[0, 0], [1.22, 0], [1.34, 1], [1.62, 1], [1.8, 0]],
        barrels: [[0, 0], [1.37, 0], [1.62, 0.72], [1.98, 0.8, 'in'], [2.13, 0]]
      },
      L: [[0, 'rest'], [0.16, 'rest'],
        [0.55, f, FORE_AT(0, [-0.006, -0.012, -0.016]), FORE(0), 'relax'], [0.82, f, FORE_AT(0, [0, -0.002, 0.018]), FORE(0), HOLD],
        [1.12, f, FORE_AT(0, [0.001, -0.004, 0.006]), FORE(0), HOLD], [1.34, f, FORE_AT(0), FORE(0), HOLD], [1.62, f, FORE_AT(0.72), FORE(0.72), HOLD],
        [1.98, f, FORE_AT(0.8), FORE(0.8), HOLD], [2.13, f, FORE_AT(0), FORE(0), HOLD], [2.36, 'rest'], [2.95, 'rest']]
    };
  }

  /* break it, the empties jump out, two shells from the belt one after the other, snap it shut with the wrists */
  function reload(r) {
    const o = r.open, ej = r.eject, s1 = r.shell1, s2 = r.shell2, c = r.close, d = r.dur, mid = (s1 + s2) / 2;
    const P = [-0.08, 0.034, -0.086], Q = [0.53, 0.39, 0.27], end = Math.min(c + 0.19, d - 0.08);
    const at = (dx, dy, dz) => [P[0] + dx, P[1] + dy, P[2] + dz], turn = (dx, dy, dz) => [Q[0] + dx, Q[1] + dy, Q[2] + dz];
    const HOLD = own('scatter-hold', 'hold'), NIP = own('scatter-pinch', 'pinch'), SHOVE = own('scatter-push', 'pinch');
    /* one shell: at the belt from b0 (in the hand, at the edge of the picture), in line with the bore at s - 0.13, half in at s - 0.08;
       there the fingers slip back to the rim and push it home by s */
    const GRIP = onShell(NIPS), PUSH = onShell(HOME), HALF = BACK / 0.07, THERE = 0.13, HALFAT = 0.08;
    const b1 = s1 - 0.29, b2 = s2 - 0.28, F = SS.shotgunFeed, BELT = offSeat(NIPS, [F[0], F[1], F[2] + 0.07]);
    const L = [[0, 'rest'], [o * 0.55, 'part:fore', FORE_AT(0), FORE(0), HOLD], [o + 0.16, 'part:fore', FORE_AT(1), FORE(1), HOLD],
      [ej - 0.07, 'part:fore', FORE_AT(1), FORE(1), HOLD]];
    const feed = (n, b0, s) => L.push([b0, 'chamber' + n, BELT, NIPROT, NIP], [b0 + 0.001, 'part:shell' + n, GRIP, NIPROT, NIP],
      [s - HALFAT, 'part:shell' + n, GRIP, NIPROT, NIP], [s - 0.045, 'part:shell' + n, PUSH, NIPROT, SHOVE], [s, 'part:shell' + n, PUSH, NIPROT, SHOVE],
      [s + 0.03, 'chamber' + n, offSeat(HOME, [-0.015, -0.004, 0.022]), NIPROT, SHOVE]);
    feed('L', b1, s1);
    feed('R', b2, s2);
    /* out to the left and down, clear of the action, then round to the fore-end */
    L.push([s2 + 0.092, 'chamberL', offSeat(HOME, [-0.055, -0.03, -0.035]), NIPROT, NIP], [s2 + 0.195, 'part:fore', FORE_AT(1, [-0.025, -0.025, 0.028]), FORE(1), 'relax'],
      [c - 0.09, 'part:fore', FORE_AT(1), FORE(1), HOLD], [c + 0.01, 'part:fore', FORE_AT(0), FORE(0), HOLD], [end, 'rest'], [d, 'rest']);
    const out = (s) => [[0, 0], [ej - 0.05, 0], [ej + 0.05, 1], [s - THERE, 1], [s - HALFAT, HALF], [s - 0.045, HALF], [s, 0]];
    const bring = (b0, s) => [[0, 0], [ej + 0.055, 0], [ej + 0.06, 1], [b0, 1], [s - THERE, 0]];
    return {
      dur: d,
      R: thumbLever(o - 0.09, o + 0.01, d),
      fingers: {},
      /* first the gun stays nearly level, its top to the eye, so the thumb is seen on the lever; then it falls into the pose */
      gun: [[0, R, R], [o - 0.04, [-0.03, 0.035, -0.04], [-0.04, 0.05, 0.22]], [o + 0.03, [-0.033, 0.038, -0.042], [-0.03, 0.06, 0.24]],
        [o + 0.18, at(0, -0.022, 0.006), turn(-0.14, 0, 0.03)],
        /* the ejectors throw toward the eye: hold the breech low and well out as they go, so the empties stay small */
        [ej - 0.02, at(0.012, -0.014, -0.052), turn(0.14, 0, -0.03)], [ej + 0.12, at(0.012, -0.022, -0.05), Q], [ej + 0.26, P, Q],
        [s1 - 0.09, P, Q], [s1 + 0.02, at(0.006, -0.01, -0.008), turn(-0.05, 0.02, 0.04)], [mid, P, Q],
        [s2 - 0.09, P, Q], [s2 + 0.02, at(0.006, -0.01, -0.008), turn(-0.05, 0.02, 0.04)],
        [c - 0.13, at(0, -0.028, -0.004), turn(-0.18, -0.02, 0.08), 'in'],
        [c + 0.04, at(0.012, 0.02, 0.012), turn(0.16, -0.14, 0.15), 'out'],
        [end, at(0.03, -0.02, 0.028), turn(-0.22, -0.2, 0.34)], [d, R, R]],
      parts: {
        latch: [[0, 0], [o - 0.09, 0], [o + 0.01, 1], [o + 0.18, 1], [ej, 0]],
        barrels: [[0, 0], [o + 0.02, 0], [o + 0.18, 1], [c - 0.11, 1, 'in'], [c, 0]],
        shellL: out(s1), shellR: out(s2), feedL: bring(b1, s1), feedR: bring(b2, s2)
      },
      hide: { shellL: [ej + 0.05, b1], shellR: [ej + 0.05, b2] },
      carry: {},                        /* (nothing is glued to the hand; the viewmodel keeps the breech in the picture when this is here) */
      ev: [[ej + 0.05, 'shell', 'shellL'], [ej + 0.05, 'shell', 'shellR']],
      L
    };
  }
})();
