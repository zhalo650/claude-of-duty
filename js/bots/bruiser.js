'use strict';
/* Robot model "bruiser": THE HENCHMAN, the Junk King's runner. A lean two-legged hunter bent forward over its own chest: sprung
   legs that fold backwards like a wolf's, a narrow cage of ribs round a furnace cell (the weak point), a long low skull with two of the
   King's gold rebar spikes bent back over it, one armoured shoulder to hit you with (its left) and a long hooked blade for the other arm.
   Black iron and scorched orange plate, the King's own colours, and a strip of his torn banner flying from its back.
   The body turns about the cell, so the cell stays where its hit sphere is whatever the pose; the ribs spring open when it commits.
   Robot space: +Y up, faces +Z, so its own left is +X. Contract section 10. Two-bone IK: the animation says where hands and hocks go. */
(function () {
  const SS = window.SS, K = SS.kit, PI = Math.PI;

  /* ---------- skeleton (robot space, rest pose) ---------- */
  const PIV = [0, 1.4, 0.16];                                                                   /* the body turns about the cell */
  const SH = [0.4, 1.7, 0.02], EL = [0.62, 1.32, -0.2], FI = [0.56, 1.02, 0.2];                  /* left arm; right mirrors x */
  const HIP = [0.19, 1.04, -0.24], KNEE = [0.29, 0.76, 0.16], HOCK = [0.27, 0.38, -0.3];
  const HEAD = [0, 1.8, 0.2], CORE = [0, 1.4, 0.24];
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
  function rivet(k, paint, p, n, r) {                                      /* a four-sided head: 4 triangles */
    const g = new THREE.BufferGeometry(), c = [[r, 0, 0], [0, 0, -r], [-r, 0, 0], [0, 0, r]], pos = [];
    for (let i = 0; i < 4; i++) pos.push(...c[i], ...c[(i + 1) % 4], 0, r * 0.75, 0);
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    turn(g, new THREE.Quaternion().setFromUnitVectors(UP, V(n).normalize()));
    g.translate(p[0], p[1], p[2]);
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
  function hose(k, paint, pts, r) {
    const c = new THREE.CatmullRomCurve3(pts.map(V), false, 'centripetal');
    put(k, new THREE.TubeGeometry(c, (pts.length - 1) * 2, r, 4, false), paint);
  }
  function ball(k, paint, r, p, sy, ws, hs) {
    const g = new THREE.SphereGeometry(r, ws || 10, hs || 6);
    g.scale(1, sy || 1, 1); g.translate(p[0], p[1], p[2]);
    put(k, g, paint);
  }

  /* a sculpted solid: rings along an axis ('z' or 'y'), each [x, y, z, half width, half height, squareness 0..1]; closed at both ends */
  function loft(k, paint, axis, rings, n) {
    const pos = [], R = rings.map((r) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        const a = (i + 0.5) / n * PI * 2, c = Math.cos(a), s = Math.sin(a), q = 1 + (r[5] || 0) * (1 / Math.max(Math.abs(c), Math.abs(s)) - 1);
        const u = c * r[3] * q, v = s * r[4] * q;
        out.push(axis === 'z' ? [r[0] + u, r[1] + v, r[2]] : [r[0] + u, r[1], r[2] + v]);
      }
      return out;
    });
    const mid = rings.map((r) => [r[0], r[1], r[2]]);
    for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < n; i++) {
      const h = (i + 1) % n, a = R[j][i], b = R[j][h], c = R[j + 1][h], d = R[j + 1][i];
      const f = (axis === 'z') === (rings[1][axis === 'z' ? 2 : 1] > rings[0][axis === 'z' ? 2 : 1]);
      if (f) pos.push(...a, ...b, ...c, ...a, ...c, ...d); else pos.push(...a, ...c, ...b, ...a, ...d, ...c);
    }
    for (const e of [0, R.length - 1]) for (let i = 0; i < n; i++) {
      const h = (i + 1) % n, a = R[e][i], b = R[e][h], m = mid[e], fwd = rings[1][axis === 'z' ? 2 : 1] > rings[0][axis === 'z' ? 2 : 1];
      if ((e === 0) === ((axis === 'z') === fwd)) pos.push(...m, ...b, ...a); else pos.push(...m, ...a, ...b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    put(k, g, paint);
  }
  /* a flat shape [[z, y], ...] cut from plate of thickness t, standing at x (a blade, a fin), turned about its own point at by q */
  function cut(k, paint, pts, t, at, q) {
    const s = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1]))), b = Math.min(0.012, t * 0.35);
    const g = new THREE.ExtrudeGeometry(s, { depth: t - 2 * b, steps: 1, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1 });
    g.translate(0, 0, -(t - 2 * b) / 2); g.rotateY(-PI / 2);
    if (q) turn(g, q);
    g.translate(at[0], at[1], at[2]);
    put(k, g, paint);
  }

  /* ---------- the model ---------- */
  function build(k) {
    k.own();
    k.o = [0, 0, 0];
    const M = (hex, rough, metal, wear, grain) => K.metal(hex, { rough, metal, wear, grain: grain === undefined ? 3 : grain });
    const P = {
      iron: M(0x2b2b34, 0.46, 0.75, 0.9), iron2: M(0x474550, 0.5, 0.75, 0.9), dark: M(0x18181e, 0.66, 0.45, 0.5), black: M(0x101014, 0.75, 0.15, 0.3, 1),
      orange: M(0xb14a18, 0.62, 0.3, 1), scorch: M(0x4a2417, 0.8, 0.35, 1), steel: M(0x8d9099, 0.3, 0.9, 0.8), blade: K.steel(0xc4c9d2),
      gold: M(0xf0b429, 0.25, 0.95, 0.4), cloth: M(0x7a1a14, 0.95, 0, 0, 1), plate: M(0x9aa0ab, 0.4, 0.85, 1),
      eye: K.glow(0xffc24a), cell: K.glow(0xff6412), hot: K.glow(0xffc870)
    };

    /* ===== torso: pelvis, a bare spine, the shoulder yoke ===== */
    const T = sub(k, 'torso', PIV);
    loft(T, P.iron, 'y', [[0, 0.9, -0.24, 0.07, 0.09, 0.4], [0, 1.0, -0.25, 0.15, 0.13, 0.5], [0, 1.1, -0.25, 0.13, 0.12, 0.5], [0, 1.15, -0.24, 0.07, 0.08, 0.3]], 8);
    for (const s of [-1, 1]) {
      rod(T, P.steel, [0.1 * s, 1.04, -0.24], [0.2 * s, 1.04, -0.24], 0.085, 0.085, 8, false);
      cut(T, P.orange, [[-0.12, 0.02], [0.06, 0.1], [0.12, 0.02], [0.03, -0.15], [-0.05, -0.12]], 0.04, [0.13 * s, 1.08, -0.14], Q(-0.25, 0.25 * s, 0.2 * s));      /* hip plates */
    }
    const SP = [[0, 1.12, -0.27], [0, 1.27, -0.27], [0, 1.44, -0.24], [0, 1.6, -0.16], [0, 1.74, -0.04]];
    hose(T, P.black, SP, 0.05);
    for (let i = 0; i < 6; i++) {                                                   /* vertebrae, each with a spike raked back */
      const t = i / 5 * 3.99, j = Math.floor(t), p = mix(SP[j], SP[j + 1], t - j), a = 0.75 - i * 0.17;
      box(T, i % 2 ? P.iron2 : P.iron, 0.13 - Math.abs(i - 3) * 0.008, 0.07, 0.12, p, a * 0.5);
      rod(T, P.steel, [p[0], p[1] + 0.01, p[2] - 0.04], [p[0], p[1] + 0.04 + i * 0.012, p[2] - 0.17 - (i > 1 && i < 5 ? 0.05 : 0)], 0.032, 0.004, 4);
    }
    for (const s of [-1, 1]) {                                                     /* the bellows of the waist, drawn like tendons */
      hose(T, P.black, [[0.1 * s, 1.1, -0.18], [0.17 * s, 1.22, -0.06], [0.16 * s, 1.36, 0.0]], 0.032);
      rod(T, P.steel, [0.08 * s, 1.12, -0.3], [0.15 * s, 1.5, -0.24], 0.02, 0.02, 5);
    }
    /* the yoke: one hard arch over the ribs from shoulder to shoulder, orange where the paint has held */
    loft(T, P.iron, 'y', [[0, 1.55, -0.06, 0.2, 0.13, 0.4], [0, 1.64, -0.05, 0.33, 0.17, 0.5], [0, 1.74, -0.04, 0.34, 0.16, 0.5], [0, 1.81, -0.05, 0.2, 0.1, 0.4]], 10);
    for (const s of [-1, 1]) {
      cut(T, P.orange, [[-0.2, -0.02], [-0.08, 0.1], [0.14, 0.08], [0.2, -0.02], [0.1, -0.1], [-0.1, -0.09]], 0.045, [0.2 * s, 1.78, 0.0], Q(0.1, 0, -1.15 * s));     /* trapezius plates */
      rod(T, P.steel, [0.24 * s, 1.7, 0.02], [0.44 * s, 1.7, 0.02], 0.07, 0.07, 8);
    }
    box(T, P.gold, 0.2, 0.05, 0.03, [0, 1.6, 0.115], -0.15, 0, 0, 0.01);               /* the King's mark: a gold bar and three teeth over the cell */
    for (const x of [-0.07, 0, 0.07]) rod(T, P.gold, [x, 1.62, 0.115], [x, 1.68 + (x ? 0 : 0.03), 0.12], 0.022, 0.003, 4);
    /* one bent exhaust over the right shoulder blade */
    hose(T, P.iron2, [[-0.16, 1.58, -0.2], [-0.2, 1.78, -0.3], [-0.2, 1.98, -0.42], [-0.19, 2.06, -0.54]], 0.045);
    rod(T, P.scorch, [-0.192, 2.03, -0.5], [-0.188, 2.08, -0.58], 0.056, 0.062, 8);
    rod(T, P.cell, [-0.19, 2.06, -0.545], [-0.189, 2.07, -0.56], 0.045, 0.045, 6, false);

    /* ===== the furnace cell and its cage of ribs ===== */
    const C = sub(T, 'core', CORE);
    rod(C, P.iron, [0, 1.22, 0.18], [0, 1.28, 0.21], 0.1, 0.12, 8, false);
    spun(C, P.cell, [0, 1.25, 0.2], [0, 1.57, 0.24], [[0, 0.06], [0.14, 0.12], [0.5, 0.15], [0.86, 0.11], [1, 0.05]], 10);
    loop(C, P.hot, [0, 1.41, 0.222], 0.15, 0.026, PI / 2, 0, 0, 9);
    for (let i = 0; i < 4; i++) {                                                  /* the grate: iron staves over the fire, so it is a furnace and not a lamp */
      const u = [-1.35, -0.62, 0.3, 1.2][i], x = Math.sin(u), z = Math.cos(u);
      hose(C, P.dark, [[x * 0.08, 1.24, 0.2 + z * 0.07], [x * 0.152, 1.33, 0.21 + z * 0.15], [x * 0.16, 1.45, 0.22 + z * 0.16], [x * 0.07, 1.575, 0.24 + z * 0.07]], 0.013);
    }
    const cages = [1, -1].map((s) => {
      const G = sub(T, s > 0 ? 'cageL' : 'cageR', [0.2 * s, 1.42, -0.06]);
      for (let i = 0; i < 4; i++) {
        const y = 1.57 - i * 0.095, w = 0.29 - i * 0.03, z = 0.42 - i * 0.03;
        hose(G, i % 2 ? P.iron2 : P.steel, [[0.09 * s, y + 0.03, -0.16], [w * s, y + 0.02, 0.0], [w * 0.92 * s, y - 0.02, 0.22], [0.045 * s, y - 0.055, z]], 0.026 - i * 0.002);
      }
      cut(G, P.orange, [[-0.14, 0.12], [0.1, 0.1], [0.13, -0.02], [-0.02, -0.13], [-0.14, -0.05]], 0.03, [0.285 * s, 1.52, 0.06], Q(0, 0.12 * s, 0.1 * s));
      box(G, P.iron, 0.035, 0.36, 0.05, [0.055 * s, 1.37, 0.37], 0.09, 0.2 * s, 0, 0.01);        /* the halves close on this bar */
      return G;
    });

    /* ===== head: a long low skull, no neck to speak of ===== */
    const H = sub(T, 'head', HEAD);
    rod(H, P.black, [0, 1.74, 0.06], [0, 1.83, 0.24], 0.075, 0.07, 8);
    loft(H, P.iron, 'z', [[0, 1.86, 0.1, 0.07, 0.06, 0.3], [0, 1.885, 0.18, 0.125, 0.085, 0.4], [0, 1.88, 0.32, 0.12, 0.08, 0.5], [0, 1.845, 0.48, 0.075, 0.055, 0.5], [0, 1.815, 0.6, 0.045, 0.035, 0.4]], 10);
    loft(H, P.orange, 'z', [[0, 1.95, 0.08, 0.04, 0.02, 0.2], [0, 1.968, 0.2, 0.085, 0.022, 0.4], [0, 1.945, 0.36, 0.07, 0.022, 0.4], [0, 1.89, 0.52, 0.03, 0.018, 0.2]], 8);      /* brow and muzzle plate */
    for (const s of [-1, 1]) {
      cut(H, P.black, [[-0.07, -0.02], [-0.05, 0.028], [0.09, -0.005], [0.06, -0.035]], 0.02, [0.112 * s, 1.885, 0.36], Q(0, -0.16 * s, 0));
      cut(H, P.eye, [[-0.05, -0.008], [-0.04, 0.018], [0.07, -0.006], [0.045, -0.02]], 0.02, [0.12 * s, 1.886, 0.36], Q(0, -0.16 * s, 0));       /* two slits, slanted: a scowl */
      cut(H, P.iron2, [[-0.12, 0.03], [0.06, 0.025], [0.14, -0.035], [0.02, -0.075], [-0.1, -0.04]], 0.03, [0.115 * s, 1.83, 0.3], Q(0, -0.14 * s, 0.1 * s));   /* cheek */
      /* two spikes off the King's crown, bent back */
      hose(H, P.gold, [[0.075 * s, 1.95, 0.2], [0.1 * s, 2.06, 0.12], [0.12 * s, 2.13, -0.04], [0.15 * s, 2.13 + (s > 0 ? 0.05 : -0.02), -0.2]], 0.021);
      rod(H, P.gold, [0.15 * s, 2.13 + (s > 0 ? 0.05 : -0.02), -0.2], [0.162 * s, 2.14 + (s > 0 ? 0.08 : -0.03), -0.3], 0.021, 0.002, 5);
      for (let i = 0; i < 4; i++) rod(H, P.steel, [(0.07 - i * 0.008) * s, 1.8 - i * 0.004, 0.4 + i * 0.055], [(0.066 - i * 0.008) * s, 1.745 + i * 0.002, 0.41 + i * 0.055], 0.016, 0.002, 4);
    }
    const J = sub(H, 'jaw', [0, 1.8, 0.2]);
    loft(J, P.iron2, 'z', [[0, 1.775, 0.18, 0.09, 0.03, 0.4], [0, 1.75, 0.34, 0.085, 0.03, 0.5], [0, 1.745, 0.5, 0.05, 0.024, 0.5], [0, 1.755, 0.59, 0.03, 0.018, 0.3]], 8);
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) rod(J, P.steel, [(0.064 - i * 0.009) * s, 1.765, 0.37 + i * 0.058], [(0.066 - i * 0.009) * s, 1.82 - i * 0.004, 0.385 + i * 0.058], 0.015, 0.002, 4);

    /* ===== arms ===== */
    const armor = sub(T, 'armor', PIV);
    for (const s of [1, -1]) {
      const tag = s > 0 ? 'L' : 'R', sh = mir(SH, s), el = mir(EL, s), fi = mir(FI, s);
      const A = sub(T, 'arm' + tag, sh);
      ball(A, P.iron2, 0.115, sh, 1, 9, 6);
      spun(A, P.iron, sh, el, [[0.02, 0.06], [0.2, 0.1], [0.5, 0.088], [0.85, 0.052], [1, 0.06]], 8);
      rod(A, P.steel, add(sh, [0, -0.05, -0.09]), add(el, [0, 0.07, -0.06]), 0.02, 0.02, 5);
      const F = sub(A, 'fore' + tag, el);
      rod(F, P.steel, add(el, [-0.07 * s, 0, 0]), add(el, [0.07 * s, 0, 0]), 0.062, 0.062, 8, false);
      spun(F, P.iron, el, fi, [[0, 0.045], [0.18, 0.088], [0.45, 0.08], [0.9, 0.045], [1, 0.05]], 8);
      hose(F, P.black, [add(el, [-0.05 * s, 0.02, 0.06]), add(mix(el, fi, 0.5), [-0.1 * s, 0.03, 0.06]), add(fi, [-0.03 * s, 0.03, 0])], 0.018);
      if (s > 0) {
        /* THE SHOULDER: a slab of armour far too big for the rest of it, layered, spiked: this is what hits you */
        for (let i = 0; i < 3; i++) cut(A, i === 1 ? P.scorch : P.orange, [[-0.24 + i * 0.03, -0.06], [-0.16, 0.14 - i * 0.02], [0.08, 0.17 - i * 0.02], [0.25 - i * 0.02, 0.05], [0.2 - i * 0.02, -0.1], [-0.12, -0.14]], 0.055,
          add(sh, [0.03 + i * 0.075, 0.12 - i * 0.085, 0.02]), Q(0, 0, -1.05 + i * 0.42));
        for (const q of [[0.05, 0.2, 0.16, 0.05, 0.36, 0.27], [0.12, 0.18, -0.02, 0.2, 0.37, 0.0], [0.17, 0.1, 0.15, 0.31, 0.2, 0.27]]) rod(A, P.blade, add(sh, [q[0], q[1], q[2]]), add(sh, [q[3], q[4], q[5]]), 0.042, 0.003, 5);
        cut(A, P.gold, [[-0.2, -0.012], [-0.14, 0.018], [0.18, 0.018], [0.23, -0.012]], 0.02, add(sh, [0.2, -0.04, 0.02]), Q(0, 0, -0.1));
        /* a hand of three long talons and a thumb */
        box(F, P.iron2, 0.11, 0.08, 0.12, add(fi, [0, -0.01, 0.02]), 0.3);
        for (let i = -1; i <= 1; i++) {
          const a = add(fi, [i * 0.045, -0.03, 0.08]), b = add(fi, [i * 0.07, -0.09, 0.19]), c = add(fi, [i * 0.075, -0.24, 0.27]);
          rod(F, P.iron, a, b, 0.026, 0.022, 5); rod(F, P.blade, b, c, 0.026, 0.002, 5);
        }
        rod(F, P.blade, add(fi, [-0.06, -0.02, 0.04]), add(fi, [-0.13, -0.16, 0.13]), 0.024, 0.002, 5);
      } else {
        cut(A, P.scorch, [[-0.13, -0.05], [-0.09, 0.09], [0.08, 0.1], [0.14, 0], [0.06, -0.1]], 0.04, add(sh, [-0.09, 0.06, 0]), Q(0, 0, 0.7));
        /* THE HOOK: a long blade bolted along the forearm, running past the wrist and bent in at the tip, a second edge behind the elbow */
        const d = V(fi).sub(V(el)).normalize(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
        cut(F, P.blade, [[-0.34, 0.03], [-0.1, 0.055], [0.4, 0.05], [0.82, 0.02], [1.04, -0.1], [1.1, -0.3], [0.98, -0.16], [0.78, -0.09], [0.4, -0.07], [0, -0.05]], 0.028, add(el, [-0.085, 0, 0]), q);
        cut(F, P.orange, [[0.02, 0.07], [0.32, 0.066], [0.36, 0], [0.3, -0.05], [0.04, -0.05]], 0.05, add(el, [-0.09, 0, 0]), q);
        for (const t of [0.25, 0.75]) rod(F, P.steel, add(mix(el, fi, t), [-0.13, 0, 0]), add(mix(el, fi, t), [0.03, 0, 0]), 0.026, 0.026, 6, false);
        ball(F, P.iron2, 0.06, fi, 1, 7, 5);
      }
    }
    /* plated: a bare steel collar, a skull cap and shin guards (the cell stays bare) */
    for (const s of [-1, 1]) {
      cut(armor, P.plate, [[-0.2, 0], [-0.1, 0.12], [0.16, 0.1], [0.24, -0.02], [0.05, -0.08]], 0.035, [0.24 * s, 1.835, 0.03], Q(0.1, 0, -1.1 * s));
      cut(armor, P.plate, [[-0.17, 0.1], [0.05, 0.12], [0.1, -0.03], [-0.02, -0.14], [-0.17, -0.06]], 0.03, [0.325 * s, 1.5, 0.0], Q(0, 0.1 * s, 0.1 * s));
      rivet(armor, P.gold, [0.27 * s, 1.88, 0.09], [0.5 * s, 1, 0], 0.03);
    }

    /* the Heavy (only when a stage asks for one; bots.js shows this part): the same burning vents the others wear */
    const heavy = sub(T, 'heavy', PIV), vent = K.glow(0xffa22a);
    for (const s of [-1, 1]) {
      const a = [0.2 * s, 1.6, -0.2], b = [0.36 * s, 2.3, -0.72];
      rod(heavy, P.iron, a, mix(a, b, 0.4), 0.075, 0.062, 7); rod(heavy, vent, mix(a, b, 0.4), mix(a, b, 0.9), 0.046, 0.036, 6); rod(heavy, P.iron2, mix(a, b, 0.88), mix(a, b, 1.06), 0.055, 0.068, 7, false);
      for (const q of [0.5, 0.66]) rod(heavy, P.black, mix(a, b, q), mix(a, b, q + 0.05), 0.06, 0.06, 7);
    }
    heavy.node.visible = false;

    /* ===== the strip of the King's banner ===== */
    const rag = sub(T, 'rag', [0.02, 1.52, -0.26]);
    cut(rag, P.cloth, [[0, 0.02], [-0.03, -0.5], [-0.012, -0.62], [0, -0.52], [0.012, -0.7], [0.025, -0.48], [0.03, 0.02]].map((q) => [q[0] * 4, q[1]]), 0.014, [0.02, 1.52, -0.29], Q(0, PI / 2, 0));

    /* ===== legs: thigh, shin, and a long foot that stands on its toes ===== */
    const feet = [];
    for (const s of [1, -1]) {
      const tag = s > 0 ? 'L' : 'R', hip = mir(HIP, s), kn = mir(KNEE, s), hk = mir(HOCK, s);
      const U = sub(k, 'leg' + tag, hip);
      spun(U, P.iron, hip, kn, [[0, 0.08], [0.18, 0.135], [0.42, 0.13], [0.75, 0.08], [1, 0.065]], 9);
      const uq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), V(kn).sub(V(hip)).normalize());
      cut(U, P.orange, [[0.02, 0.07], [0.12, 0.15], [0.3, 0.13], [0.42, 0.05], [0.34, -0.05], [0.1, -0.07]], 0.045, add(hip, [0.115 * s, 0.01, 0]), uq);
      rod(U, P.steel, add(hip, [0, -0.09, -0.02]), add(kn, [0, -0.06, -0.06]), 0.024, 0.024, 6);
      const S = sub(U, 'shin' + tag, kn);
      rod(S, P.steel, add(kn, [-0.085, 0, 0]), add(kn, [0.085, 0, 0]), 0.07, 0.07, 8, false);
      rod(S, P.iron2, add(kn, [0, 0.03, 0.03]), add(kn, [0, 0.13, 0.13]), 0.05, 0.004, 5);                       /* knee spike */
      spun(S, P.iron2, kn, hk, [[0, 0.055], [0.2, 0.1], [0.42, 0.086], [0.8, 0.042], [1, 0.05]], 8);
      rod(S, P.steel, add(kn, [0, -0.07, -0.08]), add(hk, [0, 0.12, 0.0]), 0.018, 0.018, 5);
      const Ft = sub(k, 'foot' + tag, hk), toe = [hk[0], 0.06, hk[2] + 0.24];
      rod(Ft, P.steel, add(hk, [-0.065, 0, 0]), add(hk, [0.065, 0, 0]), 0.055, 0.055, 7, false);
      spun(Ft, P.iron, hk, toe, [[0, 0.05], [0.3, 0.062], [0.8, 0.042], [1, 0.055]], 7);
      cut(Ft, P.scorch, [[-0.02, 0.0], [0.1, 0.03], [0.24, -0.16], [0.24, -0.27], [0.14, -0.2]], 0.075, add(hk, [0, 0.02, 0.03]));
      rod(Ft, P.blade, add(hk, [0, -0.02, -0.03]), add(hk, [0, -0.1, -0.19]), 0.034, 0.003, 5);                     /* spur */
      for (let i = -1; i <= 1; i++) {
        const a = add(toe, [i * 0.05, 0, 0.0]), b = add(toe, [i * 0.1, 0.012, 0.14]), c = add(toe, [i * 0.125, -0.055, 0.27]);
        rod(Ft, P.iron, a, b, 0.042, 0.036, 6); rod(Ft, P.blade, b, c, 0.038, 0.003, 5);
      }
      feet.push(Ft);
    }

    const node = (kit) => ({ kit, move: [0, 0, 0] }), named = (n) => ({ node: k.node.getObjectByName(n) });
    const parts = {
      torso: node(T), core: node(C), head: node(H), jaw: node(J), cageL: node(cages[0]), cageR: node(cages[1]), rag: node(rag), armor: node(armor),
      armL: named('armL'), armR: named('armR'), foreL: named('foreL'), foreR: named('foreR'),
      legL: named('legL'), legR: named('legR'), shinL: named('shinL'), shinR: named('shinR'), footL: node(feet[0]), footR: node(feet[1])
    };
    return {
      anchors: { muzzle: [0, 1.4, 0.55], eye: [0, 1.88, 0.45], core: CORE },
      parts,
      lights: { eye: H, core: C },
      animate,
      /* hit[0] is the chest (aim help uses it); the cell stands out in front of it */
      hit: [{ x: 0, y: 1.42, z: -0.02, r: 0.44 }, { x: 0, y: 1.42, z: 0.34, r: 0.27, crit: true }, { x: 0, y: 1.86, z: 0.36, r: 0.25 }, { x: 0, y: 0.98, z: -0.18, r: 0.36 },
        { x: 0.5, y: 1.62, z: 0.02, r: 0.27 }, { x: 0, y: 0.45, z: -0.05, r: 0.36 }],
      radius: 0.72, mid: 1.3
    };
  }

  /* ---------- animation ---------- */
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const vec = () => new THREE.Vector3();
  const v1 = vec(), v2 = vec(), v3 = vec(), pole = vec(), target = vec(), root = vec(), bend = vec(), mid = vec(), lo = vec();
  const qT = new THREE.Quaternion(), qU = new THREE.Quaternion(), qL = new THREE.Quaternion(), qI = new THREE.Quaternion();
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
    legL: makeLimb(HIP, KNEE, HOCK, 1, [0.22, 0, 1]), legR: makeLimb(HIP, KNEE, HOCK, -1, [0.22, 0, 1])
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


  const stp = { y: 0, z: 0 };
  /* one foot of the run: u 0..1; a short stance travelling back, then a long high swing */
  function step(u, stride, lift, out) {
    u -= Math.floor(u);
    if (u < 0.42) { out.z = stride * (0.5 - u / 0.42); out.y = 0; }
    else { const v = (u - 0.42) / 0.58; out.z = stride * (sm(v) - 0.5); out.y = lift * Math.sin(PI * Math.pow(v, 0.8)); }
  }

  function animate(model, s, dt) {
    const p = model.parts;
    if (!p.torso || !p.armL.node) return;
    let a = model.anim;
    if (!a) a = model.anim = { ph: (s.seed || 0) % 1, move: 0, turn: 0, coil: 0, rush: 0, daze: 0, wind: 0, was: 0, cut: 9, open: 0, lash: 0 };
    dt = Math.min(0.05, dt || 0);
    const t = (s.t || 0) + (s.seed || 0) * 7, mode = s.mode || '', charge = clamp01(s.charge || 0), atk = clamp01(s.attack || 0), hit = clamp01(s.hit || 0);
    const ease = (cur, to, rate) => cur + (to - cur) * Math.min(1, rate * dt);
    const going = mode === 'charge' && charge > 0.99, coiling = mode === 'charge' && !going;
    a.rush = ease(a.rush, going ? 1 : 0, going ? 26 : 9);
    a.coil = ease(a.coil, coiling ? 1 : 0, coiling ? 13 : 22);
    a.daze = ease(a.daze, mode === 'stagger' ? 1 : 0, 9);
    a.move = ease(a.move, clamp01(s.move || 0), 10);
    a.turn = ease(a.turn, Math.max(-1, Math.min(1, s.turn || 0)), 8);
    /* the rake: the hook goes up and back, and is through before you have seen it move */
    if (atk >= 0.999 && a.was < 0.999) a.cut = 0;
    a.was = atk; a.cut += dt;
    a.wind = ease(a.wind, atk > 0 && atk < 0.999 ? 1 : 0, atk > 0 ? 14 : 30);
    const slash = a.cut < 0.4 ? (a.cut < 0.09 ? sm(a.cut / 0.09) : 1 - sm((a.cut - 0.09) / 0.31)) : 0;
    const dying = clamp01(s.dying || 0), alive = 1 - sm(dying * 4), born = s.spawn === undefined ? 1 : clamp01(s.spawn), away = 1 - sm(born);
    const move = a.move * alive, rush = a.rush * alive, coil = a.coil * alive, daze = a.daze * alive, wind = a.wind * alive;
    const run = sm(move * 1.3 - 0.2) * (1 - coil), stalk = 1 - Math.max(run, rush);
    const slump = sm((dying - 0.12) / 0.5), jerk = dying > 0 && dying < 0.3 ? Math.sin(dying * 80) * (0.3 - dying) : 0;

    a.ph += dt * (1.1 + 1.5 * run + 1.1 * rush) * Math.min(1, move * 2.5 + rush);
    const ph = a.ph % 1, sw = Math.sin(ph * PI * 2), beat = Math.abs(Math.cos(ph * PI * 2));
    const shiver = coil > 0.5 ? Math.sin(t * 61) * 0.012 * charge : 0, br = Math.sin(t * 3.4);

    /* the body, turned about the cell */
    const T = p.torso.node;
    T.position.set(PIV[0] + sw * 0.03 * run + jerk * 0.15 + shiver,
      PIV[1] + br * 0.012 * stalk + ((beat - 0.5) * 0.1 - 0.1) * run - coil * 0.27 - rush * 0.1 - wind * 0.06 - daze * 0.2 - hit * 0.03 - away * 0.75 - slump * 0.95 - slash * 0.08,
      PIV[2] - coil * 0.12 - hit * 0.07 + slash * 0.12 + rush * 0.05);
    T.rotation.set(0.18 + 0.52 * run + 0.3 * coil + 0.4 * rush + 0.04 * br * stalk - wind * 0.16 + slash * 0.34 + daze * (0.42 + 0.06 * Math.sin(t * 7)) - hit * 0.22 + away * 0.8 + slump * 1.0 + jerk,
      sw * 0.13 * run - rush * 0.55 - coil * 0.22 - wind * 0.55 + slash * 0.75 + a.turn * 0.12 + daze * Math.sin(t * 4.1) * 0.12,
      -a.turn * 0.22 * run - sw * 0.05 * run + rush * 0.12 + daze * Math.sin(t * 5.2) * 0.13 + slump * 0.35 + hit * Math.sin(t * 37) * 0.06, 'YXZ');
    qT.copy(T.quaternion);

    /* the head stays level and on you whatever the body does; the jaw drops when it means it */
    const H = p.head.node, off = sm((dying - 0.25) / 0.55), look = Math.pow(Math.max(0, Math.sin(t * 1.7)), 12) * stalk * (1 - coil);
    H.position.set(HEAD[0] - PIV[0] + off * 0.3, HEAD[1] - PIV[1] - off * off * 0.4 + coil * 0.02, HEAD[2] - PIV[2] + run * 0.03 + off * 0.25);
    H.rotation.set(-(s.aim || 0) * 0.7 - (T.rotation.x - 0.06) * 0.85 * (1 - daze * 0.8) + hit * 0.3 + off * 1.3, -T.rotation.y * 0.9 * alive + daze * Math.sin(t * 6) * 0.3, look * 0.35 - T.rotation.z * 0.7 + hit * 0.18 + off * 1.8, 'YXZ');
    p.jaw.node.rotation.x = 0.06 + 0.06 * br * stalk + 0.1 * beat * run + 0.55 * Math.max(coil, rush, wind, slash) + 0.4 * daze + hit * 0.25 + look * 0.2 + off * 0.5;

    /* arms. stalking: low and wide in front; running: swept back like fins; coiled: talons on the floor, hook cocked behind */
    for (let i = 0; i < 2; i++) {
      const sx = i ? -1 : 1, tag = i ? 'R' : 'L', L = LIMB['arm' + tag], U = p['arm' + tag].node, F = p['fore' + tag].node, sv = i ? -sw : sw;
      target.set((0.56 + 0.05 * Math.sin(t * 2.1 + i * 2)) * sx, 1.0 + br * 0.02, 0.42 + 0.04 * Math.sin(t * 2.6 + i));
      if (run > 0) { v2.set(0.62 * sx, 1.18 + sv * 0.1, -0.42 + sv * 0.24); target.lerp(v2, run); }
      if (coil > 0) { if (i) v2.set(-0.72, 1.42, -0.42); else v2.set(0.52, 0.3, 0.62); target.lerp(v2, coil); }
      if (rush > 0) { if (i) v2.set(-0.5, 1.2, -0.62); else v2.set(0.3, 1.22, 0.5); target.lerp(v2, rush); }
      if (i) {
        if (wind > 0) { v2.set(-0.72, 2.2, -0.28); target.lerp(v2, wind); }
        if (slash > 0) { v2.set(0.42, 0.86, 0.92); target.lerp(v2, slash); }
      } else { if (wind > 0) { v2.set(0.5, 1.2, 0.5); target.lerp(v2, wind); } if (slash > 0) { v2.set(0.66, 1.15, -0.35); target.lerp(v2, slash); } }
      if (daze > 0.01) { v2.set(0.45 * sx, 0.72 + 0.05 * Math.sin(t * 5 + i), 0.3); target.lerp(v2, daze); }
      if (away > 0) { v2.set(0.35 * sx, 0.5, 0.4); target.lerp(v2, away); }
      root.set((SH[0] * sx) - PIV[0], SH[1] - PIV[1], SH[2] - PIV[2]).applyQuaternion(qT).add(T.position);
      pole.set(sx, 0.35 * (1 - run) + wind * i * 0.5, -0.8).normalize();
      solve(U, F, L, root, target, pole, qT);
      U.position.set(SH[0] * sx - PIV[0], SH[1] - PIV[1] + (i ? 0 : rush * 0.05), SH[2] - PIV[2] + (i ? 0 : rush * 0.06));
      const drop = sm((dying - (i ? 0.22 : 0.1)) / 0.45), gap = Math.max(drop, away);
      F.position.set((EL[0] - SH[0]) * sx + sx * gap * 0.3, EL[1] - SH[1] - gap * 0.45, EL[2] - SH[2] + gap * 0.25);
      if (gap > 0) F.rotateZ(sx * gap);
    }

    /* legs: long bounding strides; coiled, one is drawn under it and one thrust back; the hocks stay behind the toes */
    const stride = 0.35 * Math.min(1, move * 3) * (1 - run) + 1.05 * run * (1 - rush) + 1.25 * rush, lift = 0.12 + 0.3 * Math.max(run, rush);
    for (let i = 0; i < 2; i++) {
      const sx = i ? -1 : 1, tag = i ? 'R' : 'L', U = p['leg' + tag].node, S = p['shin' + tag].node, Ft = p['foot' + tag].node;
      step(ph + (i ? 0.5 : 0), stride, lift * Math.min(1, move * 3 + rush), stp);
      const spread = 0.05 * stalk + coil * 0.08 + daze * 0.08 + slump * 0.35, still = (1 - Math.min(1, move * 3)) * (1 - rush);
      const x = (HOCK[0] + spread) * sx, y = HOCK[1] + stp.y - 0.03 * coil - slump * 0.2, z = HOCK[2] + stp.z + (i ? -0.16 : 0.1) * still * (1 - coil) + (i ? -0.42 : 0.16) * coil + run * 0.08;
      /* toes trail in the air, reach before the ground */
      const pitch = stp.y > 0.001 ? Math.min(0.95, stp.y * 2.6) * (stp.z < 0.1 * stride ? 1 : -0.35) : (stp.z < 0 ? -stp.z * 0.5 : 0) * Math.max(run, rush);
      Ft.position.set(x, y + (stp.y <= 0.001 ? Math.sin(Math.max(0, pitch)) * 0.18 : 0), z);
      Ft.rotation.set(pitch + slump * 0.6, sx * (0.12 + 0.1 * stalk), 0);
      root.set(HIP[0] * sx - PIV[0], HIP[1] - PIV[1], HIP[2] - PIV[2]).applyQuaternion(qT).add(T.position);
      U.position.copy(root);
      target.copy(Ft.position);
      pole.set(sx * (0.22 + slump), 0.15, 1).normalize();
      solve(U, S, LIMB['leg' + tag], root, target, pole, qI.identity());
      S.position.set((KNEE[0] - HIP[0]) * sx, KNEE[1] - HIP[1], KNEE[2] - HIP[2]);
      /* (a leg stretched further than its bones: the foot goes with the leg) */
      v3.copy(target).sub(root); const far = v3.length(), max = LIMB['leg' + tag].a + LIMB['leg' + tag].b - 0.005;
      if (far > max) Ft.position.copy(root).addScaledVector(v3, max / far);
    }

    /* the cage springs open when it commits, and hangs open while it is dazed: shoot there */
    a.open = ease(a.open, alive * Math.max(coil, rush, daze * 0.85, wind * 0.25), 16);
    p.cageL.node.rotation.set(0, 1.15 * a.open + shiver * 4 + dying, 0.12 * a.open); p.cageR.node.rotation.set(0, -1.15 * a.open - shiver * 4 - dying, -0.12 * a.open);
    p.cageL.node.position.x = 0.2 + 0.05 * a.open; p.cageR.node.position.x = -0.2 - 0.05 * a.open;
    const C = p.core.node;
    C.scale.setScalar(1 + 0.24 * a.open + 0.03 * Math.sin(t * 9));
    /* the rag flies behind */
    a.lash = ease(a.lash, run * 0.9 + rush * 1.1, 6);
    p.rag.node.rotation.set(0.12 + a.lash * 0.95 - T.rotation.x + Math.sin(t * 13) * 0.14 * a.lash + br * 0.04, Math.sin(t * 9) * 0.2 * a.lash, Math.sin(t * 5) * 0.08);

    let core = 0.86 + 0.1 * Math.sin(t * 6) + a.open * (0.3 + 0.22 * Math.sin(t * 30)) + hit * 0.35;
    let eye = 1.05 + 0.6 * Math.max(coil, wind) + rush * 0.8 + 0.1 * Math.sin(t * 5);
    if (daze > 0.5) eye *= Math.sin(t * 27) > 0 ? 1 : 0.2;
    if (dying > 0) { core = dying < 0.5 ? 1 + dying * 2.4 : Math.max(0.05, 1 - (dying - 0.5) * 2.4); eye = Math.max(0.03, 1 - dying * 2.2); }
    const birth = sm((born - 0.5) / 0.5);
    K.light(model, 'core', core * (0.1 + 0.9 * birth));
    const E = model.lights.eye, red = 1 - 0.65 * Math.max(coil, rush, wind);
    if (E) for (let i = 0; i < E.length; i++) E[i].color.setRGB(eye * birth, eye * birth * red, eye * birth * red);
    p.armor.node.visible = (s.tier || 0) > 0;
  }

  K.register('bot:bruiser', build);
})();
