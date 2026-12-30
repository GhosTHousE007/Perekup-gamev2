// «Номера»: пресс, гараж, рынок, альбом и слава. Номера рисует plate.js, 3D-пресс — press3d.js, всё решает сервер (plates_routes.py).
window.Nomera = (() => {
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const num = n => Math.round(Number(n) || 0).toLocaleString("ru-RU");
    const rub = n => `${num(n)} ₽`;
    const short = n => { n = Number(n) || 0; const f = (v, d) => v.toFixed(d).replace(/\.0+$|(\.\d*[1-9])0+$/, "$1").replace(".", ","); return n >= 1e9 ? `${f(n / 1e9, 2)} млрд` : n >= 1e6 ? `${f(n / 1e6, n >= 1e8 ? 0 : n >= 1e7 ? 1 : 2)} млн` : n >= 1e5 ? `${f(n / 1e3, 0)} тыс.` : num(n); };
    const plural = (n, a, b, c) => { n = Math.abs(n) % 100; const k = n % 10; return n > 10 && n < 20 ? c : k > 1 && k < 5 ? b : k === 1 ? a : c; };
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };
    const post = (url, body) => api(url, { method: "POST", body: JSON.stringify(body || {}) });
    const store = (k, v) => { try { if (v === undefined) return localStorage.getItem("nmr-" + k); localStorage.setItem("nmr-" + k, v); } catch (e) {} return null; };
    const pause = ms => new Promise(r => setTimeout(r, ms));
    const pl = (n, cls, w) => Plate.html(n, cls, w);
    const en = () => !!window.I18N && I18N.lang === "en", dot = n => String(n).replace(".", en() ? "." : ",");
    const times = x => `×${dot(Math.round(x * 100) / 100)}`;
    const ago = iso => { const m = Math.max(0, Math.round((Date.now() + skew - new Date(iso)) / 60000)); return m < 1 ? "только что" : m < 60 ? `${m} мин назад` : m < 1440 ? `${Math.floor(m / 60)} ч назад` : `${Math.floor(m / 1440)} дн. назад`; };
    const left = iso => { const s = Math.max(0, Math.ceil((new Date(iso) - Date.now() - skew) / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h} ч ${String(m).padStart(2, "0")} мин` : `${m}:${String(s % 60).padStart(2, "0")}`; };
    const BLAT = 4;                                                       // с этой ступени номер — блатной
    const TNAME = ["Рядовой", "Приметный", "Красивый", "Козырный", "Блатной", "Легендарный", "Неприкасаемый"];
    const tag = t => `<i class="nmr-tier nmr-t${t}">${TNAME[t]}</i>`;

    let H = null, tab = "press", from = "menu", skew = 0, timer = null;
    let five = false, reg = store("reg") || "";                           // reg — свой регион или пусто: какой выпадет

    // =================================================================
    // ЗВУК: всё синтезом, без файлов
    // =================================================================
    const S = (() => {
        let ctx = null, out = null, nb = null;
        const on = () => { try { return localStorage.getItem("rp-sound") !== "0"; } catch (e) { return true; } };
        function ac() {
            try {
                if (!ctx) { ctx = new (window.AudioContext || window.webkitAudioContext)(); out = ctx.createDynamicsCompressor(); out.threshold.value = -14; out.ratio.value = 5; out.connect(ctx.destination); }
                if (ctx.state !== "running") ctx.resume()?.catch(() => {});
            } catch (e) { return null; }
            return ctx;
        }
        function tone(f, d, v, type = "sine", to, at = 0) {
            const c = ac(); if (!c || !on()) return;
            const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at;
            o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
            g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + .006); g.gain.exponentialRampToValueAtTime(.0001, t + d);
            o.connect(g); g.connect(out); o.start(t); o.stop(t + d + .03);
        }
        function noise(d, f, v, at = 0, q = .9, type = "bandpass", to) {
            const c = ac(); if (!c || !on()) return;
            if (!nb) { nb = c.createBuffer(1, c.sampleRate, c.sampleRate); const x = nb.getChannelData(0); for (let i = 0; i < x.length; i++) x[i] = Math.random() * 2 - 1; }
            const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime + at;
            s.buffer = nb; s.loop = true; b.type = type; b.frequency.setValueAtTime(f, t); if (to) b.frequency.exponentialRampToValueAtTime(to, t + d); b.Q.value = q;
            g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + d); s.connect(b); b.connect(g); g.connect(out); s.start(t, Math.random() * .5); s.stop(t + d + .03);
        }
        let ticking = null;
        const chord = (list, d, v, at = 0, type = "triangle") => list.forEach((f, i) => tone(f, d, v, type, null, at + i * .012));
        return {
            unlock: ac, ctx: () => on() ? ac() : null,
            feed() { noise(.3, 900, .12, 0, 1.2, "bandpass", 2600); tone(150, .09, .16, "triangle", 90, .27); noise(.05, 2400, .14, .28); },
            ticks(run) { clearInterval(ticking); if (run) ticking = setInterval(() => { noise(.014, 2300 + Math.random() * 900, .09, 0, 2.5); }, 46); },
            lock(i) { tone(210 + i * 16, .07, .2, "square", 90); noise(.045, 1900, .22, 0, 1.6); },
            slam() {
                tone(105, .42, .95, "sine", 34); tone(58, .5, .6, "sine", 30); noise(.16, 420, .9, 0, .5, "lowpass");
                [517, 1183, 1741, 2633, 3911].forEach((f, i) => tone(f, .42 - i * .05, .075 - i * .01, "sine", f * .985, .004));
                noise(.6, 5200, .07, .1, .5, "highpass");
            },
            roll() { noise(.36, 500, .1, 0, .8, "bandpass", 1500); },
            show() { noise(.3, 700, .08, 0, .7, "bandpass", 2400); },
            print() { for (let i = 0; i < 4; i++) { noise(.028, 3300, .1, i * .036, 3); tone(118, .026, .05, "square", null, i * .036); } },
            stamp() { tone(130, .2, .6, "sine", 48); noise(.09, 800, .5, 0, .6, "lowpass"); },
            up(t) { tone([0, 520, 620, 740, 880, 1040, 1240][t] || 440, .16, .09, "triangle", ([0, 780, 930, 1110, 1320, 1560, 1860][t] || 660)); },
            coins() { for (let i = 0; i < 5; i++) tone(1900 + Math.random() * 900, .1, .045, "triangle", null, i * .05); },
            no() { tone(190, .16, .12, "square", 120); },
            win(t) {
                if (t < 1) return;
                const base = [0, 392, 440, 494, 523.25, 587.33, 659.25][t], arp = [1, 1.26, 1.5, 2, 2.52, 3][t < 3 ? "slice" : "slice"](0, t + 1);
                arp.forEach((k, i) => tone(base * k, .28, .1, "triangle", null, i * .075));
                if (t >= 3) chord([base, base * 1.26, base * 1.5, base * 2], 1.1, .045, arp.length * .075, "sawtooth");
                if (t >= 4) for (let i = 0; i < 3; i++) { tone(690, .26, .05, "sine", 1240, .12 + i * .52); tone(1240, .26, .05, "sine", 690, .38 + i * .52); }     // мигалка
                if (t >= 5) for (let i = 0; i < 16; i++) tone(2000 + Math.random() * 2600, .3, .022, "triangle", null, .5 + i * .07);
            },
        };
    })();

    // =================================================================
    // КАРКАС
    // =================================================================
    const ICON = {
        press: `<path d="M5 3h14v5H5zM8 8v4h8V8M4 21h16M6 17h12v4H6zM12 12v2"/>`, mine: `<path d="M3 21V9l9-6 9 6v12M7 21v-9h10v9M7 15h10M7 18h10"/>`,
        market: `<path d="M4 10v10h16V10M3 4h18l1 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM9 20v-6h6v6"/>`, album: `<path d="M4 4h16v16H4zM4 9.500h16M4 15h16M12 4v16"/>`,
        top: `<path d="M7 4h10v6a5 5 0 0 1-10 0zM7 6H3v1a4 4 0 0 0 4 4M17 6h4v1a4 4 0 0 1-4 4M12 15v4M8 21h8"/>`,
    };
    const TABS = [["press", "Пресс"], ["mine", "Гараж"], ["market", "Рынок"], ["album", "Альбом"], ["top", "Слава"]];
    function shell() {
        const el = $("screen-plates");
        if (el.firstElementChild) return;
        el.innerHTML = `<header class="nmr-head"><button class="nmr-back" data-a="back" aria-label="Назад">‹</button>
                <div class="nmr-news" id="nmr-news"></div><button class="nmr-bal" data-a="bank" id="nmr-bal">—</button></header>
            <div class="nmr-body" id="nmr-body"><div class="nmr-wait">Открываем цех…</div></div>
            <nav class="nmr-tabs">${TABS.map(([k, t]) => `<button data-a="tab" data-v="${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round">${ICON[k]}</svg><small>${t}</small><em id="nmr-b-${k}"></em></button>`).join("")}</nav>`;
        el.addEventListener("click", click);
    }
    function open(where) {
        if (typeof currentScreen !== "undefined" && currentScreen !== "plates") from = currentScreen === "home" ? "home" : "menu";
        tab = where || "press";
        showScreen("plates");
    }
    function onScreen(name) {
        if (name === "plates") { shell(); load(); return; }
        leave();
    }
    function leave() {
        clearInterval(timer); timer = null;
        armed(false); S.ticks(false); rolling(false); closeSheet(); if (curtain) curtain.close(true);
        if (stage.ctl) { const c = stage.ctl; stage.ctl = null; stage.el = null; run.id++; run.on = false; setTimeout(() => c.dispose(), 450); }
    }
    async function load() {
        try {
            const d = await api("/api/plates");
            H = d; if (d.lot) skew = new Date(d.lot.at) - Date.now();
            if (!d.open) return locked();
            if (reg && !d.regs[reg]) reg = "";
            balance(d.balance); news(); badges(); go(tab);
            clearInterval(timer); timer = setInterval(second, 1000);
        } catch (e) { $("nmr-body").innerHTML = `<div class="nmr-wait">${esc(e.message)}<button class="nmr-btn" data-a="reload">Попробовать ещё раз</button></div>`; }
    }
    function locked() {
        $("nmr-body").innerHTML = `<div class="nmr-lock">${pl("А777АА 77", "", 300)}<b>Номера откроются со 2 уровня</b><p>Пресс, свой гараж с номерами и рынок, где их перепродают. Пока купи и продай первую машину.</p>
            <button class="nmr-btn main" data-a="car">На авторынок</button></div>`;
    }
    function go(t) {
        tab = t;
        document.querySelectorAll(".nmr-tabs button").forEach(b => b.classList.toggle("on", b.dataset.v === t));
        $("screen-plates").dataset.tab = t;
        window.scrollTo(0, 0);
        ({ press: renderPress, mine: loadMine, market: loadMarket, album: loadAlbum, top: loadTop })[t]();
    }
    function badges() {
        const set = (k, v) => { const e = $("nmr-b-" + k); if (e) { e.textContent = v || ""; e.classList.toggle("on", !!v); } };
        if (!H) return;
        set("press", H.free > 0 ? H.free : ""); set("album", H.album && H.album.ready ? "!" : "");
    }
    let balNow = 0;
    function balance(v, delta) {
        const el = $("nmr-bal"); if (!el || v == null) return;
        const a = balNow; balNow = v; if (H) H.balance = v;
        if (typeof gameState !== "undefined" && gameState) gameState.balance = v;
        roll(a || v, v, 500, x => { el.textContent = x >= 1e8 ? `${short(x)} ₽` : rub(x); });
        if (delta) fly(el, `${delta > 0 ? "+" : "−"}${num(Math.abs(delta))} ₽`, delta > 0 ? "plus" : "minus");
    }
    function fly(el, text, kind) { if (!el) return; const f = document.createElement("i"); f.className = `nmr-fly ${kind}`; f.textContent = text; el.appendChild(f); setTimeout(() => f.remove(), 1300); }
    function roll(a, b, ms, set) {
        const t0 = performance.now(); let alive = true;
        const f = t => { if (!alive) return; const k = Math.min(1, (t - t0) / ms); set(Math.round(a + (b - a) * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(f); };
        if (a === b) { set(b); return () => {}; }
        requestAnimationFrame(f);
        return () => { alive = false; set(b); };
    }
    // лента: что выбили и купили другие
    let newsAt = 0;
    function news() {
        const el = $("nmr-news"); if (!el || !H || !H.feed) return;
        const list = H.feed; if (!list.length) { el.innerHTML = `<b>НОМЕРА</b>`; return; }
        const r = list[newsAt++ % list.length];
        el.innerHTML = `<div class="nmr-new" data-a="story" data-v="${esc(r.num)}">${pl(r.num, "", 74)}<span><b>${esc(r.nick)}</b> ${esc(r.say)}<small class="nmr-t${r.tier}">${short(r.price || r.value)} ₽</small></span></div>`;
    }
    let tickN = 0;
    function second() {
        if (document.hidden) return;
        tickN++;
        if (tickN % 5 === 0) news();
        document.querySelectorAll("#screen-plates [data-left]").forEach(e => { e.textContent = left(e.dataset.left); });
        if (tab === "market" && tickN % 20 === 0 && !gameAsleep() && !$("nmr-sheet")) loadMarket(true);
    }

    // =================================================================
    // ПРЕСС
    // =================================================================
    const stage = { el: null, ctl: null, making: null };
    const run = { on: false, id: 0, item: null, list: [], cells: null, fast: false, note: "", until: 0 };
    const isFree = () => H.free > 0 && !five && !reg;
    const cost = () => Math.round(H.cost * (reg ? H.regs[reg] : 1)) * (five ? 5 : 1);

    function renderPress() {
        const b = $("nmr-body");
        b.innerHTML = `<div class="nmr-stage" id="nmr-stage"></div>
            <div class="nmr-acts" id="nmr-acts"></div>
            <div class="nmr-drop" id="nmr-drop" data-a="odds"></div>
            <div class="nmr-do"><button class="nmr-side" data-a="regions" id="nmr-reg"></button><button class="nmr-go" data-a="go" id="nmr-go"></button><button class="nmr-side" data-a="five" id="nmr-five" aria-label="Пять сразу"><b>×5</b></button></div>
            <div id="nmr-orders"></div>`;
        if (!stage.el) {
            stage.el = document.createElement("div"); stage.el.className = "nmr-st";
            stage.el.innerHTML = `<canvas id="nmr-cv"></canvas><div class="nmr-board" id="nmr-board"><div class="nmr-lamps">${"<i></i>".repeat(7)}</div><span id="nmr-word"></span><b id="nmr-price"></b></div>
                <div class="nmr-slip" id="nmr-slip"></div><div class="nmr-ink" id="nmr-ink"></div><div class="nmr-list5" id="nmr-list5"></div><div class="nmr-flat" id="nmr-flat"></div>`;
            stage.el.addEventListener("click", e => { if (run.on && !e.target.closest("button")) skip(); });
        }
        $("nmr-stage").appendChild(stage.el);
        if (!stage.ctl && !stage.making) makeStage();
        else if (stage.ctl) { stage.ctl.resize(); seat(); if (!run.on) sync(); }
        controls(); orders(); actions();
    }
    // Что сейчас на прессе: номер в лотке или пустой станок. Нужно после других вкладок: пока экрана не было, чек и табло молчали
    function sync() {
        if (run.item) { stage.ctl.present(run.item.num, run.item.tier); showResult(run.item); shelf(true); } else ready();
    }
    // Телефон, который не тянет: игра закрылась прямо на этом экране — в следующий раз пресс проще, закрылась ещё раз — обычная картинка. Через неделю пробуем снова
    const fall = () => { const [n, at] = (store("fall") || "").split("|").map(Number); return n && Date.now() - at < 7 * 864e5 ? n : 0; };
    const setFall = n => store("fall", `${n}|${Date.now()}`);
    if (store("boot") === "1") { setFall(Math.min(2, fall() + 1)); store("boot", ""); }          // метка пережила запуск игры — значит, в прошлый раз она закрылась на прессе
    let calmAt = 0;
    const armed = on => { clearTimeout(calmAt); store("boot", on ? "1" : ""); if (on) calmAt = setTimeout(() => store("boot", ""), 20000); };
    addEventListener("pagehide", () => armed(false));
    document.addEventListener("visibilitychange", () => { if (document.hidden) armed(false); });
    async function makeStage() {
        const my = ++run.id;
        stage.making = true; board("ВКЛЮЧАЕМ ПРЕСС", "", -1); $("nmr-board").classList.add("run");
        let ctl = null;
        const weak = fall();
        try {
            if (window.MenuScene && MenuScene.park) MenuScene.park();
            await script("press3d.js", () => window.Press3D);
            if (!Press3D.supported() || store("flat") === "1" || weak > 1) throw new Error("без 3D");
            armed(true); const t0 = performance.now();
            ctl = await Press3D.create($("nmr-cv"), { reg, low: weak > 0 || store("low") === "1", onLost: flatten });
            if (!weak && performance.now() - t0 > 2500) setFall(1);                                // собирался слишком долго — дальше проще
            stage.el && stage.el.classList.remove("flat");
        } catch (e) {
            console.warn("Press3D:", e.message);
            if (stage.el) { stage.el.classList.add("flat"); ctl = flatPress($("nmr-flat")); }
        }
        stage.making = null; const bd = $("nmr-board"); if (bd) bd.classList.remove("run");
        const gone = typeof currentScreen !== "undefined" && currentScreen !== "plates";          // ушёл, пока пресс собирался
        if (gone) stage.el = null;
        if (gone || my !== run.id || !stage.el || !ctl) { if (ctl) ctl.dispose(); return; }
        stage.ctl = ctl; seat();
        // номер с прошлого раза ждёт в лотке
        const t = H.tray || [];
        run.list = t.length > 1 ? t : []; seat();
        if (t.length) { run.item = best(t); run.cells = t.length === 1 ? H.cells : null; }
        sync(); button(); actions();
        rehearse();
    }
    // 3D отвалилось на ходу — дальше работает обычная картинка, до следующего захода на экран
    function flatten() {
        const was = stage.ctl; if (!was || !stage.el) return;
        if (curtain) curtain.finish();
        stage.el.classList.add("flat"); stage.ctl = flatPress($("nmr-flat")); seat();
        if (run.item) stage.ctl.present(run.item.num);
        setTimeout(() => was.dispose(), 300);
    }
    // Номер встаёт между табло и чеком; когда печатаем по пять, сверху ещё полка
    function seat() {
        if (!stage.el || !stage.ctl) return;
        const h = stage.el.clientHeight, ph = stage.el.clientWidth * .21, shelfOn = run.list.length > 1 || five, top = shelfOn ? 131 : 82, y = top + ph / 2 + Math.max(0, h - top - ph - 112) * .35;
        stage.el.classList.toggle("tight", shelfOn && h < 300);                 // на низком экране с полкой чек закрыл бы сам номер
        stage.ctl.showAt(y); stage.el.style.setProperty("--pb", `${Math.round(y + ph / 2)}px`); stage.el.style.setProperty("--pt", `${Math.round(y - ph / 2)}px`);
    }
    const best = list => list.reduce((a, x) => x.value > a.value ? x : a);
    const ready = () => board("ПРЕСС ГОТОВ", isFree() ? `ДАРОМ ${H.free}` : reg && H.regs[reg] > 1 ? times(H.regs[reg]) : "", -1);
    const scripts = {};
    function script(name, ready) {
        if (ready()) return Promise.resolve();
        return scripts[name] || (scripts[name] = new Promise((res, rej) => {
            const s = document.createElement("script"); s.src = Assets.url(name); s.onload = res;
            s.onerror = () => { delete scripts[name]; rej(new Error("не загрузилось: " + name)); }; document.head.appendChild(s);
        }));
    }
    // Телефон без 3D: тот же порядок событий на обычной картинке
    function flatPress(box) {
        let live = true, fast = false, now = "";
        const put = n => { now = n; box.innerHTML = n ? pl(n, "", 360) : ""; };
        const w = ms => fast ? Promise.resolve() : pause(ms);
        const rnd = n => { const d = () => Math.floor(Math.random() * 10), l = () => "АВЕКМНОРСТУХ"[Math.floor(Math.random() * 12)];
            return `${l()}${d()}${d()}${d()}${l()}${l()} ${Plate.parse(n).reg}`; };
        async function go(n, o) {
            fast = false; box.className = "nmr-flat spin"; if (o.onFeed) o.onFeed();
            for (let i = 0; i < 12 && live; i++) { put(rnd(n)); if (o.onLock && i > 5) o.onLock(i - 6); await w(80); }
            box.className = "nmr-flat hit"; put(n); if (o.onHit) o.onHit(); await w(260); if (o.onShow) o.onShow(); await w(200); fast = false;
        }
        return { run: go, rehit: (n, c, o = {}) => go(n, o), present: n => { box.className = "nmr-flat"; put(n); }, showAt() {}, region() {}, idle: () => put(""), away: async () => {}, setTier() {}, calm() {}, win() {}, skip() { fast = true; }, dispose() { live = false; }, resize() {}, wake() {} };
    }

    let flick = null;
    function rolling(on, clear) {
        clearInterval(flick); flick = null;
        const p = $("nmr-price"), el = $("nmr-board"); if (el) el.classList.toggle("run", !!on);
        if (clear && p) p.textContent = "";
        if (on) flick = setInterval(() => { if (p) p.textContent = rub(Math.round(Math.pow(10, 3 + Math.random() * 3.6) / 10) * 10); }, 70);
    }
    function board(word, price, tier = -1) {
        const w = $("nmr-word"), p = $("nmr-price"), el = $("nmr-board"); if (!el) return;
        if (flick) rolling(false);
        w.textContent = word; if (price !== undefined) p.textContent = price;
        el.dataset.t = tier;
        el.querySelectorAll(".nmr-lamps i").forEach((l, i) => l.classList.toggle("on", i <= tier));
    }
    // Шкала рейтинга под прессом: что и с каким шансом выпадает. Выпавшая ступень горит
    const pc = x => `${dot(Math.round(x * 1e4) / 100)}%`;
    function controls() {
        const cell = t => `<i class="nmr-t${t}" data-t="${t}"><small>${TNAME[t]}</small><b>${pc(H.odds[t])}</b></i>`;
        $("nmr-drop").innerHTML = `<div>${[0, 1, 2].map(cell).join("")}</div><div>${[3, 4, 5, 6].map(cell).join("")}</div>`;
        $("nmr-five").classList.toggle("on", five);
        $("nmr-reg").classList.toggle("on", !!reg);
        $("nmr-reg").innerHTML = reg ? `<small>Регион</small><b>${esc(reg)}</b><em>${times(H.regs[reg])}</em>` : `<small>Регион</small><b>любой</b>`;
        lit(run.item && !run.on ? run.item.tier : -1);
        button();
        if (!run.item && !run.on && stage.ctl) ready();
    }
    const lit = t => document.querySelectorAll("#nmr-drop i").forEach(e => e.classList.toggle("on", Number(e.dataset.t) === t));
    function button() {
        const b = $("nmr-go"); if (!b) return;
        b.className = "nmr-go";
        if (run.on) { b.classList.add("skip"); b.innerHTML = `<b>${run.fast ? "…" : "Пропустить"}</b>`; return; }
        if (isFree()) { b.classList.add("free"); b.innerHTML = `<b>Штамповать</b><span>бесплатно · ${H.free}</span>`; return; }
        b.innerHTML = `<b>${run.item ? "Ещё раз" : "Штамповать"}</b><span>${rub(cost())}</span>`;
    }
    // Что можно сделать с напечатанным номером
    function actions() {
        const el = $("nmr-acts"); if (!el) return;
        const it = run.item;
        if (run.on || !it) {
            el.innerHTML = run.on ? "" : `<p class="nmr-left">Блатных осталось <b>${num(H.blat.left)}</b> из ${num(H.blat.all)}</p>
                <p>${H.pressed ? `Напечатано ${num(H.pressed)} · лучший ${H.best ? `<u data-a="story" data-v="${esc(H.best.num)}">${esc(H.best.num)}</u>, ${short(H.best.value)} ₽` : "ещё впереди"}` : "Жми и лови удачу: рейтинг решают проценты"}</p>`;
            return;
        }
        const can = it.hits < it.hits_max && !it.old;
        el.innerHTML = `<div>${it.kept ? `<button class="done" data-a="tab" data-v="mine">🅿️ В гараже</button>` : `<button data-a="keep">🅿️ В гараж</button>`}
            <button data-a="hit" ${can ? "" : "disabled"}>🔨 Перебить знак</button><button class="nmr-ic" data-a="share" data-v="${esc(it.num)}" aria-label="Похвастаться">📣</button></div>
            <p>${run.note || sellNote(it)}</p>`;
    }

    function sellNote(it) {
        if (run.list.length) { const rest = run.list.filter(x => !x.kept); return rest.length ? `Напечатаешь ещё — ${rest.length > 1 ? `эти ${rest.length} уйдут` : "этот уйдёт"} скупщику за <b>${rub(rest.reduce((a, x) => a + x.sell, 0))}</b>` : "Все пять уже в гараже"; }
        return it.kept ? "Лежит в гараже, скупщик его не тронет" : `Напечатаешь ещё — этот уйдёт скупщику за <b>${rub(it.sell)}</b>`;
    }

    async function press() {
        if (run.on) return skip();
        if (!stage.ctl) return;
        S.unlock();
        const free = isFree(), my = ++run.id, ctl = stage.ctl, n = five ? 5 : 1;
        run.on = true; run.fast = false; run.note = ""; button(); clearResult();
        board("ПЕЧАТАЕМ", "", -1); rolling(true); seat(); if (five) { const was = run.list; run.list = []; shelf(); run.list = was; }
        hapt("medium");
        const asked = post("/api/plates/press", { n, free, reg: reg || null });
        asked.catch(() => {});
        const gone = run.item || run.list.length ? ctl.away() : null;
        let r;
        try { r = await asked; } catch (e) {
            run.on = false; S.ticks(false); rolling(false); S.no(); toast(e.message, "error", 4500); await gone; if (stage.ctl) sync(); button(); actions(); return;
        }
        if (my !== run.id) return;
        await gone;
        if (r.sold) S.coins();
        balance(r.balance, r.sold - r.cost); H.free = r.free; H.pressed += n; H.case = r.case; badges();
        run.item = null; run.list = []; seat();
        if (n === 1) {
            const it = r.tray[0], big = it.tier >= BLAT && await staged(ctl, it.tier);
            await ctl.run(it.num, { ...hooks(it, my), grand: big });
            if (my !== run.id) return;
            if (big) { await grand(it, ctl, r.serial, r.blat_all); if (my !== run.id) return; }
            run.item = it; run.cells = r.cells;
            if (stage.ctl !== ctl && stage.ctl) stage.ctl.present(it.num);
            if (big) showResult(it); else await judge(it, my);
        } else {
            shelf(); let no = (r.serial || 0) - r.tray.filter(x => x.tier >= BLAT).length;
            for (const it of r.tray) {
                board(`${run.list.length + 1} ИЗ 5`, "", -1);
                const big = it.tier >= BLAT && await staged(ctl, it.tier); if (it.tier >= BLAT) no++;
                const p = ctl.run(it.num, { ...hooks(it, my), quick: true, grand: big }); if (run.fast) ctl.skip();
                await p;
                if (my !== run.id) return;
                S.ticks(false);
                if (big) { await grand(it, ctl, no, r.blat_all); if (my !== run.id) return; }
                run.list.push(it); shelf(); ctl.setTier(it.tier); board(`${run.list.length} ИЗ 5`, `${short(it.value)} ₽`, it.tier);
                if (big) S.stamp(); else if (it.tier >= 3) { ctl.win(it.tier); S.win(it.tier); } else S.stamp();
                hapt(it.tier >= 3 ? "heavy" : "light");
                await (run.fast ? 0 : pause(it.tier >= 3 ? 700 : 190));
                await ctl.away();
                if (my !== run.id) return;
            }
            // лучший из пяти идёт к оценщику
            run.item = best(run.list); run.cells = null;
            shelf(true); ctl.present(run.item.num, 0);
            if (run.item.shown) showResult(run.item); else await judge(run.item, my);
        }
        if (my !== run.id) return;
        run.on = false; H.tray = r.tray; if (n > 1) shelf(true);
        H.blat.left -= r.tray.filter(x => x.tier >= BLAT).length;
        if (r.best) { H.best = best(r.tray); run.note = `🏆 <b>Новый рекорд!</b> Дороже у тебя ещё не выходило`; }
        if (r.serial) run.note = `🔥 <b>Это ${num(r.serial)}-й блатной</b> из ${num(r.blat_all)}`;
        button(); actions(); orders(); note(r);
    }
    const hooks = (it, my) => ({
        // знак решает, быть ли номеру дорогим, — последний барабан крутится дольше
        slow: slowOn(it), onFeed: () => { S.feed(); setTimeout(() => { if (run.on && !run.fast && my === run.id) { S.ticks(true); rolling(true); } }, 200); },
        onLock: i => { S.lock(i); hapt("light"); }, onHit: () => { S.ticks(false); rolling(false, true); S.slam(); hapt("heavy"); }, onPaint: () => S.roll(), onShow: () => S.show(),
    });
    function slowOn(it) {
        const p = Plate.parse(it.num), d = p.d, l = p.l, near = d[0] === d[1] || (d[0] === "0" && d[1] === "0"), out = [];
        if (near && it.tier < 6) out.push(3);
        if (l[0] === l[1]) out.push(5);
        return out;
    }
    function skip() { if (!run.on || run.fast) return; run.fast = true; S.ticks(false); if (flick) rolling(false, true); if (stage.ctl) stage.ctl.skip(); button(); }
    function clearResult() {
        stage.el.classList.remove("five");
        ["nmr-slip", "nmr-ink", "nmr-list5"].forEach(i => { const e = $(i); if (e) { e.innerHTML = ""; e.className = i; } });
        const a = $("nmr-acts"); if (a) a.innerHTML = ""; lit(-1);
    }
    const tierAt = v => { let t = 0; H.from.forEach((x, i) => { if (v >= x) t = i; }); return t; };
    // Оценщик: чек с множителями, цена на табло растёт, лампы загораются
    async function judge(it, my) {
        const slip = $("nmr-slip"), price = $("nmr-price"); if (!slip) return;
        const wait = ms => run.fast ? Promise.resolve() : pause(ms), ctl = stage.ctl; if (!ctl) return;
        let v = it.marks.reduce((a, m) => a / m.x, it.value), t = 0, stop = () => {};
        board("ОЦЕНИВАЕМ", rub(v), 0); ctl.setTier(0); lit(0);
        slip.innerHTML = ""; slip.className = `nmr-slip on${dense(it)}`;
        await wait(140);
        for (const m of lines(it)) {
            if (my !== run.id) return;
            S.print(); hapt("light");
            slip.insertAdjacentHTML("beforeend", `<p><span>${esc(m.t)}</span><b>${m.x ? times(m.x) : "—"}</b></p>`);
            const a = v; v = m.x ? v * m.x : v; stop(); stop = roll(a, v, run.fast ? 1 : 260, x => { price.textContent = rub(x); });
            const nt = Math.min(it.tier, tierAt(v));
            if (nt > t) { t = nt; board("ОЦЕНИВАЕМ", undefined, t); ctl.setTier(t); lit(t); S.up(t); }
            await wait(330);
        }
        await wait(120);
        if (my !== run.id) return;
        stop(); showResult(it, true);
    }
    // Строки чека. Места под номером мало — слабые приметы сходятся в одну строку, регион и самые сильные остаются
    function lines(it, most) {
        const m = it.marks, cap = most || (stage.el && stage.el.clientHeight < 300 ? 3 : run.list.length > 1 ? 4 : 6);
        if (!m.length) return [{ t: "Особых примет нет", x: 0 }];
        if (m.length <= cap) return m;
        const top = m.slice(1 - cap), reg = m.find(q => q.t.startsWith("Регион "));
        if (reg && !top.includes(reg)) top[0] = reg;
        return [{ t: "Остальные приметы", x: m.filter(q => !top.includes(q)).reduce((a, q) => a * q.x, 1) }, ...top];
    }
    const dense = it => lines(it).length > (stage.el && stage.el.clientHeight < 300 ? 2 : run.list.length > 1 ? 3 : 4) ? " dense" : "";      // строк много — они мельче
    function showResult(it, party) {
        const slip = $("nmr-slip"), ink = $("nmr-ink"), t = it.tier; if (!slip) return;
        slip.className = `nmr-slip on${dense(it)}`;
        if (!party) slip.innerHTML = lines(it).map(m => `<p><span>${esc(m.t)}</span><b>${m.x ? times(m.x) : "—"}</b></p>`).join("");      // при печати строки уже на чеке
        ink.className = `nmr-ink on nmr-t${t}${party ? " bam" : ""}`; ink.textContent = TNAME[t];
        board(TNAME[t].toUpperCase(), rub(it.value), t); lit(t);
        if (stage.ctl) stage.ctl.setTier(t);
        if (!party) return;
        run.until = Date.now() + (t >= 3 ? 3500 : 1200);
        S.stamp(); S.win(t); hapt(t >= 3 ? "heavy" : "medium");
        if (t >= 2) { try { haptic("success"); } catch (e) {} }
        if (stage.ctl) stage.ctl.win(t);
        if (t >= 4) { stage.el.classList.add("party"); setTimeout(() => stage.el && stage.el.classList.remove("party"), 3400); }
        if (t >= 3 && window.Empire && Empire.burst) { const r = stage.el.getBoundingClientRect(); Empire.burst(r.left + r.width / 2, r.top + r.height * .5, { n: 20 + t * 14 }); }
    }
    // =================================================================
    // БЛАТНОЙ И ВЫШЕ: сцена на весь экран (blat3d.js). Нет её — остаётся обычный показ
    // =================================================================
    // Заранее только скачиваем сцену. Собираем её, когда блатной уже выпал и барабаны крутятся: сборка всех трёх сразу при входе вешала слабые телефоны
    async function rehearse() {
        const ctl = stage.ctl; if (!ctl || !ctl.lend) return;
        await pause(1200);
        try { await script("blat3d.js", () => window.BlatShow); } catch (e) { return; }
    }
    async function warmUp(ctl, tier) {
        const w = ctl.warmed || (ctl.warmed = new Set()); if (w.has(tier)) return; w.add(tier);
        try { for (const _ of ctl.show.warm(tier)) { await pause(70); if (ctl !== stage.ctl || curtain) return; } } catch (e) { console.warn("BlatShow:", e.message); }
    }
    async function staged(ctl, tier) {
        if (!ctl.lend) return false;
        if (!ctl.show) { try { await Promise.race([script("blat3d.js", () => window.BlatShow), pause(1500)]); if (window.BlatShow && ctl === stage.ctl) ctl.show = ctl.show || BlatShow.create({ T: ctl.T, R: ctl.R, low: ctl.low }); } catch (e) {} }
        const ok = !!ctl.show && ctl === stage.ctl; if (ok) warmUp(ctl, tier);
        return ok;
    }
    let curtain = null;                                                    // открытая сцена: { close(), finish() }
    async function grand(it, ctl, serial, all) {
        const cv = $("nmr-cv"), h = window.innerHeight, w = window.innerWidth, t = it.tier, say = s => en() ? I18N.t(s) : s, name = say(TNAME[t]).toUpperCase(), rows = lines(it, h < 620 ? 4 : h < 720 ? 5 : 7);
        const el = document.createElement("div"); el.id = "nmr-cine"; el.className = `nmr-cine c${t}`;
        const ph = Math.min(w, 560) * .215, py = Math.round(h * (h < 620 ? .345 : .385));
        el.style.cssText = `--pt:${Math.round(py - ph / 2)}px;--pb:${Math.round(py + ph / 2)}px;--n:${name.length}`;
        el.innerHTML = `<div class="nmr-cine-ui"><div class="nmr-cine-pl">${pl(it.num, "", 520)}</div><div class="nmr-cine-top">${serial ? `<small>Шанс ${pc(H.odds[t])}</small>` : ""}<h2 style="font-size:${Math.min(62, (Math.min(w, 560) - 34) / name.length / .74).toFixed(1)}px" aria-label="${esc(name)}">${[...name].map((c, i) => `<i style="--i:${i}">${esc(c)}</i>`).join("")}</h2></div>
            <div class="nmr-cine-low"><b class="nmr-cine-price"></b><div class="nmr-cine-marks"></div><div class="nmr-cine-end">${serial ? `<p>🔥 <b>Это ${num(serial)}-й блатной</b> из ${num(all)}</p>` : ""}<button>${it.kept ? "Забрать" : "Дальше"}</button></div></div></div>`;
        const price = el.querySelector(".nmr-cine-price"), list = el.querySelector(".nmr-cine-marks"), box = stage.el.getBoundingClientRect(), shot = ctl.grab();
        let v = it.marks.reduce((a, m) => a / m.x, it.value), stop = () => {}, done, show = null, over = false; const end = new Promise(r => { done = r; });
        it.shown = true; document.body.appendChild(el); el.prepend(cv); document.body.classList.add("nmr-cined");
        const h2 = el.querySelector("h2"), wide = (Math.min(w, 560) - 40) / h2.offsetWidth; if (wide < 1) h2.style.fontSize = parseFloat(h2.style.fontSize) * wide + "px";
        const close = fast => {
            if (over) return; over = true; stop(); clearTimeout(late); run.until = Date.now() + 700; el.classList.add("bye"); curtain = null;
            setTimeout(() => {
                try { show && show.stop(); } catch (e) {}
                if (stage.el) stage.el.prepend(cv);
                try { ctl.lend(null); } catch (e) {}
                if (stage.el && ctl === stage.ctl) ctl.present(it.num, t);
                document.body.classList.remove("nmr-cined"); setTimeout(() => el.remove(), 30); done();
            }, fast ? 0 : 230);
        };
        const ui = {
            mark(m, i, quiet) {
                if (list.children[i]) return; el.classList.add("on"); const p = document.createElement("p"); p.innerHTML = `<span>${esc(m.t)}</span><b>${m.x ? times(m.x) : ""}</b>`; if (quiet) p.style.animation = "none"; list.appendChild(p);
                const a = v; v = i === rows.length - 1 ? it.value : m.x ? v * m.x : v; stop(); if (quiet) price.textContent = rub(v); else { stop = roll(a, v, 330, x => { price.textContent = rub(x); }); price.classList.remove("hit"); void price.offsetWidth; price.classList.add("hit"); }
            },
            title(quiet) { el.classList.add("named"); if (quiet) el.classList.add("quick"); price.textContent = rub(it.value); try { haptic("success"); } catch (e) {} },
            card() { el.classList.add("done"); },
        };
        // сцена запнулась (телефон отобрал видеопамять, ошибка): сразу карточка с обычным номером и кнопкой, чтобы игрок не застрял
        const finish = () => { el.classList.add("still"); if (el.classList.contains("done")) return; while (list.children.length < rows.length) ui.mark(rows[list.children.length], list.children.length, true); ui.title(true); ui.card(); };
        const late = setTimeout(() => el.classList.contains("done") || finish(), 30000), born = Date.now(); curtain = { close, finish };
        try {
            show = ctl.show.play({ num: it.num, tier: t, marks: rows, shot, w, h, ui, ctx: S.ctx(), haptic: hapt, calm: matchMedia("(prefers-reduced-motion: reduce)").matches, rect: { x: box.left, y: box.top, w: box.width, h: box.height }, spot: { x: w / 2, y: py } });
            ctl.lend(dt => { try { show.step(dt); } catch (e) { console.warn("сцена:", e); ctl.lend(() => {}); finish(); } });
        } catch (e) { console.warn("сцена:", e); close(true); }
        el.addEventListener("click", e => { if (e.target.closest("button")) { hapt("medium"); S.lock(4); close(); } else if (show && Date.now() - born > 900) show.skip(); });
        await end;
    }
    // Полка ×5: пока печатаем — внизу, потом поднимается под табло; по нажатию номер выходит вперёд
    function shelf(up) {
        const el = $("nmr-list5"); if (!el) return;
        const on = run.list.length > 1 || (five && run.on);
        stage.el.classList.toggle("five", on && !up);
        if (!on) { el.className = "nmr-list5"; el.innerHTML = ""; return; }
        el.className = `nmr-list5 on${up ? " up" : ""}`;
        for (let i = 0; i < 5; i++) {
            const x = run.list[i], old = el.children[i];
            const key = x ? `${x.num}${x.kept ? "+" : ""}${x === run.item ? "*" : ""}` : "";
            if (old && old.dataset.k === key) continue;
            const n = document.createElement(x ? "button" : "i"); n.dataset.k = key;
            if (x) { n.className = `nmr-t${x.tier}${x === run.item ? " sel" : ""}${x.kept ? " kept" : ""}`; n.dataset.a = "pick5"; n.dataset.v = i; n.innerHTML = `${pl(x.num, "", 60)}<b>${short(x.value)}</b>`; if (old && old.dataset.k) n.style.animation = "none"; }
            if (old) old.replaceWith(n); else el.appendChild(n);
        }
    }
    function pick5(i) {
        const it = run.list[i]; if (!it || run.on || it === run.item || !stage.ctl) return;
        run.item = it; run.cells = null; run.note = ""; hapt(); S.show();
        stage.ctl.present(it.num, it.tier); showResult(it); shelf(true); actions();
    }
    async function keep() {
        const it = run.item; if (!it || it.kept || run.on) return;
        try {
            const r = await post("/api/plates/keep", { ref: it.ref });
            Object.assign(it, { kept: r.item.id }); run.note = ""; H.case = r.case ?? H.case; hapt("medium"); S.lock(3);
            if (run.list.length) shelf(true);
            actions();
        } catch (e) { toast(e.message, "error", 4500); }
    }
    function note(r) { if (r.xp >= 30) fly($("nmr-board"), `+${r.xp} XP`, "plus"); }

    // ---------- что может выпасть ----------
    const EXAMPLE = ["М583ЕТ 45", "Т646ЕВ 52", "Е404НУ 61", "С777УН 54", "О555КО 36", "Х555ХХ 35", "А777АА 42"];
    function oddsSheet() {
        const f = H.from, span = i => i === 6 ? `от ${short(f[6])} ₽` : i ? `от ${short(f[i])} до ${short(f[i + 1])} ₽` : `до ${short(f[1])} ₽`;
        const run10 = Object.fromEntries(H.blat.tiers.map(x => [x.tier, x]));
        sheet(`<h3>Что может выпасть</h3><p class="nmr-dim">Рейтинг решают проценты, они одинаковые для всех. Цены ниже — для обычного региона, дорогой регион умножает их.</p>
            <div class="nmr-table">${H.odds.map((x, i) => `<div>${pl(EXAMPLE[i], "", 112)}<span>${tag(i)}<small>${span(i)}</small>${run10[i] ? `<small class="nmr-run">осталось ${num(run10[i].left)} из ${num(run10[i].all)}</small>` : ""}</span><b class="nmr-t${i}">${pc(x)}</b></div>`).join("")}</div>
            <button class="nmr-btn" data-a="combos" data-v="digits">Все комбинации · ${num(H.combos)}</button>
            <p class="nmr-dim">Блатных номеров на всю игру ровно ${num(H.blat.all)}. Сдал такой скупщику — он вернулся в пресс, и его выбьет кто-то другой.</p>
            <p class="nmr-dim">Скупщик в среднем вернёт ${rub(H.mean)} из ${rub(H.cost)}: на печати не разбогатеешь, номера берут ради удачи, коллекции и красивой машины.</p>`);
    }
    // ---------- все комбинации и регионы ----------
    let C = null, cTab = "digits", cFind = "";
    async function catalog(title) {
        if (C) return C;
        sheet(`<h3>${title}</h3><div class="nmr-wait">Листаем справочник…</div>`);
        try { return C = await api("/api/plates/combos"); } catch (e) { toast(e.message, "error"); closeSheet(); return null; }
    }
    async function combosSheet(t) {
        if (!await catalog("Комбинации")) return;
        if (t) { if (t !== cTab) cFind = ""; cTab = t; }
        const T = { digits: "Цифры", letters: "Буквы", mix: "Связки", regions: "Регионы" }, all = C[cTab];
        const face = { digits: r => `<i>${esc(r.ex)}</i>`, letters: r => `<i>${esc(Plate.lat(r.ex))}</i>`, mix: r => pl(r.ex.includes(" ") ? r.ex : `${r.ex} 45`, "", 96), regions: r => `<i>${esc(r.reg)}</i>` }[cTab];
        const row = r => `<div>${face(r)}<span>${esc(r.t || r.name)}</span><b>${times(r.x)}</b></div>`;
        sheet(`<h3>Комбинации · ${num(C.total)}</h3><p class="nmr-dim">Каждая умножает цену номера. Нашлось несколько — множители перемножаются.</p>
            <div class="nmr-four">${Object.entries(T).map(([k, n]) => `<button class="${k === cTab ? "on" : ""}" data-a="combos" data-v="${k}"><b>${n}</b><small>${C[k].length}</small></button>`).join("")}</div>
            <input class="nmr-find" id="nmr-find" placeholder="Найти: 777, КОТ, Москва" autocomplete="off" value="${esc(cFind)}"><div class="nmr-combos${cTab === "mix" ? " wide" : ""}" id="nmr-combos"></div>`);
        const text = r => r.q || (r.q = `${r.ex || r.reg} ${r.t || r.name} ${en() ? `${I18N.look(r.ex || "")} ${I18N.t(r.t || r.name)}` : ""}`.toLowerCase());
        const paint = () => { const q = cFind.trim().toLowerCase(), l = q ? all.filter(r => text(r).includes(q)) : all; $("nmr-combos").innerHTML = l.map(row).join("") || `<p class="nmr-dim">Такой комбинации нет</p>`; };
        paint(); $("nmr-find").oninput = e => { cFind = e.target.value; paint(); };
    }
    async function regionsSheet() {
        if (!await catalog("Регион на номере")) return;
        const chip = (r, x) => `<button class="${r.reg === reg ? "on" : ""}" data-a="reg" data-v="${r.reg}">${r.reg}${x === true ? `<em>${times(r.x)}</em>` : ""}</button>`, mine = C.regions.filter(r => C.home.includes(r.reg));
        const by = {}; C.regions.forEach(r => { const g = by[r.x] = by[r.x] || {}; (g[r.name] = g[r.name] || []).push(r); });
        const list = q => Object.entries(by).sort((a, b) => b[0] - a[0]).map(([x, g]) => {
            const rows = Object.entries(g).map(([n, l]) => [n, l.filter(r => !q || r.reg.includes(q) || n.toLowerCase().includes(q))]).filter(([, l]) => l.length);
            return rows.length ? `<section><header><b>${times(Number(x))}</b><span>печать ${rub(C.cost * x)}</span></header>${rows.map(([n, l]) => `<div class="nmr-regs"><small>${esc(n)}</small><div>${l.map(r => chip(r)).join("")}</div></div>`).join("")}</section>` : "";
        }).join("") || `<p class="nmr-dim">Такого региона нет</p>`;
        sheet(`<h3>Регион на номере</h3><p class="nmr-dim">Регион умножает цену номера. Во столько же раз дороже и печать.</p>
            <button class="nmr-row ${reg ? "" : "on"}" data-a="reg" data-v=""><i>🎲</i><span><b>Любой</b><small>какой выпадет, сразу со своим множителем</small></span><em>${rub(C.cost)}</em></button>
            ${mine.length ? `<div class="nmr-regs mine"><small>Твой город</small><div>${mine.map(r => chip(r, true)).join("")}</div></div>` : ""}
            <input class="nmr-find" id="nmr-find" placeholder="Код или название" autocomplete="off"><div class="nmr-reglist" id="nmr-reglist">${list("")}</div>`);
        $("nmr-find").oninput = e => { $("nmr-reglist").innerHTML = list(e.target.value.trim().toLowerCase()); };
    }
    function setReg(v) {
        reg = v; store("reg", v); hapt("medium"); S.lock(v ? 6 : 2); closeSheet(); controls();
        if (stage.ctl && !run.on) stage.ctl.region(reg);
    }

    // ---------- перебить знак ----------
    let hitAt = null;
    async function hitSheet(it, ref) {
        const own = { ...it, ref: ref || it.ref || String(it.id) };
        let cells = !ref && it === run.item ? run.cells : null, hits = it.hits;
        sheet(`<h3>Перебить знак</h3><div class="nmr-wait">Готовим штамп…</div>`);
        try { if (!cells) { const d = await api(`/api/plates/cells?ref=${encodeURIComponent(own.ref)}`); cells = d.cells; hits = d.hits; } } catch (e) { toast(e.message, "error"); closeSheet(); return; }
        hitAt = null;
        const L = Plate.layout(it.num), boxes = cells.map((c, i) => { const k = L.cells[i]; return { ...c, l: (k.cx - Math.max(46, k.w + 8) / 2) / 5.2, w: Math.max(46, k.w + 8) / 5.2 }; });
        const paint = () => {
            const c = hitAt == null ? null : cells.find(x => x.i === hitAt);
            sheet(`<h3>Перебить знак</h3><div class="nmr-hitpl">${pl(it.num, "", 350)}${boxes.map(b => `<button class="${b.i === hitAt ? "on" : ""}" style="left:${b.l}%;width:${b.w}%" data-a="cell" data-v="${b.i}" aria-label="${esc(b.ch)}"></button>`).join("")}</div>
                ${c ? `<div class="nmr-hit"><div><small>Вместо «${esc(c.ch)}» выпадет</small><b>любой другой знак</b></div><div><small>Станет дороже</small><b>${c.up} из ${c.n}</b></div>
                    <div class="jack nmr-t${c.best_tier}"><small>Лучшее, что может выйти · шанс 1 из ${c.n}</small>${pl(c.best, "", 150)}<b>${short(c.best_value)} ₽</b></div></div>
                    <button class="nmr-btn main" data-a="dohit"><b>Перебить</b><span>${rub(c.cost)}</span></button>`
                : `<p class="nmr-dim">Нажми на знак, который хочешь заменить. Нынешний номер пропадёт, вместо него выйдет новый.</p>
                    <button class="nmr-btn" data-a="besthit">Показать самый жирный шанс</button>`}
                <div class="nmr-metal"><span>Металл</span><u>${Array.from({ length: it.hits_max }, (_, i) => `<s class="${i < it.hits_max - hits ? "" : "gone"}"></s>`).join("")}</u><small>выдержит ещё ${it.hits_max - hits} ${plural(it.hits_max - hits, "удар", "удара", "ударов")}</small></div>`);
            sheetCtx = { cell: v => { hitAt = v; hapt(); paint(); }, best: () => { hitAt = cells.reduce((a, x) => x.best_value > a.best_value ? x : a).i; hapt("medium"); paint(); }, go: () => doHit(own, cells.find(x => x.i === hitAt)) };
        };
        paint();
    }
    async function doHit(it, c) {
        if (!c || run.on) return;
        const back = it.ref.startsWith("t") ? it.ref : null;
        if (balNow < c.cost) { toast(`Не хватает денег: удар стоит ${rub(c.cost)}`, "error"); return; }
        closeSheet();
        run.on = true; run.fast = false;
        let r;
        try { r = await post("/api/plates/hit", { ref: it.ref, cell: c.i, cost: c.cost }); } catch (e) { run.on = false; toast(e.message, "error", 4500); button(); return; }
        balance(r.balance, -r.cost);
        if (tab !== "press") {                                 // номер был в гараже — везём его на пресс
            go("press");
            for (let i = 0; i < 300 && !stage.ctl; i++) await pause(50);
            if (!stage.ctl) { run.on = false; return; }
            stage.ctl.present(it.num, it.tier);
        }
        const my = ++run.id; run.on = true;
        const at = run.list.findIndex(x => x.ref === it.ref);
        if (at < 0) run.list = [];
        clearResult(); run.item = null; run.note = ""; board("ПЕРЕБИВАЕМ", "", -1); if (at >= 0) shelf(true); button(); actions();
        S.unlock(); S.ticks(true);
        const ctl = stage.ctl, big = r.item.tier >= BLAT && r.up && !!ctl && await staged(ctl, r.item.tier);
        if (ctl) await ctl.rehit(r.item.num, c.i, { grand: big, onFeed: () => S.feed(), onLock: i => { S.ticks(false); S.lock(i); hapt("medium"); }, onHit: () => { S.slam(); hapt("heavy"); }, onShow: () => S.show() });
        if (my !== run.id) return;
        const item = { ...r.item, ref: back || String(r.item.id), kept: r.item.kept || (back ? null : r.item.id) };
        run.item = item; run.cells = r.cells;
        if (at >= 0) { run.list[at] = item; shelf(true); }
        if (big) { await grand(item, ctl); if (my !== run.id) return; showResult(item); } else await judge(item, my);
        if (my !== run.id) return;
        run.on = false; if (back) H.tray = at >= 0 ? run.list : [item];
        run.note = `${r.up ? "📈" : "📉"} Было ${short(r.was.value)} ₽, стало <b>${short(item.value)} ₽</b>`;
        button(); actions();
    }

    // ---------- заказы ----------
    function orders() {
        const el = $("nmr-orders"); if (!el || !H.orders) return;
        el.innerHTML = `<div class="nmr-h">Заказы на сегодня <small>обновятся через <span data-left="${esc(H.resets_at || "")}">${H.resets_at ? left(H.resets_at) : ""}</span></small></div>
            <div class="nmr-ords">${H.orders.map(o => `<button class="${o.done ? "done" : ""}" data-a="order" data-v="${o.slot}"><i>${o.icon}</i><span><b>${esc(o.text)}</b><small>${esc(o.name)}, ${esc(o.why)}</small></span><em>${o.done ? "✓" : `+${short(o.bonus)}`}</em></button>`).join("")}</div>`;
    }
    async function orderSheet(slot) {
        sheet(`<h3>Заказ</h3><div class="nmr-wait">Ищем подходящий номер…</div>`);
        try {
            const d = await api("/api/plates/orders"); H.orders = d.orders; const o = d.orders.find(x => x.slot === slot);
            sheet(`<div class="nmr-who"><i>${o.icon}</i><div><b>${esc(o.name)}</b><small>берёт ${esc(o.why)}</small></div></div><h3>${esc(o.text)}</h3>
                <p class="nmr-dim">Заплатит полную оценку номера, сверху <b>${rub(o.bonus)}</b> и ${o.xp} XP.</p>
                ${o.done ? `<div class="nmr-empty">✓ Заказ закрыт, получено ${rub(o.paid)}</div>` : o.fits.length ? `<div class="nmr-fits">${o.fits.map(f => `<button data-a="give" data-v="${esc(f.ref)}" data-s="${slot}">${pl(f.num, "", 150)}<span><b>+${short(f.value + o.bonus)} ₽</b>${tag(f.tier)}</span></button>`).join("")}</div>`
                : `<div class="nmr-empty">Подходящего номера пока нет. Напечатай, поищи на рынке или на машинах</div>`}`);
        } catch (e) { toast(e.message, "error"); closeSheet(); }
    }
    async function giveOrder(ref, slot) {
        try {
            const r = await post("/api/plates/order", { slot: Number(slot), ref });
            closeSheet(); S.coins(); haptic("success"); toast(r.message, "success", 4500); balance(r.balance, r.money);
            drop(ref);
            refreshHome();
        } catch (e) { toast(e.message, "error"); }
    }
    // номера больше нет (продан, отдан в заказ) — убрать его с пресса и с полки
    async function drop(ref) {
        const same = x => x && (x.ref === ref || String(x.kept || "") === ref);
        run.list = run.list.filter(x => !same(x)); if (run.list.length < 2) { if (run.list.length && same(run.item)) run.item = run.list[0]; run.list = []; }
        H.tray = (H.tray || []).filter(x => !same(x));
        if (!same(run.item)) return run.item && shelf(true);
        run.item = run.list.length ? best(run.list) : null; clearResult();
        if (!stage.ctl) return;
        await stage.ctl.away();
        if (run.item) { stage.ctl.present(run.item.num, run.item.tier); showResult(run.item); shelf(true); } else { stage.ctl.idle(); ready(); }
        button(); actions();
    }
    async function refreshHome() { try { const d = await api("/api/plates"), t = H.tray; H = { ...d, tray: run.item ? t : d.tray }; badges(); if (tab === "press") { controls(); orders(); actions(); } } catch (e) {} }

    // =================================================================
    // КЕЙС
    // =================================================================
    let M = null, mineF = "all", mineS = "value";
    async function loadMine(quiet) {
        const b = $("nmr-body");
        if (!quiet || !M) b.innerHTML = `<div class="nmr-wait">Открываем гараж…</div>`;
        try { M = await api("/api/plates/mine"); if (tab === "mine") renderMine(); } catch (e) { b.innerHTML = `<div class="nmr-wait">${esc(e.message)}</div>`; }
    }
    const STATE = { own: "", sale: "📢 на рынке", car: "🚗", me: "⭐ личный" };
    function renderMine() {
        const all = M.items, sum = all.reduce((a, x) => a + x.value, 0), F = { all: "Все", blat: "Блатные", sale: "На рынке", car: "На машинах" };
        const fits = (x, k) => k === "all" || (k === "blat" ? x.tier >= BLAT : x.state === k), has = k => all.some(x => fits(x, k));
        let list = all.filter(x => fits(x, mineF));
        list = [...list].sort(mineS === "value" ? (a, b) => b.value - a.value : mineS === "new" ? (a, b) => b.id - a.id : (a, b) => a.num.localeCompare(b.num, "ru"));
        const junk = all.filter(x => x.state === "own" && x.tier < 3);
        $("nmr-body").innerHTML = `<div class="nmr-case"><div class="nmr-case-t"><span><small>В гараже на</small><b>${rub(sum)}</b></span><span><small>Мест</small><b>${M.used} / ${M.slots}</b></span></div>
                <u><s style="width:${Math.min(100, M.used / M.slots * 100)}%"></s></u>
                <div class="nmr-case-b">${M.expand ? `<button data-a="expand">+10 мест · ${short(M.expand)} ₽</button>` : ""}${junk.length > 1 ? `<button data-a="junk">Сдать мелочь: ${junk.length}</button>` : ""}<button data-a="keepset">⚙️ Что оставлять</button></div></div>
            <div class="nmr-chips">${Object.entries(F).filter(([k]) => k === "all" || has(k)).map(([k, t]) => `<button class="${mineF === k ? "on" : ""}" data-a="minef" data-v="${k}">${t}${k === "all" ? "" : ` · ${all.filter(x => fits(x, k)).length}`}</button>`).join("")}</div>
            <div class="nmr-sorts">${[["value", "Дороже"], ["new", "Новые"], ["abc", "По буквам"]].map(([k, t]) => `<button class="${mineS === k ? "on" : ""}" data-a="mines" data-v="${k}">${t}</button>`).join("")}</div>
            ${list.length ? `<div class="nmr-grid">${list.map(x => `<button class="nmr-card nmr-b${x.tier}" data-a="item" data-v="${x.id}">${pl(x.num, "", 168)}<span><b>${short(x.value)} ₽</b>${tag(x.tier)}</span>
                ${x.state === "own" ? "" : `<em>${x.state === "sale" ? `📢 ${short(x.price)} ₽` : x.state === "car" ? `🚗 ${esc(x.car || "на машине")}` : STATE[x.state]}</em>`}</button>`).join("")}</div>`
            : `<div class="nmr-empty">${all.length ? "Таких номеров нет" : "Гараж пустой. Напечатай номер на прессе, сними с машины или купи на рынке"}</div>`}
            ${carsHTML()}`;
    }
    // номера, которые стоят на машинах в гараже
    function carsHTML() {
        const cars = M.cars.filter(c => !c.locked);
        if (!cars.length || mineF !== "all") return "";
        return `<div class="nmr-h">Номера на твоих машинах</div><div class="nmr-carlist">${cars.map(c => `<button data-a="car1" data-v="${c.id}"><span class="nmr-cph">${window.marketCarPhoto ? marketCarPhoto({ ...c, plate: c.plate && c.plate.num }) : ""}</span>
            <span><b>${esc(c.name)}</b><small>${c.plate ? (c.plate.add ? `номер добавляет ${short(c.plate.add)} ₽${c.plate.match ? " · в масть" : ""}` : "номер обычный") : "без номера"}</small></span>${c.plate ? pl(c.plate.num, "", 96) : `<em>поставить</em>`}</button>`).join("")}</div>`;
    }
    const itemById = id => M && M.items.find(x => x.id === Number(id));
    function marksHTML(x) { return x.marks.length ? `<div class="nmr-marks">${x.marks.map(m => `<p><span>${esc(m.t)}</span><b>${times(m.x)}</b></p>`).join("")}</div>` : `<div class="nmr-marks"><p><span>Особых примет нет</span></p></div>`; }
    function itemSheet(x) {
        const own = x.state === "own", me = x.state === "me";
        sheet(`<div class="nmr-big nmr-b${x.tier}">${pl(x.num, "", 340)}</div><div class="nmr-sum"><span><small>Оценка</small><b class="nmr-t${x.tier}">${rub(x.value)}</b></span>${tag(x.tier)}</div>
            <small class="nmr-reg">${esc(x.region)}${x.reg ? ` · регион ${esc(x.reg)}` : ""}${x.paid ? ` · обошёлся в ${short(x.paid)} ₽` : ""}</small>
            ${marksHTML(x)}
            ${x.old ? `<p class="nmr-dim">Номер куплен ещё до рынка, поэтому скупщик и коллекционеры оценивают его в ту же сумму, что ты заплатил.</p>` : x.src === "old" ? `<p class="nmr-dim">⭐ Первый выпуск: куплен до открытия пресса, таких больше не печатают. Статус от него прежний.</p>` : ""}
            ${(x.suits || []).length ? `<div class="nmr-suits"><small>В масть</small>${x.suits.map(s => `<i>${esc(s)}</i>`).join("")}</div>` : ""}
            ${own ? `<div class="nmr-menu"><button data-a="tocar" data-v="${x.id}"><i>🚗</i><b>На машину</b><small>дороже продашь</small></button><button data-a="tosale" data-v="${x.id}"><i>📢</i><b>На рынок</b><small>цену ставишь сам</small></button>
                <button data-a="tome" data-v="${x.id}"><i>⭐</i><b>Сделать личным</b><small>статус и меню</small></button><button data-a="tohit" data-v="${x.id}" ${x.hits < x.hits_max && !x.old ? "" : "disabled"}><i>🔨</i><b>Перебить знак</b><small>${x.hits < x.hits_max && !x.old ? "дожать до лучшего" : "металл не выдержит"}</small></button></div>
                <button class="nmr-btn" data-a="dealer" data-v="${x.id}">Сдать скупщику за <b>${rub(x.sell)}</b></button>`
            : me ? `<button class="nmr-btn" data-a="tome" data-v="0">Снять с личной тачки</button>` : x.state === "car" ? `<button class="nmr-btn" data-a="offcar" data-v="${x.car_id}">Снять с машины</button>`
            : saleHTML(x)}
            <button class="nmr-link" data-a="share" data-v="${esc(x.num)}">📣 Похвастаться</button>`);
    }
    function saleHTML(x) {
        return `<div class="nmr-price"><small>Стоит на рынке</small><b>${rub(x.price)}</b></div><p class="nmr-dim">Купит живой игрок, даже когда тебя нет в игре.</p><button class="nmr-btn" data-a="unlist" data-v="${x.id}">Снять с рынка</button>`;
    }
    async function act(url, body, done) {
        try { const r = await post(url, body); hapt("medium"); if (r.message) toast(r.message, "success", 4000); if (r.balance != null) balance(r.balance, r.money); if (done) done(r); later(); return r; }
        catch (e) { toast(e.message, "error", 4500); return null; }
    }
    // деньги и машины поменялись — пусть меню и гараж перечитают себя
    const later = () => { if (typeof loadState === "function") setTimeout(() => loadState().catch(() => {}), 400); };
    const reload = () => { closeSheet(); if (tab === "mine") loadMine(true); else if (tab === "market") loadMarket(true); };

    function listSheet(x) {
        const lo = Math.max(300, Math.round(x.value * .5)), hi = Math.round(x.value * 2), steps = [.8, .9, 1, 1.1, 1.3, 1.6];
        const nice = v => { const p = Math.pow(10, Math.max(1, String(Math.round(v)).length - 2)); return Math.min(hi, Math.max(lo, Math.round(v / p) * p)); };
        let price = nice(x.value);
        const hint = () => { const k = price / x.value; return k <= .85 ? "Заберут быстро: цена ниже оценки" : k <= 1 ? "Купит первый, кому приглянется" : k <= 1.1 ? "Придётся подождать своего покупателя" : "Дорого: такую цену дают редко"; };
        const paint = () => {
            sheet(`<h3>Продать на рынке</h3><div class="nmr-big nmr-b${x.tier}">${pl(x.num, "", 300)}</div><div class="nmr-sum"><span><small>Твоя цена</small><b id="nmr-p">${rub(price)}</b></span><span><small>На руки</small><b id="nmr-g">${rub(price * .95)}</b></span></div>
                <input type="range" class="nmr-range" id="nmr-r" min="50" max="200" value="${Math.round(price / x.value * 100)}"><p class="nmr-dim" id="nmr-hint"></p>
                <div class="nmr-chips">${steps.map(s => `<button data-a="pstep" data-v="${s}">${s === 1 ? "оценка" : `${s > 1 ? "+" : "−"}${Math.round(Math.abs(s - 1) * 100)}%`}</button>`).join("")}</div>
                <p class="nmr-dim">Оценка ${rub(x.value)}. Рынок берёт 5% с продавца.</p><button class="nmr-btn main" data-a="dolist"><b>Выставить</b></button>`);
            const show = () => { $("nmr-p").textContent = rub(price); $("nmr-g").textContent = rub(price * .95); $("nmr-hint").textContent = hint(); $("nmr-r").value = Math.round(price / x.value * 100); };
            show(); $("nmr-r").oninput = e => { price = nice(x.value * e.target.value / 100); $("nmr-p").textContent = rub(price); $("nmr-g").textContent = rub(price * .95); $("nmr-hint").textContent = hint(); };
            sheetCtx = { step: s => { price = nice(x.value * s); hapt(); show(); }, go: () => act("/api/plates/list", { ref: String(x.id), price }, reload) };
        };
        paint();
    }
    async function toCar(x) {
        sheet(`<h3>На какую машину</h3><div class="nmr-wait">Примеряем…</div>`);
        try {
            const d = await api(`/api/plates/fit?id=${x.id}`);
            sheet(`<h3>На какую машину</h3><div class="nmr-big nmr-b${x.tier}">${pl(x.num, "", 280)}</div>
                ${d.cars.length ? `<div class="nmr-carlist fit">${d.cars.map(c => `<button data-a="mount" data-v="${x.id}" data-s="${c.id}" ${c.listed ? "disabled" : ""}><span class="nmr-cph">${window.marketCarPhoto ? marketCarPhoto({ ...c, plate: x.num }) : ""}</span>
                    <span><b>${esc(c.name)}</b><small>${c.listed ? "в продаже: сначала сними объявление" : c.match ? `🎯 в масть: ${esc(c.match)}` : c.capped ? "дешёвой машине такой номер дорог" : "встанет как родной"}</small></span><strong class="${c.match ? "match" : ""}">${c.add ? `+${short(c.add)} ₽` : "0 ₽"}</strong></button>`).join("")}</div>`
                : `<div class="nmr-empty">В гараже нет машин</div>`}
                <p class="nmr-dim">Покупатель доплатит за хороший номер, но не больше десятой части цены машины. В масть заплатит чуть дороже оценки.</p>
                ${d.suits.length ? `<div class="nmr-suits"><small>В масть</small>${d.suits.map(s => `<i>${esc(s)}</i>`).join("")}</div>` : ""}`);
        } catch (e) { toast(e.message, "error"); closeSheet(); }
    }
    // Номер машины из гаража: снять, поменять. Открывается и из «Гаража»
    async function carSheet(id) {
        sheet(`<h3>Номер на машине</h3><div class="nmr-wait">Идём к машине…</div>`);
        try {
            const d = await api("/api/plates/mine"); M = d; const c = d.cars.find(x => x.id === Number(id)); if (!c) { closeSheet(); return; }
            const free = d.items.filter(x => x.state === "own").slice(0, 30), p = c.plate;
            sheet(`<h3>${esc(c.name)}</h3><div class="nmr-carbig">${window.marketCarPhoto ? marketCarPhoto({ ...c, plate: p && p.num }) : ""}</div>
                ${p ? `<div class="nmr-sum">${pl(p.num, "", 170)}<span><small>${p.tier ? "Оценка номера" : "Номер обычный"}</small><b class="nmr-t${p.tier || 0}">${short(p.value || 0)} ₽</b></span></div>
                    <p class="nmr-dim">${p.add ? `С этим номером машину возьмут на <b>${rub(p.add)}</b> дороже${p.match ? `. В масть: ${esc(p.match)}` : ""}.` : "К цене машины такой номер ничего не добавляет."}</p>` : `<p class="nmr-dim">Номер снят. Можно продавать и так.</p>`}
                ${c.locked ? `<div class="nmr-empty">🏛️ У этой машины номер не меняют</div>` : c.status === "listed" ? `<div class="nmr-empty">Машина в продаже: сними объявление, чтобы поменять номер</div>`
                : `${p ? `<button class="nmr-btn" data-a="offcar" data-v="${c.id}">${p.tier ? "Снять себе в гараж" : "Снять и сдать скупщику"}</button>` : ""}
                    ${free.length ? `<div class="nmr-h">Поставить из гаража</div><div class="nmr-fits">${free.map(x => `<button data-a="mount" data-v="${x.id}" data-s="${c.id}">${pl(x.num, "", 150)}<span><b>${short(x.value)} ₽</b>${tag(x.tier)}</span></button>`).join("")}</div>` : `<button class="nmr-btn main" data-a="topress">Напечатать новый</button>`}`}`);
        } catch (e) { toast(e.message, "error"); closeSheet(); }
    }

    // =================================================================
    // РЫНОК
    // =================================================================
    let K = null, mkTab = "buy", mkKind = "all", mkSort = "new";
    async function loadMarket(quiet) {
        const b = $("nmr-body");
        if (!quiet || !K) b.innerHTML = `<div class="nmr-wait">Идём на рынок…</div>`;
        try { K = await api("/api/plates/market"); balance(K.balance); if (tab === "market") renderMarket(); }
        catch (e) { if (!K) b.innerHTML = `<div class="nmr-wait">${esc(e.message)}</div>`; }
    }
    function lotHTML() {
        const l = K.lot;
        return `<button class="nmr-lot nmr-b${l.tier}" data-a="lot"><small>ЛОТ ДНЯ <em>до 21:00 · <span data-left="${esc(l.ends_at)}">${left(l.ends_at)}</span></em></small>${pl(l.num, "", 300)}
            <div><span><small>${l.now ? (l.mine ? "Твоя ставка последняя" : `Лидер: ${esc(l.leader)}`) : "Старт"}</small><b>${rub(l.now || l.start)}</b></span><i>${l.mine ? "Ты ведёшь" : "Поставить"}</i></div></button>`;
    }
    const delta = x => { const k = Math.round((x.price / x.value - 1) * 100); return k <= -3 ? `<s class="good">−${-k}%</s>` : k >= 3 ? `<s class="bad">+${k}%</s>` : `<s>по оценке</s>`; };
    function renderMarket() {
        const y = window.scrollY, list = K.items.filter(x => mkKind === "all" || (mkKind === "good" && x.price < x.value * .97) || (mkKind === "blat" && x.tier >= BLAT))
            .sort({ new: (a, b) => (b.at || "").localeCompare(a.at || ""), cheap: (a, b) => a.price - b.price, dear: (a, b) => b.price - a.price, deal: (a, b) => a.price / a.value - b.price / b.value }[mkSort]);
        const F = { all: "Все", good: "Ниже оценки", blat: "Блатные" }, SO = { new: "Новые", deal: "Выгодные", cheap: "Дешевле", dear: "Дороже" };
        $("nmr-body").innerHTML = `${lotHTML()}<div class="nmr-seg"><button class="${mkTab === "buy" ? "on" : ""}" data-a="mkt" data-v="buy">Купить · ${K.items.length}</button><button class="${mkTab === "mine" ? "on" : ""}" data-a="mkt" data-v="mine">Мои · ${K.mine.length}</button></div>
            ${mkTab === "buy" ? `<div class="nmr-chips">${Object.entries(F).map(([k, t]) => `<button class="${mkKind === k ? "on" : ""}" data-a="mkk" data-v="${k}">${t}</button>`).join("")}</div>
                <div class="nmr-sorts">${Object.entries(SO).map(([k, t]) => `<button class="${mkSort === k ? "on" : ""}" data-a="mks" data-v="${k}">${t}</button>`).join("")}</div>
                ${list.length ? `<div class="nmr-ads">${list.map(x => `<button class="nmr-ad nmr-b${x.tier}" data-a="ad" data-v="${x.id}">${pl(x.num, "", 148)}<span><b>${short(x.price)} ₽</b>${delta(x)}</span><small>${tag(x.tier)}👤 ${esc(x.seller)}</small></button>`).join("")}</div>`
                : `<div class="nmr-empty">${K.items.length ? "Таких номеров сейчас не продают" : "Пока никто ничего не продаёт. Выставь свой номер первым"}</div>`}`
            : `${K.mine.length ? K.mine.map(x => `<div class="nmr-my nmr-b${x.tier}"><div>${pl(x.num, "", 150)}<span><b>${short(x.price)} ₽</b><small>${ago(x.at)}</small></span><button data-a="unlist" data-v="${x.id}">Снять</button></div></div>`).join("")
                : `<div class="nmr-empty">Ты ничего не продаёшь. Открой гараж, выбери номер и нажми «На рынок»</div>`}
                <button class="nmr-btn ${K.mine.length ? "" : "main"}" data-a="tab" data-v="mine">Выбрать номер из гаража</button><p class="nmr-dim">Одновременно можно выставить ${K.ads_max}.${K.ads_max < 10 ? " С уровнем мест на рынке больше." : ""}</p>
                ${(K.sales || []).length ? `<div class="nmr-h">Недавно продано</div><div class="nmr-feed">${K.sales.map(s => `<div>${pl(s.num, "", 92)}<span><small>${ago(s.at)}</small></span><em class="nmr-t1">+${short(s.money)} ₽</em></div>`).join("")}</div>` : ""}`}`;
        window.scrollTo(0, y);
    }
    function adSheet(x) {
        const price = x.price, locked = !K.trade;
        sheet(`<div class="nmr-big nmr-b${x.tier}">${pl(x.num, "", 340)}</div><div class="nmr-sum"><span><small>Цена</small><b>${rub(price)}</b></span><span><small>Оценка</small><b class="nmr-t${x.tier}">${rub(x.value)}</b></span></div>
            <div class="nmr-seller"><i>👤</i><span><b>${esc(x.seller)}</b><small>Игрок. Цена без торга</small></span></div>${marksHTML(x)}
            ${x.old ? `<p class="nmr-dim">Номер куплен ещё до рынка: скупщик даст за него не больше ${rub(x.sell)}.</p>` : ""}
            <button class="nmr-btn main" data-a="buy" data-v="${x.id}" ${locked ? "disabled" : ""}><b>${locked ? `Покупка у игроков с ${K.trade_level} уровня` : "Купить"}</b>${locked ? "" : `<span>${rub(price)}</span>`}</button>
            ${x.tier >= 3 ? `<button class="nmr-link" data-a="story" data-v="${esc(x.num)}">История номера</button>` : ""}`);
    }
    async function buy(id) {
        const x = K.items.find(a => a.id === Number(id)); if (!x) return;
        const price = x.price;
        if (price > 5e6 && !(await askConfirm(`Купить ${x.num} за ${rub(price)}?`))) return;
        const r = await act("/api/plates/buy", { id: x.id, price });
        if (r) { S.coins(); haptic("success"); closeSheet(); if (window.Empire && Empire.burst) Empire.burst(innerWidth / 2, innerHeight * .4, { n: 34 }); }
        loadMarket(true);
    }
    function lotSheet() {
        const l = K.lot, a = l.next, opts = [a, Math.round(a * 1.1 / 1e5) * 1e5, Math.round(a * 1.25 / 1e5) * 1e5].filter((v, i, m) => v >= a && m.indexOf(v) === i);
        sheet(`<h3>Лот дня</h3><div class="nmr-big nmr-b${l.tier}">${pl(l.num, "", 340)}</div><div class="nmr-sum"><span><small>${l.now ? `Ставка: ${l.mine ? "твоя" : esc(l.leader)}` : "Старт"}</small><b>${rub(l.now || l.start)}</b></span><span><small>Оценка</small><b class="nmr-t${l.tier}">${rub(l.value)}</b></span></div>${marksHTML(l)}
            <p class="nmr-dim">Один номер на всю игру, торги до 21:00 по Москве. Деньги за ставку блокируются, перебили — сразу возвращаются. Ставка в последнюю минуту продлевает торги ещё на минуту.</p>
            ${l.mine ? `<div class="nmr-empty">Ты ведёшь. Если никто не перебьёт, номер твой</div>` : K.trade ? `<div class="nmr-bids">${opts.map((v, i) => `<button class="${i ? "" : "main"}" data-a="bid" data-v="${v}">${short(v)} ₽</button>`).join("")}</div>` : `<div class="nmr-empty">🔒 Ставки с ${K.trade_level} уровня</div>`}`);
    }

    // =================================================================
    // АЛЬБОМ И СЛАВА
    // =================================================================
    async function loadAlbum() {
        const b = $("nmr-body"); b.innerHTML = `<div class="nmr-wait">Листаем альбом…</div>`;
        try {
            const d = await api("/api/plates/album"); if (tab !== "album") return;
            const done = d.sets.filter(s => s.claimed).length;
            H.album = { ready: d.sets.filter(s => s.ready).length, done, of: d.sets.length }; badges();
            b.innerHTML = `<div class="nmr-alb-t"><b>Альбом</b><span>${done} из ${d.sets.length} серий</span><p>Клетка закрывается, если такой номер хоть раз был у тебя: с пресса, с машины или с рынка. Потом его можно продать.</p></div>
                ${[...d.sets].sort((a, c) => c.ready - a.ready || a.claimed - c.claimed).map(s => `<section class="nmr-set ${s.ready ? "ready" : ""} ${s.claimed ? "claimed" : ""}"><header><i>${s.icon}</i><span><b>${esc(s.title)}</b><small>${esc(s.sub)}</small></span><em>${s.claimed ? "✓" : `${s.n}/${s.of}`}</em></header>
                    <div class="${s.id === "cities" ? "wide" : ""}">${s.items.map(i => `<i class="${i.got ? "got" : ""}">${esc(i.k[0] === "l" ? Plate.lat(i.t) : i.t)}</i>`).join("")}</div>
                    <footer><span>${short(s.money)} ₽ и ${num(s.xp)} XP</span>${s.ready ? `<button data-a="claim" data-v="${s.id}">Забрать</button>` : `<u><s style="width:${s.n / s.of * 100}%"></s></u>`}</footer></section>`).join("")}`;
        } catch (e) { b.innerHTML = `<div class="nmr-wait">${esc(e.message)}</div>`; }
    }
    async function loadTop() {
        const b = $("nmr-body"); b.innerHTML = `<div class="nmr-wait">Поднимаем архивы…</div>`;
        try {
            const d = await api("/api/plates/top"); if (tab !== "top") return;
            H.feed = d.feed;
            const T = d.items, who = x => `<button class="nmr-nick" data-a="player" data-v="${x.owner}">${x.mine ? "Ты" : esc(x.nick)}</button>`;
            b.innerHTML = `<div class="nmr-alb-t"><b>Слава</b><p>Самые дорогие номера игры и у кого они. Каждый номер здесь один.</p></div>
                <div class="nmr-blat"><span>Блатных у игроков и на рынке</span><b>${num(d.blat.all - d.blat.left)} <small>из ${num(d.blat.all)}</small></b><u><s style="width:${Math.max(1.5, (1 - d.blat.left / d.blat.all) * 100)}%"></s></u><button data-a="leaders">У кого больше всех ›</button></div>
                ${T.length ? `<div class="nmr-pod">${T.slice(0, 3).map((x, i) => `<div class="p${i} nmr-b${x.tier}"><em>${["🥇", "🥈", "🥉"][i]}</em><span data-a="story" data-v="${esc(x.num)}">${pl(x.num, "", i ? 150 : 300)}</span><b>${short(x.value)} ₽</b>${who(x)}</div>`).join("")}</div>
                    <div class="nmr-rank">${T.slice(3).map((x, i) => `<div class="${x.mine ? "me" : ""}"><em>${i + 4}</em><span data-a="story" data-v="${esc(x.num)}">${pl(x.num, "", 118)}</span><b>${short(x.value)} ₽</b>${who(x)}</div>`).join("")}</div>` : `<div class="nmr-empty">Пока ни у кого нет дорогих номеров. Будь первым</div>`}
                ${d.feed.length ? `<div class="nmr-h">Что происходит</div><div class="nmr-feed">${d.feed.map(r => `<div data-a="story" data-v="${esc(r.num)}">${pl(r.num, "", 92)}<span><b>${esc(r.nick)}</b> ${esc(r.say)}<small>${ago(r.at)}</small></span><em class="nmr-t${r.tier}">${short(r.price || r.value)} ₽</em></div>`).join("")}</div>` : ""}`;
        } catch (e) { b.innerHTML = `<div class="nmr-wait">${esc(e.message)}</div>`; }
    }
    async function story(n) {
        sheet(`<h3>История номера</h3><div class="nmr-wait">Поднимаем архив…</div>`);
        try {
            const d = await api(`/api/plates/story?num=${encodeURIComponent(n)}`);
            sheet(`<div class="nmr-big nmr-b${d.tier}">${pl(d.num, "", 340)}</div><div class="nmr-sum"><span><small>Оценка</small><b class="nmr-t${d.tier}">${rub(d.value)}</b></span>${tag(d.tier)}</div><small class="nmr-reg">${esc(d.region)}</small>${marksHTML(d)}
                ${d.suits.length ? `<div class="nmr-suits"><small>В масть</small>${d.suits.map(s => `<i>${esc(s)}</i>`).join("")}</div>` : ""}
                ${d.story.length ? `<div class="nmr-h">История</div><div class="nmr-story">${d.story.map(s => `<p><b>${esc(s.nick)}</b> ${esc(s.say)}${s.price ? ` за ${short(s.price)} ₽` : ""}<small>${ago(s.at)}</small></p>`).join("")}</div>` : ""}`);
        } catch (e) { toast(e.message, "error"); closeSheet(); }
    }
    function share(n) {
        const a = [run.item, ...(run.list || []), ...(M ? M.items : [])].find(x => x && x.num === n) || {}, link = H.link || "https://t.me/perekupcargamebot";
        const text = `🔢 ${n}${a.tier != null ? ` — ${TNAME[a.tier].toLowerCase()} номер, оценка ${short(a.value)} ₽` : ""}. Попробуй выбить дороже в «Перекупе»`;
        const say = en() ? I18N.t(text) : text;
        const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(say)}`;
        try { Telegram.WebApp.openTelegramLink(url); } catch (e) { window.open(url, "_blank"); }
    }

    // =================================================================
    // ВЫЕЗЖАЮЩАЯ ПАНЕЛЬ И НАЖАТИЯ
    // =================================================================
    let sheetCtx = null;
    function sheet(html) {
        let m = $("nmr-sheet");
        if (!m) {
            m = document.createElement("div"); m.id = "nmr-sheet"; m.className = "nmr-modal";
            m.innerHTML = `<div class="nmr-pan"><div class="nmr-grab"></div><div class="nmr-in"></div></div>`;
            m.addEventListener("click", e => { if (e.target === m) closeSheet(); else click(e); });
            const p = m.firstElementChild; let y0 = null, dy = 0;          // потянуть вниз — закрыть
            p.addEventListener("pointerdown", e => { if (!e.target.closest(".nmr-grab")) return; y0 = e.clientY; dy = 0; p.style.transition = "none"; p.setPointerCapture(e.pointerId); });
            p.addEventListener("pointermove", e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); p.style.transform = `translateY(${dy}px)`; });
            const up = () => { if (y0 == null) return; y0 = null; p.style.transition = ""; p.style.transform = ""; if (dy > 70) closeSheet(); };
            p.addEventListener("pointerup", up); p.addEventListener("pointercancel", up);
            document.body.appendChild(m);
            requestAnimationFrame(() => m.classList.add("on"));
        }
        const box = m.querySelector(".nmr-in"), keep = box.dataset.h === (html.match(/<h3>(.*?)<\/h3>/) || [])[1];
        const y = m.firstElementChild.scrollTop;
        box.innerHTML = html; box.dataset.h = (html.match(/<h3>(.*?)<\/h3>/) || [])[1] || ""; sheetCtx = null;
        m.firstElementChild.scrollTop = keep ? y : 0;
    }
    function closeSheet() { const m = $("nmr-sheet"); sheetCtx = null; if (!m) return; m.id = ""; m.classList.remove("on"); setTimeout(() => m.remove(), 240); }

    const ACT = {
        close: () => closeSheet(), back: () => { closeSheet(); showScreen(from); }, bank: () => showScreen("bank"), reload: load, car: () => { showScreen("market"); }, tab: v => { closeSheet(); hapt(); go(v); },
        go: press, five: () => { if (run.on) return; five = !five; hapt(); controls(); }, odds: () => run.on || oddsSheet(), combos: v => combosSheet(v), regions: () => run.on || regionsSheet(), reg: setReg, leaders: () => Empire.leaders("plates"),
        keep: () => keep(), pick5: v => pick5(Number(v)), hit: () => run.item && hitSheet(run.item),
        cell: v => sheetCtx && sheetCtx.cell(Number(v)), besthit: () => sheetCtx && sheetCtx.best(), dohit: () => sheetCtx && sheetCtx.go(), share, story,
        order: v => orderSheet(Number(v)), give: (v, s) => giveOrder(v, s),
        minef: v => { mineF = v; hapt(); renderMine(); }, mines: v => { mineS = v; hapt(); renderMine(); }, item: v => itemSheet(itemById(v)), car1: v => carSheet(v),
        expand: async () => { if (await askConfirm(`Расширить гараж на 10 мест за ${rub(M.expand)}?`)) act("/api/plates/expand", {}, () => loadMine(true)); },
        junk: async () => { const j = M.items.filter(x => x.state === "own" && x.tier < 3); if (await askConfirm(`Сдать скупщику всё ниже «Козырного»: ${j.length} ${plural(j.length, "номер", "номера", "номеров")} за ${rub(j.reduce((a, x) => a + x.sell, 0))}?`)) act("/api/plates/sell", { below: 3 }, () => { S.coins(); j.forEach(x => drop(String(x.id))); loadMine(true); }); },
        keepset: () => sheet(`<h3>Что оставлять</h3><p class="nmr-dim">Напечатанный номер от этой ступени сам ляжет в гараж. Остальные скупщик забирает, когда печатаешь дальше.</p><div class="nmr-tickets">${[1, 2, 3, 4].map(t => `<button class="${(M ? M.keep : H.keep) === t ? "on" : ""}" data-a="keeplvl" data-v="${t}"><i class="nmr-t${t}">${t}</i><span><b class="nmr-t${t}">От «${TNAME[t]}»</b></span></button>`).join("")}</div>`),
        keeplvl: v => act("/api/plates/settings", { keep: Number(v) }, () => { H.keep = Number(v); reload(); }),
        tocar: v => toCar(itemById(v)), tosale: v => listSheet(itemById(v)), tohit: v => hitSheet(itemById(v), String(v)), tome: v => act("/api/plates/personal", { id: Number(v) || null }, reload),
        dealer: async v => { const x = itemById(v); if (x.tier >= 3 && !(await askConfirm(`Сдать ${x.num} скупщику за ${rub(x.sell)}? На рынке за него могут дать до ${rub(x.value)}.`))) return; act("/api/plates/sell", { refs: [String(v)] }, () => { S.coins(); drop(String(v)); reload(); }); },
        mount: (v, s) => act("/api/plates/mount", { id: Number(v), car_id: Number(s) }, r => { S.lock(2); if (r.match) haptic("success"); after(); }), offcar: v => act("/api/plates/unmount", { car_id: Number(v) }, after),
        pstep: v => sheetCtx && sheetCtx.step(Number(v)), dolist: () => sheetCtx && sheetCtx.go(), unlist: v => act("/api/plates/unlist", { id: Number(v) }, reload), topress: () => { closeSheet(); open("press"); },
        mkt: v => { mkTab = v; hapt(); renderMarket(); }, mkk: v => { mkKind = v; hapt(); renderMarket(); }, mks: v => { mkSort = v; hapt(); renderMarket(); }, ad: v => { const x = K.items.find(a => a.id === Number(v)); if (x) adSheet(x); },
        buy, lot: lotSheet, bid: async v => { if (Number(v) > 5e6 && !(await askConfirm(`Поставить ${rub(v)}? Деньги спишутся сейчас и вернутся, если тебя перебьют.`))) return; const l = K.lot; if (await act("/api/plates/bid", { price: Number(v), num: l.num }, () => { S.stamp(); closeSheet(); loadMarket(true); })) return; await loadMarket(true); if (!$("nmr-sheet")) return; if (K.lot.num === l.num) lotSheet(); else closeSheet(); },
        claim: v => act("/api/plates/album/claim", { id: v }, () => { S.win(4); haptic("success"); if (window.Empire && Empire.burst) Empire.burst(innerWidth / 2, innerHeight * .45, { n: 50 }); loadAlbum(); }), player: v => window.Empire && Empire.player && Empire.player(Number(v)),
    };
    // панель номера открыта из гаража — там и перечитать
    function after() { closeSheet(); if (typeof currentScreen !== "undefined" && currentScreen === "garage" && typeof loadGarage === "function") { loadState().then(() => loadGarage()).catch(() => {}); return; } reload(); }
    function click(e) {
        const b = e.target.closest("[data-a]"); if (!b || b.disabled) return;
        const f = ACT[b.dataset.a]; if (!f) return;
        e.stopPropagation(); f(b.dataset.v, b.dataset.s, b);
    }

    // =================================================================
    // НОМЕРА ВОКРУГ: карточка в гараже, находка после покупки машины, значок в меню
    // =================================================================
    function carRow(c, still) {
        if (c.legend || c.quest || (typeof featureLevel === "function" && featureLevel() < 2)) return "";
        const p = c.plate, t = p && p.tier || 0, note = !p ? "поставь свой из гаража" : p.add ? `+${short(p.add)} ₽ к цене${p.match ? " · в масть" : ""}` : t ? "к цене не добавляет" : "обычный";
        return `<${still ? "div" : "button"} class="nmr-carrow" ${still ? "" : `onclick="event.stopPropagation();Nomera.carSheet(${Number(c.id)})"`}>${p ? pl(p.num, "", 128) : `<span class="nmr-nonum">без номера</span>`}
            <span><b class="${t ? `nmr-t${t}` : ""}">${p ? (t ? TNAME[t] : "Номер") : "Номера нет"}</b><small>${note}</small></span>${still ? "" : "<em>›</em>"}</${still ? "div" : "button"}>`;
    }
    // Купил машину, а на ней стоит хороший номер: говорим об этом, как только игрок свободен
    let finds = [], findTimer = null;
    function lookAtCars(cars) {
        let seen = null; try { seen = JSON.parse(store("cars")); } catch (e) {}
        const ids = cars.map(c => c.id);
        if (Array.isArray(seen)) finds.push(...cars.filter(c => !seen.includes(c.id) && c.plate && c.plate.tier >= 2 && !c.legend));
        if (!Array.isArray(seen) || ids.length !== seen.length || ids.some(i => !seen.includes(i))) store("cars", JSON.stringify(ids));
        if (finds.length && !findTimer) findTimer = setInterval(showFind, 1500);
    }
    function showFind() {
        if (!finds.length) { clearInterval(findTimer); findTimer = null; return; }
        const where = typeof currentScreen !== "undefined" ? currentScreen : "";
        if (document.hidden || !["menu", "home", "garage", "market", "messages", "chat", "auction"].includes(where)) return;
        if ([window.Meet3D, window.Museum3D, window.Electric3D].some(m => m && m.active)) return;
        if (document.querySelector("#auc, .lvlpop:not(.hidden), .em-modal.on, .lfx, .p3:not(.hidden), #plg, .ul-pop, .tip-ov, .ride, #inspection:not(.hidden), #sheet:not(.hidden), #nmr-sheet")) return;
        const c = finds.shift(), p = c.plate;
        sheet(`<div class="nmr-found nmr-b${p.tier}"><small>Находка</small><h3>На машине остался номер</h3><div class="nmr-carbig">${window.marketCarPhoto ? marketCarPhoto(c) : ""}</div><div class="nmr-found-pl">${pl(p.num, "", 330)}</div></div>
            <div class="nmr-sum"><span><small>Оценка</small><b class="nmr-t${p.tier}">${rub(p.value)}</b></span>${tag(p.tier)}</div>
            <p class="nmr-dim">${p.add ? `Можно оставить: ${esc(c.name)} возьмут с ним на <b>${rub(p.add)}</b> дороже${p.match ? `. В масть: ${esc(p.match)}` : ""}. А можно снять и продать отдельно.` : `${esc(c.name)} от него дороже не станет, лучше снять и продать отдельно.`}</p>
            <button class="nmr-btn main" data-a="offcar" data-v="${c.id}"><b>Снять себе в гараж</b></button><button class="nmr-btn" data-a="close">Пусть остаётся</button>`);
        S.unlock(); S.win(p.tier); haptic("success");
        if (window.Empire && Empire.burst) Empire.burst(innerWidth / 2, innerHeight * .45, { n: 30 + p.tier * 8 });
    }

    // ---------- главное меню ----------
    function applyState(st) {
        if (st && st.garage) lookAtCars(st.garage);
        const n = st && st.empire && st.empire.plates; if (!n) return;
        const v = n.free;
        const e = $("badge-plates"); if (e) { e.textContent = v ? String(v) : ""; e.classList.toggle("hidden", !v); }
    }
    return { open, back: () => ACT.back(), onScreen, applyState, carSheet, carRow, get busy() { return run.on; }, get reveal() { return run.on || Date.now() < run.until; }, get idle() { return !!stage.ctl && !run.on; }, _run: run, _stage: stage };
})();
