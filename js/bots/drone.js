'use strict';
/* The drone: a scrap gunship. An armoured eye turret (the glowing lens is the weak point) on an open keel, twin guns under the
   chin fed by a side drum, two ducted fans on jointed arms, a tail boom with a hazard fin, loose cables.
   Robot space: y up, faces +Z, origin at its centre. About 1.45 across. */
(function () {
  const SS = window.SS;

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v || 0);
  const smooth = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };

  let discMat = null;   /* one blur-disc material for every drone */
  function discMaterial() {
    if (discMat) return discMat;
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    g.translate(64, 64);
    g.fillStyle = 'rgba(160,172,196,0.3)'; g.beginPath(); g.arc(0, 0, 63, 0, 7); g.fill();
    for (let i = 0; i < 3; i++) {             /* three blades, smeared */
      g.rotate(Math.PI * 2 / 3);
      for (let j = 0; j < 7; j++) {
        g.fillStyle = 'rgba(' + (j ? '40,44,58' : '12,13,18') + ',' + (j ? 0.75 * (1 - j / 8) : 1) + ')';
        g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 61, j * 0.13, j * 0.13 + 0.14); g.closePath(); g.fill();
      }
    }
    g.strokeStyle = 'rgba(230,190,90,0.45)'; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 56, 0, 7); g.stroke();   /* blade tips */
    discMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, side: THREE.DoubleSide });
    return discMat;
  }

  SS.kit.register('bot:drone', (k, K) => {
    k.own();
    const P = (hex, rough, metal, wear, grain) => K.metal(hex, { rough, metal, wear, grain: grain === undefined ? 3 : grain });
    const iron = P(0x333845, 0.45, 0.75, 0.7), steel = P(0x8d96a8, 0.32, 0.85, 0.6), rust = P(0xa8522a, 0.62, 0.3, 0.95),
      paint = P(0x6d7350, 0.55, 0.22, 1.0, 1), hazard = P(0xf2b01e, 0.5, 0.18, 0.9, 1), brass = P(0xd9a441, 0.28, 0.9, 0.4),
      black = P(0x17181f, 0.7, 0.2, 0.3, 1), hole = P(0x05050a, 1, 0, 0, 0);
    const amber = K.glow(0xff9d1c), hot = K.glow(0xffe9b0), red = K.glow(0xff3522);

    const V2 = (p) => new THREE.Vector2(p[0], p[1]);
    const place = (x, y, z, rx, ry, rz) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(1, 1, 1));
    /* spun about +Z: pts = [[radius, z], ...] with z rising */
    const spinZ = (t, mat, pts, x, y, z, seg, phi0, phi) => { const g = new THREE.LatheGeometry(pts.map(V2), seg, phi0 || 0, phi || Math.PI * 2); g.rotateX(Math.PI / 2); t.add(g, mat, place(x, y, z)); };
    /* spun about +Y */
    const spinY = (t, mat, pts, x, y, z, seg, rx, ry, rz, phi0, phi) => t.add(new THREE.LatheGeometry(pts.map(V2), seg, phi0 || 0, phi || Math.PI * 2), mat, place(x, y, z, rx, ry, rz));
    /* a thin rod or hose along points */
    const hose = (t, mat, pts, r, seg, sides) => {
      const c = new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(q[0], q[1], q[2])), false, 'centripetal');
      t.add(new THREE.TubeGeometry(c, seg, r, sides || 5, false), mat);
    };
    /* a straight rod between two points */
    const rod = (t, mat, a, b, r, sides) => {
      const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
      const g = new THREE.CylinderGeometry(r, r, len, sides || 7, 1, true);
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.multiplyScalar(1 / len))));
      t.add(g, mat, place((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2));
    };
    /* a side outline [[z, y], ...] given a width across x */
    const side = (t, mat, pts, width, x, bevel) => t.slab(mat, pts.map((q) => [-q[0], q[1]]), width, x, 0, 0, bevel);
    const rivet = (t, x, y, z) => t.box(steel, 0.02, 0.02, 0.02, x, y, z, 0.6, 0.6, 0.6);

    /* ---------- body: everything hangs from this, so it can pitch and bank inside the group bots.js places ---------- */
    const body = k.part('body', 0, 0, 0);
    /* the eye turret: a steel drum, a painted shell over it, a deep bezel and the lens */
    spinZ(body, iron, [[0.001, -0.12], [0.15, -0.1], [0.205, 0.0], [0.205, 0.17], [0.178, 0.245], [0.15, 0.262]], 0, 0, 0.08, 12);
    spinZ(body, steel, [[0.152, 0.25], [0.158, 0.315], [0.138, 0.33], [0.112, 0.318], [0.108, 0.275]], 0, -0.005, 0.08, 12);
    spinZ(body, hole, [[0.108, 0.28], [0.001, 0.282]], 0, -0.005, 0.08, 12);
    spinZ(body, amber, [[0.092, 0.285], [0.078, 0.312], [0.05, 0.331], [0.024, 0.34]], 0, -0.005, 0.08, 12);
    spinZ(body, hot, [[0.026, 0.339], [0.016, 0.346], [0.001, 0.349]], 0, -0.005, 0.08, 8);
    spinZ(body, black, [[0.063, 0.326], [0.055, 0.337], [0.046, 0.336]], 0, -0.005, 0.08, 12);   /* iris */
    /* cheek shells, standing off the drum */
    for (const s of [-1, 1]) {
      spinZ(body, s > 0 ? paint : rust, [[0.214, -0.04], [0.236, 0.0], [0.236, 0.15], [0.214, 0.19]], 0, 0, 0.08, 7, s > 0 ? 0.62 : -2.12, 1.5);
      rivet(body, s * 0.232, 0.04, 0.11);
    }
    /* keel behind the turret: an open frame with a motor block inside */
    side(body, rust, [[0.02, 0.17], [-0.13, 0.19], [-0.3, 0.1], [-0.31, 0.02], [-0.2, -0.02], [0.02, 0.02]], 0.2, 0, 0.018);
    side(body, iron, [[0.05, -0.04], [-0.22, -0.02], [-0.3, -0.09], [-0.18, -0.16], [0.05, -0.15]], 0.15, 0, 0);
    for (const s of [-1, 1]) {
      hose(body, steel, [[s * 0.12, 0.15, 0.08], [s * 0.15, 0.13, -0.14], [s * 0.1, 0.04, -0.31]], 0.016, 5, 4);   /* frame rails */
      hose(body, black, [[s * 0.07, 0.19, -0.1], [s * 0.19, 0.13, -0.02], [s * 0.17, 0.0, 0.1]], 0.013, 5, 3);     /* cables into the head */
    }
    for (let i = 0; i < 3; i++) body.box(black, 0.21, 0.014, 0.018, 0, 0.152 - i * 0.03, -0.215 - i * 0.03);       /* cooling slots */
    body.tubeY(steel, 0.05, 0.062, 0.05, 0, 0.215, -0.08, 7);
    /* tail: boom, strut, hazard fin, stabilisers, a little exhaust */
    body.tube(iron, 0.026, 0.05, 0.4, 0, 0.07, -0.47, 7);
    rod(body, steel, [0, -0.1, -0.24], [0, 0.05, -0.56], 0.012, 6);
    side(body, hazard, [[-0.55, 0.07], [-0.68, 0.34], [-0.76, 0.34], [-0.71, 0.06], [-0.66, -0.06], [-0.6, 0.04]], 0.024, 0, 0.007);
    for (let i = 0; i < 2; i++) body.box(black, 0.028, 0.045, 0.085, 0, 0.15 + i * 0.11, -0.663 - i * 0.04, -0.6, 0, 0);
    body.plate(rust, [[-0.17, -0.6], [0.0, -0.53], [0.15, -0.6], [0.15, -0.66], [-0.17, -0.67]].map((q) => [q[0], -q[1]]), 0.02, 0, 0.065, 0, 0);
    body.tube(black, 0.042, 0.033, 0.07, 0, 0.065, -0.69, 7);
    body.tube(amber, 0.022, 0.022, 0.012, 0, 0.065, -0.724, 6);
    /* right side (-x): the ammunition drum and its belt into the guns */
    body.tubeX(paint, 0.1, 0.1, 0.11, -0.2, -0.13, -0.08, 10);
    body.tubeX(steel, 0.045, 0.045, 0.13, -0.2, -0.13, -0.08, 6);
    rod(body, hazard, [-0.225, -0.13, -0.08], [-0.205, -0.13, -0.08], 0.103, 10);
    for (let i = 0; i < 4; i++) { const u = i / 3; body.box(brass, 0.07, 0.024, 0.024, -0.19 + u * 0.075 - Math.sin(u * 3.14) * 0.03, -0.23 - Math.sin(u * 3.14) * 0.035, -0.07 + u * 0.19); }
    /* left side (+x): a second, small sensor and a bent whip antenna */
    body.tube(iron, 0.052, 0.058, 0.13, 0.205, 0.1, 0.17, 7);
    body.tube(red, 0.028, 0.028, 0.008, 0.205, 0.1, 0.239, 6);
    hose(body, black, [[0.1, 0.2, -0.14], [0.14, 0.34, -0.17], [0.15, 0.45, -0.24], [0.2, 0.5, -0.32]], 0.0065, 6, 3);
    body.box(red, 0.022, 0.022, 0.022, 0.2, 0.502, -0.322);
    /* shoulder joints for the fan arms */
    for (const s of [-1, 1]) { rod(body, steel, [s * 0.2, 0.06, -0.15], [s * 0.2, 0.06, 0.05], 0.05, 7); }

    /* ---------- the hood over the eye: drops into a scowl before it fires ---------- */
    const brow = body.part('brow', 0, 0.02, 0.14);
    spinZ(brow, paint, [[0.228, -0.02], [0.252, 0.05], [0.242, 0.16], [0.19, 0.27], [0.168, 0.275], [0.215, 0.15], [0.222, 0.04]], 0, -0.015, 0, 7, Math.PI - 1.05, 2.1);
    spinZ(brow, hazard, [[0.255, 0.08], [0.251, 0.125]], 0, -0.015, 0, 7, Math.PI - 1.05, 2.1);
    brow.slab(iron, [[0.02, 0.235], [-0.2, 0.232], [-0.13, 0.285], [-0.02, 0.29]], 0.035, 0, 0, 0, 0.008);

    /* ---------- twin guns under the chin ---------- */
    const guns = body.part('guns', 0, -0.25, 0.08);
    side(guns, iron, [[0.14, -0.07], [0.14, 0.0], [0.08, 0.03], [-0.08, 0.03], [-0.1, -0.03], [-0.05, -0.08]], 0.22, 0, 0);
    rod(guns, steel, [0, 0.005, -0.01], [0, 0.105, -0.01], 0.045, 7);
    for (const s of [-1, 1]) {
      const x = s * 0.07;
      rod(guns, steel, [x, -0.04, 0.125], [x, -0.04, 0.215], 0.043, 8);
      rod(guns, iron, [x, -0.04, 0.15], [x, -0.04, 0.49], 0.025, 7);
      guns.tube(black, 0.038, 0.038, 0.075, x, -0.04, 0.485, 8);                     /* muzzle brake */
      guns.tube(hole, 0.02, 0.02, 0.006, x, -0.04, 0.524, 6);
      rod(guns, rust, [x, -0.04, 0.281], [x, -0.04, 0.299], 0.033, 7);
    }
    guns.box(steel, 0.17, 0.014, 0.03, 0, -0.04, 0.4);                                /* barrel bridge */

    /* ---------- fans: a jointed arm, a duct with a real lip, motor, struts, and the blur of the blades ---------- */
    const fans = [];
    for (const s of [1, -1]) {
      const fan = body.part(s > 0 ? 'fanL' : 'fanR', s * 0.2, 0.06, -0.05);
      const cx = s * 0.31, cy = 0.02, cz = 0.04, tx = -0.2, tz = s * 0.13;
      const m = place(cx, cy, cz, tx, 0, tz);
      const lip = [[0.212, -0.062], [0.234, -0.015], [0.23, 0.05], [0.208, 0.064], [0.188, -0.062], [0.212, -0.062]];
      spinY(fan, s > 0 ? steel : iron, lip, cx, cy, cz, 13, tx, 0, tz);
      if (s > 0) for (let i = 0; i < 4; i++) spinY(fan, i % 2 ? black : hazard, [[0.236, -0.022], [0.236, 0.036]], cx, cy, cz, 2, tx, 0, tz, 0.35 + i * 0.3, 0.3);
      else { spinY(fan, rust, [[0.239, -0.04], [0.239, 0.048]], cx, cy, cz, 6, tx, 0, tz, -2.3, 1.5);       /* a welded-on patch */
        for (let i = 0; i < 3; i++) { const a = -2.2 + i * 0.65, p = new THREE.Vector3(Math.sin(a) * 0.245, 0.02, Math.cos(a) * 0.245).applyMatrix4(m); rivet(fan, p.x, p.y, p.z); } }
      const at = (x, y, z) => { const p = new THREE.Vector3(x, y, z).applyMatrix4(m); return [p.x, p.y, p.z]; };
      for (let i = 0; i < 3; i++) { const a = i * 2.094 + 1.57 * s; rod(fan, steel, at(0, -0.045, 0), at(Math.sin(a) * 0.2, -0.045, Math.cos(a) * 0.2), 0.011, 3); }
      spinY(fan, iron, [[0.001, -0.085], [0.055, -0.065], [0.055, -0.005], [0.03, 0.02], [0.001, 0.028]], cx, cy, cz, 7, tx, 0, tz);
      /* the arm: main spar, a hydraulic ram under it, a power lead over it */
      rod(fan, iron, [0, 0, 0], at(-s * 0.215, 0, 0), 0.034, 7);
      rod(fan, black, [-s * 0.01, -0.09, 0.02], at(-s * 0.2, -0.05, 0.02), 0.022, 6);
      rod(fan, steel, at(-s * 0.2, -0.05, 0.02), at(-s * 0.1, -0.03, 0.02), 0.012, 4);
      hose(fan, black, [[0, 0.035, -0.03], [s * 0.06, 0.1, -0.08], at(-s * 0.17, 0.06, -0.1)], 0.01, 6, 3);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.188, 16).rotateX(-Math.PI / 2), discMaterial());
      const holder = new THREE.Group(); holder.position.set(cx, cy, cz); holder.rotation.set(tx, 0, tz);
      disc.name = s > 0 ? 'discL' : 'discR'; disc.position.y = 0.006; holder.add(disc); fan.node.add(holder);
      fans.push(fan);
    }

    /* ---------- loose cables under the keel ---------- */
    const cables = body.part('cables', 0, -0.13, -0.17);
    hose(cables, black, [[0.04, 0, 0], [0.1, -0.13, -0.04], [0.07, -0.25, 0.01], [0.11, -0.33, -0.02]], 0.014, 8, 4);
    hose(cables, rust, [[-0.03, 0, -0.04], [-0.07, -0.1, -0.11], [-0.02, -0.18, -0.16], [-0.06, -0.24, -0.15]], 0.011, 7, 3);

    /* ---------- tier armour: thick bolted plates, hidden while the value is 0 ---------- */
    const armor = body.part('armor', 0, -0.03, 0);
    const slabA = P(0x5a2b22, 0.55, 0.35, 1.0);
    for (const s of [-1, 1]) {
      side(armor, slabA, [[0.31, 0.06], [0.31, -0.09], [0.17, -0.19], [-0.1, -0.15], [-0.12, 0.04], [0.05, 0.11]], 0.05, s * 0.262, 0.014);   /* cheek slabs */
      armor.box(hazard, 0.016, 0.034, 0.3, s * 0.292, -0.04, 0.085, 0.08, 0, 0);
      armor.plate(iron, [[0, -0.16], [0.1, -0.11], [0.12, 0.08], [0, 0.14]].map((q) => [s * q[0], q[1]]), 0.04, s * 0.2, 0.19, -0.04, 0, 0, 0, -s * 0.55);   /* pauldrons */
    }
    side(armor, slabA, [[0.26, 0.29], [0.02, 0.37], [-0.27, 0.23], [-0.23, 0.18], [0.02, 0.29], [0.22, 0.25]], 0.09, 0, 0.012);   /* crest */
    armor.box(iron, 0.3, 0.04, 0.2, 0, -0.34, 0.1, 0.1, 0, 0);                                  /* belly pan under the guns */

    /* the Heavy (tier 2; bots.js shows this part): two burning vents raked back like fins, and a prow of teeth */
    const heavy = body.part('heavy', 0, 0, 0), ember = K.glow(0xffa22a), emberHot = K.glow(0xffe9b0);
    for (const s of [-1, 1]) {
      const a = [s * 0.17, 0.2, -0.06], b = [s * 0.34, 0.78, -0.5], at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      rod(heavy, iron, a, at(0.35), 0.08, 7); rod(heavy, ember, at(0.35), at(0.92), 0.05, 6); rod(heavy, iron, at(0.9), at(1.06), 0.068, 7); rod(heavy, emberHot, at(1.055), at(1.08), 0.05, 6);
      for (const q of [0.48, 0.66]) rod(heavy, black, at(q), at(q + 0.05), 0.064, 7);
      rod(heavy, ember, [s * 0.33, -0.02, 0.2], [s * 0.33, -0.02, -0.12], 0.02, 4);
    }
    heavy.node.visible = false;

    return {
      anchors: { muzzle: [0, -0.29, 0.62], eye: [0, -0.005, 0.44], core: [0, 0, 0.08] },
      parts: {
        body: { kit: body, rot: [0.3, 0, 0] },
        brow: { kit: brow, rot: [0.3, 0, 0] },
        guns: { kit: guns, move: [0, 0, -0.08] },
        fanL: { kit: fans[0], rot: [0, 0, 0.9] },
        fanR: { kit: fans[1], rot: [0, 0, -0.9] },
        cables: { kit: cables, rot: [0.7, 0, 0] },
        armor: { kit: armor, move: [0, 0.03, 0] }
      },
      lights: { eye: body },
      animate,
      /* bigger body spheres first; the lens sticks out in front of them, so a shot at it takes the weak point */
      hit: [{ x: 0, y: -0.03, z: 0, r: 0.62 }, { x: 0, y: -0.005, z: 0.47, r: 0.21, crit: true },
        { x: 0.5, y: 0.08, z: -0.01, r: 0.25 }, { x: -0.5, y: 0.08, z: -0.01, r: 0.25 }],
      radius: 0.6,
      mid: 0
    };
  });

  /* make the shared geometry while the title screen is up, never at the first spawn */
  if (typeof setTimeout === 'function') setTimeout(() => { try { if (SS.kit.has('bot:drone')) SS.kit.build('bot:drone'); } catch (e) { console.warn('drone prebuild: ' + e.message); } }, 600);

  /* ---------- animation: everything from the state; small memory on the model for impacts ---------- */
  function memory(model) {
    const g = model.group, p = model.parts;
    const eyes = [];
    for (const m of p.body.node.children) if (m.isMesh && m.userData.kind === 'glow') eyes.push(m.material);
    return model.mem = {
      eyes, discs: [g.getObjectByName('discL'), g.getObjectByName('discR')], spin: 0, atk: 0, hit: 0,
      kick: 0, kickV: 0, jolt: 0, joltV: 0, joltSide: 1, move: 0, turn: 0, aim: 0, dive: 0, t: 0
    };
  }

  function animate(model, s, dt) {
    const p = model.parts;
    if (!p.body) return;
    const m = model.mem || memory(model);
    dt = Math.min(0.05, dt || 0.016);
    if ((s.t || 0) < m.t || (s.spawn !== undefined && s.spawn < 0.15)) m.kick = m.kickV = m.jolt = m.joltV = m.atk = m.hit = m.move = m.turn = m.aim = m.dive = 0;   /* a pooled body, reused */
    m.t = s.t || 0;
    const t = (s.t || 0) + (s.seed || 0) * 9, rage = s.rage ? 1 : 0;
    const atk = clamp01(s.attack), charge = clamp01(s.charge), hit = clamp01(s.hit), die = clamp01(s.dying);
    const spawn = s.spawn === undefined ? 1 : clamp01(s.spawn);

    /* events: a strike (attack reaches 1, or drops from a full wind-up) and a fresh hit */
    if ((atk >= 0.995 && m.atk < 0.995) || (atk < 0.2 && m.atk > 0.7 && m.atk < 0.995)) m.kickV += 7;
    if (hit > m.hit + 0.2) { m.joltV += 12; m.joltSide = -m.joltSide; }
    m.atk = atk; m.hit = hit;
    /* two damped springs: recoil and flinch */
    for (let h = dt; h > 1e-5; h -= 0.012) {
      const d = Math.min(0.012, h);
      m.kickV += (-260 * m.kick - 18 * m.kickV) * d; m.kick += m.kickV * d;
      m.joltV += (-170 * m.jolt - 11 * m.joltV) * d; m.jolt += m.joltV * d;
    }
    const ease = 1 - Math.exp(-7 * dt), fresh = !(s.t > 0.05);
    m.move += ((s.move || 0) - m.move) * (fresh ? 1 : ease);
    m.turn += ((s.turn || 0) - m.turn) * (fresh ? 1 : ease);
    m.aim += (Math.max(-0.9, Math.min(0.9, s.aim || 0)) - m.aim) * (fresh ? 1 : ease);
    const diveMode = s.mode === 'dive', diving = diveMode && atk >= 0.995;
    m.dive += ((diving ? 1 : 0) - m.dive) * (fresh ? 1 : 1 - Math.exp(-9 * dt));

    const wind = smooth(Math.max(atk, charge));                      /* anticipation: rear back, scowl, glow */
    const strike = atk >= 0.995 ? 1 : 0, burst = strike && !diveMode ? Math.pow(0.5 + 0.5 * Math.cos((s.t || 0) * 39.27), 4) : 0;   /* a bolt every 0.16 s */
    const open = smooth((spawn - 0.15) / 0.75), pop = Math.sin(clamp01((spawn - 0.55) / 0.45) * Math.PI);
    const tremble = (rage * 0.012 + wind * 0.014) * Math.sin(t * 47);
    const kick = m.kick + burst * 0.35, jolt = m.jolt, fall = die * die;

    /* body: hover, lean with speed, bank into the turn, look at the target */
    const b = p.body.node;
    b.position.set(
      Math.sin(t * 1.3) * 0.016 * (1 - die) + jolt * 0.07 * m.joltSide,
      Math.sin(t * 2.6) * 0.028 * (1 - die) + tremble + pop * 0.05 - fall * 1.7 + Math.abs(jolt) * 0.03,
      -wind * 0.09 * (1 - strike) - kick * 0.1 - Math.abs(jolt) * 0.11);
    b.rotation.set(
      Math.max(-0.5, Math.min(0.55, m.move * 0.14 - m.aim * 0.5)) * (1 - m.dive) - m.dive * 0.3 - wind * (strike ? 0 : diveMode ? 0.12 : 0.3) - kick * 0.24 - Math.abs(jolt) * 0.55 + Math.sin(t * 1.9) * 0.025 + die * 2.4 + (1 - open) * 0.5,
      jolt * 0.35 * m.joltSide + Math.sin(t * 0.8) * 0.05 * (1 - m.move) + die * die * 3,
      -m.turn * 0.3 + Math.sin(t * 1.7) * 0.035 + jolt * 0.65 * m.joltSide + die * 1.3 * (s.seed > 0.5 ? 1 : -1));
    b.scale.setScalar(1 + pop * 0.07);

    /* the hood: shut while it assembles, scowls during a wind-up, blown off when it dies */
    const br = p.brow.node;
    br.rotation.set((1 - open) * 0.5 + wind * 0.27 * (1 - m.dive) - m.dive * 0.1 + rage * 0.1 + Math.abs(jolt) * 0.2 - strike * 0.12 - die * 1.6, 0, die * 1.2);
    br.position.set(p.brow.base.x + die * 0.15, p.brow.base.y - wind * 0.012 + fall * 0.35, p.brow.base.z - die * 0.2);

    /* guns: run out on spawn, draw back to strike, hammer on the recoil, fall off on death */
    const gn = p.guns.node;
    gn.position.set(p.guns.base.x, p.guns.base.y + (1 - open) * 0.1 - fall * 0.8, p.guns.base.z - (1 - open) * 0.2 - wind * 0.045 * (1 - strike) - Math.max(0, kick) * 0.075 - charge * 0.01);
    gn.rotation.set(die * 1.7 - wind * 0.05 + m.aim * 0.0 + Math.sin(t * 2.1) * 0.012, 0, -die * 0.7);

    /* fans: folded up on spawn, flare when winding up, sweep back in a dive, break off on death */
    for (let i = 0; i < 2; i++) {
      const part = i ? p.fanR : p.fanL, n = part.node, sx = i ? -1 : 1;
      const lift = (1 - open) * 1.35 + wind * 0.2 * (1 - strike) - strike * 0.1 + m.dive * 0.55 + Math.sin(t * 3.1 + i * 2) * 0.03 - jolt * 0.2 * m.joltSide * sx;
      const off = smooth((die - 0.18 - i * 0.14) / 0.75);
      n.rotation.set(off * 2.2 * sx - m.turn * 0.12 * sx, sx * (m.dive * 0.6 - wind * 0.1), sx * (lift - off * 1.6));
      n.position.set(part.base.x + sx * off * 0.75, part.base.y + off * 0.25 - off * off * 0.8, part.base.z - off * 0.2 * sx);
    }
    m.spin += dt * (34 + rage * 14 + m.move * 8 + wind * 16) * (0.12 + 0.88 * open) * Math.max(0.05, 1 - die * 2.5);
    if (m.discs[0]) { m.discs[0].rotation.y = m.spin; m.discs[1].rotation.y = -m.spin * 1.07; m.discs[0].visible = m.discs[1].visible = die < 0.7; }

    /* cables swing late: behind the flight, behind the recoil */
    const c = p.cables.node;
    c.rotation.set(m.move * 0.55 + Math.sin(t * 3.7) * 0.11 + jolt * 0.5 - kick * 0.4 - b.rotation.x * 0.5 + die * 1.2, 0,
      m.turn * 0.4 + Math.sin(t * 2.9 + 1) * 0.1 - b.rotation.z * 0.5);

    /* tier armour: hidden at 0, snaps out to 1 */
    const ar = p.armor;
    if (ar) {
      const v = clamp01(Math.max(ar.v, s.tier > 0 ? 1 : 0));
      ar.node.visible = v > 0.02;
      ar.node.scale.set(0.7 + 0.3 * v, 0.7 + 0.3 * v, 0.7 + 0.3 * v);
      ar.node.position.set(ar.base.x, ar.base.y + 0.03 * v - fall * 0.5, ar.base.z);
      ar.node.rotation.set(die * 0.9, 0, die * 0.6);
    }

    /* the eye: amber at rest, hot red as the warning builds, white on a hit, stutters out when dying */
    let power = 0.82 + 0.1 * Math.sin(t * 3.3) + wind * 0.45 + rage * 0.2 * (0.5 + 0.5 * Math.sin(t * 11));
    if (wind > 0.55 && !strike) power *= 0.75 + 0.35 * (Math.sin(t * 38) > 0 ? 1 : 0);      /* last blink before the shot */
    if (spawn < 0.85) power *= spawn < 0.5 ? 0.12 : (Math.sin(spawn * 60) > 0 ? 1 : 0.2);
    if (die > 0) power *= Math.max(0.06, (1 - die * 1.3)) * (Math.sin(die * 55) > -0.3 ? 1 : 0.25);
    const hostile = Math.max(wind, rage * 0.55), tier = s.tier || 0, fl = hit * hit;
    const r = power * (1 + hostile * 0.15 + fl), g = power * (1 - hostile * 0.68 - (tier > 1 ? 0.3 : 0) + fl * 2), u = power * (1 - hostile * 0.6 + fl * 9);
    for (let i = 0; i < m.eyes.length; i++) m.eyes[i].color.setRGB(r, Math.max(0, g), Math.max(0, u));
  }
})();
