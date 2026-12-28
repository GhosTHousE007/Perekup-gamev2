// --------------------------------------------------
// ВСТРЕЧА И ОСМОТР В 3D. После поездки — улица, две E34 у тротуара: ты (или покупатель)
// подъезжаешь, выходишь, жмёте друг другу руки → карточка «Начать осмотр». Потом осмотр:
// капот с фонариком, подвеска, толщиномер по кузову, сканер в салоне, запуск мотора —
// а внизу в такт идёт плашка проверки. В конце — снимок кадра для итогов осмотра.
// Механика не меняется: сцена только показывает те же данные, что приходят с сервера.
// --------------------------------------------------
window.Meet3D = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hash = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
  const pick = (arr, seed) => arr[seed % arr.length];
  const AVA = ["#5b8def", "#3ccf7a", "#e0703d", "#a66cf0", "#e04b6b", "#2bb6b0"];
  const SHIRTS = ["#4f7fe0", "#36b56d", "#8e5fe0", "#d6455f", "#2aa6a0", "#d9d3c4", "#3a4252", "#6d8fb0"];   // без оранжевого: он у игрока
  const BUYER_COLORS = ["#2f5fb3", "#e8eef7", "#1f2329", "#8a96a8", "#2e7d4f", "#c43a31"];
  const buzz = t => { try { window.haptic && haptic(t); } catch (e) {} };

  // ---------------- загрузка ----------------
  let threeP = null, readyP = null;
  function loadThree() {
    if (window.THREE) return Promise.resolve();
    if (!threeP) threeP = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = Assets.url("vendor/three.min.js"); s.onload = res; s.onerror = () => { threeP = null; rej(new Error("3D не загрузился")); };
      document.head.appendChild(s);
    });
    return threeP;
  }
  function preload() {
    if (!readyP) readyP = Promise.all([loadThree(), CarModel.load()]).catch(e => { readyP = null; throw e; });
    if (window.People) People.load().catch(() => {});      // люди подгружаются заодно, пока едем
    return readyP;
  }
  let glOk = null;
  function supported() {
    if (glOk !== null) return glOk;
    try {
      const c = document.createElement("canvas"), gl = window.WebGLRenderingContext && (c.getContext("webgl") || c.getContext("experimental-webgl"));
      glOk = !!(gl && window.CarModel);
      try { gl && gl.getExtension("WEBGL_lose_context")?.loseContext(); } catch (e) {}
    } catch (e) { glOk = false; }
    return glOk;
  }

  // ---------------- звук ----------------
  const SND = (() => {
    let ctx = null;
    const bufs = {}, NAMES = ["door_open", "door_close", "hood_open", "hood_close", "connector", "success"];
    const on = () => { try { return localStorage.getItem("rp-sound") !== "0"; } catch (e) { return true; } };
    const ac = () => { try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== "running") ctx.resume()?.catch(() => {}); } catch (e) { return null; } return ctx; };
    function load() {
      const c = ac(); if (!c) return;
      NAMES.forEach(n => {
        if (bufs[n] !== undefined) return; bufs[n] = null;
        fetch(Assets.url(`sfx/${n}.mp3`)).then(r => r.arrayBuffer()).then(b => new Promise((res, rej) => c.decodeAudioData(b, res, rej))).then(b => { bufs[n] = b; }).catch(() => {});
      });
    }
    function play(n, vol = .8, rate = 1) {
      const c = ac(); if (!on() || !c || !bufs[n]) return;
      const s = c.createBufferSource(), g = c.createGain(); s.buffer = bufs[n]; s.playbackRate.value = rate; g.gain.value = vol;
      s.connect(g); g.connect(c.destination); s.start();
    }
    function beep(f = 2200, d = .07, v = .045) {
      const c = ac(); if (!on() || !c) return;
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
      o.type = "sine"; o.frequency.setValueAtTime(f, t); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + d);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + d + .02);
    }
    // стартер и холостой ход: две пилы через фильтр, «лопающий» ритм — LFO по громкости
    let eng = null;
    function engine(start) {
      const c = ac(); if (!c) return;
      if (!start) {
        if (!eng) return; const e = eng; eng = null; const t = c.currentTime;
        e.out.gain.cancelScheduledValues(t); e.out.gain.setValueAtTime(Math.max(.0002, e.out.gain.value), t); e.out.gain.exponentialRampToValueAtTime(.0001, t + .45);
        e.osc.forEach(o => { try { o.stop(t + .5); } catch (x) {} });
        return;
      }
      if (eng || !on()) return;
      const t = c.currentTime;
      // стартер: три «чиха»
      for (let i = 0; i < 5; i++) {
        const n = Math.floor(c.sampleRate * .07), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
        for (let k = 0; k < n; k++) d[k] = (Math.random() * 2 - 1) * Math.sin(Math.PI * k / n);
        const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
        s.buffer = buf; f.type = "bandpass"; f.frequency.value = 900; f.Q.value = 1.2; g.gain.value = .12;
        s.connect(f); f.connect(g); g.connect(c.destination); s.start(t + i * .1);
      }
      const t0 = t + .5;
      const out = c.createGain(); out.gain.setValueAtTime(.0001, t); out.gain.setValueAtTime(.0001, t0); out.gain.exponentialRampToValueAtTime(.11, t0 + .12);
      out.gain.exponentialRampToValueAtTime(.06, t0 + 1.1);
      const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 3;
      lp.frequency.setValueAtTime(900, t0); lp.frequency.exponentialRampToValueAtTime(240, t0 + 1.1);
      const o1 = c.createOscillator(), o2 = c.createOscillator(), lfo = c.createOscillator(), lg = c.createGain(), g2 = c.createGain();
      o1.type = "sawtooth"; o1.frequency.setValueAtTime(95, t0); o1.frequency.exponentialRampToValueAtTime(41, t0 + 1.1);
      o2.type = "square"; o2.frequency.setValueAtTime(47, t0); o2.frequency.exponentialRampToValueAtTime(20.5, t0 + 1.1); g2.gain.value = .45;
      lfo.frequency.value = 10.3; lg.gain.value = .022; lfo.connect(lg); lg.connect(out.gain);
      o1.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(out); out.connect(c.destination);
      [o1, o2, lfo].forEach(o => o.start(t0));
      eng = {out, osc: [o1, o2, lfo]};
    }
    // обороты: 0 — холостые, 1 — разгон
    function rev(k) {
      const c = ac(); if (!c || !eng) return;
      const t = c.currentTime, [o1, o2] = eng.osc;
      o1.frequency.cancelScheduledValues(t); o2.frequency.cancelScheduledValues(t);
      o1.frequency.setTargetAtTime(41 + 70 * k, t, k ? .45 : .25); o2.frequency.setTargetAtTime(20.5 + 35 * k, t, k ? .45 : .25);
      eng.out.gain.setTargetAtTime(.06 + .05 * k, t, .3);
    }
    const noise = (c, dur, f, q, vol, t0, type = "bandpass") => {
      const n = Math.max(1, Math.floor(c.sampleRate * dur)), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (let k = 0; k < n; k++) d[k] = (Math.random() * 2 - 1) * Math.pow(1 - k / n, 2);
      const s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
      s.buffer = buf; fl.type = type; fl.frequency.value = f; fl.Q.value = q; g.gain.value = vol;
      s.connect(fl); fl.connect(g); g.connect(c.destination); s.start(t0);
    };
    // стартер крутит, а мотор не схватывает. mode: "slow" — аккумулятор почти сел, "click" — только щелчки реле
    function crank(sec = 1.6, mode = "ok") {
      const c = ac(); if (!on() || !c) return;
      const t = c.currentTime;
      if (mode === "click") { for (let i = 0; i < Math.max(2, Math.round(sec / .34)); i++) noise(c, .03, 2600, 4, .2, t + i * .34, "highpass"); return; }
      const step = mode === "slow" ? .3 : .13, n = Math.floor(sec / step);
      for (let i = 0; i < n; i++) noise(c, mode === "slow" ? .16 : .09, (mode === "slow" ? 420 : 700) + (i % 2) * 160, 1.4, .1 * (1 - i / n * .4), t + i * step);
      const o = c.createOscillator(), g = c.createGain();
      o.type = "sawtooth"; o.frequency.setValueAtTime(58, t); o.frequency.linearRampToValueAtTime(50, t + sec);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.035, t + .1); g.gain.setValueAtTime(.035, t + sec - .1); g.gain.exponentialRampToValueAtTime(.0001, t + sec);
      const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 400;
      o.connect(lp); lp.connect(g); g.connect(c.destination); o.start(t); o.stop(t + sec + .05);
    }
    // искра: треск и короткий «пш»
    function spark() {
      const c = ac(); if (!on() || !c) return;
      const t = c.currentTime;
      for (let i = 0; i < 6; i++) noise(c, .012 + Math.random() * .02, 3000 + Math.random() * 3000, 2, .22, t + i * .025 + Math.random() * .01, "highpass");
      noise(c, .25, 5000, .7, .06, t + .05, "highpass");
    }
    function click() {
      const c = ac(); if (!on() || !c) return;
      noise(c, .018, 1800, 3, .25, c.currentTime);
    }
    return {load, play, beep, engine, rev, crank, spark, click, unlock: ac};
  })();

  // ---------------- время суток: днём ясно, вечером — закат и фонари ----------------
  const PAL = {
    day: {
      zen: "#3f7fd4", mid: "#88b6e6", hor: "#dbe8f2", fog: "#c9d9e6", sunC: "#fff6e0", sunDir: [-.55, .62, -.55],
      key: [.35, .8, .6], keyC: "#fff3e2", keyI: 1.05, rimC: "#ffffff", rimI: .25, hemiS: "#e6eeff", hemiG: "#5b5650", hemiI: .85,
      amb: [.8, .84, .95], sun: [1.06, 1.02, .96], stars: 0, lamps: false, asphalt: "#6a6c73", walk: "#9c9a96", lightsI: .35,
      facade: ["#c9c2b6", "#b8b2a8", "#d6cfc2", "#a9b0b8", "#c4b59f"], winLit: 0, exposure: 1,
    },
    eve: {
      zen: "#0e1131", mid: "#3a2b5e", hor: "#f2956a", fog: "#8a5a6c", sunC: "#ffb070", sunDir: [-.6, .05, -.8],
      key: [.4, .72, .62], keyC: "#ffd2b0", keyI: .78, rimC: "#ff9a55", rimI: 1.1, hemiS: "#8f7bc0", hemiG: "#3a2a30", hemiI: .78,
      amb: [.62, .6, .86], sun: [1.12, .9, .76], stars: .7, lamps: true, asphalt: "#4a4a55", walk: "#77737a",
      facade: ["#4a4550", "#3c3a46", "#55505a", "#433f4c", "#5a4a4a"], winLit: .42, lightsI: 1, exposure: 1,
    },
  };
  // мастерская: тёплый свет ламп под потолком, серые стены
  PAL.garage = {
    zen: "#3a3d44", mid: "#5d6068", hor: "#8d8f94", fog: "#26282d", sunC: "#fff1d6", sunDir: [.3, .9, .2],
    key: [.25, .9, -.35], keyC: "#fff4e4", keyI: .95, rimC: "#cfe2ff", rimI: .35, hemiS: "#f4efe6", hemiG: "#4a4640", hemiI: .95,
    amb: [.72, .72, .74], sun: [1.02, 1.0, .96], stars: 0, lamps: false, asphalt: "#5b5d61", walk: "#77746f", lightsI: .6,
    facade: ["#8d8f94"], winLit: 0, exposure: 1, garage: true,
  };
  function palette(force) {
    if (force && PAL[force]) return PAL[force];
    let h = 13;
    try { if (typeof gameNowDate === "function" && typeof fmtGame === "function") h = Number(fmtGame(gameNowDate(), {hour: "numeric", hour12: false})); } catch (e) {}
    return (h >= 17 || h < 7) ? PAL.eve : PAL.day;
  }
  const v3 = (T, a) => new T.Vector3(a[0], a[1], a[2]);
  const col = (T, hex) => new T.Color(hex);
  const colV = (T, hex) => { const c = new T.Color(hex); return new T.Vector3(c.r, c.g, c.b); };

  // ---------------- машина: E34, капот, правая передняя дверь и колёса — отдельно ----------------
  const CAR_VS = `
    attribute vec4 aCI;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId; varying vec3 vLoc;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal); vLoc = position;
      vCol = aCI.rgb; vId = floor(aCI.a * 255.0 + 0.5);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const CAR_FS = `
    uniform vec3 uLight, uCam, uBody, uSunDir, uSun, uAmb, uRim, uZen, uHor, uGround, uBody2;
    uniform float uGlow, uLights, uBrake, uEngine, uGlassMode, uReverse, uWipe, uRust;
    uniform vec3 uP0, uP1, uP2, uC0, uC1, uC2;
    uniform vec4 uStripe;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId; varying vec3 vLoc;
    void main() {
      vec3 n = normalize(vNrm);
      bool inside = !gl_FrontFacing;
      if (inside) n = -n;
      float id0 = floor(vId + 0.5);
      bool vinyl = id0 > 127.5 && !inside; if (id0 > 127.5) id0 -= 128.0;      // наклейка на панели
      // в отсеке стоит наш мотор: старые заглушки в его объёме не рисуем
      if (uEngine > 0.5 && id0 == 37.0 && vLoc.x > 0.99 && vLoc.x < 2.0 && vLoc.y > 0.46 && abs(vLoc.z) < 0.47) discard;
      float id = (inside && uGlassMode < 0.5 && id0 != 40.0) ? 31.0 : id0;   // обивка салона (40) видна с обеих сторон
      float v = floor(id / 64.0 + 0.001), b = id - v * 64.0;
      bool paint = v < 0.5 && (b < 13.5 || b == 27.0 || b == 32.0 || b == 34.0 || b == 36.0);
      bool glass = b == 20.0;
      vec3 c0 = vCol * 0.3, c1 = vCol * 1.05;
      // перекраска (пролог): за линией uWipe кузов уже нового цвета uBody2; uRust — ржавое матовое «ведро»
      float wk = smoothstep(uWipe - .05, uWipe + .05, vLoc.x), rust = uRust * (1.0 - wk);
      vec3 bodyC = mix(uBody, uBody2, wk);
      if (paint) {
        c0 = bodyC * 0.34; c1 = min(bodyC * 1.08 + 0.04, vec3(1.0));
        if (b == 27.0 || b == 34.0 || b == 36.0) { c0 *= 0.78; c1 *= 0.78; }
        if (rust > 0.0) {
          vec3 q = floor(vLoc * vec3(7.0, 9.0, 7.0));
          float n = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float n2 = fract(sin(dot(floor(vLoc * 23.0), vec3(39.3, 11.7, 83.1))) * 24634.63);
          vec3 rc = mix(vec3(.30, .14, .07), vec3(.48, .25, .11), n2);
          float spot = smoothstep(.55, .75, n) * (0.55 + 0.45 * smoothstep(.62, .35, vLoc.y));
          c0 = mix(c0, rc * .35, rust * spot); c1 = mix(c1 * (1.0 - .35 * rust), rc, rust * spot);
        }
        // полоса по борту (пролог: полицейская машина)
        if (uStripe.a > 0.5 && abs(vLoc.y - .6) < .05 && abs(vLoc.z) > .7) { c0 = uStripe.rgb * .3; c1 = uStripe.rgb; }
      }
      else if (glass) { c0 = vec3(0.01, 0.012, 0.02); c1 = vec3(0.07, 0.08, 0.11); }
      else if (b == 21.0 || b == 22.0) { c0 = vCol * 0.5 + vec3(0.25, 0.22, 0.16); c1 = vCol * 0.6 + vec3(0.6, 0.56, 0.45); }
      else if (b == 25.0 || b == 35.0) { c0 = vCol * 0.45; c1 = vCol * 1.2; }
      else if (b == 31.0) { c0 = vec3(0.0); c1 = vec3(0.03); }
      else if (b == 37.0) { c0 = vec3(0.04, 0.04, 0.05) + uGlow * vec3(0.05, 0.05, 0.05); c1 = vec3(0.3, 0.29, 0.28) + uGlow * vec3(0.32, 0.31, 0.28); }
      if (vinyl) { c0 = vCol * 0.34; c1 = min(vCol * 1.08 + 0.04, vec3(1.0)); }
      vec3 V = normalize(uCam - vPos);
      float dif = max(dot(n, uLight), 0.0);
      vec3 col = mix(c0, c1, clamp(0.16 + 0.84 * dif, 0.0, 1.0)) * mix(uAmb, uSun, dif);
      float nv = clamp(dot(n, V), 0.0, 1.0), fr = pow(1.0 - nv, 4.0);
      if (paint || glass || b == 30.0) {
        vec3 R = reflect(-V, n);
        vec3 env = R.y > 0.0 ? mix(uHor, uZen, pow(clamp(R.y, 0.0, 1.0), 0.55)) : mix(uHor * 0.55, uGround, clamp(-R.y * 5.0, 0.0, 1.0));
        float k = glass ? 0.3 + fr * 0.6 : b == 30.0 ? 0.25 : 0.1 + fr * 0.55;
        if (paint) k *= 1.0 - .85 * rust;
        col = mix(col, env, k);
        col += pow(max(dot(R, uLight), 0.0), 60.0) * uSun * (glass ? 0.9 : 0.7) * (paint ? 1.0 - .9 * rust : 1.0);
        col += pow(max(dot(R, uSunDir), 0.0), 24.0) * uRim * 0.45;
      }
      col += fr * max(dot(n, uSunDir) + 0.25, 0.0) * uRim * 0.35;
      // точечные огни сцены: фонарь над машиной, мигалки
      vec3 dl = vec3(0.0), sl = vec3(0.0);
      for (int i = 0; i < 3; i++) {
        vec3 P = i == 0 ? uP0 : i == 1 ? uP1 : uP2;
        vec3 C = i == 0 ? uC0 : i == 1 ? uC1 : uC2;
        vec3 d = P - vPos; float l2 = dot(d, d), att = 1.0 / (1.0 + l2 * .2);
        vec3 L = d * inversesqrt(l2 + 1e-4);
        dl += C * max(dot(n, L), 0.0) * att;
        sl += C * pow(max(dot(n, normalize(L + V)), 0.0), 48.0) * att;
      }
      col += c1 * dl + sl * ((paint || glass) ? 1.3 : .25);
      if (paint && uWipe < 50.0) col += vec3(1.0, .62, .25) * (1.0 - smoothstep(0.0, .07, abs(vLoc.x - uWipe))) * 1.3;
      if (b == 21.0) col = mix(col, vec3(1.9, 1.8, 1.55), uLights);
      if (b == 25.0) col = mix(col, vec3(1.6, 0.12, 0.08), max(uLights * 0.75, uBrake));
      if (b == 25.0 && uReverse > 0.5 && abs(vLoc.z) < 0.62) col = mix(col, vec3(1.8, 1.8, 1.7), 0.7);
      float a = 1.0;
      if (uGlassMode > 0.5) a = clamp(0.42 + fr * 0.55, 0.0, 0.95);
      gl_FragColor = vec4(col, a);
    }`;
  // Геометрия машины по модели: E34 (детали по номерам) или своя модель машины (детали на петлях, CarModel v3).
  const GEOS = new Map();
  let GEO = null;
  function carGeometry(T, d) {
    d = d || CarModel.data;
    if (GEOS.has(d)) return (GEO = GEOS.get(d));
    const full = CarModel.geometryOf(T, d);
    const sub = keep => {
      const g0 = CarModel.geometryOf(T, d, keep), g = new T.BufferGeometry();
      ["position", "normal", "aCI"].forEach(k => g.setAttribute(k, full.getAttribute(k)));
      g.setIndex(g0.index); g.boundingSphere = g0.boundingSphere; g.boundingBox = g0.boundingBox;
      return g;
    };
    const Pp = d.pos, Ii = d.idx, M = d.meta || {};
    const center = t => { const a = Ii[t * 3] * 3, b = Ii[t * 3 + 1] * 3, c = Ii[t * 3 + 2] * 3; return [(Pp[a] + Pp[b] + Pp[c]) / 3, (Pp[a + 1] + Pp[b + 1] + Pp[c + 1]) / 3, (Pp[a + 2] + Pp[b + 2] + Pp[c + 2]) / 3]; };
    const W = M.wheels || [[1.536, .307, -.721, .309], [1.536, .306, .733, .309], [-1.254, .307, -.706, .309], [-1.254, .307, .718, .309]];
    const own = Array.isArray(M.hinges) && d.tg;
    let isHood, isDoorR, isDoorL;
    if (own) {
      const gi = k => M.hinges.findIndex(h => h.k === k && !h.empty) + 1;
      const gh = gi("hood"), gr = gi("door_fr"), gl = gi("door_fl");
      isHood = (id, t) => gh > 0 && d.tg[t] === gh;
      isDoorR = (id, t) => gr > 0 && d.tg[t] === gr;
      isDoorL = (id, t) => gl > 0 && d.tg[t] === gl;
    } else {
      isHood = id => id === 1 || id === 65;
      const doorSide = t => { const c = center(t); return c[0] > -.27 && c[0] < .89 ? (c[2] > .5 ? 1 : c[2] < -.5 ? -1 : 0) : 0; };
      isDoorR = (id, t) => id === 9 || id === 73 || (id === 20 && doorSide(t) === 1);
      isDoorL = (id, t) => id === 8 || id === 72 || (id === 20 && doorSide(t) === -1);
    }
    const isDoor = (id, t) => isDoorR(id, t) || isDoorL(id, t);
    const wheelOf = (id, t) => {
      if (id !== 29 && id !== 30) return -1;
      const c = center(t); let best = -1, bd = 1e9;
      W.forEach((w, i) => { const dd = (c[0] - w[0]) ** 2 + (c[1] - w[1]) ** 2 + (c[2] - w[2]) ** 2; if (dd < bd) { bd = dd; best = i; } });
      if (own) { const w = W[best]; return Math.hypot(c[0] - w[0], c[1] - w[1]) < w[3] * 1.12 && Math.abs(c[2] - w[2]) < Math.max(.17, w[3] * .45) ? best : -1; }
      return bd < .36 ? best : -1;
    };
    // свой руль модели прячем: на его месте — анимированный (за него берутся руками и крутят)
    const st = own && M.steer, sn = st ? [Math.cos(st[3]), -Math.sin(st[3]), 0] : null;
    const inSteer = st ? t => { const c = center(t), dx = c[0] - st[0], dy = c[1] - st[1], dz = c[2] - st[2];
      return Math.hypot(dx, dy, dz) < st[4] + .05 && Math.abs(dx * sn[0] + dy * sn[1]) < .07; } : () => false;
    // номер колеса для каждого треугольника считаем один раз
    const cache = new Map();
    const wid = (id, t) => { if (id !== 29 && id !== 30) return -1; if (!cache.has(t)) cache.set(t, wheelOf(id, t)); return cache.get(t); };
    GEO = {
      body: sub((id, t) => id !== 20 && !isHood(id, t) && !isDoor(id, t) && wid(id, t) < 0 && !inSteer(t)),
      glass: sub((id, t) => id === 20 && !isDoor(id, t) && !isHood(id, t)),
      hood: sub(isHood),
      door: sub((id, t) => isDoorR(id, t) && id !== 20), doorGlass: sub((id, t) => id === 20 && isDoorR(id, t)),
      doorL: sub((id, t) => isDoorL(id, t) && id !== 20), doorLGlass: sub((id, t) => id === 20 && isDoorL(id, t)),
      wheels: W.map((w, i) => ({c: w, g: sub((id, t) => wid(id, t) === i)})),
    };
    // в памяти — E34 и последняя своя модель
    if (own) for (const k of [...GEOS.keys()]) if (k !== CarModel.data && Array.isArray(k.meta && k.meta.hinges)) { const G = GEOS.get(k); GEOS.delete(k);
      [G.body, G.glass, G.hood, G.door, G.doorGlass, G.doorL, G.doorLGlass, ...G.wheels.map(w => w.g)].forEach(x => x.dispose()); }
    GEOS.set(d, GEO);
    return GEO;
  }
  function softTexture(T, w, h, stops, round) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d");
    if (round) {
      const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      stops.forEach(([o, s]) => g.addColorStop(o, s)); x.fillStyle = g; x.fillRect(0, 0, w, h);
    } else {
      for (let i = 0; i < 18; i++) {
        const k = i / 17, ww = lerp(w * .99, w * .7, k), hh = lerp(h * .97, h * .46, k), r = lerp(h * .48, h * .2, k);
        x.fillStyle = `rgba(0,0,0,${stops})`; x.beginPath();
        if (x.roundRect) x.roundRect(w / 2 - ww / 2, h / 2 - hh / 2, ww, hh, r); else x.rect(w / 2 - ww / 2, h / 2 - hh / 2, ww, hh);
        x.fill();
      }
    }
    return new T.CanvasTexture(c);
  }
  const TEX = {};
  const glowTex = T => TEX.glow || (TEX.glow = softTexture(T, 128, 128, [[0, "rgba(255,255,255,1)"], [.25, "rgba(255,255,255,.45)"], [.6, "rgba(255,255,255,.08)"], [1, "rgba(255,255,255,0)"]], true));
  const puffTex = T => TEX.puff || (TEX.puff = softTexture(T, 64, 64, [[0, "rgba(255,255,255,.9)"], [.5, "rgba(255,255,255,.35)"], [1, "rgba(255,255,255,0)"]], true));
  const shadowTex = T => TEX.shadow || (TEX.shadow = softTexture(T, 256, 128, .075));
  // Петли, руль и место водителя: у E34 — как раньше, у своей модели — из её данных (tools/models/legends.json)
  const E34RIG = {own: false, hood: [.9, .93], doorR: [.86, .83], doorL: [.86, -.83], steer: {x: .3, y: .955, z: -.37, tilt: .42, r: .185},
                  seat: [-.15, .555, -.37], edge: [-.06, .575, -.63], pedal: {R: [.66, .43, -.27], L: [.6, .41, -.53]}, pillar: [-.15, .98, -.8],
                  engine: false, cabin: false};
  function rigOf(d) {
    const m = (d && d.meta) || {};
    if (!Array.isArray(m.hinges)) return {...E34RIG, heads: m.heads, tails: m.tails};
    const h = k => m.hinges.find(x => x.k === k && !x.empty);
    const hood = h("hood"), dr = h("door_fr"), dl = h("door_fl");
    const r = {...E34RIG, own: true, heads: m.heads, tails: m.tails, engine: !!m.engine, cabin: !!m.seat, frunk: !!m.frunk};
    if (hood) r.hood = [hood.o[0], hood.o[1]];
    if (dr) r.doorR = [dr.o[0], dr.o[2]];
    if (dl) r.doorL = [dl.o[0], dl.o[2]];
    if (m.steer) r.steer = {x: m.steer[0], y: m.steer[1], z: m.steer[2], tilt: m.steer[3], r: m.steer[4]};
    if (m.seat) {
      const e = m.seat, sd = e[2] < 0 ? -1 : 1, s = [e[0] - .04, e[1] - .6, e[2]];
      r.seat = s; r.edge = [s[0] + .09, s[1] + .02, s[2] + .26 * sd];
      r.pedal = {R: [s[0] + .81, s[1] - .125, s[2] - .1 * sd], L: [s[0] + .75, s[1] - .145, s[2] + .16 * sd]};
      r.pillar = [s[0], s[1] + .425, s[2] + .43 * sd];
    }
    return r;
  }
  // Сцена поставлена под E34: куда встать, за что взяться, откуда смотреть. У другой машины те же точки едут за её носом, бортом,
  // дверью и сиденьем: x(), z() — где встать; lip — кромка капота; top — верх крыла; side — борт; cam — камера; s* — от сиденья.
  const FITS = new Map();
  function fitOf(d, rig) {
    if (!rig.own) {
      const same = q => q;
      return {x: v => v, z: v => v, lip: z => [2.25, .74, z], top: (x, y, z) => [x, y, z], side: (x, y, z) => [x, y, z], cam: same, scam: same, sx: v => v, sy: v => v,
              up: 0, dn: 0, dl: 0, nose: 2.36, tail: -2.36, half: .86, roof: 1.4, bend: 1, len: 4.72, wid: 1.8};
    }
    if (FITS.has(d)) return FITS.get(d);
    const P = d.pos, I = d.idx, N = d.tid.length, M = d.meta;
    const gi = k => M.hinges.findIndex(h => h.k === k && !h.empty) + 1, gh = gi("hood"), gl = gi("door_fl");
    const paint = id => id < 14 || id === 27 || id === 34 || id === 36;           // зеркала (32) не в счёт
    const each = (ok, fn) => { for (let t = 0; t < N; t++) if (ok(d.tid[t], t)) for (let j = 0; j < 3; j++) { const a = I[t * 3 + j] * 3; fn(P[a], P[a + 1], P[a + 2]); } };
    let nose = -9, tail = 9, half = 0, roof = 0, d0 = 9, d1 = -9;
    each(id => id !== 40, (x, y, z) => { if (y > .25 && y < 1.25 && Math.abs(z) < .75) { if (x > nose) nose = x; if (x < tail) tail = x; } if (y > roof && Math.abs(z) < .5) roof = y; });
    if (gl) each((id, t) => d.tg[t] === gl && paint(id), x => { if (x < d0) d0 = x; if (x > d1) d1 = x; });
    if (!(d1 > d0)) { d0 = -.27; d1 = .89; }
    const beltY = .8 + (roof - 1.4) * .45;
    each(paint, (x, y, z) => { if (x > d0 && x < d1 && Math.abs(y - beltY) < .12 && Math.abs(z) > half) half = Math.abs(z); });
    if (half < .6) half = .86;
    const dn = nose - 2.36, dl = -(tail + 2.36), dz = half - .86, hx = rig.doorL[0], seat = rig.seat;
    const KX = [[-2.36, tail], [-.27, d0], [.86, hx], [2.36, nose]];
    const X = v => {
      if (v <= -2.36) return v - dl; if (v >= 2.36) return v + dn;
      for (let i = 0; i < 3; i++) if (v <= KX[i + 1][0]) return lerp(KX[i][1], KX[i + 1][1], (v - KX[i][0]) / (KX[i + 1][0] - KX[i][0]));
      return v;
    };
    const Z = v => Math.abs(v) < .5 ? v : v + Math.sign(v) * dz;
    const memo = {};
    const lip = z => memo["l" + z] || (memo["l" + z] = (() => {        // передняя кромка капота
      let bx = -9, by = 0;
      const on = (id, t) => gh ? d.tg[t] === gh : id === 1;
      each(on, (x, y, q) => { if (Math.abs(q - z) < .1 && x > bx) bx = x; });
      if (bx < 0) return [nose - .11, .74, z];
      each(on, (x, y, q) => { if (Math.abs(q - z) < .1 && x > bx - .03 && y > by) by = y; });
      return [bx, by, z];
    })());
    const top = (x, y, z) => memo["t" + x + z] || (memo["t" + x + z] = (() => {   // верх крыла (кузов и капот)
      const wx = M.wheels ? M.wheels[1][0] + (x - 1.536) : X(x), wz = Z(z) - .04 * Math.sign(z);
      let b = 0;
      each((id, t) => paint(id) && !(gl && d.tg[t] === gl), (a, h, q) => { if (Math.abs(a - wx) < .09 && Math.abs(q - wz) < .07 && h > b) b = h; });
      return [wx, b > .5 ? b : y + (roof - 1.4) * .5, wz];
    })());
    const side = (x, y, z) => memo["s" + x + z] || (memo["s" + x + z] = (() => {  // краска борта на высоте руки
      const wx = X(x), wy = y + (roof - 1.4) * .45, sg = Math.sign(z);
      let b = 0;
      each(paint, (a, h, q) => { if (Math.abs(a - wx) < .16 && Math.abs(h - wy) < .09 && q * sg > b) b = q * sg; });
      return [wx, wy, sg * (b > .5 ? b : Math.abs(z) + dz)];
    })());
    const up = seat[1] - .555, sx = v => v + seat[0] + .15, sy = v => v + up;
    const hy = (roof - 1.4) * .45;
    const F = {x: X, z: Z, lip, top, side, sx, sy, up, dn, dl, nose, tail, half, roof, bend: clamp(1 - (lip(0)[1] - .74) * .9, .3, 1), len: nose - tail, wid: half * 2,
               cam: q => ({...q, pos: [X(q.pos[0]), q.pos[1] + hy, Z(q.pos[2])], look: [X(q.look[0]), q.look[1] + hy * .8, Z(q.look[2])]}),
               scam: q => ({...q, pos: [sx(q.pos[0]), q.pos[1] + up * .75, Z(q.pos[2])], look: [sx(q.look[0]), q.look[1] + up * .85, Z(q.look[2])]})};
    FITS.set(d, F);
    for (const k of [...FITS.keys()].slice(0, -3)) FITS.delete(k);
    return F;
  }
  // водитель садится в эту машину: точки посадки — её
  function useRig(A) {
    const r = (A && A.rig) || E34RIG;
    SEAT = r.seat; EDGE = r.edge; PEDAL = r.pedal; PILLAR = r.pillar;
  }
  function makeCar(T, S, hex, opts = {}) {
    const d = opts.data || CarModel.data, rig = rigOf(d);
    const g = carGeometry(T, d), P = S.pal, F = fitOf(d, rig);
    const uni = {
      uLight: S.shared.uLight, uCam: S.shared.uCam, uSunDir: S.shared.uSunDir,
      uP0: S.shared.uP0, uP1: S.shared.uP1, uP2: S.shared.uP2, uC0: S.shared.uC0, uC1: S.shared.uC1, uC2: S.shared.uC2, uStripe: {value: new T.Vector4(0, 0, 0, 0)},
      uSun: {value: v3(T, P.sun)}, uAmb: {value: v3(T, P.amb)}, uRim: {value: colV(T, P.rimC).multiplyScalar(P.rimI)},
      uZen: {value: colV(T, P.zen)}, uHor: {value: colV(T, P.hor)}, uGround: {value: colV(T, P.asphalt).multiplyScalar(.5)},
      uBody: {value: colV(T, hex || "#8a8f99")}, uGlow: {value: 0}, uLights: {value: 0}, uBrake: {value: 0}, uEngine: {value: opts.engine ? 1 : 0}, uGlassMode: {value: 0}, uReverse: {value: 0},
      uBody2: {value: new T.Vector3()}, uWipe: {value: 99}, uRust: {value: 0},
    };
    // цвет кузова как в меню: линейный, чуть темнее
    const c = new T.Color(hex || "#8a8f99"); uni.uBody.value.set(Math.pow(c.r, 1.25), Math.pow(c.g, 1.25), Math.pow(c.b, 1.25));
    const mat = new T.ShaderMaterial({uniforms: uni, vertexShader: CAR_VS, fragmentShader: CAR_FS, side: T.DoubleSide});
    const guni = Object.assign({}, uni, {uGlassMode: {value: 1}});
    const gmat = new T.ShaderMaterial({uniforms: guni, vertexShader: CAR_VS, fragmentShader: CAR_FS, side: T.DoubleSide, transparent: true, depthWrite: false});
    const root = new T.Group(), body = new T.Group(); root.add(body);
    body.add(new T.Mesh(g.body, mat));
    const glassM = new T.Mesh(g.glass, gmat); glassM.renderOrder = 2; body.add(glassM);
    if (!rig.cabin) body.add(makeInterior(T));       // у своей модели салон свой
    if (opts.plate) CarModel.putPlate(T, body, d, opts.plate, P.lamps ? 0xa9a6b4 : 0xd2d2d0);
    const hinge = new T.Group(); hinge.position.set(rig.hood[0], rig.hood[1], 0); body.add(hinge);
    const hood = new T.Mesh(g.hood, mat); hood.position.set(-rig.hood[0], -rig.hood[1], 0); hinge.add(hood);
    const doorH = new T.Group(); doorH.position.set(rig.doorR[0], 0, rig.doorR[1]); body.add(doorH);
    const door = new T.Mesh(g.door, mat); door.position.set(-rig.doorR[0], 0, -rig.doorR[1]); doorH.add(door);
    const dg = new T.Mesh(g.doorGlass, gmat); dg.position.copy(door.position); dg.renderOrder = 2; doorH.add(dg);
    const doorLH = new T.Group(); doorLH.position.set(rig.doorL[0], 0, rig.doorL[1]); body.add(doorLH);
    const doorL = new T.Mesh(g.doorL, mat); doorL.position.set(-rig.doorL[0], 0, -rig.doorL[1]); doorLH.add(doorL);
    const dlg = new T.Mesh(g.doorLGlass, gmat); dlg.position.copy(doorL.position); dlg.renderOrder = 2; doorLH.add(dlg);
    const wheels = g.wheels.map(w => {
      const piv = new T.Group(); piv.position.set(w.c[0], w.c[1], w.c[2]); root.add(piv);
      const m = new T.Mesh(w.g, mat); m.position.set(-w.c[0], -w.c[1], -w.c[2]); piv.add(m);
      return {piv, r: w.c[3]};
    });
    const sh = new T.Mesh(new T.PlaneGeometry(5.9 * F.len / 4.72, 2.7 * F.wid / 1.72), new T.MeshBasicMaterial({map: shadowTex(T), transparent: true, depthWrite: false, opacity: .95}));
    sh.rotation.x = -Math.PI / 2; sh.position.set((F.nose + F.tail) / 2, .006, 0); root.add(sh);
    // фары и фонари: ореолы, свет на асфальте
    const glows = [];
    const glow = (x, y, z, color, s) => {
      const sp = new T.Sprite(new T.SpriteMaterial({map: glowTex(T), color, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false}));
      sp.position.set(x, y, z); sp.scale.set(s, s, 1); body.add(sp); glows.push(sp); return sp;
    };
    if (rig.heads && rig.tails && rig.heads.length === 2 && rig.tails.length === 2) {
      [0, 1].forEach(i => { const h = rig.heads[i], t = rig.tails[i]; glow(h[0] + .08, h[1], h[2], 0xfff1d0, 1.05); glow(t[0] - .06, t[1], t[2], 0xff2a18, .5); });
    } else [-.56, .56].forEach(z => { glow(2.27, .59, z, 0xfff1d0, 1.05); glow(-2.27, .77, z * 1.2, 0xff2a18, .5); });
    const beam = new T.Mesh(new T.PlaneGeometry(7, 4.2), new T.MeshBasicMaterial({map: glowTex(T), color: 0xfff0cc, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false}));
    beam.rotation.x = -Math.PI / 2; beam.position.set(5.4 + F.dn, .012, 0); root.add(beam);
    let engine = null;
    if (opts.engine && !rig.engine) { engine = makeEngine(T); body.add(engine); }   // у своей модели мотор свой
    // руль: основание по оси колонки (локальная X — вперёд-вниз), обод крутится вокруг неё
    const ST = rig.steer;
    if (!INTERIOR) makeInterior(T);                  // материалы руля и ключа
    const steerBase = new T.Group(); steerBase.position.set(ST.x, ST.y, ST.z); steerBase.rotation.z = -ST.tilt; body.add(steerBase);
    const steer = new T.Group(); steerBase.add(steer);
    steer.add(new T.Mesh(steerGeometry(T, ST.r), INTERIOR.mats.trim));
    const ga = 1.08, grips = {L: new T.Vector3(0, Math.cos(ga) * ST.r, -Math.sin(ga) * ST.r), R: new T.Vector3(0, Math.cos(ga) * ST.r, Math.sin(ga) * ST.r)};
    // ключ в замке справа от колонки
    const key = new T.Group(); key.position.set(.15, -.045, .07); steerBase.add(key);
    const kb = new T.Mesh(new T.BoxGeometry(.012, .03, .022), new T.MeshStandardMaterial({color: 0xc9ccd2, roughness: .3, metalness: .8})); key.add(kb);
    const kf = new T.Mesh(new T.BoxGeometry(.016, .05, .03), INTERIOR.mats.trim); kf.position.set(-.01, -.035, 0); key.add(kf);
    let roll = 0;
    const car = {
      root, body, hinge, doorH, doorLH, uni, mat, wheels, engine, x: 0, lights: 0, steer, steerBase, grips, key, rig, fit: F,
      // поворот: передние колёса на угол d (влево +), руль — в 13 раз больше
      steerTo(d) { wheels[0].piv.rotation.y = wheels[1].piv.rotation.y = d; steer.rotation.x = -d * 13; },
      setLights(k) {
        this.lights = k; uni.uLights.value = k;
        glows.forEach((sp, i) => { sp.material.opacity = k * (i % 2 ? .75 : .95) * (P.lightsI * .7 + .3); });
        beam.material.opacity = k * .32 * P.lightsI;
      },
      // ехать: колёса крутятся по пройденному пути
      roll(dx) { roll += dx; wheels.forEach(w => { w.piv.rotation.z = -roll / w.r; }); },
    };
    if (opts.taxi) {
      const cv = document.createElement("canvas"); cv.width = 128; cv.height = 40;
      const x = cv.getContext("2d"); x.fillStyle = "#ffd23f"; x.fillRect(0, 0, 128, 40);
      x.fillStyle = "#1b1b1b"; for (let i = 0; i < 16; i++) x.fillRect(i * 8, (i % 2) * 6, 8, 6);
      x.font = "bold 22px Arial"; x.textAlign = "center"; x.fillText("TAXI", 64, 34);
      const sign = new T.Mesh(new T.BoxGeometry(.18, .15, .46), [0, 1, 2, 3, 4, 5].map(i => new T.MeshBasicMaterial(i < 2 ? {map: new T.CanvasTexture(cv)} : {color: 0xffd23f})));
      sign.position.set(-.35, 1.5, 0); sign.rotation.y = Math.PI / 2; body.add(sign);
      const sg = new T.Sprite(new T.SpriteMaterial({map: glowTex(T), color: 0xffcc33, transparent: true, opacity: .45, blending: T.AdditiveBlending, depthWrite: false}));
      sg.position.set(-.35, 1.52, 0); sg.scale.set(.9, .6, 1); body.add(sg);
    }
    return car;
  }

  // ---------------- салон: сиденья, торпедо, руль — видно через стёкла ----------------
  // руль: ступица (x, y, z), наклон колонки, радиус обода; хваты рук — «без десяти два»
  const STEER = {x: .3, y: .955, z: -.37, tilt: .42, r: .185};
  let INTERIOR = null;
  const STEER_G = {};
  function steerGeometry(T, rr) {
    const R0 = rr || STEER.r;
    if (STEER_G[R0]) return STEER_G[R0];
    const parts = [], e = new T.Euler(), q = new T.Quaternion(), sc = new T.Vector3(1, 1, 1), ps = new T.Vector3();
    const add = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => { e.set(rx, ry, rz); q.setFromEuler(e); ps.set(x, y, z); parts.push({geo, m: new T.Matrix4().compose(ps, q, sc)}); };
    add(new T.TorusGeometry(R0, .019, 10, 40), 0, 0, 0, 0, Math.PI / 2, 0);                 // обод в плоскости YZ
    add(new T.CylinderGeometry(.058, .066, .07, 16), .03, 0, 0, 0, 0, Math.PI / 2);               // ступица
    add(new T.BoxGeometry(.03, R0 - .05, .05), .015, -(R0 + .05) / 2, 0);                // нижняя спица
    [-1, 1].forEach(sd => add(new T.BoxGeometry(.03, .045, R0 - .05), .015, -.02, sd * (R0 + .05) / 2, sd * .12, 0, 0));
    STEER_G[R0] = mergeParts(T, parts);
    return STEER_G[R0];
  }
  function makeInterior(T) {
    if (!INTERIOR) {
      const parts = {};
      const e = new T.Euler(), q = new T.Quaternion(), sc = new T.Vector3(), ps = new T.Vector3();
      const add = (k, geo, x, y, z, rx = 0, ry = 0, rz = 0) => {
        e.set(rx, ry, rz); q.setFromEuler(e); ps.set(x, y, z); sc.setScalar(1);
        (parts[k] = parts[k] || []).push({geo, m: new T.Matrix4().compose(ps, q, sc)});
      };
      const box = (w, h, d) => new T.BoxGeometry(w, h, d);
      for (const z of [-.37, .37]) {                      // передние сиденья: подушка, спинка, подголовник
        add("seat", box(.5, .12, .48), -.1, .42, z, 0, 0, -.06);
        add("seat", box(.13, .62, .48), -.43, .74, z, 0, 0, .24);
        add("seat", box(.1, .16, .26), -.52, 1.1, z, 0, 0, .2);
      }
      add("seat", box(.5, .13, 1.3), -1.02, .5, 0);            // задний диван
      add("seat", box(.13, .55, 1.3), -1.3, .8, 0, 0, 0, .2);
      add("dash", box(.36, .2, 1.46), .66, .86, 0);            // торпедо
      add("dash", box(.5, .16, .2), .2, .55, 0);               // тоннель и консоль
      add("dash", box(.12, .3, .3), .48, .66, 0);
      const cx = Math.cos(STEER.tilt), cy = Math.sin(STEER.tilt);   // рулевая колонка: от ступицы вперёд-вниз
      add("trim", new T.CylinderGeometry(.032, .04, .3, 10), STEER.x + cx * .16, STEER.y - cy * .16, STEER.z, 0, 0, Math.PI / 2 - STEER.tilt);
      add("trim", box(.02, .1, .26), .53, .99, -.37);           // приборы
      add("floor", box(2.6, .02, 1.5), -.3, .32, 0);
      const M = (c, r) => new T.MeshStandardMaterial({color: c, roughness: r, metalness: 0});
      const mats = {seat: M("#2b2c31", .85), dash: M("#1c1d21", .7), trim: M("#0f1012", .5), floor: M("#141518", .95)};
      INTERIOR = {geos: [], mats};
      INTERIOR.list = Object.keys(parts).map(k => { const g = mergeParts(T, parts[k]); INTERIOR.geos.push(g); return [g, k]; });
    }
    const grp = new T.Group();
    INTERIOR.list.forEach(([g, k]) => grp.add(new T.Mesh(g, INTERIOR.mats[k])));
    return grp;
  }

  // ---------------- двигатель под капотом: рядная «шестёрка», навесное, радиатор ----------------
  function mergeParts(T, parts) {
    let n = 0;
    parts.forEach(p => { p.g = p.geo.index ? p.geo.toNonIndexed() : p.geo; n += p.g.attributes.position.count; });
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), v = new T.Vector3(), nm = new T.Matrix3();
    let o = 0;
    parts.forEach(p => {
      const P = p.g.attributes.position, N = p.g.attributes.normal;
      nm.getNormalMatrix(p.m);
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(p.m); pos[(o + i) * 3] = v.x; pos[(o + i) * 3 + 1] = v.y; pos[(o + i) * 3 + 2] = v.z;
        v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nrm[(o + i) * 3] = v.x; nrm[(o + i) * 3 + 1] = v.y; nrm[(o + i) * 3 + 2] = v.z;
      }
      o += P.count;
    });
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(pos, 3)); g.setAttribute("normal", new T.BufferAttribute(nrm, 3));
    return g;
  }
  function makeEngine(T) {
    const parts = {};
    const e = new T.Euler(), q = new T.Quaternion(), sc = new T.Vector3(), ps = new T.Vector3();
    const add = (k, geo, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => {
      e.set(rx, ry, rz); q.setFromEuler(e); ps.set(x, y, z); sc.setScalar(1);
      if (Array.isArray(s)) sc.set(s[0], s[1], s[2]); else sc.setScalar(s);
      (parts[k] = parts[k] || []).push({geo, m: new T.Matrix4().compose(ps, q, sc)});
    };
    const box = (w, h, d) => new T.BoxGeometry(w, h, d);
    const cyl = (r1, r2, h, n = 14) => new T.CylinderGeometry(r1, r2, h, n);
    const rbox = (w, h, d, r) => {   // коробка со скруглёнными рёбрами
      const s = new T.Shape(), x = w / 2 - r, y = h / 2 - r;
      s.moveTo(-x, -h / 2); s.lineTo(x, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -y); s.lineTo(w / 2, y); s.quadraticCurveTo(w / 2, h / 2, x, h / 2);
      s.lineTo(-x, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, y); s.lineTo(-w / 2, -y); s.quadraticCurveTo(-w / 2, -h / 2, -x, -h / 2);
      const g = new T.ExtrudeGeometry(s, {depth: d - 2 * r * .6, bevelEnabled: true, bevelThickness: r * .6, bevelSize: r * .4, bevelSegments: 2, curveSegments: 4});
      g.translate(0, 0, -(d - 2 * r * .6) / 2); return g;
    };
    const ZC = -.03;                      // мотор чуть смещён влево
    // блок и картер
    add("block", box(.74, .24, .27), 1.43, .54, ZC);
    add("block", box(.7, .06, .32), 1.43, .41, ZC);
    // ГБЦ и клапанная крышка с рёбрами
    add("block", box(.76, .07, .25), 1.43, .695, ZC);
    add("cover", rbox(.74, .085, .22, .03), 1.43, .77, ZC, 0, Math.PI / 2 * 0, 0);
    for (let i = 0; i < 5; i++) add("cover", box(.7, .012, .012), 1.43, .818, ZC - .08 + i * .04);
    add("black", rbox(.42, .03, .13, .012), 1.38, .83, ZC);                 // крышка свечей
    for (let i = 0; i < 6; i++) add("black", cyl(.013, .013, .05, 8), 1.13 + i * .1, .83, ZC + .055);   // наконечники свечей
    add("yellow", cyl(.032, .032, .025, 16), 1.74, .83, ZC - .05);          // крышка маслозаливной горловины
    // впуск справа: 6 изогнутых патрубков и ресивер
    for (let i = 0; i < 6; i++) {
      const t = new T.TorusGeometry(.085, .019, 8, 12, Math.PI * .72);
      add("silver", t, 1.13 + i * .1, .66, ZC + .2, Math.PI / 2, 0, -.35);
    }
    add("silver", rbox(.66, .09, .1, .03), 1.42, .6, ZC + .3);
    add("silver", cyl(.05, .05, .14, 16), 1.83, .64, ZC + .28, 0, 0, Math.PI / 2);   // дроссель
    add("black", cyl(.05, .05, .2, 14), 1.88, .68, ZC + .06, Math.PI / 2, 0, 0);     // гофра воздуховода
    // выпуск слева
    for (let i = 0; i < 6; i++) {
      const t = new T.TorusGeometry(.07, .017, 7, 10, Math.PI * .6);
      add("rust", t, 1.13 + i * .1, .58, ZC - .17, Math.PI / 2, 0, Math.PI * .9);
    }
    // воздушный фильтр (короб) слева спереди
    add("black", rbox(.28, .16, .26, .03), 1.86, .7, -.4);
    add("black", cyl(.05, .05, .32, 14), 1.88, .7, -.18, Math.PI / 2, 0, 0);
    // радиатор, вентилятор с кожухом
    add("rad", box(.045, .3, .98), 2.0, .58, 0);
    add("black", cyl(.21, .21, .05, 28), 1.97, .62, ZC, 0, 0, Math.PI / 2);
    for (let i = 0; i < 7; i++) add("dark", box(.012, .17, .05), 1.945, .62 + Math.cos(i / 7 * Math.PI * 2) * .1, ZC + Math.sin(i / 7 * Math.PI * 2) * .1, i / 7 * Math.PI * 2, 0, 0);
    add("silver", cyl(.04, .04, .06, 14), 1.93, .62, ZC, 0, 0, Math.PI / 2);   // вискомуфта
    // шланги
    add("rubber", new T.TorusGeometry(.17, .022, 8, 16, Math.PI * .55), 1.85, .66, ZC + .12, 0, Math.PI / 2, Math.PI * .1);
    add("rubber", cyl(.022, .022, .5, 10), 1.7, .5, ZC + .46, 0, 0, Math.PI / 2 + .1);
    // бачки: тормозная жидкость, расширительный, омыватель, ГУР
    add("white", rbox(.1, .1, .08, .02), 1.0, .75, -.47);  add("yellow", cyl(.022, .022, .02, 12), 1.0, .81, -.47);
    add("white", rbox(.2, .13, .11, .03), 1.85, .74, .45); add("blue", cyl(.03, .03, .022, 12), 1.85, .815, .45);
    add("bluet", rbox(.16, .14, .1, .03), 1.86, .62, -.57);
    add("black", cyl(.04, .04, .09, 14), 1.75, .74, .3); add("black", cyl(.045, .045, .015, 14), 1.75, .79, .3);
    // опоры амортизаторов с болтами
    for (const z of [-.5, .5]) {
      add("dark", cyl(.09, .1, .07, 20), 1.42, .8, z);
      for (let i = 0; i < 3; i++) add("silver", cyl(.008, .008, .02, 6), 1.42 + Math.cos(i * 2.1) * .06, .84, z + Math.sin(i * 2.1) * .06);
    }
    // щуп и проводка
    add("yellow", new T.TorusGeometry(.018, .006, 6, 12), 1.62, .76, ZC + .14, 0, Math.PI / 2, 0);
    add("black", cyl(.006, .006, .7, 6), 1.43, .74, ZC + .13, 0, 0, Math.PI / 2);
    const M = (c, r, m = 0, extra = {}) => new T.MeshStandardMaterial({color: c, roughness: r, metalness: m, ...extra});
    const radTex = (() => {
      const c = document.createElement("canvas"); c.width = 64; c.height = 64; const x = c.getContext("2d");
      x.fillStyle = "#1d2024"; x.fillRect(0, 0, 64, 64); x.fillStyle = "#3a3f46";
      for (let i = 0; i < 64; i += 3) x.fillRect(0, i, 64, 1);
      const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(6, 4); return t;
    })();
    const mats = {
      block: M("#4a4e55", .55, .55), cover: M("#a9aeb6", .32, .85), black: M("#17181b", .75, .1), silver: M("#b8bdc4", .3, .9),
      rust: M("#6b4a36", .8, .5), rad: M("#24272c", .6, .4, {map: radTex}), dark: M("#2c2f35", .6, .3), rubber: M("#101112", .9, 0),
      white: M("#e9e5da", .5, 0), yellow: M("#f0b62b", .45, 0), blue: M("#2b63c9", .45, 0), bluet: M("#5fa1e8", .35, 0, {transparent: true, opacity: .85}),
    };
    const grp = new T.Group();
    for (const k in parts) grp.add(new T.Mesh(mergeParts(T, parts[k]), mats[k]));
    grp.visible = false;   // показываем, только когда капот открыт
    return grp;
  }

  // ---------------- человечки ----------------
  function makePerson(T, look) {
    const M = (c, r = .78) => new T.MeshStandardMaterial({color: c, roughness: r, metalness: .02});
    const skin = M(look.skin || "#e8b996", .65), shirt = M(look.shirt), pants = M(look.pants || "#2c3340", .85),
      shoe = M(look.shoe || "#f2f2f2", .6), hair = M(look.hair || "#2a1d14", .9), dark = M("#16181d", .5);
    const cyl = (r1, r2, h, m, seg = 16) => new T.Mesh(new T.CylinderGeometry(r1, r2, h, seg), m);
    const sph = (r, m, a = 20, b = 14) => new T.Mesh(new T.SphereGeometry(r, a, b), m);
    const root = new T.Group();
    const hips = new T.Group(); hips.position.y = .93; root.add(hips);
    const pelvis = sph(.16, pants); pelvis.scale.set(.85, .55, 1.15); pelvis.position.y = .02; hips.add(pelvis);
    const leg = side => {
      const hip = new T.Group(); hip.position.set(0, 0, side * .1); hips.add(hip);
      const th = cyl(.078, .062, .45, pants); th.position.y = -.225; hip.add(th);
      const knee = new T.Group(); knee.position.y = -.45; hip.add(knee);
      const kj = sph(.064, pants, 12, 8); knee.add(kj);
      const sn = cyl(.062, .048, .41, pants); sn.position.y = -.205; knee.add(sn);
      const foot = new T.Group(); foot.position.y = -.43; knee.add(foot);
      const sh = new T.Mesh(new T.BoxGeometry(.25, .075, .105), shoe); sh.position.set(.055, -.01, 0); foot.add(sh);
      const sole = new T.Mesh(new T.BoxGeometry(.26, .025, .11), dark); sole.position.set(.055, -.05, 0); foot.add(sole);
      return {hip, knee, foot};
    };
    const L = leg(-1), R = leg(1);
    const spine = new T.Group(); spine.position.y = .04; hips.add(spine);
    const belly = cyl(.155, .15, .2, shirt); belly.position.y = .07; belly.scale.set(.8, 1, 1); spine.add(belly);
    const chest = cyl(.195, .155, .4, shirt); chest.position.y = .33; chest.scale.set(.78, 1, 1); spine.add(chest);
    const shoul = sph(.2, shirt); shoul.scale.set(.72, .45, 1.12); shoul.position.y = .52; spine.add(shoul);
    if (look.jacket) {   // молния куртки
      const zip = new T.Mesh(new T.BoxGeometry(.012, .36, .018), M(look.jacket, .4)); zip.position.set(.152, .32, 0); spine.add(zip);
      const col = cyl(.07, .085, .07, shirt); col.position.y = .6; spine.add(col);
    }
    const neck = cyl(.05, .056, .1, skin); neck.position.y = .62; spine.add(neck);
    const head = new T.Group(); head.position.y = .69; spine.add(head);
    const skull = sph(.112, skin, 22, 16); skull.scale.set(1, 1.13, .93); skull.position.y = .07; head.add(skull);
    const jaw = sph(.09, skin); jaw.scale.set(1, .8, .95); jaw.position.set(.02, .0, 0); head.add(jaw);
    const hr = sph(.118, hair); hr.scale.set(1.04, .72, 1); hr.position.set(-.016, .135, 0); head.add(hr);
    const back = sph(.11, hair); back.scale.set(.75, .9, .98); back.position.set(-.04, .07, 0); head.add(back);
    if (look.longHair) { const lh = new T.Mesh(new T.BoxGeometry(.12, .27, .21), hair); lh.position.set(-.075, -.03, 0); head.add(lh); }
    if (look.beard) { const bd = sph(.088, hair); bd.scale.set(.9, .7, .95); bd.position.set(.035, -.025, 0); head.add(bd); }
    if (look.cap) {
      const cm = M(look.cap, .7);
      const cap = sph(.121, cm); cap.scale.set(1.04, .6, 1.03); cap.position.set(-.005, .15, 0); head.add(cap);
      const visor = new T.Mesh(new T.CylinderGeometry(.1, .1, .014, 20, 1, false, -Math.PI / 2, Math.PI), cm); visor.position.set(.07, .14, 0); visor.rotation.z = -.12; head.add(visor);
    }
    [-1, 1].forEach(s => {
      const eye = sph(.014, dark, 8, 6); eye.position.set(.098, .085, s * .038); head.add(eye);
      const brow = new T.Mesh(new T.BoxGeometry(.008, .01, .04), hair); brow.position.set(.104, .115, s * .04); head.add(brow);
      const ear = sph(.024, skin, 8, 6); ear.scale.set(.6, 1, .5); ear.position.set(-.005, .075, s * .108); head.add(ear);
    });
    if (look.glasses) {
      const gm = M("#111", .3);
      [-1, 1].forEach(s => { const l = new T.Mesh(new T.TorusGeometry(.026, .005, 6, 14), gm); l.position.set(.108, .085, s * .039); l.rotation.y = Math.PI / 2; head.add(l); });
    }
    const nose = sph(.02, skin, 8, 6); nose.scale.set(1, 1.1, .8); nose.position.set(.112, .055, 0); head.add(nose);
    const arm = side => {
      const sh = new T.Group(); sh.position.set(0, .5, side * .235); spine.add(sh);
      const ball = sph(.072, shirt, 12, 8); sh.add(ball);
      const up = cyl(.068, .056, .3, shirt); up.position.y = -.15; sh.add(up);
      const el = new T.Group(); el.position.y = -.3; sh.add(el);
      const ej = sph(.056, look.long ? shirt : skin, 10, 8); el.add(ej);
      const fo = cyl(.055, .044, .26, look.long ? shirt : skin); fo.position.y = -.13; el.add(fo);
      const hand = sph(.048, skin, 12, 8); hand.scale.set(.9, 1.15, .7); hand.position.y = -.29; el.add(hand);
      return {sh, el, hand};
    };
    const AL = arm(-1), AR = arm(1);
    // толщиномер: корпус, светящийся экран, щуп
    const gauge = new T.Group(); gauge.position.set(.03, -.32, 0); AR.el.add(gauge);
    const gb = new T.Mesh(new T.BoxGeometry(.055, .14, .035), M("#f2b632", .5)); gb.position.y = -.02; gauge.add(gb);
    const scr = new T.Mesh(new T.PlaneGeometry(.036, .05), new T.MeshBasicMaterial({color: 0x5dffb0}));
    scr.position.set(.028, .0, 0); scr.rotation.y = Math.PI / 2; gauge.add(scr);
    const probe = cyl(.009, .006, .08, M("#c9ced6", .3), 8); probe.position.y = -.12; gauge.add(probe);
    gauge.visible = false;
    // фонарик и луч
    const torch = new T.Group(); torch.position.set(.03, -.3, 0); AR.el.add(torch);
    const tb = cyl(.021, .024, .17, M("#23262d", .4), 10); tb.position.y = -.02; torch.add(tb);
    const lens = new T.Mesh(new T.CircleGeometry(.022, 12), new T.MeshBasicMaterial({color: 0xfff6d8})); lens.rotation.x = Math.PI / 2; lens.position.y = -.106; torch.add(lens);
    const beam = new T.Mesh(new T.ConeGeometry(.3, 1.15, 24, 1, true), new T.MeshBasicMaterial({color: 0xfff1c2, transparent: true, opacity: .13, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide}));
    beam.position.y = -.68; torch.add(beam);
    torch.visible = false;
    // сканер в левой руке
    const scan = new T.Group(); scan.position.set(.03, -.3, 0); AL.el.add(scan);
    const sb = new T.Mesh(new T.BoxGeometry(.06, .15, .1), M("#2a2f3a", .5)); scan.add(sb);
    const ss = new T.Mesh(new T.PlaneGeometry(.075, .085), new T.MeshBasicMaterial({color: 0x7fc4ff})); ss.position.set(.031, .01, 0); ss.rotation.y = Math.PI / 2; scan.add(ss);
    scan.visible = false;
    const shadow = new T.Mesh(new T.CircleGeometry(.34, 24), new T.MeshBasicMaterial({map: glowTex(T), color: 0x000000, transparent: true, opacity: .55, depthWrite: false}));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = .008; shadow.scale.set(1.25, 1.25, 1); root.add(shadow);
    root.traverse(o => { if (o.isMesh) o.frustumCulled = false; });

    return {
      root, head, spine, gauge, torch, beam, screen: scr, scan, scanScreen: ss,
      heading: 0, phase: 0, walk: 0, lean: 0, crouch: 0, nod: 0, look: 0,
      armR: null, armL: null, shake: 0, watch: null, t: Math.random() * 10, ground: 0,
      update(dt, time) {
        this.t += dt;
        if (this.watch && this.walk < .05 && !this.busy) {
          const w = this.watch.root.position, a = Math.atan2(-(w.z - root.position.z), w.x - root.position.x);
          let d = a - this.heading; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
          this.heading += d * Math.min(1, dt * 2.2);
        }
        const w = this.walk, ph = this.phase, s = Math.sin(ph), cr = this.crouch;
        root.rotation.y = this.heading;
        if (!this.seated) root.position.y = this.ground;
        hips.position.y = .93 - cr * .36 + Math.abs(Math.cos(ph)) * .035 * w;
        hips.rotation.y = s * .07 * w;
        L.hip.rotation.z = s * .55 * w + cr * 1.25; R.hip.rotation.z = -s * .55 * w + cr * 1.25;
        L.knee.rotation.z = -Math.max(0, -Math.sin(ph + 1.1)) * .95 * w - cr * 2.25;
        R.knee.rotation.z = -Math.max(0, Math.sin(ph + 1.1)) * .95 * w - cr * 2.25;
        L.foot.rotation.z = cr * 1.0 - L.hip.rotation.z * .3 * w; R.foot.rotation.z = cr * 1.0 - R.hip.rotation.z * .3 * w;
        L.hip.rotation.x = -.04; R.hip.rotation.x = .04;
        spine.rotation.z = -this.lean - .05 * w - cr * .25 + Math.sin(this.t * 1.7) * .012;
        spine.rotation.y = -s * .1 * w;
        head.rotation.z = -this.nod + this.lean * .35 + Math.sin(this.t * .9) * .03;
        head.rotation.y = this.look + Math.sin(this.t * .6) * .07;
        const sway = Math.sin(this.t * 1.4) * .035;
        const set = (A, a, side) => {
          if (a) { A.sh.rotation.set(-side * .06, a[2] || 0, a[0]); A.el.rotation.set(0, 0, a[1]); }
          else {
            A.sh.rotation.set(-side * .09, 0, side * s * .45 * w + (side > 0 ? -sway : sway));
            A.el.rotation.set(0, 0, .22 + .25 * w);
          }
        };
        set(AL, this.armL, -1); set(AR, this.armR, 1);
        if (this.shake) AR.el.rotation.z += Math.sin(time * 19) * .16 * this.shake;
        beam.material.opacity = .11 + Math.sin(this.t * 29) * .012;
      },
    };
  }

  // ---------------- реалистичные люди (people3d.js): скелет, одежда, лицо ----------------
  // Кости в покое без поворота (оси меша: вперёд +X, вверх +Y, вправо +Z). Рука и нога — звено из двух костей:
  // первая задаёт направление и плоскость сгиба, вторая гнётся вокруг оси шарнира (локоть, колено).
  // Поза — прямая кинематика; поверх неё с весом w — IK: кулак или щиколотка в точку (мир),
  // локоть/колено — в сторону pole. Так руки точно лежат на руле, на ручке двери, ноги — на педалях.
  const GRIP0 = [.09, -.052, .01];                // центр кулака от запястья (оси кисти, левая рука; у правой z со знаком минус)
  function makeRig(T, B) {
    const V = () => new T.Vector3();
    const v = [...Array(14)].map(V), q = [...Array(7)].map(() => new T.Quaternion()), m4 = new T.Matrix4();
    const limb = (b1, b2, b3, hint) => {
      const u = B[b2].position.clone(), f = B[b3].position.clone(), b0 = u.clone().normalize();
      const h0 = hint ? hint.clone() : V().crossVectors(u, f);
      h0.addScaledVector(b0, -h0.dot(b0)).normalize();
      const f0 = V().crossVectors(h0, b0), fd = f.clone().normalize();
      return {b1: B[b1], b2: B[b2], b3: B[b3], L1: u.length(), L2: f.length(), b0, h0, f0,
        beta0: Math.atan2(fd.dot(f0), fd.dot(b0)), M0t: new T.Matrix4().makeBasis(h0, b0, f0).transpose()};
    };
    const L = {
      L: limb("armL", "forearmL", "handL"), R: limb("armR", "forearmR", "handR"),
      fL: limb("thighL", "shinL", "footL", new T.Vector3(0, 0, -1)), fR: limb("thighR", "shinR", "footR", new T.Vector3(0, 0, -1)),
    };
    const sz = L.L.L2 / .262;                     // кисть женщины меньше
    const GRIP = {L: new T.Vector3(GRIP0[0] * sz, GRIP0[1] * sz, GRIP0[2] * sz), R: new T.Vector3(GRIP0[0] * sz, GRIP0[1] * sz, -GRIP0[2] * sz)};
    const THUMB = new T.Vector3(.49, .87, 0).normalize();   // ось хвата: предмет в кулаке смотрит сюда (за большой палец)
    // звено по направлениям в мире: b — первая кость, f — куда гнётся вторая (⟂ b), flex — угол сгиба (0 — прямо)
    function setLimb(Lb, b, f, flex) {
      m4.makeBasis(v[0].crossVectors(b, f), b, f).multiply(Lb.M0t);
      q[0].setFromRotationMatrix(m4);
      Lb.b1.parent.updateWorldMatrix(true, false);
      q[1].setFromRotationMatrix(Lb.b1.parent.matrixWorld);
      Lb.b1.quaternion.copy(q[1].invert().multiply(q[0]));
      Lb.b2.quaternion.setFromAxisAngle(Lb.h0, flex - Lb.beta0);
    }
    // конец звена (голова третьей кости) — в точку t; сгиб — в сторону pole (всё в мире)
    function reach(Lb, t, pole) {
      Lb.b1.updateWorldMatrix(true, false);
      const S = v[1].setFromMatrixPosition(Lb.b1.matrixWorld);
      const dir = v[2].subVectors(t, S);
      let D = dir.length(); dir.divideScalar(D || 1);
      D = clamp(D, Math.abs(Lb.L1 - Lb.L2) + .002, (Lb.L1 + Lb.L2) * .999);
      const ca = clamp((Lb.L1 * Lb.L1 + D * D - Lb.L2 * Lb.L2) / (2 * Lb.L1 * D), -1, 1), sa = Math.sqrt(1 - ca * ca);
      const pp = v[3].copy(pole).addScaledVector(dir, -pole.dot(dir));
      if (pp.lengthSq() < 1e-6) pp.set(0, -1, 0).addScaledVector(dir, dir.y);
      pp.normalize();
      // первая кость отклонена от цели к pole на угол a; вторая гнётся в обратную сторону — плоскость сгиба задаёт pole,
      // поэтому у почти прямой руки или ноги нет перекрута
      const b = v[4].copy(dir).multiplyScalar(ca).addScaledVector(pp, sa);
      const f = v[6].copy(dir).multiplyScalar(sa).addScaledVector(pp, -ca);
      const w2 = v[5].copy(dir).multiplyScalar(D).addScaledVector(b, -Lb.L1).normalize();
      setLimb(Lb, b, f, Math.atan2(w2.dot(f), w2.dot(b)));
    }
    // ключица берёт часть поворота руки к цели
    function clavicle(side, t, k) {
      const sh = B["shoulder" + side], Lb = L[side];
      sh.quaternion.identity();
      Lb.b1.updateWorldMatrix(true, false);
      const S = v[9].setFromMatrixPosition(Lb.b1.matrixWorld);
      q[6].setFromRotationMatrix(sh.parent.matrixWorld);
      const rest = v[10].copy(Lb.b0).applyQuaternion(q[6]), want = v[11].subVectors(t, S).normalize();
      q[4].setFromUnitVectors(rest, want);
      q[5].copy(q[6]).invert().multiply(q[4]).multiply(q[6]);
      sh.quaternion.slerp(q[5], k);
    }
    // кулак — в точку t; aim — куда повернуть ось хвата (мир), k — насколько; wrist — постоянный сгиб кисти
    function handTo(side, t, pole, aim, k, wrist) {
      const Lb = L[side], tw = v[7].copy(t);
      for (let i = 0; i < 3; i++) {
        reach(Lb, tw, pole);
        Lb.b2.updateWorldMatrix(true, false);
        q[2].setFromRotationMatrix(Lb.b2.matrixWorld);
        q[3].copy(q[2]);
        if (wrist) q[3].multiply(wrist);
        if (aim) {
          q[4].setFromUnitVectors(v[8].copy(THUMB).applyQuaternion(q[3]), aim);
          q[5].identity().slerp(q[4], k);
          q[3].premultiply(q[5]);
        }
        Lb.b3.quaternion.copy(q[2].invert().multiply(q[3]));
        tw.copy(GRIP[side]).applyQuaternion(q[3]).negate().add(t);
      }
    }
    // щиколотка — в точку t, стопа — носком в fwd, подошвой к up
    function footTo(side, t, pole, fwd, up) {
      const Lb = L["f" + side];
      reach(Lb, t, pole);
      const x = v[12].copy(fwd).addScaledVector(up, -fwd.dot(up)).normalize(), z = v[13].crossVectors(x, up).normalize();
      m4.makeBasis(x, v[0].crossVectors(z, x), z);
      q[2].setFromRotationMatrix(m4);
      Lb.b2.updateWorldMatrix(true, false);
      q[3].setFromRotationMatrix(Lb.b2.matrixWorld);
      Lb.b3.quaternion.copy(q[3].invert().multiply(q[2]));
    }
    return {L, GRIP, THUMB, clavicle, handTo, footTo};
  }

  function makeHuman(T, look) {
    const h = People.make(T, look);
    const B = h.bones, lift = h.lift;
    const root = new T.Group(); root.add(h.root);
    const rig = makeRig(T, B);
    const M = (c, r = .6) => new T.MeshStandardMaterial({color: c, roughness: r, metalness: .05});
    const cyl = (r1, r2, hh, m, seg = 12) => new T.Mesh(new T.CylinderGeometry(r1, r2, hh, seg), m);
    // хват: центр кулака, ось предмета (−Y) — за большой палец
    const gq = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, -1, 0), rig.THUMB);
    const grip = new T.Group(); grip.position.copy(rig.GRIP.R); grip.quaternion.copy(gq); B.handR.add(grip);
    const gripL = new T.Group(); gripL.position.copy(rig.GRIP.L); gripL.quaternion.copy(gq); B.handL.add(gripL);
    // толщиномер: щуп смотрит вперёд из кулака
    const gauge = new T.Group(); grip.add(gauge);
    const gb = new T.Mesh(new T.BoxGeometry(.03, .13, .05), M("#f2b632", .5)); gb.position.y = .01; gauge.add(gb);
    const scr = new T.Mesh(new T.PlaneGeometry(.04, .045), new T.MeshBasicMaterial({color: 0x5dffb0}));
    scr.position.set(.016, .03, 0); scr.rotation.y = Math.PI / 2; gauge.add(scr);
    const probe = cyl(.007, .004, .06, M("#c9ced6", .3), 8); probe.position.y = -.085; gauge.add(probe);
    gauge.visible = false;
    // фонарик и луч
    const torch = new T.Group(); grip.add(torch);
    const tb = cyl(.019, .022, .17, M("#23262d", .4), 10); tb.position.y = -.02; torch.add(tb);
    const lens = new T.Mesh(new T.CircleGeometry(.02, 12), new T.MeshBasicMaterial({color: 0xfff6d8})); lens.rotation.x = Math.PI / 2; lens.position.y = -.106; torch.add(lens);
    const beam = new T.Mesh(new T.ConeGeometry(.3, 1.15, 24, 1, true), new T.MeshBasicMaterial({color: 0xfff1c2, transparent: true, opacity: .13, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide}));
    beam.position.y = -.69; torch.add(beam);
    const torchLight = new T.PointLight(0xfff0d0, 0, 2.4, 1.5); torchLight.position.y = -.25; torch.add(torchLight);
    torch.visible = false;
    // сканер — в левой руке, экраном к лицу
    const scan = new T.Group(); gripL.add(scan);
    const sb = new T.Mesh(new T.BoxGeometry(.032, .17, .1), M("#2a2f3a", .5)); sb.position.y = .03; scan.add(sb);
    const ss = new T.Mesh(new T.PlaneGeometry(.08, .09), new T.MeshBasicMaterial({color: 0x7fc4ff})); ss.position.set(-.017, .06, 0); ss.rotation.y = -Math.PI / 2; scan.add(ss);
    scan.visible = false;
    const shadow = new T.Mesh(new T.CircleGeometry(.34, 24), new T.MeshBasicMaterial({map: glowTex(T), color: 0x000000, transparent: true, opacity: .5, depthWrite: false}));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = .008; shadow.scale.set(1.25, 1.25, 1); root.add(shadow);
    const hipsY = B.hips.position.y;
    // середина тазобедренных суставов над корнем (для посадки в кресло)
    const hipJoint = new T.Vector3(...B.thighL.userData.h).add(new T.Vector3(...B.thighR.userData.h)).multiplyScalar(.5);
    const I = new T.Quaternion(), q = new T.Quaternion(), qs = new T.Quaternion(), qi = new T.Quaternion(), eul = new T.Euler();
    const rq = new T.Quaternion(), pv = new T.Vector3(), fv = new T.Vector3(), uv = new T.Vector3();
    const SAVE = {L: [0, 1, 2, 3].map(() => new T.Quaternion()), R: [0, 1, 2, 3].map(() => new T.Quaternion()), fL: [0, 1, 2].map(() => new T.Quaternion()), fR: [0, 1, 2].map(() => new T.Quaternion())};
    const ARMB = s => [B["shoulder" + s], B["arm" + s], B["forearm" + s], B["hand" + s]], LEGB = s => [B["thigh" + s], B["shin" + s], B["foot" + s]];
    const BONES = {L: ARMB("L"), R: ARMB("R"), fL: LEGB("L"), fR: LEGB("R")};
    const POLE = {L: [-.35, -1, -.55], R: [-.35, -1, .55], fL: [1, .25, -.12], fR: [1, .25, .12]};
    const val = x => typeof x === "function" ? x() : x;
    const me = {
      root, head: B.head, bones: B, gauge, torch, beam, screen: scr, scan, scanScreen: ss, shadow, human: true, hipsY, hipJoint, rig,
      heading: 0, phase: 0, walk: 0, lean: 0, crouch: 0, nod: 0, look: 0, sit: 0, drop: 0, pelvis: 0, roll: 0, twist: 0, tilt: 0,
      armR: null, armL: null, shake: 0, watch: null, t: Math.random() * 10, ground: 0,
      ik: {L: null, R: null, fL: null, fR: null},
      update(dt, time) {
        this.t += dt;
        if (this.watch && this.walk < .05 && !this.busy) {
          const w = this.watch.root.position, a = Math.atan2(-(w.z - root.position.z), w.x - root.position.x);
          let d = a - this.heading; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
          this.heading += d * Math.min(1, dt * 2.2);
        }
        const w = this.walk, ph = this.phase, s = Math.sin(ph), cr = this.crouch, st = this.sit;
        root.rotation.y = this.heading;
        if (!this.seated) root.position.y = this.ground + lift;
        shadow.visible = !this.seated;
        B.hips.position.y = hipsY - cr * .34 - this.drop + Math.abs(Math.cos(ph)) * .028 * w;
        B.hips.rotation.set(0, s * .07 * w, this.pelvis);
        B.thighL.rotation.set(-.03 - st * .06, 0, s * .5 * w + cr * 1.2 + st * 1.6);
        B.thighR.rotation.set(.03 + st * .06, 0, -s * .5 * w + cr * 1.2 + st * 1.6);
        B.shinL.rotation.set(0, 0, -Math.max(0, -Math.sin(ph + 1.1)) * .9 * w - cr * 2.15 - st * .78);
        B.shinR.rotation.set(0, 0, -Math.max(0, Math.sin(ph + 1.1)) * .9 * w - cr * 2.15 - st * .78);
        B.footL.rotation.set(0, 0, cr * .95 - st * .45 - (s * .5 * w) * .3);
        B.footR.rotation.set(0, 0, cr * .95 - st * .45 + (s * .5 * w) * .3);
        const lean = -this.lean - .05 * w - cr * .22 + st * .14 + Math.sin(this.t * 1.7) * .01, yaw = -s * .1 * w + this.twist, roll = this.roll;
        B.spine1.rotation.set(roll * .3, yaw * .3, lean * .3); B.spine2.rotation.set(roll * .35, yaw * .35, lean * .35); B.chest.rotation.set(roll * .35, yaw * .35, lean * .35);
        const hz = -this.nod + this.lean * .35 + cr * .12 - st * .1 + Math.sin(this.t * .9) * .025, hy = this.look + Math.sin(this.t * .6) * .06;
        B.neck.rotation.set(this.tilt * .4, hy * .35, hz * .4); B.head.rotation.set(this.tilt * .6, hy * .65, hz * .6);
        const sway = Math.sin(this.t * 1.4) * .03;
        // руки: [мах вперёд, сгиб локтя (0 — прямая), поворот]
        const arm = (side, a, sg) => {
          let ey = 0, ez, el;
          if (a) { ey = a[2] || 0; ez = a[0]; el = a[1]; }
          else { ez = sg * s * .42 * w + (sg > 0 ? -sway : sway); el = .2 + .28 * w; }
          eul.set(0, ey, ez, "XYZ"); q.setFromEuler(eul);
          qs.copy(I).slerp(q, .3);
          B["shoulder" + side].quaternion.copy(qs);
          qi.copy(qs).invert().multiply(q);
          B["arm" + side].quaternion.copy(qi);
          const Lb = rig.L[side];
          B["forearm" + side].quaternion.setFromAxisAngle(Lb.h0, el - Lb.beta0);
          B["hand" + side].quaternion.identity();
        };
        arm("R", this.armR, 1); arm("L", this.armL, -1);
        if (this.shake && !this.ik.R) B.forearmR.quaternion.multiply(qi.setFromAxisAngle(rig.L.R.h0, Math.sin(time * 19) * .16 * this.shake));
        // IK поверх позы
        const K = this.ik;
        if ((K.L && K.L.w > .001) || (K.R && K.R.w > .001) || (K.fL && K.fL.w > .001) || (K.fR && K.fR.w > .001)) {
          root.updateWorldMatrix(true, false);
          rq.setFromRotationMatrix(root.matrixWorld);
          for (const side of ["L", "R", "fL", "fR"]) {
            const k = K[side]; if (!k || !(k.w > .001)) continue;
            const bones = BONES[side], save = SAVE[side];
            bones.forEach((b, i) => save[i].copy(b.quaternion));
            const t = val(k.t), pole = pv.fromArray(k.pole || POLE[side]).normalize().applyQuaternion(rq);
            if (side.length === 1) {
              rig.clavicle(side, t, k.clav ?? .22);
              rig.handTo(side, t, pole, k.aim ? val(k.aim) : null, k.k ?? 1, k.wrist || null);
            } else {
              const fwd = k.fwd ? val(k.fwd) : fv.set(1, 0, 0).applyQuaternion(rq);
              const up = k.up ? val(k.up) : uv.set(0, 1, 0);
              rig.footTo(side.slice(1), t, pole, fwd, up);
            }
            if (k.w < .999) bones.forEach((b, i) => b.quaternion.copy(save[i].slerp(b.quaternion, k.w)));
          }
        }
        beam.material.opacity = .11 + Math.sin(this.t * 29) * .012;
        torchLight.intensity = torch.visible ? 1.5 : 0;
      },
    };
    return me;
  }

  // ---------------- город ----------------
  function buildCity(T, scene, P) {
    // небо: купол с градиентом и солнечным пятном
    const sky = new T.Mesh(new T.SphereGeometry(160, 32, 16), new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fog: false,
      uniforms: {uZen: {value: col(T, P.zen)}, uMid: {value: col(T, P.mid)}, uHor: {value: col(T, P.hor)}, uSunC: {value: col(T, P.sunC)}, uSunDir: {value: v3(T, P.sunDir).normalize()}},
      vertexShader: "varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }",
      fragmentShader: `uniform vec3 uZen, uMid, uHor, uSunC, uSunDir; varying vec3 vD;
        void main(){ float y = vD.y; vec3 c = mix(uHor, uMid, smoothstep(0.0, 0.2, y)); c = mix(c, uZen, smoothstep(0.14, 0.7, y));
          float s = max(dot(normalize(vD), uSunDir), 0.0); c += uSunC * (pow(s, 6.0) * 0.32 + pow(s, 90.0) * 0.9);
          gl_FragColor = vec4(c, 1.0); }`,
    }));
    sky.renderOrder = -10; scene.add(sky);
    if (P.stars) {
      const n = 260, pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, y = .25 + Math.random() * .75, r = Math.sqrt(1 - y * y);
        pos[i * 3] = Math.cos(a) * r * 150; pos[i * 3 + 1] = y * 150; pos[i * 3 + 2] = Math.sin(a) * r * 150;
      }
      const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(pos, 3));
      const st = new T.Points(g, new T.PointsMaterial({color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: .55 * P.stars, fog: false, depthWrite: false}));
      st.renderOrder = -9; sky.add(st);
    }

    const tex = (w, h, draw, rep) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
      const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; if (rep) t.repeat.set(rep[0], rep[1]); t.anisotropy = 4; return t;
    };
    const rnd = (a, b) => a + Math.random() * (b - a);
    // асфальт
    const asph = tex(512, 512, (x, w, h) => {
      x.fillStyle = P.asphalt; x.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { const g = Math.random() < .5 ? 0 : 255; x.fillStyle = `rgba(${g},${g},${g},${Math.random() * .07})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
      x.strokeStyle = "rgba(0,0,0,.18)"; x.lineWidth = 1.2;
      for (let i = 0; i < 7; i++) { x.beginPath(); let px = Math.random() * w, py = Math.random() * h; x.moveTo(px, py); for (let k = 0; k < 6; k++) { px += rnd(-30, 30); py += rnd(-30, 30); x.lineTo(px, py); } x.stroke(); }
      x.fillStyle = "rgba(0,0,0,.08)"; for (let i = 0; i < 8; i++) { x.beginPath(); x.ellipse(Math.random() * w, Math.random() * h, rnd(20, 60), rnd(8, 20), Math.random() * 3, 0, 7); x.fill(); }
    }, [24, 24]);
    const ground = new T.Mesh(new T.PlaneGeometry(240, 240), new T.MeshStandardMaterial({map: asph, roughness: .92, metalness: 0}));
    ground.rotation.x = -Math.PI / 2; scene.add(ground);
    // тротуары: ближний (за спиной у камеры) и дальний — плитка
    const tiles = tex(256, 256, (x, w, h) => {
      x.fillStyle = P.walk; x.fillRect(0, 0, w, h);
      for (let i = 0; i < 2500; i++) { const g = Math.random() < .5 ? 0 : 255; x.fillStyle = `rgba(${g},${g},${g},${Math.random() * .06})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
      x.strokeStyle = "rgba(0,0,0,.28)"; x.lineWidth = 3;
      for (let k = 0; k <= 4; k++) { x.beginPath(); x.moveTo(0, k * 64); x.lineTo(w, k * 64); x.stroke(); }
      for (let r = 0; r < 4; r++) for (let k = 0; k <= 2; k++) { const xx = k * 128 + (r % 2) * 64; x.beginPath(); x.moveTo(xx, r * 64); x.lineTo(xx, r * 64 + 64); x.stroke(); }
    }, [1, 1]);
    const walk = (z0, z1) => {
      const g = new T.PlaneGeometry(240, z1 - z0); const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 240 / 2, uv.getY(i) * (z1 - z0) / 2);
      const m = new T.Mesh(g, new T.MeshStandardMaterial({map: tiles, roughness: .95}));
      m.rotation.x = -Math.PI / 2; m.position.set(0, .07, (z0 + z1) / 2); scene.add(m);
      const curb = new T.Mesh(new T.BoxGeometry(240, .12, .2), new T.MeshStandardMaterial({color: P === PAL.day ? 0xb9b8b2 : 0x77747c, roughness: .85}));
      curb.position.set(0, .06, z0 < 0 ? z1 - .1 : z0 + .1); scene.add(curb);
    };
    walk(1.45, 9); walk(-13, -7.6);
    // разметка: прерывистая осевая и границы парковочных мест
    const paint = new T.MeshBasicMaterial({color: 0xe9e6dc, transparent: true, opacity: P === PAL.day ? .85 : .6});
    for (let x = -60; x < 60; x += 6) { const m = new T.Mesh(new T.PlaneGeometry(3, .14), paint); m.rotation.x = -Math.PI / 2; m.position.set(x, .004, -3.4); scene.add(m); }
    [-9.4, -3.15, 3.2, 9.4].forEach(x => { const m = new T.Mesh(new T.PlaneGeometry(.12, 2.3), paint); m.rotation.x = -Math.PI / 2; m.position.set(x, .004, .25); scene.add(m); });
    { const m = new T.Mesh(new T.PlaneGeometry(240, .12), paint); m.rotation.x = -Math.PI / 2; m.position.set(0, .004, -.95); scene.add(m); }
    // дома по обеим сторонам: фасады с окнами (вечером часть окон горит)
    const fac = tex(512, 512, (x, w, h) => {
      x.fillStyle = "#fff"; x.fillRect(0, 0, w, h);
      x.fillStyle = "rgba(0,0,0,.08)"; for (let k = 0; k < 4; k++) x.fillRect(0, k * 128 + 120, w, 8);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
        x.fillStyle = "#2a3140"; x.fillRect(c * 128 + 30, r * 128 + 26, 68, 76);
        x.fillStyle = "rgba(255,255,255,.12)"; x.fillRect(c * 128 + 34, r * 128 + 30, 28, 68);
        x.fillStyle = "rgba(0,0,0,.25)"; x.fillRect(c * 128 + 62, r * 128 + 26, 4, 76);
      }
    });
    const lit = tex(512, 512, (x, w, h) => {
      x.fillStyle = "#000"; x.fillRect(0, 0, w, h);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (Math.random() < P.winLit) {
        const warm = Math.random() < .8; x.fillStyle = warm ? `rgb(255,${190 + Math.random() * 40 | 0},${110 + Math.random() * 40 | 0})` : "rgb(170,210,255)";
        x.fillRect(c * 128 + 30, r * 128 + 26, 68, 76);
      }
    });
    const house = (x0, z, w, h, d, color) => {
      const g = new T.BoxGeometry(w, h, d), uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 12, uv.getY(i) * h / 12);
      const m = new T.Mesh(g, new T.MeshStandardMaterial({map: fac, color, roughness: .9, emissive: P.winLit ? 0xffffff : 0x000000, emissiveMap: P.winLit ? lit : null, emissiveIntensity: P.winLit ? .9 : 0}));
      m.position.set(x0, h / 2, z); scene.add(m);
      const roof = new T.Mesh(new T.BoxGeometry(w + .3, .3, d + .3), new T.MeshStandardMaterial({color: 0x2d2b33, roughness: .9}));
      roof.position.set(x0, h + .15, z); scene.add(roof);
    };
    let x = -70; while (x < 70) { const w = rnd(9, 16); house(x + w / 2, -19, w - .6, rnd(9, 24), 12, pick(P.facade, Math.random() * 99 | 0)); x += w; }
    x = -70; while (x < 70) { const w = rnd(9, 16); house(x + w / 2, 16, w - .6, rnd(8, 18), 12, pick(P.facade, Math.random() * 99 | 0)); x += w; }
    // деревья и фонари
    const trunkM = new T.MeshStandardMaterial({color: 0x3b2b22, roughness: 1}), leafM = new T.MeshStandardMaterial({color: P === PAL.day ? 0x4f7a3a : 0x2a3b2c, roughness: 1, flatShading: true});
    const tree = (tx, tz, s) => {
      const tr = new T.Mesh(new T.CylinderGeometry(.1 * s, .14 * s, 2.2 * s, 7), trunkM); tr.position.set(tx, 1.1 * s, tz); scene.add(tr);
      [[0, 2.7, 0, 1.1], [.5, 2.3, .3, .8], [-.45, 2.4, -.2, .85], [.1, 3.3, -.1, .75]].forEach(([dx, dy, dz, r]) => {
        const l = new T.Mesh(new T.IcosahedronGeometry(r * s, 1), leafM); l.position.set(tx + dx * s, dy * s, tz + dz * s); scene.add(l);
      });
    };
    [-21, -9, 15, 27].forEach(tx => tree(tx, -9.2, rnd(.9, 1.2)));
    [-16, 13].forEach(tx => tree(tx, 3.1, 1));
    const poleM = new T.MeshStandardMaterial({color: 0x202128, roughness: .6, metalness: .3});
    const lamp = (lx, lz, dir) => {
      const pole = new T.Mesh(new T.CylinderGeometry(.06, .08, 5, 8), poleM); pole.position.set(lx, 2.5, lz); scene.add(pole);
      const arm = new T.Mesh(new T.BoxGeometry(.08, .08, 1.3), poleM); arm.position.set(lx, 4.95, lz + dir * .6); scene.add(arm);
      const head = new T.Mesh(new T.BoxGeometry(.5, .12, .28), poleM); head.position.set(lx, 4.9, lz + dir * 1.2); scene.add(head);
      if (!P.lamps) return;
      const bulb = new T.Mesh(new T.PlaneGeometry(.42, .2), new T.MeshBasicMaterial({color: 0xffe2a8})); bulb.rotation.x = Math.PI / 2; bulb.position.set(lx, 4.835, lz + dir * 1.2); scene.add(bulb);
      const gl = new T.Sprite(new T.SpriteMaterial({map: glowTex(T), color: 0xffc777, transparent: true, opacity: .75, blending: T.AdditiveBlending, depthWrite: false, fog: false}));
      gl.scale.set(3.2, 3.2, 1); gl.position.set(lx, 4.75, lz + dir * 1.2); scene.add(gl);
      const pool = new T.Mesh(new T.CircleGeometry(3.4, 32), new T.MeshBasicMaterial({map: glowTex(T), color: 0xffa958, transparent: true, opacity: .3, blending: T.AdditiveBlending, depthWrite: false}));
      pool.rotation.x = -Math.PI / 2; pool.position.set(lx, .015, lz + dir * 1.8); scene.add(pool);
    };
    [-27, -12, 3, 18, 33].forEach(lx => lamp(lx, -7.95, 1));
    [-17, 11].forEach(lx => lamp(lx, 1.8, -1));
  }

  // ---------------- мастерская: бетонный пол, стены с полосой, щит с инструментом, лампы ----------------
  function buildGarage(T, scene, P) {
    const tex = (w, h, draw, rep) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
      const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; if (rep) t.repeat.set(rep[0], rep[1]); t.anisotropy = 4; return t;
    };
    const rnd = (a, b) => a + Math.random() * (b - a);
    const concrete = tex(512, 512, (x, w, h) => {
      x.fillStyle = "#68696d"; x.fillRect(0, 0, w, h);
      for (let i = 0; i < 12000; i++) { const g = Math.random() < .5 ? 0 : 255; x.fillStyle = `rgba(${g},${g},${g},${Math.random() * .06})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
      for (let i = 0; i < 6; i++) {
        const gx = Math.random() * w, gy = Math.random() * h, r = rnd(20, 70), g = x.createRadialGradient(gx, gy, 0, gx, gy, r);
        g.addColorStop(0, "rgba(20,18,16,.35)"); g.addColorStop(1, "rgba(20,18,16,0)"); x.fillStyle = g; x.beginPath(); x.arc(gx, gy, r, 0, 7); x.fill();
      }
      x.strokeStyle = "rgba(0,0,0,.28)"; x.lineWidth = 2; x.strokeRect(1, 1, w - 2, h - 2);
    }, [7, 5]);
    const floor = new T.Mesh(new T.PlaneGeometry(14, 10), new T.MeshStandardMaterial({map: concrete, roughness: .94, metalness: 0}));
    floor.rotation.x = -Math.PI / 2; scene.add(floor);
    const wallTex = tex(512, 512, (x, w, h) => {
      x.fillStyle = "#b9b6ad"; x.fillRect(0, 0, w, h);
      x.fillStyle = "rgba(0,0,0,.05)"; for (let i = 0; i < w; i += 64) x.fillRect(i, 0, 3, h);
      x.fillStyle = "#3e4148"; x.fillRect(0, h * .7, w, h * .3);
      for (let i = 0; i < w; i += 32) { x.fillStyle = (i / 32) % 2 ? "#1f2126" : "#f2c230"; x.beginPath(); x.moveTo(i, h * .66); x.lineTo(i + 32, h * .66); x.lineTo(i + 16, h * .7); x.lineTo(i - 16, h * .7); x.fill(); }
      for (let i = 0; i < 3000; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * .04})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    }, [4, 1]);
    // коробка комнаты без пола: низ коробки ушёл бы в одну плоскость с полом и мерцал
    const walls = new T.Mesh(new T.BoxGeometry(14, 4.2, 10), [0, 1, 2, 3, 4, 5].map(i => i === 2 || i === 3
      ? new T.MeshStandardMaterial({color: 0x2a2c31, roughness: .95, side: T.BackSide, visible: i === 2})
      : new T.MeshStandardMaterial({map: wallTex, roughness: .9, side: T.BackSide})));
    walls.position.y = 2.1 - .03; scene.add(walls);
    // щит с инструментом на стене за машиной
    const board = tex(512, 256, (x, w, h) => {
      x.fillStyle = "#c59a5f"; x.fillRect(0, 0, w, h);
      x.fillStyle = "rgba(60,40,20,.55)"; for (let i = 8; i < w; i += 16) for (let j = 8; j < h; j += 16) { x.beginPath(); x.arc(i, j, 2.2, 0, 7); x.fill(); }
      const tool = (cx, cy, len, ang, color, head) => { x.save(); x.translate(cx, cy); x.rotate(ang); x.fillStyle = color;
        x.fillRect(-4, 0, 8, len); if (head === "ring") { x.beginPath(); x.arc(0, -6, 11, 0, 7); x.fill(); x.fillStyle = "#c59a5f"; x.beginPath(); x.arc(0, -6, 5, 0, 7); x.fill(); }
        else if (head === "box") x.fillRect(-14, -12, 28, 14); else { x.fillStyle = "#e4473c"; x.fillRect(-6, len - 30, 12, 30); } x.restore(); };
      for (let i = 0; i < 7; i++) tool(40 + i * 26, 40, 70 + i * 6, 0, "#9aa1a9", "ring");
      tool(250, 40, 110, 0, "#5f646b", "box"); tool(285, 40, 90, 0, "#7d838b", "box");
      for (let i = 0; i < 5; i++) tool(330 + i * 22, 50, 90, 0, "#b8bdc4", "screw");
      x.fillStyle = "#2b63c9"; x.fillRect(450, 150, 50, 70); x.fillStyle = "#1d2230"; x.fillRect(458, 160, 34, 22);
    });
    const pb = new T.Mesh(new T.PlaneGeometry(3.4, 1.7), new T.MeshStandardMaterial({map: board, roughness: .8}));
    pb.position.set(-.6, 2.15, 4.97); pb.rotation.y = Math.PI; scene.add(pb);
    // красный инструментальный ящик, стопка шин, верстак
    const M = (c, r = .6, m = .2) => new T.MeshStandardMaterial({color: c, roughness: r, metalness: m});
    const chest = new T.Mesh(new T.BoxGeometry(1.1, 1.0, .55), M(0xb8231d, .45, .35)); chest.position.set(3.4, .5, 4.6); scene.add(chest);
    for (let i = 0; i < 5; i++) { const d = new T.Mesh(new T.BoxGeometry(1.0, .012, .02), M(0xd0d4da, .3, .8)); d.position.set(3.4, .2 + i * .16, 4.32); scene.add(d); }
    for (let i = 0; i < 4; i++) { const t = new T.Mesh(new T.TorusGeometry(.3, .11, 10, 24), M(0x16171a, .9, 0)); t.rotation.x = Math.PI / 2; t.position.set(-4.6, .11 + i * .22, 4.2); scene.add(t); }
    const bench = new T.Mesh(new T.BoxGeometry(2.4, .08, .8), M(0x6b4a2e, .8, 0)); bench.position.set(5.2, .92, 1.4); bench.rotation.y = Math.PI / 2; bench.name = "bench"; scene.add(bench);
    for (const dz of [-1, 1]) { const leg = new T.Mesh(new T.BoxGeometry(.06, .9, .7), M(0x2c2f35)); leg.position.set(5.2, .45, 1.4 + dz * 1.05); leg.name = "bench"; scene.add(leg); }
    // лампы дневного света под потолком
    const tube = new T.MeshBasicMaterial({color: 0xfff6e6});
    for (const x of [-2.5, 0, 2.5]) {
      const l = new T.Mesh(new T.BoxGeometry(1.6, .05, .12), tube); l.position.set(x, 4.1, 0); scene.add(l);
      const gl = new T.Sprite(new T.SpriteMaterial({map: glowTex(T), color: 0xfff1d8, transparent: true, opacity: .35, blending: T.AdditiveBlending, depthWrite: false, fog: false}));
      gl.scale.set(3.2, 1.2, 1); gl.position.set(x, 4.05, 0); scene.add(gl);
    }
  }

  // ---------------- сцена ----------------
  function build(T, host, P) {
    const cv = host.querySelector("canvas");
    const renderer = new T.WebGLRenderer({canvas: cv, antialias: true, alpha: false, powerPreference: "high-performance"});
    renderer.setClearColor(new T.Color(P.hor), 1);
    const scene = new T.Scene();
    scene.fog = P.garage ? new T.Fog(new T.Color(P.fog), 14, 40) : new T.Fog(new T.Color(P.fog), 22, 95);
    const camera = new T.PerspectiveCamera(40, 1, .1, 400);
    const keyDir = v3(T, P.key).normalize(), sunDir = v3(T, P.sunDir).normalize();
    const shared = {uLight: {value: keyDir}, uCam: {value: new T.Vector3()}, uSunDir: {value: sunDir},
                    uP0: {value: new T.Vector3()}, uP1: {value: new T.Vector3()}, uP2: {value: new T.Vector3()},
                    uC0: {value: new T.Vector3()}, uC1: {value: new T.Vector3()}, uC2: {value: new T.Vector3()}};
    scene.add(new T.HemisphereLight(col(T, P.hemiS), col(T, P.hemiG), P.hemiI));
    const key = new T.DirectionalLight(col(T, P.keyC), P.keyI); key.position.copy(keyDir).multiplyScalar(20); scene.add(key);
    const rim = new T.DirectionalLight(col(T, P.rimC), P.rimI); rim.position.copy(sunDir).multiplyScalar(20); scene.add(rim);
    if (P.garage) buildGarage(T, scene, P); else buildCity(T, scene, P);

    let W = 0, H = 0, focusY = .4;
    const lens = {tanU: .4, tanD: .6, tanH: .3, zoom: 1};
    function resize() {
      const r = host.getBoundingClientRect(); if (!r.width) return;
      W = r.width; H = r.height;
      renderer.setPixelRatio(Math.min(W < 600 ? 2 : 1.5, window.devicePixelRatio || 1)); renderer.setSize(W, H, false);
      project();
    }
    // точка, куда смотрит камера, — в верхней части экрана: снизу карточка
    function project() {
      const a = W / H;
      camera.aspect = a;
      const vis = (a < .75 ? 54 : a < 1.1 ? 46 : 36) / lens.zoom;          // видимый угол по вертикали
      const full = H / (1 - Math.abs(.5 - focusY) * 2), off = full / 2 - focusY * H;
      camera.fov = 2 * Math.atan(Math.tan(vis * Math.PI / 360) * full / H) * 180 / Math.PI;
      const tv = Math.tan(vis * Math.PI / 360);
      lens.tanU = 2 * focusY * tv; lens.tanD = 2 * (1 - focusY) * tv; lens.tanH = a * tv;
      camera.setViewOffset(W, full, 0, off, W, H);
      camera.updateProjectionMatrix();
    }
    const ro = new ResizeObserver(resize); ro.observe(host); resize();

    const cam = {pos: new T.Vector3(8, 3, 9), look: new T.Vector3(0, .8, 0), from: null, to: null, t0: 0, dur: 1, follow: null};
    const far = () => { const a = W / Math.max(1, H); return a < .62 ? 1.12 : a < .9 ? 1.05 : 1; };
    const shot = s => {
      const look = v3(T, s.look), p = v3(T, s.pos);
      return {pos: s.abs ? p : look.clone().add(p.sub(look).multiplyScalar(far() * (s.k || 1))), look};
    };
    // кадр, в который точно влезают все точки (машина, люди) при любом соотношении сторон экрана
    function fit({pts, az, el = .2, pad = .1, bottom = .6, lift = 0}) {
      const box = new T.Box3(); pts.forEach(p => box.expandByPoint(v3(T, p)));
      const c = box.getCenter(new T.Vector3()); c.y += lift;
      const v = new T.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
      const right = new T.Vector3().crossVectors(v.clone().negate(), new T.Vector3(0, 1, 0)).normalize();
      const up = new T.Vector3().crossVectors(right, v.clone().negate()).normalize();
      const k = 1 - pad, tD = 2 * (bottom - focusY) * (lens.tanD / (2 * (1 - focusY)));
      let D = 1;
      pts.forEach(q => {
        const rel = v3(T, q).sub(c), r = rel.dot(right), u = rel.dot(up), z = rel.dot(v);
        D = Math.max(D, z + Math.abs(r) / (lens.tanH * k), z + (u > 0 ? u / (lens.tanU * k) : -u / (tD * k)));
      });
      return {pos: c.clone().addScaledVector(v, D).toArray(), look: c.toArray(), abs: true};
    }
    const api = {
      T, scene, camera, renderer, shared, pal: P, cars: {}, people: {}, fx: [], bubbles: [], time: 0, speed: 1.65, base: 1.65, onFrame: [],
      fit,
      // где на экране (доля высоты сверху) окажется точка, на которую смотрит камера
      focusAt(y) { focusY = clamp(y, .2, .6); project(); },
      cut(s) { const v = shot(s); cam.pos.copy(v.pos); cam.look.copy(v.look); cam.from = cam.to = null; cam.follow = cam.rig = null; },
      move(s, dur = 1.6) { const v = shot(s); cam.from = {pos: cam.pos.clone(), look: cam.look.clone()}; cam.to = v; cam.t0 = api.time; cam.dur = dur; cam.follow = cam.rig = null; },
      follow(p, off, look, rate = 2.6) { cam.to = cam.from = cam.rig = null; cam.follow = {p, off: v3(T, off).multiplyScalar(far()), look: v3(T, look), rate}; },
      // кадр-функция: fn(t) → {pos, look} каждый кадр; blend — плавный переход из текущего кадра
      rig(fn, blend = 0) { cam.to = cam.from = cam.follow = null; cam.rig = {fn, t0: api.time, blend, pos: cam.pos.clone(), look: cam.look.clone()}; },
      // зум: 1 — обычный угол, больше — крупнее
      zoom(z, dur = 0) {
        const z0 = lens.zoom;
        if (!dur) { lens.zoom = z; project(); return Promise.resolve(); }
        return api.tween(dur, k => { lens.zoom = lerp(z0, z, ease(k)); project(); });
      },
      wait(sec) { const until = api.time + sec; return new Promise(res => api.fx.push({until, done: res})); },
      tween(dur, fn) {
        const t0 = api.time;
        return new Promise(res => api.fx.push({tick: () => { const k = clamp((api.time - t0) / dur, 0, 1); fn(k); return k >= 1; }, done: res}));
      },
      every(fn) { api.onFrame.push(fn); return () => { api.onFrame = api.onFrame.filter(f => f !== fn); }; },
      // кадр для итогов: отдельный рендер в «широкой» картинке
      snapshot(s, w = 960, h = 600) {
        try {
          if (renderer.getContext().isContextLost()) return null;
          const pr = renderer.getPixelRatio();
          renderer.setPixelRatio(1); renderer.setSize(w, h, false);
          camera.clearViewOffset(); camera.aspect = w / h; camera.fov = 34; camera.updateProjectionMatrix();
          const look = v3(T, s.look); camera.position.copy(v3(T, s.pos)); camera.lookAt(look);
          shared.uCam.value.copy(camera.position);
          renderer.render(scene, camera);
          const url = cv.toDataURL("image/jpeg", .88);
          renderer.setPixelRatio(pr); resize();
          return url;
        } catch (e) { resize(); return null; }
      },
    };
    function place(dt) {
      if (cam.rig) {
        const r = cam.rig, v = r.fn(api.time - r.t0), k = r.blend > 0 ? ease(clamp((api.time - r.t0) / r.blend, 0, 1)) : 1;
        cam.pos.lerpVectors(r.pos, v.pos, k); cam.look.lerpVectors(r.look, v.look, k);
      } else if (cam.follow) {
        const f = cam.follow, p = f.p.root.position, k = 1 - Math.exp(-dt * f.rate);
        cam.pos.lerp(p.clone().add(f.off), k); cam.look.lerp(p.clone().add(f.look), k);
      } else if (cam.to) {
        const k = ease(clamp((api.time - cam.t0) / cam.dur, 0, 1));
        cam.pos.lerpVectors(cam.from.pos, cam.to.pos, k); cam.look.lerpVectors(cam.from.look, cam.to.look, k);
        if (k >= 1) cam.from = cam.to = null;
      }
      const tt = performance.now() / 1000;
      camera.position.set(cam.pos.x + Math.sin(tt * .31) * .06, cam.pos.y + Math.sin(tt * .23) * .035, cam.pos.z + Math.cos(tt * .27) * .06);
      camera.lookAt(cam.look);
      shared.uCam.value.copy(camera.position);
    }
    let raf = 0, last = performance.now(), alive = true;
    function frame(rdt, draw) {
      const dt = rdt * api.speed;
      api.time += dt;
      api.fx = api.fx.filter(f => {
        if (f.until !== undefined) { if (api.time >= f.until) { f.done(); return false; } return true; }
        if (f.tick()) { f.done && f.done(); return false; }
        return true;
      });
      api.onFrame.slice().forEach(fn => fn(dt));
      for (const p of Object.values(api.people)) p.update(dt, api.time);
      if (!W) resize();
      if (W) { place(rdt * Math.min(api.speed, 3)); if (draw) renderer.render(scene, camera); }
      if (draw) bubbles();
    }
    function loop(now) {
      if (!alive) return;
      const rdt = Math.min(.05, (now - last) / 1000); last = now;
      if (!window.__meetManual) frame(rdt, true);
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);
    api.step = (dt, draw = true) => { if (alive) frame(dt, draw); };

    // реплики над головами и всплывающие значки
    const tmp = new T.Vector3();
    let topY = 120;
    function bubbles() {
      if (api.bubbles.length) {
        const t = host.querySelector(".mx-top");
        topY = typeof api.topInset === "function" ? api.topInset() : t ? t.getBoundingClientRect().bottom : 120;
      }
      for (const b of api.bubbles) {
        b.anchor(tmp); tmp.project(camera);
        if (!b.w) { b.w = b.el.offsetWidth || 120; b.h = b.el.offsetHeight || 36; }
        const x = clamp((tmp.x * .5 + .5) * W, b.w / 2 + 8, W - b.w / 2 - 8), y = clamp((-tmp.y * .5 + .5) * H, topY + b.h + 14, H);
        b.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
        b.el.classList.toggle("on", tmp.z < 1 && Math.abs(tmp.x) < 1.08 && tmp.y > -1 && tmp.y < .97 && api.time < b.until);
      }
      api.bubbles = api.bubbles.filter(b => { if (api.time > b.until + .5) { b.el.remove(); return false; } return true; });
    }
    const layer = host.querySelector(".mx-bubbles");
    api.say = (who, text, sec = 2.4) => {
      const p = api.people[who]; if (!p || !text) return;
      api.bubbles.filter(b => b.who === who).forEach(b => { b.until = Math.min(b.until, api.time); });
      const el = document.createElement("div");
      el.className = `mx-bubble ${who === "me" ? "me" : "them"}`; el.textContent = text; layer.appendChild(el);
      api.bubbles.push({el, who, until: api.time + sec, anchor: v => { p.head.getWorldPosition(v); v.y += p.human ? .36 : .3; return v; }});
    };
    api.pop = (pos, text, sec = 1.2, cls = "") => {
      const el = document.createElement("div");
      el.className = `mx-pop ${cls}`; el.textContent = text; layer.appendChild(el);
      const t0 = api.time, base = pos.clone();
      api.bubbles.push({el, until: api.time + sec, anchor: v => v.set(base.x, base.y + (api.time - t0) * .32, base.z)});
    };
    api.dispose = () => {
      alive = false; cancelAnimationFrame(raf); ro.disconnect();
      const keepG = new Set([...[...GEOS.values()].flatMap(G => [G.body, G.glass, G.hood, G.door, G.doorGlass, G.doorL, G.doorLGlass, ...G.wheels.map(w => w.g)]),
                             ...(INTERIOR ? INTERIOR.geos : []), ...Object.values(STEER_G)]);
      const keepT = new Set(Object.values(TEX));
      scene.traverse(o => {
        if (o.geometry && !keepG.has(o.geometry)) o.geometry.dispose();
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        mats.forEach(m => { ["map", "emissiveMap"].forEach(k => { if (m[k] && !keepT.has(m[k])) m[k].dispose(); }); m.dispose(); });
      });
      Object.values(TEX).forEach(t => t.dispose());
      renderer.dispose(); try { renderer.forceContextLoss(); } catch (e) {}
    };
    return api;
  }

  // ---------------- движения ----------------
  const angTo = (from, x, z) => Math.atan2(-(z - from.z), x - from.x);
  const groundAt = z => .07 * smooth(1.32, 1.58, z);
  function turnTo(S, who, ang, dur = .3) {
    const p = S.people[who], a0 = p.heading;
    let d = ang - a0; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
    if (Math.abs(d) < .02) return Promise.resolve();
    return S.tween(dur * Math.min(1, Math.abs(d) / 1.2 + .3), k => { p.heading = a0 + d * easeOut(k); });
  }
  // идти по точкам: плавный разгон и остановка, повороты по ходу
  async function walk(S, who, pts, speed = 1.55, face = null) {
    const p = S.people[who], pos = p.root.position;
    const path = [[pos.x, pos.z], ...pts];
    const segs = []; let total = 0;
    for (let i = 1; i < path.length; i++) { const d = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); if (d > .01) { segs.push({a: path[i - 1], b: path[i], d, s: total}); total += d; } }
    if (!segs.length) return;
    p.busy = true;
    await turnTo(S, who, face ?? Math.atan2(-(segs[0].b[1] - segs[0].a[1]), segs[0].b[0] - segs[0].a[0]), .28);
    // трапеция скорости: разгон ta, ровный ход, торможение ta
    const ta = Math.min(.3, total / speed / 2), dur = total / speed + ta, vmax = total / (dur - ta);
    let lastD = 0;
    await S.tween(dur, k => {
      const t = k * dur;
      const dd = clamp(t < ta ? vmax * t * t / (2 * ta) : t > dur - ta ? total - vmax * (dur - t) * (dur - t) / (2 * ta) : vmax * (t - ta / 2), 0, total);
      const sg = segs.find(s => dd <= s.s + s.d + 1e-6) || segs[segs.length - 1];
      const u = clamp((dd - sg.s) / sg.d, 0, 1);
      pos.x = lerp(sg.a[0], sg.b[0], u); pos.z = lerp(sg.a[1], sg.b[1], u);
      p.ground = groundAt(pos.z);
      // поворот по ходу движения, сглаженно
      const look = Math.min(total, dd + .45), sl = segs.find(s => look <= s.s + s.d + 1e-6) || segs[segs.length - 1];
      const ul = clamp((look - sl.s) / sl.d, 0, 1), lx = lerp(sl.a[0], sl.b[0], ul), lz = lerp(sl.a[1], sl.b[1], ul);
      if (face == null && Math.hypot(lx - pos.x, lz - pos.z) > .05) {
        let a = Math.atan2(-(lz - pos.z), lx - pos.x), d = a - p.heading; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
        p.heading += d * .2;
      }
      p.phase += (dd - lastD) / 1.5 * Math.PI * 2; lastD = dd;
      p.walk = clamp(Math.min(t, dur - t) * 3.4, 0, 1) * (face == null ? 1 : .45);
    });
    p.walk = 0; p.busy = false;
  }
  const REST = {R: [0, .22, 0], L: [0, .22, 0]};
  function arm(S, who, side, to, dur = .32) {
    const p = S.people[who], key = side === "R" ? "armR" : "armL";
    const from = p[key] || REST[side], dst = to || REST[side];
    return S.tween(dur, k => { const e = ease(k); p[key] = [0, 1, 2].map(i => lerp(from[i] || 0, dst[i] || 0, e)); }).then(() => { if (!to) p[key] = null; });
  }
  const val = x => typeof x === "function" ? x() : x;
  // твин нескольких полей сразу: setp(S, I, {lean: .3, nod: .1}, .4)
  const setp = (S, obj, to, dur = .4, fn = ease) => { const a = {}; for (const k in to) a[k] = obj[k]; return S.tween(dur, k => { const e = fn(k); for (const n in to) obj[n] = lerp(a[n], to[n], e); }); };
  // точки на машине (в осях кузова при закрытой двери) → мир: кузов, левая дверь (крутится на петлях), обод руля, ключ
  const onBody = (A, x, y, z) => { const p = new S.T.Vector3(x, y, z), o = new S.T.Vector3(); return () => { A.body.updateWorldMatrix(true, false); return o.copy(p).applyMatrix4(A.body.matrixWorld); }; };
  const onHood = (A, x, y, z) => { const h = (A.rig || E34RIG).hood, p = new S.T.Vector3(x - h[0], y - h[1], z), o = new S.T.Vector3(); return () => { A.hinge.updateWorldMatrix(true, false); return o.copy(p).applyMatrix4(A.hinge.matrixWorld); }; };
  const onDoor = (A, x, y, z) => { const h = (A.rig || E34RIG).doorL, p = new S.T.Vector3(x - h[0], y, z - h[1]), o = new S.T.Vector3(); return () => { A.doorLH.updateWorldMatrix(true, false); return o.copy(p).applyMatrix4(A.doorLH.matrixWorld); }; };
  const onWheel = (A, side) => { const p = A.grips[side], o = new S.T.Vector3(); return () => { A.steer.updateWorldMatrix(true, false); return o.copy(p).applyMatrix4(A.steer.matrixWorld); }; };
  const onKey = A => { const o = new S.T.Vector3(); return () => { A.key.updateWorldMatrix(true, false); return o.setFromMatrixPosition(A.key.matrixWorld); }; };
  // направление в осях кузова → мир (для стоп на педалях)
  const dirBody = (A, x, y, z) => { const p = new S.T.Vector3(x, y, z).normalize(), o = new S.T.Vector3(), q = new S.T.Quaternion(); return () => { A.body.updateWorldMatrix(true, false); q.setFromRotationMatrix(A.body.matrixWorld); return o.copy(p).applyQuaternion(q); }; };
  // IK руки/ноги: spec — {t, pole, aim, k, wrist, fwd, up, arc}; null — вернуть в позу. Новая цель — плавно, по дуге arc
  function ikTo(p, side, spec, dur = .3) {
    if (!p.human) return Promise.resolve();
    const cur = p.ik[side];
    if (spec && cur && cur.w > .01) {
      const fa = cur.t, fb = spec.t, a = new S.T.Vector3(), arc = spec.arc ? v3(S.T, spec.arc) : null, w0 = cur.w;
      let k = 0;
      const next = Object.assign({}, spec, {w: w0, t: () => { a.lerpVectors(val(fa), val(fb), ease(k)); if (arc) a.addScaledVector(arc, Math.sin(Math.PI * k)); return a; }});
      p.ik[side] = next;
      return S.tween(dur, kk => { k = kk; next.w = lerp(w0, 1, kk); }).then(() => { if (p.ik[side] === next) next.t = fb; });
    }
    if (spec) { const k = Object.assign({}, spec, {w: cur ? cur.w : 0}), w0 = k.w; p.ik[side] = k; return S.tween(dur, t => { k.w = lerp(w0, 1, ease(t)); }); }
    if (!cur) return Promise.resolve();
    const w0 = cur.w;
    return S.tween(dur, t => { cur.w = lerp(w0, 0, ease(t)); }).then(() => { if (p.ik[side] === cur) p.ik[side] = null; });
  }
  // корень человека так, чтобы тазобедренные суставы были в точке hip (оси родителя), лицом по heading
  function seatAt(p, hip, heading) {
    const j = p.hipJoint || {x: 0, y: .93, z: 0}, c = Math.cos(heading), s = Math.sin(heading);
    p.heading = heading;
    p.root.position.set(hip[0] - (j.x * c + j.z * s), hip[1] - j.y, hip[2] - (-j.x * s + j.z * c));
  }
  // квадратичная кривая Безье по трём точкам [x, y, z]
  const bez = (a, m, b, t) => { const u = 1 - t; return [0, 1, 2].map(i => u * u * a[i] + 2 * u * t * m[i] + t * t * b[i]); };

  // ---------------- оверлей ----------------
  let S = null, host = null, state = {};

  function mount() {
    host = document.createElement("div");
    host.id = "meet"; host.className = "meet";
    host.innerHTML = `<canvas class="mx-cv"></canvas><div class="mx-vig"></div><div class="mx-bubbles"></div>
      <div class="mx-bars"><i></i><i></i></div>
      <div class="mx-top"><div class="mx-pill"><span class="mx-ico">🤝</span><div><b class="mx-title"></b><small class="mx-sub"></small></div></div>
        <button class="mx-skip" type="button"><span>Пропустить</span><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M4 5l9 7-9 7zM14 5l9 7-9 7z"/></svg></button></div>
      <div class="mx-card"></div><div class="mx-flash"></div>
      <div class="mx-fade"><div><b>🏁 Тест-драйв</b><small>Круг по району…</small>
        <svg class="mx-route" viewBox="0 0 132 76" aria-hidden="true"><path class="mx-rt-bg" d="M66 62H108Q118 62 118 52V24Q118 14 108 14H24Q14 14 14 24V52Q14 62 24 62Z"/>
        <path class="mx-rt-go" d="M66 62H108Q118 62 118 52V24Q118 14 108 14H24Q14 14 14 24V52Q14 62 24 62Z"/><path class="mx-rt-flag" d="M66 55V69"/><circle class="mx-rt-car" r="4.4" cx="66" cy="62"/></svg></div></div>`;
    document.body.appendChild(host);
    document.body.classList.add("locked");
    requestAnimationFrame(() => host && host.classList.add("on"));
    host.querySelector(".mx-skip").onclick = () => { if (S) { S.speed = 7; host.classList.add("skipping"); } };
  }
  function title(ico, t, sub) {
    if (!host) return;
    host.querySelector(".mx-ico").textContent = ico;
    host.querySelector(".mx-title").textContent = t; host.querySelector(".mx-sub").textContent = sub || "";
  }
  const unskip = () => { if (S) S.speed = S.base; host && host.classList.remove("skipping"); };

  function looks(person) {
    const name = String(person || "").trim(), first = name.split(/\s+/)[0] || "";
    const male = /^(Илья|Никита|Кузьма|Фома|Лёша|Саша|Миша|Паша|Дима|Гоша|Женя|Вова|Костя|Толя|Слава|Лёха|Саня|Ваня|Петя|Серёжа|Коля|Юра|Федя|Гена|Вася|Боря|Лёня|Тёма|Стёпа|Дядя|Дед)/i.test(first);
    const female = !male && /[ая]$/i.test(first);
    const h = hash(name);
    const SKIN = ["#e2ad8a", "#d59c76", "#eab995", "#c88c66", "#dca783"];
    return {
      me: {model: "male", shirt: "#ff8a1f", top: "#ff8a1f", jacket: "#f3f0ea", inner: "#ecebe6", pants: "#283244", bottom: "#27303f",
           shoe: "#f4f4f4", shoes: "#f2f2f2", sole: "#ffffff", hair: "#3b2a1c", cap: "#1d2230", skin: "#dfa883", long: true},
      them: {
        model: female ? "female" : (h >> 4) % 3 === 0 ? "heavy" : "male",
        shirt: SHIRTS[h % SHIRTS.length], top: SHIRTS[h % SHIRTS.length],
        pants: pick(["#30343d", "#3d4a5c", "#4b3f34", "#22262e"], h >> 3), bottom: pick(["#30343d", "#3a4a62", "#4b3f34", "#22262e", "#5a5f69"], h >> 3),
        shoe: pick(["#f2f2f2", "#2a2a2a", "#6b4a32"], h >> 5), shoes: pick(["#ececec", "#2a2a2a", "#6b4a32", "#3b4658"], h >> 5),
        sole: pick(["#f7f7f7", "#3a3a3a", "#e8dcc8", "#f7f7f7"], h >> 5),
        hair: pick(["#2a1d14", "#6b4a2a", "#141414", "#9c7448", "#8f8f8f"], h >> 7), skin: pick(SKIN, h >> 9),
        longHair: female, beard: !female && (h >> 11) % 3 === 0, glasses: (h >> 13) % 4 === 0, long: (h >> 15) % 2 === 0,
        cap: !female && (h >> 17) % 5 === 0 ? pick(["#7a1f22", "#1f3b6e", "#222"], h >> 19) : null,
      },
    };
  }

  // номер машины: строка (рынок, осмотр) или запись из гаража. У машины гостя — случайный, но всегда один и тот же
  const plateOf = c => c && c.plate ? c.plate.num || c.plate : null;
  function strayPlate(who) {
    const h = hash("номер" + who), L = "АВЕКМНОРСТУХ", l = i => L[(h >>> i * 5) % 12];
    return `${l(0)}${String(1 + (h >>> 3) % 998).padStart(3, "0")}${l(1)}${l(2)} ${["77", "99", "197", "78", "98", "50", "150", "116", "61", "36"][(h >>> 9) % 10]}`;
  }

  // ---------------- сцена встречи ----------------
  async function setup(item, opts) {
    await preload();
    let human = false;
    try { if (window.People) { await People.load(); human = true; } } catch (e) { console.warn("люди не загрузились", e); }
    const T = window.THREE;
    close();
    mount();
    SND.unlock(); SND.load();
    const buy = item.kind !== "sell";
    const person = item.person || (buy ? "Продавец" : "Покупатель");
    const car = item.car || {};
    const Wd = window.World && World.data ? World.data() : null;
    const gs = typeof gameState !== "undefined" ? gameState : null;
    const mine = Wd ? ((Wd.cars || []).find(c => c.city === Wd.city && !c.on_tow && !c.listed) || (gs?.garage || []).find(c => c.city === Wd.city && !c.on_tow)) : null;
    const P = palette(opts.time);
    const taxi = buy && !mine;
    // у машины своя 3D-модель, если она есть («копейка», «Волга», W140…); у машины гостя — его, у такси — обычная
    const [dA, dB] = await Promise.all([CarModel.fetchModel(CarModel.urlFor(car)), CarModel.fetchModel(CarModel.urlFor(buy && mine ? mine : null))])
      .catch(() => [CarModel.data, CarModel.data]);
    try { S = build(T, host, P); } catch (e) { close(); throw e; }
    state = {item, buy, person, car, done: null, quick: !!opts.quick};
    // кто есть кто: «гость» приехал (ты к продавцу или покупатель к тебе), он же и осматривает машину
    const A = makeCar(T, S, car.color_hex || "#c43a31", {engine: true, data: dA, plate: plateOf(car)}); S.scene.add(A.root); S.cars.main = A;
    const B = makeCar(T, S, buy ? (mine?.color_hex || "#f2c230") : BUYER_COLORS[hash(person) % BUYER_COLORS.length], {taxi, data: dB, plate: buy && mine ? plateOf((gs?.garage || []).find(c => c.id === mine.id) || mine) : strayPlate(person)});
    S.scene.add(B.root); S.cars.other = B;
    const L = looks(person);
    const mk = human ? makeHuman : makePerson;
    const me = mk(T, L.me), them = mk(T, L.them);
    S.people.me = me; S.people.them = them; S.scene.add(me.root); S.scene.add(them.root);
    state.guest = buy ? "me" : "them"; state.host = buy ? "them" : "me"; state.taxi = taxi;
    return {T, A, B, me, them};
  }

  async function meet(item, opts = {}) {
    const {A, B} = await setup(item, opts);
    const {buy, person, car, guest: gk, host: hk, taxi} = state;
    const G = S.people[gk], H = S.people[hk];
    title(buy ? "🤝" : "🚙", buy ? "Встреча с продавцом" : "Покупатель приехал", `${person} · ${car.name || ""}`);
    host.classList.add("bars");

    // хозяин ждёт на тротуаре у своей машины
    H.root.position.set(-.9, 0, 2.35); H.heading = Math.PI; H.ground = groundAt(2.35);
    G.root.visible = false;
    // гость подъезжает и паркуется позади
    const bx = -6.4 - Math.max(0, A.fit.dl) - Math.max(0, B.fit.dn);      // длинной машине — больше места
    B.root.position.set(bx - 26, 0, .05); B.setLights(1);
    S.cut({pos: [3.6, 2.9, 2.1], look: [-6.2, .5, .8]});
    S.move({pos: [3.0, 2.6, 2.6], look: [-6.0, .6, .9]}, 4.2);
    SND.engine(false);
    let px = B.root.position.x;
    await S.tween(2.6, k => { const x = bx - 26 * Math.pow(1 - k, 2.4); B.roll(x - px); px = x; B.root.position.x = x; B.uni.uBrake.value = k > .55 ? 1 : 0; });
    B.uni.uBrake.value = 0;
    await S.wait(.25);
    // выходит: из такси — с пассажирской стороны, из своей — с водительской и обходит машину спереди
    const start = taxi ? [bx - .75, 1.15] : [bx + B.fit.sx(.25), B.fit.z(-1.15)];
    G.root.position.set(start[0], 0, start[1]); G.heading = taxi ? Math.PI / 2 * -1 : 0; G.root.visible = true; G.ground = groundAt(start[1]);
    SND.play(taxi ? "door_open" : "door_close", .55);
    if (!taxi) B.setLights(0);
    const meetG = [-2.8, 2.2], meetH = [-2.06, 2.28];
    const route = taxi ? [[bx - .2, 1.85], meetG] : [[bx + B.fit.x(2.9), -.95], [bx + B.fit.x(3.3), .5], [-3.4, 1.95], meetG];
    S.move({pos: [1.2, 1.8, 6.6], look: [-3.3, 1.05, 1.8]}, 3.2);
    const gw = walk(S, gk, route, 1.5);
    if (taxi) {
      // такси уезжает
      S.wait(.9).then(() => {
        SND.play("door_close", .45);
        let lx = B.root.position.x, lz = B.root.position.z;
        S.tween(3.4, k => {
          const x = bx + 36 * k * k, z = .05 - 2.7 * smooth(0, .32, k);
          const dx = x - lx, dz = z - lz;
          if (dx > .001) B.root.rotation.y = lerp(B.root.rotation.y, Math.atan2(-dz, dx), .35);
          B.roll(Math.hypot(dx, dz)); B.root.position.set(x, 0, z); lx = x; lz = z;
        }).then(() => { B.root.visible = false; });
      });
    }
    await S.wait(.6);
    S.say(hk, buy ? pick(["Здравствуйте! Я тут 👋", "Добрый день! Сюда 👋", "Привет! Вот она, красавица 👋"], hash(person)) : "Здравствуйте! 👋", 2.2);
    await S.wait(.5);
    const hw = walk(S, hk, [meetH], 1.2);
    await Promise.all([gw, hw]);
    G.watch = H; H.watch = G;
    // крупно: лицом к лицу и рукопожатие
    S.move({pos: [-1.75, 1.6, 6.3], look: [-2.42, 1.42, 2.2]}, 1.4);
    await Promise.all([turnTo(S, gk, angTo(G.root.position, meetH[0], meetH[1])), turnTo(S, hk, angTo(H.root.position, meetG[0], meetG[1]))]);
    G.busy = H.busy = true;
    if (G.human && H.human) {
      // кисти встречаются посередине между людьми и качаются вместе
      const shk = {v: 0};
      const at = (P, Q) => { const o = new S.T.Vector3(), d = new S.T.Vector3(); return () => {
        d.subVectors(P.root.position, Q.root.position).setY(0).normalize();
        o.addVectors(P.root.position, Q.root.position).multiplyScalar(.5).addScaledVector(d, .03);
        o.y = (P.ground + Q.ground) / 2 + .99 + Math.sin(S.time * 17) * .03 * shk.v; return o; }; };
      await Promise.all([ikTo(G, "R", {t: at(G, H), pole: [-.3, -1, .45]}, .42), ikTo(H, "R", {t: at(H, G), pole: [-.3, -1, .45]}, .42), setp(S, G, {lean: .08}, .42), setp(S, H, {lean: .08}, .42)]);
      shk.v = 1; buzz("light");
      S.say(gk, buy ? "Добрый день! Смотрю машину 🤝" : "Здравствуйте! Посмотрим? 🤝", 2.0);
      await S.wait(1.3);
      await S.tween(.2, k => { shk.v = 1 - k; });
      await Promise.all([ikTo(G, "R", null, .4), ikTo(H, "R", null, .4), setp(S, G, {lean: 0}, .4), setp(S, H, {lean: 0}, .4)]);
    } else {
      const SHAKE = [1.02, .42, .34];
      await Promise.all([arm(S, gk, "R", SHAKE, .42), arm(S, hk, "R", SHAKE, .42)]);
      G.shake = H.shake = 1; buzz("light");
      S.say(gk, buy ? "Добрый день! Смотрю машину 🤝" : "Здравствуйте! Посмотрим? 🤝", 2.0);
      await S.wait(1.3);
      G.shake = H.shake = 0;
      await Promise.all([arm(S, gk, "R", null, .4), arm(S, hk, "R", null, .4)]);
    }
    G.busy = H.busy = false;
    unskip();
    host.classList.remove("bars");
    // общий план: машина и вы рядом
    S.move({pos: [3.1, 2.6, 9.4], look: [-1.05, .9, 1.25]}, 2.4);
    if (!buy) S.say(hk, "Вот машина, смотрите 🔑", 2.2);
    return new Promise(resolve => { state.done = resolve; meetCard(); });
  }

  function meetCard() {
    const {item, buy, person, car} = state;
    const photo = window.marketCarPhoto ? marketCarPhoto(car) : window.CarArt ? CarArt.svg({...car}) : "";
    const ava = AVA[hash(person) % AVA.length];
    const m = v => (typeof money === "function" ? money(v) : `${Number(v || 0).toLocaleString("ru-RU")} ₽`);
    const k = v => (typeof km === "function" ? km(v) : `${Number(v || 0).toLocaleString("ru-RU")} км`);
    const card = host.querySelector(".mx-card");
    card.className = "mx-card";
    card.innerHTML = `
      <div class="mx-meet">
        <div class="mx-who"><span class="mx-ava" style="background:${ava}">${esc(String(person)[0] || "?")}<i></i></span>
          <div><b>${esc(person)}</b><small>${buy ? "Познакомились — машина перед тобой" : "Хочет посмотреть твою машину"}</small></div>
          <span class="mx-shake">🤝</span></div>
        <div class="mx-car"><span class="mx-car-ph">${photo}</span>
          <div><b>${esc(car.name || "")}</b><small>${esc(car.year || "")} · ${k(car.mileage)}</small>
          <em>${buy ? "Цена сейчас" : "Предлагает"} <strong>${m(item.price || 0)}</strong></em></div></div>
        <button class="primary-button full big mx-go" type="button">${buy ? "🔍 Начать осмотр авто" : "🔑 Показать машину"}</button>
        <button class="mx-later" type="button">Позже</button>
      </div>`;
    requestAnimationFrame(() => card.classList.add("on"));
    host.querySelector(".mx-skip").classList.add("gone");
    const go = card.querySelector(".mx-go");
    go.onclick = () => { if (go.disabled) return; go.disabled = true; go.classList.add("busy"); go.innerHTML = `<i class="mx-spin"></i> Готовимся…`; const d = state.done; state.done = null; d && d("start"); };
    card.querySelector(".mx-later").onclick = () => { const d = state.done; state.done = null; close(true); d && d("later"); };
  }

  // ---------------- осмотр ----------------
  const PHRASES = {
    hood: {buy: ["Так, что у нас под капотом…", "Гляну мотор…", "Посвечу сюда…"], sell: ["Гляну мотор…", "Так-так, что тут…"]},
    hoodHost: {buy: ["Мотор живой, не сомневайтесь", "Масло менял недавно", "Всё родное, не лезли"], sell: ["Всё обслужено, смотрите", "Масло свежее"]},
    // мотор сзади (911, Huracan): под капотом — багажник
    frunk: {buy: ["А мотор-то сзади 😄", "Так, тут багажник…", "Гляну, не битый ли перед…"], sell: ["О, тут багажник 😄", "Гляну, не битый ли перед…"]},
    frunkHost: {buy: ["Мотор сзади, он как часы", "Перед целый, без ДТП", "Всё родное, не лезли"], sell: ["Мотор сзади, как часы", "Перед целый, смотрите"]},
    start: {buy: ["Заводится с пол-оборота 😎", "Слышите, как ровно?"], sell: ["Заводится с пол-оборота 😎", "Слушайте, как работает"]},
  };
  async function inspect(item, result) {
    if (!S || !host) throw new Error("нет сцены");
    const T = S.T, {buy} = state, ik = state.guest, hk = state.host;
    const I = S.people[ik], H = S.people[hk], A = S.cars.main, F = A.fit;
    const tools = result.tools || [];
    const gauge = buy ? !!result.paint || tools.includes("thickness") : true;
    const scanner = buy ? !!result.scan || tools.includes("scanner") : true;
    const seed = hash(state.person) + (item.id || 0);
    const say = (who, set) => S.say(who, pick(PHRASES[set][buy ? "buy" : "sell"], seed), 2.3);
    host.querySelector(".mx-skip").classList.remove("gone");
    host.classList.remove("skipping");
    title("🔍", buy ? "Осмотр машины" : "Покупатель смотрит машину", `${item.car?.name || ""}`);
    const hud = hudStart(result.stages || [], buy);
    I.watch = null; H.watch = I; I.busy = true;

    // монтажная склейка: хозяин в стороне на тротуаре, гость подходит к капоту
    H.root.position.set(-3.7, 0, 3.05); H.ground = groundAt(3.05);
    I.root.position.set(F.x(2.15), 0, F.z(1.95)); I.ground = groundAt(F.z(1.95)); I.heading = 0;
    S.cut(F.cam({pos: [5.9, 2.3, 4.4], look: [2.3, .98, .45]}));
    hud.begin("engine", "Под капотом");
    await walk(S, ik, [[F.x(3.05), 1.15], [F.x(2.74), .1]], 1.8);
    await turnTo(S, ik, Math.PI, .25);

    // ---- капот: поднимает руками за край, светит фонариком в мотор ----
    S.move(F.cam({pos: [4.95, 2.5, 3.35], look: [2.4, 1.0, .05]}), 1.2);
    const hl = onHood(A, ...F.lip(-.3)), hr = onHood(A, ...F.lip(.3));
    const [lx, ly] = F.lip(0), ex = lx - 2.25, ey = ly - .74, bd = F.bend;         // мотор и руки — от кромки капота; к высокому капоту не нагибаются
    await Promise.all([setp(S, I, {lean: .62 * bd, nod: .22}, .42), ikTo(I, "L", {t: hl, pole: [-.2, -1, -.7]}, .42), ikTo(I, "R", {t: hr, pole: [-.2, -1, .7]}, .42)]);
    SND.play("hood_open", .7);
    if (A.engine) A.engine.visible = true;
    await S.tween(.75, k => { const e = ease(k); A.hinge.rotation.z = .7 * e; I.lean = lerp(.62 * bd, .12, e); I.nod = lerp(.22, -.18, e); });
    ikTo(I, "L", null, .35); ikTo(I, "R", null, .35);
    await S.tween(.4, k => { A.hinge.rotation.z = .7 + .32 * easeOut(k); });
    I.torch.visible = true;
    const tp = new T.Vector3(), aim = new T.Vector3();
    let sweep = 0;
    const torchAt = () => tp.set(2.08 + ex, 1.2 + ey + Math.sin(sweep * 2.1) * .03, .12 + Math.sin(sweep) * .12);
    const torchAim = () => aim.set(1.5 + ex + Math.sin(sweep * 1.3) * .18, .7 + ey, Math.sin(sweep) * .34 - .04).sub(torchAt()).normalize();
    await Promise.all([setp(S, I, {lean: .56 * bd, nod: .36}, .42), ikTo(I, "R", {t: torchAt, aim: torchAim, k: 1, pole: [-.3, -1, .7]}, .42), ikTo(I, "L", {t: onBody(A, 2.18 + ex, .79 + ey, -.36), pole: [-.2, -1, -.7]}, .48)]);
    S.tween(.3, k => { A.uni.uGlow.value = k; });
    say(ik, A.rig.frunk ? "frunk" : "hood");
    const eng = new T.Vector3(1.45 + ex, 1.0 + ey, 0);
    S.tween(3.0, k => { sweep = k * 6.5; });
    await S.wait(.35); S.pop(eng.clone().add(new T.Vector3(.25, .1, -.32)), "🛢️");
    await S.wait(.4); S.pop(eng.clone().add(new T.Vector3(-.15, .16, .3)), "💧");
    say(hk, A.rig.frunk ? "frunkHost" : "hoodHost");
    await S.wait(.45);
    hud.done("engine");
    hud.begin("gearbox", "Коробка передач");
    await setp(S, I, {lean: .74 * bd, nod: .42}, .35);
    S.pop(eng.clone().add(new T.Vector3(-.35, -.05, -.1)), "⚙️");
    await S.wait(.6);
    hud.done("gearbox");
    S.tween(.3, k => { A.uni.uGlow.value = 1 - k; });
    // закрывает: тянется к краю, опускает капот и отпускает — хлоп
    await Promise.all([ikTo(I, "R", null, .28), ikTo(I, "L", null, .28), setp(S, I, {lean: .12, nod: -.2}, .3)]);
    I.torch.visible = false;
    ikTo(I, "L", {t: hl, pole: [-.3, -1, -.7]}, .32); ikTo(I, "R", {t: hr, pole: [-.3, -1, .7]}, .32);
    await S.tween(.34, k => { A.hinge.rotation.z = lerp(1.02, .7, ease(k)); });
    await S.tween(.36, k => { const e = ease(k); A.hinge.rotation.z = lerp(.7, .26, e); I.lean = lerp(.12, .55 * bd, e); I.nod = lerp(-.2, .18, e); });
    ikTo(I, "L", null, .25); ikTo(I, "R", null, .25);
    await S.tween(.16, k => { A.hinge.rotation.z = .26 * (1 - k * k); });
    A.hinge.rotation.z = 0;
    if (A.engine) A.engine.visible = false;
    SND.play("hood_close", .75);
    A.body.position.y = -.012; S.tween(.25, k => { A.body.position.y = -.012 * (1 - k); });
    setp(S, I, {lean: 0, nod: 0}, .35);

    // ---- подвеска: ладони на крыло, качнуть машину ----
    hud.begin("suspension", "Подвеска и тормоза");
    S.move(F.cam({pos: [4.3, 1.55, 4.9], look: [1.35, .78, .95]}), 1.2);
    const w1t = F.top(1.3, .875, .72), w2t = F.top(1.86, .82, .7), wx = (w1t[0] + w2t[0]) / 2;
    await walk(S, ik, [[F.x(2.7), F.z(1.48)], [wx, F.z(1.4)]], 1.9);
    await turnTo(S, ik, Math.PI / 2, .2);
    S.pop(new T.Vector3(wx - .04, .75, F.z(1.15)), "🛞", 1.0);
    const fd = clamp(1 - (w1t[1] - .875) * .8, .4, 1);
    await Promise.all([setp(S, I, {lean: .5 * fd}, .28), ikTo(I, "L", {t: onBody(A, ...w1t), pole: [-.5, -1, -.4]}, .3), ikTo(I, "R", {t: onBody(A, ...w2t), pole: [-.5, -1, .4]}, .3)]);
    for (let i = 0; i < 2; i++) {
      await Promise.all([setp(S, I, {lean: .66 * fd, crouch: .08}, .14), S.tween(.14, k => { A.body.position.y = -.05 * ease(k); A.body.rotation.x = .012 * ease(k); })]);
      await Promise.all([setp(S, I, {lean: .5 * fd, crouch: 0}, .18), S.tween(.42, k => { const d = Math.cos(k * Math.PI * 2.5) * Math.exp(-k * 3.5); A.body.position.y = -.05 * d; A.body.rotation.x = .012 * d; })]);
    }
    A.body.position.y = 0; A.body.rotation.x = 0;
    hud.done("suspension");
    await Promise.all([setp(S, I, {lean: 0}, .25), ikTo(I, "L", null, .25), ikTo(I, "R", null, .25)]);

    // ---- кузов: толщиномер по правому борту — щуп касается краски ----
    hud.begin("body", gauge ? "Толщиномер по кузову" : "Осмотр кузова");
    if (gauge) I.gauge.visible = true;
    S.follow(I, [2.4, 1.5, 2.9], [-.6, .82, -.9], 2.6);
    const spots = [[.45, .78, .846], [-.6, .78, .861], [-1.6, .8, .826]].map(q => F.side(...q)), into = new T.Vector3(0, 0, -1);
    for (let i = 0; i < spots.length; i++) {
      const [x, y, z] = spots[i];
      await walk(S, ik, [[x - .14, F.z(1.42)]], 1.9, Math.PI / 2);
      if (gauge) {
        await Promise.all([setp(S, I, {lean: .26, nod: .2}, .2), ikTo(I, "R", {t: onBody(A, x, y, z + .118), aim: into, k: 1, pole: [-.4, -1, .5]}, .22)]);
        ring(S, A, x, y, z + .008, 0x5dffb0);
        SND.beep(2050 + i * 140, .08);
        I.screen.material.color.setHex(0xffd166);
        S.pop(new T.Vector3(x, y + .42, z + .15), "замер…", .65, "g");
        await S.wait(.3);
        I.screen.material.color.setHex(0x5dffb0);
        await Promise.all([setp(S, I, {lean: 0, nod: 0}, .14), ikTo(I, "R", null, .16)]);
      } else {
        await Promise.all([setp(S, I, {lean: .35, nod: .2}, .18), ikTo(I, "R", {t: onBody(A, x, y + .05, z + .06), pole: [-.4, -1, .5]}, .2)]);
        S.pop(new T.Vector3(x, y + .45, z + .15), "👀", .7);
        await S.wait(.28);
        await Promise.all([setp(S, I, {lean: 0, nod: 0}, .16), ikTo(I, "R", null, .16)]);
      }
    }
    I.gauge.visible = false;
    hud.done("body");

    // ---- за руль: подходит к водительской двери, открывает, садится ----
    hud.begin("electric", scanner ? "Сканер и электрика" : "Электрика");
    const drv = await driverIn(S, A, I, ik, H);
    // ---- в салоне при открытой двери: руль, сканер в разъём, взгляд по салону ----
    await S.tween(.62, k => { A.steerTo(Math.sin(k * Math.PI * 2) * .045 * (1 - k * .3)); });
    A.steerTo(0);
    const ST = A.rig.steer;
    if (scanner) {
      I.scan.visible = true;
      await ikTo(I, "L", {t: onBody(A, ST.x + .1, ST.y - .335, ST.z - .21), pole: [-.1, -1, -.7], arc: [0, -.06, -.04]}, .44);
      SND.play("connector", .6);
      S.pop(new T.Vector3(ST.x + .1, ST.y - .135, ST.z - .25), "🔌", .9);
      await S.wait(.2);
      await Promise.all([ikTo(I, "L", {t: onBody(A, ST.x - .2, ST.y + .045, ST.z - .13), pole: [-.4, -1, -.5], aim: dirBody(A, -.3, .85, .3), k: .85, arc: [0, .05, -.05]}, .45), setp(S, I, {nod: .26, look: .1}, .45)]);
      for (let i = 0; i < 3; i++) { await S.wait(.17); SND.beep(1500 + i * 300, .05, .03); I.scanScreen.material.color.setHex(i % 2 ? 0x7fc4ff : 0xb9f5ff); }
    } else { S.pop(new T.Vector3(ST.x + .15, ST.y + .095, ST.z), "💡", .9); await S.wait(.5); }
    hud.done("electric");
    hud.begin("interior", "Салон");
    // взгляд по салону: вправо, назад через плечо и обратно
    await setp(S, I, {nod: -.05, look: -1.05, twist: -.25}, .42);
    S.pop(new T.Vector3(F.sx(-.95), F.sy(1.12), .1), "💺", .9);
    await S.wait(.25);
    await setp(S, I, {look: .15, twist: 0, nod: .05}, .38);
    I.scan.visible = false;
    await ikTo(I, "L", {t: onWheel(A, "L"), pole: [-.35, -1, -.55], arc: [0, .06, -.05]}, .36);
    hud.done("interior");
    // ---- закрывает дверь, ключ — мотор заводится, фары ----
    await driverCloseDoor(S, A, I, drv);
    hud.begin("drive", "Тест-драйв");
    // спереди слева, на дальней половине полосы: фары загораются, отсюда же провожаем машину
    S.cut(F.cam({pos: [4.75, .96, -3.62], look: [.55, .88, -.4], abs: true}));
    S.move(F.cam({pos: [4.55, .95, -3.55], look: [.6, .88, -.4], abs: true}), 2.4);
    await ikTo(I, "R", {t: onKey(A), pole: [-.25, -1, .5], arc: [0, .05, .02]}, .34);
    let stopIdle = () => {};
    if (result.nostart) {
      // стартер крутит, мотор не схватывает: две попытки, и тест-драйва не будет
      for (let i = 0; i < 2; i++) {
        await S.tween(.16, k => { A.key.rotation.x = .8 + .3 * k; });
        SND.crank(1.25);
        await S.tween(1.25, k => { const w = Math.sin(k * 70) * (1 - k * .5); A.body.position.y = -.003 + w * .0025; A.body.rotation.x = w * .0016; });
        A.body.position.y = 0; A.body.rotation.x = 0;
        await S.tween(.14, k => { A.key.rotation.x = 1.1 - .3 * k; });
        if (!i) { S.pop(new T.Vector3(ST.x + .15, ST.y + .295, ST.z), "…", .8); await S.wait(.55); }
      }
      A.key.rotation.x = 1.1;
      S.pop(new T.Vector3(ST.x + .15, ST.y + .325, ST.z), "🚫", 1.2);
      buzz("warning");
      S.say(ik, "Не заводится… 🤷", 1.8);
      await S.wait(1.75);
      S.say(hk, buy ? "Вчера ещё заводилась…" : "Ну… вчера заводилась", 1.9);
      await S.wait(1.2);
    } else {
      await S.tween(.16, k => { A.key.rotation.x = 1.1 * k; });
      SND.engine(true);
      A.body.position.y = -.01; S.tween(.3, k => { A.body.position.y = -.01 * (1 - k); });
      await S.wait(.3);
      A.setLights(1);
      stopIdle = idle(S, A);
      drv.stopEngine = () => { stopIdle(); stopIdle = () => {}; };
      buzz("medium");
      say(hk, "start");
      await S.wait(.15);
      await ikTo(I, "R", {t: onWheel(A, "R"), pole: [-.35, -1, .55], arc: [0, .05, 0]}, .32);
      await testDrive(S, A, I, ik);
    }
    hud.done("drive");
    // ---- выходит: дверь, разворот, встаёт, захлопывает дверь ----
    await driverOut(S, A, I, ik, drv);
    const fx0 = F.x(2.45), fx1 = F.x(-2.4), fh = F.roof + .05, fw = F.half + .04, gz = Math.max(2.15, F.z(1.95));
    const finalPts = [[fx0, 0, -fw], [fx0, 1.0, -fw], [fx0, 0, fw], [fx1, 0, fw], [fx1, fh, fw], [fx1, fh, -fw], [1.15, 0, gz], [1.15, 1.95, gz], [.3, 0, gz + .47], [.3, 1.95, gz + .47]];
    S.move(F.cam({pos: [7.2, 2.4, -3.2], look: [1.6, .9, -.2]}), 1.6);           // камера уходит вперёд машины, не сквозь неё
    H.watch = null;
    walk(S, hk, [[-1.2, gz + .75], [.3, gz + .47]], 1.5).then(() => { H.watch = I; });
    const w1 = walk(S, ik, [[F.x(1.2), F.z(-1.5)], [F.x(2.95), -1.2], [F.x(3.25), 1.5], [1.15, gz]], 2.1);
    await S.wait(1.5);
    S.move(S.fit({pts: finalPts, az: .62, el: .17, pad: .06}), 2.0);
    await w1;
    I.busy = false; I.watch = H;
    hud.finish();
    const bad = hud.bad();
    S.say(ik, bad ? (buy ? "Есть вопросы по машине…" : "Есть нюансы…") : (buy ? "Машина в порядке 👍" : "Неплохо 👍"), 2.5);
    await S.wait(.9);
    unskip();
    await S.wait(.2);
    const big = Math.max(1, F.len / 4.9, F.roof / 1.75), shot = S.snapshot({pos: [-.25 + 6.15 * big, 1.42 + (F.roof - 1.4) * .4, .95 + 3.6 * big], look: [-.25, .82 + (F.roof - 1.4) * .4, .95]});
    const fl = host.querySelector(".mx-flash"); fl.classList.remove("on"); void fl.offsetWidth; fl.classList.add("on");
    SND.play("success", .45);
    buzz(bad ? "warning" : "success");
    await S.wait(.6 * S.speed);
    stopIdle();
    return shot;
  }

  // ---------------- водительская дверь: посадка и высадка ----------------
  // Дверь на петлях (x .86, z −.83), открыта на OPEN. Человек садится спиной к сиденью: опускается на край,
  // пригибается под проём и разворачивается, занося ноги через порог; руки — на стойку и руль.
  const OPEN = -.72, WIDE = -1.0;              // открыта для посадки (дотянуться изнутри) и на выходе — шире
  let SEAT = [-.15, .555, -.37], EDGE = [-.06, .575, -.63];            // таз в кресле и на краю сиденья (оси кузова; у своей модели — её)
  let PEDAL = {R: [.66, .43, -.27], L: [.6, .41, -.53]};               // щиколотки: газ и подставка
  let PILLAR = [-.15, .98, -.8];                                         // край стойки у проёма — опора левой руке
  // кресло «под рост»: у кого ноги короче — сидит ближе к педалям и рулю
  const seatFit = I => { const L = I.rig && I.rig.L.fL, dx = L ? clamp(.87 - (L.L1 + L.L2), 0, .16) : 0; return {seat: [SEAT[0] + dx, SEAT[1], SEAT[2]], edge: [EDGE[0] + dx * .5, EDGE[1], EDGE[2]]}; };
  const pedalFoot = (A, side) => ({t: onBody(A, ...PEDAL[side]), fwd: dirBody(A, Math.cos(.5), Math.sin(.5), 0), up: dirBody(A, -Math.sin(.5), Math.cos(.5), 0)});
  async function driverIn(S, A, I, ik, H) {
    useRig(A);
    const T = S.T;
    if (!I.human) {
      I.root.position.set(-.5, 0, -1.5); I.ground = groundAt(-1.5); I.heading = 0;
      S.cut({pos: [-3.85, 1.3, -3.12], look: [-.25, .94, -1.0], abs: true});
      SND.play("door_open", .7);
      await S.tween(.5, k => { A.doorLH.rotation.y = OPEN * easeOut(k); });
      A.body.attach(I.root); I.seated = true; I.watch = null;
      const p0 = I.root.position.clone();
      await S.tween(.75, k => { const e = ease(k); I.root.position.set(lerp(p0.x, -.1, e), lerp(p0.y, .56 - .93, e), lerp(p0.z, -.37, e)); I.heading = lerp(0, 0, e); I.sit = e; });
      S.move({pos: [-1.2, 1.34, -2.12], look: [.18, 1.0, -.44], abs: true}, 1.3);
      return {};
    }
    // камера спереди слева: он подходит вдоль машины, правой рукой берётся за ручку
    const F = A.fit, hd = F.side(-.05, .9, -.835), hw = hd[0] - .17;
    I.root.position.set(hw - 1.33, 0, F.z(-1.33)); I.ground = groundAt(-1.33); I.heading = 0;
    S.cut(F.scam({pos: [3.45, 1.36, -3.75], look: [-.32, .97, -1.15], abs: true}));
    S.move(F.scam({pos: [3.15, 1.32, -3.55], look: [-.28, .96, -1.12], abs: true}), 3.0);
    await walk(S, ik, [[hw, F.z(-1.27)]], 1.45, 0);
    await Promise.all([ikTo(I, "R", {t: onDoor(A, ...hd), pole: [-.3, -1, .35]}, .32), setp(S, I, {lean: .1, nod: .12}, .32)]);
    // тянет дверь на себя и отступает, потом отпускает — дверь доходит сама
    SND.play("door_open", .7);
    const p0 = I.root.position.clone();
    await S.tween(.5, k => {
      const e = ease(k);
      A.doorLH.rotation.y = OPEN * .3 * e;
      I.root.position.x = lerp(p0.x, hw - .22, e); I.root.position.z = lerp(p0.z, F.z(-1.4), e);
      I.phase -= .045; I.walk = Math.sin(k * Math.PI) * .3;
    });
    I.walk = 0;
    ikTo(I, "R", null, .3); setp(S, I, {lean: 0, nod: 0}, .3);
    S.tween(.6, k => { A.doorLH.rotation.y = OPEN * (.3 + .7 * easeOut(k)); });
    await S.wait(.25);
    // шаг в проём, разворот спиной к сиденью; камера сзади слева, сверху — видно проём и как он садится
    S.cut(F.scam({pos: [-2.95, 2.02, -3.65], look: [-.1, .95, -.95], abs: true}));
    S.move(F.scam({pos: [-2.05, 1.62, -3.12], look: [-.03, .9, -.85], abs: true}), 2.9);
    await walk(S, ik, [[F.sx(-.1), F.z(-1.2)]], 1.2);
    ikTo(I, "L", {t: onBody(A, ...PILLAR), pole: [-.7, -.6, -.5]}, .45);
    await turnTo(S, ik, Math.PI / 2, .5);
    // садится на край: стопы стоят, таз назад и вниз, голова под проём
    const {seat: SEAT, edge: EDGE} = seatFit(I);
    A.body.attach(I.root);
    I.seated = true; I.watch = null;
    const wp = (b, v) => { I.bones[b].updateWorldMatrix(true, false); return A.body.worldToLocal(v.setFromMatrixPosition(I.bones[b].matrixWorld)); };
    const sL = wp("footL", new T.Vector3()).toArray(), sR = wp("footR", new T.Vector3()).toArray();
    const hip0 = A.body.worldToLocal(I.root.localToWorld(I.hipJoint.clone())).toArray();
    const fR = new T.Vector3(...sR), fL = new T.Vector3(...sL);
    const fw = {L: new T.Vector3(), R: new T.Vector3()}, up = {L: new T.Vector3(), R: new T.Vector3()};
    const footDir = (side, h, p) => { fw[side].set(Math.cos(h) * Math.cos(p), Math.sin(p), -Math.sin(h) * Math.cos(p)); up[side].set(-Math.cos(h) * Math.sin(p), Math.cos(p), Math.sin(h) * Math.sin(p)); };
    footDir("L", Math.PI / 2, 0); footDir("R", Math.PI / 2, 0);
    const bodyQ = () => { A.body.updateWorldMatrix(true, false); return new T.Quaternion().setFromRotationMatrix(A.body.matrixWorld); };
    const toW = (v, o) => o.copy(v).applyMatrix4(A.body.matrixWorld);
    const wR = new T.Vector3(), wL = new T.Vector3(), dR = new T.Vector3(), dL = new T.Vector3(), uR = new T.Vector3(), uL = new T.Vector3();
    const bq = bodyQ();
    I.ik.fR = {t: () => toW(fR, wR), w: 1, fwd: () => dR.copy(fw.R).applyQuaternion(bq), up: () => uR.copy(up.R).applyQuaternion(bq)};
    I.ik.fL = {t: () => toW(fL, wL), w: 1, fwd: () => dL.copy(fw.L).applyQuaternion(bq), up: () => uL.copy(up.L).applyQuaternion(bq)};
    I.drop = 0;
    S.wait(.4).then(() => ikTo(I, "R", {t: onWheel(A, "L"), pole: [-.3, -1, .6]}, .5));
    await S.tween(1.0, k => {
      const e = ease(k), zk = smooth(0, .85, k);
      seatAt(I, [lerp(hip0[0], EDGE[0], e), lerp(hip0[1], EDGE[1], e) - Math.sin(k * Math.PI) * .03, lerp(hip0[2], EDGE[2], zk)], Math.PI / 2);
      I.lean = .48 * smooth(0, .7, k); I.nod = .32 * smooth(.1, .8, k); I.pelvis = -.1 * e;
    });
    // разворот: ноги через порог — правая первой; корпус выпрямляется уже под крышей
    const mR = [F.sx(.3), F.sy(.62), F.z(-.9)], mL = [F.sx(.14), F.sy(.58), F.z(-.94)];
    const pR = PEDAL.R, pL = PEDAL.L;
    ikTo(I, "L", {t: onWheel(A, "L"), pole: [-.35, -1, -.55], arc: [.05, .1, .05]}, .55);
    S.wait(.35).then(() => ikTo(I, "R", {t: onWheel(A, "R"), pole: [-.35, -1, .55], arc: [0, .08, 0]}, .45));
    await S.tween(1.25, k => {
      const e = ease(k), h = lerp(Math.PI / 2, 0, e);
      seatAt(I, [lerp(EDGE[0], SEAT[0], e), lerp(EDGE[1], SEAT[1], e), lerp(EDGE[2], SEAT[2], smooth(.1, 1, k))], h);
      const kr = smooth(0, .8, k), kl = smooth(.16, 1, k);
      fR.fromArray(bez(sR, mR, pR, kr)); fL.fromArray(bez(sL, mL, pL, kl));
      footDir("R", lerp(Math.PI / 2, 0, kr), .5 * kr); footDir("L", lerp(Math.PI / 2, 0, kl), .5 * kl);
      I.lean = lerp(.48, -.2, smooth(.42, 1, k)); I.nod = lerp(.32, .02, smooth(.45, 1, k)); I.pelvis = lerp(-.1, -.06, e);
    });
    I.ik.fR = Object.assign({w: 1, pole: [1, .45, .1]}, pedalFoot(A, "R"));
    I.ik.fL = Object.assign({w: 1, pole: [1, .45, -.1]}, pedalFoot(A, "L"));
    I.sit = 1;
    // через лобовое стекло: водитель за рулём, руки на ободе
    const wz = A.rig.own ? SEAT[2] - .42 : -.98, wl = A.rig.own ? SEAT[2] : -.4;
    S.cut({pos: [F.sx(2.4), F.sy(1.37), wz], look: [F.sx(-.05), F.sy(1.1), wl], abs: true});
    S.move({pos: [F.sx(2.12), F.sy(1.34), wz + .08], look: [F.sx(-.05), F.sy(1.1), wl], abs: true}, 4.5);
    await S.wait(.1);
    return {};
  }
  async function driverCloseDoor(S, A, I) {
    // тянется к двери, подтягивает и захлопывает; камера сзади слева
    const F = A.fit;
    S.cut(F.scam({pos: [-2.15, 1.62, -3.15], look: [.08, .95, -.95], abs: true}));
    S.move(F.scam({pos: [-1.95, 1.56, -3.0], look: [.1, .95, -.9], abs: true}), 2.0);
    const pull = onDoor(A, F.x(.14), F.sy(.8), F.z(-.68));
    await Promise.all([ikTo(I, "L", {t: pull, pole: [-.3, -1, -.7], arc: [0, .05, -.05]}, .45), setp(S, I, {roll: -.32, lean: .12, look: .55}, .45)]);
    const a0 = A.doorLH.rotation.y;
    await S.tween(.38, k => { A.doorLH.rotation.y = lerp(a0, OPEN * .42, ease(k)); });
    ikTo(I, "L", {t: onWheel(A, "L"), pole: [-.35, -1, -.55], arc: [0, .06, .08]}, .4);
    setp(S, I, {roll: 0, lean: -.2, look: 0}, .4);
    const a1 = A.doorLH.rotation.y;
    await S.tween(.2, k => { A.doorLH.rotation.y = a1 * (1 - k * k); });
    A.doorLH.rotation.y = 0;
    SND.play("door_close", .8);
    S.tween(.3, k => { A.body.rotation.x = Math.sin(k * Math.PI * 3) * .006 * (1 - k); }).then(() => { A.body.rotation.x = 0; });
    await S.wait(.2);
  }
  async function driverOut(S, A, I, ik, drv) {
    useRig(A);
    const T = S.T, {seat: SEAT, edge: EDGE} = seatFit(I);
    if (!I.human) {
      if (drv.stopEngine) drv.stopEngine();
      A.setLights(0);
      SND.play("door_open", .65);
      await S.tween(.45, k => { A.doorLH.rotation.y = OPEN * easeOut(k); });
      const p0 = I.root.position.clone();
      await S.tween(.7, k => { const e = ease(k); I.root.position.set(lerp(p0.x, .1, e), lerp(p0.y, groundAt(-1.4), e), lerp(p0.z, -1.4, e)); I.heading = lerp(0, -Math.PI / 2, e); I.sit = 1 - e; });
      I.sit = 0; I.seated = false; I.ground = groundAt(-1.4); S.scene.attach(I.root);
      await walk(S, ik, [[-.45, -1.55]], 1.5);
      await S.tween(.38, k => { A.doorLH.rotation.y = OPEN * (1 - k * k); });
      SND.play("door_close", .8);
      return;
    }
    // мотор глушит: ключ, фары гаснут
    await ikTo(I, "R", {t: onKey(A), pole: [-.25, -1, .5], arc: [0, .05, .02]}, .34);
    await S.tween(.15, k => { A.key.rotation.x = 1.1 * (1 - k); });
    if (drv.stopEngine) drv.stopEngine();
    S.tween(.35, k => { A.setLights(1 - k); });
    await S.wait(.15);
    // открывает дверь изнутри
    const F = A.fit, pull = onDoor(A, F.x(.14), F.sy(.8), F.z(-.68));
    ikTo(I, "R", {t: onWheel(A, "R"), pole: [-.35, -1, .55], arc: [0, .05, 0]}, .3);
    await Promise.all([ikTo(I, "L", {t: pull, pole: [-.3, -1, -.7], arc: [0, .04, -.04]}, .36), setp(S, I, {roll: -.12, look: .35}, .36)]);
    SND.play("door_open", .65);
    await S.tween(.42, k => { A.doorLH.rotation.y = OPEN * .45 * easeOut(k); });
    S.tween(.55, k => { A.doorLH.rotation.y = lerp(OPEN * .45, WIDE, easeOut(k)); });
    ikTo(I, "L", {t: onBody(A, ...PILLAR), pole: [-.7, -.6, -.5], arc: [0, .06, -.06]}, .45);
    setp(S, I, {roll: 0, look: 0}, .4);
    // разворот наружу: ноги через порог — левая первой
    const gR = [F.sx(.12), .072 + .024, F.z(-1.25)], gL = [F.sx(-.24), .072 + .024, F.z(-1.27)];
    const mR = [F.sx(.3), F.sy(.62), F.z(-.9)], mL = [F.sx(.12), F.sy(.58), F.z(-.94)];
    const fR = new T.Vector3(...PEDAL.R), fL = new T.Vector3(...PEDAL.L);
    const fw = {L: new T.Vector3(), R: new T.Vector3()}, up = {L: new T.Vector3(), R: new T.Vector3()};
    const footDir = (side, h, p) => { fw[side].set(Math.cos(h) * Math.cos(p), Math.sin(p), -Math.sin(h) * Math.cos(p)); up[side].set(-Math.cos(h) * Math.sin(p), Math.cos(p), Math.sin(h) * Math.sin(p)); };
    footDir("L", 0, .5); footDir("R", 0, .5);
    A.body.updateWorldMatrix(true, false);
    const bq = new T.Quaternion().setFromRotationMatrix(A.body.matrixWorld);
    const toW = (v, o) => o.copy(v).applyMatrix4(A.body.matrixWorld);
    const wR = new T.Vector3(), wL = new T.Vector3(), dR = new T.Vector3(), dL = new T.Vector3(), uR = new T.Vector3(), uL = new T.Vector3();
    I.ik.fR = {t: () => toW(fR, wR), w: 1, fwd: () => dR.copy(fw.R).applyQuaternion(bq), up: () => uR.copy(up.R).applyQuaternion(bq)};
    I.ik.fL = {t: () => toW(fL, wL), w: 1, fwd: () => dL.copy(fw.L).applyQuaternion(bq), up: () => uL.copy(up.L).applyQuaternion(bq)};
    S.wait(.3).then(() => ikTo(I, "R", {t: onWheel(A, "L"), pole: [-.3, -1, .6], arc: [0, .08, -.05]}, .5));
    await S.tween(1.2, k => {
      const e = ease(k), h = lerp(0, Math.PI / 2, e);
      seatAt(I, [lerp(SEAT[0], EDGE[0], e), lerp(SEAT[1], EDGE[1], e), lerp(SEAT[2], EDGE[2], smooth(0, .9, k))], h);
      const kl = smooth(0, .82, k), kr = smooth(.16, 1, k);
      fR.fromArray(bez(PEDAL.R, mR, gR, kr)); fL.fromArray(bez(PEDAL.L, mL, gL, kl));
      footDir("R", lerp(0, Math.PI / 2, kr), .5 * (1 - kr)); footDir("L", lerp(0, Math.PI / 2, kl), .5 * (1 - kl));
      I.lean = lerp(-.2, .46, smooth(0, .55, k)); I.nod = lerp(.02, .3, smooth(0, .55, k)); I.pelvis = lerp(-.06, -.1, e);
    });
    I.sit = 0;
    // встаёт: таз вверх и наружу, стопы на месте
    const hip1 = [F.sx(-.08), .933 + .024, F.z(-1.22)];
    ikTo(I, "R", null, .5);
    await S.tween(.95, k => {
      const e = ease(k);
      seatAt(I, [lerp(EDGE[0], hip1[0], e), lerp(EDGE[1], hip1[1], e), lerp(EDGE[2], hip1[2], smooth(0, .7, k))], Math.PI / 2);
      I.lean = lerp(.46, .05, smooth(.35, 1, k)); I.nod = lerp(.3, 0, smooth(.4, 1, k)); I.pelvis = lerp(-.1, 0, e);
    });
    ikTo(I, "L", null, .3); ikTo(I, "fL", null, .25); ikTo(I, "fR", null, .25);
    await S.wait(.1);
    S.scene.attach(I.root);
    I.seated = false; I.lean = 0; I.nod = 0; I.pelvis = 0; I.ground = groundAt(I.root.position.z);
    // выходит из проёма, разворачивается к двери и захлопывает её правой рукой; камера спереди слева
    S.cut(F.scam({pos: [2.75, 1.42, -3.95], look: [-.32, 1.02, -1.72], abs: true}));
    S.move(F.scam({pos: [2.5, 1.4, -3.8], look: [-.3, 1.02, -1.7], abs: true}), 2.2);
    await walk(S, ik, [[F.sx(-.12), F.z(-1.62)], [F.sx(-.28), F.z(-1.95)]], 1.3);
    await turnTo(S, ik, angTo(I.root.position, F.sx(.3), F.z(-1.6)), .25);
    const edge = onDoor(A, F.x(-.12), .94 + (F.roof - 1.4) * .4, F.z(-.845));
    await Promise.all([ikTo(I, "R", {t: edge, pole: [-.3, -1, .4]}, .3), setp(S, I, {lean: .12}, .3)]);
    const a0 = A.doorLH.rotation.y;
    const st = I.root.position.clone();
    await S.tween(.34, k => { const e = ease(k); A.doorLH.rotation.y = lerp(a0, a0 * .5, e); I.root.position.x = lerp(st.x, st.x + .12, e); I.root.position.z = lerp(st.z, st.z + .1, e); });
    ikTo(I, "R", null, .3); setp(S, I, {lean: 0}, .3);
    const a1 = A.doorLH.rotation.y;
    await S.tween(.22, k => { A.doorLH.rotation.y = a1 * (1 - k * k); });
    A.doorLH.rotation.y = 0;
    SND.play("door_close", .8);
    S.tween(.3, k => { A.body.rotation.x = Math.sin(k * Math.PI * 3) * .006 * (1 - k); }).then(() => { A.body.rotation.x = 0; });
    await S.wait(.15);
  }

  // ---------------- тест-драйв ----------------
  // Выруливает из кармана в полосу (руль и колёса поворачиваются, руки на руле), разгоняется мимо камеры и уезжает.
  // Затемнение: на карточке «круг по району» — точка бежит по кварталу. Потом он уже на месте: докатывается, глушит мотор, выходит.
  const ZL = -2.2;                                         // середина полосы
  const smoother = u => { u = clamp(u, 0, 1); return u * u * u * (u * (u * 6 - 15) + 10); };
  async function testDrive(S, A, I, ik) {
    const T = S.T, R = A.root;
    const pz = x => ZL * smoother((x - .5) / 10.5);
    // длина дуги по x — чтобы скорость была честной
    const N = 1800, SX = new Float32Array(N + 1);
    for (let i = 1; i <= N; i++) { const x0 = (i - 1) * .05, x1 = i * .05; SX[i] = SX[i - 1] + Math.hypot(.05, pz(x1) - pz(x0)); }
    const xAt = s => { let lo = 0, hi = N; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (SX[m] < s) lo = m; else hi = m; } return (lo + (s - SX[lo]) / Math.max(1e-6, SX[hi] - SX[lo])) * .05; };
    let lx = 0, lz = 0, st = 0;
    const place = x => {
      const z = pz(x), d1 = (pz(x + .05) - pz(x - .05)) / .1, d2 = (pz(x + .1) - 2 * z + pz(x - .1)) / .01;
      const kap = -d2 / Math.pow(1 + d1 * d1, 1.5);
      st = lerp(st, Math.atan(2.79 * kap), .25);
      A.steerTo(st);
      A.roll(Math.hypot(x - lx, z - lz));
      R.position.set(x, 0, z); R.rotation.y = -Math.atan(d1);
      lx = x; lz = z;
    };
    // та же камера: машина выруливает к ней, проходит совсем рядом, камера поворачивается вслед
    const camP = v3(T, A.fit.cam({pos: [4.55, .95, -3.55], look: [0, 0, 0]}).pos), look = new T.Vector3(), tmp = new T.Vector3(), cp = new T.Vector3();
    S.rig(() => {
      tmp.set(Math.cos(R.rotation.y), 0, -Math.sin(R.rotation.y));
      look.set(R.position.x, .8, R.position.z).addScaledVector(tmp, .8);
      return {pos: cp.copy(camP).setX(camP.x + clamp(R.position.x - 2.5, 0, 9) * .22), look};
    }, .6);
    // глянул в зеркало — и поехал
    await setp(S, I, {look: .75}, .35);
    SND.rev(1);
    setp(S, I, {look: 0}, .9);
    await S.tween(3.3, k => {
      const t = k * 3.3, s = .5 * 2.7 * t * t;
      place(xAt(s));
      A.uni.uBrake.value = 0;
    });
    // затемнение: «круг по району»
    const fade = host.querySelector(".mx-fade"), path = fade.querySelector(".mx-rt-go"), car = fade.querySelector(".mx-rt-car");
    const len = path ? path.getTotalLength() : 0;
    if (path) path.style.strokeDasharray = String(len);
    const route = k => {
      if (!path) return;
      path.style.strokeDashoffset = String(len * (1 - k));
      const p = path.getPointAtLength(len * k); car.setAttribute("cx", p.x.toFixed(1)); car.setAttribute("cy", p.y.toFixed(1));
    };
    route(0);
    await S.tween(.5, k => { fade.style.opacity = k; });
    SND.rev(.5);
    // он уже вернулся: стоит чуть позади места, камера — у водительской двери
    A.steerTo(0); R.rotation.y = 0; R.position.set(-.6, 0, 0); lx = -.6; lz = 0;
    S.cut(A.fit.scam({pos: [-2.85, 1.95, -3.6], look: [-.08, .95, -.92], abs: true}));
    await S.tween(1.85, k => route(ease(k)));
    S.move(A.fit.scam({pos: [-2.6, 1.85, -3.45], look: [-.08, .95, -.95], abs: true}), 6);
    SND.rev(.15);
    // экран светлеет, машина докатывается на место и встаёт
    S.tween(.7, k => { fade.style.opacity = 1 - k; }).then(() => { fade.style.opacity = ""; });
    A.uni.uBrake.value = 1;
    let x0 = -.6;
    await S.tween(.85, k => { const x = -.6 * (1 - easeOut(k)); A.roll(x - x0); x0 = x; R.position.x = x; });
    SND.rev(0);
    A.body.rotation.z = -.012;
    await S.tween(.35, k => { A.body.rotation.z = -.012 * (1 - k) * Math.cos(k * Math.PI * 1.5); });
    A.body.rotation.z = 0; A.uni.uBrake.value = 0;
  }

  // холостой ход: дрожь кузова и дым из трубы
  function idle(S, A) {
    const T = S.T, puffs = [], ex = -2.4 - A.fit.dl;
    let acc = 0;
    const off = S.every(dt => {
      const t = S.time;
      A.body.position.y = Math.sin(t * 47) * .0025 - .002; A.body.rotation.x = Math.sin(t * 31) * .0015;
      acc += dt;
      if (acc > .18) {
        acc = 0;
        const sp = new T.Sprite(new T.SpriteMaterial({map: puffTex(T), color: S.pal === PAL.day ? 0xdedede : 0x9c94a8, transparent: true, opacity: .0, depthWrite: false}));
        sp.position.set(ex, .3, -.6); sp.scale.set(.2, .2, 1); A.root.add(sp); puffs.push({sp, t: 0});
      }
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i]; p.t += dt;
        const k = p.t / 1.8;
        p.sp.position.set(ex - k * 1.1, .3 + k * .6, -.6 - k * .25);
        const s = .2 + k * 1.1; p.sp.scale.set(s, s, 1); p.sp.material.opacity = .32 * Math.sin(Math.min(1, k) * Math.PI) ;
        if (k >= 1) { A.root.remove(p.sp); p.sp.material.dispose(); puffs.splice(i, 1); }
      }
    });
    return () => { off(); SND.engine(false); };
  }

  function ring(S, car, x, y, z, color) {
    const T = S.T;
    const mk = (g, o) => { const m = new T.Mesh(g, new T.MeshBasicMaterial({color, transparent: true, opacity: o, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide})); m.position.set(x, y, z); car.body.add(m); return m; };
    const r = mk(new T.RingGeometry(.035, .06, 32), .95), d = mk(new T.CircleGeometry(.032, 16), 1), r2 = mk(new T.RingGeometry(.05, .058, 32), .7);
    S.tween(.85, k => {
      r.scale.setScalar(1 + k * 4.5); r.material.opacity = .95 * (1 - k);
      r2.scale.setScalar(1 + easeOut(k) * 8); r2.material.opacity = .7 * (1 - k);
      d.material.opacity = 1 - k * k;
    }).then(() => [r, d, r2].forEach(m => { car.body.remove(m); m.geometry.dispose(); m.material.dispose(); }));
  }

  // ---------------- плашка проверки ----------------
  function hudStart(stages, buy) {
    const card = host.querySelector(".mx-card");
    card.className = "mx-card hud";
    card.innerHTML = `<div class="mx-hud">
        <div class="mx-hud-h"><span class="mx-hud-ic"><i class="mx-radar"></i>🔍</span>
          <div><b>${buy ? "Проверяем машину" : "Проверка покупателем"}</b><small class="mx-step">…</small></div>
          <em class="mx-pct">0%</em></div>
        <div class="mx-bar"><i></i></div>
        <div class="mx-rows"></div>
        <div class="mx-strip">${stages.map(s => `<i data-k="${esc(s.key)}">${s.icon || "•"}</i>`).join("")}
          <span class="mx-cnt"><span class="ok">✅ <b>0</b></span><span class="bad">⚠️ <b>0</b></span></span></div>
      </div>`;
    requestAnimationFrame(() => card.classList.add("on"));
    const rows = card.querySelector(".mx-rows"), bar = card.querySelector(".mx-bar i"), pct = card.querySelector(".mx-pct");
    const by = Object.fromEntries(stages.map(s => [s.key, s]));
    const done = new Set(), begun = new Set();
    let ok = 0, bad = 0;
    const row = (s, st) => `<div class="mx-row ${st}" data-k="${esc(s.key)}"><span class="mx-row-ic">${s.icon || "•"}</span>
        <div><b>${esc(s.title)}</b><small>${st === "pending" ? "проверяем…" : esc(s.note || "")}</small></div>
        <span class="mx-row-st">${st === "pending" ? '<i class="mx-spin"></i>' : s.ok ? "✅" : "⚠️"}</span></div>`;
    const find = key => [...rows.children].find(el => el.dataset.k === String(key));
    const dot = key => [...card.querySelectorAll(".mx-strip i")].find(el => el.dataset.k === String(key));
    const upd = () => {
      const p = stages.length ? Math.round(done.size / stages.length * 100) : 100;
      bar.style.width = `${p}%`; pct.textContent = `${p}%`;
      card.querySelector(".mx-cnt .ok b").textContent = ok; card.querySelector(".mx-cnt .bad b").textContent = bad;
    };
    const api = {
      begin(key, label) {
        if (label) card.querySelector(".mx-step").textContent = label;
        const s = by[key]; if (!s || begun.has(key)) return;
        begun.add(key);
        const d = dot(key); d && d.classList.add("pending");
        rows.insertAdjacentHTML("beforeend", row(s, "pending"));
        const el = rows.lastElementChild; void el.offsetWidth; el.classList.add("in");
        while (rows.children.length > 3) rows.firstElementChild.remove();
      },
      done(key) {
        const s = by[key]; if (!s || done.has(key)) return;
        if (!begun.has(key)) api.begin(key);
        done.add(key);
        const d = dot(key); if (d) { d.classList.remove("pending"); d.classList.add(s.ok ? "ok" : "bad"); }
        const el = find(key);
        if (el) { el.outerHTML = row(s, s.ok ? "ok" : "bad"); const n = find(key); n && n.classList.add("in", "pop"); }
        if (s.ok) ok++; else { bad++; buzz("warning"); }
        upd();
      },
      finish() {
        stages.forEach(s => api.done(s.key));
        card.querySelector(".mx-hud").classList.add("done", bad ? "has-bad" : "all-ok");
        card.querySelector(".mx-hud-h b").textContent = "Осмотр завершён";
        card.querySelector(".mx-step").textContent = bad ? `Замечаний: ${bad}` : "Серьёзных проблем нет";
        card.querySelector(".mx-hud-ic").innerHTML = bad ? "⚠️" : "✅";
        upd();
      },
      bad: () => bad,
    };
    return api;
  }

  function close(animated) {
    const h = host, s = S;
    host = null; S = null;
    SND.engine(false);
    if (state.done) { const d = state.done; state.done = null; d("later"); }
    if (!h) return;
    const go = () => {
      try { s && s.dispose(); } catch (e) {}
      h.remove();
      const m = document.getElementById("inspection");
      if (!m || m.classList.contains("hidden")) document.body.classList.remove("locked");
    };
    if (animated) { h.classList.add("leave"); setTimeout(go, 450); } else go();
  }

  // Весь путь: встреча (или сразу осмотр) → begin() отдаёт результат осмотра с сервера → анимация.
  // Ответ: {result, shot} | {later: true} | {error}
  async function run(item, {quick = false, begin, time} = {}) {
    if (quick) {
      await setup(item, {time});
      const {person, car, buy} = state;
      title("🔍", buy ? "Осмотр машины" : "Покупатель смотрит машину", `${person} · ${car.name || ""}`);
      const G = S.people[state.guest], H = S.people[state.host];
      S.cars.other.root.position.set(-6.4, 0, .05);
      if (state.taxi) S.cars.other.root.visible = false;
      G.root.position.set(-2.85, 0, 2.2); G.ground = groundAt(2.2); H.root.position.set(-2.02, 0, 2.28); H.ground = groundAt(2.28);
      G.watch = H; H.watch = G;
      S.cut({pos: [3.1, 2.6, 9.4], look: [-1.05, .9, 1.25]});
    } else {
      const r = await meet(item, {time});
      if (r !== "start") return {later: true};
    }
    let result;
    try { result = await begin(); }
    catch (e) { close(true); return {error: e.message || String(e)}; }
    const card = host && host.querySelector(".mx-card");
    if (card) card.classList.remove("on");
    await new Promise(r => setTimeout(r, 260));
    const shot = await inspect(item, result);
    return {result, shot};
  }

  // ---------------- кино (пролог): тот же город или гараж, люди и машины, но режиссура снаружи — prologue.js ----------------
  // P — палитра (PAL.eve, PAL.garage…). Возвращает сцену S (камера, твины, реплики) и кто есть кто для людей.
  async function cine(P, ok) {
    await preload();
    let human = false;
    try { if (window.People) { await People.load(); human = true; } } catch (e) { console.warn("люди не загрузились", e); }
    if (ok && !ok()) return null;
    const T = window.THREE;
    close();
    mount();
    host.classList.add("cine");
    SND.unlock(); SND.load();
    try { S = build(T, host, P); } catch (e) { close(); throw e; }
    state = {cine: true};
    return {T, S, host, human, person: human ? makeHuman : makePerson};
  }

  const kit = () => ({preload, build, makeCar, SND, PAL, glowTex, puffTex, mergeParts, clamp, lerp, ease, easeOut, smooth,
                      cine, walk, turnTo, arm, setp, angTo, groundAt, looks, glows: glowTex});
  return {supported, preload, run, close, cine, kit, get active() { return !!host; }, get isCine() { return !!(host && state && state.cine); }, _debug: () => S};
})();
