// --------------------------------------------------
// МУЗЕЙ ЛЕГЕНД В 3D. Круглый зал-ротонда: 10 постаментов по кругу, над каждым — софит с лучом и пылью,
// бархатные ограждения и табличка. Полированный пол отражает машины и свет.
// Легенда с 3D-моделью стоит на вращающемся постаменте; без модели — под чехлом «На реставрации»;
// ненайденная — под тёмным чехлом со знаком вопроса; «скоро» — пустой постамент.
// Свайп — к соседнему экспонату, тап — осмотр (крутить, приближать, фары, история), «◎» — весь зал сверху.
// Тот же зал открывается в гостях у другого игрока. Новая легенда — торжественно сдёргиваем чехол.
// --------------------------------------------------
window.Museum3D = (() => {
  const N = 10, RE = 12.4, RP = 2.8, HP = .34, RW = 18.6, HC = 9.6;
  const TAU = Math.PI * 2, STEP = TAU / N;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const num = n => Math.round(Number(n) || 0).toLocaleString("ru-RU");
  const wrapA = a => { a %= TAU; return a < 0 ? a + TAU : a; };
  const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
  const calm = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  const buzz = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };
  const dateRu = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? `${m[3]}.${m[2]}.${m[1]}` : ""; };
  const tr = s => { try { return window.I18N && I18N.lang === "en" ? I18N.t(s) : s; } catch (e) { return s; } };
  const FONT = `-apple-system, "SF Pro Display", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
  // Размеры машин для чехлов: длина, ширина, высота, тип кузова. Ненайденные — «средний седан».
  const DIMS = {kopeika: [4.07, 1.61, 1.44, "box"], oom500: [4.72, 1.75, 1.41], supra: [4.52, 1.81, 1.27, "coupe"],
                detochkin: [4.81, 1.80, 1.62, "old"], vladivostok: [4.76, 1.76, 1.40], w140: [5.21, 1.89, 1.49],
                smotra: [4.86, 1.85, 1.47], e38: [5.12, 1.86, 1.43], _: [4.75, 1.8, 1.43]};
  const seen = new Set();             // в каком музее уже было вступление со светом (за сессию)

  // ---------------- загрузка ----------------
  let threeP = null;
  function loadThree() {
    if (window.THREE) return Promise.resolve();
    if (!threeP) threeP = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = Assets.url("vendor/three.min.js"); s.onload = res; s.onerror = () => { threeP = null; rej(new Error("3D не загрузился")); };
      document.head.appendChild(s);
    });
    return threeP;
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
  const MODEL_BASE = "/static/models/";
  const modelUrl = f => MODEL_BASE + f;

  // ---------------- звук: щелчок софита, шорох шёлка ----------------
  const SND = (() => {
    const on = () => { try { return localStorage.getItem("rp-sound") !== "0"; } catch (e) { return true; } };
    const ac = () => { try { return window.Meet3D && Meet3D.kit().SND.unlock(); } catch (e) { return null; } };
    const noise = (c, dur, f, q, vol, t0, type = "bandpass", f2) => {
      const n = Math.max(1, Math.floor(c.sampleRate * dur)), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (let k = 0; k < n; k++) d[k] = (Math.random() * 2 - 1) * Math.pow(1 - k / n, 1.6);
      const s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
      s.buffer = buf; fl.type = type; fl.frequency.setValueAtTime(f, t0); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
      fl.Q.value = q; g.gain.value = vol; s.connect(fl); fl.connect(g); g.connect(c.destination); s.start(t0);
    };
    function lamp(k = 0) {          // мощный софит: щелчок реле и низкий «бум»
      const c = ac(); if (!on() || !c) return;
      const t = c.currentTime + k;
      noise(c, .02, 2400, 3, .16, t, "highpass");
      const o = c.createOscillator(), g = c.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(92, t); o.frequency.exponentialRampToValueAtTime(48, t + .25);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.09, t + .015); g.gain.exponentialRampToValueAtTime(.0001, t + .34);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + .4);
    }
    function whoosh(v = .05) { const c = ac(); if (!on() || !c) return; noise(c, .55, 380, .8, v, c.currentTime, "bandpass", 1400); }
    function silk() {
      const c = ac(); if (!on() || !c) return;
      const t = c.currentTime;
      noise(c, .9, 900, .7, .14, t, "bandpass", 5200);
      noise(c, .5, 3000, .6, .05, t + .25, "highpass");
      try { Meet3D.kit().SND.play("success", .55); } catch (e) {}
    }
    return {lamp, whoosh, silk};
  })();

  // ---------------- текстуры с холста ----------------
  function canvasTex(T, w, h, draw) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d"); draw(x, w, h);
    const t = new T.CanvasTexture(c); t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true;
    return t;
  }
  function softDisc(T, stops) {
    return canvasTex(T, 128, 128, (x, w) => {
      const g = x.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      stops.forEach(([o, s]) => g.addColorStop(o, s)); x.fillStyle = g; x.fillRect(0, 0, w, w);
    });
  }
  function fitText(x, s, maxW, size, weight = 800) {
    let k = size;
    do { x.font = `${weight} ${k}px ${FONT}`; k -= 2; } while (x.measureText(s).width > maxW && k > 12);
  }
  // табличка у постамента: чёрное стекло в латунной рамке
  function plaqueTex(T, ex) {
    return canvasTex(T, 640, 400, (x, w, h) => {
      const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#15161b"); g.addColorStop(1, "#0b0c10");
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.strokeStyle = "#b8923e"; x.lineWidth = 10; x.strokeRect(5, 5, w - 10, h - 10);
      x.strokeStyle = "rgba(232,195,90,.35)"; x.lineWidth = 2; x.strokeRect(22, 22, w - 44, h - 44);
      x.textAlign = "center"; x.textBaseline = "alphabetic";
      const s = ex.slot, gold = "#e8c35a";
      x.fillStyle = gold; x.font = `800 30px ${FONT}`;
      x.fillText(ex.kind === "soon" ? `ЛЕГЕНДА №${s.n}` : `ЛЕГЕНДА №${s.n}${s.year ? " · " + s.year : ""}`, w / 2, 82);
      x.fillStyle = "#f4f1e8";
      if (ex.kind === "car" || ex.kind === "restore") {
        const nm = String(s.name || ""), m = /^(.*?)\s*(«.*»)\s*$/.exec(nm);
        fitText(x, m ? m[1] : nm, w - 90, 46); x.fillText(m ? m[1] : nm, w / 2, 168);
        if (m) { x.fillStyle = gold; fitText(x, m[2], w - 90, 40, 700); x.fillText(m[2], w / 2, 224); }
        x.fillStyle = "#9aa1ad"; x.font = `600 26px ${FONT}`;
        x.fillText(ex.kind === "restore" ? "На реставрации · 3D-модель скоро" : (s.placed ? `В коллекции с ${dateRu(s.placed)}` : "В коллекции"), w / 2, 300);
        x.fillStyle = "#cfd3da"; x.font = `700 28px ${FONT}`;
        if (s.value) x.fillText(`Оценка ${num(s.value)} ₽`, w / 2, 348);
      } else if (ex.kind === "unknown") {
        x.font = `900 120px ${FONT}`; x.fillStyle = "rgba(232,195,90,.9)"; x.fillText("?", w / 2, 230);
        x.fillStyle = "#9aa1ad"; x.font = `700 30px ${FONT}`; x.fillText("Легенда не найдена", w / 2, 300);
        x.font = `600 24px ${FONT}`; fitText(x, s.hint || "", w - 80, 24, 600); x.fillText(s.hint || "", w / 2, 346);
      } else {
        x.font = `900 64px ${FONT}`; x.fillStyle = "#6f7787"; x.fillText("СКОРО", w / 2, 220);
        x.fillStyle = "#7d8494"; x.font = `600 26px ${FONT}`; x.fillText("Экспонат готовится", w / 2, 290);
      }
    });
  }
  function numberTex(T, n) {
    return canvasTex(T, 512, 300, (x, w, h) => {
      x.textAlign = "center"; x.fillStyle = "rgba(232,195,90,.95)";
      x.font = `200 210px ${FONT}`; x.fillText(String(n).padStart(2, "0"), w / 2, 214);
      x.fillStyle = "rgba(232,195,90,.65)"; x.font = `700 30px ${FONT}`;
      x.fillText([...tr("ЛЕГЕНДА")].join(" "), w / 2, 272);
    });
  }
  function emblemTex(T, title, sub) {
    return canvasTex(T, 1024, 1024, (x, w) => {
      const c = w / 2;
      x.clearRect(0, 0, w, w);
      x.strokeStyle = "rgba(214,174,82,.85)"; x.lineWidth = 6;
      [470, 440, 300].forEach(r => { x.beginPath(); x.arc(c, c, r, 0, TAU); x.stroke(); });
      x.lineWidth = 3;
      for (let i = 0; i < 40; i++) {
        const a = i / 40 * TAU, r0 = i % 2 ? 314 : 306;
        x.beginPath(); x.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0); x.lineTo(c + Math.cos(a) * 426, c + Math.sin(a) * 426); x.globalAlpha = .28; x.stroke(); x.globalAlpha = 1;
      }
      // звезда в центре
      x.fillStyle = "rgba(214,174,82,.9)"; x.beginPath();
      for (let i = 0; i < 16; i++) { const a = i / 16 * TAU - Math.PI / 2, r = i % 2 ? 70 : 230; x.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r); }
      x.closePath(); x.globalAlpha = .55; x.fill(); x.globalAlpha = 1;
      x.fillStyle = "rgba(10,11,14,1)"; x.beginPath(); x.arc(c, c, 120, 0, TAU); x.fill();
      x.strokeStyle = "rgba(214,174,82,.9)"; x.lineWidth = 4; x.beginPath(); x.arc(c, c, 120, 0, TAU); x.stroke();
      x.fillStyle = "rgba(240,212,130,.95)"; x.textAlign = "center"; x.font = `800 44px ${FONT}`; x.fillText("🏛", c, c + 16);
      // надпись по кругу
      const ring = (s, r, top) => {
        x.save(); x.translate(c, c);
        const L = s.length, span = Math.min(Math.PI * .95, L * .085);
        for (let i = 0; i < L; i++) {
          const a = (top ? -Math.PI / 2 : Math.PI / 2) + (top ? 1 : -1) * (-span / 2 + span * (i + .5) / L);
          x.save(); x.rotate(a + (top ? Math.PI / 2 : -Math.PI / 2)); x.fillText(s[i], 0, top ? -r : r + 34); x.restore();
        }
        x.restore();
      };
      x.font = `800 44px ${FONT}`; x.fillStyle = "rgba(240,212,130,.92)";
      ring(title, 352, true);
      x.font = `700 34px ${FONT}`; x.fillStyle = "rgba(240,212,130,.7)";
      ring(sub, 340, false);
    });
  }

  // ---------------- шейдеры ----------------
  // общий «зал» в отражениях: тёмный пол, тёплые полосы стен, точки софитов на потолке
  const ENV = `
    vec3 envSoft(vec3 R, float w) {       // w — насколько размыт свет софитов: на стёклах мягче, у них нормали неровные
      float up = R.y;
      vec3 c = mix(vec3(.018, .019, .024), vec3(.055, .05, .046), smoothstep(-.25, .25, up));
      c += vec3(.42, .32, .2) * exp(-pow((up - .12) / .1, 2.0)) * .55;
      // кольцо софитов над экспонатом. Считаем по потолку, а не по углу: лучи, сходящиеся в зените, рвались на стекле и капоте «трещинами»
      float r = length(R.xz) / max(up, .2);
      c += vec3(1.0, .93, .8) * smoothstep(.24 + w, .10, abs(r - .78)) * smoothstep(.3, .6, up) * (1.35 - 2.2 * w);
      c += vec3(1.15, 1.05, .9) * smoothstep(.93, .998, up) * 1.6;
      float a = atan(R.z, R.x), pan = smoothstep(.72, 1.0, cos(a * 10.0 + 3.14159));      // подсвеченные пилястры — мягкими полосами
      c += vec3(1.0, .9, .74) * pan * smoothstep(-.12, .02, up) * smoothstep(.55, .3, up) * .5;
      c += vec3(.5, .42, .32) * smoothstep(.0, .3, up) * smoothstep(.75, .35, up) * .18;
      return c;
    }
    vec3 env(vec3 R) { return envSoft(R, 0.0); }`;
  const FOG = `
    vec3 fogMix(vec3 c, vec3 p) { float f = smoothstep(16.0, 44.0, length(p - uCam)) * .7; return mix(c, vec3(.012, .013, .017), f); }`;
  const MIRROR = `if (uMirror > .5) col *= .85 * exp(vPos.y * .55);`;

  const CAR_VS = `
    attribute vec4 aCI;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId; varying vec2 vUv;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal);
      vCol = aCI.rgb; vId = floor(aCI.a * 255.0 + .5); vUv = uv;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const CAR_FS = `
    uniform vec3 uCam, uBody, uKey, uKeyC; uniform sampler2D uTex;
    uniform float uHasTex, uPaintRef, uLights, uMirror, uGlass, uFade, uSpot, uIn;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol; varying float vId; varying vec2 vUv;
    ${ENV}${FOG}
    float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
    void main() {
      vec3 n = normalize(vNrm);
      bool inside = !gl_FrontFacing;
      if (inside) n = -n;
      float id = floor(vId + .5); bool vinyl = id > 127.5 && !inside; if (id > 127.5) id -= 128.0;      // наклейка: свой цвет под тем же лаком
      if (inside && uGlass < .5 && id != 40.0) id = 31.0;
      float v = floor(id / 64.0 + .001), b = id - v * 64.0;
      bool paint = v < .5 && (b < 13.5 || b == 27.0 || b == 32.0 || b == 34.0 || b == 36.0);
      bool glass = b == 20.0, chrome = b == 30.0, tire = b == 29.0;
      bool head = b == 21.0 || b == 22.0, tail = b == 25.0 || b == 35.0;
      vec3 alb = vCol;
      if (uHasTex > .5) alb *= texture2D(uTex, vUv).rgb;
      vec3 V = normalize(uCam - vPos), R = reflect(-V, n);
      float nv = clamp(dot(n, V), 0.0, 1.0), fr = pow(1.0 - nv, 5.0);
      float dif = max(dot(n, uKey), 0.0), sky = n.y * .5 + .5;
      vec3 light = vec3(.07, .07, .085) + vec3(.12, .11, .1) * sky + uKeyC * dif * uSpot;
      vec3 col;
      if (paint || vinyl) {
        float k = uPaintRef > 0.0 ? clamp(luma(alb) / uPaintRef, .35, 1.3) : 1.0;
        vec3 base = vinyl ? pow(alb, vec3(1.25)) : uBody * k;
        col = base * light;
        vec3 e = env(R);
        col = mix(col, e, .05 + .62 * fr) + e * .06;
        col += pow(max(dot(R, uKey), 0.0), 90.0) * uKeyC * 1.25 * uSpot;
        col += pow(max(dot(R, uKey), 0.0), 12.0) * uKeyC * .08 * uSpot;
      } else if (glass) {
        col = vec3(.008, .009, .012) + envSoft(R, .34) * (.16 + .74 * fr);
        col += pow(max(dot(R, uKey), 0.0), 140.0) * uKeyC * 1.6 * uSpot;
      } else if (chrome) {
        col = alb * light * .3 + env(R) * mix(vec3(.85), alb * 1.2 + .1, .35);
        col += pow(max(dot(R, uKey), 0.0), 70.0) * uKeyC * 1.1 * uSpot;
      } else if (tire) {
        col = alb * light * .75 + env(R) * .025;
      } else if (head || tail) {
        col = alb * light * .8 + env(R) * (.22 + .5 * fr);
        if (head) col = mix(col, vec3(1.9, 1.82, 1.6), uLights);
        if (tail) col = mix(col, vec3(1.7, .14, .1), uLights * .85);
      } else if (b == 31.0) {
        col = mix(vec3(.008, .008, .01), vec3(.04, .04, .045), uIn);
      } else if (b == 40.0) {
        // салон: свет софита сквозь стёкла слабее; сели внутрь — глаза привыкли
        vec3 lc = vec3(.07, .07, .085) * mix(1.5, 2.6, uIn) + vec3(.12, .11, .1) * sky * mix(.7, 1.15, uIn) + uKeyC * dif * uSpot * mix(.42, .8, uIn);
        col = alb * lc + pow(max(dot(R, uKey), 0.0), 24.0) * uKeyC * .05 * uSpot;
      } else {
        col = alb * light;
        col += pow(max(dot(R, uKey), 0.0), 30.0) * uKeyC * .12 * uSpot;
      }
      col *= 1.0 + uIn * .8;
      col = fogMix(col, vPos);
      ${MIRROR}
      float a = 1.0;
      if (uGlass > .5) a = clamp(.45 + fr * .5, 0.0, .95);
      gl_FragColor = vec4(col * uFade, a);
    }`;

  const LIT_VS = `
    attribute vec3 color;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal); vCol = color;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const LIT_FS = `
    uniform vec3 uCam, uKey, uTint; uniform float uMetal, uGloss, uMirror, uEmis;
    varying vec3 vPos; varying vec3 vNrm; varying vec3 vCol;
    ${ENV}${FOG}
    void main() {
      vec3 n = normalize(vNrm); if (!gl_FrontFacing) n = -n;
      vec3 V = normalize(uCam - vPos), R = reflect(-V, n);
      vec3 c0 = vCol * uTint;
      float dif = max(dot(n, uKey), 0.0);
      vec3 col = c0 * (.1 + .14 * (n.y * .5 + .5) + .85 * dif);
      vec3 e = env(R);
      float fr = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 4.0);
      col = mix(col, e * mix(vec3(1.0), c0 * 1.8 + .05, uMetal), clamp(uMetal * .8 + uGloss * (.05 + .5 * fr), 0.0, 1.0));
      col += pow(max(dot(R, uKey), 0.0), mix(14.0, 110.0, uGloss)) * (.25 + uMetal * .9) * vec3(1.0, .95, .85);
      col += c0 * uEmis;
      col = fogMix(col, vPos);
      ${MIRROR}
      gl_FragColor = vec4(col, 1.0);
    }`;

  // пол: тёмный полированный камень с прожилками, латунные кольца, эмблема в центре, пятна света от софитов
  const FLOOR_VS = `varying vec3 vPos; varying vec2 vUv; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vPos = wp.xyz; vUv = uv; gl_Position = projectionMatrix * viewMatrix * wp; }`;
  const FLOOR_FS = `
    uniform vec3 uCam; uniform float uReflect, uTime; uniform sampler2D uEmblem;
    uniform vec3 uEx[${N}]; uniform vec4 uLed[${N}]; uniform float uSpotI[${N}];
    varying vec3 vPos; varying vec2 vUv;
    ${FOG}
    float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
    void main() {
      vec2 p = vPos.xz; float r = length(p);
      float vein = abs(vn(p * .55) + vn(p * 1.3 + 7.0) * .5 - .75);
      vein = smoothstep(.06, 0.0, vein) * .5 + smoothstep(.2, 0.0, abs(vn(p * 2.7 + 3.0) - .5)) * .12;
      vec3 col = vec3(.024, .025, .03) + vec3(.05, .048, .046) * vein;
      // плиты: тонкие швы по кругу и лучами
      float seamR = smoothstep(.025, 0.0, abs(fract(r / 2.4) - .5) - .47);
      float seamA = smoothstep(.03, 0.0, abs(fract(atan(p.y, p.x) / ${(TAU / 40).toFixed(6)}) - .5) - .47) * step(4.0, r);
      col *= 1.0 - .35 * max(seamR, seamA);
      // латунные кольца
      float ring = smoothstep(.05, .0, abs(r - 6.55)) + smoothstep(.04, .0, abs(r - 6.75)) + smoothstep(.05, .0, abs(r - 17.6));
      col = mix(col, vec3(.55, .42, .2), clamp(ring, 0.0, 1.0) * .85);
      vec4 em = texture2D(uEmblem, p / 12.0 + .5);
      col = mix(col, vec3(.6, .47, .24) * (.7 + .3 * em.r), em.a * step(r, 6.0));
      // свет софитов и подсветка постаментов
      vec3 add = vec3(0.0);
      for (int i = 0; i < ${N}; i++) {
        float d = length(p - uEx[i].xz);
        float pool = exp(-pow(max(d - ${(RP - .2).toFixed(2)}, 0.0), 2.0) / 3.2) * smoothstep(${(RP - .05).toFixed(2)}, ${(RP + .35).toFixed(2)}, d);
        add += vec3(1.0, .86, .66) * pool * uSpotI[i] * .2;
        add += uLed[i].rgb * uLed[i].a * (exp(-pow(d - ${(RP + .02).toFixed(2)}, 2.0) / .05) * .55 + exp(-pow(d - ${RP.toFixed(2)}, 2.0) / .9) * .12);
      }
      add += vec3(1.0, .9, .72) * exp(-r * r / 22.0) * .05;
      col += add;
      col = fogMix(col, vPos);
      vec3 V = normalize(uCam - vPos);
      float fr = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);
      float a = uReflect > .5 ? mix(.74, .42, fr) - vein * .06 : 1.0;
      gl_FragColor = vec4(col, a);
    }`;

  // стена ротонды: тёмные панели, пилястры с подсветкой снизу, мягкий свет над экспонатами
  const WALL_FS = `
    uniform vec3 uCam; uniform float uMirror; uniform float uSpotI[${N}];
    varying vec3 vPos; varying vec2 vUv;
    ${FOG}
    void main() {
      float a = atan(vPos.z, vPos.x), y = vPos.y;
      float s = a / ${STEP.toFixed(6)};
      float f = fract(s), id = floor(s + .5);
      float pil = smoothstep(.06, .04, abs(f - .5));
      vec3 col = vec3(.045, .043, .046);
      col *= .85 + .15 * smoothstep(.0, .02, abs(fract(y / 3.2) - .5) - .48);
      col = mix(col, vec3(.08, .074, .07), pil);
      col += vec3(1.0, .78, .5) * pil * exp(-y * .55) * .28;
      col += vec3(.9, .72, .45) * smoothstep(.004, .0, abs(abs(f - .5) - .062)) * exp(-y * .3) * .5;
      float wash = 0.0;
      for (int i = 0; i < ${N}; i++) {
        float d = abs(fract((a - float(i) * ${STEP.toFixed(6)}) / ${TAU.toFixed(6)} + .5) - .5) * ${TAU.toFixed(6)};
        wash += uSpotI[i] * exp(-d * d / .02) * exp(-pow((y - 3.6) / 2.6, 2.0));
      }
      col += vec3(1.0, .84, .62) * wash * .085;
      col = mix(col, vec3(.5, .4, .22), smoothstep(.04, .0, abs(y - .18)) * .8 + smoothstep(.04, .0, abs(y - ${(HC - .6).toFixed(2)})) * .6);
      col = fogMix(col, vPos);
      if (uMirror > .5) col *= .5 * exp(vPos.y * .25);
      gl_FragColor = vec4(col, 1.0);
    }`;

  // луч софита: объёмный конус, ярче по оси и книзу
  const CONE_VS = `varying vec3 vPos; varying vec3 vNrm; varying float vH; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal); vH = uv.y; gl_Position = projectionMatrix * viewMatrix * wp; }`;
  const CONE_FS = `
    uniform vec3 uCam; uniform float uI, uMirror;
    varying vec3 vPos; varying vec3 vNrm; varying float vH;
    void main() {
      vec3 V = normalize(uCam - vPos);
      float core = pow(abs(dot(normalize(vNrm), V)), 1.6);
      float a = core * uI * (.06 + .07 * (1.0 - vH)) * smoothstep(1.0, .86, vH) * smoothstep(0.0, .1, vH);
      if (uMirror > .5) a *= .35;
      gl_FragColor = vec4(vec3(1.0, .9, .74) * a, 1.0);
    }`;

  // пылинки в лучах: двигаются в шейдере, светятся только внутри конуса
  const DUST_VS = `
    attribute vec4 aSeed;
    uniform float uTime, uPx; uniform float uSpotI[${N}]; uniform vec3 uFix[${N}]; uniform vec3 uTgt[${N}];
    varying float vA;
    void main() {
      int ex = int(aSeed.w + .5);
      vec3 F = vec3(0.0), Tg = vec3(0.0); float I = 0.0;
      for (int i = 0; i < ${N}; i++) { if (i == ex) { F = uFix[i]; Tg = uTgt[i]; I = uSpotI[i]; } }
      float t = uTime * (.02 + aSeed.x * .03) + aSeed.y * 10.0;
      float h = fract(aSeed.z + t * .25);
      vec3 axis = mix(Tg, F, h * .82 + .04);
      float rad = mix(3.1, .3, h * .82 + .04) * sqrt(fract(aSeed.x * 7.3 + .17));
      float an = aSeed.y * 6.2831 + t * 2.0;
      vec3 p = axis + vec3(cos(an), sin(t * 3.0 + aSeed.x * 9.0) * .15, sin(an)) * rad;
      vA = I * smoothstep(0.0, .15, h) * smoothstep(1.0, .7, h) * (.35 + .65 * fract(aSeed.z * 13.1));
      vec4 mv = viewMatrix * vec4(p, 1.0);
      gl_PointSize = uPx * (.022 + aSeed.x * .022) * 900.0 / max(1.0, -mv.z);
      gl_Position = projectionMatrix * mv;
    }`;
  const DUST_FS = `
    uniform sampler2D uTex; varying float vA;
    void main() { vec4 t = texture2D(uTex, gl_PointCoord); gl_FragColor = vec4(vec3(1.0, .93, .8) * t.a * vA * .55, 1.0); }`;

  // чехол: атлас с отливом, золотая кайма понизу
  const CLOTH_VS = `
    attribute float aHem;
    uniform float uLift, uTime;
    varying vec3 vPos; varying vec3 vNrm; varying float vHem;
    void main() {
      vec3 p = position;
      if (uLift > 0.0) {
        float k = uLift * uLift;
        p.y += k * (2.6 + aHem * 1.2) + sin(p.x * 2.0 + uTime * 9.0) * .12 * uLift;
        p.xz *= 1.0 - .55 * k;
        p.x += k * 1.4;
      }
      vec4 wp = modelMatrix * vec4(p, 1.0);
      vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal); vHem = aHem;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const CLOTH_FS = `
    uniform vec3 uCam, uKey, uColor, uSheen; uniform float uMirror, uFade, uSpot;
    varying vec3 vPos; varying vec3 vNrm; varying float vHem;
    ${FOG}
    void main() {
      vec3 n = normalize(vNrm); if (!gl_FrontFacing) n = -n;
      vec3 V = normalize(uCam - vPos);
      float dif = max(dot(n, uKey), 0.0) * .8 + .2;
      float nv = clamp(dot(n, V), 0.0, 1.0);
      vec3 col = uColor * (.1 + dif * 1.05 * uSpot);
      vec3 H = normalize(uKey + V);
      float fold = 1.0 - abs(dot(n, normalize(vec3(V.x, 0.0, V.z))));
      col += uSheen * (pow(1.0 - nv, 3.0) * .38 + pow(max(dot(n, H), 0.0), 36.0) * .42 * uSpot) + uSheen * fold * .03;
      float hem = smoothstep(.935, .945, vHem) * (1.0 - smoothstep(.965, .975, vHem));
      col = mix(col, vec3(.75, .58, .26) * (.3 + dif * 1.1 * uSpot) + pow(max(dot(n, H), 0.0), 40.0) * .6, hem);
      col = fogMix(col, vPos);
      ${MIRROR}
      gl_FragColor = vec4(col, uFade);
    }`;

  // ---------------- геометрия ----------------
  // Склеить куски в один меш с цветом каждого куска: [{geo, m: Matrix4, c: [r,g,b]}]
  function merge(T, parts) {
    let n = 0;
    parts.forEach(p => { p.g = p.geo.index ? p.geo.toNonIndexed() : p.geo; n += p.g.attributes.position.count; });
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3), v = new T.Vector3(), nm = new T.Matrix3();
    let o = 0;
    parts.forEach(p => {
      const P = p.g.attributes.position, Nn = p.g.attributes.normal;
      nm.getNormalMatrix(p.m);
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(p.m); pos.set([v.x, v.y, v.z], (o + i) * 3);
        v.fromBufferAttribute(Nn, i).applyMatrix3(nm).normalize(); nrm.set([v.x, v.y, v.z], (o + i) * 3);
        col.set(p.c, (o + i) * 3);
      }
      o += P.count;
    });
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(pos, 3)); g.setAttribute("normal", new T.BufferAttribute(nrm, 3));
    g.setAttribute("color", new T.BufferAttribute(col, 3));
    g.computeBoundingSphere();
    return g;
  }
  const M4 = (T, x, y, z, ry = 0, rx = 0, rz = 0, s = 1) => new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz, "YXZ")), new T.Vector3(s, s, s));

  // Машина под чехлом: высота «тела» в точке (u — вдоль, от −1 корма до +1 нос; w — поперёк, 0…1)
  function bodyH(u, w, H, kind) {
    const S = (a, b, x) => smooth(a, b, x);
    const coupe = kind === "coupe", old = kind === "old", box = kind === "box";
    const hood = coupe ? .78 : old ? .98 : .86, trunk = coupe ? .9 : old ? .96 : .98;
    let base = lerp(.6, hood, S(1, .72, u));
    base = lerp(base, trunk, S(-.45, -.75, u)) * (u < -.45 ? 1 : 1);
    if (u < -.88) base = lerp(base, .74, S(-.88, -1, u));
    const f0 = coupe ? .1 : box ? .38 : .34, f1 = coupe ? -.18 : box ? .14 : .12, r0 = coupe ? -.42 : box ? -.42 : -.36, r1 = coupe ? -.82 : box ? -.56 : -.62;
    const cab = S(f0, f1, u) * S(r1, r0, u);
    const top = lerp(base, H, cab * (1 - S(.78, .95, w)));
    return top * Math.pow(Math.max(0, 1 - Math.pow(w, old ? 3 : 5)), .22);
  }
  // Чехол по настоящей модели: карта высот машины сверху, сглаженная, как ляжет ткань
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
        // первые проходы — «натягиваем» ткань на выступы, потом сглаживаем, не опускаясь ниже машины
        g[z * NX + x] = n ? Math.max(base[z * NX + x], it < 2 ? mx * .985 : sum / n) : -1;
      }
    }
    const H = Math.max(...g);
    return {dims: [L, W, H, "model"], f: (u, w, side) => {
      const x = clamp((u * .5 + .5) * (NX - 1), 0, NX - 1), z = clamp((w * (side < 0 ? -1 : 1) * .5 + .5) * (NZ - 1), 0, NZ - 1);
      const x0 = Math.floor(x), z0 = Math.floor(z), x1 = Math.min(NX - 1, x0 + 1), z1 = Math.min(NZ - 1, z0 + 1), fx = x - x0, fz = z - z0;
      const v = k => Math.max(0, g[k]);
      return lerp(lerp(v(z0 * NX + x0), v(z0 * NX + x1), fx), lerp(v(z1 * NX + x0), v(z1 * NX + x1), fx), fz);
    }};
  }
  function coverGeometry(T, dims, hf) {
    const [L, W, H, kind] = dims, ns = 120, nt = 46, tEdge = 30;
    // высота «тела» под тканью в точке (x, z) в метрах
    const bh = hf ? (x, z) => hf(clamp(x / (L / 2), -1, 1), clamp(Math.abs(z) / (W / 2), 0, 1), z) + .05
                  : (x, z) => bodyH(x / (L / 2 + .06), Math.abs(z) / (W / 2 + .06), H, kind);
    const pos = [], hem = [], idx = [];
    const spe = 5;
    for (let j = 0; j <= nt; j++) {
      const t = j / tEdge;
      for (let i = 0; i <= ns; i++) {
        const s = i / ns, a = s * TAU;
        const ca = Math.cos(a), sa = Math.sin(a);
        const k = Math.pow(Math.pow(Math.abs(ca), spe) + Math.pow(Math.abs(sa), spe), -1 / spe);
        const ex = ca * k, ez = sa * k;
        let x, y, z, h = 0;
        if (t <= 1) {
          const tt = Math.sin(t * Math.PI / 2);
          x = ex * tt * (L / 2 + .06); z = ez * tt * (W / 2 + .06);
          y = bh(x, z) + .03;
          h = t * .8;
        } else {
          const q = (t - 1) / ((nt - tEdge) / tEdge);
          const yEdge = bh(ex * (L / 2 + .06) * .999, ez * (W / 2 + .06) * .999) * .55 + .2;
          const fold = Math.sin(a * 19 + Math.sin(a * 5) * 1.6) * .05 * Math.pow(q, 1.3) + Math.sin(a * 43) * .012 * q;
          const flare = 1 + .075 * Math.pow(q, 1.6) + fold;
          x = ex * (L / 2 + .06) * flare; z = ez * (W / 2 + .06) * flare;
          y = Math.max(.012, yEdge * (1 - Math.pow(q, 1.25)));
          h = .8 + q * .2;
        }
        pos.push(x, y, z); hem.push(h);
      }
    }
    for (let j = 0; j < nt; j++) for (let i = 0; i < ns; i++) {
      const a = j * (ns + 1) + i, b = a + ns + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setAttribute("aHem", new T.Float32BufferAttribute(hem, 1));
    g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
    return g;
  }

  // ---------------- сцена ----------------
  function build(T, host, data, opts) {
    const S = {T, host, data, opts, ex: [], mode: "walk", cur: 0, t: 0, last: performance.now(), q: 0, dead: false};
    const mine = !!data.mine;
    host.innerHTML = `
      <canvas class="mu-cv"></canvas><div class="mu-vign"></div>
      <div class="mu-load"><i></i><span>Открываем музей…</span></div>
      <div class="mu-top">
        <button class="mu-ico mu-home" aria-label="Назад">‹</button>
        <div class="mu-title"><small>${mine ? "ТВОЙ МУЗЕЙ" : "МУЗЕЙ ИГРОКА"}</small><b></b></div>
        <div class="mu-tr"><button class="mu-ico mu-over" aria-label="Весь зал">◎</button></div>
      </div>
      <div class="mu-chips"></div>
      <button class="mu-nav prev" aria-label="Назад">‹</button><button class="mu-nav next" aria-label="Дальше">›</button>
      <div class="mu-card"><small></small><b></b><p></p><button class="mu-go"></button></div>
      <div class="mu-strip"></div>
      <div class="mu-dock"></div>
      <div class="mu-hint">← свайп — по залу →</div>
      <div class="mu-view">
        <div class="mu-vtop"><button class="mu-back" aria-label="Закрыть">‹</button><div><small></small><b></b></div>
          <button class="mu-ico mu-lights" aria-label="Фары">💡</button></div>
        <div class="mu-vhint">Крути пальцем · щипок — ближе</div>
        <div class="mu-bottom"><div class="mu-acts off"></div>
          <div class="mu-sheet"><div class="mu-facts"></div><p class="mu-story"></p><small class="mu-credit"></small></div></div>
      </div>
      <div class="mu-banner"><small>НОВЫЙ ЭКСПОНАТ</small><b></b></div>`;
    const $ = s => host.querySelector(s);
    const cv = $(".mu-cv");
    let renderer;
    try {
      renderer = new T.WebGLRenderer({canvas: cv, antialias: true, alpha: false, powerPreference: "high-performance"});
    } catch (e) { throw new Error("WebGL недоступен"); }
    renderer.setClearColor(0x050608, 1); renderer.autoClear = false;
    S.renderer = renderer;
    const maxAniso = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
    // контекст потерян сам (не мы его закрыли) — переходим на зал карточками
    cv.addEventListener("webglcontextlost", e => { e.preventDefault(); if (S.dead) return; S.lost = true; S.dead = true; opts.onFail && opts.onFail(); }, false);

    const scene = new T.Scene(), world = new T.Group(); scene.add(world);
    const camera = new T.PerspectiveCamera(46, 1, .1, 140);
    S.scene = scene; S.world = world; S.camera = camera;
    const KEY = new T.Vector3(.15, 1, .3).normalize();
    const shared = {uCam: {value: new T.Vector3()}, uKey: {value: KEY}, uMirror: {value: 0}, uTime: {value: 0}};
    S.shared = shared;
    const kit = window.Meet3D ? Meet3D.kit() : null;
    const glow = kit ? kit.glowTex(T) : softDisc(T, [[0, "rgba(255,255,255,1)"], [.3, "rgba(255,255,255,.4)"], [1, "rgba(255,255,255,0)"]]);
    const dot = softDisc(T, [[0, "rgba(255,255,255,1)"], [.35, "rgba(255,255,255,.5)"], [1, "rgba(255,255,255,0)"]]);

    // --- пол
    const spotI = new Array(N).fill(0), exPos = [], led = [];
    for (let i = 0; i < N; i++) { exPos.push(new T.Vector3(Math.cos(i * STEP) * RE, 0, Math.sin(i * STEP) * RE)); led.push(new T.Vector4(0, 0, 0, 0)); }
    const owner = data.owner || {};
    const emblem = emblemTex(T, tr("МУЗЕЙ ЛЕГЕНД"), mine ? tr("КОЛЛЕКЦИЯ ПЕРЕКУПА") : String(owner.nick || "ИГРОК").toUpperCase().slice(0, 24));
    emblem.anisotropy = maxAniso;
    const floorU = {uCam: shared.uCam, uReflect: {value: 1}, uTime: shared.uTime, uEmblem: {value: emblem}, uEx: {value: exPos}, uLed: {value: led}, uSpotI: {value: spotI}};
    const floor = new T.Mesh(new T.CircleGeometry(RW + .2, 160), new T.ShaderMaterial({uniforms: floorU, vertexShader: FLOOR_VS, fragmentShader: FLOOR_FS, transparent: true}));
    floor.rotation.x = -Math.PI / 2; floor.renderOrder = -10; scene.add(floor);   // пол — вне world: в отражении его нет
    S.floor = floor;

    // --- стена, потолок
    const wallM = new T.ShaderMaterial({uniforms: {uCam: shared.uCam, uMirror: shared.uMirror, uSpotI: {value: spotI}}, vertexShader: FLOOR_VS, fragmentShader: WALL_FS, side: T.BackSide});
    const wall = new T.Mesh(new T.CylinderGeometry(RW, RW, HC, 160, 1, true), wallM); wall.position.y = HC / 2; world.add(wall);
    const ceil = new T.Mesh(new T.CircleGeometry(RW, 96), new T.MeshBasicMaterial({color: 0x07080a})); ceil.rotation.x = Math.PI / 2; ceil.position.y = HC; world.add(ceil);
    // кольцо-люстра и световой фонарь в центре купола
    const ringM = new T.MeshBasicMaterial({color: 0xffd9a0});
    const ring = new T.Mesh(new T.TorusGeometry(3.4, .035, 8, 140), ringM); ring.rotation.x = Math.PI / 2; ring.position.y = HC - 1.1; world.add(ring);
    const ring2 = new T.Mesh(new T.TorusGeometry(3.0, .022, 6, 120), ringM); ring2.rotation.x = Math.PI / 2; ring2.position.y = HC - .95; world.add(ring2);
    const ocu = new T.Mesh(new T.CircleGeometry(2.2, 64), new T.MeshBasicMaterial({color: 0x2a2620})); ocu.rotation.x = Math.PI / 2; ocu.position.y = HC - .01; world.add(ocu);
    const addGlow = (x, y, z, s, color, op, parent = world) => {
      const sp = new T.Sprite(new T.SpriteMaterial({map: glow, color, transparent: true, opacity: op, blending: T.AdditiveBlending, depthWrite: false}));
      sp.position.set(x, y, z); sp.scale.set(s, s, 1); parent.add(sp); return sp;
    };
    addGlow(0, HC - 1.1, 0, 8, 0xffc27a, .12); addGlow(0, HC - .2, 0, 5, 0xfff0d8, .22);
    // латунные кольца-светильники по периметру потолка
    const ringO = new T.Mesh(new T.TorusGeometry(RW - .6, .04, 6, 200), new T.MeshBasicMaterial({color: 0x8a6a34})); ringO.rotation.x = Math.PI / 2; ringO.position.y = HC - .6; world.add(ringO);

    // --- экспонаты: постамент, LED, ограждение, табличка, номер на стене, софит
    const litParts = {brass: [], dark: [], chrome: []};
    const podTopTex = canvasTex(T, 512, 512, (x, w) => {
      const c = w / 2;
      const g = x.createRadialGradient(c, c, 0, c, c, c); g.addColorStop(0, "#23252c"); g.addColorStop(.7, "#15171c"); g.addColorStop(.97, "#0c0d10"); g.addColorStop(1, "#6d5427");
      x.fillStyle = g; x.fillRect(0, 0, w, w);
      x.strokeStyle = "rgba(255,255,255,.05)"; x.lineWidth = 1.5;
      for (let r = 30; r < 246; r += 18) { x.beginPath(); x.arc(c, c, r, 0, TAU); x.stroke(); }
      x.strokeStyle = "rgba(214,174,82,.55)"; x.lineWidth = 4; x.beginPath(); x.arc(c, c, 247, 0, TAU); x.stroke();
    });
    podTopTex.anisotropy = maxAniso;
    for (let i = 0; i < N; i++) {
      const s = data.slots[i] || {n: i + 1};
      const kind = s.have ? (s.m3d ? "car" : "restore") : s.known ? "unknown" : "soon";
      const ang = i * STEP, dir = new T.Vector3(Math.cos(ang), 0, Math.sin(ang)), tan = new T.Vector3(-Math.sin(ang), 0, Math.cos(ang));
      const P = exPos[i];
      const ex = {i, slot: s, kind, ang, dir, tan, P, spot: 0, spotT: kind === "soon" ? .12 : kind === "unknown" ? .55 : 1,
                  ledC: new T.Color(kind === "car" || kind === "restore" ? (s.color_hex || "#e8c35a") : kind === "unknown" ? "#7c8aa6" : "#3a3f4a"),
                  turnA: ang + Math.PI + .7 + i * .37, present: null, uni: []};
      // светодиод: тёмным машинам — тёплый золотой, светлым — их цвет
      if (ex.ledC.getHSL({}).l < .22 || ex.ledC.getHSL({}).l > .86) ex.ledC.set(kind === "car" || kind === "restore" ? "#ffb347" : ex.ledC);
      const g = new T.Group(); g.position.copy(P); world.add(g); ex.group = g;
      // постамент: низ, верх (крутится), латунный кант, LED снизу
      const side = new T.Mesh(new T.CylinderGeometry(RP, RP + .04, HP, 96, 1, true), null);
      litParts.dark.push({geo: side.geometry, m: M4(T, P.x, HP / 2, P.z), c: [.06, .065, .075]});
      litParts.brass.push({geo: new T.TorusGeometry(RP + .005, .022, 6, 120), m: M4(T, P.x, HP - .01, P.z, 0, Math.PI / 2), c: [.78, .6, .3]});
      const turn = new T.Group(); turn.position.y = HP; g.add(turn); ex.turn = turn;
      const top = new T.Mesh(new T.CircleGeometry(RP - .01, 96), new T.MeshBasicMaterial({map: podTopTex}));
      top.rotation.x = -Math.PI / 2; top.position.y = .002; turn.add(top); ex.top = top;
      const ledM = new T.MeshBasicMaterial({color: 0x000000});
      const ledR = new T.Mesh(new T.TorusGeometry(RP + .03, .024, 6, 140), ledM); ledR.rotation.x = Math.PI / 2; ledR.position.y = .05; g.add(ledR);
      ex.ledM = ledM;
      // ограждение: латунные столбики и бархатный канат по дуге со стороны зала
      const rr = RP + .65, a0 = ang + Math.PI, posts = [], rope = {brass: [], velvet: []};
      for (let k = 0; k < 5; k++) {
        const a = a0 + (-1 + k / 2) * 1.25, x = P.x + Math.cos(a) * rr, z = P.z + Math.sin(a) * rr;
        posts.push(new T.Vector3(x, .8, z));
        rope.brass.push({geo: new T.CylinderGeometry(.028, .034, .78, 10), m: M4(T, x, .4, z), c: [.78, .6, .3]});
        rope.brass.push({geo: new T.SphereGeometry(.05, 10, 8), m: M4(T, x, .82, z), c: [.85, .66, .32]});
        rope.brass.push({geo: new T.CylinderGeometry(.15, .17, .03, 18), m: M4(T, x, .015, z), c: [.7, .54, .27]});
      }
      for (let k = 0; k < 4; k++) {
        const a = posts[k], b = posts[k + 1], m = a.clone().lerp(b, .5); m.y -= .13;
        const curve = new T.QuadraticBezierCurve3(a.clone().setY(.77), m, b.clone().setY(.77));
        rope.velvet.push({geo: new T.TubeGeometry(curve, 16, .022, 6, false), m: new T.Matrix4(), c: [.42, .05, .08]});
      }
      ex.rope = rope;
      // табличка на наклонной стойке спереди справа
      const qa = a0 + .95, qr = RP + 1.45, Q = new T.Vector3(P.x + Math.cos(qa) * qr, 0, P.z + Math.sin(qa) * qr);
      const face = Math.atan2(-(Q.z - P.z) * 1, (Q.x - P.x)) - Math.PI / 2 + .35;
      litParts.dark.push({geo: new T.BoxGeometry(.08, .82, .08), m: M4(T, Q.x, .41, Q.z, face), c: [.09, .095, .11]});
      litParts.dark.push({geo: new T.BoxGeometry(.4, .03, .3), m: M4(T, Q.x, .015, Q.z, face), c: [.09, .095, .11]});
      const pl = new T.Mesh(new T.PlaneGeometry(.82, .512), new T.MeshBasicMaterial({map: plaqueTex(T, ex)}));
      pl.material.map.anisotropy = maxAniso;
      const plG = new T.Group(); plG.position.set(Q.x, .9, Q.z); plG.rotation.set(0, face, 0, "YXZ"); world.add(plG);
      pl.rotation.x = -.62; plG.add(pl); ex.plaque = pl;
      // номер на стене за экспонатом
      const nb = new T.Mesh(new T.PlaneGeometry(3.4, 2.0), new T.MeshBasicMaterial({map: numberTex(T, s.n || i + 1), transparent: true, opacity: kind === "soon" ? .25 : .55, depthWrite: false}));
      nb.position.set(Math.cos(ang) * (RW - .08), 4.1, Math.sin(ang) * (RW - .08)); nb.lookAt(0, 4.1, 0); world.add(nb);
      // софит на потолке и луч
      const F = new T.Vector3(P.x - dir.x * 1.7, HC - .45, P.z - dir.z * 1.7), Tg = new T.Vector3(P.x + dir.x * .25, 0, P.z + dir.z * .25);
      ex.F = F; ex.Tg = Tg;
      litParts.dark.push({geo: new T.CylinderGeometry(.2, .26, .5, 16), m: new T.Matrix4().lookAt(F, Tg, new T.Vector3(0, 1, 0)).multiply(new T.Matrix4().makeRotationX(Math.PI / 2)).setPosition(F), c: [.07, .07, .08]});
      ex.lens = addGlow(F.x, F.y - .2, F.z, 1.3, 0xfff1d6, 0);
      const len = F.distanceTo(Tg);
      const coneG = new T.CylinderGeometry(.24, 3.4, len, 48, 1, true);
      const coneM = new T.ShaderMaterial({uniforms: {uCam: shared.uCam, uI: {value: 0}, uMirror: shared.uMirror}, vertexShader: CONE_VS, fragmentShader: CONE_FS,
                                          transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide});
      const cone = new T.Mesh(coneG, coneM);
      cone.position.copy(F).lerp(Tg, .5);
      cone.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), F.clone().sub(Tg).normalize());
      cone.renderOrder = 5; world.add(cone); ex.coneM = coneM;
      ex.keyDir = F.clone().sub(P.clone().setY(1)).normalize();
      S.ex.push(ex);
    }
    // склеенные «железки» зала: три материала на весь зал
    const litMat = (tint, metal, gloss) => new T.ShaderMaterial({uniforms: {uCam: shared.uCam, uKey: shared.uKey, uMirror: shared.uMirror, uTint: {value: new T.Color(tint)}, uMetal: {value: metal}, uGloss: {value: gloss}, uEmis: {value: 0}}, vertexShader: LIT_VS, fragmentShader: LIT_FS});
    const brassM = litMat("#ffffff", .85, .8), velvetM = litMat("#ffffff", .0, .15);
    world.add(new T.Mesh(merge(T, litParts.brass), brassM));
    S.ex.forEach(ex => {
      const g = new T.Group(); g.add(new T.Mesh(merge(T, ex.rope.brass), brassM), new T.Mesh(merge(T, ex.rope.velvet), velvetM));
      world.add(g); ex.ropeG = g; ex.rope = null;
    });
    world.add(new T.Mesh(merge(T, litParts.dark.filter(p => !p.velvet)), litMat("#ffffff", .0, .55)));

    // --- пылинки
    const NP = 46 * N, seeds = new Float32Array(NP * 4);
    for (let k = 0; k < NP; k++) { seeds[k * 4] = Math.random(); seeds[k * 4 + 1] = Math.random(); seeds[k * 4 + 2] = Math.random(); seeds[k * 4 + 3] = k % N; }
    const dg = new T.BufferGeometry();
    dg.setAttribute("position", new T.BufferAttribute(new Float32Array(NP * 3), 3));
    dg.setAttribute("aSeed", new T.BufferAttribute(seeds, 4));
    const dustM = new T.ShaderMaterial({uniforms: {uTime: shared.uTime, uPx: {value: 1}, uSpotI: {value: spotI}, uFix: {value: S.ex.map(e => e.F)}, uTgt: {value: S.ex.map(e => e.Tg)}, uTex: {value: dot}},
                                        vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false, blending: T.AdditiveBlending});
    const dust = new T.Points(dg, dustM); dust.frustumCulled = false; dust.renderOrder = 6; world.add(dust);
    S.dust = dust; S.spotI = spotI; S.led = led;

    // --- экспонаты: машины и чехлы
    S.ex.forEach(ex => {
      if (ex.kind === "car" || ex.kind === "restore" || ex.kind === "unknown") makeCover(S, ex);
      if (ex.i === opts.unveil && ex.kind === "car") ex.keepCover = true;
    });

    // ---------------- размер, камера ----------------
    let W = 0, H = 0, PR = 1;
    const QUAL = [{pr: 2, refl: 1, dust: 1}, {pr: 1.5, refl: 1, dust: 1}, {pr: 1.25, refl: 1, dust: .5}, {pr: 1, refl: 0, dust: .5}];
    try { if ((navigator.deviceMemory || 8) < 4) S.q = 1; } catch (e) {}
    function applyQ() {
      const q = QUAL[S.q];
      PR = Math.min(q.pr, window.devicePixelRatio || 1);
      renderer.setPixelRatio(PR); if (W) renderer.setSize(W, H, false);
      floorU.uReflect.value = q.refl; dustM.uniforms.uPx.value = PR;
      dg.setDrawRange(0, Math.floor(NP * q.dust));
    }
    function resize() {
      const r = host.getBoundingClientRect();
      if (!r.width || !r.height) return;
      W = r.width; H = r.height; applyQ(); S.bandC = null;
      camera.aspect = W / H;
      if (S.mode !== "view" && !S.built) camera.fov = W / H < .8 ? 50 : 46;
      camera.updateProjectionMatrix();
      if (S.built && !S.dead) draw(S);
    }
    S.resize = resize;
    const ro = new ResizeObserver(resize); ro.observe(host); S.ro = ro;
    applyQ(); resize();

    // кадр экспоната: камера на линии «центр зала → экспонат», машина в свободной полосе между шапкой и карточкой
    const vfov = () => camera.fov * Math.PI / 180, hfov = () => 2 * Math.atan(Math.tan(vfov() / 2) * (W / H || .6));
    // машина должна влезть в полосу между подписями, а не во весь экран
    const vfovBand = () => { const b = S.bandC || {top: 60, bottom: 150}; return 2 * Math.atan(Math.tan(vfov() / 2) * clamp((H - b.top - b.bottom) / (H || 1), .3, 1)); };
    function walkPose(a, pull = 0) {
      // на узком экране камера отходит дальше, хоть за центр зала: машина целиком, постамент может уйти за края
      const fit = 2.6 / Math.sin(Math.min(vfovBand(), hfov()) / 2 * .94);
      const D = clamp(fit, 6.5, RE + 3.5) + pull;
      const dir = new T.Vector3(Math.cos(a), 0, Math.sin(a));
      const look = dir.clone().multiplyScalar(RE).setY(1.0);
      const pos = dir.clone().multiplyScalar(RE - D).setY(1.75 + pull * .28);
      return {pos, look};
    }
    function overPose() {
      const d = 21 / Math.sin(Math.min(vfov(), hfov()) / 2);
      return {pos: new T.Vector3(0, d * .82, d * .42), look: new T.Vector3(0, 0, 1.2)};
    }
    S.cam = {pos: new T.Vector3(), look: new T.Vector3(), a: 0};
    // HUD сверху и снизу отнимают место — сдвигаем центр кадра
    function band() {
      const r = host.getBoundingClientRect(), ch = hud.chips.getBoundingClientRect(), cd = hud.card.getBoundingClientRect();
      const top = ch.bottom > r.top ? ch.bottom - r.top + 6 : 60, bottom = cd.top > r.top ? r.bottom - cd.top + 6 : 150;
      return {top: clamp(top, 40, H * .4), bottom: clamp(bottom, 60, H * .45)};
    }
    S.band = band;
    function frameOffset() {
      if (S.mode === "view" || S.mode === "over" || !W) { camera.clearViewOffset(); return; }
      const b = S.bandC || (S.bandC = band());
      camera.setViewOffset(W, H, 0, (b.bottom - b.top) / 2, W, H);
    }

    // ---------------- режимы ----------------
    const start = data.slots.findIndex(s => s.have);
    S.cur = clamp(opts.startSlot != null ? opts.startSlot : (start >= 0 ? start : 0), 0, N - 1);
    S.cam.a = S.cur * STEP;
    const introKey = (mine ? "me" : "p" + (owner.pid || 0));
    const doIntro = opts.unveil == null && !seen.has(introKey) && !calm();
    seen.add(introKey);
    if (doIntro) {
      S.mode = "intro"; S.introT = 0;
      const o = overPose(); S.cam.pos.copy(o.pos); S.cam.look.copy(o.look);
    } else {
      S.ex.forEach(e => { e.spot = e.spotT; });
      const w = walkPose(S.cam.a); S.cam.pos.copy(w.pos); S.cam.look.copy(w.look);
      present(S.ex[S.cur], true);
    }
    S.walkPose = walkPose; S.overPose = overPose;

    // ---------------- HUD ----------------
    const hud = {title: $(".mu-title b"), chips: $(".mu-chips"), card: $(".mu-card"), strip: $(".mu-strip"), view: $(".mu-view"), banner: $(".mu-banner"), dock: $(".mu-dock"),
                 acts: $(".mu-acts"), sheet: $(".mu-sheet"), vhint: $(".mu-vhint")};
    S.hud = hud;
    hud.title.textContent = mine ? "Музей легенд" : `Музей · ${owner.nick || "игрока"}`;
    renderChips(S); renderDock(S);
    hud.strip.innerHTML = S.ex.map(e => `<button class="mu-dot ${e.kind}" data-i="${e.i}" aria-label="Легенда ${e.slot.n}"><span>${e.slot.n}</span></button>`).join("");
    hud.strip.addEventListener("click", ev => { const b = ev.target.closest(".mu-dot"); if (b) { goTo(S, +b.dataset.i); buzz(); } });
    $(".mu-nav.prev").onclick = () => { goTo(S, S.cur - 1); buzz(); };
    $(".mu-nav.next").onclick = () => { goTo(S, S.cur + 1); buzz(); };
    $(".mu-over").onclick = () => { if (S.mode === "over") goTo(S, S.cur, true); else overview(S); buzz(); };
    $(".mu-home").onclick = () => { buzz(); opts.onBack && opts.onBack(); };
    hud.dock.addEventListener("click", ev => { const b = ev.target.closest("button[data-k]"); if (b) { buzz(); opts.onDock && opts.onDock(b.dataset.k, b); } });
    $(".mu-go").onclick = () => act(S, S.ex[S.cur]);
    $(".mu-back").onclick = () => closeView(S);
    $(".mu-lights").onclick = () => { S.lightsOn = !S.lightsOn; $(".mu-lights").classList.toggle("on", S.lightsOn); buzz("medium"); };
    hud.acts.addEventListener("click", ev => { const b = ev.target.closest("button[data-a]"); if (b) partAct(S, b.dataset.a); });
    hud.sheet.addEventListener("click", ev => { if (ev.target.closest("a")) return; hud.sheet.classList.toggle("min"); });
    hud.banner.onclick = () => { hud.banner.classList.remove("on"); S.host.classList.remove("mu-has-banner"); openView(S, S.ex[S.cur]); };
    updateCard(S);
    input(S);

    // ---------------- цикл ----------------
    let raf = 0, slow = 0, fast = 0;
    function frame(now) {
      raf = 0;
      if (S.dead || S.paused || S.manual) return;
      const dt = Math.min(.05, (now - S.last) / 1000); S.last = now;
      step(S, dt);
      draw(S);
      // качество: медленно — проще, быстро — обратно
      if (dt > .028) { slow += dt; fast = 0; } else { fast += dt; slow = Math.max(0, slow - dt * .5); }
      if (slow > 1.6 && S.q < QUAL.length - 1) { S.q++; slow = 0; applyQ(); }
      if (fast > 12 && S.q > 0 && !S.qFloor) { S.q--; fast = 0; applyQ(); S.qFloor = true; }
      raf = requestAnimationFrame(frame);
    }
    S.loop = () => { if (!raf && !S.dead && !S.paused && !S.manual) { S.last = performance.now(); raf = requestAnimationFrame(frame); } };
    S.stopLoop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
    S.frameOffset = frameOffset;
    S.W = () => W; S.H = () => H;
    S.built = true;
    // загрузка моделей: текущий экспонат и соседи — сразу, остальные — потом
    loadModels(S);
    setTimeout(() => host.querySelector(".mu-load")?.classList.add("off"), 120);
    if (opts.unveil != null) S.later = [{at: .65, fn: () => unveil(S, opts.unveil)}];
    return S;
  }

  // ---------------- чехлы ----------------
  let COVER_G = {};
  function makeCover(S, ex) {
    const T = S.T, key = ex.kind === "unknown" ? "_" : (ex.slot.key || "_");
    const dims = DIMS[key] || DIMS._;
    const g = COVER_G[key] || (COVER_G[key] = coverGeometry(T, dims));
    const style = ex.kind === "unknown" ? {c: "#121318", s: "#4a5468"} : {c: "#3a0a13", s: "#e0909a"};
    const uni = {uCam: S.shared.uCam, uKey: {value: ex.keyDir}, uMirror: S.shared.uMirror, uTime: S.shared.uTime, uLift: {value: 0}, uFade: {value: 1},
                 uSpot: {value: 1}, uColor: {value: new T.Color(style.c)}, uSheen: {value: new T.Color(style.s)}};
    const m = new T.Mesh(g, new T.ShaderMaterial({uniforms: uni, vertexShader: CLOTH_VS, fragmentShader: CLOTH_FS, side: T.DoubleSide, transparent: true}));
    m.frustumCulled = false;
    ex.turn.add(m); ex.cover = m; ex.coverU = uni;
    ex.turn.rotation.y = ex.turnA;
    if (ex.kind === "unknown") {
      const q = new T.Sprite(new T.SpriteMaterial({map: qTex(T), transparent: true, opacity: .85, depthWrite: false}));
      q.scale.set(.8, .8, 1); q.position.copy(ex.P).setY(HP + 2.0); S.world.add(q); ex.q = q;
    }
  }
  let Q_TEX = null;
  const qTex = T => Q_TEX || (Q_TEX = canvasTex(T, 128, 128, (x, w) => {
    const g = x.createRadialGradient(64, 64, 10, 64, 64, 64); g.addColorStop(0, "rgba(232,195,90,.35)"); g.addColorStop(1, "rgba(232,195,90,0)");
    x.fillStyle = g; x.fillRect(0, 0, w, w); x.fillStyle = "#f0d48a"; x.textAlign = "center"; x.font = `900 92px ${FONT}`; x.fillText("?", 64, 96);
  }));

  // ---------------- машины ----------------
  function carMaterial(S, ex, d, glass) {
    const T = S.T, c = new T.Color(ex.slot.color_hex || "#8a8f99");
    const lin = v => Math.pow(v, 1.25);
    let tex = null;
    if (d.meta && d.meta.tex && d.uv) {
      tex = new T.TextureLoader().load(Assets.url("models/legends/" + d.meta.tex));
      tex.flipY = false; tex.anisotropy = S.renderer.capabilities.getMaxAnisotropy ? S.renderer.capabilities.getMaxAnisotropy() : 1;
    }
    const uni = {uCam: S.shared.uCam, uKey: {value: ex.keyDir}, uKeyC: {value: new T.Vector3(1.05, .98, .88)}, uMirror: S.shared.uMirror,
                 uBody: {value: new T.Vector3(lin(c.r), lin(c.g), lin(c.b))}, uTex: {value: tex}, uHasTex: {value: tex ? 1 : 0},
                 uPaintRef: {value: (d.meta && d.meta.paintRef) || 0}, uLights: {value: 0}, uGlass: {value: glass ? 1 : 0}, uFade: {value: 1}, uSpot: {value: 1}, uIn: {value: 0}};
    ex.uni.push(uni);
    return new T.ShaderMaterial({uniforms: uni, vertexShader: CAR_VS, fragmentShader: CAR_FS, side: T.DoubleSide, transparent: glass, depthWrite: !glass});
  }
  function carMesh(S, ex, d) {
    const T = S.T, root = new T.Group();
    const isGlass = id => id % 64 === 20 && id < 64;
    const list = d.tg && Array.isArray(d.meta && d.meta.hinges) ? d.meta.hinges : null, tg = list ? d.tg : null;
    const mb = carMaterial(S, ex, d, false), mg = carMaterial(S, ex, d, true);
    // кусок модели: стекло или нет, кузов (0) или деталь k
    const piece = (k, glass) => {
      let n = 0;
      const g = CarModel.geometryOf(T, d, (id, t) => { const ok = isGlass(id) === glass && (!tg || tg[t] === k); if (ok) n++; return ok; });
      if (!n) { g.dispose(); return null; }
      const m = new T.Mesh(g, glass ? mg : mb); if (glass) m.renderOrder = 3; m.userData.k = k;
      return m;
    };
    const body = piece(0, false), glass = piece(0, true);
    root.add(body); if (glass) root.add(glass);
    // капот, двери, багажник: петля — точка o и ось a, угол открытия ang
    root.userData.parts = [];
    if (list) list.forEach((p, i) => {
      if (p.empty) return;
      const a = piece(i + 1, false), b = piece(i + 1, true);
      if (!a && !b) return;
      const piv = new T.Group(); piv.position.fromArray(p.o); root.add(piv);
      const inner = new T.Group(); inner.position.set(-p.o[0], -p.o[1], -p.o[2]); piv.add(inner);
      if (a) inner.add(a); if (b) inner.add(b);
      // габариты детали (закрытой) — для камеры, чтобы не залезть в открытую дверь
      const box = new T.Box3(), v = new T.Vector3(), P = d.pos, I = d.idx;
      for (let t = 0; t < tg.length; t++) if (tg[t] === i + 1) for (let c = 0; c < 3; c++) { const q = I[t * 3 + c] * 3; box.expandByPoint(v.set(P[q], P[q + 1], P[q + 2])); }
      root.userData.parts.push({k: p.k, piv, inner, axis: new T.Vector3().fromArray(p.a).normalize(), ang: p.ang, box, t: 0, want: 0, anim: null});
    });
    root.userData.meta = d.meta || {};
    // номер легенды: на кузове или на крышке багажника (поднимается вместе с ней)
    const plateTxt = ex.slot && ex.slot.plate;
    if (plateTxt) CarModel.platesOf(d).forEach(sp => {
      const pm = plateMesh(S, ex, plateTxt, sp);
      if (!pm) return;
      const part = sp[4] && root.userData.parts.find(p => p.k === sp[4]);
      (part ? part.inner : root).add(pm);
    });
    // фары: ореолы (включаются кнопкой в осмотре)
    const m = d.meta || {}, dims = m.dims || [4.72, 1.42, 1.75];
    const heads = m.heads || [[dims[0] / 2 - .08, .6, -.56], [dims[0] / 2 - .08, .6, .56]];
    const tails = m.tails || [[-dims[0] / 2 + .08, .78, -.6], [-dims[0] / 2 + .08, .78, .6]];
    root.userData.glows = [];
    const add = (p, color, s) => {
      const sp = new T.Sprite(new T.SpriteMaterial({map: Meet3D.kit().glowTex(T), color, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false}));
      sp.position.set(p[0] + (p[0] > 0 ? .12 : -.12), p[1], p[2]); sp.scale.set(s, s, 1); root.add(sp); root.userData.glows.push(sp);
    };
    heads.forEach(p => add(p, 0xfff1d0, 1.0)); tails.forEach(p => add(p, 0xff2a18, .55));
    return root;
  }
  // номерной знак с тем же светом, туманом и затуханием, что у машины (шейдер машины с текстурой номера)
  function plateMesh(S, ex, txt, sp) {
    const T = S.T, cv = CarModel.plateCanvas(txt);
    if (!cv) return null;
    S.plateTex = S.plateTex || {};
    let tex = S.plateTex[txt];
    if (!tex) { tex = S.plateTex[txt] = new T.CanvasTexture(cv); tex.anisotropy = 4; }
    const g = new T.PlaneGeometry(CarModel.PLATE[0], CarModel.PLATE[1]);
    const ci = new Uint8Array(16);
    for (let i = 0; i < 4; i++) ci.set([255, 255, 255, 100], i * 4);
    g.setAttribute("aCI", new T.BufferAttribute(ci, 4, true));
    const mat = carMaterial(S, ex, {meta: {}}, false);
    mat.uniforms.uTex.value = tex; mat.uniforms.uHasTex.value = 1;
    const m = new T.Mesh(g, mat);
    m.position.set(sp[0], sp[1], sp[2]); m.rotation.y = sp[3] > 0 ? Math.PI / 2 : -Math.PI / 2;
    return m;
  }
  function placeCar(S, ex, d, hd) {
    const root = carMesh(S, ex, d);
    if (ex.car) { ex.turn.remove(ex.car); ex.car.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
    const used = new Set(); root.traverse(o => { if (o.material && o.material.uniforms) used.add(o.material.uniforms); });
    ex.uni = ex.uni.filter(u => used.has(u));
    ex.car = root; ex.hd = hd; ex.hdUrl = hd ? ex.wantUrl : null; ex.turn.add(root);
    if (S.mode === "view" && S.ex[S.cur] === ex) renderActs(S);
    if (ex.cover && ex.keepCover && ex.fitted !== "hd") {
      const hf = heightField(d), old = ex.cover.geometry;
      ex.cover.geometry = coverGeometry(S.T, [hf.dims[0] + .05, hf.dims[1] + .06, hf.dims[2], "model"], hf.f);
      if (old && !Object.values(COVER_G).includes(old)) old.dispose();
      ex.fitted = hd ? "hd" : "ld";
    }
    if (ex.cover && !ex.unveiling && !ex.keepCover) ex.coverOut = 1;
    // кадрирование в осмотре — по габаритам модели
    const b = new S.T.Box3().setFromObject(root.children[0]);
    ex.size = b.getSize(new S.T.Vector3());
  }
  async function loadModel(S, ex, hd) {
    const spec = ex.slot.m3d; if (!spec) return;
    if (!spec.ld) hd = true;                   // одна модель на все случаи (E34 уже в кэше у меню)
    if (hd && S.opts.noHd && spec.ld) return;
    const url = modelUrl(hd ? spec.hd : (spec.ld || spec.hd));
    if (hd ? ex.hd : (ex.car || ex.loadingLd)) return;
    if (hd) { if (ex.loadingHd) return; ex.loadingHd = true; } else ex.loadingLd = true;
    try {
      const d = await CarModel.fetchModel(url);
      if (S.dead) return;
      if (!hd && ex.hd) return;
      if (hd && !nearCur(S, ex.i)) { CarModel.forget(url); return; }   // пока качали, ушли далеко — полная модель не нужна
      ex.wantUrl = url;
      placeCar(S, ex, d, hd);
    } catch (e) { console.warn("museum model", e); }
    finally { if (hd) ex.loadingHd = false; else ex.loadingLd = false; }
  }
  const nearCur = (S, i) => { const d = Math.abs(i - S.cur) % N; return Math.min(d, N - d) <= 1; };
  // далёкие экспонаты — обратно в лёгкую модель: телефону не держать в памяти все полные
  async function dropHd(S, ex) {
    const spec = ex.slot.m3d; if (!ex.hd || !spec || !spec.ld || ex.dropping) return;
    ex.dropping = true;
    try {
      const url = ex.hdUrl, d = await CarModel.fetchModel(modelUrl(spec.ld));
      if (S.dead || nearCur(S, ex.i) || !ex.hd) return;
      placeCar(S, ex, d, false);
      if (url) CarModel.forget(url);
    } catch (e) { console.warn("museum model", e); } finally { ex.dropping = false; }
  }
  function loadModels(S) {
    const near = [S.cur, (S.cur + 1) % N, (S.cur + N - 1) % N];
    near.forEach(i => { const ex = S.ex[i]; if (ex.kind === "car") loadModel(S, ex, false); });
    if (S.ex[S.cur].kind === "car") loadModel(S, S.ex[S.cur], true);
    S.ex.forEach((ex, i) => { if (ex.kind === "car" && !near.includes(i)) setTimeout(() => loadModel(S, ex, false), 900 + i * 150); });
  }

  // ---------------- кадр ----------------
  function present(ex, instant) {
    if (!ex) return;
    // поставить машину к зрителю «три четверти спереди»: нос смотрит в зал, повёрнут на 38°
    // (поворот группы на φ направляет её ось +X в мировой угол −φ)
    const want = -(ex.ang + Math.PI - .66);
    const now = ex.turnA, d = angDiff(now, want);
    const target = now + (d < -.4 ? d + TAU : d);
    if (instant) { ex.turnA = target; ex.present = null; return; }
    ex.present = {from: now, to: target, t: 0, dur: clamp(Math.abs(target - now) / 1.4, .9, 2.2)};
  }
  function step(S, dt) {
    const T = S.T;
    S.t += dt; S.shared.uTime.value = S.t;
    if (S.later && S.later.length) {
      const due = S.later.filter(l => l.at <= S.t); S.later = S.later.filter(l => l.at > S.t);
      due.forEach(l => { try { l.fn(); } catch (e) { console.warn(e); } });
    }
    const cam = S.cam;
    // вступление: зал тёмный, софиты включаются по кругу, камера спускается к первому экспонату
    if (S.mode === "intro") {
      S.introT += dt;
      S.ex.forEach((e, i) => {
        const k = .45 + i * .17;
        if (S.introT >= k && !e.lit) { e.lit = true; SND.lamp(); }
        e.spot = e.lit ? Math.min(e.spotT, e.spot + dt * 4) : 0;
      });
      if (S.introT > 2.35) {
        if (!S.fly) { const w = S.walkPose(S.cur * STEP); S.fly = {from: cam.pos.clone(), fromL: cam.look.clone(), to: w.pos, toL: w.look, t: 0, dur: 1.7}; present(S.ex[S.cur]); }
      }
      if (S.fly) {
        S.fly.t += dt; const k = ease(clamp(S.fly.t / S.fly.dur, 0, 1));
        cam.pos.lerpVectors(S.fly.from, S.fly.to, k); cam.look.lerpVectors(S.fly.fromL, S.fly.toL, k);
        if (k >= 1) { S.fly = null; S.mode = "walk"; S.cam.a = S.cur * STEP; S.ex.forEach(e => { e.spot = e.spotT; }); updateCard(S); }
      }
    } else {
      S.ex.forEach(e => { e.spot = lerp(e.spot, e.spotT * (S.mode === "view" && e.i !== S.cur ? .35 : 1), 1 - Math.exp(-dt * 3)); });
    }
    if (S.mode === "walk" || S.mode === "move") {
      if (S.drag) {
        // палец ведёт камеру по кругу; чуть отходим назад, чтобы видеть зал
      } else if (S.mode === "move" && S.move) {
        S.move.t += dt; const k = ease(clamp(S.move.t / S.move.dur, 0, 1));
        cam.a = lerp(S.move.from, S.move.to, k);
        S.pull = Math.sin(k * Math.PI) * S.move.pull;
        if (k >= 1) { S.mode = "walk"; S.move = null; S.pull = 0; cam.a = S.cur * STEP; }
      } else if (S.snap) {
        // отпустили палец: доезжаем до ближайшего экспоната
        const to = S.cur * STEP, d = angDiff(cam.a, to);
        cam.a += d * (1 - Math.exp(-dt * 7)); S.pull = (S.pull || 0) * Math.exp(-dt * 6);
        if (Math.abs(d) < .0015) { cam.a = to; S.snap = false; S.pull = 0; }
      }
      const w = S.walkPose(cam.a, S.pull || 0);
      // лёгкое «дыхание» камеры
      w.pos.y += Math.sin(S.t * .6) * .03; w.pos.x += Math.sin(S.t * .37) * .04;
      cam.pos.copy(w.pos); cam.look.copy(w.look);
    }
    if (S.mode === "over" && S.fly) {
      S.fly.t += dt; const k = ease(clamp(S.fly.t / S.fly.dur, 0, 1));
      cam.pos.lerpVectors(S.fly.from, S.fly.to, k); cam.look.lerpVectors(S.fly.fromL, S.fly.toL, k);
      if (k >= 1) S.fly = null;
    }
    if (S.mode === "back" && S.fly) {
      S.fly.t += dt; const k = ease(clamp(S.fly.t / S.fly.dur, 0, 1));
      cam.pos.lerpVectors(S.fly.from, S.fly.to, k); cam.look.lerpVectors(S.fly.fromL, S.fly.toL, k);
      if (k >= 1) { S.fly = null; S.mode = "walk"; cam.a = S.cur * STEP; updateCard(S); }
    }
    if (S.mode === "view") stepView(S, dt);
    const inCar = S.mode === "view" && S.view && S.view.cabin && S.view.cabin.phase !== "out";
    const fovW = inCar ? (S.W() / S.H() < .8 ? 76 : 64) : S.mode === "view" ? (S.W() / S.H() < .8 ? 58 : 50) : (S.W() / S.H() < .8 ? 50 : 46);
    const nearW = S.mode === "view" ? .03 : .1;
    if (Math.abs(S.camera.fov - fovW) > .01 || S.camera.near !== nearW) { S.camera.fov = lerp(S.camera.fov, fovW, 1 - Math.exp(-dt * 5)); S.camera.near = nearW; S.camera.updateProjectionMatrix(); }
    // постаменты крутятся; текущий в осмотре — стоит
    S.ex.forEach(e => {
      if (e.present) {
        e.present.t += dt; const k = clamp(e.present.t / e.present.dur, 0, 1);
        e.turnA = lerp(e.present.from, e.present.to, ease(k));
        if (k >= 1) e.present = null;
      } else if (!(S.mode === "view" && e.i === S.cur) && !(e.unveiling)) {
        e.turnA += dt * (e.i === S.cur ? .05 : .1);
      }
      e.turn.rotation.y = e.turnA;
      const I = e.spot;
      S.spotI[e.i] = I;
      e.coneM.uniforms.uI.value = I;
      e.lens.material.opacity = I * .9;
      const lc = e.ledC, pulse = e.kind === "soon" ? .25 : .85 + .15 * Math.sin(S.t * 1.7 + e.i);
      const li = clamp(I * 1.15, 0, 1) * pulse * (e.flash ? 1 + e.flash * 2.5 : 1);
      e.ledM.color.setRGB(lc.r * li, lc.g * li, lc.b * li);
      S.led[e.i].set(lc.r, lc.g, lc.b, li * (e.kind === "soon" ? .4 : 1));
      const inView = S.mode === "view" && e.i === S.cur;
      e.ropeG.visible = !inView;
      const cab = S.mode === "view" && e.i === S.cur && S.view && S.view.cabin ? 1 : 0;
      e.uni.forEach(u => {
        u.uSpot.value = (.35 + .65 * I) * (inView ? 1.25 : 1); u.uLights.value = lerp(u.uLights.value, S.lightsOn && S.mode === "view" && e.i === S.cur ? 1 : 0, 1 - Math.exp(-dt * 8));
        if (u.uIn) u.uIn.value = lerp(u.uIn.value, cab, 1 - Math.exp(-dt * 2.5));
      });
      stepParts(S, e, dt);
      if (e.coverU) e.coverU.uSpot.value = .3 + .7 * I;
      if (e.car && e.car.userData.glows) e.car.userData.glows.forEach((g, k) => { g.material.opacity = (e.uni[0] ? e.uni[0].uLights.value : 0) * (k < 2 ? .9 : .7); });
      if (e.q) { e.q.position.y = HP + 2.0 + Math.sin(S.t * 1.3 + e.i) * .08; e.q.material.opacity = .25 + .6 * I; }
      if (e.flash) e.flash = Math.max(0, e.flash - dt * .8);
      if (e.coverOut && e.cover) {
        e.coverOut = Math.max(0, e.coverOut - dt * 2.2); e.coverU.uFade.value = e.coverOut;
        if (!e.coverOut) { e.turn.remove(e.cover); e.cover = null; }
      }
      if (e.unveiling) stepUnveil(S, e, dt);
    });
    if (S.confetti) stepConfetti(S, dt);
  }

  function draw(S) {
    const {renderer, scene, camera, world, floor, shared} = S;
    const W = S.W(), H = S.H();
    if (!W) { S.resize(); if (!S.W()) return; }
    camera.position.copy(S.cam.pos); camera.lookAt(S.cam.look);
    S.frameOffset();
    camera.updateMatrixWorld();
    shared.uCam.value.copy(camera.position);
    renderer.setRenderTarget(null); renderer.clear(true, true, true);
    if (S.floor.material.uniforms.uReflect.value > .5) {
      world.scale.y = -1; floor.visible = false; shared.uMirror.value = 1;
      renderer.render(scene, camera);
      world.scale.y = 1; floor.visible = true; shared.uMirror.value = 0;
      renderer.clearDepth();
    }
    renderer.render(scene, camera);
  }

  // ---------------- навигация ----------------
  function goTo(S, i, fromOver) {
    if (S.mode === "intro") { skipIntro(S); }
    if (S.mode === "view") return;
    const to = ((i % N) + N) % N;
    const T = S.T;
    if (S.mode === "over" || fromOver) {
      S.cur = to; const w = S.walkPose(to * STEP);
      S.fly = {from: S.cam.pos.clone(), fromL: S.cam.look.clone(), to: w.pos, toL: w.look, t: 0, dur: 1.5};
      S.mode = "back"; present(S.ex[to]); SND.whoosh(.04); updateCard(S); loadNear(S); S.host.classList.remove("mu-is-over");
      return;
    }
    if (to === S.cur && S.mode === "walk") { present(S.ex[to]); return; }
    // по кругу — коротким путём
    let d = to - S.cur; if (d > N / 2) d -= N; if (d < -N / 2) d += N;
    const from = S.cam.a;
    S.cur = to;
    S.move = {from, to: from + angDiff(from, to * STEP), t: 0, dur: .95 + Math.abs(d) * .22, pull: Math.min(3.4, 1.6 + Math.abs(d) * .6)};
    S.mode = "move"; S.snap = false;
    present(S.ex[to]); SND.whoosh();
    updateCard(S); loadNear(S);
  }
  function loadNear(S) {
    [S.cur, (S.cur + 1) % N, (S.cur + N - 1) % N].forEach(i => { if (S.ex[i].kind === "car") loadModel(S, S.ex[i], false); });
    if (S.ex[S.cur].kind === "car") loadModel(S, S.ex[S.cur], true);
    S.ex.forEach(e => { if (e.hd && !nearCur(S, e.i)) dropHd(S, e); });
  }
  function overview(S) {
    if (S.mode === "view" || S.mode === "intro") return;
    const o = S.overPose();
    S.fly = {from: S.cam.pos.clone(), fromL: S.cam.look.clone(), to: o.pos, toL: o.look, t: 0, dur: 1.4};
    S.mode = "over"; SND.whoosh(.04); S.host.classList.add("mu-is-over"); updateCard(S);
  }
  // тап во время вступления — сразу к первому экспонату, свет включён
  function skipIntro(S) {
    if (S.mode !== "intro") return;
    S.ex.forEach(e => { e.lit = true; e.spot = e.spotT; });
    const w = S.walkPose(S.cur * STEP);
    S.cam.pos.copy(w.pos); S.cam.look.copy(w.look); S.cam.a = S.cur * STEP;
    S.fly = null; S.mode = "walk"; present(S.ex[S.cur], true); updateCard(S);
  }

  // кнопка на карточке: осмотр / где искать
  function act(S, ex) {
    if (ex.kind === "car" || ex.kind === "restore") { openView(S, ex); return; }
    if (ex.kind === "unknown") { S.opts.onHint && S.opts.onHint(ex.slot); return; }
    S.opts.onSoon && S.opts.onSoon(ex.slot);
  }
  function updateCard(S) {
    const ex = S.ex[S.cur], s = ex.slot, card = S.hud.card;
    const k = card.querySelector("small"), b = card.querySelector("b"), p = card.querySelector("p"), go = card.querySelector(".mu-go");
    card.className = "mu-card " + ex.kind;
    k.textContent = `ЛЕГЕНДА №${s.n}${s.year ? " · " + s.year : ""}`;
    if (ex.kind === "car" || ex.kind === "restore") {
      b.textContent = s.name || "";
      p.textContent = ex.kind === "restore" ? "На реставрации: 3D-модель скоро привезут. История — уже здесь" : (s.placed ? `В коллекции с ${dateRu(s.placed)} · ${num(s.value)} ₽` : `${num(s.value)} ₽`);
      go.textContent = ex.kind === "restore" ? "📜 История" : "🔍 Осмотреть";
    } else if (ex.kind === "unknown") {
      b.textContent = "Не найдена"; p.textContent = s.hint || "Ищи на торгах"; go.textContent = S.data.mine ? "Где искать?" : "Где их ищут?";
    } else {
      b.textContent = "Скоро"; p.textContent = "Эта легенда появится в следующих обновлениях"; go.textContent = "Ждём";
    }
    S.hud.strip.querySelectorAll(".mu-dot").forEach(d => d.classList.toggle("cur", +d.dataset.i === S.cur));
    card.classList.remove("swap"); void card.offsetWidth; card.classList.add("swap");
    S.bandC = null;
  }
  function renderChips(S) {
    const d = S.data;
    S.hud.chips.innerHTML = `<span>🏛️ <b>${d.count}</b>/${d.total}</span><span>❤️ ${d.likes}</span><span>👁 ${d.visits}</span>` +
      (d.count ? `<span>🏆 #${d.rank}</span>` : "");
  }
  // нижние кнопки: свой музей — «где искать» и «музеи игроков», в гостях — лайк и «мой музей»
  function renderDock(S) {
    const d = S.data;
    S.hud.dock.innerHTML = (S.opts.dock || []).map(b => `<button data-k="${esc(b.k)}" class="${esc(b.cls || "")}">${b.html}</button>`).join("");
    S.hud.dock.classList.toggle("off", !(S.opts.dock || []).length);
  }

  // ---------------- осмотр ----------------
  function openView(S, ex) {
    if (S.mode === "intro") skipIntro(S);
    if (S.mode !== "walk" && S.mode !== "move") { if (S.mode === "over") { goTo(S, ex.i, true); after(S, 1.55, () => openView(S, ex)); } return; }
    S.cur = ex.i; S.mode = "view"; S.move = null; S.snap = false;
    const T = S.T, c = ex.P.clone().setY(HP + .62);
    const off = S.cam.pos.clone().sub(c);
    const sz = ex.size || new T.Vector3(4.8, 1.45, 1.85);
    const r = Math.max(sz.x, sz.z) / 2 + .35;
    S.host.classList.add("mu-is-view");
    // расстояние «машина целиком» считаем по экрану осмотра (на весь экран), зум — множитель к нему
    const fitD = () => {
      const r0 = S.host.getBoundingClientRect(), asp = (r0.width / r0.height) || .5, fv = (asp < .8 ? 58 : 50) * Math.PI / 180;
      return r * .97 / Math.sin(Math.min(fv, 2 * Math.atan(Math.tan(fv / 2) * asp)) / 2 * .95);
    };
    S.view = {c, c0: c.clone(), cWant: c.clone(), yaw: Math.atan2(off.x, off.z), pitch: .2, dist: off.length(), zoom: 1,
              want: {yaw: Math.atan2(off.x, off.z) - .35, pitch: .17, zoom: 1}, fitD, r, idle: 0, cabin: null};
    S.hud.sheet.classList.remove("min");
    try { Meet3D.kit().SND.unlock(); Meet3D.kit().SND.load(); } catch (e) {}
    const s = ex.slot, v = S.hud.view;
    v.querySelector(".mu-vtop small").textContent = `ЛЕГЕНДА №${s.n}${s.year ? " · " + s.year : ""}`;
    v.querySelector(".mu-vtop b").textContent = s.name || "";
    const facts = [["Год", s.year], ["Оценка", s.value ? num(s.value) + " ₽" : ""], ["Пробег", s.mileage != null ? num(s.mileage) + " км" : ""],
                   ["Номер", s.plate || ""], ["В музее с", dateRu(s.placed)]].filter(f => f[1]);
    v.querySelector(".mu-facts").innerHTML = facts.map(([a, b]) => `<div><small>${esc(a)}</small><b>${esc(b)}</b></div>`).join("");
    v.querySelector(".mu-story").textContent = (ex.kind === "restore" ? "🛠 Машина на реставрации: 3D-модель скоро привезут. " : "") + (s.story || "");
    const cr = s.m3d && s.m3d.credit;
    v.querySelector(".mu-credit").innerHTML = cr ? `3D-модель: ${cr.url ? `<a href="${esc(cr.url)}" target="_blank" rel="noopener">${esc(cr.author)}</a>` : esc(cr.author)}${cr.license ? " · " + esc(cr.license) : ""}` : "";
    v.querySelector(".mu-lights").style.display = ex.kind === "car" ? "" : "none";
    S.lightsOn = false; v.querySelector(".mu-lights").classList.remove("on");
    if (ex.kind === "car") loadModel(S, ex, true);
    renderActs(S);
    buzz("medium");
  }
  function closeView(S) {
    if (S.mode !== "view") return;
    if (S.view && S.view.cabin) { exitCabin(S, true); return; }
    const ex = S.ex[S.cur];
    (partsOf(ex) || []).forEach((p, j) => setPart(S, ex, p, false, j * .06));
    S.host.classList.remove("mu-is-view", "mu-in-car");
    const w = S.walkPose(S.cur * STEP);
    S.fly = {from: S.cam.pos.clone(), fromL: S.cam.look.clone(), to: w.pos, toL: w.look, t: 0, dur: 1.0};
    S.mode = "back"; S.lightsOn = false;
    present(S.ex[S.cur]);
  }
  function stepView(S, dt) {
    if (S.view.cabin && S.view.cabin.phase !== "align") { stepCabin(S, dt); return; }
    orbit(S, dt);
    if (S.view.cabin) stepCabin(S, dt);
  }
  function orbit(S, dt) {
    const v = S.view, cam = S.cam;
    v.idle += dt;
    if (!S.drag && v.idle > 4 && !v.cabin) { v.want.yaw += dt * .16; }
    v.yaw += angDiff(v.yaw, v.want.yaw) * (1 - Math.exp(-dt * 6));
    v.pitch = lerp(v.pitch, v.want.pitch, 1 - Math.exp(-dt * 6));
    v.c.lerp(v.cWant, 1 - Math.exp(-dt * 3.2));
    const fit = v.fitD(), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    // ближе всего — до края машины (с открытыми дверями и капотом) по направлению взгляда, плюс запас
    const ex = S.ex[S.cur], near = ex.car ? exitDist(S, ex, v.c, Math.sin(v.yaw) * cp, sp, Math.cos(v.yaw) * cp) + .5 : v.r * 1.05;
    v.want.zoom = clamp(v.want.zoom, Math.min(near, v.r * 1.05) / fit, 1.6);
    v.dist = lerp(v.dist, Math.max(fit * v.want.zoom, near), 1 - Math.exp(-dt * 5));
    cam.pos.set(v.c.x + Math.sin(v.yaw) * cp * v.dist, v.c.y + sp * v.dist, v.c.z + Math.cos(v.yaw) * cp * v.dist);
    if (cam.pos.y < .25) cam.pos.y = .25;
    cam.look.copy(v.c);
  }

  // ---------------- двери, капот, багажник ----------------
  const DOOR = /^door_/;
  const partsOf = ex => (ex && ex.car && ex.car.userData.parts && ex.car.userData.parts.length ? ex.car.userData.parts : null);
  const sfx = (n, v) => { try { Meet3D.kit().SND.play(n, v); } catch (e) {} };
  // распахнуть с «отыгрышем» на ограничителе
  const backOut = (k, s) => 1 + (s + 1) * Math.pow(k - 1, 3) + s * Math.pow(k - 1, 2);
  function setPart(S, ex, p, open, delay = 0) {
    const want = open ? 1 : 0;
    if (!p || (p.want === want && (p.anim || p.t === want))) return false;
    p.want = want;
    const door = DOOR.test(p.k), hood = p.k === "hood";
    p.anim = {from: p.t, t: -delay, dur: open ? (hood ? 1.3 : door ? .95 : 1.1) : (hood ? .6 : door ? .46 : .55) * Math.max(.45, p.t), open, played: false};
    return true;
  }
  function stepParts(S, ex, dt) {
    const parts = partsOf(ex); if (!parts) return;
    for (const p of parts) {
      const a = p.anim; if (!a) continue;
      a.t += dt; if (a.t < 0) continue;
      const door = DOOR.test(p.k), lid = !door;
      if (a.open && !a.played) { a.played = true; sfx(lid ? "hood_open" : "door_open", lid ? .6 : .7); }
      const k = clamp(a.t / a.dur, 0, 1);
      if (a.open) p.t = a.from + (1 - a.from) * (p.k === "hood" ? ease(k) : backOut(k, door ? 1.0 : .7));
      else p.t = a.from * (1 - k * k);            // закрывается с разгона — и хлопок
      if (k >= 1) {
        p.t = a.open ? 1 : 0; p.anim = null;
        if (!a.open) { sfx(lid ? "hood_close" : "door_close", lid ? .75 : .8); if (S.ex[S.cur] === ex && S.mode === "view") buzz("light"); }
      }
      p.piv.quaternion.setFromAxisAngle(p.axis, p.ang * p.t);
    }
  }
  // кнопки под машиной: двери (все разом), капот, багажник, сесть в салон
  function renderActs(S) {
    const el = S.hud.acts, v = S.view, ex = S.ex[S.cur];
    if (!el) return;
    if (S.mode !== "view" || !v) { el.innerHTML = ""; el.classList.add("off"); return; }
    if (v.cabin) { el.innerHTML = `<button data-a="out" class="wide"><i>🚪</i>Выйти из салона</button>`; el.classList.remove("off"); return; }
    const parts = partsOf(ex);
    if (!parts) { el.innerHTML = ""; el.classList.add("off"); return; }
    const of = k => parts.filter(p => (k === "doors" ? DOOR.test(p.k) : p.k === k));
    const btn = (a, ico, label) => { const l = of(a); return l.length ? `<button data-a="${a}" class="${l.some(p => p.want > .5) ? "on" : ""}"><i>${ico}</i>${label}</button>` : ""; };
    const seat = ex.car.userData.meta && ex.car.userData.meta.seat;
    el.innerHTML = btn("doors", "🚪", "Двери") + btn("hood", "⚙️", "Капот") + btn("trunk", "🧳", "Багажник") +
      (seat ? `<button data-a="seat"><i>🪑</i>В салон</button>` : "");
    el.classList.toggle("off", !el.innerHTML);
    if (!v.hinted) { v.hinted = true; hint(S, "Крути пальцем · тапни по двери или капоту — откроется"); }
  }
  function partAct(S, a) {
    const ex = S.ex[S.cur], parts = partsOf(ex), v = S.view;
    if (S.mode !== "view" || !v) return;
    buzz("light");
    if (a === "out") { exitCabin(S); return; }
    if (!parts) return;
    if (a === "seat") { enterCabin(S); return; }
    const list = parts.filter(p => (a === "doors" ? DOOR.test(p.k) : p.k === a));
    const open = !list.some(p => p.want > .5);
    // водительская первой, остальные — следом; закрываем быстрее
    list.sort((x, y) => (x.k === "door_fl" ? -1 : 0) - (y.k === "door_fl" ? -1 : 0)).forEach((p, j) => setPart(S, ex, p, open, j * (open ? .16 : .09)));
    if (open) focus(S, ex, a === "doors" ? "doors" : a);
    S.hud.sheet.classList.add("min");
    renderActs(S);
  }
  // камера сама переходит туда, где интересно: к мотору, в багажник, к салону
  function focus(S, ex, kind) {
    const T = S.T, v = S.view, parts = partsOf(ex) || [];
    if (!v || S.drag) return;
    const box = new T.Box3(); parts.filter(p => (kind === "doors" ? DOOR.test(p.k) : p.k === kind)).forEach(p => box.union(p.box));
    if (box.isEmpty()) return;
    const c = box.getCenter(new T.Vector3());
    const F = {hood: {d: [1, -.62], y: .72, pitch: .62, zoom: .62}, trunk: {d: [-1, -.7], y: .8, pitch: .56, zoom: .62},
               doors: {d: [.36, -1], y: .78, pitch: .3, zoom: .86}}[kind];
    if (!F) return;
    const local = kind === "doors" ? new T.Vector3(0, F.y, 0) : new T.Vector3(c.x * .8, F.y, 0);
    ex.car.updateWorldMatrix(true, false);
    v.cWant.copy(ex.car.localToWorld(local.clone()));
    const dir = new T.Vector3(F.d[0], 0, F.d[1]).normalize().transformDirection(ex.car.matrixWorld);
    const yaw = Math.atan2(dir.x, dir.z);
    v.want.yaw = v.yaw + angDiff(v.yaw, yaw); v.want.pitch = F.pitch; v.want.zoom = F.zoom; v.idle = -6;
  }
  // от точки c (мир) по направлению u — до выхода из габаритов машины с открытыми деталями
  function exitDist(S, ex, c, ux, uy, uz) {
    const T = S.T, car = ex.car;
    if (!car.userData.boxL) car.userData.boxL = car.children[0].geometry.boundingBox.clone();
    const B = car.userData.boxL.clone(), q = new T.Vector3();
    (partsOf(ex) || []).forEach(p => {
      if (p.t < .02) return;
      const b = p.box, m = new T.Matrix4().compose(p.piv.position, p.piv.quaternion, new T.Vector3(1, 1, 1)).multiply(new T.Matrix4().makeTranslation(-p.piv.position.x, -p.piv.position.y, -p.piv.position.z));
      for (let i = 0; i < 8; i++) B.expandByPoint(q.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m));
    });
    const inv = new T.Matrix4().copy(car.matrixWorld).invert();
    const o = c.clone().applyMatrix4(inv), u = new T.Vector3(ux, uy, uz).transformDirection(inv);
    let t = 1e9;
    ["x", "y", "z"].forEach(k => { if (Math.abs(u[k]) > 1e-5) t = Math.min(t, ((u[k] > 0 ? B.max[k] : B.min[k]) - o[k]) / u[k]); });
    return Math.max(0, t);
  }
  // тап в осмотре: попали в дверь, капот, багажник — открыть/закрыть
  function tapPart(S, x, y) {
    const T = S.T, ex = S.ex[S.cur], parts = partsOf(ex);
    if (!parts) return false;
    const r = S.host.getBoundingClientRect();
    const rc = new T.Raycaster(); rc.setFromCamera(new T.Vector2((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1), S.camera);
    ex.car.updateWorldMatrix(true, true);
    const hit = rc.intersectObject(ex.car, true).find(h => h.object.isMesh);
    if (!hit) return false;
    let o = hit.object, p = null;
    while (o && o !== ex.car && !p) { p = parts.find(q => q.inner === o); o = o.parent; }
    if (!p) return false;
    const open = p.want < .5;
    setPart(S, ex, p, open);
    S.hud.sheet.classList.add("min"); renderActs(S);
    buzz("light");
    return true;
  }

  // ---------------- в салоне: сесть за руль и посмотреть вокруг ----------------
  function enterCabin(S) {
    const T = S.T, v = S.view, ex = S.ex[S.cur];
    const seat = ex.car && ex.car.userData.meta && ex.car.userData.meta.seat;
    if (!v || v.cabin || !seat) return;
    const parts = partsOf(ex) || [], left = seat[2] < 0;
    const door = parts.find(p => p.k === (left ? "door_fl" : "door_fr"));
    const eye = new T.Vector3().fromArray(seat);
    // снаружи у двери → на место водителя; сначала камера обходит машину к водительской двери
    const side = new T.Vector3(eye.x + .1, eye.y + .06, eye.z + (left ? -1.25 : 1.25));
    v.cabin = {phase: "align", t: 0, eye, side, door, yaw: 0, pitch: -.04, wy: 0, wp: -.04, left};
    ex.car.updateWorldMatrix(true, false);
    const dir = new T.Vector3(.3, 0, left ? -1 : 1).normalize().transformDirection(ex.car.matrixWorld);
    v.want.yaw = v.yaw + angDiff(v.yaw, Math.atan2(dir.x, dir.z)); v.want.pitch = .16; v.want.zoom = .8; v.cWant.copy(v.c0);
    S.host.classList.add("mu-in-car");
    S.hud.sheet.classList.add("min");
    hint(S, "Смотри по сторонам пальцем");
    renderActs(S);
  }
  function hint(S, text) {
    const h = S.hud.vhint; if (!h) return;
    h.textContent = text; h.style.animation = "none"; void h.offsetWidth; h.style.animation = "";
  }
  function exitCabin(S, close) {
    const v = S.view; if (!v || !v.cabin || v.cabin.phase === "out") return;
    const c = v.cabin, ex = S.ex[S.cur];
    c.phase = "out"; c.t = 0; c.close = !!close;
    c.from = S.cam.pos.clone(); c.fromL = S.cam.look.clone();
    if (c.door) setPart(S, ex, c.door, true);
    S.host.classList.remove("mu-in-car");
    renderActs(S);
  }
  function stepCabin(S, dt) {
    const T = S.T, v = S.view, c = v.cabin, cam = S.cam, ex = S.ex[S.cur], car = ex.car;
    if (!car) { v.cabin = null; return; }
    car.updateWorldMatrix(true, false);
    const W = p => car.localToWorld(p.clone());
    c.yaw += (c.wy - c.yaw) * (1 - Math.exp(-dt * 9)); c.pitch += (c.wp - c.pitch) * (1 - Math.exp(-dt * 9));
    const look = (eye, yaw, pitch) => W(new T.Vector3(eye.x + Math.cos(pitch) * Math.cos(yaw), eye.y + Math.sin(pitch), eye.z - Math.cos(pitch) * Math.sin(yaw)));
    const eyeW = W(c.eye), sideW = W(c.side);
    if (c.phase === "align") {
      // камера у водительской двери — открываем и садимся
      c.t += dt;
      if ((Math.abs(angDiff(v.yaw, v.want.yaw)) < .1 && Math.abs(v.pitch - v.want.pitch) < .06) || c.t > 2.2) {
        c.phase = "in"; c.t = 0; c.from = cam.pos.clone(); c.fromL = cam.look.clone();
        if (c.door) setPart(S, ex, c.door, true);
      }
      return;
    }
    if (c.phase === "in" || c.phase === "out") {
      c.t += dt;
      const wait = c.door ? (c.phase === "in" ? .3 : .45) : 0, dur = 1.45;
      const k = ease(clamp((c.t - wait) / dur, 0, 1));
      if (c.phase === "in") {
        // кривая: от камеры — к двери — внутрь
        const a = c.from.clone().lerp(sideW, k), b = sideW.clone().lerp(eyeW, k);
        cam.pos.copy(a.lerp(b, k));
        cam.look.copy(c.fromL.clone().lerp(look(c.eye, c.left ? -.7 : .7, -.15), smooth(0, .7, k)).lerp(look(c.eye, c.yaw, c.pitch), smooth(.6, 1, k)));
        if (k >= 1) { c.phase = "sit"; if (c.door) setPart(S, ex, c.door, false, .15); }
      } else {
        const back = new T.Vector3(v.c.x + Math.sin(v.yaw) * Math.cos(v.pitch) * v.dist, v.c.y + Math.sin(v.pitch) * v.dist, v.c.z + Math.cos(v.yaw) * Math.cos(v.pitch) * v.dist);
        const a = c.from.clone().lerp(sideW, k), b = sideW.clone().lerp(back, k);
        cam.pos.copy(a.lerp(b, k));
        cam.look.copy(c.fromL.clone().lerp(v.c, smooth(.2, 1, k)));
        if (k >= 1) {
          if (c.door) setPart(S, ex, c.door, false, .1);
          v.cabin = null; renderActs(S);
          if (c.close) closeView(S);
        }
      }
      return;
    }
    cam.pos.copy(eyeW);
    cam.look.copy(look(c.eye, c.yaw, c.pitch));
  }

  // ---------------- торжественное открытие ----------------
  function unveil(S, i) {
    const ex = S.ex[i]; if (!ex || S.dead) return;
    if (S.mode === "intro") skipIntro(S);
    if (S.cur !== i) { S.cur = i; S.cam.a = i * STEP; S.mode = "walk"; updateCard(S); }
    present(ex);
    ex.flash = 1; SND.lamp(); buzz("heavy");
    const b = S.hud.banner;
    b.querySelector("b").textContent = ex.slot.name || "";
    // всё по часам сцены (а не таймерам браузера): пауза и запись видео идут ровно
    after(S, .7, () => {
      b.classList.add("on"); S.host.classList.add("mu-has-banner");
      after(S, 5.2, () => { b.classList.remove("on"); S.host.classList.remove("mu-has-banner"); });
      if (ex.kind === "car" && ex.cover) {
        ex.unveiling = {t: 0};
        SND.silk();
        burst(S, ex);
      } else if (ex.kind === "car") {
        burst(S, ex); SND.silk();
      } else { burst(S, ex); try { Meet3D.kit().SND.play("success", .5); } catch (e) {} }
    });
  }
  function after(S, dt, fn) { (S.later = S.later || []).push({at: S.t + dt, fn}); }
  function stepUnveil(S, ex, dt) {
    const u = ex.unveiling; u.t += dt;
    const k = clamp(u.t / 1.7, 0, 1);
    if (ex.coverU) { ex.coverU.uLift.value = easeOut(k) * 1.0; ex.coverU.uFade.value = 1 - smooth(.55, 1, k); }
    if (k >= 1) { ex.unveiling = null; ex.keepCover = false; if (ex.cover) { ex.turn.remove(ex.cover); ex.cover = null; } }
  }
  // золотое конфетти над постаментом
  function burst(S, ex) {
    const T = S.T, n = 340, pos = new Float32Array(n * 3), vel = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const gold = [[1, .82, .38], [1, .93, .7], [.95, .65, .25], [1, 1, 1]];
    for (let k = 0; k < n; k++) {
      const a = Math.random() * TAU, sp = 2 + Math.random() * 4.5;
      pos.set([ex.P.x, HP + 1.4, ex.P.z], k * 3);
      vel.set([Math.cos(a) * sp * .55, 4 + Math.random() * 4.5, Math.sin(a) * sp * .55], k * 3);
      col.set(gold[k % 4], k * 3);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(pos, 3)); g.setAttribute("color", new T.BufferAttribute(col, 3));
    const m = new T.PointsMaterial({size: .14, vertexColors: true, transparent: true, opacity: 1, depthWrite: false, blending: T.AdditiveBlending, map: Meet3D.kit().glowTex(T)});
    const pts = new T.Points(g, m); pts.frustumCulled = false; S.world.add(pts);
    if (S.confetti) { S.world.remove(S.confetti.pts); S.confetti.pts.geometry.dispose(); }
    S.confetti = {pts, vel, t: 0};
  }
  function stepConfetti(S, dt) {
    const c = S.confetti; c.t += dt;
    const P = c.pts.geometry.attributes.position, a = P.array, v = c.vel;
    for (let k = 0; k < a.length; k += 3) {
      v[k + 1] -= 7.5 * dt; v[k] *= 1 - dt * .6; v[k + 2] *= 1 - dt * .6;
      a[k] += v[k] * dt; a[k + 1] = Math.max(HP + .02, a[k + 1] + v[k + 1] * dt); a[k + 2] += v[k + 2] * dt;
    }
    P.needsUpdate = true;
    c.pts.material.opacity = 1 - smooth(2.2, 3.4, c.t);
    if (c.t > 3.5) { S.world.remove(c.pts); c.pts.geometry.dispose(); c.pts.material.dispose(); S.confetti = null; }
  }

  // ---------------- ввод: свайп, тап, вращение, щипок ----------------
  function input(S) {
    const cv = S.host.querySelector(".mu-cv");
    const pts = new Map();
    let downX = 0, downY = 0, downT = 0, lastX = 0, lastT = 0, vel = 0, moved = false, pinch0 = 0, dist0 = 0, lastTap = 0;
    cv.addEventListener("pointerdown", e => {
      pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
      try { cv.setPointerCapture(e.pointerId); } catch (x) {}
      if (pts.size === 1) {
        downX = lastX = e.clientX; downY = e.clientY; downT = lastT = performance.now(); moved = false; vel = 0;
        if (S.mode === "view") { S.view.idle = 0; }
      } else if (pts.size === 2 && S.mode === "view") {
        const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); dist0 = S.view.want.zoom;
      }
    });
    cv.addEventListener("pointermove", e => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId); pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) moved = true;
      if (S.mode === "view") {
        S.view.idle = 0;
        const cb = S.view.cabin;
        if (cb) {
          if (cb.phase === "sit" && pts.size === 1) { cb.wy = clamp(cb.wy + dx * .0062, -2.5, 2.5); cb.wp = clamp(cb.wp + dy * .0052, -1.0, .75); }
          return;
        }
        if (pts.size === 2) {
          const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinch0) S.view.want.zoom = clamp(dist0 * pinch0 / d, .2, 1.6);
        } else {
          S.view.want.yaw -= dx * .0085; S.view.want.pitch = clamp(S.view.want.pitch + dy * .005, .02, 1.05);
          if (S.view.idle > -1) S.view.idle = 0;
        }
        return;
      }
      if ((S.mode === "walk" || S.mode === "move") && pts.size === 1 && moved && Math.abs(e.clientX - downX) > Math.abs(e.clientY - downY) * .8) {
        if (!S.drag) { S.drag = true; S.dragFrom = S.cur * STEP; S.mode = "walk"; S.move = null; S.snap = false; }
        // палец через всю ширину — ровно один экспонат; дальше соседнего не утащить
        const k = (e.clientX - downX) / Math.max(260, S.W());
        S.cam.a = S.dragFrom - clamp(k, -1.1, 1.1) * STEP * .95;
        S.pull = Math.min(1.6, Math.abs(k) * 2.4);
        const now = performance.now(); vel = (e.clientX - lastX) / Math.max(1, now - lastT); lastX = e.clientX; lastT = now;
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size) return;
      pinch0 = 0;
      const now = performance.now();
      if (S.drag) {
        S.drag = false;
        // перелистнуть на один: протянул больше пятой части экрана или быстро смахнул
        const dx = e.clientX - downX, fast = Math.abs(vel) > .45 && Math.sign(vel) === Math.sign(dx);
        const dir = (Math.abs(dx) > S.W() * .2 || fast) ? -Math.sign(dx) : 0;
        const before = S.cur, target = ((before + dir) % N + N) % N;
        S.cur = target; S.snap = true;
        if (target !== before) { present(S.ex[target]); updateCard(S); loadNear(S); buzz(); }
        return;
      }
      if (!moved && now - downT < 400 && e.type === "pointerup") { if (tap(S, e.clientX, e.clientY, now - lastTap < 320)) { lastTap = 0; return; } }
      lastTap = now;
    };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", e => {
      if (S.mode !== "view") return;
      e.preventDefault(); if (S.view.cabin) return; S.view.idle = 0; S.view.want.zoom = clamp(S.view.want.zoom * (1 + e.deltaY * .0012), .2, 1.6);
    }, {passive: false});
  }
  function tap(S, x, y, dbl) {
    if (S.mode === "intro") { skipIntro(S); return; }
    if (S.mode === "view") {
      const v = S.view;
      if (v.cabin) return false;
      if (tapPart(S, x, y)) return true;
      if (dbl) { v.want.pitch = .17; v.want.zoom = v.want.zoom < .8 ? 1 : .62; v.cWant.copy(v.c0); }
      return false;
    }
    // куда попали: луч на высоту постамента
    const T = S.T, r = S.host.getBoundingClientRect();
    const ndc = new T.Vector3((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1, .5).unproject(S.camera);
    const o = S.camera.position, d = ndc.sub(o).normalize();
    let best = -1, bd = 1e9;
    [HP + .7, HP].forEach(h => {
      if (Math.abs(d.y) < 1e-4) return;
      const t = (h - o.y) / d.y; if (t <= 0) return;
      const p = o.clone().addScaledVector(d, t);
      S.ex.forEach(e => { const dd = Math.hypot(p.x - e.P.x, p.z - e.P.z); if (dd < RP + .4 && dd < bd) { bd = dd; best = e.i; } });
    });
    if (S.mode === "over") { if (best >= 0) { goTo(S, best, true); buzz(); } return; }
    const ex = S.ex[S.cur], open = ex.kind === "car" || ex.kind === "restore";
    if (best === S.cur) { if (open) openView(S, ex); else act(S, ex); }
    else if (best < 0) { if (open && S.mode === "walk") openView(S, ex); }
    else goTo(S, best);
  }

  // ---------------- снаружи ----------------
  let inst = null;
  async function mount(host, data, opts = {}) {
    destroy();
    await Promise.all([loadThree()]);
    const S = build(window.THREE, host, data, opts);
    inst = S; S.loop();
    // не на экране — не рисуем
    S.io = new IntersectionObserver(es => { const vis = es.some(e => e.isIntersecting); S.paused = !vis; if (vis) S.loop(); }, {threshold: .02});
    S.io.observe(host);
    return api(S);
  }
  function api(S) {
    return {
      goTo: i => goTo(S, i), unveil: i => unveil(S, i), open: i => { if (S.cur !== i) { goTo(S, i); after(S, 1.2, () => openView(S, S.ex[i])); } else openView(S, S.ex[i]); },
      update(data, dock) { S.data = data; if (dock) S.opts.dock = dock; renderChips(S); renderDock(S); },
      closeView: () => closeView(S), get viewing() { return S.mode === "view"; },
      part: a => partAct(S, a),
    };
  }
  function destroy() {
    const S = inst; inst = null;
    if (!S) return;
    S.dead = true; S.stopLoop && S.stopLoop();
    try { S.ro && S.ro.disconnect(); S.io && S.io.disconnect(); } catch (e) {}
    // осмотр на весь экран не должен остаться поверх игры
    try { S.host.classList.remove("mu-is-view", "mu-is-over", "mu-has-banner"); } catch (e) {}
    try {
      S.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => { if (m.map) m.map.dispose(); if (m.uniforms) Object.values(m.uniforms).forEach(u => u.value && u.value.isTexture && u.value.dispose()); m.dispose(); }); } });
      S.renderer.dispose(); S.renderer.forceContextLoss();
    } catch (e) {}
    try { S.host.innerHTML = ""; } catch (e) {}
    COVER_G = {}; Q_TEX = null;
  }
  // для проверок без экрана: шаг и кадр вручную
  const _debug = () => inst && {S: inst, manual: () => { inst.manual = true; inst.stopLoop(); }, step: (dt, draw_ = true) => { step(inst, dt); if (draw_) draw(inst); }, goTo: i => goTo(inst, i), open: i => openView(inst, inst.ex[i]), over: () => overview(inst), unveil: i => unveil(inst, i), close: () => closeView(inst), part: a => partAct(inst, a)};
  return {supported, mount, destroy, _debug, get active() { return !!inst; }, get viewing() { return !!inst && inst.mode === "view"; }};
})();
