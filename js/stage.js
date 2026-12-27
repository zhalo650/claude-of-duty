'use strict';
/* Scrap Storm: how a run unfolds, all in one yard: a wave of robots ('fight'), a short breather with a supply crate ('arrive'),
   the next wave. A wave has an objective (scrap them all, smash the jammers, hold the pad, drone raid, the King's showdown), and
   the King pays short hunting visits to some ordinary waves.
   Pressure: ground robots have their own cap by difficulty and arrive in GROUPS with a lull before each one; drones have their
   own floor in the air and arrive as whole squads from the edge of the yard. A kill made on the move pays armour (a flow kill). Jammers, pad, crate, barrels and jump pads are SS.props things; when
   props.spawn() gives nothing the wave is a plain clear and the supply arrives by itself. Every objective also ends on a time cap.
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
  const KINDS = ['clear', 'jammers', 'hold', 'raid', 'boss'];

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

  /* barrels stand where a fight passes; new ones are rolled in between waves, never next to a player */
  function stockBarrels() {
    barrels = barrels.filter((b) => !gone(b));
    const want = SS.bal('stage.barrels', I.isTouch ? 4 : 6) - barrels.length;
    if (want <= 0) return;
    const pool = shuffle(floorCells().filter((f) => flat(f, p) >= 10 && clearOf(f, pads, 4)));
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
      if (!spawnProp('pad', best.x, 0, best.z, { label: 'Jump pad', vy, vx: vx * k, vz: vz * k })) return;
      pads.push(best);
    }
  }

  /* ---------- the two objectives with things in them ---------- */
  function placeJammers() {
    const num = SS.bal('stage.jammer.count', 3);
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
      const j = spawnProp('jammer', q.x, q.y || 0, q.z, { hp: SS.bal('stage.jammer.hp', 160), label: 'Jammer', onDestroy: () => {} });
      if (j) list.push(j);
    }
    if (list.length < num) { list.forEach(removeProp); return null; }
    return { kind: 'jammers', t: 0, list, down: 0, goal: num, cap: SS.bal('stage.jammer.cap', 70), warned: false };
  }

  function placePad() {
    /* never a jump pad inside the circle: it would throw the holder out */
    let pool = floorCells().filter((f) => { const d = flat(f, p); return d >= 10 && d <= 24 && openness(f) >= 6 && clearOf(f, pads, 6); });
    if (!pool.length) pool = floorCells().filter((f) => flat(f, p) >= 8);
    if (!pool.length) return null;
    const f = SS.pick(pool);
    const goal = SS.bal('stage.hold.secs', 18), radius = SS.bal('stage.hold.radius', 6);
    const pad = spawnProp('holdpad', f.x, 0, f.z, { label: 'Hold', radius, time: goal, onEnter: () => {} });
    if (!pad) return null;
    if (pad.data) pad.data.progress = 0;
    return { kind: 'hold', t: 0, pad, held: 0, said: 0, goal, cap: SS.bal('stage.hold.cap', 70), warned: false, inside: false,
      r: pad.r > 1.5 ? pad.r : radius };
  }

  const onPad = (q) => q.alive !== false && flat(q, obj.pad) <= obj.r && q.y < obj.pad.y + 2.5;

  /* the objective is over, won or timed out: what is left of the wave is a short mop-up */
  function finishObjective(won) {
    const o = obj, ob = S.objective, U = SS.hud;
    obj = null;
    sendHunterHome();                            /* the job is done: a visiting King goes */
    if (o.kind === 'jammers') o.list.forEach(removeProp); else removeProp(o.pad);
    G.queue = G.queue.filter((t) => t !== 'drone').slice(0, SS.bal('stage.mopUp', 4));
    mop = true;
    ob.progress = 0; ob.goal = G.queue.length + foes();
    ob.label = (o.kind === 'jammers' ? (won ? 'Jammers down' : 'Jammers burnt out') : (won ? 'Pad held' : 'Pad lost')) + ': scrap the rest';
    if (won) {
      const bonus = SS.bal('stage.objectiveBonus', 150) * G.wave;
      G.score += bonus;
      U.banner(o.kind === 'jammers' ? 'Jammers down!' : 'Pad held!', 'Bonus +' + bonus.toLocaleString('en-US'));
      A.play('power');
      const at = o.kind === 'jammers' ? p : o.pad, need = WP.needs();
      dropAt(o.kind === 'jammers' ? 'overdrive' : 'health', at.x + 1.4, at.z);
      if (need.length) dropAt(SS.pick(need), at.x - 1.4, at.z);
    } else {
      U.banner(o.kind === 'jammers' ? 'Jammers burnt out' : 'The pad lost power', 'No bonus. Finish them off');
      A.play('ui');
    }
    SS.emit('objective', ob.kind, ob.progress, ob.goal);
  }

  function updateObjective(dt) {
    const o = obj, ob = S.objective;
    o.t += dt;
    if (o.kind === 'jammers') {
      let down = 0;
      for (const j of o.list) if (gone(j)) down++;
      if (down !== o.down) {
        o.down = down; ob.progress = down;
        if (down < o.goal) SS.hud.toast('Jammer smashed: ' + (o.goal - down) + ' to go', 2);
        SS.emit('objective', ob.kind, down, o.goal);
        if (down >= 1) huntDue = true;
      }
      if (down >= o.goal) return finishObjective(true);
    } else {
      let inside = onPad(p);
      const mates = SS.net && SS.net.active && SS.net.mates;
      if (mates) for (const m of mates) if (onPad(m)) inside = true;
      if (inside !== o.inside) {
        o.inside = inside; ob.label = inside ? 'Holding the pad: stay in the circle' : 'Get on the pad';
        setProp(o.pad, inside ? 'on' : 'idle');
        if (inside) A.play('checkpoint');
      }
      if (inside) {
        o.held = Math.min(o.goal, o.held + dt); ob.progress = o.held;
        if (o.pad.data) o.pad.data.progress = o.held / o.goal;
        if (Math.floor(o.held / 10) > o.said && o.held < o.goal) {
          o.said = Math.floor(o.held / 10);
          SS.hud.toast(Math.round(o.goal - o.said * 10) + ' seconds to go', 2); A.play('checkpoint');
          SS.emit('objective', ob.kind, o.held, o.goal);
        }
        if (o.held >= o.goal * SS.balance.boss.hunt.enterAt) huntDue = true;
      }
      if (o.held >= o.goal - 1e-6) return finishObjective(true);
    }
    if (!o.warned && o.t >= o.cap - 20) {
      o.warned = true;
      SS.hud.toast(o.kind === 'jammers' ? 'The jammers are overheating: 20 seconds' : 'The pad is losing power: 20 seconds', 3);
    }
    if (o.t >= o.cap) return finishObjective(false);
    /* robots keep coming until it is done (in groups: updateGround) */
    if (queued(false) === 0) G.queue.push.apply(G.queue, groundOnly(G.wave, SS.bal('stage.refill', 0.6)));
  }

  /* ---------- the King's visits (when: here; how: king.js) ---------- */
  const canHunt = () => !!(SS.king && SS.king.leave);
  const huntsIn = (n) => {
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
      if (kind === 'boss') budget = Math.round(budget * SS.bal('stage.bossEscort', 0.45));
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
      if (kind === 'boss') groups.unshift(['boss']);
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
    return Math.max(2, Math.round(c * coopMul()));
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
      const i = G.queue.findIndex((t) => t !== 'drone');
      if (i < 0) { grpLeft = 0; return; }
      const type = G.queue.splice(i, 1)[0];
      const q = { x: grpAt.x + SS.rand(-1.6, 1.6), z: grpAt.z + SS.rand(-1.6, 1.6) };
      W.resolveCircle(q, 1.3, 0);
      const clear = W.heightAt(q.x, q.z) === 0;
      B.spawn(type, clear ? q.x : grpAt.x, clear ? q.z : grpAt.z, { hpMul: hpMul() });
      grpLeft--; grpT = 0.25;
      return;
    }
    const waiting = queued(false);
    if (!waiting || ground > half || lowT < SS.bal('stage.group.lull', 3.6)) return;
    /* an objective wave keeps its beat; a plain wave with an empty floor need not wait it out */
    if (groupT > 0 && !(ground === 0 && !obj)) return;
    grpLeft = Math.min(half, cap - ground, waiting);
    if (grpLeft <= 0) return;
    grpAt = spawnSpot(14);
    grpT = 0; lowT = 0;
    const gap = byDiff('stage.group.gap', [8, 10], [6, 8], [6, 7]);
    groupT = SS.rand(gap[0], gap[1]);
  }

  /* out of the player's lap; on the hold objective the pad draws them */
  function spawnSpot(min) {
    let f = W.randomFree(p.x, p.z, min);
    if (obj && obj.kind === 'hold') for (let i = 0; i < 4; i++) {
      const g = W.randomFree(p.x, p.z, 12);
      if (flat(g, obj.pad) < flat(f, obj.pad) && flat(g, obj.pad) > 8) f = g;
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

  function startWave(n) {
    const U = SS.hud, w = SS.balance.waves;
    /* a King still on his way out of the last wave is gone by now */
    if (hunter) removeHunter();
    G.wave = n; G.waveState = 'fight'; G.odDropped = false; S.phase = 'fight'; S.loop = Math.floor((n - 1) / 5);
    obj = null; huntT = -1; huntDue = false; waveT = 0; S.marker = null;
    groupT = 0; lowT = 9; grpLeft = 0; droneT = 0; extra = 0; mop = false;
    const order = S.loop ? w.objectives : SS.bal('waves.firstLoop', ['clear', 'clear', 'jammers', 'raid', 'boss']);
    let kind = order[(n - 1) % order.length];
    if (kind === 'jammers') obj = placeJammers();
    else if (kind === 'hold') obj = placePad();
    if (!obj && kind !== 'raid' && kind !== 'boss') kind = 'clear';      /* no props to build it from: a plain clear */
    stockBarrels();
    S.hunting = kind !== 'boss' && huntsIn(n);
    const q = compose(n, kind);
    /* every ordinary wave has a few feet on the ground, whatever the budget bought */
    if (kind !== 'boss') for (let k = q.filter((t) => t !== 'drone').length; k < SS.bal('stage.minGround', 5); k++) q.push('scuttler');
    G.queue = q; G.spawnT = 1.3;
    const cap = w.maxAlive[I.isTouch ? 'touch' : 'desktop'];
    G.maxAlive = Math.min(cap[2], Math.round(cap[0] + cap[1] * n));
    const ob = S.objective;
    ob.kind = kind; ob.goal = obj ? obj.goal : q.length; ob.progress = 0;
    ob.label = kind === 'boss' ? 'Scrap the Junk King' : kind === 'raid' ? 'Drone raid: shoot them down' :
      kind === 'jammers' ? 'Smash the jammers' : kind === 'hold' ? 'Get on the pad' : 'Scrap every robot';
    const task = kind === 'boss' ? 'The Junk King is awake' : kind === 'raid' ? 'Drone raid! Look up and keep moving' :
      kind === 'jammers' ? 'Smash the ' + ob.goal + ' jammers. Robots keep coming until they are down' :
      kind === 'hold' ? 'Hold the marked pad for ' + ob.goal + ' seconds' : q.length + ' bots incoming';
    let sub = task;
    const got = WP.unlock(n);
    if (got) {
      sub = 'New weapon: ' + got.full + ' (key ' + (G.WEAPONS.indexOf(got) + 1) + ')'; A.play('power');
      if (kind !== 'clear') U.toast(task, 6);
    }
    U.banner('Wave ' + n, sub);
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
    if (clock - paidAt < SS.bal('stage.flow.every', 1.5)) return;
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
      return;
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
    SS.hud.banner('Wave ' + G.wave + ' cleared', 'Bonus +' + bonus.toLocaleString('en-US'));
    SS.hud.toast(boxed ? 'Supply crate: shoot it or punch it. Its upgrade kit goes into the gun you hold'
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
    } else if (obj) {
      if (!obj.inside) { at = obj.pad; label = 'Hold'; }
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
    clock = 0; airT = 0; paidAt = -9; flowTold = 0; byMate = null;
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
        if (!obj && !queued(false) && !queued(true) && groundAlive() <= 1 && extra < SS.bal('stage.extraGroups', 2) &&
            waveT > 2 && waveT < SS.bal('stage.minSecs', 28)) {
          const more = groundOnly(G.wave, SS.bal('stage.second', 0.6));
          extra++; G.queue.push.apply(G.queue, more); newGoal(more.length);
        }
      }
      if (!obj && !G.queue.length && foes() === 0) endWave();
    } else {
      G.breakT -= dt;
      if (!supplied && G.breakT <= supplyAt) supply();
      if (G.breakT <= 0) startWave(G.wave + 1);
    }
    updateMarker();
  };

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
