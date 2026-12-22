// --------------------------------------------------
// ПРОЛОГ «С нуля до империи» — короткое кино в самом начале игры.
// Вечер, чужой город: такси, одна сумка и 50 000 ₽. Ашот напоминает про долг 200 000 ₽ и уезжает
// на чёрном «шестисотом». Авторынок в телефоне → первое «ведро» за 50 тысяч → ночь в гараже: ржавчина
// уходит под свежую краску → продано → монтаж: долг закрыт, гараж, СТО, автосалон → «Деньги есть у многих.
// Легенд — ни у кого» → покрывало слетает с «копейки» за миллиард → титр ПЕРЕКУП.
// 3D — движок осмотра (meet3d: город, гараж, люди, машины) и подиум меню (menucar), титры, телефон и
// монтаж — HTML поверх. Звук — синтез (музыка, улица, удары) и звуки дверей из sfx.
// Новичок видит пролог до выбора ника и города; пересмотреть — в настройках.
// --------------------------------------------------
window.Prologue = (() => {
    const KEY = "prologue-v1";
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const easeOut = t => 1 - Math.pow(1 - t, 3);
    const rub = n => `${Math.round(n).toLocaleString("ru-RU")} ₽`;
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };
    const seen = () => { try { return localStorage.getItem(KEY) === "1"; } catch (e) { return true; } };
    const markSeen = () => { try { localStorage.setItem(KEY, "1"); } catch (e) {} };
    const ASHOT = { model: "heavy", skin: "#d29a74", top: "#18191c", inner: "#2b2d33", bottom: "#24272d", shoes: "#151515", sole: "#2a2a2a", hair: "#17110c", iris: "#3a2614" };
    const RUST = "#5b3727", NEW = "#15171c";

    // ================= звук: музыка и удары синтезом =================
    const A = (() => {
        let ctx = null, out = null, nb = null, timer = null, section = "off", step = 0, nextT = 0;
        const amb = {};
        const on = () => { try { return localStorage.getItem("rp-sound") !== "0"; } catch (e) { return true; } };
        function ac() {
            try {
                if (!ctx) {
                    ctx = new (window.AudioContext || window.webkitAudioContext)();
                    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3.5; comp.attack.value = .004; comp.release.value = .2;
                    out = ctx.createGain(); out.gain.value = on() ? .95 : 0; out.connect(comp); comp.connect(ctx.destination);
                }
                if (ctx.state === "suspended") ctx.resume();
            } catch (e) { return null; }
            return ctx;
        }
        const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
        const noiseBuf = () => {
            if (!nb) { const n = ctx.sampleRate * 2; nb = ctx.createBuffer(1, n, ctx.sampleRate); const d = nb.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; }
            return nb;
        };
        function tone(t, f, dur, vol, type = "sine", o = {}) {
            const os = ctx.createOscillator(), g = ctx.createGain();
            os.type = type; os.frequency.setValueAtTime(f, t); if (o.to) os.frequency.exponentialRampToValueAtTime(o.to, t + dur);
            if (o.detune) os.detune.value = o.detune;
            const at = o.attack || .006;
            g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + at);
            if (o.hold) g.gain.setValueAtTime(vol, t + o.hold);
            g.gain.exponentialRampToValueAtTime(.0001, t + dur);
            let last = os;
            if (o.cut) { const f2 = ctx.createBiquadFilter(); f2.type = "lowpass"; f2.frequency.setValueAtTime(o.cut, t); if (o.cutTo) f2.frequency.exponentialRampToValueAtTime(o.cutTo, t + dur); f2.Q.value = o.q || 1; os.connect(f2); last = f2; }
            last.connect(g); g.connect(o.dest || out); os.start(t); os.stop(t + dur + .05);
        }
        function noise(t, dur, f, vol, o = {}) {
            const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
            s.buffer = noiseBuf(); fl.type = o.type || "bandpass"; fl.frequency.setValueAtTime(f, t); if (o.to) fl.frequency.exponentialRampToValueAtTime(o.to, t + dur); fl.Q.value = o.q || 1;
            const at = o.attack || .003;
            g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + at); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
            s.connect(fl); fl.connect(g); g.connect(out); s.start(t, Math.random() * 1.4); s.stop(t + dur + .05);
        }
        // ---- инструменты ----
        const kick = (t, v = .75) => { tone(t, 140, .34, v, "sine", { to: 40 }); noise(t, .025, 2500, v * .22, { type: "highpass" }); };
        const snare = (t, v = .18) => { noise(t, .18, 1900, v, { q: .7 }); tone(t, 200, .09, v * .45, "triangle", { to: 150 }); };
        const hat = (t, v = .05) => noise(t, .035, 9000, v, { type: "highpass", q: .8 });
        const bass = (t, m, dur, v = .13) => { tone(t, mtof(m), dur, v, "sawtooth", { cut: 700, cutTo: 260, q: 5, attack: .01 }); tone(t, mtof(m - 12), dur, v * .9, "sine", { attack: .01 }); };
        const pluck = (t, m, v = .045) => tone(t, mtof(m), .26, v, "triangle", { cut: 3600, cutTo: 1200 });
        function pad(t, notes, dur, v = .022) {
            notes.forEach(m => [-9, 9].forEach(dt => {
                const os = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
                os.type = "sawtooth"; os.frequency.value = mtof(m); os.detune.value = dt;
                f.type = "lowpass"; f.frequency.value = 1150; f.Q.value = .6;
                g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + .55); g.gain.setValueAtTime(v, t + dur - .5); g.gain.exponentialRampToValueAtTime(.0001, t + dur + .4);
                os.connect(f); f.connect(g); g.connect(out); os.start(t); os.stop(t + dur + .5);
            }));
        }
        // ---- секвенсор: 92 удара в минуту, ля минор (Am — F — C — G) ----
        const BPM = 92, STEP = 60 / BPM / 4;
        const CH = [{ p: [57, 60, 64], b: 45 }, { p: [53, 57, 60], b: 41 }, { p: [55, 60, 64], b: 48 }, { p: [55, 59, 62], b: 43 }];
        function play(i, t) {
            const bar = Math.floor(i / 16), s = i % 16, ch = CH[bar % 4], sec = section;
            if (sec === "off" || sec === "hush") return;
            const padV = { intro: .016, city: .02, tension: .018, phone: .02, work: .017, montage: .02, legend: .024, reveal: .03, title: .024 }[sec] || .02;
            if (s === 0) pad(t, sec === "tension" ? ch.p.map(m => m - 12) : ch.p, STEP * 16, padV);
            if (sec === "intro") { if (s === 0) tone(t, mtof(ch.b - 12), STEP * 16, .05, "sine", { attack: .8 }); return; }
            if (sec === "city") {
                if (s === 0 || s === 8) kick(t, .32);
                if (s % 4 === 2) bass(t, ch.b, STEP * 1.6, .07);
                if (s === 4 || s === 12) hat(t, .025);
            } else if (sec === "tension") {
                if (s === 0) kick(t, .55); if (s === 3) kick(t, .3);
                if (s === 0) bass(t, ch.b - 12, STEP * 15, .09);
            } else if (sec === "phone") {
                if (s % 2 === 0) pluck(t, ch.p[(s / 2) % 3] + 12, .035);
                if (s === 0) kick(t, .3);
            } else if (sec === "work") {
                if (s === 0 || s === 8 || s === 10) kick(t, .55);
                if (s === 4 || s === 12) snare(t, .14);
                if (s % 2 === 0) hat(t, s % 4 ? .03 : .045);
                if (s % 2 === 0) bass(t, ch.b + (s === 6 || s === 14 ? 12 : 0), STEP * 1.7, .1);
            } else if (sec === "montage") {
                if (s % 4 === 0) kick(t, .7);
                if (s === 4 || s === 12) snare(t, .2);
                hat(t, s % 2 ? .025 : .05);
                if (s % 2 === 0) bass(t, ch.b + (s % 8 === 6 ? 12 : 0), STEP * 1.8, .12);
                pluck(t, ch.p[s % 3] + (s % 6 < 3 ? 12 : 24), .03);
            } else if (sec === "reveal" || sec === "title") {
                if (s % 2 === 0) pluck(t, ch.p[(s / 2) % 3] + 12 + (s % 8 > 3 ? 12 : 0), sec === "reveal" ? .04 : .028);
                if (sec === "reveal" && s === 0) kick(t, .4);
            }
        }
        function tick() {
            if (!ctx) return;
            while (nextT < ctx.currentTime + .15) { play(step, nextT); step++; nextT += STEP; }
        }
        function setSection(s) {
            if (!ac()) return;
            if (section === "off" || !timer) { step = 0; nextT = ctx.currentTime + .05; }
            section = s;
            if (!timer) timer = setInterval(tick, 30);
        }
        // ---- шум улицы и гаража ----
        function ambience(kind, vol) {
            if (!ac()) return;
            stopAmb(kind);
            const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
            s.buffer = noiseBuf(); s.loop = true;
            f.type = "lowpass"; f.frequency.value = kind === "city" ? 420 : 260; f.Q.value = .4;
            g.gain.setValueAtTime(.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(vol, ctx.currentTime + 1.2);
            s.connect(f); f.connect(g); g.connect(out); s.start();
            let hum = null;
            if (kind === "garage") { hum = ctx.createOscillator(); const hg = ctx.createGain(); hum.frequency.value = 100; hg.gain.value = .012; hum.connect(hg); hg.connect(out); hum.start(); }
            amb[kind] = { s, g, hum };
        }
        function stopAmb(kind) {
            const a = amb[kind]; if (!a || !ctx) return;
            const t = ctx.currentTime;
            a.g.gain.cancelScheduledValues(t); a.g.gain.setValueAtTime(Math.max(.0001, a.g.gain.value), t); a.g.gain.exponentialRampToValueAtTime(.0001, t + .6);
            a.s.stop(t + .7); if (a.hum) a.hum.stop(t + .1);
            delete amb[kind];
        }
        const now = () => ac() ? ctx.currentTime : 0;
        return {
            unlock: ac, section: setSection, ambience, stopAmb,
            boom() { if (!ac()) return; const t = now(); tone(t, 90, 1.6, .7, "sine", { to: 32 }); noise(t, .9, 180, .5, { type: "lowpass", q: .5 }); noise(t, .25, 3000, .08, { type: "highpass" }); },
            swoosh() { if (!ac()) return; const t = now(); noise(t, .75, 300, .22, { to: 3200, q: 1.2, attack: .12 }); },
            riser(sec = 1.4) { if (!ac()) return; const t = now(); noise(t, sec, 250, .2, { to: 5000, q: 2, attack: sec * .9 }); tone(t, 110, sec, .05, "sawtooth", { to: 440, cut: 1400, attack: sec * .9 }); },
            cash() { if (!ac()) return; const t = now(); noise(t, .05, 2600, .25, { q: 2 }); tone(t + .05, 1318.5, .5, .09, "triangle"); tone(t + .12, 1975.5, .7, .08, "triangle"); tone(t + .12, 2637, .5, .03, "sine"); },
            stamp() { if (!ac()) return; const t = now(); tone(t, 120, .22, .6, "sine", { to: 55 }); noise(t, .12, 900, .35, { q: .8 }); },
            type() { if (!ac()) return; noise(now(), .02, 4200, .05, { type: "highpass" }); },
            tap() { if (!ac()) return; const t = now(); tone(t, 1800, .06, .05, "sine"); },
            sparkle() { if (!ac()) return; const t = now(); for (let i = 0; i < 9; i++) tone(t + i * .07, 1800 + Math.random() * 1900, .24, .02, "triangle"); },
            stop() {
                section = "off"; clearInterval(timer); timer = null;
                Object.keys(amb).forEach(stopAmb);
            },
        };
    })();

    // ================= показ =================
    let R = null;                                   // текущий показ
    const tr = s => (window.I18N && I18N.t ? I18N.t(s) : s);
    const live = r => !!r && R === r && !r.skipped && !r.ended;      // история ещё идёт
    // реплики и всплывашки не залезают под деньги/долг в углу
    const hudBottom = r => {
        const h = r.el && q(r, ".plg-hud");
        const b = h && h.children.length && !h.classList.contains("gone") ? h.getBoundingClientRect().bottom : 0;
        return Math.max(b, innerHeight * .085 + 8);
    };

    function mountOverlay(r) {
        const el = document.createElement("div");
        el.id = "plg"; el.className = "plg";
        el.innerHTML = `
            <div class="plg-leg"><div class="plg-leg-stage"><canvas></canvas></div><div class="plg-leg-flash"></div></div>
            <div class="plg-mont"></div>
            <div class="plg-black on"></div>
            <div class="plg-bars"><i></i><i></i></div>
            <div class="plg-hud"></div>
            <div class="plg-card"></div>
            <div class="plg-cap"></div>
            <div class="plg-phone"></div>
            <div class="plg-title"></div>
            <div class="plg-start"></div>
            <button class="plg-skip" type="button">Пропустить <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M4 5l9 7-9 7zM14 5l9 7-9 7z"/></svg></button>`;
        document.body.appendChild(el);
        document.body.classList.add("plg-on");
        el.querySelector(".plg-skip").onclick = () => skip(r);
        r.el = el;
        return el;
    }
    const q = (r, sel) => r.el.querySelector(sel);
    function skip(r) {
        if (!live(r)) return;
        r.skipped = true; hapt("light");
        r.skipRes && r.skipRes();
    }
    function black(r, on, ms = 600) {
        const b = q(r, ".plg-black");
        b.style.transitionDuration = `${ms}ms`;
        b.classList.toggle("on", on);
        return wait(ms);
    }
    function bars(r, on) { q(r, ".plg-bars").classList.toggle("on", on); }

    // титр внизу кадра: слова проявляются по очереди
    function clearCap(r) {
        q(r, ".plg-cap").querySelectorAll(".plg-line").forEach(l => { l.classList.add("out"); setTimeout(() => l.remove(), 450); });
    }
    function caption(r, text, { big = false, hold = 2.6, cls = "" } = {}) {
        if (!live(r)) return;
        const box = q(r, ".plg-cap");
        clearCap(r);
        if (!text) return;
        const line = document.createElement("div");
        line.className = `plg-line ${big ? "big" : ""} ${cls}`;
        text = tr(text);                              // перевод до разбивки на слова — по словам словарь не найдёт
        line.innerHTML = text.split(" ").map((w, i) => `<span style="--i:${i}">${esc(w)}</span>`).join(" ");
        box.appendChild(line);
        requestAnimationFrame(() => requestAnimationFrame(() => line.classList.add("on")));
        if (big) { A.stamp(); hapt("medium"); }
        if (hold) setTimeout(() => { line.classList.add("out"); setTimeout(() => line.remove(), 450); }, hold * 1000);
    }
    // карточка на чёрном: текст печатается по буквам
    async function card(r, text, ms = 2400, cls = "") {
        if (!live(r)) return;
        const box = q(r, ".plg-card");
        box.className = `plg-card on ${cls}`;
        text = tr(text);
        box.innerHTML = [...text].map((ch, i) => `<span style="--i:${i}">${ch === " " ? "&nbsp;" : esc(ch)}</span>`).join("");
        const n = text.length;
        for (let i = 0; i < n; i += 3) setTimeout(() => live(r) && A.type(), i * 28);
        await wait(ms);
        box.classList.remove("on");
        await wait(350);
    }
    // деньги и долг в углу кадра
    function chip(r, key, label, value, cls = "") {
        if (!live(r)) return null;
        const hud = q(r, ".plg-hud");
        let c = hud.querySelector(`[data-k="${key}"]`);
        if (!c) {
            c = document.createElement("div"); c.className = `plg-chip ${cls}`; c.dataset.k = key;
            c.innerHTML = `<small>${esc(label)}</small><b>${rub(value)}</b>`; c.dataset.v = value;
            hud.appendChild(c); requestAnimationFrame(() => c.classList.add("on"));
        }
        return c;
    }
    function countChip(r, key, to, ms = 900) {
        const c = r.el.querySelector(`.plg-hud [data-k="${key}"]`); if (!c) return;
        const from = Number(c.dataset.v) || 0, b = c.querySelector("b"), t0 = performance.now();
        c.dataset.v = to; c.classList.remove("bump"); void c.offsetWidth; c.classList.add("bump");
        const f = now => { const k = clamp((now - t0) / ms, 0, 1); b.textContent = rub(lerp(from, to, easeOut(k))); if (k < 1 && R === r) requestAnimationFrame(f); };
        requestAnimationFrame(f);
    }

    // ================= сцена 1: город =================
    function prefetch() {
        const md = car => CarModel.fetchModel(CarModel.urlFor(car)).catch(() => null);
        return Promise.all([
            window.Meet3D ? Meet3D.preload() : Promise.reject(new Error("нет 3D")),
            window.People ? People.load().catch(() => null) : null,
            md({ legend: "w140" }), md({ legend: "kopeika" }),
        ]).then(([, , w140, kop]) => ({ w140, kop }));
    }

    async function setupCity(r, pre) {
        if (!live(r)) return null;
        const K = Meet3D.kit();
        const C = await Meet3D.cine(K.PAL.eve, () => live(r));
        if (!C) return null;
        const { T, S, person } = C;
        S.speed = S.base = 1;
        S.focusAt(.46); S.topInset = () => hudBottom(r);
        const data = await Promise.race([pre, wait(6000).then(() => ({}))]).catch(() => ({}));
        if (!live(r)) { Meet3D.close(); return null; }
        // поток машин по дальней полосе — город живой
        const cols = ["#c43a31", "#e8eef7", "#2f5fb3", "#8a96a8"];
        const flow = cols.map((c, i) => {
            const A2 = K.makeCar(T, S, c); A2.setLights(1); A2.root.rotation.y = Math.PI;
            A2.root.position.set(-30 + i * 22, 0, -5.3); S.scene.add(A2.root);
            return { car: A2, v: 9 + i * 1.3 };
        });
        S.every(dt => flow.forEach(o => {
            const p = o.car.root.position; p.x -= o.v * dt; o.car.roll(o.v * dt);
            if (p.x < -52) p.x += 104;
        }));
        const taxi = K.makeCar(T, S, "#f2c230", { taxi: true }); S.scene.add(taxi.root);
        taxi.root.position.set(-40, 0, .05);
        const ash = K.makeCar(T, S, "#111216", data.w140 ? { data: data.w140 } : {}); S.scene.add(ash.root);
        ash.root.position.set(3.4, 0, .05); ash.setLights(.3);
        const bucket = K.makeCar(T, S, RUST); S.scene.add(bucket.root);
        bucket.uni.uRust.value = 1; bucket.root.visible = false;
        const L = K.looks("Пётр");
        const me = person(T, L.me), ashot = person(T, ASHOT), seller = person(T, K.looks("Виктор Палыч").them);
        S.people.me = me; S.people.ash = ashot; S.people.sel = seller;
        [me, ashot, seller].forEach(p => S.scene.add(p.root));
        me.root.visible = false; seller.root.visible = false;
        ashot.root.position.set(2.7, 0, 2.45); ashot.heading = Math.PI; ashot.ground = K.groundAt(2.45);
        // камера: высоко над улицей
        S.cut({ pos: [-30, 12, 11], look: [-6, 1.2, -1], abs: true });
        return { K, T, S, taxi, ash, bucket, me, ashot, seller, data };
    }

    async function cityShots(r, X) {
        const { K, S, taxi, ash, bucket, me, ashot, seller } = X;
        const { walk, turnTo, arm, SND, groundAt, smooth } = K;
        const alive = () => live(r) && Meet3D.active;
        // --- общий план: вечер, фонари, машины по дальней полосе
        A.section("city"); A.ambience("city", .05);
        S.move({ pos: [-13.5, 3.1, 8.6], look: [-5.6, 1.1, .2], abs: true }, 6.2);
        await black(r, false, 1100);
        bars(r, true);
        caption(r, "Вечер. Чужой город.", { hold: 3.2 });
        await S.wait(3.6); if (!alive()) return;
        // --- такси: выходишь с одной сумкой
        const bx = -6.4;
        taxi.root.position.set(bx - 26, 0, .05); taxi.setLights(1);
        S.move({ pos: [-.4, 1.45, 5.6], look: [-6.4, .9, .7], abs: true }, 3.2);
        let px = taxi.root.position.x;
        await S.tween(2.6, k => { const x = bx - 26 * Math.pow(1 - k, 2.4); taxi.roll(x - px); px = x; taxi.root.position.x = x; taxi.uni.uBrake.value = k > .55 ? 1 : 0; });
        taxi.uni.uBrake.value = 0;
        if (!alive()) return;
        await S.wait(.3);
        me.root.position.set(bx - .75, 0, 1.15); me.heading = -Math.PI / 2; me.ground = groundAt(1.15); me.root.visible = true;
        SND.play("door_open", .55);
        caption(r, "В кармане — 50 000 ₽.", { hold: 2.8 });
        chip(r, "money", "в кармане", 50000);
        const gw = walk(S, "me", [[bx - .2, 1.95], [bx + .9, 2.3]], 1.25);
        S.wait(.9).then(() => {
            if (!alive()) return;
            SND.play("door_close", .45);
            let lx = taxi.root.position.x, lz = taxi.root.position.z;
            S.tween(3.4, k => {
                const x = bx + 36 * k * k, z = .05 - 2.6 * smooth(0, .32, k), dx = x - lx, dz = z - lz;
                if (dx > .001) taxi.root.rotation.y = lerp(taxi.root.rotation.y, Math.atan2(-dz, dx), .35);
                taxi.roll(Math.hypot(dx, dz)); taxi.root.position.set(x, 0, z); lx = x; lz = z;
            }).then(() => { taxi.root.visible = false; });
        });
        await gw; if (!alive()) return;
        // --- Ашот у своего «шестисотого»
        A.section("tension");
        caption(r, "…и долг Ашоту.", { hold: 2.6 });
        chip(r, "debt", "долг Ашоту", 200000, "debt");
        S.move({ pos: [-2.6, 1.7, 6.6], look: [1.2, 1.15, 1.6], abs: true }, 3.2);
        await walk(S, "me", [[1.45, 2.35]], 1.3); if (!alive()) return;
        me.watch = ashot; ashot.watch = me;
        await turnTo(S, "me", 0, .3);
        S.move({ pos: [-.2, 1.62, 4.15], look: [2.55, 1.5, 2.45], abs: true }, 1.5);
        await S.wait(.4);
        S.say("ash", "Ну здравствуй, дорогой 😏", 2.3); await S.wait(2.4); if (!alive()) return;
        S.say("ash", "Двести тысяч. Помнишь?", 2.5);
        countChip(r, "debt", 200000, 300); await S.wait(2.6); if (!alive()) return;
        S.move({ pos: [3.7, 1.62, 4.3], look: [1.35, 1.48, 2.35], abs: true }, 1.2);
        S.say("me", "Помню. Отдам.", 2.1); await S.wait(2.2); if (!alive()) return;
        S.move({ pos: [-.6, 1.7, 4.6], look: [2.6, 1.45, 2.3], abs: true }, 1.2);
        S.say("ash", "Месяц. Потом сам найду 🙂", 2.5);
        await arm(S, "ash", "R", [.9, .5, .2], .35); await S.wait(.5); await arm(S, "ash", "R", null, .4);
        await S.wait(1.3); if (!alive()) return;
        // уходит к водительской двери и уезжает
        ashot.watch = null; me.watch = ashot;
        S.move({ pos: [-3.2, 2.2, 7.8], look: [4.6, .9, .2], abs: true }, 2.6);
        await walk(S, "ash", [[6.6, 1.6], [6.75, -1.25], [4.1, -1.3]], 1.65); if (!alive()) return;
        ashot.root.visible = false; me.watch = null;
        SND.play("door_close", .6); ash.setLights(1);
        await S.wait(.5); SND.engine(true);
        await S.wait(1.1); SND.rev(1); if (!alive()) return;
        caption(r, "Машины нет. Знакомых нет. Ашот ждёт.", { hold: 3.2 });
        let ax = ash.root.position.x, az = ash.root.position.z;
        S.move({ pos: [-1.8, 1.9, 7.2], look: [12, 1, -1.5], abs: true }, 3.2);
        await S.tween(3.2, k => {
            const x = 3.4 + 42 * k * k, z = .05 - 2.1 * smooth(0, .25, k), dx = x - ax, dz = z - az;
            if (dx > .001) ash.root.rotation.y = lerp(ash.root.rotation.y, Math.atan2(-dz, dx), .3);
            ash.roll(Math.hypot(dx, dz)); ash.root.position.set(x, 0, z); ax = x; az = z;
        });
        SND.engine(false); ash.root.visible = false;
        if (!alive()) return;
        // --- телефон: авторынок
        A.section("phone");
        await turnTo(S, "me", -Math.PI / 2 - .5, .4);
        arm(S, "me", "R", [1.15, 1.75, -.35], .45); me.nod = .32;
        S.move({ pos: [.55, 1.55, 4.7], look: [1.4, 1.35, 2.3], abs: true }, 1.4);
        await S.wait(.8);
        await phone(r);
        if (!alive()) return;
        await deal(r, X);
    }

    // --- первое «ведро»
    async function deal(r, X) {
        const { K, S, bucket, me, seller } = X;
        const { walk, arm, groundAt } = K;
        const alive = () => live(r) && Meet3D.active;
        await black(r, true, 450);
        arm(S, "me", "R", null, .1); me.nod = 0;
        bucket.root.visible = true; bucket.root.position.set(-1.8, 0, .05);
        seller.root.visible = true; seller.root.position.set(-1.2, 0, 2.4); seller.heading = 0; seller.ground = groundAt(2.4);
        me.root.position.set(3.6, 0, 2.3); me.heading = Math.PI; me.ground = groundAt(2.3); me.root.visible = true;
        seller.watch = me;
        S.cut({ pos: [5.2, 1.9, 6.4], look: [-1.2, .8, .9], abs: true });
        S.move({ pos: [3.2, 1.6, 5.9], look: [-1.6, .8, .8], abs: true }, 3.5);
        A.section("city");
        await black(r, false, 500);
        caption(r, "Первое «ведро» — за 50 000 ₽", { hold: 3 });
        await walk(S, "me", [[-.12, 2.37]], 1.3); if (!alive()) return;          // на расстояние рукопожатия
        me.watch = seller;
        S.move({ pos: [.3, 1.6, 6.5], look: [-.66, 1.2, 2.37], abs: true }, 1.4);
        S.say("sel", "Не бита, не крашена 😅", 2.3); await S.wait(2.4); if (!alive()) return;
        S.say("me", "Беру за пятьдесят 🤝", 2.1);
        await Promise.all([arm(S, "me", "R", [1.02, .42, .34], .4), arm(S, "sel", "R", [1.02, .42, .34], .4)]);
        me.shake = seller.shake = 1; hapt("light"); await S.wait(1.1);
        me.shake = seller.shake = 0;
        await Promise.all([arm(S, "me", "R", null, .35), arm(S, "sel", "R", null, .35)]);
        A.cash(); countChip(r, "money", 0, 800);
        S.pop(new X.T.Vector3(-1.8, 1.9, .05), "−50 000 ₽", 1.6, "g");
        caption(r, "Купи дёшево.", { big: true, hold: 2.2 });
        S.move({ pos: [1.8, 2.4, 6.4], look: [-1.8, .7, .1], abs: true }, 2.2);
        await S.wait(2.2);
    }

    // телефон в кадре: авторынок, лента объявлений, звонок продавцу
    async function phone(r) {
        if (!live(r)) return;
        const ph = q(r, ".plg-phone");
        const cars = [
            { brand: "ВАЗ", model: "2107", year: 2004, price: 65000, color_hex: "#d9d6cf", city: "Подольск" },
            { brand: "Daewoo", model: "Nexia", year: 2006, price: 89000, color_hex: "#c43a31", city: "Химки" },
            { brand: "BMW", model: "525i E34", year: 1991, price: 50000, color_hex: RUST, city: "Люберцы", hot: true },
            { brand: "ВАЗ", model: "2110", year: 2002, price: 70000, color_hex: "#2f5fb3", city: "Мытищи" },
            { brand: "Opel", model: "Vectra A", year: 1993, price: 58000, color_hex: "#8a96a8", city: "Балашиха" },
        ];
        const art = c => window.CarArt ? CarArt.svg({ ...c, name: `${c.brand} ${c.model}` }) : "";
        ph.innerHTML = `<div class="pp-body">
            <div class="pp-head"><span>🚘</span><b>Авторынок</b><i>до 100 тыс.</i></div>
            <div class="pp-list">${cars.map((c, i) => `<div class="pp-row ${c.hot ? "hot" : ""}" style="--i:${i}">
                <div class="pp-ph">${art(c)}</div>
                <div class="pp-tx"><b>${esc(c.brand)} ${esc(c.model)}</b><small>${c.year} · ${esc(c.city)}</small><em>${rub(c.price)}</em></div>
                ${c.hot ? `<span class="pp-hot">СРОЧНО</span>` : ""}</div>`).join("")}</div>
            <div class="pp-chat"><div class="pp-msg me">Здравствуйте! Ещё продаёте?</div><div class="pp-msg them">Да, приезжай 👍</div></div>
        </div>`;
        ph.classList.add("on");
        caption(r, "Зато есть авторынок.", { hold: 3.2 });
        await wait(1300); if (!live(r)) return;
        ph.classList.add("pick"); A.tap(); hapt("light");
        await wait(900); if (!live(r)) return;
        ph.classList.add("chat"); A.tap();
        await wait(650); A.tap();
        await wait(1100);
        ph.classList.remove("on");
        await wait(400);
    }

    // ================= сцена 2: гараж ночью =================
    async function garage(r) {
        if (!live(r)) return;
        await black(r, true, 500);
        A.stopAmb("city"); A.section("work");
        caption(r, "");
        const K = Meet3D.kit();
        const C = await Meet3D.cine(K.PAL.garage, () => live(r));
        if (!C) return;
        const { T, S, person } = C;
        const { walk, arm, SND } = K;
        const alive = () => live(r) && Meet3D.active;
        S.speed = S.base = 1; S.focusAt(.46); S.topInset = () => hudBottom(r);
        const car = K.makeCar(T, S, RUST, { engine: true }); S.scene.add(car.root);
        car.uni.uRust.value = 1;
        const c2 = new T.Color(NEW); car.uni.uBody2.value.set(Math.pow(c2.r, 1.25), Math.pow(c2.g, 1.25), Math.pow(c2.b, 1.25));
        const me = person(T, K.looks("Пётр").me); S.people.me = me; S.scene.add(me.root);
        me.root.position.set(3.15, 0, .35); me.heading = Math.PI; me.ground = 0;
        A.ambience("garage", .03);
        // искры из-под капота (болгарка)
        const spk = sparks(T, S, K, [2.05, .78, .25]);
        S.scene.traverse(o => { if (o.name === "bench") o.visible = false; });     // верстак лез бы в финальный кадр
        S.cut({ pos: [5.8, 2.3, 4.6], look: [1.4, .8, 0], abs: true });
        S.move({ pos: [5.37, 2.52, 2.6], look: [2.3, .95, .2], abs: true }, 4);
        await black(r, false, 600);
        caption(r, "Ночь в гараже. Третья подряд.", { hold: 2.4 });
        SND.play("hood_open", .7);
        await S.tween(.9, k => { car.hinge.rotation.z = 1.0 * easeOut(k); });
        me.lean = .5; me.nod = .2;
        await arm(S, "me", "R", [1.1, .9, .1], .3);
        spk.on = true;
        for (let i = 0; i < 6; i++) setTimeout(() => alive() && SND.spark(), i * 330);
        caption(r, "Почини.", { big: true, hold: 2 });
        await S.wait(2.2); if (!alive()) return;
        spk.on = false; me.lean = 0; me.nod = 0; await arm(S, "me", "R", null, .3);
        SND.play("hood_close", .75);
        await S.tween(.45, k => { car.hinge.rotation.z = 1.0 * (1 - k * k); });
        car.hinge.rotation.z = 0;
        // перекраска: горячая полоса идёт от морды к корме, камера едет вдоль борта вместе с ней
        walk(S, "me", [[3.55, -1.2], [3.4, -2.1]], 1.3);
        const WD = 3.2, wx = k => lerp(2.6, -2.6, k);
        S.rig(t => {
            const k = clamp(t / WD, 0, 1), x = lerp(2.0, -1.8, k);          // полоса чуть впереди камеры
            return { pos: new T.Vector3(x + .85, 1.15, 4.1), look: new T.Vector3(x, .72, .4) };
        }, .6);
        A.sparkle();
        caption(r, "Отполируй до блеска.", { hold: 2.8 });
        await S.tween(WD, k => { car.uni.uWipe.value = wx(k); });
        car.uni.uWipe.value = -99;
        if (!alive()) return;
        // как новая: фары, общий план
        car.setLights(1); A.sparkle(); hapt("medium");
        S.move({ pos: [5.6, 1.35, 2.9], look: [.2, .8, -.3], abs: true }, 1.7);
        await S.wait(.8); if (!alive()) return;
        caption(r, "Продай дороже.", { big: true, hold: 2.4 });
        await S.wait(1.0);
        A.cash(); chip(r, "money", "в кармане", 0); countChip(r, "money", 180000, 1100);
        S.pop(new T.Vector3(0, 1.55, 0), "+180 000 ₽", 1.8, "g");
        await S.wait(1.8);
    }
    // искры: точки с гравитацией, вылетают веером
    function sparks(T, S, K, at) {
        const n = 90, pos = new Float32Array(n * 3), vel = new Float32Array(n * 3), life = new Float32Array(n);
        const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(pos, 3));
        const m = new T.PointsMaterial({ color: 0xffb347, size: .05, map: K.glowTex(T), transparent: true, blending: T.AdditiveBlending, depthWrite: false });
        const pts = new T.Points(g, m); pts.frustumCulled = false; S.scene.add(pts);
        const light = new T.PointLight(0xffa040, 0, 3.5, 1.6); light.position.set(at[0], at[1] + .2, at[2]); S.scene.add(light);
        const st = { on: false };
        for (let i = 0; i < n; i++) life[i] = 0;
        S.every(dt => {
            light.intensity = st.on ? 1.2 + Math.random() * 1.6 : light.intensity * .85;
            for (let i = 0; i < n; i++) {
                if (life[i] <= 0) {
                    if (!st.on || Math.random() > .5) { pos[i * 3 + 1] = -10; continue; }
                    life[i] = .35 + Math.random() * .5;
                    pos[i * 3] = at[0]; pos[i * 3 + 1] = at[1]; pos[i * 3 + 2] = at[2];
                    const a = Math.random() * Math.PI * 2, sp = 1.5 + Math.random() * 2.6;
                    vel[i * 3] = Math.cos(a) * sp * .6 + 1.2; vel[i * 3 + 1] = 1.2 + Math.random() * 2; vel[i * 3 + 2] = Math.sin(a) * sp * .6;
                }
                life[i] -= dt;
                vel[i * 3 + 1] -= 9.8 * dt;
                pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
                if (pos[i * 3 + 1] < .02) { pos[i * 3 + 1] = .02; vel[i * 3 + 1] *= -.35; vel[i * 3] *= .6; vel[i * 3 + 2] *= .6; }
            }
            g.attributes.position.needsUpdate = true;
        });
        return st;
    }

    // ================= монтаж: из «ведра» в империю =================
    async function montage(r) {
        if (!live(r)) return;
        await black(r, true, 400);
        Meet3D.close();
        A.stopAmb("garage"); A.section("montage");
        q(r, ".plg-hud").classList.add("gone");
        bars(r, false);
        const m = q(r, ".plg-mont");
        const cars = [
            { brand: "ВАЗ", model: "2107", color_hex: "#d9d6cf" }, { brand: "BMW", model: "525i E34", color_hex: NEW },
            { brand: "Toyota", model: "Camry", color_hex: "#e8eef7" }, { brand: "Mercedes-Benz", model: "E 320 W210", color_hex: "#2f5fb3" },
            { brand: "Audi", model: "A6 C5", color_hex: "#8a96a8" }, { brand: "Lexus", model: "LX 470", color_hex: "#1f2329" },
            { brand: "BMW", model: "X5 E53", color_hex: "#2e7d4f" }, { brand: "Porsche", model: "Cayenne", color_hex: "#c43a31" },
        ];
        const art = c => window.CarArt ? CarArt.svg({ ...c, name: `${c.brand} ${c.model}`, year: 2005, market_price: 1e6 }) : "";
        const lane = (k, dur) => `<div class="pm-lane" style="--d:${dur}s;--k:${k}">${[...cars, ...cars].map((c, i) =>
            `<div class="pm-car"><div class="pm-art">${art(cars[(i + k * 3) % cars.length])}</div><span class="pm-sold">ПРОДАНО</span></div>`).join("")}</div>`;
        m.innerHTML = `<div class="pm-streaks"></div>${lane(0, 6)}${lane(1, 4.6)}
            <div class="pm-mid"><small>на счету</small><div class="pm-money">180 000 ₽</div><div class="pm-stamps"></div></div>`;
        m.classList.add("on");
        await black(r, false, 350);
        const money = m.querySelector(".pm-money"), t0 = performance.now(), D = 6200;
        const tickM = now => {
            const k = clamp((now - t0) / D, 0, 1), v = 180000 * Math.pow(1e9 / 180000, Math.pow(k, 1.6));
            money.textContent = rub(Math.round(v / (v > 1e6 ? 10000 : 1000)) * (v > 1e6 ? 10000 : 1000));
            if (k < 1 && live(r)) requestAnimationFrame(tickM);
        };
        requestAnimationFrame(tickM);
        const ST = [["✓", "Долг Ашоту закрыт", "ok"], ["🅿️", "Свой гараж"], ["🔧", "Своя СТО"], ["🏬", "Автосалон"], ["🏛️", "Империя"]];
        const box = m.querySelector(".pm-stamps");
        for (let i = 0; i < ST.length; i++) {
            await wait(i ? 1150 : 500); if (!live(r)) return;
            const [ico, t, cls] = ST[i];
            box.querySelectorAll(".pm-stamp").forEach(s => s.classList.add("old"));
            const s = document.createElement("div"); s.className = `pm-stamp ${cls || ""}`;
            s.innerHTML = `<i>${ico}</i><b>${esc(t)}</b>`; box.appendChild(s);
            requestAnimationFrame(() => s.classList.add("on"));
            A.stamp(); hapt("medium");
            m.classList.remove("shake"); void m.offsetWidth; m.classList.add("shake");
        }
        await wait(1100);
    }

    // ================= легенда: покрывало слетает с «копейки» =================
    async function legend(r, pre) {
        if (!live(r)) return;
        await black(r, true, 400);
        const m = q(r, ".plg-mont"); m.classList.remove("on"); m.innerHTML = "";
        A.section("legend");
        const leg = q(r, ".plg-leg"); leg.classList.add("on");
        let mc = null;
        try {
            if (window.MenuCar && MenuCar.create) {
                mc = await MenuCar.create(q(r, ".plg-leg-stage"), q(r, ".plg-leg-stage canvas"), { podium: true, color: "#e9ecef", plate: "П000ЕР" });
                r.mc = mc;
                if (!live(r)) return;
                mc.cover(true, { c: "#3d0a14", s: "#f3c46b" });
                const d = await Promise.race([pre.then(p => p.kop).catch(() => null), wait(2500).then(() => null)]);
                if (d) mc.setModel(d); else mc.setModelFor({ legend: "kopeika" });
                mc.ctl.zoom = 1.18; mc.ctl.pitch = .17;
                const t0 = performance.now();
                mc.ctl.frame = (now, c) => { c.yaw = .5 + (now - t0) * .00022; };
                mc.start();
            }
        } catch (e) { console.warn("пролог: подиум", e); }
        if (!live(r)) return;
        await black(r, false, 700);
        caption(r, "Деньги есть у многих.", { hold: 2.3 });
        await wait(2500); if (!live(r)) return;
        caption(r, "Легенд — ни у кого.", { hold: 2.2 });
        await wait(1800); if (!live(r)) return;
        A.section("hush"); A.riser(1.3);
        await wait(1300); if (!live(r)) return;
        if (mc) mc.uncover();
        A.boom(); A.swoosh(); hapt("heavy");
        leg.classList.add("flash");
        A.section("reveal");
        await wait(900); if (!live(r)) return;
        caption(r, "Начнёшь с «ведра» за 50 тысяч. А закончишь — «копейкой» за миллиард.", { hold: 4.2 });
        await wait(4300);
    }

    // ================= титр =================
    function titleCard(r) {
        return new Promise(res => {
            const t = q(r, ".plg-title");
            q(r, ".plg-skip").classList.add("gone");
            clearCap(r);
            t.innerHTML = `<div class="pt-in">
                <small class="pt-kick">Пролог окончен</small>
                <h1 class="pt-logo">ПЕРЕКУП</h1>
                <div class="pt-sub">С нуля до империи</div>
                <button class="primary-button pt-go" type="button">Начать путь</button>
            </div>`;
            t.classList.add("on");
            A.boom(); A.section("title");
            t.querySelector(".pt-go").onclick = () => { hapt("medium"); res(); };
        });
    }

    // экран перед прологом: без касания звук в Telegram не заведётся
    function startScreen(r) {
        return new Promise(res => {
            const s = q(r, ".plg-start");
            s.innerHTML = `<div class="ps-in">
                <small class="ps-kick">Пролог</small>
                <h1 class="ps-logo">ПЕРЕКУП</h1>
                <p>Как одно «ведро» за 50 тысяч превращается в империю.</p>
                <button class="ps-play" type="button"><i>▶</i><span>Смотреть</span></button>
                <span class="ps-hint">🔊 со звуком лучше · полторы минуты</span>
                <button class="ps-skip" type="button">Пропустить</button>
            </div>`;
            s.classList.add("on");
            q(r, ".plg-skip").classList.add("gone");
            s.querySelector(".ps-play").onclick = () => { A.unlock(); hapt("medium"); s.classList.remove("on"); q(r, ".plg-skip").classList.remove("gone"); res(true); };
            s.querySelector(".ps-skip").onclick = () => { A.unlock(); s.classList.remove("on"); res(false); };
        });
    }

    async function story(r, pre) {
        // город собирается, пока идут титры на чёрном
        let city = null;
        const canGL = window.Meet3D && Meet3D.supported();
        const cityP = canGL ? pre.then(() => setupCity(r, pre)).then(x => (city = x)).catch(e => { console.warn("пролог: город", e); return null; }) : Promise.resolve(null);
        A.section("intro");
        await card(r, "Каждый перекуп когда-то начинал с нуля.", 2600);
        await card(r, "Это — твоя история.", 2000, "big");
        if (!live(r)) return;
        await Promise.race([cityP, wait(9000)]);
        const from = r.opts.from || "";                 // для отладки: с какой сцены начать
        if (city && live(r) && from === "deal") { chip(r, "money", "в кармане", 50000); chip(r, "debt", "долг Ашоту", 200000, "debt"); bars(r, true); try { await deal(r, city); } catch (e) { console.warn(e); } }
        else if (city && live(r) && !from) { try { await cityShots(r, city); } catch (e) { console.warn("пролог: город", e); } }
        else if (live(r) && !from) { await black(r, true, 1); chip(r, "money", "в кармане", 50000); caption(r, "В кармане — 50 000 ₽. И долг Ашоту.", { hold: 3 }); await wait(3200); }
        if (!live(r)) return;
        if (canGL && from !== "montage" && from !== "legend") { try { await garage(r); } catch (e) { console.warn("пролог: гараж", e); } }
        if (!live(r)) return;
        if (from !== "legend") await montage(r);
        if (!live(r)) return;
        await legend(r, pre);
    }

    async function play(opts = {}) {
        if (R) return R.done;
        const r = R = { skipped: false, opts };
        r.skipP = new Promise(res => { r.skipRes = res; });
        r.done = new Promise(res => { r.finish = res; });
        mountOverlay(r);
        try { window.MenuCar && MenuCar.stop(); } catch (e) {}          // машина меню под прологом не крутится зря
        const pre = prefetch();
        pre.catch(() => {});
        let watch = true;
        if (opts.autoplay) A.unlock(); else watch = await startScreen(r);
        if (watch) {
            try { await Promise.race([story(r, pre), r.skipP]); } catch (e) { console.warn("пролог", e); }
        }
        // дальше история не идёт, даже если где-то ещё ждала
        r.ended = true;
        if (watch) {
            if (r.skipped) {
                // пропустили на середине — титр на чёрном, без недосмотренных сцен под ним
                await black(r, true, 300);
                try { if (Meet3D.isCine) Meet3D.close(); } catch (e) {}
                try { r.mc && r.mc.dispose(); } catch (e) {}
                r.mc = null;
                A.stopAmb("city"); A.stopAmb("garage");
                q(r, ".plg-mont").classList.remove("on"); q(r, ".plg-phone").classList.remove("on"); q(r, ".plg-leg").classList.remove("on");
                q(r, ".plg-hud").classList.add("gone"); bars(r, false);
                clearCap(r);
            }
            await titleCard(r);
        }
        markSeen();
        A.stop();
        const el = r.el;
        el.classList.add("out");
        await wait(500);
        try { r.mc && r.mc.dispose(); } catch (e) {}
        try { if (Meet3D.isCine) Meet3D.close(); } catch (e) {}
        el.remove();
        document.body.classList.remove("plg-on");
        R = null;
        try { if (typeof currentScreen !== "undefined" && currentScreen === "menu" && window.MenuCar) MenuCar.start(); } catch (e) {}
        r.finish();
        return r.done;
    }

    return { play, seen, get playing() { return !!R; } };
})();
