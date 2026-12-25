// «С нуля до империи»: сюжет и долг, статус и жизнь, музей легенд, а в блоке «Онлайн» —
// таблица лидеров, сезон с картой районов и онлайн-аукцион, где ставят только живые игроки.
window.Empire = (() => {
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const num = n => Math.round(Number(n) || 0).toLocaleString("ru-RU");
    const rub = n => `${num(n)} ₽`;
    const short = n => {
        n = Number(n) || 0; const a = Math.abs(n);
        if (a >= 1e9) return `${(n / 1e9).toFixed(a >= 1e10 ? 0 : 1).replace(/\.0$/, "").replace(".", ",")} млрд`;
        if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, "").replace(".", ",")} млн`;
        if (a >= 1e3) return `${Math.round(n / 1000)} тыс.`;
        return String(n);
    };
    const plural = (n, a, b, c) => { n = Math.abs(n) % 100; const k = n % 10; return n > 10 && n < 20 ? c : k > 1 && k < 5 ? b : k === 1 ? a : c; };
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };
    const post = (url, body) => api(url, { method: "POST", body: JSON.stringify(body || {}) });
    const CITY_SHORT = { "Санкт-Петербург": "Петербург", "Нижний Новгород": "Н. Новгород", "Ростов-на-Дону": "Ростов" };
    const cityName = c => CITY_SHORT[c] || c;
    const AVA = ["#ff9f32", "#5b8def", "#3ccf7a", "#e04b6b", "#a66cf0", "#2bb6b0", "#d4a72c", "#e0703d"];
    const yrs = y => window.I18N && I18N.lang === "en" ? String(y || "").replace("-е", "s") : (y || "");   // «2010-е» → «2010s»
    const BODY = { sedan: "седан", hatch: "хэтчбек", suv: "внедорожник", wagon: "универсал", coupe: "купе", van: "минивэн", pickup: "пикап" };
    const calm = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };

    let S = null;                  // последнее «empire» из /api/state
    const page = { leaders: { scope: "all", board: "profit", city: "" }, season: { city: "", sel: null }, museum: { pid: 0 } };

    // =================================================================
    // АНИМАЦИИ
    // =================================================================
    // Появление: дети контейнера выезжают по очереди. Через пару секунд класс снимаем,
    // чтобы тихие обновления (онлайн-данные) не проигрывали анимацию заново.
    function stagger(box, children = box && box.children) {
        if (!box || calm()) return;
        [...children].forEach((c, i) => c.style.setProperty("--i", Math.min(i, 14)));
        box.classList.remove("em-anim"); void box.offsetWidth; box.classList.add("em-anim");
        clearTimeout(box._animT);
        box._animT = setTimeout(() => box.classList.remove("em-anim"), 2600);
    }
    // Число «докручивается» до нового значения
    function tween(el, from, to, fmt, ms = 900) {
        if (!el) return;
        if (calm() || from === to) { el.textContent = fmt(to); return; }
        const t0 = performance.now();
        const step = now => {
            const k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
            el.textContent = fmt(Math.round(from + (to - from) * e));
            if (k < 1 && el.isConnected) requestAnimationFrame(step);
        };
        el.textContent = fmt(from);
        requestAnimationFrame(step);
    }
    function countUps(box) {
        if (!box) return;
        box.querySelectorAll("[data-cu]").forEach(el => {
            const to = Number(el.dataset.cu) || 0, kind = el.dataset.fmt;
            const fmt = kind === "short" ? short : kind === "rub" ? rub : num;
            tween(el, Number(el.dataset.from || 0), to, fmt);
        });
    }
    // Конфетти (или сердечки) из точки
    function burst(x, y, opts = {}) {
        if (calm()) return;
        const n = opts.n || 34, colors = opts.colors || ["#ffb454", "#ff7a18", "#39c98a", "#5b8def", "#e04b6b", "#ffd36a", "#a66cf0"];
        const box = document.createElement("div");
        box.className = "em-burst";
        box.style.left = `${x}px`; box.style.top = `${y}px`;
        for (let i = 0; i < n; i++) {
            const s = document.createElement("i");
            const a = Math.random() * Math.PI * 2, v = (opts.power || 1) * (50 + Math.random() * 130);
            s.style.setProperty("--x", `${Math.cos(a) * v}px`);
            s.style.setProperty("--y", `${Math.sin(a) * v * 0.8 - 70}px`);
            s.style.setProperty("--r", `${Math.random() * 760 - 380}deg`);
            s.style.animationDelay = `${Math.random() * 90}ms`;
            if (opts.emoji) { s.className = "e"; s.textContent = opts.emoji[i % opts.emoji.length]; }
            else s.style.background = colors[i % colors.length];
            box.appendChild(s);
        }
        document.body.appendChild(box);
        setTimeout(() => box.remove(), 1600);
    }
    const center = el => { if (!el) return [innerWidth / 2, innerHeight / 2]; const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    // фаза бесконечной анимации не сбрасывается, когда экран перерисовывается каждые несколько секунд
    const phase = ms => `animation-delay:-${Date.now() % ms}ms`;

    // ---------- игрок: аватар, онлайн, корона ----------
    const ava = (nick, pid, cls = "", online = false) =>
        `<span class="em-ava ${cls}" style="--c:${AVA[Math.abs(Number(pid) || 0) % AVA.length]}">${esc(String(nick || "?").trim().charAt(0).toUpperCase())}${online ? `<i class="em-on" title="в игре"></i>` : ""}</span>`;
    const crown = r => r && r.crown ? `<span class="em-crown" title="Топ перекуп прошлого сезона · ${esc(r.crown)}">👑</span>` : "";

    // ---------- автомобильный номер ----------
    // На номерах буквы, похожие на латинские: в английской версии показываем их латиницей, а не транслитом
    const PL_RU = "АВЕКМНОРСТУХ", PL_EN = "ABEKMHOPCTYX";
    const plLetters = s => window.I18N && I18N.lang === "en" ? s.replace(/[АВЕКМНОРСТУХ]/g, c => PL_EN[PL_RU.indexOf(c)]) : s;
    function plateHTML(plate, size = "") {
        if (!plate) return `<span class="em-plate none ${size}"><span class="pl-main">— — —</span></span>`;
        const [raw, reg] = String(plate).split(" ");
        const body = plLetters(raw);
        const tier = plateTier(raw);
        return `<span class="em-plate ${size} ${tier >= 3 ? "shine" : ""}"><span class="pl-main"><i>${esc(body[0])}</i>${esc(body.slice(1, 4))}<i>${esc(body.slice(4))}</i></span>`
            + `<span class="pl-reg"><b>${esc(reg)}</b><small>RUS<em></em></small></span></span>`;
    }
    function plateTier(body) {
        if (!body || body.length !== 6) return 0;
        const L = body[0] + body.slice(4), D = body.slice(1, 4);
        if (D === "001" && new Set(L).size === 1) return 4;
        if (["АМР", "ЕКХ", "ООО", "ВОР", "ННН", "ХХХ"].includes(L)) return 3;
        if (new Set(L).size === 1) return 2;
        return new Set(D).size === 1 ? 1 : 0;
    }

    // =================================================================
    // ГЛАВНОЕ МЕНЮ
    // =================================================================
    function applyState(st) {
        const e = st && st.empire;
        if (!e) return;
        S = e;
        const chip = $("menu-story");
        if (chip) {
            $("ms-ic").textContent = e.chapter_icon;
            $("ms-ch").textContent = e.chapter <= 5 ? `Глава ${e.chapter} из 5` : "Сюжет пройден";
            $("ms-title").textContent = e.chapter_title;
            $("ms-bar").style.width = `${e.pct}%`;
            $("ms-goal").innerHTML = e.ready ? `<b class="hot">🎁 Награда</b>`
                : e.debt > 0 ? `<small>долг</small><b>${short(e.debt)} ₽</b>` : `<small>глава</small><b>${e.pct}%</b>`;
            chip.classList.toggle("ready", !!e.ready);
        }
        const life = $("menu-life");
        if (life) {
            life.innerHTML = `
                <button class="ml-house" onclick="showScreen('life')"><i>${e.house_icon}</i><span><small>живу</small>${esc(e.house_title)}</span></button>
                <button class="ml-car" onclick="showScreen('life')">${plateHTML(e.plate, "sm")}<small>${e.car ? esc(e.car.name) : "выбери личную тачку"}</small></button>`;
        }
        if (window.MenuCar && MenuCar.setColor) MenuCar.setColor(e.car ? e.car.color_hex : null);
        if (window.MenuCar && MenuCar.setCar) MenuCar.setCar(e.car || null);     // своя 3D-модель, если она есть
        if (window.MenuCar && MenuCar.setPlate) MenuCar.setPlate(e.car ? (e.car.plate || e.plate) : null);   // у легенды — её номер
        const badge = $("badge-story");
        if (badge) badge.classList.toggle("hidden", !(e.ready || e.biz_ready >= 1000));
        const sd = $("mo-season");
        if (sd && !(e.war && e.war.on)) { sd.textContent = e.districts ? `🏳️${e.districts}` : `${e.season_days} дн.`; sd.classList.remove("hidden"); }
        renderOnline();
    }

    // Блок «Онлайн» в меню: сколько людей в игре и что с торгами. Обновляется с каждой отметкой телефона.
    function renderOnline(online) {
        const e = S;
        if (!e) return;
        if (online != null) e.online = online;
        const cnt = $("mo-count");
        if (cnt) cnt.textContent = `${num(e.online || 0)} в игре`;
        // «Торги»: свой билет, «LIVE» в первые минуты часа или время следующих торгов
        const mt = document.querySelector(".menu-online .mo-hot");
        if (mt) {
            const live = mskMin() < 6;
            mt.textContent = e.mp_ticket ? `🎟️${e.mp_ticket}` : live ? "LIVE" : mskNext();
            mt.classList.toggle("off", !e.mp_ticket && !live);
        }
    }

    // Блок «Статус и жизнь» в профиле
    function profileHTML() {
        const e = S;
        if (!e) return "";
        return `<div class="em-pf" onclick="showScreen('life')">
            <div class="em-pf-h"><b>👔 Статус и жизнь</b><span>${esc(e.prestige_title)} · ${e.prestige} очк. ›</span></div>
            <div class="em-pf-row">
                <div class="em-pf-it"><i>${e.house_icon}</i><small>Жильё</small><b>${esc(e.house_title)}</b></div>
                <div class="em-pf-it"><small>Номер</small>${plateHTML(e.plate, "sm")}</div>
            </div>
            <div class="em-pf-row">
                <div class="em-pf-it wide"><i>🚘</i><small>Личная тачка</small><b>${e.car ? esc(e.car.name) : "не выбрана"}</b></div>
                <div class="em-pf-it"><i>🏛️</i><small>Музей</small><b>${e.museum} / 10</b></div>
            </div>
            ${e.title ? `<div class="em-pf-title">👑 ${esc(e.title)}</div>` : ""}
        </div>
        <div class="em-pf-story" onclick="showScreen('story')"><span>${e.chapter_icon}</span><div><small>Сюжет · глава ${Math.min(5, e.chapter)} из 5</small><b>${esc(e.chapter_title)}</b><div class="tk-pb"><i style="width:${e.pct}%"></i></div></div><em>›</em></div>`;
    }

    // =================================================================
    // СЮЖЕТ «С НУЛЯ ДО ИМПЕРИИ»
    // =================================================================
    let D = null;

    async function loadStory(anim = true) {
        const box = $("story-body");
        const prevDebt = D ? D.story.debt : null;
        if (!D) box.innerHTML = `<p class="muted">Загружаем сюжет…</p>`;
        try { D = await api("/api/empire"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        const st = D.story, cur = st.current, biz = D.biz;
        const path = st.chapters.map((c, i) => `${i ? `<i class="em-link ${c.state !== "lock" ? "on" : ""}" style="--n:${i}"></i>` : ""}<div class="em-node ${c.state}" style="--n:${i}"><span>${c.state === "done" ? "✓" : c.icon}</span><small>${esc(c.title)}</small></div>`).join("");
        const goals = cur ? cur.goals.map(g => {
            const pct = Math.min(100, g.value / Math.max(1, g.goal) * 100);
            return `<div class="em-goal ${g.value >= g.goal ? "ok" : ""}"><div><b>${g.value >= g.goal ? "✅" : "▫️"} ${esc(g.title)}</b>
                <small>${g.money ? `${rub(g.value)} / ${rub(g.goal)}` : `${num(g.value)} / ${num(g.goal)}`}</small></div>
                <div class="tk-pb"><i style="width:${pct}%"></i></div></div>`;
        }).join("") : "";
        const rw = cur ? [cur.reward.money ? `💰 ${rub(cur.reward.money)}` : "", cur.reward.xp ? `⭐ ${num(cur.reward.xp)} XP` : "",
                          cur.reward.title ? `👑 титул «${esc(cur.reward.title)}»` : ""].filter(Boolean) : [];
        box.innerHTML = `
            <div class="em-hero story">
                <small class="em-kicker">СЮЖЕТ</small>
                <h2>С нуля до империи</h2>
                <p>Пять глав: от долга и общаги до своего автосалона и музея легенд.</p>
                <div class="em-path">${path}</div>
            </div>
            ${cur ? `<div class="em-chapter ${cur.ready ? "ready" : ""}">
                <div class="em-ch-h"><span>${cur.icon}</span><div><small>Глава ${cur.n} из 5</small><b>${esc(cur.title)}</b></div></div>
                <p class="em-quote">${esc(cur.story)}</p>
                <div class="em-goals">${goals}</div>
                <div class="em-reward"><small>Награда за главу</small><div>${rw.map(r => `<span>${r}</span>`).join("")}</div>
                    <em>Откроется: ${esc(cur.unlock)}</em></div>
                ${cur.ready ? `<button class="primary-button em-claim" id="em-claim" onclick="Empire.claim()">🎁 Забрать награду и открыть главу ${cur.n + 1}</button>` : ""}
            </div>` : `<div class="em-chapter ready"><div class="em-ch-h"><span>👑</span><div><small>Сюжет пройден</small><b>Ты — Легенда рынка</b></div></div></div>`}
            ${st.debt > 0 ? debtHTML(st) : ""}
            ${bizHTML(biz, st)}
            <div class="tk-sec"><b>Все главы</b><small>${st.chapters.filter(c => c.state === "done").length} из 5 пройдено</small></div>
            ${st.chapters.map(c => `<div class="em-chrow ${c.state}"><span>${c.state === "lock" ? "🔒" : c.icon}</span>
                <div><b>Глава ${c.n} · ${esc(c.title)}</b><small>${c.state === "done" ? "✓ пройдена" : c.state === "cur" ? "сейчас" : `откроется после главы ${c.n - 1}`}</small>
                ${c.state !== "lock" ? "" : `<small class="em-unl">Цели: ${c.goals.map(g => esc(g.title)).join(" · ")}</small>`}</div></div>`).join("")}`;
        if (anim) stagger(box);
        const dn = $("em-debt-num");
        if (dn) tween(dn, prevDebt ?? st.debt_total, st.debt, rub, prevDebt == null ? 1100 : 800);
    }

    function debtHTML(st) {
        const paid = st.debt_total - st.debt, pct = paid / Math.max(1, st.debt_total) * 100;
        const bal = D ? D.balance : 0;
        const opts = [10000, 50000].filter(v => v < st.debt && v <= bal);
        return `<div class="em-debt" id="em-debt">
            <div class="em-debt-h"><span class="em-ashot">🧔</span><div><small>Долг Ашоту</small><b id="em-debt-num">${rub(st.debt)}</b></div>
                <em>${Math.round(pct)}%<small>возвращено</small></em></div>
            <div class="em-debt-bar"><i style="width:${pct}%"></i></div>
            <p>«Брат, я не тороплю. Но и не забываю» — пока долг не закрыт, жильё, номера и бизнес недоступны.</p>
            <div class="em-debt-btns">
                ${opts.map(v => `<button class="secondary-button" onclick="Empire.repay(${v})">Отдать ${short(v)}</button>`).join("")}
                <button class="primary-button" ${bal < 1000 ? "disabled" : ""} onclick="Empire.repay(${Math.min(st.debt, bal)})">${bal >= st.debt ? `Закрыть долг · ${rub(st.debt)}` : `Отдать всё · ${rub(bal)}`}</button>
            </div></div>`;
    }

    function bizHTML(b, st) {
        const ch = st.chapter;
        const card = (key, icon, title, price, perDay, open, owned, need) => `<div class="em-biz ${owned ? "own" : open ? "" : "lock"}">
            <span class="em-biz-ic">${owned ? icon : open ? icon : "🔒"}</span>
            <div><b>${title}</b><small>${owned ? `приносит ${rub(perDay)} за игровые сутки` : open ? `${rub(price)} · доход ${rub(perDay)} в сутки` : need}</small></div>
            ${owned ? `<em class="ok">✓</em>` : open ? `<button class="primary-button small-button" onclick="Empire.buyBiz('${key}')">Купить</button>` : ""}
        </div>`;
        return `<div class="tk-sec"><b>💼 Свой бизнес</b><small>доход капает, пока ты играешь</small></div>
            <div class="em-bizbox">
                ${card("sto", "🔧", "СТО", b.sto_price, b.sto_day, ch >= 3 && st.debt <= 0, b.sto, "откроется в главе 3")}
                ${card("salon", "🏬", "Автосалон", b.salon_price, b.salon_day, ch >= 4 && st.debt <= 0, b.salon, "откроется в главе 4")}
                ${b.per_day ? `<div class="em-cash" id="em-cash"><div><small>Накопилось (максимум за 7 суток — ${short(b.cap)} ₽)</small><b>${rub(b.ready)}</b></div>
                    <button class="primary-button small-button" ${b.ready < 1000 ? "disabled" : ""} onclick="Empire.collect()">Забрать</button></div>` : ""}
            </div>`;
    }

    async function claim() {
        const [x, y] = center($("em-claim"));
        try {
            const r = await post("/api/story/claim");
            haptic("success"); burst(x, y, { n: 60, power: 1.4 });
            toast(r.message, "success", 5000);
            await refresh(); loadStory();
        } catch (e) { toast(e.message, "error"); }
    }
    async function repay(amount) {
        if (!(await askConfirm(`Отдать Ашоту ${rub(amount)}?`))) return;
        try {
            const r = await post("/api/story/repay", { amount });
            haptic("success");
            if (r.debt === 0) { const [x, y] = center($("em-debt")); burst(x, y, { n: 70, power: 1.5 }); }
            toast(r.message, "success", 4000);
            await refresh(); loadStory(false);
        } catch (e) { toast(e.message, "error"); }
    }
    async function buyBiz(key) {
        const b = D.biz, price = key === "sto" ? b.sto_price : b.salon_price;
        if (!(await askConfirm(`${key === "sto" ? "Купить лицензию СТО" : "Открыть свой автосалон"} за ${rub(price)}?`))) return;
        try {
            const r = await post("/api/biz/buy", { key });
            haptic("success"); burst(innerWidth / 2, innerHeight / 2, { n: 60, power: 1.4 });
            toast(r.message, "success", 4500); await refresh(); loadStory(false);
        } catch (e) { toast(e.message, "error"); }
    }
    async function collect() {
        const [x, y] = center($("em-cash"));
        try {
            const r = await post("/api/biz/collect");
            haptic("success"); burst(x, y, { emoji: ["💵", "💰", "🪙"], n: 18 });
            toast(r.message, "success"); await refresh(); loadStory(false);
        } catch (e) { toast(e.message, "error"); }
    }
    const refresh = () => (window.loadState ? loadState().catch(() => {}) : Promise.resolve());

    // =================================================================
    // СТАТУС И ЖИЗНЬ
    // =================================================================
    let L = null;

    async function loadLife(anim = true) {
        const box = $("life-body");
        const before = L ? L.status.prestige : null;
        if (!L) box.innerHTML = `<p class="muted">Загружаем…</p>`;
        try { L = await api("/api/status/shop"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        const s = L.status;
        const nextT = L.prestige_titles.find(t => t.points > s.prestige);
        const lock = L.locked ? `<div class="em-lockline">🔒 Пока висит долг Ашоту (${rub(L.debt)}), покупать жильё и номера нельзя</div>` : "";
        box.innerHTML = `
            <div class="em-hero life">
                <small class="em-kicker">СТАТУС</small>
                <h2>${esc(s.prestige_title)}</h2>
                <p><b data-cu="${s.prestige}" data-from="${before ?? 0}">${s.prestige}</b> очк. статуса${nextT ? ` · до «${esc(nextT.title)}» ещё ${nextT.points - s.prestige}` : " · выше только легенды"}</p>
                <div class="em-life-sum">
                    <div><i>${s.house_icon}</i><small>Жильё</small><b>${esc(s.house_title)}</b></div>
                    <div>${plateHTML(s.plate, "sm")}<small>Номер</small></div>
                    <div><i>🚘</i><small>Личная</small><b>${s.car ? esc(s.car.name) : "—"}</b></div>
                </div>
                <div class="em-ptitles">${L.prestige_titles.map(t => `<span class="${s.prestige >= t.points ? "on" : ""}">${esc(t.title)}</span>`).join("")}</div>
            </div>
            ${lock}
            <div class="tk-sec"><b>🏠 Жильё</b><small>старое продаётся за полцены</small></div>
            <div class="em-houses">${L.houses.map(h => `<div class="em-house ${h.state}" data-key="${esc(h.key)}">
                <span class="em-h-ic">${h.icon}</span>
                <div><b>${esc(h.title)}</b><small>${esc(h.sub)}</small></div>
                ${h.state === "own" ? `<em class="ok">живу тут</em>` : h.state === "past" ? `<em>✓</em>`
                    : `<button class="em-buy" ${L.locked ? "disabled" : ""} onclick="Empire.house('${h.key}')"><small>${h.pay < h.price ? "доплата" : "цена"}</small>${short(h.pay)} ₽</button>`}
            </div>`).join("")}</div>
            <div class="tk-sec"><b>🔢 Номера</b><small>новые предложения каждый день</small></div>
            <div class="em-plates">${L.plates.map(p => `<div class="em-pl t${p.tier} ${p.mine ? "mine" : ""}" data-plate="${esc(p.plate)}">
                ${plateHTML(p.plate)}<div class="em-pl-i"><small>${esc(p.tier_name)}</small><b>${short(p.price)} ₽</b></div>
                ${p.mine ? `<em class="ok">твой</em>` : `<button class="em-buy sm" ${L.locked ? "disabled" : ""} onclick="Empire.plate('${esc(p.plate)}', ${p.price})">Купить</button>`}
            </div>`).join("")}</div>
            <div class="tk-sec"><b>🚘 Личная тачка</b><small>стоит в главном меню</small></div>
            ${L.cars.length ? `<div class="em-cars">${L.cars.map(c => `<button class="em-car ${c.id === L.car_id ? "on" : ""}" data-car="${c.id}" onclick="Empire.pickCar(${c.id === L.car_id ? "null" : c.id})">
                <div class="em-car-ph">${window.marketCarPhoto ? marketCarPhoto(c) : ""}</div>
                <b>${esc(c.name)}</b><small>${c.year} · ${esc(c.color || "")}</small>${c.id === L.car_id ? `<em>✓ личная</em>` : ""}</button>`).join("")}</div>`
                : `<p class="muted em-empty">В гараже пока пусто — купи машину, и сможешь ездить на ней сам.</p>`}`;
        if (anim) stagger(box);
        countUps(box);
    }

    async function house(key) {
        const h = L.houses.find(x => x.key === key);
        if (!(await askConfirm(`Переехать: ${h.title}? ${h.pay < h.price ? `Старое жильё продаём за ${rub(L.old_back)}, доплата ${rub(h.pay)}` : `Цена ${rub(h.pay)}`}`))) return;
        try {
            const r = await post("/api/status/house", { key });
            haptic("success"); toast(r.message, "success", 4000);
            await refresh(); await loadLife(false);
            const el = document.querySelector(`.em-house[data-key="${key}"]`);
            if (el) { el.classList.add("em-new"); const [x, y] = center(el); burst(x, y, { n: 48 }); }
        } catch (e) { toast(e.message, "error"); }
    }
    async function plate(p, price) {
        if (!(await askConfirm(`Купить номер ${p} за ${rub(price)}? Старый номер сдаётся.`))) return;
        try {
            const r = await post("/api/status/plate", { plate: p });
            haptic("success"); toast(r.message, "success");
            await refresh(); await loadLife(false);
            const el = document.querySelector(`.em-pl[data-plate="${CSS.escape(p)}"] .em-plate`);
            if (el) { el.classList.add("em-flip"); const [x, y] = center(el); burst(x, y, { n: 40 }); }
        } catch (e) { toast(e.message, "error"); }
    }
    async function pickCar(id) {
        try {
            const r = await post("/api/status/car", { car_id: id });
            hapt(); toast(r.message, "success");
            await refresh(); await loadLife(false);
            const el = id && document.querySelector(`.em-car[data-car="${id}"]`);
            if (el) { el.classList.add("em-new"); const [x, y] = center(el); burst(x, y, { n: 22, emoji: ["🔑", "✨"] }); }
        } catch (e) { toast(e.message, "error"); }
    }

    // =================================================================
    // МУЗЕЙ ЛЕГЕНД
    // =================================================================
    const SIL = `<svg viewBox="0 0 120 46" class="em-sil"><path d="M8 34c0-5 3-8 9-9l14-3 12-9c3-2 6-3 10-3h22c5 0 8 1 11 4l9 8 13 2c5 1 7 4 7 8v4H8z"/><circle cx="31" cy="37" r="7"/><circle cx="91" cy="37" r="7"/></svg>`;

    // 3D-зал (museum3d.js): скрипт подгружаем при первом заходе; без WebGL или по выбору игрока — прежний зал карточками
    let mu3dP = null, museumCtl = null, museumOpts = {};
    function loadMuseum3D() {
        if (window.Museum3D) return Promise.resolve();
        if (!mu3dP) mu3dP = new Promise((res, rej) => {
            const s = document.createElement("script");
            s.src = Assets.url("museum3d.js"); s.onload = res; s.onerror = () => { mu3dP = null; rej(new Error("3D-музей не загрузился")); };
            document.head.appendChild(s);
        });
        return mu3dP;
    }
    const flat = v => { try { if (v !== undefined) localStorage.setItem("mu-2d", v ? "1" : "0"); return localStorage.getItem("mu-2d") === "1"; } catch (e) { return !!v; } };
    const can3D = () => { try { return !!(window.Meet3D && Meet3D.supported()); } catch (e) { return false; } };
    function museumMode(m) { closePanel(); flat(m === "2d"); if (window.Museum3D) Museum3D.destroy(); museumCtl = null; loadMuseum(null, true); }
    // зал на весь экран: шапку прячем, страницу не листаем
    function fullMuseum(on) {
        $("screen-museum")?.classList.toggle("mu-full", !!on);
        document.documentElement.classList.toggle("mu-lock", !!on);
        if (on) window.scrollTo(0, 0);
    }
    let lastList = null, muLeave = 0;
    const muDock = m => m.mine
        ? [{k: "howto", html: "<i>📜</i> Где искать"}, {k: "players", html: "<i>🏛️</i> Музеи игроков"}]
        : [{k: "like", cls: "like" + (m.liked ? " on" : ""), html: `<i>${m.liked ? "❤️" : "🤍"}</i> ${m.liked ? "Нравится" : "Лайкнуть"} <em>${m.likes}</em>`},
           {k: "home", html: "<i>🏛️</i> Мой музей"}];
    // выезжающая панель поверх зала: «Где искать легенды» и «Музеи игроков»
    function muPanel(kind) {
        const m = lastMuseum; if (!m) return;
        let p = $("mu-pan");
        if (!p) {
            p = document.createElement("div"); p.id = "mu-pan"; p.className = "em-modal mu-pan-modal";
            p.onclick = e => { if (e.target === p) closePanel(); };
            document.body.appendChild(p);
        }
        const head = (ico, t, sub) => `<div class="mu-pan-h"><i>${ico}</i><div><b>${t}</b><small>${sub}</small></div><button class="mu-pan-x" onclick="Empire.closePanel()" aria-label="Закрыть">✕</button></div>`;
        const html = kind === "howto"
            ? head("📜", "Где искать легенды", `${m.count} из ${m.total} уже в музее`) + howtoHTML(m)
              + `<button class="mu-switch big" onclick="Empire.museumMode('2d')">🗂 Показать зал списком</button>`
            : head("🏛️", "Музеи игроков", "заходи в гости и ставь лайки")
              + `<div class="mu-pan-me"><b>${m.count ? "#" + m.rank : "—"}</b><span>Твой музей: ${m.count} из ${m.total} · ❤️ ${m.likes} · 👁 ${m.visits}</span></div>`
              + (lastList ? listHTML(m, lastList) : `<p class="muted">Загружаем…</p>`);
        p.innerHTML = `<div class="em-sheet mu-pan"><div class="sheet-handle"></div>${html}</div>`;
        p.classList.add("on"); hapt();
        stagger(p.querySelector(".em-list") || p.querySelector(".em-howto"));
        // потянуть панель за ручку вниз — закрыть
        const sh = p.querySelector(".mu-pan");
        let y0 = null, dy = 0;
        sh.addEventListener("pointerdown", e => { if (sh.scrollTop > 0 || !e.target.closest(".sheet-handle, .mu-pan-h")) return; y0 = e.clientY; dy = 0; sh.style.transition = "none"; });
        sh.addEventListener("pointermove", e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; });
        const up = () => { if (y0 == null) return; y0 = null; sh.style.transition = "transform .25s ease"; sh.style.transform = ""; if (dy > 70) closePanel(); };
        sh.addEventListener("pointerup", up); sh.addEventListener("pointercancel", up);
    }
    function closePanel() { const p = $("mu-pan"); if (p) p.classList.remove("on"); }

    const howtoHTML = m => `
            <div class="em-howto" id="em-howto">
                <b>Где искать легенды</b>
                <div><span>🌐</span><p>Онлайн-аукцион: в каждой часовой партии с шансом <b>${m.legend_chance}%</b> под покрывалом — экспонат музея</p></div>
                <div><span>🛒</span><p>Обычный авторынок: одна легенда продаётся там за <b>1 000 000 000 ₽</b> — заработай и забери</p></div>
                <div><span>🏁</span><p>Сезон: лучший перекуп города в конце недели получает <b>случайную легенду</b>, которой у него ещё нет</p></div>
                <div><span>📜</span><p>У каждой легенды своя история — нажми на постамент, когда поставишь её в музей</p></div>
                <small>Купленная легенда сразу встаёт на постамент: продать её нельзя.${m.total > m.legends_ready ? ` Ещё ${m.total - m.legends_ready} ${plural(m.total - m.legends_ready, "легенда", "легенды", "легенд")} — скоро.` : ""}</small>
            </div>`;
    const listHTML = (m, list) => list ? `<div class="tk-sec"><b>🏛️ Музеи игроков</b><small>заходи в гости и ставь лайки</small></div>
                <div class="em-list">${list.rows.length ? list.rows.slice(0, 15).map((r, i) => `<button class="em-row" style="--r:${i}" onclick="Empire.openMuseum(${r.pid})">
                    ${ava(r.nick, r.pid, "", r.online)}<div><b>${esc(r.nick)}${crown(r)}</b><small>${r.level} ур. · ${esc(cityName(r.city || ""))}</small></div>
                    <em><b>${r.count}/${list.total}</b><span class="em-sub">❤️ ${r.likes} · 👁 ${r.visits}</span></em></button>`).join("")
                    : `<p class="muted em-empty">Пока никого — позови друзей в игру.</p>`}</div>` : "";

    async function loadMuseum(pid, anim = true) {
        if (pid !== undefined && pid !== null) page.museum.pid = pid || 0;
        const box = $("museum-body");
        const use3D = can3D() && !flat();
        if (use3D) fullMuseum(true);
        if (use3D && !box.querySelector(".mu-stage")) box.innerHTML = `<div class="mu-stage"><div class="mu-load"><i></i><span>Открываем музей…</span></div></div>`;
        else box.innerHTML = box.innerHTML || `<p class="muted">Открываем музей…</p>`;
        let m, list = null;
        try {
            m = await api(`/api/museum?pid=${page.museum.pid}`);
            lastMuseum = m;
            if (m.mine) list = await api("/api/museums");
        } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        if (use3D) {
            const o = m.owner || {};
            if (list) lastList = list;
            fullMuseum(true);
            box.innerHTML = `<div class="mu-stage" id="mu-stage"></div>`;
            const unveil = museumOpts.unveil;
            museumOpts = {};
            try {
                await loadMuseum3D();
                if (currentScreen !== "museum" || !$("mu-stage")) return;
                museumCtl = await Museum3D.mount($("mu-stage"), m, {
                    unveil, startSlot: unveil, dock: muDock(m),
                    onBack: () => goMenu(),
                    onDock: (k, el) => {
                        if (k === "howto" || k === "players") muPanel(k);
                        else if (k === "like") like(o.pid, el);
                        else if (k === "home") openMuseum(0);
                    },
                    onHint: () => muPanel("howto"),
                    onSoon: () => toast("Эта легенда появится в следующих обновлениях", "info", 3000),
                    onFail: () => { flat(true); museumCtl = null; loadMuseum(null, false); },
                });
            } catch (e) { console.warn(e); flat(true); loadMuseum(null, false); }
            return;
        }
        const o = m.owner || {};
        fullMuseum(false);
        box.innerHTML = `
            <div class="em-hero museum">
                <small class="em-kicker">${m.mine ? "ТВОЙ МУЗЕЙ" : "МУЗЕЙ ИГРОКА"}</small>
                <h2>${m.mine ? "Музей легенд" : `Музей · ${esc(o.nick)}`}${crown(o)}</h2>
                <p>10 редких машин со своими историями. Полная коллекция — титул <b>«${esc(m.title)}»</b>${!m.mine && o.online ? ` · <span class="em-live-on">в игре</span>` : ""}</p>
                <div class="em-mus-stats">
                    <div><b><span data-cu="${m.count}">${m.count}</span><small>/${m.total}</small></b><small>собрано</small></div>
                    <div><b id="em-likes" data-cu="${m.likes}">${m.likes}</b><small>❤️ лайков</small></div>
                    <div><b data-cu="${m.visits}">${m.visits}</b><small>👁 гостей</small></div>
                    <div><b>${m.count ? "#" + m.rank : "—"}</b><small>место</small></div>
                </div>
                ${m.mine ? "" : `<button class="em-like ${m.liked ? "on" : ""}" id="em-like" onclick="Empire.like(${o.pid})">${m.liked ? "❤️ Тебе нравится" : "🤍 Нравится музей"}</button>`}
                ${can3D() ? `<button class="mu-switch big" onclick="Empire.museumMode('3d')">🏛️ Открыть 3D-зал</button>` : ""}
            </div>
            <div class="em-hall">${m.slots.map((s, i) => `<div class="em-ped ${s.have ? "have" : ""}" style="--i:${i}${s.have ? `;--car:${s.color_hex}` : ""}" onclick="Empire.legend(${i})">
                <div class="em-spot" style="animation-delay:${(i * 0.37) % 2.2}s"></div>
                <div class="em-ped-car">${s.have && window.CarArt ? CarArt.svg({ ...s, price: s.value }) : SIL}<span style="animation-delay:${(i * 0.29) % 2.4}s">${s.have ? "" : "?"}</span></div>
                <div class="em-ped-base"><small>Легенда №${s.n}</small><b>${s.have ? esc(s.name) : s.known ? "Не найдена" : "Скоро"}</b></div>
            </div>`).join("")}</div>
            ${howtoHTML(m)}
            ${list ? listHTML(m, list) : `<button class="secondary-button em-wide" onclick="Empire.openMuseum(0)">‹ В свой музей</button>`}`;
        if (anim) stagger(box);
        if (anim) countUps(box);
    }
    let lastMuseum = null;
    function legend(i, tries = 0) {
        // новая легенда в 3D: открываем зал и торжественно снимаем чехол
        if (can3D() && !flat() && !tries) { openMuseum(0, {unveil: i}); return; }
        const s = lastMuseum?.slots?.[i];
        // музей ещё грузится (сразу после покупки) — подождём
        if ((!s || !s.have) && tries > 0 && tries < 12) { setTimeout(() => legend(i, tries + 1), 400); return; }
        if (!s) return;
        if (!s.have) { toast(s.known ? `🔒 ${s.hint || "Легенда пока не найдена"}` : "Эта легенда появится в следующих обновлениях", "info", 3500); return; }
        const plate = s.plate ? `<div class="em-leg-plate">${esc(s.plate)}</div>` : "";
        const el = document.createElement("div");
        el.className = "em-leg-card";
        el.innerHTML = `<div class="em-leg-in" style="--car:${s.color_hex}">
            <small class="em-kicker">ЛЕГЕНДА №${s.n} · ${s.year}</small>
            <div class="em-leg-sil">${window.CarArt ? CarArt.svg({ ...s, price: s.value }) : SIL}</div>${plate}
            <h3>${esc(s.name)}</h3>
            <p>${esc(s.story || "")}</p>
            <div class="em-leg-val">Оценка: <b>${Number(s.value).toLocaleString("ru-RU")} ₽</b></div>
            <button class="primary-button em-wide">Закрыть</button></div>`;
        el.onclick = e => { if (e.target === el || e.target.closest("button")) el.remove(); };
        document.body.appendChild(el);
        try { haptic("success"); } catch (e) {}
    }
    async function preloadMuseum() { try { lastMuseum = await api("/api/museum?pid=0"); } catch (e) {} }
    function openMuseum(pid, o) {
        closeCard(); closePanel(); page.museum.pid = pid || 0; lastMuseum = null; museumOpts = o || {};
        if (window.Museum3D) Museum3D.destroy();
        museumCtl = null;
        if (currentScreen !== "museum") showScreen("museum"); else loadMuseum();
    }
    async function like(pid, el) {
        const btn = el || $("em-like");
        const [x, y] = btn ? center(btn) : [innerWidth / 2, innerHeight / 3];
        try {
            const r = await post("/api/museum/like", { car_id: pid });
            hapt("medium");
            if (r.liked) burst(x, y, { emoji: ["❤️", "💖", "✨"], n: 16 });
            if (museumCtl && lastMuseum) { lastMuseum.liked = r.liked; lastMuseum.likes = r.likes; museumCtl.update(lastMuseum, muDock(lastMuseum)); return; }
            await loadMuseum(null, false);
            const e2 = $("em-likes"); if (e2) { e2.classList.remove("em-pop"); void e2.offsetWidth; e2.classList.add("em-pop"); }
        } catch (e) { toast(e.message, "error"); }
    }

    // =================================================================
    // ТАБЛИЦА ЛИДЕРОВ (онлайн, обновляется сама)
    // =================================================================
    const BOARD = {
        ach: { icon: "🏆", title: "Достижения", fmt: "num", unit: "очк.", sub: r => r.v2 ? `🔥 ${r.v2} ${plural(r.v2, "сложное", "сложных", "сложных")}` : "",
               note: "Обычное достижение — 1 очко, очень сложное — 5, легендарное — 25" },
        museum: { icon: "🏛️", title: "Музей", fmt: "num", unit: "/10", sub: r => `❤️ ${r.v2}`, note: "Сколько легенд из 10 собрано в музее" },
        balance: { icon: "💰", title: "Баланс", fmt: "short", unit: "₽", sub: () => "", note: "Сколько денег на счету прямо сейчас" },
        profit: { icon: "📈", title: "Прибыль", fmt: "short", unit: "₽", sub: r => r.v2 > 0 ? `рекорд +${short(r.v2)}` : "", note: "Чистая прибыль со всех продаж" },
        season: { icon: "⚔️", title: "Сезон", fmt: "num", unit: "очк.", sub: r => `${r.v2} ${plural(r.v2, "продажа", "продажи", "продаж")}${r.districts ? ` · 🏳️ ${r.districts}` : ""}`, note: "Очки сезона за продажи — «Топ перекуп города»" },
    };
    const val = (B, r, cu) => `<span ${cu ? `data-cu="${r.value}" data-fmt="${B.fmt}"` : ""}>${B.fmt === "short" ? short(r.value) : num(r.value)}</span> <small>${B.unit}</small>`;
    let LB = null, live = null;

    async function loadLeaders(anim = true) {
        const box = $("leaders-body"), P = page.leaders;
        if (!box.innerHTML) box.innerHTML = `<p class="muted">Загружаем таблицу…</p>`;
        let d;
        try { d = await api(`/api/leaders?board=${P.board}&scope=${P.scope}&city=${encodeURIComponent(P.city || "")}`); }
        catch (e) { if (anim) box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        if (!anim && currentScreen !== "leaders") return;
        LB = d;
        P.city = d.city || P.city;
        const B = BOARD[d.board];
        const top = d.rows.slice(0, 3), rest = d.rows.slice(3);
        const podium = [top[1], top[0], top[2]].map((r, k) => r ? `<button class="em-pod p${[2, 1, 3][k]} ${r.me ? "me" : ""}" onclick="Empire.card(${r.pid})">
            ${ava(r.nick, r.pid, "lg", r.online)}<span class="em-medal">${["🥈", "🥇", "🥉"][k]}</span>
            <b>${esc(r.nick)}${crown(r)}</b><em>${val(B, r, anim)}</em><div class="em-pod-col"><span>${[2, 1, 3][k]}</span></div></button>` : `<div class="em-pod empty"></div>`).join("");
        const y = window.scrollY;
        box.innerHTML = `
            <div class="em-seg">
                <button class="${P.scope === "all" ? "on" : ""}" onclick="Empire.lb('scope','all')">🌍 Вся игра</button>
                <button class="${P.scope === "city" ? "on" : ""}" onclick="Empire.lb('scope','city')">🏙️ По городам</button>
            </div>
            ${P.scope === "city" ? `<div class="em-chips">${d.cities.map(c => `<button class="${c === d.city ? "on" : ""}" onclick="Empire.lb('city','${esc(c)}')">${esc(cityName(c))}</button>`).join("")}</div>` : ""}
            <div class="em-tabs">${Object.entries(BOARD).map(([k, b]) => `<button class="${k === d.board ? "on" : ""}" onclick="Empire.lb('board','${k}')"><i>${b.icon}</i>${b.title}</button>`).join("")}</div>
            <div class="em-lb-note"><span class="em-live"><i style="${phase(1600)}"></i>онлайн · ${num(d.online_now)} в игре</span>${B.icon} ${esc(B.note)}${P.scope === "city" ? ` · ${esc(d.city)}` : ""}${d.board === "season" ? ` · сезон ${d.season}` : ""}</div>
            ${d.rows.length ? `<div class="em-podium">${podium}</div>
            <div class="em-list">${rest.map((r, i) => rowHTML(r, B, i)).join("")}</div>`
            : `<div class="em-none">Здесь пока никого. Стань первым!</div>`}
            ${d.me && d.me.rank > 3 ? `<div class="em-mine">${rowHTML(d.me, B, 0)}</div>` : !d.me ? `<div class="em-mine"><div class="em-row me"><span class="em-rank">—</span><div><b>Тебя пока нет в этой таблице</b><small>${P.scope === "city" ? (d.board === "season" ? "продавай в этом городе — и попадёшь сюда" : "здесь игроки, чей родной город — " + esc(d.city)) : "сделай первую сделку"}</small></div></div></div>` : ""}`;
        if (anim) { stagger(box); countUps(box.querySelector(".em-podium")); }
        else window.scrollTo(0, y);
    }
    function rowHTML(r, B, i) {
        return `<button class="em-row ${r.me ? "me" : ""}" style="--r:${i}" onclick="Empire.card(${r.pid})">
            <span class="em-rank">${r.rank}</span>${ava(r.nick, r.pid, "", r.online)}
            <div><b>${esc(r.nick)}${crown(r)}${r.me ? " <i>· ты</i>" : ""}</b><small>${r.level} ур. · ${r.house_icon || "🏚️"} ${esc(cityName(r.city || ""))}</small></div>
            <em>${val(B, r, false)}${B.sub(r) ? `<span class="em-sub">${B.sub(r)}</span>` : ""}</em></button>`;
    }
    function lb(key, v) { page.leaders[key] = v; hapt(); loadLeaders(); }

    // ---------- карточка игрока ----------
    async function card(pid) {
        let m = $("em-card");
        if (!m) { m = document.createElement("div"); m.id = "em-card"; m.className = "em-modal"; m.onclick = e => { if (e.target === m) closeCard(); }; document.body.appendChild(m); }
        m.innerHTML = `<div class="em-sheet"><p class="muted">Загружаем…</p></div>`;
        m.classList.add("on");
        hapt();
        let p;
        try { p = await api(`/api/players/${pid}`); } catch (e) { m.innerHTML = `<div class="em-sheet"><p class="muted">${esc(e.message)}</p></div>`; return; }
        m.innerHTML = `<div class="em-sheet">
            <div class="sheet-handle"></div>
            <div class="em-card-h">${ava(p.nick, p.pid, "xl", p.online)}<div><b>${esc(p.nick)}${crown(p)}</b><small>${p.level} ур. · ${esc(p.level_title)} · ${p.online ? `<span class="em-live-on">в игре</span>` : "не в сети"}</small>
                <span>${esc(p.prestige_title)}${p.title ? ` · 👑 ${esc(p.title)}` : ""}${p.crown ? ` · Топ перекуп ${esc(cityName(p.crown))}` : ""}</span></div></div>
            <div class="em-card-life"><div><i>${p.house_icon}</i><small>${esc(p.house_title)}</small></div>
                <div>${plateHTML(p.plate, "sm")}</div><div><i>🚘</i><small>${p.car ? esc(p.car.name) : "без личной"}</small></div></div>
            <div class="pf-stats">
                <div><span>Прибыль</span><b>${short(p.profit)} ₽</b></div>
                <div><span>Сделок</span><b>${num(p.deals)}</b></div>
                <div><span>Лучшая сделка</span><b>${p.best_deal ? "+" + short(p.best_deal) + " ₽" : "—"}</b></div>
                <div><span>Баланс</span><b>${short(p.balance)} ₽</b></div>
                <div><span>Достижения</span><b>${p.ach} / ${p.ach_total}${p.ach_hard ? ` · 🔥${p.ach_hard}` : ""}</b></div>
                <div><span>Сезон</span><b>${num(p.season_points)} очк.</b></div>
            </div>
            ${p.team ? `<div class="em-card-sec"><small>⚔️ Команда</small><span class="wr-tm" style="--c:${p.team.color}">${esc(p.team.name)} · ${esc(cityName(p.team.city))}</span></div>` : ""}
            <div class="em-card-sec"><small>🏳️ ${p.team ? "Держат районы" : "Районы"}</small>${p.districts.length ? p.districts.map(x => `<span>${esc(x.name)} · ${esc(cityName(x.city))}</span>`).join("") : `<em>пока нет</em>`}</div>
            <div class="em-card-sec"><small>📖 Сюжет</small><span>глава ${Math.min(5, p.chapter)} · ${esc(p.chapter_title)}</span><small>🏙️</small><span>${esc(p.city || "—")}</span></div>
            <button class="primary-button em-wide" onclick="Empire.openMuseum(${p.me ? 0 : p.pid})">🏛️ ${p.me ? "Мой музей" : "Зайти в музей"} · ${p.museum}/10 · ❤️ ${p.likes}</button>
            <button class="secondary-button em-wide" onclick="Empire.closeCard()">Закрыть</button>
        </div>`;
        stagger(m.querySelector(".em-sheet"));
    }
    function closeCard() { const m = $("em-card"); if (m) m.classList.remove("on"); }

    // =================================================================
    // СЕЗОН И КАРТА РАЙОНОВ (онлайн, обновляется сама)
    // =================================================================
    let SD = null;

    async function loadSeason(anim = true) {
        const box = $("season-body"), P = page.season;
        if (!SD) box.innerHTML = `<p class="muted">Загружаем карту сезона…</p>`;
        let d;
        try { d = await api(`/api/season?city=${encodeURIComponent(P.city || "")}`); }
        catch (e) { if (anim) box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        if (!anim && currentScreen !== "season") return;
        if (window.War && !War.old) return;          // пока грузилось, ушли на карту войны
        const prevPts = SD && SD.city === d.city ? SD.my_points : 0;
        SD = d;
        P.city = SD.city;
        if (P.sel == null || !SD.districts[P.sel]) {
            const f = SD.districts.findIndex(x => x.name === SD.focus);
            P.sel = f >= 0 ? f : 0;
        }
        const mine = SD.districts.filter(x => x.mine).length;
        const foreign = SD.districts.filter(x => x.owner && !x.mine).length;
        const y = window.scrollY;
        box.innerHTML = `${window.War ? War.tabsHTML(SD.days_left) : ""}
            <div class="em-hero season">
                <small class="em-kicker">СЕЗОН ${SD.season} · ещё ${SD.days_left} ${plural(SD.days_left, "день", "дня", "дней")}</small>
                <h2>Топ перекуп города</h2>
                <p>Кто больше продал в районе — тот им владеет. Районы можно отбивать у других игроков. Сезон длится неделю.</p>
                <div class="em-mus-stats">
                    <div><b data-cu="${SD.my_points}" data-from="${anim ? 0 : prevPts}">${num(SD.my_points)}</b><small>мои очки</small></div>
                    <div><b>${SD.my_rank ? "#" + SD.my_rank : "—"}</b><small>место в городе</small></div>
                    <div><b>${mine}<small>/${SD.districts.length}</small></b><small>мои районы</small></div>
                </div>
            </div>
            <div class="em-chips">${SD.cities.map(c => `<button class="${c.name === SD.city ? "on" : ""}" onclick="Empire.seasonCity('${esc(c.name)}')">${esc(cityName(c.name))}${c.mine ? ` <i>🏳️${c.mine}</i>` : ""}</button>`).join("")}</div>
            <div class="em-mapbox">${window.War ? War.nyGar(3, 9, 15, "wr-gar") : ""}${mapSVG(SD, P.sel)}
                <div class="em-legend"><span><i class="me"></i>мои · ${mine}</span><span><i class="foe"></i>чужие · ${foreign}</span><span><i class="free"></i>ничьи · ${SD.districts.length - mine - foreign}</span></div>
                <div class="em-live em-live-map"><i style="${phase(1600)}"></i>онлайн · ${num(SD.online_now)} в игре</div>
            </div>
            <div id="em-dpanel">${districtHTML(SD.districts[P.sel])}</div>
            <div class="tk-sec"><b>🏆 Топ перекуп · ${esc(cityName(SD.city))}</b><small>очки за сезон</small></div>
            <div class="em-list">${SD.top.length ? SD.top.map((r, i) => `<button class="em-row ${r.me ? "me" : ""}" style="--r:${i}" onclick="Empire.card(${r.pid})"><span class="em-rank">${r.rank}</span>${ava(r.nick, r.pid, "", r.online)}
                <div><b>${esc(r.nick)}${crown(r)}${r.me ? " <i>· ты</i>" : ""}</b><small>${r.level} ур.</small></div><em>${num(r.points)} <small>очк.</small></em></button>`).join("")
                : `<div class="em-none">В этом городе в сезоне ещё никто не продавал</div>`}</div>
            <div class="tk-sec"><b>🎁 Награды сезона</b><small>каждый понедельник</small></div>
            <div class="em-rewards">${SD.rewards.map(r => `<div><b>${esc(r.what)}</b><small>${esc(r.reward)}</small></div>`).join("")}</div>
            <div class="em-howto"><b>Как набирать очки</b><div><span>🤝</span><p>${esc(SD.sale_points)}</p></div>
                <div><span>📍</span><p>Выбери точку продаж — все продажи в городе пойдут в этот район. Не выбрал — очки уходят в случайный район</p></div>
                <div><span>🏳️</span><p>Район становится твоим от ${SD.min_points} очков, если у тебя больше всех. Перебьёшь соседа — заберёшь его район</p></div>
                <div><span>🥇</span><p>Призы за место в городе — от ${SD.prize_min} очков. Сезон длится 7 дней, итоги — в понедельник в 00:00 по Москве</p></div></div>`;
        if (anim) { stagger(box); countUps(box.querySelector(".em-hero")); }
        else { window.scrollTo(0, y); countUps(box.querySelector(".em-hero")); }
        if (!anim) box.querySelector(".em-map")?.classList.add("still");
    }

    function mapSVG(d, sel) {
        const fill = x => x.mine ? "var(--accent)" : x.owner ? x.owner.color : "url(#em-hatch)";
        const paths = d.districts.map((x, i) => `<path class="em-d ${x.mine ? "mine" : x.owner ? "foe" : "free"}" d="${x.path}" style="fill:${fill(x)};--k:${i}${x.mine ? ";" + phase(2600) : ""}" onclick="Empire.pickDistrict(${i})"/>`).join("");
        const labels = d.districts.map((x, i) => `<g class="em-dl ${i === sel ? "sel" : ""}" style="--k:${i}" transform="translate(${x.lx},${x.ly})" onclick="Empire.pickDistrict(${i})">
            ${x.name === d.focus ? `<text class="em-pin" y="-13">📍</text>` : ""}
            <text class="em-dn" y="1">${esc(x.name)}</text>
            <text class="em-do" y="12">${x.mine ? "★ твой" : x.owner ? esc(x.owner.nick) : "ничей"}</text></g>`).join("");
        return `<svg viewBox="0 0 300 300" class="em-map">
            <defs><pattern id="em-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="7" height="7" fill="#20242d"/><line x1="0" y1="0" x2="0" y2="7" stroke="#2d323d" stroke-width="3"/></pattern>
                <clipPath id="em-clip"><path d="${d.outline}"/></clipPath></defs>
            <path d="${d.outline}" class="em-out"/>
            ${paths}
            <g clip-path="url(#em-clip)"><path d="${d.river}" class="em-river"/><path d="${d.river}" class="em-river2" style="${phase(4000)}"/></g>
            <path d="${d.districts[sel] ? d.districts[sel].path : ""}" class="em-selo" style="${phase(1800)}"/>
            ${window.War ? War.nyMap() : ""}${labels}
        </svg>`;
    }

    function districtHTML(x) {
        if (!x) return "";
        const focus = SD.focus === x.name;
        const status = x.mine ? `<em class="mine">★ Твой район</em>` : x.owner ? `<em class="foe" style="--c:${x.owner.color}">Владеет ${esc(x.owner.nick)}${x.owner.online ? " · в игре" : ""}</em>` : `<em>Ничей район</em>`;
        const need = x.mine ? `Держи оборону: у тебя ${num(x.my_points)} очк.` : x.owner
            ? `Чтобы отбить: ещё ${num(x.need)} очк. (у тебя ${num(x.my_points)}, у владельца ${num(x.owner.points)})`
            : `Чтобы забрать: ещё ${num(x.need)} очк. — примерно ${Math.max(1, Math.ceil(x.need / 10))} ${plural(Math.max(1, Math.ceil(x.need / 10)), "продажа", "продажи", "продаж")}`;
        const lead = x.owner ? x.owner.points : SD.min_points;
        const pct = Math.min(100, x.my_points / Math.max(1, x.mine ? x.my_points : lead + 1) * 100);
        return `<div class="em-dist">
            <div class="em-dist-h"><b>${esc(x.name)}</b>${status}</div>
            <p>${need}</p>
            <div class="em-dbar ${x.mine ? "mine" : ""}"><i style="width:${pct}%"></i></div>
            ${x.top.length ? `<div class="em-dtop">${x.top.map((t, i) => `<span class="${t.me ? "me" : ""}">${["🥇", "🥈", "🥉"][i]} ${esc(t.nick)} · ${num(t.points)}</span>`).join("")}</div>` : ""}
            ${focus ? `<div class="em-focus on">📍 Сюда идут все твои продажи в г. ${esc(SD.city)}</div>`
                : `<button class="primary-button em-wide" id="em-focus-btn" onclick="Empire.focus('${esc(x.name)}')">📍 ${x.owner && !x.mine ? "Штурмовать район" : "Сделать точкой продаж"}</button>`}
        </div>`;
    }

    // Выбор района: карту не перерисовываем — только рамку, подпись и панель снизу
    function pickDistrict(i) {
        page.season.sel = i; hapt();
        const svg = document.querySelector(".em-map");
        if (svg && SD.districts[i]) {
            svg.querySelectorAll(".em-dl").forEach((g, k) => g.classList.toggle("sel", k === i));
            const o = svg.querySelector(".em-selo");
            if (o) { o.setAttribute("d", SD.districts[i].path); o.classList.remove("pick"); void o.getBBox(); o.classList.add("pick"); }
        }
        const p = $("em-dpanel");
        if (p) { p.innerHTML = districtHTML(SD.districts[i]); p.classList.remove("em-swap"); void p.offsetWidth; p.classList.add("em-swap"); }
    }
    function seasonCity(c) { page.season.city = c; page.season.sel = null; hapt(); loadSeason(); }
    async function focus(district) {
        const [x, y] = center($("em-focus-btn"));
        try {
            const r = await post("/api/season/focus", { city: SD.city, district });
            haptic("success"); burst(x, y, { emoji: ["📍", "⚔️", "✨"], n: 14 });
            toast(r.message, "success", 4000);
            await loadSeason(false);
            const pin = document.querySelector(".em-pin");
            if (pin) pin.classList.add("drop");
        } catch (e) { toast(e.message, "error"); }
    }

    // Первый сезон: доигрывают до старта войны районов (вкладка на экране «Районы»)
    function oldSeason() { loadSeason(); startLive("season"); }
    function oldStop() { clearInterval(live); }

    // Онлайн-экраны обновляются сами, пока открыты
    function startLive(name) {
        clearInterval(live);
        live = setInterval(() => {
            if (gameAsleep() || currentScreen !== name || (document.getElementById("em-card") || {}).classList?.contains("on")) return;
            if (name === "leaders") loadLeaders(false);
            if (name === "season") loadSeason(false);
        }, 45000);          // таблицу сервер пересчитывает раз в минуту — чаще спрашивать незачем
    }

    // =================================================================
    // ОНЛАЙН-ТОРГИ: каталог — как у обычного аукциона, зал — тот же (Auction.enterOnline)
    // =================================================================
    let MP = null, mpTimer = null, mpTick = null, skew = 0, aucTab = "hall", busy = false, mpFirst = true, fromMenu = false, mpSel = 0;
    try { aucTab = localStorage.getItem("auc-tab") || "hall"; } catch (e) {}

    const msTo = iso => new Date(iso).getTime() - (Date.now() + skew);
    // Обратный отсчёт словами, чтобы не путать с часами в игре: «22 мин 05 с»
    const clock = ms => {
        const s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60);
        return h ? `${h} ч ${String(m % 60).padStart(2, "0")} мин` : m ? `${m} мин ${String(s % 60).padStart(2, "0")} с` : `${s} с`;
    };
    const mskMin = () => { try { return Number(new Intl.DateTimeFormat("ru-RU", { minute: "numeric", timeZone: "Europe/Moscow" }).format(new Date())); } catch (e) { return new Date().getMinutes(); } };
    const mskNext = () => { try { return `${String((Number(new Intl.DateTimeFormat("ru-RU", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/Moscow" }).format(new Date())) + 1) % 24).padStart(2, "0")}:00`; } catch (e) { return ""; } };

    function aucTabs() {
        const bar = $("auc-tabs");
        if (!bar) return;
        bar.innerHTML = `<button class="${aucTab === "hall" ? "on" : ""}" onclick="Empire.aucTab('hall')">🔨 Торги в городе</button>
            <button class="${aucTab === "mp" ? "on" : ""}" onclick="Empire.aucTab('mp')"><i class="em-dot" style="${phase(1600)}"></i>Онлайн</button>`;
        $("auction-body").classList.toggle("hidden", aucTab !== "hall");
        $("mp-body").classList.toggle("hidden", aucTab !== "mp");
        if (aucTab === "mp") mpStart(); else mpStop();
    }
    function setAucTab(t) { aucTab = t; try { localStorage.setItem("auc-tab", t); } catch (e) {} hapt(); aucTabs(); }
    // из блока «Онлайн» в меню — сразу в онлайн-торги, а «назад» вернёт в меню
    function openMp() { aucTab = "mp"; fromMenu = true; try { localStorage.setItem("auc-tab", "mp"); } catch (e) {} showScreen("auction"); }
    function backToMenu() { const r = fromMenu; fromMenu = false; return r; }

    function mpStart() {
        mpFirst = true;
        mpLoad();
        clearInterval(mpTimer); clearInterval(mpTick);
        mpTimer = setInterval(() => { if (currentScreen === "auction" && aucTab === "mp" && !gameAsleep() && !document.getElementById("auc")) mpLoad(); }, 5000);
        mpTick = setInterval(mpClock, 1000);
    }
    function mpStop() { clearInterval(mpTimer); clearInterval(mpTick); mpTimer = mpTick = null; }
    function mpRefresh() { if (currentScreen === "auction" && aucTab === "mp") mpLoad(); }

    async function mpLoad() {
        if (busy) return;
        try { const d = await api("/api/mp"); skew = new Date(d.now).getTime() - Date.now(); MP = d; mpRender(); }
        catch (e) { const b = $("mp-body"); if (b && !MP) b.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    }

    const phaseText = s => s.phase === "live" ? `🔴 идут · лот ${s.lot_now} из 5` : s.phase === "done" ? "окончены" : `через ${clock(msTo(s.starts))}`;
    const players = n => `${n} ${plural(n, "игрок", "игрока", "игроков")}`;

    function ticketHTML(s) {
        return `<div class="ap-ticket today mp-ticket">
            <div class="ap-tk-l"><small>Онлайн-торги · билет</small><b>${esc(s.label)} по Москве</b>
                <span>${s.phase === "live" ? `🔴 Идут · лот ${s.lot_now} из 5` : `Начало через <i data-cd="${esc(s.starts)}">${clock(msTo(s.starts))}</i>`}</span>
                <em>👥 ${players(s.players)} с билетами</em></div>
            <div class="ap-tk-r"><small>табличка</small><b>№${s.paddle}</b><i class="ap-qr"></i></div>
            <div class="ap-tk-btns"><button class="primary-button small-button" onclick="Empire.mpEnter('${esc(s.hour)}')">🔨 Войти в зал</button></div>
        </div>`;
    }

    function lotCard(l, i, s) {
        const hid = l.hidden;
        const ph = hid ? `<div class="mp-myst">${SIL}<span style="${phase(2400)}">?</span><small>${esc(yrs(l.years))} · ${esc(BODY[l.body] || "")}</small></div>`
            : (window.marketCarPhoto ? marketCarPhoto({ ...l, id: i + 11, market_price: l.est && l.est[0] }) : "");
        const now = s.phase === "live" && (l.status === "live" || l.status === "intro");
        const res = l.status === "sold" ? `<div class="mp-res ${l.mine ? "mine" : ""}">🔨 ${l.mine ? "Твой лот" : `Продано: ${esc(l.winner)}`} · ${rub(l.price)}</div>`
            : l.status === "unsold" ? `<div class="mp-res un">Без ставок — снят с торгов</div>`
            : now ? `<div class="mp-res now"><i class="em-dot" style="${phase(1600)}"></i>Сейчас на подиуме</div>` : "";
        return `<div class="ap-lot ${hid ? "mp-hid" : ""} ${now ? "mp-now" : ""}" style="--i:${i}">
            <div class="ap-lot-ph">${ph}<span class="ap-seg s${i + 1}">${esc(l.segment)}</span><span class="ap-no">Лот ${i + 1}</span>
                ${hid ? `<span class="mp-tag">❓ Тёмная лошадка</span>` : ""}${l.legend ? `<span class="mp-tag leg">🏛️ Экспонат музея</span>` : ""}</div>
            <div class="ap-lot-b"><b>${hid ? "Тёмная лошадка" : esc(l.name)}</b>
                <small>${hid ? `${esc(yrs(l.years))} · ${esc(l.segment)} · покажут только после удара молотка` : `${l.year} · ${num(l.mileage)} км · ${esc(l.condition)} · ${esc(l.gearbox || "")}`}</small>
                <small class="ap-src">${esc(l.source)}</small>
                <div class="ap-pr"><span><small>Старт</small><b>${rub(l.start)}</b></span><span><small>Оценка</small><b>${hid ? "секрет" : `${short(l.est[0])} – ${short(l.est[1])}`}</b></span></div>
                ${res}</div>
        </div>`;
    }

    function stickyHTML(s) {
        if (s.registered && s.phase !== "done")
            return `<button class="ap-reg ok" onclick="Empire.mpEnter('${esc(s.hour)}')"><span>🔨 Войти в зал · табличка №${s.paddle}</span><b>${s.phase === "live" ? "идут!" : `<i data-cd="${esc(s.starts)}">${clock(msTo(s.starts))}</i>`}</b></button>`;
        if (s.phase === "done")
            return `<div class="ap-reg-closed">Торги ${esc(s.label)} окончены — билеты на ${esc(MP.sessions[1].label)} уже продаются</div>`;
        return `<button class="ap-reg" onclick="Empire.mpBuy('${esc(s.hour)}', this)"><span>🎟️ Билет на ${esc(s.label)}${s.phase === "live" ? " · идут" : ""}</span><b>${short(MP.ticket).replace(" тыс.", " тыс. ₽")}</b></button>`;
    }

    function mpRender() {
        const b = $("mp-body");
        if (!b || !MP) return;
        const ses = MP.sessions;
        if (mpFirst) mpSel = ses[0].phase !== "done" ? 0 : 1;
        const cur = ses[mpSel];
        const mine = ses.filter(s => s.registered && s.phase !== "done");
        const act = ses.find(s => s.phase !== "done" && !s.registered);     // ближайшие торги, на которые ещё нет билета
        const y = window.scrollY;
        b.innerHTML = `
            <div class="ap-hero mp-hero2">
                <div class="ap-hero-glow"></div>
                <div class="ap-logo"><span>🌐</span><div><b>ОНЛАЙН-ТОРГИ</b><small><i class="em-dot" style="${phase(1600)}"></i>только живые игроки — без ботов</small></div></div>
                <div class="ap-facts"><div><b>:00</b><small>каждый час</small></div><div><b>5</b><small>лотов</small></div><div><b>${short(MP.ticket).replace(" тыс.", "к")}</b><small>билет</small></div></div>
                <p>Тот же зал, что на городском аукционе: подиум, кулисы, «раз… два… продано!». Но таблички поднимают только игроки. Последнюю машину выводят под покрывалом — что это, узнаешь после удара молотка.</p>
                ${act ? `<div class="mp-cta">${stickyHTML(act)}</div>` : ""}
            </div>
            ${mine.length ? `<div class="ap-h">Мои билеты</div><div class="ap-tickets">${mine.map(ticketHTML).join("")}</div>` : ""}
            <div class="ap-h">Торги <span class="mp-online"><i class="em-dot" style="${phase(1600)}"></i>в игре ${num(MP.online)}</span></div>
            <div class="ap-days mp-days">${ses.map((s, i) => `<button class="${i === mpSel ? "on" : ""}" onclick="Empire.mpPick(${i})">
                <b>${esc(s.label)}${s.registered && s.phase !== "done" ? " · 🎟️" : ""}</b><small data-ph="${i}">${phaseText(s)}</small></button>`).join("")}</div>
            <div class="ap-lots" id="mp-lots">${cur.lots.map((l, i) => lotCard(l, i, cur)).join("")}</div>
            <div class="ap-note">⚖️ Ставка сразу блокируется на счету: перебили — деньги мгновенно возвращаются. Выиграл — машина сразу едет в гараж родного города, нужно свободное место. Осмотра нет, лоты как есть. В зал пускают только с билетом — ${rub(MP.ticket)} за одни торги.</div>
            <div class="ap-sticky">${stickyHTML(cur)}</div>`;
        if (mpFirst) { stagger($("mp-lots")); mpFirst = false; }
        else window.scrollTo(0, y);
    }

    function mpClock() {
        if (!MP || currentScreen !== "auction" || aucTab !== "mp") return;
        document.querySelectorAll("#mp-body [data-cd]").forEach(el => { el.textContent = clock(msTo(el.dataset.cd)); });
        document.querySelectorAll("#mp-body [data-ph]").forEach(el => { const s = MP.sessions[Number(el.dataset.ph)]; if (s) el.textContent = phaseText(s); });
        // торги начались — обновить сразу, не дожидаясь опроса
        if (MP.sessions.some(s => s.phase === "waiting" && msTo(s.starts) <= 0)) mpLoad();
    }

    function mpPick(i) { mpSel = i; hapt(); mpRender(); }

    async function mpBuy(hour, btn) {
        const s = MP.sessions.find(x => x.hour === hour);
        if (!(await askConfirm(`Билет на онлайн-торги ${s.label} — ${rub(MP.ticket)}. Один билет — одни торги, деньги за него не возвращаются. Покупаем?`))) return;
        const [x, y] = center(btn);
        busy = true;
        try {
            const r = await post("/api/mp/register", { hour });
            haptic("success"); burst(x, y, { emoji: ["🎟️", "✨", "🔨"], n: 16 });
            toast(r.message, "success", 4500);
            refresh();
            busy = false;
            await mpLoad();
            if (s.phase === "live" || msTo(s.starts) < 60000) setTimeout(() => mpEnter(hour), 600);
        } catch (e) { toast(e.message, "error"); }
        busy = false;
    }
    function mpEnter(hour) { if (window.Auction && Auction.enterOnline) Auction.enterOnline(hour); }

    // =================================================================
    // ЭКРАНЫ
    // =================================================================
    function onScreen(name) {
        if (name !== "auction") { mpStop(); fromMenu = false; }
        if (name !== "leaders" && name !== "season") clearInterval(live);
        if (name === "story") loadStory();
        if (name === "life") loadLife();
        // уходим из музея: зал уезжает вместе с экраном, а освобождаем его, когда анимация закончится
        if (name !== "museum") {
            closePanel();
            clearTimeout(muLeave);
            muLeave = setTimeout(() => {
                if (currentScreen === "museum") return;
                fullMuseum(false);
                if (window.Museum3D && Museum3D.active) { Museum3D.destroy(); museumCtl = null; }
            }, 480);
        }
        if (name === "museum") loadMuseum();
        if (name === "leaders") { loadLeaders(); startLive("leaders"); }
        if (name !== "season" && window.War) War.stop();
        if (name === "season") { if (window.War) War.open(); else oldSeason(); }
        if (name === "auction") aucTabs();
    }

    return {
        applyState, profileHTML, onScreen, plateHTML, burst,
        claim, repay, buyBiz, collect, house, plate, pickCar,
        openMuseum, legend, preloadMuseum, like, museumMode, closePanel, lb, card, closeCard, pickDistrict, seasonCity, focus, oldSeason, oldStop,
        aucTab: setAucTab, openMp, backToMenu, online: renderOnline, mpPick, mpBuy, mpEnter, mpRefresh,
    };
})();
