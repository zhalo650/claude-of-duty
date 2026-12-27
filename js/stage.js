'use strict';
/* Scrap Storm: how a run unfolds, all in one yard: a wave of robots ('fight'), a short breather with a supply crate ('arrive'),
   the next wave. A wave has an objective (scrap them all, smash the jammers, hold the pad, drone raid, the King's showdown), and
   the King pays short hunting visits to some ordinary waves.
   Pressure: ground robots have their own cap by difficulty and arrive in GROUPS with a lull before each one; drones have their
   own floor in the air and arrive as whole squads from the edge of the yard. A kill made on the move pays armour (a flow kill). Jammers, pad, crate, barrels and jump pads are SS.props things; when
   props.spawn() gives nothing the wave is a plain clear and the supply arrives by itself. Every objective also ends on a time cap.
   Waves 1 to 5 teach (stage: waves.firstLoop); from wave 6 on every wave but the King's is a CARD drawn from a bag: an objective
   (clear, jammers, hold, raid, escort, bounty, stand, elites) with or without a TWIST (swarm, henchmen, volatile, blackout, roll, relay).
   A card comes back only when the whole bag is played, and neighbours share neither objective nor twist. Wave FINAL (20) is the last
   showdown: beating it is a win (game.js G.win), and the player may go on endlessly.
   Wave sizes, costs and drops come from SS.balance; numbers it does not have yet are SS.bal('stage.*', default). */
(function () {
  const SS = window.SS, W = SS.world, B = SS.bots, PK = SS.pickups, A = SS.audio, I = SS.input, G = SS.game, PL = SS.player, WP = SS.weapons;
  const p = G.p, ST = SS.stage = {};
  const S = G.stage = { phase: 'fight', leg: 0, loop: 0, objective: { kind: 'clear', label: 'Scrap every robot', progress: 0, goal: 0 },
    run: null, marker: null, respawn: null };
  const AMMO_NAME = { rounds: 'SMG rounds', shells: 'shells', cells: 'rail cells', rockets: 'rockets' };
  const MARK = ['I', 'II', 'III', 'IV', 'V'];
  let supplied = true, supplyAt = 0, crate = null;
  /* obj = the live jammer / hold objective (null in a plain wave and once it is over); hunter = the King on a visit */
  let obj = null, hunter = null, huntT = -1, huntDue = false, huntPaid = false, waveT = 0;
  let barrels = [], pads = [];                       /* pads: where the jump pads lie, so nothing is put on one */
  /* the wave's pace: groupT = until the next ground group may come, lowT = how long the floor has been thin, grpLeft / grpAt = the
     group now stepping out, droneT = until the next squad, extra = second groups given to a wave that was ending too soon */
  let groupT = 0, lowT = 0, grpLeft = 0, grpT = 0, grpAt = null, droneT = 0, extra = 0, mop = false;
  /* flow kills: clock = run time, airT = seconds off the floor, byMate = set while a teammate's hit is being applied */
  let clock = 0, airT = 0, paidAt = -9, flowTold = 0, byMate = null;
  const marker = { x: 0, y: 0, z: 0, label: '' };
  const KINDS = ['clear', 'jammers', 'hold', 'raid', 'boss', 'escort', 'bounty', 'stand', 'elites'];

  /* ---------- the cards of the bag ---------- */
  /* from = first wave it may come in; say = the line under the wave's banner; hunts = the King may visit it */
  const CARDS = [
    { id: 'swarm', kind: 'clear', twist: 'swarm', say: 'Swarm! Dozens of weak robots, one or two hits each' },
    { id: 'henchmen', kind: 'clear', twist: 'henchmen', hunts: true, say: "The King's henchmen are out. They run you down in pairs" },
    { id: 'volatile', kind: 'clear', twist: 'volatile', hunts: true, say: 'Volatile! Every robot blows up when it dies. Keep your distance' },
    { id: 'bounty', kind: 'bounty', say: 'Bounty hunt! Three fast runners. Scrap each one before it gets away' },
    { id: 'escort', kind: 'escort', hunts: true, say: 'Walk the supply cart across the yard. Stay close and keep robots off it' },
    { id: 'stand', kind: 'stand', say: 'Last stand! Stay alive until the timer runs out' },
    { id: 'elites', kind: 'elites', from: 7, say: 'Elite duel! A few tough ones, marked in gold' },
    { id: 'roll', kind: 'hold', twist: 'roll', hunts: true, say: 'The pad is moving! Stay with it and clear the robots out of the circle' },
    { id: 'relay', kind: 'hold', twist: 'relay', hunts: true, say: 'Two pads take turns. Hold the lit one and clear the robots out of it' },
    { id: 'darkjam', kind: 'jammers', twist: 'blackout', say: 'Blackout! Find the red beams and smash the jammers' },
    { id: 'raidvolt', kind: 'raid', twist: 'volatile', say: 'Volatile drones! Shoot them down before they reach you' },
    { id: 'jamhench', kind: 'jammers', twist: 'henchmen', say: 'Smash the jammers while the henchmen hunt you' },
    { id: 'darkstand', kind: 'stand', twist: 'blackout', from: 8, say: 'Last stand in the dark! Stay alive until the timer runs out' },
    { id: 'swarmcart', kind: 'escort', twist: 'swarm', from: 8, say: 'Walk the supply cart through a swarm. Stay close to it' }
  ];
  const PLAIN = { id: 'plain', kind: 'clear', hunts: true };
  let bag = [], played = [], card = PLAIN;             /* played[n] = the card wave n was given: a retry gets the same one */
  const FINAL = () => SS.bal('stage.finalWave', 20);
  /* what this wave does to the pace: robot health and tier, how many at once, how soon the next group, drones or not */
  const pace = { hp: 1, tier: undefined, cap: 1, lull: 1, sky: true, weak: false };
  let twist = '', tailT = 0, burnT = 0, winT = 0, hadLast = -99, blockSaid = -99;

  function drawCard(n) {
    if (played[n]) return played[n];
    const prev = played[n - 1] && played[n - 1].kind !== 'boss' ? played[n - 1] : played[n - 2] || PLAIN;
    /* the wave that hands out the Twin Rivets is a swarm: the crowd they were made for */
    const pair = SS.bal('weapons.pistol.akimbo.wave', 11);
    const fits = (c, strict) => n >= (c.from || 6) && !(c.id === 'swarm' && n < pair && n >= 6 && pair % 5 !== 0 && strict) &&
      !(n < pair && n >= pair - 2 && (c.kind === 'clear' || c.twist === 'swarm')) && c.kind !== prev.kind && (!c.twist || c.twist !== prev.twist);
    let i = n === pair ? bag.findIndex((c) => c.id === 'swarm') : -1;
    if (i < 0) i = bag.findIndex((c) => fits(c, true));
    if (i < 0) {                                         /* played out: a fresh bag, its order never the same */
      bag = bag.concat(shuffle(CARDS.filter((c) => bag.indexOf(c) < 0)));
      i = n === pair ? bag.findIndex((c) => c.id === 'swarm') : bag.findIndex((c) => fits(c, n < pair));
    }
    if (i < 0) return (played[n] = PLAIN);
    return (played[n] = bag.splice(i, 1)[0]);
  }
  /* game.js keeps this with a wave's start, so that "Try this wave again" is the same wave */
  ST.plan = () => ({ bag: bag.slice(), played: played.slice() });
  ST.replan = function (q) { if (q) { bag = q.bag.slice(); played = q.played.slice(); } };
  ST.finalWave = FINAL;
  ST.cards = CARDS;                                 /* test hook */

  /* ---------- props, every call guarded ---------- */
  const spawnProp = (kind, x, y, z, opt) => (SS.props && SS.props.spawn ? SS.props.spawn(kind, x, y, z, opt) || null : null);
  const gone = (pr) => !pr || pr.state === 'dead' || pr.hp <= 0 || SS.props.list.indexOf(pr) < 0;
  const present = (pr) => SS.props.list.indexOf(pr) >= 0 || (!!SS.props.floor && SS.props.floor.indexOf(pr) >= 0);   /* floor: pads, hold circles */
  const removeProp = (pr) => { if (pr && SS.props.remove && present(pr)) SS.props.remove(pr); };
  const setProp = (pr, state) => { if (pr && pr.state !== state && SS.props.setState) SS.props.setState(pr, state); };

  /* ---------- places, all read from the world ---------- */
  const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const perches = () => (W.zones[W.zone] && W.zones[W.zone].perches) || [];
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0, t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
  /* how many of the eight cells around a free cell are floor: room to move */
  const openness = (f) => {
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dr || dc) && W.cellH(f.c + dc, f.r + dr) <= 0) n++;
    return n;
  };
  const clearOf = (f, list, d) => list.every((q) => flat(q, f) >= d);
  /* free cells where a thing may be set down: never in a lane the world keeps open for slides and wall kicks */
  const floorCells = () => W.freeCells.filter((f) => !f.lane);
  /* up to num spots from pool, each at least apart from the others and from avoid (which the caller may fill with taken spots) */
  function spread(pool, num, apart, avoid) {
    const out = [];
    for (let gap = apart; out.length < num && gap > 1; gap *= 0.6) {
      for (const f of pool) {
        if (out.length >= num) break;
        if (out.indexOf(f) < 0 && out.every((q) => flat(q, f) >= gap) && avoid.every((q) => flat(q, f) >= gap)) out.push(f);
      }
    }
    return out;
  }

  /* the way from one free cell to another over open floor, as a list of cells ([] when there is none); no = cells to keep off */
  const NC = W.N || 17, back = new Int16Array(NC * NC), line = new Int16Array(NC * NC);
  const WAYS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function route(a, b, no, out) {
    out.length = 0;
    back.fill(-1);
    const goal = b.r * NC + b.c;
    let head = 0, tail = 0;
    line[tail++] = a.r * NC + a.c; back[line[0]] = line[0];
    if (no) for (const q of no) { const i = q.r * NC + q.c; if (i !== line[0] && i !== goal) back[i] = -2; }
    while (head < tail && back[goal] < 0) {
      const i = line[head++], c = i % NC, rr = (i / NC) | 0;
      for (let k = 0; k < 8; k++) {
        const c2 = c + WAYS[k][0], r2 = rr + WAYS[k][1];
        if (W.cellH(c2, r2) > 0 || back[r2 * NC + c2] !== -1) continue;
        if (k >= 4 && (W.cellH(c2, rr) > 0 || W.cellH(c, r2) > 0)) continue;
        back[r2 * NC + c2] = i; line[tail++] = r2 * NC + c2;
      }
    }
    if (back[goal] < 0) return out;
    for (let i = goal; ; i = back[i]) { out.push(cellAt(i)); if (back[i] === i) break; }
    return out.reverse();
  }
  const cells = new Map();
  function cellAt(i) {
    let f = cells.get(i);
    if (!f) { const c = i % NC, rr = (i / NC) | 0; f = { c, r: rr, x: c * W.CELL - W.HALF + W.CELL / 2, z: rr * W.CELL - W.HALF + W.CELL / 2 }; cells.set(i, f); }
    return f;
  }
  const nearCell = (q) => { let b = null, bd = 1e9; for (const f of W.freeCells) { const d = flat(f, q); if (d < bd) { bd = d; b = f; } } return b; };
  /* a body moving along a route: o = { way, at }, pos = what moves. Returns the metres it went; o.at === way.length at the end */
  function follow(o, pos, step) {
    let left = step;
    while (left > 1e-4 && o.at < o.way.length) {
      const q = o.way[o.at], dx = q.x - pos.x, dz = q.z - pos.z, d = Math.hypot(dx, dz);
      if (d <= left) { pos.x = q.x; pos.z = q.z; left -= d; o.at++; } else { pos.x += dx / d * left; pos.z += dz / d * left; o.dx = dx / d; o.dz = dz / d; left = 0; }
    }
    return step - left;
  }

  /* barrels stand where a fight passes; new ones are rolled in between waves, never next to a player */
  function stockBarrels() {
    barrels = barrels.filter((b) => !gone(b));
    const want = SS.bal('stage.barrels', I.isTouch ? 4 : 6) - barrels.length;
    if (want <= 0) return;
    const pool = shuffle(floorCells().filter((f) => flat(f, p) >= 10 && clearOf(f, pads, 4) && !(obj && obj.way && obj.way.indexOf(cellAt(f.r * NC + f.c)) >= 0)));
    for (const f of spread(pool, want, 9, barrels)) {
      const b = spawnProp('barrel', f.x + SS.rand(-1, 1), 0, f.z + SS.rand(-1, 1), {});
      if (!b) return;
      barrels.push(b);
    }
  }

  /* jump pads go at the foot of something worth getting onto: a perch, else a low block */
  function layPads() {
    const tops = perches().slice();
    if (!tops.length) {
      for (const f of W.freeCells) for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const h = W.cellH(f.c + d[0], f.r + d[1]);
        if (h >= 2 && h <= 5) tops.push({ x: f.x + d[0] * W.CELL, y: h, z: f.z + d[1] * W.CELL });
      }
    }
    for (const t of shuffle(tops)) {
      if (pads.length >= SS.bal('stage.pads', 2)) break;
      let best = null, bd = 9;
      for (const f of floorCells()) { const d = flat(f, t); if (d > 2.5 && d < bd && flat(f, p) > 5) { bd = d; best = f; } }
      if (!best || !clearOf(best, pads, 14)) continue;
      /* thrown so that the top of the arc clears the ledge and the way down ends on it (player gravity 27) */
      const vy = SS.clamp(Math.sqrt(54 * (t.y + 1.5)), 13, 22), air = vy / 27 + Math.sqrt(3 / 27);
      const vx = (t.x - best.x) / air, vz = (t.z - best.z) / air, k = Math.min(1, 11 / (Math.hypot(vx, vz) || 1));
      const prop = spawnProp('pad', best.x, 0, best.z, { label: 'Jump pad', vy, vx: vx * k, vz: vz * k });
      if (!prop) return;
      pads.push({ x: best.x, z: best.z, c: best.c, r: best.r, prop });
    }
  }

  /* ---------- the two objectives with things in them ---------- */
  function placeJammers() {
    const num = SS.bal('stage.jammer.count', 3) + (G.wave > 5 ? SS.bal('stage.jammer.later', 1) : 0);
    /* the first time round all of them stand on the floor, one of them close by and in sight; later two sit up on perches */
    const high = S.loop ? shuffle(perches().filter((q) => flat(q, p) >= 10)).slice(0, num - 1) : [];
    const far = shuffle(floorCells().filter((f) => flat(f, p) >= 12 && openness(f) >= 3 && clearOf(f, pads, 4)));
    if (!S.loop) {
      const near = far.filter((f) => flat(f, p) <= 24);
      const first = near.find((f) => W.los(p.x, p.y + 1.6, p.z, f.x, 1.4, f.z)) || near[0];
      if (first) high.push(first);
    }
    const spots = high.concat(spread(far, num - high.length, 16, high));
    const list = [];
    for (const q of spots) {
      const j = spawnProp('jammer', q.x, q.y || 0, q.z, { hp: SS.bal('stage.jammer.hp', 160) * (G.wave > 5 ? SS.bal('stage.jammer.laterHp', 1.8) : 1), label: 'Jammer', onDestroy: () => {} });
      if (j) list.push(j);
    }
    if (list.length < num) { list.forEach(removeProp); return null; }
    return { kind: 'jammers', t: 0, list, down: 0, goal: num, cap: SS.bal('stage.jammer.cap', G.wave > 5 ? 95 : 70), warned: false };
  }

  function padAt(f, radius, goal) {
    const pad = spawnProp('holdpad', f.x, 0, f.z, { label: 'Hold', radius, time: goal, onEnter: () => {} });
    if (pad && pad.data) pad.data.progress = 0;
    return pad;
  }
  function placePad() {
    /* never a jump pad inside the circle: it would throw the holder out (a rolling circle switches off the ones it passes) */
    const good = (a, b, list) => { const at = list || floorCells(); return at.filter((f) => { const d = flat(f, p); return d >= a && d <= b && openness(f) >= 6 && clearOf(f, pads, 6); }); };
    let pool = good(10, 24);
    if (!pool.length) pool = floorCells().filter((f) => flat(f, p) >= 8);
    if (!pool.length) return null;
    const f = SS.pick(pool), goal = SS.bal('stage.hold.secs', 18), radius = SS.bal('stage.hold.radius', 6) * (twist === 'roll' ? 0.9 : twist === 'relay' ? 0.85 : 1);
    const pad = padAt(f, radius, goal);
    if (!pad) return null;
    const o = { kind: 'hold', t: 0, pad, other: null, swapT: 0, held: 0, said: 0, goal, cap: SS.bal('stage.hold.capSecs', 110), warned: false, state: '',
      way: null, at: 0, dx: 0, dz: 0, r: pad.r > 1.5 ? pad.r : radius };
    if (twist === 'relay') {
      const far = shuffle(good(0, 99).filter((q) => { const d = flat(q, f); return d >= 15 && d <= 28; }));
      if (far.length) o.other = padAt(far[0], radius, goal);
      if (o.other) o.other.data.dark = true; else twist = '';
    } else if (twist === 'roll') { o.way = []; nextLeg(o); if (!o.way.length) { twist = ''; o.way = null; } }
    return o;
  }
  /* where the rolling pad goes next: an open spot some way off */
  function nextLeg(o) {
    const from = nearCell(o.pad), pool = shuffle(floorCells().filter((q) => { const d = flat(q, from); return d >= 12 && d <= 30 && openness(q) >= 5; }));
    o.at = 0; o.way.length = 0;
    if (pool.length) route(from, pool[0], null, o.way);
  }

  /* the cart: from open floor near the player to the far side, 45 to 65 m over open floor */
  function placeCart() {
    const block = pads.slice(), way = [], want = SS.bal('stage.escort.metres', 46);
    const starts = shuffle(floorCells().filter((f) => { const d = flat(f, p); return d >= 7 && d <= 20 && clearOf(f, pads, 4); }));
    let best = null, score = 1e9;
    for (let i = 0; i < Math.min(5, starts.length); i++) {
      for (const g of shuffle(floorCells().filter((q) => flat(q, starts[i]) >= 26)).slice(0, 5)) {
        route(starts[i], g, block, way);
        if (way.length < 2) continue;
        let len = 0;
        for (let k = 1; k < way.length; k++) len += flat(way[k], way[k - 1]);
        const off = Math.abs(len - want);
        if (off < score) { score = off; best = { way: way.slice(), len }; }
      }
    }
    if (!best || best.len < 24) return null;
    const a = best.way[0], b = best.way[1];
    /* nothing may stand on its road */
    for (const q of barrels.slice()) if (best.way.some((w) => flat(w, q) < 3)) { removeProp(q); barrels.splice(barrels.indexOf(q), 1); }
    const cart = spawnProp('cart', a.x, 0, a.z, { label: 'Cart', yaw: Math.atan2(-(b.x - a.x), -(b.z - a.z)) });
    if (!cart) return null;
    cart.data.roll = 0; cart.data.mood = 0; cart.data.near = SS.bal('stage.escort.near', 9);
    return { kind: 'escort', t: 0, cart, way: best.way, at: 1, dx: b.x - a.x, dz: b.z - a.z, went: 0, said: 0, goal: Math.round(best.len), len: best.len,
      cap: SS.bal('stage.escort.cap', 115), warned: false, state: '' };
  }

  const onPad = (q) => q.alive !== false && flat(q, obj.pad) <= obj.r && q.y < obj.pad.y + 2.5;
  /* walking robots inside a circle (drones over it do not count) */
  function within(at, rad) {
    let n = 0;
    for (const b of B.list) if (!b.dead && !b.fly && !(b.spawnT > 0) && b !== hunter && (b.x - at.x) * (b.x - at.x) + (b.z - at.z) * (b.z - at.z) < (rad + 0.4 * b.r) * (rad + 0.4 * b.r)) n++;
    return n;
  }
  /* on the hold pad nothing gives armour back but a pickup (game.js: the creep; payFlow: the kills) */
  ST.noHeal = () => false;      /* the player asked for this: armour heals on the pad as anywhere else */

  /* the objective is over, won or timed out: what is left of the wave is a short mop-up */
  const DONE = {      /* [label when won, label when lost, banner when won, banner when lost, drop] */
    jammers: ['Jammers down', 'Jammers burnt out', 'Jammers down!', 'Jammers burnt out', 'overdrive'],
    hold: ['Pad held', 'Pad lost', 'Pad held!', 'The pad lost power', 'health'],
    escort: ['Cart delivered', 'Cart lost', 'Cart delivered!', 'The cart broke down', 'health'],
    bounty: ['Bounties paid', 'Runners gone', 'Bounty paid!', 'They got away', 'overdrive'],
    stand: ['You held', 'You held', 'You held them off!', '', 'health'],
    elites: ['Elites scrapped', 'Elites gone', 'Elites scrapped!', 'The elites pulled out', 'overdrive']
  };
  function finishObjective(won) {
    const o = obj, ob = S.objective, U = SS.hud, D = DONE[o.kind], late = G.wave > 5;
    const at = o.kind === 'hold' ? o.pad : o.kind === 'escort' ? o.cart : p, ax = at.x, az = at.z;
    obj = null;
    sendHunterHome();                            /* the job is done: a visiting King goes */
    if (o.kind === 'jammers') o.list.forEach(removeProp);
    else if (o.kind === 'hold') { removeProp(o.pad); removeProp(o.other); pads.forEach((f) => setProp(f.prop, 'idle')); }
    else if (o.kind === 'escort') {
      removeProp(o.cart);
      if (won) { SS.fx.scrap(ax, 0.9, az, 16, 0xb57f45, 6, 0.17); SS.fx.sparks(ax, 1, az, 16, 0xffd23a, 7, 0.5); A.play('crate'); }
    }
    /* what is left is a short mop-up: a wave already long enough gets nobody new */
    G.queue = G.queue.filter((t) => t !== 'drone').slice(0, o.kind === 'stand' ? 0 : late ? (waveT < 40 ? SS.bal('stage.mopUpLate', 7) : waveT < 60 ? 3 : 0) : SS.bal('stage.mopUp', 4));
    mop = true; grpLeft = Math.min(grpLeft, G.queue.length);
    if (o.kind === 'stand' || o.kind === 'elites') burnAll();
    ob.progress = 0; ob.goal = G.queue.length + foes();
    ob.label = D[won ? 0 : 1] + (ob.goal ? ': scrap the rest' : '');
    if (won) {
      const share = o.share === undefined ? 1 : o.share, bonus = Math.round(SS.bal('stage.objectiveBonus', 150) * G.wave * share);
      G.score += bonus;
      U.banner(D[2], 'Bonus +' + bonus.toLocaleString('en-US'));
      A.play('power');
      const need = WP.needs();
      dropAt(D[4], ax + 1.4, az);
      if (need.length) dropAt(SS.pick(need), ax - 1.4, az);
      if (o.kind === 'escort') { const said = giveKit(); if (said) U.toast('The cart held parts: ' + said, 3); }
    } else {
      U.banner(D[3], 'No bonus. Finish them off');
      A.play('ui');
    }
    SS.emit('objective', ob.kind, ob.progress, ob.goal);
  }

  /* one step of a state that is said once: the label, a sound */
  function mood(o, state, label, sound) {
    if (o.state === state) return;
    o.state = state; S.objective.label = label;
    if (sound) A.play(sound);
  }

  const RUN = {
    jammers(o, ob) {
      let down = 0;
      for (const j of o.list) if (gone(j)) down++;
      if (down !== o.down) {
        o.down = down; ob.progress = down;
        if (down < o.goal) SS.hud.toast('Jammer smashed: ' + (o.goal - down) + ' to go', 2);
        SS.emit('objective', ob.kind, down, o.goal);
        if (down >= 1) huntDue = true;
      }
      return down >= o.goal;
    },

    hold(o, ob, dt) {
      if (o.way && o.state !== '' && o.state !== 'away') {          /* rolling: it moves while somebody stands on it */
        follow(o, o.pad, SS.bal('stage.hold.roll', 1.5) * dt);
        if (o.at >= o.way.length) nextLeg(o);
      }
      for (const f of pads) setProp(f.prop, flat(f, o.pad) < o.r + 2 ? 'done' : 'idle');
      let on = onPad(p);
      const mates = SS.net && SS.net.active && SS.net.mates;
      if (mates) for (const m of mates) if (onPad(m)) on = true;
      /* a robot or two in the circle is let off (none on Meltdown); more stop the count */
      const inn = within(o.pad, o.r), foesIn = inn > SS.bal('stage.hold.letOff.' + G.diff, G.diff === 'chill' ? (G.wave >= 10 ? 2 : 1) : G.diff === 'normal' ? 1 : 0) ? inn : 0, d = o.pad.data;
      d.bad = foesIn > 0;
      setProp(o.pad, on ? 'on' : 'idle');
      const running = on && !foesIn && airT < SS.bal('stage.hold.air', 99);
      if (!on) mood(o, 'away', o.other ? 'Get on the lit pad' : 'Get on the pad');
      else if (foesIn) {
        mood(o, 'blocked', 'Stopped: clear the circle', 'ui');
        if (clock - blockSaid > 14) { blockSaid = clock; SS.hud.toast('The pad stops while robots crowd the circle: clear them out', 3); }
      } else if (!running) mood(o, 'air', 'Feet on the pad');
      else mood(o, 'run', o.way ? 'Holding: move with the pad' : 'Holding the pad', 'checkpoint');
      if (!running) return false;
      o.held = Math.min(o.goal, o.held + dt); ob.progress = o.held; d.progress = o.held / o.goal;
      if (o.other) o.other.data.progress = d.progress;
      if (o.held >= o.goal * SS.balance.boss.hunt.enterAt) huntDue = true;
      if (o.held >= o.goal - 1e-6) return true;
      if (Math.floor(o.held / 10) > o.said) {
        o.said = Math.floor(o.held / 10);
        SS.hud.toast(Math.round(o.goal - o.said * 10) + ' seconds to go', 2);
        SS.emit('objective', ob.kind, o.held, o.goal);
      }
      if (o.other && (o.swapT += dt) >= SS.bal('stage.hold.swap', 6) && o.goal - o.held > 1.5) {
        o.swapT = 0; const q = o.pad; o.pad = o.other; o.other = q;
        const fl = SS.props.floor, i = fl.indexOf(o.pad), j = fl.indexOf(q);
        if (i > j && j >= 0) { fl[i] = q; fl[j] = o.pad; }              /* the lit one stands first: that is the one the robots go for */
        o.pad.data.dark = false; q.data.dark = true; q.data.bad = false; setProp(q, 'idle');
        o.state = ''; SS.hud.toast('Switch! The other pad is lit', 2.5); A.play('objective');
      }
      return false;
    },

    escort(o, ob, dt) {
      const c = o.cart, d = c.data, near = flat(c, p) <= d.near && p.alive !== false, foesAt = within(c, SS.bal('stage.escort.block', 3));
      const go = near && !foesAt;
      d.mood = go ? 1 : foesAt ? 2 : 0;
      if (go) mood(o, 'run', 'Cart rolling: stay close', 'checkpoint');
      else if (foesAt) mood(o, 'blocked', 'Cart stopped: clear robots off it', 'ui');
      else mood(o, 'away', 'Get back to the cart');
      if (!go) return false;
      const x = c.x, z = c.z, m = follow(o, c, SS.bal('stage.escort.speed', 1.3) * dt);
      o.went += m; d.roll += m; ob.progress = Math.min(o.goal, o.went);
      d.yaw += SS.angDiff(Math.atan2(-o.dx, -o.dz), d.yaw) * Math.min(1, 3 * dt);
      /* somebody standing on its load rides along */
      if (p.grounded && Math.abs(p.y - (c.y + 1.42)) < 0.12 && Math.hypot(p.x - x, p.z - z) < 1.1) { p.x += c.x - x; p.z += c.z - z; }
      if (o.went >= o.len * 0.3) huntDue = true;
      if (o.went >= o.len * 0.5 && !o.said) { o.said = 1; SS.hud.toast('Half way there', 2); SS.emit('objective', ob.kind, ob.progress, o.goal); }
      return o.at >= o.way.length;
    },

    bounty(o, ob, dt) {
      const b = o.bot;
      if (b && (b.dead || B.list.indexOf(b) < 0)) { o.bot = null; o.nextT = 2.5; o.done++; }        /* (paid in onKill) */
      else if (b) {
        runAway(o, b, dt);
        if ((o.left -= dt) <= 0) {
          SS.hud.toast('That one got away', 2.5); A.play('ui');
          burn(b); o.bot = null; o.nextT = 1.5; o.done++;
        } else if (o.left < 10 && !o.hurry) { o.hurry = true; SS.hud.toast('10 seconds before it gets away', 2.5); }
      } else if (o.done >= o.goal) return true;
      else if ((o.nextT -= dt) <= 0) sendRunner(o);
      o.share = o.paid / o.goal;
      ob.progress = o.paid;
      const now = o.bot && !o.bot.dead ? o.done * 4 + (o.trip > 0 ? 2 : 1) : 0;       /* (words are put together only when they change) */
      if (now !== o.state) { o.state = now; ob.label = now ? 'Bounty ' + (o.done + 1) + ' of ' + o.goal + ': ' + (o.trip > 0 ? 'hit it now' : 'chase it down') : 'Next runner coming'; }
      return false;
    },

    stand(o, ob) {
      ob.progress = Math.min(o.goal, Math.floor(o.t));
      const half = o.t > o.goal * 0.5;
      if (half && !o.said) { o.said = 1; SS.hud.toast('Half way. They are coming faster', 2.5); pace.lull = 0.15; pace.cap = SS.bal('stage.stand.crowd', 1.7) * 1.2; }
      if (!o.last && o.goal - o.t <= 10) { o.last = true; ob.label = 'Last stand: ten more seconds'; A.play('objective'); }
      return o.t >= o.goal;
    },

    elites(o, ob, dt) {
      let up = 0;
      for (let i = o.up.length - 1; i >= 0; i--) {
        const b = o.up[i];
        if (b.dead || B.list.indexOf(b) < 0) { o.up.splice(i, 1); o.down++; ob.progress = o.down; o.nextT = Math.min(o.nextT, 2.5); SS.emit('objective', ob.kind, o.down, o.goal); if (o.down < o.goal) SS.hud.toast('Elite down: ' + (o.goal - o.down) + ' to go', 2); continue; }
        if (b.cd > 0) b.cd -= dt * 0.7;                              /* they strike sooner than their kind */
        if (up < 4) SS.props.beam(up, b.x, b.fly ? b.y : 0, b.z, 0xffc021);
        up++;
      }
      if (o.sent < o.goal && (o.nextT -= dt) <= 0 && up < 2) {
        const f = spawnSpot(16), type = o.types[o.sent % o.types.length], row = SS.balance.bots[type], T = SS.balance.tiers[2];
        const hp = SS.bal('stage.elite.hp', 700) * (1 + SS.bal('stage.elite.hpPerWave', 0.05) * (G.wave - 6)) * ((SS.balance.diffs[G.diff] || {}).hp || 1) * (type === 'drone' ? 0.6 : 1);
        const b = B.spawn(type, f.x, f.z, { tier: 2, hpMul: hp / (row.hp * T.hp) });
        if (b) { b.armor = Math.min(b.armor, SS.bal('stage.elite.armor', 1)); b.hp = b.maxHp = hp; b.speed *= SS.bal('stage.elite.speed', 1.2); b.elite = true; o.up.push(b); A.play('boss_step', 0.8); }
        o.sent++; o.nextT = SS.bal('stage.elite.every', 20);
      }
      return o.down >= o.goal;
    }
  };

  /* ---------- the runner: a scuttler that runs from the player. Its own brain is held (stun) and its legs are driven from here ---------- */
  function sendRunner(o) {
    let f = null, bd = -1;
    for (let i = 0; i < 12; i++) { const q = SS.pick(W.freeCells), d = flat(q, p); if (d > 14 && d < 34 && Math.random() * d > bd) { bd = d; f = q; } }
    if (!f) f = W.randomFree(p.x, p.z, 12);
    const row = SS.balance.bots.scuttler;
    const hp = SS.bal('stage.bounty.hp', 260) * (1 + SS.bal('stage.bounty.hpPerWave', 0.05) * (G.wave - 6)) * ((SS.balance.diffs[G.diff] || {}).hp || 1);
    const b = B.spawn('scuttler', f.x, f.z, { tier: 0, hpMul: hp / row.hp });
    if (!b) { o.done++; return; }
    b.hp = b.maxHp = hp; b.armor = 0; b.runner = true; o.bot = b; o.left = SS.bal('stage.bounty.secs', 32); o.hurry = false; o.way.length = 0; o.at = 0; o.restT = SS.rand(4, 6); o.reel = 0;
    SS.hud.toast(o.done ? 'Another runner! Follow the green beam' : 'Runner! Follow the green beam', 3);
    A.play('objective');
  }
  function runAway(o, b, dt) {
    if (b.spawnT > 0) return;
    SS.props.beam(0, b.x, 0, b.z, 0x46ff86);
    /* a punch or a heavy hit (B.stagger) trips it: it lies there for a moment, but not twice in a row */
    if (b.stun > 0.3 && o.reel <= 0) { o.reel = 2.5; o.trip = Math.min(0.9, b.stun + 0.3); }
    o.reel -= dt;
    if (o.trip > 0) { o.trip -= dt; b.stun = 0.35; return; }
    b.stun = 0.25;
    const d = flat(b, p);
    /* now and then it stops for breath, never with the player on its heels */
    if ((o.restT -= dt) <= 0) {
      if (o.restT < -1 || d < 7) o.restT = SS.rand(3.5, 5.5);
      else { b.vx *= 0.8; b.vz *= 0.8; b.mode = ''; return; }
    }
    b.mode = 'walk';
    const q = o.way[o.at];
    o.thinkT -= dt;
    const cut = q && flat(q, p) < d - 1 && d < 13;                          /* its road leads past the player: think again */
    if (!q || (cut && o.thinkT <= 0)) { o.thinkT = 0.5; fleeWay(o, b); }
    const w = o.way[o.at];
    if (!w) { b.vx *= 0.9; b.vz *= 0.9; return; }
    const dx = w.x - b.x, dz = w.z - b.z, l = Math.hypot(dx, dz);
    if (l < 1.2) { o.at++; return; }
    const v = SS.bal('stage.bounty.speed', 9.6) * (d < 8 ? 1.12 : 1), k = Math.min(1, 9 * dt);
    b.vx += (dx / l * v - b.vx) * k; b.vz += (dz / l * v - b.vz) * k;
    b.yaw += SS.angDiff(Math.atan2(b.vx, b.vz), b.yaw) * Math.min(1, 12 * dt);
  }
  const tryWay = [];
  function fleeWay(o, b) {
    const from = nearCell(b);
    let best = -1e9;
    o.at = 0; o.way.length = 0;
    for (let i = 0; i < 7; i++) {
      const g = SS.pick(W.freeCells);
      if (flat(g, b) < 12) continue;
      route(from, g, null, tryWay);
      if (tryWay.length < 2) continue;
      /* far from the player at the end, and above all not through him on the way */
      let near = 1e9;
      for (let k = 1; k < tryWay.length; k++) near = Math.min(near, flat(tryWay[k], p));
      const sc = Math.min(near, 14) * 3 + flat(g, p) + (flat(tryWay[1], p) > flat(b, p) ? 12 : 0);
      if (sc > best) { best = sc; o.way.length = 0; for (let k = 1; k < tryWay.length; k++) o.way.push(tryWay[k]); }
    }
  }

  /* ---------- robots that go out by themselves: the end of a wave is never a search ---------- */
  function burn(b) {
    if (!b || b.dead) return;
    const y = b.fly ? b.y : 0.8;
    SS.fx.sparks(b.x, y, b.z, 18, 0x9fefff, 7, 0.5); SS.fx.scrap(b.x, y, b.z, 8, 0x5d6272, 6, 0.15);
    A.play('explode', 0.35);
    B.remove(b);
  }
/* everything that is left stops where it stands and goes out, one after another */
  let rest = false;
  function burnAll() {
    rest = true; burnT = 0.25; G.queue.length = 0; grpLeft = 0;
    for (let i = 0; i < B.list.length; i++) { const b = B.list[i]; if (b !== hunter && b.type !== 'boss' && !b.dead) { b.stun = 9; b.runner = false; } }
  }
  /* the last few: far ones give out first, and after a while the near ones too */
  function updateTail(dt) {
    const n = foes();
    if (rest) {
      if ((burnT -= dt) > 0) return;
      burnT = 0.08;
      for (const b of B.list) if (!b.dead && b !== hunter && b.type !== 'boss') { burn(b); if (!obj && S.objective.progress < S.objective.goal) S.objective.progress++; return; }
      return;
    }
    if (obj || G.queue.length || !n || n > SS.bal('stage.tail.count', 3)) { tailT = 0; return; }
    tailT += dt;
    if (tailT < SS.bal('stage.tail.secs', 11) || (burnT -= dt) > 0) return;
    for (const b of B.list) {
      if (b.dead || b === hunter || (flat(b, p) < 12 && tailT < SS.bal('stage.tail.near', 24))) continue;
      if (tailT - dt < SS.bal('stage.tail.secs', 11) + 1) SS.hud.toast('The last ones burnt out', 2.5);
      burn(b); burnT = 0.7;
      if (S.objective.progress < S.objective.goal) S.objective.progress++;
      return;
    }
  }

  /* ---------- volatile robots: a beat after one dies it goes off ---------- */
  const bangs = [];
  for (let i = 0; i < 16; i++) bangs.push({ t: 0, x: 0, y: 0, z: 0 });
  function armBang(b) {
    for (const q of bangs) if (q.t <= 0) {
      q.t = SS.bal('stage.volatile.fuse', 0.5); q.x = b.x; q.y = b.fly ? b.y : 0.7; q.z = b.z;
      SS.fx.ring(b.x, 0.12, b.z, 0xff5a10, 0.6, SS.bal('stage.volatile.radius', 4), q.t);
      return;
    }
  }
  function updateBangs(dt) {
    for (const q of bangs) {
      if (q.t <= 0 || (q.t -= dt) > 0) continue;
      q.t = 0;
      const R = SS.bal('stage.volatile.radius', 4), dmg = SS.bal('stage.volatile.dmg', 70) * hpMul();
      SS.fx.explosion(q.x, q.y, q.z, 1.2, 0xff8a2a); A.play('explode', 0.7);
      for (let i = B.list.length - 1; i >= 0; i--) {
        const b = B.list[i];
        if (!b || b.dead || b.spawnT > 0.5) continue;
        const by = b.fly ? b.y : b.y + b.def.mid, d = Math.max(0, Math.hypot(b.x - q.x, by - q.y, b.z - q.z) - b.r);
        if (d < R) B.damage(b, dmg * (1 - 0.5 * d / R), b.x, by, b.z, false, 2);
      }
      const d = Math.hypot(p.x - q.x, p.y + 0.9 - q.y, p.z - q.z), reach = SS.bal('stage.volatile.playerRadius', 3.4);
      if (d < reach) PL.hurt(SS.bal('stage.volatile.playerDmg', 22) * (1 - 0.6 * d / reach), q.x, q.z, 6);
    }
  }

  /* ---------- blackout: the same four lights, the fog and the sky dome turned down. Nothing is rebuilt ---------- */
  const dark = { k: 0, want: 0, lights: null, power: [], near: 34, far: 170, fog: null, sky: [], skyK: [] };
  function gatherLights() {
    dark.lights = W.scene.children.filter((o) => o.isLight);
    dark.power = dark.lights.map((l) => l.intensity);
    dark.fog = W.scene.fog.color.clone(); dark.near = W.scene.fog.near; dark.far = W.scene.fog.far;
    dark.sky.length = 0;
    W.scene.traverse((o) => { if (o.isMesh && o.material && o.material.isMeshBasicMaterial && o.material.side === THREE.BackSide) dark.sky.push(o); });
    dark.skyK = dark.sky.map((o) => o.material.color.clone());
  }
  function applyDark(k) {
    const l = 1 - k * SS.bal('stage.blackout.depth', 0.72);
    for (let i = 0; i < dark.lights.length; i++) dark.lights[i].intensity = dark.power[i] * l;
    for (let i = 0; i < dark.sky.length; i++) dark.sky[i].material.color.copy(dark.skyK[i]).multiplyScalar(1 - 0.8 * k);
    const f = W.scene.fog;
    f.color.copy(dark.fog).multiplyScalar(1 - 0.8 * k);
    f.near = dark.near + (SS.bal('stage.blackout.near', 6) - dark.near) * k; f.far = dark.far + (SS.bal('stage.blackout.far', 46) - dark.far) * k;
    if (W.renderer) W.renderer.setClearColor(f.color);
  }
  function updateDark(dt) {
    if (dark.k === dark.want) return;
    if (dark.k === 0) { if (!W.scene || !W.scene.fog) return; gatherLights(); }
    dark.k = SS.clamp(dark.k + (dark.want > dark.k ? dt / 1.4 : -dt / 1.4), 0, 1);
    applyDark(dark.k);
  }
  /* the lights back on at once: a new run, the title, the 1v1 arena (game.js calls it before the layout may change) */
  ST.lightsOn = function () { dark.want = 0; if (dark.k > 0 && dark.lights) { dark.k = 0; applyDark(0); } };

  const LATE = { jammers: 'The jammers are overheating: 20 seconds', hold: 'The pad is losing power: 20 seconds', escort: 'The cart is running dry: 20 seconds', elites: 'The elites pull out in 20 seconds' };
  function updateObjective(dt) {
    const o = obj, ob = S.objective;
    o.t += dt;
    if (RUN[o.kind](o, ob, dt)) return finishObjective(o.kind !== 'bounty' || o.paid > 0);
    if (!o.warned && LATE[o.kind] && o.t >= o.cap - 20) { o.warned = true; SS.hud.toast(LATE[o.kind], 3); }
    if (o.cap && o.t >= o.cap) return finishObjective(false);
    /* robots keep coming until it is done (in groups: updateGround) */
    if (queued(false) === 0) G.queue.push.apply(G.queue, groundOnly(G.wave, SS.bal('stage.refill', 0.6)));
  }

  /* ---------- the King's visits (when: here; how: king.js) ---------- */
  const canHunt = () => !!(SS.king && SS.king.leave);
  const huntsIn = (n) => {
    if (n > 5 && !card.hunts) return false;
    const all = SS.bal('boss.huntWavesBy.' + G.diff, G.diff === 'chill' ? [[4], [3, 4]] : SS.balance.boss.huntWaves);
    const w = all[n > 5 ? 1 : 0] || [];
    return canHunt() && w.indexOf((n - 1) % 5 + 1) >= 0;
  };

  function updateHunt(dt) {
    if (hunter || !S.hunting) return;
    const ob = S.objective;
    if (huntT < 0) {
      if (!huntDue && (obj ? obj.t < 30 : ob.progress < ob.goal * SS.balance.boss.hunt.enterAt && waveT < 30)) return;
      huntT = SS.bal('stage.hunt.warning', 4);
      SS.hud.toast('Something heavy is coming', huntT);
      A.play('boss_step', 0.5);
      return;
    }
    const before = Math.ceil(huntT);
    huntT -= dt;
    if (huntT > 0) {
      if (Math.ceil(huntT) < before) { A.play('boss_step', 1 - huntT / 6); PL.shake(0.12); }
      return;
    }
    const f = W.randomFree(p.x, p.z, 22);
    hunter = G.boss = B.spawn('boss', f.x, f.z, { mode: 'hunt', level: S.loop });
    huntPaid = false;
    SS.hud.banner('The Junk King', 'He cannot die here: drop him to a knee, or finish the job');
    A.play('boss');
  }

  function sendHunterHome() {
    S.hunting = false; huntT = -1;
    if (hunter && B.list.indexOf(hunter) >= 0 && SS.king && SS.king.leave) SS.king.leave(hunter);
  }

  SS.on('boss', (what, bot) => {
    if (what !== 'stagger' || !hunter || bot !== hunter || huntPaid) return;
    huntPaid = true;
    for (const kind of SS.balance.boss.reward.stagger) {
      if (dropAt(kind, p.x + 1.4, p.z) || kind !== 'kit') continue;
      const said = giveKit();                    /* no kit pickup in this build: straight into the gun */
      if (said) SS.hud.toast('He dropped parts: ' + said, 3);
    }
  });

  /* robots still to fight: everything alive but the King on a visit (he leaves, he is never "cleared") */
  function foes() {
    let n = 0;
    for (const b of B.list) if (b !== hunter && !b.dead) n++;
    return n;
  }


  /* robot health: grows each wave and each loop of five; the difficulty row scales it */
  const hpMul = ST.hpMul = () => {
    const w = SS.balance.waves, d = SS.balance.diffs[G.diff];
    return Math.min(w.hpCap, 1 + w.hpPerWave * (G.wave - 1) + w.hpPerLoop * S.loop) * ((d && d.hp) || 1);
  };
  const players = () => (SS.net && SS.net.active && SS.net.mates ? 1 + SS.net.mates.length : 1);

  /* ---------- what a wave is made of ---------- */
  /* The queue is one type name per robot (the HUD counts it). Drones sit in it as runs of 3 to 5: a run takes off together. */
  function compose(n, kind, scale) {
    const w = SS.balance.waves, cost = w.cost, from = w.from, squad = w.squad.drone;
    const coop = players() > 1 ? w.coop : 1;
    let budget = Math.round((w.budget[0] + n * w.budget[1]) * G.D.budget * coop * (scale || 1));
    if (pace.weak && kind !== 'boss') {             /* weak ones only: a swarm, or the crowd beside an elite or a runner */
      const c = twist === 'swarm' ? SS.bal('stage.swarm.count', [16, 1]) : SS.bal('stage.crowd.count', [5, 0.35]);
      const num = Math.round((c[0] + c[1] * n) * Math.max(0.8, G.D.budget) * coop * (kind === 'more' ? 0.45 : 1)), out = [];
      for (let i = 0; i < num; i++) out.push('scuttler');
      return out;
    }
    const groups = [], count = { drone: 0, zapper: 0, bruiser: 0 };
    const add = (type, num) => {
      const g = [];
      for (let i = 0; i < num; i++) g.push(type);
      groups.push(g); budget -= cost[type] * num;
      if (count[type] !== undefined) count[type] += num;
    };
    const squadSize = () => squad[0] + ((Math.random() * (squad[1] - squad[0] + 1)) | 0);
    const r = w.squad.raid;
    const raidSize = Math.round(Math.min(r[1], r[0] + SS.bal('stage.raidPerLoop', 3) * S.loop) * G.D.budget * coop);
    const maxDrones = Math.max(squad[0], raidSize - 2);      /* an ordinary wave never has as many drones as a raid */

    if (kind === 'raid') {
      /* the sky fills up: squadron after squadron, one bruiser to keep your feet busy, scuttlers with what is left */
      let left = raidSize;
      while (left > 0) {
        const k = left <= squad[1] ? left : Math.min(squadSize(), left - squad[0]);
        add('drone', k); left -= k;
      }
      add('bruiser', 1);
    } else {
      if (kind === 'boss') budget = Math.round(budget * SS.bal('stage.bossEscort', G.wave >= 10 ? 0.25 : 0.45));
      /* a new kind of robot is always shown off in the first waves it can appear */
      if (kind !== 'boss' && kind !== 'more') {
        if (n >= from.drone) add('drone', squad[0]);
        if (n >= from.zapper && n <= 3) add('zapper', 2);
        if (n > from.bruiser) add('bruiser', 1);
      }
      const share = SS.bal('stage.mix', null) || { scuttler: 5, drone: 1.3, zapper: 2.4, bruiser: 0.7 };
      const maxBruisers = 1 + Math.floor(n / 6);
      let guard = 0;
      while (budget > 0.5 && guard++ < 300) {
        let total = 0;
        const open = [];
        for (const t in share) {
          if (n < from[t] || (t === 'bruiser' && (kind === 'boss' || count.bruiser >= maxBruisers))) continue;
          if (t === 'drone' && count.drone + squad[0] > maxDrones) continue;
          const price = cost[t] * (t === 'drone' ? squad[0] : 1);
          if (price > budget + 0.5) continue;
          open.push(t); total += share[t];
        }
        if (!open.length) break;
        let roll = Math.random() * total, type = open[0];
        for (const t of open) { if ((roll -= share[t]) < 0) { type = t; break; } }
        add(type, type === 'drone' ? Math.min(squadSize(), maxDrones - count.drone, Math.max(squad[0], Math.floor(budget / cost.drone))) : 1);
      }
      for (let i = groups.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0, t = groups[i]; groups[i] = groups[j]; groups[j] = t; }
      if (twist === 'henchmen' && kind !== 'boss') {      /* the pack: pairs of them, first and again half way */
        for (let i = groups.length - 1; i >= 0; i--) if (groups[i][0] === 'bruiser') groups.splice(i, 1);
        const pairs = kind === 'more' ? 1 : 2 + Math.floor(n / 9), gap = Math.ceil(groups.length / pairs);
        for (let i = pairs - 1; i >= 0; i--) groups.splice(i * gap, 0, ['bruiser', 'bruiser']);
      }
      if (kind === 'boss') {
        /* king.js calls his henchmen himself; a number here adds more to his crowd */
        for (let i = Math.min(3, SS.bal('stage.bossHenchmen', 0)); i > 0; i--) groups.splice(Math.min(groups.length, 2 + i * 2), 0, ['bruiser']);
        groups.unshift(['boss']);
      }
    }
    return [].concat.apply([], groups);
  }

  /* ---------- the pace of a wave ---------- */
  const byDiff = (path, chill, normal, hard) => SS.bal(path + '.' + G.diff, G.diff === 'chill' ? chill : G.diff === 'hard' ? hard : normal);
  const coopMul = () => (players() > 1 ? SS.balance.waves.coop : 1);
  /* ground robots (everything that walks but the King) allowed at once; the first loop has a hard ceiling */
  function groundCap() {
    let c = Math.round(G.maxAlive * byDiff('stage.pressure', 0.45, 0.7, 1));
    if (!S.loop) c = Math.min(c, byDiff('stage.pressureMax', 6, 10, 99));
    /* while the King walks the yard he is the pressure: his crowd thins to make room for dodging him */
    if (hunter) c *= SS.bal('stage.hunt.escort', 0.5);
    return Math.max(2, Math.min(pace.cap > 1 ? SS.bal('stage.crowdMax', 15) : 99, Math.round(c * pace.cap * coopMul())));
  }
  const droneFloor = () => Math.round(byDiff('stage.drones', 3, 5, 7) * coopMul());
  const groundAlive = () => { let n = 0; for (const b of B.list) if (!b.dead && !b.fly && b.type !== 'boss') n++; return n; };
  const dronesAlive = () => { let n = 0; for (const b of B.list) if (!b.dead && b.type === 'drone') n++; return n; };
  const queued = (drones) => { let n = 0; for (const t of G.queue) if ((t === 'drone') === drones) n++; return n; };
  /* more walkers for a refill or a second group: drones have their own supply */
  function groundOnly(n, scale) {
    const out = compose(n, 'more', scale).filter((t) => t !== 'drone');
    while (out.length < 3) out.push('scuttler');
    return out;
  }
  const newGoal = (num) => { if (!obj) { S.objective.goal += num; SS.emit('objective', S.objective.kind, S.objective.progress, S.objective.goal); } };

  /* a group steps out of one spot together, a few tenths of a second apart; then there is a lull before the next */
  function updateGround(dt) {
    const ground = groundAlive(), cap = groundCap(), half = Math.max(2, Math.floor(cap / 2));
    lowT = ground <= half ? lowT + dt : 0;
    groupT -= dt;
    if (G.spawnT > 0) return;
    if (grpLeft > 0) {
      if ((grpT -= dt) > 0 || ground >= cap) return;
      /* henchmen come in pairs, never as a wall of them */
      let big = 0;
      for (const b of B.list) if (!b.dead && b.type === 'bruiser') big++;
      const room = big < byDiff('stage.henchmenAtOnce', 2, 3, 4);
      const i = G.queue.findIndex((t) => t !== 'drone' && (room || t !== 'bruiser'));
      if (i < 0) { grpLeft = 0; return; }
      const type = G.queue.splice(i, 1)[0];
      const q = { x: grpAt.x + SS.rand(-1.6, 1.6), z: grpAt.z + SS.rand(-1.6, 1.6) };
      W.resolveCircle(q, 1.3, 0);
      const clear = W.heightAt(q.x, q.z) === 0;
      B.spawn(type, clear ? q.x : grpAt.x, clear ? q.z : grpAt.z, { hpMul: hpMul() * pace.hp, tier: pace.tier });
      grpLeft--; grpT = 0.25;
      return;
    }
    const waiting = queued(false);
    if (!waiting || ground > half || lowT < SS.bal('stage.group.lull', 3.6) * pace.lull) return;
    /* an objective wave keeps its beat; a plain wave with an empty floor need not wait it out */
    if (groupT > 0 && !(ground === 0 && !obj)) return;
    grpLeft = Math.min(half, cap - ground, waiting);
    if (grpLeft <= 0) return;
    grpAt = spawnSpot(14);
    grpT = 0; lowT = 0;
    const gap = byDiff('stage.group.gap', [8, 10], [6, 8], [6, 7]);
    groupT = SS.rand(gap[0], gap[1]) * pace.lull;
  }

  /* out of the player's lap; on the hold objective the pad draws them */
  function spawnSpot(min) {
    let f = W.randomFree(p.x, p.z, min);
    const at = obj && (obj.kind === 'hold' ? obj.pad : obj.kind === 'escort' ? obj.cart : null);
    if (at) for (let i = 0; i < 8; i++) {
      const g = W.randomFree(p.x, p.z, 12);
      if (flat(g, at) < flat(f, at) && flat(g, at) > 7) f = g;
    }
    return f;
  }

  /* squads lift off from the edge of the yard */
  function edgeSpot() {
    const z = W.zones[W.zone];
    const edge = z ? W.freeCells.filter((f) => Math.hypot(f.x - z.cx, f.z - z.cz) >= z.radius * 0.6 && flat(f, p) >= 18) : [];
    return edge.length ? SS.pick(edge) : W.randomFree(p.x, p.z, 16);
  }

  function spawnSquad(num) {
    const f = edgeSpot(), mul = byDiff('stage.drones.dmg', 1, 1, 1);
    for (let k = 0; k < num; k++) {
      const a = k * 2.4, r = k ? 1.6 : 0;
      const b = B.spawn('drone', f.x + Math.cos(a) * r, f.z + Math.sin(a) * r, { hpMul: hpMul() });
      if (b && mul !== 1) b.dmgMul *= mul;
    }
    droneT = SS.bal('stage.drones.every', 5);
  }

  /* the sky: the wave's own squads first, then fresh ones whenever fewer than the floor are up and the fight is still on */
  function updateSky(dt) {
    droneT -= dt;
    if (!pace.sky && !queued(true)) return;
    if (droneT > 0 || G.spawnT > 0 || G.wave < SS.balance.waves.from.drone) return;
    const floor = droneFloor(), up = dronesAlive(), squad = SS.balance.waves.squad.drone;
    const most = S.objective.kind === 'raid' && !hunter ? Math.max(floor + 3, SS.bal('stage.raidAir', 12))
      : floor + SS.bal('stage.drones.extra', 3);
    const own = queued(true);
    const room = most - up;
    if (own) {
      let num = Math.min(own, squad[0] + ((Math.random() * (squad[1] - squad[0] + 1)) | 0), Math.max(0, room));
      if (own - num > 0 && own - num < squad[0]) num = Math.min(own, room);
      if (num < Math.min(squad[0], own)) return;
      for (let k = 0, i = G.queue.length - 1; i >= 0 && k < num; i--) if (G.queue[i] === 'drone') { G.queue.splice(i, 1); k++; }
      spawnSquad(num);
      return;
    }
    if (up >= floor) return;
    /* a plain wave stops calling them once its walkers are gone, so that it can end */
    const on = obj || (!mop && waveT < SS.bal('stage.drones.maxSecs', 60) &&
      (waveT < SS.bal('stage.minSecs', 28) || queued(false) + groundAlive() > 0));
    if (!on) return;
    const num = Math.max(squad[0], Math.min(floor - up + 1, squad[1], room));
    newGoal(num);
    spawnSquad(num);
  }

  /* what a twist or an objective does to the pace of the wave */
  function setPace() {
    const k = card.kind;
    pace.hp = 1; pace.tier = undefined; pace.cap = 1; pace.lull = 1; pace.sky = true; pace.weak = false;
    if (twist === 'swarm') { pace.hp = SS.bal('stage.swarm.hp', 0.3); pace.tier = 0; pace.cap = SS.bal('stage.swarm.crowd', 1.7); pace.lull = 0.3; pace.sky = false; pace.weak = true; }
    else if (twist === 'volatile') pace.hp = SS.bal('stage.volatile.hp', 0.8);
    if (k === 'stand') { pace.cap = SS.bal('stage.stand.crowd', 1.7); pace.lull = 0.3; pace.hp *= SS.bal('stage.stand.hp', 0.65); }
    else if (k === 'hold' || k === 'escort') { pace.lull *= SS.bal('stage.hold.lull', 1); pace.hp *= SS.bal('stage.hold.hp', 0.6); pace.cap = byDiff('stage.hold.crowd', 0.6, 0.7, 0.9); }
    else if (k === 'bounty' || k === 'elites') { pace.weak = true; pace.hp = SS.bal('stage.crowd.hp', 0.45); pace.tier = 0; pace.cap = 0.6; pace.sky = false; }
  }
  const PLACE = {
    jammers: placeJammers, hold: placePad, escort: placeCart,
    bounty: () => ({ kind: 'bounty', t: 0, goal: SS.bal('stage.bounty.count', 3), bot: null, nextT: 2.5, done: 0, paid: 0, share: 0, left: 0, hurry: false, way: [], at: 0, restT: 5, thinkT: 0, reel: 0, trip: 0, sec: -1, tag: '', state: -1 }),
    stand: () => ({ kind: 'stand', t: 0, goal: SS.bal('stage.stand.secs', 70), said: 0, last: false }),
    elites: () => ({ kind: 'elites', t: 0, goal: SS.bal('stage.elite.count', 4), up: [], sent: 0, down: 0, nextT: 1.5, types: shuffle(['zapper', 'bruiser', 'scuttler', 'zapper']), cap: SS.bal('stage.elite.cap', 115), warned: false })
  };
  const LABEL = { boss: 'Scrap the Junk King', raid: 'Drone raid: shoot them down', jammers: 'Smash the jammers', hold: 'Get on the pad', clear: 'Scrap every robot',
    escort: 'Go to the cart', bounty: 'Bounty hunt', stand: 'Last stand: stay alive', elites: 'Elite duel: scrap the gold ones' };
  const TWIST_LABEL = { swarm: 'Swarm: scrap every robot', henchmen: 'Henchmen: scrap every robot', volatile: 'Volatile: scrap them from afar' };

  function startWave(n) {
    const U = SS.hud, w = SS.balance.waves, last = FINAL(), final = n === last && !G.endless;
    /* a King still on his way out of the last wave is gone by now */
    if (hunter) removeHunter();
    G.wave = n; G.waveState = 'fight'; G.odDropped = false; S.phase = 'fight'; S.loop = Math.floor((n - 1) / 5);
    obj = null; huntT = -1; huntDue = false; waveT = 0; S.marker = null; tailT = 0; burnT = 0; winT = 0; rest = false;
    groupT = 0; lowT = 9; grpLeft = 0; droneT = 0; extra = 0; mop = false;
    const loop1 = SS.bal('waves.firstLoop', ['clear', 'clear', 'jammers', 'raid', 'boss']);
    card = n <= loop1.length ? (played[n] = { id: 'first' + n, kind: loop1[n - 1], hunts: true }) : n % 5 === 0 ? (played[n] = { id: 'boss', kind: 'boss' }) : drawCard(n);
    twist = card.twist || '';
    let kind = card.kind;
    if (PLACE[kind]) obj = PLACE[kind]();
    if (!obj && PLACE[kind]) { kind = 'clear'; card = PLAIN; twist = ''; }      /* no props to build it from: a plain clear */
    S.card = card.id; S.twist = twist;
    setPace();
    dark.want = twist === 'blackout' ? 1 : 0;
    stockBarrels();
    S.hunting = kind !== 'boss' && !(G.diff !== 'hard' && obj && (obj.kind === 'hold' || obj.kind === 'escort')) && huntsIn(n);
    const q = compose(n, kind);
    /* every ordinary wave has a few feet on the ground, whatever the budget bought */
    if (kind !== 'boss' && !pace.weak) for (let k = q.filter((t) => t !== 'drone').length; k < SS.bal('stage.minGround', 5); k++) q.push('scuttler');
    G.queue = q; G.spawnT = 1.3;
    const cap = w.maxAlive[I.isTouch ? 'touch' : 'desktop'];
    G.maxAlive = Math.min(cap[2], Math.round(cap[0] + cap[1] * n));
    const ob = S.objective;
    ob.kind = kind; ob.goal = obj ? obj.goal : q.length; ob.progress = 0;
    ob.label = !obj && kind === 'clear' && TWIST_LABEL[twist] || LABEL[kind];
    const task = kind === 'boss' ? (final ? 'The final showdown. Beat the Junk King and the yard is yours' : 'The Junk King is awake') : card.say ? card.say : kind === 'raid' ? 'Drone raid! Look up and keep moving' :
      kind === 'jammers' ? 'Smash the ' + ob.goal + ' jammers. Robots keep coming until they are down' :
      kind === 'hold' ? 'Hold the marked pad for ' + ob.goal + ' seconds' : q.length + ' bots incoming';
    let sub = task;
    const got = WP.unlock(n);
    if (got) {
      sub = 'New weapon: ' + got.full + ' (key ' + (G.WEAPONS.indexOf(got) + 1) + ')'; A.play('power');
      if (kind !== 'clear' || twist) U.toast(task, 6);
    } else if (n > 5) U.toast(task, 5);
    U.banner(final ? 'Final wave' : 'Wave ' + n + (n <= last && !G.endless ? ' of ' + last : ''), sub);
    A.play(kind === 'boss' ? 'boss' : 'wave');
    A.setIntensity(Math.min(1, n / 8) + (kind === 'boss' ? 0.3 : 0));
    SS.emit('wave', n, kind === 'boss');
    SS.emit('stage', 'fight');
    SS.emit('objective', ob.kind, ob.progress, ob.goal);
  }

  function removeHunter() {
    const i = B.list.indexOf(hunter);
    if (i >= 0) { W.scene.remove(hunter.group); W.scene.remove(hunter.shadow); B.list.splice(i, 1); }
    if (G.boss === hunter) G.boss = null;
    hunter = null;
  }

  /* ---------- spawning the showdown (ordinary waves: updateGround and updateSky) ---------- */
  function spawnNext() {
    const type = G.queue.shift();
    const f = W.randomFree(p.x, p.z, type === 'boss' ? 20 : 14);
    if (type === 'drone') {
      /* the whole squadron lifts off side by side */
      let k = 0;
      const max = SS.balance.waves.squad.drone[1];
      for (;;) {
        const a = k * 2.4, r = k ? 1.6 : 0;
        B.spawn('drone', f.x + Math.cos(a) * r, f.z + Math.sin(a) * r, { hpMul: hpMul() });
        if (++k >= max || G.queue[0] !== 'drone' || B.list.length >= G.maxAlive) break;
        G.queue.shift();
      }
      /* room to breathe (and to hear them) before the next one */
      G.spawnT = SS.rand(2.2, 3.2);
      return;
    }
    const bot = B.spawn(type, f.x, f.z, type === 'boss'
      ? { mode: 'showdown', level: S.loop, hpMul: 1 + (G.wave / 5 - 1) * SS.balance.boss.showdown.hpPerLoop } : { hpMul: hpMul() });
    if (type === 'boss') G.boss = bot;
    G.spawnT = type === 'boss' ? 2.2 : SS.rand(0.35, 0.9);
  }

  /* ---------- drops ---------- */
  /* a pickup on open floor, next to where it was asked for (never inside a block or across the map) */
  function dropAt(kind, x, z) {
    if (!PK.KINDS[kind]) return false;
    const q = { x, z };
    W.resolveCircle(q, 0.8, 0);
    if (W.heightAt(q.x, q.z) > 0) {
      let best = null, bd = 1e9;
      for (const f of W.freeCells) { const d = (f.x - x) * (f.x - x) + (f.z - z) * (f.z - z); if (d < bd) { bd = d; best = f; } }
      q.x = SS.clamp(x, best.x - 1.2, best.x + 1.2); q.z = SS.clamp(z, best.z - 1.2, best.z + 1.2);
    }
    PK.spawn(kind, q.x, q.z);
    return true;
  }

  /* an upgrade kit, straight into the gun in your hands. Returns what to say, or '' when every gun is at Mk V */
  function giveKit() {
    const ws = G.ws, before = ws.level.slice();
    if (!WP.give('kit')) return '';
    const i = ws.level.findIndex((v, k) => v !== before[k]);
    return i < 0 ? '' : G.WEAPONS[i].name + ' upgraded to Mk ' + MARK[ws.level[i]];
  }

  /* a crate near the player, in sight and preferably ahead; false when props cannot make one */
  function placeCrate() {
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    let best = null, score = -1e9;
    for (const f of floorCells()) {
      const d = flat(f, p);
      if (d < 3 || d > 14 || !clearOf(f, pads, 3) || !clearOf(f, barrels, 3)) continue;
      const sc = ((f.x - p.x) * fx + (f.z - p.z) * fz) / d * 4 - Math.abs(d - 6) + (W.los(p.x, p.y + 1.5, p.z, f.x, 0.6, f.z) ? 8 : 0);
      if (sc > score) { score = sc; best = f; }
    }
    if (!best) return false;
    const open = () => openCrate();
    crate = spawnProp('crate', best.x, 0, best.z, { hp: 1, label: 'Supply', onUse: open, onDestroy: open });
    return !!crate;
  }

  /* the player broke it open (or it was never opened and the next one is due) */
  function openCrate() {
    if (supplied) return;
    supply();
    A.play('crate');
    if (S.phase === 'arrive') G.breakT = Math.min(G.breakT, SS.bal('stage.afterCrate', 3.5));
  }

  /* the breather's supply: ammo for every unlocked gun that can run out, armour, one upgrade kit */
  function supply() {
    supplied = true;
    const box = crate;
    crate = null;
    /* a broken crate is props' to tidy away; only one that is still whole is taken back */
    if (box && !gone(box)) removeProp(box);
    const ws = G.ws, got = [];
    for (const w of G.WEAPONS) {
      if (!w.ammo || G.wave < w.unlock) continue;
      const had = ws.ammo[w.ammo];
      /* SMG rounds come twice: robots cannot drop them yet, and it is the gun that eats the most */
      for (let k = SS.bal('stage.supply.' + w.ammo, w.ammo === 'rounds' ? 2 : 1); k > 0; k--) WP.give(w.ammo);
      if (ws.ammo[w.ammo] > had) got.push('+' + (ws.ammo[w.ammo] - had) + ' ' + AMMO_NAME[w.ammo]);
    }
    const hp = p.hp;
    p.hp = Math.min(100, p.hp + SS.balance.drops.heal + (G.D.heal || 0));
    if (p.hp >= hp + 1) got.push('armour +' + Math.round(p.hp - hp));
    const kit = giveKit();
    A.play('pickup');
    const text = (got.length ? got.join(', ') : '') + (kit ? (got.length ? '. ' : '') + kit : '');
    SS.hud.toast('Supply: ' + (text || 'you are already full'), Math.max(3, Math.min(5, G.breakT)));
  }

  /* ---------- flow kills: a kill made on the move counts double and pays armour ---------- */
  function flowKind() {
    if (!p.alive || byMate || Math.hypot(p.vx, p.vz) < SS.bal('stage.flow.speed', 9)) return null;
    if (p.wallrun) return 'Wall';
    if (p.grappling) return 'Rope';
    if (p.sliding) return 'Slide';
    return !p.grounded && airT >= SS.bal('stage.flow.air', 0.25) ? 'Air' : null;
  }

  function payFlow(kind) {
    if (clock - paidAt < SS.bal('stage.flow.every', 1.5) || ST.noHeal()) return;
    const gain = Math.min(byDiff('stage.flow.heal', 6, 4, 2), byDiff('stage.flow.cap', 100, 75, 60) - p.hp);
    if (gain <= 0) return;
    paidAt = clock; p.hp += gain;
    SS.emit('flow', kind, gain);
    A.play('heal', 0.45);
    if (flowTold < 3) { flowTold++; SS.hud.toast(kind + ' kill: armour +' + Math.max(1, Math.round(gain)), 2); }
    const bar = typeof document !== 'undefined' && document.getElementById('hp-fill');
    if (bar && bar.animate) bar.animate([{ filter: 'brightness(2.4)' }, { filter: 'brightness(1)' }], { duration: 450, easing: 'ease-out' });
  }

  /* a guest's hit is applied here, on the host: it must not pay the host for the guest's kill */
  const remote = B.remote;
  if (remote) B.remote = function (kind, data, mate) {
    byMate = mate || true;
    try { return remote.apply(this, arguments); } finally { byMate = null; }
  };

  B.onKill = function (b) {
    if (G.mode !== 'play') return;
    const ob = S.objective, D = SS.balance.drops;
    const flow = flowKind();
    G.kills++; G.streak += flow ? 2 : 1; G.comboT = 3.5;
    if (flow) payFlow(flow);
    if (b === hunter) hunter = null; else if (!obj) ob.progress++;
    if (twist === 'volatile' && b.type !== 'boss') armBang(b);
    if (b.runner && obj && obj.kind === 'bounty') {
      const pay = SS.bal('stage.bounty.score', 120) * G.wave;
      obj.paid++; G.score += pay; A.play('power');
      SS.hud.toast('Bounty +' + pay.toLocaleString('en-US'), 2.5);
      const left = WP.needs();
      if (left.length) dropAt(SS.pick(left), b.x + 1, b.z);
      dropAt('health', b.x - 1, b.z);
    }
    G.mult = Math.min(8, 1 + Math.floor(G.streak / 3));
    G.score += b.def.score * G.mult;
    SS.emit('kill', b);
    SS.emit('objective', ob.kind, ob.progress, ob.goal);
    const need = WP.needs();
    if (b.type === 'boss') {
      G.boss = null;
      S.hunting = false;
      SS.hud.banner('Junk King scrapped!', '+' + (b.def.score * G.mult).toLocaleString('en-US'));
      dropAt('health', b.x + 1.5, b.z); dropAt('overdrive', b.x - 1.5, b.z);
      need.forEach((kind, i) => dropAt(kind, b.x + Math.cos(i * 2.1) * 2.5, b.z + Math.sin(i * 2.1) * 2.5));
      let said = '';
      for (const kind of SS.balance.boss.reward.kill) if (kind === 'kit' && !dropAt('kit', b.x, b.z + 1.5)) said = giveKit() || said;
      if (said) SS.hud.toast("The King's parts: " + said, 3);
      PL.shake(0.5);
      burnAll();                                 /* without him his crowd drops: no search for stragglers */
      if (G.wave === FINAL() && !G.endless && G.win) { winT = SS.bal('stage.winAfter', 3.6); p.safeT = Math.max(p.safeT || 0, winT + 1); }
      return;
    }
    /* the gun in hand is nearly dry: this one drops what it eats */
    const gun = G.WEAPONS[G.ws.index];
    if (gun && gun.ammo && need.indexOf(gun.ammo) >= 0 && G.ws.ammo[gun.ammo] < gun.max * SS.bal('stage.lastAmmo.share', 0.25) && clock - hadLast > SS.bal('stage.lastAmmo.every', 7)) {
      hadLast = clock; dropAt(gun.ammo, b.x, b.z); return;
    }
    const r = Math.random(), hc = p.hp < D.lowHp ? D.healthChanceLow : D.healthChance;
    if (r < hc) dropAt('health', b.x, b.z);
    else if (r < hc + D.ammoChance && need.length) dropAt(SS.pick(need), b.x, b.z);
    else if (r < hc + D.ammoChance + D.overdriveChance && !G.odDropped && G.wave >= 2) G.odDropped = dropAt('overdrive', b.x, b.z);
  };

  /* the player touched a pickup: true when it was used */
  ST.collect = function (kind) {
    const U = SS.hud;
    if (kind === 'health') {
      if (p.hp >= 100) return false;
      p.hp = Math.min(100, p.hp + SS.balance.drops.heal); A.play('heal');
    } else if (kind === 'overdrive') {
      p.od = 10; A.play('power'); U.banner('Overdrive!', 'Double damage, faster fire');
      SS.emit('pickup', kind);
      return true;
    } else {
      if (!WP.give(kind)) return false;
      A.play('pickup');
    }
    U.toast(PK.KINDS[kind].label, 1.6);
    SS.emit('pickup', kind);
    return true;
  };

  /* could he use it right now? (changes nothing; the magnet of js/bots.js asks) */
  ST.collect.wants = function (kind) { return kind === 'health' ? p.hp < 100 : kind === 'overdrive' || !WP.wants || WP.wants(kind); };

  /* ---------- wave over ---------- */
  function endWave() {
    sendHunterHome();
    G.waveState = 'break'; S.phase = 'arrive';
    const bonus = 250 * G.wave;
    G.score += bonus;
    if (crate) openCrate();                      /* last wave's was never opened: nothing is lost */
    supplied = false;
    const boxed = placeCrate();
    G.breakT = boxed ? SS.bal('stage.crateBreather', 9) : SS.bal('stage.breather', 6);
    supplyAt = boxed ? -1e9 : G.breakT - SS.bal('stage.supplyAfter', 2.6);
    /* every fifth wave is a milestone: how far the run has come, and a full rack */
    const last = FINAL(), kings = Math.round((last - G.wave) / 5), mile = G.wave % 5 === 0;
    if (mile) for (const w of G.WEAPONS) if (w.ammo && G.wave >= w.unlock) for (let k = SS.bal('stage.milestoneAmmo', 2); k > 0; k--) WP.give(w.ammo);
    dark.want = 0;
    if (winT > 0) SS.hud.banner('The Junk King is scrap', 'The yard is yours');
    else if (mile && !G.endless && kings > 0) SS.hud.banner('Sector ' + G.wave / 5 + ' of ' + last / 5 + ' secured', (kings === 1 ? 'One more King' : kings + ' more Kings') + ' to beat. Ammo topped up');
    else SS.hud.banner('Wave ' + G.wave + ' cleared', 'Bonus +' + bonus.toLocaleString('en-US'));
    if (winT > 0) SS.hud.toast('All ' + last + ' waves beaten', 4);
    else SS.hud.toast(boxed ? 'Supply crate: shoot it or punch it. Its upgrade kit goes into the gun you hold'
      : 'Supply on the way. The upgrade kit goes into the gun you hold', boxed ? 6 : supplyAt > 0 ? G.breakT - supplyAt : 2);
    A.play('clear'); A.setIntensity(0.1);
    SS.emit('waveClear', G.wave);
    SS.emit('stage', 'arrive');
  }

  /* where the player should go next */
  function updateMarker() {
    let at = null, label = '';
    if (obj && obj.kind === 'jammers') {
      let bd = 1e9;
      for (const j of obj.list) { if (gone(j)) continue; const d = flat(j, p); if (d < bd) { bd = d; at = j; label = 'Jammer'; } }
    } else if (obj && obj.kind === 'hold') { if (obj.state === 'away' || !obj.state) { at = obj.pad; label = 'Hold'; }
    } else if (obj && obj.kind === 'escort') { if (obj.state !== 'run') { at = obj.cart; label = 'Cart'; }
    } else if (obj && obj.kind === 'bounty') { if (obj.bot && !(obj.bot.spawnT > 0)) {
        const sec = Math.ceil(obj.left);
        if (sec !== obj.sec) { obj.sec = sec; obj.tag = 'Bounty ' + sec + ' s'; }
        at = obj.bot; label = obj.tag;
      }
    } else if (obj && obj.kind === 'elites') {
      let bd = 1e9;
      for (const b of obj.up) { const d = flat(b, p); if (d < bd) { bd = d; at = b; label = 'Elite'; } }
    } else if (obj) { /* nothing to walk to */
    } else if (crate) { at = crate; label = 'Supply'; }
    if (!at) { S.marker = null; return; }
    marker.x = at.x; marker.y = at.y || 0; marker.z = at.z; marker.label = label;
    S.marker = marker;
  }

  /* test hook: finish whatever stands between now and the next wave */
  ST.skip = function () {
    if (S.phase !== 'arrive') return;
    if (!supplied) supply();
    startWave(G.wave + 1);
  };

  /* game.js has cleared props and robots before this: only our references are left to drop */
  ST.reset = function () {
    Object.assign(S, { phase: 'fight', leg: 0, loop: 0, run: null, marker: null, respawn: null, hunting: false });
    supplied = true; G.breakT = 0;
    crate = null; obj = null; hunter = null; barrels = []; pads = [];
    clock = 0; airT = 0; paidAt = -9; flowTold = 0; byMate = null; hadLast = -99; blockSaid = -99; winT = 0;
    bag = shuffle(CARDS.slice()); played = []; card = PLAIN; twist = '';
    for (const q of bangs) q.t = 0;
    ST.lightsOn();
    W.setZone(0);
    layPads();
    startWave(1);
  };

  ST.update = function (dt) {
    clock += dt; airT = p.grounded ? 0 : airT + dt;
    if (G.boss && B.list.indexOf(G.boss) < 0) G.boss = null;
    if (hunter && B.list.indexOf(hunter) < 0) { hunter = null; S.hunting = false; }
    /* a crate broken by something that did not call back (a blast, say) still pays out */
    if (crate && gone(crate)) openCrate();
    updateDark(dt); updateBangs(dt);
    if (winT > 0 && (winT -= dt) <= 0 && p.alive !== false) { winT = 0; G.win(); return; }
    if (S.phase === 'fight') {
      waveT += dt;
      if (obj) updateObjective(dt);
      updateHunt(dt);
      G.spawnT -= dt;
      if (S.objective.kind === 'boss') {
        if (G.queue.length && G.spawnT <= 0 && B.list.length < G.maxAlive) spawnNext();
      } else {
        updateGround(dt);
        updateSky(dt);
        /* a wave that would be over almost before it began gets a second group */
        if (!obj && !queued(false) && !queued(true) && groundAlive() <= 1 && extra < (G.wave > 5 ? SS.bal('stage.extraGroupsLate', 4) : SS.bal('stage.extraGroups', 2)) &&
            !mop && waveT > 2 && waveT < (G.wave > 5 ? SS.bal('stage.minSecsLate', 52) : SS.bal('stage.minSecs', 28))) {
          const more = groundOnly(G.wave, SS.bal('stage.second', 0.6));
          extra++; G.queue.push.apply(G.queue, more); newGoal(more.length);
        }
      }
      /* a plain wave that drags on calls nobody new: from here the ones on the floor are the last */
      if (!obj && !mop && S.objective.kind !== 'boss' && waveT > SS.bal('stage.maxSecs', 82)) {
        mop = true;
        const cutN = G.queue.length; G.queue.length = 0; grpLeft = 0;
        if (cutN) { S.objective.goal = Math.max(1, S.objective.goal - cutN); SS.hud.toast('No more are coming. Finish these', 2.5); }
      }
      updateTail(dt);
      if (!obj && !G.queue.length && foes() === 0) endWave();
    } else {
      G.breakT -= dt;
      if (!supplied && G.breakT <= supplyAt) supply();
      if (G.breakT <= 0) startWave(G.wave + 1);
    }
    updateMarker();
  };

  ST.clock = () => clock;

  /* co-op: the host's stage state for everyone else, and applying it on a guest */
  ST.snapshot = function () {
    const ob = S.objective, m = S.marker;
    return [S.phase, G.wave, Math.round((G.breakT || 0) * 10), Math.round(ob.progress * 10) / 10, ob.goal, KINDS.indexOf(ob.kind), ob.label,
      m ? [Math.round(m.x * 10) / 10, Math.round(m.y * 10) / 10, Math.round(m.z * 10) / 10, m.label] : 0];
  };
  ST.mirror = function (snap, dt) {
    if (!snap || snap.length < 8) return;
    const ob = S.objective, m = snap[7];
    S.phase = snap[0]; G.wave = snap[1]; G.breakT = snap[2] / 10; S.loop = Math.floor((G.wave - 1) / 5);
    ob.progress = snap[3]; ob.goal = snap[4]; ob.kind = KINDS[snap[5]] || 'clear'; ob.label = snap[6];
    if (m) { marker.x = m[0]; marker.y = m[1]; marker.z = m[2]; marker.label = m[3]; S.marker = marker; } else S.marker = null;
  };
  ST.remote = function (kind, data, mate) {};
})();
