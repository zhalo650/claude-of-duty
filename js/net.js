'use strict';
/* Scrap Storm: multiplayer over the page's "room". The game offers ONE mode: the 1v1 arena of contract 19.4 (the second half
 * of this file). Co-op against robots (contract 14, the first half) is switched off: it runs only if SS.coop is set, which
 * nothing does. PRESENCE ONLY, no emit. What follows is the old co-op.
 *
 *
 * The first player to press a difficulty hosts: that page simulates robots, waves, pickups and props. The others join from the title
 * and mirror it. Everyone simulates their own body and their own shots. Presence carries my player state (every tick), on the host a
 * snapshot of the world (15 times a second), and a short ring of numbered events that stays until the receiver acknowledges it.
 *
 * With no room (or nobody else in it) nothing here touches the simulation: no Math.random, no ctx.targets, solo runs are unchanged. */
(function () {
  const SS = window.SS;
  if (!SS.coop) return;           /* switched off (19.4) */

  const PROTO = 1;
  const SNAP_EVERY = 1 / 15;      /* world snapshots on the host */
  const DELAY = 0.08;             /* mirrored robots and mates are shown this far behind where their page is now */
  const EXTRA = 0.3;              /* and carried on at most this long past the newest news */
  const LEAD_MAX = 0.18;          /* how much of the wire's one-way delay is made up by carrying them on */
  const PACE = 22;                /* m/s: no correction moves a mirrored robot faster than this */
  const WAIT_AT = 2, ALONE_AT = 5, LEFT_AT = 1;     /* seconds of real time without the host */
  const RESPAWN = 10;             /* seconds down while a mate is still up */
  const LIMIT = 3900;             /* bytes of JSON; the room takes 4096 */
  const MAX_EVENTS = 40, EVENT_LIFE = 4;
  const NAMES = ['Rust', 'Bolt', 'Copper', 'Flint', 'Ash', 'Slate', 'Ember', 'Cobalt', 'Moss', 'Tin', 'Vale', 'Pike', 'Onyx', 'Wren', 'Juno', 'Dune'];
  const COLORS = ['#39e6ff', '#5dff8f', '#ffc21a', '#ff7ad9'];
  const BOTS = ['scuttler', 'zapper', 'drone', 'bruiser', 'boss'], BOTC = 'szdbk';
  const DIFFNAME = { chill: 'Chill', normal: 'Normal', hard: 'Meltdown' };

  const r1 = (v) => Math.round((v || 0) * 10) / 10;
  const r2 = (v) => Math.round((v || 0) * 100) / 100;
  const nowS = () => performance.now() / 1000;

  let room = null, asked = false, gone = false;
  let peers = [];                 /* the latest list from the room */
  const others = new Map();       /* peer id -> what I know about that player */
  let clock = 0;                  /* game seconds as this page counts them: advances only when it ticks */
  let role = 'none';              /* 'none' | 'host' | 'guest' */
  let matchId = '', hostId = '', diff = 'normal';
  let seq = 0, queue = [];        /* my outgoing events: { n, k, d, to, at } */
  let downT = 0, snapT = 0, lead = 0, lastReal = 0, world = null, lobbyKey = '', noteText = '', needSpawn = false;
  let wantEnd = false, supplyT = -1, seenWave = 0, seenPhase = '';
  const taken = new Set();        /* pickups I took that the host has not heard about yet */
  let note = null, lobbyEl = null;

  const N = SS.net = {
    active: false, isHost: true, mates: [], myId: 'me', name: 'Scrapper', paused: false, waiting: false,
    onJoin: null                  /* main.js: start a run as a guest */
  };

  /* ---------- the room (never waited for) ---------- */
  N.init = function () {
    if (asked) return;
    asked = true;
    lobbyEl = SS.$('lobby');
    note = document.createElement('div'); note.id = 'net-note'; note.hidden = true; note.setAttribute('aria-live', 'polite');
    (SS.$('game') || document.body).appendChild(note);
    if (!window.claude || typeof window.claude.use !== 'function') return;
    drawLobby();
    let p;
    try { p = window.claude.use('room'); } catch (e) { p = null; }
    Promise.resolve(p).then((r) => {
      if (!r) { gone = true; drawLobby(); return; }
      room = r;
      try {
        room.onPeers((ev) => { peers = (ev && ev.peers) || room.peers(); hear(); drawLobby(); }, () => { gone = true; room = null; drawLobby(); });
        peers = room.peers();
      } catch (e) { console.warn('room: ' + e.message); }
      drawLobby();
    }, () => { gone = true; drawLobby(); });
  };

  const hash = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
  const callsign = (id) => NAMES[hash(id) % NAMES.length];

  /* take in what the room says: who is there, and a time stamp on everything new */
  function hear() {
    const t = nowS(), here = new Set();
    for (const q of peers) {
      if (q.sameTab) { if (q.peer !== N.myId) { N.myId = q.peer; N.name = callsign(q.peer); } continue; }
      const d = q.presence;
      if (!d || d.v !== PROTO) continue;
      here.add(q.peer);
      let o = others.get(q.peer);
      if (!o) { o = { id: q.peer, name: callsign(q.peer), quiet: 0, seen: t, d: null, buf: [], off: null, got: 0, mate: null }; others.set(q.peer, o); }
      if (o.d === d) continue;
      if (!o.d || d.t !== o.d.t) { o.quiet = 0; o.seen = t; }
      o.d = d;
      const echo = d.z && d.z[N.myId];
      if (echo && role === 'guest' && q.peer === hostId) {                /* my own stamp back: there and back again */
        const rtt = (t % 100000) - echo[0] - echo[1];
        if (rtt > 0 && rtt < 2) lead += (Math.min(LEAD_MAX, rtt / 2) - lead) * 0.08;
      }
      const s = d.p;
      if (s && (!o.buf.length || o.buf[o.buf.length - 1].t !== s[0])) {
        if (o.buf.length && s[0] < o.buf[o.buf.length - 1].t) { o.buf.length = 0; o.off = null; }     /* a reloaded page */
        o.buf.push({ t: s[0], s }); if (o.buf.length > 12) o.buf.shift();
        o.off = steer(o.off, s[0] - clock);
      }
      if (role === 'guest' && q.peer === hostId && d.w) takeWorld(d.w);
    }
    for (const id of others.keys()) if (!here.has(id)) others.delete(id);
  }
  /* the offset between another page's clock and mine: follow early news quickly, late news slowly */
  function steer(off, est) {
    if (off === null || Math.abs(est - off) > 0.6) return est;
    return off + (est - off) * (est > off || off - est > 0.12 ? 0.25 : 0.06);
  }

  /* ---------- who is hosting ---------- */
  const hosting = (o) => o && o.d && o.d.h && o.quiet < WAIT_AT;
  function hostToJoin(prefer) {
    const a = others.get(prefer);
    if (hosting(a)) return a;
    let best = null;
    for (const o of others.values()) if (hosting(o) && (!best || o.id < best.id)) best = o;
    return best;
  }

  N.online = () => !!room;
  /* G.start calls this first (nothing of an older shared game may scale or silence the new one) and N.started last */
  N.prepare = function () { role = 'none'; N.active = false; N.isHost = true; N.mates.length = 0; downT = 0; if (SS.game.ctx) SS.game.ctx.targets = null; };
  N.started = function (d, joinId) {
    diff = d; N.paused = false; N.waiting = false; gap = 0; downT = 0; queue = []; taken.clear(); wantEnd = false; supplyT = -1; world = null;
    N.mates.length = 0; N.active = false;
    for (const o of others.values()) { o.mate = null; o.got = 0; }
    const h = joinId ? hostToJoin(joinId) : null;
    lead = 0;
    matchId = h ? h.d.h.m : Date.now().toString(36).slice(-5) + (N.myId.slice(0, 3));
    was = null;
    if (h) { follow(h); if (SS.hud.banner) SS.hud.banner('Joining ' + h.name, 'Stay together'); }
    else { role = 'host'; hostId = ''; N.isHost = true; }
    drawLobby();
  };
  /* become h's guest: the host owns the world, so whatever stands in mine is cleared away */
  function follow(h) {
    role = 'guest'; hostId = h.id; matchId = h.d.h.m; N.isHost = false; N.active = true; N.waiting = false;
    needSpawn = true; seenWave = 1; seenPhase = 'fight'; gap = 0; world = null; queue = []; taken.clear(); h.got = 0;
    SS.bots.clear(); SS.pickups.clear(); SS.props.clear();
    const G = SS.game; G.queue = []; G.boss = null;
    if (h.d.w) takeWorld(h.d.w);
  }
  /* a host I gave up on (a long freeze, a bad line) who is back with the same match gets me back */
  let was = null;
  function comeBack() {
    const h = others.get(was.id);
    if (nowS() > was.until || N.mates.length) { was = null; return; }
    if (!hosting(h) || h.d.h.m !== was.m || h.quiet > 0.5) return;
    was = null;
    follow(h);
    if (SS.hud.banner) SS.hud.banner(h.name + ' is back', 'You are in their game again');
  }
  N.joinable = (prefer) => { const h = hostToJoin(prefer); return h ? { id: h.id, name: h.name, diff: h.d.h.d } : null; };
  N.hostId = () => hostId;

  N.leave = function () {
    was = null; role = 'none'; N.isHost = true; N.active = false; N.paused = false; N.waiting = false; N.mates.length = 0; downT = 0; queue = [];
    world = null; setNote('');
    const G = SS.game; if (G.ctx) G.ctx.targets = null;
    if (SS.mates && SS.mates.clear) SS.mates.clear();
    drawLobby(); publish();
  };

  N.guest = () => role === 'guest';
  N.shared = () => (role === 'guest' || (role === 'host' && N.mates.length > 0));
  N.isDown = () => downT > 0;

  /* ---------- events: a numbered ring inside presence, kept until acknowledged ---------- */
  function post(to, k, d) {
    queue.push({ n: ++seq, k, d, to, at: nowS() });
    if (queue.length > MAX_EVENTS) queue.shift();
  }
  N.send = function (kind, data) {
    if (role !== 'guest' || !room) return false;
    if (kind === 'pickup') taken.add(data[0]);
    if (kind === 'botDmg' || kind === 'propDmg') data = data.map((v, i) => (i === 0 ? v : r2(v)));
    post(hostId, kind, data);
    return true;
  };
  N.sendTo = function (mateId, kind, data) {
    if (role !== 'host' || !room || !others.has(mateId)) return false;
    post(mateId, kind, data);
    return true;
  };
  function readEvents() {
    for (const o of others.values()) {
      const d = o.d;
      if (!d || !d.e) continue;
      const mine = role === 'host' ? d.j === matchId : role === 'guest' && o.id === hostId;
      if (!mine) continue;
      for (const e of d.e) {
        if (e[3] !== N.myId || e[0] <= o.got) continue;
        o.got = e[0];
        apply(o, e[1], e[2]);
      }
    }
  }
  function apply(o, kind, data) {
    if (!data) return;
    if (role === 'host') {
      const mate = o.mate || { id: o.id };
      if (kind === 'botDmg') SS.bots.remote(kind, data, mate);
      else if (kind === 'pickup') SS.pickups.remote(kind, data, mate);
      else if (kind === 'propDmg' || kind === 'propUse') SS.props.remote(kind, data, mate);
      else if (kind === 'stageEvt') SS.stage.remote(kind, data, mate);
    } else {
      if (kind === 'hurt') SS.player.hurt(+data[0] || 0, data[1], data[2], data[3]);
      else if (kind === 'give') SS.weapons.give(data[0]);
    }
  }

  /* ---------- the robots' targets (host) ---------- */
  const targets = [];
  N.targets = function (ctx) {
    if (role !== 'host' || !N.mates.length) { ctx.targets = null; return null; }
    const G = SS.game, p = G.p;
    let n = 0;
    const put = (id, x, y, z, vx, vz, low, alive) => {
      const t = targets[n] || (targets[n] = {});
      n++; t.id = id; t.x = x; t.y = y; t.z = z; t.vx = vx; t.vz = vz; t.low = low; t.alive = alive;
    };
    put(N.myId, p.x, p.y, p.z, p.vx, p.vz, p.sliding, !N.isDown() && !N.paused && p.alive !== false);
    for (const m of N.mates) {
      const o = others.get(m.id), s = o && o.buf.length ? o.buf[o.buf.length - 1].s : null;
      if (s) put(m.id, s[1], s[2], s[3], s[4], s[6], !!(s[13] & 1), m.alive && !m.paused);       /* where they last said they were */
    }
    targets.length = n;
    ctx.targets = targets;
    ctx.hurtTarget = hurtTarget;
    return targets;
  };
  function hurtTarget(id, dmg, fx, fz, knock) {
    if (id === N.myId) SS.player.hurt(dmg, fx, fz, knock);
    else post(id, 'hurt', [r1(dmg), r1(fx), r1(fz), knock || 0]);
  }
  /* where the flow field should lead: to me, or to a mate while I am down */
  N.focus = function () {
    if (N.isDown()) for (const m of N.mates) if (m.alive) return m;
    return SS.game.p;
  };

  /* ---------- down and back ---------- */
  /* main.js asks when my armour reaches zero: true = I am only down, the run goes on */
  N.die = function () {
    if (!N.shared() || N.waiting) return false;
    if (N.isDown()) return true;
    if (!N.mates.some((m) => m.alive)) { wantEnd = false; return false; }
    downT = RESPAWN;
    const p = SS.game.p; p.hp = 0; p.alive = false;
    if (SS.hud.banner) SS.hud.banner('You are down', 'Back in ' + RESPAWN + ' seconds while your mate holds on');
    return true;
  };
  N.downTick = function (dt) {
    const G = SS.game, p = G.p;
    p.hp = 0; p.alive = false; p.vx = p.vy = p.vz = 0; p.speed = 0;
    p.eyeH += (0.45 - p.eyeH) * Math.min(1, 6 * dt);
    p.safeT = Math.max(p.safeT, 0.2);
    downT -= dt;
    const up = N.mates.find((m) => m.alive);
    if (!up) { downT = 0; wantEnd = false; if (G.onGameOver) G.onGameOver(); return; }
    if (downT > 0) return;
    downT = 0;
    revive(up);
  };
  function revive(beside) {
    const G = SS.game, p = G.p, W = SS.world;
    const q = { x: beside.x + 1.4, z: beside.z + 0.6 };
    W.resolveCircle(q, p.r, 0.3);
    if (W.heightAt(q.x, q.z) > beside.y + 0.5) { q.x = beside.x; q.z = beside.z; }
    SS.player.respawn(q.x, Math.max(W.heightAt(q.x, q.z), 0), q.z, beside.yaw);
    p.alive = true; p.hp = 70; p.safeT = 2.5;
  }

  /* ---------- the world: host side ---------- */
  function snapshot() {
    const G = SS.game, B = SS.bots;
    const bs = B.snapshot(), rings = [];
    for (const g of B.rings) if (g.on && g.r < g.speed * 0.3 + 0.8) rings.push([r1(g.x), r1(g.y), r1(g.z), g.max, g.speed]);
    for (const s of bs[1].keys()) bs[1][s] = Math.round(bs[1][s]);
    let q = '';
    for (const t of G.queue) q += BOTC[BOTS.indexOf(t)] || 's';
    return { t: r2(clock), b: bs[0], s: bs[1], k: SS.pickups.snapshot(), r: SS.props.snapshot(), g: SS.stage.snapshot(),
      m: [G.score, G.kills, G.mult, G.streak, r1(G.comboT), G.maxAlive, q.slice(0, 60)], o: rings };
  }

  function presenceNow() {
    const G = SS.game, p = G.p;
    const playing = role !== 'none' && (G.mode === 'play' || G.mode === 'pause');
    const d = { v: PROTO, t: r2(nowS() % 100000) };
    d.h = role === 'host' && playing && !wantEnd ? { m: matchId, d: diff } : null;
    d.j = role === 'guest' ? matchId : null;
    if (role !== 'none') {
      const ws = G.ws || {}, hook = p.grappling && SS.grapple && SS.grapple.state;
      const flags = (p.sliding ? 1 : 0) | (p.grappling ? 2 : 0) | (ws.ads > 0.5 ? 4 : 0) | (ws.reload ? 8 : 0) | (N.paused ? 16 : 0);
      const down = N.isDown() || p.alive === false || G.mode === 'dying' || G.mode === 'over';
      d.p = [Math.round(clock * 1000) / 1000, r2(p.x), r2(p.y), r2(p.z), r1(p.vx), r1(p.vy), r1(p.vz), r2(p.yaw), r2(p.pitch),
        down ? 0 : Math.ceil(p.hp), down ? 0 : 1, Math.ceil(downT), ws.index || 0, flags, p.wallrun || 0,
        hook ? r1(hook.ax) : 0, hook ? r1(hook.ay) : 0, hook ? r1(hook.az) : 0, ws.shotSeq || 0];
    } else d.p = null;
    const t = nowS();
    queue = queue.filter((e) => {
      const o = others.get(e.to), ack = o && o.d && o.d.a ? o.d.a[N.myId] || 0 : 0;
      return o && e.n > ack && t - e.at < EVENT_LIFE;
    });
    d.e = queue.length ? queue.map((e) => [e.n, e.k, e.d, e.to]) : null;
    let a = null, z = null;
    for (const o of others.values()) {
      if (o.got) (a || (a = {}))[o.id] = o.got;
      if (role === 'host' && o.d && o.d.j === matchId) (z || (z = {}))[o.id] = [o.d.t, r2(t - o.seen)];
    }
    d.a = a; d.z = z;
    return d;
  }
  let wire = null;                /* the host's last world snapshot */
  N.bytes = 0;
  function publish() {
    if (!room) return;
    const d = presenceNow();
    if (role === 'host' && N.mates.length + pendingGuests() > 0) {
      if (!wire || snapT <= 0) { snapT = SNAP_EVERY; wire = snapshot(); fit(d, wire); }
      d.w = wire;
    } else { d.w = null; wire = null; }
    try { const r = room.presence(d); if (r && r.catch) r.catch((e) => { N.lastError = e && e.code; }); } catch (e) { N.lastError = e.message; }
  }
  /* presence is at most 4 KiB: the least important things go first (enemy shots, rings, the far end of the queue) */
  function fit(d, w) {
    d.w = w;
    let n = JSON.stringify(d).length;
    while (n > LIMIT && w.s.length) { w.s.length = Math.max(0, w.s.length - 28); n = JSON.stringify(d).length; }
    if (n > LIMIT) { w.o = []; w.m[6] = ''; n = JSON.stringify(d).length; }
    while (n > LIMIT && d.e && d.e.length > 2) { d.e.splice(Math.ceil(d.e.length / 2)); n = JSON.stringify(d).length; }
    while (n > LIMIT && w.b.length > 8) { w.b.length -= 2; n = JSON.stringify(d).length; }
    N.bytes = n;
  }
  function pendingGuests() { let n = 0; for (const o of others.values()) if (o.d && o.d.j === matchId) n++; return n; }

  /* ---------- the world: guest side ---------- */
  function takeWorld(w) {
    if (!world) world = { buf: [], off: null, fresh: null };
    const last = world.buf[world.buf.length - 1];
    if (last && last.t === w.t) return;
    if (last && w.t < last.t) { world.buf.length = 0; world.off = null; }
    const by = new Map();
    for (const r of w.b) by.set(r[0], r);
    world.buf.push({ t: w.t, w, by });
    if (world.buf.length > 8) world.buf.shift();
    world.off = steer(world.off, w.t - clock);
    world.fresh = w;
  }
  /* two buffers in turn, so B.mirror sees a new snapshot every tick without new arrays every tick */
  const frames = [[[], []], [[], []]], pool = [[], []], paced = new Map();
  let flip = 0;
  function blend(playT, step) {
    const buf = world.buf;
    let i = buf.length - 1;
    while (i > 0 && buf[i - 1].t >= playT) i--;
    const b = buf[i], a = buf[i - 1] || b;
    const span = b.t - a.t;
    const k = span > 0 ? Math.min((playT - a.t) / span, 1 + EXTRA / span) : 1;
    flip ^= 1;
    const out = frames[flip], rows = out[0], store = pool[flip];
    rows.length = b.w.b.length;
    for (let j = 0; j < b.w.b.length; j++) {
      const rb = b.w.b[j], ra = a.by.get(rb[0]) || rb, row = store[j] || (store[j] = []);
      row.length = rb.length;
      for (let c = 0; c < rb.length; c++) row[c] = rb[c];
      const f = Math.max(0, k);
      for (let c = 2; c <= 4; c++) row[c] = ra[c] + (rb[c] - ra[c]) * f;
      let was = paced.get(rb[0]);
      if (was) {
        const dx = row[2] - was[0], dz = row[4] - was[1], l = Math.hypot(dx, dz), most = PACE * 10 * step;
        if (l > most) { row[2] = was[0] + dx * most / l; row[4] = was[1] + dz * most / l; }
      } else paced.set(rb[0], was = [0, 0]);
      was[0] = row[2]; was[1] = row[4];
      row[5] = ra[5] + SS.angDiff(rb[5] / 10, ra[5] / 10) * 10 * Math.min(1, f);
      rows[j] = row;
    }
    const s = out[1], src = b.w.s, lead = Math.max(-0.1, Math.min(EXTRA, playT - b.t));
    s.length = src.length;
    for (let j = 0; j < src.length; j += 7) {
      for (let c = 0; c < 3; c++) { s[j + c] = src[j + c] + src[j + c + 3] * lead; s[j + c + 3] = src[j + c + 3]; }
      s[j + 6] = src[j + 6];
    }
    return out;
  }
  const picks = [];
  const rung = new Set();
  N.mirror = function (dt) {
    if (!world || !world.buf.length || N.waiting) return;
    const G = SS.game, newest = world.buf[world.buf.length - 1].t;
    const playT = Math.min(newest + EXTRA, clock + world.off + lead - DELAY);
    SS.bots.mirror(blend(playT, dt), dt);
    G.boss = SS.bots.boss && !SS.bots.boss.dead ? SS.bots.boss : null;
    const w = world.fresh;
    SS.props.mirror(world.buf[world.buf.length - 1].w.r, dt);
    if (!w) return;
    world.fresh = null;
    picks.length = 0;
    const there = new Set();
    for (let i = 0; i < w.k.length; i += 4) { there.add(w.k[i]); if (!taken.has(w.k[i])) picks.push(w.k[i], w.k[i + 1], w.k[i + 2], w.k[i + 3]); }
    for (const id of taken) if (!there.has(id)) taken.delete(id);
    SS.pickups.mirror(picks);
    SS.stage.mirror(w.g, dt);
    const m = w.m;
    G.score = m[0]; G.kills = m[1]; G.mult = m[2]; G.streak = m[3]; G.comboT = m[4]; G.maxAlive = m[5];
    G.queue = [];
    for (const c of m[6]) G.queue.push(BOTS[BOTC.indexOf(c)] || 'scuttler');
    for (const r of w.o) {
      const key = r[0] + ',' + r[2] + ',' + r[3];
      if (rung.has(key)) continue;
      rung.add(key);
      const F = SS.fx;
      if (F.shockwave) F.shockwave(r[0], r[1] + 0.05, r[2], r[3], 0xff9a3d); else F.ring(r[0], r[1] + 0.1, r[2], 0xff9a3d, 0.8, r[3], r[3] / r[4]);
    }
    if (!w.o.length) rung.clear();
    stageNews();
  };
  /* what the stage does for the host alone: the banners, the new gun, the breather's supply */
  function stageNews() {
    const G = SS.game, S = G.stage, U = SS.hud;
    if (G.wave !== seenWave) {
      seenWave = G.wave; G.waveState = 'fight';
      const got = SS.weapons.unlock(G.wave);
      U.banner('Wave ' + G.wave, got ? 'New weapon: ' + got.full : S.objective.label);
      SS.emit('wave', G.wave, S.objective.kind === 'boss');
    }
    if (S.phase !== seenPhase) {
      seenPhase = S.phase;
      if (S.phase === 'arrive') { G.waveState = 'break'; U.banner('Wave ' + G.wave + ' cleared', 'Supply on the way'); supplyT = 3; SS.emit('waveClear', G.wave); }
    }
  }
  function supply() {
    const WP = SS.weapons, G = SS.game, p = G.p;
    for (const w of G.WEAPONS) if (w.ammo && G.wave >= w.unlock) for (let k = w.ammo === 'rounds' ? 2 : 1; k > 0; k--) WP.give(w.ammo);
    if (!N.isDown()) p.hp = Math.min(100, p.hp + SS.balance.drops.heal + (G.D.heal || 0));
    WP.give('kit');
    SS.hud.toast('Supply: ammo, armour and an upgrade kit', 4);
  }

  /* the host is gone: carry the wave on alone, from what I was last shown */
  function takeOver() {
    const G = SS.game, B = SS.bots;
    let i = 0;
    for (let k = B.list.length - 1; k >= 0; k--) {
      const b = B.list[k];
      b.id = 500000 + (i++); b.mode = ''; b.mt = 0; b.stun = 0.6; b.cd = 1.2; b.cd2 = 3; b.vx = b.vz = 0;
      if (b.type === 'boss') { B.list.splice(k, 1); b.group.visible = b.shadow.visible = false; B.boss = null; G.boss = null; G.queue.unshift('boss'); }
    }
    for (const s of B.shots) { s.on = false; s.m.visible = false; }
    was = { id: hostId, m: matchId, until: nowS() + 45 };
    role = 'host'; N.isHost = true; N.active = false; N.waiting = false; N.mates.length = 0; world = null; queue = [];
    matchId = Date.now().toString(36).slice(-5) + N.myId.slice(0, 3); hostId = '';
    const ob = G.stage.objective;
    if (G.stage.phase === 'fight' && ob.kind !== 'boss' && ob.kind !== 'raid') { ob.kind = 'clear'; ob.label = 'Scrap every robot'; ob.goal = Math.max(ob.goal, 1); ob.progress = 0; }
    G.stage.marker = null;
    if (downT > 0) { downT = 0; revive(G.p); }
    SS.hud.banner('You are on your own', 'The host left: the wave is yours now');
  }

  /* ---------- the mates ---------- */
  function updateMates() {
    const list = N.mates;
    let n = 0;
    const seen = [];
    for (const o of others.values()) {
      const d = o.d;
      const inMatch = role === 'host' ? d && d.j === matchId : role === 'guest' && d && (o.id === hostId ? !!d.p : d.j === matchId);
      if (!inMatch || !d.p || !o.buf.length || o.quiet > WAIT_AT + 1) continue;
      let m = o.mate;
      if (!m) {
        m = o.mate = { id: o.id, name: o.name, color: COLORS[(hash(o.id) >> 4) % COLORS.length], x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, hp: 100, alive: true,
          downT: 0, weapon: 0, sliding: false, wallrun: 0, grappling: false, gx: 0, gy: 0, gz: 0, shotSeq: 0, ads: false, reloading: false, paused: false };
        SS.emit('mateJoin', m);
      }
      const buf = o.buf, newest = buf[buf.length - 1].t, playT = Math.min(newest + EXTRA, clock + o.off + (role === 'guest' ? lead : 0) - DELAY);
      let i = buf.length - 1;
      while (i > 0 && buf[i - 1].t >= playT) i--;
      const b = buf[i].s, a = (buf[i - 1] || buf[i]).s, span = b[0] - a[0];
      let k = span > 0 ? Math.max(0, Math.min((playT - a[0]) / span, 1 + EXTRA / span)) : 1;
      if (Math.hypot(b[1] - a[1], b[3] - a[3]) > 6) k = 1;                 /* a respawn, not a sprint */
      m.x = a[1] + (b[1] - a[1]) * k; m.y = a[2] + (b[2] - a[2]) * k; m.z = a[3] + (b[3] - a[3]) * k;
      m.vx = b[4]; m.vy = b[5]; m.vz = b[6];
      m.yaw = a[7] + SS.angDiff(b[7], a[7]) * Math.min(1, k); m.pitch = a[8] + (b[8] - a[8]) * Math.min(1, k);
      const s = buf[buf.length - 1].s, was = m.alive;
      m.hp = s[9]; m.alive = !!s[10]; m.downT = s[11]; m.weapon = s[12];
      m.sliding = !!(s[13] & 1); m.grappling = !!(s[13] & 2); m.ads = !!(s[13] & 4); m.reloading = !!(s[13] & 8); m.paused = !!(s[13] & 16);
      m.wallrun = s[14]; m.gx = s[15]; m.gy = s[16]; m.gz = s[17]; m.shotSeq = s[18];
      if (was && !m.alive) SS.emit('mateDown', m);
      list[n] = m; seen.push(m); n++;
    }
    for (let i = 0; i < list.length; i++) if (i >= n || !seen.includes(list[i])) { const m = list[i]; if (!seen.includes(m)) SS.emit('mateLeave', m); }
    list.length = n;
    for (const o of others.values()) if (o.mate && !seen.includes(o.mate)) o.mate = null;
    if (role === 'host') N.active = n > 0;
  }

  /* ---------- every tick (play, title and game over) ---------- */
  N.update = function (dt) {
    clock += dt; snapT -= dt;
    if (!room) return;
    /* a silence counts only while this page is running: a stall of my own (a slow first frame, a sleeping laptop) is not theirs */
    const t = nowS(), real = Math.min(0.25, lastReal ? t - lastReal : 0);
    lastReal = t;
    for (const o of others.values()) o.quiet += real;
    hear();
    const G = SS.game, p = G.p, playing = G.mode === 'play' || G.mode === 'pause';
    if (role !== 'none' && (playing || G.mode === 'dying' || G.mode === 'over')) {
      const had = N.mates.length;
      updateMates();
      if (role === 'host' && had !== N.mates.length && SS.hud.toast && playing) {
        if (N.mates.length > had) SS.hud.toast(N.mates[N.mates.length - 1].name + ' joined your game', 3); else SS.hud.toast('Your mate left', 3);
      }
    }
    if (was && G.mode === 'play' && role === 'host') comeBack();
    if (role === 'guest' && playing) watchHost(p);
    else if (role === 'guest') { const h = others.get(hostId); if (!h) N.waiting = false; }
    if (playing) {
      readEvents();
      if (N.paused) p.safeT = Math.max(p.safeT, 0.25);
      if (supplyT > 0 && (supplyT -= dt) <= 0) supply();
      if (needSpawn && N.mates.length) { needSpawn = false; revive(N.mates.find((m) => m.id === hostId) || N.mates[0]); p.hp = 100; }
    }
    setNote(!playing ? '' : N.waiting ? 'Waiting for host' : N.isDown() ? 'You are down. Back in ' + Math.ceil(downT) + ' s' : '');
    publish();
  };

  function watchHost(p) {
    const h = others.get(hostId);
    const live = h && h.d && h.d.h && h.d.h.m === matchId;
    if (live && h.quiet < WAIT_AT) { N.waiting = false; gap = 0; return; }
    /* the host restarted: go along into the new run (after this tick has finished) */
    if (!live && hosting(h) && h.quiet < 0.5 && N.onJoin) {
      if (!moving) { moving = true; setTimeout(() => { moving = false; if (role === 'guest' && hosting(h)) N.onJoin(h.d.h.d, h.id); }, 0); }
      return;
    }
    /* both down ends the run: the host stops offering it */
    if (h && h.d && h.d.p && !h.d.p[10] && N.isDown()) { downT = 0; if (SS.game.onGameOver) SS.game.onGameOver(); return; }
    const left = !live && (!h || h.quiet < WAIT_AT);        /* closed the page or quit: no use waiting long */
    if (live) gap = h.quiet;
    else gap += Math.min(0.25, Math.max(0, nowS() - gapAt));
    gapAt = nowS();
    if (gap > (left ? LEFT_AT / 2 : WAIT_AT)) N.waiting = true;
    if (N.waiting) p.safeT = Math.max(p.safeT, 0.5);
    if (gap > (left ? LEFT_AT : ALONE_AT)) { gap = 0; takeOver(); }
  }
  let gap = 0, gapAt = 0, moving = false;

  /* ---------- on screen ---------- */
  function setNote(s) {
    if (!note || s === noteText) return;
    noteText = s; note.textContent = s; note.hidden = !s;
  }
  const HOW = 'Playing together needs both people signed in to the same account, or an invited guest. A shared link alone does not connect.';
  function el(tag, text, parent) { const e = document.createElement(tag); if (text) e.textContent = text; parent.appendChild(e); return e; }
  function drawLobby() {
    if (!lobbyEl) return;
    const list = Array.from(others.values()).sort((a, b) => (a.id < b.id ? -1 : 1));
    const loading = !!document.querySelector('button[data-diff][disabled]');
    const h = hostToJoin();
    const key = [gone, !!room, loading, h ? h.id + h.d.h.d : '', list.map((o) => o.id + (o.d && o.d.h ? 'h' : o.d && o.d.p ? 'p' : 'm')).join()].join('|');
    if (key === lobbyKey) return;
    lobbyKey = key;
    lobbyEl.textContent = ''; lobbyEl.hidden = false;
    el('b', 'Play together', lobbyEl);
    if (gone) { el('p', 'Nobody else can be seen from here. You can play solo.', lobbyEl); el('small', HOW, lobbyEl); return; }
    if (!room) { el('p', 'Looking for other players. No need to wait: pick a difficulty.', lobbyEl); el('small', HOW, lobbyEl); return; }
    if (!list.length) { el('p', 'Nobody else can be seen yet. No need to wait: pick a difficulty and they can join.', lobbyEl); el('small', HOW, lobbyEl); return; }
    el('p', 'You are ' + N.name + '. Here now:', lobbyEl);
    const ul = el('ul', '', lobbyEl);
    for (const o of list) el('li', o.name + (o.d && o.d.h ? ' (hosting)' : o.d && o.d.p ? ' (playing)' : ''), ul);
    if (h) {
      const b = el('button', loading ? 'Loading sounds' : 'Join ' + h.name + '\u2019s game (' + DIFFNAME[h.d.h.d] + ')', lobbyEl);
      b.type = 'button'; b.id = 'btn-join'; b.disabled = loading;
      b.addEventListener('click', () => { const j = hostToJoin(h.id); if (j && N.onJoin) N.onJoin(j.d.h.d, j.id); });
      el('small', 'A difficulty button starts your own separate game.', lobbyEl);
    } else el('small', 'The first to pick a difficulty hosts. The others get a Join button here.', lobbyEl);
  }
  /* the lobby also changes by the clock (a host gone quiet, sounds finished loading) */
  setInterval(() => { if (lobbyEl && SS.game.mode === 'menu') drawLobby(); }, 500);
})();

/* ---------- the 1v1 arena over the same "room" (contract 19.4). PRESENCE ONLY, both pages equal, nobody hosts. ----------
 *
 * Presence (under 2 KiB): my state { v, t (my clock, s), st 'menu'|'solo'|'duel', m match id, p my pose while in a match,
 * e { to: [[seq, kind, data]] } events not yet acknowledged, a { from: last seq taken }, k { peer: [their t, how long I held it] } }.
 * Events stay in e until the receiver's a covers them and are taken in order, so each arrives exactly once.
 * The shared clock of a match is the starter's (the one who challenged); k gives each page the offset to it.
 * With no room, or alone in it, nothing here touches the simulation: no Math.random, solo runs are unchanged. */
(function () {
  const SS = window.SS;
  if (SS.coop) return;

  const PROTO = 3;                /* 3: keys of the shared state are plain identifiers (the platform's rule for presence) */
  const K = (id) => 'p_' + String(id).replace(/[^A-Za-z0-9_-]/g, '_');
  const DELAY = 0.1;              /* the opponent is shown AT MOST this far behind the newest news of them; on a fast road */
  const DELAY_MIN = 0.04;         /* less when their news arrives evenly (o.back follows the measured unevenness, o.need) */
  const FAIR = 0.2;               /* s: an opponent shown later than this is said out loud, in the lobby and in the match */
  const SLOW_DELAY = 0.3, SLOW_EXTRA = 0.3;   /* lead: the same two for an opponent who only arrives over the shared database (js/link.js) */
  const EXTRA = 0.1;              /* and, when their next packet is late, carried on at most this long past it (never into a wall) */
  const PACE = 23, STEP = 0.78;   /* m/s and m a tick: no correction moves the opponent faster (a respawn is a cut) */
  const LIMIT = 2000;             /* bytes of JSON I send; the order's ceiling is 2 KiB */
  const QUIET = 3, GIVE_UP = 15, GONE = 6;      /* seconds without news: wait, win by default, the same for a closed page */
  const LEAD = 1.2;               /* from "accept" to the countdown, so that "start" has time to arrive */
  const ASK_LIFE = 30, FOE_COLOR = '#ff5a36';
  const NAMES = ['Rust', 'Bolt', 'Copper', 'Flint', 'Ash', 'Slate', 'Ember', 'Cobalt', 'Moss', 'Tin', 'Vale', 'Pike', 'Onyx', 'Wren', 'Juno', 'Dune'];
  const HOW = 'To get an opponent, open this page on a second device signed in to the same account, or invite a guest. A shared link alone connects nobody.';
  const NO_ARENA = 'The arena is not in this build yet.';
  const LENGTHS = [5, 7, 10];     /* kills that win a match, picked by the challenger */

  const nowS = () => performance.now() / 1000;
  const r2 = (v) => Math.round((v || 0) * 100) / 100;
  const r3 = (v) => Math.round((v || 0) * 1000) / 1000;
  const hash = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
  /* two players never share a name. From the two ids alone (both pages agree): when the list gives both the same one, the
     greater id takes the next. No `other`: the list's own pick */
  const slot = (id) => hash(id) % NAMES.length;
  const callsign = (id, other) => NAMES[(slot(id) + (other !== undefined && id > other && slot(id) === slot(other) ? 1 : 0)) % NAMES.length];
  let stale = false;              /* who is here has changed: the names want another look */
  /* name everybody. In a match: by the two of us only. In the lobby: in id order, each takes their own pick or the next free
     one, which for two players is the same rule */
  function rename() {
    stale = false;
    if (match) {
      match.foe.name = callsign(match.foe.id, N.myId); N.name = callsign(N.myId, match.foe.id);
      if (match.mate) match.mate.name = match.foe.name;
      return;
    }
    const ids = Array.from(others.keys()), used = new Set();
    if (N.myId !== 'me') ids.push(N.myId);
    for (const id of ids.sort()) {
      let k = slot(id);
      for (let n = 1; n < NAMES.length && used.has(k); n++) k = (k + 1) % NAMES.length;
      used.add(k);
      if (id === N.myId) N.name = NAMES[k]; else others.get(id).name = NAMES[k];
    }
  }

  let room = null, asked = false, gone = false, peers = [];
  const others = new Map();       /* peer id -> what I know about that player */
  const got = new Map();          /* peer id -> the last event of theirs I have taken (never forgotten) */
  const queues = new Map();       /* peer id -> [[seq, kind, data]] still to be acknowledged */
  let seq = 0, lastReal = 0;
  let match = null;               /* { foe, starter, m, phase 'waiting'|'arming'|'live'|'gone', at, spawn, mate, age, odd, me, them } */
  let challengeTo = null, challengeFrom = null, askAge = 0;
  let myLength = 0, sentLength = 0, askLength = 0;    /* match length: my pick, the one I sent, the one I was sent */
  let ask = null, askText = null, askHint = null, askYes = null, askNo = null, askKey = '', tell = '', tellT = 0, pick = null;
  let message = '', messageT = 0, lobbyKey = '', lobbyEl = null, yielded = false, note = null, noteText = '', drawT = 0, ending = false;
  let lagEl = null, lagText = '';

  const N = SS.net = {
    mode: 'solo', active: false, isHost: true, mates: [], myId: 'me', name: 'Scrapper', paused: false, waiting: false, bytes: 0,
    onDuel: null, onLeave: null,  /* main.js: start a match; go back to the title */
    lobby: { room: false, me: { id: 'me', name: 'Scrapper', state: 'menu' }, others: [], challengeFrom: null, challengeTo: null, message: '', loading: false, arena: false }
  };

  /* what the rest of the game asks of the net: in a duel there is no host, no guest and no "down but not out" */
  N.online = () => !!room;
  N.shared = () => N.mode === 'duel';
  N.die = () => N.mode === 'duel';                            /* duel.js looks after deaths and respawns */
  N.isDown = () => N.mode === 'duel' && SS.game.p.alive === false;
  N.guest = () => false; N.sendTo = () => false; N.focus = () => SS.game.p;
  N.targets = (ctx) => { ctx.targets = null; return null; };
  N.mirror = () => {}; N.downTick = () => {}; N.started = () => {}; N.joinable = () => null; N.hostId = () => '';
  N.prepare = () => quit('solo');                             /* a solo run is starting */
  N.leave = () => quit('leave');                              /* back to the title */

  /* ---------- the room (never waited for) ---------- */
  N.init = function () {
    if (asked) return;
    asked = true;
    lobbyEl = SS.$('lobby');
    note = document.createElement('div'); note.id = 'net-note'; note.hidden = true; note.setAttribute('aria-live', 'polite');
    (SS.$('game') || document.body).appendChild(note);
    buildAsk(); buildPick();
    lagEl = document.createElement('div'); lagEl.id = 'net-lag'; lagEl.hidden = true;
    (SS.$('game') || document.body).appendChild(lagEl);
    const none = (e) => { if (e && e.code) N.lastError = e.code; if (room) N.conn = 'lost'; else if (N.conn === 'asking') N.conn = 'refused'; gone = true; room = null; drawLobby(); };
    let p = null;
    if (window.claude && typeof window.claude.use === 'function') { try { p = window.claude.use('room'); } catch (e) { p = null; } }
    N.conn = p ? 'asking' : 'no-api'; N.askedAt = nowS();
    const start = (r) => {
      room = r;
      try {
        room.onPeers((ev) => { peers = (ev && ev.peers) || room.peers(); hear(); }, none);
        peers = room.peers();
      } catch (e) { console.warn('room: ' + e.message); }
      drawLobby();
    };
    if (!p) {
      /* lead: no Claude around this page (a copy of the game on a plain web host): the third road of js/link.js, a direct
         link between the two browsers. It starts when the player asks for it (wake): at load only for a page that was opened
         by an invitation (the address carries the room), else at the first press of PLAY 1v1. Until then there is no room,
         N.online() is false and the page reaches out to nobody */
      const D = SS.link && SS.link.hosted && SS.link.adapter ? SS.link.adapter() : null;
      if (D && D.canP2p) {
        N.conn = 'p2p';
        wake = (ask) => { if (!room && D.attachP2p(ask)) start(D); };
        wake(false);
        addEventListener('hashchange', () => wake(false));        /* an invitation pasted into the open tab */
        drawLobby();
        return;
      }
      none(); return;
    }
    drawLobby();
    /* lead: two roads to the other player behind one room-like adapter (js/link.js): the live room, and the shared database
       for a player on an account the room does not admit. Whichever answers first starts things; the other joins in later */
    const M = SS.link && SS.link.adapter ? SS.link.adapter() : null;
    if (!M) { Promise.resolve(p).then((r) => { if (!r) { none(); return; } N.conn = 'room'; start(r); }, none); return; }
    let left = 2;
    const got = (kind, x) => {
      left--;
      if (x) {
        if (kind === 'room') M.attachRoom(x); else M.attachDb(x);
        N.conn = M.kinds() || 'asking'; gone = false;
        if (room !== M) start(M); else { lobbyKey = ''; drawLobby(); }
      } else if (!left && room !== M) none();
    };
    Promise.resolve(p).then((r) => got('room', r), () => got('room', null));
    Promise.resolve(SS.link.ready).then((d) => got('db', d), () => got('db', null));
  };

  /* take in what the room says, stamped at the moment it came (the clock offset depends on that) */
  function hear() {
    const t = nowS();
    for (const o of others.values()) o.present = false;
    for (const q of peers) {
      if (q.sameTab) { if (q.peer !== N.myId) { N.myId = q.peer; stale = true; } continue; }
      const d = q.presence;
      if (!d || d.v !== PROTO) continue;
      let o = others.get(q.peer);
      if (!o) { o = { id: q.peer, name: callsign(q.peer), d: null, quiet: 0, rx: t, present: true, off: 0, rtt: 9, clk: [], poff: null, buf: [], back: DELAY, need: DELAY }; others.set(q.peer, o); stale = true; }
      o.present = true; o.slow = q.via === 'db';                  /* the room and the direct link ('p2p') are the fast roads */
      if (o.d && d.t <= o.d.t && o.d.t - d.t < 5) continue;         /* the same news again, or old news overtaken */
      o.d = d; o.quiet = 0; o.rx = t;
      const k = d.k && d.k[K(N.myId)];
      if (k) {                                                     /* my own stamp back: there and back again */
        const rtt = t - k[0] - k[1];
        if (rtt >= 0 && rtt < 3) {
          o.clk.push([rtt, d.t + rtt / 2 - t]); if (o.clk.length > 300) o.clk.shift();
          let best = o.clk[0];
          for (const c of o.clk) if (c[0] < best[0]) best = c;      /* the quickest round trip tells the time best */
          o.rtt = best[0]; o.off = best[1];
        }
      }
      if (match && match.foe === o && d.m === match.m && d.p) {
        const s = d.p, last = o.buf[o.buf.length - 1];
        if (!last || s[0] > last[0]) {
          o.buf.push(s); if (o.buf.length > 30) o.buf.shift();
          const est = s[0] - t;                                     /* their clock minus mine, late by the way here */
          o.poff = o.poff === null || Math.abs(est - o.poff) > 0.6 ? est : o.poff + (est - o.poff) * (est > o.poff ? 0.25 : 0.05);
          /* how old the news before this had grown when this arrived: the delay that would have had no gap. Peaks count at
             once and are forgotten over a second or two; a stall (a hidden tab, a freeze) is not the road's unevenness */
          const need = last ? t + o.poff - last[0] : 0;
          if (need > 0 && need < 0.4) o.need = need > o.need ? need : o.need + (need - o.need) * 0.02;
        }
      }
      const ack = d.a && d.a[K(N.myId)], mine = ack && queues.get(o.id);
      if (mine) while (mine.length && mine[0][0] <= ack) mine.shift();
    }
    for (const o of others.values()) {
      if (o.present || (match && match.foe === o)) continue;
      others.delete(o.id); queues.delete(o.id); stale = true;
      if (challengeTo === o.id) { challengeTo = null; say(o.name + ' left.'); }
      if (challengeFrom === o.id) challengeFrom = null;
    }
    if (stale) rename();
  }

  /* ---------- events ---------- */
  /* the kinds that come in bursts travel as lists, not objects: about half the bytes, so twice as many per message */
  const SHAPE = { hit: ['dmg', 'crit', 'weapon', 'x', 'y', 'z', 'fx', 'fz'], rocket: ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz'], boom: ['id', 'x', 'y', 'z'] };
  function pack(kind, d) {
    const f = SHAPE[kind];
    if (!f || Object.keys(d).some((k) => !f.includes(k))) return d;       /* an extra field: send it as it is */
    return f.map((k) => (d[k] === undefined ? null : d[k]));
  }
  function unpack(kind, d) {
    const f = SHAPE[kind];
    if (!f || !Array.isArray(d)) return d || {};
    const c = {};
    for (let i = 0; i < f.length; i++) if (d[i] !== null && d[i] !== undefined) c[f[i]] = d[i];
    return c;
  }
  function slim(d) {
    if (typeof d === 'number') return r3(d);
    if (!d || typeof d !== 'object') return d;
    if (Array.isArray(d)) return d.map(slim);
    const c = {};
    for (const k in d) c[k] = slim(d[k]);
    return c;
  }
  function post(to, kind, data) {
    if (!room) return false;
    let q = queues.get(to);
    if (!q) queues.set(to, q = []);
    q.push([++seq, kind, pack(kind, slim(data || {}))]);
    if (q.length > 600) q.shift();
    return true;
  }
  /* to the opponent. false when there is none */
  N.send = function (kind, data) {
    if (!match || match.phase === 'gone') return false;
    if (kind === 'rematch') match.me = true;
    return post(match.foe.id, kind, data);
  };
  function readEvents() {
    for (const o of others.values()) {
      const list = o.d && o.d.e && o.d.e[K(N.myId)];
      if (!list) continue;
      for (const e of list) {
        if (e[0] <= (got.get(o.id) || 0)) continue;
        got.set(o.id, e[0]);
        take(o, e[1], unpack(e[1], e[2]));
      }
    }
  }
  function take(o, kind, data) {
    const G = SS.game, foe = !!match && match.foe === o;
    if (kind === 'challenge') {
      if (match || (challengeFrom && challengeFrom !== o.id)) { if (!foe) post(o.id, 'decline'); return; }
      challengeFrom = o.id; askAge = 0; askLength = lengthOf(data && data.first);
      if (challengeTo === o.id && G.mode === 'menu' && N.myId > o.id) { challengeTo = null; N.duel.accept(o.id); }    /* we asked each other: one of us says yes */
      else if (SS.audio) SS.audio.play('ui');
    } else if (kind === 'accept') {
      if (challengeTo === o.id && !match && G.mode === 'menu') startAsStarter(o);
      else if (!foe) post(o.id, 'leave');                        /* they are waiting for a "start" that will not come */
      /* both pressed PLAY 1v1 at once and each said yes to the other: nobody would send "start". One of the two does */
      else if (match.phase === 'waiting' && !match.starter && N.myId > o.id) {
        match.starter = true; match.m = Date.now().toString(36).slice(-5) + N.myId.slice(0, 3);
        sendStart();
      }
    } else if (kind === 'decline') {
      if (challengeTo === o.id) { challengeTo = null; say(o.name + ' said not now.'); }
      if (challengeFrom === o.id) challengeFrom = null;
      if (foe && !match.mate) abandon(o.name + ' is not ready.');
    } else if (kind === 'start') {
      if (foe && !match.starter) {
        match.m = data.m; if (data.first) match.firstTo = lengthOf(data.first); match.spawn = data.spawn || [0, 1]; match.at = data.at - o.off; match.phase = 'arming'; match.me = match.them = false;
        N.sync = { rtt: o.rtt, off: o.off, spare: match.at - nowS(), late: 0 };
      }
    } else if (kind === 'leave') {
      if (foe && data.lost) {                                     /* they gave up waiting for me: no win on this side */
        const words = 'The duel ended: the connection to ' + o.name + ' was lost.';
        endMatch('lost'); if (N.onLeave) N.onLeave();
        say(words, 15); drawLobby();
        return;
      }
      if (foe) foeLeft();
      if (challengeFrom === o.id) challengeFrom = null;
      if (challengeTo === o.id) challengeTo = null;
    } else if (!foe) return;
    SS.emit('net', kind, data, o.id);
    if (kind === 'rematch' && foe) match.them = true;
    if (foe && match && match.mate && kind !== 'start' && kind !== 'leave' && kind !== 'challenge' && kind !== 'accept' && kind !== 'decline') {
      const D = SS.duel;
      if (D && D.onNet) { try { D.onNet(kind, data); } catch (e) { console.error('duel.onNet ' + kind + ':', e); } }
    }
  }

  /* ---------- challenge, start, leave ---------- */
  const loading = () => !!document.querySelector('button[data-diff][disabled]');
  const nameOf = (id) => { const o = others.get(id); return o ? o.name : 'Scrapper'; };
  function say(text, secs) { message = text; messageT = secs || 6; drawT = 0; }

  N.duel = {
    challenge(id, first) {
      const o = others.get(id);
      if (!o || match || SS.game.mode !== 'menu' || loading()) return false;
      if (first) N.length(first);
      if (!SS.duel) { say(NO_ARENA); drawLobby(); return false; }
      if (challengeFrom === id) return N.duel.accept(id);
      if (SS.audio) SS.audio.init();                             /* inside the click: the browser lets sound start */
      if (challengeTo && challengeTo !== id) post(challengeTo, 'decline');
      challengeTo = id; askAge = 0; message = '';
      sentLength = N.length();
      post(id, 'challenge', { first: sentLength }); drawLobby();
      return true;
    },
    accept(id) {
      const o = others.get(id);
      if (!o || challengeFrom !== id || match || loading()) return false;
      if (SS.game.mode !== 'menu') {                             /* a solo run, its pause or its end: back to the title first */
        if (!N.onLeave) return false;
        challengeFrom = null;                                    /* leaving must not decline the challenge I am taking */
        N.onLeave();
        challengeFrom = id;
      }
      closeSheets();
      if (!SS.duel) { say(NO_ARENA); post(id, 'decline'); challengeFrom = null; drawLobby(); return false; }
      if (SS.audio) SS.audio.init();
      if (SS.input && SS.input.requestLock) SS.input.requestLock();
      if (challengeTo && challengeTo !== id) post(challengeTo, 'decline');
      challengeFrom = challengeTo = null;
      newMatch(o, false);
      post(id, 'accept'); drawLobby();
      return true;
    },
    decline(id) {                                                /* also takes my own challenge back */
      if (challengeFrom !== id && challengeTo !== id) return false;
      post(id, 'decline');
      if (challengeFrom === id) challengeFrom = null; else challengeTo = null;
      drawLobby();
      return true;
    },
    leave() {
      if (ending || (!match && !(SS.duel && SS.duel.active))) return;
      quit('leave');
      if (N.onLeave) N.onLeave();
    },
    rematch() {
      if (SS.duel && SS.duel.rematch) { SS.duel.rematch(); return true; }
      return !!match && !match.me && N.send('rematch');
    }
  };

  function newMatch(o, starter) {
    match = { foe: o, starter, firstTo: starter ? sentLength || 7 : askLength || 7, m: '', phase: 'waiting', at: 0, spawn: [0, 1], mate: null, age: 0, odd: 0, me: false, them: false };
    o.buf.length = 0; o.poff = null; o.quiet = 0; o.back = o.need = DELAY;
    rename();
    /* load the arena now, in the second before the countdown: its robots go first, they belong to the title's yard */
    const W = SS.world;
    if (W.setLayout && SS.game.mode === 'menu') { SS.bots.clear(); SS.pickups.clear(); SS.props.clear(); W.setLayout('arena'); W.setZone(0); W.resetFlow(); }
  }
  /* two spawns as far apart as the arena has */
  function pickSpawns() {
    const l = SS.world.duel && SS.world.duel.spawns;
    if (!l || l.length < 2) return [0, 1];
    const i = (Math.random() * l.length) | 0;
    let j = i, far = -1;
    for (let n = 0; n < l.length; n++) { const d = Math.hypot(l[n].x - l[i].x, l[n].z - l[i].z); if (n !== i && d > far) { far = d; j = n; } }
    return [i, j];
  }
  function startAsStarter(o) {
    challengeTo = challengeFrom = null;
    newMatch(o, true);
    match.m = Date.now().toString(36).slice(-5) + N.myId.slice(0, 3);
    sendStart();
    drawLobby();
  }
  /* the starter's side of a first match and of a rematch */
  function sendStart() {
    match.spawn = pickSpawns();
    match.at = nowS() + Math.max(LEAD, Math.min(3, (match.foe.rtt < 3 ? match.foe.rtt : 0.5) * 1.5 + 0.6));
    match.phase = 'arming'; match.me = match.them = false;
    N.sync = { rtt: match.foe.rtt, off: 0, spare: match.at - nowS(), late: 0 };
    post(match.foe.id, 'start', { at: match.at, spawn: match.spawn, m: match.m, first: match.firstTo });
  }
  function makeMate(o, spawn) {
    const l = SS.world.duel && SS.world.duel.spawns, s = (l && l[spawn]) || { x: 0, y: -50, z: 0, yaw: 0 };
    return { id: o.id, name: o.name, foe: true, color: FOE_COLOR, x: s.x, y: s.y || 0, z: s.z, vx: 0, vy: 0, vz: 0, yaw: s.yaw || 0, pitch: 0,
      hp: 100, alive: true, downT: 0, weapon: 0, charge: 0, akimbo: false, sliding: false, wallrun: 0, grappling: false, gx: 0, gy: 0, gz: 0, shotSeq: 0,
      ads: false, reloading: false, paused: false };
  }
  /* the shared moment has come: both pages get here together */
  function begin() {
    const D = SS.duel, again = !!match.mate;
    if (N.sync) N.sync.late = nowS() - match.at;                  /* for tests: how far past the shared moment this page ticked */
    match.phase = 'live'; match.age = 0; match.odd = 0; match.foe.quiet = 0; match.me = match.them = false;
    if (again && D.active && D.state !== 'over') return;          /* a rematch that duel.js has already restarted by itself */
    const mine = match.spawn[match.starter ? 0 : 1], theirs = match.spawn[match.starter ? 1 : 0];
    if (!again) {
      match.mate = makeMate(match.foe, theirs);
      N.mode = 'duel'; N.active = true; N.mates.length = 0; N.mates.push(match.mate);
      SS.emit('mateJoin', match.mate);
    }
    N.waiting = false; N.paused = false; message = '';
    if (N.onDuel) N.onDuel({ foe: match.mate, spawn: mine });
    applyLength();
    drawLobby();
  }
  /* a match that never started: the title goes back to its yard */
  function abandon(why) {
    match = null; say(why); rename();
    if (SS.world.setLayout && SS.game.mode === 'menu') SS.game.resetAttract();
    drawLobby();
  }
  function endMatch(reason) {
    const was = match;
    match = null; ending = true; rename();
    N.mode = 'solo'; N.active = false; N.mates.length = 0; N.waiting = false; N.paused = false; setNote('');
    drawLag();
    try {
      if (was && was.mate) SS.emit('mateLeave', was.mate);
      if (SS.mates && SS.mates.clear) SS.mates.clear();
      if (SS.duel && SS.duel.active && SS.duel.end) SS.duel.end(reason);
    } finally { ending = false; }
    if (SS.game.duel) SS.game.duel.on = false;
  }
  /* I am going: to the title, or into a solo run */
  function quit(reason) {
    if (ending) return;
    if (challengeTo) { post(challengeTo, 'decline'); challengeTo = null; }
    if (challengeFrom) { post(challengeFrom, 'decline'); challengeFrom = null; }
    if (match) { if (match.phase !== 'gone') post(match.foe.id, 'leave'); endMatch(reason); }
    else if (SS.duel && SS.duel.active && SS.duel.end) { ending = true; try { SS.duel.end(reason); } finally { ending = false; } }
    N.mode = 'solo'; N.paused = false;
    drawLobby();
  }
  /* they are gone: the match is mine */
  function foeLeft() {
    if (!match || match.phase === 'gone') return;
    const name = match.foe.name, D = SS.duel;
    if (!match.mate) { abandon(name + ' left.'); return; }
    const over = !D || D.state === 'over';
    if (!over && D.score && !D.score.me && !D.score.foe) {       /* nothing was fought for: no '0 to 0' win, just the news */
      const news = 'Opponent left. ' + name + ' went before anyone scored.';
      endMatch('left'); if (N.onLeave) N.onLeave();
      say(news, 15); notice(news, 6); drawLobby();
      return;
    }
    const words = name + (over ? ' left.' : ' left. You win by default.');
    /* duel.js turns 'leave' into a walkover that stays up; anything less is ended with 'forfeit' */
    if (!over) {
      try {
        if (D.onNet) D.onNet('leave', {});
        if (D.state !== 'over' && D.end) D.end('forfeit');
      } catch (e) { console.error('duel forfeit:', e); }
    }
    N.waiting = false; N.mates.length = 0;
    if (SS.mates && SS.mates.clear) SS.mates.clear();
    say(words, 15);
    if (D && D.active && D.state === 'over') { match.phase = 'gone'; setNote(words); }   /* the result stays up until Leave */
    else { endMatch('forfeit'); if (N.onLeave) N.onLeave(); say(words, 15); setNote(''); drawLobby(); }
  }

  /* ---------- the opponent ---------- */
  /* where a late opponent has got to: straight on at their last speed, stopping short of anything solid */
  const ahead = { x: 0, y: 0, z: 0 };
  function carry(x, y, z, s, late) {
    const W = SS.world, dx = s[4] * late, dz = s[6] * late, len = Math.hypot(dx, dz);
    let go = len;
    if (len > 0.001 && W.raycast) {
      for (let h = 0.5; h < 1.5; h += 0.9) {
        const hit = W.raycast(x, y + h, z, dx / len, 0, dz / len, len + 0.5);
        if (hit) go = Math.min(go, Math.max(0, hit.t - 0.5));
      }
    }
    ahead.x = x + (len > 0.001 ? dx * go / len : 0); ahead.z = z + (len > 0.001 ? dz * go / len : 0); ahead.y = y + s[5] * late;
    if (W.resolveCircle) W.resolveCircle(ahead, 0.45, y + 0.6);
    const floor = W.heightAt ? W.heightAt(ahead.x, ahead.z) : 0;
    if (ahead.y < floor && y >= floor - 0.05) ahead.y = floor;
  }
  function updateFoe(dt) {
    const o = match.foe, m = match.mate, buf = o.buf;
    if (!buf.length) return;
    const DL = o.slow ? SLOW_DELAY : DELAY, EX = o.slow ? SLOW_EXTRA : EXTRA;
    /* on a fast road the delay is what the road needs, no more. It moves slowly, so their motion never visibly speeds up or
       stalls; the slow road keeps its own fixed delay */
    const want = SS.clamp(o.need * 0.9 + 0.005, DELAY_MIN, DL);
    o.back += want > o.back ? Math.min(want - o.back, 0.15 * dt) : -Math.min(o.back - want, 0.04 * dt);
    const back = o.slow ? DL : o.back;
    const newest = buf[buf.length - 1], due = nowS() + o.poff - back, playT = Math.min(newest[0], due);
    let i = buf.length - 1;
    while (i > 0 && buf[i - 1][0] >= playT) i--;
    const b = buf[i], a = buf[i - 1] || b, span = b[0] - a[0];
    let k = span > 0 ? Math.max(0, Math.min((playT - a[0]) / span, 1)) : 1;
    const cut = Math.hypot(b[1] - a[1], b[3] - a[3]) > 6 || (b[10] && !a[10]);
    if (cut) k = playT >= b[0] ? 1 : 0;                           /* a respawn, not a sprint */
    let tx = a[1] + (b[1] - a[1]) * k, ty = a[2] + (b[2] - a[2]) * k, tz = a[3] + (b[3] - a[3]) * k;
    const late = Math.min(EX, due - newest[0]);
    if (late > 0 && !cut && newest[10]) { carry(tx, ty, tz, newest, late); tx = ahead.x; ty = ahead.y; tz = ahead.z; }
    const dx = tx - m.x, dy = ty - m.y, dz = tz - m.z, d = Math.hypot(dx, dy, dz), most = Math.min(STEP, PACE * dt);
    const respawned = cut && d > 2;
    if (respawned || d > 8 || d <= most) { m.x = tx; m.y = ty; m.z = tz; }
    else { m.x += dx * most / d; m.y += dy * most / d; m.z += dz * most / d; }
    m.vx = b[4]; m.vy = b[5]; m.vz = b[6];
    const q = Math.min(1, k);
    m.yaw = a[7] + SS.angDiff(b[7], a[7]) * q; m.pitch = a[8] + (b[8] - a[8]) * q;
    const s = newest, was = m.alive;
    m.hp = s[9]; m.alive = !!s[10]; m.downT = s[11]; m.weapon = s[12];
    m.sliding = !!(s[13] & 1); m.grappling = !!(s[13] & 2); m.ads = !!(s[13] & 4); m.reloading = !!(s[13] & 8); m.paused = !!(s[13] & 16);
    m.wallrun = s[14]; m.gx = s[15]; m.gy = s[16]; m.gz = s[17]; m.shotSeq = s[18];
    m.charge = s[19] || 0; m.akimbo = !!(s[13] & 32);
    if (was && !m.alive) SS.emit('mateDown', m);
  }
  /* how late an opponent is seen here, in seconds: the way (half the quickest round trip) and the delay they are shown with.
     -1 until a few round trips have been timed */
  function behind(o) { return o && o.clk.length >= 2 ? o.rtt / 2 + (o.slow ? SLOW_DELAY : o.back) : -1; }
  const late = (s) => 'about ' + (Math.round(s * 10) / 10).toFixed(1) + ' s';
  /* added under the connection line of the lobby: can this duel be fair? */
  function verdict(list) {
    let out = '';
    for (const o of list) {
      const s = behind(o);
      if (s < 0) continue;
      out += s <= FAIR ? ' Delay to ' + o.name + ': low, fair to play.' : ' Delay to ' + o.name + ': ' + late(s) + '. TOO SLOW FOR A FAIR DUEL.';
    }
    return out;
  }
  /* and in the match, for as long as it is true (a little hysteresis, so that it does not blink) */
  function drawLag() {
    if (!lagEl) return;
    const up = match && match.mate && match.phase !== 'gone' && SS.game.mode === 'play' && !(SS.duel && SS.duel.state === 'over');
    const o = up ? match.foe : null, s = behind(o);
    N.behind = s < 0 ? null : Math.round(s * 1000);
    const text = s > (lagText ? FAIR - 0.03 : FAIR + 0.03) ? 'Slow link: you see ' + o.name + ' ' + late(s) + ' late' : '';
    if (text === lagText) return;
    lagText = text; lagEl.textContent = text; lagEl.hidden = !text;
  }
  function watchFoe(dt, real) {
    const o = match.foe, d = o.d;
    match.age += real;
    /* there, but no longer in this match (a reload, a "leave" that was lost) */
    match.odd = match.phase === 'live' && match.age > 4 && o.present && d && d.m !== match.m ? match.odd + real : 0;
    if (o.quiet > (o.present ? GIVE_UP : GONE) || match.odd > 3) {
      post(o.id, 'leave', { lost: true });                        /* should they come back, their match is over too */
      foeLeft(); return;
    }
    N.waiting = o.quiet > (o.present ? QUIET : 1.5);
    if (N.waiting) SS.game.p.safeT = Math.max(SS.game.p.safeT, 0.5);
    setNote(N.waiting ? 'Waiting for ' + o.name : '');
  }

  /* ---------- out ---------- */
  function presenceNow() {
    const G = SS.game, p = G.p, t = nowS();
    /* 'open': in a solo run, and still to be challenged (the toast reaches them there) */
    const d = { v: PROTO, t: r3(t), st: match ? 'duel' : G.mode === 'menu' ? 'menu' : 'open', m: match ? match.m : null, p: null, e: null, a: null, k: null };
    if (match && match.mate && G.mode === 'play') {
      const ws = G.ws || {}, hook = p.grappling && SS.grapple && SS.grapple.state, D = SS.duel;
      const flags = (p.sliding ? 1 : 0) | (p.grappling ? 2 : 0) | (ws.ads > 0.5 ? 4 : 0) | (ws.reload ? 8 : 0) | (N.paused ? 16 : 0) | (ws.akimbo ? 32 : 0);
      const down = p.alive === false;
      d.p = [d.t, r2(p.x), r2(p.y), r2(p.z), r2(p.vx), r2(p.vy), r2(p.vz), r2(p.yaw), r2(p.pitch), down ? 0 : Math.ceil(p.hp), down ? 0 : 1,
        down && D ? Math.ceil(D.respawnT || 0) : 0, ws.index || 0, flags, p.wallrun || 0,
        hook ? r2(hook.ax) : 0, hook ? r2(hook.ay) : 0, hook ? r2(hook.az) : 0, ws.shotSeq || 0, r2(ws.charge)];
    }
    let n = 0;
    for (const o of others.values()) {
      const g = got.get(o.id);
      if (g) (d.a || (d.a = {}))[K(o.id)] = g;
      if (o.d && n < 6) { (d.k || (d.k = {}))[K(o.id)] = [o.d.t, r3(t - o.rx)]; n++; }
    }
    let size = JSON.stringify(d).length + 8;
    for (const [to, q] of queues) {
      if (!q.length) continue;
      size += to.length + 6;
      let k = 0;
      while (k < q.length) { const s = JSON.stringify(q[k]).length + 1; if (size + s > LIMIT) break; size += s; k++; }
      if (k) (d.e || (d.e = {}))[K(to)] = q.slice(0, k);
    }
    N.bytes = size;
    return d;
  }
  function publish() {
    if (!room) return;
    try { const r = room.presence(presenceNow()); if (r && r.catch) r.catch((e) => { N.lastError = e && e.code; }); } catch (e) { N.lastError = e.message; }
  }

  /* lead: ONE button. Pressing PLAY 1v1 on both pages starts the match: a ready page takes any challenge that is waiting and
     challenges whoever sits on the title screen (two that ask each other are settled by the rule under 'challenge') */
  N.ready = false;
  let pairT = 0;
  let wake = null;                /* a hosted copy: starts the direct road (N.init), which waits for the player to ask */
  function pair() {
    if (!N.ready || !room) return;
    if (match) { N.ready = false; drawLobby(); return; }
    if (challengeFrom && others.get(challengeFrom)) { N.duel.accept(challengeFrom); return; }
    if (challengeTo) return;
    let best = null;
    for (const o of others.values()) if (o.present && o.d && o.d.st === 'menu' && (!best || o.id < best.id)) best = o;
    if (best) N.duel.challenge(best.id);
  }
  N.duel.quick = function (on) {
    if (wake) wake(true);                                        /* the first press makes the room; it also counts as "ready" */
    N.ready = on === undefined ? !N.ready : !!on;
    if (!N.ready && challengeTo) N.duel.decline(challengeTo);
    pairT = 0; lobbyKey = ''; pair(); drawLobby();
    return N.ready;
  };

  /* ---------- every tick (title, match, game over) ---------- */
  N.update = function (dt) {
    if (N.ready && (pairT -= dt) <= 0) { pairT = 0.4; pair(); }
    /* a silence counts only while this page is running: a stall of my own is not theirs */
    const t = nowS(), real = Math.min(0.25, lastReal ? t - lastReal : 0);
    lastReal = t;
    if (messageT > 0 && (messageT -= real) <= 0) message = '';
    if ((drawT -= real) <= 0 && SS.game.mode === 'menu') { drawT = 0.25; drawLobby(); }
    if (tellT > 0 && (tellT -= real) <= 0) tell = '';
    if (!room) { drawAsk(); return; }
    for (const o of others.values()) o.quiet += real;
    hear();
    applyLength();
    readEvents();
    applyLength();
    if ((challengeTo || challengeFrom) && (askAge += real) > ASK_LIFE) {
      if (challengeTo) { say(nameOf(challengeTo) + ' did not answer.'); post(challengeTo, 'decline'); challengeTo = null; }
      if (challengeFrom) challengeFrom = null;
    }
    if (match) {
      if (match.phase === 'waiting') {
        match.age += real;
        if (match.age > 10) { const n = match.foe.name; post(match.foe.id, 'leave'); abandon('No answer from ' + n + '.'); }
      }
      if (match && match.phase === 'arming' && t >= match.at) begin();
      if (match && match.mate && match.phase !== 'gone') {
        updateFoe(dt);
        watchFoe(dt, real);
        /* a rematch gets a shared countdown too: duel.js restarts each page as soon as it hears, a one-way trip apart, so both
           hold at "3" until the moment the starter names */
        if (match && match.starter && match.phase === 'live' && match.me && match.them) sendStart();
        if (match && match.phase === 'arming' && SS.duel && SS.duel.state === 'countdown') SS.duel.countdown = SS.bal('duel.countdown', 3);
      }
    }
    drawLag();
    drawAsk();
    publish();
  };

  /* ---------- on screen ---------- */
  function setNote(s) {
    if (!note || s === noteText) return;
    noteText = s; note.textContent = s; note.hidden = !s;
  }
  function el(tag, text, parent) { const e = document.createElement(tag); if (text) e.textContent = text; e.dataset.net = '1'; parent.appendChild(e); return e; }
  function button(text, parent, id, off, fn) {
    const b = el('button', text, parent);
    b.type = 'button'; if (id) b.id = id; b.disabled = off;
    b.addEventListener('click', fn);
    return b;
  }
  /* ---------- match length ---------- */
  function lengthOf(v) { return LENGTHS.indexOf(+v) >= 0 ? +v : 7; }
  /* N.length() reads my pick, N.length(n) sets it (5, 7 or 10) */
  N.length = function (v) {
    if (v !== undefined) { myLength = lengthOf(v); drawPick(); }
    return myLength || lengthOf(SS.bal ? SS.bal('duel.firstTo', 7) : 7);
  };
  /* duel.js starts every match at the balance table's number: the match's own length goes over it */
  function applyLength() {
    const D = SS.duel;
    /* only during a count-down, which every start and rematch goes through: a number set later (a test's) stands */
    if (!match || !match.mate || !D || !D.active || D.state !== 'countdown' || D.firstTo === match.firstTo) return;
    D.firstTo = match.firstTo;
    if (SS.game.duel) SS.game.duel.firstTo = match.firstTo;
  }
  function buildPick() {
    if (!lobbyEl || pick) return;
    pick = document.createElement('div'); pick.id = 'net-length'; pick.hidden = true;
    el('span', 'Your challenge: first to', pick);
    for (const n of LENGTHS) button(String(n), pick, 'btn-first-' + n, false, () => { if (SS.audio) SS.audio.play('ui'); N.length(n); });
    lobbyEl.insertAdjacentElement('afterend', pick);
  }
  function drawPick() {
    if (!pick) return;
    let free = false;
    for (const o of others.values()) if (o.present && o.d && o.d.st !== 'duel') free = true;
    pick.hidden = !free || !!match;
    const n = N.length();
    for (const b of pick.querySelectorAll('button')) b.setAttribute('aria-pressed', String(+b.textContent === n));
    /* the HUD's line under the lobby says the same number */
    const to = 'First to ' + n + ' kills.';
    for (const s of lobbyEl.querySelectorAll('small')) if (s.textContent !== to && /^First to \d+ kills\.$/.test(s.textContent)) s.textContent = to;
  }

  /* ---------- the toast: a challenge is seen (and answered) on whatever screen I am on ---------- */
  function buildAsk() {
    if (ask) return;
    ask = document.createElement('div'); ask.id = 'net-ask'; ask.hidden = true; ask.setAttribute('role', 'alert');
    askText = el('b', '', ask); askHint = el('small', '', ask);
    const row = el('div', '', ask);
    askYes = button('Accept', row, 'btn-toast-accept', false, () => { if (challengeFrom) N.duel.accept(challengeFrom); drawAsk(); });
    askNo = button('Decline', row, 'btn-toast-decline', false, () => { if (challengeFrom) N.duel.decline(challengeFrom); drawAsk(); });
    (SS.$('game') || document.body).appendChild(ask);
    /* a locked mouse cannot click: Y and N answer */
    addEventListener('keydown', (e) => {
      if (!challengeFrom || match || e.repeat || (e.code !== 'KeyY' && e.code !== 'KeyN')) return;
      e.preventDefault();
      (e.code === 'KeyY' ? askYes : askNo).click();
    });
  }
  function notice(text, secs) { tell = text; tellT = secs; drawAsk(); }
  /* sheets that would stay on top of the arena */
  function closeSheets() {
    for (const q of [['screen-how', 'btn-how-back'], ['screen-pause', 'btn-back']]) {
      const sheet = SS.$(q[0]), back = SS.$(q[1]);
      if (sheet && !sheet.hidden && back && !back.hidden) back.click();
    }
  }
  function drawAsk() {
    if (!ask) return;
    const from = !match && challengeFrom ? challengeFrom : '', run = SS.game.mode !== 'menu', busy = !!from && loading();
    const touch = !!(SS.input && SS.input.isTouch);
    const key = from ? from + '|' + askLength + '|' + run + '|' + busy + '|' + touch : tell;
    if (key === askKey) return;
    askKey = key;
    ask.hidden = !key;
    askYes.parentNode.hidden = !from;
    ask.classList.toggle('asks', !!from);
    if (!from) { askText.textContent = tell; askHint.textContent = ''; return; }
    askText.textContent = nameOf(from) + ' challenges you. First to ' + (askLength || 7) + '.';
    askHint.textContent = (run ? 'Accepting ends your solo run. ' : '') + (touch ? '' : 'Y accepts, N declines.');
    askYes.textContent = busy ? 'Loading sounds' : 'Accept'; askYes.disabled = busy;
  }

  /* N.lobby is the data (for hud.js); this also writes it into #lobby, until somebody else draws that box */
  /* one plain line on where the connection stands, for the lobby (the player reads it out when a duel does not start) */
  function diagnose(inGame) {
    const err = (N.lastError ? ' Last error: ' + N.lastError + '.' : '') + (SS.link && SS.link.db ? ' Slow link: ' + SS.link.state + (SS.link.avg ? ', ' + SS.link.avg + ' ms a message' : '') + (SS.link.fails ? ', ' + SS.link.fails + ' failed' : '') + '.' : '');
    if (N.conn === 'p2p') {                                      /* a copy on a plain web host: the direct link of js/link.js */
      const P = (SS.link && SS.link.p2p) || {}, s = P.state;
      return 'Connection: ' + (s === 'linked' ? 'direct link' + (P.rtt ? ', ' + P.rtt + ' ms' : '') + '. You are ' + N.name
        : s === 'waiting' ? 'ready, nobody else here yet' : s === 'full' ? 'none, this room is full'
        : s === 'down' ? 'the matching service does not answer' + (P.err ? ' (' + P.err + ')' : '')
        : s === 'blocked' ? 'the other player is there, but no direct link gets through'
        : s === 'unable' ? 'this browser cannot link directly' : s === 'off' ? 'none yet, PLAY 1v1 makes a room' : 'setting up') + '.';
    }
    if (N.conn === 'no-api') return 'Connection: this page is not open inside Claude, so it cannot reach anyone.';
    if (N.conn === 'asking') return 'Connection: asking Claude for the room (this can take up to a minute).';
    if (N.conn === 'refused') return 'Connection: Claude did not let this view in (signed out, or not invited to this game as an editor).' + err;
    if (N.conn === 'lost') return 'Connection: the room was lost.' + err;
    if (!room) return 'Connection: none.' + err;
    let live = false, all = 0, guests = 0, mine = null;
    try { live = !!room.connected(); } catch (e) { /* older platform */ }
    for (const q of peers) { all++; if (q.guest) guests++; if (q.sameTab) mine = q; }
    const road = N.conn === 'data' ? ' over the slow link (the other player is shown about half a second behind)' : N.conn === 'room+data' ? ' (fast room, and the slow link for players on other accounts)' : '';
    return 'Connection: ' + (live ? 'live' : 'not live yet') + road + '. In the room: ' + all + (all === 1 ? ' view' : ' views') + (guests ? ' (' + guests + ' guest)' : '') +
      ', ' + inGame + ' other running this game. You are ' + N.name + (mine && mine.guest ? ' (guest)' : '') + '.' + err;
  }

  function drawLobby() {
    const L = N.lobby, busy = loading();
    setTimeout(drawPick, 0);            /* after whoever draws the box has drawn it */
    const list = Array.from(others.values()).filter((o) => o.present && o.d).sort((a, b) => (a.id < b.id ? -1 : 1));
    const me = match ? 'duel' : SS.game.mode === 'menu' ? 'menu' : 'solo';
    const diag = diagnose(list.length);
    const delay = verdict(list);
    const key = [gone, !!room, busy, me, N.name, challengeFrom, challengeTo, message, !!SS.duel, list.map((o) => o.id + o.d.st).join(), diag, delay, N.ready].join('|');
    if (key === lobbyKey) return;
    lobbyKey = key;
    L.room = !!room; L.me = { id: N.myId, name: N.name, state: me }; L.others = list.map((o) => ({ id: o.id, name: o.name, state: o.d.st }));
    L.challengeFrom = challengeFrom; L.challengeTo = challengeTo; L.message = message; L.loading = busy; L.arena = !!SS.duel; L.diag = diag; L.ready = N.ready; L.conn = N.conn || '';
    L.diag += delay;
    SS.emit('lobby', L);
    if (!lobbyEl || yielded) return;
    const first = lobbyEl.firstElementChild;
    if ((SS.hud && SS.hud.ownsLobby) || (first && !first.dataset.net)) { yielded = true; return; }
    lobbyEl.textContent = ''; lobbyEl.hidden = false;
    el('b', '1v1 arena', lobbyEl);
    if (message) el('p', message, lobbyEl);
    if (!room) {
      el('p', gone ? 'No opponent can be reached from here. Solo play works as always.' : 'Looking for an opponent. No need to wait: pick a difficulty.', lobbyEl);
      el('small', HOW, lobbyEl); return;
    }
    if (!list.length) { el('p', 'Nobody else is here yet. No need to wait: pick a difficulty to play solo.', lobbyEl); el('small', HOW, lobbyEl); return; }
    el('p', 'You are ' + N.name + '. Here now:', lobbyEl);
    const ul = el('ul', '', lobbyEl);
    ul.className = 'duel-list';
    for (const o of list) {
      const li = el('li', '', ul), st = o.d.st;
      el('span', o.name + (st === 'open' ? ' (playing robots)' : st === 'duel' ? ' (in a duel)' : ''), li);
      if (st === 'duel' && challengeFrom !== o.id) continue;
      if (challengeFrom === o.id) {
        el('em', 'challenges you', li);
        button(busy ? 'Loading sounds' : 'Accept', li, 'btn-duel-accept', busy, () => N.duel.accept(o.id));
        button('Decline', li, 'btn-duel-decline', false, () => N.duel.decline(o.id));
      } else if (challengeTo === o.id) {
        el('em', 'waiting for an answer', li);
        button('Cancel', li, 'btn-duel-cancel', false, () => N.duel.decline(o.id));
      } else button(busy ? 'Loading sounds' : 'Challenge', li, '', busy, () => N.duel.challenge(o.id)).className = 'btn-duel';
    }
    el('small', 'First to ' + (SS.bal ? SS.bal('duel.firstTo', 7) : 7) + ' wins. A difficulty button starts a solo game.', lobbyEl);
  }
  /* the lobby also changes by the clock (sounds finished loading) when nothing is ticking */
  setInterval(() => { if (lobbyEl && SS.game.mode === 'menu') { drawLobby(); drawPick(); } drawAsk(); }, 500);
})();
