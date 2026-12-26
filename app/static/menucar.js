// Главное меню: медленно вращающаяся 3D-модель BMW M5 E34 (ночная тема).
window.MenuCar = (() => {
let car = null, loading = null, wanted = false;

function loadThree() {
  if (window.THREE) return Promise.resolve();
  if (!loading) loading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = Assets.url("vendor/three.min.js"); s.onload = resolve; s.onerror = () => { loading = null; reject(new Error("3D не загрузился")); };
    document.head.appendChild(s);
  });
  return loading;
}

function buildCar(T, stage, cv, opts = {}) {
  let fixedOn = false;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ---------- покрывало: шейдеры и геометрия (как чехол в музее) ----------
  const CLOTH_VS = `
    attribute float aHem;
    uniform float uLift, uTime;
    varying vec3 vPos; varying vec3 vNrm; varying float vHem;
    void main() {
      vec3 p = position;
      if (uLift > 0.0) {
        float k = uLift * uLift;
        p.y += k * (2.4 + aHem * 1.1) + sin(p.x * 2.0 + uTime * 9.0) * .12 * uLift;
        p.xz *= 1.0 - .5 * k;
        p.x -= k * 1.6;
      }
      vec4 wp = modelMatrix * vec4(p, 1.0);
      vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal); vHem = aHem;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const CLOTH_FS = `
    uniform float uMode, uFade; uniform vec3 uLight, uCam, uColor, uSheen;
    varying vec3 vPos; varying vec3 vNrm; varying float vHem;
    void main() {
      vec3 n = normalize(vNrm); if (!gl_FrontFacing) n = -n;
      if (uMode > 0.5) { if (uFade < .6) discard; gl_FragColor = vec4(0.5, 1.0, 0.5, 120.0 / 255.0); return; }
      vec3 V = normalize(uCam - vPos), H = normalize(uLight + V);
      float dif = max(dot(n, uLight), 0.0) * .8 + .2, nv = clamp(dot(n, V), 0.0, 1.0);
      vec3 col = uColor * (.16 + dif * 1.05) + uSheen * (pow(1.0 - nv, 3.0) * .38 + pow(max(dot(n, H), 0.0), 36.0) * .42);
      float hem = smoothstep(.935, .945, vHem) * (1.0 - smoothstep(.965, .975, vHem));
      col = mix(col, vec3(.75, .58, .26) * (.3 + dif * 1.1) + pow(max(dot(n, H), 0.0), 40.0) * .6, hem);
      gl_FragColor = vec4(col, uFade);
    }`;
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v)), lerpN = (a, b, k) => a + (b - a) * k;
  // карта высот машины сверху, сглаженная, как ляжет ткань
  function heightField(d) {
    const NX = 56, NZ = 28, p = d.pos, lo = d.head.lo, hi = d.head.hi;
    const L = hi[0] - lo[0], W = hi[2] - lo[2], g = new Float32Array(NX * NZ).fill(-1);
    for (let i = 0; i < p.length; i += 3) {
      const x = Math.min(NX - 1, Math.floor((p[i] - lo[0]) / L * NX)), z = Math.min(NZ - 1, Math.floor((p[i + 2] - lo[2]) / W * NZ));
      const k = z * NX + x; if (p[i + 1] > g[k]) g[k] = p[i + 1];
    }
    const base = g.slice();
    for (let it = 0; it < 5; it++) {
      const o = g.slice();
      for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) {
        let mx = -1, sum = 0, n = 0;
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, zz = z + dz; if (xx < 0 || zz < 0 || xx >= NX || zz >= NZ) continue;
          const v = o[zz * NX + xx]; if (v >= 0) { sum += v; n++; mx = Math.max(mx, v); }
        }
        g[z * NX + x] = n ? Math.max(base[z * NX + x], it < 2 ? mx * .985 : sum / n) : -1;
      }
    }
    return {L, W, cx: (lo[0] + hi[0]) / 2, cz: (lo[2] + hi[2]) / 2, f: (u, w) => {
      const x = clampN((u * .5 + .5) * (NX - 1), 0, NX - 1), z = clampN((w * .5 + .5) * (NZ - 1), 0, NZ - 1);
      const x0 = Math.floor(x), z0 = Math.floor(z), x1 = Math.min(NX - 1, x0 + 1), z1 = Math.min(NZ - 1, z0 + 1), fx = x - x0, fz = z - z0;
      const v = k => Math.max(0, g[k]);
      return lerpN(lerpN(v(z0 * NX + x0), v(z0 * NX + x1), fx), lerpN(v(z1 * NX + x0), v(z1 * NX + x1), fx), fz);
    }};
  }
  function clothGeometry(T, d) {
    const hf = heightField(d), L = hf.L, W = hf.W, ns = 120, nt = 46, tEdge = 30, spe = 5;
    const bh = (x, z) => hf.f(clampN(x / (L / 2), -1, 1), clampN(z / (W / 2), -1, 1)) + .05;
    const pos = [], hem = [], idx = [];
    for (let j = 0; j <= nt; j++) {
      const t = j / tEdge;
      for (let i = 0; i <= ns; i++) {
        const a = i / ns * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const k = Math.pow(Math.pow(Math.abs(ca), spe) + Math.pow(Math.abs(sa), spe), -1 / spe);
        const ex = ca * k, ez = sa * k;
        let x, y, z, h;
        if (t <= 1) {
          const tt = Math.sin(t * Math.PI / 2);
          x = ex * tt * (L / 2 + .06); z = ez * tt * (W / 2 + .06);
          y = bh(x, z) + .03; h = t * .8;
        } else {
          const q = (t - 1) / ((nt - tEdge) / tEdge);
          const yEdge = bh(ex * (L / 2 + .06) * .999, ez * (W / 2 + .06) * .999) * .55 + .2;
          const fold = Math.sin(a * 19 + Math.sin(a * 5) * 1.6) * .05 * Math.pow(q, 1.3) + Math.sin(a * 43) * .012 * q;
          const flare = 1 + .075 * Math.pow(q, 1.6) + fold;
          x = ex * (L / 2 + .06) * flare; z = ez * (W / 2 + .06) * flare;
          y = Math.max(.012, yEdge * (1 - Math.pow(q, 1.25))); h = .8 + q * .2;
        }
        pos.push(x + hf.cx, y, z + hf.cz); hem.push(h);
      }
    }
    for (let j = 0; j < nt; j++) for (let i = 0; i < ns; i++) { const a = j * (ns + 1) + i, b = a + ns + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setAttribute("aHem", new T.Float32BufferAttribute(hem, 1));
    g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
    return g;
  }

  // ---------- шейдеры: id детали и цвет из текстур лежат в вершинах модели ----------
  const VS = CarModel.VS;
  const FS = `
    uniform float uMode, uFlashId, uFlashT;
    uniform vec3 uLight, uCam;
    uniform vec4 uTint[14];
    uniform vec3 uBody; uniform float uBodyOn, uSnow;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId;
    void main() {
      vec3 n = normalize(vNrm);
      bool inside = !gl_FrontFacing;
      if (inside) n = -n;
      float id = floor(vId + 0.5); bool vinyl = id > 127.5 && !inside; if (id > 127.5) id -= 128.0;   // интерполяция varying даёт 19.9999 вместо 20 — округляем; 128 + n — наклейка на панели n
      if (inside && id != 40.0) id = 31.0;
      if (uMode > 0.5) { gl_FragColor = vec4(n * 0.5 + 0.5, id / 255.0); return; }
      float v = floor(id / 64.0 + 0.001), b = id - v * 64.0;
      bool paint = v < 0.5 && (b < 13.5 || b == 27.0 || b == 32.0 || b == 34.0 || b == 36.0);
      vec3 c0 = vCol * 0.3, c1 = vCol * 1.05;
      if (paint) {
        c0 = vec3(0.025, 0.028, 0.04); c1 = vec3(0.17, 0.18, 0.23);
        if (uBodyOn > 0.5) { c0 = uBody * 0.42; c1 = min(uBody * 1.12 + 0.04, vec3(1.0)); }
        if (b == 27.0 || b == 34.0 || b == 36.0) { c0 *= 0.85; c1 *= 0.85; }
      }
      else if (b == 20.0) { c0 = vec3(0.01, 0.012, 0.02); c1 = vec3(0.08, 0.09, 0.13); }
      else if (b == 21.0 || b == 22.0) { c0 = vCol * 0.5 + vec3(0.3, 0.25, 0.17); c1 = vCol * 0.6 + vec3(0.62, 0.53, 0.38); }
      else if (b == 25.0 || b == 35.0) { c0 = vCol * 0.45; c1 = vCol * 1.25; }
      else if (b == 31.0) { c0 = vec3(0.0); c1 = vec3(0.02); }
      if (vinyl) { c0 = vCol * 0.42; c1 = min(vCol * 1.12 + 0.04, vec3(1.0)); }
      vec3 V = normalize(uCam - vPos);
      float sh = clamp(0.2 + 0.8 * max(dot(n, uLight), 0.0), 0.0, 1.0);
      vec3 col = mix(c0, c1, sh);
      col += pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0) * vec3(0.16, 0.18, 0.22);
      if (paint || b == 20.0) col += pow(max(dot(reflect(-V, n), uLight), 0.0), 40.0) * 0.6;
      if (b == 20.0) col += 0.07 * smoothstep(0.2, 0.9, n.y);
      vec4 t = vec4(0.0);
      for (int i = 1; i < 14; i++) { if (abs(float(i) - b) < 0.5) t = uTint[i]; }
      col = mix(col, t.rgb * (0.62 + 0.45 * sh), t.a);
      if (abs(b - uFlashId) < 0.5) col = mix(col, vec3(1.0), 0.5 * uFlashT);
      if (uSnow > 0.0 && !inside && b != 21.0 && b != 22.0) {   // снег на крыше, капоте и багажнике
        float ns = sin(vPos.x * 5.1 + 1.3) * sin(vPos.z * 6.3 + vPos.x * 2.1) + .55 * sin(vPos.x * 13.7 + vPos.z * 9.1) * sin(vPos.z * 15.3 - vPos.x * 4.7);
        float sn = uSnow * smoothstep(.80, .93, n.y + ns * .035) * smoothstep(.55, .72, vPos.y + ns * .05) * (b == 20.0 ? 0.0 : 1.0);
        col = mix(col, vec3(.80, .87, 1.0) * (.42 + .68 * sh), sn * .93);
      }
      gl_FragColor = vec4(col, 1.0);
    }`;

  const shared = {
    uMode: {value: 0}, uLight: {value: new T.Vector3()}, uCam: {value: new T.Vector3()},
    uTint: {value: Array.from({length: 14}, () => new T.Vector4(0, 0, 0, 0))}, uFlashId: {value: -1}, uFlashT: {value: 0}, uPx: {value: 1},
    uBody: {value: new T.Vector3(.7, .7, .72)}, uBodyOn: {value: 0}, uSnow: {value: 0}
  };
  const setColor = hex => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) { shared.uBodyOn.value = 0; return; }
    const n = parseInt(m[1], 16), lin = v => Math.pow(v / 255, 1.25);
    shared.uBody.value.set(lin(n >> 16 & 255), lin(n >> 8 & 255), lin(n & 255)); shared.uBodyOn.value = 1;
  };
  if (opts.color) setColor(opts.color);

  const scene = new T.Scene(), car = new T.Group(); scene.add(car);
  let shadowMesh = null;
  let D = opts.data || CarModel.data, wantD = null;
  const carMesh = new T.Mesh(CarModel.geometryOf(T, D), new T.ShaderMaterial({uniforms: shared, vertexShader: VS, fragmentShader: FS, side: T.DoubleSide}));
  car.add(carMesh);

  // ---------- номерной знак: у легенды свой, у личной тачки — номер игрока ----------
  const PLATE_VS = `varying vec2 vUv; varying vec3 vN;
    void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const PLATE_FS = `uniform float uMode; uniform sampler2D map; uniform vec3 uLight; varying vec2 vUv; varying vec3 vN;
    void main() {
      vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
      if (uMode > 0.5) { gl_FragColor = vec4(n * 0.5 + 0.5, 101.0 / 255.0); return; }
      gl_FragColor = vec4(texture2D(map, vUv).rgb * (.62 + .3 * max(dot(n, uLight), 0.0)), 1.0);
    }`;
  const plates = new T.Group(); car.add(plates);
  let plateTxt = opts.plate || null;
  function setPlate(txt) {
    plateTxt = txt || null;
    while (plates.children.length) {
      const o = plates.children.pop();
      o.geometry.dispose(); o.material.uniforms.map.value.dispose(); o.material.dispose();
    }
    const cv = plateTxt && CarModel.plateCanvas(plateTxt);
    if (!cv) return;
    CarModel.platesOf(D).forEach(sp => {
      const tex = new T.CanvasTexture(cv); tex.anisotropy = 4;
      const m = new T.Mesh(new T.PlaneGeometry(CarModel.PLATE[0], CarModel.PLATE[1]),
                           new T.ShaderMaterial({uniforms: {uMode: shared.uMode, uLight: shared.uLight, map: {value: tex}}, vertexShader: PLATE_VS, fragmentShader: PLATE_FS, side: T.DoubleSide}));
      m.position.set(sp[0], sp[1], sp[2]); m.rotation.y = sp[3] > 0 ? Math.PI / 2 : -Math.PI / 2;
      plates.add(m);
    });
  }
  setPlate(plateTxt);

  // Новый год: ёлка на крыше и снег на кузове — только в главном меню
  const ny = opts.menu && window.NewYear && NewYear.on ? NewYear.dressCar({T, car, shared, data: D}) : null;

  // мягкая тень на полу (только в цветном проходе)
  {
    const sc = document.createElement("canvas"); sc.width = 256; sc.height = 128;
    const sx = sc.getContext("2d");
    for (let i = 0; i < 16; i++) {
      const k = i / 15, w = lerp(250, 196, k), h = lerp(122, 66, k), r = lerp(60, 26, k);
      sx.fillStyle = "rgba(0,0,0,0.09)"; sx.beginPath();
      if (sx.roundRect) sx.roundRect(128 - w / 2, 64 - h / 2, w, h, r); else sx.rect(128 - w / 2, 64 - h / 2, w, h);
      sx.fill();
    }
    const tex = new T.CanvasTexture(sc);
    const sh = new T.Mesh(new T.PlaneGeometry(5.9, 2.9), new T.MeshBasicMaterial({map: tex, transparent: true, depthWrite: false}));
    sh.rotation.x = -Math.PI / 2; sh.position.y = .002; sh.layers.set(1); scene.add(sh);
    shadowMesh = sh;
  }
  // подиум аукциона: вращающийся круг с подсветкой (только цветной проход, без контуров)
  let podium = null;
  if (opts.podium) {
    const pc = document.createElement("canvas"); pc.width = pc.height = 512;
    const px = pc.getContext("2d");
    const g = px.createRadialGradient(256, 256, 20, 256, 256, 256);
    g.addColorStop(0, "#3a3f4b"); g.addColorStop(.75, "#1c2029"); g.addColorStop(.93, "#0d0f14"); g.addColorStop(.955, "#ffb454"); g.addColorStop(.975, "#ff7a18"); g.addColorStop(1, "#0d0f14");
    px.fillStyle = g; px.fillRect(0, 0, 512, 512);
    px.strokeStyle = "rgba(255,255,255,.06)"; px.lineWidth = 2;
    for (let r = 60; r < 230; r += 34) { px.beginPath(); px.arc(256, 256, r, 0, Math.PI * 2); px.stroke(); }
    for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; px.beginPath(); px.moveTo(256 + Math.cos(a) * 60, 256 + Math.sin(a) * 60); px.lineTo(256 + Math.cos(a) * 228, 256 + Math.sin(a) * 228); px.stroke(); }
    const tex = new T.CanvasTexture(pc);
    podium = new T.Group();
    const top = new T.Mesh(new T.CircleGeometry(3.05, 96), new T.MeshBasicMaterial({map: tex}));
    top.rotation.x = -Math.PI / 2; top.position.y = .001; top.layers.set(1); podium.add(top);
    const side = new T.Mesh(new T.CylinderGeometry(3.05, 3.12, .24, 96, 1, true), new T.MeshBasicMaterial({color: 0x10131a, side: T.DoubleSide}));
    side.position.y = -.12; side.layers.set(1); podium.add(side);
    const led = new T.Mesh(new T.TorusGeometry(3.09, .022, 8, 160), new T.MeshBasicMaterial({color: 0xff9f32}));
    led.rotation.x = Math.PI / 2; led.position.y = -.05; led.layers.set(1); podium.add(led);
    podium.userData.led = led;
    scene.add(podium);
  }

  // ---------- рендер ----------
  const renderer = new T.WebGLRenderer({canvas: cv, antialias: true, alpha: true});
  renderer.setClearColor(0x000000, 0); renderer.autoClear = false;
  const idTarget = new T.WebGLRenderTarget(1, 1, {minFilter: T.NearestFilter, magFilter: T.NearestFilter, format: T.RGBAFormat, type: T.UnsignedByteType, depthBuffer: true, stencilBuffer: true});   // со стенсилом глубина 24 бита: без него в id-проходе стекло и зеркала «рябят»
  idTarget.texture.generateMipmaps = false;
  const edgeMat = new T.ShaderMaterial({
    uniforms: {tId: {value: idTarget.texture}, uTexel: {value: new T.Vector2(1, 1)}, uRad: {value: 1}},
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tId; uniform vec2 uTexel; uniform float uRad; varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tId, vUv);
        float id0 = floor(c.a * 255.0 + 0.5); vec3 n0 = c.rgb * 2.0 - 1.0;
        float e = 0.0;
        for (int i = 0; i < 8; i++) {
          float ang = float(i) * 0.7853982;
          vec4 s = texture2D(tId, vUv + vec2(cos(ang), sin(ang)) * uTexel * uRad);
          float id1 = floor(s.a * 255.0 + 0.5);
          float d = abs(id1 - id0) > 0.5 ? 1.0 : 0.0;
          if (id0 > 0.5 && id1 > 0.5 && dot(n0, s.rgb * 2.0 - 1.0) < 0.80) d = 1.0;
          e += d;
        }
        float a = clamp(e / 3.0, 0.0, 1.0) * 0.95;
        a *= 0.38; gl_FragColor = vec4(vec3(0.8, 0.84, 0.9) * a, a);
      }`,
    depthTest: false, depthWrite: false, transparent: true,
    blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor
  });
  const edgeScene = new T.Scene(), orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  { const q = new T.Mesh(new T.PlaneGeometry(2, 2), edgeMat); q.frustumCulled = false; edgeScene.add(q); }

  const camera = new T.PerspectiveCamera(24, 1, 2.5, 30), target = new T.Vector3(0, ny ? .92 : .64, 0), R = 12;
  let W = 0, H = 0, pr = 1;
  let yaw = 0.85, pitch = 0.22, vYaw = 0, auto = true, zoom = 1, fitZ = 0, targetYaw = null, targetPitch = null;
  function resize() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    W = r.width; H = r.height; pr = Math.min(2, window.devicePixelRatio || 1);
    renderer.setPixelRatio(pr); renderer.setSize(W, H, false);
    idTarget.setSize(Math.round(W * pr), Math.round(H * pr));
    edgeMat.uniforms.uTexel.value.set(1 / Math.round(W * pr), 1 / Math.round(H * pr));
    edgeMat.uniforms.uRad.value = .8 * pr; shared.uPx.value = 1.15 * pr;
    camera.aspect = W / H; fitZ = 0;
  }
  new ResizeObserver(resize).observe(stage);

  const corners = [];
  // размеры машины: пикап длиннее и выше седана — тень, подиум и точка взгляда под неё
  const size = () => { const q = (D.meta && D.meta.dims) || [4.72, 1.43, 1.8]; return {len: q[0], h: q[1], wid: Math.min(q[2], 2.1), pod: Math.max(1, (q[0] / 2 + .22) / 2.75)}; };
  const setCorners = () => {
    corners.length = 0;
    const z = size();
    target.y = .447 * z.h + (ny ? .28 : 0);
    if (shadowMesh) shadowMesh.scale.set(z.len / 4.72, Math.max(1, z.wid / 1.9), 1);
    if (podium) podium.scale.set(z.pod, 1, z.pod);
    ((D.meta && D.meta.pts) || []).forEach(p => corners.push(new T.Vector3(p[0], p[1], p[2])));
    if (ny) [-1, 1].forEach(s => corners.push(new T.Vector3(s * .9, z.h + .69, 0)));      // чтобы ёлка на крыше помещалась в кадр
    if (opts.podium) for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; corners.push(new T.Vector3(Math.cos(a) * 3.0 * z.pod, -.2, Math.sin(a) * 3.0 * z.pod)); }
  };
  setCorners();
  const tmp = new T.Vector3();
  function placeCamera() {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    camera.position.set(target.x + R * cp * Math.sin(yaw), target.y + R * sp, target.z + R * cp * Math.cos(yaw));
    camera.lookAt(target);
    camera.zoom = 1; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    let mx = 0, my = 0;
    for (const c of corners) { tmp.copy(c).project(camera); mx = Math.max(mx, Math.abs(tmp.x)); my = Math.max(my, Math.abs(tmp.y)); }
    const z = Math.min(.96 / mx, .84 / my);
    fitZ = fitZ && fixedOn ? fitZ : z;
    camera.zoom = fitZ * zoom; camera.updateProjectionMatrix();
  }


  function render() {
    if (!W) resize();
    if (!W) return;
    placeCamera();
    shared.uCam.value.copy(camera.position);
    shared.uLight.value.set(-.35, .8, .5).normalize().applyQuaternion(camera.quaternion);
    // покрывало в id-проходе — без смешивания: иначе сквозь ткань проступают контуры машины под ней
    if (cloth) cloth.material.transparent = false;
    shared.uMode.value = 1; camera.layers.set(0);
    renderer.setRenderTarget(idTarget); renderer.clear(); renderer.render(scene, camera);
    shared.uMode.value = 0; camera.layers.enableAll();
    if (cloth) cloth.material.transparent = clothU.uFade.value < .999;
    renderer.setRenderTarget(null); renderer.clear(); renderer.render(scene, camera);
    renderer.render(edgeScene, orthoCam);
  }
  pitch = 0.14;
  const t0 = performance.now();
  let fixedZ = 0; fixedOn = true;
  const baseZoom = () => { const y = yaw; yaw = 0; fitZ = 0; placeCamera(); const z = fitZ * 0.9; yaw = y; return z; };
  new ResizeObserver(() => { fixedZ = 0; }).observe(stage);
  let active = false, running = false;
  // управление снаружи (аукцион): поворот камеры, где машина на «дороге», клевок носом
  const ctl = {yaw: null, x: 0, roll: 0, pitch: null, zoom: 1, frame: null};
  function loop(now) {
    if (!active) { running = false; return; }
    if (ctl.frame) ctl.frame(now, ctl);
    yaw = ctl.yaw != null ? ctl.yaw : 0.7 + (now - t0) * 0.00028;
    if (ctl.pitch != null) pitch = ctl.pitch;
    car.position.x = ctl.x; car.rotation.z = ctl.roll;
    if (shadowMesh) { shadowMesh.position.x = ctl.x; shadowMesh.material.opacity = Math.max(0, 1 - Math.abs(ctl.x) / 7); }
    if (podium && podium.userData.led) podium.userData.led.material.color.setHSL(.08, 1, .5 + .12 * Math.sin(now / 260));
    zoom = ctl.zoom;
    stepCloth(now);
    if (ny) ny.tick(now);
    if (!W) resize();
    if (W && !fixedZ) fixedZ = baseZoom();
    fitZ = fixedZ; render(); requestAnimationFrame(loop);
  }
  // своя модель машины («копейка», W140…) или E34
  function setModel(d) {
    if (!d || d === D) return;
    D = d;
    const old = carMesh.geometry; carMesh.geometry = CarModel.geometryOf(T, d); old.dispose();
    setCorners(); fixedZ = 0; fitZ = 0;
    if (ny) ny.fit(d);
    setPlate(plateTxt);                                  // у каждой модели номера на своих местах
    if (cloth && !clothAnim) cover(true, clothStyle);   // покрывало ложится по новой машине
  }

  // ---------- покрывало («тёмная лошадка» на аукционе): ткань ложится по форме машины под ней ----------
  let cloth = null, clothU = null, clothAnim = null, clothStyle = null;
  function cover(on, style) {
    if (cloth) { car.remove(cloth); cloth.geometry.dispose(); cloth.material.dispose(); cloth = null; }
    clothAnim = null;
    carMesh.visible = plates.visible = !on;   // под тканью машины не видно: ничего не торчит и не просвечивает
    if (!on) return;
    clothStyle = style || clothStyle || {c: "#3a0a13", s: "#e0909a"};
    clothU = {uMode: shared.uMode, uLight: shared.uLight, uCam: shared.uCam, uLift: {value: 0}, uFade: {value: 1}, uTime: {value: 0},
              uColor: {value: new T.Color(clothStyle.c)}, uSheen: {value: new T.Color(clothStyle.s)}};
    cloth = new T.Mesh(clothGeometry(T, D), new T.ShaderMaterial({uniforms: clothU, vertexShader: CLOTH_VS, fragmentShader: CLOTH_FS, side: T.DoubleSide}));
    cloth.frustumCulled = false; cloth.renderOrder = 2;
    car.add(cloth);
  }
  // сдёрнуть: ткань взлетает назад и тает
  function uncover() { if (cloth && !clothAnim) { clothAnim = {t0: performance.now()}; carMesh.visible = plates.visible = true; } }
  function stepCloth(now) {
    if (!cloth) return;
    clothU.uTime.value = now / 1000;
    if (!clothAnim) return;
    const k = Math.min(1, (now - clothAnim.t0) / 1700), e = 1 - Math.pow(1 - k, 3);
    clothU.uLift.value = e; clothU.uFade.value = 1 - Math.max(0, (k - .55) / .45);
    if (k >= 1) cover(false);
  }
  return {
    ctl, setColor, setModel, setPlate, cover, uncover, get covered() { return !!cloth && !clothAnim; },
    setModelFor: c => { const u = wantD = CarModel.urlFor(c); return CarModel.fetchModel(u).then(d => { if (wantD === u) setModel(d); }, () => {}); },
    // модель по адресу (машина под покрывалом приходит без названия — по номеру лота)
    setModelUrl: u => { wantD = u; return CarModel.fetchModel(u).then(d => { if (wantD === u) setModel(d); return true; }, () => false); },
    start() { active = true; if (!running) { running = true; requestAnimationFrame(loop); } },
    stop() { active = false; },
    dispose() {
      active = false; setPlate(null);
      scene.traverse(o => { o.geometry && o.geometry.dispose(); if (o.material) { o.material.map && o.material.map.dispose(); o.material.dispose(); } });
      idTarget.dispose(); renderer.dispose();
      try { renderer.forceContextLoss(); } catch (e) {}
    }
  };
}


let wantColor = null, wantCar = null, wantPlate = null;   // цвет, модель и номер личной тачки игрока
function setColor(hex) { wantColor = hex || null; if (car) car.setColor(wantColor); }
function setCar(c) { wantCar = c || null; if (car) car.setModelFor(wantCar); }
function setPlate(t) { wantPlate = t || null; if (car) car.setPlate(wantPlate); }
async function start() {
  wanted = true;
  try {
    await Promise.all([loadThree(), CarModel.load()]);
    // сцена — только область над плашками «живу» и номером: машину ничего не закрывает
    if (!car) { car = buildCar(window.THREE, document.getElementById("menu-car-stage") || document.getElementById("menu-car"), document.getElementById("menu-car-cv"), {color: wantColor, plate: wantPlate, menu: true}); car.setModelFor(wantCar); }
    if (wanted) car.start();
  } catch (e) { console.error(e); }
}
function stop() { wanted = false; car && car.stop(); }
// отдельная сцена (аукцион): свой холст, цвет кузова, подиум
async function create(stage, cv, opts) {
  await Promise.all([loadThree(), CarModel.load()]);
  return buildCar(window.THREE, stage, cv, opts);
}
return {start, stop, create, setColor, setCar, setPlate};
})();
