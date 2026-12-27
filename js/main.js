'use strict';
/* Scrap Storm: start-up, menus, pause, game over and the frame loop. */
(function () {
  const SS = window.SS, $ = SS.$;
  const fatal = (msg) => { const f = $('fatal'); f.textContent = msg; f.hidden = false; };
  if (!window.THREE) { fatal('The 3D library did not load. Check the connection, then reload this page.'); return; }

  const G = SS.game, I = SS.input, A = SS.audio, W = SS.world, U = SS.hud, N = SS.net;
  const scr = { title: $('screen-title'), pause: $('screen-pause'), over: $('screen-over') };
  const canvas = $('view');
  let lastT = 0, deathT = 0, booted = false, touchShown = null, hintState = '';
  let retryBtn = null, overKeys = null, overAt = 0;

  function show(name) {
    for (const k in scr) scr[k].hidden = k !== name;
    $('hud').hidden = !(G.mode === 'play' || G.mode === 'pause' || G.mode === 'dying');
  }

  function bestLine() {
    const b = SS.best, parts = [];
    for (const k of ['chill', 'normal', 'hard']) if (b[k] > 0) parts.push(G.DIFFS[k].name + ' ' + b[k].toLocaleString('en-US'));
    $('best-line').textContent = parts.length ? 'Best scores: ' + parts.join('  /  ') : 'No high score yet. Go set one.';
  }

  function startGame(diff, joinId, again) {
    A.init(); A.musicStart(); A.duck(false);
    if (again) { if (!G.retryWave()) return; }
    else G.start(diff, joinId);
    show(null);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    try { canvas.focus({ preventScroll: true }); } catch (e) { /* focus is optional */ }
    I.requestLock();
    lastT = performance.now();
  }

  /* net.js: both pages of a duel reach this together */
  function startDuel(info) {
    A.init(); A.musicStart(); A.duck(false);
    G.startDuel(info);
    show(null);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    try { canvas.focus({ preventScroll: true }); } catch (e) { /* focus is optional */ }
    I.requestLock();
    lastT = performance.now();
  }
  const resultUp = () => N.mode === 'duel' && !!SS.duel && SS.duel.state === 'over';

  /* In a shared game pause is only a sheet over the view: the mode stays 'play', the world runs on for both and nothing hurts me. */
  function pause() {
    if (G.mode !== 'play' || N.paused || resultUp()) return;      /* the duel's result screen wants the mouse free */
    const shared = N.shared();
    if (shared) N.paused = true; else G.mode = 'pause';
    pauseSheet(shared);
    I.releaseLock(); I.resetTouches(); I.mouseFire = false;
    A.duck(true);
  }
  function pauseSheet(shared) {
    $('pause-title').textContent = shared ? 'Paused (the duel goes on)' : 'Paused';
    $('btn-resume').hidden = $('btn-quit').hidden = false; $('btn-back').hidden = true;
    $('btn-restart').hidden = shared;
    unsure();
    show('pause');
  }

  function resume() {
    if (G.mode !== 'pause' && !N.paused) return;
    G.mode = 'play'; N.paused = false;
    show(null);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    I.requestLock(); A.init(); A.duck(false);
    lastT = performance.now();
  }

  /* someone can join a paused host, and the last mate can leave a paused one: the two kinds of pause turn into each other */
  function pauseKind() {
    if (G.mode === 'pause' && N.shared()) { G.mode = 'play'; N.paused = true; pauseSheet(true); }
    else if (N.paused && !N.shared()) { N.paused = false; G.mode = 'pause'; pauseSheet(false); }
  }
  function handsOff() {
    I.moveX = I.moveY = I.lookX = I.lookY = 0;
    I.fire = I.ads = I.sprint = I.jumpHeld = I.slideHeld = I.grapple = false;
    I.endFrame();
  }

  function toTitle() {
    G.mode = 'menu';
    G.resetAttract();
    bestLine();
    show('title');
    I.releaseLock(); I.resetTouches();
    A.duck(true);
  }

  /* a solo run that has got somewhere is not thrown away by one press (mouse, pad or finger): Restart and Quit ask first and
     the second press does it. The ask lapses after a few seconds, or when the sheet is closed. Waves 1 and 2 lose nothing */
  const SURE_WAVE = 3;
  let sure = null, sureAt = 0, sureTimer = 0;
  function unsure() {
    if (!sure) return;
    clearTimeout(sureTimer);
    sure.firstElementChild.textContent = sure.dataset.label; sure.classList.remove('slab-hot'); sure.style.width = '';
    sure = null;
  }
  function askTwice(btn, act) {
    btn.addEventListener('click', () => {
      const atStake = G.mode === 'pause' && G.wave >= SURE_WAVE && !(SS.duel && SS.duel.active);
      if (atStake && sure !== btn) {
        unsure();
        sure = btn; sureAt = performance.now(); sureTimer = setTimeout(unsure, 4000);
        /* the button keeps its size, so nothing moves from under the pointer between the two presses */
        btn.style.width = btn.getBoundingClientRect().width + 'px';
        btn.dataset.label = btn.firstElementChild.textContent; btn.firstElementChild.textContent = 'Sure?'; btn.classList.add('slab-hot');
        return;
      }
      if (atStake && performance.now() - sureAt < 350) return;          /* a double click is one press */
      unsure(); act();
    });
  }

  function options() {
    $('pause-title').textContent = 'Options';
    $('btn-resume').hidden = $('btn-restart').hidden = $('btn-quit').hidden = true; $('btn-back').hidden = false;
    show('pause');
  }

  G.onGameOver = function () {
    if (N.die()) return;                 /* a mate is still up: down, not out */
    N.paused = false;
    show(null);
    G.mode = 'dying'; deathT = 1.4;
    A.play('over'); A.duck(true);
    I.releaseLock(); I.resetTouches(); I.mouseFire = false;
    U.reset();
  };

  function finishOver() {
    G.mode = 'over';
    const isBest = G.score > (SS.best[G.diff] || 0);
    if (isBest) { SS.best[G.diff] = G.score; SS.saveBest(); }
    $('over-line').textContent = 'The bots got you on wave ' + G.wave + ' of ' + G.DIFFS[G.diff].name + '. They are still out there.';
    $('over-score').textContent = G.score.toLocaleString('en-US');
    $('over-wave').textContent = String(G.wave);
    $('over-kills').textContent = String(G.kills);
    $('over-acc').textContent = (G.shots ? Math.round(G.hits / G.shots * 100) : 0) + '%';
    $('over-best').textContent = isBest && G.score > 0 ? 'New best score!' : 'Best on ' + G.DIFFS[G.diff].name + ': ' + (SS.best[G.diff] || 0).toLocaleString('en-US');
    const again = G.canRetry();
    retryBtn.hidden = !again;
    $('btn-again').classList.toggle('slab-main', !again);
    overKeys.hidden = I.isTouch || I.padActive;       /* a pad presses the highlighted button: R and Enter are no use to it */
    overKeys.textContent = (again ? 'Enter: try wave ' + G.wave + ' again. ' : 'Enter or ') + 'R: ' + (again ? 'new run.' : 'play again.');
    overAt = performance.now();
    show('over');
  }

  /* the game-over screen's extra button and its keys */
  function wireOver() {
    const fresh = $('btn-again'), row = fresh.parentNode;
    retryBtn = document.createElement('button');
    retryBtn.type = 'button'; retryBtn.id = 'btn-retry'; retryBtn.className = 'slab slab-main'; retryBtn.hidden = true;
    retryBtn.appendChild(document.createElement('b')).textContent = 'Try this wave again';
    row.insertBefore(retryBtn, fresh);
    overKeys = document.createElement('small'); overKeys.id = 'over-keys';
    row.insertAdjacentElement('afterend', overKeys);
    retryBtn.addEventListener('click', () => startGame(G.diff, undefined, true));
    addEventListener('keydown', (e) => {
      /* the beat after the screen comes up is deaf: a reload or a jump still being mashed must not skip it */
      if (G.mode !== 'over' || scr.over.hidden || e.repeat || e.ctrlKey || e.metaKey || e.altKey || performance.now() - overAt < 600) return;
      if (e.code === 'KeyR') { e.preventDefault(); startGame(G.diff); }
      else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && e.target.tagName !== 'BUTTON') { e.preventDefault(); startGame(G.diff, undefined, G.canRetry()); }
    });
  }

  function wire() {
    wireOver();
    document.querySelectorAll('[data-diff]').forEach((b) => b.addEventListener('click', () => startGame(b.dataset.diff)));
    N.onDuel = startDuel;
    N.onLeave = toTitle;
    SS.on('duel', (what) => { if (what === 'over') { if (N.paused) resume(); I.releaseLock(); I.mouseFire = false; } });
    $('btn-options').addEventListener('click', options);
    $('btn-back').addEventListener('click', () => { A.init(); A.play('ui'); show('title'); });
    $('btn-resume').addEventListener('click', resume);
    askTwice($('btn-restart'), () => startGame(G.diff));
    askTwice($('btn-quit'), toTitle);
    $('btn-again').addEventListener('click', () => startGame(G.diff));
    $('btn-menu').addEventListener('click', toTitle);
    $('btn-pause').addEventListener('click', pause);

    const s = SS.settings;
    const sens = $('set-sens'), snd = $('set-sound'), mus = $('set-music'), af = $('set-autofire'), inv = $('set-invert');
    sens.value = s.sens; snd.checked = s.sound; mus.checked = s.music; af.value = s.autofire; inv.checked = s.invert;
    const save = () => {
      s.sens = +sens.value || 1; s.sound = snd.checked; s.music = mus.checked; s.autofire = af.value; s.invert = inv.checked;
      SS.saveSettings(); A.applySettings();
    };
    [sens, snd, mus, af, inv].forEach((n) => n.addEventListener('input', save));

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { pause(); if (N.online()) startHidden(); } else stopHidden();
    });
    addEventListener('blur', () => { if (!I.isTouch) pause(); });
  }

  /* Tests set window.__SS_MANUAL: then nothing runs by itself and they call SS.step(dt) and SS.draw(). */
  const MANUAL = !!window.__SS_MANUAL;
  SS.step = function (dt) { tick(dt, dt, false); };
  const gunScene = () => ((G.mode === 'play' || G.mode === 'pause') && !N.isDown() ? SS.vm.scene : null);
  SS.draw = function () { W.render(gunScene(), SS.vm.cam); };

  /* A hidden tab gets no animation frames, which would freeze the other player's world. A worker's clock is not slowed down like the
     page's timers (the plain timer is there in case workers are not allowed); either one plays out the time that has passed. */
  let hidden = null;
  function beat() {
    const t = performance.now();
    let left = Math.min(1.5, (t - lastT) / 1000);
    if (left < 0.03) return;
    lastT = t;
    for (; left > 0.001; left -= 0.05) { const d = Math.min(0.05, left); tick(d, d, false); }
  }
  function startHidden() {
    if (hidden || MANUAL) return;
    hidden = { timer: setInterval(beat, 100), worker: null };
    try {
      hidden.worker = new Worker(URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},50)'], { type: 'text/javascript' })));
      hidden.worker.onmessage = beat;
    } catch (e) { /* the timer alone */ }
  }
  function stopHidden() {
    if (!hidden) return;
    clearInterval(hidden.timer);
    if (hidden.worker) hidden.worker.terminate();
    hidden = null;
  }

  function frame(t) {
    requestAnimationFrame(frame);
    if (MANUAL) return;
    const real = Math.max(0.001, (t - lastT) / 1000), dt = Math.min(0.05, real);
    lastT = t;
    tick(dt, real, true);
  }

  function tick(dt, real, render) {
    I.poll(dt);
    if (I.pause) { if (G.mode === 'pause' || N.paused) { if (I.pause === 2) resume(); } else if (G.mode === 'play') pause(); }
    pauseKind();
    if (N.paused) handsOff();

    if (G.mode === 'play') {
      const hint = I.isTouch || I.locked || I.padActive ? '' : I.freeLook ? 'Move the mouse to aim. The arrow keys turn too.' : 'Click the arena to aim with the mouse';
      if (hint !== hintState) { hintState = hint; U.setDefaultHint(hint); }
      G.update(dt); if (render) { W.adapt(dt); W.render(gunScene(), SS.vm.cam); }
    } else if (G.mode === 'pause') {
      N.update(dt);                          /* a host who is paused can still be joined */
      if (render) W.render(gunScene(), SS.vm.cam);
    } else if (G.mode === 'dying' || G.mode === 'over') {
      G.deathCam(dt);
      if (G.mode === 'dying' && (deathT -= Math.min(0.3, real)) <= 0) finishOver();
      if (render) W.render(null);
    } else {
      G.attract(dt);
      if (render) W.render(null);
    }
    I.endFrame();
    const wantTouch = I.isTouch && G.mode === 'play';
    if (wantTouch !== touchShown) { touchShown = wantTouch; $('touch').hidden = !wantTouch; }
  }

  function boot(data) {
    if (booted) return;
    booted = true;
    if (data && data.settings) Object.assign(SS.settings, data.settings);
    if (data && data.best) for (const k in data.best) SS.best[k] = Math.max(SS.best[k] || 0, +data.best[k] || 0);
    try {
      W.init(canvas);
    } catch (e) {
      fatal('This browser could not start 3D graphics (WebGL). Try another browser or device.');
      return;
    }
    SS.fx.init(W.scene);
    SS.bots.init(W.scene);
    SS.grapple.init(W.scene);
    U.init();
    G.init();
    I.attach(canvas, { isPlaying: () => G.mode === 'play', onLockLost: pause });
    wire();
    bestLine();
    show('title');
    lastT = performance.now();
    requestAnimationFrame(frame);
  }

  /* Keep settings and scores if the page is republished while open. */
  const hot = window.claude && window.claude.hot;
  try { if (hot && hot.snapshot) hot.snapshot(() => ({ settings: SS.settings, best: SS.best })); } catch (e) { /* optional */ }
  if (hot && hot.ready) { hot.ready(boot); setTimeout(() => boot({}), 1500); } else boot((hot && hot.data) || {});
})();
