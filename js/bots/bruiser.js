'use strict';
/* Robot model "bruiser": a scrapyard loader mech built like a gorilla. Frame, pistons, cables, thick rolled plate; a round slab
   fist on the left, a wrecking drum on the right; a small visored head sunk between the shoulders; a caged reactor on its back
   that rises above the head (the weak point). Dark industrial steel with worn hazard yellow on the shoulders only, so that the
   pink-white core is the one bright thing on it. The core is stabilised: it stays where its hit sphere is while the body leans
   and slams under it (a mast bridges the gap), its cage opens in a wind-up, and it dims and sparks as health drops.
   Robot space: +Y up, faces +Z, so its own left is +X. Contract section 10.
   Arms and legs are two-bone IK: the animation says where fists and feet go, so they plant on the floor instead of swinging. */
(function () {
  const SS = window.SS, K = SS.kit, PI = Math.PI;

  /* ---------- skeleton (robot space, rest pose) ---------- */
  const PIV = [0, 1.35, -0.1];                                                                  /* torso pivot */
  const SH = [1.1, 2.42, 0.08], EL = [1.46, 1.66, -0.08], FI = [1.4, 0.45, 0.55];                /* left arm; right mirrors x */
  const HIP = [0.55, 1.22, -0.2], KNEE = [0.66, 0.8, 0.24], ANK = [0.66, 0.3, -0.06];
  const HEAD = [0, 2.42, 0.62], FACE = 1.28, RISE = 0.14, SINK = 0.18, CORE = [0, 2.93, -0.2], SOCKET = [0, 2.73 + RISE, -0.2];
  const mir = (p, s) => [p[0] * s, p[1], p[2]];

  /* ---------- geometry helpers: all take robot-space points; k.o is the pivot of the piece ---------- */
  const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const UP = new THREE.Vector3(0, 1, 0), TM = new THREE.Matrix4();
  const turn = (g, q) => g.applyMatrix4(TM.makeRotationFromQuaternion(q));
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  function sub(parent, name, at) {
    const o = parent.o || [0, 0, 0], k = parent.part(name, at[0] - o[0], at[1] - o[1], at[2] - o[2]);
    k.o = at;
    return k;
  }
  function put(k, geo, paint) { geo.translate(-k.o[0], -k.o[1], -k.o[2]); k.add(geo, paint); }
  /* a box with one flat chamfer on every edge: 44 triangles, and each edge catches a line of light */
  function chamfer(sx, sy, sz, b) {
    const h = [sx / 2, sy / 2, sz / 2], pos = [];
    const pt = (s, a) => [0, 1, 2].map((i) => s[i] * (i === a ? h[i] : h[i] - b));     /* corner s, the point lying on face a */
    const tri = (a, c, d) => {
      const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const out = (u[1] * v[2] - u[2] * v[1]) * (a[0] + c[0] + d[0]) + (u[2] * v[0] - u[0] * v[2]) * (a[1] + c[1] + d[1]) + (u[0] * v[1] - u[1] * v[0]) * (a[2] + c[2] + d[2]);
      if (out > 0) pos.push(...a, ...c, ...d); else pos.push(...a, ...d, ...c);
    };
    const quad = (a, c, d, e) => { tri(a, c, d); tri(a, d, e); };
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3, v = (a + 2) % 3;
      for (const sa of [-1, 1]) {
        const c = (su, sv) => { const s = [0, 0, 0]; s[a] = sa; s[u] = su; s[v] = sv; return s; };
        quad(pt(c(-1, -1), a), pt(c(1, -1), a), pt(c(1, 1), a), pt(c(-1, 1), a));
      }
      for (const su of [-1, 1]) for (const sv of [-1, 1]) {                            /* the edge running along a */
        const c = (sa) => { const s = [0, 0, 0]; s[a] = sa; s[u] = su; s[v] = sv; return s; };
        quad(pt(c(-1), u), pt(c(1), u), pt(c(1), v), pt(c(-1), v));
      }
    }
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) tri(pt([x, y, z], 0), pt([x, y, z], 1), pt([x, y, z], 2));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  }
  function box(k, paint, sx, sy, sz, p, rx, ry, rz, bev) {
    const b = bev === undefined ? Math.min(sx, sy, sz) * 0.18 : bev, g = b > 0.039 ? chamfer(sx, sy, sz, b) : new THREE.BoxGeometry(sx, sy, sz);
    if (rx || ry || rz) turn(g, Q(rx || 0, ry || 0, rz || 0));
    g.translate(p[0], p[1], p[2]);
    put(k, g, paint);
  }
  /* a round bar from a to b, radius r0 at a and r1 at b; open ended unless `open` is false (an end that can be seen) */
  function rod(k, paint, a, b, r0, r1, seg, open) {
    const va = V(a), d = V(b).sub(va), len = d.length();
    const big = Math.max(r0, r1 === undefined ? r0 : r1), n = big > 0.3 ? 10 : big > 0.19 ? 8 : Math.min(seg || 6, big > 0.1 ? 7 : big > 0.04 ? 6 : 5);
    const g = new THREE.CylinderGeometry(r1 === undefined ? r0 : r1, r0, len, n, 1, open !== false);
    turn(g, new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
    const m = V(a).add(V(b)).multiplyScalar(0.5);
    g.translate(m.x, m.y, m.z);
    put(k, g, paint);
  }
  /* a hydraulic ram: painted cylinder, gland nut, chrome rod, an eye at one end */
  function ram(k, P, a, b, r) {
    rod(k, P.iron, a, mix(a, b, 0.58), r, r, 8);
    if (r > 0.055) rod(k, P.steel, mix(a, b, 0.54), mix(a, b, 0.62), r * 1.28, r * 1.28, 6);
    rod(k, P.chrome, mix(a, b, 0.6), b, r * 0.56, r * 0.56, 7, true);
      }
  /* a joint drum across the x axis, with a hub; `bolts` adds a ring of them */
  function drum(k, P, p, r, w, out, bolts) {
    rod(k, P.iron, [p[0] - w / 2, p[1], p[2]], [p[0] + w / 2, p[1], p[2]], r, r, 8, false);
    const x = p[0] + out * (w / 2 + 0.03);
    rod(k, P.steel, [p[0] + out * w * 0.45, p[1], p[2]], [x, p[1], p[2]], r * 0.64, r * 0.5, 6, true);
    rod(k, P.dark, [x - out * 0.012, p[1], p[2]], [x, p[1], p[2]], r * 0.5, r * 0.3, 6, false);
    for (let i = 0; bolts && i < 4; i++) {
      const a = PI / 4 + i * PI / 2;
      rivet(k, P.chrome, [x - out * 0.02, p[1] + Math.cos(a) * r * 0.8, p[2] + Math.sin(a) * r * 0.8], [out, 0, 0], r * 0.13);
    }
  }
  function rivet(k, paint, p, n, r) {                                      /* a four-sided head: 4 triangles */
    const g = new THREE.BufferGeometry(), c = [[r, 0, 0], [0, 0, -r], [-r, 0, 0], [0, 0, r]], pos = [];
    for (let i = 0; i < 4; i++) pos.push(...c[i], ...c[(i + 1) % 4], 0, r * 0.75, 0);
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    turn(g, new THREE.Quaternion().setFromUnitVectors(UP, V(n).normalize()));
    g.translate(p[0], p[1], p[2]);
    put(k, g, paint);
  }
  function rivets(k, paint, a, b, n, normal, r) { for (let i = 0; i < n; i++) rivet(k, paint, mix(a, b, n > 1 ? i / (n - 1) : 0.5), normal, r); }
  /* rolled plate with real thickness: part of a pipe wall around an axis along x (angles in degrees: 0 = front, 90 = up),
     optionally sheared so that stripes run diagonally, then turned by quaternion q about its centre c */
  function shell(k, paint, c, R, th, width, a0, a1, q, offX, shear) {
    const s = new THREE.Shape(), n = Math.max(1, Math.round((a1 - a0) / 46));
    for (let i = 0; i <= n; i++) { const a = (a0 + (a1 - a0) * i / n) * PI / 180; if (i) s.lineTo(Math.cos(a) * R, Math.sin(a) * R); else s.moveTo(Math.cos(a) * R, Math.sin(a) * R); }
    for (let i = n; i >= 0; i--) { const a = (a0 + (a1 - a0) * i / n) * PI / 180; s.lineTo(Math.cos(a) * (R - th), Math.sin(a) * (R - th)); }
    const b = width > 0.6 ? Math.min(0.016, th * 0.3) : 0, depth = width - 2 * b;
    const g = new THREE.ExtrudeGeometry(s, { depth, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1 });
    g.translate(0, 0, -depth / 2);
    g.rotateY(-PI / 2);
    if (shear) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + p.getZ(i) * shear); g.computeVertexNormals(); }
    g.translate(offX || 0, 0, 0);
    if (q) turn(g, q);
    g.translate(c[0], c[1], c[2]);
    put(k, g, paint);
  }
  const Q = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
  /* a spun profile along the bone a -> b: pts = [[t 0..1, radius], ...] */
  function spun(k, paint, a, b, pts, seg) {
    const va = V(a), d = V(b).sub(va), len = d.length();
    const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(0.0001, p[1]), p[0] * len)), seg || 8);
    turn(g, new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
    g.translate(a[0], a[1], a[2]);
    put(k, g, paint);
  }
  function loop(k, paint, p, r, t, rx, ry, rz, seg) {
    const g = new THREE.TorusGeometry(r, t, 3, Math.min(9, seg || 8));
    if (rx || ry || rz) turn(g, Q(rx || 0, ry || 0, rz || 0));
    g.translate(p[0], p[1], p[2]);
    put(k, g, paint);
  }
  function chain(k, paint, pts, r) {
    for (let i = 0; i < pts.length - 1; i++) {
      const n = Math.max(1, Math.round(V(pts[i]).distanceTo(V(pts[i + 1])) / (r * 3.3)));
      for (let j = 0; j < n; j++) {
        const d = V(pts[i + 1]).sub(V(pts[i])).normalize(), g = new THREE.TorusGeometry(r, r * 0.36, 3, 5);
        g.scale(1.6, 0.95, 1);
        if (j % 2) g.rotateX(PI / 2);
        turn(g, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), d));
        const p = mix(pts[i], pts[i + 1], (j + 0.5) / n);
        g.translate(p[0], p[1], p[2]);
        put(k, g, paint);
      }
    }
  }
  function hose(k, paint, pts, r) {
    const c = new THREE.CatmullRomCurve3(pts.map(V), false, 'centripetal');
    put(k, new THREE.TubeGeometry(c, (pts.length - 1) * 2, r, 4, false), paint);
  }
  function ball(k, paint, r, p, sy, ws, hs) {
    const g = new THREE.SphereGeometry(r, ws || 10, hs || 6);
    g.scale(1, sy || 1, 1); g.translate(p[0], p[1], p[2]);
    put(k, g, paint);
  }

  /* ---------- the model ---------- */
  function build(k) {
    k.own();
    k.o = [0, 0, 0];
    const M = (hex, rough, metal, wear, grain) => K.metal(hex, { rough, metal, wear, grain: grain === undefined ? 3 : grain });
    const P = {
      body: M(0x3d444f, 0.52, 0.62, 0.9), body2: M(0x2a2f38, 0.66, 0.45, 0.6), iron: M(0x30323a, 0.46, 0.72, 0.85), dark: M(0x1b1c22, 0.66, 0.45, 0.55),
      steel: M(0x666c76, 0.36, 0.85, 0.75), chrome: K.steel(0x979da8), yellow: M(0x8c731f, 0.66, 0.12, 1), black: M(0x121216, 0.7, 0.1, 0.35, 1),
      pipe: M(0x4b5058, 0.4, 0.8, 0.4), plate: M(0x787e89, 0.44, 0.85, 1), eye: K.glow(0xff1e10), ember: K.glow(0x4a160c),
      /* the weak point: the hot pink-white family of the Zapper's head, and nothing else on the robot may use it */
      core: K.glow(0xee7cff), hot: K.glow(0xfff0fc), halo: K.glow(0xb850ff)
    };

    /* ===== torso: pelvis, waist, chest frame, dozer blade, stacks ===== */
    const T = sub(k, 'torso', PIV);
    box(T, P.iron, 0.86, 0.34, 0.6, [0, 1.24, -0.18]);
    box(T, P.body, 0.42, 0.34, 0.1, [0, 1.14, 0.15], -0.18);
    rivets(T, P.steel, [-0.15, 1.24, 0.215], [0.15, 1.24, 0.215], 3, [0, 0.18, 1], 0.026);
    rod(T, P.steel, [-0.62, 1.22, -0.2], [0.62, 1.22, -0.2], 0.1, 0.1, 14);
    rod(T, P.iron, [0, 1.38, -0.15], [0, 1.56, -0.13], 0.36, 0.33, 14, false);
    for (let i = 0; i < 1; i++) loop(T, P.black, [0, 1.57 + i * 0.065, -0.13], 0.29 - i * 0.012, 0.038, PI / 2, 0, 0, 14);
    rod(T, P.dark, [0, 1.5, -0.14], [0, 1.82, -0.08], 0.22, 0.24, 8, true);
    for (const s of [-1, 1]) {
      ram(T, P, [0.36 * s, 1.36, -0.48], [0.46 * s, 1.98, -0.52], 0.07);
      hose(T, P.black, [[0.22 * s, 1.3, 0.1], [0.44 * s, 1.55, 0.22], [0.36 * s, 1.86, 0.3]], 0.034);
    }
    /* chest frame */
    box(T, P.dark, 1.24, 0.72, 0.74, [0, 2.13, -0.04], 0.1, 0, 0, 0.09);
    for (const s of [-1, 1]) {
      box(T, P.body, 0.14, 0.58, 0.66, [0.66 * s, 2.12, -0.02], 0.1, 0, -0.1 * s, 0.04);
      rivets(T, P.steel, [0.735 * s, 2.34, -0.26], [0.735 * s, 2.34, 0.22], 3, [s, 0.1, 0], 0.026);
    }
    shell(T, P.body, [0, 2.1, -0.03], 0.58, 0.09, 1.34, 55, 162);                     /* hunched back and shoulders */
    for (const s of [-1, 1]) rivets(T, P.steel, [0.56 * s, 2.62, 0.12], [0.2 * s, 2.62, 0.12], 3, [0, 1, 0.3], 0.028);
    /* dozer blade: a thick rolled plate with a hazard band and a toothed steel cutting edge */
    const BL = [0, 2.04, 0.02];
    shell(T, P.body, BL, 0.76, 0.1, 1.52, -18, 28);
    shell(T, P.body2, BL, 0.775, 0.075, 1.52, -34, -17);
    shell(T, P.steel, BL, 0.8, 0.09, 1.6, -42, -34);
    for (let i = 0; i < 6; i++) {
      const x = (i - 2.5) * 0.27;
      rod(T, P.steel, [x, 1.57, 0.6], [x, 1.42, 0.72], 0.06, 0.004, 4, true);
    }
    shell(T, P.iron, BL, 0.79, 0.06, 0.59, 25, 31);
    shell(T, P.iron, BL, 0.815, 0.07, 0.17, -17, 27);
    for (const s of [-1, 1]) shell(T, P.body2, BL, 0.79, 0.045, 0.075, -17, 27, null, 0.38 * s);
    for (const s of [-1, 1]) {
      shell(T, P.iron, BL, 0.8, 0.34, 0.07, -38, 30, null, 0.79 * s);
      rivets(T, P.chrome, [0.66 * s, 2.3, 0.73], [0.2 * s, 2.3, 0.73], 3, [0, 0.3, 1], 0.028);
      rivets(T, P.chrome, [0.66 * s, 1.93, 0.76], [0.2 * s, 1.93, 0.76], 3, [0, -0.15, 1], 0.028);
    }
    box(T, P.body2, 0.3, 0.2, 0.02, [-0.42, 2.14, 0.782], 0, 0, 0.3, 0.008);          /* a welded patch */
    rivets(T, P.steel, [-0.53, 2.17, 0.795], [-0.31, 2.1, 0.795], 2, [0, 0, 1], 0.022);
    /* shoulder axle and neck */
    rod(T, P.steel, [-1.02, 2.42, 0.08], [1.02, 2.42, 0.08], 0.13, 0.13, 8, true);
    for (const s of [-1, 1]) drum(T, P, [0.84 * s, 2.42, 0.08], 0.22, 0.16, -s);
    rod(T, P.iron, [0, 2.3, 0.3], [0, 2.44, 0.66], 0.17, 0.14, 8, true);
    loop(T, P.black, [0, 2.38, 0.5], 0.16, 0.038, -0.4, 0, 0, 10);
    /* radiator on the back */
    box(T, P.iron, 0.78, 0.5, 0.16, [0, 2.05, -0.5], 0.08);
    for (let i = 0; i < 6; i++) box(T, P.steel, 0.035, 0.4, 0.07, [(i - 2.5) * 0.115, 2.05, -0.59], 0.08, 0, 0, 0.008);
    /* two mismatched smoke stacks with embers inside */
    for (const st of [[0.6, -0.42, 3.42, 0.12, -0.26], [-0.64, -0.46, 3.12, 0.15, -0.34]]) {
      const x = st[0], a = [x * 0.82, 2.3, st[1] + 0.02], b = [x, st[2], st[1] + st[4]], r = st[3];
      rod(T, P.iron, a, b, r, r * 0.92, 10, true);
      for (const t of [0.42, 0.7]) rod(T, P.steel, mix(a, b, t), mix(a, b, t + 0.05), r * 1.16, r * 1.16, 8, true);
      rod(T, P.body2, mix(a, b, 0.93), mix(a, b, 1.04), r * 1.2, r * 1.3, 8, false);
      rod(T, P.ember, mix(a, b, 1.04), mix(a, b, 1.052), r * 0.7, r * 0.6, 6, false);
    }
    /* the reactor's socket */
    rod(T, P.iron, [0, 2.55, -0.21], [0, 2.73 + RISE, -0.2], 0.38, 0.32, 14, false);
    loop(T, P.steel, [0, 2.73 + RISE, -0.2], 0.3, 0.035, PI / 2, 0, 0, 14);
    for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2; rivet(T, P.chrome, [Math.sin(a) * 0.35, 2.66 + RISE, -0.2 + Math.cos(a) * 0.35], [Math.sin(a), 0.4, Math.cos(a)], 0.028); }

    /* ===== the reactor: the weak point, a hot cell in a cage of two halves that hinge open ===== */
    const C = sub(T, 'core', CORE);
    rod(C, P.core, [0, 2.94, -0.2], [0, 3.34, -0.2], 0.245, 0.245, 12, true);
    ball(C, P.core, 0.245, [0, 3.33, -0.2], 0.58, 10, 4);
    loop(C, P.hot, [0, 3.14, -0.2], 0.246, 0.05, PI / 2, 0, 0, 10);
    ball(C, P.hot, 0.14, [0, 3.41, -0.2], 0.55, 8, 4);
    loop(C, P.iron, [0, 2.93, -0.2], 0.262, 0.03, PI / 2, 0, 0, 10);
    const cages = [1, -1].map((s) => {
      const G = sub(C, s > 0 ? 'cageL' : 'cageR', [0.3 * s, 2.9, -0.2]);
      for (const cz of [0.72, -0.72]) {
        const sx = 0.7 * s;
        hose(G, P.steel, [[sx * 0.44, 2.88, -0.2 + cz * 0.44], [sx * 0.46, 3.3, -0.2 + cz * 0.46], [sx * 0.28, 3.52, -0.2 + cz * 0.28], [0.03 * s, 3.57, -0.2 + cz * 0.06]], 0.028);
      }
      hose(G, P.iron, [[0.17 * s, 3.2, 0.09], [0.33 * s, 3.2, -0.2], [0.17 * s, 3.2, -0.49]], 0.024);
      box(G, P.iron, 0.11, 0.07, 0.15, [0.06 * s, 3.58, -0.2], 0, 0, -0.2 * s, 0.02);
      return G;
    });
    /* the glow around the cell (made see-through and additive by animate) and the arcs that jump off it when it is hurt */
    const halo = sub(C, 'halo', [0, 3.17, -0.2]);
    ball(halo, P.halo, 0.33, [0, 3.17, -0.2], 1.05, 8, 5);
    ball(halo, P.halo, 0.43, [0, 3.17, -0.2], 1.0, 8, 5);
    const arcs = sub(C, 'arcs', [0, 3.17, -0.2]);
    for (let n = 0; n < 4; n++) {
      const a0 = n * PI / 2 + 0.4, pt = (r, da, y) => [Math.sin(a0 + da) * r, y, -0.2 + Math.cos(a0 + da) * r], y0 = 3.02 + (n % 2) * 0.24;
      const pts = [pt(0.26, 0, y0), pt(0.41, 0.25, y0 + 0.13), pt(0.36, -0.1, y0 + 0.24), pt(0.55, 0.15, y0 + 0.34)];
      for (let i = 0; i < 3; i++) rod(arcs, P.hot, pts[i], pts[i + 1], 0.034, 0.016, 3);
    }
    /* the mast under the stabilised cell: drawn one metre long, stretched and turned to reach it */
    const stalk = sub(T, 'stalk', SOCKET);
    rod(stalk, P.iron, SOCKET, add(SOCKET, [0, 1, 0]), 0.13, 0.11, 8, true);
    for (const x of [-0.14, 0.14]) rod(stalk, P.chrome, add(SOCKET, [x, 0, 0]), add(SOCKET, [x * 0.6, 1, 0]), 0.03, 0.03, 5);

    /* ===== head: small, armoured, sunk between the shoulders ===== */
    const H = sub(T, 'head', HEAD);
    box(H, P.iron, 0.5, 0.3, 0.42, [0, 2.52, 0.82], 0, 0, 0, 0.09);
    shell(H, P.iron, [0, 2.45, 0.83], 0.3, 0.07, 0.56, 28, 150);                        /* brow and crown plate */
    shell(H, P.steel, [0, 2.45, 0.83], 0.31, 0.035, 0.6, 26, 38);
    box(H, P.black, 0.44, 0.12, 0.05, [0, 2.545, 1.022]);                               /* visor recess */
    box(H, P.eye, 0.4, 0.05, 0.02, [0, 2.552, 1.05], 0, 0, 0, 0.008);
    rod(H, P.steel, [0.1, 2.552, 1.02], [0.1, 2.552, 1.085], 0.078, 0.07, 8, false);          /* one big lens: the face */
    rod(H, P.eye, [0.1, 2.552, 1.08], [0.1, 2.552, 1.095], 0.05, 0.047, 8, false);
    rod(H, P.hot, [0.085, 2.566, 1.09], [0.085, 2.566, 1.1], 0.016, 0.012, 6, false);
    box(H, P.iron, 0.4, 0.13, 0.12, [0, 2.38, 0.99], -0.22, 0, 0, 0.04);                /* jaw guard with grille */
    for (let i = 0; i < 4; i++) box(H, P.black, 0.036, 0.085, 0.02, [(i - 1.5) * 0.078, 2.38, 1.052], -0.22);
    for (const s of [-1, 1]) {
      box(H, P.dark, 0.07, 0.26, 0.3, [0.28 * s, 2.48, 0.86], 0, 0.1 * s, 0, 0.025);
      drum(H, P, [0.3 * s, 2.5, 0.74], 0.085, 0.07, s);
    }
    rod(H, P.iron, [-0.22, 2.7, 0.72], [-0.34, 3.0, 0.62], 0.018, 0.012, 6);
    rivet(H, P.eye, [-0.34, 3.0, 0.62], [0, 1, 0], 0.03);
    rod(H, P.iron, [0.24, 2.68, 0.74], [0.27, 2.8, 0.71], 0.024, 0.016, 6);

    /* head geometry is built at rest size, then enlarged about the neck and set forward */
    for (const it of H.items) { it.geo.scale(FACE, FACE, FACE); it.geo.translate(0, 0.04 - SINK, 0.1); }

    /* ===== arms ===== */
    const armor = sub(T, 'armor', PIV), arms = [];
    for (const s of [1, -1]) {
      const tag = s > 0 ? 'L' : 'R', sh = mir(SH, s), el = mir(EL, s), fi = mir(FI, s);
      const A = sub(T, 'arm' + tag, sh);
      drum(A, P, sh, 0.27, 0.24, s, true);
      rod(A, P.iron, sh, el, 0.15, 0.13, 8, true);
      ram(A, P, add(sh, [0.02 * s, -0.04, -0.27]), add(el, [0, 0.14, -0.2]), 0.065);
      ram(A, P, add(sh, [-0.03 * s, -0.18, 0.22]), add(el, [-0.02 * s, 0.12, 0.17]), 0.05);
      spun(A, s > 0 ? P.body : P.body2, sh, el, [[0.28, 0.15], [0.33, 0.215], [0.66, 0.2], [0.74, 0.15]], 8);
      hose(A, P.black, [add(sh, [-0.14 * s, 0.05, -0.18]), add(mix(sh, el, 0.55), [-0.2 * s, 0, -0.3]), add(el, [-0.1 * s, -0.05, -0.2])], 0.033);
      /* pauldron: two overlapping rolled plates */
      const pq = Q(0, 0, -0.34 * s), pc = add(sh, [0.05 * s, -0.06, 0]);
      if (s > 0) for (let i = 0; i < 5; i++) shell(A, i % 2 ? P.black : P.yellow, pc, 0.45, 0.075, 0.126, 18, 162, pq, (i - 2) * 0.124, 0.5);
      else { shell(A, P.yellow, pc, 0.47, 0.085, 0.66, 12, 168, pq); shell(A, P.black, pc, 0.485, 0.03, 0.14, 55, 120, pq, -0.12); }
      shell(A, P.iron, pc, 0.475, 0.11, 0.06, 14, 166, pq, 0.33 * s);
      shell(A, P.iron, pc, 0.37, 0.07, 0.6, 4, 40, pq);
      shell(A, P.iron, pc, 0.37, 0.07, 0.6, 140, 176, pq);
      for (const a of [40, 90, 140]) {
        const v = new THREE.Vector3(0.36 * s, Math.sin(a * PI / 180) * 0.42, Math.cos(a * PI / 180) * 0.42).applyQuaternion(pq);
        rivet(A, P.chrome, [pc[0] + v.x, pc[1] + v.y, pc[2] + v.z], [s, 0.3, 0], 0.035);
      }

      const F = sub(A, 'fore' + tag, el);
      drum(F, P, el, 0.215, 0.3, s, true);
      spun(F, P.iron, el, fi, [[0, 0.14], [0.2, 0.19]], 8);
      spun(F, P.body, el, fi, [[0.2, 0.19], [0.24, 0.255], [0.62, 0.345], [0.66, 0.31], [0.67, 0.2]], 8);
      spun(F, P.steel, el, fi, [[0.24, 0.258], [0.245, 0.276], [0.3, 0.27]], 8);
      rod(F, P.chrome, mix(el, fi, 0.66), mix(el, fi, 0.77), 0.2, 0.19, 10, true);
      spun(F, P.iron, el, fi, [[0.74, 0.21], [0.75, 0.27], [0.82, 0.18]], 8);
      for (const o of [[0.34 * s, -0.02, -0.08], [-0.14 * s, 0, -0.34]]) ram(F, P, add(el, [o[0] * 0.55, o[1], o[2] * 0.6]), add(mix(el, fi, 0.76), [o[0] * 0.8, o[1], o[2] * 0.75]), 0.045);
      hose(F, P.pipe, [add(el, [-0.06 * s, 0, 0.2]), add(mix(el, fi, 0.4), [-0.22 * s, 0.06, 0.3]), add(mix(el, fi, 0.74), [-0.12 * s, 0.04, 0.24])], 0.026);
      if (s > 0) {
        /* left fist: a forged palm with four two-joint fingers curled under and a thumb; the knuckles carry the weight */
        box(F, P.iron, 0.62, 0.34, 0.42, add(fi, [0, 0.02, -0.03]), 0.12, 0, 0, 0.1);
        box(F, P.body, 0.56, 0.09, 0.32, add(fi, [0, 0.21, -0.02]), 0.18, 0, 0, 0.035);
        rivets(F, P.chrome, add(fi, [-0.2, 0.262, 0.01]), add(fi, [0.2, 0.262, 0.01]), 4, [0, 1, 0.15], 0.028);
        for (let i = 0; i < 4; i++) {
          const x = (i - 1.5) * 0.15;
          rod(F, P.steel, add(fi, [x - 0.066, 0.05, 0.19]), add(fi, [x + 0.066, 0.05, 0.19]), 0.062, 0.062, 6, false);
          box(F, P.iron, 0.13, 0.22, 0.14, add(fi, [x, -0.07, 0.24]), -0.18, 0, 0, 0.04);
          box(F, P.steel, 0.12, 0.07, 0.09, add(fi, [x, 0.03, 0.29]), -0.2, 0, 0, 0.02);
          rod(F, P.dark, add(fi, [x - 0.064, -0.18, 0.21]), add(fi, [x + 0.064, -0.18, 0.21]), 0.055, 0.055, 6);
          box(F, P.iron, 0.125, 0.11, 0.19, add(fi, [x, -0.24, 0.11]), 0.1, 0, 0, 0.02);
        }
        rod(F, P.steel, add(fi, [-0.3, -0.04, 0.02]), add(fi, [-0.36, -0.14, 0.18]), 0.085, 0.075, 8);
        rod(F, P.iron, add(fi, [-0.36, -0.14, 0.18]), add(fi, [-0.25, -0.25, 0.32]), 0.075, 0.05, 8, false);
      } else {
        /* right fist: a wrecking drum of cast iron, banded, studded and wrapped in chain */
        ball(F, P.dark, 0.35, fi, 1, 10, 6);
        const d = V(el).sub(V(fi)).normalize(), qb = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
        const e = new THREE.Euler().setFromQuaternion(qb);
        loop(F, P.steel, fi, 0.355, 0.04, e.x, e.y, e.z, 12);
        loop(F, P.iron, fi, 0.35, 0.035, 0, PI / 2, 0, 12);
        for (const n of [[0, 0, 1], [-0.75, 0, 0.66], [0.75, 0, 0.66], [-1, 0.1, -0.1], [1, 0.1, -0.1], [-0.6, -0.6, 0.5], [0.6, -0.6, 0.5], [0, -0.75, 0.66], [0, 0.55, 0.85]]) {
          const u = V(n).normalize(), at = (r) => [fi[0] + u.x * r, fi[1] + u.y * r, fi[2] + u.z * r];
          rod(F, P.iron, at(0.32), at(0.47), 0.092, 0.006, 6);
        }
        chain(F, P.iron, [add(mix(el, fi, 0.45), [-0.33, 0, 0.1]), add(fi, [-0.34, 0.2, 0.22]), add(fi, [0.05, 0.3, 0.3]), add(fi, [0.34, 0.12, 0.2])], 0.084);
      }
      /* heavy robots: bare steel vambraces with studs, on the outside of the forearm */
      const G = sub(F, 'armor' + tag, el), dir = V(fi).sub(V(el)).normalize();
      const out = new THREE.Vector3(s, 0, 0.55).addScaledVector(dir, -new THREE.Vector3(s, 0, 0.55).dot(dir)).normalize();
      const side = new THREE.Vector3().crossVectors(dir, out), m = new THREE.Matrix4().makeBasis(dir, out, side), gq = new THREE.Quaternion().setFromRotationMatrix(m);
      for (const g of [[0.34, 0.33, 0.3], [0.58, 0.405, 0.24]]) {
        const c = mix(el, fi, g[0]);
        shell(G, P.plate, c, g[1], 0.055, g[2], 25, 155, gq);
        for (const a of [55, 90, 125]) {
          const u = new THREE.Vector3(0, Math.sin(a * PI / 180), Math.cos(a * PI / 180)).applyQuaternion(gq);
          rod(G, P.plate, [c[0] + u.x * g[1], c[1] + u.y * g[1], c[2] + u.z * g[1]], [c[0] + u.x * (g[1] + 0.09), c[1] + u.y * (g[1] + 0.09), c[2] + u.z * (g[1] + 0.09)], 0.04, 0.004, 4, true);
        }
      }
      arms.push(G);
    }

    /* plated robots: a bolted bumper cage over the blade, cheek plates on the pauldrons' side and thick hip skirts (the core stays bare) */
    for (const y of [-7, 12]) shell(armor, P.plate, BL, 0.88, 0.05, 1.66, y - 5, y + 5);
    for (const x of [-0.7, -0.26, 0.26, 0.7]) {
      shell(armor, P.plate, BL, 0.905, 0.06, 0.09, -30, 34, null, x);
      rivet(armor, P.chrome, [x, 2.2, 0.92], [0, 0.15, 1], 0.04);
      rivet(armor, P.chrome, [x, 1.93, 0.92], [0, -0.1, 1], 0.04);
    }
    for (const s of [-1, 1]) {
      box(armor, P.plate, 0.09, 0.5, 0.56, [0.82 * s, 2.08, 0], 0.1, 0, -0.14 * s, 0.03);
      rivets(armor, P.iron, [0.87 * s, 2.25, -0.18], [0.87 * s, 2.25, 0.18], 3, [s, 0.15, 0], 0.035);
      box(armor, P.plate, 0.09, 0.38, 0.46, [0.5 * s, 1.14, -0.1], 0, 0, 0.3 * s, 0.03);
      for (const z of [-0.36, -0.02, 0.3]) rod(armor, P.plate, [0.6 * s, 2.6, z * 0.6 - 0.03], [0.78 * s, 2.86, z * 0.7 - 0.05], 0.06, 0.004, 4, true);
    }

    /* ===== legs and feet ===== */
    const legs = [];
    for (const s of [1, -1]) {
      const tag = s > 0 ? 'L' : 'R', hip = mir(HIP, s), kn = mir(KNEE, s), an = mir(ANK, s);
      const U = sub(k, 'leg' + tag, hip);
      drum(U, P, hip, 0.23, 0.2, s);
      rod(U, P.iron, hip, kn, 0.155, 0.14, 8, true);
      spun(U, P.body, hip, kn, [[0.18, 0.15], [0.26, 0.23], [0.72, 0.205], [0.8, 0.145]], 8);
      ram(U, P, add(hip, [0, -0.1, -0.22]), add(kn, [0, -0.02, -0.24]), 0.065);
      const S = sub(U, 'shin' + tag, kn);
      drum(S, P, kn, 0.18, 0.3, s);
      spun(S, P.iron, kn, an, [[0, 0.13], [0.2, 0.18], [1, 0.12]], 8);
      shell(S, P.body, add(mix(kn, an, 0.32), [0, 0, -0.04]), 0.29, 0.07, 0.38, -48, 55);
      rivets(S, P.chrome, add(mix(kn, an, 0.24), [-0.11, 0, 0.245]), add(mix(kn, an, 0.24), [0.11, 0, 0.245]), 2, [0, 0, 1], 0.03);
      ram(S, P, add(kn, [0.02 * s, 0, -0.2]), add(an, [0.02 * s, 0.06, -0.14]), 0.048);
      const Ft = sub(k, 'foot' + tag, an);
      drum(Ft, P, an, 0.14, 0.32, s);
      box(Ft, P.iron, 0.56, 0.15, 0.62, [an[0], 0.095, an[2] + 0.1], 0, 0, 0, 0.045);
      box(Ft, P.black, 0.6, 0.05, 0.7, [an[0], 0.028, an[2] + 0.1], 0, 0, 0, 0.012);
      box(Ft, P.body, 0.44, 0.1, 0.36, [an[0], 0.2, an[2] + 0.2], 0.22, 0, 0, 0.035);
      rivets(Ft, P.chrome, [an[0] - 0.15, 0.245, an[2] + 0.22], [an[0] + 0.15, 0.245, an[2] + 0.22], 3, [0, 1, 0.25], 0.028);
      for (let i = -1; i <= 1; i++) {
        const x = an[0] + i * 0.19;
        box(Ft, P.iron, 0.15, 0.13, 0.22, [x, 0.085, an[2] + 0.46], 0.14, 0, 0, 0.035);
        rod(Ft, P.plate, [x, 0.08, an[2] + 0.55], [x, 0.02, an[2] + 0.69], 0.062, 0.006, 4, true);
      }
      rod(Ft, P.steel, [an[0], 0.14, an[2] - 0.16], [an[0], 0.02, an[2] - 0.36], 0.07, 0.015, 5);
      legs.push(Ft);
    }

    const node = (kit) => ({ kit, move: [0, 0, 0] });
    const parts = {
      torso: node(T), core: node(C), head: node(H),
      cageL: node(cages[0]), cageR: node(cages[1]), halo: node(halo), arcs: node(arcs), stalk: node(stalk),
      armL: { node: T.node.getObjectByName('armL') }, armR: { node: T.node.getObjectByName('armR') },
      foreL: { node: T.node.getObjectByName('foreL') }, foreR: { node: T.node.getObjectByName('foreR') },
      legL: { node: k.node.getObjectByName('legL') }, legR: { node: k.node.getObjectByName('legR') },
      shinL: { node: k.node.getObjectByName('shinL') }, shinR: { node: k.node.getObjectByName('shinR') },
      footL: node(legs[0]), footR: node(legs[1]),
      armor: { kit: armor, move: [0, 0.03, 0.03] }, armorL: node(arms[0]), armorR: node(arms[1])
    };
    return {
      anchors: { muzzle: [0, 2.3, 1.15], eye: [0.13, 2.4, 1.3], core: [0, 3.17, -0.2] },
      parts,
      lights: { eye: H, core: C },
      animate,
      /* hit[0] is the chest (aim help uses it). The reactor sphere stands clear above the chest sphere. */
      hit: [{ x: 0, y: 2.0, z: 0.18, r: 0.83 }, { x: 0, y: 1.1, z: 0, r: 0.72 }, { x: 0, y: 2.34, z: 0.92, r: 0.28 }, { x: 1.2, y: 2.3, z: 0.08, r: 0.48 }, { x: -1.2, y: 2.3, z: 0.08, r: 0.48 },
        { x: 1.42, y: 0.8, z: 0.36, r: 0.46 }, { x: -1.42, y: 0.8, z: 0.36, r: 0.46 }, { x: 0, y: 3.17, z: -0.2, r: 0.5, crit: true }],
      radius: 1.3, mid: 1.95
    };
  }

  /* ---------- animation ---------- */
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const vec = () => new THREE.Vector3();
  const v1 = vec(), v2 = vec(), v3 = vec(), pole = vec(), target = vec(), root = vec(), bend = vec(), mid = vec(), lo = vec();
  const qT = new THREE.Quaternion(), qU = new THREE.Quaternion(), qL = new THREE.Quaternion(), qI = new THREE.Quaternion();
  const qInv = new THREE.Quaternion(), qW = new THREE.Quaternion(), eu = new THREE.Euler(), lockAt = vec();
  const m0 = new THREE.Matrix4(), m1 = new THREE.Matrix4(), bx = vec(), by = vec(), bz = vec();

  function basis(m, dir, pl) {
    bx.copy(dir).normalize();
    by.copy(pl).addScaledVector(bx, -pl.dot(bx)).normalize();
    bz.crossVectors(bx, by);
    return m.makeBasis(bx, by, bz);
  }
  /* the turn that carries the rest bone (and its bend side) onto the new bone */
  function aim(out, rest, restPole, dir, pl) {
    basis(m0, rest, restPole).transpose();
    basis(m1, dir, pl).multiply(m0);
    return out.setFromRotationMatrix(m1);
  }
  function makeLimb(a, b, c, s, pl) {
    const A = V(mir(a, s)), B = V(mir(b, s)), C = V(mir(c, s));
    return { u: B.clone().sub(A), l: C.clone().sub(B), a: B.distanceTo(A), b: C.distanceTo(B), pole: new THREE.Vector3(pl[0] * s, pl[1], pl[2]) };
  }
  const LIMB = {
    armL: makeLimb(SH, EL, FI, 1, [1, 0.1, -0.7]), armR: makeLimb(SH, EL, FI, -1, [1, 0.1, -0.7]),
    legL: makeLimb(HIP, KNEE, ANK, 1, [0.15, 0, 1]), legR: makeLimb(HIP, KNEE, ANK, -1, [0.15, 0, 1])
  };
  /* two-bone solve: root joint at `from` (robot space), end at `to`; parent = the parent's turn in robot space */
  function solve(upper, lower, L, from, to, pl, parent) {
    v1.copy(to).sub(from);
    const d = Math.min(L.a + L.b - 0.005, Math.max(Math.abs(L.a - L.b) + 0.05, v1.length()));
    v1.normalize();
    const ca = (L.a * L.a + d * d - L.b * L.b) / (2 * L.a * d), sa = Math.sqrt(Math.max(0, 1 - ca * ca));
    bend.copy(pl).addScaledVector(v1, -pl.dot(v1)).normalize();
    mid.copy(v1).multiplyScalar(ca * L.a).addScaledVector(bend, sa * L.a);          /* elbow, from the root joint */
    lo.copy(v1).multiplyScalar(d).sub(mid);
    aim(qU, L.u, L.pole, mid, pl);
    aim(qL, L.l, L.pole, lo, pl);
    upper.quaternion.copy(qI.copy(parent).invert()).multiply(qU);
    lower.quaternion.copy(qI.copy(qU).invert()).multiply(qL);
  }

  /* walk cycle of one limb: u 0..1; stance (on the floor, travelling back) then swing (lifted, travelling forward) */
  function step(u, stride, lift, out) {
    u -= Math.floor(u);
    if (u < 0.62) { out.z = stride * (0.5 - u / 0.62); out.y = 0; }
    else { const v = (u - 0.62) / 0.38; out.z = stride * (sm(v) - 0.5); out.y = lift * Math.sin(PI * v); }
  }
  const stp = { y: 0, z: 0 };

  /* 0..1 of the robot wearing this body: s.hp if bots.js sends it, else found in its list (read only) */
  function health(model, s, a) {
    if (s.hp !== undefined) return clamp01(s.hp);
    let b = a.bot;
    if (!b || b.dead || b.model !== model) {
      const list = SS.bots && SS.bots.list;
      b = a.bot = null;
      for (let i = 0; list && i < list.length; i++) if (list[i].model === model) { b = a.bot = list[i]; break; }
    }
    return b && b.maxHp ? clamp01(b.hp / b.maxHp) : 1;
  }

  function animate(model, s, dt) {
    const p = model.parts;
    if (!p.torso || !p.armL.node) return;
    let a = model.anim;
    if (!a) a = model.anim = { ph: (s.seed || 0) % 1, move: 0, raise: 0, slam: 0, was: 0, rage: 0, ram: 0, daze: 0, turn: 0, open: 0, eye: model.lights.eye || [], bot: null };
    if (!a.set) {                                   /* once per body, before bots.js merges the meshes: the halo is see-through light */
      a.set = true;
      p.halo.node.traverse((o) => { if (o.isMesh) { const m = o.material; m.transparent = true; m.blending = THREE.AdditiveBlending; m.depthWrite = false; m.opacity = 0.2; } });
    }
    dt = Math.min(0.05, dt || 0);
    const t = (s.t || 0) + (s.seed || 0) * 7, mode = s.mode || '';
    const ease = (cur, to, rate) => cur + (to - cur) * Math.min(1, rate * dt);
    a.rage = ease(a.rage, s.rage ? 1 : 0, 3);
    a.ram = ease(a.ram, /charge|rush|ram|dash/.test(mode) ? 1 : 0, 6);
    a.daze = ease(a.daze, /daz|stun|stagger/.test(mode) ? 1 : 0, 6);
    a.move = ease(a.move, clamp01(s.move || 0), 8);
    a.turn = ease(a.turn, Math.max(-1, Math.min(1, s.turn || 0)), 6);
    const dying = clamp01(s.dying || 0), alive = 1 - sm(dying * 4);
    const born = s.spawn === undefined ? 1 : clamp01(s.spawn), away = 1 - sm(born);
    const hit = clamp01(s.hit || 0), charge = clamp01(s.charge || 0), rage = a.rage, move = a.move * alive, ram = a.ram * alive, daze = a.daze * alive;

    /* the slam. attack 0..0.62 hoists both fists overhead, holds them there shaking, 0.9..1 drives them down; 1 is the impact.
       Afterwards the impact pose is held a moment and then pushed up out of, however the caller drops the value. */
    const atk = clamp01(s.attack || 0);
    if (a.was > 0.86 && (atk >= 0.999 ? a.was < 0.999 : atk < a.was - 0.3)) a.slam = 1;
    a.was = atk;
    if (atk >= 0.999) a.slam = 1; else a.slam = Math.max(0, a.slam - dt / 0.75);
    let up = 0, down = 0;
    if (a.slam > 0 && (atk < 0.3 || atk >= 0.999)) down = sm(a.slam / 0.6);
    else if (atk > 0) {
      const want = sm(atk / 0.62), fall = sm((atk - 0.9) / 0.1);
      up = want * (1 - fall); down = fall * fall;
    }
    a.raise = up > a.raise ? Math.min(up, a.raise + dt * 7) : Math.max(up, a.raise - dt * (down > 0 ? 30 : 4));
    up = a.raise * alive; down *= alive;
    const jolt = a.slam > 0.75 && atk >= 0.3 ? (a.slam - 0.75) * 4 : 0, shiver = up > 0.95 ? Math.sin(t * 47) * 0.012 : 0;

    a.ph += dt * (1.25 + 0.35 * rage + 0.9 * ram) * Math.min(1, move * 2);
    const ph = a.ph % 1, f2 = (a.ph * 2) % 1;
    const thud = (f2 < 0.2 ? sm(f2 / 0.2) : 1 - sm((f2 - 0.2) / 0.8)) * move;
    const br = Math.sin(t * (1.7 + 2.4 * rage)), stride = (0.62 + 0.45 * ram) * move;

    /* torso */
    const T = p.torso.node;
    const slump = sm((dying - 0.18) / 0.5), jerk = dying > 0 && dying < 0.3 ? Math.sin(dying * 70) * (0.3 - dying) : 0;
    T.position.set(PIV[0] + Math.sin(ph * PI * 2) * 0.05 * move + jerk * 0.2,
      PIV[1] + br * 0.018 - thud * 0.085 - down * 0.2 + up * 0.14 - hit * 0.02 - ram * 0.14 - charge * 0.08 - daze * 0.2 - away * 0.7 - slump * 0.58,
      PIV[2] + down * 0.2 - up * 0.1 - hit * 0.09);
    T.rotation.set(br * 0.012 + 0.04 * move + thud * 0.04 - up * 0.3 + down * 0.36 + shiver - hit * 0.12 + ram * 0.34 + daze * 0.22 + rage * 0.07 - charge * 0.16 + away * 0.5 + slump * 0.65 + jerk,
      Math.sin(ph * PI * 2) * 0.09 * move + a.turn * 0.1 + hit * Math.sin(t * 31) * 0.05,
      -Math.sin(ph * PI * 2) * 0.055 * move - a.turn * 0.07 + daze * Math.sin(t * 2.6) * 0.09 + slump * 0.22);
    qT.copy(T.quaternion);

    /* head: watches the target, leads a turn, scans when idle */
    const H = p.head.node, off = sm((dying - 0.22) / 0.55);
    H.position.set(HEAD[0] - PIV[0] - off * 0.55, HEAD[1] - PIV[1] - down * 0.03 + away * 0.5 - off * off * 0.55, HEAD[2] - PIV[2] + Math.sin(PI * off) * 0.4 + ram * 0.05);
    const scan = (1 - move) * (1 - clamp01(atk * 3)) * Math.sin(t * 0.63) * Math.sin(t * 0.27);
    H.rotation.set(-(s.aim || 0) - T.rotation.x * 0.55 + hit * 0.22 + daze * 0.3 - up * 0.12 + off * 1.5,
      (scan * 0.5 + a.turn * 0.35 - T.rotation.y) * alive + daze * Math.sin(t * 5) * 0.25, hit * 0.14 + Math.sin(t * 9) * 0.02 * rage + off * 2.2);

    /* fists: on the floor in a walk, overhead in the wind-up, hammered down in front at the strike */
    for (let i = 0; i < 2; i++) {
      const sx = i ? -1 : 1, tag = i ? 'R' : 'L', L = LIMB['arm' + tag], U = p['arm' + tag].node, F = p['fore' + tag].node;
      step(ph + (i ? 0.05 : 0.55), stride, 0.38 + 0.15 * ram, stp);
      target.set(FI[0] * sx + Math.sin(t * 0.9 + i * 2) * 0.012, FI[1] + stp.y * Math.min(1, move * 2), FI[2] + stp.z);
      /* a restless twitch of the drum arm when it has nothing to do */
      if (i) { const tw = Math.pow(Math.max(0, Math.sin(t * 0.8)), 14) * (1 - move); target.y += tw * 0.2; target.x -= tw * 0.06; }
      v2.set(0.92 * sx, 3.78 + shiver * 4, 0.42);
      target.lerp(v2, up);
      if (up > 0 && up < 1) { target.x += sx * Math.sin(PI * up) * 0.35; target.z += Math.sin(PI * up) * 0.75; }   /* hands travel on an arc */
      v2.set(0.74 * sx, 0.8, 1.74);
      target.lerp(v2, down);
      if (daze > 0.01) { v2.set(1.3 * sx, 0.45, 0.85); target.lerp(v2, daze); }
      if (away > 0) { v2.set(0.75 * sx, 0.42, 1.0); target.lerp(v2, away); }
      root.set((SH[0] * sx) - PIV[0], SH[1] - PIV[1], SH[2] - PIV[2]).applyQuaternion(qT).add(T.position);
      pole.set(sx, 0.1 + up * 0.3, -0.7 + up * 0.8).normalize();
      solve(U, F, L, root, target, pole, qT);
      U.position.set(SH[0] * sx - PIV[0], SH[1] - PIV[1] + br * 0.012 + hit * 0.03, SH[2] - PIV[2]);
      /* coming apart: the forearms shear off at the elbow and drop; assembling, they fly up onto it */
      const drop = sm((dying - (i ? 0.3 : 0.16)) / 0.45), gap = Math.max(drop, away);
      F.position.set((EL[0] - SH[0]) * sx + sx * gap * 0.35, EL[1] - SH[1] - gap * 0.55, EL[2] - SH[2] + gap * 0.3);
      if (gap > 0) F.rotateZ(sx * gap * 0.9);
    }

    /* legs: feet stay flat and planted whatever the body does */
    for (let i = 0; i < 2; i++) {
      const sx = i ? -1 : 1, tag = i ? 'R' : 'L', U = p['leg' + tag].node, S = p['shin' + tag].node, Ft = p['foot' + tag].node;
      step(ph + (i ? 0.5 : 0), stride, 0.24, stp);
      const x = ANK[0] * sx + sx * (slump * 0.3 + down * 0.08 + daze * 0.1), y = ANK[1] + stp.y * Math.min(1, move * 2), z = ANK[2] + stp.z - sx * 0.05 * ram;
      Ft.position.set(x, y, z);
      Ft.rotation.set(stp.y > 0 ? -stp.y * 0.9 : 0, sx * 0.1, 0);
      root.set(HIP[0] * sx - PIV[0], HIP[1] - PIV[1], HIP[2] - PIV[2]).applyQuaternion(qT).add(T.position);
      U.position.copy(root);
      target.set(x, y, z);
      pole.set(sx * (0.2 + away * 0.6 + slump * 0.8), 0, 1).normalize();
      solve(U, S, LIMB['leg' + tag], root, target, pole, qI.identity());
      S.position.set((KNEE[0] - HIP[0]) * sx, KNEE[1] - HIP[1], KNEE[2] - HIP[2]);
    }

    /* reactor: stays on its hit sphere whatever the body does (it only rides away while the robot assembles or dies) */
    const C = p.core.node, tier = s.tier || 0, hp = health(model, s, a), lock = alive * (1 - away);
    qInv.copy(T.quaternion).invert();
    /* a heavy robot is drawn 1.12 times as large and bots.js scales its hit spheres with it: the cell stays at CORE */
    lockAt.set(CORE[0], CORE[1] + charge * 0.03 + down * 0.02, CORE[2]).sub(T.position).applyQuaternion(qInv);
    C.position.set(CORE[0] - PIV[0], CORE[1] - PIV[1] + away * 0.45, CORE[2] - PIV[2]).lerp(lockAt, lock);
    eu.set(0, hit * Math.sin(t * 40) * 0.1 + slump * 0.8, slump * 0.35);
    C.quaternion.copy(qInv).slerp(qI.identity(), 1 - lock).multiply(qW.setFromEuler(eu));
    C.scale.setScalar(1 + charge * 0.08 + Math.max(0, br) * 0.015 + daze * 0.04);
    const St = p.stalk.node;
    St.position.set(SOCKET[0] - PIV[0], SOCKET[1] - PIV[1], SOCKET[2] - PIV[2]);
    v3.set(0, 0.03, 0).applyQuaternion(C.quaternion).add(C.position).sub(St.position);
    const len = v3.length();
    St.quaternion.setFromUnitVectors(UP, v3.normalize());
    St.scale.set(1, Math.max(0.02, len), 1);
    /* the cage opens in a wind-up */
    a.open = ease(a.open, clamp01(Math.max(atk * 2, up, charge, ram)) * alive, 9);
    p.cageL.node.rotation.z = -0.36 * a.open; p.cageR.node.rotation.z = 0.36 * a.open;
    /* hurt: it dims, stutters when nearly gone, and throws arcs more and more of the time */
    const arc = p.arcs.node;
    arc.visible = alive > 0.01 && hp < 0.66 && (Math.sin(t * 37) * Math.sin(t * 23.3) > -0.3 + hp * 1.2 || (hit > 0.6 && hp < 0.5));
    if (arc.visible) arc.rotation.set(0, Math.floor(t * 14) * 2.4, 0);
    let core = 1.06 + 0.14 * Math.sin(t * (3 + 6 * rage)) + charge * 0.7 + hit * 0.8 + daze * 0.35 * (1 + Math.sin(t * 14));
    core *= 0.45 + 0.55 * hp;
    if (hp < 0.35 && Math.sin(t * 29) * Math.sin(t * 17) > 0.45) core *= 0.65;
    let eye = 1.25 + up * 0.7 + jolt * 0.4 + charge * 0.3 + rage * (0.3 + 0.25 * Math.sin(t * 17));
    if (daze > 0.5) eye *= Math.sin(t * 23) > 0 ? 1 : 0.25;
    if (dying > 0) { const f = dying < 0.45 ? 1 + dying * 2.5 : Math.max(0.06, 1 - (dying - 0.45) * 2.4); core = f * (0.8 + 0.3 * Math.sin(dying * 90)); eye = Math.max(0.04, 1 - dying * 2) * (Math.sin(dying * 60) > -0.3 ? 1 : 0.2); }
    const birth = sm((born - 0.55) / 0.45);
    core *= 0.15 + 0.85 * birth; eye *= birth;
    K.light(model, 'core', core);
    /* plain robots: amber-red eye; plated: whiter amber; heavy: hard red */
    const g = tier === 1 ? 5 : 1;              /* plain: red; plated: amber; heavy: white-hot red */
    for (let i = 0; i < a.eye.length; i++) a.eye[i].color.setRGB(eye * (tier === 2 ? 1.6 : 1), eye * g * (tier === 2 ? 4 : 1), eye * (tier === 2 ? 5 : 1));

    /* armour: plated shows the cage and skirts, heavy adds the studded vambraces */
    const av = Math.max(p.armor.v || 0, tier > 0 ? 1 : 0);
    p.armor.node.visible = av > 0.01;
    p.armorL.node.visible = p.armorR.node.visible = av > 0.01 && tier !== 1;
  }

  K.register('bot:bruiser', build);
})();
