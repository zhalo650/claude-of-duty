'use strict';
/* First-person animation data for the rail lance (format: see js/vm/pistol.js).
   Reload: the gun comes up side on, the left hand takes the spent cell (thumb on the near face, fingers round the far one), draws it down the well
   and away, brings a fresh one up in the same grip, shows its contacts, lines it up and drives it home on the magIn moment. From empty the same
   hand then hooks the charging handle, draws it back with the bolt and lets it fly on the rack moment.
   Look-over: the left flank, a charge check on the handle, the cell drawn part way and pushed home, and a flick back to ready.
   Each shot: the bolt cycles and the cooling flaps snap open (the model's "hammer" hinge). */
(function () {
  const SS = window.SS, R = [0, 0, 0];
  const E3 = (r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'YXZ'));
  const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const plus = (a, x, y, z) => [a[0] + x, a[1] + y, a[2] + z];

  /* THE CELL'S ROAD. `mag` slides down the well, `cell` carries it aside and tips it: the same numbers as in js/guns/rail.js. at(p) = where the
     point p of the cell is, in gun space, when the two parts stand at v and c. */
  const HOME = [0, -0.008, -0.160], ASIDE = [-0.100, -0.060, 0.060], TIP = [0.40, 0, 0.35], DOWN = [0, -0.360, 0.012];
  const road = (v, c) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(TIP[0] * c, TIP[1] * c, TIP[2] * c));
    return { q, at: (p) => V(DOWN).multiplyScalar(v).add(V(p)).applyQuaternion(q).add(V(HOME)).addScaledVector(V(ASIDE), c) };
  };
  /* THE CELL GRIP, one for the whole trip. GRIP_ON (a point of the cell) lies in GRIP_SEAT (hand space, the crook of the hand). The target 'mag'
     is a point under the base shoe (BASE + UNDER) that turns with the gun only, so each key is worked out for where the parts stand at it.
     d: how far off the grip, in the hand's own frame. */
  const GRIP_ROT = [0.155, -0.440, 0.489], GRIP_ON = [0, -0.072, 0.0121], GRIP_SEAT = [0.0465, 0, 0.0027];
  const BASE = [0, -0.086, 0.0005], UNDER = [0, -0.022, 0.008];
  const onCell = (t, v, c, pose, d) => {
    const s = road(v, c), q = s.q.clone().multiply(E3(GRIP_ROT)), e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    const palm = s.at(GRIP_ON).sub(V(GRIP_SEAT).applyQuaternion(q)); if (d) palm.add(V(d).applyQuaternion(q));
    return [t, 'mag', palm.sub(s.at(BASE)).sub(V(UNDER)).toArray(), [e.x, e.y, e.z], pose];
  };

  /* THE HANDLE. The hand comes up from below and the left, palm toward the shooter: the index runs up in front of the knob and hooks over it, the
     thumb closes under it, the other fingers are curled below, and nothing of the hand lies over the receiver. It rides the bolt itself
     ('part:bolt', a point under it: BOLT_AT): the knob cannot leave the fingers during the pull. */
  const HOOK = [0.7436, -1.3338, 0.4324], HOOK_SEAT = [0.0277, 0.0204, -0.0598];
  const KNOB = [-0.047, 0.046, -0.075], BOLT_AT = [-0.0139, 0.0181, -0.0435];
  const onKnob = (t, pose, d) => {
    const palm = V(KNOB).sub(V(HOOK_SEAT).applyQuaternion(E3(HOOK))); if (d) palm.add(V(d));
    return [t, 'part:bolt', palm.sub(V(BOLT_AT)).toArray(), HOOK, pose];
  };

  const POSES = {
    'rail-cell': { base: 'hold', i: [1.159, 0.258, 0.577], m: [0.844, 1.028, 0.541], td: [0.946, 0.376, 0.141], tc: [0.089, -0.082, 0.993], tj: [1.34, 1.31] },     /* touches the cell all round by itself: the solver has nothing to push */
    'rail-reach': { base: 'hold', i: [0.78, 0.24, 0.4], m: [0.55, 0.75, 0.42], td: [0.946, 0.376, 0.141], tc: [0.089, -0.082, 0.993], tj: [0.42, 0.5] },     /* the same grip, opened: every digit only has to close */
    'rail-hook': { base: 'pinch', i: [0.223, 1.052, 1.073], m: [1.5, 1.672, 1.048], td: [0.078, 0.111, 1.393], tc: [0.706, -0.708, 0], tj: [0.314, 0.41] },
    'rail-off': { base: 'pinch', i: [0.16, 0.62, 0.42], m: [1.4, 1.5, 0.85], td: [0.2, 0.3, 1.2], tc: [0.706, -0.708, 0], tj: [0.25, 0.25] },
    'rail-loose': { base: 'hold', i: [1.08, 1.12, 0.62], m: [1.24, 1.26, 0.72], td: [0.5, 0.2, 0.85], tc: [1, -0.3, 0.2], tj: [0.42, 0.45] }     /* half closed: how a hand travels */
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

  /* the working pose: muzzle up 32 degrees, left side to the eye, the well open toward the left hand; and the same, eased back, for the handle */
  const P = [-0.115, 0.105, -0.07], Q = [0.56, 0.5, -0.45], P2 = [-0.1, 0.085, -0.065], Q2 = [0.48, 0.58, -0.3];
  const VIA = [-0.075, -0.05, 0.015], VIAQ = [0.3, -0.7, 0.55];         /* back to the fore grip from the left, clear of the cell */
  const FAR = [1.1, 1.0], SHOW = [0.24, 0.8];                 /* the cell (mag, cell) under the picture's edge; and held up beside the gun, contacts showing */

  function reload(empty) {
    return (r) => {
      learn();
      const d = r.dur, mo = r.magOut, mi = r.magIn, rk = r.rack, s = (mi - mo) / 0.97, G = 'rail-cell';
      const out = mo + 0.11 * s, gone = mo + 0.41 * s, way1 = mo + 0.21 * s, way2 = mo + 0.31 * s,     /* (way1, way2: the wrist turns with the cell) */
         back = mo + 0.435 * s, show = mi - 0.3 * s, turn = mi - 0.21 * s, line = mi - 0.12 * s;
      const gun = [[0, R, R], [mo * 0.42, [-0.04, 0.045, -0.02], [0.22, 0.16, -0.24]], [mo - 0.07, P, Q],
        [mo + 0.07 * s, plus(P, 0.004, -0.014, 0.004), plus(Q, -0.07, 0, 0.05)],              /* the tug of the cell coming out */
        [mo + 0.26 * s, plus(P, 0, 0.003, 0), plus(Q, 0.03, 0.03, 0)],
        [show + 0.05 * s, plus(P, -0.006, 0.004, 0), plus(Q, -0.02, -0.05, -0.07)],            /* leans toward the incoming cell */
        [mi - 0.07 * s, plus(P, 0, -0.005, 0), plus(Q, -0.02, 0, -0.01)],
        [mi + 0.04 * s, plus(P, 0.004, 0.026, -0.003), plus(Q, 0.09, 0.01, 0.06)],                 /* driven home */
        [mi + 0.16 * s, plus(P, 0, -0.006, 0), plus(Q, -0.02, 0, -0.01)]];
      const L = [[0, 'rest'], onCell(mo - 0.17 * s, 0, 0, 'rail-reach', [-0.02, 0, 0.012]), onCell(mo - 0.105 * s, 0, 0, G), onCell(mo - 0.02, 0, 0, G),
        onCell(out, 0.185, 0, G), onCell(way1, 0.44, 0.2, G), onCell(way2, 0.80, 0.64, G), onCell(gone, FAR[0], FAR[1], G), onCell(back, FAR[0], FAR[1], G),
        onCell(show, SHOW[0], SHOW[1], G), onCell(turn, 0.218, 0.5, G), onCell(line, 0.16, 0, G), onCell(mi, 0, 0, G), onCell(mi + 0.06 * s, 0, 0, G)];
      const a = {
        dur: d, gun, L,
        parts: {
          mag: [[0, 0], [mo - 0.02, 0], [out, 0.185], [way1, 0.44], [way2, 0.80], [gone, FAR[0]], [back, FAR[0]], [show, SHOW[0]], [turn, 0.218], [line, 0.16], [mi, 0]],
          cell: [[0, 0], [out, 0], [way1, 0.2], [way2, 0.64], [gone, FAR[1]], [back, FAR[1]], [show, SHOW[1]], [turn, 0.5], [line, 0]],
          vent: [[0, 0], [mo * 0.55, 0], [mo, 1], [mi + 0.05, 1], [mi + 0.22, 0, 'in']]
        },
        hide: { mag: [gone, back] },
        ev: [[gone, 'drop', 'mag']]
      };
      if (!empty) {
        gun.push([mi + 0.38 * s, [-0.05, 0.045, -0.03], [0.22, 0.2, -0.2]], [d - 0.12, [0.003, -0.008, 0.004], [-0.03, -0.01, 0.035]], [d, R, R]);
        L.push(onCell(mi + 0.17 * s, 0, 0, 'rail-reach', [-0.03, 0, 0.012]), [mi + 0.17 * s + (d - mi - 0.17 * s) * 0.5, 'gripL', VIA, VIAQ, 'rail-loose'], [d - 0.03, 'rest'], [d, 'rest']);
      } else {
        const u = (rk - mi) / 0.6, grab = rk - 0.19 * u, held = rk - 0.035 * u, off = rk + 0.08 * u;
        gun.push([rk - 0.3 * u, P2, Q2], [grab, plus(P2, 0, 0.002, -0.004), plus(Q2, 0.01, 0.01, 0)],
          [held, plus(P2, 0.002, -0.004, 0.018), plus(Q2, -0.04, 0.02, -0.05)],                /* the pull comes back through the wrists */
          [rk + 0.07 * u, plus(P2, 0, 0.005, -0.016), plus(Q2, 0.08, -0.02, 0.05)],                /* the bolt slams home */
          [rk + 0.2 * u, plus(P2, 0.02, -0.02, 0.01), plus(Q2, -0.08, -0.12, 0.05)], [d - 0.09, [0.003, -0.009, 0.005], [-0.03, -0.01, 0.04]], [d, R, R]);
        /* (the knob where the hand lets it go, told from the fixed anchor: the bolt flies, the hand does not) */
        const free = (x, y, z) => { const k = onKnob(0, '', [x, y, z + 0.07])[2]; return [k[0] + BOLT_AT[0] + 0.046, k[1] + BOLT_AT[1] - 0.046, k[2] + BOLT_AT[2] + 0.075]; };
        L.push(onCell(mi + 0.115 * u, 0, 0, 'rail-reach', [-0.022, 0, 0.008]), onCell(mi + 0.18 * u, 0, 0, 'rail-loose', [-0.036, 0.004, 0.026]), onKnob(rk - 0.32 * u, 'rail-off', [-0.02, -0.012, -0.014]), onKnob(rk - 0.24 * u, 'rail-hook'), onKnob(grab, 'rail-hook'), onKnob(held, 'rail-hook'),
          [rk + 0.01, 'handle', free(-0.012, -0.004, 0.003), HOOK, 'rail-off'], [off, 'handle', free(-0.034, -0.022, 0.008), HOOK, 'rail-loose'],
          [off + (d - off) * 0.52, 'gripL', VIA, VIAQ, 'rail-loose'], [d - 0.03, 'rest'], [d, 'rest']);
        a.parts.bolt = [[0, 0], [grab, 0], [held, 1], [rk, 1], [rk + 0.045, 0, 'in']];
      }
      return a;
    };
  }

  function inspect() {
    learn();
    const A = [-0.085, 0.058, -0.015], G = 'rail-cell';
    return {
      dur: 3.0,
      gun: [[0, R, R], [0.14, [0.008, -0.01, 0], [-0.04, -0.06, 0.06]],
        /* one: the left flank, gauges and handle */
        [0.55, A, [0.14, 0.66, 0.12]], [0.8, [A[0] - 0.006, A[1] + 0.008, A[2]], [0.2, 0.74, 0.06]],
        /* two: a charge check, the bolt drawn part way, held, and eased home, the hand on the handle all the way */
        [1.08, P2, plus(Q2, -0.1, 0.02, 0.2)], [1.34, plus(P2, 0.004, -0.004, 0.016), plus(Q2, -0.12, 0.04, 0.12)], [1.54, plus(P2, 0.006, 0, 0.014), plus(Q2, -0.16, 0.1, 0.16)], [1.72, plus(P2, 0, 0.004, -0.004), plus(Q2, -0.02, 0, 0.04)],
        /* three: the cell drawn out for a look, pushed home, and a flick back to ready */
        [2.0, P, Q], [2.2, plus(P, 0.002, -0.006, 0), plus(Q, -0.03, 0.03, 0.02)], [2.41, plus(P, 0, 0.022, 0), plus(Q, 0.08, 0, 0.05)], [2.5, plus(P, 0.01, -0.008, 0), plus(Q, -0.04, -0.03, 0)],
        [2.72, [-0.03, 0.04, -0.03], [0.2, 0.08, -0.06]], [2.9, [-0.002, -0.008, 0.004], [-0.03, 0.02, -0.04]], [3.0, R, R]],
      parts: {
        vent: [[0, 0], [0.4, 0], [0.75, 1], [0.95, 0.35], [1.15, 0.8], [1.6, 1], [1.9, 0]],
        bolt: [[0, 0], [1.13, 0], [1.34, 0.62], [1.52, 0.62], [1.7, 0]],
        mag: [[0, 0], [2.03, 0], [2.2, 0.145], [2.27, 0.145], [2.4, 0]]
      },
      L: [[0, 'rest'], [0.6, 'rest'], [0.76, 'gripL', [-0.09, -0.04, 0.035], [0.45, -0.8, 0.5], 'rail-loose'],                                                    /* both hands turn the gun; then the left goes back to the handle */
        onKnob(0.95, 'rail-off', [-0.02, -0.012, -0.014]), onKnob(1.05, 'rail-hook'), onKnob(1.12, 'rail-hook'), onKnob(1.34, 'rail-hook'), onKnob(1.52, 'rail-hook'), onKnob(1.71, 'rail-hook'),
        onKnob(1.79, 'rail-off', [-0.026, -0.014, -0.004]), onCell(1.9, 0, 0, 'rail-reach', [-0.02, 0, 0.012]), onCell(1.955, 0, 0, G), onCell(2.03, 0, 0, G), onCell(2.2, 0.145, 0, G), onCell(2.27, 0.145, 0, G), onCell(2.4, 0, 0, G), onCell(2.45, 0, 0, G),
        onCell(2.52, 0, 0, 'rail-reach', [-0.03, 0, 0.012]), [2.74, 'gripL', VIA, VIAQ, 'rail-loose'], [2.97, 'rest'], [3.0, 'rest']]
    };
  }

  SS.vm.define('rail', {
    hip: [0.17, -0.184, -0.40], aim: 0.26, scope: true, action: 'bolt', flash: 0.2, smoke: 2.2, kick: { z: 1.15, pitch: 2.2, roll: 0.9 },
    anims: { reload: reload(false), reloadEmpty: reload(true), inspect }
  });
})();
