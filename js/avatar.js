'use strict';
/* The co-op teammate: a scrapper in armour with a jump kit on the back and a grapple launcher on the left wrist.
   Model space: faces -Z, origin between the feet, about 1.82 tall. Registered ids:
     'avatar' (cyan lamps, blue steel plate), 'avatar2' (green lamps, sea-green plate): the second mate,
     'avatar:foe' (the duel opponent: pale plate that stands out on a dark floor, white lamps that mates.js tints),
     'avatar:gun:<weaponId>': a light third-person gun, one mesh each, origin at the grip, anchors muzzle and left.
   Parts: torso (pivot at the hips), head, armR (one piece, posed holding the gun), armL + foreL (two-bone solve),
   legR + shinR, legL + shinL. Ten draw calls: one mesh a part, plus the lamps on the helmet.
   animate(model, s, dt): s = { move 0..1, speed (m/s, optional), sliding, wallrun -1/0/1, grappling, air, aim (pitch),
   fire 0..1, down, ads, reloading, hook: {x,y,z} grapple direction in model space (optional), gun: the held gun's model (optional),
   gunId: its weapon id (optional: aiming height and the launcher's shoulder carry depend on it), gunL: a second gun hung on
   foreL (the Twin Rivets): the left arm then mirrors the right. }. */
(function () {
  const SS = window.SS;

  const HIP = 0.93, THIGH = 0.41, SHIN = 0.42, FOOT = 0.10;
  const SH_Y = 0.45, SH_X = 0.215;                        /* shoulders, above the hips */
  const UPPER = 0.29, FORE = 0.335;                       /* left arm: shoulder to elbow, elbow to the middle of the palm */
  const HAND = [-0.075, -0.215, -0.31];                   /* right palm from the right shoulder, gun level */

  /* ---------- shared shape tools: swept superellipse cross-sections, so the body is curved, never boxes ---------- */
  function tools(k) {
    const M = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), DOWN = new THREE.Vector3(0, -1, 0), ONE = new THREE.Vector3(1, 1, 1);
    /* a ring is [y, halfX, halfZ, centreX, centreZ, squareness]; angle 0 = +X (right), -PI/2 = front */
    function pt(r, a, grow) {
      const c = Math.cos(a), s = Math.sin(a), e = 2 / (r[5] || 2.4);
      return [(r[3] || 0) + (r[1] + grow) * Math.sign(c) * Math.pow(Math.abs(c), e), r[0], (r[4] || 0) + (r[2] + grow) * Math.sign(s) * Math.pow(Math.abs(s), e)];
    }
    const tri = (v, a, b, c) => v.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    const quad = (v, a, b, c, d) => { tri(v, a, b, c); tri(v, a, c, d); };
    function mesh(t, paint, v, m) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      g.computeVertexNormals();
      t.add(g, paint, m);
    }
    /* a closed form through the rings (y rising); caps dome out by cap0 / cap1 */
    function loft(t, paint, rings, seg, cap0, cap1, m) {
      if (seg > 8) seg -= 2;
      const rows = rings.map((r) => { const row = []; for (let j = 0; j < seg; j++) row.push(pt(r, j / seg * Math.PI * 2, 0)); return row; });
      const v = [], n = rows.length - 1;
      for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) quad(v, rows[i][j], rows[i + 1][j], rows[i + 1][(j + 1) % seg], rows[i][(j + 1) % seg]);
      const c0 = [rings[0][3] || 0, rings[0][0] - (cap0 || 0), rings[0][4] || 0], c1 = [rings[n][3] || 0, rings[n][0] + (cap1 || 0), rings[n][4] || 0];
      for (let j = 0; j < seg; j++) { if (cap0 !== null) tri(v, c0, rows[0][j], rows[0][(j + 1) % seg]); if (cap1 !== null) tri(v, c1, rows[n][(j + 1) % seg], rows[n][j]); }
      mesh(t, paint, v, m);
    }
    /* a curved armour plate standing `off` above the rings, `th` thick, over the angles mid +- half */
    function shell(t, paint, rings, mid, half, steps, off, th, m) {
      steps = Math.max(3, Math.round(steps * 0.7));
      const make = (grow) => rings.map((r) => { const row = []; for (let j = 0; j <= steps; j++) row.push(pt(r, mid - half + 2 * half * j / steps, grow)); return row; });
      const a = make(off), b = make(off + th), v = [], n = rings.length - 1, s = steps;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < s; j++) quad(v, b[i][j], b[i + 1][j], b[i + 1][j + 1], b[i][j + 1]);   /* the inner face lies on the body: never built */
        quad(v, a[i][0], a[i + 1][0], b[i + 1][0], b[i][0]);
        quad(v, a[i][s], b[i][s], b[i + 1][s], a[i + 1][s]);
      }
      for (let j = 0; j < s; j++) {
        quad(v, a[n][j], a[n][j + 1], b[n][j + 1], b[n][j]);
        quad(v, a[0][j], b[0][j], b[0][j + 1], a[0][j + 1]);
      }
      mesh(t, paint, v, m);
    }
    /* a frame for a limb that starts at `from` and points at `to` (rings then run from y = -length up to y = 0) */
    function aim(from, to) {
      V.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]).normalize();
      return M.compose(new THREE.Vector3(from[0], from[1], from[2]), Q.setFromUnitVectors(DOWN, V), ONE).clone();
    }
    const cyl = (t, paint, r0, r1, len, x, y, z, rx, ry, rz, seg) => t.tubeY(paint, r0, r1, len, x, y, z, Math.min(seg || 8, 8), rx, ry, rz);
    /* leaner than the kit's own balls, hoses and rounded blocks: this body has a small budget */
    const ball = (t, paint, r, x, y, z, sx, sy, sz) => {
      const g = new THREE.SphereGeometry(r, 8, 5);
      g.scale(sx || 1, sy || 1, sz || 1); g.translate(x, y, z); t.add(g, paint);
    };
    const hose = (t, paint, pts, r, sides) => {
      const c = new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(q[0], q[1], q[2])), false, 'centripetal');
      t.add(new THREE.TubeGeometry(c, (pts.length - 1) * 2, r, sides || 4, false), paint);
    };
    /* a block with cut corners: eight-sided in plan, its top and bottom edges chamfered (60 triangles) */
    const block = (t, paint, sx, sy, sz, c, x, y, z, rx, ry, rz) => {
      if (Math.min(sx, sy, sz) < 0.027) { t.box(paint, sx, sy, sz, x, y, z, rx, ry, rz); return; }   /* too thin to see a chamfer */
      const X = sx / 2, Y = sy / 2, Z = sz / 2, b = Math.min(c, X * 0.8, Y * 0.8, Z * 0.8);
      const ring = (yy, ix) => [[X - ix, yy, -Z + b], [X - ix, yy, Z - b], [X - b, yy, Z - ix], [-X + b, yy, Z - ix], [-X + ix, yy, Z - b], [-X + ix, yy, -Z + b], [-X + b, yy, -Z + ix], [X - b, yy, -Z + ix]];
      const rows = [ring(-Y, b), ring(-Y + b, 0), ring(Y - b, 0), ring(Y, b)], v = [];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 8; j++) quad(v, rows[i][j], rows[i + 1][j], rows[i + 1][(j + 1) % 8], rows[i][(j + 1) % 8]);
      for (let j = 1; j < 7; j++) { tri(v, rows[0][0], rows[0][j], rows[0][j + 1]); tri(v, rows[3][0], rows[3][j + 1], rows[3][j]); }
      mesh(t, paint, v, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(1, 1, 1)));
    };
    return { loft, shell, aim, cyl, ball, hose, block };
  }

  function build(pal) {
    return function (k, K) {
      k.own();                                             /* own materials: mates.js rims, tints and flashes each one */
      const T = tools(k), loft = T.loft, shell = T.shell, aim = T.aim, cyl = T.cyl, ball = T.ball, hose = T.hose, block = T.block, PI = Math.PI;
      const P = (hex, rough, metal, wear, grain) => K.matte(hex, { rough, metal, wear, grain });
      const cloth = P(pal.cloth, 0.93, 0, 0.3, 1), strap = P(0x1a1b22, 0.8, 0.02, 0.45, 1), rubber = P(0x15161c, 0.6, 0.02, 0.3, 1),
        plate = P(pal.plate, 0.34, 0.6, 0.9, 3), plate2 = P(pal.plate2, 0.3, 0.65, 0.85, 3), iron = P(0x30343f, 0.4, 0.6, 0.7, 3),
        steel = P(0xb4bbc8, 0.26, 0.8, 0.5, 3), hazard = P(0xf0b41a, 0.5, 0.12, 0.8, 1), pouch = P(pal.pouch, 0.88, 0, 0.45, 1),
        hole = P(0x07070b, 0.95, 0, 0, 0), lamp = K.glow(pal.lamp);

      /* ================= torso (origin: the hips) ================= */
      const torso = k.part('torso', 0, HIP, 0);
      const BODY = [[-0.085, 0.105, 0.085], [-0.02, 0.165, 0.112], [0.06, 0.148, 0.102], [0.13, 0.132, 0.094], [0.22, 0.15, 0.102],
        [0.32, 0.178, 0.122, 0, -0.006], [0.43, 0.192, 0.126, 0, -0.004], [0.51, 0.168, 0.102, 0, 0.004], [0.565, 0.085, 0.07, 0, 0.006]];
      loft(torso, cloth, BODY, 14, 0.02, 0.02);
      const chest = [BODY[4], BODY[5], BODY[6], [0.495, 0.175, 0.11, 0, 0]];
      shell(torso, plate, chest, -PI / 2, 1.02, 8, 0.008, 0.022);                                             /* breastplate */
      shell(torso, plate2, [[0.355, 0.182, 0.124, 0, -0.006], [0.43, 0.192, 0.126, 0, -0.004], [0.47, 0.182, 0.116, 0, 0]], -PI / 2, 0.42, 4, 0.031, 0.008);   /* raised sternum plate */
      shell(torso, plate, chest, PI / 2, 0.95, 6, 0.008, 0.02);                                               /* back plate */
      shell(torso, iron, [[0.115, 0.134, 0.095], [0.165, 0.14, 0.098]], -PI / 2, 1.15, 6, 0.008, 0.012);      /* belly lames */
      shell(torso, iron, [[0.17, 0.142, 0.099], [0.218, 0.15, 0.102]], -PI / 2, 1.1, 6, 0.012, 0.012);
      for (const s of [-1, 1]) {
        shell(torso, plate, [[0.2, 0.147, 0.1], [0.3, 0.172, 0.118], [0.36, 0.184, 0.124]], s > 0 ? 0 : PI, 0.5, 3, 0.006, 0.014);   /* side plates */
        hose(torso, strap, [[s * 0.115, 0.36, -0.15], [s * 0.125, 0.5, -0.118], [s * 0.12, 0.563, 0.0], [s * 0.12, 0.5, 0.12], [s * 0.11, 0.38, 0.15]], 0.02, 5);
        block(torso, steel, 0.034, 0.026, 0.012, 0.004, s * 0.117, 0.455, -0.146, -0.35, 0, 0);              /* buckles */
        block(torso, pouch, 0.075, 0.1, 0.055, 0.018, s * 0.178, -0.015, -0.03, 0, s * -0.55, 0);            /* hip pouches */
        block(torso, strap, 0.078, 0.024, 0.06, 0.006, s * 0.18, 0.025, -0.031, 0, s * -0.55, 0);
      }
      for (let i = -1; i <= 1; i++) {                                                                         /* cell pouches across the belly of the rig */
        block(torso, pouch, 0.06, 0.092, 0.04, 0.012, i * 0.068, 0.262, -0.142 + Math.abs(i) * 0.014, 0.08, i * -0.25, 0);
        block(torso, strap, 0.063, 0.022, 0.045, 0.006, i * 0.068, 0.305, -0.142 + Math.abs(i) * 0.014, 0.08, i * -0.25, 0);
      }
      shell(torso, strap, [[0.025, 0.156, 0.108], [0.072, 0.147, 0.102]], 0, PI, 14, 0.006, 0.012);           /* belt */
      block(torso, steel, 0.062, 0.042, 0.016, 0.006, 0, 0.048, -0.12, 0, 0, 0);
      loft(torso, strap, [[0.54, 0.078, 0.072, 0, 0.008], [0.6, 0.062, 0.06, 0, 0.004], [0.635, 0.056, 0.056]], 12, 0, 0);   /* neck gaiter */
      shell(torso, plate, [[0.538, 0.082, 0.076, 0, 0.008], [0.578, 0.072, 0.07, 0, 0.006]], PI / 2, 2.1, 10, 0.006, 0.014);   /* collar guard */
      /* the jump kit: a shaped pack, a cross tank, two vectoring nozzles */
      loft(torso, iron, [[0.13, 0.075, 0.045, 0, 0.185, 4], [0.18, 0.115, 0.065, 0, 0.19, 4], [0.42, 0.125, 0.07, 0, 0.19, 4], [0.49, 0.095, 0.05, 0, 0.175, 4]], 14, 0.012, 0.015);
      shell(torso, plate, [[0.2, 0.115, 0.065, 0, 0.19, 4], [0.4, 0.125, 0.07, 0, 0.19, 4]], PI / 2, 0.85, 6, 0.006, 0.012);
      shell(torso, hazard, [[0.32, 0.12, 0.068, 0, 0.19, 4], [0.355, 0.122, 0.069, 0, 0.19, 4]], PI / 2, 0.86, 6, 0.019, 0.003);
      for (let i = 0; i < 3; i++) block(torso, hole, 0.11, 0.011, 0.008, 0.003, 0, 0.235 + i * 0.024, 0.277, 0, 0, 0);
      torso.tubeX(steel, 0.038, 0.038, 0.22, 0, 0.495, 0.185, 10);
      for (const s of [-1, 1]) {
        ball(torso, steel, 0.038, s * 0.11, 0.495, 0.185, 0.6, 1, 1);
        torso.tubeX(strap, 0.042, 0.042, 0.022, s * 0.062, 0.495, 0.185, 10);
        cyl(torso, plate2, 0.042, 0.048, 0.19, s * 0.162, 0.29, 0.2, -0.22, 0, s * 0.16, 12);                  /* thruster body */
        cyl(torso, iron, 0.05, 0.05, 0.022, s * 0.162, 0.29, 0.2, -0.22, 0, s * 0.16, 12);
        cyl(torso, iron, 0.036, 0.056, 0.07, s * 0.183, 0.17, 0.228, -0.22, 0, s * 0.16, 12);                  /* bell */
        cyl(torso, hole, 0.044, 0.044, 0.004, s * 0.189, 0.134, 0.236, -0.22, 0, s * 0.16, 12);
        ball(torso, plate2, 0.042, s * 0.141, 0.384, 0.179, 1, 0.7, 1);
        hose(torso, rubber, [[s * 0.09, 0.15, 0.2], [s * 0.15, 0.08, 0.16], [s * 0.14, 0.02, 0.1]], 0.012, 4);
      }
      cyl(torso, iron, 0.004, 0.007, 0.16, -0.1, 0.56, 0.19, -0.15, 0, 0.1, 6);                                /* whip aerial */
      for (const s of [-1, 1]) {                                                                              /* who is that: lamp strips, front and back */
        block(torso, lamp, 0.022, 0.15, 0.012, 0.004, s * 0.078, 0.315, 0.273, 0, 0, s * 0.1);
        block(torso, lamp, 0.075, 0.018, 0.012, 0.004, s * 0.092, 0.43, -0.152, -0.05, s * -0.35, s * 0.25);
      }

      /* ================= head (origin: the neck) ================= */
      const head = torso.part('head', 0, 0.6, 0);
      const HELM = [[0.028, 0.07, 0.082, 0, -0.006], [0.075, 0.096, 0.11, 0, -0.008], [0.14, 0.11, 0.126], [0.2, 0.108, 0.124, 0, 0.004], [0.25, 0.086, 0.1, 0, 0.006], [0.278, 0.05, 0.062, 0, 0.008]];
      loft(head, plate, HELM, 14, 0.008, 0.012);
      shell(head, hole, [[0.096, 0.101, 0.115, 0, -0.007], [0.14, 0.11, 0.126], [0.166, 0.11, 0.126]], -PI / 2, 1.2, 10, 0.002, 0.004);    /* visor recess */
      shell(head, lamp, [[0.122, 0.106, 0.121, 0, -0.003], [0.14, 0.11, 0.126], [0.152, 0.11, 0.126]], -PI / 2, 0.98, 10, 0.008, 0.003);   /* visor */
      shell(head, iron, [[0.17, 0.11, 0.126], [0.2, 0.108, 0.124, 0, 0.004]], -PI / 2, 1.45, 10, 0.006, 0.016);                            /* brow */
      shell(head, iron, [[0.04, 0.078, 0.09, 0, -0.008], [0.072, 0.095, 0.108, 0, -0.008], [0.106, 0.104, 0.118, 0, -0.005]], -PI / 2, 0.8, 8, 0.008, 0.016);   /* mouth guard */
      for (let i = -1; i <= 1; i++) block(head, hole, 0.01, 0.034, 0.008, 0.003, i * 0.018, 0.07, -0.134 + Math.abs(i) * 0.004, 0.18, i * -0.2, 0);
      for (const s of [-1, 1]) {
        cyl(head, plate2, 0.027, 0.03, 0.045, s * 0.068, 0.058, -0.103, PI / 2 - 0.25, 0, s * -0.55, 12);      /* filter canisters */
        cyl(head, hole, 0.019, 0.019, 0.004, s * 0.08, 0.052, -0.124, PI / 2 - 0.25, 0, s * -0.55, 12);
        head.tubeX(iron, 0.046, 0.046, 0.026, s * 0.11, 0.13, 0.006, 10);                                       /* ear pods */
        head.tubeX(steel, 0.02, 0.02, 0.008, s * 0.127, 0.13, 0.006, 10);
        block(head, lamp, 0.006, 0.01, 0.026, 0.002, s * 0.129, 0.155, 0.006, 0, 0, 0);
      }
      hose(head, hazard, [[0, 0.199, -0.128], [0, 0.262, -0.09], [0, 0.293, 0.008], [0, 0.262, 0.1], [0, 0.19, 0.128]], 0.012, 4);   /* crest */
      block(head, lamp, 0.05, 0.012, 0.008, 0.003, 0, 0.1, 0.124, 0, 0, 0);                                    /* rear lamp */

      /* ================= arms ================= */
      const sleeve = (len, r0, r1) => [[-len, r1, r1], [-len * 0.42, (r0 + r1) / 2 + 0.008, (r0 + r1) / 2 + 0.006], [0, r0 * 0.96, r0 * 0.96]];
      const bracer = (len, r) => [[-len * 0.9, r * 0.74, r * 0.78], [-len * 0.55, r * 0.93, r * 0.93], [-len * 0.14, r, r]];
      const pauldron = [[-0.085, 0.072, 0.074], [-0.02, 0.083, 0.086], [0.035, 0.07, 0.075], [0.062, 0.035, 0.045]];
      /* a gloved fist: wrist cuff, palm, knuckle guard, four curled fingers, thumb */
      const fist = (t, m, s) => {
        const add = (g, paint, x, y, z, rx, ry, rz) => {
          const L = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(1, 1, 1));
          t.add(g, paint, L.premultiply(m));
        };
        loft(t, rubber, [[-0.095, 0.026, 0.036], [-0.06, 0.031, 0.045], [-0.02, 0.028, 0.038], [0.012, 0.026, 0.032]], 8, 0.012, 0, m);
        add(new THREE.BoxGeometry(0.014, 0.038, 0.076), plate, s * 0.031, -0.055, 0, 0, 0, s * 0.08);
        for (let i = 0; i < 4; i++) {
          const z = -0.031 + i * 0.0208;
          add(new THREE.CylinderGeometry(0.0095, 0.0105, 0.04, 6, 1, true), rubber, s * 0.012, -0.099, z, 0, 0, s * 1.15);
          add(new THREE.CylinderGeometry(0.0088, 0.0095, 0.03, 6, 1, true), rubber, s * -0.014, -0.096, z, 0, 0, s * 2.6);
        }
        add(new THREE.CylinderGeometry(0.011, 0.015, 0.055, 6, 1, true), rubber, s * -0.016, -0.055, -0.042, -0.45, 0, s * 0.3);
      };
      const shoulder = (t, s, paint, big) => {
        ball(t, cloth, 0.066, 0, 0, 0);
        shell(t, paint, pauldron.map((r) => [r[0], r[1] * big, r[2] * big, s * 0.006, 0]), s > 0 ? 0 : PI, 1.55, 8, 0.004, 0.014);
        shell(t, iron, [[-0.122, 0.064, 0.066], [-0.082, 0.072 * big, 0.074 * big]], s > 0 ? 0 : PI, 1.3, 6, 0.004, 0.01);
      };
      /* right arm: one piece, bent round the gun */
      const armR = torso.part('armR', SH_X, SH_Y, 0);
      {
        const E = [0.05, -0.27, -0.015], H = HAND, d = [H[0] - E[0], H[1] - E[1], H[2] - E[2]], l = Math.hypot(d[0], d[1], d[2]);
        const W = [E[0] + d[0] * (1 - 0.066 / l), E[1] + d[1] * (1 - 0.066 / l), E[2] + d[2] * (1 - 0.066 / l)];
        shoulder(armR, 1, plate, 1);
        block(armR, lamp, 0.014, 0.05, 0.06, 0.004, 0.092, -0.01, 0, 0, 0, 0.3);
        const up = aim([0, 0, 0], E), lu = Math.hypot(E[0], E[1], E[2]), fm = aim(E, W), lf = Math.hypot(W[0] - E[0], W[1] - E[1], W[2] - E[2]);
        loft(armR, cloth, sleeve(lu, 0.062, 0.047), 12, null, null, up);
        ball(armR, cloth, 0.05, E[0], E[1], E[2]);
        ball(armR, iron, 0.047, E[0] + 0.012, E[1] - 0.008, E[2] + 0.018);
        loft(armR, cloth, sleeve(lf, 0.05, 0.034), 12, null, null, fm);
        shell(armR, plate, bracer(lf, 0.052), 0.35, 1.9, 8, 0.004, 0.011, fm);
        fist(armR, aim(W, H), 1);
      }
      /* left arm: two bones hanging at rest, solved onto the gun or the rope every frame */
      const armL = torso.part('armL', -SH_X, SH_Y, 0);
      shoulder(armL, -1, hazard, 1.14);                                   /* the one hazard accent */
      block(armL, lamp, 0.014, 0.05, 0.06, 0.004, -0.104, -0.01, 0, 0, 0, -0.3);
      loft(armL, cloth, sleeve(UPPER, 0.062, 0.047), 12, null, null);
      shell(armL, plate, [[-0.22, 0.052, 0.052], [-0.13, 0.059, 0.059]], PI, 1.5, 6, 0.003, 0.01);
      const foreL = armL.part('foreL', 0, -UPPER, 0);
      ball(foreL, cloth, 0.05, 0, 0, 0);
      ball(foreL, iron, 0.047, -0.01, 0, 0.018);
      loft(foreL, cloth, sleeve(FORE - 0.066, 0.05, 0.034), 12, null, null);
      shell(foreL, plate, bracer(FORE - 0.066, 0.053), PI, 1.9, 8, 0.004, 0.011);
      {
        /* grapple launcher: a drum of cable, a barrel along the forearm, a three-tooth hook at the wrist */
        const x = -0.078;
        block(foreL, iron, 0.042, 0.17, 0.062, 0.016, x + 0.004, -0.13, 0, 0, 0, 0);
        foreL.tubeX(steel, 0.036, 0.036, 0.03, x - 0.022, -0.085, 0, 10);
        foreL.tubeX(rubber, 0.028, 0.028, 0.04, x - 0.022, -0.085, 0, 8);
        cyl(foreL, plate2, 0.022, 0.024, 0.1, x - 0.012, -0.22, 0, 0, 0, 0, 12);
        cyl(foreL, iron, 0.027, 0.027, 0.018, x - 0.012, -0.265, 0, 0, 0, 0, 12);
        cyl(foreL, steel, 0.009, 0.009, 0.05, x - 0.012, -0.295, 0, 0, 0, 0, 8);
        for (let i = 0; i < 3; i++) {
          const a = i * PI * 2 / 3, cx = Math.cos(a), cz = Math.sin(a);
          hose(foreL, steel, [[x - 0.012 + cx * 0.008, -0.31, cz * 0.008], [x - 0.012 + cx * 0.033, -0.325, cz * 0.033], [x - 0.012 + cx * 0.026, -0.29, cz * 0.026]], 0.006, 4);
        }
      }
      fist(foreL, new THREE.Matrix4().makeTranslation(0, -(FORE - 0.066), 0), -1);

      /* ================= legs (origin: the hip joint; the shin's: the knee) ================= */
      const legs = {};
      for (const [S, s] of [['R', 1], ['L', -1]]) {
        const leg = k.part('leg' + S, s * 0.098, HIP, 0);
        legs['leg' + S] = leg;
        const thigh = [[-THIGH, 0.056, 0.06], [-0.3, 0.064, 0.068], [-0.14, 0.082, 0.087, s * 0.004, 0], [-0.02, 0.085, 0.092], [0.04, 0.065, 0.075]];
        loft(leg, cloth, thigh, 10, 0, 0.02);
        shell(leg, plate, [[-0.33, 0.062, 0.066], [-0.22, 0.073, 0.077], [-0.09, 0.084, 0.09, s * 0.002, 0]], -PI / 2 + s * 0.45, 0.95, 6, 0.006, 0.014);
        shell(leg, strap, [[-0.29, 0.065, 0.069], [-0.255, 0.069, 0.073]], 0, PI, 10, 0.003, 0.007);
        if (s > 0) block(leg, pouch, 0.045, 0.13, 0.085, 0.018, 0.098, -0.17, 0.0, 0, 0, 0.05);            /* a tool pouch on the right thigh */
        else { block(leg, iron, 0.032, 0.17, 0.052, 0.012, -0.092, -0.19, 0.01, 0, 0, -0.05); cyl(leg, steel, 0.012, 0.012, 0.09, -0.098, -0.07, 0.01, 0, 0, 0, 8); }
        const shin = leg.part('shin' + S, 0, -THIGH, 0);
        legs['shin' + S] = shin;
        ball(shin, cloth, 0.058, 0, 0, 0);
        loft(shin, cloth, [[-SHIN + 0.03, 0.043, 0.047], [-0.25, 0.052, 0.056, 0, 0.006], [-0.11, 0.064, 0.072, 0, 0.012], [0, 0.055, 0.058]], 12, 0, 0);
        block(shin, lamp, 0.01, 0.11, 0.016, 0.004, s * 0.067, -0.2, 0.004, 0, 0, s * -0.06);
        shell(shin, plate2, [[-0.065, 0.058, 0.062], [-0.01, 0.062, 0.068], [0.055, 0.052, 0.056]], -PI / 2, 1.0, 6, 0.01, 0.018);   /* knee cap */
        shell(shin, plate, [[-0.34, 0.048, 0.053], [-0.2, 0.058, 0.064, 0, 0.004], [-0.08, 0.062, 0.07, 0, 0.008]], -PI / 2, 1.25, 8, 0.008, 0.013);
        shell(shin, strap, [[-0.22, 0.056, 0.062, 0, 0.006], [-0.19, 0.058, 0.066, 0, 0.008]], PI / 2, 1.6, 6, 0.003, 0.008);
        const F = -SHIN - FOOT;                                                                                 /* the floor */
        loft(shin, rubber, [[F, 0.064, 0.135, 0, -0.038, 3], [F + 0.035, 0.066, 0.138, 0, -0.038, 3]], 16, 0, 0);    /* sole */
        loft(shin, strap, [[F + 0.03, 0.06, 0.128, 0, -0.036, 2.8], [F + 0.068, 0.058, 0.115, 0, -0.03, 2.6], [F + 0.1, 0.054, 0.075, 0, -0.004], [F + 0.19, 0.056, 0.066, 0, 0.002]], 12, 0, 0.008);
        shell(shin, iron, [[F + 0.033, 0.061, 0.129, 0, -0.036, 2.8], [F + 0.068, 0.059, 0.116, 0, -0.03, 2.6]], -PI / 2, 0.85, 6, 0.004, 0.01);   /* toe cap */
        shell(shin, steel, [[F + 0.112, 0.055, 0.072, 0, -0.004], [F + 0.138, 0.057, 0.069]], 0, PI, 10, 0.003, 0.006);   /* boot buckle strap */
      }

      return {
        anchors: { handR: [SH_X + HAND[0], HIP + SH_Y + HAND[1], HAND[2]], hook: [-SH_X - 0.09, HIP + SH_Y - UPPER - 0.3, 0], head: [0, HIP + 0.74, 0] },
        parts: {
          torso: { kit: torso, rot: [-0.6, 0, 0] }, head: { kit: head, rot: [0.6, 0, 0] }, armR: { kit: armR, rot: [1, 0, 0] },
          armL: { kit: armL, rot: [1, 0, 0] }, foreL: { kit: foreL, rot: [1.4, 0, 0] },
          legR: { kit: legs.legR, rot: [1, 0, 0] }, legL: { kit: legs.legL, rot: [-1, 0, 0] },
          shinR: { kit: legs.shinR, rot: [-1.4, 0, 0] }, shinL: { kit: legs.shinL, rot: [-1.4, 0, 0] }
        },
        lights: {},
        grip: HAND,                                        /* where a held gun's origin goes, in armR's space */
        foreLen: FORE,                                     /* elbow to palm: where a second gun sits, in foreL's space */
        rope: [-0.09, -0.31, 0],                           /* where the rope leaves the wrist launcher, in foreL's space */
        jets: [[0.19, 0.125, 0.238], [-0.19, 0.125, 0.238]],   /* the two nozzle mouths, in the torso's space */
        animate
      };
    };
  }

  /* ---------- posing (no allocations: everything below reuses these) ---------- */
  const u = new THREE.Vector3(), perp = new THREE.Vector3(), pole = new THREE.Vector3(), dirU = new THREE.Vector3(), dirF = new THREE.Vector3();
  const bx = new THREE.Vector3(), by = new THREE.Vector3(), bz = new THREE.Vector3(), target = new THREE.Vector3(), tmp = new THREE.Vector3();
  const basis = new THREE.Matrix4(), qU = new THREE.Quaternion(), qF = new THREE.Quaternion(), qT = new THREE.Quaternion();
  const qG = new THREE.Quaternion(), eG = new THREE.Euler(0, 0, 0, 'YXZ');
  /* how the gun arm is raised from the hip to the eye: [pitch up, turn inward] in radians. The gun itself stays level. */
  const AIM = { pistol: [0.9, 0.3], smg: [0.93, 0.3], shotgun: [0.93, 0.3], rail: [0.8, 0.3], launcher: [0.82, -0.1] };
  const SHOULDERED = [0.62, -0.14];                        /* the launcher rides on the right shoulder even when not aiming */
  const SLIDING = [0.5, 0.05];                             /* in a slide the gun is held up over the knees, where it can be seen */

  /* a limb built hanging down -Y with its joint bending toward +Z: the rotation that sends it along dir, bending toward pl */
  function limbQuat(dir, pl, out) {
    by.copy(dir).negate();
    bz.copy(pl).addScaledVector(dir, -pl.dot(dir)).normalize();
    bx.crossVectors(by, bz);
    return out.setFromRotationMatrix(basis.makeBasis(bx, by, bz));
  }
  /* two bones from the node `up` (shoulder) to the point `to` in the torso's space */
  function reach(up, low, to) {
    u.copy(to).sub(up.position);
    let d = u.length();
    u.divideScalar(d || 1);
    d = Math.max(Math.abs(UPPER - FORE) + 0.02, Math.min(UPPER + FORE - 0.004, d));
    pole.set(-0.75, -0.6, 0.25).normalize();
    perp.copy(pole).addScaledVector(u, -pole.dot(u)).normalize();
    const c = Math.max(-1, Math.min(1, (UPPER * UPPER + d * d - FORE * FORE) / (2 * UPPER * d)));
    dirU.copy(u).multiplyScalar(c).addScaledVector(perp, Math.sqrt(1 - c * c));
    dirF.copy(u).multiplyScalar(d).addScaledVector(dirU, -UPPER).normalize();
    limbQuat(dirU, pole, qU);
    limbQuat(dirF, pole, qF);
    up.quaternion.copy(qU);
    low.quaternion.copy(qT.copy(qU).invert().multiply(qF));
  }

  const ease = (a, b, rate, dt) => a + (b - a) * Math.min(1, rate * dt);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v || 0);
  /* the pose numbers that are eased from one stance to the next */
  const KEYS = ['hipY', 'lean', 'roll', 'twist', 'adsK', 'relK', 'aR', 'aL', 'bR', 'bL', 'zR', 'zL', 'nod', 'armX', 'gunUp', 'downK', 'ropeK', 'upP', 'upY'];

  /* how far below the hip joint the lowest point of a boot is: the sole is long, so a tilted shin drops a toe or a heel */
  function legDrop(a, b) {
    const t = a + b;
    return THIGH * Math.cos(a) + (SHIN + FOOT) * Math.cos(t) + Math.max(0.1 * Math.sin(t), -0.176 * Math.sin(t));
  }

  function animate(model, s, dt) {
    const P = model.parts;
    let A = model.anim;
    if (!A) { A = model.anim = { phase: 0, t: 0, fresh: true, cur: {}, want: {} }; for (const n of KEYS) A.cur[n] = A.want[n] = 0; }
    A.t += dt;
    const w = A.want, c = A.cur, move = clamp(s.move, 0, 1), pitch = clamp(s.aim, -1.35, 1.35);
    const speed = s.speed === undefined ? move * 9 : s.speed;
    if (!s.air) A.phase += dt * (s.wallrun ? 13 : clamp(3.2 + speed * 0.75, 0, 12)) * (move > 0.02 || s.wallrun ? 1 : 0);
    const sn = Math.sin(A.phase), cs = Math.cos(A.phase), breathe = Math.sin(A.t * 1.9);

    /* standing and running; a bladed stance so the support hand reaches the gun */
    w.aR = sn * 0.78 * move + 0.05; w.aL = -sn * 0.78 * move - 0.03;
    w.bR = -(0.1 + Math.max(0, cs) * 1.25 * move); w.bL = -(0.1 + Math.max(0, -cs) * 1.25 * move);
    w.lean = -0.06 - 0.16 * move + breathe * 0.008; w.roll = 0; w.twist = -0.34 + sn * 0.07 * move;
    w.zR = 0.035; w.zL = -0.035; w.nod = 0; w.armX = 0; w.gunUp = 1; w.downK = 0; w.ropeK = 0;
    let grounded = true;
    w.adsK = s.ads && !s.down && !s.reloading ? 1 : 0; w.relK = s.reloading && !s.down ? 1 : 0;

    if (s.wallrun) {                                   /* feet toward the wall, shoulders away from it, long quick strides */
      w.aR = sn * 0.9 + 0.2; w.aL = -sn * 0.9 + 0.2; w.bR = -(0.25 + Math.max(0, cs) * 1.3); w.bL = -(0.25 + Math.max(0, -cs) * 1.3);
      w.roll = s.wallrun * 0.4; w.zR = s.wallrun * 0.3; w.zL = s.wallrun * 0.3; w.lean = -0.16;
    } else if (s.air) {
      w.aR = 0.75; w.bR = -1.25; w.aL = -0.12; w.bL = -0.75; w.lean = -0.1; w.zR = 0.08; w.zL = -0.08;
    }
    if (s.grappling) {                                 /* the left arm follows the rope, the legs trail */
      w.aR = -0.25; w.bR = -0.8; w.aL = -0.55; w.bL = -0.45; w.lean = -0.3; w.twist = 0.1; w.ropeK = 1; grounded = false;
    }
    if (s.sliding && !s.down) {
      w.aR = 1.42; w.bR = -0.12; w.aL = 2.15; w.bL = -2.35; w.lean = 0.56; w.twist = -0.28; w.zR = 0.06; w.zL = -0.14; w.nod = -0.25;
      grounded = false;
    }
    if (s.down) {                                      /* knocked down: propped on the pack, one knee up, head dropped */
      w.aR = 2.15; w.bR = -1.6; w.aL = 1.53; w.bL = -0.12; w.lean = 1.05; w.roll = 0.16; w.twist = 0; w.zR = 0.16; w.zL = -0.22;
      w.nod = -0.7; w.armX = -1.0; w.gunUp = 0; w.downK = 1; w.ropeK = 0; grounded = false;
    }
    /* the raise of the gun arm: to the eye when aiming, onto the shoulder for the launcher */
    const tube = s.gunId === 'launcher', up = w.adsK ? AIM[s.gunId] || AIM.pistol : tube && !w.relK ? SHOULDERED : s.sliding ? SLIDING : null;
    w.upP = up && !s.down ? up[0] : 0; w.upY = up && !s.down ? up[1] : 0;
    /* feet stay on the floor: the hips ride as high as the lower of the two legs allows */
    if (s.down) w.hipY = 0.275;
    else if (s.sliding) w.hipY = 0.32;          /* down on the floor, boots just touching */
    else if (grounded && !s.air && !s.wallrun) {
      w.hipY = Math.max(legDrop(w.aR, w.bR), legDrop(w.aL, w.bL));
    } else w.hipY = HIP;
    const rate = A.fresh ? 1e6 : 14;
    for (let i = 0; i < KEYS.length; i++) { const n = KEYS[i]; c[n] = ease(c[n], w[n], rate, dt); }
    A.fresh = false;
    /* the stride itself is not eased (it would shrink it): add back what the filter takes from the swing */
    const run = !s.air && !s.sliding && !s.down && !s.grappling;

    const torso = P.torso.node, head = P.head.node, armR = P.armR.node, armL = P.armL.node, foreL = P.foreL.node;
    const look = pitch * (1 - c.downK);
    const hip = run && !s.wallrun && Math.abs(c.hipY - w.hipY) < 0.14 ? w.hipY : c.hipY;   /* on the run the stride sets the height */
    torso.position.y = hip;
    torso.rotation.set(c.lean + look * 0.3, c.twist, c.roll, 'YXZ');
    head.rotation.set(look * 0.55 + c.nod - c.lean * 0.7 - c.adsK * 0.08, -c.twist * 0.9, -c.roll * 0.5 - c.adsK * 0.2, 'YXZ');   /* cheek to the sights */
    const aR = run ? w.aR : c.aR, bR = run ? w.bR : c.bR, aL = run ? w.aL : c.aL, bL = run ? w.bL : c.bL;
    P.legR.node.position.y = P.legL.node.position.y = hip;
    P.legR.node.rotation.set(aR, 0, c.zR); P.shinR.node.rotation.x = bR;
    P.legL.node.rotation.set(aL, 0, c.zL); P.shinL.node.rotation.x = bL;

    /* the gun arm takes what the torso and lean leave of the pitch, so the gun points where the mate looks */
    const kick = clamp(s.fire, 0, 1);
    const gunPitch = look * 0.7 - c.lean * c.gunUp + kick * 0.11 + c.armX - c.relK * 0.2 + (run ? Math.cos(A.phase * 2) * 0.025 * move : 0);
    const armYaw = -c.twist * c.gunUp, armRoll = c.downK * 0.25 - c.roll * 0.6 + c.relK * 0.35;
    armR.rotation.set(gunPitch + c.upP, armYaw + c.upY, armRoll, 'YXZ');
    armR.position.set(SH_X - c.adsK * 0.03, SH_Y + c.adsK * 0.03, kick * 0.02);

    /* left hand: on the gun, out along the rope, or flung on the floor */
    const gun = s.gun;
    qG.identity();
    if (gun) {                                         /* the raised arm carries the gun; the gun keeps pointing where the mate looks */
      gun.group.visible = c.downK < 0.5;
      qG.setFromEuler(eG.set(gunPitch, armYaw, armRoll));
      qT.copy(armR.quaternion).invert();
      qG.premultiply(qT);
      gun.group.quaternion.copy(qG);
    }
    const left = gun && gun.anchors.left, gk = gun ? gun.group.scale.x : 1;
    target.set(left ? left[0] * gk : -0.05, left ? left[1] * gk : -0.02, left ? left[2] * gk : -0.16).applyQuaternion(qG);
    target.x += HAND[0]; target.y += HAND[1]; target.z += HAND[2];
    target.applyQuaternion(armR.quaternion).add(armR.position);
    if (c.relK > 0.01) {                               /* reloading: the support hand goes to the belly pouches and back */
      tmp.set(-0.02, 0.24, -0.19);
      target.lerp(tmp, c.relK * (0.5 - 0.5 * Math.cos(A.t * 5.2)));
    }
    if (c.ropeK > 0.01) {
      const h = s.hook;
      qT.copy(torso.quaternion).invert();
      tmp.set(h ? h.x : 0, h ? h.y : 0.55, h ? h.z : -0.83).normalize().applyQuaternion(qT).multiplyScalar(0.62).add(armL.position);
      target.lerp(tmp, c.ropeK);
    }
    if (c.downK > 0.01) { tmp.set(-0.52, 0.1, 0.02); target.lerp(tmp, c.downK); }
    const pair = s.gunL;
    if (pair && !s.down && c.ropeK < 0.5) {            /* the pair: the left palm mirrors the right one, its gun level too */
      tmp.set(HAND[0], HAND[1], HAND[2]).applyQuaternion(armR.quaternion).add(armR.position);
      tmp.applyQuaternion(torso.quaternion);             /* mirrored in the body's frame: the stance is bladed */
      tmp.x = -Math.max(0.24, tmp.x);
      tmp.applyQuaternion(qT.copy(torso.quaternion).invert());
      target.lerp(tmp, (1 - c.relK) * (1 - 2 * c.ropeK));
    }
    reach(armL, foreL, target);
    if (pair) {
      qT.copy(armL.quaternion).multiply(foreL.quaternion).invert();
      pair.group.quaternion.setFromEuler(eG.set(gunPitch, armYaw, -armRoll)).premultiply(qT);
    }
  }

  /* ---------- the guns a teammate is seen holding: one mesh each, silhouettes that tell them apart across a yard ---------- */
  function gun(fn) {
    return function (k, K) {
      k.own();
      const P = (hex, rough, metal, wear) => K.matte(hex, { rough, metal, wear, grain: 3 });
      const m = { iron: P(0x2b2f39, 0.36, 0.7, 0.8), steel: P(0x8c94a6, 0.3, 0.8, 0.6), grip: P(0x17181e, 0.75, 0, 0.3), brass: P(0xd9a441, 0.3, 0.85, 0.4), wood: P(0x6a4424, 0.5, 0, 0.4) };
      return fn(k, K, m);
    };
  }
  const handle = (k, m) => k.slab(m.grip, [[-0.035, 0.012], [0.006, 0.012], [-0.012, -0.075], [-0.05, -0.068]], 0.03, 0, 0, 0, 0.007);
  const GUNS = {
    pistol(k, K, m) {
      k.slab(m.iron, [[-0.052, 0.018], [0.142, 0.018], [0.142, 0.064], [-0.04, 0.064], [-0.056, 0.05]], 0.032, 0, 0, 0, 0.006);
      k.tube(m.steel, 0.0085, 0.0085, 0.022, 0, 0.042, -0.15); handle(k, m);
      k.sweep(m.iron, [[0, 0.018, -0.052], [0, -0.012, -0.05], [0, -0.014, -0.012]], 0.004, { seg: 6 });
      k.rbox(m.grip, 0.008, 0.012, 0.012, 0.002, 0, 0.069, -0.128, 0, 0, 0, 1);
      return { anchors: { muzzle: [0, 0.042, -0.165], left: [-0.038, -0.028, 0.0] } };
    },
    smg(k, K, m) {
      k.slab(m.iron, [[-0.08, 0.012], [0.2, 0.012], [0.2, 0.075], [-0.08, 0.08]], 0.042, 0, 0, 0, 0.01);
      k.tube(m.steel, 0.018, 0.018, 0.1, 0, 0.045, -0.25, 12); k.tube(m.grip, 0.022, 0.022, 0.02, 0, 0.045, -0.305, 12);
      k.slab(m.grip, [[0.07, 0.014], [0.108, 0.014], [0.132, -0.11], [0.098, -0.12]], 0.024, 0, 0, 0, 0.004);
      handle(k, m);
      k.sweep(m.steel, [[0, 0.06, 0.07], [0, 0.06, 0.21], [0, -0.01, 0.215], [0, 0.015, 0.08]], 0.007, { seg: 6, smooth: false });
      k.rbox(m.iron, 0.02, 0.025, 0.09, 0.005, 0, 0.092, -0.04, 0, 0, 0, 1);
      return { anchors: { muzzle: [0, 0.045, -0.32], left: [-0.03, -0.005, -0.17] } };
    },
    shotgun(k, K, m) {
      for (const s of [-1, 1]) { k.tube(m.iron, 0.0165, 0.0165, 0.42, s * 0.0175, 0.05, -0.29, 12); k.tube(m.grip, 0.011, 0.011, 0.004, s * 0.0175, 0.05, -0.501, 10); }
      k.slab(m.steel, [[-0.07, 0.008], [0.09, 0.008], [0.09, 0.072], [-0.05, 0.078]], 0.052, 0, 0, 0, 0.012);
      k.slab(m.wood, [[0.1, 0.005], [0.27, 0.012], [0.27, 0.034], [0.1, 0.038]], 0.052, 0, 0, 0, 0.012);
      k.slab(m.wood, [[-0.05, 0.05], [-0.24, 0.018], [-0.25, -0.075], [-0.21, -0.078], [-0.06, -0.002]], 0.036, 0, 0, 0, 0.01);
      return { anchors: { muzzle: [0, 0.05, -0.51], left: [-0.028, -0.005, -0.19] } };
    },
    /* the two guns to know from across the arena: a long twin-rail lance with lit coils, and a fat tube on the shoulder */
    rail(k, K, m) {
      k.slab(m.iron, [[-0.11, 0.0], [0.16, 0.0], [0.19, 0.04], [0.16, 0.085], [-0.09, 0.085]], 0.056, 0, 0, 0, 0.014);
      for (const y of [0.018, 0.074]) k.rbox(m.steel, 0.022, 0.018, 0.56, 0.005, 0, y, -0.46, 0, 0, 0, 1);
      k.rbox(m.iron, 0.03, 0.09, 0.022, 0.006, 0, 0.046, -0.73, 0, 0, 0, 1);
      const coil = k.part('coil', 0, 0.046, 0), lit = K.glow(0x8fefff);
      for (let i = 0; i < 4; i++) coil.torus(lit, 0.034, 0.01, 0, 0, -0.26 - i * 0.12, 0, 0, 0, Math.PI * 2, 12);
      k.tube(m.iron, 0.024, 0.024, 0.15, 0, 0.122, -0.04, 12); k.tube(m.steel, 0.029, 0.029, 0.025, 0, 0.122, -0.12, 12);
      k.slab(m.iron, [[-0.1, 0.07], [-0.26, 0.045], [-0.26, -0.06], [-0.22, -0.062], [-0.11, 0.008]], 0.034, 0, 0, 0, 0.008);
      handle(k, m);
      return { anchors: { muzzle: [0, 0.046, -0.75], left: [-0.032, -0.012, -0.18] }, lights: { coil } };
    },
    launcher(k, K, m) {
      const red = K.glow(0xff5a36), hazard = K.matte(0xf0b41a, { rough: 0.5, metal: 0.1, wear: 0.8, grain: 1 });
      k.tube(m.iron, 0.072, 0.072, 0.66, 0.0, 0.095, -0.06, 18);
      k.tube(m.steel, 0.096, 0.08, 0.08, 0, 0.095, -0.41, 18); k.tube(m.grip, 0.064, 0.064, 0.004, 0, 0.095, -0.451, 18);
      k.cone(red, 0.045, 0.07, 0, 0.095, -0.455, 12);                                       /* the loaded warhead */
      k.tube(m.steel, 0.078, 0.102, 0.09, 0, 0.095, 0.3, 18);
      for (const z of [-0.29, 0.14]) k.tube(hazard, 0.076, 0.076, 0.05, 0, 0.095, z, 18);
      for (const z of [-0.2, 0.05]) k.torus(m.brass, 0.074, 0.008, 0, 0.095, z, 0, 0, 0, Math.PI * 2, 18);
      k.rbox(m.iron, 0.02, 0.07, 0.04, 0.006, -0.07, 0.155, -0.15, 0, 0, 0, 1);
      k.slab(m.grip, [[0.13, 0.03], [0.17, 0.03], [0.15, -0.06], [0.118, -0.055]], 0.03, 0, 0, 0, 0.007);
      handle(k, m);
      return { anchors: { muzzle: [0, 0.095, -0.47], left: [-0.026, -0.015, -0.15] } };
    }
  };

  SS.kit.register('avatar', build({ cloth: 0x2c3654, plate: 0x546892, plate2: 0x97a6c6, pouch: 0x3a415a, lamp: 0x39e6ff }));
  SS.kit.register('avatar2', build({ cloth: 0x24403d, plate: 0x4d8076, plate2: 0xaec6b8, pouch: 0x44503c, lamp: 0x5dff8f }));
  SS.kit.register('avatar:foe', build({ cloth: 0x3b4466, plate: 0x8598c4, plate2: 0xd0d8ee, pouch: 0x454d68, lamp: 0xffffff }));
  for (const id in GUNS) SS.kit.register('avatar:gun:' + id, gun(GUNS[id]));
})();
