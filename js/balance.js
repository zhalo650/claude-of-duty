/* Scrap Storm: EVERY number a designer would tune lives here (contract section 17). Owned by the lead.
   weapons.js, bots.js, king.js, stage.js, player.js and game.js read from SS.balance and never hard-code these.
   Need a tunable that is not here? Read it with SS.bal('bots.drone.diveCd', 4) (path, default) and list it in your report. */
(function () {
  'use strict';
  const SS = window.SS;
  const BAL = SS.balance = {
    version: 1,

    /* --- the player is fragile --- */
    player: { hp: 100, regenFloor: 35, regenDelay: 6, regenRate: 5,     // armour creeps back only up to regenFloor; the rest comes from pickups
      /* the full-armour floor (contract 19.2), read by player.js: a hit window of `window` seconds that opens at `full` of player.hp or more
         never ends below `floor`. Duels are exempt. */
      burst: { window: 0.6, full: 0.9, floor: 10 } },

    /* --- difficulty rows (G.DIFFS). dmg/speed/rate/shot/hp multiply the robots; budget multiplies wave size; lead = how well shots lead a moving player --- */
    diffs: {
      chill:  { name: 'Chill',    dmg: 0.5,  hp: 0.88, speed: 0.86, budget: 0.75, rate: 0.8,  shot: 0.85, lead: 0,   regenFloor: 100, heal: 20, boss: 0.8 },
      normal: { name: 'Normal',   dmg: 1,    hp: 1,   speed: 1,    budget: 1,    rate: 1,    shot: 1,    lead: 0.3, regenFloor: 35,  heal: 10, boss: 1 },
      hard:   { name: 'Meltdown', dmg: 1.4,  hp: 1.1, speed: 1.1,  budget: 1.3,  rate: 1.25, shot: 1.15, lead: 0.8, regenFloor: 20,  heal: 5,  boss: 1.15 }
    },

    /* --- damage rules: applied in ONE place, bots.js B.damage(bot, raw, x, y, z, crit, pen) --- */
    crit: 1.8,                           // weak-point multiplier; armour never reduces a weak-point hit
    armor: [1, 0.5, 0.25, 0.12],         // body-damage multiplier when (target armour - weapon pen) is 0, 1, 2, 3 or more

    /* --- weapons at Mk I. dmg = per pellet at point blank; falloff = [full damage until m, minimum reached at m, minimum multiplier];
           rate = seconds between shots; hold = repeat time while the trigger of a semi-auto is held; reload in seconds --- */
    weapons: {
      pistol:   { unlock: 1, dmg: 18,  pellets: 1, rate: 0.16,  hold: 0.28, mag: 12, pen: 0, falloff: [22, 50, 0.55], ammo: null,      reload: { dur: 1.25, durEmpty: 1.6 },
                  /* the Twin Rivets (contract 19.3): from this wave on the Rivet is a pair; the numbers multiply the single Rivet's.
                     level: it arrives at this mark at least (index, 3 = Mk IV); pen: its own penetration */
                  akimbo: { wave: 11, level: 3, dmg: 1.15, pen: 2, rate: 0.72, zoom: 0.88, spread: 1.6, bloom: 1.3, move: 1.3, aim: 0.6, reload: 1.75 } },
      smg:      { unlock: 2, dmg: 14,  pellets: 1, rate: 0.075,             mag: 30, pen: 0, falloff: [16, 40, 0.5],  ammo: 'rounds',  reload: { dur: 1.7,  durEmpty: 2.15 } },
      shotgun:  { unlock: 3, dmg: 15,  pellets: 9, rate: 0.32,              mag: 2,  pen: 1, falloff: [7, 22, 0.15],  ammo: 'shells',  reload: { dur: 2.0,  durEmpty: 2.3 } },
      rail:     { unlock: 4, dmg: 170, pellets: 1, rate: 0.9, charge: 0.55, mag: 4,  pen: 3, falloff: [999, 999, 1],  ammo: 'cells',   reload: { dur: 2.2,  durEmpty: 2.7 } },
      launcher: { unlock: 6, dmg: 240, pellets: 1, rate: 0.6,               mag: 1,  pen: 3, splash: [5.5, 150],     ammo: 'rockets', reload: { dur: 2.4,  durEmpty: 2.4 } }
    },
    /* dmg and cd are the duel's; `run` is the punch against robots: slower than the 0.7 s a punched robot needs to attack again */
    melee: { dmg: 45, pen: 1, reach: 2.6, cd: 0.55, run: { dmg: 40, cd: 0.8 } },
    /* wall grip (contract 19.9), read by player.js: what a run (per second), a kick and a bounce cost; seconds of ground contact before
       the refill starts; refill in full meters per second */
    move: { grip: { run: 0.30, kick: 0.15, bounce: 0.25, perfect: 0.15, delay: 0.5, refill: 0.5 } },
    /* duel.js 'cover beats lag' (a bullet does nothing to a victim long out of sight) changes contract 19.4 and waits for the lead: 0 = off */
    duel: { coverGrace: 0,
      spawnMin: 15, hearRange: 24 },      // duel.js: a respawn out of sight is at least this far (m); the opponent's feet are heard this far
    /* props.js: what a barrel that blows up does to a player inside its reach */
    props: { barrel: { playerDmg: 30 } },
    /* reserves: every gun reloads from a magazine; only the pistol's reserve never runs out */
    ammo: { rounds: { start: 120, max: 240, gain: 60 }, shells: { start: 12, max: 30, gain: 8 }, cells: { start: 8, max: 20, gain: 4 }, rockets: { start: 3, max: 8, gain: 2 } },
    /* weapon levels Mk I..V (index 0..4): the weapons scale while the robots do. reserve multiplies ammo.*.max. A duel is always Mk I */
    levels: {
      dmg: [1, 1.22, 1.45, 1.7, 2], reload: [1, 0.95, 0.9, 0.85, 0.8], reserve: [1, 1.125, 1.25, 1.375, 1.5],
      mag: { pistol: [12, 12, 15, 15, 18], smg: [30, 30, 36, 36, 42], shotgun: [2, 2, 2, 2, 2], rail: [4, 4, 5, 5, 6], launcher: [1, 1, 1, 1, 2] },
      pen: { pistol: [0, 1, 1, 1, 1], smg: [0, 1, 1, 1, 2] }
    },
    /* a kit when every gun is Mk V tunes the gun in hand: each tune takes this share off its fire interval and its reload */
    tune: { step: 0.04, max: 6 },
    /* what the guns learn on the way (weapons.js): from wave `wave` on, `n` = how many (robots more, skips, links, bombs).
       drill: a Buzzsaw bullet goes on through n robots; burn: Scatter hits set alight; skip: a Rivet bullet jumps on to n robots, off steel
       too; arc: the Rail's bolt jumps to n robots; cluster: a rocket's blast throws n bombs */
    mods: [
      { wave: 8,  id: 'drill',   n: 1, say: 'Buzzsaw: drill rounds. Bullets go through a robot into the next' },
      { wave: 12, id: 'burn',    n: 1, say: 'Scatter: fire shells. What you hit keeps burning' },
      { wave: 14, id: 'skip',    n: 1, say: 'Twin Rivets: skip rounds. Bullets jump on to a second robot, even off a wall' },
      { wave: 16, id: 'arc',     n: 3, say: 'Rail: arc bolt. A hit jumps to three robots nearby' },
      { wave: 17, id: 'skip',    n: 2, say: 'Twin Rivets: bullets now skip twice' },
      { wave: 18, id: 'cluster', n: 3, say: 'Wrecker: cluster rocket. The blast throws three more bombs' },
      { wave: 21, id: 'drill',   n: 2, say: 'Buzzsaw: drill rounds now go through two robots' },
      { wave: 23, id: 'arc',     n: 5, say: 'Rail: the arc now jumps to five robots' }
    ],
    mod: {
      drill: { keep: 0.75 },                               // damage left after each robot
      burn: { share: 0.5, secs: 3 },                       // share of the pull's damage, burnt off over secs
      skip: { range: 9, keep: 0.5 },
      arc: { range: 9, keep: 0.4 },
      cluster: { spread: 2.6, radius: 3.2, share: 0.4 }    // share of the rocket's splash
    },

    /* --- robots at tier 0. Attack numbers are damage to a 100-armour player on Normal --- */
    bots: {
      /* anti-air (bots.js): at a fully exposed player a Zapper's orb and a drone's bolt fly up to `shot` times faster (on Chill only
         `chillShare` of the extra). `rope` is the flak gain on a player being pulled by the grapple, led along the pull (ropePull, how hard
         the lead assumes it pulls; ropeLead 0..1); `sure` 0..1 leads the whole arc for a wind-up begun after the second jump; on Normal a
         hop chain is led short by `hopLead` */
      exposed: { shot: 1.5, chillShare: 0.5, rope: { zapper: 3.2, drone: 2 }, ropePull: 14, ropeLead: 1, sure: 1, hopLead: 0.82 },
      scuttler: { hp: 54,   armor: 0, speed: 7.2, bite: 9,  leap: 13, score: 50 },
      drone:    { hp: 36,   armor: 0, speed: 7.5, bolt: 6,  dive: 14, score: 120 },
      zapper:   { hp: 100,  armor: 0, speed: 3.6, orb: 20,  score: 100 },
      /* the King's henchman (robot type 'bruiser'): fast, light, never more than one armour. bots.js reads `henchman`; the `bruiser` row holds
         the same body for any code that still asks by type. hpMulCap: waves make him no tougher than this (= waves.hpCap: his band is 14 to 22) */
      henchman: { hp: 160, armor: 1, speed: 9.6, claw: 13, charge: 22, score: 200, hpMulCap: 2.65 },
      bruiser:  { hp: 160,  armor: 1, speed: 9.6, slam: 13, ring: 13, charge: 22, score: 200 },
      boss:     { hp: 5200, armor: 3, speed: 4.6, claw: 55, slam: 40, ring: 26, shell: 28, charge: 65, stomp: 70, score: 5000 }
    },
    /* armour stops at 1 for every robot but the King: a gun at Mk II (Rivet, Buzzsaw) or any heavy gun ignores it, so it only asks for
       upgrades, it never turns a robot into a wall */
    tiers: [
      { name: '',       hp: 1,   armor: 0, dmg: 1,    speed: 1 },
      { name: 'Plated', hp: 1.2, armor: 1, dmg: 1.15, speed: 1 },
      { name: 'Heavy',  hp: 1.4, armor: 1, dmg: 1.3,  speed: 1.06 }
    ],

    /* --- waves --- */
    waves: {
      hpPerWave: 0.3, hpPerLoop: 0.2, hpCap: 2.65,         // robot health x (1 + hpPerWave*(wave-1) + hpPerLoop*loop), capped
      /* health climbs exactly as fast as the main gun does (Mk V, 2x damage, by wave 6) and then stops. Later waves are harder because more
         robots attack, never because they soak up more: keep hpCap / levels.dmg[4] near 1.33 (cycle 17, guns/table.txt) */
      dmgPerWave: 0.03, dmgCap: 1.6,
      budget: [3.5, 3.0],                                    // points in wave n = round((a + n*b) * diff.budget * (2 players ? coop : 1))
      coop: 1.6,
      cost: { scuttler: 1, drone: 1.2, zapper: 2.2, bruiser: 2.5 },
      from: { scuttler: 1, drone: 2, zapper: 2, bruiser: 4 },          // first wave a type appears in
      squad: { drone: [3, 5], raid: [8, 14] },
      maxAlive: { desktop: [8, 2.2, 26], touch: [6, 1.6, 16] },        // base + perWave*n, capped
      tier: [ { from: 4, chance: 0.25, tier: 1 }, { from: 7, chance: 0.5, tier: 1 }, { from: 9, chance: 0.2, tier: 2 }, { from: 12, chance: 0.45, tier: 2 } ],
      objectives: ['clear', 'jammers', 'hold', 'raid', 'boss'],        // by (wave - 1) % 5, from loop 2 on
      firstLoop:  ['clear', 'clear', 'jammers', 'raid', 'boss']        // waves 1 to 5: two plain clears to learn on, no 'hold' yet
    },

    /* --- pressure, the sky, the hold pad and kills on the move (read by stage.js). chill / normal / hard by difficulty --- */
    stage: {
      pressure: { chill: 0.45, normal: 0.7, hard: 1 },   // objective waves: ground robots alive = maxAlive x this
      drones:   { chill: 3,    normal: 5,   hard: 7 },   // drones kept in the air while a fight is on
      hold:     { secs: 18, radius: 6 },
      supply:   { rounds: 4 },                           // crate: boxes of each ammunition (1 when not listed)
      flow: {                                            // a kill on the move pays armour: this much, never above the cap
        heal: { chill: 6,   normal: 4,  hard: 2 },
        cap:  { chill: 100, normal: 75, hard: 60 }
      }
    },

    /* --- the Junk King: a stalker. hunt = he cannot be killed, only dropped to a knee; chase = he comes down the course behind you --- */
    boss: {
      huntWaves: [[4], [3, 4]],                              // which waves of a loop of five he hunts in: first loop, later loops (lead, cycle 4: on Normal a scripted competent player died in wave 3 or 4 with him present, so one visit before the first showdown)
      huntWavesBy: { chill: [[4], [4]], hard: [[3, 4], [2, 3, 4]] },   // a difficulty listed here replaces huntWaves
      cap: { chill: 30, normal: 55, hard: 85 },              // no single hit of his takes more than this, after every multiplier (contract 19.2)
      warn: 2.1,                                             // seconds he hauls himself up behind the wall before the vault
      /* seconds: no charge, slam or shell for `enter` after the entrance and for `hit` after a hit he lands (`low` times longer on somebody
         nearly down); a player he cannot see is found again after `refix` */
      grace: { enter: { chill: 6, normal: 4, hard: 2.5 }, hit: { chill: 3.5, normal: 1.5, hard: 0.8 }, refix: { chill: 6, normal: 4, hard: 2.5 }, low: 2 },
      hunt:  { enterAt: 0.3, stagger: 1000, staggerPerLoop: 0.5, kneel: 6, leaveAfter: 2, angrier: 1.15 },
      chase: { speed: 9.2, startDelay: 5, catchDmg: 45, catchCd: 3 },   // a clean sprint is 12.8, a jog 8.6
      showdown: { hp: 5200, hpPerLoop: 0.35, phases: [0.66, 0.33] },
      reward: { stagger: ['kit'], kill: ['kit', 'kit', 'health'] }
    },

    /* --- drops and rewards ---
       weapons.js sets ammoChance before each roll: ammoBase, or ammoDry while the ammo gun fired last holds less than dryShare of its
       reserve. kingEvery: with that gun dry, each so much raw damage on the King shakes a box of its ammo loose --- */
    drops: { healthChance: 0.10, healthChanceLow: 0.28, lowHp: 45, ammoChance: 0.30, ammoBase: 0.30, ammoDry: 0.65, dryShare: 0.3, kingEvery: 700, overdriveChance: 0.03, heal: 25 },
    score: { medal: { gold: 1500, silver: 800, bronze: 400, none: 100 }, kitFor: { gold: 2, silver: 1, bronze: 1, none: 0 } }
  };

  /* SS.bal('a.b.c', fallback): a value from SS.balance by path. Read values when a game starts, not every frame. */
  SS.bal = function (path, dflt) {
    let v = BAL;
    const keys = path.split('.');
    for (let i = 0; i < keys.length; i++) { if (v === null || v === undefined) return dflt; v = v[keys[i]]; }
    return v === undefined ? dflt : v;
  };
})();
