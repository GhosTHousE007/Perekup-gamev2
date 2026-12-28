// --------------------------------------------------
// АВТОРЫНОК: лента, поиск, фильтры, карточка объявления
// --------------------------------------------------
(function () {
    const SEG = [
        { k: "s1", t: "До 300 тыс.", n: "Вёдра", s: "до 300к" },
        { k: "s2", t: "300 тыс. – 1 млн", n: "Бюджет", s: "300к–1М" },
        { k: "s3", t: "1 – 3 млн", n: "Средний", s: "1–3М" },
        { k: "s4", t: "3 – 10 млн", n: "Премиум", s: "3–10М" },
        { k: "s5", t: "10 – 50 млн", n: "Люкс", s: "10–50М" },
        { k: "s6", t: "50 – 100 млн", n: "Суперкары", s: "50–100М" },
        { k: "s7", t: "100 – 300 млн", n: "Гиперкары", s: "100–300М" },
        { k: "s8", t: "300 млн – 1 млрд", n: "Шедевры", s: "300М–1Б" }
    ];
    const SORTS = [["date", "По дате"], ["cheap", "Сначала дешевле"], ["expensive", "Сначала дороже"], ["mileage", "Пробег меньше"], ["year", "Год новее"]];
    const POP = ["Lada", "ВАЗ", "Toyota", "BMW", "Mercedes-Benz", "Kia", "Hyundai", "Volkswagen", "Audi", "Nissan", "Porsche", "Lamborghini", "Ferrari"];
    const BADGE = { deal: ["g", "Ниже рынка"], urgent: ["r", "Срочно"], haggle: ["o", "Торг"], wreck: ["r", "💥 Битая"], nostart: ["r", "🚫 Не заводится"], legend: ["o", "🏛️ Легенда музея"] };
    const wreckHTML = w => !w ? "" : `
        <div class="mk-wreck">
            <div class="mk-wreck-h"><b>💥 Битая — ${esc(w.title)}</b><span>Детали на восстановление ≈ ${rub(w.parts_cost)}</span></div>
            ${w.parts.map(p => `<div class="mk-wreck-r ${p.missing ? "miss" : ""}"><span>${p.icon} ${esc(p.title)}</span><em>${p.missing ? "нет детали" : "разбито"}</em></div>`).join("")}
            <small>Детали покупаются в магазине и ставятся в мастерской. Восстановишь — машина будет стоить как целая.</small>
        </div>`;
    const BG = [["#2b3440", "#556273"], ["#33302b", "#6b6257"], ["#24323a", "#4c6a75"], ["#30333a", "#6a7180"], ["#2e2a33", "#5e5669"]];
    const LEGACY_COLORS = ["#c4c8ce", "#24272d", "#e9e9e6", "#a8232b", "#1f4f8f", "#5b616b", "#2f5b49", "#b39b76"];
    const BODY_RU = { sedan: "седан", hatch: "хэтчбек", wagon: "универсал", suv: "внедорожник", coupe: "купе", van: "минивэн", pickup: "пикап" };

    const blank = () => ({ brand: [], model: [], seg: "", pmin: "", pmax: "", ymin: "", ymax: "", kmax: "", cond: [], box: "", deal: false, city: [] });
    let F = blank(), D = blank(), Q = "", sort = "date";
    let items = [], total = 0, loading = false, meta = null, favs = new Set();
    let pollTimer = null, tickTimer = null, newestId = 0, brandDirect = false;
    let hist = [];

    try {
        const saved = JSON.parse(localStorage.getItem("mk-state") || "null");
        if (saved) { F = { ...blank(), ...saved.F }; Q = saved.Q || ""; sort = saved.sort || "date"; hist = saved.hist || []; }
    } catch (e) {}
    const save = () => { try { localStorage.setItem("mk-state", JSON.stringify({ F, Q, sort, hist: hist.slice(0, 8) })); } catch (e) {} };

    const $ = id => document.getElementById(id);
    const esc = v => (typeof safe === "function" ? safe(v) : String(v ?? ""));
    const rub = n => Math.round(Number(n || 0)).toLocaleString("ru-RU") + " ₽";
    const kms = n => Number(n || 0).toLocaleString("ru-RU") + " км";
    const clean = m => String(m || "").replace(/[«»]/g, '"');
    const short = n => { n = +n; return n >= 1e6 ? (n / 1e6).toLocaleString("ru-RU") + " млн" : n >= 1e3 ? (n / 1e3).toLocaleString("ru-RU") + " тыс." : String(n); };
    const plural = (n, a, b, c) => { n = Math.abs(n) % 100; const m = n % 10; return n > 10 && n < 20 ? c : m > 1 && m < 5 ? b : m === 1 ? a : c; };
    const hash = s => { let h = 0; s = String(s); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
    const LOGO = b => {
        const m = { "Mercedes-Benz": "MB", "Mercedes-AMG": "AMG", "Volkswagen": "VW", "Land Rover": "LR", "Rolls-Royce": "RR", "Lamborghini": "Lambo", "Aston Martin": "AM", "Alfa Romeo": "Alfa", "Москвич": "АЗЛК" }[b];
        if (m) return m;
        if (b.length <= 4) return esc(b.toUpperCase());
        if (b.length <= 7) return `<span style="font-size:10.5px">${esc(b.toUpperCase())}</span>`;
        return esc(b.split(/[\s-]/).map(w => w[0]).join("").toUpperCase());
    };

    // Время в игре: 1 реальная минута = 1 игровой час.
    function ago(iso) {
        if (!iso) return "";
        const now = typeof gameNowDate === "function" ? gameNowDate() : new Date();
        const then = typeof toGameDate === "function" ? toGameDate(iso) : new Date(iso);
        const s = Math.max(0, (now.getTime() - then.getTime()) / 1000);
        if (s < 60) return "только что";
        const m = Math.floor(s / 60);
        if (m < 60) return `${m} ${plural(m, "минуту", "минуты", "минут")} назад`;
        const h = Math.floor(m / 60);
        if (h < 24) return `${h} ${plural(h, "час", "часа", "часов")} назад`;
        const d = Math.floor(h / 24);
        if (d === 1) return "вчера";
        if (d < 7) return `${d} ${plural(d, "день", "дня", "дней")} назад`;
        const w = Math.floor(d / 7);
        if (d < 30) return `${w} ${plural(w, "неделю", "недели", "недель")} назад`;
        const mo = Math.floor(d / 30);
        return `${mo} ${plural(mo, "месяц", "месяца", "месяцев")} назад`;
    }

    // ---------- силуэт вместо фото ----------
    const SIL = {
        sedan: "M8 60 C8 50 14 46 26 44 L52 41 C62 30 72 24 92 23 L128 23 C144 23 156 32 168 41 L196 45 C208 47 214 52 214 60 L214 66 L8 66 Z",
        hatch: "M10 60 C10 50 16 46 28 44 L56 40 C66 28 78 20 104 20 L150 20 C164 20 176 28 186 40 L200 44 C208 47 212 52 212 60 L212 66 L10 66 Z",
        wagon: "M8 60 C8 50 14 46 26 44 L52 41 C62 30 72 22 96 22 L184 22 C194 22 200 30 204 40 C210 46 214 52 214 60 L214 66 L8 66 Z",
        suv: "M10 60 C10 46 14 40 26 38 L50 35 C60 22 70 14 92 14 L176 14 C188 14 196 22 202 34 C210 40 214 46 214 58 L214 66 L10 66 Z",
        coupe: "M6 60 C6 52 12 48 26 46 L62 42 C76 32 92 27 112 27 L136 27 C152 27 166 36 178 44 L202 48 C212 50 216 54 216 60 L216 66 L6 66 Z",
        van: "M10 62 L10 36 C10 24 20 12 40 10 L196 10 C206 10 212 16 212 26 L212 66 L10 66 Z",
        pickup: "M8 60 C8 48 14 42 26 40 L48 36 C56 22 66 16 84 16 L124 16 C130 16 134 20 134 26 L134 38 L210 38 C212 38 214 40 214 44 L214 66 L8 66 Z"
    };
    const WIN = {
        sedan: "M60 41 C68 32 78 28 94 28 L126 28 C138 28 148 34 158 41 Z",
        hatch: "M64 40 C72 30 82 25 104 25 L148 25 C160 25 170 31 178 40 Z",
        wagon: "M60 41 C68 32 78 27 98 27 L182 27 C190 27 194 33 196 40 Z",
        suv: "M58 35 C66 25 76 19 94 19 L172 19 C182 19 188 25 192 33 Z",
        coupe: "M72 42 C82 35 94 31 112 31 L134 31 C146 31 156 36 166 43 Z",
        van: "M24 34 C26 24 32 16 44 16 L200 16 L200 34 Z",
        pickup: "M56 36 C62 26 70 21 86 21 L122 21 C126 21 128 24 128 28 L128 36 Z"
    };
    function carSVG(color, bt) {
        bt = SIL[bt] ? bt : "sedan";
        const dark = /26282d|24272d|6f7782|5b616b|6e1d2a|2f5fb3|1f4f8f|2e7d4f|2f5b49/i.test(color);
        const wheels = [48, 172].map(x => `<circle cx="${x}" cy="64" r="13" fill="#0b0c0f"/><circle cx="${x}" cy="64" r="7" fill="#7c838f"/><circle cx="${x}" cy="64" r="2.5" fill="#2b2f36"/>`).join("");
        return `<svg class="mk-car" viewBox="0 0 222 82"><ellipse cx="111" cy="72" rx="104" ry="6" fill="rgba(0,0,0,.35)"/><path d="${SIL[bt]}" fill="${color}"/><path d="${WIN[bt]}" fill="${dark ? "#0c0e12" : "#1f2a36"}" opacity=".9"/><path d="${SIL[bt]}" fill="none" stroke="rgba(255,255,255,${dark ? 0.18 : 0.35})" stroke-width="1.2"/>${wheels}</svg>`;
    }
    const colorOf = c => c.color_hex || LEGACY_COLORS[(Number(c.id || 0) * 7) % LEGACY_COLORS.length];
    function ph(c, extra = "", shift = 0) {
        const k = window.CarPhoto && CarPhoto.key(c);                      // есть настоящее фото этой модели
        if (k) return `<span class="mk-ph mk-photo" style="${CarPhoto.css(k, colorOf(c))}">${CarPhoto.plate(k, "s", c)}${extra}</span>`;
        const bg = BG[(hash(c.id) + shift) % BG.length];
        const art = window.CarArt ? CarArt.svg({ ...c, color_hex: colorOf(c) }) : carSVG(colorOf(c), c.body);
        return `<span class="mk-ph" style="background:radial-gradient(120% 80% at 50% 110%,${bg[1]},${bg[0]})">${art}${extra}</span>`;
    }
    window.marketCarPhoto = ph;
    // Сколько снимков в объявлении: настоящих или нарисованных
    const shotsN = c => window.CarPhoto && CarPhoto.count(c) || Number(c.photos) || 1;

    // Уровень: дороже лимита — замочек.
    const CAPS = [[5, 1e6], [8, 3e6], [12, 10e6], [15, 30e6]];
    const capNow = () => (typeof gameState !== "undefined" && gameState?.limits) ? gameState.limits.price_cap : null;
    const lvlFor = price => { for (const [lv, cap] of CAPS) if (price >= cap && (CAPS.find(c => c[0] > lv)?.[1] ?? Infinity) > price) return lv; return CAPS.filter(c => price >= c[1]).pop()?.[0] || 1; };
    const lockedPrice = price => { const cap = capNow(); return cap != null && Number(price) >= cap; };
    const SEG_MIN = { s1: 0, s2: 3e5, s3: 1e6, s4: 3e6, s5: 10e6, s6: 50e6, s7: 100e6, s8: 300e6 };

    const title = c => `${esc(c.brand)} ${esc(clean(c.model))}, ${c.year}, ${kms(c.mileage)}`;
    const heart = on => `<svg width="22" height="22" viewBox="0 0 24 24" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M12 20s-7-4.3-8.8-8.6C1.8 8 4 4.8 7.3 4.8c1.9 0 3.4 1 4.7 2.8 1.3-1.8 2.8-2.8 4.7-2.8 3.3 0 5.5 3.2 4.1 6.6C19 15.7 12 20 12 20z"/></svg>`;

    // ---------- средний рынок ----------
    // avg — сколько стоит такая машина без скрытых поломок: от этой же цены считают покупатели.
    const nice = v => { const st = v < 1e6 ? 1e3 : v < 1e7 ? 1e4 : v < 1e9 ? 1e5 : 1e6; return Math.round(v / st) * st; };
    const avgKind = c => c.wreck && !c.wreck.fixed ? "wreck" : c.tag === "nostart" ? "nostart" : "";
    const AVG_T = { "": "Средний рынок", wreck: "После ремонта", nostart: "На ходу" };
    function avgPct(c) {
        if (!c.avg || !c.price) return null;
        const d = Math.round((c.price / c.avg - 1) * 100);
        return { d, cls: d <= -2 ? "g" : d >= 2 ? "r" : "", t: d < 0 ? `−${-d}%` : d > 0 ? `+${d}%` : "0%" };
    }
    const avgChip = c => { const p = avgPct(c); return p ? `<em class="mk-pct ${p.cls}">${p.t}</em>` : ""; };
    const avgLine = (c, chip = true) => avgPct(c) ? `<div class="mk-avg"><span>${AVG_T[avgKind(c)]}</span><b>${rub(c.avg)}</b>${chip ? avgChip(c) : ""}</div>` : "";
    // В объявлении: рынок, за сколько брать и за сколько продавать.
    function avgBox(c) {
        const p = avgPct(c);
        if (!p) return "";
        const kind = avgKind(c), avg = Number(c.avg), price = Number(c.price), diff = Math.abs(price - avg), parts = Number(c.wreck?.parts_cost || 0);
        const row = (a, b, cls = "") => `<div class="${cls}"><small>${a}</small><b>${b}</b></div>`;
        const head = `<div class="mk-ab-h"><span>📊 ${kind === "wreck" ? "Рынок после ремонта" : kind === "nostart" ? "Рынок на ходу" : "Средний рынок"}</span><b>${rub(avg)}</b></div>`;
        const sell = row("Продавать", `от ${rub(avg)}`);
        if (c.mine) {
            const worth = Number(c.worth || avg), own = c.listed ? Math.round((price / worth - 1) * 100) : null;
            return `<div class="mk-avgbox">${head}
                <div class="mk-ab-r">${row("Стоит сейчас", rub(worth))}${c.bought ? row("Куплена за", rub(c.bought)) : ""}</div>
                <p>${own == null ? (c.bought ? `Чтобы заработать, продавай дороже ${rub(c.bought)} и трат на ремонт.` : "")
                    : own > 0 ? `Твоя цена на ${own}% выше рынка.` : own < 0 ? `Твоя цена на ${-own}% ниже рынка.` : "Твоя цена — по рынку."}</p></div>`;
        }
        if (kind === "wreck") {
            const total = price + parts;
            return `<div class="mk-avgbox g">${head}
                <div class="mk-ab-r">${row("Купить + детали", `≈ ${rub(nice(total))}`)}${sell}</div>
                <p>${total < avg ? `Восстановишь и продашь по рынку — заработаешь около ${rub(nice(avg - total))}.` : "На деталях выйдет дороже целой — торгуйся."}</p></div>`;
        }
        const good = nice(kind ? price : Math.min(avg * .95, price));
        const line = kind ? `Просят на ${rub(diff)} меньше, чем стоит на ходу. Причину найдёт мультиметр.`
            : p.cls === "g" ? `Просят на ${rub(diff)} ниже рынка (${p.t}).` : p.cls === "r" ? `Просят на ${rub(diff)} выше рынка (${p.t}) — торгуйся.` : "Просят по рынку — торгуйся, чтобы заработать.";
        return `<div class="mk-avgbox ${p.cls}">${head}
            <div class="mk-ab-l">${line}</div>
            <div class="mk-ab-r">${row("Покупать", `до ${rub(good)}`)}${sell}</div>
            <p>Это цена машины без скрытых поломок. Нашёл проблему на осмотре — вычти ремонт.</p></div>`;
    }

    function card(c) {
        const b = BADGE[c.tag];
        const on = favs.has(Number(c.id));
        const lk = lockedPrice(c.price);
        return `<div class="mk-card ${lk ? "mk-locked" : ""}">
            <button class="mk-open" onclick="Market.openAd(${Number(c.id)})">${ph(c, `<span class="mk-cnt">1 из ${shotsN(c)}</span>${lk ? `<span class="mk-badge lock">🔒 ${lvlFor(Number(c.price))} ур.</span>` : b ? `<span class="mk-badge ${b[0]}">${b[1]}</span>` : ""}`)}</button>
            <div class="mk-ct"><button class="mk-t" onclick="Market.openAd(${Number(c.id)})">${title(c)}</button><button class="mk-heart ${on ? "on" : ""}" data-fav="${Number(c.id)}" onclick="Market.fav(${Number(c.id)})">${heart(on)}</button></div>
            <div class="mk-pr">${rub(c.price)}${avgChip(c)}</div>
            ${avgLine(c, false)}
            <div class="mk-mt">${window.World ? World.cityTag(c.city) : esc(c.city || "Москва")} · <span data-ago="${esc(c.listed_at || "")}">${ago(c.listed_at)}</span></div>
        </div>`;
    }

    // ---------- запросы ----------
    function query(f = F, q = Q, extra = {}) {
        const p = new URLSearchParams({ v: 2, sort, ...extra });
        if (f.brand.length) p.set("brand", f.brand.join(","));
        if (f.model.length) p.set("model", f.model.join(";;"));
        ["seg", "pmin", "pmax", "ymin", "ymax", "kmax", "box"].forEach(k => f[k] && p.set(k, f[k]));
        if (f.cond.length) p.set("cond", f.cond.join(","));
        if ((f.city || []).length) p.set("city", f.city.join(","));
        if (f.deal) p.set("deal", "1");
        if (q) p.set("q", q);
        return "/api/listings?" + p.toString();
    }

    async function loadMeta() {
        if (meta) return meta;
        meta = await api("/api/market/meta");
        return meta;
    }
    async function loadFavs() {
        try { favs = new Set((await api("/api/favorites")).map(c => Number(c.id))); } catch (e) {}
    }

    async function load(more = false) {
        if (loading) return;
        loading = true;
        const grid = $("mk-grid");
        if (!more) grid.innerHTML = `<div class="mk-empty">Загружаем объявления…</div>`;
        try {
            const r = await api(query(F, Q, { offset: more ? items.length : 0, limit: 20 }));
            total = r.total;
            items = more ? items.concat(r.items) : r.items;
            if (!more && sort === "date") newestId = Math.max(0, ...items.map(c => Number(c.id)));
            renderGrid();
        } catch (e) {
            grid.innerHTML = `<div class="mk-empty">${esc(e.message)}</div>`;
        } finally {
            loading = false;
        }
    }

    // ---------- отрисовка ----------
    function renderTop() {
        $("mk-tiles").innerHTML = SEG.map(s => {
            const lk = lockedPrice(SEG_MIN[s.k]);
            return `<button class="mk-tile ${F.seg === s.k ? "on" : ""} ${lk ? "lock" : ""}" onclick="Market.seg('${s.k}')"><b>${s.n}</b><i>${lk ? `🔒 с ${lvlFor(SEG_MIN[s.k])} уровня` : s.s}</i></button>`;
        }).join("");
        const list = [...new Set([...F.brand, ...POP])];
        $("mk-brands").innerHTML = `<button class="mk-bchip" onclick="Market.openBrands(true)"><span class="mk-logo">Все</span><small>Все марки</small></button>` +
            list.map((b, i) => `<button class="mk-bchip ${F.brand.includes(b) ? "on" : ""}" onclick="Market.brand(${i})"><span class="mk-logo">${LOGO(b)}</span><small>${esc(b)}</small></button>`).join("");
        $("mk-brands").dataset.list = JSON.stringify(list);

        const ap = [];
        if (Q) ap.push([`«${esc(Q)}»`, () => { Q = ""; }]);
        F.brand.forEach(b => ap.push([esc(b), () => { F.brand = F.brand.filter(x => x !== b); F.model = F.model.filter(m => !m.startsWith(b + "|")); }]));
        F.model.forEach(m => ap.push([esc(clean(m.split("|")[1])), () => { F.model = F.model.filter(x => x !== m); }]));
        if (F.seg) ap.push([SEG.find(s => s.k === F.seg).t, () => { F.seg = ""; }]);
        if (F.pmin || F.pmax) ap.push([`${F.pmin ? "от " + short(F.pmin) : ""} ${F.pmax ? "до " + short(F.pmax) : ""} ₽`.trim(), () => { F.pmin = F.pmax = ""; }]);
        if (F.ymin || F.ymax) ap.push([`${F.ymin || "…"}–${F.ymax || "…"} г.`, () => { F.ymin = F.ymax = ""; }]);
        if (F.kmax) ap.push([`до ${short(F.kmax)} км`, () => { F.kmax = ""; }]);
        F.cond.forEach(c => ap.push([c, () => { F.cond = F.cond.filter(x => x !== c); }]));
        (F.city || []).forEach(c => ap.push(["📍 " + esc(c), () => { F.city = F.city.filter(x => x !== c); }]));
        if (F.box) ap.push([F.box, () => { F.box = ""; }]);
        if (F.deal) ap.push(["Ниже рынка", () => { F.deal = false; }]);
        chipActions = ap.map(a => a[1]);
        $("mk-applied").innerHTML = ap.map((a, i) => `<button class="mk-ap" onclick="Market.unchip(${i})">${a[0]} <b>✕</b></button>`).join("") +
            (ap.length > 1 ? `<button class="mk-ap mk-ap-all" onclick="Market.resetAll()">Сбросить всё</button>` : "");
        $("mk-fdot").style.display = ap.length ? "block" : "none";
        $("mk-qlabel").textContent = Q || "Марка, модель, год";
        $("mk-qlabel").classList.toggle("set", !!Q);
        $("mk-sortl").textContent = SORTS.find(s => s[0] === sort)[1];
    }
    let chipActions = [];

    function renderGrid() {
        $("mk-found").textContent = `${total.toLocaleString("ru-RU")} ${plural(total, "объявление", "объявления", "объявлений")}`;
        $("mk-grid").innerHTML = items.length ? items.map(card).join("") : `<div class="mk-empty">Ничего не нашлось.<br>Попробуй убрать часть фильтров.</div>`;
        $("mk-more").style.display = items.length < total ? "block" : "none";
    }

    function refresh() {
        save();
        renderTop();
        $("mk-new").classList.add("hidden");
        load();
    }

    // ---------- живая лента ----------
    async function poll() {
        if (typeof currentScreen !== "undefined" && currentScreen !== "market") return;
        document.querySelectorAll("#screen-market [data-ago]").forEach(el => { el.textContent = ago(el.dataset.ago); });
        if (sort !== "date" || loading || gameAsleep()) return;
        try {
            const r = await api(query(F, Q, { offset: 0, limit: 20 }));
            const fresh = r.items.filter(c => Number(c.id) > newestId).length;
            const btn = $("mk-new");
            if (fresh) {
                btn.textContent = `↑ ${fresh} ${plural(fresh, "новое объявление", "новых объявления", "новых объявлений")}`;
                btn.classList.remove("hidden");
            }
            total = r.total;
            $("mk-found").textContent = `${total.toLocaleString("ru-RU")} ${plural(total, "объявление", "объявления", "объявлений")}`;
        } catch (e) {}
    }

    // ---------- поиск ----------
    async function openSearch() {
        $("mk-search").classList.add("on");
        const i = $("mk-qin");
        i.value = Q;
        suggest();
        setTimeout(() => i.focus(), 60);
        await loadMeta().catch(() => {});
        suggest();
    }
    function suggest() {
        const q = $("mk-qin").value.trim().toLowerCase();
        const el = $("mk-sugg");
        const row = (a, b, js) => `<button class="mk-hi" onclick="${js}"><span class="mk-hic">⌕</span><div>${a}<small>${b}</small></div><em>›</em></button>`;
        if (!q) {
            el.innerHTML = hist.length ? `<div class="mk-letter">Недавние поиски</div>` + hist.map((h, i) => `<button class="mk-hi" onclick="Market.histPick(${i})"><span class="mk-hic">↺</span><div>${esc(h.replace(/^@/, "").replace("|", " "))}<small>${h.startsWith("@") ? (h.includes("|") ? "Модель" : "Марка") : "Поиск"}</small></div><em>›</em></button>`).join("") : `<div class="mk-letter">Начни вводить марку или модель</div>`;
            return;
        }
        const out = [];
        sugg = [];
        if (meta) {
            meta.brands.filter(b => b.brand.toLowerCase().startsWith(q)).forEach(b => {
                sugg.push({ brand: b.brand });
                out.push(row(esc(b.brand), `Марка · ${b.n} ${plural(b.n, "объявление", "объявления", "объявлений")}`, `Market.suggPick(${sugg.length - 1})`));
            });
            meta.brands.forEach(b => b.models.forEach(m => {
                if (out.length >= 14) return;
                if ((b.brand + " " + m.model).toLowerCase().includes(q)) {
                    sugg.push({ brand: b.brand, model: b.brand + "|" + m.model });
                    out.push(row(`${esc(b.brand)} <b>${esc(clean(m.model))}</b>`, `${m.y1}–${m.y2} · от ${short(m.p1)} ₽ · ${m.n} объявл.`, `Market.suggPick(${sugg.length - 1})`));
                }
            }));
        }
        out.push(row(`Искать «${esc($("mk-qin").value.trim())}»`, "По всем объявлениям", "Market.applyQuery()"));
        el.innerHTML = out.join("");
    }
    let sugg = [];
    function applyQuery() {
        Q = $("mk-qin").value.trim();
        if (Q) hist = [Q, ...hist.filter(h => h !== Q)].slice(0, 8);
        closeSheet("mk-search");
        refresh();
    }
    function suggPick(i) {
        const s = sugg[i];
        Q = "";
        if (!F.brand.includes(s.brand)) F.brand.push(s.brand);
        if (s.model && !F.model.includes(s.model)) F.model.push(s.model);
        const label = "@" + (s.model || s.brand);
        hist = [label, ...hist.filter(h => h !== label)].slice(0, 8);
        closeSheet("mk-search");
        refresh();
    }

    // ---------- фильтры ----------
    let countTimer = null;
    function openFilters() {
        D = JSON.parse(JSON.stringify(F));
        $("mk-filt").classList.add("on");
        renderFilters();
        loadMeta().catch(() => {});
    }
    function renderFilters() {
        const d = D;
        const mtxt = d.model.map(m => clean(m.split("|")[1])).join(", ");
        $("mk-fbody").innerHTML = `
            <h3>Марка и модель</h3>
            <button class="mk-sel ${d.brand.length ? "set" : ""}" onclick="Market.openBrands()">Марка <span>${esc(d.brand.join(", ")) || "Любая"} ›</span></button>
            <button class="mk-sel ${mtxt ? "set" : ""} ${d.brand.length ? "" : "off"}" onclick="Market.openModels()">Модель <span>${esc(mtxt) || (d.brand.length ? "Любая" : "Сначала марку")} ›</span></button>
            <h3>Ценовой сегмент</h3>
            <div class="mk-chips" id="mk-segchips">${SEG.map(s => `<button class="mk-chip ${d.seg === s.k ? "on" : ""}" onclick="Market.dseg('${s.k}')">${s.t}<small data-seg="${s.k}"></small></button>`).join("")}</div>
            <h3>Цена, ₽</h3>
            <div class="mk-two"><input class="mk-inp" inputmode="numeric" placeholder="От" value="${esc(d.pmin)}" oninput="Market.dset('pmin',this.value)"><input class="mk-inp" inputmode="numeric" placeholder="До" value="${esc(d.pmax)}" oninput="Market.dset('pmax',this.value)"></div>
            <button class="mk-check ${d.deal ? "on" : ""}" onclick="Market.dtoggle('deal')"><span class="mk-ck">${d.deal ? "✓" : ""}</span>Только ниже рынка</button>
            <h3>Год выпуска</h3>
            <div class="mk-two"><input class="mk-inp" inputmode="numeric" placeholder="С" value="${esc(d.ymin)}" oninput="Market.dset('ymin',this.value)"><input class="mk-inp" inputmode="numeric" placeholder="По" value="${esc(d.ymax)}" oninput="Market.dset('ymax',this.value)"></div>
            <h3>Пробег до, км</h3>
            <div class="mk-chips">${[50e3, 100e3, 150e3, 200e3, 300e3].map(k => `<button class="mk-chip ${+d.kmax === k ? "on" : ""}" onclick="Market.dkm(${k})">${short(k)}</button>`).join("")}</div>
            ${window.World && World.cities().length ? `<h3>Город</h3>
            <div class="mk-chips">${World.cities().slice().sort((a, b) => a.dist - b.dist).map(c => `<button class="mk-chip ${(d.city || []).includes(c.name) ? "on" : ""}" onclick="Market.dcity('${c.name}')">${esc(c.name)}<small>${c.dist ? c.dist + " км" : "ты тут"}</small></button>`).join("")}</div>` : ""}
            <h3>Состояние</h3>
            <div class="mk-chips">${["Отличное", "Хорошее", "Среднее", "Уставшее", "Битая"].map(c => `<button class="mk-chip ${d.cond.includes(c) ? "on" : ""}" onclick="Market.dcond('${c}')">${c}</button>`).join("")}</div>
            <h3>Коробка</h3>
            <div class="mk-chips">${["", "Автомат", "Механика"].map(c => `<button class="mk-chip ${d.box === c ? "on" : ""}" onclick="Market.dbox('${c}')">${c || "Любая"}</button>`).join("")}</div>`;
        recount();
    }
    function recount() {
        clearTimeout(countTimer);
        $("mk-fapply").textContent = "Считаем…";
        countTimer = setTimeout(async () => {
            try {
                const r = await api(query(D, Q, { limit: 1, counts: 1 }));
                const n = r.total;
                $("mk-fapply").textContent = n ? `Показать ${n.toLocaleString("ru-RU")} ${plural(n, "объявление", "объявления", "объявлений")}` : "Ничего не найдено";
                Object.entries(r.seg_counts || {}).forEach(([k, v]) => { const el = document.querySelector(`#mk-segchips [data-seg="${k}"]`); if (el) el.textContent = v; });
            } catch (e) { $("mk-fapply").textContent = "Показать"; }
        }, 250);
    }
    function applyFilters() { F = D; closeSheet("mk-filt"); refresh(); }

    async function openBrands(direct) {
        brandDirect = !!direct;
        if (direct) D = JSON.parse(JSON.stringify(F));
        $("mk-bq").value = "";
        $("mk-brand").classList.add("on");
        $("mk-blist").innerHTML = `<div class="mk-letter">Загружаем…</div>`;
        await loadMeta().catch(() => {});
        renderBrands();
    }
    function renderBrands() {
        if (!meta) return;
        const q = $("mk-bq").value.trim().toLowerCase();
        const cnt = {};
        meta.brands.forEach(b => { cnt[b.brand] = b.n; });
        const all = meta.brands.map(b => b.brand).sort((a, b) => a.localeCompare(b, "ru")).filter(b => b.toLowerCase().includes(q));
        bl = [];
        const rowB = b => { bl.push(b); const on = D.brand.includes(b); return `<button class="mk-bi ${on ? "on" : ""}" onclick="Market.tBrand(${bl.length - 1})"><span class="mk-logo sm">${LOGO(b)}</span><span class="mk-bn">${esc(b)}</span><i>${cnt[b] || 0}</i><b class="mk-ck">${on ? "✓" : ""}</b></button>`; };
        let h = "";
        if (!q) h += `<div class="mk-letter">Популярные</div>` + POP.map(rowB).join("");
        let L = "";
        all.forEach(b => { const l = b[0].toUpperCase(); if (l !== L) { L = l; h += `<div class="mk-letter">${esc(l)}</div>`; } h += rowB(b); });
        $("mk-blist").innerHTML = h || `<div class="mk-letter">Такой марки нет</div>`;
    }
    let bl = [];
    function tBrand(i) {
        const b = bl[i];
        D.brand = D.brand.includes(b) ? D.brand.filter(x => x !== b) : [...D.brand, b];
        if (!D.brand.includes(b)) D.model = D.model.filter(m => !m.startsWith(b + "|"));
        renderBrands();
    }
    function brandsDone() {
        closeSheet("mk-brand");
        if (brandDirect) { F = JSON.parse(JSON.stringify(D)); brandDirect = false; refresh(); }
        else renderFilters();
    }
    async function openModels() {
        if (!D.brand.length) return;
        await loadMeta().catch(() => {});
        $("mk-model").classList.add("on");
        renderModels();
    }
    let ml = [];
    function renderModels() {
        ml = [];
        let h = "";
        D.brand.forEach(b => {
            const mb = meta.brands.find(x => x.brand === b);
            if (!mb) return;
            h += `<div class="mk-letter">${esc(b)}</div>`;
            mb.models.forEach(m => {
                const k = b + "|" + m.model, on = D.model.includes(k);
                ml.push(k);
                h += `<button class="mk-bi ${on ? "on" : ""}" onclick="Market.tModel(${ml.length - 1})"><span class="mk-bn">${esc(clean(m.model))}<br><i>${m.y1}–${m.y2} · ${short(m.p1)} – ${short(m.p2)} ₽</i></span><i>${m.n}</i><b class="mk-ck">${on ? "✓" : ""}</b></button>`;
            });
        });
        $("mk-mlist").innerHTML = h;
    }
    function tModel(i) { const k = ml[i]; D.model = D.model.includes(k) ? D.model.filter(x => x !== k) : [...D.model, k]; renderModels(); }

    function closeSheet(id) { $(id).classList.remove("on"); }

    // ---------- карточка объявления ----------
    let adCar = null;
    async function openAd(id) {
        const box = $("mk-ad");
        box.classList.add("on");
        box.scrollTop = 0;
        box.innerHTML = `<div class="mk-dtop"><button class="mk-x" onclick="Market.closeAd()">${backIcon}</button></div><div class="mk-empty">Загружаем…</div>`;
        let c;
        try {
            c = await api(`/api/market/car/${id}`);
        } catch (e) {
            box.innerHTML = `<div class="mk-dtop"><button class="mk-x" onclick="Market.closeAd()">${backIcon}</button></div><div class="mk-empty">${esc(e.message)}</div>`;
            return;
        }
        adCar = c;
        const on = favs.has(Number(c.id));
        const avaC = ["#5b8def", "#3ccf7a", "#e0703d", "#a66cf0", "#e04b6b", "#2bb6b0"][hash(c.seller_name) % 6];
        const rating = (4 + (hash("r" + c.id) % 10) / 10).toFixed(1).replace(".", ",");
        const reviews = hash("v" + c.id) % 140;
        const n = Math.min(Number(c.photos) || 1, 5), shots = window.CarPhoto && CarPhoto.slides(c, colorOf(c));
        const gal = shots ? shots.map((s, i) => `<span class="mk-ph mk-photo" style="${s.css}"${s.big ? ` data-big="${s.big}"` : ""}>${s.plate}${i ? "" : `<span class="mk-cnt">1 из ${shots.length}</span>`}</span>`).join("") : Array.from({ length: n }, (_, i) => ph(c, i ? "" : `<span class="mk-cnt">1 из ${Number(c.photos) || 1}</span>`, i)).join("");
        const b = BADGE[c.tag];
        const sold = c.status !== "market" && !c.mine;
        box.innerHTML = `
            <div class="mk-dtop"><button class="mk-x" onclick="Market.closeAd()">${backIcon}</button><div class="mk-dttl" id="mk-dttl">${esc(c.brand)} ${esc(clean(c.model))}<b>${rub(c.price)}</b></div><button class="mk-heart ${on ? "on" : ""}" data-fav="${Number(c.id)}" onclick="Market.fav(${Number(c.id)})">${heart(on)}</button></div>
            <div class="mk-gal">${gal}</div>
            <div class="mk-dbody">
                <div class="mk-dprice">${rub(c.price)}</div>
                <div class="mk-dname">${title(c)}</div>
                ${avgBox(c)}
                <div class="mk-tags">${b ? `<span class="${b[0]}">● ${b[1]}</span>` : ""}<span>${esc(c.condition)} состояние</span>${c.owners ? `<span>${c.owners} ${plural(c.owners, "владелец", "владельца", "владельцев")}</span>` : ""}${!c.mine && window.Exchange ? Exchange.flagChip(c.exchange) : ""}</div>
                <div class="mk-addr">${window.World ? World.adCity(c.city) : esc(c.city || "Москва")}</div>
                ${c.wreck && !c.wreck.fixed ? wreckHTML(c.wreck) : ""}
                ${c.mine && window.Rating ? Rating.myBlock(c) : c.seller && window.Rating ? Rating.sellerBlock(c) : `<div class="mk-seller"><span class="mk-ava" style="background:${avaC}">${esc(String(c.seller_name || "П")[0])}</span><div><b>${esc(c.seller_name || "Продавец")}</b><span>${rating} </span><span class="mk-stars">★★★★★</span> <span class="mk-rev">${reviews} ${plural(reviews, "отзыв", "отзыва", "отзывов")}</span><small>Частное лицо · отвечает за несколько минут</small></div></div>`}
                <div class="mk-dh">Характеристики</div>
                <div class="mk-params">
                    <div><span>Марка:</span>${esc(c.brand)}</div><div><span>Модель:</span>${esc(clean(c.model))}</div><div><span>Год выпуска:</span>${c.year}</div>
                    <div><span>Пробег:</span>${kms(c.mileage)}</div>${c.body ? `<div><span>Кузов:</span>${BODY_RU[c.body] || ""}</div>` : ""}
                    ${c.plate ? `<div class="mk-num"><span>Номер:</span>${Plate.html(c.plate, "", 116)}</div>` : ""}
                    ${c.color ? `<div><span>Цвет:</span>${esc(c.color)}</div>` : ""}${c.gearbox ? `<div><span>Коробка:</span>${esc(c.gearbox)}</div>` : ""}
                    ${c.owners ? `<div><span>Владельцев по ПТС:</span>${c.owners}</div>` : ""}<div><span>Состояние:</span>${esc(c.condition)}</div>
                    ${!c.mine && window.Exchange ? `<div><span>Обмен:</span>${Exchange.flagText(c.exchange)}</div>` : ""}
                </div>
                ${c.specs ? `<div class="mk-dh">Технические характеристики</div>
                <div class="mk-params">
                    <div><span>Двигатель:</span>${esc(c.specs.engine)}</div>
                    <div><span>Мощность:</span>${c.specs.hp} л.с.</div>
                    ${c.specs.cylinders ? `<div><span>Цилиндров:</span>${c.specs.cylinders}</div>` : ""}
                    <div><span>Топливо:</span>${esc(c.specs.fuel)}</div>
                    <div><span>Привод:</span>${esc(c.specs.drive)}</div>
                </div>` : ""}
                ${c.mine ? "" : reportTeaser(c)}
                <div class="mk-dh">Описание</div>
                <div class="mk-desc">${esc(c.description)}</div>
                <div class="mk-mt" style="margin-top:16px">№ ${100000 + Number(c.id) * 37} · ${ago(c.listed_at)} · ${Number(c.views || 0)} ${plural(Number(c.views || 0), "просмотр", "просмотра", "просмотров")}</div>
                ${c.similar && c.similar.length ? `<div class="mk-dh">Похожие объявления</div><div class="mk-grid flat">${c.similar.map(card).join("")}</div>` : ""}
            </div>
            <div class="mk-sticky">${c.mine ? `<button class="mk-big gray" disabled>${c.listed ? "Это ваше объявление" : "Эта машина уже у вас"}</button>`
                : sold ? `<button class="mk-big gray" disabled>${c.gone_reason === "sold" ? "Продано" : "Снято с публикации"}</button>`
                : lockedPrice(c.price) ? `<button class="mk-big gray" onclick="showLocked(${lvlFor(Number(c.price))}, 'Машины за ${rub(c.price)}', 'Чем выше уровень — тем дороже машины можно покупать')">🔒 Откроется на ${lvlFor(Number(c.price))} уровне</button>`
                : `<button class="mk-big blue" onclick="Market.write(${Number(c.id)})">Написать</button>`}</div>`;
        if (shots) CarPhoto.upgrade(box);
        box.onscroll = () => { const t = $("mk-dttl"); if (t) t.style.opacity = box.scrollTop > 380 ? 1 : 0; };
    }
    const backIcon = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>`;
    function closeAd() { $("mk-ad").classList.remove("on"); }

    // ---------- Автоистория: платный отчёт по VIN ----------
    const lockI = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.3" fill="currentColor"/></svg>`;
    function reportTeaser(c) {
        const pts = ["ДТП и повреждения, включая те, о которых не сообщали в ГИБДД", "Число владельцев по ПТС", "Пробег и история скруток, если были",
            "Юридические риски: залог, ограничения на регистрацию", "История продаж и старые объявления", "Работа в такси и каршеринге", "Участие в аварийных аукционах и другое"];
        return `<div class="mk-rep-t">
            <div class="mk-rep-h"><div><b>${c.report_bought ? "Отчёт об авто куплен" : "Есть отчёт об авто"}</b><small>${c.report_bought ? "Вся история машины по VIN" : "А в нём всё, что может быть скрыто"}</small></div><span class="mk-rep-logo"><i></i>Автоистория</span></div>
            ${c.report_bought ? "" : `<ul>${pts.map(p => `<li>${lockI}<span>${p}</span></li>`).join("")}</ul>`}
            <button class="mk-big ${c.report_bought ? "blue" : "light"}" onclick="Market.report(${Number(c.id)}, ${c.report_bought ? "false" : "true"})">${c.report_bought ? "📄 Открыть отчёт" : `Купить отчёт за ${rub(c.report_price || 5000)}`}</button>
        </div>`;
    }
    async function report(id, buy) {
        if (buy && !(await askConfirm(`Купить отчёт об истории за ${rub(adCar?.report_price || 5000)}? Покажет ДТП, скрутку пробега, владельцев, продажи, такси и аукционы.`))) return;
        let r;
        try {
            r = await api(`/api/report/${id}`, buy ? { method: "POST" } : {});
        } catch (e) { toast(e.message, "error"); return; }
        if (buy) {
            haptic("success");
            if (typeof gameState !== "undefined" && gameState && r.balance != null) { gameState.balance = r.balance; }
            if (window.loadState) loadState().catch(() => {});
            if (adCar && Number(adCar.id) === Number(id)) { adCar.report_bought = true; const t = document.querySelector("#mk-ad .mk-rep-t"); if (t) t.outerHTML = reportTeaser(adCar); }
        }
        showReport(r);
    }
    function showReport(r) {
        let box = $("mk-rep");
        if (!box) { box = document.createElement("div"); box.id = "mk-rep"; box.className = "mk-rep"; document.body.appendChild(box); }
        const ok = (t) => `<div class="mk-r-ok">✓ ${t}</div>`;
        const sec = (icon, title, bad, body) => `<section class="mk-r-sec ${bad ? "bad" : ""}"><h4><i>${icon}</i>${title}${bad ? `<em>Внимание</em>` : `<em class="g">Норма</em>`}</h4>${body}</section>`;
        const kmT = n => `${Number(n).toLocaleString("ru-RU")} км`;
        box.innerHTML = `
            <div class="mk-r-top"><button class="mk-x" onclick="Market.closeReport()">${backIcon}</button><b>Отчёт об истории</b></div>
            <div class="mk-r-body">
                <div class="mk-r-head"><span class="mk-rep-logo"><i></i>Автоистория</span><h3>${esc(r.car)}, ${r.year}</h3><small>VIN ${esc(r.vin)} · проверено ${esc(r.checked)}</small></div>
                <div class="mk-r-sum ${r.issues.length ? "bad" : ""}">
                    <b>${r.issues.length ? `⚠️ Найдено замечаний: ${r.issues.length}` : "✅ Серьёзных замечаний не найдено"}</b>
                    ${r.issues.map(i => `<div>• ${esc(i)}</div>`).join("")}
                </div>
                ${sec("💥", "ДТП и повреждения", r.crashes.length, r.crashes.length ? r.crashes.map(c => `<div class="mk-r-item">
                    <b>${esc(c.date)} · ${esc(c.type)}</b><span>Место удара: ${esc(c.where)}</span><span>Повреждено: ${c.parts.map(esc).join(", ")}</span>
                    <span>Ремонт по расчёту: ${rub(c.cost)}</span>${c.note ? `<small class="${c.gibdd ? "" : "r"}">${esc(c.note)}</small>` : ""}</div>`).join("") : ok("ДТП не найдено"))}
                ${sec("🧭", "Пробег", r.rolled, `<div class="mk-r-km">${r.mileage.map(m => `<div class="${m.bad ? "r" : ""}"><span>${esc(m.date)}</span><b>${kmT(m.km)}</b><small>${esc(m.src)}</small></div>`).join("")}</div>
                    ${r.rolled ? `<div class="mk-r-warn">Пробег в объявлении меньше, чем был раньше, — его скрутили.</div>` : ok("Пробег без скруток")}`)}
                ${sec("👥", `Владельцы по ПТС: ${r.owners.length}`, false, r.owners.map(o => `<div class="mk-r-item"><b>${o.n}. ${esc(o.who)}</b><span>${esc(o.from)} — ${esc(o.to)} · ${String(o.years).replace(".", ",")} г.</span></div>`).join(""))}
                ${sec("🏷️", "История продаж", false, r.sales.length ? r.sales.map(x => `<div class="mk-r-item"><b>${esc(x.date)} · ${rub(x.price)}</b><span>Пробег в объявлении: ${kmT(x.km)} · ${x.photos} фото</span></div>`).join("") : ok("Раньше не продавалась — один владелец"))}
                ${sec("🔨", "Аварийные аукционы", r.auctions.length, r.auctions.length ? r.auctions.map(a => `<div class="mk-r-item"><b>${esc(a.date)} · лот ${esc(a.lot)}</b><span>${esc(a.site)} · ${rub(a.price)}</span></div>`).join("") : ok("Не участвовала"))}
                ${sec("🚕", "Такси и каршеринг", r.taxi.length, r.taxi.length ? r.taxi.map(t => `<div class="mk-r-item"><b>${esc(t.kind)}: ${esc(t.org)}</b><span>${esc(t.from)} — ${esc(t.to)}</span></div>`).join("") : ok("Не работала"))}
                ${sec("⚖️", "Юридическая чистота", false, `${ok("Сейчас ограничений нет: не в залоге, не в розыске")}${r.legal.map(l => `<div class="mk-r-item"><b>${esc(l.type)}</b><span>${esc(l.text)}</span></div>`).join("")}`)}
                ${sec("🔧", "Обслуживание", r.service.some(x => x.bad), r.service.map(x => `<div class="mk-r-item ${x.bad ? "r" : ""}"><b>${esc(x.date)} · ${kmT(x.km)}</b><span>${esc(x.work)}</span></div>`).join(""))}
                <p class="mk-r-foot">Регистрация: ${esc(r.registration)}. Отчёт собран по данным ГИБДД, страховых, сервисов и площадок объявлений. Осмотр машины он не заменяет.</p>
            </div>`;
        box.scrollTop = 0;
        requestAnimationFrame(() => box.classList.add("on"));
    }
    function closeReport() { $("mk-rep")?.classList.remove("on"); }
    function write(id) { closeAd(); openSellerChat(id); }

    async function fav(id) {
        try {
            const r = await api("/api/favorites/toggle", { method: "POST", body: JSON.stringify({ car_id: id }) });
            r.added ? favs.add(id) : favs.delete(id);
            document.querySelectorAll(`[data-fav="${id}"]`).forEach(el => { el.classList.toggle("on", r.added); el.innerHTML = heart(r.added); });
            if (typeof toast === "function") toast(r.added ? "Добавлено в избранное" : "Удалено из избранного", "success");
        } catch (e) { if (typeof toast === "function") toast(e.message, "error"); }
    }

    // ---------- вход на экран ----------
    async function open() {
        renderTop();
        await loadFavs();
        load();
        clearInterval(pollTimer);
        pollTimer = setInterval(poll, 20000);
    }

    // Кнопка «Показать ещё» подгружает сама, когда доезжаешь до низа.
    if ("IntersectionObserver" in window) {
        document.addEventListener("DOMContentLoaded", () => {
            const more = $("mk-more");
            if (more) new IntersectionObserver(es => { if (es[0].isIntersecting && items.length < total) load(true); }, { rootMargin: "400px" }).observe(more);
        });
    }

    window.Market = {
        open, refresh, openAd, closeAd, avgLine, report, closeReport, write, fav, openSearch, suggest, applyQuery, suggPick, openFilters, applyFilters,
        openBrands, renderBrands, tBrand, brandsDone, openModels, tModel, closeSheet, carSVG,
        more: () => load(true),
        modelsDone: () => { closeSheet("mk-model"); renderFilters(); },
        showNew: () => { window.scrollTo({ top: 0, behavior: "smooth" }); load(); $("mk-new").classList.add("hidden"); },
        seg: k => { F.seg = F.seg === k ? "" : k; F.pmin = F.pmax = ""; refresh(); },
        brand: i => { const b = JSON.parse($("mk-brands").dataset.list)[i]; F.brand = F.brand.includes(b) ? F.brand.filter(x => x !== b) : [...F.brand, b]; if (!F.brand.includes(b)) F.model = F.model.filter(m => !m.startsWith(b + "|")); refresh(); },
        unchip: i => { chipActions[i] && chipActions[i](); refresh(); },
        resetAll: () => { F = blank(); Q = ""; refresh(); },
        sort: () => { const i = SORTS.findIndex(s => s[0] === sort); sort = SORTS[(i + 1) % SORTS.length][0]; refresh(); },
        histPick: i => {
            const h = hist[i];
            if (h.startsWith("@")) {
                const v = h.slice(1), b = v.split("|")[0];
                sugg = [{ brand: b, model: v.includes("|") ? v : "" }];
                suggPick(0);
            } else { $("mk-qin").value = h; applyQuery(); }
        },
        reset: () => { D = blank(); renderFilters(); },
        resetBrands: () => { D.brand = []; D.model = []; renderBrands(); },
        resetModels: () => { D.model = []; renderModels(); },
        dseg: k => { D.seg = D.seg === k ? "" : k; D.pmin = D.pmax = ""; renderFilters(); },
        dset: (k, v) => { D[k] = String(v).replace(/\D/g, ""); if (k === "pmin" || k === "pmax") { D.seg = ""; document.querySelectorAll("#mk-segchips .mk-chip").forEach(e => e.classList.remove("on")); } recount(); },
        dtoggle: k => { D[k] = !D[k]; renderFilters(); },
        dkm: k => { D.kmax = +D.kmax === k ? "" : k; renderFilters(); },
        dcond: c => { D.cond = D.cond.includes(c) ? D.cond.filter(x => x !== c) : [...D.cond, c]; renderFilters(); },
        dbox: c => { D.box = c; renderFilters(); },
        dcity: c => { D.city = (D.city || []).includes(c) ? D.city.filter(x => x !== c) : [...(D.city || []), c]; renderFilters(); },
        onlyCity: c => { F = blank(); F.city = [c]; refresh(); }
    };
})();
