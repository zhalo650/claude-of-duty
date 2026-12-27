'use strict';
/* Claude of Duty: heads-up display, scope, phone layout, how-to screen, extra options and game-over extras.
   Reads game state every tick and writes to the page only when a value changed. */
(function () {
  const SS = window.SS, $ = SS.$;
  const U = SS.hud = {};
  U.ownsLobby = true;                                             /* net.js leaves #lobby to this file */

  /* ---------- the one settings object (contract 19.8): kept here, read by everyone ---------- */
  const S = SS.settings, KEY = 'settings.v2';
  const COLORS = [['#f3ead7', 'Cream'], ['#ffffff', 'White'], ['#39e6ff', 'Cyan'], ['#5dff8f', 'Green'], ['#ffc21a', 'Yellow'], ['#ff5cf0', 'Magenta']];
  const STYLES = [['cross', 'Cross'], ['dot', 'Dot'], ['circle', 'Circle']];
  const HOLD = [['hold', 'Hold'], ['toggle', 'Press to toggle']];
  const NUM = { sens: [0.3, 2.5], sensAim: [0.3, 2], fov: [70, 110], fovKick: [0, 1], shake: [0, 1], bob: [0, 1], volume: [0, 1], assist: [0, 1], padSens: [0.3, 2.5], touchSens: [0.3, 2.5] };
  const ENUM = { quality: ['auto', 'low', 'medium', 'high'], aimMode: ['hold', 'toggle'], sprintMode: ['hold', 'toggle'], slideMode: ['hold', 'toggle'], autofire: ['touch', 'always', 'never'] };
  const defaults = () => ({ sens: 1, sensAim: 1, invertY: false, fov: 74, fovKick: 1, shake: 1, bob: 1, volume: 1, quality: 'auto', aimMode: 'hold', sprintMode: 'hold',
    slideMode: 'hold', autoSprint: false, autoMantle: true, autoReload: true, crosshair: { style: 'cross', size: 1, color: '#f3ead7' }, hitMarkers: true,
    damageNumbers: false, colorSafe: false, showFps: false, hints: true, assist: 0.6, binds: {}, padBinds: {}, sound: true, autofire: 'touch', padSens: 1, touchSens: 1 });
  /* whatever was stored, every key ends up with a value of the right kind */
  function cleanSettings() {
    const d = defaults();
    for (const k in d) {
      const v = S[k];
      if (NUM[k]) S[k] = typeof v === 'number' && isFinite(v) ? SS.clamp(v, NUM[k][0], NUM[k][1]) : d[k];
      else if (ENUM[k]) { if (ENUM[k].indexOf(v) < 0) S[k] = d[k]; }
      else if (k === 'crosshair') {
        const c = v && typeof v === 'object' ? v : {};
        S[k] = { style: STYLES.some((q) => q[0] === c.style) ? c.style : 'cross', size: typeof c.size === 'number' ? SS.clamp(c.size, 0.6, 2) : 1,
          color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : d.crosshair.color };
      } else if (k === 'binds') { if (!v || typeof v !== 'object') S[k] = {}; }
      else if (k === 'padBinds') {          /* action: button number; cleaned in place, input.js may hold the object */
        if (!v || typeof v !== 'object' || Array.isArray(v)) S[k] = {};
        else for (const a in v) if (!(Number.isInteger(v[a]) && v[a] >= 0 && v[a] < 32)) delete v[a];
      }
      else if (typeof v !== 'boolean') S[k] = d[k];
    }
    S.invert = false;                       /* the old name: invertY is the one that counts, never both at once */
    S.toggleAim = S.aimMode === 'toggle';   /* input.js's older name for the same choice */
    S.music = false;
  }
  (function loadSettings() {
    const saved = SS.store.get(KEY, null);
    if (saved && typeof saved === 'object') Object.assign(S, saved);
    else {                                  /* the first visit since there were more options: carry the old ones over */
      const old = SS.store.get('settings', {}) || {};
      if (old.invert) S.invertY = true;
      if (old.toggleAim) S.aimMode = 'toggle';
      if (old.sprintMode === 'auto') { S.autoSprint = true; S.sprintMode = 'hold'; }
      S.assist = old.assist === false ? 0 : 0.6;
    }
    if (typeof S.assist === 'boolean') S.assist = S.assist ? 0.6 : 0;
    cleanSettings();
    SS.saveSettings = () => SS.store.set(KEY, S);
  })();
  const el = {}, last = {};
  let slots = [], dirs = [], bannerT = 0, toastT = 0, lessonT = 0, hitT = 0, rctx = null, defaultHint = '', ready = false;
  let techHold = 0, techRes = '', hpLag = 100, hpPrev = 100, hpHitT = 0, upT = 0, upSlot = -1, maxCharges = 1, howFrom = null, layoutCls = '';
  let alive = 0, bestStreak = 0;                                    /* for the game-over screen */
  let radarT = 0;
  const NUMS = new Intl.NumberFormat('en-US');                      /* made at load: the first one costs about 12 ms */
  const fmtNum = (v) => NUMS.format(v);
  fmtNum(1000);
  const PAIR = 'Twin Rivets', PAIR_TIME = 2.5;                      /* the Rivet as a pair (contract 19.3) */
  let pairDue = false, pairT = 0, waiting = null;                   /* its banner, and one that has to wait behind it */
  const LATE = 0.25, EARLY = 0.25;                                  /* how far outside the bounce window a press still counts */
  let pressAge = 9, lateT = 0, quiet = null;                        /* a window nobody pressed for closes without a MISS */
  const isPair = (i) => i === 0 && !!SS.game.ws.akimbo;
  const RES = { rounds: 'rounds', shells: 'shells', cells: 'cells', rockets: 'rockets' };
  let v3 = null;
  let cueHold = 0, cueRes = '';                                     /* the small cue for the kick and the mantle boost */
  const CUE = { kick: 'Kick', mantle: 'Boost' };
  let hudWatch = null;
  let avoidNodes = [], avoidT = 0, avoidN = 0, mkDir = 0;           /* HUD boxes the waypoint must not sit on */
  const avoid = [], box = { l: 0, t: 0, r: 0, b: 0 }, spot = { x: 0, y: 0 };
  /* the 1v1 arena (contract 19.4) */
  let dueling = false, dState = '', fightT = 0, killT = 0, killLine = '', killedBy = '', overShown = false, armT = 0;
  let asked = false, foeAsked = false, foeGone = false, lastDuel = '', lobbyKey = null;

  /* play a CSS animation again without reading the layout back: swap between two classes that name twin animations */
  function restart(node, a, b) {
    const next = node.classList.contains(a) ? b : a;
    node.classList.remove(a, b); node.classList.add(next);
  }
  /* write to the page only when a value really changed */
  function set(key, node, prop, val) {
    if (last[key] === val) return;
    last[key] = val;
    if (prop === 'text') node.textContent = val;
    else if (prop === 'hidden') node.hidden = val;
    else if (prop === 'cls') node.className = val;
    else if (prop.charAt(0) === '-') node.style.setProperty(prop, val);
    else node.style[prop] = val;
  }
  function flag(key, node, name, on) { on = !!on; if (last[key] !== on) { last[key] = on; node.classList.toggle(name, on); } }
  /* a circle of radius r filled from the top up to fraction f */
  function arc(key, node, r, f) {
    const c = 2 * Math.PI * r;
    set(key, node, 'strokeDasharray', (c * SS.clamp(f, 0, 1)).toFixed(1) + ' ' + (c + 1).toFixed(1));
  }

  U.init = function () {
    ['hud', 'hp', 'hp-lag', 'hp-fill', 'hp-floor', 'hp-num', 'hp-hit', 'hp-warn', 'wave-num', 'foes-num', 'score-num', 'combo', 'combo-fill', 'mates',
      'boss', 'boss-fill', 'boss-name', 'boss-mode', 'boss-t1', 'boss-t2', 'banner', 'banner-main', 'banner-sub', 'xhair', 'hitmark', 'dmg-dirs',
      'speedo', 'speed-num', 'od-wrap', 'od-fill', 'weapons', 'hint', 'vignette', 'radar', 'dread', 'dread-dist', 'dread-tag', 'dread-arrow', 'objective', 'obj-label', 'obj-count',
      'obj-bar', 'obj-fill', 'marker', 'scope', 'scope-charge', 'touch', 'cue', 'cue-sweet', 'cue-hand', 'cue-word',
      'mk-label', 'mk-dist', 'gmark', 'gtick', 'killpops', 'grip', 'grip-fill', 'grip-word', 'tech', 'tech-sweet', 'tech-fill', 'tech-hand', 'tech-label', 'reload-cue', 'ammo', 'ammo-prompt', 'ammo-gun',
      'ammo-res-num', 'ammo-res-name', 'ammo-magarc', 'ammo-relarc', 'ammo-mag', 'ability', 'ab-cd', 'ab-pips', 'ab-key',
      'duel', 'duel-dim', 'duel-me', 'duel-foe', 'duel-to', 'duel-foe-name', 'duel-kill', 'duel-count', 'duel-down', 'duel-by', 'duel-down-n',
      'duel-safe', 'lobby', 'duel-result', 'dr-title', 'dr-me', 'dr-foe', 'dr-line', 'dr-rematch', 'dr-leave'].forEach((id) => { el[id] = $(id); });
    rctx = el.radar.getContext('2d');
    v3 = new THREE.Vector3();
    for (let i = 0; i < 4; i++) {
      const d = document.createElement('div'); d.className = 'dd'; el['dmg-dirs'].appendChild(d);
      dirs.push({ d, t: 0 });
    }
    SS.game.WEAPONS.forEach((w, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'wslot'; b.tabIndex = -1;
      b.innerHTML = '<span class="k"></span><span class="mk"></span><span class="n"></span><span class="a"><b></b><small></small></span><i class="pm" aria-hidden="true"></i>';
      b.children[0].textContent = String(i + 1); b.children[2].textContent = w.name;
      b.addEventListener('click', () => {
        if (SS.game.ws.index === i) SS.input.reload = true; else SS.game.switchWeapon(i, true);
        b.blur();
      });
      el.weapons.appendChild(b);
      slots.push({ b, mk: b.children[1], name: b.children[2], mag: b.children[3].children[0], res: b.children[3].children[1] });
    });
    /* pressed look for the thumb buttons */
    ['btn-fire', 'btn-jump', 'btn-slide', 'btn-grapple', 'btn-ads', 'btn-reload'].forEach((id) => {
      const b = $(id); el[id] = b;
      b.addEventListener('touchstart', () => b.classList.add('down'), { passive: true });
      const up = () => b.classList.remove('down');
      b.addEventListener('touchend', up); b.addEventListener('touchcancel', up);
    });
    avoidNodes = Array.from(document.querySelectorAll('.hud-tl > *, .score, .combo-line, #radar, #btn-pause, #objective, #boss, ' +
      '#weapons, #ammo, #ability, #speedo, #hint, #fps, #stick, #touch button'));
    for (let i = 0; i < 4; i++) {                                   /* the kill pops, made now and reused */
      const d = make('b', '', el.killpops);
      make('span', '', d); make('em', 'Weak point', d);
      d.hidden = true;
      pops.push({ d, t: 0, slot: 0, fresh: false, weak: false, bot: null, text: '' });
    }
    wireTouchExtras();
    wireHow();
    wireDuel();
    if ($('how-pair-wave')) $('how-pair-wave').textContent = String(SS.bal ? SS.bal('weapons.pistol.akimbo.wave', 11) : 11);
    wireOptions();
    wireLoading();
    hudWatch = new MutationObserver(() => { if (el.hud.hidden) { duelClear(); fpsGap(); } U.layout(); });
    hudWatch.observe(el.hud, { attributes: true, attributeFilter: ['hidden'] });
    addEventListener('resize', () => { avoidT = 0; U.layout(); });
    U.layout();
    ready = true;
    /* after the other modules have started, and with the real fonts if they come in time */
    const soon = () => setTimeout(warm, 60);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(soon); else soon();
  };

  /* One dry update on the title screen: the display is laid out, its text shaped, the radar canvas and this file's code
     run once, unseen, so that the first update of a run is as cheap as any other (contract 19.1). */
  function warm() {
    const G = SS.game;
    if (U.warmed || !ready || !G || G.mode !== 'menu' || !el.hud.hidden) return;
    U.warmed = true;
    el.hud.style.visibility = 'hidden';
    el.hud.hidden = false;
    const shut = ['grip', 'grip-word', 'tech', 'cue', 'reload-cue', 'marker', 'boss', 'killpops', 'gmark', 'gtick'].map((id) => el[id]).filter((n) => n && n.hidden);
    for (const n of shut) n.hidden = false;
    try {
      el.hud.getBoundingClientRect();
      U.update(0);
      const g = rctx;                                             /* every shape the radar draws, filled and stroked once */
      g.beginPath(); g.arc(30, 30, 3, 0, 7); g.rect(40, 40, 6, 6); g.moveTo(60, 56); g.lineTo(64, 60); g.lineTo(60, 64); g.closePath(); g.fill(); g.stroke();
      g.getImageData(0, 0, 1, 1);
      g.clearRect(0, 0, 132, 132);
      el.hud.getBoundingClientRect();
    } catch (e) { console.warn('hud warm-up: ' + e.message); }
    for (const n of shut) n.hidden = true;
    el.hud.hidden = true;
    el.hud.style.visibility = '';
    if (hudWatch) hudWatch.takeRecords();                           /* it was never really shown */
    U.reset();
  }

  /* Punch button, and a tap on the ammo number to look the gun over. Both set the same one-tick fields the keys do. */
  function wireTouchExtras() {
    const b = $('btn-melee');
    b.addEventListener('touchstart', () => { if (SS.game.mode === 'play') SS.input.melee = true; b.classList.add('down'); }, { passive: true });
    const up = () => b.classList.remove('down');
    b.addEventListener('touchend', up); b.addEventListener('touchcancel', up);
    el.ammo.querySelector('.ammo-ring').addEventListener('touchstart', () => { if (SS.game.mode === 'play') SS.input.inspect = true; }, { passive: true });
  }

  /* Touch screens. Wide: the view keeps the whole screen and the thumb controls float over its right side,
     see-through and clear of the gun. Tall: the controls get their own strip under the view. */
  U.layout = function () {
    const cls = SS.input.isTouch && !el.hud.hidden ? (innerWidth >= innerHeight ? 'deck-land' : 'deck-port') : '';
    if (cls === layoutCls) return;
    layoutCls = cls; avoidT = 0;
    const c = document.body.classList;
    c.toggle('deck', !!cls); c.toggle('deck-land', cls === 'deck-land'); c.toggle('deck-port', cls === 'deck-port');
    if (SS.world.renderer) SS.world.resize();
  };

  /* ---------- how to play ---------- */
  /* The keys and gamepad panels name the buttons as they are bound now (C11-08): each [data-bind="key:jump"] or
     [data-bind="pad:jump"] span is rewritten as the panel opens and whenever a binding changes. */
  const PAD_WORDS = { sprint: ['L3', 'Click the left stick'], melee: ['R3', 'Click the right stick'] };
  function fillHow() {
    const list = SS.input.bindings ? SS.input.bindings() : null, codes = {};
    for (const q of list || []) codes[q.action] = q.codes || [].concat(q.code || []);
    const names = (a) => {                              /* at most two different names; Right Ctrl and Right Shift say nothing new */
      const out = [];
      for (const c of codes[a] || []) {
        if (/^(ControlRight|ShiftRight|NumpadEnter|Enter|Arrow)/.test(c) && out.length) continue;
        const n = keyName(c);
        if (out.indexOf(n) < 0 && out.length < 2) out.push(n);
      }
      return out.length ? out : ['None'];
    };
    document.querySelectorAll('#screen-how [data-bind]').forEach((node) => {
      const at = node.dataset.bind.indexOf(':'), kind = node.dataset.bind.slice(0, at), action = node.dataset.bind.slice(at + 1);
      let keys, sep = ' or ', words = '';
      if (kind === 'pad') {
        const usual = node.dataset.usual || (node.dataset.usual = PAD_WORDS[action] ? PAD_WORDS[action][0] : node.textContent.replace(/ or /, '|'));
        const label = padName(action, usual.replace('|', ' or '));
        if (PAD_WORDS[action] && label === PAD_WORDS[action][0]) words = PAD_WORDS[action][1];
        else { keys = label.split(' or '); if (PAD_WORDS[action]) keys[0] = 'Press ' + keys[0]; }
      } else {
        if (!list) return;
        if (action === 'move') { keys = ['forward', 'left', 'back', 'right'].map((a) => names(a)[0]); sep = ''; }
        else if (action === 'guns') {
          keys = [1, 2, 3, 4, 5].map((i) => names('weapon' + i)[0]); sep = ' ';
          if (keys.join('') === '12345') { keys = ['1', '5']; sep = ' to '; }
        } else keys = names(action);
      }
      const made = keys ? keys.join(sep) + '|' + keys.length : words;
      if (node.dataset.made === made) return;
      node.dataset.made = made;
      node.textContent = words;
      if (keys) keys.forEach((n, i) => { if (i && sep) node.append(sep); make('kbd', n, node); });
    });
  }
  function wireHow() {
    const how = $('screen-how');
    const pick = (kind) => {
      how.querySelectorAll('[data-how]').forEach((t) => t.setAttribute('aria-selected', t.dataset.how === kind ? 'true' : 'false'));
      how.querySelectorAll('[data-how-panel]').forEach((d) => { d.hidden = d.dataset.howPanel !== kind; });
    };
    const open = (from) => {
      howFrom = $(from); howFrom.hidden = true; how.hidden = false; how.scrollTop = 0;
      fillHow();
      pick(SS.input.padActive ? 'pad' : SS.input.isTouch || matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys');
    };
    $('btn-how').addEventListener('click', () => open('screen-title'));
    $('btn-how-2').addEventListener('click', () => open('screen-pause'));
    $('btn-how-back').addEventListener('click', () => { how.hidden = true; if (howFrom) howFrom.hidden = false; howFrom = null; });
    how.querySelectorAll('[data-how]').forEach((t) => t.addEventListener('click', () => pick(t.dataset.how)));
    SS.on('settings', (key) => { if (!how.hidden && (key === 'binds' || key === 'padBinds' || key === 'reset')) fillHow(); });
  }

  /* ---------- the Options screen ---------- */
  const widgets = [];                               /* every control knows how to read itself back from the settings */
  let listening = null, optionsBuilt = false, inOptions = false;
  const pct = (v) => Math.round(v * 100) + '%', times = (v) => v.toFixed(1) + 'x';

  U.set = function (key, value) {
    if (key.indexOf('crosshair.') === 0) { const c = Object.assign({}, S.crosshair); c[key.slice(10)] = value; key = 'crosshair'; value = c; }
    S[key] = value;
    cleanSettings();
    changed(key);
  };
  function changed(key) {
    SS.saveSettings();
    applyLook();
    SS.emit('settings', key, S[key]);
    if (SS.audio.applySettings) SS.audio.applySettings();
    syncOptions();
  }
  function resetSettings() {
    Object.assign(S, defaults());
    cleanSettings();
    const inp = SS.input;
    if (inp.resetBinds) inp.resetBinds();
    for (const k in defaults()) SS.emit('settings', k, S[k]);
    changed('reset');
  }
  /* what the display itself shows of the settings */
  function applyLook() {
    const c = S.crosshair;
    for (const node of [el.xhair, $('xh-prev')]) {
      if (!node) continue;
      node.style.setProperty('--xc', c.color);
      node.style.setProperty('--xs', c.size.toFixed(2));
      node.classList.toggle('xh-cross', c.style === 'cross');
      node.classList.toggle('xh-dot', c.style === 'dot');
      node.classList.toggle('xh-circle', c.style === 'circle');
    }
    document.body.classList.toggle('color-safe', S.colorSafe);
    fNode = $('fps');
    if (fNode) fNode.hidden = !S.showFps;
    if (S.showFps !== fOn) { fOn = S.showFps; if (fOn) fpsClear(); }     /* switched on: start counting from here */
    if (!S.damageNumbers) clearNumbers();
  }

  function make(tag, text, parent, cls) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    parent.appendChild(e);
    return e;
  }
  function row(group, key, label) {
    const r = make('div', '', group, 'opt');
    r.dataset.opt = key;
    make('span', label, r, 'opt-l');
    return make('span', '', r, 'opt-c');
  }
  function press(parent, text, cls, fn) {
    const b = make('button', text, parent, cls);
    b.type = 'button';
    b.addEventListener('click', () => { if (SS.audio.init) SS.audio.init(); fn(b); if (SS.audio.play) SS.audio.play('ui'); });
    return b;
  }
  const getv = (key) => (key.indexOf('crosshair.') === 0 ? S.crosshair[key.slice(10)] : S[key]);
  /* a slider with a button either side, so a pad or a thumb can use it too */
  function range(group, key, label, min, max, step, fmt) {
    const c = row(group, key, label), nudge = (d) => U.set(key, +SS.clamp(Math.round((getv(key) + d * step) / step) * step, min, max).toFixed(3));
    const less = press(c, '\u2212', 'ob', () => nudge(-1));
    const input = make('input', '', c);
    input.type = 'range'; input.min = min; input.max = max; input.step = step; input.tabIndex = 0;
    input.setAttribute('aria-label', label);
    const more = press(c, '+', 'ob', () => nudge(1));
    less.setAttribute('aria-label', label + ' down'); more.setAttribute('aria-label', label + ' up');
    const out = make('output', '', c);
    input.addEventListener('input', () => U.set(key, +input.value));
    widgets.push(() => { input.value = getv(key); out.textContent = fmt(+getv(key)); });
  }
  function toggle(group, key, label) {
    const c = row(group, key, label), b = press(c, '', 'ob ob-wide', () => U.set(key, !S[key]));
    widgets.push(() => { b.textContent = S[key] ? 'On' : 'Off'; b.setAttribute('aria-pressed', String(!!S[key])); b.setAttribute('aria-label', label); });
  }
  function choice(group, key, label, list) {
    const c = row(group, key, label);
    const b = press(c, '', 'ob ob-wide', () => { const i = list.findIndex((q) => q[0] === getv(key)); U.set(key, list[(i + 1) % list.length][0]); });
    widgets.push(() => {
      const q = list.find((o) => o[0] === getv(key)) || list[0];
      b.textContent = q[1];
      if (key === 'crosshair.color') b.style.borderColor = q[0];
    });
  }

  /* ---------- keys: input.js says what is bound and takes the new key ---------- */
  const ACTIONS = { forward: 'Move forward', up: 'Move forward', back: 'Move back', down: 'Move back', left: 'Move left', right: 'Move right', jump: 'Jump', slide: 'Slide',
    sprint: 'Sprint', fire: 'Fire', aim: 'Aim', ads: 'Aim', reload: 'Reload', melee: 'Punch', grapple: 'Grapple', inspect: 'Look over', lookover: 'Look over',
    weapon1: 'Gun 1', weapon2: 'Gun 2', weapon3: 'Gun 3', weapon4: 'Gun 4', weapon5: 'Gun 5', last: 'Last gun', lastWeapon: 'Last gun', next: 'Next gun', pause: 'Pause' };
  function keyName(code) {
    if (Array.isArray(code)) code = code[0];
    if (code && SS.input.keyName) return SS.input.keyName(code);
    if (code === undefined || code === null || code === '') return 'None';
    const m = { Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Alt', Escape: 'Esc',
      Mouse0: 'Left click', Mouse1: 'Middle click', Mouse2: 'Right click', Mouse3: 'Side button 1', Mouse4: 'Side button 2' };
    return m[code] || String(code).replace(/^Key|^Digit|^Arrow/, '');
  }
  function bindings() {
    const inp = SS.input;
    if (!inp.bindings) return null;
    const b = inp.bindings();
    if (!b) return null;
    return Array.isArray(b) ? b.map((q) => ({ action: q.action, code: q.code !== undefined ? q.code : q.codes, label: q.label }))
      : Object.keys(b).map((k) => ({ action: k, code: b[k] }));
  }
  /* gamepad buttons (contract 19.8): only when input.js can take them */
  const padBinding = () => { const i = SS.input; return !!(i.rebindPad && i.padLabel && i.padCapture); };
  const padName = (action, d) => (SS.input.padLabel ? SS.input.padLabel(action) || d : d);
  let listenGen = 0;                                /* a capture that was given up must not bind when it answers late */
  function stopListening() {
    if (!listening) return;
    const give = listening;
    listening = null; listenGen++;
    give();
    syncOptions();
  }
  function listen(action, button) {
    stopListening();
    const take = (code) => {                          /* null: Escape, nothing changes */
      listening = null;
      if (code && SS.input.rebind) { SS.input.rebind(action, code); changed('binds'); } else syncOptions();
    };
    button.textContent = 'Press a key';
    if (SS.input.capture) { listening = SS.input.capture(take); return; }
    const got = (e) => {
      e.preventDefault(); e.stopImmediatePropagation();
      done();
      const code = e.type === 'mousedown' ? 'Mouse' + e.button : e.code;
      take(code === 'Escape' ? null : code);
    };
    const done = () => { removeEventListener('keydown', got, true); removeEventListener('mousedown', got, true); };
    addEventListener('keydown', got, true); addEventListener('mousedown', got, true);
    listening = done;
  }
  /* the next pad button goes to this action; Escape or a click gives up */
  function listenPad(action, button) {
    stopListening();
    const gen = ++listenGen;
    let cancel = null, key = null;
    const done = () => { removeEventListener('keydown', key, true); removeEventListener('mousedown', key, true); if (typeof cancel === 'function') cancel(); };
    key = (e) => {
      if (e.type === 'keydown' && e.code !== 'Escape') return;
      if (e.type === 'keydown') { e.preventDefault(); e.stopImmediatePropagation(); }
      stopListening();
    };
    listening = done;
    button.textContent = 'Press a pad button';
    cancel = SS.input.padCapture((index) => {
      if (gen !== listenGen) return;
      listening = null;
      cancel = null;
      done();
      if (typeof index === 'number' && index >= 0) { SS.input.rebindPad(action, index); changed('padBinds'); } else syncOptions();
    });
    if (listening === done) { addEventListener('keydown', key, true); addEventListener('mousedown', key, true); }
  }
  function keyRows(group) {
    const list = bindings();
    if (!list || !SS.input.rebind) return;
    const pads = padBinding();
    make('h4', pads ? 'Keys, mouse and gamepad buttons' : 'Keys and mouse buttons', group);
    for (const q of list) {
      const label = q.label || ACTIONS[q.action] || q.action, c = row(group, 'bind.' + q.action, label);
      const b = press(c, '', 'ob ob-wide', () => listen(q.action, b));
      widgets.push(() => { const now = (bindings() || []).find((o) => o.action === q.action); if (!listening) b.textContent = keyName(now && now.code); });
      if (!pads || (SS.input.padRebindable ? !SS.input.padRebindable(q.action) : /^(forward|back|left|right|up|down|pause)$/.test(q.action))) continue;   /* moving is the stick's own, Start pauses */
      c.classList.add('two');
      const pb = press(c, '', 'ob ob-wide ob-pad', () => listenPad(q.action, pb));
      widgets.push(() => {
        const n = SS.input.padLabel(q.action) || 'None';
        if (!listening) pb.textContent = /pad/i.test(n) ? n : 'Pad ' + n;
        b.setAttribute('aria-label', label + ', key ' + b.textContent);
        pb.setAttribute('aria-label', label + ', gamepad ' + n);
      });
    }
  }

  function buildOptions() {
    if (optionsBuilt) return;
    optionsBuilt = true;
    const root = $('options');
    const group = (name) => { const g = make('section', '', root, 'opt-group'); make('h3', name, g); return g; };
    let g = group('Controls');
    range(g, 'sens', 'Look speed', 0.3, 2.5, 0.1, times);
    range(g, 'sensAim', 'Look speed while aiming', 0.3, 2, 0.1, times);
    toggle(g, 'invertY', 'Invert up and down');
    choice(g, 'aimMode', 'Aim button', HOLD);
    choice(g, 'sprintMode', 'Sprint button', HOLD);
    choice(g, 'slideMode', 'Slide button', HOLD);
    range(g, 'padSens', 'Gamepad look speed', 0.3, 2.5, 0.1, times);
    range(g, 'touchSens', 'Touch look speed', 0.3, 2.5, 0.1, times);
    range(g, 'assist', 'Aim help on touch and gamepad', 0, 1, 0.1, pct);
    keyRows(g);
    g = group('Video');
    range(g, 'fov', 'Field of view', 70, 110, 2, (v) => Math.round(v) + '\u00b0');
    choice(g, 'quality', 'Quality', [['auto', 'Automatic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]);
    toggle(g, 'showFps', 'Show frames per second');
    g = group('Audio');
    toggle(g, 'sound', 'Sound');
    range(g, 'volume', 'Volume', 0, 1, 0.1, pct);
    g = group('Gameplay');
    toggle(g, 'autoReload', 'Reload an empty gun by itself');
    toggle(g, 'autoSprint', 'Always sprint');
    toggle(g, 'autoMantle', 'Climb ledges by itself');
    choice(g, 'autofire', 'Fire when a robot is in your sights', [['touch', 'On touch screens'], ['always', 'Always'], ['never', 'Never']]);
    toggle(g, 'hitMarkers', 'Hit markers');
    toggle(g, 'damageNumbers', 'Damage numbers');
    toggle(g, 'hints', 'Tips while you play');
    g = group('Crosshair');
    const box = make('div', '', g, 'xh-box'), prev = make('div', '', box, 'xh');
    prev.id = 'xh-prev';
    for (let i = 0; i < 4; i++) make('i', '', prev);
    make('u', '', prev);
    choice(g, 'crosshair.style', 'Shape', STYLES);
    range(g, 'crosshair.size', 'Size', 0.6, 2, 0.2, times);
    choice(g, 'crosshair.color', 'Colour', COLORS);
    g = group('Accessibility');
    toggle(g, 'colorSafe', 'Colours that do not rely on red and green');
    range(g, 'shake', 'Screen shake', 0, 1, 0.1, pct);
    range(g, 'bob', 'Head and gun bob', 0, 1, 0.1, pct);
    range(g, 'fovKick', 'View widening at speed', 0, 1, 0.1, pct);
    /* anything another module describes that has no place above */
    const known = defaults();
    let more = null;
    for (const o of SS.settingsSpec || []) {
      if (!o || !o.key || o.key in known || /^(music|invert|toggleAim)$/.test(o.key)) continue;
      more = more || group('More');
      const label = o.label || o.key;
      if (o.type === 'range') range(more, o.key, label, o.min, o.max, o.step || 0.1, (v) => String(v));
      else if (o.type === 'select') choice(more, o.key, label, (o.options || []).map((q) => (Array.isArray(q) ? q : q && q.value !== undefined ? [q.value, q.label || String(q.value)] : [q, String(q)])));
      else toggle(more, o.key, label);
    }
    applyLook();
    syncOptions();
  }
  function syncOptions() { if (optionsBuilt) for (const w of widgets) w(); }

  /* ---------- the pause sheet: the controls, or the options in their place ---------- */
  function controlList() {
    const inp = SS.input, b = {};
    for (const q of bindings() || []) b[q.action] = q.code;
    const k = (a, d) => keyName(b[a] !== undefined ? b[a] : d);
    if (inp.padActive) return [['Move', 'Left stick'], ['Look', 'Right stick'], ['Sprint', padName('sprint', 'L3')], ['Jump', padName('jump', 'A')], ['Slide', padName('slide', 'B')],
      ['Fire', padName('fire', 'RT')], ['Aim', padName('aim', 'LT')], ['Reload', padName('reload', 'X')], ['Grapple', padName('grapple', 'LB')], ['Punch', padName('melee', 'R3')],
      ['Next gun', padName('next', 'Y or RB')], ['Look over', padName('inspect', 'D-pad up')], ['Pause', padName('pause', 'Start')]];
    if (inp.isTouch) return [['Move', 'Left thumb'], ['Look', 'Right thumb'], ['Sprint', 'Push the stick all the way'], ['Jump', 'JUMP'], ['Slide', 'SLIDE'], ['Fire', 'FIRE'],
      ['Aim', 'AIM'], ['Reload', 'LOAD'], ['Grapple', 'HOOK'], ['Punch', 'PUNCH'], ['Switch gun', 'Tap a gun'], ['Look over', 'Tap the ammo']];
    return [['Move', b.forward !== undefined ? [k('forward'), k('left'), k('back'), k('right')].join(' ') : 'W A S D'], ['Look', 'Mouse'], ['Sprint', k('sprint', 'ShiftLeft')],
      ['Jump', k('jump', 'Space')], ['Slide', k('slide', 'KeyC')], ['Fire', k('fire', 'Mouse0')], ['Aim', k('aim', 'Mouse2')], ['Reload', k('reload', 'KeyR')],
      ['Grapple', k('grapple', 'KeyQ')], ['Punch', k('melee', 'KeyV')], ['Guns', '1 to 5, wheel']].concat(b.last !== undefined ? [['Last gun', k('last')]] : [], [['Look over', k('inspect', 'KeyF')], ['Pause', 'Esc or P']]);
  }
  function fillControls() {
    const list = $('pause-keys');
    list.textContent = '';
    for (const q of controlList()) { const d = make('div', '', list); make('dt', q[0], d); make('dd', q[1], d); }
  }
  /* main.js shows #screen-pause both ways; #btn-back is there only when it was opened as Options from the title */
  function sheet(wantOptions) {
    const fromTitle = !$('btn-back').hidden;
    inOptions = fromTitle || wantOptions;
    if (inOptions) buildOptions(); else fillControls();
    $('options-view').hidden = !inOptions;
    $('pause-view').hidden = inOptions;
    $('opt-close').hidden = fromTitle;
    $('screen-pause').classList.toggle('opts', inOptions);
    syncOptions();
  }
  function wireOptions() {
    const screen = $('screen-pause');
    $('btn-opts-2').addEventListener('click', () => sheet(true));
    $('opt-close').addEventListener('click', () => { stopListening(); sheet(false); });
    $('opt-reset').addEventListener('click', resetSettings);
    let was = screen.hidden, back = $('btn-back').hidden;
    const watch = new MutationObserver(() => {
      /* a pause begins or ends: bring the frame readout up to date and leave the gap out of it */
      if (S.showFps) { drawFps(); fpsGap(); }
      if (screen.hidden) { was = true; stopListening(); return; }
      const nowBack = $('btn-back').hidden;
      if (was || nowBack !== back) sheet(false);
      was = false; back = nowBack;
    });
    for (const node of [screen, $('btn-back')]) watch.observe(node, { attributes: true, attributeFilter: ['hidden'] });
    for (const id of ['btn-options', 'btn-pause']) $(id).addEventListener('click', () => setTimeout(() => { if (!screen.hidden) sheet(false); }, 0));
    cleanSettings();                                /* main.js may have laid a snapshot over them since load */
    applyLook();
  }

  /* ---------- while the sounds load: a bar under the start buttons ---------- */
  function wireLoading() {
    const bar = $('load-bar'), fill = bar.firstElementChild;
    let shown = 0, heard = 0, since = performance.now(), running = false;
    SS.on('audio', (what, n) => { if (what === 'progress') heard = +n || 0; });
    const tick = () => {
      const busy = !!document.querySelector('button[data-diff][aria-busy]');
      if (!busy) { bar.hidden = true; running = false; return; }
      running = true;
      const A = SS.audio, real = A.loadProgress ? +A.loadProgress() || 0 : heard;
      /* without a figure from the audio module it creeps towards full and never claims to be done */
      const guess = 0.95 * (1 - Math.exp(-(performance.now() - since) / 4000));
      shown = Math.max(shown, SS.clamp(real || guess, 0, 1));
      bar.hidden = false;
      fill.style.width = Math.round(shown * 100) + '%';
      setTimeout(tick, 150);
    };
    /* audio.js may mark the buttons before or after this runs: watch for it as well as looking now */
    const watch = new MutationObserver(() => { if (!running) { since = performance.now(); shown = 0; tick(); } });
    for (const b of document.querySelectorAll('button[data-diff]')) watch.observe(b, { attributes: true, attributeFilter: ['aria-busy'] });
    tick();
  }

  /* ---------- damage numbers (event dmg; off unless asked for) ---------- */
  const nums = [];
  let numNext = 0, lastHitKind = '';
  function addDamage(a, y, z, amount, crit, armored, dead) {
    let x = a;
    if (a && typeof a === 'object') { x = a.x; y = a.y; z = a.z; amount = a.amount; crit = a.crit; armored = a.armored; dead = a.dead; }
    if (!ready || !S.damageNumbers || !(amount > 0) || !isFinite(x)) return;
    let n = null;
    for (const q of nums) if (q.t > 0 && q.age === 0 && Math.abs(q.x - x) + Math.abs(q.z - z) < 1.6) { n = q; break; }     /* the pellets of one shot */
    if (!n) {
      if (nums.length < 14) nums.push({ d: make('b', '', $('dmg-nums'), 'dn'), t: 0 });
      n = nums[numNext % nums.length]; numNext++;
      n.sum = 0; n.kind = ''; n.jit = ((numNext * 37) % 41) - 20;
    }
    n.x = x; n.y = y; n.z = z; n.sum += amount; n.t = 0.8; n.age = 0;
    if (dead) n.kind = 'kill'; else if (crit && n.kind !== 'kill') n.kind = 'crit'; else if (armored && !n.kind) n.kind = 'armored';
  }
  function clearNumbers() { for (const n of nums) { n.t = 0; n.d.style.display = 'none'; } }
  function updateNumbers(dt) {
    if (!nums.length) return;
    const W2 = SS.world.width || innerWidth, H2 = SS.world.height || innerHeight;
    for (const n of nums) {
      if (!(n.t > 0)) continue;
      if (n.age === 0) {                          /* the hit event of the same tick says what kind it was */
        if (!n.kind) n.kind = lastHitKind;
        n.d.className = 'dn ' + n.kind; n.d.textContent = String(Math.max(1, Math.round(n.sum)));
      }
      n.age += dt; n.t -= dt;
      const q = n.t > 0 ? project(n.x, n.y, n.z) : null;
      if (!q || !q.on) { n.d.style.display = 'none'; continue; }
      n.d.style.display = '';
      n.d.style.opacity = SS.clamp(n.t * 3, 0, 1).toFixed(2);
      n.d.style.transform = 'translate(' + Math.round((q.x + 1) / 2 * W2 + n.jit) + 'px,' + Math.round((1 - q.y) / 2 * H2 - 18 - n.age * 46) + 'px)';
    }
    lastHitKind = '';
  }
  SS.on('dmg', addDamage);

  /* ---------- threat arrows (event threat: a robot's wind-up that the player cannot see) ---------- */
  const warns = [];
  function addThreat(x, y, z, kind, seconds) {
    if (!ready || !isFinite(x) || !isFinite(z)) return;
    let n = null;
    for (const q of warns) if (q.t > 0 && Math.abs(q.x - x) + Math.abs(q.z - z) < 1.5) { n = q; break; }
    if (!n) for (const q of warns) if (!(q.t > 0)) { n = q; break; }
    if (!n) {
      if (warns.length < 6) warns.push(n = { d: make('i', '', $('dmg-nums'), 'thr'), t: 0 });
      else n = warns.reduce((a, b) => (a.t < b.t ? a : b));
      n.d.style.display = 'none';
    }
    n.x = x; n.y = y; n.z = z; n.t = SS.clamp(+seconds || 1, 0.4, 3);
  }
  function clearThreats() { for (const n of warns) { n.t = 0; n.d.style.display = 'none'; } }
  function updateThreats(dt) {
    for (const n of warns) {
      if (!(n.t > 0)) continue;
      n.t -= dt;
      const q = n.t > 0 ? project(n.x, n.y, n.z) : null;
      if (!q || q.on) { n.d.style.display = 'none'; continue; }          /* in view: the robot's own tell is there to see */
      const W2 = SS.world.width || innerWidth, H2 = SS.world.height || innerHeight;
      /* a ring well outside the crosshair: top is ahead, bottom is behind */
      const e = SS.world.camera.matrixWorldInverse.elements;
      const depth = -(e[2] * n.x + e[6] * n.y + e[10] * n.z + e[14]);
      const a = Math.atan2(q.cx, depth);
      n.d.style.display = '';
      n.d.style.transform = 'translate(' + Math.round(W2 / 2 + Math.sin(a) * W2 * 0.4) + 'px,' + Math.round(H2 / 2 - Math.cos(a) * H2 * 0.36) + 'px) rotate(' + a.toFixed(3) + 'rad)';
    }
  }
  SS.on('threat', addThreat);

  /* ---------- the frame readout (C14-03): three short lines he can read out to us, behind "Show frames per second" ----------
     Frame time is the time between two HUD updates, so it holds the drawing of the frame before. The ring is kept on a clock of
     play time only: a pause, a hidden tab, the death screens and the title are left out of every figure. */
  const FN = 2048;                                                  /* 5 s of frames even at 360 a second */
  const fAt = new Float64Array(FN), fMs = new Float32Array(FN);
  let fHead = 0, fCount = 0, fClock = 0, fPrev = 0, fShown = 0, fWave = 0, fWaveSkip = false, fOn = false, fNode = null;
  const fpsGap = () => { fPrev = 0; };                              /* the next frame time is not a frame: leave it out */
  function fpsWaveReset() { fWave = 0; fWaveSkip = true; fShown = 0; }
  function fpsClear() { fHead = fCount = 0; fClock = 0; fpsGap(); fpsWaveReset(); if (fNode) fNode.textContent = 'Frame rate shows as you play'; }
  function updateFps() {
    if (!S.showFps) return;
    const now = performance.now();
    if (document.hidden) { fpsGap(); return; }
    if (!fPrev) { fPrev = now; return; }
    const ms = now - fPrev; fPrev = now;
    fClock += ms;
    fAt[fHead] = fClock; fMs[fHead] = ms; fHead = (fHead + 1) % FN; if (fCount < FN) fCount++;
    if (fWaveSkip) fWaveSkip = false;                               /* that frame belonged to the wave before */
    else if (ms > fWave && !(dueling && dState === 'over')) fWave = ms;
    if (now - fShown >= 500) { fShown = now; drawFps(); }
  }
  function drawFps() {
    if (!fNode || !fCount) return;
    let n = 0, sum = 0, worst = 0;
    for (let k = 1; k <= fCount; k++) {
      const i = (fHead - k + FN) % FN, age = fClock - fAt[i];
      if (age >= 5000) break;
      if (fMs[i] > worst) worst = fMs[i];
      if (age < 1000) { n++; sum += fMs[i]; }
    }
    const W = SS.world, canvas = W.renderer && W.renderer.domElement;
    fNode.textContent = (sum > 0 ? Math.round(n * 1000 / sum) : 0) + ' fps\n' +
      'worst ' + Math.round(worst) + ' ms, ' + (dueling ? 'match ' : 'wave ') + Math.round(fWave) + ' ms' +
      (canvas ? '\npicture ' + Math.round((W.quality || 1) * 100) + '% ' + canvas.width + ' x ' + canvas.height : '');
  }
  SS.on('wave', fpsWaveReset);
  SS.on('duel', (what) => { if (what === 'start') fpsWaveReset(); });
  SS.on('start', fpsClear);
  document.addEventListener('visibilitychange', fpsGap);

  /* ---------- first-time tips: each one stops once the thing has been done three times ---------- */
  const HINT_KEY = 'hints.v1';
  const learned = Object.assign({}, SS.store.get(HINT_KEY, {}));
  const say = (keys, touch, pad) => (SS.input.isTouch ? touch : SS.input.padActive ? pad : keys);
  let keyCache = {};
  function bound(action, d) {
    if (keyCache[action] === undefined) { const q = (bindings() || []).find((o) => o.action === action); keyCache[action] = keyName(q ? q.code : d); }
    return keyCache[action];
  }
  SS.on('settings', (key) => { if (key === 'binds' || key === 'reset') keyCache = {}; });
  const GRIP_TIP = 'Walls spend grip. Land to get it back.';
  const TIPS = [
    { id: 'rivets', when: (G) => !!G.ws.akimbo, text: () => 'Twin Rivets: the guns take turns, so tap fast. Reload to fill both' },
    { id: 'grip', when: (G) => G.p.grip < 0.6, text: () => GRIP_TIP },
    { id: 'grapple', when: () => !!(SS.grapple && SS.grapple.state && SS.grapple.state.target), text: () => say('Hold ' + bound('grapple', 'KeyQ'), 'Hold HOOK', 'Hold ' + padName('grapple', 'LB')) + ' to grapple where you aim' },
    { id: 'kick', when: () => (learned.wallrun | 0) > 0, text: () => say(bound('jump', 'Space'), 'JUMP', padName('jump', 'A')) + ' on a wall run kicks you off, faster' },
    { id: 'wallrun', when: (G) => G.p.speed > 6, text: () => 'Jump and push toward a tall wall to run on it' },
    { id: 'mantle', when: () => true, text: () => say('Jump', 'Tap JUMP', 'Jump') + ' at a ledge and your hands pull you up' },
    { id: 'look', when: (G) => !(SS.bots.list.length > 3), text: () => say('Press ' + bound('inspect', 'KeyF'), 'Tap the ammo number', 'Press ' + padName('inspect', 'up on the D-pad')) + ' to look your gun over' }
  ];
  let tipWait = 9, tipCheck = 0, opening = false;
  const tipSaid = {};
  function did(id) {
    if ((learned[id] | 0) >= 3) return;
    learned[id] = (learned[id] | 0) + 1;
    SS.store.set(HINT_KEY, learned);
  }
  SS.on('mantle', (stage) => { if (stage === 'start' || stage === 'vault') did('mantle'); });
  SS.on('wallrun', (side) => { if (side) did('wallrun'); });
  SS.on('walljump', () => did('kick'));
  SS.on('grapple', (stage) => { if (stage === 'attach') did('grapple'); });
  SS.on('inspect', () => did('look'));
  SS.on('fire', (w, i, info) => { if (info && info.akimbo) did('rivets'); });
  function updateTips(dt) {
    opening = false;
    if (!S.hints) return;
    tipWait -= dt; tipCheck -= dt;
    for (const id in tipSaid) tipSaid[id] -= dt;
    if (tipWait > 0 || tipCheck > 0 || toastT > 0) return;
    tipCheck = 1;
    const G = SS.game;
    for (const t of TIPS) {
      if ((learned[t.id] | 0) >= 3 || tipSaid[t.id] > 0 || !t.when(G)) continue;
      U.toast(t.text(), 5);
      if (t.id === 'grip') did('grip');                             /* nothing to do to learn it: said three times at most */
      tipSaid[t.id] = 80; tipWait = 22;
      return;
    }
  }

  /* ---------- game over: kills by gun, and the best wave and score on each difficulty ---------- */
  const kills = {};
  const RUN_KEY = 'bestrun.v1';
  SS.on('kill', () => {
    const G = SS.game, ws = G.ws, w = G.WEAPONS[ws.index];
    const name = ws.melee > 0 ? 'Punch' : isPair(ws.index) ? PAIR : w ? w.name : 'Other';
    kills[name] = (kills[name] | 0) + 1;
  });
  function showRecord() {
    const G = SS.game, node = $('over-guns'), rec = $('over-record');
    const names = Object.keys(kills).sort((a, b) => kills[b] - kills[a]);
    node.textContent = names.length ? 'Scrapped by gun: ' + names.map((n) => n + ' ' + kills[n]).join(', ') : '';
    if (G.mode !== 'dying' || !G.diff) return;      /* reset() also runs as a game starts: only a death is a record */
    const all = SS.store.get(RUN_KEY, {}) || {}, b = all[G.diff] || { wave: 0, score: 0 };
    all[G.diff] = { wave: Math.max(b.wave | 0, G.wave | 0), score: Math.max(b.score | 0, G.score | 0, SS.best[G.diff] | 0) };
    SS.store.set(RUN_KEY, all);
    const name = (G.DIFFS && G.DIFFS[G.diff] && G.DIFFS[G.diff].name) || G.diff;
    rec.textContent = 'Best wave on ' + name + ': ' + all[G.diff].wave;
  }

  /* the two figures on the game-over screen that only the display counts */
  function showTotals() {
    const t = Math.floor(alive);
    $('over-time').textContent = Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
    $('over-streak').textContent = String(bestStreak);
    showRecord();
  }

  U.setDefaultHint = function (t) { defaultHint = t; if (toastT <= 0) el.hint.textContent = t; };

  function showBanner(main, sub, pair, secs) {
    el['banner-main'].textContent = main; el['banner-sub'].textContent = sub || '';
    el.banner.classList.remove('pair'); restart(el.banner, 'show', 'show2');
    if (pair) el.banner.classList.add('pair');
    bannerT = secs;
  }
  U.banner = function (main, sub) {
    if (pairT > 0) { waiting = [main, sub]; return; }                /* the unlock is seen whole; this one follows it */
    showBanner(main, sub, false, 2.7);
  };

  /* The unlock comes as a wave starts, so the wave's own banner is often set in the same tick: ours goes up at the end of
     the tick and the other one follows it. */
  function updateBanner(dt) {
    if (pairDue) {
      pairDue = false;
      if (bannerT > 2.6 && !(pairT > 0)) waiting = [el['banner-main'].textContent, el['banner-sub'].textContent];
      showBanner(PAIR, 'one in each hand', true, PAIR_TIME);
      pairT = PAIR_TIME;
      return;
    }
    if (pairT > 0) pairT -= dt;
    if (bannerT > 0 && (bannerT -= dt) <= 0) {
      el.banner.classList.remove('show', 'show2'); pairT = 0;
      if (waiting) { const w = waiting; waiting = null; showBanner(w[0], w[1], false, 2.7); }
    }
  }

  /* The King's four lessons are said once a run (C11-04), so a supply or armour line may not wipe one off at once. */
  const LESSON = /^(CHARGE:|JUMP the ring|He lost you|Heavy guns)/;
  U.toast = function (text, s) {
    if (opening) { opening = false; if (!S.hints) return; }         /* the line a run opens with is a tip too */
    const lesson = LESSON.test(text);
    if (!lesson && lessonT > alive && toastT > 0) return;
    el.hint.textContent = text; toastT = lesson ? Math.max(3.5, s || 0) : s || 1.8;
    lessonT = lesson ? alive + 2.5 : 0;
  };

  /* white = hit, grey = armoured, gold = weak point; a kill is bigger and red */
  U.hitmark = function (kill) {
    if (!S.hitMarkers) return;
    if (!kill && hitT > 0 && el.hitmark.classList.contains('kill')) return;   /* a later pellet does not cover the kill */
    hitPop = !hitPop;                                               /* twin animations: the pop plays on every hit */
    el.hitmark.className = (kill ? 'on kill ' : 'on ') + (hitPop ? 'p1' : 'p2');
    hitT = kill ? 0.36 : 0.17;                                      /* seen for 0.35 s and 0.16 s */
  };

  /* angle: 0 is straight ahead, positive is to the right */
  U.damageFrom = function (angle) {
    let best = dirs[0];
    for (const d of dirs) if (d.t < best.t) best = d;
    best.t = 1; best.d.style.transform = 'rotate(' + angle.toFixed(3) + 'rad)';
  };

  U.hot = function (on) { on = !!on; if (last.hot !== on) { last.hot = on; el.xhair.classList.toggle('hot', on); } };

  U.reset = function () {
    for (const d of dirs) { d.t = 0; d.d.style.opacity = 0; }
    for (const k in last) delete last[k];
    el.banner.classList.remove('show', 'show2', 'pair'); bannerT = 0; toastT = 0; lessonT = 0; el.hint.textContent = defaultHint;
    pairDue = false; pairT = 0; waiting = null; pressAge = 9; lateT = 0; quiet = null;
    el.vignette.style.opacity = 0; el.vignette.classList.remove('low');
    el.hitmark.className = ''; el.xhair.classList.remove('hot');
    techHold = 0; hpLag = 100; hpPrev = 100; hpHitT = 0; upT = 0; maxCharges = 1;
    for (const id of ['tech', 'marker', 'gmark', 'gtick', 'grip', 'dread', 'boss', 'reload-cue', 'scope']) el[id].hidden = true;
    hitT = 0; gripV = 1; gripSeen = undefined; gripT = 0; gripDry = 0; clearPops();
    el.hud.classList.remove('scoped', 'cueing', 'gripping', 'bossup'); gripLow = false;
    cueHold = 0; cueRes = ''; el.cue.hidden = true; el.cue.className = '';
    showTotals();                                                   /* called when the player is scrapped */
    clearNumbers(); clearThreats(); tipWait = 9;
    el['tech-label'].className = ''; el['tech-label'].textContent = ''; el['hp-hit'].textContent = '';
  };

  /* ---------- the kill pop: what the robot was worth, beside the crosshair; several stack ---------- */
  const pops = [];
  let popNext = 0, hitPop = false;
  SS.on('kill', (b) => {
    if (!ready || !S.hitMarkers || !b || !b.def) return;
    const q = pops[popNext++ % 4];
    for (const o of pops) if (o !== q && o.t > 0) { o.slot++; o.d.style.top = -18 * o.slot + 'px'; }
    q.text = '+' + fmtNum(b.def.score * SS.game.mult);    /* stage.js has just added exactly this */
    q.bot = b; q.weak = false; q.fresh = true; q.t = 0.8; q.slot = 0;
  });
  function updatePops(dt) {
    for (const q of pops) {
      if (!(q.t > 0)) continue;
      if (q.fresh) {                                                /* by now the hit event has said whether it was a weak point */
        q.fresh = false; q.bot = null;
        q.d.children[0].textContent = q.text; q.d.children[1].hidden = !q.weak;
        q.d.style.top = '0px'; q.d.hidden = false; restart(q.d, 'a', 'b');
      }
      if ((q.t -= dt) <= 0) q.d.hidden = true;
    }
  }
  function clearPops() { for (const q of pops) { q.t = 0; q.fresh = false; q.bot = null; q.d.hidden = true; } }

  /* ---------- wall grip (contract 19.9): an arc low and to the left of the aim point, clear of the sights ---------- */
  const GRIP_LEN = 106.3;                                           /* px of the full arc (radius 70, see index.html) */
  let gripV = 1, gripSeen, gripT = 0, gripDry = 0, gripLow = false;
  SS.on('grip', (v) => {
    if (!ready || !isFinite(v)) return;
    let x = +v;
    if (x <= 0) {                                                   /* a wall refused, or the last of it went */
      if (!(gripDry > 0)) {
        restart(el.grip, 'p1', 'p2');
        if (S.hints && (learned.grip | 0) < 3 && !(tipSaid.grip > 0)) { U.toast(GRIP_TIP, 4); tipSaid.grip = 40; did('grip'); }
      }
      gripDry = 0.9;
      if (typeof SS.game.p.grip === 'number') x = SS.game.p.grip;
    }
    gripV = SS.clamp(x, 0, 1); gripT = 0.6;
  });
  function updateGrip(dt) {
    const G = SS.game, now = G.p.grip;
    if (typeof now === 'number' && now !== gripSeen) {              /* the state wins over an event up to 0.02 old */
      if (gripSeen !== undefined) gripT = 0.6;
      gripSeen = now; gripV = SS.clamp(now, 0, 1);
    }
    const aiming = G.ws.ads > 0.15 || G.ws.scoped > 0;
    const shown = !aiming && (gripV < 0.999 || gripT > 0 || gripDry > 0);
    set('grh', el.grip, 'hidden', !shown);
    flag('grhud', el.hud, 'gripping', shown);                       /* the reload and kick words step out of its way */
    if (gripT > 0) gripT -= dt;
    if (gripDry > 0) gripDry -= dt;
    /* one pulse as it runs under a third, also while the sights hid it */
    const low = gripV < 0.3 || gripDry > 0;
    if (gripV >= 0.3) gripLow = false;
    if (!shown) return;
    if (gripV < 0.3 && !gripLow) { gripLow = true; restart(el.grip, 'p1', 'p2'); }
    set('grf', el['grip-fill'], 'strokeDasharray', (GRIP_LEN * gripV).toFixed(1) + ' 200');
    set('grz', el['grip-fill'], 'visibility', gripV > 0.01 ? '' : 'hidden');
    flag('grlow', el.grip, 'low', low);
    set('grw', el['grip-word'], 'hidden', !(gripDry > 0));
  }

  /* ---------- the grapple: nothing at the aim point but the sight ---------- */
  let overFoe = false;
  const sawFoe = () => { overFoe = true; };
  function foeUnderAim() {
    const M = SS.mates, V = SS.game.view;
    if (!dueling || !M || !M.rayEach || !V) return false;
    overFoe = false;
    M.rayEach(V.eye.x, V.eye.y, V.eye.z, V.fwd.x, V.fwd.y, V.fwd.z, 80, sawFoe);
    return overFoe;
  }
  /* an anchor is bracketed where it hangs; anything else in reach is a small tick up and left of the crosshair */
  function updateGrappleMarks(W2, H2) {
    const G = SS.game, g = SS.grapple && SS.grapple.state, t = g && g.phase === 'idle' && g.target;
    let bracket = false, tick = '';
    if (t && !(G.ws.ads > 0.15) && !(G.ws.scoped > 0) && !foeUnderAim()) {
      const spent = g.charges !== undefined ? g.charges < 1 : g.cd > 0;
      if (g.targetKind === 'anchor') {
        const q = project(t.x, t.y, t.z);
        if (q.on) {
          bracket = true;
          set('gmt', el.gmark, 'transform', 'translate(' + Math.round((q.x + 1) / 2 * W2) + 'px,' + Math.round((1 - q.y) / 2 * H2) + 'px)');
          flag('gmn', el.gmark, 'spent', spent);
        }
      } else tick = (g.targetKind === 'bot' ? 'bot' : 'world') + (spent ? ' spent' : '');
    }
    set('gmh', el.gmark, 'hidden', !bracket);
    set('gth', el.gtick, 'hidden', !tick);
    if (tick) set('gtc', el.gtick, 'cls', tick);
  }

  /* ---------- what happened ---------- */
  SS.on('akimbo', (on) => {
    if (!ready) return;
    if (on) pairDue = true; else { pairDue = false; if (pairT > 0) { pairT = 0; bannerT = 0; el.banner.classList.remove('show', 'show2'); } }
  });
  SS.on('start', () => {
    alive = 0; bestStreak = 0; tipWait = 9; opening = true;
    for (const k in kills) delete kills[k];
    if (ready) { clearNumbers(); clearThreats(); clearPops(); }
    gripV = 1; gripSeen = undefined; gripT = 0; gripDry = 0;
  });
  SS.on('hit', (bot, dead, crit, armored) => {
    if (!ready) return;
    lastHitKind = dead ? 'kill' : crit ? 'crit' : armored || (bot && bot.lastArmored) ? 'armored' : '';
    if (dead) { if (crit) for (const q of pops) if (q.fresh && q.bot === bot) q.weak = true; return; }
    el.hitmark.classList.toggle('crit', !!crit);
    /* both together: a weak point through armour, gold with short grey ticks inside */
    el.hitmark.classList.toggle('armored', !!(armored || (bot && bot.lastArmored)));
  });
  SS.on('upgrade', (i, level) => {
    if (!ready) return;
    const w = SS.game.WEAPONS[i];
    upSlot = i; upT = 1.6;
    if (w) U.toast(w.full + ' upgraded to Mk ' + ['I', 'II', 'III', 'IV', 'V'][SS.clamp(level | 0, 0, 4)], 2.4);
  });
  SS.on('pickup', (kind) => {
    if (!ready) return;
    const a = SS.balance && SS.balance.ammo[kind];
    if (a) U.toast('+' + a.gain + ' ' + (kind === 'rounds' ? 'SMG rounds' : kind === 'shells' ? 'shotgun shells' : kind === 'cells' ? 'rail cells' : 'rockets'), 1.8);
    else if (kind === 'kit') U.toast('Upgrade kit', 2);
    else if (kind === 'armor') U.toast('Armour picked up', 1.8);    /* the arena's armour spots */
  });
  /* ---------- guns ---------- */
  const levelOf = (i) => (SS.game.ws.level && SS.game.ws.level[i]) || 0;
  function magSize(i) {
    const w = SS.game.WEAPONS[i], L = SS.balance && SS.balance.levels.mag[w.id], lv = levelOf(i);
    /* the pair feeds from one count: two of the Rivet's magazines at this level */
    const full = isPair(i) ? (L ? 2 * L[lv] : w.mag) : L && lv ? L[lv] : w.mag;
    return Math.max(SS.game.ws.mag[i] || 0, full);
  }
  const reserve = (w) => (w.ammo ? SS.game.ws.ammo[w.ammo] || 0 : -1);

  U.refreshSlots = function () {
    const G = SS.game, ws = G.ws;
    G.WEAPONS.forEach((w, i) => {
      const s = slots[i], locked = !dueling && G.wave < w.unlock, n = reserve(w), mag = ws.mag[i] | 0, pair = isPair(i);
      set('sn' + i, s.name, 'text', pair ? PAIR : w.name);
      set('sc' + i, s.b, 'cls', 'wslot' + (pair ? ' pair' : '') + (i === ws.index ? ' active' : '') + (locked ? ' locked' : '') +
        (!locked && mag === 0 ? ' empty' : '') + (upT > 0 && upSlot === i ? ' upgraded' : ''));
      set('sk' + i, s.mk, 'text', locked ? '' : 'Mk ' + ['I', 'II', 'III', 'IV', 'V'][levelOf(i)]);
      set('sm' + i, s.mag, 'text', locked ? 'Wave ' + w.unlock : String(mag));
      set('sr' + i, s.res, 'text', locked ? '' : n < 0 ? '/\u221e' : '/' + n);
    });
  };

  function updateAmmo() {
    const G = SS.game, ws = G.ws, i = ws.index, w = G.WEAPONS[i], mag = ws.mag[i] | 0, size = magSize(i), n = reserve(w), r = ws.reload;
    const low = mag <= Math.max(size > 2 ? 1 : 0, Math.floor(size * 0.25));
    set('ag', el['ammo-gun'], 'text', isPair(i) ? PAIR : w.name);
    flag('apair', el.ammo, 'pair', isPair(i));
    set('am', el['ammo-mag'], 'text', String(mag));
    set('arn', el['ammo-res-num'], 'text', n < 0 ? '\u221e' : String(n));
    set('arm', el['ammo-res-name'], 'text', w.ammo ? RES[w.ammo] || w.ammo : 'endless');
    arc('amag', el['ammo-magarc'], 44, mag / size);
    arc('arel', el['ammo-relarc'], 44, r ? r.t / (r.dur || 1) : 0);
    flag('alow', el.ammo, 'low', low && !r);
    flag('arl', el.ammo, 'reloading', !!r);
    const dry = mag === 0 && n === 0;
    set('ap', el['ammo-prompt'], 'text', r ? 'Reloading' : dry ? 'No ammo: switch guns' : mag === 0 ? 'Reload' : low && size > 2 ? 'Low ammo' : '');
    const cue = !r && mag === 0 && !dry;
    set('cueh', el['reload-cue'], 'hidden', !cue);
    if (cue) set('cue', el['reload-cue'], 'text', SS.input.isTouch ? 'Tap LOAD to reload' : SS.input.padActive ? 'Press ' + padName('reload', 'X') + ' to reload' : 'Press ' + bound('reload', 'KeyR') + ' to reload');
    if (el['btn-reload']) flag('brl', el['btn-reload'], 'want', low && !r && !dry);
    if (el['btn-ads']) flag('bads', el['btn-ads'], 'on', SS.input.touchAds);
  }

  function updateAbility() {
    const g = SS.grapple && SS.grapple.state;
    if (!g) return;
    const has = g.charges !== undefined, cd = SS.clamp(g.cd || 0, 0, 1);
    if (has) maxCharges = Math.max(maxCharges, g.maxCharges || g.charges);
    const ok = has ? g.charges > 0 : cd <= 0;
    arc('abcd', el['ab-cd'], 25, 1 - cd);
    flag('abr', el.ability, 'ready', ok);
    let pips = '';
    if (has) for (let i = 0; i < maxCharges; i++) pips += i < g.charges ? '\u25c6' : '\u25c7';
    set('abp', el['ab-pips'], 'text', has ? pips : ok ? 'Ready' : 'Wait');
    set('abk', el['ab-key'], 'text', SS.input.padActive ? padName('grapple', 'LB') : bound('grapple', 'KeyQ'));
    if (el['btn-grapple'] && last.abd !== pips) { last.abd = pips; el['btn-grapple'].dataset.pips = pips; }
    if (el['btn-grapple']) flag('bgr', el['btn-grapple'], 'spent', !ok);
  }

  /* ---------- the timing ring ---------- */
  function updateRing(dt, t) {
    const box = el.tech, lab = el['tech-label'];
    if (t && t.dur > 0) {
      const frac = !(t.sweet1 <= t.dur) && t.sweet1 <= 1;            /* sweet0 / sweet1 are seconds, like t */
      const a = SS.clamp(frac ? t.sweet0 : t.sweet0 / t.dur, 0, 1), b = SS.clamp(frac ? t.sweet1 : t.sweet1 / t.dur, 0, 1);
      const f = SS.clamp(t.t / t.dur, 0, 1), c = 2 * Math.PI * 66;
      set('th', box, 'hidden', false);
      set('tsd', el['tech-sweet'], 'strokeDasharray', (c * (b - a)).toFixed(1) + ' ' + c.toFixed(1));
      set('tso', el['tech-sweet'], 'strokeDashoffset', (-c * a).toFixed(1));
      if (!t.result) {
        arc('tf', el['tech-fill'], 66, f);
        set('thand', el['tech-hand'], 'transform', 'rotate(' + Math.round(f * 360) + 'deg)');
        flag('tin', box, 'in', f >= a && f <= b);
        set('tres', box, 'data', '');
        if (techRes) { techRes = ''; box.setAttribute('class', ''); delete last.tin; }
        set('tl', lab, 'text', 'Bounce');
        set('tlc', lab, 'cls', 'cue');
        techHold = 0.05;
      } else if (techRes !== t.result) {
        techRes = t.result; techHold = 0.55;
        box.setAttribute('class', 'res ' + t.result); delete last.tin;
        set('tl', lab, 'text', t.result.toUpperCase() + (t.result === 'miss' ? '' : '!'));
        set('tlc', lab, 'cls', 'res ' + t.result);
      }
    } else if (techHold > 0 && (techHold -= dt) <= 0) techHold = 0;
    if (!t && techHold <= 0) {
      set('th', box, 'hidden', true);
      set('tlc', lab, 'cls', ''); set('tl', lab, 'text', '');
      if (techRes) { techRes = ''; box.setAttribute('class', ''); delete last.tin; }
    }
  }

  /* The kick off a wall run and the boost at the top of a climb happen in the middle of fights, so they get a short bar
     under the crosshair instead of the ring. A word only for a hit: letting one go by is just moving, never a miss. */
  function updateCue(dt, t) {
    const node = el.cue, word = el['cue-word'];
    const res = t ? t.result : null;
    if (t && !res && t.dur > 0 && t.t < t.dur) {
      const frac = !(t.sweet1 <= t.dur) && t.sweet1 <= 1;
      const a = SS.clamp(frac ? t.sweet0 : t.sweet0 / t.dur, 0, 1), b = SS.clamp(frac ? t.sweet1 : t.sweet1 / t.dur, 0, 1);
      const f = SS.clamp(t.t / t.dur, 0, 1);
      set('cuh', node, 'hidden', false);
      set('cuc', node, 'cls', f >= a && f <= b ? 'in' : '');
      set('cua', el['cue-sweet'], 'left', Math.round(a * 100) + '%');
      set('cub', el['cue-sweet'], 'width', Math.round((b - a) * 100) + '%');
      set('cuf', el['cue-hand'], 'left', Math.round(f * 100) + '%');
      set('cuw', word, 'text', CUE[t.kind]);
      cueRes = ''; cueHold = 0;
    } else if (res === 'perfect' || res === 'good') {
      if (cueRes !== res) {
        cueRes = res; cueHold = 0.55;
        set('cuh', node, 'hidden', false);
        set('cuc', node, 'cls', 'res ' + res);
        set('cuw', word, 'text', res === 'perfect' ? 'Perfect!' : 'Good!');
      } else cueHold -= dt;
    } else {
      if (res) cueHold = 0; else { cueHold -= dt; cueRes = ''; }
    }
    const open = !!(t && !res && t.dur > 0 && t.t < t.dur), on = open || cueHold > 0;
    if (!on) set('cuh', node, 'hidden', true);
    flag('cuhud', el.hud, 'cueing', on);
  }

  /* player.js marks every unused bounce window 'miss'. The ring says so only to someone who tried: a press just before the
     wall, or just after the window shut. Otherwise the window simply closes. */
  function judged(dt, t) {
    if (SS.input.jump) pressAge = 0; else pressAge += dt;
    if (lateT > 0) lateT -= dt;
    if (!t || t.kind !== 'bounce' || t.result !== 'miss') { quiet = null; return t; }
    if (t === quiet) {
      if (SS.input.jump && lateT > 0) { quiet = null; return t; }
      return null;
    }
    if (techRes === 'miss' || pressAge <= (t.t || t.dur || 0) + EARLY) return t;
    quiet = t; lateT = LATE; techHold = 0;
    return null;
  }

  function updateTech(dt) {
    const t = SS.game.p.tech, small = !!(t && CUE[t.kind]), ring = judged(dt, small ? null : t);
    updateRing(dt, ring);
    updateCue(dt, small ? t : null);
  }

  /* ---------- objective ---------- */
  function updateObjective() {
    const G = SS.game, S = G.stage;
    if (!S) return;
    const rest = S.phase !== 'fight', o = S.objective || {};
    const wait = rest && G.breakT > 0 ? Math.ceil(G.breakT) : 0;
    set('ol', el['obj-label'], 'text', rest ? (wait ? 'Next wave in' : 'Catch your breath') : o.label || '');
    const goal = !rest && o.goal > 0;
    set('oc', el['obj-count'], 'text', goal ? Math.min(Math.floor(o.progress), Math.ceil(o.goal)) + ' / ' + Math.ceil(o.goal) : wait ? wait + ' s' : '');
    set('obh', el['obj-bar'], 'hidden', !goal);
    if (goal) set('ofw', el['obj-fill'], 'width', Math.round(SS.clamp(o.progress / o.goal, 0, 1) * 100) + '%');
  }

  /* ---------- the rail scope ---------- */
  function updateScope() {
    const ws = SS.game.ws, a = Math.round(SS.clamp(ws.scoped || 0, 0, 1) * 50) / 50;
    set('sch', el.scope, 'hidden', !(a > 0));
    set('sco', el.scope, 'opacity', String(a));
    flag('schud', el.hud, 'scoped', a > 0.5);
    if (a > 0) {
      const c = SS.clamp(ws.charge || 0, 0, 1);
      arc('scc', el['scope-charge'], 9, c);
      flag('sccf', el.scope, 'full', c > 0.97);
      set('scch', el['scope-charge'], 'opacity', c > 0.01 ? '1' : '0');
    }
  }

  /* ---------- things pinned to places in the world ---------- */
  function project(x, y, z) {
    const cam = SS.world.camera;
    v3.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
    const cx = v3.x, cy = v3.y, behind = v3.z > -0.1;
    v3.applyMatrix4(cam.projectionMatrix);
    return { x: v3.x, y: v3.y, behind, cx, cy, on: !behind && Math.abs(v3.x) < 0.9 && Math.abs(v3.y) < 0.86 };
  }

  /* where the meters and buttons are now, in the view's own pixels; read a few times a second, before this tick writes */
  function measureHud() {
    const base = el.hud.getBoundingClientRect();
    avoidN = 0;
    for (const node of avoidNodes) {
      const r = node.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const o = avoid[avoidN] || (avoid[avoidN] = { l: 0, t: 0, r: 0, b: 0 });
      o.l = r.left - base.left - 4; o.t = r.top - base.top - 4; o.r = r.right - base.left + 4; o.b = r.bottom - base.top + 4;
      avoidN++;
    }
  }

  /* the waypoint's own footprint at (x, y): diamond, words under it, and the arrow (ax, ay from the middle) */
  function free(x, y, hw, ax, ay, off, W2, H2) {
    box.l = Math.min(x - hw, x + ax - 9); box.r = Math.max(x + hw, x + ax + 9);
    box.t = Math.min(y - 15, y + ay - 9); box.b = Math.max(y + 48, y + ay + 9);
    if (box.l < 2 || box.r > W2 - 2 || box.t < 2 || box.b > H2 - 2) return false;
    for (let i = 0; i < avoidN; i++) { const o = avoid[i]; if (box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t) return false; }
    if (off) {                                                      /* an edge arrow also stays off the crosshair and the gun */
      if (box.l < W2 / 2 + 40 && box.r > W2 / 2 - 40 && box.t < H2 / 2 + 40 && box.b > H2 / 2 - 40) return false;
      if (layoutCls !== 'deck-port' && box.l < W2 / 2 + H2 * 0.45 && box.r > W2 / 2 - H2 * 0.08 && box.b > H2 * 0.68) return false;
    }
    return true;
  }

  /* slide along the edge, or lift, to the nearest clear place; the way used last time wins a near tie */
  function clearSpot(x, y, hw, ax, ay, off, W2, H2) {
    spot.x = x; spot.y = y;
    if (free(x, y, hw, ax, ay, off, W2, H2)) return spot;
    const inward = x < W2 / 2 ? 1 : -1, reach = Math.max(W2, H2);
    let best = 1e9;
    for (let way = 0; way < 4; way++) {
      const ux = way === 2 ? inward : way === 3 ? -inward : 0, uy = way === 0 ? -1 : way === 1 ? 1 : 0;
      for (let d = 6; d < reach; d += 6) {
        const score = d - (way === mkDir ? 30 : 0);
        if (score >= best) break;
        if (!free(x + ux * d, y + uy * d, hw, ax, ay, off, W2, H2)) continue;
        best = score; spot.x = x + ux * d; spot.y = y + uy * d; spot.way = way;
        break;
      }
    }
    if (best < 1e9) mkDir = spot.way;
    return spot;
  }

  function updateMarkers() {
    const G = SS.game, p = G.p, m = G.stage && G.stage.marker, W2 = SS.world.width || innerWidth, H2 = SS.world.height || innerHeight;
    SS.world.camera.updateMatrixWorld();
    set('mkh', el.marker, 'hidden', !m);
    if (m) {
      const q = project(m.x, (m.y || 0) + 1.4, m.z);
      let sx, sy, ax = 0, ay = 0;
      if (q.on) { sx = (q.x + 1) / 2 * W2; sy = (1 - q.y) / 2 * H2; }
      else {
        /* head towards the target until the edge of a box that keeps clear of the meters and the gun
           (on a tall phone the gun takes the right half, so there it rides a line above the crosshair) */
        let dx = q.cx, dy = -q.cy;
        if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) dy = 1;
        const tall = layoutCls === 'deck-port', k = 2000 / (Math.hypot(dx, dy) || 1), left = layoutCls === 'deck-land' ? 210 : 80;
        const line = Math.max(H2 / 2 - 72, 132);                   /* tall phone: one height, above the crosshair */
        sx = SS.clamp(W2 / 2 + dx * k, left, W2 - (tall ? 110 : 90));
        sy = SS.clamp(H2 / 2 + dy * k, tall ? line : H2 < 600 ? 90 : 150, tall ? line : H2 / 2 + 36);
        if (sy > H2 / 2) sx = Math.min(sx, Math.max(W2 / 2 - 72, left));   /* under the crosshair: stay off the gun side */
        const a = Math.atan2(dy, dx);
        ax = Math.cos(a) * 28; ay = Math.sin(a) * 28;
        set('mka', el.marker, '--a', Math.round(a * 180 / Math.PI) + 'deg');
      }
      const at = clearSpot(sx, sy, Math.max(28, (m.label || '').length * 4.2 + 4), ax, ay, !q.on, W2, H2);
      sx = at.x; sy = at.y;
      flag('mko', el.marker, 'off', !q.on);
      set('mkt', el.marker, 'transform', 'translate(' + Math.round(sx) + 'px,' + Math.round(sy) + 'px)');
      set('mkl', el.marker.querySelector('b'), 'text', m.label || '');
      set('mkd', el.marker.querySelector('em'), 'text', Math.round(Math.hypot(m.x - p.x, m.z - p.z)) + ' m');
    }
    updateGrappleMarks(W2, H2);
  }

  /* ---------- the Junk King ---------- */
  /* Where the boss bar stands on screen: the dread marker goes round it (C11-08). Read from the layout only when the
     screen or the bar's wording changes. */
  const bar = { key: '', left: 0, right: 0, bottom: 0 };
  function barRect(vw, vh, mode) {
    const key = vw + 'x' + vh + layoutCls + mode;
    if (bar.key !== key) {
      const r = el.boss.getBoundingClientRect(), at = el.hud.getBoundingClientRect();
      if (r.width) { bar.key = key; bar.left = r.left - at.left; bar.right = r.right - at.left; bar.bottom = r.bottom - at.top; }
    }
    return bar;
  }
  function updateBoss() {
    const G = SS.game, p = G.p;
    const b0 = (SS.bots && SS.bots.boss) || G.boss, boss = b0 && !b0.dead ? b0 : null;
    set('bossh', el.boss, 'hidden', !boss);
    let near = false;
    flag('hbk', el.hud, 'bossup', !!boss);                          /* tips move under the boss bar while it is up */
    if (boss) {
      const stalk = boss.mode === 'hunt', down = boss.staggered > 0;
      const f = stalk ? (down ? 1 : SS.clamp(boss.stagger || 0, 0, 1)) : SS.clamp(boss.hp / boss.maxHp, 0, 1);
      set('bossw', el['boss-fill'], 'width', (Math.round(f * 1000) / 10) + '%');
      set('bossc', el.boss, 'cls', stalk ? (down ? 'stagger down' : 'stagger') : 'health');
      set('bossn', el['boss-name'], 'text', 'The Junk King');
      set('bossm', el['boss-mode'], 'text', down ? 'Down! Get clear' : stalk ? 'Stagger (cannot be scrapped)' : 'Health');
      const ph = (SS.balance && SS.balance.boss.showdown.phases) || [];
      set('bt1', el['boss-t1'], 'left', stalk || !ph[0] ? '-9px' : ph[0] * 100 + '%');
      set('bt2', el['boss-t2'], 'left', stalk || !ph[1] ? '-9px' : ph[1] * 100 + '%');
      const dist = Math.hypot(boss.x - p.x, boss.z - p.z);
      if (dist < 45) {
        const q = project(boss.x, (boss.y || 0) + 2, boss.z);
        if (!q.on) {
          near = true;
          const dx = boss.x - p.x, dz = boss.z - p.z, sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
          const ang = Math.atan2(dx * cy - dz * sy, -dx * sy - dz * cy);
          const close = SS.clamp(1 - (dist - 4) / 41, 0, 1);
          set('drs', el.dread, '--s', (0.45 + 0.55 * close).toFixed(1));
          set('drb', el.dread, '--beat', (1.5 - Math.round(close * 10) * 0.11).toFixed(2) + 's');
          set('drd', el['dread-dist'], 'text', Math.round(dist) + ' m');
          const vw = SS.world.width || innerWidth, vh = SS.world.height || innerHeight;
          const rx = Math.min(vw / 2 - 70, 330), ry = Math.min(vh / 2 - 90, 250);
          const ux = Math.sin(ang), uy = -Math.cos(ang), k = 50 / Math.max(Math.abs(ux), Math.abs(uy));
          set('drpx', el.dread, '--px', Math.round(50 + ux * k) + '%');
          set('drpy', el.dread, '--py', Math.round(50 + uy * k) + '%');
          /* the bar is on screen, so the name is said once: the marker is an arrow and the distance */
          flag('drn', el.dread, 'bare', true);
          let tx = Math.round(Math.sin(ang) * rx), ty = Math.round(-Math.cos(ang) * ry);
          const r = barRect(vw, vh, el['boss-mode'].textContent);
          const low = r.bottom + (toastT > 0 ? 40 : 8);             /* a tip under the bar is part of it */
          if (r.key && vh / 2 + ty - 28 < low && vw / 2 + tx + 34 > r.left && vw / 2 + tx - 34 < r.right) ty = Math.round(low + 28 - vh / 2);
          set('drx', el.dread, '--tx', tx + 'px');
          set('dry', el.dread, '--ty', ty + 'px');
          set('dra', el['dread-arrow'], '--a', Math.round(ang * 36 / Math.PI) * 5 + 'deg');
        }
      }
    }
    set('drh', el.dread, 'hidden', !near);
  }

  /* ---------- teammates ---------- */
  const rows = [];                                                  /* made once per seat, then only rewritten */
  function mateRow() {
    const row = document.createElement('div'); row.className = 'mate';
    const name = document.createElement('span'), bar = document.createElement('i'), fill = document.createElement('u'), num = document.createElement('em');
    bar.appendChild(fill); row.append(name, bar, num); el.mates.appendChild(row);
    const r = { row, name, fill, num };
    rows.push(r);
    return r;
  }
  function updateMates() {
    const list = (SS.net && SS.net.mates) || [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i], r = rows[i] || mateRow();
      const down = m.alive === false, t = down ? Math.ceil(m.downT || m.respawnT || 0) : 0;
      const hp = down ? 0 : SS.clamp(Math.ceil(m.hp || 0), 0, 100), who = m.name || 'Teammate';
      if (r.who !== who) { r.who = who; r.name.textContent = who; }
      if (r.color !== m.color) {
        r.color = m.color;
        r.name.style.color = typeof m.color === 'number' ? '#' + m.color.toString(16).padStart(6, '0') : m.color || '';
      }
      if (r.hp !== hp || r.down !== down || r.t !== t) {
        r.hp = hp; r.down = down; r.t = t;
        r.row.className = 'mate' + (down ? ' down' : hp <= 35 ? ' low' : '');
        r.fill.style.width = hp + '%';
        r.num.textContent = down ? 'Down' + (t ? ' ' + t + ' s' : '') : String(hp);
      }
      if (r.row.hidden) r.row.hidden = false;
    }
    for (let i = list.length; i < rows.length; i++) if (!rows[i].row.hidden) rows[i].row.hidden = true;
    set('mth', el.mates, 'hidden', !list.length);
  }

  /* ---------- the 1v1 arena: lobby, countdown, score, respawn, result (contract 19.4) ---------- */
  const SAME = 'The other player must be signed in to Claude and invited to this game as an editor. A shared link alone connects nobody.';
  const firstToDefault = () => (SS.bal ? SS.bal('duel.firstTo', 7) : 7);
  const link = () => (SS.net && SS.net.duel) || null;               /* challenge / accept / decline / leave */
  function lobbyNow() {
    const L = SS.net && SS.net.lobby;
    return (typeof L === 'function' ? L.call(SS.net) : L) || null;
  }
  /* net may hand over a name, an id or the whole entry: always end up with { id, name } */
  function person(v, others) {
    if (v === null || v === undefined || v === false || v === '') return null;
    if (typeof v === 'object') return { id: v.id, name: v.name || 'Scrapper' };
    const o = others.find((q) => q.id === v);
    return { id: v, name: (o && o.name) || 'Scrapper' };
  }
  function ask(verb, id) {
    const d = link();
    if (SS.audio.init) SS.audio.init();                             /* a press: sound may start */
    if (d && d[verb]) d[verb](id);
    lobbyKey = null; drawLobby();
  }

  /* #lobby is this file's box (U.ownsLobby tells net.js to leave it alone): drawn from net's lobby state.
     A net.js that has no lobby state keeps writing its own. */
  /* lead: a copy of the game on a plain web host has no Claude around it; the two browsers link up directly (js/link.js) and
     the address of the page is the invitation. Its lobby shows that address with a Copy button and says where things stand */
  const HERE = { joining: 'Setting up your room.', waiting: 'Waiting for the other player to open the link.', linked: 'The other player is here.',
    full: 'This room is full: two players are already in it.', down: 'Cannot reach the matching service. Trying again by itself.',
    blocked: 'The other player is there, but your two networks will not link up. Try another Wi-Fi or a phone hotspot.',
    unable: 'This browser cannot link two players. Try a current Chrome, Edge, Firefox or Safari.' };
  let copyT = 0, copyOk = false;
  function copyLink(text) {
    const done = (ok) => { copyOk = ok; copyT = performance.now() + 2500; lobbyKey = null; drawLobby(); };
    const old = () => {                                             /* where the clipboard is not offered: a field, selected and copied */
      const f = document.createElement('textarea');
      f.value = text; f.readOnly = true; f.style.cssText = 'position:fixed;left:0;top:0;opacity:0';
      document.body.appendChild(f); f.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      f.remove();
      return ok;
    };
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(() => done(true), () => done(old())); return; } } catch (e) { /* the old way */ }
    done(old());
  }
  function drawInvite(node, D) {
    if (D.state === 'off') return;                                  /* no room yet: the first press of PLAY 1v1 makes it */
    const state = HERE[D.state] ? D.state : 'joining', now = performance.now();
    if ((state === 'joining' || state === 'waiting') && D.url) {    /* the invitation: until somebody has come, and while the room works */
      const row = make('div', '', node, 'dl-invite');
      make('small', 'Send this link to the other player:', row);
      make('span', D.url, row, 'dl-url');
      const c = make('button', now < copyT ? (copyOk ? 'Copied' : 'Select it and copy') : 'Copy', row, 'quiet');
      c.type = 'button'; c.id = 'btn-duel-copy';
      c.addEventListener('click', () => copyLink(D.url));
    }
    const line = make('p', HERE[state], node, 'dl-here');
    line.dataset.state = state;
    if (state === 'down' || state === 'full') {
      const r = make('button', state === 'down' ? 'Retry' : 'Try again', line, 'quiet');
      r.type = 'button'; r.id = 'btn-duel-retry';
      r.addEventListener('click', () => { if (D.retry) D.retry(); lobbyKey = null; drawLobby(); });
    }
  }

  function drawLobby() {
    /* lead: one big button. Both players press PLAY 1v1 and the match starts (net.js pairs them) */
    const node = el.lobby, L = lobbyNow();
    if (!node || !L) return;
    const others = L.others || [], from = person(L.challengeFrom, others);
    const loading = !!L.loading || !!document.querySelector('button[data-diff][disabled]');
    const free = others.filter((o) => !/duel|busy|match|solo|play|open/i.test(o.state || '')).length;
    const D = L.conn === 'p2p' ? (SS.link && SS.link.p2p) || null : null;       /* the direct link of a hosted copy, else null */
    /* the connection line changes often (a round trip, the milliseconds a message takes, who is in the room): that alone is no
       reason to build the box anew, which would swap the buttons for new ones and lose a press that is in progress. The line is
       rewritten where it stands. On a hosted copy the line above the button says where things stand, and the small print is
       shown only when it adds to that */
    const diag = L.diag || '', showDiag = !!diag && (!D || /^(linked|down|blocked)$/.test(D.state));
    const key = JSON.stringify([!!L.room, others.map((o) => [o.id, o.state]), !!from, loading, L.message || '', lastDuel, showDiag, !!L.ready, L.conn || '', SS.net && SS.net.length ? SS.net.length() : 0,
      D ? [D.state, D.url, performance.now() < copyT, copyOk] : 0]);
    if (key === lobbyKey && node.firstElementChild) {
      const d = showDiag && node.querySelector('.dl-diag');
      if (d && d.textContent !== diag) d.textContent = diag;
      return;
    }
    lobbyKey = key;
    for (const id of ['btn-how-back', 'btn-back']) { const bb = document.querySelector('#' + id + ' b'); if (bb) bb.textContent = from ? 'Back: the other player wants to duel' : 'Back'; }
    node.textContent = ''; node.hidden = false;
    make('h3', '1v1 arena', node);
    if (D) drawInvite(node, D);
    const asking = !L.room && L.conn === 'asking';
    const b = make('button', loading ? 'Loading sounds' : asking ? 'Connecting...' : L.ready ? 'Waiting for the other player (press to cancel)' : from ? 'PLAY 1v1: the other player is waiting' : 'PLAY 1v1', node, 'btn-duel');
    /* on a hosted copy the button is there before there is a room: the first press makes one (net.js) */
    b.type = 'button'; b.id = 'btn-duel-quick'; b.disabled = loading || (D ? /^(full|unable)$/.test(D.state) : !L.room);
    b.addEventListener('click', () => { if (SS.net && SS.net.duel && SS.net.duel.quick) SS.net.duel.quick(); });
    if (D) {
      if (others.length) make('p', free ? 'Both press PLAY 1v1 and the match starts.' : 'The other player is in a game right now.', node);
    } else make('p', asking ? 'Connecting. This can take up to a minute.'
      : !L.room ? 'This device cannot connect yet. Fix: in this same browser, sign in to claude.ai with an account that was invited to this game as an editor, then open the link again.'
      : !others.length ? 'Nobody else has this page open yet. The other player opens the same link, then you both press PLAY 1v1.'
      : free ? (others.length === 1 ? 'The other player is here.' : others.length + ' other players are here.') + ' Both press PLAY 1v1 and the match starts.'
      : 'The other player is in a game right now.', node);
    if (lastDuel) make('p', lastDuel, node, 'dl-last');
    if (L.message) make('p', L.message, node);
    make('small', 'First to ' + (SS.net && SS.net.length ? SS.net.length() : firstToDefault()) + ' kills.' + (D ? '' : ' ' + SAME), node);
    if (showDiag) make('small', diag, node, 'dl-diag');
  }

  function wireDuel() {
    el['dr-rematch'].addEventListener('click', rematch);
    el['dr-leave'].addEventListener('click', leaveDuel);
    /* a lock asked for a moment ago can arrive after the result, and with it held no button can be clicked
       (after input.js has heard of it, hence the pause) */
    document.addEventListener('pointerlockchange', () => { if (overShown && document.pointerLockElement) setTimeout(freeMouse, 0); });
    addEventListener('keydown', (e) => { if (overShown && e.code === 'Enter' && !e.repeat && e.target.tagName !== 'BUTTON') rematch(); });
    setInterval(() => {
      /* a paused or finished match no longer ticks the HUD: watch for the state moving on */
      if (overShown) { const d = SS.game.duel; if (!d || !d.on || d.state !== 'over') updateDuel(0); }
      if (SS.game.mode === 'menu') drawLobby();
    }, 300);
    SS.on('lobby', () => drawLobby());
    drawLobby();
  }

  /* the pause sheet may have come up over a finished match (Esc): put it away before playing on */
  function unpause() {
    const sheet = $('screen-pause');
    if (sheet && !sheet.hidden && !$('btn-resume').hidden) $('btn-resume').click();
  }
  function rematch() {
    if (!overShown || asked || foeGone || armT > performance.now()) return;
    asked = true;
    el['dr-rematch'].disabled = true;
    el['dr-rematch'].firstElementChild.textContent = 'Waiting for ' + foeName();
    unpause();
    if (SS.duel && SS.duel.rematch) SS.duel.rematch();
    else if (link() && link().rematch) link().rematch();
    else if (SS.net && SS.net.send) SS.net.send('rematch', {});
  }
  function leaveDuel() {
    if (!overShown || armT > performance.now()) return;
    unpause();
    if (link() && link().leave) link().leave();
    if (SS.duel && SS.duel.active && SS.duel.end) SS.duel.end('leave');
    hideResult();
    if (SS.game.mode !== 'menu') $('btn-quit').click();             /* main.js: back to the title and the yard */
    lobbyKey = null; drawLobby();
  }

  function foeName() {
    const d = SS.game.duel, m = SS.net && SS.net.mates && SS.net.mates[0];
    return (d && d.foeName) || (m && m.name) || 'Opponent';
  }
  function weaponName(id) {
    if (id === 'melee') return 'a punch';
    const w = SS.game.WEAPONS.find((q) => q.id === id);
    return w ? 'the ' + (w.full || w.name) : '';
  }
  function won(d) {
    const r = d.result;
    if (r === 'draw') return false;
    if (r === 'win' || r === true) return true;
    if (r === 'lose' || r === 'loss' || r === false) return false;
    if (r && r.win !== undefined) return !!r.win;
    const s = scoreOf(d);
    return s[0] > s[1];
  }
  const scored = [0, 0];                                           /* one pair, refilled: asked every tick */
  function scoreOf(d) { scored[0] = d.me | 0; scored[1] = d.foe | 0; return scored; }

  function showResult(d) {
    if (overShown) return;
    overShown = true; asked = false;
    armT = performance.now() + 700;                                 /* the click that fired the last shot presses nothing */
    const win = won(d), s = scoreOf(d), to = d.firstTo || firstToDefault(), name = foeName();
    const walkover = foeGone || (win && s[0] < to);
    const draw = d.result === 'draw';
    el['dr-title'].textContent = draw ? 'Draw' : win ? 'You win' : 'You lose';
    el['dr-title'].classList.toggle('head-hot', !win && !draw);
    el['dr-me'].textContent = String(s[0]); el['dr-foe'].textContent = String(s[1]);
    el['dr-line'].textContent = walkover ? name + ' left the match.' : foeAsked ? name + ' wants a rematch.' : 'Against ' + name + ', first to ' + to + '.';
    el['dr-rematch'].disabled = walkover;
    el['dr-rematch'].firstElementChild.textContent = 'Rematch';
    el['duel-result'].hidden = false;
    document.body.classList.add('duel-over');
    lastDuel = 'Last duel: you ' + (draw ? 'drew ' : win ? 'won ' : 'lost ') + s[0] + ' to ' + s[1] + ' against ' + name + '.';
    freeMouse();
    if (SS.input.resetTouches) SS.input.resetTouches();
    SS.input.mouseFire = false;
  }
  /* give the mouse back without the lost lock opening the pause sheet */
  function freeMouse() { SS.input.wasLocked = false; SS.input.releaseLock(); }
  function hideResult() {
    if (!overShown) return;
    overShown = false; asked = false; foeAsked = false; foeGone = false;
    el['duel-result'].hidden = true;
    document.body.classList.remove('duel-over');
  }
  function duelClear() {
    hideResult();
    if (!dueling) return;
    dueling = false; dState = ''; fightT = 0; killT = 0; killLine = ''; killedBy = ''; avoidT = 0;
    el.duel.hidden = true; el['duel-kill'].hidden = true; el['duel-count'].hidden = true; el['duel-down'].hidden = true;
    el['duel-dim'].hidden = true; el['duel-safe'].hidden = true;
    for (const k in last) if (k.charAt(0) === 'd' && k.charAt(1) === 'u') delete last[k];
    el.hud.classList.remove('duel-dead');
    document.body.classList.remove('dueling');
  }

  function updateDuel(dt) {
    const d = SS.game.duel;
    if (!d || !d.on) { duelClear(); return; }
    if (!dueling) {
      dueling = true; avoidT = 0; foeAsked = false; foeGone = false;
      el.duel.hidden = false; document.body.classList.add('dueling');
      el.banner.classList.remove('show', 'show2', 'pair'); bannerT = 0; pairDue = false; waiting = null;
      set('mth', el.mates, 'hidden', true);
      toastT = 0; el.hint.textContent = defaultHint;                /* the run's opening tip has no place here */
    }
    const state = d.state, s = scoreOf(d), name = foeName(), mate = SS.net && SS.net.mates && SS.net.mates[0];
    set('duscore0', el['duel-me'], 'text', String(s[0]));
    set('duscore1', el['duel-foe'], 'text', String(s[1]));
    set('duname', el['duel-foe-name'], 'text', name);
    const to = d.firstTo || firstToDefault(), point = Math.max(s[0], s[1]) === to - 1;
    set('duto', el['duel-to'], 'text', point ? 'Match point' : 'First to ' + to);
    flag('dupt', el['duel-to'], 'point', point);
    /* their colour as they are drawn, on the score, the kill line, the arrow and the result */
    const col = mate && mate.color;
    if (col) set('ducol', document.body, '--foe', typeof col === 'number' ? '#' + col.toString(16).padStart(6, '0') : col);

    if (state !== dState) {
      if (dState === 'countdown' && state === 'live') fightT = 0.9;
      if (state === 'countdown') { killT = 0; killedBy = ''; fightT = 0; }
      /* down: the damage chunk must not stand in the bar looking like armour that is left */
      if (state === 'respawn') { hpLag = SS.clamp(Math.ceil(SS.game.p.hp), 0, 100); hpHitT = 0; el['hp-hit'].textContent = ''; el.hp.classList.remove('hit', 'hit2'); }
      if (state !== 'over') { if (overShown) SS.input.requestLock(); hideResult(); }
      dState = state;
    }
    if (fightT > 0) fightT -= dt;
    const count = state === 'countdown' ? Math.max(1, Math.ceil(d.countdown || 0)) : 0;
    const word = count ? String(count) : fightT > 0 && state !== 'over' ? 'Fight' : '';
    set('ducth', el['duel-count'], 'hidden', !word);
    if (word && last.duct !== word) {                               /* each number lands with its own thump */
      set('duct', el['duel-count'], 'text', word);
      restart(el['duel-count'], 'pop', 'pop2');
    } else if (!word) delete last.duct;

    const down = state === 'respawn';
    set('dudh', el['duel-down'], 'hidden', !down);
    set('dudim', el['duel-dim'], 'hidden', !down);
    flag('dudead', el.hud, 'duel-dead', down);
    if (down) {
      set('duby', el['duel-by'], 'text', killedBy || name + ' scrapped you');
      set('dudn', el['duel-down-n'], 'text', String(Math.max(1, Math.ceil(d.respawnT || 0))));
    }
    const safeT = d.safeT !== undefined ? d.safeT : (SS.duel && SS.duel.safeT) || 0;
    set('dush', el['duel-safe'], 'hidden', !(state === 'live' && safeT > 0));

    if (killT > 0) killT -= dt;
    set('dukh', el['duel-kill'], 'hidden', !(killT > 0 && state !== 'over' && !down));    /* while down the big line says it */
    if (killT > 0) set('dukl', el['duel-kill'], 'text', killLine);

    if (state === 'over') {
      showResult(d);
      /* a closed page sends no 'leave': net just takes the opponent off its list */
      if (!foeGone && SS.net && SS.net.mode === 'duel' && !SS.net.mates.length) foeLeftNow();
      if (SS.input.padActive) { if (SS.input.jump) rematch(); else if (SS.input.reload) leaveDuel(); }
    }
  }

  SS.on('duel', (what, a) => {
    if (!ready) return;
    if (what === 'kill' && a) {
      const gun = weaponName(a.weapon), name = foeName();
      killLine = (a.by === 'me' ? 'You scrapped ' + name : name + ' scrapped you') + (gun ? ' with ' + gun : '');
      if (a.by !== 'me') killedBy = killLine;
      killT = 2.6;
      el['duel-kill'].className = a.by === 'me' ? 'mine' : 'theirs';
      delete last.dukl;
    } else if (what === 'over' && SS.game.duel && SS.game.duel.on) {
      /* the event may come before the state is mirrored */
      const d = SS.game.duel;
      showResult({ result: a && a.draw ? 'draw' : a && a.win !== undefined ? !!a.win : d.result, me: d.me, foe: d.foe, firstTo: d.firstTo });
    }
  });
  function foeLeftNow() {
    foeGone = true;
    if (overShown) { el['dr-line'].textContent = foeName() + ' left the match.'; el['dr-rematch'].disabled = true; }
  }
  SS.on('net', (kind) => {
    if (!ready) return;
    if (kind === 'rematch') {
      foeAsked = true;
      if (overShown) el['dr-line'].textContent = foeName() + ' wants a rematch.';
    } else if (kind === 'leave') foeLeftNow();
  });

  U.update = function (dt) {
    const G = SS.game, p = G.p, B = SS.bots;
    U.layout();
    /* reading the boxes back forces a layout: only while there is a waypoint to keep off them */
    if ((avoidT -= dt) <= 0 && G.stage && G.stage.marker) { avoidT = 0.5; measureHud(); }
    alive += dt; if (G.streak > bestStreak) bestStreak = G.streak;
    const how = last.how === undefined ? (last.how = $('screen-how')) : last.how;
    if (!how.hidden) how.hidden = true;

    /* armour */
    const hp = SS.clamp(Math.ceil(p.hp), 0, 100), maxFloor = (SS.balance && SS.balance.player.regenFloor) || 35;
    const floor = G.duel && G.duel.on && G.duel.regenFloor ? G.duel.regenFloor : G.D && G.D.regenFloor !== undefined ? G.D.regenFloor : maxFloor;
    if (hp < hpPrev) { el['hp-hit'].textContent = '-' + (hpPrev - hp); hpHitT = 0.8; restart(el.hp, 'hit', 'hit2'); }
    hpPrev = hp;
    if (hpHitT > 0 && (hpHitT -= dt) <= 0) { el['hp-hit'].textContent = ''; el.hp.classList.remove('hit', 'hit2'); }
    hpLag = hp >= hpLag ? hp : Math.max(hp, hpLag - dt * (hpHitT > 0.4 ? 0 : 60));
    set('hpw', el['hp-fill'], 'width', hp + '%');
    set('hpl', el['hp-lag'], 'width', Math.round(hpLag) + '%');
    set('hpc', el['hp-fill'], 'backgroundColor', hp > 60 ? 'var(--you)' : hp > 35 ? 'var(--hazard)' : 'var(--danger)');
    set('hpn', el['hp-num'], 'text', String(hp));
    set('hpfl', el['hp-floor'], 'left', floor < 100 ? floor + '%' : '-9px');
    const low = hp <= 35 && hp > 0;
    flag('low', el.vignette, 'low', low);
    flag('hplow', el.hp, 'low', low);
    set('hpwh', el['hp-warn'], 'hidden', !low);
    if (low) set('hpwt', el['hp-warn'], 'text', hp <= 18 ? 'Armour critical' : dueling ? 'Armour low: find armour' : 'Armour low: find a repair');
    set('vig', el.vignette, 'opacity', low ? '' : (Math.round(SS.clamp(p.hurtT, 0, 1) * 20) / 20).toFixed(2));

    set('wave', el['wave-num'], 'text', String(G.wave));
    set('foes', el['foes-num'], 'text', String((G.queue ? G.queue.length : 0) + B.list.length));
    if (last.scv !== G.score) { last.scv = G.score; el['score-num'].textContent = fmtNum(G.score); }
    set('combo', el.combo, 'text', 'x' + G.mult);
    set('combof', el['combo-fill'], 'width', Math.round(SS.clamp(G.comboT / 3.5, 0, 1) * 100) + '%');
    set('spd', el['speed-num'], 'text', String(Math.round(p.speed * 3.6)));
    set('spc', el.speedo, 'cls', p.speed > 17 ? 'max' : p.speed > 13.2 ? 'fast' : '');
    set('odh', el['od-wrap'], 'hidden', !(p.od > 0));
    if (p.od > 0) set('odw', el['od-fill'], 'width', Math.round(SS.clamp(p.od / 10, 0, 1) * 100) + '%');

    /* crosshair spreads with the real cone of fire and gets out of the way of the sights */
    const ws = G.ws, w = G.WEAPONS[ws.index], cam = SS.world.camera;
    const pxPerRad = (SS.world.height || innerHeight) / 2 / Math.tan((cam.fov || 75) * Math.PI / 360);
    /* the pair has no sights to look through: its crosshair stays while aiming, and closes in with the tighter cone */
    const bare = isPair(ws.index) || !!(w.ads && w.ads.sights === false);
    const hip = (w.spread || 0) * 0.6 * (bare ? 1 - 0.4 * (ws.ads || 0) : 1);
    /* aimed with no footing (G.ws.loose): the four ticks come back, faint and well clear of the sight, at the width of the cone */
    const loose = !bare && (ws.ads > 0.6 || ws.scoped > 0) && ws.loose > 0.15 ? ws.loose : 0;
    const gap = Math.round(SS.clamp(4 + ((ws.bloom || 0) + hip) * pxPerRad, loose ? 24 : 5, 70));
    flag('xloose', el.xhair, 'loose', loose);
    /* on somebody, the crosshair never closes over them: a middle of 18 px clear at least (the cone only ever widens it) */
    set('gap', el.xhair, '--gap', (last.hot ? Math.max(gap, 10) : gap) + 'px');
    set('cgap', el.cue, '--gap', gap + 'px');
    set('xo', el.xhair, 'opacity', loose ? (0.3 + 0.4 * loose).toFixed(1) : (ws.ads > 0.6 && !bare) || ws.scoped > 0 ? '0' : '1');

    for (const d of dirs) if (d.t > 0) { d.t -= dt * 0.9; d.d.style.opacity = SS.clamp(d.t * 1.4, 0, 1).toFixed(2); }
    if (hitT > 0 && (hitT -= dt) <= 0) el.hitmark.className = '';
    updateBanner(dt);
    if (toastT > 0 && (toastT -= dt) <= 0) el.hint.textContent = defaultHint;
    if (upT > 0) upT -= dt;

    /* the sprint pose and the sights bring the gun across the lower left: the gun row steps aside (mouse and pad only) */
    flag('widle', el.weapons, 'idle', p.sprinting || ws.ads > 0.5);

    updateDuel(dt);
    U.refreshSlots();
    updateAmmo();
    updateAbility();
    updateTech(dt);
    updateScope();
    updateObjective();
    updateMarkers();
    updateBoss();
    if (!dueling) {                                                  /* neither may give the opponent away */
      updateMates();
      if ((radarT -= dt) <= 0) { radarT = Math.max(0, radarT + 0.05); U.radar(); }
    }
    updateGrip(dt);
    updatePops(dt);
    updateNumbers(dt);
    updateThreats(dt);
    updateTips(dt);
    updateFps();
  };

  /* Radar: you are the centre and "up" is where you are looking. Far things stick to the rim. */
  U.radar = function () {
    const G = SS.game, p = G.p, g = rctx, S = 132, c = S / 2, R = 58, range = 45, k = R / range;
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    g.clearRect(0, 0, S, S);
    g.strokeStyle = 'rgba(243,234,215,.22)'; g.lineWidth = 1;
    g.beginPath(); g.arc(c, c, R * 0.5, 0, 7); g.stroke();
    g.beginPath(); g.moveTo(c, c - R); g.lineTo(c, c - R + 8); g.stroke();
    const plot = (x, z, color, size, shape) => {
      const dx = x - p.x, dz = z - p.z;
      let rx = (dx * cy - dz * sy) * k, ry = (-dx * sy - dz * cy) * k;
      const l = Math.hypot(rx, ry), far = l > R;
      if (far) { rx *= R / l; ry *= R / l; }
      const X = c + rx, Y = c - ry;
      g.fillStyle = color;
      g.globalAlpha = far && !shape ? 0.55 : 1;
      g.beginPath();
      if (shape === 'box') g.rect(X - size, Y - size, size * 2, size * 2);
      else if (shape === 'diamond') { g.moveTo(X, Y - size); g.lineTo(X + size, Y); g.lineTo(X, Y + size); g.lineTo(X - size, Y); g.closePath(); }
      else g.arc(X, Y, size, 0, 7);
      g.fill();
      if (shape === 'diamond' || shape === 'mate') { g.strokeStyle = '#0b0d1e'; g.lineWidth = 2; g.stroke(); }
      g.globalAlpha = 1;
    };
    for (const q of SS.pickups.list) if (Math.hypot(q.x - p.x, q.z - p.z) < range) plot(q.x, q.z, q.kind === 'health' ? (S.colorSafe ? '#5a9dff' : '#5dff8f') : '#f3ead7', 2.2, 'box');
    for (const b of SS.bots.list) if (!b.dead) plot(b.x, b.z, S.colorSafe ? '#ff8a00' : b.type === 'boss' ? '#ff7a3d' : '#ff3d7f', b.type === 'boss' ? 7 : b.type === 'bruiser' ? 4.8 : 3.2);
    const m = G.stage && G.stage.marker;
    if (m) plot(m.x, m.z, '#ffc21a', 7, 'diamond');
    for (const q of (SS.net && SS.net.mates) || []) plot(q.x, q.z, S.colorSafe ? '#ffffff' : '#5dff8f', 5, 'mate');
    g.fillStyle = '#39e6ff';
    g.beginPath(); g.moveTo(c, c - 6); g.lineTo(c + 4.5, c + 4.5); g.lineTo(c - 4.5, c + 4.5); g.closePath(); g.fill();
  };
})();
