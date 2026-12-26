// --------------------------------------------------
// ПРОЛОГ «С нуля до империи» — кино в самом начале игры.
// Месяц назад, ночь, ливень. Ты занимаешь у Ашота 200 000 ₽ под «бумер», который отдают почти даром.
// Деньги отданы, ключи в руке — и тут мигалки: машина в угоне, продавца не найти. Подъезжает Ашот:
// «Двести тысяч. Месяц». Ты вляпался. В кармане 50 000 ₽ → авторынок в телефоне, первое «ведро» — теперь
// с проверкой ПТС → ночь в гараже: почини, отполируй, продай дороже → монтаж: долг закрыт, гараж, СТО,
// автосалон, империя → «Деньги есть у многих. Легенд — ни у кого» → покрывало слетает с «копейки» → ПЕРЕКУП.
// 3D — движок осмотра (Meet3D.cine: город, гараж, люди, машины) и подиум меню (menucar). Дождь, мокрый
// асфальт с отражениями огней, конусы света от фонарей и фар, мигалки, стоп-кадры с именами — здесь.
// Титры, телефон и монтаж — HTML поверх. Звук — синтез (музыка, дождь, сирена, гром) и звуки meet3d.
// Новичок видит пролог до выбора ника и города; пересмотреть — в настройках.
// Отладка: Prologue.play({autoplay: true, from: "deal" | "police" | "ashot" | "phone" | "garage" | "montage" | "legend"}).
// --------------------------------------------------
window.Prologue = (() => {
    const KEY = "prologue-v1";
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));     // дать кадру нарисоваться
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const easeOut = t => 1 - Math.pow(1 - t, 3);
    const rub = n => `${Math.round(n).toLocaleString("ru-RU")} ₽`;
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };
    const seen = () => { try { return localStorage.getItem(KEY) === "1"; } catch (e) { return true; } };
    const markSeen = () => { try { localStorage.setItem(KEY, "1"); } catch (e) {} };
    const tr = s => (window.I18N && I18N.t ? I18N.t(s) : s);
    // кто есть кто
    const ASHOT = { model: "heavy", skin: "#d29a74", top: "#18191c", inner: "#2b2d33", bottom: "#24272d", shoes: "#151515", sole: "#2a2a2a", hair: "#17110c", iris: "#3a2614" };
    const SELLER = { model: "male", skin: "#d8a27c", top: "#2a2c31", inner: "#18191c", bottom: "#1c1e23", shoes: "#ececec", sole: "#f4f4f4", hair: "#141414",
        cap: "#111214", glasses: true, beard: true, long: true, iris: "#2a1a10" };
    const COP = { model: "male", skin: "#e0aa86", top: "#b9d533", inner: "#1d2740", bottom: "#1d2740", shoes: "#121212", sole: "#1e1e1e", hair: "#3a2a1c",
        cap: "#1d2740", long: true, iris: "#3b5a7a" };
    const RUST = "#5b3727", NEW = "#15171c", BOOMER = "#0a0b0e";
    // ночь, ливень: холодный свет, тёмный мокрый асфальт, окна горят
    const NIGHT = {
        zen: "#03050c", mid: "#0c1426", hor: "#24314d", fog: "#121a29", sunC: "#3a4a70", sunDir: [-.5, .25, -.8],
        key: [.3, .8, .5], keyC: "#a9bde2", keyI: .55, rimC: "#7f9fe0", rimI: 1.0, hemiS: "#4a5f90", hemiG: "#10131c", hemiI: .95,
        amb: [.44, .48, .64], sun: [.62, .68, .88], stars: 0, lamps: true, asphalt: "#1e2129", walk: "#3d4048",
        facade: ["#2b2f39", "#252830", "#31343e", "#292c35", "#302c2e"], winLit: .42, lightsI: 1.15, exposure: 1,
    };

    // ================= звук: музыка, дождь, сирена — синтезом =================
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
                if (ctx.state !== "running") ctx.resume()?.catch(() => {});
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
        const LOW = { noir: 1, danger: 1, tension: 1 };
        function play(i, t) {
            const bar = Math.floor(i / 16), s = i % 16, ch = CH[bar % 4], sec = section;
            if (sec === "off" || sec === "hush") return;
            const padV = { intro: .016, noir: .018, deal: .02, danger: .013, tension: .018, phone: .02, work: .017, montage: .02, legend: .024, reveal: .03, title: .024 }[sec] || .02;
            if (s === 0) pad(t, LOW[sec] ? ch.p.map(m => m - 12) : ch.p, STEP * 16, padV);
            if (sec === "intro") { if (s === 0) tone(t, mtof(ch.b - 12), STEP * 16, .05, "sine", { attack: .8 }); return; }
            if (sec === "noir") {                                     // ночь, дождь, тянущий бас
                if (s === 0) kick(t, .42); if (s === 10) kick(t, .2);
                if (s === 0 || s === 8) bass(t, ch.b - 12, STEP * 7, .07);
                if (s === 6 || s === 14) hat(t, .016);
                if (s === 12) pluck(t, ch.p[2] + 12, .02);
            } else if (sec === "deal") {                              // сделка: уверенный грув
                if (s === 0 || s === 8) kick(t, .45);
                if (s === 4 || s === 12) snare(t, .1);
                if (s % 2 === 0) hat(t, .026);
                if (s % 4 === 2) bass(t, ch.b, STEP * 1.6, .09);
                if (s === 14) pluck(t, ch.p[1] + 12, .03);
            } else if (sec === "danger") {                            // мигалки: сердце колотится
                if (s === 0 || s === 3 || s === 8 || s === 11) kick(t, s % 8 ? .3 : .55);
                if (s === 0) bass(t, ch.b - 24, STEP * 16, .1);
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
        // ---- шум: дождь, гараж ----
        function ambience(kind, vol) {
            if (!ac()) return;
            stopAmb(kind);
            const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
            s.buffer = noiseBuf(); s.loop = true;
            if (kind === "rain") { f.type = "bandpass"; f.frequency.value = 2300; f.Q.value = .22; }
            else { f.type = "lowpass"; f.frequency.value = kind === "city" ? 420 : 260; f.Q.value = .4; }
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
            // стоп-кадр: щелчок затвора и глухой удар
            freeze() { if (!ac()) return; const t = now(); noise(t, .1, 5200, .14, { type: "highpass" }); tone(t, 210, .22, .3, "sine", { to: 80 }); },
            // брелок: машина «пискнула»
            chirp() { if (!ac()) return; const t = now(); tone(t, 2350, .08, .05, "square", { cut: 4200 }); tone(t + .15, 2350, .08, .05, "square", { cut: 4200 }); },
            // гром: вспышка, потом раскат
            thunder() { if (!ac()) return; const t = now() + .3; noise(t, 2.8, 420, .55, { type: "lowpass", to: 60, q: .4, attack: .05 }); noise(t, .45, 1600, .16, { to: 300, q: .6 }); tone(t, 55, 2.4, .22, "sine", { to: 30, attack: .08 }); },
            // сирена: вой вверх-вниз
            siren(sec = 5) {
                if (!ac()) return; const t = now();
                const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), lfo = ctx.createOscillator(), lg = ctx.createGain(), f = ctx.createBiquadFilter(), g = ctx.createGain();
                o1.type = "sawtooth"; o2.type = "square"; o1.frequency.value = o2.frequency.value = 920; o2.detune.value = 14;
                lfo.type = "triangle"; lfo.frequency.value = .85; lg.gain.value = 330; lfo.connect(lg); lg.connect(o1.frequency); lg.connect(o2.frequency);
                f.type = "lowpass"; f.frequency.value = 2300; f.Q.value = .7;
                g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.045, t + 1.4); g.gain.setValueAtTime(.045, t + sec - 1.2); g.gain.exponentialRampToValueAtTime(.0001, t + sec);
                o1.connect(f); o2.connect(f); f.connect(g); g.connect(out);
                [o1, o2, lfo].forEach(o => { o.start(t); o.stop(t + sec + .1); });
            },
            // машина проезжает: мотор и шипение шин по мокрому
            pass(sec = 3, kind = "in", v = .09) {
                if (!ac()) return; const t = now();
                const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
                const f0 = kind === "in" ? 72 : 36, f1 = kind === "in" ? 34 : 88;
                o1.type = "sawtooth"; o2.type = "square";
                o1.frequency.setValueAtTime(f0, t); o1.frequency.exponentialRampToValueAtTime(f1, t + sec);
                o2.frequency.setValueAtTime(f0 / 2, t); o2.frequency.exponentialRampToValueAtTime(f1 / 2, t + sec);
                f.type = "lowpass"; f.frequency.value = 420; f.Q.value = 2;
                if (kind === "in") { g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + sec * .75); g.gain.exponentialRampToValueAtTime(v * .3, t + sec); g.gain.exponentialRampToValueAtTime(.0001, t + sec + 1.2); }
                else { g.gain.setValueAtTime(v * .35, t); g.gain.exponentialRampToValueAtTime(v, t + sec * .35); g.gain.exponentialRampToValueAtTime(.0001, t + sec); }
                o1.connect(f); o2.connect(f); f.connect(g); g.connect(out); [o1, o2].forEach(o => { o.start(t); o.stop(t + sec + 1.3); });
                noise(t, sec, 1500, .05, { q: .6, attack: sec * (kind === "in" ? .7 : .3) });
            },
            stop() {
                section = "off"; clearInterval(timer); timer = null;
                Object.keys(amb).forEach(stopAmb);
            },
        };
    })();

    // ================= показ =================
    let R = null;                                   // текущий показ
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
            <div class="plg-vig"></div>
            <div class="plg-siren"><i></i><i></i></div>
            <div class="plg-grain"></div>
            <div class="plg-flash"></div>
            <div class="plg-black on"></div>
            <div class="plg-bars"><i></i><i></i></div>
            <div class="plg-hud"></div>
            <div class="plg-name"></div>
            <div class="plg-card"></div>
            <div class="plg-cap"></div>
            <div class="plg-phone"></div>
            <div class="plg-toast"></div>
            <div class="plg-title"></div>
            <div class="plg-start"></div>
            <button class="plg-skip" type="button">Пропустить <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M4 5l9 7-9 7zM14 5l9 7-9 7z"/></svg></button>`;
        document.body.appendChild(el);
        document.body.classList.add("plg-on");
        el.querySelector(".plg-skip").onclick = () => skip(r);
        // плёночное зерно: шум один раз в картинку
        try {
            const c = document.createElement("canvas"); c.width = c.height = 128;
            const x = c.getContext("2d"), img = x.createImageData(128, 128);
            for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255 | 0; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
            x.putImageData(img, 0, 0);
            el.querySelector(".plg-grain").style.backgroundImage = `url(${c.toDataURL()})`;
        } catch (e) {}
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
    function film(r, on) { q(r, ".plg-grain").classList.toggle("on", on); q(r, ".plg-vig").classList.toggle("on", on); }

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
    // карточка на чёрном: текст печатается по буквам, слова переносятся целиком
    async function card(r, text, ms = 2400, cls = "") {
        if (!live(r)) return;
        const box = q(r, ".plg-card");
        box.className = `plg-card on ${cls}`;
        text = tr(text);
        let k = 0;
        box.innerHTML = `<div class="pc-in">${text.split(" ").map(w => `<span class="w">${[...w].map(ch => `<i style="--i:${k++}">${esc(ch)}</i>`).join("")}</span>`).join(" ")}</div>`;
        for (let i = 0; i < k; i += 3) setTimeout(() => live(r) && A.type(), i * 28);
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
            c.innerHTML = `<small>${esc(tr(label))}</small><b>${rub(value)}</b>`; c.dataset.v = value;
            hud.appendChild(c); requestAnimationFrame(() => c.classList.add("on"));
        }
        return c;
    }
    function chipLabel(r, key, label) {
        const c = r.el.querySelector(`.plg-hud [data-k="${key}"] small`); if (c) c.textContent = tr(label);
    }
    function countChip(r, key, to, ms = 900) {
        const c = r.el.querySelector(`.plg-hud [data-k="${key}"]`); if (!c) return;
        const from = Number(c.dataset.v) || 0, b = c.querySelector("b"), t0 = performance.now();
        c.dataset.v = to; c.classList.remove("bump"); void c.offsetWidth; c.classList.add("bump");
        const f = now => { const k = clamp((now - t0) / ms, 0, 1); b.textContent = rub(lerp(from, to, easeOut(k))); if (k < 1 && R === r) requestAnimationFrame(f); };
        requestAnimationFrame(f);
    }
    // стоп-кадр с именем: сцена замирает, картинка бледнеет, имя вылетает плашкой
    async function nameTag(r, S, name, sub, side = "left", ms = 1500) {
        if (!live(r)) return;
        const el = q(r, ".plg-name");
        el.className = `plg-name ${side}`;
        el.innerHTML = `<b>${esc(tr(name))}</b><small>${esc(tr(sub))}</small>`;
        void el.offsetWidth; el.classList.add("on");
        const cv = S.renderer.domElement, sp = S.speed;
        cv.classList.add("plg-frz"); S.speed = 0; A.freeze(); hapt("medium");
        await wait(ms);
        cv.classList.remove("plg-frz"); if (live(r)) S.speed = sp || 1;
        el.classList.remove("on");
    }
    // молния: вспышка на весь кадр, небо светлеет, через миг — гром
    function lightning(r, S) {
        if (!live(r)) return;
        const f = q(r, ".plg-flash"); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go");
        const hemi = S.scene.children.find(o => o.isHemisphereLight);
        if (hemi) {
            const i0 = hemi.intensity;
            [[0, 4], [80, 1.4], [150, 3], [300, 1]].forEach(([ms, k]) => setTimeout(() => { hemi.intensity = i0 * k; }, ms));
        }
        A.thunder(); hapt("heavy");
    }
    // сообщение в телефоне поверх монтажа
    async function toast(r, who, text, ms = 1900) {
        if (!live(r)) return;
        const t = q(r, ".plg-toast");
        t.innerHTML = `<div class="av">${esc(tr(who)).slice(0, 1)}</div><div><b>${esc(tr(who))}</b><span>${esc(tr(text))}</span></div>`;
        t.classList.add("on"); A.tap(); hapt("light");
        await wait(ms);
        t.classList.remove("on");
    }

    // ================= ночь: дождь, отражения, фонари, фары, мигалки =================
    // свет в дожде: конус с мягким краем, ярче у источника (фонари, фары)
    function volMat(T, color, a, len) {
        return new T.ShaderMaterial({
            uniforms: { uC: { value: new T.Color(color) }, uA: { value: a }, uLen: { value: len } },
            vertexShader: `varying float vH; varying vec3 vN; varying vec3 vV;
                void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vH = position.y; vN = normalize(mat3(modelMatrix) * normal);
                  vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }`,
            fragmentShader: `uniform vec3 uC; uniform float uA, uLen; varying float vH; varying vec3 vN; varying vec3 vV;
                void main() { float t = clamp(.5 - vH / uLen, 0.0, 1.0);
                  float e = pow(abs(dot(normalize(vN), normalize(vV))), 1.5);
                  gl_FragColor = vec4(uC, uA * e * pow(1.0 - t, 1.6) * smoothstep(0.0, .06, t)); }`,
            transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide,
        });
    }
    // асфальт и плитка — мокрые: блестят под фонарями
    function wetStreet(S) {
        S.scene.traverse(o => {
            if (!o.isMesh || !o.material || !o.material.isMeshStandardMaterial || !o.geometry || o.geometry.type !== "PlaneGeometry") return;
            const p = o.geometry.parameters;
            if (p.width === 240 && p.height === 240) { o.material.roughness = .38; o.material.metalness = .14; o.material.color.set("#80869a"); }
            else if (p.width === 240) { o.material.roughness = .5; o.material.metalness = .1; o.material.color.set("#9da2ae"); }
        });
    }
    function fxKit(T, S, K) {
        const glowT = K.glows(T);
        // отражение огня на мокром асфальте — полоса от подножия огня к зрителю
        const streakT = (() => {
            const c = document.createElement("canvas"); c.width = 32; c.height = 128;
            const x = c.getContext("2d"), img = x.createImageData(32, 128);
            for (let j = 0; j < 128; j++) for (let i = 0; i < 32; i++) {
                const u = (i + .5) / 32 - .5, v = j / 127;                 // v: 0 — конец у зрителя, 1 — у огня
                const a = Math.exp(-u * u / .05) * (v < .3 ? v / .3 : 1) * (.4 + .6 * v) * (1 - .5 * Math.pow(Math.max(0, v - .86) / .14, 2));
                const o = (j * 32 + i) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = 255; img.data[o + 3] = Math.round(clamp(a, 0, 1) * 255);
            }
            x.putImageData(img, 0, 0);
            return new T.CanvasTexture(c);
        })();
        const streaks = [], tmp = new T.Vector3();
        function streak(color, at, k, w = .8, maxLen = 9) {
            const m = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: streakT, color, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
            m.rotation.order = "YXZ"; m.renderOrder = 1; m.visible = false; S.scene.add(m);
            const o = { m, at, k, w, maxLen }; streaks.push(o); return o;
        }
        S.every(() => {
            const c = S.camera.position;
            for (const s of streaks) {
                const p = s.at(tmp), ki = p ? s.k() : 0;
                if (!p || ki < .02) { s.m.visible = false; continue; }
                const dx = c.x - p.x, dz = c.z - p.z, D = Math.hypot(dx, dz) || 1;
                const len = Math.min(s.maxLen, D * .85, p.y * 2.4 + 1.4), ux = dx / D, uz = dz / D;
                s.m.visible = true;
                s.m.position.set(p.x + ux * len * .5, .085, p.z + uz * len * .5);
                s.m.rotation.set(-Math.PI / 2, Math.atan2(-ux, -uz), 0);
                s.m.scale.set(s.w * 1.3 * (1 + p.y * .08), len, 1);
                s.m.material.opacity = Math.min(1, ki);
            }
        });
        // ливень: косые штрихи вокруг того места, куда смотрит камера
        function rain(n = 1100) {
            const pos = new Float32Array(n * 6), sd = new Float32Array(n * 3), Rr = 9, H = 10, mod = (a, m) => ((a % m) + m) % m;
            for (let i = 0; i < n; i++) { sd[i * 3] = Math.random() * 2 * Rr; sd[i * 3 + 1] = Math.random() * H; sd[i * 3 + 2] = Math.random() * 2 * Rr; }
            const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(pos, 3));
            const L = new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x9fb2d4, transparent: true, opacity: .3, blending: T.AdditiveBlending, depthWrite: false }));
            L.frustumCulled = false; S.scene.add(L);
            const fw = new T.Vector3();
            S.every(dt => {
                const c = S.camera.position; S.camera.getWorldDirection(fw);
                const cx = c.x + fw.x * 6, cz = c.z + fw.z * 6, vy = 14 * dt;
                for (let i = 0; i < n; i++) {
                    let y = sd[i * 3 + 1] - vy; if (y < 0) y += H; sd[i * 3 + 1] = y;
                    const x = cx - Rr + mod(sd[i * 3] - cx, 2 * Rr), z = cz - Rr + mod(sd[i * 3 + 2] - cz, 2 * Rr), o = i * 6;
                    pos[o] = x + .07; pos[o + 1] = y + .5; pos[o + 2] = z;
                    pos[o + 3] = x; pos[o + 4] = y; pos[o + 5] = z;
                }
                g.attributes.position.needsUpdate = true;
            });
            return L;
        }
        // фонарь: столб, плафон, ореол, конус света в дожде, пятно и блик на асфальте
        function lamp(x, z, dir, i = 1.6) {
            const poleM = new T.MeshStandardMaterial({ color: 0x15171c, roughness: .4, metalness: .5 });
            const add = (geo, mat, px, py, pz) => { const m = new T.Mesh(geo, mat); m.position.set(px, py, pz); S.scene.add(m); return m; };
            add(new T.CylinderGeometry(.06, .08, 5, 8), poleM, x, 2.5, z);
            add(new T.BoxGeometry(.08, .08, 1.3), poleM, x, 4.95, z + dir * .6);
            add(new T.BoxGeometry(.5, .12, .28), poleM, x, 4.9, z + dir * 1.2);
            const hx = x, hy = 4.82, hz = z + dir * 1.2;
            const bulb = add(new T.PlaneGeometry(.42, .2), new T.MeshBasicMaterial({ color: 0xffe6b8 }), hx, hy, hz); bulb.rotation.x = Math.PI / 2;
            const gl = new T.Sprite(new T.SpriteMaterial({ map: glowT, color: 0xffc27a, transparent: true, opacity: .85, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
            gl.scale.set(3.6, 3.6, 1); gl.position.set(hx, hy - .05, hz); S.scene.add(gl);
            add(new T.ConeGeometry(2.3, 4.7, 28, 1, true), volMat(T, 0xffc68a, .07, 4.7), hx, hy - 2.35, hz);
            const pool = add(new T.CircleGeometry(3.2, 32), new T.MeshBasicMaterial({ map: glowT, color: 0xffa95a, transparent: true, opacity: .24, blending: T.AdditiveBlending, depthWrite: false }), hx, .09, hz + dir * .3);
            pool.rotation.x = -Math.PI / 2;
            const pl = new T.PointLight(0xffbf80, i, 19, 1.2); pl.position.set(hx, hy - .25, hz); S.scene.add(pl);
            const head = new T.Vector3(hx, hy, hz);
            streak(0xffc890, v => v.copy(head), () => .75, 1.1, 11);
            return { pl, head };
        }
        const headsOf = car => { const g = car.rig || {}; return g.heads && g.heads.length === 2 ? g.heads : [[2.27, .59, -.56], [2.27, .59, .56]]; };
        const tailsOf = car => { const g = car.rig || {}; return g.tails && g.tails.length === 2 ? g.tails : [[-2.27, .77, -.67], [-2.27, .77, .67]]; };
        // огни машины отражаются в лужах
        function carLights(car) {
            const hd = headsOf(car), tl = tailsOf(car);
            const Hp = new T.Vector3(hd[0][0] + .1, hd[0][1], 0), Tp = new T.Vector3(tl[0][0] - .05, tl[0][1], 0);
            const vis = () => car.root.visible;
            streak(0xffeccc, v => vis() ? v.copy(Hp).applyMatrix4(car.body.matrixWorld) : null, () => car.lights * .85, 1.0, 8);
            streak(0xff2a18, v => vis() ? v.copy(Tp).applyMatrix4(car.body.matrixWorld) : null, () => Math.max(car.lights * .45, car.uni.uBrake.value * .9), .8, 6);
        }
        // фары в дожде: два конуса света вперёд и чуть вниз
        function beams(car, len = 9, a = .085) {
            const mat = volMat(T, 0xfff0d2, 0, len), tilt = .05;
            const cones = headsOf(car).map(h => {
                const c = new T.Mesh(new T.ConeGeometry(1.35, len, 20, 1, true), mat);
                c.rotation.z = Math.PI / 2 - tilt;
                c.position.set(h[0] + .05 + Math.cos(tilt) * len / 2, h[1] - Math.sin(tilt) * len / 2, h[2]);
                car.body.add(c); return c;
            });
            S.every(() => { const v = clamp((car.lights - .6) / .4, 0, 1) * a; mat.uniforms.uA.value = v; cones.forEach(c => { c.visible = v > .002; }); });
        }
        // мигалка ДПС: синяя-синяя, красная-красная; свет ложится на асфальт, людей и соседние кузова
        function lightBar(car) {
            const g = new T.Group(); g.position.set(-.25, 1.47, 0); car.body.add(g);
            g.add(new T.Mesh(new T.BoxGeometry(.24, .06, 1.0), new T.MeshStandardMaterial({ color: 0x222428, roughness: .5 })));
            const red = new T.MeshBasicMaterial({ color: 0x400806 }), blue = new T.MeshBasicMaterial({ color: 0x061040 });
            const lR = new T.Mesh(new T.BoxGeometry(.2, .08, .42), red); lR.position.set(0, .06, .24); g.add(lR);
            const lB = new T.Mesh(new T.BoxGeometry(.2, .08, .42), blue); lB.position.set(0, .06, -.24); g.add(lB);
            const spr = (c, z) => { const s = new T.Sprite(new T.SpriteMaterial({ map: glowT, color: c, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, fog: false })); s.scale.set(2.4, 2.4, 1); s.position.set(0, .09, z); g.add(s); return s; };
            const gR = spr(0xff2a20, .26), gB = spr(0x2a5cff, -.26);
            const pR = new T.PointLight(0xff2a1a, 0, 18, 1.4), pB = new T.PointLight(0x2a4dff, 0, 18, 1.4);
            pR.position.set(-.25, 1.75, .55); pB.position.set(-.25, 1.75, -.55); car.body.add(pR, pB);
            const st = { on: false, t: 0, r: 0, b: 0 };
            const wr = new T.Vector3(), wb = new T.Vector3(), PR = new T.Vector3(-.25, 1.6, .5), PB = new T.Vector3(-.25, 1.6, -.5);
            streak(0xff3020, v => st.on ? v.copy(PR).applyMatrix4(car.body.matrixWorld) : null, () => st.r, 1.3, 10);
            streak(0x3060ff, v => st.on ? v.copy(PB).applyMatrix4(car.body.matrixWorld) : null, () => st.b, 1.3, 10);
            S.every(dt => {
                st.t += dt;
                const ph = (st.t * 2.1) % 1;
                st.b = st.on && (ph < .1 || (ph > .17 && ph < .27)) ? 1 : 0;
                st.r = st.on && ((ph > .5 && ph < .6) || (ph > .67 && ph < .77)) ? 1 : 0;
                red.color.setRGB(.25 + st.r * 1.5, .03 + st.r * .1, .02); blue.color.setRGB(.02, .05 + st.b * .25, .25 + st.b * 1.5);
                gR.material.opacity = st.r * .95; gB.material.opacity = st.b * .95;
                pR.intensity = st.r * 2.7; pB.intensity = st.b * 3.1;
                wr.copy(PR).applyMatrix4(car.body.matrixWorld); wb.copy(PB).applyMatrix4(car.body.matrixWorld);
                S.shared.uP0.value.copy(wr); S.shared.uC0.value.set(st.r * 1.7, st.r * .12, st.r * .06);
                S.shared.uP1.value.copy(wb); S.shared.uC1.value.set(st.b * .1, st.b * .32, st.b * 1.9);
            });
            return st;
        }
        // пачка пятитысячных
        function wad() {
            const m = new T.Mesh(new T.BoxGeometry(.075, .15, .032), new T.MeshStandardMaterial({ color: 0xc7704a, roughness: .75 }));
            const band = new T.Mesh(new T.BoxGeometry(.078, .03, .034), new T.MeshStandardMaterial({ color: 0xf1eee6, roughness: .8 })); m.add(band);
            m.position.set(0, -.05, 0); return m;
        }
        return { rain, lamp, carLights, beams, lightBar, wad, streak };
    }
    const grip = p => (p.torch && p.torch.parent) || p.root;

    // машина едет как машина: задняя ось идёт по гладкой кривой z = f(x), кузов — по касательной,
    // передние колёса подруливают по кривизне, колёса катятся по пройденному пути
    const axles = car => { const xs = car.wheels.map(w => w.piv.position.x); const fr = Math.max(...xs), re = Math.min(...xs); return { b: -re, L: Math.max(1.5, fr - re) }; };
    const rearOf = car => { const { b } = axles(car), a = car.root.rotation.y, p = car.root.position; return { x: p.x - Math.cos(a) * b, z: p.z + Math.sin(a) * b, m: -Math.tan(a) }; };
    // кривая Эрмита: из (x0, z0) с наклоном m0 в (x1, z1) с наклоном m1, дальше — прямо
    const curve = (x0, z0, m0, x1, z1, m1) => x => {
        if (x <= x0) return z0 + m0 * (x - x0);
        if (x >= x1) return z1 + m1 * (x - x1);
        const h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
        return (2 * t3 - 3 * t2 + 1) * z0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * z1 + (t3 - t2) * h * m1;
    };
    function drive(S, car, f, x0, x1, dur, prof = "io", onK) {
        const { b, L } = axles(car), dir = x1 >= x0 ? 1 : -1;
        const E = { in: k => k * k, out: k => 1 - (1 - k) * (1 - k), lin: k => k, io: k => k * k * (3 - 2 * k) }[prof] || (k => k);
        const th = x => { const e = .05, m = (f(x + e) - f(x - e)) / (2 * e); return Math.atan2(-m * dir, dir); };
        let px = x0, pz = f(x0);
        const put = x => {
            const z = f(x), a = th(x);
            car.root.position.set(x + Math.cos(a) * b, 0, z - Math.sin(a) * b);
            car.root.rotation.y = a;
            const e = .3 * dir, a2 = th(x + e);
            let da = a2 - a; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
            car.steerTo(clamp(Math.atan(L * da / Math.hypot(e, f(x + e) - z)), -.55, .55));
            car.roll(Math.hypot(x - px, z - pz)); px = x; pz = z;
        };
        put(x0);
        return S.tween(dur, k => { put(lerp(x0, x1, E(k))); if (onK) onK(k); }).then(() => car.steerTo(0));
    }

    // ================= ночь: декорации =================
    function prefetch() {
        const md = car => CarModel.fetchModel(CarModel.urlFor(car)).catch(() => null);
        return Promise.all([
            window.Meet3D ? Meet3D.preload() : Promise.reject(new Error("нет 3D")),
            window.People ? People.load().catch(() => null) : null,
            md({ legend: "w140" }), md({ legend: "e38" }), md({ legend: "kopeika" }),
        ]).then(([, , w140, e38, kop]) => ({ w140, e38, kop }));
    }

    async function setupNight(r, pre) {
        if (!live(r)) return null;
        const K = Meet3D.kit();
        const C = await Meet3D.cine(NIGHT, () => live(r));
        if (!C) return null;
        const { T, S, person } = C;
        S.speed = S.base = 1;
        S.focusAt(.46); S.topInset = () => hudBottom(r);
        const data = await Promise.race([pre, wait(6000).then(() => ({}))]).catch(() => ({}));
        if (!live(r)) { Meet3D.close(); return null; }
        S.scene.fog.near = 7; S.scene.fog.far = 52;
        wetStreet(S);
        await frame(); if (!live(r)) { Meet3D.close(); return null; }
        const FX = fxKit(T, S, K);
        FX.rain();
        const lampA = FX.lamp(7.4, 1.85, -1, 2.3), lampB = FX.lamp(-19.6, 1.85, -1, 2.0);
        // мягкий свет на лица — как в кино: переезжает со сценой
        const face = new T.PointLight(0xffe2c4, 1.25, 9, 1.6); S.scene.add(face);
        // поток по дальней полосе: одна скорость и ровный шаг — никто ни в кого не въезжает
        const flow = ["#8a96a8", "#c43a31", "#d9dee6"].map((c, i) => {
            const A2 = K.makeCar(T, S, c); A2.setLights(1); A2.root.rotation.y = Math.PI;
            A2.root.position.set(-48 + i * 36, 0, -5.3); S.scene.add(A2.root); FX.carLights(A2); return A2;
        });
        S.every(dt => flow.forEach(car => { const p = car.root.position; p.x -= 10 * dt; car.roll(10 * dt); if (p.x < -66) p.x += 108; }));
        // «шестисотый» Ашота, «бумер» и ДПС (ДПС ждёт за кадром: свет его мигалки — свет сцены, не прячем)
        const ash = K.makeCar(T, S, "#101114", data.w140 ? { data: data.w140 } : {}); S.scene.add(ash.root);
        ash.root.position.set(3.4, 0, .05); ash.setLights(.3); FX.carLights(ash); FX.beams(ash);
        const boomer = K.makeCar(T, S, BOOMER, data.e38 ? { data: data.e38 } : {}); S.scene.add(boomer.root);
        boomer.root.position.set(-24, 0, .05); FX.carLights(boomer); FX.beams(boomer);
        const cop = K.makeCar(T, S, "#e9edf2"); S.scene.add(cop.root);
        cop.uni.uStripe.value.set(.06, .22, .7, 1);
        cop.root.position.set(-95, 0, -2.1); FX.carLights(cop); FX.beams(cop);
        const bar = FX.lightBar(cop);
        await frame(); if (!live(r)) { Meet3D.close(); return null; }
        // люди
        const L = K.looks("Пётр");
        const me = person(T, L.me), ashot = person(T, ASHOT), seller = person(T, SELLER), officer = person(T, COP);
        S.people.me = me; S.people.ash = ashot; S.people.sel = seller; S.people.cop = officer;
        [me, ashot, seller, officer].forEach(p => S.scene.add(p.root));
        me.root.visible = seller.root.visible = false;
        if (officer.torch) officer.torch.visible = true;                       // фонарик горит с самого начала: без перестройки света потом
        officer.root.position.set(-96, 0, 1.2);
        ashot.root.position.set(2.75, 0, 2.45); ashot.heading = Math.PI; ashot.ground = K.groundAt(2.45);
        const wad = FX.wad(); grip(ashot).add(wad);
        if (officer.beam) officer.beam.visible = false;                        // луч фонарика — пятном на лицах, без конуса
        await frame(); if (!live(r)) { Meet3D.close(); return null; }
        // шейдеры — сейчас, пока чёрный экран, а не рывком в первом кадре
        try { S.renderer.compile(S.scene, S.camera); } catch (e) {}
        return { K, T, S, FX, ash, boomer, cop, bar, me, ashot, seller, officer, lampA, lampB, wad, face };
    }

    // ================= сцена 1: займ =================
    async function sceneLoan(r, X) {
        const { K, S, me, ashot, wad } = X;
        const { walk, arm } = K;
        const alive = () => live(r) && Meet3D.active;
        A.section("noir");
        film(r, true);
        me.root.visible = true; me.root.position.set(-7.2, 0, 2.38); me.heading = 0; me.ground = K.groundAt(2.38);
        S.shared.uP2.value.copy(X.lampA.head); S.shared.uC2.value.set(1.15, .82, .5);    // фонарь бликует на «шестисотом»
        X.face.position.set(1.9, 2.5, 4.6);
        S.cut({ pos: [-8.5, 7.2, 8.8], look: [2.4, 1.1, .9], abs: true });
        S.move({ pos: [-2.6, 1.75, 6.9], look: [2.0, 1.25, 1.8], abs: true }, 5.0);
        const gw = walk(S, "me", [[1.2, 2.36]], 1.45);
        await black(r, false, 1200);
        bars(r, true);
        chip(r, "money", "в кармане", 50000);
        await S.wait(2.2); if (!alive()) return;
        await nameTag(r, S, "Ашот", "даёт в долг. И всегда находит", "right"); if (!alive()) return;
        await gw; if (!alive()) return;
        me.watch = ashot; ashot.watch = me;
        S.move({ pos: [-.45, 1.68, 4.25], look: [2.65, 1.5, 2.45], abs: true }, 1.2);
        S.say("me", "Ашот, займи двести. Нашёл «бумер» почти даром!", 2.6); await S.wait(2.7); if (!alive()) return;
        // пачка из руки в руку
        S.move({ pos: [-1.2, 1.65, 3.9], look: [2.2, 1.2, 2.4], abs: true }, 1.0);
        S.say("ash", "Неделя, дорогой. Не подведи 😏", 2.2);
        await Promise.all([arm(S, "ash", "R", [1.0, .5, .3], .45), arm(S, "me", "R", [1.0, .5, .3], .45)]);
        grip(me).add(wad); A.cash(); hapt("light");
        countChip(r, "money", 250000, 700);
        chip(r, "debt", "долг Ашоту", 200000, "debt");
        await S.wait(.45);
        await Promise.all([arm(S, "ash", "R", null, .4), arm(S, "me", "R", null, .4)]);
        caption(r, "Двести тысяч. Под честное слово.", { hold: 2.3 });
        await S.wait(2.1);
    }

    // ================= сцена 2: «бумер» почти даром =================
    async function sceneDeal(r, X) {
        const { K, S, me, ashot, seller, ash, boomer, wad } = X;
        const { walk, arm, turnTo, angTo } = K;
        const alive = () => live(r) && Meet3D.active;
        await black(r, true, 400); if (!alive()) return;
        clearCap(r);
        ash.root.visible = false; ashot.root.visible = false;
        me.watch = null; me.root.visible = true; me.root.position.set(-27.8, 0, 2.4); me.heading = 0; me.ground = K.groundAt(2.4);
        if (wad.parent !== grip(me)) grip(me).add(wad);
        seller.root.visible = true; seller.root.position.set(-21.9, 0, 2.3); seller.heading = Math.PI; seller.ground = K.groundAt(2.3); seller.watch = me;
        S.shared.uP2.value.copy(X.lampB.head); S.shared.uC2.value.set(1.35, .95, .6);     // фонарь над мордой «бумера»
        X.face.position.set(-22.6, 2.5, 4.7);
        S.cut({ pos: [-16.6, .5, -2.5], look: [-24.2, .95, .2], abs: true });
        S.move({ pos: [-17.4, .58, -2.1], look: [-24.2, .95, .2], abs: true }, 4.2);
        A.section("deal");
        const gw = walk(S, "me", [[-23.25, 2.36]], 1.5);
        await black(r, false, 600);
        caption(r, "«Бумер». Двести тысяч. Почти даром.", { hold: 2.8 });
        await S.wait(2.3); if (!alive()) return;
        S.cut({ pos: [-22.5, 1.6, 6.6], look: [-22.6, 1.2, 2.3], abs: true });
        S.move({ pos: [-22.5, 1.55, 6.2], look: [-22.6, 1.2, 2.3], abs: true }, 3);
        await gw; if (!alive()) return;
        me.watch = seller;
        await nameTag(r, S, "Продавец", "документы — «завтра»", "left"); if (!alive()) return;
        S.say("sel", "Документы завтра подвезу. Бери, пока не увели 😉", 2.6); await S.wait(2.7); if (!alive()) return;
        S.say("me", "Беру!", 1.3);
        await Promise.all([arm(S, "me", "R", [1.0, .5, .3], .4), arm(S, "sel", "R", [1.0, .5, .3], .4)]);
        grip(seller).add(wad); A.cash(); hapt("light");
        countChip(r, "money", 50000, 700);
        S.pop(new X.T.Vector3(-22.6, 1.95, 2.33), "−200 000 ₽", 1.6, "r");
        await S.wait(.45);
        await Promise.all([arm(S, "me", "R", null, .35), arm(S, "sel", "R", null, .35)]);
        // продавец быстро уходит в темноту — с деньгами
        seller.watch = null;
        walk(S, "sel", [[-20.6, 2.95], [-11.5, 3.2]], 2.4).then(() => { seller.root.visible = false; });
        await S.wait(.7); if (!alive()) return;
        // ключ в руке: брелок, машина моргнула
        me.watch = null;
        await turnTo(S, "me", angTo(me.root.position, -24.2, .3), .35);
        S.move({ pos: [-20.0, 1.35, 4.9], look: [-24.8, .95, .2], abs: true }, 1.6);
        A.chirp();
        for (const v of [.9, 0, .9, 0]) { boomer.setLights(v); await S.wait(.16); }
        caption(r, "Лучшая сделка в жизни.", { hold: 1.9 });
        await S.wait(1.9); if (!alive()) return;
        caption(r, "Так ты думал.", { hold: 2 });
        await S.wait(.5);
        lightning(r, S);
        await S.wait(1.2);
    }

    // ================= сцена 3: мигалки =================
    async function scenePolice(r, X) {
        const { K, S, me, cop, bar, boomer, officer, seller } = X;
        const { walk, SND, angTo } = K;
        const alive = () => live(r) && Meet3D.active;
        seller.root.visible = false;
        me.root.visible = true; me.watch = null;
        if (Math.abs(me.root.position.x + 23.25) > .3) { me.root.position.set(-23.25, 0, 2.36); me.ground = K.groundAt(2.36); me.heading = angTo(me.root.position, -24.2, .3); }
        boomer.root.visible = true; boomer.root.position.set(-24, 0, .05); boomer.root.rotation.y = 0;
        X.face.position.set(-22.8, 2.5, 4.6);
        A.section("danger"); A.siren(6.5);
        bar.on = true; cop.setLights(1);
        // мигалки по краям кадра
        const sir = q(r, ".plg-siren");
        r.offSiren = S.every(() => { sir.style.setProperty("--r", bar.r); sir.style.setProperty("--b", bar.b); });
        // общий план: ты у «бумера», из дождя вылетает ДПС
        S.cut({ pos: [-18.4, 2.15, 7.6], look: [-27.4, 1.0, .1], abs: true });
        S.move({ pos: [-19.2, 1.95, 7.0], look: [-27.0, 1.0, .2], abs: true }, 3.2);
        const { b } = axles(cop), xEnd = -30.3 - b;
        A.pass(3, "in", .07);
        await drive(S, cop, curve(xEnd - 7.5, -2.1, 0, xEnd + 1.8, .1, 0), -72, xEnd, 3.0, "out", k => { cop.uni.uBrake.value = k > .55 ? 1 : 0; });
        cop.uni.uBrake.value = 0;
        if (!alive()) return;
        SND.play("door_open", .6);
        // инспектор с фонарём: из-за машины к тебе
        officer.root.position.set(-28.3, 0, -1.05); officer.heading = .3; officer.ground = 0;
        caption(r, "Машина в угоне", { big: true, cls: "danger", hold: 2.4 }); hapt("heavy");
        const ow = walk(S, "cop", [[-27.4, 1.0], [-24.55, 2.05]], 1.5);
        me.watch = officer;
        await S.wait(1.3);
        S.move({ pos: [-21.6, 1.66, 4.05], look: [-24.55, 1.5, 2.05], abs: true }, 1.3);
        await ow; if (!alive()) return;
        officer.watch = me;
        S.say("cop", "Гражданин! Машина в угоне. Документы?", 2.4); await S.wait(2.5); if (!alive()) return;
        S.cut({ pos: [-26.6, 1.62, 4.25], look: [-23.25, 1.48, 2.36], abs: true });
        S.say("me", "Как?! Я её только что купил…", 2.3); await S.wait(2.4); if (!alive()) return;
        await black(r, true, 450); if (!alive()) return;
        // уезжают: ДПС и «бумер», красные огни растворяются в дожде
        officer.watch = null; officer.root.position.set(-96, 0, 1.2);
        me.watch = null; me.heading = angTo(me.root.position, -14, -1.5);
        boomer.setLights(1);
        S.cut({ pos: [-36.8, 1.65, 5.3], look: [-21.5, 1.1, -.8], abs: true });
        S.move({ pos: [-36.2, 1.75, 5.0], look: [-17.5, 1.2, -1.2], abs: true }, 5);
        await black(r, false, 450);
        // первым трогается «бумер» (он впереди), ДПС — следом: никто никого не задевает
        const pb = rearOf(boomer);
        drive(S, boomer, curve(pb.x, pb.z, 0, pb.x + 9, -2.1, 0), pb.x, pb.x + 60, 4.4, "in");
        A.pass(4.4, "out", .06);
        caption(r, "Машину забрали. Продавца не нашли.", { hold: 2.8 });
        await S.wait(.8); if (!alive()) return;
        const pc = rearOf(cop);
        drive(S, cop, curve(pc.x, pc.z, pc.m, pc.x + 8, -2.1, 0), pc.x, pc.x + 62, 4.6, "in");
        await S.wait(2.1); if (!alive()) return;
        caption(r, "Деньги — тоже.", { hold: 1.8 });
        await S.wait(1.4);
        bar.on = false; if (r.offSiren) { r.offSiren(); r.offSiren = null; }
        sir.style.setProperty("--r", 0); sir.style.setProperty("--b", 0);
    }

    // ================= сцена 4: Ашот включает счётчик =================
    async function sceneAshot(r, X) {
        const { K, S, me, ash, ashot, cop, boomer } = X;
        const { SND, angTo } = K;
        const alive = () => live(r) && Meet3D.active;
        cop.root.position.set(-95, 0, -2.1); cop.setLights(0); boomer.root.visible = false;
        me.root.visible = true; me.root.position.set(-23.25, 0, 2.36); me.ground = K.groundAt(2.36); me.watch = null;
        me.heading = angTo(me.root.position, -32, -1.5);
        X.face.position.set(-23.0, 2.6, 3.6);
        A.section("tension");
        // «шестисотый» выходит из дождя, фары режут ливень — прямо в камеру
        ash.root.visible = true; ash.setLights(1);
        const { b } = axles(ash), xEnd = -23.1 - b;
        S.cut({ pos: [-15.6, .72, -.7], look: [-35, 1.0, -1.8], abs: true });
        S.move({ pos: [-16.0, .8, -.85], look: [-30, 1.0, -1.2], abs: true }, 3.3);
        A.pass(3.2, "in", .09);
        await drive(S, ash, curve(xEnd - 10, -2.1, 0, xEnd - 1, .05, 0), -76, xEnd, 3.3, "out", k => { ash.uni.uBrake.value = k > .6 ? 1 : 0; });
        ash.uni.uBrake.value = 0;
        if (!alive()) return;
        SND.play("door_open", .6);
        ashot.root.visible = true; ashot.root.position.set(-22.9, 0, -1.15); ashot.ground = 0; ashot.heading = -Math.PI / 2;
        ashot.watch = me; me.watch = ashot;
        me.root.position.set(-23.25, 0, 1.9); me.ground = K.groundAt(1.9);                  // шагнул к бордюру
        // разговор через крышу машины: длинный фокус, дождь между ними
        const ROOF = { pos: [-23.65, 2.0, 3.4], look: [-22.95, 1.66, -1.15], abs: true };
        S.cut(ROOF); S.zoom(1.6);
        await S.wait(.35);
        S.say("ash", "Слышал, дорогой. Неприятно 😏", 2.2); await S.wait(2.3); if (!alive()) return;
        S.say("ash", "Двести тысяч. Месяц. Потом — счётчик 🙂", 2.6);
        chipLabel(r, "debt", "долг Ашоту · месяц"); countChip(r, "debt", 200000, 300);
        await S.wait(2.7); if (!alive()) return;
        S.cut({ pos: [-21.9, 1.95, -3.4], look: [-23.25, 1.5, 1.9], abs: true }); S.zoom(1.4);
        S.say("me", "Отдам. Слово.", 1.8); await S.wait(1.9); if (!alive()) return;
        ashot.root.visible = false; ashot.watch = null; me.watch = null;
        SND.play("door_close", .65);
        S.cut(ROOF); S.zoom(1);
        await S.wait(.5); if (!alive()) return;
        S.move({ pos: [-22.0, 1.7, 5.5], look: [-12, 1.1, -1.2], abs: true }, 3.2);
        const pa = rearOf(ash);
        A.pass(4, "out", .09);
        drive(S, ash, curve(pa.x, pa.z, 0, pa.x + 9, -2.1, 0), pa.x, pa.x + 60, 4.0, "in");
        await S.wait(.7); if (!alive()) return;
        caption(r, "Ты вляпался.", { big: true, hold: 2.2 });
        await S.wait(2.2);
    }

    // ================= телефон: всё сначала, но с умом =================
    async function scenePhone(r, X) {
        const { K, S, me } = X;
        const { turnTo, arm, angTo } = K;
        const alive = () => live(r) && Meet3D.active;
        me.root.visible = true; me.watch = null;
        if (Math.abs(me.root.position.x + 23.25) > .3) { me.root.position.set(-23.25, 0, 2.36); me.ground = K.groundAt(2.36); }
        A.section("phone");
        const p0 = me.root.position;
        me.heading = Math.PI / 2 + .35;                                   // спиной к камере, лицом к дороге
        S.cut({ pos: [p0.x - .75, 1.6, p0.z + 2.6], look: [p0.x - .05, 1.38, p0.z - .05], abs: true });
        S.move({ pos: [p0.x - .9, 1.55, p0.z + 2.35], look: [p0.x - .05, 1.35, p0.z - .05], abs: true }, 2.2);
        arm(S, "me", "R", [1.15, 1.75, -.35], .45); me.nod = .32;
        await S.wait(.7); if (!alive()) return;
        await phone(r);
    }
    function phone(r) {
        return (async () => {
            if (!live(r)) return;
            const ph = q(r, ".plg-phone");
            const cars = [
                { brand: "ВАЗ", model: "2107", year: 2003, price: 48000, color_hex: "#d9d6cf", city: "Подольск" },
                { brand: "Daewoo", model: "Nexia", year: 2005, price: 45000, color_hex: "#c43a31", city: "Химки" },
                { brand: "BMW", model: "525i E34", as: "5 серии E34", year: 1991, price: 50000, color_hex: RUST, city: "Люберцы", hot: true },
                { brand: "ВАЗ", model: "2110", year: 2001, price: 42000, color_hex: "#2f5fb3", city: "Мытищи" },
                { brand: "Opel", model: "Vectra A", year: 1993, price: 39000, color_hex: "#8a96a8", city: "Балашиха" },
            ];
            const art = c => {
                const k = window.CarPhoto && CarPhoto.key({ brand: c.brand, model: c.as || c.model });
                return k ? `<span class="mk-photo" style="${CarPhoto.css(k, c.color_hex)}"></span>` : window.CarArt ? CarArt.svg({ ...c, name: `${c.brand} ${c.model}` }) : "";
            };
            ph.innerHTML = `<div class="pp-body">
                <div class="pp-head"><span>🚘</span><b>Авторынок</b><i>до 50 тыс.</i></div>
                <div class="pp-view"><div class="pp-list">${cars.map((c, i) => `<div class="pp-row ${c.hot ? "hot" : ""}" style="--i:${i}">
                    <div class="pp-ph">${art(c)}</div>
                    <div class="pp-tx"><b>${esc(c.brand)} ${esc(c.model)}</b><small>${c.year} · ${esc(c.city)}</small><em>${rub(c.price)}</em></div>
                    ${c.hot ? `<span class="pp-hot">СРОЧНО</span>` : ""}</div>`).join("")}</div></div>
                <div class="pp-chat">
                    <div class="pp-msg me" style="--d:0s">VIN и ПТС покажете?</div>
                    <div class="pp-msg them" style="--d:.6s">Конечно, приезжай 👍</div>
                    <div class="pp-msg me" style="--d:1.3s">Беру за пятьдесят 🤝</div>
                    <div class="pp-pay" style="--d:2s">✓ Оплачено · −50 000 ₽</div>
                </div>
            </div>`;
            ph.classList.add("on");
            caption(r, "Теперь — с умом.", { hold: 3 });
            await wait(1300); if (!live(r)) return;
            ph.classList.add("pick"); A.tap(); hapt("light");
            await wait(900); if (!live(r)) return;
            ph.classList.add("chat"); A.tap();
            setTimeout(() => live(r) && A.tap(), 600); setTimeout(() => live(r) && A.tap(), 1300);
            await wait(2050); if (!live(r)) return;
            A.cash(); countChip(r, "money", 0, 700);
            caption(r, "Купи дёшево.", { big: true, hold: 2 });
            await wait(1700);
            ph.classList.remove("on");
            await wait(400);
        })();
    }

    // ================= гараж: почини, отполируй, продай дороже =================
    async function garage(r) {
        if (!live(r)) return;
        await black(r, true, 500);
        A.stopAmb("rain"); A.section("work");
        clearCap(r);
        const K = Meet3D.kit();
        const C = await Meet3D.cine(K.PAL.garage, () => live(r));
        if (!C) return;
        const { T, S, person } = C;
        const { walk, arm, SND } = K;
        const alive = () => live(r) && Meet3D.active;
        S.speed = S.base = 1; S.focusAt(.46); S.topInset = () => hudBottom(r);
        film(r, true); bars(r, true);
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
        try { S.renderer.compile(S.scene, S.camera); } catch (e) {}                 // шейдеры — пока экран чёрный
        S.move({ pos: [5.37, 2.52, 2.6], look: [2.3, .95, .2], abs: true }, 4);
        await black(r, false, 600);
        caption(r, "Первое «ведро». Ночь в гараже.", { hold: 2.4 });
        SND.play("hood_open", .7);
        if (car.engine) car.engine.visible = true;                              // мотор показывается, только когда капот открыт
        await S.tween(.9, k => { car.hinge.rotation.z = 1.0 * easeOut(k); });
        me.lean = .5; me.nod = .2;
        await arm(S, "me", "R", [1.1, .9, .1], .3);
        spk.on = true;
        for (let i = 0; i < 6; i++) setTimeout(() => alive() && SND.spark(), i * 330);
        await S.wait(.6); if (!alive()) return;
        caption(r, "Почини.", { big: true, hold: 1.9 });
        await S.wait(1.9); if (!alive()) return;
        spk.on = false; me.lean = 0; me.nod = 0; await arm(S, "me", "R", null, .3);
        SND.play("hood_close", .75);
        await S.tween(.45, k => { car.hinge.rotation.z = 1.0 * (1 - k * k); });
        car.hinge.rotation.z = 0;
        if (car.engine) car.engine.visible = false;
        // перекраска: горячая полоса идёт от морды к корме, камера едет вдоль борта вместе с ней
        walk(S, "me", [[3.55, -1.2], [3.4, -2.1]], 1.3);
        const WD = 3.2, wx = k => lerp(2.6, -2.6, k);
        S.rig(t => {
            const k = clamp(t / WD, 0, 1), x = lerp(2.0, -1.8, k);          // полоса чуть впереди камеры
            return { pos: new T.Vector3(x + .85, 1.15, 4.1), look: new T.Vector3(x, .72, .4) };
        }, .6);
        A.sparkle();
        caption(r, "Отполируй.", { big: true, hold: 2.2 });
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
        A.stopAmb("garage"); A.stopAmb("rain"); A.section("montage");
        q(r, ".plg-hud").classList.add("gone");
        bars(r, false); film(r, false);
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
        const money = m.querySelector(".pm-money"), t0 = performance.now(), D = 4900;     // к «Империи» на счету — уже миллиард
        const tickM = now => {
            const k = clamp((now - t0) / D, 0, 1), v = 180000 * Math.pow(1e9 / 180000, Math.pow(k, 1.6));
            money.textContent = rub(Math.round(v / (v > 1e6 ? 10000 : 1000)) * (v > 1e6 ? 10000 : 1000));
            if (k < 1 && live(r)) requestAnimationFrame(tickM);
        };
        requestAnimationFrame(tickM);
        const ST = [["✓", "Долг Ашоту закрыт", "ok"], ["🅿️", "Свой гараж"], ["🔧", "Своя СТО"], ["🏬", "Автосалон"], ["🏛️", "Империя"]];
        const box = m.querySelector(".pm-stamps");
        for (let i = 0; i < ST.length; i++) {
            await wait(i ? (i === 1 ? 1400 : 1000) : 450); if (!live(r)) return;
            const [ico, t, cls] = ST[i];
            box.querySelectorAll(".pm-stamp").forEach(s => s.classList.add("old"));
            const s = document.createElement("div"); s.className = `pm-stamp ${cls || ""}`;
            s.innerHTML = `<i>${ico}</i><b>${esc(t)}</b>`; box.appendChild(s);
            requestAnimationFrame(() => s.classList.add("on"));
            A.stamp(); hapt("medium");
            m.classList.remove("shake"); void m.offsetWidth; m.classList.add("shake");
            if (i === 0) toast(r, "Ашот", "Уважаю, дорогой 🤝", 1800);         // долг отдан — Ашот пишет сам
        }
        await wait(1100);
    }

    // ================= легенда: покрывало слетает с «копейки» =================
    async function legend(r, pre) {
        if (!live(r)) return;
        await black(r, true, 400);
        const m = q(r, ".plg-mont"); m.classList.remove("on"); m.innerHTML = "";
        A.section("legend");
        film(r, false); bars(r, false); q(r, ".plg-hud").classList.add("gone");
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
        caption(r, "Начнёшь с «ведра» за 50 тысяч. А закончишь — «копейкой» за миллиард.", { hold: 3.8 });
        await wait(3800);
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
                <p>Одна сделка — и ты должен Ашоту 200&nbsp;000&nbsp;₽.</p>
                <button class="ps-play" type="button"><i>▶</i><span>Смотреть</span></button>
                <span class="ps-hint">🔊 со звуком лучше · меньше двух минут</span>
                <button class="ps-skip" type="button">Пропустить</button>
            </div>`;
            s.classList.add("on");
            q(r, ".plg-skip").classList.add("gone");
            s.querySelector(".ps-play").onclick = () => { A.unlock(); hapt("medium"); s.classList.remove("on"); q(r, ".plg-skip").classList.remove("gone"); res(true); };
            s.querySelector(".ps-skip").onclick = () => { A.unlock(); s.classList.remove("on"); res(false); };
        });
    }

    // ================= сюжет целиком =================
    const NIGHT_SCENES = [["loan", sceneLoan], ["deal", sceneDeal], ["police", scenePolice], ["ashot", sceneAshot], ["phone", scenePhone]];
    async function story(r, pre) {
        // город собирается, пока идут титры на чёрном
        let city = null;
        const canGL = window.Meet3D && Meet3D.supported();
        const from = r.opts.from || "";
        const later = ["garage", "montage", "legend"].includes(from);
        let cityP = Promise.resolve(null);
        const build = () => { if (canGL && !later) cityP = pre.then(() => setupNight(r, pre)).then(x => (city = x)).catch(e => { console.warn("пролог: ночь", e); return null; }); };
        A.section("intro"); A.ambience("rain", .04);
        if (!from) {
            // первая карточка успевает проявиться до тяжёлой сборки города
            const c1 = card(r, "Месяц назад.", 1900, "kick");
            await wait(650); build();
            await c1;
            await card(r, "Ты думал, что разбираешься в машинах.", 2700);
        } else build();
        if (!live(r)) return;
        await Promise.race([cityP, wait(9000)]);
        if (city && live(r)) {
            const start = Math.max(0, NIGHT_SCENES.findIndex(([k]) => k === from));
            if (start > 0) {                                  // отладка: начать с середины
                chip(r, "money", "в кармане", start === 1 ? 250000 : 50000); chip(r, "debt", "долг Ашоту", 200000, "debt");
                bars(r, true); film(r, true); A.section("noir"); await black(r, false, 300);
            }
            try {
                for (let i = start; i < NIGHT_SCENES.length && live(r); i++) await NIGHT_SCENES[i][1](r, city);
            } catch (e) { console.warn("пролог: ночь", e); }
        } else if (live(r) && !later) {
            // без 3D — та же история словами
            await black(r, true, 1);
            chip(r, "money", "в кармане", 50000); chip(r, "debt", "долг Ашоту", 200000, "debt");
            caption(r, "Ты занял у Ашота 200 000 ₽ — и купил «бумер» в угоне.", { hold: 3.2 }); await wait(3400);
            caption(r, "Машину забрали. Долг остался.", { hold: 2.6 }); await wait(2800);
        }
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
                A.stopAmb("rain"); A.stopAmb("garage");
                ["plg-mont", "plg-phone", "plg-leg", "plg-toast", "plg-name"].forEach(c => q(r, "." + c).classList.remove("on"));
                q(r, ".plg-hud").classList.add("gone"); bars(r, false); film(r, false);
                clearCap(r);
            }
            q(r, ".plg-siren").style.cssText = "";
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
