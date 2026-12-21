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
      s.src = "/static/vendor/three.min.js"; s.onload = res; s.onerror = () => { threeP = null; rej(new Error("3D не загрузился")); };
      document.head.appendChild(s);
    });
    return threeP;
  }
  function preload() {
    if (!readyP) readyP = Promise.all([loadThree(), CarModel.load()]).catch(e => { readyP = null; throw e; });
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
    const ac = () => { try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === "suspended") ctx.resume(); } catch (e) { return null; } return ctx; };
    function load() {
      const c = ac(); if (!c) return;
      NAMES.forEach(n => {
        if (bufs[n] !== undefined) return; bufs[n] = null;
        fetch(`/static/sfx/${n}.mp3?v=1`).then(r => r.arrayBuffer()).then(b => new Promise((res, rej) => c.decodeAudioData(b, res, rej))).then(b => { bufs[n] = b; }).catch(() => {});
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
    return {load, play, beep, engine, unlock: ac};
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
  const CAR_FS = `
    uniform vec3 uLight, uCam, uBody, uSunDir, uSun, uAmb, uRim, uZen, uHor, uGround;
    uniform float uGlow, uLights, uBrake;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId;
    void main() {
      vec3 n = normalize(vNrm);
      bool inside = !gl_FrontFacing;
      if (inside) n = -n;
      float id = inside ? 31.0 : floor(vId + 0.5);
      float v = floor(id / 64.0 + 0.001), b = id - v * 64.0;
      bool paint = v < 0.5 && (b < 13.5 || b == 27.0 || b == 32.0 || b == 34.0 || b == 36.0);
      bool glass = b == 20.0;
      vec3 c0 = vCol * 0.3, c1 = vCol * 1.05;
      if (paint) {
        c0 = uBody * 0.34; c1 = min(uBody * 1.08 + 0.04, vec3(1.0));
        if (b == 27.0 || b == 34.0 || b == 36.0) { c0 *= 0.78; c1 *= 0.78; }
      }
      else if (glass) { c0 = vec3(0.01, 0.012, 0.02); c1 = vec3(0.07, 0.08, 0.11); }
      else if (b == 21.0 || b == 22.0) { c0 = vCol * 0.5 + vec3(0.25, 0.22, 0.16); c1 = vCol * 0.6 + vec3(0.6, 0.56, 0.45); }
      else if (b == 25.0 || b == 35.0) { c0 = vCol * 0.45; c1 = vCol * 1.2; }
      else if (b == 31.0) { c0 = vec3(0.0); c1 = vec3(0.03); }
      else if (b == 37.0) { c0 = vec3(0.04, 0.04, 0.05) + uGlow * vec3(0.05, 0.05, 0.05); c1 = vec3(0.3, 0.29, 0.28) + uGlow * vec3(0.32, 0.31, 0.28); }
      vec3 V = normalize(uCam - vPos);
      float dif = max(dot(n, uLight), 0.0);
      vec3 col = mix(c0, c1, clamp(0.16 + 0.84 * dif, 0.0, 1.0)) * mix(uAmb, uSun, dif);
      float nv = clamp(dot(n, V), 0.0, 1.0), fr = pow(1.0 - nv, 4.0);
      if (paint || glass || b == 30.0) {
        vec3 R = reflect(-V, n);
        vec3 env = R.y > 0.0 ? mix(uHor, uZen, pow(clamp(R.y, 0.0, 1.0), 0.55)) : mix(uHor * 0.55, uGround, clamp(-R.y * 5.0, 0.0, 1.0));
        float k = glass ? 0.3 + fr * 0.6 : b == 30.0 ? 0.25 : 0.1 + fr * 0.55;
        col = mix(col, env, k);
        col += pow(max(dot(R, uLight), 0.0), 60.0) * uSun * (glass ? 0.9 : 0.7);
        col += pow(max(dot(R, uSunDir), 0.0), 24.0) * uRim * 0.45;
      }
      col += fr * max(dot(n, uSunDir) + 0.25, 0.0) * uRim * 0.35;
      if (b == 21.0) col = mix(col, vec3(1.9, 1.8, 1.55), uLights);
      if (b == 25.0) col = mix(col, vec3(1.6, 0.12, 0.08), max(uLights * 0.75, uBrake));
      gl_FragColor = vec4(col, 1.0);
    }`;
  let GEO = null;
  function carGeometry(T) {
    if (GEO) return GEO;
    const full = CarModel.geometry(T);
    const sub = keep => {
      const g0 = CarModel.geometry(T, keep), g = new T.BufferGeometry();
      ["position", "normal", "aCI"].forEach(k => g.setAttribute(k, full.getAttribute(k)));
      g.setIndex(g0.index); g.boundingSphere = g0.boundingSphere; g.boundingBox = g0.boundingBox;
      return g;
    };
    const W = (CarModel.meta && CarModel.meta.wheels) || [[1.536, .307, -.721, .309], [1.536, .306, .733, .309], [-1.254, .307, -.706, .309], [-1.254, .307, .718, .309]];
    const isHood = id => id === 1 || id === 65;
    const isDoor = (id, t) => id === 9 || id === 73 || (id === 20 && (() => { const c = CarModel.center(t); return c[2] > .5 && c[0] > -.27 && c[0] < .89; })());
    const wheelOf = (id, t) => {
      if (id !== 29 && id !== 30) return -1;
      const c = CarModel.center(t); let best = -1, bd = 1e9;
      W.forEach((w, i) => { const d = (c[0] - w[0]) ** 2 + (c[1] - w[1]) ** 2 + (c[2] - w[2]) ** 2; if (d < bd) { bd = d; best = i; } });
      return bd < .36 ? best : -1;
    };
    // номер колеса для каждого треугольника считаем один раз
    const cache = new Map();
    const wid = (id, t) => { if (id !== 29 && id !== 30) return -1; if (!cache.has(t)) cache.set(t, wheelOf(id, t)); return cache.get(t); };
    GEO = {
      body: sub((id, t) => !isHood(id) && !isDoor(id, t) && wid(id, t) < 0),
      hood: sub(isHood),
      door: sub(isDoor),
      wheels: W.map((w, i) => ({c: w, g: sub((id, t) => wid(id, t) === i)})),
    };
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
  function makeCar(T, S, hex, opts = {}) {
    const g = carGeometry(T), P = S.pal;
    const uni = {
      uLight: S.shared.uLight, uCam: S.shared.uCam, uSunDir: S.shared.uSunDir,
      uSun: {value: v3(T, P.sun)}, uAmb: {value: v3(T, P.amb)}, uRim: {value: colV(T, P.rimC).multiplyScalar(P.rimI)},
      uZen: {value: colV(T, P.zen)}, uHor: {value: colV(T, P.hor)}, uGround: {value: colV(T, P.asphalt).multiplyScalar(.5)},
      uBody: {value: colV(T, hex || "#8a8f99")}, uGlow: {value: 0}, uLights: {value: 0}, uBrake: {value: 0},
    };
    // цвет кузова как в меню: линейный, чуть темнее
    const c = new T.Color(hex || "#8a8f99"); uni.uBody.value.set(Math.pow(c.r, 1.25), Math.pow(c.g, 1.25), Math.pow(c.b, 1.25));
    const mat = new T.ShaderMaterial({uniforms: uni, vertexShader: CarModel.VS, fragmentShader: CAR_FS, side: T.DoubleSide});
    const root = new T.Group(), body = new T.Group(); root.add(body);
    body.add(new T.Mesh(g.body, mat));
    const hinge = new T.Group(); hinge.position.set(.9, .93, 0); body.add(hinge);
    const hood = new T.Mesh(g.hood, mat); hood.position.set(-.9, -.93, 0); hinge.add(hood);
    const doorH = new T.Group(); doorH.position.set(.86, 0, .83); body.add(doorH);
    const door = new T.Mesh(g.door, mat); door.position.set(-.86, 0, -.83); doorH.add(door);
    const wheels = g.wheels.map(w => {
      const piv = new T.Group(); piv.position.set(w.c[0], w.c[1], w.c[2]); root.add(piv);
      const m = new T.Mesh(w.g, mat); m.position.set(-w.c[0], -w.c[1], -w.c[2]); piv.add(m);
      return {piv, r: w.c[3]};
    });
    const sh = new T.Mesh(new T.PlaneGeometry(5.9, 2.7), new T.MeshBasicMaterial({map: shadowTex(T), transparent: true, depthWrite: false, opacity: .95}));
    sh.rotation.x = -Math.PI / 2; sh.position.y = .006; root.add(sh);
    // фары и фонари: ореолы, свет на асфальте
    const glows = [];
    const glow = (x, y, z, color, s) => {
      const sp = new T.Sprite(new T.SpriteMaterial({map: glowTex(T), color, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false}));
      sp.position.set(x, y, z); sp.scale.set(s, s, 1); body.add(sp); glows.push(sp); return sp;
    };
    [-.56, .56].forEach(z => { glow(2.27, .59, z, 0xfff1d0, 1.05); glow(-2.27, .77, z * 1.2, 0xff2a18, .5); });
    const beam = new T.Mesh(new T.PlaneGeometry(7, 4.2), new T.MeshBasicMaterial({map: glowTex(T), color: 0xfff0cc, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false}));
    beam.rotation.x = -Math.PI / 2; beam.position.set(5.4, .012, 0); root.add(beam);
    let roll = 0;
    const car = {
      root, body, hinge, doorH, uni, mat, wheels, x: 0, lights: 0,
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
        root.position.y = this.ground;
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

  // ---------------- сцена ----------------
  function build(T, host, P) {
    const cv = host.querySelector("canvas");
    const renderer = new T.WebGLRenderer({canvas: cv, antialias: true, alpha: false, powerPreference: "high-performance"});
    renderer.setClearColor(new T.Color(P.hor), 1);
    const scene = new T.Scene();
    scene.fog = new T.Fog(new T.Color(P.fog), 22, 95);
    const camera = new T.PerspectiveCamera(40, 1, .1, 400);
    const keyDir = v3(T, P.key).normalize(), sunDir = v3(T, P.sunDir).normalize();
    const shared = {uLight: {value: keyDir}, uCam: {value: new T.Vector3()}, uSunDir: {value: sunDir}};
    scene.add(new T.HemisphereLight(col(T, P.hemiS), col(T, P.hemiG), P.hemiI));
    const key = new T.DirectionalLight(col(T, P.keyC), P.keyI); key.position.copy(keyDir).multiplyScalar(20); scene.add(key);
    const rim = new T.DirectionalLight(col(T, P.rimC), P.rimI); rim.position.copy(sunDir).multiplyScalar(20); scene.add(rim);
    buildCity(T, scene, P);

    let W = 0, H = 0, focusY = .4;
    const lens = {tanU: .4, tanD: .6, tanH: .3};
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
      const vis = a < .75 ? 54 : a < 1.1 ? 46 : 36;          // видимый угол по вертикали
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
      T, scene, camera, renderer, shared, pal: P, cars: {}, people: {}, fx: [], bubbles: [], time: 0, speed: 1.55, base: 1.55, onFrame: [],
      fit,
      cut(s) { const v = shot(s); cam.pos.copy(v.pos); cam.look.copy(v.look); cam.from = cam.to = null; cam.follow = null; },
      move(s, dur = 1.6) { const v = shot(s); cam.from = {pos: cam.pos.clone(), look: cam.look.clone()}; cam.to = v; cam.t0 = api.time; cam.dur = dur; cam.follow = null; },
      follow(p, off, look, rate = 2.6) { cam.to = cam.from = null; cam.follow = {p, off: v3(T, off).multiplyScalar(far()), look: v3(T, look), rate}; },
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
      if (cam.follow) {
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
      for (const p of Object.values(api.people)) p.update(dt, api.time);
      api.fx = api.fx.filter(f => {
        if (f.until !== undefined) { if (api.time >= f.until) { f.done(); return false; } return true; }
        if (f.tick()) { f.done && f.done(); return false; }
        return true;
      });
      api.onFrame.slice().forEach(fn => fn(dt));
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
      if (api.bubbles.length) { const t = host.querySelector(".mx-top"); topY = t ? t.getBoundingClientRect().bottom : 120; }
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
      api.bubbles.push({el, who, until: api.time + sec, anchor: v => v.set(0, 2.02 - p.crouch * .36 - p.lean * .25, 0).applyMatrix4(p.root.matrixWorld)});
    };
    api.pop = (pos, text, sec = 1.2, cls = "") => {
      const el = document.createElement("div");
      el.className = `mx-pop ${cls}`; el.textContent = text; layer.appendChild(el);
      const t0 = api.time, base = pos.clone();
      api.bubbles.push({el, until: api.time + sec, anchor: v => v.set(base.x, base.y + (api.time - t0) * .32, base.z)});
    };
    api.dispose = () => {
      alive = false; cancelAnimationFrame(raf); ro.disconnect();
      const keepG = new Set(GEO ? [GEO.body, GEO.hood, GEO.door, ...GEO.wheels.map(w => w.g)] : []);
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
  const setv = (S, obj, key, to, dur = .4) => { const a = obj[key]; return S.tween(dur, k => { obj[key] = lerp(a, to, ease(k)); }); };

  // ---------------- оверлей ----------------
  let S = null, host = null, state = {};

  function mount() {
    host = document.createElement("div");
    host.id = "meet"; host.className = "meet";
    host.innerHTML = `<canvas class="mx-cv"></canvas><div class="mx-vig"></div><div class="mx-bubbles"></div>
      <div class="mx-bars"><i></i><i></i></div>
      <div class="mx-top"><div class="mx-pill"><span class="mx-ico">🤝</span><div><b class="mx-title"></b><small class="mx-sub"></small></div></div>
        <button class="mx-skip" type="button"><span>Пропустить</span><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M4 5l9 7-9 7zM14 5l9 7-9 7z"/></svg></button></div>
      <div class="mx-card"></div><div class="mx-flash"></div>`;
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
    return {
      me: {shirt: "#ff8a1f", jacket: "#f3f0ea", pants: "#283244", shoe: "#f4f4f4", hair: "#3b2a1c", cap: "#1d2230", skin: "#eab993", long: true},
      them: {
        shirt: SHIRTS[h % SHIRTS.length], pants: pick(["#30343d", "#3d4a5c", "#4b3f34", "#22262e"], h >> 3), shoe: pick(["#f2f2f2", "#2a2a2a", "#6b4a32"], h >> 5),
        hair: pick(["#2a1d14", "#6b4a2a", "#141414", "#b08850", "#8f8f8f"], h >> 7), skin: pick(["#eab993", "#d9a37d", "#f1c9a8", "#c98e6a"], h >> 9),
        longHair: female, beard: !female && (h >> 11) % 3 === 0, glasses: (h >> 13) % 4 === 0, long: (h >> 15) % 2 === 0,
        cap: !female && (h >> 17) % 5 === 0 ? pick(["#7a1f22", "#1f3b6e", "#222"], h >> 19) : null,
      },
    };
  }

  // ---------------- сцена встречи ----------------
  async function setup(item, opts) {
    await preload();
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
    try { S = build(T, host, P); } catch (e) { close(); throw e; }
    state = {item, buy, person, car, done: null, quick: !!opts.quick};
    // кто есть кто: «гость» приехал (ты к продавцу или покупатель к тебе), он же и осматривает машину
    const A = makeCar(T, S, car.color_hex || "#c43a31"); S.scene.add(A.root); S.cars.main = A;
    const taxi = buy && !mine;
    const B = makeCar(T, S, buy ? (mine?.color_hex || "#f2c230") : BUYER_COLORS[hash(person) % BUYER_COLORS.length], {taxi});
    S.scene.add(B.root); S.cars.other = B;
    const L = looks(person);
    const me = makePerson(T, L.me), them = makePerson(T, L.them);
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
    const bx = -6.4;
    B.root.position.set(bx - 26, 0, .05); B.setLights(1);
    S.cut({pos: [3.6, 2.9, 2.1], look: [-6.2, .5, .8]});
    S.move({pos: [3.0, 2.6, 2.6], look: [-6.0, .6, .9]}, 4.2);
    SND.engine(false);
    let px = B.root.position.x;
    await S.tween(2.6, k => { const x = bx - 26 * Math.pow(1 - k, 2.4); B.roll(x - px); px = x; B.root.position.x = x; B.uni.uBrake.value = k > .55 ? 1 : 0; });
    B.uni.uBrake.value = 0;
    await S.wait(.25);
    // выходит: из такси — с пассажирской стороны, из своей — с водительской и обходит машину спереди
    const start = taxi ? [bx - .75, 1.15] : [bx + .25, -1.15];
    G.root.position.set(start[0], 0, start[1]); G.heading = taxi ? Math.PI / 2 * -1 : 0; G.root.visible = true; G.ground = groundAt(start[1]);
    SND.play(taxi ? "door_open" : "door_close", .55);
    if (!taxi) B.setLights(0);
    const meetG = [-2.85, 2.2], meetH = [-2.02, 2.28];
    const route = taxi ? [[bx - .2, 1.85], meetG] : [[bx + 2.9, -.95], [bx + 3.3, .5], [-3.4, 1.95], meetG];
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
    await Promise.all([arm(S, gk, "R", [1.02, .42, .34], .42), arm(S, hk, "R", [1.02, .42, .34], .42)]);
    G.shake = H.shake = 1; buzz("light");
    S.say(gk, buy ? "Добрый день! Смотрю машину 🤝" : "Здравствуйте! Посмотрим? 🤝", 2.0);
    await S.wait(1.3);
    G.shake = H.shake = 0;
    await Promise.all([arm(S, gk, "R", null, .4), arm(S, hk, "R", null, .4)]);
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
    const photo = window.CarArt ? CarArt.svg({...car}) : "";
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
    start: {buy: ["Заводится с пол-оборота 😎", "Слышите, как ровно?"], sell: ["Заводится с пол-оборота 😎", "Слушайте, как работает"]},
  };
  async function inspect(item, result) {
    if (!S || !host) throw new Error("нет сцены");
    const T = S.T, {buy} = state, ik = state.guest, hk = state.host;
    const I = S.people[ik], H = S.people[hk], A = S.cars.main;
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
    I.root.position.set(2.15, 0, 1.95); I.ground = groundAt(1.95); I.heading = 0;
    S.cut({pos: [5.9, 2.3, 4.4], look: [2.3, .98, .45]});
    hud.begin("engine", "Под капотом");
    await walk(S, ik, [[3.05, 1.15], [3.15, .12]], 1.8);
    await turnTo(S, ik, Math.PI, .25);

    // ---- капот: мотор и коробка ----
    SND.play("hood_open", .7);
    S.move({pos: [4.95, 2.5, 3.35], look: [2.4, 1.0, .05]}, 1.2);
    await S.tween(.75, k => { A.hinge.rotation.z = 1.12 * easeOut(k); });
    I.torch.visible = true;
    await Promise.all([setv(S, I, "lean", .62, .38), setv(S, I, "nod", .25, .38), arm(S, ik, "R", [1.32, .45, .15], .38), arm(S, ik, "L", [.95, .55, -.25], .38)]);
    S.tween(.3, k => { A.uni.uGlow.value = k; });
    say(ik, "hood");
    const eng = new T.Vector3(1.45, 1.0, 0);
    S.tween(2.2, k => { I.armR = [1.32 + Math.sin(k * 11) * .12, .45 + Math.sin(k * 7) * .1, .15 + Math.sin(k * 6) * .25]; });
    await S.wait(.35); S.pop(eng.clone().add(new T.Vector3(.25, .1, -.32)), "🛢️");
    await S.wait(.4); S.pop(eng.clone().add(new T.Vector3(-.15, .16, .3)), "💧");
    say(hk, "hoodHost");
    await S.wait(.45);
    hud.done("engine");
    hud.begin("gearbox", "Коробка передач");
    await setv(S, I, "lean", .82, .35);
    S.pop(eng.clone().add(new T.Vector3(-.35, -.05, -.1)), "⚙️");
    await S.wait(.6);
    hud.done("gearbox");
    S.tween(.3, k => { A.uni.uGlow.value = 1 - k; });
    await Promise.all([setv(S, I, "lean", 0, .32), setv(S, I, "nod", 0, .32), arm(S, ik, "R", null, .3), arm(S, ik, "L", null, .3)]);
    I.torch.visible = false;
    await S.tween(.42, k => { A.hinge.rotation.z = 1.12 * (1 - k * k); });
    SND.play("hood_close", .75);
    A.body.position.y = -.012; S.tween(.25, k => { A.body.position.y = -.012 * (1 - k); });

    // ---- подвеска: покачать машину за крыло ----
    hud.begin("suspension", "Подвеска и тормоза");
    S.move({pos: [4.3, 1.55, 4.9], look: [1.35, .78, .95]}, 1.2);
    await walk(S, ik, [[2.7, 1.48], [1.6, 1.48]], 1.9);
    await turnTo(S, ik, Math.PI / 2, .2);
    S.pop(new T.Vector3(1.54, .75, 1.15), "🛞", 1.0);
    await Promise.all([setv(S, I, "lean", .55, .24), arm(S, ik, "R", [.95, .35, .25], .24), arm(S, ik, "L", [.95, .35, -.25], .24)]);
    for (let i = 0; i < 2; i++) {
      await Promise.all([setv(S, I, "lean", .72, .14), S.tween(.14, k => { A.body.position.y = -.05 * ease(k); A.body.rotation.x = .012 * ease(k); })]);
      await Promise.all([setv(S, I, "lean", .55, .18), S.tween(.42, k => { const d = Math.cos(k * Math.PI * 2.5) * Math.exp(-k * 3.5); A.body.position.y = -.05 * d; A.body.rotation.x = .012 * d; })]);
    }
    A.body.position.y = 0; A.body.rotation.x = 0;
    hud.done("suspension");
    await Promise.all([setv(S, I, "lean", 0, .25), arm(S, ik, "R", null, .25), arm(S, ik, "L", null, .25)]);

    // ---- кузов: толщиномер по правому борту, приставным шагом ----
    hud.begin("body", gauge ? "Толщиномер по кузову" : "Осмотр кузова");
    if (gauge) I.gauge.visible = true;
    S.follow(I, [2.4, 1.5, 2.9], [-.6, .82, -.9], 2.6);
    const spots = [[.45, .78], [-.6, .78], [-1.6, .8]];
    for (let i = 0; i < spots.length; i++) {
      const [x, y] = spots[i];
      await walk(S, ik, [[x, 1.42]], 1.9, Math.PI / 2);
      if (gauge) {
        await Promise.all([setv(S, I, "lean", .3, .16), arm(S, ik, "R", [.72, .32, .02], .18)]);
        ring(S, A, x, y, .895, 0x5dffb0);
        SND.beep(2050 + i * 140, .08);
        I.screen.material.color.setHex(0xffd166);
        S.pop(new T.Vector3(x, y + .42, 1.0), "замер…", .65, "g");
        await S.wait(.3);
        I.screen.material.color.setHex(0x5dffb0);
        await Promise.all([setv(S, I, "lean", 0, .14), arm(S, ik, "R", null, .14)]);
      } else {
        await Promise.all([setv(S, I, "lean", .35, .18), setv(S, I, "nod", .2, .18), arm(S, ik, "R", [.8, .4, 0], .2)]);
        S.pop(new T.Vector3(x, y + .45, 1.0), "👀", .7);
        await S.wait(.28);
        await Promise.all([setv(S, I, "lean", 0, .16), setv(S, I, "nod", 0, .16), arm(S, ik, "R", null, .16)]);
      }
    }
    I.gauge.visible = false;
    hud.done("body");

    // ---- салон: дверь, сканер под руль, фонарик, ключ ----
    hud.begin("electric", scanner ? "Сканер и электрика" : "Электрика");
    S.move({pos: [-1.85, 1.9, 4.75], look: [.2, 1.0, 1.0]}, 1.3);
    await walk(S, ik, [[-.48, 1.52]], 1.9);
    await turnTo(S, ik, .25, .18);
    await arm(S, ik, "R", [.95, .2, .2], .18);
    SND.play("door_open", .7);
    await S.tween(.5, k => { A.doorH.rotation.y = 1.02 * easeOut(k); });
    arm(S, ik, "R", null, .16);
    await walk(S, ik, [[.12, 1.42]], 1.5, Math.PI / 2);
    if (scanner) I.scan.visible = true;
    await Promise.all([setv(S, I, "lean", .95, .34), setv(S, I, "crouch", .25, .34), arm(S, ik, "L", [1.2, .5, 0], .34)]);
    if (scanner) {
      SND.play("connector", .6);
      S.pop(new T.Vector3(.35, 1.25, .75), "🔌", .9);
      for (let i = 0; i < 3; i++) { await S.wait(.18); SND.beep(1500 + i * 300, .05, .03); I.scanScreen.material.color.setHex(i % 2 ? 0x7fc4ff : 0xb9f5ff); }
    } else { S.pop(new T.Vector3(.35, 1.25, .75), "💡", .9); await S.wait(.5); }
    hud.done("electric");
    hud.begin("interior", "Салон");
    I.torch.visible = true;
    await arm(S, ik, "R", [1.3, .3, .3], .25);
    S.tween(.7, k => { I.armR = [1.3 + Math.sin(k * 6) * .12, .3, .3 + Math.sin(k * 4) * .35]; });
    await S.wait(.3); S.pop(new T.Vector3(-.2, 1.25, .6), "💺", .9);
    await S.wait(.4);
    hud.done("interior");
    // ключ — мотор заводится, загораются фары
    hud.begin("drive", "Заводим мотор");
    I.torch.visible = false;
    await arm(S, ik, "R", [1.1, .6, .1], .2);
    SND.engine(true);
    await S.wait(.45);
    A.setLights(1);
    const stopIdle = idle(S, A);
    buzz("medium");
    I.scan.visible = false;
    say(hk, "start");
    await Promise.all([setv(S, I, "lean", 0, .32), setv(S, I, "crouch", 0, .32), arm(S, ik, "R", null, .26), arm(S, ik, "L", null, .26)]);

    // ---- финал: дверь закрыта, мотор работает, фары горят ----
    const finalPts = [[2.45, 0, -.9], [2.45, 1.0, -.9], [2.45, 0, .9], [-2.4, 0, .9], [-2.4, 1.45, .9], [-2.4, 1.45, -.9], [1.15, 0, 2.15], [1.15, 1.95, 2.15], [.3, 0, 2.62], [.3, 1.95, 2.62]];
    S.move(S.fit({pts: finalPts, az: .62, el: .17, pad: .06}), 2.2);
    H.watch = null;
    walk(S, hk, [[-1.2, 2.9], [.3, 2.62]], 1.5).then(() => { H.watch = I; });
    await walk(S, ik, [[-.55, 1.55]], 1.5);
    await turnTo(S, ik, .2, .16);
    await arm(S, ik, "R", [.9, .2, .2], .18);
    await S.tween(.38, k => { A.doorH.rotation.y = 1.02 * (1 - k * k); });
    SND.play("door_close", .8);
    arm(S, ik, "R", null, .18);
    await walk(S, ik, [[.4, 1.95], [1.15, 2.15]], 1.7);
    I.busy = false; I.watch = H;
    hud.done("drive");
    hud.finish();
    const bad = hud.bad();
    S.say(ik, bad ? (buy ? "Есть вопросы по машине…" : "Есть нюансы…") : (buy ? "Машина в порядке 👍" : "Неплохо 👍"), 2.5);
    await S.wait(.9);
    unskip();
    await S.wait(.2);
    const shot = S.snapshot({pos: [5.9, 1.42, 4.55], look: [-.25, .82, .95]});
    const fl = host.querySelector(".mx-flash"); fl.classList.remove("on"); void fl.offsetWidth; fl.classList.add("on");
    SND.play("success", .45);
    buzz(bad ? "warning" : "success");
    await S.wait(.6 * S.speed);
    stopIdle();
    return shot;
  }

  // холостой ход: дрожь кузова и дым из трубы
  function idle(S, A) {
    const T = S.T, puffs = [];
    let acc = 0;
    const off = S.every(dt => {
      const t = S.time;
      A.body.position.y = Math.sin(t * 47) * .0025 - .002; A.body.rotation.x = Math.sin(t * 31) * .0015;
      acc += dt;
      if (acc > .18) {
        acc = 0;
        const sp = new T.Sprite(new T.SpriteMaterial({map: puffTex(T), color: S.pal === PAL.day ? 0xdedede : 0x9c94a8, transparent: true, opacity: .0, depthWrite: false}));
        sp.position.set(-2.4, .3, -.6); sp.scale.set(.2, .2, 1); A.root.add(sp); puffs.push({sp, t: 0});
      }
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i]; p.t += dt;
        const k = p.t / 1.8;
        p.sp.position.set(-2.4 - k * 1.1, .3 + k * .6, -.6 - k * .25);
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
        const el = rows.lastElementChild; requestAnimationFrame(() => el.classList.add("in"));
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

  return {supported, preload, run, close, get active() { return !!host; }, _debug: () => S};
})();
