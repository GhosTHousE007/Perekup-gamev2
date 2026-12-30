// Пресс для номеров: 3D-сцена. Заготовка заезжает под пресс, барабаны крутят знаки, пресс бьёт, валик красит,
// готовый номер подлетает к игроку. Сцена ничего не решает: что напечатать, говорит сервер (см. plates.js).
//   const p = await Press3D.create(canvas); await p.run("А777АА 77", {onLock, onHit}); p.present("А777АА 77", tier)
window.Press3D = (() => {
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, k) => a + (b - a) * k;
    const E = {
        out: k => 1 - Math.pow(1 - k, 3), in: k => k * k * k, io: k => k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2, lin: k => k,
        back: k => { const c = 1.5; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); },
        spin: k => k < .22 ? 2.05 * k * k / .44 : 1 - Math.pow(1 - (k - .22) / .78, 2.6) * (1 - 2.05 * .11),
    };
    // цвета ступеней: рядовой … неприкасаемый
    const TIER = [0x8d98ab, 0x1fce7c, 0x2a86ff, 0x9a45ff, 0xffa200, 0xff2f1c, 0x19d9ff];

    function load3() {
        if (window.THREE) return Promise.resolve();
        if (!load3.p) load3.p = new Promise((res, rej) => {
            const s = document.createElement("script");
            s.src = window.Assets ? Assets.url("vendor/three.min.js") : "vendor/three.min.js";
            s.onload = res; s.onerror = () => { load3.p = null; rej(new Error("3D не загрузился")); };
            document.head.appendChild(s);
        });
        return load3.p;
    }

    // ---------- рисованные текстуры ----------
    const cv = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
    const rnd = (a, b) => a + Math.random() * (b - a);
    function worn(w, h, base, o = {}) {                       // крашеный металл: потёртости по краям, царапины
        const c = cv(w, h), x = c.getContext("2d");
        x.fillStyle = base; x.fillRect(0, 0, w, h);
        const g = x.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, "rgba(255,255,255,.16)"); g.addColorStop(.35, "rgba(255,255,255,0)"); g.addColorStop(1, "rgba(0,0,0,.34)");
        x.fillStyle = g; x.fillRect(0, 0, w, h);
        for (let i = 0; i < (o.n || 60); i++) {
            x.strokeStyle = `rgba(${Math.random() < .5 ? "255,255,255" : "0,0,0"},${rnd(.03, .13)})`; x.lineWidth = rnd(.5, 1.6);
            const X = rnd(0, w), Y = rnd(0, h), a = rnd(-.25, .25); x.beginPath(); x.moveTo(X, Y); x.lineTo(X + Math.cos(a) * rnd(10, 90), Y + Math.sin(a) * 40); x.stroke();
        }
        for (let i = 0; i < (o.chips || 34); i++) {           // сколы до металла — у кромок
            const side = Math.random() < .5, X = side ? rnd(0, w) : (Math.random() < .5 ? rnd(0, 10) : w - rnd(0, 10)), Y = side ? (Math.random() < .5 ? rnd(0, 7) : h - rnd(0, 7)) : rnd(0, h);
            x.fillStyle = `rgba(${Math.random() < .6 ? "38,40,45" : "150,155,162"},${rnd(.35, .8)})`;
            x.beginPath(); x.ellipse(X, Y, rnd(1.5, 9), rnd(1, 4), rnd(0, 3), 0, 7); x.fill();
        }
        if (o.draw) o.draw(x, w, h);
        return c;
    }
    function hazard(w, h, step = 44) {
        return worn(w, h, "#f2b705", { n: 40, draw: (x) => {
            x.save(); x.globalCompositeOperation = "source-over"; x.fillStyle = "rgba(20,20,22,.94)";
            for (let i = -h; i < w + h; i += step * 2) { x.beginPath(); x.moveTo(i, h); x.lineTo(i + h, 0); x.lineTo(i + h + step, 0); x.lineTo(i + step, h); x.closePath(); x.fill(); }
            const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "rgba(255,255,255,.18)"); g.addColorStop(1, "rgba(0,0,0,.4)"); x.fillStyle = g; x.fillRect(0, 0, w, h); x.restore();
        } });
    }
    function backdrop() {                                     // цех за прессом: не в фокусе
        const w = 512, h = 512, c = cv(w, h), x = c.getContext("2d");
        const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#1a2130"); g.addColorStop(.55, "#12151d"); g.addColorStop(1, "#08090c");
        x.fillStyle = g; x.fillRect(0, 0, w, h);
        const soft = (X, Y, r, col, a) => { const q = x.createRadialGradient(X, Y, 0, X, Y, r); q.addColorStop(0, col.replace("A", a)); q.addColorStop(1, col.replace("A", 0)); x.fillStyle = q; x.fillRect(X - r, Y - r, r * 2, r * 2); };
        for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) soft(72 + i * 34, 96 + j * 40, 26, "rgba(120,160,215,A)", .34);   // окно цеха
        soft(400, 120, 130, "rgba(255,170,80,A)", .30); soft(400, 120, 40, "rgba(255,225,180,A)", .55);
        soft(150, 330, 90, "rgba(255,120,60,A)", .10); soft(330, 260, 26, "rgba(90,220,160,A)", .35); soft(300, 286, 14, "rgba(255,80,70,A)", .5);
        for (let i = 0; i < 9; i++) soft(rnd(0, w), rnd(60, 380), rnd(8, 20), "rgba(255,190,110,A)", rnd(.06, .2));
        return c;
    }
    function dot(size, stops) {
        const c = cv(size, size), x = c.getContext("2d"), g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        stops.forEach(([k, col]) => g.addColorStop(k, col)); x.fillStyle = g; x.fillRect(0, 0, size, size); return c;
    }

    // Лента барабана: знаки по кругу. Вправо по картинке — вверх по барабану
    const PITCH = .98;                                        // шаг знака по окружности
    function strip(list, wide) {
        const P = 128, Q = Math.round(P * wide / PITCH), c = cv(P * list.length, Q), x = c.getContext("2d");
        const g = x.createLinearGradient(0, 0, 0, Q);
        g.addColorStop(0, "#0a0b0d"); g.addColorStop(.12, "#24272d"); g.addColorStop(.5, "#30343c"); g.addColorStop(.88, "#24272d"); g.addColorStop(1, "#0a0b0d");
        x.fillStyle = g; x.fillRect(0, 0, c.width, Q);
        list.forEach((it, i) => {
            x.fillStyle = "rgba(0,0,0,.55)"; x.fillRect(i * P - 1.5, 0, 3, Q);
            if (!it) return;
            x.save(); x.translate((i + .5) * P, Q / 2); x.rotate(Math.PI / 2); x.scale(P / PITCH / 100, P / PITCH / 100);
            const n = it.ch.length, h = it.h, ws = [...it.ch].map(ch => Plate.widthOf(ch) * h / 100), sum = ws.reduce((a, b) => a + b, 0) + (n - 1) * 5;
            let l = -sum / 2;
            [...it.ch].forEach((ch, k) => {
                const cell = { ch, set: it.set, cx: l + ws[k] / 2, base: h / 2, h, w: ws[k] }; l += ws[k] + 5;
                x.strokeStyle = "rgba(0,0,0,.8)"; x.save(); x.translate(1.4, 1.8); Plate.glyph(x, cell, 1.5); x.restore();
                x.strokeStyle = "#fff6e2"; Plate.glyph(x, cell, .6);
            });
            x.restore();
        });
        return c;
    }

    async function create(canvas, opts = {}) {
        await load3();
        const T = window.THREE, low = !!opts.low;
        const R = new T.WebGLRenderer({ canvas, antialias: !low, alpha: false, powerPreference: "high-performance" });
        R.outputEncoding = T.sRGBEncoding; R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = .92;
        R.shadowMap.enabled = !low; R.shadowMap.type = T.PCFSoftShadowMap; R.localClippingEnabled = true; R.setClearColor(0x0b0c10, 1);
        const maxA = Math.min(8, R.capabilities.getMaxAnisotropy()), junk = [];
        const keep = o => { junk.push(o); return o; };
        const tex = (c, srgb = true) => { const t = keep(new T.CanvasTexture(c)); if (srgb) t.encoding = T.sRGBEncoding; t.anisotropy = maxA; return t; };

        const scene = new T.Scene(), cam = new T.PerspectiveCamera(26, 1.1, .1, 60);
        // ---------- отражения: комнатка со световыми панелями ----------
        {
            const es = new T.Scene(), pm = new T.PMREMGenerator(R);
            const box = new T.Mesh(new T.BoxGeometry(20, 12, 20), new T.MeshBasicMaterial({ color: 0x14171d, side: T.BackSide })); es.add(box);
            const lamp = (w, h, col, k, x, y, z) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(col).multiplyScalar(k), side: T.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); es.add(m); };
            lamp(9, 3, 0xfff1dc, 9, 0, 5.6, 3); lamp(2, 7, 0x9fc4ff, 5, -8, 1, 4); lamp(2, 7, 0xffa14a, 5, 8, 1, 3); lamp(8, 1, 0xffffff, 3, 0, 1.5, 9);
            scene.environment = keep(pm.fromScene(es, .03)).texture; pm.dispose();
            es.traverse(o => { if (o.geometry) { o.geometry.dispose(); o.material.dispose(); } });
        }
        // ---------- свет ----------
        const hemi = new T.HemisphereLight(0x9db4d8, 0x1a120c, .35); scene.add(hemi);
        const key = new T.SpotLight(0xfff0da, 1.5, 40, .52, .5, 1.1); key.position.set(-4.2, 8.5, 9.5); key.target.position.set(0, .2, 0); scene.add(key, key.target);
        if (!low) { key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -.0006; key.shadow.radius = 5; key.shadow.camera.near = 4; key.shadow.camera.far = 22; }
        const warm = new T.PointLight(0xff8a2a, .8, 14, 1.8); warm.position.set(4.4, 2.2, 3.4); scene.add(warm);
        const mood = new T.PointLight(0xffffff, 0, 16, 1.5); mood.position.set(0, 1.6, 4.2); scene.add(mood);
        const flash = new T.PointLight(0xffd9a0, 0, 12, 1.6); flash.position.set(0, -.1, 2.6); scene.add(flash);

        // ---------- материалы ----------
        const std = o => keep(new T.MeshStandardMaterial(o));
        const M = {
            steel: std({ color: 0x8d949e, metalness: .95, roughness: .34 }), dark: std({ color: 0x1c1f25, metalness: .7, roughness: .55, envMapIntensity: .6 }), bed: std({ color: 0x3d4249, metalness: .85, roughness: .5, envMapIntensity: .5 }),
            frame: std({ map: tex(worn(256, 256, "#2b313b", { n: 90 })), metalness: .55, roughness: .52 }), chrome: std({ color: 0xdfe5ec, metalness: 1, roughness: .12 }),
            ram: std({ color: 0xd2570a, metalness: .3, roughness: .5, envMapIntensity: .6 }), rubber: std({ color: 0x141518, metalness: .1, roughness: .7 }),
            hazard: std({ map: tex(hazard(1024, 96)), metalness: .2, roughness: .6, envMapIntensity: .5 }),
        };
        const shade = m => { m.castShadow = m.receiveShadow = !low; return m; };
        const add = (g, m, x, y, z, to = scene) => { const o = shade(new T.Mesh(keep(g), m)); o.position.set(x, y, z); to.add(o); return o; };
        const rshape = (w, h, r) => { const s = new T.Shape(), l = -w / 2, t = -h / 2; s.moveTo(l + r, t); s.lineTo(l + w - r, t); s.quadraticCurveTo(l + w, t, l + w, t + r); s.lineTo(l + w, t + h - r); s.quadraticCurveTo(l + w, t + h, l + w - r, t + h); s.lineTo(l + r, t + h); s.quadraticCurveTo(l, t + h, l, t + h - r); s.lineTo(l, t + r); s.quadraticCurveTo(l, t, l + r, t); return s; };
        // брусок со снятой фаской; hole — окно насквозь; развёртка — вся лицевая грань в 0…1
        function bar(w, h, d, r = .08, b = .035, hole) {
            const s = rshape(w - b * 2, h - b * 2, r);
            if (hole) { const p = rshape(hole.w, hole.h, .06).getPoints(6).map(v => new T.Vector2(v.x + hole.x, v.y + hole.y)); s.holes.push(new T.Path(p.reverse())); }
            const g = new T.ExtrudeGeometry(s, { depth: d - b * 2, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 4 });
            g.translate(0, 0, -d / 2 + b);
            const p = g.attributes.position, uv = g.attributes.uv, n = g.attributes.normal;
            for (let i = 0; i < p.count; i++) Math.abs(n.getZ(i)) > .5 ? uv.setXY(i, p.getX(i) / w + .5, p.getY(i) / h + .5) : uv.setXY(i, (p.getZ(i) / d + .5) * .2, p.getY(i) / h + .5);
            return g;
        }

        // ---------- станина ----------
        const back = new T.Mesh(keep(new T.PlaneGeometry(22, 22)), keep(new T.MeshBasicMaterial({ map: tex(backdrop()), depthWrite: false }))); back.position.set(0, 1.6, -5); back.renderOrder = -2; scene.add(back);
        const glow = new T.Mesh(keep(new T.PlaneGeometry(15, 12)), keep(new T.MeshBasicMaterial({ map: tex(dot(256, [[0, "rgba(255,255,255,.9)"], [.35, "rgba(255,255,255,.32)"], [1, "rgba(255,255,255,0)"]])), transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false })));
        glow.position.set(0, .8, -2.6); glow.renderOrder = -1; scene.add(glow);
        const press = new T.Group(); scene.add(press);
        [-1, 1].forEach(s => {
            add(bar(.66, 6, 1.1), M.frame, s * 3.16, .7, -.35, press);
            add(new T.CylinderGeometry(.13, .13, 4.4, 20), M.chrome, s * 2.72, 1.2, -.2, press);
            for (let i = 0; i < 4; i++) { const b = add(new T.CylinderGeometry(.075, .075, .08, 6), M.steel, s * 3.16, -1.1 + i * 1.15, .24, press); b.rotation.x = Math.PI / 2; }
        });
        add(bar(7.1, 1.12, 1.5), M.frame, 0, 3.2, -.15, press);
        add(new T.CylinderGeometry(.42, .42, 2.3, 28), M.chrome, 0, 2.5, -.35, press);
        add(new T.CylinderGeometry(.6, .66, .5, 28), M.dark, 0, 2.55, -.35, press);
        // маячок на балке: загорается, когда вышел блатной
        const beacon = new T.Group(); beacon.position.set(2.62, 3.78, .05); press.add(beacon);
        add(new T.CylinderGeometry(.27, .31, .13, 24), M.dark, 0, 0, 0, beacon);
        const dome = add(new T.SphereGeometry(.23, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), std({ color: 0x1b5cff, metalness: 0, roughness: .12, transparent: true, opacity: .82, emissive: 0x0a3dff, emissiveIntensity: .12 }), 0, .06, 0, beacon); dome.scale.y = 1.25; dome.castShadow = false;
        const blue = new T.PointLight(0x2f6bff, 0, 14, 1.4); blue.position.set(2.62, 4, 1.4); scene.add(blue);
        const red = new T.PointLight(0xff2a2a, 0, 14, 1.4); red.position.set(-2.62, 3.4, 2.4); scene.add(red);
        const halo = new T.Sprite(keep(new T.SpriteMaterial({ map: tex(dot(128, [[0, "rgba(190,215,255,1)"], [.2, "rgba(70,130,255,.75)"], [1, "rgba(30,80,255,0)"]])), blending: T.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false }))); halo.scale.set(2.6, 2.6, 1); halo.position.set(2.62, 3.95, .5); scene.add(halo);

        // ---------- стол ----------
        const TILT = .74;                                     // пластина лежит на пюпитре: видно, что печатается
        const bed = new T.Group(); bed.position.set(0, -.62, .1); bed.rotation.x = -TILT; press.add(bed);
        add(bar(6.0, 1.9, .5, .1), M.dark, 0, 0, -.32, bed);
        add(bar(5.5, 1.38, .1, .06), M.bed, 0, 0, -.055, bed);
        [-1, 1].forEach(s => { for (let i = 0; i < 2; i++) { const r = add(new T.CylinderGeometry(.07, .07, 1.3, 14), M.chrome, s * (2.84 + i * .2), 0, .0, bed); } });
        add(bar(6.9, .62, 1.7, .08), M.hazard, 0, -1.86, .55, press);
        add(bar(6.9, .5, 2.2, .08), M.dark, 0, -2.42, .5, press);

        // ---------- ползун с барабанами ----------
        const ram = new T.Group(); press.add(ram);
        const UP = 1.42, DOWN = .1, FRONT = .74;
        ram.position.y = UP;
        const label = worn(1024, 300, "#e2600c", { n: 110, chips: 60, draw: (x, w, h) => {
            x.fillStyle = "rgba(18,16,14,.86)"; x.textBaseline = "middle"; x.font = "900 40px 'Arial Black', Impact, Arial, sans-serif"; x.textAlign = "left"; x.fillText("ПЕРЕКУП", 34, 34);
            x.font = "800 23px Arial, sans-serif"; x.fillText("ПРЕСС №1", 274, 36); x.textAlign = "right"; x.fillText("40 ТОНН", w - 34, 36);
            x.fillStyle = "rgba(255,240,215,.9)"; x.font = "800 21px Arial, sans-serif"; x.textAlign = "center"; x.fillText("БЕРЕГИ ПАЛЬЦЫ", w / 2 + 40, 36);
        } });
        const front = bar(5.42, 1.62, .16, .1, .03, { x: 0, y: -.13, w: 5.06, h: .98 });
        add(front, std({ map: tex(label), metalness: .28, roughness: .5, envMapIntensity: .55 }), 0, 0, FRONT - .08, ram);
        add(bar(5.42, 1.62, .9, .1), M.ram, 0, 0, FRONT - 1.0, ram).position.z = FRONT - 1.05;
        add(new T.PlaneGeometry(5.1, 1.05), keep(new T.MeshBasicMaterial({ color: 0x050607 })), 0, -.13, FRONT - .58, ram);
        const die = add(bar(5.3, .3, .9, .06), M.steel, 0, -.93, FRONT - .55, ram); die.rotation.x = 0;
        add(bar(5.42, .2, .2, .05), M.hazard, 0, -.86, FRONT - .02, ram);
        const lampIn = new T.PointLight(0xffc27a, 1.1, 5, 1.4); lampIn.position.set(0, -.1, FRONT + 1.3); ram.add(lampIn);

        // Кусок барабана в окне: сам не вращается, крутится картинка на нём
        function drumGeo(w, n) {
            const r = n * PITCH / (Math.PI * 2), A = Math.asin(Math.min(.95, .56 / r)), S = 16, pos = [], uv = [], nor = [], idx = [];
            for (let i = 0; i <= S; i++) { const a = lerp(-A, A, i / S); for (let k = 0; k < 2; k++) { pos.push((k - .5) * w, r * Math.sin(a), r * Math.cos(a) - r); nor.push(0, Math.sin(a), Math.cos(a)); uv.push(a / (Math.PI * 2), 1 - k); } }
            for (let i = 0; i < S; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
            const g = keep(new T.BufferGeometry()); g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
        }
        const drums = [], cage = new T.Group(); cage.position.set(0, -.13, FRONT - .13); ram.add(cage);
        function drumMat(t) {
            const m = new T.MeshStandardMaterial({ map: t, metalness: .2, roughness: .42, envMapIntensity: .55 }), u = { value: 0 };
            m.onBeforeCompile = s => {
                s.uniforms.uBlur = u;
                s.fragmentShader = "uniform float uBlur;\n" + s.fragmentShader.replace("#include <map_fragment>", `
                    vec4 sm = vec4(0.0); for (int i = 0; i < 9; i++) sm += texture2D(map, vUv + vec2((float(i) - 4.0) * uBlur, 0.0));
                    diffuseColor *= mapTexelToLinear(sm / 9.0);`);
            };
            m.userData.blur = u; return m;
        }
        const ABC = "АВЕКМНОРСТУХ", REGS = ["77", "99", "177", "78", "16", "23", "66", "52", "61", "26", "39", "93", "01", "95", "50", "116"];
        const REG = 6;                                        // барабан региона — последний
        const pick = s => s[Math.floor(Math.random() * s.length)];
        let own = "";                                         // свой регион: барабан стоит на нём и не крутится
        const sym = (d, k) => d.set === "d" ? { ch: String(k), set: "d", h: 78 } : d.set === "r" ? { ch: pick(REGS), set: "d", h: 52 } : { ch: ABC[k], set: "l", h: 64 };
        // Барабаны: буква, три цифры, две буквы и регион
        {
            const at = Plate.layout("А000АА 77").cells.map(c => ({ x: (c.cx - 260) / 100, set: c.set, h: c.h }));
            at.push({ x: 1.99, set: "r", h: 56 });
            at.forEach(c => {
                const wide = c.set === "r" ? .94 : c.set === "d" ? .52 : .56, n = c.set === "d" ? 10 : c.set === "r" ? 8 : 12;
                const d = { ...c, wide, n, off: Math.random(), list: [] };
                d.list = Array.from({ length: n }, (_, k) => sym(d, k));
                const t = new T.CanvasTexture(strip(d.list, wide)); t.encoding = T.sRGBEncoding; t.wrapS = T.RepeatWrapping; t.anisotropy = maxA;
                d.mesh = new T.Mesh(drumGeo(wide - .02, n), drumMat(t)); d.mesh.position.set(c.x, 0, 0); d.mesh.receiveShadow = !low; cage.add(d.mesh);
                d.off = (Math.floor(Math.random() * n) + .5) / n; t.offset.x = d.off;
                drums.push(d);
            });
            // перегородки между барабанами
            const edge = new Set(); drums.forEach(d => { edge.add((d.x - d.wide / 2).toFixed(2)); edge.add((d.x + d.wide / 2).toFixed(2)); });
            [...edge].forEach(x => { const m = new T.Mesh(new T.BoxGeometry(.05, 1.0, .22), M.steel); m.position.set(Number(x), 0, .02); cage.add(m); });
        }
        // На каком месте ленты нужный знак; если его там нет — подменяем самый дальний от окна
        function find(d, want) {
            let i = d.list.findIndex(s => s.ch === want);
            if (i < 0) {
                const now = Math.floor(((d.off % 1) + 1) % 1 * d.n);
                i = (now + Math.floor(d.n / 2)) % d.n;
                d.list[i] = { ch: want, set: "d", h: 52 };            // такое бывает только с регионом: их полторы сотни
                const old = d.mesh.material.map, t = new T.CanvasTexture(strip(d.list, d.wide));
                t.encoding = T.sRGBEncoding; t.wrapS = T.RepeatWrapping; t.anisotropy = maxA; t.offset.copy(old.offset);
                d.mesh.material.map = t; old.dispose();
            }
            return (i + .5) / d.n;
        }

        // ---------- пластина ----------
        const pl = new T.Group(); scene.add(pl);
        const plShape = rshape(5.2, 1.12, .1), plGeo = keep(new T.ExtrudeGeometry(plShape, { depth: .018, bevelEnabled: true, bevelThickness: .008, bevelSize: .008, bevelSegments: 1, curveSegments: 5 }));
        const plMat = std({ color: 0xc9ced4, metalness: .9, roughness: .35 });
        const body = shade(new T.Mesh(plGeo, plMat)); body.position.z = -.03; pl.add(body);
        const faceGeo = keep(new T.ShapeGeometry(plShape, 6)); { const p = faceGeo.attributes.position, uv = faceGeo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 5.2 + .5, p.getY(i) / 1.12 + .5); }
        const wipe = new T.Plane(new T.Vector3(-1, 0, 0), 9);           // краска видна слева от валика
        const phys = o => keep(new T.MeshPhysicalMaterial({ metalness: 0, roughness: .55, clearcoat: .3, clearcoatRoughness: .35, envMapIntensity: .32, ...o }));
        const matRaw = phys({}), matInk = phys({ clippingPlanes: [wipe] });
        const raw = new T.Mesh(faceGeo, matRaw), ink = new T.Mesh(faceGeo, matInk); raw.position.z = .001; ink.position.z = .004; raw.receiveShadow = !low; pl.add(raw, ink);
        const sheenMat = keep(new T.MeshBasicMaterial({ map: tex((() => { const c = cv(256, 16), x = c.getContext("2d"), g = x.createLinearGradient(0, 0, 256, 0); g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(.5, "rgba(255,255,255,1)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 256, 16); return c; })()), transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false }));
        const sheen = new T.Mesh(faceGeo, sheenMat); sheen.position.z = .008; sheenMat.map.wrapS = T.ClampToEdgeWrapping; pl.add(sheen);
        const veil = new T.Mesh(keep(new T.PlaneGeometry(16, 12)), keep(new T.MeshBasicMaterial({ color: 0x05060a, transparent: true, opacity: 0, depthWrite: false }))); veil.position.set(0, .8, 1.75); veil.renderOrder = 4; scene.add(veil);
        const aura = new T.Mesh(keep(new T.PlaneGeometry(9.6, 5.2)), keep(new T.MeshBasicMaterial({ map: glow.material.map, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false }))); aura.position.set(0, .62, 2.1); aura.renderOrder = 5; scene.add(aura);
        pl.traverse(o => { o.renderOrder = 6; }); sheen.renderOrder = 7;
        const HOME = { p: new T.Vector3(0, -.62, .1), r: -TILT }, SHOW = { p: new T.Vector3(0, .62, 3.1), r: -.02 };
        const place = (x = 0) => { pl.position.copy(HOME.p).add(new T.Vector3(x, .035 * Math.sin(TILT), .035)); pl.rotation.set(HOME.r, 0, 0); pl.scale.setScalar(1); };
        let faceKey = "";
        function relief(num, hide) {                          // рельеф: карта нормалей из высоты знаков
            const w = low ? 520 : 780, h = Math.round(w * 112 / 520), c = cv(w, h), x = c.getContext("2d"), L = Plate.layout(num);
            x.fillStyle = "#000"; x.fillRect(0, 0, w, h); x.scale(w / 520, w / 520);
            const all = [...L.cells.filter((_, i) => !(hide && hide.includes(i))), ...(hide && hide.includes("r") ? [] : L.reg)];
            [[5.2, .3], [3.4, .42], [1.8, .6], [.4, 1]].forEach(([e, a]) => { x.strokeStyle = `rgba(255,255,255,${a})`; all.forEach(k => Plate.glyph(x, k, e)); });
            const src = x.getImageData(0, 0, w, h), a = src.data, out = x.createImageData(w, h), b = out.data;
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
                const q = (j * w + i) * 4, L1 = a[(j * w + Math.max(0, i - 1)) * 4], R1 = a[(j * w + Math.min(w - 1, i + 1)) * 4], U = a[(Math.max(0, j - 1) * w + i) * 4], D = a[(Math.min(h - 1, j + 1) * w + i) * 4];
                b[q] = clamp(128 + (L1 - R1) * .55, 0, 255); b[q + 1] = clamp(128 - (U - D) * .55, 0, 255); b[q + 2] = 255; b[q + 3] = 255;
            }
            x.setTransform(1, 0, 0, 1, 0, 0); x.putImageData(out, 0, 0); return c;
        }
        const flat = (num, o) => { const c = cv(1040, 224), x = c.getContext("2d"); x.scale(2, 2); Plate.draw(x, num, o); return c; };
        const swap = (m, k, t) => { const old = m[k]; m[k] = t; if (old) old.dispose(); m.needsUpdate = true; };
        const mk = (c, srgb) => { const t = new T.CanvasTexture(c); if (srgb) t.encoding = T.sRGBEncoding; t.anisotropy = maxA; return t; };
        // stage: "blank" — чистая заготовка, "raw" — отбит, но не окрашен, "done"
        function face(num, stage, hide) {
            const key = `${num}|${stage}|${hide || ""}`;
            if (key === faceKey) return;
            faceKey = key;
            const none = [0, 1, 2, 3, 4, 5];
            if (stage === "blank") { swap(matRaw, "map", mk(flat(num, { hide: none, noReg: true }), true)); swap(matRaw, "normalMap", null); ink.visible = false; }
            else {
                const N = mk(relief(num, hide), false);
                swap(matRaw, "map", mk(flat(num, { paint: false, hide, noReg: hide && hide.includes("r") }), true)); swap(matRaw, "normalMap", N); matRaw.normalScale.set(1.5, 1.5);
                swap(matInk, "map", mk(flat(num, { hide, noReg: hide && hide.includes("r") }), true)); swap(matInk, "normalMap", mk(N.image, false)); matInk.normalScale.set(.9, .9);
                ink.visible = true; wipe.constant = stage === "done" ? 9 : -9;
            }
        }

        // ---------- валик с краской ----------
        const roll = new T.Group(); roll.visible = false; scene.add(roll);
        { const c = add(new T.CylinderGeometry(.17, .17, 1.24, 22), M.rubber, 0, 0, 0, roll); c.name = "c"; [-1, 1].forEach(s => add(new T.CylinderGeometry(.06, .06, .14, 12), M.chrome, 0, s * .68, 0, roll)); add(new T.BoxGeometry(.09, .5, .09), M.steel, 0, .95, 0, roll); }

        // ---------- искры, дым, волна ----------
        const NS = low ? 80 : 240, sp = { p: new Float32Array(NS * 3), v: new Float32Array(NS * 3), c: new Float32Array(NS * 3), l: new Float32Array(NS), i: 0 };
        const spGeo = keep(new T.BufferGeometry()); spGeo.setAttribute("position", new T.BufferAttribute(sp.p, 3)); spGeo.setAttribute("color", new T.BufferAttribute(sp.c, 3));
        const spMat = keep(new T.PointsMaterial({ size: .2, map: tex(dot(64, [[0, "#fff"], [.3, "rgba(255,255,255,.8)"], [1, "rgba(255,255,255,0)"]])), vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
        const sparks = new T.Points(spGeo, spMat); sparks.frustumCulled = false; scene.add(sparks);
        const hot = [[1, .86, .5], [1, .62, .2], [1, .95, .85], [1, .45, .12]];
        function burst(x, y, z, n, power, colr) {
            for (let k = 0; k < n; k++) {
                const i = sp.i = (sp.i + 1) % NS, a = Math.random() * Math.PI * 2, u = Math.random(), s = power * (.35 + Math.random());
                sp.p.set([x + rnd(-.12, .12), y, z], i * 3); sp.v.set([Math.cos(a) * s * (.4 + u), rnd(.2, 1.15) * s, Math.abs(Math.sin(a)) * s * .8], i * 3);
                sp.c.set(colr || pick(hot), i * 3); sp.l[i] = rnd(.35, .95);
            }
        }
        const puffs = Array.from({ length: low ? 3 : 7 }, () => { const s = new T.Sprite(keep(new T.SpriteMaterial({ map: puffTex(), transparent: true, opacity: 0, depthWrite: false, color: 0xb9c0cc }))); s.userData = { t: 9 }; scene.add(s); return s; });
        function puffTex() { return puffTex.t || (puffTex.t = tex(dot(128, [[0, "rgba(255,255,255,.55)"], [.5, "rgba(255,255,255,.2)"], [1, "rgba(255,255,255,0)"]]))); }
        const wave = new T.Mesh(keep(new T.RingGeometry(.955, 1, 64)), keep(new T.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }))); wave.position.set(0, -.55, .9); scene.add(wave);

        // ---------- время ----------
        let W = 1, H = 1, raf = 0, last = 0, alive = true, shake = 0, siren = 0, tierNow = 0, moodTo = 0, glowTo = 0, showing = false, tNow = 0, skipping = false, quiet = 0, lookY = .82;
        const tw = new Set();
        const tween = (d, f, e = E.out) => new Promise(res => { if (skipping || d <= 0) { f(1); return res(); } tw.add({ t: 0, d, f, e, res }); wake(); });
        const sleep = d => tween(d, () => {}, E.lin);
        function size() {
            const w = canvas.clientWidth || 390, h = canvas.clientHeight || 340;
            if (w === W && h === H) return;
            W = w; H = h; R.setPixelRatio(Math.min(low ? 1.25 : 2, window.devicePixelRatio || 1)); R.setSize(w, h, false);
            cam.aspect = w / h;
            // по ширине всегда влезает станок целиком, а по высоте — сколько есть
            const half = 3.52, dist = 13.2; cam.fov = 2 * Math.atan(half / cam.aspect / dist) * 180 / Math.PI; cam.position.set(0, 1.35, dist); cam.updateProjectionMatrix();
            lookY = .84 + clamp((1.12 - cam.aspect) * 1.2, -.5, 1); SHOW.p.y = seat();
            wake();
        }
        // Где держать готовый номер: px от верха холста до его середины. Место под табло и чек знает экран, а не сцена
        let viewPx = 0;
        const seat = () => 1.35 + (13.2 - SHOW.p.z) * ((lookY - 1.35) / 13.2 + (.5 - (viewPx || H * .57) / H) * H / (W / 2) * 3.52 / 13.2);
        function showAt(px) { viewPx = px; size(); const a = SHOW.p.y, b = seat(); if (showing) tween(260, k => { SHOW.p.y = lerp(a, b, k); }, E.io); else SHOW.p.y = b; }
        function step(now) {
            raf = 0;
            if (!alive) return;
            const dt = Math.min(.05, (now - last) / 1000 || .016); last = now; tNow += dt;
            if (guest) { guest(dt); wake(); return; }         // на холсте идёт большая сцена (blat3d.js)
            size();
            for (const t of [...tw]) { t.t += dt * 1000; const k = Math.min(1, t.t / t.d); t.f(t.e(k), k); if (k >= 1) { tw.delete(t); t.res(); } }
            // искры
            let live = false;
            for (let i = 0; i < NS; i++) if (sp.l[i] > 0) { live = true; sp.l[i] -= dt; const q = i * 3; sp.v[q + 1] -= 9.5 * dt; sp.p[q] += sp.v[q] * dt; sp.p[q + 1] += sp.v[q + 1] * dt; sp.p[q + 2] += sp.v[q + 2] * dt; if (sp.p[q + 1] < -1.5) { sp.v[q + 1] *= -.35; sp.p[q + 1] = -1.5; } const f = Math.min(1, dt * 1.8); sp.c[q] *= 1 - f; sp.c[q + 1] *= 1 - f * 1.4; sp.c[q + 2] *= 1 - f * 1.7; if (sp.l[i] <= 0) sp.p[q + 1] = -99; }
            if (live) { spGeo.attributes.position.needsUpdate = spGeo.attributes.color.needsUpdate = true; }
            puffs.forEach(s => { const u = s.userData; if (u.t < 1) { u.t += dt * 1.15; s.position.x += u.vx * dt; s.position.y += u.vy * dt; s.scale.setScalar(lerp(.5, 2.5, E.out(Math.min(1, u.t)))); s.material.opacity = Math.max(0, .34 * (1 - u.t)); live = true; } });
            flash.intensity *= Math.pow(.0009, dt);
            shake *= Math.pow(.002, dt);
            mood.intensity += (moodTo - mood.intensity) * Math.min(1, dt * 7); glow.material.opacity += (glowTo - glow.material.opacity) * Math.min(1, dt * 6);
            aura.position.y = SHOW.p.y; veil.material.opacity += ((showing ? .8 : 0) - veil.material.opacity) * Math.min(1, dt * 7); aura.material.opacity += ((showing ? glowTo * 1.35 : 0) - aura.material.opacity) * Math.min(1, dt * 6);
            if (siren > 0) {                                  // мигалка: синий и красный по очереди
                siren -= dt; const f = Math.min(1, siren * 1.4), p = tNow * 9, b = Math.max(0, Math.sin(p)), r = Math.max(0, -Math.sin(p));
                blue.intensity = 5.5 * b * f; red.intensity = 4.2 * r * f; halo.material.opacity = b * f; dome.material.emissiveIntensity = .12 + 3 * b * f; live = true;
                if (siren <= 0) { blue.intensity = red.intensity = 0; halo.material.opacity = 0; dome.material.emissiveIntensity = .12; }
            }
            if (showing) {                                    // готовый номер чуть покачивается и ловит свет
                const a = Math.min(1, quiet / .6); quiet += dt;
                pl.rotation.y = Math.sin(tNow * 1.1) * .13 * a; pl.rotation.x = SHOW.r + Math.sin(tNow * .8) * .045 * a; pl.position.y = SHOW.p.y + Math.sin(tNow * 1.3) * .035 * a;
                const cyc = quiet % (tierNow >= 3 ? 2.2 : 3.6); sheenMat.opacity = cyc < .75 ? .55 * Math.sin(cyc / .75 * Math.PI) : 0; sheenMat.map.offset.x = lerp(1.1, -1.1, clamp(cyc / .75, 0, 1)); sheenMat.map.repeat.x = 1.4;
            } else sheenMat.opacity = 0;
            const q = shake; cam.position.x = Math.sin(tNow * 71) * .09 * q; cam.lookAt(Math.sin(tNow * 63) * .05 * q, lookY + Math.sin(tNow * 87) * .11 * q, 0);
            R.render(scene, cam);
            // ничего не происходит — не греем телефон
            const idle = !tw.size && !live && siren <= 0 && flash.intensity < .01 && shake < .004 && Math.abs(moodTo - mood.intensity) < .01 && Math.abs(glowTo - glow.material.opacity) < .004;
            if (!idle || (showing && quiet < 14)) wake();
        }
        function wake() { if (alive && !raf && !document.hidden) { if (performance.now() - last > 200) last = performance.now(); raf = requestAnimationFrame(step); } }

        // ---------- что умеет сцена ----------
        function setTier(t, k = 1) {
            tierNow = t; const c = new T.Color(TIER[t]);
            mood.color.copy(c); glow.material.color.copy(c); aura.material.color.copy(c);
            moodTo = [.2, .5, .65, .8, .95, 1.1, 1.2][t] * k; glowTo = [.1, .24, .34, .44, .56, .66, .74][t] * k; wake();
        }
        function calm() { moodTo = 0; glowTo = 0; siren = Math.min(siren, .3); wake(); }
        async function feed(num) {                            // чистая заготовка заезжает слева
            showing = false; face(num, "blank"); place(-7);
            await tween(330, k => place(lerp(-7, 0, k)), E.out);
            shake = Math.max(shake, .12);
        }
        async function spin(targets, o = {}) {                // targets — знаки по барабанам; встают слева направо
            const slow = o.slow || [];
            return Promise.all(drums.map((d, i) => {
                if (i === REG && own && own === targets[i]) { if (o.onLock) o.onLock(i, own); return null; }
                const to = find(d, targets[i]), from = ((d.off % 1) + 1) % 1, turns = 2 + i * .55 + (slow.includes(i) ? 2 : 0);
                const end = Math.ceil(from + turns) + to, dur = 520 + i * (o.gap || 130) + (slow.includes(i) ? 900 : 0), t = d.mesh.material, u = t.userData.blur;
                let was = from;
                return tween(dur, k => { d.off = from + (end - from) * k; t.map.offset.x = d.off; u.value = clamp(Math.abs(d.off - was) * .16, 0, .035); was = d.off; }, E.spin)
                    .then(() => { u.value = 0; d.off = end % 1; t.map.offset.x = d.off; shake = Math.max(shake, .07); if (o.onLock) o.onLock(i, targets[i]); wake(); });
            }));
        }
        async function slam(o = {}) {                         // удар
            await tween(120, k => { ram.position.y = lerp(UP, UP + .16, k); });
            await tween(o.fast ? 80 : 105, k => { ram.position.y = lerp(UP + .16, DOWN, k); }, E.in);
            if (o.onHit) o.onHit();
            if (!skipping) {
                shake = o.power || 1; flash.intensity = 7;
                [-2.55, 2.55].forEach(x => burst(x, -.62, .95, low ? 22 : 64, 4.6)); burst(0, -.95, 1.35, low ? 14 : 48, 3.8);
                puffs.forEach((s, i) => { s.position.set(rnd(-2.4, 2.4), -.9, 1.2); s.userData = { t: rnd(0, .15), vx: (i % 2 ? 1 : -1) * rnd(.3, 1.4), vy: rnd(.2, .8) }; });
                tween(420, k => { wave.scale.setScalar(lerp(.6, 5.2, k)); wave.material.opacity = .3 * (1 - k) * (1 - k); });
            }
            await sleep(o.fast ? 50 : 110);
        }
        const lift = (d = 260) => tween(d, k => { ram.position.y = lerp(DOWN, UP, k); }, E.io);
        async function paint(d = 380) {                       // валик проходит по пластине
            roll.visible = true; const c = roll.getObjectByName("c"), n = new T.Vector3(0, Math.sin(TILT), Math.cos(TILT));
            roll.rotation.x = -TILT;
            await tween(d, k => {
                const x = lerp(-3.3, 3.3, k); roll.position.set(x, HOME.p.y, HOME.p.z).addScaledVector(n, .21); c.rotation.y = x * 5; wipe.constant = x;
            }, E.io);
            roll.visible = false; wipe.constant = 9;
        }
        async function fly(d = 420) {
            const p0 = pl.position.clone(), r0 = pl.rotation.x; quiet = 0;
            await tween(d, k => { pl.position.lerpVectors(p0, SHOW.p, k); pl.position.y += Math.sin(k * Math.PI) * .25; pl.rotation.x = lerp(r0, SHOW.r, k); }, E.io);
            showing = true; quiet = 0; wake();
        }
        const targets = num => { const p = Plate.parse(num); return [p.l[0], ...p.d, p.l[1], p.l[2], p.reg]; };
        // Свой регион встаёт на барабан заранее; пусто — регион выпадет сам
        function region(code) {
            own = code || ""; if (!own) return;
            const d = drums[REG], to = find(d, own), from = ((d.off % 1) + 1) % 1, end = Math.ceil(from + 1) + to, t = d.mesh.material;
            tween(620, k => { d.off = from + (end - from) * k; t.map.offset.x = d.off; }, E.spin).then(() => { d.off = end % 1; t.map.offset.x = d.off; shake = Math.max(shake, .07); wake(); });
            wake();
        }

        // Напечатать номер от начала до конца. o: {onLock(i, знак), onHit, onPaint, onShow, slow: [барабаны, которым покрутиться дольше], quick}
        async function run(num, o = {}) {
            skipping = false; calm();
            const q = !!o.quick;
            ram.position.y = UP;
            if (o.onFeed) o.onFeed();
            const feeding = feed(num), rolling = spin(targets(num), { onLock: o.onLock, slow: o.slow, gap: q ? 45 : 130 });
            await feeding; await rolling;
            await sleep(q ? 30 : 120);
            await slam({ onHit: () => { face(num, "raw"); wipe.constant = -9; if (o.onHit) o.onHit(); }, fast: q });
            if (o.grand) { skipping = false; return; }        // дальше — сцена на весь экран
            const up = lift(q ? 170 : 260);
            await sleep(q ? 40 : 120);
            if (o.onPaint) o.onPaint();
            await paint(q ? 190 : 360); face(num, "done");
            await up;
            if (o.onShow) o.onShow();
            await fly(q ? 240 : 400);
            skipping = false;
        }
        // Перебить один знак: номер ложится обратно, крутится один барабан, удар — и снова к игроку
        async function rehit(num, cell, o = {}) {
            skipping = false; showing = false; calm();
            const t = targets(num), p0 = pl.position.clone(), r = [pl.rotation.x, pl.rotation.y];
            drums.forEach((d, i) => { if (i !== cell) { d.off = find(d, t[i]); d.mesh.material.map.offset.x = d.off; } });
            place(); const p1 = pl.position.clone(); pl.position.copy(p0);
            if (o.onFeed) o.onFeed();
            await tween(300, k => { pl.position.lerpVectors(p0, p1, k); pl.rotation.set(lerp(r[0], HOME.r, k), lerp(r[1], 0, k), 0); }, E.io);
            const d = drums[cell], to = find(d, t[cell]), from = ((d.off % 1) + 1) % 1, end = Math.ceil(from + 5) + to, m = d.mesh.material; let was = from;
            await tween(1500, k => { d.off = from + (end - from) * k; m.map.offset.x = d.off; m.userData.blur.value = clamp(Math.abs(d.off - was) * .16, 0, .035); was = d.off; if (o.onTick) o.onTick(k); }, E.spin);
            m.userData.blur.value = 0; if (o.onLock) o.onLock(cell, t[cell]);
            await sleep(260);
            await slam({ onHit: () => { face(num, "done"); if (o.onHit) o.onHit(); }, power: 1.15 });
            if (o.grand) { skipping = false; return; }
            await lift(240); if (o.onShow) o.onShow(); await fly(360);
            skipping = false;
        }
        function present(num, tier) {                         // сразу показать готовый номер (вернулись на экран, номер ждал в лотке)
            face(num, "done"); showing = true; quiet = 0; ram.position.y = UP; pl.position.copy(SHOW.p); pl.rotation.set(SHOW.r, 0, 0); if (tier != null) setTier(tier); wake();
        }
        function idle() { showing = false; face("А000АА 77", "blank"); place(0); ram.position.y = UP; calm(); wake(); }
        async function away() {                               // номер забрали: улетает вниз
            if (!showing) return;
            showing = false; const p0 = pl.position.clone();
            await tween(260, k => { pl.position.set(p0.x, p0.y - 5 * k, p0.z + k); pl.rotation.x = .9 * k; }, E.in);
        }
        const win = t => { siren = t >= 4 ? (t >= 6 ? 5 : 3.2) : 0; if (t >= 3) { const c = new T.Color(TIER[t]); burst(0, SHOW.p.y - .2, 3.2, low ? 24 : 70, 4.2, [c.r, c.g, c.b]); shake = Math.max(shake, .25 * (t - 2)); } wake(); };
        const skip = () => { skipping = true; for (const t of [...tw]) { t.f(t.e(1), 1); tw.delete(t); t.res(); } wake(); };
        // Большой сцене нужны холст и рендер: пресс замирает и ждёт. f(dt) рисует кадр; пусто — вернуть всё прессу
        let guest = null;
        function lend(f) { guest = f; if (!f) { R.setRenderTarget(null); W = 0; size(); } wake(); }
        function grab() {                                     // снимок того, что сейчас на прессе
            R.render(scene, cam);
            const g = R.getContext(), w = g.drawingBufferWidth, h = g.drawingBufferHeight, t = new T.DataTexture(new Uint8Array(w * h * 3), w, h, T.RGBFormat); t.minFilter = t.magFilter = T.LinearFilter; t.generateMipmaps = false;
            R.copyFramebufferToTexture(new T.Vector2(0, 0), t); return t;
        }
        const vis = () => { if (!document.hidden) wake(); };
        document.addEventListener("visibilitychange", vis);
        // телефон отобрал видеопамять: досматриваем печать без картинки, а экран поставит вместо сцены обычный номер. При выходе с экрана это не считается
        canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); if (alive) { skip(); if (opts.onLost) opts.onLost(); } });
        function dispose() {
            alive = false; cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", vis); skip();
            drums.forEach(d => { d.mesh.geometry.dispose(); d.mesh.material.map.dispose(); d.mesh.material.dispose(); });
            [matRaw, matInk].forEach(m => ["map", "normalMap"].forEach(k => m[k] && m[k].dispose()));
            junk.forEach(o => { try { o.dispose(); } catch (e) {} }); puffTex.t = null; R.dispose(); try { R.forceContextLoss(); } catch (e) {}
        }
        idle(); size(); if (opts.reg) region(opts.reg);
        return { T, R, low, lend, grab, run, rehit, present, showAt, idle, region, away, setTier, calm, win, skip, dispose, wake, resize: () => { W = 0; size(); }, get busy() { return tw.size > 0; }, _cam: cam, _scene: scene };
    }
    // Проверочную сцену сразу закрываем: иначе она держит видеопамять, пока игру не закроют
    let can = null;
    const supported = () => {
        if (can !== null) return can;
        try { const g = window.WebGLRenderingContext && document.createElement("canvas").getContext("webgl"); can = !!g; const x = g && g.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); } catch (e) { can = false; }
        return can;
    };
    return { create, supported, TIER };
})();
