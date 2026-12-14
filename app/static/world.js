// Мир: выбор города, карта России, карта своего города, билеты, поездки, гаражи и мастерские.
(() => {
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const rub = v => `${Number(v || 0).toLocaleString("ru-RU")} ₽`;
    const KM = v => `${Number(v || 0).toLocaleString("ru-RU")} км`;

    let W = null;              // последний ответ /api/world
    let tab = "city";          // city | russia
    let pickCity = null;       // выбор стартового города
    let ticketsTo = null;
    let lastErr = { msg: "", at: 0 };
    let tick = null;

    // ---------- карта России ----------
    const OUTLINE = [[28.0,60.5],[29.6,61.2],[31.2,62.4],[30.0,63.8],[30.6,65.5],[29.8,66.5],[66,66.5],[66,55.2],[63,54.5],[61.5,54.0],[61.0,53.3],[61.6,52.5],[60.0,51.9],[59.0,51.3],[57.2,51.1],[55.7,50.6],[54.6,51.0],[53.4,51.5],[52.3,51.7],[50.8,51.6],[49.4,51.0],[48.6,50.5],[48.8,49.9],[47.4,50.4],[46.6,49.2],[46.9,48.2],[47.6,47.4],[48.5,46.6],[49.2,46.3],[48.3,45.6],[47.5,45.2],[47.2,44.3],[47.6,43.3],[48.0,42.6],[48.6,41.9],[47.6,41.2],[46.6,41.9],[45.6,42.6],[44.4,42.7],[43.6,42.8],[42.4,43.2],[40.9,43.4],[40.0,43.4],[39.4,43.9],[38.6,44.4],[37.6,44.7],[37.0,45.1],[36.6,45.3],[37.6,46.0],[38.3,46.6],[38.9,47.1],[39.4,47.3],[39.8,47.8],[40.1,48.6],[39.7,49.6],[38.3,50.1],[36.7,50.3],[35.4,50.6],[35.2,51.3],[34.2,51.3],[34.4,51.9],[33.4,52.4],[32.2,52.1],[31.8,52.3],[31.6,53.1],[32.6,53.6],[31.1,54.6],[31.0,55.6],[30.2,55.9],[28.9,56.0],[28.0,56.6],[27.6,57.3],[27.4,57.9],[27.8,58.5],[28.1,59.3],[27.9,59.5]];
    const RIVERS = [[[34.5,56.9],[36.0,56.8],[38.5,57.4],[40.0,57.6],[42.5,56.6],[44.0,56.3],[46.5,56.1],[48.5,55.8],[49.4,55.2],[48.6,53.6],[49.6,53.2],[48.0,51.6],[46.0,50.0],[44.6,48.7],[46.4,48.0],[47.8,46.5]],
                    [[38.5,54.0],[39.2,52.2],[39.8,51.0],[41.0,49.6],[41.2,48.4],[39.5,47.3]]];
    const proj = (lon, lat) => [(lon - 26) * Math.cos(53 * Math.PI / 180) * 14, (66.5 - lat) * 14];
    const path = pts => "M" + pts.map(p => proj(p[0], p[1]).map(v => v.toFixed(1)).join(",")).join("L");
    const LABEL = {
        "Москва": [7, -5, "start"], "Санкт-Петербург": [7, -3, "start"], "Нижний Новгород": [6, -6, "start"],
        "Казань": [6, 9, "start"], "Екатеринбург": [-7, -6, "end"], "Воронеж": [7, 3, "start"],
        "Ростов-на-Дону": [7, -3, "start"], "Краснодар": [-7, -3, "end"], "Ставрополь": [7, 5, "start"], "Сочи": [-7, 7, "end"],
    };

    function russiaSVG(opts = {}) {
        const cities = (W?.cities || opts.cities || []);
        const here = W?.city, home = W?.home_city;
        const sel = opts.selected;
        const tr = W?.travel?.kind === "city" ? W.travel : null;
        let line = "";
        if (tr) {
            const a = cities.find(c => c.name === tr.from), b = cities.find(c => c.name === tr.to);
            if (a && b) line = `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="wm-route"/>`;
        }
        return `<svg class="wm-ru" viewBox="0 0 346 364">
            <defs><radialGradient id="wmg" cx="50%" cy="40%" r="70%"><stop offset="0" stop-color="#232a36"/><stop offset="1" stop-color="#181c25"/></radialGradient></defs>
            <rect width="346" height="364" rx="18" class="wm-sea"/>
            <path d="${path(OUTLINE)}Z" fill="url(#wmg)" class="wm-land"/>
            ${RIVERS.map(r => `<path d="${path(r)}" class="wm-river"/>`).join("")}
            <text x="${proj(34.5, 42.6)[0]}" y="${proj(34.5, 42.6)[1]}" class="wm-sea-t">Чёрное море</text>
            <text x="${proj(50.3, 43.4)[0]}" y="${proj(50.3, 43.4)[1]}" class="wm-sea-t">Каспий</text>
            ${line}
            ${cities.map(c => {
                const [dx, dy, an] = LABEL[c.name] || [6, -4, "start"];
                const cls = ["wm-city", c.name === here ? "here" : "", c.name === home ? "home" : "", c.name === sel ? "sel" : "", c.garage ? "own" : ""].join(" ");
                return `<g class="${cls}" onclick="World.${opts.pick ? "pick" : "city"}('${c.name}')">
                    <circle cx="${c.x}" cy="${c.y}" r="14" class="wm-hit"/>
                    <circle cx="${c.x}" cy="${c.y}" r="${c.name === sel || c.name === here ? 6 : 4.2}" class="wm-dot"/>
                    ${c.name === home ? `<text x="${c.x}" y="${c.y - 8}" class="wm-ico">🏠</text>` : ""}
                    <text x="${c.x + dx}" y="${c.y + dy}" text-anchor="${an}" class="wm-lbl">${esc(c.name)}</text>
                </g>`;
            }).join("")}
            ${here && !tr ? (() => { const c = cities.find(x => x.name === here); return c ? `<circle cx="${c.x}" cy="${c.y}" r="10" class="wm-pulse"/>` : ""; })() : ""}
        </svg>`;
    }

    // ---------- загрузка ----------
    async function load() {
        W = await api("/api/world");
        if (window.syncClock) syncClock(W);
        renderPill();
        return W;
    }
    const cityOf = name => (W?.cities || []).find(c => c.name === name);
    const pct = k => { const v = Math.round((k - 1) * 100); return v === 0 ? "как в Москве" : `${v > 0 ? "+" : "−"}${Math.abs(v)}% к Москве`; };

    function dist(a, b) {
        const A = cityOf(a), B = cityOf(b);
        if (!A || !B || a === b) return 0;
        const r = Math.PI / 180, p1 = A.lat * r, p2 = B.lat * r, dp = p2 - p1, dl = (B.lon - A.lon) * r;
        const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
        return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 1.2 / 10) * 10;
    }
    function carTrip(car, km) {
        const hp = Math.max(50, Number(car.hp || 110)), fuel = car.fuel || "Бензин";
        const cons = car.consumption || (fuel !== "Электро" ? 4.5 + hp * 0.035 : 16 + hp * 0.02);
        const speed = Math.max(68, Math.min(118, 58 + hp * 0.13));
        const hours = km / speed * 1.12 + Math.floor(km / 450) * 0.5;
        const price = Math.max(10, Math.round(km / 100 * cons * ({ "Бензин": 62, "Дизель": 68, "Электро": 9 }[fuel] || 62) / 10) * 10);
        return { hours, price, speed: Math.round(speed), liters: Math.round(km / 100 * cons) };
    }
    const towQuote = km => ({ price: Math.round((3000 + km * 35) / 100) * 100, hours: km / 55 + 6 });
    const popTxt = p => p >= 1 ? `${String(Math.round(p * 10) / 10).replace(".", ",")} млн` : `${Math.round(p * 1000)} тыс.`;
    const hrs = h => { const m = Math.round(h * 60); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? " " + (m % 60) + " мин" : ""}`; };

    // ---------- выбор стартового города ----------
    function needCity(state) {
        if (!state?.world?.need_city) return false;
        openPicker();
        return true;
    }
    async function openPicker() {
        if (!W) await load().catch(() => {});
        $("world-pick").classList.remove("hidden");
        renderPicker();
    }
    function renderPicker() {
        const list = (W?.cities || []).slice().sort((a, b) => a.k - b.k);
        const c = cityOf(pickCity);
        $("world-pick").innerHTML = `
            <div class="wp-wrap">
                <div class="wp-head"><b>Где начнёшь своё дело?</b><span>Здесь будут дом и гараж на одно место. Машины продают по всей стране — ездить можно на поезде, электричке или своей машине.</span></div>
                <div class="wp-map">${russiaSVG({ pick: true, selected: pickCity })}</div>
                ${c ? `<div class="wp-card">
                    <div class="wp-ct"><b>${esc(c.name)}</b><em class="${c.k < 1 ? "g" : c.k > 1 ? "r" : ""}">Машины: ${pct(c.k)}</em></div>
                    <p>${esc(c.perk)}</p>
                    <div class="wp-facts"><span>👥 ${popTxt(c.pop)}</span><span>🚘 ${c.market} объявл.</span><span>🔧 Мастерская ${rub(50000)}</span><span>🅿️ Расширение от ${rub(Math.round(40 * c.prop) * 1000)}</span></div>
                    <button class="primary-button full" onclick="World.choose()">Начать в городе ${esc(c.name)}</button>
                </div>` : `<div class="wp-hint">Нажми на город на карте или выбери из списка</div>`}
                <div class="wp-list">${list.map(x => `<button class="wp-row ${x.name === pickCity ? "on" : ""}" onclick="World.pick('${x.name}')">
                    <b>${esc(x.name)}</b><small>${esc(x.perk)}</small><em class="${x.k < 1 ? "g" : x.k > 1 ? "r" : ""}">${pct(x.k)}</em></button>`).join("")}</div>
            </div>`;
    }
    async function choose() {
        if (!pickCity) return;
        try {
            await api("/api/world/home", { method: "POST", body: JSON.stringify({ city: pickCity }) });
            $("world-pick").classList.add("hidden");
            haptic("success");
            toast(`🏠 Добро пожаловать в ${pickCity}!`, "success");
            await load();
            if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }

    // ---------- экран карты ----------
    async function open(which) {
        if (which) tab = which;
        try { await load(); } catch (e) { toast(e.message, "error"); return; }
        if (W.need_city) return openPicker();
        render();
    }
    function render() {
        const box = $("world-body");
        if (!box || !W) return;
        const here = cityOf(W.city);
        $("world-sub").textContent = W.travel?.kind === "city" && W.travel.status === "road" ? `В пути: ${W.travel.from} → ${W.travel.to}` :
            `${W.city}${W.city === W.home_city ? " · родной город" : " · в гостях"}`;
        document.querySelectorAll(".wm-tab").forEach(b => b.classList.toggle("on", b.dataset.t === tab));
        box.innerHTML = (travelCard() || "") + (tab === "city" ? cityView(here) : russiaView());
    }

    function travelCard() {
        const t = W?.travel;
        if (!t) return "";
        const road = t.status === "road";
        const icon = { train: "🚆", elektrichka: "🚈", plane: "✈️", car: "🚗", bus: "🚌", taxi: "🚕", walk: "🚶" }[t.mode] || "🧭";
        return `<div class="wm-trip ${road ? "road" : ""}">
            <div class="wm-trip-i">${icon}</div>
            <div class="wm-trip-t"><b>${t.kind === "move" ? `${esc(t.title)} → ${esc(placeTitle(t.to_place))}` : `${esc(t.title)}: ${esc(t.from)} → ${esc(t.to)}`}</b>
            <span>${road ? `В пути · прибытие ${esc(t.arrive_label)}` : `Отправление ${esc(t.depart_label)} · прибытие ${esc(t.arrive_label)}`}</span>
            <span class="wm-trip-left" data-arrive="${esc(t.arrive_at)}"></span></div>
            <div class="wm-trip-b">
                <button class="primary-button small-button" onclick="World.skip()">⏩ ${road ? "Приехать" : "Ехать"}</button>
                ${!road && t.kind === "city" ? `<button class="secondary-button small-button" onclick="World.cancel()">Сдать</button>` : ""}
            </div></div>`;
    }

    const placeTitle = id => (W?.places || []).find(p => p.id === id)?.title || { home: "Дом", garage: "Гараж", workshop: "Мастерская", center: "Центр", station: "Вокзал" }[id] || id;

    function placeState(p) {
        const c = cityOf(W.city);
        if (p.id === "home") return { line: "Здесь ты живёшь", tag: "" };
        if (p.id === "garage") return c.garage ? { line: `Мест: ${c.garage}${c.garage_next ? ` · расширить до ${c.garage_next.slots} — ${rub(c.garage_next.price)}` : " · максимум"}`, tag: "✓" }
                                              : { line: `Купить гараж — ${rub(c.garage_price)}`, tag: "" };
        if (p.id === "workshop") return c.workshop ? { line: "Твоя мастерская: ремонт и покраска", tag: "✓" }
                                                  : { line: `Открыть мастерскую — ${rub(c.workshop_price)}`, tag: "" };
        if (p.id === "station") return { line: "Поезда и электрички в другие города", tag: "" };
        return { line: "Магазины, автобусы, такси", tag: "" };
    }

    function cityView(c) {
        const pin = W.place;
        const moving = W.travel?.kind === "move" ? W.travel.to_place : null;
        return `<div class="wm-town">
            <svg class="wm-city-bg" viewBox="0 0 100 100" preserveAspectRatio="none">
                <rect width="100" height="100" fill="#15181f"/>
                ${[14, 38, 62, 86].map(x => `<rect x="${x}" y="0" width="2.2" height="100" fill="#232834"/>`).join("")}
                ${[18, 42, 68, 90].map(y => `<rect x="0" y="${y}" width="100" height="2.2" fill="#232834"/>`).join("")}
                <rect x="48" y="0" width="3" height="100" fill="#2b313e"/><rect x="0" y="52" width="100" height="3" fill="#2b313e"/>
                <path d="M0,70 C20,64 35,78 55,72 S85,62 100,68 L100,76 C85,70 70,84 55,80 S20,72 0,78Z" fill="#163049" opacity=".9"/>
                <circle cx="62" cy="34" r="7" fill="#1b3326"/><circle cx="20" cy="86" r="6" fill="#1b3326"/><circle cx="88" cy="46" r="5" fill="#1b3326"/>
                ${[[4,4,10,10],[18,22,16,14],[66,4,16,10],[70,46,12,12],[6,46,12,16],[56,84,24,12]].map(r => `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" rx="2" fill="#1c2029"/>`).join("")}
            </svg>
            ${W.places.map(p => {
                const st = placeState(p);
                return `<button class="wm-pin pin-${p.id} ${p.id === pin ? "here" : ""} ${p.id === moving ? "target" : ""}" style="left:${p.x}%;top:${p.y}%" onclick="World.place('${p.id}')">
                    ${p.id === pin ? `<span class="wm-me">🧍</span>` : ""}
                    <i>${p.icon}</i><b>${esc(p.title)}</b>${st.tag ? `<em>${st.tag}</em>` : ""}</button>`;
            }).join("")}
        </div>
        <div class="wm-grid">${W.places.map(p => {
            const st = placeState(p);
            return `<button class="wm-card ${p.id === pin ? "here" : ""}" onclick="World.place('${p.id}')"><i>${p.icon}</i><b>${esc(p.title)}</b><small>${p.id === pin ? "📍 Ты здесь · " : ""}${esc(st.line)}</small></button>`;
        }).join("")}</div>
        <div class="wm-cityinfo"><b>${esc(c.name)}</b> · машины ${pct(c.k)} · ${c.market} объявл.<br><small>${esc(c.perk)}</small></div>`;
    }

    function russiaView() {
        const others = W.cities.filter(c => c.name !== W.city).sort((a, b) => a.dist - b.dist);
        return `<div class="wm-rubox">${russiaSVG()}</div>
            <div class="wm-legend"><span><i class="d here"></i>ты здесь</span><span>🏠 родной</span><span><i class="d own"></i>есть гараж</span></div>
            <div class="wm-list">${others.map(c => `<button class="wm-row" onclick="World.city('${c.name}')">
                <b>${esc(c.name)}</b><span>${KM(c.dist)} · машины ${pct(c.k)}</span><em>${c.garage ? "🅿️" : ""}${c.workshop ? "🔧" : ""} ›</em></button>`).join("")}</div>`;
    }

    // ---------- шторки ----------
    function sheet(title, html) {
        $("sheet-title").textContent = title;
        $("sheet-body").innerHTML = html;
        $("sheet").classList.remove("hidden");
    }

    function place(id) {
        const p = W.places.find(x => x.id === id);
        const c = cityOf(W.city);
        const opts = W.moves?.[id] || [];
        const here = W.place === id;
        let acts = "";
        if (id === "garage") {
            if (!c.garage) acts += `<button class="primary-button full" onclick="World.buy('garage')">Купить гараж — ${rub(c.garage_price)}</button>`;
            else if (c.garage_next) acts += `<button class="primary-button full" onclick="World.buy('expand')">Расширить до ${c.garage_next.slots} мест — ${rub(c.garage_next.price)}</button>`;
            acts += `<button class="secondary-button full" onclick="closeSheet(); showScreen('garage')">Открыть гараж</button>`;
        }
        if (id === "workshop") {
            if (!c.workshop) acts += `<button class="primary-button full" onclick="World.buy('workshop')">Открыть мастерскую — ${rub(c.workshop_price)}</button>
                <p class="wm-note">Мастерская — это ремонт и покраска своими руками. Оборудование, которое купишь, останется в этой мастерской.</p>`;
            else if (here) acts += `<button class="primary-button full" onclick="closeSheet(); showScreen('workshop')">Войти в мастерскую</button>`;
        }
        if (id === "station") acts += `<button class="${here ? "primary" : "secondary"}-button full" onclick="closeSheet(); World.tickets()">🎟️ Билеты в другие города</button>`;
        sheet(`${p.icon} ${p.title}`, `
            <p class="wm-note">${esc(placeState(p).line)}</p>
            ${here ? `<div class="wm-here">📍 Ты здесь</div>` : opts.length ? `<div class="wm-sub">Как доехать</div>
                <div class="wm-opts">${opts.map(o => `<button class="wm-opt" onclick="World.move('${id}','${o.mode}')">
                    <i>${o.icon}</i><b>${esc(o.title)}</b><span>${o.minutes} мин</span><em>${o.price ? rub(o.price) : "бесплатно"}</em></button>`).join("")}</div>` : ""}
            ${acts}`);
    }

    function city(name) {
        const c = cityOf(name);
        if (!c) return;
        if (name === W.city) { tab = "city"; closeSheet(); render(); return; }
        const cars = (W.cars || []).filter(x => x.city === W.city && !x.on_tow && !x.listed);
        sheet(name, `
            <div class="wm-cfacts"><span>${KM(c.dist)}</span><span>👥 ${popTxt(c.pop)}</span><span class="${c.k < 1 ? "g" : c.k > 1 ? "r" : ""}">машины ${pct(c.k)}</span><span>${c.market} объявл.</span></div>
            <p class="wm-note">${esc(c.perk)}</p>
            ${c.garage || c.workshop ? `<div class="wm-own">${c.garage ? `🅿️ Гараж: ${c.garage} мест` : ""}${c.workshop ? " · 🔧 мастерская" : ""}</div>` : ""}
            <div class="wm-sub">Как доехать</div>
            <button class="primary-button full" onclick="closeSheet(); World.tickets('${name}')">🎟️ Билеты: поезд${c.dist <= 320 ? ", электричка" : ""}${c.dist >= 800 ? ", самолёт" : ""}</button>
            ${cars.map(car => { const t = carTrip(car, c.dist); return `<button class="wm-opt wide" onclick="World.drive('${name}', ${car.id})">
                <i>🚗</i><b>${esc(car.name)}</b><span>${hrs(t.hours)} · ${car.hp || "?"} л.с.</span><em>бензин ~${rub(t.price)}</em></button>`; }).join("")}
            <button class="secondary-button full" onclick="closeSheet(); showScreen('market'); setTimeout(() => Market.onlyCity('${name}'), 50)">🚘 Объявления: ${esc(name)}</button>`);
    }

    // ---------- действия ----------
    async function move(placeId, mode) {
        try {
            const r = await api("/api/city/move", { method: "POST", body: JSON.stringify({ place: placeId, mode }) });
            closeSheet(); haptic("success");
            toast(`${r.travel.title}: в пути ${Math.round(r.travel.real_seconds_left)} сек`, "info");
            await load(); render(); if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }
    async function buy(kind) {
        try {
            const r = await api("/api/property/buy", { method: "POST", body: JSON.stringify({ city: W.city, kind }) });
            closeSheet(); haptic("success"); toast(r.message, "success");
            await load(); render(); if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }
    async function drive(to, carId) {
        try {
            const r = await api("/api/travel", { method: "POST", body: JSON.stringify({ to, mode: "car", car_id: carId }) });
            closeSheet(); haptic("success"); toast(`🚗 Выехал в ${to}. Прибытие ${r.travel.arrive_label}`, "success");
            await load(); render(); if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }
    async function skip() {
        try {
            const r = await api("/api/travel/skip", { method: "POST" });
            if (window.syncClock) syncClock(r);
            haptic("success");
            toast(r.city !== W.city ? `🏁 Приехал: ${r.city}` : `📍 ${placeTitle(r.place)}`, "success");
            await load();
            if (currentScreen === "map") render();
            if (currentScreen === "tickets") renderTickets();
            if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }
    async function cancel() {
        try {
            const r = await api("/api/travel/cancel", { method: "POST" });
            toast(`Билет сдан, вернули ${rub(r.refund)}`, "success");
            await load();
            if (currentScreen === "map") render();
            if (currentScreen === "tickets") renderTickets();
            if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }

    // ---------- билеты ----------
    async function tickets(to) {
        ticketsTo = to || ticketsTo;
        if (window.activateScreen) activateScreen("tickets"); else showScreen("tickets");
        try { await load(); } catch (e) {}
        if (W.need_city) return openPicker();
        renderTickets();
    }
    async function renderTickets() {
        const box = $("tickets-body");
        if (!box || !W) return;
        const others = W.cities.filter(c => c.name !== W.city).sort((a, b) => a.dist - b.dist);
        if (ticketsTo === W.city) ticketsTo = null;
        let list = "";
        if (ticketsTo) {
            list = `<p class="muted">Ищем рейсы…</p>`;
        }
        box.innerHTML = `${travelCard()}
            <div class="tk-from">Откуда: <b>${esc(W.city)}</b></div>
            <div class="tk-dest">${others.map(c => `<button class="mk-chip ${c.name === ticketsTo ? "on" : ""}" onclick="World.tickets('${c.name}')">${esc(c.name)}<small>${c.dist} км</small></button>`).join("")}</div>
            <div id="tk-list">${ticketsTo ? list : `<div class="tk-empty">Выбери город, куда поедешь</div>`}</div>`;
        if (!ticketsTo) return;
        try {
            const r = await api("/api/tickets?to=" + encodeURIComponent(ticketsTo));
            const cars = (W.cars || []).filter(x => x.city === W.city && !x.on_tow && !x.listed);
            const icon = { train: "🚆", elektrichka: "🚈", plane: "✈️" };
            $("tk-list").innerHTML = `
                <div class="wm-sub">${esc(W.city)} → ${esc(ticketsTo)} · ${KM(r.km)}</div>
                ${r.items.map(i => `<div class="tk-item">
                    <div class="tk-i">${icon[i.mode] || "🎫"}</div>
                    <div class="tk-t"><b>${esc(i.title)} · ${esc(i.depart_label)}</b><span>в пути ${hrs(i.hours)} · прибытие ${esc(i.arrive_label)}</span></div>
                    <button class="primary-button small-button" ${W.travel ? "disabled" : ""} onclick="World.buyTicket('${i.mode}','${i.depart}')">${rub(i.price)}</button>
                </div>`).join("")}
                ${cars.length ? `<div class="wm-sub">Или на своей машине</div>` + cars.map(car => { const t = carTrip(car, r.km); return `<button class="wm-opt wide" onclick="World.drive('${ticketsTo}', ${car.id})" ${W.travel ? "disabled" : ""}>
                    <i>🚗</i><b>${esc(car.name)}</b><span>${hrs(t.hours)} · ~${t.liters} л</span><em>${rub(t.price)}</em></button>`; }).join("") : ""}
                <p class="wm-note">Мощная машина доедет быстрее, но и топлива сожжёт больше. Машина приедет вместе с тобой — на ней можно и обратно.</p>`;
        } catch (e) { $("tk-list").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    }
    async function buyTicket(mode, depart) {
        try {
            const r = await api("/api/travel", { method: "POST", body: JSON.stringify({ to: ticketsTo, mode, depart }) });
            haptic("success"); toast(`🎟️ Билет куплен: отправление ${r.travel.depart_label}`, "success");
            await load(); renderTickets(); if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }

    // ---------- эвакуатор ----------
    function towSheet(carId) {
        const car = (W?.cars || []).find(c => c.id === carId);
        if (!car) return;
        const dest = W.cities.filter(c => c.name !== car.city).sort((a, b) => (b.name === W.home_city) - (a.name === W.home_city) || dist(car.city, a.name) - dist(car.city, b.name));
        sheet(`🚛 Перегнать ${car.name}`, `<p class="wm-note">Сейчас машина в городе ${esc(car.city)}. Эвакуатор отвезёт её без тебя.</p>
            <div class="wm-opts">${dest.map(c => { const km = dist(car.city, c.name), q = towQuote(km); return `<button class="wm-opt" onclick="World.tow(${car.id}, '${c.name}')">
                <i>${c.name === W.home_city ? "🏠" : c.garage ? "🅿️" : "📍"}</i><b>${esc(c.name)}</b><span>${KM(km)} · ~${hrs(q.hours)}</span><em>${rub(q.price)}</em></button>`; }).join("")}</div>`);
    }
    async function tow(carId, to) {
        try {
            const r = await api("/api/tow", { method: "POST", body: JSON.stringify({ car_id: carId, to }) });
            closeSheet(); haptic("success"); toast(`🚛 Эвакуатор выехал. Прибудет ${r.arrive_label}`, "success");
            await load(); if (window.loadGarage && currentScreen === "garage") loadGarage();
        } catch (e) { toast(e.message, "error"); }
    }

    // ---------- плашка поездки ----------
    function renderPill() {
        const pill = $("travel-pill");
        if (!pill) return;
        const t = W?.travel;
        if (!t) { pill.classList.add("hidden"); return; }
        pill.classList.remove("hidden");
        const icon = { train: "🚆", elektrichka: "🚈", plane: "✈️", car: "🚗", bus: "🚌", taxi: "🚕", walk: "🚶" }[t.mode] || "🧭";
        pill.innerHTML = `<span>${icon}</span><b>${t.kind === "move" ? esc(placeTitle(t.to_place)) : esc(t.to)}</b><em data-arrive="${esc(t.arrive_at)}" data-depart="${esc(t.depart_at)}"></em><button onclick="World.skip()">⏩</button>`;
        updateTimers();
        clearInterval(tick);
        tick = setInterval(updateTimers, 1000);
    }
    let arriving = false;
    function updateTimers() {
        const now = window.gameNowDate ? gameNowDate().getTime() : Date.now();
        const speed = (window.gameClock && gameClock.speed) || 60;
        document.querySelectorAll("[data-arrive]").forEach(el => {
            const arr = new Date(el.dataset.arrive).getTime(), dep = el.dataset.depart ? new Date(el.dataset.depart).getTime() : 0;
            const waiting = dep && now < dep;
            const left = Math.max(0, ((waiting ? dep : arr) - now) / speed / 1000);
            el.textContent = (waiting ? "до отправления " : "") + (left > 60 ? `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}` : `${Math.ceil(left)} с`);
        });
        const t = W?.travel;
        if (t && now >= new Date(t.arrive_at).getTime() && !arriving) {
            arriving = true;
            load().then(() => {
                toast(t.kind === "move" ? `📍 ${placeTitle(t.to_place)}` : `🏁 Приехал: ${t.to}`, "success");
                if (currentScreen === "map") render();
                if (currentScreen === "tickets") renderTickets();
                if (window.loadState) loadState().catch(() => {});
            }).catch(() => {}).finally(() => { arriving = false; });
        }
        if (!t) clearInterval(tick);
    }

    // ---------- ошибки «ты не там» ----------
    function onError(info) {
        lastErr = { msg: info.message, at: Date.now() };
        const c = info.city;
        if (info.code === "away") {
            sheet("Ты не в том городе", `<p class="wm-note">${esc(info.message)}</p>
                <button class="primary-button full" onclick="closeSheet(); World.tickets('${esc(c)}')">🎟️ Как добраться в ${esc(c)}</button>
                <button class="secondary-button full" onclick="closeSheet(); showScreen('map'); World.open('russia')">🗺️ Карта России</button>`);
        } else if (info.code === "go_place") {
            load().then(() => { closeSheet(); place(info.place); }).catch(() => {});
        } else if (info.code === "no_workshop") {
            sheet("🔧 Нет мастерской", `<p class="wm-note">${esc(info.message)}. Открыть — ${rub(info.price)}: ремонт и покраска своими руками.</p>
                <button class="primary-button full" onclick="closeSheet(); showScreen('map'); World.open('city')">Открыть на карте</button>`);
        } else if (info.code === "on_road") {
            sheet("Ты в дороге", `<p class="wm-note">${esc(info.message)}</p><button class="primary-button full" onclick="closeSheet(); World.skip()">⏩ Приехать сейчас</button>`);
        } else {
            return false;
        }
        return true;
    }
    function silenced(msg) { return msg && msg === lastErr.msg && Date.now() - lastErr.at < 2500; }

    // ---------- для рынка и гаража ----------
    function cityTag(name) {
        const c = cityOf(name);
        if (!c || !W?.city) return esc(name || "");
        return c.name === W.city ? `📍 ${esc(name)}` : `${esc(name)} · ${c.dist} км`;
    }
    function adCity(name) {
        const c = cityOf(name);
        if (!c || !W?.city) return esc(name || "");
        if (c.name === W.city) return `📍 ${esc(name)} — ты в этом городе`;
        return `${esc(name)} · ${KM(c.dist)} от тебя <button class="wm-link" onclick="World.tickets('${esc(name)}')">🎟️ Как добраться</button>`;
    }

    window.World = {
        load, open, render, needCity, openPicker, choose, city, place, move, buy, drive, skip, cancel, tickets, buyTicket,
        towSheet, tow, onError, silenced, cityTag, adCity, renderPill,
        pick: name => { pickCity = name; renderPicker(); },
        tab: t => { tab = t; render(); },
        cities: () => W?.cities || [],
        data: () => W,
    };
})();
