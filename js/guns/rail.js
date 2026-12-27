'use strict';
/* Scrap Storm: the "Rail Lance" model (contract section 7). A long charged rail rifle, about 0.96 m:
   two parallel rails with glowing copper-wound coils between them, curved power leads, an octagonal shroud with cooling flaps, a heavy layered
   receiver with a left-side charging handle and a breech port on the right, an energy cell under the receiver,
   a slim scope with a coated rear lens, a skeleton stock with a cheek rest, a pistol grip and a fore grip.
   Model space: +X right, +Y up, the gun points down -Z, origin = the top of the pistol grip (web of the hand).
   Side profiles below are [forward, up] in metres (forward = -Z).
   Parts:  bolt (1 = pulled back 70 mm), mag (1 = the cell dropped clear), cell (1 = that cell held aside and tipped), vent (1 = flaps raised), trigger (1 = pulled),
   hammer (the flaps' second hinge: the shot snaps them open).
   Lights: coil (the coils between the rails and the heat slits under the flaps), charge (the two gauges).
   The scope is a short slim tube: aiming fades the gun out for the HUD's scope picture, so the rear lens is solid glass. The `sight` anchor
   is on the scope axis just behind it. The `handle` anchor is the knob of the charging handle. */
(function () {
  const SS = window.SS;

  SS.kit.register('rail', function (k, K) {
    const C = K.C, PI = Math.PI;
    /* neutral machined tones: anodised receiver, worn steel, blued iron, bright edges, tan polymer furniture, copper windings */
    const gun = K.metal(0x353940), steel = K.metal(0x70767d), iron = K.metal(0x23262c), edge = K.metal(0xa9adb0), copper = K.metal(0xa9672f);
    const poly = K.matte(0x1b1c1f), black = K.matte(0x0e0f12), tan = K.matte(0x5c503d), haz = K.matte(C.hazard), red = K.matte(C.red);
    const cyan = K.glow(C.cyan), pale = K.glow(C.pale), glass = K.glow(0x1b6a7c);

    const S = (kit, paint, pts, w, x, bevel) => kit.slab(paint, pts, w, x || 0, 0, 0, bevel || 0);
    /* a flat-shaded prism along the barrel (crisp octagon edges instead of a soft low-poly cylinder) */
    function prism(kit, paint, r0, r1, len, x, y, z, seg, turn) {
      let g = new THREE.CylinderGeometry(r0, r1, len, seg);
      const n = g.toNonIndexed(); g.dispose(); g = n; g.computeVertexNormals();
      g.rotateX(-PI / 2); g.rotateZ(turn || 0); g.translate(x, y, z);
      kit.add(g, paint);
    }
    /* a socket-head screw: a round head with a dark hex recess */
    const screw = (kit, paint, x, u, f, r) => {
      const rr = r || 0.003;
      kit.tubeX(paint, rr, rr, 0.003, x, u, -f, 8);
      kit.tubeX(black, rr * 0.45, rr * 0.45, 0.0032, x, u, -f, 6);
    };
    /* a spun profile with a hard crease at every corner (one lathe per segment) */
    const crisp = (kit, paint, pts, y, z, seg) => { for (let i = 0; i + 1 < pts.length; i++) kit.lathe(paint, [pts[i], pts[i + 1]], 0, y, z, seg || 24); };
    function torus(kit, paint, r, t, x, y, z, seg, ry, rx) {
      const g = new THREE.TorusGeometry(r, t, 5, seg || 20);
      if (ry) g.rotateY(ry); if (rx) g.rotateX(rx);
      g.translate(x, y, z); kit.add(g, paint);
    }
    function cable(kit, paint, r, pts, seg) {
      const c = new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(q[0], q[1], q[2])));
      kit.add(new THREE.TubeGeometry(c, seg || 40, r, 6, false), paint);
    }
    /* milled grooves around a turret or knob (axis 'y' or 'x') */
    function knurl(kit, paint, r, len, x, y, z, axis) {
      for (let i = 0; i < 14; i++) {
        const a = i / 14 * PI * 2;
        if (axis === 'y') kit.box(paint, 0.0016, len, 0.0016, x + Math.cos(a) * r, y, z + Math.sin(a) * r, 0, -a, 0);
        else kit.box(paint, len, 0.0016, 0.0016, x, y + Math.cos(a) * r, z + Math.sin(a) * r, a, 0, 0);
      }
    }

    const AX = 0.045;      /* height of the bore axis */
    const SY = 0.124;      /* height of the scope axis */

    /* ================= receiver: a centre block with bolted cheek plates ================= */
    S(k, gun, [[-0.100, 0.012], [-0.100, 0.066], [-0.084, 0.082], [0.225, 0.082], [0.225, 0.008], [0.207, -0.008], [0.113, -0.008],
      [0.106, 0.004], [-0.030, 0.004]], 0.030, 0, 0.003);
    /* left cheek: upper and lower strips leave the charging-handle slot between them */
    S(k, gun, [[-0.094, 0.052], [-0.094, 0.064], [-0.082, 0.076], [0.212, 0.076], [0.219, 0.068], [0.219, 0.052]], 0.015, -0.0205, 0.003);
    S(k, gun, [[-0.090, 0.016], [-0.090, 0.040], [0.219, 0.040], [0.219, 0.018], [0.212, 0.012], [0.112, 0.012], [0.104, 0.016]], 0.015, -0.0205, 0.003);
    S(k, steel, [[0.087, 0.039], [0.087, 0.053], [0.214, 0.053], [0.214, 0.039]], 0.013, -0.0195, 0.002);
    S(k, steel, [[-0.090, 0.039], [-0.090, 0.053], [-0.007, 0.053], [-0.007, 0.039]], 0.013, -0.0195, 0.002);
    k.box(black, 0.001, 0.011, 0.096, -0.0155, 0.046, -0.040);                               /* the bottom of the slot */
    /* right cheek: the strips leave the breech port */
    S(k, gun, [[-0.094, 0.058], [-0.094, 0.064], [-0.082, 0.076], [0.212, 0.076], [0.219, 0.068], [0.219, 0.058]], 0.015, 0.0205, 0.003);
    S(k, gun, [[-0.090, 0.016], [-0.090, 0.034], [0.219, 0.034], [0.219, 0.018], [0.212, 0.012], [0.112, 0.012], [0.104, 0.016]], 0.015, 0.0205, 0.003);
    S(k, steel, [[0.100, 0.033], [0.100, 0.059], [0.214, 0.059], [0.214, 0.033]], 0.013, 0.0195, 0.002);
    S(k, gun, [[-0.090, 0.033], [-0.090, 0.059], [0.020, 0.059], [0.020, 0.033]], 0.015, 0.0205, 0.002);
    /* inside the breech port (seen when the bolt is back): dark well, the breech ring, a live feed contact */
    k.box(black, 0.001, 0.025, 0.082, 0.0155, 0.046, -0.060);
    k.tube(edge, 0.0082, 0.0082, 0.006, 0.0165, 0.046, -0.097, 10);
    k.tube(black, 0.0045, 0.0045, 0.0064, 0.0165, 0.046, -0.097, 8);
    k.box(cyan, 0.003, 0.003, 0.046, 0.0165, 0.0405, -0.066);
    k.box(steel, 0.004, 0.002, 0.03, 0.0185, 0.0525, -0.07);
    /* pins, screws, a serial plate, the selector and the cell release */
    [[-0.075, 0.066], [0.2, 0.066], [-0.075, 0.024], [0.2, 0.024], [0.13, 0.066]].forEach((q) => { screw(k, steel, -0.0283, q[1], q[0]); screw(k, steel, 0.0283, q[1], q[0]); });
    screw(k, edge, -0.0285, 0.026, 0.030, 0.0048);                                          /* selector pivot */
    k.box(edge, 0.003, 0.006, 0.022, -0.0295, 0.0285, -0.040, 0.35);                        /* selector lever */
    k.box(haz, 0.0008, 0.004, 0.004, -0.0282, 0.034, -0.056);
    k.box(red, 0.0008, 0.004, 0.004, -0.0282, 0.021, -0.056);
    k.box(edge, 0.0008, 0.010, 0.034, -0.0282, 0.027, -0.150);                              /* serial plate */
    k.box(steel, 0.004, 0.016, 0.008, -0.027, 0.004, -0.108, -0.3);                         /* cell release paddle */
    /* top deck: accessory rail with teeth */
    k.box(gun, 0.020, 0.008, 0.224, 0, 0.086, -0.050);
    for (let i = 0; i < 15; i++) k.box(steel, 0.024, 0.0045, 0.0075, 0, 0.0915, 0.052 - i * 0.0145);

    /* ================= pistol grip, trigger guard, trigger ================= */
    S(k, poly, [[-0.006, 0.008], [0.046, 0.008], [0.041, -0.020], [0.034, -0.050], [0.022, -0.098], [-0.030, -0.104], [-0.019, -0.060], [-0.010, -0.026], [-0.016, -0.004]],
      0.032, 0, 0.008);
    [-1, 1].forEach((s) => {                                                                /* tan grip panels */
      S(k, tan, [[-0.008, -0.010], [0.032, -0.012], [0.017, -0.088], [-0.022, -0.092], [-0.012, -0.052]], 0.004, s * 0.0158, 0.0015);
      screw(k, steel, s * 0.0178, -0.026, 0.012, 0.0032);
    });
    for (let i = 0; i < 5; i++) {                                                           /* grip ribs, both sides */
      const u = -0.030 - i * 0.014, f = 0.016 - i * 0.0036;
      k.box(black, 0.0372, 0.0028, 0.028, 0, u - 0.008, -f, 0.25);
    }
    S(k, steel, [[-0.033, -0.101], [0.025, -0.095], [0.025, -0.101], [-0.034, -0.108]], 0.028, 0, 0.002);     /* grip cap */
    S(k, gun, [[0.040, -0.012], [0.050, -0.040], [0.094, -0.040], [0.112, -0.004], [0.107, -0.004], [0.091, -0.0355], [0.0535, -0.0355], [0.045, -0.012]], 0.012, 0, 0.0015);
    const trig = k.part('trigger', 0, 0.003, -0.070);
    S(trig, edge, [[-0.004, 0.002], [0.005, 0.002], [0.0065, -0.012], [0.003, -0.027], [-0.001, -0.027], [0.0015, -0.013]], 0.007, 0, 0.0015);

    /* ================= cell well (what you see when the cell is out) ================= */
    S(k, gun, [[0.111, 0.014], [0.209, 0.014], [0.209, -0.010], [0.203, -0.027], [0.117, -0.023], [0.111, -0.010]], 0.010, -0.021, 0.002);
    S(k, gun, [[0.111, 0.014], [0.209, 0.014], [0.209, -0.010], [0.203, -0.027], [0.117, -0.023], [0.111, -0.010]], 0.010, 0.021, 0.002);
    k.box(gun, 0.034, 0.018, 0.007, 0, -0.016, -0.2055);
    k.box(gun, 0.034, 0.014, 0.007, 0, -0.014, -0.1145);
    k.box(black, 0.033, 0.001, 0.084, 0, -0.0088, -0.160);
    k.box(cyan, 0.004, 0.002, 0.004, -0.008, -0.0098, -0.176);
    k.box(cyan, 0.004, 0.002, 0.004, 0.008, -0.0098, -0.176);

    /* ================= the cell (magazine) ================= */
    /* `cell` carries `mag`: `mag` slides down out of the well, `cell` takes it aside and tips it, so in a reload the hand can hold it up clear of
       the gun with its contacts showing. Both stand at 0 when it is seated. */
    const cell = k.part('cell', 0, -0.008, -0.160), mag = cell.part('mag', 0, 0, 0);
    S(mag, poly, [[-0.034, 0.026], [0.034, 0.026], [0.034, -0.066], [0.026, -0.084], [-0.034, -0.084]], 0.032, 0, 0.004);
    S(mag, steel, [[-0.036, -0.022], [0.036, -0.022], [0.036, -0.029], [-0.036, -0.029]], 0.034, 0, 0.002);            /* top band, sits at the well mouth */
    S(mag, steel, [[-0.037, -0.080], [0.029, -0.080], [0.036, -0.066], [0.039, -0.070], [0.031, -0.090], [-0.040, -0.090]], 0.035, 0, 0.003);   /* base shoe with a toe to pull on */
    for (let i = 0; i < 3; i++) {                                                           /* charge windows, both sides */
      mag.box(cyan, 0.0335, 0.030, 0.008, 0, -0.053, 0.018 - i * 0.015);
    }
    mag.box(cyan, 0.012, 0.030, 0.001, 0, -0.050, -0.0344);                                 /* front window */
    mag.box(haz, 0.0335, 0.008, 0.016, 0, -0.036, -0.021);                                  /* warning label */
    mag.box(black, 0.0338, 0.002, 0.016, 0, -0.036, -0.021);
    mag.box(cyan, 0.014, 0.003, 0.03, 0, 0.0262, 0);                                        /* top contacts (seen while it is in the hand) */

    /* ================= bolt: carrier in the breech port (right), charging handle in the slot (left) ================= */
    const bolt = k.part('bolt', 0, 0.046, 0);
    bolt.tube(edge, 0.0095, 0.0095, 0.086, 0.0165, 0, -0.059, 12);
    bolt.tube(iron, 0.0099, 0.0099, 0.004, 0.0165, 0, -0.088, 12);
    bolt.tube(iron, 0.0099, 0.0099, 0.004, 0.0165, 0, -0.040, 12);
    bolt.box(iron, 0.004, 0.005, 0.022, 0.0252, 0.002, -0.064);                             /* extractor */
    bolt.box(steel, 0.004, 0.009, 0.088, -0.0155, 0, -0.045);                               /* carrier rib riding in the slot */
    bolt.box(edge, 0.026, 0.007, 0.012, -0.025, 0, -0.075);                                 /* handle stem */
    bolt.tubeX(edge, 0.0085, 0.0075, 0.020, -0.045, 0, -0.075, 18);                         /* handle knob */
    bolt.tubeX(iron, 0.0089, 0.0089, 0.003, -0.041, 0, -0.075, 10);
    bolt.tubeX(iron, 0.0086, 0.0086, 0.003, -0.047, 0, -0.075, 10);

    /* ================= shroud ================= */
    prism(k, gun, 0.043, 0.043, 0.010, 0, AX, -0.221, 8, PI / 8);                           /* barrel nut */
    prism(k, gun, 0.040, 0.040, 0.134, 0, AX, -0.290, 8, PI / 8);
    k.tube(steel, 0.031, 0.036, 0.014, 0, AX, -0.364, 24);
    torus(k, iron, 0.0335, 0.0016, 0, AX, -0.364, 28);
    const CH = 0.0262;                                                                      /* centre of a 45 degree face, from the axis */
    [-1, 1].forEach((s) => {
      const rz = -s * PI / 4;
      k.box(black, 0.026, 0.0016, 0.062, s * (CH + 0.0006), AX + CH + 0.0006, -0.299, 0, 0, rz);        /* heat-sink bed under a flap */
      k.box(steel, 0.0015, 0.024, 0.052, s * 0.0372, AX, -0.268);                                       /* side access panel */
      [[0.247, 0.009], [0.289, 0.009], [0.247, -0.009], [0.289, -0.009]].forEach((q) => screw(k, edge, s * 0.0378, AX + q[1], q[0], 0.0022));
      k.box(haz, 0.0012, 0.020, 0.030, s * 0.0372, AX, -0.325);                                         /* warning label */
      k.box(black, 0.0014, 0.004, 0.030, s * 0.0372, AX + 0.004, -0.325);
      k.box(black, 0.0014, 0.004, 0.030, s * 0.0372, AX - 0.004, -0.325);
      k.box(steel, 0.006, 0.006, 0.008, s * 0.018, 0.0845, -0.262);                                     /* hinge lugs */
    });
    k.box(steel, 0.010, 0.004, 0.072, 0, 0.0835, -0.300);                                   /* spine between the flaps */
    k.box(haz, 0.0102, 0.0042, 0.010, 0, 0.0836, -0.339);
    /* cable run, left side, from the receiver to a junction box */
    k.box(steel, 0.010, 0.010, 0.016, -(CH + 0.003), AX - CH - 0.003, -0.336, 0, 0, PI / 4);
    k.box(steel, 0.009, 0.009, 0.010, -(CH + 0.001), AX - CH - 0.003, -0.213, 0, 0, PI / 4);
    k.box(edge, 0.009, 0.003, 0.005, -(CH + 0.0045), AX - CH - 0.0045, -0.275, 0, 0, PI / 4);
    /* power leads: out of the receiver, along the shroud and under the lower rail to the muzzle */
    cable(k, black, 0.0038, [[-0.026, 0.022, -0.205], [-0.036, 0.010, -0.240], [-0.033, 0.012, -0.320], [-0.026, 0.008, -0.368],
      [-0.015, 0.014, -0.400], [-0.0145, 0.015, -0.520], [-0.012, 0.022, -0.580]], 56);
    cable(k, K.matte(0x8e2f22), 0.0022, [[0.026, 0.020, -0.200], [0.035, 0.006, -0.245], [0.033, 0.016, -0.330], [0.018, 0.020, -0.372], [0.011, 0.022, -0.392]], 32);
    [0.400, 0.497].forEach((f) => k.box(steel, 0.006, 0.010, 0.006, -0.0143, 0.0148, -f));  /* cable clips */
    for (let i = 0; i < 6; i++) {                                                           /* copper fins under the flaps */
      [-1, 1].forEach((s) => k.box(copper, 0.022, 0.0012, 0.0022, s * (CH + 0.0016), AX + CH + 0.0016, -0.272 - i * 0.011, 0, 0, -s * PI / 4));
    }
    torus(k, edge, 0.0075, 0.0017, -0.041, AX, -0.221, 16, PI / 2);                          /* front sling loop on the barrel nut */

    /* ================= cooling flaps ================= */
    const pop = k.part('hammer', 0, 0.085, -0.262);                          /* the shot kicks the flaps open */
    const vent = pop.part('vent', 0, 0, 0);
    vent.tubeX(edge, 0.0035, 0.0035, 0.030, 0, 0, 0, 8);
    [-1, 1].forEach((s) => {
      const rz = -s * PI / 4, px = s * (CH + 0.0034), py = AX + CH + 0.0034 - 0.085;
      vent.box(steel, 0.028, 0.004, 0.066, px, py, -0.037, 0, 0, rz);
      vent.box(edge, 0.022, 0.0016, 0.004, s * (CH + 0.0052), py + 0.0018, -0.022, 0, 0, rz);
      vent.box(edge, 0.022, 0.0016, 0.004, s * (CH + 0.0052), py + 0.0018, -0.052, 0, 0, rz);
      vent.box(edge, 0.005, 0.005, 0.012, s * 0.020, -0.001, -0.004);
    });

    /* ================= the rails, the core and the muzzle ================= */
    S(k, steel, [[0.350, 0.012], [0.586, 0.012], [0.603, 0.021], [0.603, 0.031], [0.350, 0.031]], 0.022, 0, 0.004);
    S(k, steel, [[0.350, 0.059], [0.612, 0.059], [0.612, 0.067], [0.594, 0.078], [0.350, 0.078]], 0.022, 0, 0.004);
    k.box(black, 0.0228, 0.006, 0.150, 0, 0.0215, -0.470);                                  /* insulator strips let into the rail sides */
    k.box(black, 0.0228, 0.006, 0.150, 0, 0.0685, -0.470);
    k.tube(iron, 0.0072, 0.0072, 0.226, 0, AX, -0.473, 8);                                  /* core tube the coils sit on */
    [0.455, 0.539].forEach((f) => {                                                         /* clamp bands */
      k.box(gun, 0.003, 0.072, 0.012, -0.0125, AX, -f); k.box(gun, 0.003, 0.072, 0.012, 0.0125, AX, -f);
      k.box(gun, 0.028, 0.003, 0.012, 0, 0.0805, -f); k.box(gun, 0.028, 0.003, 0.012, 0, 0.0095, -f);
      [-1, 1].forEach((s) => { screw(k, edge, s * 0.0143, 0.069, f, 0.0026); screw(k, edge, s * 0.0143, 0.021, f, 0.0026); });
    });
    k.lathe(steel, [[0.0138, 0], [0.0138, 0.016], [0.0118, 0.021], [0.0074, 0.021]], 0, AX, -0.585, 24);       /* muzzle emitter */
    k.lathe(black, [[0.0074, 0.021], [0.0074, 0.003], [0.0001, 0.003]], 0, AX, -0.585, 24);                    /* the bore */
    k.box(red, 0.0232, 0.005, 0.008, 0, 0.0685, -0.574);                                    /* muzzle danger mark */

    /* ================= coils (light) ================= */
    const coil = k.part('coil', 0, 0, 0);
    [0.392, 0.434, 0.476, 0.518, 0.560].forEach((f) => {
      coil.tube(cyan, 0.0158, 0.0158, 0.011, 0, AX, -f, 20);
      torus(k, copper, 0.0162, 0.0014, 0, AX, -f + 0.0027, 16);                             /* windings around the light drum */
      torus(k, copper, 0.0162, 0.0014, 0, AX, -f - 0.0027, 16);
      k.tube(gun, 0.0188, 0.0188, 0.0028, 0, AX, -f + 0.0069, 16);                          /* coil former flanges */
      k.tube(gun, 0.0188, 0.0188, 0.0028, 0, AX, -f - 0.0069, 16);
    });
    [-1, 1].forEach((s) => {
      for (let i = 0; i < 3; i++) coil.box(pale, 0.020, 0.0012, 0.007, s * (CH + 0.0016), AX + CH + 0.0016, -0.279 - i * 0.020, 0, 0, -s * PI / 4);
    });

    /* ================= fore grip ================= */
    S(k, gun, [[0.232, -0.003], [0.336, -0.003], [0.342, 0.010], [0.226, 0.010]], 0.022, 0, 0.003);
    k.box(steel, 0.030, 0.009, 0.048, 0, -0.004, -0.283);
    k.tubeX(edge, 0.0035, 0.0035, 0.034, 0, -0.004, -0.283, 6);
    S(k, tan, [[0.263, -0.006], [0.303, -0.006], [0.305, -0.018], [0.299, -0.084], [0.270, -0.088], [0.262, -0.018]], 0.028, 0, 0.007);
    for (let i = 0; i < 4; i++) k.box(black, 0.0300, 0.004, 0.030, 0, -0.028 - i * 0.014, -0.2835 + i * 0.0008);
    k.box(steel, 0.022, 0.004, 0.028, 0, -0.0885, -0.2845);

    /* ================= scope: a slim compact tube, so the eyepiece does not stand like a dinner plate in front of the eye ================= */
    crisp(k, gun, [[0.0165, -0.038], [0.0205, -0.038], [0.0205, -0.020], [0.0175, -0.012], [0.0175, 0.070], [0.0250, 0.090], [0.0250, 0.138],
      [0.0228, 0.138], [0.0228, 0.092], [0.0160, 0.070], [0.0160, -0.020], [0.0165, -0.038]], SY, 0, 28);
    crisp(k, poly, [[0.0165, -0.050], [0.0212, -0.050], [0.0212, -0.038], [0.0165, -0.038], [0.0165, -0.050]], SY, 0, 28);     /* eyecup */
    torus(k, edge, 0.0188, 0.0008, 0, SY, 0.0505, 24);
    [-0.033, -0.027, 0.074, 0.122, 0.130].forEach((f) => torus(k, iron, f > 0.1 ? 0.0252 : f > 0.05 ? 0.0192 : 0.0207, 0.0008, 0, SY, -f, 20));
    { const g = new THREE.CircleGeometry(0.0228, 20); g.rotateY(PI); g.translate(0, SY, -0.127); k.add(g, glass); }             /* front lens */
    /* rear lens: coated glass that takes the sky's colour (aiming shows the scope picture instead, so it may be solid) */
    { const g = new THREE.SphereGeometry(0.040, 24, 5, 0, PI * 2, 0, 0.41); g.rotateX(PI / 2); g.translate(0, SY, 0.043 - 0.040 + 0.0005); k.add(g, K.metal(0x2c5a72, { rough: 0.07, metal: 0.9, wear: 0, grain: 0 })); }
    torus(k, black, 0.0158, 0.0014, 0, SY, 0.0425, 24);
    k.box(pale, 0.0060, 0.0011, 0.0006, -0.0055, SY + 0.0065, 0.0462, 0, 0, 0.6);                                            /* glint */
    [-0.002, 0.052].forEach((f) => {                                                        /* mount rings */
      crisp(k, steel, [[0.0174, -0.0065], [0.0210, -0.0065], [0.0210, 0.0065], [0.0174, 0.0065], [0.0174, -0.0065]], SY, -f, 24);
      S(k, steel, [[f - 0.0065, 0.089], [f - 0.0065, SY - 0.017], [f + 0.0065, SY - 0.017], [f + 0.0065, 0.089]], 0.022, 0, 0.003);
      k.tubeX(edge, 0.0034, 0.0034, 0.028, 0, 0.097, -f, 10);
      k.box(edge, 0.008, 0.003, 0.009, 0, SY + 0.0212, -f);
    });
    k.tubeY(steel, 0.0072, 0.0080, 0.009, 0, SY + 0.022, -0.025, 12);                        /* elevation turret (between the rings) */
    k.tubeY(edge, 0.0058, 0.0066, 0.004, 0, SY + 0.028, -0.025, 12);
    k.tubeX(steel, 0.0072, 0.0080, 0.009, 0.022, SY, -0.025, 12);                            /* windage turret */
    k.tubeX(edge, 0.0064, 0.0058, 0.004, 0.028, SY, -0.025, 12);
    knurl(k, iron, 0.0064, 0.005, 0, SY + 0.0278, -0.025, 'y');
    knurl(k, iron, 0.0064, 0.005, 0.0278, SY, -0.025, 'x');
    k.box(haz, 0.009, 0.0008, 0.009, 0, SY + 0.0251, -0.105);                                /* zero mark on the bell */

    /* ================= skeleton stock ================= */
    S(k, poly, [[-0.094, 0.044], [-0.094, 0.070], [-0.1212, 0.070], [-0.1308, 0.064], [-0.2748, 0.064], [-0.2748, 0.046], [-0.1308, 0.046]], 0.020, 0, 0.005);
    S(k, gun, [[-0.094, 0.010], [-0.094, 0.028], [-0.2748, -0.040], [-0.2748, -0.058]], 0.014, 0, 0.003);
    S(k, gun, [[-0.1916, 0.050], [-0.182, 0.050], [-0.1996, -0.014], [-0.2092, -0.018]], 0.012, 0, 0.003);
    S(k, steel, [[-0.2716, -0.064], [-0.2716, 0.074], [-0.2796, 0.086], [-0.2884, 0.086], [-0.2884, -0.064]], 0.026, 0, 0.004);
    S(k, poly, [[-0.2876, -0.068], [-0.2876, 0.089], [-0.2948, 0.084], [-0.2972, 0.010], [-0.2948, -0.064]], 0.030, 0, 0.006);
    S(k, tan, [[-0.1388, 0.064], [-0.1428, 0.077], [-0.1508, 0.083], [-0.2284, 0.083], [-0.238, 0.078], [-0.2428, 0.064]], 0.034, 0, 0.010);      /* cheek rest */
    k.tubeX(iron, 0.006, 0.006, 0.030, 0, 0.056, 0.1708, 8);                                 /* cheek rest clamp */
    k.tubeX(iron, 0.0045, 0.0045, 0.024, 0, 0.056, 0.2188, 6);
    k.tubeX(iron, 0.005, 0.005, 0.020, 0, -0.049, 0.2732, 10);
    torus(k, steel, 0.0085, 0.0018, -0.0125, -0.056, 0.2732, 16, PI / 2);                     /* rear sling loop */
    for (let i = 0; i < 9; i++) k.box(black, 0.031, 0.0045, 0.003, 0, 0.066 - i * 0.015, 0.3475);      /* butt pad ribs */
    [0.139, 0.167, 0.247].forEach((z) => k.tubeX(black, 0.0042, 0.0042, 0.0205, 0, 0.055, z, 10));      /* lightening holes in the comb bar */
    for (let i = 0; i < 6; i++) { screw(k, iron, -0.0283, 0.0705, -0.05 + i * 0.045, 0.0018); screw(k, iron, 0.0283, 0.0705, -0.05 + i * 0.045, 0.0018); }                                /* sling pin */

    /* ================= charge gauges (light): one facing the shooter, one on the left cheek ================= */
    const charge = k.part('charge', 0, 0, 0);
    k.box(black, 0.024, 0.0012, 0.019, 0, 0.0745, 0.0925, PI / 4);
    for (let i = 0; i < 4; i++) {
      charge.box(pale, 0.0040, 0.0012, 0.014, -0.0078 + i * 0.0052, 0.0751, 0.0931, PI / 4);
      charge.box(pale, 0.0008, 0.007, 0.006, -0.0284, 0.065, 0.058 - i * 0.008);
    }
    k.box(black, 0.0006, 0.010, 0.034, -0.0282, 0.065, 0.046);

    return {
      anchors: {
        muzzle: [0, AX, -0.610], port: [0.030, 0.048, -0.060], sight: [0, SY, 0.048],
        gripR: [0, -0.050, 0.000], gripL: [0, -0.046, -0.2835], magwell: [0, -0.024, -0.160], rack: [-0.046, 0.046, -0.075], handle: [-0.046, 0.046, -0.075]
      },
      parts: {
        bolt: { kit: bolt, move: [0, 0, 0.070] },
        cell: { kit: cell, move: [-0.100, -0.060, 0.060], rot: [0.40, 0, 0.35] },
        mag: { kit: mag, move: [0, -0.360, 0.012] },
        vent: { kit: vent, rot: [0.45, 0, 0] },
        hammer: { kit: pop, rot: [0.28, 0, 0] },
        trigger: { kit: trig, rot: [-0.30, 0, 0] }
      },
      lights: { coil: coil, charge: charge }
    };
  });
})();
