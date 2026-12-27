'use strict';
/* Robot model 'bot:boss': THE JUNK KING. A giant on two legs, about 4.9 m of dark plate over cable muscle: sloping traps, a small head
   sunk between the shoulders with one slit of cold light, a ram over his right shoulder, a launcher along his left forearm, fists that
   hang below his knees, and a furnace burning behind a cracked breastplate (the weak point). One bent iron band for a crown.
   Robot space: y up, faces +Z (his right is -X), metres, FULL SIZE (no scaling needed).

   HOW HE IS MADE. No primitives: each piece of the body is a surface, a stack of cross-section rings along a spine (surface()), swollen
   where a muscle would be. skin() is the dark flesh under the armour, strand() a cable muscle, plate() a patch of thick armour with
   bevelled, worn edges that lies on the surface and follows its flow. Patches are given by their corners in (u, v): u runs round the
   piece (0 front, + towards +X, PI the back), v runs along its spine.

   animate(model, s, dt) reads s = { t, move, turn, attack, charge, hit, spawn, rage, tier, dying, aim, mode, open?,
   search?, look?, climb?, edgeY?, edgeZ? }. search > 0: the searchlight turns cold white (red when he has you); look (radians, + =
   towards his own left, +X) turns head and searchlight; climb 0..1 during 'enter' hauls him over a wall edge (1 = over: land and roar),
   and edgeY / edgeZ say where that edge is, so his hands take hold of it.
   mode: enter walk sweep slam charge dazed cannon stagger roar leave (contract 17.5).
   It keeps the hit spheres, the muzzle / eye / core anchors and the furnace's weak-point flag in step with the pose, and writes
   s.open (furnace open, 0..1) and s.steps (footfalls so far) back for the brain and the sound. */
(function () {
  const SS = window.SS;
  if (!SS || !SS.kit) return;
  const PI = Math.PI;

  /* ---------- hit spheres. `on` names the piece each one rides on; [lx, ly, lz] is its place in that piece ---------- */
  const HIT = [
    { on: 'torso', l: [0, 0.75, 0.05], r: 0.98 },
    { on: 'torso', l: [0, 0.93, 0.92], r: 0.66, core: true },
    { on: 'head', l: [0, 0.03, 0.08], r: 0.5, crit: true },
    { on: 'torso', l: [0, 1.6, -0.15], r: 0.92 },
    { on: 'capR', l: [-0.42, 0.12, 0.05], r: 0.92 },
    { on: 'armL', l: [0.22, 0.0, 0.0], r: 0.8 },
    { on: 'foreR', l: [0.0, -0.75, 0.0], r: 0.72 },
    { on: 'foreL', l: [0.0, -0.75, 0.0], r: 0.72 },
    { on: 'thighR', l: [0, -0.6, 0], r: 0.6 },
    { on: 'thighL', l: [0, -0.6, 0], r: 0.6 },
    { on: 'shinR', l: [0, -0.45, 0], r: 0.52 },
    { on: 'shinL', l: [0, -0.45, 0], r: 0.52 }
  ];

  /* the skeleton. hips are pelvis-local, shoulders torso-local, elbows and wrists hang down -Y from the joint above */
  const HIP_Y = 2.34, WAIST = 0.24, HIP_X = 0.54, L1 = 1.14, L2 = 1.1, ANKLE = 0.32, FOOT_X = 0.78;
  const SHO = [1.28, 1.5, 0.08], UP = 1.12, FORE = 1.16, HEAD = [0, 1.98, 0.7], CORE = [0, 0.93, 0.98];

  /* =====================================================================================================================
     sculpting
     ===================================================================================================================== */
  const pow = (c, n) => Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
  const cr = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  /* rings: [y, centre x, centre z, half width, depth forward, depth back, squareness]; bumps: [u, v, spread u, spread v, height] */
  function surface(rings, o) {
    o = o || {};
    const n = rings.length - 1, bumps = o.bumps || [], map = o.map;
    const S = {
      raw(u, v, out) {
        const f = Math.max(0, Math.min(1, v)) * n, i = Math.min(n - 1, Math.floor(f)), t = f - i, q = [];
        const A = rings[Math.max(0, i - 1)], B = rings[i], C = rings[i + 1], D = rings[Math.min(n, i + 2)];
        for (let k = 0; k < 7; k++) q.push(cr(A[k] === undefined ? 2.2 : A[k], B[k] === undefined ? 2.2 : B[k], C[k] === undefined ? 2.2 : C[k], D[k] === undefined ? 2.2 : D[k], t));
        const su = Math.sin(u), cu = Math.cos(u);
        let h = 0;
        for (const b of bumps) {
          let du = u - b[0]; du -= Math.round(du / (2 * PI)) * 2 * PI;
          const e = (du / b[2]) * (du / b[2]) + ((v - b[1]) / b[3]) * ((v - b[1]) / b[3]);
          if (e < 9) h += b[4] * Math.exp(-e);
        }
        out[0] = q[1] + pow(su, q[6]) * q[3] + su * h; out[1] = q[0]; out[2] = q[2] + pow(cu, q[6]) * (cu > 0 ? q[4] : q[5]) + cu * h;
        if (map) map(out);
        return out;
      },
      /* a point lifted h off the surface along its normal; the normal is left in S.n */
      n: [0, 0, 0],
      at(u, v, h) {
        const e = 0.012, p = S.raw(u, v, []), a = S.raw(u + e, v, []), b = S.raw(u - e, v, []), c = S.raw(u, Math.min(1, v + e), []), d = S.raw(u, Math.max(0, v - e), []);
        const ax = a[0] - b[0], ay = a[1] - b[1], az = a[2] - b[2], bx = c[0] - d[0], by = c[1] - d[1], bz = c[2] - d[2];
        let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
        const l = (Math.hypot(x, y, z) || 1) * S.sign;
        x /= l; y /= l; z /= l;
        S.n = [x, y, z];
        return [p[0] + x * h, p[1] + y * h, p[2] + z * h];
      },
      sign: 1
    };
    /* which way is out: away from the spine at mid length */
    const c = [0, 0, 0], v = o.probe || 0.5;
    for (let i = 0; i < 8; i++) { const p = S.raw(i * PI / 4, v, []); c[0] += p[0] / 8; c[1] += p[1] / 8; c[2] += p[2] / 8; }
    const q = S.at(PI / 2, v, 0);
    if ((q[0] - c[0]) * S.n[0] + (q[1] - c[1]) * S.n[1] + (q[2] - c[2]) * S.n[2] < 0) S.sign = -1;
    return S;
  }
  /* how dirty each corner is (a factor on its colour), kept from the sculpting until weather() lays it into the vertex colours */
  const TONE = new Map(), spotKey = (part, x, y, z) => part + Math.round(x * 2e3) + ',' + Math.round(y * 2e3) + ',' + Math.round(z * 2e3);
  /* a bag of triangles per paint, mirrored for his right side (s = -1) and shifted into the space of the part that carries them */
  function Clay(kit, s, shift) {
    const bags = new Map(), o = shift || [0, 0, 0];
    return {
      s: s || 1, floor: -1e9,
      tri(paint, a, b, c, out) {
        let bag = bags.get(paint); if (!bag) bags.set(paint, bag = []);
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const dot = (uy * vz - uz * vy) * out[0] + (uz * vx - ux * vz) * out[1] + (ux * vy - uy * vx) * out[2];
        const m = this.s, fl = this.floor, put = (p) => bag.push(p[0] * m - o[0], Math.max(fl, p[1] - o[1]), p[2] - o[2]);
        put(a); if ((dot < 0) !== (m < 0)) { put(c); put(b); } else { put(b); put(c); }
      },
      tone(p, k) { TONE.set(spotKey(kit.node.name, p[0] * this.s - o[0], Math.max(this.floor, p[1] - o[1]), p[2] - o[2]), k); },
      quad(paint, a, b, c, d, out) { this.tri(paint, a, b, c, out); this.tri(paint, a, c, d, out); },
      done() {
        for (const [paint, pts] of bags) {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
          g.computeVertexNormals();
          kit.add(g, paint);
        }
        bags.clear();
      }
    };
  }
  const span = (a, b, n) => { const r = []; for (let i = 0; i <= n; i++) r.push(a + (b - a) * i / n); return r; };
  /* the flesh: the bare surface; hole = [u0, u1, v0, v1] is left open */
  function skin(clay, paint, S, us, vs, h, hole, caps) {
    const P = us.map((u) => vs.map((v) => { const p = S.at(u, v, h || 0); return [p, S.n]; }));
    for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < vs.length - 1; j++) {
      const um = (us[i] + us[i + 1]) / 2, vm = (vs[j] + vs[j + 1]) / 2;
      if (hole && um > hole[0] && um < hole[1] && vm > hole[2] && vm < hole[3]) continue;
      clay.quad(paint, P[i][j][0], P[i + 1][j][0], P[i + 1][j + 1][0], P[i][j + 1][0], P[i][j][1]);
    }
    if (caps) for (const j of [0, vs.length - 1]) { const a = P[0][j][0], b = P[0][j ? j - 1 : 1][0]; for (let i = 1; i < us.length - 2; i++) clay.tri(paint, a, P[i][j][0], P[i + 1][j][0], [a[0] - b[0], a[1] - b[1], a[2] - b[2]]); }
  }
  /* the 8-point patch: corners c00 c10 c11 c01, then the middles of its four edges (left out: straight) */
  function patch(q, p, r) {
    const x = p * 2 - 1, y = r * 2 - 1, c = q, m = [0, 1, 2, 3].map((i) => c[4 + i] || [(c[i][0] + c[(i + 1) % 4][0]) / 2, (c[i][1] + c[(i + 1) % 4][1]) / 2]);
    const w = [(1 - x) * (1 - y) * (-x - y - 1) / 4, (1 + x) * (1 - y) * (x - y - 1) / 4, (1 + x) * (1 + y) * (x + y - 1) / 4, (1 - x) * (1 + y) * (-x + y - 1) / 4,
      (1 - x * x) * (1 - y) / 2, (1 + x) * (1 - y * y) / 2, (1 - x * x) * (1 + y) / 2, (1 - x) * (1 - y * y) / 2];
    let u = 0, v = 0;
    for (let i = 0; i < 4; i++) { u += w[i] * c[i][0] + w[i + 4] * m[i][0]; v += w[i] * c[i][1] + w[i + 4] * m[i][1]; }
    return [u, v];
  }
  const jag = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
  const TWIN = new Map();
  /* a plate of armour. o: h gap under it, th thickness, nu nv, bev bevel, crown swell of the middle, ridge a crease down the middle (across p),
     dent number of blows it took, paints face / edge / wall, seed. A ridge (or spine) is a hard crease: its two flanks are shaded apart */
  function plate(clay, S, q, o) {
    const nu = o.nu || 3, nv = o.nv || 3, th = o.th || 0.08, h = o.h === undefined ? 0.03 : o.h, bev = o.bev || 0.045, seed = o.seed || 1;
    const spot = (p, r, up) => { const w = patch(q, p, r); return S.at(w[0], w[1], up); };
    const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const mid = spot(0.5, 0.5, h);
    const ep = Math.min(0.2, bev / (len(spot(0, 0.5, h), mid) + len(mid, spot(1, 0.5, h)))), er = Math.min(0.2, bev / (len(spot(0.5, 0, h), mid) + len(mid, spot(0.5, 1, h))));
    const ps = [0].concat(span(ep, 1 - ep, nu), [1]), rs = [0].concat(span(er, 1 - er, nv), [1]), blows = [];
    for (let i = 0; i < (o.dent || 0); i++) blows.push([0.15 + 0.7 * jag(seed, i), 0.15 + 0.7 * jag(seed, i + 9), 0.12 + 0.1 * jag(seed, i + 20)]);
    const lift = (p, r) => {
      const x = p * 2 - 1, y = r * 2 - 1;
      let v = th + (o.crown || 0) * (1 - x * x) * (1 - y * y) + (o.ridge || 0) * (1 - Math.abs(x)) + (o.spine || 0) * (1 - Math.abs(y)) + (o.lip || 0) * r * r;
      for (const b of blows) { const e = ((p - b[0]) * (p - b[0]) + (r - b[1]) * (r - b[1])) / (b[2] * b[2]); if (e < 4) v -= 0.05 * Math.exp(-e); }
      return v;
    };
    const G = ps.map((p, i) => rs.map((r, j) => {
      const rim = i === 0 || j === 0 || i === ps.length - 1 || j === rs.length - 1;
      return [spot(p, r, h + lift(p, r) - (rim ? bev * 0.75 : 0)), S.n];
    }));
    /* grime: burnished where the middle stands proud, black toward the seams, streaked across */
    G.forEach((row, i) => row.forEach((g, j) => {
      const p = ps[i], r2 = rs[j], in4 = Math.min(1, Math.min(p, 1 - p, r2, 1 - r2) * 3.2), n = jag(i * 1.7 + seed * 3.1, j * 0.9 + seed);
      clay.tone(g[0], in4 < 0.02 ? 1 : 0.42 + 0.5 * in4 + 0.55 * (n - 0.4) * (0.4 + 0.6 * in4));
    }));
    const I = ps.length - 1, J = rs.length - 1, other = (paint) => { let t = TWIN.get(paint); if (!t) TWIN.set(paint, t = Object.assign({}, paint)); return t; };
    for (let i = 0; i < I; i++) for (let j = 0; j < J; j++) {
      const rim = i === 0 || j === 0 || i === I - 1 || j === J - 1;
      const far = o.ridge ? (ps[i] + ps[i + 1]) / 2 > 0.5 : o.spine ? (rs[j] + rs[j + 1]) / 2 > 0.5 : false, paint = rim ? o.edge : o.face;
      clay.quad(far ? other(paint) : paint, G[i][j][0], G[i + 1][j][0], G[i + 1][j + 1][0], G[i][j + 1][0], G[i][j][1]);
    }
    /* the thickness, down into the shadow under it */
    const c = spot(0.5, 0.5, h + th * 0.5);
    const wall = (i, j, i2, j2) => {
      const a = G[i][j][0], b = G[i2][j2][0], a2 = spot(ps[i], rs[j], h * 0.3 - 0.03), b2 = spot(ps[i2], rs[j2], h * 0.3 - 0.03);
      clay.quad(o.wall, a, b, b2, a2, [(a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1], (a[2] + b[2]) / 2 - c[2]]);
    };
    for (let i = 0; i < I; i++) { wall(i, 0, i + 1, 0); wall(i, J, i + 1, J); }
    for (let j = 0; j < J; j++) { wall(0, j, 0, j + 1); wall(I, j, I, j + 1); }
  }
  /* a bundle swept through points; size(t) gives [half width, half height] of its section; sides 5 or 6 */
  function strand(clay, paint, pts, size, sides, steps, sq, open) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal'), n = steps || 6, m = sides || 5;
    const rings = [], x = new THREE.Vector3(), y = new THREE.Vector3(), ref = new THREE.Vector3(0.31, 0.2, 0.93);
    let mids = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, c = curve.getPoint(t), d = curve.getTangent(t), r = size(t);
      if (i === 0) y.copy(ref);
      y.addScaledVector(d, -y.dot(d)).normalize(); x.crossVectors(y, d).normalize();
      const ring = [];
      for (let k = 0; k < m; k++) { const a = (k + 0.5) / m * 2 * PI, ca = pow(Math.cos(a), sq || 2), sa = pow(Math.sin(a), sq || 2); ring.push([c.x + x.x * ca * r[0] + y.x * sa * r[1], c.y + x.y * ca * r[0] + y.y * sa * r[1], c.z + x.z * ca * r[0] + y.z * sa * r[1]]); }
      rings.push(ring); mids.push([c.x, c.y, c.z, d.x, d.y, d.z]);
    }
    for (let i = 0; i < n; i++) for (let k = 0; k < m; k++) {
      const a = rings[i][k], b = rings[i][(k + 1) % m], c = rings[i + 1][(k + 1) % m], d = rings[i + 1][k], o = mids[i];
      clay.quad(paint, a, b, c, d, [(a[0] + b[0]) / 2 - o[0], (a[1] + b[1]) / 2 - o[1], (a[2] + b[2]) / 2 - o[2]]);
    }
    if (!open) for (const e of [0, n]) { const o = mids[e], sg = e ? 1 : -1; for (let k = 1; k < m - 1; k++) clay.tri(paint, rings[e][0], rings[e][k], rings[e][k + 1], [o[3] * sg, o[4] * sg, o[5] * sg]); }
  }
  /* scars: gouges side by side, each a torn sliver: a bright cut with its dark lip; and chips, flakes of paint gone down to the iron */
  function scar(clay, bright, dark, S, u, v, h, du, dv, n) {
    for (let i = 0; i < n; i++) {
      const k = jag(i + u * 5, v * 9), a = u + i * dv * 0.45 + 0.1 * k, b = v - i * du * 0.05 * (0.6 + k), l = 0.45 + 0.75 * jag(i, u * 9), w = 0.007 + 0.007 * k;
      const A = S.at(a, b, h), n0 = S.n, M = S.at(a + du * 0.45 * l, b + dv * (0.35 + 0.2 * k) * l, h), Z = S.at(a + du * l, b + dv * l, h);
      const d = [Z[0] - A[0], Z[1] - A[1], Z[2] - A[2]], c = [d[1] * n0[2] - d[2] * n0[1], d[2] * n0[0] - d[0] * n0[2], d[0] * n0[1] - d[1] * n0[0]], q = Math.hypot(c[0], c[1], c[2]) || 1;
      const off = (t, up) => [M[0] + c[0] / q * t + n0[0] * up, M[1] + c[1] / q * t + n0[1] * up, M[2] + c[2] / q * t + n0[2] * up];
      clay.quad(dark, A, off(-w * 2.2, 0), Z, off(w * 1.4, 0), n0); clay.quad(bright, A, off(-w * 0.4, 0.006), Z, off(w * 1.3, 0.006), n0);
    }
  }
  function chip(clay, paint, S, u, v, h, size, seed) {
    const n = 5, c = S.at(u, v, h), N = S.n, ring = [];
    for (let i = 0; i < n; i++) { const a = i / n * PI * 2 + seed, k = size * (0.5 + 0.8 * jag(seed, i)); ring.push(S.at(u + Math.sin(a) * k * 1.6, v + Math.cos(a) * k * 0.55, h)); }
    for (let i = 0; i < n; i++) clay.tri(paint, c, ring[i], ring[(i + 1) % n], N);
  }
  /* cable muscle: strands lying on a surface from v0 to v1, thick in the belly */
  function muscle(clay, paint, S, us, v0, v1, r, h, twist) {
    us.forEach((u, i) => {
      const pts = []; for (let k = 0; k <= 3; k++) pts.push(S.at(u + (twist || 0) * k / 3, v0 + (v1 - v0) * k / 3, (h || 0) + Math.sin(PI * k / 3) * r * 0.4));
      strand(clay, Array.isArray(paint) ? paint[i % paint.length] : paint, pts, (t) => { const w = r * (0.45 + 0.65 * Math.sin(PI * Math.min(1, Math.max(0, t)))); return [w, w]; }, 4, 4, 2, true);
    });
  }
  /* a five-sided bolt head standing on a surface */
  function bolt(clay, paint, S, u, v, h, r) {
    const c = S.at(u, v, h), n = S.n, a = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let x = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]]; const l = Math.hypot(x[0], x[1], x[2]); x = x.map((e) => e / l);
    const y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
    const ring = (rr, up) => { const o = []; for (let k = 0; k < 5; k++) { const q = k * PI * 0.4, cc = Math.cos(q) * rr, s = Math.sin(q) * rr; o.push([c[0] + x[0] * cc + y[0] * s + n[0] * up, c[1] + x[1] * cc + y[1] * s + n[1] * up, c[2] + x[2] * cc + y[2] * s + n[2] * up]); } return o; };
    const A = ring(r, 0), B = ring(r * 0.8, r * 0.7);
    for (let k = 0; k < 5; k++) { const j = (k + 1) % 5; clay.quad(paint, A[k], A[j], B[j], B[k], [A[k][0] + A[j][0] - 2 * c[0], A[k][1] + A[j][1] - 2 * c[1], A[k][2] + A[j][2] - 2 * c[2]]); }
    for (let k = 1; k < 4; k++) clay.tri(paint, B[0], B[k], B[k + 1], n);
  }
  /* a line drawn on a plate: a groove (dark) or a weld (a rough raised bead) */
  function line(clay, paint, S, uv, h, w, up) {
    const P = uv.map((q, i) => {
      const p = S.at(q[0], q[1], h), n = S.n, a = uv[Math.max(0, i - 1)], b = uv[Math.min(uv.length - 1, i + 1)], A = S.at(a[0], a[1], h), B = S.at(b[0], b[1], h);
      const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], c = [d[1] * n[2] - d[2] * n[1], d[2] * n[0] - d[0] * n[2], d[0] * n[1] - d[1] * n[0]], l = Math.hypot(c[0], c[1], c[2]) || 1, k = w * (up ? 0.75 + 0.5 * jag(i, w * 99) : 1);
      return { l: [p[0] - c[0] / l * k, p[1] - c[1] / l * k, p[2] - c[2] / l * k], r: [p[0] + c[0] / l * k, p[1] + c[1] / l * k, p[2] + c[2] / l * k], t: [p[0] + n[0] * up, p[1] + n[1] * up, p[2] + n[2] * up], n, c };
    });
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1];
      if (!up) clay.quad(paint, a.l, a.r, b.r, b.l, a.n);
      else { clay.quad(paint, a.l, a.t, b.t, b.l, a.n); clay.quad(paint, a.t, a.r, b.r, b.t, a.n); }
    }
  }

  SS.kit.register('bot:boss', function (k, K) {
    k.own();
    /* one dark metal does nearly all the work; the accent is old oxide red; every solid paint is a 'metal' one, so a piece is ONE mesh */
    const iron = K.metal(0x25262b, { rough: 0.6, metal: 0.6, wear: 1, grain: 3 });       /* the plates */
    const iron2 = K.metal(0x3a3b42, { rough: 0.62, metal: 0.55, wear: 1, grain: 3 });      /* the plates that lie on top */
    const edge = K.metal(0x7a7f88, { rough: 0.4, metal: 0.8, wear: 1, grain: 3 });        /* bevels, rubbed bright */
    const shade = K.metal(0x07080a, { rough: 0.9, metal: 0.1, wear: 0 });                 /* the thickness of a plate, cavities */
    const flesh = K.metal(0x0d0e11, { rough: 0.72, metal: 0.25, wear: 0.2, grain: 1 });   /* under the armour */
    const cord = K.metal(0x1b1c20, { rough: 0.6, metal: 0.3, wear: 0.3, grain: 1 });      /* cable muscle */
    const cord2 = K.metal(0x3a2a22, { rough: 0.7, metal: 0.35, wear: 0.3, grain: 1 });
    const steel = K.metal(0xa3a8b0, { rough: 0.3, metal: 0.9 }), stud = K.metal(0x55585f, { rough: 0.5, metal: 0.6 });
    const red = K.metal(0x6a150d, { rough: 0.68, metal: 0.25, wear: 1, grain: 3 });
    const crownP = K.metal(0x5a4a2e, { rough: 0.55, metal: 0.6, wear: 1, grain: 3 });
    const weld = K.metal(0x6d5f55, { rough: 0.5, metal: 0.7, wear: 0.4 });
    const hot = K.glow(0xff6a10), white = K.glow(0xffd58a), ember = K.glow(0xc22f04), coal = K.glow(0x3a0d02), eyeG = K.glow(0x9fd8ff), eyeC = K.glow(0xf4fbff);
    const A = (o) => Object.assign({ face: iron, edge, wall: shade }, o), B = (o) => Object.assign({ face: iron2, edge, wall: shade }, o), R = (o) => Object.assign({ face: red, edge, wall: shade }, o);
    const pt = (S, u, v, h) => S.at(u, v, h);

    /* ================= pelvis (pivot at the hips) ================= */
    const pelvis = k.part('pelvis', 0, HIP_Y, 0);
    const SP = surface([[0.46, 0, 0.02, 0.6, 0.42, 0.42], [0.2, 0, 0, 0.7, 0.48, 0.52], [-0.05, 0, -0.03, 0.76, 0.46, 0.6], [-0.32, 0, -0.02, 0.6, 0.42, 0.5], [-0.58, 0, 0, 0.3, 0.3, 0.32], [-0.68, 0, 0, 0.12, 0.14, 0.14]]);
    let c = Clay(pelvis, 1);
    skin(c, flesh, SP, span(-PI, PI, 12), span(0, 1, 4), 0);
    plate(c, SP, [[-0.7, 0.14], [0.7, 0.14], [0.42, 0.66], [-0.42, 0.66], [0, 0.11], [0.6, 0.45], [0, 0.8], [-0.6, 0.45]], B({ h: 0.07, th: 0.09, ridge: 0.09, nu: 4, nv: 2, dent: 2, seed: 3 }));   /* the guard */
    plate(c, SP, [[PI - 0.55, 0.12], [PI + 0.55, 0.12], [PI + 0.36, 0.72], [PI - 0.36, 0.72], [PI, 0.08], null, [PI, 0.86], null], A({ h: 0.06, th: 0.09, ridge: 0.06, nu: 2, nv: 2 }));
    c.done();
    for (const s of [1, -1]) {
      c = Clay(pelvis, s);
      plate(c, SP, [[0.72, 0.08], [1.72, 0.04], [1.66, 0.6], [0.6, 0.5], [1.2, 0.02], null, [1.1, 0.66], null], A({ h: 0.09, th: 0.09, ridge: 0.07, nu: 4, nv: 2, dent: 1, seed: 5 + s }));      /* hip plates */
      plate(c, SP, [[1.8, 0.05], [2.6, 0.12], [2.62, 0.58], [1.76, 0.62]], B({ h: 0.07, th: 0.08, ridge: 0.07, nu: 2, nv: 2 }));
      c.done();
    }

    /* ================= torso (pivot at the waist) ================= */
    const torso = k.part('torso', 0, HIP_Y + WAIST, 0);
    const ST = surface([[-0.22, 0, 0.0, 0.57, 0.4, 0.4], [0.18, 0, 0.03, 0.63, 0.46, 0.42], [0.58, 0, 0.08, 0.86, 0.62, 0.54], [1.0, 0, 0.13, 1.16, 0.78, 0.7, 2.4], [1.36, 0, 0.12, 1.32, 0.74, 0.86, 2.4],
      [1.7, 0, 0.04, 1.24, 0.6, 0.92], [2.02, 0, 0.02, 0.86, 0.46, 0.86], [2.28, 0, 0.1, 0.42, 0.3, 0.6]],
    { bumps: [[1.6, 0.86, 0.75, 0.12, 0.2], [-1.6, 0.86, 0.75, 0.12, 0.2], [PI - 0.7, 0.66, 0.5, 0.16, 0.12], [PI + 0.7, 0.66, 0.5, 0.16, 0.12]] });
    const V0 = 0.35, V1 = 0.62, U1 = 0.52, side = span(U1, 2 * PI - U1, 14), us = side.concat(span(-U1, U1, 3).slice(1).map((u) => u + 2 * PI)), vs = [0, 0.17, V0, 0.48, V1, 0.76, 0.9, 1];
    c = Clay(torso, 1);
    skin(c, flesh, ST, us, vs, 0, [2 * PI - U1, 2 * PI + U1, V0, V1]);
    /* the furnace is a real hole in his chest: walls going in to a back wall of coals */
    const rimPts = [], hu = span(-U1, U1, 4), hv = span(V0, V1, 3);
    hu.forEach((u) => rimPts.push([u, V0])); hv.slice(1).forEach((v) => rimPts.push([U1, v])); hu.slice(0, -1).reverse().forEach((u) => rimPts.push([u, V1])); hv.slice(1, -1).reverse().forEach((v) => rimPts.push([-U1, v]));
    const outR = rimPts.map((q) => pt(ST, q[0], q[1], 0)), inR = outR.map((p) => [p[0] * 0.82, CORE[1] + (p[1] - CORE[1]) * 0.8, 0.42]);
    outR.forEach((p, i) => { const j = (i + 1) % outR.length; c.quad(shade, p, outR[j], inR[j], inR[i], [-p[0], CORE[1] - p[1], 0.1]); });
    /* the lip round it and the bars before it */
    for (let i = 0; i < 3; i++) {
      const x = -0.36 + i * 0.36;
      strand(c, i === 1 ? iron2 : cord2, [[x * 1.05, 0.5, 0.72], [x * 0.95, 0.75, 0.86], [x * 0.95, 1.1, 0.86], [x * 1.05, 1.4, 0.74]], () => [0.045, 0.06], 5, 4);
    }
    /* back: a spine of overlapping blades, low to high */
    for (let i = 0; i < 6; i++) {
      const v = 0.05 + i * 0.13, w = 0.14 + 0.1 * Math.sin(PI * i / 5);
      plate(c, ST, [[PI - w, v], [PI + w, v], [PI + w * 0.8, v + 0.15], [PI - w * 0.8, v + 0.15], [PI, v - 0.02], null, [PI, v + 0.17], null], (i % 2 ? A : B)({ h: 0.1, th: 0.07, ridge: 0.09, lip: 0.07, nu: 2, nv: 2, bev: 0.03 }));
    }
    c.done();
    for (const s of [1, -1]) {
      c = Clay(torso, s);
      /* waist: cable muscle showing between belly and ribs */
      muscle(c, [cord, cord2, cord], ST, [0.74, 1.05, 1.36, 1.67, 2.1, 2.55], 0.0, 0.32, 0.09, 0.01, 0.1);
      /* belly: two columns of heavy segments, each tucked under the one above */
      for (let i = 0; i < 2; i++) plate(c, ST, [[0.045, 0.02 + i * 0.145], [0.62 - i * 0.02, 0.035 + i * 0.145], [0.66, 0.175 + i * 0.15], [0.045, 0.185 + i * 0.15]], (i ? A : B)({ h: 0.05 + i * 0.03, th: 0.07, crown: 0.06, nu: 3, nv: 2, seed: i + s }));
      /* ribs: slanted, overlapping, sweeping back and up */
      for (let i = 0; i < 3; i++) {
        const v = 0.23 + i * 0.11;
        plate(c, ST, [[0.76 - i * 0.03, v], [1.95, v + 0.085], [2.0, v + 0.22], [0.72 - i * 0.03, v + 0.12], [1.35, v + 0.03], null, [1.35, v + 0.16], null], (i % 2 ? B : A)({ h: 0.05 + i * 0.012, th: 0.06, spine: 0.05, lip: 0.05, nu: 4, nv: 2, bev: 0.035, dent: 1, seed: i * 3 + s }));
      }
      /* collar: from the throat out over the shoulder joint */
      plate(c, ST, [[0.1, 0.72], [1.18, 0.69], [1.3, 0.83], [0.2, 0.88], [0.6, 0.665], [1.3, 0.76], [0.7, 0.88], null], B({ h: 0.1, th: 0.1, crown: 0.04, nu: 5, nv: 2, dent: 2, seed: 20 + s }));
      /* traps: the slope from neck to shoulder */
      plate(c, ST, [[0.95, 0.86], [1.62, 0.74], [2.2, 0.77], [1.85, 0.93], [1.25, 0.78], [1.95, 0.74], [2.05, 0.86], [1.25, 0.92]], A({ h: 0.09, th: 0.12, crown: 0.06, ridge: 0.1, nu: 4, nv: 2, dent: 2, seed: 31 + s }));
      plate(c, ST, [[2.3, 0.75], [2.9, 0.77], [2.78, 0.92], [2.12, 0.92]], B({ h: 0.07, th: 0.09, ridge: 0.06, nu: 2, nv: 2 }));
      /* back: shoulder blade and the long wing under the arm */
      plate(c, ST, [[1.95, 0.52], [2.88, 0.46], [2.84, 0.76], [1.86, 0.74], [2.45, 0.46], null, [2.35, 0.78], null], A({ h: 0.09, th: 0.11, crown: 0.04, ridge: 0.11, nu: 4, nv: 2, dent: 2, seed: 41 + s }));
      plate(c, ST, [[2.02, 0.26], [2.8, 0.14], [2.88, 0.46], [2.0, 0.52], null, null, [2.45, 0.47], [1.95, 0.4]], B({ h: 0.05, th: 0.08, ridge: 0.08, nu: 2, nv: 2, dent: 1, seed: 47 + s }));
      /* frame of the furnace, seen when the breast is open */
      plate(c, ST, [[0.5, 0.33], [0.7, 0.35], [0.7, 0.66], [0.5, 0.64]], B({ h: 0.0, th: 0.07, nu: 1, nv: 4, bev: 0.03 }));
      for (const q of [[0.42, 0.785, 0.2], [0.8, 0.77, 0.21], [1.08, 0.765, 0.2]]) bolt(c, stud, ST, q[0], q[1], q[2], 0.036);
      line(c, shade, ST, [[2.1, 0.6], [2.4, 0.57], [2.75, 0.57]], 0.305, 0.013, 0);
      /* exhaust slots behind the shoulders */
      for (let i = 0; i < 3; i++) strand(c, i === 1 ? iron2 : iron, [[0.62 + i * 0.13, 1.72 - i * 0.05, -0.72], [0.66 + i * 0.14, 1.98 - i * 0.06, -0.9], [0.68 + i * 0.15, 2.16 - i * 0.09, -1.06]], (t) => [0.055, 0.1 + 0.03 * t], 6, 2, 4);
      /* the neck: thick cords from the traps into the skull */
      for (let i = 0; i < 3; i++) { const a = 0.5 + i * 0.62; strand(c, i % 2 ? cord2 : cord, [[Math.sin(a) * 0.52, 1.84 + i * 0.03, 0.12 + Math.cos(a) * 0.38], [Math.sin(a) * 0.36, 2.05, 0.32 + Math.cos(a) * 0.3], [Math.sin(a) * 0.24, 2.2, 0.52 + Math.cos(a) * 0.2]], () => [0.11, 0.11], 5, 2, 2, true); }
      c.done();
    }
    c = Clay(torso, 1);
    strand(c, flesh, [[0, 1.9, -0.25], [0, 2.02, 0.2], [0, 1.98, 0.62]], (t) => [0.62 - 0.36 * t, 0.42 - 0.18 * t], 8, 3);
    c.done();
    /* the coals: a broken, lumpy bed of light, not a ball */
    const core = torso.part('core', CORE[0], CORE[1], 0.44);
    c = Clay(core, 1);
    {
      const n = 8, m = 5, P = [];
      for (let i = 0; i <= n; i++) { P.push([]); for (let j = 0; j <= m; j++) { const x = (i / n * 2 - 1), y = (j / m * 2 - 1); P[i].push([x * 0.62 + (jag(i, j) - 0.5) * 0.08, y * 0.4 + (jag(j, i + 7) - 0.5) * 0.08, 0.03 + 0.26 * (1 - x * x) * (1 - y * y) * (0.4 + jag(i * 3, j)) ]); } }
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        const h = (P[i][j][2] + P[i + 1][j + 1][2]) / 2 + (jag(i, j + 40) - 0.5) * 0.12, p = h > 0.2 ? white : h > 0.11 ? hot : h > 0.05 ? ember : coal;
        c.quad(p, P[i][j], P[i + 1][j], P[i + 1][j + 1], P[i][j + 1], [0, 0, 1]);
      }
    }
    c.done();

    /* the breastplate: two halves hinged at the outside, broken into slabs, the fire showing through the cracks even when shut */
    const doors = {};
    for (const s of [1, -1]) {
      const hinge = [s * 0.92, CORE[1], 0.72], d = torso.part(s < 0 ? 'doorR' : 'doorL', hinge[0], hinge[1], hinge[2]);
      c = Clay(d, s, hinge);
      const j = s < 0 ? 1 : 0;      /* the crack runs crooked: the two halves are not twins */
      plate(c, ST, j ? [[0.03, 0.5], [0.82, 0.5], [0.98, 0.72], [0.12, 0.74], [0.4, 0.475], [0.98, 0.6], [0.5, 0.745], [0.16, 0.62]] : [[0.13, 0.53], [0.82, 0.5], [0.98, 0.72], [0.07, 0.74], [0.4, 0.485], [0.98, 0.6], [0.5, 0.745], [0.03, 0.62]],
        A({ h: 0.12, th: 0.17, spine: 0.1, crown: 0.02, nu: 4, nv: 2, bev: 0.055, dent: 2, seed: 60 + s }));      /* the breast itself */
      plate(c, ST, j ? [[0.1, 0.4], [0.76, 0.395], [0.78, 0.475], [0.06, 0.475], [0.4, 0.375], null, [0.4, 0.45], null] : [[0.04, 0.41], [0.76, 0.395], [0.78, 0.475], [0.13, 0.5], [0.4, 0.375], null, [0.4, 0.465], null],
        B({ h: 0.12, th: 0.1, crown: 0.05, nu: 4, nv: 2, dent: 1, seed: 63 + s }));
      plate(c, ST, j ? [[-0.03, 0.32], [0.66, 0.315], [0.72, 0.38], [0.05, 0.385], [0.35, 0.29], null, [0.38, 0.36], null] : [[0.09, 0.325], [0.66, 0.315], [0.72, 0.38], [0.02, 0.39], [0.35, 0.29], null, [0.38, 0.36], null],
        A({ h: 0.12, th: 0.1, crown: 0.04, nu: 4, nv: 2, seed: 66 + s }));
      line(c, shade, ST, [[0.3, 0.52], [0.42, 0.565], [0.4, 0.6]], 0.375, 0.014, 0);
      for (const q of [[0.74, 0.545], [0.86, 0.68]]) bolt(c, stud, ST, q[0], q[1], 0.32, 0.036);
      scar(c, edge, shade, ST, j ? 0.35 : 0.5, 0.64, 0.385, 0.28, -0.07, 3);
      c.done();
      doors[s] = d;
    }

    /* ================= the head: small, sunk, one slit of light ================= */
    const head = torso.part('head', HEAD[0], HEAD[1], HEAD[2]);
    const HR = [[-0.4, 0, 0.12, 0.13, 0.2, 0.16], [-0.27, 0, 0.06, 0.23, 0.31, 0.24], [-0.1, 0, 0.02, 0.29, 0.35, 0.32], [0.06, 0, 0, 0.31, 0.34, 0.36], [0.2, 0, -0.02, 0.3, 0.32, 0.36], [0.33, 0, -0.05, 0.22, 0.24, 0.28], [0.4, 0, -0.07, 0.1, 0.12, 0.14]];
    const SH = surface(HR);
    c = Clay(head, 1);
    skin(c, shade, SH, span(-PI, PI, 10), span(0, 1, 5), 0);
    /* the brow: one heavy slab that hangs over the slit, lower in the middle */
    plate(c, SH, [[-1.25, 0.7], [1.25, 0.7], [1.0, 0.84], [-1.0, 0.84], [0, 0.54], [1.3, 0.77], [0, 0.86], [-1.3, 0.77]], A({ h: 0.05, th: 0.08, ridge: 0.05, nu: 6, nv: 2, dent: 1, bev: 0.03, seed: 71 }));
    plate(c, SH, [[-0.95, 0.8], [0.95, 0.8], [0.7, 0.99], [-0.7, 0.99]], B({ h: 0.03, th: 0.06, ridge: 0.05, nu: 4, nv: 2, bev: 0.025 }));
    plate(c, SH, [[1.35, 0.3], [2 * PI - 1.35, 0.3], [2 * PI - 1.1, 0.97], [1.1, 0.97], [PI, 0.12], null, [PI, 0.99], null], A({ h: 0.03, th: 0.07, spine: 0.03, nu: 6, nv: 2, bev: 0.03 }));
    c.done();
    for (const s of [1, -1]) {
      c = Clay(head, s);
      plate(c, SH, [[0.07, 0.17], [1.25, 0.3], [1.4, 0.57], [0.1, 0.4], [0.7, 0.2], [1.4, 0.44], [0.8, 0.5], [0.06, 0.3]], B({ h: 0.04, th: 0.07, crown: 0.04, nu: 4, nv: 2, bev: 0.025, seed: 77 }));   /* cheeks */
      line(c, shade, SH, [[0.5, 0.42], [0.72, 0.28]], 0.158, 0.012, 0); line(c, shade, SH, [[0.75, 0.43], [0.95, 0.31]], 0.156, 0.012, 0);
      bolt(c, stud, SH, 1.18, 0.42, 0.11, 0.03);
      c.done();
    }
    /* the crown: one bent band of iron with a torn upper edge, one piece bent up out of it, sitting crooked */
    c = Clay(head, 1);
    {
      const n = 17, P = [];
      for (let i = 0; i <= n; i++) {
        const a = 0.35 + i / n * (2 * PI - 0.55), bend = 1 + 0.06 * Math.sin(a * 2 + 0.6) + 0.07 * (jag(i, 3) - 0.5), rx = 0.43 * bend, rz = 0.47 * bend, tilt = Math.sin(a) * 0.06 - Math.cos(a) * 0.03;
        const top = [0.1, 0.09, 0.2, 0.11, 0.05, 0.06, 0.17, 0.1, 0.09, 0.23, 0.12, 0.08, 0.28, 0.2, 0.08, 0.19, 0.1, 0.08][i], y = 0.27 + tilt, sx = Math.sin(a), cz = Math.cos(a);
        P.push([[sx * rx, y, cz * rz - 0.03], [sx * rx * 1.13, y + top, cz * rz * 1.13 - 0.02], [sx * (rx - 0.035), y, cz * (rz - 0.035) - 0.02], [sx * (rx * 1.13 - 0.03), y + top, cz * (rz * 1.13 - 0.03) - 0.02], [sx, 0, cz]]);
      }
      for (let i = 0; i < n; i++) {
        const a = P[i], b = P[i + 1], o = a[4];
        c.quad(crownP, a[0], b[0], b[1], a[1], o); c.quad(shade, a[2], b[2], b[3], a[3], [-o[0], 0, -o[2]]);
        c.quad(steel, a[1], b[1], b[3], a[3], [0, 1, 0]); c.quad(crownP, a[0], b[0], b[2], a[2], [0, -1, 0]);
      }
      for (const e of [0, n]) c.quad(steel, P[e][0], P[e][1], P[e][3], P[e][2], [e ? -1 : 1, 0, 0]);
    }
    c.done();
    /* the jaw: a hinged guard, slotted; it drops when he roars */
    const jaw = head.part('jaw', 0, -0.12, 0.0);
    c = Clay(jaw, 1, [0, -0.12, 0]);
    plate(c, SH, [[-0.85, 0.02], [0.85, 0.02], [1.05, 0.26], [-1.05, 0.26], [0, -0.02], null, [0, 0.33], null], A({ h: 0.075, th: 0.09, ridge: 0.09, nu: 6, nv: 2, bev: 0.028, seed: 80 }));
    for (let i = -2; i <= 2; i++) line(c, shade, SH, [[i * 0.17, 0.07], [i * 0.19, 0.2]], 0.255 - Math.abs(i) * 0.026, 0.014, 0);
    c.done();
    /* the glare: a thin bent slit, brightest off its middle */
    const lamp = head.part('lamp', 0, 0, 0);
    c = Clay(lamp, 1);
    {
      const n = 8, us2 = span(-0.98, 0.98, n), y = (u, up) => 0.475 + Math.abs(u) * 0.085 + (up ? 0.05 : -0.035) * (1 - 0.5 * Math.abs(u));
      for (let i = 0; i < n; i++) { const a = us2[i], b = us2[i + 1]; c.quad(eyeG, pt(SH, a, y(a, 0), 0.05), pt(SH, b, y(b, 0), 0.05), pt(SH, b, y(b, 1), 0.05), pt(SH, a, y(a, 1), 0.05), [Math.sin(a), 0, Math.cos(a)]); }
      for (let i = 2; i < 6; i++) { const a = us2[i] * 0.8, b = us2[i + 1] * 0.8, m = (u, up) => 0.487 + Math.abs(u) * 0.085 + up * 0.016; c.quad(eyeC, pt(SH, a, m(a, -1), 0.058), pt(SH, b, m(b, -1), 0.058), pt(SH, b, m(b, 1), 0.058), pt(SH, a, m(a, 1), 0.058), [0, 0, 1]); }
    }
    c.done();

    /* ================= arms: shoulder at the pivot, hanging down -Y; written for his left (+X out) and mirrored ================= */
    const SA = surface([[0.2, 0, 0, 0.24, 0.26, 0.26], [0.0, 0.02, 0, 0.37, 0.38, 0.4], [-0.35, 0.04, 0.02, 0.4, 0.44, 0.42], [-0.7, 0.02, 0.02, 0.36, 0.4, 0.38], [-1.02, 0, 0, 0.3, 0.29, 0.33], [-1.25, 0, 0, 0.22, 0.22, 0.24]]);
    const SF = surface([[0.16, 0, 0, 0.24, 0.24, 0.26], [-0.06, 0.03, 0, 0.38, 0.36, 0.42, 2.6], [-0.3, 0.06, 0.02, 0.46, 0.46, 0.46, 3], [-0.62, 0.05, 0.02, 0.44, 0.45, 0.43, 3], [-0.95, 0.02, 0.01, 0.39, 0.4, 0.38, 2.8], [-1.2, 0, 0, 0.31, 0.33, 0.31, 2.6]]);
    const arms = {}, fores = {}, hands = {};
    for (const s of [1, -1]) {
      const N = s < 0 ? 'R' : 'L', arm = torso.part('arm' + N, s * SHO[0], SHO[1], SHO[2]); arms[s] = arm;
      c = Clay(arm, s);
      skin(c, flesh, SA, span(-PI, PI, 8), span(0, 1, 4), 0);
      muscle(c, [cord, cord, cord2], SA, [-0.6, -0.05, 0.45], 0.18, 0.92, 0.13, 0.03, 0.12);                 /* biceps */
      muscle(c, cord, SA, [-1.2, -1.9], 0.12, 0.9, 0.12, 0.02, -0.1);
      plate(c, SA, [[0.75, 0.42], [2.2, 0.42], [1.9, 0.9], [0.95, 0.84], [1.5, 0.38], [2.15, 0.65], [1.45, 0.94], [0.72, 0.62]], B({ h: 0.05, th: 0.08, ridge: 0.07, nu: 2, nv: 2, dent: 1, seed: 90 + s }));
      plate(c, SA, [[2.35, 0.3], [3.5, 0.34], [3.4, 0.82], [2.3, 0.86], null, null, [2.85, 0.9], null], A({ h: 0.04, th: 0.08, ridge: 0.08, nu: 2, nv: 2 }));
      if (s > 0) {
        /* his left shoulder: three lames, the top one over the next, each drawn down to a blunt point outside */
        const SD = surface([[0.5, -0.2, 0, 0.16, 0.3, 0.32], [0.38, -0.06, 0, 0.44, 0.52, 0.56, 2.6], [0.12, 0.06, 0, 0.6, 0.64, 0.66, 2.8], [-0.16, 0.1, 0, 0.64, 0.64, 0.66, 2.8], [-0.46, 0.1, 0.01, 0.58, 0.57, 0.57, 2.6], [-0.76, 0.08, 0.02, 0.5, 0.49, 0.49, 2.4]]);
        skin(c, shade, SD, span(-0.5, PI + 0.5, 6), span(0.1, 0.8, 2), -0.05, null, true);
        plate(c, SD, [[-0.1, 0.62], [PI + 0.1, 0.62], [PI - 0.05, 0.93], [0.05, 0.93], [PI / 2, 0.6], null, [PI / 2, 1.0], null], A({ h: 0.0, th: 0.08, ridge: 0.17, lip: 0.07, nu: 4, nv: 2, dent: 2, seed: 101 }));
        plate(c, SD, [[-0.32, 0.38], [PI + 0.32, 0.38], [PI + 0.18, 0.7], [-0.18, 0.7], [PI / 2, 0.36], null, [PI / 2, 0.78], null], B({ h: 0.05, th: 0.09, ridge: 0.17, lip: 0.07, nu: 4, nv: 2, dent: 3, seed: 102 }));
        plate(c, SD, [[-0.4, 0.06], [PI / 2 - 0.12, 0.02], [PI / 2 - 0.12, 0.53], [-0.45, 0.43]], A({ h: 0.1, th: 0.11, lip: 0.07, spine: 0.07, nu: 3, nv: 2, dent: 3, seed: 103 }));
        plate(c, SD, [[PI / 2 + 0.12, 0.02], [PI + 0.4, 0.06], [PI + 0.45, 0.43], [PI / 2 + 0.12, 0.53]], B({ h: 0.1, th: 0.11, lip: 0.07, spine: 0.07, nu: 3, nv: 2, dent: 3, seed: 104 }));
        plate(c, SD, [[PI / 2 - 0.2, -0.0], [PI / 2 + 0.2, -0.0], [PI / 2 + 0.13, 0.7], [PI / 2 - 0.13, 0.7]], A({ h: 0.19, th: 0.1, ridge: 0.09, nu: 2, nv: 4, dent: 2, bev: 0.04, seed: 105 }));
        scar(c, edge, shade, SD, 0.3, 0.32, 0.3, 0.5, 0.12, 3); scar(c, edge, shade, SD, 2.2, 0.6, 0.29, 0.3, 0.2, 2);
        for (const q of [[2.3, 0.22, 0.285], [0.2, 0.74, 0.12]]) line(c, shade, SD, [[q[0], q[1]], [q[0] + 0.05, q[1] + 0.12]], q[2], 0.014, 0);
        for (let i = 0; i < 5; i++) bolt(c, stud, SD, 0.05 + i * 0.76, 0.38, 0.27, 0.04);
      }
      c.done();

      const fore = arm.part('fore' + N, 0, -UP, 0); fores[s] = fore;
      c = Clay(fore, s);
      skin(c, flesh, SF, span(-PI, PI, 10), span(0, 1, 4), 0);
      muscle(c, [cord, cord2], SF, [-0.9, -0.5], 0.05, 0.85, 0.09, 0.02, 0.1);
      /* gauntlet: three outer lames with a hard keel, each stepping out over the next; slabs before, inside and behind */
      for (let i = 0; i < 3; i++) {
        const v = 0.62 - i * 0.24, w = 0.06 * i;
        plate(c, SF, [[0.66 - w, v], [2.4 + w, v], [2.34 + w, v + 0.3], [0.72 - w, v + 0.3], [1.55, v - 0.03], null, [1.55, v + 0.36], null], (i === 1 ? B : A)({ h: 0.03 + i * 0.05, th: 0.09, ridge: 0.14, lip: 0.06, nu: 4, nv: 2, dent: 2, seed: 110 + s + i * 7, bev: 0.045 }));
      }
      if (s < 0) plate(c, SF, [[-0.3, 0.16], [0.62, 0.14], [0.78, 0.8], [-0.16, 0.8]], B({ h: 0.05, th: 0.09, ridge: 0.09, nu: 2, nv: 3, dent: 2, seed: 113 }));
      plate(c, SF, [[-2.3, 0.18], [-1.1, 0.2], [-1.1, 0.78], [-2.2, 0.8]], B({ h: 0.04, th: 0.07, ridge: 0.06, nu: 2, nv: 2 }));
      plate(c, SF, [[2.6, 0.3], [3.75, 0.24], [3.6, 0.8], [2.55, 0.8]], A({ h: 0.04, th: 0.08, ridge: 0.08, nu: 2, nv: 2, dent: 1, seed: 117 + s }));
      plate(c, SF, [[PI - 0.62, 0.0], [PI + 0.62, 0.0], [PI + 0.35, 0.24], [PI - 0.35, 0.24], [PI, -0.02], null, [PI, 0.32], null], B({ h: 0.11, th: 0.09, ridge: 0.16, nu: 4, nv: 2 }));    /* elbow */
      for (const q of [[0.3, 1.45], [1.6, 2.75], [2.9, 4.05], [4.2, 5.35], [5.5, 6.45]]) plate(c, SF, [[q[0], 0.84], [q[1], 0.84], [q[1] - 0.02, 1.0], [q[0] + 0.02, 1.0]], (s < 0 ? R : B)({ h: 0.03, th: 0.07, lip: 0.05, nu: 1, nv: 1, bev: 0.03 }));
      for (const q of [[0.85, 0.24, 0.28], [2.25, 0.24, 0.28], [0.9, 0.5, 0.24]]) bolt(c, stud, SF, q[0], q[1], q[2], 0.036);
      scar(c, edge, shade, SF, 1.9, 0.22, 0.31, 0.3, 0.12, 2);
      if (s < 0) { line(c, shade, SF, [[0.05, 0.3], [0.3, 0.34], [0.5, 0.33]], 0.215, 0.014, 0); }
      c.done();

      /* fists: heavy half-closed fingers under knuckle plates */
      const hand = fore.part('hand' + N, 0, -FORE, 0); hands[s] = hand;
      c = Clay(hand, s);
      const SW = surface([[0.08, 0, 0, 0.17, 0.22, 0.2, 2.6], [-0.1, 0.01, 0.01, 0.18, 0.3, 0.28, 2.8], [-0.3, 0.02, 0.0, 0.19, 0.36, 0.34, 3], [-0.46, 0.02, 0, 0.17, 0.35, 0.34, 3], [-0.52, 0.02, 0, 0.1, 0.3, 0.3, 3]]);
      skin(c, flesh, SW, span(-PI, PI, 8), span(0, 1, 3), 0);
      plate(c, SW, [[0.55, 0.12], [PI - 0.55, 0.12], [PI - 0.35, 0.78], [0.35, 0.78], [PI / 2, 0.06], null, [PI / 2, 0.72], null], A({ h: 0.03, th: 0.07, ridge: 0.05, nu: 4, nv: 2, dent: 1, seed: 120 + s }));
      for (let i = 0; i < 4; i++) {
        const z = 0.27 - i * 0.18, r = [0.095, 0.1, 0.096, 0.085][i], len = [0.92, 1, 0.96, 0.84][i], spread = (1.5 - i) * 0.02;
        strand(c, iron2, [[0.13, -0.36, z], [0.17, -0.5, z + spread], [0.13, -0.5 - 0.17 * len, z + spread]], (t) => [r * 1.1, r * (1.25 - 0.3 * t)], 6, 2, 3.2, true);       /* knuckle to first joint */
        strand(c, iron, [[0.14, -0.49 - 0.16 * len, z + spread], [0.05, -0.55 - 0.25 * len, z + spread], [-0.1, -0.53 - 0.28 * len, z + spread]], (t) => [r, r * 1.02], 6, 2, 3.2, true);
        strand(c, iron2, [[-0.08, -0.52 - 0.28 * len, z + spread], [-0.21, -0.45 - 0.24 * len, z + spread], [-0.25, -0.36 - 0.2 * len, z + spread]], (t) => [r * (0.95 - 0.3 * t), r * (0.95 - 0.35 * t)], 6, 2, 3.2);
      }
      strand(c, iron, [[0.02, -0.12, 0.24], [-0.04, -0.27, 0.4], [-0.1, -0.42, 0.43]], (t) => [0.115 - 0.01 * t, 0.12 - 0.015 * t], 6, 3, 3);
      strand(c, iron2, [[-0.09, -0.4, 0.43], [-0.18, -0.55, 0.38], [-0.22, -0.66, 0.27]], (t) => [0.105 - 0.035 * t, 0.105 - 0.035 * t], 6, 2, 3);
      c.done();
    }
    /* ---------- the ram over his right shoulder: a blunt plough of three slabs, painted, scarred ---------- */
    const capR = torso.part('capR', -SHO[0], SHO[1], SHO[2]);
    c = Clay(capR, -1);
    {
      /* square-shouldered, with a prow between front and side: that corner is what arrives first */
      const Q = 0.72, SR = surface([[0.6, -0.16, 0.0, 0.24, 0.4, 0.36, 2.6], [0.5, 0.04, 0.02, 0.6, 0.7, 0.62, 3.2], [0.24, 0.12, 0.05, 0.72, 0.84, 0.7, 3.6], [-0.08, 0.15, 0.06, 0.74, 0.88, 0.72, 3.6], [-0.42, 0.14, 0.05, 0.69, 0.78, 0.66, 3.2], [-0.74, 0.12, 0.04, 0.6, 0.6, 0.54, 2.6]],
        { bumps: [[Q, 0.55, 0.5, 0.5, 0.16]] });
      skin(c, shade, SR, span(-0.75, PI + 0.4, 9), span(0.05, 0.92, 3), -0.05, null, true);
      for (let i = 0; i < 3; i++) {
        const v = 0.6 - i * 0.27, o = { h: i * 0.07, th: 0.12, lip: 0.09, nv: 2, dent: 4, bev: 0.065, seed: 130 + i }, f = [A, R, B][i];
        /* two flanks meet in a hard edge at the prow */
        plate(c, SR, [[-0.75, v], [Q, v - 0.02], [Q, v + 0.38], [-0.66, v + 0.32]], f(Object.assign({}, o, { nu: 3, crown: 0.02 })));
        plate(c, SR, [[Q, v - 0.02], [2.05, v], [2.05, v + 0.33], [Q, v + 0.38]], f(Object.assign({}, o, { nu: 3, crown: 0.02, seed: 140 + i })));
        plate(c, SR, [[2.1, v], [PI + 0.4, v + 0.02], [PI + 0.35, v + 0.3], [2.1, v + 0.33]], f(Object.assign({}, o, { nu: 2, h: o.h - 0.02, seed: 150 + i })));
      }
      /* the prow itself: a thick forged strap bolted over the corner */
      plate(c, SR, [[Q - 0.17, 0.0], [Q + 0.17, 0.0], [Q + 0.12, 0.9], [Q - 0.12, 0.9]], B({ h: 0.2, th: 0.13, ridge: 0.12, nu: 2, nv: 5, bev: 0.05, dent: 3, seed: 161 }));
      for (let i = 0; i < 6; i++) bolt(c, stud, SR, [-0.5, 0.1, 1.25, 1.85, 2.35, 3.2][i], 0.4, 0.23, 0.045);
      for (const q of [[0.1, 0.5, 0.1], [-0.45, 0.62, 0.13], [0.4, 0.42, 0.08], [1.2, 0.6, 0.12], [1.55, 0.45, 0.14], [1.0, 0.44, 0.07]]) chip(c, iron, SR, q[0], q[1], 0.255, q[2], q[0] * 7);
      scar(c, edge, shade, SR, -0.35, 0.42, 0.25, 0.6, 0.12, 3); scar(c, edge, shade, SR, 1.1, 0.2, 0.305, 0.7, 0.08, 3); scar(c, edge, shade, SR, -0.2, 0.75, 0.165, 0.5, 0.1, 2);
      line(c, shade, SR, [[1.45, 0.63], [1.5, 0.74], [1.5, 0.84]], 0.162, 0.014, 0); line(c, shade, SR, [[0.0, 0.12], [0.05, 0.2], [0.05, 0.28]], 0.3, 0.014, 0);
      line(c, weld, SR, [[2.2, 0.6], [2.35, 0.55], [2.3, 0.48], [2.45, 0.42]], 0.235, 0.022, 0.03);
    }
    c.done();
    /* ---------- the launcher along his left forearm: a slab-sided housing, three square bores, slides out to fire ---------- */
    const gun = fores[1].part('launcher', 0.16, -0.45, 0.46);
    c = Clay(gun, 1);
    {
      const SG = surface([[0.42, 0.02, 0, 0.2, 0.14, 0.14, 4], [0.3, 0.02, 0.02, 0.27, 0.2, 0.18, 5], [-0.3, 0.02, 0.03, 0.29, 0.21, 0.18, 5], [-0.62, 0.02, 0.03, 0.26, 0.19, 0.17, 5], [-0.7, 0.02, 0.03, 0.26, 0.19, 0.17, 5]]);
      skin(c, iron, SG, span(-PI, PI, 16), [0, 0.25, 1], 0);
      plate(c, SG, [[-0.75, 0.22], [0.75, 0.22], [0.75, 0.78], [-0.75, 0.78]], R({ h: 0.0, th: 0.05, nu: 2, nv: 3, dent: 1, seed: 151, bev: 0.03 }));
      plate(c, SG, [[0.95, 0.15], [2.2, 0.15], [2.2, 0.8], [0.95, 0.8]], B({ h: 0.0, th: 0.05, nu: 2, nv: 3, bev: 0.03 }));
      const y = -0.705, box = (x, z, w, h2, p, yy) => c.quad(p, [x - w, yy, z - h2], [x + w, yy, z - h2], [x + w, yy, z + h2], [x - w, yy, z + h2], [0, -1, 0]);
      box(0.02, 0.03, 0.24, 0.165, iron2, y);
      for (let i = -1; i <= 1; i++) {
        const x = 0.02 + i * 0.155, w = 0.06, d = 0.085;
        box(x, 0.03, w, d, shade, y - 0.004);
        for (const e of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {      /* raised lips */
          const X = x + e[0] * (w + 0.012), Z = 0.03 + e[1] * (d + 0.012), hw = e[0] ? 0.014 : w + 0.024, hd = e[1] ? 0.014 : d + 0.024, q = [[X - hw, y - 0.06, Z - hd], [X + hw, y - 0.06, Z - hd], [X + hw, y - 0.06, Z + hd], [X - hw, y - 0.06, Z + hd]], b = q.map((v) => [v[0], y + 0.01, v[2]]);
          c.quad(edge, q[0], q[1], q[2], q[3], [0, -1, 0]);
          for (let m = 0; m < 4; m++) { const j = (m + 1) % 4; c.quad(iron2, q[m], q[j], b[j], b[m], [(q[m][0] + q[j][0]) / 2 - X, 0, (q[m][2] + q[j][2]) / 2 - Z]); }
        }
      }
    }
    c.done();

    /* ================= legs ================= */
    const SQ = surface([[0.2, 0.04, -0.02, 0.4, 0.4, 0.44], [-0.1, 0.09, 0.0, 0.52, 0.52, 0.55, 2.6], [-0.44, 0.08, 0.04, 0.51, 0.54, 0.5, 2.8], [-0.78, 0.04, 0.03, 0.42, 0.46, 0.41, 2.6], [-1.06, 0, 0.01, 0.33, 0.35, 0.33, 2.4], [-1.26, 0, 0, 0.23, 0.24, 0.25]]);
    const SC = surface([[0.14, 0, 0, 0.26, 0.28, 0.27], [-0.1, 0.02, 0.0, 0.34, 0.33, 0.4, 2.4], [-0.38, 0.03, -0.03, 0.38, 0.34, 0.5, 2.6], [-0.68, 0.01, -0.01, 0.32, 0.3, 0.39, 2.4], [-0.95, 0, 0, 0.24, 0.25, 0.27], [-1.13, 0, 0, 0.21, 0.21, 0.23]]);
    const SB = surface([[-0.56, 0, -0.1, 0.12, 0.05, 0.3, 2.6], [-0.48, 0, -0.06, 0.28, 0.16, 0.4, 2.8], [-0.14, 0, -0.02, 0.34, 0.3, 0.4, 3], [0.22, 0, -0.06, 0.38, 0.22, 0.4, 3], [0.56, 0, -0.13, 0.43, 0.15, 0.4, 3], [0.84, 0, -0.17, 0.4, 0.1, 0.4, 3], [0.97, 0, -0.2, 0.34, 0.05, 0.3, 3]],
      { map: (p) => { const y = p[1]; p[1] = Math.max(-ANKLE, p[2]); p[2] = y; } });
    for (const s of [1, -1]) {
      const N = s < 0 ? 'R' : 'L', thigh = k.part('thigh' + N, s * HIP_X, HIP_Y, 0), shin = k.part('shin' + N, s * 0.62, 1.35, 0.2), foot = k.part('foot' + N, s * FOOT_X, ANKLE, 0);
      c = Clay(thigh, s);
      skin(c, flesh, SQ, span(-PI, PI, 8), span(0, 1, 4), 0);
      muscle(c, [cord, cord2, cord], SQ, [-1.15, -1.8], 0.1, 0.9, 0.14, 0.02, 0.1);
      muscle(c, cord, SQ, [2.8, 3.5], 0.12, 0.92, 0.15, 0.03, 0);
      /* outside: two slabs with a keel, the upper one over the lower; inside: the long one along the bone */
      plate(c, SQ, [[0.34, 0.5], [1.75, 0.5], [1.5, 0.86], [0.42, 0.9], [1.05, 0.5], [1.72, 0.7], [1.0, 0.96], [0.3, 0.7]], B({ h: 0.03, th: 0.09, ridge: 0.1, nu: 4, nv: 2, dent: 2, seed: 160 + s, bev: 0.05 }));
      plate(c, SQ, [[0.24, 0.14], [1.85, 0.08], [1.85, 0.5], [0.28, 0.56], [1.05, 0.05], [1.95, 0.3], [1.05, 0.66], [0.18, 0.36]], A({ h: 0.09, th: 0.1, ridge: 0.13, lip: 0.05, nu: 4, nv: 2, dent: 3, seed: 162 + s, bev: 0.05 }));
      plate(c, SQ, [[-0.78, 0.2], [0.1, 0.18], [0.2, 0.84], [-0.44, 0.8], null, null, null, [-0.82, 0.5]], A({ h: 0.03, th: 0.09, ridge: 0.09, nu: 2, nv: 3, dent: 1, seed: 163 + s }));
      plate(c, SQ, [[1.92, 0.2], [2.55, 0.24], [2.45, 0.74], [1.75, 0.76]], B({ h: 0.04, th: 0.08, ridge: 0.06, nu: 2, nv: 2 }));
      scar(c, edge, shade, SQ, 0.55, 0.34, 0.27, 0.3, 0.1, 2); line(c, shade, SQ, [[-0.55, 0.42], [-0.35, 0.45], [-0.05, 0.42]], 0.185, 0.014, 0);
      bolt(c, stud, SQ, 0.5, 0.2, 0.22, 0.036);
      c.done();
      c = Clay(shin, s);
      skin(c, flesh, SC, span(-PI, PI, 8), span(0, 1, 4), 0);
      muscle(c, [cord, cord2], SC, [2.6, 3.14, 3.7], 0.12, 0.88, 0.11, 0.02, 0);
      strand(c, steel, [pt(SC, 1.55, 0.2, 0.05), pt(SC, 1.55, 0.92, 0.09)], () => [0.036, 0.036], 6, 1); strand(c, iron2, [pt(SC, 1.55, 0.2, 0.05), pt(SC, 1.55, 0.55, 0.08)], () => [0.062, 0.062], 6, 1);
      plate(c, SC, [[-0.85, 0.02], [0.85, 0.02], [0.6, 0.3], [-0.6, 0.3], [0, -0.03], [0.9, 0.16], [0, 0.37], [-0.9, 0.16]], B({ h: 0.12, th: 0.1, ridge: 0.13, crown: 0.03, nu: 4, nv: 2, dent: 2, seed: 170 + s, bev: 0.05 }));       /* knee */
      plate(c, SC, [[-0.82, 0.24], [0.95, 0.24], [0.72, 0.94], [-0.7, 0.94], null, [1.0, 0.5], [0, 0.98], [-0.95, 0.5]], A({ h: 0.05, th: 0.09, ridge: 0.15, lip: 0.06, nu: 4, nv: 2, dent: 3, seed: 173 + s, bev: 0.045 }));     /* greave */
      plate(c, SC, [[1.15, 0.34], [2.3, 0.26], [2.2, 0.66], [1.2, 0.74], null, null, [1.7, 0.78], null], B({ h: 0.05, th: 0.07, ridge: 0.07, nu: 2, nv: 2 }));
      for (const q of [[-0.5, 0.86], [0.5, 0.86]]) bolt(c, stud, SC, q[0], q[1], 0.18, 0.033);
      c.done();
      c = Clay(foot, s);
      c.floor = -ANKLE;
      skin(c, flesh, SB, span(-PI, PI, 8), span(0, 1, 5), 0, null, true);
      for (let i = 0; i < 2; i++) plate(c, SB, [[-1.2, 0.42 + i * 0.13], [1.2, 0.42 + i * 0.13], [1.15, 0.62 + i * 0.13], [-1.15, 0.62 + i * 0.13], null, null, null, null], (i ? A : B)({ h: 0.08 - i * 0.03, th: 0.07, ridge: 0.07, lip: 0.03, nu: 4, nv: 1, bev: 0.035 }));
      for (let i = 0; i < 2; i++) plate(c, SB, i ? [[0.07, 0.7], [1.45, 0.68], [1.3, 0.985], [0.1, 0.985]] : [[-1.45, 0.68], [-0.07, 0.7], [-0.1, 0.985], [-1.3, 0.985]], B({ h: 0.03, th: 0.1, ridge: 0.06, nu: 2, nv: 2, bev: 0.045, dent: 1, seed: 180 + i }));    /* two toes */
      plate(c, SB, [[-1.35, 0.04], [1.35, 0.04], [1.25, 0.36], [-1.25, 0.36]], A({ h: 0.03, th: 0.08, ridge: 0.05, nu: 4, nv: 1, bev: 0.04 }));
      c.done();
    }

    /* ---------- rage and every rebuild: hot seams between the plates, and torn metal standing up along his back ---------- */
    const spikes = torso.part('spikes', 0, 0, 0);
    for (const s of [1, -1]) {
      c = Clay(spikes, s);
      line(c, hot, ST, [[1.32, 0.765], [1.5, 0.725], [1.85, 0.725], [2.2, 0.755]], 0.15, 0.022, 0);
      line(c, ember, ST, [[1.0, 0.885], [1.2, 0.95], [1.45, 0.99]], 0.15, 0.02, 0);
      line(c, hot, ST, [[0.74, 0.29], [1.2, 0.33], [1.9, 0.385]], 0.125, 0.018, 0);
      line(c, ember, ST, [[0.7, 0.385], [1.2, 0.415], [1.9, 0.475]], 0.135, 0.018, 0);
      line(c, hot, ST, [[2.9, 0.3], [2.93, 0.45], [2.9, 0.62], [2.9, 0.8]], 0.08, 0.025, 0);
      for (let i = 0; i < 3; i++) {                                   /* blades of torn plate, flat, leaning back */
        const b = pt(ST, 2.5 - i * 0.28, 0.84 - i * 0.045, 0.1), w = 0.17 - i * 0.02, l = 0.62 - i * 0.12, a = [b[0] - w, b[1], b[2]], d = [b[0] + w, b[1] - 0.08, b[2]], t1 = [b[0] - 0.02 + i * 0.08, b[1] + l, b[2] - l * 0.75], t2 = [b[0] + 0.07 + i * 0.08, b[1] + l * 0.8, b[2] - l * 0.62], k2 = [b[0], b[1] + 0.05, b[2] - 0.12];
        c.quad(iron2, a, d, t2, t1, [0, 0.3, 1]); c.quad(iron, a, k2, t1, t1, [-1, 0, -0.5]); c.quad(iron, d, k2, t1, t2, [1, 0, -1]); c.tri(iron, a, k2, t1, [-1, 0, -0.6]);
      }
      c.done();
    }

    /* ---------- the searchlight and the glare of eye and furnace: one additive mesh, shaped every frame by shine(). It uses the
       same plain vertex-coloured material kind as every other light, so it adds a draw call and no program ---------- */
    const beam = new THREE.Mesh(beamGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    beam.name = 'beam'; beam.userData.fx = true; beam.userData.own = true; beam.frustumCulled = false;
    k.node.add(beam);

    const parts = {};
    for (const n of ['pelvis', 'torso', 'head', 'jaw', 'doorR', 'doorL', 'armR', 'armL', 'capR', 'foreR', 'foreL', 'handR', 'handL', 'launcher', 'spikes', 'thighR', 'thighL', 'shinR', 'shinL', 'footR', 'footL']) parts[n] = { node: k.node.getObjectByName(n) };

    return {
      anchors: { muzzle: [1.6, 1.6, 0.9], eye: [0, 4.55, 1.0], core: [0, 3.4, 1.0] },
      parts,
      lights: { core: core, eye: lamp },
      animate,
      hit: HIT.map((h) => ({ x: h.l[0], y: HIP_Y + WAIST + h.l[1], z: h.l[2], r: h.r, crit: !!h.crit })),
      radius: 2.7,
      mid: 2.9,
      height: 4.9,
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
    /* cold white while he looks for you, red once he has you */
    const w = clamp(C.search, 0, 1), cr = lerp(1, 0.62, w), cg = lerp(0.09, 0.8, w), cb = lerp(0.035, 1, w);
    const yaw = st.headYaw, pitch = lerp(-0.02, -0.14, w) + clamp(s.aim || 0, -0.6, 0.6) * 0.7;      /* on you it rides over your head; searching it rakes the floor */
    const sy = Math.sin(yaw), cy = Math.cos(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const fx = sy * cp, fy = sp, fz = cy * cp, ux = cy, uz = -sy;
    const vx = fy * uz, vy = fz * ux - fx * uz, vz = -fy * ux;
    inModel(model, head, 0, 0.03, 0.44, tm.a);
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
    inModel(model, torso, CORE[0], CORE[1], CORE[2], tm.h);
    for (let n = 0; n < 2; n++) {
      const eye = n === 0, c = eye ? tm.a : tm.h;
      let tx = ex - c.x, ty = ey - c.y, tz = ez - c.z; const l = Math.hypot(tx, ty, tz) || 1;
      tx /= l; ty /= l; tz /= l;
      const front = smooth(-0.15, 0.5, tx * sy + tz * cy);
      const k = front * (eye ? (0.12 + 0.6 * reach + 0.6 * onYou) * clamp(C.eye, 0, 1.2) : (0.08 + 0.3 * reach) * clamp(glow, 0, 1.3)) * (l > 2 ? 1 : 0);
      const r = eye ? 0.55 + 0.45 * reach + 1.0 * onYou : 0.9 + 0.5 * reach, off = eye ? 0.6 : 1.0;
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

  /* age, in the vertex colours of his metal, once, when the model is first made (no triangles, no textures): soot in patches, bright
     rubbed places along the bevels, rust creeping under them, yard dust up his feet and shins */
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
      /* the kit rubs an edge bright over a few millimetres; on a giant that is lost, so his wear is an inch and more wide */
      const ed = o.geometry.attributes.aEdge.array; for (let i = 0; i < ed.length; i++) if (ed[i] < 9e3) ed[i] *= /^hand/.test(o.parent.name) ? 1 : 0.16;
      const p = o.geometry.attributes.position, c = o.geometry.attributes.color, f = o.geometry.attributes.aSurf, nn = o.geometry.attributes.normal, part = o.parent.name;
      const dusty = /^foot/.test(part) ? 1 : /^shin/.test(part) ? 0.6 : 0;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        let r = c.getX(i), g = c.getY(i), b = c.getZ(i);
        const t = TONE.get(spotKey(part, x, y, z)); if (t !== undefined) { r *= t; g *= t; b *= t; }
        const m = f.getY(i), rub = noise(x * 5.1 + 2, y * 5.1, z * 5.1), big = noise(x * 1.9 + 3, y * 1.9, z * 1.9 + 7);
        if (m > 0.75 && m < 0.82) {                                      /* a bevel: dull in one place, bare steel in the next */
          const k = lerp(0.3, 1.55, smooth(0.3, 0.8, rub)); r *= k; g *= k; b *= k;
        } else if (m > 0.2 && m < 0.7) {
          const k = lerp(1.2, 0.55, smooth(0.35, 0.8, big)); r *= k; g *= k; b *= k;
          const rust = 0.55 * smooth(0.62, 0.9, noise(x * 3.3, y * 1.7 + 9, z * 3.3));
          r = lerp(r, 0.13, rust); g = lerp(g, 0.05, rust); b = lerp(b, 0.028, rust);
        }
        if (dusty && m > 0.05) {
          const d = dusty * clamp(0.75 - (y + (dusty < 1 ? 1.05 : 0.25)) * 1.1, 0, 0.8) * (0.5 + 0.5 * rub) * clamp(0.7 + nn.getY(i) * 0.5, 0.3, 1);
          r = lerp(r, 0.2, d); g = lerp(g, 0.145, d); b = lerp(b, 0.095, d);
        }
        c.setXYZ(i, r, g, b);
      }
    });
    TONE.clear();
  }
  const build = SS.kit.build;
  SS.kit.build = function (id) {
    const model = build.apply(this, arguments);
    if (model && id === 'bot:boss') weather(model);
    return model;
  };


  /* =====================================================================================================================
     animation: a target pose from the state, eased into the current pose; the legs are solved to the floor, and a hand that
     leans on something is solved to it. Angles of torso and head are in model space, arms count outward and forward as positive.
     ===================================================================================================================== */
  const CH = ['bx', 'by', 'bz', 'pp', 'py', 'pr', 'tp', 'ty', 'tr', 'hx', 'hy', 'hr', 'hd', 'hf', 'jaw',
    'ru', 'ro', 'ry', 're', 'rt', 'rh', 'lu', 'lo', 'ly', 'le', 'lt', 'lh',      /* arms: up (forward), out, turn, elbow, forearm turn, wrist */
    'pr1', 'rx', 'rry', 'rz', 'pl1', 'lx', 'lry', 'lz',                          /* a planted hand: how much, and where the wrist is */
    'gun', 'door', 'eye', 'glow', 'beam', 'search', 'look', 'spread', 'split', 'kneel', 'kneel2', 'paw', 'run', 'trail'];
  const blank = () => { const o = {}; for (let i = 0; i < CH.length; i++) o[CH[i]] = 0; return o; };
  const T = blank();
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const TMP = {};
  function scratch() {
    if (TMP.a) return TMP;
    for (const n of ['a', 'h', 'f', 'kn', 'p', 'd', 'x', 'y', 'z']) TMP[n] = new THREE.Vector3();
    TMP.m = new THREE.Matrix4(); TMP.im = new THREE.Matrix4();
    for (const n of ['q', 'q1', 'q2', 'q3', 'q4']) TMP[n] = new THREE.Quaternion();
    TMP.e = new THREE.Euler();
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
      n, beam, landT: 0, since: 9, cur: blank(), px: g.x, pz: g.z, pyaw: root.rotation.y, travelled: false, phase: (s.t || 0) * 0.3, walk: clamp((s.move || 0) * 1.6, 0, 1),
      mode: null, mt: 0, atkMode: '', settle: 0, settleV: 0, strike: -1, peak: 0, strikeMode: '', lastAtk: 0, puff: 0, stack: 0, kick: 0, lastChg: 0,
      after: 0, steps: 0, first: true, headYaw: 0, fwd: 0, down: [true, true]
    };
  }

  /* basis of a bone from joint `from` to joint `to`, its hinge along x: out = the rotation */
  function basis(x, from, to, out) {
    const t = scratch(), y = t.y.subVectors(from, to).normalize(), z = t.z.crossVectors(x, y).normalize();
    t.x.crossVectors(y, z);
    return out.setFromRotationMatrix(t.m.makeBasis(t.x, y, z));
  }
  /* two bones from H to F with the joint pushed toward (px, py, pz); leaves the joint in tm.kn, the hinge in tm.x */
  function bend(H, F, l1, l2, px, py, pz, sign) {
    const t = scratch(), d = t.d.subVectors(F, H), len = d.length() || 0.001, reach = clamp(len, Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.012);
    d.multiplyScalar(1 / len);
    const a = (l1 * l1 - l2 * l2 + reach * reach) / (2 * reach), h = Math.sqrt(Math.max(0, l1 * l1 - a * a)), p = t.p.set(px, py, pz);
    p.addScaledVector(d, -p.dot(d)).normalize();
    t.kn.copy(H).addScaledVector(d, a).addScaledVector(p, h);
    t.a.copy(H).addScaledVector(d, reach);
    return t.hinge.crossVectors(p, d).multiplyScalar(sign).normalize();
  }
  TMP.hinge = typeof THREE !== 'undefined' ? new THREE.Vector3() : null;

  /* a point given in a piece's own space, in model space (the model group's own transform left out) */
  function inModel(model, node, x, y, z, out) {
    out.set(x, y, z);
    while (node && node !== model.group) { node.updateMatrix(); out.applyMatrix4(node.matrix); node = node.parent; }
    return out;
  }
  const mix = (key, v, k) => { T[key] = lerp(T[key], v, k); };

  function pose(mode, s, a, st, W) {
    const t = st.mt, now = s.t || 0, br = Math.sin(now * 1.5), atk = clamp(s.attack || 0, 0, 1), chg = clamp(s.charge || 0, 0, 1);
    const wind = ease(atk), aim = clamp(s.aim || 0, -0.7, 0.6), turn = clamp(s.turn || 0, -1, 1), f = st.fwd * W, bob = 1 - Math.abs(st.fwd);
    for (let i = 0; i < CH.length; i++) T[CH[i]] = 0;
    /* standing and stalking: hunched forward, arms hanging wide and low; hips and shoulders turn against each other */
    T.by = -0.12 + br * 0.015 - W * 0.13 + bob * 0.1 * W; T.bx = -Math.sin(st.phase * PI * 2) * 0.13 * W; T.bz = -0.04;
    T.pp = 0.1; T.py = f * 0.24 + turn * 0.1; T.pr = -Math.sin(st.phase * PI * 2) * 0.07 * W;
    T.tp = 0.36 + br * 0.018 + W * 0.14 - bob * 0.03 * W; T.ty = -f * 0.26 + turn * 0.2; T.tr = Math.sin(st.phase * PI * 2) * 0.09 * W - turn * 0.06;
    T.hx = -aim * 0.85 + 0.04; T.hy = turn * 0.6; T.hr = -T.tr * 0.4;
    T.ru = 0.12 - f * 0.5; T.lu = 0.12 + f * 0.5; T.ro = 0.23 + br * 0.02; T.lo = 0.23 + br * 0.02;
    T.re = 0.42 - f * 0.18; T.le = 0.42 + f * 0.18; T.rt = 0.55; T.lt = 0.55; T.rh = 0.1; T.lh = 0.1;
    T.split = 0.42 * (1 - W); T.spread = 0.12 - 0.14 * W; T.jaw = 0.06 + br * 0.04;
    /* standing he is never square on: a shoulder forward, the weight on one leg, the fists half raised */
    const S = 1 - W; T.ty += 0.13 * S; T.py -= 0.08 * S; T.tr += 0.05 * S; T.bx -= 0.07 * S; T.ro += 0.1 * S; T.lu -= 0.16 * S; T.ru += 0.14 * S; T.re += 0.24 * S; T.le += 0.14 * S;
    T.door = s.rage ? 0.12 : 0; T.eye = 1 + Math.abs(turn) * 0.5; T.glow = s.rage ? 1.25 : 0.85;
    if (W < 0.1 && !atk && mode === 'walk' && s.look === undefined) T.hy += Math.sin(now * 0.55) * 0.4;      /* standing: he looks about for you */
    T.beam = 1; T.search = s.search > 0 ? 1 : 0; T.look = clamp(s.look || 0, -1.6, 1.6);

    if (mode === 'sweep') {
      /* the right arm goes far back, the whole trunk wound up behind it */
      mix('ty', -0.85, wind); mix('py', -0.35, wind); mix('tp', 0.22, wind); T.tr -= 0.16 * wind; T.by -= 0.22 * wind; mix('split', 0.75, wind); T.bz -= 0.2 * wind;
      mix('ru', -0.35, wind); mix('ro', 1.25, wind); mix('re', 1.15, wind); mix('rt', 0.1, wind);
      mix('lu', 0.35, wind); mix('lo', 0.45, wind); mix('le', 0.8, wind); T.jaw = 0.5 * wind; T.eye = 1 + wind * 0.8; T.hy *= 0.4;
    } else if (mode === 'slam') {
      /* both fists go up over his head and he stands up out of his hunch: the full height of him */
      mix('tp', -0.34, wind); mix('pp', -0.1, wind); mix('by', 0.02, wind); T.bz -= 0.25 * wind; mix('ty', 0, wind); mix('py', 0, wind); mix('split', 0.55, wind);
      mix('ru', 2.75, wind); mix('lu', 2.75, wind); mix('ro', 0.16, wind); mix('lo', 0.16, wind); mix('re', 0.95, wind); mix('le', 0.95, wind); mix('rt', 0.9, wind); mix('lt', 0.9, wind);
      T.jaw = 0.8 * wind; T.door = Math.max(T.door, 0.3 * wind); T.eye = 1 + wind;
    } else if (mode === 'charge') {
      const run = atk >= 0.97 || (st.strikeMode === 'charge' && st.strike >= 0) || (W > 0.6 && atk < 0.2) ? 1 : 0;
      if (run) {
        /* the plough: nearly flat, the ram first, knees and fists driving */
        const q = st.fwd;
        T.run = 1; T.bx *= 0.3; T.by = -0.42 + bob * 0.16; T.bz = 0.1; T.pp = 0.5; T.py = q * 0.22 + 0.1; T.pr = 0.04;
        T.tp = 0.95; T.ty = 0.42 - q * 0.2; T.tr = 0.2; T.hx = 0.12 - aim * 0.4; T.hy = 0; T.hr = 0.1; T.hd = 0.02;
        T.ru = 0.75 - q * 0.75; T.ro = 0.22; T.re = 1.75; T.rt = 0.4; T.lu = 0.45 + q * 1.35; T.lo = 0.3; T.le = 1.65; T.lt = 0.3; T.split = 0; T.spread = -0.25; T.jaw = 0.7;
      } else {
        /* three points on the ground: right fist down, back leg loaded, head up at you, everything sinking and trembling */
        const e = ease(atk * 2.2), late = ease((atk - 0.6) / 0.4), tremble = Math.sin(t * 38) * 0.012 * late;
        mix('by', -0.78, e); T.by -= 0.1 * late; mix('bz', -0.5, e); T.bz -= 0.12 * late; mix('bx', 0, e); mix('pp', 0.62, e); mix('py', 0.12, e); mix('pr', 0, e);
        mix('tp', 1.02, e); T.tp += tremble; mix('ty', 0.16, e); mix('tr', 0.1, e); mix('hx', 0.02 - aim * 0.6, e); T.hy *= 1 - e; T.hd = 0.05 * e;
        mix('split', 1, e); mix('spread', 0.35, e); T.paw = e * (1 - late);
        T.pr1 = e; T.rx = -0.62; T.rry = 0.8; T.rz = 1.3;
        mix('ru', 0.9, e); mix('lu', -0.75, e); mix('lo', 0.4, e); mix('le', 1.15, e); T.jaw = 0.35 * e;
      }
      T.eye = 1 + wind;
    } else if (mode === 'dazed') {
      T.by = -0.35; T.pp = 0.15; T.tp = 0.42 + Math.sin(t * 2.2) * 0.06; T.tr = Math.sin(t * 1.7) * 0.13; T.ty = Math.sin(t * 1.3) * 0.12; T.bx = Math.sin(t * 1.7) * 0.12; T.spread = 0.5; T.split = 0.3;
      T.beam = Math.sin(t * 19) > 0.4 ? 0.25 : 0; T.look = 0;
      T.hx = 0.42 + Math.sin(t * 2.6) * 0.14; T.hy = Math.sin(t * 1.7) * 0.5; T.hr = Math.sin(t * 2.1) * 0.32;
      T.ru = 0.3; T.lu = 0.45; T.ro = 0.5; T.lo = 0.55; T.re = 0.35; T.le = 0.5; T.jaw = 0.7; T.door = 1; T.eye = 0.4 + Math.sin(t * 23) * 0.2; T.glow = 1.5 + Math.sin(t * 6) * 0.25;
    } else if (mode === 'cannon') {
      /* side on, feet planted, the launcher forearm levelled at you */
      T.by -= 0.22; T.spread = 0.45; T.split = 0.75; T.tp = 0.16; T.ty = -0.42; T.py = -0.2; T.tr = 0.06; T.bz = -0.05; T.hy = 0; T.hx = -aim;
      T.lu = 1.12; T.lo = 0.12; T.ly = 0.42; T.le = 0.62; T.lt = 0; T.lh = 0.95; T.gun = 1;
      T.ru = -0.1; T.ro = 0.55; T.re = 1.0; T.jaw = 0.1; T.eye = 1 + chg * 0.8;
    } else if (mode === 'stagger') {
      /* down on his right knee, a fist on the ground to hold him, the breast hanging open */
      const fall = ease(t / 0.4), pant = Math.sin(t * 3.4);
      T.beam = 0; T.look = 0; T.kneel = fall; T.split = 0; T.spread = 0.35;
      mix('by', -0.98, fall); T.by += pant * 0.025; T.bx = 0; T.bz = 0.02; T.pp = 0.12; T.py = -0.12 * fall; T.tp = 0.36 * fall + pant * 0.02; T.ty = 0.1 * fall; T.tr = 0.13 * fall;
      T.hx = 0.36 + pant * 0.05; T.hr = 0.16; T.hy = turn * 0.2; T.hf = 0.08;
      T.pr1 = fall; T.rx = -1.25; T.rry = 0.82; T.rz = 0.95; T.ru = 0.6; T.ro = 0.3; T.re = 0.3;
      T.lu = 0.55; T.lo = 0.25; T.le = 0.75; T.jaw = 0.8; T.door = fall; T.eye = 0.6; T.glow = 1.55 + pant * 0.25;
    } else if (mode === 'roar') {
      roar(ease(t / 0.4), now);
    } else if (mode === 'enter' && s.climb !== undefined) {
      const c = clamp(s.climb, 0, 1), eY = s.edgeY === undefined ? 5.2 : s.edgeY, eZ = s.edgeZ === undefined ? 1.4 : s.edgeZ;
      if (c < 1) {
        /* over the wall: hands on the edge, the head comes up between them, then the chest over them, then he goes */
        const pull = ease((c - 0.12) / 0.5), over = ease((c - 0.72) / 0.28), heave = Math.sin(now * 8) * (1 - over);
        const top = clamp(eY - HIP_Y, -1, 4);              /* the hips would stand this far under the edge */
        T.by = lerp(top - lerp(2.5, 0.75, pull), -0.1, over) + heave * 0.04; T.bz = lerp(clamp(eZ - 1.5, -0.5, 2.6), 0.1, over);
        T.pp = lerp(0.15, 0.5, pull); T.tp = lerp(lerp(0.1, 0.8, pull), 0.5, over); T.tr = heave * 0.07; T.ty = heave * 0.1; T.hx = 0.12 - aim * 0.5; T.hy = 0;
        T.pr1 = T.pl1 = ease(c / 0.12) * (1 - over); T.rx = -1.45; T.lx = 1.45; T.rry = T.lry = eY + 0.42; T.rz = T.lz = clamp(eZ, -2, T.bz + 1.75);
        T.ru = T.lu = lerp(2.2, 0.9, over); T.ro = T.lo = 0.5; T.re = T.le = 0.7; T.trail = 1 - over; T.split = 0.4 * over;
        T.jaw = 0.35 + 0.35 * pull; T.eye = 1.5; T.glow = 1.3; T.beam = c > 0.05 ? 1 : 0;
      } else landing(ease(st.landT / 0.5), ease((st.landT - 0.45) / 0.45), now);
    } else if (mode === 'enter') {
      const k = Math.min(clamp(t / 1.6, 0, 1), s.spawn === undefined ? 1 : s.spawn);
      landing(ease((k - 0.32) / 0.35), ease((k - 0.6) / 0.3), now);
    } else if (mode === 'leave') {
      T.beam = 0.3; T.hy *= 0.3; T.hx = 0.2; T.eye = 0.7; T.glow = 0.55;
    }
    /* the blow itself: a fast snap that lands, holds and draws back, whatever the mode has moved on to */
    if (st.strike >= 0) {
      const u = st.strike, k = u < 0.14 ? ease(u / 0.14) : 1 - ease((u - 0.5) / 0.6);
      if (st.strikeMode === 'sweep') {
        /* the fist comes round at your height with the hips and the whole back behind it, and past you */
        const past = ease((u - 0.08) / 0.3);
        mix('ty', 0.55 + 0.45 * past, k); mix('py', 0.4, k); mix('tp', 0.62, k); mix('tr', 0.2, k); mix('by', -0.3, k); mix('bz', 1.0, k); mix('split', -0.9, k); mix('pp', 0.3, k);
        mix('ru', 1.05, k); mix('ro', 0.5 - 0.5 * past, k); mix('re', 0.28, k); mix('rt', 0.2, k); mix('lu', -0.6, k); mix('le', 0.8, k); mix('jaw', 0.1, k); mix('hy', 0, k);
      } else if (st.strikeMode === 'slam') {
        /* both fists into the ground, all of him on top of them */
        mix('tp', 0.98, k); mix('pp', 0.5, k); mix('by', -0.72, k); mix('bz', 0.05, k); mix('split', 0.7, k); mix('spread', 0.4, k); mix('hx', 0.1, k); mix('ty', 0, k);
        T.pr1 = T.pl1 = k; T.rx = -0.6; T.lx = 0.6; T.rry = T.lry = 0.78; T.rz = T.lz = 1.95;
        mix('ru', 1.2, k); mix('lu', 1.2, k); mix('re', 0.3, k); mix('le', 0.3, k);
      }
    }
    if (s.hit > 0) { const h = s.hit * s.hit; T.tp -= 0.1 * h; T.bz -= 0.12 * h; T.hx -= 0.18 * h; T.ty += Math.sin(now * 50) * 0.03 * h; }
  }
  /* chest out, breast open, arms thrown wide and flexed, the head back and the jaw down */
  function roar(up, now) {
    const shake = Math.sin(now * 34) * up;
    mix('tp', -0.12, up); T.tp += shake * 0.012; mix('pp', 0, up); mix('by', 0.0, up); mix('bz', -0.1, up); mix('ty', 0, up); mix('spread', 0.6, up); mix('split', 0.2, up); mix('hx', -0.28, up); T.hx += shake * 0.03; mix('hy', 0, up); mix('hf', 0.1, up);
    mix('ru', 0.05, up); mix('lu', 0.05, up); mix('ro', 0.95, up); mix('lo', 0.95, up); mix('re', 1.25, up); mix('le', 1.25, up); mix('rt', 0.2, up); mix('lt', 0.2, up);
    T.jaw = Math.max(T.jaw, up); T.door = Math.max(T.door, 0.95 * up); T.eye = 1 + 0.8 * up; T.glow = 0.8 + 1.2 * up;
  }
  /* down off the wall: the legs and one fist take it, then he comes up out of it to his full height */
  function landing(rise, up, now) {
    const low = 1 - rise;
    mix('by', -0.98, low); mix('bz', -0.25, low); mix('pp', 0.45, low); mix('tp', 0.85, low); mix('split', 0.8, low); mix('spread', 0.7, low); mix('hx', 0.1, low); T.hy *= rise;
    T.pr1 = low; T.rx = -0.75; T.rry = 0.8; T.rz = 1.15; mix('lu', -0.7, low); mix('lo', 0.75, low); mix('le', 0.5, low);
    if (up > 0) roar(up, now);
    T.beam = 1;
  }

  function animate(model, s, dt) {
    const tm = scratch();
    let st = model.jk;
    if (!st) st = model.jk = init(model, s);
    dt = clamp(dt || 1 / 60, 0, 0.05);
    const n = st.n, dying = clamp(s.dying || 0, 0, 1), rage = !!s.rage, speed = rage ? 1.3 : 1, C = st.cur;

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
    if (landed && st.strikeMode === 'slam') st.settleV += 4;
    if (st.after > 0) st.after -= dt;

    /* the gait is driven by the ground actually covered, so the planted foot stays where it is */
    /* (the game places and turns the group that HOLDS the model; the model's own group stays at the origin) */
    const root = rootOf(model), g = root.position, yaw = root.rotation.y;
    const mx = g.x - st.px, mz = g.z - st.pz, dyaw = Math.atan2(Math.sin(yaw - st.pyaw), Math.cos(yaw - st.pyaw));
    st.px = g.x; st.pz = g.z; st.pyaw = yaw;
    let went = mx * Math.sin(yaw) + mz * Math.cos(yaw), dist = Math.hypot(mx, mz);
    if (dist > 2) { dist = 0; went = 0; }                     /* placed somewhere else, not walked */
    if (dist > 0.0005) st.travelled = true;
    if (went < -0.3 * dist) dist = -dist;
    dist += Math.abs(dyaw) * 1.1;                             /* turning on the spot: he steps round */
    let want = clamp((s.move || 0) * 1.6, 0, 1);
    if (st.travelled) want = clamp(Math.abs(dist) / dt / 1.6, 0, 1); else dist = (s.move || 0) * 3.4 * dt;
    if (mode === 'stagger' || mode === 'dazed' || mode === 'enter' || dying > 0) want = 0;
    st.walk += (want - st.walk) * Math.min(1, dt * 5);
    const W = st.walk, R = clamp(C.run, 0, 1);
    /* walking: a foot is down for more than half of a 4 m stride; running: for a third of a 6.6 m one */
    const stance = lerp(0.57, 0.34, R), contact = lerp(2.3, 2.25, R);
    if (W > 0.03) st.phase = (st.phase + dist * stance / contact + 100) % 1;
    for (let i = 0; i < 2; i++) step(FEET[i], (st.phase + i * 0.5) % 1, stance, contact, R);
    st.fwd = clamp((FEET[0].z - FEET[1].z) / contact, -1, 1);

    /* target pose, eased */
    pose(mode, s, atk, st, W);
    if (dying > 0) {
      /* his knees go, then the weight of him folds down over the dying fire: he stays where he is, never on top of whoever felled him */
      const d = ease(dying / 0.38), e = ease((dying - 0.42) / 0.34), jit = Math.sin((s.t || 0) * 41 + dying * 90) * (1 - dying) * (1 - e);
      T.pr1 = T.pl1 = e; T.rx = -1.5; T.rry = 0.86; T.rz = 0.75; T.lx = 1.45; T.lry = 0.86; T.lz = 0.95; T.kneel = d; T.kneel2 = d; T.split = T.spread = 0;
      T.by = lerp(lerp(T.by, -0.78, d), -0.92, e); T.bz = -0.55 * e; T.bx = 0; T.pp = 0.35 * e; T.py = 0; T.pr = 0.1 * e;
      T.tp = lerp(lerp(T.tp, -0.06, d), 0.98, e) + jit * 0.06; T.tr = lerp(0, 0.24, e) + jit * 0.05; T.ty = lerp(0, 0.2, e);
      T.hx = lerp(-0.2 * d, 0.7, e); T.hr = 0.4 * e; T.hy = 0.3 * e; T.hd = 0; T.hf = 0;
      T.ru = lerp(-0.05, 0.75, e); T.lu = lerp(0.1, 0.9, e); T.ro = lerp(0.35, 0.3, e); T.lo = lerp(0.35, 0.35, e); T.re = lerp(0.3, 0.3, e); T.le = lerp(0.3, 0.45, e);
      T.beam = 0; T.look = 0; T.jaw = 1; T.door = 1; T.run = 0; T.trail = 0;
      T.eye = Math.max(0, 1 - dying * 1.3) * (jit > -0.2 ? 1 : 0.2); T.glow = dying < 0.45 ? 1.4 + jit * 0.8 : Math.max(0.08, 1.4 * (1 - (dying - 0.45) * 2));
    }
    const striking = st.strike >= 0 && st.strike < 0.2;
    const rate = st.first ? 1e4 : (striking ? 26 : T.run ? 13 : mode === 'stagger' ? 9 : mode === 'walk' || mode === 'leave' ? 7 : 10) * speed;
    st.first = false;
    const k = 1 - Math.exp(-rate * dt);
    for (let i = 0; i < CH.length; i++) { const c = CH[i]; C[c] += (T[c] - C[c]) * k; }
    if (C.pr1 < 0.02) { C.rx = T.rx; C.rry = T.rry; C.rz = T.rz; }          /* a free hand has no place to come from */
    if (C.pl1 < 0.02) { C.lx = T.lx; C.lry = T.lry; C.lz = T.lz; }

    /* weight: every footfall drops the body, which settles on a spring */
    st.settleV += (-st.settle * 130 - st.settleV * 13) * dt;
    st.settle += st.settleV * dt;
    const chg = clamp(s.charge || 0, 0, 1);
    if (mode === 'cannon' && st.lastChg >= 0.97 && s.attack >= 1 && st.mt % 0.3 < dt) st.kick = 1;
    st.lastChg = chg; st.kick *= Math.exp(-9 * dt);

    /* ---- body ---- */
    const drop = clamp(st.settle * 0.75, -0.08, 0.22), pelvis = n.pelvis, torso = n.torso;
    pelvis.position.set(C.bx, HIP_Y + C.by - drop, C.bz);
    pelvis.rotation.set(C.pp, C.py, C.pr);
    pelvis.updateMatrix();
    torso.position.set(0, WAIST, 0).applyMatrix4(pelvis.matrix);
    torso.rotation.set(C.tp + clamp(st.settle * 0.2, -0.03, 0.06), C.ty + C.look * 0.35, C.tr);
    torso.updateMatrix();
    /* the head keeps its own aim, whatever the shoulders do */
    n.head.position.set(HEAD[0], HEAD[1] - C.hd, HEAD[2] + C.hf);
    st.headYaw = C.hy + C.look * 0.9;
    tm.e.set(C.hx, st.headYaw, C.hr, 'YXZ');
    n.head.quaternion.copy(torso.quaternion).conjugate().multiply(tm.q.setFromEuler(tm.e));
    n.jaw.rotation.x = C.jaw * 0.42;

    /* ---- arms ---- */
    n.armR.position.set(-SHO[0], SHO[1], SHO[2]); n.armL.position.set(SHO[0], SHO[1], SHO[2]);
    n.armR.rotation.set(-C.ru + st.settle * 0.1, -C.ry, -C.ro); n.armL.rotation.set(-C.lu + st.settle * 0.1, C.ly, C.lo);
    n.foreR.rotation.set(-C.re, C.rt, 0); n.foreL.rotation.set(-C.le, -C.lt, 0);
    n.handR.rotation.set(C.rh, 0, 0); n.handL.rotation.set(C.lh, 0, 0);
    if (mode === 'cannon' && C.gun > 0.05) {
      /* the forearm is brought level and onto his aim, whatever the arm above it does */
      tm.q1.copy(torso.quaternion).multiply(n.armL.quaternion).conjugate();
      tm.e.set(-PI / 2 - clamp(s.aim || 0, -0.6, 0.5) - st.kick * 0.1, 0, 0, 'YXZ');
      n.foreL.quaternion.slerp(tm.q1.multiply(tm.q.setFromEuler(tm.e)), clamp(C.gun, 0, 1));
    }
    plant(n, torso, -1, C.pr1, C.rx, C.rry, C.rz); plant(n, torso, 1, C.pl1, C.lx, C.lry, C.lz);
    { const q = n.armR.quaternion, a = 2 * Math.acos(clamp(Math.abs(q.w), 0, 1)); n.capR.quaternion.set(0, 0, 0, 1).slerp(q, 0.28 * Math.min(1, 1.2 / (a + 0.001))); }      /* the ram gives a little with the arm under it */
    n.launcher.position.set(0.16, -0.45 - 0.3 * clamp(C.gun, 0, 1) + st.kick * 0.22, 0.46);

    let door = C.door;
    const tier = (s.tier || 0) + (rage ? 1 : 0);
    n.spikes.visible = tier > 0;

    /* ---- legs ---- */
    let steps = 0;
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, F = FEET[i], H = tm.h.set(sd * HIP_X, -0.06, 0).applyMatrix4(pelvis.matrix);
      let x = sd * FOOT_X * (1 + C.spread * 0.42), z = F.z * W + (i ? 0.42 : -0.52) * C.split, y = F.y * W, pitch = F.p * W, py = 0.06, pz = 1, px = sd * (0.22 + 0.3 * Math.max(0, C.spread));
      if (!i) {
        pitch += 0.75 * Math.max(0, C.split - 0.55) / 0.45;
        y += Math.max(0, C.split - 0.55) * 0.75;
        if (C.paw > 0.001) { const u = (st.mt * 1.6) % 1; z += Math.cos(u * PI * 2) * 0.28 * C.paw; y += Math.max(0, Math.sin(u * PI * 2)) * 0.3 * C.paw; }
      }
      const kn = i ? C.kneel2 : C.kneel;
      if (kn > 0.001) { x = lerp(x, sd * 0.68, kn); z = lerp(z, -1.12, kn); y = lerp(y, 0.12, kn); pitch = lerp(pitch, 1.15, kn); py = lerp(py, -0.35, kn); }
      else if (C.kneel > 0.001) { z = lerp(z, 0.72, C.kneel); x = lerp(x, sd * 0.86, C.kneel); py = lerp(py, 0.5, C.kneel); }
      if (C.trail > 0.001) {                                    /* hanging off the wall: the feet scrabble under him */
        const q = (s.t || 0) * 9 + i * PI;
        x = lerp(x, C.bx + sd * 0.6, C.trail); y = lerp(y, HIP_Y + C.by - 1.85 + Math.sin(q) * 0.22 - ANKLE, C.trail); z = lerp(z, C.bz - 0.35 + Math.cos(q) * 0.2, C.trail); pitch = lerp(pitch, 0.6, C.trail);
      }
      if (F.down && !st.down[i] && W > 0.35) steps++;
      st.down[i] = F.down;
      const A = tm.f.set(x, ANKLE + y + Math.max(0, Math.sin(pitch)) * 0.62, z + (1 - Math.cos(pitch)) * 0.5);
      const hinge = bend(H, A, L1, L2, px, py, pz, 1), th = i ? n.thighL : n.thighR, sh = i ? n.shinL : n.shinR, ft = i ? n.footL : n.footR;
      th.position.copy(H); basis(hinge, H, tm.kn, th.quaternion);
      sh.position.copy(tm.kn); basis(hinge, tm.kn, tm.a, sh.quaternion);
      ft.position.copy(tm.a);
      tm.e.set(pitch, sd * (0.2 + 0.15 * C.spread) * (1 - R), 0, 'YXZ'); ft.quaternion.setFromEuler(tm.e);
    }
    if (steps) st.settleV += (R > 0.5 ? 2.2 : 2.9) * (rage ? 1.15 : 1);
    /* the brain thuds, shakes and kicks dust for each count: a heavy walk, not a patter */
    st.since += dt;
    if (steps && st.since > 0.24) { st.steps += 1; st.since = 0; }
    s.steps = st.steps;

    /* ---- lights: the furnace, the slit ---- */
    let open = clamp((C.door - 0.3) / 0.5, 0, 1);
    if (mode === 'stagger' || mode === 'dazed') open = st.mt > 0.15 ? 1 : 0;
    else if (st.after > 0) open = Math.max(open, 1);             /* after a big blow the furnace gapes for a breath */
    if (s.open !== undefined && s.openBy === 'brain') open = s.open; else s.open = open;
    if (st.after > 0 && dying === 0) door = Math.max(door, 0.75);
    st.door = st.door === undefined ? door : st.door + (door - st.door) * Math.min(1, dt * 14);
    n.doorR.rotation.set(0, -st.door * 1.55, st.door * 0.14); n.doorL.rotation.set(0, st.door * 1.55, -st.door * 0.14);
    const flick = 1 + Math.sin((s.t || 0) * 13) * 0.07 + Math.sin((s.t || 0) * 31) * 0.05;
    const coreK = clamp((Math.max(C.glow, dying > 0 ? 0 : 0.8) * 1.2 + open * 0.25) * flick, 0, 1.9), eyeK = clamp(C.eye * (rage ? 1.35 : 1), 0, 2.2), w = clamp(C.search, 0, 1);
    SS.kit.light(model, 'core', coreK);
    const list = model.lights.eye;
    if (list) for (let i = 0; i < list.length; i++) list[i].color.setRGB(eyeK, eyeK * lerp(0.8, 1, w), eyeK * lerp(0.74, 1, w));

    shine(model, st, s, n.head, torso, coreK);

    /* ---- smoke from the slots behind his shoulders, steam from the open furnace (only where the game's effects exist) ---- */
    const F2 = SS.fx;
    if (F2 && F2.smoke && dying < 0.8 && model.group.parent && (st.puff -= dt) <= 0) {
      const down = mode === 'stagger' || mode === 'dazed';
      st.puff = down ? 0.16 : rage || W > 0.4 ? 0.3 : 0.6;
      const c = Math.cos(yaw), si = Math.sin(yaw), sc = model.group.scale.x, p = st.stack = (st.stack + 1) % 2;
      if (down) inModel(model, torso, p ? 0.3 : -0.3, 1.0, 1.15, tm.a); else inModel(model, torso, p ? 0.85 : -0.85, 2.15, -1.05, tm.a);
      F2.smoke(g.x + (tm.a.x * c + tm.a.z * si) * sc, g.y + tm.a.y * sc, g.z + (-tm.a.x * si + tm.a.z * c) * sc, 0.8, 1.1);
    }

    /* ---- hit spheres and anchors follow the body ---- */
    const spec = model.spec, hit = spec && spec.hit;
    if (hit) {
      for (let i = 0; i < HIT.length && i < hit.length; i++) {
        const h = HIT[i];
        inModel(model, n[h.on], h.l[0], h.l[1], h.l[2], tm.a);
        hit[i].x = tm.a.x; hit[i].y = tm.a.y; hit[i].z = tm.a.z;
        if (h.core) { hit[i].crit = open > 0.5; hit[i].r = open > 0.5 ? h.r + 0.1 : h.r; }
      }
      const an = spec.anchors;
      inModel(model, n.launcher, 0.02, -0.85, 0.03, tm.a); an.muzzle[0] = tm.a.x; an.muzzle[1] = tm.a.y; an.muzzle[2] = tm.a.z;
      inModel(model, n.head, 0, 0.03, 0.42, tm.a); an.eye[0] = tm.a.x; an.eye[1] = tm.a.y; an.eye[2] = tm.a.z;
      inModel(model, torso, CORE[0], CORE[1], CORE[2], tm.a); an.core[0] = tm.a.x; an.core[1] = tm.a.y; an.core[2] = tm.a.z;
    }
  }
  /* one foot at phase u: down and sliding back under him, then rolled off the toe, lifted, swung through and set down on the heel */
  const FEET = [{ z: 0, y: 0, p: 0, down: true }, { z: 0, y: 0, p: 0, down: true }];
  function step(F, u, stance, contact, R) {
    if (u < stance) {
      const v = u / stance;
      F.z = contact * (0.5 - v); F.y = 0; F.down = true;
      F.p = v < 0.12 ? -0.22 * (1 - v / 0.12) * (1 - R) : lerp(0.55, 0.75, R) * ease((v - 0.62) / 0.38);
    } else {
      const v = (u - stance) / (1 - stance), h = Math.sin(PI * Math.pow(v, 0.8));
      F.z = contact * (-0.5 + ease(v)); F.y = h * lerp(0.34, 0.92, R); F.down = v > 0.94;
      F.p = lerp(lerp(0.55, 0.75, R), -0.22 * (1 - R), ease(v * 1.35)) + h * 0.3 * R;
    }
  }
  /* a hand that leans on something: the wrist goes to (x, y, z) in model space, the elbow out and back, the fist straight down */
  function plant(n, torso, sd, w, x, y, z) {
    if (w < 0.02) return;
    const tm = scratch(), arm = sd < 0 ? n.armR : n.armL, fore = sd < 0 ? n.foreR : n.foreL, hand = sd < 0 ? n.handR : n.handL;
    const F = tm.f.set(x, y, z).applyMatrix4(tm.im.copy(torso.matrix).invert()), H = tm.h.copy(arm.position);
    const hinge = bend(H, F, UP, FORE, sd * 0.75, 0.1, -0.6, -1);
    basis(hinge, H, tm.kn, tm.q1); basis(hinge, tm.kn, tm.a, tm.q2);
    arm.quaternion.slerp(tm.q1, w);
    fore.quaternion.slerp(tm.q3.copy(tm.q1).conjugate().multiply(tm.q2), w);
    tm.q3.copy(torso.quaternion).multiply(arm.quaternion).multiply(fore.quaternion).conjugate();
    tm.e.set(0, sd * -0.9, 0); hand.quaternion.slerp(tm.q3.multiply(tm.q.setFromEuler(tm.e)), w * 0.85);
  }

  /* build it once while the title screen is up, so the first time he breaks in costs nothing (contract 19.1) */
  if (typeof setTimeout === 'function') setTimeout(() => { try { if (SS.kit.has('bot:boss')) SS.kit.build('bot:boss'); } catch (e) { console.warn('boss model: ' + e.message); } }, 900);
})();
