// --------------------------------------------------
// ПРОЗВОНКА ЭЛЕКТРИКИ В 3D. Мастерская, капот открыт: аккумулятор, блок предохранителей,
// генератор и масса на моторе. Внизу экрана — мультиметр, щупы на проводах ставишь касанием.
// Шаги: аккумулятор → запуск → масса → предохранители → утечка тока (цепь ищем, вынимая
// предохранители по одному). В конце — карточка «Диагноз» с сервера.
// Сцену, машину и звуки берём у Meet3D (Meet3D.kit()).
// --------------------------------------------------
window.Electric3D = (() => {
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const comma = (v, d = 2) => Number(v).toFixed(d).replace(".", ",");
  const hap = t => { try { window.haptic && haptic(t); } catch (e) {} };
  const thud = s => { try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred(s || "light"); } catch (e) {} };
  const rub = v => (window.money ? money(v) : `${Math.round(v).toLocaleString("ru-RU")} ₽`);
  const AMP = {"7.5": "#a0662f", "10": "#d8343a", "15": "#2f6fd6", "20": "#f2c230", "25": "#e9e4d4", "30": "#2fae62"};
  const ampCol = a => AMP[String(+a)] || "#8a8f99";
  // если две цепи подряд оказались «не те» — подсказка, что сажает аккумулятор
  const CLUE = {
    F3: "📻 Магнитола тёплая, хотя машина заглушена",
    F4: "🔒 Под торпедо тихонько щёлкает реле",
    F5: "💨 Из-под капота еле слышно жужжит вентилятор",
    F7: "🔦 Из щели бардачка пробивается свет",
    F8: "🚨 Светодиод сигнализации мигает без остановки",
  };
  const STEPS = 5;
  // снятая минусовая клемма: подняли и отвели назад-вбок, чтобы точка «клемма» не сливалась с выводом «−»
  const CLAMP_OFF = {dx: -.07, dy: .2, dz: .05, rx: .6};
  // положения переключателя: угол от «12 часов» по часовой
  const DIAL = [{k: "off", a: -100, t: "OFF"}, {k: "V", a: -35, t: "V⎓"}, {k: "A", a: 35, t: "A⎓"}, {k: "ohm", a: 100, t: "Ω"}];
  // кадры камеры (оси кузова: X — вперёд, Y — вверх, Z — вправо)
  const SHOT = {
    wide: {pos: [5.3, 2.15, 3.8], look: [.45, .62, 0]},
    bay: {pos: [3.25, 2.0, 1.15], look: [1.35, .62, .08]},
    battery: {pos: [1.74, 1.6, -.06], look: [1.08, .7, .38]},
    start: {pos: [2.5, 1.98, -.42], look: [1.32, .64, .12]},
    ground: {pos: [2.26, 1.84, -.46], look: [1.44, .8, .21]},
    fuses: {pos: [1.86, 1.52, .08], look: [1.16, .72, -.34]},
    end: {pos: [3.6, 1.9, 2.3], look: [1.0, .62, .1]},
  };

  let K = null, S = null, T = null, host = null, A = null, B = null, ui = null, st = null, lockedByUs = false;

  // ---------------- ЖК-экран: семисегментные цифры ----------------
  const SEG = (() => {
    const w = 26, h = 48, t = 5.4, g = .9, L = t / 2, R = w - t / 2, Tp = t / 2, Md = h / 2, Bt = h - t / 2;
    const pts = a => a.map(p => p.map(n => +n.toFixed(2)).join(",")).join(" ");
    const hb = (x0, x1, y) => pts([[x0 + g, y], [x0 + t / 2 + g, y - t / 2], [x1 - t / 2 - g, y - t / 2], [x1 - g, y], [x1 - t / 2 - g, y + t / 2], [x0 + t / 2 + g, y + t / 2]]);
    const vb = (x, y0, y1) => pts([[x, y0 + g], [x + t / 2, y0 + t / 2 + g], [x + t / 2, y1 - t / 2 - g], [x, y1 - g], [x - t / 2, y1 - t / 2 - g], [x - t / 2, y0 + t / 2 + g]]);
    return {w, h, a: hb(L, R, Tp), b: vb(R, Tp, Md), c: vb(R, Md, Bt), d: hb(L, R, Bt), e: vb(L, Md, Bt), f: vb(L, Tp, Md), g: hb(L, R, Md)};
  })();
  const GLYPH = {"0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg", "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg",
    "-": "g", " ": "", "O": "abcdef", "L": "def", "F": "aefg", "E": "adefg", "n": "ceg", "o": "cdeg", "r": "eg", "P": "abefg", "A": "abcefg", "U": "bcdef"};
  function lcdSVG() {
    const cell = i => `<g class="dg" transform="translate(${36 + i * 34} 14)">${"abcdefg".split("").map(k => `<polygon class="sg" data-s="${k}" points="${SEG[k]}"/>`).join("")}<circle class="dp" cx="${SEG.w + 4.4}" cy="${SEG.h - 2.4}" r="2.9"/></g>`;
    return `<svg viewBox="0 0 204 70" class="ex-lcd-svg" aria-hidden="true">
      <g class="ann"><text x="8" y="11" data-a="dc">DC</text><text x="28" y="11" data-a="auto">AUTO</text><text x="62" y="11" data-a="hold">HOLD</text>
        <path data-a="bat" d="M182 4h14v7h-14z M196 6h2v3h-2z"/></g>
      <polygon class="sg sgn" points="10,39 13,36 25,36 28,39 25,42 13,42"/>
      <g class="digits" transform="skewX(-7)">${[0, 1, 2, 3].map(cell).join("")}</g>
      <text class="unit" x="188" y="60" text-anchor="middle"></text></svg>`;
  }
  function dialSVG() {
    const tick = d => { const a = d.a * Math.PI / 180; return `<line x1="${(Math.sin(a) * 37).toFixed(1)}" y1="${(-Math.cos(a) * 37).toFixed(1)}" x2="${(Math.sin(a) * 45).toFixed(1)}" y2="${(-Math.cos(a) * 45).toFixed(1)}"/>`; };
    return `<svg class="ex-knob" viewBox="-50 -50 100 100" aria-hidden="true">
      <defs><radialGradient id="ex-kg" cx="38%" cy="32%" r="72%"><stop offset="0" stop-color="#626873"/><stop offset=".55" stop-color="#2c3037"/><stop offset="1" stop-color="#15171b"/></radialGradient></defs>
      <circle r="48" class="ex-kr"/><g class="ex-kt">${DIAL.map(tick).join("")}</g>
      <g class="ex-kn"><circle r="33" fill="url(#ex-kg)" stroke="#0b0c0e" stroke-width="1.5"/>
        <rect x="-9" y="-33" width="18" height="66" rx="8" fill="#20232a" stroke="#3b4048"/>
        <path d="M0,-30 L0,-13" stroke="#ff9f32" stroke-width="4.5" stroke-linecap="round"/></g></svg>`;
  }

  // ---------------- текстуры ----------------
  function canvasTex(w, h, draw) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
    const t = new T.CanvasTexture(c); t.anisotropy = 4; return t;
  }
  const batteryLabel = () => canvasTex(256, 128, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, "#1b1d22"); g.addColorStop(1, "#2a2d34");
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    const s = x.createLinearGradient(0, 0, w, 0); s.addColorStop(0, "#ff8a1f"); s.addColorStop(1, "#ffcf3a");
    x.fillStyle = s; x.fillRect(0, 74, w, 16);
    x.fillStyle = "#ffcf3a"; x.beginPath(); x.moveTo(26, 14); x.lineTo(12, 44); x.lineTo(24, 44); x.lineTo(16, 66); x.lineTo(40, 32); x.lineTo(28, 32); x.lineTo(36, 14); x.fill();
    x.fillStyle = "#fff"; x.font = "bold 30px Arial"; x.fillText("ПЕРЕКУП", 50, 46);
    x.fillStyle = "#c9ced6"; x.font = "bold 15px Arial"; x.fillText("12V · 60Ah · 540A", 52, 66);
    x.fillStyle = "#1b1d22"; x.font = "bold 12px Arial"; x.fillText("POWER START", 12, 86);
    x.fillStyle = "rgba(255,255,255,.35)"; x.fillRect(0, 106, w, 2);
  });
  const signMat = (ch, color) => new T.MeshBasicMaterial({transparent: true, depthWrite: false, map: canvasTex(64, 64, (x, w, h) => {
    x.fillStyle = color; x.font = "bold 54px Arial"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(ch, w / 2, h / 2 + 3);
  })});
  const lidTex = () => canvasTex(128, 96, (x, w, h) => {
    x.fillStyle = "#24272d"; x.fillRect(0, 0, w, h);
    x.strokeStyle = "rgba(255,255,255,.08)"; x.lineWidth = 3; x.strokeRect(8, 8, w - 16, h - 16);
    x.fillStyle = "rgba(255,210,80,.85)"; x.beginPath(); x.moveTo(70, 20); x.lineTo(50, 52); x.lineTo(63, 52); x.lineTo(56, 78); x.lineTo(80, 42); x.lineTo(67, 42); x.lineTo(76, 20); x.fill();
  });

  // ---------------- что добавляем в моторный отсек ----------------
  function makeBay() {
    const g = new T.Group(); g.visible = false; A.body.add(g);
    const Mt = (c, r = .6, m = 0, x = {}) => new T.MeshStandardMaterial({color: c, roughness: r, metalness: m, ...x});
    const put = (par, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); par.add(m); return m; };
    const cyl = (r1, r2, h, n = 14) => new T.CylinderGeometry(r1, r2, h, n);
    const box = (w, h, d) => new T.BoxGeometry(w, h, d);
    const lead = Mt("#a7acb3", .34, .75), dark = Mt("#1b1c20", .65), steel = Mt("#cfd4da", .26, .88);
    const V = (x, y, z) => new T.Vector3(x, y, z);
    // ---- аккумулятор ----
    put(g, box(.24, .17, .15), Mt("#25272c", .55), 1.08, .645, .4);
    put(g, box(.234, .012, .144), Mt("#2e3137", .55), 1.08, .736, .4);
    put(g, box(.246, .022, .156), Mt("#1b1d21", .6), 1.08, .57, .4);
    put(g, new T.PlaneGeometry(.13, .065), new T.MeshStandardMaterial({map: batteryLabel(), roughness: .45}), 1.2005, .66, .4, 0, Math.PI / 2);
    for (let i = 0; i < 6; i++) put(g, cyl(.0085, .0085, .006, 12), dark, .985 + i * .038, .745, .372);
    for (const [x, red] of [[1.165, true], [.995, false]]) {
      put(g, cyl(.0105, .0125, .024, 14), lead, x, .752, .45);
      put(g, cyl(.018, .018, .003, 18), red ? Mt("#c62828", .5) : Mt("#1d1f24", .5), x, .7435, .45);
    }
    put(g, new T.PlaneGeometry(.028, .028), signMat("+", "#ff4a3d"), 1.165, .7426, .414, -Math.PI / 2);
    put(g, new T.PlaneGeometry(.028, .028), signMat("−", "#e9ecef"), .995, .7426, .414, -Math.PI / 2);
    // прижимная планка аккумулятора
    put(g, box(.03, .012, .17), dark, 1.08, .574, .4);
    // клемма: свинцовая скоба вокруг вывода, болт стяжки сбоку
    const clamp = (x, red) => {
      const c = new T.Group(); c.position.set(x, .757, .45); g.add(c);
      put(c, box(.036, .018, .034), lead, 0, 0, 0);
      put(c, cyl(.0055, .0055, .016, 6), steel, 0, 0, .022, Math.PI / 2);
      put(c, cyl(.0075, .0075, .007, 6), steel, 0, 0, .031, Math.PI / 2);
      if (red) put(c, box(.04, .006, .038), Mt("#d32f2f", .5), 0, .012, 0);
      return c;
    };
    clamp(1.165, true);
    const minus = clamp(.995, false);
    const plus = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3([V(1.165, .752, .468), V(1.17, .742, .5), V(1.22, .7, .52), V(1.31, .62, .5), V(1.4, .5, .42)]), 36, .0085, 8), Mt("#b71c1c", .55));
    g.add(plus);
    // минусовой провод — живой: клемму снимают с вывода
    const minusCable = makeCable(0x141518, 30, 8, .0088);
    minusCable.mesh.material.roughness = .7;
    const mEnd = V(.93, .6, .52), mOut = new T.Vector3();
    const updMinus = () => {
      minus.updateWorldMatrix(true, false); A.body.updateWorldMatrix(true, false);
      const a = minus.localToWorld(mOut.set(0, -.002, .02)), d = A.body.localToWorld(mEnd.clone());
      const dir = new T.Vector3(0, 0, 1).applyQuaternion(minus.getWorldQuaternion(new T.Quaternion()));
      const p1 = a.clone().addScaledVector(dir, .06), p2 = d.clone().add(new T.Vector3(.02, .1, 0));
      minusCable.update((t, o) => { const u = 1 - t; o.set(0, 0, 0).addScaledVector(a, u * u * u).addScaledVector(p1, 3 * u * u * t).addScaledVector(p2, 3 * u * t * t).addScaledVector(d, t * t * t); });
    };
    S.scene.add(minusCable.mesh);
    // ---- блок предохранителей слева ----
    const fb = new T.Group(); fb.position.set(1.16, .715, -.35); g.add(fb);
    put(fb, box(.2, .06, .14), Mt("#1e2024", .7), 0, 0, 0);
    put(fb, box(.19, .004, .13), Mt("#111214", .85), 0, .031, 0);
    put(fb, box(.03, .02, .03), Mt("#1e2024", .7), -.115, -.02, .04);               // кронштейн
    const fuses = [];
    for (let i = 0; i < 10; i++) {
      const col = i % 5, row = (i / 5) | 0, f = st.sc.fuses[i];
      const fz = new T.Group(); fz.position.set(-.064 + col * .032, .043, -.042 + row * .045); fb.add(fz);
      const c = new T.Color(ampCol(f.amp));
      put(fz, box(.022, .02, .006), Mt(c, .28, 0, {transparent: true, opacity: .93}), 0, 0, 0);
      put(fz, box(.024, .005, .008), Mt(c.clone().multiplyScalar(.72), .4), 0, .011, 0);
      for (const dx of [-.006, .006]) put(fz, box(.003, .012, .002), steel, dx, -.014, 0);
      fuses.push({g: fz, y: .043});
    }
    for (let i = 0; i < 3; i++) put(fb, box(.026, .026, .026), Mt("#121316", .55), -.05 + i * .045, .045, .05);
    const stud = put(fb, cyl(.0062, .0062, .012, 6), steel, .088, .036, .061);
    put(fb, new T.PlaneGeometry(.018, .018), signMat("⏚", "#e9ecef"), .088, .0315, .044, -Math.PI / 2);
    const lid = new T.Group(); lid.position.set(0, .03, -.072); fb.add(lid);
    const lm = [0, 1, 2, 3, 4, 5].map(i => i === 2 ? new T.MeshStandardMaterial({map: lidTex(), roughness: .6}) : Mt("#25282e", .6));
    put(lid, box(.204, .026, .146), lm, 0, .013, .073);
    // ---- генератор справа спереди, шкив крутится, когда мотор работает ----
    const alt = new T.Group(); alt.position.set(1.745, .48, .27); g.add(alt);
    put(alt, cyl(.06, .06, .1, 22), Mt("#aab0b7", .34, .8), 0, 0, 0, 0, 0, Math.PI / 2);
    for (let i = 0; i < 4; i++) put(alt, new T.TorusGeometry(.0605, .0035, 6, 22), Mt("#8b9198", .4, .8), -.035 + i * .023, 0, 0, 0, Math.PI / 2);
    const pul = new T.Group(); pul.position.set(.062, 0, 0); alt.add(pul);
    put(pul, cyl(.032, .032, .02, 18), dark, 0, 0, 0, 0, 0, Math.PI / 2);
    put(pul, box(.022, .006, .05), Mt("#9aa0a8", .4, .6), .004, 0, 0);
    put(alt, cyl(.009, .009, .016, 10), Mt("#c62828", .5), -.04, .045, .035);
    // ---- рым-болт на головке — голый металл мотора ----
    put(g, box(.04, .008, .026), steel, 1.765, .818, .07);
    put(g, new T.TorusGeometry(.023, .007, 8, 20), steel, 1.765, .847, .07);
    // ---- лампа под капотом ----
    const lamp = new T.Group(); lamp.position.set(.62, -.035, 0); A.hinge.add(lamp);
    put(lamp, box(.46, .012, .03), new T.MeshBasicMaterial({color: 0xfff4e2}), 0, 0, 0);
    const lampLight = new T.PointLight(0xfff1dc, 0, 2.6, 1.4); lampLight.position.set(0, -.08, 0); lamp.add(lampLight);
    const glow = new T.Sprite(new T.SpriteMaterial({map: K.glowTex(T), color: 0xfff2dc, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false}));
    glow.scale.set(.9, .3, 1); glow.position.set(0, -.02, 0); lamp.add(glow);
    return {g, minus, updMinus, fb, fuses, stud, lid, pul, lampLight, glow};
  }

  // ---------------- щуп: остриё в начале координат, ручка вдоль +Y ----------------
  const PROBE_K = 1.5, PROBE_LEN = .163 * PROBE_K;
  function makeProbe(color, ringColor) {
    const g = new T.Group();
    const metal = new T.MeshStandardMaterial({color: 0xe2e6ea, roughness: .2, metalness: .92});
    const body = new T.MeshStandardMaterial({color, roughness: .42, metalness: .04});
    const ring = new T.MeshStandardMaterial({color: ringColor, roughness: .62});
    const put = (geo, mat, y, rx = 0) => { const m = new T.Mesh(geo, mat); m.position.y = y; m.rotation.x = rx; g.add(m); return m; };
    put(new T.ConeGeometry(.0017, .006, 8), metal, .003, Math.PI);
    put(new T.CylinderGeometry(.0017, .0019, .03, 8), metal, .021);
    put(new T.CylinderGeometry(.009, .0074, .006, 16), body, .039);
    put(new T.CylinderGeometry(.0068, .0079, .098, 16), body, .091);
    for (let i = 0; i < 5; i++) put(new T.TorusGeometry(.0075, .0012, 6, 16), ring, .062 + i * .011, Math.PI / 2);
    put(new T.CylinderGeometry(.0047, .0066, .024, 12), body, .151);
    g.scale.setScalar(PROBE_K);
    g.visible = false;
    S.scene.add(g);
    return g;
  }

  // ---------------- провод: трубка, которую пересчитываем каждый кадр ----------------
  function makeCable(color, segs = 48, radial = 7, rad = .0043) {
    const nv = (segs + 1) * (radial + 1), pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), idx = [];
    for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j, b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(pos, 3)); geo.setAttribute("normal", new T.BufferAttribute(nrm, 3)); geo.setIndex(idx);
    const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({color, roughness: .5, metalness: 0, side: T.DoubleSide}));
    mesh.frustumCulled = false;
    const P = Array.from({length: segs + 1}, () => new T.Vector3());
    const tg = new T.Vector3(), n = new T.Vector3(), b = new T.Vector3(), d = new T.Vector3();
    function update(fn) {
      for (let i = 0; i <= segs; i++) fn(i / segs, P[i]);
      for (let i = 0; i <= segs; i++) {
        tg.subVectors(P[Math.min(segs, i + 1)], P[Math.max(0, i - 1)]);
        if (tg.lengthSq() < 1e-12) tg.set(0, 1, 0); else tg.normalize();
        if (i === 0) { n.set(0, 1, 0); if (Math.abs(n.dot(tg)) > .9) n.set(1, 0, 0); }
        n.addScaledVector(tg, -n.dot(tg)).normalize();            // рамка едет вдоль провода — без перекрутов
        b.crossVectors(tg, n);
        for (let j = 0; j <= radial; j++) {
          const a = j / radial * Math.PI * 2, k = (i * (radial + 1) + j) * 3;
          d.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a));
          nrm[k] = d.x; nrm[k + 1] = d.y; nrm[k + 2] = d.z;
          pos[k] = P[i].x + d.x * rad; pos[k + 1] = P[i].y + d.y * rad; pos[k + 2] = P[i].z + d.z * rad;
        }
      }
      geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true;
    }
    return {mesh, update};
  }

  // ---------------- экран ↔ мир ----------------
  const _n = () => new T.Vector3();
  let V1, V2, V3, FWD, UP;
  function screenPoint(px, py, depth, out) {
    const W = host.clientWidth || 1, H = host.clientHeight || 1, cam = S.camera;
    V1.set(px / W * 2 - 1, -(py / H) * 2 + 1, .5).unproject(cam);
    V2.subVectors(V1, cam.position).normalize();
    cam.getWorldDirection(FWD);
    return out.copy(cam.position).addScaledVector(V2, depth / Math.max(.2, V2.dot(FWD)));
  }
  function toScreen(p, out) {
    V3.copy(p).project(S.camera);
    out.x = (V3.x * .5 + .5) * host.clientWidth; out.y = (-V3.y * .5 + .5) * host.clientHeight; out.vis = V3.z < 1 && V3.z > -1;
    return out;
  }
  function hostRect(el) {
    const r = el.getBoundingClientRect(), h = host.getBoundingClientRect();
    return {x: r.left - h.left + r.width / 2, top: r.top - h.top, bottom: r.bottom - h.top};
  }

  // ---------------- точки, куда ставим щупы ----------------
  const LABEL = {bplus: "+", bminus: "−", post: "−", eye: "мотор", stud: "масса", clamp: "клемма", lid: "крышка"};
  function targetWorld(id, out) {
    A.body.updateWorldMatrix(true, false);
    if (id === "bplus") return A.body.localToWorld(out.set(1.165, .7655, .45));
    if (id === "bminus") return A.body.localToWorld(out.set(.995, .7655, .45));
    if (id === "post") return A.body.localToWorld(out.set(.995, .765, .45));
    if (id === "eye") return A.body.localToWorld(out.set(1.765, .871, .07));
    if (id === "clamp") { B.minus.updateWorldMatrix(true, false); return B.minus.localToWorld(out.set(0, .009, -.004)); }
    if (id === "stud") { B.fb.updateWorldMatrix(true, false); return B.fb.localToWorld(out.set(.088, .043, .061)); }
    if (id === "lid") { B.lid.updateWorldMatrix(true, false); return B.lid.localToWorld(out.set(0, .028, .073)); }
    if (id.startsWith("f")) {
      const f = B.fuses[+id.slice(1)]; f.g.updateWorldMatrix(true, false);
      return f.g.localToWorld(out.set(0, .0145, 0));
    }
    return out.set(0, 0, 0);
  }

  // ---------------- щупы и провода ----------------
  function makeLeads() {
    const mk = (key, color, ring, cable) => ({key, g: makeProbe(color, ring), cable: makeCable(cable), at: null, fly: null, press: -9, axis: new T.Vector3(0, 1, 0), pos: new T.Vector3()});
    st.leads = {red: mk("red", 0xd42a2a, 0x6e1010, 0xc62424), black: mk("black", 0x1d1f24, 0x55585e, 0x18191c)};
    for (const L of Object.values(st.leads)) S.scene.add(L.cable.mesh);
  }
  // куда уходит провод: верх штекера в гнезде мультиметра
  function plugPoint(L, out) {
    const el = ui[L.key === "red" ? "plugR" : "plugB"];
    const r = hostRect(el);
    return screenPoint(r.x, r.top + 3, .82, out);
  }
  // щуп «в руке» за нижним краем экрана: остриё смотрит вверх, в отсек
  function parkPose(L, pos, axis) {
    const el = ui[L.key === "red" ? "plugR" : "plugB"], r = hostRect(el);
    screenPoint(r.x + (L.key === "red" ? 40 : -40), host.clientHeight + 90, .7, pos);
    axis.set(0, -1, .5).normalize().applyQuaternion(S.camera.quaternion);   // ручка — вниз и к нам
    return pos;
  }
  const P0 = {}, P1 = {};
  function leadPose(L) {
    const pos = L.pos, axis = L.axis;
    const here = (at, p, a) => {
      if (!at) { parkPose(L, p, a); return; }
      targetWorld(at.id, p); a.copy(at.axis);
      // рука чуть дышит
      const t = S.time * 1.3 + (L.key === "red" ? 0 : 2.1);
      p.x += Math.sin(t) * .0006; p.z += Math.cos(t * .8) * .0006;
    };
    if (L.fly) {
      const f = L.fly, k = K.clamp((S.time - f.t0) / f.dur, 0, 1), e = K.ease(k);
      P0.p = P0.p || _n(); P0.a = P0.a || _n(); P1.p = P1.p || _n(); P1.a = P1.a || _n();
      here(f.from, P0.p, P0.a); here(f.to, P1.p, P1.a);
      // дуга: в конце остриё опускается на точку вдоль своей оси
      const lift = f.to ? P1.a : P0.a;
      const m = _n().lerpVectors(P0.p, P1.p, .5).addScaledVector(lift, .07 + P0.p.distanceTo(P1.p) * .18);
      if (f.to) m.lerp(_n().copy(P1.p).addScaledVector(P1.a, .12), .55);
      const u = 1 - e;
      pos.set(0, 0, 0).addScaledVector(P0.p, u * u).addScaledVector(m, 2 * u * e).addScaledVector(P1.p, e * e);
      axis.copy(P0.a).lerp(P1.a, K.smooth(0, 1, k)).normalize();
    } else here(L.at, pos, axis);
    // касание: остриё чуть вдавливается
    const pk = (S.time - L.press) / .16;
    if (pk >= 0 && pk < 1) pos.addScaledVector(axis, -.005 * Math.sin(pk * Math.PI));
    L.g.position.copy(pos); L.g.quaternion.setFromUnitVectors(UP, axis);
    L.g.visible = !!(L.at || L.fly);
    L.g.updateMatrixWorld(true);
  }
  const C = {a: null, p1: null, p2: null, d: null, s: null};
  function leadCable(L) {
    if (!C.a) { C.a = _n(); C.p1 = _n(); C.p2 = _n(); C.d = _n(); C.s = _n(); }
    const a = C.a.copy(L.pos).addScaledVector(L.axis, PROBE_LEN), d = plugPoint(L, C.d);
    const dist = a.distanceTo(d);
    S.camera.getWorldDirection(FWD);
    C.p1.copy(a).addScaledVector(L.axis, .05 + dist * .06).add(V1.set(0, -.04, 0));
    C.p2.copy(d).addScaledVector(FWD, .18 + dist * .12).add(V1.set(0, -.06 - dist * .08, 0));
    const sag = .03 + dist * .05, sw = Math.sin(S.time * 1.1 + (L.key === "red" ? 0 : 1.7)) * .006;
    L.cable.update((t, o) => {
      const u = 1 - t;
      o.set(0, 0, 0).addScaledVector(a, u * u * u).addScaledVector(C.p1, 3 * u * u * t).addScaledVector(C.p2, 3 * u * t * t).addScaledVector(d, t * t * t);
      const s = Math.sin(Math.PI * t);
      o.y -= sag * s; o.x += sw * s; o.z += sw * .6 * s;
    });
    L.cable.mesh.visible = true;
  }
  // ставим щуп: дуга от прежнего места к точке
  function leadTo(key, id, dur = 0) {
    const L = st.leads[key];
    let to = null;
    if (id) {
      // наклон щупа: вверх и к камере, красный и чёрный — в разные стороны
      const p = targetWorld(id, _n()), toCam = _n().subVectors(S.camera.position, p); toCam.y = 0; toCam.normalize();
      const side = _n().crossVectors(UP, toCam).normalize();
      const axis = _n().copy(UP).addScaledVector(toCam, .62).addScaledVector(side, key === "red" ? .3 : -.3).normalize();
      to = {id, axis};
    }
    const from = L.at;
    return new Promise(res => {
      L.fly = {from, to, t0: S.time, dur: dur || (from && to ? .5 : .62), done: res};
    }).then(() => { if (to) { K.SND.click(); thud("light"); flash(targetWorld(id, _n()), 0x9fe8ff, .045); } });
  }
  const home = async (...keys) => { await Promise.all(keys.filter(k => st.leads[k].at).map(k => leadTo(k, null))); };

  // ---------------- искры и вспышки ----------------
  function flash(p, color, size) {
    const sp = new T.Sprite(new T.SpriteMaterial({map: K.glowTex(T), color, transparent: true, opacity: .95, blending: T.AdditiveBlending, depthWrite: false, depthTest: false}));
    sp.position.copy(p); sp.scale.setScalar(size); S.scene.add(sp);
    S.tween(.28, k => { sp.material.opacity = .95 * (1 - k); sp.scale.setScalar(size * (1 + k * .8)); }).then(() => { S.scene.remove(sp); sp.material.dispose(); });
  }
  function sparks(p) {
    K.SND.spark(); hap("error");
    flash(p, 0xfff2b0, .12);
    const parts = [];
    for (let i = 0; i < 18; i++) {
      const sp = new T.Sprite(new T.SpriteMaterial({map: K.glowTex(T), color: i % 3 ? 0xffd36a : 0xffffff, transparent: true, opacity: 1, blending: T.AdditiveBlending, depthWrite: false}));
      sp.position.copy(p); const s = .01 + Math.random() * .012; sp.scale.setScalar(s); S.scene.add(sp);
      const a = Math.random() * Math.PI * 2, up = .5 + Math.random() * 1.1, v = .5 + Math.random() * .9;
      parts.push({sp, v: new T.Vector3(Math.cos(a) * v, up, Math.sin(a) * v), life: .25 + Math.random() * .3, s});
    }
    const t0 = S.time;
    const off = S.every(dt => {
      const age = S.time - t0;
      for (const q of parts) {
        q.v.y -= 3.2 * dt; q.sp.position.addScaledVector(q.v, dt);
        const k = age / q.life; q.sp.material.opacity = Math.max(0, 1 - k); q.sp.scale.setScalar(q.s * (1 - k * .5));
      }
      if (age > .6) { off(); parts.forEach(q => { S.scene.remove(q.sp); q.sp.material.dispose(); }); }
    });
  }

  // ---------------- мультиметр ----------------
  const meter = {
    mode: "off", shown: 0, from: 0, target: 0, t0: -9, dur: .5, hold: false, next: 0, text: null,
    read(v, dur = .55) { this.from = this.shown; this.target = v; this.t0 = S.time; this.dur = dur; this.hold = false; },
    frame() {
      if (!ui) return;
      let txt = "";
      if (this.mode === "test") txt = "8.8.8.8.";
      else if (this.mode === "V" || this.mode === "A") {
        const k = K.clamp((S.time - this.t0) / this.dur, 0, 1);
        if (k < 1) {
          // цифры бегут к новому значению, последний разряд дрожит
          const e = K.ease(k), lsb = this.mode === "A" ? .001 : .01;
          this.shown = K.lerp(this.from, this.target, e) + (Math.random() - .5) * lsb * 30 * (1 - k);
        } else if (!this.hold && S.time > this.next) {
          const lsb = this.mode === "A" ? .001 : .01;
          this.shown = this.target + (Math.random() < .5 ? 0 : (Math.random() < .5 ? -lsb : lsb));
          this.next = S.time + .45 + Math.random() * .3;
        }
        const v = Math.max(0, this.shown);
        txt = this.mode === "V" ? (v < 19.995 ? v.toFixed(2) : "OL") : v.toFixed(3);
      } else if (this.mode === "ohm") txt = " .OL";
      if (txt === this.text) return;
      this.text = txt;
      const cells = [];
      for (const ch of txt) { if (ch === "." && cells.length) cells[cells.length - 1].dp = true; else cells.push({ch, dp: false}); }
      while (cells.length < 4) cells.unshift({ch: " ", dp: false});
      cells.slice(-4).forEach((c, i) => {
        const on = GLYPH[c.ch] ?? "", d = ui.dg[i];
        d.segs.forEach(s => s.classList.toggle("on", on.includes(s.dataset.s)));
        d.dp.classList.toggle("on", c.dp);
      });
      ui.unit.textContent = this.mode === "V" ? "V" : this.mode === "A" ? "A" : this.mode === "ohm" ? "Ω" : this.mode === "test" ? "V" : "";
      ui.lcd.classList.toggle("on", this.mode !== "off");
      ui.ann.dc.classList.toggle("on", this.mode === "V" || this.mode === "A" || this.mode === "test");
      ui.ann.auto.classList.toggle("on", this.mode === "test");
      ui.ann.hold.classList.toggle("on", this.hold || this.mode === "test");
      ui.ann.bat.classList.toggle("on", this.mode === "test");
    },
  };
  async function setMode(k) {
    const d = DIAL.find(x => x.k === k), kn = ui.knob;
    const a0 = st.dialA, a1 = d.a;
    st.dialA = a1;
    K.SND.click(); thud("light");
    ui.root.querySelectorAll(".ex-dl").forEach(b => b.classList.toggle("on", b.dataset.k === k));
    await S.tween(.3, t => { kn.setAttribute("transform", `rotate(${K.lerp(a0, a1, K.easeOut(t)).toFixed(1)})`); });
    if (k !== "off" && meter.mode === "off") {
      // при включении — проверка сегментов
      meter.mode = "test"; await S.wait(.35);
    }
    meter.mode = k; meter.shown = 0; meter.read(0, .2);
  }

  // ---------------- интерфейс ----------------
  function mount(title) {
    host = document.createElement("div");
    host.className = "ex"; host.id = "elec";
    const dl = DIAL.map(d => {
      const a = d.a * Math.PI / 180, x = Math.sin(a) * 50, y = -Math.cos(a) * 50;
      return `<button type="button" class="ex-dl" data-k="${d.k}" style="left:calc(50% + ${x.toFixed(1)}px);top:calc(50% + ${y.toFixed(1)}px)">${d.t}</button>`;
    }).join("");
    host.innerHTML = `<canvas class="mx-cv"></canvas><div class="ex-vig"></div><div class="ex-marks"></div><div class="mx-bubbles"></div>
      <div class="ex-head"><div class="ex-top"><div class="ex-pill"><span class="ex-ico">⚡</span><div><b>Прозвонка электрики</b><small class="ex-sub">${esc(title)}</small></div><em class="ex-step"></em></div>
        <button class="ex-x" type="button" aria-label="Закрыть">✕</button></div>
      <div class="ex-chips"></div></div>
      <div class="ex-sheet">
        <div class="ex-fuses"></div>
        <div class="ex-row"><div class="ex-hint"><div class="ex-hh"><i class="ex-dot"></i><b class="ex-h"></b></div><span class="ex-t"></span><div class="ex-acts"></div></div><div class="ex-gap"></div></div>
        <div class="ex-meter">
          <div class="ex-jacks"><span class="ex-jack j10" data-j="a"><i></i><small>10A</small></span><span class="ex-jack jc"><i></i><small>COM</small></span><span class="ex-jack jv"><i></i><small>VΩ</small></span>
            <span class="ex-plug b"></span><span class="ex-plug r"></span></div>
          <div class="ex-face"><div class="ex-lcd">${lcdSVG()}</div><div class="ex-dial">${dialSVG()}${dl}</div></div>
          <div class="ex-brand">ПЕРЕКУП · ММ-1</div>
        </div>
      </div>
      <div class="ex-card"></div><div class="ex-flash"></div>`;
    document.body.appendChild(host);
    lockedByUs = !document.body.classList.contains("locked");
    document.body.classList.add("locked");
    const q = s => host.querySelector(s);
    ui = {
      root: host, marks: q(".ex-marks"), chips: q(".ex-chips"), sub: q(".ex-sub"), step: q(".ex-step"), hint: q(".ex-hint"), dot: q(".ex-dot"),
      h: q(".ex-h"), t: q(".ex-t"), acts: q(".ex-acts"), fuses: q(".ex-fuses"), card: q(".ex-card"), jacks: q(".ex-jacks"),
      plugR: q(".ex-plug.r"), plugB: q(".ex-plug.b"), lcd: q(".ex-lcd"), unit: q(".unit"), knob: q(".ex-kn"), sheet: q(".ex-sheet"),
      head: q(".ex-head"), row: q(".ex-row"),
      dg: [...host.querySelectorAll(".dg")].map(g => ({segs: [...g.querySelectorAll(".sg")], dp: g.querySelector(".dp")})),
      ann: Object.fromEntries([...host.querySelectorAll("[data-a]")].map(e => [e.dataset.a, e])),
    };
    ui.knob.setAttribute("transform", `rotate(${DIAL[0].a})`);
    q(".ex-x").onclick = () => close(true);
    requestAnimationFrame(() => host && host.classList.add("on"));
  }
  function stepNo(n, title) {
    ui.step.textContent = `${n}/${STEPS}`;
    ui.sub.textContent = title;
  }
  function hint(h, t, dot = "") {
    ui.h.textContent = h; ui.t.textContent = t || "";
    ui.dot.className = `ex-dot ${dot}`;
    ui.hint.classList.remove("in"); void ui.hint.offsetWidth; ui.hint.classList.add("in");
  }
  function nope(text) {
    ui.hint.classList.remove("no"); void ui.hint.offsetWidth; ui.hint.classList.add("no");
    const el = document.createElement("div"); el.className = "ex-nope"; el.textContent = text; ui.hint.appendChild(el);
    setTimeout(() => el.remove(), 1500);
  }
  function chip(key, text, state) {
    let el = ui.chips.querySelector(`[data-k="${key}"]`);
    if (!el) { el = document.createElement("span"); el.dataset.k = key; ui.chips.appendChild(el); }
    el.className = `ex-chip ${state}`; el.textContent = text;
    if (ui.head.offsetHeight !== st.headH) { st.headH = ui.head.offsetHeight; refocus(); }
  }
  // автопрогон для проверки: кружок там, куда «нажали»
  function autoFx(at) {
    if (!host) return;
    let x = at.x, y = at.y;
    if (at.getBoundingClientRect) { const r = at.getBoundingClientRect(), h = host.getBoundingClientRect(); x = r.left - h.left + r.width / 2; y = r.top - h.top + r.height / 2; }
    const el = document.createElement("div");
    el.style.cssText = `position:absolute;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;z-index:20;pointer-events:none;background:rgba(255,255,255,.35);border:2px solid #fff;transition:transform .45s ease,opacity .45s ease`;
    host.appendChild(el); requestAnimationFrame(() => { el.style.transform = "scale(1.6)"; el.style.opacity = "0"; });
    setTimeout(() => el.remove(), 600);
  }
  // ждём касания: точки на машине, кнопки, переключатель — всё через один «ожидатель»
  function wait(setup) {
    return new Promise((res, rej) => {
      const w = {res, rej, cleanup: []};
      st.waits.add(w);
      const finish = v => { st.waits.delete(w); w.cleanup.forEach(f => f()); res(v); };
      setup(finish, w);
    });
  }
  function button(label, cls = "") {
    return wait((finish, w) => {
      const b = document.createElement("button"); b.type = "button"; b.className = `ex-btn ${cls}`; b.textContent = label;
      b.onclick = () => { K.SND.unlock(); finish(true); };
      ui.acts.appendChild(b);
      w.cleanup.push(() => b.remove());
      if (window.__elecAuto) S.wait(.7).then(() => { if (b.isConnected) { autoFx(b); b.click(); } });
    });
  }
  function marks(list, color) {
    ui.marks.innerHTML = list.map(id => `<div class="ex-mark ${color}" data-id="${id}"><i></i><b>${esc(LABEL[id] || "")}</b></div>`).join("");
    st.marks = list.map(id => ({id, el: ui.marks.querySelector(`[data-id="${id}"]`), sx: 0, sy: 0, vis: false}));
  }
  // точка на машине: верная → дальше, другая из списка → искры
  function pick(right, list, color, wrong) {
    marks(list, color);
    st.pickRight = right; st.reframes = 0;
    let misses = 0;
    return wait((finish, w) => {
      st.onTap = id => {
        if (id === right) { finish(id); return; }
        misses++;
        sparks(targetWorld(id, _n()));
        nope(wrong || "Не туда 😅");
        const m = st.marks.find(x => x.id === right);
        if (misses >= 2 && m) { m.el.classList.add("hl"); ui.t.textContent = "Подсказка: нужная точка мигает ярче"; }
        if (misses >= 4) S.wait(.6).then(() => st && st.onTap && st.onTap(right));
      };
      w.cleanup.push(() => { st.onTap = null; st.pickRight = null; marks([], ""); });
      if (window.__elecAuto) (async () => {
        // автопрогон ждёт, как человек: пока камера встанет, и записывает, где была нужная точка
        await S.wait(.8);
        for (let i = 0; i < 50 && st && S.time < (st.camUntil || 0) + .7; i++) await S.wait(.1);
        const m = st && st.marks.find(x => x.id === right);
        if (window.__elecLog && m) {
          const b = st.band || band();
          window.__elecLog.push({right, x: Math.round(m.sx), y: Math.round(m.sy), vis: m.vis, top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.W),
            near: Math.min(999, ...st.marks.filter(x => x !== m).map(x => Math.round(Math.hypot(x.sx - m.sx, x.sy - m.sy))))});
        }
        if (window.__elecShot) await S.wait(.3);
        if (m) autoFx({x: m.sx, y: m.sy});
        st && st.onTap && st.onTap(right);
      })();
    });
  }
  async function place(key, right, list, h, t, wrong) {
    hint(h, t, key);
    await pick(right, list, key, wrong);
    await leadTo(key, right);
  }
  function dial(k, h, t) {
    hint(h, t, "dial");
    const want = ui.root.querySelector(`.ex-dl[data-k="${k}"]`);
    want.classList.add("want");
    return wait((finish, w) => {
      const btns = [...ui.root.querySelectorAll(".ex-dl")], knob = ui.root.querySelector(".ex-knob");
      btns.forEach(b => { b.onclick = () => { if (b.dataset.k === k) finish(k); else { thud("medium"); nope("Не тот режим"); } }; });
      knob.onclick = () => finish(k);
      ui.root.classList.add("dialing");
      w.cleanup.push(() => { want.classList.remove("want"); ui.root.classList.remove("dialing"); knob.onclick = null; btns.forEach(b => { b.onclick = null; }); });
      if (window.__elecAuto) S.wait(.7).then(() => { autoFx(want); want.click(); });
    }).then(() => setMode(k));
  }
  function onCanvasTap(ev) {
    if (!st || !st.onTap || !st.marks.length) return;
    const r = host.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    let best = null, bd = 56;
    for (const m of st.marks) {
      if (!m.vis) continue;
      const d = Math.hypot(m.sx - x, m.sy - y);
      if (m.id === st.pickRight && d < 40) { best = m; break; }
      if (d < bd) { bd = d; best = m; }
    }
    if (best) st.onTap(best.id);
  }

  // ---------------- видимая полоса: между шапкой и нижней панелью ----------------
  // На телефонах с высокой шапкой Telegram сверху остаётся меньше места: точку, на которую смотрит
  // камера, ставим в середину свободной полосы и отодвигаем кадр, если полоса узкая.
  function band() {
    const H = host.clientHeight || 1, W = host.clientWidth || 1;
    const top = ui.head.offsetTop + ui.head.offsetHeight + 10;
    let bottom = H - 10;
    if (host.classList.contains("meter-on") && !host.classList.contains("card-on")) {
      const first = host.classList.contains("fuses-on") ? ui.fuses : ui.row;
      bottom = H - ui.sheet.offsetHeight + first.offsetTop - 10;
    }
    return {top, bottom: Math.max(top + 100, bottom), H, W};
  }
  function refocus(dur = .45) {
    if (!S || !host) return;
    const b = band();
    const fy = K.clamp((b.top + b.bottom) / 2 / b.H, .25, .62), zm = K.clamp((b.bottom - b.top) / b.H / .5, .74, 1.05);
    const f0 = st.focus, z0 = st.zoom;
    st.focus = fy; st.zoom = zm; st.band = b;
    if (!dur) { S.focusAt(fy); S.zoom(zm); return; }
    S.tween(dur, k => { const e = K.ease(k); S.focusAt(K.lerp(f0, fy, e)); S.zoom(K.lerp(z0, zm, e)); });
  }
  function cam(shot, dur) {
    st.shot = shot; st.camUntil = S.time + dur;
    S.move(shot, dur);
  }
  // нужная точка ушла под панель или за край — сдвигаем кадр на точки и, если надо, отъезжаем
  function reframe() {
    if (!st.marks.length) return;
    const b = st.band || band(), pts = st.marks.map(m => targetWorld(m.id, _n()));
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const p of pts) { toScreen(p, SP); x0 = Math.min(x0, SP.x); x1 = Math.max(x1, SP.x); y0 = Math.min(y0, SP.y); y1 = Math.max(y1, SP.y); }
    // точка на глубине точек, которая сейчас видна в середине рамки → её ставим туда, куда смотрит камера
    const c = pts.reduce((a, p) => a.add(p), _n()).multiplyScalar(1 / pts.length);
    const depth = _n().subVectors(c, S.camera.position).dot(S.camera.getWorldDirection(FWD));
    const mid = screenPoint((x0 + x1) / 2, (y0 + y1) / 2, depth, _n()), want = screenPoint(b.W / 2, (b.top + b.bottom) / 2, depth, _n());
    const sh = st.shot || SHOT.battery, d = _n().subVectors(mid, want);
    const need = Math.max(1, (y1 - y0) / ((b.bottom - b.top) * .7), (x1 - x0) / (b.W * .8));
    if (need > 1) { st.zoom = Math.max(.45, st.zoom / need); S.zoom(st.zoom, .6); }
    cam({pos: sh.pos.map((v, i) => v + d.getComponent(i)), look: sh.look.map((v, i) => v + d.getComponent(i))}, .7);
  }

  // ---------------- кадр: щупы, провода, метки на экране ----------------
  const SP = {x: 0, y: 0, vis: false};
  function beforeRender() {
    if (!st || !ui) return;
    for (const L of Object.values(st.leads)) { leadPose(L); if (L.at || L.fly) leadCable(L); else L.cable.mesh.visible = false; }
    B.updMinus();
    const tw = _n(), b = st.band || band();
    let hidden = false;
    for (const m of st.marks) {
      toScreen(targetWorld(m.id, tw), SP);
      m.sx = SP.x; m.sy = SP.y; m.vis = SP.vis;
      m.el.style.transform = `translate(${SP.x.toFixed(1)}px, ${SP.y.toFixed(1)}px)`;
      m.el.style.opacity = SP.vis ? "" : "0";
      if (!SP.vis || SP.y < b.top + 12 || SP.y > b.bottom - 22 || SP.x < 18 || SP.x > b.W - 18) hidden = true;
    }
    // какую-то точку закрывает панель — через полсекунды сдвигаем кадр
    if (hidden && st.marks.length && S.time > (st.camUntil || 0) && st.reframes < 3) {
      if (st.outSince == null) st.outSince = S.time;
      else if (S.time - st.outSince > .45) { st.outSince = null; st.reframes++; reframe(); }
    } else st.outSince = null;
  }
  function onFrame(dt) {
    meter.frame();
    // перелёт щупа заканчиваем по времени сцены, а не по кадру отрисовки
    for (const L of Object.values(st.leads)) {
      const f = L.fly;
      if (f && S.time >= f.t0 + f.dur) { L.fly = null; L.at = f.to; if (f.to) L.press = S.time; f.done(); }
    }
    if (st.running) {
      st.runT += dt;
      A.body.position.y = Math.sin(st.runT * 61) * .0011 + Math.sin(st.runT * 23) * .0006;
      A.body.rotation.x = Math.sin(st.runT * 47) * .0008;
      B.pul.rotation.x -= dt * 38;
    } else if (st.shakeUntil > S.time) {
      const k = st.shakeAmp, t = S.time;
      A.body.position.y = -.002 + Math.sin(t * 72) * k; A.body.rotation.x = Math.sin(t * 54) * k * .6;
      B.pul.rotation.x -= dt * 9;
    } else if (A.body.position.y !== 0) { A.body.position.y = 0; A.body.rotation.x = 0; }
  }
  const shake = (sec, amp) => { st.shakeUntil = S.time + sec; st.shakeAmp = amp; };

  // ---------------- блок предохранителей на экране ----------------
  function fusePanel(show, sub = "") {
    if (show && !ui.fuses.firstChild) {
      ui.fuses.innerHTML = `<div class="ex-fb"><div class="ex-fb-h"><b>Блок предохранителей</b><small class="ex-fb-s"></small></div>
        <div class="ex-fg">${st.sc.fuses.map((f, i) => `<button type="button" class="ex-fu" data-i="${i}" style="--c:${ampCol(f.amp)}">
          <span class="ex-fz"><i class="lg"></i><i class="lg r"></i><i class="hd"><b>${String(f.amp).replace(".", ",")}</b></i></span>
          <em>${esc(f.id)}</em><small>${f.icon} ${esc(f.title)}</small></button>`).join("")}</div></div>`;
      st.fuseEls = [...ui.fuses.querySelectorAll(".ex-fu")];
    }
    if (show) ui.fuses.querySelector(".ex-fb-s").textContent = sub;
    ui.root.classList.toggle("fuses-on", show);
    refocus();
  }
  function fuse3D(i, out) {
    const f = B.fuses[i], y0 = f.y, y1 = out ? f.y + .022 : f.y;
    const a = f.g.position.y;
    return S.tween(.22, k => { f.g.position.y = K.lerp(a, y1, K.easeOut(k)); f.g.rotation.z = out ? .12 * Math.sin(k * Math.PI) : 0; });
  }

  // ---------------- вердикты ----------------
  const vRest = v => v >= 12.45 ? {s: "ok", h: `${comma(v)} В — аккумулятор заряжен`, t: "Норма в покое — 12,5–12,8 В"}
    : v >= 11.8 ? {s: "warn", h: `${comma(v)} В — аккумулятор разряжен`, t: "Что-то его сажает или не заряжает"}
    : {s: "bad", h: `${comma(v)} В — аккумулятор сел в ноль`, t: "При таком напряжении стартер не провернёт"};

  // ---------------- весь прогон ----------------
  async function play() {
    const sc = st.sc;
    st.shot = SHOT.wide; S.cut(SHOT.wide);
    await S.wait(.45);
    K.SND.play("hood_open", .7);
    A.engine.visible = true; B.g.visible = true;
    cam(SHOT.bay, 2.2);
    await S.tween(1.05, k => { A.hinge.rotation.z = 1.02 * K.ease(k); });
    K.SND.click();
    await S.tween(.35, k => { B.lampLight.intensity = .6 * k; B.glow.material.opacity = .55 * k; });
    A.uni.uGlow.value = .7;
    await S.wait(.5);
    ui.root.classList.add("meter-on");
    refocus(.6);
    await S.wait(.55);

    // ---- 1. аккумулятор в покое ----
    stepNo(1, "Аккумулятор");
    cam(SHOT.battery, 1.4);
    await dial("V", "Включи мультиметр", "Поверни переключатель на V⎓ — постоянное напряжение");
    await place("red", "bplus", ["bplus", "bminus"], "Красный щуп — на «+»", "Плюсовая клемма аккумулятора", "Не туда 😅 Красный — на плюс");
    await place("black", "bminus", ["bplus", "bminus"], "Чёрный щуп — на «−»", "Минусовая клемма", "Там уже красный 😅");
    meter.read(sc.rest, .7);
    await S.wait(1.0);
    const r1 = vRest(sc.rest);
    chip("rest", `🔋 ${comma(sc.rest)} В`, r1.s); hint(r1.h, r1.t, r1.s);
    hap(r1.s === "ok" ? "success" : "warning");
    await S.wait(1.6);

    // ---- 2. запуск: просадка при прокрутке и зарядка ----
    stepNo(2, "Запуск мотора");
    cam(SHOT.start, 1.2);
    hint("Заведи мотор", "Следи за цифрами: при прокрутке напряжение просядет", "key");
    await button("🔑 Завести");
    const ns = sc.nostart, crankMode = ns === "battery" ? "slow" : ns === "ground_strap" ? "click" : "ok";
    if (sc.starts) {
      hint("Заводим…", "", "key");
      K.SND.engine(true); shake(.55, .0026);
      meter.read(sc.crank, .16);
      await S.wait(.6);
      st.running = true; st.runT = 0;
      meter.read(sc.run, 1.3);
      await S.wait(1.7);
      const ok = sc.run >= 13.6;
      chip("run", `🔑 ${comma(sc.run)} В`, ok ? "ok" : "bad");
      hint(ok ? `${comma(sc.run)} В — генератор заряжает` : `${comma(sc.run)} В — генератор не заряжает`,
        ok ? "На заведённом моторе — 13,8–14,5 В" : "Должно быть около 14 В, а тут как у аккумулятора", ok ? "ok" : "bad");
      hap(ok ? "success" : "warning");
    } else {
      hint("Крутим стартером…", "", "key");
      for (let i = 0; i < 2; i++) {
        K.SND.crank(1.45, crankMode);
        if (crankMode !== "click") shake(1.45, crankMode === "slow" ? .0014 : .0026);
        meter.read(sc.crank, .2);
        await S.wait(1.5);
        meter.read(sc.rest, .45);
        await S.wait(.65);
      }
      chip("run", "🔑 не заводится", "bad");
      const obs = ns === "battery" ? ["Стартер еле крутит", `Напряжение падает до ${comma(sc.crank)} В`]
        : ns === "ground_strap" ? ["Стартер только щёлкает", "А напряжение почти не падает — ток не идёт"]
        : ["Стартер крутит бодро", "Но мотор не схватывает"];
      hint(`🚫 Не заводится. ${obs[0]}`, obs[1], "bad");
      hap("warning");
    }
    await S.wait(1.8);

    // ---- 3. масса: потери между минусом и мотором ----
    stepNo(3, "Масса");
    await home("red", "black");
    cam(SHOT.ground, 1.2);
    await place("red", "bminus", ["bminus", "eye"], "Красный — на «−» аккумулятора", "Меряем потери между минусом и мотором", "Не туда 😅 Нужен минус");
    await place("black", "eye", ["eye", "bplus"], "Чёрный — на мотор", "Голый металл: рым-болт на головке блока", "Не туда 😅 Нужен мотор");
    if (st.running) {
      meter.read(sc.drop, .6);
      await S.wait(1.2);
    } else {
      hint("Крутим стартером", "Без нагрузки потерь не видно", "key");
      K.SND.crank(1.5, crankMode);
      if (crankMode !== "click") shake(1.5, .0022);
      meter.read(sc.drop, .3);
      await S.wait(1.6);
      meter.hold = true;
    }
    const gOk = sc.drop < .2;
    chip("drop", `⏚ ${comma(sc.drop)} В`, gOk ? "ok" : "bad");
    hint(gOk ? `Потери ${comma(sc.drop)} В — масса в порядке` : `Потери ${comma(sc.drop)} В — плохая масса`,
      gOk ? "Норма — до 0,2 В" : "Провод массы окислился: ток уходит в тепло", gOk ? "ok" : "bad");
    hap(gOk ? "success" : "warning");
    await S.wait(1.6);
    if (st.running) {
      hint("Глушим мотор", "", "key");
      K.SND.engine(false); st.running = false;
      await S.wait(.6);
    }

    // ---- 4. предохранители ----
    stepNo(4, "Предохранители");
    await home("red", "black");
    cam(SHOT.fuses, 1.3);
    hint("Открой блок предохранителей", "Нажми на крышку", "fuse");
    await pick("lid", ["lid"], "fuse");
    K.SND.click();
    await S.tween(.45, k => { B.lid.rotation.x = -1.95 * K.easeOut(k); });
    await place("black", "stud", ["stud"], "Чёрный — на массу", "Шпилька массы у блока");
    fusePanel(true, "Прозвоним каждый: на целом — 12 В с двух сторон");
    hint("Прозвони предохранители", "Красный щуп пройдёт по контактам каждого", "red");
    await button("▶ Прозвонить");
    hint("Прозваниваем…", "", "red");
    const blown = [];
    for (let i = 0; i < 10; i++) {
      const f = sc.fuses[i], el = st.fuseEls[i];
      el.classList.add("probe");
      await leadTo("red", "f" + i, i ? .26 : .6);
      if (f.blown) {
        meter.read(0, .12); blown.push(f);
        el.classList.add("blown"); K.SND.beep(320, .18, .05); hap("warning");
        flash(targetWorld("f" + i, _n()), 0xff5a4a, .05);
        await S.wait(.5);
      } else {
        meter.read(sc.rest - .01, .12);
        el.classList.add("ok"); K.SND.beep(1900, .04, .025);
        await S.wait(.16);
      }
      el.classList.remove("probe");
    }
    await home("red");
    if (blown.length) {
      chip("fuse", `🔸 ${blown.map(f => f.id).join(", ")} сгорел`, "bad");
      hint(blown.length > 1 ? `Сгорели: ${blown.map(f => `${f.id} «${f.title}»`).join(", ")}` : `Сгорел ${blown[0].id} «${blown[0].title}»`,
        "С одной стороны 12 В, с другой — ноль", "bad");
    } else {
      chip("fuse", "🔸 все целые", "ok");
      hint("Все предохранители целые", "На каждом — напряжение с двух сторон", "ok");
    }
    await S.wait(1.6);
    await home("black");
    fusePanel(false);
    st.fuseEls.forEach(el => el.classList.remove("ok"));

    // ---- 5. утечка тока в разрыв минуса ----
    stepNo(5, "Утечка тока");
    cam(SHOT.battery, 1.3);
    hint("Сними клемму «−»", "Утечку меряют в разрыв минусовой клеммы", "tool");
    await pick("clamp", ["clamp"], "tool");
    K.SND.click();
    await S.tween(.6, k => { const e = K.ease(k), c = CLAMP_OFF; B.minus.position.set(.995 + c.dx * e, .757 + c.dy * e + .03 * Math.sin(Math.PI * e), .45 + c.dz * e); B.minus.rotation.x = c.rx * e; });
    await dial("A", "Режим амперметра", "Поверни переключатель на A⎓");
    hint("Переставь красный провод", "В гнездо 10A — иначе сгорит предохранитель в мультиметре", "red");
    const j10 = ui.root.querySelector(".ex-jack.j10");
    j10.classList.add("want"); ui.jacks.classList.add("pick");
    await wait((finish, w) => {
      ui.jacks.onclick = () => finish(true);
      w.cleanup.push(() => { ui.jacks.onclick = null; });
      if (window.__elecAuto) S.wait(.7).then(() => { if (ui.jacks.onclick) { autoFx(j10); ui.jacks.onclick(); } });
    });
    ui.jacks.onclick = null; ui.jacks.classList.remove("pick"); j10.classList.remove("want");
    ui.jacks.classList.add("a10"); K.SND.click(); thud("light");
    await S.wait(.35);
    await place("red", "clamp", ["clamp", "post"], "Красный — на снятую клемму", "Ток пойдёт через мультиметр", "Наоборот 😅 Красный — на клемму");
    await place("black", "post", ["post", "clamp"], "Чёрный — на вывод «−»", "Минус аккумулятора", "Там уже красный 😅");
    meter.read(sc.leak, .7);
    await S.wait(1.2);
    let pulls = 0;
    if (sc.leak < .06) {
      chip("leak", `💧 ${comma(sc.leak, 3)} А`, "ok");
      hint(`${comma(sc.leak, 3)} А — утечки нет`, "Норма для заглушенной машины — до 0,05 А", "ok");
      hap("success");
      await S.wait(1.6);
    } else {
      chip("leak", `💧 ${comma(sc.leak, 3)} А`, "bad");
      hint(`Утечка ${comma(sc.leak, 3)} А!`, "Норма — до 0,05 А. Ищем цепь: вынимай предохранители по одному и смотри на ток", "bad");
      hap("warning");
      await S.wait(1.4);
      cam(SHOT.fuses, 1.2);
      fusePanel(true, "Нажми на предохранитель — вынем и посмотрим на ток");
      pulls = await puzzle();
      fusePanel(false);
      cam(SHOT.battery, 1.2);
    }

    // ---- собираем всё обратно ----
    hint("Собираем обратно", "Клемма на место, мультиметр — в OFF", "ok");
    await home("red", "black");
    ui.jacks.classList.remove("a10");
    await S.tween(.5, k => { const e = 1 - K.ease(k), c = CLAMP_OFF; B.minus.position.set(.995 + c.dx * e, .757 + c.dy * e, .45 + c.dz * e); B.minus.rotation.x = c.rx * e; });
    K.SND.click();
    await setMode("off");
    meter.mode = "off";
    st.result = {pulls};
    return pulls;
  }

  // вынимаем по одному, пока ток не упадёт
  async function puzzle() {
    const sc = st.sc;
    let pulls = 0, misses = 0;
    const els = st.fuseEls;
    for (;;) {
      ui.root.classList.add("pulling");
      const i = await wait((finish, w) => {
        els.forEach((el, k) => { el.onclick = () => { if (!el.classList.contains("no")) finish(k); }; });
        w.cleanup.push(() => els.forEach(el => { el.onclick = null; }));
        if (window.__elecAuto) {
          // автопрогон для проверки: две «не те», потом нужная
          const order = [...els.keys()].filter(k => !sc.fuses[k].leak && !els[k].classList.contains("no"));
          const k = misses < 2 ? order[0] : sc.fuses.findIndex(f => f.leak);
          S.wait(.8).then(() => { if (els[k].onclick) { autoFx(els[k]); els[k].onclick(); } });
        }
      });
      ui.root.classList.remove("pulling");
      const f = sc.fuses[i], el = els[i];
      pulls++;
      el.classList.add("out"); K.SND.click(); thud("medium");
      fuse3D(i, true);
      hint(`Вынули ${f.id} «${f.title}»`, "Смотрим на ток…", "fuse");
      meter.read(f.leak ? sc.leak_ok : Math.max(.001, sc.leak - f.draw), .8);
      await S.wait(1.1);
      if (f.leak) {
        el.classList.add("found"); hap("success"); K.SND.beep(1500, .08, .04); setTimeout(() => K.SND.beep(2100, .1, .04), 110);
        hint(`Нашёл! Без ${f.id} ток ${comma(sc.leak_ok, 3)} А`, `Утечка в цепи «${f.title}»`, "ok");
        chip("leak", `💧 ${f.id} «${f.title}»`, "bad");
        await S.wait(1.8);
        el.classList.remove("out"); fuse3D(i, false); K.SND.click();
        meter.read(sc.leak, .5);
        await S.wait(.5);
        return pulls;
      }
      el.classList.remove("out"); el.classList.add("no"); fuse3D(i, false); K.SND.click();
      meter.read(sc.leak, .5);
      misses++;
      const clue = misses >= 2 && CLUE[(sc.fuses.find(x => x.leak) || {}).id];
      hint(`${f.id} — не он`, clue ? `Подсказка: ${clue}` : "Ток не изменился. Вставили обратно — пробуй следующий", clue ? "clue" : "fuse");
      await S.wait(.4);
    }
  }

  // ---------------- итог: диагноз с сервера ----------------
  function showCard(res, err) {
    const found = (res && res.found) || [];
    const rows = found.map(f => `<div class="ex-cd-row">
        <span class="i">${f.icon || "⚡"}</span>
        <div><b>${esc(f.title)}</b><small>${esc(f.text)}</small></div>
        <em class="${f.qty ? "g" : ""}">${f.qty ? `на складе: ${Number(f.qty)}` : rub(f.price || 0)}</em></div>`).join("");
    ui.card.innerHTML = `<div class="ex-cd">
      <div class="ex-cd-h"><span>${err ? "⚠️" : found.length ? "🩺" : "✅"}</span><div><b>${err ? "Не получилось" : "Диагноз"}</b><small>${esc(st.title)}</small></div></div>
      ${err ? `<p class="ex-cd-err">${esc(err)}</p>` : found.length ? `<div class="ex-cd-list">${rows}</div><p class="ex-cd-note">Теперь в мастерской будет ровно эта деталь — без замен наугад</p>`
        : `<div class="ex-cd-ok">Электрика в порядке — менять ничего не нужно</div>`}
      ${res && res.xp ? `<div class="ex-cd-xp">+${Number(res.xp)} XP</div>` : res && !res.first && !err ? `<div class="ex-cd-xp dim">Повторная прозвонка — без опыта</div>` : ""}
      <button type="button" class="primary-button full ex-cd-go">${found.length ? "К ремонту" : "Готово"}</button></div>`;
    ui.card.classList.add("on"); host.classList.add("card-on");
    refocus(.8);
    const go = ui.card.querySelector(".ex-cd-go");
    go.onclick = () => close(true);
    if (window.__elecAuto) S.wait(1.5).then(() => { window.__elecDone = true; });
    cam(SHOT.end, 2.2);
    const fl = host.querySelector(".ex-flash"); fl.classList.remove("on"); void fl.offsetWidth; fl.classList.add("on");
    K.SND.play("success", .45);
    hap(err ? "error" : "success");
  }

  // ---------------- вход и выход ----------------
  // opts: {carId, title, load() → {car, scenario}, finish(pulls) → ответ /done}
  async function run(opts) {
    if (!window.Meet3D || !Meet3D.supported()) throw new Error("3D не поддерживается на этом устройстве");
    K = Meet3D.kit();
    await K.preload();
    const data = await opts.load();
    close();
    T = window.THREE;
    V1 = new T.Vector3(); V2 = new T.Vector3(); V3 = new T.Vector3(); FWD = new T.Vector3(); UP = new T.Vector3(0, 1, 0);
    st = {sc: data.scenario, title: opts.title || data.car?.name || "", waits: new Set(), marks: [], leads: {}, onTap: null, running: false, runT: 0,
      shakeUntil: 0, shakeAmp: 0, dialA: DIAL[0].a, fuseEls: [], result: null, resolve: null,
      focus: .4, zoom: 1, band: null, shot: null, camUntil: 0, pickRight: null, outSince: null, headH: 0, reframes: 0};
    mount(st.title);
    K.SND.unlock(); K.SND.load();
    try { S = K.build(T, host, K.PAL.garage); } catch (e) { close(); throw e; }
    S.speed = S.base = 1;
    refocus(0);
    st.ro = new ResizeObserver(() => refocus(0)); st.ro.observe(host);
    // прозвонка устроена под моторный отсек E34 (щиток, АКБ, разъёмы) — здесь машина всегда E34
    A = K.makeCar(T, S, data.car?.color_hex || "#c43a31", {engine: true, data: await CarModel.fetchModel(CarModel.URL)}); S.scene.add(A.root);
    B = makeBay();
    makeLeads();
    S.scene.onBeforeRender = beforeRender;
    S.every(onFrame);
    host.querySelector(".mx-cv").addEventListener("pointerdown", onCanvasTap);
    window.__elecS = S;
    const done = new Promise(res => { st.resolve = res; });
    const me = st;
    (async () => {
      try {
        const pulls = await play();
        if (st !== me) return;
        hint("Пишем диагноз…", "", "ok");
        let res = null, err = null;
        try { res = await opts.finish(pulls); } catch (e) { err = e.message || String(e); }
        if (st !== me) return;
        me.result = res;
        showCard(res, err);
      } catch (e) {
        if (e && e.message === "closed") return;
        console.error(e);
        if (st === me) showCard(null, e.message || String(e));
      }
    })();
    return done;
  }

  function close(animated) {
    const h = host, s = S, me = st;
    if (!h) return;
    host = null; S = null; ui = null; st = null;
    try { K.SND.engine(false); } catch (e) {}
    if (me) {
      try { me.ro && me.ro.disconnect(); } catch (e) {}
      me.waits.forEach(w => { w.cleanup.forEach(f => { try { f(); } catch (e) {} }); w.rej(new Error("closed")); });
      me.resolve && me.resolve(me.result);
    }
    const go = () => {
      try { s && s.dispose(); } catch (e) {}
      h.remove();
      if (lockedByUs && !document.getElementById("meet")) document.body.classList.remove("locked");
    };
    if (animated) { h.classList.add("leave"); setTimeout(go, 420); } else go();
  }

  return {run, close, get active() { return !!host; }, _debug: () => S, _st: () => st};
})();
