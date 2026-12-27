/* link.js (lead, 2026-12-25): ONE "room" for net.js, made of up to two roads between players.
 *   - the live room (claude.use('room')): fast, but it only admits devices signed in to the owner's account;
 *   - the shared database (claude.use('db')): about a quarter of a second a message, and it reaches a player on ANOTHER account
 *     who was invited as an editor. Each page keeps its state in duel/<tab id>_<lane> and listens to that collection.
 * A copy of the game on a plain web host (no Claude around the page) has neither; there a THIRD road takes their place:
 *   - the direct link: one data channel straight between the two browsers, a few milliseconds a message. See "the direct
 *     road" further down. Inside Claude it never starts and its library is never fetched.
 * net.js talks to SS.link.adapter() exactly as to the platform's room: presence(patch), peers(), onPeers(fn, onError),
 * connected(). Every player is known by an id of its page's own making, new with every page load and the same on every road;
 * a peer that only the database delivers carries via: 'db' (net.js then shows that opponent a little further in the past),
 * one on the direct link via: 'p2p'.
 * Nothing here touches the simulation: no Math.random, no game state. */
(function () {
  const SS = window.SS;
  const now = () => performance.now();
  const FAST_GAP = 140, SLOW_GAP = 2000;        /* ms between writes: in a match over this road, and otherwise (a heartbeat) */
  const STALE = 7000;                           /* ms without a change: that page is gone */
  const GONE = 4500;                            /* ms: a page missing from the list AND quiet this long is taken off at once (onSnap) */
  const LANES = 2;                              /* documents per page: one write at a time each */
  const L = SS.link = { db: null, state: 'asking', id: '', avg: 0, fails: 0, writes: 0, err: '', gap: 0, far: 0, M: null };

  function tabId() {
    let id = '';
    try { id = sessionStorage.getItem('scrapstorm.link.id') || ''; } catch (e) { /* no storage */ }
    if (!/^d[a-z0-9]{6,20}$/.test(id)) {
      const a = new Uint32Array(2);
      try { window.crypto.getRandomValues(a); } catch (e) { a[0] = (now() * 1000) >>> 0; a[1] = (Date.now() / 7) >>> 0; }
      id = 'd' + a[0].toString(36) + a[1].toString(36);
      try { sessionStorage.setItem('scrapstorm.link.id', id); } catch (e) { /* no storage */ }
    }
    return id;
  }
  /* lead: the player id is new with EVERY page load, on every road. net.js numbers its events from 1 on every load, and under
     an id that outlived the page the other player took them for news it had had already: after one reload no duel could be
     started. So a page that loads again is a new player, as it is in the platform's own room. What the tab keeps is
       - the id of the page before this one (L.was), only so that this page can clear away the documents that page may have
         left in the database (attachDb);
       - the tab id (L.tab), which only the direct road uses: it tells a host that the tab of a seat is back, not a third page */
  L.hosted = !(window.claude && typeof window.claude.use === 'function');       /* no Claude around this page: a copy on a plain web host */
  let was = '';
  try { was = sessionStorage.getItem('scrapstorm.link.last') || sessionStorage.getItem('scrapstorm.link.id') || ''; } catch (e) { /* no storage */ }
  L.tab = tabId();
  {
    const a = new Uint32Array(2);
    try { window.crypto.getRandomValues(a); } catch (e) { a[0] = (now() * 1000) >>> 0; a[1] = (Date.now() / 7) >>> 0; }
    L.id = 'd' + a[0].toString(36) + a[1].toString(36);
  }
  L.was = /^d[a-z0-9]{2,24}$/.test(was) && was !== L.id ? was : '';
  try { sessionStorage.setItem('scrapstorm.link.last', L.id); } catch (e) { /* no storage */ }
  const SESSION = Date.now();                   /* with n, the order of my writes */

  /* ---------- ask for the database, once ---------- */
  let ready;
  L.ready = new Promise((r) => { ready = r; });
  (function ask() {
    let q = null;
    if (window.claude && typeof window.claude.use === 'function') { try { q = window.claude.use('db'); } catch (e) { q = null; } }
    if (!q) { L.state = 'no-api'; ready(null); return; }
    Promise.resolve(q).then((db) => { L.db = db || null; L.state = db ? 'db' : 'refused'; ready(db || null); }, () => { L.state = 'refused'; ready(null); });
  })();

  /* ---------- the adapter ---------- */
  L.adapter = function () {
    if (L.M) return L.M;
    let room = null, db = null, roomPeers = [], gotFirst = false, unsub = null, ended = false;
    const mine = { dev: L.id };                 /* my presence, as net.js last set it */
    const handlers = [];                        /* [fn, onError] */
    const far = new Map();                      /* tab id -> { id, s, n, d, seen, live, peer } : pages the database shows */
    const lanes = [];
    const ME = Object.freeze({ peer: L.id, by: null, isMe: true, sameTab: true, kind: 'viewer', guest: false, presence: Object.freeze({}), updatedAt: Date.now(), via: 'me' });
    let list = Object.freeze([ME]);
    let seq = 0, lastWrite = 0, lastKey = '', backoff = 0, timer = 0, gapSum = 0, gapN = 0;
    let p2p = null, direct = null;              /* the direct road, and the one player it brings (a frozen peer, or null) */

    function build() {
      const out = [ME], ids = new Set([L.id]);
      for (const q of roomPeers) {
        if (q.sameTab || q.kind === 'agent') continue;
        const dev = q.presence && typeof q.presence.dev === 'string' ? q.presence.dev : '';
        if (!dev || ids.has(dev)) continue;     /* no state yet: not a player yet */
        ids.add(dev);
        out.push(Object.freeze({ peer: dev, by: q.by, isMe: q.isMe, sameTab: false, kind: 'viewer', guest: q.guest, presence: q.presence, updatedAt: q.updatedAt, via: 'room' }));
      }
      if (direct && !ids.has(direct.peer)) { ids.add(direct.peer); out.push(direct); }
      let n = 0;
      for (const f of far.values()) {
        if (!f.live) continue;
        n++;
        if (ids.has(f.id)) continue;            /* the room already brings this one, faster */
        ids.add(f.id); out.push(f.peer);
      }
      L.far = n;
      list = Object.freeze(out);
    }
    function changed() {
      build();
      const ev = { peers: list, joined: [], left: [], updated: [] };
      for (const h of handlers.slice()) { try { h[0](ev); } catch (e) { console.error('link listener failed:', e); } }
    }
    function allGone(e) {
      if (room || db || ended) return;
      ended = true;
      for (const h of handlers.slice()) { try { if (h[1]) h[1](e || { code: 'upstream_error', message: 'no road left' }); } catch (x) { /* theirs */ } }
    }

    /* ----- the database road: in ----- */
    function onSnap(snap) {
      const t = now(), first = !gotFirst;
      gotFirst = true;
      let any = false;
      const old = [], here = new Set();
      for (const doc of snap.docs) {
        const cut = doc.id.lastIndexOf('_'), id = cut > 0 ? doc.id.slice(0, cut) : '';
        const x = doc.exists ? doc.data() : null;
        if (id && x) here.add(id);
        if (!id || !x || typeof x.s !== 'number' || typeof x.n !== 'number' || !x.d || typeof x.d !== 'object') continue;
        if (id === L.id) continue;
        if (first && Date.now() - (x.at || 0) > 6 * 3600000) { old.push(doc.id); continue; }
        let f = far.get(id);
        if (!f) { f = { id, s: x.s, n: x.n, d: null, seen: 0, live: false, peer: null }; far.set(id, f); if (first) continue; }   /* what was already there proves nobody is */
        else if (x.s < f.s || (x.s === f.s && x.n <= f.n)) continue;                       /* the other lane, older */
        if (f.live && f.seen) { gapSum += t - f.seen; gapN++; if (gapN >= 20) { L.gap = Math.round(gapSum / gapN); gapSum = gapN = 0; } }
        f.s = x.s; f.n = x.n; f.d = x.d; f.seen = t; f.live = true;
        f.peer = Object.freeze({ peer: id, by: null, isMe: false, sameTab: false, kind: 'viewer', guest: false, presence: x.d, updatedAt: Date.now(), via: 'db' });
        any = true;
      }
      /* a page whose documents are gone is gone: it cleared them away as it left, or the page that followed it in its tab did.
         (Its own next write brings a page back, should the documents of a living one ever be cleared.)
         lead: only on an answer from the server (a cached list can lack documents that exist), and only for a page that has
         also been quiet for GONE ms: longer than the 2 s heartbeat, so a list that for any reason does not name every document
         can never make a living page blink out */
      if (!(snap.metadata && snap.metadata.fromCache)) for (const f of far.values()) if (f.live && !here.has(f.id) && t - f.seen > GONE) { f.live = false; any = true; }
      if (any) changed();
      if (first && old.length && db) for (const id of old.slice(0, 6)) { try { db.doc('duel/' + id).delete().catch(() => {}); } catch (e) { /* not mine to tidy */ } }
    }
    setInterval(() => {
      const t = now();
      let any = false;
      for (const f of far.values()) if (f.live && t - f.seen > STALE) { f.live = false; any = true; }
      if (any) changed();
    }, 1000);

    /* ----- the database road: out ----- */
    const farInMyMatch = () => { if (!mine.m) return false; for (const f of far.values()) if (f.live && f.d && f.d.m === mine.m && f.peer && list.indexOf(f.peer) >= 0) return true; return false; };
    function later(ms) { clearTimeout(timer); timer = setTimeout(pump, Math.max(20, ms)); }
    function pump() {
      if (!db) return;
      const t = now(), gap = (mine.p && farInMyMatch() ? FAST_GAP : SLOW_GAP) + backoff;
      const key = JSON.stringify([mine.st, mine.m, mine.e]);          /* a new state, match or event goes out at once */
      const urgent = key !== lastKey, since = t - lastWrite;
      if (!urgent && since < gap) { later(gap - since); return; }
      if (urgent && since < 70) { later(70 - since); return; }
      let lane = null;
      for (const l of lanes) if (!l.busy) { lane = l; break; }
      if (!lane) return;                                              /* the write in flight calls back here */
      lastKey = key; lastWrite = t; lane.busy = true;
      let body;
      try { body = JSON.parse(JSON.stringify({ s: SESSION, n: ++seq, at: Date.now(), d: mine })); } catch (e) { lane.busy = false; return; }
      lane.ref.set(body).then(() => {
        lane.busy = false; L.writes++;
        L.avg = Math.round(L.avg ? L.avg * 0.9 + (now() - t) * 0.1 : now() - t);
        if (backoff) backoff = Math.max(0, backoff - 10);
        pump();
      }, (e) => {
        lane.busy = false; L.fails++; L.err = (e && e.code) || 'write';
        if (L.err === 'resource_exhausted') backoff = Math.min(2000, backoff * 2 + 150);
        if (L.err === 'revoked' || L.err === 'not_granted') { dropDb(e); return; }
        later(400 + backoff);
      });
      later(gap);
    }
    function dropDb(e) {
      db = null; L.state = 'db-lost';
      if (unsub) { try { unsub(); } catch (x) { /* gone */ } unsub = null; }
      for (const f of far.values()) f.live = false;
      changed(); allGone(e);
    }

    const M = L.M = {
      attachRoom(r) {
        room = r;
        try {
          r.onPeers((ev) => { roomPeers = (ev && ev.peers) || r.peers(); changed(); }, (e) => { room = null; roomPeers = []; changed(); allGone(e); });
          roomPeers = r.peers();
          const p = r.presence(mine); if (p && p.catch) p.catch(() => {});
        } catch (e) { console.warn('room: ' + e.message); }
        changed();
      },
      attachDb(d) {
        db = d;
        try {
          for (let i = 0; i < LANES; i++) lanes.push({ ref: d.doc('duel/' + L.id + '_' + i), busy: false });
          /* the page that was in this tab before this one had an id of its own and may not have got its documents cleared away
             as it left (a reload): they are cleared now, so that no reload leaves anything behind */
          if (L.was) {
            const left = ['diag/' + L.was];
            for (let i = 0; i < LANES; i++) left.push('duel/' + L.was + '_' + i);
            for (const path of left) { try { d.doc(path).delete().catch(() => {}); } catch (e) { /* nothing there */ } }
          }
          unsub = d.collection('duel').onSnapshot(onSnap, (e) => { L.err = (e && e.code) || 'listen'; dropDb(e); });
        } catch (e) { db = null; L.state = 'db-error'; L.err = e.message; return; }
        L.state = 'db-on';
        window.addEventListener('pagehide', () => { for (const l of lanes) { try { l.ref.delete().catch(() => {}); } catch (e) { /* closing */ } } });
        pump();
      },
      /* the third road, for a page with no Claude around it. It starts at once when the address carries an invitation
         (#r=CODE) and otherwise only when the player asks (ask: the first press of PLAY 1v1): until then the page reaches out
         to nobody and the library is not fetched. True when the road is running */
      attachP2p(ask) {
        if (!p2p && M.canP2p && (ask || CODE.test(location.hash || ''))) p2p = directRoad(mine, (peer) => { direct = peer; changed(); });
        return !!p2p;
      },
      kinds() { return room && db ? 'room+data' : room ? 'room' : db ? 'data' : p2p ? 'p2p' : ''; },
      presence(patch) {
        for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; }
        mine.dev = L.id;
        let r = null;
        if (room) { try { r = room.presence(Object.assign({ dev: L.id }, patch)); } catch (e) { r = null; } }
        if (db) pump();
        if (p2p) p2p.push();
        return r || Promise.resolve();
      },
      peers() { return list; },
      onPeers(fn, onError) {
        const h = [fn, onError];
        handlers.push(h);
        Promise.resolve().then(() => { if (handlers.indexOf(h) >= 0) { build(); try { fn({ peers: list, joined: list, left: [], updated: [] }); } catch (e) { console.error(e); } } });
        return () => { const i = handlers.indexOf(h); if (i >= 0) handlers.splice(i, 1); };
      },
      connected() {
        let live = false;
        if (room) { try { live = !!room.connected(); } catch (e) { live = false; } }
        return live || (!!db && gotFirst) || (!!p2p && p2p.up());
      }
    };
    /* may this page have the direct road at all? Only with no Claude around it; and a hand-stepped test page only when that
       test names a matching server, so that no other test ever reaches the public one */
    M.canP2p = L.hosted && !!(OPTS || !window.__SS_MANUAL);
    return M;
  };

  /* ---------- the direct road: two browsers, one data channel (lead's order of 2026-12-25) ----------
   * For a copy of the game on a plain web host, where window.claude.use is missing. Inside Claude nothing below runs and the
   * library (js/vendor/peerjs.min.js, PeerJS 1.5.5, MIT) is never fetched: the sandbox there forbids such links.
   * On a hosted page it starts when the player asks for it, not before: at load if the address carries an invitation, else at
   * the first press of PLAY 1v1 (M.attachP2p). A visitor who plays alone opens no connection and fetches no library.
   *
   * The room is a code in the address, #r=CODE, so the address bar IS the invitation. The first page to arrive registers the
   * name cod1v1-CODE-host with the matching service (the public PeerJS server, unless window.__P2P_OPTS names another one);
   * the second finds that name taken and dials it. From then on the two pages talk straight to each other and the matching
   * service is only needed again after a reload. The channel is unordered: late news never holds up newer news.
   *
   * On the wire, one JSON object a message:
   *   { k: 's', n, d }   my presence, the same object the other roads carry; at most about 30 a second, the highest n wins
   *   { k: 'pi', t } / { k: 'po', t }   a ping every second and its answer: the round trip for the lobby, and the sign of life
   *   { k: 'hi', dev, tab }   who is behind this connection (the caller says it on the one dial it keeps, the host answers)
   *   { k: 'full' }      to a third page: two players are here already      { k: 'bye' }   I am leaving
   * Nothing is left for the player to mend: tick() looks at every half-way state twice a second and moves it on. */
  const OPTS = window.__P2P_OPTS && typeof window.__P2P_OPTS === 'object' ? window.__P2P_OPTS : null;   /* tests: a local matching server */
  const P2P_GAP = 28;                           /* ms between two states at least: every frame at 30 frames a second (also one that
                                                   comes a little early), every other frame at 60 */
  const BEAT = 1000, SILENT = 5000;             /* a ping every second; five seconds of nothing and that page is gone */
  const BUSY = 20000;                           /* unless the line itself is seen to be alive: then the page is busy, and gets this long */
  const SEAT = 1500;                            /* heard from within this time: that player is plainly there */
  const REDIAL = 2000, REELECT = 6000;          /* the second page dials every 2 s; no host for 6 s and it tries to be the host */
  const PATIENT = 3;                            /* after this many rounds without an answer, go about it more slowly */
  const ICE_TIME = 15000;                       /* a dial that was answered gets this long to get through */
  const FULL_AGAIN = 5000;                      /* turned away as third: ask again this often, a seat may have come free */
  const GRACE = 4000;                           /* the matching service is "not reachable" when it has been away this long */
  const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';      /* no I, L, O, 0 or 1: a code can be read out loud */
  /* what the lobby shows (js/hud.js) and the connection line says (js/net.js). state: 'off' | 'joining' | 'waiting' | 'linked' |
     'full' | 'down' (the matching service cannot be reached) | 'blocked' (the other page is there, no link gets through) |
     'unable' (this browser cannot do it). log: the last steps, for whoever opens the console */
  const P = L.p2p = { state: 'off', role: '', code: '', url: '', rtt: 0, err: '', t0: 0, log: [], retry() {} };

  function randomWord(n, letters) {
    const a = new Uint8Array(64), most = 256 - (256 % letters.length);
    let s = '';
    for (let round = 0; s.length < n && round < 8; round++) {
      try { window.crypto.getRandomValues(a); } catch (e) { for (let i = 0; i < a.length; i++) a[i] = ((now() * 1000 + Date.now()) * (i + 7 + round)) & 255; }
      for (let i = 0; i < a.length && s.length < n; i++) if (a[i] < most) s += letters[a[i] % letters.length];   /* every letter as likely as any other */
    }
    return s;
  }
  const CODE = /(?:^#|&)r=([A-Za-z0-9]{4,24})(?:&|$)/;    /* an invitation: the room's code in the address */
  /* the code in the address; without one a new code is made and written there, so that the address can be passed on as it is */
  function roomCode(keep) {
    const m = CODE.exec(location.hash || '');
    let code = m ? m[1].toUpperCase() : '';
    if (!code) {
      code = keep || randomWord(8, LETTERS);
      try { history.replaceState(history.state, '', '#r=' + code); } catch (e) { try { location.hash = 'r=' + code; } catch (x) { /* an address that cannot be written */ } }
    }
    return code;
  }

  function directRoad(mine, show) {
    const T0 = now();
    let Peer = null, loading = false, peer = null, role = '', dead = false, full = false;
    let link = null;                            /* the connection in use: { c, out, at (made, then taken), rx, heard, n, dev, tab, hi, open, ans, settled } */
    let pend = [];                              /* connections that are not it (yet): my own dials, and callers who have not said 'hi' */
    let seq = 0, lastTx = 0, txTimer = 0, lastBeat = 0;
    /* every wait below is counted on clk: this page's own running time in ms, at most a second a tick. A stall of my own (a
       long frame, a sleeping tab) must not look like the other page's silence: its mail is still waiting to be read then */
    let clk = 0, lastTick = T0;
    let missing = 0, nextDial = 0, rounds = 0;  /* the second page: since when there is no link, when to dial next, elections without one */
    let nextSig = 0, wait = 0, sigAt = 0, lastUp = 0;     /* the matching service: when to try again, the pause before that, when it was last asked, when it last answered */
    let seen = -1e9, stuck = 0, stuckAt = 0;    /* when another page last showed itself; calls that were answered and got nowhere, and since when */
    const pings = [], names = new Set();        /* names: the ones I have dialled under (a host must not answer its own old calls) */
    const note = (what) => { P.log.push([Math.round(now() - T0), what]); if (P.log.length > 80) P.log.shift(); };
    const hostName = () => 'cod1v1-' + P.code + '-host';
    const answered = (q) => !!(q.c.peerConnection && q.c.peerConnection.remoteDescription);
    /* registered, as far as can be told. After a reconnect the service may say nothing at all (it still knew this page),
       so an open socket counts as well: _wsOpen is the vendored library's own test */
    const sigUp = () => !!peer && !peer.destroyed && !peer.disconnected && (peer.open || !!(peer.socket && peer.socket._wsOpen && peer.socket._wsOpen()));
    const slower = () => { wait = Math.min(8000, wait ? wait * 2 : 1000); nextSig = clk + wait; };
    /* is the line itself alive? The browser keeps testing it by itself, also while the page at the other end is too busy to
       write (a long frame, a question the browser asks). Then silence means "busy", for a while, not "gone" */
    const wired = (q) => { const pc = q.c.peerConnection, s = pc && pc.iceConnectionState; return s === 'connected' || s === 'completed'; };
    const quiet = (q) => clk - q.rx > (wired(q) ? BUSY : SILENT);
    const soon = () => setTimeout(tick, 0);

    P.code = roomCode('');
    P.url = location.href.split('#')[0] + '#r=' + P.code;
    P.t0 = Math.round(T0);                      /* the times in P.log count from here (ms since the page began to load) */

    /* ----- what the lobby is told ----- */
    function set() {
      const t = clk;
      if (sigUp()) lastUp = t;
      let s;
      if (dead) s = 'unable';
      else if (link && link.hi) s = 'linked';
      else if (full) s = 'full';
      else if (!Peer) s = P.err === 'library' ? 'down' : 'joining';
      else if (t - lastUp > GRACE) s = 'down';
      else if (!role || !sigUp()) s = 'joining';
      /* the other page keeps calling (or keeps answering) and no call gets through: the networks between us refuse */
      else if (stuck >= 2 && seen > stuckAt && t - seen < 20000) s = 'blocked';
      else s = 'waiting';
      P.role = role;
      if (s !== P.state) { P.state = s; note(s); }
    }

    /* ----- one connection ----- */
    function send(q, m) {
      const c = q && q.c;
      if (!c || !c.open) return false;
      try { c.send(m); return true; } catch (e) { return false; }
    }
    function hush(q) { try { q.c.close(); } catch (e) { /* gone already */ } }
    function forget(q) {                        /* out of the books first: closing tells 'close', and that must find nothing to do */
      const i = pend.indexOf(q);
      if (i >= 0) pend.splice(i, 1);
      hush(q);
    }
    function watch(c, out) {
      const q = { c, out, at: clk, rx: clk, heard: 0, n: 0, dev: '', tab: '', hi: false, open: false, ans: false, settled: false };
      pend.push(q);
      c.on('open', () => opened(q));
      c.on('data', (m) => heard(q, m));
      c.on('close', () => ended(q, 'closed'));
      c.on('error', (e) => { note('! link ' + ((e && e.type) || 'error')); if (!q.open) ended(q, 'failed'); });   /* an open one tells 'close' itself */
      /* a page that was asleep wakes to a heap of old calls: only the newest few are worth an answer */
      const same = pend.filter((o) => o.out === out);
      while (same.length > (out ? 3 : 4)) forget(same.shift());
      return q;
    }
    function take(q) {
      const i = pend.indexOf(q), old = link;
      if (i >= 0) pend.splice(i, 1);
      link = q; q.rx = q.at = clk; lastBeat = -BEAT; pings.length = 0; P.rtt = 0;
      if (old && old !== q) hush(old);
      if (q.out) for (const o of pend.slice()) if (o.out) forget(o);          /* my other dials: the first one through is the link */
    }
    function opened(q) {
      q.open = true; q.rx = clk;
      if (!q.out) return;                       /* a caller: it says 'hi' on the one dial it keeps */
      if (link || role !== 'guest') { forget(q); return; }
      take(q);
      send(q, { k: 'hi', dev: L.id, tab: L.tab });
    }
    function ended(q, why) {
      if (q === link) { lost(why); return; }
      const i = pend.indexOf(q);
      if (i < 0) return;
      pend.splice(i, 1);
      if (!q.open && (q.ans || !q.out)) { if (!stuck) stuckAt = clk; stuck++; note('a call got nowhere (' + why + ')'); }
      hush(q);
      set();
    }
    function lost(why) {
      const q = link;
      if (!q) return;
      link = null; hush(q);
      pings.length = 0; P.rtt = 0; stuck = 0;
      missing = clk; nextDial = 0;
      note('lost: ' + why);
      show(null); set(); soon();
    }
    /* a caller has said who it is and there is a seat */
    function greet(q, dev, tab) {
      if (link && link.dev !== dev) show(null);                               /* the player that was shown is not this one */
      take(q);
      q.hi = true; q.dev = dev; q.tab = tab; full = false; stuck = 0; rounds = 0;
      send(q, { k: 'hi', dev: L.id });
      note('linked to ' + dev);
      push(true); set();
    }
    function refuse(q, why) {
      q.settled = true;
      send(q, { k: 'full' }); note(why);
      setTimeout(() => forget(q), 600);         /* the word needs a moment to leave */
    }
    /* two players only: is there a seat for this caller? old: what asking the seat's own connection has shown ('alive' or
       'dead'), if it was asked */
    function seat(q, dev, tab, old) {
      const was = link, same = !!tab && !!was && tab === was.tab;
      if (!was || old === 'dead') { greet(q, dev, tab); return; }
      /* a third page is told so and let go: at once while the player in the seat is plainly there (heard a moment ago, or
         busy but with a living line), else after asking */
      if (old === 'alive' || (!old && !same && (clk - was.rx < SEAT || wired(was)))) { refuse(q, same ? 'a copy of the tab that is here: turned away' : 'a third page: turned away'); return; }
      /* ask the seat's own connection. The tab that holds the seat may be back on a new connection after a reload: then the
         old page is dead and answers nothing, and the seat is this caller's. A page that answers keeps its seat */
      const mark = was.heard;
      q.settled = true;
      send(was, { k: 'pi', t: null });
      setTimeout(() => {
        if (pend.indexOf(q) < 0 || !q.open) return;
        q.settled = false;
        seat(q, dev, tab, link !== was ? '' : was.heard > mark ? 'alive' : 'dead');
      }, 700);
    }
    function heard(q, m) {
      if (!m || typeof m !== 'object') return;
      const t = clk, k = m.k;
      q.rx = t; q.heard++;
      if (k === 'pi') { send(q, { k: 'po', t: m.t }); return; }
      if (k === 'po') {
        if (q !== link || typeof m.t !== 'number') return;
        /* the quickest of the last eight: the time a busy page takes to look at its mail is not distance */
        pings.push(now() - m.t); if (pings.length > 8) pings.shift();
        P.rtt = Math.max(1, Math.round(Math.min.apply(null, pings)));
        return;
      }
      if (k === 'bye') { if (q === link) lost('left'); else forget(q); return; }
      if (k === 'full') {
        if (!q.out) return;
        if (q === link) { link = null; pings.length = 0; P.rtt = 0; }
        forget(q);
        if (!full) note('turned away: the room is full');
        full = true; missing = t; nextDial = t + FULL_AGAIN;
        set();
        return;
      }
      const dev = k === 'hi' ? m.dev : k === 's' && m.d ? m.d.dev : '';
      if (typeof dev !== 'string' || !/^d[a-z0-9]{2,24}$/.test(dev) || dev === L.id) return;
      if (q !== link) {
        /* not for: a dial I have given up, a caller whose case is settled or being looked into, news before the 'hi' */
        if (q.out || q.settled || k !== 'hi') return;
        seen = t;
        seat(q, dev, typeof m.tab === 'string' ? m.tab : '', '');
        return;
      }
      if (!q.hi) {                              /* the host's first word on the dial I kept */
        q.hi = true; q.dev = dev; full = false; stuck = 0; rounds = 0;
        note('linked to ' + dev);
        push(true); set();
      } else if (dev !== q.dev) return;
      else if (k === 'hi' && !q.out) send(q, { k: 'hi', dev: L.id });         /* asked again: answered again */
      if (k === 's' && typeof m.n === 'number' && m.n > q.n && m.d && typeof m.d === 'object') {
        q.n = m.n;                              /* news overtaken on the way is dropped here */
        show(Object.freeze({ peer: dev, by: null, isMe: false, sameTab: false, kind: 'viewer', guest: false, presence: m.d, updatedAt: Date.now(), via: 'p2p' }));
      }
    }

    /* ----- my state, out ----- */
    function push(atOnce) {
      if (!link || !link.hi) return;
      const t = now(), since = t - lastTx, ch = link.c.dataChannel;
      const held = !!ch && ch.bufferedAmount > 16000;        /* the line is backed up: what waits there is old already, add nothing */
      if (held || (since < P2P_GAP && !atOnce)) {
        /* too soon after the last one. The game's next tick brings a newer state and sends that, fresh; the timer is only
           there so that the last word of a game that has stopped ticking still goes out */
        if (!txTimer) txTimer = setTimeout(() => { txTimer = 0; push(false); }, held ? P2P_GAP : Math.max(4, P2P_GAP * 1.5 - since));
        return;
      }
      if (txTimer) { clearTimeout(txTimer); txTimer = 0; }
      lastTx = t;
      send(link, { k: 's', n: ++seq, d: mine });
    }

    /* ----- the matching service: who is the host ----- */
    function drop() {
      const old = peer, was = link;
      peer = null;                              /* whatever it still has to say finds nobody listening */
      for (const q of pend.splice(0)) hush(q);
      if (was) { link = null; pings.length = 0; P.rtt = 0; hush(was); show(null); }
      if (old) { try { old.destroy(); } catch (e) { /* half made */ } }
    }
    function make(id) {
      sigAt = clk;
      try { return OPTS ? new Peer(id, Object.assign({}, OPTS)) : new Peer(id); } catch (e) { P.err = 'start'; note('! ' + ((e && e.message) || e)); slower(); return null; }
    }
    function wire(me) {
      me.on('connection', (c) => {
        /* not mine to answer: a call to a name I have given up, and a call of my own from before I became the host
           (the matching service keeps calls to an absent name for five seconds and hands them to whoever takes it) */
        if (peer !== me || names.has(c.peer)) { try { c.close(); } catch (e) { /* gone */ } return; }
        seen = clk; watch(c, false);
      });
      me.on('disconnected', () => { if (peer !== me) return; note('matching service lost'); set(); });
      me.on('close', () => { if (peer !== me) return; note('closed'); drop(); set(); });        /* the library gave it up: tick() starts over */
      me.on('error', (e) => { if (peer === me) trouble(e); });
    }
    function elect() {
      drop();
      role = ''; full = false;
      const me = peer = make(hostName());
      if (!me) return;
      note('asking to host ' + P.code);
      me.on('open', () => { if (peer !== me) return; role = 'host'; wait = 0; P.err = ''; rounds = 0; note('host'); set(); });
      wire(me);
    }
    function beGuest() {
      drop();
      role = 'guest'; missing = clk; nextDial = clk + REDIAL; rounds++;   /* the first dial goes out when the service has let me in */
      const name = 'cod1v1-' + P.code + '-' + randomWord(10, 'abcdefghjkmnpqrstuvwxyz23456789');
      names.add(name);
      const me = peer = make(name);
      if (!me) return;
      me.on('open', () => { if (peer !== me) return; wait = 0; P.err = ''; note('second page'); if (!link) { dial(); nextDial = clk + REDIAL; } set(); });
      wire(me);
    }
    function dial() {
      if (!sigUp()) return;
      let c = null;
      try { c = peer.connect(hostName(), { reliable: false, serialization: 'json' }); } catch (e) { c = null; }
      if (c) { watch(c, true); note('dial'); }
    }
    function trouble(e) {
      const type = (e && e.type) || 'error';
      note('! ' + type);
      if (type === 'unavailable-id') {
        if (role === 'guest') { slower(); return; }           /* my own random name, taken: tick() makes another */
        seen = clk;                             /* the room's name is held: by the other player, or by a seat not yet cleared */
        if (link && link.hi) { nextSig = clk + 10000; return; }             /* linked all the same: nothing to mend now */
        beGuest();
        return;
      }
      if (type === 'peer-unavailable') {        /* the name I dial is not registered (any more): those dials are dead */
        for (const q of pend.slice()) if (q.out && !answered(q)) forget(q);
        return;
      }
      if (type === 'browser-incompatible') { dead = true; P.err = 'browser'; set(); return; }
      if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') { P.err = type; slower(); set(); return; }
      if (type !== 'webrtc' && type !== 'disconnected') P.err = type;        /* those two are one call's own trouble: the next may do better */
    }
    function load() {
      loading = true;
      const s = document.createElement('script');
      s.src = 'js/vendor/peerjs.min.js'; s.async = true;
      s.onload = () => { loading = false; Peer = window.Peer || null; if (Peer) { P.err = ''; wait = 0; nextSig = 0; lastUp = clk; note('library'); tick(); } else { P.err = 'library'; slower(); set(); } };
      s.onerror = () => { loading = false; s.remove(); P.err = 'library'; note('! library'); slower(); set(); };
      document.head.appendChild(s);
    }

    /* ----- twice a second: whatever is half done is moved on ----- */
    function tick() {
      const real = now();
      clk += Math.min(1000, Math.max(0, real - lastTick)); lastTick = real;
      const t = clk;
      if (dead) return;
      if (link) {
        if (quiet(link)) lost('silent');
        else if (!link.hi && t - link.at > 8000) lost('no welcome');          /* it answers pings and never says who it is */
        else if (t - lastBeat >= BEAT - 60) {
          lastBeat = t;
          send(link, { k: 'pi', t: Math.round(real * 10) / 10 });
          if (link.out && !link.hi) send(link, { k: 'hi', dev: L.id, tab: L.tab });
        }
      }
      for (const q of pend.slice()) {
        if (!q.ans && q.out && answered(q)) { q.ans = true; seen = t; }
        if (q.open ? t - q.rx > SILENT : t - q.at > (q.out && !q.ans ? REELECT + 1000 : ICE_TIME)) ended(q, 'expired');
      }
      if (!Peer) { if (!loading && t >= nextSig) load(); set(); return; }
      if (!peer || peer.destroyed) { if (t >= nextSig) elect(); set(); return; }
      if (peer.disconnected) {
        if (t >= nextSig) { nextSig = t + Math.max(1000, wait); sigAt = t; note('matching service: again'); try { peer.reconnect(); } catch (e) { drop(); } }
        set(); return;
      }
      if (!sigUp() || !role) {                  /* asked, and no word back for twelve seconds: ask afresh */
        if (t - sigAt > 12000) { note('matching service: no answer'); slower(); if (role) { try { peer.disconnect(); } catch (e) { drop(); } } else drop(); }
        set(); return;
      }
      if (role === 'guest' && !link) {
        const going = pend.some((q) => q.out && q.ans);                       /* the host has answered: the link is on its way */
        const calm = rounds > PATIENT ? 3 : 1;
        if (full && t - missing > 2 * FULL_AGAIN + 2000) full = false;        /* no answer at all any more: that host is gone */
        if (full) { if (t >= nextDial) { nextDial = t + FULL_AGAIN; dial(); } }
        else if (!going && t - missing > REELECT * calm) { note('no host'); elect(); }
        else if (!going && t >= nextDial) { nextDial = t + REDIAL * calm; dial(); }
      }
      set();
    }

    P.retry = function () { wait = 0; nextSig = 0; nextDial = 0; rounds = 0; stuck = 0; if (full) { full = false; missing = clk; } lastUp = clk; note('retry'); tick(); };
    setInterval(tick, 500);
    addEventListener('pagehide', () => { if (link) send(link, { k: 'bye' }); });
    /* another invitation pasted into this tab changes only the part after the #: the page stays, the room changes */
    addEventListener('hashchange', () => {
      const code = roomCode(P.code);
      if (code === P.code) return;
      if (link) send(link, { k: 'bye' });
      P.code = code; P.url = location.href.split('#')[0] + '#r=' + code;
      note('room ' + code);
      drop(); role = ''; full = false; stuck = 0; rounds = 0; wait = 0; nextSig = 0; lastUp = clk;
      set(); tick();
    });
    P.state = 'joining'; note('start ' + P.code);
    tick();
    return { push: () => push(false), up: () => !!(link && link.hi) || sigUp() };
  }

  /* ---------- a few facts in diag/<tab id>, so that a connection that fails can be understood from afar ---------- */
  let last = '', sent = 0;
  setInterval(() => {
    if (!L.db || sent >= 14) return;
    const N = SS.net || {};
    const key = [N.conn || '', L.state, L.far, L.err, Math.round((L.gap || 0) / 100), SS.net && SS.net.mode].join('|');
    if (key === last) return;
    last = key; sent++;
    try {
      L.db.doc('diag/' + L.id).set({ conn: N.conn || '', link: L.state, far: L.far, avg: L.avg, gap: L.gap, writes: L.writes, fails: L.fails, err: L.err, mode: (SS.net && SS.net.mode) || '', at: Date.now() }).catch(() => {});
    } catch (e) { /* no diary */ }
  }, 4000);

  /* ---------- lead: a very small button on the title screen that shows the 1v1 map ----------
     The player, 2026-12-25: "add a super small button on the bottom right of the homescreen allowing me to see the new 1v1
     map". It walks the arena alone (a practice duel: nobody else, nothing counts; Pause and Quit lead back). It is made here,
     in the lead's own file, so that no package's file has to carry it. */
  (function peek() {
    const make = () => {
      const host = document.getElementById('screen-title');
      if (!host || document.getElementById('btn-arena-peek')) return;
      const b = document.createElement('button');
      b.type = 'button'; b.id = 'btn-arena-peek'; b.textContent = '1v1 map';
      b.title = 'Walk round the 1v1 arena alone';
      b.style.cssText = 'position:absolute;right:10px;bottom:max(10px,env(safe-area-inset-bottom));z-index:5;margin:0;padding:5px 8px;' +
        'font:600 10px/1 inherit;letter-spacing:.08em;text-transform:uppercase;color:#cfe9ff;background:rgba(10,12,22,.6);' +
        'border:1px solid rgba(207,233,255,.4);border-radius:4px;cursor:pointer;opacity:.75;width:auto;min-width:0;height:auto;min-height:0';
      b.addEventListener('mouseenter', () => { b.style.opacity = '1'; });
      b.addEventListener('mouseleave', () => { b.style.opacity = '.75'; });
      b.addEventListener('click', () => {
        const N = SS.net;
        if (N && typeof N.onDuel === 'function' && SS.game && SS.game.mode === 'menu') N.onDuel({ practice: true });
      });
      host.appendChild(b);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', make); else make();
  })();
})();
