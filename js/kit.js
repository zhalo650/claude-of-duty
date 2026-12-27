/* KIT v2: same API as v1, better rendering. New: PBR paints (MeshStandardMaterial, per-vertex roughness and metalness), a generated
   dusk environment map (K.env, K.useRenderer), smooth shading with crisp creases, edge wear and fine surface grain, more default segments,
   paints K.polymer / rubber / wood / brass / glass / steel, and primitives (details at each one):
     rbox(paint, sx,sy,sz, bevel, x,y,z, rx,ry,rz, seg)     sweep(paint, [[x,y,z],...], radius, {seg, smooth, closed, caps})
     torus(paint, radius, thick, x,y,z, rx,ry,rz, arc, seg)  ribs(paint, n, sx,sy,sz, x,y,z, dx,dy,dz, rx,ry,rz)
     bolt(paint, r, x,y,z, axis)     cut(rimPaintOrNull, sx,sy,sz, x,y,z, rx,ry,rz)     K.hole() (paint for a bore) */
'use strict';
/* Scrap Storm: a small modelling kit. Guns, arms, robots and the co-op avatar are built from these primitives,
   then baked into a few meshes, so a whole model costs only a handful of draw calls.
   Model space: +X right, +Y up, and the model points down -Z ("forward"). Units are metres. */
(function () {
  const SS = window.SS;
  const K = SS.kit = { defs: {}, protos: {} };

  /* ---------- paints: a material kind, a colour (baked into the vertices) and a surface.
     Optional second argument { rough: 0..1, metal: 0..1, wear: 0..1, grain: 0 none | 1 stipple | 2 wood | 3 mottled steel } ---------- */
  function paint(kind, hex, d, o) {
    o = o || {};
    const v = (n) => (o[n] === undefined ? d[n] : o[n]);
    return { kind, color: new THREE.Color(hex), rough: v('rough'), metal: v('metal'), wear: v('wear'), grain: v('grain') };
  }
  const METAL = { rough: 0.35, metal: 0.74, wear: 0.7, grain: 3 };
  const MATTE = { rough: 0.62, metal: 0.02, wear: 0.3, grain: 1 };
  K.metal = (hex, o) => paint('metal', hex, METAL, o);   /* steel, anodised aluminium */
  K.matte = (hex, o) => paint('matte', hex, MATTE, o);   /* polymer, paint, cloth */
  K.glow = (hex) => paint('glow', hex, MATTE, null);     /* unlit, for lights and lenses */
  /* named paints: the colour is optional */
  K.polymer = (hex, o) => paint('matte', hex === undefined ? 0x25272e : hex, { rough: 0.52, metal: 0.02, wear: 0.25, grain: 1 }, o);
  K.rubber = (hex, o) => paint('matte', hex === undefined ? 0x1c1d22 : hex, { rough: 0.86, metal: 0, wear: 0.12, grain: 1 }, o);
  K.wood = (hex, o) => paint('matte', hex === undefined ? 0x66401f : hex, { rough: 0.44, metal: 0, wear: 0.3, grain: 2 }, o);
  K.brass = (hex, o) => paint('metal', hex === undefined ? 0xd9a441 : hex, { rough: 0.27, metal: 0.92, wear: 0.4, grain: 3 }, o);
  K.steel = (hex, o) => paint('metal', hex === undefined ? 0xaab0bc : hex, { rough: 0.24, metal: 0.92, wear: 0.4, grain: 3 }, o);   /* bare, polished */
  K.glass = (hex, o) => paint('metal', hex === undefined ? 0x16303c : hex, { rough: 0.05, metal: 0.45, wear: 0, grain: 0 }, o);   /* a lens: dark and mirror-like */
  K.C = {
    black: 0x14151f, dark: 0x2a2f4a, mid: 0x596390, light: 0x98a4c8, steel: 0x7c869e, gunmetal: 0x3a3f52, rubber: 0x191b2b,
    brass: 0xd9a441, copper: 0xc7703a, rust: 0xa5532e, tan: 0x9a8566, olive: 0x5c6646, white: 0xe8f0ff,
    cyan: 0x39e6ff, pale: 0x9fefff, orange: 0xffa62b, red: 0xff5a36, gold: 0xf0b429, hazard: 0xffc21a, pink: 0xff3d7f, green: 0x5dff8f
  };
  /* ---------- materials: one per kind; the surface of each paint travels in vertex attributes ----------
     aSurf = (roughness, metalness, grain, wear), aEdge = distance to each crease edge of the triangle, in wear widths */
  const VERT_DECL = 'attribute vec4 aSurf;\nattribute vec3 aEdge;\nvarying vec4 vSurf;\nvarying vec3 vEdge;\nvarying vec3 vObj;\n';
  const VERT_MAIN = '\nbool kitMesh = aSurf.x > 0.0;\nvSurf = kitMesh ? aSurf : vec4(0.45, 0.5, 0.0, 0.0);\nvEdge = kitMesh ? aEdge : vec3(1e4);\nvObj = position;\n';
  const FRAG_DECL = `varying vec4 vSurf;
varying vec3 vEdge;
varying vec3 vObj;
float kHash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float kNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(kHash(i), kHash(i + vec3(1,0,0)), f.x), mix(kHash(i + vec3(0,1,0)), kHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(kHash(i + vec3(0,0,1)), kHash(i + vec3(1,0,1)), f.x), mix(kHash(i + vec3(0,1,1)), kHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`;
  const FRAG_COLOR = `
float kRough = 0.0;
{
  float g = vSurf.z;
  if (g > 2.5) { float n = kNoise(vObj * 55.0) * 0.65 + kNoise(vObj * vec3(420.0, 420.0, 60.0)) * 0.35 - 0.5; diffuseColor.rgb *= 1.0 + n * 0.14; kRough = n * 0.16; }
  else if (g > 1.5) { float n = kNoise(vec3(vObj.x * 260.0, vObj.y * 260.0 + kNoise(vObj * 22.0) * 5.0, vObj.z * 14.0)); diffuseColor.rgb *= 0.66 + n * 0.68; kRough = (0.5 - n) * 0.2; }
  else if (g > 0.5) { float n = kNoise(vObj * 640.0) - 0.5; diffuseColor.rgb *= 1.0 + n * 0.16; kRough = n * 0.18; }
  float e = min(vEdge.x, min(vEdge.y, vEdge.z));
  float w = (1.0 - smoothstep(0.35, 1.0, e)) * vSurf.w * (0.25 + 0.75 * smoothstep(0.25, 0.7, kNoise(vObj * 130.0)));
  diffuseColor.rgb += (diffuseColor.rgb * 0.55 + vec3(0.13)) * w;
  kRough -= w * 0.1;
}
`;
  function patchShader(shader) {
    shader.vertexShader = VERT_DECL + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + VERT_MAIN);
    shader.fragmentShader = FRAG_DECL + shader.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>' + FRAG_COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * vSurf.x + kRough, 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vSurf.y;');
  }
  function cloneKit() { return dress(THREE.Material.prototype.clone.call(this)); }   /* clones keep the shader patch */
  function dress(m) { m.onBeforeCompile = patchShader; m.clone = cloneKit; return m; }
  /* without an environment map a metal has nothing to reflect, so metalness is turned down until one exists */
  const NO_ENV = 0.4;
  const MATS = {
    metal: dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: NO_ENV })),
    matte: dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: NO_ENV })),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true })
  };
  K.materials = MATS;

  /* ---------- environment: a tiny dusk studio, prefiltered ---------- */
  function envScene() {
    const scene = new THREE.Scene();
    const sky = new THREE.SphereGeometry(10, 32, 24), pos = sky.attributes.position, col = [];
    const stops = [[-1, 0.07, 0.055, 0.05], [-0.25, 0.14, 0.1, 0.09], [-0.03, 0.28, 0.22, 0.2], [0.06, 0.95, 0.72, 0.6], [0.3, 0.52, 0.5, 0.7], [0.65, 0.42, 0.5, 0.82], [1, 0.62, 0.72, 1.05]];
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 10;
      let j = 1; while (j < stops.length - 1 && stops[j][0] < y) j++;
      const a = stops[j - 1], b = stops[j], t = Math.max(0, Math.min(1, (y - a[0]) / (b[0] - a[0])));
      for (let c = 1; c < 4; c++) col.push(a[c] + (b[c] - a[c]) * t);
    }
    sky.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    scene.add(new THREE.Mesh(sky, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const card = (w, h, x, y, z, r, g, b) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      m.material.color.setRGB(r, g, b); m.position.set(x, y, z).setLength(8); m.lookAt(0, 0, 0); scene.add(m);
    };
    card(5, 4, -1.2, 2.2, 1.2, 5.0, 3.7, 2.5);       /* warm key */
    card(1.6, 7, 1.5, 0.35, -1, 0.9, 2.5, 3.6);      /* cool rim */
    card(12, 0.7, 0.3, 1, 0.15, 2.6, 2.5, 2.7);      /* a long strip overhead: the line of light along barrels and bevels */
    card(7, 2.2, 0.9, 0.3, 1.4, 1.15, 1.0, 1.1);     /* soft fill from behind the viewer */
    card(6, 1.2, -1.6, -0.05, -0.4, 1.5, 0.85, 0.55);/* low sun glow */
    return scene;
  }
  let envRenderer = null, envFailed = null;
  K.env = null;
  /* Make (once per renderer) the environment map and put it on every kit material. Safe to call with nothing. */
  K.useRenderer = function (renderer) {
    if (!renderer || renderer === envFailed || (K.env && renderer === envRenderer)) return K.env;
    let pm = null, scene = null;
    const auto = renderer.autoClear;
    try {
      pm = new THREE.PMREMGenerator(renderer); scene = envScene(); renderer.autoClear = true;
      K.env = pm.fromScene(scene, 0.015, 0.1, 50).texture; envRenderer = renderer;
      for (const kind of ['metal', 'matte']) {
        const m = MATS[kind]; m.envMap = K.env; m.metalness = 1; m.envMapIntensity = kind === 'metal' ? 1.35 : 0.45; m.needsUpdate = true;
      }
    } catch (err) {
      envFailed = renderer; console.warn('kit: no environment map (' + (err && err.message) + ')');
    } finally {
      renderer.autoClear = auto;
      if (pm) pm.dispose();
      if (scene) scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    }
    return K.env;
  };

  /* default segment counts by radius (an explicit seg is always honoured) */
  const segs = (r) => (r < 0.004 ? 14 : r < 0.012 ? 20 : r < 0.15 ? 24 : 30);

  const M4 = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), E = new THREE.Euler(), ONE = new THREE.Vector3(1, 1, 1);
  function at(x, y, z, rx, ry, rz) {
    E.set(rx || 0, ry || 0, rz || 0);
    return M4.compose(P.set(x || 0, y || 0, z || 0), Q.setFromEuler(E), ONE);
  }

  function Kit(node) { this.node = node; this.items = []; this.kids = []; this.ownMats = false; }
  const KP = Kit.prototype;
  KP.add = function (geo, paint, m) {            /* any THREE.BufferGeometry, already shaped; m places it */
    if (geo.index) { const g = geo.toNonIndexed(); geo.dispose(); geo = g; }
    if (m) geo.applyMatrix4(m);
    this.items.push({ geo, paint });
    return this;
  };
  /* a box, sized sx/sy/sz, centred at x/y/z, optionally rotated (radians) */
  KP.box = function (paint, sx, sy, sz, x, y, z, rx, ry, rz) { return this.add(new THREE.BoxGeometry(sx, sy, sz), paint, at(x, y, z, rx, ry, rz)); };
  /* a round tube lying along the barrel axis: rFront is the radius at the -Z end, rBack at the +Z end */
  KP.tube = function (paint, rFront, rBack, len, x, y, z, seg, rx, ry, rz) {
    const g = new THREE.CylinderGeometry(rFront, rBack, len, seg || segs(Math.max(rFront, rBack))); g.rotateX(-Math.PI / 2);
    return this.add(g, paint, at(x, y, z, rx, ry, rz));
  };
  KP.tubeY = function (paint, rTop, rBottom, len, x, y, z, seg, rx, ry, rz) { return this.add(new THREE.CylinderGeometry(rTop, rBottom, len, seg || segs(Math.max(rTop, rBottom))), paint, at(x, y, z, rx, ry, rz)); };
  KP.tubeX = function (paint, rRight, rLeft, len, x, y, z, seg, rx, ry, rz) {
    const g = new THREE.CylinderGeometry(rRight, rLeft, len, seg || segs(Math.max(rRight, rLeft))); g.rotateZ(-Math.PI / 2);
    return this.add(g, paint, at(x, y, z, rx, ry, rz));
  };
  /* a torus; axis 'z' wraps around the barrel, 'x' and 'y' wrap around those axes */
  KP.ring = function (paint, radius, thick, x, y, z, axis, seg) {
    const g = new THREE.TorusGeometry(radius, thick, 8, seg || segs(radius));
    if (axis === 'x') g.rotateY(Math.PI / 2); else if (axis === 'y') g.rotateX(Math.PI / 2);
    return this.add(g, paint, at(x, y, z));
  };
  /* a cone whose tip points forward (-Z) */
  KP.cone = function (paint, r, len, x, y, z, seg, rx, ry, rz) {
    const g = new THREE.ConeGeometry(r, len, seg || segs(r)); g.rotateX(-Math.PI / 2);
    return this.add(g, paint, at(x, y, z, rx, ry, rz));
  };
  KP.ball = function (paint, r, x, y, z, sx, sy, sz) {
    const g = new THREE.SphereGeometry(r, r < 0.006 ? 12 : r < 0.03 ? 16 : 22, r < 0.006 ? 9 : r < 0.03 ? 12 : 16);
    if (sx) g.scale(sx, sy || 1, sz || 1);
    return this.add(g, paint, at(x, y, z));
  };
  /* a side profile, pts = [[forward, up], ...] going around the outline once, extruded across `width` (centred on x) */
  KP.slab = function (paint, pts, width, x, y, z, bevel, rx, ry, rz) {
    const s = new THREE.Shape(), b = Math.min(bevel || 0, width * 0.45);
    pts.forEach((q, i) => (i ? s.lineTo(q[0], q[1]) : s.moveTo(q[0], q[1])));
    const depth = Math.max(0.0005, width - 2 * b);
    const g = new THREE.ExtrudeGeometry(s, { depth, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 6 });
    g.translate(0, 0, -depth / 2); g.rotateY(Math.PI / 2);
    return this.add(g, paint, at(x, y, z, rx, ry, rz));
  };
  /* a top-down outline, pts = [[right, forward], ...], given a thickness (centred on y) */
  KP.plate = function (paint, pts, thick, x, y, z, bevel, rx, ry, rz) {
    const s = new THREE.Shape(), b = Math.min(bevel || 0, thick * 0.45);
    pts.forEach((q, i) => (i ? s.lineTo(q[0], q[1]) : s.moveTo(q[0], q[1])));
    const depth = Math.max(0.0005, thick - 2 * b);
    const g = new THREE.ExtrudeGeometry(s, { depth, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 6 });
    g.translate(0, 0, -depth / 2); g.rotateX(-Math.PI / 2);
    return this.add(g, paint, at(x, y, z, rx, ry, rz));
  };
  /* a profile spun around the barrel axis, pts = [[radius, forward], ...] from back to front */
  KP.lathe = function (paint, pts, x, y, z, seg, rx, ry, rz) {
    const g = new THREE.LatheGeometry(pts.map((q) => new THREE.Vector2(Math.max(0.0001, q[0]), q[1])), seg || Math.max(20, segs(pts.reduce((m, q) => Math.max(m, q[0]), 0))));
    g.rotateX(-Math.PI / 2);
    return this.add(g, paint, at(x, y, z, rx, ry, rz));
  };
  /* ---------- KIT v2 primitives ---------- */
  /* a box with rounded edges: size sx/sy/sz, edge radius `bevel`, centred at x/y/z. seg = steps round each edge (default 2; 1 is cheaper) */
  KP.rbox = function (paint, sx, sy, sz, bevel, x, y, z, rx, ry, rz, seg) {
    const r = Math.max(0, Math.min(bevel === undefined ? Math.min(sx, sy, sz) * 0.2 : bevel, Math.min(sx, sy, sz) * 0.49));
    if (!r) return this.box(paint, sx, sy, sz, x, y, z, rx, ry, rz);
    const n = seg || 2, N = 2 * n + 1, g = new THREE.BoxGeometry(sx, sy, sz, N, N, N), p = g.attributes.position;
    const h = [sx / 2, sy / 2, sz / 2], v = [0, 0, 0], d = [0, 0, 0];
    for (let i = 0; i < p.count; i++) {
      v[0] = p.getX(i); v[1] = p.getY(i); v[2] = p.getZ(i);
      for (let a = 0; a < 3; a++) {
        const k = Math.round((v[a] / (2 * h[a]) + 0.5) * N), side = k <= n ? -1 : 1, t = (side < 0 ? n - k : k - n - 1) / n;
        d[a] = side * Math.tan(t * Math.PI / 4); v[a] = side * (h[a] - r);
      }
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      p.setXYZ(i, v[0] + r * d[0] / l, v[1] + r * d[1] / l, v[2] + r * d[2] / l);
    }
    g.computeVertexNormals();
    return this.add(g, paint, at(x, y, z, rx, ry, rz));
  };
  /* a round profile swept along points [[x, y, z], ...] (kit space): cables, trigger guards, rails, sling loops.
     opts: { seg: sides, smooth: false for straight segments, closed: true for a loop, caps: false } */
  KP.sweep = function (paint, pts, r, opts) {
    const o = opts || {}, v = pts.map((q) => new THREE.Vector3(q[0], q[1], q[2])), sides = o.seg || (r < 0.004 ? 8 : 12);
    if (v.length < 2) return this;
    let curve;
    if (o.smooth === false) {
      curve = new THREE.CurvePath();
      for (let i = 1; i < v.length; i++) curve.add(new THREE.LineCurve3(v[i - 1], v[i]));
      if (o.closed) curve.add(new THREE.LineCurve3(v[v.length - 1], v[0]));
      for (let i = 1; i < v.length - (o.closed ? 0 : 1); i++) this.ball(paint, r, v[i].x, v[i].y, v[i].z);
      for (const c of curve.curves) this.add(new THREE.TubeGeometry(c, 1, r, sides, false), paint);
    } else {
      curve = new THREE.CatmullRomCurve3(v, !!o.closed, 'centripetal');
      this.add(new THREE.TubeGeometry(curve, Math.max(8, (v.length - (o.closed ? 0 : 1)) * 8), r, sides, !!o.closed), paint);
    }
    if (!o.closed && o.caps !== false) {
      for (const end of [[v[0], v[1], v[0]], [v[v.length - 1], v[v.length - 2], v[v.length - 1]]]) {
        const out = end[0].clone().sub(end[1]).normalize();
        if (o.smooth !== false) out.copy(curve.getTangent(end[2] === v[0] ? 0 : 1)).multiplyScalar(end[2] === v[0] ? -1 : 1);
        const g = new THREE.CircleGeometry(r, sides);
        g.applyMatrix4(M4.makeRotationFromQuaternion(Q.setFromUnitVectors(P.set(0, 0, 1), out))); g.translate(end[2].x, end[2].y, end[2].z);
        this.add(g, paint);
      }
    }
    return this;
  };
  /* a torus or part of one, in the XY plane (around the barrel) before rotation; arc in radians */
  KP.torus = function (paint, radius, thick, x, y, z, rx, ry, rz, arc, seg) {
    return this.add(new THREE.TorusGeometry(radius, thick, 10, seg || Math.max(16, segs(radius)), arc || Math.PI * 2), paint, at(x, y, z, rx, ry, rz));
  };
  /* a row of n serrations or ribs: each sx/sy/sz, stepping dx/dy/dz, the row centred on x/y/z */
  KP.ribs = function (paint, n, sx, sy, sz, x, y, z, dx, dy, dz, rx, ry, rz) {
    for (let i = 0; i < n; i++) {
      const t = i - (n - 1) / 2;
      this.rbox(paint, sx, sy, sz, Math.min(sx, sy, sz) * 0.3, (x || 0) + (dx || 0) * t, (y || 0) + (dy || 0) * t, (z || 0) + (dz || 0) * t, rx, ry, rz, 1);
    }
    return this;
  };
  /* a screw head of radius r sitting on a surface at x/y/z; axis = the way it faces: 'x' '-x' 'y' '-y' 'z' '-z' */
  KP.bolt = function (paint, r, x, y, z, axis) {
    const a = axis || 'x', h = r * 0.5, turn = (g) => {
      if (a === 'x') g.rotateZ(-Math.PI / 2); else if (a === '-x') g.rotateZ(Math.PI / 2); else if (a === '-y') g.rotateX(Math.PI);
      else if (a === 'z') g.rotateX(Math.PI / 2); else if (a === '-z') g.rotateX(-Math.PI / 2);
      return g;
    };
    const head = new THREE.LatheGeometry([[r, 0], [r, h * 0.55], [r * 0.72, h], [0.0001, h]].map((q) => new THREE.Vector2(q[0], q[1])), 16);
    this.add(turn(head), paint, at(x, y, z));
    const socket = new THREE.CylinderGeometry(r * 0.45, r * 0.45, h * 0.2, 6); socket.translate(0, h * 0.98, 0);
    return this.add(turn(socket), HOLE, at(x, y, z));
  };
  /* K.hole(): the near-black paint of an inside, for a round bore: k.tube(K.hole(), r, r, 0.002, x, y, z) */
  K.hole = () => HOLE;
  /* a pocket, port or vent that reads as a hole: a near-black insert sx/sy/sz whose thinnest side is its depth (let it sit about
     0.5 mm proud of the surface). rim: a paint for a raised lip around it (or null for none) */
  KP.cut = function (rim, sx, sy, sz, x, y, z, rx, ry, rz) {
    this.add(new THREE.BoxGeometry(sx, sy, sz), HOLE, at(x, y, z, rx, ry, rz));
    if (!rim) return this;
    const s = [sx, sy, sz], d = s.indexOf(Math.min(sx, sy, sz)), u = (d + 1) % 3, v = (d + 2) % 3;
    const w = Math.min(s[u], s[v]) * 0.14, place = new THREE.Matrix4().copy(at(x, y, z, rx, ry, rz));
    for (const [along, across] of [[u, v], [v, u]]) {
      for (const side of [-1, 1]) {
        const size = [0, 0, 0], off = [0, 0, 0];
        size[d] = s[d] * 1.35; size[along] = s[along] + w * 2; size[across] = w; off[across] = side * (s[across] + w) / 2;
        const g = new THREE.BoxGeometry(size[0], size[1], size[2]); g.translate(off[0], off[1], off[2]);
        this.add(g, rim, place);
      }
    }
    return this;
  };
  /* a moving piece: returns a child kit whose geometry is local to the pivot x/y/z */
  KP.part = function (name, x, y, z) {
    const n = new THREE.Group(); n.name = name; n.position.set(x || 0, y || 0, z || 0);
    this.node.add(n);
    const k = new Kit(n); k.ownMats = this.ownMats; this.kids.push(k);
    return k;
  };
  /* give this piece (and its children made later) its own materials, so it can be tinted or flashed on its own */
  KP.own = function () { this.ownMats = true; return this; };

  const HOLE = { kind: 'matte', color: new THREE.Color(0x05050a), rough: 0.95, metal: 0, wear: 0, grain: 0 };

  /* Smooth shading with crisp creases, and the distance to every sharp convex edge for the wear.
     Vertices are welded by position; a corner averages the faces that meet there within 40 degrees of its own (50 where the
     source geometry was already smooth, so low-segment tubes stay round). */
  const COS_CREASE = Math.cos(40 * Math.PI / 180), COS_SOFT = Math.cos(50 * Math.PI / 180);
  function shade(geo, edge) {
    const p = geo.attributes.position.array, count = geo.attributes.position.count;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const src = geo.attributes.normal.array, out = new Float32Array(count * 3);
    const tris = Math.floor(count / 3), fn = new Float32Array(tris * 3), ang = new Float32Array(count), ok = new Uint8Array(tris);
    const vid = new Int32Array(count), ids = new Map(), faces = [];
    let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < count; i++) {
      const o = i * 3, key = Math.round(p[o] * 5e4) + ',' + Math.round(p[o + 1] * 5e4) + ',' + Math.round(p[o + 2] * 5e4);
      let id = ids.get(key);
      if (id === undefined) { id = faces.length; ids.set(key, id); faces.push([]); }
      vid[i] = id;
      for (let c = 0; c < 3; c++) { if (p[o + c] < lo[c]) lo[c] = p[o + c]; if (p[o + c] > hi[c]) hi[c] = p[o + c]; }
    }
    for (let t = 0; t < tris; t++) {
      const a = t * 9, ux = p[a + 3] - p[a], uy = p[a + 4] - p[a + 1], uz = p[a + 5] - p[a + 2], vx = p[a + 6] - p[a], vy = p[a + 7] - p[a + 1], vz = p[a + 8] - p[a + 2];
      let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const l = Math.hypot(x, y, z);
      if (l < 1e-11) continue;
      if (x * (src[a] + src[a + 3] + src[a + 6]) + y * (src[a + 1] + src[a + 4] + src[a + 7]) + z * (src[a + 2] + src[a + 5] + src[a + 8]) < 0) { x = -x; y = -y; z = -z; }
      fn[t * 3] = x / l; fn[t * 3 + 1] = y / l; fn[t * 3 + 2] = z / l; ok[t] = 1;
      for (let k = 0; k < 3; k++) {
        const o = a + k * 3, q = a + ((k + 1) % 3) * 3, r = a + ((k + 2) % 3) * 3;
        const ex = p[q] - p[o], ey = p[q + 1] - p[o + 1], ez = p[q + 2] - p[o + 2], gx = p[r] - p[o], gy = p[r + 1] - p[o + 1], gz = p[r + 2] - p[o + 2];
        const d = Math.hypot(ex, ey, ez) * Math.hypot(gx, gy, gz);
        ang[t * 3 + k] = d > 0 ? Math.acos(Math.max(-1, Math.min(1, (ex * gx + ey * gy + ez * gz) / d))) : 0;
        faces[vid[t * 3 + k]].push(t * 3 + k);
      }
    }
    for (let i = 0; i < count; i++) {
      const o = i * 3, t = (i / 3) | 0;
      let x = 0, y = 0, z = 0;
      if (ok[t]) {
        for (const j of faces[vid[i]]) {
          const u = (j / 3) | 0, dot = fn[t * 3] * fn[u * 3] + fn[t * 3 + 1] * fn[u * 3 + 1] + fn[t * 3 + 2] * fn[u * 3 + 2];
          const soft = dot > COS_SOFT && src[o] * src[j * 3] + src[o + 1] * src[j * 3 + 1] + src[o + 2] * src[j * 3 + 2] > 0.999;
          if (dot > COS_CREASE || soft) { x += fn[u * 3] * ang[j]; y += fn[u * 3 + 1] * ang[j]; z += fn[u * 3 + 2] * ang[j]; }
        }
      }
      const l = Math.hypot(x, y, z);
      if (l > 1e-9) { out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l; } else { out[o] = src[o]; out[o + 1] = src[o + 1]; out[o + 2] = src[o + 2]; }
    }
    edge.fill(1e4);
    if (edge.length) {
      /* wear width follows the size of the piece: about 1.5 mm on gun parts, a few mm on robot plates */
      const dims = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]].sort((m, n) => m - n);
      const width = Math.max(0.0007, Math.min(0.006, dims[1] * 0.05));
      const edges = new Map();
      for (let t = 0; t < tris; t++) {
        if (!ok[t]) continue;
        for (let k = 0; k < 3; k++) {          /* edge k lies opposite corner k */
          const m = vid[t * 3 + (k + 1) % 3], n = vid[t * 3 + (k + 2) % 3], key = m < n ? m * 1e6 + n : n * 1e6 + m;
          let list = edges.get(key); if (!list) edges.set(key, list = []);
          list.push(t * 3 + k);
        }
      }
      for (const list of edges.values()) {
        if (list.length < 2) continue;
        for (const i of list) {
          const t = (i / 3) | 0, k = i % 3, a = t * 9, m = a + ((k + 1) % 3) * 3, n = a + ((k + 2) % 3) * 3;
          let sharp = false;
          for (const j of list) {
            const u = (j / 3) | 0; if (u === t) continue;
            const dot = fn[t * 3] * fn[u * 3] + fn[t * 3 + 1] * fn[u * 3 + 1] + fn[t * 3 + 2] * fn[u * 3 + 2];
            const q = j * 3, side = fn[t * 3] * (p[q] - p[m]) + fn[t * 3 + 1] * (p[q + 1] - p[m + 1]) + fn[t * 3 + 2] * (p[q + 2] - p[m + 2]);
            if (dot < COS_CREASE && side < 0) sharp = true;       /* sharp and convex */
          }
          if (!sharp) continue;
          const ex = p[n] - p[m], ey = p[n + 1] - p[m + 1], ez = p[n + 2] - p[m + 2], c = a + k * 3, cx = p[c] - p[m], cy = p[c + 1] - p[m + 1], cz = p[c + 2] - p[m + 2];
          const h = Math.hypot(cy * ez - cz * ey, cz * ex - cx * ez, cx * ey - cy * ex) / (Math.hypot(ex, ey, ez) || 1);
          for (let v = 0; v < 3; v++) edge[(t * 3 + v) * 3 + k] = v === k ? h / width : 0;
        }
      }
    }
    return out;
  }

  function bake(kit) {
    for (const kind of ['metal', 'matte', 'glow']) {
      const list = kit.items.filter((it) => it.paint.kind === kind);
      if (!list.length) continue;
      let n = 0;
      for (const it of list) n += it.geo.attributes.position.count;
      const lit = kind !== 'glow';
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
      const surf = lit ? new Float32Array(n * 4) : null, edges = lit ? new Float32Array(n * 3) : null;
      let o = 0;
      for (const it of list) {
        const count = it.geo.attributes.position.count, cnt = count * 3, c = it.paint.color, pt = it.paint;
        const edge = lit ? edges.subarray(o, o + cnt) : new Float32Array(0);
        const gn = shade(it.geo, edge);
        pos.set(it.geo.attributes.position.array.subarray(0, cnt), o); nor.set(gn, o);
        /* metals get a small lift so that near-black steel still shows its reflections */
        const lift = kind === 'metal' ? 0.05 : 0;
        for (let i = 0; i < cnt; i += 3) { col[o + i] = c.r + (1 - c.r) * lift; col[o + i + 1] = c.g + (1 - c.g) * lift; col[o + i + 2] = c.b + (1 - c.b) * lift; }
        if (lit) {
          const d = kind === 'metal' ? METAL : MATTE, v = (k) => (pt[k] === undefined ? d[k] : pt[k]);
          for (let i = 0, s = (o / 3) * 4; i < count; i++, s += 4) { surf[s] = Math.max(0.01, v('rough')); surf[s + 1] = v('metal'); surf[s + 2] = v('grain'); surf[s + 3] = v('wear'); }
        }
        o += cnt; it.geo.dispose();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      if (lit) { geo.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4)); geo.setAttribute('aEdge', new THREE.BufferAttribute(edges, 3)); }
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, MATS[kind]);
      mesh.name = 'baked:' + kind; mesh.userData.kind = kind; mesh.userData.own = kit.ownMats;
      kit.node.add(mesh);
    }
    kit.items = [];
    for (const k of kit.kids) bake(k);
  }

  /* ---------- registry ---------- */
  K.register = function (id, build) { K.defs[id] = build; delete K.protos[id]; };
  const toNode = (v) => (v && v.isObject3D ? v : v && v.node && v.node.isObject3D ? v.node : null);
  K.has = (id) => !!K.defs[id];

  function instantiate(proto) {
    const group = proto.group.clone(true), model = { id: proto.id, group, spec: proto.spec, anchors: proto.spec.anchors || {}, parts: {}, lights: {}, mats: [] };
    group.traverse((o) => {
      if (o.isMesh && (o.userData.own || o.userData.light)) { o.material = o.material.clone(); model.mats.push(o.material); }
    });
    for (const name in proto.parts) {
      const src = proto.parts[name], node = group.getObjectByName(src.nodeName);
      model.parts[name] = { node, base: src.base, baseRot: src.baseRot, move: src.move, rot: src.rot, v: 0 };
    }
    for (const name in proto.lights) {
      const node = group.getObjectByName(proto.lights[name]), list = [];
      if (node) node.traverse((o) => { if (o.isMesh && o.userData.kind === 'glow') list.push(o.material); });
      model.lights[name] = list;
    }
    return model;
  }

  /* Build (once) and return a fresh copy of a registered model, or null when nothing is registered under that id. */
  K.build = function (id) {
    if (!K.env && SS.world && SS.world.renderer) K.useRenderer(SS.world.renderer);
    let proto = K.protos[id];
    if (!proto) {
      const fn = K.defs[id];
      if (!fn) return null;
      const group = new THREE.Group(), kit = new Kit(group);
      const spec = fn(kit, K) || {};
      proto = { id, group, spec, parts: {}, lights: {} };
      for (const name in (spec.parts || {})) {
        const s = spec.parts[name], node = toNode(s.node) || toNode(s.kit) || toNode(s);
        if (!node) continue;
        proto.parts[name] = { nodeName: node.name, base: node.position.clone(), baseRot: node.rotation.clone(), move: s.move || [0, 0, 0], rot: s.rot || [0, 0, 0] };
      }
      for (const name in (spec.lights || {})) {
        const s = spec.lights[name], node = toNode(s.node) || toNode(s.kit) || toNode(s);
        if (!node) continue;
        proto.lights[name] = node.name;
        node.userData.lightRoot = true;
      }
      bake(kit);
      group.traverse((o) => { if (o.userData.lightRoot) o.traverse((m) => { if (m.isMesh && m.userData.kind === 'glow') m.userData.light = true; }); });
      K.protos[id] = proto;
    }
    return instantiate(proto);
  };

  /* Move a part: v = 0 is its rest pose, v = 1 its full travel (values outside 0..1 extrapolate). */
  K.pose = function (model, name, v) {
    const pt = model && model.parts[name];
    if (!pt || !pt.node) return;
    pt.v = v;
    pt.node.position.set(pt.base.x + pt.move[0] * v, pt.base.y + pt.move[1] * v, pt.base.z + pt.move[2] * v);
    pt.node.rotation.set(pt.baseRot.x + pt.rot[0] * v, pt.baseRot.y + pt.rot[1] * v, pt.baseRot.z + pt.rot[2] * v);
  };
  /* Brightness of a named light, 0..1. */
  K.light = function (model, name, k) {
    const list = model && model.lights[name];
    if (list) for (const m of list) m.color.setScalar(k);
  };
  /* White-hot flash on a model built with kit.own(): k from 0 (none) to 1. */
  K.flash = function (model, k) {
    for (const m of model.mats) if (m.emissive) m.emissive.setScalar(k);
  };
  /* A named anchor of the model as a world-space point (the model must be in a scene and its matrices current). */
  K.anchor = function (model, name, out) {
    const a = model.anchors[name] || [0, 0, 0];
    return out.set(a[0], a[1], a[2]).applyMatrix4(model.group.matrixWorld);
  };

  /* Stand-in gun used until the real model for an id is delivered: right proportions, standard parts and anchors. */
  K.placeholderGun = function (k, o) {
    const C = K.C, L = o.len, r = o.r || 0.014, dark = K.metal(C.gunmetal), mid = K.metal(C.mid), grip = K.matte(C.rubber);
    k.box(dark, 0.03, 0.045, L * 0.55, 0, 0.02, -L * 0.2);
    k.tube(mid, r, r, L * 0.5, 0, 0.03, -L * 0.7);
    k.box(grip, 0.028, 0.1, 0.045, 0, -0.05, 0.01, 0.25);
    const slide = k.part(o.action || 'slide', 0, 0.05, -L * 0.2); slide.box(mid, 0.032, 0.02, L * 0.5, 0, 0, 0);
    const mag = k.part('mag', 0, -0.06, -0.05); mag.box(dark, 0.022, 0.09, 0.035, 0, 0, 0);
    const tip = k.part('tip', 0, 0.03, -L * 0.96); tip.tube(K.glow(o.color || C.cyan), r * 0.8, r * 0.8, 0.01, 0, 0, 0);
    const parts = { mag: { kit: mag, move: [0, -0.18, 0.02] } };
    parts[o.action || 'slide'] = { kit: slide, move: [0, 0, L * 0.18] };
    return { anchors: { muzzle: [0, 0.03, -L], port: [0.02, 0.05, -L * 0.15], sight: [0, 0.075, 0.02], gripR: [0, -0.04, 0.01], gripL: [0, -0.02, -L * 0.45], magwell: [0, -0.02, -0.05] }, parts, lights: { tip } };
  };
})();
