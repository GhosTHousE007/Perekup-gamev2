// Аукцион: приложение на телефоне (каталог, запись) и зал торгов — подиум с 3D-машиной,
// табло ставок, таблички участников, аукционист «раз… два… продано!».
window.Auction = (() => {
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const num = n => Math.round(Number(n) || 0).toLocaleString("ru-RU");
    const rub = n => `${num(n)} ₽`;
    const short = n => { n = Number(n) || 0; return n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, "").replace(".", ",")} млн` : `${Math.round(n / 1000)} тыс.`; };
    const kms = n => `${num(n)} км`;
    const CITY_SHORT = { "Санкт-Петербург": "Петербург" };
    const cityName = c => CITY_SHORT[c] || c;
    const photo = c => window.marketCarPhoto ? marketCarPhoto({ ...c, id: c.i + 1, market_price: c.value || (c.est && c.est[0]) || c.start }) : "";
    const SEG_CLS = ["s1", "s2", "s3", "s4", "s5"];
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };

    // ---------- звук: всё синтезом, без файлов ----------
    const S = (() => {
        let ctx = null;
        const on = () => { try { return localStorage.getItem("rp-sound") !== "0"; } catch (e) { return true; } };
        const ac = () => { try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== "running") ctx.resume()?.catch(() => {}); } catch (e) { return null; } return ctx; };
        function tone(freq, dur, vol, type = "sine", to, delay = 0) {
            const c = ac(); if (!c || !on()) return;
            const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + delay;
            o.type = type; o.frequency.setValueAtTime(freq, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
            g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
        }
        function noise(dur, freq, vol, delay = 0, q = 0.8) {
            const c = ac(); if (!c || !on()) return;
            const n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
            for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / n);
            const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
            s.buffer = buf; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol;
            s.connect(f); f.connect(g); g.connect(c.destination); s.start(c.currentTime + delay);
        }
        return {
            unlock: ac,
            bid() { tone(880, 0.09, 0.12, "triangle"); tone(1320, 0.12, 0.08, "triangle", null, 0.06); },
            tick() { tone(1500, 0.05, 0.05, "square"); },
            knock() { tone(170, 0.16, 0.5, "sine", 80); noise(0.07, 900, 0.5); tone(150, 0.14, 0.4, "sine", 70, 0.18); noise(0.06, 800, 0.4, 0.18); },
            crowd() { noise(1.6, 1400, 0.16, 0.1, 0.4); noise(1.2, 2600, 0.08, 0.3, 0.5); },
            win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.32, 0.14, "triangle", null, i * 0.11)); },
            engine() { tone(55, 1.6, 0.18, "sawtooth", 95); tone(82, 1.4, 0.06, "square", 130, 0.1); },
            fanfare() { [[392, 0], [523, 0.13], [659, 0.26], [784, 0.39]].forEach(([f, d]) => { tone(f, 0.5, 0.09, "sawtooth", null, d); tone(f * 2, 0.4, 0.03, "triangle", null, d); }); },
            swoosh() { noise(1.1, 500, 0.22, 0, 0.6); noise(0.9, 1200, 0.08, 0.15, 0.7); },
        };
    })();

    // =====================================================================
    // ПРИЛОЖЕНИЕ «АУКЦИОН»
    // =====================================================================
    let A = null, selCity = null, selDay = null;

    async function open() {
        const body = $("auction-body");
        if (!body) return;
        if (!A) body.innerHTML = `<div class="ap-load"><i></i>Загружаем каталог торгов…</div>`;
        try { A = await api("/api/auction"); } catch (e) { body.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        const mine = A.cities.flatMap(c => c.days.filter(d => d.registered).map(d => ({ city: c.name, day: d.day })));
        if (!selCity || !A.cities.some(c => c.name === selCity)) {
            selCity = (A.cities.find(c => c.here) || (mine[0] && A.cities.find(c => c.name === mine[0].city)) || A.cities[0]).name;
        }
        const C = A.cities.find(c => c.name === selCity);
        if (!selDay || !C.days.some(d => d.day === selDay)) selDay = (C.days.find(d => d.registered) || C.days.find(d => d.reg_open) || C.days[0]).day;
        render();
    }

    function ticketHTML(c, d) {
        const today = d.label === "Сегодня";
        const phase = { early: "⏰ Зал откроется в 11:00", waiting: "🚪 Зал открыт — торги в 12:00", live: "🔴 Идут торги!", done: "Торги завершены" }[d.phase] || "";
        return `<div class="ap-ticket ${today ? "today" : ""}">
            <div class="ap-tk-l"><small>Аукцион · вход по записи</small><b>${esc(cityName(c.name))}</b><span>${esc(d.label)}, ${esc(d.date)} · 12:00</span>${today ? `<em>${phase}</em>` : ""}</div>
            <div class="ap-tk-r"><small>табличка</small><b>№${d.paddle}</b><i class="ap-qr"></i></div>
            <div class="ap-tk-btns">${today && d.phase !== "done" ? `<button class="primary-button small-button" onclick="Auction.go('${esc(c.name)}')">${c.here && A.place === "auction" ? "🔨 Войти в зал" : "🧭 Как добраться"}</button>` : ""}</div>
        </div>`;
    }

    function render() {
        const body = $("auction-body");
        if (!body || !A) return;
        const C = A.cities.find(c => c.name === selCity);
        const D = C.days.find(d => d.day === selDay) || C.days[0];
        const tickets = A.cities.flatMap(c => c.days.filter(d => d.registered && d.phase !== "done").map(d => ticketHTML(c, d)));
        body.innerHTML = `
            <div class="ap-hero">
                <div class="ap-hero-glow"></div>
                <div class="ap-logo"><span>🔨</span><div><b>АВТОТОРГИ</b><small>Москва · Петербург · Сочи</small></div></div>
                <div class="ap-facts"><div><b>12:00</b><small>каждый день</small></div><div><b>5</b><small>лотов</small></div><div><b>${short(A.fee).replace(" тыс.", "к")}</b><small>вход</small></div></div>
                <p>Машины выезжают на подиум, ставки — поднятием таблички. Запись только заранее — до 11:00 дня торгов. Без записи в зал не пустят. Лоты продаются как есть, без осмотра.</p>
            </div>
            ${tickets.length ? `<div class="ap-h">Мои записи</div><div class="ap-tickets">${tickets.join("")}</div>` : ""}
            <div class="ap-h">Торги</div>
            <div class="ap-cities">${A.cities.map(c => `<button class="${c.name === selCity ? "on" : ""}" onclick="Auction.pickCity('${esc(c.name)}')">
                <b>${esc(cityName(c.name))}</b><small>${c.here ? "📍 ты здесь" : `${num(c.dist)} км`}</small></button>`).join("")}</div>
            <div class="ap-days">${C.days.map(d => `<button class="${d.day === D.day ? "on" : ""}" onclick="Auction.pickDay('${d.day}')">
                <b>${esc(d.label)}</b><small>${esc(d.date)}${d.registered ? " · ✓" : !d.reg_open ? " · 🔒" : ""}</small></button>`).join("")}</div>
            <div class="ap-lots">${D.lots.map((l, i) => `<div class="ap-lot" style="animation-delay:${i * 0.05}s">
                <div class="ap-lot-ph">${photo(l)}<span class="ap-seg ${SEG_CLS[i]}">${esc(l.segment)}</span><span class="ap-no">Лот ${i + 1}</span></div>
                <div class="ap-lot-b"><b>${esc(l.name)}</b><small>${l.year} · ${kms(l.mileage)} · ${esc(l.condition)} · ${esc(l.gearbox || "")}</small>
                    <small class="ap-src">${esc(l.source)}</small>
                    <div class="ap-pr"><span><small>Старт</small><b>${rub(l.start)}</b></span><span><small>Оценка</small><b>${short(l.est[0])} – ${short(l.est[1])}</b></span></div></div>
            </div>`).join("")}</div>
            <div class="ap-note">⚠️ На аукционе машины не осматривают: скрытые дефекты всплывут уже у тебя. Выигранная машина ждёт на стоянке аукциона.</div>
            <div class="ap-sticky">${D.registered
                ? `<div class="ap-reg-ok">✅ Ты записан · ${esc(cityName(C.name))}, ${esc(D.date)} · табличка №${D.paddle}</div>`
                : D.reg_open
                ? `<button class="ap-reg" onclick="Auction.register('${esc(C.name)}', '${D.day}')"><span>Записаться на торги</span><b>${rub(A.fee)}</b></button>`
                : `<div class="ap-reg-closed">🔒 Запись на сегодня закрыта — она идёт до 11:00. Запишись на завтра</div>`}</div>`;
    }

    async function register(city, day) {
        S.unlock();
        const C = A.cities.find(c => c.name === city), D = C?.days.find(d => d.day === day);
        if (!(await askConfirm(`Записаться на аукцион: ${cityName(city)}, ${D?.date || day} в 12:00? Вход — ${rub(A.fee)}.`))) return;
        try {
            const r = await api("/api/auction/register", { method: "POST", body: JSON.stringify({ city, day }) });
            haptic("success");
            toast(`🔨 Ты записан! Табличка №${r.paddle}. Приезжай к 11:00`, "success", 4500);
            if (window.loadState) loadState().catch(() => {});
            await open();
        } catch (e) { toast(e.message, "error"); }
    }

    // «Как добраться» / «Войти в зал»
    async function go(city) {
        const W = window.World && World.data();
        if (W && W.city === city) {
            if (W.place === "auction" && !W.travel) return enter();
            showScreen("map");
            setTimeout(() => World.place("auction"), 350);
            return;
        }
        if (window.World) World.tickets(city);
    }

    // =====================================================================
    // ЗАЛ ТОРГОВ
    // =====================================================================
    let H = null;          // последнее состояние с сервера
    let hall = null;       // DOM и анимации
    let poller = null, busy = false;
    let SRC = null;        // null — обычный аукцион в городе; {hour} — онлайн-торги (тот же зал, другие адреса)

    // ---------- онлайн-торги: тот же зал, но ставят только живые игроки ----------
    // Зал сам присылает новости: запрос ждёт на сервере, пока что-нибудь поменяется (или 12 секунд — «ничего нового»).
    // Страница зала у всех одна, а своё — табличка, баланс, цена билета — приходит в заголовке x-me.
    async function mpFetch(url, options = {}) {
        const r = await fetch(API + url, { ...options, headers: headers() });
        const t = Number(r.headers.get("x-t"));
        if (r.status === 204) { if (H && SRC) { H.t = t; if (hall) hall.perf = performance.now(); } return null; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
            const info = d.detail && typeof d.detail === "object" ? d.detail : { message: d.detail || d.message };
            throw Object.assign(new Error(info.message || "Ошибка сервера"), { info, status: r.status });
        }
        const me = JSON.parse(r.headers.get("x-me") || "{}");
        const mark = w => { if (w) { w.id = w.pid; w.me = w.pid === me.pid; } return w; };
        d.lots.forEach(l => mark(l.winner));
        if (d.live) { mark(d.live.leader); d.live.bids.forEach(b => mark(b.who)); d.live.bidders.forEach(mark); }
        return Object.assign(d, me, { t, v: Number(r.headers.get("x-v")) });
    }
    const nap = ms => new Promise(r => setTimeout(r, ms));
    let watcher = 0;       // номер слежки за залом: вышел или вошёл в другой — старая остановится сама
    async function watch() {
        const my = ++watcher, here = () => hall && SRC && my === watcher;
        for (let fails = 0; here() && H.status !== "done";) {
            if (document.hidden) { await nap(600); continue; }            // игру свернули — зал не спрашиваем
            const began = performance.now();
            try {
                const d = await mpFetch(`/api/mp/hall?hour=${encodeURIComponent(SRC.hour)}&v=${H.v || 0}`);
                fails = 0;
                if (d && here() && d.v >= (H.v || 0)) apply(d);
            } catch (e) {
                if (e.status === 404) return;                             // торги давно кончились — итоги остаются на экране
                fails++;
            }
            await nap(fails ? Math.min(6000, 400 * 2 ** fails) : Math.max(0, 200 - (performance.now() - began)));
        }
    }
    async function enterOnline(hour) {
        S.unlock();
        let d;
        try {
            d = await mpFetch(`/api/mp/hall?hour=${encodeURIComponent(hour)}`);
        } catch (e) {
            toast(e.message, "error", 5000);
            return;
        }
        SRC = { hour };
        openHall(d);
    }
    // билет прямо из зала: зал обновится сам — в нём прибавится табличка
    async function ticket() {
        if (!hall || !SRC || hall.bidding) return;
        hall.bidding = true;
        S.unlock(); hapt("medium");
        try {
            const r = await api("/api/mp/register", { method: "POST", body: JSON.stringify({ hour: SRC.hour }) });
            haptic("success");
            toast(r.message, "success", 4500);
        } catch (e) { toast(e.message, "error", 4500); }
        if (hall) hall.bidding = false;
    }
    const lotName = l => l.hidden ? "❓ Тёмная лошадка" : l.name;
    const fmtSec = s => { s = Math.max(0, Math.ceil(s)); const m = Math.floor(s / 60); return m ? `${m} мин ${String(s % 60).padStart(2, "0")} с` : `${s} с`; };
    const mskClock = () => { try { return new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }); } catch (e) { return ""; } };

    async function enter() {
        SRC = null;
        S.unlock();
        let d;
        try {
            d = await api("/api/auction/hall");
        } catch (e) {
            if (e.info && e.info.code === "no_reg") return deny(e.info);
            if (!(e.info && e.info.code === "go_place")) toast(e.message, "error");
            return;
        }
        if (d.status === "early") return early(d);
        openHall(d);
    }

    // ---------- охрана не пускает без записи ----------
    function deny(info) {
        closeOverlays();
        const el = document.createElement("div");
        el.className = "auc-deny";
        el.id = "auc-deny";
        el.innerHTML = `
            <div class="ad-scene">
                <div class="ad-door"><i></i><i></i></div>
                <div class="ad-guard">💂</div>
                <div class="ad-bubble">Стоп! Вас нет в списке.</div>
                <div class="ad-rope"><span class="p l"></span><span class="r"></span><span class="p rr"></span></div>
            </div>
            <div class="ad-card">
                <b>Вход только по записи</b>
                <p>Охранник сверил список участников — тебя в нём нет. На торги пускают только тех, кто записался <b>заранее</b> в приложении «Аукцион» на телефоне — до 11:00 дня торгов. Вход стоит ${rub(25000)}.</p>
                <button class="primary-button full" onclick="Auction.closeDeny(); showScreen('auction')">📱 Открыть «Аукцион»</button>
                <button class="secondary-button full" onclick="Auction.closeDeny()">Понятно</button>
            </div>`;
        document.body.appendChild(el);
        requestAnimationFrame(() => el.classList.add("on"));
        haptic("error");
        S.knock();
    }
    function closeDeny() { const el = $("auc-deny"); if (el) { el.classList.remove("on"); setTimeout(() => el.remove(), 350); } }

    function early(d) {
        haptic("warning");
        toast(`🚪 Ты в списке, но зал откроется только в ${d.opens}. Торги — в 12:00`, "info", 4500);
    }

    function closeOverlays() { $("auc")?.remove(); $("auc-deny")?.remove(); }

    // ---------- сцена ----------
    function openHall(d) {
        closeOverlays();
        H = null;
        const el = document.createElement("div");
        el.id = "auc";
        el.className = `auc ${d.online ? "online" : ""}`;
        el.innerHTML = `
            <div class="auc-bg"><i class="auc-sp a"></i><i class="auc-sp b"></i><i class="auc-sp c"></i><i class="auc-haze"></i></div>
            <header class="auc-top">
                <button class="auc-exit" onclick="Auction.leave()">‹ Выйти</button>
                <div class="auc-brand"><b>${d.online ? `${d.icon} ${esc(d.title)}` : "🔨 АУКЦИОН"}</b><small id="auc-sub">${esc(d.online ? "только игроки" : cityName(d.city))}</small></div>
                <div class="auc-mypad" id="auc-pad"></div>
            </header>
            <div class="auc-lots" id="auc-lots"></div>
            <div class="auc-stage" id="auc-stage">
                <canvas id="auc-cv"></canvas>
                <div class="auc-2d" id="auc-2d"></div>
                <div class="auc-myst" id="auc-myst"><span>?</span><small>тёмная лошадка</small></div>
                <div class="auc-key"></div>
                <div class="auc-curtain" id="auc-curtain">
                    <span class="cl"><i class="tie"></i></span><span class="cr"><i class="tie"></i></span>
                    <div class="auc-tease" id="auc-tease"></div>
                </div>
                <div class="auc-valance"><i></i></div>
                <div class="auc-plate" id="auc-plate"></div>
                <div class="auc-stamp" id="auc-stamp"></div>
                <div class="auc-gavel" id="auc-gavel"><svg viewBox="0 0 120 120"><g class="g-head"><rect x="18" y="22" width="62" height="30" rx="8" fill="#8a4b22"/><rect x="18" y="22" width="12" height="30" rx="4" fill="#d9a441"/><rect x="68" y="22" width="12" height="30" rx="4" fill="#d9a441"/><rect x="45" y="50" width="9" height="62" rx="4" fill="#6d3a1a"/></g><ellipse cx="62" cy="114" rx="34" ry="5" fill="rgba(0,0,0,.35)"/></svg></div>
                <div class="auc-crowd"></div>
            </div>
            <div class="auc-panel">
                <div class="auc-say" id="auc-say"></div>
                <div class="auc-board" id="auc-board"></div>
                <div class="auc-people" id="auc-people"></div>
                <div class="auc-ctrl" id="auc-ctrl"></div>
            </div>
            <div class="auc-confetti" id="auc-confetti"></div>`;
        document.body.appendChild(el);
        document.body.classList.add("locked");
        requestAnimationFrame(() => el.classList.add("on"));
        hall = { el, car: null, presented: -1, curtain: "closed", pendingClose: null, seenBids: 0, mode: "hidden", t0: 0, lot: null,
                 lastLotStatus: {}, say: "", sayAt: 0, countBeat: 0, perf: 0 };
        setup3D();
        apply(d);
        if (SRC) watch(); else schedule();
    }

    async function setup3D() {
        if (!window.MenuCar || !MenuCar.create) return fallback2D();
        try {
            const car = await MenuCar.create($("auc-stage"), $("auc-cv"), { podium: true, color: "#888888" });
            if (!hall || !$("auc")) { car.dispose(); return; }
            hall.car = car;
            car.ctl.pitch = 0.2;
            car.ctl.x = -40;
            car.ctl.frame = frame;
            car.start();
            // машина уже должна стоять на подиуме (зашли посреди лота) — ставим её
            if (hall.presented >= 0 && hall.lot) { dress(hall.lot); if (hall.mode === "hidden") { hall.mode = "show"; hall.t0 = performance.now(); hall.yawAt = BASE_YAW; } }
        } catch (e) { console.warn(e); fallback2D(); }
    }
    // своя 3D-модель лота («копейка», W140…)
    function lotModel(lot) {
        if (hall && hall.car && hall.car.setModelFor) hall.car.setModelFor(lot && !lot.hidden ? lot : null);
    }
    // машина на подиуме: цвет и модель; «тёмная лошадка» стоит под покрывалом
    const CLOTH = {c: "#1d0b2e", s: "#b78cf0"};
    function dress(lot) {
        const car = hall && hall.car;
        if (!car || !lot) return;
        if (car.setPlate) car.setPlate(lot.hidden ? null : lot.plate);   // номер легенды — только когда её видно
        if (lot.hidden) {
            car.setColor("#0b0b10");
            if (car.cover) car.cover(true, CLOTH);
            lotModel(null);                                         // у всех «лошадок» под тканью один и тот же силуэт: форма — тоже подсказка
        } else {
            if (car.cover && car.covered) car.cover(false);         // лежит покрывало от прошлого лота — убрать (слетающее пусть долетит)
            car.setColor(lot.color_hex); lotModel(lot);
        }
    }
    function fallback2D() {
        if (!hall) return;
        hall.flat = true;
        $("auc-stage")?.classList.add("flat");
        if (hall.presented >= 0 && hall.lot) $("auc-2d").innerHTML = `<div class="auc-flat-car">${photo(hall.lot)}</div>`;
    }

    const easeOut = k => 1 - Math.pow(1 - k, 3);
    const easeInOut = k => k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const BASE_YAW = 0.55, DRIVE = 2.4, SPIN = 4.2;
    function frame(now, c) {
        if (!hall) return;
        const m = hall.mode, k = (now - hall.t0) / 1000;
        if (m === "hidden") { c.x = -40; c.yaw = BASE_YAW; c.roll = 0; }
        else if (m === "in") {
            // выезжает из-за кулис и тормозит на подиуме
            const e = easeOut(Math.min(1, k / DRIVE));
            c.x = -11 * (1 - e); c.yaw = BASE_YAW;
            c.roll = 0.008 * Math.sin(k * 23) * (1 - e);
            if (k >= DRIVE) { hall.mode = "spin"; hall.t0 = now; arrived(); }
        } else if (m === "spin") {
            // полный оборот на 360° — показать машину со всех сторон
            const kk = Math.min(1, k / SPIN);
            c.x = 0; c.yaw = BASE_YAW + easeInOut(kk) * Math.PI * 2;
            c.roll = -0.05 * Math.exp(-k * 4) * Math.sin(k * 15);   // клюёт носом после остановки
            if (kk >= 1) { hall.mode = "show"; hall.t0 = now; hall.yawAt = BASE_YAW + Math.PI * 2; }
        } else if (m === "show") {
            c.x = 0; c.roll = 0;
            c.yaw = (hall.yawAt ?? BASE_YAW) + k * 0.22;      // подиум медленно вращается
        }
    }
    function arrived() {
        flashPodium();
        S.crowd();
        hapt("medium");
        plate(hall.lot);
    }
    function flashPodium() {
        const st = $("auc-stage"); if (!st) return;
        st.classList.remove("flash"); void st.offsetWidth; st.classList.add("flash");
    }

    // ---------- опрос сервера ----------
    function schedule() {
        clearTimeout(poller);
        if (!hall || SRC) return;
        const live = H && H.status === "live";
        poller = setTimeout(poll, live ? 650 : 1500);
    }
    async function poll() {
        if (SRC) return;
        if (!hall || busy) return schedule();
        busy = true;
        try { apply(await api("/api/auction/hall")); }
        catch (e) {
            if (e.info && e.info.code === "go_place") { leave(true); }
            else if (!/Failed to fetch|Load failed/.test(e.message)) console.warn(e.message);
        }
        busy = false;
        schedule();
    }
    const tNow = () => H ? H.t + (performance.now() - hall.perf) / 1000 : 0;

    function apply(d) {
        if (!hall) return;
        H = d;
        hall.perf = performance.now();
        if (d.balance != null && typeof gameState !== "undefined" && gameState) gameState.balance = d.balance;
        const pad = $("auc-pad");
        if (pad) pad.innerHTML = d.paddle ? `<small>табличка</small><b>№${d.paddle}</b>` : `<small>без билета</small><b>👀</b>`;
        renderLots();
        syncLot();
        renderBoard();
        if (!hall.ticker) hall.ticker = setInterval(tick, 200);
    }

    function curLot() { return H && H.live ? H.lots[H.live.i] : null; }

    // Ход лота на сцене: кулисы закрыты (анонс) → открываются, машина выезжает и делает оборот 360° →
    // торги → «продано!» → кулисы закрываются, за ними меняют машину → следующий лот.
    function syncLot() {
        if (!H || !hall) return;
        // лоты, которые закрылись у нас на глазах — «продано!»
        H.lots.forEach((l, i) => {
            const prev = hall.lastLotStatus[i];
            if (prev && prev !== l.status && (l.status === "sold" || l.status === "unsold") && (prev === "live" || prev === "intro")) sold(l);
            hall.lastLotStatus[i] = l.status;
        });
        const live = H.live;
        if (!live) {                                   // торги окончены
            tease(null);
            if (hall.curtain === "open" && !hall.pendingClose) closeCurtain();
            return;
        }
        const lot = H.lots[live.i];
        if (live.status === "wait") {                  // до начала или пауза между лотами: занавес закрыт
            tease(lot);
            if (hall.curtain === "open" && !hall.pendingClose) closeCurtain();
            return;
        }
        if (hall.presented !== live.i) {              // новый лот выходит на сцену
            hall.presented = live.i;
            hall.lot = lot;
            hall.seenBids = live.n;
            hall.introSaid = false;
            present(lot, live.status === "intro");
        }
    }

    function present(lot, animate) {
        clearTimeout(hall.pendingClose); hall.pendingClose = null;
        clearTimeout(hall.hideTimer);
        plate(null);
        mystery(lot.hidden);
        if (hall.car) { if (hall.car.cover) hall.car.cover(false); dress(lot); }
        if (animate) {
            hall.mode = "hidden";
            openCurtain(true);
            S.fanfare();
            setTimeout(() => {
                if (!hall || hall.presented !== lot.i) return;
                if (hall.flat) {
                    $("auc-2d").innerHTML = `<div class="auc-flat-car drive">${photo(lot.hidden ? { ...lot, color_hex: "#111216" } : lot)}</div>`;
                    setTimeout(() => hall && hall.presented === lot.i && arrived(), DRIVE * 1000);
                } else { hall.mode = "in"; hall.t0 = performance.now(); }
                S.engine();
            }, 650);
        } else {
            openCurtain(false);
            if (hall.flat) $("auc-2d").innerHTML = `<div class="auc-flat-car">${photo(lot.hidden ? { ...lot, color_hex: "#111216" } : lot)}</div>`;
            hall.mode = "show"; hall.t0 = performance.now(); hall.yawAt = BASE_YAW;
            plate(lot);
        }
    }

    function openCurtain(animate) {
        const c = $("auc-curtain"), st = $("auc-stage");
        if (!c) return;
        c.classList.toggle("instant", !animate);
        c.classList.add("open");
        st?.classList.add("lit");
        hall.curtain = "open";
        if (!animate) requestAnimationFrame(() => c.classList.remove("instant"));
    }
    function closeCurtain() {
        clearTimeout(hall.pendingClose); hall.pendingClose = null;
        const c = $("auc-curtain");
        if (!c || hall.curtain === "closed") return;
        c.classList.remove("instant", "open");
        $("auc-stage")?.classList.remove("lit");
        hall.curtain = "closed";
        S.swoosh();
        plate(null);
        // когда кулисы сомкнулись — за ними уводят машину
        hall.hideTimer = setTimeout(() => {
            if (!hall || hall.curtain !== "closed") return;
            hall.mode = "hidden";
            hall.presented = -1;
            if (hall.flat) $("auc-2d").innerHTML = "";
        }, 1400);
    }

    // «Тёмная лошадка»: машина-силуэт и большой «?» над подиумом, пока не ударит молоток
    function mystery(on) {
        const st = $("auc-stage"), m = $("auc-myst");
        st?.classList.toggle("mystery", !!on);
        m?.classList.remove("out");
    }
    async function reveal(l) {
        if (hall.unveil) await Promise.race([hall.unveil, nap(2500)]);     // модель настоящей машины ещё едет — подождём
        if (!hall || hall.presented !== l.i) return;
        const m = $("auc-myst");
        if (m) { m.classList.add("out"); setTimeout(() => $("auc-stage")?.classList.remove("mystery"), 650); }
        // сдёргиваем покрывало — под ним уже стоит сама машина
        if (hall.car) {
            hall.car.setColor(l.color_hex); if (hall.car.setPlate) hall.car.setPlate(l.plate);
            if (hall.car.covered) { hall.car.uncover(); S.swoosh(); } else lotModel(l);
        }
        if (hall.flat) $("auc-2d").innerHTML = `<div class="auc-flat-car">${photo(l)}</div>`;
        flashPodium();
        S.fanfare();
        plate(l);
        say(`Снимаем покрывало… это ${l.name}, ${l.year} год!`, 3200);
    }

    // анонс на занавесе, пока он закрыт
    function tease(lot) {
        const el = $("auc-tease"); if (!el) return;
        const key = lot ? `l${lot.i}:${H.status}` : "done";
        if (el.dataset.key === key) return;
        el.dataset.key = key;
        el.innerHTML = !lot
            ? `<small>Аукцион</small><b>Торги окончены</b><span>Спасибо всем участникам!</span>`
            : `<small>${H.status === "waiting" ? "Первым выйдет" : "Следующий лот"} · ${lot.i + 1} из ${H.lots.length}</small><b>${esc(lotName(lot))}</b>
               <span>${lot.hidden ? (lot.legend ? "под покрывалом — легенда музея" : "что за машина — после удара молотка") : `${lot.year} · ${esc(lot.segment)}`} · старт ${rub(lot.start)}</span>`;
        el.classList.remove("on"); void el.offsetWidth; el.classList.add("on");
    }

    function plate(lot) {
        const p = $("auc-plate"); if (!p) return;
        if (!lot) { p.classList.remove("on"); return; }
        p.innerHTML = lot.hidden
            ? `<span class="ap-seg ${SEG_CLS[lot.i]}">Лот ${lot.i + 1} · под покрывалом</span>
               <b>❓ Тёмная лошадка</b><small>${lot.legend ? "🏛️ это точно легенда музея" : "что за машина — узнаешь после удара молотка"}</small>
               <small class="pl-est">Оценка — секрет</small>`
            : `<span class="ap-seg ${SEG_CLS[lot.i]}">Лот ${lot.i + 1} · ${esc(lot.segment)}</span>
               <b>${esc(lot.name)}</b><small>${lot.year} · ${kms(lot.mileage)} · ${esc(lot.condition)}</small>
               <small class="pl-est">Оценка ${short(lot.est[0])} – ${short(lot.est[1])}</small>`;
        p.classList.remove("on"); void p.offsetWidth; p.classList.add("on");
    }

    function sold(l) {
        const st = $("auc-stamp"), g = $("auc-gavel");
        const mine = l.winner && l.winner.me;
        if (mine) l = { ...l, name: lotName(l) };
        S.knock();
        setTimeout(() => S.crowd(), 250);
        if (g) { g.classList.remove("hit"); void g.offsetWidth; g.classList.add("hit"); }
        if (st) {
            st.className = `auc-stamp ${l.status === "sold" ? (mine ? "mine" : "") : "un"}`;
            st.innerHTML = l.status === "sold"
                ? `<b>${mine ? "ТВОЙ ЛОТ!" : "ПРОДАНО"}</b><span>${rub(l.price)} · №${l.winner?.paddle ?? ""} ${mine ? "" : esc(l.winner?.name || "")}</span>`
                : l.failed ? `<b>СДЕЛКА СОРВАЛАСЬ</b><span>не хватило денег</span>` : `<b>СНЯТ С ТОРГОВ</b><span>ставок не было</span>`;
            void st.offsetWidth; st.classList.add("on");
            setTimeout(() => st.classList.remove("on"), 3600);
        }
        $("auc-stage")?.classList.add("shake"); setTimeout(() => $("auc-stage")?.classList.remove("shake"), 500);
        if (mine) {
            haptic("success"); setTimeout(() => S.win(), 350); confetti();
            say(`Продано! Табличка №${l.winner.paddle} — поздравляем!`, true);
            if (window.loadState) loadState().catch(() => {});
        } else if (l.status === "sold") {
            hapt("heavy");
            say(`Продано! Табличка №${l.winner?.paddle} за ${rub(l.price)}!`, true);
        } else say(l.failed ? "Покупатель не смог оплатить…" : l.hidden ? "Ставок нет — лошадку увозят под покрывалом. Что там было, уже не узнать." : "Ставок нет — лот снимается с торгов.", true);
        clearTimeout(hall.pendingClose);
        if (l.was_hidden) {
            hall.unveil = hall.car && hall.car.setModelFor ? hall.car.setModelFor(l) : null;     // пока стучит молоток, грузим машину
            setTimeout(() => { if (hall && hall.presented === l.i) reveal(l); }, 1100);
        }
        hall.pendingClose = setTimeout(() => { if (hall) closeCurtain(); }, l.was_hidden ? 6200 : 2300);
    }

    function confetti() {
        const box = $("auc-confetti"); if (!box) return;
        const C = ["#ffcc4d", "#ff7a18", "#3ccf7a", "#5b8def", "#e04b6b", "#fff"];
        box.innerHTML = [...Array(60)].map(() => `<i style="left:${Math.random() * 100}%;background:${C[Math.floor(Math.random() * C.length)]};animation-delay:${(Math.random() * 0.5).toFixed(2)}s;animation-duration:${(1.8 + Math.random() * 1.4).toFixed(2)}s;--r:${Math.floor(Math.random() * 720 - 360)}deg;--x:${Math.floor(Math.random() * 120 - 60)}px"></i>`).join("");
        setTimeout(() => { if (box) box.innerHTML = ""; }, 3600);
    }

    // ---------- аукционист ----------
    function say(text, hold) {
        const el = $("auc-say"); if (!el || !text) return;
        if (hall.say === text) return;
        // «Продано!» и другие важные фразы не перебиваем следующей репликой сразу же
        if (!hold && performance.now() - hall.sayAt < (hall.sayHold || 0)) return;
        hall.say = text; hall.sayAt = performance.now(); hall.sayHold = hold ? (typeof hold === "number" ? hold : 2200) : 0;
        el.innerHTML = `<i>🎙️</i><span>${esc(text)}</span>`;
        el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop");
    }

    // ---------- табло, участники, кнопки ----------
    function renderLots() {
        const box = $("auc-lots"); if (!box) return;
        box.innerHTML = H.lots.map((l, i) => {
            const now = H.live && H.live.i === i && (H.live.status === "live" || H.live.status === "intro");
            const cls = now ? "now" : l.status === "sold" ? (l.winner?.me ? "mine" : "sold") : l.status === "unsold" ? "un" : "";
            return `<div class="al ${cls} ${l.hidden ? "hid" : ""}"><small>Лот ${i + 1}</small><b>${l.status === "sold" ? short(l.price) : l.status === "unsold" ? "снят" : l.hidden ? "❓" : short(l.start)}</b>${l.winner?.me ? "<em>твой</em>" : ""}</div>`;
        }).join("");
    }

    function renderBoard() {
        const board = $("auc-board"), ppl = $("auc-people"), ctrl = $("auc-ctrl");
        if (!board) return;
        const sub = $("auc-sub");
        if (sub) sub.textContent = subText();
        if (H.status === "waiting") {
            const mins = Math.max(0, Math.ceil(-tNow()));
            const start = H.online ? H.label : "12:00";
            board.innerHTML = `<div class="ab-wait"><small>До начала торгов</small><b id="ab-cd">${H.online ? fmtSec(-tNow()) : fmtMin(mins)}</b><span>Начало в ${start}${H.online ? ` по Москве · в зале ${folks(H.people)}` : " · в зале собираются участники"}</span></div>`;
            ppl.innerHTML = `<div class="ab-cat">${H.lots.map((l, i) => `<div><span class="ap-seg ${SEG_CLS[i]}">${i + 1}</span><b>${esc(lotName(l))}</b><em>от ${short(l.start)}</em></div>`).join("")}</div>`;
            if (needTicket()) return ticketButton();
            ctrl._html = null;
            ctrl.innerHTML = `<button class="auc-bid" disabled><span>Ставки откроются в ${start}</span></button>`;
            say(H.online ? "Добрый вечер! Сегодня торгуются только живые игроки. Скоро начинаем." : "Добрый день, дамы и господа! Скоро начинаем.");
            return;
        }
        if (H.status === "done" || !H.live) {
            const mine = H.lots.filter(l => l.winner?.me);
            board.innerHTML = `<div class="ab-done"><b>Торги окончены</b><span>${mine.length ? `Твои покупки: ${mine.map(l => esc(l.name)).join(", ")}` : H.online ? `Следующие — в ${esc(H.next.label)} по Москве: ${H.next.icon} ${esc(H.next.title)}` : "Сегодня без покупок — приходи на следующие торги"}</span></div>`;
            ppl.innerHTML = `<div class="ab-res">${H.lots.map((l, i) => `<div class="${l.winner?.me ? "me" : ""}"><span>${i + 1}. ${esc(l.name)}</span><b>${l.status === "sold" ? `${rub(l.price)} · №${l.winner?.paddle}` : "не продан"}</b></div>`).join("")}</div>`;
            ctrl._html = null;
            ctrl.innerHTML = mine.length
                ? `<button class="auc-bid" onclick="Auction.leave(); showScreen('garage')"><span>🚗 К моим машинам</span><b>${H.online ? "" : "они на стоянке аукциона"}</b></button>`
                : `<button class="auc-bid gray" onclick="Auction.leave()"><span>Выйти из зала</span></button>`;
            say("Торги окончены. Спасибо всем участникам!");
            return;
        }
        const live = H.live, lot = H.lots[live.i];
        if (live.status !== "live") {
            board.innerHTML = `<div class="ab-wait"><small>Лот ${live.i + 1} из ${H.lots.length}</small><b>${live.status === "intro" ? "На подиум!" : "Следующий лот…"}</b><span>${esc(lotName(lot))} · старт ${rub(lot.start)}</span></div>`;
            people(live);
            if (needTicket()) ticketButton();
            else {
                ctrl._html = null;
                ctrl.innerHTML = `<button class="auc-bid" disabled><span>Готовься — сейчас начнём</span><b>старт ${rub(lot.start)}</b></button>`;
            }
            if (live.status === "intro" && !hall.introSaid) {
                hall.introSaid = true;
                say(lot.hidden ? `Лот номер ${live.i + 1} — тёмная лошадка! Что под покрывалом — узнаете после удара молотка. Старт — ${rub(lot.start)}!`
                               : `Лот номер ${live.i + 1}! ${lot.name}, ${lot.year} год. Старт — ${rub(lot.start)}!`);
            }
            return;
        }
        const leader = live.leader;
        const price = live.price ?? lot.start;
        const me = leader && leader.me;
        board.innerHTML = `
            <div class="ab-top"><small>${live.price == null ? "Стартовая цена" : "Текущая ставка"}</small><small>шаг ${rub(live.step)}</small></div>
            <div class="ab-price ${me ? "me" : ""}" id="ab-price">${rub(price)}</div>
            <div class="ab-leader">${leader ? `<span class="ab-pad" style="background:${leader.color}">№${leader.paddle}</span>${me ? "<b>Твоя ставка лидирует!</b>" : `<b>${esc(leader.name)}</b>`}` : "<span class='ab-none'>Ставок пока нет — кто первый?</span>"}</div>
            <div class="ab-cd"><i id="ab-bar"></i><span class="b1">Раз</span><span class="b2">Два</span><span class="b3">Продано</span></div>`;
        people(live);
        controls(live, lot);
        // новые ставки: анимации
        if (live.n > hall.seenBids) {
            const fresh = live.bids.slice(-(live.n - hall.seenBids));
            hall.seenBids = live.n;
            fresh.forEach((b, i) => setTimeout(() => raise(b), i * 220));
            const last = live.bids[live.bids.length - 1];
            if (last) {
                const el = $("ab-price"); if (el) { el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }
                say(last.who.me ? `${rub(last.price)} — табличка №${last.who.paddle}, ваша ставка!` : pick([
                    `${rub(last.price)} — табличка №${last.who.paddle}! Кто больше?`,
                    `Есть ${rub(last.price)}! Номер ${last.who.paddle}!`,
                    `${rub(last.price)} от номера ${last.who.paddle}. Дальше?`,
                ], live.n));
            }
        } else if (live.price == null) say(`Стартуем с ${rub(lot.start)}! Кто первый?`);
    }
    const pick = (arr, n) => arr[n % arr.length];
    const fmtMin = m => m >= 60 ? `${Math.floor(m / 60)} ч ${String(m % 60).padStart(2, "0")} мин` : `${m} мин`;
    function clockText() {
        if (H && H.online) return mskClock();
        try { return fmtGame(gameNowDate(), { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; }
    }
    const folks = n => `${n} ${n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? "человека" : "человек"}`;
    const subText = () => H && H.online ? `в зале ${folks(H.people)} · ${clockText()} МСК` : `${cityName(H.city)} · ${clockText()}`;

    function people(live) {
        const ppl = $("auc-people"); if (!ppl) return;
        const list = H.online ? [...live.bidders.filter(b => !b.me), ...(H.paddle ? [{ id: H.pid, me: true, name: "Ты", paddle: H.paddle, color: "#ff9f32" }] : [])]
            : [...live.bidders, { id: "me", me: true, name: "Ты", paddle: H.paddle, color: "#ff9f32" }];
        const key = `${live.i}:${H.online ? list.map(b => b.id).join() : ""}`;          // в онлайн-зал заходят и посреди торгов
        if (ppl.dataset.lot !== key) {
            ppl.dataset.lot = key;
            ppl.innerHTML = list.map((b, i) => `<div class="ap-p ${b.me ? "me" : ""} ${b.online ? "on" : ""}" data-id="${b.id}" style="animation-delay:${i * 0.06}s">
                <span class="ap-av" style="background:${b.color}">${esc((b.name || "?").replace(/[«»"]/g, "").trim()[0] || "?")}</span>
                <span class="ap-paddle"><b>${b.paddle}</b></span><small>${esc(b.me ? "Ты" : b.name)}</small></div>`).join("") || `<p class="ab-empty">Пока ни одной таблички: возьми билет, и лоты твои</p>`;
        }
        ppl.querySelectorAll(".ap-p").forEach(el => el.classList.toggle("lead", !!(live.leader && el.dataset.id === String(live.leader.id))));
    }
    function raise(b) {
        const el = document.querySelector(`#auc-people .ap-p[data-id="${b.who.id}"]`);
        if (el) {
            el.classList.remove("up"); void el.offsetWidth; el.classList.add("up");
            el.insertAdjacentHTML("beforeend", `<em class="ap-plus">${short(b.price)}</em>`);
            setTimeout(() => el.querySelector(".ap-plus")?.remove(), 1300);
        }
        if (b.who.me) S.bid(); else { S.bid(); hapt("light"); }
    }

    // онлайн-торги можно смотреть и без билета, а ставить — только с ним
    const needTicket = () => H && H.online && !H.paddle;
    function ticketButton() {
        const ctrl = $("auc-ctrl"); if (!ctrl) return;
        const low = H.cap != null && H.cap <= Math.min(...H.lots.map(l => l.start));
        const html = low
            ? `<button class="auc-bid gray wide" disabled><span>👀 Ты в зале как зритель</span></button><div class="auc-bal">Машины здесь от миллиона: ставить можно с 5 уровня</div>`
            : `<button class="auc-bid wide" onclick="Auction.ticket()"><span>🎟️ Взять билет и ставить</span><b>${H.ticket ? rub(H.ticket) : "бесплатно"}</b></button>
               <div class="auc-bal">${H.ticket ? "Залог: не выиграешь — вернём" : "Первый билет бесплатно"}. Смотреть можно и без него</div>`;
        if (ctrl._html !== html) { ctrl.innerHTML = html; ctrl._html = html; }
    }

    function controls(live, lot) {
        const ctrl = $("auc-ctrl"); if (!ctrl) return;
        if (needTicket()) return ticketButton();
        const me = live.leader && live.leader.me;
        const p1 = live.next_price, p3 = live.next3 ?? (live.price == null ? lot.start + live.step * 2 : live.price + live.step * 3);
        const bal = Number(H.balance || 0), cap = H.cap;
        const why = p => me ? "Твоя ставка лидирует" : p > bal ? "Не хватает денег" : cap != null && p >= cap ? "🔒 Выше твоего уровня" : "";
        const w1 = why(p1), w3 = why(p3);
        const html = `
            <button class="auc-bid ${w1 ? "off" : ""}" ${w1 ? "disabled" : ""} onclick="Auction.bid(1)"><span>${w1 || "🙋 Поднять табличку"}</span><b>${rub(p1)}</b></button>
            <button class="auc-bid3 ${w3 ? "off" : ""}" ${w3 ? "disabled" : ""} onclick="Auction.bid(3)"><span>+3 шага</span><b>${short(p3)}</b></button>
            <div class="auc-bal">Баланс ${rub(bal)} · ${lot.hidden ? "оценка — секрет" : `оценка ${short(lot.est[0])}–${short(lot.est[1])}`}</div>`;
        if (ctrl._html !== html) { ctrl.innerHTML = html; ctrl._html = html; }
    }

    async function bid(jump) {
        if (!hall || hall.bidding) return;
        hall.bidding = true;
        S.unlock(); hapt("medium");
        try {
            const d = SRC ? await mpFetch("/api/mp/bid", { method: "POST", body: JSON.stringify({ hour: SRC.hour, jump }) })
                          : await api("/api/auction/bid", { method: "POST", body: JSON.stringify({ jump }) });
            if (!SRC || (H && d.v >= (H.v || 0))) apply(d);
        }
        catch (e) { toast(e.message, "error"); }
        hall.bidding = false;
    }

    // тикер: отсчёт «раз… два… продано», часы
    function tick() {
        if (!hall || !H) return;
        if (H.status === "waiting") {
            const cd = $("ab-cd"); if (cd) cd.textContent = H.online ? fmtSec(-tNow()) : fmtMin(Math.max(0, Math.ceil(-tNow())));
            if (tNow() >= 0) poll();                       // онлайн-зал пришлёт первый лот сам
            return;
        }
        const live = H.live;
        if (!live || live.status !== "live") return;
        const left = Math.max(0, live.deadline - tNow());
        const full = live.price == null ? (H.counts?.open || 12) : (H.counts?.count || 9);
        const bar = $("ab-bar");
        if (bar) bar.style.width = `${Math.max(0, Math.min(100, left / full * 100))}%`;
        const cd = document.querySelector(".ab-cd");
        if (cd && live.price != null) {
            cd.classList.toggle("s1", left <= 5.2); cd.classList.toggle("s2", left <= 2.8); cd.classList.toggle("s3", left <= 0.4);
            const beat = left <= 0.4 ? 3 : left <= 2.8 ? 2 : left <= 5.2 ? 1 : 0;
            if (beat > hall.countBeat || live.n !== hall.beatN) {
                if (live.n !== hall.beatN) { hall.beatN = live.n; hall.countBeat = 0; }
                if (beat > hall.countBeat) {
                    hall.countBeat = beat;
                    const p = rub(live.price);
                    if (beat === 1) { say(`${p} — раз…`); S.tick(); }
                    if (beat === 2) { say(`${p} — два…`); S.tick(); hapt("light"); }
                }
            }
        }
        const sub = $("auc-sub"); if (sub) sub.textContent = subText();
    }

    function leave(silent) {
        clearTimeout(poller); poller = null;
        if (hall) {
            clearInterval(hall.ticker);
            const el = hall.el, car = hall.car;
            hall = null;
            el.classList.remove("on");
            setTimeout(() => { el.remove(); try { car && car.dispose(); } catch (e) {} }, 380);
        }
        document.body.classList.remove("locked");
        if (!silent && typeof currentScreen !== "undefined" && currentScreen === "map" && window.World) World.render();
        if (SRC && window.Torgi) Torgi.refresh();
        SRC = null;
    }

    return {
        open, render, register, go, enter, enterOnline, ticket, deny, closeDeny, leave, bid, sound: k => S[k] && S[k](),
        pickCity: name => { selCity = name; selDay = null; const C = A.cities.find(c => c.name === name); selDay = (C.days.find(d => d.registered) || C.days.find(d => d.reg_open) || C.days[0]).day; render(); },
        pickDay: day => { selDay = day; render(); },
    };
})();
