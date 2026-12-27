'use strict';
/* Scrap Storm: the weapon rules. Magazines, reloads, trigger, aiming, spread, recoil, melee, hits, rockets and switching.
   Balance numbers come from SS.balance (js/balance.js); feel numbers (spread, recoil, aim time, step timing) live here.
   AIMING (contract section 19): holding aim always brings the sight up. Only a swap (until the new gun is in the hands), a punch
   and letting go lower it: not sprinting, reloading, firing, charging, jumping or mantling. A telescopic sight does step aside while
   its gun is reloaded (G.ws.ads stays, G.ws.scoped and the zoom go), and comes back by itself.
   CHARGED GUNS (the rail): a press commits the shot, so a tap fires it once the charge is full, and a held trigger fires at the same
   moment. With SS.settings.railHold true a held trigger keeps the full charge up to HOLD_FULL seconds and letting go fires it.
   RECOIL is a pattern (PATTERN below): kick by shot index in the burst, the same every magazine but for 5% noise. The index starts
   again after BURST_GAP without a shot, on a reload and on a swap.
   FOOTING: aimed accuracy is for planted feet (standing, walking, sliding). In the air or above 13 m/s an aimed gun keeps most of its
   air and movement spread (LOOSE_KEEP), and settles within SETTLE seconds. Planted, aimed and still, a burst's first bullet is exact.
   MELEE: a short lunge. G.ws.meleeHit = { x, y, z, nx, ny, nz, kind } says where the fist is going (from the press, followed until
   contact 0.1 s later); the event melee(hit, info) is sent at contact.
   SURFACES: F.impact and F.meleeHit are told what was struck ('metal' | 'wood' | 'concrete' | 'robot'). For the yard itself
   W.materialAt(x, y, z) is asked first, if the world has it (the point is 5 cm inside the surface).
   AKIMBO (contract 19.3): the Twin Rivets are weapon 0 with G.ws.akimbo on: apply() rewrites its row, fire() alternates G.ws.side
   (0 right, 1 left), the reload has the steps magOut, magIn (right), magIn2 (left), rack. Numbers: weapons.pistol.akimbo.*.
   ARMOUR: event hit(bot, dead, crit, armored). armored = armour cut every share of the hit; crit = a weak point was struck. Both can
   be true: a weak point through plate answers as a weak point ('crit' with a quiet 'armor_tink' under it, F.weak where fx has it).
   DUEL (contract 19.4): while SS.duel.active, every ray, blast and punch also asks SS.mates.rayEach / sphereEach; the nearest of world,
   prop and opponent wins and a hit goes to SS.duel.hitFoe with the RAW damage (duel.js scales it and gives the shooter's feedback).
   My rockets are told to duel.js with SS.duel.rocket(id, x, y, z, vx, vy, vz) and SS.duel.boom(id, x, y, z). Mk I, no Twin Rivets, every
   gun open. No trigger while down, in the countdown or once the match is over. All of this is dead code outside a duel.
   SETTINGS (contract 19.8), read when they matter; missing or default = the game as it was: autoReload, and shake for the punch's
   own jolt of the view. DAMAGE NUMBERS: event dmg(x, y, z, amount, crit, armored, dead) for each target hit; the same record is in G.ws.lastDmg
   (SS.emit passes only four arguments). For the view and the movement: G.ws.quickDraw (this draw is a return within 1 s) and
   WHAT THE GUNS LEARN (SS.balance.mods, by wave; never in a duel): MOD.<id> = how many robots more. drill, skip, arc are extra hits of the
   same trigger pull (addHit), so they are dealt with it; burn lives on the robot (b.burn) and cluster in the pooled BOMBS.
   A kit when every gun is Mk V tunes the gun in hand (ws.tune): faster fire and reload, the same damage.
   G.ws.noSprint (trigger or aim: no sprint). G.ws.loose (0 planted .. 1 no footing): how much of the air spread an aimed gun has. */
(function () {
  const SS = window.SS, W = SS.world, F = SS.fx, B = SS.bots, A = SS.audio, I = SS.input, G = SS.game, PL = SS.player;
  const p = G.p, V = G.view, fwd = V.fwd, rgt = V.rgt, upv = V.upv, eye = V.eye;
  const WP = SS.weapons = {};
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const bal = (path, d) => SS.bal(path, d);

  /* ---------- the player's options (19.8) ---------- */
  const opt = (key, d) => { const s = SS.settings; return s && s[key] !== undefined ? s[key] : d; };
  const autoReload = () => opt('autoReload', true) !== false;
  const shakeK = () => clamp(+opt('shake', 1) || 0, 0, 1);

  /* ---------- the table ---------- */
  /* feel: spread (hip), aimMul (spread kept while aiming), bloom per shot and its cap, move / air spread, view kick (recoil itself is in PATTERN).
     steps: seconds into the reload at Mk I. */
  const FEEL = {
    pistol: { name: 'Rivet', full: 'Rivet Pistol', color: 0xffd27a, casing: 'brass', kick: 0.55, ads: { time: 0.15, zoom: 0.82 },
      spread: 0.006, aimMul: 0.12, bloom: 0.011, bloomMax: 0.045, move: 0.014, air: 0.02, vk: 0.022,
      steps: { magOut: 0.22, magIn: 0.75, rack: 1.22 } },
    smg: { name: 'Buzzsaw', full: 'Buzzsaw SMG', color: 0xffd27a, casing: 'brass', kick: 0.3, auto: true, ads: { time: 0.19, zoom: 0.74 },
      spread: 0.015, aimMul: 0.22, bloom: 0.0045, bloomMax: 0.04, move: 0.015, air: 0.025, vk: 0.008,
      steps: { magOut: 0.34, magIn: 1.1, rack: 1.68 } },
    shotgun: { name: 'Scatter', full: 'Scatter Cannon', color: 0xffa62b, casing: 'shell', kick: 1.1, ads: { time: 0.2, zoom: 0.86 },
      spread: 0.07, aimMul: 0.7, bloom: 0.012, bloomMax: 0.03, move: 0.008, air: 0.012, vk: 0.05,
      steps: { open: 0.22, eject: 0.5, shell1: 1.0, shell2: 1.45, close: 1.78 } },
    rail: { name: 'Rail', full: 'Rail Lance', color: 0x9fefff, casing: 'cell', kick: 1.3, pierce: true, ads: { time: 0.26, zoom: 0.28, scope: true },
      spread: 0.006, aimMul: 0, bloom: 0.02, bloomMax: 0.03, move: 0.022, air: 0.035, vk: 0.045,
      steps: { magOut: 0.48, magIn: 1.45, rack: 2.05 } },
    launcher: { name: 'Wrecker', full: 'Wrecker Launcher', color: 0xff5a36, casing: null, kick: 1.45, rocket: true, ads: { time: 0.28, zoom: 0.8 },
      spread: 0.004, aimMul: 0, bloom: 0.02, bloomMax: 0.03, move: 0.012, air: 0.018, vk: 0.06,
      steps: { open: 0.36, rocket: 1.35, close: 1.98 } }
  };
  /* The Twin Rivets: every one is SS.bal('weapons.pistol.akimbo.<name>'). wave: the unlock. mag, rate (tap and hold times), spread (hip),
     bloom (per shot and its cap), move (moving and air spread), reload (time), aim (spread kept while aiming): factors on the Rivet.
     zoom: of the aim. magOut .. rack: the reload's steps in the Rivet's seconds, before the reload factor. */
  const AK_DEF = { wave: 11, level: 0, dmg: 1, pen: 0, mag: 2, rate: 0.72, spread: 1.6, bloom: 1.3, move: 1.3, zoom: 0.88, aim: 0.6, reload: 1.75,
    magOut: 0.22, magIn: 0.66, magIn2: 1.02, rack: 1.22 };
  const AK_STEPS = ['magOut', 'magIn', 'magIn2', 'rack'];
  const AK = {};
  const STEP_SOUND = { magIn2: 'mag_in', magOut: 'mag_out', magIn: 'mag_in', open: 'break_open', eject: 'shell_eject', shell1: 'shell_in', shell2: 'shell_in', rocket: 'rocket_load', close: 'break_close' };

  const WEAPONS = G.WEAPONS = ['pistol', 'smg', 'shotgun', 'rail', 'launcher'].map((id) => {
    const f = FEEL[id];
    return { id, name: f.name, full: f.full, auto: !!f.auto, pierce: !!f.pierce, rocket: !!f.rocket, color: f.color, kick: f.kick, casing: f.casing, ads: f.ads, spread: f.spread };
  });

  const ws = G.ws = { akimbo: false, side: 0, index: 0, level: [0, 0, 0, 0, 0], mag: [0, 0, 0, 0, 0], ammo: { rounds: 0, shells: 0, cells: 0, rockets: 0 }, reload: null };

  ws.tune = [0, 0, 0, 0, 0];                     /* kits beyond Mk V */

  /* write the numbers of weapon i at its current level into its table row, so the HUD and the viewmodel see what is true now */
  function apply(i) {
    const w = WEAPONS[i], id = w.id, L = ws.level[i], b = SS.balance.weapons[id], lv = SS.balance.levels, f = FEEL[id];
    const tuned = 1 - (ws.tune[i] ? ws.tune[i] * bal('tune.step', 0.04) : 0);
    const dm = lv.dmg[L], rm = lv.reload[L] * tuned, ammo = b.ammo ? SS.balance.ammo[b.ammo] : null;
    w.unlock = b.unlock; w.rate = b.rate; w.hold = b.hold || (w.auto ? b.rate : Math.max(b.rate, bal('weapons.' + id + '.hold', id === 'shotgun' ? 0.55 : b.rate)));
    w.dmg = b.dmg * dm; w.pellets = b.pellets; w.falloff = b.falloff || [999, 999, 1];
    w.splash = b.splash ? [b.splash[0], b.splash[1] * dm] : null;
    w.charge = b.charge || 0;
    w.mag = lv.mag[id] ? lv.mag[id][L] : b.mag;
    w.pen = Math.max(b.pen || 0, lv.pen[id] ? lv.pen[id][L] : 0);
    w.ammo = b.ammo; w.start = ammo ? ammo.start : 0; w.max = ammo ? Math.round(ammo.max * (lv.reserve ? lv.reserve[L] : 1)) : 0; w.gain = ammo ? ammo.gain : 0;
    const k = b.reload.durEmpty / FEEL_EMPTY[id];
    const r = w.reload = { dur: b.reload.dur * rm, durEmpty: b.reload.durEmpty * rm };
    for (const s in f.steps) r[s] = f.steps[s] * k * rm;
    if (tuned < 1) { w.rate *= tuned; w.hold *= tuned; }
    /* the row as the single gun has it; the pair rewrites it */
    w.full = f.full; w.ads = f.ads; w.spread = f.spread; w.akimbo = false;
    if (i !== 0) return;
    for (const n in AK_DEF) AK[n] = bal('weapons.pistol.akimbo.' + n, AK_DEF[n]);
    if (!ws.akimbo) return;
    w.akimbo = true; w.full = 'Twin Rivets';
    w.ads = { time: f.ads.time, zoom: AK.zoom, sights: false };
    w.spread = f.spread * AK.spread;
    w.mag = Math.round(w.mag * AK.mag);
    w.dmg *= AK.dmg; w.pen = Math.max(w.pen, AK.pen);
    w.rate *= AK.rate; w.hold *= AK.rate;
    r.dur *= AK.reload; r.durEmpty *= AK.reload;
    for (const n of AK_STEPS) r[n] = AK[n] * k * rm * AK.reload;
  }
  const FEEL_EMPTY = { pistol: 1.6, smg: 2.15, shotgun: 2.3, rail: 2.7, launcher: 2.4 };   // the step times above were laid out for these

  const HOLD_FULL = 1.5;                          /* railHold only: seconds a full charge waits for the trigger to be let go */

  /* ---------- recoil: [up, right] in degrees of view per shot of a burst, aimed; past the end of a row, its tail repeats ----------
     rest: seconds after a shot before the view starts to come back down (longer than the held repeat of a semi-auto, so that a held
     trigger climbs the same whatever the gun's recovery does between shots). */
  const steps = (up, right) => up.map((u, i) => [u, right[i]]);
  const run = (n, v) => new Array(n).fill(v);
  const PATTERN = {
    /* a sharp first kick, then small steps up and drifting right: 5.5 degrees up and 0.6 right over twelve */
    pistol: { rest: 0.32, tail: 1, kick: steps([0.85, 0.6, 0.52, 0.46, 0.42, 0.4, 0.4, 0.38, 0.38, 0.36, 0.36, 0.36, ...run(6, 0.08)],
      [0, 0.03, 0.05, 0.06, 0.07, 0.07, 0.07, 0.06, 0.06, 0.05, 0.05, 0.05, ...run(6, 0.02)]) },
    /* eight steep, then shallow; the muzzle walks left, turns at shot 13, walks right, turns at shot 25 (1.2 degrees across) */
    smg: { rest: 0.13, tail: 6, kick: steps([0.36, 0.44, 0.46, 0.46, 0.44, 0.42, 0.4, 0.38, ...run(22, 0.12), ...run(12, 0.03)],
      [0, -0.02, -0.04, -0.05, -0.05, -0.06, -0.06, -0.07, ...run(5, -0.07), ...run(12, 0.1), ...run(12, -0.09), ...run(5, 0.1)]) },
    /* one big kick that settles */
    shotgun: { rest: 0.16, tail: 2, kick: [[1.9, 0.3], [2.0, -0.3]] },
    rail: { rest: 0.2, tail: 1, kick: [[2.0, 0.25]] },
    launcher: { rest: 0.75, tail: 1, kick: [[2.1, 0.3]] },
    /* the pair: 'right' is the size of the rock, towards the gun that fired */
    pair: { rest: 0.24, tail: 1, kick: steps([0.7, ...run(23, 0.44), ...run(12, 0.09)], run(36, 0.13)) }
  };
  const BURST_GAP = 0.35;                         /* seconds without a shot and the pattern starts again */
  const RAD = Math.PI / 180;
  /* share of the air and movement spread an aimed gun keeps with no footing; SETTLE: seconds to get the footing back */
  const LOOSE_KEEP = { pistol: 0.62, smg: 0.62, shotgun: 0.75, rail: 0.25, launcher: 0.62 };
  const SETTLE = 0.12;
  const SCOPE_DOWN = 0.12, SCOPE_UP = 0.2;        /* seconds for the glass to leave the eye for a reload, and to come back */
  /* back to the gun just put away, within QUICK_BACK seconds: it is still half in the hand, so it comes up sooner (swap rate, hold-off) */
  const QUICK_BACK = 1, QUICK_RATE = 8, QUICK_COOL = 0.14, QUICK_COOL_PAIR = 0.24;

  /* ---------- live state ---------- */
  let rockets = [], rocketId = 0;
  const BOMBS = [];                               /* the cluster rocket's: a fixed pool, no model (they burst within half a second) */
  for (let i = 0; i < 15; i++) BOMBS.push({ on: false, t: 0, x: 0, y: 0, z: 0, dmg: 0, rad: 0, pen: 0 });
  const ROCKET_SPEED = 38;
  const mz = { x: 0, y: 0, z: 0 }, aimPt = { x: 0, y: 0, z: 0 };
  const S = {};                                   // private timers
  function resetTimers() {
    Object.assign(S, { pressBuf: 0, reloadBuf: 0, rep: 0, emptyT: 0, dryT: 0, meleeCd: 0, meleeBuf: 0, mk: 0, mkv: 0, bloom: 0, vk: 0, pendP: 0, pendY: 0, recP: 0, recY: 0, adsOn: false, wasSprint: false, shotI: 0, loose: 0, rest: 0.2, rl: null, charging: false, commit: false, vented: false, clock: 0, leftI: -1, leftT: -9, over: 0, lower: 0, akDone: false, duel: false, main: -1, kingRaw: 0, modAt: -1, say: null, sayT: 0 });
    punch.on = false; punch.bot = punch.prop = punch.foe = null;
  }
  WP.reset = function () {
    const paired = ws.akimbo;
    ws.akimbo = false; ws.side = 0;
    ws.level = [0, 0, 0, 0, 0];
    ws.tune = [0, 0, 0, 0, 0];
    for (let i = 0; i < WEAPONS.length; i++) { apply(i); ws.mag[i] = WEAPONS[i].mag; }
    Object.assign(ws.ammo, { rounds: 0, shells: 0, cells: 0, rockets: 0 });
    Object.assign(ws, { index: 0, cool: 0.3, swap: 0, quickDraw: false, noSprint: false, kick: 0, reload: null, ads: 0, scoped: 0, bloom: 0, shotSeq: 0, sinceShot: 9, loose: 0, slideLocked: false, sprintOut: 0, charge: 0, barrel: 0, melee: 0, meleeHit: null, inspect: 0 });
    resetTimers(); V.zoom = 1; V.kick = 0;
    WP.clear();
    if (paired) SS.emit('akimbo', false);
  };
  WP.clear = function () { for (const r of rockets) { r.on = false; r.m.visible = false; } for (const b of BOMBS) b.on = false; };
  /* weapons are not ticked once the player is down, so nothing may be left mid-air: no scope, no zoom, no punch */
  SS.on('die', () => {
    ws.ads = 0; ws.scoped = 0; V.zoom = 1; punch.on = false; ws.charge = 0; ws.noSprint = false; S.charging = S.commit = false;
    if (inDuel()) { cancelReload(); ws.melee = 0; ws.swap = 0; S.pressBuf = S.reloadBuf = S.meleeBuf = 0; }     /* the next life starts clean */
  });

  /* ---------- the duel: the other player as a target ---------- */
  const inDuel = () => !!(SS.duel && SS.duel.active);
  const FOE = 2;                                  /* addHit's "what is it" for the opponent: false = robot, true = prop */
  const FOE_R = 0.42;
  const foeMid = (m) => m.y + (m.sliding ? 0.55 : 1.1);
  const foeThere = (m) => inDuel() && m.alive !== false && !!SS.net && SS.net.mates.indexOf(m) >= 0;
  let fm = null, ft = 0, fc = false;              /* the opponent the last ray met */
  const pickFoe = (m, t, crit) => { if (m.alive !== false && (!fm || t < ft)) { fm = m; ft = t; fc = !!crit; } };
  function rayFoe(x, y, z, dx, dy, dz, maxT) {
    fm = null;
    if (inDuel() && SS.mates && SS.mates.rayEach) SS.mates.rayEach(x, y, z, dx, dy, dz, maxT, pickFoe);
    return fm;
  }
  /* one hit on the opponent: the impact of a robot (sparks, no mark left behind), then duel.js decides what it was worth */
  function foeHit(m, dmg, crit, id, x, y, z, nx, ny, nz, color, big) {
    if (F.impact && color !== null) F.impact(x, y, z, nx, ny, nz, color, big, 'robot');
    if (SS.duel.hitFoe) sayDmg(x, y, z, SS.duel.hitFoe(m, dmg, crit, id, x, y, z), !!crit, false, false);
  }

  const reserve = (w) => (w.ammo ? ws.ammo[w.ammo] : Infinity);
  const open = (w) => G.wave >= w.unlock || inDuel();                       /* a duel has all five from the start */
  const usable = (i) => open(WEAPONS[i]) && (ws.mag[i] > 0 || reserve(WEAPONS[i]) > 0);

  /* ---------- what was struck ---------- */
  const PROP_STUFF = { barrel: 'metal', jammer: 'metal', pad: 'metal', holdpad: 'metal', crate: 'wood' };
  const propStuff = (o) => (o.data && o.data.material) || PROP_STUFF[o.kind] || 'metal';
  /* the yard at x, y, z with normal n: corrugated steel, but for the ground and the low poured blocks */
  function yardStuff(x, y, z, nx, ny, nz) {
    const ix = x - nx * 0.05, iy = y - ny * 0.05, iz = z - nz * 0.05;
    const told = W.materialAt && W.materialAt(ix, iy, iz);
    if (told) return told;
    if (ny > 0.5 && y < 0.3) return 'concrete';                      /* the ground */
    const h = W.heightAt ? W.heightAt(ix, iz) : 0;
    if (h > 0.3 && h < 2) return 'concrete';                         /* a 1.2 m block: it is drawn as concrete */
    return y > 0.3 || h > 0.3 ? 'metal' : 'concrete';
  }
  /* how high off the floor a robot's middle is (flyers carry it in y) */
  const midY = (b) => (b.fly ? b.y : (b.y || 0) + b.def.mid);

  /* ---------- reload ---------- */
  function startReload() {
    const i = ws.index, w = WEAPONS[i];
    if (S.rl || ws.mag[i] >= w.mag || reserve(w) <= 0) return false;
    const empty = ws.mag[i] <= 0, dur = empty ? w.reload.durEmpty : w.reload.dur, steps = [];
    for (const n of w.akimbo ? AK_STEPS : Object.keys(FEEL[w.id].steps)) if (empty || n !== 'rack') steps.push([n, w.reload[n]]);
    S.rl = { w, i, steps, next: 0, loaded: 0 };
    S.shotI = 0;
    ws.reload = { t: 0, dur, empty, stage: '' };
    ws.inspect = 0; ws.charge = 0; S.charging = S.commit = false; S.emptyT = 0;
    SS.emit('reload', w, { dur, empty });
    return true;
  }
  function cancelReload() {
    if (!S.rl) return;
    const w = S.rl.w;
    S.rl = null; ws.reload = null; S.emptyT = 0;
    SS.emit('reloadCancel', w);
  }
  function load(i, n) {
    const w = WEAPONS[i], take = Math.max(0, Math.min(n, w.mag - ws.mag[i], reserve(w)));
    ws.mag[i] += take;
    if (w.ammo) ws.ammo[w.ammo] -= take;
  }
  function doStep(name) {
    const rl = S.rl, w = rl.w;
    ws.reload.stage = name;
    if (name === 'magIn' && w.akimbo) { load(rl.i, Math.ceil((w.mag - ws.mag[rl.i]) / 2)); rl.loaded = 1; }     /* the right gun's half */
    else if (name === 'magIn' || name === 'magIn2' || name === 'rocket') { load(rl.i, w.mag); rl.loaded = 1; }
    else if (name === 'shell1' || name === 'shell2') { load(rl.i, 1); rl.loaded++; ws.barrel = 0; }
    const sound = name !== 'rack' ? STEP_SOUND[name] : w.id === 'pistol' ? 'slide_release' : 'bolt_rack';
    A.play(sound);                                /* the pair's left and right are sfx/guns.js's work: no pan from here */
    SS.emit('reloadStep', w, name);
  }
  function updateReload(dt) {
    const rl = S.rl;
    if (!rl) return;
    const r = ws.reload;
    r.t += dt;
    while (S.rl === rl && rl.next < rl.steps.length && r.t + 1e-6 >= rl.steps[rl.next][1]) doStep(rl.steps[rl.next++][0]);
    if (S.rl === rl && r.t + 1e-6 >= r.dur) {
      if (rl.w.id === 'shotgun') ws.barrel = 0;
      if (rl.w.akimbo) ws.side = 0;                 /* a fresh pair starts with the right gun */
      S.rl = null; ws.reload = null;
      SS.emit('reloadDone', rl.w);
    }
  }

  /* ---------- what the guns learn on the way ---------- */
  const MOD = WP.mods = { drill: 0, burn: 0, skip: 0, arc: 0, cluster: 0 };
  /* once per wave: what is known by now, and the news of the wave that has just begun */
  function syncMods(duel) {
    const wave = duel ? 0 : G.wave;
    if (S.modAt === wave) return;
    S.modAt = wave;
    for (const id in MOD) MOD[id] = 0;
    const list = SS.balance.mods || [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m.wave > wave) continue;
      MOD[m.id] = Math.max(MOD[m.id], m.n);
      if (m.wave === wave) { S.say = m.say; S.sayT = bal('mod.sayAfter', 3); }       /* after the wave's own banner */
    }
  }
  function news(dt) {
    if (!S.say || (S.sayT -= dt) > 0) return;
    SS.hud.toast(S.say, 5); A.play('upgrade');
    SS.vm.muzzleWorld(mz, 0); F.sparks(mz.x, mz.y, mz.z, 12, 0xffd27a, 2.5, 0.4);
    S.say = null;
  }

  /* ---------- hits: everything one trigger pull touches is added up, then dealt once per target ---------- */
  const hits = [];                              // pooled { o, prop, dmg, crit, x, y, z }
  let nh = 0;
  function addHit(o, prop, dmg, crit, x, y, z) {
    for (let i = 0; i < nh; i++) { const h = hits[i]; if (h.o === o && h.crit === crit) { h.dmg += dmg; return; } }
    const h = hits[nh] || (hits[nh] = {});
    nh++; h.o = o; h.prop = prop; h.dmg = dmg; h.crit = crit; h.x = x; h.y = y; h.z = z;
  }
  /* what a hit was worth, for the damage numbers: one reused record, then the event */
  const lastDmg = ws.lastDmg = { x: 0, y: 0, z: 0, amount: 0, crit: false, armored: false, dead: false };
  function sayDmg(x, y, z, amount, crit, armored, dead) {
    if (!(amount > 0)) return;
    lastDmg.x = x; lastDmg.y = y; lastDmg.z = z; lastDmg.amount = amount; lastDmg.crit = crit; lastDmg.armored = armored; lastDmg.dead = dead;
    SS.emit('dmg', x, y, z, amount, crit, armored, dead);
  }
  function report(b, dead, crit, armored, x, y, z, dx, dy, dz, amount) {
    if (crit && armored) {                        /* the weak point through plate: heard and seen as the weak point, with the plate under it */
      A.play('crit', 0.8); A.play('armor_tink', 0.45);
      if (F.weak) F.weak(x, y, z, -dx, -dy, -dz); else if (F.tink) F.tink(x, y, z, -dx, -dy, -dz);
    } else if (armored) { A.play('armor_tink'); if (F.tink) F.tink(x, y, z, -dx, -dy, -dz); }
    else { A.play(crit ? 'crit' : 'hit'); if (crit && F.weak) F.weak(x, y, z, -dx, -dy, -dz); }
    SS.hud.hitmark(dead, crit, armored);
    SS.emit('hit', b, dead, crit, armored);
    sayDmg(x, y, z, amount, crit, armored, dead);
  }
  /* color: a bullet or beam (a clean hit on a robot also answers as one; an armoured one only rings, see report) */
  function dealHits(pen, dx, dy, dz, color, big) {
    let bot = false;
    for (let i = 0; i < nh; i++) {
      const h = hits[i];
      if (!h.o) continue;
      if (h.prop === FOE) {                           /* body share first, head share last: the marker left up is the gold one */
        const m = h.o;
        bot = true;
        for (let k = 0; k < 2; k++) for (let j = i; j < nh; j++) {
          const q = hits[j];
          if (q.o !== m || q.crit !== (k === 1)) continue;
          q.o = null;
          foeHit(m, q.dmg, q.crit, shotW.id, q.x, q.y, q.z, -dx, -dy, -dz, color, big);
        }
        continue;
      }
      if (h.prop) { SS.props.damage(h.o, h.dmg, h.x, h.y, h.z); h.o = null; continue; }
      const b = h.o;
      let dead = false, crit = false, armored = true, any = false, raw = 0;
      const hp0 = b.hp;
      for (let j = i; j < nh; j++) {                /* the weak-point and body shares of one robot, weak point first */
        const q = hits[j];
        if (q.o !== b) continue;
        q.o = null;
        if (b.dead) continue;
        any = true; raw += q.dmg;
        if (B.damage(b, q.dmg, q.x, q.y, q.z, q.crit, pen)) dead = true;
        if (q.crit) crit = true;
        if (!b.lastArmored) armored = false;
      }
      if (any) {
        bot = true;
        if (!armored && F.impact) F.impact(h.x, h.y, h.z, -dx, -dy, -dz, color, big, 'robot');
        report(b, dead, crit, armored, h.x, h.y, h.z, dx, dy, dz, hp0 - b.hp);
        if (MOD.burn && !dead && shotW.id === 'shotgun') ignite(b, raw);
        if (b.type === 'boss') shakeLoose(b, raw);
      }
    }
    nh = 0;
    return bot;
  }

  /* ---------- fire shells: a share of what the pull did burns off over a few seconds; a second pull refreshes it, it does not add up ---------- */
  const BURN_EVERY = 0.3;
  let burning = false;
  function ignite(b, raw) {
    const all = raw * bal('mod.burn.share', 0.5);
    if (!(b.burn > all)) { b.burn = all; b.burnR = all / bal('mod.burn.secs', 3); }
    b.burnT = BURN_EVERY; burning = true;
    F.sparks(b.x, midY(b), b.z, 10, 0xff8a2a, 4, 0.5, -2);
  }
  function updateBurn(dt) {
    if (!burning) return;
    burning = false;
    for (let i = B.list.length - 1; i >= 0; i--) {
      const b = B.list[i];
      if (!b || b.dead || !(b.burn > 0)) continue;
      burning = true;
      if ((b.burnT -= dt) > 0) continue;
      b.burnT += BURN_EVERY;
      const y = midY(b), amt = Math.min(b.burn, b.burnR * BURN_EVERY), hp0 = b.hp;
      b.burn -= amt; if (b.burn < 0.01) b.burn = 0;
      const dead = B.damage(b, amt, b.x, y, b.z, false, WEAPONS[2].pen);
      F.puff(b.x + (Math.random() - 0.5) * b.r, y + 0.25, b.z + (Math.random() - 0.5) * b.r, 0xff7a20, 0.7, 1.7, 0.34);        /* flames up the front of it */
      F.sparks(b.x, y + 0.2, b.z, 7, 0xffa040, 2.6, 0.6, -4);
      if (F.smoke) F.smoke(b.x, y + 0.5, b.z, 0.3, 0.6);
      if (dead) { A.play('hit'); SS.hud.hitmark(true, false, false); SS.emit('hit', b, true, false, false); }
      sayDmg(b.x, y, b.z, hp0 - b.hp, false, false, dead);
    }
  }

  /* ---------- ammunition for the gun the player leans on ---------- */
  const isGuest = () => !!(SS.net && SS.net.active && !SS.net.isHost);
  /* the ammo gun fired last, and whether it is running dry: magazine and reserve below dryShare of its full reserve */
  function mainDry() {
    const w = WEAPONS[S.main];
    return !!w && !!w.ammo && ws.mag[S.main] + ws.ammo[w.ammo] < w.max * bal('drops.dryShare', 0.3);
  }
  /* stage.js sends 'kill' and then rolls the drop with drops.ammoChance */
  SS.on('kill', () => {
    const D = SS.balance.drops;
    D.ammoChance = mainDry() ? bal('drops.ammoDry', 0.65) : bal('drops.ammoBase', 0.3);
  });
  /* the King takes a wave's worth of rounds and drops nothing until he is scrap: with the gun dry, hits on him shake a box loose */
  const spot = { x: 0, z: 0 };
  function shakeLoose(b, raw) {
    if (inDuel() || isGuest() || !mainDry()) return;
    if ((S.kingRaw += raw) < bal('drops.kingEvery', 700)) return;
    const PK = SS.pickups, w = WEAPONS[S.main];
    if (!PK || !PK.KINDS[w.ammo]) return;
    S.kingRaw = 0;
    const dx = p.x - b.x, dz = p.z - b.z, d = Math.hypot(dx, dz) || 1, k = Math.min(1, (b.r + 2.5) / d);
    spot.x = b.x + dx * k; spot.z = b.z + dz * k;
    W.resolveCircle(spot, 0.8, 0);
    if (W.heightAt(spot.x, spot.z) > 0) { spot.x = p.x; spot.z = p.z; }
    PK.spawn(w.ammo, spot.x, spot.z);
    F.sparks(b.x, midY(b), b.z, 14, w.color, 7, 0.5);
  }

  let nb = null, nt = 0, nc = false, pr = null, pt = 0;
  const pickBot = (b, t, crit) => { if (!nb || t < nt) { nb = b; nt = t; nc = crit; } };
  const pickProp = (o, t) => { if (o.state !== 'dead' && (!pr || t < pt)) { pr = o; pt = t; } };
  /* nearest robot, prop or opponent along a ray; leaves the winner in nb, pr or fm */
  function nearest(x, y, z, dx, dy, dz, maxT) {
    nb = null; pr = null;
    B.rayEach(x, y, z, dx, dy, dz, maxT, pickBot);
    if (SS.props && SS.props.rayEach) SS.props.rayEach(x, y, z, dx, dy, dz, maxT, pickProp);
    if (nb && pr) { if (pt < nt) nb = null; else pr = null; }
    if (rayFoe(x, y, z, dx, dy, dz, maxT)) {
      if ((nb && nt <= ft) || (pr && pt <= ft)) fm = null; else nb = pr = null;
    }
    return fm ? ft : nb ? nt : pr ? pt : maxT;
  }

  const fall = (w, d) => { const f = w.falloff; return d <= f[0] ? 1 : d >= f[1] ? f[2] : 1 - (1 - f[2]) * (d - f[0]) / (f[1] - f[0]); };
  let shotDmg = 0, shotW = null, sdx = 0, sdy = 0, sdz = 0;
  const pierceBot = (b, t, crit) => addHit(b, false, shotDmg * fall(shotW, t), crit, eye.x + sdx * t, eye.y + sdy * t, eye.z + sdz * t);
  const pierceProp = (o, t) => { if (o.state !== 'dead') addHit(o, true, shotDmg * fall(shotW, t), false, eye.x + sdx * t, eye.y + sdy * t, eye.z + sdz * t); };
  const pierceFoe = (m, t, crit) => addHit(m, FOE, shotDmg * fall(shotW, t), crit, eye.x + sdx * t, eye.y + sdy * t, eye.z + sdz * t);

  /* the robots along a drill round, nearest first (pooled) */
  const ROW = [{ b: null, t: 0, c: false }, { b: null, t: 0, c: false }, { b: null, t: 0, c: false }, { b: null, t: 0, c: false }];
  let rowN = 0, rowMax = 0;
  const pickRow = (b, t, crit) => {
    let i = rowN < rowMax ? rowN++ : rowMax - 1;
    if (i === rowMax - 1 && ROW[i].b && ROW[i].t <= t) return;
    while (i > 0 && ROW[i - 1].t > t) { ROW[i].b = ROW[i - 1].b; ROW[i].t = ROW[i - 1].t; ROW[i].c = ROW[i - 1].c; i--; }
    ROW[i].b = b; ROW[i].t = t; ROW[i].c = crit;
  };
  /* on to the nearest robot in sight that this pull has not touched, n times: skip rounds and the arc bolt */
  const touched = (b) => { for (let i = 0; i < nh; i++) if (hits[i].o === b) return true; return false; };
  function jumpOn(x, y, z, n, range, dmg, keep, color, width) {
    while (n-- > 0) {
      let best = null, bd = range;
      for (let i = 0; i < B.list.length; i++) {
        const b = B.list[i];
        if (b.dead || b.spawnT > 0.5 || touched(b)) continue;
        const d = Math.hypot(b.x - x, midY(b) - y, b.z - z) - b.r;
        if (d < bd && W.los(x, y, z, b.x, midY(b), b.z)) { bd = d; best = b; }
      }
      if (!best) return;
      dmg *= keep;
      const my = midY(best), ex = x - best.x, ey = y - my, ez = z - best.z, l = Math.hypot(ex, ey, ez) || 1, s = Math.min(1, best.r * 0.7 / l);
      const hx = best.x + ex * s, hy = my + ey * s, hz = best.z + ez * s;
      addHit(best, false, dmg, false, hx, hy, hz);
      F.tracer(x, y, z, hx, hy, hz, color, width, 0.14);
      F.sparks(x, y, z, 4, color, 6, 0.25);
      x = hx; y = hy; z = hz;
    }
  }

  function hitscan(dx, dy, dz, w, dmg) {
    const wall = W.raycast(eye.x, eye.y, eye.z, dx, dy, dz, 150);
    const wallT = wall ? wall.t : 150;
    /* W.hit is reused by the sight checks of a jump: the surface is read now */
    const wnx = wall && wall.nx !== undefined ? wall.nx : -dx, wny = wall && wall.ny !== undefined ? wall.ny : -dy, wnz = wall && wall.nz !== undefined ? wall.nz : -dz;
    let endT = wallT, stopped = false;
    shotDmg = dmg; shotW = w; sdx = dx; sdy = dy; sdz = dz;
    const drill = MOD.drill && w.id === 'smg';
    if (w.pierce) {
      B.rayEach(eye.x, eye.y, eye.z, dx, dy, dz, wallT, pierceBot);
      if (SS.props && SS.props.rayEach) SS.props.rayEach(eye.x, eye.y, eye.z, dx, dy, dz, wallT, pierceProp);
      if (rayFoe(eye.x, eye.y, eye.z, dx, dy, dz, wallT)) pierceFoe(fm, ft, fc);       /* once, however often the ray met him */
      if (MOD.arc) {                                /* from the nearest robot on the beam */
        let a = null;
        for (let i = 0; i < nh; i++) { const h = hits[i]; if (!h.prop && (!a || (h.x - eye.x) * dx + (h.y - eye.y) * dy + (h.z - eye.z) * dz < (a.x - eye.x) * dx + (a.y - eye.y) * dy + (a.z - eye.z) * dz)) a = h; }
        if (a) arcFrom(a, dmg);
      }
    } else if (drill) {
      const t = nearest(eye.x, eye.y, eye.z, dx, dy, dz, wallT);
      if (nb) {                                     /* through him and into the next; a prop or a wall stops it */
        pr = null;
        if (SS.props && SS.props.rayEach) SS.props.rayEach(eye.x, eye.y, eye.z, dx, dy, dz, wallT, pickProp);
        const lim = pr ? pt : wallT;
        rowN = 0; rowMax = Math.min(ROW.length, MOD.drill + 1);
        for (let i = 0; i < ROW.length; i++) ROW[i].b = null;
        B.rayEach(eye.x, eye.y, eye.z, dx, dy, dz, lim, pickRow);
        const keep = bal('mod.drill.keep', 0.75);
        for (let i = 0; i < rowN; i++) { pierceBot(ROW[i].b, ROW[i].t, ROW[i].c); shotDmg *= keep; }
        if (rowN >= rowMax) { endT = ROW[rowN - 1].t; stopped = true; } else if (pr) { pierceProp(pr, pt); endT = pt; stopped = true; }
      } else if (pr) { pierceProp(pr, t); endT = t; stopped = true; }
    } else {
      const t = nearest(eye.x, eye.y, eye.z, dx, dy, dz, wallT);
      if (nb) { pierceBot(nb, t, nc); endT = t; stopped = true; } else if (pr) { pierceProp(pr, t); endT = t; stopped = true; }
      else if (fm) { pierceFoe(fm, t, fc); endT = t; stopped = true; }
    }
    const x = eye.x + dx * endT, y = eye.y + dy * endT, z = eye.z + dz * endT;
    if (w.pierce) { F.tracer(mz.x, mz.y, mz.z, x, y, z, 0x39e6ff, 0.2, 0.32); F.tracer(mz.x, mz.y, mz.z, x, y, z, 0xffffff, 0.07, 0.2); }
    else F.tracer(mz.x, mz.y, mz.z, x, y, z, drill ? 0xffa040 : w.color, w.pellets > 1 ? 0.03 : drill ? 0.07 : 0.05, 0.075);
    if (MOD.skip && w.akimbo && !pr && (nb || (wall && !stopped))) {       /* off a robot or off the wall it met */
      jumpOn(x + (nb ? -dx : wnx) * 0.08, y + (nb ? -dy : wny) * 0.08, z + (nb ? -dz : wnz) * 0.08, MOD.skip, bal('mod.skip.range', 9), dmg, bal('mod.skip.keep', 0.5), 0xffe08a, 0.05);
    }
    if (wall && !stopped) {
      if (F.impact) F.impact(x, y, z, wnx, wny, wnz, w.color, w.pierce, yardStuff(x, y, z, wnx, wny, wnz));
    }
  }

  function arcFrom(h, dmg) { jumpOn(h.x, h.y, h.z, MOD.arc, bal('mod.arc.range', 9), dmg, bal('mod.arc.keep', 0.4), 0x39e6ff, 0.12); }

  /* ---------- rockets ---------- */
  /* the thing in flight is the round that was seen sitting in the launcher: the model's own 'rocket' part, a flame behind it */
  function rocketMesh() {
    const g = new THREE.Group(), K = SS.kit, m = K && K.defs && K.defs.launcher ? K.build('launcher') : null, part = m && m.parts.rocket;
    let tail = 0.35;
    if (part) {
      const n = part.node;
      n.position.set(0, 0, 0); n.rotation.set(0, Math.PI, 0); n.scale.setScalar(2);     /* lookAt turns +Z forward; the model's nose is -Z */
      n.position.z = -0.16; tail = 0.42;
      g.add(n);
    } else {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.55, 14), new THREE.MeshLambertMaterial({ color: 0x6a7444 }));
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.2, 14), new THREE.MeshLambertMaterial({ color: 0xff7a3d }));
      body.rotation.x = nose.rotation.x = Math.PI / 2; nose.position.z = 0.37; g.add(body, nose);
    }
    for (const [size, back, color] of [[0.55, 0, 0xfff0c0], [1.25, 0.18, 0xff7a3d]]) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: W.tex.glow, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
      s.scale.setScalar(size); s.position.z = -(tail + back); g.add(s);
    }
    return g;
  }
  function fireRocket(dx, dy, dz, w, mult) {
    let r = null;
    for (const q of rockets) if (!q.on) { r = q; break; }
    if (!r) {
      r = { on: false, m: rocketMesh() };
      W.scene.add(r.m); rockets.push(r);
    }
    /* starts at the eye so it flies where the crosshair points; the model is drawn easing out from the muzzle */
    r.on = true; r.x = eye.x; r.y = eye.y; r.z = eye.z; r.dx = dx; r.dy = dy; r.dz = dz; r.ox = mz.x - eye.x; r.oy = mz.y - eye.y; r.oz = mz.z - eye.z;
    r.life = 4; r.age = 0; r.dmg = w.dmg * mult; r.splash = w.splash[1] * mult; r.rad = w.splash[0]; r.pen = w.pen; r.tr = 0;
    r.m.position.set(mz.x, mz.y, mz.z); r.m.lookAt(mz.x + dx, mz.y + dy, mz.z + dz); r.m.visible = true;
    r.net = 0;
    if (inDuel()) {                               /* the other page draws a copy: its start now, its end from endRocket */
      r.net = ++rocketId;
      if (SS.duel.rocket) SS.duel.rocket(r.net, r.x, r.y, r.z, dx * ROCKET_SPEED, dy * ROCKET_SPEED, dz * ROCKET_SPEED);
    }
  }
  function endRocket(r, x, y, z) {
    r.on = false; r.m.visible = false;
    if (r.net && inDuel() && SS.duel.boom) SS.duel.boom(r.net, x, y, z);
    r.net = 0;
  }
  /* The blast against the opponent. Cover counts: the burst has to see their chest or their head. */
  let blastR = null, bx = 0, by0 = 0, bz = 0, blastHit = false, blastDirect = null;
  const sees = (m, h) => !W.los || W.los(bx, by0, bz, m.x, m.y + h, m.z);
  const splashFoe = (m, dist) => {
    const r = blastR, d = Math.max(0, dist);
    if (m === blastDirect || m.alive === false || d >= r.rad) return;
    if (!sees(m, m.sliding ? 0.55 : 1.1) && !sees(m, m.sliding ? 0.95 : 1.62)) return;
    blastHit = true;
    foeHit(m, r.splash * (1 - (d / r.rad) * 0.75), false, 'launcher', m.x, foeMid(m), m.z, 0, 1, 0, null, false);
  };
  function splashBots(x, y, z, rad, splash, pen, skip, dx, dy, dz) {
    let any = false;
    for (let i = B.list.length - 1; i >= 0; i--) {
      const b = B.list[i];
      if (!b || b === skip || b.dead || b.spawnT > 0.5) continue;
      const by = midY(b), d = Math.max(0, Math.hypot(b.x - x, by - y, b.z - z) - b.r);
      if (d < rad) { const hp0 = b.hp, dead = B.damage(b, splash * (1 - (d / rad) * 0.75), b.x, by, b.z, false, pen); any = true; report(b, dead, false, !!b.lastArmored, b.x, by, b.z, dx, dy, dz, hp0 - b.hp); }
    }
    return any;
  }
  /* the cluster rocket: bombs thrown out in a ring, bursting one after the other. They do not hurt the player */
  function scatterBombs(r, x, y, z) {
    const a0 = Math.random() * 6.28, n = MOD.cluster, far = bal('mod.cluster.spread', 2.6);
    let k = 0;
    for (const b of BOMBS) {
      if (b.on) continue;
      const a = a0 + k * 6.283 / n;
      b.on = true; b.t = 0.22 + 0.13 * k; b.x = x + Math.cos(a) * far; b.y = y; b.z = z + Math.sin(a) * far;
      b.dmg = r.splash * bal('mod.cluster.share', 0.4); b.rad = bal('mod.cluster.radius', 3.2); b.pen = r.pen;
      F.tracer(x, y, z, b.x, b.y, b.z, 0xffb347, 0.08, 0.2);
      if (++k >= n) break;
    }
  }
  function updateBombs(dt) {
    for (let i = 0; i < BOMBS.length; i++) {
      const b = BOMBS[i];
      if (!b.on || (b.t -= dt) > 0) continue;
      b.on = false;
      F.explosion(b.x, b.y, b.z, 0.8, 0xff7a3d); A.play('explode', 0.5);
      splashBots(b.x, b.y, b.z, b.rad, b.dmg, b.pen, null, 0, 1, 0);
    }
  }
  function explodeRocket(r, x, y, z, direct, crit, prop, foe) {
    endRocket(r, x, y, z);
    F.explosion(x, y, z, 1.7, 0xff7a3d); A.play('explode'); PL.shake(0.3);
    let any = false;
    if (direct && !direct.dead) { const hp0 = direct.hp, dead = B.damage(direct, r.dmg, x, y, z, crit, r.pen); any = true; report(direct, dead, crit, !!direct.lastArmored, x, y, z, r.dx, r.dy, r.dz, hp0 - direct.hp); }
    if (prop) SS.props.damage(prop, r.dmg, x, y, z);
    if (splashBots(x, y, z, r.rad, r.splash, r.pen, direct, r.dx, r.dy, r.dz)) any = true;
    if (MOD.cluster) scatterBombs(r, x, y, z);
    if (SS.props && SS.props.blast) SS.props.blast(x, y, z, r.rad, r.splash);
    if (inDuel()) {
      blastHit = false; blastR = r; blastDirect = foe;
      if (foe) { blastHit = true; foeHit(foe, r.dmg, crit, 'launcher', x, y, z, -r.dx, -r.dy, -r.dz, 0xff7a3d, true); }
      bx = x - r.dx * 0.15; by0 = y - r.dy * 0.15; bz = z - r.dz * 0.15;           /* off the face it burst on */
      if (SS.mates && SS.mates.sphereEach) SS.mates.sphereEach(x, y, z, r.rad, splashFoe);
      if (blastHit) any = true;
      blastR = blastDirect = null;
    }
    if (any) G.hits++;
    const pd = Math.hypot(p.x - x, p.y + 1 - y, p.z - z);
    if (pd < 4) PL.hurt(14 * (1 - pd / 4) / G.D.dmg, x, z);
  }
  function updateRockets(dt) {
    for (const r of rockets) {
      if (!r.on) continue;
      const step = ROCKET_SPEED * dt;
      const wall = W.raycast(r.x, r.y, r.z, r.dx, r.dy, r.dz, step);
      const lim = wall ? wall.t : step;
      const t = nearest(r.x, r.y, r.z, r.dx, r.dy, r.dz, lim);
      r.life -= dt; r.age += dt;
      if (nb || pr || fm || wall || r.life <= 0) {
        const hy = r.y + r.dy * t, floor = wall && wall.ny > 0.5 && !nb && !pr && !fm;     /* a floor or a roof: burst just above it, the same on both */
        explodeRocket(r, r.x + r.dx * t, floor ? hy + 0.15 : Math.max(0.15, hy), r.z + r.dz * t, nb, fm ? fc : nc, pr, fm);
        continue;
      }
      r.x += r.dx * step; r.y += r.dy * step; r.z += r.dz * step;
      if (Math.abs(r.x) > 200 || Math.abs(r.z) > 200 || r.y > 80) { endRocket(r, r.x, r.y, r.z); continue; }
      const e = Math.max(0, 1 - r.age * 6);
      r.m.position.set(r.x + r.ox * e, r.y + r.oy * e, r.z + r.oz * e);
      if ((r.tr -= dt) <= 0) {                                        /* exhaust: embers and a trail of smoke behind the tail */
        r.tr += 0.03;
        if (r.tr < 0) r.tr = 0;
        const x = r.m.position.x - r.dx * 0.6, y = r.m.position.y - r.dy * 0.6, z = r.m.position.z - r.dz * 0.6;
        F.sparks(x, y, z, 1, 0xffa040, 1.2, 0.3, 0);
        if (F.smoke && r.age > 0.08) F.smoke(x, y, z, 0.22, 0.55);        /* not in the player's face as it leaves */
      }
    }
  }

  /* ---------- firing ---------- */
  function fire(w, helper) {
    const i = ws.index;
    let ax = fwd.x, ay = fwd.y, az = fwd.z;
    if (helper) {                                 /* bend the shot onto the robot the aim helper found */
      const lx = aimPt.x - eye.x, ly = aimPt.y - eye.y, lz = aimPt.z - eye.z, l = Math.hypot(lx, ly, lz) || 1;
      ax = lx / l; ay = ly / l; az = lz / l;
    }
    const pair = !!w.akimbo, hand = pair ? ws.side : 0;
    SS.vm.muzzleWorld(mz, hand);
    const f = FEEL[w.id], bk = pair ? AK.bloom : 1, aim = 1 - ws.ads * (1 - (pair ? AK.aim : f.aimMul)), spread = w.spread * aim + ws.bloom, od = p.od > 0 ? 2 : 1;
    nh = 0;
    if (ws.sinceShot > BURST_GAP) S.shotI = 0;
    /* planted, aimed and still: the first bullet of a burst goes where the sight is */
    const exact = !pair && w.pellets === 1 && S.shotI === 0 && ws.ads >= 1 - 1e-6 && S.loose <= 0 && p.grounded && p.speed < 1;
    for (let k = 0; k < w.pellets; k++) {
      let sx, sy;
      if (w.pellets > 1) {                        /* a shotgun pattern that always fills its circle: one centre pellet, a ring of eight */
        const a = (k - 1) * 0.785 + Math.random() * 0.6, rad = (k ? 0.45 + Math.random() * 0.55 : Math.random() * 0.2) * spread;
        sx = Math.cos(a) * rad; sy = Math.sin(a) * rad;
      } else { const s = exact ? 0 : spread; sx = (Math.random() + Math.random() - 1) * s; sy = (Math.random() + Math.random() - 1) * s; }
      let dx = ax + rgt.x * sx + upv.x * sy, dy = ay + upv.y * sy, dz = az + rgt.z * sx + upv.z * sy;
      const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      if (w.rocket) fireRocket(dx, dy, dz, w, od);
      else hitscan(dx, dy, dz, w, w.dmg * od);
    }
    G.shots++;
    if (w.ammo) S.main = i;
    if (dealHits(w.pen, ax, ay, az, w.color, w.pierce)) G.hits++;
    ws.mag[i]--;
    ws.shotSeq++; ws.sinceShot = 0; ws.inspect = 0;
    ws.kick = Math.min(1.6, ws.kick + w.kick);
    S.bloom = Math.min(f.bloomMax * bk, S.bloom + f.bloom * bk);
    /* the pattern's next step: the table is for the aimed gun; the hip kicks more, a scope (which magnifies it) less */
    const pat = PATTERN[pair ? 'pair' : w.id], len = pat.kick.length, at = S.shotI < len ? S.shotI : len - pat.tail + ((S.shotI - len) % pat.tail);
    const step = pat.kick[at], steady = (1 - ws.ads * 0.3 - ws.scoped * 0.2) / 0.7, jit = RAD * steady * (0.95 + Math.random() * 0.1);
    S.shotI++; S.rest = pat.rest;
    /* the pair rocks the view towards the gun that fired; yaw grows to the left */
    S.pendP += step[0] * jit; S.pendY -= step[1] * (pair && hand ? -1 : 1) * jit; S.vk += f.vk * steady * 0.7;
    F.flash(mz.x, mz.y, mz.z, w.color, 1.5, 0.07);
    A.play('fire_' + w.id);                       /* sfx/guns.js places it by info.side on the event below */
    if (pair) ws.side = 1 - hand;
    if (w.kick >= 1) PL.shake(w.id === 'shotgun' ? 0.16 : 0.13);
    const barrel = w.id === 'shotgun' ? ws.barrel : 0;
    if (w.id === 'shotgun') ws.barrel = 1 - ws.barrel;
    ws.slideLocked = ws.mag[i] <= 0;
    SS.emit('fire', w, i, { ads: ws.ads > 0.5, pellets: w.pellets, barrel, last: ws.mag[i] <= 0, side: hand, akimbo: pair });
  }

  /* ---------- melee: a short lunge and a gauntlet punch ---------- */
  const CONTACT = 0.1;                             /* seconds from the press to the fist landing */
  const punch = { on: false, t: 0, pull: 0, done: 0, ux: 0, uz: 0, kind: null, bot: null, prop: null, foe: null, crit: false, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
  const hitOut = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, kind: null };      /* what G.ws.meleeHit points at */
  let wantBot = null, wantT = -1;
  const sameBot = (b, t) => { if (b === wantBot) wantT = t; };

  function setPoint(o, x, y, z, nx, ny, nz) { o.x = x; o.y = y; o.z = z; o.nx = nx; o.ny = ny; o.nz = nz; }
  function publish() {
    setPoint(hitOut, punch.x, punch.y, punch.z, punch.nx, punch.ny, punch.nz);
    hitOut.kind = punch.kind; ws.meleeHit = hitOut;
  }
  /* a point dist metres short of x, y, z as seen from the eye, facing the player */
  function facePoint(o, x, y, z, short) {
    const ex = p.x, ey = V.eye.y, ez = p.z, dx = x - ex, dy = y - ey, dz = z - ez, d = Math.hypot(dx, dy, dz) || 1, t = Math.max(0.25, d - short);
    setPoint(o, ex + dx / d * t, ey + dy / d * t, ez + dz / d * t, -dx / d, -dy / d, -dz / d);
  }
  /* where the fist meets robot b: its own hit spheres, on the line from the eye to its middle */
  function botContact(o, b) {
    const ex = p.x, ey = V.eye.y, ez = p.z, dx = b.x - ex, dy = midY(b) - ey, dz = b.z - ez, d = Math.hypot(dx, dy, dz) || 1;
    wantBot = b; wantT = -1;
    B.rayEach(ex, ey, ez, dx / d, dy / d, dz / d, d + 0.5, sameBot);
    facePoint(o, b.x, midY(b), b.z, wantT >= 0 ? d - wantT : b.r);
    wantBot = null;
  }

  function foeContact(o, m) {
    const ex = p.x, ey = V.eye.y, ez = p.z, dx = m.x - ex, dy = foeMid(m) - ey, dz = m.z - ez, d = Math.hypot(dx, dy, dz) || 1;
    rayFoe(ex, ey, ez, dx / d, dy / d, dz / d, d + 0.5);
    facePoint(o, m.x, foeMid(m), m.z, fm === m ? d - ft : FOE_R);
  }
  /* the opponent within the fist's reach: under the crosshair, else in the same cone a robot gets */
  function findFoe(o, reach, wallT) {
    if (!inDuel()) return false;
    let best = rayFoe(p.x, V.eye.y, p.z, fwd.x, fwd.y, fwd.z, Math.min(reach, wallT));
    const crit = !!best && fc;
    if (best && SS.props && SS.props.rayEach) {       /* a crate in front of him takes the blow */
      pr = null; SS.props.rayEach(p.x, V.eye.y, p.z, fwd.x, fwd.y, fwd.z, ft, pickProp);
      if (pr) return false;
    }
    if (!best && SS.net) {
      const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
      for (const m of SS.net.mates) {
        if (m.alive === false) continue;
        const dx = m.x - p.x, dz = m.z - p.z, h = Math.hypot(dx, dz), gap = h - FOE_R, my = foeMid(m);
        if (gap > reach || Math.abs(my - (p.y + 1.1)) > 2.1) continue;
        if ((h > 0.01 ? (dx * fx + dz * fz) / h : 1) < (gap < 0.7 ? 0.2 : 0.7)) continue;
        if (gap > 0.7 && Math.abs(Math.atan2(my - V.eye.y, h) - p.pitch) > 1) continue;
        if (W.los(p.x, V.eye.y, p.z, m.x, my, m.z)) best = m;
      }
    }
    if (!best) return false;
    o.kind = 'robot'; o.foe = best; o.crit = crit;       /* the view and the effects treat him as a robot */
    foeContact(o, best);
    return true;
  }

  /* What the fist would reach right now, into o: a robot first (generous cone), else a prop, else the surface under the crosshair. */
  function findMelee(o) {
    const botReach = bal('melee.botReach', 3.2), propReach = bal('melee.propReach', 2.4), wallReach = bal('melee.wallReach', 2.2);
    const ex = p.x, ey = V.eye.y, ez = p.z, fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    o.bot = o.prop = o.foe = null; o.crit = false;
    const wall = W.raycast(ex, ey, ez, fwd.x, fwd.y, fwd.z, botReach + 0.5);
    let wallT = Infinity, wx = 0, wy = 0, wz = 0, wnx = 0, wny = 0, wnz = 0;
    if (wall) { wallT = wall.t; wx = wall.x; wy = wall.y; wz = wall.z; wnx = wall.nx; wny = wall.ny; wnz = wall.nz; }     /* W.hit is reused */

    if (findFoe(o, botReach, wallT)) return o.kind;
    nb = null;
    B.rayEach(ex, ey, ez, fwd.x, fwd.y, fwd.z, Math.min(botReach, wallT), pickBot);      /* right under the crosshair */
    let best = nb, crit = !!nb && nc;
    if (!best) {
      let score = 1e9;
      for (const b of B.list) {
        if (b.dead || b.spawnT > 0.5) continue;
        const dx = b.x - p.x, dz = b.z - p.z, h = Math.hypot(dx, dz), gap = h - b.r, by = midY(b);
        if (gap > botReach || Math.abs(by - (p.y + 1.1)) > 1.7 + b.r) continue;
        const dot = h > 0.01 ? (dx * fx + dz * fz) / h : 1;
        if (dot < (gap < 0.7 ? 0.2 : 0.7)) continue;                                     /* about 45 degrees; wider when touching */
        if (gap > 0.7 && Math.abs(Math.atan2(by - ey, h) - p.pitch) > 1) continue;
        const sc = Math.max(0, gap) + (1 - dot) * 4;
        if (sc < score && W.los(ex, ey, ez, b.x, by, b.z)) { score = sc; best = b; }
      }
    }
    if (best) { o.kind = 'robot'; o.bot = best; o.crit = crit; botContact(o, best); return o.kind; }

    const P = SS.props;
    if (P) {
      pr = null;
      if (P.rayEach) P.rayEach(ex, ey, ez, fwd.x, fwd.y, fwd.z, Math.min(propReach, wallT), pickProp);
      let q = pr, short = 0;
      if (q) setPoint(o, ex + fwd.x * pt, ey + fwd.y * pt, ez + fwd.z * pt, -fwd.x, -fwd.y, -fwd.z);
      else {
        let near = propReach;
        for (const c of P.list || []) {
          if (c.state === 'dead') continue;
          const dx = c.x - p.x, dz = c.z - p.z, h = Math.hypot(dx, dz), gap = h - (c.r || 0.5);
          if (gap < near && Math.abs(c.y - p.y) < 2.2 && (dx * fx + dz * fz) / (h || 1) > 0.7 && W.los(ex, ey, ez, c.x, c.y + 0.6, c.z)) { near = gap; q = c; short = c.r || 0.5; }
        }
        if (q) facePoint(o, q.x, q.y + 0.6, q.z, short);
      }
      if (q) { o.kind = 'prop'; o.prop = q; return o.kind; }
    }

    if (wallT <= wallReach) { o.kind = 'wall'; setPoint(o, wx, wy, wz, wnx, wny, wnz); return o.kind; }
    o.kind = null;                                 /* open air: the fist goes to full stretch along the view */
    setPoint(o, ex + fwd.x * wallReach, ey + fwd.y * wallReach, ez + fwd.z * wallReach, -fwd.x, -fwd.y, -fwd.z);
    return null;
  }

  /* the camera's jolt is a spring pushed by an impulse, so it never jumps; peak = the pitch in radians it reaches */
  const KICK_W = 22;
  const meleeKick = (peak) => { S.mkv += peak * shakeK() * KICK_W * Math.E; };     /* (PL.shake is scaled where the camera is placed) */

  /* the punch: the duel's numbers, or against robots balance.melee.run */
  const fist = (k) => { const m = SS.balance.melee, r = m.run; return !inDuel() && r && r[k] !== undefined ? r[k] : m[k]; };
  function melee() {
    S.meleeCd = fist('cd'); S.meleeBuf = 0; ws.melee = 1; ws.inspect = 0; ws.charge = 0; S.charging = S.commit = false;
    cancelReload();
    A.play('melee_swing');
    findMelee(punch);
    punch.on = true; punch.t = 0; punch.done = 0; punch.pull = 0;
    if (punch.kind === 'robot' && !p.grappling && !p.mantling) {       /* the lunge: close the gap, never more than a long step */
      const b = punch.foe || punch.bot, dx = b.x - p.x, dz = b.z - p.z, h = Math.hypot(dx, dz) || 1;
      punch.ux = dx / h; punch.uz = dz / h;
      const carried = Math.max(0, p.vx * punch.ux + p.vz * punch.uz) * CONTACT;
      punch.pull = clamp(h - ((punch.foe ? FOE_R : b.r) + p.r + 0.45) - carried, 0, bal('melee.pull', 1.8));
    }
    publish();
    meleeKick(0.01);                               /* the shoulder goes into the swing */
  }

  function updateMelee(dt) {
    if (!punch.on) return;
    punch.t += dt;
    const u = Math.min(1, punch.t / CONTACT);
    if (punch.pull > 0 && !p.grappling && !p.mantling) {
      const e = u * u * (3 - 2 * u), d = punch.pull * (e - punch.done);
      punch.done = e;
      p.x += punch.ux * d; p.z += punch.uz * d;
      W.resolveCircle(p, p.r, p.y + (p.grounded ? 0.6 : 0.3));
    }
    if (punch.foe) { if (foeThere(punch.foe)) foeContact(punch, punch.foe); }
    else if (punch.kind === 'robot' && !punch.bot.dead) botContact(punch, punch.bot);      /* follow a moving target */
    if (punch.t + 1e-6 >= CONTACT) contact(); else publish();
  }

  function contact() {
    const m = SS.balance.melee, dmg = fist('dmg') * (p.od > 0 ? 2 : 1);
    punch.on = false;
    const lost = punch.foe ? !foeThere(punch.foe) || Math.hypot(punch.foe.x - p.x, punch.foe.z - p.z) - FOE_R > bal('melee.botReach', 3.2) + 0.8
      : punch.kind === 'robot' ? punch.bot.dead || Math.hypot(punch.bot.x - p.x, punch.bot.z - p.z) - punch.bot.r > bal('melee.botReach', 3.2) + 0.8
      : punch.kind === 'prop' ? punch.prop.state === 'dead' : true;
    if (lost) findMelee(punch);                    /* walls and empty air are judged where the fist is now */
    else if (punch.foe) foeContact(punch, punch.foe);
    else if (punch.kind === 'robot') botContact(punch, punch.bot);
    publish();
    const kind = punch.kind, x = punch.x, y = punch.y, z = punch.z, nx = punch.nx, ny = punch.ny, nz = punch.nz;
    const info = { x, y, z, nx, ny, nz, kind, bot: punch.bot, prop: punch.prop, dead: false, whip: !!WEAPONS[ws.index].akimbo };
    const foe = info.foe = punch.foe;
    punch.bot = punch.prop = punch.foe = null;
    /* read before the damage: the blow may destroy the prop */
    const stuff = !kind ? null : kind === 'robot' ? 'robot' : kind === 'prop' ? propStuff(info.prop) : yardStuff(x, y, z, nx, ny, nz);
    info.material = stuff;
    if (foe) foeHit(foe, dmg, punch.crit, 'melee', x, y, z, nx, ny, nz, null, false);      /* F.meleeHit below draws it */
    else if (kind === 'robot') {
      const b = info.bot, dx = b.x - p.x, dz = b.z - p.z, l = Math.hypot(dx, dz) || 1;
      /* knock it back: small ones fly, the big ones rock, the boss does not care */
      const knock = b.type === 'boss' ? 0 : b.type === 'bruiser' || b.r >= 0.9 ? 4 : 14;
      if (knock) { b.vx = dx / l * knock; b.vz = dz / l * knock; }
      const hp0 = b.hp;
      info.dead = B.damage(b, dmg, x, y, z, punch.crit, m.pen);
      if (!info.dead && B.stagger) B.stagger(b, 0.35, dx / l, dz / l);
      report(b, info.dead, punch.crit, !!b.lastArmored, x, y, z, fwd.x, fwd.y, fwd.z, hp0 - b.hp);
    } else if (kind === 'prop') info.dead = !!SS.props.damage(info.prop, dmg, x, y, z);
    if (kind) {
      const snd = stuff === 'robot' || stuff === 'metal' ? 'melee_hit_metal' : stuff === 'wood' ? 'melee_hit_prop' : 'melee_hit_wall';
      A.play(A.has && !A.has(snd) ? 'melee_hit' : snd);
      if (F.meleeHit) F.meleeHit(x, y, z, nx, ny, nz, kind, stuff);
      else if (kind === 'robot') { if (F.sparks) F.sparks(x, y, z, 12, 0xffc060, 8, 0.35); }
      else if (F.impact) F.impact(x, y, z, nx, ny, nz, 0xd8c4a0, false, stuff);
      meleeKick(kind === 'robot' ? -0.035 : -0.03);
      PL.shake(info.dead ? 0.3 : kind === 'robot' ? 0.24 : 0.2);
    }
    SS.emit('melee', !!kind, info);
  }

  /* ---------- the Twin Rivets ---------- */
  /* Makes weapon 0 the pair, or one gun again. Never a pair unless the view can draw one (SS.vm.akimbo). True when it changed. */
  WP.setAkimbo = function (on) {
    on = !!on;
    if (on === ws.akimbo || (on && (!(SS.vm && SS.vm.akimbo) || inDuel()))) return false;
    if (ws.index === 0) cancelReload();
    ws.akimbo = on; ws.side = 0; apply(0);
    const w = WEAPONS[0], held = ws.index === 0;
    ws.mag[0] = on && !S.akDone ? w.mag : Math.min(ws.mag[0], w.mag);       /* full the first time in a run, only then */
    if (on) S.akDone = true;
    if (held) {                                                             /* the draw */
      ws.swap = 1; ws.quickDraw = false; ws.cool = Math.max(ws.cool, 0.4); ws.inspect = 0; ws.slideLocked = ws.mag[0] <= 0;
      S.pressBuf = 0; S.bloom = 0; S.rep = 0; S.emptyT = 0;
    }
    if (on) A.play('akimbo_unlock');
    SS.emit('akimbo', on);
    return true;
  };
  /* the run has reached the wave: once in a run, and the pair comes straight into the hands */
  function unlockAkimbo() {
    const was = ws.level[0];
    ws.level[0] = Math.max(was, Math.min(SS.balance.levels.dmg.length - 1, bal('weapons.pistol.akimbo.level', 0)));     /* it comes tuned, never a relic of wave 1 */
    if (!WP.setAkimbo(true)) { ws.level[0] = was; return; }
    if (ws.index !== 0) { WP.switchTo(0); ws.cool = Math.max(ws.cool, 0.4); }
  }

  /* the first tick of a duel: Mk I and one Rivet. Magazines and reserves stay as duel.js set them. */
  function enterDuel() {
    WP.setAkimbo(false);
    for (let i = 0; i < WEAPONS.length; i++) if (ws.level[i] || ws.tune[i]) { ws.level[i] = 0; ws.tune[i] = 0; apply(i); ws.mag[i] = Math.min(ws.mag[i], WEAPONS[i].mag); }
    WP.clear();
  }

  /* ---------- one tick ---------- */
  WP.update = function (dt) {
    const duel = inDuel();
    if (duel !== S.duel) { S.duel = duel; if (duel) enterDuel(); }
    /* the trigger and the fist are shut while I am down, in the countdown and after the match */
    const shut = duel && (p.alive === false || SS.duel.state === 'countdown' || SS.duel.state === 'over');
    syncMods(duel);
    updateRockets(dt); updateBombs(dt); updateBurn(dt);
    if (S.say) news(dt);
    if (!duel && !S.akDone && G.wave >= AK.wave && SS.vm && SS.vm.akimbo) unlockAkimbo();
    if (I.select >= 0) WP.switchTo(I.select, true);
    if (I.next) WP.cycle(I.next);
    const i = ws.index, w = WEAPONS[i], f = FEEL[w.id], pad = I.isTouch || I.padActive;

    const before = ws.cool, repBefore = S.rep;
    ws.cool -= dt; S.rep -= dt; ws.sinceShot += dt;
    S.meleeCd -= dt; S.pressBuf -= dt; S.reloadBuf -= dt;
    ws.kick = Math.max(0, ws.kick - dt * 7);
    S.clock += dt;
    ws.swap = Math.max(0, ws.swap - dt * (ws.quickDraw ? QUICK_RATE : 5));
    ws.melee = Math.max(0, ws.melee - dt / 0.4);
    if (ws.inspect > 0) { ws.inspect += dt * SS.bal('inspectRate', 0.78); if (ws.inspect > 3) ws.inspect = 0; }

    if (I.firePressed) S.pressBuf = Math.max(0.13, ws.sprintOut + 0.07);      /* a tap out of a sprint must outlast the sprint-out */
    if (I.reload) S.reloadBuf = 0.2;
    if (I.firePressed && w.charge && ws.swap > 0) S.pressBuf = Math.max(S.pressBuf, ws.cool + 0.03);      /* and a tap during the Rail's draw */

    updateMelee(dt);
    if (I.melee) S.meleeBuf = 0.15; else S.meleeBuf -= dt;           /* a press just before the cooldown ends still counts */
    if (shut) { S.meleeBuf = 0; S.pressBuf = 0; S.commit = false; }
    if (S.meleeBuf > 0 && S.meleeCd <= 1e-6) melee();

    /* sprinting cancels a reload (only when the sprint starts, and not on a pushed-to-the-end stick) */
    const running = p.sprinting;                    /* as player.js set it this tick */
    const sprintStart = running && !S.wasSprint;
    S.wasSprint = running;
    if (sprintStart && !pad && !I.ads && S.rl && !S.rl.loaded) cancelReload();

    /* something in the sights? */
    const wall = W.raycast(eye.x, eye.y, eye.z, fwd.x, fwd.y, fwd.z, 150);
    nb = null;
    B.rayEach(eye.x, eye.y, eye.z, fwd.x, fwd.y, fwd.z, wall ? wall.t : 150, pickBot);
    const direct = !!nb || !!rayFoe(eye.x, eye.y, eye.z, fwd.x, fwd.y, fwd.z, wall ? wall.t : 150);
    let onTarget = direct, helper = false;
    if (pad && B.nearestToAim(eye.x, eye.y, eye.z, fwd.x, fwd.y, fwd.z, Math.cos((I.isTouch ? 0.087 : 0.055) * V.zoom), 70, aimPt)) { onTarget = true; helper = !direct; }
    SS.hud.hot(onTarget);
    const auto = SS.settings.autofire === 'always' || (SS.settings.autofire === 'touch' && I.isTouch);
    const held = !shut && (I.fire || (auto && onTarget));
    const wants = held || S.pressBuf > 0 || S.commit;

    /* sprint-out: the gun is lowered while sprinting and takes a moment to come up */
    if (running && !wants && !I.ads) ws.sprintOut = 0.14; else ws.sprintOut = Math.max(0, ws.sprintOut - dt);
    /* firing or aiming ends the sprint at once, however it was asked for (held key, latched stick click, full stick, always-run):
       the sprint state and pose go with the trigger; the 0.14 s to the first shot is the same for all of them, as before */
    ws.noSprint = !shut && !!(wants || I.ads || ws.sinceShot < 0.3);
    if (ws.noSprint) p.sprinting = false;

    if (ws.inspect > 0 && (wants || I.ads || I.reload || I.jump || I.slide || I.grapple || sprintStart || ws.melee > 0)) ws.inspect = 0;
    if (I.inspect && !wants && !I.ads && !S.rl && ws.melee <= 0 && ws.swap <= 0) { ws.inspect = 1e-4; A.play('inspect'); SS.emit('inspect', w); }

    /* reload */
    if (S.rl && w.id === 'shotgun' && I.firePressed && S.rl.loaded >= 1 && ws.mag[i] > 0) {
      cancelReload(); A.play('break_close'); ws.cool = Math.max(ws.cool, 0.18); S.pressBuf = 0.3;
    }
    /* the reload key lets a charge go: nothing is fired, and the trigger must be pressed again for the next one */
    if (S.vented && (I.firePressed || !held)) S.vented = false;
    if (I.reload && (S.charging || S.commit)) {
      S.charging = S.commit = false; ws.charge = 0; S.vented = true; S.pressBuf = 0; A.play('rail_vent');
    }
    updateReload(dt);
    if (S.reloadBuf > 0 && ws.swap <= 0 && ws.melee <= 0 && startReload()) S.reloadBuf = 0;
    if (ws.mag[i] <= 0 && !S.rl && ws.swap <= 0 && ws.melee <= 0) {
      if (reserve(w) > 0) { if (autoReload() && (S.emptyT += dt) >= 0.28) startReload(); }
      else if ((S.dryT += dt) >= 0.55) { S.dryT = 0; SS.hud.toast(w.full + ' is out of ammo'); WP.switchTo(0); return; }
    } else { S.emptyT = 0; S.dryT = 0; }

    /* aim down sights: holding aim always wins (over sprint, reloading, charging, firing). The new gun after a swap starts
       coming up to the eye as soon as it is in the hands, and a punch gives the aim back once the fist is on its way home. */
    const inHand = ws.swap <= 0.5;
    const adsOn = !!I.ads && inHand && ws.melee <= 0.3;
    if (adsOn !== S.adsOn) { S.adsOn = adsOn; A.play(adsOn ? 'ads_in' : 'ads_out'); SS.emit('ads', adsOn); }
    ws.ads = clamp(ws.ads + (adsOn ? dt : -dt) / (inHand ? w.ads.time : 0.09), 0, 1);
    if (adsOn && ws.ads > 1 - 1e-6) ws.ads = 1;
    /* a telescopic sight comes away from the eye while its gun is reloaded, so the hands can be seen working */
    const reloading = !!(w.ads.scope && S.rl);
    if (reloading && S.lower === 0 && ws.scoped > 0.5) A.play('scope_out');
    const was = S.lower;
    S.lower = clamp(S.lower + (reloading ? dt / SCOPE_DOWN : -dt / SCOPE_UP), 0, 1);
    if (adsOn && w.ads.scope && !reloading && was >= 0.5 && S.lower < 0.5) A.play('scope_in');
    const eyeOn = w.ads.scope ? 1 - S.lower * S.lower * (3 - 2 * S.lower) : 1;
    /* the zoom follows the sights; the speed limit only matters when the gun changes, so the view never snaps */
    const zoomTo = 1 + (w.ads.zoom - 1) * ws.ads * ws.ads * (3 - 2 * ws.ads) * eyeOn;
    V.zoom += clamp(zoomTo - V.zoom, -8 * dt, 8 * dt);
    let glass = w.ads.scope && inHand ? clamp((ws.ads - 0.8) * 5, 0, 1) * eyeOn : 0;        /* the last fifth of the aim-in */
    if (glass > 1 - 1e-6) glass = 1;
    ws.scoped = glass >= ws.scoped ? glass : Math.max(glass, ws.scoped - 12 * dt);

    /* trigger */
    const free = !shut && !S.rl && ws.swap <= 0.3 && ws.melee < 0.5 && ws.sprintOut <= 0;
    const od = p.od > 0 ? 0.6 : 1;
    if (ws.mag[i] <= 0) {
      ws.charge = 0; S.charging = S.commit = false;
      if (I.firePressed && ws.swap <= 0.3 && !S.rl) {
        A.play('dry'); SS.emit('dry', w); S.pressBuf = 0;
        if (reserve(w) <= 0) WP.switchTo(0); else if (autoReload()) startReload();       /* one click a press */
      }
    } else if (w.charge) {
      const ready = free && ws.cool <= 0.15, full = 1 - 1e-6;
      if (S.pressBuf > 0 && ready) { S.commit = true; S.pressBuf = 0; }      /* this shot now goes, held or not */
      if (ready && ((held && !S.vented) || S.commit || (S.charging && ws.charge >= full))) {
        if (!S.charging) { S.charging = true; S.over = 0; A.play('rail_charge'); }
        ws.charge = Math.min(1, ws.charge + dt / (w.charge * od));
        /* full: it goes, held or not. With the railHold option a trigger still held keeps it waiting */
        if (ws.charge >= full && ws.cool <= 1e-6 && (opt('railHold', false) !== true || !I.fire || (S.over += dt) > HOLD_FULL)) {
          fire(w, helper); ws.cool = w.rate * od; ws.charge = 0; S.charging = S.commit = false; S.pressBuf = 0;
        }
      } else {
        if (S.charging) { S.charging = S.commit = false; if (ws.charge > 0.25) A.play('rail_vent'); }
        ws.charge = Math.max(0, ws.charge - dt * 4);
      }
    } else if (free && ws.cool <= 1e-6) {
      const tap = !w.auto && S.pressBuf > 0, rep = !w.auto && held && S.rep <= 1e-6;
      if (w.auto ? wants : tap || rep) {
        /* carry the part of the tick left over, so the fire rate is the same at every frame rate */
        const carry = before > 0 ? Math.min(0, ws.cool) : 0, repCarry = !tap && repBefore > 0 ? Math.min(0, S.rep) : 0;
        fire(w, helper);
        ws.cool = carry + w.rate * od; S.rep = repCarry + w.hold * od; S.pressBuf = 0;
      }
    }
    ws.slideLocked = ws.mag[ws.index] <= 0;

    /* bloom: grows per shot, settles fast; moving and being in the air add to it */
    S.bloom = Math.max(0, S.bloom * Math.exp(-dt * 7) - dt * 0.006);
    const now = WEAPONS[ws.index];                  /* the gun may have changed this tick */
    const nf = FEEL[now.id], move = (Math.min(1.3, p.speed / 11) * nf.move + (p.grounded ? 0 : nf.air)) * (now.akimbo ? AK.move : 1);
    /* footing: 0 = planted (standing, walking, a slide), 1 = in the air or flat out. Lost at once, got back over SETTLE seconds */
    const off = !p.grounded ? 1 : p.sliding ? 0 : clamp((p.speed - 9) / 4, 0, 1);
    S.loose = ws.loose = off >= S.loose ? off : Math.max(off, S.loose - dt / SETTLE);
    const tight = (1 - ws.ads * (now.akimbo ? 1 - AK.aim : 0.75)) * (1 - ws.scoped);        /* planted: through the glass the shot goes where the dot is */
    const wide = 1 - ws.ads * (1 - (now.akimbo ? Math.max(AK.aim, LOOSE_KEEP.pistol) : LOOSE_KEEP[now.id]));
    ws.bloom = S.bloom * tight + move * (tight + (wide - tight) * S.loose);

    /* recoil: the punch lands over a few frames, then most of it comes back once the trigger rests */
    const inK = 1 - Math.exp(-dt * 35), dp = S.pendP * inK, dy = S.pendY * inK;
    S.pendP -= dp; S.pendY -= dy; S.recP += dp * 0.65; S.recY += dy * 0.65;
    p.pitch = clamp(p.pitch + dp, -1.5, 1.5); p.yaw += dy;
    if (I.lookY > 0) S.recP = Math.max(0, S.recP - I.lookY * 0.0023 * SS.settings.sens * V.zoom);   // the player pulled down by hand
    if (ws.sinceShot > S.rest) {
      const k = 1 - Math.exp(-dt * 8), bp = S.recP * k, by = S.recY * k;
      S.recP -= bp; S.recY -= by; p.pitch = clamp(p.pitch - bp, -1.5, 1.5); p.yaw -= by;
    }
    S.vk *= Math.exp(-dt * 13);
    const ke = Math.exp(-KICK_W * dt), kt = (S.mkv + KICK_W * S.mk) * dt;            /* critically damped, exact at any tick rate */
    S.mk = (S.mk + kt) * ke; S.mkv = (S.mkv - KICK_W * kt) * ke;
    V.kick = S.vk + S.mk;
  };

  /* ---------- switching, ammo, unlocks, levels ---------- */
  WP.switchTo = G.switchWeapon = function (i, tell) {
    const w = WEAPONS[i];
    if (!w || G.mode !== 'play') return;
    if (!open(w)) { if (tell) SS.hud.toast(w.full + ' unlocks at wave ' + w.unlock); return; }
    if (i === ws.index) return;
    if (!usable(i)) { if (tell) { SS.hud.toast(w.full + ' is empty'); A.play('dry'); } return; }
    const from = ws.index;
    cancelReload();                                 /* a swap is never held up by a reload: it ends it */
    const quick = i === S.leftI && S.clock - S.leftT < QUICK_BACK, pairUp = ws.akimbo && i === 0;
    S.leftI = from; S.leftT = S.clock;
    ws.index = i; ws.swap = 1; ws.quickDraw = quick;
    ws.cool = Math.max(ws.cool, quick ? (pairUp ? QUICK_COOL_PAIR : QUICK_COOL) : pairUp ? 0.4 : 0.22);
    ws.charge = 0; ws.inspect = 0;                  /* the sights and the zoom ease down in update: no snap */
    S.charging = S.commit = S.vented = false; S.bloom = 0; S.rep = 0; S.emptyT = 0; S.dryT = 0; S.pressBuf = 0; S.shotI = 0;
    ws.slideLocked = ws.mag[i] <= 0;
    A.play('swap'); SS.emit('swap', from, i);
  };
  WP.cycle = function (dir) {
    const n = WEAPONS.length;
    for (let k = 1; k < n; k++) {
      const i = (((ws.index + dir * k) % n) + n) % n;
      if (usable(i)) { WP.switchTo(i); return; }
    }
  };

  /* raise weapon i (default: the one in hand) by one level */
  WP.upgrade = function (i) {
    if (i === undefined) i = ws.index;
    if (inDuel() || !WEAPONS[i] || ws.level[i] >= SS.balance.levels.dmg.length - 1) return false;
    const old = WEAPONS[i].mag;
    ws.level[i]++; apply(i);
    ws.mag[i] = Math.min(WEAPONS[i].mag, ws.mag[i] + WEAPONS[i].mag - old);
    A.play('upgrade');
    SS.emit('upgrade', i, ws.level[i]);
    return true;
  };

  /* every gun is Mk V: the kit makes the gun in hand (or else the least tuned one) faster */
  function tuneAt() {
    const max = bal('tune.max', 6);
    if (ws.tune[ws.index] < max) return ws.index;
    let low = -1;
    for (let i = 0; i < WEAPONS.length; i++) if (ws.tune[i] < max && (low < 0 || ws.tune[i] < ws.tune[low])) low = i;
    return low;
  }
  function tuneUp() {
    const i = tuneAt();
    if (i < 0) return false;
    ws.tune[i]++; apply(i);
    A.play('upgrade');
    S.say = (WEAPONS[i].akimbo ? WEAPONS[i].full : WEAPONS[i].name) + ' tuned ' + ws.tune[i] + '/' + bal('tune.max', 6) + ': faster fire'; S.sayT = 1.2;
    return true;
  }
  /* 'Try this wave again' starts a new run at the saved wave: game.js hands the marks back, this the tunes (the clock has not run yet) */
  const kept = { wave: 0, tune: [0, 0, 0, 0, 0] };
  SS.on('wave', (n) => {
    if (inDuel()) return;
    if (n > 1 && S.clock === 0 && kept.wave === n) { ws.tune = kept.tune.slice(); for (let i = 0; i < WEAPONS.length; i++) apply(i); }
    if (n > 1 || S.clock > 0) { kept.wave = n; kept.tune = ws.tune.slice(); }
  });

  /* a pickup: a reserve name or 'kit'. true when it was used */
  WP.give = function (kind) {
    if (kind === 'kit') {
      if (inDuel()) return false;
      if (WP.upgrade(ws.index)) return true;
      let low = -1;
      WEAPONS.forEach((w, i) => { if (G.wave >= w.unlock && ws.level[i] < 4 && (low < 0 || ws.level[i] < ws.level[low])) low = i; });
      return low >= 0 ? WP.upgrade(low) : tuneUp();
    }
    const w = WEAPONS.find((x) => x.ammo === kind);
    if (!w || ws.ammo[kind] >= w.max) return false;
    ws.ammo[kind] = Math.min(w.max, ws.ammo[kind] + w.gain);
    return true;
  };
  /* would give(kind) take it? changes nothing */
  WP.wants = function (kind) {
    if (kind === 'kit') return !inDuel() && (WEAPONS.some((w, i) => (i === ws.index || G.wave >= w.unlock) && ws.level[i] < 4) || tuneAt() >= 0);
    const w = WEAPONS.find((x) => x.ammo === kind);
    return !!w && ws.ammo[kind] < w.max;
  };
  /* reserve kinds that an unlocked weapon could still use (for deciding what robots drop). The ammo gun fired last counts three times:
     what drops is mostly what the player is shooting with */
  WP.needs = function () {
    const K = SS.pickups && SS.pickups.KINDS;       // never ask for a drop the pickup module cannot make
    const out = WEAPONS.filter((w) => w.ammo && G.wave >= w.unlock && ws.ammo[w.ammo] < w.max && (!K || K[w.ammo])).map((w) => w.ammo);
    const m = WEAPONS[S.main];
    if (m && out.indexOf(m.ammo) >= 0) out.push(m.ammo, m.ammo);
    return out;
  };
  /* called when wave n starts: hands out a newly unlocked weapon and returns it, or null */
  WP.unlock = function (n) {
    let got = null;
    WEAPONS.forEach((w, i) => { if (w.unlock === n && n > 1) { if (w.ammo) ws.ammo[w.ammo] = Math.max(ws.ammo[w.ammo], w.start); ws.mag[i] = w.mag; got = w; } });
    return got;
  };

  WP.reset();
})();
