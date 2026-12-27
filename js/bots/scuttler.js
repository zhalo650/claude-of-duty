'use strict';
/* Scrap Storm: the scuttler, a scrap crab. A car-hood shell on a tube frame, one big amber lens (the weak point), two serrated
   pincers and four jointed legs solved every frame so that the feet stay planted while the body crouches, lunges and flinches.
   Robot space: y up, faces +Z, origin on the floor. 12 moving nodes: body, 4 thighs, 4 shins, 2 jaws, armor. */
(function () {
  const SS = window.SS;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (v) => { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); };
  const PY = 0.5;                                                    /* body pivot height */

  /* the legs: hip and outward direction in the ground plane */
  const LEGS = [
    { id: 'FL', x: 0.29, z: 0.25, dx: 0.83, dz: 0.56, set: 0 },
    { id: 'FR', x: -0.29, z: 0.25, dx: -0.83, dz: 0.56, set: 1 },
    { id: 'BL', x: 0.31, z: -0.29, dx: 0.84, dz: -0.54, set: 1 },
    { id: 'BR', x: -0.31, z: -0.29, dx: -0.84, dz: -0.54, set: 0 }
  ];
  const KR = 0.31, KY = 0.37, FR = 0.43, FY = -PY;                    /* knee and foot from the hip: out, up */
  const L1 = Math.hypot(KR, KY), L2 = Math.hypot(FR - KR, FY - KY);

  /* ---------- geometry ---------- */
  function geom(pos) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  }
  const tri = (out, a, b, c) => out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  /* a curved plate with thickness: fn(u, v, out) is the outer face; u runs to +x, v to +z */
  function surfPoint(fn, u, v, lift) {
    const p = fn(u, v, new THREE.Vector3()), e = 0.004;
    const du = fn(u + e, v, new THREE.Vector3()).sub(fn(u - e, v, new THREE.Vector3()));
    const dv = fn(u, v + e, new THREE.Vector3()).sub(fn(u, v - e, new THREE.Vector3()));
    return p.addScaledVector(dv.cross(du).normalize(), lift);
  }
  function panel(fn, u0, u1, nu, v0, v1, nv, thick, lift) {
    const O = [], I = [], pos = [];
    for (let i = 0; i <= nu; i++) {
      O.push([]); I.push([]);
      for (let j = 0; j <= nv; j++) {
        const u = u0 + (u1 - u0) * i / nu, v = v0 + (v1 - v0) * j / nv;
        O[i].push(surfPoint(fn, u, v, lift || 0)); I[i].push(surfPoint(fn, u, v, (lift || 0) - thick));
      }
    }
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        tri(pos, O[i][j], O[i][j + 1], O[i + 1][j + 1]); tri(pos, O[i][j], O[i + 1][j + 1], O[i + 1][j]);
        if (thick > 0) { tri(pos, I[i][j], I[i + 1][j + 1], I[i][j + 1]); tri(pos, I[i][j], I[i + 1][j], I[i + 1][j + 1]); }
      }
    }
    if (thick > 0) {
      const rim = [];
      for (let j = 0; j < nv; j++) rim.push([0, j]);
      for (let i = 0; i < nu; i++) rim.push([i, nv]);
      for (let j = nv; j > 0; j--) rim.push([nu, j]);
      for (let i = nu; i > 0; i--) rim.push([i, 0]);
      for (let n = 0; n < rim.length; n++) {
        const a = rim[n], b = rim[(n + 1) % rim.length];
        const p = O[a[0]][a[1]], q = O[b[0]][b[1]], pi = I[a[0]][a[1]], qi = I[b[0]][b[1]];
        tri(pos, p, pi, qi); tri(pos, p, qi, q);
      }
    }
    return geom(pos);
  }
  /* a ragged blotch lying on a surface (rust, chipped paint) */
  function blotch(fn, uc, vc, ru, rv, lift, seed) {
    const n = 8, pos = [], mid = [], out = [], c = surfPoint(fn, uc, vc, lift);
    for (let i = 0; i < n; i++) {
      const a = -i / n * Math.PI * 2, r = 0.62 + 0.55 * Math.abs(Math.sin(seed * 7.3 + i * 2.9) * Math.cos(seed + i * 1.7));
      const u = clamp(Math.cos(a) * ru * r, -2, 2), v = Math.sin(a) * rv * r;
      mid.push(surfPoint(fn, clamp(uc + u * 0.55, -0.97, 0.97), vc + v * 0.55, lift));
      out.push(surfPoint(fn, clamp(uc + u, -0.97, 0.97), vc + v, lift));
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      tri(pos, c, mid[i], mid[j]); tri(pos, mid[i], out[i], out[j]); tri(pos, mid[i], out[j], mid[j]);
    }
    return geom(pos);
  }
  /* a flat shape [[x, y]...] given a bevelled thickness along z, centred on z0 */
  function flat(pts, thick, z0, bevel) {
    const s = new THREE.Shape(), b = Math.min(bevel === undefined ? 0.008 : bevel, thick * 0.4);
    pts.forEach((q, i) => (i ? s.lineTo(q[0], q[1]) : s.moveTo(q[0], q[1])));
    const depth = thick - 2 * b;
    const g = new THREE.ExtrudeGeometry(s, { depth, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1 });
    g.translate(0, 0, (z0 || 0) - depth / 2);
    return g;
  }
  /* a tapered link plate from a to b (in the x, y plane) with rounded ends */
  function link(a, b, w0, w1, thick, z) {
    const dx = b[0] - a[0], dy = b[1] - a[1], ang = Math.atan2(dy, dx), pts = [];
    for (let i = 0; i <= 3; i++) { const t = ang + Math.PI / 2 + i * Math.PI / 3; pts.push([a[0] + Math.cos(t) * w0, a[1] + Math.sin(t) * w0]); }
    for (let i = 0; i <= 3; i++) { const t = ang - Math.PI / 2 + i * Math.PI / 3; pts.push([b[0] + Math.cos(t) * w1, b[1] + Math.sin(t) * w1]); }
    return flat(pts, thick, z, 0);
  }
  const UP = new THREE.Vector3(0, 1, 0);
  /* a round strut from a to b */
  function rod(a, b, r0, r1, seg) {
    const A = new THREE.Vector3(a[0], a[1], a[2] || 0), B = new THREE.Vector3(b[0], b[1], b[2] || 0), d = B.clone().sub(A), len = d.length();
    const g = new THREE.CylinderGeometry(r1 === undefined ? r0 : r1, r0, len, seg || 8);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())));
    g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
    return g;
  }

  /* a tube along points: few sides, for cables and frame */
  function cable(pts, r, sides) {
    const c = new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(q[0], q[1], q[2])), false, 'centripetal');
    return new THREE.TubeGeometry(c, (pts.length - 1) * 2, r, sides || 4, false);
  }
  const nub = (x, y, z, r, sx) => { const g = new THREE.SphereGeometry(r, 6, 4); if (sx) g.scale(sx[0], sx[1], sx[2]); g.translate(x, y, z); return g; };

  /* ---------- the model ---------- */
  function build(k, K) {
    k.own();
    /* everything is in the metal pass (one draw call a node); the surface values make paint, rust and cloth matte */
    const P = (hex, rough, metal, wear) => K.metal(hex, { rough, metal, wear });
    const paint = P(0x4c2314, 0.56, 0.3, 0.95), paint2 = P(0x54371a, 0.56, 0.3, 0.95), rust = P(0x1f1512, 0.88, 0.2, 0.3),
      rust2 = P(0x33201a, 0.8, 0.3, 0.45), iron = P(0x2c2e35, 0.5, 0.75, 0.7), iron2 = P(0x44464f, 0.42, 0.8, 0.8),
      steel = P(0x9aa0aa, 0.28, 0.92, 0.45), chrome = P(0xd0d4dc, 0.14, 0.95, 0.1), black = P(0x141418, 0.75, 0.05, 0.15),
      hazard = P(0x8a6a14, 0.6, 0.15, 0.8), copper = P(0xa8603a, 0.35, 0.85, 0.3), cloth = P(0x8a2a24, 0.97, 0, 0.1);
    const amber = K.glow(0xff9a1e), hot = K.glow(0xffd46a), white = K.glow(0xfff4d8), deep = K.glow(0xc2480a);

    /* ===== body ===== */
    const body = k.part('body', 0, PY, 0);
    const M = new THREE.Matrix4().makeTranslation(0, -PY, 0);                  /* body geometry is written in robot space */
    const put = (geo, pt) => body.add(geo, pt, M);

    /* the hood: two swage lines, a centre crease, fender arches */
    const hood = (u, v, o) => {
      const uu = clamp(u, -0.985, 0.985), au = Math.abs(uu), f = Math.max(0, v), r = Math.max(0, -v);
      const hw = 0.5 * (1 - 0.3 * f * f * f - 0.24 * r * r * r);
      const dome = Math.pow(1 - uu * uu, 0.52) * (0.33 - 0.1 * v * v - 0.14 * v * v * v * v - 0.03 * v);
      const ridge = (0.024 * Math.exp(-Math.pow((au - 0.5) / 0.085, 2)) + 0.018 * Math.exp(-Math.pow(uu / 0.07, 2))) * (1 - 0.4 * au);
      const arch = 0.07 * Math.pow(au, 4) * Math.max(0, Math.cos(v * 2.4));
      return o.set(uu * hw, 0.56 + 0.05 * f - 0.05 * r * r + arch + dome + ridge, v * 0.51);
    };
    put(panel(hood, -1, 1, 12, -0.4, 1, 8, 0.022, 0), paint);
    put(panel(hood, -1, 1, 10, -1, -0.43, 2, 0.026, 0.02), rust);               /* the cowl, lapped over the hood */
    /* weathering: rust eating in from the edges, bare steel where the paint chipped, a repair patch */
    [[-0.72, 0.55, 0.34, 0.34, 1], [0.86, -0.1, 0.2, 0.36, 2], [0.2, 0.9, 0.42, 0.14, 3], [-0.1, -0.24, 0.28, 0.18, 5]]
      .forEach((q) => put(blotch(hood, q[0], q[1], q[2], q[3], 0.004, q[4]), rust2));
    [[-0.76, 0.56, 0.09, 0.09, 11], [0.55, 0.86, 0.08, 0.07, 12]]
      .forEach((q) => put(blotch(hood, q[0], q[1], q[2], q[3], 0.007, q[4]), rust));
    put(blotch(hood, -0.45, 0.2, 0.035, 0.05, 0.008, 21), steel);
    put(blotch(hood, 0.3, 0.55, 0.02, 0.07, 0.008, 22), steel);
    put(panel(hood, -0.36, -0.08, 2, 0.18, 0.56, 2, 0.012, 0.013), iron2);
    put(panel(hood, 0.08, 0.4, 2, -0.36, -0.06, 2, 0, 0.0055), iron);                /* paint gone to bare dark steel */      /* welded patch */
    /* hazard stripes down the right flank only */
    for (let i = 0; i < 6; i++) {
      const v0 = -0.3 + i * 0.16;
      const skew = (u, v, o) => hood(u, v + (u - 0.55) * 0.42, o);
      put(panel(skew, 0.57, 0.85, 3, v0, v0 + 0.08, 1, 0, 0.006), hazard);
      put(panel(skew, 0.57, 0.85, 3, v0 + 0.08, v0 + 0.16, 1, 0, 0.006), black);
    }
    const stud = (u, v, lift) => {
      const p = surfPoint(hood, u, v, lift || 0.004), q = surfPoint(hood, u, v, (lift || 0.004) + 0.016);
      put(rod([p.x, p.y, p.z], [q.x, q.y, q.z], 0.019, 0.012, 4), steel);
    };
    [[-0.33, 0.21], [-0.11, 0.21], [-0.33, 0.53], [-0.11, 0.53]].forEach((q) => stud(q[0], q[1], 0.016));
    [-0.8, -0.4, 0, 0.4, 0.8].forEach((u) => stud(u, -0.55, 0.024));
    [-0.86, 0.86].forEach((u) => stud(u, 0.82));
    for (const x of [-0.17, -0.06, 0.05, 0.16]) {                              /* cowl vents */
      const a = surfPoint(hood, x / 0.45, -0.9, 0.027), b = surfPoint(hood, x / 0.45, -0.64, 0.027);
      put(rod([a.x, a.y, a.z], [b.x, b.y, b.z], 0.017, 0.017, 4), black);
    }
    /* tube frame under the rim */
    for (const s of [-1, 1]) {
      put(cable([[s * 0.14, 0.52, 0.45], [s * 0.36, 0.55, 0.34], [s * 0.46, 0.58, 0.02], [s * 0.38, 0.53, -0.32], [s * 0.2, 0.5, -0.45]], 0.026, 5), iron2);
      put(rod([s * 0.45, 0.57, 0.04], [s * 0.2, 0.44, 0.02], 0.022), iron);
    }
    put(rod([-0.22, 0.5, -0.45], [0.22, 0.5, -0.45], 0.026, 0.026, 5), iron2);
    /* the works underneath: motor, fins, belly pan, gear, cables */
    body.box(iron, 0.38, 0.19, 0.56, 0, 0.475 - PY, -0.02);
    for (let i = 0; i < 4; i++) body.box(iron2, 0.43, 0.15, 0.026, 0, 0.475 - PY, -0.23 + i * 0.092);
    body.box(rust, 0.3, 0.05, 0.42, 0, 0.372 - PY, -0.03, 0.05, 0, 0);
    for (const s of [-1, 1]) {
      body.tubeX(steel, 0.075, 0.075, 0.035, s * 0.215, 0.47 - PY, 0.1, 8);
      body.tubeX(iron, 0.03, 0.03, 0.055, s * 0.222, 0.47 - PY, 0.1, 6);
      put(cable([[s * 0.13, 0.56, -0.28], [s * 0.3, 0.44, -0.34], [s * 0.34, 0.47, -0.12], [s * 0.19, 0.42, 0.02]], 0.017, 4), black);
      put(cable([[s * 0.1, 0.57, 0.2], [s * 0.26, 0.42, 0.28], [s * 0.19, 0.4, 0.37]], 0.012, 4), s > 0 ? copper : black);
    }
    for (const L of LEGS) {                                                     /* hip servos */
      body.box(iron, 0.14, 0.11, 0.13, L.x * 0.87, 0, L.z * 0.9, 0, Math.atan2(-L.dz, L.dx), 0);
      put(rod([L.x, 0.42, L.z], [L.x, 0.585, L.z], 0.047, 0.047, 6), iron2);
    }

    /* ===== the eye: a lens in a heavy bezel under a brow, and it is the weak point ===== */
    const EY = 0.515, EZ = 0.5;
    const lathe = (pt, pts) => body.lathe(pt, pts, 0, EY - PY, EZ, 14, 0, Math.PI, 0);
    lathe(iron, [[0.05, -0.16], [0.12, -0.14], [0.17, -0.07], [0.174, 0.02], [0.163, 0.045]]);
    lathe(steel, [[0.166, 0.035], [0.165, 0.062], [0.148, 0.074], [0.128, 0.062], [0.122, 0.03]]);
    lathe(deep, [[0.125, 0.028], [0.082, 0.062]]);
    lathe(black, [[0.083, 0.06], [0.07, 0.072]]);
    lathe(amber, [[0.07, 0.07], [0.052, 0.084], [0.034, 0.091]]);
    lathe(hot, [[0.035, 0.09], [0.018, 0.095], [0.001, 0.097]]);
    put(nub(0, EY, EZ + 0.094, 0.014, [0.6, 2.2, 0.5]), black);            /* slit */
    put(nub(-0.043, EY + 0.042, EZ + 0.086, 0.011), white);              /* glint */
    for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + 0.75; const x = Math.cos(a) * 0.146, y = EY + Math.sin(a) * 0.146; put(rod([x, y, EZ + 0.064], [x, y, EZ + 0.082], 0.012, 0.009, 5), chrome); }
    const brow = (u, v, o) => o.set(Math.sin(u * 1.2) * (0.205 + v * 0.008), EY + Math.cos(u * 1.2) * (0.19 + 0.01 * v) - 0.03 * v * v, 0.4 + v * 0.215);
    put(panel(brow, -1, 1, 9, 0, 1, 2, 0.024, 0), paint2);
    put(panel(brow, -0.16, 0.16, 2, 0.04, 0.93, 2, 0, 0.004), black);
    for (const s of [-1, 1]) put(rod([s * 0.175, EY + 0.075, 0.54], [s * 0.2, EY + 0.075, 0.54], 0.018, 0.012, 6), steel);

    /* exhaust stub, bent antenna with a rag, a gas bottle strapped on the back */
    put(cable([[-0.2, 0.55, -0.36], [-0.24, 0.66, -0.52], [-0.25, 0.8, -0.58], [-0.25, 0.9, -0.6]], 0.046, 7), iron2);
    put(rod([-0.25, 0.87, -0.595], [-0.25, 0.905, -0.601], 0.058, 0.058, 8), rust2);
    put(rod([-0.25, 0.9, -0.6], [-0.25, 0.912, -0.602], 0.035, 0.035, 8), black);
    body.tubeX(rust2, 0.068, 0.068, 0.27, 0.07, 0.7 - PY, -0.47, 10);
        for (const x of [0.0, 0.14]) put(rod([x - 0.012, 0.7, -0.47], [x + 0.012, 0.7, -0.47], 0.077, 0.077, 10), black);
    body.tubeY(iron, 0.026, 0.04, 0.07, 0.23, 0.79 - PY, -0.3, 6);
    put(cable([[0.23, 0.8, -0.3], [0.24, 1.0, -0.33], [0.32, 1.12, -0.37], [0.31, 1.27, -0.42]], 0.0095, 4), steel);
    put(nub(0.31, 1.285, -0.423, 0.022), amber);
    const flag = (u, v, o) => o.set(0.315 + Math.sin(v * 7) * 0.022 * v, 1.14 + u * 0.065 * (1 - 0.35 * v) - v * v * 0.05 - (u < -0.8 ? Math.abs(Math.sin(v * 17)) * 0.03 : 0), -0.385 - v * 0.23);
    put(panel(flag, -1, 1, 2, 0, 1, 4, 0.004, 0), cloth);

    /* ===== pincers ===== */
    const jawPts = [[-0.035, -0.03], [0.05, -0.015], [0.125, 0.07], [0.148, 0.18], [0.112, 0.29], [0.025, 0.37], [-0.085, 0.405], [-0.01, 0.315], [-0.062, 0.268],
      [0.028, 0.255], [-0.04, 0.19], [0.042, 0.185], [-0.02, 0.118], [0.035, 0.11], [-0.045, 0.045]];
    const jaw = (name, s) => {
      const j = body.part(name, s * 0.25, 0.37 - PY, 0.37);
      const shape = jawPts.map((q) => [s * q[0] * 1.2, q[1] * 1.18]);
      const g = flat(shape, 0.05, 0, 0.014); g.rotateX(Math.PI / 2); j.add(g, steel);
      const spine = [[-0.02, -0.02], [0.055, -0.005], [0.122, 0.075], [0.143, 0.18], [0.108, 0.285], [0.045, 0.34], [0.075, 0.27], [0.09, 0.18], [0.07, 0.09], [0.01, 0.04]];
      const h = flat(spine.map((q) => [s * q[0] * 1.2, q[1] * 1.18]), 0.082, 0, 0); h.rotateX(Math.PI / 2); j.add(h, paint2);
      j.tubeY(iron2, 0.058, 0.058, 0.12, 0, 0, 0, 8); j.tubeY(chrome, 0.02, 0.02, 0.145, 0, 0, 0, 6);
      j.add(rod([s * 0.02, 0.045, 0.01], [s * 0.12, 0.045, 0.16], 0.022, 0.022, 6), iron);
      j.add(rod([s * 0.1, 0.045, 0.135], [s * 0.14, 0.045, 0.22], 0.011, 0.011, 5), chrome);
      return j;
    };
    const jawL = jaw('jawL', 1), jawR = jaw('jawR', -1);

    /* ===== armour (tiers): tucked away at 0, bolted on at 1. The eye stays clear ===== */
    const AM = new THREE.Vector3(0, 0.12, 0);
    const armor = body.part('armor', -AM.x, -AM.y - PY, -AM.z);                  /* coordinates below are robot space */
    const plate = P(0x6b6f78, 0.38, 0.85, 1), plate2 = P(0x34363e, 0.5, 0.8, 0.9);
    for (const s of [-1, 1]) {
      armor.add(panel(hood, s < 0 ? -0.99 : 0.52, s < 0 ? -0.52 : 0.99, 3, -0.34, 0.62, 4, 0.035, 0.066), plate);
      armor.add(panel(hood, s < 0 ? -1 : 0.9, s < 0 ? -0.9 : 1, 1, -0.25, 0.5, 3, 0.03, 0.078), plate2);
      for (const v of [-0.24, 0.14, 0.5]) { const p = surfPoint(hood, s * 0.72, v, 0.072); armor.add(rod([p.x, p.y - 0.012, p.z], [p.x + s * 0.012, p.y + 0.018, p.z], 0.022, 0.012, 4), chrome); }
      armor.add(flat([[0, 0], [0.13, 0.02], [0.2, 0.17], [0.05, 0.1]], 0.04, 0, 0.012).rotateY(s > 0 ? 0 : Math.PI), plate2,
        new THREE.Matrix4().makeTranslation(s * 0.38, 0.74, 0.06));              /* side tusks */
      armor.add(cable([[s * 0.2, 0.42, 0.52], [s * 0.21, 0.6, 0.63], [s * 0.15, 0.73, 0.62]], 0.027, 4), plate);
    }
    armor.add(cable([[-0.15, 0.73, 0.62], [0, 0.76, 0.645], [0.15, 0.73, 0.62]], 0.027, 4), plate);
    for (let i = 0; i < 4; i++) {                                                /* spine plates */
      const v = 0.5 - i * 0.34, p = surfPoint(hood, 0, v, 0.02);
      const g = flat([[-0.09, -0.02], [0.08, -0.02], [-0.04, 0.12 - i * 0.008]], 0.045, 0, 0); g.rotateY(-Math.PI / 2);
      armor.add(g, i % 2 ? plate2 : plate, new THREE.Matrix4().makeTranslation(0, p.y, p.z));
    }

    /* ===== the Heavy (tier 2; bots.js shows this part): two tall furnace vents raked back over the shell and a ram of teeth under the eye ===== */
    const heavy = body.part('heavy', 0, -PY, 0), ember = K.glow(0xffa22a), emberHot = K.glow(0xffe9b0);
    for (const s of [-1, 1]) {
      const a = [s * 0.27, 0.72, -0.12], b = [s * 0.42, 1.34, -0.46], at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      heavy.add(rod(a, at(0.45), 0.105, 0.085, 7), iron); heavy.add(rod(at(0.45), at(0.9), 0.066, 0.05, 6), ember); heavy.add(rod(at(0.88), at(1.1), 0.075, 0.09, 7), iron2);
      heavy.add(rod(at(1.09), at(1.13), 0.07, 0.05, 6), emberHot);
      for (const q of [0.55, 0.72]) heavy.add(rod(at(q), at(q + 0.05), 0.084, 0.084, 7), black);
      heavy.add(rod([s * 0.12, 0.34, 0.5], [s * 0.17, 0.42, 0.86], 0.05, 0.004, 5), chrome); heavy.add(rod([s * 0.3, 0.4, 0.42], [s * 0.44, 0.5, 0.74], 0.05, 0.004, 5), chrome);
      heavy.add(rod([s * 0.44, 0.62, 0.1], [s * 0.47, 0.6, -0.3], 0.03, 0.03, 5), ember);                       /* a hot seam along each side */
    }
    heavy.node.visible = false;

    /* ===== legs: thigh (two link plates and a ram) and shin (a blade with a guard and a steel spike) ===== */
    LEGS.forEach((L, i) => {
      const R = new THREE.Matrix4().makeRotationY(Math.atan2(-L.dz, L.dx));
      const th = k.part('thigh' + L.id, L.x, PY, L.z), sh = th.part('shin' + L.id, L.dx * KR, KY, L.dz * KR);
      const a = (g, pt) => th.add(g, pt, R), b = (g, pt) => sh.add(g, pt, R);
      const drum = (add, r, len, x, y, pt) => { const g = new THREE.CylinderGeometry(r, r, len, 8); g.rotateX(Math.PI / 2); g.translate(x, y, 0); add(g, pt); };
      /* thigh */
      drum(a, 0.078, 0.12, 0, 0, iron2);
      for (const z of [-0.043, 0.043]) a(link([0, 0], [KR, KY], 0.055, 0.042, 0.022, z), iron);
      a(link([0.04, 0.085], [KR - 0.03, KY + 0.055], 0.032, 0.024, 0.11, 0), i === 2 ? iron2 : paint);
      a(rod([0.05, -0.055], [0.17, 0.1], 0.028, 0.028, 6), steel); a(rod([0.15, 0.075], [KR - 0.01, KY - 0.09], 0.014, 0.014, 5), chrome);
      /* shin, from the knee */
      const fx = FR - KR, fy = FY - KY;
      drum(b, 0.066, 0.14, 0, 0, iron2); b(rod([0, 0, -0.082], [0, 0, 0.082], 0.028, 0.028, 6), chrome);
      b(rod([-0.01, 0.01], [-0.065, 0.095], 0.024, 0.004, 5), steel);              /* knee spur */
      if (i === 3) {                                                             /* a replacement leg: pipe and hose clamps */
        b(rod([0, -0.02], [0.09, -0.38], 0.042, 0.04, 7), rust2); b(rod([0.09, -0.38], [fx, fy + 0.11], 0.033, 0.03, 7), steel);
        for (const t of [0.14, 0.34]) b(rod([t * 0.23, -t], [t * 0.23 + 0.008, -t - 0.035], 0.053, 0.053, 7), black);
      } else {
        b(flat([[-0.05, 0.02], [0.05, 0.03], [0.1, -0.09], [0.14, -0.33], [fx + 0.03, fy + 0.14], [fx + 0.004, fy + 0.1], [fx - 0.035, fy + 0.12], [0.045, -0.36], [-0.035, -0.12]], 0.052, 0, 0.012), iron);
        b(flat([[-0.015, -0.03], [0.07, -0.03], [0.118, -0.12], [0.148, -0.34], [0.122, -0.45], [0.07, -0.34], [0.01, -0.16]], 0.092, 0, 0.018), i === 1 ? paint2 : paint);
        b(flat([[0.055, -0.25], [0.132, -0.25], [0.14, -0.29], [0.072, -0.3]], 0.098, 0, 0), hazard);
        for (const q of [[0.06, -0.12], [0.11, -0.4]]) b(rod([q[0], q[1], -0.056], [q[0], q[1], 0.056], 0.014, 0.014, 5), chrome);
      }
      b(rod([fx - 0.008, fy + 0.14], [fx, fy], 0.04, 0.003, 6), steel);           /* spike foot, its point on the floor */
      b(rod([fx - 0.012, fy + 0.19], [fx - 0.006, fy + 0.125], 0.045, 0.045, 6), black);
      b(rod([-0.045, -0.04], [0.008, -0.27], 0.016, 0.016, 5), steel);
    });

    return {
      anchors: { muzzle: [0, 0.4, 0.75], eye: [0, EY, EZ + 0.1], core: [0, 0.62, 0] },
      parts: {
        armor: { kit: armor, move: [AM.x, AM.y, AM.z] },
        jawL: { kit: jawL, rot: [0, 0.75, 0] }, jawR: { kit: jawR, rot: [0, -0.75, 0] }
      },
      lights: { eye: body },
      hit: [{ x: 0, y: 0.62, z: -0.04, r: 0.5 }, { x: 0, y: EY, z: 0.55, r: 0.17, crit: true }],
      radius: 0.62, mid: 0.6,
      animate
    };
  }

  /* ---------- animation ---------- */
  const V = () => new THREE.Vector3();
  const vH = V(), vF = V(), vK = V(), vU = V(), vP = V(), vX = V(), vY = V(), vZ = V(), vN = V(), vT = V();
  const mB = new THREE.Matrix4(), qT = new THREE.Quaternion(), qS = new THREE.Quaternion(), qI = new THREE.Quaternion(), eB = new THREE.Euler();

  /* the orientation of a leg segment: x along it, z the normal of the leg's plane */
  function segQuat(dir, normal, out) {
    vX.copy(dir).normalize(); vZ.copy(normal); vY.crossVectors(vZ, vX).normalize(); vZ.crossVectors(vX, vY);
    return out.setFromRotationMatrix(mB.makeBasis(vX, vY, vZ));
  }
  function rig(model) {
    const g = model.group, get = (n) => g.getObjectByName(n);
    const r = { body: get('body'), jawL: get('jawL'), jawR: get('jawR'), armor: get('armor'), legs: [], phase: 0, prev: 0, strike: 9, amp: 0, roll: 0, pitch: 0 };
    r.jawBase = [r.jawL.position.clone(), r.jawR.position.clone()];
    for (const L of LEGS) {
      const th = get('thigh' + L.id), sh = get('shin' + L.id);
      const knee = new THREE.Vector3(L.dx * KR, KY, L.dz * KR), foot = new THREE.Vector3(L.dx * FR, FY, L.dz * FR);
      const n = new THREE.Vector3().crossVectors(foot, UP).normalize();
      const q1 = segQuat(knee, n, new THREE.Quaternion()).invert();
      const q2 = segQuat(foot.clone().sub(knee), n, new THREE.Quaternion()).invert();
      r.legs.push({ L, th, sh, q1, q2 });
    }
    return r;
  }
  /* two-bone solve: hip and foot in robot space; the knee bends up and out */
  function solve(leg, H, F, poleUp) {
    const L = leg.L;
    vU.subVectors(F, H);
    const d = clamp(vU.length(), L2 - L1 + 0.02, L1 + L2 - 0.004);
    vU.normalize();
    const flop = 1 - poleUp;
    vP.set(L.dx * 0.55 * poleUp - L.dz * flop, poleUp + 0.3 * flop, L.dz * 0.55 * poleUp + L.dx * flop); vP.addScaledVector(vU, -vP.dot(vU)).normalize();
    const c = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    vK.copy(H).addScaledVector(vU, L1 * c).addScaledVector(vP, L1 * Math.sqrt(1 - c * c));
    vN.crossVectors(vU, vP).normalize();
    segQuat(vT.subVectors(vK, H), vN, qT).multiply(leg.q1);
    segQuat(vT.copy(vU).multiplyScalar(d).add(H).sub(vK), vN, qS).multiply(leg.q2);
    leg.th.position.copy(H); leg.th.quaternion.copy(qT);
    leg.sh.quaternion.copy(qI.copy(qT).invert().multiply(qS));
  }

  function animate(model, s, dt) {
    const r = model.rig || (model.rig = rig(model));
    dt = dt || 0;
    const t = s.t || 0, seed = (s.seed || 0) * 6.3, rage = !!s.rage, move = clamp(s.move || 0, 0, 1), turn = clamp(s.turn || 0, -1, 1);
    const atk = clamp(s.attack || 0, 0, 1), hit = clamp(s.hit || 0, 0, 1), die = clamp(s.dying || 0, 0, 1);
    const spawn = s.spawn === undefined ? 1 : clamp(s.spawn, 0, 1), charge = clamp(s.charge || 0, 0, 1);
    const air = s.mode === 'leap' || s.mode === 'air' || s.mode === 'dive';

    /* the strike: the wind-up let go from near the top */
    if (r.prev > 0.8 && r.strike > 0.6 && (atk < r.prev - 0.4 || (atk >= 0.999 && r.prev < 0.999))) r.strike = 0;
    r.prev = atk;
    r.strike += dt;
    const S = r.strike < 0.45 ? (r.strike < 0.07 ? r.strike / 0.07 : 1 - smooth((r.strike - 0.07) / 0.38)) : 0;     /* lunge, then settle */
    const leap = s.mode === 'leap';
    const wind = leap ? 0 : smooth(atk * 1.15) * (atk >= 0.999 && r.strike > 0.45 && r.strike < 0.9 ? 0 : 1 - S);
    const shake = (wind * atk + charge * 0.7 + (rage ? 0.35 : 0)) * (1 - die);

    /* gait: a trot by diagonal pairs; turning on the spot steps too */
    const want = Math.max(move, Math.abs(turn) * 0.55) * (1 - wind) * (1 - die);
    r.amp += (want - r.amp) * Math.min(1, dt * 12 || 1);
    r.phase = (r.phase + dt * (rage ? 6.6 : 5.2) * (0.45 + 0.55 * r.amp) * (r.amp > 0.02 ? 1 : 0)) % 1;
    const ph0 = dt > 0 ? r.phase : (t * 5.2) % 1;
    const rise = spawn >= 1 ? 1 : (() => { const x = spawn - 1; return 1 + 2.4 * x * x * x + 1.4 * x * x; })();   /* overshoots as it stands up */

    /* idle: breathing, and a twitchy look around */
    const calm = (1 - r.amp) * (1 - wind);
    const breathe = Math.sin(t * 3.1 + seed) * 0.012 * calm;
    const glance = Math.sin(t * 1.3 + seed) + Math.sin(t * 2.9 + seed * 2);
    const look = (glance > 1.1 ? 0.16 : glance < -1.1 ? -0.16 : 0) * calm;
    const twitch = Math.pow(Math.max(0, Math.sin(t * 2.3 + seed * 3)), 30) * calm;
    r.look = (r.look || 0) + (look - (r.look || 0)) * Math.min(1, dt * 14 || 1);
    r.roll += (-turn * 0.17 - r.roll) * Math.min(1, dt * 8 || 1);

    const bob = Math.abs(Math.sin(ph0 * Math.PI * 2)) * 0.04 * r.amp;
    const fall = smooth(die * 1.7);
    let by = PY + breathe + bob - wind * 0.17 + S * 0.09 + charge * -0.04 - hit * hit * 0.06;
    by += -(1 - rise) * 0.62 - fall * 0.2;
    const bz = -wind * 0.15 + S * 0.3 - hit * 0.11 + r.amp * 0.02;
    const bx = Math.sin(t * 61) * 0.012 * shake + Math.sin(seed * 5) * hit * 0.05;
    const aim = clamp(s.aim || 0, -0.6, 0.6);
    eB.set(-aim * 0.5 - wind * 0.3 + S * 0.28 - hit * 0.28 + r.amp * 0.07 + twitch * 0.05 + fall * 0.22 - (1 - rise) * 0.5 - (air ? 0.25 : 0),
      r.look + Math.sin(ph0 * Math.PI * 2) * 0.07 * r.amp + turn * 0.13 + Math.sin(t * 43) * 0.02 * shake,
      r.roll + Math.sin(ph0 * Math.PI * 2) * 0.045 * r.amp + Math.sin(seed * 3) * hit * 0.22 + Math.sin(t * 53) * 0.025 * shake + fall * (Math.sin(seed) > 0 ? 0.36 : -0.36), 'YXZ');
    r.body.position.set(bx, by, bz);
    r.body.rotation.copy(eB);

    /* legs */
    for (let i = 0; i < 4; i++) {
      const leg = r.legs[i], L = leg.L, front = i < 2;
      vH.set(L.x, 0, L.z).applyEuler(eB); vH.x += bx; vH.y += by; vH.z += bz;
      vF.set(L.x + L.dx * FR, 0, L.z + L.dz * FR);
      /* stride: planted and sliding back, then lifted and thrown forward */
      const ph = (ph0 + L.set * 0.5 + (front ? 0 : 0.04)) % 1, swing = ph > 0.55;
      const x = swing ? (ph - 0.55) / 0.45 : ph / 0.55;
      const stride = swing ? -0.5 + smooth(x) : 0.5 - x;
      vF.z += stride * 0.4 * r.amp * (move > 0.02 ? 1 : 0.15);
      vF.x += stride * 0.2 * turn * r.amp * (front ? -1 : 1);
      vF.y = swing ? Math.sin(x * Math.PI) * 0.17 * r.amp : 0;
      if (!front) { vF.x += L.dx * wind * 0.05; vF.z += L.dz * wind * 0.05 - S * 0.05; }
      else {                                                    /* the warning: front legs come up like a crab squaring off */
        vF.y += wind * 0.42 + S * 0.02;
        vF.x += L.dx * wind * 0.09; vF.z += wind * 0.12 + S * 0.2;
      }
      if (twitch > 0 && i === Math.floor(seed + t * 0.4) % 4) vF.y += twitch * 0.11;
      if (air) { vF.y += leap && front ? 0.36 : 0.22; vF.x -= L.dx * 0.1; vF.z += front ? (leap ? 0.3 : 0.12) : -0.2; }
      if (spawn < 1) { const e = smooth(spawn * 1.25); vF.x = vH.x + (vF.x - vH.x) * (0.3 + 0.7 * e); vF.z = vH.z + (vF.z - vH.z) * (0.3 + 0.7 * e); vF.y = -(1 - e) * 0.3 + Math.sin(e * Math.PI) * 0.16; }
      let pole = 1;
      if (die > 0) {                                            /* comes apart: each leg tears off its hip at its own moment */
        const d = smooth((die - 0.08 - ((i * 0.37 + seed * 0.11) % 1) * 0.25) * 2.2);
        const out = d * (0.22 + 0.07 * ((i * 3) % 4));
        vH.x += L.dx * out; vH.z += L.dz * out; vH.y += (0.09 - vH.y) * d * d;
        vH.y += Math.sin(Math.min(1, d) * Math.PI) * 0.2;
        vF.x += L.dx * d * 0.42; vF.z += L.dz * d * 0.42; vF.y = d * 0.04;
        pole = 1 - clamp(d, 0, 1);
      }
      solve(leg, vH, vF, pole);
    }

    /* pincers: nibble at rest, gape in the wind-up, clap shut on the strike */
    const nib = Math.pow(Math.max(0, Math.sin(t * (rage ? 9 : 4.4) + seed)), 8) * (rage ? 0.4 : 0.18) * calm;
    let open = 0.07 + nib + wind * 0.75 + wind * Math.sin(t * 34) * 0.05 + r.amp * 0.08 + hit * 0.3;
    if (r.strike < 0.45) open = r.strike < 0.07 ? 0.75 * (1 - r.strike / 0.07) - 0.17 * (r.strike / 0.07) : -0.17 + 0.24 * smooth((r.strike - 0.07) / 0.38);
    if (leap && r.strike > 0.1) open = 0.72 + Math.sin(t * 30) * 0.05;                 /* jaws out for the catch */
    const loose = smooth((die - 0.2) * 1.8);
    for (let i = 0; i < 2; i++) {
      const j = i ? r.jawR : r.jawL, sgn = i ? -1 : 1, base = r.jawBase[i];
      let jx = base.x, jy = base.y, jz = base.z;
      if (loose > 0) {
        jx += sgn * loose * 0.2; jz += loose * 0.26;
        vT.set(jx, 0, jz).applyEuler(eB); vP.set(0, 1, 0).applyEuler(eB);
        jy += ((0.05 - by - vT.y) / Math.max(0.5, vP.y) - jy) * loose * loose + Math.sin(loose * Math.PI) * 0.14;
      }
      j.position.set(jx, jy, jz);
      j.rotation.set(-eB.x * loose, sgn * (open + loose * 1.1), sgn * (0.5 - wind * 0.2) * (1 - loose) - eB.z * loose);
    }

    /* tier plates: hidden entirely while tucked away */
    const ap = model.parts && model.parts.armor;
    if (r.armor) r.armor.visible = !!ap && ap.v > 0.02;

    /* the eye: amber; white-hot as it winds up; red when enraged or Heavy; flickers out when dying */
    const list = model.lights && model.lights.eye;
    if (list) {
      let k = 0.92 + Math.sin(t * 5 + seed) * 0.08 + wind * (0.45 + 0.35 * Math.sin(t * (18 + atk * 30))) + charge * 0.5 + S * 0.6 - hit * 0.45;
      k *= smooth(spawn * 1.6 - 0.4);
      if (die > 0) k *= die > 0.65 ? 0.08 : (Math.sin(t * 47) > -0.2 ? 1 - die : 0.15);
      const tier = s.tier || 0, red = rage || tier >= 2;
      for (const m of list) m.color.setRGB(k, k * (red ? 0.42 : tier === 1 ? 1.12 : 1 + wind * 0.25), k * (red ? 0.4 : tier === 1 ? 1.6 : 1));
    }
  }

  SS.kit.register('bot:scuttler', build);
})();
