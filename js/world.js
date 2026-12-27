'use strict';
/* Scrap Storm: the two places you fight in, the yard and the duel arena. Map grids, collision, ray casting, path flow field, renderer, skies and scenery. */
(function () {
  const SS = window.SS;
  const CELL = 4, N = 17, HALF = (N * CELL) / 2, TIER = 2.4;

  /* One letter per 4 m cell. # the yard wall: three stacked containers (7.2) under a tall mesh fence. F the walls of the
     kick alley: two containers (4.8) under a mesh screen. T two containers (4.8), c one (2.4), b a concrete block (1.2),
     . open ground.
     The yard is laid out for the movement: a kick alley (the two F lines, 4 m apart and 24 m long) that ends at a deck;
     beside each of the four 4.8 perches a staircase of 1.2, 2.4, 4.8; a 24 m run wall on the east side with 8 m of open lane
     beside it; 8 m or more round the outside for the big one, and nothing tall next to the fence. */
  const MAP = [
    '#################',
    '#...............#',
    '#.c........b..c.#',
    '#..TTTcb.TT.....#',
    '#..TTT....c.T.b.#',
    '#.b.....c.b.T...#',
    '#..F.F......T..c#',
    '#..F.F.b....T...#',
    '#..F.F......T.c.#',
    '#.cF.F......T...#',
    '#..F.F.b.b..c...#',
    '#..F.F......b...#',
    '#.......TTcb..c.#',
    '#.c...c.........#',
    '#..........c..c.#',
    '#...............#',
    '#################'
  ];
  /* HEIGHTS is what you see and what shots, ropes and sight lines hit. The fence and the alley screens are see-through
     but solid to bodies, and so tall that nothing (jump, hook, wall kick) ever stands on them. */
  const HEIGHTS = { '#': 7.2, F: 4.8, T: 4.8, c: TIER, b: 1.2, '.': 0 };
  const SOLID = 40, FENCE_TOP = 14.4, SCREEN_TOP = 9.6;
  /* no body rises past this: a wall as tall as the fence could otherwise be laddered (bounce, double jump, bounce) */
  const CEIL = 15;

  const W = SS.world = { CELL, N, HALF, hit: { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 }, freeCells: [] };
  const H = new Float32Array(N * N), V = new Float32Array(N * N);   /* H: collision height, V: drawn (ray) height */
  const midX = (c) => c * CELL - HALF + CELL / 2;

  /* The duel arena (contract 19.4, 19.10): Lantern Cross, an open crossing. Two boulevards (a 12 m road between 4 m
     pavements) meet in an open square, 44 x 44 m between the fronts, the same after a half turn about the middle.
     # the tall fronts (14.4, solid: nobody gets on top); they fill the four far corners, so the floor is a broad plus. T the one-storey shop row that wraps each corner in
     front of them (4.8): its flat roof is the flank route from one street to the next. c a bus (2.4, two cells) parked
     across a street with its tail against the shops. Nothing else fills a cell: cars, barriers and planters (1.2) are in
     EXTRAS, and so is the poster wall of a bus shelter (2.4) at the north and the south street end. You come back out on
     the road, facing down it (SPAWNS, further down).
     x is outside the fronts. North half first; the south half is the north half turned round.
     44 m and not 52: js/player.js sets a body that is more than 22 m from the middle back inside (its playHalf). */
  const NORTH = [
    '##.......##',
    '##Tcc...T##',
    'TTT.....TT.',
    '...........',
    '...........',
    '...........'
  ];
  const ARENA = NORTH.concat(NORTH.slice(0, 5).reverse().map((row) => row.split('').reverse().join('')));
  const ARENA_MAP = [];
  for (let r = 0; r < N; r++) {
    let row = '';
    for (let c = 0; c < N; c++) {
      const i = c - 3, j = r - 3;
      row += i >= 0 && j >= 0 && i < 11 && j < 11 ? ARENA[j][i] : i >= -1 && j >= -1 && i <= 11 && j <= 11 ? '#' : 'x';
    }
    ARENA_MAP.push(row);
  }
  const ARENA_HEIGHTS = { x: 0, '#': 14.4, P: 9.6, V: 9.6, U: 7.2, T: 4.8, c: TIER, b: 1.2, '.': 0 };

  /* everything the rules need to know about a layout, made once at load */
  function plan(map, heights, solid, lane, glazed) {
    const h = new Float32Array(N * N), v = new Float32Array(N * N), free = [], win = new Uint8Array(N * N);
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const ch = map[r][c];
      v[r * N + c] = heights[ch];
      h[r * N + c] = solid.indexOf(ch) >= 0 ? SOLID : heights[ch];
      if (ch === '.') free.push({ c, r, x: midX(c), z: midX(r), lane: lane(c, r) });
      if (ch === glazed) win[r * N + c] = 1;
    }
    return { map, heights, h, v, free, lane, win };
  }
  /* lane: the kick alley and its run-up, where nothing that blocks a slide should be set down */
  const PLANS = {
    yard: plan(MAP, HEIGHTS, '#F', (c, r) => c === 4 && r >= 5),
    arena: plan(ARENA_MAP, ARENA_HEIGHTS, '#x', () => false, 'c')     /* no kick alley here: nothing is a lane; 'c' has windows */
  };
  H.set(PLANS.yard.h); V.set(PLANS.yard.v);
  W.freeCells = PLANS.yard.free;
  /* The arena's buses have a truly open window band. Bodies are stopped by the whole cell (H), but shots, ropes and
     sight lines only by the panels below the sills and by the roof: between WIN_LO and WIN_HI they pass through. */
  const WIN_LO = 1.2, WIN_HI = 2.2;
  let win = PLANS.yard.win;

  /* The city's smaller solids, inside a cell. Each is a column from its foot up to y1 on top of whatever its cell holds:
     it stops bodies, shots, ropes and sight lines like the cell does. Low cover in the streets (1.2: a standing player's
     head and chest show over it), one vent on each roof, and the two fire-escape landings beside the roofs that no bus
     leads up to. [kind, x, z, size x, size z, foot, top]; written for the north half, the south half is the same turned round. */
  const EXTRAS = [];
  for (const a of [['car', 5.6, -15.2, 4, 1.9, 0, 1.2], ['car', 16.5, 6.6, 4, 1.9, 0, 1.2],
    ['barrier', 13.5, -3.5, 0.7, 3.2, 0, 1.2], ['planter', 7.6, -7.6, 2.2, 2.2, 0, 1.2], ['shelter', 6, -20.2, 0.4, 3.6, 0, 2.4],
    ['vent', -20, -12, 1.6, 1.6, 4.8, 6], ['vent', 12, -16, 1.6, 1.6, 4.8, 6],
    ['step', 13.65, -9.4, 1.3, 1.2, 0, 1.6], ['step', 14.95, -9.4, 1.3, 1.2, 0, 3.2]]) {
    for (const s of [1, -1]) {
      const x = a[1] * s, z = a[2] * s;
      EXTRAS.push({ kind: a[0], x, z, s, sx: a[3], sz: a[4], y0: a[5], y1: a[6], x0: x - a[3] / 2, x1: x + a[3] / 2, z0: z - a[4] / 2, z1: z + a[4] / 2 });
    }
  }
  const NONE = [];
  let extras = NONE, city = false;

  W.setCellHeight = (c, r, h) => { if (c >= 0 && r >= 0 && c < N && r < N) H[r * N + c] = V[r * N + c] = h; };   /* TEST HOOK: changes collision only, not the picture */
  const cellH = W.cellH = (c, r) => (c < 0 || r < 0 || c >= N || r >= N ? 99 : H[r * N + c]);
  const toCell = W.toCell = (v) => Math.floor((v + HALF) / CELL);
  W.heightAt = (x, z) => {
    let h = cellH(toCell(x), toCell(z));
    for (let i = 0; i < extras.length; i++) { const b = extras[i]; if (b.y1 > h && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) h = b.y1; }
    return h;
  };

  /* A flyer climbs over containers instead of bumping into them. Its own code sets y every tick, so the lift is kept
     beside it and eased. */
  function liftFlyer(pos, rad) {
    const look = rad + 1.8;
    let h = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const v = cellH(toCell(pos.x + dc * look), toCell(pos.z + dr * look));
      if (v < FENCE_TOP && v > h) h = v;               /* a fence is not something to climb over */
    }
    const want = h + 0.7 > pos.y ? h + 0.7 : 0;
    const from = pos._lift || pos.y;
    pos._lift = from + SS.clamp((want || pos.y) - from, -0.06, 0.11);
    if (pos._lift > pos.y) pos.y = pos._lift;
  }

  /* Push a circle out of every solid cell taller than minH. */
  W.resolveCircle = function (pos, rad, minH) {
    if (pos.fly && pos.y > 0.6) { liftFlyer(pos, rad); minH = pos.y - 0.25; }
    else if (pos.y > CEIL && pos.vy > 0) pos.vy = 0;
    const c0 = toCell(pos.x), r0 = toCell(pos.z);
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const c = c0 + dc, r = r0 + dr;
      if (cellH(c, r) <= minH) continue;
      const minX = c * CELL - HALF, minZ = r * CELL - HALF;
      pushOut(pos, rad, minX, minX + CELL, minZ, minZ + CELL, minH);
    }
    for (let i = 0; i < extras.length; i++) { const b = extras[i]; if (b.y1 > minH) pushOut(pos, rad, b.x0, b.x1, b.z0, b.z1, minH); }
  };
  /* One circle out of one rectangle. A body whose middle is already inside leaves by the nearest face; in the city it must
     be a face with open ground beyond it, or two walls side by side throw it back and forth, 0.45 m every tick. */
  function pushOut(pos, rad, minX, maxX, minZ, maxZ, minH) {
    const nx = SS.clamp(pos.x, minX, maxX), nz = SS.clamp(pos.z, minZ, maxZ);
    const dx = pos.x - nx, dz = pos.z - nz, d2 = dx * dx + dz * dz;
    if (d2 >= rad * rad) return;
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2), push = (rad - d) / d;
      pos.x += dx * push; pos.z += dz * push;
      return;
    }
    let l = pos.x - minX, ri = maxX - pos.x, t = pos.z - minZ, b = maxZ - pos.z;
    if (city) {
      if (W.heightAt(minX - rad, pos.z) > minH) l += 1000;
      if (W.heightAt(maxX + rad, pos.z) > minH) ri += 1000;
      if (W.heightAt(pos.x, minZ - rad) > minH) t += 1000;
      if (W.heightAt(pos.x, maxZ + rad) > minH) b += 1000;
    }
    const m = Math.min(l, ri, t, b);
    if (m >= 1000) { toOpen(pos, rad, minH); return; }
    if (m === l) pos.x = minX - rad; else if (m === ri) pos.x = maxX + rad; else if (m === t) pos.z = minZ - rad; else pos.z = maxZ + rad;
  }

  /* solid on every side: straight to the nearest spot of open ground */
  function toOpen(pos, rad, minH) {
    let best = 1e9, bx = pos.x, bz = pos.z;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      if (cellH(c, r) > minH) continue;
      const x = SS.clamp(pos.x, c * CELL - HALF + rad, c * CELL - HALF + CELL - rad), z = SS.clamp(pos.z, r * CELL - HALF + rad, r * CELL - HALF + CELL - rad);
      const d = (x - pos.x) * (x - pos.x) + (z - pos.z) * (z - pos.z);
      if (d < best) { best = d; bx = x; bz = z; }
    }
    pos.x = bx; pos.z = bz;
  }

  /* Walk the grid along a ray. Returns W.hit (reused) for the first wall, block top or floor, or null. */
  W.raycast = function (ox, oy, oz, dx, dy, dz, maxT) {
    const h = gridCast(ox, oy, oz, dx, dy, dz, maxT);
    return extras.length ? extraCast(ox, oy, oz, dx, dy, dz, maxT, h) : h;
  };
  /* the small solids, nearer than whatever the grid found */
  function extraCast(ox, oy, oz, dx, dy, dz, maxT, found) {
    let best = found ? found.t : maxT, hit = found;
    for (let i = 0; i < extras.length; i++) {
      const b = extras[i];
      let t0 = 0, t1 = best, axis = 0;
      if (dx !== 0) { const a = ((dx > 0 ? b.x0 : b.x1) - ox) / dx, z = ((dx > 0 ? b.x1 : b.x0) - ox) / dx; if (a > t0) { t0 = a; axis = 1; } if (z < t1) t1 = z; }
      else if (ox <= b.x0 || ox >= b.x1) continue;
      if (dz !== 0) { const a = ((dz > 0 ? b.z0 : b.z1) - oz) / dz, z = ((dz > 0 ? b.z1 : b.z0) - oz) / dz; if (a > t0) { t0 = a; axis = 3; } if (z < t1) t1 = z; }
      else if (oz <= b.z0 || oz >= b.z1) continue;
      if (dy !== 0) { const a = ((dy > 0 ? 0 : b.y1) - oy) / dy, z = ((dy > 0 ? b.y1 : 0) - oy) / dy; if (a > t0) { t0 = a; axis = 2; } if (z < t1) t1 = z; }
      else if (oy <= 0 || oy >= b.y1) continue;
      if (t0 >= t1 || t0 >= best) continue;
      best = t0; hit = W.hit;
      hit.t = t0; hit.x = ox + dx * t0; hit.y = oy + dy * t0; hit.z = oz + dz * t0;
      hit.nx = axis === 1 ? (dx > 0 ? -1 : 1) : 0; hit.ny = axis === 2 || axis === 0 ? 1 : 0; hit.nz = axis === 3 ? (dz > 0 ? -1 : 1) : 0;
    }
    return hit;
  }
  function gridCast(ox, oy, oz, dx, dy, dz, maxT) {
    let c = toCell(ox), r = toCell(oz);
    const stepC = dx > 0 ? 1 : -1, stepR = dz > 0 ? 1 : -1;
    const invX = dx !== 0 ? 1 / dx : 0, invZ = dz !== 0 ? 1 / dz : 0;
    let tMaxX = dx !== 0 ? (((dx > 0 ? c + 1 : c) * CELL - HALF) - ox) * invX : Infinity;
    let tMaxZ = dz !== 0 ? (((dz > 0 ? r + 1 : r) * CELL - HALF) - oz) * invZ : Infinity;
    const tDX = dx !== 0 ? Math.abs(CELL * invX) : Infinity, tDZ = dz !== 0 ? Math.abs(CELL * invZ) : Infinity;
    let tIn = 0, axis = -1;
    const hit = W.hit;
    for (let i = 0; i < 80; i++) {
      if (c < 0 || r < 0 || c >= N || r >= N) return null;
      const tOut = Math.min(tMaxX, tMaxZ, maxT), h = V[r * N + c];
      let t = -1, nx = 0, ny = 0, nz = 0;
      if (h > 0) {
        const ya = oy + dy * tIn, glazed = win[r * N + c] === 1 && Math.abs(h - TIER) < 0.01;   /* V holds floats */
        if (ya < h && !(glazed && ya >= WIN_LO && ya < WIN_HI)) { t = tIn; if (axis === 0) nx = -stepC; else if (axis === 1) nz = -stepR; else ny = 1; }
        else if (ya >= h) { if (oy + dy * tOut < h) { t = (h - oy) / dy; ny = 1; } }
        else if (dy < 0) { if (oy + dy * tOut < WIN_LO) { t = (WIN_LO - oy) / dy; ny = 1; } }        /* down onto the sill inside */
        else if (dy > 0) { if (oy + dy * tOut > WIN_HI) { t = (WIN_HI - oy) / dy; ny = -1; } }       /* up into the ceiling */
      }
      if (t < 0 && dy < 0) { const tf = -oy / dy; if (tf <= tOut) { t = tf; ny = 1; } }
      if (t >= 0) {
        if (t > maxT) return null;
        hit.t = t; hit.x = ox + dx * t; hit.y = oy + dy * t; hit.z = oz + dz * t; hit.nx = nx; hit.ny = ny; hit.nz = nz;
        return hit;
      }
      if (tOut >= maxT) return null;
      if (tMaxX < tMaxZ) { c += stepC; tIn = tMaxX; tMaxX += tDX; axis = 0; } else { r += stepR; tIn = tMaxZ; tMaxZ += tDZ; axis = 1; }
    }
    return null;
  }

  /* Clear line between two points? */
  W.los = function (ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 0.001) return true;
    return !W.raycast(ax, ay, az, dx / d, dy / d, dz / d, d - 0.05);
  };

  /* Flow field: every open cell knows how many steps it is from the target cell. Bots walk downhill. A target up on a
     container pulls them to the nearest open ground under it. */
  const dist = new Int16Array(N * N), queue = new Int16Array(N * N);
  let flowC = -1, flowR = -1, askC = -1, askR = -1;
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  W.computeFlow = function (x, z) {
    let tc = toCell(x), tr = toCell(z);
    if (cellH(tc, tr) > 0) {
      if (tc === askC && tr === askR) return;
      askC = tc; askR = tr;
      let best = 1e9;
      for (let i = 0; i < W.freeCells.length; i++) {
        const f = W.freeCells[i], d = (f.x - x) * (f.x - x) + (f.z - z) * (f.z - z);
        if (d < best) { best = d; tc = f.c; tr = f.r; }
      }
      if (cellH(tc, tr) > 0) return;
    } else { askC = askR = -1; }
    if (tc === flowC && tr === flowR) return;
    flowC = tc; flowR = tr;
    dist.fill(-1);
    let head = 0, tail = 0;
    dist[tr * N + tc] = 0; queue[tail++] = tr * N + tc;
    while (head < tail) {
      const idx = queue[head++], c = idx % N, r = (idx / N) | 0, d = dist[idx] + 1;
      for (let k = 0; k < 8; k++) {
        const c2 = c + NB[k][0], r2 = r + NB[k][1];
        if (cellH(c2, r2) > 0 || dist[r2 * N + c2] >= 0) continue;
        if (k >= 4 && (cellH(c2, r) > 0 || cellH(c, r2) > 0)) continue;
        dist[r2 * N + c2] = d; queue[tail++] = r2 * N + c2;
      }
    }
  };
  W.flowDir = function (x, z, tx, tz, out) {
    const c = toCell(x), r = toCell(z), here = cellH(c, r) > 0 ? -1 : dist[r * N + c];
    let bx = tx, bz = tz;
    if (here > 1) {
      let best = here;
      for (let k = 0; k < 8; k++) {
        const c2 = c + NB[k][0], r2 = r + NB[k][1];
        if (cellH(c2, r2) > 0) continue;
        if (k >= 4 && (cellH(c2, r) > 0 || cellH(c, r2) > 0)) continue;
        const d = dist[r2 * N + c2];
        if (d >= 0 && d < best) { best = d; bx = c2 * CELL - HALF + CELL / 2; bz = r2 * CELL - HALF + CELL / 2; }
      }
    }
    const dx = bx - x, dz = bz - z, len = Math.hypot(dx, dz) || 1;
    out.x = dx / len; out.z = dz / len;
    return out;
  };
  W.resetFlow = () => { flowC = flowR = askC = askR = -1; };
  /* steps to the current flow target from a point, -1 when there is no path (tests) */
  W.flowDist = (x, z) => (cellH(toCell(x), toCell(z)) > 0 ? -1 : dist[toCell(z) * N + toCell(x)]);

  /* A random open cell at least minD away from a point. */
  W.randomFree = function (px, pz, minD) {
    for (let i = 0; i < 40; i++) {
      const f = SS.pick(W.freeCells);
      if (Math.hypot(f.x - px, f.z - pz) >= minD) return f;
    }
    return SS.pick(W.freeCells);
  };

  /* ---------- drawing ---------- */
  function canvasTex(size, draw, repeat) {
    const cv = document.createElement('canvas'); cv.width = cv.height = size;
    draw(cv.getContext('2d'), size);
    const t = new THREE.CanvasTexture(cv);
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
    return t;
  }

  /* the look of the yard keeps its own dice, so it never changes the game's random numbers */
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const between = (a, b) => a + rnd() * (b - a);

  function makeTextures(maxAniso) {
    const T = {};
    const dots = (g, s, n, col, a, size) => {
      for (let i = 0; i < n; i++) { g.fillStyle = 'rgba(' + col + ',' + (rnd() * a) + ')'; g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * size, 1 + rnd() * size); }
    };
    /* painted steel: chips, rust patches, drip streaks and grime. Multiplies the container's own colour. */
    T.corr = canvasTex(512, (g, s) => {
      /* one picture is 4 m wide and 2.4 m tall (one container level): 128 px a metre across, 213 up */
      const X = (m) => m * 128, Y = (m) => s - m * 213;
      const rect = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
      rect('#dcdcdc', 0, 0, s, s);
      dots(g, s, 4200, '0,0,0', 0.13, 3); dots(g, s, 1600, '255,255,255', 0.25, 2);
      for (let k = 0; k < 18; k++) {
        const x = rnd() * s, y = k % 3 ? s - rnd() * 64 : rnd() * s, rad = 6 + rnd() * 24;
        for (let i = 0; i < 110; i++) {
          const a = rnd() * 6.28, d = rnd() * rnd() * rad;
          rect('rgba(' + (rnd() < 0.3 ? '80,44,24' : '140,88,52') + ',' + (0.18 + rnd() * 0.4) + ')', x + Math.cos(a) * d * 1.6, y + Math.sin(a) * d, 2 + rnd() * 4, 2 + rnd() * 4);
        }
      }
      for (let i = 0; i < 34; i++) {
        const x = rnd() * s, y = rnd() < 0.6 ? 26 : rnd() * s * 0.6, len = 50 + rnd() * 220;
        const gr = g.createLinearGradient(0, y, 0, y + len);
        gr.addColorStop(0, 'rgba(90,52,30,.45)'); gr.addColorStop(1, 'rgba(90,52,30,0)');
        g.fillStyle = gr; g.fillRect(x, y, 2 + rnd() * 4, len);
      }
      /* welded seams with a row of bolts, high and low */
      for (const m of [0.3, 2.2]) {
        rect('rgba(20,20,26,.6)', 0, Y(m), s, 5); rect('rgba(255,255,255,.55)', 0, Y(m) + 5, s, 3);
        for (let x = 12; x < s; x += 36) { rect('rgba(16,14,20,.75)', x, Y(m) - 13, 8, 9); rect('rgba(255,255,255,.7)', x + 1, Y(m) - 12, 3, 3); }
      }
      /* a bolted repair plate, and a block of stencil marks (no lettering) */
      const px = X(1.55), py = Y(1.15);
      rect('rgba(120,120,128,.45)', px, py, 108, 100); g.strokeStyle = 'rgba(20,18,24,.7)'; g.lineWidth = 3; g.strokeRect(px, py, 108, 100);
      for (const q of [[6, 6], [94, 6], [6, 86], [94, 86], [50, 6], [50, 86]]) rect('rgba(16,14,20,.8)', px + q[0], py + q[1], 8, 8);
      for (let i = 0; i < 7; i++) rect(i % 3 === 2 ? 'rgba(20,20,26,.6)' : 'rgba(255,255,255,.7)', X(2.9) + i * 17, Y(1.95), 11, 24);
      for (let i = 0; i < 11; i++) rect('rgba(255,255,255,.5)', X(2.9) + i * 11, Y(1.77), 7, 10);
      /* grime splashed up from the ground */
      const low = g.createLinearGradient(0, Y(0.7), 0, s);
      low.addColorStop(0, 'rgba(34,24,20,0)'); low.addColorStop(0.55, 'rgba(34,24,20,.28)'); low.addColorStop(1, 'rgba(34,24,20,.55)');
      g.fillStyle = low; g.fillRect(0, Y(0.7), s, s - Y(0.7));
      for (let i = 0; i < 700; i++) { const x = rnd() * s, m = rnd() * rnd() * 0.75; rect('rgba(28,20,18,' + (0.2 + rnd() * 0.4) + ')', x, Y(m), 2 + rnd() * 5, 2 + rnd() * 4); }
      g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 1.5;
      for (let i = 0; i < 55; i++) { const x = rnd() * s, y = rnd() * s; g.beginPath(); g.moveTo(x, y); g.lineTo(x + between(-34, 34), y + between(-8, 8)); g.stroke(); }
    }, true);
    T.corr.anisotropy = Math.min(8, maxAniso);
    /* chain link for the fence and the alley screens */
    T.mesh = canvasTex(64, (g, s) => {
      g.lineWidth = 3; g.strokeStyle = '#a6a4bc';
      for (let i = -s; i <= s; i += s / 2) {
        g.beginPath(); g.moveTo(i, 0); g.lineTo(i + s, s); g.moveTo(i + s, 0); g.lineTo(i, s); g.stroke();
      }
    }, true);
    T.mesh.anisotropy = Math.min(4, maxAniso);
    T.hazard = canvasTex(64, (g, s) => {
      g.fillStyle = '#d9a21c'; g.fillRect(0, 0, s, s);
      g.fillStyle = '#17161f';
      for (let i = -s; i < s * 2; i += 32) { g.beginPath(); g.moveTo(i, s); g.lineTo(i + 16, s); g.lineTo(i + 16 + s, 0); g.lineTo(i + s, 0); g.closePath(); g.fill(); }
      dots(g, s, 220, '60,40,20', 0.5, 3);
    }, true);
    T.floor = canvasTex(512, (g, s) => {
      g.fillStyle = '#5a5560'; g.fillRect(0, 0, s, s);
      for (let k = 0; k < 90; k++) {
        const x = rnd() * s, y = rnd() * s, rad = 14 + rnd() * 60, gr = g.createRadialGradient(x, y, 0, x, y, rad);
        const col = rnd() < 0.5 ? '30,24,28' : rnd() < 0.5 ? '120,86,62' : '130,126,140';
        gr.addColorStop(0, 'rgba(' + col + ',.3)'); gr.addColorStop(1, 'rgba(' + col + ',0)');
        g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      dots(g, s, 7000, '0,0,0', 0.4, 2); dots(g, s, 3000, '255,240,220', 0.16, 2);
      g.strokeStyle = 'rgba(20,16,24,.55)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(1, 0); g.lineTo(1, s); g.moveTo(0, 1); g.lineTo(s, 1); g.stroke();
      g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1;
      for (let i = 0; i < 16; i++) {
        let x = rnd() * s, y = rnd() * s; g.beginPath(); g.moveTo(x, y);
        for (let k = 0; k < 6; k++) { x += between(-22, 22); y += between(-22, 22); g.lineTo(x, y); }
        g.stroke();
      }
    }, true);
    T.floor.anisotropy = Math.min(8, maxAniso);
    T.glow = canvasTex(64, (g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.75)'); gr.addColorStop(0.6, 'rgba(255,255,255,.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    });
    T.blob = canvasTex(64, (g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(0,0,0,.62)'); gr.addColorStop(0.6, 'rgba(0,0,0,.32)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    });
    /* rain water lying in the yard: it holds the colours of the dusk sky */
    T.puddle = canvasTex(128, (g, s) => {
      /* a soft, lumpy shape: overlapping blots, then the sky painted into them */
      for (let i = 0; i < 26; i++) {
        const a = rnd() * 6.283, d = rnd() * s * 0.24, rad = s * (0.09 + rnd() * 0.12);
        const x = s / 2 + Math.cos(a) * d, y = s / 2 + Math.sin(a) * d * 0.7, gr = g.createRadialGradient(x, y, rad * 0.5, x, y, rad);
        gr.addColorStop(0, 'rgba(0,0,0,.9)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      const sky = g.createLinearGradient(0, 0, s, s);
      sky.addColorStop(0, '#1c1838'); sky.addColorStop(0.45, '#4a3568'); sky.addColorStop(0.62, '#b8728a'); sky.addColorStop(0.74, '#4a3568'); sky.addColorStop(1, '#1c1838');
      g.globalCompositeOperation = 'source-in'; g.fillStyle = sky; g.fillRect(0, 0, s, s);
    });
    return T;
  }

  /* Collects quads and shapes into one mesh, so the whole yard is a handful of draw calls. */
  function Builder() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; }
  const col = new THREE.Color();
  Builder.prototype.vert = function (x, y, z, nx, ny, nz, color, k, u, v) {
    col.setHex(color);
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(col.r * k, col.g * k, col.b * k); this.u.push(u, v);
  };
  Builder.prototype.tri4 = function () { const b = this.p.length / 3 - 4; this.i.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  /* a level rectangle facing up */
  Builder.prototype.top = function (x0, z0, x1, z1, y, color, k) {
    this.vert(x0, y, z1, 0, 1, 0, color, k, x0 / 4, z1 / 4); this.vert(x1, y, z1, 0, 1, 0, color, k, x1 / 4, z1 / 4);
    this.vert(x1, y, z0, 0, 1, 0, color, k, x1 / 4, z0 / 4); this.vert(x0, y, z0, 0, 1, 0, color, k, x0 / 4, z0 / 4);
    this.tri4();
  };
  /* any three.js shape, placed by a position and a turn */
  const mat4 = new THREE.Matrix4(), nmat = new THREE.Matrix3(), vA = new THREE.Vector3(), quat = new THREE.Quaternion(), eul = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
  Builder.prototype.add = function (geo, color, x, y, z, rx, ry, rz, k) {
    mat4.compose(vA.set(x, y, z), quat.setFromEuler(eul.set(rx || 0, ry || 0, rz || 0)), one); nmat.getNormalMatrix(mat4);
    const P = geo.attributes.position, Nn = geo.attributes.normal, base = this.p.length / 3, idx = geo.index;
    for (let j = 0; j < P.count; j++) {
      vA.fromBufferAttribute(P, j).applyMatrix4(mat4); const px = vA.x, py = vA.y, pz = vA.z;
      vA.fromBufferAttribute(Nn, j).applyMatrix3(nmat);
      this.vert(px, py, pz, vA.x, vA.y, vA.z, color, k || 1, 0, 0);
    }
    if (idx) for (let j = 0; j < idx.count; j++) this.i.push(base + idx.getX(j));
    else for (let j = 0; j < P.count; j++) this.i.push(base + j);
    return this;
  };
  const boxes = {};
  Builder.prototype.box = function (x, y, z, sx, sy, sz, color, ry) {
    /* faces nobody can see are left out: a sheet (a window, a painted panel) drops its four edges, and anything that
       starts below knee height drops its underside */
    const flat = sx <= 0.025 && sy >= 0.08 && sz >= 0.08 ? 0 : sz <= 0.025 && sx >= 0.08 && sy >= 0.08 ? 2 : -1;
    const low = flat < 0 && y - sy / 2 < 0.6;
    const key = sx + ',' + sy + ',' + sz + (low ? 'low' : '');
    let g = boxes[key];
    if (!g) {
      g = boxes[key] = new THREE.BoxGeometry(sx, sy, sz);
      const all = Array.from(g.index.array);
      if (flat >= 0) g.setIndex(all.slice(flat * 12, flat * 12 + 12));
      else if (low) g.setIndex(all.slice(0, 18).concat(all.slice(24)));
    }
    return this.add(g, color, x, y, z, 0, ry || 0, 0);
  };
  /* a thin steel bar from one point to another */
  const barGeo = new THREE.BoxGeometry(1, 1, 1), dirV = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1), scl = new THREE.Vector3();
  Builder.prototype.bar = function (ax, ay, az, bx, by, bz, t, color) {
    dirV.set(bx - ax, by - ay, bz - az); const len = dirV.length(); dirV.multiplyScalar(1 / len);
    quat.setFromUnitVectors(Z, dirV); eul.setFromQuaternion(quat);
    const g = barGeo.clone(); g.scale(t, t, len);
    this.add(g, color, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, eul.x, eul.y, eul.z);
    g.dispose(); return this;
  };
  Builder.prototype.mesh = function (material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setIndex(this.i);
    const m = new THREE.Mesh(g, material);
    m.matrixAutoUpdate = false;
    return m;
  };
  W.Builder = Builder;

  const FOG = 0x6a3a5e;
  const SKY = [[-0.2, 0x6a3a5e], [0.0, 0x8a4560], [0.07, 0xff8a4c], [0.2, 0xc9456f], [0.5, 0x3b2a66], [1.0, 0x0b1030]];

  function buildSky(scene, T) {
    const geo = new THREE.SphereGeometry(320, 28, 18), pos = geo.attributes.position, cols = [];
    const a = new THREE.Color(), b = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const e = SS.clamp(pos.getY(i) / 320, -0.2, 1);
      let k = 0; while (k < SKY.length - 2 && e > SKY[k + 1][0]) k++;
      const t = SS.clamp((e - SKY[k][0]) / (SKY[k + 1][0] - SKY[k][0]), 0, 1);
      a.setHex(SKY[k][1]); b.setHex(SKY[k + 1][1]); a.lerp(b, t);
      cols.push(a.r, a.g, a.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const dome = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    dome.renderOrder = -10; scene.add(dome);

    const sunDir = new THREE.Vector3(-0.42, 0.13, -0.9).normalize();
    const sun = new THREE.Mesh(new THREE.CircleGeometry(24, 40), new THREE.MeshBasicMaterial({ color: 0xffe2a0, fog: false, depthWrite: false }));
    sun.position.copy(sunDir).multiplyScalar(300); sun.lookAt(0, 0, 0); sun.renderOrder = -9; scene.add(sun);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.glow, color: 0xff9a55, blending: THREE.AdditiveBlending, fog: false, depthWrite: false, transparent: true, opacity: 0.85 }));
    halo.position.copy(sunDir).multiplyScalar(295); halo.scale.set(230, 230, 1); halo.renderOrder = -8; scene.add(halo);

    const sp = [];
    for (let i = 0; i < 260; i++) {
      const az = rnd() * Math.PI * 2, el = between(0.42, 1.45);
      sp.push(Math.cos(az) * Math.cos(el) * 300, Math.sin(el) * 300, Math.sin(az) * Math.cos(el) * 300);
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 1.7, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8, depthWrite: false }));
    stars.renderOrder = -9; scene.add(stars);
    return sunDir;
  }

  /* ---------- colours, lamps and hooks ---------- */
  /* Weathered industrial paint, quiet enough that the orange and rust robots stand out against it: cool and darker at
     robot height, a little lighter higher up, rust red only as the accent on the loose containers and the top row. */
  const BLUE = 0x566880, SLATE = 0x626872, TEAL = 0x537270, ASH = 0x757b86, CREAM = 0x958d78, REDRUST = 0x8a5042;
  const PAINT_LOW = [BLUE, SLATE, 0x5e685a], PAINT_HIGH = [ASH, 0x66748c, 0x6a766a];
  const HAZ_DIM = 0xbababa, LIP = 0xa88432, LIP_ALLEY = 0x2c6a76, STRIPE = 0x2a6470;
  /* t: level of stacking; c, r: the container's first cell */
  function yardPaint(t, g, c, r) {
    const ch = MAP[r][c];
    if (ch === 'F') return c < 4 ? (t ? ASH : BLUE) : (t ? TEAL : SLATE);            /* the kick alley: one accent, high on the east */
    if (ch === 'c') return t ? ASH : (c + r) % 3 ? SLATE : REDRUST;
    if (c === 12) return t ? CREAM : TEAL;                                          /* the run wall */
    if (ch === '#' && t === 2) return g % 5 === 2 ? REDRUST : g % 2 ? CREAM : ASH;
    return t ? PAINT_HIGH[(g + t) % 3] : PAINT_LOW[(g * 2 + c) % 3];
  }
  const YELLOW = 0xe0a81e, STEEL = 0x4a4d5c, DARK = 0x262430, RUST = 0x7a4128, CYAN = 0x2fb8d0;
  /* lamp heads: [x, y, z, pole foot x, foot height, foot z] */
  const LAMPS = [
    [-12, 7.2, -14, -21.6, 4.8, -21.6], [12, 7.2, -4, 17.6, 4.8, -2], [2, 7.2, -16, 2.4, 4.8, -21.6], [-2, 7.2, 12, 5.6, 4.8, 17.6],     /* poles stand at deck corners */
    [-16, 10.6, 2, -20, 9.6, 2],                              /* over the kick alley */
    [-28, 11, -28, -33, 7.2, -33], [28, 11, -28, 33, 7.2, -33], [28, 11, 28, 33, 7.2, 33], [-28, 11, 28, -33, 7.2, 33],
    [2, 10, -29, 2, 7.2, -33], [-2, 10, 29, -2, 7.2, 33], [29, 10, 3, 33, 7.2, 3], [-29, 10, -3, -33, 7.2, -3]
  ];
  /* hooks you can grapple, hung on cables from the crane bridges overhead: [x, y, z] */
  const HOOKS = [
    [-14, 11, -24], [10, 11, -24], [-25, 10, -10], [0, 11, -10], [21, 10, -10], [-25, 10, 10], [2, 11, 10], [21, 10, 10],
    [-10, 11, 24], [14, 11, 24], [0, 14, 0], [-28, 12, 0], [28, 12, 0]
  ];

  /* light from the lamps, baked into the vertex colours: the yard's flood lamps, the city's street lamps and shop windows */
  let bakeLamps = LAMPS, tint = [1.5, 0.95, 0.3];
  function lit(x, y, z) {
    let k = 0;
    for (let i = 0; i < bakeLamps.length; i++) {
      const l = bakeLamps[i], d2 = (x - l[0]) * (x - l[0]) + (y - l[1]) * (y - l[1]) + (z - l[2]) * (z - l[2]);
      if (d2 < 144) k += (1 - d2 / 144) * 0.55;
    }
    return Math.min(0.7, k);
  }

  /* One wall face, exactly on its collision plane. o + t * u walks along it, n points out. Bottom and top rails, corner
     posts and ribs pressed 1 cm in. */
  function face(B, ox, oz, tx, tz, nx, nz, len, y0, y1, color, ribbed, pitch, tierBase) {
    const vAt = (y) => (y - tierBase) / TIER;
    const quad = (u0, u1, d0, d1, ya, yb, lean, k) => {
      let nX = nx + tx * lean, nZ = nz + tz * lean; const l = Math.hypot(nX, nZ); nX /= l; nZ /= l;
      const xa = ox + tx * u0 - nx * d0, za = oz + tz * u0 - nz * d0, xb = ox + tx * u1 - nx * d1, zb = oz + tz * u1 - nz * d1;
      const low = k * (ya < 0.1 ? 0.55 : ya < y0 + 0.2 ? 0.82 : 1);
      const ga = lit(xa, ya, za), gb = lit(xb, ya, zb), gc = lit(xb, yb, zb), gd = lit(xa, yb, za);
      const warm = (g, m) => {
        B.vert.apply(B, g);
        const n = B.c.length - 3; B.c[n] *= 1 + m * tint[0]; B.c[n + 1] *= 1 + m * tint[1]; B.c[n + 2] *= 1 + m * tint[2];
      };
      warm([xa, ya, za, nX, 0, nZ, color, low, u0 / 4, vAt(ya)], ga); warm([xb, ya, zb, nX, 0, nZ, color, low, u1 / 4, vAt(ya)], gb);
      warm([xb, yb, zb, nX, 0, nZ, color, k, u1 / 4, vAt(yb)], gc); warm([xa, yb, za, nX, 0, nZ, color, k, u0 / 4, vAt(yb)], gd);
      B.tri4();
    };
    const rail = 0.14, post = 0.18;
    if (!ribbed || y1 - y0 < 0.5) { quad(0, len, 0, 0, y0, y1, 0, 1); return; }
    quad(0, len, 0, 0, y0, y0 + rail, 0, 0.6); quad(0, len, 0, 0, y1 - rail, y1, 0, 0.72);
    const a = y0 + rail, b = y1 - rail;
    quad(0, post, 0, 0, a, b, 0, 0.66); quad(len - post, len, 0, 0, a, b, 0, 0.66);
    const room = len - 2 * post, n = Math.max(1, Math.round(room / pitch)), P = room / n, D = 0.01;
    for (let i = 0; i < n; i++) {
      const u = post + i * P;
      quad(u, u + P * 0.34, 0, 0, a, b, 0, 1.08);
      quad(u + P * 0.34, u + P * 0.5, 0, D, a, b, 1.1, 0.9);
      quad(u + P * 0.5, u + P * 0.84, D, D, a, b, 0, 0.8);
      quad(u + P * 0.84, u + P, D, 0, a, b, -1.1, 0.95);
    }
  }

  /* a flat part fixed to a wall face: u along the wall from (ox, oz), y its middle, w x h, standing d proud */
  /* (thin ones are just their front; thicker ones have their two sides and the end you can see too; nothing has a back) */
  function onFace(B, ox, oz, tx, tz, nx, nz, u, y, w, h, d, color, out) {
    const near = out || 0, o = near + d, hw = w / 2, y0 = y - h / 2, y1 = y + h / 2;
    const at = (du, dd) => [ox + tx * (u + du) + nx * dd, oz + tz * (u + du) + nz * dd];
    const quad = (a, ya, b, yb, c, yc, e, ye, mx, my, mz) => {
      B.vert(a[0], ya, a[1], mx, my, mz, color, 1, 0, 0); B.vert(b[0], yb, b[1], mx, my, mz, color, 1, 0, 0);
      B.vert(c[0], yc, c[1], mx, my, mz, color, 1, 0, 0); B.vert(e[0], ye, e[1], mx, my, mz, color, 1, 0, 0);
      B.tri4();
    };
    const fl = at(-hw, o), fr = at(hw, o);
    quad(fl, y0, fr, y0, fr, y1, fl, y1, nx, 0, nz);
    if (d < 0.06) return;
    const bl = at(-hw, near), br = at(hw, near);
    quad(bl, y0, fl, y0, fl, y1, bl, y1, -tx, 0, -tz);
    quad(fr, y0, br, y0, br, y1, fr, y1, tx, 0, tz);
    if (y < 1.6) quad(fl, y1, fr, y1, br, y1, bl, y1, 0, 1, 0);
    else quad(bl, y0, br, y0, fr, y0, fl, y0, 0, -1, 0);
  }
  /* What a container shows at arm's length, 4 m at a time: door lock rods with handles and keepers, stencil blocks,
     a data plate, vent slats, and a kick rail along the foot. All of it within 4 cm of the collision plane. */
  function containerParts(B, ox, oz, tx, tz, nx, nz, len, phone) {
    const P = (u, y, w, h, d, color) => onFace(B, ox, oz, tx, tz, nx, nz, u, y, w, h, d, color);
    const rod = (u) => {
      P(u, 1.25, 0.05, 2.0, 0.04, 0x3a3d48);
      for (const y of [0.34, 2.14]) P(u, y, 0.13, 0.07, 0.048, 0x6c7180);
      if (!phone) for (const y of [0.8, 1.7]) P(u, y, 0.09, 0.04, 0.046, 0x23242c);
    };
    for (let i = 0; i * CELL < len - 0.01; i++) {
      const u0 = i * CELL, mx = ox + tx * (u0 + 2) - nx, mz = oz + tz * (u0 + 2) - nz;
      const kind = (toCell(mx) * 2 + toCell(mz) + (nx ? 1 : 0) + (nz > 0 ? 1 : 0)) % 3;
      P(u0 + 2, 0.46, 3.62, 0.08, 0.022, 0x33302f);
      if (kind === 0) {                                   /* the doors */
        P(u0 + 2, 1.25, 0.035, 2.08, 0.016, 0x17171d);
        for (const u of [0.62, 1.38, 2.62, 3.38]) rod(u0 + u);
        for (const u of [1.2, 2.8]) { P(u0 + u, 1.16, 0.36, 0.045, 0.055, 0x8a8f9c); P(u0 + u, 1.07, 0.07, 0.14, 0.04, 0x23242c); }
        P(u0 + 2.99, 1.78, 0.4, 0.26, 0.018, 0x9a9484); for (let k = 0; k < 3; k++) P(u0 + 2.99, 1.85 - k * 0.07, 0.3 - k * 0.05, 0.022, 0.022, 0x33323a);
      } else if (kind === 1) {                            /* stencil blocks and one rod */
        rod(u0 + 0.45); rod(u0 + 3.55);
        for (let k = 0; k < 4; k++) P(u0 + 1.2 + k * 0.27, 1.72, 0.19, 0.3, 0.018, 0x989282);
        for (let k = 0; k < 7; k++) P(u0 + 1.12 + k * 0.15, 1.45, 0.09, 0.09, 0.018, k % 3 === 1 ? 0x3a3940 : 0x989282);
        P(u0 + 2.75, 1.0, 0.62, 0.42, 0.02, 0x3c3f4a); P(u0 + 2.75, 1.0, 0.52, 0.32, 0.026, 0x666b78);
      } else {                                            /* a data plate, vent slats, a marker plate */
        rod(u0 + 3.45);
        P(u0 + 0.9, 1.5, 0.56, 0.4, 0.018, 0x9a9484); P(u0 + 0.9, 1.5, 0.5, 0.34, 0.022, 0x2c2d36);
        for (let k = 0; k < 4; k++) P(u0 + 0.86 + (k % 2) * 0.05, 1.6 - k * 0.07, 0.36 - (k % 2) * 0.1, 0.025, 0.027, 0x8a8a90);
        for (let k = 0; k < 6; k++) P(u0 + 2.2, 0.9 + k * 0.085, 0.7, 0.035, 0.026, 0x23242c);
        for (let k = 0; k < 5; k++) P(u0 + 1.95 + k * 0.13, 1.92, 0.07, 0.2, 0.018, k % 2 ? 0x23242c : 0xa88432);
      }
    }
  }
  const x0of = (c) => c * CELL - HALF;
  const SIDES = [[0, -1, 0, -1, -1, 0], [0, 1, 0, 1, 1, 0], [-1, 0, -1, 0, 0, 1], [1, 0, 1, 0, 0, -1]];      /* dc, dr, nx, nz, tx, tz */
  /* the height drawn at a cell, -1 where nothing is drawn (off the grid, or outside the arena wall) */
  const drawn = (P) => (c, r) => (c < 0 || r < 0 || c >= N || r >= N || P.map[r][c] === 'x' ? -1 : P.heights[P.map[r][c]]);

  /* the containers, blocks, roofs and lips of a layout. paintOf(level, group, c, r) picks a container's colour,
     lipOf(letter) the colour of the edge you read from the ground */
  function stacks(P, paint, haz, steel, pitch, phone, paintOf, lipOf) {
    const map = P.map, H0 = drawn(P);
    /* cut each level of stacking into containers of up to 12 m, each with its own colour */
    const group = [];
    for (let t = 0; t < 3; t++) {
      const id = new Int16Array(N * N).fill(-1), solid = (c, r) => c < N && r < N && H0(c, r) >= (t + 1) * TIER - 0.01 && id[r * N + c] < 0;
      let count = 0;
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        if (!solid(c, r)) continue;
        const max = (r === 0 || c === 0) && t % 2 ? 2 : 3;          /* stagger the joints between levels */
        let w = 1, h = 1;
        while (w < max && solid(c + w, r)) w++;
        if (w === 1) while (h < max && solid(c, r + h)) h++;
        for (let i = 0; i < w; i++) id[r * N + c + i] = count;
        for (let i = 1; i < h; i++) id[(r + i) * N + c] = count;
        count++;
      }
      group.push(id);
    }
    /* the first cell of each container, for colouring by where it stands */
    const at = group.map((id) => { const first = []; for (let i = 0; i < id.length; i++) if (id[i] >= 0 && first[id[i]] === undefined) first[id[i]] = i; return first; });
    const colourOf = (t, g) => paintOf(t, g, at[t][g] % N, (at[t][g] / N) | 0);

    /* container sides: a run of faces of one container becomes one long ribbed side */
    for (let t = 0; t < 3; t++) for (const s of SIDES) {
      const [dc, dr, nx, nz, tx, tz] = s, along = dc === 0, id = group[t];
      for (let line = 0; line < N; line++) {
        let k = 0;
        while (k < N) {
          const c = along ? k : line, r = along ? line : k, g = id[r * N + c];
          const nb = g >= 0 ? H0(c + dc, r + dr) : 99;
          const lo = Math.max(t * TIER, nb);
          if (g < 0 || nb < 0 || lo >= (t + 1) * TIER - 0.01) { k++; continue; }
          let e = k + 1;
          while (e < N) {
            const c2 = along ? e : line, r2 = along ? line : e;
            if (id[r2 * N + c2] !== g || Math.max(t * TIER, H0(c2 + dc, r2 + dr)) !== lo) break;
            e++;
          }
          const len = (e - k) * CELL;
          /* u walks left to right as seen from outside */
          const ox = along ? (tx > 0 ? x0of(k) : x0of(e)) : x0of(line) + (nx > 0 ? CELL : 0);
          const oz = along ? x0of(line) + (nz > 0 ? CELL : 0) : (tz > 0 ? x0of(k) : x0of(e));
          face(paint, ox, oz, tx, tz, nx, nz, len, lo, (t + 1) * TIER, colourOf(t, g), true, pitch, t * TIER);
          if (t === 0 && lo < 0.1) containerParts(steel, ox, oz, tx, tz, nx, nz, len, phone);
          k = e;
        }
      }
    }

    /* roofs, the yellow lip that says "you can get up here", concrete blocks and the catwalk */
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const h = H0(c, r), x = x0of(c), z = x0of(r);
      if (h <= 0) continue;
      const edges = SIDES.map((s) => { const n = H0(c + s[0], r + s[1]); return n >= 0 && n < h - 0.01; });
      if (h < TIER) {
        for (let k = 0; k < 4; k++) {
          const s = SIDES[k], nx = s[2], nz = s[3], tx = s[4], tz = s[5];
          if (!edges[k]) continue;
          const ox = nx ? x + (nx > 0 ? CELL : 0) : x + (tx > 0 ? 0 : CELL), oz = nz ? z + (nz > 0 ? CELL : 0) : z + (tz > 0 ? 0 : CELL);
          face(paint, ox, oz, tx, tz, nx, nz, CELL, 0, 0.82, 0x7c7a7c, false, pitch, 0);
          face(haz, ox, oz, tx, tz, nx, nz, CELL, 0.82, h, HAZ_DIM, false, pitch, 0.82);
        }
        paint.top(x, z, x + CELL, z + CELL, h, 0x8a8590, 1);
      } else if (h > 7 && map[r][c] === '#') {
        paint.top(x, z, x + CELL, z + CELL, h, 0x3a3d4c, 1);
        const flat = r === 0 || r === N - 1;
        for (let i = 0.25; i < CELL; i += phone ? 1 : 0.5) {
          if (flat) steel.top(x + i, z + 0.1, x + i + 0.07, z + CELL - 0.1, h + 0.006, 0x50556a, 1);
          else steel.top(x + 0.1, z + i, x + CELL - 0.1, z + i + 0.07, h + 0.006, 0x50556a, 1);
        }
      } else {
        const g = group[h > 7 ? 2 : h > TIER + 0.1 ? 1 : 0][r * N + c];
        paint.top(x, z, x + CELL, z + CELL, h, colourOf(h > 7 ? 2 : h > TIER + 0.1 ? 1 : 0, g), 0.72);
        for (let i = 0.5; i < CELL; i += 1) steel.top(x + 0.2, z + i, x + CELL - 0.2, z + i + 0.12, h + 0.005, 0x4c4854, 1);
      }
      if (h >= TIER) {
        /* yellow: you can get up here. Cyan: the kick alley. Plain steel: the yard wall, under the fence */
        const lip = lipOf(map[r][c]);
        if (edges[0]) steel.top(x, z, x + CELL, z + 0.14, h + 0.008, lip, 1.1);
        if (edges[1]) steel.top(x, z + CELL - 0.14, x + CELL, z + CELL, h + 0.008, lip, 1.1);
        if (edges[2]) steel.top(x, z + 0.14, x + 0.14, z + CELL - 0.14, h + 0.008, lip, 1.1);
        if (edges[3]) steel.top(x + CELL - 0.14, z + 0.14, x + CELL, z + CELL - 0.14, h + 0.008, lip, 1.1);
      }
      /* locking bars on the ends of containers that face the middle of the yard */
      if (h > TIER + 0.1 && map[r][c] !== '#') for (let k = 0; k < 4; k++) {
        const s = SIDES[k];
        if (!edges[k] || (c + r * 3 + k) % 3) continue;
        const px = x + 2 + s[2] * 1.995, pz = z + 2 + s[3] * 1.995;
        for (const o of [-1.2, -0.45, 0.45, 1.2]) steel.box(px + s[4] * o, h - 1.2, pz + s[5] * o, s[2] ? 0.022 : 0.06, TIER - 0.35, s[2] ? 0.06 : 0.022, STEEL);
      }
    }
  }

  /* chain link: a sheet of mesh with a rail along its top and a post every 4 m */
  function meshSheet(fence, steel, ox, oz, tx, tz, len, y0, y1, rail) {
    const x1 = ox + tx * len, z1 = oz + tz * len, nx = -tz, nz = tx, u = len / 1.3;
    fence.vert(ox, y0, oz, nx, 0, nz, 0xffffff, 1, 0, y0 / 1.3); fence.vert(x1, y0, z1, nx, 0, nz, 0xffffff, 1, u, y0 / 1.3);
    fence.vert(x1, y1, z1, nx, 0, nz, 0xffffff, 1, u, y1 / 1.3); fence.vert(ox, y1, oz, nx, 0, nz, 0xffffff, 1, 0, y1 / 1.3);
    fence.tri4();
    steel.bar(ox, y1, oz, x1, y1, z1, 0.09, rail);
    for (let k = 0; k <= len + 0.01; k += 4) steel.bar(ox + tx * k, y0, oz + tz * k, ox + tx * k, y1, oz + tz * k, 0.1, STEEL);
  }
  /* the fence round a square of half-width E, from the top of the wall up, on the plane you collide with */
  function ringFence(fence, steel, E) {
    for (const s of [[-E, -E, 1, 0], [E, -E, 0, 1], [E, E, -1, 0], [-E, E, 0, -1]]) {
      meshSheet(fence, steel, s[0], s[1], s[2], s[3], E * 2, 7.2, FENCE_TOP, 0x74602e);
      steel.bar(s[0], 10.8, s[1], s[0] + s[2] * E * 2, 10.8, s[1] + s[3] * E * 2, 0.05, DARK);
    }
  }
  /* mesh screens over the walls nobody stands on */
  function screens(P, fence, steel, letters, top) {
    const map = P.map;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      if (letters.indexOf(map[r][c]) < 0) continue;
      const x = x0of(c), z = x0of(r), open = (dc, dr) => letters.indexOf(map[r + dr][c + dc]) < 0 && map[r + dr][c + dc] !== '#';
      if (open(0, -1)) meshSheet(fence, steel, x, z, 1, 0, CELL, 4.8, top, LIP_ALLEY);
      if (open(0, 1)) meshSheet(fence, steel, x + CELL, z + CELL, -1, 0, CELL, 4.8, top, LIP_ALLEY);
      if (open(-1, 0)) meshSheet(fence, steel, x, z + CELL, 0, -1, CELL, 4.8, top, LIP_ALLEY);
      if (open(1, 0)) meshSheet(fence, steel, x + CELL, z, 0, 1, CELL, 4.8, top, LIP_ALLEY);
    }
  }

  /* the ground: one sheet, shaded under the walls */
  function floorSheet(scene, T, P, cells, fine) {
    const H0 = drawn(P), seg = cells * (fine || 4), fg = new THREE.PlaneGeometry(cells * CELL, cells * CELL, seg, seg);
    fg.rotateX(-Math.PI / 2);
    const fp = fg.attributes.position, fc = [], uv = fg.attributes.uv;
    for (let i = 0; i < fp.count; i++) {
      const x = fp.getX(i), z = fp.getZ(i);
      let near = 9;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const c = Math.floor((x + HALF) / CELL + dc * 0.45), r = Math.floor((z + HALF) / CELL + dr * 0.45);
        if (H0(c, r) !== 0) near = Math.min(near, (dc || dr) ? (dc && dr ? 1.4 : 1) : 0);
      }
      const k = near === 9 ? 1 : 0.55 + near * 0.18, patch = 0.9 + 0.12 * Math.sin(x * 0.21 + Math.sin(z * 0.13) * 2) * Math.sin(z * 0.17);
      fc.push(k * patch, k * patch, k * patch);
      uv.setXY(i, x / 11, z / 11);
    }
    fg.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3));
    scene.add(new THREE.Mesh(fg, new THREE.MeshLambertMaterial({ map: T.floor, vertexColors: true })));
  }

  const addMesh = (scene, b, mat) => { const m = b.mesh(mat); m.matrixWorld.identity(); scene.add(m); return m; };
  const addPoints = (scene, arr, mat) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); const o = new THREE.Points(g, mat); scene.add(o); return o; };
  const soft = (o) => Object.assign({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }, o);
  /* flat marks on the ground: [x, z, width, depth, turn] */
  function addDecals(scene, list, y, mat) {
    const B = new Builder();
    for (const d of list) {
      const [x, z, sx, sz, a] = d, ca = Math.cos(a), sa = Math.sin(a);
      [[-1, 1, 0, 0], [1, 1, 1, 0], [1, -1, 1, 1], [-1, -1, 0, 1]].forEach((q) => {
        const u = q[0] * sx / 2, v = q[1] * sz / 2;
        B.vert(x + u * ca + v * sa, y, z - u * sa + v * ca, 0, 1, 0, d[5] === undefined ? 0xffffff : d[5], 1, q[2], q[3]);
      });
      B.tri4();
    }
    const m = addMesh(scene, B, mat); m.renderOrder = 1; return m;
  }
  const HOOK_GEO = () => new THREE.TorusGeometry(0.42, 0.11, 5, 12, Math.PI * 1.55);
  /* a grapple hook on its cable, hung from height top */
  function hook(steel, torus, x, y, z, top) {
    steel.bar(x, top, z, x, y + 1.05, z, 0.07, DARK);
    steel.box(x, y + 0.85, z, 0.6, 0.55, 0.4, YELLOW);
    steel.box(x, y + 0.85, z, 0.62, 0.12, 0.42, DARK);
    steel.bar(x, y + 0.6, z, x, y + 0.2, z + 0.02, 0.14, 0xb8c0d0);
    steel.add(torus, 0xc8d0e0, x, y - 0.12, z, 0, Math.abs(x) > 20 ? Math.PI / 2 : 0, Math.PI * 0.72);
  }

  /* ---------- the yard itself ---------- */
  function buildYard(scene, T, phone) {
    const paint = new Builder(), haz = new Builder(), steel = new Builder(), far = new Builder();
    const pitch = phone ? 0.62 : 0.34;
    const H0 = drawn(PLANS.yard);
    bakeLamps = LAMPS; tint = [0.85, 0.68, 0.45];
    stacks(PLANS.yard, paint, haz, steel, pitch, phone, yardPaint, (ch) => (ch === '#' ? STEEL : ch === 'F' ? LIP_ALLEY : LIP));

    /* the yard fence: mesh from the top of the containers up, on the plane you collide with, so the skyline shows through.
       The alley walls carry the same mesh as a screen. */
    const fence = new Builder();
    ringFence(fence, steel, HALF - CELL);
    screens(PLANS.yard, fence, steel, 'F', SCREEN_TOP);

    /* what says "run me": a cyan band along the alley and the long wall, arrows on the alley floor, a hazard beam over
       each mouth of the alley */
    const band = (x, z0, z1) => far.box(x, 2.9, (z0 + z1) / 2, 0.03, 0.07, z1 - z0, STRIPE);
    const AX = midX(4), A0 = x0of(12), A1 = x0of(6), RX = midX(12);
    band(AX - 2 + 0.01, A1, A0); band(AX + 2 - 0.01, A1, A0);
    band(RX - 2 - 0.01, x0of(4), x0of(10)); band(RX + 2 + 0.01, x0of(4), x0of(10));
    for (const z of [A0, A1]) {
      face(haz, AX - 6, z + 0.12, 1, 0, 0, 1, 12, SCREEN_TOP, SCREEN_TOP + 0.6, HAZ_DIM, false, pitch, SCREEN_TOP);
      face(haz, AX + 6, z - 0.12, -1, 0, 0, -1, 12, SCREEN_TOP, SCREEN_TOP + 0.6, HAZ_DIM, false, pitch, SCREEN_TOP);
    }

    /* light poles, with a lamp on the end of each arm */
    for (const l of LAMPS) {
      steel.bar(l[3], l[4], l[5], l[3], l[1] + 0.5, l[5], 0.18, DARK);
      steel.bar(l[3], l[1] + 0.5, l[5], l[0], l[1] + 0.3, l[2], 0.1, DARK);
      steel.box(l[0], l[1] + 0.2, l[2], 0.8, 0.22, 0.8, STEEL);
    }

    /* crane bridges across the yard on legs outside it; the hooks hang from them */
    const BY = 18, OUT = HALF + 3;
    for (const z of [-24, -10, 10, 24, 0]) {
      for (const y of [BY, BY + 1.4]) steel.bar(-OUT, y, z, OUT, y, z, 0.3, RUST);
      for (let x = -OUT; x < OUT - 1; x += 4) { steel.bar(x, BY, z, x + 2, BY + 1.4, z, 0.14, RUST); steel.bar(x + 2, BY + 1.4, z, x + 4, BY, z, 0.14, RUST); }
      for (const s of [-1, 1]) { steel.bar(s * OUT, 0, z - 1, s * OUT, BY + 1.4, z, 0.5, DARK); steel.bar(s * OUT, 0, z + 1, s * OUT, BY + 1.4, z, 0.5, DARK); }
    }
    const torus = HOOK_GEO();
    for (const k of HOOKS) hook(steel, torus, k[0], k[1], k[2], BY);

    /* the tall tower crane beyond the north wall */
    const cx = 24, cz = -52, top = 40;
    for (const a of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) far.bar(cx + a[0], 0, cz + a[1], cx + a[0], top, cz + a[1], 0.45, 0x8a5a20);
    for (let y = 2; y < top - 3; y += 5) { far.bar(cx - 1.6, y, cz + 1.6, cx + 1.6, y + 5, cz + 1.6, 0.25, 0x8a5a20); far.bar(cx + 1.6, y, cz + 1.6, cx - 1.6, y + 5, cz + 1.6, 0.25, 0x8a5a20); }
    far.bar(cx + 12, top, cz, cx - 42, top, cz + 26, 0.9, 0x8a5a20); far.bar(cx, top + 8, cz, cx - 36, top, cz + 23, 0.18, DARK);
    far.bar(cx, top, cz, cx, top + 8, cz, 0.8, 0x8a5a20); far.box(cx + 11, top - 2, cz, 5, 4, 4, 0x2a2030);
    far.bar(cx - 34, top, cz + 22, cx - 34, 24, cz + 22, 0.12, DARK); far.box(cx - 34, 23, cz + 22, 5, 2.4, 2.4, 0x6a3024);

    /* container stacks just outside, then junk towers and chimneys fading into the haze, some windows still lit */
    const win = [];
    for (let i = 0; i < 44; i++) {
      const u = -40 + (i % 11) * 8, side = (i / 11) | 0, d = between(39, 45), n = 1 + (rnd() * 3 | 0);
      for (let k = 0; k < n; k++) {
        const x = side === 0 ? u : side === 1 ? u : side === 2 ? -d : d, z = side === 0 ? -d : side === 1 ? d : u;
        far.box(x + between(-0.6, 0.6), 1.3 + k * 2.62, z + between(-0.6, 0.6), side < 2 ? 7 : 2.6, 2.6, side < 2 ? 2.6 : 7, [0x3a2a44, 0x4a2c34, 0x2a3448, 0x403038][(i + k) % 4]);
      }
    }
    for (let i = 0; i < 52; i++) {
      const ang = (i / 52) * Math.PI * 2 + between(-0.05, 0.05), d = between(62, 140);
      const w = between(5, 16), h = between(8, 30) * (d / 90), x = Math.cos(ang) * d, z = Math.sin(ang) * d;
      far.box(x, h / 2, z, w, h, between(5, 14), 0x241838);
      if (i % 4 === 0) { far.box(x + 2, h + 7, z, 1.8, 14, 1.8, 0x1d1230); far.box(x + 2, h + 13, z, 2.2, 1, 2.2, 0x5a2438); }
      for (let k = 0; k < 9; k++) if (rnd() < 0.5) {
        const r2 = d - Math.max(w, 14) / 2 - 0.5;
        win.push(Math.cos(ang) * r2 + between(-w, w) * 0.3 * -Math.sin(ang), between(2, h - 1), Math.sin(ang) * r2 + between(-w, w) * 0.3 * Math.cos(ang));
      }
    }

    const mesh = (b, mat) => addMesh(scene, b, mat);
    mesh(paint, new THREE.MeshLambertMaterial({ map: T.corr, vertexColors: true }));
    mesh(haz, new THREE.MeshLambertMaterial({ map: T.hazard, vertexColors: true }));
    mesh(steel, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh(far, new THREE.MeshBasicMaterial({ vertexColors: true }));
    mesh(fence, new THREE.MeshBasicMaterial({ map: T.mesh, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
    const points = (arr, mat) => addPoints(scene, arr, mat);
    points(win, new THREE.PointsMaterial({ color: 0xffb45c, size: phone ? 2 : 2.6, sizeAttenuation: false, fog: false }));
    points([].concat.apply([], LAMPS.map((l) => [l[0], l[1], l[2]])), new THREE.PointsMaterial({ map: T.glow, color: 0xffb860, size: 4.2, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    const hookGlow = points([].concat.apply([], HOOKS), new THREE.PointsMaterial({ map: T.glow, color: 0x39e6ff, size: 1.7, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.75, depthWrite: false }));

    /* ground: one sheet with shade under the walls, puddles, pools of lamp light, old tyres */
    floorSheet(scene, T, PLANS.yard, N);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshBasicMaterial({ color: 0x2a1a33 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.06; scene.add(ground);

    const decals = (list, y, mat) => addDecals(scene, list, y, mat);
    const wet = [];
    for (let i = 0; wet.length < 16 && i < 200; i++) {
      const f = W.freeCells[(rnd() * W.freeCells.length) | 0];
      if (wet.some((d) => Math.hypot(d[0] - f.x, d[1] - f.z) < 7)) continue;
      wet.push([f.x + between(-0.8, 0.8), f.z + between(-0.8, 0.8), between(2.2, 4), between(1.8, 3.4), rnd() * 6.3]);
    }
    const puddles = decals(wet, 0.006, new THREE.MeshBasicMaterial(soft({ map: T.puddle, opacity: 0.72 })));
    const pools = decals(LAMPS.map((l) => [l[0], l[2], 13, 13, 0]).filter((d) => W.heightAt(d[0], d[1]) === 0), 0.012,
      new THREE.MeshBasicMaterial(soft({ map: T.glow, color: 0xffa048, opacity: 0.38, blending: THREE.AdditiveBlending })));

    const arrows = [];
    for (const z of [A0 + 9, A0 + 4.5, A0 - 1, A0 - 7, A0 - 13, A0 - 19]) arrows.push([AX - 0.5, z, 1.42, 0.22, Math.PI / 4], [AX + 0.5, z, 1.42, 0.22, -Math.PI / 4]);
    decals(arrows, 0.018, new THREE.MeshBasicMaterial(soft({ color: 0xe0a81e, opacity: 0.7 })));

    /* tyres lying flat where they were dumped, against the walls (low enough to walk over) */
    const tyres = new Builder(), tg = new THREE.TorusGeometry(0.4, 0.14, 6, 12);
    let laid = 0;
    for (let i = 0; laid < 30 && i < 300; i++) {
      const f = W.freeCells[(rnd() * W.freeCells.length) | 0];
      const d = SIDES[(rnd() * 4) | 0];
      if (H0(f.c + d[0], f.r + d[1]) <= 0) continue;
      const o = between(-1.3, 1.3), x = f.x + d[0] * 1.42 + d[4] * o, z = f.z + d[1] * 1.42 + d[5] * o;
      tyres.add(tg, 0x1b1920, x, 0.13, z, Math.PI / 2, 0, 0); laid++;
      if (rnd() < 0.3) tyres.add(tg, 0x232028, x + 0.05, 0.38, z, Math.PI / 2 + 0.07, 0, 0);
    }
    const tyreMesh = mesh(tyres, new THREE.MeshLambertMaterial({ vertexColors: true }));
    return { decor: [puddles, pools, tyreMesh], lamps: LAMPS, hooks: HOOKS, hookGlow };
  }

  /* ---------- the duel arena: an open crossing in a small downtown at night (contract 19.6 for the look, 19.10 for the layout) ---------- */
  /* what a car, a van or a shop throws on the walls near it: [x, y, z] */
  const DUEL_LAMPS = [];
  /* what you can grapple, each on something drawn: [x, y, z, what]. Half-turn pairs; the crane hook hangs over the middle
     of the square. A street light over each of the four streets, a sign mast on the street corner of each roof. */
  const DUEL_ANCHORS = [[0, 12.5, 0, 'hook']];
  for (const a of [[5, 7.8, -16, 'lamp'], [16, 7.8, 5, 'lamp'], [-11.2, 8.8, -11.2, 'sign'], [11.2, 8.8, -11.2, 'sign']]) DUEL_ANCHORS.push(a, [-a[0] || 0, a[1], -a[2] || 0, a[3]]);
  const DUEL_HOOKS = DUEL_ANCHORS.map((a) => [a[0], a[1], a[2]]);
  for (const a of DUEL_ANCHORS) if (a[3] === 'lamp') DUEL_LAMPS.push([a[0], a[1], a[2]]);
  for (const s of [-1, 1]) DUEL_LAMPS.push([s * 9, 3, s * -16], [s * -9, 3, s * -19], [s * 16, 3, s * -9], [s * 18, 3, s * 9], [s * 0, 3, s * -21]);
  /* Half-turn pairs, all at street level: [x, z, yaw]; the second of a pair is the first turned round. Each faces down open
     road (at least half the screen sees past 15 m at eye height), not into the shop wall of a nook as they used to. Found
     by search, and to be searched again if anything solid moves: from anywhere a fighter can stand there is a spawn 15 m
     or more away that he cannot see (duel.js pickSpawn), and a spawn and the one farthest from it, which is how net.js
     starts a match, cannot see each other. */
  const SPAWNS = [];
  for (const s of [[-21, 0, 4.887], [12, -6, 2.025], [19.5, -11.5, 3.281]]) {
    SPAWNS.push({ x: s[0], y: 0, z: s[1], yaw: s[2] }, { x: -s[0], y: 0, z: -s[1], yaw: s[2] - Math.PI });
  }
  /* the big armour lies in the open middle of the square with the strong ammunition either side of it; the two small
     armours are on the roofs, where a roof run is in everybody's sight */
  const PICKUPS = [
    { x: 0, y: 0, z: 0, kind: 'armor', every: 30, amount: 50 },
    { x: -12, y: 4.8, z: -12, kind: 'armor', every: 20, amount: 25 }, { x: 12, y: 4.8, z: 12, kind: 'armor', every: 20, amount: 25 },
    { x: 0, y: 0, z: -7, kind: 'rockets', every: 25 }, { x: 0, y: 0, z: 7, kind: 'cells', every: 25 },
    { x: -17, y: 0, z: 0, kind: 'shells', every: 25 }, { x: 17, y: 0, z: 0, kind: 'shells', every: 25 },
    { x: 0, y: 0, z: -14, kind: 'rounds', every: 15 }, { x: 0, y: 0, z: 14, kind: 'rounds', every: 15 }
  ];
  const ARENA_EDGE = 22;                       /* the inner face of the fronts */
  const PAD = { armor: 0x3fd6ff, shells: 0xff8a2a, cells: 0xb678ff, rockets: 0xff4038, rounds: 0xf0c030 };
  /* the two neon families: cool at the north end, warm at the south end, so you always know which way you face */
  const COOL = ['#37e8ff', '#5d9bff'], WARM = ['#ff4fa8', '#ffb23a'];
  /* invented names; the first six hang at the cool north end, the last six at the warm south end */
  const SHOPS = ['NIGHT OWL NOODLES', 'BLUE HERON WASH', 'TIN KETTLE TEAS', 'MOTH & LANTERN BOOKS', 'QUARTZ OPTICAL', 'PAPER FOX PRINTS',
    'MARIGOLD DINER', 'EMBER RECORDS', 'SALT STAR BAKERY', 'COPPER PIG GRILL', 'LUCKY AXLE REPAIRS', 'VIOLET HOUR FLOWERS'];
  const BLADES = ['HOTEL LUMEN', 'PIXEL ARCADE', 'COMET CAFE', 'SUNSET BOWL'];

  /* The fronts, as one picture of 4 x 4 tiles (each 4 m wide and 4.8 m tall) and a second one with only what shines.
     Row 0 brick, row 1 concrete and glass, row 2 shop fronts, row 3 tower core, water tank, plain concrete, shutter. */
  function cityFronts(maxAniso) {
    const mk = () => { const c = document.createElement('canvas'); c.width = c.height = 1024; return c; };
    const day = mk(), lit = mk(), g = day.getContext('2d'), e = lit.getContext('2d');
    e.fillStyle = '#000'; e.fillRect(0, 0, 1024, 1024);
    const box = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
    const glow = (c, x, y, w, h) => { e.fillStyle = c; e.fillRect(x, y, w, h); };
    const speck = (x, y, w, h, n) => { for (let i = 0; i < n; i++) box('rgba(' + (rnd() < 0.5 ? '0,0,0' : '255,240,220') + ',' + rnd() * 0.12 + ')', x + rnd() * (w - 3), y + rnd() * (h - 3), 2 + rnd() * 3, 2 + rnd() * 2); };
    const LIT = ['#e8b060', '#d89a50', '#a8c4e0', '#c8a878'];
    function windows(x, y, n, wide, high, share) {
      const gap = 256 / n;
      for (let i = 0; i < n; i++) {
        const wx = x + i * gap + (gap - wide) / 2;
        box('#2a2630', wx - 4, y - 4, wide + 8, high + 8);
        const on = rnd() < share;
        box(on ? LIT[(rnd() * 4) | 0] : '#141a2a', wx, y, wide, high);
        if (on) { glow(g.fillStyle, wx, y, wide, high); if (rnd() < 0.5) { const b = high * between(0.2, 0.6); box('rgba(20,10,10,.55)', wx, y, wide, b); glow('rgba(0,0,0,.55)', wx, y, wide, b); } }
        else box('rgba(150,180,255,.16)', wx + 3, y + 3, wide * 0.35, high - 6);
        box('#2a2630', wx + wide / 2 - 2, y, 4, high); glow('#000', wx + wide / 2 - 2, y, 4, high);
        box('#8d877f', wx - 7, y + high + 4, wide + 14, 7);
      }
    }
    for (let i = 0; i < 4; i++) {
      /* brick */
      let x = i * 256, y = 0;
      box(['#7c4a3c', '#8a5a44', '#6d4650', '#84503a'][i], x, y, 256, 256);
      g.fillStyle = 'rgba(30,16,14,.45)';
      for (let by = 0; by < 256; by += 9) { g.fillRect(x, y + by, 256, 2); for (let bx = (by / 9) % 2 * 11; bx < 256; bx += 22) g.fillRect(x + bx, y + by, 2, 9); }
      speck(x, y, 256, 256, 420);
      for (let s = 0; s < 2; s++) windows(x, y + s * 128 + 34, i % 2 ? 3 : 2, i % 2 ? 46 : 68, 66, 0.34);
      box('#9a928a', x, y, 256, 8); box('#57504e', x, y + 126, 256, 6);
      /* concrete and glass */
      y = 256;
      box(['#6d7280', '#5d6678', '#7a7478', '#556070'][i], x, y, 256, 256); speck(x, y, 256, 256, 520);
      for (let s = 0; s < 2; s++) { windows(x, y + s * 128 + 30, i < 2 ? 4 : 2, i < 2 ? 46 : 100, 74, 0.28); box('rgba(20,22,32,.6)', x, y + s * 128, 256, 7); }
      box('rgba(0,0,0,.3)', x, y, 5, 256);
      /* shop front: a window with the goods, a door, the name in neon, one row of flats above */
      y = 512;
      const tone = (i < 2 ? COOL : WARM)[i % 2];
      box(['#3c4250', '#40485a', '#54403c', '#4a3844'][i], x, y, 256, 256); speck(x, y, 256, 256, 260);
      windows(x, y + 14, 3, 46, 46, 0.45);
      box('#17141c', x + 6, y + 76, 244, 44); glow('#0c0a12', x + 6, y + 76, 244, 44);
      box('#1b1820', x + 10, y + 132, 160, 100);
      const inside = g.createLinearGradient(0, y + 136, 0, y + 228);
      inside.addColorStop(0, i < 2 ? '#4e8298' : '#9c784c'); inside.addColorStop(1, i < 2 ? '#2c5468' : '#704830');
      box(inside, x + 16, y + 137, 148, 90);
      const dim = e.createLinearGradient(0, y + 136, 0, y + 228);
      dim.addColorStop(0, i < 2 ? '#2e505e' : '#604628'); dim.addColorStop(1, '#141418');
      glow(dim, x + 16, y + 137, 148, 90);
      for (let k = 0; k < 14; k++) { const bx = x + 20 + rnd() * 130, bw = 6 + rnd() * 14, bh = 10 + rnd() * 30; box('rgba(24,18,30,.75)', bx, y + 227 - bh, bw, bh); glow('rgba(0,0,0,.8)', bx, y + 227 - bh, bw, bh); }
      for (const bx of [64, 114]) { box('#1b1820', x + bx, y + 137, 5, 90); glow('#000', x + bx, y + 137, 5, 90); }
      box('#24202a', x + 180, y + 134, 66, 122); box(i < 2 ? '#3c6478' : '#805c38', x + 189, y + 144, 48, 62); glow(i < 2 ? '#14282f' : '#2c1e10', x + 189, y + 144, 48, 62);
      box('#c8c0b0', x + 231, y + 204, 7, 14);
      box('#2e2a34', x, y + 236, 180, 20); box(tone, x + 8, y + 126, 166, 7); glow(tone, x + 8, y + 126, 166, 7);
      /* row 3 */
      y = 768;
      if (i === 0) {                 /* the unfinished core of the crane tower: form-work, holes, a warning band */
        box('#8b8a88', x, y, 256, 256); speck(x, y, 256, 256, 700);
        for (let k = 0; k <= 256; k += 64) { box('rgba(30,30,34,.45)', x, y + Math.min(k, 253), 256, 3); box('rgba(30,30,34,.3)', x + Math.min(k, 253), y, 3, 256); }
        for (let ix = 32; ix < 256; ix += 64) for (let iy = 32; iy < 256; iy += 64) box('#3a3a40', x + ix - 4, y + iy - 4, 8, 8);
        for (let k = 0; k < 16; k++) box(k % 2 ? '#1c1a20' : '#d9a21c', x + k * 16, y + 118, 16, 16);
      } else if (i === 1) {          /* a wooden water tank */
        box('#6a4a34', x, y, 256, 256);
        for (let bx = 0; bx < 256; bx += 21) { box('rgba(0,0,0,.45)', x + bx, y, 3, 256); box('rgba(255,220,170,.07)', x + bx + 3, y, 7, 256); }
        for (const by of [20, 120, 232]) box('#2c2a30', x, y + by, 256, 9);
        speck(x, y, 256, 256, 500);
      } else {                       /* a penthouse wall with a door, and a roller shutter */
        box(i === 2 ? '#686c78' : '#4c5260', x, y, 256, 256); speck(x, y, 256, 256, 400);
        windows(x, y + 22, i === 3 ? 3 : 2, 40, 48, 0.3);      /* the flats above the back doors */
        box('rgba(20,22,32,.6)', x, y + 96, 256, 7);
        if (i === 3) for (let by = 80; by < 256; by += 12) box('rgba(10,10,16,.5)', x + 24, y + by, 208, 4);
        else { box('#33303a', x + 96, y + 140, 64, 116); box('#e0b060', x + 116, y + 158, 24, 20); glow('#c89850', x + 116, y + 158, 24, 20); }
      }
    }
    const tex = (c) => { const t = new THREE.CanvasTexture(c); t.anisotropy = Math.min(4, maxAniso); return t; };
    return { day: tex(day), lit: tex(lit) };
  }

  /* neon names that stand off the walls: one canvas of 4 wide boards, the lower four for the upright blade signs */
  function neonBoards() {
    return canvasTex(512, (g, s) => {
      g.textAlign = 'center'; g.textBaseline = 'middle';
      for (let i = 0; i < 4; i++) {
        const tone = (i < 2 ? COOL : WARM)[i % 2], y = i * 64 + 32;
        g.shadowColor = tone; g.shadowBlur = 14; g.strokeStyle = tone; g.fillStyle = tone; g.lineWidth = 4;
        g.font = 'bold 40px sans-serif'; g.fillText(SHOPS[[7, 2, 6, 11][i]], s / 2, y, s - 40); g.strokeRect(8, i * 64 + 7, s - 16, 50);
        /* blades: letters one under another, in columns in the lower half */
        const x = 64 + i * 128, word = BLADES[i].split(' ')[1];
        g.strokeRect(x - 30, 264, 60, 240);
        g.font = 'bold 36px sans-serif';
        const step = 224 / Math.max(5, word.length);
        for (let k = 0; k < word.length; k++) g.fillText(word[k], x, 272 + step * (k + 0.5));
      }
      g.shadowBlur = 0;
    });
  }

  /* The twelve shop signs, each its own shape: a dark enamel plate, a neon rim and the name. Two columns of six, 512 x 170. */
  function shopSigns(maxAniso) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
    const g = cv.getContext('2d');
    const poly = (pts) => { g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p[0], p[1])); g.closePath(); };
    const oval = (x, y, rx, ry, a0, a1) => { for (let i = 0; i <= 24; i++) { const a = a0 + (a1 - a0) * i / 24; g[i || a0 ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rx, y + Math.sin(a) * ry); } };
    const SHAPE = [
      () => { g.beginPath(); oval(86, 85, 70, 66, Math.PI * 0.5, Math.PI * 1.5); oval(426, 85, 70, 66, -Math.PI * 0.5, Math.PI * 0.5); g.closePath(); },     /* pill */
      () => poly([[16, 28], [496, 28], [496, 142], [16, 142]]),                                                   /* plain board, double rim */
      () => { g.beginPath(); oval(256, 85, 244, 74, 0.0001, Math.PI * 2); g.closePath(); },                        /* oval */
      () => poly([[12, 85], [66, 14], [446, 14], [500, 85], [446, 156], [66, 156]]),                              /* hexagon */
      () => poly([[14, 36], [404, 36], [404, 10], [500, 85], [404, 160], [404, 134], [14, 134]]),                  /* arrow */
      () => { g.beginPath(); g.moveTo(16, 158); g.lineTo(16, 70); g.quadraticCurveTo(256, -40, 496, 70); g.lineTo(496, 158); g.closePath(); },   /* arched */
      () => poly([[10, 22], [502, 22], [456, 85], [502, 148], [10, 148], [56, 85]]),                               /* ribbon */
      () => { g.beginPath(); g.moveTo(20, 132); for (let i = 0; i < 6; i++) g.quadraticCurveTo(20 + i * 79 + 39, -6 + (i % 2) * 8, 20 + (i + 1) * 79, 46); g.lineTo(494, 132); g.quadraticCurveTo(256, 170, 20, 132); g.closePath(); },   /* scalloped */
      () => poly([[52, 14], [460, 14], [460, 50], [500, 50], [500, 120], [460, 120], [460, 156], [52, 156], [52, 120], [12, 120], [12, 50], [52, 50]]),   /* stepped ticket */
      () => poly([[60, 18], [496, 18], [452, 152], [16, 152]]),                                                    /* slanted */
      () => poly([[14, 20], [498, 20], [498, 120], [448, 158], [384, 120], [320, 158], [256, 120], [192, 158], [128, 120], [64, 158], [14, 120]]),     /* saw edge */
      () => { g.beginPath(); oval(92, 85, 80, 78, 0.0001, Math.PI * 2); g.closePath(); g.moveTo(178, 34); g.lineTo(498, 34); g.lineTo(498, 136); g.lineTo(178, 136); g.closePath(); }   /* roundel and board */
    ];
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    for (let i = 0; i < 12; i++) {
      const tone = (i < 6 ? COOL : WARM)[i % 2];
      g.save(); g.translate((i % 2) * 512, Math.floor(i / 2) * (1024 / 6));
      SHAPE[i](); g.fillStyle = '#120f18'; g.fill();
      g.shadowColor = tone; g.shadowBlur = 14; g.strokeStyle = tone; g.lineWidth = 7; g.stroke();
      g.shadowBlur = 0; g.lineWidth = 2; g.strokeStyle = '#fff6ea'; g.stroke();
      const words = SHOPS[i].split(' '), cut = Math.ceil(words.length / 2);
      const lines = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
      const cx = i === 11 ? 338 : i === 4 ? 224 : 256, wide = i === 11 ? 290 : i === 4 ? 350 : i === 2 || i === 9 ? 360 : 390;
      g.font = 'bold 44px ' + (i % 3 === 1 ? 'serif' : i % 3 === 2 ? 'monospace' : 'sans-serif');
      g.shadowColor = tone; g.shadowBlur = 12; g.fillStyle = tone;
      lines.forEach((t, k) => g.fillText(t, cx, (i === 5 ? 98 : 86) + (k - 0.5) * 46, wide));
      if (i === 11) { g.strokeStyle = tone; g.lineWidth = 6; for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; g.beginPath(); g.arc(92 + Math.cos(a) * 26, 85 + Math.sin(a) * 26, 17, 0, 6.3); g.stroke(); } }
      g.shadowBlur = 0; g.restore();
    }
    const t = new THREE.CanvasTexture(cv); t.anisotropy = Math.min(4, maxAniso);
    return t;
  }
  /* sign i of that picture, on an upright board */
  function shopSign(B, i, x, y, z, nx, nz, w) {
    const u = (i % 2) * 0.5, row = Math.floor(i / 2);
    board(B, x, y, z, nx, nz, w, w / 3, u + 0.002, 1 - (row + 1) / 6 + 0.002, u + 0.498, 1 - row / 6 - 0.002);
  }

  function asphalt(maxAniso) {
    const t = canvasTex(512, (g, s) => {
      g.fillStyle = '#3c3f4c'; g.fillRect(0, 0, s, s);
      for (let i = 0; i < 9000; i++) { g.fillStyle = 'rgba(' + (rnd() < 0.6 ? '10,10,16' : '170,180,210') + ',' + rnd() * 0.3 + ')'; g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2); }
      for (let k = 0; k < 60; k++) {
        const x = rnd() * s, y = rnd() * s, rad = 20 + rnd() * 60, gr = g.createRadialGradient(x, y, 0, x, y, rad);
        const c = rnd() < 0.6 ? '8,10,18' : '110,130,180';
        gr.addColorStop(0, 'rgba(' + c + ',.35)'); gr.addColorStop(1, 'rgba(' + c + ',0)');
        g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
    }, true);
    t.anisotropy = Math.min(8, maxAniso);
    return t;
  }

  /* one upright quad of a front, seen from outside: from (ax, az) to (bx, bz), with its piece of the atlas and lamp light */
  function front(B, ax, az, bx, bz, nx, nz, y0, y1, u0, v0, u1, v1, k) {
    const corner = (x, y, z, u, v, dim) => {
      const m = lit(x, y, z);
      B.vert(x, y, z, nx, 0, nz, 0xffffff, dim, u, v);
      const n = B.c.length - 3; B.c[n] *= 1 + m * tint[0]; B.c[n + 1] *= 1 + m * tint[1]; B.c[n + 2] *= 1 + m * tint[2];
    };
    const low = y0 < 0.1 ? k * 0.7 : k;
    corner(ax, y0, az, u0, v0, low); corner(bx, y0, bz, u1, v0, low); corner(bx, y1, bz, u1, v1, k); corner(ax, y1, az, u0, v1, k);
    B.tri4();
  }
  /* tile (col, row) of the atlas, the share f0..f1 of its height */
  function tile(B, ax, az, bx, bz, nx, nz, y0, y1, col, row, f0, f1, k) {
    const E = 1.5 / 1024, v = 1 - (row + 1) / 4;
    front(B, ax, az, bx, bz, nx, nz, y0, y1, col / 4 + E, v + f0 / 4 + E, (col + 1) / 4 - E, v + f1 / 4 - E, k || 1);
  }
  /* an upright neon board: centre, the way it faces, size, and its piece of the board canvas */
  function board(B, x, y, z, nx, nz, w, h, u0, v0, u1, v1) {
    const tx = nz, tz = -nx;
    const q = (s, t, u, v) => B.vert(x + tx * s * w / 2, y + t * h / 2, z + tz * s * w / 2, nx, 0, nz, 0xffffff, 1, u, v);
    q(-1, -1, u0, v0); q(1, -1, u1, v0); q(1, 1, u1, v1); q(-1, 1, u0, v1); B.tri4();
  }

  /* a side view pulled out to a width: points [along, up], nose towards dir. Used for the rounded bodies of the vehicles */
  function prism(B, pts, width, color, x, y, z, dir) {
    const sh = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
    const g = new THREE.ExtrudeGeometry(sh, { depth: width, bevelEnabled: false });
    g.translate(0, 0, -width / 2);
    B.add(g, color, x, y, z, 0, dir < 0 ? Math.PI : 0, 0);
    g.dispose();
  }
  /* the underside from the tail at -end to the nose at +end, with a round arch over each wheel */
  function underside(end, axle, rad, low) {
    const pts = [[-end, low]];
    for (const a of [-axle, axle]) for (let i = 0; i <= 6; i++) { const t = Math.PI * (1 - i / 6); pts.push([a + Math.cos(t) * rad, low - 0.02 + Math.sin(t) * rad]); }
    pts.push([end, low]);
    return pts;
  }
  const CAR_BODY = underside(1.95, 1.25, 0.39, 0.33).concat([[1.95, 0.6], [1.84, 0.76], [1.5, 0.84], [0.78, 0.89], [-1.4, 0.9], [-1.86, 0.84], [-1.95, 0.66]]);
  const CAR_GLASS = [[-1.42, 0.88], [0.8, 0.87], [0.3, 1.15], [-0.98, 1.16]];
  const CAR_ROOF = [[-1.04, 1.13], [0.34, 1.12], [0.2, 1.19], [-0.9, 1.2]];
  /* a bus from the side, in two pieces with the windows between them: the body up to the sills, and the roof */
  const BUS_LOW = underside(3.96, 3.01, 0.52, 0.4).concat([[3.96, 1.2], [-3.96, 1.2]]);
  const BUS_ROOF = [[-3.93, 2.2], [3.84, 2.2], [3.76, 2.33], [3.54, 2.4], [-3.56, 2.4], [-3.84, 2.3]];

  /* Brick or block laid in mortar, in greys so that the wall's own colour tints it. 1.6 x 0.8 m as brick (eight courses,
     four bricks each), stretched further for concrete block. */
  function masonry(maxAniso) {
    const t = canvasTex(512, (g, s) => {
      g.fillStyle = '#77736f'; g.fillRect(0, 0, s, s);
      for (let row = 0; row < 8; row++) for (let i = -1; i < 4; i++) {
        const x = i * 128 + (row % 2) * 64, y = row * 64, v = 190 + ((rnd() * 56) | 0);
        const draw = (dx) => {
          g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; g.fillRect(dx + 3, y + 4, 122, 56);
          g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(dx + 3, y + 4, 122, 3);
          g.fillStyle = 'rgba(0,0,0,.32)'; g.fillRect(dx + 3, y + 56, 122, 4);
        };
        draw(x); if (x + 128 > s) draw(x - s);
      }
      for (let i = 0; i < 5200; i++) { g.fillStyle = 'rgba(' + (rnd() < 0.65 ? '20,16,14' : '255,250,240') + ',' + rnd() * 0.3 + ')'; g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 3, 1 + rnd() * 3); }
    }, true);
    t.anisotropy = Math.min(8, maxAniso);
    return t;
  }
  /* a 4 m stretch of that wall from height y0 to y1, just proud of the front behind it, lit as the fronts are */
  function skin(B, ax, az, tx, tz, nx, nz, y0, y1, color, wide, high) {
    const corner = (u, y) => {
      const x = ax + tx * u + nx * 0.02, z = az + tz * u + nz * 0.02, m = lit(x, y, z);
      B.vert(x, y, z, nx, 0, nz, color, y < 0.1 ? 0.7 : 1, ((ax + az) * (tx + tz) + u) / wide, y / high);
      const n = B.c.length - 3; B.c[n] *= 1 + m * tint[0]; B.c[n + 1] *= 1 + m * tint[1]; B.c[n + 2] *= 1 + m * tint[2];
    };
    corner(0, y0); corner(CELL, y0); corner(CELL, y1); corner(0, y1); B.tri4();
  }
  /* The ground floor of a shop front, at arm's length: a stone plinth, frames on the window and the door, a handle. The
     places match the painted tile (window 0.25 to 2.55 m along, door 2.8 to 3.85 m). */
  function shopTrim(steel, skins, ax, az, tx, tz, nx, nz) {
    const P = (u, y, w, h, d, color) => onFace(steel, ax, az, tx, tz, nx, nz, u, y, w, h, d, color);
    skin(skins, ax, az, tx, tz, nx, nz, 0, 0.5, 0x77727a, 3.2, 1.6);
    P(2, 0.52, CELL, 0.06, 0.08, 0x8d8a92);
    for (const u of [0.26, 1.2, 2.14, 2.55]) P(u, 1.38, 0.06, 1.66, 0.05, 0x14131a);
    for (const y of [0.6, 1.78, 2.2]) P(1.41, y, 2.34, 0.06, 0.05, 0x14131a);
    for (const u of [2.82, 3.83]) P(u, 1.15, 0.09, 2.3, 0.06, 0x17151c);
    P(3.33, 2.3, 1.1, 0.09, 0.06, 0x17151c); P(3.33, 0.28, 0.9, 0.34, 0.04, 0x6a6e7a);
    P(3.62, 1.12, 0.05, 0.42, 0.09, 0xc8c0a8); P(3.62, 1.42, 0.09, 0.09, 0.03, 0x34323c);
    P(3.33, 0.95, 0.86, 0.05, 0.055, 0x2a2830); P(3.33, 1.66, 0.86, 0.04, 0.05, 0x2a2830); P(3.12, 1.44, 0.22, 0.28, 0.05, 0xb8b098);
    /* behind the glass: two shelves of goods and a hanging card, so a window met up close is not one flat light */
    for (const y of [0.94, 1.36]) {
      P(1.41, y, 2.22, 0.045, 0.03, 0x241c24);
      for (let k = 0; k < 6; k++) {
        const w = between(0.1, 0.24), tall = between(0.09, 0.3);
        P(0.46 + k * 0.38 + between(-0.04, 0.04), y + 0.022 + tall / 2, w, tall, 0.024, [0x3a2c38, 0x7a3c34, 0x2e5058, 0x8a7040, 0x444058][(rnd() * 5) | 0]);
      }
    }
    P(1.67, 2.04, 0.015, 0.2, 0.035, 0x14131a); P(1.67, 1.9, 0.4, 0.17, 0.04, 0xb8b098); P(1.67, 1.9, 0.28, 0.04, 0.045, 0x8a3a44);
  }
  /* A back wall or the crane tower's foot: real courses up to 2.9 m over a dark plinth, a stone band on top, and one of a
     back door, a run of pipes, pasted bills or a roller shutter */
  function backWall(steel, far, skins, ax, az, tx, tz, nx, nz, y0, style, kind) {
    const P = (u, y, w, h, d, color) => onFace(steel, ax, az, tx, tz, nx, nz, u, y, w, h, d, color);
    if (style === 0) skin(skins, ax, az, tx, tz, nx, nz, y0, 2.9, 0x8a5646, 1.6, 0.8);             /* brick */
    else skin(skins, ax, az, tx, tz, nx, nz, y0, 2.9, style === 1 ? 0x70747f : 0x8d8c8a, 3.2, 2.4); /* block */
    if (y0 < 0.1) { P(2, 0.19, CELL, 0.38, 0.05, 0x3a3842); P(2, 0.41, CELL, 0.06, 0.08, 0x77747c); }
    P(2, 2.94, CELL, 0.12, 0.1, 0x8d8a90);
    if (y0 > 0.1) return;
    const pipe = (u) => {
      P(u, 1.46, 0.11, 2.9, 0.11, 0x565c68);
      for (const y of [0.55, 1.45, 2.35]) P(u, y, 0.17, 0.07, 0.13, 0x2c2e38);
    };
    if (kind === 0) {                                     /* a steel door with a lamp over it */
      P(1.9, 1.11, 1.22, 2.22, 0.04, 0x1d1b22); P(1.9, 1.08, 1.04, 2.12, 0.065, style === 0 ? 0x3c5a5e : 0x6e4438);
      P(1.9, 0.62, 0.86, 0.5, 0.08, 0x2e3440); P(1.9, 1.74, 0.34, 0.26, 0.08, 0x14161e);
      P(2.27, 1.08, 0.06, 0.24, 0.13, 0xc8c0a8);
      P(1.9, 2.42, 0.34, 0.14, 0.18, 0x23242e); onFace(far, ax, az, tx, tz, nx, nz, 1.9, 2.34, 0.22, 0.05, 0.1, 0xffd89a, 0.07);
      P(3.0, 1.35, 0.3, 0.42, 0.1, 0x8a909e); P(3.0, 0.95, 0.045, 0.4, 0.05, 0x2c2e38);
      pipe(0.4);
    } else if (kind === 1) {                              /* pipes, a meter box, a hose reel */
      pipe(0.7); pipe(1.02);
      P(2.3, 2.3, 2.4, 0.09, 0.09, 0x565c68);
      P(2.55, 1.35, 0.6, 0.8, 0.18, 0x6e7482); P(2.55, 1.52, 0.4, 0.22, 0.2, 0x262a36); P(2.55, 1.15, 0.06, 0.1, 0.22, 0xd9a21c);
      P(2.55, 2.0, 0.07, 0.56, 0.07, 0x2c2e38);
      P(3.5, 0.95, 0.42, 0.42, 0.1, 0x8a3a30); P(3.5, 0.95, 0.16, 0.16, 0.13, 0x23242e);
    } else if (kind === 2) {                              /* bills pasted up, one over another: shapes, no names */
      const bill = (u, y, ink, out) => {
        const Q = (du, dy, w, h, color, k) => onFace(steel, ax, az, tx, tz, nx, nz, u + du, y + dy, w, h, 0.006, color, out + k * 0.004);
        Q(0, 0, 0.66, 0.92, 0xc9c1ac, 0); Q(0, 0.14, 0.54, 0.46, ink, 1); Q(0.09, 0.2, 0.2, 0.2, 0xe8c070, 2);
        for (let k = 0; k < 3; k++) Q(-0.03 * k, -0.19 - k * 0.09, 0.52 - k * 0.1, 0.045, 0x2c2a34, 1);
      };
      bill(0.95, 1.5, 0x8a3a54, 0.022); bill(1.6, 1.42, 0x2e5c70, 0.036); bill(2.3, 1.55, 0x4a3c70, 0.024);
      pipe(3.45);
      P(1.6, 0.88, 1.9, 0.05, 0.05, 0x2c2e38);
    } else {                                              /* a roller shutter in its frame */
      for (let y = 0.5; y < 2.4; y += 0.17) P(1.85, y, 2.3, 0.13, 0.04 + (y % 0.34 > 0.17 ? 0.008 : 0), 0x666c7a);
      for (const u of [0.62, 3.08]) P(u, 1.28, 0.12, 2.5, 0.09, 0x2c2e38);
      P(1.85, 2.56, 2.6, 0.28, 0.2, 0x3a3e4a); P(1.85, 0.52, 0.3, 0.06, 0.09, 0xc8c0a8);
      P(1.85, 0.3, 2.34, 0.1, 0.06, 0xd9a21c);
      pipe(3.55);
    }
  }

  function buildDuel(scene, T, phone) {
    const P = PLANS.arena, map = P.map, H0 = drawn(P);
    const walls = new Builder(), roof = new Builder(), steel = new Builder(), far = new Builder(), neon = new Builder();
    const atlas = cityFronts(8), road = asphalt(8), boards = neonBoards(), signs = new Builder(), shopNames = shopSigns(8);
    const skins = new Builder(), courses = masonry(8);
    let hung = 0, hungS = 0;
    bakeLamps = DUEL_LAMPS; tint = [1.25, 0.8, 0.42];
    const glass = 0x10182a, tyre = 0x0e0d12, chrome = 0xaab4c8;
    const WHEEL = new THREE.CylinderGeometry(0.44, 0.44, 0.3, 11), HUB = new THREE.CylinderGeometry(0.17, 0.17, 0.02, 7), CARWHEEL = new THREE.CylinderGeometry(0.31, 0.31, 0.22, 20);
    const CARRIM = new THREE.CylinderGeometry(0.19, 0.19, 0.02, 16), CARCAP = new THREE.CylinderGeometry(0.07, 0.07, 0.02, 10);
    const LAMP = new THREE.CylinderGeometry(0.12, 0.12, 0.02, 8), LAMPRIM = new THREE.CylinderGeometry(0.17, 0.17, 0.015, 8);

    /* ---- every solid cell: a front, a roof, or a thing parked in the street ---- */
    const done = new Uint8Array(N * N);
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const ch = map[r][c], h = H0(c, r), x = x0of(c), z = x0of(r);
      if (h <= 0) continue;
      const north = z + 2 < 0 || (z + 2 === 0 && x + 2 < 0);
      if (h < 4.8) {
        if (done[r * N + c]) continue;
        /* two 'c' cells in a row are one long bus: solid to the sills (1.2), a roof from 2.2 to 2.4, thin pillars between
           and nothing else in the window band, because that is exactly what shots and sight lines meet (gridCast) */
        const two = map[r][c + 1] === ch, len = two ? 8 : 4, cx = x + len / 2, cz = z + 2;
        if (two) done[r * N + c + 1] = 1;
        const paint = north ? 0x2b7d8c : 0xb0483a, cream = 0xe4ddc8, dir = north ? 1 : -1, end = len / 2;
        prism(steel, BUS_LOW, 3.92, paint, cx, 0, cz, dir);
        prism(steel, BUS_ROOF, 3.92, paint, cx, 0, cz, dir);
        steel.box(cx, 0.45, cz, len - 0.3, 0.16, 3.2, 0x14141c);          /* the chassis, dark behind the arches */
        steel.box(cx, 1.2, cz, len - 0.3, 0.012, 3.6, 0x14141c);          /* the inside, seen over the sills */
        /* rows of seats, painted flat on the deck so that they hide nothing you could shoot, and three thin grab poles */
        for (let u = -end + 0.65; u < end - 1.5; u += 0.95) for (const w of [-1.3, -0.72, 0.72, 1.3]) {
          steel.box(cx + dir * u, 1.209, cz + w, 0.56, 0.006, 0.5, north ? 0x8a4a2e : 0x2e5c66);
          steel.box(cx + dir * (u - 0.32), 1.214, cz + w, 0.12, 0.008, 0.52, cream);
        }
        for (const u of [-1.2, 1.0, 2.9]) steel.box(cx + dir * u, 1.7, cz + (u > 0 && u < 2 ? -0.35 : 0.35), 0.035, 1.0, 0.035, 0xe0a81e);
        steel.box(cx - dir * 0.15, 2.385, cz, len - 1.2, 0.04, 3.6, 0x767e92);     /* a grey roof: you stand on it */
        far.box(cx, 2.192, cz, len - 2.2, 0.016, 0.22, 0xffdc9a);         /* the light strip on the ceiling */
        /* the lit name over the windscreen */
        far.box(cx + dir * (end - 0.17), 2.27, cz, 0.05, 0.1, 1.5, 0xffc860);
        for (const s of [-1, 1]) {
          /* pillars: the two corners and three between; the windscreen's two lean with the nose */
          for (const u of [-end + 0.09, -2.05, 0, 2.05]) steel.box(cx + dir * u, 1.7, cz + s * 1.92, 0.09, 1.02, 0.08, 0x23242e);
          steel.bar(cx + dir * (end - 0.08), 1.19, cz + s * 1.91, cx + dir * (end - 0.15), 2.22, cz + s * 1.91, 0.09, 0x23242e);
          /* the frame round the band: a cream sill and a dark header */
          steel.box(cx - dir * 0.02, 1.17, cz + s * 1.97, len - 0.1, 0.06, 0.03, cream);
          steel.box(cx - dir * 0.08, 2.215, cz + s * 1.965, len - 0.35, 0.035, 0.02, 0x23242e);
          const mx = cx + dir * (end - 0.2);
          steel.bar(mx, 1.75, cz + s * 1.94, mx + dir * 0.14, 1.72, cz + s * 2.1, 0.05, 0x1a1c24);
          steel.box(mx + dir * 0.15, 1.56, cz + s * 2.1, 0.08, 0.34, 0.16, 0x1a1c24);
          for (const d of [1.95, len - 1.95]) {          /* two doors, their lights now below the sills */
            steel.box(x + d, 0.8, cz + s * 1.972, 0.9, 0.8, 0.02, 0x2a2c38);
            for (const e of [-0.21, 0.21]) far.box(x + d + e, 0.88, cz + s * 1.985, 0.3, 0.46, 0.01, 0x5a6c8c);
          }
          far.box(cx, 2.29, cz + s * 1.97, len * 0.45, 0.09, 0.02, north ? 0x37e8ff : 0xffb23a);
          steel.box(cx - dir * 0.05, 0.9, cz + s * 1.974, len - 0.35, 0.07, 0.02, cream);
          for (const w of [0.95, len - 0.95]) { steel.add(WHEEL, tyre, x + w, 0.44, cz + s * 1.82, Math.PI / 2); steel.add(HUB, 0x6a7284, x + w, 0.44, cz + s * 1.975, Math.PI / 2); }
        }
        steel.bar(cx + dir * (end - 0.06), 1.19, cz, cx + dir * (end - 0.13), 2.22, cz, 0.06, 0x23242e);      /* windscreen and rear window mullions */
        steel.box(cx - dir * (end - 0.09), 1.7, cz, 0.07, 1.02, 0.07, 0x23242e);
        for (const s of [-1, 1]) {                     /* round headlamps at the nose, tall red lamps at the tail, bumpers */
          const ex = cx + s * dir * (end - 0.005);
          for (const w of [-1.45, 1.45]) {
            if (s > 0) { steel.add(LAMPRIM, chrome, ex, 0.84, cz + w, 0, 0, Math.PI / 2); far.add(LAMP, 0xfff0c0, ex + dir * 0.012, 0.84, cz + w, 0, 0, Math.PI / 2); }
            else far.box(ex, 0.88, cz + w, 0.04, 0.46, 0.2, 0xff3830);
          }
          if (s > 0) for (let k = -0.5; k <= 0.5; k += 0.25) steel.box(ex, 0.86 + k * 0.4, cz, 0.04, 0.05, 1.7, 0x23242e);
          steel.box(ex + s * dir * 0.02, 0.55, cz, 0.08, 0.2, 3.7, 0x8a92a4);
        }
        for (let i = 1.0; i < len - 1.2; i += 2.4) steel.box(x + i + 0.4, h - 0.015, cz, 1.0, 0.06, 1.5, 0x59627a);
        continue;
      }
      const scaffold = ch === 'T' && r === 8 && Math.abs(c - 8) === 1;      /* the two decks beside the crane tower */
      const variant = (c * 3 + r * 5 + (c > 8 ? 1 : 0)) % 4;
      for (let k = 0; k < 4; k++) {
        const s = SIDES[k], nx = s[2], nz = s[3], tx = s[4], tz = s[5];
        const nb = H0(c + s[0], r + s[1]);
        if (nb < 0 || nb >= h - 0.01) continue;
        const ax = nx ? x + (nx > 0 ? CELL : 0) : x + (tx > 0 ? 0 : CELL), az = nz ? z + (nz > 0 ? CELL : 0) : z + (tz > 0 ? 0 : CELL);
        const bx = ax + tx * CELL, bz = az + tz * CELL;
        const top = ch === 'V' ? Math.min(h, 7.2) : h;
        const kind = (c + r * 3 + k) % 4;
        if (nb < 2 && (ch === 'P' || scaffold)) backWall(steel, far, skins, ax, az, tx, tz, nx, nz, nb, 2, (r * 2 + c + k) % 2);
        for (let y = nb; y < top - 0.01;) {
          const base = Math.floor((y + 0.01) / 4.8) * 4.8, end = Math.min(top, base + 4.8), f0 = (y - base) / 4.8, f1 = (end - base) / 4.8;
          if (ch === 'P') tile(walls, ax, az, bx, bz, nx, nz, y, end, 0, 3, f0, f1);
          else if (scaffold) tile(walls, ax, az, bx, bz, nx, nz, y, end, 0, 3, f0 * 0.45, f1 * 0.45);      /* bare form-work, no windows */
          else if (base === 0) {                       /* shops on the streets; shutters and back doors in the alleys, and here and there */
            const lane = P.lane(c + s[0], r + s[1]), back = lane || (c * 3 + r + k) % 3 === 2;
            if (ch !== 'P' && !scaffold && back && nb < 2) backWall(steel, far, skins, ax, az, tx, tz, nx, nz, nb, north ? (c + r) % 2 : 1 - (c + r) % 2, kind);
            if (back) { tile(walls, ax, az, bx, bz, nx, nz, y, end, (c + r) % 3 ? 3 : 2, 3, f0, f1); if (lane) far.box((ax + bx) / 2 + nx * 0.04, 3.1, (az + bz) / 2 + nz * 0.04, tx ? 0.34 : 0.07, 0.14, tz ? 0.34 : 0.07, north ? 0x9ff0ff : 0xffc070); }
            else {
              tile(walls, ax, az, bx, bz, nx, nz, y, end, (north ? 0 : 2) + ((c + (r >> 1)) % 2), 2, f0, f1);
              if (nb === 0) shopTrim(steel, skins, ax, az, tx, tz, nx, nz);
              const name = north ? hung++ % 6 : 6 + (hungS++ % 6);
              shopSign(signs, name, (ax + bx) / 2 + nx * 0.07, 3.22, (az + bz) / 2 + nz * 0.07, nx, nz, 3.15);
            }
          }
          else tile(walls, ax, az, bx, bz, nx, nz, y, end, (variant + (base > 5 ? 2 : 0)) % 4, ch === '#' ? (((c + r) >> 1) % 2) : (c < 5) === (r < 5) ? 0 : 1, f0, f1);
          y = end;
        }
        if (ch === 'V' && h > 7.2) {                    /* the water tank or the penthouse on the roof */
          const lo = Math.max(7.2, nb);
          tile(walls, ax, az, bx, bz, nx, nz, lo, h, (c < 5) === (r < 5) ? 1 : 2, 3, (lo - 7.2) / 4.8, 0.5);
        }
        /* drain pipes and air units: flat to the wall, and above your head */
        const dice = (c * 7 + r * 3 + k * 5) % 6, mx0 = (ax + bx) / 2, mz0 = (az + bz) / 2;
        if (!scaffold && ch !== 'P') {
          if (dice < 2 && top - Math.max(nb, 3.2) > 1) { const u = dice ? 0.7 : -0.9; steel.box(mx0 + tx * u + nx * 0.14, 3.45, mz0 + tz * u + nz * 0.14, tx ? 0.8 : 0.28, 0.5, tz ? 0.8 : 0.28, 0x8a909e); steel.box(mx0 + tx * u + nx * 0.29, 3.45, mz0 + tz * u + nz * 0.29, tx ? 0.55 : 0.02, 0.32, tz ? 0.55 : 0.02, 0x262a36); }
          if (dice === 3) steel.box(mx0 + tx * 1.82 + nx * 0.07, (nb + top) / 2, mz0 + tz * 1.82 + nz * 0.07, 0.12, top - nb, 0.12, 0x343240);
        }
        if (ch === '#') continue;
        /* the edge of a roof: a thin coping you can see from the street; yellow where the fire steps go */
        const ex = (ax + bx) / 2 - nx * 0.11, ez = (az + bz) / 2 - nz * 0.11;
        const lip = h < 5 ? YELLOW : ch === 'P' ? YELLOW : 0x8f98ac;
        steel.box(ex, h + 0.035, ez, tx ? CELL : 0.22, 0.07, tz ? CELL : 0.22, lip);
        if (h >= 4.8 && ch !== 'P') {
          steel.box((ax + bx) / 2 + nx * 0.05, 4.78, (az + bz) / 2 + nz * 0.05, tx ? CELL : 0.1, 0.14, tz ? CELL : 0.1, 0x2c2a36);
          if (nb === 0 && !scaffold && !P.lane(c + s[0], r + s[1]) && (c * 3 + r + k) % 3 !== 2) {   /* a shop awning, high enough to run under; none in the alleys, where you wall run */
            const mx = (ax + bx) / 2 + nx * 0.32, mz = (az + bz) / 2 + nz * 0.32;
            if ((c + r + k) % 2 === 0) for (let i = -1.5; i <= 1.5; i += 0.5) steel.box(mx + tx * i, 2.62, mz + tz * i, tx ? 0.5 : 0.64, 0.06, tz ? 0.5 : 0.64, (i * 2) % 2 ? 0xe8e0d0 : north ? 0x1f7f98 : 0xb03860);
          }
        }
        if (scaffold) for (const u of [0.15, 1.35, 2.65, 3.85]) steel.bar(ax + tx * u + nx * 0.06, 0, az + tz * u + nz * 0.06, ax + tx * u + nx * 0.06, h, az + tz * u + nz * 0.06, 0.09, 0xd9a21c);
        if (scaffold) for (const y of [1.6, 3.2]) steel.bar(ax + nx * 0.07, y, az + nz * 0.07, bx + nx * 0.07, y, bz + nz * 0.07, 0.08, 0xd9a21c);
      }
      if (ch === '#') { roof.top(x, z, x + CELL, z + CELL, h, 0x262838, 1); continue; }
      roof.top(x, z, x + CELL, z + CELL, h, ch === 'P' ? 0xb8b6b0 : ch === 'V' ? 0x8c7a6c : ch === 'U' ? 0x6c7084 : 0x80747c, 1);
      /* roof dressing, flat enough to walk over */
      if (ch === 'U' && (c + r) % 2 === 0) { steel.box(x + 1.2, h + 0.09, z + 1.3, 1.3, 0.18, 0.9, 0x767e90); for (let i = 0; i < 4; i++) steel.box(x + 0.75 + i * 0.3, h + 0.19, z + 1.3, 0.14, 0.03, 0.74, DARK); }
      if (ch === 'T' && !scaffold) steel.box(x + 2.6, h + 0.05, z + 2.5, 0.5, 0.1, 2.0, 0x525a6c);
      if (ch === 'P') for (let i = -1; i <= 1; i += 2) { steel.box(x + 2 + i * 1.85, h + 0.55, z + 0.15, 0.1, 1.0, 0.1, YELLOW); steel.box(x + 2 + i * 1.85, h + 0.55, z + 3.85, 0.1, 1.0, 0.1, YELLOW); }
    }

    /* ---- roof cover and the fire-escape steps: drawn to fill exactly what is solid (EXTRAS) ---- */
    const SUN = new THREE.CylinderGeometry(0.27, 0.27, 0.006, 16);
    const FAN = new THREE.CylinderGeometry(0.42, 0.42, 0.04, 14), FANHUB = new THREE.CylinderGeometry(0.1, 0.1, 0.02, 8);
    for (const b of EXTRAS) {
      const { x, z, sx, sz, y0, y1 } = b, hh = y1 - y0, mid = (y0 + y1) / 2;
      if (b.kind === 'vent' || b.kind === 'stack') {
        steel.box(x, y0 + 0.08, z, sx, 0.16, sz, 0x3a4050);
        steel.box(x, mid, z, sx - 0.12, hh - 0.14, sz - 0.12, b.kind === 'vent' ? 0x8c94a6 : 0x77808f);
        steel.box(x, y1 - 0.05, z, sx, 0.1, sz, 0xaab2c2);
        for (let y = y0 + 0.35; y < y1 - 0.3; y += 0.16) for (const s of [-1, 1]) steel.box(x, y, z + s * (sz / 2 - 0.05), sx * 0.68, 0.05, 0.03, 0x262a36);
        for (const o of b.kind === 'stack' ? [-0.55, 0.55] : [0]) { steel.add(FAN, 0x1a1c24, x + o, y1 + 0.005, z); steel.add(FANHUB, 0x8a92a4, x + o, y1 + 0.02, z); }
        far.box(x + b.s * (sx / 2 - 0.05), mid + 0.15, z, 0.02, 0.07, 0.07, 0x60ff90);
      } else if (b.kind === 'light') {                  /* a skylight: a curb and two panes, lit from the room below */
        steel.box(x, y0 + hh * 0.35, z, sx, hh * 0.7, sz, 0x50566a);
        far.box(x, y1 - hh * 0.2, z, sx - 0.2, hh * 0.22, sz - 0.2, b.s > 0 ? 0x6a96b4 : 0xc89858);
        for (let k = -1; k <= 1; k++) steel.box(x, y1 - 0.03, z + k * (sz / 2 - 0.12), sx, 0.06, 0.09, 0x2c3040);
        for (const s of [-1, 0, 1]) steel.box(x + s * (sx / 2 - 0.06), y1 - 0.03, z, 0.09, 0.06, sz, 0x2c3040);
      } else if (b.kind === 'board') {                  /* the back of a billboard: sheet steel on a frame, its face to the street */
        const back = x - b.s * sx / 2, f = x + b.s * sx / 2;
        steel.box(x, y0 + 0.2 + (hh - 0.2) / 2, z, sx - 0.14, hh - 0.2, sz, 0x3c4254);
        for (let k = -sz / 2 + 0.05; k <= sz / 2; k += (sz - 0.1) / 4) { steel.box(back + b.s * 0.03, mid, z + k, 0.08, hh, 0.1, 0x8a5a30); steel.bar(back, y1 - 0.5, z + k, back - b.s * 0.55, y0, z + k, 0.06, 0x5a3a24); }
        for (const y of [y0 + 0.5, y1 - 0.25]) steel.box(back + b.s * 0.02, y, z, 0.06, 0.1, sz, 0x8a5a30);
        steel.box(x, y1 - 0.04, z, sx + 0.06, 0.08, sz + 0.06, 0xaab2c2);
        shopSign(signs, b.s > 0 ? 3 : 9, f + b.s * 0.01, y0 + 1.35, z, b.s, 0, sz - 0.15);
      } else if (b.kind === 'car') {                    /* a parked car: 1.2 to the roof, nose with the traffic */
        const px = x, pz = z, d = b.s, body = [0x9a2f38, 0x28588c, 0xd0a020, 0x50586a][(Math.round(Math.abs(x) + Math.abs(z)) + (b.s > 0 ? 0 : 1)) % 4];
        prism(steel, CAR_BODY, 1.9, body, px, 0, pz, d);
        steel.box(px, 0.4, pz, 3.5, 0.14, 1.3, 0x101018);
        prism(far, CAR_GLASS, 1.74, glass, px, 0, pz, d);
        prism(steel, CAR_ROOF, 1.78, body, px, 0, pz, d);
        for (const e of [-0.875, 0.875]) {
          for (const q of [[0.78, 0.87, 0.3, 1.15], [-0.34, 0.88, -0.36, 1.15], [-1.4, 0.89, -0.98, 1.16]]) steel.bar(px + d * q[0], q[1], pz + e, px + d * q[2], q[3], pz + e, 0.07, body);
          steel.box(px - d * 0.3, 0.885, pz + e * 1.09, 2.2, 0.035, 0.02, chrome);
          steel.box(px + d * 0.72, 0.94, pz + e * 1.12, 0.14, 0.12, 0.2, body);
        }
        for (const a of [-1.25, 1.25]) for (const e of [-0.84, 0.84]) { steel.add(CARWHEEL, tyre, px + a, 0.31, pz + e, Math.PI / 2, 0, 0); steel.add(CARRIM, 0x9aa2b4, px + a, 0.31, pz + e * 1.14, Math.PI / 2, 0, 0);
          for (let k = 0; k < 5; k++) { const t = k * 1.2566; steel.bar(px + a, 0.31, pz + e * 1.155, px + a + Math.cos(t) * 0.16, 0.31 + Math.sin(t) * 0.16, pz + e * 1.155, 0.028, 0x3a4050); }
          steel.add(CARCAP, chrome, px + a, 0.31, pz + e * 1.172, Math.PI / 2, 0, 0); }
        for (const e of [-0.62, 0.62]) { far.add(LAMP, 0xfff0c0, px + d * 1.95, 0.63, pz + e, 0, 0, Math.PI / 2); far.box(px - d * 1.955, 0.68, pz + e, 0.02, 0.13, 0.34, 0xd02828); }
        steel.box(px + d * 1.955, 0.47, pz, 0.03, 0.14, 0.7, 0x14141c); steel.box(px - d * 1.957, 0.56, pz, 0.02, 0.13, 0.45, 0xd8d4c4);
        for (const e of [-0.954, 0.954]) {                /* door shut lines and handles, a dark sill between the wheels, an orange marker */
          for (const u of [0.66, -0.2, -1.0]) steel.box(px + d * u, 0.66, pz + e, 0.022, 0.44, 0.012, 0x14141c);
          for (const u of [0.02, -0.82]) steel.box(px + d * u, 0.76, pz + e * 1.008, 0.17, 0.035, 0.022, chrome);
          steel.box(px, 0.39, pz + e, 1.66, 0.13, 0.02, 0x1a1c24);
          far.box(px + d * 1.72, 0.66, pz + e, 0.13, 0.07, 0.012, 0xffa030);
        }
      } else if (b.kind === 'barrier') {                /* a concrete road barrier with a hazard stripe: chest high */
        const long = sx > sz, len = long ? sx : sz;
        steel.box(x, 0.2, z, sx, 0.4, sz, 0x5c606a);
        steel.box(x, 0.75, z, long ? sx : 0.4, 0.7, long ? 0.4 : sz, 0x70747e);
        steel.box(x, 1.15, z, long ? sx : 0.46, 0.1, long ? 0.46 : sz, 0x838792);
        for (let k = -len / 2 + 0.3; k < len / 2; k += 0.8) steel.box(x + (long ? k : 0), 0.78, z + (long ? 0 : k), long ? 0.4 : 0.44, 0.34, long ? 0.44 : 0.4, k * 2.5 % 2 < 1 ? YELLOW : 0x1c1c22);
        far.box(x + (long ? len / 2 - 0.2 : 0), 1.24, z + (long ? 0 : len / 2 - 0.2), 0.14, 0.1, 0.14, 0xffa030);
      } else if (b.kind === 'shelter') {
        /* a two-sided bus shelter: a solid dark back wall (it still fills its footprint up to 2.4) in a steel frame, a
           roof that reaches out over a bench on either side, dim glazing, and one poster on a third of each face */
        const cool = b.s > 0, trim = cool ? 0x37b8d8 : 0xe8884a;
        const art = cool ? [0x1b3a55, 0x9fe4e8, 0x2a6478, 0x102638] : [0x4a2140, 0xffb466, 0x8a3a5a, 0x2a1228];
        steel.box(x, 1.2, z, sx, 2.4, sz, 0x242936);
        steel.box(x, 0.14, z, sx + 0.04, 0.28, sz + 0.02, 0x4a505e);
        for (const e of [-1, 1]) steel.box(x, 1.2, z + e * (sz / 2 - 0.05), sx + 0.08, 2.4, 0.11, 0x8a92a4);
        steel.box(x, 2.37, z, sx + 0.1, 0.07, sz + 0.1, 0x8a92a4);
        steel.box(x, 2.34, z, 1.9, 0.06, sz + 0.24, 0x3a4254);
        for (const f of [-1, 1]) {
          const face = x + f * sx / 2, at = (out) => face + f * out;
          const pz = z + f * 0.82, bz = z - f * 0.82;             /* the poster's end of this face, and the bench's */
          steel.box(x + f * 0.95, 2.34, z, 0.07, 0.11, sz + 0.26, 0x8a92a4);
          far.box(x + f * 0.988, 2.34, z, 0.006, 0.025, sz - 0.2, trim);
          for (const e of [-1, 1]) steel.bar(face, 1.92, z + e * (sz / 2 - 0.05), x + f * 0.9, 2.31, z + e * (sz / 2 - 0.05), 0.05, 0x6a7284);
          /* the poster, in a lit case: a low sun over two ridges, and a caption in bars */
          const P = (out, y, w, h, dz, color) => far.box(at(out), y, pz + dz, 0.008, h, w, color);
          steel.box(at(0.008), 1.28, pz, 0.016, 1.86, 1.64, 0x8a92a4);
          P(0.02, 1.28, 1.52, 1.74, 0, art[0]);
          far.add(SUN, art[1], at(0.028), 1.62, pz + f * 0.2, 0, 0, Math.PI / 2);
          for (const [pts, color, out] of [[[[-0.76, 0.82], [0.76, 0.82], [0.76, 1.12], [0.3, 1.52], [-0.2, 1.06]], art[2], 0.036],
            [[[-0.76, 0.66], [0.76, 0.66], [0.76, 0.86], [-0.34, 1.34], [-0.76, 1.08]], art[3], 0.046]]) {
            const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map((q) => new THREE.Vector2(q[0], q[1]))), { depth: 0.006, bevelEnabled: false });
            far.add(g, color, at(out), 0, pz, 0, -Math.PI / 2, 0);
            g.dispose();
          }
          P(0.05, 0.62, 1.52, 0.3, 0, art[3]);
          P(0.058, 0.68, 0.96, 0.09, 0, 0xd8d4c8);
          P(0.058, 0.54, 0.6, 0.045, 0, art[1]);
          /* the other two thirds: dark glazing between thin bars, a timetable, the bench */
          for (const e of [-0.38, 0.38]) far.box(at(0.006), 1.52, bz + e, 0.008, 1.1, 0.7, 0x141c2e);
          for (const e of [-0.76, 0, 0.76]) steel.box(at(0.02), 1.52, bz + e, 0.03, 1.18, 0.045, 0x6a7284);
          for (const y of [0.94, 2.1]) steel.box(at(0.02), y, bz, 0.03, 0.05, 1.56, 0x6a7284);
          far.box(at(0.022), 1.55, bz + f * 0.38, 0.008, 0.46, 0.34, 0x8c8a80);
          for (let k = 0; k < 5; k++) far.box(at(0.03), 1.71 - k * 0.075, bz + f * 0.38, 0.006, 0.018, 0.26, 0x2a2c38);
          steel.box(at(0.22), 0.5, bz, 0.34, 0.06, 1.56, 0xa8702e);
          steel.box(at(0.04), 0.74, bz, 0.04, 0.12, 1.56, 0xa8702e);
          for (const e of [-0.66, 0.66]) { steel.box(at(0.28), 0.24, bz + e, 0.05, 0.47, 0.07, 0x4a505e); steel.box(at(0.14), 0.45, bz + e, 0.3, 0.04, 0.06, 0x4a505e); }
        }
      } else if (b.kind === 'planter') {                /* a square concrete planter with a clipped hedge */
        steel.box(x, 0.4, z, sx, 0.8, sz, 0x7c808c);
        steel.box(x, 0.82, z, sx + 0.06, 0.08, sz + 0.06, 0xa4a9b2);
        steel.box(x, 1.02, z, sx - 0.3, 0.36, sz - 0.3, b.s > 0 ? 0x2c5a40 : 0x34603a);
        for (const i of [-1, 1]) for (const j of [-1, 1]) steel.box(x + i * 0.5, 1.12, z + j * 0.5, 0.7, 0.16, 0.7, 0x3a7048);
      } else {                                          /* a landing of the fire escape: an iron stair block against the shop wall */
        const lo = b.y0, out = -b.s;
        steel.box(x, lo + (y1 - lo) / 2, z, sx - 0.14, y1 - lo - 0.08, sz - 0.14, 0x2a2c38);
        for (const i of [-1, 1]) for (const j of [-1, 1]) steel.box(x + i * (sx / 2 - 0.05), y1 / 2 + lo / 2, z + j * (sz / 2 - 0.05), 0.1, y1 - lo, 0.1, 0x6a7284);
        steel.box(x, y1 - 0.04, z, sx, 0.08, sz, 0x50586a);
        steel.box(x, y1 - 0.04, z - out * (sz / 2), sx, 0.09, 0.05, YELLOW);
        for (let y = lo + 0.25, k = 0; y < y1 - 0.15; y += 0.22, k++) steel.box(x + ((k % 8) / 8 - 0.44) * sx * 0.95, y, z - out * (sz / 2 - 0.05), 0.34, 0.05, 0.06, 0xaab4c8);
        for (const y of [lo + 0.05, y1 - 0.4]) steel.box(x, y, z - out * (sz / 2 - 0.05), sx, 0.07, 0.05, 0x6a7284);
      }
    }

    /* ---- what you grapple: every anchor is a ring on a real thing ---- */
    const torus = HOOK_GEO(), small = new THREE.TorusGeometry(0.3, 0.07, 4, 12, Math.PI * 1.55), JIB = 19.4;
    const ring = (x, y, z, ry) => steel.add(small, 0x6fc4dc, x, y - 0.08, z, 0, ry || 0, Math.PI * 0.72);
    for (const a of DUEL_ANCHORS) {
      const [x, y, z, what] = a;
      if (what === 'hook') { hook(steel, torus, x, y, z, JIB); continue; }
      ring(x, y, z, what === 'sign' ? Math.PI / 4 : 0);
      if (what === 'lamp') {
        /* the pole stands at the foot of the shops; its arm reaches out over the road */
        const ns = Math.abs(z) > 10, px = ns ? Math.sign(x) * 9.75 : x, pz = ns ? z : Math.sign(z) * 9.75;
        steel.bar(px, 0, pz, px, y + 0.9, pz, 0.2, 0x3a4254);
        steel.bar(px, y + 0.9, pz, x, y + 0.65, z, 0.13, 0x3a4254);
        steel.box(x, y + 0.55, z, 0.75, 0.22, 0.5, 0x2c3242); far.box(x, y + 0.42, z, 0.55, 0.06, 0.34, 0xffd89a);
        steel.bar(x, y + 0.45, z, x, y + 0.25, z, 0.07, chrome);
      } else {
        /* a sign mast on the street corner of a roof: a thin pole, a neon blade, and an arm that holds the ring over the corner */
        const mx = x + Math.sign(x) * 0.7, mz = z + Math.sign(z) * 0.7, u = ((z < 0 ? 0 : 2) + (x < 0 ? 0 : 1)) / 4;
        steel.bar(mx, 4.8, mz, mx, 12.7, mz, 0.16, STEEL);
        steel.bar(mx, y + 0.6, mz, x, y + 0.45, z, 0.1, STEEL);
        steel.bar(x, y + 0.45, z, x, y + 0.2, z, 0.07, chrome);
        for (const f of [1, -1]) board(neon, mx + f * 0.05, 11, mz + Math.sign(z) * 0.62, f, 0, 0.9, 3.2, u + 0.06, 0.005, u + 0.19, 0.485);
        steel.box(mx, 11, mz + Math.sign(z) * 0.62, 0.06, 3.3, 1.0, 0x14121c);
      }
    }
    /* the tower crane: its mast on the tall block of the north-west corner, the jib out over the middle of the square */
    const amber = 0xd8961e, MX = -18, MZ = -18, Q = Math.SQRT1_2;
    const jx = (t, o) => MX + Q * t + Q * (o || 0), jz = (t, o) => MZ + Q * t - Q * (o || 0), J0 = -9, J1 = 32;
    for (const a of [[-0.24, -0.24], [0.24, -0.24], [-0.24, 0.24], [0.24, 0.24]]) steel.bar(MX + a[0], 14.4, MZ + a[1], MX + a[0], 23, MZ + a[1], 0.12, amber);
    for (let y = 14.4; y < 22; y += 1.2) { steel.bar(MX - 0.24, y, MZ + 0.24, MX + 0.24, y + 1.2, MZ + 0.24, 0.06, amber); steel.bar(MX - 0.24, y + 1.2, MZ - 0.24, MX - 0.24, y, MZ + 0.24, 0.06, amber); }
    for (const o of [-0.6, 0.6]) steel.bar(jx(J0, o), JIB, jz(J0, o), jx(J1, o), JIB, jz(J1, o), 0.2, amber);
    steel.bar(jx(J0), JIB + 1.4, jz(J0), jx(J1), JIB + 1.4, jz(J1), 0.16, amber);
    for (let t = J0; t < J1 - 1; t += 2.3) for (const o of [-0.6, 0.6]) { steel.bar(jx(t, o), JIB, jz(t, o), jx(t + 1.15), JIB + 1.4, jz(t + 1.15), 0.08, amber); steel.bar(jx(t + 1.15), JIB + 1.4, jz(t + 1.15), jx(t + 2.3, o), JIB, jz(t + 2.3, o), 0.08, amber); }
    steel.bar(MX, 23, MZ, jx(-7), JIB + 1.4, jz(-7), 0.07, DARK); steel.bar(MX, 23, MZ, jx(28), JIB + 1.4, jz(28), 0.07, DARK);
    steel.box(jx(-7.5), JIB - 0.5, jz(-7.5), 2.4, 1.4, 2.4, 0x565e70);
    steel.box(MX + 1.1, JIB - 0.7, MZ - 0.5, 1.3, 1.2, 1.5, amber); far.box(MX + 1.76, JIB - 0.6, MZ - 0.5, 0.03, 0.6, 1.2, 0xbfe4ff);
    far.box(jx(J1), JIB + 1.6, jz(J1), 0.25, 0.25, 0.25, 0xff3830);

    /* ---- neon on the walls, and the few small things at the foot of a wall (nothing stands in a sight line) ---- */
    for (const s of [1, -1]) {
      /* boards over the shop fronts at the street ends, facing in */
      const i = s > 0 ? 0 : 2;
      board(neon, s * -1, 6.6, s * -21.93, 0, s, 6, 0.9, 0, 1 - (i + 1) / 8, 1, 1 - i / 8);
      board(neon, s * -21.93, 6.6, s * 3, s, 0, 6, 0.9, 0, 1 - (i + 2) / 8, 1, 1 - (i + 1) / 8);
      /* a hydrant and three bins, each against a wall */
      const hyd = [s * 9.5, s * -12.6];
      steel.box(hyd[0], 0.3, hyd[1], 0.34, 0.6, 0.34, 0xc83a30); steel.box(hyd[0], 0.66, hyd[1], 0.24, 0.14, 0.24, 0xc83a30); steel.box(hyd[0], 0.4, hyd[1], 0.56, 0.16, 0.16, 0xc83a30);
      for (const q of [[21.55, 3.4], [-9.55, -11.4], [-0.6, -21.55]]) { steel.box(q[0] * s, 0.45, q[1] * s, 0.6, 0.9, 0.6, 0x2c4a3c); steel.box(q[0] * s, 0.93, q[1] * s, 0.68, 0.08, 0.68, 0x1c2a24); }
    }

    /* a ring round each pickup on a roof, in the mesh of everything else that shines (no draw call of its own) */
    for (const q of PICKUPS) if (q.y > 0) for (let i = 0; i < 16; i++) { const t = (i / 16) * Math.PI * 2; far.box(q.x + Math.cos(t), q.y + 0.025, q.z + Math.sin(t), 0.15, 0.02, 0.4, PAD[q.kind], -t); }

    /* ---- beyond the walls: taller dark blocks with their own windows ---- */
    const winA = [], winB = [];
    for (let i = 0; i < 40; i++) {
      const side = i % 4, u = -34 + ((i / 4) | 0) * 7.6 + between(-1, 1), d = between(27, 34), hh = between(15, 27), w = between(5.5, 7.5);
      const x = side < 2 ? u : side === 2 ? -d : d, z = side === 0 ? -d : side === 1 ? d : u;
      far.box(x, hh / 2, z, side < 2 ? w : 6, hh, side < 2 ? 6 : w, [0x161a2c, 0x1d1c30, 0x121a28, 0x201a2a][(i + side) % 4]);
      for (let y = 15.5; y < hh - 0.5; y += 1.7) for (let k = -w / 2 + 0.7; k < w / 2 - 0.5; k += 1.3) {
        if (rnd() > 0.34) continue;
        (z < 0 ? winA : winB).push(side < 2 ? x + k : x - Math.sign(x) * 3.05, y, side < 2 ? z - Math.sign(z) * 3.05 : z + k);
      }
    }
    for (let i = 0; i < 46; i++) {
      const ang = (i / 46) * Math.PI * 2 + between(-0.06, 0.06), d = between(60, 135), w = between(7, 15), hh = between(20, 62) * (d / 100);
      const x = Math.cos(ang) * d, z = Math.sin(ang) * d;
      far.box(x, hh / 2, z, w, hh, w, 0x14152a);
      if (i % 5 === 0) { far.box(x, hh + 3, z, 0.6, 6, 0.6, 0x14152a); far.box(x, hh + 6, z, 0.9, 0.9, 0.9, 0xff4a40); }
      for (let k = 0; k < 12; k++) {
        const r2 = d - w * 0.75, t = between(-0.4, 0.4) * w;
        (z < 0 ? winA : winB).push(Math.cos(ang) * r2 - Math.sin(ang) * t, between(8, hh - 1), Math.sin(ang) * r2 + Math.cos(ang) * t);
      }
    }

    addMesh(scene, walls, new THREE.MeshLambertMaterial({ map: atlas.day, emissive: 0xffffff, emissiveMap: atlas.lit, vertexColors: true }));
    addMesh(scene, roof, new THREE.MeshLambertMaterial({ map: road, vertexColors: true, emissive: 0x0c0c14 }));
    addMesh(scene, steel, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x0b0b10 }));
    addMesh(scene, far, new THREE.MeshBasicMaterial({ vertexColors: true }));
    addMesh(scene, skins, new THREE.MeshLambertMaterial({ map: courses, vertexColors: true, emissive: 0x0b0b10 }));
    addMesh(scene, signs, new THREE.MeshBasicMaterial({ map: shopNames, transparent: true, alphaTest: 0.05 }));
    addMesh(scene, neon, new THREE.MeshBasicMaterial({ map: boards, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    addPoints(scene, winA, new THREE.PointsMaterial({ color: 0x9cd4ff, size: phone ? 1.6 : 2.3, sizeAttenuation: false, fog: false }));
    addPoints(scene, winB, new THREE.PointsMaterial({ color: 0xffbc70, size: phone ? 1.6 : 2.3, sizeAttenuation: false, fog: false }));
    addPoints(scene, [].concat.apply([], DUEL_ANCHORS.filter((a) => a[3] === 'lamp').map((a) => [a[0], a[1] + 0.45, a[2]])), new THREE.PointsMaterial({ map: T.glow, color: 0xffb860, size: 3.6, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    const hookGlow = addPoints(scene, [].concat.apply([], DUEL_HOOKS), new THREE.PointsMaterial({ map: T.glow, color: 0x39e6ff, size: 1.7, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.75, depthWrite: false }));

    floorSheet(scene, { floor: road }, P, 11, 2);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshBasicMaterial({ color: 0x0d0e18 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.06; scene.add(ground);

    /* ---- the road: lane lines, crossings, pavements, manholes, a ring under every pickup and spawn ---- */
    const lines = [];
    const line = (x, z, sx, sz, colour, a) => lines.push([x, z, sx, sz, a || 0, colour]);
    for (const s of [-1, 1]) {
      /* a 12 m road between two 4 m pavements: centre dashes, kerbs, a crossing and a stop line where each street meets the square */
      for (let k = 15.4; k < 21.5; k += 2.4) { line(0, s * k, 0.16, 1.3, 0xe8b830); line(s * k, 0, 1.3, 0.16, 0xe8b830); }
      for (let k = -4.8; k <= 4.9; k += 1.2) { line(k, s * 11.6, 0.6, 2.4, 0xd8dee8); line(s * 11.6, k, 2.4, 0.6, 0xd8dee8); }
      line(-3 * s, s * 13.6, 5.6, 0.3, 0xd8dee8); line(s * 13.6, 3 * s, 0.3, 5.6, 0xd8dee8);
      for (const k of [-16, 16]) { line(s * 6, k, 0.22, 12, 0x8a90a8); line(k, s * 6, 12, 0.22, 0x8a90a8); }
    }
    const circle = (x, z, rad, colour, n) => { n = n || 16; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; lines.push([x + Math.cos(a) * rad, z + Math.sin(a) * rad, 0.16, rad * 6.7 / n, -a, colour]); } };
    circle(0, 0, 9.3, 0x8a90a8, 56); circle(0, 0, 2.2, 0x8a90a8, 20);
    for (const s of [-1, 1]) for (const q of [[2.5, -15], [-15, 2.5], [-4, -20]]) { circle(q[0] * s, q[1] * s, 0.55, 0x161820, 10); circle(q[0] * s, q[1] * s, 0.3, 0x50566a, 8); }
    for (const q of PICKUPS) if (q.y === 0) circle(q.x, q.z, 0.85, PAD[q.kind]);
    for (const q of SPAWNS) if (q.y === 0) circle(q.x, q.z, 1.25, q.z < 0 ? 0x2f86ae : 0xb03a68);
    const paintLines = addDecals(scene, lines, 0.016, new THREE.MeshBasicMaterial(soft({ vertexColors: true, opacity: 0.6 })));
    const pools = addDecals(scene, DUEL_ANCHORS.filter((a) => a[3] === 'lamp' || a[3] === 'gantry').map((a) => [a[0], a[2], 12, 12, 0]), 0.012,
      new THREE.MeshBasicMaterial(soft({ map: T.glow, color: 0xffa048, opacity: 0.34, blending: THREE.AdditiveBlending })));
    /* the neon lies in the wet road: long soft smears in front of the shops */
    const wet = [];
    for (const s of [-1, 1]) {
      const c = s < 0 ? [0x37e8ff, 0x5d9bff] : [0xff4fa8, 0xffb23a];
      for (const q of [[-8, 17, 3, 7], [8, 17, 3, 7], [17, 8, 7, 3], [17, -8, 7, 3], [1, 20, 6, 3], [20, 1, 3, 6], [-5, 5, 5, 5]]) wet.push([q[0] * -s, q[1] * s, q[2], q[3], 0, c[(q[0] > 0 ? 1 : 0)]]);
    }
    const puddles = addDecals(scene, wet, 0.008, new THREE.MeshBasicMaterial(soft({ map: T.glow, vertexColors: true, opacity: 0.3, blending: THREE.AdditiveBlending })));

    /* a city night: deep blue overhead, the town's own glow on the horizon, a few stars and a moon */
    const geo = new THREE.SphereGeometry(320, 24, 16), pos = geo.attributes.position, cols = [], a = new THREE.Color(), b = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const e = SS.clamp(pos.getY(i) / 320, 0, 1);
      if (e < 0.22) { a.setHex(0x6a3f6e); b.setHex(0x26234a); a.lerp(b, e / 0.22); } else { a.setHex(0x26234a); b.setHex(0x060818); a.lerp(b, Math.min(1, (e - 0.22) / 0.5)); }
      cols.push(a.r, a.g, a.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const dome = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    dome.renderOrder = -10; scene.add(dome);
    const stars = [];
    for (let i = 0; i < 150; i++) { const az = rnd() * 6.283, el = between(0.35, 1.45); stars.push(Math.cos(az) * Math.cos(el) * 300, Math.sin(el) * 300, Math.sin(az) * Math.cos(el) * 300); }
    addPoints(scene, stars, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 1.5, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.7, depthWrite: false })).renderOrder = -9;
    addPoints(scene, [-120, 190, -200], new THREE.PointsMaterial({ map: T.glow, color: 0xe8eeff, size: 46, sizeAttenuation: false, fog: false, transparent: true, depthWrite: false })).renderOrder = -8;
    return { decor: [pools, paintLines, puddles], lamps: DUEL_LAMPS, hooks: DUEL_HOOKS, hookGlow };
  }

  /* sky colour, fog and the four lights of each layout (the same four, so that no shader is rebuilt) */
  const DUEL_LOOK = { fog: 0x2a2444, near: 40, far: 180, hemi: [0xaebcff, 0x4a3438, 0.92], amb: [0x484c68, 0.62], key: [0xc4d2ff, 0.62, 0.35, 1, 0.55], fill: [0xff9c66, 0.36, -30, 18, -25] };
  let yardLook = null, lights = null, built = null;
  const col2 = (l, k) => { l.color.setHex(k[0]); l.intensity = k[k.length === 3 && l.isHemisphereLight ? 2 : 1]; };
  function dress(look) {
    W.scene.fog.color.setHex(look.fog); W.scene.fog.near = look.near; W.scene.fog.far = look.far;
    W.renderer.setClearColor(look.fog);
    col2(lights.hemi, look.hemi); lights.hemi.groundColor.setHex(look.hemi[1]);
    col2(lights.amb, look.amb);
    col2(lights.key, look.key); lights.key.position.set(look.key[2], look.key[3], look.key[4]).multiplyScalar(50);
    col2(lights.fill, look.fill); lights.fill.position.set(look.fill[2], look.fill[3], look.fill[4]);
  }

  W.anchors = [];
  W.init = function (canvas) {
    const renderer = W.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setClearColor(FOG);
    renderer.autoClear = false;
    const scene = W.scene = new THREE.Scene();
    scene.fog = new THREE.Fog(FOG, 34, 170);
    const camera = W.camera = new THREE.PerspectiveCamera(74, 1, 0.08, 700);
    camera.rotation.order = 'YXZ';
    scene.add(camera);
    const T = W.tex = makeTextures(renderer.capabilities.getMaxAnisotropy());
    const phone = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    /* both places are built now, so that nothing is built during play */
    const yard = new THREE.Group(), duel = new THREE.Group();
    const sunDir = buildSky(yard, T);
    built = { yard: buildYard(yard, T, phone), arena: buildDuel(duel, T, phone) };
    built.yard.group = yard; built.arena.group = duel;
    duel.visible = false;
    scene.add(yard); scene.add(duel);
    const hemi = new THREE.HemisphereLight(0xa9b6ff, 0x5a3830, 0.92), amb = new THREE.AmbientLight(0x4a4460, 0.42);
    const sun = new THREE.DirectionalLight(0xffb07a, 0.95); sun.position.copy(sunDir).multiplyScalar(50);
    const fill = new THREE.DirectionalLight(0x7a86d8, 0.32); fill.position.set(20, 30, 40);
    scene.add(hemi, amb, sun, fill);
    /* the city's lit windows need their own shader and large pictures: hand both to the GPU now, not on the first duel frame */
    duel.visible = true; yard.visible = false;
    renderer.compile && renderer.compile(scene, camera);
    if (renderer.initTexture) duel.traverse((o) => { const m = o.material; if (m) for (const t of [m.map, m.emissiveMap]) if (t) renderer.initTexture(t); });
    duel.visible = false; yard.visible = true;
    lights = { hemi, amb, key: sun, fill };
    yardLook = { fog: FOG, near: 34, far: 170, hemi: [0xa9b6ff, 0x5a3830, 0.92], amb: [0x4a4460, 0.42], key: [0xffb07a, 0.95, sunDir.x, sunDir.y, sunDir.z], fill: [0x7a86d8, 0.32, 20, 30, 40] };
    W.quality = 1;
    use('yard');
    W.resize();
    addEventListener('resize', W.resize);
  };

  W.resize = function () {
    const el = SS.$('game'), w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    W.renderer.setPixelRatio(basePR(w, h) * W.quality);
    W.renderer.setSize(w, h, false);
    W.camera.aspect = w / h; W.camera.updateProjectionMatrix();
    W.width = w; W.height = h;
    if (W.onResize) W.onResize(w, h);
    if (W.decor) for (const m of W.decor) m.visible = W.quality > 0.7;      /* slow devices drop the dressing */
  };

  /* ---------- how sharp the picture is drawn: as sharp as this device manages at its own frame rate ----------
     lead, 2026-12-25, after the player's report ("the frames drop so hard when the wave 5 junk boss spawns in. make sure frames
     dont do that especially in the 1v1 arena"). Two things were wrong. (1) A sharp screen was drawn at twice its size in each
     direction, four times the pixels, which a laptop's graphics chip only just carries until something big walks in.
     (2) The old rule only looked at frames longer than 30 ms and took 50 of them to move one notch, so a game that fell from
     60 to 40 frames a second never reacted at all, and one that fell to 30 crawled for seconds.
     Now: on 'auto' the picture never has more than MAX_PIXELS before the notch is applied, and the notch follows a smoothed
     frame time against the display's own beat: down within about a third of a second and by as much as is needed, up again
     slowly and never straight back to a size that has just failed. Options can still fix it (SS.settings.quality, contract
     19.8): 'high' is the full sharpness of the screen as before, with no pixel limit. */
  const FIXED = { low: 0.6, medium: 0.8, high: 1 };
  const MAX_PIXELS = 2.4e6;                    /* about 2000 x 1200: sharper than that is not seen in motion, and costs 2 to 4 times the fill */
  let fixed = false, capOff = false;
  function basePR(w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (capOff) return dpr;
    return Math.max(Math.min(dpr, 1), Math.min(dpr, Math.sqrt(MAX_PIXELS / Math.max(1, w * h))));   /* never below the screen's own points by this limit alone */
  }
  const GOAL = 17.5;                          /* ms a frame: 57 frames a second. A quicker display is not chased, a slower device is helped up to here */
  const AD = W.adaptState = { ema: 0, overT: 0, calmT: 0, sinceT: 0, t: 0, tryAt: 0, wait: 30, probing: false, from: 1, changes: 0 };
  function setQuality(q) {
    q = Math.round(Math.max(0.5, Math.min(1, q)) * 20) / 20;                   /* steps of 0.05: no resize for a hair */
    if (q === W.quality) return false;
    W.quality = q; AD.sinceT = 0; AD.overT = 0; AD.calmT = 0; AD.changes++;
    if (W.renderer) W.resize();
    return true;
  }
  function chosen() {
    const key = SS.settings && SS.settings.quality, q = FIXED[key];
    const want = q !== undefined ? q : fixed ? 1 : undefined;         /* back to auto starts from full again */
    const off = key === 'high';
    fixed = q !== undefined;
    if (off !== capOff) { capOff = off; if (W.renderer) W.resize(); }
    if (want !== undefined && want !== W.quality) {
      W.quality = want; AD.ema = 0; AD.overT = AD.calmT = AD.sinceT = 0; AD.tryAt = 0; AD.wait = 30; AD.probing = false;
      if (W.renderer) W.resize();
    }
    return fixed;
  }
  if (SS.on) SS.on('settings', () => { if (W.renderer) chosen(); });
  /* the first frames of a run, of a duel or after the tab comes back are slow for reasons that pass: do not judge them */
  const grace = () => { AD.sinceT = -2; AD.ema = 0; AD.overT = 0; AD.calmT = 0; };
  if (SS.on) { SS.on('start', grace); SS.on('duel', (what) => { if (what === 'start' || what === 'go') grace(); }); }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => { if (!document.hidden) grace(); });
  W.adapt = function (dt) {
    if (chosen()) return;
    const ms = dt * 1000;
    if (!(ms > 0)) return;
    AD.t += dt; AD.sinceT += dt;
    AD.ema = AD.ema ? AD.ema + (ms - AD.ema) * 0.1 : ms;
    if (AD.sinceT < (AD.probing ? 0.25 : 0.4)) return;               /* let a new size settle before judging it */
    if (AD.ema > GOAL * 1.18) { AD.overT += dt; AD.calmT = 0; } else { AD.overT = 0; if (AD.ema < GOAL * 1.06) AD.calmT += dt; else AD.calmT = 0; }
    if (AD.overT >= (AD.probing ? 0.2 : 0.3) && W.quality > 0.5) {
      if (AD.probing) {                                              /* the step up did not hold: straight back, and wait longer before the next try */
        AD.probing = false; AD.wait = Math.min(240, AD.wait * 2); AD.tryAt = AD.t + AD.wait;
        setQuality(AD.from);
      } else {
        AD.tryAt = AD.t + AD.wait;
        setQuality(W.quality * (AD.ema > GOAL * 1.7 ? 0.72 : 0.86));  /* every frame late: a big step; some frames late: a small one */
      }
    } else if (AD.probing) {
      if (AD.sinceT >= 2.5) AD.probing = false;                      /* it held */
    } else if (AD.calmT >= 4 && W.quality < 1 && AD.t >= AD.tryAt) {
      AD.from = W.quality; AD.probing = setQuality(W.quality + 0.05);
    }
  };

  W.render = function (gunScene, gunCam) {
    const r = W.renderer;
    r.clear();
    r.render(W.scene, W.camera);
    if (gunScene) { r.clearDepth(); r.render(gunScene, gunCam); }
  };

  /* ---------- the two places, as the rest of the game knows them: one zone each, no courses, no gates, no sludge ---------- */
  const perch = (map, heights, c, r) => ({ x: midX(c), y: heights[map[r][c]], z: midX(r) });
  const yp = (c, r) => perch(MAP, HEIGHTS, c, r);
  const ZONES = {
    /* the alley deck, the run wall, the north deck, the south deck */
    yard: { id: 0, kind: 'yard', name: 'The Yard', cx: 0, cz: 0, radius: 32, spawn: { x: 0, y: 0, z: 0, yaw: 0 }, free: PLANS.yard.free, perches: [yp(4, 3), yp(12, 6), yp(9, 3), yp(8, 12)] },
    arena: { id: 0, kind: 'yard', name: 'Lantern Cross', cx: 0, cz: 0, radius: 22, spawn: SPAWNS[0], free: PLANS.arena.free, perches: [{ x: -12, y: 4.8, z: -12 }, { x: 12, y: 4.8, z: 12 }, { x: 12, y: 4.8, z: -12 }, { x: -12, y: 4.8, z: 12 }] }
  };
  W.zone = 0;
  W.zones = [ZONES.yard];
  W.layout = 'yard';
  W.duel = null;                              /* { spawns, pickups } while the arena is up */

  /* swap what is solid, what is seen and where things are: everything was made at load */
  function use(name) {
    const P = PLANS[name];
    W.layout = name;
    H.set(P.h); V.set(P.v); win = P.win;
    city = name === 'arena'; extras = city ? EXTRAS : NONE;
    W.zones.length = 0; W.zones.push(ZONES[name]);
    W.zone = 0; W.freeCells = P.free;
    W.duel = name === 'arena' ? { spawns: SPAWNS.map((s) => Object.assign({}, s)), pickups: PICKUPS.map((s) => Object.assign({}, s)) } : null;
    W.resetFlow();
    if (!built) return;                       /* no picture yet (tests without W.init) */
    const b = built[name];
    for (const k in built) built[k].group.visible = k === name;
    W.anchors.length = 0; for (const k of b.hooks) W.anchors.push({ x: k[0], y: k[1], z: k[2], zone: 0 });
    W.lamps = b.lamps.map((l) => ({ x: l[0], z: l[2] }));
    W.decor = b.decor; W.hookGlow = b.hookGlow;
    for (const m of W.decor) m.visible = W.quality > 0.7;
    dress(name === 'arena' ? DUEL_LOOK : yardLook);
  }
  W.setLayout = function (name) { if (PLANS[name] && name !== W.layout) use(name); return W.layout; };

  W.gates = [];
  W.setGate = function () {};
  W.setZone = function (i) { W.zone = W.zones[i] ? i : 0; W.freeCells = W.zones[W.zone].free; W.resetFlow(); };
  W.hazardAt = () => false;
  W.legs = [];                                /* no legs (contract 19) */
  let glowT = 0;
  /* A mantle moves the body along its own curve without asking the walls, and a fast one bulges past them: in the city the
     body is put back on its side of anything taller than the ledge it climbs, and inside the fronts (this runs after the
     player has moved and before the camera is placed). */
  function holdInCity() {
    const p = SS.game.p;
    if (!city || !p) return;
    const lim = ARENA_EDGE - (p.r || 0.45);
    if (p.x > lim) p.x = lim; else if (p.x < -lim) p.x = -lim;
    if (p.z > lim) p.z = lim; else if (p.z < -lim) p.z = -lim;
    if (p.mantling > 0) W.resolveCircle(p, p.r, Math.max(p.mantleY, p.y) + 0.45);
  }
  W.update = function (dt) {
    holdInCity();
    glowT += dt;
    if (W.hookGlow) W.hookGlow.material.size = 1.7 + Math.sin(glowT * 3.4) * 0.35;
  };
})();
