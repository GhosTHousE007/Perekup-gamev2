// Перекуп — кузовной ремонт и покраска руками: шлифовка, шпаклёвка, проявка, грунт, база, лак, сушка, полировка, рихтовка.
// Paint.run(flowId, opts) → Promise<{ok, quality, notes, used}>
// Слои кузова живут в текстурах 600×800 и рисуются шейдером со студийными отражениями.
window.Paint = (() => {
"use strict";
const LW = 300, LH = 400, SS = 2, SW = LW * SS, SH = LH * SS, N = SW * SH;
const OFF = 56;                       // инструмент над пальцем, чтобы видеть работу
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const $ = (s, r = document) => r.querySelector(s);
const f1 = n => Math.round(n * 10) / 10;

// ---------- шум ----------
function hash2(x, y) { let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, o = 4) { let s = 0, a = .5; for (let i = 0; i < o; i++) { s += a * vnoise(x, y); x = x * 2.03 + 1.7; y = y * 2.03 + 9.2; a *= .5; } return s; }

// ---------- состояние кузова ----------
// T0: ржавчина, глубина шлифовки старой краски (0 цела … 255 металл), шпаклёвка (255 = 4 мм), проявка
// T1: грунт, гладкость грунта, база, лак
// T2: блеск лака, маскировка, мокрое/паста, вмятина (255 = 4 мм)
// T3: риски (грубость шлифовки), подтёки, сварка споттера, потёк ржавчины / раковины
const T = [new Uint8Array(N * 4), new Uint8Array(N * 4), new Uint8Array(N * 4), new Uint8Array(N * 4), new Uint8Array(N * 4)];
const [T0, T1, T2, T3, T4] = T;
// точные высоты (0…255 = 0…4 мм) — для гладкой картинки; в T0/T2 лежат округлённые копии для логики
const DF = new Float32Array(N), PF = new Float32Array(N);
function encH(i) {
  const o = i * 4, d = Math.round(clamp(DF[i], 0, 255) * 257), p = Math.round(clamp(PF[i], 0, 255) * 257);
  T4[o] = d >> 8; T4[o + 1] = d & 255; T4[o + 2] = p >> 8; T4[o + 3] = p & 255;
  T2[o + 3] = Math.round(clamp(DF[i], 0, 255)); T0[o + 2] = Math.round(clamp(PF[i], 0, 255));
}
const setDent = (i, v) => { DF[i] = clamp(v, 0, 255); encH(i); };
const setPutty = (i, v) => { PF[i] = clamp(v, 0, 255); encH(i); };
const RUST = 0, DEPTH = 1, PUTTY = 2, GUIDE = 3, PRIMER = 0, PSM = 1, BASE = 2, CLEAR = 3, GLOSS = 0, MASK = 1, WET = 2, DENT = 3, RISK = 0, DRIP = 1, WELD = 2, STAIN = 3;
const dirty = [[0, SH - 1], [0, SH - 1], [0, SH - 1], [0, SH - 1], [0, SH - 1]];
const zone = new Uint8Array(N), okA = new Uint8Array(N), flag = new Uint8Array(N), keep = new Uint8Array(N);
let zoneN = 0, okN = 0, cond = null;
const markAll = () => dirty.forEach(d => { d[0] = 0; d[1] = SH - 1; });
const pit = i => T0[i * 4 + DEPTH] >= 235 ? T3[i * 4 + STAIN] * .12 : 0;
const fillLevel = i => DF[i] + pit(i);

function track(i) {
  if (!zone[i]) return;
  const o = cond(i) ? 1 : 0;
  if (o !== okA[i]) { okA[i] = o; okN += o ? 1 : -1; }
}
function setZone(fn, c) {
  cond = c; zoneN = 0; okN = 0;
  for (let i = 0; i < N; i++) {
    const z = fn(i) ? 1 : 0; zone[i] = z;
    if (z) { zoneN++; const o = c(i) ? 1 : 0; okA[i] = o; okN += o; } else okA[i] = 0;
  }
  zoneBox = null;
}
const progress = () => zoneN ? okN / zoneN : 1;
let zoneBox = null;
function zoneBounds() {
  if (zoneBox) return zoneBox;
  let x0 = SW, y0 = SH, x1 = 0, y1 = 0;
  for (let y = 0; y < SH; y++) { const row = y * SW; for (let x = 0; x < SW; x++) if (zone[row + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  return zoneBox = {x0: x0 / SS, y0: y0 / SS, x1: x1 / SS, y1: y1 / SS};
}

// Расстояние (в пикселях симуляции) до ближайшей клетки маски — фаска 3-4.
function distField(isSrc) {
  const D = new Float32Array(N), INF = 1e9;
  for (let i = 0; i < N; i++) D[i] = isSrc(i) ? 0 : INF;
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const i = y * SW + x; let d = D[i];
    if (x > 0) d = Math.min(d, D[i - 1] + 1);
    if (y > 0) { d = Math.min(d, D[i - SW] + 1); if (x > 0) d = Math.min(d, D[i - SW - 1] + 1.414); if (x < SW - 1) d = Math.min(d, D[i - SW + 1] + 1.414); }
    D[i] = d;
  }
  for (let y = SH - 1; y >= 0; y--) for (let x = SW - 1; x >= 0; x--) {
    const i = y * SW + x; let d = D[i];
    if (x < SW - 1) d = Math.min(d, D[i + 1] + 1);
    if (y < SH - 1) { d = Math.min(d, D[i + SW] + 1); if (x < SW - 1) d = Math.min(d, D[i + SW + 1] + 1.414); if (x > 0) d = Math.min(d, D[i + SW - 1] + 1.414); }
    D[i] = d;
  }
  return D;
}

// Кисть: обходит клетки круга радиуса R (в пикселях симуляции), вес — мягкий купол.
function stamp(cx, cy, R, texs, fn) {
  if (texs.indexOf(2) >= 0) wetOn = true;
  if ((texs.indexOf(0) >= 0 || texs.indexOf(2) >= 0) && texs.indexOf(4) < 0) texs = [...texs, 4];
  const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(SW - 1, Math.ceil(cx + R));
  const y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(SH - 1, Math.ceil(cy + R));
  if (x0 > x1 || y0 > y1) return;
  const R2 = R * R;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy, dy2 = dy * dy, row = y * SW;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx, d2 = dx * dx + dy2;
      if (d2 >= R2) continue;
      const q = 1 - d2 / R2;
      fn(row + x, q * q, dx, dy);
    }
  }
  for (const k of texs) { const d = dirty[k]; if (y0 < d[0]) d[0] = y0; if (y1 > d[1]) d[1] = y1; }
}
// Мазок от точки к точке (логические координаты), доза распределяется по пути.
function stroke(a, b, R, texs, fn, dose = 1) {
  const dist = Math.hypot(b.x - a.x, b.y - a.y), step = Math.max(1, R * .33), n = Math.max(1, Math.ceil(dist / step));
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    stamp((a.x + (b.x - a.x) * t) * SS, (a.y + (b.y - a.y) * t) * SS, R * SS, texs, (i, w, dx, dy) => fn(i, w * dose / n, dx, dy, w));
  }
}

// ---------- звук ----------
const AU = (() => {
  let ctx = null, master = null, on = true, nb = null;
  try { on = localStorage.getItem("pt-sound") !== "0"; } catch (e) {}
  function get() {
    try {
      if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ctx = new C(); master = ctx.createGain(); master.gain.value = .8; master.connect(ctx.destination); }
      if (ctx.state !== "running") ctx.resume()?.catch(() => {});
    } catch (e) { return null; }
    return ctx;
  }
  function noise(c) {
    if (nb) return nb;
    const n = c.sampleRate * 2; nb = c.createBuffer(1, n, c.sampleRate); const d = nb.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return nb;
  }
  const dummy = {set() {}, stop() {}};
  // Звук инструмента живёт, пока alive() говорит, что им правда работают. Сторож проверяет это сам, поэтому потерянное
  // «палец убран» (второй палец, свёрнутая игра, закончился шаг) больше не оставляет гул до перезахода.
  let live = null, guard = 0;
  function hush() { if (live) live.stop(); }
  function watch() {
    clearInterval(guard);
    guard = setInterval(() => { let ok = false; try { ok = live && live.alive(); } catch (e) {} if (!ok) { hush(); clearInterval(guard); } }, 150);
  }
  function loop(kind, alive) {
    hush();                               // инструмент в руке один — и звук один
    const c = get(); if (!c || !on) return dummy;
    const g = c.createGain(); g.gain.value = 0; g.connect(master);
    const src = c.createBufferSource(); src.buffer = noise(c); src.loop = true;
    const f = c.createBiquadFilter(); let osc = null;
    const hum = (type, fr, v) => { osc = c.createOscillator(); osc.type = type; osc.frequency.value = fr; const og = c.createGain(); og.gain.value = v; osc.connect(og); og.connect(g); osc.start(); };
    if (kind === "sander") { f.type = "bandpass"; f.frequency.value = 1500; f.Q.value = .8; hum("sawtooth", 122, .05); }
    else if (kind === "polisher") { f.type = "bandpass"; f.frequency.value = 520; f.Q.value = .9; hum("triangle", 74, .12); }
    else if (kind === "spray") { f.type = "highpass"; f.frequency.value = 2400; }
    else if (kind === "lamp") { f.type = "lowpass"; f.frequency.value = 400; hum("sine", 100, .06); }
    else { f.type = "lowpass"; f.frequency.value = 900; }
    src.connect(f); f.connect(g); src.start();
    let dead = false;
    const me = {
      alive,
      set(v, pitch) { if (dead) return; try { g.gain.setTargetAtTime(v, c.currentTime, .05); if (pitch && osc) osc.frequency.setTargetAtTime(pitch, c.currentTime, .08); if (pitch && kind === "sander") f.frequency.setTargetAtTime(pitch * 12, c.currentTime, .08); } catch (e) {} },
      stop() {
        if (dead) return; dead = true;
        if (live === me) live = null;
        try { g.gain.cancelScheduledValues(c.currentTime); g.gain.setTargetAtTime(0, c.currentTime, .05); } catch (e) {}
        setTimeout(() => { for (const f of [() => g.disconnect(), () => src.stop(), () => osc && osc.stop()]) try { f(); } catch (e) {} }, 400);
      }
    };
    live = me; watch();
    return me;
  }
  function burst(dur, freq, q, vol, type = "bandpass") {
    const c = get(); if (!c || !on) return;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = noise(c); f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(); s.stop(c.currentTime + dur + .05);
  }
  function tone(freq, dur, vol, type = "sine", to) {
    const c = get(); if (!c || !on) return;
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, c.currentTime);
    if (to) o.frequency.exponentialRampToValueAtTime(to, c.currentTime + dur);
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + dur);
    o.connect(g); g.connect(master); o.start(); o.stop(c.currentTime + dur + .05);
  }
  const shots = {
    weld() { burst(.28, 3200, .6, .5); tone(140, .25, .12, "square"); },
    clank() { burst(.12, 1800, 2, .6); tone(860, .4, .14, "triangle", 620); tone(1720, .25, .06, "sine"); },
    pop() { tone(220, .12, .2, "sine", 520); },
    tape() { for (let k = 0; k < 5; k++) setTimeout(() => burst(.05, 2600 + Math.random() * 1200, 1.2, .18), k * 45); },
    wipe() { burst(.25, 900, .6, .12, "lowpass"); },
    squeeze() { burst(.12, 600, 1.5, .15); },
    click() { tone(1200, .05, .08, "square"); },
    ok() { tone(660, .12, .12); setTimeout(() => tone(990, .18, .12), 110); },
    done() { [523, 659, 784, 1047].forEach((f, k) => setTimeout(() => tone(f, .25, .12, "triangle"), k * 110)); },
    err() { tone(180, .18, .15, "square", 140); },
    peel() { burst(.5, 1500, .5, .2); }
  };
  return {
    loop, hush, shot: k => { try { shots[k] && shots[k](); } catch (e) {} }, unlock: get,
    toggle() { on = !on; if (!on) hush(); try { localStorage.setItem("pt-sound", on ? "1" : "0"); } catch (e) {} return on; }, get on() { return on; }
  };
})();
function hap(kind) {
  try {
    const h = window.Telegram?.WebApp?.HapticFeedback;
    if (h) { if (kind === "ok" || kind === "err") h.notificationOccurred(kind === "ok" ? "success" : "error"); else h.impactOccurred(kind || "light"); return; }
    navigator.vibrate && navigator.vibrate(kind === "heavy" ? 30 : kind === "ok" ? [20, 40, 20] : 8);
  } catch (e) {}
}

// ---------- шейдер ----------
const VS = `attribute vec2 p; varying vec2 vUv; void main() { vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uT0, uT1, uT2, uT3, uT4;
uniform vec2 uTexel;
uniform vec3 uCar, uNew;
uniform float uGeo, uCrease, uGap, uHeat, uPaste, uMetal;
uniform vec4 uWin;
uniform vec2 uLamp;
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }
// крупный рельеф (вмятина и шпаклёвка) — по широкому шаблону, без «ступенек» 8 бит
float Hc(vec2 uv) {
  vec4 q = texture2D(uT4, uv), b = texture2D(uT1, uv);
  float dent = (q.r * 65280.0 + q.g * 255.0) / 65535.0, putty = (q.b * 65280.0 + q.a * 255.0) / 65535.0;
  return mix((putty - dent) * 6.4, 0.0, smoothstep(0.02, 0.1, b.r));
}
float H(vec2 uv) {
  vec4 a = texture2D(uT0, uv), b = texture2D(uT1, uv), c = texture2D(uT2, uv), d = texture2D(uT3, uv);
  float dep = a.g;
  float h = 0.0;
  h += (1.0 - dep) * 0.12;
  h += a.r * (1.0 - smoothstep(0.55, 0.8, dep)) * 0.16;
  h -= d.a * smoothstep(0.9, 0.98, dep) * 0.77;
  h = mix(h, 0.13, smoothstep(0.02, 0.1, b.r));   // грунт-наполнитель выравнивает
  h += d.g * 0.22 + c.g * 0.12;
  return h;
}
vec3 envc(vec3 R, float rough) {
  float s = 0.004 + rough * 0.42;
  float y = R.y + 0.10 * R.x;
  float b = 0.0;
  b += 1.05 * (smoothstep(-0.14 - s, -0.14 + s, y) - smoothstep(-0.07 - s, -0.07 + s, y));
  b += 0.55 * (smoothstep(0.52 - s, 0.52 + s, y) - smoothstep(0.64 - s, 0.64 + s, y));
  b += 0.35 * (smoothstep(0.00 - s, 0.00 + s, y) - smoothstep(0.025 - s, 0.025 + s, y));
  b += 0.35 * (smoothstep(0.40 - s, 0.40 + s, R.x) - smoothstep(0.52 - s, 0.52 + s, R.x)) * smoothstep(-0.6, 0.1, y);
  float sky = 0.05 + 0.26 * smoothstep(-0.9, 1.0, y) + 0.12 * smoothstep(0.2, 0.45, y);
  return vec3(sky + b) * vec3(1.0, 0.985, 0.96);
}
void main() {
  vec2 uv = vUv;
  vec4 A = texture2D(uT0, uv), B = texture2D(uT1, uv), C = texture2D(uT2, uv), D = texture2D(uT3, uv);
  float rust = A.r, depth = A.g * 3.0, putty = A.b, guide = A.a;
  float primer = B.r, psm = B.g, base = B.b, clr = B.a;
  float gloss = C.r, mask = C.g, wet = C.b, dent = C.a;
  float risk = D.r, drip = D.g, weld = D.b, stain = D.a;
  vec2 P = uv * vec2(180.0, 240.0);

  // форма детали: выпуклость, рёбра, зазор
  float ny = (0.55 - uv.y) * 0.34, nx = 0.0;
  if (uCrease > 0.0) {
    float k = smoothstep(uCrease - 0.004, uCrease + 0.004, uv.y);
    ny += mix(0.20, -0.04, k);
  }
  if (uGeo > 0.5 && uGeo < 1.5) { ny = (0.5 - uv.y) * 0.12; nx = (uv.x - 0.5) * 0.06; }
  float gapD = uGap > 0.0 ? uv.x - uGap : -1.0;
  if (uGap > 0.0) {
    nx -= 0.9 * smoothstep(-0.035, 0.0, gapD) * step(gapD, 0.0);
    nx += 0.9 * (1.0 - smoothstep(0.004, 0.03, gapD)) * step(0.004, gapD);
  }
  vec3 Nm = normalize(vec3(nx, ny, 1.0));

  // микрорельеф из карты высот
  vec2 e = uTexel * 1.5;
  float hx = H(uv + vec2(e.x, 0.0)) - H(uv - vec2(e.x, 0.0));
  float hy = H(uv + vec2(0.0, e.y)) - H(uv - vec2(0.0, e.y));
  vec2 g = vec2(hx / (2.0 * e.x * 180.0), -hy / (2.0 * e.y * 240.0)) * 2.4;
  vec2 ec = uTexel * 2.5;
  float cx = Hc(uv + vec2(ec.x, 0.0)) - Hc(uv - vec2(ec.x, 0.0));
  float cy = Hc(uv + vec2(0.0, ec.y)) - Hc(uv - vec2(0.0, ec.y));
  g += vec2(cx / (2.0 * ec.x * 180.0), -cy / (2.0 * ec.y * 240.0)) * 2.4;

  // ---- металл ----
  // риски от эксцентрика: короткие дуги в разные стороны
  float sw = 0.0;
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    vec2 cell = floor(P * (0.35 + fk * 0.13) + fk * 7.0);
    float an = h2(cell + fk) * 6.283;
    vec2 dir = vec2(cos(an), sin(an));
    float ph = dot(P, dir) * (2.6 + fk * 1.7) + vn(P * 0.8 + fk) * 5.0;
    sw += pow(1.0 - abs(sin(ph)), 9.0) * (0.55 + 0.45 * h2(cell * 1.7));
  }
  sw = clamp(sw, 0.0, 1.0);
  vec3 col = vec3(0.74, 0.75, 0.77) * (0.86 + 0.22 * sw * (0.4 + risk) - 0.08 * vn(P * 0.3));
  float rough = 0.16 + 0.28 * risk;
  float metal = 1.0;
  // ---- старая краска (сошлифованная ступеньками) ----
  float cPri = 1.0 - smoothstep(2.6, 2.95, depth);
  col = mix(col, vec3(0.50, 0.50, 0.48) * (0.95 + 0.12 * sw * risk), cPri); rough = mix(rough, 0.82, cPri); metal *= 1.0 - cPri;
  float cBas = 1.0 - smoothstep(1.6, 1.95, depth);
  col = mix(col, uCar * (1.0 + 0.1 * (sw - 0.5) * risk), cBas); rough = mix(rough, 0.66, cBas);
  float cClr = 1.0 - smoothstep(0.04, 0.6, depth);
  float sandC = cBas * (1.0 - cClr);
  col = mix(col, mix(uCar, vec3(0.62, 0.65, 0.7), 0.42), sandC * 0.9);
  rough = mix(rough, 0.035 + 0.55 * risk + (1.0 - gloss) * 0.3, cClr);
  col += vec3(0.16) * risk * cClr * (0.6 + 0.4 * sw);
  // потёк ржавчины на целой краске
  float stn = stain * (1.0 - smoothstep(0.3, 1.0, depth));
  col = mix(col, vec3(0.50, 0.24, 0.08), stn * 0.62); rough = mix(rough, 0.5, stn * 0.6);
  // ---- ржавчина ----
  float rv = rust * smoothstep(1.75, 2.6, depth);
  vec3 rc = mix(vec3(0.30, 0.11, 0.04), vec3(0.74, 0.36, 0.10), smoothstep(0.3, 0.75, fbm(P * 0.9)));
  rc = mix(rc, vec3(0.88, 0.60, 0.26), smoothstep(0.66, 0.86, fbm(P * 2.3 + 4.0)) * 0.5);
  rc *= 0.75 + 0.35 * rust;
  col = mix(col, rc, clamp(rv * 1.6, 0.0, 1.0)); rough = mix(rough, 0.95, clamp(rv * 1.6, 0.0, 1.0)); metal *= 1.0 - clamp(rv * 1.6, 0.0, 1.0);
  col = mix(col, rc, rust * (1.0 - smoothstep(1.75, 2.6, depth)) * 0.16);
  // раковины от ржавчины на голом металле
  float pits = stain * smoothstep(2.7, 2.95, depth);
  col = mix(col, vec3(0.22, 0.12, 0.07), smoothstep(0.08, 0.5, pits) * 0.75); metal *= 1.0 - smoothstep(0.08, 0.5, pits) * 0.7;
  // ---- сварка споттера ----
  col = mix(col, vec3(0.32, 0.36, 0.62), smoothstep(0.04, 0.2, weld) * (1.0 - smoothstep(0.2, 0.45, weld)) * 0.55);
  col = mix(col, vec3(0.62, 0.46, 0.24), smoothstep(0.2, 0.5, weld) * (1.0 - smoothstep(0.55, 0.85, weld)) * 0.7);
  col = mix(col, vec3(0.10, 0.09, 0.08), smoothstep(0.6, 0.9, weld)); rough = mix(rough, 0.8, smoothstep(0.3, 0.9, weld));
  // ---- шпаклёвка и проявка ----
  float pc = smoothstep(0.001, 0.012, putty);
  vec3 pcol = vec3(0.77, 0.74, 0.63) * (0.92 + 0.12 * vn(P * 2.6));
  col = mix(col, pcol, pc); rough = mix(rough, 0.78, pc); metal *= 1.0 - pc;
  float gd = clamp(guide * (0.72 + 0.4 * vn(P * 5.0)), 0.0, 1.0);
  col = mix(col, vec3(0.035, 0.035, 0.04), gd * 0.93); rough = mix(rough, 1.0, gd); metal *= 1.0 - gd;
  // ---- малярная бумага и скотч ----
  float mk = smoothstep(0.3, 0.7, mask);
  vec3 paper = vec3(0.80, 0.74, 0.61) * (0.88 + 0.14 * fbm(P * 0.22) + 0.06 * vn(P * 1.6));
  float od = max(max(uWin.x - uv.x, uv.x - uWin.z) * 180.0, max(uWin.y - uv.y, uv.y - uWin.w) * 240.0);
  float tape = mk * (1.0 - smoothstep(8.0, 8.8, od));
  paper = mix(paper, vec3(0.95, 0.91, 0.74) * (0.96 + 0.05 * vn(P * 3.0)), tape);
  col = mix(col, paper, mk); rough = mix(rough, 0.9, mk); metal *= 1.0 - mk;
  // ---- новый грунт, база, лак ----
  float prc = smoothstep(0.03, 0.47, primer);
  vec3 prcol = mix(vec3(0.55, 0.56, 0.575), vec3(0.67, 0.68, 0.69), psm) * (0.96 + 0.06 * vn(P * 1.4));
  col = mix(col, prcol, prc); rough = mix(rough, mix(0.78, 0.58, psm), prc); metal *= 1.0 - prc;
  float bc = smoothstep(0.03, 0.62, base);
  col = mix(col, uNew * (0.97 + 0.05 * vn(P * 0.7)), bc); rough = mix(rough, 0.64, bc); metal *= 1.0 - bc;
  if (uMetal > 0.5) col += vec3(0.25) * step(0.985, h2(floor(P * 9.0))) * bc * (1.0 - mk);
  float cc = smoothstep(0.02, 0.33, clr);
  float dry = smoothstep(0.01, 0.12, clr) * (1.0 - smoothstep(0.18, 0.42, clr));
  rough = mix(rough, mix(0.16, 0.025, gloss), cc);
  rough = mix(rough, 0.62, dry * (1.0 - gloss) * (1.0 - mk));
  // мокрое: свежий слой или обезжириватель
  if (uPaste > 0.5) { col = mix(col, vec3(0.88, 0.88, 0.86), wet * 0.55); rough = mix(rough, 0.7, wet * 0.6); }
  else { rough = mix(rough, 0.03, wet * 0.85); col *= 1.0 - wet * 0.16 * (1.0 - cc); }

  // ---- освещение ----
  vec3 N = normalize(Nm + vec3(-g.x, -g.y, 0.0));
  float peel = cc * (1.0 - gloss) * (1.0 - mk);
  vec2 pw = vec2(vn(P * 0.32) + 0.5 * vn(P * 0.7 + 3.0), vn(P * 0.32 + 9.0) + 0.5 * vn(P * 0.7 + 7.0)) - 0.75;
  N = normalize(N + vec3(pw * 0.014 * peel, 0.0));
  vec2 nc = floor(P * 0.7), nf = fract(P * 0.7) - 0.5;
  float nib = step(0.9975, h2(nc)) * (1.0 - smoothstep(0.08, 0.32, length(nf))) * peel;
  N = normalize(N + vec3(nf * 2.2 * nib, 0.0));
  vec3 L = normalize(vec3(-0.35, 0.55, 0.76));
  float dif = max(dot(N, L), 0.0);
  vec3 R = reflect(vec3(0.0, 0.0, -1.0), N);
  float sp = pow(1.0 - rough, 2.4);
  vec3 env = envc(R, rough);
  metal = clamp(metal, 0.0, 1.0);
  vec3 outc = col * (0.30 + 0.78 * dif) * (1.0 - metal * 0.35);
  outc += env * mix(vec3(0.55), col * 1.35, metal) * mix(sp, max(sp, 0.55), metal);
  // зазор между дверями
  if (uGap > 0.0) {
    float gp = 1.0 - smoothstep(0.004, 0.0075, abs(gapD));
    outc = mix(outc, vec3(0.015), gp);
  }
  // ИК-лампа
  vec2 dl = (uv - uLamp) * vec2(1.0, 1.33);
  outc += vec3(1.0, 0.33, 0.08) * uHeat * exp(-dot(dl, dl) / 0.018) * 0.42;
  float vg = length((uv - 0.5) * vec2(1.0, 0.85));
  outc *= 1.0 - 0.22 * smoothstep(0.42, 0.85, vg);
  gl_FragColor = vec4(outc, 1.0);
}`;

function createGL(canvas) {
  const gl = canvas.getContext("webgl", {antialias: false, alpha: false, premultipliedAlpha: false}) || canvas.getContext("experimental-webgl");
  if (!gl) return null;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const texs = T.map((arr, k) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SW, SH, 0, gl.RGBA, gl.UNSIGNED_BYTE, arr);
    gl.uniform1i(gl.getUniformLocation(prog, "uT" + k), k);
    return t;
  });
  const U = {};
  for (const n of ["uTexel", "uCar", "uNew", "uGeo", "uCrease", "uGap", "uHeat", "uPaste", "uWin", "uLamp", "uMetal"]) U[n] = gl.getUniformLocation(prog, n);
  gl.uniform2f(U.uTexel, 1 / SW, 1 / SH);
  return {
    gl, U,
    upload() {
      for (let k = 0; k < 5; k++) {
        const d = dirty[k]; if (d[1] < d[0]) continue;
        gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, texs[k]);
        const rows = d[1] - d[0] + 1;
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, d[0], SW, rows, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(T[k].buffer, d[0] * SW * 4, rows * SW * 4));
        d[0] = 1e9; d[1] = -1;
      }
    },
    draw(w, h) { gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
  };
}

// ---------- инструменты (SVG, логические единицы, начало — точка касания) ----------
const GRIT = {
  80: {rust: 300, paint: 330, putty: 150, primer: 380, clear: 360, risk: 255, smooth: 30, color: "#9a6440", dust: [150, 110, 80]},
  180: {rust: 120, paint: 190, putty: 95, primer: 210, clear: 230, risk: 150, smooth: 120, color: "#c39a62", dust: [190, 160, 120]},
  320: {rust: 50, paint: 95, putty: 48, primer: 110, clear: 130, risk: 90, smooth: 260, color: "#d4bf92", dust: [200, 190, 170]},
  500: {rust: 18, paint: 40, putty: 22, primer: 45, clear: 70, risk: 50, smooth: 420, color: "#a7afb6", dust: [200, 200, 200]},
  1500: {rust: 4, paint: 9, putty: 6, primer: 12, clear: 26, risk: 16, smooth: 300, color: "#5d646b", dust: [225, 225, 225]}
};
const SVGDEF = `<defs>
  <radialGradient id="pt-blur"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".6" stop-color="#fff" stop-opacity=".08"/><stop offset=".95" stop-color="#000" stop-opacity=".25"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
  <linearGradient id="pt-steel" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7d858e"/><stop offset=".45" stop-color="#e7eaee"/><stop offset="1" stop-color="#8a929b"/></linearGradient>
  <linearGradient id="pt-body" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#15181c"/><stop offset=".5" stop-color="#363b44"/><stop offset="1" stop-color="#15181c"/></linearGradient>
  <radialGradient id="pt-glow"><stop offset="0" stop-color="#ffd27a"/><stop offset=".45" stop-color="#ff7a2a"/><stop offset="1" stop-color="#ff3d10" stop-opacity="0"/></radialGradient>
  <pattern id="pt-waffle" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="none"/><rect x="1" y="1" width="3" height="3" rx="1" fill="rgba(0,0,0,.18)"/></pattern>
  <radialGradient id="pt-sb" cx=".38" cy=".3" r=".8"><stop offset="0" stop-color="#5a606a"/><stop offset=".55" stop-color="#2c3037"/><stop offset="1" stop-color="#15171b"/></radialGradient>
  <pattern id="pt-grip" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".9" fill="rgba(255,255,255,.16)"/></pattern>
  <radialGradient id="pt-fan"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".7" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>`;
const holes = r => Array.from({length: 8}, (_, k) => { const a = k / 8 * Math.PI * 2; return `<circle cx="${f1(Math.cos(a) * r)}" cy="${f1(Math.sin(a) * r)}" r="2"/>`; }).join("");
// Инструменты нарисованы со спины: рабочая сторона смотрит в машину, к игроку — корпус и ручка.
const TOOLS = {
  sander: (grit, R = 36) => {
    const b = R - 5;
    return `<g class="pt-handle"><path d="M-10,${b - 8} C-11,${b + 8} -13,${b + 20} -14,${b + 30} Q0,${b + 37} 14,${b + 30} C13,${b + 20} 11,${b + 8} 10,${b - 8} Z" fill="url(#pt-body)"/>
      <g stroke="rgba(255,255,255,.09)" stroke-width="1.3">${[6, 12, 18, 24].map(k => `<line x1="-11" y1="${b + k}" x2="11" y2="${b + k}"/>`).join("")}</g></g>
      <circle r="${R}" fill="${GRIT[grit].color}"/><circle r="${R}" fill="none" stroke="rgba(0,0,0,.4)" stroke-width="1"/>
      <circle class="pt-rim" r="${R - 1.6}" fill="none" stroke="rgba(0,0,0,.38)" stroke-width="2.4" stroke-dasharray="3 6"/>
      <circle r="${b}" fill="url(#pt-sb)" stroke="#0e1013" stroke-width="1"/>
      <ellipse cy="-3" rx="${f1(b * .6)}" ry="${f1(b * .52)}" fill="#141619"/><ellipse cy="-3" rx="${f1(b * .6)}" ry="${f1(b * .52)}" fill="url(#pt-grip)"/>
      <path d="M${f1(-b * .8)},${f1(b * .3)} A${f1(b * .86)},${f1(b * .86)} 0 0 0 ${f1(b * .8)},${f1(b * .3)}" fill="none" stroke="#ff9f32" stroke-width="3.4" stroke-linecap="round"/>
      <circle cx="${f1(b * .55)}" cy="${f1(-b * .52)}" r="3.2" fill="#2c3036" stroke="#6b727b"/>
      <ellipse cx="${f1(-b * .25)}" cy="${f1(-b * .55)}" rx="${f1(b * .22)}" ry="${f1(b * .09)}" fill="rgba(255,255,255,.18)"/>`;
  },
  polisher: (pad, R = 38) => {
    const b = R - 7;
    return `<g class="pt-handle"><path d="M-11,${b - 6} C-12,${b + 10} -14,${b + 22} -15,${b + 32} Q0,${b + 39} 15,${b + 32} C14,${b + 22} 12,${b + 10} 11,${b - 6} Z" fill="url(#pt-body)"/></g>
      <circle r="${R}" fill="${pad === "abr" ? "#f08a24" : "#2a2d33"}"/><circle r="${R}" fill="url(#pt-waffle)" opacity=".6"/>
      <circle class="pt-rim" r="${R - 2}" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="2.4" stroke-dasharray="2 7"/>
      <circle r="${b + 1}" fill="#8f979f"/><circle r="${b - 3}" fill="url(#pt-sb)"/>
      <rect x="${-b - 24}" y="-5.5" width="${2 * b + 48}" height="11" rx="5.5" fill="#262a30" stroke="#0e1013"/>
      <ellipse rx="${f1(b * .52)}" ry="${f1(b * .46)}" fill="#141619"/><ellipse rx="${f1(b * .52)}" ry="${f1(b * .46)}" fill="url(#pt-grip)"/>
      <path d="M${f1(-b * .62)},${f1(-b * .6)} A${f1(b * .85)},${f1(b * .85)} 0 0 1 ${f1(b * .62)},${f1(-b * .6)}" stroke="#ff9f32" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
  },
  gun: color => `<ellipse class="pt-fan" rx="30" ry="22" fill="url(#pt-fan)" opacity="0"/>
    <g transform="translate(0 20)">
      <path d="M-3.5,-16 L3.5,-16 L5.5,0 L-5.5,0 Z" fill="#9aa2ab"/><ellipse cy="-16.5" rx="5.5" ry="2.6" fill="#d4d9de" stroke="#7d858e"/>
      <path d="M-11,-3 Q0,-9 11,-3 L13,21 Q0,27 -13,21 Z" fill="url(#pt-steel)" stroke="#6f777f" stroke-width=".8"/>
      <ellipse cy="-7" rx="12.5" ry="7.5" fill="rgba(225,232,240,.6)" stroke="rgba(110,120,130,.95)"/><ellipse cy="-7" rx="9" ry="4.8" fill="${color}" opacity=".92"/><ellipse cx="-3" cy="-9" rx="3.5" ry="1.4" fill="rgba(255,255,255,.55)"/>
      <circle cy="16" r="4.6" fill="#dfe3e7" stroke="#7d858e"/><circle cy="16" r="1.6" fill="#8d959e"/>
      <circle cx="9" cy="9" r="2.8" fill="#dfe3e7" stroke="#7d858e"/>
      <path d="M-12,3 Q-21,12 -16,25" stroke="#aab2bb" stroke-width="3.6" fill="none" stroke-linecap="round"/>
      <path d="M-6.5,21 L6.5,21 L8.5,48 Q0,53 -8.5,48 Z" fill="#23272e"/><rect x="-3" y="48" width="6" height="8" rx="1" fill="#59606a"/>
    </g>`,
  spatula: () => `<g class="pt-blade"><path d="M-23,-3 L23,-3 L21,26 Q0,30 -21,26 Z" fill="rgba(214,220,227,.9)" stroke="#8b949e"/><rect x="-23" y="-3" width="46" height="3.2" fill="#f2f5f8"/><path d="M-21,26 Q0,30 21,26 L19,34 Q0,37 -19,34 Z" fill="#ff9f32"/></g>`,
  cloth: () => `<path d="M-24,-8 Q-15,-28 6,-23 Q26,-21 23,-2 Q28,17 6,21 Q-13,27 -23,12 Q-31,2 -24,-8 Z" fill="#6fa8ff" stroke="#3d6fc4" stroke-width="1.5"/><path d="M-14,-6 Q0,-12 12,-4 M-16,4 Q2,-2 16,6" stroke="rgba(255,255,255,.4)" stroke-width="2" fill="none"/>`,
  guide: () => `<g class="pt-handle"><rect x="-6" y="12" width="12" height="40" rx="5" fill="#2a2e35"/></g><circle r="17" fill="#2a2e35"/><circle r="15" fill="#0b0b0c"/><circle r="15" fill="url(#pt-waffle)" opacity=".7"/>`,
  lamp: () => `<g class="pt-handle"><rect x="-4" y="26" width="8" height="40" fill="#2a2e35"/></g><rect x="-56" y="-28" width="112" height="56" rx="9" fill="#262a31" stroke="#121417"/>
    <g class="pt-tubes"><rect x="-46" y="-18" width="92" height="9" rx="4.5" fill="#57301f"/><rect x="-46" y="-4" width="92" height="9" rx="4.5" fill="#57301f"/><rect x="-46" y="10" width="92" height="9" rx="4.5" fill="#57301f"/></g>
    <rect class="pt-lampglow" x="-60" y="-32" width="120" height="64" rx="12" fill="url(#pt-glow)" opacity="0"/>`,
  spotter: () => `<g class="pt-handle"><path d="M-7,8 L7,8 L9,44 Q0,50 -9,44 Z" fill="#2f63c9"/><rect x="-9" y="24" width="18" height="6" fill="#ffb028"/></g><rect x="-3" y="-3" width="6" height="12" rx="2" fill="#c8813c"/><circle r="2.5" fill="#e9a35b"/>`,
  tape: () => `<circle r="13" fill="#efe6c2" stroke="#c9b98a" stroke-width="2"/><circle r="7" fill="#f8f6ee" stroke="#d6cfb2"/>`
};

// ---------- UI ----------
let root = null, el = {}, R = null, raf = 0, GFX = null;
const ICON = {
  disc: c => `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="${c}"/><circle cx="20" cy="20" r="16" fill="none" stroke="rgba(0,0,0,.35)"/><g fill="rgba(0,0,0,.35)">${Array.from({length: 6}, (_, k) => { const a = k / 6 * Math.PI * 2; return `<circle cx="${f1(20 + Math.cos(a) * 9)}" cy="${f1(20 + Math.sin(a) * 9)}" r="1.6"/>`; }).join("")}<circle cx="20" cy="20" r="3"/></g></svg>`,
  can: (c, cap) => `<svg viewBox="0 0 40 40"><rect x="11" y="9" width="18" height="26" rx="4" fill="${c}" stroke="rgba(0,0,0,.35)"/><rect x="11" y="16" width="18" height="9" fill="rgba(255,255,255,.75)"/><rect x="15" y="4" width="10" height="6" rx="2" fill="${cap || "#ddd"}"/></svg>`,
  spatula: `<svg viewBox="0 0 40 40"><path d="M8,10 L32,10 L30,26 Q20,29 10,26 Z" fill="#d6dce3" stroke="#8b949e"/><path d="M10,26 Q20,29 30,26 L29,32 Q20,35 11,32 Z" fill="#ff9f32"/></svg>`,
  putty: `<svg viewBox="0 0 40 40"><ellipse cx="20" cy="26" rx="14" ry="8" fill="#d9d3c1" stroke="#9c947d"/><path d="M12,24 Q20,14 28,24" fill="#e8e2d0"/><rect x="25" y="6" width="7" height="16" rx="3" fill="#d5372f" transform="rotate(25 28 14)"/></svg>`,
  tape: `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="13" fill="#efe6c2" stroke="#c9b98a" stroke-width="2"/><circle cx="20" cy="20" r="6" fill="#2a2e35"/><path d="M28,28 L36,36" stroke="#efe6c2" stroke-width="6"/></svg>`,
  cloth: `<svg viewBox="0 0 40 40"><rect x="6" y="8" width="8" height="22" rx="3" fill="#4fb06f"/><rect x="7" y="4" width="6" height="5" fill="#ddd"/><path d="M16,18 Q22,10 32,14 Q36,24 30,32 Q20,36 17,28 Z" fill="#6fa8ff"/></svg>`,
  guide: `<svg viewBox="0 0 40 40"><circle cx="20" cy="18" r="12" fill="#111" stroke="#444" stroke-width="2"/><rect x="16" y="28" width="8" height="9" rx="2" fill="#555"/></svg>`,
  lamp: `<svg viewBox="0 0 40 40"><rect x="5" y="9" width="30" height="16" rx="4" fill="#2a2e35"/><rect x="8" y="12" width="24" height="3" rx="1.5" fill="#ff7a2a"/><rect x="8" y="18" width="24" height="3" rx="1.5" fill="#ff7a2a"/><rect x="18" y="25" width="4" height="11" fill="#555"/></svg>`,
  padAbr: `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="#f08a24"/><circle cx="20" cy="20" r="6" fill="#f7f1e6"/></svg>`,
  padFin: `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="#22252b" stroke="#555"/><circle cx="20" cy="20" r="6" fill="#e9eef2"/></svg>`,
  spotter: `<svg viewBox="0 0 40 40"><path d="M8,12 L26,12 L30,18 L18,18 L16,32 L10,32 Z" fill="#2f63c9"/><rect x="28" y="13" width="8" height="4" rx="1" fill="#c8813c"/></svg>`
};

function ui() {
  if (root) return root;
  root = document.createElement("section");
  root.id = "pt"; root.className = "pt pt-hidden";
  root.innerHTML = `
    <header class="pt-top">
      <button class="pt-btn" id="pt-x" aria-label="Прервать">✕</button>
      <div class="pt-t"><small id="pt-kind">ПОКРАСКА</small><b id="pt-title"></b></div>
      <button class="pt-btn" id="pt-snd" aria-label="Звук"></button>
    </header>
    <div class="pt-prog" id="pt-prog"></div>
    <div class="pt-hint" id="pt-hint"><div class="pt-n">1</div><div class="pt-ht"><b></b><span></span></div><em id="pt-pct"></em></div>
    <div class="pt-wrap" id="pt-wrap"><div class="pt-stage" id="pt-stage">
      <canvas class="pt-gl"></canvas><canvas class="pt-fx"></canvas>
      <svg class="pt-ov" viewBox="0 0 300 400">${SVGDEF}<g class="pt-guides"></g><g class="pt-miss"></g><g class="pt-sides"></g><g class="pt-tool"></g><g class="pt-demo"></g></svg>
      <div class="pt-ui"></div>
      <div class="pt-toast" id="pt-toast"></div>
      <button class="pt-skip" id="pt-skip">⏭ шаг</button>
    </div></div>
    <div class="pt-tray" id="pt-tray"></div>
    <div class="pt-done pt-hidden" id="pt-done"></div>
    <div class="pt-dlg pt-hidden" id="pt-dlg"><div class="pt-card"><b>Бросить ремонт?</b><p>Прогресс по детали пропадёт. Расходники не потратятся.</p>
      <div class="pt-row"><button class="pt-ghost" id="pt-no">Продолжить</button><button class="pt-go" id="pt-yes">Бросить</button></div></div></div>`;
  document.body.appendChild(root);
  el = {
    title: $("#pt-title", root), kind: $("#pt-kind", root), prog: $("#pt-prog", root), hint: $("#pt-hint", root), pct: $("#pt-pct", root),
    wrap: $("#pt-wrap", root), stage: $("#pt-stage", root), gl: $(".pt-gl", root), fx: $(".pt-fx", root), ov: $(".pt-ov", root),
    guides: $(".pt-guides", root), miss: $(".pt-miss", root), sides: $(".pt-sides", root), tool: $(".pt-tool", root), demo: $(".pt-demo", root), ui: $(".pt-ui", root),
    toast: $("#pt-toast", root), tray: $("#pt-tray", root), done: $("#pt-done", root), dlg: $("#pt-dlg", root), skip: $("#pt-skip", root)
  };
  $("#pt-x", root).onclick = () => el.dlg.classList.remove("pt-hidden");
  $("#pt-no", root).onclick = () => el.dlg.classList.add("pt-hidden");
  $("#pt-yes", root).onclick = () => finish({ok: false});
  $("#pt-snd", root).onclick = () => { const on = AU.toggle(); sndIcon(on); };
  el.skip.onclick = () => R && R.skip && R.skip();
  window.addEventListener("resize", () => R && fit());
  bindPointer();
  return root;
}
const sndIcon = on => { $("#pt-snd", root).innerHTML = on ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>` : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 9 5 6M22 9l-5 6"/></svg>`; };

function fit() {
  const W = el.wrap.clientWidth, H = el.wrap.clientHeight - 8;
  const sw = Math.max(200, Math.min(W, H * .75)), shh = sw / .75;
  el.stage.style.width = sw + "px"; el.stage.style.height = shh + "px";
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  el.gl.width = Math.round(sw * dpr); el.gl.height = Math.round(shh * dpr);
  el.fx.width = Math.round(sw * dpr); el.fx.height = Math.round(shh * dpr);
  R && (R.scale = sw / LW, R.dpr = dpr, R.need = true);
}

function hint(n, title, sub) {
  const h = el.hint;
  $(".pt-n", h).textContent = n; $("b", h).textContent = title;
  const s = $("span", h); s.textContent = sub || ""; s.className = "";
  h.classList.remove("pt-pop"); void h.offsetWidth; h.classList.add("pt-pop");
}
function sub(text, cls = "") { const s = $("span", el.hint); s.textContent = text; s.className = cls; }
let toastT = 0;
function toast(text, bad) {
  el.toast.textContent = text; el.toast.className = "pt-toast pt-on" + (bad ? " pt-bad" : "");
  clearTimeout(toastT); toastT = setTimeout(() => { el.toast.className = "pt-toast"; }, 2300);
  if (bad) { AU.shot("err"); hap("err"); }
}
function progBar(n, i) { el.prog.innerHTML = Array.from({length: n}, (_, k) => `<i class="${k < i ? "pt-ok" : k === i ? "pt-on" : ""}"></i>`).join(""); }

// Лоток инструментов: [{id, label, icon, sub}]
function tray(items, cap) {
  el.tray.innerHTML = (cap ? `<div class="pt-cap">${cap}</div>` : "") + items.map(it => `<button class="pt-sk${it.on ? " pt-on" : ""}${it.miss ? " pt-miss" : ""}" data-id="${it.id}">${it.icon}<span>${it.label}</span>${it.sub ? `<small>${it.sub}</small>` : ""}</button>`).join("");
  el.tray.classList.toggle("pt-idle", !items.length);
  el.tray.classList.toggle("pt-few", items.length > 0 && items.length <= 2);
  el.tray.querySelectorAll(".pt-sk").forEach(b => b.onclick = () => {
    AU.unlock(); AU.shot("click"); hap("light");
    el.tray.querySelectorAll(".pt-sk").forEach(x => x.classList.toggle("pt-on", x === b));
    R && R.pick && R.pick(b.dataset.id);
  });
}
// Подсказка над лотком и подсветка нужной кнопки
function capText(t) { const c = el.tray.querySelector(".pt-cap"); if (c) { c.innerHTML = t; c.classList.remove("pt-cap-pop"); void c.offsetWidth; c.classList.add("pt-cap-pop"); } }
// Подсказки (подсветка нужного инструмента, палец-демо, советы) — только при первом прохождении шага
const SEEN_KEY = "pt-hints-v1";
let seenSet = null;
function seenSteps() {
  if (!seenSet) { try { seenSet = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || "[]")); } catch (e) { seenSet = new Set(); } }
  return seenSet;
}
function markSeen(id) {
  const s = seenSteps(); if (s.has(id)) return;
  s.add(id); try { localStorage.setItem(SEEN_KEY, JSON.stringify([...s])); } catch (e) {}
}
const hintsOn = () => !!(R && R.hints);
function wantTool(id, tip) {
  R.want = id;
  if (!hintsOn()) return;
  el.tray.querySelectorAll(".pt-sk").forEach(b => b.classList.toggle("pt-want", b.dataset.id === id));
  if (tip) capText("💡 " + tip);
}
function useTool(tip, kind, opt) {
  if (R.want) el.tray.querySelectorAll(".pt-sk").forEach(b => b.classList.remove("pt-want"));
  R.want = null;
  if (!hintsOn()) return;
  if (tip) capText("👉 " + tip);
  if (kind) demo(kind, opt);
}
// Призрачный палец показывает жест, пока игрок не начал работать
let demoS = null, lastTouch = 0;
function demo(kind, opt = {}) {
  stopDemo();
  if (!hintsOn()) return;
  const b = opt.box || zoneBounds();
  if (!opt.pts && (!b || b.x1 < b.x0)) return;
  const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
  g.setAttribute("class", "pt-demo-g");
  g.innerHTML = `${opt.noOff ? "" : `<circle class="pt-demo-ghost" r="${opt.r || 26}"/><line class="pt-demo-link" x1="0" y1="0" x2="0" y2="${OFF}"/>`}<g class="pt-demo-hand"><circle r="12"/><text y="6" text-anchor="middle" font-size="17">👆</text></g>`;
  el.demo.appendChild(g);
  demoS = {g, kind, t0: performance.now(), opt, cx: b ? (b.x0 + b.x1) / 2 : 150, cy: b ? (b.y0 + b.y1) / 2 : 200, rx: b ? Math.max(14, (b.x1 - b.x0) / 2) : 40, ry: b ? Math.max(14, (b.y1 - b.y0) / 2) : 40, hidden: false};
  lastTouch = performance.now();
}
function stopDemo() { if (demoS) { demoS.g.remove(); demoS = null; } el.demo && (el.demo.innerHTML = ""); }
function tickDemo(now) {
  const d = demoS; if (!d) return;
  if (ptr.down) { lastTouch = now; if (!d.hidden) { d.hidden = true; d.g.style.opacity = 0; } return; }
  if (d.hidden) { if (now - lastTouch < 4500) return; d.hidden = false; d.t0 = now; d.g.style.opacity = 1; }
  const t = (now - d.t0) / 1000;
  let x = d.cx, y = d.cy, press = 1;
  if (d.kind === "rub") { x = d.cx + Math.cos(t * 4.2) * d.rx * .4; y = d.cy + Math.sin(t * 4.2) * d.ry * .35; }
  else if (d.kind === "ring") { x = d.cx + Math.cos(t * 2.1) * d.rx * .92; y = d.cy + Math.sin(t * 2.1) * d.ry * .92; }
  else if (d.kind === "sweep") {
    const rows = 3, per = 1.1, k = (t / per) % rows, row = Math.floor(k), f = k - row;
    const dir = row % 2 ? -1 : 1, yy = d.cy - d.ry * .65 + row * d.ry * .65;
    x = d.cx + dir * (f * 2 - 1) * d.rx * .85; y = yy;
  } else if (d.kind === "tap" && d.opt.pts && d.opt.pts.length) {
    const per = .9, k = Math.floor(t / per) % d.opt.pts.length, f = (t / per) % 1;
    const pt = d.opt.pts[k]; if (pt) [x, y] = pt; press = f < .35 ? 1 - f / .35 * .25 : .75 + (f - .35) * .4;
  } else if (d.kind === "pull" && d.opt.pt) {
    const f = (t % 1.6) / 1.6;
    [x, y] = d.opt.pt; if (f > .25) y += Math.min(1, (f - .25) / .45) * 32; press = f < .2 ? 1 - f * 1.2 : .78;
  }
  const off = d.opt.noOff ? 0 : OFF;
  d.g.setAttribute("transform", `translate(${f1(x)} ${f1(y)})`);
  const hand = d.g.querySelector(".pt-demo-hand"); if (hand) hand.setAttribute("transform", `translate(0 ${off}) scale(${press.toFixed(3)})`);
}

const DISCS = [80, 180, 320, 500, 1500].map(g => ({id: "P" + g, label: "P" + g, icon: ICON.disc(GRIT[g].color)}));
const discTray = (on, extra = []) => tray([...DISCS.map(d => ({...d, on: d.id === on})), ...extra], "Шлифмашинка — выбери круг");

// ---------- частицы ----------
const parts = [];
function emit(n, x, y, o) {
  for (let k = 0; k < n && parts.length < 600; k++) {
    const a = o.ang != null ? o.ang + (Math.random() - .5) * (o.spread || 1) : Math.random() * Math.PI * 2;
    const sp = (o.speed || 40) * (.4 + Math.random() * .9);
    parts.push({x: x + (Math.random() - .5) * (o.jit || 0), y: y + (Math.random() - .5) * (o.jit || 0), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: (o.life || .6) * (.6 + Math.random() * .7), size: (o.size || 1.2) * (.6 + Math.random() * .8), c: o.color, g: o.grav || 0, glow: o.glow, drag: o.drag || 2});
  }
}
function drawParts(dt) {
  const c = el.fx.getContext("2d"), k = R.scale * R.dpr;
  c.clearRect(0, 0, el.fx.width, el.fx.height);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.life += dt;
    if (p.life > p.max) { parts.splice(i, 1); continue; }
    p.vx *= Math.exp(-p.drag * dt); p.vy *= Math.exp(-p.drag * dt); p.vy += p.g * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    const a = 1 - p.life / p.max;
    c.globalCompositeOperation = p.glow ? "lighter" : "source-over";
    c.fillStyle = `rgba(${p.c[0]},${p.c[1]},${p.c[2]},${(p.glow ? 1 : .8) * a})`;
    if (p.glow) { c.strokeStyle = c.fillStyle; c.lineWidth = p.size * k * .7; c.beginPath(); c.moveTo(p.x * k, p.y * k); c.lineTo((p.x - p.vx * .025) * k, (p.y - p.vy * .025) * k); c.stroke(); }
    else { c.beginPath(); c.arc(p.x * k, p.y * k, p.size * k, 0, 6.283); c.fill(); }
  }
  c.globalCompositeOperation = "source-over";
}

// ---------- указатель ----------
const ptr = {down: false, x: 0, y: 0, t: 0, id: null, sx: 0, sy: 0, moved: 0};
function bindPointer() {
  const st = el.stage;
  const pos = e => { const r = st.getBoundingClientRect(); return {x: (e.clientX - r.left) / r.width * LW, y: (e.clientY - r.top) / r.height * LH}; };
  st.addEventListener("pointerdown", e => {
    if (!R || e.target.closest(".pt-ui > *") || e.target.closest(".pt-skip")) return;
    if (ptr.down) {
      if (!e.isPrimary) { e.preventDefault(); return; }      // второй палец или ладонь: инструмент остаётся под первым
      letGo();                                               // прошлое касание закончилось, а сообщить об этом телефон забыл
    }
    AU.unlock();
    try { st.setPointerCapture(e.pointerId); } catch (er) {}
    lastTouch = performance.now();
    const p = pos(e); Object.assign(ptr, {down: true, x: p.x, y: p.y, sx: p.x, sy: p.y, id: e.pointerId, moved: 0, t: performance.now()});
    R.down && R.down(p);
    e.preventDefault();
  });
  st.addEventListener("pointermove", e => {
    if (!R) return;
    const p = pos(e);
    if (ptr.down && e.pointerId === ptr.id) { ptr.moved += Math.hypot(p.x - ptr.x, p.y - ptr.y); ptr.x = p.x; ptr.y = p.y; R.move && R.move(p); }
    else if (!ptr.down && e.pointerType === "mouse") { R.hover && R.hover(p); }
  });
  const letGo = () => { if (!ptr.down) return; ptr.down = false; R && R.up && R.up({x: ptr.x, y: ptr.y}); };
  const up = e => { if (e.pointerId === ptr.id) letGo(); };
  st.addEventListener("pointerup", up); st.addEventListener("pointercancel", up);
  st.addEventListener("lostpointercapture", e => { if (e.target === st) up(e); });
  // свернули игру, позвонили, открыли шторку — палец с экрана уже ушёл
  const away = () => { letGo(); AU.hush(); };
  document.addEventListener("visibilitychange", () => { if (document.hidden) away(); });
  window.addEventListener("blur", away); window.addEventListener("pagehide", away);
}

// ---------- набор слоёв для разных стартов ----------
function clearAll() { T0.fill(0); T1.fill(0); T2.fill(0); T3.fill(0); T4.fill(0); DF.fill(0); PF.fill(0); for (let i = 0; i < N; i++) T2[i * 4 + GLOSS] = 255; markAll(); }
function initRust(cx, cy, sc = 1) {
  clearAll();
  const R1 = 15 * sc, R2 = 26 * sc, SL = 40 * sc;
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const lx = x / SS, ly = y / SS, dx = lx - cx, dy = ly - cy, d = Math.hypot(dx, dy);
    if (d > R2 * 1.7 && !(dy > 0 && dy < SL + 6 && Math.abs(dx) < 10)) continue;
    const i = y * SW + x, o = i * 4, ca = dx / (d || 1), sa = dy / (d || 1);
    const r1 = R1 * (.72 + .55 * fbm(ca * 1.3 + 5, sa * 1.3 + 5, 3)), r2 = R2 * (.78 + .45 * fbm(ca * 1.1 + 9, sa * 1.1 + 2, 3));
    if (d < r1) {
      T0[o + RUST] = 200 + 55 * fbm(lx * .3, ly * .3, 3); T0[o + DEPTH] = 255;
      const pn = fbm(lx * .45 + 3, ly * .45 + 7, 3); if (pn > .5) T3[o + STAIN] = Math.min(255, 70 + (pn - .5) * 520);
    } else if (d < r2) {
      const k = 1 - (d - r1) / (r2 - r1);
      T0[o + RUST] = clamp(50 + 150 * k * (.55 + .5 * fbm(lx * .35, ly * .35, 3)), 0, 255);
      if (fbm(lx * .32 + 4, ly * .32 + 1, 3) > .6 && k > .35) { T0[o + DEPTH] = 255; T0[o + RUST] = Math.max(T0[o + RUST], 170); }
    }
    if (dy > r1 * .5 && dy < SL && d >= r1 * .9) {
      const wob = 2.2 * Math.sin(dy * .22), wid = 2.6 + 2.2 * vnoise(dy * .18, 3.3) - dy / SL * 1.4;
      const ax = Math.abs(dx - wob);
      if (ax < wid) T3[o + STAIN] = Math.max(T3[o + STAIN], (1 - dy / SL) * 180 * (1 - ax / wid));
    }
  }
}
function initChip(cx, cy) {
  clearAll();
  const chips = [[0, 0, 5.5], [9, -4, 2.2], [-7, 6, 1.8], [4, 9, 1.5]];
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const lx = x / SS, ly = y / SS, i = y * SW + x, o = i * 4;
    for (const [ox, oy, r] of chips) {
      const d = Math.hypot(lx - cx - ox, ly - cy - oy) + 1.2 * (vnoise(lx * .8, ly * .8) - .5);
      if (d < r) { T0[o + DEPTH] = Math.max(T0[o + DEPTH], d < r * .55 ? 255 : 190); if (r > 4 && d < 2.2) T0[o + RUST] = 150; }
    }
  }
}
// Глубокая царапина до грунта: одна длинная борозда и пара коротких рядом.
function initDeepScratch(cx, cy) {
  clearAll();
  const lines = [
    [cx - 70, cy - 18, cx + 72, cy + 16, 1.7, 255],
    [cx - 40, cy + 10, cx + 26, cy + 26, 1.1, 185],
    [cx + 30, cy - 26, cx + 78, cy - 14, .9, 175]
  ];
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const lx = x / SS, ly = y / SS, o = (y * SW + x) * 4;
    for (const [x0, y0, x1, y1, w, v] of lines) {
      const vx = x1 - x0, vy = y1 - y0, L2 = vx * vx + vy * vy;
      const t = clamp(((lx - x0) * vx + (ly - y0) * vy) / L2, 0, 1);
      const ds = Math.hypot(lx - x0 - vx * t, ly - y0 - vy * t) + .6 * (vnoise(lx * .7, ly * .7) - .5);
      const width = w * (1 - Math.abs(t - .5) * 1.3) + .35;
      if (ds < width) T0[o + DEPTH] = Math.max(T0[o + DEPTH], ds < width * .5 ? v : Math.min(v, 175));
    }
  }
}
function initDent(cx, cy, Rd) {
  clearAll();
  const ang = .26, ux = Math.cos(ang), uy = Math.sin(ang);
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const lx = x / SS, ly = y / SS, dx = lx - cx, dy = ly - cy, d = Math.hypot(dx, dy);
    const i = y * SW + x, o = i * 4;
    if (d < Rd * 1.2) {
      let dep = 175 * Math.pow(Math.max(0, 1 - smooth(0, Rd, d)), 1.5) * (.85 + .3 * fbm(lx * .05, ly * .05, 2));
      const along = dx * ux + dy * uy, s = -dx * uy + dy * ux;
      const win = Math.max(0, 1 - (along / (Rd * .8)) ** 2);
      dep += 70 * Math.exp(-((s / 3.2) ** 2)) * win;
      setDent(i, dep);
      const cr = Math.abs(fbm(lx * .09 + 3, ly * .09 + 1, 4) - .5);
      if (d < Rd * .55 && cr < .018 + .02 * win) T0[o + DEPTH] = 255;
      else if (d < Rd * .38 && cr < .06 && vnoise(lx * .5, ly * .5) > .58) T0[o + DEPTH] = 180;
    }
    // царапина рядом, до грунта
    const sx0 = cx + Rd * .7, sy0 = cy + 14, sx1 = cx + Rd * .7 + 62, sy1 = cy + 22;
    const vx = sx1 - sx0, vy = sy1 - sy0, L2 = vx * vx + vy * vy, t = clamp(((lx - sx0) * vx + (ly - sy0) * vy) / L2, 0, 1);
    const ds = Math.hypot(lx - sx0 - vx * t, ly - sy0 - vy * t) + .5 * Math.sin(t * 30);
    if (ds < 1.3 * (1 - Math.abs(t - .5) * 1.1)) T0[o + DEPTH] = Math.max(T0[o + DEPTH], 175);
  }
}
function initScratches(seed) {
  clearAll();
  const rnd = (k) => hash2(seed * 31 + k, 7 + k * 13);
  const lines = Array.from({length: 7}, (_, k) => {
    const x0 = 30 + rnd(k) * 220, y0 = 40 + rnd(k + 50) * 300, a = -.5 + rnd(k + 90) * 1.2, L = 50 + rnd(k + 130) * 120;
    return [x0, y0, x0 + Math.cos(a) * L, y0 + Math.sin(a) * L, .9 + rnd(k + 170) * 1.1, 140 + rnd(k + 210) * 100];
  });
  const arcs = Array.from({length: 4}, (_, k) => [60 + rnd(k + 300) * 180, 80 + rnd(k + 330) * 240, 25 + rnd(k + 360) * 55]);
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const lx = x / SS, ly = y / SS, o = (y * SW + x) * 4;
    let r = 0;
    for (const [x0, y0, x1, y1, w, v] of lines) {
      const vx = x1 - x0, vy = y1 - y0, L2 = vx * vx + vy * vy, t = clamp(((lx - x0) * vx + (ly - y0) * vy) / L2, 0, 1);
      const ds = Math.hypot(lx - x0 - vx * t, ly - y0 - vy * t);
      const ww = w * (1 - Math.abs(t - .5) * 1.4) * (.6 + .6 * vnoise(t * 20, 3));
      if (ds < ww) r = Math.max(r, v * (1 - ds / ww));
    }
    for (const [ax, ay, ar] of arcs) {
      const d = Math.hypot(lx - ax, ly - ay); const rr = Math.abs(((d % 7) + 7) % 7 - 3.5);
      if (d < ar && rr < .45 && vnoise(lx * .3, ly * .3) > .45) r = Math.max(r, 55 * (1 - d / ar));
    }
    T3[o + RISK] = r;
  }
}
function initHaze() {
  clearAll();
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const lx = x / SS, ly = y / SS, o = (y * SW + x) * 4, n = fbm(lx * .025, ly * .025, 4);
    T3[o + RISK] = clamp(40 + 120 * smooth(.35, .7, n), 0, 255);
    T2[o + GLOSS] = clamp(255 - 140 * smooth(.3, .7, n), 0, 255);
  }
}
function initPrimed() {
  clearAll();
  for (let i = 0; i < N; i++) { const o = i * 4; T0[o + DEPTH] = 255; T1[o + PRIMER] = 175; T1[o + PSM] = 0; T3[o + RISK] = 40; }
}

// ---------- качество ----------
let Q = null;
const penal = (key, pts, text) => { if (Q.k[key]) return; Q.k[key] = 1; Q.score -= pts; Q.notes.push({bad: true, text}); };
const praise = text => Q.notes.push({bad: false, text});

// ---------- основной цикл ----------
function startLoop() {
  let last = performance.now();
  const frame = now => {
    if (!R) return;
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    try { R.tick && R.tick(dt, now); } catch (e) { console.error(e); }
    updateDrips(dt);
    decay(dt);
    if (R.render || dirty.some(d => d[1] >= d[0]) || R.need) {
      R.gfx.upload();
      const gl = R.gfx.gl, U = R.gfx.U;
      gl.uniform1f(U.uHeat, R.heat || 0); gl.uniform2f(U.uLamp, (R.lamp ? R.lamp.x : 0) / LW, (R.lamp ? R.lamp.y : 0) / LH);
      gl.uniform1f(U.uPaste, R.paste ? 1 : 0); gl.uniform3f(U.uNew, ...R.newColor); gl.uniform4f(U.uWin, ...R.win);
      R.gfx.draw(el.gl.width, el.gl.height);
      R.need = false;
    }
    drawParts(dt);
    tickDemo(now);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
}
// мокрое высыхает, паста растирается
let decayT = 0, wetOn = true;
function decay(dt) {
  decayT += dt; if (decayT < .12) return;
  const step = decayT; decayT = 0;
  if (!R.wetDecay || !wetOn) return;
  const sp = R.wetDecay * step; let any = false, y0 = SH, y1 = -1;
  for (let i = 0; i < N; i++) { const o = i * 4 + WET; const v = T2[o]; if (v) { T2[o] = v > sp ? v - sp : 0; any = true; const y = (i / SW) | 0; if (y < y0) y0 = y; y1 = y; } }
  if (any) { if (y0 < dirty[2][0]) dirty[2][0] = y0; if (y1 > dirty[2][1]) dirty[2][1] = y1; }
  else wetOn = false;
}
// подтёки: капля ползёт вниз и оставляет валик
const drips = [];
function updateDrips(dt) {
  for (let k = drips.length - 1; k >= 0; k--) {
    const d = drips[k];
    const vy = d.v * dt; d.y += vy; d.went += vy; d.v *= Math.exp(-1.1 * dt);
    stamp(d.x * SS, d.y * SS, 2.2 * SS, [1, 3], (i, w) => { const o = i * 4; T3[o + DRIP] = Math.min(255, T3[o + DRIP] + 120 * w); T1[o + d.ch] = Math.max(T1[o + d.ch], 200); T2[o + WET] = 255; });
    if (d.went > d.len || d.v < 6) {
      stamp(d.x * SS, (d.y + 1.5) * SS, 3.4 * SS, [1, 3], (i, w) => { const o = i * 4; T3[o + DRIP] = Math.min(255, T3[o + DRIP] + 255 * w); T1[o + d.ch] = Math.max(T1[o + d.ch], 220); });
      drips.splice(k, 1);
    }
  }
}

// ---------- действие инструментов на клетку ----------
const SP = 6;   // общий темп: один-два уверенных прохода — и участок готов
// Uint8 молча отбрасывает дробь: на 120 Гц прибавка за кадр < 1 и слой «не растёт». Округляем случайно.
const SR = v => { if (v <= 0) return 0; if (v >= 255) return 255; const f = v | 0; return v - f > Math.random() ? f + 1 : f; };
let cutStat = {rust: 0, paint: 0, putty: 0, primer: 0, clear: 0, metal: 0};
function sandCell(i, c, g) {
  const o = i * 4;
  if (c <= 0) return;
  c *= SP;
  // проявка стирается там, где круг касается (не в ямке)
  if (T0[o + GUIDE]) {
    const p = T0[o + PUTTY], low = p > 0 && p + 7 < fillLevel(i) && !T1[o + PRIMER];
    if (!low) T0[o + GUIDE] = SR(T0[o + GUIDE] - 1400 * c);
  }
  if (T3[o + WELD]) T3[o + WELD] = SR(T3[o + WELD] - 500 * c);
  if (T3[o + DRIP]) T3[o + DRIP] = SR(T3[o + DRIP] - (g.clear + g.primer) * 2.5 * c);
  let left = c;
  const take = (arr, ch, rate) => {      // снять слой, вернуть остаток времени
    const v = arr[o + ch]; if (!v || left <= 0) return;
    const r = rate * left;
    if (v > r) { arr[o + ch] = SR(v - r); left = 0; } else { arr[o + ch] = 0; left *= 1 - v / r; }
  };
  if (T1[o + CLEAR]) { cutStat.clear += left; take(T1, CLEAR, g.clear); T2[o + GLOSS] = SR(T2[o + GLOSS] - 900 * c); }
  if (left > 0 && T1[o + BASE]) { cutStat.paint += left; take(T1, BASE, g.paint * 1.2); }
  if (left > 0 && T1[o + PRIMER]) {
    cutStat.primer += left;
    T1[o + PSM] = SR(T1[o + PSM] + g.smooth * left);
    const v = T1[o + PRIMER], r = g.primer * .06 * left * clamp(v / 80, .2, 1);
    if (v > r) { T1[o + PRIMER] = SR(v - r); left = 0; } else { T1[o + PRIMER] = 0; left *= 1 - v / r; }
  }
  if (left > 0 && PF[i] > 0) {
    cutStat.putty += left;
    // ровный круг почти не берёт ниже уровня соседней поверхности — «в ноль» выходит само
    const v = PF[i], over = v - fillLevel(i), k = clamp((over + 5) / 14, .06, 1), r = g.putty * k * left;
    if (v > r) { setPutty(i, v - r); left = 0; } else { setPutty(i, 0); left *= 1 - v / r; }
  }
  if (left > 0) {
    const dep = T0[o + DEPTH];
    if (dep < 255) {
      cutStat.paint += left;
      // мелкий круг (P500 и тоньше) только матует лак: дальше режет очень медленно, не протрёшь дверь до металла
      T0[o + DEPTH] = SR(dep + g.paint * left * (g.paint <= 40 && dep >= 10 ? .06 : 1));
      if (T3[o + STAIN] && dep < 200) T3[o + STAIN] = SR(T3[o + STAIN] - 500 * left);
      if (T0[o + RUST] && dep > 150) T0[o + RUST] = SR(T0[o + RUST] - g.rust * .5 * left);
      if (T2[o + GLOSS] < 255 && dep < 30) T2[o + GLOSS] = 255;
    } else {
      if (T0[o + RUST]) { cutStat.rust += left; T0[o + RUST] = SR(T0[o + RUST] - g.rust * left); }
      else { cutStat.metal += left; if (T3[o + STAIN]) T3[o + STAIN] = SR(T3[o + STAIN] - g.rust * .22 * left); }
    }
  }
  const r = T3[o + RISK], tg = g.risk;
  if (tg > r) T3[o + RISK] = SR(r + (tg - r) * Math.min(1, c * 30));
  else T3[o + RISK] = SR(r - (r - tg) * Math.min(1, c * 7));
}
function sprayCell(i, c, ch, rate, thr) {
  const o = i * 4;
  let v = T1[o + ch] + rate * c * SP;
  if (v > thr) {
    const ex = v - thr; v = thr + ex * .12;
    if (!T2[o + MASK]) flag[i] = SR(flag[i] + ex * .03);
  }
  T1[o + ch] = SR(v);
  T2[o + WET] = 255;
  if (ch === CLEAR) T2[o + GLOSS] = 0;
}
function polishCell(i, c, pad) {
  const o = i * 4;
  c *= SP;
  if (T1[o + CLEAR] > 8) {
    const gl = T2[o + GLOSS];
    if (pad === "abr") { T2[o + GLOSS] = SR(Math.min(200, gl + 300 * c)); if (T3[o + DRIP]) T3[o + DRIP] = SR(T3[o + DRIP] - 70 * c); }
    else {
      T2[o + GLOSS] = SR(gl + (gl >= 140 ? 340 : R.finEasy ? 240 : 35) * c);
      if (R.finEasy && T3[o + DRIP]) T3[o + DRIP] = SR(T3[o + DRIP] - 70 * c);
    }
  } else {
    const dep = T0[o + DEPTH];
    if (dep < 70 && !T1[o + PRIMER] && !T1[o + BASE]) {
      if (pad === "abr") {
        T3[o + RISK] = SR(T3[o + RISK] - 210 * c);
        if (dep) T0[o + DEPTH] = SR(dep - 140 * c);
        const gl = T2[o + GLOSS]; T2[o + GLOSS] = gl > 190 ? SR(Math.max(190, gl - 200 * c)) : SR(Math.min(190, gl + 200 * c));
      } else {
        if (T3[o + RISK] < 60) { T3[o + RISK] = SR(T3[o + RISK] - 50 * c); T2[o + GLOSS] = SR(T2[o + GLOSS] + 320 * c); }
        else { T2[o + GLOSS] = SR(T2[o + GLOSS] + 40 * c); if (R.finEasy) T3[o + RISK] = SR(T3[o + RISK] - 150 * c); }
        if (dep < 25 && dep) T0[o + DEPTH] = SR(dep - 60 * c);
      }
      if (T3[o + STAIN]) T3[o + STAIN] = SR(T3[o + STAIN] - 260 * c);
    }
  }
  T2[o + WET] = Math.min(255, Math.max(T2[o + WET], 170 * Math.min(1, c * 2)));
}

// ---------- шаги ----------
// Каждый шаг: async (ctx) — настраивает лоток, зону и ждёт выполнения.
const STEP = {};
const DONE_AT = .995;   // шаг засчитывается только на 100%
const POLISH_AT = .95;  // полировка, шлифовка грунта и шпаклёвки — на 95%: последние крошки на блестящей детали не разглядеть, они дополируются сами
const pc = p => p >= DONE_AT ? 100 : Math.min(99, Math.floor(p * 100));
function waitZone(fmt, th = DONE_AT) {
  return new Promise(res => {
    R.check = () => {
      const p = progress();
      el.pct.textContent = pc(p) + "%";
      if (fmt) fmt(p);
      if (p >= th) {
        R.check = null; if (R.autoDone) { R.onlyMiss = true; try { R.autoDone(); } catch (e) {} R.onlyMiss = false; markAll(); }
        if (th < DONE_AT) { el.pct.textContent = "100%"; if (fmt) fmt(1); }
        res();
      }
    };
    R.skip = () => { R.check = null; R.autoDone && R.autoDone(); markAll(); res(); };
  });
}
// Подсказка «пропустил место»: мигающие точки там, где зона не сделана.
let missT = 0;
function updateMiss(now) {
  // Точки «не доделано» убраны по просьбе игрока.
  if (el.miss.innerHTML) el.miss.innerHTML = "";
  return;
  // Точки «здесь не доделано» — только на финише (после 85%), чтобы легко добить до 100%.
  if (!zoneN || !R.check) { el.miss.innerHTML = ""; return; }
  const p = progress();
  if (p < .85) { el.miss.innerHTML = ""; return; }
  const B = 12, bx = Math.ceil(LW / B), by = Math.ceil(LH / B), out = [];
  for (let gy = 0; gy < by; gy++) for (let gx = 0; gx < bx; gx++) {
    let z = 0, ok = 0;
    for (let y = gy * B * SS; y < Math.min(SH, (gy + 1) * B * SS); y += 2) for (let x = gx * B * SS; x < Math.min(SW, (gx + 1) * B * SS); x += 2) { const i = y * SW + x; if (zone[i] && !(R.onlyMiss && okA[i])) { z++; ok += okA[i]; } }
    if (z > 6 && (z - ok) / z > .3) out.push(`<circle cx="${gx * B + B / 2}" cy="${gy * B + B / 2}" r="3.2"/>`);
  }
  el.miss.innerHTML = out.slice(0, 50).join("");
}
function guideCircle(pad = 6, dash = true) {
  const b = zoneBounds(); if (b.x1 < b.x0) { el.guides.innerHTML = ""; return; }
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, r = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2 + pad;
  el.guides.innerHTML = `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" class="${dash ? "pt-dash" : "pt-solid"}"/>`;
}
function guideRect(x0, y0, x1, y1) { el.guides.innerHTML = `<rect x="${f1(x0)}" y="${f1(y0)}" width="${f1(x1 - x0)}" height="${f1(y1 - y0)}" rx="6" class="pt-dash"/>`; }

const stopToolSound = () => AU.hush();
// Общий набор для инструментов «веди пальцем»: шлифмашинка, полировка, краскопульт, салфетка, проявка, лампа
function holdTool(cfg) {
  // cfg: {sprite(), radius, apply(prev, cur, dt), sound, spin, texs}
  let prev = null, snd = null, ang = 0, hapT = 0, active = false;
  stopToolSound();
  const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
  el.tool.innerHTML = ""; el.tool.appendChild(g);
  g.innerHTML = cfg.sprite(); g.style.opacity = "0";
  let jx = 0, jy = 0;
  const place = (p, a = 0) => { g.setAttribute("transform", `translate(${f1(p.x + jx)} ${f1(p.y + jy)}) rotate(${f1(a)})`); };
  // у нижнего края палец «догоняет» инструмент — до низа детали можно дотянуться
  const offAt = y => y <= LH - OFF ? OFF : lerp(OFF, 10, clamp((y - (LH - OFF)) / OFF, 0, 1));
  const contact = p => cfg.noOff ? {x: p.x, y: p.y} : {x: p.x, y: p.y - offAt(p.y)};
  R.down = p => {
    if (cfg.can && !cfg.can()) return;
    active = true; prev = contact(p); place(prev); g.style.opacity = "1";
    if (cfg.sound) { snd = AU.loop(cfg.sound, () => active && ptr.down && R && R.tick === tick); snd.set(cfg.vol || .22); }
    const fan = g.querySelector(".pt-fan"); if (fan) fan.setAttribute("opacity", ".55");
    cfg.start && cfg.start(prev);
  };
  R.move = () => {};
  R.up = () => { active = false; jx = jy = 0; g.style.opacity = cfg.keep ? "1" : "0"; const fan = g.querySelector(".pt-fan"); if (fan) fan.setAttribute("opacity", "0"); if (snd) { snd.stop(); snd = null; } prev = null; cfg.end && cfg.end(); };
  const tick = R.tick = (dt, now) => {
    if (!active || !ptr.down) { if (cfg.idle) cfg.idle(dt); return; }
    const cur = contact(ptr);
    const speed = Math.hypot(cur.x - prev.x, cur.y - prev.y) / Math.max(dt, .001);
    cfg.apply(prev, cur, dt, speed);
    if (cfg.spin) {
      ang += dt * 220; const rim = g.querySelector(".pt-rim"); if (rim) rim.setAttribute("stroke-dashoffset", f1(-ang % 900));
      jx = (Math.random() - .5) * 1.1; jy = (Math.random() - .5) * 1.1;
    }
    place(cur, cfg.rot ? cfg.rot(prev, cur) : 0);
    if (snd) snd.set((cfg.vol || .22) * (cfg.loudMove ? (.6 + Math.min(.6, speed / 300)) : 1), cfg.pitch ? cfg.pitch(speed) : 0);
    if (now - hapT > (cfg.hapEvery || 110)) { hapT = now; if (cfg.hap) hap(cfg.hap); }
    prev = cur;
  };
  return g;
}

// ---- зачистка / шлифовка ----
function sandStep(o) {
  // o: {want, allow:[], zone, cond, wrong(grit) → text|null, outside(i) → bool, th, extraTray}
  let grit = null;
  discTray(null, o.extraTray || []);
  if (o.want) wantTool("P" + o.want, o.tip);
  R.pick = id => {
    if (id.startsWith("P")) {
      grit = +id.slice(1);
      const w = o.wrong && o.wrong(grit);
      if (w) { toast(w, true); if (o.want) wantTool("P" + o.want, o.tip); demo(o.demo || "sweep", {r: o.radius}); }
      else { if (o.okText) sub(o.okText, "pt-ok"); useTool(o.use, o.demo || "sweep", {r: o.radius}); }
      holdTool({
        sprite: () => TOOLS.sander(grit, (o.radius || 32) + 4), spin: true, sound: "sander", vol: .2, hap: "light", hapEvery: 90,
        pitch: sp => 118 + Math.min(40, sp / 12),
        apply(a, b, dt) {
          cutStat = {rust: 0, paint: 0, putty: 0, primer: 0, clear: 0, metal: 0};
          const G = GRIT[grit];
          stroke(a, b, o.radius || 20, [0, 1, 2, 3], (i, c) => { sandCell(i, c * (o.rate || 1), G); track(i); if (o.outside && o.outside(i)) o.onOutside(i); }, dt);
          // пыль по материалу
          const tot = cutStat.rust + cutStat.paint + cutStat.putty + cutStat.primer + cutStat.clear + cutStat.metal;
          if (tot > 0) {
            const pick = Math.random() * tot; let col = G.dust;
            let acc = cutStat.rust; if (pick < acc) col = [150, 72, 30];
            else if (pick < (acc += cutStat.putty)) col = [215, 205, 180];
            else if (pick < (acc += cutStat.primer)) col = [175, 178, 182];
            else if (pick < (acc += cutStat.paint)) col = R.carRGB;
            else if (pick < (acc += cutStat.clear)) col = [235, 235, 235];
            else col = [190, 195, 200];
            const n = Math.min(6, 1 + Math.round(tot * 300));
            for (let k = 0; k < n; k++) { const an = Math.random() * 6.283; emit(1, b.x + Math.cos(an) * 22, b.y + Math.sin(an) * 22, {ang: an + 1.4, spread: .6, speed: 90, life: .5, size: .9, color: col, drag: 3}); }
          }
        }
      });
    } else if (o.onExtra) o.onExtra(id);
  };
  if (o.autoPick) R.pick(o.autoPick);
}

// ---- краскопульт ----
function sprayStep(o) {
  // o: {layer:"primer"|"base"|"clear", radius, th}
  const CANS = [
    {id: "primer", label: "Грунт", icon: ICON.can("#8f959b", "#555")},
    {id: "base", label: "База", icon: ICON.can(R.newHex || "#203a80", "#222")},
    {id: "clear", label: "Лак", icon: ICON.can("rgba(220,235,255,.9)", "#888")}
  ];
  tray(CANS, "Краскопульт — чем красим?");
  const TIP = {primer: "Сначала грунт — серый баллон: по металлу и шпаклёвке", base: "Теперь база — баллон цвета машины", clear: "Последним — лак, прозрачный баллон"};
  const USE = {primer: "Веди ровно по всей зоне, не задерживайся на месте", base: "Закрой весь серый грунт — веди ровно", clear: "Покрой лаком шире базы — на переход"};
  wantTool(o.layer, TIP[o.layer]);
  const CH = {primer: PRIMER, base: BASE, clear: CLEAR}, THR = {primer: 232, base: 226, clear: 236};
  const COL = {primer: [160, 164, 170], base: R.newRGB, clear: [230, 240, 255]};
  let spawnT = 0, dripsN = 0, lastDrip = 0;
  R.pick = id => {
    if (id !== o.layer) {
      const msg = {primer: "Грунт уже лежит — дальше по порядку", base: o.layer === "primer" ? "Сначала грунт — по голому металлу и шпаклёвке краска не держится" : "Базу уже нанёс — теперь лак", clear: "Лак — в самом конце, сначала цвет"}[id];
      toast(msg, true); wantTool(o.layer, TIP[o.layer]); return;
    }
    holdTool({
      sprite: () => TOOLS.gun(id === "base" ? R.newHex : id === "primer" ? "#9aa0a6" : "rgba(200,220,255,.8)"), sound: "spray", vol: .16, hap: "light", hapEvery: 140,
      apply(a, b, dt) {
        const rad = o.radius || 26;
        stroke(a, b, rad, [1, 2], (i, c) => { sprayCell(i, c, CH[id], o.rate || 560, THR[id]); track(i); }, dt);
        // туман
        for (let k = 0; k < 7; k++) { const an = Math.random() * 6.283, rr = Math.random() * rad * .95; emit(1, b.x + Math.cos(an) * rr, b.y + Math.sin(an) * rr, {ang: an, spread: .4, speed: 22, life: .5, size: 1.7, color: COL[id], drag: 1}); }
        // подтёки там, где перелил
        spawnT -= dt;
        if (spawnT <= 0) {
          spawnT = .12;
          const cx = Math.round(b.x * SS), cy = Math.round(b.y * SS), r = Math.round(rad * SS * .8);
          let best = 0, bi = -1;
          for (let k = 0; k < 24; k++) {
            const x = cx + Math.round((Math.random() - .5) * 2 * r), y = cy + Math.round((Math.random() - .5) * 2 * r);
            if (x < 0 || y < 0 || x >= SW || y >= SH) continue;
            const i = y * SW + x; if (flag[i] > best) { best = flag[i]; bi = i; }
          }
          const nowT = performance.now();
          if (best > 232 && bi >= 0 && drips.length < 2 && dripsN < 3 && nowT - lastDrip > 1200) {
            lastDrip = nowT;
            const x = (bi % SW) / SS, y = Math.floor(bi / SW) / SS;
            drips.push({x, y, v: 34, went: 0, len: 9 + Math.random() * 14, ch: CH[id]});
            stamp(bi % SW, Math.floor(bi / SW), 10 * SS, [], i => { flag[i] = 0; });
            dripsN++; R.dripsMade = (R.dripsMade || 0) + 1;
            toast("Подтёк! Не держи пистолет на месте — веди ровно", true);
          }
        }
      }
    });
    sub(o.okText || "Держи палец и веди — не задерживайся на одном месте", "pt-ok");
    useTool(USE[o.layer], "sweep", {r: o.radius || 26});
  };
}

// ---- салфетка / проявка (мазок без шлифовки) ----
function wipeTool(kind, radius, applyCell) {
  holdTool({
    sprite: () => kind === "cloth" ? TOOLS.cloth() : TOOLS.guide(), sound: kind === "cloth" ? "soft" : null, vol: .1,
    apply(a, b, dt) { stroke(a, b, radius, [0, 2], (i, c, dx, dy, w) => { applyCell(i, w); track(i); }, 1); }
  });
  useTool(kind === "cloth" ? "Протри салфеткой всю зону внутри скотча" : "Натри чёрную проявку по всей шпаклёвке", "sweep", {r: radius});
}

// ---- шпаклёвка: замес на доске ----
function mixBoard() {
  return new Promise(resolve => {
    const box = document.createElement("div");
    box.className = "pt-mix";
    box.innerHTML = `<div class="pt-mix-card">
      <div class="pt-mix-head"><b>Замес шпаклёвки</b><span id="pt-mix-tip">Зажми тюбик — выдави отвердитель</span></div>
      <div class="pt-mix-row"><canvas class="pt-mix-cv" width="440" height="300"></canvas>
        <div class="pt-mix-gauge"><div class="pt-mix-scale"><i class="pt-mix-ok"></i><i class="pt-mix-needle"></i></div><small>отвердитель</small><b id="pt-mix-pct">0%</b></div></div>
      <button class="pt-mix-tube${hintsOn() ? " pt-pulse" : ""}" id="pt-mix-tube"><span>🧪</span> Отвердитель — держи</button>
      ${hintsOn() ? `<div class="pt-mix-hand">👆</div>` : ""}
    </div>`;
    el.ui.appendChild(box);
    const cv = $(".pt-mix-cv", box), cx = cv.getContext("2d"), tube = $("#pt-mix-tube", box), needle = $(".pt-mix-needle", box), pctEl = $("#pt-mix-pct", box), tip = $("#pt-mix-tip", box);
    let ratio = 0, squeezing = false, phase = "hard", mix = 0, rot = 0, lastA = null, sq = null;
    const streak = [];
    function draw() {
      cx.clearRect(0, 0, 440, 300);
      // доска
      cx.fillStyle = "#f4f6f8"; cx.beginPath(); cx.roundRect ? cx.roundRect(10, 10, 420, 280, 22) : cx.rect(10, 10, 420, 280); cx.fill();
      cx.strokeStyle = "#d5dae0"; cx.lineWidth = 2; cx.stroke();
      // шпаклёвка
      const R0 = 92;
      cx.save(); cx.translate(220, 150);
      cx.beginPath();
      for (let k = 0; k <= 40; k++) { const a = k / 40 * 6.283, r = R0 * (1 + .08 * Math.sin(a * 3 + 1) + .05 * Math.sin(a * 5)); k ? cx.lineTo(Math.cos(a) * r, Math.sin(a) * r * .82) : cx.moveTo(Math.cos(a) * r, Math.sin(a) * r * .82); }
      const base = [Math.round(lerp(222, 232, mix)), Math.round(lerp(214, 196, mix * Math.min(1, ratio / 2.5))), Math.round(lerp(190, 182, mix))];
      cx.fillStyle = `rgb(${base})`; cx.fill();
      cx.clip();
      // полосы отвердителя закручиваются при замесе
      cx.rotate(rot);
      for (const s of streak) {
        cx.strokeStyle = `rgba(205,45,40,${(1 - mix) * .9})`; cx.lineWidth = s.w * (1 - mix * .6); cx.lineCap = "round"; cx.beginPath();
        for (let k = 0; k <= 30; k++) { const t = k / 30, a = s.a + t * (1.5 + mix * 6), r = s.r0 + t * s.len * (1 - mix * .4); const px = Math.cos(a) * r, py = Math.sin(a) * r * .82; k ? cx.lineTo(px, py) : cx.moveTo(px, py); }
        cx.stroke();
      }
      cx.restore();
      cx.fillStyle = "rgba(255,255,255,.5)"; cx.beginPath(); cx.ellipse(190, 115, 40, 14, -.4, 0, 6.283); cx.fill();
      if (phase === "mix") { cx.strokeStyle = "rgba(255,159,50,.9)"; cx.lineWidth = 6; cx.beginPath(); cx.arc(220, 150, 125, -1.57, -1.57 + mix * 6.283); cx.stroke(); }
    }
    function setRatio(r) {
      ratio = r; const k = clamp(r / 5, 0, 1); needle.style.left = (k * 100) + "%"; pctEl.textContent = r.toFixed(1) + "%";
      pctEl.className = r >= 1.5 && r <= 3 ? "ok" : r > 3 ? "bad" : "";
    }
    let tsq = 0, lastT = performance.now();
    const tick = () => {
      if (!box.isConnected) return;
      const now = performance.now(), dts = Math.min(.05, (now - lastT) / 1000); lastT = now;
      if (squeezing && phase === "hard") {
        setRatio(ratio + 3.2 * dts);
        tsq += dts;
        if (tsq > .05) { tsq = 0; streak.push({a: Math.random() * 6.283, r0: 6 + Math.random() * 30, len: 30 + Math.random() * 40, w: 3 + Math.random() * 3}); }
        if (ratio > 5) stopSq();
      }
      draw(); requestAnimationFrame(tick);
    };
    const stopSq = () => {
      if (!squeezing) return; squeezing = false; sq && sq.stop(); sq = null; tube.classList.remove("on");
      if (ratio < .6) { tip.textContent = "Мало — ещё. Нужно 2–3%"; return; }
      phase = "mix"; tube.style.display = "none";
      if (ratio < 1.5) { penal("hard_low", 4, "Мало отвердителя — шпаклёвка сохла дольше и осталась мягкой"); toast("Маловато отвердителя — будет долго сохнуть", true); }
      else if (ratio > 3) { penal("hard_hi", 6, "Перебор отвердителя — шпаклёвка схватилась пористой"); toast("Перебор отвердителя — будут поры", true); }
      else { AU.shot("ok"); hap("ok"); praise("Шпаклёвка замешана точно — " + ratio.toFixed(1) + "% отвердителя"); }
      tip.textContent = "Перемешай — води пальцем по кругу на доске";
      box.classList.add("pt-mixing");
    };
    tube.addEventListener("pointerdown", e => { e.preventDefault(); AU.unlock(); if (phase !== "hard") return; squeezing = true; tube.classList.add("on"); sq = AU.loop("soft", () => squeezing && box.isConnected && R); sq.set(.08); });
    ["pointerup", "pointercancel", "pointerleave"].forEach(ev => tube.addEventListener(ev, stopSq));
    cv.addEventListener("pointerdown", e => { lastA = null; cv.setPointerCapture(e.pointerId); box.classList.add("pt-mixed"); });
    cv.addEventListener("pointermove", e => {
      if (phase !== "mix" || !e.buttons && e.pointerType === "mouse") return;
      const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 440 - 220, y = (e.clientY - r.top) / r.height * 300 - 150;
      const a = Math.atan2(y, x);
      if (lastA != null) { let d = a - lastA; if (d > Math.PI) d -= 6.283; if (d < -Math.PI) d += 6.283; const ad = Math.abs(d); if (ad < 1.4) { mix = Math.min(1, mix + ad / 6.283 / 1.2); rot += d; if (Math.random() < .3) AU.shot("squeeze"); hap("light"); } }
      lastA = a;
      if (mix >= 1 && phase === "mix") { phase = "done"; AU.shot("ok"); hap("ok"); tip.textContent = "Готово — бери шпатель"; setTimeout(() => { box.classList.add("out"); setTimeout(() => { box.remove(); resolve(); }, 300); }, 250); }
    });
    cv.addEventListener("pointerup", () => { lastA = null; });
    setRatio(0); tick();
    R.skip = () => { if (phase === "hard") setRatio(2.2); phase = "done"; box.remove(); resolve(); };
  });
}

// ---- шпатель ----
function spatulaTool(fillTarget) {
  let dir = {x: 1, y: 0}, angle = 0, last = null;
  holdTool({
    sprite: () => TOOLS.spatula(), keep: false, vol: .1, sound: "soft",
    rot: () => angle,
    start(p) { last = p; },
    apply(a, b) {
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
      if (L > .3) { dir = {x: dx / L, y: dy / L}; angle = Math.atan2(dy, dx) * 180 / Math.PI - 90; }
      const RB = 27, phase = (a.x + a.y) * .01;
      stroke(a, b, RB, [0, 2], (i, c, ex, ey, w) => {
        const o = i * 4, s = (ex * -dir.y + ey * dir.x) / (RB * SS);
        const ridge = 12 * smooth(.78, 1, Math.abs(s)) + 2.2 * (.5 + .5 * Math.sin(s * 7 + phase)) + .8 * (.5 + .5 * Math.sin(s * 19 + phase * 3));
        const tgt = clamp(fillTarget(i) + 15 + ridge, 0, 255);
        const cur = PF[i];
        setPutty(i, cur + (tgt - cur) * .55 * Math.min(1, w * 1.6));
        T0[o + GUIDE] = 0; T2[o + WET] = Math.max(T2[o + WET], 150);
        track(i);
      }, 1);
      last = b;
    },
    end() {
      if (!last) return;
      // валик излишков на кромке шпателя
      const px = last.x + dir.x * 3, py = last.y + dir.y * 3;
      stamp(px * SS, py * SS, 16 * SS, [0], (i, w, ex, ey) => {
        const along = (ex * dir.x + ey * dir.y) / SS;
        if (along < -1 || along > 4) return;
        setPutty(i, PF[i] + 26 * w); track(i);
      });
    }
  });
  useTool("Широкими мазками шпателем закрой весь голый металл", "sweep", {r: 27});
}

// ---- маскировка: четыре стороны ----
function maskStep(win, sidesOnly) {
  return new Promise(resolve => {
    tray([{id: "tape", label: "Скотч + бумага", icon: ICON.tape, on: true}], "Малярный скотч");
    const [x0, y0, x1, y1] = win;
    let sides = sidesOnly || [["top", x0, y0, x1, y0], ["right", x1, y0, x1, y1], ["bottom", x1, y1, x0, y1], ["left", x0, y1, x0, y0]];
    const done = {};
    const draw = () => {
      el.sides.innerHTML = sides.map(([k, ax, ay, bx, by]) => done[k] ? "" : `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" class="pt-side"/><circle cx="${ax}" cy="${ay}" r="5" class="pt-side-dot"/>`).join("");
    };
    draw();
    const sidePts = () => sides.filter(sd => !done[sd[0]]).map(([k, ax, ay, bx, by]) => [(ax + bx) / 2, (ay + by) / 2]);
    if (hintsOn()) capText("👉 Тапни по каждой пунктирной стороне — скотч ляжет сам");
    demo("tap", {noOff: true, pts: sidePts()});
    const region = k => {
      if (k === "top") return (x, y) => y < y0;
      if (k === "bottom") return (x, y) => y > y1;
      if (k === "left") return (x, y) => x < x0 && y >= y0 - 1 && y <= y1 + 1;
      if (k === "right") return (x, y) => x > x1 && y >= y0 - 1 && y <= y1 + 1;
      if (k === "gap") return (x, y) => x > x1;
    };
    const lay = async k => {
      done[k] = true; draw(); AU.shot("tape"); hap("medium");
      const left = sidePts(); if (left.length) demo("tap", {noOff: true, pts: left}); else stopDemo();
      const f = region(k);
      // бумага разворачивается от линии наружу
      const side = sides.find(s => s[0] === k);
      const steps = 5;
      const bx0 = k === "right" || k === "gap" ? Math.floor(x1 * SS) : 0, bx1 = k === "left" ? Math.ceil(x0 * SS) : SW;
      const by0 = k === "bottom" ? Math.floor(y1 * SS) : k === "top" ? 0 : Math.max(0, Math.floor(y0 * SS) - 2), by1 = k === "top" ? Math.ceil(y0 * SS) : k === "bottom" ? SH : Math.min(SH, Math.ceil(y1 * SS) + 2);
      for (let s = 1; s <= steps; s++) {
        const lim = s / steps;
        for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
          const lx = x / SS, ly = y / SS;
          if (!f(lx, ly)) continue;
          const dist = k === "top" ? (y0 - ly) / Math.max(1, y0) : k === "bottom" ? (ly - y1) / Math.max(1, LH - y1) : k === "left" ? (x0 - lx) / Math.max(1, x0) : (lx - x1) / Math.max(1, LW - x1);
          if (dist < 0) continue;
          if (dist <= lim) T2[(y * SW + x) * 4 + MASK] = 255;
        }
        dirty[2][0] = 0; dirty[2][1] = SH - 1;
        await sleep(16);
      }
      if (sides.every(s => done[s[0]])) { el.sides.innerHTML = ""; AU.shot("ok"); hap("ok"); resolve(); }
    };
    let cur = null, prog = 0;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g"); el.tool.innerHTML = ""; el.tool.appendChild(g); g.innerHTML = TOOLS.tape(); g.style.opacity = 0;
    R.down = p => {
      let best = null, bd = 30;
      for (const s of sides) { if (done[s[0]]) continue; const [k, ax, ay, bx, by] = s; const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy, t = clamp(((p.x - ax) * vx + (p.y - ay) * vy) / L2, 0, 1); const d = Math.hypot(p.x - ax - vx * t, p.y - ay - vy * t); if (d < bd) { bd = d; best = s; } }
      cur = best; prog = 0;
      if (cur) { const kk = cur[0]; cur = null; lay(kk); }
    };
    R.tick = () => {
      if (!cur || !ptr.down) return;
      const [k, ax, ay, bx, by] = cur; const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
      const t = clamp(((ptr.x - ax) * vx + (ptr.y - ay) * vy) / L2, 0, 1); prog = Math.max(prog, t);
      g.setAttribute("transform", `translate(${f1(ax + vx * prog)} ${f1(ay + vy * prog)})`);
      el.sides.innerHTML = sides.map(([kk, a1, b1, c1, d1]) => done[kk] ? "" : `<line x1="${a1}" y1="${b1}" x2="${c1}" y2="${d1}" class="pt-side"/>${kk === k ? `<line x1="${a1}" y1="${b1}" x2="${f1(a1 + (c1 - a1) * prog)}" y2="${f1(b1 + (d1 - b1) * prog)}" class="pt-tape"/>` : `<circle cx="${a1}" cy="${b1}" r="5" class="pt-side-dot"/>`}`).join("");
      if (prog > .96) { const kk = cur[0]; cur = null; g.style.opacity = 0; lay(kk); }
    };
    R.up = () => { if (cur && prog > .55) { const kk = cur[0]; cur = null; g.style.opacity = 0; lay(kk); } else { cur = null; g.style.opacity = 0; draw(); } };
    R.skip = () => { for (const s of sides) if (!done[s[0]]) lay(s[0]); };
  });
}

// ---- снятие малярки после сушки ----
async function unmask() {
  AU.shot("peel");
  for (let s = 1; s <= 6; s++) {
    const lim = 1 - s / 6;
    for (let i = 0; i < N; i++) {
      const o = i * 4; if (!T2[o + MASK]) continue;
      if (hash2(i % SW >> 3, (i / SW | 0) >> 3) > lim) { T2[o + MASK] = 0; T1[o + PRIMER] = 0; T1[o + BASE] = 0; T1[o + CLEAR] = 0; T1[o + PSM] = 0; T2[o + WET] = 0; T3[o + DRIP] = 0; T2[o + GLOSS] = 255; }
    }
    markAll(); await sleep(30);
  }
}

// ---- лампа ----
function lampStep(rad = 62) {
  tray([{id: "lamp", label: "ИК-лампа", icon: ICON.lamp, on: true}], "Сушка");
  holdTool({
    sprite: () => TOOLS.lamp(), sound: "lamp", vol: .12, noOff: false, hap: "light", hapEvery: 260,
    start(p) { R.lamp = p; },
    apply(a, b, dt) {
      R.lamp = b; R.heat = Math.min(1, (R.heat || 0) + dt * 3);
      const gEl = el.tool.querySelector(".pt-lampglow"); if (gEl) gEl.setAttribute("opacity", f1(R.heat * .9));
      el.tool.querySelectorAll(".pt-tubes rect").forEach(r => r.setAttribute("fill", R.heat > .4 ? "#ffb25e" : "#a6532a"));
      stroke(b, b, rad, [2], (i, c, dx, dy, w) => { flag[i] = SR(flag[i] + 260 * SP * w * dt); const o = i * 4 + WET; T2[o] = SR(T2[o] - 380 * SP * w * dt); track(i); }, 1);
      if (Math.random() < .3) emit(1, b.x + (Math.random() - .5) * 90, b.y + (Math.random() - .5) * 40, {ang: -1.57, spread: .3, speed: 25, life: .8, size: 2.2, color: [255, 160, 90], glow: true, drag: .5});
    },
    idle(dt) { if (R.heat > 0) { R.heat = Math.max(0, R.heat - dt * 2); R.need = true; } },
    end() {}
  });
  useTool("Держи лампу над лаком и медленно веди по всей зоне", "sweep", {r: rad * .6});
}

// ---- полировка ----
function polishStep(o) {
  const items = [{id: "P1500", label: "P1500", icon: ICON.disc(GRIT[1500].color), sub: "подтёки"}, {id: "abr", label: "Абразив", icon: ICON.padAbr, sub: "паста"}, {id: "fin", label: "Финиш", icon: ICON.padFin, sub: "паста"}];
  tray(items, "Полировка — круг и паста");
  R.paste = true; R.wetDecay = 140;
  const stage1 = o.want || "abr";
  const hasDrips = () => { for (let i = 0; i < N; i += 5) if (zone[i] && T3[i * 4 + DRIP] > 30) return true; return false; };
  if (stage1 === "abr" && hasDrips()) wantTool("P1500", "Сначала срежь подтёки кругом P1500, потом паста");
  else wantTool(stage1, stage1 === "abr" ? "Сначала абразивная паста — оранжевый круг" : "Финишная паста — чёрный круг, до блеска");
  let lastPick = null;
  R.watch = () => {
    if (R.want === "P1500" && !hasDrips()) wantTool("abr", "Подтёков нет — теперь абразивная паста, оранжевый круг");
    if (o.only || !lastPick || R.finHinted) return;   // o.only — на этом шаге нужна одна паста, вторую не подсказываем
    let z = 0, hi = 0;
    for (let i = 0; i < N; i += 9) if (zone[i]) { z++; if (T2[i * 4 + GLOSS] >= 175 && T3[i * 4 + RISK] < 60 && T3[i * 4 + DRIP] <= 12) hi++; }
    if (z && hi / z > .75) R.finEasy = true;           // дальше финишная паста сама добирает места, которые пропустил абразивной
    if (z && hi / z > .9 && lastPick === "abr") { R.finHinted = true; wantTool("fin", "Теперь финишная паста — чёрный круг, до зеркала"); }
  };
  R.pick = id => {
    const right = R.want == null || R.want === id;
    lastPick = id;
    if (id === "P1500") {
      holdTool({ sprite: () => TOOLS.sander(1500, 30), spin: true, sound: "sander", vol: .16, hap: "light",
        apply(a, b, dt) { stroke(a, b, 26, [0, 1, 2, 3], (i, c) => { sandCell(i, c * .8, GRIT[1500]); track(i); }, dt); } });
      sub("P1500 срезает подтёки и сорность. Потом обязательно отполируй", "");
      if (right) useTool("Пройди по подтёкам, пока не сравняются", "rub", {r: 26}); else demo("rub", {r: 26});
      return;
    }
    holdTool({
      sprite: () => TOOLS.polisher(id, (o.radius || 34) + 4), spin: true, sound: "polisher", vol: .22, hap: "light", hapEvery: 130,
      apply(a, b, dt) {
        stroke(a, b, o.radius || 22, [0, 2, 3], (i, c) => { polishCell(i, c, id); track(i); }, dt);
        if (Math.random() < .5) { const an = Math.random() * 6.283; emit(1, b.x + Math.cos(an) * 24, b.y + Math.sin(an) * 24, {ang: an + 1.5, spread: .4, speed: 60, life: .4, size: .8, color: [240, 236, 225], drag: 3}); }
      }
    });
    sub(id === "abr" ? "Абразивная паста снимает шагрень и риски. Потом — финишная" : "Финишная паста — до зеркального блеска", "pt-ok");
    if (right) useTool(id === "abr" ? "Води по всему новому лаку и краю перехода" : "Пройди ещё раз — до зеркального блеска", "sweep", {r: o.radius || 34});
    else {
      demo("sweep", {r: o.radius || 34});
      if (id === "fin" && R.want === "abr") toast("Финишная паста не снимает шагрень — сначала абразивная, оранжевый круг", true);
    }
  };
}

// ---- споттер ----
function spotterStep(o) {
  tray([{id: "spot", label: "Споттер", icon: ICON.spotter, on: true}], "Споттер + обратный молоток");
  let deep = 0, dp = [150, 200];
  for (let i = 0; i < N; i += 3) if (zone[i] && DF[i] > deep) { deep = DF[i]; dp = [(i % SW) / SS, (i / SW | 0) / SS]; }
  useTool("Нажми на голый металл во вмятине и тяни палец вниз", "pull", {noOff: true, pt: dp});
  const g = document.createElementNS("http://www.w3.org/2000/svg", "g"); el.tool.innerHTML = ""; el.tool.appendChild(g);
  let weld = null, pullStart = null, hammer = null;
  const drawHammer = (p, k) => {
    g.innerHTML = `<g transform="translate(${f1(p.x)} ${f1(p.y)})"><circle r="5" fill="none" stroke="#c8ccd2" stroke-width="2.5"/><rect x="-1.6" y="0" width="3.2" height="${f1(60 + k * 30)}" fill="url(#pt-steel)"/><rect x="-9" y="${f1(28 + k * 46)}" width="18" height="22" rx="4" fill="#2f63c9"/><rect x="-11" y="${f1(56 + k * 30)}" width="22" height="7" rx="3" fill="#23272e"/></g>`;
  };
  R.down = p => {
    const i = Math.round(p.y * SS) * SW + Math.round(p.x * SS);
    if (p.x < 0 || p.y < 0 || p.x >= LW || p.y >= LH) return;
    if (T0[i * 4 + DEPTH] < 230 || T0[i * 4 + PUTTY] > 4) { toast("Споттер варит только по голому металлу — сначала зачисти", true); return; }
    if (T2[i * 4 + DENT] < 14) { toast("Здесь уже ровно — тяни там, где вмятина", false); return; }
    weld = {x: p.x, y: p.y}; pullStart = p.y;
    AU.shot("weld"); hap("heavy");
    emit(26, p.x, p.y, {speed: 160, life: .45, size: 1.1, color: [255, 220, 140], glow: true, grav: 260, drag: 1.2});
    stamp(p.x * SS, p.y * SS, 3.2 * SS, [3], (j, w) => { T3[j * 4 + WELD] = Math.max(T3[j * 4 + WELD], 255 * Math.min(1, w * 2)); });
    drawHammer(weld, 0);
  };
  R.tick = () => {
    if (!weld || !ptr.down) return;
    const k = clamp((ptr.y - pullStart) / 30, 0, 1);
    drawHammer(weld, k);
    if (k >= 1) pull();
  };
  const pull = () => {
    if (!weld) return;
    const p = weld; weld = null;
    AU.shot("clank"); hap("heavy");
    stamp(p.x * SS, p.y * SS, 34 * SS, [2, 3], (j, w) => {
      const o = j * 4;
      setDent(j, DF[j] - DF[j] * .8 * Math.min(1, w * 1.3) - 10 * w);
      T3[o + WELD] = Math.max(T3[o + WELD], w > .92 ? 120 : 0);
      track(j);
    });
    emit(10, p.x, p.y, {speed: 70, life: .3, size: 1, color: [255, 240, 200], glow: true, drag: 3});
    g.innerHTML = `<circle cx="${f1(p.x)}" cy="${f1(p.y)}" r="4" fill="none" stroke="rgba(255,255,255,.8)" stroke-width="2"><animate attributeName="r" from="4" to="26" dur=".35s" fill="freeze"/><animate attributeName="opacity" from="1" to="0" dur=".35s" fill="freeze"/></circle>`;
    if (o.onPull) o.onPull();
  };
  R.up = () => { if (weld) { const k = clamp((ptr.y - pullStart) / 30, 0, 1); if (k > .4) pull(); else { toast("Тяни сильнее — вниз до упора", false); g.innerHTML = ""; weld = null; } } };
}

// ---- подбор цвета ----
function colorPick() {
  return new Promise(resolve => {
    tray([], "");
    const car = R.carColor;
    const shade = (c, k) => c.map((v, j) => clamp(v * k[0] + k[1] + (k[2] ? k[2][j] : 0), 0, 1));
    const opts = [
      {c: car, ok: true},
      // заметно светлее и заметно «в зелень» — разницу видно даже на чёрном
      {c: shade(car, [1.25, .17]), ok: false},
      {c: shade(car, [.9, 0, [-.03, .16, -.08]]), ok: false}
    ].sort(() => Math.random() - .5);
    const hex = c => "#" + c.map(v => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
    const box = document.createElement("div"); box.className = "pt-color";
    box.innerHTML = `<div class="pt-code"><small>Табличка на стойке двери</small><b>Код краски ${R.code}</b><span>${R.colorName}</span></div>
      ${hintsOn() ? `<div class="pt-tipline">💡 Тапни выкрас — он ляжет рядом с дверью. Справа от машины появится сравнение — бери тот, где граница не видна</div>` : ""}
      <div class="pt-chips">${opts.map((o, k) => `<button class="pt-chip" data-k="${k}"><i style="background:${hex(o.c)}"></i><span>Выкрас №${k + 1}</span></button>`).join("")}</div>
      <button class="pt-go pt-wide" id="pt-color-ok" disabled>Красить этим</button>`;
    el.ui.appendChild(box);
    const card = document.createElement("div"); card.className = "pt-testcard"; el.ui.appendChild(card);
    let sel = -1;
    box.querySelectorAll(".pt-chip").forEach(b => b.onclick = () => {
      sel = +b.dataset.k; AU.shot("click"); hap("light");
      box.querySelectorAll(".pt-chip").forEach(x => x.classList.toggle("on", x === b));
      card.style.setProperty("--c", hex(opts[sel].c)); card.style.setProperty("--car", hex(car));
      card.innerHTML = `<div class="pt-tc-half car"><small>машина</small></div><div class="pt-tc-half new"><small>№${sel + 1}</small></div><em class="${opts[sel].ok ? "ok" : "bad"}">${opts[sel].ok ? "✓ Граница не видна" : "✕ Видна граница"}</em>`; card.classList.add("on");
      $("#pt-color-ok", box).disabled = false;
    });
    $("#pt-color-ok", box).onclick = () => {
      const o = opts[sel];
      R.newColor = o.c; R.newHex = hex(o.c); R.newRGB = o.c.map(v => Math.round(v * 255));
      if (!o.ok) penal("color", 18, "Оттенок не совпал — пятно видно на солнце");
      else praise("Цвет подобран точно");
      AU.shot(o.ok ? "ok" : "click"); hap(o.ok ? "ok" : "light");
      box.remove(); card.remove(); resolve();
    };
    R.skip = () => { const o = opts.find(x => x.ok); R.newColor = o.c; R.newHex = hex(o.c); R.newRGB = o.c.map(v => Math.round(v * 255)); box.remove(); card.remove(); resolve(); };
  });
}

// ---------- сценарии ----------
const sandHintWrong = (want, kind) => g => {
  if (kind === "rust") return g >= 320 ? "Слишком мелкий круг — ржавчину им не снять, бери P80" : null;
  if (kind === "feather") return g === 80 ? "P80 оставит глубокие риски на краске — лучше P180" : g >= 500 ? "Мелковато — переход будет делаться вечно, бери P180" : null;
  if (kind === "putty") return g === 80 ? "P80 быстро, но рвёт шпаклёвку — останутся риски" : g >= 500 ? "Слишком мелкий — шпаклёвку так не выровнять" : null;
  if (kind === "primer") return g <= 180 ? "Слишком грубо — протрёшь грунт и оставишь риски под краской" : g === 1500 ? "P1500 почти не берёт грунт — бери P500" : null;
  if (kind === "strip") return g >= 320 ? "Краску до металла так не снять — бери P80" : null;
  return null;
};

// Подготовка ремонта: ржавчина/скол/вмятина → голый металл → шпаклёвка → грунт → краска → лак → полировка
async function flowRepair(kind) {
  const F = R.flow;
  const steps = [];
  const isDent = kind === "dent";
  // Что зачищаем: ржавчину, скол или царапину — от этого зависят подсказки.
  const what = R.flowId === "scratch" ? "scratch" : R.flowId === "chip" ? "chip" : "rust";
  const stripTitle = {rust: "Сними ржавчину до металла", chip: "Зачисти скол до металла", scratch: "Зачисти царапину до металла"}[what];
  const stripUse = {rust: "Води по рыжику, пока не заблестит металл", chip: "Води по сколу, пока края не станут ровными", scratch: "Води вдоль царапины, пока не заблестит металл"}[what];
  const stripDone = {rust: "Ржавчина снята", chip: "Скол зачищен", scratch: "Царапина зачищена"}[what];
  const add = (t, s, fn) => steps.push({t, s, fn});
  const geo = F.geo;
  // стартовые маски
  const core = new Uint8Array(N);
  for (let i = 0; i < N; i++) { const o = i * 4; core[i] = isDent ? (DF[i] > 7 || T0[o + DEPTH] > 150 ? 1 : 0) : (T0[o + RUST] > 0 || T0[o + DEPTH] > 150 ? 1 : 0); }
  let dCore = distField(i => core[i]);
  for (let i = 0; i < N; i++) if (dCore[i] <= 3 * SS) core[i] = 1;
  const panelScope = F.scope === "panel";
  const gapX = geo.gap ? geo.gap * LW : LW;
  const inPanel = i => (i % SW) / SS < gapX - 3;
  let bare = null, win = null, primerZ = null, clearZ = null;

  // 1. зачистка
  add(isDent ? "Зачисти вмятину до металла" : stripTitle, isDent ? "Круг P80. Споттер варит только по голому металлу" : "Круг P80 — грубый. " + stripUse, () => new Promise(res => {
    setZone(i => core[i], isDent ? (i => T0[i * 4 + DEPTH] >= 245) : (i => T0[i * 4 + RUST] === 0 && T0[i * 4 + DEPTH] >= 245));
    guideCircle(5);
    let outside = 0; keep.fill(0);
    sandStep({want: 80, tip: "P80 — самый грубый круг: снимает ржавчину и краску до металла", use: isDent ? "Шлифуй всю вмятину до блеска металла" : stripUse, demo: isDent ? "sweep" : "rub", wrong: sandHintWrong(80, isDent || what !== "rust" ? "strip" : "rust"), radius: 32,
      outside: i => !keep[i] && !core[i] && dCore[i] > 34 * SS && T0[i * 4 + DEPTH] > 120, onOutside: i => { keep[i] = 1; outside++; } });
    R.autoDone = () => { for (let i = 0; i < N; i++) if (core[i]) { const o = i * 4; T0[o + RUST] = 0; T0[o + DEPTH] = 255; T3[o + RISK] = 255; } };
    waitZone(p => sub(`${isDent ? "Зачищено" : stripDone}: ${pc(p)}%`)).then(() => {
      if (outside > 9000) penal("wide", 4, "Зацепил живую краску — зона ремонта выросла");
      res();
    });
  }));
  // 2. споттер
  if (isDent) add("Вытяни вмятину споттером", "Нажми на металл — приварится шайба. Тяни палец вниз до упора", () => new Promise(res => {
    const maxD = () => { let m = 0; for (let i = 0; i < N; i += 7) if (zone[i] && !(R.onlyMiss && okA[i])) m = Math.max(m, T2[i * 4 + DENT]); return m; };
    setZone(i => T2[i * 4 + DENT] > 30, i => T2[i * 4 + DENT] <= 34);
    guideCircle(6);
    spotterStep({onPull: () => {}});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) setDent(i, Math.min(DF[i], 20 + 4 * vnoise((i % SW) * .03, (i / SW | 0) * .03))); };
    let t = 0;
    waitZone(p => { if (++t % 10 === 0) sub(`Глубина вмятины: ${(maxD() / 255 * 4).toFixed(1)} мм → нужно меньше 0,5 мм`); }).then(res);
  }));
  // 3. переход
  add("Сделай плавный переход", "Круг P180. Пройди кольцом вокруг металла — краска уйдёт ступеньками", () => new Promise(res => {
    const bm = i => T0[i * 4 + DEPTH] >= 240 || core[i];
    const dB = distField(bm);
    setZone(i => !bm(i) && dB[i] > 0 && dB[i] <= 17 * SS && inPanel(i), i => T0[i * 4 + DEPTH] >= 40);
    const b = zoneBounds(); const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, r = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2;
    el.guides.innerHTML = `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" class="pt-dash"/><circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(Math.max(4, r - 17))}" class="pt-dash pt-dim"/>`;
    sandStep({want: 180, tip: "P180 — средний круг: снимает краску ступеньками", use: "Пройди кольцом вокруг голого металла", demo: "ring", wrong: sandHintWrong(180, "feather"), radius: 30});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { const o = i * 4, k = 1 - dB[i] / (17 * SS); T0[o + DEPTH] = Math.max(T0[o + DEPTH], Math.round(50 + 200 * k * k)); T3[o + RISK] = Math.max(T3[o + RISK], 150); } };
    waitZone(p => sub(`Переход: ${pc(p)}% · металл → грунт → краска → лак`)).then(() => {
      let inner = 0, innerOk = 0;
      for (let i = 0; i < N; i++) if (zone[i] && dB[i] < 7 * SS) { inner++; if (T0[i * 4 + DEPTH] > 110) innerOk++; }
      if (inner && innerOk / inner < .45) penal("sharp", 5, "Резкий переход — граница ремонта видна под краской");
      res();
    });
  }));
  // 4. шпаклёвка
  add("Замешай и нанеси шпаклёвку", "Отвердитель 2–3%, потом шпателем закрой весь голый металл", () => new Promise(async res => {
    tray([{id: "putty", label: "Шпаклёвка", icon: ICON.putty, on: true}], "Шпаклёвка + отвердитель");
    el.tool.innerHTML = ""; R.down = R.up = R.tick = null; el.guides.innerHTML = "";
    sub("Зажми тюбик и следи за шкалой — зелёная зона 2–3%");
    await mixBoard();
    bare = new Uint8Array(N);
    for (let i = 0; i < N; i++) bare[i] = T0[i * 4 + DEPTH] >= 235 ? 1 : 0;
    const dBare = distField(i => bare[i]);
    setZone(i => dBare[i] <= 3 * SS, i => T0[i * 4 + PUTTY] >= fillLevel(i) + 10);
    guideCircle(6);
    tray([{id: "spatula", label: "Шпатель", icon: ICON.spatula, on: true}], "Резиновый шпатель");
    sub("Веди шпателем широкими движениями, внахлёст", "pt-ok");
    spatulaTool(fillLevel);
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { const o = i * 4; setPutty(i, fillLevel(i) + 24 + 8 * vnoise(i % SW * .05, (i / SW | 0) * .2)); } };
    await waitZone(p => sub(`Закрыто шпаклёвкой: ${pc(p)}%`));
    el.tool.innerHTML = ""; R.down = R.up = R.tick = null;
    sub("Шпаклёвка сохнет…"); R.wetDecay = 600;
    await sleep(450);
    res();
  }));
  // 5. шлифовка шпаклёвки с проявкой
  add("Отшлифуй шпаклёвку в ноль", "Нанеси проявку — чёрная пыль покажет ямки. Шлифуй, пока чёрное не уйдёт", () => new Promise(async res => {
    const target = new Uint8Array(N);
    for (let i = 0; i < N; i++) target[i] = T0[i * 4 + PUTTY] > 0 || (bare && bare[i]) ? 1 : 0;
    const dT = distField(i => target[i]);
    const gz = i => dT[i] <= 4 * SS;
    tray([{id: "guide", label: "Проявка", icon: ICON.guide, on: true}], "Проявочное покрытие");
    setZone(gz, i => T0[i * 4 + GUIDE] > 150);
    guideCircle(6);
    sub("Натри проявку по всей шпаклёвке", "pt-ok");
    wipeTool("guide", 30, (i, w) => { if (w > .15) T0[i * 4 + GUIDE] = Math.max(T0[i * 4 + GUIDE], 255); });
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) T0[i * 4 + GUIDE] = 255; };
    await waitZone(p => sub(`Проявка: ${pc(p)}%`));
    el.tool.innerHTML = "";
    const inPutty = i => target[i];
    setZone(gz, i => { const o = i * 4; if (T0[o + GUIDE] > 20) return false; if (!inPutty(i)) return true; const p = T0[o + PUTTY], f = fillLevel(i); return p <= f + 6 && (p >= f - 7 || p === 0 && f < 8); });
    R.showMiss = true;
    let lowWarn = 0;
    sandStep({want: 180, tip: "P180 — выравнивает шпаклёвку. P80 оставит глубокие риски", use: "Шлифуй, пока не уйдёт вся чёрная пыль", demo: "sweep", wrong: sandHintWrong(180, "putty"), radius: 32,
      extraTray: [{id: "spatula", label: "Шпатель", icon: ICON.spatula, sub: "ямки"}],
      onExtra: () => { spatulaTool(fillLevel); sub("Добей шпаклёвку в ямки, потом снова шлифуй", ""); } });
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { const o = i * 4; T0[o + GUIDE] = 0; if (inPutty(i)) setPutty(i, DF[i] + pit(i)); T3[o + RISK] = Math.min(T3[o + RISK], 150); } };
    await waitZone(p => {
      if (++lowWarn % 40 === 0) {
        let low = 0; for (let i = 0; i < N; i += 3) if (zone[i] && inPutty(i)) { const pp = T0[i * 4 + PUTTY], ff = fillLevel(i); if ((pp > 0 && pp < ff - 7) || (pp === 0 && ff >= 8)) low++; }
        if (low > 60) sub("Чёрное в ямках не уходит — добей шпаклёвку шпателем", "pt-err");
        else sub(`Выровнено: ${pc(p)}% · чёрная проявка = ещё не ровно`);
      }
    }, POLISH_AT);
    R.showMiss = false; el.miss.innerHTML = "";
    // риски от P80 проступят
    let hi = 0, all = 0; for (let i = 0; i < N; i += 2) if (zone[i] && !(R.onlyMiss && okA[i])) { all++; if (T3[i * 4 + RISK] > 200) hi++; }
    if (all && hi / all > .12) penal("risks", 6, "Риски от P80 не перебиты — проступят под краской");
    res();
  }));
  // 6. маскировка
  add("Обклей всё вокруг", panelScope ? "Заклей зазор и соседнюю дверь — проведи пальцем по пунктиру" : "Проведи пальцем по каждой стороне — скотч и бумага спасут от краски", () => new Promise(async res => {
    let x0 = LW, y0 = LH, x1 = 0, y1 = 0;
    for (let y = 0; y < SH; y += 2) for (let x = 0; x < SW; x += 2) { const i = y * SW + x, o = i * 4; if (T0[o + DEPTH] > 8 || T0[o + PUTTY] > 0) { const lx = x / SS, ly = y / SS; if (lx < x0) x0 = lx; if (lx > x1) x1 = lx; if (ly < y0) y0 = ly; if (ly > y1) y1 = ly; } }
    const m = 22;
    if (panelScope) { win = [0, 0, gapX - 2, LH]; }
    else win = [Math.max(10, x0 - m), Math.max(10, y0 - m), Math.min(gapX - 8, x1 + m), Math.min(LH - 10, y1 + m)];
    R.win = [win[0] / LW, win[1] / LH, win[2] / LW, win[3] / LH];
    el.guides.innerHTML = ""; setZone(() => false, () => true);
    await maskStep(win, panelScope ? [["gap", gapX - 2, 6, gapX - 2, LH - 6]] : null);
    res();
  }));
  // 7. обезжиривание
  add("Обезжирь", "Антисиликон на салфетку — протри всю зону внутри скотча", () => new Promise(async res => {
    flag.fill(0);
    const [x0, y0, x1, y1] = win;
    setZone(i => { const x = (i % SW) / SS, y = (i / SW | 0) / SS; return x > x0 + 2 && x < x1 - 2 && y > y0 + 2 && y < y1 - 2; }, i => flag[i] === 1);
    guideRect(x0, y0, x1, y1);
    tray([{id: "cloth", label: "Антисиликон", icon: ICON.cloth, on: true}], "Обезжириватель");
    R.wetDecay = 160; R.paste = false;
    wipeTool("cloth", panelScope ? 48 : 40, (i, w) => { if (w > .1) { flag[i] = 1; T2[i * 4 + WET] = Math.max(T2[i * 4 + WET], 230); const p = T0[i * 4 + PUTTY]; if (!(p > 0 && p + 7 < fillLevel(i))) T0[i * 4 + GUIDE] = 0; } });
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { flag[i] = 1; T0[i * 4 + GUIDE] = 0; } };
    await waitZone(p => sub(`Протёрто: ${pc(p)}%`));
    res();
  }));
  // 8. грунт
  add("Нанеси грунт", "Два слоя на шпаклёвку и голый металл. Веди ровно, внахлёст — задержишься, будет подтёк", () => new Promise(async res => {
    flag.fill(0);
    primerZ = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const o = i * 4; primerZ[i] = (T0[o + PUTTY] > 0 || T0[o + DEPTH] >= 22) && !T2[o + MASK] ? 1 : 0; }
    setZone(i => primerZ[i], i => T1[i * 4 + PRIMER] >= 150);
    guideCircle(8); R.showMiss = true; R.wetDecay = 60;
    sprayStep({layer: "primer", radius: panelScope ? 44 : 38, rate: 520});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { T1[i * 4 + PRIMER] = 160; T2[i * 4 + WET] = 120; } };
    await waitZone(p => sub(`Грунт: ${pc(p)}% · ${p < .5 ? "первый слой" : "второй слой — шпаклёвка должна скрыться"}`));
    R.showMiss = false; el.miss.innerHTML = ""; el.tool.innerHTML = "";
    sub("Грунт сохнет…"); R.wetDecay = 900; await sleep(380);
    res();
  }));
  // 9. шлифовка грунта
  add(panelScope ? "Отшлифуй грунт и заматуй дверь" : "Отшлифуй грунт", panelScope ? "Круг P500 по грунту и по всей двери — по глянцу краска не держится" : "Круг P500 — грунт станет гладким и матовым. Не протри до шпаклёвки", () => new Promise(async res => {
    if (panelScope) setZone(i => inPanel(i) && !T2[i * 4 + MASK], i => { const o = i * 4; return primerZ[i] || T1[o + PRIMER] > 20 ? (T1[o + PSM] >= 190 && T3[o + DRIP] <= 20) : T0[o + DEPTH] >= 8; });
    else setZone(i => primerZ[i], i => T1[i * 4 + PSM] >= 190 && T3[i * 4 + DRIP] <= 20);
    if (panelScope) guideRect(...win); else guideCircle(8);
    R.showMiss = true;
    let through = 0; keep.fill(0);
    sandStep({want: 500, tip: "P500 — мелкий круг: делает грунт гладким и не протирает его", use: panelScope ? "Пройди по грунту и по всей двери" : "Пройди по всему серому грунту", demo: "sweep", wrong: sandHintWrong(500, "primer"), radius: panelScope ? 40 : 34, outside: i => !keep[i] && primerZ[i] && T1[i * 4 + PRIMER] < 25 && (T0[i * 4 + PUTTY] > 0 || T0[i * 4 + DEPTH] > 240), onOutside: i => { keep[i] = 1; through++; }});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { if (T1[i * 4 + PRIMER]) T1[i * 4 + PSM] = 220; else T0[i * 4 + DEPTH] = Math.max(T0[i * 4 + DEPTH], 12); T3[i * 4 + RISK] = 50; T3[i * 4 + DRIP] = 0; } };
    await waitZone(p => sub(R.dripsMade ? `Гладко: ${pc(p)}% · подтёки срежь заодно` : `Гладко: ${pc(p)}%`), POLISH_AT);
    R.showMiss = false; el.miss.innerHTML = "";
    if (through > 1500) penal("through", 4, "Протёр грунт до шпаклёвки — пятно проступит");
    res();
  }));
  // 10. цвет
  add("Подбери цвет", "Код краски — на табличке. Сравни выкрасы с машиной", async () => { el.tool.innerHTML = ""; R.down = R.up = R.tick = null; el.guides.innerHTML = ""; await colorPick(); });
  // 11. база
  add("Покрась базой", "Два прохода, чтобы грунт не просвечивал", () => new Promise(async res => {
    flag.fill(0); R.wetDecay = 90;
    setZone(i => { const o = i * 4; return !T2[o + MASK] && (panelScope ? inPanel(i) : (primerZ[i] || T1[o + PRIMER] > 20 || T0[o + DEPTH] >= 90)); }, i => T1[i * 4 + BASE] >= 160);
    if (panelScope) guideRect(...win); else guideCircle(8);
    R.showMiss = true;
    sprayStep({layer: "base", radius: panelScope ? 50 : 40, rate: 470});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) T1[i * 4 + BASE] = 190; };
    await waitZone(p => sub(`Цвет: ${pc(p)}% · ${p < .5 ? "первый проход" : "второй проход"}`));
    R.showMiss = false; el.miss.innerHTML = "";
    res();
  }));
  // 12. лак
  add("Покрой лаком", "Лак — шире базы, на переход. Ровно и без остановок", () => new Promise(async res => {
    flag.fill(0); R.wetDecay = 0;
    const src = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const o = i * 4; src[i] = !T2[o + MASK] && (T1[o + BASE] > 30 || T0[o + DEPTH] > 12 || T1[o + PRIMER] > 20) ? 1 : 0; }
    const dS = distField(i => src[i]);
    clearZ = new Uint8Array(N);
    for (let i = 0; i < N; i++) clearZ[i] = !T2[i * 4 + MASK] && (panelScope ? inPanel(i) : dS[i] <= 8 * SS) ? 1 : 0;
    setZone(i => clearZ[i], i => T1[i * 4 + CLEAR] >= 150);
    if (panelScope) guideRect(...win); else guideCircle(4);
    R.showMiss = true;
    sprayStep({layer: "clear", radius: panelScope ? 50 : 42, rate: 470});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { T1[i * 4 + CLEAR] = 190; T2[i * 4 + GLOSS] = 0; T2[i * 4 + WET] = 255; } };
    await waitZone(p => sub(`Лак: ${pc(p)}%`));
    R.showMiss = false; el.miss.innerHTML = "";
    res();
  }));
  // 13. сушка
  add("Высуши ИК-лампой", "Держи лампу над лаком и води медленно", () => new Promise(async res => {
    flag.fill(0);
    setZone(i => clearZ[i], i => flag[i] >= 250);
    if (panelScope) guideRect(...win); else guideCircle(10);
    lampStep(panelScope ? 92 : 74);
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { flag[i] = 255; T2[i * 4 + WET] = 0; } };
    await waitZone(p => sub(`Высохло: ${pc(p)}%`));
    R.heat = 0; el.tool.innerHTML = ""; R.down = R.up = R.tick = null;
    for (let i = 0; i < N; i++) T2[i * 4 + WET] = 0;
    sub("Снимаю скотч и бумагу…"); await unmask();
    if (panelScope) { for (let i = 0; i < N; i++) if (T1[i * 4 + CLEAR] > 10) T2[i * 4 + GLOSS] = 232; markAll(); }
    res();
  }));
  // 14. полировка
  add("Отполируй", "Шагрень и сорность — абразивной пастой, потом финишной до зеркала", () => new Promise(async res => {
    const src = new Uint8Array(N); for (let i = 0; i < N; i++) src[i] = T1[i * 4 + CLEAR] > 0 ? 1 : 0;
    const dS = distField(i => src[i]);
    if (panelScope) {
      const dD = distField(i => T3[i * 4 + DRIP] > 12);
      setZone(i => dD[i] <= 5 * SS, i => T3[i * 4 + DRIP] <= 12 && T2[i * 4 + GLOSS] >= 228);
      if (!zoneN) { sub("Лак лёг ровно — полировать нечего", "pt-ok"); await sleep(1200); res(); return; }
    } else setZone(i => dS[i] <= 6 * SS && inPanel(i), i => { const o = i * 4; return T1[o + CLEAR] < 10 ? T3[o + RISK] < 70 : (T2[o + GLOSS] >= 228 && T3[o + DRIP] <= 12); });
    if (panelScope) guideRect(...win); else guideCircle(4);
    R.showMiss = true;
    polishStep({radius: panelScope ? 42 : 34});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { const o = i * 4; T2[o + GLOSS] = 255; T3[o + DRIP] = 0; T3[o + RISK] = Math.min(T3[o + RISK], 30); T2[o + WET] = 0; } };
    await waitZone(p => sub(`Блеск: ${pc(p)}%`), POLISH_AT);
    R.showMiss = false; el.miss.innerHTML = "";
    let dr = 0; for (let i = 0; i < N; i += 3) if (T3[i * 4 + DRIP] > 30) dr++;
    if (dr > 20) penal("drip", 6, "Остался подтёк лака");
    else if (R.dripsMade) praise("Подтёки срезал и заполировал");
    R.wetDecay = 900; await sleep(300); R.paste = false;
    res();
  }));
  return steps;
}

// Полировка: царапины по лаку или мутный лак
async function flowPolish() {
  const steps = [];
  const z0 = new Uint8Array(N);
  for (let i = 0; i < N; i++) z0[i] = T3[i * 4 + RISK] > 25 || T2[i * 4 + GLOSS] < 230 ? 1 : 0;
  const dz = distField(i => z0[i]);
  steps.push({t: "Сними царапины абразивной пастой", s: "Жёсткий оранжевый круг. Царапины только в лаке — краска не нужна", fn: () => new Promise(async res => {
    setZone(i => dz[i] <= 3 * SS, i => T3[i * 4 + RISK] <= 25 && T0[i * 4 + DEPTH] <= 6);
    R.showMiss = true;
    polishStep({radius: 40, want: "abr", only: true});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { T3[i * 4 + RISK] = 0; T2[i * 4 + GLOSS] = 190; T0[i * 4 + DEPTH] = 0; } };
    await waitZone(p => sub(`Царапин убрано: ${pc(p)}%`), POLISH_AT);
    res();
  })});
  steps.push({t: "Финишная полировка", s: "Мягкий чёрный круг и финишная паста — до зеркального блеска", fn: () => new Promise(async res => {
    setZone(i => dz[i] <= 3 * SS || T2[i * 4 + GLOSS] < 240, i => T2[i * 4 + GLOSS] >= 236 && T3[i * 4 + RISK] <= 25);
    polishStep({radius: 40, want: "fin", only: true});
    R.autoDone = () => { for (let i = 0; i < N; i++) if (zone[i] && !(R.onlyMiss && okA[i])) { T2[i * 4 + GLOSS] = 255; T2[i * 4 + WET] = 0; } };
    await waitZone(p => sub(`Блеск: ${pc(p)}%`), POLISH_AT);
    R.showMiss = false; el.miss.innerHTML = ""; R.paste = false; R.wetDecay = 300;
    res();
  })});
  return steps;
}

// Новая деталь пришла в грунте — матуем, красим, сушим
async function flowNewPart() {
  const steps = [];
  const all = () => true;
  steps.push({t: "Заматуй грунт", s: "Новая деталь пришла в транспортном грунте. Круг P500 по всей детали", fn: () => new Promise(async res => {
    setZone(all, i => T1[i * 4 + PSM] >= 190); R.showMiss = true;
    sandStep({want: 500, tip: "P500 — заматуй весь транспортный грунт, чтобы краска схватилась", use: "Пройди по всей детали", demo: "sweep", wrong: sandHintWrong(500, "primer"), radius: 46, rate: 1.4});
    R.autoDone = () => { for (let i = 0; i < N; i++) { T1[i * 4 + PSM] = 220; T3[i * 4 + RISK] = 50; } };
    await waitZone(p => sub(`Заматовано: ${pc(p)}%`), POLISH_AT);
    R.showMiss = false; el.miss.innerHTML = ""; res();
  })});
  steps.push({t: "Обезжирь", s: "Антисиликон на салфетку — протри всю деталь", fn: () => new Promise(async res => {
    flag.fill(0); setZone(all, i => flag[i] === 1); R.wetDecay = 160;
    tray([{id: "cloth", label: "Антисиликон", icon: ICON.cloth, on: true}], "Обезжириватель");
    wipeTool("cloth", 52, (i, w) => { if (w > .1) { flag[i] = 1; T2[i * 4 + WET] = Math.max(T2[i * 4 + WET], 230); } });
    R.autoDone = () => flag.fill(1);
    await waitZone(p => sub(`Протёрто: ${pc(p)}%`)); res();
  })});
  steps.push({t: "Подбери цвет", s: "Код краски — на табличке. Сравни выкрасы", fn: async () => { el.tool.innerHTML = ""; R.down = R.up = R.tick = null; await colorPick(); }});
  steps.push({t: "Покрась базой", s: "Всю деталь, в два прохода", fn: () => new Promise(async res => {
    flag.fill(0); R.wetDecay = 90; setZone(all, i => T1[i * 4 + BASE] >= 160); R.showMiss = true;
    sprayStep({layer: "base", radius: 56, rate: 520});
    R.autoDone = () => { for (let i = 0; i < N; i++) T1[i * 4 + BASE] = 190; };
    await waitZone(p => sub(`Цвет: ${pc(p)}%`)); R.showMiss = false; el.miss.innerHTML = ""; res();
  })});
  steps.push({t: "Покрой лаком", s: "Ровно и без остановок", fn: () => new Promise(async res => {
    flag.fill(0); R.wetDecay = 0; setZone(all, i => T1[i * 4 + CLEAR] >= 150); R.showMiss = true;
    sprayStep({layer: "clear", radius: 56, rate: 520});
    R.autoDone = () => { for (let i = 0; i < N; i++) { T1[i * 4 + CLEAR] = 190; T2[i * 4 + GLOSS] = 0; T2[i * 4 + WET] = 255; } };
    await waitZone(p => sub(`Лак: ${pc(p)}%`)); R.showMiss = false; el.miss.innerHTML = ""; res();
  })});
  steps.push({t: "Высуши ИК-лампой", s: "Води лампой по всей детали", fn: () => new Promise(async res => {
    flag.fill(0); setZone(all, i => flag[i] >= 250);
    lampStep(100);
    R.autoDone = () => { flag.fill(255); for (let i = 0; i < N; i++) T2[i * 4 + WET] = 0; };
    await waitZone(p => sub(`Высохло: ${pc(p)}%`));
    R.heat = 0; el.tool.innerHTML = ""; R.down = R.up = R.tick = null;
    for (let i = 0; i < N; i++) { T2[i * 4 + GLOSS] = 230; T2[i * 4 + WET] = 0; }
    markAll(); res();
  })});
  return steps;
}

const FLOWS = {
  rust: {kind: "ЛОКАЛЬНАЯ ПОДКРАСКА", geo: {kind: 0, crease: .2, gap: .935}, init: () => initRust(132, 236, 1.3), build: () => flowRepair("rust")},
  rust_panel: {kind: "ПОКРАСКА ДЕТАЛИ", geo: {kind: 0, crease: .2, gap: .935}, scope: "panel", init: () => initRust(132, 236, 1.3), build: () => flowRepair("rust")},
  chip: {kind: "ЛОКАЛЬНАЯ ПОДКРАСКА", geo: {kind: 1, crease: 0, gap: 0}, init: () => initChip(150, 200), build: () => flowRepair("rust")},
  scratch: {kind: "ЛОКАЛЬНАЯ ПОДКРАСКА", geo: {kind: 1, crease: 0, gap: 0}, init: () => initDeepScratch(150, 200), build: () => flowRepair("rust")},
  dent: {kind: "ВОССТАНОВЛЕНИЕ", geo: {kind: 0, crease: .16, gap: .935}, init: () => initDent(128, 228, 58), build: () => flowRepair("dent")},
  polish: {kind: "ПОЛИРОВКА", geo: {kind: 1, crease: 0, gap: 0}, init: () => initScratches(3), build: flowPolish},
  haze: {kind: "ПОЛИРОВКА", geo: {kind: 1, crease: 0, gap: 0}, init: initHaze, build: flowPolish},
  newpart: {kind: "ПОКРАСКА НОВОЙ ДЕТАЛИ", geo: {kind: 2, crease: .22, gap: 0}, init: initPrimed, build: flowNewPart}
};

function finish(res) {
  if (!R) return;
  const r = R; R = null; cancelAnimationFrame(raf); stopToolSound();
  parts.length = 0; drips.length = 0;
  root.classList.add("pt-hidden"); document.body.classList.remove("pt-open");
  el.ui.innerHTML = ""; el.tool.innerHTML = ""; el.guides.innerHTML = ""; el.miss.innerHTML = ""; el.sides.innerHTML = "";
  r.resolve(res);
}

async function run(flowId, opts = {}) {
  ui();
  const F = FLOWS[flowId]; if (!F) throw new Error("нет сценария " + flowId);
  root.classList.remove("pt-hidden"); document.body.classList.add("pt-open");
  el.done.classList.add("pt-hidden"); el.dlg.classList.add("pt-hidden");
  el.title.textContent = opts.title || "Деталь"; el.kind.textContent = F.kind;
  el.skip.style.display = opts.skip ? "" : "none";
  sndIcon(AU.on);
  Q = {score: 100, notes: [], k: {}};
  return new Promise(async resolve => {
    const car = opts.color || [.09, .15, .34];
    R = {flow: F, flowId, resolve, scale: 1, dpr: 1, need: true, win: [-1, -1, 2, 2], heat: 0, lamp: {x: 0, y: 0}, paste: false, wetDecay: 120,
      carColor: car, newColor: car, newHex: "#" + car.map(v => Math.round(v * 255).toString(16).padStart(2, "0")).join(""), newRGB: car.map(v => Math.round(v * 255)), carRGB: car.map(v => Math.round(v * 255)),
      code: opts.code || "303", colorName: opts.colorName || "Тёмно-синий", stepT: performance.now()};
    fit();
    F.init();
    try { if (!GFX) GFX = createGL(el.gl); R.gfx = GFX; } catch (e) { console.error(e); }
    if (!R.gfx) { toast("Не удалось запустить 3D-графику", true); return; }
    const U = R.gfx.U, gl = R.gfx.gl;
    gl.uniform3f(U.uCar, ...car); gl.uniform1f(U.uGeo, F.geo.kind); gl.uniform1f(U.uCrease, F.geo.crease); gl.uniform1f(U.uGap, F.geo.gap); gl.uniform1f(U.uMetal, 0);
    markAll();
    startLoop();
    const steps = await F.build();
    const t0 = performance.now();
    for (let k = 0; k < steps.length; k++) {
      if (!R) return;
      const s = steps[k];
      progBar(steps.length, k); hint(k + 1, s.t, s.s); el.pct.textContent = "";
      R.stepT = performance.now(); R.pick = R.down = R.up = R.tick = R.check = R.autoDone = null; R.skip = null;
      el.tool.innerHTML = ""; el.sides.innerHTML = ""; el.miss.innerHTML = "";
      tray([], "");
      R.watch = null; R.want = null; R.finHinted = R.finEasy = false; stopDemo();
      R.hints = !seenSteps().has(s.t);
      const run = s.fn();
      // проверка прогресса
      let missN = 0;
      const chk = setInterval(() => { if (!R) { clearInterval(chk); return; } R.check && R.check(); R.watch && R.watch(); if (++missN % 4 === 0) { try { updateMiss(performance.now()); } catch (e) {} } }, 140);
      await run;
      clearInterval(chk);
      stopToolSound(); stopDemo();
      if (!R) return;
      markSeen(s.t);
      progBar(steps.length, k + 1);
      el.pct.textContent = "✓"; AU.shot("ok"); hap("ok");
      el.tool.innerHTML = ""; el.guides.innerHTML = "";
      await sleep(420);
    }
    if (!R) return;
    const secs = Math.round((performance.now() - t0) / 1000);
    showDone(Math.max(40, Math.round(Q.score)), secs, opts);
  });
}

function showDone(q, secs, opts) {
  AU.shot("done"); hap("ok");
  tray([], "");
  const stars = q >= 95 ? 5 : q >= 85 ? 4 : q >= 70 ? 3 : q >= 55 ? 2 : 1;
  const notes = Q.notes.slice(0, 5).map(n => `<li class="${n.bad ? "bad" : "good"}">${n.bad ? "−" : "+"} ${n.text}</li>`).join("");
  const r = opts.result ? opts.result(q) : null;
  el.done.innerHTML = `<div class="pt-card pt-final">
    <svg class="pt-chk" viewBox="0 0 80 80"><circle cx="40" cy="40" r="36"/><path d="M24 41 L35 52 L57 29"/></svg>
    <b>${opts.doneTitle || "Готово!"}</b>
    <div class="pt-stars">${"★".repeat(stars)}<i>${"★".repeat(5 - stars)}</i></div>
    <p>Качество работы <b>${q}%</b> · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}</p>
    ${r ? `<div class="pt-stats">${r.stats.map(s => `<div><i>${s[0]}</i><small>${s[1]}</small></div>`).join("")}</div>` : ""}
    ${notes ? `<ul class="pt-notes">${notes}</ul>` : ""}
    ${r && r.used ? `<p class="pt-used">Ушло: ${r.used}</p>` : ""}
    <button class="pt-go pt-wide" id="pt-back">В мастерскую</button></div>`;
  el.done.classList.remove("pt-hidden");
  $("#pt-back", el.done).onclick = () => finish({ok: true, quality: q, notes: Q.notes, color: R && R.newColor});
}

return {run, FLOWS, debug: {bounds: () => zoneBounds(), progress, get R() { return R; }, OFF, LW, LH, car: () => R && R.carColor, T, zone, okA, flag, get zoneN() { return zoneN; }, get okN() { return okN; }, recount() { let a = 0, b = 0; for (let i = 0; i < N; i++) if (zone[i]) { if (cond(i)) a++; b += okA[i]; } return [a, b, zoneN, okN, String(cond)]; }}};
})();
