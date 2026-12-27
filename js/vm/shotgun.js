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
    /* (C16-03) the pinch: thumb on one side of the shell, the bent index on the other, the other three round the second shell */
    'scatter-nip': { base: 'fist', i: [0.554, 1.688, 0.906], m: [0.994, 1.638, 0.615], td: [0.312, 0.407, 1.538], tc: [0.3, -1, 0], tj: [0.224, 0.07] },
    /* the push: the thumb's tip on the shell's base, the index folded away in front of the breech */
    'scatter-push': { base: 'fist', i: [1.615, 1.062, 0.277], m: [0.994, 1.638, 0.615], td: [0.642, 0.364, 1.808], tc: [0.3, -1, 0], tj: [0.066, 0.001] },
    /* the firing hand's thumb out on the top lever, the other fingers round the wrist of the stock */
    'scatter-lever': { base: 'hold', i: [0.3, 0.4, 0.3], m: [1.15, 0.9, 0.6], td: [-0.259, 0.481, 0.38], tc: [1, 0, 0.2], tj: [0.851, 0.186] },
    /* the pinch again, with the last shell: the other three fingers shut, empty */
    'scatter-last': { base: 'fist', i: [0.554, 1.688, 0.906], m: [1.5, 1.65, 0.7], td: [0.312, 0.407, 1.538], tc: [0.3, -1, 0], tj: [0.224, 0.07] },
    /* the index lifts to let the second shell by on its way up out of the fist */
    'scatter-pass': { base: 'fist', i: [0.3, 0.5, 0.35], m: [1.3, 1.6, 0.7], td: [0.312, 0.407, 1.538], tc: [0.3, -1, 0], tj: [0.224, 0.07] },
    /* a hand on the way: half shut, the thumb along the index */
    'scatter-loose': { base: 'relax', i: [0.95, 1.05, 0.6], m: [1.05, 1.15, 0.65], td: [0.6, 0.35, 1.1], tc: [0.3, -1, 0], tj: [0.2, 0.2] },
    /* and its push, the fingers folded in */
    'scatter-end': { base: 'fist', i: [1.615, 1.062, 0.277], m: [1.5, 1.65, 0.7], td: [0.642, 0.364, 1.808], tc: [0.3, -1, 0], tj: [0.066, 0.001] }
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
  /* the two fired cases sit unseen inside the live shells: drawn only while they fly */
  let unseen = false;
  function hideSpent() {
    if (unseen) return;
    const m = SS.vm.models[SS.game.WEAPONS.findIndex((w) => w.id === 'shotgun')];
    if (!m) return;
    unseen = true;
    for (const S of 'LR') {
      const n = m.parts['spent' + S], fly = m.parts['flyZ' + S];
      let on = true;
      if (n && fly) Object.defineProperty(n.node, 'visible', { configurable: true, get: () => on && fly.v > 0, set: (v) => { on = v; } });
    }
  }
  let taught = null;
  function learn() {
    hideSpent();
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
  /* THE SHELLS IN THE HAND (C16-03). The hand comes up from the belt ONCE, from the left and below, with two shells in a shut fist: one
     between the thumb and the side of the index, nose forward, one lying across the palm under the other fingers. It rides on the empty
     part 'load' (the rim of the shell in the pinch, in the barrels' space) with one fixed turn, and the shells' own tracks are the same
     keys, so shell and fingers cannot part. When the first is home the second is drawn up out of the fist and tipped into the same pinch. */
  const vec3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  /* in hand space (metres: palm side, thumb side, back toward the wrist): NIPS the rim in the pinch, HOME the same when the thumb's tip
     pushes on it, STOWED the second one's rim in the fist, BORE the way a pinched shell points. Fitted together with the finger poses.
     ROLL: the hand's turn round the bore (0: thumb to the right, palm down). BACK: how far out the shell still is when the index
     reaches the breech and folds away, and the thumb does the rest. (SS.shotgunStow belongs to ROLL and BORE: a shell across the palm.) */
  const ROLL = 0.55, BORE = vec3([0.035, -0.021, -0.819]).normalize(), BACK = 0.025, BORES = 0.028;
  const NIPS = vec3([0.035, 0.0429, -0.0505]), STOWED = vec3([0.0209, 0.0185, -0.0361]), HOME = vec3([0.0359, 0.0435, -0.0489]);
  const QB = new THREE.Quaternion().setFromAxisAngle(X, TIP - OPEN);                       /* the open barrels in gun space */
  const side = new THREE.Vector3(0, 1, 0).addScaledVector(BORE, -BORE.y).normalize(), out = new THREE.Vector3(Math.cos(ROLL), Math.sin(ROLL), 0), fwd = new THREE.Vector3(0, 0, -1);
  const QL = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(out, fwd, out.clone().cross(fwd)))      /* the hand in the barrels' space */
    .multiply(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, BORE, side.clone().cross(BORE)).transpose()));
  const QH = QB.clone().multiply(QL), NIPROT = new THREE.Euler().setFromQuaternion(QH, 'YXZ').toArray().slice(0, 3);
  /* (a 'part:' key starts 4 mm over an empty part's own point plus (0, -0.022, 0.008) in gun space) */
  const RIDE = new THREE.Vector3(0, -0.004, 0).applyQuaternion(QB).sub(NIPS.clone().applyQuaternion(QH)).add(new THREE.Vector3(0, 0.022, -0.008)).toArray();
  /* SLIP: the pinch point when the thumb's tip has the rim; SECOND: the stowed shell's rim from the first one's (barrels' space) */
  const SLIP = NIPS.clone().sub(HOME).applyQuaternion(QL).toArray(), SECOND = STOWED.clone().sub(NIPS).applyQuaternion(QL).toArray();
  /* between the wood and the shells the wrist rolls over: k of the way from the hold on the open fore-end to the pinch */
  const ROLLED = (k) => new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(...FORE(1), 'YXZ'))
    .slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(...NIPROT, 'YXZ')), k), 'YXZ').toArray().slice(0, 3);
  /* (a rim held at p of the hand instead of the pinch: how far from it, in the barrels' space) */
  const inHand = (p) => vec3(p).sub(NIPS).applyQuaternion(QL).toArray();
  const BELT = [-0.14, -0.135, 0.115];
  /* THE TOP LEVER (C16-03): the firing hand slides up the wrist of the stock until the thumb's tip lies on the lever's tail, then rolls
     it to the right and goes with it. Place and turn from the gripR anchor of the level gun, found by search together with the thumb:
     its tip on the tail at both ends, the palm clear of the wood, the wrist in line with the arm. */
  const rest = 'rest';
  const LEVER = [[0.0349, 0.004, -0.0314], [-0.118, 0.127, 0.177]], ACROSS = [[0.0411, 0.0061, -0.0273], [-0.133, -0.124, 0.159]];
  const onLever = (t) => [t, 'gripR', V(LEVER[0]), T(LEVER[1]), own('scatter-lever', 'hold')];
  const across = (t) => [t, 'gripR', V(ACROSS[0]), T(ACROSS[1]), own('scatter-lever', 'hold')];
  const thumbLever = (at, to, dur) => [[0, rest], [Math.max(0.01, at - 0.15), rest], onLever(at - 0.035), onLever(at), across(to), across(to + 0.13), [to + 0.36, rest], [dur, rest]];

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
    const LK = [0.44, 0.34, 0];
    const f = 'part:fore', HOLD = own('scatter-hold', 'hold');
    return {
      dur: 2.95,
      R: thumbLever(1.22, 1.34, 2.95),
      fingers: {},                      /* the thumb is placed by the hand keys above */
      gun: [[0, R, R], [0.42, [-0.072, 0.042, 0], [0.1, 0.72, 0.32]], [0.98, [-0.088, 0.062, -0.012], [0.25, 0.98, 0.6]],
        [1.38, [-0.072, 0.08, -0.08], [0.28, LK[1], LK[2]]], [1.74, [-0.064, 0.086, -0.074], [LK[0], LK[1] - 0.1, LK[2] - 0.1]],
        [2.0, [-0.076, 0.062, -0.082], [LK[0] - 0.3, LK[1] - 0.05, LK[2]], 'in'], [2.17, [-0.052, 0.1, -0.062], [LK[0] + 0.08, 0.12, -0.06], 'out'],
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

  /* break it, the empties jump out, both shells from the belt in one hand, one after the other into the chambers, snap it shut */
  function reload(r) {
    const o = r.open, ej = r.eject, s1 = r.shell1, s2 = r.shell2, c = r.close, d = r.dur, mid = (s1 + s2) / 2;
    const P = [-0.12, 0.02, -0.05], Q = [0.85, -0.22, 0.35], end = Math.min(c + 0.19, d - 0.08);
    const P0 = [-0.08, 0.034, -0.086], Q0 = [0.53, 0.39, 0.27];      /* the action breaks and shuts here; P, Q: the breech up to the eye, its mouth toward the left hand */
    const at = (dx, dy, dz) => [P[0] + dx, P[1] + dy, P[2] + dz], turn = (dx, dy, dz) => [Q[0] + dx, Q[1] + dy, Q[2] + dz];
    const OP = [-0.05, 0.036, -0.05], OQ = [0.041, 0.36, 0.278];
    const HOLD = own('scatter-hold', 'hold'), NIP = own('scatter-nip', 'pinch'), SHOVE = own('scatter-push', 'pinch'), LAST = own('scatter-last', 'pinch'), DONE = own('scatter-end', 'pinch'), PASS = own('scatter-pass', 'pinch'), LOOSE = own('scatter-loose', 'relax');
    const WRAP = [0.5, 0.7, 0.5], b = s1 - 0.34, LINE = 0.21, HALF = 0.155, SET = 0.055;
    /* where the hand's pinch is, from the left chamber (across, up, back), and the shells with it */
    const push = (s, x) => [[s - SET, x + SLIP[0], SLIP[1], BACK + SLIP[2]], [s, x + SLIP[0], SLIP[1], SLIP[2] + 0.002]];
    const way = [[b].concat(BELT), [s1 - LINE, 0, 0, 0.075], [s1 - HALF, 0, 0, BACK]].concat(push(s1, 0),
      [[s1 + 0.045, SLIP[0] - 0.01, SLIP[1] - 0.006, 0.045], [s1 + 0.11, 0.008, -0.004, 0.08], [s1 + 0.17, BORES - 0.006, 0, 0.088], [s2 - LINE, BORES, 0, 0.075], [s2 - HALF, BORES, 0, BACK]], push(s2, BORES),
      [[s2 + 0.04, BORES + SLIP[0] - 0.016, SLIP[1], SLIP[2] + 0.022], [s2 + 0.09, -0.042, -0.024, -0.012], [s2 + 0.165, -0.024, -0.044, -0.158]]);
    const L1 = way.slice(0, 3).concat([[s1 - SET, 0, 0, BACK], [s1, 0, 0, 0]]);
    /* (the second shell: in the curled fingers until the first is home, then lifted off the palm, drawn up out of them past the index, and tipped forward into the pinch) */
    const stowed = (k) => [k[0], k[1] + SECOND[0], k[2] + SECOND[1], k[3] + SECOND[2]], DRAWN = inHand([0.039, 0.061, -0.047]), LIFT = inHand([0.0238, 0.0225, -0.0378]);
    const L2 = way.slice(0, 5).map(stowed).concat([[s1 + 0.045, SLIP[0] - 0.01 + LIFT[0], SLIP[1] - 0.006 + LIFT[1], 0.045 + LIFT[2]], [s1 + 0.11, 0.008 + DRAWN[0], -0.004 + DRAWN[1], 0.08 + DRAWN[2]]], way.slice(7, 10), [[s2 - SET, BORES, 0, BACK], [s2, BORES, 0, 0]]);
    const trk = (list, n, less, unit) => (list === way ? [] : [[0, 0], [b - 0.001, 0]]).concat(list.map((k) => [k[0], (k[n] - less) / unit]));
    const ride = (t, pose) => [t, 'part:load', RIDE, NIPROT, pose];
    const L = [[0, 'rest'], [o * 0.55, 'part:fore', FORE_AT(0), FORE(0), HOLD], [o + 0.16, 'part:fore', FORE_AT(1), FORE(1), HOLD],
      [ej - 0.1, 'part:fore', FORE_AT(1), FORE(1), HOLD],
      /* down to the belt: the fingers shut as they leave the wood, the wrist already turning */
      [ej - 0.05, 'part:fore', FORE_AT(1, new THREE.Vector3(0.012, -0.042, 0.014).applyAxisAngle(X, -OPEN).toArray()), ROLLED(0), HOLD],
      [ej + 0.025, 'part:fore', FORE_AT(1, new THREE.Vector3(-0.1, -0.09, 0.14).applyAxisAngle(X, -OPEN).toArray()), ROLLED(0.75), LAST],
      ride(b, NIP), ride(s1 - HALF, NIP), ride(s1 - SET, SHOVE), ride(s1 + 0.005, SHOVE), ride(s1 + 0.045, PASS), ride(s1 + 0.1, PASS), ride(s1 + 0.17, LAST), ride(s2 - HALF, LAST), ride(s2 - SET, DONE), ride(s2 + 0.04, DONE), [s2 + 0.09, 'part:load', RIDE, ROLLED(0.95), LAST], [s2 + 0.165, 'part:load', RIDE, ROLLED(0.35), LAST],
      [s2 + 0.24, 'part:fore', FORE_AT(1, [0.01, -0.036, 0.022]), FORE(1), LOOSE],
      [c - 0.07, 'part:fore', FORE_AT(1), FORE(1), HOLD], [c + 0.01, 'part:fore', FORE_AT(0), FORE(0), HOLD], [end, 'rest'], [d, 'rest']];
    /* a fired case: started out by the extractor as the barrels drop, then thrown back, over the stock and away to the right */
    const thrown = (S, t, k, parts) => {
      parts['flyZ' + S] = [[0, 0], [t - 0.001, 0], [t, 0.09], [t + 0.07, 0.75], [t + 0.38, 1.1 * k]];
      parts['flyX' + S] = [[0, 0], [t + 0.02, 0], [t + 0.12, 0.7 * k], [t + 0.38, 3.9 * k]];
      parts['flyY' + S] = [[0, 0], [t + 0.02, 0], [t + 0.1, 0.16 * k], [t + 0.16, 0.16 * k], [t + 0.38, -2.4]];
      parts['spent' + S] = [[0, 0], [t + 0.05, 0, 'linear'], [t + 0.38, -5.5 * k], [d, -5.5 * k]];
    };
    const kick = [[0, 0], [o + 0.08, 0], [o + 0.18, 0.09], [ej, 0.09], [ej + 0.02, 0]];
    const parts = {
      latch: [[0, 0], [o - 0.06, 0], [o + 0.02, 1], [o + 0.18, 1], [ej, 0]],
      barrels: [[0, 0], [o + 0.02, 0], [o + 0.18, 1], [c - 0.08, 1, 'in'], [c, 0]],
      stow: [[0, 0], [b - 0.01, 0], [b - 0.005, 1], [s1 + 0.07, 1], [s1 + 0.165, 0]],
      loadX: trk(way, 1, 0, 0.1), loadY: trk(way, 2, 0, 0.1), load: trk(way, 3, 0, 0.07),
      alongXL: trk(L1, 1, 0, 0.1), alongYL: trk(L1, 2, 0, 0.1), shellL: kick.concat(trk(L1, 3, 0, 0.07).slice(1)),
      alongXR: trk(L2, 1, BORES, 0.1), alongYR: trk(L2, 2, 0, 0.1), shellR: kick, alongZR: trk(L2, 3, 0, 0.07)
    };
    thrown('L', ej, 0.92, parts);
    thrown('R', ej + 0.014, 1.08, parts);
    return {
      dur: d,
      R: thumbLever(o - 0.06, o + 0.02, d),
      /* the firing index, straight along the frame at the lever, closes round the grip while the gun stands on end */
      fingers: { R: { i: [[0, 'grip'], [ej - 0.05, 'grip'], [ej + 0.14, WRAP], [c - 0.12, WRAP], [c + 0.05, 'grip'], [d, 'grip']] } },
      /* first the gun stays nearly level, its top to the eye, so the thumb is seen on the lever; then it falls into the pose */
      gun: [[0, R, R], [o - 0.07, OP, OQ], [o + 0.02, OP, OQ],
        [o + 0.18, [P0[0], P0[1] - 0.022, P0[2] + 0.006], [Q0[0] - 0.14, Q0[1], Q0[2] + 0.03]],
        [ej + 0.06, at(0.004, 0.004, -0.014), turn(0.05, 0.05, 0)], [ej + 0.2, P, Q],
        [s1 - 0.09, P, Q], [s1 + 0.02, at(0.004, 0.003, -0.012), turn(0.05, -0.02, -0.03)], [mid, P, Q],
        [s2 - 0.09, P, Q], [s2 + 0.02, at(0.004, 0.003, -0.012), turn(0.05, -0.02, -0.03)],
        [c - 0.12, [P0[0], P0[1] - 0.028, P0[2] - 0.004], [Q0[0] - 0.18, Q0[1] - 0.02, Q0[2] + 0.08], 'in'],
        [c + 0.04, [P0[0] + 0.012, P0[1] + 0.02, P0[2] + 0.012], [Q0[0] + 0.16, Q0[1] - 0.14, Q0[2] + 0.15], 'out'],
        [end, [P0[0] + 0.03, P0[1] - 0.02, P0[2] + 0.028], [Q0[0] - 0.22, Q0[1] - 0.2, Q0[2] + 0.34]], [d, R, R]],
      parts,
      hide: { shellL: [ej, b], shellR: [ej + 0.014, b], spentL: [ej + 0.38, d], spentR: [ej + 0.394, d] },
      carry: {},                        /* (nothing is glued to the hand; the viewmodel keeps the breech in the picture when this is here) */
      L
    };
  }
})();
