// --------------------------------------------------
// РЕЙТИНГИ И ОТЗЫВЫ: профиль продавца, отзыв после покупки, мой рейтинг
// --------------------------------------------------
(function () {
    const esc = v => (typeof safe === "function" ? safe(v) : String(v ?? ""));
    const rub = n => Math.round(Number(n || 0)).toLocaleString("ru-RU") + " ₽";
    const plural = (n, a, b, c) => { n = Math.abs(n) % 100; const m = n % 10; return n > 10 && n < 20 ? c : m > 1 && m < 5 ? b : m === 1 ? a : c; };
    const fmt = r => (r == null ? "—" : Number(r).toFixed(1).replace(".", ","));
    const COLORS = ["#5b8def", "#3ccf7a", "#e0703d", "#a66cf0", "#e04b6b", "#2bb6b0"];
    const hash = s => { let h = 0; s = String(s); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
    const ava = (name, size) => `<span class="rt-ava" style="background:${COLORS[hash(name) % 6]};width:${size}px;height:${size}px;font-size:${Math.round(size * .42)}px">${esc(String(name || "?")[0])}</span>`;
    const BAD_TAGS = ["Скрыл дефекты", "Скрутил пробег", "Грубил", "Долго отвечал", "Завысил цену", "Жёстко торговался"];

    function stars(r) {
        const full = Math.round(Number(r || 0));
        return `<span class="rt-stars">${"★".repeat(full)}<i>${"★".repeat(5 - full)}</i></span>`;
    }
    function badge(b, who) {
        if (b === "good") return `<span class="rt-badge good">${who === "me" ? "Надёжный перекуп" : who === "buyer" ? "Надёжный покупатель" : "Надёжный продавец"}</span>`;
        if (b === "bad") return `<span class="rt-badge bad">${who === "me" ? "Низкое доверие" : who === "buyer" ? "Ненадёжный покупатель" : "Ненадёжный продавец"}</span>`;
        return "";
    }
    function ago(d) {
        if (d == null) return "";
        if (d === 0) return "сегодня";
        if (d === 1) return "вчера";
        if (d < 7) return `${d} ${plural(d, "день", "дня", "дней")} назад`;
        const w = Math.round(d / 7);
        if (w < 5) return `${w} ${plural(w, "неделю", "недели", "недель")} назад`;
        const m = Math.round(d / 30);
        return `${m} ${plural(m, "месяц", "месяца", "месяцев")} назад`;
    }
    function since(days) {
        if (days < 60) return `на рынке ${days} ${plural(days, "день", "дня", "дней")}`;
        if (days < 365) { const m = Math.round(days / 30); return `на рынке ${m} ${plural(m, "месяц", "месяца", "месяцев")}`; }
        const y = Math.round(days / 365); return `на рынке ${y} ${plural(y, "год", "года", "лет")}`;
    }
    function reviewCard(r, when) {
        return `<div class="rt-rev">
            <div class="rt-rh">${ava(r.author, 30)}<b>${esc(r.author)}${r.mine ? " <small>(ты)</small>" : ""}</b>${stars(r.stars)}</div>
            <small>${esc(r.deal || "")}${when ? " · " + when : ""}</small>
            ${r.text ? `<p>${esc(r.text)}</p>` : ""}
            ${r.tags && r.tags.length ? `<div class="rt-tags">${r.tags.map(t => `<span class="${BAD_TAGS.includes(t) ? "neg" : ""}">${esc(t)}</span>`).join("")}</div>` : ""}
        </div>`;
    }

    // ---------- блок продавца в объявлении ----------
    function sellerBlock(c) {
        const s = c.seller;
        if (!s) return "";
        const warn = s.badge === "bad"
            ? `<div class="rt-warn"><b>Осторожно: низкий рейтинг</b>Покупатели часто находят у этого продавца скрытые дефекты. Осмотри машину внимательно.</div>`
            : s.badge === "good" ? `<div class="rt-hint">Продавцы с рейтингом от 4,5 почти не скрывают дефекты.</div>` : "";
        return `
            <button class="rt-seller" onclick="Rating.openSeller(${Number(s.id)})">
                ${ava(s.name, 52)}
                <span class="rt-sinfo"><b>${esc(s.name)}</b>
                    <span><em class="${s.rating < 3.5 ? "low" : ""}">★ ${fmt(s.rating)}</em> · ${s.reviews} ${plural(s.reviews, "отзыв", "отзыва", "отзывов")} · ${s.listings} ${plural(s.listings, "объявление", "объявления", "объявлений")}</span>
                    ${badge(s.badge)}
                </span>
                <span class="rt-chev">›</span>
            </button>
            ${warn}
            ${s.preview && s.preview.length ? `<div class="mk-dh rt-dh">Отзывы о продавце <button onclick="Rating.openSeller(${Number(s.id)})">Все ${s.reviews}</button></div>
                ${s.preview.map(r => reviewCard(r, ago(r.days_ago))).join("")}` : ""}`;
    }

    // Своё объявление: настоящий рейтинг игрока, по нажатию — профиль.
    function myBlock(c) {
        const me = c.me || {};
        const name = c.seller_name || "Вы";
        return `
            <button class="rt-seller" onclick="Market.closeAd(); showScreen('mkProfile')">
                ${ava(name, 52)}
                <span class="rt-sinfo"><b>${esc(name)} <small style="color:var(--muted);font-weight:500">(вы)</small></b>
                    <span>${me.count ? `<em class="${me.rating < 3.5 ? "low" : ""}">★ ${fmt(me.rating)}</em> · ${me.count} ${plural(me.count, "отзыв", "отзыва", "отзывов")}` : "Пока нет отзывов"}</span>
                </span>
                <span class="rt-chev">›</span>
            </button>`;
    }

    // ---------- профиль продавца ----------
    function box() {
        let el = document.getElementById("rt-seller");
        if (!el) {
            el = document.createElement("div");
            el.id = "rt-seller";
            el.className = "mk-sheet mk-adview rt-sheet";
            document.body.appendChild(el);
        }
        return el;
    }
    const back = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>`;
    async function openSeller(id) {
        const el = box();
        el.classList.add("on");
        el.scrollTop = 0;
        el.innerHTML = `<div class="mk-dtop"><button class="mk-x" onclick="Rating.closeSeller()">${back}</button><div class="rt-top">Профиль</div></div><div class="mk-empty">Загружаем…</div>`;
        let s;
        try { s = await api(`/api/seller/${id}`); }
        catch (e) { el.innerHTML = `<div class="mk-dtop"><button class="mk-x" onclick="Rating.closeSeller()">${back}</button></div><div class="mk-empty">${esc(e.message)}</div>`; return; }
        const dist = s.distribution || {};
        const max = Math.max(1, ...Object.values(dist));
        el.innerHTML = `
            <div class="mk-dtop"><button class="mk-x" onclick="Rating.closeSeller()">${back}</button><div class="rt-top">Профиль</div></div>
            <div class="rt-body">
                <div class="rt-card">
                    <div class="rt-who">${ava(s.name, 64)}<div><b>${esc(s.name)}</b><span>Частное лицо · ${since(s.since_days)}</span>${badge(s.badge, s.kind)}</div></div>
                    <div class="rt-score">
                        <div class="rt-big"><b class="${s.rating < 3.5 ? "low" : ""}">${fmt(s.rating)}</b>${stars(s.rating)}<span>${s.reviews} ${plural(s.reviews, "отзыв", "отзыва", "отзывов")}</span></div>
                        <div class="rt-bars">${[5, 4, 3, 2, 1].map(n => `<div><span>${n}</span><i><u style="width:${(dist[n] || 0) / max * 100}%"></u></i></div>`).join("")}</div>
                    </div>
                    ${s.tags && s.tags.length ? `<div class="rt-tags big">${s.tags.map(([t, n]) => `<span class="${BAD_TAGS.includes(t) ? "neg" : ""}">${esc(t)} · ${n}</span>`).join("")}</div>` : ""}
                </div>
                ${s.badge === "bad" && s.kind !== "buyer" ? `<div class="rt-warn"><b>Ненадёжный продавец</b>У него часто находят скрытые дефекты и скрученный пробег. Перед покупкой обязательно осмотри машину.</div>` : ""}
                <div class="mk-dh">Объявления <small>${s.cars.length}</small></div>
                ${s.cars.length ? `<div class="rt-cars">${s.cars.map(c => `
                    <button class="rt-car" onclick="Rating.openCar(${Number(c.id)})">
                        ${typeof marketCarPhoto === "function" ? marketCarPhoto(c) : ""}
                        <b>${esc(c.brand || "")} ${esc(String(c.model || c.name || "").replace(/[«»]/g, ""))}, ${c.year}</b>
                        <span>${rub(c.price)}</span>
                    </button>`).join("")}</div>` : `<div class="rt-none">Нет объявлений</div>`}
                <div class="mk-dh">Отзывы</div>
                ${s.items.length ? s.items.map(r => reviewCard(r, ago(r.days_ago))).join("") : `<div class="rt-none">Отзывов пока нет</div>`}
            </div>`;
    }
    function closeSeller() { const el = document.getElementById("rt-seller"); if (el) el.classList.remove("on"); }
    function openCar(id) { closeSeller(); if (typeof Market !== "undefined") Market.openAd(id); }

    // ---------- отзыв после покупки ----------
    const POS = ["Честно о дефектах", "Вежливый", "Уступил в цене", "Машина как в описании", "Быстро отвечает"];
    const NEG = ["Скрыл дефекты", "Скрутил пробег", "Грубил", "Долго отвечал", "Завысил цену"];
    let rv = null;
    function askReview(info) {
        if (!info) return;
        rv = { ...info, stars: 0, tags: new Set() };
        let el = document.getElementById("rt-review");
        if (!el) {
            el = document.createElement("div");
            el.id = "rt-review";
            el.className = "rt-modal";
            document.body.appendChild(el);
        }
        el.classList.add("on");
        drawReview();
    }
    const LABELS = ["", "Ужасно", "Плохо", "Нормально", "Хорошо", "Отлично"];
    function drawReview() {
        const el = document.getElementById("rt-review");
        el.innerHTML = `<div class="rt-mbox">
            <div class="rt-mh"><b>Сделка завершена</b><button class="rt-mx" aria-label="Закрыть" onclick="Rating.skipReview()">✕</button></div>
            <div class="rt-deal">${ava(rv.name, 44)}<div><b>${esc(rv.car_name)}</b><span>Продавец: ${esc(rv.name)} · ★ ${fmt(rv.rating)}</span></div></div>
            <div class="rt-q">Как прошла покупка?</div>
            <div class="rt-pick">${[1, 2, 3, 4, 5].map(n => `<button aria-label="${n}" class="${n <= rv.stars ? "on" : ""}" onclick="Rating.setStars(${n})">★</button>`).join("")}</div>
            <div class="rt-lbl">${rv.stars ? `${rv.stars} из 5 — ${LABELS[rv.stars]}` : "Поставь оценку"}</div>
            <div class="rt-sub">Что понравилось</div>
            <div class="rt-chips">${POS.map((t, i) => `<button class="${rv.tags.has(t) ? "on" : ""}" onclick="Rating.tag('p',${i})">${t}</button>`).join("")}</div>
            <div class="rt-sub">Что не понравилось</div>
            <div class="rt-chips">${NEG.map((t, i) => `<button class="${rv.tags.has(t) ? "on neg" : ""}" onclick="Rating.tag('n',${i})">${t}</button>`).join("")}</div>
            <textarea id="rt-text" maxlength="500" placeholder="Комментарий (необязательно)">${esc(rv.text || "")}</textarea>
            <p class="rt-note">Отзыв появится в профиле ${esc(rv.name)} и пересчитает рейтинг.</p>
            <button class="rt-send" ${rv.stars ? "" : "disabled"} onclick="Rating.sendReview()">Отправить отзыв</button>
        </div>`;
    }
    function keepText() { const t = document.getElementById("rt-text"); if (t) rv.text = t.value; }
    function setStars(n) { keepText(); rv.stars = n; drawReview(); }
    function tag(kind, i) { keepText(); const t = (kind === "p" ? POS : NEG)[i]; rv.tags.has(t) ? rv.tags.delete(t) : rv.tags.add(t); drawReview(); }
    function skipReview() { const el = document.getElementById("rt-review"); if (el) el.classList.remove("on"); rv = null; }
    async function sendReview() {
        keepText();
        try {
            const r = await api("/api/seller/review", { method: "POST", body: JSON.stringify({ car_id: rv.car_id, stars: rv.stars, tags: [...rv.tags], text: rv.text || "" }) });
            if (typeof toast === "function") toast(r.message, "success");
            skipReview();
        } catch (e) { if (typeof toast === "function") toast(e.message, "error"); }
    }

    // ---------- мой рейтинг в профиле ----------
    let filter = "all", rep = null;
    async function loadMine() {
        const el = document.getElementById("pf-rating");
        if (!el) return;
        try { rep = await api("/api/reputation"); } catch (e) { el.innerHTML = ""; return; }
        drawMine();
    }
    function drawMine() {
        const el = document.getElementById("pf-rating");
        if (!el || !rep) return;
        const d = rep, e = d.effect;
        const list = d.items.filter(r => filter === "all" || (filter === "buyers" ? r.role === "buyer" : r.role === "seller"));
        const sign = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + "%";
        el.innerHTML = `
            <div class="tk-sec"><b>👍 Мой рейтинг</b><small>${d.count ? `${d.count} ${plural(d.count, "отзыв", "отзыва", "отзывов")}` : "пока без отзывов"}</small></div>
            <div class="rt-card">
                <div class="rt-score">
                    <div class="rt-big"><b class="${d.rating != null && d.rating < 3.5 ? "low" : ""}">${fmt(d.rating)}</b>${stars(d.rating || 0)}</div>
                    <div class="rt-split">
                        <div><span>Как продавец</span><b>${d.as_seller != null ? "★ " + fmt(d.as_seller) : "—"}</b></div>
                        <div><span>Как покупатель</span><b>${d.as_buyer != null ? "★ " + fmt(d.as_buyer) : "—"}</b></div>
                        ${badge(d.badge, "me")}
                    </div>
                </div>
                ${d.tags && d.tags.length ? `<div class="rt-tags big">${d.tags.map(([t, n]) => `<span class="${BAD_TAGS.includes(t) ? "neg" : ""}">${esc(t)} · ${n}</span>`).join("")}</div>` : ""}
            </div>
            <div class="rt-card">
                <b class="rt-ct">Как рейтинг влияет на продажи</b>
                <div class="rt-eff">
                    <div><b class="${e.chance < 0 ? "minus" : e.chance > 0 ? "plus" : ""}">${e.chance ? sign(e.chance) : "как у всех"}</b><span>${e.chance ? "покупателей пишут" : "столько покупателей пишут"}</span></div>
                    <div><b class="${e.agree < 60 ? "minus" : "plus"}">${e.agree}%</b><span>соглашаются на сделку</span></div>
                </div>
                <p class="rt-note">Честно рассказывай о дефектах в чате — покупатель учтёт это в цене и не напишет плохой отзыв. Скрытый дефект, найденный после покупки, и грубость роняют рейтинг.</p>
            </div>
            ${d.items.length ? `<div class="rt-filter">${[["all", "Все"], ["buyers", "От покупателей"], ["sellers", "От продавцов"]].map(([k, t]) => `<button class="${filter === k ? "on" : ""}" onclick="Rating.filter('${k}')">${t}</button>`).join("")}</div>
                ${list.map(r => reviewCard(r, "")).join("") || `<div class="mk-empty small">Пока пусто</div>`}`
                : `<p class="rt-note">Отзывы появятся после первых сделок: их оставляют покупатели и продавцы.</p>`}`;
    }

    // ---------- профиль на Авторынке (как на Авито) ----------
    async function loadMarketProfile() {
        const el = document.getElementById("mkp-body");
        if (!el) return;
        if (!el.innerHTML) el.innerHTML = `<div class="mk-empty">Загружаем…</div>`;
        let listings = [];
        try {
            [rep, listings] = await Promise.all([api("/api/reputation"), api("/api/my-listings").catch(() => [])]);
        } catch (e) { el.innerHTML = `<div class="mk-empty">${esc(e.message)}</div>`; return; }
        myListings = listings;
        drawMarketProfile();
    }
    let myListings = [];
    function drawMarketProfile() {
        const el = document.getElementById("mkp-body");
        if (!el || !rep) return;
        const st = (typeof gameState !== "undefined" && gameState) || {};
        const nick = st.nickname || (typeof telegramNick === "function" && telegramNick()) || "Игрок";
        const d = rep, e = d.effect;
        const list = d.items.filter(r => filter === "all" || (filter === "buyers" ? r.role === "buyer" : r.role === "seller"));
        const sign = v => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + "%";
        const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initDataUnsafe && Telegram.WebApp.initDataUnsafe.user;
        const num = String(400000000 + (hash(String((tg && tg.id) || nick)) % 99999999)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
        el.innerHTML = `
            <div class="mkp-head">
                <span class="mkp-ava">${esc(String(nick).trim().charAt(0).toUpperCase())}</span>
                <b class="mkp-nick">${esc(nick)}</b>
                <span>На Авторынке с 2026 года</span>
                <span>Частное лицо</span>
                <span>Номер профиля ${num}</span>
                ${badge(d.badge, "me")}
            </div>
            <div class="mkp-cards">
                <button class="mkp-card" onclick="document.getElementById('mkp-reviews').scrollIntoView({behavior:'smooth'})">
                    <span class="mkp-rt"><b>${d.rating != null ? fmt(d.rating) : "0,0"}</b>${stars(d.rating || 0)}</span>
                    <small>${d.count ? `${d.count} ${plural(d.count, "отзыв", "отзыва", "отзывов")}` : "Нет отзывов"}</small>
                </button>
                <div class="mkp-card">
                    <span class="mkp-rt"><b>${e.agree}%</b><i class="mkp-bar"><u style="width:${e.agree}%;background:${e.agree < 60 ? "var(--red)" : "var(--green)"}"></u></i></span>
                    <small>Доверие покупателей</small>
                </div>
            </div>
            <div class="mkp-row"><span>Как продавец</span><b>${d.as_seller != null ? "★ " + fmt(d.as_seller) : "—"}</b></div>
            <div class="mkp-row"><span>Как покупатель</span><b>${d.as_buyer != null ? "★ " + fmt(d.as_buyer) : "—"}</b></div>
            <div class="mkp-row"><span>Покупатели пишут</span><b class="${e.chance < 0 ? "minus" : e.chance > 0 ? "plus" : ""}">${e.chance ? sign(e.chance) : "как у всех"}</b></div>
            <p class="rt-note mkp-note">Честно рассказывай о дефектах в чате — покупатель учтёт это и не напишет плохой отзыв. Скрытый дефект, найденный после покупки, и грубость роняют рейтинг, а с ним — число покупателей.</p>
            <div class="mkp-sec"><b>Мои объявления</b><small>${myListings.length}</small></div>
            ${myListings.length ? `<div class="rt-cars">${myListings.map(c => `
                <button class="rt-car" onclick="showScreen('myListings')">
                    ${typeof marketCarPhoto === "function" ? marketCarPhoto({ id: c.car_id, name: c.name, body: c.body, color_hex: c.color_hex }) : ""}
                    <b>${esc(c.name)}, ${c.year}</b>
                    <span>${rub(c.price)}</span>
                    <small>👁 ${Number(c.views || 0)} · 💬 ${Number(c.contacts || 0)}</small>
                </button>`).join("")}</div>`
                : `<div class="rt-none">Нет активных объявлений. <button class="mkp-link" onclick="showScreen('garage')">Выставить из гаража</button></div>`}
            <div class="mkp-sec" id="mkp-reviews"><b>Отзывы</b><small>${d.count}</small></div>
            ${d.tags && d.tags.length ? `<div class="rt-tags big">${d.tags.map(([t, n]) => `<span class="${BAD_TAGS.includes(t) ? "neg" : ""}">${esc(t)} · ${n}</span>`).join("")}</div>` : ""}
            ${d.items.length ? `<div class="rt-filter">${[["all", "Все"], ["buyers", "От покупателей"], ["sellers", "От продавцов"]].map(([k, t]) => `<button class="${filter === k ? "on" : ""}" onclick="Rating.filter('${k}')">${t}</button>`).join("")}</div>
                ${list.map(r => reviewCard(r, "")).join("") || `<div class="rt-none">Пока пусто</div>`}`
                : `<div class="rt-none">Отзывы появятся после сделок: их оставляют покупатели и продавцы.</div>`}`;
    }

    window.Rating = {
        sellerBlock, myBlock, openSeller, closeSeller, openCar, askReview, setStars, tag, skipReview, sendReview, loadMine,
        filter: k => { filter = k; if (document.getElementById("mkp-body")) drawMarketProfile(); drawMine(); }, stars, fmt, loadMarketProfile
    };
})();
