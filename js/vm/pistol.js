'use strict';
/* First-person animation data for the pistol (the reference for the other guns).
   FORMAT. SS.vm.define(id, spec). spec: hip [x,y,z] and hipRot (gun origin in camera space), aim (distance of the sight anchor when aimed),
   action (part that cycles on each shot), lock (stays back when empty), casing (brass from the 'port' anchor), flash (size), smoke,
   kick {z,pitch,roll}, handR / handL {off, rot} (rest hand on gripR / gripL, in gun space; rot is Euler YXZ), poseR / poseL,
   anims { reload, reloadEmpty, inspect }: functions (times) -> anim, where times = SS.vm.reloadTimes(def) (the rules' own moments).
   anim: { dur,
     gun:   [[t, [x,y,z], [rx,ry,rz]], ...]          offset added to the gun
     parts: { name: [[t, value], ...] }              K.pose values
     hide:  { name: [from, to] }                     part not drawn (it has been dropped)
     carry: { name: [[t, 0..1], ...] }               part travels in the left hand
     ev:    [[t, 'drop' | 'shell', partName]]        a copy of the part is thrown out
     L / R: [[t, target, offset, rot, pose], ...] }  target: 'rest' | 'mag' | 'part:<name>' | 'rack' | 'catch' | an anchor name.
   The hand follows its target every frame (so it rides the moving part) and eases between keys. */
(function () {
  const SS = window.SS, R = [0, 0, 0], U = undefined;
  /* palm under the magazine's base plate, fingers wrapping up its front */
  const UNDER = [0.1, -0.5, 1.2];
  /* the same hold turned 26 degrees about the magazine, for carrying it low: the hand stays in line with its forearm (C15-05) */
  const LOW = [0.516, -0.682, 1.143], LOWAT = [0.0074, 0, -0.0148];
  /* over the top of the slide's rear: the hand from 'part:slide', in gun space */
  const RACK = [-0.076, 0.048, 0.05], RACKQ = [0.325, -1.014, -1.172];
  const CURLED = [0.28, -0.5, 0.6];          /* off the gun: knuckles out, fingers curled, never an open palm */
  const add3 = (a, x, y, z) => [a[0] + x, a[1] + y, a[2] + z];
  /* the firing hand keeps its fit but lays the index finger along the frame while the gun is being handled */
  const offTrigger = (from, to, d) => [[0, 'rest'], [from, 'rest', U, U, 'rivet-grip'], [to, 'rest', U, U, 'rivet-grip'], [d, 'rest']];

  /* BOTH RELOADS. The support hand leaves as the firing thumb drops the old magazine, meets the fresh one at the bottom edge of
     the picture, brings it up the line of the grip, lines it up, and drives it home with the palm on the rules' own magIn.
     Empty: the same hand then goes over the slide, pinches its rear, pulls and lets go on the rules' rack. */
  function reload(r, empty) {
    const d = r.dur, mo = r.magOut, mi = r.magIn, rk = r.rack;
    const P = [-0.07, 0.094, -0.035], Q = [0.24, 0.3, -0.55];          /* gun up and canted: the well faces the incoming hand */
    const out = mo + 0.07, got = mo + 0.17;                            /* old one clear; new one in the hand */
    const a = {
      dur: d,
      gun: [[0, R, R], [mo * 0.8, P, Q],
        [mo + 0.02, [P[0] + 0.006, P[1] - 0.008, P[2]], [Q[0] - 0.05, Q[1] + 0.06, Q[2] + 0.14]],          /* flick as the old one goes */
        [got + 0.04, [P[0], P[1] + 0.004, P[2]], Q],
        [mi - 0.09, [P[0] - 0.008, P[1] - 0.004, P[2] + 0.006], [Q[0] + 0.04, Q[1] - 0.03, Q[2] - 0.08]],  /* tips to meet it */
        [mi + 0.035, [P[0] + 0.004, P[1] + 0.02, P[2] - 0.004], [Q[0] + 0.13, Q[1], Q[2] + 0.04]],         /* the slap lifts it */
        [mi + 0.14, [P[0], P[1] - 0.004, P[2]], [Q[0] - 0.02, Q[1], Q[2]]]],
      parts: { mag: [[0, 0], [mo - 0.04, 0], [out, 1], [got, 1.12], [mi - 0.17, 0.62], [mi - 0.08, 0.48], [mi + 0.015, 0]] },
      hide: { mag: [out, got] },
      ev: [[out, 'drop', 'mag']],
      L: [[0, 'rest'],
        [mo * 0.75, 'mag', [-0.05, -0.085, 0.02], [0.639, -0.487, 0.636], 'hold'],          /* peels off the grip and goes down for the next */
        [got, 'mag', LOWAT, LOW, 'hold'],
        [mi - 0.17, 'mag', LOWAT, LOW, 'hold'],
        [mi - 0.08, 'mag', [0.0, -0.014, -0.005], [0.31, -0.59, 1.17], 'hold'],                     /* lined up, the palm draws back a touch */
        [mi + 0.02, 'mag', [0, 0.003, 0], [0.18, -0.5, 1.15], 'relax']],               /* and drives it home */
      R: offTrigger(0.1, d - 0.12, d)
    };
    if (!empty) {
      a.gun.push([mi + 0.27, [P[0] * 0.75, P[1] * 0.7, P[2] * 0.7], [0.1, 0.34, -0.3]],
        [d - 0.1, [0.004, -0.008, 0.004], [-0.04, -0.02, 0.05]], [d, R, R]);
      a.L.push([mi + 0.12, 'mag', [-0.014, -0.028, 0.008], [0.2, -0.55, 1.1], 'hold'], [d - 0.06, 'rest']);
    } else {
      /* THE RACK (C15-05): the hand comes over the top from the left, lays the thumb on the left serrations and the bent index
         on the right ones, draws the locked slide the last few millimetres off its catch while the gun is pushed forward out of
         the hand, and lets go on the rules' rack: the slide runs home and the hand flicks back. */
      const q2 = [0.3, 0.3, 0.0], p2 = [-0.07, 0.03, -0.03], PULL = 1.1;
      a.gun.push([rk - 0.23, p2, q2], [rk - 0.1, p2, q2], [rk - 0.01, [p2[0] + 0.002, p2[1] + 0.002, p2[2] - 0.012], [q2[0] - 0.05, q2[1], q2[2]]],
        [rk + 0.06, [p2[0] + 0.004, p2[1] - 0.008, p2[2] - 0.006], [q2[0] - 0.12, q2[1] - 0.03, q2[2] + 0.04]],   /* the slide slams forward */
        [rk + 0.19, [p2[0] * 0.6, p2[1] * 0.75, p2[2] * 0.7], [0.08, 0.16, -0.05]],
        [d - 0.09, [0.004, -0.008, 0.004], [-0.04, -0.02, 0.05]], [d, R, R]);
      /* (the same spot, told from the slide while the hand rides it and from the fixed sight anchor once it has let go) */
      const free = (x, y, z) => [RACK[0] + x, RACK[1] - 0.0618 + y, RACK[2] - 0.0692 + 0.045 * PULL + z];
      a.L.push([mi + 0.12, 'mag', [-0.052, 0.03, 0.012], CURLED, 'relax'],
        [rk - 0.2, 'part:slide', add3(RACK, -0.01, 0.026, 0.004), RACKQ, 'relax'],
        [rk - 0.13, 'part:slide', RACK, RACKQ, 'rivet-rack'],
        [rk - 0.012, 'part:slide', RACK, RACKQ, 'rivet-rack'],
        [rk, 'sight', free(0, 0, 0), RACKQ, 'rivet-rack'],
        [rk + 0.06, 'sight', free(-0.02, 0.026, 0.03), RACKQ, 'open'],
        [d - 0.04, 'rest']);
      a.parts.slide = [[0, 1], [rk - 0.1, 1], [rk - 0.012, PULL], [rk + 0.008, PULL], [rk + 0.055, 0]];
      a.parts.catch = [[0, 1], [rk - 0.05, 1], [rk - 0.02, 0]];
    }
    return a;
  }

  /* THE LOOK-OVER, three beats. 1: both wrists roll the pistol to show its left side, fingers wrapped. 2: the support hand
     lets go and the firing wrist turns it over to the ejection port side. 3: the support hand takes the base plate, draws the
     magazine half out to see the rounds, slaps it home; the wrist flips it back up to ready. */
  function inspect() {
    return {
      dur: 2.9,
      gun: [[0, R, R],
        [0.16, [0.004, -0.008, 0.006], [-0.05, -0.08, 0.08]],                          /* gathers itself */
        [0.55, [-0.075, 0.052, 0.0], [0.12, 0.78, 0.34]],
        [0.9, [-0.082, 0.062, 0.006], [0.19, 0.98, 0.16]],
        [1.3, [-0.062, 0.068, 0.0], [0.4, -0.5, 0.55]],                                /* turns over: muzzle up, port side to the eye */
        [1.64, [-0.067, 0.076, 0.0], [0.45, -0.7, 0.7]],
        [1.98, [-0.08, 0.075, -0.028], [0.32, 0.3, -0.66]],
        [2.22, [-0.078, 0.07, -0.026], [0.36, 0.38, -0.52]],
        [2.38, [-0.074, 0.09, -0.028], [0.44, 0.32, -0.48]],                           /* the slap */
        [2.6, [-0.022, 0.026, -0.004], [-0.1, -0.06, 0.2]],                            /* flip back */
        [2.76, [0.004, -0.008, 0.004], [0.05, 0.015, -0.05]],
        [2.9, R, R]],
      parts: { mag: [[0, 0], [1.93, 0], [2.14, 0.5], [2.25, 0.56], [2.37, 0]] },
      L: [[0, 'rest'], [1.0, 'rest'],
        [1.3, 'gripL', [-0.07, -0.07, 0.03], CURLED, 'hold'],                 /* lets go and drops clear of the turning gun */
        [1.58, 'away', [-0.1, -0.2, -0.38], [0.35, -0.5, 0.5], 'hold'],
        [1.76, 'mag', [-0.035, -0.05, 0.0], CURLED, 'hold'],
        [1.91, 'mag', LOWAT, LOW, 'hold'],
        [2.25, 'mag', LOWAT, LOW, 'hold'],
        [2.31, 'mag', [-0.004, -0.02, 0.004], UNDER, 'hold'],
        [2.39, 'mag', [0, 0.003, 0], [0.18, -0.5, 1.15], 'relax'],
        [2.55, 'mag', [-0.025, -0.035, 0.01], CURLED, 'hold'],
        [2.82, 'rest']],
      R: offTrigger(0.2, 2.65, 2.9)
    };
  }

  /* ================= THE TWIN RIVETS (contract 19.3): one pistol in each hand =================
     Everything below is written for the RIGHT gun; `mir` turns a gun track into the left gun's (x, yaw and roll change sign).
     Extra fields of a twin anim: gunL, partsL, hideL (the left gun), ev [t, 'drop', part, side], spin / spinL [[t, radians]]
     (the gun turns about its trigger guard while the hand, on 'spin' keys, stays where the grip was: [t, 'spin', [out, up, back], rot, pose]).
     Both hands hold their guns the whole time. */
  const mir = (keys) => keys.map((q) => [q[0], [-q[1][0], q[1][1], q[1][2]], [q[2][0], -q[2][1], -q[2][2]], q[3]]);
  const mono = (keys) => { for (let i = 1; i < keys.length; i++) if (keys[i][0] < keys[i - 1][0] + 0.012) keys[i][0] = keys[i - 1][0] + 0.012; return keys; };
  const HELD = (d) => [[0, 'rest'], [0.1, 'rest', U, U, 'rivet-twin-grip'], [d - 0.12, 'rest', U, U, 'rivet-twin-grip'], [d, 'rest']];

  /* THE PAIR'S RELOAD (C15-05), all of it in the picture. Both empty magazines drop out of the grips. Then one gun after the
     other: its grip goes under the bottom edge for a moment and comes up with a fresh magazine started in the well, crosses to
     the other hand, stands the base plate on the heel of that hand (which still holds its own gun, muzzle up and out of the way)
     and is driven down onto it. Empty: both guns are held up side on, and the slides run home, right then left.
     The meeting: HOLD is the waiting gun, SEAT the one being loaded with its magazine home, both as offsets of a right gun;
     they were solved together so that the base plate lies on the heel. IN is how far a fresh magazine stands out at first. */
  const HOLD = [-0.052, 0.04, -0.02], HOLDQ = [0.48, -0.42, 0], SEAT = [-0.0914, 0.0003, 0.0052], SEATQ = [0.43, 0.08, -1.1], IN = 0.42;
  const MAGWAY = [0, -0.134, 0.041];                                        /* the magazine part's own travel, as in js/guns/pistol.js */
  function twinReload(r, empty) {
    const d = r.dur, mo = r.magOut, mi = r.magIn, m2 = r.magIn2 !== undefined ? r.magIn2 : mi + (d - mi) * 0.5, rk = r.rack;
    const UP = [0.0, 0.07, -0.012], UPQ = [0.3, -0.06, -0.5];                 /* raised and canted out: the empty one has room to fall */
    const BELT = [0.012, -0.036, 0.03], BELTQ = [0.42, -0.1, -0.35];          /* the grip under the bottom edge, the slide still in sight */
    /* the gun stands off the heel by as much as its magazine still stands out */
    const off = new THREE.Vector3(MAGWAY[0], MAGWAY[1], MAGWAY[2]).multiplyScalar(-IN)
      .applyEuler(new THREE.Euler(TWIN.hipRot[0] + SEATQ[0], TWIN.hipRot[1] + SEATQ[1], TWIN.hipRot[2] + SEATQ[2], 'YXZ'));
    const PRE = [SEAT[0] + off.x, SEAT[1] + off.y, SEAT[2] + off.z];
    const drop = (lag) => [[0, R, R], [mo * 0.8 + lag, UP, UPQ],
      [mo + 0.03 + lag, add3(UP, 0.003, 0.012, 0), add3(UPQ, -0.12, 0.03, -0.1)],            /* the flick that throws the old one clear */
      [mo + 0.16 + lag, add3(UP, 0, -0.004, 0), UPQ]];
    const load = (k, at, x, z) => k.push([at - 0.38, BELT, BELTQ], [at - 0.33, add3(BELT, -0.003, 0.004, 0), add3(BELTQ, 0.05, 0.03, -0.06)],
      [at - 0.12, add3(PRE, x, 0, z), SEATQ], [at + 0.01, add3(SEAT, x, 0, z), SEATQ],
      [at + 0.045, add3(SEAT, x + 0.003, 0.004, z), add3(SEATQ, 0.04, 0, 0.04)]);
    const wait = (k, from, at) => k.push([from, HOLD, HOLDQ], [at - 0.1, add3(HOLD, 0.002, -0.003, 0), HOLDQ],
      [at + 0.02, add3(HOLD, 0, 0, 0), HOLDQ], [at + 0.05, add3(HOLD, 0.006, -0.005, 0), add3(HOLDQ, -0.03, -0.04, -0.06)]);      /* takes the knock */
    const A = drop(0), B = drop(0.09);
    load(A, mi, 0.003, 0); wait(A, m2 - 0.2, m2);
    wait(B, mi - 0.2, mi); load(B, m2, 0.008, 0.006);          /* (3 mm out: the middle finger clears the other gun) */
    const end = (k, lag) => {
      if (empty) k.push([rk - 0.06 + lag, [-0.012, 0.06, 0.0], [0.42, 0.12, -0.42]],
        [rk + 0.07 + lag, [-0.01, 0.046, -0.014], [0.2, 0.1, -0.36]],                                              /* the slide slams home */
        [rk + 0.2 + lag, [-0.004, 0.03, -0.002], [0.16, 0.04, -0.2]]);
      else { const q = k[k.length - 1], h = (q[0] + d - 0.05) / 2; k.push([h, [q[1][0] * 0.5, q[1][1] * 0.5 + 0.006, q[1][2] * 0.5], [q[2][0] * 0.5, q[2][1] * 0.5, q[2][2] * 0.5]]); }
      k.push([d - (empty ? 0.1 : 0.05), [0.002, -0.005, 0.002], [-0.04, 0.01, 0.03]], [d, R, R]);
      return mono(k);
    };
    const magKeys = (lag, at) => [[0, 0], [mo - 0.03 + lag, 0], [mo + 0.03 + lag, 0.25], [mo + 0.1 + lag, 1], [at - 0.39, 1], [at - 0.38, IN],
      [at - 0.12, IN], [at + 0.01, 0], [d, 0]];
    const a = {
      dur: d,
      gun: end(A, 0), gunL: mir(end(B, 0.05)),
      parts: { mag: magKeys(0, mi) }, partsL: { mag: magKeys(0.09, m2) },
      hide: { mag: [mo + 0.1, mi - 0.38] }, hideL: { mag: [mo + 0.19, m2 - 0.38] },
      ev: [[mo + 0.1, 'drop', 'mag', 0], [mo + 0.19, 'drop', 'mag', 1]],
      R: HELD(d), L: HELD(d)
    };
    if (empty) {
      a.parts.slide = [[0, 1], [rk, 1], [rk + 0.05, 0]]; a.parts.catch = [[0, 1], [rk - 0.02, 1], [rk, 0]];
      a.partsL.slide = [[0, 1], [rk + 0.05, 1], [rk + 0.1, 0]]; a.partsL.catch = [[0, 1], [rk + 0.03, 1], [rk + 0.05, 0]];
    }
    return a;
  }

  /* THE PAIR'S LOOK-OVER, three beats. 1: both wrists roll the guns flat, sides to the eye. 2: the hands open and each gun
     twirls twice about its trigger guard, right then left, and is caught. 3: both come up beside the face, and down to ready. */
  function twinInspect() {
    const dur = 2.9, s0 = 0.98, s1 = 1.62, lagL = 0.2, TURN = Math.PI * 4;
    const OUT = [0.03, 0.004, 0.004], OQ = [0.12, -0.16, -0.06];             /* the open hand beside the turning gun */
    const gunK = (lag) => mono([[0, R, R],
      [0.14 + lag, [0.004, -0.01, 0.006], [-0.06, 0.04, -0.08]],                                /* gathers */
      [0.48 + lag, [-0.035, 0.07, 0.03], [0.1, 0.42, 1.08]],                                    /* rolled flat, brought in and up */
      [0.72 + lag, [-0.04, 0.076, 0.034], [0.16, 0.5, 0.96]],
      [s0 - 0.1 + lag, [-0.012, 0.05, 0.0], [0.1, 0.06, 0.1]],                                  /* upright again, ready to let go */
      [s0 + 0.3 + lag, [-0.01, 0.062, -0.006], [0.02, 0.04, 0.02]],                             /* (twirling) */
      [s1 + lag, [-0.012, 0.046, 0.0], [0.08, 0.05, 0.06]],
      [s1 + 0.12 + lag, [-0.01, 0.034, 0.008], [-0.1, 0.04, 0.02]],                             /* the catch: it drops into the hand */
      [2.2 + lag * 0.5, [-0.05, 0.11, 0.07], [1.02, 0.18, -0.22]],                              /* muzzles up beside the face */
      [2.45 + lag * 0.5, [-0.046, 0.116, 0.074], [1.1, 0.14, -0.14]],
      [2.72, [0.004, -0.012, -0.006], [-0.12, 0, 0.05]],                                        /* and down to ready, with a settle */
      [dur, R, R]]);
    const spinK = (lag) => [[0, 0], [s0 + lag, 0, 'inout'], [s1 + lag, TURN], [dur, TURN]];
    const handK = (lag) => [[0, 'rest'], [s0 - 0.17 + lag, 'rest'], [s0 - 0.03 + lag, 'spin', OUT, OQ, 'relax'],
      [s1 + 0.02 + lag, 'spin', OUT, OQ, 'relax'], [s1 + 0.17 + lag, 'rest'], [dur, 'rest']];
    const fingK = (lag) => [[0, 'rivet-twin-grip'], [s0 - 0.17 + lag, 'rivet-twin-grip'], [s0 - 0.04 + lag, [0.03, 0.06, 0.03]], [s1 + 0.02 + lag, [0.03, 0.06, 0.03]], [s1 + 0.17 + lag, 'rivet-twin-grip'], [dur, 'rivet-twin-grip']];
    return {
      dur,
      gun: gunK(0), gunL: mir(gunK(lagL)), spin: spinK(0), spinL: spinK(lagL),
      R: handK(0), L: handK(lagL),
      fingers: { R: { i: fingK(0) }, L: { i: fingK(lagL) } }
    };
  }

  const TWIN = {
    /* [x (mirrored for the left gun), y, z]: wide enough that the middle of the picture stays clear, and high and far
       enough in that both gloves show above the ammo ring and the weapon slots (C14-02) */
    hip: [0.122, -0.09, -0.455], hipRot: [0.02, 0.07, -0.1],
    aimAt: [0.062, -0.082, -0.4], aimRot: [0.03, 0.045, 0.2],              /* aimed: together on the centre line, a little higher, canted in; no sights */
    kick: { z: 0.82, pitch: 3.5, roll: 1.5 },                               /* one hand each: they jump more */
    /* the pair's own firing fit for each hand. A single hand has no support hand over its fingers, and with the single
       gun's fit the three of them could not close round the front strap: they stood out straight beside each gun.
       Not quite a mirror: the gun's controls differ side to side */
    handR: { off: [0.018, -0.018, 0.02], rot: [0.1, -0.2, 0.045] },         /* firing finger inside the guard, on the trigger */
    handL: { off: [-0.018, -0.018, 0.02], rot: [-0.08, 0.1, -0.045] },
    pivot: [0, -0.011, -0.059],                                             /* the clear middle of the trigger guard */
    anims: { reload: (r) => twinReload(r, false), reloadEmpty: (r) => twinReload(r, true), inspect: twinInspect }
  };

  /* ---------- the Rivet's finger poses (C11-02, C13-03) ----------
     ONE firing grip, the same at the hip and aimed: the thumb runs FORWARD along the right side of the frame, its tip tucked in
     under the slide. From the shooter's eye its three segments run up the screen beside the gun; a thumb sent across to the
     left side (the true hold) has to show its first bone lying across the back of the grip, which reads as a stick (the root is
     behind the beavertail, palm side of the hand, and no curl hides it). The support hand wraps over the firing fingers with
     its thumb forward on the left. Nothing here depends on aiming: an aim-in moves the gun and both hands together, so no
     finger is refitted on the way. The pair uses the same forward thumb ('rivet-twin').
     A pose: one of the arms' poses (`base`), then the thumb's own aim (td: direction of its first bone, tc: way its tip
     bends, both [toward the palm, toward the thumb side, forward]; tj: curl of the two outer joints, radians) and, when
     given, curls in radians for the index (i) and for the other three fingers (m). */
  const POSES = {
    'rivet-fire': { base: 'trigger', i: [0.08, 1, 1], ip: -0.23, td: [0.2, 0.25, 0.95], tc: [1, 0, -0.2], tj: [0.02, 0.12] },     /* index knuckle dipped, so the pad goes into the guard onto the trigger's face */
    'rivet-grip': { base: 'grip', td: [0.2, 0.25, 0.95], tc: [1, 0, -0.2], tj: [0.02, 0.12] },
    /* the pair, handled and firing: the single gun's forward thumb (C14-02). The old inward one lay across the back of
       each grip as a bar. */
    'rivet-twin-grip': { base: 'grip', td: [0.2, 0.25, 0.95], tc: [1, 0, -0.2], tj: [0.02, 0.12] },
    'rivet-twin': { base: 'trigger', td: [0.2, 0.25, 0.95], tc: [1, 0, -0.2], tj: [0.02, 0.12] },
    /* the slide between the thumb and the side of the bent index (C15-05) */
    'rivet-rack': { base: 'pinch', i: [0.8, 1.2, 1.2], m: [0.8, 1.2, 1.1] },
    'rivet-wrap': { base: 'grip', i: [0.52, 0.71, 1.08], m: [0.71, 1.12, 1.45], td: [0.47, -0.197, 0.86], tc: [0.87, -0.14, -0.475], tj: [-0.09, -0.1] }
  };
  const tx = new THREE.Vector3(), ty = new THREE.Vector3(), tz = new THREE.Vector3(), tm = new THREE.Matrix4();
  function shapeHand(model, side, d) {
    const sx = side === 'R' ? 1 : -1, pt = model.parts;
    for (const f of ['i', 'm']) if (d[f]) for (let j = 0; j < 3; j++) {
      const n = pt[side + f + (j + 1)];
      if (n) n.node.rotation.set(n.node.rotation.x, sx * d[f][j], 0);
    }
    if (d.ip !== undefined && pt[side + 'i1']) pt[side + 'i1'].node.rotation.x = d.ip;       /* index knuckle: + up, - down */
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
  /* The names are taught to whatever arms model is loaded, through its public pose(), the first time one is asked for. */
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
  /* poseR / poseL of a definition: read by the viewmodel each tick */
  function teach(def, poseR, poseL) {
    Object.defineProperty(def, 'poseR', { configurable: true, enumerable: true, get: () => (learn() ? poseR : 'trigger') });
    Object.defineProperty(def, 'poseL', { configurable: true, enumerable: true, get: () => (learn() ? poseL : 'pinch') });
  }

  SS.vm.define('pistol', {
    twin: TWIN,
    hip: [0.12, -0.108, -0.43], hipRot: [0, 0.08, 0], aim: 0.25, action: 'slide', lock: true, casing: true, flash: 0.12, smoke: 1,
    kick: { z: 0.78, pitch: 2.9, roll: 1.1 },
    /* aimed: the top of the front post (`point`) sits on the middle of the screen, the pistol is held out at arm's length and a
       shade nose-up, so the target stands clear on both sides of and above the slide */
    sightPic: { point: [0, 0.066, -0.1245], dist: 0.49, pitch: 0.016, flashRise: 0.022 },
    aimArm: {                                        /* shoulder and elbow: the support arm leaves toward the lower left corner */
      R: { sho: [0.1, -0.8, -0.05], pole: [0.15, -1, 0.05] }, L: { sho: [0.5, -0.55, -0.05], pole: [1, -0.55, 0.05] }
    },
    /* one fit for hip and aimed (see the poses above): the support hand wraps the firing fingers from under the left */
    handR: { off: [0.018, -0.001, 0.025], rot: [0.1, 0.14, 0.045] },
    handL: { off: [-0.052, -0.046, 0.001], rot: [0.085, -0.35, 0.522] },
    anims: {
      reload: (r) => reload(r, false),
      reloadEmpty: (r) => reload(r, true),
      inspect
    }
  });
  /* (define() copies the top level, so the poses are put on the stored definition; the pair's own object is kept) */
  teach(SS.vm.defs.pistol, 'rivet-fire', 'rivet-wrap');
  teach(TWIN, 'rivet-twin', 'rivet-twin');
  SS.vm.rivetPoses = POSES;                                   /* (for tests and the model viewer) */
})();
