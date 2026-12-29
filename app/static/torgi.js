// Онлайн-торги: пять залов в день. Приложение (расписание, лоты, билеты, стоянка, лента покупок), карточка в меню,
// плашка «торги начинаются» поверх любого экрана и вход по кнопке из бота. Сам зал — Auction.enterOnline в auction.js.
window.Torgi = (() => {
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const num = n => Math.round(Number(n) || 0).toLocaleString("ru-RU");
    const rub = n => `${num(n)} ₽`;
    const short = n => { n = Number(n) || 0; return n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, "").replace(".", ",")} млн` : `${Math.round(n / 1000)} тыс.`; };
    const range = e => e[0] >= 1e6 ? `${short(e[0]).replace(" млн", "")}–${short(e[1])}` : `${short(e[0])} – ${short(e[1])}`;
    const plural = (n, a, b, c) => { n = Math.abs(n) % 100; const k = n % 10; return n > 10 && n < 20 ? c : k > 1 && k < 5 ? b : k === 1 ? a : c; };
    const hapt = k => { try { Telegram.WebApp.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} };
    const post = (url, body) => api(url, { method: "POST", body: JSON.stringify(body || {}) });
    const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; };
    // фаза бесконечной анимации не сбрасывается, когда экран перерисовывается каждые несколько секунд
    const phase = ms => `animation-delay:-${Date.now() % ms}ms`;

    // ---------- время: торги идут по Москве, а часы в телефоне игрока показывают время игры ----------
    let skew = 0;
    const msTo = iso => new Date(iso).getTime() - (Date.now() + skew);
    const clock = ms => {
        const s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60);
        return h ? `${h} ч ${String(m % 60).padStart(2, "0")} мин` : m ? `${m} мин ${String(s % 60).padStart(2, "0")} с` : `${s} с`;
    };
    const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
    const day = iso => {
        const key = d => d.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
        const now = new Date(Date.now() + skew);
        return key(new Date(iso)) === key(now) ? "" : key(new Date(iso)) === key(new Date(+now + 864e5)) ? "завтра" : new Date(iso).toLocaleDateString("ru-RU", { weekday: "short", timeZone: "Europe/Moscow" });
    };

    // =================================================================
    // ГЛАВНОЕ МЕНЮ И ПЛАШКА
    // =================================================================
    const SOON = 15 * 60e3;
    let B = null;          // ближайшие залы и свой билет — из /api/state
    let NOW = null;        // идут ли торги прямо сейчас: {hour, lot} — из каждой отметки телефона
    let timer = null;

    function applyState(st) {
        const e = st && st.empire;
        bell(st && st.bell);
        if (!e || !e.mp) return;
        B = e.mp;
        NOW = B.now;
        skew = new Date(B.at).getTime() - Date.now();
        if (!timer) timer = setInterval(tick, 1000);
        tick();
    }
    function beat(mp) { if (!B) return; NOW = mp || null; tick(); }

    // Зал, о котором стоит сказать: тот, что идёт, иначе ближайший
    function near() {
        if (!B) return null;
        const live = B.halls.find(h => NOW ? h.hour === NOW.hour : msTo(h.starts) <= 0 && msTo(h.starts) > -20e3);
        if (live) return { h: live, live: true, lot: NOW ? NOW.lot : 1 };
        const h = B.halls.find(x => msTo(x.starts) > 0);
        return h ? { h, live: false, left: msTo(h.starts) } : null;
    }
    const locked = () => { const b = $("mo-mp"); return !b || !!b.closest(".ul-hide"); };

    function tick() {
        const n = near();
        badge(n);
        if (currentScreen === "menu") strip(n);
        bar(n);
        clocks();
    }
    // Значок на «Торгах» в блоке «Онлайн»: билет, «LIVE» или время ближайшего зала
    function badge(n) {
        const el = document.querySelector("#mo-mp .mo-hot");
        if (!el || !n) return;
        el.textContent = n.live ? "LIVE" : B.ticket ? `🎟️${B.ticket}` : n.h.label;
        el.classList.toggle("off", !n.live && !B.ticket && n.left > SOON);
    }
    function strip(n) {
        const el = $("menu-mp");
        if (!el) return;
        if (!n || locked()) { el.classList.add("hidden"); return; }
        const { h } = n, soon = !n.live && n.left <= SOON, mine = B.ticket === h.label;
        el.className = `mm-card menu-mp ${n.live ? "st-live" : soon ? "st-soon" : "st-calm"} ${h.prime ? "prime" : ""}`;
        const sub = n.live ? `Онлайн-торги · лот ${n.lot} из 5` : `${mine ? "🎟️ билет есть, " : h.prime ? "Торги " : "Онлайн-торги "}в ${h.label} МСК${h.prime ? " · точно легенда" : ""}`;
        const right = n.live ? "Войти ›" : n.left > 3600e3 ? clock(n.left) : mmss(n.left);
        const key = [h.hour, sub, n.live].join();
        if (el.dataset.k !== key) {
            el.dataset.k = key;
            el.innerHTML = Menu.card("gavel", esc(h.title), sub, "<em></em>");
        }
        el.lastElementChild.textContent = right;
    }

    // ---------- карточка «Включи уведомления»: по желанию, с подарком. Закрыл — неделю не показываем ----------
    let bellBusy = false, bellStart = false, bellGift = 0;
    function bell(b) {
        const el = $("menu-bell");
        if (!el || !b || bellBusy) return;
        bellGift = b.gift;
        const off = Date.now() < Number(store("bell-off") || 0);
        if (!b.gift || off || !gameState?.nickname || locked()) { el.classList.add("hidden"); return; }
        el.classList.remove("hidden");
        const key = [b.on, b.gift, bellStart].join();
        if (el.dataset.k === key) return;
        el.dataset.k = key;
        el.innerHTML = `<button class="mbl-go" onclick="Torgi.bellOn()"><i class="mm-ic">${Menu.mi("bell")}</i><span><b>${b.on ? "Подарок за уведомления" : bellStart ? "Нажми «Старт» в боте" : "Включи уведомления"}</b>
            <small>${b.on ? "Они у тебя включены, забирай" : bellStart ? "И вернись сюда за подарком" : "Торги и война районов"}</small></span><em>+${num(b.gift)} ₽</em></button>
            <button class="mbl-x" aria-label="Закрыть" onclick="Torgi.bellOff()">✕</button>`;
    }
    function bellOff() { hapt(); store("bell-off", String(Date.now() + 7 * 864e5)); $("menu-bell").classList.add("hidden"); }
    // Окно «Разрешить» показывает сам Telegram. null — окна нет (старое приложение) или ответа не дождались
    const askWrite = () => new Promise(res => {
        const W = window.Telegram && Telegram.WebApp;
        if (!W || !W.requestWriteAccess || (W.isVersionAtLeast && !W.isVersionAtLeast("6.9"))) return res(null);
        setTimeout(() => res(null), 60e3);
        try { W.requestWriteAccess(ok => res(!!ok)); } catch (e) { res(null); }
    });
    async function bellOn() {
        if (bellBusy) return;
        bellBusy = true; hapt();
        const el = $("menu-bell"); el.classList.add("busy");
        try {
            if (!gameState.bell.on && !bellStart && await askWrite() === false) { toast("Не разрешил, и ладно. Включить можно в любой момент", "info"); return; }
            const r = await post("/api/bell");
            if (!r.ok) {                                         // бота заблокировали или не запускали: окно не помогло
                const again = bellStart;
                bellStart = true; gameState.bell.on = false;
                if (again) toast("Бот пока не может тебе написать. Нажми в чате «Старт»", "info", 5000);
                const url = "https://t.me/perekupcargamebot?start=play", W = window.Telegram && Telegram.WebApp;
                if (W && W.openTelegramLink) W.openTelegramLink(url); else window.open(url, "_blank");
                return;
            }
            bellStart = false; gameState.bell = { on: true, gift: 0 };
            if (D) { D.notify = true; D.bot_dead = false; }
            haptic("success");
            if (r.paid && window.Empire && Empire.burst) { const q = el.getBoundingClientRect(); Empire.burst(q.left + q.width / 2, q.top + q.height / 2, { emoji: ["🔔", "💵", "✨"], n: 18 }); }
            toast(r.paid ? `🔔 Уведомления включены. Подарок: +${num(r.paid)} ₽` : "🔔 Уведомления включены", "success", 4500);
            if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
        finally { bellBusy = false; el.classList.remove("busy"); bell(gameState.bell); }
    }

    // Плашка: за 15 минут, за минуту и когда торги начались. Закрыл — про этот зал больше не напомним
    let shown = null, barT = null;
    const seen = new Set();
    function bar(n) {
        if (!n || (!n.live && n.left > SOON)) { hideBar(); return; }
        const stage = n.live ? "live" : n.left <= 60e3 ? "minute" : "soon", id = `${n.h.hour}:${stage}`;
        if (shown === id) { const c = $("mp-bar")?.querySelector("em"); if (c && !n.live) c.textContent = mmss(n.left); return; }
        if (seen.has(id) || store("mp-bar") === id || store("mp-bar-off") === n.h.hour || !free()) return;
        seen.add(id); store("mp-bar", id);
        showBar(n, id, stage);
    }
    // Не поверх зала торгов, пролога, окон и не там, где палец занят делом
    const free = () => typeof gameUnlocked !== "undefined" && gameUnlocked && gameState && gameState.nickname && !document.hidden
        && !document.body.classList.contains("locked") && !document.querySelector("#auc, #plg, #ride, .lvlpop:not(.hidden), .ul-pop, .em-modal.on, .modal:not(.hidden)")
        && !["auction", "workshop", "chat", "buyerChat"].includes(currentScreen);
    function showBar(n, id, stage) {
        hideBar(true);
        const el = document.createElement("div");
        el.id = "mp-bar"; el.className = `mp-bar ${n.live ? "b-live" : ""}`; el.setAttribute("role", "status");
        el.innerHTML = `<button class="mb-go"><i>${n.h.icon}</i><span><b>${stage === "live" ? "Онлайн-торги начались" : "Скоро онлайн-торги"}</b>
            <small>${esc(n.h.title)}${n.h.prime ? " · под покрывалом легенда" : ""}</small></span><em>${stage === "live" ? "Войти" : mmss(n.left)}</em></button><button class="mb-x" aria-label="Закрыть">✕</button>`;
        el.querySelector(".mb-go").onclick = () => { hideBar(); open(); };
        el.querySelector(".mb-x").onclick = () => { store("mp-bar-off", n.h.hour); hideBar(); };
        document.body.appendChild(el);
        shown = id;
        requestAnimationFrame(() => el.classList.add("on"));
        hapt("light");
        clearTimeout(barT);
        barT = setTimeout(hideBar, 12e3);
    }
    function hideBar(now) {
        const el = $("mp-bar");
        shown = null;
        if (!el) return;
        el.classList.remove("on");
        if (now === true) el.remove(); else setTimeout(() => el.remove(), 300);
    }

    // Кнопка из бота (/?go=mp) или из поста в канале (?startapp=mp) — сразу к торгам
    function fromLink() {
        let go = "";
        try { go = new URLSearchParams(location.search).get("go") || window.Telegram?.WebApp?.initDataUnsafe?.start_param || ""; } catch (e) {}
        if (go === "mp" && gameState && gameState.nickname) open();
    }

    // =================================================================
    // ПРИЛОЖЕНИЕ «АУКЦИОН» → «ОНЛАЙН»
    // =================================================================
    let D = null, tab = store("auc-tab") || "hall", poll = null, busy = false, first = true, sel = null, fromMenu = false, odd = false, allFeed = false;

    function tabs() {
        const box = $("auc-tabs");
        if (!box) return;
        box.innerHTML = `<button class="${tab === "hall" ? "on" : ""}" onclick="Torgi.tab('hall')">🔨 Торги в городе</button>
            <button class="${tab === "mp" ? "on" : ""}" onclick="Torgi.tab('mp')"><i class="em-dot" style="${phase(1600)}"></i>Онлайн</button>`;
        $("auction-body").classList.toggle("hidden", tab !== "hall");
        $("mp-body").classList.toggle("hidden", tab !== "mp");
        if (tab === "mp") start(); else stop();
    }
    function setTab(t) { tab = t; store("auc-tab", t); hapt(); tabs(); }
    // из меню, плашки и бота — сразу в онлайн-торги, а «назад» вернёт в меню
    function open() { tab = "mp"; fromMenu = true; store("auc-tab", "mp"); hideBar(); showScreen("auction"); }
    function backToMenu() { const r = fromMenu; fromMenu = false; return r; }
    function onScreen(name) {
        if (name === "auction") return tabs();
        stop(); fromMenu = false;
        if (name === "menu") tick();
    }

    const onPage = () => currentScreen === "auction" && tab === "mp";
    function start() {
        first = true;
        load();
        clearInterval(poll);
        // каталог меняется только от ударов молотка и новых билетов: пока до торгов далеко, спрашиваем реже
        poll = setInterval(() => {
            odd = !odd;
            const hot = D && D.sessions.some(s => s.phase === "live" || (s.phase === "waiting" && msTo(s.starts) < 120e3));
            if (onPage() && !gameAsleep() && !$("auc") && (hot || odd)) load();
        }, 5000);
    }
    function stop() { clearInterval(poll); poll = null; }
    function refresh() { if (onPage()) load(); }

    async function load() {
        if (busy) return;
        try { const d = await api("/api/mp"); skew = new Date(d.now).getTime() - Date.now(); D = d; render(); }
        catch (e) { const b = $("mp-body"); if (b && !D) b.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    }

    const phaseText = s => s.phase === "live" ? `🔴 лот ${s.lot_now} из 5` : s.phase === "done" ? "окончены" : `через ${clock(msTo(s.starts))}`;
    const tickets = n => n ? `${num(n)} ${plural(n, "билет", "билета", "билетов")}` : "будь первым";

    function heroHTML(s) {
        const live = s.phase === "live", done = s.phase === "done", dark = s.lots[s.lots.length - 1];
        const tail = done ? (dark.hidden ? "❓ Тёмную лошадку никто не забрал, так и увезли под покрывалом."
                : `${dark.legend ? "🏛️" : "❓"} Под покрывалом была <b>${esc(dark.name)}</b>, ушла за ${short(dark.price)} ₽.`)
            : s.big ? "🏛️ Под покрывалом <b>«Супра»</b>, легенда музея. Забрать её здесь можно раз в неделю."
            : s.prime ? "🏛️ Под покрывалом <b>точно легенда музея</b>. Какая именно, узнаете после удара молотка."
            : `❓ Последняя машина под покрывалом: с шансом <b>${D.legend_chance}%</b> там легенда музея.`;
        return `<div class="tg-hero ${s.prime ? "prime" : ""} ${live ? "live" : ""}">
            <div class="tg-h"><i>${s.icon}</i><div><small>${s.big ? "Главный зал недели" : done ? "Торги прошли" : live ? "Идут прямо сейчас" : "Ближайшие торги"}</small><b>${esc(s.title)}</b><span>${esc(s.sub)}</span></div></div>
            <div class="tg-time"><div><small>${done ? "начинались" : "начало"}</small><b>${esc(s.label)}</b><em>по Москве</em></div>
                <div><small>${live ? "на подиуме" : done ? "продано" : "осталось"}</small><b ${live || done ? "" : `data-cd="${esc(s.starts)}"`}>${live ? `лот ${s.lot_now}` : done ? `${s.lots.filter(l => l.status === "sold").length} из 5` : clock(msTo(s.starts))}</b><em>${live ? "из пяти" : done ? "машин" : `${s.people || s.players ? tickets(s.players) : "зал пока пуст"}`}</em></div></div>
            <p>${tail}</p>
        </div>`;
    }

    // Расписание: ближайшие пять залов. Билеты продаются на те, что есть в sessions
    function scheduleHTML() {
        return `<div class="tg-sched">${D.halls.map(h => {
            const s = D.sessions.find(x => x.hour === h.hour), d = day(h.starts);
            return `<button class="${h.prime ? "prime" : ""} ${sel === h.hour ? "on" : ""}" ${s ? `onclick="Torgi.pick('${h.hour}')"` : "disabled"}>
                <b>${esc(h.label)}</b><i>${h.icon}</i><span>${esc(h.title)}<small>${d ? `${d} · ` : ""}${h.prime ? "🏛️ точно легенда" : s && s.registered ? "🎟️ билет есть" : `через <u data-cd="${esc(h.starts)}">${clock(msTo(h.starts))}</u>`}</small></span></button>`;
        }).join("")}</div>`;
    }

    function lotCard(l, i, s) {
        const hid = l.hidden;
        const ph = hid ? `<div class="mp-myst">${window.Empire ? Empire.sil : ""}<span style="${phase(2400)}">?</span></div>`
            : (window.marketCarPhoto ? marketCarPhoto({ ...l, id: i + 11, market_price: l.est && l.est[0] }) : "");
        const now = s.phase === "live" && (l.status === "live" || l.status === "intro");
        const res = l.status === "sold" ? `<div class="mp-res ${l.mine ? "mine" : ""}">🔨 ${l.mine ? "Твой лот" : `Продано: ${esc(l.winner)}`} · ${rub(l.price)}</div>`
            : l.status === "unsold" ? `<div class="mp-res un">${hid ? "Никто не рискнул: увезли под покрывалом" : "Без ставок, снят с торгов"}</div>`
            : now ? `<div class="mp-res now"><i class="em-dot" style="${phase(1600)}"></i>Сейчас на подиуме</div>` : "";
        return `<div class="ap-lot ${hid ? "mp-hid" : ""} ${now ? "mp-now" : ""}" style="--i:${i}">
            <div class="ap-lot-ph">${ph}<span class="ap-seg s${i + 1}">${esc(l.segment)}</span><span class="ap-no">Лот ${i + 1}</span>
                ${l.legend ? `<span class="mp-tag leg">🏛️ Легенда</span>` : ""}</div>
            <div class="ap-lot-b"><b>${hid ? "Тёмная лошадка" : esc(l.name)}</b>
                <small>${hid ? "Что за машина, покажут после удара молотка" : `${l.year} · ${num(l.mileage)} км · ${esc(l.condition)} · ${esc(l.gearbox || "")}`}</small>
                <small class="ap-src">${hid ? (l.legend ? "Но это точно легенда музея" : "Может оказаться легендой музея") : esc(l.source)}</small>
                <div class="ap-pr"><span><small>Старт</small><b>${rub(l.start)}</b></span><span><small>Оценка</small><b>${hid ? "секрет" : range(l.est)}</b></span></div>
                ${res}</div>
        </div>`;
    }

    // Выиграл, а гараж полный: машины ждут здесь
    function parkedHTML() {
        if (!D.parked.length) return "";
        return `<div class="ap-h">🅿️ Стоянка торгов <span class="tg-side">${D.parked.length} из ${D.park_max}</span></div>
            <div class="tg-park">${D.parked.map(c => `<div><div class="tg-ph">${window.marketCarPhoto ? marketCarPhoto(c) : ""}</div>
                <span><b>${esc(c.name)}</b><small>${c.year} · куплена за ${short(c.purchase_price)} ₽</small></span>
                <button class="primary-button small-button" ${D.garage_full ? "disabled" : ""} onclick="Torgi.unpark(${Number(c.id)}, this)">Забрать</button></div>`).join("")}
            ${D.garage_full ? `<p>В гараже нет мест. Продай машину или <a onclick="showScreen('map')">расширь гараж на карте</a>, и забирай.</p>` : ""}</div>`;
    }

    function feedHTML() {
        if (!D.feed.length) return "";
        const when = r => { const m = Math.max(0, Math.round(-msTo(r.at) / 60000)); return m < 1 ? "сейчас" : m < 60 ? `${m} мин назад` : m < 1440 ? `${Math.floor(m / 60)} ч назад` : `${Math.floor(m / 1440)} дн. назад`; };
        return `<div class="ap-h">Последние покупки</div><div class="tg-feed">${D.feed.slice(0, allFeed ? D.feed.length : 5).map(r => `<button class="${r.mine ? "me" : ""} ${r.legend ? "leg" : ""}" onclick="Empire.card(${r.pid})">
                <i>${r.legend ? "🏛️" : r.hidden ? "❓" : "🔨"}</i><span><b>${esc(r.name)}</b><small>${r.mine ? "Ты" : esc(r.nick)} · ${when(r)}</small></span><em>${short(r.price)} ₽</em></button>`).join("")}
            ${!allFeed && D.feed.length > 5 ? `<button class="tg-more" onclick="Torgi.more()">Показать ещё</button>` : ""}</div>`;
    }

    // Напоминания бота
    function notifyHTML() {
        const blocked = D.notify && D.bot_dead;
        return `<div class="tg-bell ${D.notify && !blocked ? "on" : ""}"><i>${D.notify && !blocked ? "🔔" : "🔕"}</i>
            <span><b>Напоминать о торгах</b><small>${blocked ? "Бот пока не может тебе написать: разреши ему сообщения" : D.notify ? `Бот напишет за ${D.remind} минут до начала` : "Напоминания выключены"}</small></span>
            <button role="switch" aria-checked="${D.notify && !blocked}" aria-label="Напоминать о торгах" onclick="Torgi.notify()"><u></u></button></div>`;
    }

    function stickyHTML(s) {
        if (s.phase === "done") {
            const nx = D.sessions.find(x => x.phase !== "done");
            return nx ? `<button class="ap-reg ok" onclick="Torgi.pick('${nx.hour}')"><span>Следующий зал</span><b>${nx.icon} в ${esc(nx.label)}</b></button>` : "";
        }
        const when = s.phase === "live" ? "идут!" : `<i data-cd="${esc(s.starts)}">${clock(msTo(s.starts))}</i>`;
        if (s.registered) return `<button class="ap-reg ok" onclick="Torgi.enter('${s.hour}')"><span>🔨 Войти в зал · табличка №${s.paddle}</span><b>${when}</b></button>`;
        const low = gameState && Number(gameState.level) < 5;
        const watch = `<button class="tg-watch" onclick="Torgi.enter('${s.hour}')"><i>👀</i>${s.phase === "live" ? "Смотреть" : "В зал"}</button>`;
        if (low) return `<div class="tg-two">${watch}<div class="ap-reg-closed">🔒 Ставки с 5 уровня: машины здесь от миллиона</div></div>`;
        return `<div class="tg-two">${watch}<button class="ap-reg" onclick="Torgi.buy('${s.hour}', this)"><span>🎟️ Билет на ${esc(s.label)}<small>${D.price ? "не выиграешь — вернём" : "первый билет"}</small></span><b>${D.price ? rub(D.price) : "бесплатно"}</b></button></div>`;
    }

    function render() {
        const b = $("mp-body");
        if (!b || !D) return;
        const ses = D.sessions;
        if (first || !ses.some(s => s.hour === sel)) sel = (ses.find(s => s.phase !== "done") || ses[0]).hour;
        const cur = ses.find(s => s.hour === sel), y = window.scrollY;
        b.innerHTML = `${heroHTML(cur)}
            ${parkedHTML()}
            <div class="ap-h">Расписание <span class="mp-online"><i class="em-dot" style="${phase(1600)}"></i>в игре ${num(D.online)}</span></div>
            ${scheduleHTML()}
            <div class="ap-h">Лоты в ${esc(cur.label)}</div>
            <div class="ap-lots" id="mp-lots">${cur.lots.map((l, i) => lotCard(l, i, cur)).join("")}</div>
            ${feedHTML()}
            ${notifyHTML()}
            <div class="ap-note">⚖️ Ставка сразу блокируется на счету, перебили — деньги тут же возвращаются. Осмотра перед торгами нет: дефекты всплывут уже у тебя. Нет места в гараже — машина подождёт на стоянке торгов.</div>
            <div class="ap-sticky">${stickyHTML(cur)}</div>`;
        if (first) { first = false; if (window.Empire && Empire.stagger) Empire.stagger($("mp-lots")); }
        else window.scrollTo(0, y);
    }

    function clocks() {
        if (!D || !onPage()) return;
        document.querySelectorAll("#mp-body [data-cd]").forEach(el => { el.textContent = clock(msTo(el.dataset.cd)); });
        // торги начались — обновить сразу, не дожидаясь опроса
        if (!$("auc") && D.sessions.some(s => s.phase === "waiting" && msTo(s.starts) <= 0)) load();
    }

    function pick(hour) { sel = hour; hapt(); render(); window.scrollTo({ top: 0, behavior: "smooth" }); }
    function more() { allFeed = true; hapt(); render(); }

    async function buy(hour, btn) {
        const s = D.sessions.find(x => x.hour === hour);
        if (D.price && !(await askConfirm(`Билет на онлайн-торги в ${s.label} — ${rub(D.price)}. Это залог: ничего не выиграешь, и деньги вернутся. Берём?`))) return;
        const r0 = btn.getBoundingClientRect();
        busy = true;
        try {
            const r = await post("/api/mp/register", { hour });
            haptic("success");
            if (window.Empire && Empire.burst) Empire.burst(r0.left + r0.width / 2, r0.top + r0.height / 2, { emoji: ["🎟️", "✨", "🔨"], n: 16 });
            toast(r.message, "success", 4500);
            if (window.loadState) loadState().catch(() => {});
            busy = false;
            await load();
            if (s.phase === "live" || msTo(s.starts) < 60e3) setTimeout(() => enter(hour), 600);
        } catch (e) { toast(e.message, "error"); }
        busy = false;
    }
    function enter(hour) { if (window.Auction && Auction.enterOnline) Auction.enterOnline(hour); }

    async function unpark(id, btn) {
        btn.disabled = true;
        try {
            const r = await post("/api/mp/unpark", { car_id: id });
            haptic("success"); toast(r.message, "success");
            if (window.loadState) loadState().catch(() => {});
        } catch (e) { toast(e.message, "error"); }
        load();
    }

    // Переключатель напоминаний. Игрок ни разу не писал боту — Telegram спросит у него разрешение
    async function notify() {
        hapt();
        const on = !(D.notify && !D.bot_dead);
        try {
            if (on && D.bot_dead) {
                const ok = await askWrite();
                if (ok === false) { toast("Без разрешения бот не сможет написать", "info"); return; }
                if (ok === null) { toast("Открой чат с ботом и нажми «Старт», тогда он сможет написать", "info", 5000); return; }
            }
            await post("/api/mp/notify", { on });
            D.notify = on; if (on) D.bot_dead = false;
            toast(on ? `🔔 Бот напишет за ${D.remind} минут до торгов` : "🔕 Больше не напоминаем", "success");
            render();
        } catch (e) { toast(e.message, "error"); }
    }

    return { applyState, bellOn, bellOff, beat, open, tab: setTab, backToMenu, onScreen, refresh, pick, more, buy, enter, unpark, notify, fromLink, clock, msTo };
})();
