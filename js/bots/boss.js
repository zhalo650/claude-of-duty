'use strict';
/* Robot model 'bot:boss': THE JUNK KING. A hunched war machine on four crab legs: a furnace maw behind shutter doors (the weak
   point), a crushing claw on his right, a rotary cannon on his left, a small glaring head sunk between spiked shoulders, a crown of
   bent gold rebar, smoke stacks, chains and a torn banner. Robot space: y up, faces +Z, metres, FULL SIZE (no scaling needed).

   animate(model, s, dt) reads s = { t, move, turn, attack, charge, hit, spawn, rage, tier, dying, aim, mode, open?,
   search?, look?, climb? }. search > 0: the searchlight turns warm white (red when he has you); look (radians, + = towards his
   own left, +X) turns head and searchlight; climb 0..1 during 'enter' hauls him over a wall edge (1 = over: land and roar).
   mode: enter walk sweep slam charge dazed cannon stagger roar leave (contract 17.5).
   It keeps the hit spheres, the muzzle / eye / core anchors and the furnace's weak-point flag in step with the pose, and writes
   s.open (furnace open, 0..1) and s.steps (footfalls so far) back for the brain and the sound. */
(function () {
  const SS = window.SS;
  if (!SS || !SS.kit) return;
  const PI = Math.PI;

  /* ---------- hit spheres. `on` names the piece each one rides on; [lx, ly, lz] is its place in that piece ---------- */
  const HIT = [
    { on: 'torso', l: [0, 0.75, -0.25], r: 1.7 },
    { on: 'torso', l: [0, 0.08, 1.62], r: 0.82, core: true },
    { on: 'head', l: [0, 0.02, 0.26], r: 0.54, crit: true },
    { on: 'torso', l: [0, 0.95, -1.35], r: 1.4 },
    { on: 'torso', l: [-2.15, 1.95, 0.25], r: 1.0 },
    { on: 'torso', l: [2.15, 1.95, 0.25], r: 1.0 },
    { on: 'clawFore', l: [0.0, -1.0, 0.95], r: 0.9 },
    { on: 'gunFore', l: [0.0, -0.1, 1.1], r: 0.75 },
    { on: 'shin0', l: [0, -1.5, 0], r: 0.6 },
    { on: 'shin1', l: [0, -1.5, 0], r: 0.6 }
  ];

  /* legs: 0 front right (-X), 1 front left (+X), 2 rear right, 3 rear left. hip is torso-local, foot is on the floor */
  const LEGS = [
    { side: -1, hip: [-1.3, -0.35, 0.35], foot: [-2.85, 0.6], L1: 1.55, L2: 2.6, pole: [-0.8, 1, 0.15], ph: 0 },
    { side: 1, hip: [1.3, -0.35, 0.35], foot: [2.85, 0.6], L1: 1.55, L2: 2.6, pole: [0.8, 1, 0.15], ph: 0.5 },
    { side: -1, hip: [-1.15, -0.3, -1.1], foot: [-2.35, -2.45], L1: 1.65, L2: 2.6, pole: [-0.6, 1, -0.6], ph: 0.5 },
    { side: 1, hip: [1.15, -0.3, -1.1], foot: [2.35, -2.45], L1: 1.65, L2: 2.6, pole: [0.6, 1, -0.6], ph: 0 }
  ];
  const TORSO_Y = 2.6, STRIDE = 2.2, STANCE = 0.6;

  SS.kit.register('bot:boss', function (k, K) {
    k.own();
    /* every solid paint is a 'metal' one with its own surface, so each piece bakes into ONE mesh (plus one for its glow) */
    const iron = K.metal(0x23232b, { rough: 0.46, metal: 0.75, wear: 0.9 });
    const iron2 = K.metal(0x3c3a42, { rough: 0.55, metal: 0.7, wear: 0.9 });
    const rust = K.metal(0x7c3c1e, { rough: 0.84, metal: 0.25, wear: 0.6, grain: 1 });
    const orange = K.metal(0xa8481a, { rough: 0.72, metal: 0.28, wear: 1, grain: 3 });      /* old paint: only ever in chips */
    const scorch = K.metal(0x241c1b, { rough: 0.74, metal: 0.55, wear: 1, grain: 3 });
    const burnt = K.metal(0x55301f, { rough: 0.86, metal: 0.3, wear: 0.9, grain: 3 });
    const steel = K.metal(0x8d9099, { rough: 0.3, metal: 0.9 });
    const hazard = K.metal(0xc89612, { rough: 0.6, metal: 0.2, wear: 0.9, grain: 1 });
    const gold = K.metal(0xf0b429, { rough: 0.25, metal: 0.95, wear: 0.4 });
    const black = K.metal(0x0e0e12, { rough: 0.8, metal: 0.3, wear: 0 });
    const cloth = K.metal(0x5c1512, { rough: 0.95, metal: 0, wear: 0, grain: 1 });
    const bone = K.metal(0xb7ad98, { rough: 0.7, metal: 0.1, grain: 1 });
    const hot = K.glow(0xff6a10), white = K.glow(0xffd070), ember = K.glow(0xf23c06), eyeG = K.glow(0xff2a12), eyeC = K.glow(0xffb060);

    /* ---------- shapes ---------- */
    const V = (x, y, z) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);
    const M = (x, y, z, rx, ry, rz, sx, sy, sz) => new THREE.Matrix4().compose(V(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), V(sx || 1, sy || 1, sz || 1));
    /* a tapered round strut from a to b */
    function strut(kit, paint, a, b, r1, r2, seg) {
      const d = V(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
      const g = new THREE.CylinderGeometry(r2 === undefined ? r1 : r2, r1, len, Math.max(5, Math.round((seg || 10) * 0.66)));
      const m = new THREE.Matrix4().compose(V((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2),
        new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()), V(1, 1, 1));
      kit.add(g, paint, m);
    }
    /* a spike from a base, pointing along dir */
    function spike(kit, paint, base, dir, r, len, seg) {
      const d = V(dir[0], dir[1], dir[2]).normalize();
      strut(kit, paint, base, [base[0] + d.x * len, base[1] + d.y * len, base[2] + d.z * len], r, 0.008, seg || 6);
    }
    /* a curved armour plate: a cap of an ellipsoid, opening downward before rotation */
    function shell(kit, paint, sx, sy, sz, x, y, z, rx, ry, rz, th, seg) {
      kit.add(new THREE.SphereGeometry(1, Math.max(8, Math.round((seg || 16) * 0.66)), 4, 0, PI * 2, 0, th || 1.2), paint, M(x, y, z, rx, ry, rz, sx, sy, sz));
    }
    const link = (kit, paint, x, y, z, turn) => kit.add(new THREE.TorusGeometry(0.11, 0.038, 3, 5), paint, M(x, y, z, 0, turn, 0, 0.8, 1.25, 1));
    function chain(kit, x, y, z, n, hook) {
      for (let i = 0; i < n; i++) link(kit, i % 3 ? iron2 : steel, x, y - i * 0.19, z, i % 2 ? PI / 2 : 0.15);
      if (hook) {
        const yy = y - n * 0.19;
        kit.add(new THREE.TorusGeometry(0.2, 0.05, 5, 10, PI * 1.45), steel, M(x, yy - 0.12, z, 0, 0.4, -PI * 1.1));
        spike(kit, steel, [x + 0.16, yy - 0.16, z], [0.2, 1, 0], 0.05, 0.2);
      }
    }

    /* a cable or pipe: far fewer rings than the kit's sweep */
    const cable = (kit, paint, pts, r) => kit.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => V(q[0], q[1], q[2])), false, 'centripetal'), 7, r, 5, false), paint);
    const orb = (kit, paint, r, x, y, z, sx, sy, sz, w, h) => kit.add(new THREE.SphereGeometry(r, w || 10, h || 7), paint, M(x, y, z, 0, 0, 0, sx, sy, sz));
    const hoop = (kit, paint, r, th, x, y, z, rx, ry, rz, seg, sx, sy, sz) => kit.add(new THREE.TorusGeometry(r, th, 3, seg || 14), paint, M(x, y, z, rx, ry, rz, sx, sy, sz));

    /* ---------- shoulder armour: separate scorched plates lying on an ellipsoid (place), not one smooth dome ---------- */
    function mesh(kit, paint, pts, place) {                       /* pts: a flat list of triangles */
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      g.computeVertexNormals();
      kit.add(g, paint, place);
    }
    const on = (ph, th, r) => [Math.sin(th) * Math.sin(ph) * r, Math.cos(th) * r, Math.sin(th) * Math.cos(ph) * r];
    const tri = (out, a, b, c) => out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    const quad = (out, a, b, c, d) => { tri(out, a, b, c); tri(out, a, c, d); };      /* a top left, b bottom left, c bottom right */
    /* one plate from ph0 to ph1 and th0 (up) to th1 (down), with a turned lip along its lower edge that catches the light */
    function lame(kit, paint, place, ph0, ph1, th0, th1, r) {
      const out = [], n = 3;
      for (let i = 0; i < n; i++) {
        const a = ph0 + (ph1 - ph0) * i / n, b = ph0 + (ph1 - ph0) * (i + 1) / n, mid = (th0 + th1) / 2;
        if (th0 < 0.01) { tri(out, on(0, 0, r), on(a, mid, r), on(b, mid, r)); } else quad(out, on(a, th0, r), on(a, mid, r), on(b, mid, r), on(b, th0, r));
        quad(out, on(a, mid, r), on(a, th1, r + 0.02), on(b, th1, r + 0.02), on(b, mid, r));
        quad(out, on(a, th1, r + 0.02), on(a, th1 + 0.02, r - 0.07), on(b, th1 + 0.02, r - 0.07), on(b, th1, r + 0.02));
      }
      mesh(kit, paint, out, place);
    }
    /* a ragged flake of the old orange paint left on a plate */
    function chip(kit, paint, place, ph, th, size, r, seed) {
      const out = [], n = 7, at = (i) => {
        const a = i / n * PI * 2, q = size * (0.55 + 0.45 * Math.abs(Math.sin(seed * 7.3 + i * 2.7)));
        return on(ph + Math.sin(a) * q * 1.25 / Math.max(0.35, Math.sin(th)), th + Math.cos(a) * q * 0.7, r);
      };
      for (let i = 0; i < n; i++) tri(out, on(ph, th, r), at(i), at(i + 1));
      mesh(kit, paint, out, place);
    }
    function pauldron(kit, s, big, sx, sy, sz) {
      const place = M(sx, sy - 0.18, sz, -0.12, 0, -s * 0.38, 1.04 * big, 0.95 * big, 1.1 * big);
      /* the crown plates, then two rows of lames, each overlapping the one above, with gaps between neighbours */
      for (let i = 0; i < 3; i++) lame(kit, [scorch, iron2, burnt][i], place, i * PI * 2 / 3 + 0.04, (i + 1) * PI * 2 / 3 - 0.04, 0, 0.5 + (i % 2) * 0.05, 1.0 + (i === 1 ? 0.012 : 0));
      for (let row = 0; row < 2; row++) {
        const n = 5, th0 = row ? 0.88 : 0.44, th1 = row ? 1.36 : 0.95, r = row ? 1.075 : 1.035;
        for (let i = 0; i < n; i++) {
          const a = (i + row * 0.5) * PI * 2 / n + 0.2, k = (i * 3 + row * 2 + (s < 0 ? 1 : 0)) % 5;
          lame(kit, [burnt, scorch, iron2, rust, iron][k], place, a + 0.035, a + PI * 2 / n - 0.035, th0, th1 + ((i * 2 + row) % 3) * 0.04, r + (i % 2) * 0.014);
          for (let j = 0; j < 3; j++) {                             /* rivets above each lip */
            const q = on(a + 0.22 + j * 0.38, th1 - 0.11, r + 0.05);
            kit.add(new THREE.TetrahedronGeometry(0.07, 0), steel, new THREE.Matrix4().makeTranslation(q[0], q[1], q[2]).premultiply(place));
          }
        }
      }
      /* hazard chevrons on the front of the lower row */
      for (let i = -3; i <= 3; i++) {
        const out = [], a = i * 0.19, v = 0.11, w = 0.085, r = 1.115;
        quad(out, on(a - v, 1.0, r), on(a, 1.24, r), on(a + w, 1.24, r), on(a - v + w, 1.0, r));
        mesh(kit, i & 1 ? black : hazard, out, place);
      }
      /* what is left of the paint: ragged chips, well under a quarter of the whole */
      const flakes = s < 0 ? [[0.9, 0.72, 0.3], [-1.5, 0.7, 0.2], [2.5, 0.3, 0.24], [-0.55, 0.3, 0.17], [1.9, 1.13, 0.17]] : [[-0.9, 0.7, 0.24], [1.7, 0.68, 0.17], [3.4, 0.35, 0.18]];
      flakes.forEach((f, i) => chip(kit, orange, place, f[0], f[1], f[2], f[1] > 0.95 ? 1.12 : f[1] > 0.52 ? 1.078 : 1.042, i + (s < 0 ? 0 : 5)));
    }

    /* ================= torso (pivot at the hips) ================= */
    const torso = k.part('torso', 0, TORSO_Y, 0);
    /* inner frame: two humped masses and a belly */
    torso.add(new THREE.SphereGeometry(1, 12, 8), iron, M(0, 0.75, -0.3, -0.18, 0, 0, 1.75, 1.3, 1.6));
    torso.add(new THREE.SphereGeometry(1, 10, 7), iron, M(0, 0.95, -1.4, -0.3, 0, 0, 1.45, 1.25, 1.25));
    torso.add(new THREE.SphereGeometry(1, 10, 6), black, M(0, -0.3, -0.2, 0, 0, 0, 1.3, 0.72, 1.6));
    /* carapace: overlapping plates from the collar to the tail, mismatched */
    shell(torso, rust, 1.95, 1.2, 1.15, 0.04, 1.12, 0.1, 0.22, 0, 0.03, 1.15, 22);
    shell(torso, iron2, 1.84, 1.34, 1.1, -0.05, 1.2, -0.65, -0.12, 0, -0.04, 1.15, 22);
    shell(torso, rust, 1.62, 1.3, 1.05, 0.06, 1.22, -1.4, -0.5, 0.05, 0.05, 1.2, 20);
    shell(torso, iron2, 1.25, 1.05, 0.9, 0, 1.0, -2.1, -0.95, 0, 0, 1.2);
    shell(torso, burnt, 0.55, 0.3, 0.6, -0.95, 2.22, -0.55, -0.1, 0.3, 0.42, 1.3, 10);    /* a patch welded on */
    for (let i = -4; i <= 4; i++) {                                                         /* rivet studs along the plate edges */
      const a = i * 0.28;
      for (const q of [[1.9, 0.98, 0.92, 1.0], [1.78, 1.05, -0.12, 0.97]]) {
        torso.add(new THREE.TetrahedronGeometry(0.1, 0), steel, M(Math.sin(a) * q[0] * q[3], q[1] + Math.cos(a) * 0.72, q[2] + Math.cos(a) * 0.12));
      }
    }
    /* spine of broken blades down the back */
    for (let i = 0; i < 6; i++) spike(torso, i % 2 ? iron2 : black, [(i % 2 ? 0.09 : -0.09), 2.42 - i * i * 0.045, -0.1 - i * 0.47], [(i % 2 ? 0.2 : -0.2), 1, -0.35 - i * 0.14], 0.2 - i * 0.012, 1.0 - i * 0.07, 5);
    /* collar and brow hood over the head */
    shell(torso, iron, 1.15, 0.72, 0.85, 0, 1.45, 1.12, 0.62, 0, 0, 1.05);
    for (const s of [-1, 1]) {
      strut(torso, iron2, [s * 1.6, 0.75, 0.65], [s * 0.62, 0.62, 1.55], 0.26, 0.2);
      /* shoulder domes: the right one (claw) is bigger */
      const big = s < 0 ? 1.14 : 1.0, sx = s * 2.15, sy = 1.98, sz = 0.25;
      orb(torso, black, 0.66, sx, 1.68, 0.4);
      pauldron(torso, s, big, sx, sy, sz);
      shell(torso, iron, 1.13 * big, 0.55, 1.18 * big, sx + s * 0.12, sy - 0.25, sz, -0.1, 0, -s * 0.62, 1.25, 20);
      hoop(torso, iron, 1.0 * big, 0.07, sx + s * 0.07, sy - 0.1, sz, PI / 2 - 0.1, -s * 0.4, 0, 14, 1.03, 1.08, 1);
      for (let i = 0; i < 4; i++) {
        const zz = sz - 0.55 + i * 0.38;
        spike(torso, i % 2 ? steel : iron2, [sx + s * 0.32 * big, sy + 0.55 * big - Math.abs(i - 1.5) * 0.07, zz], [s * 0.62, 1, (i - 1.5) * 0.3], 0.17, (0.95 - Math.abs(i - 1) * 0.12) * big, 6);
      }
      /* hip mounts */
      torso.tubeX(iron2, 0.45, 0.45, 0.6, s * 1.22, -0.35, 0.35, 9);
      torso.tubeX(steel, 0.2, 0.2, 0.72, s * 1.24, -0.35, 0.35, 8);
      torso.tubeX(iron2, 0.45, 0.45, 0.6, s * 1.08, -0.3, -1.1, 9);
      torso.tubeX(steel, 0.2, 0.2, 0.72, s * 1.1, -0.3, -1.1, 8);
      /* cables from the hump into the shoulders */
      cable(torso, black, [[s * 0.5, 1.95, -0.9], [s * 1.25, 2.55, -0.55], [s * 1.95, 2.25, -0.55]], 0.1);
      cable(torso, rust, [[s * 0.9, 0.3, 1.0], [s * 1.75, 0.05, 0.75], [s * 2.0, 1.35, 0.5]], 0.085);
      /* ribs of scrap pipe on the flanks */
      for (let i = 0; i < 2; i++) cable(torso, iron2, [[s * 1.55, 0.9 - i * 0.2, 0.55 - i * 0.6], [s * 1.86, 0.25 - i * 0.1, 0.3 - i * 0.6], [s * 1.25, -0.5, 0.15 - i * 0.55]], 0.09);
    }
    /* smoke stacks, leaning, unequal */
    for (const q of [[-0.95, 1.55, -1.5, -1.3, 3.55, -2.15, 0.3], [-0.35, 1.8, -1.75, -0.45, 3.15, -2.45, 0.22], [1.05, 1.65, -1.4, 1.35, 3.0, -1.95, 0.26]]) {
      const a = [q[0], q[1], q[2]], b = [q[3], q[4], q[5]];
      strut(torso, iron2, a, b, q[6], q[6] * 0.85, 13);
      for (const f of [0.55, 0.97]) {
        const p = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
        const d = V(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
        strut(torso, f > 0.9 ? black : rust, p, [p[0] + d.x * 0.16, p[1] + d.y * 0.16, p[2] + d.z * 0.16], q[6] * 1.16, q[6] * 1.16, 12);
      }
    }
    /* the banner: a bent pole and torn red strips with a gold mark */
    strut(torso, iron, [0.75, 1.4, -1.75], [1.15, 4.0, -2.25], 0.075, 0.06, 7);
    strut(torso, iron, [0.45, 3.82, -2.2], [1.95, 3.92, -2.24], 0.055, 0.055, 6);
    for (let i = 0; i < 4; i++) {
      const x = 0.66 + i * 0.36, len = [1.45, 0.9, 1.7, 1.1][i];
      torso.slab(cloth, [[-0.17, 0], [0.17, 0], [0.17, -len * 0.8], [0.04, -len * 0.62], [-0.06, -len], [-0.17, -len * 0.7]], 0.03, x, 3.84, -2.24, 0, 0, PI / 2 + (i - 1.5) * 0.09, 0);
    }
    torso.add(new THREE.TorusGeometry(0.22, 0.05, 4, 10), gold, M(1.2, 3.35, -2.19));
    for (let i = -1; i <= 1; i++) spike(torso, gold, [1.2 + i * 0.17, 3.45, -2.19], [i * 0.3, 1, 0], 0.07, 0.32);

    /* ---------- the furnace maw: a deep black mouth, a hot lining, teeth ---------- */
    torso.tube(iron, 1.06, 1.2, 0.55, 0, 0.08, 1.33, 14);
    hoop(torso, iron2, 1.02, 0.16, 0, 0.08, 1.62, 0, 0, 0, 18, 1, 0.86, 1);
    torso.add(new THREE.CircleGeometry(0.96, 16), black, M(0, 0.08, 1.615, 0, 0, 0, 1, 0.84, 1));
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * PI * 2 + 0.11, x = Math.sin(a), y = Math.cos(a);
      spike(torso, i % 3 ? bone : steel, [x * 0.92, 0.08 + y * 0.8, 1.7], [-x, -y, 0.42], 0.09, 0.34 + (i % 3) * 0.06, 5);
    }
    for (let i = 0; i < 6; i++) torso.box(i % 2 ? hazard : black, 0.3, 0.17, 0.12, -0.75 + i * 0.3, -0.92, 1.45, 0.5, 0, 0);
    const core = torso.part('core', 0, 0.08, 1.66);
    core.add(new THREE.CircleGeometry(0.8, 16), ember, M(0, 0, -0.02, 0, 0, 0, 1, 0.82, 1));
    core.add(new THREE.SphereGeometry(0.46, 11, 8), hot, M(0, -0.05, -0.12, 0, 0, 0, 1.2, 0.95, 0.7));
    core.add(new THREE.SphereGeometry(0.22, 8, 6), white, M(0, 0, 0.14, 0, 0, 0, 1.15, 0.9, 0.7));
    for (let i = 0; i < 9; i++) {
      const a = i * 2.399, r = 0.33 + (i % 3) * 0.15;
      core.add(new THREE.OctahedronGeometry(0.1 + (i % 2) * 0.05, 0), i % 3 ? hot : white, M(Math.sin(a) * r, Math.cos(a) * r * 0.75, 0.04, a, a * 2, 0));
    }

    /* the doors over the maw are a ribcage: heavy curved ribs hooked at the tips, so the fire shows between them even shut */
    const doors = {};
    for (const sd of [-1, 1]) {
      const d = torso.part(sd < 0 ? 'doorR' : 'doorL', sd * 1.08, 0.08, 1.78);
      for (let i = 0; i < 4; i++) {
        const y = 0.66 - i * 0.43, reach = [0.82, 1.04, 1.02, 0.78][i], bow = [0.3, 0.42, 0.4, 0.26][i], sag = (y > 0 ? -0.1 : 0.1);
        const pts = [[0, y * 0.9, -0.08], [-sd * reach * 0.45, y + sag * 0.3, bow], [-sd * reach * 0.82, y + sag * 0.8, bow * 0.92], [-sd * reach, y + sag * 2.1, bow * 0.55]];
        for (let j = 0; j < 3; j++) {
          strut(d, i % 2 ? iron : iron2, pts[j], pts[j + 1], 0.115 - j * 0.026, j === 2 ? 0.012 : 0.115 - (j + 1) * 0.026, 7);
          if (j < 2) d.add(new THREE.OctahedronGeometry(0.11 - j * 0.02, 0), iron2, M(pts[j + 1][0], pts[j + 1][1], pts[j + 1][2]));
        }
      }
      d.tubeY(steel, 0.13, 0.13, 1.5, 0, 0, -0.04, 7);
      doors[sd] = d;
    }

    /* ---------- the head: small, low, glaring ---------- */
    const head = torso.part('head', 0, 1.22, 1.68);
    head.node.scale.setScalar(1.24);
    orb(head, iron2, 0.47, 0, 0.02, 0.1, 1.08, 0.88, 1.05, 12, 8);
    shell(head, iron, 0.56, 0.42, 0.62, 0, 0.11, 0.18, 0.3, 0, 0, 1.25, 16);               /* helmet */
    head.rbox(iron, 0.6, 0.14, 0.34, 0.05, -0.24, 0.17, 0.47, 0.22, 0.12, 0.3, 1);          /* a heavy scowling brow */
    head.rbox(iron, 0.6, 0.14, 0.34, 0.05, 0.24, 0.17, 0.47, 0.22, -0.12, -0.3, 1);
    head.rbox(black, 0.82, 0.24, 0.16, 0.05, 0, 0.0, 0.47, 0, 0, 0, 1);                     /* the visor slot */
    head.slab(rust, [[-0.3, 0.02], [0.34, 0.06], [0.4, -0.06], [0.16, -0.26], [-0.2, -0.22]], 0.66, 0, -0.2, 0.22, 0.05);   /* jaw */
    for (let i = -3; i <= 3; i++) spike(head, bone, [i * 0.085, -0.2, 0.6 - Math.abs(i) * 0.025], [i * 0.05, 1, 0.12], 0.038, 0.14 + (i & 1) * 0.05, 4);
    for (const s of [-1, 1]) {
      head.tubeX(steel, 0.11, 0.11, 0.16, s * 0.52, -0.02, 0.1, 7);
      cable(head, black, [[s * 0.3, -0.25, 0.3], [s * 0.55, -0.45, 0.05], [s * 0.5, -0.6, -0.4]], 0.06);
    }
    /* the crown: a gold band and bent rebar points */
    head.add(new THREE.CylinderGeometry(0.4, 0.46, 0.16, 12, 1, true), gold, M(0, 0.48, 0.08, -0.12, 0, 0.07));
    hoop(head, gold, 0.46, 0.045, 0, 0.42, 0.09, PI / 2 - 0.12, -0.07, 0, 14);
    hoop(head, gold, 0.4, 0.035, 0.01, 0.57, 0.07, PI / 2 - 0.12, -0.07, 0, 14);
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * PI * 2, x = Math.sin(a) * 0.41, z = 0.08 + Math.cos(a) * 0.41, len = i === 0 ? 0.85 : 0.42 + ((i * 3) % 4) * 0.13;
      const mid = [x * 1.3, 0.56 + len * 0.55, z + Math.cos(a) * 0.1], tip = [x * (1.22 + (i % 3) * 0.25), 0.56 + len, z + Math.cos(a) * 0.2 - (i % 2) * 0.12];
      strut(head, gold, [x, 0.52, z], mid, 0.055, 0.045, 6);
      strut(head, gold, mid, tip, 0.045, 0.006, 6);
    }
    const lamp = head.part('lamp', 0, 0, 0.56);
    for (const s of [-1, 1]) {
      lamp.add(new THREE.SphereGeometry(0.135, 9, 6), eyeG, M(s * 0.19, 0.0 + (s > 0 ? 0.008 : 0), 0, 0, 0, -s * 0.3, s < 0 ? 1.55 : 1.25, 0.72, 0.6));
      lamp.add(new THREE.SphereGeometry(0.055, 6, 4), eyeC, M(s * 0.17, -0.004, 0.07));
    }

    /* ---------- chains hanging from the collar and belly (they swing) ---------- */
    const chains = torso.part('chains', 0, 0.9, 1.5);
    chain(chains, -1.38, 0, 0.14, 7, true);
    chain(chains, 1.3, 0.05, 0.16, 5, true);
    chain(chains, -0.55, -1.75, 0.0, 4, false);
    chain(chains, 0.68, -1.7, 0.0, 3, true);

    /* ---------- extra spikes and hot seams: grow with rage and each rebuild ---------- */
    const spikes = torso.part('spikes', 0, 0, 0);
    for (const s of [-1, 1]) {
      spike(spikes, steel, [s * 2.9, 2.2, 0.2], [s, 0.45, 0.1], 0.19, 1.05, 6);
      spike(spikes, rust, [s * 2.45, 2.75, -0.35], [s * 0.45, 1, -0.45], 0.2, 1.15, 6);
      spike(spikes, steel, [s * 1.1, 2.3, -0.8], [s * 0.55, 1, -0.2], 0.16, 1.0, 6);
      spike(spikes, iron2, [s * 1.55, 1.5, -1.6], [s * 0.8, 0.6, -0.8], 0.17, 0.95, 6);
      for (let i = 0; i < 3; i++) spikes.box(hot, 0.07, 0.34, 0.07, s * (0.72 + i * 0.3), 2.2 - i * 0.1, 0.34 - i * 0.04, 0.5, 0, -s * (0.45 + i * 0.3));
    }

    /* ================= the claw arm (his right, -X) ================= */
    const claw = torso.part('claw', -2.2, 1.62, 0.4);
    orb(claw, black, 0.5, 0, 0, 0);
    strut(claw, iron2, [0, 0, 0], [-0.75, -1.35, 0.3], 0.36, 0.3, 14);
    shell(claw, rust, 0.56, 0.75, 0.56, -0.45, -0.68, 0.15, 0.2, 0, -0.55, 1.45, 14);
    strut(claw, steel, [0.2, -0.3, 0.38], [-0.55, -1.3, 0.62], 0.085, 0.085, 8);
    strut(claw, black, [0.2, -0.3, 0.38], [-0.14, -0.75, 0.49], 0.14, 0.14, 8);
    const clawFore = claw.part('clawFore', -0.75, -1.35, 0.3);
    clawFore.tubeX(steel, 0.3, 0.3, 0.85, 0, 0, 0, 14);
    strut(clawFore, iron, [0, 0, 0], [0.05, -0.95, 1.0], 0.42, 0.66, 16);
    strut(clawFore, hazard, [0.032, -0.6, 0.63], [0.038, -0.72, 0.76], 0.62, 0.65, 16);
    strut(clawFore, black, [0.028, -0.52, 0.55], [0.032, -0.6, 0.63], 0.6, 0.62, 16);
    strut(clawFore, iron2, [0.05, -0.92, 0.97], [0.06, -1.2, 1.28], 0.72, 0.62, 16);
    for (let i = 0; i < 5; i++) { const a = -1.9 + i * 0.95; spike(clawFore, steel, [0.05 + Math.sin(a) * 0.6, -0.82 + Math.cos(a) * 0.45, 0.88 + Math.cos(a) * 0.43], [Math.sin(a), Math.cos(a) * 0.72, Math.cos(a) * 0.68], 0.11, 0.42, 5); }
    strut(clawFore, steel, [-0.52, -0.25, -0.05], [-0.55, -1.0, 0.85], 0.075, 0.075, 8);
    chain(clawFore, -0.6, -0.55, 0.35, 5, false);
    /* fixed lower tine, curved */
    function tine(kit, pts, r) {
      for (let i = 0; i < pts.length - 1; i++) {
        const r1 = r * (1 - i / pts.length * 0.75), r2 = i === pts.length - 2 ? 0.02 : r * (1 - (i + 1) / pts.length * 0.75);
        strut(kit, i === pts.length - 2 ? steel : iron2, pts[i], pts[i + 1], r1, r2, 8);
        kit.add(new THREE.SphereGeometry(r1, 6, 4), iron2, M(pts[i][0], pts[i][1], pts[i][2]));
      }
    }
    for (const s of [-1, 1]) {
      const low = [[0.06 + s * 0.34, -1.3, 1.2], [0.06 + s * 0.56, -1.82, 1.6], [0.06 + s * 0.42, -1.93, 2.25], [0.06 + s * 0.12, -1.72, 2.72]];
      tine(clawFore, low, 0.26);
      for (let i = 1; i < 3; i++) spike(clawFore, bone, low[i], [-s * 0.6, 0.8, 0.2], 0.08, 0.34, 4);
    }
    const jaw = clawFore.part('jaw', 0.06, -1.0, 1.38);
    jaw.tubeX(steel, 0.2, 0.2, 0.9, 0, 0, 0, 12);
    const top = [[0, 0.05, 0], [0, 0.34, 0.62], [0, 0.12, 1.22], [0, -0.4, 1.55]];
    tine(jaw, top, 0.36);
    jaw.slab(orange, [[0.05, 0.3], [0.62, 0.66], [1.2, 0.45], [1.5, 0], [1.15, 0.22], [0.6, 0.36]], 0.34, 0, 0, 0, 0.05, 0, PI, 0);
    for (let i = 1; i < 4; i++) spike(jaw, bone, [0, top[i][1] - 0.14, top[i][2] - 0.14], [0, -1, 0.2], 0.085, 0.36, 4);

    /* ================= the cannon arm (his left, +X) ================= */
    const gun = torso.part('gun', 2.2, 1.62, 0.4);
    orb(gun, black, 0.46, 0, 0, 0);
    strut(gun, iron2, [0, 0, 0], [0.55, -1.1, 0.1], 0.32, 0.28, 14);
    shell(gun, iron, 0.48, 0.62, 0.48, 0.34, -0.55, 0.06, 0, 0, 0.5, 1.45, 14);
    const gunFore = gun.part('gunFore', 0.55, -1.1, 0.1);
    gunFore.tubeX(steel, 0.27, 0.27, 0.8, 0, 0, 0, 14);
    gunFore.tube(iron, 0.52, 0.52, 1.35, 0, -0.08, 0.55, 12);
    gunFore.tube(hazard, 0.55, 0.55, 0.2, 0, -0.08, 0.75, 12);
    gunFore.tube(black, 0.545, 0.545, 0.1, 0, -0.08, 0.91, 12);
    gunFore.tube(rust, 0.58, 0.46, 0.35, 0, -0.08, -0.2, 12);
    hoop(gunFore, iron2, 0.54, 0.07, 0, -0.08, 1.22);
    gunFore.tubeY(orange, 0.34, 0.34, 0.95, 0.02, 0.53, 0.35, 10, PI / 2);                  /* ammunition drum on top */
    gunFore.tube(iron2, 0.37, 0.37, 0.12, 0.02, 0.53, 0.82, 10);
    cable(gunFore, black, [[0.1, 0.55, -0.1], [0.55, 0.5, -0.45], [0.3, 0.05, -0.5]], 0.09);
    for (let i = 0; i < 7; i++) gunFore.box(steel, 0.1, 0.16, 0.08, 0.36 + Math.sin(i * 0.5) * 0.2, 0.45 - i * 0.12, 0.2, 0, 0, i * 0.3);
    const barrels = gunFore.part('barrels', 0, -0.08, 1.25);
    barrels.tube(iron2, 0.16, 0.16, 1.25, 0, 0, 0.5, 7);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * PI * 2, x = Math.sin(a) * 0.3, y = Math.cos(a) * 0.3;
      barrels.tube(steel, 0.11, 0.11, 1.3, x, y, 0.55, 7);
      barrels.tube(black, 0.145, 0.125, 0.2, x, y, 1.18, 8);
      barrels.add(new THREE.CircleGeometry(0.07, 8), hot, M(x, y, 1.29));
    }
    for (const z of [0.4, 1.0]) hoop(barrels, iron, 0.39, 0.06, 0, 0, z, 0, 0, 0, 12);

    /* ================= legs: a thigh and a shin each, hanging down -Y from their joints ================= */
    LEGS.forEach((L, i) => {
      const s = L.side, a = k.part('thigh' + i, s * 1.3, 2.3, 0), b = k.part('shin' + i, s * 2.6, 2.4, 0), A = L.L1, B = L.L2;
      orb(a, black, 0.36, 0, 0, 0, 1, 1, 1, 8, 6);
      strut(a, iron2, [0, 0, 0], [0, -A, 0], 0.32, 0.26, 12);
      shell(a, i < 2 ? rust : iron, 0.42, 0.8, 0.42, 0, -A * 0.55, 0.1, -0.35, 0, 0, 1.45, 12);
      strut(a, steel, [0, -0.15, -0.34], [0, -A * 0.92, -0.26], 0.085, 0.085, 7);
      b.tubeX(steel, 0.29, 0.29, 0.72, 0, 0, 0, 9);
      b.tubeX(black, 0.4, 0.4, 0.44, 0, 0, 0, 9);
      spike(b, steel, [0, 0.1, 0], [s * 0.35, 1, 0], 0.2, 0.75, 6);
      strut(b, iron, [0, 0, 0], [0, -B * 0.55, 0], 0.3, 0.42, 12);
      strut(b, iron2, [0, -B * 0.55, 0], [0, -B * 0.86, 0], 0.42, 0.22, 12);
      strut(b, hazard, [0, -B * 0.5, 0], [0, -B * 0.57, 0], 0.44, 0.45, 12);
      b.slab(i % 3 ? orange : rust, [[0.16, -0.2], [0.55, -0.55], [0.56, -1.35], [0.3, -1.75], [0.2, -1.2]], 0.5, 0, 0, 0, 0.07, 0, i < 2 ? 0 : PI, 0);
      spike(b, iron2, [s * 0.3, -0.9, 0], [s, 0.55, 0], 0.16, 0.65, 5);
      strut(b, steel, [-s * 0.3, -0.25, -0.2], [-s * 0.14, -B * 0.83, -0.12], 0.09, 0.09, 7);
      strut(b, steel, [0, -B * 0.84, 0], [0, -B + 0.24, 0], 0.17, 0.17, 10);
      strut(b, iron, [0, -B + 0.34, 0], [0, -B, 0], 0.3, 0.56, 12);
      hoop(b, black, 0.52, 0.07, 0, -B + 0.07, 0, PI / 2, 0, 0, 11);
      for (let j = 0; j < 4; j++) { const q = j * PI / 2 + PI / 4; spike(b, steel, [Math.sin(q) * 0.44, -B + 0.14, Math.cos(q) * 0.44], [Math.sin(q), -0.28, Math.cos(q)], 0.11, 0.4, 5); }
    });

    /* ---------- the searchlight and the glare of eyes and furnace: one additive mesh, shaped every frame by shine(). It uses the
       same plain vertex-coloured material kind as every other light, so it adds a draw call and no program ---------- */
    const beam = new THREE.Mesh(beamGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    beam.name = 'beam'; beam.userData.fx = true; beam.userData.own = true; beam.frustumCulled = false;
    k.node.add(beam);

    const parts = { torso: { kit: torso }, head: { kit: head }, doorR: { kit: doors[-1] }, doorL: { kit: doors[1] }, claw: { kit: claw },
      clawFore: { kit: clawFore }, jaw: { kit: jaw }, gun: { kit: gun }, gunFore: { kit: gunFore }, barrels: { kit: barrels },
      chains: { kit: chains }, spikes: { kit: spikes } };
    for (let i = 0; i < 4; i++) { parts['thigh' + i] = { node: k.node.getObjectByName('thigh' + i) }; parts['shin' + i] = { node: k.node.getObjectByName('shin' + i) }; }

    return {
      anchors: { muzzle: [2.75, 2.95, 3.1], eye: [0, 3.72, 2.1], core: [0, 2.68, 1.8] },
      parts,
      lights: { core: core, eye: lamp },
      animate,
      hit: HIT.map((h) => ({ x: h.l[0], y: TORSO_Y + h.l[1], z: h.l[2], r: h.r, crit: !!h.crit })),
      radius: 2.7,
      mid: 3.1,
      height: 6.4,
      fullSize: true
    };
  });

  /* =====================================================================================================================
     light: a soft cone from the head (rings x spokes) and two round glares (a centre and a rim each)
     ===================================================================================================================== */
  const RINGS = 6, SPOKES = 20, GLARE = 14, LONG = 25;
  const CONE_V = RINGS * (SPOKES + 1), BEAM_V = CONE_V + 2 * (GLARE + 2);
  function beamGeometry() {
    const g = new THREE.BufferGeometry(), idx = [], W1 = SPOKES + 1;
    for (let i = 0; i < RINGS - 1; i++) for (let j = 0; j < SPOKES; j++) {
      const a = i * W1 + j, b = a + W1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    for (let q = 0; q < 2; q++) { const c = CONE_V + q * (GLARE + 2); for (let j = 0; j < GLARE; j++) idx.push(c, c + 1 + j, c + 2 + j); }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BEAM_V * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(BEAM_V * 3), 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), LONG + 3);
    return g;
  }
  const smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  /* shape and colour the light for this frame: apex / mouth in model space, the camera brought into model space */
  function shine(model, st, s, head, torso, glow) {
    const beam = st.beam, cam = SS.world && SS.world.camera, C = st.cur;
    if (!beam) return;
    if (!cam) { beam.visible = false; return; }
    const tm = scratch(), group = model.group;
    group.updateWorldMatrix(true, false);
    cam.getWorldPosition(tm.x); group.worldToLocal(tm.x);
    const ex = tm.x.x, ey = tm.x.y, ez = tm.x.z;
    const pos = beam.geometry.attributes.position.array, col = beam.geometry.attributes.color.array;
    /* warm white while he looks for you, red once he has you */
    const w = clamp(C.search, 0, 1), cr = 1, cg = lerp(0.09, 0.8, w), cb = lerp(0.035, 0.48, w);
    const yaw = torso.rotation.y + head.rotation.y, pitch = lerp(-0.02, -0.14, w) + clamp(s.aim || 0, -0.6, 0.6) * 0.7;      /* on you it rides over your head; searching it rakes the floor */
    const sy = Math.sin(yaw), cy = Math.cos(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const fx = sy * cp, fy = sp, fz = cy * cp, ux = cy, uz = -sy;
    const vx = fy * uz, vy = fz * ux - fx * uz, vz = -fy * ux;
    inModel(model, head, 0, 0, 0.66, tm.a);
    const ax = tm.a.x, ay = tm.a.y, az = tm.a.z;
    let dx = ex - ax, dy = ey - ay, dz = ez - az, far = Math.hypot(dx, dy, dz) || 1;
    /* pointing at the camera it thins to a trace, so it never veils the view or his face */
    /* cycle 11 integration: a cone the eye stands in would be a see-through layer over the whole view, so it is gone within 10 m of
       him (whole again at 13) and whenever the camera is inside it; the glares on his eyes and furnace stay */
    const run = dx * fx + dy * fy + dz * fz, off = Math.sqrt(Math.max(0, far * far - run * run));
    const outside = run <= 0 || run > LONG ? 1 : smooth(1, 1.7, off / (0.22 + run * 0.135));
    const level = clamp(C.beam, 0, 1) * (1 - 0.72 * smooth(0.86, 0.99, (dx * fx + dy * fy + dz * fz) / far)) * (w > 0.5 ? 0.72 : 0.95)
      * smooth(10, 13, Math.hypot(ex, ez)) * outside;
    let v = 0;
    for (let i = 0; i < RINGS; i++) {
      const u = i / (RINGS - 1), d = LONG * u * u * 0.55 + LONG * u * 0.45, r = 0.22 + d * 0.135;
      const along = level * Math.pow(1 - u * 0.93, 0.7) * (i ? 1 : 0.7);
      for (let j = 0; j <= SPOKES; j++, v += 3) {
        const a = j / SPOKES * PI * 2, c = Math.cos(a), q = Math.sin(a);
        const nx = ux * c + vx * q, ny = vy * q, nz = uz * c + vz * q;
        const x = ax + fx * d + nx * r, y = ay + fy * d + ny * r, z = az + fz * d + nz * r;
        pos[v] = x; pos[v + 1] = y; pos[v + 2] = z;
        const px = ex - x, py = ey - y, pz = ez - z, l = Math.hypot(px, py, pz) || 1;
        /* brightest down its middle and gone at its edges, from any angle: a soft shaft, not a solid cone */
        const ahead = (px * fx + py * fy + pz * fz) / l, face = Math.max(0, (nx * px + ny * py + nz * pz) / l) / Math.max(0.3, Math.sqrt(Math.max(0, 1 - ahead * ahead)));
        const k = along * Math.min(1, face * (0.4 + 0.6 * face)) * clamp((l - 2) / 6, 0, 1);
        col[v] = cr * k; col[v + 1] = cg * k; col[v + 2] = cb * k;
      }
    }
    /* the glares: small and faint close up (his face stays readable), wide and strong across the yard */
    const reach = smooth(7, 36, far);
    /* the lamp turned straight on you: a thin flare across his eyes says the light is on without veiling his face */
    const onYou = clamp(C.beam, 0, 1) * smooth(0.9, 0.99, (dx * fx + dy * fy + dz * fz) / far);
    inModel(model, torso, 0, 0.08, 1.8, tm.h);
    for (let n = 0; n < 2; n++) {
      const eye = n === 0, c = eye ? tm.a : tm.h;
      let tx = ex - c.x, ty = ey - c.y, tz = ez - c.z; const l = Math.hypot(tx, ty, tz) || 1;
      tx /= l; ty /= l; tz /= l;
      const front = smooth(-0.15, 0.5, tx * sy + tz * cy);
      const k = front * (eye ? (0.28 + 0.85 * reach + 0.7 * onYou) * clamp(C.eye, 0, 1.2) : (0.08 + 0.72 * reach) * clamp(glow, 0, 1.3)) * (l > 2 ? 1 : 0);
      const r = eye ? 0.7 + 1.2 * reach + 1.0 * onYou : 1.0 + 1.3 * reach, off = eye ? 0.6 : 1.0;
      const gx = c.x + tx * off, gy = c.y + ty * off, gz = c.z + tz * off;
      let rx = tz, rz = -tx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
      const qx = ty * rz, qy = tz * rx - tx * rz, qz = -ty * rx;
      const R = eye ? cr : 1, G = eye ? cg * 1.2 + 0.22 * onYou : 0.36, B = eye ? cb : 0.06;
      pos[v] = gx; pos[v + 1] = gy; pos[v + 2] = gz; col[v] = R * k; col[v + 1] = G * k; col[v + 2] = B * k; v += 3;
      for (let j = 0; j <= GLARE; j++, v += 3) {
        const a = j / GLARE * PI * 2, co = Math.cos(a) * r, si = Math.sin(a) * r * (eye ? lerp(0.36, 0.13, onYou) : 0.9);              /* the eyes: a wide, flat flare */
        pos[v] = gx + rx * co + qx * si; pos[v + 1] = gy + qy * si; pos[v + 2] = gz + rz * co + qz * si;
        col[v] = col[v + 1] = col[v + 2] = 0;
      }
    }
    beam.geometry.attributes.position.needsUpdate = true;
    beam.geometry.attributes.color.needsUpdate = true;
    beam.visible = true;
  }

  /* soot and rust in the vertex colours of his metal, once, when the model is first made: no triangles, no textures */
  function weather(model) {
    const hash = (x, y, z) => { const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return v - Math.floor(v); };
    const noise = (x, y, z) => {
      const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
      let a = x - i, b = y - j, c = z - k; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c);
      const at = (p, q, r) => hash(i + p, j + q, k + r);
      return lerp(lerp(lerp(at(0, 0, 0), at(1, 0, 0), a), lerp(at(0, 1, 0), at(1, 1, 0), a), b),
                  lerp(lerp(at(0, 0, 1), at(1, 0, 1), a), lerp(at(0, 1, 1), at(1, 1, 1), a), b), c);
    };
    model.group.traverse((o) => {
      if (!o.isMesh || o.name !== 'baked:metal' || o.geometry.userData.weathered) return;
      o.geometry.userData.weathered = true;
      const p = o.geometry.attributes.position, c = o.geometry.attributes.color;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = c.getX(i), g = c.getY(i), b = c.getZ(i);
        if (r > 0.55 && g > 0.3 && b < 0.3) continue;                     /* the gold and the hazard paint stay legible */
        const soot = 1 - 0.5 * smooth(0.45, 0.82, noise(x * 1.7 + 3, y * 1.7, z * 1.7));
        const rusty = 0.75 * smooth(0.55, 0.85, noise(x * 2.9, y * 2.1 + 9, z * 2.9));
        c.setXYZ(i, lerp(r, 0.3, rusty) * soot, lerp(g, 0.11, rusty) * soot, lerp(b, 0.05, rusty) * soot);
      }
    });
  }
  const build = SS.kit.build;
  SS.kit.build = function (id) {
    const model = build.apply(this, arguments);
    if (model && id === 'bot:boss') weather(model);
    return model;
  };

  /* =====================================================================================================================
     animation: a target pose from the state, eased into the current pose; then the legs are solved to the floor
     ===================================================================================================================== */
  const CH = ['bx', 'by', 'bz', 'bp', 'br', 'byaw', 'hx', 'hy', 'hr', 'hd', 'hf', 'cx', 'cy', 'cz', 'ex', 'ey', 'jaw', 'gx', 'gy', 'gz', 'fx', 'door', 'eye', 'glow', 'spread', 'kneel', 'paw', 'reach', 'beam', 'search', 'look', 'hook', 'trail'];
  const blank = () => { const o = {}; for (let i = 0; i < CH.length; i++) o[CH[i]] = 0; return o; };
  const T = blank();
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const TMP = {};
  function scratch() {
    if (TMP.a) return TMP;
    TMP.a = new THREE.Vector3(); TMP.h = new THREE.Vector3(); TMP.f = new THREE.Vector3(); TMP.kn = new THREE.Vector3();
    TMP.p = new THREE.Vector3(); TMP.d = new THREE.Vector3(); TMP.x = new THREE.Vector3(); TMP.y = new THREE.Vector3(); TMP.z = new THREE.Vector3();
    TMP.m = new THREE.Matrix4();
    return TMP;
  }
  const rootOf = (model) => (model.group.parent && model.group.parent.isGroup ? model.group.parent : model.group);
  function init(model, s) {
    const root = rootOf(model), g = root.position;
    const n = {};
    for (const name in model.parts) n[name] = model.parts[name].node;
    const beam = model.group.getObjectByName('beam');
    if (beam) beam.geometry = beam.geometry.clone();          /* shaped every frame: each body needs its own */
    return {
      n, beam, landT: 0, since: 9, cur: blank(), px: g.x, pz: g.z, pyaw: root.rotation.y, travelled: false, phase: (s.t || 0) * 0.6, walk: clamp((s.move || 0) * 1.6, 0, 1),
      mode: null, mt: 0, atkMode: '', settle: 0, settleV: 0, strike: -1, peak: 0, strikeMode: '', lastAtk: 0, spin: 0, spinV: 0, puff: 0, stack: 0,
      swing: 0, swingV: 0, after: 0, steps: 0, first: true, down: [true, true, true, true]
    };
  }

  /* a two-bone leg: thigh from the hip H, shin to the foot F, the knee pushed toward `pole` */
  function solveLeg(thigh, shin, H, F, L1, L2, pole, side) {
    const t = scratch(), d = t.d.subVectors(F, H), len = d.length() || 0.001;
    const reach = clamp(len, Math.abs(L1 - L2) + 0.02, L1 + L2 - 0.02);
    d.multiplyScalar(1 / len);
    const a = (L1 * L1 - L2 * L2 + reach * reach) / (2 * reach), h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const p = t.p.set(pole[0], pole[1], pole[2]);
    p.addScaledVector(d, -p.dot(d)).normalize();
    const K = t.kn.copy(H).addScaledVector(d, a).addScaledVector(p, h);
    bone(thigh, H, K, side);
    bone(shin, K, F, side);
  }
  function bone(node, from, to, side) {
    const t = scratch(), y = t.y.subVectors(from, to).normalize();
    const z = t.z.set(0, 0, 1).addScaledVector(y, -y.z).normalize();
    const x = t.x.crossVectors(y, z);
    node.position.copy(from);
    node.quaternion.setFromRotationMatrix(t.m.makeBasis(x, y, z));
  }

  /* a point given in a piece's own space, in model space (the model group's own transform left out) */
  function inModel(model, node, x, y, z, out) {
    out.set(x, y, z);
    while (node && node !== model.group) { node.updateMatrix(); out.applyMatrix4(node.matrix); node = node.parent; }
    return out;
  }

  function pose(mode, s, a, st, W) {
    const t = st.mt, br = Math.sin((s.t || 0) * 1.7), atk = clamp(s.attack || 0, 0, 1), chg = clamp(s.charge || 0, 0, 1);
    const wind = ease(atk), aim = clamp(s.aim || 0, -0.6, 0.6), turn = clamp(s.turn || 0, -1, 1), ph = st.phase * PI * 2;
    for (let i = 0; i < CH.length; i++) T[CH[i]] = 0;
    /* the standing / walking base */
    T.by = br * 0.045 - W * 0.12;
    T.bp = 0.05 + br * 0.008 + W * 0.05;
    T.br = Math.sin(ph) * 0.06 * W - turn * 0.07;
    T.bx = Math.sin(ph) * 0.16 * W;
    T.byaw = turn * 0.12 + Math.sin(ph) * 0.05 * W;
    T.hx = -aim * 0.8 + 0.04; T.hy = turn * 0.55; T.hr = turn * -0.12;
    T.cx = Math.sin(ph) * 0.2 * W + br * 0.025; T.cz = -0.02; T.ex = br * 0.03 - Math.abs(Math.sin(ph)) * 0.1 * W;
    T.gx = -Math.sin(ph) * 0.14 * W - br * 0.02; T.jaw = 0.3 + br * 0.08;
    T.door = s.rage ? 0.22 : 0.0; T.eye = 1 + Math.abs(turn) * 0.8;    /* the eyes flare as he swings round onto you */ T.glow = s.rage ? 1.25 : 0.8;
    if (W < 0.1 && !atk && mode === 'walk' && s.look === undefined) T.hy += Math.sin((s.t || 0) * 0.55) * 0.4;      /* standing: he looks about for you */
    T.beam = 1; T.search = s.search > 0 ? 1 : 0; T.look = clamp(s.look || 0, -1.6, 1.6);

    if (mode === 'sweep') {
      /* the arm goes far back and out, high, the whole body winds up with it; the jaw gapes */
      T.byaw = -0.62 * wind; T.br = -0.1 * wind; T.by -= 0.25 * wind; T.bp = 0.05 - 0.14 * wind;
      T.cx = lerp(0, -0.55, wind); T.cy = -1.25 * wind; T.cz = -0.95 * wind; T.ex = -0.75 * wind; T.ey = -0.3 * wind; T.jaw = 1.0 * wind + 0.2;
      T.gx = -0.25 * wind; T.gz = 0.3 * wind; T.hy = 0.35 * wind + turn * 0.3; T.hx += 0.12 * wind; T.eye = 1 + wind * 0.9;
    } else if (mode === 'slam') {
      /* rears up on the hind legs with both arms over his head */
      T.bp = 0.05 - 0.62 * wind; T.by += 0.85 * wind; T.bz = -0.55 * wind;
      T.cx = -2.25 * wind; T.cz = -0.35 * wind; T.ex = -0.55 * wind; T.gx = -2.0 * wind; T.gz = 0.35 * wind; T.fx = -0.35 * wind;
      T.hx = 0.45 * wind - aim * 0.5; T.jaw = wind; T.door = Math.max(T.door, 0.35 * wind); T.reach = wind; T.eye = 1 + wind;
    } else if (mode === 'charge') {
      const run = atk >= 0.97 || (st.strikeMode === 'charge' && st.strike >= 0) || (W > 0.6 && atk < 0.2) ? 1 : 0;
      if (run) {
        T.bp = 0.42; T.by = -0.55; T.bz = 0.55; T.hx = -0.35; T.cx = -1.05; T.ex = -0.35; T.cz = -0.2; T.gx = 0.45; T.jaw = 0.8;
      } else {
        T.bp = 0.05 + 0.3 * wind; T.by -= 0.65 * wind; T.bz = -0.5 * wind; T.hx = 0.25 * wind - aim; T.hd = -0.15 * wind;
        T.cx = 0.5 * wind; T.cz = -0.3 * wind; T.gx = 0.45 * wind; T.gz = 0.2 * wind; T.paw = wind; T.spread = 0.35 * wind;
        T.byaw = Math.sin(t * 17) * 0.025 * wind;
      }
      T.eye = 1 + wind;
    } else if (mode === 'dazed') {
      T.bp = 0.3; T.by = -0.85; T.br = 0.1 + Math.sin(t * 2.2) * 0.05; T.spread = 0.5;
      T.beam = Math.sin(t * 19) > 0.4 ? 0.25 : 0; T.look = 0;
      T.hx = 0.45 + Math.sin(t * 2.6) * 0.14; T.hy = Math.sin(t * 1.7) * 0.6; T.hr = Math.sin(t * 2.1) * 0.35; T.hd = -0.2;
      T.cx = 0.05; T.cz = -0.25; T.ex = 0.3; T.gx = 0.3; T.gz = 0.25; T.jaw = 0.7; T.door = 1; T.eye = 0.35 + Math.sin(t * 23) * 0.2; T.glow = 1.5 + Math.sin(t * 6) * 0.25;
    } else if (mode === 'cannon') {
      T.bp = 0.0 - aim * 0.25; T.by -= 0.3; T.byaw = 0.2; T.spread = 0.5; T.br = 0.05;
      T.gx = -0.42; T.gy = -0.3; T.gz = 0.12; T.fx = 0.42 - aim + (1 - chg) * 0.05 - T.bp;
      T.cx = 0.35; T.cz = -0.4; T.ex = -0.2; T.hy = turn * 0.4 + 0.12; T.hr = 0.1; T.eye = 1 + chg * 0.8; T.jaw = 0.2;
    } else if (mode === 'stagger') {
      /* down on one knee: the front leg on the claw side folds, the head drops to where it can be shot, the doors hang open */
      const fall = ease(t / 0.45), pant = Math.sin(t * 3.4);
      T.beam = 0; T.look = 0;
      T.by = -1.2 * fall + pant * 0.05; T.br = 0.2 * fall; T.bp = 0.22 * fall + pant * 0.015; T.bz = 0.25 * fall; T.kneel = fall; T.spread = 0.35;
      T.hx = 0.4 + pant * 0.05; T.hd = -0.32; T.hf = 0.15; T.hr = 0.22; T.hy = turn * 0.2;
      T.cx = -0.35; T.cz = -0.25; T.ex = 0.1; T.jaw = 0.85; T.gx = 0.15; T.gz = 0.45; T.door = fall; T.eye = 0.55; T.glow = 1.55 + pant * 0.25;
    } else if (mode === 'roar') {
      const up = ease(t / 0.45), shake = Math.sin(t * 34) * up;
      T.bp = -0.3 * up; T.by += 0.35 * up; T.bz = -0.2 * up; T.br = shake * 0.02;
      T.cx = -0.7 * up; T.cz = -1.15 * up; T.ex = -0.8 * up; T.gx = -0.6 * up; T.gz = 1.0 * up; T.fx = -0.4 * up;
      T.hx = -0.4 * up + shake * 0.04; T.hf = 0.2 * up; T.jaw = up; T.door = 0.95 * up; T.eye = 1 + up; T.glow = 1.5 * up + 0.5; T.spread = 0.45 * up;
    } else if (mode === 'enter' && s.climb !== undefined) {
      const c = clamp(s.climb, 0, 1), now = s.t || 0;
      if (c < 1) {
        /* over the wall: both arms thrown up and hooked on the edge, then the body hauled up past them and tipped over */
        const pull = ease((c - 0.18) / 0.45), over = ease((c - 0.6) / 0.4), heave = Math.sin(now * 9) * (1 - over);
        T.bp = lerp(lerp(-0.45, 0.42, pull), 0.1, over); T.by = lerp(lerp(-0.7, 0.55, pull), 0.15, over) + heave * 0.05; T.bz = lerp(-0.45, 0.4, pull);
        T.br = heave * 0.07;
        T.cx = lerp(lerp(-1.75, -0.5, pull), -0.9, over) + heave * 0.12; T.cz = -0.3; T.ex = lerp(lerp(-0.25, -0.75, pull), -0.2, over);
        T.gx = lerp(lerp(-1.6, -0.35, pull), -0.8, over) - heave * 0.12; T.gz = 0.3;
        T.hook = ease(c / 0.3) * (1 - over); T.trail = 1 - ease((c - 0.45) / 0.5);
        T.hx = -T.bp * 0.75 + 0.1; T.jaw = 0.55 + 0.35 * pull; T.door = 0.3; T.eye = 1.5; T.glow = 1.3; T.spread = 0.45;
        T.beam = c > 0.05 ? 1 : 0;
      } else {
        /* down off the wall: the legs take it, then up to full height to roar */
        const low = 1 - ease(st.landT / 0.55), up = ease((st.landT - 0.3) / 0.45);
        T.by = -1.1 * low + 0.35 * up; T.bp = 0.35 * low - 0.3 * up; T.spread = 0.6 * low + 0.4 * up; T.hx = 0.2 * low - 0.4 * up;
        T.cx = -0.6 * low - 0.7 * up; T.cz = -1.1 * up; T.ex = -0.8 * up; T.gx = -0.5 * low - 0.6 * up; T.gz = 1.0 * up;
        T.jaw = up; T.door = 0.9 * up; T.eye = 1.3 + 0.7 * up; T.glow = 1 + 0.6 * up; T.br = Math.sin(now * 34) * 0.02 * up;
      }
    } else if (mode === 'enter') {
      /* comes through low, shoulder first, then heaves himself up to full height and roars */
      const k = Math.min(clamp(t / 1.6, 0, 1), s.spawn === undefined ? 1 : s.spawn);
      const low = 1 - ease((k - 0.35) / 0.4), up = ease((k - 0.62) / 0.3);
      T.by = -1.35 * low + 0.35 * up; T.bp = 0.5 * low - 0.3 * up; T.spread = 0.5 * low + 0.4 * up; T.hx = 0.35 * low - 0.4 * up;
      T.cx = -1.2 * low - 0.7 * up; T.cz = -1.1 * up; T.ex = -0.5 * low - 0.8 * up; T.gx = 0.5 * low - 0.6 * up; T.gz = 1.0 * up;
      T.jaw = up; T.door = 0.9 * up; T.eye = 1 + up; T.glow = 0.6 + up; T.br = Math.sin(t * 34) * 0.02 * up;
    } else if (mode === 'leave') {
      T.beam = 0.3; T.hy *= 0.3; T.hx = 0.2; T.bp = 0.12; T.eye = 0.6; T.glow = 0.55; T.cx += 0.1;
    }
    /* the blow itself: a fast snap that lands, holds and draws back, whatever the mode has moved on to */
    if (st.strike >= 0) {
      const u = st.strike, k = u < 0.14 ? ease(u / 0.14) : 1 - ease((u - 0.55) / 0.55);
      if (st.strikeMode === 'sweep') {
        T.byaw = lerp(T.byaw, 0.6, k); T.cy = lerp(T.cy, 1.0, k); T.cx = lerp(T.cx, -0.5, k); T.cz = lerp(T.cz, -0.1, k);
        T.ex = lerp(T.ex, -0.12, k); T.ey = lerp(T.ey, 0.4, k); T.jaw = lerp(T.jaw, 0.0, k); T.bp = lerp(T.bp, 0.28, k); T.bz = lerp(T.bz, 0.35, k); T.br = lerp(T.br, 0.19, k);
        T.by = lerp(T.by, -0.62, k); T.spread = lerp(T.spread, 0.5, k);      /* the whole body drops into it: the claw passes at your height */
      } else if (st.strikeMode === 'slam') {
        T.bp = lerp(T.bp, 0.4, k); T.by = lerp(T.by, -0.95, k); T.bz = lerp(T.bz, 0.45, k); T.cx = lerp(T.cx, -0.62, k); T.cz = lerp(T.cz, -0.05, k);
        T.ex = lerp(T.ex, -0.15, k); T.gx = lerp(T.gx, -0.35, k); T.gz = lerp(T.gz, 0.1, k); T.fx = lerp(T.fx, 0.1, k); T.hx = lerp(T.hx, 0.1, k); T.reach = lerp(T.reach, 0, k); T.spread = lerp(T.spread, 0.6, k);
      }
    }
    if (s.hit > 0) { const h = s.hit * s.hit; T.bp -= 0.08 * h; T.bz -= 0.15 * h; T.hx -= 0.2 * h; T.br += Math.sin((s.t || 0) * 50) * 0.02 * h; }
  }

  function animate(model, s, dt) {
    const tm = scratch();
    let st = model.jk;
    if (!st) st = model.jk = init(model, s);
    dt = clamp(dt || 1 / 60, 0, 0.05);
    const n = st.n, dying = clamp(s.dying || 0, 0, 1), rage = !!s.rage;
    const speed = rage ? 1.3 : 1;

    /* mode clock */
    const mode = s.mode || (s.attack > 0 ? 'sweep' : s.charge > 0 ? 'cannon' : s.spawn < 1 ? 'enter' : 'walk');
    if (mode !== st.mode) { st.mode = mode; st.mt = 0; if (mode === 'stagger' || mode === 'dazed') st.strike = -1; }
    st.mt += dt;
    st.landT = mode === 'enter' && s.climb >= 1 ? st.landT + dt : 0;

    /* a blow: attack reaches 1, or drops away after having been nearly there */
    const atk = clamp(s.attack || 0, 0, 1);
    if (atk > st.peak) st.peak = atk;
    if ((mode === 'sweep' || mode === 'slam' || mode === 'charge') && atk > 0.05) st.atkMode = mode;
    if (st.atkMode && st.strike < 0 && st.peak > 0.9 && (atk >= 0.995 || atk < st.lastAtk - 0.15) && mode !== 'stagger' && mode !== 'dazed') {
      st.strike = 0; st.strikeMode = st.atkMode; st.atkMode = ''; st.peak = -1;          /* one blow per wind-up */
    }
    if (atk < 0.05 && (st.peak < 0 || st.strike < 0)) st.peak = 0;
    st.lastAtk = atk;
    let landed = false;
    if (st.strike >= 0) {
      const before = st.strike;
      st.strike += dt * speed;
      if (before < 0.14 && st.strike >= 0.14) landed = true;
      if (st.strike > 1.1) { st.after = st.strikeMode === 'charge' ? 0 : 2.2; st.strike = -1; st.strikeMode = ''; }
    }
    if (landed && st.strikeMode === 'slam') st.settleV += 5;
    if (st.after > 0) st.after -= dt;

    /* the gait is driven by the ground actually covered, so the planted feet stay where they are */
    /* (the game places and turns the group that HOLDS the model; the model's own group stays at the origin) */
    const root = rootOf(model), g = root.position, yaw = root.rotation.y;
    const mx = g.x - st.px, mz = g.z - st.pz, dyaw = Math.atan2(Math.sin(yaw - st.pyaw), Math.cos(yaw - st.pyaw));
    st.px = g.x; st.pz = g.z; st.pyaw = yaw;
    let went = mx * Math.sin(yaw) + mz * Math.cos(yaw);
    let dist = Math.hypot(mx, mz);
    if (dist > 2) { dist = 0; went = 0; }                     /* placed somewhere else, not walked */
    if (dist > 0.0005) st.travelled = true;
    if (went < -0.3 * dist) dist = -dist;
    dist += Math.abs(dyaw) * 2.2;                             /* turning on the spot: he steps round */
    let want = clamp((s.move || 0) * 1.6, 0, 1);
    if (st.travelled) want = clamp(Math.abs(dist) / dt / 0.8, 0, 1); else dist = (s.move || 0) * 2.6 * dt;
    if (mode === 'stagger' || mode === 'dazed' || dying > 0) want = 0;
    st.walk += (want - st.walk) * Math.min(1, dt * 5);
    const W = st.walk;
    if (W > 0.03) st.phase = (st.phase + dist * STANCE / STRIDE + 100) % 1;

    /* target pose, eased */
    pose(mode, s, atk, st, W);
    if (dying > 0) {
      const d = ease(dying / 0.55), e = ease((dying - 0.3) / 0.5), jit = Math.sin((s.t || 0) * 41 + dying * 90) * (1 - dying);
      T.by = lerp(T.by, -1.75, d); T.bp = lerp(T.bp, 0.35, d) + jit * 0.06; T.br = lerp(T.br, -0.24, e) + jit * 0.05; T.spread = 0.9 * d;
      T.hx = 0.2 + 0.3 * e; T.hr = 0.8 * e; T.hd = -0.15 * e; T.hf = 0.3 * e;
      T.cx = lerp(T.cx, -0.5, d); T.cz = lerp(T.cz, -0.7, e); T.ex = lerp(T.ex, 0.4, d); T.gx = lerp(T.gx, -0.3, d); T.fx = 0.1 * d; T.gz = lerp(T.gz, 0.6, e);
      T.beam = 0; T.look = 0; T.jaw = 1; T.door = 1; T.eye = Math.max(0, 1 - dying * 1.3) * (jit > -0.2 ? 1 : 0.2); T.glow = dying < 0.45 ? 1.4 + jit * 0.8 : Math.max(0.08, 1.4 * (1 - (dying - 0.45) * 2));
    }
    const C = st.cur;
    const striking = st.strike >= 0 && st.strike < 0.2;
    const rate = st.first ? 1e4 : (striking ? 28 : mode === 'stagger' ? 9 : mode === 'walk' || mode === 'leave' ? 6 : 10) * speed;
    st.first = false;
    const k = 1 - Math.exp(-rate * dt);
    for (let i = 0; i < CH.length; i++) { const c = CH[i]; C[c] += (T[c] - C[c]) * k; }

    /* weight: every footfall drops the body, which settles on a spring */
    st.settleV += (-st.settle * 130 - st.settleV * 13) * dt;
    st.settle += st.settleV * dt;
    /* chains and banner-weight lag behind */
    st.swingV += (-st.swing * 14 - st.swingV * 1.3 + st.settleV * 1.6 + dyaw * 14) * dt;
    st.swing = clamp(st.swing + st.swingV * dt, -0.6, 0.6);

    /* ---- body ---- */
    const torso = n.torso, drop = clamp(st.settle * 0.8, -0.12, 0.34);
    torso.position.set(C.bx, TORSO_Y + C.by - drop, C.bz);
    torso.rotation.set(C.bp + clamp(st.settle * 0.12, -0.03, 0.06), C.byaw + C.look * 0.3, C.br);
    n.head.position.set(0, 1.22 + C.hd - clamp(st.settle * 0.2, -0.04, 0.09), 1.68 + C.hf);
    n.head.rotation.set(C.hx, C.hy + C.look * 0.7, C.hr);
    n.claw.rotation.set(C.cx + st.settle * 0.05, C.cy, C.cz);
    n.clawFore.rotation.set(C.ex, C.ey, 0);
    n.jaw.rotation.x = -C.jaw * 0.75;
    n.gun.rotation.set(C.gx + st.settle * 0.04, C.gy, C.gz);
    n.gunFore.rotation.set(C.fx, 0, 0);
    st.spinV += ((mode === 'cannon' && dying === 0 ? 4 + (s.charge || 0) * 26 : 0) - st.spinV) * Math.min(1, dt * 3);
    st.spin += st.spinV * dt;
    n.barrels.rotation.z = st.spin;
    n.doorR.rotation.y = -C.door * 1.9;
    n.doorL.rotation.y = C.door * 1.9;
    n.chains.rotation.set(st.swing * 0.8 - C.bp * 0.75, 0, -C.br * 0.8 + Math.sin((s.t || 0) * 1.9) * 0.025 + st.swing * 0.3);
    const tier = (s.tier || 0) + (rage ? 1 : 0);
    n.spikes.visible = tier > 0;
    n.spikes.scale.set(tier > 1 ? 1 : 0.9, tier > 1 ? 1 : 0.92, 1);

    /* dying: the arms tear off and drop, then the head goes */
    const off1 = ease((dying - 0.35) / 0.3), off2 = ease((dying - 0.55) / 0.3), off3 = ease((dying - 0.72) / 0.28);
    n.claw.position.set(-2.2 - off1 * 0.7, 1.62 - off1 * 1.25, 0.4 + off1 * 0.3);
    n.gun.position.set(2.2 + off2 * 0.65, 1.62 - off2 * 0.2, 0.4 - off2 * 0.2);
    n.claw.rotation.z -= off1 * 0.55; n.gun.rotation.z += off2 * 0.7;
    n.head.position.y -= off3 * 0.1; n.head.position.z += off3 * 0.75; n.head.rotation.z += off3 * 0.9;

    /* ---- legs ---- */
    torso.updateMatrix();
    let steps = 0;
    for (let i = 0; i < 4; i++) {
      const L = LEGS[i];
      const H = tm.h.set(L.hip[0], L.hip[1], L.hip[2]).applyMatrix4(torso.matrix);
      const F = tm.f.set(L.foot[0] * (1 + C.spread * 0.16), 0, L.foot[1] * (1 + C.spread * 0.1));
      let fy = 0, down = true;
      if (W > 0.03) {
        const u = (st.phase + L.ph) % 1;
        if (u < STANCE) F.z += (STRIDE / 2 - STRIDE * u / STANCE) * W;
        else {
          const v = (u - STANCE) / (1 - STANCE);
          F.z += (-STRIDE / 2 + STRIDE * ease(v)) * W;
          fy = Math.pow(Math.sin(PI * v), 0.75) * 0.85 * W;
          down = v > 0.92;
        }
      }
      if (i === 0) {
        if (C.kneel > 0.001) { F.x = lerp(F.x, -3.0, C.kneel); F.z = lerp(F.z, -0.55, C.kneel); }
        if (C.paw > 0.001) { const u = (st.mt * 1.9) % 1; F.z += Math.cos(u * PI * 2) * 0.55 * C.paw; fy += Math.max(0, Math.sin(u * PI * 2)) * 0.5 * C.paw; }
      }
      /* rearing up: the front feet leave the ground */
      if (i < 2 && C.reach > 0.001) { fy += 1.35 * C.reach; F.z += 0.6 * C.reach; F.x *= 1 - 0.08 * C.reach; }
      /* over the wall: the front feet come up and hook the edge, the hind feet hang and scrabble behind */
      if (i < 2) { if (C.hook > 0.001) { fy += (1.7 + Math.sin((s.t || 0) * 11 + i * 2.6) * 0.22) * C.hook; F.z += 0.85 * C.hook; F.x *= 1 - 0.1 * C.hook; } }
      else if (C.trail > 0.001) { fy += (Math.sin((s.t || 0) * 13 + i * 3) * 0.35 - 0.15) * C.trail; F.z += (0.25 + Math.cos((s.t || 0) * 13 + i * 3) * 0.2) * C.trail; }
      F.y = fy + 0.02;
      if (down && !st.down[i] && W > 0.35) steps++;
      st.down[i] = down;
      if (i === 0 && C.kneel > 0.5) {          /* the knee itself goes to the floor */
        const pole = tm.a.set(L.pole[0] * 0.6, lerp(1, -0.35, C.kneel), lerp(0.15, 1, C.kneel));
        TMP_POLE[0] = pole.x; TMP_POLE[1] = pole.y; TMP_POLE[2] = pole.z;
        solveLeg(n[THIGH[i]], n[SHIN[i]], H, F, L.L1, L.L2, TMP_POLE, L.side);
      } else solveLeg(n[THIGH[i]], n[SHIN[i]], H, F, L.L1, L.L2, L.pole, L.side);
    }
    if (steps) st.settleV += 2.6 * Math.min(2, steps) * (rage ? 1.15 : 1);
    /* the brain thuds, shakes and kicks dust for each count: a heavy walk, not a patter */
    st.since += dt;
    if (steps && st.since > 0.55) { st.steps += steps; st.since = 0; }
    s.steps = st.steps;

    /* ---- lights: the furnace, the eyes ---- */
    let open = clamp((C.door - 0.3) / 0.5, 0, 1);
    if (mode === 'stagger' || mode === 'dazed') open = st.mt > 0.15 ? 1 : 0;
    else if (st.after > 0) open = Math.max(open, 1);             /* after a big blow the furnace gapes for a breath */
    if (s.open !== undefined && s.openBy === 'brain') open = s.open; else s.open = open;
    if (st.after > 0 && dying === 0) { n.doorR.rotation.y = -Math.max(C.door, 0.75) * 1.9; n.doorL.rotation.y = Math.max(C.door, 0.75) * 1.9; }
    const flick = 1 + Math.sin((s.t || 0) * 13) * 0.07 + Math.sin((s.t || 0) * 31) * 0.05;
    const coreK = clamp((Math.max(C.glow, dying > 0 ? 0 : 0.8) * 1.2 + open * 0.25) * flick, 0, 1.9);
    SS.kit.light(model, 'core', coreK);
    SS.kit.light(model, 'eye', clamp(C.eye * (rage ? 1.35 : 1), 0, 2.2));

    shine(model, st, s, n.head, torso, coreK);

    /* ---- smoke from the stacks and steam from the open furnace (only where the game's effects exist) ---- */
    const F2 = SS.fx;
    if (F2 && F2.smoke && dying < 0.8 && model.group.parent && (st.puff -= dt) <= 0) {
      st.puff = mode === 'stagger' || mode === 'dazed' ? 0.16 : rage || W > 0.4 ? 0.3 : 0.6;
      const c = Math.cos(yaw), si = Math.sin(yaw), sc = model.group.scale.x;
      const p = st.stack = (st.stack + 1) % 3;
      if (mode === 'stagger' || mode === 'dazed') inModel(model, torso, (p - 1) * 0.7, 0.3, 1.9, tm.a);
      else inModel(model, torso, p === 0 ? -1.33 : p === 1 ? -0.46 : 1.38, p === 0 ? 3.7 : p === 1 ? 3.3 : 3.15, p === 0 ? -2.2 : p === 1 ? -2.5 : -2.0, tm.a);
      F2.smoke(g.x + (tm.a.x * c + tm.a.z * si) * sc, g.y + tm.a.y * sc, g.z + (-tm.a.x * si + tm.a.z * c) * sc, 0.9, 1.1);
    }

    /* ---- hit spheres and anchors follow the body ---- */
    const spec = model.spec, hit = spec && spec.hit;
    if (hit) {
      for (let i = 0; i < HIT.length && i < hit.length; i++) {
        const h = HIT[i];
        inModel(model, n[h.on], h.l[0], h.l[1], h.l[2], tm.a);
        hit[i].x = tm.a.x; hit[i].y = tm.a.y; hit[i].z = tm.a.z;
        if (h.core) { hit[i].crit = open > 0.5; hit[i].r = open > 0.5 ? h.r + 0.08 : h.r; }
      }
      const an = spec.anchors;
      inModel(model, n.gunFore, 0, -0.08, 2.6, tm.a); an.muzzle[0] = tm.a.x; an.muzzle[1] = tm.a.y; an.muzzle[2] = tm.a.z;
      inModel(model, n.head, 0, 0, 0.6, tm.a); an.eye[0] = tm.a.x; an.eye[1] = tm.a.y; an.eye[2] = tm.a.z;
      inModel(model, torso, 0, 0.08, 1.8, tm.a); an.core[0] = tm.a.x; an.core[1] = tm.a.y; an.core[2] = tm.a.z;
    }
  }
  const THIGH = ['thigh0', 'thigh1', 'thigh2', 'thigh3'], SHIN = ['shin0', 'shin1', 'shin2', 'shin3'], TMP_POLE = [0, 0, 0];

  /* build it once while the title screen is up, so the first time he breaks in costs nothing (contract 19.1) */
  if (typeof setTimeout === 'function') setTimeout(() => { try { if (SS.kit.has('bot:boss')) SS.kit.build('bot:boss'); } catch (e) { console.warn('boss model: ' + e.message); } }, 900);
})();
