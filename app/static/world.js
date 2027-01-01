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

    let rmap = null, iso = null, rmPick = null, lastTab = null;
    const ruCities = () => (W?.cities || []).map(c => ({ name: c.name, pop: c.pop, home: c.name === W.home_city, own: c.garage > 0, auction: !!c.auction,
        sub: c.name === W.city ? "ты здесь" : (c.dist ? `${c.dist} км` : "") }));

    // ---------- загрузка ----------
    let geoPrefetch = false;
    async function load() {
        W = await api("/api/world");
        if (window.syncClock) syncClock(W);
        renderPill();
        // контуры карты подтягиваем заранее, в фоне — к открытию карты они уже будут
        if (!geoPrefetch && window.RuMap) { geoPrefetch = true; setTimeout(() => RuMap.loadGeo().catch(() => { geoPrefetch = false; }), 1200); }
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
    function nearestAuc(name) {
        const a = cityOf(name);
        if (!a) return null;
        const km = (p, q) => { const R = 6371, r = Math.PI / 180, dLat = (q.lat - p.lat) * r, dLon = (q.lon - p.lon) * r;
            const h = Math.sin(dLat / 2) ** 2 + Math.cos(p.lat * r) * Math.cos(q.lat * r) * Math.sin(dLon / 2) ** 2; return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 1.2 / 10) * 10; };
        return (W?.cities || []).filter(c => c.auction).map(c => ({ name: c.name, km: km(a, c) })).sort((x, y) => x.km - y.km)[0] || null;
    }
    function pickerCard() {
        const c = cityOf(pickCity);
        return c ? `<div class="wp-card">
                    <div class="wp-ct"><b>${esc(c.name)}</b><em class="${c.k < 1 ? "g" : c.k > 1 ? "r" : ""}">Машины: ${pct(c.k)}</em></div>
                    <p>${esc(c.perk)}</p>
                    <div class="wp-facts"><span>👥 ${popTxt(c.pop)}</span><span>🚘 ${c.market} объявл.</span><span>🔧 Мастерская ${rub(50000)}</span><span>🅿️ Расширение от ${rub(Math.round(40 * c.prop) * 1000)}</span></div>
                    <div class="wp-auc ${c.auction ? "on" : ""}">${c.auction ? "🔨 <b>Здесь есть аукцион</b> — каждый день в 12:00, 5 машин. Можно покупать дешевле рынка" : `🔨 Аукциона здесь нет — торги только в Москве, Петербурге и Сочи${(() => { const n = nearestAuc(c.name); return n ? ` (ближайший — ${esc(n.name)}, ${n.km} км)` : ""; })()}`}</div>
                    <button class="primary-button full" onclick="World.choose()">Начать в городе ${esc(c.name)}</button>
                </div>` : `<div class="wp-hint">Нажми на город на карте или выбери из списка</div>`;
    }
    function pickerList() {
        return (W?.cities || []).slice().sort((a, b) => b.pop - a.pop).map(x => `<button class="wp-row ${x.name === pickCity ? "on" : ""}" onclick="World.pick('${x.name}')">
                    <b>${esc(x.name)}${x.auction ? ` <span class="wp-hammer">🔨 аукцион</span>` : ""}</b><small>${esc(x.perk)}</small><em class="${x.k < 1 ? "g" : x.k > 1 ? "r" : ""}">${pct(x.k)}</em></button>`).join("");
    }
    function renderPicker() {
        const box = $("world-pick");
        if (!box.querySelector("#wp-map")) {
            box.innerHTML = `
            <div class="wp-wrap">
                <div class="wp-head"><b>Где начнёшь своё дело?</b><span>Здесь будут дом и гараж на одно место. Машины продают по всей стране — ездить можно на поезде, электричке или своей машине.</span></div>
                <div class="wp-aucbar"><i>🔨</i><span><b>Аукционы есть только в трёх городах: Москва, Петербург и Сочи.</b> Торги каждый день в 12:00 по игровому времени — 5 машин разного класса. Вход по записи, 25 000 ₽.</span></div>
                <div class="wp-map" id="wp-map"></div>
                <div id="wp-card"></div>
                <div class="wp-list" id="wp-list"></div>
            </div>`;
            rmPick = window.RuMap ? RuMap.mount($("wp-map"), { cities: (W?.cities || []).map(c => ({ name: c.name, pop: c.pop, auction: !!c.auction })), selected: pickCity,
                onCity: name => World.pick(name) }) : null;
        }
        $("wp-card").innerHTML = pickerCard();
        $("wp-list").innerHTML = pickerList();
        if (rmPick) rmPick.select(pickCity);
    }
    async function choose() {
        if (!pickCity) return;
        try {
            await api("/api/world/home", { method: "POST", body: JSON.stringify({ city: pickCity }) });
            $("world-pick").classList.add("hidden");
            $("world-pick").innerHTML = ""; rmPick = null;
            haptic("success");
            toast(`🏠 Добро пожаловать в ${pickCity}!`, "success");
            const chosen = cityOf(pickCity);
            if (chosen && !chosen.auction) setTimeout(() => toast("🔨 Аукционы — в Москве, Петербурге и Сочи, каждый день в 12:00. Запись — в приложении «Аукцион»", "info", 6500), 2600);
            await load();
            if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }

    // ---------- экран карты ----------
    // «подпись» данных: если после свежей загрузки она та же — карту не перерисовываем (анимация не сбивается)
    const sigOf = w => JSON.stringify([w.city, w.place, w.home_city, w.need_city,
        w.travel && [w.travel.kind, w.travel.from, w.travel.to, w.travel.from_place, w.travel.to_place, w.travel.depart_at, w.travel.arrive_at, w.travel.status],
        (w.cities || []).map(c => [c.name, c.garage, c.workshop]), (w.places || []).map(p => p.id)]);   // число объявлений не в счёт — оно меняется постоянно
    async function open(which) {
        if (which) tab = which;
        lastTab = null;   // заново открыли экран — снова красивое «влетание»
        if (W && !W.need_city) {
            // карта появляется сразу из того, что уже знаем, а свежие данные догружаются следом
            render();
            const sig = sigOf(W);
            load().then(() => { if (currentScreen === "map" && sigOf(W) !== sig) render(); }).catch(() => {});
            return;
        }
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
        const intro = lastTab !== tab;
        const view = intro ? null : (tab === "city" ? iso?.view?.() : rmap?.view?.());
        lastTab = tab;
        box.innerHTML = (travelCard() || "") + (tab === "city" ? cityView(here) : russiaView());
        if (tab === "city" && window.IsoCity) {
            iso = IsoCity.mount($("ic-box"), {
                city: W.city, place: W.place, travel: W.travel, intro, view,
                places: W.places.map(p => ({ id: p.id, icon: p.icon, title: p.title, tag: placeState(p).tag })),
                onPlace: id => place(id),
            });
        }
        if (tab === "russia" && window.RuMap) {
            rmap = RuMap.mount($("rm-box"), { cities: ruCities(), here: W.city, home: W.home_city, travel: W.travel, intro, view, tows: towsOnRoad(),
                onCity: name => city(name) });
        }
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

    const placeTitle = id => (W?.places || []).find(p => p.id === id)?.title || { home: "Дом", garage: "Гараж", workshop: "Мастерская", station: "Вокзал", auction: "Аукцион" }[id] || id;

    function placeState(p) {
        const c = cityOf(W.city);
        if (p.id === "home") return { line: "Здесь ты живёшь", tag: "" };
        if (p.id === "garage") return c.garage ? { line: `Мест: ${c.garage}${c.garage_next ? ` · расширить до ${c.garage_next.slots} — ${rub(c.garage_next.price)}` : " · максимум"}`, tag: "✓" }
                                              : { line: `Купить гараж — ${rub(c.garage_price)}`, tag: "" };
        if (p.id === "workshop") return c.workshop ? { line: "Твоя мастерская: ремонт и покраска", tag: "✓" }
                                                  : { line: `Открыть мастерскую — ${rub(c.workshop_price)}`, tag: "" };
        if (p.id === "auction") {
            const reg = aucReg(W.city);
            return { line: reg ? `Ты записан на сегодня · табличка №${reg.paddle} · торги в 12:00` : "Торги каждый день в 12:00 · вход только по записи", tag: reg ? "✓ 12:00" : "12:00" };
        }
        return { line: "Поезда и электрички в другие города", tag: "" };
    }
    // запись на сегодняшние торги в этом городе (из /api/state)
    const aucReg = city => (typeof gameState !== "undefined" && gameState?.auction?.regs || []).find(r => r.today && r.city === city);
    const AUC_CITIES = ["Москва", "Санкт-Петербург", "Сочи"];
    function aucHint(c) {
        if (!c) return "";
        if (c.auction) {
            const reg = aucReg(c.name);
            return `<button class="wm-auc here" onclick="showScreen('auction')"><i>🔨</i><span><b>${reg ? "Сегодня ты на торгах" : "В этом городе есть аукцион"}</b>
                <small>${reg ? `Торги в 12:00, зал открывается в 11:00 · табличка №${reg.paddle}` : "Каждый день в 12:00 — 5 машин разных классов. Вход по записи"}</small></span><em>›</em></button>`;
        }
        return `<button class="wm-auc" onclick="showScreen('auction')"><i>🔨</i><span><b>Аукционы — в Москве, Петербурге и Сочи</b>
            <small>Каждый день в 12:00 — 5 машин от эконома до топ-лота. Запись заранее в приложении «Аукцион», вход 25 000 ₽</small></span><em>›</em></button>`;
    }

    function cityView(c) {
        const pin = W.place;
        return `<div id="ic-box" class="ic"></div>
        <div class="wm-hint">Щипком — приблизить, пальцем — двигать. Нажми на здание.</div>
        ${aucHint(c)}
        <div class="wm-grid">${W.places.map((p, i) => {
            const st = placeState(p);
            return `<button class="wm-card ${p.id === pin ? "here" : ""}" style="animation-delay:${0.1 + i * 0.06}s" onclick="World.place('${p.id}')"><i>${p.icon}</i><b>${esc(p.title)}</b><small>${p.id === pin ? "📍 Ты здесь · " : ""}${esc(st.line)}</small></button>`;
        }).join("")}</div>
        <div class="wm-cityinfo"><b>${esc(c.name)}</b> · 👥 ${popTxt(c.pop)} · машины ${pct(c.k)} · ${c.market} объявл.<br><small>${esc(c.perk)}</small></div>
        ${!W.home_city ? "" : c.name === W.home_city ? `<button class="secondary-button full" onclick="World.rehomePick()">🏠 Переехать в другой город</button>`
            : `<button class="secondary-button full" onclick="World.rehome('${c.name}')">🏠 Остаться здесь жить</button>`}`;
    }

    const towsOnRoad = () => {
        const groups = new Map();
        (W?.cars || []).filter(c => c.on_tow && c.tow_from && c.tow_depart && c.arrive_at).forEach(c => {
            const k = c.tow_group || "c" + c.id;
            if (!groups.has(k)) groups.set(k, { from: c.tow_from, to: c.city, depart_at: c.tow_depart, arrive_at: c.arrive_at, label: c.arrive_label, id: c.id, names: [], carrier: c.tow_kind === "carrier" });
            groups.get(k).names.push(c.name);
        });
        return [...groups.values()].map(g => ({ ...g, name: g.names.join(" + "), icon: g.carrier ? "🚚" : "🚛" }))
            .sort((a, b) => new Date(a.arrive_at) - new Date(b.arrive_at));
    };
    const towWaiting = t => (window.gameNowDate ? gameNowDate().getTime() : Date.now()) < new Date(t.depart_at).getTime();
    function russiaView() {
        const others = W.cities.filter(c => c.name !== W.city).sort((a, b) => a.dist - b.dist);
        const tw = towsOnRoad();
        return `<div id="rm-box" class="rm"></div>
            ${tw.length ? `<div class="wm-tows">${tw.map(t => `<div class="wm-tow"><i>${t.icon}</i><b>${esc(t.name)}</b><span>${t.carrier ? `Автовоз · ${t.names.length} маш. · ` : ""}${esc(t.from)} → ${esc(t.to)} · ${towWaiting(t) ? "ждёт погрузки · " : ""}прибудет ${esc(t.label || "")}</span><button onclick="World.towSkip(${t.id})">⏩</button></div>`).join("")}</div>` : ""}
            <div class="wm-legend"><span><i class="d here"></i>ты здесь</span><span>🏠 родной</span><span><i class="d own"></i>есть гараж</span><span>🔨 аукцион</span></div>
            <div class="wm-list">${others.map((c, i) => `<button class="wm-row" style="animation-delay:${0.05 + i * 0.04}s" onclick="World.city('${c.name}')">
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
        if (id === "auction") {
            if (here) acts += `<button class="primary-button full" onclick="closeSheet(); Auction.enter()">🔨 Войти в зал</button>`;
            acts += `<button class="secondary-button full" onclick="closeSheet(); showScreen('auction')">📱 Расписание и запись</button>
                <p class="wm-note">Торги каждый день в 12:00, зал открывается в 11:00. Без записи не пустят — записаться нужно заранее в приложении «Аукцион».</p>`;
        }
        const parked = (W.cars || []).filter(c => c.city === W.city && !c.on_tow && (c.spot || "garage") === id);
        sheet(`${p.icon} ${p.title}`, `
            <p class="wm-note">${esc(placeState(p).line)}</p>
            ${parked.length ? `<div class="wm-parked">🚗 Здесь стоит: ${parked.map(c => `<b>${esc(c.name)}</b>`).join(", ")}</div>` : ""}
            ${(() => {
                // перегнать машину отсюда: в мастерскую (или обратно в гараж)
                const go = parked.filter(x => !x.listed).flatMap(x => id === "workshop" ? [{ car: x, to: "garage" }]
                    : [c.workshop ? { car: x, to: "workshop" } : null, id !== "garage" && c.garage ? { car: x, to: "garage" } : null].filter(Boolean));
                if (!go.length) return "";
                return `<div class="wm-sub">Перегнать машину</div><div class="wm-opts">${go.map(g => `<button class="wm-opt wide" onclick="World.fetchCar(${g.car.id}, '${g.to}')">
                    <i>${g.to === "workshop" ? "🔧" : "🅿️"}</i><b>${esc(g.car.name)}</b><span>${g.to === "workshop" ? "в мастерскую" : "в гараж"}</span><em>›</em></button>`).join("")}</div>`;
            })()}
            ${here ? `<div class="wm-here">📍 Ты здесь</div>` : opts.length ? `<div class="wm-sub">Как доехать</div>
                <div class="wm-opts">${opts.map(o => `<button class="wm-opt" onclick="World.move('${id}','${o.mode}'${o.car_id ? `, ${o.car_id}` : ""})">
                    <i>${o.icon}</i><b>${esc(o.title)}</b><span>${o.minutes} мин</span><em>${o.price ? rub(o.price) : "бесплатно"}</em></button>`).join("")}</div>` : ""}
            ${acts}`);
    }

    function city(name) {
        const c = cityOf(name);
        if (!c) return;
        if (name === W.city) { tab = "city"; closeSheet(); render(); return; }
        if (rmap && currentScreen === "map" && tab === "russia") { rmap.select(name); rmap.focus(name, rmap.pz.state.minK * 6); }
        const cars = (W.cars || []).filter(x => x.city === W.city && !x.on_tow && !x.listed);
        sheet(name, `
            <div class="wm-cfacts"><span>${KM(c.dist)}</span><span>👥 ${popTxt(c.pop)}</span><span class="${c.k < 1 ? "g" : c.k > 1 ? "r" : ""}">машины ${pct(c.k)}</span><span>${c.market} объявл.</span></div>
            <p class="wm-note">${esc(c.perk)}</p>
            ${c.garage || c.workshop ? `<div class="wm-own">${c.garage ? `🅿️ Гараж: ${c.garage} мест` : ""}${c.workshop ? " · 🔧 мастерская" : ""}</div>` : ""}
            ${c.auction ? `<button class="wm-auc here" onclick="closeSheet(); showScreen('auction')"><i>🔨</i><span><b>Здесь есть аукцион</b><small>Каждый день в 12:00 — 5 машин. Запись заранее, вход 25 000 ₽</small></span><em>›</em></button>` : ""}
            <div class="wm-sub">Как доехать</div>
            <button class="primary-button full" onclick="closeSheet(); World.tickets('${name}')">🎟️ Билеты: поезд${c.dist <= 320 ? ", электричка" : ""}${c.dist >= 800 ? ", самолёт" : ""}</button>
            ${cars.map(car => { const t = carTrip(car, c.dist); return `<button class="wm-opt wide" onclick="World.drive('${name}', ${car.id})">
                <i>🚗</i><b>${esc(car.name)}</b><span>${hrs(t.hours)} · ${car.hp || "?"} л.с.</span><em>бензин ~${rub(t.price)}</em></button>`; }).join("")}
            <button class="secondary-button full" onclick="closeSheet(); showScreen('market'); setTimeout(() => Market.onlyCity('${name}'), 50)">🚘 Объявления: ${esc(name)}</button>
            ${W.home_city && name !== W.home_city ? `<button class="secondary-button full" onclick="World.rehome('${name}')">🏠 Переехать сюда жить</button>` : ""}`);
    }

    // ---------- переезд: сменить родной город ----------
    let movePlan = null, moveCars = true;
    const daysTxt = n => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "день" : n % 10 > 1 && n % 10 < 5 && (n % 100 < 11 || n % 100 > 14) ? "дня" : "дней"}`;
    async function homeRow() {                                    // строка в настройках
        const box = $("set-home");
        if (!box) return;
        if (!W) await load().catch(() => {});
        box.classList.toggle("hidden", !W?.home_city);
        box.innerHTML = W?.home_city ? `<h3>Твой город</h3><p class="muted small">Сейчас ты живёшь в г. <b>${esc(W.home_city)}</b>. Здесь твой дом, и сюда приезжают подаренные машины.</p>
            <button class="secondary-button full" onclick="World.rehomePick()">🏠 Сменить город</button>` : "";
    }
    function rehomePick() {
        sheet("Куда переезжаем?", `<div class="wm-list">${W.cities.filter(c => c.name !== W.home_city).sort((a, b) => b.pop - a.pop).map(c => `<button class="wm-row" onclick="World.rehome('${c.name}')">
            <b>${esc(c.name)}</b><span>машины ${pct(c.k)}</span><em>${c.auction ? "🔨" : ""}${c.garage ? "🅿️" : ""}${c.workshop ? "🔧" : ""} ›</em></button>`).join("")}</div><p class="wm-note" style="margin-top:10px">🔨 в городе есть аукцион, 🅿️ у тебя там уже есть гараж</p>`);
    }
    async function rehome(name) {
        sheet(`🏠 ${name}`, `<p class="wm-note">Считаем переезд…</p>`);
        try { movePlan = await api(`/api/world/rehome?city=${encodeURIComponent(name)}`); moveCars = true; rehomeSheet(); }
        catch (e) { closeSheet(); toast(e.message, "error"); }
    }
    function rehomeSheet() {
        const p = movePlan, li = (i, b, s = "") => `<div class="wm-go"><i>${i}</i><span><b>${b}</b>${s ? `<small>${s}</small>` : ""}</span></div>`;
        const names = a => a.slice(0, 3).map(esc).join(", ") + (a.length > 3 ? ` и ещё ${a.length - 3}` : "");
        const days = Math.ceil(p.wait / 86400), poor = p.balance < p.price;
        const go = [p.garage ? li("🅿️", "Гараж", `Мест: ${p.garage}`) : "", p.workshop ? li("🔧", "Мастерская", "Со всем оборудованием") : "", p.legends ? li("🏛️", "Легенды из музея", "Приедут сразу") : ""].join("");
        const stay = [p.stays.includes("garage") ? li("🅿️", "Гараж", "В новом городе у тебя уже есть свой") : "", p.stays.includes("workshop") ? li("🔧", "Мастерская", "В новом городе у тебя уже есть своя") : "",
            p.on_sale.length ? li("📢", "Машины в объявлениях", names(p.on_sale)) : ""].join("");
        sheet(`🏠 Переезд: ${p.to}`, `<p class="wm-note">${esc(p.from)} → ${esc(p.to)}. Здесь будет твой дом, сюда станут приезжать подаренные машины и легенды.</p>
            ${go || p.cars.length ? `<div class="wm-sub">Едет с тобой</div>${go}` : ""}
            ${p.cars.length ? `<button class="wm-go tap ${moveCars ? "on" : ""}" onclick="World._moveCars()"><i>🚚</i><span><b>Машины из гаража: ${p.cars.length}</b><small>${names(p.cars)}. Автовоз бесплатно</small></span><em>${moveCars ? "✓" : ""}</em></button>` : ""}
            ${stay ? `<div class="wm-sub">Останется на месте</div>${stay}` : ""}
            ${p.meets ? `<p class="wm-note" style="margin-top:12px">⏰ Назначено встреч: ${p.meets}. Если они в старом городе, на них придётся ехать.</p>` : ""}
            <p class="wm-note" style="margin-top:12px">⚔️ Район в войне выберешь заново, уже в новом городе.<br>${p.price ? `Переезд стоит ${rub(p.price)}` : "Первый переезд бесплатный, следующий будет стоить " + rub(p.next_price)}. Чаще раза в ${daysTxt(p.days)} переезжать нельзя.</p>
            <button class="primary-button full" ${p.wait || p.busy || poor ? "disabled" : ""} onclick="World._moveGo(this)">${p.wait ? `Следующий переезд через ${daysTxt(days)}` : p.busy ? "Сначала закончи поездку" : poor ? "Не хватает денег" : p.price ? `Переехать за ${rub(p.price)}` : "Переезжаем"}</button>`);
    }
    async function moveGo(btn) {
        const p = movePlan;
        btn.disabled = true;
        try {
            const r = await api("/api/world/rehome", { method: "POST", body: JSON.stringify({ city: p.to, price: p.price, cars: moveCars }) });
            haptic("success");
            await load().catch(() => {});
            tab = "city"; homeRow();
            if (currentScreen === "map") render();
            if (window.loadState) loadState().catch(() => {});
            sheet(`🏠 ${p.to}`, `<p class="wm-note">Готово, теперь ты живёшь здесь.${r.tow.length ? ` Машины уже в пути, приедут ${esc(r.tow[r.tow.length - 1].arrive_label)}.` : ""}</p>
                ${window.War ? `<button class="primary-button full" onclick="closeSheet(); War.openPick(true)">⚔️ Выбрать район</button>` : ""}
                <button class="secondary-button full" onclick="closeSheet(); showScreen('map')">🗺️ Посмотреть город</button>`);
            $("sheet").classList.add("done");
        } catch (e) { btn.disabled = false; toast(e.message, "error", 5000); }
    }

    // ---------- перегон: добраться до машины и приехать на ней ----------
    async function fetchCar(carId, to) {
        try {
            const q = await api(`/api/city/fetch?car_id=${carId}&to=${to}`);
            const P = { garage: "гаража", workshop: "мастерской", home: "дома", station: "вокзала" };
            const T = { garage: "в гараж", workshop: "в мастерскую", home: "домой", station: "на вокзал" };
            sheet(`🚗 ${esc(q.car)} → ${T[to] || to}`, `
                <p class="wm-note">${q.tow ? `🚫 Машина не заводится — ${T[to]} её отвезёт эвакуатор (${q.drive} мин, ${rub(q.fuel)}). Тебе нужно только встретить его у машины.`
                    : q.options[0]?.mode === "here" ? `Машина рядом с тобой — садись и езжай ${T[to]}.` : `Машина стоит у ${P[q.spot] || q.spot}. Добираешься до неё, садишься за руль и едешь ${T[to]} (${q.drive} мин за рулём, бензин ${rub(q.fuel)}).`}</p>
                <div class="wm-sub">Как добраться до машины</div>
                <div class="wm-opts">${q.options.map(o => `<button class="wm-opt" onclick="World._fetchGo(${carId}, '${to}', '${o.mode}')">
                    <i>${o.icon}</i><b>${esc(o.title)}${o.mode === "here" ? "" : q.tow ? " + эвакуатор" : " + за рулём"}</b><span>${o.minutes} мин</span><em>${o.price ? rub(o.price) : "бесплатно"}</em></button>`).join("")}</div>`);
        } catch (e) { toast(e.message, "error"); }
    }
    async function fetchGo(carId, to, mode) {
        const car = (W.cars || []).find(c => c.id === carId);
        const from = car?.spot || "garage";
        const startPlace = W.place;
        try {
            const r = await api("/api/city/fetch", { method: "POST", body: JSON.stringify({ car_id: carId, to, mode: mode === "here" ? "walk" : mode }) });
            closeSheet(); haptic("success");
            await load().catch(() => {});
            if (window.Ride && Ride.move && window.IsoCity && !document.getElementById("ride")) {
                await Ride.move({ from, to, mode: "car", travel: r.travel, car,
                    pre: { mode, from: startPlace, minutes: r.leg1 } });
                return;
            }
            toast(`🚗 ${car?.name || "Машина"} едет`, "success");
            render();
            if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }

    // ---------- действия ----------
    async function move(placeId, mode, carId) {
        const from = W.place;
        const opt = (W.moves?.[placeId] || []).find(o => o.mode === mode && (!carId || o.car_id === carId));
        try {
            const r = await api("/api/city/move", { method: "POST", body: JSON.stringify({ place: placeId, mode, car_id: carId || null }) });
            closeSheet(); haptic("success");
            // заставка как при поездке на осмотр: машина едет по улицам, камера следом
            if (window.Ride && Ride.move && window.IsoCity && !document.getElementById("ride")) {
                const cid = r.travel?.car_id || opt?.car_id;
                const car = cid ? (W.cars || []).find(c => c.id === cid) : null;
                await load().catch(() => {});
                await Ride.move({ from, to: placeId, mode, travel: r.travel, car });
                return;
            }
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
    // Перед отъездом: если в городе остаются твои машины — предлагаем забрать их на эвакуаторе.
    let towAsked = false;
    function askTow(to, exceptId, go) {
        const left = (W.cars || []).filter(x => x.city === W.city && !x.on_tow && !x.listed && x.id !== exceptId);
        if (!left.length || towAsked || towPick.size) { towAsked = false; return go(); }
        const km = dist(W.city, to), q = (lastTickets && lastTickets.km === km && lastTickets.tow) || towQuote(km);
        const chosen = new Set();
        const draw = () => sheet(`🚛 Забрать машины с собой в ${to}?`, `
            <p class="wm-note">В городе ${esc(W.city)} остаются твои машины. Эвакуатор погрузит их, когда ты выедешь, и привезёт в ${esc(to)} — в пути ~${hrs(q.hours)}.</p>
            <div class="tk-tow">${left.map(car => `<button class="tk-tw ${chosen.has(car.id) ? "on" : ""}" onclick="World._askToggle(${car.id})">
                <span class="tk-ck">${chosen.has(car.id) ? "✓" : ""}</span><b>${esc(car.name)}</b><em>${rub(q.price)}</em></button>`).join("")}</div>
            ${towKindHTML(q, chosen.size)}
            <button class="primary-button full" ${chosen.size ? "" : "disabled"} onclick="World._askGo(true)">${chosen.size > 1 && towKind === "carrier" ? "🚚" : "🚛"} Ехать и забрать${chosen.size ? ` (${chosen.size}) · +${rub(towPlan(q, chosen.size, towKind).price)}` : ""}</button>
            <button class="secondary-button full" onclick="World._askGo(false)">Ехать без них</button>`);
        askState = { chosen, draw, go };
        draw();
    }
    let askState = null;
    function askToggle(id) {
        if (!askState) return;
        askState.chosen.has(id) ? askState.chosen.delete(id) : askState.chosen.add(id);
        askState.draw();
    }
    function askGo(take) {
        if (!askState) return;
        if (take) askState.chosen.forEach(id => towPick.add(id));
        const go = askState.go;
        askState = null;
        closeSheet();
        towAsked = true;
        go();
    }

    async function drive(to, carId, asked) {
        if (!asked) return askTow(to, carId, () => drive(to, carId, true));
        towAsked = false;
        try {
            const r = await api("/api/travel", { method: "POST", body: JSON.stringify({ to, mode: "car", car_id: carId, tow_ids: towIds(carId), tow_kind: towKind }) });
            closeSheet(); haptic("success"); toast(`🚗 Выехал в ${to}. Прибытие ${r.travel.arrive_label}`, "success"); towToast(r);
            await load(); render(); if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
    }
    // ⏩ платный: сначала спрашиваем цену
    async function paySkip(url) {
        const q = await api(url);
        if (!q.price) return true;
        if (q.price > q.balance) { toast(`Не хватает денег: перемотка ${q.hours} ч стоит ${rub(q.price)}`, "error", 4500); return false; }
        return askConfirm(`⏩ Перемотать ${q.hours} ч? Это стоит ${rub(q.price)}.`);
    }
    async function skip() {
        try {
            if (!(await paySkip("/api/skip/quote?kind=travel"))) return;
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
    async function towSkip(id) {
        try {
            if (!(await paySkip(`/api/skip/quote?kind=tow&car_id=${Number(id)}`))) return;
            const r = await api(`/api/tow/${id}/skip`, { method: "POST" });
            if (window.syncClock) syncClock(r);
            haptic("success");
            toast(`🚛 Эвакуатор приехал: ${r.city}`, "success");
            await load();
            if (currentScreen === "map") render();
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
                <p class="wm-note">Мощная машина доедет быстрее, но и топлива сожжёт больше. Машина приедет вместе с тобой — на ней можно и обратно.</p>
                ${cars.length && r.tow ? `<div class="wm-sub">🚛 Забрать с собой на эвакуаторе</div>
                <div class="tk-tow">${cars.map(car => `<button class="tk-tw ${towPick.has(car.id) ? "on" : ""}" onclick="World.towPick(${car.id})">
                    <span class="tk-ck">${towPick.has(car.id) ? "✓" : ""}</span><b>${esc(car.name)}</b><em>${rub(r.tow.price)}</em></button>`).join("")}</div>
                <div id="tk-tow-kind">${towKindHTML(r.tow, towPick.size)}</div>
                <p class="wm-note" id="tk-tow-note">${towNote(r)}</p>` : ""}`;
            lastTickets = r;
        } catch (e) { $("tk-list").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    }
    // Какие свои машины везём следом на эвакуаторе.
    const towPick = new Set();
    let towKind = "carrier";
    // то же, что world.tow_plan на сервере
    function towPlan(q, n, kind) {
        const trips = [];
        if (kind !== "carrier" || n < 2) for (let i = 0; i < n; i++) trips.push({ seats: 1, price: q.price, delay: i * 1.5, hours: q.hours });
        else for (let left = n, i = 0; left > 0; i++) {
            const k = Math.min(4, left);
            trips.push(k === 1 ? { seats: 1, price: q.price, delay: i * 1.5, hours: q.hours }
                : { seats: k, price: Math.round((2000 + q.price * 0.65 * k) / 100) * 100, delay: i * 1.5, hours: Math.round((q.hours * 1.15 + 1) * 10) / 10 });
            left -= k;
        }
        return { trips, price: trips.reduce((s, t) => s + t.price, 0), hours: Math.max(...trips.map(t => t.delay + t.hours)) };
    }
    function towKindHTML(q, n) {
        if (n < 2) return "";
        const one = towPlan(q, n, "single"), car = towPlan(q, n, "carrier");
        const opt = (k, icon, title, p, line) => `<button class="tk-kind ${towKind === k ? "on" : ""}" onclick="World._towKind('${k}')">
            <i>${icon}</i><b>${title}</b><em>${rub(p.price)}</em><span>${line}</span></button>`;
        const many = n >= 5;
        return `<div class="wm-sub">Чем везти ${n} ${many ? "машин" : "машины"}</div><div class="tk-kinds">
            ${opt("single", "🚛", `${n} отдельных ${many ? "эвакуаторов" : "эвакуатора"}`, one, `Каждый едет сам: первый — сразу, следующий — через 1,5 ч. Скипаешь по одному · ~${hrs(one.trips[0].hours)} каждый`)}
            ${opt("carrier", "🚚", `Автовоз на ${Math.min(4, n)} места`, car, `Все машины вместе, одним рейсом · дешевле · в пути ~${hrs(car.trips[0].hours)} (погрузка)`)}</div>`;
    }
    function setTowKind(k) {
        towKind = k;
        if (askState && !$("sheet").classList.contains("hidden")) return askState.draw();
        const el = $("tk-tow-kind"); if (el && lastTickets) el.innerHTML = towKindHTML(lastTickets.tow, towPick.size);
        const n = $("tk-tow-note"); if (n && lastTickets) n.textContent = towNote(lastTickets);
    }
    let lastTickets = null;
    function towNote(r) {
        if (!towPick.size) return "Отметь машины из этого города — эвакуатор погрузит их, когда ты выедешь, и привезёт в город назначения.";
        const p = towPlan(r.tow, towPick.size, towKind);
        return `Поедут ${towPick.size > 1 && towKind === "carrier" ? "на автовозе" : "на эвакуаторе"}: ${towPick.size} шт. · ${rub(p.price)} · все на месте через ~${hrs(p.hours)}. Оплата — вместе с билетом.`;
    }
    function togglePick(id) {
        if (towPick.has(id)) towPick.delete(id); else towPick.add(id);
        document.querySelectorAll(".tk-tw").forEach(b => {
            const on = towPick.has(Number(b.getAttribute("onclick").match(/\d+/)[0]));
            b.classList.toggle("on", on); b.querySelector(".tk-ck").textContent = on ? "✓" : "";
        });
        const n = $("tk-tow-note"); if (n && lastTickets) n.textContent = towNote(lastTickets);
        const kk = $("tk-tow-kind"); if (kk && lastTickets) kk.innerHTML = towKindHTML(lastTickets.tow, towPick.size);
    }
    const towIds = drivenId => [...towPick].filter(id => id !== drivenId);
    function towToast(r) {
        if (r.tow && r.tow.length) {
            const groups = new Set(r.tow.map(t => t.group)).size;
            toast(groups < r.tow.length ? `🚚 Автовоз: ${r.tow.map(t => t.name).join(", ")} — прибудут ${r.tow[r.tow.length - 1].arrive_label}`
                : `🚛 ${r.tow.length > 1 ? `${r.tow.length} эвакуатора` : "Эвакуатор"}: ${r.tow.map(t => `${t.name} — ${t.arrive_label}`).join(", ")}`, "success", 5000);
        }
        towPick.clear();
    }
    async function buyTicket(mode, depart, asked) {
        if (!asked) return askTow(ticketsTo, null, () => buyTicket(mode, depart, true));
        towAsked = false;
        try {
            const r = await api("/api/travel", { method: "POST", body: JSON.stringify({ to: ticketsTo, mode, depart, tow_ids: towIds(), tow_kind: towKind }) });
            haptic("success"); toast(`🎟️ Билет куплен: отправление ${r.travel.depart_label}`, "success"); towToast(r);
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
        if (t && now >= new Date(t.arrive_at).getTime() && !arriving && !(window.Ride && Ride.moving && Ride.moving())) {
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
        } else if (info.code === "car_place") {
            sheet("🚗 Машины нет в мастерской", `<p class="wm-note">${esc(info.message)}</p>
                <p class="wm-note">Доберись до неё (пешком, на автобусе или такси), сядь за руль и приезжай обратно в мастерскую.</p>
                <button class="primary-button full" onclick="closeSheet(); World.load().then(() => World.fetchCar(${Number(info.car_id)}, 'workshop'))">🚗 Перегнать в мастерскую</button>`);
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
        load, open, render, needCity, openPicker, choose, city, place, move, buy, drive, skip, towSkip, fetchCar, _fetchGo: fetchGo, _towKind: setTowKind, cancel, tickets, buyTicket,
        homeRow, rehomePick, rehome, _moveGo: moveGo, _moveCars: () => { moveCars = !moveCars; rehomeSheet(); },
        towSheet, tow, _askToggle: askToggle, _askGo: askGo, towPick: togglePick, onError, silenced, cityTag, adCity, renderPill,
        pick: name => {
            const first = !pickCity;
            pickCity = name; renderPicker();
            if (rmPick) rmPick.focus(name, rmPick.pz.state.minK * 5);
            const card = $("wp-card"); if (card && !first) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
        },
        tab: t => { tab = t; render(); },
        cities: () => W?.cities || [],
        data: () => W,
    };
})();
