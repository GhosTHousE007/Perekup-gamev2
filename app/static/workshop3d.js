// Бета-мастерская: машина игрока в 3D на белом фоне, в своём цвете, со всеми косяками.
window.Workshop3D = (() => {
const PID = {hood:1, roof:2, trunk:3, fbumper:4, rbumper:5, fl_fender:6, fr_fender:7, fl_door:8, fr_door:9, rl_door:10, rr_door:11, rl_fender:12, rr_fender:13};
const KEY_BY_ID = Object.fromEntries(Object.entries(PID).map(([k, v]) => [v, k]));
const NAMES = {hood:"Капот", roof:"Крыша", trunk:"Крышка багажника", fbumper:"Передний бампер", rbumper:"Задний бампер",
  fl_fender:"Переднее левое крыло", fr_fender:"Переднее правое крыло", fl_door:"Передняя левая дверь", fr_door:"Передняя правая дверь",
  rl_door:"Задняя левая дверь", rr_door:"Задняя правая дверь", rl_fender:"Заднее левое крыло", rr_fender:"Заднее правое крыло"};
const OTHER = {20:"Стекло", 21:"Фара", 22:"Фара", 23:"Решётка", 24:"Ноздри", 25:"Фонарь", 26:"Номер", 27:"Порог", 28:"Уплотнитель", 29:"Шина", 30:"Диск", 31:"Арка", 32:"Зеркало", 33:"Панель фар", 34:"Жабо", 35:"Поворотник", 39:"Выхлоп"};
const state = v => v < 180 ? "ok" : v < 500 ? "warn" : "bad";
const STATE_TEXT = {ok:"родная краска", warn:"перекрас", bad:"шпаклёвка"};
const STATE_RGB = {ok:[56,211,154], warn:[255,176,40], bad:[235,60,70]};

let el = null, api = null, loading = null, values = {}, measured = {}, onClose = null;
let stage, cv, hint;

function loadThree() {
  if (window.THREE) return Promise.resolve();
  if (!loading) loading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/static/vendor/three.min.js"; s.onload = resolve; s.onerror = () => { loading = null; reject(new Error("3D не загрузился")); };
    document.head.appendChild(s);
  });
  return loading;
}

function build3D(T) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, smooth = t => t * t * (3 - 2 * t);
  // Размеры в метрах, ориентир — BMW E34: длина 4.72, ширина 1.75, высота 1.41, база 2.76
  const XA = .98, XC = -1.50, XRF = .12, XRR = -.86, XF0 = 2.27, XR0 = -2.33;
  const FA = 1.50, RA = -1.26, WCY = .324, AR = .395;
  const XDF = 1.04, XB = -.02, XDR = -.98;
  const RCF = .14, RCR = .26;
  const f = v => (Number.isInteger(v) ? v.toFixed(1) : String(v));

  function belt(x) {
    if (x >= XA) { const t = clamp((x - XA) / (XF0 - XA), 0, 1); return .915 - .115 * Math.pow(t, 1.35); }
    if (x >= XC) return lerp(.915, .955, (XA - x) / (XA - XC));
    const t = clamp((XC - x) / (XC - XR0), 0, 1); return .955 + .012 * t;
  }
  const crown = x => x > XA ? lerp(.025, .035, clamp((x - XA) / .5, 0, 1)) : x < XC ? .025 : .012;
  const Wside = y => .875 - .07 * Math.pow(clamp((.34 - y) / .16, 0, 1), 1.6) - .03 * Math.pow(clamp((y - .60) / .32, 0, 1), 1.5);
  const xF = y => XF0 + .02 * clamp((y - .5) / .3, 0, 1);
  function yLow(x) {
    for (const ax of [FA, RA]) { const d = Math.abs(x - ax); if (d < AR - 1e-6) return WCY + Math.sqrt(AR * AR - d * d); }
    return .18;
  }
  function hermite(P, x) {
    if (x <= P[0][0]) return P[0][1];
    if (x >= P[P.length - 1][0]) return P[P.length - 1][1];
    let i = 0; while (x > P[i + 1][0]) i++;
    const m = k => k <= 0 ? (P[1][1] - P[0][1]) / (P[1][0] - P[0][0]) : k >= P.length - 1 ? (P[k][1] - P[k - 1][1]) / (P[k][0] - P[k - 1][0]) : (P[k + 1][1] - P[k - 1][1]) / (P[k + 1][0] - P[k - 1][0]);
    const [x0, y0] = P[i], [x1, y1] = P[i + 1], h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m(i) + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m(i + 1);
  }
  // профиль крыши по центру: лобовое — крыша — заднее стекло
  const HC = [[XC, belt(XC) - .006], [-1.22, 1.17], [XRR, 1.375], [-.37, 1.408], [XRF, 1.385], [.55, 1.19], [XA, belt(XA) - .006]];
  const hTop = x => x > XRF ? .065 * (1 - smooth(clamp((x - XRF) / (XA - XRF), 0, 1))) : x < XRR ? .065 * (1 - smooth(clamp((XRR - x) / (XRR - XC), 0, 1))) : .065;
  const WgT = x => x > XRF ? lerp(.615, .78, smooth(clamp((x - XRF) / (XA - XRF), 0, 1))) : x < XRR ? lerp(.615, .775, smooth(clamp((XRR - x) / (XRR - XC), 0, 1))) : .615;

  // ---------- геометрия ----------
  function geoFrom(pos, par, idx) {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setAttribute("aPar", new T.Float32BufferAttribute(par, 2));
    g.setIndex(idx);
    return g;
  }
  function grid(cols, rows, fn) {
    const pos = [], par = [], idx = [];
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const v = fn(i, j); pos.push(v.p[0], v.p[1], v.p[2]); par.push(...(v.par || [0, 0])); }
    for (let i = 0; i < cols - 1; i++) for (let j = 0; j < rows - 1; j++) { const a = i * rows + j, b = a + rows, c = b + 1, d = a + 1; idx.push(a, b, d, b, c, d); }
    return geoFrom(pos, par, idx);
  }
  function fan(ring) {
    const c = [0, 0, 0]; ring.forEach(v => { c[0] += v.p[0]; c[1] += v.p[1]; c[2] += v.p[2]; }); c.forEach((_, i) => c[i] /= ring.length);
    const pos = [...c], par = [0, 0], idx = [];
    ring.forEach(v => { pos.push(...v.p); par.push(0, 0); });
    for (let i = 1; i < ring.length; i++) idx.push(0, i, i + 1);
    idx.push(0, ring.length, 1);
    return geoFrom(pos, par, idx);
  }
  function ensurePar(g) {
    if (!g.attributes.aPar) g.setAttribute("aPar", new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    return g;
  }
  function orient(g, probe, dir) {   // внешние нормали наружу
    ensurePar(g); g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal; let best = 1e9, bi = 0;
    for (let i = 0; i < p.count; i++) { const d = (p.getX(i) - probe[0]) ** 2 + (p.getY(i) - probe[1]) ** 2 + (p.getZ(i) - probe[2]) ** 2; if (d < best) { best = d; bi = i; } }
    if (n.getX(bi) * dir[0] + n.getY(bi) * dir[1] + n.getZ(bi) * dir[2] < 0) {
      const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
      g.index.needsUpdate = true; g.computeVertexNormals();
    }
    return g;
  }

  // --- нижняя часть кузова: борта, капот, багажник (лофт по станциям) ---
  const NS = 16, NT = 20, NH = NS + NT;
  const stations = [];
  for (let i = 0; i < 16; i++) { const phi = Math.PI / 2 * (1 - i / 16); stations.push({t: "r", phi, xa: XR0 + RCR - RCR * Math.sin(phi)}); }
  {
    const xs = new Set(), x0 = XR0 + RCR, x1 = XF0 - RCF, n = Math.round((x1 - x0) / .025);
    for (let i = 0; i <= n; i++) xs.add(+lerp(x0, x1, i / n).toFixed(4));
    for (const ax of [FA, RA]) {
      for (let a = 0; a <= 180; a += 5) xs.add(+(ax + AR * Math.cos(a * Math.PI / 180)).toFixed(4));
      xs.add(+(ax + AR - .0015).toFixed(4)); xs.add(+(ax - AR + .0015).toFixed(4));
    }
    [...xs].sort((a, b) => a - b).forEach(x => stations.push({t: "m", xa: x}));
  }
  for (let i = 1; i <= 12; i++) { const phi = Math.PI / 2 * i / 12; stations.push({t: "f", phi, xa: XF0 - RCF + RCF * Math.sin(phi)}); }

  function bodyPoint(st, k, sg) {
    const xa = st.xa, yl = yLow(xa), ys = belt(xa) - .03, h = .03 + crown(xa), Wt = Wside(ys);
    let y, z, px;
    if (k <= NS) { const t = k / NS; y = lerp(yl, ys, t); z = Wside(y); px = 2 - t; }
    else { const u = Math.pow((k - NS) / NT, 1.7), zf = 1 - u; y = ys + h * Math.pow(1 - zf ** 4, .25); z = Wt * zf; px = zf; }
    let x = xa, red = 0;
    if (st.t === "f") { x = xF(y) - RCF + RCF * Math.sin(st.phi); red = RCF * (1 - Math.cos(st.phi)); }
    else if (st.t === "r") { x = XR0 + RCR - RCR * Math.sin(st.phi); red = RCR * (1 - Math.cos(st.phi)); }
    z = k <= NS ? z - red : z * (1 - red / Wt);
    return {p: [x, y, sg * z], par: [px, 0]};
  }
  const secPoint = (st, j) => j <= NH ? bodyPoint(st, j, -1) : bodyPoint(st, 2 * NH - j, 1);
  const bodyGeo = orient(grid(stations.length, 2 * NH + 1, (i, j) => secPoint(stations[i], j)), [.5, .6, .875], [0, 0, 1]);
  const ring = st => Array.from({length: 2 * NH + 1}, (_, j) => secPoint(st, j));
  const frontGeo = orient(fan(ring(stations[stations.length - 1])), [2.29, .66, 0], [1, 0, 0]);
  const rearGeo = orient(fan(ring(stations[0])), [-2.33, .7, 0], [-1, 0, 0]);

  // --- салон: стойки, стёкла, крыша ---
  const NSg = 10, NTg = 18, NHg = NSg + NTg;
  const ghX = []; { const n = Math.round((XA - XC) / .02); for (let i = 0; i <= n; i++) ghX.push(lerp(XC, XA, i / n)); }
  function ghPoint(x, k, sg) {
    const yb = belt(x) - .012, Hc = Math.max(hermite(HC, x), yb), ht = Math.min(hTop(x), Hc - yb), yr = Hc - ht, Wt = WgT(x), Wb = .80;
    let y, z, par;
    if (k <= NSg) { const t = k / NSg; y = lerp(yb, yr, t); z = lerp(Wb, Wt, t) + .018 * t * (1 - t); par = [2 - t, yr - y]; }
    else { const u = Math.pow((k - NSg) / NTg, 1.6), zf = 1 - u; y = yr + ht * Math.pow(1 - zf ** 4, .25); z = Wt * zf; par = [zf, -1]; }
    return {p: [x, y, sg * z], par};
  }
  const ghGeo = orient(grid(ghX.length, 2 * NHg + 1, (i, j) => j <= NHg ? ghPoint(ghX[i], j, -1) : ghPoint(ghX[i], 2 * NHg - j, 1)), [-.37, 1.408, 0], [0, 1, 0]);

  // --- бамперы: профиль, протянутый вокруг торца ---
  function planPath(xEnd, zh, r, xStart, dir) {
    const P = [], push = (x, z, nx, nz) => P.push({x: dir * x, z, nx: dir * nx, nz}), xc = xEnd - r;
    const nS = Math.max(1, Math.round((xc - xStart) / .05)), nA = 14, nF = 16;
    for (let i = 0; i < nS; i++) push(lerp(xStart, xc, i / nS), -zh, 0, -1);
    for (let i = 0; i <= nA; i++) { const a = -Math.PI / 2 + i / nA * Math.PI / 2; push(xc + r * Math.cos(a), -zh + r + r * Math.sin(a), Math.cos(a), Math.sin(a)); }
    for (let i = 1; i < nF; i++) push(xEnd, lerp(-zh + r, zh - r, i / nF), 1, 0);
    for (let i = 0; i <= nA; i++) { const a = i / nA * Math.PI / 2; push(xc + r * Math.cos(a), zh - r + r * Math.sin(a), Math.cos(a), Math.sin(a)); }
    for (let i = 1; i <= nS; i++) push(lerp(xc, xStart, i / nS), zh, 0, 1);
    return P;
  }
  function sweep(path, prof) {
    const at = (P, j) => { const [d, y] = prof[j % prof.length]; return [P.x + P.nx * d, y, P.z + P.nz * d]; };
    const body = grid(path.length, prof.length + 1, (i, j) => ({p: at(path[i], j)}));
    const capA = fan(prof.map((_, j) => ({p: at(path[0], j)})));
    const capB = fan(prof.map((_, j) => ({p: at(path[path.length - 1], j)})));
    return [body, capA, capB];
  }
  const FBP = [[-.10, .50], [-.045, .508], [-.012, .503], [0, .488], [.003, .468], [.015, .46], [.017, .425], [.015, .39], [.003, .383], [0, .365], [-.008, .30], [-.025, .225], [-.055, .188], [-.10, .18], [-.12, .34]];
  const RBP = [[-.10, .52], [-.045, .528], [-.012, .523], [0, .505], [.003, .478], [.015, .47], [.017, .435], [.015, .40], [.003, .393], [0, .375], [-.008, .30], [-.025, .225], [-.055, .188], [-.10, .18], [-.12, .35]];
  const fb = sweep(planPath(2.355, .885, .24, 1.92, 1), FBP);
  orient(fb[0], [2.372, .425, 0], [1, 0, 0]); orient(fb[1], [1.92, .34, -.85], [-1, 0, 0]); orient(fb[2], [1.92, .34, .85], [-1, 0, 0]);
  const rb = sweep(planPath(2.40, .885, .30, 1.68, -1), RBP);
  orient(rb[0], [-2.417, .435, 0], [-1, 0, 0]); orient(rb[1], [-1.68, .35, -.85], [1, 0, 0]); orient(rb[2], [-1.68, .35, .85], [1, 0, 0]);

  // ---------- шейдеры ----------
  const VS = `
    attribute vec2 aPar;
    varying vec3 vPos; varying vec3 vNrm; varying vec2 vPar;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal); vPar = aPar;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const FS = `
    uniform float uMode, uPart, uFlashId, uFlashT, uPx;
    uniform vec3 uLight, uCam, uWheel, uBody;
    uniform vec4 uTint[14]; uniform vec4 uExtra[12]; uniform float uMiss[14];
    uniform vec4 uDA[12]; uniform vec4 uDB[12]; uniform vec4 uDC[12];
    float h1(float x) { return fract(sin(x * 127.1) * 43758.5453); }
    float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y); }
    float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.07 + 1.3; a *= 0.5; } return s; }
    vec3 rustCol(vec2 q) {
      float m = fbm(q * 3.0 + 2.3);
      vec3 c = mix(vec3(0.33, 0.12, 0.045), vec3(0.76, 0.38, 0.10), smoothstep(0.3, 0.72, m));
      c = mix(c, vec3(0.88, 0.58, 0.24), smoothstep(0.66, 0.85, fbm(q * 7.0 + 9.0)) * 0.55);
      return c;
    }
    varying vec3 vPos; varying vec3 vNrm; varying vec2 vPar;
    const float XA=${f(XA)}, XC=${f(XC)}, XRF=${f(XRF)}, XRR=${f(XRR)}, XF0=${f(XF0)}, XR0=${f(XR0)};
    const float FA=${f(FA)}, RA=${f(RA)}, WCY=${f(WCY)}, AR=${f(AR)}, XDF=${f(XDF)}, XB=${f(XB)}, XDR=${f(XDR)};
    float beltY(float x) {
      if (x >= XA) { float t = clamp((x - XA) / (XF0 - XA), 0.0, 1.0); return 0.915 - 0.115 * pow(t, 1.35); }
      if (x >= XC) return mix(0.915, 0.955, (XA - x) / (XA - XC));
      float t = clamp((XC - x) / (XC - XR0), 0.0, 1.0); return 0.955 + 0.012 * t;
    }
    float sideId(float x, float L) {
      if (x > XDF) return 6.0 + L;
      if (x > XB) return 8.0 + L;
      if (x > XDR) return 10.0 + L;
      return 12.0 + L;
    }
    float rearEdge(float y) {
      if (y < 1.0) return mix(-1.16, -1.215, clamp((y - 0.90) / 0.10, 0.0, 1.0));
      if (y < 1.07) return mix(-1.215, -1.175, (y - 1.0) / 0.07);
      return mix(-1.175, -0.80, clamp((y - 1.07) / 0.265, 0.0, 1.4));
    }
    float sdRB(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }

    vec2 clsBody(vec3 p, vec2 par) {
      float L = p.z < 0.0 ? 0.0 : 1.0; float id; float ld = 1e3;
      if (par.x < 1.0) {
        bool inner = par.x < 0.935;
        if (p.x > XA + 0.06) id = inner ? 1.0 : 6.0 + L;
        else if (p.x > XA) id = inner ? 34.0 : 6.0 + L;
        else if (p.x < XC) id = inner ? 3.0 : 12.0 + L;
        else id = sideId(p.x, L);
      } else {
        id = sideId(p.x, L);
        if (p.y < 0.27 && p.x < FA - AR && p.x > RA + AR) id = 27.0;
        else if (p.y > 0.40 && p.y < 0.46 && p.x > XDR + 0.012 && p.x < XDF - 0.012 && abs(p.x - XB) > 0.012) id += 64.0;
        else if (p.y > 0.795 && p.y < 0.825 && ((p.x > 0.10 && p.x < 0.26) || (p.x > -0.90 && p.x < -0.74))) id += 128.0;
        else if (p.x > 1.10 && p.x < 1.17 && p.y > 0.62 && p.y < 0.645) id = 35.0;
        else if (L > 0.5 && length(vec2(p.x + 1.78, p.y - 0.78)) < 0.065) id += 128.0;
        else if (p.x < -2.10 && p.y > 0.60 && p.y < 0.78) { id = 25.0; ld = min(abs(p.y - 0.66), abs(p.y - 0.72)); }
        if (id < 14.0 && p.x > -2.12 && p.x < 2.16) ld = min(ld, abs(p.y - min(beltY(p.x) - 0.075, 0.84)));
      }
      return vec2(id, ld);
    }
    vec2 clsFront(vec3 p) {
      float az = abs(p.z); float id = 33.0; float ld = 1e3;
      float k = sdRB(vec2(az - 0.09, p.y - 0.652), vec2(0.068, 0.128), 0.04);
      if (k < 0.0) { id = 24.0; if (k < -0.014) ld = min(min(abs(az - 0.06), abs(az - 0.09)), abs(az - 0.12)); }
      else if (az > 0.18 && az < 0.345 && p.y > 0.57 && p.y < 0.745) { id = 23.0; ld = abs(mod(p.y - 0.57 + 0.0175, 0.035) - 0.0175); }
      else if (az > 0.36 && az < 0.725 && p.y > 0.575 && p.y < 0.745) {
        id = 21.0;
        float d1 = length(vec2(az - 0.468, p.y - 0.66)), d2 = length(vec2(az - 0.64, p.y - 0.66));
        if (d1 < 0.07 || d2 < 0.074) id = 22.0;
        ld = min(abs(d1 - 0.035), abs(d2 - 0.038));
      }
      return vec2(id, ld);
    }
    vec2 clsRear(vec3 p) {
      float az = abs(p.z), L = p.z < 0.0 ? 0.0 : 1.0; float id; float ld = 1e3;
      if (p.y > 0.60 && p.y < 0.78 && az > 0.30) { id = 25.0; ld = min(min(abs(p.y - 0.66), abs(p.y - 0.72)), abs(az - 0.48)); }
      else if (az < 0.30 || (p.y > 0.78 && az < 0.60)) id = 3.0;
      else id = 12.0 + L;
      return vec2(id, ld);
    }
    vec2 clsGreen(vec3 p, vec2 par) {
      float L = p.z < 0.0 ? 0.0 : 1.0; float id;
      if (par.x < 1.0) {
        bool inner = par.x < 0.90;
        if (p.x > XRF) id = inner ? 20.0 : 2.0;
        else if (p.x < XRR) id = inner ? 20.0 : 12.0 + L;
        else id = 2.0;
      } else {
        float xre = rearEdge(p.y);
        if (p.x < xre) id = 12.0 + L;
        else if (abs(p.x - XB) < 0.045 || par.y < 0.035 || p.y < beltY(p.x) + 0.02 || p.x < xre + 0.03) id = 28.0;
        else id = 20.0;
      }
      return vec2(id, 1e3);
    }
    vec2 clsFB(vec3 p, vec3 n) {
      float az = abs(p.z); float id = 4.0; float ld = 1e3; bool face = n.x > 0.75;
      if (p.y > 0.385 && p.y < 0.465 && n.y < 0.6) id = 68.0;
      else if (face && az < 0.26 && p.y > 0.275 && p.y < 0.372) id = 26.0;
      else if (face && az < 0.46 && p.y > 0.198 && p.y < 0.255) { id = 23.0; ld = abs(mod(p.y - 0.198 + 0.0095, 0.019) - 0.0095); }
      else if (az > 0.54 && az < 0.72 && p.y > 0.20 && p.y < 0.262 && n.x > 0.5) id = 21.0;
      else if (az > 0.60 && p.y > 0.468 && p.y < 0.50 && n.y < 0.6) id = 35.0;
      return vec2(id, ld);
    }
    vec2 clsRB(vec3 p, vec3 n) {
      float az = abs(p.z); float id = 5.0; bool face = n.x < -0.75;
      if (p.y > 0.39 && p.y < 0.47 && n.y < 0.6) id = 69.0;
      else if (face && az < 0.27 && p.y > 0.26 && p.y < 0.375) id = 26.0;
      return vec2(id, 1e3);
    }
    vec2 clsRim(vec3 p) {
      vec2 d = vec2(p.x - uWheel.x, p.y - uWheel.y); float r = length(d), a = atan(d.y, d.x);
      float id = 30.0; float ld = 1e3;
      if (r < 0.05) id = 158.0;
      else if (r > 0.172) ld = abs(r - 0.18);
      else if (r > 0.062) {
        float N = 9.0, ph1 = a * N / 6.2832 + r * 9.0, ph2 = a * N / 6.2832 - r * 9.0;
        ld = min(abs(fract(ph1 + 0.5) - 0.5), abs(fract(ph2 + 0.5) - 0.5)) * 6.2832 * r / N;
        ld = min(ld, abs(r - 0.066));
      }
      return vec2(id, ld);
    }
    vec2 classify(vec3 p, vec3 n, vec2 par) {
      if (uPart < 1.5) return clsBody(p, par);
      if (uPart < 2.5) return clsFront(p);
      if (uPart < 3.5) return clsRear(p);
      if (uPart < 4.5) return clsGreen(p, par);
      if (uPart < 5.5) return clsFB(p, n);
      if (uPart < 6.5) return clsRB(p, n);
      if (uPart < 7.5) return vec2(29.0, 1e3);
      if (uPart < 8.5) return clsRim(p);
      if (uPart < 9.5) return vec2(31.0, 1e3);
      if (uPart < 10.5) return vec2(32.0, 1e3);
      return vec2(39.0, 1e3);
    }
    void pal(float b, out vec3 c0, out vec3 c1) {
      c0 = uBody * 0.42; c1 = min(uBody * 1.12 + 0.04, vec3(1.0));
      if (b == 20.0) { c0 = vec3(0.03, 0.035, 0.045); c1 = vec3(0.2, 0.23, 0.28); }
      else if (b == 21.0 || b == 22.0) { c0 = vec3(0.62, 0.64, 0.66); c1 = vec3(0.97, 0.97, 0.95); }
      else if (b == 25.0) { c0 = vec3(0.35, 0.03, 0.04); c1 = vec3(0.85, 0.1, 0.1); }
      else if (b == 35.0) { c0 = vec3(0.55, 0.28, 0.03); c1 = vec3(1.0, 0.6, 0.15); }
      else if (b == 23.0 || b == 24.0 || b == 28.0 || b == 34.0 || b == 39.0) { c0 = vec3(0.015); c1 = vec3(0.1, 0.1, 0.11); }
      else if (b == 29.0) { c0 = vec3(0.012); c1 = vec3(0.07, 0.07, 0.075); }
      else if (b == 31.0) { c0 = vec3(0.01); c1 = vec3(0.04); }
      else if (b == 26.0) { c0 = vec3(0.7); c1 = vec3(0.97); }
      else if (b == 30.0) { c0 = vec3(0.4, 0.41, 0.43); c1 = vec3(0.86, 0.87, 0.89); }
      else if (b == 27.0) { c0 = uBody * 0.3; c1 = uBody * 0.7; }
    }
    void main() {
      vec3 n = normalize(vNrm);
      bool inside = !gl_FrontFacing;
      if (inside) n = -n;
      vec2 c = classify(vPos, n, vPar);
      float id = inside ? 31.0 : c.x;
      if ((abs(uPart - 5.0) < 0.5 && uMiss[4] > 0.5) || (abs(uPart - 6.0) < 0.5 && uMiss[5] > 0.5)) discard;   // бампера нет целиком
      { float pb = c.x - floor(c.x / 64.0 + 0.001) * 64.0;
        if (pb > 0.5 && pb < 13.5) for (int k = 1; k < 14; k++) { if (abs(float(k) - pb) < 0.5 && uMiss[k] > 0.5) discard; } }
      if (uMode > 0.5) { gl_FragColor = vec4(n * 0.5 + 0.5, id / 255.0); return; }
      float v = floor(id / 64.0 + 0.001), b = id - v * 64.0;
      vec3 c0, c1; pal(b, c0, c1);
      if (v == 1.0) { c0 = vec3(0.012); c1 = vec3(0.08); }
      vec3 V = normalize(uCam - vPos);
      // ---- мелкие дефекты кузова: рыжики, сколы, царапины, вмятины, гниль, мутный лак ----
      vec3 dcol = vec3(0.0); float da = 0.0, dspec = 1.0, dlight = 0.0; vec3 nP = vec3(0.0);
      if (!inside && b < 14.0) {
        vec3 t1 = abs(n.y) > 0.85 ? normalize(cross(n, vec3(1.0, 0.0, 0.0))) : normalize(cross(n, vec3(0.0, 1.0, 0.0)));
        vec3 t2 = normalize(cross(n, t1));
        for (int i = 0; i < 12; i++) {
          vec4 A = uDA[i], B = uDB[i], C = uDC[i];
          if (B.x < 0.5 || abs(B.y - b) > 0.5) continue;
          vec3 d = vPos - A.xyz; float r = A.w;
          bool longOne = B.x == 3.0 || B.x == 4.0 || B.x == 7.0;
          if (!longOne && dot(d, d) > r * r * 9.0) continue;
          vec2 q = vec2(dot(d, t1), dot(d, t2)) / r;
          float rr = length(q);
          if (B.x == 1.0) {                       // рыжик: ржавое пятно, вздутая краска, потёк вниз
            float edge = 0.62 + 0.62 * fbm(q * 1.4 + B.w);
            float spot = 1.0 - smoothstep(edge * 0.8, edge, rr);
            float core = 1.0 - smoothstep(edge * 0.3, edge * 0.62, rr);
            float halo = (1.0 - smoothstep(edge, edge * 1.6, rr)) * (1.0 - spot);
            vec3 rc = rustCol(q * 1.6 + B.w);
            rc *= 1.0 - 0.5 * core * smoothstep(0.45, 0.7, fbm(q * 5.0 + 5.0));
            float stre = 0.0;
            if (q.y > 0.2) stre = (1.0 - smoothstep(0.1, 0.26 + 0.14 * vn(vec2(q.y * 2.5, B.w)), abs(q.x - 0.12 * sin(q.y * 2.6 + B.w)))) * (1.0 - smoothstep(0.7, 2.8, q.y));
            float bub = halo * smoothstep(0.5, 0.78, vn(q * 5.0 + B.w));
            float a = max(spot, max(stre * 0.5, bub * 0.55));
            dcol = mix(dcol, rc, a); da = max(da, a);
            dspec *= 1.0 - spot * 0.9;
            nP += (t1 * (vn(q * 6.0) - 0.5) + t2 * (vn(q * 6.0 + 4.0) - 0.5)) * halo * 0.5;
          } else if (B.x == 2.0) {                // сколы: пятнышки грунта с тёмной кромкой
            for (int k = 0; k < 6; k++) {
              float fk = float(k);
              vec2 o = k == 0 ? vec2(0.0) : (vec2(h1(B.w + fk * 1.7), h1(B.w + fk * 3.1 + 0.4)) - 0.5) * 3.2;
              float cr = k == 0 ? 0.95 : 0.28 + 0.38 * h1(B.w + fk * 5.3);
              vec2 qq = (q - o) / cr;
              float dd = length(qq) + 0.32 * (vn(qq * 2.6 + fk) - 0.5);
              float chip = 1.0 - smoothstep(0.82, 1.0, dd);
              float rim = smoothstep(0.55, 0.95, dd) * chip;
              vec3 cc = mix(vec3(0.82, 0.83, 0.82), vec3(0.16, 0.17, 0.18), rim * 0.75);
              if (k == 0) cc = mix(rustCol(qq * 2.0), cc, smoothstep(0.2, 0.6, dd));
              dcol = mix(dcol, cc, chip); da = max(da, chip); dspec *= 1.0 - chip;
            }
          } else if (B.x == 3.0 || B.x == 4.0) {  // царапина: 3 — до грунта, 4 — только по лаку
            float L = length(C.xyz); vec3 u = C.xyz / max(L, 1e-5);
            float t = dot(d, u);
            if (abs(t) < L) {
              vec3 pr = d - u * t; pr -= n * dot(pr, n);
              vec3 side = normalize(cross(n, u));
              float w = C.w * (0.5 + 0.8 * vn(vec2(t * 70.0, B.w)));
              float s = dot(pr, side) + 0.0014 * sin(t * 30.0 + B.w) + 0.0008 * (vn(vec2(t * 160.0, 3.0)) - 0.5);
              float line = (1.0 - smoothstep(w * 0.45, w, abs(s))) * smoothstep(L, L * 0.72, abs(t));
              if (B.x == 3.0) {
                float edgeD = (1.0 - smoothstep(w, w * 2.2, abs(s))) * (1.0 - line) * smoothstep(L, L * 0.72, abs(t));
                dcol = mix(dcol, vec3(0.86, 0.86, 0.84), line); da = max(da, max(line, edgeD * 0.35));
                dspec *= 1.0 - line;
              } else dlight += line * 0.42;
            }
          } else if (B.x == 5.0 || B.x == 6.0) {  // вмятина (6 — с заломом и треснувшей краской)
            vec3 dp = d - n * dot(d, n);
            float g = exp(-dot(dp, dp) / (r * r) * 1.7);
            nP += dp / r * g * B.z * 3.4;
            if (B.x == 6.0) {
              vec3 u = normalize(C.xyz), side = normalize(cross(n, u));
              float s = dot(dp, side) / r, along = dot(dp, u) / r;
              float win = 1.0 - smoothstep(0.35, 0.85, abs(along));
              float cg = exp(-s * s / 0.012) * win;
              nP += side * (s / 0.012) * cg * B.z * 0.9;
              float cr = abs(fbm(q * 2.2 + B.w) - 0.5);
              float crack = (1.0 - smoothstep(0.01, 0.028, cr)) * (1.0 - smoothstep(0.18, 0.55, rr)) * smoothstep(0.0, 0.25, win + 0.2);
              float flake = (1.0 - smoothstep(0.02, 0.09, cr)) * (1.0 - smoothstep(0.1, 0.32, rr)) * smoothstep(0.55, 0.7, vn(q * 9.0));
              float a = max(crack, flake);
              dcol = mix(dcol, mix(vec3(0.78, 0.78, 0.75), vec3(0.55, 0.56, 0.58), flake), a); da = max(da, a); dspec *= 1.0 - a;
            }
          } else if (B.x == 7.0) {                // гниль по арке: ржавчина, пузыри и дыры
            float ad = length(vPos.xy - C.xy) - C.z;
            float win = 1.0 - smoothstep(r * 0.7, r * 1.2, length(d.xy));
            if (ad > -0.02 && win > 0.0) {
              float ang = atan(vPos.y - C.y, vPos.x - C.x);
              float nz = fbm(vec2(ang * 7.0, ad * 22.0) + B.w);
              float band = (1.0 - smoothstep(0.022 + 0.05 * nz, 0.05 + 0.07 * nz, ad)) * win;
              float hole = (1.0 - smoothstep(0.006, 0.02, ad + 0.018 * (nz - 0.5))) * smoothstep(0.42, 0.62, vn(vec2(ang * 40.0, B.w))) * win;
              vec3 rc = rustCol(vec2(ang * 6.0, ad * 30.0));
              rc = mix(rc, vec3(0.02, 0.015, 0.012), hole);
              float bub = (1.0 - smoothstep(0.05, 0.12, ad)) * win * smoothstep(0.58, 0.8, vn(vec2(ang * 25.0, ad * 50.0))) * (1.0 - band);
              float a = max(band, bub * 0.6);
              dcol = mix(dcol, rc, a); da = max(da, a); dspec *= 1.0 - band;
            }
          } else if (B.x == 8.0) {                // помутневший, выгоревший лак
            float hz = (1.0 - smoothstep(0.45, 1.0, rr)) * (0.5 + 0.5 * fbm(q * 2.2 + B.w));
            dlight += hz * 0.07; dspec *= 1.0 - hz * 0.85;
            float bl = smoothstep(0.55, 0.8, fbm(q * 4.0 + 3.0)) * hz;
            dcol = mix(dcol, vec3(0.6, 0.62, 0.66), bl * 0.45); da = max(da, bl * 0.4);
          }
        }
        n = normalize(n - nP);
      }
      float sh = clamp(0.2 + 0.8 * max(dot(n, uLight), 0.0), 0.0, 1.0);
      vec3 col = mix(c0, c1, sh);
      col += pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0) * 0.14;
      if (b < 14.0 || b == 32.0) col += pow(max(dot(reflect(-V, n), uLight), 0.0), 36.0) * 0.45 * dspec;
      if (b == 20.0) col += 0.07 * smoothstep(0.2, 0.9, n.y);
      col = mix(col, dcol * (0.42 + 0.72 * sh), clamp(da, 0.0, 1.0));
      col += dlight;
      vec4 t = vec4(0.0);
      for (int i = 1; i < 14; i++) { if (abs(float(i) - b) < 0.5) t = uTint[i]; }
      for (int i = 0; i < 12; i++) {
        vec4 e = uExtra[i];
        if (e.x > 0.5 && abs(e.x - b) < 0.5) {
          bool hit = e.y == 0.0 || (e.y == -1.0 && vPos.z < 0.0) || (e.y == 1.0 && vPos.z > 0.0) || (e.y == 2.0 && n.x > 0.3) || (e.y == 3.0 && vPos.x > 0.0 && vPos.z < 0.0) || (e.y == 4.0 && vPos.x > 0.0 && vPos.z > 0.0) || (e.y == 5.0 && vPos.x < 0.0 && vPos.z < 0.0) || (e.y == 6.0 && vPos.x < 0.0 && vPos.z > 0.0);
          if (hit) t = e.z > 1.5 ? vec4(0.92, 0.24, 0.27, 0.55) : vec4(1.0, 0.69, 0.16, 0.5);
        }
      }
      col = mix(col, t.rgb * (0.62 + 0.45 * sh), t.a);
      if (abs(b - uFlashId) < 0.5) col = mix(col, vec3(1.0), 0.5 * uFlashT);
      if (c.y < 100.0 && !inside) {
        float fw = max(length(fwidth(vPos)) * 0.75, 1e-6);
        float a = 1.0 - smoothstep(uPx * 0.5 - 0.6, uPx * 0.5 + 0.6, c.y / fw);
        col = mix(col, col * 0.45, a * 0.85);
      }
      gl_FragColor = vec4(col, 1.0);
    }`;

  const shared = {
    uMode: {value: 0}, uLight: {value: new T.Vector3()}, uCam: {value: new T.Vector3()},
    uTint: {value: Array.from({length: 14}, () => new T.Vector4(0, 0, 0, 0))}, uBody: {value: new T.Vector3(.7, .7, .72)}, uExtra: {value: Array.from({length: 12}, () => new T.Vector4(0, 0, 0, 0))}, uFlashId: {value: -1}, uFlashT: {value: 0}, uPx: {value: 1},
    uMiss: {value: new Array(14).fill(0)},
    uDA: {value: Array.from({length: 12}, () => new T.Vector4(0, 0, 0, 0))}, uDB: {value: Array.from({length: 12}, () => new T.Vector4(0, 0, 0, 0))}, uDC: {value: Array.from({length: 12}, () => new T.Vector4(0, 0, 0, 0))}
  };
  const mat = (part, wheel = [0, 0, 0]) => new T.ShaderMaterial({
    uniforms: {...shared, uPart: {value: part}, uWheel: {value: new T.Vector3(...wheel)}},
    vertexShader: VS, fragmentShader: FS, side: T.DoubleSide, extensions: {derivatives: true}
  });

  const scene = new T.Scene(), car = new T.Group(); scene.add(car);
  const add = (g, m) => { const mesh = new T.Mesh(g, m); car.add(mesh); return mesh; };
  add(bodyGeo, mat(1)); add(frontGeo, mat(2)); add(rearGeo, mat(3)); add(ghGeo, mat(4));
  const mFB = mat(5), mRB = mat(6); fb.forEach(g => add(g, mFB)); rb.forEach(g => add(g, mRB));

  // колёса, диски, ниши арок
  const TP = [[.19, -.09], [.25, -.1], [.295, -.1025], [.318, -.092], [.324, -.07], [.324, .07], [.318, .092], [.295, .1025], [.25, .1], [.19, .09]];
  const mTire = mat(7), mTub = mat(9);
  for (const ax of [FA, RA]) for (const sg of [-1, 1]) {
    const tg = new T.LatheGeometry(TP.map(([r, w]) => new T.Vector2(r, w)), 56);
    tg.rotateX(Math.PI / 2); tg.translate(ax, WCY, sg * .74);
    add(orient(tg, [ax, WCY + .324, sg * .74], [0, 1, 0]), mTire);
    const rim = new T.CircleGeometry(.19, 64); if (sg < 0) rim.rotateY(Math.PI); rim.translate(ax, WCY, sg * .825);
    add(ensurePar(rim), mat(8, [ax, WCY, sg]));
    const inner = new T.CircleGeometry(.19, 32); if (sg > 0) inner.rotateY(Math.PI); inner.translate(ax, WCY, sg * .655);
    add(ensurePar(inner), mTire);
    const tub = grid(45, 2, (i, j) => { const a = (-22 + i * 224 / 44) * Math.PI / 180; return {p: [ax + (AR + .004) * Math.cos(a), WCY + (AR + .004) * Math.sin(a), sg * (j ? .862 : .47)]}; });
    tub.computeVertexNormals(); add(tub, mTub);
  }
  // зеркала и выхлоп
  const mMir = mat(10);
  for (const sg of [-1, 1]) {
    const mg = new T.SphereGeometry(1, 22, 14); mg.scale(.085, .055, .078); mg.translate(.80, 1.005, sg * .955); mg.computeVertexNormals();
    add(ensurePar(mg), mMir);
    const sb = new T.BoxGeometry(.07, .035, .09); sb.translate(.83, .975, sg * .875); add(ensurePar(sb), mMir);
  }
  { const eg = new T.CylinderGeometry(.034, .034, .24, 18); eg.rotateZ(Math.PI / 2); eg.translate(-2.30, .175, -.52); add(ensurePar(eg), mat(11)); }

  // мягкая тень на полу (только в цветном проходе)
  {
    const sc = document.createElement("canvas"); sc.width = 256; sc.height = 128;
    const sx = sc.getContext("2d");
    for (let i = 0; i < 16; i++) {
      const k = i / 15, w = lerp(250, 196, k), h = lerp(122, 66, k), r = lerp(60, 26, k);
      sx.fillStyle = "rgba(20,22,26,0.045)"; sx.beginPath();
      if (sx.roundRect) sx.roundRect(128 - w / 2, 64 - h / 2, w, h, r); else sx.rect(128 - w / 2, 64 - h / 2, w, h);
      sx.fill();
    }
    const tex = new T.CanvasTexture(sc);
    const sh = new T.Mesh(new T.PlaneGeometry(5.9, 2.9), new T.MeshBasicMaterial({map: tex, transparent: true, depthWrite: false}));
    sh.rotation.x = -Math.PI / 2; sh.position.y = .002; sh.layers.set(1); scene.add(sh);
  }

  // ---------- рендер ----------
  const renderer = new T.WebGLRenderer({canvas: cv, antialias: true, alpha: true});
  renderer.setClearColor(0x000000, 0); renderer.autoClear = false;
  const idTarget = new T.WebGLRenderTarget(1, 1, {minFilter: T.NearestFilter, magFilter: T.NearestFilter, format: T.RGBAFormat, type: T.UnsignedByteType, depthBuffer: true, stencilBuffer: false});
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
        a *= 0.55; gl_FragColor = vec4(vec3(0.1, 0.11, 0.13) * a, a);
      }`,
    depthTest: false, depthWrite: false, transparent: true,
    blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor
  });
  const edgeScene = new T.Scene(), orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  { const q = new T.Mesh(new T.PlaneGeometry(2, 2), edgeMat); q.frustumCulled = false; edgeScene.add(q); }

  const MAXZ = 7;
  const camera = new T.PerspectiveCamera(24, 1, .5, 60), target = new T.Vector3(0, .64, 0), R = 12;
  let W = 0, H = 0, pr = 1;
  let yaw = 0.85, pitch = 0.22, vYaw = 0, auto = true, zoom = 1, fitZ = 0, targetYaw = null, targetPitch = null;
  let zoomGoal = null, tgoal = null, lockFit = false, unlockAfter = false;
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

  const corners = [];
  for (const P of [planPath(2.355, .9, .24, 1.92, 1), planPath(2.40, .9, .30, 1.68, -1)]) P.forEach((q, i) => { if (i % 3 === 0) for (const y of [.18, .52]) corners.push(new T.Vector3(q.x, y, q.z)); });
  for (const sg of [-1, 1]) {
    for (const [x, y, z] of [[XRF, 1.39, .62], [XRR, 1.39, .62], [-.37, 1.41, .55], [XA, .93, .8], [XC, .97, .8], [.80, 1.06, 1.035], [FA, 0, .84], [RA, 0, .84], [2.29, .82, .72], [-2.33, .97, .72]]) corners.push(new T.Vector3(x, y, sg * z));
  }
  const tmp = new T.Vector3();
  function placeCamera() {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    camera.position.set(target.x + R * cp * Math.sin(yaw), target.y + R * sp, target.z + R * cp * Math.cos(yaw));
    camera.lookAt(target);
    camera.zoom = 1; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    let mx = 0, my = 0;
    for (const c of corners) { tmp.copy(c).project(camera); mx = Math.max(mx, Math.abs(tmp.x)); my = Math.max(my, Math.abs(tmp.y)); }
    if (!lockFit || !fitZ) { const z = Math.min(.84 / mx, .8 / my); fitZ = fitZ ? fitZ + (z - fitZ) * .15 : z; }
    camera.zoom = fitZ * zoom; camera.updateProjectionMatrix();
  }

  // подписи замеров
  const ANCH = {
    hood: [[1.7, .865, 0, .15, 1, 0]], roof: [[-.37, 1.41, 0, 0, 1, 0]],
    trunk: [[-1.92, .99, 0, 0, 1, 0], [-2.335, .66, 0, -1, 0, 0]],
    fbumper: [[2.375, .425, 0, 1, 0, 0], [2.2, .425, -.83, .45, 0, -.9], [2.2, .425, .83, .45, 0, .9]],
    rbumper: [[-2.418, .435, 0, -1, 0, 0], [-2.25, .435, -.83, -.5, 0, -.87], [-2.25, .435, .83, -.5, 0, .87]],
    fl_fender: [[1.62, .80, -.865, 0, .15, -1]], fr_fender: [[1.62, .80, .865, 0, .15, 1]],
    fl_door: [[.52, .62, -.877, 0, 0, -1]], fr_door: [[.52, .62, .877, 0, 0, 1]],
    rl_door: [[-.48, .62, -.877, 0, 0, -1]], rr_door: [[-.48, .62, .877, 0, 0, 1]],
    rl_fender: [[-1.62, .80, -.865, 0, .15, -1]], rr_fender: [[-1.62, .80, .865, 0, .15, 1]]
  };
  const labelsEl = el.labels, labelEls = {};
  const wearEls = {};
  // Износ — над подписью толщины той же детали, чтобы не перекрывать ни её, ни дефекты.
  function placeLabel(el, anchors, lift = "") {
    let best = null, bd = .22;
    for (const a of anchors) {
      const vx = camera.position.x - a[0], vy = camera.position.y - a[1], vz = camera.position.z - a[2], l = Math.hypot(vx, vy, vz);
      const d = (a[3] * vx + a[4] * vy + a[5] * vz) / (l * Math.hypot(a[3], a[4], a[5]));
      if (d > bd) { bd = d; best = a; }
    }
    if (!best) { el.style.display = "none"; return; }
    tmp.set(best[0], best[1], best[2]).project(camera);
    el.style.display = "";
    el.style.transform = `translate(${(tmp.x + 1) / 2 * W}px, ${(1 - tmp.y) / 2 * H}px) translate(-50%, ${lift || "-50%"})`;
  }
  function updateLabels() {
    for (const el0 of Object.values(labelEls)) el0.style.display = "none";
    if (focusBox) { for (const el0 of Object.values(wearEls)) el0.style.display = "none"; return; }
    for (const el0 of Object.values(wearEls)) el0.style.display = "none";
    for (const [key, w] of Object.entries(wearMap)) {
      if (!ANCH[key]) continue;
      let el = wearEls[key];
      if (!el) { el = wearEls[key] = document.createElement("div"); labelsEl.appendChild(el); el.addEventListener("click", ev => { ev.stopPropagation(); shared.uFlashId.value = PID[key]; flashT = 1; poke(); tapPart(key, NAMES[key]); }); }
      el.className = `ws-wear ${w.cls}`; el.textContent = w.text;
      placeLabel(el, ANCH[key], "calc(-100% - 11px)");
    }
    for (const key of Object.keys(measured)) {
      let el = labelEls[key];
      if (!el) { el = labelEls[key] = document.createElement("div"); labelsEl.appendChild(el); }
      if (!ANCH[key]) continue;
      el.className = `ws-lbl ${state(measured[key])}`; el.textContent = measured[key];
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

  let lastNormal = [0, 0, 0], lastTapXY = [0, 0];
  // Какая из одинаковых деталей ближе к пальцу (левая/правая фара, какое колесо).
  function nearest(cands) {
    let best = null, bd = 1e9;
    for (const [key, x, y, z] of cands) {
      tmp.set(x, y, z).project(camera);
      const sx = (tmp.x + 1) / 2 * W, sy = (1 - tmp.y) / 2 * H;
      const d = (sx - lastTapXY[0]) ** 2 + (sy - lastTapXY[1]) ** 2;
      if (d < bd) { bd = d; best = key; }
    }
    return best;
  }
  const WHEELS = [["wheel_fl", FA, WCY, -.8], ["wheel_fr", FA, WCY, .8], ["wheel_rl", RA, WCY, -.8], ["wheel_rr", RA, WCY, .8]];
  function zoneFor(base) {
    if (KEY_BY_ID[base]) return KEY_BY_ID[base];
    const n = lastNormal;
    if (base === 27) return n[2] < 0 ? "sill_l" : "sill_r";
    if (base === 21 || base === 22 || base === 35) return nearest([["headlight_l", 2.3, .62, -.6], ["headlight_r", 2.3, .62, .6]]);
    if (base === 25) return nearest([["taillight_l", -2.35, .75, -.6], ["taillight_r", -2.35, .75, .6]]);
    if (base === 20) return n[0] > .3 ? "windshield" : n[0] < -.3 ? "rear_glass" : (n[2] < 0 ? "glass_l" : "glass_r");
    if (base === 29 || base === 30 || base === 31) return nearest(WHEELS);
    if (base === 32) return nearest([["mirror_l", .75, .95, -.95], ["mirror_r", .75, .95, .95]]);
    if (base === 23 || base === 24 || base === 33 || base === 34) return "front";
    if (base === 39) return "exhaust";
    return null;
  }

  function readId(cx, cy) {
    const tw = idTarget.width, th = idTarget.height, r = Math.round(6 * pr);
    const px = Math.round(cx * pr), py = Math.round(th - cy * pr);
    const x0 = clamp(px - r, 0, tw - 1), y0 = clamp(py - r, 0, th - 1), w = Math.min(2 * r + 1, tw - x0), h = Math.min(2 * r + 1, th - y0);
    const buf = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(idTarget, x0, y0, w, h, buf);
    let best = 0, bd = 1e9;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const o = (yy * w + xx) * 4, a = buf[o + 3]; if (!a) continue;
      const d = (x0 + xx - px) ** 2 + (y0 + yy - py) ** 2;
      if (d < bd) { bd = d; best = a; lastNormal = [buf[o] / 127.5 - 1, buf[o + 1] / 127.5 - 1, buf[o + 2] / 127.5 - 1]; }
    }
    lastTapXY = [cx, cy];
    return best;
  }

  // ---------- управление ----------
  const ptrs = new Map();
  let last = null, moved = 0, pinch0 = null, wasPinch = false, lastTap = 0, flashT = 0;
  stage.addEventListener("pointerdown", e => {
    if (e.target.closest(".ws-views") || e.target.closest(".ws-wear") || e.target.closest(".ws-peek") || e.target.closest(".ws-all")) return;
    stage.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (ptrs.size === 1) { last = {x: e.clientX, y: e.clientY, t: performance.now()}; moved = 0; wasPinch = false; }
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = {d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom}; wasPinch = true; }
    auto = false; vYaw = 0; targetYaw = null; targetPitch = null;
  });
  stage.addEventListener("pointermove", e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (ptrs.size >= 2 && pinch0) {
      const [a, b] = [...ptrs.values()];
      zoom = clamp(pinch0.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch0.d, focusBox ? 1.6 : 1, MAXZ);
      if (zoom > 1.05) lockFit = true; zoomGoal = null; return;
    }
    const dx = e.clientX - last.x, dy = e.clientY - last.y, now = performance.now();
    moved += Math.abs(dx) + Math.abs(dy);
    if (focusBox) {
      // Режим детали: палец двигает камеру вдоль детали, машина стоит на месте
      if (moved > 6) pan(dx, dy);
      last = {x: e.clientX, y: e.clientY, t: now};
      return;
    }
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
  el.root.querySelectorAll(".ws-views button").forEach(b => b.addEventListener("click", () => {
    auto = false; vYaw = 0;
    const t = Number(b.dataset.yaw);
    targetYaw = yaw + (((t - yaw) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
    targetPitch = Number(b.dataset.pitch);
    resetView();
  }));
  // Тап по детали: камера подъезжает к этой точке и переходит в режим детали —
  // палец двигает камеру в пределах детали, щипок приближает.
  const tapRay = new T.Raycaster();
  const SIDE = (x0, x1, y0, y1) => sg => [[x0, y0, sg > 0 ? .55 : -.95], [x1, y1, sg > 0 ? .95 : -.55]];
  const BOX = {
    hood: [[1.0, .7, -.8], [2.35, 1.0, .8]], roof: [[-.95, 1.2, -.7], [.2, 1.5, .7]], trunk: [[-2.45, .55, -.8], [-1.45, 1.05, .8]],
    fbumper: [[2.0, .12, -.95], [2.5, .55, .95]], rbumper: [[-2.5, .12, -.95], [-2.0, .55, .95]],
    fender_f: SIDE(1.0, 2.35, .25, .95), door_f: SIDE(-.05, 1.08, .22, 1.0), door_r: SIDE(-1.0, .0, .22, 1.0), fender_r: SIDE(-2.4, -.95, .25, 1.0),
    sill: SIDE(-1.2, 1.2, .15, .4)
  };
  let focusBox = null;
  function boxFor(key, p) {
    let b = null;
    const sg = key && key.includes("_l") || (key && key[1] === "l") ? -1 : 1;
    if (BOX[key]) b = BOX[key];
    else if (/_door$/.test(key || "")) b = (key[0] === "f" ? BOX.door_f : BOX.door_r)(sg);
    else if (/_fender$/.test(key || "")) b = (key[0] === "f" ? BOX.fender_f : BOX.fender_r)(sg);
    else if (/^sill_/.test(key || "")) b = BOX.sill(key.endsWith("_l") ? -1 : 1);
    const lo = new T.Vector3(), hi = new T.Vector3();
    if (b) { lo.set(...b[0]); hi.set(...b[1]); }
    else { lo.copy(p).subScalar(.35); hi.copy(p).addScalar(.35); }
    lo.min(p); hi.max(p);
    return {lo, hi};
  }
  function flyTo(cx, cy, key) {
    tapRay.setFromCamera(new T.Vector2(cx / W * 2 - 1, -(cy / H) * 2 + 1), camera);
    const hit = tapRay.intersectObjects(car.children, false)[0];
    if (!hit) return;
    auto = false; lockFit = true; unlockAfter = false; vYaw = 0;
    focusBox = boxFor(key, hit.point); allBtn.classList.add("on");
    tgoal = hit.point.clone();
    zoomGoal = Math.max(zoom, 2.8);
    hint.textContent = "☝️ Веди пальцем по детали · щипок — ближе · двойной тап — назад";
    hint.style.opacity = 1; clearTimeout(hintT); hintT = setTimeout(() => { hint.style.opacity = 0; }, 3500);
    poke(60);
  }
  let hintT = 0;
  const camRight = new T.Vector3(), camUp = new T.Vector3();
  function pan(dx, dy) {
    tgoal = null;
    const k = 2 * R * Math.tan(camera.fov * Math.PI / 360) / Math.max(.01, camera.zoom) / Math.max(1, H);
    camRight.setFromMatrixColumn(camera.matrixWorld, 0); camUp.setFromMatrixColumn(camera.matrixWorld, 1);
    target.addScaledVector(camRight, -dx * k).addScaledVector(camUp, dy * k);
    target.clamp(focusBox.lo, focusBox.hi);
    poke(10);
  }
  function resetView() {
    focusBox = null; allBtn.classList.remove("on"); zoomGoal = 1; tgoal = new T.Vector3(0, .64, 0); unlockAfter = true;
    hint.textContent = "↔ Крути · нажми на деталь · щипок — ближе";
    poke(60);
  }
  const allBtn = document.createElement("button");
  allBtn.className = "ws-all"; allBtn.textContent = "⤢ Вся машина";
  allBtn.addEventListener("pointerdown", e => e.stopPropagation());
  allBtn.addEventListener("click", e => { e.stopPropagation(); resetView(); });
  stage.appendChild(allBtn);
  function onTap(id) {
    const now = performance.now();
    if (now - lastTap < 350 && (!id || focusBox)) { lastTap = 0; resetView(); return; }
    lastTap = now;
    if (!id) return;
    const base = id % 64;
    shared.uFlashId.value = base; flashT = 1;
    flyTo(lastTapXY[0], lastTapXY[1], zoneFor(base));
    hint.style.opacity = 0;
    tapPart(zoneFor(base), OTHER[base] || "Деталь");
  }
  stage.addEventListener("wheel", e => {
    e.preventDefault(); auto = false; zoomGoal = null;
    zoom = clamp(zoom * Math.exp(-e.deltaY * .0015), 1, MAXZ); if (zoom > 1.05) lockFit = true; poke(20);
  }, {passive: false});

  // ---------- мелкие дефекты кузова ----------
  const ray = new T.Raycaster();
  const bodyMeshes = car.children.filter(m => m.material && m.material.uniforms && [1, 2, 3, 4, 5, 6].includes(m.material.uniforms.uPart.value));
  const SL = {
    door_f: [[.62, .45], [.30, .58], [.82, .70]], door_r: [[-.55, .60], [-.30, .46], [-.72, .72]],
    fender_f: [[1.48, .80], [1.76, .76], [2.03, .58]], fender_r: [[-1.25, .80], [-1.95, .62], [-1.58, .86]],
    hood: [[1.6, .25], [1.85, -.3], [1.35, .05]], roof: [[-.37, 0], [-.2, .3], [-.55, -.3]], trunk: [[-1.95, .3], [-1.85, -.35], [-2.02, .5]]
  };
  function slotRay(key, i) {
    const side = key[1] === "r" ? 1 : -1;
    const sideRay = (x, y) => [[x, y, side * 3], [0, 0, -side]];
    if (/_door$/.test(key)) return sideRay(...(key[0] === "f" ? SL.door_f : SL.door_r)[i]);
    if (/_fender$/.test(key)) return sideRay(...(key[0] === "f" ? SL.fender_f : SL.fender_r)[i]);
    if (SL[key]) { const [x, z] = SL[key][i]; return [[x, 3, z], [0, -1, 0]]; }
    if (key === "fbumper") return [[[2.2, .3, 3], [0, 0, -1]], [[3.5, .38, .45], [-1, 0, 0]], [[2.2, .3, -3], [0, 0, 1]]][i];
    if (key === "rbumper") return [[[-2.25, .3, 3], [0, 0, -1]], [[-3.5, .4, -.45], [1, 0, 0]], [[-2.25, .3, -3], [0, 0, 1]]][i];
    return null;
  }
  function surf(o, d) {
    ray.set(new T.Vector3(...o), new T.Vector3(...d).normalize());
    const hit = ray.intersectObjects(bodyMeshes, false)[0];
    if (!hit) return null;
    const n = hit.face ? hit.face.normal.clone() : new T.Vector3(...d).negate();
    if (n.dot(ray.ray.direction) > 0) n.negate();
    return {p: hit.point, n};
  }
  const DT = {rust: 1, chips: 2, scratch: 3, scratch_clear: 4, dent: 5, dent_crack: 6, rot: 7, haze: 8};
  const HAZE_R = {roof: .55, hood: .42, trunk: .3};
  const frac = v => v - Math.floor(v);
  function wreckPanels(w) {
    return ((w && w.broken) || []).filter(k => PID[k]).map((k, i) => ({key: k, defects: [
      {t: "dent_crack", s: .05 + (i * .37) % .3, big: true}, {t: "scratch", s: .55}, {t: "dent", s: .9}]}));
  }
  function defectDecals(panels) {
    const main = [], extra = [];
    for (const p of panels || []) {
      const pid = PID[p.key];
      if (!pid || !(p.defects || []).length) continue;
      p.defects.forEach((d, j) => {
        const h = k => frac(Math.sin((d.s + 1) * 91.7 + k * 13.1 + pid * 7.7) * 43758.5);
        const slot = (Math.min(2, Math.floor(d.s * 3)) + j) % 3;
        const r0 = slotRay(p.key, d.t === "haze" ? 0 : slot); if (!r0) return;
        const hit = surf(r0[0], r0[1]); if (!hit) return;
        const n = hit.n, up = Math.abs(n.y) > .85 ? new T.Vector3(0, 0, 1) : new T.Vector3(0, 1, 0);
        const u = new T.Vector3().crossVectors(up, n).normalize(), v = new T.Vector3().crossVectors(n, u).normalize();
        const along = (ang, len) => u.clone().multiplyScalar(Math.cos(ang)).add(v.clone().multiplyScalar(Math.sin(ang))).multiplyScalar(len);
        const P = [hit.p.x, hit.p.y, hit.p.z], seed = 3.7 + main.length * 5.3 + j;
        const t = DT[d.t];
        if (d.t === "rust") main.push({a: [...P, .042 + .016 * h(1)], b: [t, pid, 1, seed], c: [0, 0, 0, 0]});
        else if (d.t === "chips") main.push({a: [...P, .012 + .003 * h(1)], b: [t, pid, 1, seed], c: [0, 0, 0, 0]});
        else if (d.t === "scratch") { const dir = along((h(2) - .5) * .5, .1 + .07 * h(3)); main.push({a: [...P, .03], b: [t, pid, 1, seed], c: [dir.x, dir.y, dir.z, .0034]}); }
        else if (d.t === "scratch_clear") {
          for (let k = 0; k < 3; k++) {
            const off = v.clone().multiplyScalar((k - 1) * .055 + (h(k + 4) - .5) * .02).add(u.clone().multiplyScalar((h(k + 7) - .5) * .08));
            const dir = along((h(k + 2) - .5) * .6, .08 + .07 * h(k + 3));
            (k ? extra : main).push({a: [P[0] + off.x, P[1] + off.y, P[2] + off.z, .03], b: [t, pid, 1, seed + k], c: [dir.x, dir.y, dir.z, .0026 - .0003 * k]});
          }
        }
        else if (d.t === "dent") main.push({a: [...P, .075 + .02 * h(1)], b: [t, pid, .8, seed], c: [0, 0, 0, 0]});
        else if (d.t === "dent_crack") { const dir = along((h(2) - .5) * .4, 1); main.push({a: [...P, (d.big ? .17 : .1) + .015 * h(1)], b: [t, pid, d.big ? 1.6 : 1, seed], c: [dir.x, dir.y, dir.z, 0]}); }
        else if (d.t === "rot") {
          const ax = /^f/.test(p.key) ? FA : RA, side = p.key[1] === "r" ? 1 : -1;
          const hh = surf([ax + .06, WCY + AR + .03, side * 3], [0, 0, -side]) || hit;
          main.push({a: [hh.p.x, hh.p.y, hh.p.z, .2], b: [t, pid, 1, seed], c: [ax, WCY, AR, 0]});
        }
        else if (d.t === "haze") main.push({a: [...P, HAZE_R[p.key] || .28], b: [t, pid, 1, seed], c: [0, 0, 0, 0]});
      });
    }
    return [...main, ...extra].slice(0, 12);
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
    if (zoomGoal !== null) { zoom += (zoomGoal - zoom) * .12; if (Math.abs(zoomGoal - zoom) < .004) { zoom = zoomGoal; zoomGoal = null; } poke(); }
    if (tgoal) { target.lerp(tgoal, .12); if (target.distanceTo(tgoal) < .01) { target.copy(tgoal); tgoal = null; if (unlockAfter) { lockFit = false; unlockAfter = false; } } poke(); }
    if (dirty > 0) { dirty--; render(); }
    if (active) requestAnimationFrame(loop); else running = false;
  }
  let active = false, running = false;

  return {
    start() {
      active = true; auto = true; yaw = 0.85; pitch = 0.22; zoom = 1; vYaw = 0; targetYaw = targetPitch = null; fitZ = 0;
      target.set(0, .64, 0); zoomGoal = null; tgoal = null; lockFit = false; unlockAfter = false;
      shared.uTint.value.forEach(v => v.set(0, 0, 0, 0)); shared.uFlashT.value = 0;
      for (const key of Object.keys(measured)) this.mark(key);
      hint.style.opacity = 1; resize(); poke(80);
      if (!running) { running = true; requestAnimationFrame(loop); }
    },
    stop() { active = false; },
    flash(key) { shared.uFlashId.value = PID[key]; flashT = 1; },
    mark(key) { poke(); const c = STATE_RGB[state(measured[key])]; shared.uTint.value[PID[key]].set(c[0] / 255, c[1] / 255, c[2] / 255, state(measured[key]) === "ok" || freshPaint.has(key) ? 0 : .5); },
    body(rgb) { shared.uBody.value.set(rgb[0], rgb[1], rgb[2]); poke(); },
    decals(list) {
      for (let i = 0; i < 12; i++) {
        const d = list[i];
        shared.uDA.value[i].set(...(d ? d.a : [0, 0, 0, 0]));
        shared.uDB.value[i].set(...(d ? d.b : [0, 0, 0, 0]));
        shared.uDC.value[i].set(...(d ? d.c : [0, 0, 0, 0]));
      }
      poke(30);
    },
    bodyDefects(panels, wreck) { this.decals(defectDecals(wreckPanels(wreck).concat(panels || []))); },
    missing(keys) { const m = new Array(14).fill(0); for (const k of keys || []) if (PID[k]) m[PID[k]] = 1; shared.uMiss.value = m; poke(30); },
    extra(list) { shared.uExtra.value.forEach((v, i) => { const e = list[i]; if (e) v.set(e[0], e[1], e[2], 0); else v.set(0, 0, 0, 0); }); poke(); },
    remark() { shared.uTint.value.forEach(v => v.set(0, 0, 0, 0)); for (const key of Object.keys(measured)) this.mark(key); poke(5); },
    focus(y, p, z, t) {
      auto = false; vYaw = 0; focusBox = null; allBtn.classList.remove("on");
      targetYaw = yaw + (((y - yaw) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
      targetPitch = p; zoomGoal = z; tgoal = new T.Vector3(t[0], t[1], t[2]); lockFit = true; unlockAfter = false; poke(60);
    },
    unfocus() { focusBox = null; allBtn.classList.remove("on"); zoomGoal = 1; targetPitch = .22; tgoal = new T.Vector3(0, .64, 0); unlockAfter = true; poke(60); },
    pause() { active = false; },
    resume() { if (!active) { active = true; if (!running) { running = true; requestAnimationFrame(loop); } } poke(30); },
    debug: {set(y, p) { auto = false; yaw = y; pitch = p; targetYaw = targetPitch = null; vYaw = 0; poke(); }, readId,
      probe() {
        render();
        const out = [];
        for (let i = 0; i < 12; i++) {
          const A = shared.uDA.value[i], B = shared.uDB.value[i];
          if (B.x < .5) continue;
          tmp.set(A.x, A.y, A.z).project(camera);
          const sx = (tmp.x + 1) / 2 * W, sy = (1 - tmp.y) / 2 * H;
          const id = readId(sx, sy) % 64;
          out.push({type: B.x, want: B.y, got: id, sx: Math.round(sx), sy: Math.round(sy), on: tmp.z < 1 && sx > 0 && sx < W && sy > 0 && sy < H});
        }
        return out;
      }}
  };
}



const ZONE_NAMES = {
  sill_l: "Порог левый", sill_r: "Порог правый", headlight_l: "Фара левая", headlight_r: "Фара правая",
  taillight_l: "Фонарь левый", taillight_r: "Фонарь правый", windshield: "Лобовое стекло", rear_glass: "Заднее стекло",
  glass_l: "Боковые стёкла слева", glass_r: "Боковые стёкла справа", mirror_l: "Зеркало левое", mirror_r: "Зеркало правое",
  wheel_fl: "Колесо переднее левое", wheel_fr: "Колесо переднее правое", wheel_rl: "Колесо заднее левое", wheel_rr: "Колесо заднее правое",
  front: "Решётка и передняя панель", exhaust: "Выхлоп"
};
let issues = {};
let wearMap = {}, bodyPanels = [], bodyTap = null;
let freshPaint = new Set();
let wreckInfo = null;         // {broken: [детали], missing: [детали]} — битая машина и снятые детали   // детали, которые игрок сам покрасил: свежую краску не заливаем цветом толщиномера
const wearCls = w => w >= 70 ? 4 : w >= 40 ? 3 : w >= 15 ? 2 : 1;

function peek(key, name, lines) {
  const box = el.peek; if (!box) return;
  const bp = key && bodyPanels.find(p => p.key === key);
  const rows = [];
  let badge = "", cls = "ok";
  if (bp && !bp.replaced && bp.action !== "swap") {
    const w = Number(bp.wear), c = wearCls(w);
    badge = `${w}%`; cls = "w" + (bp.done ? 1 : c);
    rows.push(`<div class="ws-pk-bar"><i class="w${bp.done ? 1 : c}" style="width:${Math.max(4, w)}%"></i></div>`);
    if ((bp.defects || []).length) rows.push(`<div class="ws-pk-l bad">${bp.defects.map(d => esc(d.icon + " " + d.label)).join("<br>")}</div>`);
    else if (bp.done) rows.push(`<div class="ws-pk-l ok">✓ Сделано · износ ЛКП</div>`);
  }
  const shown = lines.filter(l => l.text).slice(0, 3);
  for (const l of shown) rows.push(`<div class="ws-pk-l ${esc(l.state)}">${esc(l.text)}</div>`);
  const bad = lines.some(l => l.state === "bad" || l.state === "warn") || (bp && (bp.defects || []).length);
  if (!badge) { badge = bad ? "!" : "✓"; cls = bad ? "w4" : "w1"; }
  if (!rows.length) rows.push(`<div class="ws-pk-l ok">✓ В порядке</div>`);
  box.innerHTML = `<div class="ws-pk-h"><b>${esc(name)}</b><em class="${cls}">${badge}</em><button aria-label="Закрыть">✕</button></div>${rows.join("")}`;
  box.classList.add("on");
  box.querySelector("button").onclick = ev => { ev.stopPropagation(); box.classList.remove("on"); };
}

function tapPart(key, otherName) {
  const name = (key && (NAMES[key] || ZONE_NAMES[key])) || otherName;
  const list = (key && issues[key]) || [];
  const lines = [];
  if (key && values[key] != null) {
    const st = state(values[key]);
    lines.push({state: st === "ok" ? "ok" : st, text: `Краска: ${STATE_TEXT[st]} · ${values[key]} мкм`});
  }
  lines.push(...list);
  peek(key, name, lines);
  if (key && PID[key] && bodyTap) {
    const html = bodyTap(key, lines);
    if (html) {
      el.info.innerHTML = html;
      try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred("light"); } catch (e) {}
      return;
    }
  }
  const bad = lines.some(l => l.state === "bad" || l.state === "warn");
  if (!bad && !lines.some(l => l.state === "done")) lines.unshift({state: "ok", text: "✓ Деталь в порядке"});
  el.info.innerHTML = `<div class="ws-info-head"><b>${name}</b><i class="${bad ? "bad" : "ok"}">${bad ? "Есть проблема" : "В порядке"}</i></div>` +
    lines.map(l => `<div class="ws-info-line ${l.state}">${esc(l.text)}</div>`).join("");
  try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred("light"); } catch (e) {}
}

function applyExtra() {
  if (!api) return;
  const list = [];
  const has = k => (issues[k] || []).some(l => l.state === "bad" || l.state === "warn");
  if (has("sill_l") && has("sill_r")) list.push([27, 0, 2]);
  else { if (has("sill_l")) list.push([27, -1, 2]); if (has("sill_r")) list.push([27, 1, 2]); }
  for (const [k, side] of [["headlight_l", -1], ["headlight_r", 1]]) if (has(k)) { list.push([21, side, 2]); list.push([22, side, 2]); }
  if (has("windshield")) list.push([20, 2, 2]);
  const wheelCode = {wheel_fl: 3, wheel_fr: 4, wheel_rl: 5, wheel_rr: 6};
  for (const k of Object.keys(wheelCode)) if ((issues[k] || []).some(l => l.tire && l.state !== "done")) list.push([29, wheelCode[k], 1]);
  api.extra(list);
}

function bindEls() {
  const $ = id => document.getElementById(id);
  el = {root: $("ws"), labels: $("ws-labels"), title: $("ws-title"), info: $("ws-info"), list: $("ws-list"), peek: $("ws-peek")};
  stage = $("ws-stage"); cv = $("ws-cv"); hint = $("ws-hint");
}

const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

function setData(opts) {
  values = {}; measured = {}; issues = opts.issues || {};
  bodyPanels = (opts.body && opts.body.panels) || []; bodyTap = opts.onBodyTap || null; wearMap = {};
  freshPaint = new Set(bodyPanels.filter(p => p.done && p.action !== "swap").map(p => p.key));
  wreckInfo = opts.wreck || null;
  for (const p of bodyPanels) {
    if (p.replaced || p.action === "swap") continue;
    if ((p.defects || []).length) wearMap[p.key] = {text: p.wear + "%", cls: "w" + wearCls(p.wear)};
    else if (p.done) wearMap[p.key] = {text: "✓ " + p.wear + "%", cls: "w1"};
  }
  (opts.paint || []).forEach(p => { values[p.key] = Number(p.value); if (p.state !== "factory") measured[p.key] = Number(p.value); });
  el.title.textContent = opts.title || "Мастерская";
  el.info.innerHTML = `<div class="ws-info-head"><b>Нажми на любую деталь</b><i>👆</i></div><div class="ws-info-line">Покажу, в порядке она или нет</div>`;
  const bad = (opts.paint || []).filter(p => p.state !== "factory");
  const items = [
    ...bad.map(p => `<span class="ws-chip ${p.state === "putty" ? "bad" : "warn"}">🎨 ${esc(NAMES[p.key] || p.title)} · ${p.state === "putty" ? "шпаклёвка" : "перекрас"}</span>`),
    ...(opts.defects || []).map(d => `<span class="ws-chip bad">⚠️ ${esc(d)}</span>`)
  ];
  el.list.innerHTML = opts.listHTML != null ? opts.listHTML : (items.length ? items.join("") : `<span class="ws-chip ok">✅ Косяков не найдено</span>`);
}

function update(opts) {
  setData(opts);
  if (api) { api.remark(); applyExtra(); api.bodyDefects(bodyPanels, wreckInfo); api.missing(wreckInfo && wreckInfo.missing); }
}

async function open(opts) {
  if (!el) bindEls();
  el.peek && el.peek.classList.remove("on");
  onClose = opts.onClose || null;
  setData(opts);
  el.root.classList.remove("hidden");
  try {
    await loadThree();
    if (!api) api = build3D(window.THREE);
    api.body(opts.color || [.7, .7, .72]);
    api.start();
    applyExtra();
    api.bodyDefects(bodyPanels, wreckInfo); api.missing(wreckInfo && wreckInfo.missing);
  } catch (e) {
    console.error(e);
    el.info.innerHTML = `<b>3D не загрузился</b><span>Проверь интернет</span>`;
  }
}
function close() {
  if (!el) return;
  api && api.stop();
  el.root.classList.add("hidden");
  const cb = onClose; onClose = null; cb && cb();
}
function tap(key) {
  if (!el) return;
  tapPart(key, NAMES[key]);
}
return {open, close, update, tap, debug: () => api && api.debug, focus: (...a) => api && api.focus(...a), unfocus: () => api && api.unfocus(),
  pause: () => api && api.pause(), resume: () => api && api.resume()};
})();
