// Перекуп — пневмогайковёрт для ремонта: 3D-модель, её движение, струя воздуха и искры.
// ImpactGun.open(сцена) → Promise<gun>. Холст лежит поверх сцены ремонта, 1 единица = 1 единица сцены (420×560).
// Рисуется только пока гайковёрт на экране. Один холст на всю игру: лишние 3D-холсты телефон отбирает.
window.ImpactGun = (() => {
  const W = 420, H = 560, FOV = 26, DIST = H / 2 / Math.tan(FOV / 2 * Math.PI / 180);
  const YAW = .74, PITCH = .3;                  // как держат: зад гайковёрта к игроку и вбок, рукоять вниз
  let threeP = null, one = null;
  function three() {
    if (window.THREE) return Promise.resolve();
    return threeP || (threeP = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = Assets.url("vendor/three.min.js"); s.onload = res; s.onerror = () => { threeP = null; rej(new Error("3D не загрузился")); };
      document.head.appendChild(s);
    }));
  }

  // Свет мастерской: длинные лампы сверху и по бокам — от них блики на металле
  function studio(R) {
    const s = new THREE.Scene(), add = (c, k, w, h, x, y, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({color: new THREE.Color(c).multiplyScalar(k), side: 2}));
      m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
    };
    s.add(new THREE.Mesh(new THREE.SphereGeometry(20, 16, 12), new THREE.MeshBasicMaterial({color: 0x23262d, side: 1})));
    add(0xffffff, 9, 14, 2.2, 0, 9, 3); add(0xffffff, 6, 2, 11, -10, 3, 4); add(0xdfe9ff, 4, 2.4, 9, 10, 1, 6); add(0xffc98a, 2.4, 9, 3, 2, -8, 6); add(0xffffff, 3, 5, 5, -2, 3, 12);
    const p = new THREE.PMREMGenerator(R), t = p.fromScene(s, .025).texture; p.dispose();
    return t;
  }

  const lathe = (pts, seg = 48) => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg); g.rotateX(Math.PI / 2); return g; };   // ось детали — z
  function label(text, sub) {
    const c = document.createElement("canvas"); c.width = 512; c.height = 256;
    const x = c.getContext("2d");
    x.fillStyle = "#15171b"; x.fillRect(0, 0, 512, 256);
    x.fillStyle = "#ff9f32"; x.fillRect(0, 0, 512, 12); x.fillRect(0, 244, 512, 12);
    x.save(); x.beginPath(); x.rect(0, 12, 512, 232); x.clip(); x.globalAlpha = .16; for (let i = -2; i < 9; i++) { x.beginPath(); x.moveTo(i * 74, 244); x.lineTo(i * 74 + 120, 12); x.lineTo(i * 74 + 150, 12); x.lineTo(i * 74 + 30, 244); x.fill(); } x.restore();
    x.fillStyle = "#fff"; x.textAlign = "center"; x.font = "italic 900 84px Inter,Montserrat,Arial,sans-serif"; x.fillText(text, 256, 132, 470);
    x.fillStyle = "#ffb454"; x.font = "800 50px Inter,Montserrat,Arial,sans-serif"; x.fillText(sub, 256, 204, 440);
    const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
    return t;
  }

  // Модель: носик в нуле, корпус уходит по +z, рукоять вниз
  function model() {
    const M = o => { const m = new THREE.MeshStandardMaterial(o); m.color.convertSRGBToLinear(); return m; };
    const orange = M({color: 0xff8a14, roughness: .3, metalness: .05}), black = M({color: 0x24262b, roughness: .5, metalness: .1}), rubber = M({color: 0x17181b, roughness: .8}),
      alu = M({color: 0xc3c8ce, roughness: .33, metalness: 1}), steel = M({color: 0xe3e6ea, roughness: .17, metalness: 1}), dark = M({color: 0x5a5f68, roughness: .26, metalness: 1}),
      brass = M({color: 0xd9a441, roughness: .26, metalness: 1}), hole = M({color: 0x050506, roughness: 1});
    const g = new THREE.Group(), add = (geo, m, x = 0, y = 0, z = 0, to = g) => { const e = new THREE.Mesh(geo, m); e.position.set(x, y, z); to.add(e); return e; };
    // ---- головка и вал: крутятся ----
    const spin = new THREE.Group(); g.add(spin);
    const sock = new THREE.Group(); spin.add(sock);
    add(lathe([[9.4, 9], [9.4, 0], [13.4, 0], [14.4, 1.2], [14.4, 14], [13.5, 16], [13.5, 19], [14.4, 21], [14.4, 34], [13, 36], [0, 36]]), dark, 0, 0, 0, sock);
    add(lathe([[14.55, 23.5], [14.95, 24.2], [14.95, 29], [14.55, 29.7]]), orange, 0, 0, 0, sock);
    add(new THREE.CylinderGeometry(9.6, 9.6, .6, 6).rotateX(Math.PI / 2), hole, 0, 0, 8.6, sock);
    add(new THREE.CylinderGeometry(1.7, 1.7, 29.4, 12), hole, 0, 0, 31.8, sock).visible = false;
    for (let i = 0; i < 3; i++) { const b = add(new THREE.BoxGeometry(1.1, 3.4, 11), steel, 0, 0, 8, sock), a = i * 2.094; b.position.set(Math.cos(a) * 14.3, Math.sin(a) * 14.3, 8); b.rotation.z = a; }      // риски: видно, что крутится
    add(new THREE.CylinderGeometry(7.4, 7.4, 13, 28).rotateX(Math.PI / 2), steel, 0, 0, 41, spin);
    // ---- алюминиевый нос с ударным механизмом ----
    add(lathe([[8, 45], [15, 45], [17.5, 47], [18, 52], [20.5, 54], [26, 62], [30, 76], [31, 92], [31, 98]]), alu);
    add(lathe([[18.2, 47], [20.4, 48], [20.8, 53], [18.6, 55]]), rubber);
    for (const z of [82, 87]) add(new THREE.TorusGeometry(30.9, .7, 8, 48), dark, 0, 0, z);
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * Math.PI / 2; add(new THREE.CylinderGeometry(3.5, 3.5, 13, 16).rotateX(Math.PI / 2), alu, Math.cos(a) * 30, Math.sin(a) * 30, 91); add(new THREE.CylinderGeometry(2.4, 2.4, 1.5, 6).rotateX(Math.PI / 2), hole, Math.cos(a) * 30, Math.sin(a) * 30, 84.4); }
    const led = add(new THREE.TorusGeometry(22.6, 1.15, 10, 48), new THREE.MeshStandardMaterial({color: 0x222222, emissive: 0xfff1d2, emissiveIntensity: 1.3, roughness: .4}), 0, 0, 57.5);
    // ---- корпус мотора ----
    add(lathe([[30, 97], [34.5, 98.5], [35.5, 102], [35.5, 104], [34.4, 106]]), black);
    add(lathe([[34.2, 105], [35, 108], [35.4, 128], [35, 160], [33.6, 170]], 64), orange);
    add(lathe([[34, 167], [35.2, 169], [35.4, 178], [33.5, 184], [28, 188.5], [18, 190.5], [0, 191]], 64), black);
    for (let i = 0; i < 9; i++) add(new THREE.BoxGeometry(3.4, 3, 9), hole, 0, 0, 0).position.setFromCylindricalCoords(34.6, 0, 0);
    { const v = g.children.slice(-9); v.forEach((e, i) => { const a = (-60 + i * 15) * Math.PI / 180; e.position.set(Math.sin(a) * 34.6, Math.cos(a) * 34.6, 175); e.rotation.z = -a; }); }   // прорези сверху
    // регулятор силы сзади
    add(lathe([[0, 197.5], [11, 197.5], [12.6, 196], [12.8, 190]], 40), alu);
    const dial = add(new THREE.BoxGeometry(3, 19, 4), black, 0, 0, 198.5); dial.rotation.z = -.5;
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * Math.PI / 2; add(new THREE.CylinderGeometry(3.2, 3.2, 3, 16).rotateX(Math.PI / 2), steel, Math.cos(a) * 23.5, Math.sin(a) * 23.5, 189.6); add(new THREE.CylinderGeometry(1.7, 1.7, .5, 6).rotateX(Math.PI / 2), hole, Math.cos(a) * 23.5, Math.sin(a) * 23.5, 191.2); }
    // наклейки по бокам: дуга корпуса, чтобы лежали ровно
    const tex = label("ПЕРЕКУП", "1200 Н·м"), decal = side => {
      const nA = 14, L0 = 111, L1 = 163, half = .5, r = 35.75, p = [], uv = [], ix = [];
      for (let i = 0; i <= nA; i++) for (let j = 0; j < 2; j++) { const a = -half + 2 * half * i / nA; p.push(side * Math.cos(a) * r, Math.sin(a) * r, j ? L1 : L0); uv.push(side > 0 ? 1 - j : j, i / nA); }
      for (let i = 0; i < nA; i++) { const a = i * 2; side > 0 ? ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) : ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      const q = new THREE.BufferGeometry(); q.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); q.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); q.setIndex(ix); q.computeVertexNormals();
      add(q, M({map: tex, roughness: .42}));
    };
    decal(1); decal(-1);
    // ---- рукоять: гладкое тело по сечениям [y, центр z, полуширина по z, полуширина по x] ----
    const S = pts => { const s = new THREE.Shape(); s.moveTo(...pts[0]); pts.slice(1).forEach(p => p.length === 2 ? s.lineTo(...p) : s.bezierCurveTo(...p)); return s; };
    const loft = (rows, m, {step = 2, grow = 0, rib = null, caps = true} = {}) => {
      const c = new THREE.CatmullRomCurve3(rows.map(r => new THREE.Vector3(r[1], r[0], r[2])), false, "catmullrom", .5), n = Math.max(8, Math.round(Math.abs(rows[0][0] - rows[rows.length - 1][0]) / step)), seg = 40, p = [], ix = [];
      const wide = y => { for (let i = 1; i < rows.length; i++) if (y >= rows[i][0]) { const k = (rows[i - 1][0] - y) / (rows[i - 1][0] - rows[i][0]), e = k * k * (3 - 2 * k); return rows[i - 1][3] + (rows[i][3] - rows[i - 1][3]) * e; } return rows[rows.length - 1][3]; };
      for (let i = 0; i <= n; i++) {
        const v = c.getPoint(i / n), end = Math.min(i, n - i), b = caps ? [3, 1.2, .3][end] || 0 : 0, rz = v.z + grow - b, rx = wide(v.y) + grow - b;
        for (let j = 0; j < seg; j++) { const a = j / seg * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a), f = z => Math.sign(z) * Math.abs(z) ** .76, k = rib ? 1 + rib(v.y, sn) : 1; p.push(f(cs) * rx * k, v.y, v.x + f(sn) * rz * k); }
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) { const a = i * seg + j, d = i * seg + (j + 1) % seg; ix.push(a, d, a + seg, d, d + seg, a + seg); }
      if (caps) for (const i of [0, n]) { const c0 = p.length / 3, v = c.getPoint(i / n); p.push(0, v.y, v.x); for (let j = 0; j < seg; j++) { const a = i * seg + j, d = i * seg + (j + 1) % seg; i ? ix.push(a, d, c0) : ix.push(d, a, c0); } }
      const q = new THREE.BufferGeometry(); q.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); q.setIndex(ix); q.computeVertexNormals(); return add(q, m);
    };
    const GRIP = [[-20, 141, 27, 17], [-34, 142, 24, 16.5], [-46, 147, 17, 15.5], [-60, 152, 14.6, 15.2], [-80, 156, 15, 15.6], [-100, 160, 15.6, 15.8], [-118, 164, 16.4, 16], [-132, 167, 18, 16.6]];
    loft(GRIP, black);
    loft(GRIP.slice(3, 7), rubber, {step: .7, grow: 1.3, rib: (y, sn) => sn > -.35 ? .022 * Math.max(0, Math.sin(y * .9)) : 0});
    loft([[-122, 165, 18.6, 17.6], [-129, 166.4, 19.4, 18.2], [-140, 168, 18.4, 17.4]], orange, {step: 1});
    // курок
    const trig = new THREE.Group(); g.add(trig);
    { const q = new THREE.ExtrudeGeometry(S([[134, -45], [144, -45], [146, -72], [135, -74], [129, -68, 131, -58, 126, -49], [127, -46, 130, -45, 134, -45]]), {depth: 10, bevelEnabled: true, bevelSize: 1.6, bevelThickness: 1.6, bevelSegments: 4, curveSegments: 14}); q.translate(0, 0, -5); q.rotateY(-Math.PI / 2); add(q, orange, 0, 0, 0, trig); }
    // переключатель «откручивать / закручивать»
    const lever = add(new THREE.CylinderGeometry(3.8, 3.8, 40, 20), steel, 0, -41, 150); lever.rotation.z = Math.PI / 2;
    // штуцер и шланг
    const tail = new THREE.Vector3(0, -143, 165);
    add(new THREE.CylinderGeometry(6.4, 6.4, 7, 6), brass, 0, -145, 165.5); add(new THREE.CylinderGeometry(5, 5, 10, 20), steel, 0, -152, 166.5);
    add(new THREE.CylinderGeometry(7, 7, 13, 24), brass, 0, -161, 167.5); add(new THREE.CylinderGeometry(7.5, 7.5, 2.2, 24), steel, 0, -158, 167.2);
    const curve = new THREE.CatmullRomCurve3([[0, -165, 168], [0, -190, 171], [-6, -240, 172], [10, -310, 160], [40, -420, 120], [60, -640, 60]].map(p => new THREE.Vector3(...p)));
    const hose = add(new THREE.TubeGeometry(curve, 60, 5.4, 12), M({color: 0xc92a22, roughness: .42}));
    return {g, spin, sock, trig, led, hose, tail};
  }

  function dot(inner, outer) {
    const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"), q = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    q.addColorStop(0, inner); q.addColorStop(1, outer); x.fillStyle = q; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
  }

  function build() {
    const cv = document.createElement("canvas"); cv.className = "rp-gun";
    const R = new THREE.WebGLRenderer({canvas: cv, alpha: true, antialias: true, powerPreference: "low-power"});
    R.outputEncoding = THREE.sRGBEncoding; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.12; R.setClearColor(0, 0);
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(FOV, W / H, 60, 2600);
    cam.position.z = DIST; scene.environment = studio(R);
    const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(-.5, 1, .9); scene.add(key);
    const m = model(), hold = new THREE.Group(); hold.add(m.g); scene.add(hold);
    const shade = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({map: dot("rgba(0,0,0,.6)", "rgba(0,0,0,0)"), transparent: true, depthWrite: false})); shade.renderOrder = -1; scene.add(shade);
    // воздух из рукояти и крошка из-под болта
    const air = dot("rgba(255,255,255,.5)", "rgba(255,255,255,0)"), hot = dot("rgba(255,214,140,1)", "rgba(255,110,20,0)"), rust = dot("rgba(120,66,30,1)", "rgba(120,66,30,0)");
    const pool = Array.from({length: 54}, () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({map: air, transparent: true, depthWrite: false})); s.visible = false; s.v = new THREE.Vector3(); s.life = 0; scene.add(s); return s; });
    let nextP = 0;
    const emit = (kind, p, v, life, size) => { const s = pool[nextP++ % pool.length]; s.material.map = kind === "air" ? air : kind === "hot" ? hot : rust; s.kind = kind; s.position.copy(p); s.v.copy(v); s.life = s.max = life; s.size = size; s.visible = true; };

    const st = {x: 0, y: 0, lift: 400, tx: 0, ty: 0, tl: 400, side: 1, yaw: YAW, mode: "idle", dir: -1, w: 0, hit: 0, pull: 0, on: false, raf: 0, last: 0, leaveT: 0, ph: 0, puff: 0, size: 17, wait: []};
    const q3 = new THREE.Vector3(), v3 = new THREE.Vector3(), rnd = a => (Math.random() - .5) * 2 * a;
    function size() {
      const w = cv.clientWidth || 300, dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== Math.round(w * dpr)) { R.setPixelRatio(dpr); R.setSize(w, w * H / W, false); }
    }
    function pose(dt) {
      const near = 1 - Math.exp(-dt / 38), soft = 1 - Math.exp(-dt / 70);
      st.x += (st.tx - st.x) * near; st.y += (st.ty - st.y) * near; st.lift += (st.tl - st.lift) * near; st.yaw += (st.side * YAW - st.yaw) * soft;
      const work = st.mode !== "idle", want = st.mode === "run" ? .052 : st.mode === "hit" ? .013 : 0;
      st.w += (want - st.w) * (1 - Math.exp(-dt / (work ? 45 : 130))); st.pull += ((work ? 1 : 0) - st.pull) * (1 - Math.exp(-dt / 28));
      st.ph += dt; m.spin.rotation.z -= st.dir * st.w * dt;
      let kick = 0, jx = 0, jy = 0, jr = 0;
      if (st.mode === "hit") { const k = (st.ph % 46) / 46; kick = Math.exp(-k * 5) * 5; jx = rnd(1.5); jy = rnd(1.5); jr = Math.exp(-k * 4) * .035 * st.dir; if (k < .4) m.spin.rotation.z -= st.dir * .006 * dt; }
      else if (st.mode === "run") { jx = rnd(.5); jy = rnd(.5); kick = rnd(.4); }
      m.trig.position.z = st.pull * 4.5; m.led.material.emissiveIntensity = 1.2 + 2.6 * st.pull;
      hold.rotation.set(PITCH, st.yaw, jr, "YXZ"); m.g.position.z = st.lift + kick;
      hold.position.set(st.x - W / 2 + jx, H / 2 - st.y + jy, 2);
      const f = Math.max(0, 1 - st.lift / 300); shade.position.set(hold.position.x + st.side * 16, hold.position.y - 16, 0); shade.scale.set(120, 120, 1); shade.material.opacity = f * .55;
      // частицы
      if (work && (st.puff -= dt) < 0) {
        st.puff = 26; hold.updateMatrixWorld(true);
        q3.set(0, -132, 184); m.g.localToWorld(q3); emit("air", q3, v3.set(st.side * (.05 + Math.random() * .1), -.16 - Math.random() * .1, .05), 380, 16);
        if (st.mode === "hit" && st.lift < 14) for (let i = 0; i < 2; i++) { const a = Math.random() * 6.28, s = .07 + Math.random() * .16; q3.copy(hold.position); q3.x += Math.cos(a) * 13; q3.y += Math.sin(a) * 13; q3.z = 6; emit(Math.random() < .5 ? "hot" : "rust", q3, v3.set(Math.cos(a) * s, Math.sin(a) * s + .05, .04), 260, 5); }
      }
      for (const s of pool) if (s.visible) {
        s.life -= dt; if (s.life <= 0) { s.visible = false; continue; }
        const k = s.life / s.max; s.position.addScaledVector(s.v, dt);
        if (s.kind === "air") { s.scale.setScalar(s.size * (1 + 2.6 * (1 - k))); s.material.opacity = k * .55; } else { s.v.y -= .0007 * dt; s.scale.setScalar(s.size * (.4 + .6 * k)); s.material.opacity = k; }
      }
    }
    function frame(now) {
      st.raf = 0; if (!st.on) return;
      const dt = Math.min(48, now - st.last || 16); st.last = now;
      if (st.leaveT && now > st.leaveT) { st.leaveT = 0; st.tl = 520; st.tx = st.x + st.side * 150; st.ty = st.y + 60; st.bye = true; }
      pose(dt); size(); R.render(scene, cam);
      if (st.lift < 10 && Math.hypot(st.tx - st.x, st.ty - st.y) < 4 && st.wait.length) st.wait.splice(0).forEach(f => f());
      if (st.bye && st.lift > 480) { hide(); return; }
      st.raf = requestAnimationFrame(frame);
    }
    function wake() { st.on = true; st.bye = false; st.leaveT = 0; cv.style.opacity = 1; if (!st.raf) { st.last = performance.now(); st.raf = requestAnimationFrame(frame); } }
    function hide() { st.on = false; st.bye = false; if (st.raf) cancelAnimationFrame(st.raf); st.raf = 0; st.mode = "idle"; st.lift = st.tl = 400; pool.forEach(s => s.visible = false); cv.style.opacity = 0; st.wait.splice(0).forEach(f => f()); }
    const gun = {
      cv, scene, cam, R, m, hold, st, shade, pose, dead: false,
      attach(stage) { stage.appendChild(cv); hide(); size(); R.compile(scene, cam); },
      size(n) { st.size = n; const k = (n * .55 + 5) / 14.35; m.sock.scale.set(k, k, 1); },
      // подвести к болту; обещание — когда головка села
      to(x, y) {
        const side = x > 262 ? -1 : 1;
        if (!st.on || st.bye) { st.side = side; st.yaw = side * YAW; st.x = x + side * 60; st.y = y + 40; st.lift = 210; }
        st.side = side; st.tx = x; st.ty = y; st.tl = 0; wake();
        return Promise.race([new Promise(r => st.wait.push(r)), new Promise(r => setTimeout(r, 420))]);      // подвис кадр — не ждём
      },
      work(mode, dir) { st.mode = mode; if (dir) st.dir = dir; },
      off(ms = 750) { st.mode = "idle"; st.tl = 26; st.leaveT = performance.now() + ms; },
      // взял в руки: показать и дважды нажать курок
      show() { st.side = 1; st.yaw = YAW; st.x = 330; st.y = 420; st.lift = 330; st.tx = 168; st.ty = 250; st.tl = 60; wake(); },
      hide,
    };
    cv.addEventListener("webglcontextlost", () => { gun.dead = true; hide(); cv.remove(); one = null; }, {once: true});
    return gun;
  }

  async function open(stage) {
    await three();
    if (!one) one = build();
    one.attach(stage);
    return one;
  }
  return {open, three, build};
})();
