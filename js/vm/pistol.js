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
  /* THE RACK (C16-01): the hand comes from behind and the left, thumb on the slide's right side, the bent index on its left, the
     palm behind the rear sight: the whole front of the slide stays in view. From 'part:slide', in gun space (found by search:
     both digits on the metal, nothing in it, the wrist in line with the forearm while the gun stands muzzle up) */
  const RACK = [-0.048, 0.0948, 0.0677], RACKQ = [-0.165, -0.307, -1.63];
  const add3 = (a, x, y, z) => [a[0] + x, a[1] + y, a[2] + z];
  /* the firing hand keeps its fit but lays the index finger along the frame while the gun is being handled */
  const offTrigger = (from, to, d) => [[0, 'rest'], [from, 'rest', U, U, 'rivet-grip'], [to, 'rest', U, U, 'rivet-grip'], [d, 'rest']];

  /* ---------- the magazine in the hand (C16-01) ----------
     The fresh magazine rides in js/guns/pistol.js on two carriers: `magrise` 1..0 (up from under the picture) and `magswing` 1..0
     (held tilted beside the gun, then under the well). The hand is told where to be FROM the magazine, turn for turn, so the
     fingers stay on it all the way. GRASP: the palm on its left side, fingers round the front, thumb round the back, the top half
     and the round in plain view. (Found by search on the shapes: every finger, the
     thumb and the palm touch, nothing is inside, the wrist runs on into the forearm.) */
  const SWING = { move: [-0.115, -0.03, 0.01], rot: [0.5, 0.05, -0.1] };            /* (the carrier's own numbers) */
  const GRASP = new THREE.Vector3(-0.0354, -0.0032, -0.0032), HERO = 0.1, UNDERWELL = 0.66;       /* from the middle of the base plate */
  const turnTo = (z, x) => {                              /* a hand by the way its wrist points and its palm looks (gun space) */
    const Z = new THREE.Vector3(z[0], z[1], z[2]).normalize(), X = new THREE.Vector3(x[0], x[1], x[2]);
    X.addScaledVector(Z, -X.dot(Z)).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, new THREE.Vector3().crossVectors(Z, X), Z));
  };
  const GRASPQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4814, -0.1771, 0.092, 'YXZ'));
  const eul = (q) => { const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); return [e.x, e.y, e.z]; };
  const inout = (k) => k * k * k * (k * (k * 6 - 15) + 10);
  /* the hand on a magazine that is `s` of the way out to the side */
  function onMag(t, s, pose) {
    const sw = new THREE.Quaternion().setFromEuler(new THREE.Euler(SWING.rot[0] * s, SWING.rot[1] * s, SWING.rot[2] * s));
    const at = GRASP.clone().applyQuaternion(sw), q = sw.multiply(GRASPQ);
    return [t, 'mag', [at.x, at.y + 0.022, at.z - 0.008], eul(q), pose || 'rivet-mag', 'linear'];      /* (the target sits 22 mm under the plate) */
  }
  /* the hand goes with a magazine that swings from s0 to s1 (its own key is eased 'inout') */
  const swingKeys = (L, t0, t1, s0, s1) => { for (let i = 0; i <= 7; i++) L.push(onMag(t0 + (t1 - t0) * i / 7, s0 + (s1 - s0) * inout(i / 7))); };
  const PALMUP = eul(turnTo([-0.5, -0.35, 0.75], [0.15, 1, 0])), PALMAT = [-0.004, 0.0015, -0.016];        /* the palm under the base plate: the push */

  /* the hand where it held the slide at `v`, told from the fixed sight anchor: where it is once it has let go */
  const offSlide = (v, x, y, z) => [RACK[0] + x, RACK[1] - 0.0618 + y, RACK[2] - 0.0737 + 0.045 * v + z];
  /* the two places the gun is worked at, both close: left side to the eye (magazine), and muzzle up to the right, port side to the eye (slide) */
  const P = [-0.06, 0.092, 0.055], Q = [0.42, 0.38, -0.4], P2 = [-0.075, 0.095, 0.08], Q2 = [0.66, -0.08, 0.83];

  /* on its way to the slide the support hand goes round the left of the gun (camera space), already turned as it will take hold */
  const ASIDE = [-0.13, -0.115, -0.31], ASIDEQ = [0.62, -0.46, -0.95], SIDE2 = [-0.115, -0.1, -0.31];

  /* BOTH RELOADS. The gun comes up close, muzzle up and turned side on. The firing thumb drops the old magazine while the support
     hand goes down for the next; that one comes up in its fingers, is held beside the gun for a moment with its top round in view,
     swings under the well, goes in, and the palm drives it home on the rules' own magIn. With rounds left: back to the grip.
     Empty: the gun turns muzzle up the other way, the hand takes the rear of the slide between thumb and index from behind, draws
     it off its catch and lets go on the rules' rack. */
  function reload(r, empty) {
    const d = r.dur, mo = r.magOut, mi = r.magIn, rk = r.rack, u = mo / 0.22;
    const out = mo + 0.06 * u, up = mo + 0.082 * u, hero = mo + 0.225 * u, go = mo + 0.275 * u, well = mi - 0.125 * u;
    const a = {
      dur: d,
      gun: [[0, R, R], [mo * 0.85, P, Q],
        [mo + 0.03, [P[0] + 0.006, P[1] - 0.01, P[2]], [Q[0] - 0.07, Q[1] + 0.05, Q[2] + 0.16]],              /* flick as the old one goes */
        [hero, [P[0] + 0.004, P[1] + 0.004, P[2]], [Q[0], Q[1] + 0.03, Q[2] + 0.02]],
        [well, [P[0] - 0.008, P[1] + 0.002, P[2] + 0.004], [Q[0] + 0.05, Q[1] - 0.02, Q[2] - 0.08]],          /* tips to meet it */
        [mi - 0.01, [P[0] - 0.006, P[1] - 0.004, P[2] + 0.004], [Q[0] + 0.03, Q[1] - 0.02, Q[2] - 0.08]],
        [mi + 0.045, [P[0] + 0.004, P[1] + 0.02, P[2] - 0.004], [Q[0] + 0.13, Q[1], Q[2] + 0.03]],           /* the push lifts it */
        [mi + 0.13, [P[0], P[1] + 0.002, P[2]], [Q[0] + 0.02, Q[1], Q[2]]]],
      parts: {
        magrise: [[0, 0], [out, 0], [out + 0.012, 1], [up, 1], [hero, 0], [d, 0]],
        magswing: [[0, 0], [out, 0], [out + 0.012, 1], [go, 1, 'inout'], [well, 0], [d, 0]],
        mag: [[0, 0], [mo - 0.04, 0], [out, 1], [out + 0.012, HERO], [go, HERO, 'inout'], [well - 0.012, UNDERWELL], [mi - 0.07 * u, 0.42], [mi + 0.012, 0]]
      },
      hide: { mag: [out, up] },
      ev: [[out, 'drop', 'mag']],
      L: [[0, 'rest'], [0.02, 'rest', U, U, 'relax'], [up - 0.03, 'away', [-0.186, -0.247, -0.313], [1.044, -0.611, -1.216], 'rivet-mag'], [up - 0.014, 'away', [-0.186, -0.247, -0.313], [1.044, -0.611, -1.216], 'rivet-mag']],
      R: offTrigger(0.1, d - 0.12, d)
    };
    a.L.push(onMag(up, 1), onMag(hero, 1));
    swingKeys(a.L, go, well, 1, 0);
    a.L.push(onMag(mi - 0.074 * u, 0),                                                    /* the fingers open at the lip, the palm goes under */
      [mi + 0.012, 'mag', PALMAT, PALMUP, 'rivet-heel'], [mi + 0.035, 'mag', PALMAT, PALMUP, 'rivet-heel']);
    if (!empty) {
      a.gun.push([mi + 0.27 * u, [P[0] * 0.75, P[1] * 0.6, P[2] * 0.7], [0.12, 0.3, -0.24]],
        [d - 0.09, [0.004, -0.008, 0.004], [-0.04, -0.02, 0.05]], [d, R, R]);
      a.L.push([mi + 0.15 * u, 'mag', [-0.03, -0.022, 0.012], [0.6, -0.7, 0.8], 'relax'], [d - 0.05, 'rest']);
    } else {
      const p2 = P2, q2 = Q2, PULL = 1.16;
      a.gun.push([rk - 0.19 * u, p2, q2], [rk - 0.1 * u, p2, q2], [rk - 0.012, [p2[0] + 0.004, p2[1] + 0.006, p2[2] - 0.016], [q2[0] - 0.05, q2[1], q2[2]]],
        [rk + 0.05, [p2[0] + 0.006, p2[1] - 0.012, p2[2] - 0.026], [q2[0] - 0.19, q2[1] + 0.03, q2[2] + 0.06]],   /* the slide slams forward */
        [rk + 0.17 * u, [p2[0] * 0.6, p2[1] * 0.7, p2[2] * 0.5], [0.24, -0.1, -0.1]],
        [d - 0.08, [0.004, -0.008, 0.004], [-0.04, -0.02, 0.05]], [d, R, R]);
      /* (the same spot, told from the slide while the hand rides it and from the fixed sight anchor once it has let go) */
      const free = (x, y, z) => offSlide(PULL, x, y, z);
      a.L.push([rk - 0.285 * u, 'away', ASIDE, ASIDEQ, 'rivet-loose'],                                      /* out round the left, never across the gun */
        [rk - 0.185 * u, 'part:slide', add3(RACK, -0.022, 0.012, 0.022), RACKQ, 'rivet-reach'],
        [rk - 0.145 * u, 'part:slide', RACK, RACKQ, 'rivet-rack'],
        [rk - 0.012, 'part:slide', RACK, RACKQ, 'rivet-rack'],
        [rk, 'sight', free(0, 0, 0), RACKQ, 'rivet-rack'],
        [rk + 0.05, 'sight', free(-0.014, 0.014, 0.032), RACKQ, 'rivet-reach'],
        [rk + 0.18 * u, 'gripL', [-0.075, -0.02, 0.06], [0.3, -0.2, -0.2], 'rivet-loose'],              /* down and round the left of the gun */
        [d - 0.04, 'rest']);
      a.parts.slide = [[0, 1], [rk - 0.1 * u, 1], [rk - 0.012, PULL], [rk + 0.006, PULL], [rk + 0.05, 0]];
      a.parts.catch = [[0, 1], [rk - 0.05, 1], [rk - 0.02, 0]];
    }
    return a;
  }

  /* THE LOOK-OVER, three beats, close to the eye. 1: the firing wrist turns the pistol side on, the support hand lets go. 2: muzzle
     up, port side to the eye: thumb and index take the slide, draw it back a third to show the round in the chamber, and let it
     home. 3: turned back, the magazine drops into the hand, is held up beside the gun to see the rounds, goes in and is driven
     home; back to the grip. */
  function inspect() {
    const OPEN = 0.42, side = { mag: [[0, 0], [1.76, 0], [1.86, 0.5], [1.9, 0.52, 'inout'], [2.08, HERO], [2.26, HERO, 'inout'], [2.41, UNDERWELL], [2.465, 0.42], [2.545, 0]],
      magswing: [[0, 0], [1.9, 0, 'inout'], [2.1, 1], [2.24, 1, 'inout'], [2.42, 0], [2.9, 0]] };
    const parts = Object.assign({ slide: [[0, 0], [1.09, 0], [1.22, OPEN], [1.4, OPEN], [1.41, OPEN], [1.45, 0]] }, side);
    const a = {
      dur: 2.9,
      gun: [[0, R, R],
        [0.12, [0.004, -0.008, 0.006], [-0.05, -0.08, 0.08]],                          /* gathers itself */
        [0.46, [-0.075, 0.07, 0.05], [0.26, 0.72, 0.02]],
        [0.68, [-0.08, 0.078, 0.055], [0.33, 0.84, -0.08]],                             /* the left side */
        [1.0, P2, Q2],                                                                 /* turns over: muzzle up, port side to the eye */
        [1.08, P2, Q2], [1.21, [P2[0] + 0.003, P2[1] + 0.005, P2[2] - 0.012], [Q2[0] - 0.04, Q2[1], Q2[2] + 0.05]],
        [1.4, [P2[0], P2[1] + 0.004, P2[2] - 0.008], [Q2[0] - 0.02, Q2[1] - 0.05, Q2[2] + 0.09]],
        [1.47, [P2[0] + 0.004, P2[1] - 0.008, P2[2] - 0.016], [Q2[0] - 0.14, Q2[1] + 0.02, Q2[2] + 0.03]],   /* the slide goes home */
        [1.74, P, Q],
        [1.87, [P[0] + 0.004, P[1] - 0.006, P[2]], [Q[0] - 0.05, Q[1] + 0.04, Q[2] + 0.08]],
        [2.16, [P[0] + 0.006, P[1] + 0.004, P[2]], [Q[0], Q[1] + 0.06, Q[2] + 0.04]],
        [2.42, [P[0] - 0.008, P[1] + 0.002, P[2] + 0.004], [Q[0] + 0.05, Q[1] - 0.02, Q[2] - 0.08]],
        [2.52, [P[0] - 0.006, P[1] - 0.004, P[2] + 0.004], [Q[0] + 0.03, Q[1] - 0.02, Q[2] - 0.08]],
        [2.57, [P[0] + 0.004, P[1] + 0.02, P[2] - 0.004], [Q[0] + 0.13, Q[1], Q[2] + 0.02]],                   /* the push */
        [2.68, [-0.03, 0.044, 0.02], [0.14, 0.2, -0.18]],
        [2.82, [0.003, -0.006, 0.004], [-0.03, -0.01, 0.03]],
        [2.9, R, R]],
      /* (a pistol whose slide stands open on an empty magazine keeps it open) */
      get parts() { const G = SS.game; return G && G.ws && G.ws.slideLocked ? side : parts; },
      L: [[0, 'rest'], [0.05, 'rest', U, U, 'relax'],
        [0.46, 'away', [-0.15, -0.2, -0.36], [0.55, -0.5, -0.7], 'rivet-loose'],              /* lets go and waits low on the left */
        [0.62, 'away', [-0.155, -0.195, -0.36], [0.5, -0.5, -0.75], 'rivet-loose'],
        [0.84, 'away', ASIDE, ASIDEQ, 'rivet-loose'],
        [0.98, 'part:slide', add3(RACK, -0.022, 0.012, 0.022), RACKQ, 'rivet-reach'],
        [1.06, 'part:slide', RACK, RACKQ, 'rivet-rack'],
        [1.4, 'part:slide', RACK, RACKQ, 'rivet-rack'],
        [1.41, 'sight', offSlide(OPEN, 0, 0, 0), RACKQ, 'rivet-rack'],
        [1.46, 'sight', offSlide(OPEN, -0.012, 0.008, 0.028), RACKQ, 'rivet-reach'],
        [1.62, 'gripL', [-0.09, -0.07, 0.07], [0.45, -0.3, -0.3], 'rivet-loose'],
        onMag(1.86, 0)],
      R: offTrigger(0.2, 2.65, 2.9)
    };
    swingKeys(a.L, 1.9, 2.1, 0, 1);
    swingKeys(a.L, 2.24, 2.42, 1, 0);
    a.L.push(onMag(2.465, 0), [2.545, 'mag', PALMAT, PALMUP, 'rivet-heel'], [2.57, 'mag', PALMAT, PALMUP, 'rivet-heel'], [2.84, 'rest']);
    return a;
  }

  /* ================= THE TWIN RIVETS (contract 19.3): one pistol in each hand =================
     Everything below is written for the RIGHT gun; `mir` turns a gun track into the left gun's (x, yaw and roll change sign).
     Extra fields of a twin anim: gunL, partsL, hideL (the left gun), ev [t, 'drop', part, side], spin / spinL [[t, radians]]
     (the gun turns about its trigger guard while the hand, on 'spin' keys, stays where the grip was: [t, 'spin', [out, up, back], rot, pose]).
     Each hand holds its own gun, but for the reload, where they take turns. */
  const mir = (keys) => keys.map((q) => [q[0], [-q[1][0], q[1][1], q[1][2]], [q[2][0], -q[2][1], -q[2][2]], q[3]]);
  const mono = (keys) => { for (let i = 1; i < keys.length; i++) if (keys[i][0] < keys[i - 1][0] + 0.012) keys[i][0] = keys[i - 1][0] + 0.012; return keys; };
  const HELD = (d) => [[0, 'rest'], [0.1, 'rest', U, U, 'rivet-twin-grip'], [d - 0.12, 'rest', U, U, 'rivet-twin-grip'], [d, 'rest']];

  /* THE PAIR'S RELOAD (C16-01): fingers on every magazine, one gun worked at a time, close and side on like the single gun's.
     Both empty magazines drop out. The left gun goes down out of the picture and its hand comes back up with a fresh magazine for
     the RIGHT gun: held up, swung under the well, driven home with the palm. Then the hands change over: the right gun goes down,
     the left one comes up, and the right hand loads it the same way, mirrored. Empty: the right hand stays, takes the left gun's
     slide between thumb and index, draws it off its catch and lets go on the rules' rack; then it fetches its own gun, which comes
     up side on and drops its slide.
     HOW A HAND REACHES THE OTHER GUN. A hand's keys are told in the space of the gun it belongs to. While it works on the other one,
     its own gun (out of sight) is kept turned exactly as that other gun is, and three names lead to the other gun's parts:
     'part:xmag', 'part:xslide', 'part:xcatch' (linkPair). They are the same nodes under a second name, so each must be given the
     same values in both tables of parts. */
  function linkPair() {
    const A = SS.vm.models && SS.vm.models[0], B = SS.vm.modelL;
    if (!A || !B || A.parts.xmag || !A.parts.mag || !B.parts.mag) return;
    const also = (to, from, n) => { const q = from.parts[n]; to.parts['x' + n] = { node: q.node, base: q.base, baseRot: q.baseRot, move: q.move, rot: q.rot, v: 0 }; };
    for (const n of ['mag', 'slide', 'catch']) also(A, B, n);
    also(B, A, 'mag');
    const sw = B.parts.magswing, up = B.parts.magrise;                         /* the left gun's magazine comes from the right */
    sw.move = [-sw.move[0], sw.move[1], sw.move[2]]; sw.rot = [sw.rot[0], -sw.rot[1], -sw.rot[2]]; up.move = [-up.move[0], up.move[1], up.move[2]];
  }
  /* a hand key of the single gun's left hand, for the hand on the other gun's parts: `right` mirrors it */
  const cross = (k, right, name) => [k[0], name || 'part:x' + k[1], right ? [-k[2][0], k[2][1], k[2][2]] : k[2], right ? [k[3][0], -k[3][1], -k[3][2]] : k[3], k[4], k[5]];
  function twinReload(r, empty) {
    linkPair();
    const d = r.dur, mo = r.magOut, mi = r.magIn, m2 = r.magIn2 !== undefined ? r.magIn2 : mi + (d - mi) * 0.5, rk = r.rack, u = mo / 0.385;
    const h0 = TWIN.hip, e0 = TWIN.hipRot, SH = [0.12, -0.108, -0.43], SE = [0, 0.08, 0];                       /* the pair's hip and the single gun's */
    const pos = (p) => [p[0] + SH[0] - h0[0], p[1] + SH[1] - h0[1], p[2] + SH[2] - h0[2]];                       /* the single gun's working places, for the pair */
    const rot = (q) => [q[0] + SE[0] - e0[0], q[1] + SE[1] - e0[1], q[2] + SE[2] - e0[2]];
    const as = (q) => [q[0] + SE[0] - e0[0], -q[1] - SE[1] - e0[1], -q[2] - SE[2] - e0[2]];                      /* turned as the other gun is when that one stands at q */
    const LOW = [0.05, -0.29, 0.05];
    /* (the viewmodel lifts every key of a reload that lies below -0.12, see keepInView: these are meant to be out of sight, so
       they carry the opposite of that lift) */
    const low = (t, q) => [t, [LOW[0] + 0.023, LOW[1] - 0.152, LOW[2] + 0.105], [q[0] - 1.47, q[1] - 0.14, q[2] + 0.2]];
    const UP = [-0.012, 0.07, 0.02], UPQ = [0.3, -0.02, -0.42];                   /* raised and canted out: the empty one has room to fall */
    /* the steps of one gun's loading, from its magIn */
    const T = (at) => ({ at, up: at - 0.375 * u, hero: at - 0.27 * u, go: at - 0.235 * u, well: at - 0.13 * u, lip: at - 0.1 * u });
    const one = T(mi), two = T(m2);
    const work = (s) => [[s.hero, P, Q], [s.go, [P[0] + 0.003, P[1] + 0.003, P[2]], [Q[0], Q[1] + 0.03, Q[2] + 0.02]],
      [s.well, [P[0] - 0.008, P[1] + 0.002, P[2] + 0.004], [Q[0] + 0.05, Q[1] - 0.02, Q[2] - 0.08]],
      [s.at - 0.01, [P[0] - 0.006, P[1] - 0.004, P[2] + 0.004], [Q[0] + 0.03, Q[1] - 0.02, Q[2] - 0.08]],
      [s.at + 0.045, [P[0] + 0.004, P[1] + 0.02, P[2] - 0.004], [Q[0] + 0.13, Q[1], Q[2] + 0.03]]];
    const rack = empty ? [[rk - 0.17 * u, P2, Q2], [rk - 0.1 * u, P2, Q2], [rk - 0.012, [P2[0] + 0.004, P2[1] + 0.006, P2[2] - 0.016], [Q2[0] - 0.05, Q2[1], Q2[2]]],
      [rk + 0.05, [P2[0] + 0.006, P2[1] - 0.012, P2[2] - 0.026], [Q2[0] - 0.19, Q2[1] + 0.03, Q2[2] + 0.06]]] : [];
    const drop = (lag) => [[0, R, R], [mo * 0.8 + lag, UP, UPQ],
      [mo + 0.03 + lag, add3(UP, 0.003, 0.012, 0), add3(UPQ, -0.12, 0.03, 0.12)], [mo + 0.1 + lag, add3(UP, 0, -0.002, 0), UPQ]];       /* the flick that throws the old one clear */
    const turned = (s) => [s.up, add3(P, 0.004, -0.008, -0.006), Q];              /* (turned to its place before the hand comes in view: the offsets of a crossing hand are only true when both guns stand alike) */
    const worked = (list) => list.map((k) => [k[0], pos(k[1]), rot(k[2])]), hidden = (list) => list.map((k) => low(k[0], as(k[2])));
    const second = work(two).concat(rack), change = mi + 0.235 * u;
    /* the right gun: worked on, then down while its hand works on the left one, then up again */
    const A = drop(0).concat(worked([turned(one)].concat(work(one), [[mi + 0.12 * u, add3(P, 0.004, 0.012, -0.004), add3(Q, 0.08, 0, 0.02)]])), [low(change, as(Q))], hidden(second));
    /* the left gun: down first, up for its own loading */
    const B = drop(0.06 * u).concat([low(mo + 0.29 * u, as(Q))], hidden(work(one)), [low(mi + 0.105 * u, as(Q))], worked([[mi + 0.225 * u, add3(P, 0.004, -0.012, -0.006), Q], [two.up + 0.025 * u, add3(P, 0.004, -0.008, -0.006), Q]].concat(second)));
    const back = empty ? rk + 0.19 * u : m2 + 0.165 * u, home = rk + 0.36 * u;              /* the right hand is on its own grip again */
    A.push(low(back, as(empty ? Q2 : Q)));
    if (empty) A.push([home - 0.03, pos([-0.02, 0.07, 0.03]), rot([0.4, 0.35, -0.3])], [home + 0.02, pos([-0.02, 0.074, 0.03]), rot([0.42, 0.36, -0.32])],
      [home + 0.07, pos([-0.018, 0.058, 0.016]), rot([0.26, 0.32, -0.24])]);
    B.push([empty ? rk + 0.3 * u : m2 + 0.2 * u, pos([-0.03, 0.045, 0.02]), rot([0.14, 0.14, -0.15])]);
    for (const k of [A, B]) k.push([d - (empty ? 0.09 : 0.05), [0.002, -0.005, 0.002], [-0.04, 0.01, 0.03]], [d, R, R]);
    /* the magazines: out along the grip, then the fresh one on its carriers */
    const mags = (s, lag) => ({
      magrise: [[0, 0], [mo + 0.1 + lag, 0], [mo + 0.112 + lag, 1], [s.up, 1], [s.hero, 0], [d, 0]],
      magswing: [[0, 0], [mo + 0.1 + lag, 0], [mo + 0.112 + lag, 1], [s.go, 1, 'inout'], [s.well, 0], [d, 0]],
      mag: [[0, 0], [mo - 0.03 + lag, 0], [mo + 0.03 + lag, 0.25], [mo + 0.1 + lag, 1], [mo + 0.112 + lag, HERO], [s.go, HERO, 'inout'], [s.well - 0.012, UNDERWELL],
        [s.lip, 0.42, 'in'], [s.at + 0.012, 0], [d, 0]]
    });
    const parts = mags(one, 0), partsL = mags(two, 0.06 * u);
    parts.xmag = partsL.mag; partsL.xmag = parts.mag;
    const hide = { mag: [mo + 0.1, one.up] }, hideL = { mag: [mo + 0.1 + 0.06 * u, two.up] };
    hide.xmag = hideL.mag; hideL.xmag = hide.mag;
    /* a hand on the other gun's magazine: it lets go at the lip of the well, drops under the plate, and the palm drives it home */
    const PALMX = add3(PALMAT, 0, -0.006, 0), UNDER = [-0.034, -0.07, 0.004],
      UNDERQ = eul(new THREE.Quaternion().setFromEuler(new THREE.Euler(PALMUP[0], PALMUP[1], PALMUP[2], 'YXZ')).slerp(GRASPQ, 0.3));
    const off = (k, dt, x, y) => [k[0] + dt, k[1], add3(k[2], x, y, 0), k[3], k[4]];       /* the same hold, opened and a little clear of the metal */
    const load = (s, right) => {
      const L = [onMag(s.up - (right ? 0.018 : 0.04) * u, 1), onMag(s.hero, 1)];
      swingKeys(L, s.go, s.well, 1, 0);
      L.push(onMag(s.lip - 0.014 * u, 0), onMag(s.lip, 0, 'rivet-lift'), off(onMag(s.lip, 0, 'rivet-lift'), 0.012 * u, -0.018, -0.008), [s.at - 0.048 * u, 'mag', UNDER, UNDERQ, 'rivet-push'], [s.at - 0.006, 'mag', PALMX, PALMUP, 'rivet-push'], [s.at + 0.026, 'mag', PALMX, PALMUP, 'rivet-push'], [s.at + 0.026 + 0.022 * u, 'mag', add3(PALMX, -0.014, -0.045, 0.012), PALMUP, 'rivet-push']);
      if (!right) L.push([s.at + 0.026 + 0.05 * u, 'mag', add3(PALMX, -0.034, -0.085, 0.024), PALMUP, 'rivet-loose']);      /* (the right hand goes straight on: a stop here made its next step 132 mm in one tick) */
      return L.map((k) => cross(k[4] === 'rivet-mag' ? k.slice(0, 4).concat('rivet-mag-hold', k.slice(5)) : k, right));
    };
    const G = 'rivet-twin-grip', grip = (t) => [t, 'rest', U, U, G];
    const L = [[0, 'rest'], grip(0.1), grip(one.up - 0.11 * u)].concat(load(one, false), [[mi + 0.138 * u, 'away', [-0.15, -0.23, -0.33], [0.5, -0.3, -0.8], 'rivet-loose'], grip(mi + 0.17 * u), grip(d - 0.12), [d, 'rest']]);
    const Rk = [[0, 'rest'], grip(0.1), grip(two.up - 0.085 * u)].concat(load(two, true));
    const iL = [[0, G], [one.up - 0.11 * u, G], [one.up - 0.045 * u, 'rivet-mag-hold'], [one.lip - 0.014 * u, 'rivet-mag-hold'], [one.lip + 0.012 * u, 'rivet-lift'], [mi + 0.012, 'rivet-push'], [mi + 0.026 + 0.022 * u, 'rivet-push'], [mi + 0.026 + 0.05 * u, 'rivet-loose'], [mi + 0.11 * u, 'rivet-loose'], [mi + 0.16 * u, G], [d, G]];
    const iR = [[0, G], [two.up - 0.085 * u, G], [two.up - 0.025 * u, 'rivet-mag-hold'], [two.lip - 0.014 * u, 'rivet-mag-hold'], [two.lip + 0.012 * u, 'rivet-lift'], [m2 + 0.012, 'rivet-push'], [m2 + 0.026 + 0.022 * u, 'rivet-push'], [m2 + 0.026 + 0.05 * u, 'rivet-loose']];
    if (empty) {
      const PULL = 1.16, c = SS.vm.modelL && SS.vm.modelL.parts.catch, at = c ? partSpot(c) : [0, 0, 0];
      const free = (x, y, z) => { const o = offSlide(PULL, x, y, z); return [o[0] + at[0], o[1] + 0.066 - at[1], o[2] + 0.032 - at[2]]; };        /* (x is mirrored with the rest, so the spot's own x counts the other way) */
      Rk.push([rk - 0.25 * u, 'away', [-SIDE2[0], SIDE2[1], SIDE2[2]], [ASIDEQ[0], -ASIDEQ[1], -ASIDEQ[2]], 'rivet-loose']);
      Rk.push(...[[rk - 0.185 * u, 'slide', add3(RACK, -0.022, 0.012, 0.022), RACKQ, 'rivet-reach'], [rk - 0.135 * u, 'slide', RACK, RACKQ, 'rivet-hold'],
        [rk - 0.012, 'slide', RACK, RACKQ, 'rivet-hold'], [rk, 'catch', free(0, 0, 0), RACKQ, 'rivet-hold'], [rk + 0.05, 'catch', free(-0.012, 0.008, 0.03), RACKQ, 'rivet-reach']].map((k) => cross(k, true)));
      iR.push([rk - 0.25 * u, 'rivet-loose'], [rk - 0.185 * u, 'rivet-reach'], [rk - 0.14 * u, 'rivet-hold'], [rk, 'rivet-hold'], [rk + 0.05, 'rivet-reach']);
      partsL.slide = [[0, 1], [rk - 0.11 * u, 1], [rk - 0.012, PULL], [rk + 0.006, PULL], [rk + 0.05, 0]]; partsL.catch = [[0, 1], [rk - 0.05, 1], [rk - 0.02, 0]];
      const shut = mi + 0.4 * u;                  /* the right gun's own slide goes home while that gun is down out of the picture: nothing runs by itself in view */
      parts.slide = [[0, 1], [shut, 1], [shut + 0.05, 0]]; parts.catch = [[0, 1], [shut - 0.03, 1], [shut, 0]];
      parts.xslide = partsL.slide; parts.xcatch = partsL.catch;
    }
    Rk.push(grip(back), grip(d - 0.12), [d, 'rest']); iR.push([back - 0.01, G], [d, G]);
    return {
      dur: d, gun: mono(A), gunL: mir(mono(B)), parts, partsL, hide, hideL,
      ev: [[mo + 0.1, 'drop', 'mag', 0], [mo + 0.1 + 0.06 * u, 'drop', 'mag', 1]],
      R: Rk, L, fingers: { R: { i: iR }, L: { i: iL } }
    };
  }
  /* where a hand key on a part starts from (see `resolve` in js/viewmodel.js), in gun space, the part at rest */
  function partSpot(pt) {
    const box = new THREE.Box3(), v = new THREE.Vector3();
    pt.node.traverse((o) => { if (o.isMesh) { const a = o.geometry.attributes.position; for (let i = 0; i < a.count; i++) box.expandByPoint(v.fromBufferAttribute(a, i)); } });
    return [pt.base.x + (box.min.x + box.max.x) / 2, pt.base.y + box.min.y + 0.004 - 0.022, pt.base.z + (box.min.z + box.max.z) / 2 + 0.008];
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
    'rivet-rack': { base: 'pinch', i: [1.63, 1.352, 0.919], ip: 0.001, m: [1.65, 1.502, 0.747], td: [0.2, 0.6, 0.85], tc: [1, -0.4, -0.2], tj: [0.2, 0.5] },
    /* a hand on its way: a loose fist, it opens only on what it takes hold of */
    'rivet-loose': { base: 'fist', i: [1.45, 1.5, 0.75], m: [1.5, 1.55, 0.7], td: [0.8, 0.1, 1.0], tc: [0.3, -0.4, 0.3], tj: [0.25, 0.45] },
    /* (the same with both digits just on the metal, for the pair, whose hands are not fitted against the other gun) */
    'rivet-mag-hold': { base: 'hold', i: [0.95, 0.77, 0.52], m: [0.94, 1.17, 0.49], td: [1.2226, 0.2471, 0.3378], tc: [-0.2331, -0.1665, 1.2524], tj: [0.41, 0.59] },
    'rivet-hold': { base: 'pinch', i: [1.63, 1.352, 0.919], ip: 0.001, m: [1.65, 1.502, 0.747], td: [0.2, 0.6, 0.85], tc: [1, -0.4, -0.2], tj: [0.2, 0.5] },
    'rivet-reach': { base: 'pinch', i: [1.4, 1.3, 0.8], ip: 0, m: [1.62, 1.5, 0.74], td: [-0.1, 0.95, 0.72], tc: [1, -0.4, -0.2], tj: [-0.05, 0.2] },      /* thumb and index open just before they close on the slide */
    'rivet-lift': { base: 'hold', i: [0.6, 0.77, 0.5], m: [0.52, 1.1, 0.45], td: [0.95, 0.5, 0.5], tc: [-0.2331, -0.1665, 1.2524], tj: [0.25, 0.35] },          /* the same hold, let go: the first joints open, the tips swing clear of the front */
    'rivet-push': { base: 'relax', i: [0.45, 0.7, 0.5], m: [0.5, 0.8, 0.5], td: [0.6, 0.35, 0.72], tc: [1, -0.4, 0], tj: [0.4, 0.4] },      /* the pair's: its fingers are not fitted against the other gun, so they stay a little wider */
    'rivet-heel': { base: 'relax', i: [0.62, 0.95, 0.55], m: [0.72, 1.05, 0.55], td: [0.6, 0.35, 0.72], tc: [1, -0.4, 0], tj: [0.4, 0.4] },                   /* the palm that pushes: fingers off the metal, half closed */
    /* round a magazine: fingers across the front, thumb across the back */
    'rivet-mag': { base: 'hold', i: [0.9776, 0.7919, 0.5333], m: [0.9788, 1.2269, 0.5149], td: [1.2226, 0.2471, 0.3378], tc: [-0.2331, -0.1665, 1.2524], tj: [0.4407, 0.629] },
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
