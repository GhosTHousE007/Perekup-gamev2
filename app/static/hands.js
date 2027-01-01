// Рынок легенд: живые игроки продают друг другу экспонаты из музея. Отдельно от Авторынка с ботами, всё решает сервер (hands.py).
window.Hands = (() => {
    const $ = id => document.getElementById(id);
    const esc = v => safe(v), rub = v => money(v), N = v => Number(v) || 0;
    const post = (url, body) => api(url, { method: "POST", body: JSON.stringify(body || {}) });
    const name = c => c.brand && c.model ? `${c.brand} ${c.model}` : c.name;
    const nick = c => (String(c.model || c.name).match(/«([^»]+)»/) || [, name(c)])[1];          // «Бумер», «Шестисотый» — так её и зовут
    const ago = iso => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 1 ? "только что" : m < 60 ? `${m} мин назад` : m < 1440 ? `${Math.floor(m / 60)} ч назад` : `${Math.floor(m / 1440)} дн назад`; };
    const dot = (v, d = 1) => v.toLocaleString("ru-RU", { maximumFractionDigits: d });
    const photo = (c, extra) => `<span class="hd-ph">${window.marketCarPhoto ? marketCarPhoto(c, extra || "") : ""}</span>`;
    const back = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>`;
    const LEVEL = 5, PAGE = 12;                                                    // фото грузятся только у показанных машин
    const SORTS = { new: "Новые", cheap: "Дешевле", dear: "Дороже", deal: "Выгодные" };

    let D = null, tab = "buy", kind = "all", sort = "new", page = PAGE, ad = null, car = null, timer = null, busy = false, seen = "";

    const has = c => !!D && D.have.includes(c.legend);
    const locked = c => !!D && D.cap != null && c.price >= D.cap;
    const lvlFor = price => price < 1e6 ? 1 : price < 3e6 ? 5 : price < 10e6 ? 8 : price < 30e6 ? 12 : 15;
    // во сколько цена отличается от оценки музея
    function ratio(c) {
        const k = c.price / Math.max(1, c.worth), d = Math.round((k - 1) * 100);
        return k >= 1.95 ? `×${dot(k, k < 10 ? 1 : 0)}` : d > 0 ? `+${d}%` : d < 0 ? `−${-d}%` : "0%";
    }
    const chip = c => ratio(c) === "0%" ? "" : `<em class="hd-k ${c.price < c.worth ? "g" : ""}">${ratio(c)}</em>`;

    // =================================================================
    // ЛЕНТА
    // =================================================================
    function card(c) {
        const mark = has(c) ? `<span class="mk-badge lock">Уже в твоём музее</span>` : locked(c) ? `<span class="mk-badge lock">🔒 ${lvlFor(c.price)} ур.</span>` : "";
        return `<button class="hd-card ${has(c) ? "own" : ""}" onclick="Hands.open(${c.id})">${photo(c, mark)}
            <span class="hd-in"><b>${esc(name(c))}</b><small>${c.year} год, ${km(c.mileage)}</small>
                <span class="hd-pr"><strong>${rub(c.price)}</strong>${chip(c)}</span>
                <span class="hd-w"><i>Оценка музея ${rub(c.worth)}</i><i>👤 ${esc(c.nick)} · ${ago(c.at)}</i></span></span></button>`;
    }
    const fits = c => kind === "all" || (kind === "need" ? !has(c) : c.legend === kind);
    function shown() {
        const by = { new: (a, b) => b.at.localeCompare(a.at), cheap: (a, b) => a.price - b.price, dear: (a, b) => b.price - a.price, deal: (a, b) => a.price / a.worth - b.price / b.worth }[sort];
        return D.items.filter(fits).sort(by);
    }
    function buyHTML() {
        if (!D.items.length) return `<div class="hd-empty"><i>🏛️</i><b>Пока никто не продаёт легенды</b><p>${D.free.length || D.mine.length ? "Выставь свою первым: её увидят все игроки." : "Загляни позже: как только кто-то выставит легенду, она появится здесь."}</p></div>`;
        const kinds = new Map(); D.items.forEach(c => kinds.set(c.legend, { t: nick(c), n: (kinds.get(c.legend)?.n || 0) + 1 }));
        if (kind !== "all" && kind !== "need" && !kinds.has(kind)) kind = "all";
        const list = shown(), need = D.items.filter(c => !has(c)).length, b = (k, t) => `<button class="${kind === k ? "on" : ""}" onclick="Hands.kind('${k}')">${t}</button>`;
        return `<div class="hd-chips">${b("all", "Все")}${need && need < D.items.length ? b("need", "Нет у меня") : ""}${[...kinds].map(([k, v]) => b(k, `${esc(v.t)} · ${v.n}`)).join("")}</div>
            <div class="hd-sorts">${Object.entries(SORTS).map(([k, t]) => `<button class="${sort === k ? "on" : ""}" onclick="Hands.sort('${k}')">${t}</button>`).join("")}</div>
            <div class="hd-list">${list.slice(0, page).map(card).join("")}</div>${list.length > page ? `<button class="mk-more hd-more" onclick="Hands.more()">Показать ещё</button>` : ""}`;
    }
    function mineHTML() {
        const row = (c, info, acts) => `<div class="hd-my">${photo(c)}<div><b>${esc(name(c))}</b>${info}<span>${acts}</span></div></div>`;
        return `${D.mine.length ? `<div class="hd-h">На продаже</div>${D.mine.map(c => row(c, `<strong>${rub(c.price)}${chip(c)}</strong><small>На руки ${rub(got(c.price))}</small>`,
                `<button onclick="Hands.sell(${c.id})">Изменить цену</button><button onclick="Hands.unsell(${c.id})">Снять</button>`)).join("")}` : ""}
            ${D.free.length ? `<div class="hd-h">В твоём музее</div>${D.free.map(c => row(c, `<small>Оценка музея ${rub(c.worth)}</small>`, `<button class="go" onclick="Hands.sell(${c.id})">Продать</button>`)).join("")}` : ""}
            ${D.mine.length || D.free.length ? `<p class="hd-dim">Цену ставишь любую. Купят, даже когда тебя нет в игре. Рынок берёт 5% с продавца.</p>`
                : `<div class="hd-empty"><i>🏛️</i><b>Легенд у тебя пока нет</b><p>Их дают за пути к легендам и продают на онлайн-торгах. Или купи у другого игрока.</p>${window.Paths ? `<button class="hd-btn" onclick="Paths.open()">Пути к легендам</button>` : ""}</div>`}
            ${D.deals.length ? `<div class="hd-h">Последние сделки</div><div class="hd-deals">${D.deals.map(d => `<div><span>${d.money > 0 ? "Продал" : "Купил"} ${esc(d.name)}<small>${ago(d.at)}</small></span><b class="${d.money > 0 ? "plus" : ""}">${d.money > 0 ? "+" : "−"}${rub(Math.abs(d.money))}</b></div>`).join("")}</div>` : ""}`;
    }
    const got = price => price - Math.floor(price * (D ? D.fee : .05));

    function render() {
        const box = $("screen-hands");
        if (!box) return;
        box.innerHTML = `<div class="hd-top"><button class="hd-back" onclick="goHome()" aria-label="Назад">‹</button><div><b>Рынок легенд</b><small>Продают живые игроки</small></div>${D ? `<span class="hd-bal">${rub(D.balance)}</span>` : ""}</div>
            ${!D ? `<div class="mk-empty">Загружаем объявления…</div>` : `<div class="hd-seg"><button class="${tab === "buy" ? "on" : ""}" onclick="Hands.tab('buy')">Купить · ${D.items.length}</button><button class="${tab === "mine" ? "on" : ""}" onclick="Hands.tab('mine')">Мои · ${D.mine.length + D.free.length}</button></div>
                <div id="hd-body">${tab === "buy" ? buyHTML() : mineHTML()}</div>
                ${tab === "buy" && D.free.length ? `<button class="hd-sell" onclick="Hands.tab('mine')">Продать свою легенду</button>` : ""}`}`;
    }
    async function load(quiet) {
        if (!quiet && !D) render();
        try {
            D = await api("/api/hands");
            const now = JSON.stringify(D);
            if (currentScreen === "hands" && (!quiet || now !== seen)) { const y = window.scrollY; render(); window.scrollTo(0, y); }
            seen = now;
        } catch (e) {
            if (!D && $("screen-hands")) { render(); $("screen-hands").querySelector(".mk-empty").textContent = e.message; }
        }
    }

    // =================================================================
    // ОБЪЯВЛЕНИЕ
    // =================================================================
    function open(id) {
        const c = ad = D && D.items.find(x => x.id === id);
        if (!c) return;
        let el = $("hd-ad");
        if (!el) { el = document.createElement("div"); el.id = "hd-ad"; el.className = "mk-sheet mk-adview hd-ad"; document.body.appendChild(el); }
        const shots = window.CarPhoto && CarPhoto.slides(c, c.color_hex || "#7d8794"), k = c.price / Math.max(1, c.worth);
        const gal = shots ? shots.map((s, i) => `<span class="mk-ph mk-photo" style="${s.css}"${s.big ? ` data-big="${s.big}"` : ""}>${s.plate}${i ? "" : `<span class="mk-cnt">1 из ${shots.length}</span>`}</span>`).join("") : photo(c);
        el.innerHTML = `<div class="mk-dtop"><button class="mk-x" onclick="Hands.close()">${back}</button><div class="mk-dttl" id="hd-dttl">${esc(name(c))}<b>${rub(c.price)}</b></div></div>
            <div class="mk-gal ${shots && shots.length > 1 ? "" : "one"}">${gal}</div>
            <div class="mk-dbody">
                <div class="mk-dprice">${rub(c.price)}</div>
                <div class="mk-dname">${esc(name(c))}</div>
                <div class="hd-worth"><div><small>Оценка музея</small><b>${rub(c.worth)}</b></div>
                    <p>${k >= 1.95 ? `Просят в ${dot(k, k < 10 ? 1 : 0)} раза больше.` : k > 1.005 ? `Просят на ${rub(c.price - c.worth)} больше.` : k < .995 ? `Просят на ${rub(c.worth - c.price)} меньше.` : "Просят по оценке."}</p></div>
                <div class="hd-legend">🏛️ <span>${has(c) ? "<b>Такая у тебя уже есть</b>Вторую купить нельзя." : "<b>Сразу встанет в твой музей</b>Место в гараже не займёт."}</span></div>
                ${c.story ? `<div class="mk-dh">История</div><p class="hd-story">${esc(c.story)}</p>` : ""}
                <button class="hd-seller" onclick="Hands.close();Empire.card(${c.seller})"><i>${esc(String(c.nick || "И")[0].toUpperCase())}</i><span><b>${esc(c.nick)}</b><small>Живой игрок · ${c.seller_level} уровень</small></span><em>›</em></button>
                <div class="mk-dh">Характеристики</div>
                <div class="mk-params"><div><span>Год выпуска:</span>${c.year}</div><div><span>Пробег:</span>${km(c.mileage)}</div>
                    ${c.plate ? `<div class="mk-num"><span>Номер:</span>${Plate.html(c.plate, "", 116)}</div>` : ""}${c.color ? `<div><span>Цвет:</span>${esc(c.color)}</div>` : ""}${c.gearbox ? `<div><span>Коробка:</span>${esc(c.gearbox)}</div>` : ""}</div>
                <div class="mk-mt" style="margin-top:16px">Выставлена ${ago(c.at)}</div>
            </div>
            <div class="mk-sticky">${has(c) ? `<button class="mk-big gray" disabled>Уже в твоём музее</button>`
                : locked(c) ? `<button class="mk-big gray" onclick="showLocked(${lvlFor(c.price)}, 'Машины за ${rub(c.price)}', 'Чем выше уровень — тем дороже машины можно покупать')">🔒 Откроется на ${lvlFor(c.price)} уровне</button>`
                : `<button class="mk-big hd-buy" onclick="Hands.buySheet()">Купить за ${rub(c.price)}</button>`}</div>`;
        el.classList.add("on"); el.scrollTop = 0;
        if (shots && CarPhoto.upgrade) CarPhoto.upgrade(el);
        el.onscroll = () => { const t = $("hd-dttl"); if (t) t.style.opacity = el.scrollTop > 380 ? 1 : 0; };
    }
    function close() { const el = $("hd-ad"); if (el) el.classList.remove("on"); ad = null; }

    // ---------- покупка ----------
    function sheet(title, html) { $("sheet-title").textContent = title; $("sheet-body").innerHTML = html; $("sheet").classList.remove("hidden"); }
    const sum = (c, line) => `<div class="hd-sum">${photo(c)}<div><b>${esc(name(c))}</b>${line}</div></div>`;
    function buySheet() {
        const c = ad; if (!c) return;
        const rest = N(D?.balance) - c.price;
        sheet("Покупка", `${sum(c, `<strong>${rub(c.price)}</strong>`)}
            <p class="hd-dim">${rest >= 0 ? `После покупки останется ${rub(rest)}. Вернуть легенду продавцу нельзя.` : `Не хватает ${rub(-rest)}.`}</p>
            <button class="mk-big hd-buy" id="hd-go" onclick="Hands.buy()" ${rest < 0 ? "disabled" : ""}>Купить</button>`);
    }
    async function buy() {
        const c = ad; if (!c || busy) return;
        busy = true; $("hd-go").disabled = true; $("hd-go").textContent = "Оформляем…";
        try {
            const r = await post("/api/hands/buy", { car_id: c.id, price: c.price });
            haptic("success"); close(); closeSheet(); toast(r.message, "success", 4000);            // дальше — праздник «Новая легенда!»
            loadState().catch(() => {}); load(true);
        } catch (e) {
            closeSheet(); toast(e.message, "error", 5000);
            await load(true);
            if (ad) { const now = D.items.find(x => x.id === c.id); if (now) open(now.id); else close(); }      // цену поменяли — показываем новую, купили — закрываем
        } finally { busy = false; }
    }

    // =================================================================
    // ПРОДАЖА
    // =================================================================
    async function sell(id) {
        const find = () => D && [...D.mine, ...D.free].find(x => x.id === id);
        if (!find()) await load(true);                                             // пришли прямо из гаража
        const c = find();
        if (!c) { toast("Не получилось открыть легенду, попробуй ещё раз", "error"); return; }
        car = { ...c, ask: c.price || c.worth };
        sheet(c.price ? "Новая цена" : "Продать легенду", `${sum(c, `<small>Оценка музея ${rub(c.worth)}</small>`)}
            <label class="hd-price"><small>Твоя цена, любая</small><input id="hd-in" inputmode="numeric" autocomplete="off" oninput="Hands.ask(this.value)"></label>
            <div class="hd-chips tight">${[["Оценка", 1], ["×1,5", 1.5], ["×2", 2], ["×3", 3], ["×5", 5], ["×10", 10]].map(([t, k]) => `<button onclick="Hands.ask(${Math.round(c.worth * k)})">${t}</button>`).join("")}</div>
            <div class="hd-calc"><div><small>На руки</small><b id="hd-got"></b></div><div><small>К оценке музея</small><b id="hd-rel"></b></div></div>
            <button class="mk-big hd-buy" id="hd-put" onclick="Hands.put()">${c.price ? "Сохранить цену" : "Выставить"}</button>
            <p class="hd-dim">Когда купят, легенда уйдёт из твоего музея к покупателю. Рынок берёт 5%.</p>`);
        ask(car.ask);
    }
    function ask(v) {
        v = Math.min(N(D?.max) || 1e12, N(String(v).replace(/\D/g, "").slice(0, 13)));
        car.ask = v;
        $("hd-in").value = v ? v.toLocaleString("ru-RU") : "";
        $("hd-got").textContent = rub(got(v));
        $("hd-rel").textContent = v === car.worth ? "ровно" : v ? ratio({ price: v, worth: car.worth }) : "—";
        $("hd-put").disabled = v < 1;
    }
    async function put() {
        if (busy || !car) return;
        // лишний или забытый ноль: цену не запрещаем, но переспрашиваем
        if (car.ask < car.worth * .5 && !(await askConfirm(`Ты ставишь ${rub(car.ask)}, а музей оценивает легенду в ${rub(car.worth)}. Точно выставить?`))) return;
        busy = true; $("hd-put").disabled = true;
        try {
            const r = await post("/api/hands/sell", { car_id: car.id, price: car.ask });
            haptic("success"); toast(r.message, "success", 4000); closeSheet();
            tab = "mine";
            if (currentScreen !== "hands") showScreen("hands"); else await load(true);
            loadState().catch(() => {});
        } catch (e) { toast(e.message, "error", 5000); if ($("hd-put")) $("hd-put").disabled = false; }
        finally { busy = false; }
    }
    async function unsell(id) {
        if (!(await askConfirm("Снять легенду с продажи?"))) return;
        try { const r = await post("/api/hands/unsell", { car_id: id }); toast(r.message, "success"); loadState().catch(() => {}); }
        catch (e) { toast(e.message, "error"); }
        load(true);
    }

    function onScreen(n) {
        clearInterval(timer); timer = null;
        if (n !== "hands") { close(); return; }
        if (typeof featureLevel === "function" && featureLevel() < LEVEL) { showLocked(LEVEL, "Рынок легенд", "Покупай музейные легенды у живых игроков и продавай свои"); showScreen("home"); return; }
        load();
        timer = setInterval(() => { if (!document.hidden && currentScreen === "hands" && !ad && $("sheet").classList.contains("hidden")) load(true); }, 60000);
    }
    return { onScreen, open, close, buySheet, buy, sell, ask, put, unsell, tab: t => { tab = t; if (D) { render(); window.scrollTo(0, 0); } },
        more: () => { page += PAGE; const y = window.scrollY; render(); window.scrollTo(0, y); },
        kind: k => { kind = k; page = PAGE; render(); }, sort: k => { sort = k; page = PAGE; render(); },
        mine: () => { tab = "mine"; showScreen("hands"); } };
})();
