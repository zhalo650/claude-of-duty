'use strict';
/* Scrap Storm: pooled visual effects.
   Every family is one pool with a hard cap: torn metal debris, spark points, billboards (glow, smoke,
   fire, chips, splinters, hot streaks), beams (tracers and ricochet streaks), lines (ropes, lasers), ground rings, shock
   walls, scorch burns, marks (bullet holes and punch dents), spent casings, speed lines, plus one flash light.
   One draw call a family, except debris and casings: one a shape that is in the air (each shape under 60 triangles) and
   one shared one of 8-triangle stand-ins for everything more than IMPOSTOR metres away.
   SS.settings.quality (with W.quality) lowers how many pieces are thrown and how many may live at once.
   Nothing is allocated per frame (a punch or a bullet hole casts a few rays to find the drawn surface).
   Nothing is built at first use: pools, pictures and geometry are made in init, the big static meshes are sorted into a
   grid for those rays, and every effect is drawn once before play so that its shader program exists.
   Surface words for F.impact and F.meleeHit: 'metal', 'wood', 'concrete', 'robot' (left out: the old behaviour). */
(function () {
  const SS = window.SS;
  const F = SS.fx = {};
  const G = SS.game;

  const MAX_SCRAP = 220, MAX_SPARK = 420, MAX_BILL = 260, MAX_TRACER = 30, MAX_STREAK = 80, MAX_LINE = 64,
    MAX_RING = 14, MAX_WALL = 4, MAX_DECAL = 40, MAX_DENT = 12, MAX_HOLE = 52, MAX_CASING = 60;
  const BEAMS = MAX_TRACER + MAX_STREAK;
  const STRIDE = 10;                      /* numbers per beam or line */
  const BSTRIDE = 13;                     /* numbers per billboard */
  const TILES = 4;                        /* billboard picture: glow, smoke, stone or metal chip, splinter */
  const rand = SS.rand, clamp = SS.clamp, lerp = SS.lerp;

  const SHOT_LIGHT = 0.3;                 /* the most a gun's flash puts into the world */
  const IMPOSTOR = 12;                    /* past this many metres (more when zoomed in) a bit is an 8-triangle stand-in */
  const CAP = { low: 0.45, medium: 0.7 }; /* SS.settings.quality; 'high', 'auto' and no setting leave it to W.quality */

  let scene, scrap, sparks, bills, beams, lines, rings, walls, decals, marks, casings, speed, light, far;
  let level = 1;                          /* 0..1: how much of everything, read once a tick */
  const dummy = new THREE.Object3D(), col = new THREE.Color(), tmpV = new THREE.Vector3(), zAxis = new THREE.Vector3(0, 0, 1);

  /* how many of something to make on this machine, and how many of a pool may live at once */
  function readLevel() {
    const set = SS.settings && SS.settings.quality;
    level = Math.min((SS.world && SS.world.quality) || 1, CAP[set] || 1);
  }
  const q = (n) => Math.max(1, Math.round(n * level));
  const cap = (max) => Math.max(1, Math.round(max * level));
  /* height of the floor or roof under a point, if it is not above the point (a wall is not a floor) */
  function ground(x, y, z) {
    const h = SS.world.heightAt ? SS.world.heightAt(x, z) : 0;
    return h <= y + 0.25 ? h : 0;
  }
  const wallAt = (x, y, z) => (SS.world.heightAt ? SS.world.heightAt(x, z) > y + 0.15 : false);

  /* is the player looking down a sight? Hit effects then keep out of its way */
  const aiming = () => !!(G.ws && G.ws.ads > 0.5 && G.mode === 'play');
  /* the camera's axes: right = 0..2, up = 4..6, back = 8..10. The eye is G.view.eye (current; the matrix may trail it) */
  function camAxes() { const c = SS.world.camera; c.updateMatrixWorld(); return c.matrixWorld.elements; }
  /* the direction from the sight line out to a point (unit, across the view); random when the point is on the line */
  const off = { x: 0, y: 0, z: 0, dist: 0, ahead: 0 };
  function fromSight(x, y, z, turn) {
    const m = camAxes(), e = G.view.eye, rx = x - e.x, ry = y - e.y, rz = z - e.z;
    let u = rx * m[0] + ry * m[1] + rz * m[2], v = rx * m[4] + ry * m[5] + rz * m[6];
    off.ahead = -(rx * m[8] + ry * m[9] + rz * m[10]);
    off.dist = Math.hypot(u, v);
    const a = (off.dist > 0.03 ? Math.atan2(v, u) : Math.random() * 6.28) + turn, c = Math.cos(a), s = Math.sin(a);
    off.x = m[0] * c + m[4] * s; off.y = m[1] * c + m[5] * s; off.z = m[2] * c + m[6] * s;
    return off;
  }
  /* aimed plate and body hits: a few short sparks that start off the dot, fly outward and are gone in 0.1 s */
  function aimedSparks(x, y, z, nx, ny, nz, count, hex0, hex1) {
    const start = Math.random() * 6.28;
    for (let i = 0; i < count; i++) {
      const o = fromSight(x, y, z, fromSight(x, y, z, 0).dist > 0.03 ? rand(-0.9, 0.9) : start + i * 6.28 / count);
      const v = rand(2.2, 4.2);
      streak(x + o.x * 0.12 + nx * 0.05, y + o.y * 0.12 + ny * 0.05, z + o.z * 0.12 + nz * 0.05,
        o.x * v + nx * 0.6, o.y * v + ny * 0.6 + 0.6, o.z * v + nz * 0.6, nx, ny, nz, i % 2 ? hex0 : hex1, 0.018, rand(0.07, 0.1), 0.028);
    }
  }

  /* ================================================================ building blocks */

  /* one quad drawn many times; the per-instance numbers live in one interleaved buffer */
  function quadBatch(cap, layout, material, order) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    let stride = 0;
    for (let i = 0; i < layout.length; i++) stride += layout[i][1];
    const data = new Float32Array(cap * stride);
    const buf = new THREE.InstancedInterleavedBuffer(data, stride);
    buf.setUsage(THREE.DynamicDrawUsage);
    let off = 0;
    for (let i = 0; i < layout.length; i++) {
      g.setAttribute(layout[i][0], new THREE.InterleavedBufferAttribute(buf, layout[i][1], off));
      off += layout[i][1];
    }
    g.instanceCount = 0;
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.visible = false;
    mesh.userData.fx = true;
    scene.add(mesh);
    return { mesh, geo: g, buf, data };
  }

  function instanced(geo, mat, cap, order) {
    const mesh = new THREE.InstancedMesh(geo, mat, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < cap; i++) mesh.setColorAt(i, col.setHex(0xffffff));
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.count = 0;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  }

  function pool(n, make) { const a = []; for (let i = 0; i < n; i++) a.push(make()); return a; }

  /* a free slot, or else the one closest to dying */
  function slot(list, from, to) {
    let best = list[from];
    for (let i = from; i < to; i++) {
      const p = list[i];
      if (p.life <= 0) return p;
      if (p.life < best.life) best = p;
    }
    return best;
  }

  /* ---------- the billboard picture: four tiles. Red is coverage, green is shade (glow and smoke are white) ---------- */
  /* own random numbers for pictures and shapes: the game's sequence is left alone */
  function seeded(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
  function billTexture() {
    const c = document.createElement('canvas'); c.width = 128 * TILES; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    const blob = (x, y, r, inner, mid) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,' + inner + ')');
      gr.addColorStop(0.45, 'rgba(255,255,255,' + mid + ')');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    };
    const poly = (ox, pts, fill) => {
      g.fillStyle = fill; g.beginPath();
      for (let i = 0; i < pts.length; i += 2) g[i ? 'lineTo' : 'moveTo'](ox + pts[i], pts[i + 1]);
      g.closePath(); g.fill();
    };
    blob(64, 64, 62, 1, 0.4);
    const rnd = seeded(7);
    blob(192, 64, 46, 0.55, 0.36);
    for (let i = 0; i < 70; i++) {                  /* many small lumps of uneven weight: a torn, billowing edge, not a ball */
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * 46, r = 5 + rnd() * rnd() * 22;
      blob(192 + Math.cos(a) * d, 64 + Math.sin(a) * d, Math.min(r, 61 - d), 0.18 + rnd() * 0.4, 0.1 + rnd() * 0.18);
    }
    /* chip: a broken flake with a lit face, a side face and a shadow face */
    poly(256, [22, 50, 58, 14, 104, 36, 112, 82, 68, 112, 30, 92], 'rgb(255,150,0)');
    poly(256, [22, 50, 58, 14, 104, 36, 70, 58], 'rgb(255,255,0)');
    poly(256, [70, 58, 112, 82, 68, 112, 58, 78], 'rgb(255,85,0)');
    /* splinter: a long torn sliver */
    poly(384, [4, 66, 30, 54, 46, 60, 84, 50, 124, 58, 98, 66, 116, 72, 70, 74, 52, 80, 34, 72, 18, 76], 'rgb(255,160,0)');
    poly(384, [4, 66, 30, 54, 46, 60, 84, 50, 124, 58, 98, 66, 50, 66], 'rgb(255,255,0)');
    return new THREE.CanvasTexture(c);
  }

  /* ---------- the marks left on walls: top row dent with cracks (two) and bullet hole (two),
     bottom row pressed metal (two) and split wood (two) ---------- */
  function markTexture() {
    const S = 256, c = document.createElement('canvas'); c.width = S * 4; c.height = S * 2;
    const g = c.getContext('2d');
    const rnd = seeded(91);
    const soft = (x, y, r, rgb, a) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(' + rgb + ',' + a + ')'); gr.addColorStop(0.55, 'rgba(' + rgb + ',' + a * 0.6 + ')'); gr.addColorStop(1, 'rgba(' + rgb + ',0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    };
    const ragged = (x, y, r, rough, fill) => {
      g.fillStyle = fill; g.beginPath();
      for (let i = 0; i < 22; i++) {
        const a = i / 22 * Math.PI * 2, d = r * (1 - rough + rnd() * rough * 2);
        g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * d, y + Math.sin(a) * d);
      }
      g.closePath(); g.fill();
    };
    const line = (pts, w, style, dy) => {
      g.strokeStyle = style; g.lineCap = 'round';
      for (let i = 1; i < pts.length; i++) {
        g.lineWidth = Math.max(0.8, w * (1 - (i - 1) / pts.length));
        g.beginPath(); g.moveTo(pts[i - 1][0], pts[i - 1][1] + dy); g.lineTo(pts[i][0], pts[i][1] + dy); g.stroke();
      }
    };
    const walk = (x, y, a, len, steps) => {
      const pts = [[x, y]];
      for (let i = 0; i < steps; i++) {
        a += (rnd() - 0.5) * 0.9; x += Math.cos(a) * len / steps; y += Math.sin(a) * len / steps;
        pts.push([x, y]);
      }
      return pts;
    };
    /* the knuckle dent: chalky scuff, a crumbled hollow, four knuckle prints, thin jagged cracks that branch and die out */
    const crack = (x, y, a, len, w) => {
      const pts = [[x, y]], n = Math.max(3, Math.round(len / 9));
      let kink = 0;
      for (let i = 0; i < n; i++) {
        kink = -kink * 0.6 + (rnd() - 0.5) * 1.3;            /* zigzags about its heading, never curls away */
        x += Math.cos(a + kink) * len / n; y += Math.sin(a + kink) * len / n;
        pts.push([x, y]);
      }
      line(pts, w * 0.45, 'rgba(232,220,200,0.6)', w * 0.45);
      line(pts, w, 'rgba(12,8,10,0.95)', 0);
      return pts;
    };
    for (let v = 0; v < 2; v++) {
      const cx = v * S + 128, cy = 128;
      soft(cx, cy, 96, '204,188,172', 0.28);
      for (let i = 0; i < 40; i++) { const a = rnd() * 7, d = 22 + rnd() * 50; soft(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.8, 4 + rnd() * 13, '230,218,200', 0.2 + rnd() * 0.16); }
      let at = rnd();
      while (at < 6.6) {
        const a = at, len = 46 + rnd() * rnd() * 52;
        at += 0.55 + rnd() * 0.85;
        const pts = crack(cx + Math.cos(a) * 24, cy + Math.sin(a) * 24, a + (rnd() - 0.5) * 0.4, Math.min(len, 98), 4.5 + rnd() * 3.5);
        if (rnd() < 0.7) { const q = pts[2 + ((rnd() * (pts.length - 3)) | 0)]; crack(q[0], q[1], a + (rnd() < 0.5 ? 0.85 : -0.85), 18 + rnd() * 24, 2.6); }
      }
      /* the hollow: broken plates of the face, darkest under its upper lip */
      ragged(cx, cy, 44, 0.3, 'rgba(44,32,34,0.62)');
      ragged(cx - 3, cy - 7, 30, 0.35, 'rgba(16,10,12,0.6)');
      soft(cx, cy - 8, 32, '8,5,7', 0.6);
      for (let i = 0; i < 13; i++) {
        const a = i / 13 * 6.283 + rnd() * 0.4, d = 30 + rnd() * 16, x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d, r = 4 + rnd() * 9;
        ragged(x, y + 2, r, 0.22, 'rgba(14,9,11,0.7)');
        ragged(x, y, r * 0.72, 0.22, y > cy ? 'rgba(188,172,156,0.75)' : 'rgba(96,78,76,0.75)');
      }
      for (let i = 0; i < 4; i++) soft(cx - 24 + i * 16 + (rnd() - 0.5) * 6, cy - 4 + Math.abs(i - 1.5) * 6 + (rnd() - 0.5) * 7, 11 + rnd() * 3, '6,3,5', 0.85);
      for (let i = 0; i < 70; i++) { const a = rnd() * 7, d = 42 + rnd() * 74; ragged(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1 + rnd() * 2.6, 0.4, rnd() < 0.55 ? 'rgba(18,12,14,0.7)' : 'rgba(232,220,202,0.6)'); }
    }
    /* the bullet hole: soot halo, a ring of bared bright metal, the black hole, short scratches */
    for (let v = 0; v < 2; v++) {
      const cx = (v + 2) * S + 128, cy = 128;
      soft(cx, cy, 122, '12,8,10', 0.42);
      ragged(cx, cy, 70, 0.3, 'rgba(186,176,166,0.92)');
      ragged(cx, cy + 3, 56, 0.18, 'rgba(96,86,84,0.95)');
      for (let i = 0; i < 9; i++) { const a = rnd() * 7, pts = walk(cx + Math.cos(a) * 40, cy + Math.sin(a) * 40, a, 40 + rnd() * 45, 3); line(pts, 4, 'rgba(200,190,178,0.8)', 0); }
      ragged(cx, cy, 40, 0.1, 'rgba(10,7,9,1)');
      soft(cx, cy - 6, 34, '0,0,0', 1);
      g.strokeStyle = 'rgba(245,236,220,0.9)'; g.lineWidth = 5; g.beginPath(); g.arc(cx, cy, 41, 0.3, 2.85); g.stroke();
    }
    /* pressed sheet metal: a smooth hollow (shadow under the upper lip, light caught on the lower), paint scraped to bare steel */
    g.lineCap = 'round';
    for (let v = 0; v < 2; v++) {
      const cx = v * S + 128, cy = S + 128;
      soft(cx, cy, 92, '20,16,22', 0.34);
      soft(cx, cy - 14, 58, '6,5,10', 0.75);
      soft(cx, cy + 26, 40, '225,232,245', 0.55);
      /* the creased rim: short uneven folds, never a drawn circle */
      for (let i = 0; i < 16; i++) {
        const a = i / 16 * 6.283 + rnd() * 0.25, d = 48 + rnd() * 14, low = Math.sin(a) > 0.2, sweep = 0.18 + rnd() * 0.3;
        g.strokeStyle = low ? 'rgba(232,238,250,' + (0.4 + rnd() * 0.45) + ')' : 'rgba(8,6,10,' + (0.45 + rnd() * 0.4) + ')';
        g.lineWidth = 2 + rnd() * 5; g.beginPath(); g.arc(cx, cy, d, a, a + sweep); g.stroke();
        if (rnd() < 0.45) line(walk(cx + Math.cos(a) * d, cy + Math.sin(a) * d, a, 16 + rnd() * 26, 3), 4, 'rgba(14,10,14,0.8)', 0);
      }
      for (let i = 0; i < 4; i++) {                     /* four knuckle pits */
        const x = cx - 27 + i * 18, y = cy - 2 + Math.abs(i - 1.5) * 6;
        soft(x, y - 2, 12, '4,3,8', 0.85); soft(x, y + 6, 7, '235,240,250', 0.7);
      }
      for (let i = 0; i < 16; i++) {                    /* scrapes, all dragged the same way */
        const x = cx + (rnd() - 0.5) * 110, y = cy + (rnd() - 0.5) * 80, l = 10 + rnd() * 34, dx = l * (v ? 0.5 : -0.5), dy = l * 0.75;
        line([[x, y], [x + dx, y + dy]], 2 + rnd() * 3, rnd() < 0.7 ? 'rgba(214,220,232,0.9)' : 'rgba(14,10,14,0.8)', 0);
      }
    }
    /* split timber: long cracks along the grain, pale torn fibres beside them */
    for (let v = 0; v < 2; v++) {
      const cx = (v + 2) * S + 128, cy = S + 128;
      soft(cx, cy, 70, '40,22,10', 0.5);
      ragged(cx, cy, 26, 0.45, 'rgba(34,18,8,0.8)');
      for (let i = 0; i < 9; i++) {
        const x = cx + (rnd() - 0.5) * 70, len = 50 + rnd() * 66, up = i % 2 ? 1 : -1, y = cy + (rnd() - 0.5) * 30;
        const pts = walk(x, y, up * 1.5708 + (rnd() - 0.5) * 0.16, Math.min(len, 96), 5);
        line(pts.map((p) => [p[0] + 5, p[1]]), 6 + rnd() * 5, 'rgba(232,194,134,0.9)', 0);
        line(pts, 4 + rnd() * 5, 'rgba(30,15,6,0.95)', 0);
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.premultiplyAlpha = true;
    return t;
  }

  /* ---------- solid pieces: one small geometry a shape, under 60 triangles each (hundreds can be in the air) ----------
     Flat triangles are enough: the metal shader turns every normal towards the eye, so winding does not matter. */
  const eA = new THREE.Vector3(), eB = new THREE.Vector3(), eN = new THREE.Vector3();
  function shape(kind) {
    const pos = [], nor = [], colr = [], extra = [];       /* extra: kind, shine, glow */
    const c = new THREE.Color();
    function vert(p, n) { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); }
    function paint(hex, shine, glow, n) { c.setHex(hex); for (let i = 0; i < n; i++) { colr.push(c.r, c.g, c.b); extra.push(kind, shine, glow); } }
    /* a triangle; without its own normals it is flat */
    function tri(a, b, d, hex, shine, glow, na, nb, nd) {
      if (!na) {
        eA.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); eB.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
        eN.crossVectors(eA, eB).normalize();
        na = nb = nd = [eN.x, eN.y, eN.z];
      }
      vert(a, na); vert(b, nb); vert(d, nd);
      paint(hex, shine, glow, 3);
    }
    const quad = (a, b, d, e, hex, shine, glow, na, nb, nd, ne) => { tri(a, b, d, hex, shine, glow, na, nb, nd); tri(a, d, e, hex, shine, glow, na, nd, ne); };
    /* a turned band along Z from radius r0 at z0 to r1 at z1; a radius of 0 is a flat end. `alt` = colour of every other side */
    function band(r0, z0, r1, z1, seg, hex, shine, glow, alt) {
      const len = Math.hypot(r1 - r0, z1 - z0) || 1, out = (z1 - z0) / len, along = -(r1 - r0) / len;
      for (let i = 0; i < seg; i++) {
        const a = i / seg * Math.PI * 2, b = (i + 1) / seg * Math.PI * 2;
        const ca = Math.sin(a), sa = -Math.cos(a), cb = Math.sin(b), sb = -Math.cos(b), h = alt && i % 2 ? alt : hex;
        const na = [ca * out, sa * out, along], nb = [cb * out, sb * out, along];
        const p0 = [ca * r0, sa * r0, z0], p1 = [cb * r0, sb * r0, z0], p2 = [cb * r1, sb * r1, z1], p3 = [ca * r1, sa * r1, z1];
        if (r0 < 0.001) tri(p0, p2, p3, h, shine, glow);
        else if (r1 < 0.001) tri(p0, p1, p2, h, shine, glow);
        else quad(p0, p1, p2, p3, h, shine, glow, na, nb, nb, na);
      }
    }
    function add(geo, hex, shine, glow) {
      const g = geo.index ? geo.toNonIndexed() : geo;
      const p = g.attributes.position.array, n = g.attributes.normal.array;
      for (let i = 0; i < p.length; i += 3) { pos.push(p[i], p[i + 1], p[i + 2]); nor.push(n[i], n[i + 1], n[i + 2]); }
      paint(hex, shine, glow, p.length / 3);
    }
    function done() {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
      g.setAttribute('aExtra', new THREE.Float32BufferAttribute(extra, 3));
      return g;
    }
    return { tri, quad, band, add, done };
  }
  const box = (w, h, l, x, y, z) => { const g = new THREE.BoxGeometry(w, h, l); g.translate(x, y, z); return g; };

  /* ---------- spent casings: brass, shotgun shell, energy cell, and a magazine for each gun that drops one ---------- */
  const KIND = { brass: 0, shell: 1, cell: 2, mag: 3, mag_pistol: 3, mag_smg: 4, mag_rail: 5 };
  const MAG_OF_GUN = [3, 4, 3, 5, 3];                     /* by G.ws.index: pistol, smg, -, rail, - */
  const HALF_H = [0.0071, 0.0145, 0.028, 0.0145, 0.017, 0.029];     /* how high the middle of a lying casing is */
  const HALF_L = [0.0138, 0.043, 0.062, 0.07, 0.108, 0.086];
  const FAR_COLOR = [0xd8a443, 0xb8231c, 0x52c8e0, 0x3a3f4c, 0x333845, 0x3c465e];
  /* a magazine lies on its side: its silhouette is drawn in X (front to back, front = -X) and Z (feed lips at -Z, floor
     plate at +Z), bent forward by `bend`, `thick` high. The box, a pressed strip on both faces, the floor plate with its
     toe, and the top round (or the lit window of the rail's cell). */
  function magazine(S, o) {
    const L = o.len, W = o.width, T = o.thick / 2, top = -L / 2, end = L / 2;
    const mid = (z) => { const t = z / L + 0.5; return o.bend * (0.33 - t * t); };
    const z0 = top + 0.012, z1 = end - 0.012, at = (i, n, a, b) => lerp(a, b, i / n);
    for (let i = 0; i < 3; i++) {                          /* the bent box: two faces, two long sides */
      const a = at(i, 3, z0, z1), b = at(i + 1, 3, z0, z1), ma = mid(a), mb = mid(b);
      for (const y of [T, -T]) S.quad([ma - W, y, a], [ma + W, y, a], [mb + W, y, b], [mb - W, y, b], o.body, 0.85, 0);
      for (const x of [-W, W]) S.quad([ma + x, T, a], [mb + x, T, b], [mb + x, -T, b], [ma + x, -T, a], o.rib, 0.85, 0);
    }
    for (const z of [z0, z1]) S.quad([mid(z) - W, T, z], [mid(z) + W, T, z], [mid(z) + W, -T, z], [mid(z) - W, -T, z], 0x14161c, 0.3, 0);
    const lit = !!o.window, hw = lit ? 0.0055 : W * 0.3;
    for (const y of [T + 0.0016, -T - 0.0016]) for (let i = 0; i < 2; i++) {
      const a = at(i, 2, z0 + 0.016, z1 - 0.008), b = at(i + 1, 2, z0 + 0.016, z1 - 0.008);
      S.quad([mid(a) - hw, y, a], [mid(a) + hw, y, a], [mid(b) + hw, y, b], [mid(b) - hw, y, b], lit ? o.window : o.rib, lit ? 0 : 0.9, lit ? 1 : 0);
    }
    S.add(box(W * 2 + 0.012, o.thick + 0.0075, 0.018, mid(end - 0.004) - 0.0022, 0, end - 0.003), o.plate, 0.35, 0);
    const x = mid(top), y = T * 0.2, r = 0.0062, ring = (z, k) => [x + Math.cos(k * 2.0944) * r, y + Math.sin(k * 2.0944) * r, z];
    for (let k = 0; k < 3; k++) {                          /* the top round, still in the lips */
      S.quad(ring(top + 0.026, k), ring(top + 0.026, k + 1), ring(top - 0.004, k + 1), ring(top - 0.004, k), 0xd8a443, 1, 0);
      S.tri(ring(top - 0.004, k), ring(top - 0.004, k + 1), [x, y, top - 0.012], 0xd8a443, 1, 0);
    }
  }
  function casingGeometry(kind) {
    const S = shape(kind), band = S.band;
    const BRASS = 0xd8a443, STEEL = 0xb9bec8;
    if (kind === 0) {                  /* brass: open mouth, wall, extraction groove, rim, primer */
      band(0.0131, -0.0262, 0.0137, 0.02, 7, BRASS, 1, 0);
      band(0.0137, 0.02, 0.0108, 0.025, 7, 0x8a6424, 0.6, 0);
      band(0.0108, 0.025, 0.015, 0.0286, 7, BRASS, 1, 0);
      band(0.015, 0.0286, 0, 0.0308, 7, BRASS, 1, 0);
      band(0.0062, 0.0316, 0, 0.0318, 7, STEEL, 1, 0);
    } else if (kind === 1) {           /* shell: red hull ribbed by its two shades, opened crimp, tall brass head */
      band(0.0172, -0.0565, 0.0222, -0.048, 7, 0x8e1a14, 0.3, 0.05, 0x701410);
      band(0.0222, -0.048, 0.0222, 0.022, 7, 0xcb2a20, 0.35, 0.05, 0xa91f19);
      band(0.0238, 0.022, 0.025, 0.0548, 7, BRASS, 1, 0);
      band(0.0262, 0.0552, 0, 0.0562, 7, BRASS, 1, 0);
      band(0.008, 0.057, 0, 0.0574, 7, STEEL, 1, 0);
    } else if (kind === 2) {           /* cell: a battery with a lit core */
      band(0, -0.052, 0.028, -0.046, 6, 0x8d97ad, 1, 0);
      band(0.029, -0.046, 0.029, -0.021, 6, 0x343d55, 0.7, 0);
      band(0.029, -0.021, 0.029, 0.021, 6, 0x52f2ff, 0, 1);
      band(0.029, 0.021, 0.029, 0.046, 6, 0x343d55, 0.7, 0);
      band(0.028, 0.046, 0, 0.052, 6, 0x8d97ad, 1, 0);
    } else if (kind === 3) magazine(S, { len: 0.128, width: 0.019, thick: 0.029, bend: 0.009, body: 0x3a3f4c, rib: 0x5d6475, plate: 0x1b1d24 });
    else if (kind === 4) magazine(S, { len: 0.205, width: 0.0215, thick: 0.034, bend: 0.072, body: 0x333845, rib: 0x525968, plate: 0x1b1d24 });
    else magazine(S, { len: 0.16, width: 0.036, thick: 0.058, bend: 0.014, body: 0x3c465e, rib: 0x8d97ad, plate: 0x222631, window: 0x52f2ff });
    const g = S.done();
    /* cases are drawn at about 1.35 times real (a pistol case is 19 mm long and 5 mm in radius, a 12 bore 70 by 10 mm) */
    if (kind === 0) g.scale(0.46, 0.46, 0.465); else if (kind === 1) g.scale(0.55, 0.55, 0.75);
    return g;
  }

  /* ---------- torn-off robot parts: bent plate, bolt, broken cog, pipe stub, jagged shard. Each instance tints its own. ---------- */
  const DEBRIS = 5;
  function debrisGeometry(kind) {
    const S = shape(kind), band = S.band;
    if (kind === 0) {
      const flap = new THREE.BoxGeometry(0.75, 0.12, 0.95);
      flap.translate(0.37, 0, 0); flap.rotateZ(0.7); flap.translate(0.45, 0, 0.05);
      S.add(box(1.0, 0.12, 1.1, -0.05, 0, 0), 0xffffff, 0.6, 0);
      S.add(flap, 0xc8c8c8, 0.6, 0);
      for (let i = 0; i < 3; i++) {                        /* three rivet heads */
        const z = -0.35 + i * 0.35, tip = [-0.35, 0.16, z];
        const c = [[-0.44, 0.055, z], [-0.35, 0.055, z - 0.09], [-0.26, 0.055, z], [-0.35, 0.055, z + 0.09]];
        for (let k = 0; k < 4; k++) S.tri(c[k], c[(k + 1) % 4], tip, 0x6a6a6a, 1, 0);
      }
    } else if (kind === 1) {
      band(0, -0.55, 0.42, -0.52, 6, 0xd8d8d8, 1, 0);      /* hex head */
      band(0.42, -0.52, 0.42, -0.26, 6, 0xd8d8d8, 1, 0);
      band(0.42, -0.26, 0.18, -0.23, 6, 0xb0b0b0, 1, 0);
      band(0.18, -0.23, 0.25, 0.18, 6, 0xd8d8d8, 1, 0);    /* two swells of thread */
      band(0.17, 0.2, 0.22, 0.56, 6, 0xc0c0c0, 1, 0);
    } else if (kind === 2) {                               /* five teeth round a hole */
      const at = (i, n, r, z) => { const a = i / n * Math.PI * 2; return [Math.sin(a) * r, -Math.cos(a) * r, z]; };
      const rim = (i, z) => at(i, 10, i % 2 ? 0.5 : 0.76, z), hub = (i, z) => at(i, 5, 0.28, z);
      for (let i = 0; i < 5; i++) {
        for (const z of [0.13, -0.13]) {
          S.tri(hub(i, z), rim(i * 2, z), rim(i * 2 + 1, z), 0xe0e0e0, 0.8, 0);
          S.tri(hub(i, z), rim(i * 2 + 1, z), hub(i + 1, z), 0xe0e0e0, 0.8, 0);
          S.tri(hub(i + 1, z), rim(i * 2 + 1, z), rim(i * 2 + 2, z), 0xe0e0e0, 0.8, 0);
        }
      }
      for (let i = 0; i < 10; i++) S.quad(rim(i, 0.13), rim(i + 1, 0.13), rim(i + 1, -0.13), rim(i, -0.13), 0xb0b0b0, 0.8, 0);
    } else if (kind === 3) {
      band(0.3, -0.68, 0.3, 0.55, 6, 0xd0d0d0, 0.8, 0);
      band(0.3, 0.55, 0.39, 0.57, 6, 0xd0d0d0, 0.8, 0);
      band(0.39, 0.57, 0.39, 0.72, 6, 0xe4e4e4, 0.8, 0);
      band(0.39, 0.72, 0.23, 0.72, 6, 0xd0d0d0, 0.8, 0);
      band(0.23, 0.6, 0, 0.6, 6, 0x303030, 0.1, 0);        /* the dark bore */
    } else {
      const shard = new THREE.TetrahedronGeometry(0.85);
      shard.scale(1.5, 0.35, 0.8); shard.computeVertexNormals();
      S.add(shard, 0xf0f0f0, 0.7, 0);
    }
    return S.done();
  }

  /* the far stand-in: eight triangles of the right colour and length */
  function standInGeometry() {
    const S = shape(0), g = new THREE.OctahedronGeometry(1);
    g.computeVertexNormals();
    S.add(g, 0xffffff, 0.6, 0);
    return S.done();
  }

  /* one instanced mesh of solid pieces: fill it anew every tick with put(), then show() */
  function bucket(geo, mat, max, tinted) {
    const inst = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInst', inst);
    let mesh;
    if (tinted) mesh = instanced(geo, mat, max, 0);
    else {
      mesh = new THREE.InstancedMesh(geo, mat, max);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false;
      scene.add(mesh);
    }
    mesh.userData.fx = true;
    return { mesh, inst, n: 0 };
  }
  /* the matrix is dummy's, the colour (for a tinted bucket) is col's */
  function put(b, kind, fade, tinted) {
    const n = b.n++;
    b.mesh.setMatrixAt(n, dummy.matrix);
    if (tinted) b.mesh.setColorAt(n, col);
    b.inst.array[n * 2] = kind; b.inst.array[n * 2 + 1] = fade;
  }
  function show(b) {
    const m = b.mesh, n = b.n;
    m.count = n; m.visible = n > 0;
    if (!n) return;
    m.instanceMatrix.updateRange.count = n * 16; m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) { m.instanceColor.updateRange.count = n * 3; m.instanceColor.needsUpdate = true; }
    b.inst.updateRange.count = n * 2; b.inst.needsUpdate = true;
  }
  /* squared distance past which a bit is drawn as its stand-in: a scope brings far things near */
  const farFrom = () => { const d = IMPOSTOR / clamp((G.view && G.view.zoom) || 1, 0.2, 1); return d * d; };
  const eyeDist2 = (p) => { const e = G.view.eye, x = p.x - e.x, y = p.y - e.y, z = p.z - e.z; return x * x + y * y + z * z; };

  /* ================================================================ shaders */
  const FOG_U = () => ({ fogColor: { value: new THREE.Color(0x6a3a5e) }, fogNear: { value: 34 }, fogFar: { value: 170 } });
  const FOG_F = 'uniform vec3 fogColor; uniform float fogNear; uniform float fogFar; varying float vDepth;\n';

  function billMaterial(map) {
    const u = FOG_U(); u.map = { value: map };
    return new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: [
        'attribute vec3 aPos; attribute vec2 aShape; attribute vec4 aCol; attribute float aTex; attribute vec3 aTail;',
        'varying vec2 vUv; varying vec4 vCol; varying float vDepth;',
        'void main() {',
        '  vec4 mv = viewMatrix * vec4(aPos, 1.0);',
        '  vec2 corner = vec2(position.x, position.y * 2.0 - 1.0);',
        '  float cs = cos(aShape.y), sn = sin(aShape.y);',
        /* a fast spark is drawn out along its path as it looks on screen */
        '  vec2 tail = (mat3(viewMatrix) * aTail).xy; float len = length(tail);',
        '  if (len > 0.00001) { vec2 d = tail / len; mv.xy += d * corner.x * (aShape.x * 0.5 + len) + vec2(-d.y, d.x) * corner.y * aShape.x * 0.5; }',
        '  else mv.xy += mat2(cs, sn, -sn, cs) * corner * aShape.x * 0.5;',
        '  vDepth = -mv.z;',
        /* something big right in front of the eye would hide the game: thin it out */
        '  vCol = aCol * clamp((vDepth - 0.1) / (aShape.x * 0.75 + 0.15), 0.0, 1.0);',
        '  vUv = vec2((corner.x * 0.49 + 0.5 + aTex) * ' + (1 / TILES).toFixed(4) + ', corner.y * 0.49 + 0.5);',
        '  gl_Position = projectionMatrix * mv;',
        '}'].join('\n'),
      fragmentShader: 'uniform sampler2D map; varying vec2 vUv; varying vec4 vCol;\n' + FOG_F + [
        'void main() {',
        '  vec2 t = texture2D(map, vUv).rg;',
        '  vec4 c = vec4(vCol.rgb * t.g, vCol.a * t.r);',
        '  if (c.a > 0.004) c.rgb = mix(c.rgb, fogColor * c.a, smoothstep(fogNear, fogFar, vDepth));',
        '  gl_FragColor = c;',
        '}'].join('\n')
    });
  }

  function beamMaterial() {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: [
        'attribute vec3 aA; attribute vec3 aB; attribute vec3 aCol; attribute float aW;',
        'varying float vSide; varying vec3 vCol;',
        'void main() {',
        '  vec3 a = (viewMatrix * vec4(aA, 1.0)).xyz, b = (viewMatrix * vec4(aB, 1.0)).xyz;',
        '  vec3 d = b - a; float len = length(d); d = len > 0.0001 ? d / len : vec3(0.0, 0.0, -1.0);',
        '  vec3 p = mix(a, b, position.y);',
        '  vec3 s = cross(d, p); float sl = length(s); s = sl > 0.0001 ? s / sl : vec3(1.0, 0.0, 0.0);',
        /* never thinner than about a pixel and a half, so far ropes and tracers do not break up */
        '  float w = aW > 0.0 ? clamp(aW, -p.z * 0.0013, max(-p.z * 0.045, 0.004)) : 0.0;',
        '  p += s * position.x * w + d * (position.y * 2.0 - 1.0) * w * 0.6;',
        '  vSide = position.x; vCol = aCol;',
        '  gl_Position = projectionMatrix * vec4(p, 1.0);',
        '}'].join('\n'),
      fragmentShader: [
        'varying float vSide; varying vec3 vCol;',
        'void main() {',
        '  float s = abs(vSide);',
        '  float e = 1.0 - smoothstep(0.35, 1.0, s);',
        '  gl_FragColor = vec4(vCol * e + vec3((1.0 - smoothstep(0.0, 0.4, s)) * 0.25 * max(vCol.r, max(vCol.g, vCol.b))), 1.0);',
        '}'].join('\n')
    });
  }

  /* spark points: each has its own size, a hard bright core, and is never allowed to become a blob in front of the eye */
  function sparkMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 360 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: [
        'attribute vec3 color; attribute float aSize; uniform float uScale; varying vec3 vCol;',
        'void main() {',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  vCol = color;',
        '  gl_PointSize = clamp(aSize * uScale / -mv.z, 1.5, uScale * 0.075);',
        '  gl_Position = projectionMatrix * mv;',
        '}'].join('\n'),
      fragmentShader: [
        'varying vec3 vCol;',
        'void main() {',
        '  vec2 d = gl_PointCoord * 2.0 - 1.0;',
        '  float a = max(exp(-dot(d, d) * 4.5) - 0.012, 0.0);',
        '  gl_FragColor = vec4(vCol * a * 1.7, 1.0);',
        '}'].join('\n')
    });
  }

  function markMaterial(map) {
    const u = FOG_U(); u.map = { value: map };
    return new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: [
        'attribute vec2 aMark;',                                   /* picture, fade */
        'varying vec2 vUv; varying float vFade; varying float vDepth;',
        'void main() {',
        '  float row = floor(aMark.x * 0.25 + 0.01);',
        '  vUv = vec2((position.x * 0.5 + 0.5 + aMark.x - row * 4.0) * 0.25, (position.y * 0.5 + 0.5 + 1.0 - row) * 0.5);',
        '  vFade = aMark.y;',
        '  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);',
        '  vDepth = -mv.z; gl_Position = projectionMatrix * mv;',
        '}'].join('\n'),
      fragmentShader: 'uniform sampler2D map; varying vec2 vUv; varying float vFade;\n' + FOG_F + [
        'void main() {',
        '  vec4 t = texture2D(map, vUv) * vFade * (1.0 - smoothstep(fogNear, fogFar, vDepth));',
        '  if (t.a < 0.008) discard;',
        '  gl_FragColor = vec4(t.rgb * 0.86, t.a);',
        '}'].join('\n')
    });
  }

  function decalMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: FOG_U(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: [
        'attribute vec3 aMark;',                                   /* heat, fade, seed */
        'varying vec2 vP; varying vec3 vMark; varying vec3 vCol; varying float vDepth;',
        'void main() {',
        '  vP = position.xy; vMark = aMark; vCol = instanceColor;',
        '  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);',
        '  vDepth = -mv.z; gl_Position = projectionMatrix * mv;',
        '}'].join('\n'),
      fragmentShader: 'varying vec2 vP; varying vec3 vMark; varying vec3 vCol;\n' + FOG_F + [
        'void main() {',
        '  float r = length(vP), a = atan(vP.y, vP.x);',
        '  float edge = 0.86 + 0.08 * sin(a * 5.0 + vMark.z) + 0.05 * sin(a * 11.0 - vMark.z * 2.3);',
        '  float soot = (1.0 - smoothstep(edge * 0.25, edge, r)) * 0.66 * vMark.y;',
        '  float hot = exp(-r * r * 11.0) * vMark.x;',
        '  float rim = exp(-pow((r - 0.36) * 9.0, 2.0)) * vMark.x * vMark.x * 0.45;',
        '  vec3 rgb = vCol * (hot * 1.5 + rim) + vec3(hot * hot * hot * 0.8);',
        '  float fog = 1.0 - smoothstep(fogNear, fogFar, vDepth);',
        '  gl_FragColor = vec4(rgb * fog, soot * (1.0 - hot * 0.7) * fog);',
        '}'].join('\n')
    });
  }

  /* lit metal: the dusk sky and warm horizon are reflected in it. `tint` adds a colour per instance. */
  function solidMaterial(sunDir, tint) {
    const u = FOG_U(); u.sunDir = { value: sunDir };
    return new THREE.ShaderMaterial({
      uniforms: u, vertexColors: true, side: THREE.DoubleSide, defines: tint ? { TINT: 1 } : {},
      vertexShader: [
        'attribute vec3 aExtra; attribute vec2 aInst;',            /* aInst: kind, fade */
        'varying vec3 vN; varying vec3 vC; varying vec3 vV; varying vec2 vFx; varying float vFade; varying float vDepth;',
        'void main() {',
        '  if (abs(aExtra.x - aInst.x) > 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vN = vec3(0.0); vC = vec3(0.0); vV = vec3(0.0); vFx = vec2(0.0); vFade = 0.0; vDepth = 0.0; return; }',
        '  vec4 world = instanceMatrix * vec4(position, 1.0);',
        '  vN = mat3(instanceMatrix) * normal; vV = cameraPosition - world.xyz;',
        '  vC = color; vFx = aExtra.yz; vFade = aInst.y;',
        '#ifdef TINT',
        '  vC *= instanceColor;',
        '#endif',
        '  vec4 mv = viewMatrix * world; vDepth = -mv.z; gl_Position = projectionMatrix * mv;',
        '}'].join('\n'),
      fragmentShader: 'uniform vec3 sunDir; varying vec3 vN; varying vec3 vC; varying vec3 vV; varying vec2 vFx; varying float vFade;\n' + FOG_F + [
        'void main() {',
        '  if (vFade < 0.999 && fract(dot(gl_FragCoord.xy, vec2(0.7548777, 0.5698403))) > vFade) discard;',
        '  vec3 n = normalize(vN), v = normalize(vV);',
        '  if (dot(n, v) < 0.0) n = -n;',
        '  vec3 light = mix(vec3(0.24, 0.15, 0.2), vec3(0.6, 0.64, 0.92), n.y * 0.5 + 0.5) + vec3(0.1, 0.1, 0.14);',
        '  light += vec3(1.0, 0.69, 0.48) * max(dot(n, sunDir), 0.0);',
        '  vec3 r = reflect(-v, n);',
        '  vec3 env = mix(vec3(0.14, 0.1, 0.14), vec3(1.15, 0.66, 0.46), smoothstep(-0.45, 0.02, r.y));',
        '  env = mix(env, vec3(0.34, 0.3, 0.62), smoothstep(0.04, 0.42, r.y));',
        '  env = mix(env, vec3(1.0, 1.02, 1.2), smoothstep(0.55, 0.95, r.y));',
        '  vec3 c = vC * light * (1.0 - vFx.x * 0.55) + vC * env * vFx.x * 1.05;',
        '  c += vec3(1.0, 0.9, 0.72) * pow(max(dot(r, sunDir), 0.0), 28.0) * vFx.x * 0.8;',
        '  c += vec3(0.5) * pow(1.0 - max(dot(n, v), 0.0), 4.0) * vFx.x * 0.5;',
        '  c = mix(c, vC * 1.25, vFx.y);',
        '  c = mix(c, fogColor, smoothstep(fogNear, fogFar, vDepth));',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'].join('\n')
    });
  }

  /* screen-edge streaks: thin wedges placed straight in screen space */
  function speedMesh() {
    const N = 44, pos = [], seed = [];
    for (let i = 0; i < N; i++) {
      const a = (i + Math.random() * 0.8) / N * Math.PI * 2, s = Math.random(), t = Math.random();
      const corners = [[-1, 0], [1, 0], [0, 1]];
      for (let k = 0; k < 3; k++) { pos.push(corners[k][0], corners[k][1], 0); seed.push(a, s, t); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 3));
    const m = new THREE.ShaderMaterial({
      uniforms: { uT: { value: 0 }, uK: { value: 0 } },
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: [
        'attribute vec3 aSeed; uniform float uT; uniform float uK; varying float vA;',
        'void main() {',
        '  float f = fract(uT * (1.6 + aSeed.y * 1.4) + aSeed.z);',
        '  float ang = aSeed.x + sin(floor(uT * (1.6 + aSeed.y * 1.4) + aSeed.z) * 12.9) * 0.09;',
        '  vec2 d = vec2(cos(ang), sin(ang));',
        '  float r0 = mix(1.2, 0.86, uK) + aSeed.y * 0.14 + f * 0.34;',
        '  float len = (0.12 + aSeed.z * 0.26) * (0.4 + uK);',
        '  vec2 p = d * (r0 + position.y * len) + vec2(-d.y, d.x) * position.x * (0.0022 + aSeed.y * 0.0038) * (1.0 - position.y);',
        '  vA = uK * sin(f * 3.14159) * (0.27 + position.y * 0.15);',
        '  gl_Position = vec4(p, 0.0, 1.0);',
        '}'].join('\n'),
      fragmentShader: 'varying float vA; void main() { gl_FragColor = vec4(vec3(0.82, 0.9, 1.0), vA); }'
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 30;
    mesh.visible = false;
    mesh.userData.fx = true;
    scene.add(mesh);
    return mesh;
  }

  /* ================================================================ init */
  F.init = function (sc) {
    scene = sc;
    const T = SS.world.tex;

    /* the yard's sun, for the metal shader */
    let sunDir = new THREE.Vector3(0.5, 0.35, -0.8);
    for (let i = 0; i < scene.children.length; i++) if (scene.children[i].isDirectionalLight) { sunDir = scene.children[i].position.clone(); break; }
    sunDir.normalize();

    readLevel();

    /* debris: tumbling parts, a mesh a shape */
    const debrisMat = solidMaterial(sunDir, true);
    scrap = { next: 0, mat: debrisMat, b: [], d: pool(MAX_SCRAP, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, sp: 0, size: 0.2, c: 0xffffff, kind: 0 })) };
    for (let k = 0; k < DEBRIS; k++) scrap.b.push(bucket(debrisGeometry(k), debrisMat, MAX_SCRAP, true));
    far = bucket(standInGeometry(), debrisMat, MAX_SCRAP + MAX_CASING, true);

    /* sparks: one additive point cloud */
    sparks = { next: 0, live: 0, d: pool(MAX_SPARK, () => ({ life: 0, max: 1, vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1, grav: 9, floor: 0 })), pos: new Float32Array(MAX_SPARK * 3), colr: new Float32Array(MAX_SPARK * 3), size: new Float32Array(MAX_SPARK), v2: new THREE.Vector2() };
    for (let i = 0; i < MAX_SPARK; i++) sparks.pos[i * 3 + 1] = -999;
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sparks.pos, 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('color', new THREE.BufferAttribute(sparks.colr, 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('aSize', new THREE.BufferAttribute(sparks.size, 1).setUsage(THREE.DynamicDrawUsage));
    sparks.geo = sg;
    sparks.mesh = new THREE.Points(sg, sparkMaterial());
    sparks.mesh.frustumCulled = false;
    sparks.mesh.renderOrder = 4;
    sparks.mesh.visible = false;
    scene.add(sparks.mesh);

    /* billboards: glow puffs, smoke and fire */
    bills = quadBatch(MAX_BILL, [['aPos', 3], ['aShape', 2], ['aCol', 4], ['aTex', 1], ['aTail', 3]], billMaterial(billTexture()), 3);
    bills.next = 0;
    bills.d = pool(MAX_BILL, () => ({ life: 0, max: 1, delay: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, drag: 0, lift: 0, s0: 1, s1: 1, rot: 0, spin: 0,
      r0: 0, g0: 0, b0: 0, a0: 0, r1: 0, g1: 0, b1: 0, a1: 0, turn: 1, inT: 0, hold: false, tex: 0, tail: 0, bounce: false, floor: 0 }));

    /* beams: tracers first, then the short streaks of ricochets */
    const bm = beamMaterial(), layout = [['aA', 3], ['aB', 3], ['aCol', 3], ['aW', 1]];
    beams = quadBatch(BEAMS, layout, bm, 5);
    beams.geo.instanceCount = BEAMS;
    beams.d = pool(BEAMS, () => ({ life: 0, max: 1, w: 0.05, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, r: 1, g: 1, b: 1,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, nx: 0, ny: 1, nz: 0, px: 0, py: 0, pz: 0, floor: 0 }));

    /* immediate-mode lines: they last until they have been drawn once */
    lines = quadBatch(MAX_LINE, layout, bm, 5);
    lines.n = 0; lines.drawn = 0; lines.tick = 0; lines.stamp = new Int32Array(MAX_LINE);
    lines.mesh.onBeforeRender = () => { lines.drawn = lines.n; };

    /* a soft band with a bright leading edge: brightness by radius 0.6, 0.68 .. 1.0 */
    const rg = new THREE.RingGeometry(0.6, 1, 48, 5), band = [0, 0.03, 0.09, 0.3, 1, 0];
    const rp = rg.attributes.position, rc = new Float32Array(rp.count * 3);
    for (let i = 0; i < rp.count; i++) rc.fill(band[Math.round((Math.hypot(rp.getX(i), rp.getY(i)) - 0.6) / 0.08)] || 0, i * 3, i * 3 + 3);
    rg.setAttribute('color', new THREE.BufferAttribute(rc, 3));
    rg.rotateX(-Math.PI / 2);
    rings = { mesh: instanced(rg, new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide, fog: false }), MAX_RING, 2),
      d: pool(MAX_RING, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, r0: 1, r1: 4, r: 1, g: 1, b: 1 })) };

    /* shock walls: a low ring of light that rolls outward */
    const wg = new THREE.CylinderGeometry(1, 1, 1, 48, 3, true);
    wg.translate(0, 0.5, 0);
    const wp = wg.attributes.position, wc = new Float32Array(wp.count * 3);
    for (let i = 0; i < wp.count; i++) { const k = Math.pow(1 - clamp(wp.getY(i), 0, 1), 2); wc[i * 3] = wc[i * 3 + 1] = wc[i * 3 + 2] = k; }
    wg.setAttribute('color', new THREE.BufferAttribute(wc, 3));
    walls = { mesh: instanced(wg, new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide, fog: false }), MAX_WALL, 2),
      d: pool(MAX_WALL, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, r1: 8, h: 1, r: 1, g: 1, b: 1 })) };

    /* scorch marks */
    const dg = new THREE.PlaneGeometry(2, 2);
    const mark = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DECAL * 3), 3).setUsage(THREE.DynamicDrawUsage);
    dg.setAttribute('aMark', mark);
    decals = { next: 0, mark, mesh: instanced(dg, decalMaterial(), MAX_DECAL, 1),
      d: pool(MAX_DECAL, () => ({ life: 0, max: 1, m: new THREE.Matrix4(), r: 1, g: 1, b: 1, seed: 0 })) };

    /* marks: punch dents first, then bullet holes; one draw call for both */
    const mg = new THREE.PlaneGeometry(2, 2), MARKS = MAX_DENT + MAX_HOLE;
    const info = new THREE.InstancedBufferAttribute(new Float32Array(MARKS * 2), 2).setUsage(THREE.DynamicDrawUsage);
    mg.setAttribute('aMark', info);
    marks = { nextHole: MAX_DENT, info, map: markTexture(), mesh: null, d: pool(MARKS, () => ({ life: 0, max: 1, m: new THREE.Matrix4(), tile: 0 })) };
    marks.mesh = instanced(mg, markMaterial(marks.map), MARKS, 1);
    marks.mesh.userData.fx = true;

    /* spent casings, a mesh a kind */
    const casingMat = solidMaterial(sunDir, false);
    casings = { next: 0, mat: casingMat, b: [], d: pool(MAX_CASING, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, kind: 0, age: 0, hit: false, rest: false })) };
    for (let k = 0; k < HALF_H.length; k++) casings.b.push(bucket(casingGeometry(k), casingMat, MAX_CASING, false));

    speed = { mesh: speedMesh(), k: 0, want: 0, hold: 0, driven: false };

    light = { l: new THREE.PointLight(0xffffff, 0, 30, 2), life: 0, max: 1, power: 0 };
    scene.add(light.l);
    indexScene(1e9);
    setTimeout(warm, 0);                     /* after the rest of start-up, while the title screen is up */
  };

  /* ================================================================ particles */
  F.scrap = function (x, y, z, count, color, speedIn, size) {
    count = q(count);
    for (let i = 0; i < count; i++) {
      const k = scrap.next < cap(MAX_SCRAP) ? scrap.next : 0, p = scrap.d[k]; scrap.next = k + 1;
      const a = Math.random() * Math.PI * 2, up = rand(0.25, 1), sp = (speedIn || 7) * rand(0.35, 1);
      p.x = x + rand(-0.3, 0.3); p.y = Math.max(0.2, y + rand(-0.3, 0.3)); p.z = z + rand(-0.3, 0.3);
      p.vx = Math.cos(a) * sp * (1 - up * 0.5); p.vz = Math.sin(a) * sp * (1 - up * 0.5); p.vy = up * sp * 1.25;
      p.rx = Math.random() * 6; p.ry = Math.random() * 6; p.sp = rand(-9, 9);
      p.size = (size || 0.24) * rand(0.6, 1.5); p.max = p.life = rand(1.1, 2.3);
      p.c = Array.isArray(color) ? SS.pick(color) : color;
      p.kind = (Math.random() * DEBRIS) | 0;
    }
  };

  function spark(x, y, z, vx, vy, vz, r, g, b, life, grav, floor, size) {
    const k = sparks.next < cap(MAX_SPARK) ? sparks.next : 0, p = sparks.d[k]; sparks.next = k + 1;
    sparks.pos[k * 3] = x; sparks.pos[k * 3 + 1] = y; sparks.pos[k * 3 + 2] = z;
    sparks.colr[k * 3] = r; sparks.colr[k * 3 + 1] = g; sparks.colr[k * 3 + 2] = b;
    sparks.size[k] = size || 0.24;
    sparks.geo.attributes.aSize.needsUpdate = true;
    p.vx = vx; p.vy = vy; p.vz = vz; p.r = r; p.g = g; p.b = b; p.grav = grav; p.floor = floor + 0.05;
    p.max = p.life = life;
    sparks.live++;
  }

  F.sparks = function (x, y, z, count, color, speedIn, life, grav, size) {
    /* a hit's handful of sparks right by the sight while aiming: fewer, smaller, brief (bursts of 12 or more are left) */
    if (count <= 10 && aiming()) {
      const o = fromSight(x, y, z, 0);
      if (o.ahead > 1.2 && o.dist < 0.7) {
        count = Math.min(count, 3); size = (size || 0.24) * 0.6; life = Math.min(life || 0.45, 0.08); speedIn = Math.min(speedIn || 8, 4);
        x += o.x * 0.12; y += o.y * 0.12; z += o.z * 0.12;
      }
    }
    col.setHex(color);
    count = q(count);
    const floor = ground(x, y, z);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, e = rand(-1, 1), h = Math.sqrt(1 - e * e), sp = (speedIn || 8) * rand(0.3, 1);
      spark(x, y, z, Math.cos(a) * h * sp, e * sp, Math.sin(a) * h * sp, col.r, col.g, col.b, (life || 0.45) * rand(0.6, 1.2), grav == null ? 9 : grav, floor,
        (size || 0.24) * rand(0.65, 1.2));
    }
  };

  /* ---------- billboards ---------- */
  function bill(tex, x, y, z, s0, s1, life) {
    let p = null;
    const max = cap(MAX_BILL);
    if (bills.next >= max) bills.next = 0;
    for (let i = 0; i < max; i++) {
      const k = (bills.next + i) % max;
      if (bills.d[k].life <= 0) { p = bills.d[k]; bills.next = (k + 1) % max; break; }
    }
    if (!p) { p = bills.d[bills.next]; bills.next = (bills.next + 1) % max; }
    p.tex = tex; p.x = x; p.y = y; p.z = z; p.s0 = s0; p.s1 = s1; p.max = p.life = life;
    p.delay = p.vx = p.vy = p.vz = p.drag = p.lift = p.spin = p.inT = p.tail = 0; p.turn = 1; p.hold = p.bounce = false;
    p.rot = tex ? Math.random() * 6.28 : 0;
    return p;
  }
  /* colour at birth and (a share of its life later) colour it turns into; `glow` adds light, `cover` hides what is behind */
  function tint(p, hex0, glow0, cover0, hex1, glow1, cover1) {
    col.setHex(hex0);
    const k0 = glow0 + cover0;
    p.r0 = col.r * k0; p.g0 = col.g * k0; p.b0 = col.b * k0; p.a0 = cover0;
    if (hex1 === undefined) { p.r1 = p.r0; p.g1 = p.g0; p.b1 = p.b0; p.a1 = p.a0; return; }
    col.setHex(hex1);
    const k1 = glow1 + cover1;
    p.r1 = col.r * k1; p.g1 = col.g * k1; p.b1 = col.b * k1; p.a1 = cover1;
  }

  F.puff = function (x, y, z, color, s0, s1, life) {
    tint(bill(0, x, y, z, s0, s1, life), color, 1, 0);
  };

  F.smoke = function (x, y, z, size, life) {
    const s = size || 0.3, l = life || 0.5;
    const p = bill(1, x + rand(-0.15, 0.15) * s, y + rand(-0.1, 0.1) * s, z + rand(-0.15, 0.15) * s, s, s * 3.2, l * rand(0.85, 1.25));
    p.vx = rand(-0.35, 0.35); p.vz = rand(-0.35, 0.35); p.vy = rand(0.1, 0.45); p.lift = 0.5; p.drag = 1.2;
    p.spin = rand(-0.9, 0.9); p.inT = 0.12;
    tint(p, 0xa8a4bc, 0, 0.55);
  };

  /* ---------- beams ---------- */
  function writeBeam(data, i, ax, ay, az, bx, by, bz, r, g, b, w) {
    const o = i * STRIDE;
    data[o] = ax; data[o + 1] = ay; data[o + 2] = az; data[o + 3] = bx; data[o + 4] = by; data[o + 5] = bz;
    data[o + 6] = r; data[o + 7] = g; data[o + 8] = b; data[o + 9] = w;
  }

  F.tracer = function (ax, ay, az, bx, by, bz, color, width, life) {
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    if (len < 0.05) return;
    /* the player's own shot while aiming: the near end would be a bright line under the dot, so start further out */
    if (width < 0.1 && len > 3 && aiming()) {
      const e = G.view.eye;
      if (Math.hypot(ax - e.x, ay - e.y, az - e.z) < 1.6) {
        const k = Math.min(0.6, 3 / len);
        ax += (bx - ax) * k; ay += (by - ay) * k; az += (bz - az) * k;
      }
    }
    const t = slot(beams.d, 0, MAX_TRACER), i = beams.d.indexOf(t);
    col.setHex(color);
    t.ax = ax; t.ay = ay; t.az = az; t.bx = bx; t.by = by; t.bz = bz; t.r = col.r; t.g = col.g; t.b = col.b;
    t.w = width; t.max = t.life = life;
    writeBeam(beams.data, i, ax, ay, az, bx, by, bz, t.r, t.g, t.b, width * 0.68);
    beams.buf.needsUpdate = true; beams.mesh.visible = true;
  };

  /* a hot chip of metal flying off a surface: drawn as a short streak along its path, bounces off what it came from */
  function streak(x, y, z, vx, vy, vz, nx, ny, nz, hex, width, life, tail) {
    const s = slot(beams.d, MAX_TRACER, MAX_TRACER + cap(MAX_STREAK));
    col.setHex(hex);
    s.x = s.px = x; s.y = s.py = y; s.z = s.pz = z; s.vx = vx; s.vy = vy; s.vz = vz; s.nx = nx; s.ny = ny; s.nz = nz;
    s.r = col.r; s.g = col.g; s.b = col.b; s.w = width; s.max = s.life = life; s.floor = ground(x, y, z) + 0.02;
    s.tail = tail || 0.028;
    beams.mesh.visible = true;
  }

  F.line = function (ax, ay, az, bx, by, bz, color, width) {
    if (lines.drawn > 0) dropLines(lines.drawn);                 /* the old picture has been shown: start again */
    if (lines.n >= MAX_LINE) return;
    col.setHex(color || 0x39e6ff);
    writeBeam(lines.data, lines.n, ax, ay, az, bx, by, bz, col.r, col.g, col.b, (width || 0.03) * 0.8);
    lines.stamp[lines.n] = lines.tick;
    lines.n++;
    lines.geo.instanceCount = lines.n; lines.mesh.visible = true; lines.buf.needsUpdate = true;
  };
  function dropLines(k) {
    lines.data.copyWithin(0, k * STRIDE, lines.n * STRIDE);
    lines.stamp.copyWithin(0, k, lines.n);
    lines.n -= k; lines.drawn = 0;
    lines.geo.instanceCount = lines.n; lines.mesh.visible = lines.n > 0; lines.buf.needsUpdate = true;
  }

  F.ring = function (x, y, z, color, r0, r1, life) {
    const r = slot(rings.d, 0, MAX_RING);
    col.setHex(color);
    r.x = x; r.y = y; r.z = z; r.r0 = r0; r.r1 = r1; r.r = col.r; r.g = col.g; r.b = col.b; r.max = r.life = life;
  };

  /* A brief flash is a gun going off, many times a second: weak and short in reach, so that a wall 1.5 m away gains
     well under a fifth of its brightness. Blasts and punches (longer than 0.1 s, or far stronger) keep their light. */
  F.flash = function (x, y, z, color, power, life) {
    const shot = life <= 0.1;
    if (shot) power = Math.min(power, SHOT_LIGHT);
    if (light.life > 0 && light.l.intensity > power) return;
    light.l.distance = shot ? 5 : 30;
    light.l.position.set(x, y, z); light.l.color.setHex(color);
    light.power = power; light.max = light.life = life; light.l.intensity = power;
  };

  /* ---------- scorch marks ---------- */
  function scorch(x, y, z, nx, ny, nz, color, size, life) {
    const d = decals.d[decals.next]; decals.next = (decals.next + 1) % MAX_DECAL;
    tmpV.set(nx, ny, nz);
    dummy.position.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012);
    dummy.quaternion.setFromUnitVectors(zAxis, tmpV);
    dummy.rotateZ(Math.random() * 6.28);
    dummy.scale.set(size, size, size);
    dummy.updateMatrix();
    d.m.copy(dummy.matrix);
    dummy.quaternion.set(0, 0, 0, 1);
    col.setHex(color);
    d.r = col.r; d.g = col.g; d.b = col.b; d.seed = Math.random() * 6.28; d.max = d.life = life;
  }

  /* ---------- finding the drawn surface ----------
     Collision is a grid; the picture can stand a few centimetres inside it. A mark has to lie on what is drawn. */
  const ray = new THREE.Raycaster(), rayHits = [], snapPt = new THREE.Vector3(), rayD = new THREE.Vector3();
  let found = null;                                   /* the mesh the last search landed on */

  /* Raycasting a big merged mesh walks every triangle. The static ones are sorted once into columns of CELL metres. */
  const CELL = 2, BIG_MESH = 200, index = new WeakMap();
  const cellKey = (i, j) => (i + 2048) * 4096 + (j + 2048);
  const drawn = (o) => o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && !o.userData.fx && o.material && !o.material.transparent;
  const triCount = (g) => (g.index ? g.index.count : g.attributes.position ? g.attributes.position.count : 0) / 3;
  function indexMesh(o) {
    const geo = o.geometry, at = geo.attributes.position, ix = geo.index, n = triCount(geo) | 0;
    const pos = new Float32Array(n * 9), box = new Float32Array(n * 6), lists = new Map(), big = [];
    for (let t = 0; t < n; t++) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let k = 0; k < 3; k++) {
        const v = ix ? ix.getX(t * 3 + k) : t * 3 + k, j = t * 9 + k * 3;
        tmpV.fromBufferAttribute(at, v).applyMatrix4(o.matrixWorld);
        pos[j] = tmpV.x; pos[j + 1] = tmpV.y; pos[j + 2] = tmpV.z;
        x0 = Math.min(x0, tmpV.x); x1 = Math.max(x1, tmpV.x); y0 = Math.min(y0, tmpV.y); y1 = Math.max(y1, tmpV.y);
        z0 = Math.min(z0, tmpV.z); z1 = Math.max(z1, tmpV.z);
      }
      const b = t * 6;
      box[b] = x0 - 0.01; box[b + 1] = x1 + 0.01; box[b + 2] = y0 - 0.01; box[b + 3] = y1 + 0.01; box[b + 4] = z0 - 0.01; box[b + 5] = z1 + 0.01;
      const i0 = Math.floor(x0 / CELL), i1 = Math.floor(x1 / CELL), j0 = Math.floor(z0 / CELL), j1 = Math.floor(z1 / CELL);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 48) { big.push(t); continue; }        /* a floor slab: always tested */
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const key = cellKey(i, j), l = lists.get(key);
        if (l) l.push(t); else lists.set(key, [t]);
      }
    }
    const e = o.matrixWorld.elements;
    index.set(o, { geo, ver: at.version, pos, box, lists, big, m: [e[0], e[5], e[10], e[12], e[13], e[14]] });
  }
  /* index the big static meshes that are not yet (at most `max` of them in one call) */
  function indexScene(max) {
    const list = scene.children;
    for (let i = 0; i < list.length && max > 0; i++) {
      const o = list[i];
      if (!drawn(o) || !o.geometry) continue;
      if (!o.geometry.boundingSphere && o.geometry.attributes.position) o.geometry.computeBoundingSphere();
      const had = index.get(o);                          /* once; again only if its geometry is replaced */
      if ((had && had.geo === o.geometry && had.ver === o.geometry.attributes.position.version) || triCount(o.geometry) < BIG_MESH) continue;
      o.updateWorldMatrix(true, false);
      if (o.matrixWorld.determinant() < 0) continue;       /* mirrored: the winding flips, leave it to three */
      indexMesh(o); max--;
    }
  }
  const tA = new THREE.Vector3(), tB = new THREE.Vector3(), tC = new THREE.Vector3(), tHit = new THREE.Vector3();
  const seg = new Float32Array(6);                    /* the box around the ray: minX maxX minY maxY minZ maxZ */
  let nearT = 0;
  function testTris(rec, ids, o, back) {
    const p = rec.pos, q = rec.box, s = seg, r = ray.ray;
    for (let k = 0; k < ids.length; k++) {
      const b = ids[k] * 6, j = ids[k] * 9;
      if (q[b] > s[1] || q[b + 1] < s[0] || q[b + 2] > s[3] || q[b + 3] < s[2] || q[b + 4] > s[5] || q[b + 5] < s[4]) continue;
      tA.set(p[j], p[j + 1], p[j + 2]); tB.set(p[j + 3], p[j + 4], p[j + 5]); tC.set(p[j + 6], p[j + 7], p[j + 8]);
      if (!r.intersectTriangle(tA, tB, tC, back, tHit)) continue;
      const d = tHit.distanceTo(r.origin);
      if (d < nearT) { nearT = d; snapPt.copy(tHit); found = o; }
    }
  }
  function surface(x, y, z, nx, ny, nz, only) {
    const o0 = ray.ray.origin.set(x + nx * 0.35, y + ny * 0.35, z + nz * 0.35);
    const dir = ray.ray.direction.copy(rayD.set(-nx, -ny, -nz));
    ray.near = 0; ray.far = 0.62;
    nearT = ray.far; found = null;
    const x1 = o0.x + dir.x * ray.far, y1 = o0.y + dir.y * ray.far, z1 = o0.z + dir.z * ray.far;
    seg[0] = Math.min(o0.x, x1); seg[1] = Math.max(o0.x, x1); seg[2] = Math.min(o0.y, y1); seg[3] = Math.max(o0.y, y1);
    seg[4] = Math.min(o0.z, z1); seg[5] = Math.max(o0.z, z1);
    const i0 = Math.floor(seg[0] / CELL), i1 = Math.floor(seg[1] / CELL);
    const j0 = Math.floor(seg[4] / CELL), j1 = Math.floor(seg[5] / CELL);
    const list = scene.children;
    for (let n = 0; n < list.length; n++) {
      const o = list[n];
      if (!drawn(o) || !o.visible || (only && o !== only)) continue;
      const rec = index.get(o), e = o.matrixWorld.elements;
      if (rec && rec.geo === o.geometry && rec.ver === o.geometry.attributes.position.version &&
          rec.m[0] === e[0] && rec.m[1] === e[5] && rec.m[2] === e[10] && rec.m[3] === e[12] && rec.m[4] === e[13] && rec.m[5] === e[14]) {
        const back = !o.material.side;                              /* FrontSide (0, or an array): skip back faces */
        if (rec.big.length) testTris(rec, rec.big, o, back);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const ids = rec.lists.get(cellKey(i, j)); if (ids) testTris(rec, ids, o, back); }
      } else {                                                      /* small, new or moved: three's own test */
        rayHits.length = 0;
        o.raycast(ray, rayHits);
        for (let k = 0; k < rayHits.length; k++) if (rayHits[k].distance < nearT) { nearT = rayHits[k].distance; snapPt.copy(rayHits[k].point); found = o; }
      }
    }
    rayHits.length = 0;
    return found !== null;
  }
  /* bullet holes come in bursts on the same wall: remember how far that wall stands from its collision plane */
  const snapMemo = pool(8, () => ({ nx: 0, ny: 0, nz: 0, plane: 1e9, cx: 0, cy: 0, cz: 0, off: 0 }));
  let memoNext = 0;
  function snapOffset(x, y, z, nx, ny, nz) {
    const plane = x * nx + y * ny + z * nz, cx = Math.floor(x / 2), cy = Math.floor(y / 1.2), cz = Math.floor(z / 2);
    for (let i = 0; i < snapMemo.length; i++) {
      const m = snapMemo[i];
      if (m.nx === nx && m.ny === ny && m.nz === nz && Math.abs(m.plane - plane) < 0.02 && (nx || m.cx === cx) && (ny || m.cy === cy) && (nz || m.cz === cz)) return m.off;
    }
    const off = surface(x, y, z, nx, ny, nz) ? (snapPt.x - x) * nx + (snapPt.y - y) * ny + (snapPt.z - z) * nz : 0;
    const m = snapMemo[memoNext]; memoNext = (memoNext + 1) % snapMemo.length;
    m.nx = nx; m.ny = ny; m.nz = nz; m.plane = plane; m.cx = cx; m.cy = cy; m.cz = cz; m.off = off;
    return off;
  }

  /* axes lying in a surface: right and up as a player facing it sees them */
  const axR = new THREE.Vector3(), axU = new THREE.Vector3(), axN = new THREE.Vector3(), basis = new THREE.Matrix4();
  function surfaceAxes(nx, ny, nz) {
    axN.set(nx, ny, nz);
    if (Math.abs(ny) > 0.9) { const yaw = G.p.yaw || 0; axU.set(-Math.sin(yaw), 0, -Math.cos(yaw)); } else axU.set(0, 1, 0);
    axR.crossVectors(axU, axN).normalize();
    axU.crossVectors(axN, axR).normalize();
  }

  function putMark(i, x, y, z, size, turn, tile, life) {
    const d = marks.d[i];
    basis.makeBasis(axR, axU, axN);
    dummy.position.set(x + axN.x * 0.006, y + axN.y * 0.006, z + axN.z * 0.006);
    dummy.quaternion.setFromRotationMatrix(basis);
    dummy.rotateZ(turn);
    dummy.scale.set(size, size, size);
    dummy.updateMatrix();
    d.m.copy(dummy.matrix);
    dummy.quaternion.set(0, 0, 0, 1);
    d.tile = tile; d.max = d.life = life;
  }

  function bulletHole(x, y, z, nx, ny, nz, big) {
    const off = snapOffset(x, y, z, nx, ny, nz);
    const i = marks.nextHole; marks.nextHole = i + 1 >= MAX_DENT + MAX_HOLE ? MAX_DENT : i + 1;
    surfaceAxes(nx, ny, nz);
    putMark(i, x + nx * off, y + ny * off, z + nz * off, big ? 0.17 : rand(0.08, 0.1), Math.random() * 6.28, Math.random() < 0.5 ? 2 : 3, big ? 10 : 8);
    return off;
  }

  /* a dent must not hang over an edge into thin air: try smaller until all four sides still lie on the same face */
  function dentSize(x, y, z, nx, ny, nz) {
    if (!surface(x, y, z, nx, ny, nz)) return 0.31;           /* nothing drawn to measure against */
    const face = found;
    for (let size = 0.31; size > 0.14; size *= 0.72) {
      let ok = true;
      for (let k = 0; k < 4 && ok; k++) {
        const a = (k < 2 ? axR : axU), s = (k % 2 ? -1 : 1) * size * 0.78;
        const px = x + a.x * s, py = y + a.y * s, pz = z + a.z * s;
        ok = surface(px, py, pz, nx, ny, nz, face) && Math.abs((snapPt.x - px) * nx + (snapPt.y - py) * ny + (snapPt.z - pz) * nz) < 0.03;
      }
      if (ok) return size;
    }
    return 0.07;
  }

  /* ---------- flying bits drawn as billboards (all in one draw call) ---------- */
  /* a hot spark: a thin bright streak along its path that falls and skips off the floor */
  function ember(x, y, z, vx, vy, vz, color, size, life, floor) {
    const p = bill(0, x, y, z, size, size * 0.55, life);
    p.vx = vx; p.vy = vy; p.vz = vz; p.lift = -13; p.drag = 1.4; p.tail = 0.022; p.bounce = true; p.floor = floor + 0.02; p.hold = true;
    tint(p, color, 2.6, 0);
  }
  /* a solid piece knocked loose: tile 2 = chip, 3 = splinter */
  function piece(tile, x, y, z, vx, vy, vz, color, size, life, floor) {
    const p = bill(tile, x, y, z, size, size * 0.9, life);
    p.vx = vx; p.vy = vy; p.vz = vz; p.lift = -15; p.drag = 0.8; p.spin = rand(-13, 13); p.bounce = true; p.floor = floor + size * 0.2; p.hold = true;
    tint(p, color, 0, 1);
  }
  /* direction in the plane of the surface plus some way out of it, using the axes set by surfaceAxes */
  const fan = { x: 0, y: 0, z: 0 };
  function spray(a, along, out) {
    const c = Math.cos(a) * along, s = Math.sin(a) * along;
    fan.x = axR.x * c + axU.x * s + axN.x * out; fan.y = axR.y * c + axU.y * s + axN.y * out; fan.z = axR.z * c + axU.z * s + axN.z * out;
    return fan;
  }

  const WALL_GRIT = [0xc9bcae, 0x8f8078, 0xa9604a, 0xe0d6c8];
  const METAL_BITS = [0xc4ccd8, 0x8c94a4, 0xe08a3c, 0x9a5434, 0x5d6272];
  const WOOD_BITS = [0xd9a86a, 0xb57f45, 0xeac894, 0x8a5c30];

  /* what a prop is made of, when the caller does not say: the nearest prop at the point */
  const PROP_STUFF = { barrel: 'metal', jammer: 'metal', pad: 'metal', crate: 'wood' };
  function propStuff(x, y, z) {
    const list = SS.props && SS.props.list;
    let best = 1e9, out;
    if (list) for (let i = 0; i < list.length; i++) {
      const o = list[i], d = Math.hypot(o.x - x, o.z - z) - (o.r || 0.5);
      if (d < 0.6 && d < best && y > o.y - 0.4 && y < o.y + 2.6) { best = d; out = PROP_STUFF[o.kind]; }
    }
    return out;
  }

  /* A fist arriving at x/y/z on a surface with normal n. kind: 'wall', 'robot', 'prop' (null or a swing at air: nothing).
     material: 'metal' | 'wood' | 'concrete' | 'robot'; left out, a wall is concrete and a prop is known by its kind. */
  F.meleeHit = function (x, y, z, nx, ny, nz, kind, material) {
    if (kind === null || !isFinite(x + y + z)) return;
    const e = G.view.eye;
    let len = Math.hypot(nx || 0, ny || 0, nz || 0);
    if (!(len > 0.001)) { nx = e.x - x; ny = e.y - y; nz = e.z - z; len = Math.hypot(nx, ny, nz) || 1; }
    nx /= len; ny /= len; nz /= len;
    const wall = kind !== 'robot' && kind !== 'prop';
    const stuff = kind === 'robot' ? 'robot' : material || (kind === 'prop' ? propStuff(x, y, z) || 'wood' : 'concrete');
    const robot = stuff === 'robot', steel = robot || stuff === 'metal', timber = stuff === 'wood';
    if (wall) { if (surface(x, y, z, nx, ny, nz)) { x = snapPt.x; y = snapPt.y; z = snapPt.z; } }
    else {                                        /* a point inside or on a body: burst just this side of it */
      const dx = e.x - x, dy = e.y - y, dz = e.z - z, d = Math.hypot(dx, dy, dz) || 1, pull = Math.min(0.22, d * 0.2);
      x += dx / d * pull; y += dy / d * pull; z += dz / d * pull;
    }
    surfaceAxes(nx, ny, nz);
    const floor = ground(x + nx * 0.2, y, z + nz * 0.2);
    const px = x + nx * 0.07, py = y + ny * 0.07, pz = z + nz * 0.07;

    /* the instant of contact */
    tint(bill(0, px, py, pz, steel ? 0.5 : 0.3, steel ? 1.05 : 0.7, 0.085), steel ? 0xfff1cc : 0xfff6e8, steel ? 1.6 : 0.8, 0);
    F.flash(x + nx * 0.3, y + ny * 0.3, z + nz * 0.3, steel ? 0xffc070 : 0xffe4c0, steel ? 2.4 : 1.1, steel ? 0.14 : 0.09);
    if (wall) {                                   /* and what it leaves behind */
      const size = dentSize(x, y, z, nx, ny, nz);
      putMark(marks.d.indexOf(slot(marks.d, 0, MAX_DENT)), x, y, z, size, rand(-0.35, 0.35), (steel ? 4 : timber ? 6 : 0) + (Math.random() < 0.5 ? 0 : 1), 8.5);
    }

    if (!steel && !timber) {
      /* a ring of dust thrown flat along the surface, then a soft cloud that hangs and sinks */
      let n = q(16);
      for (let i = 0; i < n; i++) {
        const a = (i + Math.random() * 1.6) / n * Math.PI * 2, v = spray(a, rand(1.4, 4.2), rand(0.15, 0.9));
        const p = bill(1, px, py, pz, rand(0.07, 0.13), rand(0.22, 0.6), rand(0.35, 0.95));
        p.vx = v.x; p.vy = v.y; p.vz = v.z; p.drag = 5.5; p.lift = -0.35; p.spin = rand(-2.2, 2.2); p.hold = true;
        tint(p, i % 3 ? 0xc6b4a4 : 0xa8908a, 0.04, rand(0.3, 0.52));
      }
      n = q(3);                                    /* thin, so the burst and the dent show through it */
      for (let i = 0; i < n; i++) {
        const v = spray(Math.random() * 6.28, rand(0.5, 1.3), rand(0.7, 1.6));
        const p = bill(1, px, py, pz, 0.18, rand(0.6, 0.9), rand(0.8, 1.3));
        p.vx = v.x; p.vy = v.y; p.vz = v.z; p.drag = 3.2; p.lift = -0.25; p.spin = rand(-0.8, 0.8); p.inT = 0.12;
        tint(p, 0xa8968e, 0, 0.2);
      }
      n = q(9);
      for (let i = 0; i < n; i++) {
        const v = spray(Math.random() * 6.28, rand(1.5, 5), rand(0.8, 3.2));
        ember(px, py, pz, v.x, v.y + rand(0, 1.6), v.z, i % 3 ? 0xffb860 : 0xffe6b0, 0.022, rand(0.18, 0.42), floor);
      }
      n = q(12);
      for (let i = 0; i < n; i++) {
        const v = spray(Math.random() * 6.28, rand(0.8, 3), rand(0.7, 2.6));
        piece(2, px, py, pz, v.x, v.y + rand(0.3, 2.2), v.z, SS.pick(WALL_GRIT), rand(0.022, 0.058), rand(0.8, 1.35), floor);
      }
    } else if (steel) {
      /* steel on steel: a hard spray of sparks and torn chips */
      let n = q(26);
      for (let i = 0; i < n; i++) {
        const v = spray((i + Math.random()) / n * Math.PI * 2, rand(2.5, 7.5), rand(0.5, 3.5));
        ember(px, py, pz, v.x, v.y + rand(-0.5, 2.2), v.z, i % 3 === 0 ? 0xfff0c0 : i % 3 === 1 ? 0xffa42c : 0xffd060, rand(0.022, 0.038), rand(0.22, 0.6), floor);
      }
      n = q(11);
      for (let i = 0; i < n; i++) {
        const v = spray(Math.random() * 6.28, rand(1.2, 4), rand(0.8, 2.6));
        piece(2, px, py, pz, v.x, v.y + rand(0.6, 2.8), v.z, SS.pick(METAL_BITS), rand(0.04, 0.085), rand(0.8, 1.3), floor);
      }
      n = q(3);
      for (let i = 0; i < n; i++) {
        const v = spray(Math.random() * 6.28, rand(0.3, 1), rand(0.4, 1.1));
        const p = bill(1, px, py, pz, 0.18, rand(0.5, 0.75), rand(0.5, 0.8));
        p.vx = v.x; p.vy = v.y + 0.3; p.vz = v.z; p.drag = 3; p.lift = 0.3; p.spin = rand(-1, 1);
        tint(p, robot ? 0x4a3c48 : 0x8e8c9c, 0, robot ? 0.5 : 0.3);
      }
      for (let i = 0; i < 2; i++) {               /* two short glints crossing at the point of impact */
        const p = bill(0, px, py, pz, 0.05, 0.02, 0.11), v = spray(i ? 2.35 : 0.6, 1, 0);
        p.vx = v.x * 0.01; p.vy = v.y * 0.01; p.vz = v.z * 0.01; p.tail = 34; p.hold = true;
        tint(p, 0xfff4d8, 2, 0);
      }
    } else {
      /* wood and plastic: long splinters and a tan puff */
      let n = q(18);
      for (let i = 0; i < n; i++) {
        const v = spray((i + Math.random()) / n * Math.PI * 2, rand(1, 3.8), rand(0.7, 3));
        piece(3, px, py, pz, v.x, v.y + rand(0.3, 2.6), v.z, SS.pick(WOOD_BITS), rand(0.09, 0.22), rand(0.85, 1.4), floor);
      }
      n = q(7);
      for (let i = 0; i < n; i++) {
        const v = spray(Math.random() * 6.28, rand(0.6, 2.2), rand(0.3, 1.2));
        const p = bill(1, px, py, pz, 0.14, rand(0.4, 0.7), rand(0.55, 1));
        p.vx = v.x; p.vy = v.y; p.vz = v.z; p.drag = 4; p.lift = -0.2; p.spin = rand(-1.2, 1.2); p.hold = true;
        tint(p, 0xc09a72, 0, 0.55);
      }
      n = q(5);
      for (let i = 0; i < n; i++) {
        const v = spray(Math.random() * 6.28, rand(1, 4), rand(0.8, 2.4));
        ember(px, py, pz, v.x, v.y, v.z, 0xffd28a, 0.02, rand(0.14, 0.28), floor);
      }
    }
  };

  /* ---------- casings ---------- */
  F.casing = function (x, y, z, vx, vy, vz, kind) {
    const i = casings.next < cap(MAX_CASING) ? casings.next : 0, c = casings.d[i]; casings.next = i + 1;
    let k = KIND[kind] === undefined ? 0 : KIND[kind];
    if (kind === 'mag') k = MAG_OF_GUN[(G.ws && G.ws.index) || 0] || 3;
    if (wallAt(x, y, z)) { x = G.view.eye.x; z = G.view.eye.z; }      /* gun poked into a wall: drop it on our side */
    c.kind = k; c.x = x; c.y = y; c.z = z; c.vx = vx || 0; c.vy = vy || 0; c.vz = vz || 0;
    c.rx = rand(-0.5, 0.5); c.ry = Math.random() * 6.28; c.rz = rand(-0.5, 0.5);
    const tumble = k >= 3 ? 5 : 17;
    c.wx = rand(-tumble, tumble); c.wy = rand(-tumble, tumble) * 0.5; c.wz = rand(-tumble, tumble) * 0.3;
    c.life = k >= 3 ? 3.6 : 3.1; c.age = 0; c.hit = false; c.rest = false;
    /* brass leaving the player's own gun goes out to its side and drops, never up or across the sight
       (the left gun of a pair throws left). Shells and cells keep the throw the hands gave them. */
    const e = G.view.eye;
    if (k === 0 && Math.hypot(x - e.x, y - e.y, z - e.z) < 1.5 && SS.world.camera) {
      const m = camAxes(), px = (G.p && G.p.vx) || 0, py = (G.p && G.p.vy) || 0, pz = (G.p && G.p.vz) || 0;
      const left = (x - e.x) * m[0] + (y - e.y) * m[1] + (z - e.z) * m[2] < -0.05;
      const r = (left ? -1 : 1) * rand(1.3, 1.9), u = rand(-0.5, -0.05), b = rand(0, 0.3);
      c.vx = px + m[0] * r + m[4] * u + m[8] * b; c.vy = py + m[1] * r + m[5] * u + m[9] * b; c.vz = pz + m[2] * r + m[6] * u + m[10] * b;
    }
  };

  /* How big to draw a young case near the eye: under 14 pixels of a 480 wide picture, even at the edges, and not at all in the
     middle third of the view. 1 for anything old or far. */
  function nearCase(c) {
    if (c.kind !== 0 || c.age > 0.8 || !SS.world.camera) return 1;
    const e = G.view.eye, x = c.x - e.x, y = c.y - e.y, z = c.z - e.z;
    if (x * x + y * y + z * z > 6) return 1;
    const cam = SS.world.camera, m = cam.matrixWorld.elements, pm = cam.projectionMatrix.elements;
    const depth = -(x * m[8] + y * m[9] + z * m[10]);
    if (depth < 0.02) return 0;
    const sx = (x * m[0] + y * m[1] + z * m[2]) * pm[0] / depth, sy = (x * m[4] + y * m[5] + z * m[6]) * pm[5] / depth;
    if (Math.abs(sx) < 0.35 && Math.abs(sy) < 0.35) return 0;
    return Math.min(1, 0.036 * depth / (HALF_L[c.kind] * 2 * pm[0]));
  }

  function casingSound(c) {
    const A = SS.audio;
    if (!A || !A.play) return;
    const e = G.view.eye, d = Math.hypot(c.x - e.x, c.y - e.y, c.z - e.z);
    const vol = clamp(1.15 - d / 14, 0, 1);
    if (vol > 0.03) A.play(c.kind === 1 ? 'shell_drop' : c.kind === 0 ? 'casing' : 'mag_drop', c.kind === 2 ? vol * 0.7 : vol);
  }

  function moveCasing(c, dt) {
    const h = HALF_H[c.kind];
    if (!c.rest) {
      c.vy -= 20 * dt;
      const nx = c.x + c.vx * dt, nz = c.z + c.vz * dt;
      if (wallAt(nx, c.y, c.z)) c.vx *= -0.4; else c.x = nx;
      if (wallAt(c.x, c.y, nz)) c.vz *= -0.4; else c.z = nz;
      c.y += c.vy * dt;
      c.rx += c.wx * dt; c.ry += c.wy * dt; c.rz += c.wz * dt;
      /* while it tumbles the long end reaches lower than the flat side */
      const floor = SS.world.heightAt(c.x, c.z) + h + Math.abs(Math.sin(c.rx)) * (HALF_L[c.kind] - h);
      if (c.y <= floor && floor < c.y + 0.6) {
        c.y = floor;
        if (!c.hit) { c.hit = true; casingSound(c); }
        if (c.vy < -1.1) {
          c.vy *= c.kind >= 3 ? -0.2 : -0.4;
          c.vx *= 0.62; c.vz *= 0.62;
          c.wx = c.wx * 0.5 + rand(-4, 4); c.wy *= 0.7; c.wz *= 0.5;
        } else {
          c.vy = 0;
          const fr = Math.exp(-7 * dt);
          c.vx *= fr; c.vz *= fr; c.wy *= fr;
          c.wx = 0;
          const flat = Math.round(c.rx / Math.PI) * Math.PI, ease = Math.min(1, dt * 18);
          c.rx += (flat - c.rx) * ease; c.rz -= c.rz * ease; c.wz = 0;
          if (Math.abs(c.vx) + Math.abs(c.vz) < 0.12 && Math.abs(c.rx - flat) < 0.02) { c.rest = true; c.rx = flat; c.rz = 0; c.y = SS.world.heightAt(c.x, c.z) + h; }
        }
      }
    }
  }

  /* ================================================================ composed effects */

  /* a bullet hitting world geometry at x/y/z with surface normal n. big = the piercing rail beam, which burns. */
  F.impact = function (x, y, z, nx, ny, nz, color, big, material) {
    const len = Math.hypot(nx || 0, ny || 0, nz || 0);
    if (len < 0.001) { nx = 0; ny = 1; nz = 0; } else { nx /= len; ny /= len; nz /= len; }
    const c = color || 0xffd27a, floor = ground(x, y, z);
    col.setHex(c);
    const r = col.r, g = col.g, b = col.b;
    const steel = material === 'metal' || material === 'robot', timber = material === 'wood', stone = material === 'concrete';
    if (material === 'robot' && !big && aiming()) {
      aimedSparks(x, y, z, nx, ny, nz, q(3), 0xffc868, 0xfff2d0);
      tint(bill(0, x + nx * 0.08, y + ny * 0.08, z + nz * 0.08, 0.08, 0.18, 0.05), 0xfff1cc, 0.55, 0);
      return;
    }
    /* how much of each: [sparks, streaks, puffs, chips] */
    const mix = steel ? [12, 7, 1, 2] : timber ? [0, 0, 3, 7] : stone ? [2, 1, 5, 6] : [5, 3, 3, 3];
    const more = big ? 2 : 1;
    let n = mix[0] ? q(mix[0] * (big ? 2.4 : 1)) : 0;
    for (let i = 0; i < n; i++) {
      const out = rand(1.5, big ? 7 : 5), white = Math.random() * 0.45;
      spark(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx * out + rand(-2.6, 2.6), ny * out + rand(-1.6, 3), nz * out + rand(-2.6, 2.6),
        lerp(r, 1, white), lerp(g, 1, white), lerp(b, 1, white), rand(0.16, 0.34), 14, floor, big ? rand(0.12, 0.2) : rand(0.06, 0.11));
    }
    n = mix[1] ? q(mix[1] * more) : 0;
    for (let i = 0; i < n; i++) {
      const out = rand(4, big ? 12 : 9);
      streak(x + nx * 0.04, y + ny * 0.04, z + nz * 0.04, nx * out + rand(-4, 4), ny * out + rand(-2, 5), nz * out + rand(-4, 4),
        nx, ny, nz, i ? 0xffc868 : 0xfff2d0, big ? 0.022 : 0.012, rand(0.1, 0.24));
    }
    /* close by, a glint of fixed size fills the view: smaller and fainter inside 5 m */
    const e = G.view.eye, near = big ? 1 : clamp(Math.hypot(x - e.x, y - e.y, z - e.z) / 5, 0.3, 1);
    const glint = (big ? 0.5 : steel ? 0.24 : 0.14) * near;
    tint(bill(0, x + nx * 0.08, y + ny * 0.08, z + nz * 0.08, glint, big ? 1.5 : glint * 2.5, big ? 0.09 : 0.06), steel ? 0xfff1cc : c, (timber ? 0.5 : 1) * near, 0);
    n = q(mix[2] + (big ? 1 : 0));
    for (let i = 0; i < n; i++) {
      const p = bill(1, x + nx * 0.1, y + ny * 0.1, z + nz * 0.1, big ? 0.3 : 0.1, big ? 1.5 : rand(0.4, 0.62), rand(0.45, 0.85));
      const out = rand(0.6, 2.4);
      p.vx = nx * out + rand(-0.4, 0.4); p.vy = ny * out + rand(-0.2, 0.6); p.vz = nz * out + rand(-0.4, 0.4);
      p.drag = 4.5; p.lift = 0.1; p.spin = rand(-1, 1); p.hold = true;
      tint(p, steel ? 0x8e8c9c : timber ? 0xc09a72 : 0xb4a29a, 0, big ? 0.6 : steel ? 0.3 : 0.46);
    }
    n = q(mix[3] * more);
    for (let i = 0; i < n; i++) {
      const out = rand(1, 3.2);
      piece(timber ? 3 : 2, x + nx * 0.06, y + ny * 0.06, z + nz * 0.06, nx * out + rand(-1.2, 1.2), ny * out + rand(0, 2.2), nz * out + rand(-1.2, 1.2),
        SS.pick(timber ? WOOD_BITS : steel ? METAL_BITS : WALL_GRIT), timber ? rand(0.05, 0.13) : rand(0.018, 0.038), rand(0.5, 0.9), floor);
    }
    if (material === 'robot') return;                    /* it walks away: nothing is left hanging in the air */
    const off = bulletHole(x, y, z, nx, ny, nz, !!big);
    if (big) {
      F.scrap(x + nx * 0.35, y + ny * 0.35, z + nz * 0.35, 4, 0x4a3a44, 4, 0.08);
      scorch(x + nx * off, y + ny * off, z + nz * off, nx, ny, nz, c, 0.55, 4);
    }
  };

  /* an armoured hit: hard grey-white chips that ring off the plate. No dust, no scorch, so it reads as "that did little". */
  F.tink = function (x, y, z, nx, ny, nz) {
    let len = Math.hypot(nx || 0, ny || 0, nz || 0);
    if (len < 0.001) { const e = G.view.eye; nx = e.x - x; ny = e.y - y; nz = e.z - z; len = Math.hypot(nx, ny, nz) || 1; }
    nx /= len; ny /= len; nz /= len;
    if (aiming()) {                              /* short, few, outward, quick: the plate stays readable round the dot */
      aimedSparks(x, y, z, nx, ny, nz, Math.min(4, q(4)), 0xaeb8c8, 0xf4f8ff);
      tint(bill(0, x + nx * 0.12, y + ny * 0.12, z + nz * 0.12, 0.07, 0.14, 0.05), 0xdfe8ff, 0.45, 0);
      return;
    }
    const n = q(9);
    for (let i = 0; i < n; i++) {
      const out = rand(2.5, 7);
      streak(x + nx * 0.06, y + ny * 0.06, z + nz * 0.06, nx * out + rand(-5, 5), ny * out + rand(-2, 6), nz * out + rand(-5, 5),
        nx, ny, nz, i % 3 ? 0xaeb8c8 : 0xf4f8ff, 0.024, rand(0.22, 0.5));
    }
    tint(bill(0, x + nx * 0.12, y + ny * 0.12, z + nz * 0.12, 0.3, 0.65, 0.07), 0xdfe8ff, 0.9, 0);
  };

  /* A weak point struck (through armour or not): a gold-white burst, a ring snapping outward and heavy bright shards.
     Bigger than a tink and another colour. It grows with distance, so a far one still reads. Pooled like the rest. */
  F.weak = function (x, y, z, nx, ny, nz) {
    const e = G.view.eye;
    let len = Math.hypot(nx || 0, ny || 0, nz || 0);
    if (len < 0.001) { nx = e.x - x; ny = e.y - y; nz = e.z - z; len = Math.hypot(nx, ny, nz) || 1; }
    nx /= len; ny /= len; nz /= len;
    const ex = e.x - x, ey = e.y - y, ez = e.z - z, d = Math.hypot(ex, ey, ez) || 1;
    const s = clamp(d / 6.5, 0.5, 2), aim = aiming(), pull = Math.min(0.45, d * 0.3) / d;
    /* pulled towards the eye, so the armour it came out of does not hide half of it */
    const px = x + ex * pull, py = y + ey * pull, pz = z + ez * pull, floor = ground(x, y, z), m = camAxes();
    /* the flash: a gold bloom with a white heart */
    tint(bill(0, px, py, pz, 0.55 * s, (aim ? 0.9 : 1.3) * s, 0.13), 0xffd21c, aim ? 1.1 : 1.6, 0.25);
    tint(bill(0, px, py, pz, 0.26 * s, 0.36 * s, 0.09), 0xfff8dc, 2, 0);
    /* a four-point star: the shape a plate hit never makes */
    for (let i = 0; i < 4; i++) {
      const a = 0.785 + i * 1.5708, c = Math.cos(a), sn = Math.sin(a), r = 0.011 * s;
      const dx = m[0] * c + m[4] * sn, dy = m[1] * c + m[5] * sn, dz = m[2] * c + m[6] * sn;
      const p = bill(0, px + dx * 0.3 * s, py + dy * 0.3 * s, pz + dz * 0.3 * s, 0.085 * s, 0.03 * s, 0.14);
      p.vx = dx * r; p.vy = dy * r; p.vz = dz * r; p.tail = 30; p.hold = true;
      tint(p, 0xffee80, 2.4, 0.2);
    }
    /* the shards: heavy gold pieces thrown evenly round the hit */
    const n = Math.max(6, q(9)), start = Math.random() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = start + (i + rand(-0.25, 0.25)) / n * 6.283, c = Math.cos(a), sn = Math.sin(a), v = rand(4, 6.5) * s;
      const dx = m[0] * c + m[4] * sn, dy = m[1] * c + m[5] * sn, dz = m[2] * c + m[6] * sn;
      const p = bill(2, px + dx * 0.28 * s, py + dy * 0.28 * s, pz + dz * 0.28 * s, 0.22 * s, 0.14 * s, rand(0.2, 0.3));
      p.vx = dx * v + nx; p.vy = dy * v + ny + 0.8; p.vz = dz * v + nz; p.drag = 4.5; p.lift = -7; p.spin = rand(-14, 14); p.hold = true;
      p.floor = floor + 0.02; p.bounce = true;
      tint(p, 0xffee4a, 0.9, 0.95);
    }
  };

  /* a very heavy footfall: a low ring of dust rolling out and broken bits jumping */
  F.stomp = function (x, y, z, size) {
    const s = clamp(size || 1, 0.3, 4);
    const n = q(14);
    for (let i = 0; i < n; i++) {
      const a = (i + Math.random() * 0.6) / n * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a), v = rand(3.5, 5.5) * s;
      const p = bill(1, x + cs * 0.7 * s, y + 0.25 * s, z + sn * 0.7 * s, 0.55 * s, 1.9 * s, rand(0.6, 1.1));
      p.vx = cs * v; p.vz = sn * v; p.vy = rand(0.6, 1.5) * s; p.drag = 3.4; p.spin = rand(-1.2, 1.2); p.inT = 0.06; p.hold = true;
      tint(p, 0xb8948a, 0, 0.7);
    }
    F.scrap(x, y + 0.15, z, Math.round(9 * s), 0x3b2b30, 3.5 + s, 0.1 + 0.05 * s);
    F.ring(x, y + 0.07, z, 0x6e4a3a, 0.6 * s, 3.4 * s, 0.34);
  };

  /* a slam: a wave of light and dust that rolls out to `radius` (jump it) */
  F.shockwave = function (x, y, z, radius, color) {
    const rad = radius || 8, c = color || 0xff7a3d, g = ground(x, y + 0.5, z), dur = clamp(0.28 + rad * 0.025, 0.3, 0.8);
    const w = slot(walls.d, 0, MAX_WALL);
    col.setHex(c);
    w.x = x; w.y = g; w.z = z; w.r1 = rad; w.h = 0.95; w.r = col.r * 0.6; w.g = col.g * 0.6; w.b = col.b * 0.6; w.max = w.life = dur;
    F.ring(x, g + 0.09, z, c, 0.8, rad, dur);
    F.ring(x, g + 0.07, z, 0xfff0c8, 0.5, rad * 0.82, dur * 0.85);
    const n = q(clamp(Math.round(rad * 2.4), 10, 26));
    for (let i = 0; i < n; i++) {
      const a = (i + Math.random() * 0.7) / n * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a), v = rad * rand(2.1, 2.7);
      const p = bill(1, x + cs, g + 0.3, z + sn, 0.6, 2.2, rand(0.65, 1.1));
      p.vx = cs * v; p.vz = sn * v; p.vy = rand(1.2, 2.6); p.drag = 2.6; p.spin = rand(-1, 1); p.inT = 0.08; p.hold = true;
      tint(p, 0xb0909a, 0, 0.66);
      if (i % 2 === 0) spark(x + cs, g + 0.2, z + sn, cs * v * 0.8, rand(2, 7), sn * v * 0.8, 1, 0.72, 0.35, rand(0.3, 0.6), 18, g);
    }
    F.scrap(x, g + 0.2, z, 12, 0x3b2b30, 7, 0.17);
    tint(bill(0, x, g + 0.6, z, 1.5, Math.min(6, rad * 0.7), 0.2), c, 0.9, 0);
    scorch(x, g, z, 0, 1, 0, c, Math.min(2.8, rad * 0.3), 3.5);
    F.flash(x, g + 1, z, c, 2.6, 0.3);
  };

  F.sludgeSplash = function (x, y, z) {
    const n = q(30);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, out = rand(0.6, 4), hot = Math.random() * 0.4;
      spark(x + Math.cos(a) * 0.3, y + 0.15, z + Math.sin(a) * 0.3, Math.cos(a) * out, rand(3, 9), Math.sin(a) * out,
        0.45 + hot, 1, 0.18, rand(0.5, 0.95), 18, y);
    }
    const m = q(7);
    for (let i = 0; i < m; i++) {
      const p = bill(1, x + rand(-0.7, 0.7), y + 0.2, z + rand(-0.7, 0.7), 0.6, 2.1, rand(0.7, 1.2));
      p.vy = rand(0.8, 3.2); p.vx = rand(-1, 1); p.vz = rand(-1, 1); p.drag = 2.4; p.spin = rand(-1.4, 1.4);
      tint(p, 0x8fdc2c, 0.15, 0.55, 0x3d5a20, 0, 0.4);
    }
    F.scrap(x, y + 0.2, z, 10, 0x8fd62a, 5, 0.13);
    F.ring(x, y + 0.06, z, 0x8dff3a, 0.4, 3.2, 0.55);
    F.ring(x, y + 0.08, z, 0x4fae1c, 0.2, 1.8, 0.75);
    F.flash(x, y + 0.7, z, 0x8dff3a, 1.6, 0.3);
  };

  F.explosion = function (x, y, z, scale, color) {
    const s = scale || 1, c = color || 0xff9a3d;
    const g = ground(x, y + 0.3, z), low = y - g < 3.5;
    F.puff(x, y, z, 0xfff2c8, 1.2 * s, 5.5 * s, 0.18);
    F.puff(x, y + 0.2, z, c, 1.6 * s, 5.5 * s, 0.26);
    /* fireball: balls of flame that cool into dark smoke */
    let n = q(8);
    for (let i = 0; i < n; i++) {
      const dx = rand(-1, 1), dy = rand(-0.6, 1), dz = rand(-1, 1);
      const p = bill(1, x + dx * 0.45 * s, y + dy * 0.4 * s, z + dz * 0.45 * s, 0.9 * s, rand(2.4, 3.4) * s, rand(0.5, 0.85));
      p.vx = dx * 3.4 * s; p.vy = dy * 2.6 * s + 0.6; p.vz = dz * 3.4 * s; p.drag = 4; p.lift = 1.6; p.spin = rand(-1.6, 1.6);
      p.turn = 1.35; p.hold = true;
      tint(p, i < 3 ? 0xffb448 : c, 1.0, 0.55, 0x33222c, 0, 0.75);
    }
    /* smoke column that follows */
    n = q(6);
    for (let i = 0; i < n; i++) {
      const p = bill(1, x + rand(-0.5, 0.5) * s, y + rand(0, 0.5) * s, z + rand(-0.5, 0.5) * s, 1 * s, rand(2.6, 3.6) * s, rand(1.3, 2.1));
      p.delay = 0.08 + i * 0.075;
      p.vy = rand(1.4, 2.6); p.vx = rand(-0.5, 0.5); p.vz = rand(-0.5, 0.5); p.drag = 0.7; p.spin = rand(-0.7, 0.7); p.inT = 0.15; p.hold = true;
      tint(p, 0x2e202a, 0, 0.8, 0x6a586a, 0, 0.45);
    }
    F.sparks(x, y, z, Math.round(22 * s), 0xffd27a, 13 * s, 0.55);
    F.sparks(x, y, z, Math.round(10 * s), c, 7 * s, 0.8, 4);
    n = q(9);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, v = rand(9, 18) * Math.sqrt(s);
      streak(x, y, z, Math.cos(a) * v * 0.8, rand(1, 11), Math.sin(a) * v * 0.8, 0, 1, 0, i % 2 ? 0xffb347 : 0xffe9b0, 0.04, rand(0.25, 0.55));
    }
    if (low) F.ring(x, g + 0.08, z, c, 0.6, 6.5 * s, 0.4);
    if (y - g < 1.6) scorch(x, g, z, 0, 1, 0, c, 1.3 * s, 5);
    F.flash(x, y + 0.6, z, c, 3.2 * s, 0.32);
  };

  /* streaks at the edge of the screen: call every tick with 0..1; fades by itself when the calls stop */
  F.speedLines = function (k) {
    speed.driven = true;
    speed.want = clamp(k || 0, 0, 1);
    speed.hold = 0.12;
  };

  /* ================================================================ update */
  function updateScrap(dt) {
    const b = scrap.b, limit = farFrom();
    for (let k = 0; k < DEBRIS; k++) b[k].n = 0;
    for (let i = 0; i < MAX_SCRAP; i++) {
      const p = scrap.d[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      p.vy -= 24 * dt;
      const nx = p.x + p.vx * dt, nz = p.z + p.vz * dt, under = p.y - p.size;
      if (wallAt(nx, under, p.z)) p.vx *= -0.4; else p.x = nx;
      if (wallAt(p.x, under, nz)) p.vz *= -0.4; else p.z = nz;
      p.y += p.vy * dt;
      const fl = ground(p.x, p.y + 0.3, p.z) + p.size * 0.5;
      if (p.y < fl) { p.y = fl; p.vy = Math.abs(p.vy) * 0.42; p.vx *= 0.68; p.vz *= 0.68; p.sp *= 0.6; if (p.vy < 1) p.vy = 0; }
      p.rx += p.sp * dt; p.ry += p.sp * 0.7 * dt;
      const sc = p.size * clamp(p.life / 0.35, 0, 1), away = eyeDist2(p) > limit;
      dummy.position.set(p.x, p.y, p.z); dummy.rotation.set(p.rx, p.ry, 0);
      if (away) dummy.scale.set(sc * 0.65, sc * 0.3, sc * 0.55); else dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      col.setHex(p.c);
      if (away) put(far, 0, 1, true); else put(b[p.kind], p.kind, 1, true);
    }
    for (let k = 0; k < DEBRIS; k++) show(b[k]);
  }

  function updateSparks(dt) {
    if (!sparks.live) { sparks.mesh.visible = false; return; }
    const pos = sparks.pos, cl = sparks.colr;
    let live = 0;
    for (let i = 0; i < MAX_SPARK; i++) {
      const p = sparks.d[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      const j = i * 3;
      if (p.life <= 0) { pos[j + 1] = -999; cl[j] = cl[j + 1] = cl[j + 2] = 0; continue; }
      live++;
      p.vy -= p.grav * dt;
      pos[j] += p.vx * dt; pos[j + 1] += p.vy * dt; pos[j + 2] += p.vz * dt;
      if (pos[j + 1] < p.floor) { pos[j + 1] = p.floor; p.vy = Math.abs(p.vy) * 0.4; }
      const f = p.life / p.max;
      cl[j] = p.r * f; cl[j + 1] = p.g * f; cl[j + 2] = p.b * f;
    }
    sparks.live = live;
    sparks.mesh.visible = true;            /* one last upload clears the dead ones */
    sparks.geo.attributes.position.needsUpdate = true;
    sparks.geo.attributes.color.needsUpdate = true;
  }

  function updateBills(dt) {
    const data = bills.data;
    let n = 0;
    for (let i = 0; i < MAX_BILL; i++) {
      const p = bills.d[i];
      if (p.life <= 0) continue;
      if (p.delay > 0) { p.delay -= dt; continue; }
      p.life -= dt;
      if (p.life <= 0) continue;
      const f = 1 - p.life / p.max;
      if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; p.vz *= k; }
      p.vy += p.lift * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.bounce && p.y < p.floor) { p.y = p.floor; p.vy = Math.abs(p.vy) * 0.34; p.vx *= 0.6; p.vz *= 0.6; p.spin *= 0.4; }
      p.rot += p.spin * dt;
      const s = lerp(p.s0, p.s1, 1 - (1 - f) * (1 - f));
      const m = Math.min(1, f * p.turn);
      let env = p.hold ? 1 - f * f : 1 - f;
      if (p.inT && f < p.inT) env *= f / p.inT;
      const o = n * BSTRIDE;
      data[o] = p.x; data[o + 1] = p.y; data[o + 2] = p.z; data[o + 3] = s; data[o + 4] = p.rot;
      data[o + 5] = lerp(p.r0, p.r1, m) * env; data[o + 6] = lerp(p.g0, p.g1, m) * env; data[o + 7] = lerp(p.b0, p.b1, m) * env;
      data[o + 8] = lerp(p.a0, p.a1, m) * env; data[o + 9] = p.tex;
      data[o + 10] = p.vx * p.tail; data[o + 11] = p.vy * p.tail; data[o + 12] = p.vz * p.tail;
      n++;
    }
    bills.geo.instanceCount = n; bills.mesh.visible = n > 0;
    if (n) bills.buf.needsUpdate = true;
  }

  function updateBeams(dt) {
    if (!beams.mesh.visible) return;
    const data = beams.data;
    let live = 0;
    for (let i = 0; i < BEAMS; i++) {
      const t = beams.d[i], o = i * STRIDE;
      if (t.life <= 0) { data[o + 9] = 0; continue; }
      t.life -= dt;
      if (t.life <= 0) { data[o + 9] = 0; continue; }
      live++;
      const f = t.life / t.max;
      if (i < MAX_TRACER) {
        writeBeam(data, i, t.ax, t.ay, t.az, t.bx, t.by, t.bz, t.r * f, t.g * f, t.b * f, t.w * 0.68 * (0.35 + 0.65 * f));
      } else {
        t.vy -= 22 * dt;
        t.x += t.vx * dt; t.y += t.vy * dt; t.z += t.vz * dt;
        /* behind the surface it came from: bounce back out */
        const depth = (t.x - t.px) * t.nx + (t.y - t.py) * t.ny + (t.z - t.pz) * t.nz;
        const into = t.vx * t.nx + t.vy * t.ny + t.vz * t.nz;
        if (depth < 0 && into < 0) { t.vx -= 1.5 * into * t.nx; t.vy -= 1.5 * into * t.ny; t.vz -= 1.5 * into * t.nz; }
        if (t.y < t.floor) { t.y = t.floor; t.vy = Math.abs(t.vy) * 0.5; }
        const b = Math.min(1, f * 1.8), tail = t.tail;
        writeBeam(data, i, t.x - t.vx * tail, t.y - t.vy * tail, t.z - t.vz * tail, t.x, t.y, t.z, t.r * b, t.g * b, t.b * b, t.w);
      }
    }
    beams.buf.needsUpdate = true;
    beams.mesh.visible = live > 0;
  }

  function updateRings(dt) {
    let n = 0;
    let mesh = rings.mesh;
    for (let i = 0; i < MAX_RING; i++) {
      const r = rings.d[i];
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) continue;
      const f = 1 - r.life / r.max, s = lerp(r.r0, r.r1, 1 - (1 - f) * (1 - f)), a = 1 - f;
      dummy.position.set(r.x, r.y, r.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(s, 1, s); dummy.updateMatrix();
      mesh.setMatrixAt(n, dummy.matrix);
      col.r = r.r * a; col.g = r.g * a; col.b = r.b * a; mesh.setColorAt(n, col);
      n++;
    }
    mesh.count = n; mesh.visible = n > 0;
    if (n) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; }

    n = 0; mesh = walls.mesh;
    for (let i = 0; i < MAX_WALL; i++) {
      const w = walls.d[i];
      if (w.life <= 0) continue;
      w.life -= dt;
      if (w.life <= 0) continue;
      const f = 1 - w.life / w.max, s = lerp(0.8, w.r1, 1 - (1 - f) * (1 - f)), a = Math.min(1, (1 - f) * 2.4);
      dummy.position.set(w.x, w.y, w.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(s, w.h * (1 - f * 0.55), s); dummy.updateMatrix();
      mesh.setMatrixAt(n, dummy.matrix);
      col.r = w.r * a; col.g = w.g * a; col.b = w.b * a; mesh.setColorAt(n, col);
      n++;
    }
    mesh.count = n; mesh.visible = n > 0;
    if (n) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; }
  }

  function updateDecals(dt) {
    let n = 0;
    const mesh = decals.mesh, mark = decals.mark.array;
    for (let i = 0; i < MAX_DECAL; i++) {
      const d = decals.d[i];
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) continue;
      const age = d.max - d.life;
      const heat = Math.max(0, 1 - age / 1.1);
      mesh.setMatrixAt(n, d.m);
      col.r = d.r; col.g = d.g; col.b = d.b; mesh.setColorAt(n, col);
      mark[n * 3] = heat * heat; mark[n * 3 + 1] = Math.min(1, d.life / (d.max * 0.45)); mark[n * 3 + 2] = d.seed;
      n++;
    }
    mesh.count = n; mesh.visible = n > 0;
    if (n) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; decals.mark.needsUpdate = true; }
  }

  function updateMarks(dt) {
    let n = 0;
    const mesh = marks.mesh, info = marks.info.array;
    for (let i = 0; i < marks.d.length; i++) {
      const d = marks.d[i];
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) continue;
      mesh.setMatrixAt(n, d.m);
      info[n * 2] = d.tile; info[n * 2 + 1] = Math.min(1, d.life / (d.max * 0.4));
      n++;
    }
    mesh.count = n; mesh.visible = n > 0;
    if (n) { mesh.instanceMatrix.needsUpdate = true; marks.info.needsUpdate = true; }
  }

  function updateCasings(dt) {
    const b = casings.b, limit = farFrom();
    for (let k = 0; k < b.length; k++) b[k].n = 0;
    if (SS.world.camera) camAxes();
    for (let i = 0; i < MAX_CASING; i++) {
      const c = casings.d[i];
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0) continue;
      moveCasing(c, dt);
      c.age += dt;
      const size = nearCase(c);
      if (size <= 0) continue;
      const away = eyeDist2(c) > limit, fade = Math.min(1, c.life / 0.45);
      dummy.position.set(c.x, c.y, c.z); dummy.rotation.order = 'YXZ'; dummy.rotation.set(c.rx, c.ry, c.rz);
      if (away) dummy.scale.set(HALF_H[c.kind], HALF_H[c.kind], HALF_L[c.kind]); else dummy.scale.set(size, size, size);
      dummy.updateMatrix();
      dummy.rotation.order = 'XYZ';
      if (away) { col.setHex(FAR_COLOR[c.kind]); put(far, 0, fade, true); } else put(b[c.kind], c.kind, fade, false);
    }
    for (let k = 0; k < b.length; k++) show(b[k]);
  }

  function fogUniforms(mesh, fog) {
    const u = mesh.material.uniforms;
    u.fogColor.value.copy(fog.color); u.fogNear.value = fog.near; u.fogFar.value = fog.far;
  }

  /* Everything once, before play: every effect is made and drawn into one pixel, so the shader programs, the textures
     and the buffers exist and the code has run. Its own random numbers: the game's sequence is left alone. */
  let warmed = false, since = 0;
  function warm() {
    const W = SS.world, r = W.renderer, cam = W.camera;
    if (warmed || !G.p || !G.view || !r || !cam) return;
    warmed = true;
    indexScene(1e9);
    r.initTexture(marks.map); r.initTexture(bills.mesh.material.uniforms.map.value);
    if (G.mode === 'play') { r.compile(scene, cam); return; }          /* too late for a rehearsal */
    const random = Math.random;
    Math.random = seeded(4242);
    try {
      cam.updateMatrixWorld();
      tmpV.set(0, -1, -4).applyMatrix4(cam.matrixWorld);
      const x = tmpV.x, y = tmpV.y, z = tmpV.z;
      F.tracer(x, y, z, x, y + 1, z, 0xffffff, 0.05, 0.2); F.line(x, y, z, x + 1, y, z, 0x39e6ff, 0.03);
      F.puff(x, y, z, 0xffffff, 0.2, 0.4, 0.2); F.smoke(x, y, z); F.tink(x, y, z, 0, 0, 1); F.weak(x, y, z, 0, 0, 1);
      F.stomp(x, y, z, 1); F.shockwave(x, y, z, 4); F.sludgeSplash(x, y, z); F.explosion(x, y, z, 1);
      for (const m of [undefined, 'metal', 'wood', 'concrete', 'robot']) {
        F.impact(x, y, z, 0, 0, 1, 0xffd27a, false, m);
        for (const k of ['wall', 'prop', 'robot']) F.meleeHit(x, y, z, 0, 0, 1, k, m);
      }
      F.impact(x, y, z, 0, 0, 1, 0x39e6ff, true);
      for (const k of ['brass', 'shell', 'cell', 'mag_pistol', 'mag_smg', 'mag_rail']) F.casing(x, y, z, 0, 1, 0, k);
      F.speedLines(1);
      F.update(1 / 60); F.update(1 / 60);
      /* every mesh of bits is drawn once, so that none of its buffers is made in the middle of a fight */
      for (const b of scrap.b.concat(casings.b, far)) { b.mesh.count = 1; b.mesh.visible = true; }
      lines.geo.instanceCount = 1; lines.mesh.visible = true;
      const cut = r.getScissorTest();
      r.setScissorTest(true); r.setScissor(0, 0, 1, 1);
      r.render(scene, cam);
      r.setScissorTest(cut); r.setScissor(0, 0, W.width, W.height);
    } finally {
      Math.random = random;
      F.clear();
      speed.driven = false; speed.hold = 0; marks.nextHole = MAX_DENT;
      bills.next = beams.next = 0; scrap.next = sparks.next = decals.next = casings.next = 0;
    }
  }

  F.update = function (dt) {
    readLevel();
    if (!warmed) warm();
    else if ((since += dt) > 0.5) { since = 0; indexScene(1); }        /* scenery added after start-up */
    updateSparks(dt);
    updateBills(dt);
    updateBeams(dt);
    updateRings(dt);
    updateDecals(dt);
    updateMarks(dt);
    far.n = 0;
    updateScrap(dt);
    updateCasings(dt);
    show(far);

    /* lines: forget what has been shown, and anything left over from two ticks ago */
    lines.tick++;
    if (lines.n) {
      let k = lines.drawn;
      while (k < lines.n && lines.stamp[k] < lines.tick - 1) k++;
      if (k) dropLines(k);
    }

    if (scene.fog) { fogUniforms(bills.mesh, scene.fog); fogUniforms(decals.mesh, scene.fog); fogUniforms(marks.mesh, scene.fog); fogUniforms(casings.b[0].mesh, scene.fog); fogUniforms(far.mesh, scene.fog); }
    if (sparks.live && SS.world.renderer) sparks.mesh.material.uniforms.uScale.value = SS.world.renderer.getDrawingBufferSize(sparks.v2).y * 0.5;

    /* speed lines: from the caller if anyone calls, otherwise from how fast the player is going */
    if (!speed.driven) speed.want = G.mode === 'play' && G.p && G.p.speed > 15 ? clamp((G.p.speed - 15) / 9, 0, 1) * 0.8 : 0;
    else if ((speed.hold -= dt) <= 0) speed.want = 0;
    speed.k += (speed.want - speed.k) * Math.min(1, dt * 9);
    const on = speed.k > 0.02;
    speed.mesh.visible = on;
    if (on) { const u = speed.mesh.material.uniforms; u.uK.value = speed.k; u.uT.value = (u.uT.value + dt) % 1000; }

    if (light.life > 0) {
      light.life -= dt;
      light.l.intensity = light.life > 0 ? light.power * (light.life / light.max) : 0;
    }
  };

  F.clear = function () {
    for (const p of scrap.d) p.life = 0;
    for (let i = 0; i < MAX_SPARK; i++) { sparks.d[i].life = 0; sparks.pos[i * 3 + 1] = -999; sparks.colr[i * 3] = sparks.colr[i * 3 + 1] = sparks.colr[i * 3 + 2] = 0; }
    sparks.live = 0; sparks.geo.attributes.position.needsUpdate = true;
    for (const list of [bills.d, beams.d, rings.d, walls.d, decals.d, marks.d, casings.d]) for (const p of list) p.life = 0;
    for (const m of snapMemo) m.plane = 1e9;
    marks.nextHole = MAX_DENT;
    for (let i = 0; i < BEAMS; i++) beams.data[i * STRIDE + 9] = 0;
    beams.buf.needsUpdate = true;
    bills.geo.instanceCount = 0; lines.n = lines.drawn = 0; lines.geo.instanceCount = 0;
    rings.mesh.count = walls.mesh.count = decals.mesh.count = marks.mesh.count = 0;
    for (const b of scrap.b.concat(casings.b, far)) { b.n = b.mesh.count = 0; b.mesh.visible = false; }
    for (const m of [sparks.mesh, bills.mesh, beams.mesh, lines.mesh, rings.mesh, walls.mesh, decals.mesh, marks.mesh, speed.mesh]) m.visible = false;
    speed.k = speed.want = 0;
    light.life = 0; light.l.intensity = 0;
  };
})();
