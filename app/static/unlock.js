// --------------------------------------------------
// ПОСТЕПЕННОЕ ОТКРЫТИЕ РАЗДЕЛОВ: новичок видит только главное (телефон с авторынком,
// задания, гараж, карту). Остальное появляется по мере роста — с карточкой «Открыт новый раздел»
// и меткой NEW на плитке. Что открылось однажды, больше не прячется. Старые игроки видят всё сразу.
// --------------------------------------------------
window.Unlock = (() => {
    const KEY = "ul-open", NEW = "ul-new";
    const en = () => window.I18N && I18N.lang === "en";
    // need(s): s = { lvl, deals, owned, ch }
    const LIST = [
        { id: "calendar", sel: "#screen-menu .menu-tile[onclick*=\"'calendar'\"]", icon: "📅", title: "Календарь", en_title: "Calendar",
          text: "Все осмотры и сделки по времени — чтобы ничего не проспать", en_text: "All inspections and deals on a timeline — so you never miss one",
          need: s => s.lvl >= 2 || s.deals >= 1 || s.owned >= 1, go: () => showScreen("calendar") },
        { id: "workshop", sel: "#menu-workshop", icon: "🔧", title: "Мастерская", en_title: "Workshop",
          text: "Чини и крась машины своими руками — так они дорожают", en_text: "Repair and paint cars yourself — that's how they gain value",
          need: s => s.lvl >= 2 || s.deals >= 1, go: () => openWorkshopMenu() },
        { id: "plates", sel: "#menu-nmr", icon: "🔢", title: "Номера", en_title: "Plates",
          text: "Печатай номера на прессе, лови блатные, ставь их на машины и продавай на рынке", en_text: "Press number plates, catch rare ones, put them on cars and trade them on the market",
          need: s => s.lvl >= 2, go: () => Nomera.open() },
        { id: "shop", sel: ".app-icon[data-app=\"shop\"]", icon: "🛒", title: "Магазин", en_title: "Shop",
          text: "Запчасти и инструменты для мастерской — в телефоне", en_text: "Parts and tools for the workshop — in your phone",
          need: s => s.lvl >= 2 || s.deals >= 1, go: () => showScreen("shop") },
        { id: "achievements", sel: ".menu-ach", icon: "🏆", title: "Достижения", en_title: "Achievements",
          text: "Большие цели с наградами — деньги, опыт и титулы", en_text: "Big goals with rewards — money, XP and titles",
          need: s => s.lvl >= 3 || s.deals >= 3, go: () => showScreen("achievements") },
        { id: "tickets", sel: ".app-icon[data-app=\"tickets\"]", icon: "🎟️", title: "Билеты", en_title: "Tickets",
          text: "Поезда и самолёты в другие города — там свои цены и машины", en_text: "Trains and planes to other cities — with their own prices and cars",
          need: s => s.lvl >= 3 || s.deals >= 2, go: () => showScreen("tickets") },
        { id: "online", sel: "#menu-online", icon: "🟢", title: "Онлайн: лидеры и районы", en_title: "Online: leaderboards and districts",
          text: "Соревнуйся с живыми игроками: таблицы лидеров и война за районы города", en_text: "Compete with real players: leaderboards and the war for city districts",
          need: s => s.lvl >= 3 || s.deals >= 1, go: () => showScreen("season") },
        { id: "auction", sel: ".app-icon[data-app=\"auction\"]", icon: "🔨", title: "Аукцион", en_title: "Auction",
          text: "Городские автоторги: лоты дешевле рынка, но без осмотра", en_text: "City car auctions: lots below market price, but no inspection",
          need: s => s.lvl >= 4 || s.deals >= 6, go: () => showScreen("auction") },
        { id: "museum", sel: "#menu-online button[onclick*=\"openMuseum\"]", icon: "🏛️", title: "Музей легенд", en_title: "Museum of legends",
          text: "Десять легендарных машин со своими историями. Собери все", en_text: "Ten legendary cars with their own stories. Collect them all",
          need: s => s.lvl >= 5 || s.ch >= 3, go: () => Empire.openMuseum(0) },
        { id: "hands", sel: ".app-icon[data-app=\"hands\"]", icon: "🏛️", title: "Рынок легенд", en_title: "Legend market",
          text: "Покупай музейные легенды у живых игроков и продавай свои за любую цену", en_text: "Buy museum legends from real players and sell yours at any price",
          need: s => s.lvl >= 5, go: () => showScreen("hands") },
        { id: "mp", sel: "#mo-mp", icon: "🌐", title: "Онлайн-торги", en_title: "Online auction",
          text: "Пять раз в день: 5 машин и только живые игроки. Последняя — под покрывалом", en_text: "Five times a day: 5 cars and real players only. The last one is under a cover",
          need: s => s.lvl >= 5 || s.ch >= 3, go: () => Torgi.open() },
    ];
    const load = k => { try { const v = localStorage.getItem(k); return v === null ? null : new Set(JSON.parse(v)); } catch (e) { return null; } };
    const save = (k, set) => { try { localStorage.setItem(k, JSON.stringify([...set])); } catch (e) {} };
    let open = load(KEY), fresh = load(NEW) || new Set(), queue = [], shown = false;

    function stats(st) {
        const lvl = typeof featureLevel === "function" ? featureLevel() : Number(st?.level || 1);
        return { lvl, deals: Number(st?.deals || 0), owned: (st?.garage || []).length, ch: Number(st?.empire?.chapter || 1) };
    }

    function paint() {
        const all = !open;
        for (const u of LIST) {
            const on = all || open.has(u.id);
            document.querySelectorAll(u.sel).forEach(el => {
                el.classList.toggle("ul-hide", !on);
                let tag = el.querySelector(":scope > .ul-new");
                if (on && fresh.has(u.id)) {
                    if (!tag) {
                        tag = document.createElement("span");
                        tag.className = "ul-new";
                        tag.textContent = "NEW";
                        el.appendChild(tag);
                        el.addEventListener("click", () => seen(u.id), { once: true, capture: true });
                    }
                } else if (tag) tag.remove();
            });
        }
        if (window.MenuScene) MenuScene.relayout();       // кнопок по бокам стало больше — машине другое место
    }

    function seen(id) {
        if (!fresh.delete(id)) return;
        save(NEW, fresh);
        paint();
    }

    function apply(st) {
        if (!st) return;
        const s = stats(st);
        const first = open === null;
        if (first) open = new Set();
        // Уже игравший (есть сделки, машины или уровень) — показываем всё сразу, прятать привычное нельзя
        const veteran = first && (s.lvl >= 2 || s.deals >= 1 || s.owned >= 1);
        const got = [];
        for (const u of LIST) {
            if (open.has(u.id) || !(veteran || u.need(s))) continue;
            open.add(u.id);
            if (!first) { got.push(u); fresh.add(u.id); }
        }
        if (first || got.length) { save(KEY, open); save(NEW, fresh); }
        paint();
        if (got.length) { queue.push(...got); later(); }
    }

    // Карточка ждёт, пока закроется окно нового уровня и другие оверлеи
    function later() {
        if (shown || !queue.length) return;
        const hiddenEl = id => { const e = document.getElementById(id); return !e || e.classList.contains("hidden"); };
        const busy = !hiddenEl("lvlpop") || !hiddenEl("nick-modal") || !hiddenEl("world-pick") || !hiddenEl("war-pick") || document.querySelector(".tip-ov, #ride, .em-leg-card, .ride, #plg");
        if (busy) { setTimeout(later, 900); return; }
        card(queue.splice(0));
    }

    function card(items) {
        shown = true;
        const E = en();
        const el = document.createElement("div");
        el.className = "ul-pop";
        el.innerHTML = `<div class="ul-card">
            <div class="ul-burst">${items.slice(0, 3).map((u, i) => `<span style="--i:${i}">${u.icon}</span>`).join("")}</div>
            <small class="ul-kicker">🔓 ${E ? (items.length > 1 ? "NEW SECTIONS UNLOCKED" : "NEW SECTION UNLOCKED") : (items.length > 1 ? "ОТКРЫТЫ НОВЫЕ РАЗДЕЛЫ" : "ОТКРЫТ НОВЫЙ РАЗДЕЛ")}</small>
            <div class="ul-list">${items.map((u, i) => `<button class="ul-item" style="--i:${i}" data-id="${u.id}">
                <i>${u.icon}</i><div><b>${E ? u.en_title : u.title}</b><span>${E ? u.en_text : u.text}</span></div><em>›</em></button>`).join("")}</div>
            <button class="primary-button full ul-ok">${E ? "Great!" : "Круто!"}</button></div>`;
        document.body.appendChild(el);
        requestAnimationFrame(() => el.classList.add("on"));
        try { haptic("success"); } catch (e) {}
        const close = () => { el.classList.remove("on"); setTimeout(() => { el.remove(); shown = false; later(); }, 260); };
        el.querySelector(".ul-ok").onclick = close;
        el.onclick = e => { if (e.target === el) close(); };
        el.querySelectorAll(".ul-item").forEach(b => b.onclick = () => {
            const u = LIST.find(x => x.id === b.dataset.id);
            close();
            seen(u.id);
            if (typeof currentScreen !== "undefined" && u.id !== "online" && ["shop", "tickets", "auction"].includes(u.id) && currentScreen !== "home") showScreen("home");
            setTimeout(() => { try { u.go(); } catch (e) {} }, 280);
        });
    }

    // Новому игроку: что откроется дальше (для экрана заданий/профиля можно вывести)
    function next(st) {
        const s = stats(st);
        return LIST.filter(u => !(open && open.has(u.id)) && !u.need(s));
    }

    function reset() { try { localStorage.removeItem(KEY); localStorage.removeItem(NEW); } catch (e) {} open = null; fresh = new Set(); }

    return { apply, paint, next, reset, list: LIST };
})();
