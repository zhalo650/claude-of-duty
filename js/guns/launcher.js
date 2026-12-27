'use strict';
/* The Wrecker Launcher: a shoulder-fired, breech-loading rocket tube.
   Origin = top of the trigger grip; the barrel axis is AY above it and runs from z = +0.29 (breech) to z = -0.66 (muzzle).
   Parts: rocket (0 seated, 1 gone), breech (rear door, 1 = open), handle (the latch bar on the door, same key as breech), sight (flip-up frame: 0 = up and usable, 1 = folded), trigger.
   Light: ready. */
SS.kit.register('launcher', function (k, K) {
  /* R = how fat the tube is, BZ = where its back end is (both set what it covers on screen), SH = the sight line above the bore */
  const R = 0.85, BZ = 0.232, SH = 0.152, AY = 0.09, SX = -0.056, SY = AY + SH, TAU = Math.PI * 2, V = (x, y, z) => new THREE.Vector3(x, y, z);
  const paintA = K.metal(0x4e5638), paintB = K.metal(0x3b4230), gun = K.metal(0x2e323d), steel = K.metal(0x858b97), worn = K.metal(0x5d636f),
    bore = K.matte(0x0b0b0f), poly = K.matte(0x1b1c22), rubber = K.matte(0x111216), hazard = K.matte(0xe8ac17), black = K.matte(0x131318),
    brass = K.metal(0xb88a3a), orange = K.metal(0xc4561f), green = K.glow(0x6dff9a), dot = K.glow(0xffb340);

  /* ---- helpers ---- */
  const yr = (y) => AY + (y - AY) * R;               /* a height above or below the bore, on the slim tube */
  /* a lathe made one segment at a time, so every step keeps a crisp edge. pts = [radius, forward, paint] */
  const turn = (kit, pts, y, seg) => {
    for (let i = 0; i < pts.length - 1; i++) kit.lathe(pts[i][2], [[pts[i][0] * R, pts[i][1]], [pts[i + 1][0] * R, pts[i + 1][1]]], 0, y, 0, seg || 24);
  };
  const hose = (kit, paint, pts, r, closed, n) => kit.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => V(p[0], p[1], p[2])), !!closed, 'catmullrom', 0.25), n || 24, r, 6, !!closed), paint);
  /* a screw head on a side face; s = -1 left, 1 right */
  const screw = (kit, x, y, z, s, r) => {
    r = r || 0.0055;
    kit.tubeX(steel, r, r, 0.004, x + s * 0.001, y, z, 10);
    kit.box(black, 0.0015, r * 1.5, r * 0.32, x + s * 0.0033, y, z, 0.7);
  };
  /* a painted strip lying on a cylinder of radius r around the barrel axis: angle a0..a0+w at z0, turned by tw at z1 */
  const band = (kit, paint, r, z0, z1, a0, w, tw) => {
    r *= R;
    const pos = [], nor = [], N = Math.max(3, Math.ceil(w / (TAU / 24)));
    const put = (a, z) => { pos.push(Math.cos(a) * r, AY + Math.sin(a) * r, z); nor.push(Math.cos(a), Math.sin(a), 0); };
    const M = tw ? 3 : 1;                               /* rows along the barrel, so a slanted stripe stays on the curve */
    for (let j = 0; j < M; j++) {
      const za = z0 + (z1 - z0) * j / M, zb = z0 + (z1 - z0) * (j + 1) / M, ta = tw * j / M, tb = tw * (j + 1) / M;
      for (let i = 0; i < N; i++) {
        const a = a0 + w * i / N, b = a0 + w * (i + 1) / N;
        /* za is the rear (larger z); wound to face outward */
        put(a + ta, za); put(b + tb, zb); put(b + ta, za); put(a + ta, za); put(a + tb, zb); put(b + tb, zb);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    kit.add(g, paint);
  };

  /* ---- the tube: one closed section, so the bore is real and can be looked through ---- */
  turn(k, [
    /* rear bell */
    [0.064, -BZ, worn], [0.066, 0.016 - BZ, gun], [0.066, 0.032 - BZ, gun], [0.057, 0.048 - BZ, gun], [0.057, 0.058 - BZ, paintA],
    [0.055, 0.062 - BZ, paintA], [0.055, -0.070, gun], [0.0595, -0.066, gun], [0.0595, -0.030, gun], [0.055, -0.026, paintA],
    [0.055, 0.110, gun], [0.0585, 0.114, gun], [0.0585, 0.134, gun], [0.055, 0.138, paintA],
    [0.055, 0.318, worn], [0.0605, 0.322, worn], [0.0605, 0.338, worn], [0.055, 0.342, paintB],
    [0.055, 0.532, gun], [0.060, 0.538, gun], [0.060, 0.574, gun], [0.056, 0.578, gun],
    /* flared muzzle */
    [0.056, 0.588, gun], [0.061, 0.612, gun], [0.069, 0.636, gun], [0.075, 0.648, worn], [0.075, 0.658, steel],
    [0.071, 0.662, steel], [0.061, 0.662, worn], [0.056, 0.652, bore],
    /* inside */
    [0.0475, 0.610, bore], [0.047, 0.024 - BZ, bore], [0.052, -BZ, steel], [0.064, -BZ, steel]
  ], AY);
  for (const f of [-0.155, 0.095, 0.300]) k.ring(worn, 0.0554 * R, 0.0015, 0, AY, -f, 'z', 20);
  /* hazard stripes behind the muzzle and on the back-blast end */
  for (const [z0, z1, n] of [[-0.438, -0.500, 9], [0.166, 0.142, 9]]) {
    band(k, black, 0.0562, z0, z1, 0, TAU / 2, 0); band(k, black, 0.0562, z0, z1, TAU / 2, TAU / 2, 0);
    for (let i = 0; i < n; i++) band(k, hazard, 0.0567, z0 - 0.003, z1 + 0.003, i * TAU / n, TAU / n / 2, 0.55);
    k.ring(worn, 0.0562 * R, 0.0018, 0, AY, z0, 'z', 20); k.ring(worn, 0.0562 * R, 0.0018, 0, AY, z1, 'z', 20);
  }
  /* roll-mark plate and a row of screws on the collars */
  for (const s of [-1, 1]) {
    k.box(worn, 0.0022, 0.022, 0.066, s * 0.0548 * R, AY - 0.004, -0.365);
    for (let i = 0; i < 3; i++) k.box(black, 0.001, 0.0022, 0.042 - i * 0.009, s * 0.0562 * R, AY + 0.002 - i * 0.006, -0.362);
    screw(k, s * 0.059 * R, AY, 0.048, s); screw(k, s * 0.059 * R, AY, -0.556, s); screw(k, s * 0.058 * R, AY, -0.124, s);
  }
  /* muzzle vents: little dark slots around the reinforcing collar */
  for (let i = 0; i < 12; i++) { const a = (i + 0.5) * TAU / 12; k.box(black, 0.012, 0.0024, 0.02, Math.cos(a) * 0.0598 * R, AY + Math.sin(a) * 0.0598 * R, -0.556, 0, 0, a + Math.PI / 2); }

  /* ---- trigger housing under the tube ---- */
  k.slab(gun, [[-0.066, 0.004], [-0.05, -0.006], [0.03, -0.008], [0.092, 0.006], [0.138, 0.012], [0.15, 0.028], [0.15, 0.044], [-0.07, 0.044], [-0.078, 0.03]], 0.036, 0, 0, 0, 0.005);
  k.slab(worn, [[-0.055, 0.008], [-0.04, 0.002], [0.026, 0.0], [0.08, 0.014], [0.08, 0.028], [-0.055, 0.028]], 0.041, 0, 0, 0, 0.0025);
  for (const s of [-1, 1]) {
    screw(k, s * 0.0205, 0.015, 0.038, s); screw(k, s * 0.0205, 0.017, -0.064, s); screw(k, s * 0.018, 0.034, -0.128, s, 0.0045);
    k.tubeX(steel, 0.0036, 0.0036, 0.003, s * 0.0212, 0.019, 0.004, 8);
  }
  /* safety lever, left side */
  k.tubeX(worn, 0.0075, 0.0075, 0.006, -0.0228, 0.016, 0.022, 12);
  k.box(steel, 0.004, 0.0055, 0.024, -0.026, 0.018, 0.012, 0.25);
  /* clamps that hold the housing to the tube */
  for (const z of [0.05, -0.128]) {
    k.box(gun, 0.034, 0.022, 0.026, 0, 0.044, z);
    k.ring(gun, 0.0562 * R, 0.0042, 0, AY, z, 'z', 20);
  }

  /* ---- rear (trigger) grip ---- */
  k.slab(poly, [[0.016, 0.004], [0.011, -0.022], [0.004, -0.036], [0.003, -0.05], [-0.006, -0.064], [-0.008, -0.08], [-0.019, -0.106], [-0.024, -0.114],
    [-0.064, -0.108], [-0.062, -0.094], [-0.048, -0.062], [-0.038, -0.034], [-0.04, -0.018], [-0.056, -0.004], [-0.048, 0.006]], 0.034, 0, 0, 0, 0.009);
  k.slab(rubber, [[-0.004, -0.018], [-0.012, -0.05], [-0.022, -0.078], [-0.03, -0.098], [-0.052, -0.095], [-0.04, -0.062], [-0.03, -0.034], [-0.028, -0.016]], 0.0368, 0, 0, 0, 0.0015);
  for (let i = 0; i < 7; i++) for (const s of [-1, 1]) k.box(poly, 0.0015, 0.0034, 0.022, s * 0.0188, -0.028 - i * 0.01, 0.022 + i * 0.0035, -0.38);
  k.slab(worn, [[-0.02, -0.109], [-0.02, -0.118], [-0.068, -0.112], [-0.066, -0.104]], 0.036, 0, 0, 0, 0.003);
  /* trigger guard and trigger */
  hose(k, gun, [[0, -0.004, -0.074], [0, -0.03, -0.072], [0, -0.047, -0.056], [0, -0.05, -0.03], [0, -0.048, -0.004]], 0.0042, false, 16);
  const trig = k.part('trigger', 0, -0.006, -0.03);
  trig.slab(steel, [[0.006, 0.002], [0.006, -0.012], [0.002, -0.024], [0.007, -0.033], [0.001, -0.034], [-0.006, -0.024], [-0.005, -0.008], [-0.007, 0.002]], 0.008, 0, 0, 0, 0.0018);

  /* ---- under-rail and front grip ---- */
  k.box(gun, 0.024, 0.012, 0.2, 0, 0.029, -0.245);
  for (let i = 0; i < 12; i++) k.box(worn, 0.03, 0.006, 0.008, 0, 0.022, -0.16 - i * 0.016);
  k.box(gun, 0.03, 0.016, 0.052, 0, 0.012, -0.252);
  k.slab(poly, [[0.276, 0.008], [0.272, -0.012], [0.264, -0.03], [0.266, -0.048], [0.26, -0.064], [0.264, -0.084], [0.268, -0.094], [0.228, -0.096],
    [0.228, -0.082], [0.232, -0.05], [0.23, -0.012], [0.224, 0.008]], 0.033, 0, 0, 0, 0.011);
  for (let i = 0; i < 5; i++) k.ring(rubber, 0.0166, 0.0026, 0, -0.016 - i * 0.015, -0.249, 'y', 20);
  k.tubeY(worn, 0.021, 0.019, 0.01, 0, -0.098, -0.249, 20);
  screw(k, -0.0165, 0.01, -0.252, -1, 0.0048); screw(k, 0.0165, 0.01, -0.252, 1, 0.0048);

  /* ---- shoulder rest ---- */
  k.slab(gun, [[-0.108, 0.044], [-0.112, 0.012], [-0.126, -0.004], [-0.196, -0.008], [-0.21, 0.01], [-0.212, 0.044]], 0.04, 0, 0, 0, 0.006);
  k.slab(rubber, [[-0.104, 0.008], [-0.114, -0.01], [-0.13, -0.022], [-0.196, -0.028], [-0.214, -0.016], [-0.218, 0.012], [-0.208, 0.006], [-0.194, -0.006], [-0.128, -0.002], [-0.11, 0.014]], 0.062, 0, 0, 0, 0.009);
  for (let i = 0; i < 6; i++) k.box(poly, 0.05, 0.003, 0.006, 0, -0.0215 - i * 0.0011, 0.133 + i * 0.012);
  for (const s of [-1, 1]) screw(k, s * 0.0205, 0.022, 0.16, s);

  /* ---- strap lugs on the right, carry handle on top ---- */
  for (const z of [0.082, -0.392]) {
    k.box(gun, 0.01, 0.026, 0.026, 0.056 * R, AY - 0.012, z);
    hose(k, steel, [[0.06 * R, AY - 0.006, z - 0.013], [0.074 * R, AY - 0.012, z - 0.014], [0.076 * R, AY - 0.03, z], [0.074 * R, AY - 0.012, z + 0.014], [0.06 * R, AY - 0.006, z + 0.013]], 0.003, false, 12);
  }
  hose(k, gun, [[0.018, yr(AY + 0.052), -0.14], [0.03, yr(AY + 0.084), -0.165], [0.032, yr(AY + 0.09), -0.22], [0.03, yr(AY + 0.084), -0.272], [0.018, yr(AY + 0.052), -0.298]], 0.0065, false, 20);
  hose(k, rubber, [[0.031, yr(AY + 0.088), -0.184], [0.032, yr(AY + 0.09), -0.22], [0.031, yr(AY + 0.088), -0.256]], 0.0095, false, 8);
  for (const z of [-0.14, -0.298]) k.box(worn, 0.022, 0.01, 0.028, 0.017, yr(AY + 0.055), z, 0, 0, -0.3);

  /* ---- sight mount: a toothed rail at the top left, the rear notch and the hinge of the frame ---- */
  k.box(gun, 0.022, 0.026, 0.026, -0.038, AY + 0.044, -0.2, 0, 0, 0.65);
  k.box(gun, 0.022, 0.026, 0.026, -0.038, AY + 0.044, 0.022, 0, 0, 0.65);
  k.box(gun, 0.026, 0.011, 0.275, SX, AY + 0.064, -0.09);
  for (let i = 0; i < 13; i++) k.box(worn, 0.03, 0.005, 0.007, SX, AY + 0.0715, -0.195 + i * 0.015);
  /* rear notch: two ears whose tops sit on the sight line, with glow dots */
  k.box(gun, 0.022, 0.012, 0.012, SX, AY + 0.079, 0.024);
  for (const z of [0.024, -0.21]) k.box(gun, 0.008, 0.012, 0.01, SX, AY + 0.08, z);
  for (const s of [-1, 1]) {
    k.slab(gun, [[-0.029, AY + 0.082], [-0.019, AY + 0.082], [-0.022, SY - 0.034], [-0.027, SY - 0.034]], 0.0035, SX + s * 0.0085, 0, 0, 0.0008);
    k.box(green, 0.002, 0.002, 0.001, SX + s * 0.0085, SY - 0.0375, 0.0295);
    screw(k, SX + s * 0.011, AY + 0.079, 0.024, s, 0.0032);
    k.box(gun, 0.005, 0.02, 0.018, SX + s * 0.022, AY + 0.076, -0.21);
    screw(k, SX + s * 0.0245, AY + 0.078, -0.21, s, 0.005);
  }
  const sight = k.part('sight', SX, AY + 0.078, -0.21), c = SY - (AY + 0.078);
  sight.tubeX(steel, 0.0045, 0.0045, 0.038, 0, 0, 0, 10);
  const W = 0.027, H = 0.022;
  hose(sight, gun, [[-W, c - H + 0.006, 0], [-W, c + H - 0.006, 0], [-W + 0.006, c + H, 0], [W - 0.006, c + H, 0], [W, c + H - 0.006, 0],
    [W, c - H + 0.006, 0], [W - 0.006, c - H, 0], [-W + 0.006, c - H, 0]], 0.0034, true, 28);
  for (const s of [-1, 1]) {
    sight.box(gun, 0.006, c - H, 0.005, s * 0.012, (c - H) / 2, 0);
    sight.box(steel, 0.012, 0.0012, 0.0012, s * 0.015, c, 0);              /* side wires */
  }
  sight.box(steel, 0.0014, H - 0.005, 0.0014, 0, c - 0.005 - (H - 0.005) / 2, 0); /* lower post */
  for (let i = 1; i <= 3; i++) sight.box(steel, 0.009 - i * 0.0016, 0.0012, 0.0012, 0, c - i * 0.0062, 0.0004); /* range ticks */
  sight.ring(dot, 0.0036, 0.0007, 0, c, 0, 'z', 16);
  sight.tube(dot, 0.0012, 0.0012, 0.0014, 0, c, 0, 8);
  sight.box(hazard, 0.012, 0.004, 0.006, 0, c + H + 0.005, 0);

  /* ---- ready lamp: a small hooded lens on the left flank, facing the shooter ---- */
  k.box(gun, 0.018, 0.018, 0.03, -0.052 * R, AY + 0.024, 0.072, 0, 0, 0.4);
  k.tube(worn, 0.0065, 0.0065, 0.012, -0.058 * R, AY + 0.028, 0.088, 14);
  k.ring(steel, 0.0052, 0.0013, -0.058 * R, AY + 0.028, 0.094, 'z', 14);
  const ready = k.part('ready', -0.058 * R, AY + 0.028, 0.0935);
  ready.tube(green, 0.0032, 0.0046, 0.004, 0, 0, 0.001, 12);

  const HX = 0.072 * R;
  /* ---- breech hinge (fixed half) and latch catch ---- */
  for (const s of [-1, 1]) {
    k.tubeY(steel, 0.0075, 0.0075, 0.02, HX, AY + s * 0.023 * R, BZ - 0.003, 12);
    k.box(gun, 0.016, 0.018, 0.018, HX - 0.008, AY + s * 0.023 * R, BZ - 0.012);
  }
  k.box(gun, 0.012, 0.022, 0.022, -0.064 * R, AY, BZ - 0.014);

  /* ---- the breech door: hinged on the right, swings back and out ---- */
  const door = k.part('breech', HX, AY, BZ + 0.002);
  const d = (paint, r0, r1, z0, z1, seg) => door.tube(paint, r1 * R, r0 * R, z1 - z0, -HX, 0, (z0 + z1) / 2, seg || 18); /* r0 at z0 */
  d(steel, 0.052, 0.052, -0.012, 0.0);
  d(rubber, 0.045, 0.045, -0.0128, -0.012, 20);                             /* inner face: gasket, plate, firing contact */
  d(worn, 0.036, 0.036, -0.0136, -0.0128, 20);
  d(brass, 0.011, 0.012, -0.0152, -0.0136, 16);
  d(gun, 0.065, 0.065, 0.0, 0.012);
  d(worn, 0.061, 0.05, 0.012, 0.019);
  d(gun, 0.026, 0.02, 0.019, 0.032, 24);
  d(steel, 0.009, 0.009, 0.032, 0.037, 12);
  door.ring(steel, 0.039 * R, 0.0028, -HX, 0, 0.0195, 'z', 16);
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6;
    door.tube(black, 0.0072, 0.0072, 0.0012, -HX + Math.cos(a) * 0.033 * R, Math.sin(a) * 0.033 * R, 0.0196, 10);
    door.tube(steel, 0.0035, 0.0035, 0.004, -HX + Math.cos(a + TAU / 12) * 0.053 * R, Math.sin(a + TAU / 12) * 0.053 * R, 0.019, 8);
  }
  door.tubeY(steel, 0.0085, 0.0085, 0.026, 0, 0, 0, 12);
  door.tubeY(worn, 0.0105, 0.0105, 0.006, 0, 0.016, 0, 12); door.tubeY(worn, 0.0105, 0.0105, 0.006, 0, -0.016, 0, 12);
  for (const s of [-1, 1]) door.box(gun, 0.034, 0.011, 0.01, -0.016, s * 0.022, 0.006);
  door.box(gun, 0.022, 0.018, 0.008, -0.012, 0, 0.008);
  /* the latch: an upright bar that stands clear of the door's free edge on one arm at its foot, its top end free, so that a
     whole hand closes round it at any angle of the door. The bar is a part of its own on the door's hinge (always keyed with
     the door): the hand rides on its middle. */
  const LX = -HX - 0.097, LZ = 0.012;
  door.box(steel, 0.05, 0.012, 0.007, -HX - 0.03, 0, 0.0215);
  door.box(gun, 0.074, 0.011, 0.012, -HX - 0.0665, -0.041, LZ);
  door.box(worn, 0.030, 0.005, 0.0135, -HX - 0.066, -0.041, LZ);
  const latch = k.part('handle', HX, AY, BZ + 0.002);
  latch.tubeY(steel, 0.0056, 0.0056, 0.074, LX, 0, LZ, 10);
  latch.tubeY(orange, 0.0078, 0.0078, 0.046, LX, 0.001, LZ, 14);
  for (const y of [-0.016, -0.005, 0.006, 0.017]) latch.tubeY(black, 0.0081, 0.0081, 0.0018, LX, y, LZ, 14);
  latch.tubeY(gun, 0.0086, 0.0086, 0.006, LX, -0.0255, LZ, 12);
  latch.tubeY(gun, 0.0086, 0.0086, 0.006, LX, 0.0275, LZ, 12); latch.tubeY(gun, 0.0058, 0.0084, 0.006, LX, 0.0345, LZ, 12);

  /* ---- the rocket: its pivot is where a hand holds it ---- */
  const PF = 0.43, rk = k.part('rocket', 0, AY, 0.095), olive = K.metal(0x6a7444);
  turn(rk, [[0.001, 0.306 - PF, bore], [0.022, 0.306 - PF, gun], [0.028, 0.340 - PF, gun], [0.022, 0.356 - PF, worn], [0.036, 0.374 - PF, olive],
    [0.038, 0.428 - PF, olive], [0.042, 0.440 - PF, olive], [0.042, 0.545 - PF, brass], [0.0445, 0.551 - PF, brass], [0.0445, 0.565 - PF, olive], [0.0455, 0.572 - PF, olive], [0.0455, 0.628 - PF, hazard],
    [0.044, 0.642 - PF, orange], [0.037, 0.660 - PF, orange], [0.024, 0.677 - PF, steel], [0.009, 0.687 - PF, steel], [0.006, 0.696 - PF, steel], [0.001, 0.698 - PF, steel]], 0, 20);
  rk.ring(black, 0.0422 * R, 0.0015, 0, 0, -(0.48 - PF), 'z', 24);
  for (let i = 0; i < 4; i++) {
    const a = i * TAU / 4 + TAU / 8;
    rk.slab(worn, [[0.365 - PF, -0.0045], [0.425 - PF, -0.0045], [0.405 - PF, 0.0055], [0.368 - PF, 0.0055]], 0.003,
      Math.cos(a) * 0.0405 * R, Math.sin(a) * 0.0405 * R, 0, 0.0006, 0, 0, a - Math.PI / 2);
  }

  return {
    anchors: {
      muzzle: [0, AY, -0.668], port: [0, AY, BZ + 0.01], sight: [SX, SY, 0.075], gripR: [0, -0.052, 0.022], gripL: [0, -0.046, -0.249],
      magwell: [0, AY, BZ + 0.002], rack: [-0.064 * R, AY, BZ + 0.01]
    },
    parts: {
      rocket: { kit: rk, move: [0, -30, 0] },
      breech: { kit: door, rot: [0, 2.45, 0] },
      handle: { kit: latch, rot: [0, 2.45, 0] },
      sight: { kit: sight, rot: [-1.5708, 0, 0] },
      trigger: { kit: trig, rot: [-0.32, 0, 0] }
    },
    lights: { ready }
  };
});
