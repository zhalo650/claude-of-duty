'use strict';
/* First-person arms: a person's arms in a canvas jacket (creased, full at the elbow, with a knit cuff and an elbow patch)
   and tactical gloves, and the wrist grapple launcher on a leather bracer on the left. The gloves are two-tone so a hand never melts into the gun it holds: a light coyote cloth back, dark leather on
   the palm and along the palm side of every finger, four low knuckle caps, and a cuff that laps over the sleeve (no skin
   shows anywhere). A finger is one glove from knuckle to tip: the two segments at a joint share one round cross-section
   about the hinge, so no ring, gap or step shows however far it bends; the tips taper; and a web of glove joins the thumb
   to the palm, rebuilt from the thumb's first joint whenever that moves (inside the palm's own mesh: no extra draw).
   Parts: forearmR/L (origin = wrist, the arm runs toward +Z), upperR/L (child of the forearm, pivot at the elbow),
   handR/L (origin = palm centre, fingers -Z, thumb +Y, right palm faces -X, left palm faces +X),
   finger joints <S>i1..i3 (index), <S>m1..m3 (the other three), <S>t1..t3 (thumb), and claw.
   For animators (all in the returned spec):
     place(model, side, palm, quat, elbow, shoulder?)   palm and arm placement; the elbow bends toward the shoulder
     pose(model, side, a, b, t)                         named finger poses, blended
     fingers(model, side, { i:[a,b,c], m:[..], t:[..] }) exact curl 0..1 per joint (a finger left out keeps its pose)
     CURLS[name]                                        the same numbers for every named pose
     proxies(model, side) -> [{ node, part, r, x, y, z, palm }]  26 spheres over the palm and every finger segment (node
                                                        space; world radius = r * the node's world scale)
     seat(model, side, pose, out, width?)               from the palm centre to the middle of the held thing
     close(model, side, blocked, from?)                 curl each finger until blocked(proxy) says it touches
   Where the hands rest on each gun is the guns' own business (js/vm). The launcher has two parts: claw (1 = the hook
   is thrown) and prongs (0 = guide tines folded flat, the default; 1 = open). place() opens the tines while the claw is out. */
SS.kit.register('arms', function (k, K) {
  /* one material kind for everything that is not a lamp (one draw call per part): the matte kind, so cloth takes little of
     the surroundings; each paint carries its own roughness and metalness, so the armour still catches an edge light */
  const paint = (hex, rough, metal, wear, grain) => K.matte(hex, { rough, metal, wear, grain });
  /* cloth and leather are fully matte; only the launcher's own hardware is (dull) metal */
  const glove = paint(0x4d4e3d, 0.96, 0.0, 0.1, 1), leather = paint(0x1c1917, 0.62, 0.0, 0.3, 1), rubber = paint(0x17181e, 0.7, 0.0, 0.2, 1),
    webcloth = paint(0x4d4e3d, 0.96, 0.0, 0, 1), panel = paint(0x3c3d31, 0.95, 0.0, 0.1, 1), cuff = paint(0x2c2d26, 0.9, 0.0, 0.25, 1),
    guard = paint(0x1b1c20, 0.5, 0.04, 0.5, 1), thread = paint(0x211f1a, 0.95, 0.0, 0, 0),
    strap = paint(0x17181e, 0.86, 0.0, 0.4, 1),
    /* the jacket: warm waxed canvas, so that an arm never reads as gun steel. `fold` is the shade down in a crease (baked
       in: the game's soft light would flatten a fold that had the cloth's own tone) */
    sleeve = paint(0x46342a, 0.97, 0.0, 0.22, 1), fold = paint(0x34251d, 0.98, 0.0, 0, 1),
    hem = paint(0x33251d, 0.97, 0.0, 0.2, 1), patch = paint(0x221a17, 0.72, 0.0, 0.35, 1), rib = paint(0x141317, 0.98, 0.0, 0.1, 1),
    bracer = paint(0x2e2119, 0.7, 0.0, 0.45, 1),
    plate = paint(0x4a505e, 0.5, 0.35, 0.8, 3), plate2 = paint(0x6c7382, 0.46, 0.4, 0.75, 3),
    iron = paint(0x2f343f, 0.5, 0.35, 0.7, 3), steel = paint(0x7f858f, 0.42, 0.5, 0.5, 3),
    hazard = paint(0xd7a11c, 0.6, 0.02, 0.7, 1), lamp = K.glow(K.C.cyan);
  const WRIST = 0.062, ELBOW = 0.318, HOOK_Y = 0.037, HOOK_Z = 0.026;
  const DROP = 0.17;                             /* how far the forearm is tipped down from the line to the elbow asked for */
  const THIN = 0.9;                             /* the glove is drawn a little leaner than the spheres it is fitted with */
  const PALM_HALF = 0.015;                       /* the palm's flat face sits this far from the palm centre */
  const parts = {};
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* ---------- swept cross-sections (superellipses), so nothing is a box ---------- */
  /* a ring is [z, halfX, halfY, centreX, centreY, squareness] */
  function ringPt(r, a, grow, out) {
    const c = Math.cos(a), s = Math.sin(a), e = 2 / (r[5] || 2);
    out[0] = (r[3] || 0) + (r[1] + grow) * Math.sign(c) * Math.pow(Math.abs(c), e);
    out[1] = (r[4] || 0) + (r[2] + grow) * Math.sign(s) * Math.pow(Math.abs(s), e);
    out[2] = r[0];
    return out;
  }
  function mesh(kit, mat, v) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    kit.add(g, mat);
  }
  const tri = (v, a, b, c) => v.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const quad = (v, a, b, c, d) => { tri(v, a, b, c); tri(v, a, c, d); };
  /* a closed tube through the rings (z rising); cap0 / cap1 = how far the end caps dome out (null: open end).
     The corners are shared, so the surface is shaded smooth: skin and cloth, not facets */
  function loft(kit, mat, rings, seg, cap0, cap1) {
    const pos = [], idx = [], n = rings.length - 1, p = [];
    for (const r of rings) for (let j = 0; j < seg; j++) { ringPt(r, j / seg * Math.PI * 2, 0, p); pos.push(p[0], p[1], p[2]); }
    for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) {
      const a = i * seg + j, b = i * seg + (j + 1) % seg, c = (i + 1) * seg + (j + 1) % seg, d = (i + 1) * seg + j;
      idx.push(a, b, c, a, c, d);
    }
    if (cap0 !== null) {
      const c = pos.length / 3; pos.push(rings[0][3] || 0, rings[0][4] || 0, rings[0][0] - (cap0 || 0));
      for (let j = 0; j < seg; j++) idx.push(c, (j + 1) % seg, j);
    }
    if (cap1 !== null) {
      const c = pos.length / 3; pos.push(rings[n][3] || 0, rings[n][4] || 0, rings[n][0] + (cap1 || 0));
      for (let j = 0; j < seg; j++) idx.push(c, n * seg + j, n * seg + (j + 1) % seg);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    kit.add(g, mat);
  }
  /* the same tube in more than one paint: paintOf(i, j) says which paint the quad between rings i and i + 1 in sector j
     takes (the caps take their neighbour's). The normals are worked out on the whole tube first, so it stays smooth */
  /* (ptOf(i, a) may give ring i a cross-section of its own at angle a: a crease that wanders and fades round the arm) */
  function loftM(kit, rings, seg, cap0, cap1, paintOf, ptOf) {
    const pos = [], n = rings.length - 1, p = [], groups = new Map();
    rings.forEach((r, i) => { for (let j = 0; j < seg; j++) { const a = j / seg * Math.PI * 2; ringPt(ptOf ? ptOf(i, a) : r, a, 0, p); pos.push(p[0], p[1], p[2]); } });
    const idx = [], own = [];
    const face = (m, a, b, c) => { idx.push(a, b, c); own.push(m); };
    for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) {
      const a = i * seg + j, b = i * seg + (j + 1) % seg, c = (i + 1) * seg + (j + 1) % seg, d = (i + 1) * seg + j, m = paintOf(i, j);
      face(m, a, b, c); face(m, a, c, d);
    }
    if (cap0 !== null) {
      const c = pos.length / 3, q = ptOf ? ptOf(0, 0) : rings[0]; pos.push(q[3] || 0, q[4] || 0, q[0] - (cap0 || 0));
      for (let j = 0; j < seg; j++) face(paintOf(0, j), c, (j + 1) % seg, j);
    }
    if (cap1 !== null) {
      const c = pos.length / 3, q = ptOf ? ptOf(n, 0) : rings[n]; pos.push(q[3] || 0, q[4] || 0, q[0] + (cap1 || 0));
      for (let j = 0; j < seg; j++) face(paintOf(n - 1, j), c, n * seg + j, n * seg + (j + 1) % seg);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nor = g.attributes.normal.array;
    for (let t = 0; t < own.length; t++) {
      let q = groups.get(own[t]); if (!q) groups.set(own[t], q = { p: [], n: [] });
      for (let c = 0; c < 3; c++) { const v = idx[t * 3 + c] * 3; q.p.push(pos[v], pos[v + 1], pos[v + 2]); q.n.push(nor[v], nor[v + 1], nor[v + 2]); }
    }
    g.dispose();
    groups.forEach((q, m) => {
      const o = new THREE.BufferGeometry();
      o.setAttribute('position', new THREE.Float32BufferAttribute(q.p, 3));
      o.setAttribute('normal', new THREE.Float32BufferAttribute(q.n, 3));
      kit.add(o, m);
    });
  }
  /* a band of cloth round the rings from z0 to z1, `grow` proud of them and rolled in at both edges; smooth all round */
  function band(kit, mat, rings, z0, z1, grow, seg) {
    const cut = slice(rings, z0, z1), n = cut.length - 1, e = Math.min(0.0025, (z1 - z0) * 0.25);
    const g = (r, d, z) => [z === undefined ? r[0] : z, r[1] + d, r[2] + d, r[3], r[4], r[5]];
    loft(kit, mat, [g(cut[0], grow * 0.1), g(cut[0], grow, z0 + e)].concat(cut.slice(1, n).map((r) => g(r, grow)), [g(cut[n], grow, z1 - e), g(cut[n], grow * 0.1)]), seg, null, null);
  }
  /* a curved plate lying `off` above the rings, `th` thick, covering the angles mid +- half (lid: it lies on a surface
     and gets no underside) */
  function shell(kit, mat, rings, mid, half, steps, off, th, lid) {
    const make = (grow) => rings.map((r) => { const row = []; for (let j = 0; j <= steps; j++) row.push(ringPt(r, mid - half + 2 * half * j / steps, grow, [])); return row; });
    const inn = make(off), out = make(off + th), v = [], n = rings.length - 1;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < steps; j++) {
        quad(v, out[i][j], out[i][j + 1], out[i + 1][j + 1], out[i + 1][j]);
        if (!lid) quad(v, inn[i][j], inn[i + 1][j], inn[i + 1][j + 1], inn[i][j + 1]);
      }
      quad(v, inn[i][0], out[i][0], out[i + 1][0], inn[i + 1][0]);
      quad(v, out[i][steps], inn[i][steps], inn[i + 1][steps], out[i + 1][steps]);
    }
    for (let j = 0; j < steps; j++) {
      quad(v, inn[0][j], inn[0][j + 1], out[0][j + 1], out[0][j]);
      quad(v, inn[n][j], out[n][j], out[n][j + 1], inn[n][j + 1]);
    }
    mesh(kit, mat, v);
  }
  /* the rings of a list, cut to z0..z1 (interpolated at both ends) */
  function slice(rings, z0, z1) {
    const at = (z) => {
      let i = 1; while (i < rings.length - 1 && rings[i][0] < z) i++;
      const a = rings[i - 1], b = rings[i], t = (z - a[0]) / (b[0] - a[0]);
      return [z, 0, 0, 0, 0, 0].map((q, c) => (c ? (a[c] || 0) + ((b[c] || 0) - (a[c] || 0)) * t : z));
    };
    return [at(z0)].concat(rings.filter((r) => r[0] > z0 + 0.004 && r[0] < z1 - 0.004), [at(z1)]);
  }
  const ball = (kit, mat, r, x, y, z, sx, sy, sz, w, h) => {
    const g = new THREE.SphereGeometry(r, w || 10, h || 6);
    g.scale(sx || 1, sy || 1, sz || 1); g.translate(x, y, z); kit.add(g, mat);
  };

  /* palm cross-sections, knuckle end first: [z, half thickness, half width, x toward the back, y, squareness] */
  const PALM = [[-0.054, 0.0072, 0.0375, 0.001, 0, 2.6], [-0.047, 0.0118, 0.0418, 0.001, 0, 3], [-0.028, 0.0136, 0.0420, 0.0004, 0.001, 3.2],
    [-0.006, 0.0148, 0.0408, 0, 0.002, 3], [0.015, 0.0158, 0.0385, 0, 0.0025, 2.7], [0.033, 0.0172, 0.0328, 0, 0.0015, 2.4], [0.047, 0.0186, 0.0285, 0, 0, 2.3]];
  const L1 = [0.037, 0.026, 0.023], LT = [0.038, 0.031, 0.026];
  const RI = [0.0106, 0.0098, 0.0090, 0.0080], RT = [0.0136, 0.0122, 0.0110, 0.0093];   /* radii at the joints and the tip */
  /* the three fingers that move together: height on the palm, thickness, length trim per segment */
  const TRIO = [{ y: 0.0205, w: 1, d: [0.003, 0.003, 0.001] }, { y: 0, w: 0.98, d: [0, 0, 0] }, { y: -0.0196, w: 0.9, d: [-0.001, -0.004, -0.003] }];
  /* (TRIO is what the fitting feels and stays as it was.) What is DRAWN, per finger of the trio: fan = how far it leans
     away from the middle finger per metre of length (baked: the hinge is parallel to it, so it holds at any curl),
     t = thickness, k = how far behind the shared hinge its base knuckle sits (the knuckles lie on an arc; the joints
     further out are on the hinge itself, where a bent finger stays whole), tip = length of the last segment */
  const DRAWN = [{ fan: 0.012, t: 1.0, k: [-0.001], tip: 0.024, seg: 10 }, { fan: -0.024, t: 0.96, k: [0.001], tip: 0.0195, seg: 8 },
    { fan: -0.055, t: 0.84, k: [0.004], tip: 0.011, seg: 8 }];
  const prox = { R: [], L: [] };                 /* [part name, radius, x, y, z] */

  /* ---------- the web between the thumb and the palm ---------- */
  /* A thin fold of glove from the top edge of the palm to the thumb's first segment, its free edge scooped back toward
     the wrist (the place a pistol's backstrap sits). Drawn only: the fitting does not feel it. */
  const WEB_U = 6, WEB_V = 3, WEB_VERTS = (WEB_U * WEB_V * 4 + WEB_U * 4) * 3;
  const THUMB_ROOT = [0.006, 0.035, 0.034];
  const webDir = new THREE.Vector3();
  /* sx: hand side; root: the thumb's first joint; q: its quaternion. Fills pos / nor (WEB_VERTS * 3 numbers) */
  function webShape(sx, root, q, pos, nor) {
    webDir.set(0, 0, -1).applyQuaternion(q);
    const len = LT[0] * 0.94;
    const A0 = [root.x + sx * 0.002, root.y - 0.002, root.z + 0.001];      /* at the thumb's root */
    const A1 = [-sx * 0.001, 0.029, -0.008];                              /* half way along the palm's top edge */
    const C = [0, 0.036, -0.042];                                         /* behind the index knuckle */
    const B = [root.x + webDir.x * len, root.y + webDir.y * len, root.z + webDir.z * len];
    /* deep where the thumb lies across the palm (a grip's backstrap sits there), shallow where the hand is open */
    const scoop = 0.6 - 0.42 * clamp((webDir.y - 0.15) / 0.4, 0, 1);
    const M = [0, 1, 2].map((c) => (C[c] + B[c]) / 2 + ((A0[c] + A1[c]) / 2 - (C[c] + B[c]) / 2) * scoop);
    const S = (u, v) => {
      const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), d = u * u;
      return [0, 1, 2].map((c) => { const base = A1[c] + (A0[c] - A1[c]) * u, edge = C[c] * a + M[c] * b + B[c] * d; return base + (edge - base) * v; });
    };
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const unit = (a, f) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : f; };
    const grid = [];
    for (let i = 0; i <= WEB_U; i++) {
      grid.push([]);
      for (let j = 0; j <= WEB_V; j++) {
        const u = i / WEB_U, v = j / WEB_V, p = S(u, v), e = 0.04;
        const du = sub(S(Math.min(1, u + e), Math.max(0.2, v)), S(Math.max(0, u - e), Math.max(0.2, v))), dv = sub(S(u, Math.min(1, v + e)), S(u, v - e));
        const n = unit([du[1] * dv[2] - du[2] * dv[1], du[2] * dv[0] - du[0] * dv[2], du[0] * dv[1] - du[1] * dv[0]], [0, 1, 0]);
        const th = 0.0052 - 0.0027 * v, out = unit(dv, [0, 0, -1]);
        grid[i].push({ t: [p[0] + n[0] * th, p[1] + n[1] * th, p[2] + n[2] * th], b: [p[0] - n[0] * th, p[1] - n[1] * th, p[2] - n[2] * th], n,
          m: [-n[0], -n[1], -n[2]], r: [p[0] + out[0] * th, p[1] + out[1] * th, p[2] + out[2] * th], o: out });
      }
    }
    let k = 0;
    const put = (p, n) => { pos[k] = p[0]; pos[k + 1] = p[1]; pos[k + 2] = p[2]; nor[k] = n[0]; nor[k + 1] = n[1]; nor[k + 2] = n[2]; k += 3; };
    const face = (a, an, b, bn, c, cn, d, dn) => { put(a, an); put(b, bn); put(c, cn); put(a, an); put(c, cn); put(d, dn); };
    for (let i = 0; i < WEB_U; i++) {
      for (let j = 0; j < WEB_V; j++) {
        const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
        face(a.t, a.n, b.t, b.n, c.t, c.n, d.t, d.n);
        face(a.b, a.m, d.b, d.m, c.b, c.m, b.b, b.m);
      }
      const a = grid[i][WEB_V], b = grid[i + 1][WEB_V];                    /* the rounded free edge */
      face(a.t, a.n, b.t, b.n, b.r, b.o, a.r, a.o);
      face(a.r, a.o, b.r, b.o, b.b, b.m, a.b, a.m);
    }
  }
  /* The web is the first thing baked into the palm's mesh, so it is the first WEB_VERTS vertices there. Hung on that
     mesh's matrix update, it follows the thumb whoever moves it. Done once per built model and side */
  function liveWeb(model, side) {
    const done = model.webs || (model.webs = {});
    if (done[side]) return;
    const hp = model.parts['hand' + side], tp = model.parts[side + 't1'];
    if (!hp || !tp) return;
    const mesh = hp.node.children.find((o) => o.isMesh && o.name === 'baked:matte');
    if (!mesh) return;
    done[side] = true;
    const geo = mesh.geometry = mesh.geometry.clone(), pos = geo.attributes.position, nor = geo.attributes.normal, sx = side === 'R' ? 1 : -1;
    const thumb = tp.node, last = new THREE.Quaternion(9, 9, 9, 9);
    mesh.updateMatrixWorld = function (force) {
      const q = thumb.quaternion;
      if (Math.abs(q.x - last.x) + Math.abs(q.y - last.y) + Math.abs(q.z - last.z) + Math.abs(q.w - last.w) > 0.004) {
        last.copy(q);
        webShape(sx, thumb.position, q, pos.array, nor.array);
        pos.needsUpdate = nor.needsUpdate = true;
      }
      THREE.Mesh.prototype.updateMatrixWorld.call(this, force);
    };
  }

  ['R', 'L'].forEach(function (S) {
    const sx = S === 'R' ? 1 : -1;                 /* +sx X is the back of the hand */
    const back = sx > 0 ? 0 : Math.PI, palm = Math.PI - back;
    const out = sx > 0 ? 0.62 : Math.PI - 0.62;    /* the upper outer side of the arm: what the player sees */

    /* ---------- forearm: a knit cuff, then a jacket sleeve that fills out to the elbow; the left one carries a bracer ----- */
    const f = k.part('forearm' + S, 0, 0, 0);
    parts['forearm' + S] = { kit: f };
    /* the sleeve before its creases: [z, half width, half depth, 0, centre y, squareness]. Narrow at the wrist; from there
       the spare cloth hangs on the side away from the launcher (the top stays where the bracer and cassette were fitted) */
    const ARM = [[0.000, 0.0160, 0.0210, 0], [0.022, 0.0162, 0.0219, 0], [0.052, 0.0174, 0.0238, 0], [0.085, 0.0214, 0.0280, -0.0012],
      [0.120, 0.0285, 0.0338, -0.0048], [0.150, 0.0330, 0.0385, -0.0062], [0.185, 0.0385, 0.0430, -0.0085], [0.240, 0.0440, 0.0480, -0.0095],
      [0.290, 0.0425, 0.0462, -0.0080], [0.338, 0.0390, 0.0425, -0.0060]].map((r) => [r[0], r[1], r[2], 0, r[3], 2.15]);
    const HEM = 0.0125, MID = Math.PI / 2 + 0.36, COVER = 0.95;                   /* the bracer: its middle and half angle */
    const turnTo = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    /* under it all: a dark knitted wristlet, so that no skin shows however the wrist bends, then the ribbed cuff */
    const CUFF = [[0.000, 0.95], [HEM, 0.96], [HEM + 0.003, 1.10], [0.022, 0.97], [0.027, 1.09], [0.033, 0.97], [0.039, 1.09], [0.045, 0.98], [0.051, 1.07], [0.060, 0.94]]
      .map((q) => { const r = slice(ARM, q[0], q[0] + 0.001)[0]; return [q[0], r[1] * q[1], r[2] * q[1], 0, r[4], 2.1]; });
    loft(f, rib, CUFF, 14, 0.004, null);
    { const q = ringPt(slice(ARM, 0.033, 0.034)[0], out + 0.55, 0.0036, []); f.box(guard, 0.0036, 0.0120, 0.0150, q[0], q[1], 0.033, 0, 0, out + 0.55); }
    /* the sleeve: [z, fullness, how far the ring wanders along the arm, its phase, the side a crease is deepest on]. Four
       creases cut in and the cloth stands up between them; no crease runs level or all the way round evenly */
    const F1 = [0.006, 0.6, out - 0.5], F2 = [0.0075, 3.4, out + 1.9], F3 = [0.009, 1.9, out - 1.2], F4 = [0.012, 4.8, out + 0.8];
    const FOLD = [[0.047, 1.00], [0.050, 1.13], [0.059, 1.01], [0.073, 1.01],
      [0.081, 1.10, F1], [0.089, 0.81, F1], [0.099, 1.15, F1],
      [0.114, 1.11, F2], [0.122, 0.76, F2], [0.133, 1.18, F2],
      [0.143, 1.00], [0.157, 1.00],
      [0.168, 1.12, F3], [0.177, 0.75, F3], [0.189, 1.20, F3],
      [0.212, 1.00],
      [0.236, 1.08, F4], [0.247, 0.78, F4], [0.261, 1.13, F4],
      [0.297, 0.98], [0.316, 1.07], [0.338, 0.99]];
    const creased = (rings, i, a, z0, base) => {
      const q = rings[i], c = q[2], z = z0 + (c ? c[0] * Math.sin(a + c[1]) : 0), r = slice(base, z, z + 0.001)[0];
      let d = q[1] - 1;
      if (c) d *= 0.5 + 0.5 * Math.cos(a - c[2]);                           /* deepest on one side */
      if (sx < 0 && d > 0 && base === ARM && z < 0.19) d *= clamp((turnTo(a, MID) - COVER - 0.05) / 0.45, 0, 1);      /* flat under the bracer */
      return [z, r[1] * (1 + d), r[2] * (1 + d), r[3], r[4], 2.15];
    };
    /* which paint: the shade in a crease, the elbow patch (with its darker bound edge) */
    const cloth = (rings, seg, elbowFrom, elbowTo, plain) => (i, j) => {
      const a = (j + 0.5) / seg * Math.PI * 2, q = rings[i], n = rings[i + 1] || q, z = (q[0] + n[0]) / 2;
      const inPatch = z > elbowFrom && z < elbowTo, side = turnTo(a, out - 0.55);
      if (inPatch && side < 1.45) return side > 1.1 ? hem : patch;
      const c = q[2] || n[2];
      if (c && n[1] < 0.9 && Math.cos(a - c[2]) > -0.3) return fold;     /* one wall of the crease lies in its own shade */
      return plain;
    };
    const paintArm = cloth(FOLD, 16, 0.205, 0.345, sleeve);
    loftM(f, FOLD, 16, null, 0.006, (i, j) => (i < 2 ? hem : paintArm(i, j)), (i, a) => creased(FOLD, i, a, FOLD[i][0], ARM));
    if (sx < 0) {
      /* the bracer: one moulded saddle under the launcher, two straps round the arm, one light strip */
      const mid = MID;
      shell(f, bracer, slice(ARM, 0.052, 0.178), mid, COVER, 8, 0.0022, 0.0040, 1);
      shell(f, plate, slice(ARM, 0.052, 0.056), mid, COVER, 6, 0.0056, 0.0010);
      shell(f, plate, slice(ARM, 0.174, 0.178), mid, COVER, 6, 0.0056, 0.0010);
      for (const z of [0.066, 0.150]) {                             /* pulled tight: the cloth bunches on both sides */
        shell(f, bracer, slice(ARM, z - 0.007, z + 0.007), mid + Math.PI, Math.PI - COVER + 0.04, 7, 0.0012, 0.0022, 1);
        const under = mid + Math.PI - 0.3, r = ringPt(slice(ARM, z, z + 0.001)[0], under, 0.0040, []);
        f.box(guard, 0.004, 0.013, 0.016, r[0], r[1], z, 0, 0, under);                /* a plastic buckle */
      }
      const la = Math.PI - 0.42, lp = ringPt(slice(ARM, 0.118, 0.119)[0], la, 0.0068, []);
      f.box(iron, 0.0030, 0.0090, 0.050, lp[0], lp[1], 0.118, 0, 0, la);
      f.box(lamp, 0.0014, 0.0036, 0.042, lp[0] + Math.cos(la) * 0.0014, lp[1] + Math.sin(la) * 0.0014, 0.118, 0, 0, la);
    }
    ball(f, patch, 0.038, 0, -0.006, ELBOW, 1.0, 1.08, 1, 8, 4);             /* elbow */

    /* ---------- upper arm: its own piece so the elbow can bend (origin = the elbow) ---------- */
    const u = f.part('upper' + S, 0, 0, ELBOW);
    parts['upper' + S] = { kit: u };
    const UP = [[0.000, 0.0390, 0.0425], [0.100, 0.0465, 0.0495], [0.230, 0.0490, 0.0520], [0.400, 0.0530, 0.0560], [0.580, 0.0570, 0.0600]]
      .map((r) => [r[0], r[1], r[2], 0, -0.005, 2.1]);
    const U1 = [0.008, 2.3, out - 0.9], U2 = [0.012, 5.2, out + 1.4], U3 = [0.020, 0.9, out - 0.2];
    const UFOLD = [[0.000, 1.00], [0.026, 1.12, U1], [0.044, 0.80, U1], [0.064, 1.10, U1], [0.108, 1.08, U2], [0.128, 0.84, U2], [0.152, 1.06, U2],
      [0.212, 1.07, U3], [0.232, 0.84, U3], [0.256, 1.09, U3], [0.400, 1.00], [0.580, 1.00]];
    loftM(u, UFOLD, 12, 0.004, 0.01, cloth(UFOLD, 12, -1, 0.07, sleeve), (i, a) => creased(UFOLD, i, a, UFOLD[i][0], UP));

    /* ---------- palm: a cloth glove with a leather palm, a stitched back and one moulded knuckle guard ---------- */
    const h = k.part('hand' + S, 0, 0, 0);
    parts['hand' + S] = { kit: h };
    {                                                  /* the web, FIRST into this kit (liveWeb counts on it) */
      const pos = new Float32Array(WEB_VERTS * 3), nor = new Float32Array(WEB_VERTS * 3), g = new THREE.BufferGeometry();
      webShape(sx, new THREE.Vector3(-sx * THUMB_ROOT[0], THUMB_ROOT[1], THUMB_ROOT[2]),
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-sx * 0.36, 0.55, -0.75).normalize()), pos, nor);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      h.add(g, webcloth);
    }
    const FULL = PALM.map((r) => [r[0], r[1], r[2], r[3] * sx, r[4], r[5]]);      /* what the fitting feels */
    /* what is drawn: the palm face where the fitting has it, the back taken down a little further */
    const P = FULL.map((r) => { const t = r[1] * THIN, w = t * 0.93; return [r[0], w, r[2] * 0.95, r[3] + sx * (w - t), r[4], r[5]]; });
    loft(h, glove, P, 16, 0.0035, 0.002);
    ball(h, leather, 0.0103, -sx * 0.0054, 0.0215, 0.022, 1, 1.35, 2.5, 10, 5);      /* thumb muscle */
    ball(h, leather, 0.0080, -sx * 0.0060, -0.0265, 0.012, 1, 1.35, 3.1, 8, 4);      /* heel of the hand */
    shell(h, leather, slice(P, -0.044, 0.040), palm, 1.05, 6, 0.0002, 0.0009, 1);       /* leather palm */
    /* the knuckle guard: a flush pad of darker cloth carrying four low caps, one over each knuckle, on an arc */
    shell(h, panel, slice(P, -0.0525, -0.0345), back, 0.98, 7, 0.0006, 0.0012, 1);
    [[0.0305, -0.0440, 0.0064], [0.0105, -0.0462, 0.0068], [-0.0100, -0.0446, 0.0064], [-0.0290, -0.0408, 0.0056]].forEach((q) =>
      ball(h, cuff, q[2] * 0.92, sx * 0.0098, q[0], q[1], 0.5, 1.0, 1.22, 8, 5));
    /* seams on the back, hand-stitched: two that run from the knuckles to the wrist and one across */
    for (const a of [-0.46, 0.46]) for (let i = 0; i < 7; i++) {
      const z = -0.030 + i * 0.0088;
      shell(h, thread, slice(P, z, z + 0.0054), back + a * (1 - i * 0.04), 0.03, 1, 0.0002, 0.0005, 1);
    }
    for (let i = 0; i < 6; i++) shell(h, thread, slice(P, 0.0296, 0.0312), back + (i - 2.5) * 0.17, 0.055, 1, 0.0002, 0.0005, 1);
    /* the wrist: cloth gathered by a strap with a pull tab, then a close cuff that laps over the sleeve's hem */
    const WR = [[0.044, 0.0166, 0.0252], [0.056, 0.0162, 0.0234], [0.074, 0.0146, 0.0206]].map((r) => [r[0], r[1], r[2], 0, 0, 2.1]);
    loft(h, glove, WR, 14, null, 0.002);
    band(h, cuff, WR, 0.0485, 0.0605, 0.0010, 14);
    h.box(guard, 0.0020, 0.0100, 0.0090, sx * 0.0172, -0.0050, 0.0545);
    const GA = [[0.0600, 0.0164, 0.0232], [0.0640, 0.0176, 0.0241], [0.0740, 0.0185, 0.0248], [0.0850, 0.0193, 0.0256], [0.0880, 0.0188, 0.0251]].map((r) => [r[0], r[1], r[2], 0, 0, 2.1]);
    loft(h, panel, GA, 14, null, null);
    band(h, cuff, GA, 0.0825, 0.0876, 0.0008, 14);                                  /* its bound edge */
    for (let i = 0; i < 7; i++) shell(h, thread, slice(GA, 0.0672, 0.0686), back + (i - 3) * 0.2, 0.06, 1, 0.0002, 0.0005, 1);

    /* ---------- fingers ---------- */
    /* One segment of a digit in its joint kit (the hinge is the kit's Y axis through its origin). o = { y, fan, z0: where
       its knuckle sits (0 = on the hinge), z1: where it ends (the next hinge, or the tip), r0, r1: how thick it is there,
       p0, p1: how far its palm side lies from the axis there (what the guns were fitted to), tip, seg, root (the thumb's
       first segment: no waist) }.
       At a hinge both segments have the SAME cross-section, centred on the hinge, and each rounds off past it in a dome of
       that radius: bent or straight the two read as one surface. Between the joints it narrows only a little, the tip
       segment tapers to a round end, and the palm side is leather all the way along. No band of any other paint. */
    function digit(kit, o) {
      const R0 = o.r0 * THIN, R1 = o.r1 * THIN, span = o.z0 - o.z1;
      const at = (z, kb, kw, pin, sc) => {
        const a = clamp((o.z0 - z) / span, 0, 1), thick = R0 + (R1 - R0) * a, back = thick * kb, pal = (o.p0 + (o.p1 - o.p0) * a) * THIN - pin;
        const k = sc || 1;
        return [z, (back + pal) / 2 * k, thick * kw * k, sx * (back - pal) / 2, o.y - o.fan * z, 2.2];
      };
      const A = (a) => o.z0 - span * a;
      const joint = (z, sc) => at(z, 0.99, 1.03, 0.0004, sc);
      const list = [];                                                   /* rings, z rising */
      if (o.tip) {
        list.push(at(o.z1 + R1 * 0.06, 0.74, 0.88, 0, 0.45), at(o.z1 + R1 * 0.34, 0.74, 0.88, 0, 0.76),
          at(o.z1 + R1 * 0.82, 0.76, 0.89, -0.0002, 0.96), at(A(0.50), 0.82, 0.93, -0.0003), at(A(0.22), 0.93, 1.0, 0));
      } else {
        list.push(joint(o.z1 - R1 * 0.95, 0.36), joint(o.z1 - R1 * 0.68, 0.74), joint(o.z1));
        if (o.root) list.push(at(A(0.66), 0.93, 0.98, 0), at(A(0.30), 0.96, 1.01, 0));
        else list.push(at(A(0.66), 0.815, 0.94, -0.0003), at(A(0.32), 0.835, 0.94, -0.0003));
      }
      list.push(joint(o.z0), joint(o.z0 + R0 * 0.68, 0.74), joint(o.z0 + R0 * 0.95, 0.36));
      const seg = o.seg || 10;
      loftM(kit, list, seg, R1 * 0.10, R0 * 0.08, (i, j) =>
        (Math.abs(Math.atan2(Math.sin((j + 0.5) / seg * Math.PI * 2 - palm), Math.cos((j + 0.5) / seg * Math.PI * 2 - palm))) < 1.3 ? leather : glove));
    }
    /* one clipping sphere on a segment, `a` of the way along it */
    const feel = (part, y, len, r0, r1, a, fat) => prox[S].push([part, (r0 + (r1 - r0) * a) * (fat || 1), 0, y, -len * a]);
    let at = h;
    for (let j = 0; j < 3; j++) {                                /* index */
      const n = S + 'i' + (j + 1);
      at = j ? at.part(n, 0, 0, -L1[j - 1]) : at.part(n, 0, 0.031, -0.049);
      parts[n] = { kit: at };
      digit(at, { y: 0, fan: 0, z0: 0, z1: -L1[j], r0: RI[j] * 0.98, r1: RI[j + 1] * 0.98, p0: RI[j], p1: RI[j + 1], tip: j === 2 });
      if (j) feel(n, 0, L1[j], RI[j], RI[j + 1], j === 2 ? 0.62 : 0.4, 1.13);
      else for (const a of [0.25, 0.76]) feel(n, 0, L1[0], RI[0], RI[1], a, 1.1);
    }
    at = h;
    for (let j = 0, run = 0; j < 3; run += L1[j++]) {            /* middle, ring and little finger move together */
      const n = S + 'm' + (j + 1);
      at = j ? at.part(n, 0, 0, -L1[j - 1]) : at.part(n, 0, -0.01, -0.049);
      parts[n] = { kit: at };
      TRIO.forEach((q, f) => {
        const d = DRAWN[f];
        digit(at, { y: q.y + d.fan * run, fan: d.fan, z0: j ? 0 : d.k[0], z1: j === 2 ? -d.tip : -L1[j], r0: RI[j] * d.t, r1: RI[j + 1] * d.t,
          p0: RI[j] * q.w, p1: RI[j + 1] * q.w, tip: j === 2, seg: d.seg });
        feel(n, q.y, L1[j] + q.d[j], RI[j] * q.w, RI[j + 1] * q.w, j === 2 ? 0.62 : j ? 0.4 : 0.66, 1.13);
      });
    }
    at = h;
    for (let j = 0; j < 3; j++) {                                /* thumb: opposed, on the side of the palm; the thickest digit */
      const n = S + 't' + (j + 1);
      at = j ? at.part(n, 0, 0, -LT[j - 1]) : at.part(n, -sx * 0.006, 0.035, 0.034);    /* behind a grip's backstrap */
      parts[n] = { kit: at };
      digit(at, { y: 0, fan: 0, z0: 0, z1: -LT[j], r0: RT[j] * (j ? 0.97 : 0.93), r1: RT[j + 1] * 0.97, p0: RT[j], p1: RT[j + 1], tip: j === 2, root: j === 0 });
      feel(n, 0, LT[j], RT[j], RT[j + 1], [0.55, 0.45, 0.62][j], 1.08);
    }
    /* the palm: three rows of three that follow its cross-sections, plus the thumb muscle. With the fingers' 16 that is
       26 spheres a hand (the solver's cost goes with the count) */
    for (const z of [-0.040, -0.012, 0.018]) {
      const q = slice(FULL, z, z + 0.001)[0], r = q[1] + 0.0008, reach = q[2] - r;
      for (let i = -1; i <= 1; i++) prox[S].push(['hand' + S, r, q[3], q[4] + reach * i, z]);
    }
    prox[S].push(['hand' + S, 0.0148, -sx * 0.0054, 0.027, 0.032]);
  });

  /* ---------- the wrist grapple launcher (left forearm) ---------- */
  /* a flat cassette that lies along the top of the bracer. It climbs with the arm toward the elbow (TILT) */
  const fl = parts.forearmL.kit, TILT = -0.1;
  const deck = (z) => HOOK_Y - 0.004 + (z - 0.040) * 0.1;          /* the cassette's centre line */
  fl.rbox(iron, 0.028, 0.009, 0.122, 0.003, 0, deck(0.103), 0.103, TILT, 0, 0, 1);      /* bed */
  fl.rbox(plate, 0.031, 0.009, 0.050, 0.004, 0, deck(0.135) + 0.005, 0.135, TILT, 0, 0, 1);   /* drum cover */
  fl.box(hazard, 0.0315, 0.0028, 0.006, 0, deck(0.115) + 0.0092, 0.115, TILT, 0, 0);
  for (const e of [-1, 1]) {
    fl.tube(steel, 0.0024, 0.0024, 0.074, e * 0.0085, deck(0.074) + 0.005, 0.074, 6, TILT);      /* flush guide rails */
    fl.box(iron, 0.008, 0.014, 0.010, e * 0.010, deck(0.050) - 0.008, 0.050);       /* feet down to the cuff */
    fl.tubeX(steel, 0.0032, 0.0032, 0.004, e * 0.0155, HOOK_Y, HOOK_Z + 0.014, 6);  /* the tines' hinge pins */
  }
  /* the works, on the face the player sees, all lying flat: a toothed ratchet wheel with its pawl, the cable, a gas strut */
  const DZ = 0.138, DY = deck(DZ) + 0.0108;
  fl.tubeY(plate2, 0.0088, 0.0092, 0.0026, 0, DY, DZ, 10, TILT);
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * Math.PI * 2;
    fl.box(steel, 0.0032, 0.0022, 0.0028, Math.sin(a) * 0.0098, DY + Math.cos(a) * 0.0007, DZ + Math.cos(a) * 0.0098, 0, a + 0.35, 0);
  }
  fl.tubeY(hazard, 0.0028, 0.0028, 0.0032, 0, DY + 0.0018, DZ, 6, TILT);           /* axle nut */
  fl.box(steel, 0.003, 0.0025, 0.018, 0.0118, DY, DZ - 0.011, TILT, 0.32, 0);        /* pawl */
  fl.tube(steel, 0.0013, 0.0013, 0.090, 0, deck(0.085) + 0.0068, 0.085, 5, TILT);      /* cable */
  fl.tube(iron, 0.0032, 0.0032, 0.040, -0.0172, deck(0.112), 0.112, 6, TILT);          /* strut: barrel and rod */
  fl.tube(steel, 0.0018, 0.0018, 0.036, -0.0172, deck(0.076), 0.076, 5, TILT);
  fl.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0.012, deck(0.162), 0.160], [0.0185, deck(0.12), 0.12], [0.0175, deck(0.08), 0.08], [0.009, deck(0.05), 0.048]]
    .map((q) => new THREE.Vector3(q[0], q[1], q[2]))), 7, 0.0024, 5, false), rubber);

  /* the hook head that is thrown: a flat barbed point seated in the nose */
  const claw = fl.part('claw', 0, HOOK_Y, HOOK_Z + 0.012);
  claw.tube(plate, 0.0052, 0.0064, 0.024, 0, 0, 0.002, 7);
  { const g = new THREE.TorusGeometry(0.0063, 0.0015, 3, 8); g.translate(0, 0, 0.008); claw.add(g, hazard); }
  ball(claw, lamp, 0.0042, 0, 0, -0.011, 1, 1, 1, 8, 6);
  claw.cone(plate2, 0.0038, 0.013, 0, 0, -0.019, 4, -Math.PI / 2, 0, 0);
  for (const e of [-1, 1]) claw.box(plate2, 0.004, 0.003, 0.018, e * 0.0078, 0, -0.005, 0, e * 0.42, 0);
  parts.claw = { kit: claw, move: [0, 0, 6] };     /* gone: parked far behind the player */

  /* the guide tines: folded they lie back along both sides of the cassette, open they stand out past the nose */
  const prongs = fl.part('prongs', 0, HOOK_Y, HOOK_Z + 0.014);
  for (const e of [-1, 1]) {
    prongs.box(plate2, 0.0038, 0.0052, 0.046, e * 0.0188, 0.0016, 0.022, TILT, 0, 0);
    prongs.box(steel, 0.0022, 0.0014, 0.040, e * 0.0188, 0.0049, 0.022, TILT, 0, 0);
    prongs.cone(steel, 0.0030, 0.012, e * 0.0188, 0.0054, 0.048, 4, Math.PI / 2 + TILT, 0, 0);
    ball(prongs, hazard, 0.0036, e * 0.0188, 0, 0, 1, 1, 1, 6, 4);
  }
  parts.prongs = { kit: prongs, rot: [-2.5, 0, 0] };

  /* ---------- finger poses ---------- */
  /* i, m: curl of the three joints (radians). sp: spread. td: thumb direction, tc: way the thumb tip bends,
     both as [toward the palm side, toward the thumb side, forward]. tj: curl of the two outer thumb joints. */
  /* the fist: first joints near a right angle (one flat row of knuckles to hit with), tips rolled back into the palm,
     the thumb locked across the index and middle fingers. Fitted so that no part runs into another */
  const FIST = [1.54, 1.65, 0.7];
  const P = {
    open:    { i: [0.12, 0.2, 0.1], m: [0.18, 0.28, 0.16], sp: 0.08, td: [0.32, 0.6, 0.73], tc: [1, -0.4, 0], tj: [0.05, 0] },
    relax:   { i: [0.24, 0.45, 0.24], m: [0.38, 0.6, 0.34], sp: 0.02, td: [0.36, 0.55, 0.75], tc: [1, -0.4, 0], tj: [0.2, 0.2] },
    fist:    { i: FIST, m: FIST, sp: 0, td: [1.22, -0.28, 1.19], tc: [-0.68, -0.39, 0.56], tj: [0.16, 0.42] },
    /* grip, trigger and hold are fitted to the boxes in HELD: they touch without going in */
    grip:    { i: [0.06, 0.1, 0.05], m: [1.28, 0.97, 0.61], sp: 0, td: [1, 0.01, -0.07], tc: [0.84, 0.02, 0.53], tj: [0.91, 0.9] },
    trigger: { i: [0.08, 1.5, 1.01], m: [1.28, 0.97, 0.61], sp: 0, td: [1, 0.01, -0.07], tc: [0.84, 0.02, 0.53], tj: [0.91, 0.9] },
    /* hold: the thumb is opposed. It reaches over the near face of the held bar, back toward the middle of the palm, and
       closes on the bar opposite the fingers (a C-clamp); it never stands up on the thumb side of the hand. Found by
       search against HELD.hold's 45 mm bar (t/thumb.js of cycle 11): no sphere inside it, the tip 2.4 mm off it */
    hold:    { i: [1.2, 0.8, 0], m: [1.2, 0.8, 0], sp: 0, td: [0.8, -0.2, -0.1], tc: [0, -0.4, 0.9], tj: [0.6, 0.85] },
    pinch:   { i: [0.8, 0.88, 0.54], m: [0.84, 0.92, 0.54], sp: -0.02, td: [0.5, 0.0, 0.87], tc: [1, 0.1, -0.35], tj: [0.3, 0.32] },
    flat:    { i: [-0.06, -0.06, -0.08], m: [-0.06, -0.06, -0.08], sp: 0.06, td: [0.06, 0.82, 0.57], tc: [1, -0.4, 0], tj: [0, -0.05] },
    point:   { i: [0, 0.02, 0], m: FIST, sp: 0, td: [0.6, 0.14, 0.78], tc: [0.6, -0.8, 0], tj: [0.45, 0.45] }
  };
  /* curl 1 = this many radians, per joint */
  const MAX = [1.6, 1.75, 1.35], TMAX = 1.3;
  const THUMB_PATH = ['open', 'grip', 'fist'];         /* t[0] = 0, 0.5, 1 */
  const tx = new THREE.Vector3(), ty = new THREE.Vector3(), tz = new THREE.Vector3(), tm = new THREE.Matrix4();
  const lerp = (a, b, t) => a + (b - a) * t;

  /* the thumb's first joint, per pose and side: local -Z along the direction, local -sx X toward the bend. Kept as
     quaternions and slerped, so a blend between two poses never collapses or snaps. */
  const THUMB = { R: {}, L: {} };
  for (const S of ['R', 'L']) {
    const sx = S === 'R' ? 1 : -1;
    for (const name in P) {
      const q = P[name];
      tz.set(sx * q.td[0], -q.td[1], q.td[2]).normalize();
      tx.set(q.tc[0], -sx * q.tc[1], sx * q.tc[2]);
      tx.addScaledVector(tz, -tx.dot(tz)).normalize();
      ty.crossVectors(tz, tx);
      THUMB[S][name] = new THREE.Quaternion().setFromRotationMatrix(tm.makeBasis(tx, ty, tz));
    }
  }
  function setPose(model, side, a, b, t) {
    const an = P[a] ? a : 'relax', bn = P[b] ? b : an, A = P[an], B = P[bn], sx = side === 'R' ? 1 : -1;
    liveWeb(model, side);
    t = b && P[b] ? (t === undefined ? 1 : clamp(t, 0, 1)) : 0;
    const pt = model.parts, sp = lerp(A.sp, B.sp, t);
    for (let j = 0; j < 3; j++) {
      const i = pt[side + 'i' + (j + 1)], m = pt[side + 'm' + (j + 1)];
      if (i) i.node.rotation.set(j ? 0 : sp, sx * lerp(A.i[j], B.i[j], t), 0);
      if (m) m.node.rotation.set(j ? 0 : -sp * 0.8, sx * lerp(A.m[j], B.m[j], t), 0);
    }
    const t1 = pt[side + 't1'], t2 = pt[side + 't2'], t3 = pt[side + 't3'];
    if (!t1 || !t2 || !t3) return;
    t1.node.quaternion.copy(THUMB[side][an]).slerp(THUMB[side][bn], t);
    t2.node.rotation.set(0, sx * lerp(A.tj[0], B.tj[0], t), 0);
    t3.node.rotation.set(0, sx * lerp(A.tj[1], B.tj[1], t), 0);
  }
  function setJoint(model, side, finger, j, v) {
    const pt = model.parts[side + finger + (j + 1)], sx = side === 'R' ? 1 : -1;
    if (!pt) return;
    v = clamp(v, -0.15, 1.1);
    if (finger !== 't') pt.node.rotation.y = sx * v * MAX[j];
    else if (j) pt.node.rotation.set(0, sx * v * TMAX, 0);
    else {
      const k = clamp(v, 0, 1) * 2, i = k >= 1 ? 1 : 0;
      pt.node.quaternion.copy(THUMB[side][THUMB_PATH[i]]).slerp(THUMB[side][THUMB_PATH[i + 1]], k - i);
    }
  }
  function fingers(model, side, c) {
    for (const f of ['i', 'm', 't']) if (c && c[f]) for (let j = 0; j < 3; j++) if (c[f][j] !== undefined) setJoint(model, side, f, j, c[f][j]);
  }
  const CURLS = {};
  for (const name in P) {
    const q = P[name];
    CURLS[name] = { i: q.i.map((v, j) => v / MAX[j]), m: q.m.map((v, j) => v / MAX[j]), t: [name === 'open' || name === 'flat' ? 0 : name === 'fist' ? 1 : 0.5, q.tj[0] / TMAX, q.tj[1] / TMAX] };
  }

  /* spheres over the hand, for clipping tests; made once per model and side */
  function proxies(model, side) {
    const cache = model.handProxies || (model.handProxies = {});
    if (!cache[side]) {
      cache[side] = prox[side].filter((q) => model.parts[q[0]]).map((q) => ({ node: model.parts[q[0]].node, part: q[0], r: q[1], x: q[2], y: q[3], z: q[4],
        palm: q[0].indexOf('hand') === 0 }));                            /* the ones the palm rests on */
    }
    return cache[side];
  }
  /* close each finger joint by joint, starting at `from` (a pose name or curls), until blocked(proxy) is true for that
     joint's segment or one further out. A finger that starts inside something is first opened from the tip down; if that
     cannot free it, it keeps its starting curls. Returns the curls found, to replay with fingers(). Not for every frame. */
  function close(model, side, blocked, from) {
    const start = typeof from === 'object' && from ? from : CURLS[from] || CURLS.open;
    const got = { i: start.i.slice(), m: start.m.slice(), t: start.t.slice() };
    if (typeof from === 'object' && from) fingers(model, side, got); else setPose(model, side, CURLS[from] ? from : 'open');
    const list = proxies(model, side), root = model.parts['hand' + side].node;
    const hit = (f, j) => {
      root.updateWorldMatrix(true, true);
      for (const q of list) if (q.part.length === 3 && q.part.charAt(1) === f && +q.part.charAt(2) > j && blocked(q)) return true;
      return false;
    };
    for (const f of ['i', 'm', 't']) {
      if (hit(f, 0)) {
        const was = got[f].slice();
        for (let j = 2; j >= 0; j--) while (got[f][j] > 0 && hit(f, 0)) setJoint(model, side, f, j, got[f][j] = Math.max(0, got[f][j] - 0.05));
        if (hit(f, 0)) { for (let j = 0; j < 3; j++) setJoint(model, side, f, j, got[f][j] = was[j]); continue; }
      }
      for (let j = 0; j < 3; j++) {
        while (got[f][j] < 1) {
          const next = Math.min(1, got[f][j] + 0.04);
          setJoint(model, side, f, j, next);
          if (hit(f, j)) { setJoint(model, side, f, j, got[f][j]); break; }
          got[f][j] = next;
        }
      }
    }
    root.updateWorldMatrix(true, true);
    return got;
  }
  /* what each gripping pose is made for. w: width across the palm, d: depth along the fingers, front: how far ahead of
     the palm centre its front face sits (hand units). grip / trigger: a pistol grip standing along the hand's Y, the
     trigger's face 30 mm ahead of its front. hold: a fore-end or magazine along the hand's Y. pinch: a shell or
     slide between thumb and index, at `at`. */
  const HELD = { grip: { w: 0.030, d: 0.050, front: 0.038 }, trigger: { w: 0.030, d: 0.050, front: 0.038 }, hold: { w: 0.045, d: 0.045, front: 0.040 },
    pinch: { w: 0.018, at: [0.063, 0.034, -0.046] } };
  function seat(model, side, poseName, out, width) {
    const h = HELD[poseName] || HELD.hold, sx = side === 'R' ? 1 : -1, s = model.parts['hand' + side].node.scale.x;
    if (h.at) return out.set(-sx * h.at[0] * s, h.at[1] * s, h.at[2] * s);
    const w = width === undefined ? h.w : width;
    return out.set(-sx * (PALM_HALF * s + w / 2), 0, -h.front * s + h.d / 2);
  }

  /* rest pose built into the model */
  const built = { parts: {} };
  for (const n in parts) built.parts[n] = { node: parts[n].kit.node };
  setPose(built, 'R', 'relax'); setPose(built, 'L', 'relax');

  /* the tines follow the claw: open fast as the hook leaves, fold a little slower when it is back. Only written while
     they move, so an animator may still pose 'prongs' by hand */
  function tines(model) {
    const c = model.parts.claw;
    if (!c || !model.parts.prongs) return;
    const want = c.v > 0.5 ? 1 : 0, now = model.tines || 0;
    if (now !== want) SS.kit.pose(model, 'prongs', model.tines = clamp(now + (want ? 0.34 : -0.17), 0, 1));
  }

  const wrist = new THREE.Vector3(), dir = new THREE.Vector3(), axis = new THREE.Vector3(), swing = new THREE.Quaternion();
  const elb = new THREE.Vector3(), inv = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
  return {
    anchors: { hook: [0, HOOK_Y, HOOK_Z] },        /* the launcher muzzle, in forearmL space */
    parts, lights: { hook: claw },
    POSES: Object.keys(P), CURLS, HELD,
    /* palm = centre of the palm, quat = the hand's orientation, elbow = a point the forearm runs toward.
       The forearm takes the hand's roll and only swings to reach the elbow, so it never flips. The upper arm bends at the
       elbow back toward the shoulder (arms space; the default is below and just behind the camera). */
    place(model, side, palm, quat, elbow, shoulder) {
      const h = model.parts['hand' + side].node, f = model.parts['forearm' + side].node, up = model.parts['upper' + side];
      const s = h.scale.x;
      h.position.copy(palm); h.quaternion.copy(quat);
      liveWeb(model, side);
      wrist.set(0, 0, WRIST * s).applyQuaternion(quat).add(palm);
      f.position.copy(wrist);
      axis.set(0, 0, 1).applyQuaternion(quat);
      dir.copy(elbow).sub(wrist);
      if (dir.lengthSq() < 1e-8) dir.copy(axis); else dir.normalize();
      dir.y -= DROP; dir.normalize();             /* the arm comes up from below: less of it stands across the view */
      f.quaternion.copy(swing.setFromUnitVectors(axis, dir)).multiply(quat);
      if (side === 'L') tines(model);
      if (!up) return;
      elb.copy(dir).multiplyScalar(ELBOW * f.scale.z).add(wrist);
      if (shoulder) axis.copy(shoulder); else axis.set(side === 'R' ? 0.24 : -0.24, -0.46, 0.14);
      axis.sub(elb).normalize().applyQuaternion(inv.copy(f.quaternion).invert());       /* into forearm space */
      const bend = Math.acos(clamp(axis.z, -1, 1));
      up.node.quaternion.setFromUnitVectors(Z, axis);
      if (bend > 1.9) up.node.quaternion.slerp(inv.identity(), 1 - 1.9 / bend);
    },
    pose: setPose, fingers, proxies, close, seat,
    hook(model, out) {
      const f = model.parts.forearmL.node;
      f.updateMatrix();
      return out.set(0, HOOK_Y, HOOK_Z).applyMatrix4(f.matrix);
    }
  };
});
