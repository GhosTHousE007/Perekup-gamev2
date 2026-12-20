// «С нуля до империи» (бета): сюжет и долг, статус и жизнь, музей легенд, таблица лидеров,
// сезон с картой районов и онлайн-аукцион, где ставят только живые игроки.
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
    const ava = (nick, pid, cls = "") => `<span class="em-ava ${cls}" style="--c:${AVA[Math.abs(Number(pid) || 0) % AVA.length]}">${esc(String(nick || "?").trim().charAt(0).toUpperCase())}</span>`;
    const BODY = { sedan: "седан", hatch: "хэтчбек", suv: "внедорожник", wagon: "универсал", coupe: "купе", van: "минивэн", pickup: "пикап" };

    let S = null;                  // последнее «empire» из /api/state
    const page = { leaders: { scope: "all", board: "profit", city: "" }, season: { city: "", sel: null }, museum: { pid: 0 } };

    // ---------- автомобильный номер ----------
    function plateHTML(plate, size = "") {
        if (!plate) return `<span class="em-plate none ${size}"><span class="pl-main">— — —</span></span>`;
        const [body, reg] = String(plate).split(" ");
        return `<span class="em-plate ${size}"><span class="pl-main"><i>${esc(body[0])}</i>${esc(body.slice(1, 4))}<i>${esc(body.slice(4))}</i></span>`
            + `<span class="pl-reg"><b>${esc(reg)}</b><small>RUS<em></em></small></span></span>`;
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
        const biz = $("badge-story");
        if (biz) biz.classList.toggle("hidden", !(e.ready || e.biz_ready >= 1000));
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

    async function loadStory() {
        const box = $("story-body");
        if (!D) box.innerHTML = `<p class="muted">Загружаем сюжет…</p>`;
        try { D = await api("/api/empire"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        const st = D.story, cur = st.current, biz = D.biz;
        const path = st.chapters.map(c => `<div class="em-node ${c.state}"><span>${c.state === "done" ? "✓" : c.icon}</span><small>${esc(c.title)}</small></div>`).join(`<i class="em-link"></i>`);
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
                ${cur.ready ? `<button class="primary-button em-claim" onclick="Empire.claim()">🎁 Забрать награду и открыть главу ${cur.n + 1}</button>` : ""}
            </div>` : `<div class="em-chapter ready"><div class="em-ch-h"><span>👑</span><div><small>Сюжет пройден</small><b>Ты — Легенда рынка</b></div></div></div>`}
            ${st.debt > 0 ? debtHTML(st) : ""}
            ${bizHTML(biz, st)}
            <div class="tk-sec"><b>Все главы</b><small>${st.chapters.filter(c => c.state === "done").length} из 5 пройдено</small></div>
            ${st.chapters.map(c => `<div class="em-chrow ${c.state}"><span>${c.state === "lock" ? "🔒" : c.icon}</span>
                <div><b>Глава ${c.n} · ${esc(c.title)}</b><small>${c.state === "done" ? "✓ пройдена" : c.state === "cur" ? "сейчас" : `откроется после главы ${c.n - 1}`}</small>
                ${c.state !== "lock" ? "" : `<small class="em-unl">Цели: ${c.goals.map(g => esc(g.title)).join(" · ")}</small>`}</div></div>`).join("")}`;
    }

    function debtHTML(st) {
        const paid = st.debt_total - st.debt, pct = paid / Math.max(1, st.debt_total) * 100;
        const bal = D ? D.balance : 0;
        const opts = [10000, 50000].filter(v => v < st.debt && v <= bal);
        return `<div class="em-debt">
            <div class="em-debt-h"><span class="em-ashot">🧔</span><div><small>Долг Ашоту</small><b>${rub(st.debt)}</b></div>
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
                ${b.per_day ? `<div class="em-cash"><div><small>Накопилось (максимум за ${7} суток — ${short(b.cap)} ₽)</small><b>${rub(b.ready)}</b></div>
                    <button class="primary-button small-button" ${b.ready < 1000 ? "disabled" : ""} onclick="Empire.collect()">Забрать</button></div>` : ""}
            </div>`;
    }

    async function claim() {
        try { const r = await post("/api/story/claim"); haptic("success"); toast(r.message, "success", 5000); await refresh(); loadStory(); }
        catch (e) { toast(e.message, "error"); }
    }
    async function repay(amount) {
        if (!(await askConfirm(`Отдать Ашоту ${rub(amount)}?`))) return;
        try { const r = await post("/api/story/repay", { amount }); haptic("success"); toast(r.message, "success", 4000); await refresh(); loadStory(); }
        catch (e) { toast(e.message, "error"); }
    }
    async function buyBiz(key) {
        const b = D.biz, price = key === "sto" ? b.sto_price : b.salon_price;
        if (!(await askConfirm(`${key === "sto" ? "Купить лицензию СТО" : "Открыть свой автосалон"} за ${rub(price)}?`))) return;
        try { const r = await post("/api/biz/buy", { key }); haptic("success"); toast(r.message, "success", 4500); await refresh(); loadStory(); }
        catch (e) { toast(e.message, "error"); }
    }
    async function collect() {
        try { const r = await post("/api/biz/collect"); haptic("success"); toast(r.message, "success"); await refresh(); loadStory(); }
        catch (e) { toast(e.message, "error"); }
    }
    const refresh = () => (window.loadState ? loadState().catch(() => {}) : Promise.resolve());

    // =================================================================
    // СТАТУС И ЖИЗНЬ
    // =================================================================
    let L = null;

    async function loadLife() {
        const box = $("life-body");
        if (!L) box.innerHTML = `<p class="muted">Загружаем…</p>`;
        try { L = await api("/api/status/shop"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        const s = L.status;
        const nextT = L.prestige_titles.find(t => t.points > s.prestige);
        const lock = L.locked ? `<div class="em-lockline">🔒 Пока висит долг Ашоту (${rub(L.debt)}), покупать жильё и номера нельзя</div>` : "";
        box.innerHTML = `
            <div class="em-hero life">
                <small class="em-kicker">СТАТУС</small>
                <h2>${esc(s.prestige_title)}</h2>
                <p>${s.prestige} очк. статуса${nextT ? ` · до «${esc(nextT.title)}» ещё ${nextT.points - s.prestige}` : " · выше только легенды"}</p>
                <div class="em-life-sum">
                    <div><i>${s.house_icon}</i><small>Жильё</small><b>${esc(s.house_title)}</b></div>
                    <div>${plateHTML(s.plate, "sm")}<small>Номер</small></div>
                    <div><i>🚘</i><small>Личная</small><b>${s.car ? esc(s.car.name) : "—"}</b></div>
                </div>
                <div class="em-ptitles">${L.prestige_titles.map(t => `<span class="${s.prestige >= t.points ? "on" : ""}">${esc(t.title)}</span>`).join("")}</div>
            </div>
            ${lock}
            <div class="tk-sec"><b>🏠 Жильё</b><small>старое продаётся за полцены</small></div>
            <div class="em-houses">${L.houses.map(h => `<div class="em-house ${h.state}">
                <span class="em-h-ic">${h.icon}</span>
                <div><b>${esc(h.title)}</b><small>${esc(h.sub)}</small></div>
                ${h.state === "own" ? `<em class="ok">живу тут</em>` : h.state === "past" ? `<em>✓</em>`
                    : `<button class="em-buy" ${L.locked ? "disabled" : ""} onclick="Empire.house('${h.key}')"><small>${h.pay < h.price ? "доплата" : "цена"}</small>${short(h.pay)} ₽</button>`}
            </div>`).join("")}</div>
            <div class="tk-sec"><b>🔢 Номера</b><small>новые предложения каждый день</small></div>
            <div class="em-plates">${L.plates.map(p => `<div class="em-pl t${p.tier} ${p.mine ? "mine" : ""}">
                ${plateHTML(p.plate)}<div class="em-pl-i"><small>${esc(p.tier_name)}</small><b>${short(p.price)} ₽</b></div>
                ${p.mine ? `<em class="ok">твой</em>` : `<button class="em-buy sm" ${L.locked ? "disabled" : ""} onclick="Empire.plate('${esc(p.plate)}', ${p.price})">Купить</button>`}
            </div>`).join("")}</div>
            <div class="tk-sec"><b>🚘 Личная тачка</b><small>стоит в главном меню</small></div>
            ${L.cars.length ? `<div class="em-cars">${L.cars.map(c => `<button class="em-car ${c.id === L.car_id ? "on" : ""}" onclick="Empire.pickCar(${c.id === L.car_id ? "null" : c.id})">
                <div class="em-car-ph">${window.marketCarPhoto ? marketCarPhoto({ id: c.id, color_hex: c.color_hex, body: c.body || "sedan" }) : ""}</div>
                <b>${esc(c.name)}</b><small>${c.year} · ${esc(c.color || "")}</small>${c.id === L.car_id ? `<em>✓ личная</em>` : ""}</button>`).join("")}</div>`
                : `<p class="muted em-empty">В гараже пока пусто — купи машину, и сможешь ездить на ней сам.</p>`}`;
    }

    async function house(key) {
        const h = L.houses.find(x => x.key === key);
        if (!(await askConfirm(`Переехать: ${h.title}? ${h.pay < h.price ? `Старое жильё продаём за ${rub(L.old_back)}, доплата ${rub(h.pay)}` : `Цена ${rub(h.pay)}`}`))) return;
        try { const r = await post("/api/status/house", { key }); haptic("success"); toast(r.message, "success", 4000); await refresh(); loadLife(); }
        catch (e) { toast(e.message, "error"); }
    }
    async function plate(p, price) {
        if (!(await askConfirm(`Купить номер ${p} за ${rub(price)}? Старый номер сдаётся.`))) return;
        try { const r = await post("/api/status/plate", { plate: p }); haptic("success"); toast(r.message, "success"); await refresh(); loadLife(); }
        catch (e) { toast(e.message, "error"); }
    }
    async function pickCar(id) {
        try { const r = await post("/api/status/car", { car_id: id }); hapt(); toast(r.message, "success"); await refresh(); loadLife(); }
        catch (e) { toast(e.message, "error"); }
    }

    // =================================================================
    // МУЗЕЙ ЛЕГЕНД
    // =================================================================
    const SIL = `<svg viewBox="0 0 120 46" class="em-sil"><path d="M8 34c0-5 3-8 9-9l14-3 12-9c3-2 6-3 10-3h22c5 0 8 1 11 4l9 8 13 2c5 1 7 4 7 8v4H8z"/><circle cx="31" cy="37" r="7"/><circle cx="91" cy="37" r="7"/></svg>`;

    async function loadMuseum(pid) {
        if (pid !== undefined) page.museum.pid = pid || 0;
        const box = $("museum-body");
        box.innerHTML = box.innerHTML || `<p class="muted">Открываем музей…</p>`;
        let m, list = null;
        try {
            m = await api(`/api/museum?pid=${page.museum.pid}`);
            if (m.mine) list = await api("/api/museums");
        } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        const o = m.owner || {};
        box.innerHTML = `
            <div class="em-hero museum">
                <small class="em-kicker">${m.mine ? "ТВОЙ МУЗЕЙ" : "МУЗЕЙ ИГРОКА"}</small>
                <h2>${m.mine ? "Музей легенд" : `Музей · ${esc(o.nick)}`}</h2>
                <p>10 редких машин со своими историями. Полная коллекция — титул <b>«${esc(m.title)}»</b></p>
                <div class="em-mus-stats">
                    <div><b>${m.count}<small>/${m.total}</small></b><small>собрано</small></div>
                    <div><b>${m.likes}</b><small>❤️ лайков</small></div>
                    <div><b>${m.visits}</b><small>👁 гостей</small></div>
                    <div><b>${m.count ? "#" + m.rank : "—"}</b><small>место</small></div>
                </div>
                ${m.mine ? "" : `<button class="em-like ${m.liked ? "on" : ""}" onclick="Empire.like(${o.pid})">${m.liked ? "❤️ Тебе нравится" : "🤍 Нравится музей"}</button>`}
            </div>
            <div class="em-hall">${m.slots.map(s => `<div class="em-ped ${s.have ? "have" : ""}">
                <div class="em-spot"></div>
                <div class="em-ped-car">${SIL}<span>${s.have ? "" : "?"}</span></div>
                <div class="em-ped-base"><small>Легенда №${s.n}</small><b>${s.have ? esc(s.name) : s.known ? "Не найдена" : "Скоро"}</b></div>
            </div>`).join("")}</div>
            <div class="em-howto">
                <b>Где искать легенды</b>
                <div><span>🌐</span><p>Онлайн-аукцион: в каждой часовой партии с шансом <b>${m.legend_chance}%</b> выходит экспонат музея</p></div>
                <div><span>🏁</span><p>Награды сезона: лучшим перекупам города — редкие экспонаты</p></div>
                <div><span>📜</span><p>У каждой легенды своя история — узнаешь, когда поставишь её на постамент</p></div>
                <small>Бета: сами легендарные машины ещё не добавлены — постаменты ждут.</small>
            </div>
            ${list ? `<div class="tk-sec"><b>🏛️ Музеи игроков</b><small>заходи в гости и ставь лайки</small></div>
                ${list.rows.length ? list.rows.slice(0, 12).map(r => `<button class="em-row" onclick="Empire.openMuseum(${r.pid})">
                    ${ava(r.nick, r.pid)}<div><b>${esc(r.nick)}</b><small>${r.level} ур. · ${esc(cityName(r.city || ""))}</small></div>
                    <em><b>${r.count}/${list.total}</b><small>❤️ ${r.likes} · 👁 ${r.visits}</small></em></button>`).join("")
                    : `<p class="muted em-empty">Пока никого — позови друзей в игру.</p>`}` : `<button class="secondary-button em-wide" onclick="Empire.openMuseum(0)">‹ В свой музей</button>`}`;
    }
    function openMuseum(pid) { closeCard(); page.museum.pid = pid || 0; if (currentScreen !== "museum") showScreen("museum"); else loadMuseum(); }
    async function like(pid) {
        try { const r = await post("/api/museum/like", { car_id: pid }); hapt(); toast(r.liked ? "❤️ Лайк поставлен" : "Лайк убран"); loadMuseum(); }
        catch (e) { toast(e.message, "error"); }
    }

    // =================================================================
    // ТАБЛИЦА ЛИДЕРОВ
    // =================================================================
    const BOARD = {
        ach: { icon: "🏆", title: "Достижения", val: r => `${num(r.value)} <small>очк.</small>`, sub: r => r.v2 ? `🔥 ${r.v2} ${plural(r.v2, "сложное", "сложных", "сложных")}` : "" ,
               note: "Обычное достижение — 1 очко, очень сложное — 5, легендарное — 25" },
        museum: { icon: "🏛️", title: "Музей", val: r => `${r.value}<small>/10</small>`, sub: r => `❤️ ${r.v2}`, note: "Сколько легенд из 10 собрано в музее" },
        balance: { icon: "💰", title: "Баланс", val: r => `${short(r.value)} <small>₽</small>`, sub: () => "", note: "Сколько денег на счету прямо сейчас" },
        profit: { icon: "📈", title: "Прибыль", val: r => `${short(r.value)} <small>₽</small>`, sub: r => r.v2 > 0 ? `рекорд +${short(r.v2)}` : "", note: "Чистая прибыль со всех продаж" },
        season: { icon: "⚔️", title: "Сезон", val: r => `${num(r.value)} <small>очк.</small>`, sub: r => `${r.v2} ${plural(r.v2, "продажа", "продажи", "продаж")}${r.districts ? ` · 🏳️ ${r.districts}` : ""}`, note: "Очки сезона за продажи — «Топ перекуп города»" },
    };

    async function loadLeaders() {
        const box = $("leaders-body"), P = page.leaders;
        if (!box.innerHTML) box.innerHTML = `<p class="muted">Загружаем таблицу…</p>`;
        let d;
        try { d = await api(`/api/leaders?board=${P.board}&scope=${P.scope}&city=${encodeURIComponent(P.city || "")}`); }
        catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        P.city = d.city || P.city;
        const B = BOARD[d.board];
        const top = d.rows.slice(0, 3), rest = d.rows.slice(3);
        const podium = [top[1], top[0], top[2]].map((r, k) => r ? `<button class="em-pod p${[2, 1, 3][k]} ${r.me ? "me" : ""}" onclick="Empire.card(${r.pid})">
            ${ava(r.nick, r.pid, "lg")}<span class="em-medal">${["🥈", "🥇", "🥉"][k]}</span>
            <b>${esc(r.nick)}</b><em>${B.val(r)}</em><div class="em-pod-col"><span>${[2, 1, 3][k]}</span></div></button>` : `<div class="em-pod empty"></div>`).join("");
        box.innerHTML = `
            <div class="em-seg">
                <button class="${P.scope === "all" ? "on" : ""}" onclick="Empire.lb('scope','all')">🌍 Вся игра</button>
                <button class="${P.scope === "city" ? "on" : ""}" onclick="Empire.lb('scope','city')">🏙️ По городам</button>
            </div>
            ${P.scope === "city" ? `<div class="em-chips">${d.cities.map(c => `<button class="${c === d.city ? "on" : ""}" onclick="Empire.lb('city','${esc(c)}')">${esc(cityName(c))}</button>`).join("")}</div>` : ""}
            <div class="em-tabs">${Object.entries(BOARD).map(([k, b]) => `<button class="${k === d.board ? "on" : ""}" onclick="Empire.lb('board','${k}')"><i>${b.icon}</i>${b.title}</button>`).join("")}</div>
            <div class="em-lb-note">${B.icon} ${esc(B.note)}${P.scope === "city" ? ` · ${esc(d.city)}` : ""}${d.board === "season" ? ` · сезон ${d.season}` : ""}</div>
            ${d.rows.length ? `<div class="em-podium">${podium}</div>
            <div class="em-list">${rest.map(r => rowHTML(r, B)).join("")}</div>`
            : `<div class="em-none">Здесь пока никого. Стань первым!</div>`}
            ${d.me && d.me.rank > 3 ? `<div class="em-mine">${rowHTML(d.me, B)}</div>` : !d.me ? `<div class="em-mine"><div class="em-row me"><span class="em-rank">—</span><div><b>Тебя пока нет в этой таблице</b><small>${P.scope === "city" ? "здесь считаются игроки, чей родной город — " + esc(d.city) : "сделай первую сделку"}</small></div></div></div>` : ""}`;
    }
    function rowHTML(r, B) {
        return `<button class="em-row ${r.me ? "me" : ""}" onclick="Empire.card(${r.pid})">
            <span class="em-rank">${r.rank}</span>${ava(r.nick, r.pid)}
            <div><b>${esc(r.nick)}${r.me ? " <i>· ты</i>" : ""}</b><small>${r.level} ур. · ${r.house_icon || "🏚️"} ${esc(cityName(r.city || ""))}</small></div>
            <em>${B.val(r)}${B.sub(r) ? `<span>${B.sub(r)}</span>` : ""}</em></button>`;
    }
    function lb(key, val) { page.leaders[key] = val; hapt(); loadLeaders(); }

    // ---------- карточка игрока ----------
    async function card(pid) {
        let m = $("em-card");
        if (!m) { m = document.createElement("div"); m.id = "em-card"; m.className = "em-modal"; m.onclick = e => { if (e.target === m) closeCard(); }; document.body.appendChild(m); }
        m.innerHTML = `<div class="em-sheet"><p class="muted">Загружаем…</p></div>`;
        m.classList.add("on");
        let p;
        try { p = await api(`/api/players/${pid}`); } catch (e) { m.innerHTML = `<div class="em-sheet"><p class="muted">${esc(e.message)}</p></div>`; return; }
        m.innerHTML = `<div class="em-sheet">
            <div class="sheet-handle"></div>
            <div class="em-card-h">${ava(p.nick, p.pid, "xl")}<div><b>${esc(p.nick)}</b><small>${p.level} ур. · ${esc(p.level_title)}</small>
                <span>${esc(p.prestige_title)}${p.title ? ` · 👑 ${esc(p.title)}` : ""}</span></div></div>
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
            <div class="em-card-sec"><small>🏳️ Районы</small>${p.districts.length ? p.districts.map(x => `<span>${esc(x.name)} · ${esc(cityName(x.city))}</span>`).join("") : `<em>пока нет</em>`}</div>
            <div class="em-card-sec"><small>📖 Сюжет</small><span>глава ${Math.min(5, p.chapter)} · ${esc(p.chapter_title)}</span><small>🏙️</small><span>${esc(p.city || "—")}</span></div>
            <button class="primary-button em-wide" onclick="Empire.openMuseum(${p.me ? 0 : p.pid})">🏛️ ${p.me ? "Мой музей" : "Зайти в музей"} · ${p.museum}/10 · ❤️ ${p.likes}</button>
            <button class="secondary-button em-wide" onclick="Empire.closeCard()">Закрыть</button>
        </div>`;
    }
    function closeCard() { const m = $("em-card"); if (m) m.classList.remove("on"); }

    // =================================================================
    // СЕЗОН И КАРТА РАЙОНОВ
    // =================================================================
    let SD = null;

    async function loadSeason() {
        const box = $("season-body"), P = page.season;
        if (!SD) box.innerHTML = `<p class="muted">Загружаем карту сезона…</p>`;
        try { SD = await api(`/api/season?city=${encodeURIComponent(P.city || "")}`); }
        catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
        P.city = SD.city;
        if (P.sel == null || !SD.districts[P.sel]) {
            const f = SD.districts.findIndex(x => x.name === SD.focus);
            P.sel = f >= 0 ? f : 0;
        }
        const mine = SD.districts.filter(x => x.mine).length;
        const foreign = SD.districts.filter(x => x.owner && !x.mine).length;
        box.innerHTML = `
            <div class="em-hero season">
                <small class="em-kicker">СЕЗОН ${SD.season} · ещё ${SD.days_left} ${plural(SD.days_left, "день", "дня", "дней")}</small>
                <h2>Топ перекуп города</h2>
                <p>Кто больше продал в районе — тот им владеет. Районы можно отбивать у других игроков.</p>
                <div class="em-mus-stats">
                    <div><b>${num(SD.my_points)}</b><small>мои очки</small></div>
                    <div><b>${SD.my_rank ? "#" + SD.my_rank : "—"}</b><small>место в городе</small></div>
                    <div><b>${mine}<small>/${SD.districts.length}</small></b><small>мои районы</small></div>
                </div>
            </div>
            <div class="em-chips">${SD.cities.map(c => `<button class="${c.name === SD.city ? "on" : ""}" onclick="Empire.seasonCity('${esc(c.name)}')">${esc(cityName(c.name))}${c.mine ? ` <i>🏳️${c.mine}</i>` : ""}</button>`).join("")}</div>
            <div class="em-mapbox">${mapSVG(SD, P.sel)}
                <div class="em-legend"><span><i class="me"></i>мои · ${mine}</span><span><i class="foe"></i>чужие · ${foreign}</span><span><i class="free"></i>ничьи · ${SD.districts.length - mine - foreign}</span></div>
            </div>
            <div id="em-dpanel">${districtHTML(SD.districts[P.sel])}</div>
            <div class="tk-sec"><b>🏆 Топ перекуп · ${esc(cityName(SD.city))}</b><small>очки за сезон</small></div>
            ${SD.top.length ? SD.top.map(r => `<button class="em-row ${r.me ? "me" : ""}" onclick="Empire.card(${r.pid})"><span class="em-rank">${r.rank}</span>${ava(r.nick, r.pid)}
                <div><b>${esc(r.nick)}${r.me ? " <i>· ты</i>" : ""}</b><small>${r.level} ур.</small></div><em>${num(r.points)} <small>очк.</small></em></button>`).join("")
                : `<div class="em-none">В этом городе в сезоне ещё никто не продавал</div>`}
            <div class="tk-sec"><b>🎁 Награды сезона</b><small>в конце сезона</small></div>
            <div class="em-rewards">${SD.rewards.map(r => `<div><b>${esc(r.what)}</b><small>${esc(r.reward)}</small></div>`).join("")}</div>
            <div class="em-howto"><b>Как набирать очки</b><div><span>🤝</span><p>${esc(SD.sale_points)}</p></div>
                <div><span>📍</span><p>Выбери точку продаж — все продажи в городе пойдут в этот район. Не выбрал — очки уходят в случайный район</p></div>
                <div><span>🏳️</span><p>Район становится твоим от ${SD.min_points} очков, если у тебя больше всех. Перебьёшь соседа — заберёшь его район</p></div></div>`;
    }

    function mapSVG(d, sel) {
        const fill = x => x.mine ? "var(--accent)" : x.owner ? x.owner.color : "url(#em-hatch)";
        const paths = d.districts.map((x, i) => `<path class="em-d ${i === sel ? "sel" : ""} ${x.mine ? "mine" : x.owner ? "foe" : "free"}" d="${x.path}" style="fill:${fill(x)}" onclick="Empire.pickDistrict(${i})"/>`).join("");
        const labels = d.districts.map((x, i) => `<g class="em-dl ${i === sel ? "sel" : ""}" transform="translate(${x.lx},${x.ly})" onclick="Empire.pickDistrict(${i})">
            ${x.name === d.focus ? `<text class="em-pin" y="-13">📍</text>` : ""}
            <text class="em-dn" y="1">${esc(x.name)}</text>
            <text class="em-do" y="12">${x.mine ? "★ твой" : x.owner ? esc(x.owner.nick) : "ничей"}</text></g>`).join("");
        return `<svg viewBox="0 0 300 300" class="em-map">
            <defs><pattern id="em-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="7" height="7" fill="#20242d"/><line x1="0" y1="0" x2="0" y2="7" stroke="#2d323d" stroke-width="3"/></pattern>
                <clipPath id="em-clip"><path d="${d.outline}"/></clipPath></defs>
            <path d="${d.outline}" class="em-out"/>
            ${paths}
            <path d="${d.river}" class="em-river" clip-path="url(#em-clip)"/>
            ${d.districts[sel] ? `<path d="${d.districts[sel].path}" class="em-selo"/>` : ""}
            ${labels}
        </svg>`;
    }

    function districtHTML(x) {
        if (!x) return "";
        const focus = SD.focus === x.name;
        const status = x.mine ? `<em class="mine">★ Твой район</em>` : x.owner ? `<em class="foe" style="--c:${x.owner.color}">Владеет ${esc(x.owner.nick)}</em>` : `<em>Ничей район</em>`;
        const need = x.mine ? `Держи оборону: у тебя ${num(x.my_points)} очк.` : x.owner
            ? `Чтобы отбить: ещё ${num(x.need)} очк. (у тебя ${num(x.my_points)}, у владельца ${num(x.owner.points)})`
            : `Чтобы забрать: ещё ${num(x.need)} очк. — примерно ${Math.max(1, Math.ceil(x.need / 10))} ${plural(Math.max(1, Math.ceil(x.need / 10)), "продажа", "продажи", "продаж")}`;
        return `<div class="em-dist">
            <div class="em-dist-h"><b>${esc(x.name)}</b>${status}</div>
            <p>${need}</p>
            ${x.top.length ? `<div class="em-dtop">${x.top.map((t, i) => `<span class="${t.me ? "me" : ""}">${["🥇", "🥈", "🥉"][i]} ${esc(t.nick)} · ${num(t.points)}</span>`).join("")}</div>` : ""}
            ${focus ? `<div class="em-focus on">📍 Сюда идут все твои продажи в г. ${esc(SD.city)}</div>`
                : `<button class="primary-button em-wide" onclick="Empire.focus('${esc(x.name)}')">📍 ${x.owner && !x.mine ? "Штурмовать район" : "Сделать точкой продаж"}</button>`}
        </div>`;
    }

    function pickDistrict(i) {
        page.season.sel = i; hapt();
        const svg = document.querySelector(".em-map");
        if (svg) svg.outerHTML = mapSVG(SD, i);
        const p = $("em-dpanel");
        if (p) p.innerHTML = districtHTML(SD.districts[i]);
    }
    function seasonCity(c) { page.season.city = c; page.season.sel = null; hapt(); loadSeason(); }
    async function focus(district) {
        try { const r = await post("/api/season/focus", { city: SD.city, district }); haptic("success"); toast(r.message, "success", 4000); loadSeason(); }
        catch (e) { toast(e.message, "error"); }
    }

    // =================================================================
    // ОНЛАЙН-АУКЦИОН (бета)
    // =================================================================
    let MP = null, mpTimer = null, mpTick = null, skew = 0, aucTab = "hall", busy = false;
    try { aucTab = localStorage.getItem("auc-tab") || "hall"; } catch (e) {}

    const left = iso => Math.max(0, new Date(iso).getTime() - (Date.now() + skew));
    // Обратный отсчёт словами, чтобы не путать с часами в игре: «22 мин 05 с»
    const clock = ms => { const s = Math.ceil(ms / 1000), m = Math.floor(s / 60); return m ? `${m} мин ${String(s % 60).padStart(2, "0")} с` : `${s} с`; };

    function aucTabs() {
        const bar = $("auc-tabs");
        if (!bar) return;
        bar.innerHTML = `<button class="${aucTab === "hall" ? "on" : ""}" onclick="Empire.aucTab('hall')">🔨 Торги в зале</button>
            <button class="${aucTab === "mp" ? "on" : ""}" onclick="Empire.aucTab('mp')">🌐 Онлайн <em>БЕТА</em></button>`;
        $("auction-body").classList.toggle("hidden", aucTab !== "hall");
        $("mp-body").classList.toggle("hidden", aucTab !== "mp");
        if (aucTab === "mp") mpStart(); else mpStop();
    }
    function setAucTab(t) { aucTab = t; try { localStorage.setItem("auc-tab", t); } catch (e) {} hapt(); aucTabs(); }

    function mpStart() {
        mpLoad();
        clearInterval(mpTimer); clearInterval(mpTick);
        mpTimer = setInterval(() => { if (currentScreen === "auction" && aucTab === "mp" && !document.hidden) mpLoad(); }, 3000);
        mpTick = setInterval(mpClock, 1000);
    }
    function mpStop() { clearInterval(mpTimer); clearInterval(mpTick); mpTimer = mpTick = null; }

    async function mpLoad() {
        if (busy) return;
        try { const d = await api("/api/mp"); skew = new Date(d.now).getTime() - Date.now(); MP = d; mpRender(); }
        catch (e) { const b = $("mp-body"); if (b && !MP) b.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    }

    function mpHead() {
        const toClose = left(MP.closes), open = MP.lots.some(l => l.status === "open" && left(l.ends_at) > 0);
        return open ? `<div class="mp-count"><small>до конца торгов партии ${esc(MP.hour_label)}</small><b>${clock(Math.max(toClose, ...MP.lots.filter(l => l.status === "open").map(l => left(l.ends_at))))}</b></div>`
            : `<div class="mp-count done"><small>партия ${esc(MP.hour_label)} завершена · новая в ${esc(MP.next_label)}</small><b>${clock(left(MP.next_at))}</b></div>`;
    }

    function lotHTML(l) {
        const ms = left(l.ends_at), open = l.status === "open" && ms > 0;
        const ph = l.mystery && l.status === "open"
            ? `<div class="mp-myst">${SIL}<span>?</span><small>${esc(l.years)} · ${esc(BODY[l.body] || "кузов скрыт")}</small></div>`
            : (window.marketCarPhoto ? marketCarPhoto({ id: l.i + 7, color_hex: l.color_hex, body: l.body }) : "");
        const st = l.me_leading ? `<em class="mp-st lead">🙋 Твоя ставка первая</em>` : l.my_bid ? `<em class="mp-st out">⚠️ Тебя перебили</em>` : "";
        const snipe = open && ms < 60000;
        return `<div class="mp-lot ${l.me_leading ? "lead" : l.my_bid ? "out" : ""} ${l.mystery ? "myst" : ""}">
            <div class="mp-ph">${ph}<span class="ap-seg s${l.i + 1}">${esc(l.segment)}</span>
                ${l.mystery ? `<span class="mp-tag">❓ Тёмная лошадка</span>` : ""}${l.legend ? `<span class="mp-tag leg">🏛️ Экспонат музея</span>` : ""}
                <span class="mp-lno">Лот ${l.i + 1}</span></div>
            <div class="mp-b">
                <b class="mp-name">${l.mystery && l.status === "open" ? "Тёмная лошадка" : esc(l.name)}</b>
                <small class="mp-spec">${l.mystery && l.status === "open" ? `Класс «${esc(l.segment)}» · ${esc(l.years)} · что за машина — узнаешь после торгов` : `${l.year} · ${num(l.mileage)} км · ${esc(l.condition)} · ${esc(l.gearbox || "")}`}</small>
                <div class="mp-price"><div><small>${l.price ? "Ставка" : "Старт"}</small><b>${rub(l.price || l.start)}</b></div>
                    <div class="mp-time ${snipe ? "hot" : ""}" data-end="${esc(l.ends_at)}"><small>${snipe ? "продление!" : "до конца"}</small><b>${open ? clock(ms) : "—"}</b></div></div>
                <div class="mp-who">${l.leader ? `👑 <b>${esc(l.leader)}</b>` : "Ставок пока нет"} · ${l.bidders} ${plural(l.bidders, "участник", "участника", "участников")}${l.est ? ` · оценка ${short(l.est[0])}–${short(l.est[1])} ₽` : ""}</div>
                ${st}
                ${open ? `<div class="mp-btns">
                    <button class="mp-bid" ${l.me_leading ? "disabled" : ""} onclick="Empire.bid(${l.i}, 1)"><span>🙋 Ставка</span><b>${rub(l.next)}</b></button>
                    <button class="mp-bid2" ${l.me_leading || !l.price ? "disabled" : ""} onclick="Empire.bid(${l.i}, 5)">+5 шагов<small>${short((l.price || 0) + l.step * 5)}</small></button></div>`
                    : `<div class="mp-closed ${l.status}">${l.status === "sold" ? `🔨 Продано: <b>${esc(l.leader)}</b> · ${rub(l.price)}` : l.status === "unsold" ? "Без ставок — лот снят" : "⏳ Подводим итоги…"}</div>`}
                ${l.hist.length ? `<div class="mp-hist">${l.hist.map(h => `<span class="${h.me ? "me" : ""}">${esc(h.nick)} <b>${short(h.amount)}</b></span>`).join("")}</div>` : ""}
            </div></div>`;
    }

    function mpRender() {
        const b = $("mp-body");
        if (!b || !MP) return;
        const y = window.scrollY;
        b.innerHTML = `
            <div class="ap-hero mp-hero">
                <div class="ap-hero-glow"></div>
                <div class="ap-logo"><span>🌐</span><div><b>ОНЛАЙН-ТОРГИ</b><small><em class="mp-beta">БЕТА</em> только живые игроки — без ботов</small></div></div>
                <div class="ap-facts"><div><b>1 ч</b><small>новая партия</small></div><div><b>4 + 1</b><small>лота + тёмная лошадка</small></div><div><b>${MP.legend_chance}%</b><small>шанс легенды</small></div></div>
                <div id="mp-head">${mpHead()}</div>
                <div class="mp-meta"><span>👥 в игре: <b>${MP.online}</b></span><span>🔒 в ставках: <b>${rub(MP.held)}</b></span><span>💳 на счету: <b>${rub(MP.balance)}</b></span></div>
            </div>
            <div class="ap-h">Партия ${esc(MP.hour_label)}</div>
            <div class="mp-lots">${MP.lots.map(lotHTML).join("")}</div>
            ${MP.prev.length ? `<div class="ap-h">Итоги партии в ${esc(MP.prev[0] && MP.prev.length ? prevLabel() : "")}</div>
                <div class="mp-prev">${MP.prev.map(p => `<div class="${p.me ? "me" : ""}"><span>${p.mystery ? "❓ " : ""}${esc(p.name)}</span>
                    <b>${p.status === "sold" ? `${rub(p.price)} · ${esc(p.leader)}${p.me ? " (ты)" : ""}` : "без ставок"}</b></div>`).join("")}</div>` : ""}
            <div class="ap-note">⚖️ Ставка сразу блокируется на счету. Перебили — деньги мгновенно возвращаются. Ставка в последнюю минуту продлевает лот ещё на минуту. Выигранная машина приезжает в гараж родного города — нужно свободное место. Осмотра нет: лоты как есть.</div>`;
        window.scrollTo(0, y);
    }
    const prevLabel = () => { const h = Number(String(MP.hour_label).slice(0, 2)); return `${String((h + 23) % 24).padStart(2, "0")}:00`; };

    function mpClock() {
        if (!MP || currentScreen !== "auction" || aucTab !== "mp") return;
        const h = $("mp-head");
        if (h) h.innerHTML = mpHead();
        document.querySelectorAll(".mp-time[data-end]").forEach(el => {
            const ms = left(el.dataset.end);
            const b = el.querySelector("b");
            if (b) b.textContent = ms > 0 ? clock(ms) : "—";
            el.classList.toggle("hot", ms > 0 && ms < 60000);
        });
    }

    async function bid(i, steps) {
        if (busy || !MP) return;
        const l = MP.lots.find(x => x.i === i);
        const price = l.price == null ? l.start : l.price + l.step * steps;
        if (steps > 1 && !(await askConfirm(`Сразу +5 шагов: ставка ${rub(price)}?`))) return;
        busy = true;
        try {
            const r = await post("/api/mp/bid", { hour: MP.hour, i, steps });
            haptic("success"); hapt("heavy");
            if (window.Auction && Auction.sound) Auction.sound("bid");
            toast(r.message, "success");
            skew = new Date(r.now).getTime() - Date.now(); MP = r; mpRender();
            refresh();
        } catch (e) { toast(e.message, "error"); }
        finally { busy = false; }
    }

    // =================================================================
    // ЭКРАНЫ
    // =================================================================
    function onScreen(name) {
        if (name !== "auction") mpStop();
        if (name === "story") loadStory();
        if (name === "life") loadLife();
        if (name === "museum") loadMuseum();
        if (name === "leaders") loadLeaders();
        if (name === "season") loadSeason();
        if (name === "auction") aucTabs();
    }

    return {
        applyState, profileHTML, onScreen, plateHTML,
        claim, repay, buyBiz, collect, house, plate, pickCar,
        openMuseum, like, lb, card, closeCard, pickDistrict, seasonCity, focus,
        aucTab: setAucTab, bid,
    };
})();
