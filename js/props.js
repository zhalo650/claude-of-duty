'use strict';
/* Scrap Storm: things in the yard you can shoot, break, stand on or blow up (contract section 13; section 19: no breaker, beacon or ring).
     barrel   red oil drum: any hit lights the fuse (0.6 s), a big hit sets it off at once; hurts robots, players, other props (chains)
     crate    supply crate; an icon on the lid and on a badge above it, in its colour, says what is inside (ammunition,
              armour, kit, power; opt.icon overrides); breaks and drops it
     jammer   pylon with a turning dish, hp 300 (opt.hp); the stage's target
     pad      jump pad: launches whoever steps on it (opt.vx / vy / vz, default straight up 17)
     cart     the supply cart of an escort: solid, never breaks; the stage rolls it (data.roll = metres rolled, data.mood)
     holdpad  5 m circle (opt.radius) that sends 'enter' every tick while you stand in it; its dial shows data.progress (0..1)
   list = the things with a body (shots, punches, blasts); floor = pads and hold circles (never a target). get(id) finds both.
   resolve(pos, rad) pushes a circle (a robot) out of the bodies, the way W.resolveCircle does for walls.
   groundAt(x, z, y) is the top of the body under a point, so the player can stand on crates, barrels and pylons.
   Drawing: one instanced mesh per model (body and lights in the same mesh) and one for all halos, beams and ground shadows. */
(function () {
  const SS = window.SS;
  const P = SS.props = { list: [], floor: [] };

  const KINDS = ['barrel', 'crate', 'jammer', 'pad', 'holdpad', 'cart'];
  const STATES = ['idle', 'on', 'done', 'dead'];
  const DEF = {                       /* r, h = the body that is hit and bumped into; top, foot = what you stand on */
    barrel: { r: 0.43, h: 1.14, hp: 60, solid: true, top: 1.13, foot: 0.43 },
    crate: { r: 0.56, h: 0.8, hp: 40, solid: true, hx: 0.48, hz: 0.35, top: 0.79, foot: 0.6 },
    jammer: { r: 0.5, h: 2.35, hp: 300, solid: true, top: 1.81, foot: 0.34 },     /* the head box, under the dish */
    pad: { r: 1.18, h: 0.14, hp: 1, solid: false },
    holdpad: { r: 5, h: 0.08, hp: 1, solid: false },
    cart: { r: 1.05, h: 1.5, hp: 1, solid: true, top: 1.42, foot: 0.95 }
  };
  const DROP_COL = { health: 0x46ff86, shells: 0xffa62b, cells: 0x39e6ff, rockets: 0xff4a30, rounds: 0xe6ecff, kit: 0xffd23a, overdrive: 0xffe14a };
  const FUSE = 0.6;

  /* What a crate holds, as a picture: polygons in a square from -1 to 1, v up. One list for the lid and the badge. */
  const ICONS = ['ammo', 'armor', 'kit', 'power'];
  const ICON_OF = { rounds: 0, shells: 0, cells: 0, rockets: 0, health: 1, kit: 2, overdrive: 3 };
  const cartridge = (c) => [
    [[c - 0.23, -0.88], [c + 0.23, -0.88], [c + 0.23, 0.2], [c - 0.23, 0.2]],
    [[c - 0.23, 0.34], [c + 0.23, 0.34], [c + 0.15, 0.7], [c, 0.92], [c - 0.15, 0.7]]
  ];
  const chevron = (d) => [[0, 0.95 + d], [0.88, 0.2 + d], [0.88, -0.26 + d], [0, 0.49 + d], [-0.88, -0.26 + d], [-0.88, 0.2 + d]];
  const SHAPES = [
    [].concat(cartridge(-0.64), cartridge(0), cartridge(0.64)),
    [[[-0.8, 0.76], [0, 0.95], [0.8, 0.76], [0.73, -0.12], [0.42, -0.62], [0, -0.95], [-0.42, -0.62], [-0.73, -0.12]]],
    [chevron(0), chevron(-0.7)],
    [[[0.2, 0.97], [-0.66, -0.12], [-0.1, -0.12], [-0.3, -0.97], [0.68, 0.2], [0.08, 0.2], [0.52, 0.97]]]
  ];

  /* ------------------------------------------------------------ models (kit space: origin on the ground) */
  const K = SS.kit;
  const paint = (K, hex, rough, metal, wear, grain) => K.metal(hex, { rough, metal, wear, grain });
  const V2 = (a) => a.map((q) => new THREE.Vector2(q[0], q[1]));
  const lathe = (k, pt, pts, seg) => k.add(new THREE.LatheGeometry(V2(pts), seg), pt);
  /* Triangle budget (every prop is seen from metres away and many are drawn at once): barrel <= 1200, the others <= 3000,
     each still one instanced draw (the jammer two, with its dish). The helpers below are what keeps them there. */
  const flatGeo = (v) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); return g; };
  /* a box with one flat chamfer on every edge: 44 triangles (a rounded kit box is 108 to 300) */
  function cbox(k, pt, sx, sy, sz, bevel, x, y, z, ry) {
    const h = [sx / 2, sy / 2, sz / 2], b = Math.min(bevel, h[0] * 0.9, h[1] * 0.9, h[2] * 0.9), v = [];
    const P3 = (s, face) => [0, 1, 2].map((a) => s[a] * (h[a] - (a === face ? 0 : b)));     /* the point of corner s on that face */
    const tri = (p, q, r) => {                                                              /* wound outward: the box is convex */
      const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], wx = r[0] - p[0], wy = r[1] - p[1], wz = r[2] - p[2];
      const out = (uy * wz - uz * wy) * (p[0] + q[0] + r[0]) + (uz * wx - ux * wz) * (p[1] + q[1] + r[1]) + (ux * wy - uy * wx) * (p[2] + q[2] + r[2]);
      if (out < 0) v.push(...p, ...r, ...q); else v.push(...p, ...q, ...r);
    };
    const quad4 = (p, q, r, t) => { tri(p, q, r); tri(p, r, t); };
    for (let a = 0; a < 3; a++) {                        /* the six faces and the twelve chamfers */
      const u = (a + 1) % 3, w = (a + 2) % 3, at = (sa, su, sw) => { const s = [0, 0, 0]; s[a] = sa; s[u] = su; s[w] = sw; return s; };
      for (const sa of [-1, 1]) quad4(P3(at(sa, -1, -1), a), P3(at(sa, 1, -1), a), P3(at(sa, 1, 1), a), P3(at(sa, -1, 1), a));
      for (const su of [-1, 1]) for (const sw of [-1, 1]) quad4(P3(at(-1, su, sw), u), P3(at(1, su, sw), u), P3(at(1, su, sw), w), P3(at(-1, su, sw), w));
    }
    for (const i of [-1, 1]) for (const j of [-1, 1]) for (const l of [-1, 1]) tri(P3([i, j, l], 0), P3([i, j, l], 1), P3([i, j, l], 2));
    const g = flatGeo(v); if (ry) g.rotateY(ry); g.translate(x, y, z);
    return k.add(g, pt);
  }
  /* a flat round lid facing up, its corners in line with an upright cylinder of the same number of sides */
  const disc = (k, pt, r, seg, x, y, z) => k.add(new THREE.CircleGeometry(r, seg, -Math.PI / 2).rotateX(-Math.PI / 2).translate(x, y, z), pt);
  /* a short upright fitting: side wall and top only (nobody sees underneath) */
  const stud = (k, pt, rTop, rBot, h, x, y, z, seg) => { k.add(new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, true).translate(x, y, z), pt); disc(k, pt, rTop, seg, x, y + h / 2, z); };

  /* the barrel: an 18-sided drum, radius 0.40; DRUM.half is half a face */
  const DRUM = { n: 18, r: 0.4, half: Math.PI / 18 };
  /* a fan of triangles from c round the points (counter-clockwise seen from outside), through the map m(u, y) */
  function fan(k, pt, pts, c, m) {
    const v = [];
    for (let i = 0; i + 1 < pts.length; i++) v.push(...m(c[0], c[1]), ...m(pts[i][0], pts[i][1]), ...m(pts[i + 1][0], pts[i + 1][1]));
    k.add(flatGeo(v), pt);
  }
  /* paint on the drum: folded over the edge between two faces (edge number e) so it lies flat on both; half = its right half,
     bottom to top, the left half is its mirror */
  function sticker(k, pt, half, e, off) {
    const a = e * DRUM.half * 2, sn = Math.sin(a), cs = Math.cos(a), slope = Math.tan(DRUM.half);
    const m = (u, y) => { const d = DRUM.r + off - Math.abs(u) * slope; return [sn * d + cs * u, y, cs * d - sn * u]; };
    const c = [0, (half[0][1] + half[half.length - 1][1]) / 2];
    fan(k, pt, half, c, m);
    fan(k, pt, half.map((q) => [-q[0], q[1]]).reverse(), c, m);
  }
  /* a chip of rust or a scrape on face number f: pts = [[across, up], ...] closed, counter-clockwise */
  function chip(k, pt, f, y, pts) {
    const a = (f + 0.5) * DRUM.half * 2, sn = Math.sin(a), cs = Math.cos(a), d = DRUM.r * Math.cos(DRUM.half) + 0.0025;
    const m = (u, v) => [sn * d + cs * u, y + v, cs * d - sn * u];
    fan(k, pt, pts.slice(1), pts[0], m);
  }

  const MODELS = {
    barrel(k, K) {
      const red = paint(K, 0xa8261a, 0.46, 0.3, 0.9, 3), hoop = paint(K, 0x8a2016, 0.4, 0.45, 1, 3), lid = paint(K, 0x6e2a22, 0.55, 0.45, 0.8, 3);
      const yel = paint(K, 0xf0b41c, 0.55, 0.1, 0.8, 3), blk = paint(K, 0x1b191d, 0.6, 0.2, 0.5, 1), steel = paint(K, 0x9aa0ac, 0.3, 0.9, 0.5, 3);
      const rust = paint(K, 0x5c2a14, 0.8, 0.25, 0.3, 3), bare = paint(K, 0x8a7f7a, 0.35, 0.85, 0.4, 3), label = paint(K, 0xd8d2c4, 0.65, 0.05, 0.6, 1);
      const N = DRUM.n;
      lathe(k, hoop, [[0.37, 0], [0.416, 0.014], [0.418, 0.05], [0.4, 0.064]], N);                    /* bottom chime */
      for (const [y0, y1] of [[0.064, 0.302], [0.358, 0.772], [0.828, 1.075]]) lathe(k, red, [[0.4, y0], [0.4, y1]], N);
      for (const y of [0.33, 0.8]) lathe(k, hoop, [[0.4, y - 0.028], [0.428, y - 0.012], [0.428, y + 0.012], [0.4, y + 0.028]], N);   /* rolling ribs */
      lathe(k, hoop, [[0.4, 1.075], [0.418, 1.09], [0.418, 1.12], [0.402, 1.134], [0.372, 1.128], [0.356, 1.085]], N);   /* top chime and its inner wall */
      lathe(k, lid, [[0.356, 1.085], [0.3, 1.082], [0.283, 1.097]], N);
      disc(k, lid, 0.283, N, 0, 1.097, 0);
      {                                                       /* hazard band: slanted yellow and black, two faces wide */
        const v = [[], []], R = DRUM.r + 0.006, y0 = 0.462, y1 = 0.668;
        const at = (i, y) => [R * Math.sin(i * DRUM.half * 2), y, R * Math.cos(i * DRUM.half * 2)];
        for (let i = 0; i < N; i++) v[i % 2].push(...at(i, y0), ...at(i + 1, y0), ...at(i + 1, y1), ...at(i + 1, y0), ...at(i + 2, y1), ...at(i + 1, y1));
        k.add(flatGeo(v[0]), yel); k.add(flatGeo(v[1]), blk);
      }
      for (const e of [0, N / 2]) {                                       /* a warning diamond with a flame, front and back */
        sticker(k, blk, [[0, 0.838], [0.107, 0.945], [0, 1.052]], e, 0.003);
        sticker(k, yel, [[0, 0.853], [0.092, 0.945], [0, 1.037]], e, 0.005);
        sticker(k, blk, [[0, 0.894], [0.024, 0.899], [0.038, 0.922], [0.033, 0.95], [0.014, 0.968], [0.012, 0.986], [0, 1.0]], e, 0.007);
        sticker(k, yel, [[0, 0.903], [0.015, 0.916], [0, 0.948]], e, 0.009);
      }
      sticker(k, label, [[0, 0.15], [0.062, 0.15], [0.062, 0.245], [0, 0.245]], 5, 0.003);            /* a data label, no lettering */
      for (const [y, w] of [[0.215, 0.046], [0.19, 0.046], [0.168, 0.028]]) sticker(k, blk, [[0, y], [w, y], [w, y + 0.011], [0, y + 0.011]], 5, 0.005);
      /* wear: rust creeping out from the ribs and the chimes, scrapes down to the steel */
      const blot = [[-0.034, 0], [-0.012, -0.012], [0.028, -0.004], [0.036, 0.012], [0.008, 0.03], [-0.022, 0.018]];
      const run = [[-0.02, 0.008], [-0.004, -0.07], [0.006, -0.028], [0.022, 0.006], [0.002, 0.016]];
      for (const [f, y, p] of [[2, 0.078, blot], [7, 0.29, run], [11, 0.084, blot], [12, 0.755, run], [15, 0.39, blot], [3, 1.055, run], [8, 0.86, blot], [16, 0.29, run]]) chip(k, rust, f, y, p);
      for (const [f, y] of [[1, 0.22], [13, 0.93], [6, 0.72]]) chip(k, bare, f, y, [[-0.04, -0.028], [-0.02, -0.03], [0.045, 0.028], [0.03, 0.03]]);
      stud(k, steel, 0.06, 0.066, 0.032, 0.19, 1.11, 0.07, 10); stud(k, blk, 0.03, 0.032, 0.016, 0.19, 1.133, 0.07, 6);      /* bung and plug */
      stud(k, steel, 0.036, 0.04, 0.026, -0.2, 1.108, -0.1, 8);
      stud(k, blk, 0.085, 0.095, 0.03, 0, 1.108, 0, 12);
      k.add(new THREE.SphereGeometry(0.062, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 1).translate(0, 1.122, 0), K.glow(0xffffff));   /* fuse lamp */
      k.add(new THREE.TorusGeometry(0.07, 0.008, 4, 14).rotateX(Math.PI / 2).translate(0, 1.162, 0), steel);                  /* its guard */
      for (let i = 0; i < 3; i++) { const a = i * Math.PI * 2 / 3 + 0.4; k.box(steel, 0.012, 0.042, 0.012, Math.sin(a) * 0.07, 1.14, Math.cos(a) * 0.07, 0, a, 0); }
      return {};
    },
    crate(k, K) {
      const wood = paint(K, 0x9a6a36, 0.72, 0, 0.5, 2), woodB = paint(K, 0x825628, 0.76, 0, 0.5, 2), iron = paint(K, 0x3d4252, 0.42, 0.75, 1, 3);
      const steel = paint(K, 0xaab0bc, 0.28, 0.9, 0.6, 3), olive = paint(K, 0x56644a, 0.55, 0.25, 0.9, 3), dark = paint(K, 0x14151c, 0.7, 0.1, 0.2, 1);
      const glow = K.glow(0xffffff);
      k.box(dark, 0.86, 0.56, 0.6, 0, 0.35, 0);
      for (let i = 0; i < 3; i++) {                                   /* planks all round, with gaps */
        const y = 0.165 + i * 0.185, w = i % 2 ? woodB : wood;
        for (const s of [1, -1]) { cbox(k, w, 0.86, 0.17, 0.035, 0.009, 0, y, s * 0.31); cbox(k, w, 0.035, 0.17, 0.6, 0.009, s * 0.44, y, 0); }
      }
      for (const x of [-0.45, 0.45]) for (const z of [-0.32, 0.32]) {       /* corner posts and boots */
        cbox(k, iron, 0.075, 0.62, 0.075, 0.014, x, 0.36, z);
        cbox(k, steel, 0.11, 0.08, 0.11, 0.022, x, 0.04, z);
        cbox(k, steel, 0.105, 0.075, 0.105, 0.022, x, 0.66, z);
      }
      for (const x of [-0.25, 0.25]) for (const s of [1, -1]) {       /* straps with rivets, front and back */
        cbox(k, iron, 0.07, 0.6, 0.02, 0.006, x, 0.36, s * 0.337);
        for (const y of [0.13, 0.6]) k.tube(steel, s > 0 ? 0.016 : 0.011, s > 0 ? 0.011 : 0.016, 0.01, x, y, s * 0.35, 6);
      }
      k.rbox(olive, 0.94, 0.11, 0.68, 0.035, 0, 0.72, 0, 0, 0, 0, 1);                 /* lid */
      cbox(k, iron, 0.56, 0.02, 0.4, 0.008, 0, 0.778, 0);
      for (const s of [1, -1]) {                                       /* the light that says what is inside */
        k.box(glow, 0.5, 0.024, 0.008, 0, 0.72, s * 0.342);
        k.box(glow, 0.008, 0.024, 0.34, s * 0.472, 0.72, 0);
        cbox(k, steel, 0.09, 0.09, 0.03, 0.008, 0, 0.66, s * 0.345);
        k.box(glow, 0.035, 0.022, 0.006, 0, 0.655, s * 0.362);
        k.add(new THREE.TorusGeometry(0.075, 0.013, 6, 10, Math.PI).rotateY(Math.PI / 2).translate(s * 0.475, 0.5, 0), steel);      /* carry handles */
      }
      return {};                                                      /* the lid's icon is added with the lamps: geometry() */
    },
    jammer(k, K) {
      const iron = paint(K, 0x383b48, 0.42, 0.8, 1, 3), dark = paint(K, 0x1c1d24, 0.6, 0.4, 0.4, 1), steel = paint(K, 0xa2a8b6, 0.28, 0.92, 0.6, 3);
      const copper = paint(K, 0xc07038, 0.35, 0.9, 0.5, 3), rust = paint(K, 0x7c3c24, 0.6, 0.4, 0.8, 3), yel = paint(K, 0xf0b41c, 0.5, 0.15, 0.8, 3);
      const glow = K.glow(0xffffff);
      for (let i = 0; i < 3; i++) {                                    /* three braced feet */
        const a = i * Math.PI * 2 / 3, x = Math.sin(a), z = Math.cos(a);
        k.sweep(iron, [[x * 0.14, 0.62, z * 0.14], [x * 0.44, 0.07, z * 0.44]], 0.055, { smooth: false, seg: 6 });
        k.sweep(steel, [[x * 0.13, 0.16, z * 0.13], [x * 0.31, 0.34, z * 0.31]], 0.022, { smooth: false, seg: 6 });
        stud(k, rust, 0.11, 0.13, 0.06, x * 0.46, 0.03, z * 0.46, 10);
        stud(k, steel, 0.025, 0.025, 0.03, x * 0.46, 0.07, z * 0.46, 6);
      }
      k.tubeY(iron, 0.19, 0.22, 0.2, 0, 0.16, 0, 14);
      k.tubeY(dark, 0.11, 0.14, 1.16, 0, 0.82, 0, 14);
      {                                                                /* nine windings of copper */
        const pts = [];
        for (let i = 0; i < 9; i++) { const y = 0.56 + i * 0.062; pts.push([0.128, y - 0.031], [0.176, y - 0.012], [0.176, y + 0.012]); }
        pts.push([0.128, 0.56 + 8 * 0.062 + 0.031]);
        lathe(k, copper, pts, 12);
      }
      for (const y of [0.49, 1.11]) {
        k.tubeY(steel, 0.2, 0.2, 0.05, 0, y, 0, 14);
        for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.6; stud(k, dark, 0.014, 0.018, 0.012, Math.sin(a) * 0.172, y + 0.03, Math.cos(a) * 0.172, 6); }
      }
      for (const s of [1, -1]) {                                       /* feed cables */
        const c = new THREE.CatmullRomCurve3([[s * 0.12, 0.2, 0.12], [s * 0.34, 0.6, 0.18], [s * 0.3, 1.15, 0.12], [s * 0.18, 1.4, 0.06]].map((q) => new THREE.Vector3(q[0], q[1], q[2])), false, 'centripetal');
        k.add(new THREE.TubeGeometry(c, 10, 0.026, 5, false), dark);
      }
      k.rbox(iron, 0.5, 0.42, 0.5, 0.07, 0, 1.52, 0, 0, 0, 0, 1);
      for (let i = 0; i < 4; i++) {                                    /* a lens on every side: the robots' signal */
        const a = i * Math.PI / 2, x = Math.sin(a), z = Math.cos(a);
        k.add(new THREE.TorusGeometry(0.105, 0.022, 4, 12).rotateY(a).translate(x * 0.253, 1.54, z * 0.253), steel);
        k.add(new THREE.SphereGeometry(0.121, 12, 3, 0, Math.PI * 2, 0, 0.78).rotateX(Math.PI / 2).translate(0, 0, 0.164).rotateY(a).translate(0, 1.54, 0), glow);
        for (let j = 0; j < 3; j++) k.add(new THREE.PlaneGeometry(0.12, 0.045).translate((j - 1) * 0.12, 0, 0.254).rotateY(a).translate(0, 1.365, 0), j % 2 ? dark : yel);
      }
      k.tubeY(steel, 0.16, 0.2, 0.08, 0, 1.77, 0, 16);
      k.tubeY(dark, 0.06, 0.08, 0.28, 0, 1.93, 0, 8);
      return {};
    },
    dish(k, K) {                                                       /* origin = its pivot; it turns about Y */
      const shell = paint(K, 0xb9bcc4, 0.38, 0.75, 0.8, 3), iron = paint(K, 0x383b48, 0.42, 0.8, 1, 3), red = paint(K, 0x9c2c20, 0.5, 0.3, 0.8, 3);
      const tilt = new THREE.Matrix4().makeRotationX(1.2).setPosition(0, 0.16, 0.06);
      const bowl = [[0.001, -0.09], [0.14, -0.07], [0.27, -0.015], [0.385, 0.085], [0.36, 0.085], [0.24, 0.0], [0.001, -0.058]];
      k.add(new THREE.LatheGeometry(V2(bowl), 16), shell, tilt);
      k.add(new THREE.TorusGeometry(0.375, 0.015, 4, 16).rotateX(Math.PI / 2).translate(0, 0.084, 0), red, tilt);
      k.add(new THREE.CylinderGeometry(0.014, 0.014, 0.3, 6, 1, true).translate(0, 0.09, 0), iron, tilt);
      k.add(new THREE.SphereGeometry(0.045, 8, 5).translate(0, 0.25, 0), K.glow(0xffffff), tilt);
      k.tubeY(iron, 0.05, 0.05, 0.16, 0, 0.04, 0, 8);
      cbox(k, iron, 0.14, 0.11, 0.2, 0.025, 0, 0.07, -0.12);
      k.tubeY(iron, 0.006, 0.01, 0.3, 0.06, 0.26, -0.18, 5);
      k.add(new THREE.SphereGeometry(0.022, 6, 4).translate(0.06, 0.42, -0.18), red);
      return {};
    },
    pad(k, K) {
      const iron = paint(K, 0x3a3e4c, 0.45, 0.8, 1, 3), dark = paint(K, 0x161820, 0.65, 0.3, 0.3, 1), steel = paint(K, 0xa6acba, 0.3, 0.9, 0.6, 3);
      const yel = paint(K, 0xf0b41c, 0.5, 0.15, 0.9, 3), glow = K.glow(0xffffff);
      lathe(k, iron, [[1.2, 0], [1.18, 0.035], [1.06, 0.115], [0.98, 0.13], [0.94, 0.095], [0.001, 0.095]], 32);
      for (let i = 0; i < 24; i += 2) k.add(new THREE.CylinderGeometry(1.07, 1.19, 0.08, 2, 1, true, i / 24 * Math.PI * 2, Math.PI / 12).translate(0, 0.073, 0), yel);
      disc(k, dark, 0.86, 32, 0, 0.106, 0);
      k.add(new THREE.TorusGeometry(0.89, 0.022, 4, 40).rotateX(Math.PI / 2).translate(0, 0.11, 0), glow);
      for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4; stud(k, steel, 0.03, 0.04, 0.02, Math.sin(a) * 1.0, 0.133, Math.cos(a) * 1.0, 6); }
      for (let i = 0; i < 3; i++) {                                    /* chevrons pointing down -Z, the way it throws */
        const z = -0.34 + i * 0.33;
        for (const s of [1, -1]) k.box(glow, 0.52, 0.02, 0.11, s * 0.19, 0.112, z + 0.11, 0, s * -0.66, 0);
      }
      return {};
    },
    holdpad(k, K) {
      const iron = paint(K, 0x3a3e4c, 0.45, 0.8, 1, 3), steel = paint(K, 0xa6acba, 0.3, 0.9, 0.6, 3), yel = paint(K, 0xf0b41c, 0.5, 0.15, 0.9, 3);
      const glow = K.glow(0xffffff), flat = (g, pt, y) => k.add(g.rotateX(-Math.PI / 2).translate(0, y, 0), pt);
      const kerb = (r, thick, y, seg) => k.add(new THREE.TorusGeometry(r, thick, 4, seg).rotateX(Math.PI / 2).translate(0, y, 0), iron);
      kerb(5, 0.075, 0.02, 64); kerb(4.2, 0.045, 0.015, 56);
      for (let i = 0; i < 40; i++) flat(new THREE.RingGeometry(4.34, 4.84, 2, 1, i / 40 * Math.PI * 2 + 0.018, Math.PI / 20 - 0.036), glow, 0.035);
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4, x = Math.sin(a), z = Math.cos(a);
        cbox(k, yel, 0.5, 0.11, 0.26, 0.035, x * 5.02, 0.05, z * 5.02, a);
        stud(k, steel, 0.038, 0.05, 0.026, x * 5.02, 0.118, z * 5.02, 6);
      }
      for (let i = 0; i < 4; i++) {                                    /* chevrons pointing in: stand here */
        const a = i * Math.PI / 2;
        for (const s of [1, -1]) for (const d of [2.3, 3.0]) {
          const g = new THREE.BoxGeometry(0.62, 0.02, 0.14).rotateY(s * 0.7).translate(s * 0.22, 0.025, d).rotateY(a);
          k.add(g, glow);
        }
      }
      flat(new THREE.RingGeometry(4.94, 5.06, 64), glow, 0.1);
      flat(new THREE.RingGeometry(1.05, 1.2, 32), glow, 0.03);
      flat(new THREE.RingGeometry(0.3, 0.42, 20), glow, 0.03);
      return {};
    },
    cart(k, K) {                                                       /* rolls toward -Z; 1.9 wide, 2.7 long */
      const iron = paint(K, 0x3a3e4c, 0.45, 0.8, 1, 3), dark = paint(K, 0x1a1b22, 0.7, 0.2, 0.3, 1), steel = paint(K, 0xa6acba, 0.3, 0.9, 0.6, 3);
      const yel = paint(K, 0xf0b41c, 0.5, 0.15, 0.9, 3), wood = paint(K, 0x9a6a36, 0.72, 0, 0.5, 2), woodB = paint(K, 0x6f4a24, 0.76, 0, 0.5, 2);
      const olive = paint(K, 0x56644a, 0.55, 0.25, 0.9, 3), glow = K.glow(0xffffff);
      cbox(k, iron, 1.5, 0.16, 2.5, 0.04, 0, 0.5, 0);                                      /* deck */
      cbox(k, dark, 1.1, 0.16, 1.9, 0.04, 0, 0.36, 0);
      for (const z of [-1.27, 1.27]) for (let i = 0; i < 6; i++) cbox(k, i % 2 ? dark : yel, 0.25, 0.2, 0.07, 0.015, -0.625 + i * 0.25, 0.5, z);   /* striped bumpers */
      for (const x of [-0.82, 0.82]) for (const z of [-0.8, 0.8]) {                        /* four wheels */
        const g = new THREE.CylinderGeometry(0.33, 0.33, 0.2, 16).rotateZ(Math.PI / 2).translate(x, 0.33, z); k.add(g, dark);
        k.add(new THREE.CylinderGeometry(0.19, 0.19, 0.23, 10).rotateZ(Math.PI / 2).translate(x, 0.33, z), steel);
        cbox(k, iron, 0.3, 0.07, 0.8, 0.02, x, 0.7, z);                                    /* mudguard */
      }
      for (const x of [-0.7, 0.7]) for (const z of [-1.15, 0, 1.15]) cbox(k, steel, 0.06, 0.62, 0.06, 0.012, x, 0.86, z);  /* stakes and rails */
      for (const x of [-0.7, 0.7]) for (const y of [0.86, 1.1]) cbox(k, iron, 0.045, 0.07, 2.36, 0.012, x, y, 0);
      const box = (sx, sy, sz, x, y, z, m) => {
        cbox(k, m, sx, sy, sz, 0.025, x, y, z);
        for (const s of [-0.32, 0.32]) cbox(k, iron, 0.06, sy + 0.02, sz + 0.03, 0.01, x + s * sx, y, z);
      };
      box(1.2, 0.5, 0.72, 0, 0.84, -0.72, wood); box(1.2, 0.5, 0.72, 0, 0.84, 0.72, woodB); box(1.1, 0.46, 0.58, 0, 0.82, 0, olive);
      box(1.0, 0.34, 0.95, 0, 1.25, -0.4, olive); box(0.72, 0.32, 0.62, 0.08, 1.24, 0.62, wood);
      for (const s of [-1, 1]) {
        cbox(k, steel, 0.24, 0.2, 0.12, 0.03, s * 0.5, 0.74, -1.28); k.box(glow, 0.18, 0.13, 0.02, s * 0.5, 0.74, -1.35);   /* headlamps */
        k.box(glow, 0.02, 0.05, 2.2, s * 0.765, 0.5, 0);                                   /* a strip down each side */
      }
      k.tubeY(steel, 0.03, 0.04, 0.55, -0.45, 1.45, 0.95, 8);
      k.add(new THREE.SphereGeometry(0.12, 12, 8).translate(-0.45, 1.8, 0.95), glow);      /* its lamp */
      return {};
    }
  };
  if (K && K.register) for (const id in MODELS) K.register('prop:' + id, MODELS[id]);

  /* ------------------------------------------------------------ drawing */
  const CAP = { barrel: 48, crate: 48, jammer: 16, dish: 16, pad: 16, holdpad: 6, cart: 2 };
  const meshes = {};
  const uTime = { value: 0 };
  let fx = null, scene = null, time = 0;

  /* the four icons flat on a crate's lid: [x, z, which] a vertex. Each instance shows its own one (the shader folds the rest away) */
  function lidIcons() {
    const out = [], size = 0.185;
    SHAPES.forEach((polys, which) => {
      for (const poly of polys) {
        const pts = poly.map((q) => new THREE.Vector2(q[0], q[1]));
        for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) {
          let [a, b, c] = f.map((i) => poly[i]);
          if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];     /* face up */
          for (const q of [a, b, c]) out.push([q[0] * size, -q[1] * size, which]);
        }
      }
    });
    return out;
  }

  /* one geometry per model: the kit's lit bake and its lamps together, aGlow says which is which (1 lamp, 2 dial, 3 running light,
     4 to 7 a crate's lid icon) */
  function geometry(id) {
    const model = SS.kit.build('prop:' + id), parts = [];
    model.group.updateMatrixWorld(true);
    model.group.traverse((o) => { if (o.isMesh) parts.push(o); });
    const lid = id === 'crate' ? lidIcons() : [];
    let n = lid.length;
    for (const m of parts) n += m.geometry.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const surf = new Float32Array(n * 4), edge = new Float32Array(n * 3).fill(1e4), glow = new Float32Array(n);
    let o = 0;
    for (const m of parts) {
      const a = m.geometry.attributes, c = a.position.count;
      pos.set(a.position.array.subarray(0, c * 3), o * 3); nor.set(a.normal.array.subarray(0, c * 3), o * 3); col.set(a.color.array.subarray(0, c * 3), o * 3);
      if (a.aSurf) { surf.set(a.aSurf.array.subarray(0, c * 4), o * 4); edge.set(a.aEdge.array.subarray(0, c * 3), o * 3); }
      else for (let i = 0; i < c; i++) {
        const x = pos[(o + i) * 3], z = pos[(o + i) * 3 + 2], rad = Math.hypot(x, z);
        glow[o + i] = id === 'holdpad' && rad > 4.3 ? 2 : (id === 'holdpad' && rad > 1.5 && rad < 3.6) || (id === 'pad' && rad < 0.8) ? 3 : 1;
      }
      o += c;
    }
    for (const q of lid) {
      pos[o * 3] = q[0]; pos[o * 3 + 1] = 0.793; pos[o * 3 + 2] = q[1];
      nor[o * 3 + 1] = 1; col[o * 3] = col[o * 3 + 1] = col[o * 3 + 2] = 1; glow[o++] = 4 + q[2];
    }
    const g = new THREE.BufferGeometry();
    const set = (name, arr, size) => g.setAttribute(name, new THREE.BufferAttribute(arr, size));
    set('position', pos, 3); set('normal', nor, 3); set('color', col, 3); set('aSurf', surf, 4); set('aEdge', edge, 3); set('aGlow', glow, 1);
    return g;
  }

  function material() {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: K.env ? 1 : 0.4, envMap: K.env || null, envMapIntensity: 1 });
    const kitPatch = K.materials.metal.onBeforeCompile;
    m.onBeforeCompile = function propPatch(shader, renderer) {
      kitPatch.call(this, shader, renderer);
      shader.uniforms.uTime = uTime;
      shader.vertexShader = 'attribute float aGlow;\nattribute vec4 iTint;\nattribute float iFill;\nvarying vec4 vTint;\nvarying float vGlow;\nvarying float vFill;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = iTint; vGlow = aGlow; vFill = iFill;\nif (aGlow > 3.5 && abs(aGlow - 4.0 - iFill) > 0.5) transformed = vec3(0.0);');
      shader.fragmentShader = 'uniform float uTime;\nvarying vec4 vTint;\nvarying float vGlow;\nvarying float vFill;\n' +
        shader.fragmentShader.replace('#include <tonemapping_fragment>', `if (vGlow > 0.5) {
  float k = 1.0;
  if (vGlow > 3.5) k = 1.15;
  else if (vGlow > 2.5) k = 0.35 + 0.85 * pow(0.5 + 0.5 * sin(uTime * 7.0 + (length(vObj.xz) > 1.5 ? length(vObj.xz) : vObj.z) * 5.5), 3.0);
  else if (vGlow > 1.5) k = fract(atan(vObj.x, -vObj.z) / 6.28318 + 1.0) <= vFill ? 1.3 : 0.32;
  gl_FragColor.rgb = vColor.rgb * vTint.rgb * k;
} else gl_FragColor.rgb += vec3(vTint.a);
#include <tonemapping_fragment>`);
    };
    return m;
  }

  function instanced(id, mat) {
    const cap = CAP[id], g = geometry(id), mesh = new THREE.InstancedMesh(g, mat, cap);
    const tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4), fill = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
    tint.setUsage(THREE.DynamicDrawUsage); fill.setUsage(THREE.DynamicDrawUsage); mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iTint', tint); g.setAttribute('iFill', fill);
    mesh.count = 0; mesh.frustumCulled = false; mesh.name = 'prop:' + id;
    scene.add(mesh);
    return (meshes[id] = { mesh, tint, fill, cap });
  }

  /* the badges' picture, four cells in a row: a dark plate (alpha) with the icon and a rim in the red channel */
  function iconTexture() {
    const S = 64, cv = document.createElement('canvas');
    cv.width = S * 4; cv.height = S;
    const c = cv.getContext('2d');
    SHAPES.forEach((polys, i) => {
      const x = i * S + S / 2, y = S / 2;
      c.beginPath(); c.arc(x, y, 29, 0, Math.PI * 2);
      c.fillStyle = 'rgba(0,0,0,0.8)'; c.fill();
      c.lineWidth = 3; c.strokeStyle = 'rgb(150,150,150)'; c.stroke();
      c.fillStyle = '#fff';
      for (const poly of polys) {
        c.beginPath();
        for (let j = 0; j < poly.length; j++) c[j ? 'lineTo' : 'moveTo'](x + poly[j][0] * 21, y - poly[j][1] * 21);
        c.closePath(); c.fill();
      }
    });
    const t = new THREE.CanvasTexture(cv);
    const R = SS.world && SS.world.renderer;
    if (R && R.initTexture) R.initTexture(t);                                    /* uploaded now, not at the first crate */
    return t;
  }

  /* all halos, light columns, ground shadows and crate badges in one draw call (premultiplied: light adds, shadow darkens) */
  const FXMAX = 160;
  function makeFx() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (name, size) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(FXMAX * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    const pos = attr('iPos', 3), dim = attr('iDim', 3), col = attr('iCol', 4);
    const fog = scene.fog || { near: 40, far: 200 };
    const mat = new THREE.ShaderMaterial({
      uniforms: { uNear: { value: fog.near }, uFar: { value: fog.far }, uIcons: { value: iconTexture() } },
      vertexShader: `attribute vec3 iPos; attribute vec3 iDim; attribute vec4 iCol; uniform float uNear; uniform float uFar;
varying vec2 vQ; varying vec4 vC; varying float vM;
void main() {
  vQ = position.xy; vM = iDim.z;
  vec3 w = iPos;
  if (iDim.z > 1.5 && iDim.z < 2.5) w += vec3(position.x * iDim.x, 0.0, -position.y * iDim.y);
  else if (iDim.z > 0.5 && iDim.z < 1.5) { vec3 to = cameraPosition - iPos; vec3 side = normalize(vec3(to.z, 0.0, -to.x) + vec3(1e-5, 0.0, 0.0)); w += side * position.x * iDim.x; w.y += (position.y * 0.5 + 0.5) * iDim.y; }
  vec4 mv = viewMatrix * vec4(w, 1.0);
  if (iDim.z < 0.5) mv.xy += position.xy * iDim.xy;
  float f = 1.0 - 0.8 * clamp((-mv.z - uNear) / (uFar - uNear), 0.0, 1.0);
  if (iDim.z > 2.5) {                       /* a badge: keeps a readable size far off, gives way to the lid up close */
    mv.xy += position.xy * clamp(-mv.z * 0.035, 0.2, 0.65);
    f *= smoothstep(2.5, 6.0, -mv.z);
  }
  vC = iCol * f;
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: `uniform sampler2D uIcons; varying vec2 vQ; varying vec4 vC; varying float vM;
void main() {
  if (vM > 2.5) {
    vec4 t = texture2D(uIcons, vec2((floor(vM - 2.5) + 0.5 + vQ.x * 0.5) * 0.25, 0.5 + vQ.y * 0.5));
    gl_FragColor = vec4(vC.rgb * t.r, t.a * vC.a);
    return;
  }
  float k;
  if (vM > 0.5 && vM < 1.5) { float x = 1.0 - abs(vQ.x), y = 0.5 - vQ.y * 0.5; k = x * x * y * sqrt(y); }
  else { k = clamp(1.0 - length(vQ), 0.0, 1.0); if (vM < 1.5) k *= k; else k = smoothstep(0.0, 0.6, k); }
  gl_FragColor = vC * k;
}`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false; mesh.renderOrder = 2; g.instanceCount = 0; scene.add(mesh);
    fx = { g, mesh, pos, dim, col, n: 0 };
  }
  const tc = new THREE.Color();
  /* mode 0 halo, 1 column of light, 2 flat on the ground, 3 to 6 the badge of icon 0 to 3; k = strength, a = how much it darkens what is behind */
  function quad(x, y, z, w, h, mode, hex, k, a) {
    const i = fx.n;
    if (i >= FXMAX) return;
    fx.n++;
    fx.pos.array[i * 3] = x; fx.pos.array[i * 3 + 1] = y; fx.pos.array[i * 3 + 2] = z;
    fx.dim.array[i * 3] = w; fx.dim.array[i * 3 + 1] = h; fx.dim.array[i * 3 + 2] = mode;
    tc.setHex(hex);
    const c = fx.col.array;
    c[i * 4] = tc.r * k; c[i * 4 + 1] = tc.g * k; c[i * 4 + 2] = tc.b * k; c[i * 4 + 3] = a || 0;
  }

  const dummy = new THREE.Object3D();
  function put(set, n, x, y, z, rx, yaw, rz, sx, sy, r, g, b, flash, fill) {
    dummy.position.set(x, y, z); dummy.rotation.set(rx, yaw, rz); dummy.scale.set(sx, sy, sx); dummy.updateMatrix();
    set.mesh.setMatrixAt(n, dummy.matrix);
    const t = set.tint.array;
    t[n * 4] = r; t[n * 4 + 1] = g; t[n * 4 + 2] = b; t[n * 4 + 3] = flash;
    set.fill.array[n] = fill;
  }

  const cnt = { barrel: 0, crate: 0, jammer: 0, dish: 0, pad: 0, holdpad: 0, cart: 0 };
  /* columns of light the stage hangs over a robot that matters (a bounty, an elite): call it every tick, it goes out by itself */
  const beams = [];
  for (let i = 0; i < 4; i++) beams.push({ t: 0, x: 0, y: 0, z: 0, hex: 0 });
  P.beam = function (i, x, y, z, hex) { const b = beams[i]; if (b) { b.t = 0.12; b.x = x; b.y = y; b.z = z; b.hex = hex; } };
  function draw() {
    if (!fx) return;
    for (const id in cnt) cnt[id] = 0;
    fx.n = 0;
    for (const o of P.list) drawOne(o);
    for (const o of P.floor) drawOne(o);
    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      if (b.t <= 0) continue;
      const k = 0.8 + 0.2 * Math.sin(time * 8 + i);
      quad(b.x, b.y, b.z, 0.5, 9, 1, b.hex, 0.75 * k); quad(b.x, 0.05, b.z, 1.7, 1.7, 2, b.hex, 0.55 * k); quad(b.x, b.y + 2.1, b.z, 0.5, 0.5, 0, b.hex, 0.9);
    }
    for (const id in meshes) {
      const s = meshes[id], n = cnt[id];
      s.mesh.count = n;
      if (n) { s.mesh.instanceMatrix.needsUpdate = true; s.tint.needsUpdate = true; s.fill.needsUpdate = true; }
    }
    fx.g.instanceCount = fx.n;
    if (fx.n) { fx.pos.needsUpdate = true; fx.dim.needsUpdate = true; fx.col.needsUpdate = true; }
  }

  function drawOne(o) {
    const d = o.data, id = o.kind, s = meshes[id];
    if (!s || cnt[id] >= s.cap) return;
    const n = cnt[id]++, fl = d.flash > 0 ? d.flash * 1.5 : 0, w = d.wobble > 0 ? Math.sin(d.wobble * 60) * d.wobble * 0.22 : 0;
    if (id === 'barrel') {
      const lit = o.state === 'on', blink = lit ? (Math.sin(d.lit * (22 + d.lit * 60)) > 0 ? 1 : 0.15) : 0;
      const sh = lit ? Math.sin(time * 70) * 0.025 : 0;
      put(s, n, o.x, o.y, o.z, w + sh, d.yaw, sh * 0.7, 1, 1, lit ? 0.3 + blink * 2 : 0.5, lit ? blink * 1.3 : 0.08, lit ? blink * 0.3 : 0.04, fl + (lit ? blink * 0.12 : 0), 0);
      quad(o.x, o.y + 0.015, o.z, 0.68, 0.68, 2, 0x000000, 0, 0.55);
      if (lit) { quad(o.x, o.y + 1.15, o.z, 1.1 + d.lit, 1.1 + d.lit, 0, 0xff8a20, blink * 0.9); quad(o.x, o.y + 0.03, o.z, 1.6, 1.6, 2, 0xff5a10, blink * 0.45); }
    } else if (id === 'crate') {
      tc.setHex(d.col);
      const k = 0.85 + 0.25 * Math.sin(time * 3 + o.x);
      const r = tc.r, g = tc.g, b = tc.b;
      put(s, n, o.x, o.y, o.z, w, d.yaw, w * 0.6, 1, 1, r * k, g * k, b * k, fl, d.icon);
      quad(o.x, o.y + 0.015, o.z, 0.9, 0.75, 2, 0x000000, 0, 0.55);
      quad(o.x, o.y + 0.95, o.z, 0.75, 0.75, 0, d.col, 0.22 * k);
      quad(o.x, o.y + 0.8, o.z, 0.14, 2.6, 1, d.col, 0.45 * k);
      quad(o.x, o.y + 1.5 + 0.04 * Math.sin(time * 2.2 + o.z), o.z, 1, 1, 3 + d.icon, d.col, 1, 1);     /* after the column: in front of it */
    } else if (id === 'jammer') {
      const off = o.state === 'done', k = off ? 0.9 : 0.75 + 0.45 * Math.sin(time * 6), hurt = o.hp < o.data.max * 0.5;
      const flick = !off && hurt && Math.sin(time * 31) + Math.sin(time * 17) > 1.1 ? 0.2 : 1;
      const r = off ? 0.15 : 1.25 * k * flick, g = off ? 1 : 0.14 * k * flick, b = off ? 0.4 : 0.1 * k * flick;
      put(s, n, o.x, o.y, o.z, w * 0.5, d.yaw, w * 0.3, 1, 1, r, g, b, fl, 0);
      const dn = cnt.dish++;
      if (dn < meshes.dish.cap) put(meshes.dish, dn, o.x, o.y + 2.06, o.z, hurt && !off ? Math.sin(time * 9) * 0.08 : 0, d.spin, 0, 1, 1, r, g, b, fl, 0);
      const hex = off ? 0x2cff70 : 0xff2a18;
      quad(o.x, o.y + 0.015, o.z, 0.85, 0.85, 2, 0x000000, 0, 0.5);
      quad(o.x, o.y + 1.54, o.z, 0.85, 0.85, 0, hex, off ? 0.3 : 0.4 * k * flick);
      quad(o.x, o.y + 2.4, o.z, 0.3, off ? 3 : 11, 1, hex, off ? 0.4 : 0.55 + 0.2 * k);
      if (!off) { const p = (time * 0.55 + o.z) % 1; quad(o.x, o.y + 0.04, o.z, 0.6 + p * 3.4, 0.6 + p * 3.4, 2, hex, 0.22 * (1 - p)); }
    } else if (id === 'pad') {
      const off = o.state === 'done', pop = d.pop > 0 ? Math.sin(d.pop / 0.35 * Math.PI) : 0, k = off ? 0.16 : 1 + pop * 1.4;
      put(s, n, o.x, o.y + pop * 0.16, o.z, 0, d.yaw, 0, 1, 1 + pop * 0.6, 0.2 * k, 0.92 * k, k, pop * 0.12, 0);
      if (!off) { quad(o.x, o.y + 0.17, o.z, 1.7, 1.7, 2, 0x1aa8d0, 0.22 + pop * 0.6); quad(o.x, o.y + 0.1, o.z, 0.85, 3.2 + pop * 4, 1, 0x28c8ee, 0.28 + pop * 0.6); }
    } else if (id === 'cart') {
      /* mood: 0 waiting for you (amber), 1 rolling (green), 2 robots in the way (red) */
      const hex = d.mood === 1 ? 0x30ff78 : d.mood === 2 ? 0xff3020 : 0xffaa20, k = d.mood === 1 ? 1.1 : 0.7 + 0.5 * Math.sin(time * (d.mood === 2 ? 12 : 4));
      const jog = d.mood === 1 ? Math.sin(d.roll * 7) * 0.012 : 0;
      tc.setHex(hex);
      put(s, n, o.x, o.y + Math.abs(jog), o.z, jog, d.yaw, jog * 0.7, 1, 1, tc.r * k, tc.g * k, tc.b * k, 0, 0);
      quad(o.x, o.y + 0.02, o.z, 1.9, 1.9, 2, 0x000000, 0, 0.6);
      quad(o.x, o.y + 1.8, o.z, 1.1, 1.1, 0, hex, 0.6 * k); quad(o.x, o.y, o.z, 0.5, 9, 1, hex, 0.45);
      const R = d.near || 9;
      for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8; quad(o.x + Math.sin(a) * R, o.y, o.z + Math.cos(a) * R, 0.1, 0.8, 1, hex, 0.5); }
    } else {
      const sc = o.r / 5, fill = SS.clamp(d.progress !== undefined ? d.progress : d.t / d.time, 0, 1), full = fill >= 1 || o.state === 'done';
      const inside = d.inT > 0, k = inside ? 1.15 : 0.8 + 0.2 * Math.sin(time * 3);
      const bad = !!d.bad && !full, dim = d.dark ? 0.3 : 1;            /* bad: robots stand in it; dark: the other of two circles is lit */
      const r = (full ? 0.2 * k : k) * dim, g = (full ? k : bad ? 0.1 * k : 0.66 * k) * dim, b = (full ? 0.45 * k : bad ? 0.06 * k : 0.12 * k) * dim;
      put(s, n, o.x, o.y, o.z, 0, 0, 0, sc, 1, r, g, b, 0, full ? 1 : fill);
      const hex = full ? 0x30ff78 : bad ? 0xff2818 : 0xffaa20;
      if (d.dark) return;
      quad(o.x, o.y + 0.05, o.z, o.r * 1.25, o.r * 1.25, 2, hex, inside ? 0.16 : 0.07);
      if (fill > 0.01) quad(o.x, o.y + 0.06, o.z, o.r * 1.1 * Math.sqrt(fill), o.r * 1.1 * Math.sqrt(fill), 2, hex, 0.22);   /* the pool of light grows as it fills */
      quad(o.x, o.y, o.z, 0.55, 10, 1, hex, inside ? 0.18 : 0.5);
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; quad(o.x + Math.sin(a) * o.r, o.y, o.z + Math.cos(a) * o.r, 0.12, 1.3 + (inside ? fill : 0), 1, hex, 0.55); }
    }
  }

  P.init = function (sc) {
    if (scene || !sc || !window.THREE || !SS.kit) return;
    scene = sc;
    const W = SS.world;
    if (W && W.renderer && SS.kit.useRenderer) SS.kit.useRenderer(W.renderer);
    const mat = material();
    for (const id in CAP) instanced(id, mat);
    makeFx();
    if (W && W.renderer && W.renderer.compile && W.camera) W.renderer.compile(scene, W.camera);      /* shaders now, not at the first spawn */
  };

  /* ------------------------------------------------------------ sounds of my own (the rest are audio.js's) */
  const A = SS.audio;
  const play = (name, vol) => { if (SS.audio && SS.audio.play) SS.audio.play(name, vol); };
  if (A && A.define) {
    A.define('prop_wood', (v) => { A.tone('triangle', 230, 120, 0.07, 0.3 * v); A.noise(0.05, 0.3 * v, 1300, 600, 1.4, 0); }, 0.05);
    A.define('prop_metal', (v) => { A.metal([311, 523, 874], 0.16, 0.14 * v); A.noise(0.03, 0.22 * v, 3500, 1800, 1.5, 0); }, 0.05);
  }
  if (A && A.defineLoop) A.defineLoop('jammer', (ctx, out) => {
    const gain = ctx.createGain(), lp = ctx.createBiquadFilter(), o = ctx.createOscillator(), o2 = ctx.createOscillator(), lfo = ctx.createOscillator(), depth = ctx.createGain();
    gain.gain.value = 0; lp.type = 'lowpass'; lp.frequency.value = 520;
    o.type = 'sawtooth'; o.frequency.value = 73; o2.type = 'square'; o2.frequency.value = 147.5;
    lfo.frequency.value = 6; depth.gain.value = 260; lfo.connect(depth); depth.connect(lp.frequency);
    o.connect(lp); o2.connect(lp); lp.connect(gain); gain.connect(out); o.start(); o2.start(); lfo.start();
    return { level(v) { gain.gain.setTargetAtTime(v * 0.09, ctx.currentTime, 0.08); }, stop() { o.stop(); o2.stop(); lfo.stop(); gain.disconnect(); } };
  });

  /* ------------------------------------------------------------ the things themselves */
  let auto = 1;
  const guest = () => !!(SS.net && SS.net.active && !SS.net.isHost);

  P.get = function (id) {
    for (const o of P.list) if (o.id === id) return o;
    for (const o of P.floor) if (o.id === id) return o;
    return null;
  };

  const hash = (x, z) => { const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return v - Math.floor(v); };

  const dropKind = (drop) => (typeof drop === 'string' ? drop : Array.isArray(drop) ? dropKind(drop[0]) : drop && drop.kind) || null;

  /* opt.icon, else the drop. A crate with a callback and no drop is the stage's supply: ammunition, armour and, while any gun
     in your hands can still go up a mark, a kit (the best thing in it, so the one on the lid). */
  function iconFor(opt) {
    if (ICONS.indexOf(opt.icon) >= 0) return ICONS.indexOf(opt.icon);
    const kind = dropKind(opt.drop);
    if (kind) return ICON_OF[kind] !== undefined ? ICON_OF[kind] : 1;
    if (opt.drop !== undefined || !opt.onDestroy) return 1;                      /* dropLoot's default: armour */
    const G = SS.game, ws = G && G.ws, top = SS.balance.levels.dmg.length - 1;
    const kit = !ws || !ws.level || G.WEAPONS.some((w, i) => G.wave >= w.unlock && ws.level[i] < top);
    return kit ? 2 : 0;
  }

  P.spawn = function (kind, x, y, z, opt) {
    const def = DEF[kind];
    if (!def) return null;
    opt = opt || {};
    const list = def.solid ? P.list : P.floor;
    let same = 0;
    for (const o of list) if (o.kind === kind) same++;
    if (same >= CAP[kind]) return null;
    const W = SS.world;
    if (y === undefined || y === null) y = W && W.heightAt ? W.heightAt(x, z) : 0;
    const id = opt.id !== undefined ? opt.id : 'p' + auto++;
    const hp = opt.hp || SS.bal('props.' + kind + '.hp', def.hp);
    const drop = opt.drop;
    const icon = kind === 'crate' ? iconFor(opt) : 0;
    const o = {
      id, kind, x, y, z, r: kind === 'holdpad' || kind === 'pad' ? opt.radius || def.r : def.r, hp, state: 'idle', label: opt.label, opt,
      data: {
        max: hp, flash: 0, wobble: 0, lit: 0, pop: 0, cd: 0, spin: Math.random() * 6, t: 0, inT: 0, tick: 0,
        time: opt.time || SS.bal('props.holdpad.time', 30), progress: undefined,
        yaw: opt.yaw !== undefined ? opt.yaw : kind === 'pad' ? (opt.vx || opt.vz ? Math.atan2(-(opt.vx || 0), -(opt.vz || 0)) : 0) : kind === 'barrel' ? hash(x, z) * 6.28 : (hash(x, z) - 0.5) * 0.7,
        icon, col: kind === 'crate' ? DROP_COL[dropKind(drop) || ['rounds', 'health', 'kit', 'overdrive'][icon]] || DROP_COL.health : 0
      }
    };
    list.push(o);
    draw();
    return o;
  };

  P.remove = function (o) {
    let i = P.list.indexOf(o);
    if (i >= 0) P.list.splice(i, 1);
    else if ((i = P.floor.indexOf(o)) >= 0) P.floor.splice(i, 1);
    draw();
  };

  P.clear = function () {
    P.list.length = 0; P.floor.length = 0; auto = 1;
    for (let i = 0; i < beams.length; i++) beams[i].t = 0;
    draw();
  };

  P.setState = function (o, state) { if (o && STATES.indexOf(state) >= 0) o.state = state; };

  function tell(o, what, cb) {
    if (cb) { try { cb(o); } catch (e) { console.error('prop callback failed:', e); } }
    SS.emit('prop', o, what);
  }

  /* ------------------------------------------------------------ shots */
  /* distance along the ray to the body of a prop, or -1 */
  function rayHit(o, ox, oy, oz, dx, dy, dz) {
    const def = DEF[o.kind], y0 = o.y, y1 = o.y + def.h;
    let t0 = 0, t1 = 1e9;
    if (Math.abs(dy) > 1e-8) {
      const a = (y0 - oy) / dy, b = (y1 - oy) / dy;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    } else if (oy < y0 || oy > y1) return -1;
    let px = ox - o.x, pz = oz - o.z;
    if (def.hx) {                                                     /* a turned box */
      const c = Math.cos(o.data.yaw), s = Math.sin(o.data.yaw);
      const lx = px * c - pz * s, lz = px * s + pz * c, ex = dx * c - dz * s, ez = dx * s + dz * c;
      for (let i = 0; i < 2; i++) {
        const p = i ? lz : lx, d = i ? ez : ex, h = i ? def.hz : def.hx;
        if (Math.abs(d) > 1e-8) { const a = (-h - p) / d, b = (h - p) / d; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
        else if (Math.abs(p) > h) return -1;
      }
    } else {
      const a = dx * dx + dz * dz, b = px * dx + pz * dz, c = px * px + pz * pz - def.r * def.r;
      if (a < 1e-9) { if (c > 0) return -1; }
      else {
        const q = b * b - a * c;
        if (q < 0) return -1;
        const sq = Math.sqrt(q);
        t0 = Math.max(t0, (-b - sq) / a); t1 = Math.min(t1, (-b + sq) / a);
      }
    }
    return t0 <= t1 ? t0 : -1;
  }

  P.rayEach = function (ox, oy, oz, dx, dy, dz, maxT, fn) {
    for (let i = P.list.length - 1; i >= 0; i--) {
      const o = P.list[i];
      if (!o || o.state === 'dead') continue;
      const t = rayHit(o, ox, oy, oz, dx, dy, dz);
      if (t >= 0 && t < maxT) fn(o, t);
    }
  };

  function chips(o, x, y, z, big) {
    const F = SS.fx, G = SS.game;
    if (!F) return;
    const e = G.view.eye;
    let nx = x - o.x, nz = z - o.z, l = Math.hypot(nx, nz);
    if (l < 0.08) { nx = e.x - o.x; nz = e.z - o.z; l = Math.hypot(nx, nz) || 1; }
    nx /= l; nz /= l;
    if (o.kind === 'crate') {
      if (F.scrap) F.scrap(x + nx * 0.1, y, z + nz * 0.1, big ? 7 : 3, 0xb57f45, 4, 0.08);
      if (F.puff) F.puff(x + nx * 0.15, y, z + nz * 0.15, 0x8a6a48, 0.15, 0.7, 0.3);
    } else {
      if (F.tink) F.tink(x, y, z, nx, 0.2, nz);
      if (F.sparks) F.sparks(x, y, z, big ? 14 : 7, 0xffc060, 7, 0.3);
      if (F.scrap && big) F.scrap(x, y, z, 3, o.kind === 'barrel' ? 0xa8261a : 0x5d6272, 4, 0.07);
    }
  }

  let passive = false;          /* damage that is not the local player's own hit: no hit marker */

  /* amount of damage from a shot, punch or blast at x/y/z. Returns true when that destroyed it. */
  P.damage = function (o, amount, x, y, z) {
    if (!o || o.state === 'dead' || !DEF[o.kind] || !DEF[o.kind].solid || !(amount > 0)) return false;
    if (x === undefined) { x = o.x; y = o.y + DEF[o.kind].h * 0.6; z = o.z; }
    const d = o.data;
    d.flash = 0.09; d.wobble = o.kind === 'jammer' ? 0.18 : 0.25;
    if (o.kind === 'jammer' && !passive && SS.hud && SS.hud.hitmark) SS.hud.hitmark(amount >= o.hp, false, false);
    chips(o, x, y, z, amount >= 40);
    play(o.kind === 'crate' ? 'prop_wood' : 'prop_metal', 0.9);
    if (o.kind === 'cart') return false;
    if (guest()) { SS.net.send('propDmg', [o.id, Math.round(amount)]); return amount >= o.hp; }
    o.hp -= amount;
    if (o.hp <= 0) { o.hp = 0; destroy(o); return true; }
    if (o.kind === 'barrel' && o.state !== 'on') ignite(o, FUSE);
    return false;
  };

  function ignite(o, fuse) {
    if (o.state !== 'on') { o.state = 'on'; o.data.lit = 0; o.data.fuse = fuse; if (fuse > 0.4) play('barrel_fuse', 1); }
    else o.data.fuse = Math.min(o.data.fuse, o.data.lit + fuse);
  }

  /* an explosion at x/y/z: the props in reach. Barrels go off a moment later each, so a row of them rolls. */
  P.blast = function (x, y, z, radius, dmg) {
    for (let i = P.list.length - 1; i >= 0; i--) {
      const o = P.list[i];
      if (!o || o.state === 'dead') continue;
      const d = Math.max(0, Math.hypot(o.x - x, o.y + DEF[o.kind].h * 0.5 - y, o.z - z) - o.r);
      if (d >= radius) continue;
      const hit = dmg * (1 - 0.6 * d / radius);
      if (o.kind === 'barrel' && !guest()) { o.hp = Math.max(1, o.hp - hit); o.data.flash = 0.09; ignite(o, 0.1 + d * 0.045); }
      else { passive = true; P.damage(o, hit, o.x, o.y + DEF[o.kind].h * 0.6, o.z); passive = false; }
    }
  };

  /* ------------------------------------------------------------ breaking */
  function destroy(o) {
    o.state = 'dead';
    const i = P.list.indexOf(o);
    if (i >= 0) P.list.splice(i, 1);
    wreck(o);
    if (!guest()) {
      if (o.kind === 'barrel') explode(o);
      else if (o.kind === 'crate') dropLoot(o);
    }
    tell(o, 'destroy', o.opt.onDestroy);
    draw();
  }

  /* what is seen and heard (host and guest alike) */
  function wreck(o) {
    const F = SS.fx, p = SS.game.p, near = p ? Math.max(0, 1 - Math.hypot(p.x - o.x, p.z - o.z) / 22) : 0;
    const shake = (v) => { if (SS.player && SS.player.shake && near > 0) SS.player.shake(v * near); };
    if (o.kind === 'barrel') {
      play('barrel', 1); shake(0.55);
      if (F) {
        F.explosion(o.x, o.y + 0.7, o.z, 1.9, 0xff8a2a);
        F.scrap(o.x, o.y + 0.7, o.z, 14, 0xa8261a, 11, 0.2); F.scrap(o.x, o.y + 0.5, o.z, 8, 0x2a2024, 9, 0.24);
        if (F.ring) F.ring(o.x, o.y + 0.1, o.z, 0xffb040, 0.5, P.blastR(), 0.38);
      }
    } else if (o.kind === 'crate') {
      play('crate', 1);
      if (F) {
        F.scrap(o.x, o.y + 0.45, o.z, 14, 0xb57f45, 6, 0.17); F.scrap(o.x, o.y + 0.5, o.z, 8, 0x825628, 5, 0.22); F.scrap(o.x, o.y + 0.6, o.z, 6, 0x56644a, 6, 0.14);
        if (F.puff) F.puff(o.x, o.y + 0.45, o.z, 0x9a7a58, 0.5, 2.2, 0.45);
        if (F.sparks) F.sparks(o.x, o.y + 0.75, o.z, 12, o.data.col, 6, 0.5);
        if (F.flash) F.flash(o.x, o.y + 1, o.z, o.data.col, 1.6, 0.2);
      }
    } else if (o.kind === 'jammer') {
      play('explode', 0.9); play('breaker', 0.8); shake(0.45);
      if (F) {
        F.explosion(o.x, o.y + 1.55, o.z, 1.3, 0xff4a30);
        F.scrap(o.x, o.y + 1.2, o.z, 18, 0x3a3e4c, 9, 0.2); F.scrap(o.x, o.y + 2, o.z, 8, 0xb9bcc4, 10, 0.24); F.scrap(o.x, o.y + 0.9, o.z, 6, 0xc07038, 6, 0.13);
        if (F.sparks) F.sparks(o.x, o.y + 1.6, o.z, 30, 0x9fefff, 11, 0.7);
        if (F.ring) F.ring(o.x, o.y + 0.1, o.z, 0x9fefff, 0.4, 7, 0.5);
      }
    }
  }

  P.blastR = () => SS.bal('props.barrel.radius', 5);

  function explode(o) {
    const W = SS.world, B = SS.bots, G = SS.game, p = G.p;
    const x = o.x, y = o.y + 0.7, z = o.z, R = P.blastR(), dmg = SS.bal('props.barrel.dmg', 150);
    const seen = (tx, ty, tz) => !W || !W.los || W.los(x, y + 0.5, z, tx, ty, tz);
    if (B && B.list) {
      let kill = false;
      for (let i = B.list.length - 1; i >= 0; i--) {
        const b = B.list[i];
        if (!b || b.dead || b.spawnT > 0.5) continue;
        const by = b.fly ? b.y : b.def.mid, d = Math.max(0, Math.hypot(b.x - x, by - y, b.z - z) - b.r);
        if (d >= R || !seen(b.x, by, b.z)) continue;
        if (B.damage(b, dmg * (1 - 0.55 * d / R), b.x, by, b.z, false, SS.bal('props.barrel.pen', 2))) kill = true;
        else if (B.stagger) { const l = Math.hypot(b.x - x, b.z - z) || 1; B.stagger(b, 0.5, (b.x - x) / l, (b.z - z) / l); }
      }
      if (kill && SS.hud && SS.hud.hitmark) SS.hud.hitmark(true);
    }
    /* careless players: 30 next to it, little at the edge */
    const reach = SS.bal('props.barrel.playerRadius', 4.5), hurt = SS.bal('props.barrel.playerDmg', 30);
    if (p && SS.player && SS.player.hurt) {
      const d = Math.hypot(p.x - x, p.y + 0.9 - y, p.z - z);
      if (d < reach && seen(p.x, p.y + 1.2, p.z)) SS.player.hurt(hurt * (1 - 0.65 * d / reach), x, z, 9);
    }
    if (SS.net && SS.net.active && SS.net.sendTo) for (const m of SS.net.mates) {
      const d = Math.hypot(m.x - x, m.y + 0.9 - y, m.z - z);
      if (d < reach) SS.net.sendTo(m.id, 'hurt', [Math.round(hurt * (1 - 0.65 * d / reach)), x, z, 9]);
    }
    P.blast(x, y, z, R, dmg);
  }

  function dropLoot(o) {
    const PK = SS.pickups;
    let drop = o.opt.drop;
    if (drop === undefined && !o.opt.onDestroy) drop = 'health';
    if (typeof drop === 'function') { try { drop(o); } catch (e) { console.error('prop drop failed:', e); } return; }
    const list = Array.isArray(drop) ? drop : drop ? [drop] : [];
    for (let i = 0; i < list.length; i++) {
      let kind = typeof list[i] === 'string' ? list[i] : list[i].kind;
      if (!PK || !PK.spawn) return;
      if (PK.KINDS && !PK.KINDS[kind]) kind = 'health';
      PK.spawn(kind, o.x + (i ? Math.cos(i * 2.4) * 0.8 : 0), o.z + (i ? Math.sin(i * 2.4) * 0.8 : 0));
    }
  }

  /* ------------------------------------------------------------ one tick */
  function launch(o, p) {
    const v = o.opt;
    p.vy = v.vy !== undefined ? v.vy : 17;
    if (v.vx !== undefined) p.vx = v.vx;
    if (v.vz !== undefined) p.vz = v.vz;
    p.grounded = false; p.airJumps = 0; p.coyote = 0; p.sliding = false;
    o.data.pop = 0.35; o.data.cd = 0.5;
    play('pad', 1);
    const F = SS.fx;
    if (F && F.ring) { F.ring(o.x, o.y + 0.2, o.z, 0x39e6ff, 0.5, 2.6, 0.35); if (F.sparks) F.sparks(o.x, o.y + 0.3, o.z, 14, 0x9fefff, 7, 0.45); }
    tell(o, 'launch', o.opt.onUse);
  }

  /* Bodies are solid to the local player: pushed out sideways, keeping the speed along the surface; a jump clears them.
     The push is rate-limited, so coming down on top of one slides off it over a few frames instead of snapping the view. */
  function bump(o, p, dt) {
    if (p.mantling || p.y > o.y + DEF[o.kind].top - 0.18 || p.y + 1.6 < o.y) return;
    const dx = p.x - o.x, dz = p.z - o.z, min = o.r - 0.05 + (p.r || 0.45) * 0.8, d2 = dx * dx + dz * dz;
    if (d2 >= min * min) return;
    const d = Math.sqrt(d2), nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0, into = p.vx * nx + p.vz * nz;
    const push = Math.min(min - d, 14 * dt);
    p.x += nx * push; p.z += nz * push;
    if (into < 0) { p.vx -= nx * into; p.vz -= nz * into; }
    if (SS.world && SS.world.resolveCircle) SS.world.resolveCircle(p, p.r, p.y + 0.6);
  }

  /* The top of the highest body under the point (x, z) when y is no more than 0.5 above that top (or anywhere below it), else
     -Infinity. The caller decides what is within stepping reach, as it does with W.heightAt. No allocation. */
  P.groundAt = function (x, z, y) {
    let g = -Infinity;
    for (let i = 0; i < P.list.length; i++) {
      const o = P.list[i], def = DEF[o.kind], dx = x - o.x, dz = z - o.z;
      if (dx * dx + dz * dz > def.foot * def.foot) continue;
      const top = o.y + def.top;
      if (top <= g || y > top + 0.5 || o.state === 'dead') continue;
      if (def.hx) {                                                   /* the crate is a turned box */
        const c = Math.cos(o.data.yaw), s = Math.sin(o.data.yaw);
        if (Math.abs(dx * c - dz * s) > def.hx || Math.abs(dx * s + dz * c) > def.hz) continue;
      }
      g = top;
    }
    return g;
  };

  /* for robots and anything else with a position: pos { x, z } is pushed out of every body; true when it was touching one */
  P.resolve = function (pos, rad) {
    let hit = false;
    for (let i = 0; i < P.list.length; i++) {
      const o = P.list[i], dx = pos.x - o.x, dz = pos.z - o.z, min = o.r + rad, d2 = dx * dx + dz * dz;
      if (d2 >= min * min || d2 < 1e-8) continue;
      const d = Math.sqrt(d2);
      pos.x += dx / d * (min - d); pos.z += dz / d * (min - d); hit = true;
    }
    return hit;
  };

  P.update = function (dt) {
    time += dt; uTime.value = time % 1000;
    const G = SS.game, p = G.p, live = p && p.alive !== false && G.mode === 'play', F = SS.fx;
    let hum = 0;
    for (let i = 0; i < beams.length; i++) if (beams[i].t > 0) beams[i].t -= dt;
    for (let i = P.list.length - 1; i >= 0; i--) {
      const o = P.list[i];
      if (!o) continue;
      const d = o.data;
      if (d.flash > 0) d.flash -= dt;
      if (d.wobble > 0) d.wobble -= dt;
      if (o.kind === 'barrel' && o.state === 'on') {
        d.lit += dt;
        d.tick -= dt;
        if (d.tick <= 0 && F && F.sparks) { d.tick = 0.06; F.sparks(o.x, o.y + 1.2, o.z, 3, 0xffd060, 3.5, 0.3); }
        if (d.lit >= d.fuse && !guest()) { destroy(o); continue; }
      } else if (o.kind === 'jammer' && o.state !== 'done') {
        d.spin += dt * (o.hp < d.max * 0.5 ? 1.1 : 2.4);
        if (p) hum = Math.max(hum, 1 - Math.hypot(p.x - o.x, p.z - o.z) / 24);
        if (o.hp < d.max * 0.5 && (d.tick -= dt) <= 0) {
          d.tick = 0.22 + Math.random() * 0.3;
          if (F && F.sparks) F.sparks(o.x + (Math.random() - 0.5) * 0.4, o.y + 1.5, o.z + (Math.random() - 0.5) * 0.4, 6, 0x9fefff, 4, 0.35);
          if (F && F.smoke) F.smoke(o.x, o.y + 1.85, o.z, 0.35, 0.9);
        }
      }
      if (live) bump(o, p, dt);
    }
    for (let i = P.floor.length - 1; i >= 0; i--) {
      const o = P.floor[i];
      if (!o) continue;
      const d = o.data;
      if (d.pop > 0) d.pop -= dt;
      if (d.cd > 0) d.cd -= dt;
      if (d.inT > 0) d.inT -= dt;
      if (!live || o.state === 'done') continue;
      const h = Math.hypot(p.x - o.x, p.z - o.z), up = p.y - o.y;
      if (o.kind === 'pad') {
        if (d.cd <= 0 && h < o.r && up > -0.4 && up < 0.55 && p.vy < 3 && !p.mantling) launch(o, p);
      } else if (h < o.r && up > -0.6 && up < 2.5) {
        if (d.inT <= 0) play('objective', 0.5);
        d.inT = 0.15; d.t += dt;
        tell(o, 'enter', o.opt.onEnter);
      }
    }
    if (hum > 0 && SS.audio && SS.audio.loop) SS.audio.loop('jammer', Math.min(1, hum * 1.3));
    draw();
  };

  /* ------------------------------------------------------------ co-op */
  const r2 = (v) => Math.round(v * 100) / 100;
  P.snapshot = function () {
    const out = [];
    /* 8th entry, only where a guest cannot guess it: a crate's light, a pad's throw, a hold circle's size and dial */
    const add = (o) => {
      const s = [o.id, KINDS.indexOf(o.kind), r2(o.x), r2(o.y), r2(o.z), STATES.indexOf(o.state), Math.round(o.hp)], v = o.opt, d = o.data;
      if (o.kind === 'crate') s.push(d.col, d.icon);
      else if (o.kind === 'pad' && (v.vx || v.vy !== undefined || v.vz)) s.push([v.vx || 0, v.vy !== undefined ? v.vy : 17, v.vz || 0]);
      else if (o.kind === 'holdpad') s.push([o.r, r2(SS.clamp(d.progress !== undefined ? d.progress : d.t / d.time, 0, 1))]);
      out.push(s);
    };
    P.list.forEach(add); P.floor.forEach(add);
    return out;
  };

  const seenIds = new Set();
  P.mirror = function (snap, dt) {
    if (!snap) return;
    seenIds.clear();
    for (let i = 0; i < snap.length; i++) {
      const s = snap[i];
      seenIds.add(s[0]);
      let o = P.get(s[0]);
      if (!o) {
        const kind = KINDS[s[1]], e = s[7], opt = { id: s[0] };
        if (kind === 'pad' && e) { opt.vx = e[0] || undefined; opt.vy = e[1]; opt.vz = e[2] || undefined; }
        if (kind === 'holdpad' && e) opt.radius = e[0];
        o = P.spawn(kind, s[2], s[3], s[4], opt);
      }
      if (!o) continue;
      o.x = s[2]; o.y = s[3]; o.z = s[4];
      if (o.kind === 'crate' && s[7]) { o.data.col = s[7]; o.data.icon = s[8] || 0; } else if (o.kind === 'holdpad' && s[7]) o.data.progress = s[7][1];
      const state = STATES[s[5]];
      if (state === 'on' && o.state !== 'on' && o.kind === 'barrel') { o.data.lit = 0; play('barrel_fuse', 1); }
      o.state = state;
      if (s[6] < o.hp) { o.data.flash = 0.09; o.data.wobble = 0.2; }
      o.hp = s[6];
    }
    for (let i = P.list.length - 1; i >= 0; i--) {                    /* gone on the host: it broke */
      const o = P.list[i];
      if (seenIds.has(o.id)) continue;
      P.list.splice(i, 1); o.state = 'dead'; wreck(o); tell(o, 'destroy', o.opt.onDestroy);
    }
    for (let i = P.floor.length - 1; i >= 0; i--) if (!seenIds.has(P.floor[i].id)) P.floor.splice(i, 1);
  };

  P.remote = function (kind, data, mate) {
    const o = data && P.get(data[0]);
    if (!o) return;
    if (kind === 'propDmg') { passive = true; P.damage(o, Math.max(0, +data[1] || 0)); passive = false; }
    else if (kind === 'propUse') tell(o, 'use', o.opt.onUse);
  };
})();
