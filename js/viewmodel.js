'use strict';
/* Scrap Storm: the first-person view. Its own scene and 50 degree camera at the origin: gun + two arms, drawn over the world.
   Everything is derived from the gun's anchors and part names, so any model with those works. Per gun data: js/vm/<id>.js
   (the base format is documented in js/vm/pistol.js).

   TRIGGER DISCIPLINE (every gun, nothing to write): the firing index lies straight along the frame at rest and while the
   gun is handled; it is on the trigger on the frame a shot breaks (60 ms press while the trigger is held before a shot),
   goes back 0.4 s after the last shot, and rests on the trigger while aimed.

   OPTIONAL FIRE TRACK, new field of SS.vm.define:   fire: track | [track, track] | function (shot) -> track
   A list is picked by the barrel that fired (two-barrel guns), else by the shot count. shot = { barrel, n, ads, last }.
     track = { dur,                                  seconds from the shot; ignored while a reload / look-over runs
       parts:   { name: [[t, value, ease], ...] },   K.pose values; a part named here replaces the built-in motion
                                                     (name 'trigger' to hold it still while 'trigger2' moves)
       fingers: { R: { i|m|t: [[t, v], ...] }, L },  v = a pose name ('grip', 'trigger', ...) or three curls [a, b, c]
       R: [...], L: [...],                           hand keys, exactly as in anims (times from the shot)
       gun: [[t, [x,y,z], [rx,ry,rz]], ...] }        extra gun offset
   An anim (reload, reloadEmpty, inspect) may carry `fingers` in the same form (times of the anim).
   Without `fire`, a model with a 'trigger2' part gets alternating triggers; without `fingers`, a 'latch' part keyed in an
   anim is pushed by the firing thumb.

   Part 1 (this block) is the gun's SHAPE: a tree of triangles per rigid piece of each gun, used two ways:
   - the clipping meter (SS.vm.clip / clipScan): is a sphere of a hand sunk into a gun mesh?
   - the hand solver (part 3): back the palm off until it only touches, then close each finger until it meets the metal.
     It asks a distance grid baked from those triangles (C.hits); the meter asks the triangles themselves (C.meter). */
(function () {
  const SS = window.SS;
  const C = SS.vmShape = {};

  /* 14 directions (6 axes, 8 corners), a little off true so that no ray runs exactly along a box face */
  const DIRS = [];
  [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 1, 1], [-1, 1, 1], [1, -1, 1], [1, 1, -1],
    [-1, -1, 1], [-1, 1, -1], [1, -1, -1], [-1, -1, -1]].forEach((d, i) => {
    const x = d[0] + 0.0013 * ((i % 3) - 1), y = d[1] + 0.0021 * ((i % 4) - 1.5), z = d[2] + 0.0017 * ((i % 5) - 2), l = Math.hypot(x, y, z);
    DIRS.push([x / l, y / l, z / l]);
  });
  C.DIRS = DIRS;

  /* ---------- a bounding-volume tree over triangles (9 floats each) ---------- */
  function build(P) {
    const n = P.length / 9, order = new Int32Array(n), cen = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      order[i] = i;
      for (let a = 0; a < 3; a++) cen[i * 3 + a] = (P[i * 9 + a] + P[i * 9 + 3 + a] + P[i * 9 + 6 + a]) / 3;
    }
    const nodes = [];
    function make(lo, hi) {
      const b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], c = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
      for (let i = lo; i < hi; i++) {
        const t = order[i];
        for (let a = 0; a < 3; a++) {
          for (let v = 0; v < 9; v += 3) { const q = P[t * 9 + v + a]; if (q < b[a]) b[a] = q; if (q > b[a + 3]) b[a + 3] = q; }
          const m = cen[t * 3 + a];
          if (m < c[a]) c[a] = m;
          if (m > c[a + 3]) c[a + 3] = m;
        }
      }
      const node = { b, lo, hi, l: -1, r: -1 }, me = nodes.push(node) - 1;
      if (hi - lo > 6) {
        let ax = 0;
        if (c[4] - c[1] > c[3 + ax] - c[ax]) ax = 1;
        if (c[5] - c[2] > c[3 + ax] - c[ax]) ax = 2;
        const mid = (lo + hi) >> 1;
        let L = lo, R = hi - 1;                       /* quickselect: the median centroid to the middle */
        while (L < R) {
          const pv = cen[order[(L + R) >> 1] * 3 + ax];
          let i = L, j = R;
          while (i <= j) {
            while (cen[order[i] * 3 + ax] < pv) i++;
            while (cen[order[j] * 3 + ax] > pv) j--;
            if (i <= j) { const s = order[i]; order[i] = order[j]; order[j] = s; i++; j--; }
          }
          if (mid <= j) R = j; else if (mid >= i) L = i; else break;
        }
        node.l = make(lo, mid); node.r = make(mid, hi);
      }
      return me;
    }
    make(0, n);
    const T = new Float32Array(n * 9);                /* a, ab, ac in leaf order */
    for (let i = 0; i < n; i++) {
      const s = order[i] * 9, d = i * 9;
      for (let a = 0; a < 3; a++) { T[d + a] = P[s + a]; T[d + 3 + a] = P[s + 3 + a] - P[s + a]; T[d + 6 + a] = P[s + 6 + a] - P[s + a]; }
    }
    return { T, nodes };
  }

  const stack = new Int32Array(128);
  const boxD2 = (b, x, y, z) => {
    const dx = x < b[0] ? b[0] - x : x > b[3] ? x - b[3] : 0, dy = y < b[1] ? b[1] - y : y > b[4] ? y - b[4] : 0, dz = z < b[2] ? b[2] - z : z > b[5] ? z - b[5] : 0;
    return dx * dx + dy * dy + dz * dz;
  };
  /* squared distance from a point to a triangle (Ericson) */
  function triD2(T, k, px, py, pz) {
    const ax = T[k], ay = T[k + 1], az = T[k + 2], abx = T[k + 3], aby = T[k + 4], abz = T[k + 5], acx = T[k + 6], acy = T[k + 7], acz = T[k + 8];
    let dx = px - ax, dy = py - ay, dz = pz - az;
    const d1 = abx * dx + aby * dy + abz * dz, d2 = acx * dx + acy * dy + acz * dz;
    if (d1 <= 0 && d2 <= 0) return dx * dx + dy * dy + dz * dz;
    const ab2 = abx * abx + aby * aby + abz * abz, ac2 = acx * acx + acy * acy + acz * acz, abac = abx * acx + aby * acy + abz * acz;
    const d3 = d1 - ab2, d4 = d2 - abac, d5 = d1 - abac, d6 = d2 - ac2;
    let v, w;
    if (d3 >= 0 && d4 <= d3) { v = 1; w = 0; }
    else if (d6 >= 0 && d5 <= d6) { v = 0; w = 1; }
    else {
      const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3 || 1); w = 0; }
      else if (vb <= 0 && d2 >= 0 && d6 <= 0) { v = 0; w = d2 / (d2 - d6 || 1); }
      else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / ((d4 - d3) + (d5 - d6) || 1); v = 1 - w; }
      else { const den = 1 / (va + vb + vc || 1); v = vb * den; w = vc * den; }
    }
    dx -= abx * v + acx * w; dy -= aby * v + acy * w; dz -= abz * v + acz * w;
    return dx * dx + dy * dy + dz * dz;
  }
  /* nearest squared distance below max2 (else max2); gives up looking as soon as something is nearer than stop2 */
  function closest(tree, x, y, z, max2, stop2) {
    const N = tree.nodes, T = tree.T;
    let best = max2, sp = 0;
    stack[sp++] = 0;
    while (sp) {
      const n = N[stack[--sp]];
      if (boxD2(n.b, x, y, z) >= best) continue;
      if (n.l < 0) {
        for (let i = n.lo; i < n.hi; i++) { const d = triD2(T, i * 9, x, y, z); if (d < best) best = d; }
        if (stop2 && best < stop2) return best;
        continue;
      }
      const dl = boxD2(N[n.l].b, x, y, z), dr = boxD2(N[n.r].b, x, y, z);
      if (dl < dr) { if (dr < best) stack[sp++] = n.r; if (dl < best) stack[sp++] = n.l; }
      else { if (dl < best) stack[sp++] = n.l; if (dr < best) stack[sp++] = n.r; }
    }
    return best;
  }
  let hitBack = false, wind = 0;
  /* nearest hit along a ray below max, both faces; hitBack tells which face. With count: `wind` adds up every crossing,
     ways out less ways in, which says "inside a solid" even where one piece of the gun is buried in another */
  function ray(tree, ox, oy, oz, dx, dy, dz, max, count) {
    const N = tree.nodes, T = tree.T, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let best = max, sp = 0;
    wind = 0;
    stack[sp++] = 0;
    while (sp) {
      const n = N[stack[--sp]], b = n.b;
      let t0 = (b[0] - ox) * ix, t1 = (b[3] - ox) * ix, lo, hi, s;
      if (t0 > t1) { s = t0; t0 = t1; t1 = s; }
      lo = t0; hi = t1;
      t0 = (b[1] - oy) * iy; t1 = (b[4] - oy) * iy;
      if (t0 > t1) { s = t0; t0 = t1; t1 = s; }
      if (t0 > lo) lo = t0;
      if (t1 < hi) hi = t1;
      t0 = (b[2] - oz) * iz; t1 = (b[5] - oz) * iz;
      if (t0 > t1) { s = t0; t0 = t1; t1 = s; }
      if (t0 > lo) lo = t0;
      if (t1 < hi) hi = t1;
      if (hi < lo || hi < 0 || (!count && lo > best)) continue;
      if (n.l >= 0) { stack[sp++] = n.l; stack[sp++] = n.r; continue; }
      for (let i = n.lo; i < n.hi; i++) {
        const k = i * 9, e1x = T[k + 3], e1y = T[k + 4], e1z = T[k + 5], e2x = T[k + 6], e2y = T[k + 7], e2z = T[k + 8];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-14 && det < 1e-14) continue;
        const inv = 1 / det, tx = ox - T[k], ty = oy - T[k + 1], tz = oz - T[k + 2], u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t <= 1e-7) continue;
        if (count) wind += det < 0 ? 1 : -1;
        if (t < best) { best = t; hitBack = det < 0; }
      }
    }
    return best;
  }

  /* ---------- the rigid pieces of one gun: the receiver, and each moving part (without the parts inside it) ---------- */
  C.bodies = function (model) {
    const stops = new Set();
    for (const n in model.parts) stops.add(model.parts[n].node);
    const list = [], v = new THREE.Vector3(), m4 = new THREE.Matrix4();
    const add = (name, node) => {
      const pos = [];
      node.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
      (function walk(o) {
        if (o.isMesh) {
          const g = o.geometry, a = g.attributes.position, idx = g.index;
          m4.multiplyMatrices(inv, o.matrixWorld);
          const count = idx ? idx.count : a.count;
          for (let i = 0; i < count; i++) { v.fromBufferAttribute(a, idx ? idx.getX(i) : i).applyMatrix4(m4); pos.push(v.x, v.y, v.z); }
        }
        for (const c of o.children) if (!stops.has(c)) walk(c);
      })(node);
      if (!pos.length) return;
      const tree = build(new Float32Array(pos)), b = tree.nodes[0].b;
      const q = { name, node, tree, b, grid: null, ox: 0, oy: 0, oz: 0, nx: 0, ny: 0, nz: 0, inv: new THREE.Matrix4(), on: false };
      list.push(q);
      bake(q);
    };
    add('body', model.group);
    for (const n in model.parts) add(n, model.parts[n].node);
    return list;
  };
  /* before a batch of queries: where is each piece now, and is it drawn */
  C.sync = function (list, root) {
    for (const q of list) {
      let o = q.node, on = true;
      /* (not the gun's own root: behind a scope the whole gun is hidden, and the hands must stay fitted for when it returns) */
      while (o && o !== root && !o.isScene) { if (!o.visible) { on = false; break; } o = o.parent; }
      q.on = on;
      if (on) q.inv.copy(q.node.matrixWorld).invert();
    }
  };

  /* ---------- the distance grid: what the hand solver asks, at the price of eight array reads ----------
     One per rigid piece, in the piece's own space, a point every 4.5 mm out to REACH from its box: the distance to the
     nearest surface (a byte), 0 for a point inside. Baked once, in slices, while the title screen is up: the surface is
     stamped with its triangle, the nearest triangle is swept across the grid (so distances stay exact, not stepped), and
     inside / outside is a two-of-three vote of the winding along the three axes. */
  const CELL = 0.0045, INV = 1 / CELL, REACH = 0.044, STEP = REACH / 255;
  const jobs = [];
  C.pending = () => jobs.length;
  C.pump = function (ms) {
    const until = performance.now() + ms;
    while (jobs.length && performance.now() < until) jobs.shift()();
  };
  C.finish = function () { while (jobs.length) jobs.shift()(); };
  C.stats = { points: 0, ms: 0 };
  function bake(q) {
    const b = q.b, T = q.tree.T, count = T.length / 9;
    const o = [b[0] - REACH, b[1] - REACH, b[2] - REACH];
    const dim = [0, 1, 2].map((a) => Math.ceil((b[a + 3] - b[a] + 2 * REACH) * INV) + 1);
    const nx = dim[0], ny = dim[1], nz = dim[2], stride = [1, nx, nx * ny], N = nx * ny * nz;
    let d2, tri, votes, wn, t0;
    const job = (f) => jobs.push(() => { const t = performance.now(); f(); C.stats.ms += performance.now() - t; });
    job(() => { d2 = new Float32Array(N).fill(REACH * REACH); tri = new Int32Array(N).fill(-1); C.stats.points += N; });
    /* stamp: every grid point next to a triangle gets its exact distance to it */
    const stamp = (from, to) => {
      for (let n = from; n < to; n++) {
        const k = n * 9, lo = [0, 0, 0], hi = [0, 0, 0];
        for (let a = 0; a < 3; a++) {
          const v = T[k + a], u = v + T[k + 3 + a], w = v + T[k + 6 + a];
          lo[a] = Math.max(0, Math.floor((Math.min(v, u, w) - o[a]) * INV));
          hi[a] = Math.min(dim[a] - 1, Math.ceil((Math.max(v, u, w) - o[a]) * INV));
        }
        for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
          const at = x + nx * (y + ny * z), d = triD2(T, k, o[0] + x * CELL, o[1] + y * CELL, o[2] + z * CELL);
          if (d < d2[at]) { d2[at] = d; tri[at] = n; }
        }
      }
    };
    for (let n = 0; n < count; n += 600) job(() => stamp(n, Math.min(count, n + 600)));
    /* sweep: eight passes, each point trying the triangles its three finished neighbours know */
    const sweep = (sx, sy, sz, from, to) => {
      const far = REACH * REACH;
      for (let c = from; c < to; c++) {
        const z = sz > 0 ? c : nz - 1 - c;
        for (let j = 0; j < ny; j++) {
          const y = sy > 0 ? j : ny - 1 - j;
          let at = nx * (y + ny * z) + (sx > 0 ? 0 : nx - 1);
          for (let i = 0; i < nx; i++, at += sx) {
            const a = i ? tri[at - sx] : -1, bb = j ? tri[at - sy * nx] : -1, cc = c ? tri[at - sz * nx * ny] : -1;
            const own = tri[at];
            if ((a < 0 || a === own) && (bb < 0 || bb === own) && (cc < 0 || cc === own)) continue;
            const px = o[0] + (sx > 0 ? i : nx - 1 - i) * CELL, py = o[1] + y * CELL, pz = o[2] + z * CELL;
            let best = d2[at], who = own, d;
            if (a >= 0 && a !== who) { d = triD2(T, a * 9, px, py, pz); if (d < best) { best = d; who = a; } }
            if (bb >= 0 && bb !== who && bb !== a) { d = triD2(T, bb * 9, px, py, pz); if (d < best) { best = d; who = bb; } }
            if (cc >= 0 && cc !== who && cc !== a && cc !== bb) { d = triD2(T, cc * 9, px, py, pz); if (d < best) { best = d; who = cc; } }
            if (who !== own && best < far) { d2[at] = best; tri[at] = who; }
          }
        }
      }
    };
    const slab = Math.max(1, Math.floor(60000 / (nx * ny)));
    for (const s of [[1, 1, 1], [-1, -1, -1], [-1, 1, 1], [1, -1, -1], [1, -1, 1], [-1, 1, -1], [1, 1, -1], [-1, -1, 1]])
      for (let c = 0; c < nz; c += slab) job(() => sweep(s[0], s[1], s[2], c, Math.min(nz, c + slab)));
    /* inside: along each axis, how many more ways out than ways in lie ahead of the point */
    job(() => { votes = new Uint8Array(N); tri = null; });
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3, v = (a + 2) % 3;
      const cross = (from, to) => {
        for (let n = from; n < to; n++) {
          const k = n * 9, au = T[k + 3 + u], av = T[k + 3 + v], bu = T[k + 6 + u], bv = T[k + 6 + v], area = au * bv - av * bu;
          if (area > -1e-12 && area < 1e-12) continue;
          const pu = T[k + u], pv = T[k + v], inv = 1 / area, sign = area > 0 ? 1 : -1;
          const u0 = Math.max(0, Math.ceil((pu + Math.min(0, au, bu) - o[u]) * INV - 0.01)), u1 = Math.min(dim[u] - 1, Math.floor((pu + Math.max(0, au, bu) - o[u]) * INV));
          const v0 = Math.max(0, Math.ceil((pv + Math.min(0, av, bv) - o[v]) * INV - 0.01)), v1 = Math.min(dim[v] - 1, Math.floor((pv + Math.max(0, av, bv) - o[v]) * INV));
          for (let j = v0; j <= v1; j++) for (let i = u0; i <= u1; i++) {
            /* (a hair off the grid, so no line runs exactly along an edge) */
            const du = o[u] + i * CELL + 0.0000137 - pu, dv = o[v] + j * CELL + 0.0000219 - pv;
            const s = (du * bv - dv * bu) * inv, t = (au * dv - av * du) * inv;
            if (s < 0 || t < 0 || s + t > 1) continue;
            const h = T[k + a] + s * T[k + 3 + a] + t * T[k + 6 + a], last = Math.floor((h - o[a]) * INV);
            if (last >= 0) wn[Math.min(dim[a] - 1, last) * stride[a] + i * stride[u] + j * stride[v]] += sign;
          }
        }
      };
      job(() => { if (!wn) wn = new Int16Array(N); else wn.fill(0); });
      for (let n = 0; n < count; n += 1500) job(() => cross(n, Math.min(count, n + 1500)));
      job(() => {
        for (let j = 0; j < dim[v]; j++) for (let i = 0; i < dim[u]; i++) {
          let at = i * stride[u] + j * stride[v] + (dim[a] - 1) * stride[a], sum = 0;
          for (let c = dim[a] - 1; c >= 0; c--, at -= stride[a]) { sum += wn[at]; if (sum > 0) votes[at]++; }
        }
      });
    }
    job(() => {
      const g = new Uint8Array(N);
      for (let i = 0; i < N; i++) g[i] = votes[i] >= 2 ? 0 : Math.min(255, Math.max(1, Math.round(Math.sqrt(d2[i]) / STEP)));
      q.grid = g; q.ox = o[0]; q.oy = o[1]; q.oz = o[2]; q.nx = nx; q.ny = ny; q.nz = nz;
      d2 = votes = wn = null;
    });
  }

  /* The solver's question: does a sphere (gun space = the space the pieces are drawn in) sit more than `tol` into the gun?
     Is the distance at its middle, read off the grid, less than the radius less what is allowed? */
  C.hits = function (list, x, y, z, r, tol) {
    const near = Math.min(r - tol, REACH - 0.001), limit = near / STEP;
    for (let n = 0; n < list.length; n++) {
      const q = list[n];
      if (!q.on) continue;
      if (!q.grid) continue;                /* not baked yet: only ever on the title screen */
      const e = q.inv.elements;
      const fx = (e[0] * x + e[4] * y + e[8] * z + e[12] - q.ox) * INV;
      if (fx < 0 || fx >= q.nx - 1) continue;
      const fy = (e[1] * x + e[5] * y + e[9] * z + e[13] - q.oy) * INV;
      if (fy < 0 || fy >= q.ny - 1) continue;
      const fz = (e[2] * x + e[6] * y + e[10] * z + e[14] - q.oz) * INV;
      if (fz < 0 || fz >= q.nz - 1) continue;
      const i = fx | 0, j = fy | 0, k = fz | 0, u = fx - i, v = fy - j, w = fz - k, g = q.grid, nx = q.nx, at = i + nx * (j + q.ny * k), up = at + nx * q.ny;
      const a = g[at] + (g[at + 1] - g[at]) * u, b = g[at + nx] + (g[at + nx + 1] - g[at + nx]) * u;
      const c = g[up] + (g[up + 1] - g[up]) * u, d = g[up + nx] + (g[up + nx + 1] - g[up + nx]) * u;
      const low = a + (b - a) * v;
      if (low + (c + (d - c) * v - low) * w < limit) return true;
    }
    return false;
  };

  /* C15: how far a point is from the nearest metal, by the triangles themselves (a blade and a guard are thinner than two
     cells of a grid), no further than max; the grid only says "inside" (0). trig true: of the triggers only; false: of
     everything else. For a search made once, not for every frame. */
  C.near = function (list, x, y, z, trig, max) {
    let best = max * max;
    for (const q of list) {
      if (!q.on || (q.name.indexOf('trigger') === 0) !== trig) continue;
      const e = q.inv.elements, lx = e[0] * x + e[4] * y + e[8] * z + e[12], ly = e[1] * x + e[5] * y + e[9] * z + e[13], lz = e[2] * x + e[6] * y + e[10] * z + e[14];
      best = closest(q.tree, lx, ly, lz, best);
      if (q.grid && !trig && best > 0.000016) {                      /* (4 mm from any surface the nearest grid point is on the same side of it) */
        const i = Math.round((lx - q.ox) * INV), j = Math.round((ly - q.oy) * INV), k = Math.round((lz - q.oz) * INV);
        if (i >= 0 && i < q.nx && j >= 0 && j < q.ny && k >= 0 && k < q.nz && !q.grid[i + q.nx * (j + q.ny * k)]) return 0;
      }
    }
    return Math.sqrt(best);
  };
  /* C15: the front of a piece (its -z side, in its own space) at height y on its middle line, or null */
  C.front = function (q, y) {
    const b = q.b, x = (b[0] + b[3]) / 2 + 0.00013, t = ray(q.tree, x, y, b[2] - 0.01, 1e-7, 1e-7, 1, 1e9);
    return t < 1e8 ? b[2] - 0.01 + t : null;
  };

  /* the METER's version of the same question, the long way: 14 rays at all drawn gun triangles together. `frame` is the
     gun's world matrix: the rays are fixed to the gun, so the answer does not change with the way it is being held */
  C.meter = function (list, x, y, z, r, frame) {
    let near = 1e9, first = 0, sum = 0, miss = 0, d2 = 1e9;
    const loc = [];
    for (const q of list) {
      if (!q.on) continue;
      const e = q.inv.elements;
      loc.push([q,
        e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14], e]);
    }
    const f = frame.elements;
    for (let d = 0; d < 14; d++) {
      const D = DIRS[d];
      const wx = f[0] * D[0] + f[4] * D[1] + f[8] * D[2], wy = f[1] * D[0] + f[5] * D[1] + f[9] * D[2], wz = f[2] * D[0] + f[6] * D[1] + f[10] * D[2];
      let t = 1e9, isBack = false, w = 0;
      for (const L of loc) {
        const e = L[4];
        const h = ray(L[0].tree, L[1], L[2], L[3], e[0] * wx + e[4] * wy + e[8] * wz, e[1] * wx + e[5] * wy + e[9] * wz, e[2] * wx + e[6] * wy + e[10] * wz, 1e9, true);
        w += wind;
        if (h < t) { t = h; isBack = hitBack; }
      }
      if (t < near) near = t;
      if (t >= 1e9) miss++;
      if (isBack) first++;
      if (w > 0) sum++;
    }
    for (const L of loc) d2 = closest(L[0].tree, L[1], L[2], L[3], d2);
    const dist = Math.min(near, Math.sqrt(d2));             /* the true nearest surface: never kinder than the rays */
    /* the order's rule (most nearest hits are back faces), plus the crossing count for a point buried in overlapping pieces */
    return first > 7 || (sum > 7 && miss <= 4) ? r + dist : Math.max(0, r - dist);
  };
})();

/* Part 2 on: the rig. */
(function () {
  const SS = window.SS, W = SS.world, K = SS.kit, G = SS.game, C = SS.vmShape;
  const VM = SS.vm = { scene: null, cam: null, root: null, models: [], arms: null, defs: {} };
  const V3 = () => new THREE.Vector3(), Qn = () => new THREE.Quaternion();
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
  const smoother = (k) => { k = clamp(k, 0, 1); return k * k * k * (k * (k * 6 - 15) + 10); };
  const follow = (rate, dt) => (dt > 0 ? 1 - Math.exp(-rate * dt) : 1);
  const E = new THREE.Euler();
  const quat = (out, x, y, z) => out.setFromEuler(E.set(x, y, z, 'YXZ'));

  const BASE = {
    hip: [0.15, -0.135, -0.36], hipRot: [0, 0.04, 0], aim: 0.28, action: null, lock: false, smoke: 1,
    kick: { z: 0.55, pitch: 1.6, roll: 0.7 }, flash: 0.13, casing: false,
    handR: { off: [0.018, 0, 0.004], rot: [0.12, 0, 0] },
    handL: { off: [-0.006, -0.02, 0], rot: [0.1, -0.9, 1.15] },       /* palm up under the fore-end, fingers wrapping to the right */
    anims: {}
  };
  VM.define = function (id, spec) { VM.defs[id] = Object.assign({}, BASE, spec); };
  const defOf = (i) => VM.defs[G.WEAPONS[i].id] || BASE;

  /* ---------- keyframes ----------
     No key is a stop: values run through the keys on a monotone cubic (speed is continuous, nothing overshoots, equal
     neighbours hold still). A key may name how the segment that STARTS at it moves: 'linear' 'in' 'out' 'inout' 'back'
     (gun keys [t, pos, rot, ease], part keys [t, value, ease], hand keys [t, target, offset, rot, pose, ease]). */
  const EASE = {
    linear: (k) => k, in: (k) => k * k, out: (k) => 1 - (1 - k) * (1 - k), inout: smoother,
    back: (k) => { const s = 1.4, m = k - 1; return 1 + m * m * ((s + 1) * m + s); }
  };
  const span = { i: 0, j: 0, k: 0 };
  function seek(keys, t) {
    let i = 0;
    while (i < keys.length - 1 && keys[i + 1][0] <= t) i++;
    const j = Math.min(i + 1, keys.length - 1);
    span.i = i; span.j = j; span.k = j === i || t <= keys[i][0] ? 0 : clamp((t - keys[i][0]) / (keys[j][0] - keys[i][0]), 0, 1);
    return span;
  }
  /* one value of the curve: p0..p3 at times t0..t3, k along p1 -> p2 */
  function curve(p0, p1, p2, p3, t0, t1, t2, t3, k, ease) {
    if (ease) return p1 + (p2 - p1) * ease(k);
    const h = t2 - t1;
    if (h <= 0) return p2;
    const d = (p2 - p1) / h, da = t1 > t0 ? (p1 - p0) / (t1 - t0) : 0, db = t3 > t2 ? (p3 - p2) / (t3 - t2) : 0;
    let m1 = da * d > 0 ? (da + d) / 2 : 0, m2 = db * d > 0 ? (db + d) / 2 : 0;
    const lim = 3 * Math.abs(d);
    m1 = clamp(m1, -lim, lim); m2 = clamp(m2, -lim, lim);
    const k2 = k * k, k3 = k2 * k;
    return p1 * (2 * k3 - 3 * k2 + 1) + m1 * h * (k3 - 2 * k2 + k) + p2 * (-2 * k3 + 3 * k2) + m2 * h * (k3 - k2);
  }
  function num(keys, t, seat) {
    const s = seek(keys, t), a = keys[Math.max(0, s.i - 1)], b = keys[s.i], c = keys[s.j], d = keys[Math.min(keys.length - 1, s.j + 1)];
    let ease = b[2] ? EASE[b[2]] : null;
    if (!ease && seat && s.j === keys.length - 1 && c[1] === 0 && b[1] > 0) ease = EASE.in;      /* a magazine is slapped home */
    return curve(a[1], b[1], c[1], d[1], a[0], b[0], c[0], d[0], s.k, ease);
  }
  function vec(keys, t, col, out) {
    const s = seek(keys, t), a = keys[Math.max(0, s.i - 1)], b = keys[s.i], c = keys[s.j], d = keys[Math.min(keys.length - 1, s.j + 1)];
    const ease = b[3] ? EASE[b[3]] : null;
    for (let n = 0; n < 3; n++) out.setComponent(n, curve(a[col][n], b[col][n], c[col][n], d[col][n], a[0], b[0], c[0], d[0], s.k, ease));
    return out;
  }

  /* The reload times of the rules (contract section 6). Missing steps fall back to fractions of the duration. */
  VM.reloadTimes = function (w, empty) {
    const r = w.reload || {}, o = {};
    o.dur = (empty ? r.durEmpty : r.dur) || r.dur || (r.perShell ? (r.start || 0) + r.perShell * 2 + (r.end || 0) + 0.6 : 1.5);
    const frac = { magOut: 0.2, magIn: 0.62, rack: 0.82, magIn2: 0.74, open: 0.13, eject: 0.25, shell1: 0.5, shell2: 0.7, close: 0.86, rocket: 0.65 };
    if (w.id === 'launcher') { frac.open = 0.18; frac.close = 0.85; }
    for (const n in frac) o[n] = r[n] !== undefined ? r[n] : o.dur * frac[n];
    return o;
  };

  /* Magazine / cell reload shared by pistol, smg and rail.  o: { pos, rot } the gun's working pose, o.release = thumb the slide
     catch (else pull the bolt at the rack anchor), o.action = the part that is racked. */
  VM.magReload = function (r, empty, o) {
    const d = r.dur, mo = r.magOut, mi = r.magIn, rk = r.rack, p = o.pos, q = o.rot, R = [0, 0, 0];
    const up = [0.1, -0.5, 1.2], back = Math.max(mi + 0.05, rk - 0.2);
    const a = {
      dur: d,
      gun: [[0, R, R], [mo * 0.7, p, q], [mo + 0.04, [p[0], p[1] - 0.012, p[2]], q], [mo + 0.16, p, q], [mi - 0.06, p, q],
        [mi + 0.03, [p[0], p[1] + 0.022, p[2]], [q[0] + 0.1, q[1], q[2]]], [mi + 0.14, p, q]],
      parts: { mag: [[0, 0], [mo - 0.07, 0], [mo + 0.06, 1], [mo + (mi - mo) * 0.45, 2.5], [mi - 0.1, 0.75], [mi - 0.04, 0.6], [mi + 0.02, 0]] },
      hide: { mag: [mo + 0.06, mo + (mi - mo) * 0.45] },
      ev: [[mo + 0.06, 'drop', 'mag']],
      L: [[0, 'rest'], [mo - 0.09, 'mag', R, up, 'hold'], [mo + 0.06, 'mag', R, up, 'hold'],
        [mo + (mi - mo) * 0.45, 'mag', [-0.03, -0.02, 0.02], up, 'hold'], [mi - 0.1, 'mag', R, up, 'hold'], [mi - 0.04, 'mag', [0, -0.035, 0], up, 'open'],
        [mi + 0.02, 'mag', R, up, 'open']]
    };
    if (!empty) a.gun.push([d - 0.2, p, q], [d, R, R]), a.L.push([mi + 0.1, 'mag', [0, -0.03, 0], up, 'open'], [d - 0.04, 'rest']);
    else {
      const q2 = [q[0] * 0.5, q[1] * 0.5, q[2] * 0.35];
      a.gun.push([back, p, q2], [rk, p, q2], [rk + 0.07, [p[0], p[1] - 0.008, p[2] + 0.025], [q2[0] + 0.16, q2[1], q2[2]]], [d - 0.12, p, q2], [d, R, R]);
      if (o.release) {
        a.L.push([back, 'catch', [-0.02, -0.02, 0.015], [0.1, -0.35, 0.5], 'point'], [rk - 0.03, 'catch', [-0.008, 0, 0], [0.1, -0.35, 0.5], 'point'],
          [rk + 0.08, 'catch', [-0.025, -0.02, 0.01], [0.1, -0.35, 0.5], 'relax'], [d - 0.03, 'rest']);
        a.parts[o.action] = [[0, 1], [rk, 1], [rk + 0.045, 0]];
        a.parts.catch = [[0, 1], [rk - 0.02, 1], [rk, 0]];
      } else {
        const over = [0.2, -0.5, -0.5];
        a.L.push([back - 0.08, 'rack', [-0.03, 0.02, 0], over, 'pinch'], [back + 0.03, 'rack', R, over, 'pinch'], [rk - 0.02, 'rack', R, over, 'pinch'],
          [rk + 0.08, 'rack', [-0.04, 0.01, 0.01], over, 'relax'], [d - 0.03, 'rest']);
        a.parts[o.action] = [[0, 0], [back + 0.03, 0], [rk - 0.03, 1], [rk, 1], [rk + 0.05, 0]];
        a.ev.push([back, 'none']);
      }
    }
    return a;
  };

  /* ---------- state ---------- */
  const spring = (k, c) => ({ x: 0, v: 0, t: 0, k, c });
  /* recoil (kz kp kr jx), look lag (sx sy), bumps (dip nod), and the gun's weight (wx wy wz: metres, wp wq wr: pitch yaw roll) */
  const sp = { kz: spring(260, 24), kp: spring(230, 21), kr: spring(200, 18), sx: spring(110, 15), sy: spring(110, 15), dip: spring(150, 13), hop: spring(140, 9), jx: spring(130, 16),
    nod: spring(120, 11), wx: spring(90, 11), wy: spring(105, 11), wz: spring(110, 13), wp: spring(95, 10), wq: spring(90, 11), wr: spring(80, 10) };
  function stepSprings(dt) {
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
    for (const key in sp) {
      const s = sp[key];
      for (let i = 0; i < n; i++) { s.v += ((s.t - s.x) * s.k - s.v * s.c) * h; s.x += s.v * h; }
    }
  }
  /* SS.settings (contract 19.8), read each frame: bob = the walk and run swing, shake = tremor, wind, the wall's chatter.
     Missing or 1 = as before. (fov needs nothing here: the guns have their own camera and keep their size on screen.) */
  let bobK = 1, shakeK = 1;
  const setting = (k) => { const v = SS.settings ? SS.settings[k] : undefined; return typeof v === 'number' && v >= 0 ? Math.min(1, v) : 1; };
  const w8 = { sprint: 0, slide: 0, vault: 0, grapple: 0, melee: 0, brace: 0, wall: 0, wallR: 0, air: 0, still: 1 };
  const ease = (key, target, rate, dt) => { w8[key] += (target - w8[key]) * (1 - Math.exp(-rate * dt)); if (Math.abs(w8[key] - target) < 0.002) w8[key] = target; };

  let gun, flash, flashLight, flashT = 0, cyc = 9, inspectT = -1, vaultT = 9, smokeT = 0, lastKey = '', lastT = 0, scrub = null, asp = 1, lastBarrel = 0;
  let clock = 0, fixT = 9;
  let gunR = null, gunL = null, modelL = null, shapesL = null, twin = false, fromTwin = false, twinSmoke = 0;
  const flashTex = [], smokes = [], casings = [], drops = [], boxes = new Map(), shapes = [], mats = [];
  const newHand = (side, pose) => ({ side, sx: side === 'R' ? 1 : -1, p: V3(), q: Qn(), last: V3(), lq: Qn(), off: V3(), from: Qn(), pa: pose, pb: pose, k: 0,
    r0: V3(), rq0: Qn(), blendT: 1, fk: null, fkT: 0, fresh: true, fist: false, wasQ: Qn(), seenQ: false,                 /* the follow spring (gun space) */
    free: 0, snug: false, waited: 0,                                      /* 0 = on the gun .. 1 = off doing something else */
    push: 0, curl: [], solved: [1, 1, 1, 1, 1, 1, 1, 1, 1], way: [0, 0, 0], top: [1, 1, 1], turn: [Qn(), Qn(), Qn()], want: [], key: new Float64Array(16), valid: false, dir: V3(), res: 0, ball: [], nb: 0,
    shown: [], has: false, stuck: [0, 0, 0], paced: [0, 0, 0], due: 0, none: 0, thumbAlt: 0, over: [0, 0, 0], base: [1, 1, 1], wasRest: false, tipAt: [V3(), V3(), V3()] });
  const hand = { R: newHand('R', 'trigger'), L: newHand('L', 'hold') };
  const gOff = V3(), gRot = V3(), gLast = V3(), rLast = V3(), gFix = V3(), rFix = V3();
  const t1 = V3(), t2 = V3(), t3 = V3(), elbow = V3(), q1 = Qn(), q2 = Qn(), q3 = Qn(), q4 = Qn(), muzzleP = V3(), mPrev = V3();
  const vel = { x: 0, y: 0, z: 0 }, acc = V3();

  function canvasTex(draw) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    draw(c.getContext('2d'));
    return new THREE.CanvasTexture(c);
  }
  function flashShape(points) {
    return canvasTex((g) => {
      g.translate(64, 64); g.globalCompositeOperation = 'lighter';
      for (let pass = 0; pass < 2; pass++) {
        g.beginPath();
        for (let i = 0; i <= points * 2; i++) {
          const a = (i / (points * 2)) * Math.PI * 2, r = i % 2 ? 9 + Math.random() * 9 : (30 + Math.random() * 33) * (pass ? 0.6 : 1);
          g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
        }
        const gr = g.createRadialGradient(0, 0, 2, 0, 0, 62);
        gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.3, 'rgba(255,236,180,0.95)'); gr.addColorStop(1, 'rgba(255,120,30,0)');
        g.fillStyle = gr; g.fill();
      }
    });
  }
  /* own copies of the paints (robots share the kit's), so the gun and arms can fade behind a scope; returns old -> new */
  function ownPaint(group) {
    const made = new Map();
    group.traverse((o) => {
      if (!o.isMesh) return;
      let m = made.get(o.material);
      if (!m) { m = o.material.clone(); m.userData.t0 = m.transparent; m.userData.o0 = m.opacity; made.set(o.material, m); mats.push(m); }
      o.material = m;
    });
    return made;
  }

  VM.init = function () {
    VM.scene = new THREE.Scene();
    VM.cam = new THREE.PerspectiveCamera(50, 1, 0.01, 10);
    VM.scene.add(new THREE.HemisphereLight(0xc4ccff, 0x4a2c44, 0.95));
    const key = new THREE.DirectionalLight(0xffd2a0, 0.95); key.position.set(-1.2, 2.2, 1.2); VM.scene.add(key);
    const rim = new THREE.DirectionalLight(0x58c8ff, 0.4); rim.position.set(1.5, 0.4, -1); VM.scene.add(rim);
    gun = VM.root = new THREE.Group(); VM.scene.add(gun);
    VM.models = G.WEAPONS.map((w, i) => {
      const m = K.build(w.id);
      if (m) {
        gun.add(m.group);
        shapes[i] = C.bodies(m);
        const made = ownPaint(m.group);                           /* the lamps are driven through their own lists: follow the copies */
        for (const n in m.lights) m.lights[n] = m.lights[n].map((old) => made.get(old) || old);
        m.group.visible = false;
      }
      return m;
    });
    /* the Twin Rivets: a second instance of the pistol for the left hand, its distance grids baked now with the rest */
    gunR = gun;
    if (G.WEAPONS[0] && G.WEAPONS[0].id === 'pistol' && defOf(0).twin && VM.models[0]) {
      modelL = VM.modelL = K.build('pistol');
      if (modelL) {
        gunL = VM.rootL = new THREE.Group(); VM.scene.add(gunL); gunL.add(modelL.group);
        shapesL = C.bodies(modelL);
        ownPaint(modelL.group);
        gunL.visible = false;
        TW[0].grp = gunR; TW[0].m = VM.models[0]; TW[0].shape = shapes[0];
        TW[1].grp = gunL; TW[1].m = modelL; TW[1].shape = shapesL;
        VM.akimbo = true;
      }
    }
    VM.arms = K.build('arms');
    if (VM.arms) {
      VM.scene.add(VM.arms.group); VM.arms.group.traverse((o) => { o.frustumCulled = false; });
      for (const n of ['handR', 'handL']) if (VM.arms.parts[n]) VM.arms.parts[n].node.scale.setScalar(0.88);
      /* slimmer than life: at arm's length from a wide lens a true forearm buries the gun it is working on */
      for (const n of ['forearmR', 'forearmL']) if (VM.arms.parts[n]) VM.arms.parts[n].node.scale.set(0.74, 0.74, 0.9);
      ownPaint(VM.arms.group);
      setupHands();
    }
    const pump = () => {
      if (C.pending()) { C.pump(G.mode === 'play' ? 2 : 12); setTimeout(pump, 4); return; }
      if (!warmList) warmList = warmJobs();
      if (warmList.length && G.mode !== 'play') { warmList.shift()(); setTimeout(pump, 8); }
    };
    setTimeout(pump, 30);
    for (const n of [5, 7, 4]) flashTex.push(flashShape(n));
    flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex[0], blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    flash.visible = false; flash.renderOrder = 5; VM.scene.add(flash);
    flashLight = new THREE.PointLight(0xffc070, 0, 1.4, 2); VM.scene.add(flashLight);
    const puffTex = canvasTex((g) => {
      const gr = g.createRadialGradient(64, 64, 2, 64, 64, 62);
      gr.addColorStop(0, 'rgba(255,255,255,0.8)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.3)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    });
    for (let i = 0; i < 18; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: 0xb9bdd0, depthWrite: false, transparent: true, opacity: 0 }));
      s.visible = false; VM.scene.add(s); smokes.push({ s, t: 9, life: 1, v: V3(), size: 0.02 });
    }
    const bg = new THREE.CylinderGeometry(0.0048, 0.0048, 0.019, 8), bm = new THREE.MeshPhongMaterial({ color: 0xd9a441, specular: 0xfff0c0, shininess: 60 });
    for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(bg, bm); m.visible = false; VM.scene.add(m); casings.push({ m, t: 9, v: V3() }); }
    W.onResize = (w, h) => { VM.cam.aspect = asp = w / h; VM.cam.updateProjectionMatrix(); };
    W.onResize(W.width, W.height);

    SS.on('fire', (w, i, info) => {
      const m = VM.models[i], d = defOf(i);
      if (gunL && i === 0 && G.ws.akimbo && d.twin) { twinFire(w, d.twin, info && info.side ? 1 : 0); return; }
      cyc = 0; inspectT = -1; onTrig = 1; shotCount++; lastBarrel = info && info.barrel !== undefined ? info.barrel : 1 - lastBarrel;
      const ads = G.ws.ads || 0, k = (w.kick || 0.5) * (1 - ads * 0.45), r = d.kick;
      sp.kz.v += r.z * k; sp.kp.v += r.pitch * k * (0.85 + Math.random() * 0.3); sp.kr.v += r.roll * k * (Math.random() * 2 - 1);
      sp.jx.v += 0.12 * k * (Math.random() * 2 - 1);
      startFlash(w, m, d);
      smokeT = Math.min(1.4, smokeT + 0.25 * d.smoke);
      for (let n = 0; n < 2; n++) puff(muzzleP, 0.018 + Math.random() * 0.014, 0.55, 0.05);
      if (d.casing && m) eject(m);
    });
    SS.on('inspect', () => { inspectT = 0; });
    SS.on('reload', () => { inspectT = -1; });
    SS.on('swap', () => { inspectT = -1; smokeT = 0; flashT = 0; cyc = 9; TW[0].cyc = TW[1].cyc = 9; });
    SS.on('start', () => { C.finish(); reset(); if (!VM.warmed) warmScene(); });   /* (both normally long done) */
    SS.on('respawn', () => { for (const g of TW) for (const n of TSPR) g[n].x = g[n].v = g[n].t = 0; climb.on = false; climb.w = climb.k = action = 0; vel.x = vel.y = vel.z = 0; acc.set(0, 0, 0); for (const n in sp) sp[n].x = sp[n].v = sp[n].t = 0; });
    SS.on('land', (speed) => { const s = speed || 0; sp.hop.v -= Math.min(0.75, s * 0.055); sp.dip.v -= Math.min(1.5, s * 0.085); sp.nod.v -= Math.min(2.6, s * 0.15); sp.wr.v += Math.min(1, s * 0.05); });
    SS.on('jump', (dbl) => { sp.hop.v += dbl ? 0.34 : 0.28; sp.dip.v += dbl ? 0.2 : -0.1; sp.nod.v += dbl ? -0.7 : 0.55; sp.wr.v += dbl ? -0.9 : 0.45; });
    SS.on('slide', (on) => { if (on) { sp.dip.v -= 0.18; sp.wr.v -= 0.6; } });
    SS.on('bounce', (q) => { sp.dip.v -= 0.25 + 0.15 * (q || 0); sp.sx.v += (Math.random() < 0.5 ? -0.3 : 0.3); sp.nod.v -= 0.7; });
    SS.on('walljump', () => { sp.dip.v -= 0.24; sp.sx.v += (G.p.wallrun || 1) * 0.35; sp.wr.v += 1.2 * (G.p.wallrun || 1); });
    SS.on('mantle', (stage) => { if (stage === 'vault') vaultT = 0; else if (stage === 'start') startClimb((G.p.mantleY !== undefined ? G.p.mantleY : G.p.y + 1) - G.p.y); else if (stage === 'end') { sp.dip.v -= 0.2; sp.nod.v -= 0.5; } });
    SS.on('melee', (hit) => { if (hit) { sp.kz.v += 0.45; sp.kr.v -= 1.1; sp.nod.v -= 0.5; punch.landed = true; } });
    SS.on('hurt', () => { sp.dip.v -= 0.12; sp.sx.v += (Math.random() - 0.5) * 0.5; sp.kr.v += (Math.random() - 0.5) * 2.5; });
    VM.update(0);
    warmScene();
  };
  /* Contract 19.1: nothing is built at first use. This scene has no fog, so its materials need shader programs of their own
     and the world's warm-up does not cover them. Once, at the end of set-up (the gun models are all built by then), whatever
     the game is doing: everything the view can ever show (every gun, the pair, the arms, flash, smoke, casings, a copy of
     each part that gets thrown) is made visible, compiled and drawn into one pixel, then put back exactly as it was. */
  VM.warmed = false;
  function warmScene() {
    const r = W.renderer;
    if (!r || !r.compile || !VM.scene) return;
    const added = [], was = [], random = Math.random;
    let seed = 11;
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;    /* (copies draw ids: seeded test games stay the same) */
    try {
      for (const m of VM.models.concat(modelL)) if (m) for (const n in m.parts) {
        if (n !== 'mag' && n.indexOf('shell') !== 0) continue;
        const g = dropCopy(m.parts[n].node);
        if (!g.parent) { VM.scene.add(g); added.push(g); }
      }
      VM.scene.traverse((o) => { was.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
      if (r.initTexture) for (const t of flashTex) r.initTexture(t);
      VM.scene.updateMatrixWorld(true);
      r.compile(VM.scene, VM.cam);
      const cut = r.getScissorTest(), box = r.getScissor(new THREE.Vector4());
      r.setScissorTest(true); r.setScissor(0, 0, 1, 1);
      r.render(VM.scene, VM.cam);
      r.setScissorTest(cut); r.setScissor(box);
      VM.warmed = true;
    } finally {
      for (const q of was) { q[0].visible = q[1]; q[0].frustumCulled = q[2]; }
      for (const g of added) VM.scene.remove(g);
      Math.random = random;
    }
  }
  /* While the title is up, after the grids: build every animation and drop copy, and play each animation once unseen, so
     that the hand poses, part bounds and the solver's code are all ready before the first shot (contract 19.1). */
  let warmList = null;
  VM.warming = () => (warmList ? warmList.length : -1);       /* for tests: jobs left, -1 before the grids are done */
  function warmJobs() {
    const jobs = [];
    /* (copies and poses draw random ids: they take them from their own generator, so seeded test games stay the same) */
    let seed = 7;
    const own = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const quietly = (f) => jobs.push(() => {
      if (G.mode === 'play' || G.mode === 'pause') return;                   /* a game has its own hands to look after */
      const rnd = Math.random;
      Math.random = own;
      try { f(); } finally { Math.random = rnd; }
    });
    const each = (i, pair) => {
      const m = VM.models[i];
      if (!m) return;
      quietly(() => {
        for (const n in m.parts) { bounds(m.parts[n].node); if (n === 'mag' || n.indexOf('shell') === 0) dropCopy(m.parts[n].node); }
        if (pair && modelL.parts.mag) dropCopy(modelL.parts.mag.node);
      });
      for (const name of ['idle', 'fire', 'reload', 'reloadEmpty', 'inspect', 'melee', 'mantle', 'grapple']) for (const k of [0.2, 0.55, 0.85]) quietly(() => {
        const was = G.ws.index, from = VM.from, ak = G.ws.akimbo;
        G.ws.index = i; VM.from = i; G.ws.akimbo = pair;
        try {
          const a = animOf(i, name);
          VM.scrub(name, (a ? a.dur : DUR[name] || 1) * k);
          VM.scrub(null);
        } finally { G.ws.index = was; VM.from = from; G.ws.akimbo = ak; }
      });
    };
    for (let i = 0; i < G.WEAPONS.length; i++) each(i, false);
    if (gunL) each(0, true);
    quietly(() => { reset(); VM.update(0); });
    return jobs;
  }
  function reset() {
    for (const q of drops) VM.scene.remove(q.g);
    drops.length = 0; smokeT = flashT = 0; inspectT = -1; lastKey = '';
    for (const q of smokes) q.t = q.life;
    for (const c of casings) c.m.visible = false;
    for (const n in sp) sp[n].x = sp[n].v = sp[n].t = 0;
    for (const n in w8) w8[n] = n === 'still' ? 1 : 0;
    for (const S of 'RL') { hand[S].fresh = true; hand[S].valid = false; hand[S].has = false; hand[S].off.set(0, 0, 0); hand[S].blendT = 1; }   /* has: a new game sets the fingers at once, it does not ease them through the grip */
    for (const g of TW) { for (const n of TSPR) g[n].x = g[n].v = g[n].t = 0; g.cyc = 9; g.onT = 0; g.spinFix = 0; g.gFix.set(0, 0, 0); g.rFix.set(0, 0, 0); }
    twin = fromTwin = false;
    onTrig = 0;
    climb.on = false; climb.w = climb.k = action = 0;
  }
  /* a gun anchor in camera space; false when the model has no such anchor */
  function anchor(m, name, out) {
    const a = m && m.anchors[name];
    if (!a) return false;
    out.set(a[0], a[1], a[2]).applyMatrix4(m.group.matrixWorld);
    return true;
  }
  /* the bounds of a moving part in its own node space (once per node) */
  function bounds(node) {
    let b = boxes.get(node);
    if (b) return b;
    b = new THREE.Box3();
    node.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(node.matrixWorld).invert(), mm = new THREE.Matrix4(), tb = new THREE.Box3();
    node.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      b.union(tb.copy(o.geometry.boundingBox).applyMatrix4(mm.multiplyMatrices(inv, o.matrixWorld)));
    });
    if (b.isEmpty()) b.set(V3(), V3());
    boxes.set(node, b);
    return b;
  }

  const FLASH_CLEAR = 0.07;          /* aimed: the flash stays this far under the middle of the screen (1 = half the height) */
  function startFlash(w, m, d) {
    const side = w.id === 'shotgun' ? (lastBarrel ? 'muzzleR' : 'muzzleL') : 'muzzle';
    if (!anchor(m, side, muzzleP) && !anchor(m, 'muzzle', muzzleP)) muzzleP.set(0.14, -0.1, -0.7);
    const aimed = clamp(G.ws.ads || 0, 0, 1);
    flashT = aimed > 0.5 ? 0.033 : 0.045;                      /* aimed: two frames, so the target is not hidden between shots */
    flash.material.map = flashTex[(Math.random() * flashTex.length) | 0];
    flash.material.color.setHex(w.id === 'rail' ? 0x9fefff : 0xffffff);
    flash.material.rotation = Math.random() * 6.283;
    flash.position.copy(muzzleP); flash.position.z -= 0.025;
    /* aimed, the muzzle is hidden behind the gun's own body: the flash is drawn over it, or there is no flash */
    const sighted = twin ? 0 : aimed;                                     /* (the pair has no sight picture) */
    flash.material.depthTest = sighted < 0.5;
    flash.material.opacity = flash.material.depthTest ? 1 : 0.7;          /* (drawn over the gun it lets the target through) */
    /* a sight picture stays clean: aimed, two fifths of the hip size, at the muzzle, its top held under the aim point */
    const s = d.flash * (0.8 + Math.random() * 0.5) * (1 - 0.6 * sighted), tall = s * (0.8 + Math.random() * 0.4);
    flash.scale.set(s, tall, 1);
    if (sighted > 0) {
      const top = -FLASH_CLEAR * Math.tan(VM.cam.fov * Math.PI / 360) * Math.max(0.05, -flash.position.z);
      const over = flash.position.y + Math.max(s, tall) * 0.5 - top;       /* (the star turns: its reach is the longer side) */
      if (over > 0) flash.position.y -= over * sighted;
    }
    flashLight.color.setHex(w.color || 0xffc070); flashLight.position.copy(muzzleP); flashLight.position.y += 0.03;
  }

  function puff(at, size, life, spread) {
    let q = smokes[0];
    for (const s of smokes) if (s.t / s.life > q.t / q.life) q = s;
    q.t = 0; q.life = life * (0.8 + Math.random() * 0.5); q.size = size;
    q.s.position.copy(at); q.s.position.z -= 0.02;
    q.v.set((Math.random() - 0.5) * spread, 0.05 + Math.random() * 0.06, (Math.random() - 0.8) * spread);
  }

  /* camera-space point and velocity to the world (same pixel) */
  function toWorld(p, out) {
    const c = W.camera, vm = VM.cam.projectionMatrix.elements, wm = c.projectionMatrix.elements;
    const z = Math.min(-0.05, p.z), d = Math.max(0.5, -z);
    t3.set((p.x * vm[0] / -z) * d / wm[0], (p.y * vm[5] / -z) * d / wm[5], -d);
    c.updateMatrixWorld();
    t3.applyMatrix4(c.matrixWorld);
    out.x = t3.x; out.y = t3.y; out.z = t3.z;
    return out;
  }
  /* a world point to this camera: the same pixel at the same distance; false when it is behind the player */
  const invCam = new THREE.Matrix4();
  function toView(x, y, z, out) {
    const c = W.camera;
    if (!c) return false;
    c.updateMatrixWorld();
    out.set(x, y, z).applyMatrix4(invCam.copy(c.matrixWorld).invert());
    const vm = VM.cam.projectionMatrix.elements, wm = c.projectionMatrix.elements;
    out.x *= wm[0] / vm[0]; out.y *= wm[5] / vm[5];
    return out.z < -0.05;
  }
  const wp = { x: 0, y: 0, z: 0 }, wv = V3(), caseAt = V3();
  function handOff(pos, v, kind) {
    if (!SS.fx.casing || !W.camera) return;
    toWorld(pos, wp);
    wv.copy(v).applyQuaternion(W.camera.quaternion);
    SS.fx.casing(wp.x, wp.y, wp.z, wv.x + (G.p.vx || 0), wv.y + (G.p.vy || 0), wv.z + (G.p.vz || 0), kind);
  }

  function eject(m, grp) {
    let c = casings[0];
    for (const q of casings) if (q.t > c.t) c = q;
    if (!anchor(m, 'port', c.m.position)) return;
    c.t = 0; c.m.visible = true;
    const aimed = G.ws.ads > 0.5;                  /* aimed: out to the side and down, never up across the sight */
    c.v.set(0.75 + Math.random() * 0.35 + (aimed ? 0.45 : 0), aimed ? -0.35 - Math.random() * 0.2 : 0.55 + Math.random() * 0.3, 0.1 + Math.random() * 0.15).applyQuaternion((grp || gun).quaternion);
  }

  /* throw a copy of a part (magazine, spent shell) out of the gun */
  /* thrown copies are reused: a magazine leaving the gun must not build one in the middle of a fight */
  const spare = new Map();
  function dropCopy(node) {
    let list = spare.get(node);
    if (!list) spare.set(node, list = [node.clone(true)]);
    for (const g of list) if (!g.parent) return g;
    const g = node.clone(true);
    list.push(g);
    return g;
  }
  function dropPart(m, name, kind) {
    const pt = m && m.parts[name];
    if (!pt) return;
    const g = dropCopy(pt.node);
    g.visible = true;
    pt.node.updateWorldMatrix(true, false);
    pt.node.matrixWorld.decompose(g.position, g.quaternion, g.scale);
    VM.scene.add(g);
    const v = kind === 'shell' ? new THREE.Vector3((Math.random() - 0.5) * 0.5, 0.55, 0.75) : new THREE.Vector3(0, -0.35, 0);
    drops.push({ g, v, t: 0, kind, life: kind === 'shell' ? 0.3 : 0.28, spin: (Math.random() - 0.5) * 9 });
  }

  function effects(dt, m, d, seen) {
    if (flashT > 0) { flash.visible = seen > 0.5; flashLight.intensity = 2.6; flashT -= dt; } else { flash.visible = false; flashLight.intensity = 0; }
    /* smoke keeps curling from the muzzle for a moment and hangs behind when the gun moves */
    const tip = anchor(m, 'muzzle', t1);
    if (smokeT > 0 && tip) {
      smokeT -= dt;
      if (G.ws.sinceShot > 0.12 && Math.random() < dt * 22) puff(t1, 0.008 + Math.random() * 0.008, 0.9, 0.012);
    }
    const dx = tip ? t1.x - mPrev.x : 0, dy = tip ? t1.y - mPrev.y : 0;
    if (tip) mPrev.copy(t1);
    for (const q of smokes) {
      if (q.t >= q.life) { q.s.visible = false; continue; }
      q.t += dt;
      const k = q.t / q.life;
      q.s.position.addScaledVector(q.v, dt);
      q.s.position.x += dx * 0.35 - sp.sx.v * dt * 0.3; q.s.position.y += dy * 0.35;
      const s = q.size * (1 + k * 3.5);
      q.s.scale.set(s, s, 1); q.s.material.opacity = 0.3 * (1 - k) * Math.min(1, q.t * 14) * (1 - (G.ws.ads || 0) * 0.5) * seen;
      q.s.visible = seen > 0.02;
    }
    for (const c of casings) {
      if (!c.m.visible) { c.t += dt; continue; }
      c.t += dt; c.v.y -= 3.2 * dt;
      c.m.position.addScaledVector(c.v, dt);
      c.m.rotation.x += dt * 22; c.m.rotation.z += dt * 15;
      let mid = false;                             /* aimed: the case is not drawn while it is in the middle third of the view */
      if (G.ws.ads > 0.5) { caseAt.copy(c.m.position).project(VM.cam); mid = Math.abs(caseAt.x) < 0.34 && Math.abs(caseAt.y) < 0.34; }
      c.m.scale.setScalar(mid ? 1e-4 : 1);
      if (c.t > 0.14) { handOff(c.m.position, c.v, 'brass'); c.m.visible = false; }
    }
    for (let i = drops.length - 1; i >= 0; i--) {
      const q = drops[i];
      q.t += dt; q.v.y -= 4.5 * dt;
      q.g.position.addScaledVector(q.v, dt); q.g.rotation.x += q.spin * dt;
      if (q.t > q.life) { handOff(q.g.position, q.v, q.kind); VM.scene.remove(q.g); drops.splice(i, 1); }
    }
  }

  /* ========== hands ========== */
  /* The shape of a hand as spheres. The arms model says it (spec.proxies); this fallback matches the gauntlets' parts. */
  const PALM = { R: [], L: [] }, CHAIN = { R: [[], [], []], L: [[], [], []] }, JOINT = { R: [[], [], []], L: [[], [], []] };
  const POSE = { R: {}, L: {} }, FINGER = ['i', 'm', 't'];
  function ownProxies(S) {
    const a = VM.arms, sx = S === 'R' ? 1 : -1, list = [], h = a.parts['hand' + S] && a.parts['hand' + S].node;
    const put = (node, r, x, y, z) => { if (node) list.push({ node, r, x, y, z }); };
    for (const y of [-0.027, 0, 0.027]) for (const z of [-0.033, -0.004, 0.028]) put(h, 0.015, 0, y, z);
    for (const y of [-0.022, 0.022]) put(h, 0.011, sx * 0.012, y, 0.004);
    put(h, 0.015, -sx * 0.006, 0.022, 0.022);
    put(h, 0.028, 0, 0, 0.048);
    const L = { i: [0.037, 0.026, 0.023], m: [0.037, 0.026, 0.023], t: [0.038, 0.031, 0.026] };
    for (const f of FINGER) for (let j = 0; j < 3; j++) {
      const n = a.parts[S + f + (j + 1)], len = L[f][j], r = f === 't' ? 0.0131 - j * 0.0013 : 0.0101 - j * 0.0006;
      if (!n) continue;
      for (const y of f === 'm' ? [0.0203, 0, -0.0198] : [0]) for (const k of [0.25, 0.8]) put(n.node, r, 0, y, -len * k);
    }
    return list;
  }
  const noop = () => {};
  const oneMatrix = (n) => { n.matrix.compose(n.position, n.quaternion, n.scale); n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix); };
  /* the hand, forearm and finger joints brought up to date (the meshes on them follow when the frame is drawn) */
  function armMatrices(S) {
    const a = VM.arms, hn = a.parts['hand' + S].node, fn = a.parts['forearm' + S] && a.parts['forearm' + S].node;
    oneMatrix(hn);
    if (fn) oneMatrix(fn);
    for (let f = 0; f < 3; f++) chainMatrices(JOINT[S][f], 0);
  }
  function setupHands() {
    const a = VM.arms;
    if (a.parts.upperL && a.parts.forearmL) FORE = a.parts.upperL.node.position.z * a.parts.forearmL.node.scale.z;
    for (const S of 'RL') {
      let list = null;
      if (a.spec.proxies) { try { list = a.spec.proxies(a, S); } catch (e) { console.warn('vm: arms proxies failed', e); } }
      if (!list || !list.length) list = ownProxies(S);
      const fingers = [];
      for (let f = 0; f < 3; f++) for (let j = 0; j < 3; j++) {
        const pt = a.parts[S + FINGER[f] + (j + 1)];
        if (pt) JOINT[S][f][j] = pt.node;
      }
      /* sort each sphere onto a finger joint (it moves with the curl) or onto the palm (it moves with the hand) */
      for (const q of list) {
        let o = q.node, got = null;
        while (o && !got) {
          for (let f = 0; f < 3 && !got; f++) for (let j = 0; j < 3; j++) if (JOINT[S][f][j] === o) { got = [f, j]; break; }
          o = o.parent;
        }
        if (got) {
          /* the sphere in its joint's own space, so a finger can be tried without walking its meshes */
          const J = JOINT[S][got[0]][got[1]];
          J.updateWorldMatrix(true, false); q.node.updateWorldMatrix(true, false);
          const rm = new THREE.Matrix4().copy(J.matrixWorld).invert().multiply(q.node.matrixWorld);
          const c = new THREE.Vector3(q.x, q.y, q.z).applyMatrix4(rm);
          CHAIN[S][got[0]].push({ q, j: got[1], x: c.x, y: c.y, z: c.z, r: q.r * Math.hypot(rm.elements[0], rm.elements[1], rm.elements[2]) });
          fingers.push(q);
        } else PALM[S].push(q);
      }
      /* the knuckles do not move with the curl: the palm must keep them out of the metal too */
      for (let f = 0; f < 3; f++) if (JOINT[S][f][0]) {
        const first = CHAIN[S][f].filter((c) => c.j === 0);
        if (first.length) for (const c of first) PALM[S].push({ node: c.q.node, r: c.q.r * 0.9, x: c.q.x * 0.3, y: c.q.y, z: c.q.z * 0.12, knuckle: true });
      }
      /* every turn written to a three.js node is also turned back into Euler angles; nothing reads them on the arms */
      for (const n of ['hand', 'forearm', 'upper']) if (a.parts[n + S]) a.parts[n + S].node.quaternion._onChange(noop);
      for (let f = 0; f < 3; f++) for (let j = 0; j < 3; j++) if (JOINT[S][f][j]) JOINT[S][f][j].quaternion._onChange(noop);
      const fore = a.parts['forearm' + S];
      if (fore) for (const z of [0.04, 0.09, 0.14]) PALM[S].push({ node: fore.node, r: 0.036 + z * 0.06, x: 0, y: 0, z });
    }
  }
  /* the joint turns of a named pose, asked of the arms model once */
  /* the arms model may carry measured rest grips, per gun and hand: { at (from the grip anchor), rot, pose, c (curls) } */
  /* integrator: the measured fits were taken on the old gun models; the guns' own rest values (js/vm, BASE) win until they are re-measured (VM.useFit) */
  const fitOf = (S, i) => { const F = VM.useFit && VM.arms && VM.arms.spec.FIT, g = F && F[G.WEAPONS[i].id]; return (g && g[S]) || null; };
  const chainAll = (S) => { const hn = VM.arms.parts['hand' + S].node; if (hn.parent) for (let f = 0; f < 3; f++) chainMatrices(JOINT[S][f], 0); };
  function poseOfName(S, name) {
    let p = POSE[S][name];
    if (p) return p;
    p = POSE[S][name] = [];
    /* (cycle 13 integration: the arms model is posed to read a shape off it, so the fingers on screen are put back after. The
       finger pacer asks for 'fist' in the middle of a frame: the first time, the whole hand was left a fist, a 128 mm jump) */
    const was = [];
    for (let f = 0; f < 3; f++) for (let j = 0; j < 3; j++) was.push(JOINT[S][f][j] ? JOINT[S][f][j].quaternion.clone() : null);
    if (name.indexOf('fit:') === 0) {
      const f = fitOf(S, +name.slice(4));
      VM.arms.spec.pose(VM.arms, S, f.pose);
      if (f.c && VM.arms.spec.fingers) VM.arms.spec.fingers(VM.arms, S, f.c);
    } else if (VM.arms.spec.pose) VM.arms.spec.pose(VM.arms, S, name);
    for (let f = 0; f < 3; f++) for (let j = 0; j < 3; j++) p.push(JOINT[S][f][j] ? JOINT[S][f][j].quaternion.clone() : Qn());
    for (let f = 0; f < 3; f++) for (let j = 0; j < 3; j++) if (JOINT[S][f][j]) { JOINT[S][f][j].quaternion.copy(was[f * 3 + j]); }
    chainAll(S);
    return p;
  }

  /* C15: a firing hand takes the grip where its index has the right reach to the trigger: neither stretched short of it nor
     folded up in front of it. How far the whole hand slides along the gun for that (m, + is back), found once per gun. */
  let lookNow = false;                /* (reloaded or looked over, the finger is off the trigger and the stock swings past the forearm: the hand goes back on the grip, where the gun files' poses have it: the pair, and a hand that had slid forward. A hand that had slid back stays: moved, it trembled) */
  const SLIDE = {}, REACH_MIN = 0.0615, REACH_MAX = 0.058;
  function gripSlide(side, m, off, turn) {
    const id = (twin ? 'T' : heldIndex) + side;
    if (SLIDE[id] !== undefined) return lookNow && (twin || SLIDE[id] < 0) ? 0 : SLIDE[id];
    const J = JOINT[side][0][0], g = m && m.anchors.gripR, list = twin && side === 'L' ? shapesL : shapes[heldIndex];
    if (!J || !g || !list || !m.parts.trigger) return (SLIDE[id] = 0);
    const s = VM.arms.parts['hand' + side].node.scale.x, k = new THREE.Vector3().copy(J.position).multiplyScalar(s).applyQuaternion(quat(new THREE.Quaternion(), turn[0], turn[1], turn[2]));
    let far = -1e9, near = 1e9;
    for (const q of list) {
      if (q.name.indexOf('trigger')) continue;
      const y = (q.b[1] + q.b[4]) / 2, z = C.front(q, y), at = m.parts[q.name].base || q.node.position;
      if (z === null) continue;
      const dx = at.x + (q.b[0] + q.b[3]) / 2 - g[0] - off[0] - k.x, dy = at.y + y - g[1] - off[1] - k.y, ahead = g[2] + off[2] + k.z - (at.z + z - 0.0072), wide = dx * dx + dy * dy;
      far = Math.max(far, ahead - Math.sqrt(Math.max(0, REACH_MAX * REACH_MAX - wide)));          /* > 0: too far to reach */
      near = Math.min(near, ahead - Math.sqrt(Math.max(0, REACH_MIN * REACH_MIN - wide)));        /* < 0: too close to lie on */
    }
    return (SLIDE[id] = far > 0 ? -Math.min(far, 0.034) : near < 0 && near > -1 ? Math.min(-near, 0.012) : 0);
  }
  VM.gripSlides = SLIDE;
  /* C20: how each hand HOLDS each gun: measured once, off line, against the gun's own metal (palm on the grip, fingers wrapped
     round it, thumb opposed), and used as it stands whenever the hand is home. The fit below is for every other moment.
     at: from the grip anchor; turn: in gun space; q: the nine finger joints (index, the other three, thumb); trig: where the index
     lies on each blade (height, face, lean, share of the pad, bend, road in) */
  const HOLDS = VM.HOLDS = {
    '0R': { at: [0.03, -0.006, 0.013], turn: [0.02447, -0.09396, 0.06724, 0.993], q: [[0.0198, 0.1405, 0.0028, 0.9899], [0, 0.1889, 0, 0.982], [0, 0.1361, 0, 0.9907], [0, 0.5952, 0, 0.8036], [0, 0.3899, 0, 0.9209], [0, 0.2508, 0, 0.968], [0.7066, -0.0107, 0.7075, -0.0026], [0, 0.492, 0, 0.8706], [0, 0.2237, 0, 0.9747]], trig: { trigger: [-0.01964, -0.00157, 0.37, 0.764, 0.001, 2] } },
    '0L': { at: [-0.0385, -0.02377, -0.01239], turn: [-0.00389, -0.15275, 0.21847, 0.96381], q: [[0.0001, -0.7148, -0.0001, 0.6994], [0, -0.7675, 0, 0.641], [0, -0.1729, 0, 0.9849], [0, -0.6899, 0, 0.7239], [0, -0.7675, 0, 0.641], [0, -0.3186, 0, 0.9479], [0.3198, -0.0022, -0.8959, 0.3082], [0, -0.0127, 0, 0.9999], [0, -0.3703, 0, 0.9289]] },
    'TR': { at: [0.03, -0.008, 0.013], turn: [0.02793, -0.09868, 0.05671, 0.99311], q: [[0.0093, 0.1987, 0.0019, 0.98], [0, 0.1435, 0, 0.9896], [0, 0, 0, 1], [0, 0.5952, 0, 0.8036], [0, 0.3588, 0, 0.9334], [0, 0.2903, 0, 0.9569], [0.7239, -0.0122, 0.6898, -0.0024], [0, 0.5438, 0, 0.8392], [0, 0.1104, 0, 0.9939]], trig: { trigger: [-0.01804, -0.00112, 0.358, 0.771, -0.007, 2] } },
    'TL': { at: [-0.032, -0.008, 0.008], turn: [0.05994, 0.07788, -0.08501, 0.99152], q: [[-0.0233, -0.1167, 0.0027, 0.9929], [0, -0.2192, 0, 0.9757], [0, -0.1133, 0, 0.9936], [0, -0.621, 0, 0.7838], [0, -0.3917, 0, 0.9201], [0, -0.2109, 0, 0.9775], [0.732, 0.0135, -0.6811, -0.0039], [0, -0.5254, 0, 0.8508], [0, -0.2063, 0, 0.9785]], trig: { trigger: [-0.01964, -0.00157, 0.188, 0.779, -0.047, 2] } },
    '1R': { at: [0.03238, -0.01438, 0.002], turn: [0.16786, -0.04207, 0.03182, 0.9844], q: [[0.0216, 0.0322, 0.0007, 0.9992], [0, 0.0606, 0, 0.9982], [0, 0.1686, 0, 0.9857], [0, 0.7174, 0, 0.6967], [0, 0.3219, 0, 0.9468], [0, 0.2511, 0, 0.9679], [0.8447, 0.1118, 0.421, -0.3111], [0, 0.5011, 0, 0.8654], [0, 0.4787, 0, 0.878]], trig: { trigger: [-0.01076, -0.00239, 0, 0.731, -0.06, 2] } },
    '1L': { at: [-0.048, -0.01115, 0.02513], turn: [0.21227, 0.00211, -0.31694, 0.92438], q: [[0.0573, -0.2945, -0.0177, 0.9538], [0, -0.6163, 0, 0.7875], [0, -0.3103, 0, 0.9506], [0, -0.3231, 0, 0.9464], [0, -0.6598, 0, 0.7515], [0, -0.18, 0, 0.9837], [0.3363, -0.1034, -0.9118, -0.2115], [0, 0, 0, 1], [0, 0, 0, 1]] },
    '2R': { at: [0.03981, 0.01707, -0.03034], turn: [0.21819, -0.05281, 0.12519, 0.9664], q: [[-0.0252, -0.0348, 0.0009, 0.9991], [0, 0.0835, 0, 0.9965], [0, 0.043, 0, 0.9991], [0, 0.3846, 0, 0.9231], [0, 0.515, 0, 0.8572], [0, 0.2646, 0, 0.9644], [0.9262, 0.2327, 0.2927, 0.0488], [0, 0.4021, 0, 0.9156], [0, 0.1967, 0, 0.9805]], trig: { trigger: [-0.00813, -0.00243, 0.548, 0.92, -0.033, 2], trigger2: [-0.0124, -0.00328, 0.302, 0.613, -0.011, 2] } },
    '2L': { at: [-0.0168, -0.01608, 0.00763], turn: [-0.42835, -0.51126, 0.36797, 0.64786], q: [[0.0459, -0.5918, -0.0338, 0.8041], [0, -0.2879, 0, 0.9577], [0, -0.2011, 0, 0.9796], [0, -0.5835, 0, 0.8121], [0, -0.2855, 0, 0.9584], [0, -0.272, 0, 0.9623], [0.7464, 0.0121, -0.6616, 0.0714], [0, -0.3012, 0, 0.9535], [0, -0.2821, 0, 0.9594]] },
    '3R': { at: [0.03592, 0.00552, -0.01967], turn: [0.17004, -0.06088, -0.01574, 0.98343], q: [[0.0069, 0.094, 0.0007, 0.9955], [0, 0, 0, 1], [0, 0.0919, 0, 0.9958], [0, 0.4061, 0, 0.9138], [0, 0.4393, 0, 0.8983], [0, 0.3635, 0, 0.9316], [0.8473, -0.0278, 0.5218, -0.0949], [0, 0.4417, 0, 0.8972], [0, 0.4979, 0, 0.8673]], trig: { trigger: [-0.00597, -0.00585, 0.131, 0.64, -0.06, 2] } },
    '3L': { at: [-0.029, 0.007, -0.037], turn: [-0.11165, -0.69706, 0.16455, 0.68888], q: [[-0.056, -0.3582, 0.0215, 0.9317], [0, -0.3983, 0, 0.9172], [0, -0.3382, 0, 0.9411], [0, -0.3788, 0, 0.9255], [0, -0.4675, 0, 0.884], [0, -0.3146, 0, 0.9492], [0.6822, -0.043, -0.6988, 0.2108], [0, -0.5256, 0, 0.8507], [0, -0.3438, 0, 0.939]] },
    '4R': { at: [0.027, 0.01321, 0.038], turn: [-0.03968, -0.04869, 0.05531, 0.99649], q: [[0.0347, 0.1205, 0.0042, 0.9921], [0, 0.2162, 0, 0.9763], [0, 0.1695, 0, 0.9855], [0, 0.2694, 0, 0.963], [0, 0.548, 0, 0.8364], [0, 0.2774, 0, 0.9607], [0.4336, -0.1147, 0.7124, -0.5398], [0, 0.3747, 0, 0.9271], [0, 0, 0, 1]], trig: { trigger: [-0.025, -0.00256, 0.314, 0.812, -0.029, 0] } },
    '4L': { at: [-0.03891, -0.04491, 0.006], turn: [-0.25504, -0.23717, 0.16904, 0.92202], q: [[0.0418, -0.7161, -0.043, 0.6955], [0, -0.1691, 0, 0.9856], [0, -0.1301, 0, 0.9915], [0, -0.5293, 0, 0.8484], [0, -0.4203, 0, 0.9074], [0, -0.3518, 0, 0.9361], [0.7011, -0.181, -0.6086, 0.3246], [0, -0.3881, 0, 0.9216], [0, 0, 0, 1]] }
  };
  for (const k in HOLDS) { const H = HOLDS[k]; H.turnQ = new THREE.Quaternion().fromArray(H.turn).normalize(); H.Q = H.q.map((a) => new THREE.Quaternion().fromArray(a).normalize()); }
  const holdOf = (S) => HOLDS[(twin ? 'T' : heldIndex) + S];
  /* is this hand where it holds the gun? */
  const homeP = V3(), homeQ = Qn();
  function isHome(h, H) {
    if (h.fk || h.fist || h.aloft || h.cross || h.free > 0.001) return false;
    const m = twin ? TW[h.side === 'L' ? 1 : 0].m : VM.models[heldIndex];
    if (!m || !anchor(m, h.side === 'L' && !twin ? 'gripL' : 'gripR', homeP)) return false;
    homeP.add(t2.set(H.at[0], H.at[1], H.at[2]).applyQuaternion(gun.quaternion));
    homeQ.copy(gun.quaternion).multiply(H.turnQ);
    return homeP.distanceToSquared(h.p) < (h.home ? 0.000016 : 0.000009) && homeQ.angleTo(h.q) < 0.09;
  }

  /* where one hand key puts the hand right now: position, orientation in camera space */
  function resolve(side, key, m, d, outP, outQ) {
    const rest = side === 'L' ? d.handL : d.handR, name = key[1], off = key[2] || [0, 0, 0], rot = key[3];
    if (name === 'rest') {
      if (!anchor(m, side === 'L' && !twin ? 'gripL' : 'gripR', outP)) outP.set(0, -0.04, side === 'L' ? -0.2 : 0).applyMatrix4(gun.matrixWorld);
      const H = holdOf(side);
      if (H) { outP.add(t2.set(H.at[0], H.at[1], H.at[2]).applyQuaternion(gun.quaternion)); outQ.copy(gun.quaternion).multiply(H.turnQ); return; }
      const fit = twin ? null : fitOf(side, heldIndex), off = fit ? fit.at : rest.off, turn = fit ? fit.rot : rest.rot;
      const slide = side === 'R' || twin ? gripSlide(side, m, off, turn) : 0;
      outP.add(t2.set(off[0], off[1], off[2] + slide).applyQuaternion(gun.quaternion));
      quat(q3, turn[0], turn[1], turn[2]);
      outQ.copy(gun.quaternion).multiply(q3);
      return;
    }
    if (name === 'spin') {                    /* the pair's twirl: the open hand stays where the grip was while the gun turns in it */
      const g = TW[side === 'L' ? 1 : 0], a = (m && m.anchors.gripR) || [0, -0.034, 0.01];
      outP.set(a[0] + rest.off[0] + off[0] * g.sg, a[1] + rest.off[1] + off[1], a[2] + rest.off[2] + off[2]).applyQuaternion(g.unQ).add(g.unP);
      if (rot) quat(q3, rot[0], rot[1] * g.sg, rot[2] * g.sg); else quat(q3, rest.rot[0], rest.rot[1], rest.rot[2]);
      outQ.copy(g.unQ).multiply(q3);
      return;
    }
    if (name === 'mag' || name.indexOf('part:') === 0) {
      const pt = m && m.parts[name === 'mag' ? 'mag' : name.slice(5)];
      if (pt) {
        const b = bounds(pt.node);
        pt.node.updateWorldMatrix(true, false);
        outP.set((b.min.x + b.max.x) / 2, b.min.y + 0.004, (b.min.z + b.max.z) / 2).applyMatrix4(pt.node.matrixWorld);
        t2.set(0, -0.022, 0.008);                                   /* the palm sits under the base plate, fingers wrapping up */
        outP.add(t2.applyQuaternion(gun.quaternion));
      } else if (!anchor(m, 'magwell', outP)) outP.set(0, -0.08, -0.05).applyMatrix4(gun.matrixWorld);
    } else if (name === 'rack' || name === 'catch') {
      const act = m && m.parts[d.action];
      if (name === 'catch' && m && m.parts.catch) {
        const n = m.parts.catch.node, b = bounds(n);
        n.updateWorldMatrix(true, false);
        b.getCenter(outP).applyMatrix4(n.matrixWorld);
        outP.add(t2.set(-0.018, -0.012, 0.012).applyQuaternion(gun.quaternion));
      } else {
        if (!anchor(m, 'rack', outP)) { if (!anchor(m, 'sight', outP)) outP.set(0, 0.05, 0).applyMatrix4(gun.matrixWorld); }
        if (act) outP.add(t2.set(act.move[0] * act.v, act.move[1] * act.v, act.move[2] * act.v).applyQuaternion(gun.quaternion));
        if (name === 'catch') outP.add(t2.set(-0.025, -0.01, 0).applyQuaternion(gun.quaternion));
        else {
          /* the hand comes to the action from the LEFT, so the arm never stands between the eye and the gun: over the top of
             a slide (palm down, fingers across it), or in from the side for a charging handle */
          const a = m && m.anchors.rack, top = !a || Math.abs(a[0]) < 0.02;
          outP.add(t2.set(off[0], off[1], off[2]).add(t1.set(top ? -0.03 : -0.028, top ? 0.012 : 0, 0.004)).applyQuaternion(gun.quaternion));
          if (top) quat(q3, -0.15, -1.45, -1.4); else quat(q3, 0.05, -1.1, -0.55);
          outQ.copy(gun.quaternion).multiply(q3);
          return;
        }
      }
    } else if (name === 'away') { outP.set(off[0], off[1], off[2]); quat(outQ, rot[0], rot[1], rot[2]); return; }
    else if (!anchor(m, name, outP)) outP.set(0, 0, 0).applyMatrix4(gun.matrixWorld);
    outP.add(t2.set(off[0], off[1], off[2]).applyQuaternion(gun.quaternion));
    quat(q3, rot ? rot[0] : 0, rot ? rot[1] : 0, rot ? rot[2] : 0);
    outQ.copy(gun.quaternion).multiply(q3);
  }
  const k0 = V3(), k1 = V3(), k2 = V3(), k3 = V3(), qa = Qn(), qb = Qn();
  let heldIndex = 0, handledAt = -9;
  const poseOf = (side, key, d) => key[4] || (key[1] === 'rest' ? (fitOf(side, heldIndex) ? 'fit:' + heldIndex : side === 'L' ? d.poseL || 'hold' : d.poseR || 'trigger') : 'hold');
  const onOther = (key) => key[1].indexOf('part:x') === 0;
  const sameSpot = (A, B) => A[1] === B[1] && A[2] === B[2];
  function handFromTrack(side, keys, t, m, d) {
    const h = hand[side], s = seek(keys, t), i = s.i, j = s.j, k = s.k;
    const A = keys[i], B = keys[j], P0 = keys[Math.max(0, i - 1)], P3 = keys[Math.min(keys.length - 1, j + 1)];
    const eas = A[5] ? EASE[A[5]] : null;
    resolve(side, A, m, d, k1, qa);
    resolve(side, B, m, d, k2, qb);
    if (i !== j) {
      resolve(side, P0, m, d, k0, q4);
      resolve(side, P3, m, d, k3, q4);
      for (let n = 0; n < 3; n++) {
        h.p.setComponent(n, curve(k0.getComponent(n), k1.getComponent(n), k2.getComponent(n), k3.getComponent(n), P0[0], A[0], B[0], P3[0], k, eas));
      }
      /* the wrist leads: the turn runs a little ahead of the travel */
      h.q.copy(qa).slerp(qb, smoother(Math.min(1, k * 1.18)));
      if (!sameSpot(A, B)) {                                      /* travel on an arc, out and round the gun */
        const bow = Math.min(0.034, k1.distanceTo(k2) * 0.3) * Math.sin(Math.PI * smooth(k));
        h.p.add(t2.set(side === 'L' ? -0.75 : 0.8, side === 'L' ? -0.66 : -0.2, 0.3).applyQuaternion(gun.quaternion).multiplyScalar(bow));
      }
    } else { h.p.copy(k1); h.q.copy(qa); }
    const u = smooth((k - 0.12) / 0.76);                          /* and the fingers follow */
    h.pa = poseOf(side, A, d); h.pb = poseOf(side, B, d); h.k = u;
    h.free = (A[1] === 'rest' ? 0 : 1) * (1 - u) + (B[1] === 'rest' ? 0 : 1) * u;
    /* the pair: this hand works on the OTHER gun ('part:x...'), or is on its way between two such keys */
    h.onRing = A[1] === 'spin' && B[1] === 'spin';
    h.cross = twin && (onOther(A) || onOther(B)) && A[1] !== 'rest' && B[1] !== 'rest';
  }
  /* A palm that is up and a palm that is down are half a turn apart, where "the short way" flips from frame to frame:
     always roll through the palm-inward pose */
  const viaQ = Qn(), fromQ = Qn();
  function turnVia(q, to, e) {
    if (q.angleTo(to) < 1.7) { q.slerp(to, e); return q; }
    quat(viaQ, 0.1, -0.25, 0);
    if (e < 0.5) return q.slerp(viaQ, e * 2);
    return q.copy(fromQ.copy(viaQ).slerp(to, e * 2 - 1));
  }
  /* pull a hand toward a pose given in camera space (movement kit: mantle, punch, grapple, wall brace) */
  function over(side, k, x, y, z, rx, ry, rz, pose) {
    if (k <= 0.001) return;
    const h = hand[side], e = smooth(k);
    h.p.lerp(t1.set(x, y, z), e);
    turnVia(h.q, quat(q1, rx, ry, rz), e);
    h.free = Math.max(h.free, e);
    if (k > 0.4) { h.pa = h.pb = pose; h.k = 0; }
  }

  function overQ(side, k, at, q, pose) {
    if (k <= 0.001) return;
    const h = hand[side], e = smooth(k);
    h.p.lerp(at, e);
    turnVia(h.q, q, e);
    h.free = Math.max(h.free, e);
    if (k > 0.4) { h.pa = h.pb = pose; h.k = 0; }
  }

  /* ---------- the arm: a real elbow. Shoulders sit low behind the picture; the elbow is solved from the two bone lengths ---------- */
  const UPPER = 0.3, sho = V3(), wrist = V3(), dirSW = V3(), pole = V3();
  let lift = 0;                      /* 0..1: the left elbow rises as the arm pushes down off a ledge */
  /* C14: in the punch and on a wall the left arm has a pose of its own. armW 0..1: how much; armDir: wrist to elbow (the elbow
     stays low, under the picture, and the forearm points into it); armSho: the shoulder; armUp: where the launcher is rolled to
     (underneath, out of the way) */
  let armW = 0;
  const armDir = V3(), armSho = V3(), armUp = V3();
  let FORE = 0.292;                  /* wrist to elbow, read from the model when it says (the pivot of its upper arm) */
  let aimArm = null;                 /* the gun's own aimed arm pose, when its data has one */
  function solveElbow(h, reach) {
    wrist.set(0, 0, 0.062 * 0.88).applyQuaternion(h.q).add(h.p);
    const low = aimW * (1 - h.free * 0.7);
    /* aimed, the shoulders sink and the elbows come in under the gun: the forearms leave by the bottom edge */
    const up = h.side === 'L' ? lift : 0;
    sho.set(h.sx * (0.27 - 0.13 * low + 0.02 * up), -0.47 - 0.3 * low + 0.15 * up, 0.03 - reach - 0.04 * low);
    dirSW.copy(wrist).sub(sho);
    let len = dirSW.length();
    dirSW.multiplyScalar(1 / (len || 1));
    const max = UPPER + FORE - 0.012;
    if (len > max) { sho.addScaledVector(dirSW, len - max); len = max; }
    len = Math.max(len, Math.abs(UPPER - FORE) + 0.05);
    const a = (UPPER * UPPER - FORE * FORE + len * len) / (2 * len), r = Math.sqrt(Math.max(0, UPPER * UPPER - a * a));
    pole.set(h.sx * (0.7 - 0.5 * low + 0.15 * up), -0.72 - 0.28 * low + 1.05 * up, 0.06);
    /* C15: a firing hand that reaches forward on the grip has the stock beside its forearm: the elbow stays out, clear of it */
    const ahead = h.side === 'R' && !twin && low > 0 ? Math.max(0, -(SLIDE[heldIndex + 'R'] || 0)) / 0.034 * low * (1 - h.free) : 0;
    if (ahead > 0) { sho.x += h.sx * 0.1 * ahead; pole.x += h.sx * 0.5 * ahead; }
    /* C20: the elbow swings out (and the forearm with it) by as much as the stock needs: see elbowRoom */
    if (h.room > 0) { sho.x += h.sx * 0.16 * h.room; sho.y -= 0.1 * h.room; pole.x += h.sx * 0.6 * h.room; }
    const A = aimArm && aimArm[h.side];
    if (A && low > 0) {                                       /* a gun held out in aim: shoulders and elbows of its own */
      sho.x += (h.sx * A.sho[0] - sho.x) * low; sho.y += (A.sho[1] - sho.y) * low; sho.z += (A.sho[2] - sho.z) * low;
      pole.x += (h.sx * A.pole[0] - pole.x) * low; pole.y += (A.pole[1] - pole.y) * low; pole.z += (A.pole[2] - pole.z) * low;
    }
    pole.addScaledVector(dirSW, -pole.dot(dirSW)).normalize();
    elbow.copy(sho).addScaledVector(dirSW, a).addScaledVector(pole, r);
    return elbow;
  }

  /* place the arm, then turn the forearm on its own axis (a wrist can) so the grapple launcher rides out to the side
     instead of standing between the eye and the work */
  const faxis = V3(), fup = V3(), fwant = V3(), upWorld = Qn();
  function placeHand(h, reach) {
    const a = VM.arms;
    if (!a.spec.place) return;
    const bend = solveElbow(h, reach), own = h.side === 'L' ? armW : 0;
    if (own > 0) { bend.lerp(t3.copy(wrist).addScaledVector(armDir, FORE), own); sho.lerp(armSho, own); }
    a.spec.place(a, h.side, h.p, h.q, bend, sho);               /* arms with a real elbow joint bend it toward the shoulder */
    const f = a.parts['forearm' + h.side];
    if (h.side !== 'L' || !f) return;
    const n = f.node, up = a.parts['upper' + h.side];
    if (up) upWorld.copy(n.quaternion).multiply(up.node.quaternion);
    faxis.set(0, 0, 1).applyQuaternion(n.quaternion);
    fup.set(0, 1, 0).applyQuaternion(n.quaternion);
    fwant.set(-0.92 + 0.3 * aimW, 0.3 - 1.05 * aimW, 0.05);
    fwant.addScaledVector(faxis, -fwant.dot(faxis));
    let turn = 0;
    if (fwant.lengthSq() >= 0.04) {
      fwant.normalize();
      turn = clamp(Math.atan2(t3.crossVectors(fup, fwant).dot(faxis), fup.dot(fwant)) * 0.8, -1.7, 1.7);
    } else if (!own) return;
    if (own > 0) {                        /* rolled toward the arm's own side by the shorter way, weighted */
      fwant.copy(armUp).addScaledVector(faxis, -armUp.dot(faxis)).normalize();
      let d = Math.atan2(t3.crossVectors(fup, fwant).dot(faxis), fup.dot(fwant)) - turn;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      turn += d * own;
    }
    n.quaternion.premultiply(q4.setFromAxisAngle(faxis, turn));
    if (up) up.node.quaternion.copy(n.quaternion).invert().multiply(upWorld);      /* the elbow stays bent the same way */
  }

  /* ---------- the hand solver ----------
     The pose asked for is only a wish. The palm is moved along the back of the hand (or another way out when that is blocked)
     until it rests on the metal, then each finger closes until it meets the gun (or the other hand). */
  const TOL = 0.0032, CAP = 96;
  let shapeNow = null;
  let frameT0 = 0, frameLimit = 0, soft = 0;
  /* C20: the least swing of the elbow (h.room, 0..3) that keeps the forearm of a hand at home out of the gun */
  function foreFree(h, tol) {
    const n = VM.arms.parts['forearm' + h.side].node, b = roomBall;
    for (const q of PALM[h.side]) if (q.node === n) { ball(q, b, 0); if (blocked(b[0], b[1], b[2], b[3], false, tol)) return false; }
    return true;
  }
  const roomBall = new Float32Array(4);
  function elbowRoom(h, reach, dt) {
    const was = h.room || 0;
    let to = 0;
    for (to = 0; to < 3; to += 0.3) { h.room = to; placeHand(h, reach); armMatrices(h.side); if (foreFree(h, to >= was ? 0.0028 : 0.001)) break; }
    h.room = dt > 0 ? was + (to - was) * follow(to > was ? 45 : 16, dt) : to;
    if (h.room < 0.003) h.room = 0;
    placeHand(h, reach); armMatrices(h.side);
  }
  /* past the soft share of a frame, whole searches wait for the next one (the last good answer stays on screen) */
  const late = () => soft > 0 && performance.now() - frameT0 > soft;
  const other = new Float32Array(CAP * 4);
  let nOther = 0;
  function blocked(x, y, z, r, againstHand, tol) {
    /* C13-01: a test that is asked is always answered truly. The frame's budget (VM.budget, ms) only decides whether a
       routine search is STARTED (late); it never cuts one short, and a shape that is inside metal is never left waiting */
    if (againstHand) for (let i = 0; i < nOther * 4; i += 4) {
      const dx = x - other[i], dy = y - other[i + 1], dz = z - other[i + 2], rr = r + other[i + 3] - 0.0065 - tol;     /* glove on glove squeezes */
      if (dx * dx + dy * dy + dz * dz < rr * rr) return true;
    }
    return shapeNow ? C.hits(shapeNow, x, y, z, r, tol) : false;
  }
  /* world sphere of a proxy into the array */
  function ball(q, out, at) {
    const e = q.node.matrixWorld.elements;
    out[at] = e[0] * q.x + e[4] * q.y + e[8] * q.z + e[12];
    out[at + 1] = e[1] * q.x + e[5] * q.y + e[9] * q.z + e[13];
    out[at + 2] = e[2] * q.x + e[6] * q.y + e[10] * q.z + e[14];
    out[at + 3] = q.r * Math.hypot(e[0], e[1], e[2]);
  }
  const palm = new Float32Array(CAP * 4);
  let nPalm = 0;
  function palmFree(dir, s, lh) {
    for (let i = 0; i < nPalm * 4; i += 4) {
      if (blocked(palm[i] + dir.x * s, palm[i + 1] + dir.y * s, palm[i + 2] + dir.z * s, palm[i + 3], lh, TOL)) return false;
    }
    return true;
  }
  /* the least distance along dir that clears the palm (below `cap`), or cap when nothing does */
  function clearAlong(dir, cap, lh) {
    let lo = 0, hi = -1;
    for (let s = 0.006; s < cap; s += s < 0.03 ? 0.006 : 0.012) { if (palmFree(dir, s, lh)) { hi = s; break; } lo = s; }
    if (hi < 0) return cap;
    for (let i = 0; i < 4; i++) { const mid = (lo + hi) / 2; if (palmFree(dir, mid, lh)) hi = mid; else lo = mid; }
    return hi;
  }
  const wayOut = [V3(), V3(), V3(), V3()], anyWay = V3(), bestWay = V3(), back = V3();
  /* in play: last tick's distance, if it is still clear and still touching */
  function warmPalm(h) {
    if (!(h.res > 0.003) || !h.rel) return false;
    const lh = h.side === 'L';
    back.copy(h.rel).applyQuaternion(gun.quaternion);
    if (!palmFree(back, h.res, lh) || palmFree(back, h.res - 0.0035, lh)) return false;
    h.dir.copy(back);
    return true;
  }
  function solvePalm(h) {
    const lh = h.side === 'L';
    wayOut[0].set(h.sx, 0, 0).applyQuaternion(h.q);                                   /* away from the palm */
    if (palmFree(wayOut[0], 0, lh)) {
      h.dir.copy(wayOut[0]);
      let s = 0;
      if (h.snug) {                                                                   /* a grip is held, not hovered near */
        let lo = -0.022, hi = 0;
        if (palmFree(wayOut[0], lo, lh)) s = 0;                                       /* nothing to rest on within reach */
        else { for (let i = 0; i < 5; i++) { const mid = (lo + hi) / 2; if (palmFree(wayOut[0], mid, lh)) hi = mid; else lo = mid; } s = hi; }
      }
      h.res = s;
      return;
    }
    let best = clearAlong(wayOut[0], 0.085, lh), bd = wayOut[0];
    if (best > 0.03) {                                                                /* a long way round: is there a shorter door? */
      wayOut[1].set(h.sx, 0, 0).applyQuaternion(gun.quaternion);                      /* out to the hand's own side */
      wayOut[2].set(h.sx * 0.35, -0.94, 0).applyQuaternion(gun.quaternion);           /* down */
      wayOut[3].set(h.sx * 0.3, 0, 0.95).applyQuaternion(gun.quaternion);             /* back */
      for (let i = 1; i < 4; i++) { const s = clearAlong(wayOut[i], Math.min(best, 0.12), lh); if (s < best * 0.75) { best = s; bd = wayOut[i]; } }
    }
    if (best >= 0.085) {                                                              /* buried: straight back, or wherever is nearest */
      /* (the long search is the dear part: in play, past the frame's share, it waits for the next frame) */
      if (h.warm && late() && h.rel) {                  /* (only when the spot shown last frame is still clear) */
        back.copy(h.rel).applyQuaternion(gun.quaternion);
        if (palmFree(back, h.push, lh)) { h.valid = false; return; }
      }
      best = 0.16;
      for (let i = -1; i < 14; i++) {
        if (best < 0.085 && late()) break;
        if (i < 0) anyWay.set(0, 0, 1).applyQuaternion(h.q); else anyWay.set(C.DIRS[i][0], C.DIRS[i][1], C.DIRS[i][2]);
        const s = clearAlong(anyWay, Math.min(best, 0.16), lh);
        if (s < best) { best = s; bestWay.copy(anyWay); bd = bestWay; }
      }
    }
    h.dir.copy(bd); h.res = best;
  }

  const fballs = new Float32Array(4), IDENT = Qn();
  /* ways to hold a finger off to one side when its straight path is blocked (a turn of its root, in hand space), cheapest first */
  const WAYS = [{ q: Qn(), cost: 0 }];
  for (const [a, b] of [[0.3, 0], [0, 0.3], [0.3, 0.3], [0.6, 0], [0, 0.6], [0.6, 0.45], [0.95, 0], [0, 0.95], [0.95, 0.6]]) {
    for (const sa of a ? [1, -1] : [0]) for (const sb of b ? [1, -1] : [0]) WAYS.push({ q: new THREE.Quaternion().setFromEuler(new THREE.Euler(sb * b, sa * a, 0, 'YXZ')), cost: a + b });
  }
  /* C11-11: a thumb that stands up beside a fore-end is laid onto it by ROLLING at its root (about the line of the fingers),
     which none of the ways above does. These are only ever tried for a support thumb at rest that touches nothing. */
  const NWAYS = WAYS.length, ORDZ = [0];
  for (const [r, x] of [[0.4, 0], [0.8, 0], [1.15, 0], [0.6, 0.35], [1, 0.35]]) for (const sr of [1, -1]) for (const sx of x ? [1, -1] : [0]) {
    ORDZ.push(WAYS.length);
    WAYS.push({ q: new THREE.Quaternion().setFromEuler(new THREE.Euler(sx * x, 0, sr * r, 'YXZ')), cost: r * 0.75 + x * 0.5 });
  }
  for (let i = 1; i < NWAYS; i++) ORDZ.push(i);
  /* the joints k.. of one finger, and nothing hanging on them, brought up to date */
  function chainMatrices(J, k) {
    for (let j = k; j < 3; j++) {
      const n = J[j];
      if (!n) continue;
      n.matrix.compose(n.position, n.quaternion, n.scale);
      n.matrixWorld.multiplyMatrices(n.parent.matrixWorld, n.matrix);
    }
  }
  /* world sphere of one finger proxy */
  function fball(J, c) {
    const e = J[c.j].matrixWorld.elements;
    fballs[0] = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12];
    fballs[1] = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13];
    fballs[2] = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
    fballs[3] = c.r * Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
  }
  /* set joints k.. of a finger to closure u (0 = flat hand, 1 = the pose asked for, above 1 = squeezed further) */
  function curlFrom(h, f, k, u, way) {
    const open = POSE[h.side].open, J = JOINT[h.side][f];
    for (let j = k; j < 3; j++) if (J[j]) J[j].quaternion.copy(open[f * 3 + j]).slerp(h.want[f * 3 + j], u);
    if (k === 0 && J[0]) J[0].quaternion.premultiply(way);
    chainMatrices(J, k);
  }
  let work = 0;
  const WORK = 220;
  function fingerFree(h, f, k, u, way) {
    work++;
    curlFrom(h, f, k, u, way);
    const list = CHAIN[h.side][f], lh = h.side === 'L', J = JOINT[h.side][f];
    for (let i = 0; i < list.length; i++) {
      if (list[i].j < k) continue;
      fball(J, list[i]);
      if (blocked(fballs[0], fballs[1], fballs[2], fballs[3], lh, TOL)) return false;
    }
    return true;
  }
  const TRY = [0.72, 0.45, 0.2, 0, -0.3];
  const tried = [0, 0, 0];
  /* close one finger along one way; how far it had to stay from the pose asked for (1e9: it cannot be kept clear) */
  function closeAlong(h, f, top, way) {
    let floor = 0, short = 0;
    for (let k = 0; k < 3; k++) {
      let u = top;
      if (!fingerFree(h, f, k, u, way)) {
        let lo = null, hi = top;
        for (const s of TRY) { const c = s < 0 ? s : s * top; if (c >= hi) continue; if (fingerFree(h, f, k, c, way)) { lo = c; break; } hi = c; }
        if (lo === null) { if (k === 0) return 1e9; u = floor; short += 2; }
        else { for (let i = 0; i < 4; i++) { const mid = (lo + hi) / 2; if (fingerFree(h, f, k, mid, way)) lo = mid; else hi = mid; } u = lo; }
      }
      tried[k] = u;
      curlFrom(h, f, k, u, way);
      short += Math.max(0, 1 - u) * (k ? 0.12 : 0.3);
      floor = u;
    }
    return short;
  }
  /* In play the hands move a little every tick, and last tick's answer is nearly always still right: keep it if it is
     still clear, and close it a touch more where there is room. The long search is only for when it is not. */
  function warmFinger(h, f, top) {
    const way = WAYS[h.way[f]].q;
    if (!fingerFree2(h, f, way)) return false;
    let most = 0;
    for (let k = 0; k < 3; k++) {
      const i = f * 3 + k;
      if (h.solved[i] > top) h.solved[i] = top;
      most = Math.max(most, top - h.solved[i]);
    }
    if (most > 0.001) {
      for (let k = 0; k < 3; k++) {
        const i = f * 3 + k, was = h.solved[i];
        if (was >= top) continue;
        h.solved[i] = Math.min(top, was + 0.09);
        if (!fingerFree2(h, f, way)) h.solved[i] = was;
      }
    }
    return true;
  }
  function fingerFree2(h, f, way) {
    const open = POSE[h.side].open, J = JOINT[h.side][f];
    for (let j = 0; j < 3; j++) if (J[j]) J[j].quaternion.copy(open[f * 3 + j]).slerp(h.want[f * 3 + j], h.solved[f * 3 + j]);
    if (!J[0]) return true;
    J[0].quaternion.premultiply(way);
    chainMatrices(J, 0);
    const list = CHAIN[h.side][f], lh = h.side === 'L';
    for (let i = 0; i < list.length; i++) {
      fball(J, list[i]);
      if (blocked(fballs[0], fballs[1], fballs[2], fballs[3], lh, TOL)) return false;
    }
    return true;
  }
  let waysTried = NWAYS;                         /* in play only the nearer ways round are searched: a frame has a budget */
  /* C11-03: the way round that is remembered stays until it is blocked or another one is CLEARLY better (no flicking
     between two near-equal answers). C11-11: at rest a digit that ends up touching nothing is a poor answer: a way that
     lays it on the gun (or on the other hand) wins, and when nothing is in reach it curls in toward the palm. */
  const MARGIN = 0.15, NOTOUCH = 1.2, NEAR = 0.006;
  let searches = 0, reachOn = false, top2 = 0;
  /* is the end of this finger, as it stands, resting on something (the two outer segments within NEAR of a surface) */
  function touching(h, f) {
    const list = CHAIN[h.side][f], lh = h.side === 'L', J = JOINT[h.side][f];
    for (let i = 0; i < list.length; i++) {
      if (list[i].j < 1) continue;
      fball(J, list[i]);
      if (blocked(fballs[0], fballs[1], fballs[2], fballs[3] + NEAR, lh, 0)) return true;
    }
    return false;
  }
  function solveFinger(h, f, top) {
    let best = 1e9, won = 0, kept = false, reached = 0;
    const last = h.way[f];
    searches++;
    const roll = reachOn && f === 2, count = roll ? waysTried + ORDZ.length - NWAYS : waysTried;
    for (let i = -1; i < count; i++) {
      const n = i < 0 ? last : roll ? ORDZ[i] : i;         /* what worked last time first: no needless flicking about */
      if (i >= 0 && n === last) continue;
      const way = WAYS[n], edge = kept ? MARGIN : 0;
      if (way.cost * 0.9 >= best - edge) { if (i < 0 || roll) continue; break; }
      if (i >= 0 && frameLimit > 0 && work > (best < 1e9 ? WORK : WORK * 2)) break;
      let short = closeAlong(h, f, top, way.q), far = 0;
      if (short < 1e9) {
        short += way.cost * 0.9;
        if (reachOn && !touching(h, f)) {
          /* nothing under it as posed: close further, but only if that ends ON something (never a hook in the air) */
          const s2 = top2 > top + 0.05 ? closeAlong(h, f, top2, way.q) : 1e9;
          if (s2 < 1e9 && touching(h, f)) { short = s2 + way.cost * 0.9 + 0.1; far = top2; }
          else { closeAlong(h, f, top, way.q); short += NOTOUCH; }
        }
      }
      if (short < best - edge) { best = short; won = n; kept = i < 0; reached = far; h.solved[f * 3] = tried[0]; h.solved[f * 3 + 1] = tried[1]; h.solved[f * 3 + 2] = tried[2]; }
      if (best < 0.25) break;
    }
    h.way[f] = won;
    if (reachOn) { h.over[f] = reached; if (best >= NOTOUCH) h.none |= 1 << f; }      /* nothing in reach: do not look again until it is set down afresh */
    if (best < 1e9) return true;
    h.way[f] = 0; h.solved[f * 3] = h.solved[f * 3 + 1] = h.solved[f * 3 + 2] = 0.2;
    return false;
  }

  /* ---------- C11-03: what is DRAWN never teleports ----------
     The fingertip (relative to its palm) moves at most TIP_SPEED: the joints go from what was shown last frame toward the
     shape asked for, and stop short when the tip would travel further than that. */
  const TIP_SPEED = 0.69, TIP = V3(), tipA = V3(), tipB = V3();
  /* the fingertip in the hand's own space, from the joint turns as they stand */
  function tipOf(J, out) {
    out.set(0, 0, -0.024);
    for (let j = 2; j >= 0; j--) if (J[j]) out.applyQuaternion(J[j].quaternion).add(J[j].position);
    return out;
  }
  /* the joints hold the shape wanted: bring them back to within one frame's travel of the shape shown. Returns the share taken (1 = all) */
  const lq = [Qn(), Qn(), Qn()];
  function limitFinger(h, f, dt) {
    const J = JOINT[h.side][f], sh = h.shown;
    if (!J[0] || !(dt > 0) || !h.has) return 1;
    const d = tipOf(J, tipA).distanceTo(h.tipAt[f]), lim = TIP_SPEED * Math.min(dt, 0.034);
    if (d <= lim) return 1;
    for (let j = 0; j < 3; j++) if (J[j]) lq[j].copy(J[j].quaternion);
    let k = lim / d;
    for (let go = 0; go < 4; go++) {
      for (let j = 0; j < 3; j++) if (J[j]) J[j].quaternion.copy(sh[f * 3 + j]).slerp(lq[j], k);
      const d2 = tipOf(J, tipB).distanceTo(h.tipAt[f]);
      if (d2 <= lim * 1.04 || go === 3) break;
      k *= Math.max(0.3, lim / d2 * 0.96);
    }
    return k;
  }
  /* remember what is on screen */
  function keepShown(h) {
    const S = h.side;
    for (let f = 0; f < 3; f++) {
      const J = JOINT[S][f];
      for (let j = 0; j < 3; j++) { const i = f * 3 + j; if (!h.shown[i]) h.shown[i] = Qn(); if (J[j]) h.shown[i].copy(J[j].quaternion); }
      if (J[0]) tipOf(J, h.tipAt[f]);
    }
    h.has = true;
  }

  const invGun = new THREE.Matrix4(), rel = V3(), relQ = Qn(), keyNow = new Float64Array(10);
  /* has anything the answer depends on changed? (everything is measured in gun space, where a resting hand never moves) */
  function changedSince(h, partsKey) {
    rel.copy(h.p).applyMatrix4(invGun.copy(gun.matrixWorld).invert());
    relQ.copy(gun.quaternion).invert().multiply(h.q);
    let w = 0;
    for (let i = 0; i < h.want.length; i++) { const q = h.want[i]; w += q.x * (i + 1.3) + q.y * (i * 0.7 + 2.1) + q.z * (3.3 - i * 0.2) + q.w * 0.9; }
    const k = h.key, now = keyNow;
    now[0] = rel.x; now[1] = rel.y; now[2] = rel.z; now[3] = relQ.x; now[4] = relQ.y; now[5] = relQ.z; now[6] = relQ.w; now[7] = w; now[8] = partsKey; now[9] = h.snug ? 1 : 0;
    /* 0 = nothing, 1 = only the gun's parts moved (a slide, a trigger), 2 = the hand itself did */
    let what = h.valid ? 0 : 2;
    if (!what) for (let i = 0; i < now.length; i++) if (Math.abs(k[i] - now[i]) > (i < 3 ? 0.0006 : i < 7 ? 0.003 : 0.004)) { what = Math.max(what, i === 8 ? 1 : 2); }
    if (what) for (let i = 0; i < now.length; i++) k[i] = now[i];
    h.valid = true;
    return what;
  }

  const oldTurn = Qn(), oldCurl = [0, 0, 0];
  /* one frame of one finger toward its answer, from oldTurn / oldCurl. mode 0: turn and close together; 1: turn only;
     2: open only; 3: stay as it is. The state only goes as far as the picture did. */
  function fingerStep(h, f, mode, dt) {
    const S = h.side, J = JOINT[S][f], open = POSE[S].open, way = WAYS[h.way[f]].q, T = h.turn[f];
    T.copy(oldTurn);
    if (mode >= 2) {                         /* exactly what was shown, or that opened a little toward the flat hand */
      for (let j = 0; j < 3; j++) {
        const i = f * 3 + j;
        h.curl[i] = oldCurl[j];
        if (!J[j]) continue;
        J[j].quaternion.copy(h.shown[i]);
        if (mode === 2) { h.curl[i] = Math.max(0, oldCurl[j] - 9 * dt); J[j].quaternion.slerp(j ? open[i] : q4.copy(open[i]).premultiply(T), Math.min(1, 9 * dt)); }
      }
      limitFinger(h, f, dt);
      return;
    }
    if (mode < 2) T.slerp(way, follow(24, dt));
    for (let j = 0; j < 3; j++) {
      const i = f * 3 + j, u = h.solved[i];
      let c = oldCurl[j];
      if (mode === 0) c = u < c ? u : c + (u - c) * follow(18, dt);
      else if (mode === 2) c = Math.max(-0.3, c - 9 * dt);
      h.curl[i] = c;
      /* a hand at rest is never quite still: the grip breathes (a shade looser now and then) */
      const live = (0.5 + 0.5 * Math.sin(clock * (1.9 + f * 0.37) + f * 2.1 + h.sx)) * 0.028 * (j ? 1 : 0.6);
      if (J[j]) J[j].quaternion.copy(open[i]).slerp(h.want[i], c - live);
    }
    J[0].quaternion.premultiply(T);
    const k = limitFinger(h, f, dt);
    if (k < 1) {
      T.copy(fromQ.copy(oldTurn).slerp(T, k));
      for (let j = 0; j < 3; j++) { const i = f * 3 + j; h.curl[i] = oldCurl[j] + (h.curl[i] - oldCurl[j]) * k; }
    }
  }
  /* The wrist waits for the fingers. A finger moves only so fast (limitFinger): while one of them is still in the way of
     the metal, the palm follows its wish at a third of the way a frame (in gun space) and picks up again once they are clear. */
  function holdBack(h, dt) {
    if (!h.rp) { h.rp = V3(); h.rq = Qn(); h.lag = 1; h.jam = false; h.gunWas = null; }
    rel.copy(h.p).applyMatrix4(invGun.copy(gun.matrixWorld).invert());
    relQ.copy(gun.quaternion).invert().multiply(h.q);
    if (dt > 0 && h.has && h.gunWas === gun && !h.fist && !h.aloft && !h.fresh) {
      h.lag = h.jam ? 0.3 : Math.min(1, h.lag + 7 * dt);
      if (h.lag < 0.999) {
        const a = 1 - Math.pow(1 - h.lag, dt * 60);
        rel.copy(h.rp.lerp(rel, a)); relQ.copy(h.rq.slerp(relQ, a));
        h.p.copy(rel).applyMatrix4(gun.matrixWorld);
        h.q.copy(gun.quaternion).multiply(relQ);
      }
    } else h.lag = 1;
    h.rp.copy(rel); h.rq.copy(relQ); h.gunWas = gun; h.jam = false;
  }
  /* C11-11: what a hand at rest on each gun settled on (found once, at load or the first time it rests; a swap starts from it) */
  const restMem = {};
  const memOf = (h) => { const k = (twin ? 'T' : heldIndex) + h.side; return restMem[k] || (restMem[k] = { ok: false, alt: 0, way: [0, 0, 0], over: [0, 0, 0], solved: [1, 1, 1, 1, 1, 1, 1, 1, 1] }); };
  const grasp = (n) => n === 'grip' || n === 'trigger' || n === 'hold' || n === 'pinch' || n.indexOf('fit:') === 0;
  /* put the arm on the hand's wish, then make the hand fit the gun; carried(h) rides along in the hand */
  function fitFist(h, dt, reach) {
    const S = h.side, shut = poseOfName(S, 'fist');
    placeHand(h, reach);
    for (let f = 0; f < 3; f++) {
      h.turn[f].identity();
      for (let j = 0; j < 3; j++) {
        const i = f * 3 + j;
        if (JOINT[S][f][j]) JOINT[S][f][j].quaternion.copy(shut[i]);
        if (!h.want[i]) h.want[i] = Qn();
        h.want[i].copy(shut[i]); h.curl[i] = h.solved[i] = 1;
      }
      limitFinger(h, f, dt * 2);                 /* the fist closes fast (shut before the drive), it does not appear */
    }
    keepShown(h);
    armMatrices(S);
    nPalm = 0;
    for (const q of PALM[S]) if (nPalm < CAP) ball(q, palm, nPalm++ * 4);
    for (let f = 0; f < 3; f++) for (const c of CHAIN[S][f]) if (nPalm < CAP) ball(c.q, palm, nPalm++ * 4);
    h.snug = false;
    solvePalm(h);
    h.push = dt <= 0 || h.res > h.push ? h.res : h.push + (h.res - h.push) * follow(12, dt);
    if (h.push > 0) { h.p.addScaledVector(h.dir, h.push); placeHand(h, reach); armMatrices(S); }
    h.rel = (h.rel || V3()).copy(h.dir).applyQuaternion(q2.copy(gun.quaternion).invert());
    h.valid = false; h.warm = false;
  }
  function fitHand(h, dt, partsKey, reach, carried) {
    const a = VM.arms, S = h.side;
    if (!a) return;
    holdBack(h, dt);
    if (h.fist || h.aloft) leaveTrigger(h);
    if (h.fist) { fitFist(h, dt, reach); return; }
    placeHand(h, reach);
    /* the wish for the fingers, easing over from where they were */
    const A = poseOfName(S, h.pa), B = poseOfName(S, h.pb);
    poseOfName(S, 'open');
    const snap = !h.want.length || dt <= 0;
    wantTrigger(h);
    const ALT = h.thumbAlt ? poseOfName(S, 'grip') : null;
    for (let i = 0; i < 9; i++) {
      q1.copy(A[i]).slerp(B[i], h.k);
      if (ALT && i >= 6) q1.copy(ALT[i]);                  /* C11-11: a support thumb that found nothing to lie on wraps instead of standing up */
      const index = i < 3 && (S === 'R' || twin), dis = h.trigW ? 1 : twin ? TW[S === 'L' ? 1 : 0].disc : discipline;      /* C15: on the trigger, the reach (reachTrigger) has the finger */
      if (index && dis > 0) q1.slerp(poseOfName(S, 'grip')[i], dis);                   /* finger off the trigger */
      if (snap || index) { if (!h.want[i]) h.want[i] = Qn(); h.want[i].copy(q1); } else h.want[i].slerp(q1, follow(20, dt));
    }
    if (h.fk) keyFingers(h);
    /* out in open air (on a ledge) there is nothing to fit against: the fingers are simply as asked */
    if (h.aloft) {
      for (let f = 0; f < 3; f++) {
        const J = JOINT[S][f];
        h.turn[f].identity();
        for (let j = 0; j < 3; j++) { const i = f * 3 + j; h.curl[i] = h.solved[i] = 1; if (J[j]) J[j].quaternion.copy(h.want[i]); }
        limitFinger(h, f, dt);
      }
      keepShown(h);
      h.res = h.push = 0; h.valid = h.warm = h.moved = false;
      return;
    }
    const H = holdOf(S);
    if (H && isHome(h, H)) {
      if (S === 'R' && !twin) elbowRoom(h, reach, dt);
      for (let f = 0; f < 3; f++) {
        const J = JOINT[S][f];
        h.turn[f].identity();
        for (let j = 0; j < 3; j++) { const i = f * 3 + j; h.curl[i] = h.solved[i] = 1; h.want[i].copy(H.Q[i]); if (J[j]) J[j].quaternion.copy(H.Q[i]); }
        if (dt > 0) limitFinger(h, f, dt); else chainMatrices(J, 0);
      }
      h.res = h.push = 0; h.valid = h.warm = h.moved = h.wasRest = false; h.home = true; h.waited = 0;
      if (h.trigW && !(h.drawn && h.drawn.on)) reachStart(h);
      keepShown(h);
      reachTrigger(h, dt);
      if (!h.trigW && h.blendT > 0.35 && (S === 'R' || twin)) planAhead(h, dt);
      return;
    }
    h.home = false;
    if (h.room > 0) { h.room = dt > 0 ? Math.max(0, h.room - dt / 0.12) : 0; placeHand(h, reach); }
    /* (still easing back to where the palm belongs counts as moving: the fingers must be fitted where the hand is) */
    const what = changedSince(h, partsKey + (carried ? 1000 : 0));
    /* C11-11: a hand that has just come to rest on the gun looks once, properly, for where each digit lies (starting from
       what it found there before) */
    const restNow = h.snug && !h.fk && grasp(h.pa) && grasp(h.pb);
    if (restNow && !h.wasRest) {
      const mem = memOf(h);
      if (mem.ok) { for (let f = 0; f < 3; f++) { h.way[f] = mem.way[f]; h.over[f] = mem.over[f]; } for (let i = 0; i < 9; i++) h.solved[i] = mem.solved[i]; h.thumbAlt = mem.alt; }
      h.due = 7; h.none = 0;
    }
    if (!restNow) h.thumbAlt = 0;
    h.wasRest = restNow;
    /* (when only a part of the gun moved, the fingers are checked where they are below, and re-fitted only if caught) */
    let redo = what === 2 || (what === 1 && dt <= 0) || (S === 'L' && !twin && hand.R.moved && h.p.distanceToSquared(hand.R.p) < 0.032) || Math.abs(h.push - h.res) > 0.0006 || h.due > 0 || !!h.pre;
    if (!redo && what === 1 && h.rel) {
      h.dir.copy(h.rel).applyQuaternion(gun.quaternion); heldP.copy(h.p);
      h.p.addScaledVector(h.dir, h.push); placeHand(h, reach); armMatrices(S);
      nPalm = 0;
      for (const q of PALM[S]) if (nPalm < CAP) ball(q, palm, nPalm++ * 4);
      redo = !palmFree(h.dir, 0, S === 'L');
      h.p.copy(heldP); placeHand(h, reach);
    }
    /* this frame's share is gone (a swap, two hands on the move): this hand is fitted on the next one */
    if (redo && h.warm && dt > 0 && h.waited < 2 && late() && shownClear(h, reach)) { redo = false; h.valid = false; h.waited++; } else h.waited = 0;
    h.moved = redo;
    if (redo) {
      armMatrices(S);
      nPalm = 0;
      for (const q of PALM[S]) if (nPalm < CAP) ball(q, palm, nPalm++ * 4);
      if (!(dt > 0 && h.warm && h.tick % 8 && warmPalm(h))) solvePalm(h);
      h.rel = (h.rel || V3()).copy(h.dir).applyQuaternion(q2.copy(gun.quaternion).invert());
    }
    /* move out at once, settle back in gently: never a flash of metal through a glove */
    const s = h.res;
    h.push = dt <= 0 || s > h.push ? s : h.push + (s - h.push) * follow(12, dt);
    h.dir.copy(h.rel || t2.set(h.sx, 0, 0)).applyQuaternion(gun.quaternion);
    if (redo && h.push !== s && !palmFree(h.dir, h.push, S === 'L')) h.push = s;
    h.p.addScaledVector(h.dir, h.push);
    placeHand(h, reach);
    armMatrices(S);
    /* the elbow was re-solved for the new spot, so the forearm has swung: check again and back off the rest of the way */
    if (redo && h.push > 0.004) {
      nPalm = 0;
      for (const q of PALM[S]) if (nPalm < CAP) ball(q, palm, nPalm++ * 4);
      if (!palmFree(h.dir, 0, S === 'L')) {
        const more = clearAlong(h.dir, 0.04, S === 'L');
        h.push += more; h.res += more;
        h.p.addScaledVector(h.dir, more);
        placeHand(h, reach);
        armMatrices(S);
      }
    }
    if (carried) carried(h);
    h.tick = (h.tick || 0) + 1;
    if (dt <= 0) h.warm = false;
    waysTried = frameLimit > 0 ? 17 : NWAYS;
    if (redo) {
      const trig = (S === 'R' || twin) && (h.pa === 'trigger' || h.pb === 'trigger' || h.pa.indexOf('fit:') === 0 || h.pb.indexOf('fit:') === 0);
      const g = (grasp(h.pa) ? 1 - h.k : 0) + (grasp(h.pb) ? h.k : 0);
      /* C11-11: a hand at rest HOLDS: every digit closes until it lies on something (see solveFinger) */
      const rest = restNow && g > 0.99, mem = rest ? memOf(h) : null, ph = S === 'L' ? 2 : 0;
      if (rest && !h.warm && mem.ok) { for (let f = 0; f < 3; f++) { h.way[f] = mem.way[f]; h.over[f] = mem.over[f]; } for (let i = 0; i < 9; i++) h.solved[i] = mem.solved[i]; }
      let whole = true, lost = 0;
      /* a finger with no clear shape at all means the palm is still too close: back off a little and close again */
      for (let go = 0; go < 4; go++) {
        let ok = true;
        if (go > 0) work = 0;                            /* a digit with no clear shape gets a whole search again */
        for (let f = 0; f < 3; f++) {
          const index = f === 0 && trig;
          const top = 1 + g * (index ? 0 : f === 2 ? 0.08 : 0.22);
          reachOn = rest && !index && S === 'L' && !twin && !(h.none & (1 << f));         /* the support hand (a firing grip is the gun's own data) */
          if (!reachOn) h.over[f] = 0;
          else {                                            /* as far as a joint will bend (about 100 degrees), no further */
            let far = 0;
            for (let j = 0; j < 3; j++) far = Math.max(far, POSE[S].open[f * 3 + j].angleTo(h.want[f * 3 + j]));
            top2 = Math.max(top, Math.min(top + (f === 2 ? 0.45 : 0.6), 1.75 / (far + 0.001)));
          }
          h.base[f] = top; h.top[f] = Math.max(top, h.over[f]);
          /* every so often, or whenever the hand is set down, look again for a better way round; the two hands take turns,
             and a frame makes ONE full search unless a finger is actually inside the metal */
          const bit = 1 << f, wanted = !h.warm || (h.due & bit) || !((h.tick + f * 4 + ph) % 12);
          if (dt > 0 && go === 0) {
            if (!wanted) { if (warmFinger(h, f, h.top[f])) continue; }
            else if (searches > 0 && fingerFree2(h, f, WAYS[h.way[f]].q)) { h.due |= bit; whole = false; continue; }
            if (h.warm && late() && fingerFree2(h, f, WAYS[h.way[f]].q)) { h.valid = false; h.due |= bit; whole = false; continue; }
          }
          else if (go > 0 && !(lost & bit) && fingerFree2(h, f, WAYS[h.way[f]].q)) continue;   /* backed off: only what failed */
          h.due &= ~bit;
          if (!solveFinger(h, f, top)) { ok = false; lost |= bit; } else lost &= ~bit;
          /* C13-08: in a reload a digit that only fits bent back flat (the palm is too near to let it close) would be a fist
             again a frame later: it counts as not fitting, and the palm backs off (not on the last try) */
          if (go < 2 && dt > 0 && G.ws.reload && !twin && h.solved[f * 3] < 0.2 && !(lost & bit) && palmClearAt(h, 0.009)) { ok = false; lost |= bit; }
          h.top[f] = Math.max(top, h.over[f]);
          if (f === 2 && reachOn && (h.none & 4) && !h.thumbAlt) { h.thumbAlt = 1; h.none &= ~4; h.due |= 4; whole = false; }
        }
        reachOn = false;
        if (ok || go === 3) break;
        h.res += 0.009; h.push += 0.009;
        h.p.addScaledVector(h.dir, 0.009);
        placeHand(h, reach);
        armMatrices(S);
        if (carried) carried(h);                          /* the piece in the hand goes where the hand goes */
      }
      if (h.pre) for (let i = 0; i < 9; i++) h.solved[i] = Math.min(h.solved[i], 0.1);
      if (rest && whole && h.due === 0) { mem.ok = true; mem.alt = h.thumbAlt; for (let f = 0; f < 3; f++) { mem.way[f] = h.way[f]; mem.over[f] = h.over[f]; } for (let i = 0; i < 9; i++) mem.solved[i] = h.solved[i]; }
    }
    if (redo) h.warm = dt > 0;
    /* C11-03: ease toward the answer, but only through shapes that are themselves clear, and never faster than a
       finger moves. When the straight blend is blocked the finger opens until it is clear, turns, and closes again. */
    const play = dt > 0 && h.has;
    /* (cycle 13 integration: the settle time is counted from the END of the action, not from the last frame a finger happened
       to be caught during it, and it follows a swap, a punch and a look-over as it does a reload) */
    if (G.ws.reload || G.ws.inspect > 0 || G.ws.swap > 0 || G.ws.melee > 0) handledAt = clock;
    else if (G.ws.ads > 0 || G.ws.sinceShot < 0.25) handledAt = -9;
    for (let f = 0; f < 3; f++) {
      const J = JOINT[S][f], open = POSE[S].open, way = WAYS[h.way[f]].q;
      if (!J[0]) continue;
      if (!play) {                                             /* scrubbing, and the first frame: set at once */
        h.turn[f].copy(way); h.stuck[f] = 0;
        for (let j = 0; j < 3; j++) { const i = f * 3 + j; h.curl[i] = h.solved[i]; if (J[j]) J[j].quaternion.copy(open[i]).slerp(h.want[i], h.curl[i]); }
        J[0].quaternion.premultiply(way);
        chainMatrices(J, 0);
        continue;
      }
      /* C16 integration: a hand on the other gun shows its pose as written. The fit knows only the hand's own gun, which is out of
         sight then: a thumb still turning away from that grip stood up to 16 mm in the magazine for 6 ticks */
      if (h.cross) {
        h.turn[f].identity(); h.stuck[f] = 0;
        for (let j = 0; j < 3; j++) { const i = f * 3 + j; h.curl[i] = 1; if (J[j]) J[j].quaternion.copy(h.want[i]); }
        chainMatrices(J, 0);
        continue;
      }
      const turning = h.turn[f].angleTo(way) > 0.02;
      oldTurn.copy(h.turn[f]);
      /* a settled grip that only breathes (opens a shade and closes to where it was fitted) needs no second look */
      let settled = !redo && !what && !turning;
      for (let j = 0; j < 3; j++) { const i = f * 3 + j; if (h.curl[i] === undefined) h.curl[i] = h.solved[i]; oldCurl[j] = h.curl[i]; if (Math.abs(h.curl[i] - h.solved[i]) > 0.004) settled = false; }
      fingerStep(h, f, 0, dt);
      if (settled) { chainMatrices(J, 0); h.stuck[f] = 0; continue; }
      if (chainFree(h, f)) { if (h.stuck[f] > 0) h.stuck[f]--; h.paced[f] = 0; continue; }
      /* cycle 11 integration: in a reload, a look-over, a swap or a punch the hand travels faster than a finger can open, turn and close
         again, and the eased road left fingers 12 to 38 mm inside the metal for up to 40 frames. There, a blocked finger goes straight
         to its answer (as the build before did). At rest, aiming and firing it keeps the eased road above and below. */
      /* (and, after any of those, until the hand has settled on the gun again, unless a shot or the sights come first) */
      if (G.ws.reload || G.ws.inspect > 0 || G.ws.swap > 0 || G.ws.melee > 0 || clock - handledAt < 1.1) {
        h.stuck[f] = 0;
        snapFinger(h, f);
        /* C13-01: the answer itself is stale: a new one, now; and when there is no clear shape at all, the palm backs off */
        for (let go = 0; go < 4 && !chainFree(h, f); go++) {
          if (go && !twin) { h.p.addScaledVector(h.dir, 0.008); h.push += 0.008; h.res += 0.008; placeHand(h, reach); armMatrices(S); if (carried) carried(h); }
          refit(h, f); snapFinger(h, f);
        }
        if (!twin && (G.ws.reload || (clock - handledAt < 0.3 && !(G.ws.swap > 0 || G.ws.melee > 0 || G.ws.inspect > 0)))) paceFinger(h, f, dt, reach, carried);      /* C13-08: and no faster than the eye can follow, when there is a clear way */
        continue;
      }
      h.jam = true;                                            /* (the wrist waits for the fingers: see holdBack) */
      /* blocked on the way. Is the answer itself still good where the hand is now? */
      for (let j = 0; j < 3; j++) if (J[j]) { lq[j].copy(J[j].quaternion); J[j].quaternion.copy(open[f * 3 + j]).slerp(h.want[f * 3 + j], h.solved[f * 3 + j]); }
      J[0].quaternion.premultiply(way);
      if (!chainFree(h, f)) {
        refit(h, f);
        fingerStep(h, f, 0, dt);                               /* toward the new answer, at a finger's speed */
        chainMatrices(J, 0); h.stuck[f] = 0;
        continue;
      }
      let free = false;
      if (h.stuck[f] < 5) {
        if (turning) { fingerStep(h, f, 1, dt); free = chainFree(h, f); }
        if (!free) { fingerStep(h, f, 2, dt); free = chainFree(h, f); }
      }
      if (free) h.stuck[f]++;
      else { fingerStep(h, f, 0, dt); h.stuck[f] = 8; }        /* no clear road: straight there, still at a finger's speed */
      chainMatrices(J, 0);
    }
    if (h.trigW && !(h.drawn && h.drawn.on)) reachStart(h);
    keepShown(h);
    reachTrigger(h, dt);
    if (!h.trigW && h.snug && !h.fk && h.blendT > 0.35 && (S === 'R' || twin)) planAhead(h, dt);
  }
  /* a finger put straight onto its answer, and a new answer found for it on the spot */
  function snapFinger(h, f) {
    const J = JOINT[h.side][f], open = POSE[h.side].open, way = WAYS[h.way[f]].q;
    h.turn[f].copy(way);
    for (let j = 0; j < 3; j++) { const i = f * 3 + j; h.curl[i] = h.solved[i]; if (J[j]) J[j].quaternion.copy(open[i]).slerp(h.want[i], h.curl[i]); }
    J[0].quaternion.premultiply(way); chainMatrices(J, 0);
  }
  function refit(h, f) {
    const top = h.base[f] || 1;
    work = 0; waysTried = NWAYS;
    solveFinger(h, f, top); h.over[f] = 0; h.top[f] = top; if (h.wasRest) h.due |= 1 << f;
  }
  /* C13-08: the joints hold a clear answer that is a long way from what is on screen (a flat hand to a fist in one frame).
     Show a clear shape at most RL_STEP of fingertip travel from the last one instead: toward the answer, or by way of an
     open or a closed finger. Where none of those is clear, or it has taken too long, the answer is shown at once. */
  const RL_STEP = 2.2, goalQ = [Qn(), Qn(), Qn()], stepQ = [Qn(), Qn(), Qn()], bestQ = [Qn(), Qn(), Qn()], tipG = V3();
  function paceFinger(h, f, dt, reach, carried) {
    const moved = () => { placeHand(h, reach); armMatrices(h.side); if (carried) carried(h); };
    const J = JOINT[h.side][f], lim = RL_STEP * Math.min(dt, 0.034);
    const far = tipOf(J, tipG).distanceTo(h.tipAt[f]);
    if ((far <= lim && chainFree(h, f)) || (h.paced[f] = (h.paced[f] || 0) + 1) > 14) { h.paced[f] = 0; return; }
    const open = POSE[h.side].open, shut = poseOfName(h.side, 'fist');
    for (let j = 0; j < 3; j++) if (J[j]) goalQ[j].copy(J[j].quaternion);
    /* C13-08: tried where the hand is; then with the palm drawn back a little (the whole hand moves with the arm, so the
       finger does not have to jump); then a longer step */
    let best = 1e9, out = 0;
    for (let n = 0; n < 5 && best >= 1e9; n++) {
      const back = n === 1 ? 0.012 : n === 2 ? 0.03 : 0, most = n < 3 ? lim : n < 4 ? lim * 1.9 : lim * 2.7;
      if (n === 1 || n === 2) {
        if (!palmClearAt(h, back - out)) continue;                     /* not that way: the palm would go into something */
        const was = out;
        h.p.addScaledVector(h.dir, back - out); out = back; moved();
        let fine = true;                                                /* the digits already drawn move with it: still clear? */
        for (let g = 0; fine && g < f; g++) if (JOINT[h.side][g][0]) fine = chainFree(h, g);
        if (!fine) { h.p.addScaledVector(h.dir, was - out); out = was; moved(); continue; }
      }
      if (n === 3 && out) { h.p.addScaledVector(h.dir, -out); out = 0; moved(); }
      for (let way = 0; way < 9; way++) {
        for (let j = 0; j < 3; j++) if (J[j]) {
          if (way === 0) stepQ[j].copy(goalQ[j]);
          else if (way === 1) { stepQ[j].copy(open[f * 3 + j]); if (!j) stepQ[j].premultiply(h.turn[f]); }
          else if (way === 2) stepQ[j].copy(shut[f * 3 + j]);
          else if (way === 4) stepQ[j].copy(h.shown[f * 3 + j]);           /* or wait a frame: the hand is moving on */
          else {
            stepQ[j].copy(open[f * 3 + j]).slerp(shut[f * 3 + j], 0.5);
            if (!j && way > 4) stepQ[j].premultiply(WAYS[way + 4].q);    /* held off to a side, clear of what is in the way */
          }
          J[j].quaternion.copy(stepQ[j]);
        }
        const d = tipOf(J, tipB).distanceTo(h.tipAt[f]);
        let k = d > most ? most / d : 1, ok = false;
        for (let go = 0; go < 3; go++) {
          for (let j = 0; j < 3; j++) if (J[j]) J[j].quaternion.copy(h.shown[f * 3 + j]).slerp(stepQ[j], k);
          if (tipOf(J, tipB).distanceTo(h.tipAt[f]) <= most * 1.05) { ok = true; break; }
          k *= 0.75;
        }
        if (!ok || !chainFree(h, f)) continue;
        const left = tipOf(J, tipB).distanceTo(tipG);
        if (left < best) { best = left; for (let j = 0; j < 3; j++) if (J[j]) bestQ[j].copy(J[j].quaternion); }
        if (way === 0) break;
      }
    }
    if (out) { if (best < 1e9) h.push += out; else { h.p.addScaledVector(h.dir, -out); moved(); } }
    for (let j = 0; j < 3; j++) if (J[j]) J[j].quaternion.copy(best < 1e9 ? bestQ[j] : goalQ[j]);
    chainMatrices(J, 0);
    if (best < 1e9) for (let j = 0; j < 3; j++) h.curl[f * 3 + j] = h.solved[f * 3 + j] - 0.012;   /* not there yet: keep looking at it */
    else h.paced[f] = 0;
  }
  /* would the palm still be clear `more` further out along the hand's way */
  function palmClearAt(h, more) {
    nPalm = 0;
    for (const q of PALM[h.side]) if (nPalm < CAP) ball(q, palm, nPalm++ * 4);
    return palmFree(h.dir, more, h.side === 'L');
  }
  /* C13-01: is the hand as it was last drawn (its fingers, at its old push) clear where the wish is now? */
  const shownP = V3();
  function shownClear(h, reach) {
    const S = h.side, lh = S === 'L';
    if (!h.rel || !h.has) return false;
    shownP.copy(h.p);
    h.p.addScaledVector(h.dir.copy(h.rel).applyQuaternion(gun.quaternion), h.push);
    placeHand(h, reach); armMatrices(S);
    nPalm = 0;
    for (const q of PALM[S]) if (nPalm < CAP) ball(q, palm, nPalm++ * 4);
    let ok = palmFree(h.dir, 0, lh);
    for (let f = 0; ok && f < 3; f++) if (JOINT[S][f][0]) ok = chainFree(h, f);
    h.p.copy(shownP);
    return ok;
  }
  /* is one finger, as it stands, clear of the gun and the other hand */
  function chainFree(h, f) {
    const list = CHAIN[h.side][f], lh = h.side === 'L', J = JOINT[h.side][f];
    chainMatrices(J, 0);
    for (let i = 0; i < list.length; i++) {
      fball(J, list[i]);
      if (blocked(fballs[0], fballs[1], fballs[2], fballs[3], lh, TOL + 0.0008)) return false;
    }
    return true;
  }
  let discipline = 1, onTrig = 0, turnT = 0, aimW = 0;

  /* ---------- C15: the finger on the trigger ----------
     The solver above lays the firing index along the frame, always. When it is wanted on the trigger this puts it there: the
     middle of its last segment on the FRONT FACE of the gun's own trigger blade, where that blade is drawn now, so the
     finger rides it back as it is pulled. The finger bends in one plane; the plane is tipped at the knuckle to hold the
     point, the bend is found on the distance, and the knuckle's turn is what is left: exact, and a few microseconds.
     How high on the blade, which part of the pad and how the bend is shared between the two outer joints is chosen once per
     gun and hand, by what stays clearest of the guard. No numbers per gun. */
  const TR = {}, trigP = V3(), trigN = V3(), trigC = V3(), trigK = V3(), trigInv = new THREE.Matrix4(), trigA = [0, 0, 0, 0], trigQ = [Qn(), Qn(), Qn()], trigE = new THREE.Euler();
  const PAD = 0.0072;                                 /* from the bone's line to the blade: the drawn finger's own half thickness there */
  /* the finger's angles that put the point `al` along its last segment onto trigC (camera space): pitch, then three bends */
  function trigAngles(h, al, ga) {
    const S = h.side, J = JOINT[S][0], s = VM.arms.parts['hand' + S].node.scale.x;
    const L0 = -J[1].position.z, L1 = -J[2].position.z, L2 = L1 * 0.885 * al;                                          /* (the arms' own bone lengths; the last from its neighbour) */
    trigK.copy(trigC).sub(h.p).applyQuaternion(q4.copy(h.q).invert()).multiplyScalar(1 / s).sub(J[0].position);
    const u = Math.hypot(trigK.y, trigK.z), side = -h.sx * trigK.x, D = Math.hypot(u, side);
    let lo = 0, hi = 2.1, b = 0, px = 0, py = 0;
    for (let i = 0; i < 16; i++) {
      b = (lo + hi) / 2;
      const c = b * (1 + ga);
      px = L0 + L1 * Math.cos(b) + L2 * Math.cos(c); py = L1 * Math.sin(b) + L2 * Math.sin(c);
      if (px * px + py * py > D * D) lo = b; else hi = b;
    }
    trigA[0] = Math.atan2(trigK.y, -trigK.z); trigA[1] = Math.atan2(side, u) - Math.atan2(py, px); trigA[2] = b; trigA[3] = b * ga;
    return Math.abs(Math.hypot(px, py) - D) * s;                      /* what is missing (m) */
  }
  function trigTurns(h) {
    trigQ[0].setFromEuler(trigE.set(trigA[0], h.sx * trigA[1], 0, 'XYZ'));
    trigQ[1].setFromEuler(trigE.set(0, h.sx * trigA[2], 0, 'XYZ'));
    trigQ[2].setFromEuler(trigE.set(0, h.sx * trigA[3], 0, 'XYZ'));
  }
  /* the point the bone's line has to pass: off the front of the blade at height z.y. A finger that comes in at a slant (z.le,
     radians) lies on the blade's near edge, so the point moves out to that edge and round it */
  const trigR = V3();
  function trigSpot(body, z, sx) {
    const b = body.b, half = (b[3] - b[0]) / 2;
    trigN.set(0, 0, -1).applyQuaternion(gun.quaternion);
    trigR.set(sx, 0, 0).applyQuaternion(gun.quaternion);
    trigC.set((b[0] + b[3]) / 2 + sx * half * Math.min(0.8, z.le * 2), z.y, z.z).applyMatrix4(body.node.matrixWorld)
      .addScaledVector(trigN, PAD * Math.cos(z.le)).addScaledVector(trigR, PAD * Math.sin(z.le));
  }
  const trio = new Float32Array(64), WAYSIN = [], SPOT = { y: 0, z: 0, le: 0 };
  for (const f of [0.54, 0.42, 0.66, 0.3, 0.78]) for (const al of [0.73, 0.66, 0.8, 0.58, 0.88, 0.5]) for (const ga of [0.06, -0.06, 0.2, 0.4]) for (const le of [0, 0.3, 0.6, 0.85]) WAYSIN.push([f, al, ga, Math.abs(al - 0.7) * 0.5 + Math.abs(f - 0.5) * 0.5 + Math.abs(ga - 0.06) * 0.3 + le * 0.2, le]);
  WAYSIN.sort((a, b) => a[3] - b[3]);
  /* goes on with a plan for at most `ms` (the likely ways first); plan.at counts what has been tried */
  function trigPlan(h, plan, ms) {
    const J = JOINT[h.side][0], list = CHAIN[h.side][0], body = plan.body, b = body.b, until = performance.now() + ms;
    let nTrio = 0;
    for (const c of CHAIN[h.side][1]) if (nTrio < 16) ball(c.q, trio, nTrio++ * 4);
    while (plan.at < WAYSIN.length) {
      const [f, al, ga, prior, le] = WAYSIN[plan.at++], y = b[1] + (b[4] - b[1]) * f;
      let z = plan.face[f];
      if (z === undefined) z = plan.face[f] = C.front(body, y);
      if (z === null) continue;
      SPOT.y = y; SPOT.z = z; SPOT.le = le; trigSpot(body, SPOT, h.sx);
      const miss = trigAngles(h, al, ga);
      let cost = prior + miss * 900 + Math.max(0, -trigA[1] - 0.25) * 2 + Math.max(0, trigA[2] - 1.5) * 2 + Math.max(0, Math.abs(trigA[0]) - 0.35) * 3;
      if (cost < plan.cost) {
        trigTurns(h);
        for (let j = 0; j < 3; j++) J[j].quaternion.copy(trigQ[j]);
        chainMatrices(J, 0);
        const e = J[2].matrixWorld.elements;
        cost += Math.abs(e[8] * trigN.x + e[9] * trigN.y + e[10] * trigN.z) / Math.hypot(e[8], e[9], e[10]) * 0.6;        /* square across the blade */
        /* the end of the finger is to be AT the blade, not hooked round it and past */
        tipA.setFromMatrixPosition(J[2].matrixWorld); tipB.setFromMatrixPosition(J[1].matrixWorld);
        cost += Math.max(0, C.near(shapeNow, tipA.x + (tipA.x - tipB.x) * 0.79, tipA.y + (tipA.y - tipB.y) * 0.79, tipA.z + (tipA.z - tipB.z) * 0.79, true, 0.03) - 0.0065) * 900;
        let deep = 0, rub = 0;                              /* rub: into the finger beside it */
        for (let n = list.length - 1; n >= 0 && cost < plan.cost; n--) {
          fball(J, list[n]);
          const r = fballs[3], d = r - Math.min(C.near(shapeNow, fballs[0], fballs[1], fballs[2], true, r), C.near(shapeNow, fballs[0], fballs[1], fballs[2], false, r));
          for (let i = 0; i < nTrio * 4; i += 4) rub = Math.max(rub, r + trio[i + 3] - Math.hypot(fballs[0] - trio[i], fballs[1] - trio[i + 1], fballs[2] - trio[i + 2]) - 0.0045);
          cost += Math.max(0, d - 0.002) * 500 + Math.max(0, d - 0.0032) * 2500;
          deep = Math.max(deep, d);
        }
        cost += rub * 500;
        if (cost < plan.cost) { plan.cost = cost; plan.z = { y, z, f, le }; plan.al = al; plan.ga = ga; plan.miss = miss; plan.deep = deep; plan.A = trigA.slice(); plan.ok = miss < 0.005 && deep < 0.007; }
      }
      if (plan.z && performance.now() > until) break;
    }
  }
  /* which blade: the one being pulled, then the one the next shot needs */
  const trigName = (m) => (m.parts.trigger2 && (cyc < 0.16 ? lastBarrel : G.ws.barrel) ? 'trigger2' : 'trigger');
  function planFor(h, m, name, ms) {
    if (!m || !m.parts[name] || !shapeNow || !JOINT[h.side][0][2] || C.pending()) return null;
    const id = (twin ? 'T' : heldIndex) + h.side + name;
    let p = TR[id];
    if (!p) {
      const body = shapeNow.find((q) => q.name === name);
      if (!body) return null;
      p = TR[id] = { body, at: 0, cost: 1e9, face: {}, z: null, ok: false };
      const H = HOLDS[(twin ? 'T' : heldIndex) + h.side], t = H && H.trig && H.trig[name];        /* C20: measured with the hold */
      if (t) { p.z = { y: t[0], z: t[1], le: t[2], f: 0 }; p.al = t[3]; p.ga = t[4]; p.path = t[5]; p.at = WAYSIN.length; p.cost = 0; p.miss = p.deep = 0; p.ok = true; }
    }
    if (ms > 0 && p.at < WAYSIN.length) trigPlan(h, p, ms);
    return p;
  }
  /* a hand at rest works out its reach before it is needed (at load: all of it; in play a little a frame) */
  function planAhead(h, dt) {
    if (h.drawn && h.drawn.on) return;
    const m = twin ? TW[h.side === 'L' ? 1 : 0].m : VM.models[heldIndex], id = (twin ? 'T' : heldIndex) + h.side;
    for (const n of ['trigger', 'trigger2']) {
      if (!m || !m.parts[n] || (TR[id + n] && TR[id + n].at >= WAYSIN.length)) continue;
      const J = JOINT[h.side][0];
      for (let j = 0; j < 3; j++) lq[j].copy(J[j].quaternion);
      const p = planFor(h, m, n, dt > 0 ? 0.12 : 1e3);
      for (let j = 0; j < 3; j++) J[j].quaternion.copy(lq[j]);
      chainMatrices(J, 0);
      if (p && p.z && p.at >= WAYSIN.length) pickRoad(h, p);
      if (dt > 0) return;
    }
  }
  /* how far the index of this hand is to be on its trigger (0..1), and the plan for it */
  function wantTrigger(h) {
    h.trigW = 0; h.plan = null;
    if (h.fist || h.aloft || !(h.side === 'R' || twin)) return;
    const w = 1 - (twin ? TW[h.side === 'L' ? 1 : 0].disc : discipline), m = twin ? TW[h.side === 'L' ? 1 : 0].m : VM.models[heldIndex];
    if (!(w > 0) || h.free > 0.3) return;
    h.plan = planFor(h, m, trigName(m), 0);
    if (h.plan && !h.plan.z) planFor(h, m, trigName(m), 0.01);          /* wanted before it was ready: the first way that serves */
    if (h.plan && h.plan.ok) h.trigW = w; else h.plan = null;
  }
  /* The solver's own index (h.shown) goes on living along the frame underneath; what is DRAWN is kept here (h.drawn), and
     moves no faster than a quick finger does. */
  const TRIG_SPEED = 1.4;
  /* the way in: lq (the finger along the frame) goes w of the way to trigQ, by one of five roads: knuckle first, bend first,
     or together, the last two with the finger lifted away from the gun on its way */
  const ROADS = [[1, 2.2, 0], [2.2, 0.6, 0], [1, 1, 0.45], [2, 0.6, 0.45], [1.6, 0.8, 0.8]];
  function trigWay(h, w, road) {
    const R = ROADS[road], bow = R[2] * Math.sin(Math.PI * w);
    for (let j = 0; j < 3; j++) lq[j].slerp(trigQ[j], Math.pow(w, R[j ? 1 : 0]));
    if (bow > 0.001) lq[0].multiply(q4.setFromEuler(trigE.set(0, -h.sx * bow, 0, 'XYZ')));
  }
  /* which road stays clearest of the gun (once, when the plan is made; the joints hold the finger along the frame) */
  const restQ = [Qn(), Qn(), Qn()];
  function pickRoad(h, plan) {
    const J = JOINT[h.side][0];
    let best = 1e9;
    for (let j = 0; j < 3; j++) restQ[j].copy(J[j].quaternion);
    trigSpot(plan.body, plan.z, h.sx); trigAngles(h, plan.al, plan.ga); trigTurns(h);
    plan.path = 0;
    for (let n = 0; n < ROADS.length; n++) {
      let bad = n * 0.0004;
      for (let w = 0.12; w < 0.95 && bad < best; w += 0.12) {
        for (let j = 0; j < 3; j++) lq[j].copy(restQ[j]);
        trigWay(h, w, n);
        for (let j = 0; j < 3; j++) J[j].quaternion.copy(lq[j]);
        chainMatrices(J, 0);
        for (const c of CHAIN[h.side][0]) {
          fball(J, c);
          const r = fballs[3];
          bad += Math.max(0, r - 0.0032 - Math.min(C.near(shapeNow, fballs[0], fballs[1], fballs[2], true, r), C.near(shapeNow, fballs[0], fballs[1], fballs[2], false, r)));
        }
      }
      if (bad < best) { best = bad; plan.path = n; }
    }
    plan.rough = best;
    for (let j = 0; j < 3; j++) J[j].quaternion.copy(restQ[j]);
    chainMatrices(J, 0);
  }
  function reachStart(h) {                              /* from what was on screen a frame ago */
    const D = h.drawn || (h.drawn = { q: [Qn(), Qn(), Qn()], tip: V3(), on: false }), J = JOINT[h.side][0];
    for (let j = 0; j < 3; j++) D.q[j].copy(h.has && h.shown[j] ? h.shown[j] : J[j].quaternion);
    if (h.has) D.tip.copy(h.tipAt[0]); else tipOf(J, D.tip);
    D.on = true; D.w = 0; D.out = 0; D.plan = null;
  }
  function reachTrigger(h, dt) {
    const J = JOINT[h.side][0], D = h.drawn, play = dt > 0;
    if (!D || !D.on) return;
    for (let j = 0; j < 3; j++) lq[j].copy(J[j].quaternion);
    if (h.trigW) {
      trigSpot(h.plan.body, h.plan.z, h.sx);
      trigAngles(h, h.plan.al, h.plan.ga);
      trigTurns(h);
      /* from one blade to the other it comes out round the first (it cannot pass through it) */
      if (D.plan && D.plan !== h.plan && D.w > 0.5) D.out = D.w;
      if (D.out > 0) { D.out -= dt / 0.05; D.w = Math.max(0, D.out); if (D.out > 0) { trigSpot(D.plan.body, D.plan.z, h.sx); trigAngles(h, D.plan.al, D.plan.ga); trigTurns(h); } }
      else { D.plan = h.plan; D.w = play ? Math.min(h.trigW, D.w + dt / 0.05) : h.trigW; }
      trigWay(h, D.w, D.plan.path || 0);
    }
    for (let j = 0; j < 3; j++) J[j].quaternion.copy(lq[j]);
    let k = 1;
    if (play) {
      const lim = TRIG_SPEED * Math.min(dt, 0.034), d = tipOf(J, tipA).distanceTo(D.tip);
      if (d > lim) {
        k = lim / d;
        for (let go = 0; go < 4; go++) {
          for (let j = 0; j < 3; j++) J[j].quaternion.copy(D.q[j]).slerp(lq[j], k);
          const d2 = tipOf(J, tipB).distanceTo(D.tip);
          if (d2 <= lim * 1.04) break;
          k *= Math.max(0.3, lim / d2 * 0.96);
        }
      }
    }
    for (let j = 0; j < 3; j++) D.q[j].copy(J[j].quaternion);
    tipOf(J, D.tip); chainMatrices(J, 0);
    if (!h.trigW) { D.w = 0; D.plan = null; D.out = 0; if (k >= 1) D.on = false; }
  }
  /* the hand goes to a fist or a ledge: it starts from the finger that was drawn */
  function leaveTrigger(h) {
    const D = h.drawn;
    if (!D || !D.on) return;
    for (let j = 0; j < 3; j++) if (h.shown[j]) h.shown[j].copy(D.q[j]);
    h.tipAt[0].copy(D.tip); D.on = false;
  }
  VM.trigPlans = TR;

  /* every sphere of one hand as it is drawn now */
  function handBalls(S, out) {
    let n = 0;
    for (const q of PALM[S]) if (!q.knuckle && n < CAP) ball(q, out, n++ * 4);
    for (let f = 0; f < 3; f++) for (const c of CHAIN[S][f]) if (n < CAP) ball(c.q, out, n++ * 4);
    return n;
  }

  /* ---------- the fist, the ledge, the wall ---------- */
  const punch = { on: false, landed: false, to: V3(), aim: V3(), hit: false };
  const plant = { set: false, L: V3(), f: V3(0, 0, -1), k: 1, low: false };
  /* where the fist is going, in camera space: the point the rules give (G.ws.meleeHit, from the press on), else whatever
     wall is straight ahead. Returns true when there is something there to hit. */
  function punchTarget(out, live) {
    const hit = G.ws.meleeHit, V = G.view;
    let got = false, solid = false;
    if (hit) { got = toView(hit.x, hit.y, hit.z, out); solid = !!hit.kind; }
    else if (live && W.raycast && V.eye) {
      const w = W.raycast(V.eye.x, V.eye.y, V.eye.z, V.fwd.x, V.fwd.y, V.fwd.z, 2.2);
      if (w) got = solid = toView(w.x, w.y, w.z, out);
    }
    if (!got) { out.set(-0.005, -0.03, -0.46); return false; }
    const k = clamp(-out.z, 0.38, 0.46) / -out.z;                                      /* same pixel, near enough to see the fist */
    out.multiplyScalar(k);
    out.x = clamp(out.x, -0.14, 0.14); out.y = clamp(out.y, -0.11, 0.08);
    return solid;
  }
  const pA = V3(), pB = V3(), pRest = V3(), qRest = Qn();
  /* a hand turned by where its fingers point and where the back of it faces (left hand: thumb = fingers x back) */
  const hbX = V3(), hbY = V3(), hbZ = V3(), hbM = new THREE.Matrix4();
  function handBasis(out, f, back) {
    hbZ.copy(f).normalize();
    hbX.copy(back).addScaledVector(hbZ, -back.dot(hbZ)).normalize();
    hbY.crossVectors(hbZ, hbX);
    hbZ.negate(); hbX.negate();
    return out.setFromRotationMatrix(hbM.makeBasis(hbX, hbY, hbZ));
  }
  /* knuckles up and forward, the back of the fist up and toward the eye, the thumb side a little turned into view: a wide
     flat row of knuckles. Cocked it is nearly the same, a little more upright, so the drive has no roll in it */
  const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const PUNCH_COCK = handBasis(Qn(), v3(0.14, 0.6, -0.8), v3(-0.32, 0.72, 0.6));
  const PUNCH_LAND = handBasis(Qn(), v3(0.14, 0.48, -0.87), v3(-0.36, 0.79, 0.47));
  const PUNCH_Z = -0.42, HAND = 0.88, FAT = 0.74;
  /* m: 0 at the press .. 1 done. A closed fist from the first frame: drawn back low on the left (56 ms), it drives forward and
     up into the target by a quarter, stays there rattling for three frames, springs off the surface and goes back to the gun.
     The elbow stays under the picture the whole way, the forearm running up into it. */
  function punchHand(m, live) {
    const h = hand.L;
    if (!punch.on) { punch.on = true; punch.landed = false; punch.hit = punchTarget(punch.to, live); punch.aim.copy(punch.to); }
    else if (m < 0.25) { if (punchTarget(t3, live)) { punch.hit = true; punch.to.copy(t3); } }          /* it may be moving */
    punch.aim.lerp(punch.to, live ? 0.6 : 1);
    pRest.copy(h.p); qRest.copy(h.q);
    const hit = punch.hit || punch.landed, c = punch.aim, k0 = PUNCH_Z / Math.min(-0.2, c.z);        /* the same pixel, at the fist's depth */
    const wind = pA.set(-0.1, -0.112, -0.38);
    const contact = pB.set(c.x * k0 - 0.02, clamp(c.y * k0 - 0.032, -0.092, 0.04), PUNCH_Z + (hit ? 0.006 : -0.02));
    if (m < 0.14) {
      const k = smooth(m / 0.14);
      h.p.lerp(wind, k); h.q.slerp(PUNCH_COCK, k);                                     /* straight over: no detour by the thumb side */
    } else if (m < 0.25) {
      const k = (m - 0.14) / 0.11, e = k * k * (1.7 - 0.7 * k);                        /* gathering speed into the surface */
      h.p.copy(wind).lerp(contact, e); h.q.copy(PUNCH_COCK).slerp(PUNCH_LAND, smooth(k));
    } else if (m < 0.37) {
      const k = (m - 0.25) / 0.12, shake = Math.sin(k * 19) * (1 - k) * (hit ? 0.009 : 0.003);
      h.p.copy(contact); h.p.x += shake; h.p.y += shake * 0.7; h.p.z += hit ? 0.006 * k : -0.012 * Math.sin(k * Math.PI * 0.5);
      h.q.copy(PUNCH_LAND);
    } else {
      const k = (m - 0.37) / 0.63, back = smoother(k), bounce = Math.sin(Math.PI * Math.min(1, k * 2.2)) * (1 - k);
      h.p.copy(contact).lerp(pRest, back);
      h.p.z += (hit ? 0.045 : 0.015) * bounce; h.p.x -= 0.03 * Math.sin(Math.PI * k); h.p.y -= 0.035 * Math.sin(Math.PI * k);
      h.q.copy(qRest); turnVia(h.q, PUNCH_LAND, 1 - smooth((k - 0.4) / 0.6));       /* the fist stays a fist on the way back */
    }
    h.free = m < 0.8 ? 1 : 1 - smooth((m - 0.8) / 0.2);
    armW = m < 0.14 ? smooth(m / 0.14) : m < 0.6 ? 1 : 1 - smooth((m - 0.6) / 0.4);
    armDir.set(-0.42, -0.64, 0.66).normalize(); armSho.set(-0.3, -0.64, 0.02); armUp.set(0.25, -0.6, -0.76).normalize();
    if (VM.arms && VM.arms.parts.handL) VM.arms.parts.handL.node.scale.setScalar(HAND * (1 + 0.22 * armW));      /* a fist fills the eye */
    if (VM.arms && VM.arms.parts.forearmL) VM.arms.parts.forearmL.node.scale.x = VM.arms.parts.forearmL.node.scale.y = FAT * (1 + 0.22 * armW);      /* the wrist fills the glove's cuff */
    /* (the very first frame the hand is still round the grip: it closes once it is clear, or it closes into the gun) */
    if (m >= 0.06 && m < 0.86) { h.pa = h.pb = 'fist'; h.k = 0; h.fist = true; }
  }
  /* ---------- the wall ---------- */
  /* C14-07: in a wall run the left palm goes onto the REAL wall. A spot on the left of the picture is cast into the world; if it
     lands on the wall being run, the hand is drawn there, flat on it (palm to the wall, tipped a little so the back shows), the
     fingers up and along the run. No wall under the spot (looking away, a gap, the end of it): the hand goes back to the gun. */
  const wallAt = { p: V3(), q: Qn(), n: V3(), k: 0 };
  const WALL_SPOTS = [[-0.5, -0.1], [-0.66, -0.12], [-0.8, -0.14]], WALL_Z = 0.5;
  const wd = V3(), wEye = V3(), wUp = V3(), wRun = V3(), wBack = V3(), wSide = V3();
  function wallFind() {
    const p = G.p, c = W.camera, nx = p.wallNx, nz = p.wallNz;
    if (!c || !W.raycast || (!nx && !nz)) return false;
    c.updateMatrixWorld();
    wEye.setFromMatrixPosition(c.matrixWorld);
    const wm = c.projectionMatrix.elements, vm = VM.cam.projectionMatrix.elements;
    let spot = null;
    for (const s of WALL_SPOTS) {
      wd.set(s[0] / wm[0], s[1] / wm[5], -1).transformDirection(c.matrixWorld);
      const w = W.raycast(wEye.x, wEye.y, wEye.z, wd.x, wd.y, wd.z, 2.1);
      if (w && w.nx * nx + w.nz * nz > 0.9) { spot = s; break; }
    }
    if (!spot) return false;
    invCam.copy(c.matrixWorld).invert();
    wallAt.p.set(spot[0] * WALL_Z / vm[0], spot[1] * WALL_Z / vm[5], -WALL_Z);
    const n = wallAt.n.set(nx, 0, nz).transformDirection(invCam);
    /* the back of the hand: the wall's own normal, tipped up to 22 degrees toward the eye so it is never edge on */
    wSide.copy(wallAt.p).negate().normalize();
    const cos = n.dot(wSide), tip = Math.min(0.38, Math.acos(clamp(cos, -1, 1)) * 0.6);
    wSide.addScaledVector(n, -cos).normalize();
    wBack.copy(n).multiplyScalar(Math.cos(tip)).addScaledVector(wSide, Math.sin(tip));
    /* fingers up and along the run, in the plane of the wall */
    const vx = p.vx || 0, vz = p.vz || 0, into = vx * nx + vz * nz;
    wRun.set(vx - into * nx, 0, vz - into * nz);
    if (wRun.lengthSq() < 0.01) wRun.set(-nz, 0, nx);
    wRun.normalize().transformDirection(invCam);
    wUp.set(0, 1, 0).transformDirection(invCam).multiplyScalar(0.82).addScaledVector(wRun, 0.55);
    handBasis(wallAt.q, wUp, wBack);
    return true;
  }
  function wallHand(w, dt) {
    const on = G.p.wallrun < 0 && wallFind();
    /* (off the wall the last spot is kept while the hand leaves it) */
    wallAt.k = clamp(wallAt.k + (on ? dt / 0.09 : -dt / 0.14), 0, 1);
    const k = w * wallAt.k;
    if (k <= 0.001) return 0;
    t2.copy(wallAt.p).addScaledVector(wallAt.n, 0.05 * (1 - k));              /* it slaps on, and pushes off */
    t2.y += 0.005 * Math.sin(clock * 9);
    overQ('L', k, t2, wallAt.q, 'flat');
    armW = smooth(k);
    armDir.set(-0.12, -0.74, 0.66).normalize(); armSho.set(-0.3, -0.64, 0.04); armUp.set(-0.6, -0.8, 0).normalize();
    return k;
  }
  /* ---------- the climb ---------- */
  /* C11-03 (d): the left palm goes onto the TOP EDGE of the ledge being climbed (found in the world: W.heightAt along the
     way in, p.mantleY), palm down, fingers on the top. It stays on that spot of the world while the body rises past it
     (so it sinks out of the bottom of the picture: the push), and comes back to the gun in the last quarter. */
  /* w: how much the hand (and the gun's cant) belongs to the climb; k: how far through the push */
  const climb = { on: false, s: 0, t: 0, rt: -1, back: 0.15, w: 0, k: 0, nx: -0.3, p: V3(), q: Qn() };
  let action = 0;                    /* 1 = aiming or shooting: the gun leaves any climbing pose within 0.07 s */
  const basisM = new THREE.Matrix4(), bF = V3(), bU = V3(), bY = V3();
  function startClimb(rise) {
    if (rise < 0.6) return;                                             /* a step up shows nothing */
    climb.on = true; climb.s = 0.001; climb.t = climb.k = climb.w = 0; climb.rt = -1;
    climb.p.set(-0.15, -0.065, -0.48); quat(climb.q, 0.16, -0.12, -1.45);
    plant.set = false;
  }
  /* the spot for the palm: just in from the lip, on the body's left where the top reaches that far */
  function findLedge() {
    const p = G.p, top = p.mantleY !== undefined ? p.mantleY : p.y + 1, H = W.heightAt;
    let fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), lip = -1;
    const on = (x, z) => !H || Math.abs(H(x, z) - top) < 0.06;
    if (H) for (let go = 0; go < 2 && lip < 0; go++) {
      if (go) { const v = Math.hypot(p.vx || 0, p.vz || 0); if (v < 0.5) break; fx = p.vx / v; fz = p.vz / v; }       /* the way it is going */
      for (let d = 0.05; d <= 1.6; d += 0.04) if (on(p.x + fx * d, p.z + fz * d)) { lip = d; break; }
    }
    if (lip < 0) { lip = 0.5; fx = -Math.sin(p.yaw); fz = -Math.cos(p.yaw); }
    const lx = fz, lz = -fx, ex = p.x + fx * (lip + 0.075), ez = p.z + fz * (lip + 0.075);
    let side = 0;
    for (const o of [0.2, 0.13, 0.06, 0, -0.08, -0.16]) if (on(ex + lx * o, ez + lz * o) && on(ex + lx * (o + 0.05), ez + lz * (o + 0.05)) && on(ex + fx * 0.1 + lx * o, ez + fz * 0.1 + lz * o)) { side = o; break; }
    plant.L.set(ex + lx * side, top, ez + lz * side);
    plant.f.set(fx, 0, fz);
    plant.set = true;
  }
  function stepClimb(dt, mant) {
    const c = climb;
    if (!c.on) { c.w = c.k = 0; return; }
    if (vaultT < 0.05) { c.on = false; c.w = c.k = 0; return; }        /* a vault keeps its own quick tap */
    c.t += dt; c.s = mant > 0 ? mant : 1;
    if (plant.set && W.camera) {
      /* the same pixel as the spot on the ledge, at its own distance while an arm can reach that far */
      toView(plant.L.x, plant.L.y + 0.028, plant.L.z, t3);
      /* ... and once the body has risen so far that the spot is under the picture, the palm stays on its line at the
         bottom edge, still sinking as the body goes up: the push is seen, not hidden below the frame */
      const z = -t3.z, half = 0.466;
      let nx = c.nx, ny = -9;
      if (z > 0.05) { nx = t3.x / (z * half * asp); ny = t3.y / (z * half); }
      plant.low = ny < -0.6;
      if (plant.low) ny = -0.6 - 0.3 * clamp((-0.6 - ny) / 2.5, 0, 1);
      c.nx = nx = clamp(nx, -0.85, 0.5);
      const zz = clamp(z > 0.05 ? z : 0.36, 0.36, 0.78);
      plant.k = z > 0.05 ? zz / z : 0;
      c.p.set(nx * zz * half * asp, ny * zz * half, -zz);
      /* flat on the top: palm down, fingers along the way in (turned a little inward), whatever the eye does */
      bF.set(plant.f.x + plant.f.z * -0.3, 0, plant.f.z - plant.f.x * -0.3).normalize().transformDirection(invCam);
      bU.set(0, 1, 0).transformDirection(invCam);
      bY.crossVectors(bF, bU).normalize();
      bU.crossVectors(bY, bF).normalize();
      c.q.setFromRotationMatrix(basisM.makeBasis(t1.copy(bU).negate(), bY, t2.copy(bF).negate()));
    }
    c.k = clamp((c.s - 0.15) / 0.6, 0, 1);
    if (c.rt < 0 && c.s >= 0.75) {                                     /* the last quarter: push off, back to the gun, a small settle */
      c.rt = 0; c.back = clamp(0.25 * c.t / Math.max(0.3, c.s), 0.1, 0.2);
      sp.dip.v -= 0.1; sp.wr.v += 0.3;
    }
    if (c.rt >= 0) c.rt += dt;
    c.w = c.rt < 0 ? Math.max(smooth(c.t / 0.07), smooth(c.s / 0.13)) : 1 - smooth(c.rt / c.back);
    if (c.rt >= c.back) { c.on = false; c.w = c.k = 0; }
  }
  /* the same climb for the meter and the graders: t over 0.6 s, no world to hold on to */
  function scrubClimb(s) {
    climb.on = false; climb.s = s; climb.k = clamp((s - 0.18) / 0.64, 0, 1);
    climb.w = smooth(s / 0.12) * (1 - smooth((s - 0.86) / 0.14));
    climb.p.set(-0.15, -0.065, -0.48).lerp(t1.set(-0.19, -0.142, -0.405), smooth(climb.k));
    quat(climb.q, 0.16 + 0.32 * climb.k, -0.12 - 0.12 * climb.k, -1.45 + 0.12 * climb.k);
  }
  /* for tests: where the left palm is against the ledge. `palm` is the palm in the world (the point the eye sees it at,
     at the hand's own distance), `gap` its distance from the spot on the ledge, `k` under 1 when the spot was out of reach, `low` when the spot is under the picture
     (the body has risen past it) and the palm is held on its line at the bottom edge */
  /* for tests: what the solver holds for one hand ('R' | 'L') */
  VM.handState = (S) => { const h = hand[S]; return { way: h.way.slice(), over: h.over.slice(), solved: h.solved.map((v) => +v.toFixed(2)), top: h.top.slice(), due: h.due, rest: h.wasRest, warm: !!h.warm, lag: h.lag }; };
  VM.plantInfo = function () {
    const c = W.camera;
    if (!c || !plant.set) return null;
    const vm = VM.cam.projectionMatrix.elements, wm = c.projectionMatrix.elements, hp = hand.L.p;
    c.updateMatrixWorld();
    t3.set(hp.x * vm[0] / wm[0], hp.y * vm[5] / wm[5], hp.z).applyMatrix4(c.matrixWorld);
    return { on: climb.on, s: climb.s, w: climb.w, k: plant.k, low: plant.low, palm: [t3.x, t3.y, t3.z], ledge: [plant.L.x, plant.L.y, plant.L.z],
      gap: Math.hypot(t3.x - plant.L.x, t3.y - plant.L.y, t3.z - plant.L.z), above: t3.y - plant.L.y, onTop: !W.heightAt || Math.abs(W.heightAt(plant.L.x, plant.L.z) - plant.L.y) < 0.06 };
  };

  /* ---------- finger keys and fire tracks ---------- */
  const keyQ = {};
  /* the three joint turns of one finger for a key value: a pose name or three curls (made once, then remembered) */
  function fingerQ(S, f, v) {
    const id = S + f + String(v);
    let q = keyQ[id];
    if (q) return q;
    const a = VM.arms, named = typeof v === 'string';
    if (a.spec.pose) a.spec.pose(a, S, named ? v : 'grip');
    if (!named && a.spec.fingers) a.spec.fingers(a, S, { [FINGER[f]]: v });
    q = keyQ[id] = [0, 1, 2].map((j) => (JOINT[S][f][j] ? JOINT[S][f][j].quaternion.clone() : Qn()));
    return q;
  }
  /* put the keyed fingers of one hand into its wish; true for each finger a key owns */
  function keyFingers(h) {
    for (let f = 0; f < 3; f++) {
      const keys = h.fk && h.fk[FINGER[f]];
      if (!keys || !keys.length || (!f && h.trigW && trackNow)) continue;
      const s = seek(keys, h.fkT), A = fingerQ(h.side, f, keys[s.i][1]), B = fingerQ(h.side, f, keys[s.j][1]), k = smooth(s.k);
      for (let j = 0; j < 3; j++) { const i = f * 3 + j; if (!h.want[i]) h.want[i] = Qn(); h.want[i].copy(A[j]).slerp(B[j], k); }
    }
  }
  const PULL = [[0, 0], [0.016, 1], [0.11, 1], [0.2, 0]], HELD_OFF = [[0, 0]];
  const REAR = [[0, [0.3, 0.92, 0.78]], [0.12, [0.3, 0.95, 0.8]], [0.22, 'trigger']];
  const TWIN = [
    { dur: 0.22, parts: { trigger: [[0, 1], [0.11, 1], [0.2, 0]], trigger2: HELD_OFF } },
    { dur: 0.22, parts: { trigger: HELD_OFF, trigger2: PULL }, fingers: { R: { i: REAR } } }
  ];
  const shotInfo = { barrel: 0, n: 0, ads: 0, last: false };
  let trackNow = null, shotCount = 0;
  function fireTrack(d, m) {
    let f = d.fire || (m && m.parts.trigger2 ? TWIN : null);
    shotInfo.barrel = lastBarrel; shotInfo.n = shotCount; shotInfo.ads = G.ws.ads || 0; shotInfo.last = !(G.ws.mag[G.ws.index] > 0);
    try {
      if (typeof f === 'function') f = f(shotInfo);
      else if (Array.isArray(f)) f = f[(m && m.parts.trigger2 ? lastBarrel : shotCount) % f.length];
    } catch (e) { return null; }
    return f && f.dur > 0 ? f : null;
  }
  /* the firing thumb and the top lever, from the anim's own latch keys */
  const THUMB_UP = [0.04, 0.12, 0.1], THUMB_ON = [0.24, 0.55, 0.5];
  function thumbLatch(anim) {
    const L = anim.parts && anim.parts.latch;
    if (!L || anim.fingers) return;
    const t = [[0, 'grip']];
    for (let i = 1; i < L.length; i++) if (L[i - 1][1] < 0.5 && L[i][1] >= 0.5) {
      const a = L[i - 1][0], b = L[i][0];
      t.push([Math.max(0.01, a - 0.14), 'grip'], [a, THUMB_UP], [b, THUMB_ON], [b + 0.08, THUMB_ON], [b + 0.24, 'grip']);
    }
    if (t.length > 1) anim.fingers = { R: { t } };
  }

  /* ========== the frame ========== */
  const REST = { R: [[0, 'rest']], L: [[0, 'rest']] };
  /* gun data without a support-hand track still gets one for the look-over: it lets go, the gun turns, it takes hold again */
  const lookL = (dur) => [[0, 'rest'], [dur * 0.1, 'rest'], [dur * 0.24, 'gripL', [-0.035, -0.055, 0.02], [0.3, -0.8, 1.0], 'relax'],
    [dur * 0.4, 'gripL', [-0.012, -0.022, 0.01], [0.2, -0.9, 1.2], 'hold'], [dur * 0.55, 'gripL', [-0.012, -0.022, 0.01], [0.2, -0.9, 1.2], 'hold'],
    [dur * 0.68, 'gripL', [-0.03, -0.045, 0.03], [0.35, -0.7, 0.9], 'open'], [dur * 0.86, 'rest'], [dur, 'rest']];
  /* a slide is press-checked by its front, the gun broadside: a hand over the top of it would put the whole arm between
     the eye and the pistol */
  function frontCheck(anim) {
    const at = anim.L.filter((q) => q[1] === 'rack').map((q) => q[0]);
    if (!at.length) return;
    const a = at[0], b = at[at.length - 1], P = [-0.055, 0.05, 0.0], Q = [0.1, 1.0, 0.18];
    anim.L = anim.L.map((q) => (q[1] === 'rack' ? [q[0], 'muzzle', [-0.012, -0.036, 0.05], [0.05, Math.PI * 0.9, 1.45], 'pinch'] : q));
    anim.gun = anim.gun.map((q) => (q[0] >= a - 0.05 && q[0] <= b + 0.1 ? [q[0], P, Q] : q));
  }
  const animCache = {};
  function getAnim(i, name) {
    const w = G.WEAPONS[i], d = defOf(i), build = d.anims[name];
    if (!build) return null;
    const c = animCache[name] || (animCache[name] = []);
    if (!c[i] || c[i].from !== w.reload) {
      const anim = build(VM.reloadTimes(w, name === 'reloadEmpty'));
      if (name === 'inspect' && !anim.L) anim.L = lookL(anim.dur);
      if (name === 'inspect' && d.action === 'slide' && anim.L) frontCheck(anim);
      thumbLatch(anim);
      c[i] = { from: w.reload, anim };
    }
    return c[i].anim;
  }

  /* a part carried by the left hand (a shell between thumb and finger, a rocket against the palm) */
  const carryNow = [], carryBox = V3(), carryC = V3(), oneBody = [null];
  const one = (b) => { oneBody[0] = b; return oneBody; };
  const heldP = V3();
  function carry(h) {
    const hn = VM.arms.parts.handL.node;
    for (const c of carryNow) {
      const pt = c.pt, node = pt.node, b = bounds(node), size = b.getSize(carryBox), r = Math.min(size.x, size.y) / 2;
      if (c.seat) node.position.copy(c.seat);
      else {                                              /* a part posed "gone" (the fired rocket) goes home to its rest place */
        const gone = Math.hypot(pt.move[0], pt.move[1], pt.move[2]) > 1 && pt.v > 0.5;
        c.seat = (gone ? pt.base : node.position).clone();
      }
      if (r > 0.022) t1.set(r + 0.02, -0.004, -0.02); else t1.set(0.016 + r, 0.03, -0.052);     /* hand space: palm side is +x for the left hand */
      t1.applyMatrix4(hn.matrixWorld);
      b.getCenter(carryC).applyQuaternion(node.getWorldQuaternion(q2));
      t1.sub(carryC);
      node.parent.worldToLocal(t1);
      node.position.copy(t1);
      node.updateMatrixWorld(true);
      /* if it would sit inside the palm, it is the piece that moves out, along the hand's palm side */
      const body = shapeNow && shapeNow.find((q) => q.name === c.n);
      if (body) {
        t2.set(1, 0.15, -0.35).normalize().transformDirection(hn.matrixWorld);
        for (let i = 0; i < 24; i++) {
          body.on = true; C.sync(one(body), gun);
          let deep = false;
          for (const q of PALM.L) { ball(q, fballs, 0); if (C.hits(oneBody, fballs[0], fballs[1], fballs[2], fballs[3], TOL)) { deep = true; break; } }
          if (!deep) break;
          node.getWorldPosition(t3).addScaledVector(t2, 0.006); node.parent.worldToLocal(t3);
          node.position.copy(t3); node.updateMatrixWorld(true);
        }
      }
      /* on its way to or from its seat */
      heldP.copy(node.position);
      node.position.copy(c.seat).lerp(heldP, c.w);
      node.updateMatrixWorld(true);
      if (shapeNow) C.sync(shapeNow, gun);
    }
  }


  /* ========== the Twin Rivets: a pistol in each hand (contract 19.3) ==========
     Two gun roots (TW[0] = the right gun = the ordinary root, TW[1] = the left gun with its own model and shapes). Each has
     its own recoil, its own weight springs (the left arm is the looser one, so the two never move as one plate), its own
     slide / hammer / trigger cycle, casing and flash. Each hand holds its own gun in the firing grip; the solver and the
     meter run per hand against its gun (`gun` and `shapeNow` are switched for the hand being worked on). */
  const TW = [0, 1].map((s) => ({ s, sg: s ? -1 : 1, S: s ? 'L' : 'R', grp: null, m: null, shape: null, cyc: 9, onT: 0, disc: 1, key: 0,
    kz: spring(250, 23), kp: spring(205, 18), kr: spring(175, 15.5), jx: spring(130, 16),
    lx: spring(s ? 82 : 112, s ? 11 : 15), ly: spring(s ? 88 : 108, s ? 11.5 : 15),
    wx: spring(s ? 64 : 92, s ? 8.2 : 11), wy: spring(s ? 76 : 104, s ? 8.6 : 11), wz: spring(s ? 82 : 110, s ? 9.6 : 13),
    wp: spring(s ? 68 : 96, s ? 7.6 : 10), wr: spring(s ? 58 : 82, s ? 7.2 : 10),
    bd: spring(s ? 150 : 260, s ? 10.5 : 20), bn: spring(s ? 118 : 210, s ? 9 : 17),
    gFix: V3(), rFix: V3(), gLast: V3(), rLast: V3(), unP: V3(), unQ: Qn(), spinFix: 0, spinLast: 0, P: V3(), E: V3(), dipWas: 0 }));
  const TSPR = ['kz', 'kp', 'kr', 'jx', 'lx', 'ly', 'wx', 'wy', 'wz', 'wp', 'wr', 'bd', 'bn'];
  const XAXIS = new THREE.Vector3(1, 0, 0), tP = V3(), tE = V3(), whipA = V3(), whipB = V3();
  let drawT = 9;                                     /* seconds since the pair began to come up */
  let twinLast = 1;                                  /* which gun fired last (its muzzle smokes) */
  const twinCache = {}; const linkP = V3();
  function twinAnim(name) {
    const D = defOf(0).twin, build = D && D.anims && D.anims[name];
    if (!build) return null;
    const r = G.WEAPONS[0].reload, sig = r ? r.dur + r.durEmpty * 7 + (r.magIn || 0) * 13 + (r.magIn2 || 0) * 17 : 0;
    let c = twinCache[name];
    if (!c || c.sig !== sig) {
      c = twinCache[name] = { sig, anim: build(VM.reloadTimes(G.WEAPONS[0], name === 'reloadEmpty')) };
      if (name !== 'inspect') { keepInView(c.anim.gun, 1); keepInView(c.anim.gunL, -1); }
    }
    return c.anim;
  }
  /* The pair's reload dips each gun to the belt, and the whole arm used to leave the picture for 0.4 s. The belt keys (the
     only ones far below the hand) are raised here: the well goes under the bottom edge, the muzzle stays in sight. */
  function keepInView(keys, sg) {
    if (!keys) return;
    for (const q of keys) {
      if (q[1][1] > -0.12) continue;
      q[1] = [q[1][0] - sg * 0.023, q[1][1] + 0.152, q[1][2] - 0.105];
      q[2] = [q[2][0] + 1.47, q[2][1] + sg * 0.14, q[2][2] - sg * 0.2];
    }
  }
  /* the animation of the gun in hand: the pair has its own */
  function animOf(i, name) {
    if (gunL && i === 0 && (scrub ? G.ws.akimbo : twin) && defOf(0).twin) return name === 'reload' || name === 'reloadEmpty' || name === 'inspect' ? twinAnim(name) : null;
    return getAnim(i, name);
  }
  function twinFire(w, D, side) {
    const g = TW[side], o = TW[1 - side];
    g.cyc = 0; g.onT = 1; inspectT = -1; twinLast = side; shotCount++;
    const ads = G.ws.ads || 0, k = (w.kick || 0.5) * (1 - ads * 0.3), r = D.kick;
    g.kz.v += r.z * k; g.kp.v += r.pitch * k * (0.85 + Math.random() * 0.3);
    g.kr.v -= g.sg * r.roll * k * (0.35 + Math.random() * 0.75);            /* one hand: it twists outward */
    g.jx.v += g.sg * 0.1 * k * Math.random();
    o.kp.v += 0.22 * k; o.kz.v += 0.05 * k; o.kr.v += o.sg * 0.25 * k * (Math.random() - 0.3);      /* the body rocks: the other gun feels it */
    startFlash(w, g.m, D.flash ? D : defOf(0));
    smokeT = Math.min(1.4, smokeT + 0.22);
    for (let n = 0; n < 2; n++) puff(muzzleP, 0.018 + Math.random() * 0.014, 0.55, 0.05);
    eject(g.m, g.grp);
  }
  function stepTwin(dt) {
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
    for (let a = 0; a < 2; a++) for (let b = 0; b < TSPR.length; b++) {
      const s = TW[a][TSPR[b]];
      for (let i = 0; i < n; i++) { s.v += ((s.t - s.x) * s.k - s.v * s.c) * h; s.x += s.v * h; }
    }
  }
  /* pull the left gun toward a pose of its own (the ledge, the wall, the grapple throw, the whip) */
  function overGun(g, k, x, y, z, rx, ry, rz) {
    if (k <= 0.001) return;
    const e = smooth(k);
    g.P.lerp(tP.set(x, y, z), e); g.E.lerp(tE.set(rx, ry, rz), e);
  }
  /* THE PISTOL-WHIP with the left gun: cocked back muzzle-up beside the head, hammered butt first onto the contact point,
     a rattle, and back */
  function whip(g, m, live) {
    if (!punch.on) { punch.on = true; punch.landed = false; punch.hit = punchTarget(punch.to, live); punch.aim.copy(punch.to); }
    else if (m < 0.25) { if (punchTarget(t3, live)) { punch.hit = true; punch.to.copy(t3); } }
    punch.aim.lerp(punch.to, live ? 0.6 : 1);
    const hit = punch.hit || punch.landed, c = punch.aim;
    whipA.copy(g.P); whipB.copy(g.E);                                        /* where the gun would be without it */
    /* the butt of the grip leads; held low and out at arm's length so the arm never fills the picture */
    const cx = Math.min(c.x - 0.06, -0.065), cy = Math.min(c.y - 0.03, -0.088), cz = Math.min(c.z + (hit ? 0.02 : -0.04), -0.5);
    if (m < 0.14) {
      const k = smooth(m / 0.14);
      g.P.lerp(tP.set(-0.21, -0.11, -0.44), k); g.E.lerp(tE.set(1.4, -0.25, -0.3), k);
    } else if (m < 0.25) {
      const k = (m - 0.14) / 0.11, e = k * k * (1.7 - 0.7 * k);
      g.P.set(-0.21, -0.11, -0.44).lerp(tP.set(cx, cy, cz), e); g.E.set(1.4, -0.25, -0.3).lerp(tE.set(0.62, 0.05, -0.5), smooth(k));
    } else if (m < 0.37) {
      const k = (m - 0.25) / 0.12, shake = Math.sin(k * 19) * (1 - k) * (hit ? 0.011 : 0.003);
      g.P.set(cx + shake, cy + shake * 0.7, cz + (hit ? 0.008 * k : -0.014 * Math.sin(k * Math.PI * 0.5)));
      g.E.set(0.62 + shake * 6, 0.05, -0.5 - shake * 4);
    } else {
      const k = (m - 0.37) / 0.63, back = smoother(k), bounce = Math.sin(Math.PI * Math.min(1, k * 2.2)) * (1 - k);
      g.P.set(cx, cy, cz).lerp(whipA, back); g.P.z += (hit ? 0.07 : 0.02) * bounce; g.P.y += 0.03 * bounce;
      g.E.set(0.62, 0.05, -0.5).lerp(whipB, back); g.E.x += 0.3 * bounce;
    }
  }
  function updateTwin(dt, sc, w, d, name, t, anim, dipLin, melee, mant, speed, adsIn, grap, gs) {
    const D = d.twin, p = G.p, ws = G.ws, I = SS.input || {}, T = clock, b = p.bob || 0;
    const ads = adsIn, free = 1 - ads, loose = 1 - ads * 0.6;
    for (const g of TW) g.cyc += dt;
    drawT += dt;
    /* the draw outlasts the rules' quick swap: two guns come up one after the other */
    const dl = sc ? dipLin : Math.max(dipLin, 1 - drawT / 0.46);
    if (sc) {
      for (const g of TW) { for (const n of TSPR) g[n].x = g[n].v = 0; g.cyc = sc.name === 'fire' ? sc.t : 9; g.spinFix = 0; }
    } else if (dt > 0) {
      for (const g of TW) {
        const gain = g.s ? 1.3 : 1;
        g.lx.t = sp.sx.t; g.ly.t = sp.sy.t;
        g.wx.t = sp.wx.t * gain; g.wy.t = sp.wy.t * gain; g.wz.t = sp.wz.t * gain; g.wp.t = sp.wp.t * gain; g.wr.t = sp.wr.t * gain;
        g.bd.t = sp.dip.x * 0.6 + sp.hop.x; g.bn.t = sp.nod.x * 0.5 + sp.dip.x * 0.8 + sp.hop.x * 1.6;
      }
      stepTwin(dt);
    }
    aimW = ads * 0.45; aimArm = null;
    const walk = p.grounded && !p.sliding && !sc ? clamp(speed / 7, 0, 1.3) : 0;
    const key = 'T:' + name, changed = key !== lastKey, wasT = lastKey.charAt(0) === 'T';
    const s = w8.sprint * free, sl = w8.slide * loose, give = (1 - smooth(action)) * free;
    const hx = D.hip[0] * Math.min(1, asp / 1.3);
    if (changed) { fixT = sc ? 9 : 0; lastT = 0; }
    const restK = fixT < 1 ? (1 + 15 * fixT) * Math.exp(-15 * fixT) : 0;
    const link = anim && anim.link ? num(anim.link, t) : 0;                    /* 0..1: the two guns touch: they share one sway */
    for (const g of TW) {
      const sg = g.sg, ph = g.s * 1.9;
      let x = sg * (hx + (D.aimAt[0] - hx) * ads), y = D.hip[1] + (D.aimAt[1] - D.hip[1]) * ads, z = D.hip[2] + (D.aimAt[2] - D.hip[2]) * ads;
      let rx = D.hipRot[0] * free + D.aimRot[0] * ads, ry = sg * (D.hipRot[1] * free + D.aimRot[1] * ads), rz = sg * (D.hipRot[2] * free + D.aimRot[2] * ads);
      /* the walk: the hands swing in turn */
      const bS = b + g.s * 2.5;
      x += Math.sin(bS) * 0.011 * walk * loose * bobK + g.lx.x * 0.6 * loose; y += -Math.abs(Math.cos(bS)) * 0.013 * walk * loose * bobK + g.ly.x * 0.5 * loose;
      ry += g.lx.x * 2.2 * loose; rx += g.ly.x * 1.8 * loose; rz += g.lx.x * 2.5 * loose + Math.sin(bS) * 0.03 * walk * loose * bobK;
      /* weight: each gun on its own springs */
      x += g.wx.x * loose; y += (g.wy.x + g.bd.x) * loose; z += g.wz.x;
      rx += (g.wp.x + g.bn.x) * loose; ry += sp.wq.x * loose; rz += g.wr.x * loose;
      if (!sc) {
        rz += (p.tilt || 0) * 1.4 * loose;
        const br = w8.still * loose;
        x += br * 0.0019 * Math.sin(T * 0.83 + ph); y += br * 0.0038 * Math.sin(T * 1.72 + ph * 0.6);
        rx += br * 0.009 * Math.sin(T * 1.72 + 0.9 + ph * 0.6); rz += br * 0.009 * Math.sin(T * 0.83 + 1.7 + ph); ry += br * 0.005 * Math.sin(T * 0.61 + ph);
        const tr = (1 - ads * 0.6) * shakeK;
        x += tr * 0.0004 * (Math.sin(T * 12.7 + ph) + 0.6 * Math.sin(T * 21.3 + 1 + ph)); y += tr * 0.00045 * (Math.sin(T * 15.9 + 2 + ph) + 0.6 * Math.sin(T * 8.3 - ph));
        const fl = w8.air * (1 - ads * 0.6);
        x += fl * (0.0046 * Math.sin(T * 9.9 + 1 + ph) + 0.0024 * Math.sin(T * 4.3 - ph)); y += fl * (0.0048 * Math.sin(T * 15.7 + ph * 1.7) + 0.0028 * Math.sin(T * 6.1 + 0.5 + ph));
        rz += fl * (0.014 * Math.sin(T * 15.7 + 2 + ph) + 0.014 * Math.sin(T * 5.3 - ph)); rx += fl * 0.013 * Math.sin(T * 13.1 + 1 + ph * 1.3); ry += fl * 0.01 * Math.sin(T * 7.7 + ph);
        const wind = clamp((Math.hypot(p.vx || 0, p.vy || 0, p.vz || 0) - 12) / 10, 0, 1) * (1 - ads * 0.7) * shakeK;
        if (wind > 0) {
          x += wind * 0.0022 * (Math.sin(T * 57 + ph) + 0.5 * Math.sin(T * 37 + 1)); y += wind * 0.0022 * (Math.sin(T * 49 + 2 + ph) + 0.5 * Math.sin(T * 29));
          rz += wind * 0.016 * Math.sin(T * 44 + ph); rx += wind * 0.009 * Math.sin(T * 53 + 1 + ph);
        }
        if (name) {                                                          /* never a dead hold while they are handled */
          const hk = name === 'inspect' ? 1.3 : 0.6;
          x += hk * 0.003 * Math.sin(T * 2.7 + ph); y += hk * 0.004 * Math.sin(T * 3.4 + 1 + ph);
          rx += hk * 0.02 * Math.sin(T * 2.2 + 2 + ph); ry += hk * 0.03 * Math.sin(T * 1.7 + ph); rz += hk * 0.035 * Math.sin(T * 2.9 + 0.5 + ph);
        }
      }
      /* the run: muzzles down, the arms pumping in turn */
      const pu = Math.sin(b + g.s * Math.PI);
      x -= sg * 0.018 * s + 0.02 * sl; y -= 0.008 * s + 0.015 * sl; z += 0.035 * s;
      rx -= 0.4 * s; ry += sg * 0.22 * s; rz += -sg * 0.22 * s + 0.32 * sl;
      y += s * bobK * 0.02 * pu; z += s * bobK * 0.03 * pu; rx += s * bobK * 0.11 * pu;
      x -= 0.025 * w8.wall * free; rz += 0.2 * w8.wall * loose;
      if (!g.s) {                                                            /* a wall on the right: that gun comes in off it */
        const on = smooth(w8.wallR) * give;
        x -= 0.06 * on; y += 0.006 * on; rz += 0.3 * on; ry += 0.1 * on;
        const sh = on * shakeK;
        x += sh * 0.0017 * (Math.sin(T * 47) + 0.6 * Math.sin(T * 29 + 1)); y += sh * 0.0019 * (Math.sin(T * 39 + 2) + 0.5 * Math.sin(T * 23)); rz += sh * 0.008 * Math.sin(T * 33);
      }
      z += g.kz.x; rx += g.kp.x; rz += g.kr.x; x += g.jx.x; y += g.kp.x * 0.022;
      /* the draw and the put-away: one after the other, each rolling up out of a low splay */
      const dS = smooth(clamp(g.s ? dl / 0.78 : (dl - 0.22) / 0.78, 0, 1));
      y -= 0.17 * dS; rx -= 0.8 * dS; ry -= sg * 0.4 * dS; rz -= sg * 0.9 * Math.sin(Math.PI * Math.min(1, dS * 1.15));
      if (!sc && g.dipWas > 0.06 && dS <= 0.06 && dt > 0) { g.kp.v += 1.1; g.kr.v += sg * 0.9; g.bd.v -= 0.12; }      /* and settles as it arrives */
      g.dipWas = dS;
      if (!g.s) {
        const mw = climb.w * give, aside = smooth(Math.max(w8.melee * 0.8, w8.grapple * 0.35 * free));
        x -= 0.012 * mw; y -= (0.008 + 0.012 * Math.sin(Math.PI * climb.k)) * mw; rz += 0.52 * mw; rx += 0.05 * mw; ry += 0.06 * mw;
        x += 0.05 * aside; y -= 0.04 * aside; rz -= 0.28 * aside; ry -= 0.12 * w8.melee;
      }
      if (link > 0) {
        const kx = x - sg * hx, ky = y - D.hip[1], kz = z - D.hip[2];
        if (!g.s) linkP.set(kx, ky, kz); else { x += (linkP.x - kx) * link; y += (linkP.y - ky) * link; z += (linkP.z - kz) * link; }
        rx += (D.hipRot[0] - rx) * link; ry += (sg * D.hipRot[1] - ry) * link; rz += (sg * D.hipRot[2] - rz) * link;
      }
      /* the scripted offset, with a short blend whenever the animation changes */
      gOff.set(0, 0, 0); gRot.set(0, 0, 0);
      const track = anim && (g.s ? anim.gunL : anim.gun), spinK = anim && (g.s ? anim.spinL : anim.spin);
      if (track) { vec(track, t, 1, gOff); vec(track, t, 2, gRot); }
      let spin = spinK ? num(spinK, t) : 0;
      if (changed) {
        if (sc || !wasT) { g.gFix.set(0, 0, 0); g.rFix.set(0, 0, 0); g.spinFix = 0; }
        else {
          g.gFix.copy(g.gLast).sub(gOff); g.rFix.copy(g.rLast).sub(gRot);
          let left = (g.spinLast - spin) % (Math.PI * 2);
          if (left > Math.PI) left -= Math.PI * 2; else if (left < -Math.PI) left += Math.PI * 2;
          g.spinFix = left;
          if (!name) { g.bd.v -= 0.09; g.bn.v += 0.25 + 0.1 * g.s; g.wr.v += sg * 0.25; }                 /* an action that ends settles */
        }
      }
      gOff.addScaledVector(g.gFix, restK); gRot.addScaledVector(g.rFix, restK); g.gLast.copy(gOff); g.rLast.copy(gRot);
      spin += g.spinFix * restK; g.spinLast = spin;
      g.P.set(x + gOff.x, y + gOff.y, z + gOff.z); g.E.set(rx + gRot.x, ry + gRot.y, rz + gRot.z);
    }
    /* the left gun stays in its hand through everything the left hand does */
    const L = TW[1], g8 = w8.grapple;
    overGun(L, climb.w, clamp(climb.p.x, -0.19, -0.15), clamp(climb.p.y + 0.015, -0.145, -0.085), clamp(climb.p.z + 0.07, -0.39, -0.36),
      0.22 + 0.3 * climb.k, -0.1 - 0.08 * climb.k, -1.05 + 0.1 * climb.k);
    overGun(L, w8.vault, -0.16, -0.11 - 0.03 * Math.sin(vaultT * 9), -0.42, 0.1, -0.15, -1.3);
    const brace = w8.brace * (1 - climb.w);
    if (brace > 0.001) overGun(L, brace, -0.25 + 0.006 * Math.sin(T * 17), -0.055 + 0.012 * Math.sin(b * 2), -0.45 + 0.008 * Math.sin(T * 11), 0.3, 0.32, 0.6);
    if (g8 > 0.001) {                                                         /* the throw: the gun tucks up to the wrist, the launcher leads */
      let gx = 0, gy = 0;
      if (!sc && gs && gs.phase !== 'idle' && toView(gs.ax, gs.ay, gs.az, t3)) { gx = clamp(t3.x / -t3.z, -0.6, 0.6); gy = clamp(t3.y / -t3.z, -0.4, 0.5); }
      overGun(L, g8, -0.12 + gx * 0.09, -0.065 + gy * 0.1 + 0.004 * Math.sin(T * 31) * g8, -0.45 - 0.04 * Math.sin(clamp(g8, 0, 1) * Math.PI), 1.0 + gy * 0.3, -0.1 - gx * 0.5, -0.5);
    }
    if (melee >= 0) whip(L, melee, !sc);

    /* ---- place both guns, their parts ---- */
    const locked = !sc && !!ws.slideLocked;
    for (const g of TW) {
      const grp = g.grp, m = g.m;
      grp.position.copy(g.P); grp.rotation.set(g.E.x, g.E.y, g.E.z, 'YXZ');
      g.unP.copy(grp.position); g.unQ.copy(grp.quaternion);
      const turn = g.spinLast % (Math.PI * 2);
      if (turn > 0.0005 || turn < -0.0005) {                                  /* the twirl: about the trigger guard */
        q1.setFromAxisAngle(XAXIS, turn);
        t1.set(D.pivot[0], D.pivot[1], D.pivot[2]); t2.copy(t1).applyQuaternion(q1);
        grp.position.add(t1.sub(t2).applyQuaternion(grp.quaternion));
        grp.quaternion.multiply(q1);
      }
      const c = g.cyc, back = c < 0.028 ? 1 : clamp(1 - (c - 0.028) / 0.06, 0, 1);
      for (const n in m.parts) { K.pose(m, n, 0); m.parts[n].node.visible = true; }
      K.pose(m, 'slide', locked ? 1 : back);
      K.pose(m, 'catch', locked ? 1 : 0);
      K.pose(m, 'hammer', c < 0.09 ? 1 - c / 0.09 : 0);
      K.pose(m, 'trigger', c < 0.08 || (I.fire && !sc && ws.side === g.s && !name) ? 1 : 0);
      if (anim) {
        const parts = g.s ? anim.partsL : anim.parts, hide = g.s ? anim.hideL : anim.hide;
        if (parts) for (const n in parts) K.pose(m, n, num(parts[n], t));
        if (hide) for (const n in hide) if (m.parts[n]) m.parts[n].node.visible = !(t > hide[n][0] && t < hide[n][1]);
      }
      let n = 1, pk = 0;
      for (const k in m.parts) { const pt = m.parts[k]; pk += (pt.v * 7 + (pt.node.visible ? 0 : 3)) * n; n += 1.37; }
      g.key = pk;
      grp.updateMatrixWorld(true);
    }
    if (anim && !sc && t > lastT) for (const e of anim.ev || []) if (e[0] > lastT && e[0] <= t && e[1] === 'drop') dropPart(TW[e[3] ? 1 : 0].m, e[2], 'mag');
    lastT = t;

    /* ---- hands: each on its own gun ---- */
    const fingerKeys = anim && anim.fingers;
    lookNow = !!anim;
    for (const g of TW) {
      const h = hand[g.S];
      gun = g.grp; shapeNow = g.shape; heldIndex = 0;
      handFromTrack(g.S, (anim && anim[g.S]) || REST[g.S], anim ? t : g.cyc, g.m, D);
      h.fk = (fingerKeys && fingerKeys[g.S]) || null; h.fkT = t;
      rel.copy(h.p); gun.worldToLocal(rel); relQ.copy(gun.quaternion).invert().multiply(h.q);
      if (changed && !sc && wasT && !h.fresh) { h.off.copy(h.r0).sub(rel); h.from.copy(h.rq0); h.blendT = 0; }
      if (changed && (sc || !wasT)) { h.off.set(0, 0, 0); h.valid = false; h.blendT = 1; }
      if (!sc && h.blendT < 1) {
        h.blendT += dt;
        if (h.blendT >= 0.3 && h.blendT - dt < 0.3 && anim) h.due = 7;          /* C15: the hand is back on the grip (lookNow): the fingers close on it afresh, not as they lay further back */
        const f = (1 + 16 * h.blendT) * Math.exp(-16 * h.blendT);
        rel.addScaledVector(h.off, f); relQ.slerp(h.from, Math.min(1, f));
        h.p.copy(rel); gun.localToWorld(h.p);
        h.q.copy(gun.quaternion).multiply(relQ);
      }
      h.r0.copy(rel); h.rq0.copy(relQ); h.fresh = !!sc;
      h.wasQ.copy(h.q); h.seenQ = !sc;
      h.snug = !anim && !h.free; h.fist = false; h.aloft = h.onRing;               /* a gun that turns on the finger: the hand is as written */
      /* trigger discipline, per hand: on the trigger when its shot is due or breaks, and while aimed */
      if (sc) g.disc = sc.name === 'fire' ? 0 : 1;
      else {
        const want = !name && (g.s ? melee < 0 && climb.w < 0.2 && g8 < 0.2 : true);                    /* C20: the finger lives on the trigger; only work on the gun takes it off */
        g.onT = clamp(g.onT + (want ? dt / 0.06 : -dt / 0.16), 0, 1);
        g.disc = 1 - smooth(g.onT);
      }
    }
    lastKey = key;
    lift = 0;
    if (VM.arms) {
      const reach = melee >= 0 ? 0.1 * w8.melee : 0;
      for (let n = 0; n < 2; n++) {
        const g = TW[n], h = hand[g.S];
        gun = g.grp; shapeNow = g.shape;
        C.sync(shapeNow, gun);
        nOther = 0;
        fitHand(h, dt, g.key, g.s ? reach : 0, null);
      }
      K.pose(VM.arms, 'claw', sc ? (g8 > 0.6 ? 1 : 0) : grap ? 1 : 0);
      K.pose(VM.arms, 'prongs', (sc ? g8 > 0.3 : grap) ? 1 : 0);
    }
    gun = gunR; shapeNow = shapes[0];
    fade(1);
    effects(dt, TW[twinLast].m, d, 1);
  }

  /* FIELD OF VIEW (contract 19.8): the world camera opens to SS.settings.fov (74 = as before). This runs at the end of
     PL.placeCamera, after it has set its own value, and widens that by the difference, so speed and aiming keep their
     effect. The guns have their own camera, so they stay the same size on the screen. If player.js ever reads the setting
     itself (or sets SS.player.ownsFov), this steps aside. */
  let fovElsewhere = null;
  function worldFov() {
    const set = SS.settings && SS.settings.fov, p = G.p, c = W.camera;
    if (!(set >= 60 && set <= 130) || set === 74 || !c || !p.fov || (G.mode !== 'play' && G.mode !== 'pause' && G.mode !== 'dying')) return;
    if (fovElsewhere === null) {
      const PL = SS.player || {};
      fovElsewhere = !!PL.ownsFov || /settings\.fov\b|['"]fov['"]/.test(String(PL.update) + String(PL.placeCamera));
    }
    if (fovElsewhere) return;
    const want = Math.min(130, p.fov + (set - 74) * (G.view.zoom || 1));
    if (Math.abs(c.fov - want) > 0.01) { c.fov = want; c.updateProjectionMatrix(); }
  }

  VM.update = function (dt) {
    if (!gun) return;
    if (!scrub) worldFov();
    gun = gunR || gun;                 /* (the pair's frame works on either root) */
    const p = G.p, ws = G.ws, V = G.view, I = SS.input || {}, sc = scrub;
    if (sc) dt = 0;
    /* in play the hand solver may take VM.budget ms of a frame (0 = no limit; scrubbing and tests of clipping are never limited) */
    frameLimit = dt > 0 ? (VM.budget === undefined ? 4 : VM.budget) : 0; frameT0 = frameLimit > 0 ? performance.now() : 0;
    soft = Math.min(1.1, frameLimit * 0.4);
    work = 0; searches = 0;
    bobK = setting('bob'); shakeK = setting('shake');
    clock += dt; cyc += dt; vaultT += dt; fixT += dt; if (inspectT >= 0) inspectT += dt;

    /* which gun is in the hands (swap: the old one goes down, the new one comes up) */
    let swap = sc ? 0 : clamp(ws.swap || 0, 0, 1), idx = ws.index;
    if (swap > 0.5 && VM.from !== undefined) idx = VM.from;
    let dip = swap > 0.5 ? (1 - swap) * 2 : swap * 2;
    if (swap <= 0.5) VM.from = ws.index;
    if (sc && sc.name === 'swap') dip = sc.t < 0.2 ? sc.t / 0.2 : 1 - (sc.t - 0.2) / 0.2;
    if (sc && (sc.name === 'raise' || sc.name === 'lower')) dip = sc.name === 'raise' ? 1 - sc.t / 0.2 : sc.t / 0.2;
    const dipLin = clamp(dip, 0, 1);
    dip = smooth(dip);
    const w = G.WEAPONS[idx], d = defOf(idx), m = VM.models[idx];
    for (let i = 0; i < VM.models.length; i++) if (VM.models[i]) VM.models[i].group.visible = i === idx;
    /* one Rivet or the pair (a change of that is a swap: the old goes down, the new comes up) */
    const wasTwin = twin;
    twin = !!(gunL && idx === 0 && d.twin && (swap > 0.5 && !sc ? fromTwin : ws.akimbo));
    if (swap <= 0.5) fromTwin = !!ws.akimbo;
    if (twin && !wasTwin) drawT = ws.quickDraw ? 9 : 0;      /* back to the pair within a second: no long draw */
    if (gunL) { gunL.visible = twin; if (twin !== wasTwin) for (const S of 'RL') { hand[S].fresh = true; hand[S].valid = false; hand[S].warm = false; } }

    /* which scripted animation, at what time */
    let name = '', t = 0, anim = null;
    if (sc) { name = sc.name; t = sc.t; anim = animOf(idx, name); }
    else if (ws.reload && idx === ws.index) {
      name = ws.reload.empty ? 'reloadEmpty' : 'reload'; anim = animOf(idx, name);
      if (anim) t = ws.reload.t * anim.dur / (ws.reload.dur || anim.dur);     /* weapon levels reload faster */
    } else if (ws.inspect > 0 || (ws.inspect === undefined && inspectT >= 0)) {
      name = 'inspect'; anim = animOf(idx, name); t = ws.inspect > 0 ? ws.inspect : inspectT;
      if (anim && t > anim.dur) { anim = null; name = ''; inspectT = -1; }
    }

    /* ---- weights of the movement kit ---- */
    const vx = p.vx || 0, vy = p.vy || 0, vz = p.vz || 0;
    const speed = p.speed !== undefined ? p.speed : Math.hypot(vx, vz), ads = smooth(ws.ads || 0), free = 1 - ads;
    const gs = SS.grapple && SS.grapple.state, grap = !!(gs && gs.phase && gs.phase !== 'idle');
    let melee = ws.melee > 0 ? 1 - ws.melee : -1, mant = p.mantling || 0;
    if (sc) {
      for (const k in w8) w8[k] = 0;
      melee = sc.name === 'melee' && sc.t > 0 && sc.t < 0.4 ? sc.t / 0.4 : -1; mant = sc.name === 'mantle' ? clamp(sc.t / 0.6, 0.001, 1) : 0;
      if (sc.name === 'mantle') scrubClimb(mant); else { climb.on = false; climb.w = climb.k = 0; }
      action = 0;
      if (sc.name === 'grapple') w8.grapple = clamp(sc.t / 0.15, 0, 1) * clamp((0.4 - sc.t) / 0.1 + 0.2, 0, 1);
      if (sc.name === 'vault') w8.vault = Math.sin(clamp(sc.t / 0.4, 0, 1) * Math.PI);
      if (sc.name === 'fire') cyc = sc.t;
    } else {
      ease('sprint', p.sprinting && p.grounded && !p.sliding && speed > 3 && !name && ws.sinceShot > 0.3 && !ws.ads && !I.ads ? 1 : 0, 9, dt);
      ease('slide', p.sliding ? 1 : 0, 10, dt);
      ease('wall', p.wallrun || 0, 8, dt);
      ease('brace', p.wallrun < 0 && !name && !ws.ads && ws.sinceShot > 0.3 ? 1 : 0, p.wallrun < 0 ? 12 : 20, dt);
      ease('wallR', p.wallrun > 0 ? 1 : 0, p.wallrun > 0 ? 18 : 10, dt);
      ease('vault', vaultT < 0.3 ? 1 : 0, 16, dt);
      ease('grapple', grap ? 1 : 0, grap ? 22 : 10, dt);
      ease('air', (!p.grounded && !mant) || grap ? 1 : 0, p.grounded ? 14 : 9, dt);
      ease('still', p.grounded && speed < 1 ? 1 : 0, 3, dt);
      if (mant > 0 && !plant.set) findLedge();                                         /* the ledge in front of the player */
      if (mant <= 0 && !climb.on) plant.set = false;
      stepClimb(dt, mant);
      const busy = I.ads || I.fire || I.firePressed || ws.ads > 0.02 || ws.sinceShot < 0.25;
      action = clamp(action + (busy ? dt / 0.07 : -dt / 0.22), 0, 1);
    }
    if (melee < 0) punch.on = false;
    armW = 0;
    if (VM.arms && VM.arms.parts.handL) VM.arms.parts.handL.node.scale.setScalar(HAND);
    if (VM.arms && VM.arms.parts.forearmL) VM.arms.parts.forearmL.node.scale.x = VM.arms.parts.forearmL.node.scale.y = FAT;
    w8.melee = melee < 0 ? 0 : melee < 0.22 ? smooth(melee / 0.22) : melee < 0.5 ? 1 : 1 - smoother((melee - 0.5) / 0.5);

    /* ---- springs: sway, recoil, dips, and the gun's weight ---- */
    if (!sc && dt > 0) {
      sp.sx.t = clamp(-(I.lookX || 0) / dt * 0.000022, -0.045, 0.045);
      sp.sy.t = clamp((I.lookY || 0) / dt * 0.000022, -0.038, 0.038);
      /* what the body does to the hands: acceleration in view space, smoothed */
      const ax = clamp((vx - vel.x) / dt, -70, 70), ay = clamp((vy - vel.y) / dt, -70, 70), az = clamp((vz - vel.z) / dt, -70, 70);
      vel.x = vx; vel.y = vy; vel.z = vz;
      t1.set(ax * V.rgt.x + az * V.rgt.z, ay, ax * V.fwd.x + az * V.fwd.z);
      acc.lerp(t1, follow(22, dt));
      const side = vx * V.rgt.x + vz * V.rgt.z, air = p.grounded || p.wallrun ? 0 : 1;
      sp.wx.t = clamp(-acc.x * 0.0009 - side * 0.0011, -0.032, 0.032);
      sp.wz.t = clamp(acc.z * 0.0007, -0.022, 0.032);
      sp.wy.t = clamp(-vy * 0.0016 * air - acc.y * 0.00016 * (1 - air), -0.03, 0.032);        /* sags a little going up, floats up falling */
      sp.wp.t = clamp(-vy * 0.0055 * air, -0.055, 0.06);
      sp.wq.t = clamp(acc.x * 0.0012, -0.05, 0.05);
      sp.wr.t = clamp(-side * 0.012 - acc.x * 0.0014, -0.17, 0.17);
      stepSprings(dt);
    } else if (sc) for (const k in sp) sp[k].x = sp[k].v = 0;

    if (twin) { updateTwin(dt, sc, w, d, name, t, anim, dipLin, melee, mant, speed, ads, grap, gs); return; }

    /* ---- where the gun is ---- */
    const sight = (m && m.anchors.sight) || [0, 0.07, 0.03], hip = d.hip, hx = hip[0] * Math.min(1, asp / 1.3);
    let x = hx + (-sight[0] - hx) * ads, y = hip[1] + (-sight[1] - hip[1]) * ads, z = hip[2] + (-d.aim - sight[2] - hip[2]) * ads;
    let rx = d.hipRot[0] * free, ry = d.hipRot[1] * free, rz = d.hipRot[2] * free;
    const pic = d.sightPic;                  /* opt-in: a chosen model point (the top of the front post) goes on the view axis, */
    if (pic) {                               /* `dist` ahead, with the gun a little nose-up so its rear drops out of the way */
      const c = Math.cos(pic.pitch), sn = Math.sin(pic.pitch), P = pic.point;
      x = hx + (-P[0] - hx) * ads; y = hip[1] + (-(P[1] * c - P[2] * sn) - hip[1]) * ads; z = hip[2] + (-pic.dist - (P[1] * sn + P[2] * c) - hip[2]) * ads;
      rx += pic.pitch * ads;
    }
    aimW = ads; aimArm = d.aimArm || null;
    const loose = 1 - ads * 0.95, walk = p.grounded && !p.sliding && !sc ? clamp(speed / 7, 0, 1.3) : 0, b = p.bob || 0;
    x += Math.sin(b) * 0.01 * walk * loose * bobK + sp.sx.x * 0.6 * free; y += -Math.abs(Math.cos(b)) * 0.012 * walk * loose * bobK + sp.sy.x * 0.5 * free;
    ry += sp.sx.x * 2.2 * free; rx += sp.sy.x * 1.8 * free; rz += sp.sx.x * 2.5 * free + Math.sin(b) * 0.022 * walk * loose * bobK;
    /* weight */
    x += sp.wx.x * free; y += (sp.wy.x + sp.dip.x * 0.6) * free; z += sp.wz.x * (1 - ads * 0.6);
    rx += (sp.wp.x + sp.nod.x * 0.5 + sp.dip.x * 0.8) * loose; ry += sp.wq.x * free; rz += sp.wr.x * free;
    if (!sc) {
      const T = clock;
      rz += (p.tilt || 0) * 1.4 * free;
      /* breathing at rest */
      const br = w8.still * loose;
      x += br * 0.0017 * Math.sin(T * 0.83); y += br * 0.0036 * Math.sin(T * 1.72);
      rx += br * 0.0085 * Math.sin(T * 1.72 + 0.9); rz += br * 0.007 * Math.sin(T * 0.83 + 1.7); ry += br * 0.004 * Math.sin(T * 0.61);
      /* a faint tremor, always: nobody holds a gun perfectly still */
      const tr = (1 - ads * 0.8) * shakeK;
      x += tr * 0.00035 * (Math.sin(T * 12.7) + 0.6 * Math.sin(T * 21.3 + 1)); y += tr * 0.0004 * (Math.sin(T * 15.9 + 2) + 0.6 * Math.sin(T * 8.3));
      /* floating in the air (a wall run and a swing too): a slow wobble that never comes to rest, a fifth of it aimed */
      const fl = w8.air * (1 - ads * 0.8);
      x += fl * (0.0042 * Math.sin(T * 9.9 + 1) + 0.0022 * Math.sin(T * 4.3)); y += fl * (0.0044 * Math.sin(T * 15.7) + 0.0026 * Math.sin(T * 6.1 + 0.5));
      rz += fl * (0.012 * Math.sin(T * 15.7 + 2) + 0.012 * Math.sin(T * 5.3)); rx += fl * 0.011 * Math.sin(T * 13.1 + 1); ry += fl * 0.009 * Math.sin(T * 7.7);
      y += sp.hop.x * (1 - ads * 0.8); rx += sp.hop.x * 1.6 * (1 - ads * 0.8);             /* up on take-off, down and once back on landing */
      /* wind at speed */
      const wind = clamp((Math.hypot(vx, vy, vz) - 12) / 10, 0, 1) * (1 - ads * 0.85) * shakeK;
      if (wind > 0) {
        x += wind * 0.0022 * (Math.sin(T * 57) + 0.5 * Math.sin(T * 37 + 1)); y += wind * 0.0022 * (Math.sin(T * 49 + 2) + 0.5 * Math.sin(T * 29));
        rz += wind * 0.014 * Math.sin(T * 44); rx += wind * 0.008 * Math.sin(T * 53 + 1);
      }
    }
    if (!sc && name) {                                                     /* never a dead hold while it is handled */
      const hk = (name === 'inspect' ? 1.6 : 0.5) * free, T = clock;
      x += hk * 0.0035 * Math.sin(T * 2.7); y += hk * 0.0045 * Math.sin(T * 3.4 + 1);
      rx += hk * 0.022 * Math.sin(T * 2.2 + 2); ry += hk * 0.045 * Math.sin(T * 1.7); rz += hk * 0.035 * Math.sin(T * 2.9 + 0.5);
    }
    const s = w8.sprint * free, sl = w8.slide * loose;
    x -= 0.05 * s + 0.02 * sl; y -= 0.035 * s + 0.015 * sl; z += 0.03 * s;
    rx -= 0.22 * s; ry += 0.62 * s; rz += 0.3 * s + 0.38 * sl;
    x += s * bobK * 0.018 * Math.sin(b); y += s * bobK * 0.012 * Math.sin(b * 2); rz += s * bobK * 0.07 * Math.sin(b);       /* the pump of a run */
    x -= 0.025 * w8.wall * free; rz += 0.2 * w8.wall * loose;
    /* a wall on the gun side: the gun rolls away from it and comes in toward the middle, the arm shivering with the scrape */
    const wr = smooth(w8.wallR), give = (1 - smooth(action)) * free;
    if (wr > 0) {
      rz -= wr * (0.2 * w8.wall * loose + (sc ? 0 : (p.tilt || 0) * 1.4 * free));        /* (the lean above would cancel it) */
      const on = wr * give, T = clock;
      x -= 0.062 * on; y += 0.006 * on; rz += 0.17 * on; ry += 0.1 * on;
      const sh = on * shakeK;
      x += sh * 0.0017 * (Math.sin(T * 47) + 0.6 * Math.sin(T * 29 + 1)); y += sh * 0.0019 * (Math.sin(T * 39 + 2) + 0.5 * Math.sin(T * 23));
      rz += sh * 0.008 * Math.sin(T * 33);
    }
    z += sp.kz.x; rx += sp.kp.x; rz += sp.kr.x; x += sp.jx.x; y += sp.kp.x * 0.02 * free;
    /* put the gun away: swap, mantle, punch, grapple */
    y -= 0.3 * dip; rx -= 0.8 * dip; rz += 0.25 * dip; x += 0.03 * dip;
    const mw = climb.w * give;                                /* one hand on the ledge: the other cants the gun inward and keeps it up */
    x -= 0.012 * mw; y -= (0.008 + 0.012 * Math.sin(Math.PI * climb.k)) * mw; rz += 0.52 * mw; rx += 0.05 * mw; ry += 0.06 * mw;
    const aside = smooth(Math.max(w8.melee, w8.grapple * 0.6 * free));
    x += 0.075 * aside; y -= 0.05 * aside; rz -= 0.3 * aside; ry -= 0.22 * w8.melee; z += 0.035 * w8.melee;

    /* scripted gun offset (with a short blend whenever the animation changes) */
    gOff.set(0, 0, 0); gRot.set(0, 0, 0);
    if (anim && anim.gun) { vec(anim.gun, t, 1, gOff); vec(anim.gun, t, 2, gRot); }
    const key = idx + ':' + name, changed = key !== lastKey;
    lookNow = !!anim;
    if (changed) {
      if (sc) { gFix.set(0, 0, 0); rFix.set(0, 0, 0); for (const S of 'RL') { hand[S].off.set(0, 0, 0); hand[S].valid = false; } fixT = 9; }
      else if (lastKey.split(':')[0] === String(idx)) { gFix.copy(gLast).sub(gOff); rFix.copy(rLast).sub(gRot); fixT = 0; }
      else { gFix.set(0, 0, 0); rFix.set(0, 0, 0); for (const S of 'RL') { hand[S].fresh = true; hand[S].valid = false; } }
      /* an action that ends settles */
      if (!sc && !name && lastKey && lastKey.split(':')[1] && lastKey.split(':')[0] === String(idx)) { sp.dip.v -= 0.09; sp.nod.v += 0.25; sp.wr.v += 0.25; }
      lastT = 0;
    }
    /* what was left over from the last animation dies away without a jerk (it starts and ends at rest) */
    const rest = fixT < 1 ? (1 + 15 * fixT) * Math.exp(-15 * fixT) : 0;
    gOff.addScaledVector(gFix, rest); gRot.addScaledVector(rFix, rest); gLast.copy(gOff); rLast.copy(gRot);
    /* aimed, the sight stays on the middle of the screen: the handling happens under it */
    trackNow = null;
    if (!anim && (!sc || sc.name === 'fire')) { const f = fireTrack(d, m); if (f && cyc < f.dur) trackNow = f; }
    gun.position.set(x + gOff.x * free, y + gOff.y * free, z + gOff.z * free);
    gun.rotation.set(rx + gRot.x * free, ry + gRot.y * free, rz + gRot.z * free, 'YXZ');

    /* loading must happen in the picture: when the breech swings off to the side, bring the whole gun back */
    if (anim && anim.carry && m && m.anchors.magwell) {
      const at = m.anchors.magwell;
      t1.set(at[0], at[1], at[2]).applyEuler(gun.rotation).add(gun.position);
      const half = -t1.z * 0.466 * asp, over = t1.x - half * 0.3;
      if (over > 0) {
        const k = smooth(t / 0.45) * smooth((anim.dur - t) / 0.45) * free;
        gun.position.x -= Math.min(0.2, over) * k;
        gun.position.z -= Math.min(0.09, over * 0.7) * k;
      }
    }

    const ft = trackNow;
    if (ft && ft.gun) { gun.position.addScaledVector(vec(ft.gun, cyc, 1, t1), free); vec(ft.gun, cyc, 2, t1); gun.rotation.x += t1.x * free; gun.rotation.y += t1.y * free; gun.rotation.z += t1.z * free; }

    /* ---- moving parts ---- */
    let partsKey = idx * 37;
    if (m) {
      const locked = !!d.lock && !sc && (ws.slideLocked !== undefined ? ws.slideLocked && idx === ws.index : ws.mag[idx] === 0);
      const back = cyc < 0.028 ? 1 : clamp(1 - (cyc - 0.028) / 0.06, 0, 1);
      for (const n in m.parts) { K.pose(m, n, 0); m.parts[n].node.visible = true; }
      if (d.action && m.parts[d.action]) K.pose(m, d.action, locked ? 1 : d.cycles === false ? 0 : back);
      K.pose(m, 'catch', locked ? 1 : 0);
      K.pose(m, 'hammer', cyc < 0.09 ? 1 - cyc / 0.09 : 0);
      K.pose(m, 'trigger', (I.fire && trigName(m) === 'trigger') || cyc < 0.08 ? 1 : 0);          /* C15: of two blades, only the one the finger is on (the front one came back by itself, into the finger on its way to the rear) */
      if (anim) {
        for (const n in anim.parts) {
          let v = num(anim.parts[n], t, n === 'mag');
          if (n === 'mag' && v > 1.2) v = 1.2 + (v - 1.2) * 0.3;       /* the hand that fetches the next one stays near the picture */
          K.pose(m, n, v);
        }
        for (const n in anim.hide) if (m.parts[n]) m.parts[n].node.visible = !(t > anim.hide[n][0] && t < anim.hide[n][1]);
      }
      if (ft && ft.parts) for (const n in ft.parts) K.pose(m, n, num(ft.parts[n], cyc));
      let n = 1;
      for (const k in m.parts) { const pt = m.parts[k]; partsKey += (pt.v * 7 + (pt.node.visible ? 0 : 3)) * n; n += 1.37; }
      const rl = !!ws.reload, ch = ws.charge || 0;
      K.light(m, 'coil', 0.2 + 0.8 * ch); K.light(m, 'charge', ch >= 1 ? 1 : 0.15 + 0.7 * ch);
      K.light(m, 'ready', !rl && ws.mag[idx] > 0 ? 1 : 0.12);
    }
    gun.updateMatrixWorld(true);
    if (anim && m && !sc && t > lastT) for (const e of anim.ev || []) if (e[0] > lastT && e[0] <= t) {
      if (e[1] === 'drop') dropPart(m, e[2], 'mag'); else if (e[1] === 'shell') dropPart(m, e[2], 'shell');
    }
    lastT = t;

    /* ---- hands: the wish ---- */
    shapeNow = m ? shapes[idx] : null;
    heldIndex = idx;
    handFromTrack('R', (anim && anim.R) || (ft && ft.R) || REST.R, anim ? t : cyc, m, d);
    handFromTrack('L', (anim && anim.L) || (ft && ft.L) || REST.L, anim ? t : cyc, m, d);
    const fingerKeys = anim ? anim.fingers : ft && ft.fingers;
    for (const S of 'RL') {
      const h = hand[S];
      h.fk = (fingerKeys && fingerKeys[S]) || null; h.fkT = anim ? t : cyc;
      /* on a track the hand IS where the track says, in gun space (no lag beside a moving part); only a change of animation
         is blended, also in gun space */
      rel.copy(h.p); gun.worldToLocal(rel); relQ.copy(gun.quaternion).invert().multiply(h.q);
      if (changed && !sc && lastKey && !h.fresh) { h.off.copy(h.r0).sub(rel); h.from.copy(h.rq0); h.blendT = 0; }
      if (!sc && h.blendT < 1) {
        h.blendT += dt;
        const f = (1 + 16 * h.blendT) * Math.exp(-16 * h.blendT);
        rel.addScaledVector(h.off, f); relQ.slerp(h.from, Math.min(1, f));
        h.p.copy(rel); gun.localToWorld(h.p);
        h.q.copy(gun.quaternion).multiply(relQ);
      }
      h.r0.copy(rel); h.rq0.copy(relQ); h.fresh = !!sc;
    }
    lastKey = key;
    /* movement kit on top */
    lift = melee < 0 ? climb.w * smooth(climb.k) : 0;
    overQ('L', climb.w, climb.p, climb.q, 'flat');
    over('L', w8.vault, -0.16, -0.14 - 0.03 * Math.sin(vaultT * 9), -0.42, 0.1, -0.15, -1.45, 'flat');
    const brace = w8.brace * (1 - climb.w);
    const onWall = brace > 0.001 && !sc ? wallHand(brace, dt) : (wallAt.k = 0);
    const g = w8.grapple;
    if (g > 0.001) {
      let gx = 0, gy = 0;
      if (!sc && gs && gs.phase !== 'idle' && toView(gs.ax, gs.ay, gs.az, t3)) { gx = clamp(t3.x / -t3.z, -0.6, 0.6); gy = clamp(t3.y / -t3.z, -0.4, 0.5); }
      over('L', g, -0.13 + gx * 0.09, -0.085 + gy * 0.1 + 0.004 * Math.sin(clock * 31) * g, -0.5 - 0.04 * Math.sin(clamp(g, 0, 1) * Math.PI), 0.08 + gy * 0.5, -0.08 - gx * 0.6, -1.4, 'fist');
    }
    hand.L.fist = false;
    if (melee >= 0) punchHand(melee, !sc);
    /* a wrist turns only so fast: in a punch and over a ledge the pose follows at 0.35 rad a frame */
    if (melee >= 0 || mant > 0 || climb.w > 0.001) turnT = 0.3; else turnT -= dt;
    for (const S of 'RL') {
      const h = hand[S];
      if (!sc && dt > 0 && turnT > 0 && h.seenQ) {
        /* (a punch is faster than any other turn of the wrist: the fist must have rolled over by the time it lands) */
        const a = h.wasQ.angleTo(h.q), fast = S === 'L' && melee >= 0 && melee < 0.4, most = fast ? Math.min(0.62, 37 * dt) : Math.min(0.34, 21 * dt);
        if (a > most) { fromQ.copy(h.wasQ).slerp(h.q, most / a); h.q.copy(fromQ); }
      }
      h.wasQ.copy(h.q); h.seenQ = !sc;
    }
    /* hands off the gun still live with the body */
    if (!sc) for (const S of 'RL') {
      const h = hand[S], f = h.free * (melee >= 0 ? 0.25 : 1) * loose;
      h.p.x += f * (sp.wx.x * 0.5 + 0.003 * Math.sin(clock * 2.3 + h.sx)); h.p.y += f * (sp.dip.x * 0.4 + 0.004 * Math.sin(clock * 3.1 + h.sx * 2));
      h.snug = !anim && !h.free;
    }
    if (sc) for (const S of 'RL') hand[S].snug = !anim && !hand[S].free;

    /* trigger discipline: onto the trigger in 60 ms when it is pulled (at once on the shot itself) and while aimed,
       back along the frame 0.4 s after the last round */
    if (sc) discipline = sc.name === 'fire' ? 0 : 1;
    else {
      const want = (!name || (ws.reload && cyc < 0.16)) && melee < 0;                    /* C20: the finger lives on the trigger; only work on the gun takes it off */
      onTrig = clamp(onTrig + (want ? dt / 0.06 : -dt / 0.16), 0, 1);
      discipline = 1 - smooth(onTrig);
    }

    /* ---- hands: the fit ---- */
    if (shapeNow) C.sync(shapeNow, gun);
    carryNow.length = 0;
    let soon = false;
    if (anim && anim.carry && m) for (const n in anim.carry) {
      const pt = m.parts[n], c = num(anim.carry[n], t);
      if (pt && c <= 0.001 && num(anim.carry[n], t + 0.12) > 0.001) soon = true;       /* about to be in the hand: it opens first */
      if (!pt || c <= 0.001) continue;
      if (climb.w > 0.2) pt.node.visible = false;                /* the hand is busy with the ledge: the piece waits out of sight */
      else carryNow.push({ pt, w: clamp(c, 0, 1), n });
    }
    if (VM.arms) {
      /* a piece held firmly cannot push the hand that holds it (the fingers still close on it); while it is going home it can */
      for (const c of carryNow) if (shapeNow && c.w > 0.98) for (const q of shapeNow) if (q.name === c.n) q.on = false;
      nOther = 0;
      fitHand(hand.R, dt, partsKey, 0, null);
      nOther = handBalls('R', other);
      for (let i = 0; i < nOther; i++) other[i * 4 + 3] *= 0.9;
      const reach = melee >= 0 ? 0.09 * w8.melee : 0;
      hand.L.aloft = (climb.w > 0.97 || onWall > 0.9) && melee < 0 && w8.grapple < 0.01;
      hand.L.pre = soon && dt > 0;
      fitHand(hand.L, dt, partsKey, reach, carryNow.length ? carry : null);
      K.pose(VM.arms, 'claw', sc ? (g > 0.6 ? 1 : 0) : grap ? 1 : 0);
      K.pose(VM.arms, 'prongs', (sc ? g > 0.3 : grap) ? 1 : 0);                        /* the folding launcher, if the arms have one */
    }

    /* fully aimed through a telescopic sight: the view is the glass, so the gun and arms fade out of the way */
    let scoped = 0;
    if (!sc) scoped = ws.scoped !== undefined ? (d.scope || (w.ads && w.ads.scope) ? clamp(ws.scoped, 0, 1) : 0) : d.scope && !name ? smooth((ads - 0.8) / 0.19) : 0;
    fade(1 - scoped);
    effects(dt, m, d, 1 - scoped);
  };
  let shown = 1;
  function fade(k) {
    gun.visible = k > 0.02;
    if (gunL && twin) gunL.visible = k > 0.02;
    if (VM.arms) VM.arms.group.visible = k > 0.02;
    if (Math.abs(k - shown) < 0.004) return;
    shown = k;
    for (const m of mats) { m.transparent = k < 0.996 || m.userData.t0; m.opacity = k < 0.996 ? k * m.userData.o0 : m.userData.o0; }   /* back to each material's own values */
  }

  /* Where the muzzle is in the WORLD (for tracers, rockets and light): the same pixel as the drawn muzzle. */
  VM.muzzleWorld = function (out, which) {
    const idx = G.ws.index, m = VM.models[idx];
    if (!gun || !W.camera) { const e = G.view.eye; out.x = e.x; out.y = e.y - 0.15; out.z = e.z; return out; }
    if (gunL && idx === 0 && G.ws.akimbo && twin) {                /* the pair: the gun that fires (0 right, 1 left; default the next one) */
      const g = TW[(which === undefined ? G.ws.side : which) ? 1 : 0];
      g.grp.updateMatrixWorld(true);
      if (anchor(g.m, 'muzzle', t1)) return toWorld(t1, out);
    }
    gun.updateMatrixWorld(true);
    const side = G.WEAPONS[idx].id === 'shotgun' ? (G.ws.barrel ? 'muzzleR' : 'muzzleL') : 'muzzle';
    if (!anchor(m, side, t1) && !anchor(m, 'muzzle', t1)) t1.set(0.14, -0.1, -0.7);
    return toWorld(t1, out);
  };
  /* The left wrist launcher in the world (the grapple rope starts there). */
  VM.handWorld = function (out) {
    const a = VM.arms;
    if (!a || !W.camera) return VM.muzzleWorld(out);
    if (a.spec.hook) a.spec.hook(a, t1); else t1.copy(hand.L.p);
    return toWorld(t1, out);
  };

  /* ---------- the clipping meter ---------- */
  const meterBalls = new Float32Array(CAP * 4);
  /* for the frame on screen: how far each hand reaches into the gun, in metres */
  VM.clip = function () {
    const out = { max: 0, worst: [] };
    if (!gun || !VM.arms || !gun.visible) return out;
    const idx = VM.models.findIndex((m) => m && m.group.visible);
    if (idx < 0) return out;
    VM.scene.updateMatrixWorld(true);
    C.sync(shapes[idx], gun);
    const two = !!(gunL && gunL.visible && idx === 0);              /* the pair: each hand against each gun */
    if (two) C.sync(shapesL, gunL);
    for (const S of 'RL') {
      const n = handBalls(S, meterBalls);
      let deep = 0, at = -1;
      for (let i = 0; i < n * 4; i += 4) {
        let d = C.meter(shapes[idx], meterBalls[i], meterBalls[i + 1], meterBalls[i + 2], meterBalls[i + 3], gun.matrixWorld);
        if (two) d = Math.max(d, C.meter(shapesL, meterBalls[i], meterBalls[i + 1], meterBalls[i + 2], meterBalls[i + 3], gunL.matrixWorld));
        if (d > deep) { deep = d; at = i / 4; }
      }
      const list = PALM[S].filter((q) => !q.knuckle).concat(CHAIN[S][0].map((c) => c.q), CHAIN[S][1].map((c) => c.q), CHAIN[S][2].map((c) => c.q));
      const node = at >= 0 && list[at] ? list[at].node : null;
      out.worst.push({ hand: S, depth: deep, sphere: at, part: Object.keys(VM.arms.parts).find((n) => VM.arms.parts[n].node === node) || '' });
      if (deep > out.max) out.max = deep;
    }
    out.worst.sort((a, b) => b.depth - a.depth);
    return out;
  };
  const DUR = { idle: 1, fire: 0.12, swap: 0.4, raise: 0.2, lower: 0.2, mantle: 0.6, vault: 0.4, melee: 0.4, grapple: 0.4 };
  /* the worst of a whole animation of the gun in hand: 'idle' 'fire' 'reload' 'reloadEmpty' 'inspect' 'melee' 'swap' 'mantle' 'grapple' */
  VM.clipScan = function (name, samples) {
    const n = Math.max(2, samples || 24), a = animOf(G.ws.index, name), dur = a ? a.dur : DUR[name] || 1;
    const out = { max: 0, at: 0, hand: '', dur };
    for (let i = 0; i < n; i++) {
      const t = dur * i / (n - 1);
      VM.scrub(name, t);
      const c = VM.clip();
      if (c.max > out.max) { out.max = c.max; out.at = t; out.hand = c.worst[0].hand; }
    }
    VM.scrub(null);
    return out;
  };

  /* ---------- for graders and tests ---------- */
  VM.anims = function () {
    const i = G.ws.index, list = [];
    for (const n of ['reload', 'reloadEmpty', 'inspect']) { const a = animOf(i, n); if (a) list.push({ name: n, dur: a.dur }); }
    for (const [n, dur] of [['fire', 0.12], ['raise', 0.2], ['lower', 0.2], ['mantle', 0.6], ['vault', 0.4], ['melee', 0.4], ['grapple', 0.4]]) list.push({ name: n, dur });
    return list;
  };
  VM.scrub = function (name, t) {
    if (!name) { scrub = null; lastKey = ''; for (const k in w8) w8[k] = 0; punch.on = false; return; }
    scrub = { name, t: t || 0 };
    punch.on = false;
    VM.update(0);
  };
})();
