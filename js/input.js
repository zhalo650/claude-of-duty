'use strict';
/* Scrap Storm: input from keyboard, mouse, touch and gamepad, gathered into one set of fields (contract section 4).
   Held fields are rebuilt by I.poll(dt). One-tick edges are set once and cleared by I.endFrame().
   Nothing but pause gets through while the game is not in play. */
(function () {
  const SS = window.SS, S = SS.settings;

  /* ---------- settings ---------- */
  const spec = SS.settingsSpec = SS.settingsSpec || [];
  const def = (key, value, entry, ok) => {
    if (S[key] === undefined || (ok && !ok(S[key]))) S[key] = value;
    spec.push(Object.assign({ key }, entry));
  };
  const range = (v) => typeof v === 'number' && v >= 0.3 && v <= 2.5;
  /* older saved choices carried over to the names the Options screen uses (contract 19.8), before anyone fills in defaults */
  if (S.aimMode === undefined && S.toggleAim === true) S.aimMode = 'toggle';
  if (S.autoSprint === undefined && S.sprintMode === 'auto') { S.autoSprint = true; S.sprintMode = 'hold'; }
  if (S.invertY === undefined && S.invert === true) S.invertY = true;
  const holdToggle = [{ value: 'hold', label: 'Hold the button' }, { value: 'toggle', label: 'Press to start and stop' }];
  const okMode = (v) => /^(hold|toggle)$/.test(v);
  def('aimMode', 'hold', { label: 'Aim', type: 'select', options: holdToggle }, okMode);
  def('sprintMode', 'hold', { label: 'Sprint', type: 'select', options: holdToggle }, okMode);
  def('slideMode', 'hold', { label: 'Slide', type: 'select', options: holdToggle }, okMode);
  def('autoSprint', false, { label: 'Always sprint', type: 'toggle' });
  def('padSens', 1, { label: 'Gamepad look speed', type: 'range', min: 0.3, max: 2.5, step: 0.1 }, range);
  def('touchSens', 1, { label: 'Touch look speed', type: 'range', min: 0.3, max: 2.5, step: 0.1 }, range);
  def('invert', false, { label: 'Invert up and down', type: 'toggle' });

  const I = SS.input = {
    keys: {}, lookX: 0, lookY: 0, moveX: 0, moveY: 0,
    fire: false, ads: false, grapple: false, sprint: false, jumpHeld: false, slideHeld: false,
    firePressed: false, jump: false, slide: false, reload: false, grapplePressed: false, melee: false, inspect: false, next: 0, select: -1, pause: 0,
    isTouch: false, padActive: false, locked: false, freeLook: false,
    /* raw device state */
    mouseFire: false, mouseAds: false, mouseGrapple: false, mouseX: 0.5, touchFire: false, touchJump: false, touchAds: false, touchGrapple: false, touchSlide: false,
    stickX: 0, stickY: 0, wasLocked: false, lastTouch: -1e9
  };

  const MOUSE_MAX = 320;                      /* largest look step one mouse event may add */
  const PAD_YAW = 1480, PAD_PITCH = 900;      /* look pixels per second at full stick */
  const TOUCH_GAIN = 2.4;                     /* look pixels per screen pixel at a middling finger speed */
  const STICK_R = 52, TAP_MS = 280;

  let host = null, wasPlaying = false;
  let grab = null, keyGiveUp = null;          /* set while I.capture is waiting for a key */
  const playing = () => !host || host.isPlaying();
  const num = (v, d, lo, hi) => (typeof v === 'number' && isFinite(v) ? SS.clamp(v, lo, hi) : d);   /* a setting, or today's value */

  /* ---------- key bindings: SS.settings.binds = { action: code } replaces that action's usual keys ---------- */
  const ACTIONS = [
    ['forward', 'Move forward', ['KeyW', 'ArrowUp']], ['back', 'Move back', ['KeyS', 'ArrowDown']], ['left', 'Move left', ['KeyA']], ['right', 'Move right', ['KeyD']],
    ['jump', 'Jump', ['Space']], ['slide', 'Slide', ['KeyC', 'ControlLeft', 'ControlRight']], ['sprint', 'Sprint', ['ShiftLeft', 'ShiftRight']],
    ['fire', 'Fire', ['Mouse0', 'Enter', 'NumpadEnter']], ['aim', 'Aim', ['Mouse2']], ['reload', 'Reload', ['KeyR']], ['melee', 'Punch', ['KeyV']],
    ['grapple', 'Grapple', ['KeyQ', 'Mouse1']], ['inspect', 'Look over', ['KeyF']],
    ['weapon1', 'Weapon 1', ['Digit1']], ['weapon2', 'Weapon 2', ['Digit2']], ['weapon3', 'Weapon 3', ['Digit3']], ['weapon4', 'Weapon 4', ['Digit4']], ['weapon5', 'Weapon 5', ['Digit5']],
    ['next', 'Next weapon', ['KeyE']], ['last', 'Last weapon', ['KeyX']], ['pause', 'Pause', ['KeyP']]
  ];
  const codes = {};                           /* action -> the codes that drive it right now */
  let actionOf = {};                          /* code -> action */
  const OTHER_BOUND = /^(Key[WASDRQEVFCP]|Arrow(Up|Down|Left|Right)|Space|Tab|Enter|NumpadEnter|AltLeft|Shift(Left|Right)|Control(Left|Right)|Digit[1-5])$/;
  const saved = () => (S.binds && typeof S.binds === 'object' ? S.binds : null);
  function mapKeys() {
    const b = saved(), claimed = {};
    if (b) for (const a of ACTIONS) if (typeof b[a[0]] === 'string' && b[a[0]]) claimed[b[a[0]]] = a[0];
    actionOf = {};
    for (const a of ACTIONS) {
      const own = b && typeof b[a[0]] === 'string' && b[a[0]];
      const list = codes[a[0]] = own ? [own] : a[2].filter((c) => !claimed[c]);      /* a usual key taken by another action is given up */
      for (const c of list) if (!actionOf[c]) actionOf[c] = a[0];
    }
  }
  const held = (a) => { const l = codes[a]; for (let i = 0; i < l.length; i++) if (I.keys[l[i]]) return true; return false; };
  const NAMES = { Mouse0: 'Left click', Mouse1: 'Middle click', Mouse2: 'Right click', Mouse3: 'Mouse back', Mouse4: 'Mouse forward', Space: 'Space',
    ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Alt', AltRight: 'Right Alt',
    ArrowUp: 'Up arrow', ArrowDown: 'Down arrow', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow', CapsLock: 'Caps Lock', NumpadEnter: 'Numpad Enter' };
  I.keyName = (c) => (!c ? 'None' : NAMES[c] || c.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Numpad '));
  /* for the Options screen and prompts: one row per action */
  I.bindings = function () {
    mapKeys();
    const b = saved();
    return ACTIONS.map((a) => {
      const l = codes[a[0]];
      return { action: a[0], label: a[1], code: l[0] || '', codes: l.slice(), name: I.keyName(l[0]), custom: !!(b && b[a[0]]) };
    });
  };
  function storeBinds() {
    mapKeys();
    I.reset();                                /* nothing stays held under its old meaning */
    if (SS.saveSettings) SS.saveSettings();
    SS.emit('settings', 'binds', S.binds);
  }
  /* rebind(action, code): code is a KeyboardEvent.code or 'Mouse0'..'Mouse4'; null gives the action its usual keys back.
     If another action would be left with no key at all, the two swap. Escape is never bound: it always pauses. */
  I.rebind = function (action, code) {
    const me = ACTIONS.find((a) => a[0] === action);
    if (!me || code === 'Escape' || (code && /^Meta/.test(code))) return false;
    mapKeys();
    const old = codes[action][0] || '', b = Object.assign({}, saved());
    if (!code) {
      delete b[action];
      for (const k in b) if (me[2].indexOf(b[k]) >= 0) delete b[k];     /* whoever holds its usual keys hands them back */
    } else {
      for (const k in b) if (k !== action && b[k] === code) delete b[k];
      b[action] = code;
    }
    S.binds = b; mapKeys();
    if (code && old && old !== code) {
      for (const a of ACTIONS) if (a[0] !== action && !codes[a[0]].length) { b[a[0]] = old; break; }
    }
    storeBinds();
    return true;
  };
  /* Options' Reset: keys and pad buttons both go back to the usual layout */
  I.resetBinds = function () { S.binds = {}; storeBinds(); I.resetPadBinds(); };
  /* the next key or mouse button goes to fn(code), not to the game (Escape: fn(null)). Returns a function that gives up. */
  I.capture = function (fn) {
    if (grab) grab();
    const got = (e) => {
      e.preventDefault(); e.stopImmediatePropagation();
      const code = e.type === 'mousedown' ? 'Mouse' + e.button : e.code;
      done();
      fn(code === 'Escape' || /^Meta/.test(code) ? null : code);
    };
    const done = () => { removeEventListener('keydown', got, true); removeEventListener('mousedown', got, true); grab = keyGiveUp = null; };
    keyGiveUp = () => { done(); fn(null); };
    addEventListener('keydown', got, true); addEventListener('mousedown', got, true);
    return (grab = done);
  };
  mapKeys();

  /* ---------- pad buttons: SS.settings.padBinds = { action: button index } replaces that action's usual buttons ----------
     Indexes follow the standard mapping. Start always pauses (like Escape) and the sticks always move and look, so neither is bound. */
  const PAD_USUAL = {
    jump: [0], slide: [1], reload: [2], next: [3, 5, 15], prev: [14], last: [13], grapple: [4], aim: [6], fire: [7], sprint: [10], melee: [11], inspect: [12],
    weapon1: [], weapon2: [], weapon3: [], weapon4: [], weapon5: []
  };
  const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Start', 'L3', 'R3', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home'];
  const PAD_FIXED = { forward: 'Left stick', back: 'Left stick', left: 'Left stick', right: 'Left stick', pause: 'Start' };
  const PAD_START = 9, PAD_HOME = 16;
  const GUN_SLOTS = ['weapon1', 'weapon2', 'weapon3', 'weapon4', 'weapon5'];
  const padCodes = {}, padLabels = {};        /* action -> the buttons that drive it right now, and their short name */
  let padSeen = null;                         /* the padBinds object that table was built from */
  const okButton = (i) => typeof i === 'number' && i % 1 === 0 && i >= 0 && i < 32 && i !== PAD_START && i !== PAD_HOME;
  I.padName = (i) => (typeof i === 'number' ? PAD_NAMES[i] || 'Button ' + i : 'None');
  /* the saved choices that make sense: known actions, real buttons, one action per button */
  function padChoices() {
    const b = S.padBinds, out = {}, claimed = {};
    if (b && typeof b === 'object') for (const a in PAD_USUAL) if (okButton(b[a]) && !claimed[b[a]]) { claimed[b[a]] = true; out[a] = b[a]; }
    return out;
  }
  function mapPad() {
    padSeen = S.padBinds;
    const b = padChoices(), claimed = {};
    for (const a in b) claimed[b[a]] = true;
    for (const a in PAD_USUAL) {
      const l = padCodes[a] = b[a] !== undefined ? [b[a]] : PAD_USUAL[a].filter((i) => !claimed[i]);
      padLabels[a] = l.length ? l.slice(0, 2).map(I.padName).join(' or ') : 'None';
    }
  }
  function padAny(list, a) { const l = padCodes[a]; for (let i = 0; i < l.length; i++) if (list[l[i]]) return true; return false; }
  I.padRebindable = (action) => Object.prototype.hasOwnProperty.call(PAD_USUAL, action);
  /* short label for an Options row or a prompt. Cheap: safe to call every tick */
  I.padLabel = function (action) {
    if (S.padBinds !== padSeen) mapPad();
    return I.padRebindable(action) ? padLabels[action] : PAD_FIXED[action] || 'None';
  };
  function storePadBinds() {
    mapPad();
    I.reset();
    if (SS.saveSettings) SS.saveSettings();
    SS.emit('settings', 'padBinds', S.padBinds);
  }
  /* rebindPad(action, index): null gives the action its usual buttons back. As with keys, a button taken from another action
     gives that action its usual buttons back, and if that would leave it with none the two swap. */
  I.rebindPad = function (action, index) {
    const clear = index === null || index === undefined;
    if (!I.padRebindable(action) || (!clear && !okButton(index))) return false;
    mapPad();
    const had = Object.keys(PAD_USUAL).filter((a) => padCodes[a].length);
    const old = padCodes[action][0], b = padChoices();
    if (clear) {
      delete b[action];
      for (const k in b) if (PAD_USUAL[action].indexOf(b[k]) >= 0) delete b[k];
    } else {
      for (const k in b) if (k !== action && b[k] === index) delete b[k];
      b[action] = index;
    }
    S.padBinds = b; mapPad();
    if (!clear && old !== undefined && old !== index) {
      /* 'prev' has no row on the Options screen: handing it a button would hide that button from the player */
      for (const a of had) if (a !== action && a !== 'prev' && !padCodes[a].length) { b[a] = old; break; }
    }
    storePadBinds();
    return true;
  };
  I.resetPadBinds = function () { S.padBinds = {}; storePadBinds(); };
  /* the next pad button press goes to fn(index), not to the menu or the game. Start or Escape: fn(null). Returns a function that gives up. */
  let padGrab = null;
  I.padCapture = function (fn) {
    if (padGrab) padGrab.done();
    const mine = { mode: SS.game ? SS.game.mode : '' };
    const esc = (e) => {
      if (e.code !== 'Escape') return;
      e.preventDefault(); e.stopImmediatePropagation();
      mine.take(null);
    };
    mine.done = () => { removeEventListener('keydown', esc, true); if (padGrab === mine) padGrab = null; };
    mine.take = (index) => { mine.done(); fn(index); };
    addEventListener('keydown', esc, true);
    padGrab = mine;
    return mine.done;
  };
  if (!S.padBinds || typeof S.padBinds !== 'object') S.padBinds = {};
  mapPad();

  /* switches that stay on after the button is let go */
  const latch = { aim: false, sprint: false, stillT: 0, slide: false, slideT: 0, slideSeen: false, grapple: false, grappleT: 0, grappleSeen: false };
  function dropLatches() {
    latch.aim = latch.sprint = latch.slide = latch.grapple = false;
    I.touchAds = false;
  }

  const pressJump = () => { I.jump = true; latch.slide = false; };
  function pressSlide() {
    if (S.slideMode === 'toggle') {
      if (latch.slide) { latch.slide = false; return; }              /* second press: stop sliding */
      latch.slide = true; latch.slideT = 0; latch.slideSeen = false;
    }
    I.slide = true;
  }
  const aimToggles = () => S.aimMode === 'toggle';
  const pressAim = () => { if (aimToggles()) latch.aim = !latch.aim; latch.sprint = false; };
  function pressSprint() {
    latch.sprint = !latch.sprint; latch.stillT = 0;
    if (latch.sprint) latch.aim = I.touchAds = false;                /* breaking into a run lowers the sights */
  }
  const pressFire = () => { I.firePressed = true; latch.sprint = false; };

  /* the gun in hand before this one */
  let lastGun = -1;
  SS.on('swap', (from) => { if (from >= 0) lastGun = from; });
  function pressLast() {
    const ws = SS.game && SS.game.ws;
    if (ws && lastGun >= 0 && lastGun !== ws.index) I.select = lastGun; else I.next = 1;
  }

  /* one bound key or button went down */
  function press(a) {
    if (a === 'jump') pressJump();
    else if (a === 'slide') pressSlide();
    else if (a === 'sprint') { if (S.sprintMode === 'toggle') pressSprint(); else latch.aim = I.touchAds = false; }
    else if (a === 'fire') pressFire();
    else if (a === 'aim') pressAim();
    else if (a === 'grapple') I.grapplePressed = true;
    else if (a === 'reload') I.reload = true;
    else if (a === 'melee') I.melee = true;
    else if (a === 'inspect') I.inspect = true;
    else if (a === 'next') I.next = 1;
    else if (a === 'last') pressLast();
    else if (a && a.startsWith('weapon')) I.select = +a.slice(6) - 1;
  }

  /* ---------- touch state ---------- */
  let stickId = null, fireId = null, jumpId = null, slideId = null, grappleId = null, reloadId = null, adsId = null, sox = 0, soy = 0, grappleAt = 0, stickRaw = 0;
  const look = new Map(), taps = new Map();   /* finger -> look anchor, finger -> a button clicked when it lifts */
  let pendX = 0, pendY = 0;                   /* touch look not yet handed out (smoothing) */
  let stickEl = null, nubEl = null, rootEl = null;
  const btn = {}, shown = {};

  function mark(name, cls, on) {
    const key = name + cls;
    if (shown[key] === on) return;
    shown[key] = on;
    if (btn[name]) btn[name].classList.toggle(cls, on);
  }
  function stickHome() {
    stickId = null; I.stickX = I.stickY = 0; stickRaw = 0;
    if (nubEl) nubEl.style.transform = '';
    if (stickEl) { stickEl.style.left = stickEl.style.top = stickEl.style.bottom = ''; stickEl.classList.remove('active', 'sprint'); shown.sprint = false; }
  }

  /* Let go of everything that a finger or a mouse button holds. main.js calls this on pause, game over and quit. */
  I.resetTouches = function () {
    fireId = jumpId = slideId = grappleId = reloadId = adsId = null;
    I.touchFire = I.touchJump = I.touchGrapple = I.touchSlide = false;
    I.mouseFire = I.mouseAds = I.mouseGrapple = false; I.mouseX = 0.5;
    for (let i = 0; i < 5; i++) delete I.keys['Mouse' + i];
    look.clear(); taps.clear(); pendX = pendY = 0;
    stickHome(); dropLatches();
    for (const n of ['fire', 'jump', 'slide', 'grapple', 'reload']) mark(n, 'down', false);
    mark('ads', 'on', false); mark('ads', 'down', false); mark('grapple', 'on', false); mark('slide', 'on', false);
  };
  /* everything, keys too: the page lost focus or the pointer, so key-up events may never arrive */
  I.reset = function () { I.keys = {}; I.resetTouches(); };

  /* ---------- pointer lock ---------- */
  let canvasEl = null, everLocked = false, lockTries = 0, lockedAt = -1e9;
  function refused() {
    /* A browser that locked once only says "not yet" (right after Esc). Only one that never did gets free look. */
    const act = navigator.userActivation;
    if (!everLocked && (!act || act.isActive)) I.freeLook = true;
  }
  I.requestLock = function () {
    if (I.isTouch || !canvasEl) return;
    try {
      const p = canvasEl.requestPointerLock();
      if (p && p.catch) p.catch(refused);
    } catch (e) { refused(); }
  };
  let letGo = false;                          /* the game itself gave the mouse back: that must not pause a second time */
  I.releaseLock = function () {
    try { if (document.pointerLockElement) { letGo = true; document.exitPointerLock(); } } catch (e) { /* nothing to release */ }
  };

  function deviceIsMouseKeys() { I.padActive = false; }
  function leaveTouch() {
    if (!I.isTouch) return;
    I.isTouch = false; document.body.classList.remove('touch');
    const t = SS.$('touch'); if (t) t.hidden = true;
    I.resetTouches();
  }

  /* ---------- keyboard ---------- */
  function keyDown(e) {
    if (e.metaKey || grab) return;                        /* a key being chosen on the Options screen is not a game key */
    if (!e.repeat) mapKeys();
    const play = playing(), c = e.code, a = actionOf[c];
    /* keeps Ctrl+R, Ctrl+S, Ctrl+D and friends from acting while Ctrl is the slide key, and Space from pressing a button */
    if (play && (a || OTHER_BOUND.test(c))) e.preventDefault();
    if (e.repeat) return;
    deviceIsMouseKeys();
    if (c === 'Escape') { I.pause = 1; return; }          /* Escape only ever pauses */
    if (a === 'pause') { I.pause = 2; return; }           /* P pauses and resumes */
    I.keys[c] = true;
    if (!play) return;
    if (a === 'forward' || a === 'back' || a === 'left' || a === 'right') leaveTouch();
    else press(a);
  }
  function keyUp(e) {
    if (e.code === 'MetaLeft' || e.code === 'MetaRight') { I.keys = {}; return; }   /* macOS swallows key-ups while Cmd is down */
    I.keys[e.code] = false;
  }

  /* ---------- mouse ---------- */
  let buttonsSeen = false, wheelSum = 0, wheelAt = -1e9, wheelStep = -1e9;
  const mouseHeld = [];                       /* button -> the action it started */
  const BUTTON_BIT = [1, 4, 2, 8, 16];
  function mouseFlags() {
    let f = false, a = false, g = false;
    for (const m of mouseHeld) { if (m === 'fire') f = true; else if (m === 'aim') a = true; else if (m === 'grapple') g = true; }
    I.mouseFire = f; I.mouseAds = a; I.mouseGrapple = g;
  }
  function mouseLet(button) {
    delete I.keys['Mouse' + button];
    const had = mouseHeld[button];
    mouseHeld[button] = null;
    if (had) mouseFlags();
  }
  function mouseDown(e) {
    if (grab || performance.now() - I.lastTouch < 800) return;    /* a tap fakes mouse events: ignore them */
    leaveTouch(); deviceIsMouseKeys();
    if (e.button !== 0) e.preventDefault();
    if (e.buttons) buttonsSeen = true;
    if (!playing()) return;
    mapKeys();
    const code = 'Mouse' + e.button, a = actionOf[code];
    if (e.button === 0 && !I.locked) {
      if (++lockTries > 2 && !everLocked) I.freeLook = true;
      I.requestLock();
      if (!I.freeLook) return;                               /* the click that takes the mouse does not also shoot */
    }
    if (a === 'pause') { I.pause = 2; return; }
    I.keys[code] = true; mouseHeld[e.button] = a || null; mouseFlags();
    press(a);
  }
  function mouseUp(e) {
    mouseLet(e.button);
    if (e.button > 2 && playing()) e.preventDefault();       /* side buttons must not navigate away mid-game */
  }
  function mouseMove(e) {
    if (performance.now() - I.lastTouch < 800) return;
    const dx = e.movementX || 0, dy = e.movementY || 0;
    /* some browsers report one wild jump right after the pointer is captured: it must not spin the view */
    if (I.locked && (Math.abs(dx) > 90 || Math.abs(dy) > 90) && performance.now() - lockedAt < 120) return;
    if (dx || dy) deviceIsMouseKeys();
    if ((I.locked || I.freeLook) && playing()) { I.lookX += SS.clamp(dx, -MOUSE_MAX, MOUSE_MAX); I.lookY += SS.clamp(dy, -MOUSE_MAX, MOUSE_MAX); }
    if (e.buttons) buttonsSeen = true;
    if (!I.locked && buttonsSeen && typeof e.buttons === 'number') {      /* a button let go outside the window */
      for (let i = 0; i < 5; i++) if (I.keys['Mouse' + i] && !(e.buttons & BUTTON_BIT[i])) mouseLet(i);
    }
    I.mouseX = innerWidth ? e.clientX / innerWidth : 0.5;
  }
  /* one weapon per wheel notch; a trackpad's stream of tiny steps does not spin through all five */
  function wheel(e) {
    if (!playing()) return;
    e.preventDefault();
    const d = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1), now = performance.now();
    if (now - wheelAt > 220 || d * wheelSum < 0) wheelSum = 0;
    wheelAt = now; wheelSum += d;
    if (Math.abs(wheelSum) >= 30 && now - wheelStep > 130) { I.next = wheelSum > 0 ? 1 : -1; wheelSum = 0; wheelStep = now; }
  }

  /* ---------- touch: floating stick on the left, drag anywhere else to look, one finger per button ---------- */
  function markTouch() {
    I.lastTouch = performance.now();
    I.padActive = false;
    if (!I.isTouch) { I.isTouch = true; document.body.classList.add('touch'); }
  }
  function stickMove(t) {
    let dx = t.clientX - sox, dy = t.clientY - soy;
    const len = Math.hypot(dx, dy);
    stickRaw = len / STICK_R;
    if (len > STICK_R) {
      const ux = dx / len, uy = dy / len, over = len - STICK_R * 1.4;
      if (over > 0) { sox += ux * over; soy += uy * over; placeStick(); }   /* the ring follows a thumb that slides far */
      dx = ux * STICK_R; dy = uy * STICK_R;
    }
    I.stickX = dx / STICK_R; I.stickY = dy / STICK_R;
    if (nubEl) nubEl.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
  }
  function placeStick() {
    if (!stickEl) return;
    const r = rootEl.getBoundingClientRect(), half = stickEl.offsetWidth / 2 || 62;
    stickEl.style.left = (sox - r.left - half) + 'px'; stickEl.style.top = (soy - r.top - half) + 'px'; stickEl.style.bottom = 'auto';
  }
  function lookMove(t, L, stamp) {
    const dx = t.clientX - L.x, dy = t.clientY - L.y;
    const speed = Math.hypot(dx, dy) / Math.max(8, stamp - L.t) * 1000;   /* screen pixels a second */
    const k = SS.clamp((speed - 60) / 1100, 0, 1);
    const gain = TOUCH_GAIN * (0.65 + 0.95 * k * (2 - k));                /* slow drags aim finely, flicks turn far */
    pendX += dx * gain; pendY += dy * gain * 0.8;
    L.x = t.clientX; L.y = t.clientY; L.t = stamp;
  }

  function touchStart(e) {
    if (!playing()) return;
    if (e.cancelable) e.preventDefault();
    prune(e);
    for (const t of e.changedTouches) {
      const id = t.identifier;
      const el = t.target && t.target.closest ? t.target.closest('button, .wslot') : null;
      const name = el ? el.id : '';
      if (name === 'btn-fire') {
        if (fireId !== null) continue;
        fireId = id; I.touchFire = true; pressFire(); mark('fire', 'down', true);
        look.set(id, { x: t.clientX, y: t.clientY, t: e.timeStamp });   /* dragging the fire button aims while firing */
      } else if (name === 'btn-jump') {                                /* hold it down to keep hopping */
        jumpId = id; I.touchJump = true; pressJump(); mark('jump', 'down', true);
      } else if (name === 'btn-slide') {
        slideId = id; I.touchSlide = true; pressSlide(); mark('slide', 'down', true);
      } else if (name === 'btn-grapple') {                             /* tap: hook until tapped again. hold: hook while held */
        mark('grapple', 'down', true);
        if (latch.grapple) latch.grapple = false;
        else { grappleId = id; grappleAt = e.timeStamp; I.touchGrapple = true; I.grapplePressed = true; }
        if (grappleId !== id) taps.set(id, { name: 'grapple' });
      } else if (name === 'btn-ads') {
        adsId = id; I.touchAds = !I.touchAds; latch.sprint = false; latch.aim = false; mark('ads', 'down', true);
      } else if (name === 'btn-reload') {
        reloadId = id; I.reload = true; mark('reload', 'down', true);
      } else if (el) {                                                 /* weapon slots and pause: a browser only clicks for the first finger */
        taps.set(id, { el });
      } else {
        const r = rootEl.getBoundingClientRect();
        if (stickId === null && t.clientX - r.left < r.width * 0.42) {
          stickId = id; sox = t.clientX; soy = t.clientY; stickRaw = 0;
          placeStick(); if (stickEl) stickEl.classList.add('active');
        } else look.set(id, { x: t.clientX, y: t.clientY, t: e.timeStamp });
      }
    }
  }
  function touchMove(e) {
    if (!playing()) return;
    if (e.cancelable) e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === stickId) stickMove(t);
      else { const L = look.get(t.identifier); if (L) lookMove(t, L, e.timeStamp); }
    }
  }
  function lift(id, t, stamp, cancelled) {
    if (id === stickId) stickHome();
    if (id === fireId) { fireId = null; I.touchFire = false; mark('fire', 'down', false); }
    if (id === jumpId) { jumpId = null; I.touchJump = false; mark('jump', 'down', false); }
    if (id === slideId) { slideId = null; I.touchSlide = false; mark('slide', 'down', false); }
    if (id === grappleId) {
      grappleId = null; I.touchGrapple = false; mark('grapple', 'down', false);
      if (!cancelled && stamp - grappleAt < TAP_MS) { latch.grapple = true; latch.grappleT = 0; latch.grappleSeen = false; }
    }
    if (id === adsId) { adsId = null; mark('ads', 'down', false); }
    if (id === reloadId) { reloadId = null; mark('reload', 'down', false); }
    const tap = taps.get(id);
    if (tap) {
      taps.delete(id);
      if (tap.name === 'grapple') mark('grapple', 'down', false);
      else if (!cancelled && t && playing()) {
        const hit = document.elementFromPoint(t.clientX, t.clientY);
        if (hit && tap.el.contains(hit)) tap.el.click();
      }
    }
    look.delete(id);
  }
  function touchEnd(e) {
    const cancelled = e.type === 'touchcancel';
    for (const t of e.changedTouches) lift(t.identifier, t, e.timeStamp, cancelled);
  }
  /* a finger whose lift never reached the page must not stay held */
  function prune(e) {
    const live = new Set();
    for (const t of e.touches) live.add(t.identifier);
    for (const id of [stickId, fireId, jumpId, slideId, grappleId, adsId, reloadId, ...look.keys(), ...taps.keys()]) {
      if (id !== null && !live.has(id)) lift(id, null, 0, true);
    }
  }

  /* ---------- gamepad (standard mapping) ---------- */
  const pad = { index: -1, prev: [], down: [], hit: [], swallow: [], lx: 0, ly: 0, lm: 0, rx: 0, ry: 0, rm: 0, boostT: 0, navX: 0, navY: 0 };
  const pressedPads = {};                     /* non-standard devices count only after a real button press */
  const out = { x: 0, y: 0, m: 0 };
  /* round dead zone, rescaled so movement starts at zero just outside it */
  function radial(x, y, inner, outer) {
    const len = Math.hypot(x || 0, y || 0);
    if (!(len > inner)) { out.x = out.y = out.m = 0; return out; }
    out.m = Math.min(1, (len - inner) / (outer - inner)); out.x = x / len; out.y = y / len;
    return out;
  }
  const isDown = (b, was) => !!b && (b.pressed && !(b.value > 0) ? true : b.value > (was ? 0.2 : 0.35));
  const active = (p) => p.buttons.some((b) => b.pressed || b.value > 0.5) || (p.mapping === 'standard' && p.axes.some((a) => Math.abs(a) > 0.5));

  function choosePad() {
    let list;
    try { list = navigator.getGamepads ? navigator.getGamepads() : null; } catch (e) { return null; }    /* may be blocked in a frame */
    if (!list) return null;
    let cur = null, act = null, first = null;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || !p.connected || !p.buttons || !p.axes) continue;
      if (p.mapping !== 'standard') {
        if (p.buttons.some((b) => b.pressed)) pressedPads[p.index] = true;
        if (!pressedPads[p.index]) continue;
      }
      if (p.index === pad.index) cur = p;
      if (!act && active(p)) act = p;
      if (!first) first = p;
    }
    const p = cur && (!act || active(cur)) ? cur : act || cur || first;    /* the one in use, else whichever is being used */
    const index = p ? p.index : -1;
    if (index !== pad.index) { pad.index = index; pad.prev.length = pad.down.length = pad.swallow.length = 0; }
    return p;
  }

  function readPad(dt) {
    const p = choosePad();
    pad.lm = pad.rm = 0;
    if (!p) { pad.down.length = pad.hit.length = 0; return; }
    let any = false;
    const n = Math.max(17, p.buttons.length);
    for (let i = 0; i < n; i++) {
      let d = isDown(p.buttons[i], pad.prev[i]);
      pad.hit[i] = d && !pad.prev[i];
      pad.prev[i] = d;
      if (d) any = true;
      if (pad.swallow[i]) { if (d) d = false; else pad.swallow[i] = false; pad.hit[i] = false; }
      pad.down[i] = d;
    }
    let s = radial(p.axes[0], p.axes[1], 0.17, 0.92); pad.lx = s.x; pad.ly = s.y; pad.lm = s.m;
    s = radial(p.axes[2], p.axes[3], 0.11, 0.96); pad.rx = s.x; pad.ry = s.y; pad.rm = s.m;
    if (any || pad.lm > 0.2 || pad.rm > 0.2) { I.padActive = true; if (I.isTouch) leaveTouch(); }
  }

  /* menus with a pad only: d-pad or stick moves between the controls, left and right change a slider or a list, A presses, B goes back */
  let navEl = null, menuT = 0, lastMode = '', repeatT = 0;
  function navFocus(el) {
    if (navEl) navEl.style.outline = '';
    navEl = el;
    if (el) {
      el.style.outline = '3px solid #39e6ff';
      try { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* optional */ }
    }
  }
  const shownEl = (el) => !el.hidden && !el.disabled && el.offsetParent !== null && !el.closest('#touch, #hud');
  function navList() {
    const open = Array.from(document.querySelectorAll('.screen:not([hidden]), [role="dialog"]:not([hidden])')).filter((el) => el.getClientRects().length);
    const top = open[open.length - 1];                                     /* the sheet on top takes the pad */
    const sel = 'button, select, input, [role="button"]';
    const list = top ? Array.from(top.querySelectorAll(sel)).filter(shownEl) : [];
    /* a toast with its own buttons (a challenge) sits outside every screen */
    for (const el of document.querySelectorAll('[class*="toast"] button, [id*="toast"] button')) if (shownEl(el) && !list.includes(el)) list.push(el);
    return list;
  }
  function nudge(el, by) {
    if (el.tagName === 'SELECT') el.selectedIndex = (el.selectedIndex + by + el.options.length) % el.options.length;
    else {
      const lo = +el.min || 0, hi = el.max === '' ? 100 : +el.max, st = +el.step || (hi - lo) / 20;
      const s = Math.max(st, (hi - lo) / 40);                              /* about forty presses end to end */
      el.value = String(+SS.clamp(+el.value + by * Math.max(st, Math.round(s / st) * st), lo, hi).toFixed(4));
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function padMenu(dt) {
    const mode = SS.game ? SS.game.mode : '';
    if (mode !== lastMode) { lastMode = mode; menuT = 0; navFocus(null); }
    menuT += dt;
    if (pad.index < 0) return;
    const ax = pad.down[15] ? 1 : pad.down[14] ? -1 : pad.lm > 0.6 && Math.abs(pad.lx) > 0.7 ? Math.sign(pad.lx) : 0;
    const ay = pad.down[13] ? 1 : pad.down[12] ? -1 : pad.lm > 0.6 && Math.abs(pad.ly) > 0.7 ? Math.sign(pad.ly) : 0;
    let dx = ax !== pad.navX ? ax : 0, dy = ay !== pad.navY ? ay : 0;
    if (ax && ax === pad.navX) { repeatT += dt; if (repeatT > 0.4) { repeatT = 0.31; dx = ax; } }          /* held: a slider keeps moving */
    else if (ay && ay === pad.navY) { repeatT += dt; if (repeatT > 0.4) { repeatT = 0.27; dy = ay; } }
    else repeatT = 0;
    pad.navX = ax; pad.navY = ay;
    const a = pad.hit[0], b = pad.hit[1];
    if (!dx && !dy && !a && !b) return;
    if (menuT < (mode === 'over' ? 0.8 : 0.15)) return;                   /* mashing jump must not skip the score screen */
    const list = navList();
    if (!list.length) return;
    const at = list.indexOf(navEl);
    if (b) {
      const back = list.find((el) => /back|close|cancel|done/i.test(el.id)) || list.find((el) => el.id === 'btn-resume');
      if (back) { navFocus(null); back.click(); }
      return;
    }
    const main = () => Math.max(0, list.findIndex((el) => el.classList.contains('slab-main')));
    if (dx || dy) {
      const el = list[at];
      if (dx && !dy && el && (el.tagName === 'SELECT' || el.type === 'range')) nudge(el, dx);
      else navFocus(list[at < 0 ? main() : (at + (dy || dx) + list.length) % list.length]);
    } else {
      const el = at >= 0 ? list[at] : list[main()];
      if (at < 0) navFocus(el);
      if (el.tagName === 'SELECT') nudge(el, 1);
      else if (el.type !== 'range') el.click();
    }
  }

  /* ---------- aim slowdown near a target: pad and touch only, never the mouse ---------- */
  let slowK = 0;
  const aimAt = { x: 0, y: 0, z: 0 };
  function nearTarget() {
    const G = SS.game, W = SS.world;
    if (!G || !G.view) return false;
    const e = G.view.eye, f = G.view.fwd, cone = Math.cos(0.075 * Math.max(0.35, G.view.zoom || 1));
    if (SS.bots && SS.bots.nearestToAim && SS.bots.list && SS.bots.nearestToAim(e.x, e.y, e.z, f.x, f.y, f.z, cone, 60, aimAt)) return true;
    const N = SS.net;
    if (!(SS.duel && SS.duel.active && N && N.mates)) return false;
    for (let i = 0; i < N.mates.length; i++) {
      const m = N.mates[i];
      if (!m || m.alive === false) continue;
      const x = m.x - e.x, y = m.y + 1.1 - e.y, z = m.z - e.z, d = Math.hypot(x, y, z);
      if (d > 0.5 && d < 60 && (x * f.x + y * f.y + z * f.z) / d > Math.cos(0.035 + 0.55 / d) &&
        (!W || !W.los || W.los(e.x, e.y, e.z, m.x, m.y + 1.1, m.z))) return true;
    }
    return false;
  }
  /* the share of pad and touch look speed that is left: 1 with nothing under the sights */
  function slowdown(dt, looking) {
    const amount = num(S.assist, 0, 0, 1);                    /* not a number: the Options screen is not there, so no slowdown */
    if (!amount || !looking) { slowK = 0; return 1; }
    slowK = SS.lerp(slowK, nearTarget() ? 1 : 0, 1 - Math.exp(-dt / 0.05));
    return 1 - 0.55 * amount * slowK;
  }

  /* ---------- attach ---------- */
  I.attach = function (canvas, h) {
    host = h; canvasEl = canvas;
    rootEl = SS.$('game') || document.body; stickEl = SS.$('stick'); nubEl = SS.$('stick-nub');
    for (const n of ['fire', 'jump', 'slide', 'grapple', 'ads', 'reload']) btn[n] = SS.$('btn-' + n);
    const oldInvert = SS.$('set-invert');
    if (oldInvert) oldInvert.addEventListener('input', () => { if (S.invertY !== undefined) S.invertY = oldInvert.checked; });
    /* a mouse in use takes the pad's focus ring away */
    addEventListener('mousedown', () => navFocus(null), true);
    mapKeys();

    addEventListener('keydown', keyDown);
    addEventListener('keyup', keyUp);
    addEventListener('blur', I.reset);
    /* Ctrl is a slide key and Ctrl+W closes the tab, which a page cannot block: ask before the run is thrown away */
    addEventListener('beforeunload', (e) => {
      if (playing() && (I.keys.ControlLeft || I.keys.ControlRight)) { e.preventDefault(); e.returnValue = ''; }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) I.reset(); });

    canvas.addEventListener('mousedown', mouseDown);
    addEventListener('mouseup', mouseUp);
    addEventListener('mousemove', mouseMove);
    document.addEventListener('mouseleave', () => { I.mouseX = 0.5; });
    rootEl.addEventListener('wheel', wheel, { passive: false });
    document.addEventListener('contextmenu', (e) => { if (playing() || e.target === canvas) e.preventDefault(); });
    canvas.addEventListener('auxclick', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      I.locked = document.pointerLockElement === canvas;
      if (I.locked) { I.freeLook = false; everLocked = true; lockTries = 0; lockedAt = performance.now(); }
      else if (I.wasLocked && !letGo) { I.reset(); h.onLockLost(); }
      letGo = false;
      I.wasLocked = I.locked;
    });
    document.addEventListener('pointerlockerror', refused);

    document.addEventListener('touchstart', markTouch, { passive: true, capture: true });
    rootEl.addEventListener('touchstart', touchStart, { passive: false });
    rootEl.addEventListener('touchmove', touchMove, { passive: false });
    addEventListener('touchend', touchEnd);
    addEventListener('touchcancel', touchEnd);

    addEventListener('gamepaddisconnected', (e) => {
      const i = e.gamepad ? e.gamepad.index : -1;
      delete pressedPads[i];
      if (i !== pad.index) return;
      pad.index = -1; pad.prev.length = pad.down.length = pad.hit.length = 0;
      latch.aim = latch.sprint = latch.slide = false;
      if (I.padActive && playing()) h.onLockLost();          /* the controller died mid-fight: pause */
      I.padActive = false;
    });
  };

  SS.on('start', () => { lastGun = -1; dropLatches(); });
  SS.on('settings', (key) => {
    if (/^(aimMode|sprintMode|slideMode|autoSprint)$/.test(key)) dropLatches();
    if (!key || key === 'binds' || key === 'reset') mapKeys();
  });
  SS.on('die', dropLatches);
  SS.on('respawn', dropLatches);

  /* ---------- gather this tick's movement and buttons from every device ---------- */
  function quiet() {
    I.moveX = I.moveY = I.lookX = I.lookY = 0;
    I.fire = I.ads = I.grapple = I.sprint = I.jumpHeld = I.slideHeld = false;
    I.firePressed = I.jump = I.slide = I.reload = I.grapplePressed = I.melee = I.inspect = false;
    I.next = 0; I.select = -1;
    pendX = pendY = 0;
  }

  /* A button being chosen on the Options screen, or a key being waited for while a pad is in hand. True: the pad is spoken for this tick. */
  function padChoosing(inGame) {
    if (!padGrab && !keyGiveUp) return false;
    const i = pad.hit.indexOf(true);
    if (padGrab) {
      if (inGame || (SS.game && SS.game.mode !== padGrab.mode)) { padGrab.take(null); return false; }     /* the screen closed under it */
      if (i >= 0) {
        pad.swallow[i] = true; pad.down[i] = false; pad.hit[i] = false;      /* does nothing more until it is let go */
        padGrab.take(okButton(i) ? i : null);
      }
      return true;
    }
    /* a pad cannot type a key: any button gives that up, so nobody is left staring at "Press a key" */
    if (i < 0) return false;
    keyGiveUp();
    if (i !== 0 && i !== 1) return false;                                   /* the d-pad still moves on */
    pad.swallow[i] = true; pad.down[i] = false; pad.hit[i] = false;
    return true;
  }

  I.poll = function (dt) {
    readPad(dt);
    if (S.padBinds !== padSeen) mapPad();
    const play = playing();
    const sheetUp = play && !!(SS.net && SS.net.paused);      /* a duel's pause sheet: the mode stays 'play' */
    if (padChoosing(play && !sheetUp)) { wasPlaying = false; quiet(); return; }
    if (sheetUp) {
      if (pad.hit[9]) I.pause = 2;
      wasPlaying = false;
      quiet();
      padMenu(dt);
      return;
    }
    if (!play) {
      if (pad.hit[9] && SS.game && SS.game.mode === 'pause') I.pause = 2;
      wasPlaying = false;
      quiet();
      padMenu(dt);
      return;
    }
    if (!wasPlaying) {                       /* just started or resumed: buttons already held do not count until let go */
      wasPlaying = true; lastMode = 'play'; navFocus(null);
      for (let i = 0; i < pad.down.length; i++) if (pad.down[i]) { pad.swallow[i] = true; pad.down[i] = false; pad.hit[i] = false; }
    }

    const k = I.keys, G = SS.game || {}, p = G.p, ws = G.ws;
    const down = pad.down, hit = pad.hit;

    /* pad edges, through the player's layout */
    if (padAny(hit, 'jump')) pressJump();
    if (padAny(hit, 'slide')) pressSlide();
    if (padAny(hit, 'reload')) I.reload = true;
    if (padAny(hit, 'next')) I.next = 1;
    if (padAny(hit, 'last')) pressLast();
    if (padAny(hit, 'prev')) I.next = -1;
    for (let i = 0; i < GUN_SLOTS.length; i++) if (padAny(hit, GUN_SLOTS[i])) I.select = i;
    if (padAny(hit, 'grapple')) I.grapplePressed = true;
    if (padAny(hit, 'aim')) pressAim();
    if (padAny(hit, 'fire')) pressFire();
    if (hit[PAD_START]) I.pause = 2;
    if (padAny(hit, 'sprint')) pressSprint();
    if (padAny(hit, 'melee')) I.melee = true;
    if (padAny(hit, 'inspect')) I.inspect = true;

    /* movement: keys, stick and pad add up, never past a full push */
    let mx = 0, my = 0, turn = 0;
    if (held('left')) mx -= 1;
    if (held('right')) mx += 1;
    if (held('forward')) my += 1;
    if (held('back')) my -= 1;
    if (k.ArrowLeft && !actionOf.ArrowLeft) turn -= 1;
    if (k.ArrowRight && !actionOf.ArrowRight) turn += 1;
    let touchRun = false;
    const sm = Math.hypot(I.stickX, I.stickY);
    if (sm > 0.14) {
      const m = SS.clamp((sm - 0.14) / 0.66, 0, 1);            /* full speed before the very edge */
      mx += I.stickX / sm * m; my -= I.stickY / sm * m;
      touchRun = stickRaw >= (shown.sprint ? 0.88 : 0.98) && -I.stickY / sm > 0.55;   /* pushed all the way, forward */
    }
    if (stickEl && shown.sprint !== touchRun) { shown.sprint = touchRun; stickEl.classList.toggle('sprint', touchRun); }
    if (pad.lm > 0) { mx += pad.lx * pad.lm; my -= pad.ly * pad.lm; }
    I.moveX = SS.clamp(mx, -1, 1); I.moveY = SS.clamp(my, -1, 1);

    /* held buttons: a press shorter than a tick still counts as held for that tick */
    I.fire = I.mouseFire || I.touchFire || padAny(down, 'fire') || held('fire') || I.firePressed;
    I.jumpHeld = held('jump') || I.touchJump || padAny(down, 'jump') || I.jump;
    I.ads = (aimToggles() ? latch.aim : I.mouseAds || held('aim') || padAny(down, 'aim')) || I.touchAds;

    /* grapple: held, or latched by a touch tap for as long as the hook is out */
    if (latch.grapple) {
      latch.grappleT += dt;
      const phase = SS.grapple && SS.grapple.state ? SS.grapple.state.phase : 'idle';
      if (phase !== 'idle') latch.grappleSeen = true;
      else if (latch.grappleSeen || latch.grappleT > 0.35) latch.grapple = false;
    }
    I.grapple = held('grapple') || I.mouseGrapple || I.touchGrapple || latch.grapple || padAny(down, 'grapple') || I.grapplePressed;

    /* slide */
    if (S.slideMode === 'toggle') {
      if (latch.slide) {
        latch.slideT += dt;
        if (p && p.sliding) latch.slideSeen = true;
        else if (latch.slideSeen || latch.slideT > 0.8) latch.slide = false;
      }
      I.slideHeld = latch.slide || I.slide;
    } else {
      I.slideHeld = held('slide') || I.touchSlide || padAny(down, 'slide') || I.slide;
    }

    /* sprint: asked for by name (button held or switched on), or automatic (always sprint, or the stick pushed all the way).
       Automatic sprint steps aside for shooting, aiming and reloading so it never gets in the way of the gun. */
    if (latch.sprint) {
      const still = padAny(down, 'sprint') ? false : I.moveY < 0.25 && Math.hypot(I.moveX, I.moveY) < 0.5;
      latch.stillT = still ? latch.stillT + dt : 0;
      if (latch.stillT > 0.2 || I.fire || I.ads) latch.sprint = false;
    }
    const asked = latch.sprint || (S.sprintMode !== 'toggle' && held('sprint'));
    let auto = touchRun || (S.autoSprint === true && I.moveY > 0.3);
    if (auto && (I.fire || (ws && (ws.reload || ws.sinceShot < 0.35)))) auto = false;
    I.sprint = (asked || auto) && !I.ads;

    /* look: mouse deltas are already in lookX/Y; add keys, screen edge, pad and touch */
    I.lookX += turn * 640 * dt;
    /* without pointer lock the cursor stops at the edge of the game, so the edges keep turning the view */
    if (I.freeLook && !I.locked && !I.isTouch && !I.padActive) {
      const e = (I.mouseX - 0.5) * 2;
      if (Math.abs(e) > 0.78) I.lookX += Math.sign(e) * Math.min(1, (Math.abs(e) - 0.78) / 0.2) * 900 * dt;
    }
    const slow = slowdown(dt, pad.rm > 0 || Math.abs(pendX) > 0.05 || Math.abs(pendY) > 0.05);
    if (pad.rm > 0) {
      const m = pad.rm, curve = 0.22 * m + 0.78 * Math.pow(m, 2.4);        /* fine near the centre, fast at the rim */
      pad.boostT = m > 0.97 && Math.abs(pad.rx) > 0.85 && !I.ads ? pad.boostT + dt : 0;
      const boost = 1 + 0.4 * SS.clamp((pad.boostT - 0.12) / 0.25, 0, 1);   /* holding the stick over turns faster */
      const sp = curve * S.padSens * (I.ads ? 0.6 : 1) * slow * dt;
      I.lookX += pad.rx * sp * PAD_YAW * boost; I.lookY += pad.ry * sp * PAD_PITCH;
    } else pad.boostT = 0;
    if (pendX || pendY) {
      const a = 1 - Math.exp(-dt / 0.022), sp = S.touchSens * (I.ads ? 0.75 : 1);
      let dx = pendX * a, dy = pendY * a;
      if (Math.abs(pendX) < 0.6 && Math.abs(pendY) < 0.6) { dx = pendX; dy = pendY; }
      pendX -= dx; pendY -= dy;
      I.lookX += dx * sp * slow; I.lookY += dy * sp * slow;
    }
    /* aiming sensitivity, and up-down inversion when the Options screen's choice differs from the old one player.js applies */
    if (ws && ws.ads > 0.5) { const m = num(S.sensAim, 1, 0.1, 4); I.lookX *= m; I.lookY *= m; }
    if (S.invertY !== undefined && !!S.invertY !== !!S.invert) I.lookY = -I.lookY;

    /* show the switches that are on */
    mark('ads', 'on', I.ads); mark('grapple', 'on', latch.grapple); mark('slide', 'on', latch.slide);
  };

  I.endFrame = function () {
    I.lookX = 0; I.lookY = 0; I.jump = false; I.slide = false; I.next = 0; I.select = -1; I.pause = 0;
    I.firePressed = false; I.reload = false; I.grapplePressed = false; I.melee = false; I.inspect = false;
    pad.hit.length = 0;
  };
})();
