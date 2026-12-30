// Главное меню: двор у дома игрока и его машина во весь экран.
// Фон — готовая картинка двора (tools/menu: шесть домов, у каждого Новый год, зима и тёплый сезон). Машина — живая 3D-модель
// поверх картинки: в кузове отражается этот же двор, под колёсами тень и отражение в мокром асфальте.
// Кадр рисуем, только когда что-то поменялось: другая машина, цвет, номер, палец крутит машину. В покое телефон не греется.
window.MenuScene = (() => {
  // Картинка двора: 538 × 945 точек, рассчитана на экран 430 × 932. hor — горизонт, line — где стоят колёса, f — «зум» камеры, half — половина ширины вывески
  const P = {w: 538, h: 945, hor: 560, line: 715, f: 999.4, eye: 1.32, dist: 10.4, k: .97, half: 91};
  // sign — верх вывески на картинке; edge, slush — сколько снега по краям и каши на асфальте (как на картинке); snow — снег на машине
  const HOMES = {
    dorm: {sign: 347, edge: 1, slush: 1, snow: .9}, room: {sign: 266, edge: 1, slush: 1, snow: .9}, studio: {sign: 255, edge: 1, slush: 1, snow: .9},
    flat: {sign: 278, edge: .55, slush: .45, snow: .45}, house: {sign: 302, edge: 1, slush: 1, snow: .4, amb: 1.7},
    penthouse: {sign: 356, edge: 0, slush: .25, snow: 0, key: .7, amb: 2.4},
  };
  const YAW = -Math.PI / 2 + .75, REST = 2600;
  const $ = id => document.getElementById(id);
  const calm = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function season() {
    if (window.NewYear && NewYear.on) return "ny";
    const d = new Date(), m = d.getMonth(), day = d.getDate();
    return m < 2 || m === 11 || (m === 10 && day > 14) || (m === 2 && day < 16) ? "winter" : "summer";
  }
  const mem = v => { try { if (v === undefined) return localStorage.getItem("mm-home"); localStorage.setItem("mm-home", v); } catch (e) {} return null; };

  let home = HOMES[mem()] ? mem() : "dorm", wantHome = home, on = false;
  let want = {car: null, color: null, plate: null}, R3 = null, failed = false, model = null, modelUrl = null, frameBox = null;

  // ================= картинка двора =================
  const pics = {};
  const picture = name => pics[name] || (pics[name] = Assets.keep(`menu/${name}.webp`).then(b => URL.createObjectURL(new Blob([b], {type: "image/webp"}))).catch(() => Assets.url(`menu/${name}.webp`)));
  let bgNow = null;
  async function showYard() {
    const name = `${home}_${season()}`, box = $("mm-bg");
    if (!box || bgNow === name) return;
    bgNow = name;
    const src = await picture(name), img = new Image();
    img.alt = ""; img.className = "mm-yard";
    img.onload = () => {
      if (bgNow !== name) return;
      const first = !box.querySelector(".mm-yard");           // первая картинка стоит сразу, следующая (переехал) проявляется поверх
      if (first) img.classList.add("on");
      box.appendChild(img); place();
      if (first) return;
      requestAnimationFrame(() => requestAnimationFrame(() => img.classList.add("on")));
      setTimeout(() => box.querySelectorAll(".mm-yard").forEach(o => { if (o !== img) o.remove(); }), 900);
    };
    img.onerror = () => { if (bgNow === name) bgNow = null; };
    img.src = src;
  }

  // ================= раскладка: где машина, где горизонт =================
  let L = null;                            // null, пока меню ни разу не открывали: размеров ещё нет
  function layout() {
    const box = $("screen-menu"), W = box ? box.clientWidth : 0, H = box ? box.clientHeight : 0;
    if (!W || !H) return null;
    // ступень плотности: высокий телефон, обычный, маленький
    const cs = getComputedStyle(box), room = H - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom), size = room >= 690 ? "" : room >= 600 ? "mm-s" : room >= 520 ? "mm-xs" : "mm-xxs";
    if (box.dataset.size !== size) { box.classList.remove("mm-s", "mm-xs", "mm-xxs"); if (size) box.classList.add(size); box.dataset.size = size; }
    const top0 = box.getBoundingClientRect().top, rel = r => (r.top - top0) * (H / (box.getBoundingClientRect().height || H));
    const k = H / (box.getBoundingClientRect().height || H);
    const left0 = box.getBoundingClientRect().left;
    let rails = 0, gap = W / 2;             // низ боковых кнопок и сколько места от середины до них
    box.querySelectorAll(".mm-rail > :not(.ul-hide)").forEach(e => { const r = e.getBoundingClientRect(); if (!r.height) return; rails = Math.max(rails, (r.bottom - top0) * k); gap = Math.min(gap, Math.max(W / 2 - (r.right - left0) * k, (r.left - left0) * k - W / 2)); });
    const bar = box.querySelector(".mm-top").getBoundingClientRect(), chip = box.querySelector(".mm-live").getBoundingClientRect(), barY = (bar.bottom - top0) * k, sky = (Math.max(bar.bottom, chip.bottom) - top0) * k + 8, life = rel($("menu-life").getBoundingClientRect());
    rails = Math.max(rails, barY + 8);
    const b = frameBox || {x0: -.217, x1: .217, y0: -.012, y1: .158}, wide = b.x1 - b.x0, tall = b.y1 - b.y0, line = life - 6;
    const f = Math.min(W * P.k / wide, Math.max(80, line - rails - 4) / tall);
    // фон: тот же «зум», что у машины, но вывеска остаётся ниже плашек и между боковыми кнопками, а по краям нет пустоты; на низком экране ещё и опускаем
    let s = Math.max(f / P.f, W / P.w, line / P.line);
    const up = P.line - HOMES[home].sign;
    s = Math.max(W / P.w, line / P.line, Math.min(s, (line - sky) / up, (gap - 6) / P.half));
    const low = Math.max(0, Math.min(46, sky - (line - up * s)));
    const carTop = line - tall * f, y0 = Math.max(0, Math.floor(carTop - tall * f * .22 - 10)), y1 = Math.min(H, Math.ceil(line + tall * f * .72 + 8));
    return L = {W, H, f, s, line, low, hy: line - b.y1 * f, cx: W / 2 - f * (b.x0 + b.x1) / 2, y0, h: y1 - y0};
  }
  function place() {
    if (!L) return;
    const box = $("mm-bg");
    box.querySelectorAll(".mm-yard").forEach(i => {
      i.style.width = `${P.w * L.s}px`; i.style.height = `${P.h * L.s}px`;
      i.style.left = `${L.W / 2 - P.w * L.s / 2}px`; i.style.top = `${L.line - P.line * L.s + L.low}px`;
    });
  }

  // ================= 3D: машина, её тень и отражение =================
  const NOISE = `
    float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
    float fbm(vec2 p) { float a = .5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= .5; } return s; }`;
  // та же «плёнка», что и у картинки фона: экспозиция, тональная кривая, насыщенность
  const GRADE = `vec3 grade(vec3 c) { c *= 1.55; c = clamp((c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14), 0.0, 1.0); c = pow(c, vec3(.4545)); return mix(vec3(dot(c, vec3(.3, .59, .11))), c, 1.12); }`;
  const CAR_VS = `attribute vec4 aCI; varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId; varying vec3 vLoc;
    void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vPos = wp.xyz; vLoc = position; vNrm = normalize(mat3(modelMatrix) * normal);
      vCol = aCI.rgb; vId = floor(aCI.a * 255.0 + .5); gl_Position = projectionMatrix * viewMatrix * wp; }`;
  const CAR_FS = `
    uniform vec3 uCam, uBody, uKey, uKeyC, uAmb, boxMin, boxMax, boxC; uniform samplerCube uEnv;
    uniform float uPaintRef, uLights, uGlass, uSnow, uH, uLod, uClip; varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId; varying vec3 vLoc;
    ${NOISE} ${GRADE}
    float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
    // отражение двора: луч упирается в стены и землю, поэтому дом стоит на месте, а не «едет» вместе с кузовом
    vec3 envAt(vec3 r, float lod) { vec3 a = (boxMax - vPos) / r, b = (boxMin - vPos) / r, m = max(a, b), d = vPos + r * min(min(m.x, m.y), m.z) - boxC; vec3 c = textureCubeLodEXT(uEnv, vec3(-d.x, d.yz), max(lod, 0.0)).rgb; return c * c * c * 16.0; }
    void main() {
      if (vPos.y < uClip) discard;
      vec3 n = normalize(vNrm); bool inside = !gl_FrontFacing; if (inside) n = -n;
      float id = floor(vId + .5); bool vinyl = id > 127.5 && !inside; if (id > 127.5) id -= 128.0;
      if (inside && uGlass < .5 && id != 40.0) id = 31.0;
      float v = floor(id / 64.0 + .001), b = id - v * 64.0;
      bool paint = v < .5 && (b < 13.5 || b == 27.0 || b == 32.0 || b == 34.0 || b == 36.0);
      bool glass = b == 20.0, chrome = b == 30.0, tire = b == 29.0, head = b == 21.0 || b == 22.0, tail = b == 25.0 || b == 35.0;
      vec3 alb = vCol * vCol, V = normalize(uCam - vPos), r = reflect(-V, n);
      float nv = clamp(dot(n, V), 0.0, 1.0), fr = pow(1.0 - nv, 5.0), ao = mix(.18, 1.0, smoothstep(.0, .62, vPos.y)) * mix(.55, 1.0, n.y * .5 + .5);
      vec3 light = (envAt(n, uLod - 1.6) * 1.15 + uAmb) * ao + uKeyC * max(dot(n, uKey), 0.0), col;
      float spk = pow(max(dot(r, uKey), 0.0), 120.0);
      if (paint || vinyl) {
        float k = uPaintRef > 0.0 ? clamp(luma(vCol) / uPaintRef, .4, 1.25) : 1.0; vec3 base = vinyl ? alb : uBody * k;
        col = base * light * (.55 + .6 * pow(nv, 1.6)) + base * envAt(r, uLod * .42) * .85 * ao;       // краска и металлик под лаком
        col += envAt(r, 0.0) * (.13 + .87 * fr) * mix(.5, 1.0, ao) + spk * uKeyC * .9;                 // лак
      } else if (glass) { col = vec3(.004, .005, .007) + envAt(r, .5) * (.06 + .94 * fr) + spk * uKeyC;
      } else if (chrome) { col = alb * light * .2 + min(envAt(r, 1.6), vec3(2.6)) * mix(vec3(.8), alb * 1.2 + .1, .35) * mix(.4, 1.0, ao);
      } else if (tire) { col = alb * light * .55 + envAt(r, uLod * .7) * .02;
      } else if (head || tail) {
        col = alb * light * .9 + min(envAt(r, 1.2), vec3(3.0)) * (.10 + .6 * fr);
        if (head) col += vec3(9.0, 8.4, 7.4) * uLights * smoothstep(.12, .7, luma(vCol)) * smoothstep(.0, .5, abs(n.x) + .2);
        if (tail) col += vec3(5.0, .16, .06) * uLights * smoothstep(.02, .4, vCol.r);
      } else if (b == 31.0) { col = vec3(.0025);
      } else if (b == 40.0) { col = alb * light * .35;
      } else { col = alb * light * .8 + envAt(r, uLod * .5) * (.03 + .2 * fr); }
      if (uSnow > 0.0 && !inside && !head && uGlass < .5) {
        float ns = vn(vLoc.xz * 5.0) + .5 * vn(vLoc.xz * 17.0) - .75, sn = uSnow * smoothstep(.86, .97, n.y + ns * .05) * smoothstep(.50, .72, vPos.y / uH + ns * .05);
        col = mix(col, vec3(.75, .84, 1.0) * (light * 1.15 + .02), sn * .95);
      }
      gl_FragColor = vec4(grade(col), uGlass > .5 ? clamp(.62 + fr * .4, 0.0, .97) : 1.0);
    }`;
  // земля под машиной: сама она уже на картинке, здесь только то, что меняет машина, — тень, отражение, свет фар
  const GROUND_FS = `
    uniform sampler2D t; uniform mat4 m; uniform vec3 uCam; uniform vec4 uCar; uniform float uRot, uHL, uEdge, uSlush, uLod; uniform vec2 uDir; varying vec3 vPos;
    ${NOISE}
    void main() { vec2 p = vPos.xz; vec3 V = normalize(uCam - vPos); float fr = pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
      float e = abs(p.x + .10 * p.y + sin(p.y * .35) * .3) - 3.0 - .5 * fbm(p * .8), s = smoothstep(-.35, .55, e) * uEdge;
      float slush = uSlush * smoothstep(.46, .66, fbm(p * 1.4 + 4.0) + .18 * smoothstep(1.2, 3.0, abs(p.x))); slush *= 1.0 - smoothstep(.34, .12, abs(abs(p.x + .10 * p.y - .1) - .82)) * .8;
      float wet = 1.0 - clamp(s + slush * .75, 0.0, 1.0);
      float cs = cos(uRot), si = sin(uRot); vec2 l = vec2(cs * p.x - si * p.y, si * p.x + cs * p.y), ee = max(abs(l) - uCar.zw * vec2(.88, .78), 0.0); float sh = exp(-dot(ee, ee) * 6.0);
      vec4 q = m * vec4(p.x, 0.0, p.y, 1.0); vec2 uv = q.xy / q.w, rp = (vec2(fbm(p * 5.0), fbm(p * 5.0 + 7.0)) - .47) * vec2(.012, .036);
      vec4 rf = vec4(0.0); for (int i = -2; i <= 2; i++) rf += texture2D(t, uv + rp + vec2(0.0, float(i) * .009), 1.2 + uLod) * .2;
      float k = sqrt(mix(.10, .85, fr)) * mix(.16, 1.0, wet);
      float fw = dot(p, uDir), sd = abs(dot(p, vec2(-uDir.y, uDir.x))), hl = uHL * smoothstep(2.0, 3.0, fw) * exp(-max(fw - 2.4, 0.0) * .34) * smoothstep(1.7 + .3 * fw, .2, sd);
      float dark = 1.0 - pow(1.0 - .93 * sh, .4545), cover = 1.0 - (1.0 - dark) * (1.0 - rf.a * mix(.14, .80, wet));
      float rim = smoothstep(6.6, 4.6, abs(p.x)) * smoothstep(-4.2, -3.0, p.y);
      gl_FragColor = vec4(rf.rgb * k * (1.0 - sh * .55) + vec3(1.0, .90, .74) * hl * mix(.30, .10, wet), cover) * rim; }`;

  const lin = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || "") || [0, "23262e"], n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => Math.pow(v / 255, 2.2)); };

  // шесть сторон двора в ряд → кубическая карта. Размытые уровни считаем сами: по сжатой яркости видеокарта усреднила бы неверно
  async function envCube(T, name) {
    const buf = await Assets.keep(`menu/${name}_env.webp`), url = URL.createObjectURL(new Blob([buf], {type: "image/webp"})), img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const N = img.naturalHeight, c = document.createElement("canvas"); c.width = N * 6; c.height = N;
    const x = c.getContext("2d", {willReadFrequently: true}); x.drawImage(img, 0, 0); URL.revokeObjectURL(url);
    const dec = new Float32Array(256); for (let i = 0; i < 256; i++) dec[i] = Math.pow(i / 255, 3);
    const levels = [];
    for (let f = 0; f < 6; f++) {
      const d = x.getImageData(f * N, 0, N, N).data; let cur = new Float32Array(N * N * 3);
      for (let i = 0, j = 0; i < d.length; i += 4) { cur[j++] = dec[d[i]]; cur[j++] = dec[d[i + 1]]; cur[j++] = dec[d[i + 2]]; }
      for (let n = N, l = 0; ; n >>= 1, l++) {
        const out = new Uint8Array(n * n * 4); for (let i = 0, j = 0; j < cur.length; i += 4) { out[i] = 255 * Math.cbrt(cur[j++]) + .5; out[i + 1] = 255 * Math.cbrt(cur[j++]) + .5; out[i + 2] = 255 * Math.cbrt(cur[j++]) + .5; out[i + 3] = 255; }
        (levels[l] = levels[l] || [])[f] = {n, data: out};
        if (n === 1) break;
        const h = n >> 1, nx = new Float32Array(h * h * 3);
        for (let v = 0; v < h; v++) for (let u = 0; u < h; u++) for (let z = 0; z < 3; z++) { const a = (v * 2 * n + u * 2) * 3 + z, b = a + n * 3; nx[(v * h + u) * 3 + z] = (cur[a] + cur[a + 3] + cur[b] + cur[b + 3]) / 4; }
        cur = nx;
      }
    }
    const face = q => new T.DataTexture(q.data, q.n, q.n, T.RGBAFormat), t = new T.CubeTexture(levels[0].map(face));
    t.mipmaps = levels.slice(1).map(l => ({image: l.map(q => ({image: q}))}));
    l2(levels); t.format = T.RGBAFormat; t.generateMipmaps = false; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.flipY = false; t.needsUpdate = true;
    t.userData = {lod: Math.log2(N)};
    return t;
  }
  function l2(levels) { levels.forEach(l => l.forEach(q => { q.width = q.height = q.n; })); }

  function loadThree() {
    return window.THREE ? Promise.resolve() : loadThree.p || (loadThree.p = new Promise((ok, no) => {
      const s = document.createElement("script"); s.src = Assets.url("vendor/three.min.js"); s.onload = ok; s.onerror = () => { loadThree.p = null; no(new Error("3D не загрузился")); }; document.head.appendChild(s);
    }));
  }

  function build() {
    const T = window.THREE, cv = $("menu-car-cv"), V3 = (x, y, z) => new T.Vector3(x, y, z);
    const R = new T.WebGLRenderer({canvas: cv, antialias: true, alpha: true}); R.setClearColor(0x000000, 0); R.autoClear = false;
    const scene = new T.Scene(), cam = new T.PerspectiveCamera(), vcam = new T.PerspectiveCamera(); cam.position.set(0, P.eye, P.dist); cam.lookAt(0, P.eye, 0); cam.updateMatrixWorld();
    // камера под землёй, вверх ногами: видит машину такой, какой она отражается
    vcam.position.set(0, -P.eye, P.dist); vcam.up.set(0, -1, 0); vcam.lookAt(0, -P.eye, 0); vcam.updateMatrixWorld(); vcam.matrixWorldInverse.copy(vcam.matrixWorld).invert();
    const gl2 = R.capabilities.isWebGL2;            // на старых iPhone размытых уровней у такой картинки не бывает
    const mir = new T.WebGLRenderTarget(4, 4, {minFilter: gl2 ? T.LinearMipmapLinearFilter : T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, generateMipmaps: gl2});
    const U = {uEnv: {value: null}, boxMin: {value: V3(-24, 0, -34)}, boxMax: {value: V3(24, 22, 26)}, boxC: {value: V3(0, 1.1, 0)}, uCam: {value: cam.position.clone()}, uKey: {value: V3(2.35, 4.9, -5.2).normalize()}, uKeyC: {value: V3(.65, .41, .20)},
               uAmb: {value: V3(.02, .024, .05)}, uLod: {value: 8}, uClip: {value: -9}, uLights: {value: .3}, uSnow: {value: 0}, uBody: {value: V3(.02, .02, .03)}, uPaintRef: {value: 0}, uH: {value: 1.4}};
    const mat = gl => new T.ShaderMaterial({uniforms: {...U, uGlass: {value: gl ? 1 : 0}}, vertexShader: CAR_VS, fragmentShader: CAR_FS, side: T.DoubleSide, transparent: gl, depthWrite: !gl, extensions: {shaderTextureLOD: true}});
    const mBody = mat(false), mGlass = mat(true), car = new T.Group(); scene.add(car);
    const gU = {t: {value: mir.texture}, m: {value: new T.Matrix4()}, uCam: U.uCam, uCar: {value: new T.Vector4(0, 0, 2.3, .9)}, uRot: {value: 0}, uHL: {value: 1}, uEdge: {value: 1}, uSlush: {value: 1}, uLod: {value: 0}, uDir: {value: new T.Vector2(1, 0)}};
    const ground = new T.Mesh(new T.PlaneGeometry(14, 12), new T.ShaderMaterial({uniforms: gU, vertexShader: `varying vec3 vPos; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vPos = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`, fragmentShader: GROUND_FS,
      transparent: false, depthWrite: false, depthTest: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor}));
    ground.rotation.x = -Math.PI / 2; ground.position.set(0, 0, 2.2); ground.renderOrder = -5; scene.add(ground);        // не transparent: такие рисуются после кузова и легли бы тенью на колёса
    // сияние фар: прибавляется к картинке, прозрачность холста не трогает
    const gc = document.createElement("canvas"); gc.width = gc.height = 128; { const x = gc.getContext("2d"), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(.14, "rgba(255,255,255,.62)"); g.addColorStop(.32, "rgba(255,255,255,.27)"); g.addColorStop(.6, "rgba(255,255,255,.07)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }
    const gt = new T.CanvasTexture(gc), glows = [];
    const glow = (p, col, s, dir) => { const g = new T.Sprite(new T.SpriteMaterial({map: gt, color: col, transparent: true, depthWrite: false, depthTest: false, blending: T.CustomBlending, blendSrc: T.SrcAlphaFactor, blendDst: T.OneFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor})); g.position.set(p[0] + dir * .06, p[1], p[2]); g.userData = {s, dir}; g.renderOrder = 6; car.add(g); glows.push(g); };
    let d = null, body = null, glass = null, plates = [], W = 0, H = 0, pr = 1, yaw = YAW, lights = 1;

    const isGlass = id => id % 64 === 20 && id < 64;
    function setModel(m) {
      if (d === m) return;
      [body, glass].forEach(o => { if (o) { car.remove(o); o.geometry.dispose(); } }); glows.splice(0).forEach(g => { car.remove(g); g.material.dispose(); });
      d = m; const q = d.meta || {}, z = q.dims || [4.72, 1.43, 1.8];
      body = new T.Mesh(CarModel.geometryOf(T, d, id => !isGlass(id)), mBody); glass = new T.Mesh(CarModel.geometryOf(T, d, id => isGlass(id)), mGlass); glass.renderOrder = 3; car.add(body, glass);
      U.uPaintRef.value = q.paintRef || 0; U.uH.value = z[1]; gU.uCar.value.set(0, 0, z[0] / 2, z[2] / 2 * .9);
      lamps([21, 22], 1, q.heads || [[z[0] / 2 - .08, .6, -.56], [z[0] / 2 - .08, .6, .56]]).forEach(p => glow(p, 0xffe6c4, 1.75, 1)); lamps([25, 35], -1, q.tails || [[-z[0] / 2 + .08, .78, -.6], [-z[0] / 2 + .08, .78, .6]]).forEach(p => glow(p, 0xff3a22, 1.15, -1));
      box();
    }
    // где у модели фары: середина стёкол каждой стороны. Не нашлись — по месту из файла модели
    function lamps(ids, dir, spare) {
      const c = [[0, 0, 0, 0], [0, 0, 0, 0]], end = ((d.meta && d.meta.dims && d.meta.dims[0]) || 4.72) * .28;
      for (let t = 0; t < d.tid.length; t++) if (ids.includes(d.tid[t])) { const a = d.idx[t * 3] * 3, x = d.pos[a], q = c[d.pos[a + 2] < 0 ? 0 : 1]; if (x * dir < end) continue; q[0] += x; q[1] += d.pos[a + 1]; q[2] += d.pos[a + 2]; q[3]++; }
      return c.map((q, i) => q[3] > 5 ? [q[0] / q[3], q[1] / q[3], q[2] / q[3]] : spare[i] || spare[0]);
    }
    // рамка машины в «родном» ракурсе: по ней считаем размер на экране
    const pts = () => { const z = (d.meta && d.meta.dims) || [4.72, 1.43, 1.8], own = d.meta && d.meta.pts, o = []; for (const a of [-.32, .32]) for (const b of [-.47, .47]) o.push([z[0] * a + (a > 0 ? .30 : -.30), 0, z[2] * b]);     // колёса на земле
      if (own && own.length > 7) return o.concat(own); for (const a of [-.5, .5]) for (const b of [-.42, .42]) for (const h of [0, .55, .97]) o.push([z[0] * a * (h > .9 ? .45 : 1), z[1] * h, z[2] * b]); return o; };
    function box() {
      const c = Math.cos(YAW), s = Math.sin(YAW), b = {x0: 9, x1: -9, y0: 9, y1: -9};
      for (const p of pts()) { const x = p[0] * c + p[2] * s, z = -p[0] * s + p[2] * c, k = 1 / (P.dist - z), u = x * k, v = (P.eye - p[1]) * k; b.x0 = Math.min(b.x0, u); b.x1 = Math.max(b.x1, u); b.y0 = Math.min(b.y0, v); b.y1 = Math.max(b.y1, v); }
      frameBox = b;
    }
    let hung = null;
    function setPlate(txt) {
      if (hung && hung[0] === txt && hung[1] === d) return;
      hung = [txt, d];
      plates.splice(0).forEach(m => { car.remove(m); m.material.uniforms.map.value.dispose(); m.material.dispose(); m.geometry.dispose(); });
      const c = txt && d ? CarModel.plateCanvas(txt) : null; if (!c) return;
      CarModel.platesOf(d).forEach(sp => {
        const t = new T.CanvasTexture(c); t.anisotropy = 8;
        const m = new T.Mesh(new T.PlaneGeometry(CarModel.PLATE[0], CarModel.PLATE[1]), new T.ShaderMaterial({uniforms: {map: {value: t}}, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3600, vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
          fragmentShader: `uniform sampler2D map; varying vec2 vUv; ${GRADE} void main() { gl_FragColor = vec4(grade(texture2D(map, vUv).rgb * .42), 1.0); }`}));
        m.position.set(sp[0] + (sp[3] > 0 ? .012 : -.012), sp[1], sp[2]); m.rotation.y = sp[3] > 0 ? Math.PI / 2 : -Math.PI / 2; car.add(m); plates.push(m);
      });
    }
    function size(k) {
      const p = Math.min(k || 2.5, window.devicePixelRatio || 1), w = L.W, h = L.h;
      if (W !== w || H !== h || pr !== p) { W = w; H = h; pr = p; R.setPixelRatio(pr); R.setSize(W, H, false); mir.setSize(Math.max(8, Math.round(W * Math.min(pr, 2) * .6)), Math.max(8, Math.round(H * Math.min(pr, 2) * .6))); }
      cv.style.top = `${L.y0}px`; cv.style.width = `${W}px`; cv.style.height = `${H}px`;
      const n = .5, q = n / L.f; cam.projectionMatrix.makePerspective(-L.cx * q, (W - L.cx) * q, (L.hy - L.y0) * q, (L.hy - L.y0 - H) * q, n, 60); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); vcam.projectionMatrix.copy(cam.projectionMatrix); vcam.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
      gU.m.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
      gU.uLod.value = Math.max(0, Math.log2(mir.width / 520));
    }
    function render(k) {
      if (!d || !L || !U.uEnv.value) return false;
      size(k); car.rotation.y = yaw; car.updateMatrixWorld(true);
      const hm = HOMES[home], c = Math.cos(yaw), s = -Math.sin(yaw);
      U.uLights.value = .3 * lights; gU.uRot.value = -yaw; gU.uDir.value.set(c, s); gU.uHL.value = Math.min(1.6, lights);
      glows.forEach(g => { const face = Math.max(0, s * g.userData.dir * .92 + .08), a = g.userData.s * (.35 + .65 * face); g.visible = face > .04; g.scale.set(a, a, 1); g.material.opacity = Math.min(1, face * 1.15) * Math.min(1.35, lights) * .74; });
      // отражение
      glows.forEach(g => { g.layers.set(1); }); ground.layers.set(1); vcam.layers.set(0); cam.layers.enable(1);
      U.uCam.value.set(0, -P.eye, P.dist); U.uClip.value = .004; R.setRenderTarget(mir); R.clear(); R.render(scene, vcam);
      U.uCam.value.set(0, P.eye, P.dist); U.uClip.value = -9; R.setRenderTarget(null); R.clear(); R.render(scene, cam);
      return true;
    }
    function setHome(name, env) {
      const h = HOMES[name], warm = season() === "summer"; if (U.uEnv.value && U.uEnv.value !== env) U.uEnv.value.dispose();
      U.uEnv.value = env; U.uLod.value = env.userData.lod; const a = h.amb || 1; U.uAmb.value.set(.02 * a, .024 * a, .05 * a);
      const k = h.key || 1; U.uKeyC.value.set(.65 * k, .41 * k, .20 * k); U.uSnow.value = warm ? 0 : h.snow; gU.uEdge.value = warm ? 0 : h.edge; gU.uSlush.value = warm ? 0 : h.slush;
      U.boxMin.value.z = {dorm: -34, room: -32, flat: -34, house: -24}[name] || -60;
    }
    // заранее, пока идёт заставка: собрать шейдеры и залить модель в видеокарту, чтобы вход в игру не дёрнулся
    function warm() { R.setSize(4, 4, false); W = H = 0; [cam, vcam].forEach(c => c.projectionMatrix.makePerspective(-.1, .1, .1, -.1, .5, 60)); car.rotation.y = yaw; ground.layers.set(1); cam.layers.enable(1); R.setRenderTarget(null); R.clear(); R.render(scene, cam); }
    return {T, R, car, warm, setModel, setPlate, setHome, render, setColor: hex => U.uBody.value.set(...lin(hex)), get yaw() { return yaw; }, set yaw(v) { yaw = v; }, get lights() { return lights; }, set lights(v) { lights = v; }, get model() { return d; }};
  }

  // ================= собираем =================
  let job = 0, envName = null, shown = false, fails = 0;
  const ready = () => R3 && R3.model && envName === `${home}_${season()}` && modelUrl === CarModel.urlFor(want.car);
  async function refresh() {
    if (failed) return;
    const my = ++job, name = `${home}_${season()}`, url = CarModel.urlFor(want.car);
    try {
      const [d] = await Promise.all([modelUrl === url && model ? model : CarModel.fetchModel(url).catch(() => CarModel.fetchModel(CarModel.URL)), loadThree()]);
      if (my !== job) return;
      if (!R3) R3 = build();
      if (envName !== name) { const env = await envCube(R3.T, name); if (my !== job) return; R3.setHome(home, env); envName = name; }
      model = d; modelUrl = url; R3.setModel(d);
      if (on) draw(); else { R3.setColor(want.color); R3.setPlate(want.plate); R3.warm(); }
    } catch (e) { console.error(e); if (!R3 && window.THREE) { if (++fails > 2) failed = true; else { newCanvas(); if (on) setTimeout(() => on && !R3 && refresh(), 900 * fails); } } }
  }
  function draw() {
    R3.setColor(want.color); R3.setPlate(want.plate);
    layout(); place(); if (!act) R3.render();
    if (shown) return;
    shown = true; $("menu-car-cv").classList.add("on"); if (!calm()) arrive();
  }
  let soon = 0;
  const later = () => { clearTimeout(soon); if (!parked) soon = setTimeout(refresh, 0); };
  // Открывается другая большая 3D-сцена: отдаём видеопамять. Слабый телефон две сцены сразу не держит и закрывает игру. Вернёмся в меню — соберём заново
  let parked = false;
  function park() {
    if (on) return;
    parked = true; clearTimeout(soon); job++; if (!R3) return;
    const cv = $("menu-car-cv"), gl = cv.getContext("webgl2") || cv.getContext("webgl"), x = gl && gl.getExtension("WEBGL_lose_context");
    newCanvas(); cv.dataset.old = 1; if (x) x.loseContext();
  }

  // ================= движение: появление, палец, фары =================
  let raf = 0, act = null, vel = 0, drag = null, idle = 0, slow = 0;
  function step(now) {
    raf = 0;
    if (!on || !R3 || !act) return;
    const go = act(now), t0 = performance.now();
    R3.render(slow > 5 ? 1.4 : 0);
    if (performance.now() - t0 > 34) slow++;                 // телефону тяжело — в движении рисуем мельче
    if (go) raf = requestAnimationFrame(step); else { act = null; if (slow > 5) R3.render(); }
  }
  const run = fn => { act = fn; if (!raf) raf = requestAnimationFrame(step); };
  const ease = k => 1 - Math.pow(1 - k, 3);
  function arrive() { const t0 = performance.now(); run(now => { const k = Math.min(1, (now - t0) / 1100); R3.yaw = YAW + .42 * (1 - ease(k)); R3.lights = k < .35 ? 0 : k < .45 ? 1.4 : k < .52 ? .2 : 1; return k < 1; }); }
  function home_() {                                        // крутили и отпустили: машина сама встаёт как стояла
    const from = R3.yaw, to = YAW + Math.round((from - YAW) / (Math.PI * 2)) * Math.PI * 2, t0 = performance.now(), T = 700 + Math.abs(to - from) * 420;
    run(now => { const k = Math.min(1, (now - t0) / T), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; R3.yaw = from + (to - from) * e; if (k >= 1) R3.yaw = YAW; return k < 1; });
  }
  function blink() { const t0 = performance.now(); run(now => { const t = now - t0; R3.lights = t < 90 ? 2.6 : t < 190 ? .1 : t < 300 ? 2.6 : t < 420 ? .1 : 1; return t < 420; }); }
  function hands() {
    const g = $("mm-grab"); if (!g || g.dataset.on) return; g.dataset.on = 1;
    g.addEventListener("pointerdown", e => { if (!R3 || !R3.model) return; drag = {x: e.clientX, y: e.clientY, last: e.clientX, t: performance.now(), moved: false}; vel = 0; clearTimeout(idle); try { g.setPointerCapture(e.pointerId); } catch (x) {} });
    g.addEventListener("pointermove", e => {
      if (!drag) return;
      const dx = e.clientX - drag.last; drag.last = e.clientX;
      if (!drag.moved && Math.abs(e.clientX - drag.x) < 6) return;
      drag.moved = true; vel = vel * .6 + dx * .0085 * .4; R3.yaw += dx * .0085; R3.lights = 1; run(() => false);
    });
    const up = () => {
      if (!drag) return; const d = drag; drag = null;
      if (!d.moved) { if (performance.now() - d.t < 400) { blink(); try { haptic("light"); } catch (e) {} } return; }
      if (Math.abs(vel) > .004 && !calm()) run(() => { vel *= .95; R3.yaw += vel; return Math.abs(vel) > .0012; });
      idle = setTimeout(() => { if (on && !drag) home_(); }, REST);
    };
    g.addEventListener("pointerup", up); g.addEventListener("pointercancel", up);
  }

  // ================= снаружи =================
  let watched = false;
  function watch() {
    if (watched) return; watched = true;
    const box = $("screen-menu"); hands();
    if (window.ResizeObserver) { let t = 0; new ResizeObserver(() => { clearTimeout(t); t = setTimeout(relayout, 30); }).observe(box); } else addEventListener("resize", () => relayout());
    guard();
    document.addEventListener("visibilitychange", () => { if (on && !document.hidden && !R3) later(); });
  }
  // Телефон отобрал видеокарту (игру свернули, рядом открылась тяжёлая сцена) — берём чистый холст и собираем машину заново
  function newCanvas() {
    const old = $("menu-car-cv"), cv = old.cloneNode(false);
    cv.classList.remove("on"); old.replaceWith(cv); guard();
    R3 = null; envName = null; shown = false; if (raf) cancelAnimationFrame(raf); raf = 0; act = null; drag = null;
  }
  function guard() { const cv = $("menu-car-cv"); cv.addEventListener("webglcontextlost", () => { if (cv.dataset.old) return; newCanvas(); if (on && !document.hidden) later(); }, {once: true}); }
  function relayout() {
    if (!on) return;
    const was = JSON.stringify(L); layout(); place();
    if (JSON.stringify(L) !== was && R3 && R3.model && !act) R3.render();
  }
  function start() {
    on = true; parked = false; watch(); layout(); place(); showYard();
    if (ready()) { R3.yaw = YAW; R3.lights = 1; draw(); } else refresh();
  }
  function stop() { on = false; clearTimeout(idle); if (raf) cancelAnimationFrame(raf); raf = 0; act = null; drag = null; }
  function setHome(key) { const k = HOMES[key] ? key : "dorm"; mem(k); if (k === home) return; home = k; showYard(); if (on) { layout(); place(); } later(); }
  const same = (a, b) => (a && CarModel.urlFor(a)) === (b && CarModel.urlFor(b));
  function setCar(c) { const s = same(c, want.car); want.car = c || null; if (!s || !ready()) later(); }
  function setColor(h) { if (want.color === (h || null)) return; want.color = h || null; if (R3 && R3.model && on) { R3.setColor(want.color); if (!act) R3.render(); } }
  function setPlate(t) { if (want.plate === (t || null)) return; want.plate = t || null; if (R3 && R3.model && on) { R3.setPlate(want.plate); if (!act) R3.render(); } }
  // пока идёт заставка — заранее берём картинку двора: меню откроется сразу с ней
  showYard();
  return {start, stop, park, setHome, setCar, setColor, setPlate, relayout, season, HOMES, get debug() { return {L, home, R3, frameBox, want}; }};
})();
