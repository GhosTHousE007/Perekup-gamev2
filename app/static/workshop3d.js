// Мастерская: машина игрока в 3D на белом фоне, в своём цвете, со всеми косяками.
window.Workshop3D = (() => {
const PID = {hood:1, roof:2, trunk:3, fbumper:4, rbumper:5, fl_fender:6, fr_fender:7, fl_door:8, fr_door:9, rl_door:10, rr_door:11, rl_fender:12, rr_fender:13};
const KEY_BY_ID = Object.fromEntries(Object.entries(PID).map(([k, v]) => [v, k]));
const NAMES = {hood:"Капот", roof:"Крыша", trunk:"Крышка багажника", fbumper:"Передний бампер", rbumper:"Задний бампер",
  fl_fender:"Переднее левое крыло", fr_fender:"Переднее правое крыло", fl_door:"Передняя левая дверь", fr_door:"Передняя правая дверь",
  rl_door:"Задняя левая дверь", rr_door:"Задняя правая дверь", rl_fender:"Заднее левое крыло", rr_fender:"Заднее правое крыло"};
const OTHER = {20:"Стекло", 21:"Фара", 22:"Фара", 23:"Решётка", 24:"Ноздри", 25:"Фонарь", 26:"Номер", 27:"Порог", 28:"Уплотнитель", 29:"Шина", 30:"Диск", 31:"Арка", 32:"Зеркало", 33:"Передняя панель", 34:"Передняя панель", 35:"Поворотник", 36:"Кузов", 37:"Подкапотное", 38:"Салон", 39:"Выхлоп"};
const state = v => v < 180 ? "ok" : v < 500 ? "warn" : "bad";
const STATE_TEXT = {ok:"родная краска", warn:"перекрас", bad:"шпаклёвка"};
const STATE_RGB = {ok:[56,211,154], warn:[255,176,40], bad:[235,60,70]};

let el = null, api = null, loading = null, values = {}, measured = {}, onClose = null;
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
  // Размеры берём из модели: центры колёс, радиусы арок
  // модель — E34 или своя модель машины (setModel): колёса и арки — из неё
  let D = CarModel.data, M = D.meta, WH = M.wheels;
  let FA = WH[0][0], RA = WH[2][0], WCY = (WH[0][1] + WH[2][1]) / 2, ARF = M.arch[0], ARR = M.arch[1];

  // Где у машины фары, фонари, зеркала, стекло и панели. У E34 всё снято с неё; у своей модели — считаем по ней,
  // а точки дефектов и рамки деталей переносим с E34 на ту же панель (box — откуда брали).
  const E34 = {head: [2.2, .59, .55], tail: [-2.22, .77, .68], mir: [.61, .98, .84], lamp: [1.9, .6, .58, -.16], wind: [.72, 1.107, .32, .3], ty: .64, len: 4.72, wid: 1.8, P: null};
  function gauge(d) {
    const m = d.meta || {};
    if (!Array.isArray(m.hinges) || !m.parts) return E34;
    const P = d.pos, I = d.idx, N = d.tid.length;
    const box = ok => { const lo = [9, 9, 9], hi = [-9, -9, -9]; let n = 0;
      for (let t = 0; t < N; t++) for (let j = 0; j < 3; j++) { const a = I[t * 3 + j] * 3, q = [P[a], P[a + 1], P[a + 2]]; if (!ok(d.tid[t], q, a)) continue; n++; for (let k = 0; k < 3; k++) { if (q[k] < lo[k]) lo[k] = q[k]; if (q[k] > hi[k]) hi[k] = q[k]; } }
      return n ? {lo, hi, c: lo.map((v, k) => (v + hi[k]) / 2)} : null; };
    const dims = m.dims || [4.7, 1.43, 1.8], pd = m.parts[9] || m.parts[8];
    const hs = m.heads && m.heads[1], ts = m.tails && m.tails[1];
    const mir = box((id, q) => id === 32 && q[2] > .5), gw = box((id, q, a) => id === 20 && d.nrm[a] > .3 && q[0] > (pd ? pd[0][0] : 0) - .3);
    const dg = box((id, q) => id === 20 && q[2] > .5 && pd && q[0] > pd[0][0] && q[0] < pd[1][0]);
    const g = {...E34, P: m.parts, ty: .45 * dims[1], len: dims[0], wid: Math.min(dims[2], (pd ? pd[1][2] * 2 : 1.8) + .1), belt: dg ? dg.lo[1] : dims[1] * .66, roof: dims[1]};
    if (hs) { g.head = [hs[0], hs[1], Math.abs(hs[2])]; g.lamp = [hs[0] - .45, hs[1], Math.abs(hs[2]), pd ? pd[0][0] : -.16]; }
    if (ts) g.tail = [ts[0], ts[1], Math.abs(ts[2])];
    if (mir) g.mir = mir.c;
    if (gw) g.wind = [gw.c[0], gw.c[1], .32, .3];
    // точка на E34 → та же точка на этой машине (камера у детали)
    const all = box(id => id !== 40), W = m.wheels, dr = pd || [[-.27], [.89]];
    const KX = [[-2.36, all.lo[0]], [-1.26, W ? W[2][0] : -1.26], [-.27, dr[0][0]], [.89, dr[1][0]], [1.5, W ? W[0][0] : 1.5], [2.36, all.hi[0]]];
    for (let i = 1; i < KX.length; i++) if (KX[i][1] <= KX[i - 1][1]) KX[i][1] = KX[i - 1][1] + .01;
    g.map = t => { let i = 0; while (i < 4 && t[0] > KX[i + 1][0]) i++;
      return [lerp(KX[i][1], KX[i + 1][1], (t[0] - KX[i][0]) / (KX[i + 1][0] - KX[i][0])), t[1] * dims[1] / 1.43, t[2] * g.wid / 1.8]; };
    return g;
  }
  let G = gauge(D);

  // ---------- шейдеры: id детали и цвет из текстур лежат в вершинах модели ----------
  const VS = CarModel.VS;
  const FS = `
    uniform float uMode, uFlashId, uFlashT;
    uniform vec3 uLight, uCam, uBody;
    uniform float uMiss[14]; uniform vec4 uBreak;
    uniform vec4 uLamp; uniform vec4 uWind;      // фары: дальше какого x, высота, |z|; w — где кончается передняя дверь. Лобовое: точка удара, w — порог n.x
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
    // разбитое стекло: паутина трещин от точки удара, выбитые куски (q — координаты на стекле, м)
    vec3 glassBreak(vec3 col, vec2 q, float R, float seed, float sh) {
      float r = length(q);
      if (r > R * 1.05) return col;
      float a = atan(q.y, q.x), e = 0.0;
      for (int k = 0; k < 9; k++) {
        float fk = float(k);
        float ang = (fk + 0.4 * (h1(seed + fk * 3.1) - 0.5)) * 0.6981317 - 3.1415927;
        float len = R * (0.5 + 0.5 * h1(seed + fk * 7.7));
        float bend = 0.18 * (vn(vec2(r * 40.0, fk + seed)) - 0.5);
        float da = mod(a - ang + 3.1415927, 6.2831853) - 3.1415927 + bend;
        float w = R * (0.008 + 0.01 * (1.0 - r / len));
        e = max(e, (1.0 - smoothstep(w * 0.45, w, abs(sin(da)) * r)) * step(abs(da), 1.2) * (1.0 - smoothstep(len * 0.75, len, r)));
      }
      float seg = floor((a + 3.1415927) / 0.6981317);
      for (int k = 0; k < 3; k++) {
        float fk = float(k);
        float rr = R * (0.16 + 0.24 * fk + 0.05 * h1(seed + fk * 5.3)) * (1.0 + 0.1 * sin(a * 5.0 + fk * 2.0 + seed));
        e = max(e, (1.0 - smoothstep(R * 0.004, R * 0.012, abs(r - rr))) * step(0.4, h1(seg * 1.37 + fk * 11.0 + seed)));
      }
      float hole = step(0.74, h1(seg * 1.7 + floor(r / (R * 0.2)) * 3.3 + seed)) * (1.0 - smoothstep(R * 0.45, R * 0.55, r));
      float core = 1.0 - smoothstep(R * 0.03, R * 0.07, r);
      vec3 c = mix(col, vec3(0.015, 0.016, 0.02), hole * 0.85);
      return mix(c, vec3(0.86, 0.88, 0.9) * (0.75 + 0.35 * sh), max(e, core) * 0.9);
    }
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId;
    float missing(float k) { float r = 0.0; for (int i = 1; i < 14; i++) { if (abs(float(i) - k) < 0.5) r = uMiss[i]; } return r; }
    void main() {
      vec3 n = normalize(vNrm);
      bool inside = !gl_FrontFacing;
      float id0 = floor(vId + 0.5);                       // интерполяция varying даёт 19.9999 вместо 20 — округляем
      bool vinyl = id0 > 127.5 && !inside; if (id0 > 127.5) id0 -= 128.0;      // наклейка на панели
      float v = floor(id0 / 64.0 + 0.001), b = id0 - v * 64.0;
      // снятые детали: сама панель, её отделка и то, что на ней висит (зеркало, стекло двери, повторитель)
      float gone = b < 13.5 ? missing(b) : 0.0;
      float L = vPos.z < 0.0 ? 0.0 : 1.0;
      if (b == 32.0) gone = missing(8.0 + L);
      else if (b == 35.0) gone = missing(6.0 + L);
      else if (b == 20.0 && abs(n.z) > 0.6) gone = missing((vPos.x > uLamp.w ? 8.0 : 10.0) + L);
      else if ((b == 21.0 || b == 22.0) && vPos.x > uLamp.x && (L > 0.5 ? uBreak.y : uBreak.x) > 1.5) gone = 1.0;   // фары нет
      if (gone > 0.5) discard;
      if (inside) n = -n;
      float id = inside && id0 != 40.0 ? 38.0 : id0;        // изнанка — «салон», не колесо
      if (uMode > 0.5) { gl_FragColor = vec4(n * 0.5 + 0.5, id / 255.0); return; }
      v = floor(id / 64.0 + 0.001); b = id - v * 64.0;
      bool paint = v < 0.5 && (b < 13.5 || b == 27.0 || b == 32.0 || b == 34.0 || b == 36.0);
      vec3 c0 = vCol * 0.35, c1 = vCol * 1.05;
      if (paint) {
        c0 = uBody * 0.42; c1 = min(uBody * 1.12 + 0.04, vec3(1.0));
        if (b == 27.0 || b == 34.0 || b == 36.0) { c0 *= 0.85; c1 *= 0.85; }
      }
      else if (b == 20.0) { c0 = vec3(0.03, 0.035, 0.045); c1 = vec3(0.2, 0.23, 0.28); }
      else if (b == 21.0 || b == 22.0) { c0 = vCol * 0.55 + 0.06; c1 = vCol * 1.15 + 0.22; }
      else if (b == 25.0 || b == 35.0) { c0 = vCol * 0.5; c1 = min(vCol * 1.3 + 0.04, vec3(1.0)); }
      else if (b == 30.0) { c0 = vCol * 0.45; c1 = min(vCol * 1.12, vec3(1.0)); }
      else if (b == 31.0) { c0 = vec3(0.01); c1 = vec3(0.04); }
      if (vinyl) { c0 = vCol * 0.42; c1 = min(vCol * 1.12 + 0.04, vec3(1.0)); }
      vec3 V = normalize(uCam - vPos);
      // ---- мелкие дефекты кузова: рыжики, сколы, царапины, вмятины, гниль, мутный лак ----
      vec3 dcol = vec3(0.0); float da = 0.0, dspec = 1.0, dlight = 0.0; vec3 nP = vec3(0.0);
      if (!inside && paint && b < 14.0) {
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
      if (paint || b == 20.0 || b == 21.0) col += pow(max(dot(reflect(-V, n), uLight), 0.0), 36.0) * 0.45 * dspec;
      if (b == 20.0) col += 0.07 * smoothstep(0.2, 0.9, n.y);
      col = mix(col, dcol * (0.42 + 0.72 * sh), clamp(da, 0.0, 1.0));
      col += dlight;
      // цветом ничего не подсвечиваем: поломки видно на самой машине
      if (!inside && (b == 21.0 || b == 22.0) && vPos.x > uLamp.x && (L > 0.5 ? uBreak.y : uBreak.x) > 0.5)
        col = glassBreak(col, vec2(vPos.z - (L > 0.5 ? uLamp.z : -uLamp.z), vPos.y - uLamp.y), 0.16, L > 0.5 ? 5.3 : 2.1, sh);
      if (!inside && b == 20.0 && n.x > uWind.w && vPos.x > uWind.x - 0.75 && uBreak.z > 0.5) {
        vec3 d = vPos - uWind.xyz;
        vec3 t1 = normalize(cross(n, vec3(0.0, 1.0, 0.0))), t2 = normalize(cross(n, t1));
        col = glassBreak(col, vec2(dot(d, t1), dot(d, t2)), 0.34, 7.7, sh);
      }
      if (abs(b - uFlashId) < 0.5) col = mix(col, vec3(1.0), 0.5 * uFlashT);
      gl_FragColor = vec4(col, 1.0);
    }`;

  const shared = {
    uMode: {value: 0}, uLight: {value: new T.Vector3()}, uCam: {value: new T.Vector3()},
    uTint: {value: Array.from({length: 14}, () => new T.Vector4(0, 0, 0, 0))}, uBody: {value: new T.Vector3(.7, .7, .72)}, uExtra: {value: Array.from({length: 12}, () => new T.Vector4(0, 0, 0, 0))}, uFlashId: {value: -1}, uFlashT: {value: 0}, uPx: {value: 1},
    uMiss: {value: new Array(14).fill(0)}, uBreak: {value: new T.Vector4(0, 0, 0, 0)}, uLamp: {value: new T.Vector4(1.9, .6, .58, -.16)}, uWind: {value: new T.Vector4(.72, 1.107, .32, .3)},
    uDA: {value: Array.from({length: 12}, () => new T.Vector4(0, 0, 0, 0))}, uDB: {value: Array.from({length: 12}, () => new T.Vector4(0, 0, 0, 0))}, uDC: {value: Array.from({length: 12}, () => new T.Vector4(0, 0, 0, 0))}
  };

  const scene = new T.Scene(), car = new T.Group(); scene.add(car);
  const carMesh = new T.Mesh(CarModel.geometryOf(T, D), new T.ShaderMaterial({uniforms: shared, vertexShader: VS, fragmentShader: FS, side: T.DoubleSide}));
  car.add(carMesh);

  // мягкая тень на полу (только в цветном проходе)
  let shadowMesh = null;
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
        a *= 0.55; gl_FragColor = vec4(vec3(0.1, 0.11, 0.13) * a, a);
      }`,
    depthTest: false, depthWrite: false, transparent: true,
    blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor
  });
  const edgeScene = new T.Scene(), orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  { const q = new T.Mesh(new T.PlaneGeometry(2, 2), edgeMat); q.frustumCulled = false; edgeScene.add(q); }

  const MAXZ = 7;
  const camera = new T.PerspectiveCamera(24, 1, 4, 30), target = new T.Vector3(0, .64, 0), R = 12;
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

  const corners = CarModel.corners(T);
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
  const ANCH = {   // точки на поверхности модели и направление, откуда подпись видна
    hood: [[1.7, .861, 0, .15, 1, 0]], roof: [[-.37, 1.426, 0, 0, 1, 0]],
    trunk: [[-1.92, 1.034, 0, 0, 1, 0], [-2.259, .66, 0, -1, 0, 0]],
    fbumper: [[2.348, .425, 0, 1, 0, 0], [2.178, .425, -.786, .45, 0, -.9], [2.178, .425, .786, .45, 0, .9]],
    rbumper: [[-2.345, .435, 0, -1, 0, 0], [-2.232, .435, -.798, -.5, 0, -.87], [-2.232, .435, .798, -.5, 0, .87]],
    fl_fender: [[1.62, .787, -.775, 0, .15, -1]], fr_fender: [[1.62, .787, .775, 0, .15, 1]],
    fl_door: [[.52, .62, -.858, 0, 0, -1]], fr_door: [[.52, .62, .858, 0, 0, 1]],
    rl_door: [[-.48, .62, -.866, 0, 0, -1]], rr_door: [[-.48, .62, .866, 0, 0, 1]],
    rl_fender: [[-1.62, .795, -.83, 0, .15, -1]], rr_fender: [[-1.62, .795, .83, 0, .15, 1]]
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
    // Цифры на машине не показываем вообще — они только в окошке детали слева сверху.
    for (const el0 of Object.values(wearEls)) el0.style.display = "none";
    return;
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
    const g = G;
    if (base === 21 || base === 22 || base === 35) return nearest([["headlight_l", g.head[0], g.head[1], -g.head[2]], ["headlight_r", ...g.head]]);
    if (base === 25) return nearest([["taillight_l", g.tail[0], g.tail[1], -g.tail[2]], ["taillight_r", ...g.tail]]);
    if (base === 20) return n[0] > .3 ? "windshield" : n[0] < -.3 ? "rear_glass" : (n[2] < 0 ? "glass_l" : "glass_r");
    if (base === 29 || base === 30 || base === 31) return nearest(WHEELS);
    if (base === 32) return nearest([["mirror_l", g.mir[0], g.mir[1], -g.mir[2]], ["mirror_r", ...g.mir]]);
    if (base === 23 || base === 24 || base === 33 || base === 34) return "front";
    if (base === 37) return "hood";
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
    fender_f: SIDE(.85, 2.3, .25, .95), door_f: SIDE(-.25, .88, .25, 1.0), door_r: SIDE(-1.2, -.12, .25, 1.0), fender_r: SIDE(-2.3, -.75, .25, 1.05),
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
    const lo = new T.Vector3(), hi = new T.Vector3(), own = G.P && PID[key] && G.P[PID[key]];
    if (own) { lo.set(...own[0]).addScalar(-.06); hi.set(...own[1]).addScalar(.06); }
    else if (b && !G.P) { lo.set(...b[0]); hi.set(...b[1]); }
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
    focusBox = null; allBtn.classList.remove("on"); zoomGoal = 1; tgoal = new T.Vector3(0, G.ty, 0); unlockAfter = true;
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
  // для лучей наклеек — отдельная сетка на каждую панель (только окрашенная часть): быстро и без промахов по стёклам и молдингам
  const pickMat = new T.MeshBasicMaterial({side: T.DoubleSide}), panelMesh = {};
  const panelOf = pid => panelMesh[pid] || (panelMesh[pid] = new T.Mesh(CarModel.geometryOf(T, D, id => id === pid || id === pid + 128), pickMat));
  const SL = {
    door_f: [[.62, .38], [.30, .58], [.82, .70]], door_r: [[-.55, .60], [-.30, .40], [-.72, .72]],
    fender_f: [[1.48, .80], [1.76, .76], [2.03, .58]], fender_r: [[-1.25, .80], [-1.95, .62], [-1.58, .86]],
    hood: [[1.6, .25], [1.85, -.3], [1.35, .05]], roof: [[-.66, 0], [-.52, .42], [-.74, -.42]], trunk: [[-1.95, .3], [-1.85, -.35], [-2.02, .5]]
  };
  // панель другой машины: та же доля длины и высоты, что у E34; нет задних дверей (купе) — боковина у проёма
  const FROM = {door_f: [-.27, .89, .22, .98], door_r: [-1.2, -.12, .22, .98], fender_f: [.85, 2.3, .25, .92], fender_r: [-2.3, -.75, .25, .98],
                hood: [.95, 2.33], roof: [-.95, .2], trunk: [-2.3, -1.45]};
  function ownRays(key, i, pid) {
    const b = G.P[pid]; if (!b) return [];
    const side = key[1] === "r" ? 1 : -1, W2 = Math.max(Math.abs(b[0][2]), Math.abs(b[1][2]));
    const kind = /_door$/.test(key) ? (key[0] === "f" ? "door_f" : "door_r") : /_fender$/.test(key) ? (key[0] === "f" ? "fender_f" : "fender_r") : key;
    const out = [], F = FROM[kind];
    if (SL[kind] && F && F.length === 4) {
      const top = Math.min(b[1][1], G.belt), sd = (x, y) => [[x, y, side * 3], [0, 0, -side]];
      for (const j of [i, (i + 1) % 3, (i + 2) % 3]) { const [x, y] = SL[kind][j]; out.push(sd(lerp(b[0][0], b[1][0], (x - F[0]) / (F[1] - F[0])), lerp(b[0][1], top, (y - F[2]) / (F[3] - F[2])))); }
    } else if (SL[kind] && F) {
      for (const j of [i, (i + 1) % 3, (i + 2) % 3]) for (const kx of [0, .12, -.12]) {
        const [x, z] = SL[kind][j], u = clamp((x - F[0]) / (F[1] - F[0]) + kx, .05, .95);
        out.push([[kind === "roof" ? lerp(b[0][0] + (b[1][0] - b[0][0]) * .3, b[0][0] + (b[1][0] - b[0][0]) * .75, u) : lerp(b[0][0], b[1][0], u), 4, z / .8 * W2 * .85], [0, -1, 0]]);
      }
      if (kind === "trunk") { const y = lerp(b[0][1], b[1][1], .4); out.unshift([[-4.5, y, [.3, -.35, .1][i] * W2 / .8], [1, 0, 0]]); }     // пятая дверь и борт — сзади, а не сверху
    } else if (kind === "fbumper" || kind === "rbumper") {
      const f = kind[0] === "f" ? 1 : -1, y = (b[0][1] + b[1][1]) / 2, x = (b[0][0] + b[1][0]) / 2;
      for (const j of [i, (i + 1) % 3, (i + 2) % 3]) for (const dy of [0, .12, -.12]) out.push([[[x, y + dy, 3], [0, 0, -1]], [[f * 4.5, y + dy, f * .45], [-f, 0, 0]], [[x, y + dy, -3], [0, 0, 1]]][j]);
    }
    out.push([[b[2][0], b[2][1], b[2][2] + Math.sign(b[2][2] || side) * 2], [0, 0, -Math.sign(b[2][2] || side)]]);
    return out;
  }
  function slotRay(key, i) {
    const side = key[1] === "r" ? 1 : -1;
    const sideRay = (x, y) => [[x, y, side * 3], [0, 0, -side]];
    if (/_door$/.test(key)) return sideRay(...(key[0] === "f" ? SL.door_f : SL.door_r)[i]);
    if (/_fender$/.test(key)) return sideRay(...(key[0] === "f" ? SL.fender_f : SL.fender_r)[i]);
    if (SL[key]) { const [x, z] = SL[key][i]; return [[x, 3, z], [0, -1, 0]]; }
    if (key === "fbumper") return [[[2.2, .3, 3], [0, 0, -1]], [[3.5, .38, .45], [-1, 0, 0]], [[2.2, .3, -3], [0, 0, 1]]][i];
    if (key === "rbumper") return [[[-2.25, .42, 3], [0, 0, -1]], [[-3.5, .4, -.45], [1, 0, 0]], [[-2.25, .42, -3], [0, 0, 1]]][i];
    return null;
  }
  function surf(o, d, pid) {
    ray.set(new T.Vector3(...o), new T.Vector3(...d).normalize());
    const hit = ray.intersectObject(panelOf(pid), false)[0];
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
      const alt = G.P && !G.P[PID[p.key]] ? {rl_door: PID.rl_fender, rr_door: PID.rr_fender, rbumper: PID.trunk}[p.key] : 0;
      const pid = alt || PID[p.key];
      if (!pid || !(p.defects || []).length) continue;
      p.defects.forEach((d, j) => {
        const h = k => frac(Math.sin((d.s + 1) * 91.7 + k * 13.1 + pid * 7.7) * 43758.5);
        const slot = (Math.min(2, Math.floor(d.s * 3)) + j) % 3;
        const sl = d.t === "haze" ? 0 : slot;
        let hit = null;
        if (G.P) { for (const r of ownRays(p.key, sl, pid)) if ((hit = surf(r[0], r[1], pid))) break; }
        else { const r0 = slotRay(p.key, sl); if (r0) hit = surf(r0[0], r0[1], pid); }
        if (!hit) return;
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
          const ax = /^f/.test(p.key) ? FA : RA, ar = /^f/.test(p.key) ? ARF : ARR, side = p.key[1] === "r" ? 1 : -1;
          const hh = surf([ax + .06, WCY + ar + .03, side * 3], [0, 0, -side], pid) || surf([ax - .05, WCY + ar + .07, side * 3], [0, 0, -side], pid) || hit;
          main.push({a: [hh.p.x, hh.p.y, hh.p.z, .2], b: [t, pid, 1, seed], c: [ax, WCY, ar, 0]});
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
    // своя модель машины («копейка», W140…): кузов, колёса, арки и кадр — её
    setModel(d) {
      if (!d || d === D) return;
      D = d; M = d.meta || {};
      if (M.wheels && M.wheels.length === 4) WH = M.wheels;
      FA = WH[0][0]; RA = WH[2][0]; WCY = (WH[0][1] + WH[2][1]) / 2;
      if (M.arch) { ARF = M.arch[0]; ARR = M.arch[1]; }
      G = gauge(d);
      shared.uLamp.value.set(...G.lamp); shared.uWind.value.set(...G.wind);
      if (shadowMesh) shadowMesh.scale.set(G.len / 4.72, G.wid / 1.8, 1);
      target.y = G.ty;
      const old = carMesh.geometry; carMesh.geometry = CarModel.geometryOf(T, d); old.dispose();
      corners.length = 0; (M.pts || []).forEach(p => corners.push(new T.Vector3(p[0], p[1], p[2])));
      for (const k in panelMesh) { panelMesh[k].geometry.dispose(); delete panelMesh[k]; }
      WHEELS.forEach((w, i) => { w[1] = i < 2 ? FA : RA; w[2] = WCY; w[3] = Math.sign(w[3]) * Math.max(.6, Math.abs(WH[i][2]) + .08); });
      fitZ = 0; poke();
    },
    get model() { return D; },
    start() {
      active = true; auto = true; yaw = 0.85; pitch = 0.22; zoom = 1; vYaw = 0; targetYaw = targetPitch = null; fitZ = 0;
      target.set(0, G.ty, 0); zoomGoal = null; tgoal = null; lockFit = false; unlockAfter = false;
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
    missing(keys) {
      const m = new Array(14).fill(0); for (const k of keys || []) if (PID[k]) m[PID[k]] = 1; shared.uMiss.value = m;
      (car.userData.plates || []).forEach(p => { p.visible = p.position.x > 0 ? !m[PID.fbumper] : !m[PID.rbumper] && !m[PID.trunk]; });     // нет бампера — нет и номера
      poke(30);
    },
    // номер машины: рисуется только в цветном проходе, контуров у него нет
    plate(text) { CarModel.putPlate(T, car, D, text, 0xe4e4e0); car.userData.plates.forEach(m => m.layers.set(1)); poke(); },
    breaks(v) { shared.uBreak.value.set(v[0], v[1], v[2], v[3]); poke(30); },
    extra(list) { shared.uExtra.value.forEach((v, i) => { const e = list[i]; if (e) v.set(e[0], e[1], e[2], 0); else v.set(0, 0, 0, 0); }); poke(); },
    remark() { shared.uTint.value.forEach(v => v.set(0, 0, 0, 0)); for (const key of Object.keys(measured)) this.mark(key); poke(5); },
    focus(y, p, z, t) {
      auto = false; vYaw = 0; focusBox = null; allBtn.classList.remove("on");
      targetYaw = yaw + (((y - yaw) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
      if (G.map) t = G.map(t);
      targetPitch = p; zoomGoal = z; tgoal = new T.Vector3(t[0], t[1], t[2]); lockFit = true; unlockAfter = false; poke(60);
    },
    unfocus() { focusBox = null; allBtn.classList.remove("on"); zoomGoal = 1; targetPitch = .22; tgoal = new T.Vector3(0, G.ty, 0); unlockAfter = true; poke(60); },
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
  // Цветом ничего не подсвечиваем — поломки видны на самой машине: трещины на фаре и лобовом, вмятины, снятые детали.
  const has = k => (issues[k] || []).some(l => l.state === "bad" || l.state === "warn");
  const w = wreckInfo || {}, br = k => has(k) || (w.broken || []).includes(k), gone = k => (w.missing || []).includes(k);
  const lamp = k => gone(k) ? 2 : br(k) ? 1 : 0;
  api.breaks([lamp("headlight_l"), lamp("headlight_r"), br("windshield") ? 1 : 0, 0]);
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
  if (api && opts.car) modelFor(opts.car).then(d => { if (api && d && d !== api.model) { api.setModel(d); api.bodyDefects(bodyPanels, wreckInfo); } });
}
// своя 3D-модель машины, если она есть; иначе E34
const modelFor = car => CarModel.fetchModel(CarModel.urlFor(car)).catch(() => CarModel.data);

async function open(opts) {
  if (!el) bindEls();
  el.peek && el.peek.classList.remove("on");
  onClose = opts.onClose || null;
  setData(opts);
  el.root.classList.remove("hidden");
  try {
    await Promise.all([loadThree(), CarModel.load()]);
    const d = await modelFor(opts.car);
    if (!api) api = build3D(window.THREE);
    api.setModel(d); api.plate(opts.car && opts.car.plate);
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
