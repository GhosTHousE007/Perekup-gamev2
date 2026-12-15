// Главное меню: медленно вращающаяся 3D-модель BMW M5 E34 (ночная тема).
window.MenuCar = (() => {
let car = null, loading = null, wanted = false;

function loadThree() {
  if (window.THREE) return Promise.resolve();
  if (!loading) loading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/static/vendor/three.min.js"; s.onload = resolve; s.onerror = () => { loading = null; reject(new Error("3D не загрузился")); };
    document.head.appendChild(s);
  });
  return loading;
}

function buildCar(T, stage, cv, opts = {}) {
  let fixedOn = false;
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
    uniform vec3 uLight, uCam, uWheel;
    uniform vec4 uTint[14];
    uniform vec3 uBody; uniform float uBodyOn;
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
        ld = abs(fract(a * 14.0 / 6.2832 + r * 7.0 + 0.5) - 0.5) * 6.2832 * r / 14.0;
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
      c0 = vec3(0.025, 0.028, 0.04); c1 = vec3(0.17, 0.18, 0.23);
      if (uBodyOn > 0.5) { c0 = uBody * 0.42; c1 = min(uBody * 1.12 + 0.04, vec3(1.0)); }
      if (b == 20.0) { c0 = vec3(0.01, 0.012, 0.02); c1 = vec3(0.08, 0.09, 0.13); }
      else if (b == 21.0 || b == 22.0) { c0 = vec3(0.55, 0.45, 0.32); c1 = vec3(1.0, 0.86, 0.62); }
      else if (b == 25.0) { c0 = vec3(0.35, 0.02, 0.03); c1 = vec3(0.85, 0.08, 0.08); }
      else if (b == 35.0) { c0 = vec3(0.5, 0.25, 0.02); c1 = vec3(1.0, 0.55, 0.1); }
      else if (b == 23.0 || b == 24.0 || b == 28.0 || b == 34.0 || b == 39.0) { c0 = vec3(0.008, 0.008, 0.012); c1 = vec3(0.05, 0.05, 0.065); }
      else if (b == 29.0) { c0 = vec3(0.01, 0.01, 0.014); c1 = vec3(0.05, 0.05, 0.06); }
      else if (b == 31.0) { c0 = vec3(0.0); c1 = vec3(0.02); }
      else if (b == 26.0) { c0 = vec3(0.4); c1 = vec3(0.85); }
      else if (b == 30.0) { c0 = vec3(0.25, 0.26, 0.28); c1 = vec3(0.7, 0.72, 0.76); }
      else if (b == 27.0) { c0 = vec3(0.02, 0.02, 0.03); c1 = vec3(0.1, 0.1, 0.13); }
    }
    void main() {
      vec3 n = normalize(vNrm);
      bool inside = !gl_FrontFacing;
      if (inside) n = -n;
      vec2 c = classify(vPos, n, vPar);
      float id = inside ? 31.0 : c.x;
      if (uMode > 0.5) { gl_FragColor = vec4(n * 0.5 + 0.5, id / 255.0); return; }
      float v = floor(id / 64.0 + 0.001), b = id - v * 64.0;
      vec3 c0, c1; pal(b, c0, c1);
      if (v == 1.0) { c0 = vec3(0.005); c1 = vec3(0.04); }
      vec3 V = normalize(uCam - vPos);
      float sh = clamp(0.2 + 0.8 * max(dot(n, uLight), 0.0), 0.0, 1.0);
      vec3 col = mix(c0, c1, sh);
      col += pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0) * vec3(0.16, 0.18, 0.22);
      col += pow(max(dot(reflect(-V, n), uLight), 0.0), 40.0) * 0.6 * step(b, 19.5);
      if (b == 20.0) col += 0.07 * smoothstep(0.2, 0.9, n.y);
      vec4 t = vec4(0.0);
      for (int i = 1; i < 14; i++) { if (abs(float(i) - b) < 0.5) t = uTint[i]; }
      col = mix(col, t.rgb * (0.62 + 0.45 * sh), t.a);
      if (abs(b - uFlashId) < 0.5) col = mix(col, vec3(1.0), 0.5 * uFlashT);
      if (c.y < 100.0 && !inside) {
        float fw = max(length(fwidth(vPos)) * 0.75, 1e-6);
        float a = 1.0 - smoothstep(uPx * 0.5 - 0.6, uPx * 0.5 + 0.6, c.y / fw);
        col = mix(col, vec3(0.62, 0.66, 0.74), a * 0.45);
      }
      gl_FragColor = vec4(col, 1.0);
    }`;

  const shared = {
    uMode: {value: 0}, uLight: {value: new T.Vector3()}, uCam: {value: new T.Vector3()},
    uTint: {value: Array.from({length: 14}, () => new T.Vector4(0, 0, 0, 0))}, uFlashId: {value: -1}, uFlashT: {value: 0}, uPx: {value: 1},
    uBody: {value: new T.Vector3(.7, .7, .72)}, uBodyOn: {value: 0}
  };
  const setColor = hex => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) { shared.uBodyOn.value = 0; return; }
    const n = parseInt(m[1], 16), lin = v => Math.pow(v / 255, 1.25);
    shared.uBody.value.set(lin(n >> 16 & 255), lin(n >> 8 & 255), lin(n & 255)); shared.uBodyOn.value = 1;
  };
  if (opts.color) setColor(opts.color);
  const mat = (part, wheel = [0, 0, 0]) => new T.ShaderMaterial({
    uniforms: {...shared, uPart: {value: part}, uWheel: {value: new T.Vector3(...wheel)}},
    vertexShader: VS, fragmentShader: FS, side: T.DoubleSide, extensions: {derivatives: true}
  });

  const scene = new T.Scene(), car = new T.Group(); scene.add(car);
  let shadowMesh = null;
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
        a *= 0.38; gl_FragColor = vec4(vec3(0.8, 0.84, 0.9) * a, a);
      }`,
    depthTest: false, depthWrite: false, transparent: true,
    blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor
  });
  const edgeScene = new T.Scene(), orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  { const q = new T.Mesh(new T.PlaneGeometry(2, 2), edgeMat); q.frustumCulled = false; edgeScene.add(q); }

  const camera = new T.PerspectiveCamera(24, 1, .5, 60), target = new T.Vector3(0, .64, 0), R = 12;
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
  for (const P of [planPath(2.355, .9, .24, 1.92, 1), planPath(2.40, .9, .30, 1.68, -1)]) P.forEach((q, i) => { if (i % 3 === 0) for (const y of [.18, .52]) corners.push(new T.Vector3(q.x, y, q.z)); });
  for (const sg of [-1, 1]) {
    for (const [x, y, z] of [[XRF, 1.39, .62], [XRR, 1.39, .62], [-.37, 1.41, .55], [XA, .93, .8], [XC, .97, .8], [.80, 1.06, 1.035], [FA, 0, .84], [RA, 0, .84], [2.29, .82, .72], [-2.33, .97, .72]]) corners.push(new T.Vector3(x, y, sg * z));
  }
  if (opts.podium) for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; corners.push(new T.Vector3(Math.cos(a) * 3.0, -.2, Math.sin(a) * 3.0)); }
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
    shared.uMode.value = 1; camera.layers.set(0);
    renderer.setRenderTarget(idTarget); renderer.clear(); renderer.render(scene, camera);
    shared.uMode.value = 0; camera.layers.enableAll();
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
    if (!W) resize();
    if (W && !fixedZ) fixedZ = baseZoom();
    fitZ = fixedZ; render(); requestAnimationFrame(loop);
  }
  return {
    ctl, setColor,
    start() { active = true; if (!running) { running = true; requestAnimationFrame(loop); } },
    stop() { active = false; },
    dispose() {
      active = false;
      scene.traverse(o => { o.geometry && o.geometry.dispose(); if (o.material) { o.material.map && o.material.map.dispose(); o.material.dispose(); } });
      idTarget.dispose(); renderer.dispose();
      try { renderer.forceContextLoss(); } catch (e) {}
    }
  };
}


async function start() {
  wanted = true;
  try {
    await loadThree();
    if (!car) car = buildCar(window.THREE, document.getElementById("menu-car"), document.getElementById("menu-car-cv"));
    if (wanted) car.start();
  } catch (e) { console.error(e); }
}
function stop() { wanted = false; car && car.stop(); }
// отдельная сцена (аукцион): свой холст, цвет кузова, подиум
async function create(stage, cv, opts) {
  await loadThree();
  return buildCar(window.THREE, stage, cv, opts);
}
return {start, stop, create};
})();
