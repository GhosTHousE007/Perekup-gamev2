// «Новая легенда!» — праздник, когда легенда встаёт в музей: выиграл «тёмную лошадку» на торгах,
// получил за сезон или купил на авторынке. Машина под покрывалом на подиуме, барабанная дробь —
// ткань слетает, под ней сама легенда со своим номером. Кнопка ведёт в музей, где её открывают на постаменте.
// Какие легенды ещё не праздновали — знает сервер (museum.seen), список приходит в /api/state → empire.new_legends.
window.LegendFX = (() => {
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const num = n => Math.round(Number(n) || 0).toLocaleString("ru-RU");
    const short = n => { n = Number(n) || 0; return n >= 1e9 ? `${(n / 1e9).toFixed(1).replace(/\.0$/, "").replace(".", ",")} млрд` : n >= 1e6 ? `${Math.round(n / 1e6)} млн` : num(n); };
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.notificationOccurred(k); } catch (e) {} };
    const CLOTH = { c: "#3d0a14", s: "#f3c46b" };          // бордовый бархат с золотым отливом, как чехлы в музее
    const queue = [], done = new Set();
    let cur = null, poll = null;

    // ---------- звук: синтез, без файлов ----------
    const S = (() => {
        let ctx = null;
        const on = () => { try { return localStorage.getItem("rp-sound") !== "0"; } catch (e) { return true; } };
        const ac = () => { try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== "running") ctx.resume()?.catch(() => {}); } catch (e) { return null; } return ctx; };
        function tone(freq, dur, vol, type = "sine", to, delay = 0, cut = 0) {
            const c = ac(); if (!c || !on()) return;
            const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + delay;
            o.type = type; o.frequency.setValueAtTime(freq, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
            g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            let last = o;
            if (cut) { const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.setValueAtTime(cut, t); f.frequency.exponentialRampToValueAtTime(cut * 3, t + .08); o.connect(f); last = f; }
            last.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
        }
        function noise(dur, freq, vol, delay = 0, q = 0.8) {
            const c = ac(); if (!c || !on()) return;
            const n = Math.max(1, Math.floor(c.sampleRate * dur)), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
            for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
            const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
            s.buffer = buf; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol;
            s.connect(f); f.connect(g); g.connect(c.destination); s.start(c.currentTime + delay);
        }
        // медь: пила через фильтр, который чуть раскрывается — «тру-ру-ру-руу»
        const brass = (f, d, v, at) => { tone(f, d, v, "sawtooth", null, at, 900); tone(f * 1.003, d, v * .6, "sawtooth", null, at, 1300); tone(f / 2, d, v * .5, "triangle", null, at); };
        return {
            unlock: ac,
            drum(sec) {               // барабанная дробь с нарастанием
                for (let t = 0; t < sec; t += 0.05) { const k = t / sec; noise(0.06, 210 + k * 140, 0.05 + k * k * 0.2, t, 1.4); }
            },
            hit() { tone(96, 0.7, 0.4, "sine", 42); noise(0.35, 260, 0.45, 0, 0.6); noise(0.9, 5200, 0.05, 0.02, 0.4); },
            swoosh() { noise(1.1, 480, 0.2, 0, 0.6); noise(0.9, 1300, 0.08, 0.12, 0.7); },
            fanfare() {
                [[392, 0, .18], [523.25, .14, .18], [659.25, .28, .18], [783.99, .42, .5]].forEach(([f, at, d]) => brass(f, d, 0.05, at));
                [523.25, 659.25, 783.99, 1046.5].forEach(f => brass(f, 1.5, 0.035, 0.95));
            },
            sparkle() { for (let i = 0; i < 10; i++) tone(1900 + Math.random() * 1800, 0.22, 0.025, "triangle", null, 0.05 + i * 0.08); },
        };
    })();

    // ---------- когда можно показать: не посреди торгов, 3D-сцены или другого окна ----------
    function canShow() {
        if (cur || !queue.length || document.visibilityState === "hidden") return false;
        if (typeof gameUnlocked !== "undefined" && !gameUnlocked) return false;
        // не посреди торгов и не в музее: туда игрок сам пошёл смотреть легенду — следующий праздник после выхода
        if (typeof currentScreen !== "undefined" && (currentScreen === "auction" || currentScreen === "museum")) return false;
        for (const m of [window.Meet3D, window.Museum3D, window.Electric3D]) if (m && m.active) return false;
        if (document.querySelector("#auc, .lvlpop:not(.hidden), .em-modal.on, .em-leg-card, .p3:not(.hidden), #plg")) return false;
        return true;
    }
    function tick() {
        if (canShow()) next();
        if (!queue.length && poll) { clearInterval(poll); poll = null; }
    }
    // список из состояния игры: что ещё не праздновали
    function offer(list) {
        (list || []).forEach(l => { if (l && l.key && !done.has(l.key) && !queue.some(q => q.key === l.key) && !(cur && cur.lg.key === l.key)) queue.push(l); });
        if (queue.length && !poll) poll = setInterval(tick, 1500);
        tick();
    }
    function next() { const lg = queue.shift(); if (lg) show(lg); }

    function markSeen(key) {
        done.add(key);
        if (typeof api === "function") api("/api/museum/seen", { method: "POST", body: JSON.stringify({ key }) }).catch(() => {});
    }

    function build(lg) {
        const el = document.createElement("div");
        el.className = "lfx"; el.id = "lfx";
        let plate = "";
        try { const c = lg.plate && window.CarModel && CarModel.plateCanvas(lg.plate); if (c) plate = c.toDataURL("image/png"); } catch (e) {}
        el.innerHTML = `
            <div class="lfx-rays"></div><div class="lfx-glow"></div>
            <div class="lfx-top">
                <small class="lfx-kick">🏛️ Экспонат №${(lg.slot ?? 0) + 1} в твоём музее</small>
                <h1 class="lfx-title"><span>Новая</span>легенда!</h1>
            </div>
            <div class="lfx-stage" id="lfx-stage"><canvas id="lfx-cv"></canvas><div class="lfx-flat"></div></div>
            <div class="lfx-card">
                <b class="lfx-name">${esc(lg.name)}</b>
                <div class="lfx-meta"><span>${esc(lg.year)}</span><span>${num(lg.mileage)} км</span><span>оценка ${short(lg.value)} ₽</span></div>
                ${plate ? `<img class="lfx-plate" src="${plate}" alt="${esc(lg.plate)}">` : ""}
                <p class="lfx-story">${esc(lg.story)}</p>
                <div class="lfx-btns">
                    <button class="primary-button lfx-go">🏛️ Смотреть в музее</button>
                    <button class="secondary-button lfx-ok">Круто!</button>
                </div>
            </div>
            <canvas class="lfx-fx"></canvas>
            <div class="lfx-flash"></div>`;
        document.body.appendChild(el);
        el.querySelector(".lfx-go").onclick = () => close(true);
        el.querySelector(".lfx-ok").onclick = () => close(false);
        return el;
    }

    async function show(lg) {
        const me = cur = { lg, el: build(lg), car: null, t0: performance.now(), revealed: false, fx: null };
        S.unlock();
        requestAnimationFrame(() => me.el.classList.add("on"));
        hapt("warning");
        setTimeout(() => { if (cur === me) S.drum(1.7); }, 250);
        let loaded = Promise.resolve();
        try {
            if (window.MenuCar && MenuCar.create) {
                const car = await MenuCar.create($("lfx-stage"), $("lfx-cv"), { podium: true, color: lg.color_hex, plate: lg.plate });
                if (cur !== me) { car.dispose(); return; }
                me.car = car;
                car.cover(true, CLOTH);
                loaded = car.setModelFor({ legend: lg.key, brand: lg.brand, model: lg.model, name: lg.name });
                car.ctl.zoom = 1.24; car.ctl.pitch = 0.17;          // машина крупнее, подиум — по краям
                car.ctl.frame = (now, c) => { c.yaw = 0.5 + (now - me.t0) * 0.00026; };
                car.start();
                me.el.classList.add("has3d");
            }
        } catch (e) { console.warn("LegendFX 3D", e); me.car = null; }
        if (!me.car) {                                   // без WebGL — силуэт машины из 2D-рисовалки
            const f = me.el.querySelector(".lfx-flat");
            if (f && window.CarArt) f.innerHTML = CarArt.svg({ ...lg, price: lg.value });
        }
        // дробь, пока грузится модель (не дольше пары секунд), — и покрывало слетает
        await Promise.race([Promise.all([loaded.catch(() => {}), wait(1900)]), wait(4500)]);
        if (cur === me) reveal(me);
    }

    function reveal(me) {
        me.revealed = true;
        if (me.car) me.car.uncover();
        S.swoosh(); setTimeout(() => S.hit(), 90); setTimeout(() => S.fanfare(), 300); setTimeout(() => S.sparkle(), 900);
        hapt("success");
        me.el.classList.add("rev");
        me.fx = confetti(me.el.querySelector(".lfx-fx"));
        markSeen(me.lg.key);
    }

    function close(go) {
        const me = cur; if (!me) return;
        cur = null;
        if (!me.revealed) markSeen(me.lg.key);
        if (me.car) { me.car.stop(); me.car.dispose(); me.car = null; }
        if (me.fx) me.fx();
        me.el.classList.remove("on"); me.el.classList.add("out");
        setTimeout(() => me.el.remove(), 380);
        if (go && window.Empire && Empire.openMuseum) Empire.openMuseum(0, { unveil: me.lg.slot ?? 0 });
        if (queue.length) setTimeout(tick, 900);
    }

    // ---------- конфетти: залп из-под покрывала и золотой дождь сверху ----------
    function confetti(cv) {
        if (!cv) return () => {};
        const pr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
        cv.width = Math.round(W * pr); cv.height = Math.round(H * pr);
        const x = cv.getContext("2d"); x.scale(pr, pr);
        const C = ["#ffd36b", "#fff1c1", "#ff9f32", "#f3c46b", "#ffffff", "#e8b04a", "#b98cf0"];
        const P = [], cx = W / 2, cy = H * 0.5;
        for (let i = 0; i < 150; i++) {               // залп от машины
            const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.3, v = 380 + Math.random() * 520;
            P.push({ x: cx + (Math.random() - 0.5) * 80, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 5 + Math.random() * 6, h: 8 + Math.random() * 8,
                     r: Math.random() * 6, vr: (Math.random() - 0.5) * 14, ph: Math.random() * 6, c: C[i % C.length], d: 0 });
        }
        for (let i = 0; i < 90; i++) {                // дождь сверху, чуть позже
            P.push({ x: Math.random() * W, y: -20 - Math.random() * H * 0.6, vx: (Math.random() - 0.5) * 60, vy: 90 + Math.random() * 120, w: 4 + Math.random() * 5,
                     h: 7 + Math.random() * 7, r: Math.random() * 6, vr: (Math.random() - 0.5) * 10, ph: Math.random() * 6, c: C[(i * 3) % C.length], d: 0.35 });
        }
        let last = performance.now(), t = 0, alive = true;
        function frame(now) {
            if (!alive) return;
            const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
            x.clearRect(0, 0, W, H);
            let any = false;
            for (const p of P) {
                if (t < p.d) { any = true; continue; }
                p.vy += 620 * dt; p.vx *= 1 - 1.6 * dt; p.vy *= 1 - 1.2 * dt;
                p.x += (p.vx + Math.sin(t * 3 + p.ph) * 26) * dt; p.y += p.vy * dt; p.r += p.vr * dt;
                if (p.y > H + 30) continue;
                any = true;
                x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.scale(1, Math.cos(t * 7 + p.ph));
                x.globalAlpha = Math.min(1, Math.max(0, 5 - t * 0.9)); x.fillStyle = p.c; x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
                x.restore();
            }
            if (any && t < 6.5) requestAnimationFrame(frame); else x.clearRect(0, 0, W, H);
        }
        requestAnimationFrame(frame);
        return () => { alive = false; };
    }

    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
    // звук в Telegram заводится только от касания: включаем его при первом же тапе по игре, праздник потом звучит сам
    const unlock = () => { const c = S.unlock(); if (c && c.state === "running") ["pointerdown", "touchend", "keydown"].forEach(e => document.removeEventListener(e, unlock, true)); };
    ["pointerdown", "touchend", "keydown"].forEach(e => document.addEventListener(e, unlock, true));
    return { offer, get showing() { return !!cur; }, _show: show };
})();
