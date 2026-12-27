'use strict';
/* Scrap Storm: shared helpers, saved settings, synthesized audio, and input (mouse, keys, touch, gamepad). */
(function () {
  const SS = window.SS = {};

  SS.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  SS.lerp = (a, b, t) => a + (b - a) * t;
  SS.rand = (a, b) => a + Math.random() * (b - a);
  SS.pick = (arr) => arr[(Math.random() * arr.length) | 0];
  SS.angDiff = (a, b) => {
    let d = (a - b) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  };
  SS.$ = (id) => document.getElementById(id);

  /* ---------- saved settings and best scores (one browser only) ---------- */
  SS.store = {
    get(k, d) {
      try { const v = localStorage.getItem('scrapstorm.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set(k, v) { try { localStorage.setItem('scrapstorm.' + k, JSON.stringify(v)); } catch (e) { /* storage may be off */ } }
  };
  SS.settings = Object.assign({ sens: 1, sound: true, music: true, autofire: 'touch', invert: false }, SS.store.get('settings', {}));
  if (!/^(touch|always|never)$/.test(SS.settings.autofire)) SS.settings.autofire = SS.settings.autofire === false ? 'never' : 'touch';
  SS.best = Object.assign({ chill: 0, normal: 0, hard: 0 }, SS.store.get('best', {}));
  SS.saveSettings = () => SS.store.set('settings', SS.settings);
  SS.saveBest = () => SS.store.set('best', SS.best);

  /* ---------- a tiny event bus: modules say what happened, other modules react ---------- */
  const subs = {};
  SS.on = function (name, fn) {
    (subs[name] || (subs[name] = [])).push(fn);
    return function () { const l = subs[name], i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
  };
  SS.emit = function (name, a, b, c, d, e, f, g, h) {          /* up to eight values (dmg and threat carry seven and five) */
    const l = subs[name];
    if (!l) return;
    for (let i = 0; i < l.length; i++) { try { l[i](a, b, c, d, e, f, g, h); } catch (err) { console.error('listener for "' + name + '" failed:', err); } }
  };

  /* ---------- shared game state: player.js, weapons.js and game.js each fill in their part ---------- */
  SS.game = {
    mode: 'menu', diff: 'normal', wave: 0, score: 0, kills: 0, shots: 0, hits: 0, streak: 0, mult: 1, comboT: 0, queue: [], boss: null,
    /* where the local player is looking; player.js refreshes it every tick */
    view: { fwd: { x: 0, y: 0, z: -1 }, rgt: { x: 1, y: 0, z: 0 }, upv: { x: 0, y: 1, z: 0 }, eye: { x: 0, y: 1.62, z: 0 }, zoom: 1, kick: 0 }
  };
})();
