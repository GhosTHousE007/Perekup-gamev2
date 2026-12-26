// Осмотр кузова толщиномером: 3D-модель седана, детали меряются касанием.
// Движок three.js подгружается только при первом открытии.
window.Inspect3D = (() => {
const PID = {hood:1, roof:2, trunk:3, fbumper:4, rbumper:5, fl_fender:6, fr_fender:7, fl_door:8, fr_door:9, rl_door:10, rr_door:11, rl_fender:12, rr_fender:13};
const KEY_BY_ID = Object.fromEntries(Object.entries(PID).map(([k, v]) => [v, k]));
const NAMES = {hood:"Капот", roof:"Крыша", trunk:"Крышка багажника", fbumper:"Передний бампер", rbumper:"Задний бампер",
  fl_fender:"Переднее левое крыло", fr_fender:"Переднее правое крыло", fl_door:"Передняя левая дверь", fr_door:"Передняя правая дверь",
  rl_door:"Задняя левая дверь", rr_door:"Задняя правая дверь", rl_fender:"Заднее левое крыло", rr_fender:"Заднее правое крыло"};
const OTHER = {20:"СТЕКЛО", 21:"ФАРА", 22:"ФАРА", 23:"РЕШЁТКА", 24:"НОЗДРИ", 25:"ФОНАРЬ", 26:"НОМЕР", 27:"ПОРОГ", 28:"УПЛОТНИТЕЛЬ", 29:"ШИНА", 30:"ДИСК", 31:"АРКА", 32:"ЗЕРКАЛО", 33:"ПЕРЕДНЯЯ ПАНЕЛЬ", 34:"ПЕРЕДНЯЯ ПАНЕЛЬ", 35:"ПОВОРОТНИК", 36:"КУЗОВ", 37:"ПОДКАПОТНОЕ", 38:"САЛОН", 39:"ВЫХЛОП"};
const state = v => v < 180 ? "ok" : v < 500 ? "warn" : "bad";
const STATE_TEXT = {ok:"Родная краска", warn:"Перекрас", bad:"Шпаклёвка"};
const STATE_RGB = {ok:[56,211,154], warn:[255,192,77], bad:[255,100,112]};

let el = null, api = null, loading = null, values = {}, measured = {}, onChange = null, busy = false;
let stage, cv, hint;

function loadThree() {
  if (window.THREE) return Promise.resolve();
  if (!loading) loading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = Assets.url("vendor/three.min.js"); s.onload = resolve; s.onerror = () => { loading = null; reject(new Error("3D не загрузился")); };
    document.head.appendChild(s);
  });
  return loading;
}

function build3D(T) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;

  // ---------- шейдеры: «чертёж» в синих тонах; id детали лежит в вершинах модели ----------
  const VS = CarModel.VS;
  const FS = `
    uniform float uMode, uFlashId, uFlashT;
    uniform vec3 uLight, uCam;
    uniform vec4 uTint[14];
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId;
    void main() {
      vec3 n = normalize(vNrm);
      bool inside = !gl_FrontFacing;
      if (inside) n = -n;
      float id = floor(vId + 0.5); if (id > 127.5) id -= 128.0; if (inside && id != 40.0) id = 38.0;       // интерполяция varying даёт 19.9999 вместо 20 — округляем; наклейка (128 + n) на чертеже — сама панель
      if (uMode > 0.5) { gl_FragColor = vec4(n * 0.5 + 0.5, id / 255.0); return; }
      float v = floor(id / 64.0 + 0.001), b = id - v * 64.0;
      bool paint = v < 0.5 && (b < 13.5 || b == 27.0 || b == 32.0 || b == 34.0 || b == 36.0);
      float lum = dot(vCol, vec3(0.3, 0.55, 0.15));
      // всё, что не кузов, — оттенки синего по яркости исходной текстуры
      vec3 c0 = mix(vec3(0.016, 0.07, 0.2), vec3(0.07, 0.27, 0.60), clamp(lum * 1.6, 0.0, 1.0));
      vec3 c1 = mix(vec3(0.04, 0.14, 0.34), vec3(0.17, 0.43, 0.83), clamp(lum * 1.6, 0.0, 1.0));
      if (paint) { c0 = vec3(0.039, 0.212, 0.518); c1 = vec3(0.125, 0.37, 0.74); if (b == 27.0 || b == 34.0 || b == 36.0) { c0 *= 0.8; c1 *= 0.8; } }
      else if (b == 20.0) { c0 = vec3(0.027, 0.125, 0.34); c1 = vec3(0.085, 0.24, 0.52); }
      else if (b == 21.0 || b == 22.0 || b == 25.0 || b == 35.0) { c0 = vec3(0.07, 0.27, 0.60); c1 = vec3(0.17, 0.43, 0.83); }
      else if (b == 31.0) { c0 = vec3(0.01, 0.045, 0.13); c1 = vec3(0.02, 0.07, 0.18); }
      vec3 V = normalize(uCam - vPos);
      float sh = clamp(0.2 + 0.8 * max(dot(n, uLight), 0.0), 0.0, 1.0);
      vec3 col = mix(c0, c1, sh);
      col += pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0) * 0.12;
      if (b == 20.0) col += 0.07 * smoothstep(0.2, 0.9, n.y);
      vec4 t = vec4(0.0);
      for (int i = 1; i < 14; i++) { if (abs(float(i) - b) < 0.5) t = uTint[i]; }
      col = mix(col, t.rgb * (0.62 + 0.45 * sh), t.a);
      if (abs(b - uFlashId) < 0.5) col = mix(col, vec3(1.0), 0.5 * uFlashT);
      gl_FragColor = vec4(col, 1.0);
    }`;

  const shared = {
    uMode: {value: 0}, uLight: {value: new T.Vector3()}, uCam: {value: new T.Vector3()},
    uTint: {value: Array.from({length: 14}, () => new T.Vector4(0, 0, 0, 0))}, uFlashId: {value: -1}, uFlashT: {value: 0}, uPx: {value: 1}
  };

  const scene = new T.Scene(), car = new T.Group(); scene.add(car);
  let D = CarModel.data;
  const carMesh = new T.Mesh(CarModel.geometryOf(T, D), new T.ShaderMaterial({uniforms: shared, vertexShader: VS, fragmentShader: FS, side: T.DoubleSide}));
  car.add(carMesh);

  // мягкая тень на полу (только в цветном проходе)
  let shadowMesh = null;
  {
    const sc = document.createElement("canvas"); sc.width = 256; sc.height = 128;
    const sx = sc.getContext("2d");
    for (let i = 0; i < 16; i++) {
      const k = i / 15, w = lerp(250, 196, k), h = lerp(122, 66, k), r = lerp(60, 26, k);
      sx.fillStyle = "rgba(0,10,40,0.07)"; sx.beginPath();
      if (sx.roundRect) sx.roundRect(128 - w / 2, 64 - h / 2, w, h, r); else sx.rect(128 - w / 2, 64 - h / 2, w, h);
      sx.fill();
    }
    const tex = new T.CanvasTexture(sc);
    const sh = new T.Mesh(new T.PlaneGeometry(5.9, 2.9), new T.MeshBasicMaterial({map: tex, transparent: true, depthWrite: false}));
    sh.rotation.x = -Math.PI / 2; sh.position.y = .002; sh.layers.set(1); scene.add(sh); shadowMesh = sh;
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
        gl_FragColor = vec4(vec3(0.93, 0.96, 1.0) * a, a);
      }`,
    depthTest: false, depthWrite: false, transparent: true,
    blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor
  });
  const edgeScene = new T.Scene(), orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  { const q = new T.Mesh(new T.PlaneGeometry(2, 2), edgeMat); q.frustumCulled = false; edgeScene.add(q); }

  const camera = new T.PerspectiveCamera(24, 1, 4, 30), target = new T.Vector3(0, .64, 0), R = 12;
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
  new ResizeObserver(() => { if (active) resize(); }).observe(stage);

  const corners = CarModel.corners(T);
  const tmp = new T.Vector3();
  function placeCamera() {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    camera.position.set(target.x + R * cp * Math.sin(yaw), target.y + R * sp, target.z + R * cp * Math.cos(yaw));
    camera.lookAt(target);
    camera.zoom = 1; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    let mx = 0, my = 0;
    for (const c of corners) { tmp.copy(c).project(camera); mx = Math.max(mx, Math.abs(tmp.x)); my = Math.max(my, Math.abs(tmp.y)); }
    const z = Math.min(.96 / mx, .84 / my);
    fitZ = fitZ ? fitZ + (z - fitZ) * .15 : z;
    camera.zoom = fitZ * zoom; camera.updateProjectionMatrix();
  }

  // подписи замеров
  const ANCH_E34 = {   // точки на поверхности модели и направление, откуда подпись видна
    hood: [[1.7, .861, 0, .15, 1, 0]], roof: [[-.37, 1.426, 0, 0, 1, 0]],
    trunk: [[-1.92, 1.034, 0, 0, 1, 0], [-2.259, .66, 0, -1, 0, 0]],
    fbumper: [[2.348, .425, 0, 1, 0, 0], [2.178, .425, -.786, .45, 0, -.9], [2.178, .425, .786, .45, 0, .9]],
    rbumper: [[-2.345, .435, 0, -1, 0, 0], [-2.232, .435, -.798, -.5, 0, -.87], [-2.232, .435, .798, -.5, 0, .87]],
    fl_fender: [[1.62, .787, -.775, 0, .15, -1]], fr_fender: [[1.62, .787, .775, 0, .15, 1]],
    fl_door: [[.52, .62, -.858, 0, 0, -1]], fr_door: [[.52, .62, .858, 0, 0, 1]],
    rl_door: [[-.48, .62, -.866, 0, 0, -1]], rr_door: [[-.48, .62, .866, 0, 0, 1]],
    rl_fender: [[-1.62, .795, -.83, 0, .15, -1]], rr_fender: [[-1.62, .795, .83, 0, .15, 1]]
  };
  let ANCH = ANCH_E34;
  // у своей модели — по её панелям (meta.parts: от, до, точка на панели); нет задних дверей (купе) — цифра у проёма, на боковине
  function anchorsOf(d) {
    const m = d.meta || {}, P = m.parts;
    if (!Array.isArray(m.hinges) || !P) return ANCH_E34;
    const A = {}, side = (pid, up) => { const q = P[pid]; return q ? [[q[2][0], q[2][1], q[2][2], 0, up, Math.sign(q[2][2]) || 1]] : null; };
    for (const [key, pid] of Object.entries(PID)) {
      const q = P[pid];
      if (!q) continue;
      const [lo, hi, c] = q, mx = (lo[0] + hi[0]) / 2, my = (lo[1] + hi[1]) / 2;
      if (key === "hood") A[key] = [[c[0], c[1], 0, .15, 1, 0]];
      else if (key === "roof") A[key] = [[lerp(lo[0], hi[0], .5), hi[1], 0, 0, 1, 0]];
      else if (key === "trunk") A[key] = [[lo[0], my, 0, -1, 0, 0], [mx, hi[1], 0, 0, 1, 0]];
      else if (key === "fbumper") A[key] = [[hi[0], my, 0, 1, 0, 0], [mx, my, lo[2], .45, 0, -.9], [mx, my, hi[2], .45, 0, .9]];
      else if (key === "rbumper") A[key] = [[lo[0], my, 0, -1, 0, 0], [mx, my, lo[2], -.5, 0, -.87], [mx, my, hi[2], -.5, 0, .87]];
      else A[key] = side(pid, /fender/.test(key) ? .15 : 0);
    }
    if (!A.rl_door && P[12]) { const q = P[12], d8 = P[8]; A.rl_door = [[d8 ? d8[0][0] - .22 : q[1][0] - .3, q[2][1] - .12, q[2][2], 0, 0, -1]]; }
    if (!A.rr_door && P[13]) { const q = P[13], d9 = P[9]; A.rr_door = [[d9 ? d9[0][0] - .22 : q[1][0] - .3, q[2][1] - .12, q[2][2], 0, 0, 1]]; }
    if (!A.rbumper && P[3]) { const q = P[3]; A.rbumper = [[q[0][0], q[0][1] + .05, 0, -1, 0, 0]]; }
    return A;
  }
  const labelsEl = el.labels, labelEls = {};
  function updateLabels() {
    for (const el0 of Object.values(labelEls)) el0.style.display = "none";
    for (const key of Object.keys(measured)) {
      let el = labelEls[key];
      if (!el) { el = labelEls[key] = document.createElement("div"); labelsEl.appendChild(el); }
      if (!ANCH[key]) continue;
      el.className = `p3-lbl ${state(measured[key])}`; el.textContent = measured[key];
      let best = null, bd = .22;
      for (const a of ANCH[key]) {
        const vx = camera.position.x - a[0], vy = camera.position.y - a[1], vz = camera.position.z - a[2], l = Math.hypot(vx, vy, vz);
        const d = (a[3] * vx + a[4] * vy + a[5] * vz) / (l * Math.hypot(a[3], a[4], a[5]));
        if (d > bd) { bd = d; best = a; }
      }
      if (!best) { el.style.display = "none"; continue; }
      tmp.set(best[0], best[1], best[2]).project(camera);
      el.style.display = "";
      el.style.transform = `translate(${(tmp.x + 1) / 2 * W}px, ${(1 - tmp.y) / 2 * H}px) translate(-50%, -50%)`;
    }
  }

  function render() {
    if (!W) resize();
    if (!W) return;
    placeCamera();
    shared.uCam.value.copy(camera.position);
    shared.uLight.value.set(-.35, .8, .5).normalize().applyQuaternion(camera.quaternion);
    shared.uMode.value = 1; camera.layers.set(0);
    renderer.setRenderTarget(idTarget); renderer.clear(); renderer.render(scene, camera);
    shared.uMode.value = 0; camera.layers.enableAll();
    renderer.setRenderTarget(null); renderer.clear(); renderer.render(scene, camera);
    renderer.render(edgeScene, orthoCam);
    updateLabels();
  }

  function readId(cx, cy) {
    const tw = idTarget.width, th = idTarget.height, r = Math.round(6 * pr);
    const px = Math.round(cx * pr), py = Math.round(th - cy * pr);
    const x0 = clamp(px - r, 0, tw - 1), y0 = clamp(py - r, 0, th - 1), w = Math.min(2 * r + 1, tw - x0), h = Math.min(2 * r + 1, th - y0);
    const buf = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(idTarget, x0, y0, w, h, buf);
    let best = 0, bd = 1e9;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const a = buf[(yy * w + xx) * 4 + 3]; if (!a) continue;
      const d = (x0 + xx - px) ** 2 + (y0 + yy - py) ** 2; if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  // ---------- управление ----------
  const ptrs = new Map();
  let last = null, moved = 0, pinch0 = null, wasPinch = false, lastTap = 0, flashT = 0;
  stage.addEventListener("pointerdown", e => {
    if (e.target.closest(".p3-views")) return;
    stage.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (ptrs.size === 1) { last = {x: e.clientX, y: e.clientY, t: performance.now()}; moved = 0; wasPinch = false; }
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = {d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom}; wasPinch = true; }
    auto = false; vYaw = 0; targetYaw = null; targetPitch = null;
  });
  stage.addEventListener("pointermove", e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (ptrs.size >= 2 && pinch0) { const [a, b] = [...ptrs.values()]; zoom = clamp(pinch0.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch0.d, 1, 2.4); return; }
    const dx = e.clientX - last.x, dy = e.clientY - last.y, now = performance.now();
    moved += Math.abs(dx) + Math.abs(dy);
    yaw -= dx * .0042; pitch = clamp(pitch + dy * .0026, .02, .85);
    vYaw = clamp(-dx * .0042 / Math.max(8, now - last.t) * 16, -.05, .05);
    last = {x: e.clientX, y: e.clientY, t: now};
    hint.style.opacity = 0;
  });
  const up = e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch0 = null;
    if (ptrs.size === 1) { const v = [...ptrs.values()][0]; last = {x: v.x, y: v.y, t: performance.now()}; }
    if (ptrs.size === 0 && !wasPinch && moved < 8 && e.type === "pointerup") {
      const r = stage.getBoundingClientRect(); vYaw = 0;
      onTap(readId(e.clientX - r.left, e.clientY - r.top));
    }
  };
  stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
  el.root.querySelectorAll(".p3-views button").forEach(b => b.addEventListener("click", () => {
    auto = false; vYaw = 0;
    const t = Number(b.dataset.yaw);
    targetYaw = yaw + (((t - yaw) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
    targetPitch = Number(b.dataset.pitch);
  }));
  function onTap(id) {
    if (!id) { const now = performance.now(); if (now - lastTap < 350) { zoom = zoom > 1.2 ? 1 : 1.7; poke(); } lastTap = now; return; }
    const base = id % 64;
    tapPart(KEY_BY_ID[base] || null, OTHER[base] || "НЕ КУЗОВ");
  }

  let dirty = 60;
  const poke = (n = 40) => { dirty = Math.max(dirty, n); };
  function loop() {
    if (auto || targetYaw !== null || targetPitch !== null || Math.abs(vYaw) > .0005 || flashT > 0 || ptrs.size) poke();
    if (auto) yaw += .0025;
    else if (targetYaw !== null) { yaw += (targetYaw - yaw) * .12; if (Math.abs(targetYaw - yaw) < .002) targetYaw = null; }
    else if (ptrs.size === 0 && Math.abs(vYaw) > .0005) { yaw += vYaw; vYaw *= .9; }
    if (targetPitch !== null) { pitch += (targetPitch - pitch) * .12; if (Math.abs(targetPitch - pitch) < .002) targetPitch = null; }
    if (flashT > 0) { flashT = Math.max(0, flashT - .04); shared.uFlashT.value = flashT; }
    if (dirty > 0) { dirty--; render(); }
    if (active) requestAnimationFrame(loop); else running = false;
  }
  let active = false, running = false;

  // своя модель машины: кузов и кадр — её (номера панелей те же, что у E34)
  function setModel(d) {
    if (!d || d === D) return;
    D = d;
    const old = carMesh.geometry; carMesh.geometry = CarModel.geometryOf(T, d); old.dispose();
    corners.length = 0; ((d.meta && d.meta.pts) || []).forEach(p => corners.push(new T.Vector3(p[0], p[1], p[2])));
    ANCH = anchorsOf(d);
    const q = (d.meta && d.meta.dims) || [4.72, 1.43, 1.8];
    target.y = .447 * q[1]; shadowMesh.scale.set(q[0] / 4.72, Math.max(1, Math.min(q[2], 2.1) / 1.9), 1);
    fitZ = 0;
  }
  return {
    setModel,
    start() {
      active = true; auto = true; yaw = 0.85; pitch = 0.22; zoom = 1; vYaw = 0; targetYaw = targetPitch = null; fitZ = 0;
      shared.uTint.value.forEach(v => v.set(0, 0, 0, 0)); shared.uFlashT.value = 0;
      for (const key of Object.keys(measured)) this.mark(key);
      hint.style.opacity = 1; resize(); poke(80);
      if (!running) { running = true; requestAnimationFrame(loop); }
    },
    stop() { active = false; },
    flash(key) { shared.uFlashId.value = PID[key]; flashT = 1; },
    mark(key) { poke(); const c = STATE_RGB[state(measured[key])]; shared.uTint.value[PID[key]].set(c[0] / 255, c[1] / 255, c[2] / 255, .58); },
    debug: {set(y, p) { auto = false; yaw = y; pitch = p; targetYaw = targetPitch = null; vYaw = 0; poke(); }, readId}
  };
}


function tapPart(key, otherName) {
  if (busy) return;
  const lcd = el.lcd, val = el.val, part = el.part, verdict = el.verdict, led = el.led;
  if (!key || values[key] == null) {
    part.textContent = key ? NAMES[key].toUpperCase() : otherName;
    val.innerHTML = `--- <i>мкм</i>`;
    verdict.className = "p3-verdict"; verdict.textContent = "Не кузов";
    return;
  }
  busy = true;
  api && api.flash(key);
  part.textContent = NAMES[key].toUpperCase();
  lcd.classList.add("measuring"); led.classList.add("on");
  verdict.className = "p3-verdict"; verdict.textContent = "Замер...";
  try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred("light"); } catch (e) {}
  let ticks = 0;
  const spin = setInterval(() => { val.innerHTML = `${80 + Math.floor(Math.random() * 900)} <i>мкм</i>`; if (++ticks > 6) done(); }, 70);
  function done() {
    clearInterval(spin);
    const v = Math.max(60, values[key] + Math.round((Math.random() - .5) * 8));
    measured[key] = v;
    api && api.mark(key);
    lcd.classList.remove("measuring"); led.classList.remove("on");
    val.innerHTML = `${v} <i>мкм</i>`;
    const st = state(v);
    verdict.className = `p3-verdict ${st}`; verdict.textContent = STATE_TEXT[st];
    updateCount();
    busy = false;
    onChange && onChange(measured);
  }
}
function updateCount() { el.count.textContent = `${Object.keys(measured).length}/${Object.keys(values).length}`; }

function bindEls() {
  const $ = id => document.getElementById(id);
  el = {root: $("p3"), labels: $("p3-labels"), lcd: $("p3-lcd"), val: $("p3-val"), part: $("p3-part"), verdict: $("p3-verdict"), led: $("p3-led"), count: $("p3-count"), title: $("p3-title")};
  stage = $("p3-stage"); cv = $("p3-cv"); hint = $("p3-hint");
}

async function open(opts) {
  if (!el) bindEls();
  values = opts.values || {}; measured = opts.measured || {}; onChange = opts.onChange || null; busy = false;
  el.title.textContent = opts.title || "Осмотр кузова";
  el.part.textContent = "ВЫБЕРИ ДЕТАЛЬ"; el.val.innerHTML = `--- <i>мкм</i>`;
  el.verdict.className = "p3-verdict"; el.verdict.textContent = "Нет замера";
  updateCount();
  el.root.classList.remove("hidden");
  try {
    await Promise.all([loadThree(), CarModel.load()]);
    const d = await CarModel.fetchModel(CarModel.urlFor(opts.car)).catch(() => CarModel.data);
    if (!api) api = build3D(window.THREE);
    api.setModel(d);
    api.start();
  } catch (e) {
    console.error(e);
    el.part.textContent = "3D НЕ ЗАГРУЗИЛСЯ";
    el.verdict.textContent = "Проверь интернет";
  }
}
function close() {
  if (!el) return;
  api && api.stop();
  el.root.classList.add("hidden");
  opts_close && opts_close();
}
let opts_close = null;
return {open: (o) => { opts_close = o.onClose || null; return open(o); }, close, names: NAMES, state};
})();
