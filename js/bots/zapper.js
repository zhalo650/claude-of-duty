'use strict';
/* Robot "zapper": a walking tesla pylon, about 2.7 tall. Faces +Z, origin on the floor.
   Three spindly legs (knees high, two-bone solve so the feet stay planted), a narrow frame with a three-cell capacitor bank on
   its back, a porcelain insulator mast on one shoulder, a vulture neck of vertebrae and cables, and a lens head inside three
   violet coil rings: the head is the weak point. The rings light one after another while it charges.
   Parts for tiers: 'armor' (0 hidden, 1 bolted on). animate(model, s, dt) works from the state alone and uses no Math.random. */
(function () {
  const SS = window.SS;
  if (!SS || !SS.kit) return;

  const TAU = Math.PI * 2;
  const HIP_Y = 1.02, HIP_R = 0.2, FOOT_R = 0.76, FOOT_Y = 0.055, L1 = 0.66, L2 = 1.22;
  const LEG_A = [1.08, -1.08, Math.PI];                  /* bearings of the legs, from +Z toward +X */
  const NECK = [0, 0.52, -0.1], HEAD = [0, 0.65, 0.18];  /* pivots: neck in the body, head in the neck */
  const RING_Z = [-0.06, 0.07, 0.19], RING_R = [0.315, 0.27, 0.22];

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const frac = (v) => v - Math.floor(v);
  const hash = (n) => frac(Math.sin(n * 127.1) * 43758.5453);

  /* two-bone leg in its own vertical plane: hip to a foot r outward and y up; out[0] thigh elevation, out[1] shin relative to it */
  const IK = [0, 0];
  function solve(r, y) {
    const d = clamp(Math.hypot(r, y), L2 - L1 + 0.02, L1 + L2 - 0.02);
    const e1 = Math.atan2(y, r) + Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const k = d / (Math.hypot(r, y) || 1);
    IK[0] = e1; IK[1] = Math.atan2(y * k - L1 * Math.sin(e1), r * k - L1 * Math.cos(e1)) - e1;
    return IK;
  }

  SS.kit.register('bot:zapper', function (k, K) {
    k.own();
    const iron = K.metal(0x2e2d36, { rough: 0.48, metal: 0.8, wear: 0.8 });
    const gun = K.metal(0x4a4b56, { rough: 0.42, metal: 0.85 });
    const steel = K.steel(0x9aa0aa, { rough: 0.3 });
    const rust = K.metal(0x8c4a28, { rough: 0.78, metal: 0.25, wear: 0.9 });
    const paint = K.metal(0x5a4a78, { rough: 0.55, metal: 0.2, wear: 1 });      /* old violet enamel */
    const hazard = K.metal(0xd8a11c, { rough: 0.55, metal: 0.15, wear: 1 });
    const black = K.metal(0x15151a, { rough: 0.75, metal: 0.05, wear: 0.15 });  /* rubber hose, kept in the metal mesh: one draw */
    const copper = K.metal(0xb8672f, { rough: 0.34, metal: 0.9 });
    const china = K.metal(0x665c50, { rough: 0.34, metal: 0.1, wear: 0.3 });   /* porcelain */
    const lens = K.glass(0x241844);
    const violet = K.glow(0x9a5cff), bright = K.glow(0xd9c2ff), hot = K.glow(0xf2eaff);

    const V = THREE.Vector3, UP = new V(0, 1, 0), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), ONE = new V(1, 1, 1);
    /* a round bar from a to b */
    const rod = (kit, p, a, b, r, r2, seg) => {
      const d = new V(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
      const g = new THREE.CylinderGeometry(r2 === undefined ? r : r2, r, len, Math.min(6, seg || 6), 1, true);   /* open: the ends sit inside joints */
      Q.setFromUnitVectors(UP, d.normalize());
      M.compose(new V((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), Q, ONE);
      return kit.add(g, p, M);
    };
    /* a ring with few triangles; flat = lying level, otherwise facing +Z */
    const hoop = (kit, p, R, t, x, y, z, flat, seg, sides) => {
      const g = new THREE.TorusGeometry(R, t, Math.min(4, sides || 4), Math.min(seg || 12, 20));
      if (flat) g.rotateX(Math.PI / 2);
      g.translate(x, y, z);
      return kit.add(g, p);
    };
    /* a plate with chamfered edges, a quarter of the triangles of a rounded box; same arguments */
    const cham = (kit, p, sx, sy, sz, b, x, y, z, rx, ry, rz) =>
      kit.slab(p, [[-sz / 2, -sy / 2], [sz / 2, -sy / 2], [sz / 2, sy / 2], [-sz / 2, sy / 2]], sx, x, y, z, b, rx, ry, rz);
    /* side outline [[z, y], ...] given a width */
    const side = (kit, p, pts, w, x, bevel) => kit.slab(p, pts.map((q) => [-q[0], q[1]]), w, x, 0, 0, bevel);
    /* lighter than the kit's sweep, ball and bolt: many of these robots are on screen at once */
    const hose = (kit, pts, r) => kit.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new V(q[0], q[1], q[2]))), 6, r, 4, false), black);
    const bead = (kit, p, r, x, y, z, sz, detail) => {
      const g = new THREE.IcosahedronGeometry(r, detail === undefined ? 0 : detail);
      if (sz) g.scale(1, 1, sz);
      g.translate(x, y, z);
      return kit.add(g, p);
    };
    const nut = (kit, r, x, y, z, axis) => {
      const g = new THREE.CylinderGeometry(r * 0.8, r, r * 0.7, 6);
      if (axis === 'x') g.rotateZ(-Math.PI / 2); else if (axis === '-x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
      g.translate(x, y, z);
      return kit.add(g, steel);
    };

    /* ---------- body: turntable, frame, capacitor bank, insulator mast ---------- */
    const body = k.part('body', 0, HIP_Y, 0);
    body.tubeY(iron, 0.235, 0.215, 0.11, 0, 0, 0, 14);
    hoop(body, steel, 0.232, 0.018, 0, 0.045, 0, true, 28);
    body.tubeY(gun, 0.13, 0.17, 0.09, 0, 0.1, 0, 14);
    body.tubeY(rust, 0.1, 0.045, 0.14, 0, -0.12, 0, 8);                        /* earth spike under the hips */
    rod(body, steel, [0, -0.18, 0], [0, -0.36, 0], 0.022, 0.006, 8);
    for (let i = 0; i < 3; i++) {                                              /* hip clevises the legs hang on */
      const a = LEG_A[i], s = Math.sin(a), c = Math.cos(a);
      body.box(iron, 0.15, 0.085, 0.13, s * 0.17, -0.01, c * 0.17, 0, a, 0);
    }
    /* two cut side plates make the chest frame: an open, narrow machine, not a crate */
    for (const x of [-0.135, 0.135]) {
      side(body, paint, [[-0.13, 0.09], [0.09, 0.09], [0.2, 0.3], [0.17, 0.5], [0.04, 0.6], [-0.15, 0.55], [-0.17, 0.25]], 0.035, x, 0.008);
      side(body, black, [[-0.06, 0.2], [0.06, 0.2], [0.1, 0.33], [-0.08, 0.38]], 0.042, x, 0.004);   /* lightening cut */
      for (const [z, y] of [[-0.1, 0.13], [0.13, 0.46]]) nut(body, 0.017, x + Math.sign(x) * 0.018, y, z, x > 0 ? 'x' : '-x');
    }
    rod(body, steel, [-0.15, 0.55, -0.1], [0.15, 0.55, -0.1], 0.032);
    rod(body, steel, [-0.15, 0.16, 0.06], [0.15, 0.16, 0.06], 0.028);
    /* transformer core inside the frame: fins and a violet slit */
    body.box(iron, 0.21, 0.27, 0.17, 0, 0.32, 0.01);
    for (let i = 0; i < 5; i++) body.box(gun, 0.235, 0.014, 0.19, 0, 0.23 + i * 0.045, 0.005);
    cham(body, hazard, 0.2, 0.075, 0.035, 0.012, 0, 0.475, 0.16, -0.5, 0, 0);  /* brow plate with hazard bars */
    for (let i = -2; i <= 2; i++) body.box(black, 0.018, 0.09, 0.008, i * 0.042, 0.485, 0.176, -0.5, 0, 0.6);
    body.box(violet, 0.026, 0.17, 0.012, 0, 0.31, 0.106);
    /* capacitor bank: three tall cells on the back, each with a lit window */
    for (let i = -1; i <= 1; i++) {
      const x = i * 0.135, z = -0.27 + Math.abs(i) * 0.045, h = i === 0 ? 0.5 : 0.42, y = i === 0 ? 0.37 : 0.32;
      body.tubeY(i === 1 ? rust : gun, 0.062, 0.062, h, x, y, z, 8);
      body.tubeY(steel, 0.045, 0.068, 0.035, x, y + h / 2 + 0.015, z, 7);
      body.tubeY(iron, 0.068, 0.05, 0.035, x, y - h / 2 - 0.015, z, 8);
      bead(body, copper, 0.022, x, y + h / 2 + 0.045, z, 0, 0);
      body.tubeY(violet, 0.0645, 0.0645, 0.055, x, y + 0.07, z, 8);
      if (i !== 0) hoop(body, steel, 0.066, 0.008, x, y + 0.105, z, true, 10, 3);
    }
    rod(body, copper, [-0.135, 0.585, -0.225], [0, 0.665, -0.27], 0.012, 0.012, 6);
    rod(body, copper, [0, 0.665, -0.27], [0.135, 0.585, -0.225], 0.012, 0.012, 6);
    rod(body, iron, [-0.17, 0.3, -0.22], [0.17, 0.3, -0.22], 0.022);
    /* porcelain insulator mast on the right shoulder only: the pylon */
    rod(body, iron, [-0.14, 0.48, -0.08], [-0.31, 0.62, -0.13], 0.035, 0.028);
    rod(body, steel, [-0.31, 0.62, -0.13], [-0.39, 1.36, -0.2], 0.018, 0.012);
    for (let i = 0; i < 5; i++) {
      const t = 0.12 + i * 0.14, x = -0.31 - 0.08 * t, y = 0.62 + 0.74 * t, z = -0.13 - 0.07 * t, r = 0.078 - i * 0.006;
      body.tubeY(china, r * 0.42, r, 0.038, x, y, z, 6);
    }
    bead(body, copper, 0.05, -0.39, 1.38, -0.2, 0, 1);
    hoop(body, steel, 0.085, 0.009, -0.385, 1.32, -0.197, true, 18);
    bead(body, bright, 0.024, -0.39, 1.44, -0.2, 0, 0);
    /* a dented coil pod on the left shoulder balances it: asymmetry */
    body.tubeX(rust, 0.085, 0.085, 0.13, 0.24, 0.47, -0.04, 14);
    for (let i = 0; i < 3; i++) body.add(new THREE.TorusGeometry(0.088, 0.012, 3, 10).rotateY(Math.PI / 2).translate(0.205 + i * 0.038, 0.47, -0.04), copper);
    body.tubeX(steel, 0.04, 0.055, 0.04, 0.325, 0.47, -0.04, 10);
    /* hoses: bank to neck, core to hips */
    hose(body, [[0.135, 0.58, -0.22], [0.2, 0.78, -0.2], [0.1, 0.82, -0.16], [0.03, 0.72, -0.14]], 0.026);
    hose(body, [[-0.135, 0.58, -0.22], [-0.2, 0.74, -0.22], [-0.1, 0.84, -0.18], [-0.04, 0.76, -0.14]], 0.02);
    hose(body, [[0.09, 0.2, 0.08], [0.22, 0.14, 0.12], [0.2, 0.0, 0.14], [0.08, -0.04, 0.17]], 0.022);
    hose(body, [[-0.09, 0.22, 0.08], [-0.2, 0.2, 0.14], [-0.13, 0.04, 0.18]], 0.016);
    rod(body, iron, [0, 0.14, 0.16], [0, 0.36, 0.19], 0.03, 0.03, 10);         /* neck ram: cylinder here, rod on the neck */

    /* ---------- neck: vertebrae on a bent spine ---------- */
    const neck = body.part('neck', NECK[0], NECK[1], NECK[2]);
    const spine = [[0, 0, 0], [0, 0.19, -0.07], [0, 0.4, -0.04], [0, 0.56, 0.07], [HEAD[0], HEAD[1], HEAD[2] - 0.06]];
    for (let i = 0; i < 4; i++) rod(neck, steel, spine[i], spine[i + 1], 0.036, 0.032);
    for (let i = 0; i < 6; i++) {
      const u = i / 5.4 * 4, j = Math.min(3, u | 0), f = u - j, a = spine[j], b = spine[j + 1];
      const x = 0, y = a[1] + (b[1] - a[1]) * f + 0.02, z = a[2] + (b[2] - a[2]) * f, tilt = Math.atan2(b[2] - a[2], b[1] - a[1]), r = 0.092 - i * 0.006;
      neck.tubeY(i % 2 ? iron : gun, r * 0.86, r, 0.052, x, y, z, 8, tilt, 0, 0);
      if (i % 2 === 0) neck.box(steel, r * 2.5, 0.016, 0.03, x, y, z - 0.015, tilt, 0, 0);
    }
    hose(neck, [[0.05, -0.02, -0.05], [0.13, 0.22, -0.13], [0.11, 0.46, -0.06], [0.07, 0.6, 0.1]], 0.019);
    hose(neck, [[-0.05, -0.02, -0.05], [-0.12, 0.2, -0.16], [-0.1, 0.45, -0.1], [-0.07, 0.62, 0.08]], 0.015);
    rod(neck, steel, [0, -0.15, 0.29], [0, 0.34, 0.01], 0.017, 0.017, 8);

    /* ---------- head: lens drum, dish, copper windings ---------- */
    const head = neck.part('head', HEAD[0], HEAD[1], HEAD[2]);
    head.lathe(iron, [[0.02, -0.21], [0.11, -0.18], [0.165, -0.1], [0.17, 0.13], [0.15, 0.17]], 0, 0, 0, 18, 0, Math.PI, 0);
    head.lathe(paint, [[0.12, -0.175], [0.29, -0.13], [0.355, -0.075], [0.34, -0.065], [0.27, -0.11], [0.12, -0.15]], 0, 0, 0, 20, 0, Math.PI, 0);   /* the dish */
    head.lathe(steel, [[0.155, 0.16], [0.185, 0.2], [0.183, 0.265], [0.135, 0.285], [0.12, 0.25]], 0, 0, 0, 18, 0, Math.PI, 0);   /* bezel */
    head.tube(K.metal(0x07060a, { rough: 0.95, metal: 0, wear: 0 }), 0.135, 0.135, 0.02, 0, 0, 0.215, 14);
    for (let i = 0; i < 3; i++) hoop(head, copper, RING_R[i] - 0.052, 0.022, 0, 0, RING_Z[i] - 0.018, false, 12, 3);
    for (let i = 0; i < 4; i++) {                                              /* struts that carry the coil rings */
      const a = i * Math.PI / 2 + Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
      for (let j = 0; j < 3; j++) rod(head, gun, [c * 0.15, s * 0.15, RING_Z[j] - 0.02], [c * (RING_R[j] - 0.01), s * (RING_R[j] - 0.01), RING_Z[j]], 0.012, 0.012, 5);
    }
    bead(head, violet, 0.102, 0, 0, 0.21, 0.55, 1);                               /* iris */
    bead(head, hot, 0.042, 0, 0, 0.262, 0.5, 1);                              /* pupil */
    hoop(head, lens, 0.107, 0.014, 0, 0, 0.265, false, 20);
    cham(head, iron, 0.3, 0.05, 0.11, 0.015, 0, 0.165, 0.22, 0.28, 0, 0);    /* heavy brow: it glares */
    head.tubeY(gun, 0.028, 0.035, 0.09, 0.15, -0.13, 0.19, 8, 0, 0, 0.4);
    head.tube(steel, 0.038, 0.038, 0.09, 0.19, -0.14, 0.24, 8);               /* one small side optic */
    bead(head, bright, 0.024, 0.19, -0.14, 0.288, 0, 0);
    rod(head, steel, [0.05, 0.14, -0.12], [0.13, 0.42, -0.2], 0.01, 0.006, 5);  /* whip aerial */
    bead(head, violet, 0.02, 0.13, 0.43, -0.2, 0, 0);

    const boltOfLight = (a, b) => {
      const d = new V(b[0] - a[0], b[1] - a[1], b[2] - a[2]), g = new THREE.CylinderGeometry(0.007, 0.007, d.length(), 3, 1, true);
      g.applyMatrix4(M.makeRotationFromQuaternion(Q.setFromUnitVectors(UP, d.normalize())));
      return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    };
    /* coil rings: glow only, one draw each, so they can light in turn and spin */
    const rings = [];
    for (let i = 0; i < 3; i++) {
      const r = head.part('ring' + (i + 1), 0, 0, RING_Z[i]), R = RING_R[i];
      hoop(r, violet, R, 0.022, 0, 0, 0, false, 20, 4);
      for (let j = 0; j < 4; j++) { const a = j * Math.PI / 2; r.box(bright, 0.05, 0.05, 0.052, Math.cos(a) * R, Math.sin(a) * R, 0, 0, 0, a); }
      rings.push(r);
    }
    /* arcs that jump between the coils while it charges */
    const arcs = head.part('arcs', 0, 0, 0);
    for (let n = 0; n < 4; n++) {
      const pts = [], a0 = n * 1.7;
      for (let i = 0; i <= 5; i++) {
        const u = i / 5, a = a0 + (hash(n * 9 + i) - 0.5) * 0.7, R = 0.33 - u * 0.25 + (hash(n * 5 + i * 3) - 0.5) * 0.11;
        pts.push([Math.cos(a) * R, Math.sin(a) * R, -0.08 + u * 0.48]);
      }
      for (let i = 0; i < 5; i++) arcs.add(boltOfLight(pts[i], pts[i + 1]), hot);
    }
    /* the gathering orb at the muzzle */
    const orb = head.part('orb', 0, 0, 0.4);
    bead(orb, hot, 0.085, 0, 0, 0);
    for (let i = 0; i < 3; i++) hoop(orb, violet, 0.13, 0.007, 0, 0, 0, i === 1, 18, 3);
    arcs.node.visible = orb.node.visible = false;

    /* ---------- legs ---------- */
    const parts = { body: { kit: body }, neck: { kit: neck }, head: { kit: head }, ring1: { kit: rings[0] }, ring2: { kit: rings[1] }, ring3: { kit: rings[2] },
      arcs: { kit: arcs }, orb: { kit: orb } };
    const guards = [];
    for (let i = 0; i < 3; i++) {
      const a = LEG_A[i], sol = solve(FOOT_R - HIP_R, FOOT_Y - HIP_Y);
      const th = k.part('leg' + i, Math.sin(a) * HIP_R, HIP_Y, Math.cos(a) * HIP_R);
      th.node.rotation.order = 'YXZ'; th.node.rotation.set(-sol[0], a, 0);
      th.tubeX(steel, 0.058, 0.058, 0.17, 0, 0, 0, 8);                        /* hip pin */
      for (const x of [-0.048, 0.048]) rod(th, iron, [x, 0, 0.02], [x * 0.75, 0, L1 - 0.02], 0.028, 0.022, 7);
      rod(th, iron, [-0.04, 0, L1 * 0.5], [0.04, 0, L1 * 0.5], 0.018, 0.018, 6);
      rod(th, gun, [0, 0.11, 0.03], [0, 0.09, L1 * 0.55], 0.033, 0.033, 9);    /* ram over the thigh */
      rod(th, steel, [0, 0.09, L1 * 0.55], [0, 0.07, L1 - 0.03], 0.017, 0.017, 8);
      th.box(iron, 0.05, 0.1, 0.05, 0, 0.055, 0.04);
      hose(th, [[0.05, -0.02, 0.05], [0.09, -0.09, L1 * 0.4], [0.07, -0.05, L1 * 0.85]], 0.016);

      const sh = th.part('shin' + i, 0, 0, L1);
      sh.node.rotation.x = -sol[1];
      sh.tubeX(steel, 0.064, 0.064, 0.15, 0, 0, 0, 8);                        /* knee drum */
      sh.tubeX(hazard, 0.042, 0.042, 0.166, 0, 0, 0, 8);
      sh.tube(paint, 0.046, 0.078, 0.55, 0, 0, 0.3, 7);                         /* armoured upper shin, thick then thin */
      sh.box(iron, 0.09, 0.05, 0.14, 0, 0.055, 0.04);
      rod(sh, steel, [0, 0, 0.55], [0, 0, L2 - 0.1], 0.038, 0.028, 6);
      sh.tube(rust, 0.047, 0.047, 0.07, 0, 0, 0.6, 8);
      rod(sh, gun, [0, -0.055, 0.04], [0, -0.028, 0.66], 0.016, 0.016, 5);     /* tendon rod */
      sh.tube(iron, 0.052, 0.035, 0.09, 0, 0, L2 - 0.12, 8);                  /* ankle */
      sh.tube(black, 0.095, 0.075, 0.05, 0, 0, L2 - 0.032, 8);                /* rubber pad */
      for (const [x, y] of [[0, 0.13], [-0.11, -0.07], [0.11, -0.07]]) rod(sh, steel, [x * 0.3, y * 0.3, L2 - 0.14], [x, y, L2 - 0.005], 0.022, 0.007, 6);   /* toes */

      const g = sh.part('guard' + i, 0, 0, 0);                                 /* tier armour on the shin */
      cham(g, hazard, 0.16, 0.045, 0.36, 0.018, 0, 0.09, 0.26, 0.04, 0, 0);
      cham(g, iron, 0.12, 0.05, 0.16, 0.018, 0, 0.1, 0.0, -0.3, 0, 0);
      for (const z of [0.13, 0.4]) nut(g, 0.018, 0, 0.115, z, 'y');
      g.node.visible = false;
      guards.push(g);
      parts['leg' + i] = { kit: th }; parts['shin' + i] = { kit: sh }; parts['guard' + i] = { kit: g };
    }

    /* ---------- tier armour on the body: breastplate, shoulder shields, bank guard, hip skirt ---------- */
    const armor = body.part('armor', 0, 0, 0);
    cham(armor, iron, 0.34, 0.21, 0.05, 0.02, 0, 0.3, 0.23, -0.12, 0, 0);
    cham(armor, hazard, 0.27, 0.05, 0.062, 0.012, 0, 0.36, 0.232, -0.12, 0, 0);
    for (const x of [-1, 1]) {
      cham(armor, paint, 0.06, 0.3, 0.3, 0.025, x * 0.22, 0.34, 0.0, 0, 0, x * 0.1);
      cham(armor, iron, 0.17, 0.06, 0.27, 0.025, x * 0.24, 0.57, -0.02, 0, 0, -x * 0.45);
      for (const y of [0.23, 0.44]) nut(armor, 0.022, x * 0.262, y, 0.05, x > 0 ? 'x' : '-x');
      cham(armor, rust, 0.2, 0.17, 0.035, 0.012, x * 0.17, -0.05, 0.2, 0.25, x * 0.65, 0);
    }
    cham(armor, gun, 0.46, 0.13, 0.045, 0.018, 0, 0.16, -0.355, 0, 0, 0);
    for (const x of [-0.13, 0.13]) nut(armor, 0.022, x, 0.3, 0.258, 'z');
    armor.node.visible = false;
    /* the Heavy (tier 2; bots.js shows this part): two tall furnace vents standing off its back, hot seams down the chest */
    const heavy = body.part('heavy', 0, 0, 0), ember = K.glow(0xffa22a), emberHot = K.glow(0xffe9b0);
    for (const x of [-1, 1]) {
      const a = [x * 0.24, 0.42, -0.2], b = [x * 0.56, 1.32, -0.42], at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      rod(heavy, iron, a, at(0.4), 0.1, 0.085, 7); rod(heavy, ember, at(0.4), at(0.9), 0.066, 0.05, 6); rod(heavy, gun, at(0.88), at(1.06), 0.075, 0.095, 7);
      rod(heavy, emberHot, at(1.055), at(1.08), 0.075, 0.05, 6);
      for (const q of [0.5, 0.62, 0.74]) rod(heavy, black, at(q), at(q + 0.04), 0.084, 0.084, 7);
      rod(heavy, ember, [x * 0.15, 0.44, 0.262], [x * 0.1, 0.2, 0.275], 0.018, 0.018, 4);
    }
    heavy.node.visible = false;
    parts.armor = { kit: armor };

    return {
      anchors: { muzzle: [0, 2.19, 0.38], eye: [0, 2.19, 0.35], core: [0, 2.19, 0.1] },
      parts,
      lights: { eye: head, ring1: rings[0], ring2: rings[1], ring3: rings[2] },
      /* hit[0] is the chest (aim assist uses it); the crit sphere is the head inside its rings */
      hit: [{ x: 0, y: 1.36, z: -0.04, r: 0.5 }, { x: 0, y: 2.19, z: 0.1, r: 0.37, crit: true }, { x: 0, y: 0.82, z: 0, r: 0.42 }],
      radius: 0.62, mid: 1.4,
      animate
    };
  });

  /* ---------- animation ---------- */
  function setup(model, s) {
    const P = model.parts, n = (name) => P[name].node, glowOf = (node) => node.children.find((c) => c.isMesh && c.userData.kind === 'glow');
    const bg = glowOf(n('body')), hg = glowOf(n('head'));
    return model.z = {
      body: n('body'), neck: n('neck'), head: n('head'), ring: [n('ring1'), n('ring2'), n('ring3')], arcs: n('arcs'), orb: n('orb'),
      leg: [n('leg0'), n('leg1'), n('leg2')], wx: 0, wz: 1, v: new THREE.Vector3(), d: new THREE.Vector3(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), lie: new THREE.Euler(), shin: [n('shin0'), n('shin1'), n('shin2')], guard: [n('guard0'), n('guard1'), n('guard2')],
      armor: n('armor'), pack: bg ? bg.material : null, eye: hg ? hg.material : null,
      coil: [model.lights.ring1, model.lights.ring2, model.lights.ring3],
      ph: hash((s.seed || 0.5) * 7), move: 0, turn: 0, aim: 0, charge: 0, last: 0, kick: 0, kv: 0, seed: (s.seed || 0.5) * 31
    };
  }

  function animate(model, s, dt) {
    const z = model.z || setup(model, s);
    const t = (s.t || 0) + z.seed, rage = s.rage ? 1 : 0, hit = clamp(s.hit || 0, 0, 1);
    const die = clamp(s.dying || 0, 0, 1), born = s.spawn === undefined ? 1 : clamp(s.spawn, 0, 1);
    const follow = (rate) => 1 - Math.exp(-rate * dt);
    z.move += (clamp(s.move || 0, 0, 1) * (die > 0 ? 0 : 1) - z.move) * follow(7);
    z.turn += (clamp(s.turn || 0, -1, 1) - z.turn) * follow(6);
    z.aim += (clamp(s.aim || 0, -0.6, 0.7) - z.aim) * follow(8);

    /* charge: rises with the wind-up; letting go of it (or a strike) kicks the whole machine */
    const want = clamp(Math.max(s.charge || 0, s.attack < 1 ? s.attack || 0 : 0), 0, 1);
    const strike = (z.last > 0.55 && want < z.last - 0.45 && die === 0) || (s.attack >= 1 && z.attack < 1);
    if (strike) { z.kick = 1; z.kv = 0; }
    z.last = want; z.attack = s.attack || 0;
    z.charge += (want - z.charge) * follow(want > z.charge ? 16 : 9);
    const c = z.charge;
    /* recoil spring */
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 0.012) {
      const h = Math.min(0.012, left);
      z.kv += (-130 * z.kick - 13 * z.kv) * h; z.kick += z.kv * h;
    }
    const kick = z.kick;

    const m = z.move, turning = Math.min(1, Math.abs(z.turn)) * (1 - m);
    if (die === 0) z.ph += dt * (2.5 + 0.7 * rage) * Math.max(m, turning * 0.6);
    const amp = Math.max(m, turning * 0.5);
    /* which way it is really going (it strafes a lot): read from where the model was drawn, so the feet step that way */
    const e = model.group.matrixWorld.elements;
    if (z.px !== undefined && dt > 0) {
      const vx = (e[12] - z.px) / dt, vz = (e[14] - z.pz) / dt, sp = Math.hypot(vx, vz);
      if (sp > 0.5 && sp < 14) {
        const lx = (vx * e[0] + vz * e[2]) / (Math.hypot(e[0], e[2]) || 1), lz = (vx * e[8] + vz * e[10]) / (Math.hypot(e[8], e[10]) || 1);
        z.wx += (lx / sp - z.wx) * follow(10); z.wz += (lz / sp - z.wz) * follow(10);
      }
    }
    z.px = e[12]; z.pz = e[14];

    /* ---- body ---- */
    const up = ease(born / 0.75), fall = ease(die / 0.5);
    const breathe = Math.sin(t * 1.7) * 0.018, weight = Math.sin(z.ph * TAU * 3) * 0.035 * amp;
    const swingLeg = Math.floor(frac(z.ph) * 3) % 3;                            /* lean away from the foot that is up */
    z.sx = (z.sx || 0) + (-Math.sin(LEG_A[swingLeg]) * 0.045 * amp - (z.sx || 0)) * follow(8);
    let by = HIP_Y + breathe * (1 - c) + weight - 0.14 * ease(c) - 0.09 * Math.max(0, kick) - 0.05 * hit;
    by += (0.36 - by) * (1 - up);
    by += (0.31 - by) * fall;
    const bx = z.sx + Math.sin(t * 0.63) * 0.022 * (1 - amp) * (1 - c), bz = -0.02 * c - 0.1 * kick - 0.07 * hit;
    z.body.position.set(bx, by, bz);
    const side = (z.seed % 2) < 1 ? 1 : -1, twitch = rage ? Math.sin(t * 31) * 0.025 : 0;
    z.body.rotation.set(
      0.11 * m * z.wz - 0.05 * c - 0.16 * kick - 0.2 * hit + 0.5 * (1 - up) + 0.35 * fall,
      Math.sin(t * 0.47) * 0.05 * (1 - m) * (1 - c) + side * 0.13 * hit,
      -z.turn * 0.09 - 0.08 * m * z.wx + side * 0.11 * hit + z.sx * 0.5 + side * 0.4 * fall + twitch);

    /* ---- neck and head: the neck coils back to charge, then whips forward ---- */
    const sway = Math.sin(t * 1.1) * 0.05 * (1 - c), lash = Math.max(0, kick);
    const nx = sway + 0.07 * m + Math.sin(z.ph * TAU * 3 - 1.1) * 0.05 * amp - 0.14 * ease(c) + 0.5 * lash - 0.3 * hit + 1.25 * (1 - ease((born - 0.25) / 0.7)) + 1.75 * ease((die - 0.12) / 0.55);
    z.neck.rotation.set(nx, Math.sin(t * 0.8) * 0.06 * (1 - c), -side * 0.12 * hit + side * 0.5 * fall);
    /* it scans, holds, snaps to a new angle: eerie, never smooth clockwork. The look settles to dead ahead as it charges. */
    const beat = Math.floor(t * (0.7 + rage)), cock = (hash(beat) - 0.5);
    z.cock = (z.cock || 0) + (cock - (z.cock || 0)) * follow(14);
    const calm = (1 - c) * (1 - m * 0.6);
    const hx = -z.aim - nx * 0.75 - z.body.rotation.x * 0.8 - 0.24 * ease(c) + 0.46 * lash + 0.22 * hit;
    z.head.rotation.set(hx + (rage ? Math.sin(t * 43) * 0.02 : 0), z.cock * 0.55 * calm + side * 0.4 * hit, z.cock * 0.5 * calm - side * 0.2 * hit);
    z.head.position.set(HEAD[0] + (c > 0.6 ? Math.sin(t * 71) * 0.008 * c : 0), HEAD[1], HEAD[2] - 0.04 * ease(c) + 0.14 * lash);

    /* the head tears off, tumbles and comes to rest on the floor: worked out in model space, then handed back to the neck */
    const off = ease((die - 0.3) / 0.6);
    if (off > 0) {
      z.body.updateMatrix(); z.neck.updateMatrix();
      const at = z.v.copy(z.head.position).applyMatrix4(z.neck.matrix).applyMatrix4(z.body.matrix);
      const drop = ease((die - 0.3) / 0.45), rest = 0.42;
      z.d.set(side * 0.5 * off, (rest - at.y) * drop * drop + Math.sin(drop * Math.PI) * 0.18, 0.3 * off);
      z.d.applyQuaternion(z.q.copy(z.body.quaternion).multiply(z.neck.quaternion).invert());
      z.head.position.add(z.d);
      z.head.quaternion.slerp(z.q.copy(z.body.quaternion).multiply(z.neck.quaternion).invert().multiply(z.q2.setFromEuler(z.lie.set(0.12, side * 0.5, side * 0.55))), off);
    }

    /* ---- legs: feet stay on the ground while the body moves over them ---- */
    for (let i = 0; i < 3; i++) {
      const a = LEG_A[i], sa = Math.sin(a), ca = Math.cos(a);
      const p = frac(z.ph + i / 3);
      let along = 0, lift = 0;
      if (p < 0.68) along = 0.5 - p / 0.68;
      else { const u = (p - 0.68) / 0.32; along = -0.5 + ease(u); lift = Math.sin(u * Math.PI); }
      const spread = FOOT_R + 0.1 * c + 0.05 * hit + 0.34 * fall - 0.22 * (1 - up);
      const fx = sa * spread + z.wx * 0.88 * along * m + ca * z.turn * 0.26 * along * turning;
      const fz = ca * spread + z.wz * 0.88 * along * m - sa * z.turn * 0.26 * along * turning;
      const fy = FOOT_Y + lift * 0.24 * amp;
      /* an idle leg now and then picks its foot up and taps it down */
      const tapN = Math.floor(t * 0.45), tap = hash(tapN * 3.7) * 6 | 0;
      const tu = frac(t * 0.45), tapping = tap === i && tu < 0.35 ? Math.sin(tu / 0.35 * Math.PI) * 0.11 * (1 - amp) * (1 - c) * (1 - die) : 0;
      const hxp = sa * HIP_R + bx, hzp = ca * HIP_R + bz, dx = fx - hxp, dz = fz - hzp;
      const sol = solve(Math.hypot(dx, dz), fy + tapping - by);
      const leg = z.leg[i], shin = z.shin[i];
      leg.position.set(hxp, by, hzp);
      leg.rotation.set(-sol[0], Math.atan2(dx, dz), 0);
      shin.rotation.x = -sol[1];
      shin.position.set(0, 0, L1);
      if (die > 0 && i === (side > 0 ? 0 : 1)) {                               /* one shin breaks away */
        const q = ease((die - 0.2) / 0.6);
        shin.rotation.x -= 0.7 * q; shin.position.set(side * 0.3 * q, 0, L1 + 0.2 * q);
      }
    }

    /* ---- coils: spin, spread and light one after another ---- */
    const dead = die > 0 ? (hash(Math.floor(t * 24)) > die * 1.3 ? 1 - die * 0.6 : 0.06) : 1;
    const wake = ease((born - 0.55) / 0.45);
    for (let i = 0; i < 3; i++) {
      const r = z.ring[i], at = i * 0.27, on = ease((c - at) / 0.16);
      r.rotation.z = (i % 2 ? -1 : 1) * (t * 0.35 + c * c * 7 + (strike ? 0.6 : 0));
      r.position.set(0, 0, RING_Z[i] + (i - 0.6) * 0.075 * ease(c) - 0.05 * lash * i);
      r.rotation.x = 0; r.scale.setScalar(1 + 0.08 * on);
      if (die > 0) {
        const q = ease((die - 0.22 - i * 0.06) / 0.6);
        r.position.x = (i - 1) * side * 0.14 * q; r.position.z += q * (0.1 + 0.12 * i); r.rotation.x = q * (0.25 + i * 0.12);
      }
      const idle = 0.72 + 0.12 * Math.sin(t * 2.3 - i * 0.9) + rage * 0.3 * hash(Math.floor(t * 17) + i);
      const k = (idle * (1 - c * 0.7) + on * (1.35 + 0.25 * Math.sin(t * 40 + i))) * dead * wake;
      const list = z.coil[i];
      for (let j = 0; j < list.length; j++) list[j].color.setRGB(k, k * (1 + on * 0.25), k);
    }
    /* head glows (iris, side optic, aerial): the head's own mesh, not the rings and arcs inside it */
    if (z.eye) z.eye.color.setScalar((0.95 + 0.6 * c + rage * 0.15 - hit * 0.3) * dead * (0.25 + 0.75 * wake));
    if (z.pack) z.pack.color.setScalar((0.65 + 0.2 * Math.sin(t * 3.1) + 0.8 * c) * dead);

    const arcing = (c > 0.18 || lash > 0.3 || (rage && hash(Math.floor(t * 6)) > 0.75) || (die > 0.05 && die < 0.8)) && born >= 1;
    z.arcs.visible = arcing;
    if (arcing) {
      const f = Math.floor(t * 22);
      z.arcs.rotation.z = hash(f) * TAU;
      z.arcs.scale.setScalar(0.85 + hash(f + 5) * 0.3 + lash * 0.3);
    }
    const ball = c > 0.06 && die === 0;
    z.orb.visible = ball;
    if (ball) {
      z.orb.scale.setScalar(0.25 + 1.15 * c * c + 0.12 * Math.sin(t * 47) * c);
      z.orb.rotation.set(t * 5.3, t * 7.1, t * 3.7);
      z.orb.position.z = 0.4 + 0.1 * c;
    }

    /* ---- tier armour: bots.js poses 'armor' (0..1); s.tier does the same ---- */
    const armed = model.parts.armor.v > 0.5 || s.tier > 0;
    z.armor.visible = armed;
    for (let i = 0; i < 3; i++) z.guard[i].visible = armed;
  }
})();
