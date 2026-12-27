'use strict';
/* Scrap Storm: the "Scatter Cannon", a short double-barrel break-action coach gun (an original design).
   Model space: +X right, +Y up, the gun points down -Z, metres. Origin: the top of the grip, where the web of the hand sits.
   Parts: barrels (hinge down around the pin, 1 = open 35 degrees), fore (empty: the support hand's place), shellL / shellR (in the barrels, 1 = pulled 0.07 straight
   back out of the chambers; they are full size, 70 x 20 mm), latch (top lever, 1 = pushed to the right), trigger (front), trigger2 (rear, an extra).
   TIP: the whole gun is built level and then tipped muzzle-up by SS.shotgunTip radians about the origin (anchors and parts too), so
   that aimed the eye looks up the rib onto the bead with the breech, the stock and both hands low. The raised white bead is the
   aiming mark: the 'sight' anchor sits level with its centre, so it is the middle of the screen. js/vm/shotgun.js undoes it at the hip and
   turns its hand data by the same angle.
   Loads with only three.js, core.js and kit.js. */
(function () {
  const SS = window.SS, TIP = SS.shotgunTip = 0.205;
  /* js/vm/shotgun.js moves the shells, this file only builds what they ride on. In the fist the second one lies across the palm:
     this turn (radians, about its rim) from the direction of the bore is the part 'stow' at 1 */
  SS.shotgunStow = [-1.5218, 1.0203, 0.9791];

  SS.kit.register('shotgun', function (k, K) {
    const C = K.C;
        /* tones: blued barrels, worn steel action, bright edges and controls, dark furniture, oiled walnut */
    const blue = K.metal(0x31343d), act = K.metal(0x5a5e68), worn = K.metal(0x92969f), iron = K.metal(0x282a31);
    const blk = K.matte(0x101116), rib = K.matte(0x15161b);
    /* the bead is unlit so that it reads in any light: white, with a black rim */
    const pearl = K.glow(0xfffbe8), ink = K.glow(0x07070a);
    /* satin walnut: dark, the grain drawn by the kit's wood shader and a few figure streaks; no bright edge wear */
    const satin = { rough: 0.55, wear: 0.12 };
    const wood = K.wood(0x1f100a, satin), grain = K.wood(0x261509, satin), grain2 = K.wood(0x180c07, satin);
    const check = K.wood(0x0e0704, { rough: 0.8, wear: 0.1 }), check2 = K.wood(0x1c0f09, { rough: 0.7, wear: 0.1 });
    const tan = K.matte(C.tan), brass = K.metal(C.brass), hull = K.matte(C.red), cap = K.metal(C.copper);
    const mark = K.matte(C.hazard);

    /* ---- key dimensions (f = forward distance from the origin, so model z = -f) ---- */
    const BY = 0.026;            /* height of the two bore axes */
    const BX = 0.014;            /* half the distance between the bore axes at the breech */
    const MX = 0.0122;           /* ... and at the muzzles (the barrels converge a little, like real ones) */
    const BREECH = 0.085;        /* the standing breech face of the receiver */
    const BF = 0.0865;           /* the breech end of the barrels (a 1.5 mm seam) */
    const MUZ = 0.520;           /* the muzzle face */
    const HF = 0.145, HY = 0;    /* the hinge pin */
    const OPEN = 0.611;          /* 35 degrees */
    const R0 = 0.0142, R1 = 0.0118, BORE = 0.0096, CH = 0.0117;   /* barrel radius at breech / muzzle, bore, chamber */
    const SLOPE = 0.514, TILT = Math.atan(SLOPE);                  /* the top tang runs down and back at 27 degrees */
    const BEADR = 0.0037, BEADUP = 0.0115;                        /* the front bead: its radius, its height over the rib */
    const tangY = (f) => 0.039 - (0.068 - f) * SLOPE;              /* the top line behind the fences */

    const arc = (cx, cy, rx, ry, a0, a1, n) => {
      const out = [];
      for (let i = 0; i <= n; i++) { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
      return out;
    };
    const dome = (kit, paint, r, x, y, z, len) => {       /* half a ball bulging toward +Z (the rear) */
      const g = new THREE.SphereGeometry(r, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2);
      g.rotateX(Math.PI / 2); g.scale(1, 1, len);
      kit.add(g, paint, new THREE.Matrix4().makeTranslation(x, y, z));
    };
    const bead = (kit, paint, r, x, y, z) => kit.add(new THREE.SphereGeometry(r, 8, 6), paint, new THREE.Matrix4().makeTranslation(x, y, z));

    /* A rounded, smooth-shaded loft. A station is [fTop, yTop, fBottom, yBottom, halfWidth]; each section is a superellipse.
       paintAt(a, t) picks the paint of a quad (a = angle round the section, 0 = top; t = 0..1 along the loft): grain and checkering. */
    const spline = (st, sub) => {
      const out = [];
      for (let i = 0; i < st.length - 1; i++) {
        const p0 = st[Math.max(0, i - 1)], p1 = st[i], p2 = st[i + 1], p3 = st[Math.min(st.length - 1, i + 2)];
        for (let j = 0; j < sub; j++) {
          const t = j / sub;
          out.push(p1.map((v, c) => 0.5 * (2 * v + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * v + 4 * p2[c] - p3[c]) * t * t + (3 * v - p0[c] - 3 * p2[c] + p3[c]) * t * t * t)));
        }
      }
      out.push(st[st.length - 1]);
      return out;
    };
    const loft = (kit, st, zOff, pow, seg, paintAt) => {
      const pos = [], idx = [], n = st.length;
      const sp = (v) => Math.sign(v) * Math.pow(Math.abs(v), pow);
      for (const [f0, y0, f1, y1, w] of st) {
        for (let j = 0; j < seg; j++) {
          const a = j / seg * Math.PI * 2, c = sp(Math.cos(a)), sn = sp(Math.sin(a));
          pos.push(w * sn, (y0 + y1) / 2 + c * (y0 - y1) / 2, zOff - ((f0 + f1) / 2 + c * (f0 - f1) / 2));
        }
      }
      for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
        const a = i * seg + j, b = i * seg + (j + 1) % seg, c = a + seg, d = b + seg;
        idx.push(a, b, c, b, d, c);
      }
      /* face the surface outward whichever way the stations run */
      const fwd = (st[n - 1][0] + st[n - 1][2]) - (st[0][0] + st[0][2]);
      const flip = fwd < 0;
      if (flip) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx); g.computeVertexNormals();
      const nor = g.attributes.normal.array, groups = new Map();
      const put = (paint, ids, normal) => {
        let q = groups.get(paint); if (!q) groups.set(paint, q = { p: [], n: [] });
        for (const v of ids) {
          q.p.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
          if (normal) q.n.push(...normal); else q.n.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]);
        }
      };
      for (let k = 0; k < idx.length; k += 6) {
        const i = Math.floor(k / 6 / seg), j = (k / 6) % seg;
        put(paintAt((j + 0.5) / seg * Math.PI * 2, (i + 0.5) / (n - 1), i, j), idx.slice(k, k + 6));
      }
      /* flat end caps */
      for (const [ring, other] of [[0, 1], [n - 1, n - 2]]) {
        const mid = (r) => { const m = new THREE.Vector3(); for (let j = 0; j < seg; j++) m.add(new THREE.Vector3().fromArray(pos, (r * seg + j) * 3)); return m.divideScalar(seg); };
        const c = mid(ring), out = c.clone().sub(mid(other)).normalize(), ci = pos.length / 3;
        pos.push(c.x, c.y, c.z);
        for (let j = 0; j < seg; j++) {
          let a = ring * seg + j, b = ring * seg + (j + 1) % seg;
          const A = new THREE.Vector3().fromArray(pos, a * 3).sub(c), B = new THREE.Vector3().fromArray(pos, b * 3).sub(c);
          if (A.cross(B).dot(out) < 0) { const t = a; a = b; b = t; }
          put(paintAt(j / seg * Math.PI * 2, ring ? 1 : 0, ring ? n - 2 : 0, j), [ci, a, b], out.toArray());
        }
      }
      g.dispose();
      for (const [paint, q] of groups) {
        const part = new THREE.BufferGeometry();
        part.setAttribute('position', new THREE.Float32BufferAttribute(q.p, 3));
        part.setAttribute('normal', new THREE.Float32BufferAttribute(q.n, 3));
        kit.add(part, paint);
      }
    };
    /* straight grain streaks; checkered side panels between t0 and t1 */
    const walnut = (t0, t1) => (a, t, i, j) => {
      const side = Math.abs(Math.sin(a));
      if (t > t0 && t < t1 && side > 0.80) return (i + j) % 2 ? check : check2;
      const h = Math.sin(j * 1.35 + 2.1 * Math.sin(i * 0.23 + j * 0.4)) + 0.6 * Math.sin(j * 3.1 - i * 0.11);
      return h > 1.05 ? grain : h < -0.85 ? grain2 : wood;
    };

    /* =====================================================================================================
       RECEIVER (static): action body with the bar and the knuckle, ball fences, tangs, guard
       ===================================================================================================== */
    const body = [[0.036, -0.017], [0.085, -0.0135], [0.145, -0.012]]
      .concat(arc(HF, HY, 0.012, 0.012, -90, 90, 6).slice(1))
      .concat([[BREECH, 0.012], [BREECH, 0.040], [0.077, 0.0415], [0.068, 0.039], [0.034, tangY(0.034)], [0.030, 0.010], [0.033, -0.004]]);
    k.slab(act, body, 0.054, 0, 0, 0, 0.004);
    /* raised side panels (one slab through the body, proud 1.2 mm on each side) */
    k.slab(blue, [[0.044, -0.0105], [0.088, -0.0075], [0.128, -0.0065], [0.136, 0], [0.128, 0.0065], [0.093, 0.0065], [0.081, 0.020], [0.070, 0.031], [0.050, 0.0215], [0.041, 0.008]],
      0.0564, 0, 0, 0, 0.0012);
    /* ball fences behind each chamber */
    dome(k, act, 0.0138, -BX + 0.0005, BY + 0.0002, -BREECH + 0.0002, 1.5);
    dome(k, act, 0.0138, BX - 0.0005, BY + 0.0002, -BREECH + 0.0002, 1.5);
    /* standing breech: firing pin bushings and pin holes */
    for (const sx of [-1, 1]) {
      k.tube(worn, 0.0046, 0.0046, 0.0006, sx * BX, BY, -BREECH - 0.0003, 12);
      k.tube(blk, 0.0013, 0.0013, 0.0008, sx * BX, BY, -BREECH - 0.0004, 8);
    }
    /* water table: the slot the barrel lump drops into, and the cocking stud */
    k.box(blk, 0.0125, 0.0006, 0.046, 0, 0.0121, -0.117);
    /* hinge pin and action pins (one rod through each, heads on both sides) */
    k.tubeX(worn, 0.0052, 0.0052, 0.0572, 0, HY, -HF, 12);
    k.box(blk, 0.0576, 0.0011, 0.0072, 0, HY, -HF, 0.5);
    k.tubeX(worn, 0.0022, 0.0022, 0.0580, 0, 0.0125, -0.058, 8);
    k.tubeX(worn, 0.0022, 0.0022, 0.0580, 0, -0.004, -0.052, 8);
    k.tubeX(worn, 0.0018, 0.0018, 0.0580, 0, 0.001, -0.103, 8);
    /* top tang: a strap let into the wood, with the safety slide and its mark */
    k.box(iron, 0.017, 0.003, 0.060, 0, tangY(0.012) - 0.0004, -0.012, TILT);
    k.tubeY(iron, 0.0085, 0.0085, 0.003, 0, tangY(-0.0145) - 0.0004, 0.0145, 12, TILT);
    k.box(worn, 0.0075, 0.0032, 0.011, 0, tangY(-0.002) + 0.0022, 0.002, TILT);
    for (let i = 0; i < 3; i++) k.box(iron, 0.0078, 0.0008, 0.0012, 0, tangY(-0.005 + i * 0.003) + 0.0041, 0.005 - i * 0.003, TILT);
    k.box(mark, 0.005, 0.0006, 0.004, 0, tangY(0.008) + 0.0014, -0.008, TILT);
    /* trigger plate and guard */
    k.slab(iron, [[0.004, -0.0125], [0.100, -0.0125], [0.100, -0.0165], [0.094, -0.0185], [0.012, -0.0205], [0.004, -0.0185]], 0.020, 0, 0, 0, 0.0015);
    const guard = [[0.0975, -0.012]].concat(arc(0.054, -0.0165, 0.0435, 0.0345, 0, -180, 12)).concat([[0.0105, -0.012], [0.0140, -0.012]])
      .concat(arc(0.054, -0.0165, 0.0400, 0.0312, -180, 0, 12)).concat([[0.0940, -0.012]]);
    k.slab(iron, guard, 0.0125, 0, 0, 0, 0.0014);

    /* =====================================================================================================
       GRIP (static): a short birdshead grip stock in wood, steel cap, screw, checkered panels
       ===================================================================================================== */
    const gripSt = spline([
      [0.037, tangY(0.037) - 0.0022, 0.037, -0.0168, 0.0256],
      [0.014, tangY(0.014) - 0.0022, 0.017, -0.0206, 0.0248],
      [-0.013, tangY(-0.013) - 0.0012, 0.002, -0.0300, 0.0208],
      [-0.034, -0.0200, -0.0085, -0.0445, 0.0194],
      [-0.054, -0.0430, -0.0215, -0.0665, 0.0204],
      [-0.072, -0.0700, -0.0330, -0.0900, 0.0218],
      [-0.085, -0.0960, -0.0440, -0.1120, 0.0230],
      [-0.0920, -0.1180, -0.0560, -0.1340, 0.0226]], 4);
    loft(k, gripSt, 0, 0.78, 28, walnut(0.42, 0.93));
    /* steel grip cap with a tan spacer, following the butt */
    const butt = (d, w) => [-0.0920 - d * 0.40, -0.1180 - d * 0.92, -0.0560 - d * 0.40, -0.1340 - d * 0.92, w];
    loft(k, [butt(0, 0.0229), butt(0.0018, 0.0229)], 0, 0.78, 28, () => tan);
    loft(k, [butt(0.0018, 0.0232), butt(0.0050, 0.0228), butt(0.0068, 0.0185)], 0, 0.78, 28, () => iron);
    k.tubeY(worn, 0.0032, 0.0032, 0.0012, 0, -0.1324, 0.0768, 12, 0, 0, 0);
    for (const sx of [-1, 1]) {   /* grip screw heads, let into both flanks */
      k.tubeX(worn, 0.0036, 0.0036, 0.0014, sx * 0.0197, -0.055, 0.0378, 14);
      k.box(blk, 0.0006, 0.0009, 0.0056, sx * 0.0204, -0.055, 0.0378, -0.6);
    }

    /* =====================================================================================================
       BARRELS (moving): pivot = the hinge pin. Everything below is local to the pin: local z = model z + HF.
       ===================================================================================================== */
    const brl = k.part('barrels', 0, HY, -HF);
    const LZ = (f) => HF - f;                 /* forward distance from the origin -> local z of the barrels part */
    const conv = Math.atan((BX - MX) / (MUZ - BF));
    for (const sx of [-1, 1]) {
      const x = sx * BX, yaw = sx * conv;     /* the lathes are built from the breech (0) forward and yawed inward */
      const len = MUZ - BF;
      /* outer wall, with the breech face ring; doubled points keep the edges crisp */
      brl.lathe(blue, [[CH + 0.0006, -0.0002], [R0, -0.0002], [R0, -0.0002], [R0, 0.064], [R0 - 0.0010, 0.072], [R1, len - 0.010]], x, BY, LZ(BF), 26, 0, yaw, 0);
      /* worn muzzle crown */
      brl.lathe(worn, [[R1, len - 0.010], [R1 + 0.0009, len - 0.0094], [R1 + 0.0009, len - 0.0094], [R1 + 0.0009, len - 0.0008], [R1 + 0.0003, len], [R1 + 0.0003, len], [BORE, len]],
        x, BY, LZ(BF), 26, 0, yaw, 0);
      /* the bore you look into, and its dark bottom */
      brl.lathe(blk, [[BORE, len], [BORE, len - 0.060]], x, BY, LZ(BF), 26, 0, yaw, 0);
      brl.tube(blk, BORE, BORE, 0.001, sx * (MX + 0.0002), BY, LZ(MUZ - 0.060), 10);
      /* the chamber behind the shell */
      brl.lathe(blk, [[CH, 0.075], [CH, 0.0002]], x, BY, LZ(BF), 24);
      brl.tube(blk, CH, CH, 0.001, x, BY, LZ(BF + 0.075), 10);
    }
    /* the monobloc: the web between the chambers, flat underneath, with two real chamber holes */
    (function () {
      const s = new THREE.Shape(), r = R0 - 0.0004, W = 0.0268, B = -0.0136;
      const pts = [[-W + 0.003, B], [W - 0.003, B], [W, B + 0.003]].concat(arc(BX, 0, r, r, -25, 90, 5)).concat(arc(-BX, 0, r, r, 90, 205, 5)).concat([[-W, B + 0.003]]);
      pts.forEach((q, i) => (i ? s.lineTo(q[0], q[1]) : s.moveTo(q[0], q[1])));
      for (const sx of [-1, 1]) {
        const h = new THREE.Path();
        arc(sx * BX, 0, CH, CH, 0, 360, 24).forEach((q, i) => (i ? h.lineTo(q[0], q[1]) : h.moveTo(q[0], q[1])));
        s.holes.push(h);
      }
      const depth = 0.150 - BF - 0.0002;
      const g = new THREE.ExtrudeGeometry(s, { depth, steps: 1, bevelEnabled: false });
      brl.add(g, blue, new THREE.Matrix4().makeTranslation(0, BY, LZ(0.150)));
    })();
    /* extractor plate between the chambers (bright, so the breech face reads) */
    brl.box(worn, 0.0034, 0.017, 0.0006, 0, BY - 0.001, LZ(BF) + 0.0001);
    /* barrel lump: sits in the bar's slot, hooks the hinge pin, shows when the gun is open */
    brl.slab(act, [[0.095, 0.0126], [0.141, 0.0126], [0.151, 0.004], [0.151, -0.004], [0.139, -0.007], [0.132, 0.001], [0.118, -0.007], [0.098, -0.007]], 0.0105, 0, 0, HF, 0.001);
    /* top rib: matted, with cross serrations near the breech, and the bead */
    const ribY = (f) => 0.0428 - (f - BF) * 0.0068;
    brl.slab(rib, [[BF, 0.0335], [BF, ribY(BF)], [MUZ - 0.004, ribY(MUZ - 0.004)], [MUZ - 0.004, 0.0335]], 0.0098, 0, 0, HF, 0.0012);
    for (let i = 0; i < 8; i++) { const f = 0.094 + i * 0.008; brl.box(blk, 0.0086, 0.0007, 0.0026, 0, ribY(f) + 0.0002, LZ(f)); }
    /* the front sight: a brass ramp and a slim post that lift the white bead clear of the two muzzles; a black rim
       round the bead keeps it readable against bright walls and yellow robot paint */
    brl.slab(brass, [[0.488, ribY(0.488) - 0.0004], [0.503, ribY(0.503) + 0.0034], [0.509, ribY(0.509) + 0.0034], [0.512, ribY(0.512) - 0.0004]], 0.0052, 0, 0, HF, 0.0008);
    brl.tubeY(brass, 0.0013, 0.0019, BEADUP - 0.004, 0, ribY(0.506) + 0.002 + (BEADUP - 0.004) / 2, LZ(0.506), 12);
    bead(brl, pearl, BEADR, 0, ribY(0.506) + BEADUP, LZ(0.506));
    brl.add(new THREE.TorusGeometry(BEADR + 0.0006, 0.00085, 8, 24), ink, new THREE.Matrix4().makeTranslation(0, ribY(0.506) + BEADUP, LZ(0.506)));
    /* bottom rib, from the fore-end to the muzzles */
    brl.slab(blue, [[0.335, 0.0205], [0.335, 0.0125], [MUZ - 0.006, 0.0140], [MUZ - 0.006, 0.0205]], 0.0088, 0, 0, HF, 0.001);
    /* fore-end iron: its rear is hollowed around the knuckle so it can turn on it */
    const feIron = [[0.172, 0.0150], [0.172, -0.0135]].concat(arc(HF, HY, 0.0128, 0.0128, -52, 62, 7)).concat([[0.1515, 0.0125]]);
    brl.slab(act, feIron, 0.052, 0, 0, HF, 0.003);
    brl.tubeX(worn, 0.0026, 0.0026, 0.0530, 0, 0.002, LZ(0.165), 8);
    /* fore-end wood: a short rounded beavertail that cradles both barrels, checkered flanks */
    const fe = (f, yt, yb, w) => [f, yt, f, yb, w];
    loft(brl, spline([fe(0.1705, 0.0215, -0.0135, 0.0292), fe(0.195, 0.0218, -0.0147, 0.0302), fe(0.255, 0.0218, -0.0128, 0.0304),
      fe(0.305, 0.0215, -0.0090, 0.0292), fe(0.333, 0.0212, -0.0056, 0.0268), fe(0.3465, 0.0185, -0.0022, 0.0222), fe(0.3505, 0.0135, 0.0018, 0.0160)], 4),
      HF, 0.66, 30, walnut(0.14, 0.64));
    /* tip cap, release button and screw */
    brl.slab(iron, [[0.345, 0.0125], [0.3525, 0.0115], [0.3505, 0.0015], [0.343, 0.0005]], 0.036, 0, 0, HF, 0.006);
    brl.tubeY(worn, 0.0036, 0.0036, 0.0030, 0, -0.0118, LZ(0.300), 10);
    brl.box(iron, 0.012, 0.0016, 0.030, 0, -0.0126, LZ(0.228), 0.03);
    brl.tubeY(worn, 0.0024, 0.0024, 0.0020, 0, -0.0136, LZ(0.228), 8);

    /* ---- the two shells: children of the barrels, pivot = the centre of the rim, flush with the breech face ---- */
    /* (each rides on empty parts, alongX / alongY + its side (1 = 100 mm), so it can travel anywhere and still keep the direction of the
       bore: the first-person hand carries it with one grip. stow (right one only): 1 = lying across the palm in the curled
       fingers. load: an empty part, the point between thumb and index: the hand rides on it.
       spentL / spentR: the two fired cases, inside the live ones and drawn only in their flight out of the chambers; flyZ, flyX, flyY
       (1 = 100 mm back, across, up in the barrels' space) are the path, spent turns them end over end, 1 radian = 1) */
    const slideX = {}, slideY = {}, back = {}, side = {}, rise = {}, spent = {};
    const soot = K.matte(0xa07a38);
    const mkShell = (name, sx) => {
      const S = sx < 0 ? 'L' : 'R';
      slideX[sx] = brl.part('alongX' + S, 0, 0, 0);
      slideY[sx] = slideX[sx].part('alongY' + S, 0, 0, 0);
      const s = sx < 0 ? slideY[sx].part(name, sx * BX, BY, LZ(BF)) : (slideY.stow = (slideY.back = slideY[sx].part('alongZR', 0, 0, 0)).part('stow', sx * BX, BY, LZ(BF))).part(name, 0, 0, 0);
      s.tube(brass, 0.0113, 0.0113, 0.0017, 0, 0, -0.00085, 22);                 /* rim */
      s.tube(brass, 0.0104, 0.0104, 0.0160, 0, 0, -0.0097, 22);                  /* brass head */
      s.tube(hull, 0.0100, 0.0100, 0.0462, 0, 0, -0.0408, 20);                   /* red hull */
      s.tube(hull, 0.0087, 0.0100, 0.0061, 0, 0, -0.0669, 20);                   /* rolled crimp: 70 mm over all */
      s.tube(cap, 0.0034, 0.0034, 0.0006, 0, 0, 0.0001, 10);                     /* primer */
      s.tube(blk, 0.0009, 0.0009, 0.0007, 0, 0, 0.0002, 6);
      back[sx] = brl.part('flyZ' + S, sx * BX, BY, LZ(BF) - 0.034);
      side[sx] = back[sx].part('flyX' + S, 0, 0, 0);
      rise[sx] = side[sx].part('flyY' + S, 0, 0, 0);
      const e = spent[sx] = rise[sx].part('spent' + S, 0, 0, 0);                  /* (one paint kind: one drawing call a case) */
      e.tube(soot, 0.0108, 0.0108, 0.0015, 0, 0, 0.0325, 18);
      e.tube(soot, 0.0099, 0.0099, 0.0155, 0, 0, 0.0240, 18);
      e.tube(hull, 0.0096, 0.0096, 0.0460, 0, 0, -0.0067, 18);
      e.tube(blk, 0.0084, 0.0084, 0.0004, 0, 0, -0.0298, 16);                     /* the crimp has opened: a dark, empty mouth */
      e.tube(blk, 0.0028, 0.0028, 0.0004, 0, 0, 0.0334, 8);
      return s;
    };
    const shellL = mkShell('shellL', -1), shellR = mkShell('shellR', 1);
    const loadX = brl.part('loadX', -BX, BY, LZ(BF)), loadY = loadX.part('loadY', 0, 0, 0), load = loadY.part('load', 0, 0, 0);

    /* =====================================================================================================
       LATCH (moving): the top lever. Pivot on the tang right behind the fences, tilted to lie on the tang.
       ===================================================================================================== */
    const latch = k.part('latch', 0, tangY(0.0635) + 0.0008, -0.0635);
    latch.node.rotation.x = TILT;
    latch.plate(worn, arc(0, 0, 0.0072, 0.0072, -30, 210, 8).concat([[-0.0040, -0.014], [-0.0030, -0.032], [-0.0062, -0.040], [-0.0066, -0.047], [-0.0030, -0.0515],
      [0.0034, -0.0505], [0.0052, -0.044], [0.0034, -0.032], [0.0040, -0.014]]), 0.0036, 0, 0.0018, 0, 0.0011);
    latch.tubeY(iron, 0.0032, 0.0032, 0.0012, 0, 0.0038, 0, 10);
    latch.box(blk, 0.0052, 0.0006, 0.0010, 0, 0.0044, 0, 0, 0.6, 0);
    for (let i = 0; i < 4; i++) latch.box(iron, 0.0088, 0.0009, 0.0012, -0.0008, 0.0039, 0.0395 + i * 0.0030);

    /* =====================================================================================================
       TRIGGERS (moving): two blades on their pins inside the trigger plate
       ===================================================================================================== */
    const blade = [[-0.0030, 0.003], [0.0030, 0.003], [0.0024, -0.008], [0.0040, -0.016], [0.0078, -0.0215], [0.0060, -0.0240], [0.0004, -0.0190], [-0.0028, -0.0090]];
    const trigger = k.part('trigger', 0.0032, -0.0150, -0.071);
    trigger.slab(worn, blade, 0.0058, 0, 0, 0, 0.0012);
    const trigger2 = k.part('trigger2', -0.0032, -0.0150, -0.046);
    trigger2.slab(worn, blade, 0.0058, 0, 0, 0, 0.0012);

    /* where the support hand holds, as an empty part of the barrels: the first-person hand follows it when the action swings */
    const fore = brl.part('fore', -0.009, -0.011, LZ(0.267));

    /* ---- anchors ---- */
    const co = Math.cos(OPEN), si = Math.sin(OPEN);
    const opened = (x, y, f) => {             /* where a point of the barrels (given closed) is when the gun is fully open */
      const dy = y - HY, dz = HF - f;         /* local to the pin */
      return [x, HY + dy * co + dz * si, -HF + (-dy * si + dz * co)];
    };
    /* tip the finished gun muzzle-up about the origin. Hinge and latch turn about X, so adding TIP to each top part's own
       rotation and turning its pivot is exact; parts inside the barrels (shells, fore) come along. */
    const RX = new THREE.Matrix4().makeRotationX(TIP), pv = new THREE.Vector3();
    for (const it of k.items) it.geo.applyMatrix4(RX);
    for (const kid of k.kids) { kid.node.position.applyMatrix4(RX); kid.node.rotation.x += TIP; }
    const spec = {
      anchors: {
        muzzle: [0, BY, -MUZ - 0.002], muzzleL: [-MX, BY, -MUZ - 0.002], muzzleR: [MX, BY, -MUZ - 0.002],
        port: [0, 0.046, -0.080],
        gripR: [0, -0.060, 0.046],
        gripL: [0, -0.012, -0.255],
        rack: [0, -0.010, -0.275],
        magwell: opened(0, BY, BF),
        chamberL: opened(-BX, BY, BF), chamberR: opened(BX, BY, BF),
        latch: [-0.003, tangY(0.024) + 0.006, -0.024],
        hinge: [0, HY, -HF]
      },
      parts: {
        barrels: { kit: brl, rot: [-OPEN, 0, 0] },
        fore: { kit: fore },
        alongXL: { kit: slideX[-1], move: [0.1, 0, 0] }, alongXR: { kit: slideX[1], move: [0.1, 0, 0] },
        alongYL: { kit: slideY[-1], move: [0, 0.1, 0] }, alongYR: { kit: slideY[1], move: [0, 0.1, 0] },
        alongZR: { kit: slideY.back, move: [0, 0, 0.07] }, stow: { kit: slideY.stow, rot: SS.shotgunStow },
        loadX: { kit: loadX, move: [0.1, 0, 0] }, loadY: { kit: loadY, move: [0, 0.1, 0] }, load: { kit: load, move: [0, 0, 0.07] },
        flyZL: { kit: back[-1], move: [0, 0, 0.1] }, flyZR: { kit: back[1], move: [0, 0, 0.1] },
        flyXL: { kit: side[-1], move: [0.1, 0, 0] }, flyXR: { kit: side[1], move: [0.1, 0, 0] },
        flyYL: { kit: rise[-1], move: [0, 0.1, 0] }, flyYR: { kit: rise[1], move: [0, 0.1, 0] },
        spentL: { kit: spent[-1], rot: [1, 0.12, 0] }, spentR: { kit: spent[1], rot: [1, -0.1, 0] },
        shellL: { kit: shellL, move: [0, 0, 0.07] },
        shellR: { kit: shellR, move: [0, 0, 0.07] },
        latch: { kit: latch, rot: [0, 0.38, 0] },
        trigger: { kit: trigger, rot: [-0.30, 0, 0] },
        trigger2: { kit: trigger2, rot: [-0.30, 0, 0] }
      },
      lights: {},
      openAngle: OPEN
    };
    for (const n in spec.anchors) spec.anchors[n] = pv.fromArray(spec.anchors[n]).applyMatrix4(RX).toArray();
    /* the eye: level with the centre of the bead, so the bead is the middle of the screen */
    const by = ribY(0.506) + BEADUP;
    spec.anchors.sight = [0, by * Math.cos(TIP) + 0.506 * Math.sin(TIP), 0.030];
    return spec;
  });
})();
