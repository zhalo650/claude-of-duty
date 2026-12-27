'use strict';
/* The Buzzsaw SMG: an original compact submachine gun with a vented barrel shroud, muzzle brake, top rail,
   wide open reflex sight, left-side charging handle, a bolt that shows in the right-side ejection port, a curved
   30-round magazine, a foregrip angled forward and out to the left, and a skeleton stock. Forward is -Z; profiles are [forward, up]. */
SS.kit.register('smg', function (k, K) {
  const upper = K.metal(0x4a505e), lower = K.metal(0x333844), blued = K.metal(0x242833), worn = K.metal(0x969eac),
    steel = K.metal(0x656d7c), poly = K.matte(0x1b1c22), rubber = K.matte(0x0f1014), tex = K.matte(0x2a2c34),
    hole = K.matte(0x05050a), brass = K.metal(0xd9a441), accent = K.matte(0xffc21a), dot = K.glow(0x66ff4d), rim = K.glow(0x000000), lamp = K.glow(0x39e6ff);
  const BY = 0.045, SY = 0.12;                /* bore height, sight line height (high, so that aimed the gun body sits well under the target) */

  /* a bar between two points in the side plane: a = [forward, up] */
  const bar = (kit, paint, a, b, w, h, x) => {
    const df = b[0] - a[0], du = b[1] - a[1];
    kit.box(paint, w, h, Math.hypot(df, du), x || 0, (a[1] + b[1]) / 2, -(a[0] + b[0]) / 2, Math.atan2(du, df), 0, 0);
  };
  /* a pin head on one side face (s = 1 right, -1 left), with a dark centre */
  const pin = (x, f, y, s, r) => {
    k.tubeX(worn, r, r, 0.0024, x + s * 0.0008, y, -f, 12);
    k.tubeX(hole, r * 0.4, r * 0.4, 0.0026, x + s * 0.0012, y, -f, 8);
  };

  /* ---------- upper receiver: a left half, and a right wall built around the ejection port ---------- */
  k.slab(upper, [[-0.055, 0.022], [0.17, 0.022], [0.17, 0.062], [0.162, 0.07], [-0.042, 0.07], [-0.055, 0.058]], 0.023, -0.0075, 0, 0, 0.0035);
  k.slab(upper, [[-0.055, 0.022], [0.035, 0.022], [0.035, 0.07], [-0.042, 0.07], [-0.055, 0.058]], 0.015, 0.0115, 0, 0, 0.0025);
  k.slab(upper, [[0.097, 0.022], [0.17, 0.022], [0.17, 0.062], [0.162, 0.07], [0.097, 0.07]], 0.015, 0.0115, 0, 0, 0.0025);
  k.slab(upper, [[0.034, 0.06], [0.098, 0.06], [0.098, 0.07], [0.034, 0.07]], 0.015, 0.0115, 0, 0, 0.002);
  k.slab(upper, [[0.034, 0.022], [0.098, 0.022], [0.098, 0.034], [0.034, 0.034]], 0.015, 0.0115, 0, 0, 0.002);
  k.box(hole, 0.001, 0.027, 0.064, 0.0045, 0.047, -0.066);            /* inside of the port */
  k.tube(steel, 0.0095, 0.0095, 0.01, 0.0055, BY + 0.001, -0.093, 18);  /* chamber face */
  k.tube(hole, 0.0052, 0.0052, 0.011, 0.0057, BY + 0.001, -0.0928, 14);
  /* port rim, brass deflector */
  k.box(worn, 0.0012, 0.0016, 0.064, 0.0188, 0.0605, -0.066).box(worn, 0.0012, 0.0016, 0.064, 0.0188, 0.0335, -0.066);
  k.slab(lower, [[0.016, 0.036], [0.033, 0.036], [0.033, 0.06], [0.027, 0.058]], 0.006, 0.021, 0, 0, 0.0018);
  /* rear cap, forward trunnion, worn edges, panel lines */
  k.slab(poly, [[-0.064, 0.006], [-0.054, 0.006], [-0.054, 0.064], [-0.06, 0.064], [-0.064, 0.058]], 0.037, 0, 0, 0, 0.003);
  k.slab(blued, [[0.168, 0.012], [0.178, 0.016], [0.178, 0.064], [0.168, 0.068]], 0.04, 0, 0, 0, 0.003);
  for (const s of [-1, 1]) {
    k.box(worn, 0.0008, 0.0012, 0.2, s * 0.0191, 0.0668, -0.058);
    k.box(hole, 0.0008, 0.0012, 0.205, s * 0.0191, 0.0265, -0.057);
    for (let i = 0; i < 6; i++) k.box(hole, 0.0008, 0.026, 0.0022, s * 0.0191, 0.045, 0.047 - i * 0.0062, -0.35, 0, 0);
    pin(s * 0.019, -0.042, 0.034, s, 0.0042); pin(s * 0.019, 0.156, 0.034, s, 0.0042); pin(s * 0.019, 0.156, 0.056, s, 0.0028);
  }
  /* charging handle slot (left) */
  k.box(hole, 0.001, 0.0075, 0.072, -0.0192, 0.056, -0.0925);
  k.box(worn, 0.0009, 0.001, 0.074, -0.0193, 0.0604, -0.0925).box(worn, 0.0009, 0.001, 0.074, -0.0193, 0.0516, -0.0925);
  /* stamped data block and ready lamp */
  k.box(steel, 0.0008, 0.012, 0.03, -0.0192, 0.039, -0.14);
  for (let i = 0; i < 4; i++) k.box(hole, 0.0006, 0.0013, 0.022 - (i % 2) * 0.007, -0.0196, 0.0428 - i * 0.0027, -0.14);
  k.box(blued, 0.001, 0.008, 0.02, -0.0192, 0.039, 0.012).box(lamp, 0.0008, 0.0028, 0.014, -0.0198, 0.039, 0.012);

  /* ---------- top rail ---------- */
  k.slab(blued, [[-0.046, 0.069], [0.166, 0.069], [0.166, 0.0745], [-0.046, 0.0745]], 0.017, 0, 0, 0, 0.0012);
  for (let i = 0; i < 22; i++) k.slab(lower, [[-0.0026, 0.074], [0.0032, 0.074], [0.0032, 0.079], [-0.0026, 0.079]], 0.022, 0, 0, 0.043 - i * 0.0096, 0.0014);
  /* low front blade */
  k.slab(blued, [[0.146, 0.078], [0.163, 0.078], [0.159, 0.0805], [0.152, 0.082], [0.149, 0.0805]], 0.004, 0, 0, 0, 0.0008);
  for (const s of [-1, 1]) k.slab(blued, [[0.145, 0.078], [0.165, 0.078], [0.161, 0.083], [0.151, 0.083]], 0.0025, s * 0.0085, 0, 0, 0.0008);

  /* ---------- open reflex: a low clamp, two thin struts with daylight between them, a thin hood round a wide clear window ---------- */
  const WZ = -0.012, WW = 0.027, WH = 0.018;       /* window plane, half width and half height of the clear opening */
  k.slab(blued, [[-0.022, 0.0785], [0.026, 0.0785], [0.026, 0.0825], [0.018, 0.0862], [-0.016, 0.0862], [-0.022, 0.083]], 0.026, 0, 0, 0, 0.002);
  const rr = (p, w, y0, y1, r) => {
    p.moveTo(-w + r, y0); p.lineTo(w - r, y0); p.quadraticCurveTo(w, y0, w, y0 + r); p.lineTo(w, y1 - r); p.quadraticCurveTo(w, y1, w - r, y1);
    p.lineTo(-w + r, y1); p.quadraticCurveTo(-w, y1, -w, y1 - r); p.lineTo(-w, y0 + r); p.quadraticCurveTo(-w, y0, -w + r, y0);
    return p;
  };
  const hoop = rr(new THREE.Shape(), WW + 0.0023, SY - WH - 0.0022, SY + WH + 0.0025, 0.01);
  hoop.holes.push(rr(new THREE.Path(), WW, SY - WH, SY + WH, 0.008));
  const hg = new THREE.ExtrudeGeometry(hoop, { depth: 0.01, bevelEnabled: true, bevelThickness: 0.0009, bevelSize: 0.0007, bevelOffset: -0.0007, bevelSegments: 1, curveSegments: 8 });
  hg.translate(0, 0, WZ - 0.008); k.add(hg, lower);              /* deep enough to read as a housing from the hip, a thin line when aimed */
  k.box(lower, WW * 1.5, 0.0022, 0.012, 0, SY + WH + 0.0018, WZ - 0.011);        /* the hood lip, forward over the glass */
  k.box(worn, WW * 1.3, 0.0006, 0.0008, 0, SY + WH + 0.0028, WZ + 0.002);
  k.box(accent, 0.007, 0.0013, 0.0008, 0, SY + WH + 0.0013, WZ + 0.0032);
  for (const s of [-1, 1]) {                                                     /* struts: clamp to the lower corners */
    const x0 = s * 0.0105, y0 = 0.0855, x1 = s * 0.0205, y1 = SY - WH - 0.0012;
    k.box(lower, 0.0042, Math.hypot(x1 - x0, y1 - y0), 0.008, (x0 + x1) / 2, (y0 + y1) / 2, WZ, 0, 0, -Math.atan2(x1 - x0, y1 - y0));
    k.tubeX(worn, 0.0028, 0.0028, 0.0022, s * 0.0135, 0.0825, -0.012, 12); k.box(hole, 0.0008, 0.0009, 0.004, s * 0.0147, 0.0825, -0.012);
    k.tubeX(worn, 0.0028, 0.0028, 0.0022, s * 0.0135, 0.0825, 0.014, 12); k.box(hole, 0.0008, 0.0009, 0.004, s * 0.0147, 0.0825, 0.014);
  }
  k.box(poly, 0.01, 0.0026, 0.009, 0, 0.0872, 0.012);                            /* emitter */
  k.box(lamp, 0.004, 0.0009, 0.0006, 0, 0.0872, 0.0167);
  /* the dot: about 3 px at 720p, in a dark surround so that it reads on a bright background as well as on a dark one */
  k.add(new THREE.CircleGeometry(0.00085, 18).translate(0, SY, WZ + 0.0002), dot);
  k.add(new THREE.RingGeometry(0.00085, 0.00165, 24).translate(0, SY, WZ + 0.0002), rim);
  for (const s of [-1, 1]) {
    k.box(rim, 0.0036, 0.0011, 0.0002, s * 0.0052, SY, WZ - 0.0001);
    k.box(dot, 0.0027, 0.00045, 0.0002, s * 0.0052, SY, WZ + 0.0002);
  }
  const lens = new THREE.Mesh(new THREE.PlaneGeometry(WW * 2, WH * 2), new THREE.MeshBasicMaterial({ color: 0x010304, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }));   /* adds a breath of tint and never darkens */
  lens.position.set(0, SY, WZ - 0.001); lens.name = 'lens'; k.node.add(lens);

  /* ---------- barrel, vented shroud, muzzle brake ---------- */
  k.tube(steel, 0.0078, 0.0085, 0.115, 0, BY, -0.225, 18);
  k.lathe(blued, [[0.019, 0.176], [0.022, 0.179], [0.022, 0.187], [0.0195, 0.19], [0.015, 0.19]], 0, BY, 0, 24);
  k.lathe(blued, [[0.015, 0.254], [0.0195, 0.254], [0.022, 0.257], [0.022, 0.265], [0.019, 0.268], [0.0085, 0.268]], 0, BY, 0, 24);
  k.ring(blued, 0.0188, 0.0022, 0, BY, -0.222, 'z', 24);
  for (let i = 0; i < 8; i++) {                                        /* slats: the gaps between them are the vents */
    const a = i * Math.PI / 4;
    k.box(upper, 0.0095, 0.0032, 0.068, -Math.sin(a) * 0.0192, BY + Math.cos(a) * 0.0192, -0.222, 0, 0, a);
    k.box(worn, 0.0036, 0.0006, 0.026, -Math.sin(a) * 0.021, BY + Math.cos(a) * 0.021, -0.206, 0, 0, a);
  }
  k.lathe(lower, [[0.0085, 0.267], [0.0125, 0.269], [0.0148, 0.274], [0.0148, 0.306], [0.0128, 0.311], [0.0064, 0.311], [0.0056, 0.292]], 0, BY, 0, 24);
  k.tube(hole, 0.0057, 0.0057, 0.002, 0, BY, -0.2925, 18);             /* bottom of the bore */
  k.ring(worn, 0.0132, 0.0009, 0, BY, -0.3095, 'z', 24);
  for (let i = 0; i < 2; i++) {
    const f = 0.282 + i * 0.013;
    for (const s of [-1, 1]) k.box(hole, 0.002, 0.012, 0.006, s * 0.0142, BY + 0.001, -f);
    k.box(hole, 0.012, 0.002, 0.006, 0, BY + 0.0143, -f);
  }

  /* ---------- lower receiver, magazine well, front frame ---------- */
  k.slab(lower, [[-0.056, 0.004], [-0.038, -0.006], [0.076, -0.006], [0.08, 0.023], [-0.056, 0.023]], 0.033, 0, 0, 0, 0.004);
  k.slab(lower, [[0.074, -0.03], [0.124, -0.033], [0.129, -0.008], [0.129, 0.023], [0.074, 0.023]], 0.035, 0, 0, 0, 0.004);
  k.slab(worn, [[0.073, -0.033], [0.125, -0.036], [0.1255, -0.032], [0.0735, -0.029]], 0.037, 0, 0, 0, 0.0012);   /* flared lip */
  k.box(hole, 0.019, 0.001, 0.032, 0, -0.0355, -0.099, -0.055, 0, 0);
  k.slab(lower, [[0.127, 0.008], [0.17, 0.012], [0.17, 0.023], [0.127, 0.023]], 0.03, 0, 0, 0, 0.0025);
  for (const s of [-1, 1]) {
    k.box(upper, 0.0012, 0.03, 0.031, s * 0.0176, -0.006, -0.1015);
    k.box(hole, 0.0008, 0.002, 0.031, s * 0.0184, 0.01, -0.1015);
    pin(s * 0.0165, 0.066, 0.009, s, 0.004); pin(s * 0.0165, -0.034, 0.011, s, 0.0038);
    /* fire selector */
    k.tubeX(steel, 0.0058, 0.0058, 0.003, s * 0.0175, 0.009, 0.012, 14);
    bar(k, worn, [-0.013, 0.009], [0.008, 0.004], 0.003, 0.0045, s * 0.019);
    k.box(accent, 0.0008, 0.0028, 0.0028, s * 0.0168, 0.0185, -0.003);
  }
  k.tubeX(worn, 0.0045, 0.0045, 0.041, 0, -0.012, -0.0845, 12);        /* magazine release */

  /* ---------- trigger guard: its bar sits high, close under the trigger, so that the middle finger has room on the grip below it ---------- */
  k.slab(blued, [[0.004, -0.032], [0.016, -0.038], [0.06, -0.038], [0.072, -0.031], [0.08, -0.02], [0.08, -0.004], [0.074, -0.004], [0.073, -0.02], [0.067, -0.029], [0.058, -0.033], [0.018, -0.033], [0.008, -0.028], [-0.004, -0.017], [-0.008, -0.023]], 0.011, 0, 0, 0, 0.0022);

  /* ---------- pistol grip ---------- */
  k.slab(poly, [[0.012, -0.004], [0.006, -0.02], [-0.001, -0.032], [-0.004, -0.048], [-0.008, -0.06], [-0.013, -0.072], [-0.02, -0.098], [-0.022, -0.108], [-0.062, -0.108], [-0.065, -0.098], [-0.055, -0.07], [-0.046, -0.04], [-0.043, -0.022], [-0.05, -0.008], [-0.062, 0.0], [-0.056, 0.008], [-0.04, 0.004]], 0.028, 0, 0, 0, 0.008);
  /* the front strap swells forward under the ring and little finger: without it the little finger closed on air */
  k.slab(poly, [[0.0, -0.052], [0.006, -0.064], [0.006, -0.092], [-0.002, -0.106], [-0.024, -0.106], [-0.014, -0.07], [-0.008, -0.052]], 0.024, 0, 0, 0, 0.004);
  for (let i = 0; i < 4; i++) k.box(rubber, 0.0248, 0.0022, 0.004, 0, -0.067 - i * 0.0085, -0.0042);
  k.slab(tex, [[-0.008, -0.026], [-0.018, -0.06], [-0.028, -0.096], [-0.054, -0.096], [-0.043, -0.062], [-0.034, -0.026]], 0.031, 0, 0, 0, 0.0025);
  for (let i = 0; i < 9; i++) {
    const y = -0.033 - i * 0.0072, f = -0.0215 - i * 0.00243;
    k.box(rubber, 0.0324, 0.0022, 0.02, 0, y, -f, -0.22, 0, 0);
  }
  k.slab(blued, [[-0.02, -0.107], [-0.064, -0.107], [-0.065, -0.114], [-0.022, -0.115]], 0.03, 0, 0, 0, 0.0025);
  for (const s of [-1, 1]) pin(s * 0.0152, -0.022, -0.02, s, 0.0032);

  /* ---------- fore-end and foregrip ---------- */
  k.slab(poly, [[0.168, 0.01], [0.262, 0.012], [0.272, 0.02], [0.268, 0.028], [0.168, 0.028]], 0.03, 0, 0, 0, 0.004);
  /* the grip is made for a gloved fist: an oval post 33 mm across and 39 mm deep (30 by 36 at the heel), 138 mm long,
     on a swivel mount near the front of the fore-end. It is angled two ways: forward (RAKE) and out to the left (ROLL).
     The support hand holds it from the far side, so the four fingers wrap the face toward the shooter and are seen in
     a stack beside the receiver, aimed as well as from the hip. A post straight down the middle hides them behind the
     receiver and magazine. The same numbers place the hand: js/vm/smg.js */
  const GZ = -0.248, GTOP = 0.012, GLEN = 0.138, RAKE = 0.3, ROLL = 0.65;
  const lean = new THREE.Matrix4().makeTranslation(0, GTOP, GZ).multiply(new THREE.Matrix4().makeRotationZ(-ROLL)).multiply(new THREE.Matrix4().makeRotationX(RAKE)).multiply(new THREE.Matrix4().makeTranslation(0, -GTOP, -GZ));
  const oval = (paint, top, bottom, len, y, seg) => k.add(new THREE.CylinderGeometry(1, bottom / top, len, seg || 22).scale(top, 1, top * 1.18).translate(0, y, GZ).applyMatrix4(lean), paint);
  const band = (paint, r, thick, y) => k.add(new THREE.TorusGeometry(1, thick / r, 6, 22).rotateX(Math.PI / 2).scale(r, r, r * 1.18).translate(0, y, GZ).applyMatrix4(lean), paint);
  k.box(blued, 0.034, 0.008, 0.052, 0, 0.008, GZ - 0.001);             /* clamp block under the fore-end */
  k.tube(blued, 0.0125, 0.0125, 0.05, 0, 0.008, GZ, 16);               /* the swivel boss the post leans from */
  for (const s of [-1, 1]) k.tube(worn, 0.0065, 0.0065, 0.003, 0, 0.008, GZ + s * 0.026, 14);   /* its pivot screws */
  oval(poly, 0.0165, 0.015, GLEN, GTOP - GLEN / 2);
  for (let i = 0; i < 10; i++) band(tex, 0.01635 - i * 0.00015, 0.0011, -0.012 - i * 0.012);
  oval(rubber, 0.0166, 0.0176, 0.007, GTOP - GLEN - 0.0035);           /* flared heel: the little finger has something under it */
  oval(rubber, 0.0176, 0.015, 0.005, GTOP - GLEN - 0.0095);
  k.add(new THREE.CylinderGeometry(0.0045, 0.0045, 0.002, 12).translate(0, GTOP - GLEN - 0.0125, GZ).applyMatrix4(lean), worn);

  /* ---------- skeleton stock ---------- */
  k.tubeY(steel, 0.0055, 0.0055, 0.058, 0, 0.033, 0.068, 14);          /* hinge pin */
  for (const y of [0.012, 0.035, 0.056]) k.tubeY(blued, 0.0075, 0.0075, 0.011, 0, y, 0.068, 14);
  for (const s of [-1, 1]) {
    k.tube(steel, 0.0038, 0.0038, 0.092, s * 0.008, 0.035, 0.115, 14);
    bar(k, blued, [-0.066, 0.012], [-0.156, -0.028], 0.0055, 0.008, s * 0.009);
  }
  bar(k, blued, [-0.108, -0.006], [-0.118, 0.034], 0.012, 0.006);
  k.slab(poly, [[-0.092, 0.036], [-0.102, 0.043], [-0.15, 0.043], [-0.156, 0.036]], 0.02, 0, 0, 0, 0.004);   /* cheek rest */
  k.slab(lower, [[-0.152, 0.045], [-0.163, 0.045], [-0.163, -0.045], [-0.156, -0.048], [-0.148, -0.036], [-0.152, -0.01]], 0.027, 0, 0, 0, 0.004);
  k.slab(rubber, [[-0.162, 0.044], [-0.169, 0.041], [-0.173, 0.012], [-0.17, -0.044], [-0.162, -0.047]], 0.029, 0, 0, 0, 0.005);
  for (let i = 0; i < 7; i++) k.rbox(tex, 0.022, 0.0046, 0.0032, 0.0015, 0, 0.028 - i * 0.011, 0.1722, 0, 0, 0, 1);

  /* ---------- sling loops ---------- */
  k.box(blued, 0.006, 0.014, 0.012, -0.0205, 0.014, 0.047);
  k.ring(worn, 0.0085, 0.0017, -0.0235, 0.005, 0.047, 'x', 18);

  /* ---------- bolt and charging handle (one moving piece) ---------- */
  const bolt = k.part('bolt', 0, BY, -0.06);                            /* local z = -(forward - 0.06) */
  bolt.slab(worn, [[-0.045, -0.0095], [0.026, -0.0095], [0.028, -0.006], [0.028, 0.011], [0.025, 0.0135], [-0.045, 0.0135]], 0.0095, 0.0098, 0, 0, 0.0028);
  bolt.box(hole, 0.0006, 0.003, 0.03, 0.01475, 0.006, 0.002);
  bolt.box(blued, 0.0014, 0.004, 0.02, 0.0146, -0.002, -0.015);         /* extractor */
  bolt.tubeX(steel, 0.0026, 0.0026, 0.0012, 0.0148, -0.002, -0.004, 10);
  for (let i = 0; i < 4; i++) bolt.box(hole, 0.0008, 0.016, 0.0016, 0.0146, 0.002, 0.011 + i * 0.0042);
  bolt.box(blued, 0.008, 0.006, 0.014, -0.0185, 0.011, -0.055);         /* handle stem */
  bolt.tubeX(worn, 0.0055, 0.0055, 0.014, -0.028, 0.011, -0.055, 14);
  bolt.tubeX(steel, 0.0078, 0.0078, 0.007, -0.0375, 0.011, -0.055, 16);
  for (let i = 0; i < 3; i++) bolt.ring(blued, 0.0078, 0.0008, -0.035 - i * 0.0025, 0.011, -0.055, 'x', 16);
  bolt.tubeX(accent, 0.0036, 0.0036, 0.0015, -0.0416, 0.011, -0.055, 12);

  /* ---------- magazine: curved, 30 rounds ---------- */
  const mag = k.part('mag', 0, 0, -0.099);                              /* local forward = forward - 0.099 */
  const F = (pts) => pts.map((p) => [p[0] - 0.099, p[1]]);
  mag.slab(lower, F([[0.083, 0.014], [0.115, 0.012], [0.119, -0.05], [0.126, -0.1], [0.139, -0.158], [0.146, -0.18], [0.111, -0.19], [0.101, -0.158], [0.091, -0.1], [0.085, -0.05]]), 0.022, 0, 0, 0, 0.0032);
  for (const s of [-1, 1]) {
    for (const d of [0.008, 0.02]) {                                   /* pressed ribs following the curve */
      const line = [[0.084 + d, -0.042], [0.091 + d, -0.096], [0.1 + d, -0.14], [0.107 + d, -0.172]];
      for (let i = 0; i < 3; i++) bar(mag, upper, [line[i][0] - 0.099, line[i][1]], [line[i + 1][0] - 0.099, line[i + 1][1]], 0.0016, 0.0042, s * 0.0114);
    }
    for (let i = 0; i < 5; i++) {                                      /* witness holes with brass behind */
      const y = -0.048 - i * 0.024, f = 0.0875 + i * i * 0.0006 + i * 0.0026 - 0.099;
      mag.tubeX(hole, 0.0023, 0.0023, 0.0008, s * 0.0111, y, -f, 10);
      mag.tubeX(brass, 0.0012, 0.0012, 0.0009, s * 0.0113, y, -f, 8);
    }
  }
  mag.slab(poly, F([[0.108, -0.184], [0.147, -0.173], [0.153, -0.186], [0.151, -0.192], [0.113, -0.203], [0.106, -0.198]]), 0.028, 0, 0, 0, 0.004);
  mag.slab(accent, F([[0.11, -0.187], [0.147, -0.1765], [0.1485, -0.1795], [0.111, -0.1903]]), 0.0288, 0, 0, 0, 0.001);
  mag.box(steel, 0.003, 0.006, 0.026, -0.0075, 0.015, 0).box(steel, 0.003, 0.006, 0.026, 0.0075, 0.015, 0);   /* feed lips */
  mag.tube(brass, 0.0048, 0.0048, 0.021, 0, 0.018, 0.001, 12);
  mag.tube(K.metal(0xc7703a), 0.0022, 0.0046, 0.009, 0, 0.018, -0.014, 12);

  /* ---------- trigger: short and with a short pull, so that its tip never sweeps into the middle finger under the guard (a longer
     one pushed the three lower fingers open on every shot) ---------- */
  const trig = k.part('trigger', 0, -0.004, -0.031);
  trig.slab(worn, [[-0.004, 0.002], [0.006, 0.002], [0.003, -0.0065], [0.002, -0.0135], [0.0035, -0.0195], [0.007, -0.0232], [0.004, -0.0243], [-0.0015, -0.019], [-0.004, -0.011]], 0.0065, 0, 0, 0, 0.0016);

  return {
    anchors: {
      muzzle: [0, BY, -0.312], port: [0.022, 0.048, -0.066], sight: [0, SY, 0.025], gripR: [0, -0.046, 0.027],
      gripL: [-0.0472, -0.066, -0.2721], magwell: [0, -0.034, -0.099], rack: [-0.038, 0.056, -0.115], charge: [-0.04, 0.056, -0.115]
    },
    parts: {
      bolt: { kit: bolt, move: [0, 0, 0.045] },
      mag: { kit: mag, move: [0, -0.34, -0.02], rot: [0.2, 0, 0] },        /* straight down the well, tilting as it goes (js/vm/smg.js: MOVE, TURN) */
      trigger: { kit: trig, rot: [-0.2, 0, 0] }
    },
    lights: {}
  };
});
