// Война районов: обязательный выбор района, карта с командами, штурм и оборона, доход, вечерняя война.
window.War = (() => {
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const num = n => Math.round(Number(n) || 0).toLocaleString("ru-RU");
    const rub = n => `${num(n)} ₽`;
    const plural = (n, a, b, c) => { n = Math.abs(n) % 100; const k = n % 10; return n > 10 && n < 20 ? c : k > 1 && k < 5 ? b : k === 1 ? a : c; };
    const people = n => `${num(n)} ${plural(n, "человек", "человека", "человек")}`;
    const post = (url, body) => api(url, { method: "POST", body: JSON.stringify(body || {}) });
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };
    const calm = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
    const CITY = { "Санкт-Петербург": "Петербург", "Нижний Новгород": "Н. Новгород", "Ростов-на-Дону": "Ростов" };
    const cityName = c => CITY[c] || c || "";
    const AVA = ["#ff9f32", "#5b8def", "#3ccf7a", "#e04b6b", "#a66cf0", "#2bb6b0", "#d4a72c", "#e0703d"];
    const ava = r => `<span class="em-ava" style="--c:${AVA[Math.abs(Number(r.pid) || 0) % AVA.length]}">${esc(String(r.nick || "?").trim().charAt(0).toUpperCase())}${r.online ? `<i class="em-on"></i>` : ""}</span>`;
    const center = el => { if (!el) return [innerWidth / 2, innerHeight / 2]; const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const boom = (el, emoji, n = 16) => { if (window.Empire) Empire.burst(...center(el), { emoji, n }); };

    let B = null;          // коротко из /api/state
    let D = null;          // экран войны
    let K = null;          // экран выбора района
    let skew = 0;          // часы телефона могут врать — считаем по серверу
    let sel = null, city = "", rating = "city", live = null, busy = false;
    const now = () => Date.now() + skew;
    const sync = h => { if (h?.now) skew = new Date(h.now) - Date.now(); };

    // ---------- время ----------
    const two = v => String(v).padStart(2, "0");
    function clock(ms) {
        const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600);
        if (h >= 48) { const d = Math.ceil(h / 24); return `${d} ${plural(d, "день", "дня", "дней")}`; }
        return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
    }
    const isLive = h => !!h && now() >= new Date(h.starts_at) && now() < new Date(h.ends_at);
    const goal = h => new Date(isLive(h) ? h.ends_at : h.starts_at);
    let wasLive = null;
    setInterval(() => {
        document.querySelectorAll("[data-wr-until]").forEach(el => { el.textContent = clock(new Date(el.dataset.wrUntil) - now()); });
        const h = B && B.on && B.hour;
        if (!h) return;
        const on = isLive(h);
        if (wasLive !== null && on !== wasLive) {          // 20:00 или 21:00 наступило, пока игра открыта
            if (on) { toast("🔥 Война районов началась! Час сила от продаж вдвое больше", "success", 6000); hapt("heavy"); }
            strip(); badge();
            if (typeof currentScreen !== "undefined" && currentScreen === "season") load(false);
            if (!on && window.loadState) loadState().catch(() => {});
        }
        wasLive = on;
    }, 1000);

    // =================================================================
    // КАРТА
    // =================================================================
    // Длинное название — в две строки, чтобы не вылезало за район
    function lines(name) {
        if (name.length <= 11) return [name];
        const i = name.search(/[ -]/);
        return i > 0 ? [name.slice(0, name[i] === "-" ? i + 1 : i), name.slice(i + 1)] : [name];
    }
    const tagX = x => Math.max(38, Math.min(262, x.lx));       // подпись и флаг не вылезают за карту
    const flag = (color, free) => `<g class="wr-flag"><path d="M0,-7V-27" stroke="#0b0d12" stroke-width="3.4"/><path d="M0,-7V-27" stroke="#e9edf5" stroke-width="1.6"/>
        <path class="wr-cloth" d="M.6,-27 q5.4,-3 10.4,-.6 t10,-.4 v11.4 q-5,2.6 -10,.4 t-10.4,.6 z" ${free ? `fill="#2a2f3a" stroke="#6f7787" stroke-dasharray="2.4 2"` : `fill="${color}" stroke="#0b0d12"`} stroke-width="1"/></g>`;
    function power(x, y) {
        if (!x.power || !x.power.length) return "";
        const sum = x.power.reduce((a, p) => a + p.v, 0), W = 46;
        let at = -W / 2;
        const seg = x.power.map(p => { const w = p.v / sum * W, r = `<rect x="${at.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="4" fill="${p.color}"/>`; at += w; return r; }).join("");
        return `<rect x="${-W / 2 - 1.4}" y="${y - 1.4}" width="${W + 2.8}" height="6.8" rx="3.4" fill="rgba(8,10,14,.85)"/><g clip-path="url(#wr-bar)" >${seg}</g>`;
    }
    function arrows(d) {
        const at = Object.fromEntries(d.districts.map(x => [x.name, { lx: tagX(x), ly: x.ly }]));
        return (d.attacks || []).filter(a => at[a.from] && at[a.to]).slice(0, 6).map(a => {
            const p = at[a.from], q = at[a.to], dx = q.lx - p.lx, dy = q.ly - p.ly, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
            // встречные стрелки расходятся в стороны, чтобы не сливались
            const x1 = p.lx + ux * 26 - uy * 7, y1 = p.ly + uy * 24 + ux * 7, x2 = q.lx - ux * 30 - uy * 7, y2 = q.ly - uy * 28 + ux * 7;
            const cx = (x1 + x2) / 2 - uy * 17, cy = (y1 + y2) / 2 + ux * 17;
            const ang = Math.atan2(y2 - cy, x2 - cx) * 180 / Math.PI;
            return `<g class="wr-arr" style="--c:${a.color}"><path class="bg" d="M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}"/>
                <path class="fg" d="M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}"/>
                <path class="hd" d="M-3,-6 L7,0 L-3,6 Z" transform="translate(${x2.toFixed(1)},${y2.toFixed(1)}) rotate(${ang.toFixed(0)})"/></g>`;
        }).join("");
    }
    function mapSVG(d, o) {
        const hue = x => !x.open ? "#171a21" : o.pick ? x.color : x.holder ? x.holder_color : "url(#wr-free)";
        const shapes = d.districts.map((x, i) => `<path class="wr-d ${x.open ? "" : "shut"} ${!o.pick && x.open && !x.holder ? "free" : ""}" d="${x.path}" style="fill:${hue(x)};--k:${i}" onclick="War.${o.pick ? "choose" : "select"}(${i})"/>`).join("");
        const home = !o.pick && d.districts.find(x => x.home);
        const cur = d.districts[o.sel];
        const tags = d.districts.map((x, i) => {
            const n = lines(x.name), low = (n.length - 1) * 10;
            const mark = !o.pick && o.target === x.name ? `<text class="wr-aim" x="-13" y="-14">${x.home ? "🛡️" : "⚔️"}</text>` : "";
            return `<g class="wr-tag ${i === o.sel ? "sel" : ""} ${x.open ? "" : "shut"}" style="--k:${i}" transform="translate(${tagX(x)},${(x.ly + (x.open ? 6 : 2) - low / 2).toFixed(1)})" onclick="War.${o.pick ? "choose" : "select"}(${i})">
                ${x.open ? flag(o.pick ? x.color : x.holder_color, !o.pick && !x.holder) : `<text class="lk" y="-8">🔒</text>`}${mark}
                ${n.map((t, k) => `<text class="nm" y="${4 + k * 10}">${k === 0 && x.home ? "★ " : ""}${esc(t)}</text>`).join("")}
                ${x.open ? (o.pick || o.pre ? `<text class="sb" y="${15 + low}">${x.people ? `${x.people} чел.` : "пусто"}</text>` : `<g transform="translate(0,${low})">${power(x, 9)}</g>`) : ""}</g>`;
        }).join("");
        return `<svg viewBox="0 0 300 306" class="wr-map ${o.still ? "still" : ""}">
            <defs><pattern id="wr-free" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#242934"/><line x1="0" y1="0" x2="0" y2="7" stroke="#343b49" stroke-width="3"/></pattern>
                <clipPath id="wr-clip"><path d="${d.outline}"/></clipPath><clipPath id="wr-bar"><rect x="-23" y="9" width="46" height="4" rx="2"/></clipPath></defs>
            <path d="${d.outline}" class="wr-slab" transform="translate(0,10)"/><path d="${d.outline}" class="wr-slab b" transform="translate(0,5)"/>
            <path d="${d.outline}" class="wr-base"/>${shapes}
            <g clip-path="url(#wr-clip)" class="wr-city"><path d="${d.roads}" class="wr-roads"/><path d="${d.river}" class="wr-river"/><path d="${d.river}" class="wr-river2"/></g>
            <g class="wr-lines">${d.districts.map(x => `<path d="${x.path}"/>`).join("")}</g>
            ${home ? `<path d="${home.path}" class="wr-glow" style="--c:${home.color}"/><path d="${home.path}" class="wr-home"/>` : ""}
            ${cur ? `<path d="${cur.path}" class="wr-sel"/>` : `<path d="" class="wr-sel"/>`}
            ${ny() ? ny().mapDecor() : ""}${o.pick || o.pre ? "" : arrows(d)}${tags}</svg>`;
    }
    const shield = (color, icon, cls = "") => `<span class="wr-sh ${cls}" style="--c:${color}"><i>${icon}</i></span>`;
    // Новый год (newyear.js): ёлки на карте, гирлянда над ней, колпак на гербе. Выключен — пусто
    const ny = () => window.NewYear && NewYear.on && NewYear.mapDecor ? NewYear : null;
    const nyGar = (...a) => ny() ? ny().gar(...a) : "";
    const crest = (color, icon, cls) => ny() ? `<span class="ny-crest ${cls}">${shield(color, icon, cls)}${ny().hat()}</span>` : shield(color, icon, cls);

    // =================================================================
    // ВЫБОР РАЙОНА (обязательный) И СМЕНА
    // =================================================================
    let opening = false, waitT = null;
    function ask() {
        // сначала пролог, ник и город — район потом
        const hid = id => { const e = $(id); return !e || e.classList.contains("hidden"); };
        clearTimeout(waitT);
        if (opening || !hid("war-pick") || !B?.need) return;
        const body = document.body.classList;
        const wait = body.contains("locked") || body.contains("plg-on") || body.contains("maint-on") || !hid("nick-modal") || !hid("world-pick") || !hid("lvlpop")
            || (typeof gameState !== "undefined" && gameState && !gameState.nickname);
        if (wait) { waitT = setTimeout(ask, 1200); return; }
        openPick();
    }
    async function openPick(change = false) {
        if (opening) return;
        opening = true;
        try { K = await api("/api/war/pick"); } catch (e) { opening = false; if (change) toast(e.message, "error"); else waitT = setTimeout(ask, 5000); return; }
        opening = false;
        K.change = change; K.sel = null;
        const box = $("war-pick");
        const start = new Date(K.starts_at);
        box.innerHTML = `${nyGar(4, 11, 16, "wr-topgar")}<div class="wr-pick">
            ${change ? `<button class="wr-x" onclick="War.closePick()" aria-label="Закрыть">✕</button>` : ""}
            <small class="wr-kick">📍 ${esc(K.city)}</small>
            <h2>${change ? "Сменить район" : "Выбери свой район"}</h2>
            <p>Один район — одна команда. Держите его вместе, и каждый день он будет приносить деньги.</p>
            <div class="wr-board" id="wr-pmap">${mapSVG(K, { pick: true, sel: -1 })}</div>
            <div class="wr-opts" id="wr-opts">${K.districts.map((x, i) => x.open ? optHTML(x, i) : "").join("")}</div>
            <p class="wr-note">${K.on ? "" : `Война начнётся в понедельник, ${start.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" })}. Бонус района работает сразу. `}Сменить район можно раз в неделю.</p>
            <div class="wr-cta"><button class="primary-button full big" id="wr-go" disabled onclick="War.join()">Нажми на район</button></div>
        </div>`;
        box.classList.remove("hidden");
        box.scrollTop = 0;
    }
    function optHTML(x, i) {
        const cur = K.current === x.name;
        return `<button class="wr-opt" data-i="${i}" style="--c:${x.color};--k:${i}" onclick="War.choose(${i})">
            ${shield(x.color, x.perk.icon)}
            <span class="b"><b>${esc(x.name)}${x.bonus ? `<em>+${rub(x.bonus)}</em>` : ""}</b><span>${esc(x.perk.text)}</span>
            <small>${cur ? "твой район сейчас" : x.people ? `👥 ${people(x.people)}${x.online ? ` · <u>${x.online} в игре</u>` : ""}` : "👥 пока никого — будешь первым"}</small></span>
            <i class="r"></i></button>`;
    }
    function choose(i) {
        const x = K && K.districts[i];
        if (!x) return;
        hapt();
        if (!x.open) { toast(`🔒 «${x.name}» откроется, когда в городе будет ${x.opens_at} игроков. Сейчас ${K.people}`, "info", 4500); return; }
        K.sel = i;
        document.querySelectorAll("#wr-opts .wr-opt").forEach(b => {
            const me = Number(b.dataset.i) === i;
            b.classList.toggle("on", me);
            if (me) b.scrollIntoView({ block: "nearest", behavior: "smooth" });
        });
        const svg = document.querySelector("#wr-pmap .wr-map");
        if (svg) {
            svg.querySelector(".wr-sel").setAttribute("d", x.path);
            svg.querySelectorAll(".wr-tag").forEach((g, k) => g.classList.toggle("sel", k === i));
            svg.querySelectorAll(".wr-d").forEach((g, k) => g.classList.toggle("dim", k !== i));
        }
        const go = $("wr-go"), cur = K.current === x.name, wait = x.wait > 0;
        go.disabled = cur || wait;
        go.style.setProperty("--c", x.color);
        go.textContent = cur ? "Это твой район" : wait ? `Сменить можно через ${days(x.wait)}` : K.change ? `Перейти в «${x.name}»` : `Занять «${x.name}»`;
    }
    const days = s => { const d = Math.ceil(s / 86400); return `${d} ${plural(d, "день", "дня", "дней")}`; };
    async function join() {
        const x = K && K.districts[K.sel];
        if (!x || busy) return;
        if (K.change && !(await askConfirm(`Перейти в район «${x.name}»? Следующая смена — через ${K.move_days} дней.`))) return;
        busy = true; $("wr-go").disabled = true;
        try {
            const r = await post("/api/war/join", { district: x.name });
            haptic("success");
            closePick();
            if (r.war) { B = r.war; strip(); badge(); }
            welcome(x, r);
            if (window.loadState) loadState().catch(() => {});
            if (typeof currentScreen !== "undefined" && currentScreen === "season") { city = ""; sel = null; load(); }
        } catch (e) { toast(e.message, "error"); $("wr-go").disabled = false; }
        busy = false;
    }
    function closePick() { const b = $("war-pick"); b.classList.add("hidden"); b.innerHTML = ""; K = null; }

    // Большая карточка: «ты за район», «район взят»
    function card(color, icon, kick, title, rows, btn, emoji) {
        const el = document.createElement("div");
        el.className = "wr-card";
        el.innerHTML = `<div class="wr-card-in" style="--c:${color}"><div class="wr-rays"></div>${nyGar(3, 12, 16, "wr-cgar")}${crest(color, icon, "xl")}
            <small class="wr-kick">${kick}</small><h2>${title}</h2>
            <div class="wr-card-rows">${rows.filter(Boolean).map(r => `<div>${r}</div>`).join("")}</div>
            <button class="primary-button full big">${btn}</button></div>`;
        const close = () => { el.classList.add("out"); setTimeout(() => el.remove(), 260); };
        el.onclick = e => { if (e.target === el || e.target.closest("button")) close(); };
        document.body.appendChild(el);
        setTimeout(() => boom(el.querySelector(".wr-sh"), emoji, 26), 260);
    }
    function welcome(x, r) {
        const n = r.war?.people || 1;
        card(x.color, x.perk.icon, "ТВОЙ РАЙОН", `«${esc(x.name)}»`, [
            n > 1 ? `👥 В команде ${people(n)}` : "👥 Ты здесь первый — зови своих",
            `${x.perk.icon} ${esc(x.perk.text)}`,
            r.bonus ? `💰 Подъёмные: +${rub(r.bonus)}` : "",
            "🤝 Продавай машины — каждая продажа усиливает район",
        ], "Погнали", ["🏳️", "🎉", "✨"]);
    }

    // =================================================================
    // ЭКРАН ВОЙНЫ
    // =================================================================
    const on = () => !!((B && B.on) || (D && D.on));
    // До старта на экране две вкладки: новая карта команд и первый сезон, который ещё доигрывают
    let tab = "war";
    const old = () => tab === "old" && !on();
    function open() {
        sel = null; city = "";
        if (old()) return openOld();
        load(); startLive();
    }
    function openOld() { stop(); if (window.Empire) Empire.oldSeason(); }
    function setTab(t) {
        if (tab === t) return;
        tab = t; hapt();
        if (window.Empire) Empire.oldStop();
        window.scrollTo(0, 0);
        open();
    }
    const tabsHTML = days => `<div class="em-seg wr-tabs"><button class="${tab === "war" ? "on" : ""}" onclick="War.tab('war')">⚔️ Война районов</button>
        <button class="${tab === "old" ? "on" : ""}" onclick="War.tab('old')">🏁 Сезон 1${days ? ` · ${days} ${plural(days, "день", "дня", "дней")}` : ""}</button></div>`;
    function startLive() {
        clearInterval(live);
        live = setInterval(() => {
            if (gameAsleep() || currentScreen !== "season" || document.querySelector(".em-modal.on, .wr-card") || !$("war-pick").classList.contains("hidden")) return;
            load(false);
        }, 30000);
    }
    function stop() { clearInterval(live); }

    async function load(anim = true) {
        const box = $("season-body");
        if (!D || !box.querySelector(".wr")) box.innerHTML = `<p class="muted">Загружаем карту войны…</p>`;
        let d;
        try { d = await api(`/api/war?city=${encodeURIComponent(city || "")}`); }
        catch (e) { if (anim) box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        if (typeof currentScreen !== "undefined" && currentScreen !== "season") return;
        if (!d.on && tab === "old") return;              // пока грузилось, ушли на вкладку первого сезона
        D = d; city = d.city; sync(d.hour);
        if (B) B.on = d.on;
        if (B) { B.hour = d.hour; if (d.me) B.ready = d.me.ready; strip(); badge(); }
        if (!d.districts.some(x => x.name === sel)) sel = (d.districts.find(x => x.home) || d.districts[0]).name;
        const y = window.scrollY;
        box.innerHTML = !d.on ? preHTML(anim) : `<div class="wr">${heroHTML()}${duoHTML()}
            ${citiesHTML()}
            <div class="wr-board" id="wr-map">${nyGar(3, 9, 15, "wr-gar")}${mapSVG(d, { sel: d.districts.findIndex(x => x.name === sel), target: d.me && d.me.city === d.city ? d.me.target : null, still: !anim })}
                <div class="wr-legend">${d.legend.map(l => `<span class="${l.me ? "me" : ""}"><i style="background:${l.color}"></i>${esc(l.team)} · ${l.held}</span>`).join("")}</div></div>
            <div id="wr-panel">${panelHTML()}</div>
            ${feedHTML()}${crewHTML()}${ratingHTML()}${prizesHTML()}${rulesHTML()}${footHTML()}</div>`;
        const w = box.querySelector(".wr"), chips = w.querySelector(".wr-cities"), chip = chips.querySelector(".on");
        if (chip) chips.scrollLeft = chip.offsetLeft - (chips.clientWidth - chip.offsetWidth) / 2;
        if (anim && !calm()) { [...w.children].forEach((c, i) => c.style.setProperty("--i", Math.min(i, 12))); w.classList.add("in"); setTimeout(() => w.classList.remove("in"), 2200); }
        if (!anim) window.scrollTo(0, y);
    }

    // ---------- до старта: своя команда, карта и отсчёт ----------
    const startDay = () => new Date(D.starts_at).toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Moscow" });
    function preHTML(anim) {
        const m = D.me, c = D.cfg;
        const hero = !m ? `<div class="wr-hero" style="--c:#8a96a8"><small class="wr-kick">Старт: ${startDay()}</small><h2>Война районов</h2><p>Выбери район, чтобы вступить в команду.</p>
                <button class="primary-button full" onclick="War.openPick()">Выбрать район</button></div>`
            : `<div class="wr-hero" style="--c:${m.color}"><small class="wr-kick">Старт: ${startDay()}</small>
                <div class="wr-hero-h">${crest(m.color, m.perk.icon, "lg")}<div><h2>${esc(m.district)}</h2><small>${esc(cityName(m.city))} · ${people(m.people)}${m.online ? ` · <u>${m.online} в игре</u>` : ""}</small></div></div>
                <div class="wr-perk">${m.perk.icon} ${esc(m.perk.short)}<em>уже работает</em></div></div>`;
        return `<div class="wr wr-pre">${tabsHTML(D.days_left)}${hero}
            <div class="wr-duo"><div class="wr-duo-i"><small>⏳ До старта войны</small><b data-wr-until="${D.starts_at}">${clock(new Date(D.starts_at) - now())}</b><span>собирай команду</span></div>
                <div class="wr-duo-i"><small>💰 Доход района</small><b>${rub(c.income)}</b><span>в день каждому, кто продаёт</span></div></div>
            ${citiesHTML()}
            <div class="wr-board" id="wr-map">${nyGar(3, 9, 15, "wr-gar")}${mapSVG(D, { pre: true, sel: D.districts.findIndex(x => x.name === sel), still: !anim })}
                <div class="wr-legend">${D.legend.map(l => `<span class="${l.me ? "me" : ""}"><i style="background:${l.color}"></i>${esc(l.team)} · ${l.people}</span>`).join("")}</div></div>
            <div id="wr-panel">${panelHTML()}</div>
            ${crewHTML()}${rulesHTML()}${prizesHTML()}${footHTML()}</div>`;
    }
    const citiesHTML = () => `<div class="em-chips wr-cities">${D.cities.slice().sort((a, b) => b.home - a.home).map(c => `<button class="${c.name === D.city ? "on" : ""}" onclick="War.town('${esc(c.name)}')">${c.home ? "★ " : ""}${esc(cityName(c.name))}${D.on && c.taken ? ` <i>⚔️${c.taken}</i>` : ""}</button>`).join("")}</div>`;

    const WHY = { small: "вас мало", lost: "ваш район захвачен", many: "у вас несколько районов" };
    function heroHTML() {
        const m = D.me;
        const kick = `СЕЗОН ${D.season} · ещё ${D.days_left} ${plural(D.days_left, "день", "дня", "дней")}`;
        if (!m) return `<div class="wr-hero" style="--c:#8a96a8"><small class="wr-kick">${kick}</small><h2>Война районов</h2><p>Выбери район, чтобы вступить в команду.</p>
            <button class="primary-button full" onclick="War.openPick()">Выбрать район</button></div>`;
        return `<div class="wr-hero" style="--c:${m.color}">
            <small class="wr-kick">${kick}</small>
            <div class="wr-hero-h">${crest(m.color, m.perk.icon, "lg")}<div><h2>${esc(m.district)}</h2><small>${esc(cityName(m.city))} · ${people(m.people)}${m.online ? ` · <u>${m.online} в игре</u>` : ""}</small></div>
                <div class="wr-held"><b>${m.held}<small>/${m.opened}</small></b><small>${plural(m.held, "район", "района", "районов")}</small></div></div>
            <div class="wr-perk ${m.perk_on ? "" : "off"}">${m.perk.icon} ${esc(m.perk.short)}<em>${m.perk_on ? "работает" : "не работает"}</em></div>
            ${m.perk_on ? "" : `<div class="wr-alarm">🚨 ${m.holder ? `Район захватила команда «${esc(m.holder)}»` : "Район пока ничей"}. ${m.target === m.district ? "Твои продажи его отбивают" : "Верни удар на свой район — нажми на него на карте"}</div>`}</div>`;
    }

    // Две карточки рядом: деньги и вечерняя война
    function duoHTML() {
        const m = D.me, h = D.hour, l = isLive(h);
        const war = `<div class="wr-duo-i hour ${l ? "live" : ""}"><small>${l ? "🔥 Война идёт" : `⚔️ Война в ${h.label}`}</small><b data-wr-until="${goal(h).toISOString()}">${clock(goal(h) - now())}</b>
            <span>${l ? "сила продаж ×2" : "целый час сила ×2"}</span></div>`;
        if (!m) return `<div class="wr-duo one">${war}</div>`;
        const cash = m.ready ? `<div class="wr-duo-i cash ready"><small>💰 Доход района${m.ready_days > 1 ? ` · ${m.ready_days} ${plural(m.ready_days, "день", "дня", "дней")}` : ""}</small><b>${rub(m.ready)}</b>
                <button class="primary-button em-claim" id="wr-claim" onclick="War.claim()">Забрать</button></div>`
            : `<div class="wr-duo-i cash"><small>💰 Доход в полночь</small><b>${rub(m.tonight)}</b>
                <span class="${m.today && m.tonight ? "ok" : ""}">${!m.tonight ? "сначала отбейте район" : m.today ? "✅ ты в доле" : "продай хоть одну машину"}</span></div>`;
        return `<div class="wr-duo">${cash}${war}</div>`;
    }

    function panelHTML() {
        const x = D.districts.find(v => v.name === sel), m = D.me;
        if (!x) return "";
        const ours = m && m.city === D.city;
        if (!x.open) return `<div class="wr-pan shut"><div class="wr-pan-h"><b>🔒 ${esc(x.name)}</b><em>закрыт</em></div>
            <p>Откроется, когда в городе будет ${x.opens_at} игроков. Сейчас ${D.people}.</p><div class="wr-bar"><i style="width:${Math.min(100, D.people / x.opens_at * 100)}%"></i></div></div>`;
        if (!D.on) return `<div class="wr-pan" style="--c:${x.color}"><div class="wr-pan-h"><b>${esc(x.name)}</b><em class="${x.home ? "c" : ""}">${x.home ? "наш район" : x.people ? "соседи" : "пусто"}</em></div>
            <small class="wr-pan-p">${x.perk.icon} ${esc(x.perk.text)} · ${people(x.people)}</small>
            <p>${x.home ? "Чем больше своих к старту, тем сильнее район." : ours ? "Со старта войны сюда можно нападать: продавай машины и забирай район." : m ? `Ты за «${esc(m.district)}», ${esc(cityName(m.city))} — здесь можно только смотреть` : "Выбери район, чтобы вступить в команду."}</p>
            ${x.home ? `<button class="primary-button full" onclick="War.invite()">👥 Позвать друга в команду</button>` : ""}</div>`;
        const chip = !x.holder ? `<em>ничей</em>` : x.holder === x.name ? `<em style="--c:${x.color}" class="c">${x.home ? "наш район" : "держат свои"}</em>`
            : `<em style="--c:${x.holder_color}" class="c">${x.mine ? "взяли мы" : `захватил «${esc(x.holder)}»`}</em>`;
        const top = Math.max(1, ...x.power.map(p => p.v));
        const bars = x.power.length ? x.power.map(p => `<div class="wr-pow ${p.me ? "me" : ""}"><span>${esc(p.team)}</span><i><u style="width:${p.v / top * 100}%;background:${p.color}"></u></i><b>${num(p.v)}</b></div>`).join("")
            : `<p class="muted">Силы здесь пока ни у кого нет</p>`;
        let text = "", btn = "";
        if (ours) {
            const k = 1 + m.boost.reduce((a, b) => a + b.pct, 0) / 100, per = 12 * k * (isLive(D.hour) ? 2 : 1), n = Math.max(1, Math.ceil(x.need / per));
            const deals = `примерно ${n} ${plural(n, "продажа", "продажи", "продаж")}`;
            const aim = m.target === x.name;
            if (x.home) {
                text = x.mine ? (x.rival ? `Запас — ${num(x.margin)} силы. Ближе всех «${esc(x.rival)}»` : "Спокойно: на район никто не нападает") : `Чтобы отбить: ещё ${num(x.need)} силы, ${deals}`;
                btn = aim ? `<div class="wr-aimed">🛡️ Твои продажи ${x.mine ? "защищают" : "отбивают"} свой район</div>` : `<button class="primary-button full" onclick="War.target('${esc(x.name)}')">🛡️ ${x.mine ? "Вернуться на защиту" : "Отбивать свой район"}</button>`;
            } else {
                text = x.mine ? (x.margin != null ? `Район наш, запас — ${num(x.margin)} силы. Каждую ночь сила тает, подкрепляйте` : "Район наш. Каждую ночь сила тает, подкрепляйте") : `Чтобы взять: ещё ${num(x.need)} силы, ${deals}`;
                btn = aim ? `<div class="wr-aimed atk">${x.mine ? "🛡️ Твои продажи удерживают этот район" : "⚔️ Твои продажи бьют по этому району"}</div>`
                    : `<button class="wr-atk" onclick="War.target('${esc(x.name)}')">${x.mine ? "🛡️ Удерживать" : "⚔️ Напасть на район"}</button>`;
            }
            if (m.boost.length) text += m.boost.map(b => `<span class="wr-k ${b.pct > 0 ? "up" : "down"}">${b.pct > 0 ? "+" : "−"}${Math.abs(b.pct)}% к силе: ${WHY[b.why]}</span>`).join("");
        } else if (m) text = `Ты за «${esc(m.district)}», ${esc(cityName(m.city))} — здесь можно только смотреть`;
        return `<div class="wr-pan" style="--c:${x.color}"><div class="wr-pan-h"><b>${esc(x.name)}</b>${chip}</div>
            <small class="wr-pan-p">${x.perk.icon} ${esc(x.perk.text)} · ${people(x.people)}${x.aimed ? ` · ⚔️ нападают ${x.aimed}` : ""}</small>
            ${bars}${text ? `<p>${text}</p>` : ""}${btn}</div>`;
    }

    function feedHTML() {
        if (!D.events.length) return "";
        const t = s => new Date(s).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
        const row = e => {
            const by = e.nick ? ` · решающая продажа — ${esc(e.nick)}` : "";
            const txt = !e.team ? `«${esc(e.district)}» снова ничей` : e.team === e.district ? `«${esc(e.district)}» отбили свои` : `«${esc(e.team)}» взял район «${esc(e.district)}»`;
            return `<div><i style="background:${e.color}"></i><span><b>${txt}</b><small>${t(e.at)}${by}</small></span></div>`;
        };
        return `<div class="tk-sec"><b>📰 Что произошло</b><small>${esc(cityName(D.city))}</small></div><div class="wr-feed">${D.events.slice(0, 4).map(row).join("")}</div>`;
    }

    function crewHTML() {
        const m = D.me;
        if (!m || !D.crew || D.city !== m.city) return "";
        return `<div class="tk-sec"><b>👥 Команда «${esc(m.district)}»</b><small>${people(m.people)}</small></div>
            <div class="em-list">${D.crew.map((r, i) => `<button class="em-row ${r.me ? "me" : ""}" style="--r:${i}" onclick="Empire.card(${r.pid})"><span class="em-rank">${r.rank}</span>${ava(r)}
                <div><b>${esc(r.nick)}${r.me ? " <i>· ты</i>" : ""}</b><small>${!D.on ? `${r.level} ур.` : r.today ? `сегодня продаж: ${r.today}` : "сегодня ещё не продавал"}${D.on && r.attack ? ` · ⚔️ ${esc(r.attack)}` : ""}</small></div>${D.on ? `<em>${num(r.points)} <small>очк.</small></em>` : ""}</button>`).join("")}</div>
            ${D.on ? `<button class="secondary-button full wr-inv" onclick="War.invite()">👥 Позвать друга в команду</button>` : ""}`;
    }

    function ratingHTML() {
        const c = rating === "city";
        const rows = c ? D.top.map((r, i) => `<button class="em-row ${r.me ? "me" : ""}" style="--r:${i}" onclick="Empire.card(${r.pid})"><span class="em-rank">${r.rank}</span>${ava(r)}
                <div><b>${esc(r.nick)}${r.crown ? ` <span class="em-crown">👑</span>` : ""}${r.me ? " <i>· ты</i>" : ""}</b><small>${r.level} ур.</small></div><em>${num(r.points)} <small>очк.</small></em></button>`).join("")
            : D.teams.map((r, i) => `<div class="em-row ${r.me ? "me" : ""}" style="--r:${i}"><span class="em-rank">${r.rank}</span><span class="wr-dot" style="background:${r.color}"></span>
                <div><b>${esc(r.team)}${r.me ? " <i>· твоя</i>" : ""}</b><small>${esc(cityName(r.city))} · продавали ${r.people}</small></div><em>${num(r.points)} <small>очк.</small></em></div>`).join("");
        return `<div id="wr-rate"><div class="em-seg wr-seg"><button class="${c ? "on" : ""}" onclick="War.rate('city')">🏙️ Топ города</button><button class="${c ? "" : "on"}" onclick="War.rate('teams')">🇷🇺 Команды страны</button></div>
            <div class="em-list">${rows || `<div class="em-none">Пока никто не продавал. Стань первым!</div>`}</div></div>`;
    }

    function prizesHTML() {
        const c = D.cfg, p = c.city_prizes.map(v => `${num(v / 1e6)} млн`);
        return `<div class="tk-sec"><b>🎁 Призы сезона</b><small>каждый понедельник</small></div>
            <div class="em-rewards"><div><b>🥇🥈🥉 Топ-3 игрока города</b><small>${p.join(" · ")} ₽, первому ещё легенда в музей и корона 👑</small></div>
            <div><b>🏳️ Районы команды</b><small>${rub(c.district_prize)} каждому за каждый район</small></div>
            <div><b>🏆 Лучшая команда страны</b><small>${rub(c.country_prize)} каждому</small></div>
            <div class="muted"><small>Призы команды — тем, кто набрал от ${c.prize_min} очков</small></div></div>`;
    }

    function rulesHTML() {
        const c = D.cfg;
        const r = [["🤝", `Продал машину — район стал сильнее. 10 очков за сделку и ещё до 40 за прибыль, первая продажа дня +${c.first}`],
            ["⚔️", "Очки защищают свой район или бьют по соседнему — выбираешь на карте"],
            ["🏳️", `Районом владеет команда, у которой там больше силы. Чужой район — от ${c.hold_min} силы`],
            ["🌙", "Каждую ночь сила тает на треть, поэтому лидера всегда можно догнать"],
            ["💰", `В полночь каждый, кто за день продал машину, получает ${rub(c.income)} за район, максимум за ${c.income_max}`],
            ["⚖️", `Вас мало — до +${c.small_pct}% к силе. Держите много районов — до −${c.many_pct}%. После ${c.tired}-й продажи за день очки вдвое меньше`],
            ["🏗️", `Новые районы открываются, когда в городе становится больше игроков`]];
        return `<div class="em-howto wr-rules"><b>Как это работает</b>${r.map(([i, t]) => `<div><span>${i}</span><p>${t}</p></div>`).join("")}</div>`;
    }

    function footHTML() {
        const m = D.me;
        if (!m) return "";
        return `<div class="wr-foot"><button class="wr-sw ${m.notify ? "on" : ""}" onclick="War.notify(${!m.notify})"><span>🔔 Напоминания бота о войне</span><i></i></button>
            <button class="wr-move" onclick="War.openPick(true)">🔁 Сменить район${m.move_left ? `<small>через ${days(m.move_left)}</small>` : ""}</button></div>`;
    }

    // ---------- действия ----------
    function select(i) {
        const x = D && D.districts[i];
        if (!x) return;
        sel = x.name; hapt();
        const svg = document.querySelector("#wr-map .wr-map");
        if (svg) { svg.querySelector(".wr-sel").setAttribute("d", x.path); svg.querySelectorAll(".wr-tag").forEach((g, k) => g.classList.toggle("sel", k === i)); }
        const p = $("wr-panel");
        p.innerHTML = panelHTML(); p.classList.remove("em-swap"); void p.offsetWidth; p.classList.add("em-swap");
    }
    function town(c) { city = c; sel = null; hapt(); load(); }
    function rate(k) { rating = k; hapt(); $("wr-rate").outerHTML = ratingHTML(); }
    async function target(name) {
        if (busy) return;
        busy = true;
        try {
            const r = await post("/api/war/target", { district: name });
            haptic("success"); boom($("wr-panel"), name === D.me.district ? ["🛡️", "✨"] : ["⚔️", "💥"], 14);
            toast(r.message, "success", 4000);
            await load(false);
        } catch (e) { toast(e.message, "error"); }
        busy = false;
    }
    async function claim() {
        if (busy) return;
        busy = true;
        const at = $("wr-claim");
        try {
            const r = await post("/api/war/claim");
            haptic("success"); boom(at, ["💵", "💰", "✨"], 24);
            toast(r.message, "success", 4000);
            await load(false);
            if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
        busy = false;
    }
    async function notify(v) {
        try { await post("/api/war/notify", { on: v }); D.me.notify = v; hapt(); document.querySelector(".wr-sw").outerHTML = footHTML().match(/<button class="wr-sw[\s\S]*?<\/button>/)[0]; }
        catch (e) { toast(e.message, "error"); }
    }
    async function invite() {
        try {
            const r = await api("/api/referrals"), m = D?.me;
            const text = `Я держу район «${m.district}» в «Перекупе» 🚗 Заходи за нас: город ${m.city}, район «${m.district}» 👇`;
            const url = `https://t.me/share/url?url=${encodeURIComponent(r.link)}&text=${encodeURIComponent(text)}`;
            const wa = window.Telegram?.WebApp;
            if (wa?.openTelegramLink) wa.openTelegramLink(url); else window.open(url, "_blank");
        } catch (e) { toast(e.message, "error"); }
    }

    // После продажи: сколько силы ушло району; взяли район — праздник
    function onDeal(w) {
        if (!w) return;
        const x2 = w.live ? " (×2)" : "", first = w.first ? ", первая за день" : "";
        setTimeout(() => {
            if (w.taken) {
                const own = !w.attack;
                card(w.color, own ? "🛡️" : "⚔️", own ? "РАЙОН ОТБИТ" : "РАЙОН ВЗЯТ", `«${esc(w.district)}»`, [
                    own ? "🛡️ Бонус района снова работает" : `⚔️ Теперь у команды ${w.held} ${plural(w.held, "район", "района", "районов")}`,
                    `💰 Доход — ${rub(w.income)} в день каждому, кто продаёт`, "🤝 Решающая продажа — твоя"], "Так держать", ["⚔️", "🎉", "🏳️"]);
                haptic("success");
            } else toast(w.attack ? `⚔️ Штурм «${w.district}»: +${w.power} силы${x2}${first}. ${w.need ? `Ещё ${w.need} — и район ваш` : "Район держится за вами"}`
                : `🛡️ «${w.district}»: +${w.power} силы${x2}${first}${w.need ? `. Ещё ${w.need} — и отобьёте` : ""}`, "success", 5000);
        }, 1300);
    }

    // =================================================================
    // ГЛАВНОЕ МЕНЮ: полоска и значок
    // =================================================================
    function applyState(st) {
        const w = st && st.empire && st.empire.war;
        if (!w) return;
        B = w;
        sync(w.hour);
        if (w.hour && wasLive === null) wasLive = isLive(w.hour);
        strip(); badge();
        if (w.need) ask();
    }
    function strip() {
        const el = $("menu-war");
        if (!el || !B) return;
        const box = $("menu-online");
        let ic = "", text = "", sub = "", right = "", cls = "";
        const d = B.district ? `«${esc(B.district)}»` : "";
        if (!B.district) { el.classList.add("hidden"); return; }
        if (!B.on) { ic = "swords"; text = "Война районов"; sub = "Начнётся через"; right = `<em data-wr-until="${B.starts_at}">${clock(new Date(B.starts_at) - now())}</em>`; }
        else if (isLive(B.hour)) { ic = "flame"; cls = "live"; text = "Война районов идёт"; sub = "Сила твоих продаж ×2"; right = `<em data-wr-until="${B.hour.ends_at}">${clock(new Date(B.hour.ends_at) - now())}</em>`; }
        else if (B.ready) { ic = "coin"; cls = "cash"; text = "Доход района"; sub = "Деньги ждут тебя"; right = `<em>${rub(B.ready)}</em>`; }
        else if (B.lost) { ic = "alert"; cls = "bad"; text = B.holder ? `Район ${d} захвачен` : `Район ${d} пока ничей`; sub = B.holder ? "Продавай там и отбей его" : "Займи его первым"; right = "<em>›</em>"; }
        else if (B.threat) { ic = "alert"; cls = "bad"; text = `Район ${d} под ударом`; sub = `Наступает «${esc(B.threat)}»`; right = "<em>›</em>"; }
        else if (goal(B.hour) - now() < 3 * 3600e3) { ic = "swords"; text = `Война районов в ${B.hour.label}`; sub = "Час, когда сила продаж ×2"; right = `<em data-wr-until="${B.hour.starts_at}">${clock(new Date(B.hour.starts_at) - now())}</em>`; }
        else { ic = "flag"; text = B.sold_today ? `Твой район ${d}` : "Продай сегодня машину"; sub = B.sold_today ? `Районов в руках ${B.held} из ${B.total}` : "Ночью придёт доход района"; right = B.sold_today ? "<em>›</em>" : `<em>+${rub(B.tonight)}</em>`; }
        el.className = `mm-card menu-war ${cls}${box && box.classList.contains("ul-hide") ? " hidden" : ""}`;
        el.style.setProperty("--c", B.color || "#8a96a8");
        const html = Menu.card(ic, text, sub, right);
        const key = ic + text + sub + right.replace(/>[\d:]+</, "><");
        if (el.dataset.k !== key) { el.dataset.k = key; el.innerHTML = html; }
    }
    function badge() {
        const el = $("mo-season");
        if (!el || !B || !B.on || !B.district) return;
        el.textContent = isLive(B.hour) ? "×2" : B.ready ? "💰" : B.lost ? "!" : `🏳️${B.held}`;
        el.classList.remove("hidden");
        el.classList.toggle("mo-hot", isLive(B.hour) || B.lost);
    }
    return { applyState, on, open, stop, tab: setTab, tabsHTML, get old() { return old(); }, nyMap: () => ny() ? ny().mapDecor() : "", nyGar, openPick, closePick, choose, join, select, town, rate, target, claim, notify, invite, onDeal,
        get brief() { return B; }, _card: card };
})();
