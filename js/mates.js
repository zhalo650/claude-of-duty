'use strict';
/* Scrap Storm: drawing the other players of a shared game. One armoured scrapper per entry of SS.net.mates, with the gun
   they hold, the grapple rope, muzzle flash, jet flames, a name tag and a marker when they are down.
   In a duel (mate.foe, or SS.duel.active) it is also the target: rayEach / sphereEach test the body capsule and head sphere
   where they were last DRAWN, flash(mate) marks a hit, death takes the body apart, a respawn shimmers, and the name tag
   needs a clear line of sight.
   Seeing them (duel): a thin outline in their colour that is a little thicker further off (depth tested: never through walls),
   a brighter visor, a bigger gun, the pair when mate.akimbo is set, a glow that rises with mate.charge, a flash and a short
   tracer for every shot. None of it touches the hit shapes. SS.settings.colorSafe swaps the opponent's red for yellow.
   Everything is built in init(): nothing is made during play and update() allocates nothing. */
(function () {
  const SS = window.SS;
  const SLOTS = 3, IDS = ['pistol', 'smg', 'shotgun', 'rail', 'launcher'], NONE = [];
  const LAMPS = ['#39e6ff', '#5dff8f', '#39e6ff'], MODELS = ['avatar:foe', 'avatar2', 'avatar'];
  const GUNSIZE = { pistol: 1.25, smg: 1.2, shotgun: 1.15, rail: 1.12, launcher: 1.15 };
  const BIG = 1.15;                                                  /* third-person guns, on top of GUNSIZE */
  const SAFE_FOE = '#ffe14a';                                        /* SS.settings.colorSafe: yellow reads where red and green do not */
  /* the outline, in screen pixels (CSS) against distance: from LINE_NEAR at 6 m to LINE_FAR at 30 m */
  const LINE_NEAR = 1.2, LINE_FAR = 2.0;
  const BODY_R = 0.42, HEAD_R = 0.21, SHOULDER = 0.45, HEAD_UP = 0.15;
  const DIE = 0.6, SHIMMER = 1.0, TAG_RANGE = 40;
  /* how each piece leaves a dying body: velocity (its parent's space, m/s), spin (rad/s about x and z) */
  const BREAK = [['torso', 0.1, -0.6, 0.5, 2.4, 0.9], ['head', 0.5, 2.4, 0.9, 7, 4], ['armR', 1.7, 1.5, -0.2, -3, -7], ['armL', -1.8, 1.7, 0.3, 4, 8],
    ['legR', 0.8, 0.3, -0.5, -4, -2.4], ['legL', -0.9, 0.5, 0.4, 4.4, 2.6], ['shinR', 0.3, -0.1, -0.9, 5, 0], ['shinL', -0.4, 0.1, 0.8, -5, 0]];
  const PLATES = [0x8598c4, 0xd0d8ee, 0x30343f, 0xb4bbc8];
  const FLASH = { pistol: 0.3, smg: 0.34, shotgun: 0.62, rail: 0.5, launcher: 0.7 };
  const slots = [];
  const v = new THREE.Vector3(), w = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), size = new THREE.Vector2();
  const WHITE = new THREE.Color(0xffffff);
  let root = null;

  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x || 0);
  const num = (x, d) => (typeof x === 'number' && isFinite(x) ? x : d);

  function canvasSprite(wid, hei) {
    const c = document.createElement('canvas'); c.width = wid; c.height = hei;
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false, sizeAttenuation: false }));
    sp.renderOrder = 20; sp.visible = false; sp.center.set(0.5, 0);
    return { sp, c, g: c.getContext('2d'), tex };
  }
  /* the text is redrawn only when a mate joins a slot or changes name */
  function drawTag(S, name) {
    const t = S.tag, g = t.g;
    S.name = name;
    g.clearRect(0, 0, 256, 64);
    g.font = '600 30px "Chakra Petch", "Rajdhani", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const tw = Math.min(236, g.measureText(name).width + 28), x = 128 - tw / 2;
    g.fillStyle = 'rgba(8,10,18,0.62)'; g.fillRect(x, 8, tw, 42);
    g.fillStyle = S.strip || S.lamp; g.fillRect(x, 50, tw, 5);
    g.fillStyle = '#f2f6ff'; g.fillText(name, 128, 30, 224);
    t.tex.needsUpdate = true;
  }
  function drawDown(t) {
    const g = t.g;
    g.translate(64, 46);
    g.beginPath(); g.moveTo(0, -40); g.lineTo(36, 0); g.lineTo(0, 40); g.lineTo(-36, 0); g.closePath();
    g.fillStyle = 'rgba(20,8,8,0.8)'; g.fill(); g.lineWidth = 6; g.strokeStyle = '#ff5a36'; g.stroke();
    g.fillStyle = '#ffd0c4'; g.fillRect(-6, -22, 12, 44); g.fillRect(-22, -6, 44, 12);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.font = '700 30px "Chakra Petch", "Rajdhani", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = 'rgba(20,8,8,0.85)'; g.strokeText('DOWN', 64, 108); g.fillStyle = '#ff8a6a'; g.fillText('DOWN', 64, 108);
    t.tex.needsUpdate = true;
  }
  /* a soft star for the muzzle flash */
  function flashTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    g.translate(32, 32);
    const r = g.createRadialGradient(0, 0, 0, 0, 0, 30);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.3, 'rgba(255,240,200,0.8)'); r.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = r; g.beginPath();
    for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2, d = i % 2 ? 9 : 31; g.lineTo(Math.cos(a) * d, Math.sin(a) * d); }
    g.closePath(); g.fill();
    return new THREE.CanvasTexture(c);
  }

  /* the avatar's own materials get a rim in the player's colour, a faint lift at long range and the hit flash. All of it is added
     to the lit colour, so the shading stays. One program for every avatar material; the numbers are uniforms, one set a slot. */
  function rimPatch(m, u) {
    const before = m.onBeforeCompile;
    m.onBeforeCompile = function (shader, r) {
      if (before) before.call(this, shader, r);
      shader.uniforms.uRim = u.rim; shader.uniforms.uRimK = u.rimK; shader.uniforms.uLift = u.lift; shader.uniforms.uHit = u.hit;
      shader.fragmentShader = 'uniform vec3 uRim;\nuniform float uRimK, uLift, uHit;\n' + shader.fragmentShader.replace('#include <tonemapping_fragment>',
        'float rimF = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );\n' +
        'gl_FragColor.rgb += uRim * ( rimF * rimF * uRimK + uLift ) + vec3( 1.0, 0.62, 0.34 ) * uHit;\n#include <tonemapping_fragment>');
    };
    m.needsUpdate = true;
  }
  /* model.mats: lit materials take the rim, the model's lamps (unlit) are collected to be tinted */
  function dressUp(model, u, lamps) {
    model.group.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      if (o.material.isMeshStandardMaterial) { if (o.userData.own) rimPatch(o.material, u); }
      else if (lamps && o.userData.own) lamps.push(o.material);
    });
  }

  /* ---------- the outline: each part drawn once more, back faces only, pushed out by a few pixels on screen ---------- */
  function lineMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Color(0xff5a36) }, uPx: { value: new THREE.Vector2(0.002, 0.003) } },
      vertexShader: [
        'uniform vec2 uPx;',
        'attribute vec3 aOut;',
        'void main() {',
        '  vec4 mv = modelViewMatrix * vec4( position, 1.0 );',
        '  vec4 p = projectionMatrix * mv;',
        '  vec4 back = projectionMatrix * vec4( mv.xy, mv.z - 0.06, 1.0 );',        /* 6 cm deeper: no lines across the body */
        '  vec3 n = normalMatrix * aOut;',
        '  p.z = back.z / back.w * p.w;',
        '  p.xy += n.xy / max( length( n.xy ), 0.0001 ) * uPx * p.w;',
        '  gl_Position = p;',
        '}'].join('\n'),
      fragmentShader: 'uniform vec3 uCol;\nvoid main() { gl_FragColor = vec4( uCol, 1.0 ); }',
      side: THREE.BackSide, fog: false, toneMapped: false
    });
  }
  /* one normal per place (the parts are faceted: face normals would tear the outline open at every edge) */
  function outlineGeo(src, cache) {
    let g = cache.get(src.uuid);
    if (g) return g;
    const pos = src.attributes.position, nor = src.attributes.normal, sum = new Map(), keys = [];
    for (let i = 0; i < pos.count; i++) {
      const k = Math.round(pos.getX(i) * 500) + ',' + Math.round(pos.getY(i) * 500) + ',' + Math.round(pos.getZ(i) * 500);
      let s = sum.get(k);
      if (!s) sum.set(k, s = [0, 0, 0]);
      s[0] += nor.getX(i); s[1] += nor.getY(i); s[2] += nor.getZ(i);
      keys.push(s);
    }
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const s = keys[i], l = Math.hypot(s[0], s[1], s[2]) || 1;
      out[i * 3] = s[0] / l; out[i * 3 + 1] = s[1] / l; out[i * 3 + 2] = s[2] / l;
    }
    g = new THREE.BufferGeometry();
    g.setAttribute('position', pos);
    g.setAttribute('aOut', new THREE.BufferAttribute(out, 3));
    if (src.index) g.setIndex(src.index);
    if (!src.boundingSphere) src.computeBoundingSphere();
    g.boundingSphere = src.boundingSphere;
    cache.set(src.uuid, g);
    return g;
  }
  function outline(S, group, cache) {
    const meshes = [];
    group.traverse((o) => { if (o.isMesh && o.material && o.material.isMeshStandardMaterial) meshes.push(o); });
    for (const o of meshes) {
      const l = new THREE.Mesh(outlineGeo(o.geometry, cache), S.lineMat);
      l.visible = false;
      o.add(l); S.lines.push(l);
    }
  }
  function lined(S, on) {
    if (S.lineOn === on) return;
    S.lineOn = on;
    for (let i = 0; i < S.lines.length; i++) S.lines[i].visible = on;
  }

  function makeSlot(i, shared) {
    const K = SS.kit, model = K.build(MODELS[i]);
    if (!model) return null;
    const S = { id: null, used: false, fresh: true, name: '', strip: null, lamp: LAMPS[i], model, guns: {}, gun: null, x: 0, y: 0, z: 0, yaw: 0, seq: null,
      fire: 0, flashT: 0, airT: 0, still: 0, jet: 0, hook: { x: 0, y: 0, z: -1 },
      lineMat: lineMaterial(), lines: [], lineOn: false, visor: [], gunL: null, leftShot: false, pair: false,
      mate: null, live: false, foe: false, dead: false, deadT: 0, shimT: 0, hitT: 0, killed: 0, sawDead: false, tint: '', lamps: [],
      u: { rim: { value: new THREE.Color(LAMPS[i]) }, rimK: { value: 0.4 }, lift: { value: 0 }, hit: { value: 0 } },
      hb: { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, hx: 0, hy: 0, hz: 0 }, from: [],
      s: { gunId: 'pistol', move: 0, speed: 0, sliding: false, wallrun: 0, grappling: false, air: false, aim: 0, fire: 0, down: false, ads: false, reloading: false, hook: null, gun: null } };
    model.group.visible = false;
    root.add(model.group);
    const grip = model.spec.grip, arm = model.parts.armR.node;
    for (const id of IDS) {
      const g = K.build('avatar:gun:' + id);
      if (!g) continue;
      g.group.position.set(grip[0], grip[1], grip[2]); g.group.visible = false;
      g.group.scale.setScalar(GUNSIZE[id] * BIG);
      dressUp(g, S.u);
      S.guns[id] = g;
    }
    const gl = K.build('avatar:gun:pistol');                 /* the other Twin Rivet, for the left hand */
    if (gl) {
      gl.group.visible = false; gl.group.position.set(0, -model.spec.foreLen, 0); gl.group.scale.setScalar(GUNSIZE.pistol * BIG);
      dressUp(gl, S.u); S.gunL = gl;
    }
    dressUp(model, S.u, MODELS[i] === 'avatar:foe' ? S.lamps : null);   /* before the guns are hung on the arm */
    for (const id of IDS) if (S.guns[id]) arm.add(S.guns[id].group);
    if (S.gunL) model.parts.foreL.node.add(S.gunL.group);
    if (MODELS[i] === 'avatar:foe') {                        /* only an opponent is ever outlined: co-op mates keep their ten draws */
      outline(S, model.group, shared.lineGeos);
      model.parts.head.node.children.forEach((o) => { if (o.isMesh && o.material && o.material.isMeshBasicMaterial && !o.material.isMeshStandardMaterial) { o.material.fog = false; S.visor.push(o.material); } });
    }
    S.from = BREAK.map((b) => ({ x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 }));
    S.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: shared.star, color: 0x8fefff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    S.shell = new THREE.Group();
    S.shellMat = new THREE.MeshBasicMaterial({ color: 0x39e6ff, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    S.shell.add(new THREE.Mesh(shared.shellGeo, S.shellMat));
    S.rings = [new THREE.Mesh(shared.ringGeo, S.shellMat), new THREE.Mesh(shared.ringGeo, S.shellMat)];
    S.shell.add(S.rings[0], S.rings[1]);
    S.glow.visible = S.shell.visible = false;
    root.add(S.glow, S.shell);
    S.eye = new THREE.Sprite(new THREE.SpriteMaterial({ map: shared.star, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    S.eye.visible = false; root.add(S.eye);
    S.jets = model.spec.jets.map((q) => {
      const m = new THREE.Mesh(shared.jetGeo, shared.jetMat);
      m.position.set(q[0], q[1], q[2]); m.visible = false; model.parts.torso.node.add(m);
      return m;
    });
    S.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: shared.star, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    S.rope = new THREE.Mesh(shared.ropeGeo, shared.ropeMat);
    S.hookTip = new THREE.Mesh(shared.tipGeo, shared.tipMat);
    S.tag = canvasSprite(256, 64); S.mark = canvasSprite(128, 128); drawDown(S.mark);
    S.flash.visible = S.rope.visible = S.hookTip.visible = false;
    root.add(S.flash, S.rope, S.hookTip, S.tag.sp, S.mark.sp);
    drawTag(S, 'Scrapper');
    return S;
  }

  function hide(S) {
    S.model.group.visible = S.flash.visible = S.rope.visible = S.hookTip.visible = S.tag.sp.visible = S.mark.sp.visible = false;
    S.glow.visible = S.shell.visible = S.eye.visible = false;
    lined(S, false); S.leftShot = S.pair = false;
    if (S.gunL) S.gunL.group.visible = false;
    S.id = null; S.fresh = true; S.seq = null; S.fire = S.flashT = 0; S.name = ''; S.model.anim = null;
    S.mate = null; S.live = false; S.dead = false; S.deadT = S.shimT = S.hitT = S.killed = 0; S.sawDead = false;
    S.u.hit.value = 0;
    mend(S);
  }

  /* ---------- death: the armour comes apart (sparks and plates, nothing else) ---------- */
  function mend(S) {
    for (let i = 0; i < BREAK.length; i++) {
      const p = S.model.parts[BREAK[i][0]];
      if (!p) continue;
      p.node.position.copy(p.base); p.node.rotation.copy(p.baseRot); p.node.scale.setScalar(1);
    }
  }
  function burst(S) {
    const F = SS.fx, y = S.y + (S.s.sliding ? 0.6 : 1.15);
    for (let i = 0; i < BREAK.length; i++) {
      const p = S.model.parts[BREAK[i][0]], f = S.from[i];
      if (!p) continue;
      f.x = p.node.position.x; f.y = p.node.position.y; f.z = p.node.position.z;
      f.rx = p.node.rotation.x; f.ry = p.node.rotation.y; f.rz = p.node.rotation.z;
    }
    if (F && F.sparks) { F.sparks(S.x, y, S.z, 34, 0xffc46a, 7, 0.55); F.sparks(S.x, y + 0.3, S.z, 16, S.u.rim.value.getHex(), 5, 0.5); }
    if (F && F.scrap) F.scrap(S.x, y, S.z, 14, PLATES, 5.5, 0.17);
    if (SS.audio && SS.audio.play) SS.audio.play('explode', 0.3);
  }
  function fallApart(S) {
    const t = S.deadT, small = t < 0.4 ? 1 : Math.max(0.01, 1 - (t - 0.4) / (DIE - 0.4));
    for (let i = 0; i < BREAK.length; i++) {
      const b = BREAK[i], p = S.model.parts[b[0]], f = S.from[i];
      if (!p) continue;
      let y = f.y + b[2] * t - 4.9 * t * t * (i ? 0.8 : 1.4);
      if (b[0] === 'torso') y = Math.max(0.16, y);
      p.node.position.set(f.x + b[1] * t, y, f.z + b[3] * t);
      p.node.rotation.x = f.rx + b[4] * t; p.node.rotation.z = f.rz + b[5] * t;
      /* a child's scale multiplies with its parent's: only the outermost pieces shrink */
      p.node.scale.setScalar(b[0] === 'torso' || b[0] === 'legR' || b[0] === 'legL' ? small : 1);
    }
  }

  /* ---------- the opponent as a target (contract 19.4) ---------- */
  /* where the body and head are on the frame just drawn */
  function shapes(S) {
    const h = S.hb, torso = S.model.parts.torso.node, head = S.model.parts.head.node;
    v.set(0, SHOULDER, 0).applyMatrix4(torso.matrixWorld);                    /* between the shoulders */
    w.set(0, HEAD_UP, 0).applyMatrix4(head.matrixWorld);
    h.ax = S.x; h.ay = S.y + BODY_R; h.az = S.z;                              /* the capsule runs from the feet ... */
    if (S.s.sliding) {                                                        /* ... in a slide the legs are out in front: from the knees */
      const l = S.model.parts.shinL, r = S.model.parts.shinR;
      if (l && r) {
        const lx = l.node.matrixWorld.elements[12], lz = l.node.matrixWorld.elements[14];
        h.ax = (lx + r.node.matrixWorld.elements[12]) / 2; h.az = (lz + r.node.matrixWorld.elements[14]) / 2; h.ay = S.y + 0.32;
      }
    }
    h.bx = v.x; h.by = Math.max(h.ay + 0.02, v.y + 0.12 - BODY_R); h.bz = v.z;   /* ... to the shoulders, and follows a slide down */
    h.hx = w.x; h.hy = w.y; h.hz = w.z;
  }
  /* distance along a unit ray to a sphere, 0 from inside, -1 for a miss */
  function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
    const x = ox - cx, y = oy - cy, z = oz - cz, b = x * dx + y * dy + z * dz, c = x * x + y * y + z * z - r * r;
    if (c <= 0) return 0;
    const d = b * b - c;
    return d < 0 || b > 0 ? -1 : -b - Math.sqrt(d);
  }
  function segDist(h, x, y, z) {
    const bx = h.bx - h.ax, by = h.by - h.ay, bz = h.bz - h.az;
    const t = clamp(((x - h.ax) * bx + (y - h.ay) * by + (z - h.az) * bz) / (bx * bx + by * by + bz * bz || 1), 0, 1);
    return Math.hypot(x - h.ax - bx * t, y - h.ay - by * t, z - h.az - bz * t);
  }
  function rayCapsule(ox, oy, oz, dx, dy, dz, h, r) {
    if (segDist(h, ox, oy, oz) <= r) return 0;
    const bx = h.bx - h.ax, by = h.by - h.ay, bz = h.bz - h.az, x = ox - h.ax, y = oy - h.ay, z = oz - h.az;
    const bb = bx * bx + by * by + bz * bz, bd = bx * dx + by * dy + bz * dz, bo = bx * x + by * y + bz * z;
    const A = bb - bd * bd, B = bb * (dx * x + dy * y + dz * z) - bo * bd, C = bb * (x * x + y * y + z * z) - bo * bo - r * r * bb;
    if (A > 1e-7) {
      const d = B * B - A * C;
      if (d < 0) return -1;                                                   /* misses the whole cylinder, so both ends too */
      const t = (-B - Math.sqrt(d)) / A, along = bo + t * bd;
      if (along > 0 && along < bb) return t >= 0 ? t : -1;
    }
    const a = raySphere(ox, oy, oz, dx, dy, dz, h.ax, h.ay, h.az, r), b = raySphere(ox, oy, oz, dx, dy, dz, h.bx, h.by, h.bz, r);
    return a < 0 ? b : b < 0 ? a : Math.min(a, b);
  }
  /* fn(mate, t, crit) for each living opponent the ray meets within maxT; (dx, dy, dz) is a unit vector */
  function rayEach(ox, oy, oz, dx, dy, dz, maxT, fn) {
    for (let i = 0; i < slots.length; i++) {
      const S = slots[i];
      if (!S.live) continue;
      const h = S.hb, head = raySphere(ox, oy, oz, dx, dy, dz, h.hx, h.hy, h.hz, HEAD_R), body = rayCapsule(ox, oy, oz, dx, dy, dz, h, BODY_R);
      /* the capsule is wider than the chin and neck: a ray that also meets the head counts as the head unless the body is well in front */
      const crit = head >= 0 && (body < 0 || head <= body + 0.35), t = crit ? head : body;
      if (t >= 0 && t <= maxT) fn(S.mate, t, crit);
    }
  }
  /* fn(mate, distance) for each living opponent within r of the point: distance to the surface of the body, 0 inside it */
  function sphereEach(x, y, z, r, fn) {
    for (let i = 0; i < slots.length; i++) {
      const S = slots[i];
      if (!S.live) continue;
      const h = S.hb, d = Math.max(0, Math.min(segDist(h, x, y, z) - BODY_R, Math.hypot(x - h.hx, y - h.hy, z - h.hz) - HEAD_R));
      if (d <= r) fn(S.mate, d);
    }
  }
  const slotOf = (m) => { const id = m && typeof m === 'object' ? m.id : m; for (let i = 0; i < slots.length; i++) if (slots[i].id !== null && slots[i].id === id) return slots[i]; return null; };
  function flash(mate) { const S = slotOf(mate); if (S && !S.dead) S.hitT = 0.14; }
  const duelOn = () => !!(SS.duel && SS.duel.active);

  function init(scene) {
    if (root || !SS.kit || !SS.kit.has('avatar')) return;
    root = new THREE.Group(); root.name = 'mates'; scene.add(root);
    const jetGeo = new THREE.ConeGeometry(0.042, 0.3, 10, 1, true); jetGeo.rotateX(Math.PI); jetGeo.translate(0, -0.15, 0);
    const shared = {
      jetGeo, jetMat: new THREE.MeshBasicMaterial({ color: 0x66d8ff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      ropeGeo: new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), ropeMat: new THREE.MeshBasicMaterial({ color: 0x9fefff }),
      tipGeo: new THREE.OctahedronGeometry(0.1), tipMat: new THREE.MeshBasicMaterial({ color: 0xe8f0ff }),
      star: flashTexture(),
      shellGeo: new THREE.LatheGeometry([[0.01, 0.0], [0.34, 0.1], [0.45, 0.45], [0.45, 1.45], [0.3, 1.82], [0.01, 1.96]].map((p) => new THREE.Vector2(p[0], p[1])), 20),
      ringGeo: new THREE.TorusGeometry(0.47, 0.014, 6, 28), lineGeos: new Map()
    };
    shared.ringGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < SLOTS; i++) { const S = makeSlot(i, shared); if (S) slots.push(S); }
    warm(scene);
  }
  /* compile every program and upload every texture now, so a mate joining never stalls a frame */
  function warm(scene) {
    const W = SS.world, r = W && W.renderer;
    if (!r || !W.camera) return;
    const hidden = [];
    root.traverse((o) => { if (!o.visible) { o.visible = true; hidden.push(o); } });
    try {
      r.compile(scene, W.camera);
      if (r.initTexture) for (const S of slots) { r.initTexture(S.tag.tex); r.initTexture(S.mark.tex); r.initTexture(S.flash.material.map); }
    } catch (e) { console.warn('mates: warm-up skipped (' + e.message + ')'); }
    for (const o of hidden) o.visible = false;
  }

  function slotFor(id) {
    for (let i = 0; i < slots.length; i++) if (slots[i].id === id) return slots[i];
    for (let i = 0; i < slots.length; i++) if (slots[i].id === null) { slots[i].id = id; return slots[i]; }
    return null;
  }

  /* a label over a mate: kept the same size on screen (also through a scope), and faded out when it would cover the crosshair */
  function place(sp, cam, x, y, z, wid, hei, alpha) {
    const tan = Math.tan(cam.fov * Math.PI / 360), k = tan / 0.78;
    sp.position.set(x, y, z);
    sp.scale.set(wid * k, hei * k, 1);
    v.set(x, y, z).project(cam);
    if (v.z < 1) {
      const hw = wid / 1.56 / cam.aspect, hh = hei / 1.56;                        /* half width and height in screen units (-1..1) */
      const dx = Math.abs(v.x) - hw, dy = v.y > 0 ? v.y : -(v.y + 2 * hh);        /* gap between the label and the centre */
      alpha *= clamp((Math.max(dx, dy) - 0.035) / 0.07, 0, 1);
    }
    sp.material.opacity = alpha;
    sp.visible = alpha > 0.01;
  }

  /* the player's colour; with colour-safe on, the opponent (and anyone who came in red) is yellow */
  function colourOf(S, m, foe) {
    const c = typeof m.color === 'string' ? m.color : S.lamp;
    return foe && SS.settings && SS.settings.colorSafe ? SAFE_FOE : c;
  }

  /* one shot seen: a short streak from the muzzle the way they look (the rail: all the way), and a lick of light on the street.
     The duel draws the rocket itself; damage comes over the wire, so this is only a picture. */
  function trace(S, gun, id, def, dist) {
    const F = SS.fx, W = SS.world;
    if (!F) return;
    const a = gun.anchors.muzzle, colour = (def && def.color) || 0xffd27a;
    v.set(a[0], a[1], a[2]).applyMatrix4(gun.group.matrixWorld);
    if (F.flash) F.flash(v.x, v.y, v.z, colour, id === 'pistol' || id === 'smg' ? 1.6 : 2.6, 0.08);
    if (id === 'launcher' || !F.tracer) return;
    const pitch = S.s.aim, yaw = S.yaw, cp = Math.cos(pitch), rail = id === 'rail', n = id === 'shotgun' ? 3 : 1;
    /* from their eye, as their own page fires it */
    const ex = S.x, ey = S.hb.hy, ez = S.z, dx = -Math.sin(yaw) * cp, dy = Math.sin(pitch), dz = -Math.cos(yaw) * cp;
    const wall = W && W.raycast ? W.raycast(ex, ey, ez, dx, dy, dz, 60) : null;
    const reach = wall ? wall.t : 60, long = rail ? reach : Math.min(reach, id === 'shotgun' ? 5 : 9);
    if (long < 0.6) return;
    const width = (rail ? 0.07 : 0.035) + dist * 0.0012;
    for (let i = 0; i < n; i++) {
      const off = n > 1 ? (i - 1) * 0.05 : 0;
      w.set(ex + (dx + Math.cos(yaw) * off) * long, ey + dy * long, ez + (dz - Math.sin(yaw) * off) * long);
      F.tracer(v.x, v.y, v.z, w.x, w.y, w.z, colour, width, rail ? 0.22 : 0.09);
    }
  }

  function draw(S, m, dt, time) {
    const W = SS.world, G = SS.game, K = SS.kit, cam = W && W.camera, s = S.s, model = S.model;
    const mx = num(m.x, S.x), my = num(m.y, S.y), mz = num(m.z, S.z), myaw = num(m.yaw, S.yaw);
    const px = S.x, py = S.y, pz = S.z;
    if (S.fresh || Math.hypot(mx - S.x, my - S.y, mz - S.z) > 4) { S.x = mx; S.y = my; S.z = mz; S.yaw = myaw; S.fresh = true; }
    else {                                                   /* net.js interpolates; this only takes the edge off a late packet */
      const k = Math.min(1, dt * 28);
      S.x += (mx - S.x) * k; S.y += (my - S.y) * k; S.z += (mz - S.z) * k; S.yaw += SS.angDiff(myaw, S.yaw) * k;
    }
    const foe = !!m.foe || duelOn();
    if (S.killed > 0) {                                      /* the duel said so before the presence did */
      S.killed -= dt;
      if (m.alive === false) S.sawDead = true;
      else if (S.sawDead) S.killed = 0;
    }
    const down = S.killed > 0 || m.alive === false || num(m.hp, 100) <= 0;
    if (down && !S.dead) { S.deadT = S.fresh ? DIE : 0; S.shimT = 0; }
    else if (!down && S.dead) { S.shimT = SHIMMER; S.x = mx; S.y = my; S.z = mz; S.yaw = myaw; S.fresh = true; S.model.anim = null; mend(S); }
    const dying = down && foe, justDied = down && !S.dead && S.deadT < DIE;
    S.dead = down; S.mate = m; S.foe = foe;
    if (dying) {                                             /* a duel death: the body comes apart where it stood, then is gone */
      S.live = false; S.rope.visible = S.hookTip.visible = S.flash.visible = S.tag.sp.visible = S.mark.sp.visible = S.glow.visible = S.shell.visible = S.eye.visible = false;
      lined(S, false);
      for (let i = 0; i < S.jets.length; i++) S.jets[i].visible = false;
      if (justDied) burst(S);
      S.deadT += dt;
      model.group.visible = S.deadT < DIE;
      if (model.group.visible) { fallApart(S); model.group.updateMatrixWorld(true); }
      S.u.hit.value = Math.max(0, 0.5 - S.deadT * 2);
      return;
    }
    const speed = m.vx === undefined ? (S.fresh || dt <= 0 ? 0 : Math.hypot(S.x - px, S.z - pz) / dt) : Math.hypot(num(m.vx, 0), num(m.vz, 0));
    /* off the ground: well above what is underfoot, or rising or falling fast, for more than an instant. A mate who holds one
       height is standing on something the floor map does not know (a crate, a barrel). */
    const floor = W && W.heightAt ? W.heightAt(S.x, S.z) : 0;
    const vy = num(m.vy, dt > 0 ? (S.y - py) / dt : 0);
    S.still = Math.abs(vy) < 0.3 ? S.still + dt : 0;
    const loose = !down && !m.wallrun && S.still < 0.2 && (S.y > floor + 0.2 || Math.abs(vy) > 2.5);
    S.airT = loose ? S.airT + dt : 0;

    const wi = m.weapon | 0, def = G.WEAPONS && G.WEAPONS[wi], id = (def && def.id) || IDS[wi] || 'pistol', gun = S.guns[id] || S.guns.pistol;
    if (gun !== S.gun) { if (S.gun) S.gun.group.visible = false; S.gun = gun; }

    const seq = num(m.shotSeq, 0), shot = S.seq !== null && seq > S.seq && !down;    /* (it drops to 0 on a respawn: no shot) */
    S.pair = !!m.akimbo && id === 'pistol' && !!S.gunL && !down;
    if (shot) { S.fire = 1; S.flashT = 0.075; S.flash.material.rotation += 2.3; S.leftShot = S.pair && !S.leftShot; }
    S.seq = seq;
    S.fire = Math.max(0, S.fire - dt * 7);

    s.down = down;
    s.speed = speed; s.move = speed < 0.5 || down ? 0 : clamp(speed / 8.6, 0.25, 1);
    s.sliding = !!m.sliding && !down;
    s.wallrun = down ? 0 : (m.wallrun | 0);
    s.air = S.airT > 0.07 && !s.sliding;
    s.grappling = !down && !!m.grappling && isFinite(m.gx) && isFinite(m.gy) && isFinite(m.gz);
    s.aim = num(m.pitch, 0);
    s.ads = !!m.ads; s.reloading = !!m.reloading;
    s.fire = S.fire; s.gun = gun; s.gunId = id; s.hook = null; s.gunL = S.pair ? S.gunL : null;
    if (s.grappling) {                                       /* the way to the anchor, in the model's own frame */
      const dx = m.gx - S.x, dy = m.gy - (S.y + 1.35), dz = m.gz - S.z, c = Math.cos(S.yaw), n = Math.sin(S.yaw);
      S.hook.x = c * dx - n * dz; S.hook.y = dy; S.hook.z = n * dx + c * dz; s.hook = S.hook;
    }

    const dist = cam ? Math.hypot(S.x - cam.position.x, S.y + 1.2 - cam.position.y, S.z - cam.position.z) : 10;
    model.group.position.set(S.x, S.y, S.z);
    model.group.rotation.y = S.yaw;
    gun.group.visible = true;
    model.spec.animate(model, s, dt);
    S.fresh = false;

    const inMyFace = cam && Math.hypot(S.x - cam.position.x, S.z - cam.position.z) < 0.65 && Math.abs(S.y + 1.1 - cam.position.y) < 1.2;
    model.group.visible = !inMyFace;
    model.group.updateMatrixWorld(true);
    shapes(S);
    S.live = !down;

    /* the rim and the lamps take the player's colour; further off both work harder */
    const colour = colourOf(S, m, foe);
    if (colour !== S.tint) {
      S.tint = colour; S.u.rim.value.set(colour); S.shellMat.color.set(colour); S.lineMat.uniforms.uCol.value.set(colour);
      for (let i = 0; i < S.lamps.length; i++) S.lamps[i].color.set(colour);
      for (let i = 0; i < S.visor.length; i++) S.visor[i].color.set(colour).lerp(WHITE, 0.45);    /* the visor burns paler than the strips */
      S.eye.material.color.set(colour).lerp(WHITE, 0.3);
    }
    const far = clamp((dist - 5) / 22, 0, 1);
    S.shimT = Math.max(0, S.shimT - dt);
    S.hitT = Math.max(0, S.hitT - dt);
    const safe = S.shimT / SHIMMER, beatS = 0.5 + 0.5 * Math.sin(time * 22);
    S.u.rimK.value = 0.35 + 0.85 * far + safe * (0.8 + 0.8 * beatS);
    S.u.lift.value = 0.012 + 0.1 * far + safe * 0.1 * beatS;
    S.u.hit.value = S.hitT > 0 ? 0.4 * Math.min(1, S.hitT / 0.09) : 0;
    S.shell.visible = safe > 0.01 && !inMyFace;
    if (S.shell.visible) {
      S.shell.position.set(S.x, S.y, S.z);
      S.shell.scale.set(1, s.sliding ? 0.55 : 1, 1);
      S.shellMat.opacity = safe * (0.13 + 0.1 * beatS);
      S.rings[0].position.y = (time * 1.7) % 1.9; S.rings[1].position.y = (time * 1.7 + 0.95) % 1.9;
    }

    lined(S, foe && !inMyFace);
    if (S.lineOn) {                                          /* a few pixels wide whatever the quality tier or zoom */
      const r = W && W.renderer;
      if (r) {
        r.getSize(size);
        const ratio = r.getPixelRatio(), px = LINE_NEAR + (LINE_FAR - LINE_NEAR) * clamp((dist - 6) / 24, 0, 1);
        const dev = Math.max(1.1, px * ratio);
        S.lineMat.uniforms.uPx.value.set(2 * dev / Math.max(1, size.x * ratio), 2 * dev / Math.max(1, size.y * ratio));
      }
    }
    /* a point of light on the visor, seen only from the front (the helmet hides it from behind) */
    S.eye.visible = foe && !inMyFace;
    if (S.eye.visible) {
      S.eye.position.set(0, 0.138, -0.155).applyMatrix4(model.parts.head.node.matrixWorld);
      S.eye.scale.setScalar(0.17 + 0.3 * far);
      S.eye.material.opacity = 0.6 + 0.3 * far;
    }

    /* a rail's coils glow: more while it is aimed, and they swell with the charge (mate.charge 0..1 when the net sends it) */
    let ch = 0;
    if (id === 'rail') {
      ch = clamp(num(m.charge, 0), 0, 1);
      K.light(gun, 'coil', 0.6 + (s.ads ? 0.3 : 0) + ch * (1.2 + 0.3 * Math.sin(time * 40)) + S.fire * 0.8);
    }
    /* the two to know from afar carry a light of their own: cyan on the rail, red on the loaded launcher, bigger further off */
    const lit = id === 'rail' ? Math.max(ch, S.fire, s.ads ? 0.36 : 0.24) : id === 'launcher' ? 0.1 + 0.12 * far : 0;
    S.glow.visible = lit > 0.05 && !inMyFace && gun.group.visible;
    if (S.glow.visible) {
      const a = gun.anchors.muzzle;
      S.glow.position.set(a[0], a[1], a[2] - 0.03).applyMatrix4(gun.group.matrixWorld);
      S.glow.scale.setScalar((0.12 + 0.55 * lit + 0.55 * ch * ch * (1 + 0.12 * Math.sin(time * 34))) * (1 + 0.9 * far));    /* the charge swells */
      S.glow.material.opacity = Math.min(1, 0.45 + 0.65 * lit);
      S.glow.material.color.setHex(id === 'rail' ? 0x8fefff : 0xff5a36).lerp(WHITE, 0.6 * ch);
    }

    /* jets burn on a wall run and while rising */
    S.jet += ((!down && (s.wallrun !== 0 || (s.air && vy > 1 && !s.grappling)) ? 1 : 0) - S.jet) * Math.min(1, dt * 14);
    for (let i = 0; i < S.jets.length; i++) {
      const j = S.jets[i];
      j.visible = S.jet > 0.05;
      if (j.visible) j.scale.set(S.jet, S.jet * (0.8 + 0.28 * Math.sin(time * 47 + i * 2)), S.jet);
    }

    if (S.gunL) S.gunL.group.visible = S.pair;
    const barrel = S.leftShot && S.pair ? S.gunL : gun;      /* the pair fires in turn */
    S.flash.visible = S.flashT > 0 && !inMyFace && gun.group.visible;
    if (S.flash.visible) {
      const a = barrel.anchors.muzzle;
      S.flash.position.set(a[0], a[1], a[2] - 0.05).applyMatrix4(barrel.group.matrixWorld);
      S.flash.scale.setScalar(Math.max(dist * 0.028, (FLASH[id] || 0.35) * (1 + 1.2 * far)));       /* a shot across the arena must be seen */
      S.flash.material.color.setHex((def && def.color) || 0xffd27a);
    }
    if (shot && !inMyFace && gun.group.visible) trace(S, barrel, id, def, dist);
    S.flashT -= dt;                                          /* after the test: a long tick still shows the flash once */

    S.rope.visible = S.hookTip.visible = s.grappling;
    if (s.grappling) {
      const a = model.spec.rope;
      v.set(a[0], a[1], a[2]).applyMatrix4(model.parts.foreL.node.matrixWorld);
      w.set(m.gx, m.gy, m.gz).sub(v);
      const len = w.length(), r = clamp(dist * 0.0014, 0.012, 0.06);       /* never thinner than a pixel or two */
      S.rope.position.copy(v).addScaledVector(w, 0.5);
      S.rope.scale.set(r, len, r);
      S.rope.quaternion.setFromUnitVectors(UP, w.normalize());
      S.hookTip.position.set(m.gx, m.gy, m.gz);
    }

    if (!cam) return;
    cam.updateMatrixWorld();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const name = String(m.name || 'Scrapper').slice(0, 16);
    const strip = typeof m.color === 'string' ? colourOf(S, m, foe) : null;    /* the same colour as this mate's row on the HUD */
    if (name !== S.name || strip !== S.strip) { S.strip = strip; drawTag(S, name); }
    model.parts.head.node.getWorldPosition(w);
    const top = w.y + 0.48, hx = w.x, hz = w.z;
    const fade = dist < 16 ? 1 : dist > 70 ? 0.35 : 1 - 0.65 * (dist - 16) / 54;
    /* in a duel a name through a wall would give the hiding place away: it needs a clear line, and close enough to matter */
    const c = cam.position, seen = !foe || (dist <= TAG_RANGE && (!W.los || W.los(c.x, c.y, c.z, S.hb.hx, S.hb.hy, S.hb.hz) || W.los(c.x, c.y, c.z, S.hb.bx, S.hb.by, S.hb.bz)));
    if (inMyFace || !seen) S.tag.sp.visible = false;
    else place(S.tag.sp, cam, hx, top, hz, 0.2, 0.05, fade);
    if (down) {
      const beat = 1 + 0.08 * Math.sin(time * 6);
      place(S.mark.sp, cam, hx, top + 0.35 + dist * 0.012, hz, 0.085 * beat, 0.085 * beat, 0.95);
    } else S.mark.sp.visible = false;
  }

  let time = 0;
  function update(dt) {
    if (!root) return;
    const net = SS.net, list = (net && net.mates) || NONE;
    time += dt;
    for (let i = 0; i < slots.length; i++) slots[i].used = false;
    for (let i = 0; i < list.length; i++) {                  /* keep the slots of those still here before handing any out */
      for (let j = 0; j < slots.length; j++) if (list[i] && slots[j].id === list[i].id) slots[j].used = true;
    }
    for (let j = 0; j < slots.length; j++) if (!slots[j].used && slots[j].id !== null) hide(slots[j]);
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || m.id === undefined || m.id === null) continue;
      const S = slotFor(m.id);
      if (S) draw(S, m, dt, time);
    }
  }
  function clear() { for (let i = 0; i < slots.length; i++) if (slots[i].id !== null) hide(slots[i]); }

  SS.mates = { init, update, clear, rayEach, sphereEach, flash };
  if (SS.on) {
    SS.on('start', clear);
    SS.on('duel', (what, d) => {
      if (what === 'start' || what === 'countdown' || what === 'end') { for (let i = 0; i < slots.length; i++) slots[i].killed = 0; return; }   /* a new round */
      if (what !== 'kill' || !d || d.by !== 'me') return;
      for (let i = 0; i < slots.length; i++) if (slots[i].id !== null) { slots[i].killed = SS.bal ? SS.bal('duel.respawn', 2.5) : 2.5; slots[i].sawDead = false; }
    });
    SS.on('hit', (bot) => { if (bot && bot.foe) flash(bot); });
  }
})();
