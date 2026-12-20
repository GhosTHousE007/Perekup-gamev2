// Подсказки для новичков: при первом заходе на экран подсвечиваем главное и объясняем, что делать.
// Запоминаем, что уже показали (localStorage). В настройках — «Показать подсказки заново».
window.Tips = (() => {
const KEY = "tips-seen", OFF = "tips-off";
const en = () => window.I18N && I18N.lang === "en";
// [селектор, текст по-русски, текст по-английски]; селектор null — подсказка по центру
const STEPS = {
    menu: [
        [".menu-phone", "📱 Телефон — главное в игре: авторынок, банк, магазин, аукцион и уведомления.", "📱 The phone is the heart of the game: car market, bank, shop, auction and notifications."],
        [".menu-tasks", "🎯 Задания дают опыт и деньги. Новичку проще всего расти через них.", "🎯 Tasks give XP and money. The easiest way for a newbie to level up."],
        ["#screen-menu [onclick*=\"'garage'\"]", "🚗 Гараж — твои машины. Отсюда их выставляют на продажу.", "🚗 Garage — your cars. List them for sale from here."],
        ["#screen-menu [onclick*=\"'workshop'\"]", "🔧 Мастерская: чинишь и красишь машины своими руками — так они дорожают.", "🔧 Workshop: repair and paint cars yourself — that's how they gain value."],
        ["#screen-menu [onclick*=\"'map'\"]", "🗺️ Карта: места в городе и поездки по России за выгодными машинами.", "🗺️ Map: places in your city and trips across Russia for good deals."],
        [null, "💡 Суть игры: купи дешевле → почини → продай дороже. Начни с телефона → Авторынок.", "💡 The idea: buy cheaper → fix → sell higher. Start with Phone → Car market."],
    ],
    home: [
        ["[data-app=\"market\"]", "🚘 Авторынок — здесь ищешь машины у продавцов-ИИ.", "🚘 Car market — find cars from AI sellers here."],
        ["[data-app=\"shop\"]", "🛒 Магазин: толщиномер и сканер помогают найти скрытые косяки на осмотре. Купи их первыми.", "🛒 Shop: the paint gauge and scanner reveal hidden flaws at inspections. Buy them first."],
        ["[data-app=\"bank\"]", "🏦 Банк — баланс и прибыль с каждой сделки.", "🏦 Bank — your balance and profit from every deal."],
        ["[data-app=\"auction\"]", "🔨 Аукцион — каждый день в 12:00 в Москве, Петербурге и Сочи. Записывайся заранее.", "🔨 Auction — daily at 12:00 in Moscow, Petersburg and Sochi. Register in advance."],
    ],
    market: [
        ["#mk-tiles", "💰 Ценовые сегменты. Начни с «Вёдер» и «Бюджета» — дешёвые машины проще перепродать.", "💰 Price segments. Start with «Buckets» and «Budget» — cheap cars are easier to flip."],
        [".mk-search", "🔍 Поиск по марке, модели и году.", "🔍 Search by make, model and year."],
        ["#mk-grid > *:first-child", "Открой объявление и напиши продавцу. Метка «ниже рынка» — повод присмотреться.", "Open a listing and message the seller. A «below market» tag is worth a look."],
        ["#market-tabbar", "Внизу — избранное, твои объявления и все переписки.", "Below — favorites, your listings and all chats."],
    ],
    chat: [
        ["#chat-messages", "💬 Торгуйся как с живым человеком: пробег, дефекты и цены на рынке — аргументы для скидки. Грубость — продавец уйдёт.", "💬 Haggle like with a real person: mileage, defects and market prices are arguments for a discount. Be rude — the seller leaves."],
        ["#chat-actions", "📅 Назначь осмотр. Купить машину можно только после него — там же найдёшь скрытые косяки.", "📅 Schedule an inspection. You can only buy after it — that's where hidden flaws show up."],
    ],
    garage: [
        ["#garage-list .car-card", "🚗 Это твоя машина. Перед продажей загляни в мастерскую — починенная стоит дороже.", "🚗 This is your car. Visit the workshop before selling — a fixed car is worth more."],
        ["#garage-list .car-card .primary-button", "Когда машина готова — выставляй на продажу.", "When the car is ready — put it up for sale."],
    ],
    createListing: [
        ["#listing-defects", "🔎 Отметь косяки честно: покупатель всё равно найдёт их на осмотре, а за скрытые — плохой отзыв.", "🔎 Mark defects honestly: the buyer will find them anyway, and hidden ones mean bad reviews."],
        ["#listing-price", "Цена чуть выше рынка — нормально, но чем дороже, тем реже пишут.", "A price slightly above market is fine, but the higher it is, the fewer buyers write."],
    ],
    myListings: [
        ["#my-listings .ad-edit-btn", "✏️ Цену и текст можно поменять в любой момент.", "✏️ You can change the price and text at any time."],
        ["#my-listings .car-card-actions .primary-button", "Покупатели пишут сюда. Договорись о цене и назначь им осмотр.", "Buyers write here. Agree on a price and schedule an inspection."],
    ],
    workshop: [
        [null, "🔧 Загони машину в мастерскую — 3D-модель покажет все её проблемы. Нужны инструменты и запчасти из магазина.", "🔧 Bring a car into the workshop — the 3D model shows all its problems. You need tools and parts from the shop."],
    ],
    ws: [
        ["#ws-stage", "Крути машину пальцем и нажимай на детали — увидишь их состояние и что с ними делать.", "Rotate the car with your finger and tap parts — you'll see their condition and what to do."],
        ["#ws-list", "📋 Список работ: диагностика, замена деталей, покраска. Сделал работу — машина дорожает.", "📋 Job list: diagnostics, part replacement, painting. Each finished job raises the car's value."],
    ],
    map: [
        [".wm-tabs", "«Мой город» — места в городе. «Россия» — другие города: где-то машины дешевле, где-то покупатели богаче.", "«My city» — places in town. «Russia» — other cities: cheaper cars in some, richer buyers in others."],
    ],
    tasks: [[null, "🎯 Выполняй задания — получишь опыт и деньги. Новые задания на день появляются каждую полночь.", "🎯 Complete tasks for XP and money. New daily tasks appear every midnight."]],
    shop: [[null, "🛒 Сначала купи толщиномер и сканер — они окупятся на первом же осмотре.", "🛒 Buy the paint gauge and scanner first — they pay off at the very first inspection."]],
    bank: [[null, "🏦 Здесь видно, сколько ты заработал на каждой сделке.", "🏦 See how much you earned on every deal here."]],
    calendar: [[null, "📅 Здесь все назначенные осмотры. Опоздаешь больше чем на час — осмотр отменят.", "📅 All scheduled inspections are here. More than an hour late — the inspection is cancelled."]],
    auction: [[null, "🔨 Запишись на торги заранее (до 11:00). Машины продаются как есть, без осмотра — риск и шанс купить дёшево.", "🔨 Register for the auction in advance (before 11:00). Cars are sold as is, without inspection — a risk and a chance to buy cheap."]],
};

let seen = new Set(), off = false, active = null;
try { seen = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); off = localStorage.getItem(OFF) === "1"; } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...seen])); localStorage.setItem(OFF, off ? "1" : "0"); } catch (e) {} };

function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < innerHeight;
}
function find(sel) {
    if (!sel) return null;
    for (const el of document.querySelectorAll(sel)) if (visible(el)) return el;
    return null;
}

function show(key) {
    const steps = STEPS[key];
    if (!steps || active) return;
    let i = 0;
    const ov = document.createElement("div");
    ov.className = "tip-ov";
    ov.innerHTML = `<div class="tip-hole"></div><div class="tip-bub"><div class="tip-txt"></div>
        <div class="tip-row"><button class="tip-skip"></button><span class="tip-n"></span><button class="tip-next"></button></div></div>`;
    document.body.appendChild(ov);
    active = ov;
    const hole = ov.querySelector(".tip-hole"), bub = ov.querySelector(".tip-bub");
    const close = () => { seen.add(key); save(); ov.classList.add("out"); setTimeout(() => ov.remove(), 250); active = null; };
    const draw = () => {
        // пропускаем шаги, чьих элементов сейчас нет на экране
        while (i < steps.length && steps[i][0] && !find(steps[i][0])) i++;
        if (i >= steps.length) return close();
        const [sel, ru, eng] = steps[i], el = find(sel);
        ov.querySelector(".tip-txt").textContent = en() ? eng : ru;
        const last = !steps.slice(i + 1).some(s => !s[0] || find(s[0]));
        ov.querySelector(".tip-next").textContent = last ? (en() ? "Got it" : "Понятно") : (en() ? "Next ›" : "Дальше ›");
        ov.querySelector(".tip-skip").textContent = en() ? "Skip all" : "Не показывать";
        const total = steps.length;
        ov.querySelector(".tip-n").textContent = total > 1 ? `${i + 1} / ${total}` : "";
        if (el) {
            el.scrollIntoView({block: "nearest", behavior: "instant"});
            const r = el.getBoundingClientRect(), pad = 6;
            Object.assign(hole.style, {display: "block", left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px"});
            bub.classList.remove("mid");
            const below = r.bottom + 14 + 150 < innerHeight;
            bub.style.top = below ? (r.bottom + 16) + "px" : "";
            bub.style.bottom = below ? "" : (innerHeight - r.top + 16) + "px";
            bub.dataset.arrow = below ? "up" : "down";
            bub.style.setProperty("--ax", Math.max(24, Math.min(innerWidth - 24, r.left + r.width / 2)) - 16 + "px");
        } else {
            hole.style.display = "none";
            bub.classList.add("mid"); bub.style.top = ""; bub.style.bottom = ""; bub.dataset.arrow = "";
        }
        bub.classList.remove("pop"); void bub.offsetWidth; bub.classList.add("pop");
    };
    ov.querySelector(".tip-next").onclick = e => { e.stopPropagation(); i++; draw(); };
    ov.querySelector(".tip-skip").onclick = e => { e.stopPropagation(); off = true; close(); };
    ov.onclick = e => { if (e.target === ov || e.target === hole) { i++; draw(); } };
    if (window.haptic) try { haptic("light"); } catch (e) {}
    draw();
}

// Следим, какой экран открыт (и оверлей мастерской), и показываем подсказки при первом заходе.
let lastKey = null, since = 0;
function current() {
    const ws = document.getElementById("ws");
    if (ws && !ws.classList.contains("hidden") && visible(ws)) return "ws";
    return typeof currentScreen !== "undefined" ? currentScreen : null;
}
setInterval(() => {
    if (off || active || document.body.classList.contains("locked")) return;
    const k = current();
    if (k !== lastKey) { lastKey = k; since = Date.now(); return; }
    // ждём, пока экран дорисуется
    if (k && STEPS[k] && !seen.has(k) && Date.now() - since > 900) show(k);
}, 400);

function reset() {
    seen = new Set(); off = false; save();
    if (window.toast) toast(en() ? "Tips will show again on every screen" : "Подсказки снова будут показываться на каждом экране", "success");
}
return { show, reset, STEPS };
})();
