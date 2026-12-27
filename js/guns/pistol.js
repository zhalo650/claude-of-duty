'use strict';
/* The Rivet Pistol: an original full-size service pistol. Built from side profiles and cross-sections.
   Below, f = distance forward (-Z), y = up; the origin is the top of the grip. */
SS.kit.register('pistol', function (k, K) {
  const slideM = K.metal(0x363c4e), frameM = K.matte(0x1d2029), panelM = K.matte(0x121319), steel = K.metal(0x626a7e),
    wear = K.metal(0x697087), bright = K.metal(0x7d828f), dark = K.metal(0x20232e), black = K.matte(0x050608),
    brass = K.metal(0xd9a441), hazard = K.matte(0xffc21a), dot = K.glow(0x7dffd0);
  const BORE = 0.034;

  /* side outline with optional holes. A point is [f, y], or [cf, cy, f, y] for a curve through a control point. */
  function path(p, pts) {
    pts.forEach((q, i) => (i === 0 ? p.moveTo(q[0], q[1]) : q.length === 4 ? p.quadraticCurveTo(q[0], q[1], q[2], q[3]) : p.lineTo(q[0], q[1])));
    return p;
  }
  function side(kit, paint, pts, width, bevel, holes, x, oy, oz) {
    const s = path(new THREE.Shape(), pts);
    (holes || []).forEach((h) => s.holes.push(path(new THREE.Path(), h)));
    const b = bevel || 0, depth = width - 2 * b;
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 7 });
    g.translate(0, 0, -depth / 2); g.rotateY(Math.PI / 2); g.translate(x || 0, -(oy || 0), oz || 0);
    kit.add(g, paint);
  }
  /* (oy, oz: the y and f of a moving part's pivot) */
  /* cross-section [x, y] extruded along the barrel from f0 to f1 */
  function prism(kit, paint, pts, f0, f1, oy, bevel, hole) {
    const s = path(new THREE.Shape(), pts);
    if (hole) { const h = new THREE.Path(); h.absarc(hole[0], hole[1], hole[2], 0, Math.PI * 2, true); s.holes.push(h); }
    const b = bevel || 0, depth = f1 - f0 - 2 * b;
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 16 });
    g.translate(0, -(oy || 0), -(f1 - b));
    kit.add(g, paint);
  }
  /* a pin or screw head lying across the gun */
  function pin(kit, x, y, f, r, paint, slot) {
    const s = Math.sign(x);
    kit.tubeX(paint || steel, r, r, 0.0016, x, y, -f, 14);
    kit.tubeX(dark, r * 0.55, r * 0.55, 0.0004, x + s * 0.0009, y, -f, 10);
    if (slot) kit.box(black, 0.0003, r * 0.3, r * 1.3, x + s * 0.0012, y, -f, 0.6, 0, 0);
  }

  /* ---------- frame ---------- */
  /* dust cover, locking block and beavertail tang */
  side(k, frameM, [[-0.052, 0.008], [-0.046, 0.0165], [-0.034, 0.0185], [-0.03, 0.0218], [0.133, 0.0218], [0.137, 0.017], [0.134, 0.0045],
    [0.076, 0.0035], [0.07, 0.001], [0.026, 0.001], [0.0, -0.002], [-0.022, -0.004], [-0.031, 0.006, -0.052, 0.008]], 0.027, 0.0022);
  /* grip: curved backstrap, finger-grooved front strap */
  side(k, frameM, [[-0.026, 0.008], [0.028, 0.006], [0.0265, -0.012], [0.019, -0.019, 0.0225, -0.027], [0.0245, -0.034, 0.0185, -0.042],
    [0.0205, -0.05, 0.0145, -0.058], [0.0155, -0.064, 0.0105, -0.07], [0.011, -0.0765], [-0.047, -0.0765], [-0.0475, -0.069],
    [-0.031, -0.04, -0.03, -0.022], [-0.026, -0.008, -0.034, 0.002]], 0.029, 0.0045);
  /* magazine well lip */
  side(k, dark, [[-0.048, -0.0715], [0.0125, -0.0715], [0.0112, -0.0768], [-0.048, -0.0768]], 0.0305, 0.0012);
  /* trigger guard with a squared, hooked front */
  /* (the bevel stays well under half the thinnest run of the bow, or the two sides cross and light wrong) */
  side(k, frameM, [[0.022, 0.004], [0.08, 0.004], [0.0768, -0.006], [0.0748, -0.022, 0.065, -0.0258], [0.034, -0.0258], [0.022, -0.023, 0.02, -0.014]], 0.012, 0.0014,
    [[[0.028, 0.001], [0.0704, 0.001], [0.0696, -0.012], [0.068, -0.0208, 0.06, -0.021], [0.034, -0.021], [0.0275, -0.019, 0.0272, -0.012]]]);
  for (let i = 0; i < 4; i++) k.box(dark, 0.0085, 0.001, 0.001, 0, -0.006 - i * 0.0033, -(0.0763 - i * 0.0005), -0.15, 0, 0);
  /* accessory rail */
  side(k, dark, [[0.079, 0.005], [0.132, 0.005], [0.132, 0.001], [0.079, 0.001]], 0.018, 0.0006);
  for (let i = 0; i < 5; i++) side(k, frameM, [[0.083 + i * 0.01, 0.002], [0.089 + i * 0.01, 0.002], [0.089 + i * 0.01, -0.0022], [0.083 + i * 0.01, -0.0022]], 0.023, 0.0009);
  for (const s of [-1, 1]) {
    k.box(dark, 0.0006, 0.0022, 0.05, s * 0.0136, 0.0085, -0.106);
    /* grip panel with raised checkering, a border and two rivets */
    side(k, panelM, [[-0.022, -0.008], [0.017, -0.011], [0.009, -0.038, 0.012, -0.043], [0.002, -0.066], [-0.036, -0.066], [-0.025, -0.04, -0.022, -0.008]], 0.0016, 0.0005, null, s * 0.0147);
    for (let r = 0; r < 11; r++) {
      const y = -0.0145 - r * 0.0046, lean = (y + 0.012) * 0.3;
      for (let c = 0; c < 7; c++) {
        const f = -0.0175 + c * 0.0049 + (r & 1) * 0.0024 + lean;
        if ((r < 2 && c > 4) || (r > 8 && c < 1)) continue;
        const g = new THREE.ConeGeometry(0.0024, 0.0012, 4, 1, true); g.rotateZ(-s * Math.PI / 2);      /* (open: its base lies on the panel) */
        g.translate(s * 0.0159, y, -f);
        k.add(g, frameM);
      }
    }
    pin(k, s * 0.0158, -0.0095, -0.014, 0.0028, steel, true);
    pin(k, s * 0.0158, -0.0605, -0.022, 0.0028, steel, true);
    pin(k, s * 0.0138, 0.0135, 0.061, 0.0034, steel, s > 0);  /* takedown pin */
    pin(k, s * 0.0137, 0.0085, 0.043, 0.0018);
    pin(k, s * 0.0137, 0.01, -0.035, 0.0022);
  }
  k.box(steel, 0.0014, 0.0028, 0.011, -0.0142, 0.0135, -0.064);                    /* takedown lever */
  k.box(wear, 0.0016, 0.0036, 0.002, -0.0146, 0.0135, -0.0695);
  /* magazine release */
  k.tubeX(dark, 0.0058, 0.0058, 0.0016, -0.0148, -0.0055, -0.021, 18);
  k.tubeX(steel, 0.0044, 0.0044, 0.003, -0.016, -0.0055, -0.021, 16);
  for (let i = -1; i <= 1; i++) k.box(dark, 0.0004, 0.0062, 0.0007, -0.0176, -0.0055, -0.021 + i * 0.0022);
  /* ribs that follow the curves of the front strap and backstrap, and the face of the trigger guard */
  function ribs(p0, c, p1, n) {
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, u = 1 - t;
      const f = u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], y = u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1];
      const df = u * (c[0] - p0[0]) + t * (p1[0] - c[0]), dy = u * (c[1] - p0[1]) + t * (p1[1] - c[1]);
      k.box(panelM, 0.019, 0.0017, 0.0015, 0, y, -f, Math.atan2(-df, dy), 0, 0);
    }
  }
  ribs([0.0265, -0.012], [0.019, -0.019], [0.0225, -0.027], 3);
  ribs([0.0225, -0.027], [0.0245, -0.034], [0.0185, -0.042], 3);
  ribs([0.0185, -0.042], [0.0205, -0.05], [0.0145, -0.058], 3);
  ribs([0.0145, -0.058], [0.0155, -0.064], [0.0105, -0.07], 2);
  ribs([-0.0475, -0.069], [-0.031, -0.04], [-0.03, -0.022], 11);
  ribs([-0.03, -0.022], [-0.026, -0.008], [-0.034, 0.002], 4);
  /* slide rails, recoil spring and guide rod: what shows when the slide is back */
  for (const s of [-1, 1]) k.box(steel, 0.0026, 0.0014, 0.15, s * 0.0074, 0.0224, -0.045);
  k.tube(dark, 0.0034, 0.0034, 0.075, 0, 0.0246, -0.096, 12);
  for (let i = 0; i < 15; i++) k.ring(steel, 0.0036, 0.0007, 0, 0.0246, -0.063 - i * 0.005, 'z', 12);
  /* barrel: hood and chamber block, round tube, threaded muzzle and a dark bore */
  prism(k, bright, [[-0.0082, 0.027], [0.0082, 0.027], [0.0082, 0.0424], [0.0052, 0.0462], [-0.0052, 0.0462], [-0.0082, 0.0424]], 0.0185, 0.06, 0, 0.0006);
  k.box(dark, 0.0105, 0.0004, 0.001, 0, 0.0462, -0.034);
  k.tube(black, 0.0047, 0.0047, 0.0006, 0, BORE, -0.0183, 14);
  k.ring(brass, 0.0043, 0.0009, 0, BORE, -0.0182, 'z', 16);
  k.lathe(bright, [[0.0071, 0.058], [0.0071, 0.1405], [0.0058, 0.1415], [0.0058, 0.144], [0.0066, 0.1445], [0.0066, 0.158], [0.0058, 0.159], [0.0045, 0.1585]], 0, BORE, 0, 20);
  k.lathe(black, [[0.0045, 0.1585], [0.0042, 0.143], [0.0001, 0.143]], 0, BORE, 0, 20);
  for (let i = 0; i < 4; i++) k.ring(steel, 0.0067, 0.0006, 0, BORE, -(0.1465 + i * 0.0027), 'z', 20);

  /* ---------- slide ---------- */
  const slide = k.part('slide', 0, BORE, 0);
  const U = [[-0.014, 0.0222], [-0.0098, 0.0222], [-0.009, 0.023], [-0.009, 0.04], [-0.0055, 0.047], [0.0055, 0.047], [0.009, 0.04], [0.009, 0.023], [0.0098, 0.0222],
    [0.014, 0.0222], [0.014, 0.043], [0.0092, 0.0502], [-0.0092, 0.0502], [-0.014, 0.043]];
  const FULL = [[-0.014, 0.0222], [0.014, 0.0222], [0.014, 0.043], [0.0092, 0.0502], [-0.0092, 0.0502], [-0.014, 0.043]];
  prism(slide, slideM, FULL, -0.041, -0.033, BORE, 0.0008);                          /* rear plate */
  prism(slide, slideM, U, -0.033, 0.0185, BORE);
  prism(slide, slideM, [[-0.014, 0.0222], [-0.009, 0.0222], [-0.009, 0.04], [-0.0055, 0.047], [-0.001, 0.047], [-0.001, 0.0502], [-0.0092, 0.0502], [-0.014, 0.043]], 0.0185, 0.0605, BORE);
  prism(slide, slideM, [[0.009, 0.0222], [0.014, 0.0222], [0.014, 0.0295], [0.009, 0.0295]], 0.0185, 0.0605, BORE);
  prism(slide, slideM, U, 0.0605, 0.133, BORE);
  prism(slide, slideM, FULL, 0.133, 0.141, BORE, 0.0012, [0, BORE, 0.0074]);        /* muzzle end of the slide */
  slide.tube(black, 0.0032, 0.0032, 0.0012, 0, 0.0258 - BORE, -0.141, 12);
  slide.ring(wear, 0.0034, 0.0006, 0, 0.0258 - BORE, -0.1412, 'z', 14);
  /* breech face and extractor */
  slide.box(dark, 0.0178, 0.017, 0.05, 0, 0.036 - BORE, 0.007);
  slide.box(steel, 0.0016, 0.0045, 0.022, 0.0143, 0.0345 - BORE, -0.006);
  slide.box(black, 0.0006, 0.0052, 0.0008, 0.0151, 0.0345 - BORE, -0.0155);
  /* worn edges that catch the light */
  for (const s of [-1, 1]) {
    for (const e of [[0.014, 0.043], [0.0092, 0.0502]]) {
      const runs = (s > 0) ? [[-0.0405, 0.0185], [0.0605, 0.1405]] : [[-0.0405, 0.1405]];
      for (const r of runs) slide.box(wear, 0.0007, 0.0007, r[1] - r[0], s * (e[0] - 0.0001), e[1] - 0.0001 - BORE, -(r[0] + r[1]) / 2, 0, 0, Math.PI / 4);
    }
    /* front and rear serrations: dark cuts with steel ridges */
    for (const set of [[-0.03, 8], [0.104, 6]]) {
      for (let i = 0; i < set[1]; i++) {
        const f = set[0] + i * 0.0038;
        slide.box(black, 0.0004, 0.019, 0.0018, s * 0.01415, 0.0327 - BORE, -(f + 0.0018), 0.24, 0, 0);
        slide.box(steel, 0.0009, 0.019, 0.0013, s * 0.0143, 0.0327 - BORE, -f, 0.24, 0, 0);
      }
    }
    slide.box(black, 0.0004, 0.0016, 0.062, s * 0.01415, 0.0253 - BORE, -0.062);
  }
  /* port edges */
  slide.box(wear, 0.0008, 0.0008, 0.042, 0.0139, 0.0295 - BORE, -0.0395);
  slide.box(wear, 0.0008, 0.0008, 0.042, -0.001, 0.0501 - BORE, -0.0395);
  /* plain stamp block, a hazard tick and the catch notch */
  slide.box(dark, 0.0004, 0.0062, 0.03, -0.0142, 0.0365 - BORE, -0.079);
  for (let i = 0; i < 7; i++) slide.box(steel, 0.0003, 0.0016, 0.0022, -0.0145, 0.0372 - BORE, -(0.068 + i * 0.0036));
  slide.box(hazard, 0.0005, 0.0062, 0.0026, -0.0143, 0.0365 - BORE, -0.056);
  slide.box(black, 0.0005, 0.0032, 0.005, -0.0142, 0.0242 - BORE, -0.006);
  /* firing pin plate and pin */
  slide.box(dark, 0.012, 0.016, 0.0008, 0, 0.035 - BORE, 0.0414);
  slide.tube(steel, 0.0022, 0.0022, 0.0006, 0, 0, 0.042, 12);
  /* top rib */
  for (let i = -1; i <= 1; i++) slide.box(dark, 0.0012, 0.0005, 0.038, i * 0.003, 0.0503 - BORE, -0.089);
  /* front sight: ramped post with a glow dot */
  side(slide, dark, [[0.1236, 0.0498], [0.135, 0.0498], [0.131, 0.066], [0.1238, 0.066]], 0.004, 0.0005, null, 0, BORE);
  slide.tube(dot, 0.0018, 0.0018, 0.0005, 0, 0.0598 - BORE, -0.1234, 12);
  /* rear sight: dovetail base, two blades and a notch */
  prism(slide, dark, [[-0.0122, 0.0495], [0.0122, 0.0495], [0.0108, 0.0536], [-0.0108, 0.0536]], -0.0365, -0.0215, BORE, 0.0005);
  for (const s of [-1, 1]) {
    prism(slide, dark, [[s * 0.0027, 0.0532], [s * 0.0103, 0.0532], [s * 0.0088, 0.066], [s * 0.0027, 0.066]], -0.0355, -0.028, BORE, 0.0004);
    slide.tube(dot, 0.0016, 0.0016, 0.0005, s * 0.0058, 0.0643 - BORE, 0.0358, 12);
  }

  /* ---------- magazine ---------- */
  /* (`magrise` and `magswing` have nothing of their own: they carry the magazine, so that a fresh one comes up from below and is
     held tilted beside the gun before it swings under the well, and does not only slide along the line of the grip) */
  const rise = k.part('magrise', 0, -0.04, 0.015), swing = rise.part('magswing', 0, 0, 0), mag = swing.part('mag', 0, 0, 0);
  const my = -0.04, mf = -0.015;
  side(mag, steel, [[-0.021, -0.002], [0.016, -0.004], [0.001, -0.0765], [-0.041, -0.0765]], 0.021, 0.0016, null, 0, my, mf);
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) mag.tubeX(black, 0.0017, 0.0017, 0.0004, s * 0.0106, -0.018 - i * 0.011 - my, -0.012 + i * 0.0032, 10);
  side(mag, frameM, [[-0.05, -0.0768], [0.0135, -0.0768], [0.0165, -0.0805], [0.0125, -0.0852], [-0.047, -0.0852], [-0.0505, -0.081]], 0.032, 0.0022, null, 0, my, mf);
  side(mag, hazard, [[-0.04, -0.0797], [0.004, -0.0797], [0.003, -0.0818], [-0.0405, -0.0818]], 0.0326, 0, null, 0, my, mf);
  /* feed lips and the top round */
  for (const s of [-1, 1]) mag.box(dark, 0.0022, 0.003, 0.03, s * 0.0078, -0.001 - my, 0.0025 - 0.015);
  mag.tube(brass, 0.0049, 0.0049, 0.022, 0, -0.0012 - my, 0.004 - 0.015, 14);
  mag.lathe(K.metal(0xc7703a), [[0.0046, 0], [0.0042, 0.004], [0.0026, 0.0075], [0.0001, 0.009]], 0, -0.0012 - my, -0.007 - 0.015, 14);

  /* ---------- slide catch lever (left) ---------- */
  const cy = 0.0165, cf = 0.038;
  const cat = k.part('catch', -0.0152, cy, -cf);
  side(cat, steel, [[-0.008, 0.0185], [0.006, 0.019], [0.012, 0.0155], [0.04, 0.0185], [0.043, 0.0165, 0.04, 0.0138], [0.01, 0.0118], [-0.008, 0.0135]], 0.0022, 0.0005, null, 0, cy, cf);
  side(cat, wear, [[-0.0085, 0.019], [0.0045, 0.0195], [0.0045, 0.0165], [-0.0085, 0.016]], 0.0038, 0.0007, null, -0.0007, cy, cf);
  for (let i = 0; i < 4; i++) cat.box(dark, 0.0005, 0.0028, 0.0009, -0.0027, 0.0178 - cy, -(-0.0065 + i * 0.0029 - cf));
  cat.box(wear, 0.0016, 0.004, 0.004, 0.0004, 0.0198 - cy, -(0.008 - cf));
  pin(cat, -0.0016, 0, 0, 0.0021, wear);

  /* ---------- external hammer ---------- */
  const hy = 0.0125, hf = -0.042;
  const ham = k.part('hammer', 0, hy, -hf);
  side(ham, steel, [[-0.0385, 0.011], [-0.0415, 0.02], [-0.0418, 0.033], [-0.046, 0.036], [-0.0535, 0.0375], [-0.054, 0.0335], [-0.0475, 0.0295], [-0.047, 0.014], [-0.044, 0.008]], 0.0072, 0.001,
    [[[-0.043, 0.0245], [-0.043, 0.0295], [-0.0458, 0.0295], [-0.0458, 0.0245]]], 0, hy, hf);
  for (let i = 0; i < 4; i++) ham.box(dark, 0.0064, 0.0007, 0.0011, 0, 0.0371 - i * 0.0003 - hy, -(-0.0525 + i * 0.0022 - hf));
  for (const s of [-1, 1]) pin(ham, s * 0.0039, 0, 0, 0.0022, wear);

  /* ---------- trigger ---------- */
  const ty = 0.008, tf = 0.046;
  const trig = k.part('trigger', 0, ty, -tf);
  side(trig, steel, [[0.043, 0.009], [0.052, 0.009], [0.049, 0.002], [0.0445, -0.007, 0.049, -0.015], [0.0455, -0.0168], [0.0385, -0.0075, 0.043, 0.002]], 0.0068, 0.0012, null, 0, ty, tf);
  side(trig, dark, [[0.046, -0.001], [0.0445, -0.0065, 0.046, -0.012], [0.0445, -0.012], [0.0425, -0.0065, 0.0448, -0.001]], 0.0022, 0, null, 0, ty, tf);

  return {
    anchors: {
      muzzle: [0, BORE, -0.16], port: [0.015, 0.042, -0.04], sight: [0, 0.066, 0.032], gripR: [0, -0.034, 0.01],
      gripL: [0, -0.04, -0.006], magwell: [0, -0.077, 0.02], rack: [0, 0.046, 0.02]
    },
    parts: {
      slide: { kit: slide, move: [0, 0, 0.045] },
      magrise: { kit: rise, move: [-0.02, -0.17, 0.02] },
      magswing: { kit: swing, move: [-0.115, -0.03, 0.01], rot: [0.5, 0.05, -0.1] },
      mag: { kit: mag, move: [0, -0.134, 0.041] },
      catch: { kit: cat, rot: [-0.15, 0, 0] },
      hammer: { kit: ham, rot: [1.1, 0, 0] },
      trigger: { kit: trig, rot: [-0.3, 0, 0] }
    },
    lights: {}
  };
});
