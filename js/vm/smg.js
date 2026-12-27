'use strict';
/* First-person animation data for the Buzzsaw SMG (format: see js/vm/pistol.js).
   The support hand lives on the angled foregrip ('rest' on gripL: see POST below), the firing hand never leaves the pistol grip
   (index straight along the frame while the gun is being handled). Reload: the gun is canted so the magazine well
   faces the left hand, which strips the old magazine, brings a new one up from below, seats it with a push and, if
   the gun ran dry, hooks the left-side charging handle (anchor 'charge'). Look-over: left side, magazine check, ejection port side. */
(function () {
  const SS = window.SS, R = [0, 0, 0];
  const E3 = (r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'YXZ'));
  const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  /* the palm centre that puts the point `seat` of the hand (hand space) on the point `at` of the gun */
  const palmAt = (at, rot, seat) => V(at).sub(V(seat).applyQuaternion(E3(rot)));

  /* THE MAGAZINE GRIP. One grip for the whole trip: palm on the magazine's left face close under the well, fingers round its
     front, thumb behind. The keys ride the target 'mag' (a point under the base plate, turned with the gun, not with the
     magazine), so the grip is worked out for the value v the magazine has at that key: MAG_AT(v) is where the moving part
     stands (the same numbers as `move` and `rot` in js/guns/smg.js). d: how far from the grip, in the hand's own frame. */
  const GRIP_ROT = [0.42, -0.3, 0.05], GRIP_ON = [0, -0.086, -0.007], GRIP_SEAT = [0.0265, 0, -0.018];
  const MOVE = [0, -0.27, -0.02], TURN = 0.2, HOME = [0, 0, -0.099], BASE = [0, -0.199, -0.019], UNDER = [0, -0.022, 0.008];
  const magPoint = (v, p) => V(p).applyQuaternion(E3([TURN * v, 0, 0])).add(V(HOME)).addScaledVector(V(MOVE), v);
  const onMag = (t, v, pose, d) => {
    const q = E3([TURN * v, 0, 0]).multiply(E3(GRIP_ROT)), e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    const palm = magPoint(v, GRIP_ON).sub(V(GRIP_SEAT).applyQuaternion(q)); if (d) palm.add(V(d).applyQuaternion(q));
    return [t, 'mag', palm.sub(magPoint(v, BASE)).sub(V(UNDER)).toArray(), [e.x, e.y, e.z], pose];
  };
  const UP = [0.1, -0.5, 1.2];                 /* left hand: palm up under the magazine's base plate */
  const under = (x, y, z, fwd) => { const q = V([0, 0, -(fwd === undefined ? 0.024 : fwd)]).applyQuaternion(E3(UP)); return [x + q.x, y + q.y, z + q.z]; };   /* the plate on the middle of the palm, not on the fingers */

  /* THE RACK. The gun stays up in the picture, rolled so its left face and the knob look at the eye. The left hand comes up
     from the magazine with a straight wrist (HOOK is the hand turned to carry on the line of its own forearm). Index and middle
     finger reach past the knob and bend across its front (HOOK_SEAT is the crook they make, hand space), the thumb closes
     behind it, and the hand rides the bolt itself ('part:bolt'): the knob cannot leave the fingers during the pull. */
  const HOOK = [0.856, -0.353, -0.454];
  const KNOB = [-0.0325, 0.056, -0.115], HOOK_SEAT = [0.034, 0.018, -0.056], BOLT_AT = [-0.01348, 0.0175, -0.0613];
  const onKnob = (t, pose, d) => {
    const palm = palmAt(KNOB, HOOK, HOOK_SEAT); if (d) palm.add(V(d));
    return [t, 'part:bolt', palm.sub(V(BOLT_AT)).toArray(), HOOK, pose];
  };
  const CANT_P = [0.008, 0.015, -0.108], CANT_Q = [0.24, 0.2, -0.92];     /* canted: the well looks down and left */
  const CHG_P = [-0.01, 0.03, 0], CHG_Q = [0.06, 0.08, -0.42];              /* charging: held up, rolled a third of the way back from the cant */
  /* THE FORE-GRIP HOLD. The grip is a post angled forward (CANT) and out to the left (ROLL), the same two numbers as in
     js/guns/smg.js. THE WRIST DECIDES THE HOLD: the hand carries on the line of its own forearm. Palm on the post's left
     face, toward the arm (yaw near zero), fingers wrapping round the front, and the fist slanted on the post (tilt) as
     a real hand takes a raked grip. Measured bend between hand and forearm: 19 degrees at the hip, 18 aimed. (The hold
     from the far side, yaw -2.3, showed more fingers but folded the wrist 124 degrees: the player saw a hand "bent so
     hard inward".) The post sits in the crook of the fingers (SEAT, hand space), not in the middle of the palm. The wish
     for the fingers is a shut fist: the solver stops every joint where it meets the post.
     off = from the gripL anchor (the hand zone of the post) to the palm centre, gun space. */
  const SEAT = [0.0256, -0.0005, -0.0269], CANT = 0.3, ROLL = 0.65;
  /* the hand slanted `tilt` in its own palm, then turned `yaw` round the post's own axis, then raked and rolled with the post */
  const onPost = (yaw, tilt) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(CANT, 0, -ROLL, 'ZXY')).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)))
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, 0, 0)));
    const v = new THREE.Vector3(SEAT[0], SEAT[1], SEAT[2]).applyQuaternion(q), e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    return { off: [-v.x, -v.y, -v.z], rot: [e.x, e.y, e.z] };
  };
  const POST = onPost(-0.2, 0.3);
  const plus = (a, x, y, z) => [a[0] + x, a[1] + y, a[2] + z];
  const AWAY = plus(POST.off, -0.07, -0.07, 0.03);      /* from gripL: off the post, down and to the left */
  const FREE = onPost(0.4, 0.3).rot;                    /* and turned to carry on the line of its forearm */
  const firing = (d) => [[0, 'rest'], [0.14, 'rest', R, R, 'grip'], [d - 0.16, 'rest', R, R, 'grip'], [d, 'rest']];

  /* ---------- this gun's own finger poses, taught to the arms model through its public pose() ----------
     base: one of the arms' poses; i, m: curls in radians (index; the other three); td: direction of the thumb's first bone,
     tc: way its tip bends (both [toward the palm side, toward the thumb side, forward]); tj: curl of its two outer joints. */
  const POSES = {
    'buzz-mag': { base: 'hold', i: [1.25, 1.15, 0.75], m: [1.25, 1.15, 0.75], td: [1.2, 0.2, 0.3], tc: [0, 0.2, 1], tj: [0.7, 0.7] },
    'buzz-push': { base: 'flat', i: [0.22, 0.34, 0.2], m: [0.26, 0.38, 0.24], td: [0.15, 0.5, 0.85], tc: [1, -0.4, 0], tj: [0.15, 0.12] },
    'buzz-hook': { base: 'pinch', i: [0.1, 1.45, 0.5], m: [0.1, 1.45, 0.5], td: [0.1, 0.2, 0.9], tc: [1, -1, 0], tj: [0.6, 0.5] },
    'buzz-reach': { base: 'pinch', i: [0.05, 0.75, 0.3], m: [0.05, 0.75, 0.3], td: [0.1, 0.4, 0.85], tc: [1, -1, 0], tj: [0.4, 0.4] }
  };
  function shapeHand(model, side, d) {
    const sx = side === 'R' ? 1 : -1, pt = model.parts;
    for (const f of ['i', 'm']) if (d[f]) for (let j = 0; j < 3; j++) {
      const n = pt[side + f + (j + 1)];
      if (n) n.node.rotation.set(n.node.rotation.x, sx * d[f][j], 0);
    }
    const t1 = pt[side + 't1'], t2 = pt[side + 't2'], t3 = pt[side + 't3'];
    if (!d.td || !t1 || !t2 || !t3) return;
    const z = new THREE.Vector3(sx * d.td[0], -d.td[1], d.td[2]).normalize(), x = new THREE.Vector3(d.tc[0], -sx * d.tc[1], sx * d.tc[2]);
    x.addScaledVector(z, -x.dot(z)).normalize();
    t1.node.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
    t2.node.rotation.set(0, sx * d.tj[0], 0);
    t3.node.rotation.set(0, sx * d.tj[1], 0);
  }
  let taught = null;
  function learn() {
    const spec = SS.vm.arms && SS.vm.arms.spec;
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

  /* THE TRIP OF THE MAGAZINE. The hand comes back from the post, closes round the magazine, draws it straight down the well and
     on out of the picture (FAR), and comes back the same way with a full one in the same grip. The old one falls while both are
     out of sight. Then the hand slides down to the base plate and the palm drives it home on the rules' own magIn. */
  const FAR = 1.2;                             /* (past 1.2 the view slows a magazine down) */
  function reload(r, empty) {
    learn();
    const d = r.dur, mo = r.magOut, mi = r.magIn, rk = r.rack;
    const P = CANT_P, Q = CANT_Q;
    const gun = [[0, R, R], [mo * 0.5, [0.01, 0.022, -0.06], [0.14, 0.12, -0.62]], [mo - 0.03, P, Q],
      [mo + 0.07, plus(P, 0.006, -0.018, 0.008), plus(Q, -0.07, 0, -0.06)],       /* the magazine is yanked out */
      [mo + 0.24, plus(P, 0, 0.004, 0), plus(Q, 0.02, -0.03, 0.08)],
      [mi - 0.28, plus(P, -0.006, 0, -0.004), plus(Q, 0.04, -0.06, -0.07)],       /* tips toward the incoming hand */
      [mi - 0.07, P, Q],
      [mi + 0.04, plus(P, 0.004, 0.028, -0.004), plus(Q, 0.11, 0.02, 0.07)],      /* seated with a push */
      [mi + 0.17, plus(P, 0, -0.007, 0), plus(Q, -0.02, 0, -0.01)]];
    const G = 'buzz-mag', gone = mo + 0.27, back = mi - 0.45;
    const L = [[0, 'rest'], onMag(mo - 0.13, 0, 'relax', [-0.03, 0, 0.01]), onMag(mo - 0.03, 0, G),
      onMag(mo + 0.12, 0.55, G), onMag(gone, FAR, G), onMag(back, FAR, G), onMag(mi - 0.31, 0.48, G), onMag(mi - 0.23, 0.2, G),
      [mi - 0.17, 'mag', [-0.05, 0.1, 0.012], [0.42, -0.4, 0.3], 'buzz-push'], [mi - 0.11, 'mag', [-0.055, 0.03, 0.012], [0.35, -0.6, 0.65], 'relax'], [mi - 0.05, 'mag', under(-0.006, -0.012, 0), UP, 'buzz-push'],                                                         /* slides under the base */
      [mi + 0.01, 'mag', under(0, -0.001, 0), UP, 'buzz-push'], [mi + 0.09, 'mag', under(-0.008, -0.034, 0.004), UP, 'buzz-push']];     /* and drives it home */
    const a = {
      dur: d, gun, L, R: firing(d),
      parts: { mag: [[0, 0], [mo - 0.03, 0], [mo + 0.12, 0.55], [gone, FAR], [back, FAR], [mi - 0.31, 0.48], [mi - 0.23, 0.2], [mi - 0.06, 0.17], [mi, 0]] },
      ev: [[gone + 0.02, 'drop', 'mag']]
    };
    if (!empty) {
      gun.push([mi + 0.34, [0.012, 0.01, -0.055], [0.1, 0.1, -0.5]], [d - 0.09, [0.004, -0.009, 0.006], [0.035, -0.02, 0.05]], [d, R, R]);
      L.push([mi + 0.27, 'gripL', AWAY, FREE, 'relax'], [mi + 0.44, 'rest'], [d, 'rest']);
    } else {
      const P2 = CHG_P, Q2 = CHG_Q;
      gun.push([rk - 0.24, P2, Q2], [rk - 0.14, plus(P2, 0, 0.002, -0.004), plus(Q2, 0.01, 0.02, -0.02)],
        [rk - 0.02, plus(P2, 0.002, -0.004, 0.022), plus(Q2, -0.03, 0.03, -0.05)],   /* the pull comes back through the wrists */
        [rk + 0.08, plus(P2, 0, -0.006, -0.016), plus(Q2, 0.09, -0.02, 0.05)],       /* the bolt slams home */
        [rk + 0.2, P2, plus(Q2, 0, 0.02, 0)], [d - 0.07, [0.004, -0.01, 0.007], [0.035, -0.02, 0.055]], [d, R, R]);
      L.push(onKnob(rk - 0.27, 'buzz-reach', [-0.03, -0.01, 0]), onKnob(rk - 0.17, 'buzz-hook'), onKnob(rk, 'buzz-hook'),
        [rk + 0.09, 'charge', [-0.09, -0.05, 0.09], HOOK, 'buzz-reach'], [d - 0.05, 'rest'], [d, 'rest']);
      a.parts.bolt = [[0, 0], [rk - 0.16, 0], [rk - 0.03, 1], [rk, 1], [rk + 0.045, 0]];
    }
    return a;
  }

  SS.vm.define('smg', {
    hip: [0.14, -0.12, -0.38], aim: 0.34, handL: POST, poseL: 'fist', action: 'bolt',
    /* aimed: the support forearm leaves toward the lower left corner instead of standing in front of its own fingers */
    aimArm: { L: { sho: [0.5, -0.5, 0], pole: [1, -0.4, 0] } }, casing: true, flash: 0.14, smoke: 1.3, kick: { z: 0.5, pitch: 1.45, roll: 1.25 },
    anims: {
      reload: (r) => reload(r, false),
      reloadEmpty: (r) => reload(r, true),
      inspect: () => learn() && ({
        dur: 2.85,
        gun: [[0, R, R], [0.13, [0.006, -0.014, 0.008], [-0.06, -0.05, 0.07]],
          [0.52, [-0.082, 0.048, -0.03], [0.12, 0.78, -0.3]], [0.88, [-0.094, 0.058, -0.038], [0.2, 0.93, -0.52]],      /* 1: the left side */
          [1.2, [-0.062, 0.08, -0.07], [0.22, 0.28, -0.82]], [1.48, [-0.058, 0.086, -0.072], [0.27, 0.14, -1.02]],     /* 2: check the magazine */
          [1.7, [-0.06, 0.08, -0.07], [0.22, 0.2, -0.9]], [1.86, [-0.056, 0.098, -0.07], [0.32, 0.22, -0.8]],
          [2.14, [-0.058, 0.046, -0.022], [0.08, -0.18, 0.48]], [2.4, [-0.068, 0.054, -0.024], [0.11, -0.28, 0.64]],   /* 3: the port side */
          [2.6, [0.01, -0.014, 0.012], [0.1, 0.035, -0.1]], [2.85, R, R]],                                               /* snap back to ready */
        parts: { mag: [[0, 0], [1.16, 0], [1.38, 0.355], [1.52, 0.4], [1.65, 0.31], [1.74, 0.22], [1.84, 0]] },
        R: firing(2.85),
        /* the support hand lets go and drops low before the gun turns: held on, the turn swung the post into its forearm */
        L: [[0, 'rest'], [0.1, 'rest'], [0.4, 'gripL', AWAY, FREE, 'relax'], [0.8, 'gripL', plus(AWAY, 0, -0.02, 0.02), FREE, 'relax'], onMag(1.05, 0, 'relax', [-0.03, 0, 0.01]), onMag(1.16, 0, 'buzz-mag'),
          onMag(1.38, 0.355, 'buzz-mag'), onMag(1.52, 0.4, 'buzz-mag'), onMag(1.65, 0.31, 'buzz-mag'), onMag(1.74, 0.22, 'buzz-mag'), onMag(1.84, 0, 'buzz-mag'), onMag(1.94, 0, 'relax', [-0.03, 0, 0.01]),
          [2.2, 'gripL', AWAY, FREE, 'relax'], [2.52, 'gripL', AWAY, FREE, 'relax'], [2.83, 'rest'], [2.85, 'rest']]
      })
    }
  });
})();
