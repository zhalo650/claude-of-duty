'use strict';
/* Scrap Storm: the game container. Difficulty, what robots know about the player, and the order things update in. */
(function () {
  const SS = window.SS, W = SS.world, F = SS.fx, B = SS.bots, PK = SS.pickups, A = SS.audio, I = SS.input, G = SS.game, PL = SS.player, WP = SS.weapons;
  const p = G.p;
  let U, attractT = 0, deathA = 0;

  const DIFFS = G.DIFFS = {
    chill: { name: 'Chill', dmg: 0.5, speed: 0.86, budget: 0.8, rate: 0.8, shot: 0.85, regen: 3, lead: 0, heal: 20 },
    normal: { name: 'Normal', dmg: 1, speed: 1, budget: 1, rate: 1, shot: 1, regen: 0, lead: 0, heal: 10 },
    hard: { name: 'Meltdown', dmg: 1.45, speed: 1.12, budget: 1.3, rate: 1.25, shot: 1.15, regen: 0, lead: 0.6, heal: 5 }
  };
  /* the balance table wins wherever it has the number (contract 17.1): one set of difficulty rows for every module */
  if (SS.balance && SS.balance.diffs) for (const k in DIFFS) Object.assign(DIFFS[k], SS.balance.diffs[k]);
  G.D = DIFFS.normal;
  /* how far armour creeps back by itself, by difficulty: G.update holds it down while the hold pad is being held */
  const CREEP = {};
  for (const k in DIFFS) CREEP[k] = DIFFS[k].regenFloor;

  /* ---------- what the robots know about their target ---------- */
  const ctx = G.ctx = {
    tx: 0, ty: 0, tz: 0, tvx: 0, tvz: 0, low: false, attack: false, speedMul: 1, rateMul: 1, shotMul: 1, lead: 0, wave: 1,
    hurt: PL.hurt, shake: PL.shake,
    spawn(type, x, z) { B.spawn(type, x, z, { hpMul: SS.stage.hpMul() }); }
  };

  /* ---------- public ---------- */
  G.init = function () {
    U = SS.hud;
    SS.vm.init();
    SS.props.init(W.scene);
    SS.mates.init(W.scene);
    SS.net.init();
    G.resetAttract();
  };

  /* the world has two layouts: the yard (solo and the title) and the duel arena (world.js; guarded until it is there) */
  function layout(name) { if (W.setLayout && (W.layout || 'yard') !== name) W.setLayout(name); }

  G.resetAttract = function () {
    if (SS.duel && SS.duel.active && SS.duel.end) SS.duel.end('leave');       /* lead: also a practice walk of the arena ends here */
    SS.net.leave();
    SS.stage.lightsOn();
    layout('yard');
    SS.mates.clear();
    B.clear(); PK.clear(); F.clear(); WP.clear(); SS.props.clear(); SS.grapple.reset();
    W.setZone(0);
    W.resetFlow();
    [['scuttler', -10, -10], ['scuttler', 12, 6], ['scuttler', -6, 14], ['zapper', 8, -12], ['zapper', -14, 2], ['drone', 2, 8], ['bruiser', 12, 12]].forEach((s) => {
      const q = { x: s[1], z: s[2] };
      if (W.heightAt(q.x, q.z) > 0) { const f = W.randomFree(q.x, q.z, 0); q.x = f.x; q.z = f.z; }
      B.spawn(s[0], q.x, q.z, { instant: true });
    });
    ctx.attack = false; ctx.speedMul = 0.6; ctx.ty = 0; ctx.low = false;
  };

  /* ---------- "Try this wave again" (Chill and Normal, once per wave): how the run stood as the wave began ---------- */
  let waveStart = null;
  const tried = new Set();
  SS.on('wave', (n) => {
    const ws = G.ws;
    if (SS.net.mode === 'duel' || (SS.duel && SS.duel.active) || !ws) return;
    waveStart = { wave: n, diff: G.diff, score: G.score, kills: G.kills, shots: G.shots, hits: G.hits,
      plan: SS.stage.plan(), level: ws.level.slice(), mag: ws.mag.slice(), ammo: Object.assign({}, ws.ammo), index: ws.index };
  });
  /* ---------- the end of the run: wave stage.finalWave is beaten (stage.js calls this) ----------
     The ordinary results screen comes up in other words, and its first button plays on: endless waves from there. */
  G.won = false; G.endless = false;
  G.win = function () {
    if (G.mode !== 'play' || G.won || G.endless) return;
    G.won = true;
    /* the same door as a death, with the winner's sound in place of the loser's */
    const play = A.play;
    A.play = (name, vol) => (name === 'over' ? play('medal', 1) : play(name, vol));
    try { G.onGameOver(); } finally { A.play = play; }
    SS.emit('win', G.wave);
  };
  function playOn() {
    G.won = false; G.endless = true; G.mode = 'play'; ctx.attack = true;
    p.hp = 100; p.safeT = Math.max(p.safeT || 0, 3);
    U.banner('Endless', 'No finish line now. How far can you get?');
    return true;
  }
  /* main.js fills the results screen in and shows it; before it is painted the words are put right (a win, or how far it was) */
  function dressOver() {
    const el = (id) => document.getElementById(id), scr = el('screen-over');
    if (!scr || scr.hidden) return;
    const set = (id, text) => { const n = el(id); if (n && n.textContent !== text) n.textContent = text; };
    const btn = el('btn-retry'), last = SS.stage.finalWave(), name = G.DIFFS[G.diff] ? G.DIFFS[G.diff].name : '';
    set('over-title', G.won ? 'You win!' : 'Scrapped!');
    if (btn && btn.firstElementChild) btn.firstElementChild.textContent = G.won ? 'Keep going: endless' : 'Try this wave again';
    if (G.won) {
      set('over-line', 'All ' + last + ' waves of ' + name + ' beaten. The Junk King is scrap and the yard is yours.');
      set('over-keys', 'Enter: keep going, endless. R: new run.');
    } else {
      const left = last - G.wave, line = el('over-line');
      if (G.endless) set('over-line', 'You beat all ' + last + ' waves of ' + name + ' and lasted until wave ' + G.wave + '.');
      else if (line && left >= 0 && line.textContent.indexOf('finish') < 0) line.textContent += left ? ' ' + left + (left === 1 ? ' wave' : ' waves') + ' short of the finish.' : ' That was the final wave: the finish.';
    }
    const t = Math.floor(SS.stage.clock());
    if (G.endless) set('over-time', Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'));
  }
  if (typeof MutationObserver !== 'undefined' && document.getElementById('screen-over')) {
    new MutationObserver(dressOver).observe(document.getElementById('screen-over'), { attributes: true, attributeFilter: ['hidden'] });
  }

  G.canRetry = () => G.won || !!waveStart && waveStart.diff === G.diff && (G.diff === 'chill' || G.diff === 'normal') && !tried.has(waveStart.wave);
  G.retryWave = function () {
    if (!G.canRetry()) return false;
    if (G.won) return playOn();
    const s = waveStart;
    tried.add(s.wave);
    const endless = G.endless;
    G.start(s.diff, undefined, s, endless);
    return true;
  };
  /* a fresh run is standing at wave 1: move it to the saved wave through the stage's own door, then hand back what the player had */
  function resumeWave(s) {
    const ws = G.ws;
    SS.stage.replan(s.plan);
    if (s.wave > 1) { G.wave = s.wave - 1; G.stage.phase = 'arrive'; SS.stage.skip(); }
    Object.assign(G, { score: s.score, kills: s.kills, shots: s.shots, hits: s.hits });
    for (let i = 0; i < s.level.length; i++) while (ws.level[i] < s.level[i] && WP.upgrade(i)) { /* one mark at a time */ }
    Object.assign(ws.ammo, s.ammo);
    for (let i = 0; i < s.mag.length; i++) ws.mag[i] = s.mag[i];
    if (s.index !== ws.index) WP.switchTo(s.index);
    waveStart = s;
    U.banner('Wave ' + s.wave, 'Once more. Score back to ' + s.score.toLocaleString('en-US'));
  }

  /* the line a run opens with, in the words of what is in the player's hands: their own keys, or their pad's buttons */
  function openingTip() {
    if (I.isTouch) return 'Left thumb moves, right thumb aims. Hold AIM to line up the glowing weak points.';
    const list = !I.padActive && I.bindings ? I.bindings() : [];
    /* the usual words for the usual key; a rebound action is named by the key it is on now */
    const key = (action, usual, words) => { const q = list.find((o) => o.action === action); return q && q.code !== usual ? q.name : words; };
    const pad = (action, words) => (I.padLabel && I.padLabel(action)) || words;
    const aim = I.padActive ? pad('aim', 'LT') : key('aim', 'Mouse2', 'Right mouse');
    const sprint = I.padActive ? pad('sprint', 'L3') : key('sprint', 'ShiftLeft', 'Shift');
    const slide = I.padActive ? pad('slide', 'B') : key('slide', 'KeyC', 'C');
    return aim + ' aims. Shoot the glowing weak points. ' + sprint + ' sprints, ' + slide + ' slides.';
  }

  G.start = function (diff, joinId, again, endless) {   /* joinId: the host whose game this is (net.js). again: a saved wave start */
    if (!again) { tried.clear(); waveStart = null; }
    G.won = false; G.endless = !!endless;
    SS.stage.lightsOn();
    G.diff = diff; G.D = DIFFS[diff];
    SS.net.prepare();
    layout('yard');
    B.clear(); PK.clear(); F.clear(); SS.props.clear(); W.resetFlow(); U.reset();
    W.setZone(0);
    PL.reset(); WP.reset(); SS.grapple.reset();
    Object.assign(G, { mode: 'play', score: 0, kills: 0, shots: 0, hits: 0, streak: 0, mult: 1, comboT: 0, boss: null });
    ctx.attack = true; ctx.speedMul = G.D.speed; ctx.rateMul = G.D.rate; ctx.shotMul = G.D.shot; ctx.lead = G.D.lead;
    SS.emit('start', diff);
    SS.stage.reset();
    if (again) resumeWave(again);
    else U.toast(openingTip(), 7);
    SS.net.started(diff, joinId);
  };

  /* ---------- the 1v1 arena (contract 19.4): no robots, no stage; SS.duel runs the rules ---------- */
  const DUEL_D = { name: 'Duel', dmg: 1, speed: 1, budget: 1, rate: 1, shot: 1, regen: 0, lead: 0, heal: 0, regenFloor: 35 };

  /* every gun from the start, Mk I; small reserves for the big ones */
  function loadout() {
    const ws = G.ws;
    for (const w of G.WEAPONS) {
      if (!w.ammo) continue;
      ws.ammo[w.ammo] = SS.bal('duel.start.' + w.ammo, w.ammo === 'rounds' ? w.start : { shells: 6, cells: 3, rockets: 2 }[w.ammo]);
    }
  }

  G.startDuel = function (info) {         /* net.js, through main.js: { foe: the opponent's mate, spawn: my spawn's index } */
    const D = SS.duel;
    if (D.active) D.end('restart');
    G.diff = 'normal'; G.D = DUEL_D; G.won = G.endless = false;
    SS.stage.lightsOn();
    layout('arena');
    B.clear(); PK.clear(); F.clear(); SS.props.clear(); W.resetFlow(); U.reset();
    W.setZone(0);
    PL.reset(); WP.reset(); SS.grapple.reset();
    /* the wave number is only what opens the weapon slots here: all five, and short of the Twin Rivets' wave */
    let open = 1;
    for (const w of G.WEAPONS) open = Math.max(open, w.unlock);
    Object.assign(G, { mode: 'play', score: 0, kills: 0, shots: 0, hits: 0, streak: 0, mult: 1, comboT: 0, boss: null, queue: [], wave: open, waveState: 'duel' });
    ctx.attack = false; ctx.targets = null;
    if (G.stage) { Object.assign(G.stage, { phase: 'fight', marker: null, run: null, respawn: null, hunting: false }); Object.assign(G.stage.objective, { kind: 'duel', label: '', progress: 0, goal: 0 }); }
    loadout();
    const s = W.duel && W.duel.spawns && W.duel.spawns[info.spawn];
    if (s) { PL.respawn(s.x, s.y || 0, s.z, s.yaw); p.pitch = 0; }
    SS.emit('start', 'duel');
    D.start({ foe: info.foe, spawn: info.spawn, practice: !!info.practice });
  };

  /* look about, but neither move nor shoot (the 3-2-1, the result, while down) */
  function still() {
    I.moveX = I.moveY = 0;
    I.fire = I.sprint = I.jumpHeld = I.slideHeld = I.grapple = false;
    I.jump = I.slide = I.firePressed = I.grapplePressed = I.melee = false;
  }

  function duelTick(dt) {
    const N = SS.net, D = SS.duel, down = p.alive === false;
    const padA = I.jump;
    if (down || D.state === 'countdown' || D.state === 'over') still();
    if (D.state === 'over') I.jump = padA;               /* a pad presses A for Rematch (hud.js reads it below) */
    if (!down) PL.update(dt);
    else { p.vx = p.vy = p.vz = 0; p.speed = 0; p.eyeH += (0.45 - p.eyeH) * Math.min(1, 6 * dt); }
    PL.basis();
    if (down) G.ws.cool = Math.max(G.ws.cool, 0.25);      /* rockets already in the air fly on; nothing new leaves the gun */
    WP.update(dt);
    PK.update(dt, down ? 1e9 : p.x, down ? 1e9 : p.z, SS.stage.collect);
    SS.props.update(dt);
    if (!N.waiting) D.update(dt);                         /* a silent opponent stops the match clock */
    W.update(dt);
    F.update(dt);
    N.update(dt);                                         /* before the opponent is drawn: this frame shows this tick's news */
    SS.mates.update(dt);
    PL.placeCamera(dt);
    U.update(dt);
  }

  /* one tick of a running game, in this order. In a shared game (net.js) a guest mirrors the host's robots and runs no stage,
     and a player who is down neither moves nor shoots. Solo, every branch below is the plain one. */
  G.update = function (dt) {
    if (SS.net.mode === 'duel' || (SS.duel && SS.duel.active && SS.duel.practice)) return duelTick(dt);   /* lead: a practice walk of the arena has no net session */
    const N = SS.net, guest = N.guest();
    if (CREEP[G.diff] !== undefined) G.D.regenFloor = SS.stage.noHeal() ? 0 : CREEP[G.diff];
    if (N.isDown()) N.downTick(dt);
    else PL.update(dt);            /* look, move (the grapple hooks in here) */
    PL.basis();                    /* refresh G.view */
    const to = N.focus();
    W.computeFlow(to.x, to.z);
    ctx.tx = p.x; ctx.ty = p.y; ctx.tz = p.z; ctx.tvx = p.vx; ctx.tvz = p.vz; ctx.low = p.sliding; ctx.wave = G.wave;
    if (!N.isDown()) WP.update(dt);                 /* fire, reload, switch */
    if (guest) N.mirror(dt);
    else { N.targets(ctx); B.update(dt, ctx); }
    const far = N.isDown() ? 1e9 : 0;
    PK.update(dt, p.x + far, p.z + far, SS.stage.collect);
    SS.props.update(dt);
    if (G.mode === 'play' && !guest) SS.stage.update(dt);
    W.update(dt);
    if (G.comboT > 0 && (G.comboT -= dt) <= 0) { G.streak = 0; G.mult = 1; }
    F.update(dt);
    SS.mates.update(dt);
    PL.placeCamera(dt);            /* world camera, then the first-person gun */
    U.update(dt);
    N.update(dt);
  };

  /* Title screen: a slow fly-around while a few bots patrol. */
  G.attract = function (dt) {
    attractT += dt;
    const a = attractT * 0.11 + 0.6;
    const zn = W.zones[W.zone];
    W.camera.position.set(zn.cx + Math.cos(a) * 25, 8.5, zn.cz + Math.sin(a) * 25);
    W.camera.rotation.set(0, 0, 0); W.camera.lookAt(zn.cx, 1.2, zn.cz);
    if (W.camera.fov !== 62) { W.camera.fov = 62; W.camera.updateProjectionMatrix(); p.fov = 62; }
    const f = W.freeCells[Math.floor(attractT / 5) % W.freeCells.length * 37 % W.freeCells.length];
    ctx.tx = f.x; ctx.tz = f.z;
    W.computeFlow(f.x, f.z);
    B.update(dt, ctx);
    F.update(dt);
    W.update(dt);
    SS.net.update(dt);
  };

  /* After the last hit: the world keeps moving for a moment while the camera lifts away. */
  G.deathCam = function (dt) {
    const cam = W.camera;
    if (ctx.attack) {
      ctx.attack = false;
      if (!G.won) F.explosion(p.x, p.y + 1.1, p.z, 1.6, 0x39e6ff); if (!G.won) F.scrap(p.x, p.y + 1.1, p.z, 26, [0x39e6ff, 0x2c3050, 0xe8f0ff], 8, 0.24);
      deathA = p.yaw + Math.PI / 2;
    }
    ctx.targets = null;
    if (SS.net.guest()) SS.net.mirror(dt); else B.update(dt, ctx);
    F.update(dt); SS.mates.update(dt);
    deathA += dt * 0.22;
    const k = Math.min(1, 2.2 * dt);
    cam.position.x += (p.x + Math.cos(deathA) * 9 - cam.position.x) * k;
    cam.position.y += (10.5 - cam.position.y) * k;
    cam.position.z += (p.z + Math.sin(deathA) * 9 - cam.position.z) * k;
    cam.lookAt(p.x, 1, p.z);
    SS.net.update(dt);
  };
})();
