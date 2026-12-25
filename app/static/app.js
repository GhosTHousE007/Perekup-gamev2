const tg = window.Telegram?.WebApp;

if (tg) {
    tg.ready();
    tg.expand();

    // Полный экран на телефоне (Telegram 8.0+): игра под кнопками Telegram,
    // отступы берём из safeAreaInset + contentSafeAreaInset.
    const applySafeArea = () => {
        const root = document.documentElement.style;
        const s = tg.safeAreaInset || {};
        const c = tg.contentSafeAreaInset || {};
        root.setProperty("--tg-safe-area-inset-top", `${Number(s.top || 0)}px`);
        root.setProperty("--tg-safe-area-inset-bottom", `${Number(s.bottom || 0)}px`);
        root.setProperty("--tg-content-safe-area-inset-top", `${Number(c.top || 0)}px`);
        document.body?.classList.toggle("tg-fullscreen", !!tg.isFullscreen);
    };

    try {
        tg.disableVerticalSwipes?.();
        if (["ios", "android"].includes(tg.platform) && tg.isVersionAtLeast?.("8.0") && !tg.isFullscreen) {
            tg.requestFullscreen?.();
        }
        ["safeAreaChanged", "contentSafeAreaChanged", "fullscreenChanged", "viewportChanged"].forEach(e => tg.onEvent?.(e, applySafeArea));
        applySafeArea();
        document.addEventListener("DOMContentLoaded", applySafeArea);
    } catch (e) {
        console.warn("Полный экран недоступен:", e);
    }
}

const API = "";
const CHANNEL_URL = "https://t.me/perekupappgame";

let gameState = null;
let currentMarketTab = "selling";
let currentScreen = "home";

let currentCarId = null;
let currentSellerName = "Продавец";

let currentListingId = null;
let currentBuyerChatId = null;
let currentBuyerName = "Покупатель";
let buyerChatReturnScreen = "messages";
let currentBuyerState = {
    inspected: false,
    accepted: false,
    status: "active"
};

let gameUnlocked = false;
let subscriptionChecking = false;
let listingCarId = null;

// Пока ИИ отвечает, новое сообщение отправить нельзя.
let sellerSending = false;
let buyerSending = false;

let unreadMessagesCount = 0;
let unreadNotificationsCount = 0;
let previousMessagesCount = null;
let previousNotificationsCount = null;

let heartbeatTimer = null;
let heartbeatRunning = false;

// --------------------------------------------------
// ФОТОГРАФИИ АВТОМОБИЛЕЙ
// --------------------------------------------------

// Своё фото модели можно положить в app/static/cars/<slug>.jpg —
// тогда игра покажет его. Пока фото нет, рисуется иллюстрация
// с правильным типом кузова (седан, хэтчбек, кроссовер).
const CAR_MODELS = [
    { match: "2114", slug: "vaz-2114", body: "hatch" },
    { match: "granta", slug: "lada-granta", body: "sedan" },
    { match: "vesta", slug: "lada-vesta", body: "sedan" },
    { match: "rio", slug: "kia-rio", body: "sedan" },
    { match: "solaris", slug: "hyundai-solaris", body: "sedan" },
    { match: "polo", slug: "vw-polo", body: "sedan" },
    { match: "octavia", slug: "skoda-octavia", body: "sedan" },
    { match: "camry", slug: "toyota-camry", body: "sedan" },
    { match: "passat", slug: "vw-passat", body: "sedan" },
    { match: "focus", slug: "ford-focus", body: "sedan" },
    { match: "logan", slug: "renault-logan", body: "sedan" },
    { match: "mazda", slug: "mazda-6", body: "sedan" },
    { match: "bmw", slug: "bmw-3", body: "sedan" },
    { match: "mercedes", slug: "mercedes-e-class", body: "sedan" },
    { match: "qashqai", slug: "nissan-qashqai", body: "suv" }
];

const CAR_COLORS = [
    "#c4c8ce", "#24272d", "#e9e9e6", "#a8232b",
    "#1f4f8f", "#5b616b", "#2f5b49", "#b39b76"
];

function carModel(car) {
    const name = String(car?.name || "").toLowerCase();
    return CAR_MODELS.find(item => name.includes(item.match)) || { slug: "", body: "sedan" };
}

function shade(hex, amount) {
    const value = parseInt(hex.slice(1), 16);
    const clamp = v => Math.max(0, Math.min(255, v));
    const r = clamp((value >> 16) + amount);
    const g = clamp(((value >> 8) & 255) + amount);
    const b = clamp((value & 255) + amount);
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

const BODY_SHAPES = {
    sedan: {
        body: "M38,150 L38,126 Q40,114 58,111 L112,104 L150,78 Q160,71 176,71 L254,71 Q270,71 283,81 L316,104 L352,109 Q368,112 370,128 L370,150 Z",
        glass: "M128,104 L158,82 Q165,77 177,77 L212,77 L212,104 Z M218,77 L251,77 Q263,77 273,85 L296,104 L218,104 Z",
        wheels: [105, 302], wheelY: 150, r: 26, door: 214, light: 354, tail: 40
    },
    hatch: {
        body: "M58,150 L58,114 Q60,100 72,95 L104,74 Q112,70 124,70 L222,70 Q242,70 256,82 L290,104 L336,110 Q352,113 354,128 L354,150 Z",
        glass: "M80,104 L106,81 Q112,77 122,77 L160,77 L160,104 Z M166,77 L220,77 Q232,77 242,85 L266,104 L166,104 Z",
        wheels: [112, 292], wheelY: 150, r: 26, door: 163, light: 338, tail: 60
    },
    suv: {
        body: "M46,146 L46,106 Q48,84 68,79 L120,77 L150,72 L232,72 Q250,72 262,84 L290,104 L342,111 Q362,114 364,130 L364,146 Z",
        glass: "M72,104 L78,86 Q82,81 92,81 L160,79 L160,104 Z M166,79 L230,79 Q242,79 251,88 L270,104 L166,104 Z",
        wheels: [110, 294], wheelY: 150, r: 31, door: 163, light: 348, tail: 48
    }
};

const carSvgCache = new Map();

function carIllustration(car) {
    const model = carModel(car);
    const color = CAR_COLORS[(Number(car?.id || 0) * 7) % CAR_COLORS.length];
    const key = `${model.body}:${color}`;

    if (carSvgCache.has(key)) return carSvgCache.get(key);

    const shape = BODY_SHAPES[model.body] || BODY_SHAPES.sedan;
    const light = shade(color, 45);
    const dark = shade(color, -45);
    const y = shape.wheelY;

    const wheel = x => `
        <circle cx="${x}" cy="${y}" r="${shape.r + 5}" fill="#15171c"/>
        <circle cx="${x}" cy="${y}" r="${shape.r}" fill="#0b0c0f"/>
        <circle cx="${x}" cy="${y}" r="${shape.r - 9}" fill="url(#rim)"/>
        <circle cx="${x}" cy="${y}" r="5" fill="#2b2e35"/>`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 408 220">
        <defs>
            <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="#262a33"/><stop offset="1" stop-color="#15171c"/>
            </linearGradient>
            <linearGradient id="paint" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="${light}"/><stop offset=".55" stop-color="${color}"/><stop offset="1" stop-color="${dark}"/>
            </linearGradient>
            <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="#9fb4c8"/><stop offset="1" stop-color="#2a3442"/>
            </linearGradient>
            <radialGradient id="rim"><stop offset="0" stop-color="#d9dce1"/><stop offset="1" stop-color="#6d727b"/></radialGradient>
        </defs>
        <rect width="408" height="220" fill="url(#bg)"/>
        <ellipse cx="204" cy="${y + 26}" rx="180" ry="12" fill="#000" opacity=".45"/>
        <path d="${shape.body}" fill="url(#paint)" stroke="${dark}" stroke-width="1.5"/>
        <path d="${shape.glass}" fill="url(#glass)" opacity=".9"/>
        <line x1="${shape.door}" y1="${y - 44}" x2="${shape.door}" y2="${y - 6}" stroke="${dark}" stroke-width="1.5"/>
        <path d="M60,${y - 36} L350,${y - 36}" stroke="#fff" stroke-opacity=".18" stroke-width="2"/>
        <rect x="${shape.light}" y="${y - 32}" width="14" height="7" rx="3" fill="#fff2c4"/>
        <rect x="${shape.tail}" y="${y - 32}" width="8" height="8" rx="2" fill="#d8403a"/>
        ${shape.wheels.map(wheel).join("")}
    </svg>`;

    const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/\s+/g, " "))}`;
    carSvgCache.set(key, uri);
    return uri;
}

function carImageHTML(car, size = "") {
    if (car && window.marketCarPhoto) {
        return `<div class="car-photo-wrap mk-wrap ${size}">${window.marketCarPhoto(car)}</div>`;
    }

    const model = carModel(car);
    const photo = model.slug
        ? `<img class="car-photo" src="${Assets.url(`cars/${model.slug}.jpg`)}" alt="${safe(car?.name || "")}" loading="lazy" onerror="this.remove()">`
        : "";

    return `
        <div class="car-photo-wrap ${size}" style="background-image:url('${carIllustration(car)}')">
            ${photo}
        </div>
    `;
}

// --------------------------------------------------
// API И ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// --------------------------------------------------

function headers() {
    const result = { "Content-Type": "application/json" };
    if (window.I18N && I18N.lang === "en") result["X-Lang"] = "en";

    if (tg?.initData) {
        result["X-Telegram-Init-Data"] = tg.initData;
    }

    return result;
}

async function api(path, options = {}) {
    if (options.method && options.method !== "GET" && path !== "/api/heartbeat") stateDirty = true;
    const response = await fetch(API + path, {
        ...options,
        headers: {
            ...headers(),
            ...(options.headers || {})
        }
    });

    let data;

    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (!response.ok) {
        // «Ты не в том городе / не в мастерской» — сервер присылает подсказку, куда ехать.
        if (data.detail && typeof data.detail === "object") {
            const info = data.detail;
            if (window.World) World.onError(info);
            const err = new Error(info.message || "Ошибка");
            err.info = info;
            throw err;
        }
        throw new Error(data.detail || data.message || "Ошибка сервера");
    }

    return data;
}

function money(value) {
    return `${Number(value || 0).toLocaleString("ru-RU")} ₽`;
}

function km(value) {
    return `${Number(value || 0).toLocaleString("ru-RU")} км`;
}

function safe(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function dateText(value, short = false) {
    if (!value) return short ? "" : "Неизвестно";

    const date = toGameDate(value);

    if (Number.isNaN(date.getTime())) {
        return short ? "" : "Неизвестно";
    }

    return fmtGame(date, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit"
    });
}

// --------------------------------------------------
// КОСЯКИ МАШИНЫ: честно отмечаем — покупатель знает, плохих отзывов нет
// --------------------------------------------------

const DEFECT_ICON = {
    "Скручен пробег": "🧭", "Крашеное крыло после ДТП": "🎨", "Подтекает масло из двигателя": "🛢️",
    "Изношены тормозные диски": "🛞", "Стучит передняя подвеска": "🔩", "Ржавчина на порогах": "🟤",
    "Не работает кондиционер": "❄️", "Трещина на лобовом стекле": "🪟", "Горит Check Engine": "⚠️",
    "Проблемы с коробкой передач": "⚙️", "Битая фара": "💡", "Изношена резина": "⭕"
};

function defectChipsHTML(defects, marked, onclick, locked = []) {
    return `<div class="dm-chips">${defects.map(d => {
        const lock = locked.includes(d);
        const on = lock || marked.has(d);
        return `<button class="dm-chip ${on ? "on" : ""} ${lock ? "lock" : ""}" ${lock ? "disabled" : `onclick="${onclick}('${safe(d)}')"`}>
            <i>${DEFECT_ICON[d] || "⚠️"}</i><span>${safe(d)}</span><b>${on ? "✓" : "+"}</b></button>`;
    }).join("")}</div>`;
}

// ---- объявление ----
let listingMarks = new Set();
let listingDefects = [];

function renderListingDefects() {
    const box = document.getElementById("listing-defects");
    if (!box) return;
    if (!listingDefects.length) { box.innerHTML = ""; return; }
    const n = listingMarks.size, all = listingDefects.length;
    box.innerHTML = `
        <div class="dm-card">
            <div class="dm-head"><b>🔎 Косяки в объявлении</b><em class="${n === all ? "ok" : n ? "mid" : "bad"}">${n} из ${all}</em></div>
            <p class="dm-note">Отмеченное покупатели увидят сразу. Цена может быть чуть ниже, зато после покупки не будет отзывов «скрыл дефекты».</p>
            ${defectChipsHTML(listingDefects, listingMarks, "toggleListingMark")}
            ${n < all ? `<div class="dm-warn">⚠️ Неотмеченное покупатель может найти сам — или узнает после покупки и напишет плохой отзыв</div>` : `<div class="dm-good">👍 Честное объявление — хорошие отзывы и меньше споров на осмотре</div>`}
        </div>`;
}

function toggleListingMark(d) {
    listingMarks.has(d) ? listingMarks.delete(d) : listingMarks.add(d);
    haptic("success");
    renderListingDefects();
}

// ---- уже опубликованное объявление ----
let editMarks = { carId: null, defects: [], marked: new Set() };

// Редактор своего объявления: цена и текст.
let adEdit = null;
function openListingEditor(carId, price, text, custom) {
    adEdit = { carId, price };
    document.getElementById("sheet-title").textContent = "Редактор объявления";
    document.getElementById("sheet-body").innerHTML = `
        <label for="ad-price">Цена, ₽</label>
        <input id="ad-price" type="number" inputmode="numeric" min="1" value="${Number(price)}">
        <label for="ad-text">Текст объявления</label>
        <textarea id="ad-text" class="ad-text" maxlength="600" rows="6">${safe(text)}</textarea>
        <p class="dm-note">${custom ? "Текст написан тобой." : "Текст составлен автоматически по состоянию машины."} Сменишь цену — покупатели в переписке увидят это.</p>
        <button class="primary-button full" onclick="saveListingEdit()">Сохранить</button>
        <button class="secondary-button full ad-auto" onclick="saveListingEdit(true)">↺ Вернуть автоматический текст</button>`;
    document.getElementById("sheet").classList.remove("hidden");
}

async function saveListingEdit(auto = false) {
    const price = Number(document.getElementById("ad-price")?.value);
    if (!Number.isFinite(price) || price <= 0) { toast("Укажи корректную цену", "error"); return; }
    const description = auto ? "" : (document.getElementById("ad-text")?.value || "");
    try {
        await api("/api/listings/edit", { method: "POST", body: JSON.stringify({ car_id: adEdit.carId, price, description }) });
        closeSheet();
        toast(auto ? "Вернули автоматический текст" : "Объявление обновлено", "success");
        haptic("success");
        loadMyListings(true);
    } catch (error) {
        toast(error.message, "error");
    }
}

function openListingDefects(carId, defects, marked) {
    editMarks = { carId, defects, marked: new Set(marked) };
    document.getElementById("sheet-title").textContent = "Косяки в объявлении";
    renderEditMarks();
    document.getElementById("sheet").classList.remove("hidden");
}

function renderEditMarks() {
    document.getElementById("sheet-body").innerHTML = `
        <p class="dm-note">Отметь всё, что знаешь о машине. Те, кто уже пишет тебе, тоже узнают.</p>
        ${defectChipsHTML(editMarks.defects, editMarks.marked, "toggleEditMark")}
        <button class="primary-button full" onclick="saveListingDefects()">Сохранить</button>`;
}

function toggleEditMark(d) {
    editMarks.marked.has(d) ? editMarks.marked.delete(d) : editMarks.marked.add(d);
    renderEditMarks();
}

async function saveListingDefects() {
    try {
        await api("/api/listings/defects", { method: "POST", body: JSON.stringify({ car_id: editMarks.carId, defects: [...editMarks.marked] }) });
        closeSheet();
        toast("Косяки отмечены в объявлении", "success");
        haptic("success");
        loadMyListings(true);
    } catch (error) {
        toast(error.message, "error");
    }
}

// ---- переписка с покупателем ----
let buyerMarks = { all: [], disclosed: [], pick: new Set() };

function renderBuyerMarks() {
    const box = document.getElementById("buyer-marks");
    if (!box) return;
    const { all, disclosed } = buyerMarks;
    if (!all.length) { box.innerHTML = ""; return; }
    const known = all.filter(d => disclosed.includes(d)).length;
    const ok = known === all.length;
    box.innerHTML = `
        <button class="dm-bar ${ok ? "ok" : ""}" onclick="openBuyerMarks()">
            <span>🔎 Косяки: покупатель знает <b>${known} из ${all.length}</b></span>
            <em>${ok ? "✓ всё честно" : "Рассказать ›"}</em>
        </button>`;
}

function openBuyerMarks() {
    buyerMarks.pick = new Set();
    document.getElementById("sheet-title").textContent = "Что рассказать покупателю?";
    renderBuyerMarkSheet();
    document.getElementById("sheet").classList.remove("hidden");
}

function renderBuyerMarkSheet() {
    const left = buyerMarks.all.filter(d => !buyerMarks.disclosed.includes(d));
    document.getElementById("sheet-body").innerHTML = `
        <p class="dm-note">Зелёные покупатель уже знает. Отметь остальные — он запомнит, и после покупки не будет отзыва «скрыл дефекты».</p>
        ${defectChipsHTML(buyerMarks.all, buyerMarks.pick, "toggleBuyerMark", buyerMarks.disclosed)}
        ${left.length ? `<button class="primary-button full" ${buyerMarks.pick.size ? "" : "disabled"} onclick="sendBuyerMarks()">Сказать покупателю${buyerMarks.pick.size ? ` (${buyerMarks.pick.size})` : ""}</button>`
                     : `<div class="dm-good">👍 Покупатель знает обо всех косяках</div>`}`;
}

function toggleBuyerMark(d) {
    buyerMarks.pick.has(d) ? buyerMarks.pick.delete(d) : buyerMarks.pick.add(d);
    renderBuyerMarkSheet();
}

async function sendBuyerMarks() {
    if (!buyerMarks.pick.size || !currentBuyerChatId) return;
    try {
        const result = await api(`/api/buyer-chat/${currentBuyerChatId}/disclose`, {
            method: "POST", body: JSON.stringify({ defects: [...buyerMarks.pick] })
        });
        closeSheet();
        haptic("success");
        buyerMarks.disclosed = result.disclosed || buyerMarks.disclosed;
        openBuyerChat(currentBuyerChatId);
    } catch (error) {
        toast(error.message, "error");
    }
}

function defectsHTML(defects) {
    if (!defects || !defects.length) {
        return `<div class="defects defects-ok">✅ Серьёзных проблем не найдено</div>`;
    }

    return `
        <div class="defects">
            <div class="defects-title">⚠️ Найдено на осмотре:</div>
            <ul>${defects.map(item => `<li>${safe(item)}</li>`).join("")}</ul>
        </div>
    `;
}

// Подтверждение в стиле Telegram. В браузере — обычный confirm.
function askConfirm(text) {
    return new Promise(resolve => {
        if (tg?.showConfirm && tg.isVersionAtLeast?.("6.2")) {
            tg.showConfirm(text, ok => resolve(Boolean(ok)));
        } else {
            resolve(window.confirm(text));
        }
    });
}

function haptic(type = "success") {
    try {
        tg?.HapticFeedback?.notificationOccurred(type);
    } catch {
        // Старые версии Telegram без вибрации.
    }
}

// --------------------------------------------------
// ВСПЛЫВАЮЩИЕ УВЕДОМЛЕНИЯ
// --------------------------------------------------

function toast(message, type = "info", duration = 3500) {
    if (window.World && World.silenced(message)) return;
    const container = document.getElementById("toast-container");

    if (!container) return;

    const icons = { info: "🔔", success: "✅", error: "⚠️" };
    const element = document.createElement("div");

    element.className = `toast toast-${type}`;
    element.innerHTML = `
        <div class="toast-icon">${icons[type] || icons.info}</div>
        <div class="toast-message">${safe(message)}</div>
        <button class="toast-close" type="button" aria-label="Закрыть">×</button>
    `;

    element.querySelector(".toast-close").addEventListener("click", () => {
        element.remove();
    });

    container.appendChild(element);

    while (container.children.length > 4) {
        container.firstElementChild.remove();
    }

    setTimeout(() => {
        if (!element.isConnected) return;

        element.classList.add("removing");
        setTimeout(() => element.remove(), 220);
    }, duration);
}

// --------------------------------------------------
// СЧЁТЧИКИ НЕПРОЧИТАННОГО
// --------------------------------------------------

function updateBadge(elementId, count) {
    const element = document.getElementById(elementId);

    if (!element) return;

    const value = Number(count || 0);

    element.textContent = value > 99 ? "99+" : String(value);
    element.classList.toggle("hidden", value <= 0);
}

function updateUnreadBadges() {
    updateBadge("badge-phone", unreadNotificationsCount + unreadMessagesCount);
    updateBadge("notification-badge", unreadNotificationsCount);
    updateBadge("messages-badge", unreadMessagesCount);
    updateBadge("badge-market", unreadMessagesCount);
}

function countUnread(chats) {
    return chats.reduce((total, chat) => total + Number(chat.unread_count || 0), 0);
}

// Счётчики приходят вместе с отметкой «я в игре». Стало больше — всплывашка.
function showUnread(messages, notifications) {
    const newMessagesCount = Number(messages || 0);
    const newNotificationsCount = Number(notifications || 0);

    if (previousMessagesCount !== null && newMessagesCount > previousMessagesCount) {
        toast("Новое сообщение от покупателя!", "info");
        haptic("success");
    } else if (previousNotificationsCount !== null && newNotificationsCount > previousNotificationsCount) {
        toast("Новое игровое уведомление!", "info");
    }

    previousMessagesCount = newMessagesCount;
    previousNotificationsCount = newNotificationsCount;
    unreadMessagesCount = newMessagesCount;
    unreadNotificationsCount = newNotificationsCount;

    updateUnreadBadges();
}

// Игрок что-то прочитал — сразу обновить счётчики.
function refreshUnreadCounts() {
    return sendHeartbeat();
}

// --------------------------------------------------
// ОТМЕТКА «Я В ИГРЕ» И АВТООБНОВЛЕНИЕ
// --------------------------------------------------
// Раз в 12 секунд телефон отмечается и в ответ узнаёт, сколько непрочитанного, что с осмотрами и менялось ли
// у игрока хоть что-нибудь (rev). Игру перечитываем, только если менялось, — раньше это делалось вслепую
// каждые 15 секунд, и сервер без конца спрашивал базу об одном и том же.

const BEAT_MS = 12000;
const STATE_GAP = 20000;            // состояние игры — не чаще раза в 20 секунд
const STATE_OLD = 180000;           // …и не реже раза в 3 минуты: часть его меняется просто со временем
const AWAY_MS = 30 * 60000;         // игру полчаса не трогали — она засыпает до первого касания

let beat = {};                      // последний ответ на отметку
let beatSoon = null, beatAgain = false;
let stateRev = null, stateAt = 0, stateDirty = true;
const shownMark = {};               // экран → что на нём сейчас показано
let lastTouch = Date.now(), asleep = false;

// Игра спит: свёрнута или её давно не трогали. Экраны, которые обновляются сами, в это время молчат.
window.gameAsleep = () => asleep || document.visibilityState === "hidden";

["pointerdown", "touchstart", "keydown", "wheel"].forEach(type => document.addEventListener(type, () => {
    lastTouch = Date.now();
    if (asleep) { asleep = false; sendHeartbeat(); }
}, { passive: true, capture: true }));

async function sendHeartbeat() {
    if (!gameUnlocked) return;
    if (document.visibilityState === "hidden") return;
    if (Date.now() - lastTouch > AWAY_MS) { asleep = true; return; }
    if (heartbeatRunning) { beatAgain = true; return; }

    heartbeatRunning = true;
    clearTimeout(beatSoon);

    try {
        beat = await api("/api/heartbeat", { method: "POST" });
        if (window.Maint) Maint.beat(beat.maint);
        syncClock(beat);
        handleAppointments(beat.appointments, beat.arrived);
        showUnread(beat.unread_messages, beat.unread_notifications);
        if (window.Empire && Empire.online) Empire.online(beat.players);
        refreshChanged();
        // подходит время осмотра — отметиться ровно к нему, не дожидаясь своей очереди
        if (beat.next_in != null && beat.next_in * 1000 < BEAT_MS) beatSoon = setTimeout(sendHeartbeat, beat.next_in * 1000 + 400);
    } catch (error) {
        console.warn("Не удалось отправить heartbeat:", error);
    } finally {
        heartbeatRunning = false;
        if (beatAgain) { beatAgain = false; sendHeartbeat(); }
    }
}

function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);

    sendHeartbeat();
    heartbeatTimer = setInterval(sendHeartbeat, BEAT_MS);
}

// Что должно поменяться, чтобы экран стоило перечитать
function screenMark(name) {
    if (name === "myListings") return `${beat.rev}|${beat.sales}|${beat.unread_messages}`;
    if (name === "messages") return `${beat.rev}|${beat.unread_messages}`;
    if (name === "notifications") return beat.unread_notifications ? `${beat.rev}|${beat.unread_notifications}` : shownMark.notifications;
    return undefined;
}

function refreshChanged() {
    const age = Date.now() - stateAt;
    if (beat.rev !== stateRev ? age > STATE_GAP : age > STATE_OLD) loadState().catch(() => {});

    const load = { myListings: loadMyListings, messages: loadMessages, notifications: loadNotifications }[currentScreen];
    if (load && screenMark(currentScreen) !== shownMark[currentScreen]) load(true);
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && gameUnlocked) {
        lastTouch = Date.now();
        asleep = false;
        sendHeartbeat();
    }
});

// --------------------------------------------------
// ОБЯЗАТЕЛЬНАЯ ПОДПИСКА И ЗАГРУЗКА
// --------------------------------------------------

function setSubscriptionStatus(message) {
    const element = document.getElementById("subscription-status");

    if (element) element.textContent = message;
}

function resetCheckButton() {
    const button = document.getElementById("subscription-check-button");

    if (button) {
        button.disabled = false;
        button.textContent = "Проверить подписку";
    }
}

function openChannel(event) {
    event?.preventDefault();

    if (tg?.openTelegramLink) {
        tg.openTelegramLink(CHANNEL_URL);
    } else {
        window.open(CHANNEL_URL, "_blank");
    }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const LOADING_TIPS = [
    "Подготавливаем игру...",
    "Заводим двигатель...",
    "Протираем фары...",
    "Проверяем пробег...",
    "Обзваниваем продавцов...",
    "Выходим на авторынок..."
];

// Название появляется по буквам.
function prepareSplashTitle() {
    const title = document.getElementById("splash-title");

    if (!title || title.dataset.ready) return;

    title.innerHTML = [...title.textContent].map((letter, index) =>
        `<span style="animation-delay:${0.35 + index * 0.11}s">${letter}</span>`
    ).join("");
    title.dataset.ready = "1";
}

function showPanel(id) {
    ["splash-subscribe", "subscription-progress-wrap"].forEach(panelId => {
        document.getElementById(panelId)?.classList.toggle("visible", panelId === id);
    });

    document.getElementById("subscription-gate")?.classList.toggle("subscribe", id === "splash-subscribe");
}

async function checkSubscription(silent = false) {
    if (subscriptionChecking || gameUnlocked) return;

    subscriptionChecking = true;

    const button = document.getElementById("subscription-check-button");

    if (!silent && button) {
        button.disabled = true;
        button.innerHTML = `<span class="spinner"></span> Проверяем...`;
        setSubscriptionStatus("Проверяем подписку через Telegram...");
    }

    try {
        if (!tg?.initData) {
            throw new Error("Открой игру через Telegram, чтобы проверить подписку.");
        }

        const result = await api("/api/subscription");

        if (!result.subscribed) {
            if (!silent) setSubscriptionStatus("Подписка не найдена. Подпишись на канал и попробуй ещё раз.");
            showPanel("splash-subscribe");
            resetCheckButton();
            return;
        }

        await startGameLoading();
    } catch (error) {
        console.error("Ошибка проверки подписки:", error);
        setSubscriptionStatus(error.message || "Не удалось проверить подписку.");
        showPanel("splash-subscribe");
        resetCheckButton();
    } finally {
        subscriptionChecking = false;
    }
}

async function startGameLoading() {
    const progressFill = document.getElementById("subscription-progress-fill");
    const progressPercent = document.getElementById("subscription-progress-percent");
    const tip = document.getElementById("splash-tip");

    showPanel("subscription-progress-wrap");

    let progress = 0;
    let tipIndex = 0;

    const setProgress = value => {
        if (progressFill) progressFill.style.width = `${value}%`;
        if (progressPercent) progressPercent.textContent = `${Math.floor(value)}%`;
    };

    const progressTimer = setInterval(() => {
        if (progress < 90) {
            progress = Math.min(90, progress + Math.random() * 3 + 0.8);
            setProgress(progress);
        }
    }, 90);

    const tipTimer = setInterval(() => {
        tipIndex = (tipIndex + 1) % LOADING_TIPS.length;
        tip.classList.add("swap");
        setTimeout(() => {
            tip.textContent = LOADING_TIPS[tipIndex];
            tip.classList.remove("swap");
        }, 180);
    }, 900);

    try {
        // Открываем игру до первой загрузки, иначе loadState не покажет ошибки.
        gameUnlocked = true;

        // Загрузка идёт не меньше 1,6 секунды, чтобы анимация успела отыграть.
        await Promise.all([loadState(), wait(1600)]);

        clearInterval(progressTimer);
        setProgress(100);
        tip.textContent = "Поехали! 🏁";
        await wait(450);

        await enterGame();
    } catch (error) {
        gameUnlocked = false;
        console.error("Ошибка загрузки игры:", error);

        setSubscriptionStatus("Не удалось загрузить игру. Попробуй ещё раз.");
        showPanel("splash-subscribe");
        resetCheckButton();
    } finally {
        clearInterval(progressTimer);
        clearInterval(tipTimer);
    }
}

// Заставка улетает, рабочий стол плавно проявляется.
async function enterGame() {
    const gate = document.getElementById("subscription-gate");

    showScreen("menu");
    document.body.classList.remove("locked");
    document.body.classList.add("entering");

    gate?.classList.add("leaving");
    await wait(750);
    gate?.remove();

    // Даём анимации входа доиграть, потом проверяем осмотры и сообщения.
    await wait(700);

    // Новичок сначала смотрит пролог, потом выбирает ник (а потом — город).
    const state = await loadStateIfOld().catch(() => null);
    if (state && !state.nickname) {
        // пролог не держит игру: пульс и обновления идут, пока он показывается
        const pro = window.Prologue && !Prologue.seen() ? Prologue.play().catch(e => console.warn(e)) : null;
        Promise.resolve(pro).then(() => openNickname(true));
    }

    startHeartbeat();

    setTimeout(() => document.body.classList.remove("entering"), 1400);
}

// --------------------------------------------------
// ПЕРЕКЛЮЧЕНИЕ ЭКРАНОВ
// --------------------------------------------------

// Экраны приложения «Авторынок» с нижними вкладками.
const MARKET_TABS = ["market", "favorites", "myListings", "messages", "mkProfile"];
const MARKET_SCREENS = [...MARKET_TABS, "chat", "buyerChats", "buyerChat", "createListing"];

// --------------------------------------------------
// АНИМАЦИИ ПЕРЕХОДОВ КАК НА IPHONE
// --------------------------------------------------

// Какому приложению на рабочем столе принадлежит экран.
const SCREEN_APP = {
    market: "market", favorites: "market", myListings: "market", messages: "market",
    chat: "market", buyerChats: "market", buyerChat: "market",
    garage: "garage", createListing: "garage",
    calendar: "calendar", notifications: "notifications",
    shop: "shop", workshop: "workshop", storage: "workshop", settings: "settings",
    bank: "bank", map: "map", tasks: "tasks", profile: "profile", achievements: "achievements"
};

// Разделы, которые открываются из главного меню, а не из телефона.
const MENU_SCREENS = ["calendar", "garage", "createListing", "workshop", "storage", "settings", "map", "tasks", "profile", "achievements",
                      "story", "life", "museum", "leaders", "season"];

// Глубина экрана: глубже — въезжает справа, мельче — уезжает вправо.
const SCREEN_DEPTH = {
    menu: -1, home: 0, bank: 1, map: 1,
    market: 1, favorites: 1, myListings: 1, messages: 1, garage: 1, calendar: 1,
    notifications: 1, shop: 1, workshop: 1, settings: 1, tasks: 1, profile: 1, achievements: 1,
    chat: 2, buyerChats: 2, createListing: 2, storage: 2,
    buyerChat: 3
};

const IOS_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

let runningTransition = null;
let lastIconRect = null;

document.addEventListener("click", event => {
    const icon = event.target.closest?.(".app-icon");
    if (icon) lastIconRect = icon.querySelector(".app-icon-tile").getBoundingClientRect();
}, true);

function iconRectFor(screen) {
    const app = SCREEN_APP[screen];
    const tile = document.querySelector(`.app-icon[data-app="${app}"] .app-icon-tile`);
    return tile ? tile.getBoundingClientRect() : null;
}

function finishTransition() {
    if (!runningTransition) return;
    runningTransition.animations.forEach(animation => animation.cancel());
    runningTransition.cleanup();
    runningTransition = null;
}

function transitionType(from, to) {
    if (!from || from === to) return null;
    // Вкладки «Машины / Склад» в мастерской переключаются без анимации.
    if (["workshop", "storage"].includes(from) && ["workshop", "storage"].includes(to)) return null;
    if (from === "menu") return to === "home" ? "phone-up" : "push";
    if (to === "menu") return from === "home" ? "phone-down" : "pop";
    if (from === "home") return "open";
    if (to === "home") return "close";

    const a = SCREEN_DEPTH[from] ?? 1;
    const b = SCREEN_DEPTH[to] ?? 1;

    if (SCREEN_APP[from] !== SCREEN_APP[to] && a === 1 && b === 1) return "fade";
    if (b > a) return "push";
    if (b < a) return "pop";
    return "fade";
}

function setChrome(name) {
    const inMarket = MARKET_TABS.includes(name);

    document.getElementById("market-tabbar")?.classList.toggle("hidden", !inMarket);
    document.getElementById("home-bar")?.classList.toggle("hidden", name === "home" || name === "menu");
    document.body.classList.toggle("on-home", name === "home");
    document.body.classList.toggle("on-menu", name === "menu");

    if (name === "menu") window.MenuCar?.start();
    else window.MenuCar?.stop();
    document.body.classList.toggle("with-tabbar", inMarket);

    document.querySelectorAll(".tab-item").forEach(item => {
        item.classList.toggle("active", item.dataset.tab === name);
    });
}

function activateScreen(name) {
    finishTransition();

    const from = currentScreen;
    const oldEl = document.getElementById(`screen-${from}`);
    const newEl = document.getElementById(`screen-${name}`);
    const type = gameUnlocked && !reduceMotion && oldEl && newEl ? transitionType(from, name) : null;
    const scrollY = window.scrollY;

    document.querySelectorAll(".screen").forEach(screen => {
        screen.classList.toggle("active", screen === newEl);
    });

    currentScreen = name;
    setChrome(name);

    if (!type) {
        window.scrollTo(0, 0);
        return;
    }

    // Старый экран остаётся на месте поверх, пока идёт анимация.
    const main = document.querySelector("main");
    const pad = parseFloat(getComputedStyle(main).paddingTop) || 0;

    oldEl.classList.add("screen-ghost");
    oldEl.style.top = `${pad - scrollY}px`;
    window.scrollTo(0, 0);

    const animations = [];
    const run = (element, frames, options) => {
        const animation = element.animate(frames, { fill: "both", ...options });
        animations.push(animation);
        return animation;
    };

    if (type === "phone-up" || type === "phone-down") {
        // Телефон выезжает снизу на весь экран и уезжает обратно.
        const up = type === "phone-up";
        const phone = up ? newEl : oldEl;
        const menu = up ? oldEl : newEl;

        phone.classList.add("app-card");
        phone.style.zIndex = "3";

        const phoneFrames = [
            { transform: "translateY(100%) scale(0.96)", borderRadius: "40px" },
            { transform: "translateY(0) scale(1)", borderRadius: "0px" }
        ];
        const menuFrames = [
            { transform: "scale(1)", filter: "brightness(1)" },
            { transform: "scale(0.94)", filter: "brightness(0.45)" }
        ];

        run(phone, up ? phoneFrames : [...phoneFrames].reverse(), { duration: up ? 520 : 420, easing: IOS_EASE });
        run(menu, up ? menuFrames : [...menuFrames].reverse(), { duration: up ? 520 : 420, easing: IOS_EASE });
    } else if (type === "open" || type === "close") {
        const opening = type === "open";
        const appEl = opening ? newEl : oldEl;
        const homeEl = opening ? oldEl : newEl;
        const icon = (opening && lastIconRect) || iconRectFor(opening ? name : from);
        const rect = appEl.getBoundingClientRect();

        appEl.classList.add("app-card");
        appEl.style.zIndex = "3";

        if (icon) {
            const ox = icon.left + icon.width / 2 - rect.left;
            const oy = icon.top + icon.height / 2 - rect.top;
            appEl.style.transformOrigin = `${ox}px ${oy}px`;
        }

        const small = icon ? Math.max(0.12, icon.width / rect.width) : 0.4;
        const appFrames = [
            { transform: `scale(${small})`, opacity: 0, borderRadius: "48px" },
            { opacity: 1, offset: 0.35 },
            { transform: "scale(1)", opacity: 1, borderRadius: "0px" }
        ];
        const homeFrames = [
            { transform: "scale(1)", opacity: 1, filter: "blur(0px)" },
            { transform: "scale(0.9)", opacity: 0, filter: "blur(6px)" }
        ];

        run(appEl, opening ? appFrames : [...appFrames].reverse(), {
            duration: opening ? 480 : 400, easing: IOS_EASE
        });
        run(homeEl, opening ? homeFrames : [...homeFrames].reverse(), {
            duration: opening ? 420 : 460, easing: IOS_EASE
        });
    } else if (type === "push" || type === "pop") {
        const pushing = type === "push";
        const top = pushing ? newEl : oldEl;
        const under = pushing ? oldEl : newEl;

        top.classList.add("app-card");
        top.style.zIndex = "3";
        under.style.zIndex = "1";

        const topFrames = [
            { transform: "translateX(100%)", boxShadow: "0 0 0 rgba(0,0,0,0)" },
            { transform: "translateX(0)", boxShadow: "-12px 0 30px rgba(0,0,0,0.45)" }
        ];
        const underFrames = [
            { transform: "translateX(0)", filter: "brightness(1)" },
            { transform: "translateX(-28%)", filter: "brightness(0.6)" }
        ];

        run(top, pushing ? topFrames : [...topFrames].reverse(), { duration: 420, easing: IOS_EASE });
        run(under, pushing ? underFrames : [...underFrames].reverse(), { duration: 420, easing: IOS_EASE });
    } else {
        newEl.style.zIndex = "2";
        run(newEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
        run(oldEl, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: "ease-out" });
    }

    const cleanup = () => {
        oldEl.classList.remove("screen-ghost", "app-card");
        newEl.classList.remove("app-card");
        [oldEl, newEl].forEach(element => {
            element.style.top = "";
            element.style.zIndex = "";
            element.style.transformOrigin = "";
        });
    };

    const transition = { animations, cleanup };
    runningTransition = transition;

    Promise.all(animations.map(animation => animation.finished)).then(() => {
        if (runningTransition !== transition) return;
        animations.forEach(animation => animation.cancel());
        cleanup();
        runningTransition = null;
    }).catch(() => {});
}

function showScreen(name) {
    if (!gameUnlocked) return;

    activateScreen(name);

    if (name === "home") {
        loadStateIfOld().catch(() => {});
        loadAppointments();
    }

    if (name === "market") loadMarketCars();
    if (name === "myListings") loadMyListings();
    if (name === "garage") loadGarage();
    if (name === "workshop") loadWorkshop();
    if (name === "storage") loadStorage();
    if (name === "tasks") loadTasks();
    if (name === "achievements") loadAchievements();
    if (name === "profile") loadProfile();
    if (name !== "shop") { shopNeed = null; toolNeed = null; shopCls = null; }
    if (name === "favorites") loadFavorites();
    if (name === "notifications") loadNotifications();
    if (name === "messages") { if (msgEdit) toggleMsgEdit(false); loadMessages(); }
    if (name === "mkProfile" && window.Rating) Rating.loadMarketProfile();
    if (name === "chat" || name === "buyerChat") { fitChat(); requestAnimationFrame(fitChat); }
    if (name === "settings") loadPhotoCredits();
    if (name === "shop") loadShop();
    if (name === "bank") loadBank();
    if (name === "invite") { loadInvite(); loadSocial(); }
    if (name === "promo") loadPromo();
    if (name === "map" && window.World) World.open();
    if (name === "tickets" && window.World) World.tickets();
    if (name === "auction" && window.Auction) Auction.open();
    if (window.Empire) Empire.onScreen(name);
    if (name === "menu") {
        loadAppointments();
        loadStateIfOld().catch(() => {});
    }
    if (name === "calendar") {
        renderCalendar();
        loadAppointments();
    }
}

// Полоска внизу: из приложения телефона — на рабочий стол, из разделов меню и с рабочего стола — в меню.
function goHome() {
    // онлайн-торги, открытые из блока «Онлайн» в меню, возвращают в меню
    if (currentScreen === "auction" && window.Empire && Empire.backToMenu()) {
        showScreen("menu");
        return;
    }
    if (currentScreen === "home" || MENU_SCREENS.includes(currentScreen)) {
        showScreen(currentScreen === "createListing" ? "garage" : "menu");
        return;
    }

    showScreen("home");
}

function goMenu() {
    showScreen("menu");
}

// --------------------------------------------------
// ПРОФИЛЬ И НИК
// --------------------------------------------------

function telegramNick() {
    const user = window.Telegram?.WebApp?.initDataUnsafe?.user;
    if (!user) return "";
    const name = (user.username || [user.first_name, user.last_name].filter(Boolean).join(" ") || "").trim();
    return name.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 20).trim();
}

function openNickname(first) {
    const modal = document.getElementById("nick-modal");
    const tg = telegramNick();

    document.getElementById("nick-title").textContent = first ? "Как тебя зовут?" : "Профиль";
    document.getElementById("nick-sub").textContent = first
        ? "Под этим ником тебя будут знать продавцы и покупатели."
        : "Ник можно поменять в любой момент.";
    document.getElementById("nick-input").value = gameState?.nickname || "";
    document.getElementById("nick-tg").classList.toggle("hidden", !tg);
    document.getElementById("nick-tg").textContent = `Использовать ник из Telegram: ${tg}`;
    document.getElementById("nick-close").classList.toggle("hidden", !!first);

    const stats = document.getElementById("nick-stats");
    stats.classList.toggle("hidden", !!first);
    if (!first && gameState) {
        const profit = Number(gameState.total_profit || 0);
        stats.innerHTML = `
            <div><span>Уровень</span><b>${gameState.level}</b></div>
            <div><span>Сделок</span><b>${gameState.deals || 0}</b></div>
            <div><span>Прибыль</span><b class="${profit > 0 ? "plus" : profit < 0 ? "minus" : ""}">${profit ? (profit > 0 ? "+" : "−") + money(Math.abs(profit)) : money(0)}</b></div>`;
    }

    modal.classList.remove("hidden");
}

function openProfile() {
    showScreen("profile");
}

function closeProfile() {
    document.getElementById("nick-modal").classList.add("hidden");
}

function useTelegramNick() {
    document.getElementById("nick-input").value = telegramNick();
    saveNickname();
}

async function saveNickname() {
    const nickname = document.getElementById("nick-input").value.trim();

    if (nickname.length < 2) {
        toast("Ник должен быть хотя бы из 2 символов", "error");
        return;
    }

    try {
        await api("/api/profile", { method: "POST", body: JSON.stringify({ nickname }) });
        closeProfile();
        await loadState();
        toast(`Приятно познакомиться, ${nickname}! 🤝`, "success");
    } catch (error) {
        toast(error.message || "Не удалось сохранить ник", "error");
    }
}

// --------------------------------------------------
// БАНК
// --------------------------------------------------

const BANK_ICON = { buy: "🚗", sell: "💰", shop: "🛒" };

async function loadBank() {
    const list = document.getElementById("bank-list");

    try {
        const data = await api("/api/bank");

        document.getElementById("balance").textContent = money(data.balance);
        document.getElementById("bank-income").textContent = data.income ? `+${money(data.income)}` : money(0);
        document.getElementById("bank-expenses").textContent = data.expenses ? `−${money(data.expenses)}` : money(0);

        const profit = document.getElementById("bank-profit");
        profit.textContent = data.profit ? `${data.profit > 0 ? "+" : "−"}${money(Math.abs(data.profit))}` : money(0);
        profit.className = data.profit >= 0 ? "plus" : "minus";

        document.getElementById("bank-deals").textContent = `Сделок: ${data.deals}`;

        if (!data.transactions.length) {
            list.innerHTML = `<div class="empty-state">Пока нет операций. Купи первую машину на авторынке!</div>`;
            return;
        }

        list.innerHTML = data.transactions.map(item => {
            const amount = Number(item.amount);
            const profitLine = item.profit === null || item.profit === undefined ? "" : `
                <span class="bank-profit ${item.profit >= 0 ? "plus" : "minus"}">
                    ${item.profit >= 0 ? "Прибыль" : "Убыток"} ${item.profit >= 0 ? "+" : "−"}${money(Math.abs(item.profit))}
                </span>`;

            return `
                <div class="bank-item">
                    <span class="bank-icon">${BANK_ICON[item.kind] || "💳"}</span>
                    <div class="bank-info">
                        <b>${safe(item.title)}</b>
                        <small>${item.created_at ? fmtGame(toGameDate(item.created_at), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</small>
                        ${profitLine}
                    </div>
                    <b class="bank-amount ${amount >= 0 ? "plus" : "minus"}">${amount >= 0 ? "+" : "−"}${money(Math.abs(amount))}</b>
                </div>
            `;
        }).join("");
    } catch (error) {
        console.error(error);
        list.innerHTML = `<div class="empty-state">Не удалось загрузить операции</div>`;
    }
}

async function loadPhotoCredits() {
    const container = document.getElementById("photo-credits");

    if (!container || container.dataset.loaded) return;

    try {
        const response = await fetch(Assets.url("cars/credits.json"));
        const items = await response.json();

        container.innerHTML = items.map(item => `
            <li>
                <strong>${safe(item.model)}</strong> — ${safe(item.author)},
                <a href="${safe(item.source)}" target="_blank" rel="noopener">${safe(item.license)}</a>
            </li>
        `).join("");

        container.dataset.loaded = "1";
    } catch {
        container.innerHTML = "<li>Не удалось загрузить список авторов.</li>";
    }
}

function openMarket() {
    showScreen("market");
}

function openMyOffers() {
    showScreen("myListings");
}

function goBackFromBuyerChat() {
    if (buyerChatReturnScreen === "buyerChats" && currentListingId) {
        openBuyerChats(currentListingId);
    } else {
        showScreen(buyerChatReturnScreen || "messages");
    }
}

// --------------------------------------------------
// ГЛАВНЫЙ ЭКРАН
// --------------------------------------------------

// Перешёл с экрана на экран, ничего не сделав, — то, что загружено только что, ещё годится.
function loadStateIfOld() {
    // отметки ещё не было (только вошёл) — менять нечему
    const fresh = gameState && !stateDirty && (beat.rev == null || beat.rev === stateRev) && Date.now() - stateAt < 30000;
    return fresh ? Promise.resolve(gameState) : loadState();
}

async function loadState() {
    try {
        stateAt = Date.now();
        stateDirty = false;
        gameState = await api("/api/state");
        stateRev = gameState.rev ?? null;
        syncClock(gameState);

        const xp = Number(gameState.xp || 0);
        const next = Number(gameState.next_level_xp || 500);
        const percent = Math.min(100, next ? xp / next * 100 : 0);

        document.getElementById("balance").textContent = money(gameState.balance);
        document.getElementById("level").textContent = gameState.level;
        document.getElementById("xp-text").textContent = `${xp} / ${next} XP`;
        document.getElementById("xp-bar").style.width = `${percent}%`;

        const profit = Number(gameState.total_profit || 0);
        const profitEl = document.getElementById("menu-profit");
        profitEl.textContent = profit ? `${profit > 0 ? "+" : "−"}${money(Math.abs(profit))}` : money(0);
        profitEl.className = profit > 0 ? "plus" : profit < 0 ? "minus" : "";

        const nick = gameState.nickname || telegramNick() || "Игрок";
        document.getElementById("menu-nick").textContent = nick;
        document.getElementById("menu-avatar").textContent = nick.trim().charAt(0).toUpperCase();

        applyProgressState(gameState);
        applyWorldState(gameState);
        if (window.Empire) Empire.applyState(gameState);
        if (window.War) War.applyState(gameState);
        if (window.LegendFX) LegendFX.offer(gameState.empire?.new_legends);   // выбил легенду — праздник
        renderHomeAppointments();
        const aucBadge = document.getElementById("badge-auction");
        const aucToday = (gameState.auction?.regs || []).filter(r => r.today && r.phase !== "early").length + (gameState.empire?.mp_ticket ? 1 : 0);
        if (aucBadge) { aucBadge.textContent = aucToday ? "!" : ""; aucBadge.classList.toggle("hidden", !aucToday); }

        return gameState;
    } catch (error) {
        stateDirty = true;
        console.error(error);

        if (gameUnlocked) toast(error.message, "error");

        throw error;
    }
}

// --------------------------------------------------
// АВТОРЫНОК
// --------------------------------------------------

async function loadMarketCars() {
    if (window.Market) Market.open();
}

// --------------------------------------------------
// МОИ ОБЪЯВЛЕНИЯ
// --------------------------------------------------

async function loadMyListings(silent = false) {
    const container = document.getElementById("my-listings");

    if (!container) return;

    if (!silent) {
        container.innerHTML = "<p class='muted'>Загружаем твои объявления...</p>";
    }
    shownMark.myListings = screenMark("myListings");

    try {
        const listings = await api("/api/my-listings");

        if (!listings.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">📢</div>
                    <h3>У тебя пока нет объявлений</h3>
                    <p>Выставь автомобиль из гаража. Его увидят ИИ-покупатели.</p>
                    <button class="primary-button" onclick="showScreen('garage')">Перейти в гараж</button>
                </div>
            `;
            return;
        }

        container.innerHTML = listings.map(item => `
            <article class="car-card">
                ${carImageHTML(item, "small")}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(item.name)}</h3>
                        <p>${safe(item.year)} год · ${km(item.mileage)}</p>
                    </div>
                    <span class="listing-status">Опубликовано</span>
                </div>

                <strong class="listing-price">${money(item.price)}</strong>
                ${ownAvgHTML(item, item.price)}
                ${item.purchase_price ? `<p class="muted small">Куплено за ${money(item.purchase_price)}</p>` : ""}

                <div class="listing-stat-grid">
                    <div class="listing-stat"><span>👁 Просмотры</span><strong>${Number(item.views || 0)}</strong></div>
                    <div class="listing-stat"><span>♥ Избранное</span><strong>${Number(item.favorites || 0)}</strong></div>
                    <div class="listing-stat"><span>💬 Обращения</span><strong>${Number(item.contacts || 0)}</strong></div>
                </div>

                ${(item.car_defects || []).length ? `
                <button class="dm-bar ${(item.disclosed || []).length >= item.car_defects.length ? "ok" : ""}" onclick='openListingDefects(${Number(item.car_id)}, ${safe(JSON.stringify(item.car_defects))}, ${safe(JSON.stringify(item.disclosed || []))})'>
                    <span>🔎 Косяки в объявлении: <b>${(item.disclosed || []).filter(d => item.car_defects.includes(d)).length} из ${item.car_defects.length}</b></span>
                    <em>Отметить ›</em>
                </button>` : ""}
                ${item.description ? `<div class="ad-preview">${safe(item.description)}</div>` : ""}
                <button class="ad-edit-btn" onclick='openListingEditor(${Number(item.car_id)}, ${Number(item.price)}, ${safe(JSON.stringify(item.description || ""))}, ${item.ad_custom ? 1 : 0})'>✏️ Редактировать объявление</button>
                <p class="muted small">Опубликовано: ${dateText(item.created_at)}</p>
                <p class="muted small">Чем сильнее цена выше рынка, тем реже пишут покупатели.</p>

                <div class="car-card-actions">
                    <button class="primary-button" onclick="openBuyerChats(${Number(item.listing_id || item.id)})">Покупатели</button>
                    <button class="secondary-button" onclick="removeListing(${Number(item.car_id)})">Снять объявление</button>
                </div>
            </article>
        `).join("");
    } catch (error) {
        if (!silent) {
            container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
        }
    }
}

// --------------------------------------------------
// ИЗБРАННОЕ
// --------------------------------------------------

async function toggleFavorite(carId, reloadFavorites = false) {
    try {
        const result = await api("/api/favorites/toggle", {
            method: "POST",
            body: JSON.stringify({ car_id: carId })
        });

        toast(result.added ? "Добавлено в избранное" : "Удалено из избранного", "success");

        if (reloadFavorites) {
            loadFavorites();
        } else if (currentScreen === "market") {
            loadMarketCars();
        }
    } catch (error) {
        toast(error.message, "error");
    }
}

async function loadFavorites() {
    const container = document.getElementById("favorites-list");

    if (!container) return;

    container.innerHTML = "<p class='muted'>Загружаем избранное...</p>";

    try {
        const cars = await api("/api/favorites");

        if (!cars.length) {
            container.innerHTML = "<p class='muted'>Ты пока ничего не добавил в избранное.</p>";
            return;
        }

        container.innerHTML = cars.map(car => `
            <article class="car-card ${car.available ? "" : "fav-off"}" onclick="if(!event.target.closest('button'))Market.openAd(${Number(car.id)})">
                ${carImageHTML(car, "small")}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(car.name)}</h3>
                        <p>${safe(car.year)} год · ${km(car.mileage)}</p>
                    </div>

                    <button class="favorite-toggle selected" onclick="toggleFavorite(${Number(car.id)}, true)">♥</button>
                </div>

                <strong class="listing-price">${money(car.price)}</strong>
                ${window.Market ? Market.avgLine(car) : ""}
                <p class="muted small">${safe(car.description || "")}</p>

                ${car.available
                    ? `<button class="primary-button" onclick="openSellerChat(${Number(car.id)})">Открыть продавца</button>`
                    : `<p class="fav-gone">${car.gone_reason === "removed" ? "Снято с публикации" : "Продано"}</p>`
                }
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<p class='muted'>${safe(error.message)}</p>`;
    }
}

// --------------------------------------------------
// ГАРАЖ
// --------------------------------------------------

async function loadGarage() {
    const container = document.getElementById("garage-list");

    if (!container) return;

    container.innerHTML = "<p class='muted'>Загружаем гараж...</p>";

    try {
        const state = await api("/api/state");
        const cars = state.garage || [];

        if (!cars.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">🚗</div>
                    <h3>Гараж пока пуст</h3>
                    <p>Купи автомобиль у ИИ-продавца, и он появится здесь.</p>
                    <button class="primary-button" onclick="openMarket()">На авторынок</button>
                </div>
            `;
            return;
        }

        const w = state.world || {};
        const slotsLine = w.home_city ? `<div class="garage-slots">🅿️ Мест в гаражах: <b>${cars.length} / ${state.limits?.garage_slots ?? "?"}</b>
            <button class="wm-link" onclick="showScreen('map')">Расширить на карте ›</button></div>` : "";
        if (window.World && !World.data()) World.load().catch(() => {});
        container.innerHTML = slotsLine + cars.map(car => `
            <article class="car-card">
                ${carImageHTML(car, "small")}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(car.name)}</h3>
                        <p>${safe(car.year)} год · ${km(car.mileage)}</p>
                        ${car.city && w.home_city ? `<p class="car-city">${car.on_tow ? `🚛 Едет в ${safe(car.city)} · прибудет ${safe(car.arrive_label)} <button class="tow-skip" onclick="event.stopPropagation(); World.towSkip(${Number(car.id)})">⏩ Пригнать сейчас</button>` : `📍 ${safe(car.city)}${car.city === w.city ? ` · ${({ workshop: "в мастерской", home: "у дома", station: "у вокзала", auction: "на стоянке аукциона" })[car.spot] || "в гараже"}` : " · не в твоём городе"}`}</p>` : ""}
                    </div>
                    <span class="listing-status ${car.is_listed ? "" : "neutral"} ${car.legend ? "legend" : ""}">
                        ${car.legend ? "🏛️ Легенда" : car.is_listed ? "На продаже" : "В гараже"}
                    </span>
                </div>

                <div class="car-condition">${safe(car.condition || "")}</div>
                ${car.purchase_price ? `<p class="muted small">Куплено за ${money(car.purchase_price)}</p>` : ""}
                ${car.legend ? "" : ownAvgHTML(car)}
                ${car.is_listed ? `<p class="muted small">Цена в объявлении: ${money(car.listing_price)}</p>` : ""}
                ${defectsHTML(car.defects)}

                <div class="car-card-actions">
                    ${car.legend
                        ? `<button class="primary-button" onclick="Empire.openMuseum(0)">🏛️ В музее · не продаётся</button>`
                        : car.is_listed
                        ? `<button class="secondary-button" onclick="openMyOffers()">Статистика объявления</button>`
                        : `<button class="primary-button" onclick="prepareListing(${Number(car.id)})">Выставить на продажу</button>`
                    }
                    ${w.home_city && !car.is_listed && !car.on_tow ? `<button class="secondary-button" onclick="World.load().then(() => World.towSheet(${Number(car.id)}))">🚛 Перегнать</button>` : ""}
                </div>
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<p class='muted'>${safe(error.message)}</p>`;
    }
}

// --------------------------------------------------
// СОЗДАНИЕ ОБЪЯВЛЕНИЯ
// --------------------------------------------------

async function prepareListing(carId) {
    try {
        const state = await api("/api/state");
        const car = (state.garage || []).find(item => Number(item.id) === Number(carId));

        if (!car) {
            toast("Автомобиль не найден в гараже", "error");
            return;
        }

        listingCarId = carId;

        document.getElementById("listing-car-info").innerHTML = `
            ${carImageHTML(car)}
            <h3>${safe(car.name)}</h3>
            <p>${safe(car.year)} год · ${km(car.mileage)} · ${safe(car.condition || "")}</p>
            ${car.purchase_price ? `<p>Куплено за <strong>${money(car.purchase_price)}</strong></p>` : ""}
            ${defectsHTML(car.defects)}
        `;
        listingCar = { ...car, newbie: Number(state.newbie_sales || 0) };
        renderListingAvg();

        document.getElementById("listing-price").value = "";
        listingPlus();
        const lt = document.getElementById("listing-text"); if (lt) lt.value = "";
        listingDefects = car.defects || [];
        listingMarks = new Set(listingDefects);
        renderListingDefects();

        showScreen("createListing");
    } catch (error) {
        toast(error.message, "error");
    }
}

// Средний рынок своей машины: сколько стоит без поломок и сколько — сейчас, с тем, что игрок про неё знает.
function ownAvgHTML(car, asked = 0) {
    if (!car.avg) return "";
    const differs = Math.abs(car.worth / car.avg - 1) > .01;
    const base = car.worth || car.avg, d = asked ? Math.round((asked / base - 1) * 100) : 0;
    return `<div class="own-avg"><span>📊 Средний рынок</span><b>${money(car.avg)}</b></div>
        ${differs ? `<div class="own-avg"><span>${car.worth < car.avg ? "🔧 С поломками стоит" : "✨ После кузовных работ"}</span><b>${money(car.worth)}</b></div>` : ""}
        ${asked ? `<div class="own-avg ${d > 12 ? "r" : "g"}"><span>🏷 Твоя цена</span><b>${d > 0 ? `на ${d}% выше` : d < 0 ? `на ${-d}% ниже` : "по рынку"}</b></div>` : ""}`;
}

let listingCar = null;
const niceStep = v => v < 1e6 ? 1e3 : v < 1e7 ? 1e4 : v < 1e9 ? 1e5 : 1e6;
const niceSum = v => Math.round(v / niceStep(v)) * niceStep(v);
const shortSum = v => v >= 1e9 ? `${(v / 1e9).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} млрд ₽`
    : v >= 1e7 ? `${(v / 1e6).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн ₽` : money(v);

// Подсказка цены при продаже: рынок, быстрые кнопки и сколько заработаешь.
function renderListingAvg() {
    const box = document.getElementById("listing-avg"), car = listingCar;
    if (!box) return;
    if (!car?.avg) { box.innerHTML = ""; return; }
    const base = car.worth || car.avg;
    box.innerHTML = `${ownAvgHTML(car)}
        <div class="la-chips">${[["По рынку", 1], ["+5%", 1.05], ["+10%", 1.1], ["+15%", 1.15]].map(([t, k]) =>
            `<button type="button" onclick="setListingPrice(${niceSum(base * k)})"><b>${t}</b><small>${shortSum(niceSum(base * k))}</small></button>`).join("")}</div>
        <p>Покупатели торгуются: ставь на 5–10% выше рынка, тогда продашь примерно по рынку.</p>
        ${car.newbie && base < 1e6 ? `<p class="la-new">🤝 Новичкам легче: на машины до миллиона покупатели пишут чаще и дают больше. Осталось таких продаж: ${car.newbie}</p>` : ""}`;
}

function setListingPrice(value) {
    const input = document.getElementById("listing-price");
    if (!input) return;
    input.value = value;
    listingPlus();
}

function listingPlus() {
    const box = document.getElementById("listing-plus"), car = listingCar;
    if (!box) return;
    const price = Number(document.getElementById("listing-price")?.value) || 0;
    const bought = Number(car?.purchase_price || 0), base = Number(car?.worth || car?.avg || 0);
    if (!price || !base) { box.innerHTML = bought ? `В плюс уйдёшь, если продашь дороже ${money(bought)}` : ""; box.className = "la-plus"; return; }
    const gain = price - bought, over = Math.round((price / base - 1) * 100);
    box.className = "la-plus " + (bought && gain < 0 ? "r" : over > 30 ? "o" : "g");
    box.innerHTML = [bought ? (gain >= 0 ? `Заработаешь до ${money(gain)}` : `Продашь в минус: −${money(-gain)}`) : "",
        over > 30 ? `на ${over}% дороже рынка — почти никто не напишет` : over > 0 ? `на ${over}% выше рынка` : over < 0 ? `на ${-over}% ниже рынка` : "по рынку"].filter(Boolean).join(" · ");
}

async function createListing() {
    const price = Number(document.getElementById("listing-price")?.value);

    if (!listingCarId) {
        toast("Сначала выбери автомобиль", "error");
        return;
    }

    if (!Number.isFinite(price) || price <= 0) {
        toast("Укажи корректную цену", "error");
        return;
    }

    try {
        await api("/api/listings/create", {
            method: "POST",
            body: JSON.stringify({ car_id: listingCarId, price, disclosed: [...listingMarks], description: document.getElementById("listing-text")?.value || "" })
        });

        listingCarId = null;
        toast("Объявление опубликовано!", "success");
        haptic("success");
        openMyOffers();
    } catch (error) {
        toast(error.message, "error");
    }
}

async function removeListing(carId) {
    if (!(await askConfirm("Снять автомобиль с продажи?"))) return;

    try {
        await api("/api/listings/remove", {
            method: "POST",
            body: JSON.stringify({ car_id: carId })
        });

        toast("Объявление снято", "success");
        loadMyListings();
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// СООБЩЕНИЯ В ЧАТАХ
// --------------------------------------------------

function timeText(value) {
    if (!value) return "";
    const date = toGameDate(value);
    return Number.isNaN(date.getTime()) ? "" : fmtGame(date, { hour: "2-digit", minute: "2-digit" });
}

function messageHTML(message, aiName, showAva = true) {
    if (message.sender === "system") {
        return `<div class="message message-system">${safe(message.message)}</div>`;
    }

    const isPlayer = message.sender === "player";
    const time = timeText(message.created_at || new Date().toISOString());

    return `
        <div class="message-row ${isPlayer ? "mine" : ""}">
            ${isPlayer ? "" : (showAva ? avatarHTML(aiName, "small") : `<span class="av-gap"></span>`)}
            <div class="message ${isPlayer ? "message-player" : "message-ai"}">
                <span class="message-text">${safe(message.message)}</span><span class="message-time">${time}${isPlayer ? ` <i class="av-check">✓</i>` : ""}</span>
            </div>
        </div>
    `;
}

// Лента как на Авито: разделители по дням, аватар у последнего сообщения в серии.
function dayLabel(value) {
    const d = toGameDate(value || new Date().toISOString());
    if (Number.isNaN(d.getTime())) return "";
    const key = x => fmtGame(x, { year: "numeric", month: "2-digit", day: "2-digit" });
    const now = gameNowDate();
    if (key(d) === key(now)) return "Сегодня";
    if (key(d) === key(new Date(now.getTime() - 86400000))) return "Вчера";
    return fmtGame(d, { weekday: "long", day: "numeric", month: "long" }).replace(/^./, c => c.toUpperCase());
}

function renderThread(messages, aiName) {
    let lastDay = "";
    return messages.map((m, i) => {
        const day = dayLabel(m.created_at);
        const sep = day && day !== lastDay ? `<div class="av-day">${day}</div>` : "";
        lastDay = day || lastDay;
        const next = messages[i + 1];
        const showAva = !next || next.sender !== m.sender || (next && dayLabel(next.created_at) !== day);
        return sep + messageHTML(m, aiName, showAva);
    }).join("");
}

// Чат занимает всю высоту под игровой строкой состояния.
function fitChat() {
    document.querySelectorAll(".av-chat.active").forEach(el => {
        const top = el.getBoundingClientRect().top + window.scrollY;
        const h = (window.visualViewport ? window.visualViewport.height : window.innerHeight) - top;
        el.style.height = Math.max(360, h) + "px";
    });
}
window.addEventListener("resize", () => requestAnimationFrame(fitChat));
if (window.visualViewport) window.visualViewport.addEventListener("resize", () => requestAnimationFrame(fitChat));

function chatHeader(prefix, person, name, car) {
    const pic = document.getElementById(prefix + "-pic");
    const sub = document.getElementById(prefix + "-sub");
    const who = document.getElementById(prefix + "-who");
    pic.innerHTML = avatarHTML(name);
    sub.textContent = "";
    who.onclick = person && window.Rating ? () => Rating.openSeller(person.id) : null;
    const strip = document.getElementById(prefix + "-item");
    if (strip) strip.onclick = car && car.id && window.Market ? () => Market.openAd(car.id) : null;
    const thumb = document.getElementById(prefix + "-thumb");
    if (thumb && window.marketCarPhoto) thumb.innerHTML = window.marketCarPhoto(car);
}

const AVATAR_COLORS = ["#e07a3f", "#3f8fe0", "#4caf7a", "#a35ed1", "#d9534f", "#2fa5a5", "#c9a227"];

function avatarHTML(name, size = "") {
    const text = String(name || "?").trim();
    let hash = 0;

    for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;

    const color = AVATAR_COLORS[hash % AVATAR_COLORS.length];

    return `<div class="avatar ${size}" style="background:${color}">${safe(text.charAt(0).toUpperCase())}</div>`;
}

function scrollChat(id) {
    const element = document.getElementById(id);

    if (element) element.scrollTop = element.scrollHeight;
}

function showTyping(containerId, name) {
    const container = document.getElementById(containerId);

    if (!container) return;

    container.insertAdjacentHTML("beforeend", `
        <div class="message-row" data-typing>
            ${avatarHTML(name, "small")}
            <div class="message message-ai typing">
                <div class="typing-dots"><span></span><span></span><span></span></div>
            </div>
        </div>
    `);

    scrollChat(containerId);
}

function hideTyping(containerId) {
    document.querySelectorAll(`#${containerId} [data-typing]`).forEach(item => item.remove());
}

function setChatBusy(inputId, buttonId, isBusy) {
    const input = document.getElementById(inputId);
    const button = document.getElementById(buttonId);

    if (button) button.disabled = isBusy;
    if (input) input.placeholder = isBusy ? "Собеседник печатает..." : input.dataset.placeholder;
}

// --------------------------------------------------
// ПЕРЕГОВОРЫ С ИИ-ПРОДАВЦОМ
// --------------------------------------------------

function updateSellerPrice(price) {
    document.getElementById("chat-price").textContent = money(price);
}

function renderSellerInspection(inspected, defects) {
    const element = document.getElementById("chat-inspection");

    if (!element) return;

    element.innerHTML = inspected
        ? defectsHTML(defects)
        : `<div class="defects defects-unknown">🔍 Машина не осмотрена. Договорись с продавцом об осмотре — купить можно только после него.</div>`;
}

let chatReturnScreen = "market";

async function openSellerChat(carId, from) {
    try {
        currentCarId = carId;
        chatReturnScreen = from || (currentScreen === "messages" ? "messages" : "market");

        const result = await api("/api/chat/open", {
            method: "POST",
            body: JSON.stringify({ car_id: carId })
        });

        currentSellerName = result.car.seller_name || "Продавец";

        document.getElementById("chat-title").textContent = currentSellerName;
        chatHeader("chat", result.seller, currentSellerName, result.car);
        document.getElementById("chat-carname").textContent = `${result.car.name}, ${result.car.year}`;
        document.getElementById("chat-avg").textContent = result.car.avg ? `Средний рынок ${money(result.car.avg)}` : "Цена сейчас";

        document.getElementById("chat-car-info").innerHTML = `
            <div id="chat-inspection"></div>
            <div id="chat-appointment" class="chat-appointment hidden"></div>
            <div id="chat-exchange" class="hidden"></div>
        `;

        renderSellerInspection(result.inspected, result.defects);
        updateSellerPrice(result.current_price ?? result.price);

        if (result.appointment && !appointments.some(item => item.id === result.appointment.id)) {
            appointments.push(result.appointment);
        }

        renderChatAppointment("buy", carId);
        document.getElementById("chat-buy").disabled = !result.inspected;
        if (window.Exchange) Exchange.render(result.closed ? null : result.exchange, carId);

        const closedBox = document.getElementById("chat-closed");
        closedBox.textContent = result.closed_text || "";
        closedBox.classList.toggle("hidden", !result.closed);
        document.getElementById("chat-input-row").classList.toggle("hidden", !!result.closed);
        document.getElementById("chat-actions").classList.toggle("hidden", !!result.closed);

        const messages = result.messages || [];
        const container = document.getElementById("chat-messages");

        container.innerHTML = messages.length
            ? renderThread(messages, currentSellerName)
            : `<div class="message message-system">Напиши продавцу: спроси о машине или предложи свою цену.</div>`;

        showScreen("chat");
        scrollChat("chat-messages");
    } catch (error) {
        toast(error.message, "error");
    }
}

async function sendChatMessage() {
    const input = document.getElementById("chat-input");
    const message = input?.value.trim();

    if (!message || !currentCarId || sellerSending) return;

    sellerSending = true;
    input.value = "";

    const container = document.getElementById("chat-messages");

    container.insertAdjacentHTML("beforeend", messageHTML({ sender: "player", message }, currentSellerName));
    showTyping("chat-messages", currentSellerName);
    setChatBusy("chat-input", "chat-send", true);

    try {
        const result = await api(`/api/chat/${currentCarId}`, {
            method: "POST",
            body: JSON.stringify({ message })
        });

        hideTyping("chat-messages");
        container.insertAdjacentHTML("beforeend", messageHTML({ sender: "seller", message: result.reply }, currentSellerName));
        updateSellerPrice(result.current_price ?? result.price);
        if (result.exchange && window.Exchange) Exchange.syncChat({ price: result.price, appraisal: result.appraisal, surcharge: result.surcharge });

        if (["accepted", "counter", "argument"].includes(result.negotiation_result)) {
            haptic("success");
        }
        if (["rude", "rude_up"].includes(result.negotiation_result)) haptic("warning");
        if (result.blocked) {
            haptic("error");
            setTimeout(() => openSellerChat(currentCarId, chatReturnScreen), 1200);
        }
    } catch (error) {
        hideTyping("chat-messages");
        toast(error.message, "error");
    } finally {
        sellerSending = false;
        setChatBusy("chat-input", "chat-send", false);
        scrollChat("chat-messages");
    }
}

async function inspectCar() {
    if (!currentCarId) return;

    try {
        const result = await api("/api/inspect", {
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
        });

        renderSellerInspection(true, result.defects);
        updateSellerPrice(result.price);

        // Перечитываем чат: там появилась запись об осмотре.
        const chat = await api("/api/chat/open", {
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
        });

        document.getElementById("chat-messages").innerHTML = renderThread(chat.messages || [], currentSellerName);

        scrollChat("chat-messages");

        toast(
            result.defects?.length
                ? `Найдено проблем: ${result.defects.length}. Цена снижена.`
                : "Осмотр пройден, проблем нет.",
            result.defects?.length ? "info" : "success",
            5000
        );
    } catch (error) {
        toast(error.message, "error");
    }
}

async function buyCar() {
    if (!currentCarId) return;

    const price = document.getElementById("chat-price")?.textContent || "указанную цену";

    if (!(await askConfirm(`Купить автомобиль за ${price}?`))) return;

    try {
        const result = await api("/api/buy", {
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
        });

        toast(result.message || "Автомобиль куплен!", "success");
        haptic("success");

        currentCarId = null;

        await loadState();
        showScreen("garage");
        if (result.museum != null && window.Empire) {
            // Легенда: в гараже + на постаменте. Праздник «Новая легенда!» уже пришёл с loadState, оттуда — в музей
            if (!window.LegendFX) Empire.preloadMuseum().then(() => Empire.legend(result.museum));
            return;
        }
        if (result.review_seller && window.Rating) Rating.askReview(result.review_seller);
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// ПОКУПАТЕЛИ ПО ОБЪЯВЛЕНИЮ
// --------------------------------------------------

const CHAT_STATUS_TEXT = {
    active: "",
    refused: "Отказался",
    closed: "Закрыт"
};

async function openBuyerChats(listingId) {
    try {
        currentListingId = listingId;

        const result = await api("/api/buyer-chat/open", {
            method: "POST",
            body: JSON.stringify({ car_id: listingId })
        });

        const chats = result.chats || [];
        const container = document.getElementById("buyer-chats-list");

        document.getElementById("buyer-chats-car").textContent = result.listing?.name || "";

        if (!chats.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">💬</div>
                    <h3>Пока нет покупателей</h3>
                    <p>ИИ-покупатели находят объявление постепенно, пока ты в игре.</p>
                </div>
            `;
        } else {
            container.innerHTML = chats.map(chat => {
                let status = "";

                if (chat.status === "refused") status = `<span class="chip chip-red">Отказался</span>`;
                else if (chat.status === "closed") status = `<span class="chip">Закрыт</span>`;
                else if (chat.buyer_accepted) status = `<span class="chip chip-green">Согласен</span>`;

                return `
                    <article class="message-card ${chat.status !== "active" ? "inactive" : ""}" onclick="openBuyerChat(${Number(chat.id)}, 'buyerChats')">
                        <div class="message-card-avatar">${avatarHTML(chat.buyer_name)}</div>
                        <div class="message-card-content">
                            <div class="message-card-head">
                                <span class="message-card-title">${safe(chat.buyer_name)}</span>
                            </div>
                            <div class="message-card-preview">Предлагает ${money(chat.offer)}</div>
                            <div class="message-card-meta">
                                ${chat.inspected ? `<span class="chip">Осмотрел</span>` : ""}
                                ${status}
                            </div>
                        </div>
                    </article>
                `;
            }).join("");
        }

        showScreen("buyerChats");
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// СПИСОК ДИАЛОГОВ
// --------------------------------------------------

let msgFilter = "all";
let msgEdit = false;
let msgSelected = new Set();
let msgChats = [];

const MSG_FILTERS = [["all", "Все"], ["buy", "Покупаю"], ["sell", "Продаю"], ["unread", "Непрочитанные"]];

function msgKey(chat) { return `${chat.kind}:${chat.id}`; }

function msgClosed(chat) {
    return chat.kind === "buy" ? chat.status !== "active" : chat.status !== "active";
}

function renderMsgFilters() {
    const counts = {
        all: msgChats.length,
        buy: msgChats.filter(c => c.kind === "buy").length,
        sell: msgChats.filter(c => c.kind === "sell").length,
        unread: msgChats.filter(c => Number(c.unread_count) > 0).length
    };
    document.getElementById("msg-filters").innerHTML = MSG_FILTERS.map(([k, t]) =>
        `<button class="msg-fchip ${msgFilter === k ? "on" : ""}" onclick="setMsgFilter('${k}')">${t}${counts[k] ? `<small>${counts[k]}</small>` : ""}</button>`
    ).join("");
}

function setMsgFilter(k) { msgFilter = k; renderMessages(); }

function toggleMsgEdit(force) {
    msgEdit = typeof force === "boolean" ? force : !msgEdit;
    msgSelected.clear();
    document.getElementById("msg-edit").textContent = msgEdit ? "Готово" : "Изменить";
    document.getElementById("msg-editbar").classList.toggle("hidden", !msgEdit);
    renderMessages();
}

function msgSelectAll() {
    msgVisible().filter(msgClosed).forEach(c => msgSelected.add(msgKey(c)));
    renderMessages();
}

function msgVisible() {
    return msgChats.filter(c =>
        msgFilter === "all" ? true :
        msgFilter === "unread" ? Number(c.unread_count) > 0 :
        c.kind === msgFilter
    );
}

function msgTap(key) {
    const chat = msgChats.find(c => msgKey(c) === key);
    if (!chat) return;
    if (msgEdit) {
        msgSelected.has(key) ? msgSelected.delete(key) : msgSelected.add(key);
        renderMessages();
        return;
    }
    if (chat.kind === "sell") openBuyerChat(Number(chat.id), "messages");
    else openSellerChat(Number(chat.car_id), "messages");
}

async function deleteChatNow(key) {
    msgSelected = new Set([key]);
    await deleteSelectedChats();
}

async function deleteSelectedChats() {
    const items = msgChats.filter(c => msgSelected.has(msgKey(c)));
    if (!items.length) return;
    const active = items.filter(c => !msgClosed(c)).length;
    const text = `Удалить ${items.length} ${items.length === 1 ? "чат" : items.length < 5 ? "чата" : "чатов"}?` +
        (active ? " Активные переговоры будут завершены, записи на осмотр отменятся." : "") +
        " Переписку не вернуть.";
    if (!(await askConfirm(text))) return;
    try {
        const r = await api("/api/messages/delete", {
            method: "POST",
            body: JSON.stringify({ items: items.map(c => ({ kind: c.kind, id: c.id })) })
        });
        toast(`Удалено: ${r.deleted}`, "success");
        msgSelected.clear();
        if (msgEdit) toggleMsgEdit(false);
        loadMessages(true);
        if (typeof loadAppointments === "function") loadAppointments();
    } catch (error) {
        toast(error.message, "error");
    }
}

function msgStatusChip(chat) {
    if (chat.kind === "buy") {
        if (chat.status === "bought") return `<span class="chip chip-green">Куплена</span>`;
        if (chat.status === "gone") return `<span class="chip">Продана</span>`;
        return chat.inspected ? `<span class="chip chip-green">Осмотрена</span>` : "";
    }
    if (chat.status === "refused") return `<span class="chip chip-red">Отказался</span>`;
    if (chat.status === "closed") return `<span class="chip">Закрыт</span>`;
    if (chat.buyer_accepted) return `<span class="chip chip-green">Согласен</span>`;
    return "";
}

function renderMessages() {
    const container = document.getElementById("messages-list");
    renderMsgFilters();
    const del = document.getElementById("msg-del");
    del.disabled = !msgSelected.size;
    del.textContent = msgSelected.size ? `Удалить (${msgSelected.size})` : "Удалить";

    const list = msgVisible();
    if (!list.length) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">💬</div>
                <h3>${msgChats.length ? "Здесь пусто" : "Пока нет сообщений"}</h3>
                <p>${msgFilter === "buy" || !msgChats.length ? "Напиши продавцу в любом объявлении на авторынке — чат появится здесь." : ""}
                ${msgFilter === "sell" ? "Выставь машину из гаража — покупатели напишут сюда." : ""}</p>
            </div>`;
        return;
    }

    container.innerHTML = list.map(chat => {
        const key = msgKey(chat);
        const unread = Number(chat.unread_count || 0);
        const name = chat.kind === "sell" ? (chat.buyer_name || "Покупатель") : (chat.seller_name || "Продавец");
        const prefix = chat.last_sender === "player" ? "<span class='preview-me'>Вы:</span> " : "";
        const photo = window.marketCarPhoto
            ? window.marketCarPhoto({ ...chat, id: chat.car_id, name: chat.car_name || chat.name })
            : "";
        const sel = msgSelected.has(key);
        return `
            <div class="msg-row ${unread ? "unread" : ""} ${msgClosed(chat) ? "inactive" : ""} ${msgEdit ? "editing" : ""}">
                ${msgEdit ? `<span class="msg-check ${sel ? "on" : ""}" onclick="msgTap('${key}')">${sel ? "✓" : ""}</span>` : ""}
                <button class="msg-main" onclick="msgTap('${key}')">
                    <span class="msg-av">${photo}<span class="msg-ava">${avatarHTML(name)}</span></span>
                    <span class="msg-c">
                        <span class="msg-head"><b>${safe(name)}</b><em class="msg-kind ${chat.kind}">${chat.kind === "sell" ? "Продаю" : "Покупаю"}</em><span class="msg-time">${dateText(chat.last_message_at, true)}</span></span>
                        <span class="msg-car">${safe(chat.car_name || "Автомобиль")} · ${money(chat.offer)}</span>
                        <span class="msg-prev">${prefix}${safe(chat.last_message || "Начните общение")}</span>
                        <span class="msg-meta">${msgStatusChip(chat)}${unread ? `<span class="msg-unread">${unread > 99 ? "99+" : unread}</span>` : ""}</span>
                    </span>
                </button>
            </div>`;
    }).join("");
}

async function loadMessages(silent = false) {
    const container = document.getElementById("messages-list");
    if (!container) return;

    if (!silent) {
        container.innerHTML = "<p class='muted'>Загружаем диалоги...</p>";
    }
    shownMark.messages = screenMark("messages");

    try {
        msgChats = await api("/api/messages");
        unreadMessagesCount = countUnread(msgChats);
        updateUnreadBadges();
        const keys = new Set(msgChats.map(msgKey));
        msgSelected.forEach(k => { if (!keys.has(k)) msgSelected.delete(k); });
        renderMessages();
    } catch (error) {
        console.error("Ошибка загрузки сообщений:", error);
        if (!silent) {
            container.innerHTML = `
                <div class="empty-state">
                    <h3>Не удалось загрузить сообщения</h3>
                    <p>${safe(error.message)}</p>
                    <button class="primary-button" onclick="loadMessages()">Повторить</button>
                </div>
            `;
        }
    }
}

// --------------------------------------------------
// ЧАТ С ИИ-ПОКУПАТЕЛЕМ
// --------------------------------------------------

function updateBuyerDealStatus() {
    const element = document.getElementById("buyer-deal-status");

    if (!element) return;

    const { inspected, accepted, status } = currentBuyerState;

    let cls = "";
    let text = "";

    if (status === "refused") {
        cls = "refused";
        text = "❌ Покупатель отказался от покупки";
    } else if (status === "closed") {
        cls = "refused";
        text = "🔒 Диалог закрыт: машина продана или объявление снято";
    } else if (accepted && inspected) {
        cls = "accepted";
        text = "✅ Покупатель осмотрел машину и согласен на цену. Можно подтверждать продажу";
    } else if (accepted) {
        cls = "waiting";
        text = "🤝 Цена согласована. Назначь осмотр — покупатель приедет и проверит машину";
    } else if (inspected) {
        cls = "waiting";
        text = "🔍 Осмотр проведён. Договорись о цене в чате";
    } else {
        text = "💬 Обсуди машину и назначь время осмотра. Окончательный торг — на осмотре";
    }

    element.className = `deal-status ${cls}`;
    element.textContent = text;

    const closed = status !== "active";

    document.getElementById("buyer-chat-input").disabled = closed;
    document.getElementById("buyer-send").disabled = closed;
    document.getElementById("buyer-schedule").disabled = closed || inspected;
    document.getElementById("buyer-deal").disabled = closed || !(accepted && inspected);
}

async function openBuyerChat(chatId, returnScreen) {
    try {
        currentBuyerChatId = chatId;

        if (returnScreen) buyerChatReturnScreen = returnScreen;

        const result = await api(`/api/buyer-chat/${chatId}`);
        const chat = result.chat;

        currentListingId = chat.listing_id;
        currentBuyerName = chat.buyer_name || "Покупатель";

        currentBuyerState = {
            inspected: Boolean(chat.inspected),
            accepted: Boolean(chat.buyer_accepted),
            status: chat.status || "active"
        };

        document.getElementById("buyer-chat-title").textContent = currentBuyerName;
        chatHeader("buyer", result.person, currentBuyerName, result.car || {});
        document.getElementById("buyer-carname").textContent = chat.car_name || "";
        document.getElementById("buyer-chat-info").innerHTML = `
            <div id="buyer-marks"></div>
            <div id="buyer-deal-status" class="deal-status"></div>
            <div id="buyer-appointment" class="chat-appointment hidden"></div>
        `;
        buyerMarks = { all: result.car_defects || [], disclosed: chat.disclosed || [], pick: new Set() };
        renderBuyerMarks();

        document.getElementById("buyer-offer").textContent = money(chat.offer);
        document.getElementById("buyer-chat-messages").innerHTML = renderThread(result.messages || [], currentBuyerName);

        if (result.appointment && !appointments.some(item => item.id === result.appointment.id)) {
            appointments.push(result.appointment);
        }

        updateBuyerDealStatus();
        renderChatAppointment("sell", chatId);
        refreshUnreadCounts();

        showScreen("buyerChat");
        scrollChat("buyer-chat-messages");
    } catch (error) {
        toast(error.message, "error");
    }
}

async function sendBuyerMessage() {
    const input = document.getElementById("buyer-chat-input");
    const message = input?.value.trim();

    if (!message || !currentBuyerChatId || buyerSending) return;
    if (currentBuyerState.status !== "active") return;

    buyerSending = true;
    input.value = "";

    const container = document.getElementById("buyer-chat-messages");

    container.insertAdjacentHTML("beforeend", messageHTML({ sender: "player", message }, currentBuyerName));
    showTyping("buyer-chat-messages", currentBuyerName);
    setChatBusy("buyer-chat-input", "buyer-send", true);

    try {
        const result = await api(`/api/buyer-chat/${currentBuyerChatId}`, {
            method: "POST",
            body: JSON.stringify({ message })
        });

        hideTyping("buyer-chat-messages");
        container.insertAdjacentHTML("beforeend", messageHTML({ sender: "buyer", message: result.reply }, currentBuyerName));

        document.getElementById("buyer-offer").textContent = money(result.offer);

        currentBuyerState = {
            inspected: Boolean(result.inspected),
            accepted: Boolean(result.buyer_accepted),
            status: result.status || "active"
        };

        if (result.decision === "accepted") haptic("success");
        if (result.status === "refused") haptic("error");
        if ((result.disclosed_now || []).length) {
            container.insertAdjacentHTML("beforeend", messageHTML({ sender: "system", message: "📝 Покупатель запомнил: " + result.disclosed_now.map(d => d.toLowerCase()).join(", ") }, currentBuyerName));
            buyerMarks.disclosed = [...new Set([...buyerMarks.disclosed, ...result.disclosed_now])];
            renderBuyerMarks();
        }
    } catch (error) {
        hideTyping("buyer-chat-messages");
        toast(error.message, "error");
    } finally {
        buyerSending = false;
        setChatBusy("buyer-chat-input", "buyer-send", false);
        updateBuyerDealStatus();
        scrollChat("buyer-chat-messages");
    }
}

async function inspectBuyerCar() {
    if (!currentBuyerChatId) return;

    try {
        const result = await api("/api/buyer/inspect", {
            method: "POST",
            body: JSON.stringify({ chat_id: currentBuyerChatId })
        });

        toast(
            result.result === "refused" ? "Покупатель отказался после осмотра" : "Покупатель осмотрел автомобиль",
            result.result === "refused" ? "error" : "success",
            4000
        );

        await openBuyerChat(currentBuyerChatId);
    } catch (error) {
        toast(error.message, "error");
    }
}

async function completeBuyerDeal() {
    if (!currentBuyerChatId) return;

    if (!currentBuyerState.inspected) {
        toast("Сначала покупатель должен осмотреть автомобиль", "error");
        return;
    }

    if (!currentBuyerState.accepted) {
        toast("Покупатель ещё не согласился на цену. Продолжи переговоры", "error");
        return;
    }

    const price = document.getElementById("buyer-offer")?.textContent || "предложенную цену";

    if (!(await askConfirm(`Продать автомобиль за ${price}?`))) return;

    try {
        const result = await api("/api/buyer/deal", {
            method: "POST",
            body: JSON.stringify({ chat_id: currentBuyerChatId })
        });

        toast(result.message || "Автомобиль продан!", "success", 6000);
        haptic("success");
        if (window.War) War.onDeal(result.war);

        currentBuyerChatId = null;
        currentBuyerState = { inspected: false, accepted: false, status: "active" };

        await loadState();
        refreshUnreadCounts();
        showScreen("home");
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// УВЕДОМЛЕНИЯ
// --------------------------------------------------

async function loadNotifications(silent = false) {
    const container = document.getElementById("notifications-list");

    if (!container) return;

    if (!silent) {
        container.innerHTML = "<p class='muted'>Загружаем уведомления...</p>";
    }
    shownMark.notifications = screenMark("notifications");

    try {
        const items = await api("/api/notifications");

        if (!items.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">🔔</div>
                    <h3>Пока нет уведомлений</h3>
                    <p>Здесь появятся сообщения о покупателях, просмотрах и сделках.</p>
                </div>
            `;
        } else {
            container.innerHTML = items.map(item => {
                const chatId = Number(item.chat_id || 0);

                return `
                    <article class="car-card ${chatId > 0 ? "clickable" : ""}" ${chatId > 0 ? `onclick="openBuyerChat(${chatId}, 'notifications')"` : ""}>
                        <p>${safe(item.message)}</p>
                        <small class="muted">${dateText(item.created_at)}</small>
                        ${chatId > 0 ? `<p class="muted small">Нажми, чтобы открыть диалог →</p>` : ""}
                    </article>
                `;
            }).join("");
        }

        shownMark.notifications = undefined;        // прочитано: следующее новое снова обновит экран
        unreadNotificationsCount = 0;
        previousNotificationsCount = 0;
        updateUnreadBadges();
    } catch (error) {
        if (!silent) {
            container.innerHTML = `<p class='muted'>${safe(error.message)}</p>`;
        }
    }
}

// --------------------------------------------------
// ЗАПУСК
// --------------------------------------------------

document.getElementById("chat-input")?.addEventListener("keydown", event => {
    if (event.key === "Enter") sendChatMessage();
});

document.getElementById("buyer-chat-input")?.addEventListener("keydown", event => {
    if (event.key === "Enter") sendBuyerMessage();
});

document.querySelectorAll("input[placeholder]").forEach(input => {
    input.dataset.placeholder = input.placeholder;
});

document.getElementById("subscription-channel-button")?.addEventListener("click", openChannel);
document.getElementById("subscription-check-button")?.addEventListener("click", () => checkSubscription());

// Запуск: название появляется, параллельно тихо проверяется подписка.
(async () => {
    prepareSplashTitle();

    if (!tg?.initData) {
        await wait(1500);
        setSubscriptionStatus("Открой игру через Telegram, чтобы проверить подписку.");
        showPanel("splash-subscribe");
        return;
    }

    let result = null;
    let failed = null;

    const check = api("/api/subscription").then(r => { result = r; }).catch(e => { failed = e; });

    await Promise.all([check, wait(1500)]);

    if (result?.subscribed) {
        await startGameLoading();
    } else {
        if (failed) setSubscriptionStatus(failed.message || "Не удалось проверить подписку.");
        showPanel("splash-subscribe");
    }
})();

// --------------------------------------------------
// ИГРОВОЕ ВРЕМЯ (1 реальная минута = 1 игровой час)
// --------------------------------------------------

const GAME_TZ = "Europe/Moscow";

let gameClock = null;

function syncClock(info) {
    if (!info?.game_now) return;

    gameClock = {
        gameAtSync: new Date(info.game_now).getTime(),
        localAtSync: Date.now(),
        speed: Number(info.speed || 60),
        realEpoch: new Date(info.real_epoch).getTime(),
        gameEpoch: new Date(info.game_epoch).getTime(),
        // [реальное время, смещение] — когда игрок спал
        history: (info.offset_history || []).map(([real, offset]) => [new Date(real).getTime(), Number(offset)])
    };

    renderClock();
}

function gameNowDate() {
    if (!gameClock) return new Date();
    return new Date(gameClock.gameAtSync + (Date.now() - gameClock.localAtSync) * gameClock.speed);
}

// Перевод реального времени сообщения в игровое.
function toGameDate(value) {
    const date = value instanceof Date ? value : new Date(value);

    if (!gameClock || Number.isNaN(date.getTime())) return date;

    let offset = 0;

    for (const [real, value] of gameClock.history) {
        if (real <= date.getTime()) offset = value;
    }

    return new Date(gameClock.gameEpoch + (date.getTime() - gameClock.realEpoch) * gameClock.speed + offset * 1000);
}

function fmtGame(date, options) {
    const en = window.I18N && I18N.lang === "en";
    return date.toLocaleString(en ? "en-GB" : "ru-RU", { timeZone: GAME_TZ, ...(en && options && options.hour ? { hourCycle: "h23" } : {}), ...options });
}

function renderClock() {
    const now = gameNowDate();
    const time = fmtGame(now, { hour: "2-digit", minute: "2-digit" });
    const date = fmtGame(now, { weekday: "short", day: "numeric", month: "long" });

    const statusTime = document.getElementById("sb-time");
    const homeTime = document.getElementById("home-clock");
    const homeDate = document.getElementById("home-date");
    const statusDate = document.getElementById("sb-date");

    if (statusTime) statusTime.textContent = time;
    if (statusDate) statusDate.textContent = fmtGame(now, { day: "numeric", month: "short" });
    if (homeTime) homeTime.textContent = time;
    if (homeDate) homeDate.textContent = date;

    updateAppointmentCountdowns();
    updateSleepWidget(now);
}

setInterval(renderClock, 1000);

function realMinutesUntil(iso) {
    const diff = new Date(iso).getTime() - gameNowDate().getTime();
    return Math.max(0, diff / 60000 / (gameClock?.speed || 60));
}

function countdownText(iso) {
    const minutes = realMinutesUntil(iso);

    if (minutes <= 0) return "уже на месте";
    if (minutes < 1) return `через ${Math.ceil(minutes * 60)} сек`;
    return `через ${Math.ceil(minutes)} мин`;
}

function updateAppointmentCountdowns() {
    document.querySelectorAll("[data-countdown]").forEach(element => {
        element.textContent = countdownText(element.dataset.countdown);
    });
}

// --------------------------------------------------
// ЗАПИСИ НА ОСМОТР
// --------------------------------------------------

let appointments = [];
// Всплывашку «Пора на осмотр» показываем один раз на запись — даже после перезапуска игры.
const promptedArrivals = new Set((() => { try { return JSON.parse(localStorage.getItem("prompted_arrivals") || "[]"); } catch { return []; } })());
const rememberPrompt = id => {
    promptedArrivals.add(id);
    try { localStorage.setItem("prompted_arrivals", JSON.stringify([...promptedArrivals].slice(-50))); } catch { /* приватный режим */ }
};

function handleAppointments(list, arrived) {
    appointments = list || [];

    renderHomeAppointments();
    updateBadge("badge-calendar", appointments.filter(item => item.status !== "scheduled").length);

    if (currentScreen === "calendar") renderCalendar();
    if (currentScreen === "chat") renderChatAppointment("buy", currentCarId);
    if (currentScreen === "buyerChat") renderChatAppointment("sell", currentBuyerChatId);

    for (const item of arrived || []) {
        if (promptedArrivals.has(item.id) || inspection.open || item.status !== "arrived" || item.inspected) continue;
        if (document.getElementById("ride")) continue;

        rememberPrompt(item.id);
        haptic("success");
        showArrivalPrompt(item);
        break;
    }
}

// Приезд на осмотр: спрашиваем — осматривать или отказаться (или решить позже).
function showArrivalPrompt(item) {
    const box = document.getElementById("arrival");
    if (!box) return openInspection(item);
    const sell = item.kind === "sell";
    if (awayFrom(item)) {
        // Время пришло, а ты в другом городе — напоминаем, куда и до скольки успеть.
        box.innerHTML = `
            <div class="arr-card">
                <div class="arr-icon">⏰</div>
                <div class="arr-title">Тебя ждут в г. ${safe(item.city)}</div>
                <div class="arr-sub">${safe(item.car?.name || "")}${item.car?.year ? ` · ${safe(item.car.year)}` : ""}</div>
                <p class="arr-text">${safe(item.person || "")} ждёт до <b>${safe(item.deadline)}</b>. Ты сейчас в г. ${safe(item.player_city || "")} — опоздаешь больше чем на час, осмотр отменят.</p>
                <button class="primary-button full" onclick="document.getElementById('arrival').classList.add('hidden'); World.tickets('${safe(item.city)}')">🎟️ Как добраться в ${safe(item.city)}</button>
                <button class="arr-no" onclick="arrivalAnswer(${Number(item.id)}, 'no')">Отменить осмотр</button>
                <button class="arr-later" onclick="arrivalAnswer(${Number(item.id)}, 'later')">Закрыть</button>
            </div>`;
        box.classList.remove("hidden");
        return;
    }
    box.innerHTML = `
        <div class="arr-card">
            <div class="arr-icon">${sell ? "🙋" : "🚗"}</div>
            <div class="arr-title">${sell ? `${safe(item.person || "Покупатель")} приехал на осмотр` : "Пора на осмотр"}</div>
            <div class="arr-sub">${safe(item.car?.name || "")}${item.car?.year ? ` · ${safe(item.car.year)}` : ""}${item.price ? ` · ${money(item.price)}` : ""}</div>
            <p class="arr-text">${sell
                ? "Покупатель ждёт у машины. Покажешь её? Он проверит кузов и технику и скажет свою цену."
                : `Продавец ${safe(item.person || "")} ждёт тебя у машины. Поедешь смотреть?`}</p>
            <button class="primary-button full" onclick="arrivalAnswer(${Number(item.id)}, 'yes')">🔍 ${sell ? "Согласиться на осмотр" : "Поехать на осмотр"}</button>
            <button class="arr-no" onclick="arrivalAnswer(${Number(item.id)}, 'no')">${sell ? "Отказаться от осмотра" : "Отказаться и не ехать"}</button>
            <button class="arr-later" onclick="arrivalAnswer(${Number(item.id)}, 'later')">Решу позже</button>
        </div>`;
    box.classList.remove("hidden");
}

async function arrivalAnswer(id, answer) {
    const box = document.getElementById("arrival");
    box.classList.add("hidden");
    const item = appointments.find(entry => entry.id === id);
    if (answer === "yes") {
        if (item) openInspection(item);
    } else if (answer === "no") {
        await declineAppointment(id, true);
    } else {
        toast("Осмотр ждёт тебя в календаре 📅", "info");
    }
}

async function declineAppointment(id, skipConfirm = false) {
    const item = appointments.find(entry => entry.id === id);
    if (!item) return;
    if (!skipConfirm) {
        const text = item.status === "scheduled"
            ? `Отменить осмотр в ${item.label}?`
            : item.kind === "sell" ? "Отказаться от осмотра? Покупатель уедет." : "Отказаться от осмотра?";
        if (!(await askConfirm(text))) return;
    }
    try {
        await api(`/api/appointments/${id}/decline`, { method: "POST" });
        toast(item.status === "scheduled" ? "Осмотр отменён" : "Ты отказался от осмотра", "info");
        await loadAppointments();
        if (currentScreen === "chat" && item.kind === "buy") openSellerChat(item.car_id, chatReturnScreen);
        if (currentScreen === "buyerChat" && item.kind === "sell") openBuyerChat(item.chat_id, buyerChatReturnScreen);
    } catch (error) {
        toast(error.message, "error");
    }
}

async function loadAppointments() {
    try {
        const result = await api("/api/appointments");
        syncClock(result);
        handleAppointments(result.appointments, []);
    } catch (error) {
        console.warn("Не удалось загрузить записи:", error);
    }
}

// Встреча в другом городе: чего не хватает, чтобы на неё попасть.
const awayFrom = item => item && item.here === false && item.city;
const travelBtn = item => `<button class="primary-button small-button" onclick="World.tickets('${safe(item.city)}')">🎟️ В ${safe(item.city)}</button>`;

function appointmentStatusText(item) {
    if (awayFrom(item) && item.status !== "inspecting") {
        return item.status === "scheduled"
            ? `📅 ${item.label} в г. ${safe(item.city)} · <span data-countdown="${safe(item.at)}">${countdownText(item.at)}</span><br><span class="appt-away">📍 Ты в г. ${safe(item.player_city || "")} — успей доехать</span>`
            : `<span class="appt-away">⏰ Ждут в г. ${safe(item.city)} до ${safe(item.deadline)} — ты в г. ${safe(item.player_city || "")}</span>`;
    }
    if (item.status === "scheduled") {
        return `📅 ${item.label} · <span data-countdown="${safe(item.at)}">${countdownText(item.at)}</span>`;
    }

    if (item.status === "inspecting") return "🔍 Осмотр идёт";
    return item.kind === "sell" ? "🚗 Покупатель приехал" : "🚗 Ты на месте";
}

function appointmentCardHTML(item) {
    const title = item.kind === "sell"
        ? `Покупатель: ${safe(item.person || "")}`
        : `Продавец: ${safe(item.person || "")}`;

    const ready = item.status !== "scheduled";

    return `
        <article class="appointment-card ${ready ? "ready" : ""}">
            <div class="appointment-icon">${item.kind === "sell" ? "💰" : "🛒"}</div>
            <div class="appointment-body">
                <div class="appointment-title">${safe(item.car?.name || "")}</div>
                <div class="appointment-sub">${title}</div>
                <div class="appointment-time">${appointmentStatusText(item)}</div>
            </div>
            <div class="appt-btns col">
                ${ready ? (awayFrom(item) && item.status !== "inspecting" ? travelBtn(item) : `<button class="primary-button small-button" onclick="openInspectionById(${item.id})">Осмотр</button>`) : awayFrom(item) ? travelBtn(item) : ""}
                ${item.status !== "inspecting" ? `<button class="appt-decline" onclick="declineAppointment(${item.id})">${ready ? "Отказаться" : "Отменить"}</button>` : ""}
            </div>
        </article>
    `;
}

function auctionCardHTML(r) {
    const status = r.today
        ? ({ early: "⏰ Зал откроется в 11:00", waiting: "🚪 Зал открыт — торги в 12:00", live: "🔴 Идут торги!" }[r.phase] || "")
        : "📅 Ты записан";
    return `
        <article class="appointment-card auc-appt ${r.today ? "ready" : ""}">
            <div class="appointment-icon">🔨</div>
            <div class="appointment-body">
                <div class="appointment-title">Аукцион · ${safe(r.city === "Санкт-Петербург" ? "Петербург" : r.city)}</div>
                <div class="appointment-sub">${safe(r.when)}, ${safe(r.date)} в 12:00 · табличка №${Number(r.paddle)}</div>
                <div class="appointment-time">${status}</div>
            </div>
            <div class="appt-btns col">
                <button class="primary-button small-button" onclick="${r.today ? `Auction.go('${safe(r.city)}')` : "showScreen('auction')"}">${r.today ? "Поехать" : "Лоты"}</button>
            </div>
        </article>
    `;
}

function renderHomeAppointments() {
    const container = document.getElementById("home-appointments");

    if (!container) return;

    const auc = (typeof gameState !== "undefined" && gameState?.auction?.regs || []).slice(0, 2);
    if (!appointments.length && !auc.length) {
        container.innerHTML = "";
        container.classList.add("hidden");
        return;
    }

    container.classList.remove("hidden");
    container.innerHTML = `
        <div class="widget-title">${appointments.length ? "Ближайшие осмотры" : "Аукцион"}</div>
        ${auc.map(auctionCardHTML).join("")}
        ${appointments.slice(0, 3).map(appointmentCardHTML).join("")}
    `;
}

function renderCalendar() {
    const container = document.getElementById("calendar-list");

    if (!container) return;

    container.innerHTML = appointments.length
        ? appointments.map(appointmentCardHTML).join("")
        : `
            <div class="empty-state">
                <div class="empty-icon">📅</div>
                <h3>Нет записей</h3>
                <p>Договорись об осмотре в чате с продавцом или покупателем.</p>
            </div>
        `;
}

function renderChatAppointment(kind, targetId) {
    const element = document.getElementById(kind === "buy" ? "chat-appointment" : "buyer-appointment");

    if (!element) return;

    const item = appointments.find(entry =>
        entry.kind === kind && Number(kind === "buy" ? entry.car_id : entry.chat_id) === Number(targetId)
    );

    const button = document.querySelector(kind === "buy" ? "#screen-chat .chat-actions .secondary-button" : "#buyer-schedule");

    if (button) {
        button.textContent = item
            ? "📅 Перенести осмотр"
            : kind === "buy" ? "📅 Договориться об осмотре" : "📅 Назначить осмотр";
    }

    if (!item) {
        element.innerHTML = "";
        element.classList.add("hidden");
        return;
    }

    element.classList.remove("hidden");
    element.innerHTML = `
        <span>${appointmentStatusText(item)}</span>
        <span class="appt-btns">
        ${awayFrom(item) && item.status !== "inspecting" ? travelBtn(item)
            : item.status !== "scheduled"
            ? `<button class="primary-button small-button" onclick="openInspectionById(${item.id})">${item.status === "inspecting" ? "К осмотру" : "Начать осмотр"}</button>`
            : ""}
        ${item.status !== "inspecting" ? `<button class="appt-decline" onclick="declineAppointment(${item.id})">${item.status === "scheduled" ? "Отменить" : "Отказаться"}</button>` : ""}
        </span>
    `;
}

function openInspectionById(id) {
    const item = appointments.find(entry => entry.id === id);
    if (item) openInspection(item);
}

// ---------- Выбор времени ----------

async function openSlotPicker(kind, targetId) {
    if (!targetId) return;

    const sheet = document.getElementById("sheet");
    const body = document.getElementById("sheet-body");

    document.getElementById("sheet-title").textContent =
        kind === "sell" ? "Когда покупателю приехать на осмотр?" : "Когда поедешь смотреть машину?";

    body.innerHTML = "<p class='muted'>Загружаем свободное время...</p>";
    sheet.classList.remove("hidden");

    try {
        const result = await api(`/api/slots?kind=${kind}&target_id=${Number(targetId)}`);
        syncClock(result);
        const tr = result.travel;
        const hrs = h => h == null ? "" : h < 1 ? `${Math.round(h * 60)} мин` : `${Math.floor(h)} ч${Math.round((h % 1) * 60) ? " " + Math.round((h % 1) * 60) + " мин" : ""}`;
        const note = tr ? `<div class="slot-travel">🚆 Машина в г. <b>${safe(tr.city)}</b>, а ты в г. ${safe(tr.from || "")}. Как можно добраться:
                <div class="slot-ways">${(tr.options || []).map(o => `
                    <div class="slot-way ${o.fastest ? "fast" : ""}">
                        <span class="sw-ic">${o.icon}</span>
                        <span class="sw-t"><b>${safe(o.title)}</b>${o.fastest ? `<i class="sw-b f">⚡ быстрее всего</i>` : ""}${o.cheapest ? `<i class="sw-b c">💰 дешевле всего</i>` : ""}
                            <small>${o.hours != null ? `в пути ${hrs(o.hours)} · ` : ""}${o.depart_label && !o.car && !o.ticket ? `рейс ${safe(o.depart_label)} · ` : ""}приедешь ${safe(o.arrive_label)}</small></span>
                        <span class="sw-p">${o.ticket ? "куплен" : (o.car ? "⛽ ≈ " : "≈ ") + money(o.price)}</span>
                    </div>`).join("")}</div>
                <small>Время осмотра — не раньше, чем успеешь самым быстрым способом. Билет покупаешь сам, когда решишь, чем ехать. Опоздаешь больше чем на час — осмотр отменят.</small></div>` : "";

        body.innerHTML = note + `
            <div class="slot-grid">
                ${result.slots.map(slot => `
                    <button class="slot-button" onclick="bookSlot('${kind}', ${Number(targetId)}, '${safe(slot.at)}')">
                        <strong>${safe(slot.label)}</strong>
                        <span>через ${slot.real_minutes < 1 ? "<1" : Math.round(slot.real_minutes)} мин</span>
                    </button>
                `).join("")}
            </div>
            <p class="muted small">1 минута в реальности = 1 час в игре. Осмотры проходят с 9:00 до 20:00.</p>
        `;
    } catch (error) {
        body.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}

function closeSheet() {
    document.getElementById("sheet").classList.add("hidden");
}

async function bookSlot(kind, targetId, at) {
    try {
        const result = await api("/api/appointments", {
            method: "POST",
            body: JSON.stringify({ kind, target_id: targetId, at })
        });

        closeSheet();
        toast(`Осмотр назначен на ${result.appointment.label}`, "success");
        haptic("success");

        await loadAppointments();

        if (kind === "buy") openSellerChat(targetId);
        else openBuyerChat(targetId);
    } catch (error) {
        toast(error.message, "error");
    }
}

// ---------- Окно осмотра ----------

const inspection = {
    open: false,
    item: null,
    price: 0,
    running: false,
    paint: null,
    paintMeasured: {},
    scan: null,
    scanned: {}
};

function setInspectionPrice(price) {
    inspection.price = Number(price || 0);

    document.getElementById("insp-price").textContent = money(inspection.price);
    document.getElementById("insp-accept").textContent =
        inspection.item.kind === "sell"
            ? `Продать за ${money(inspection.price)}`
            : `Купить за ${money(inspection.price)}`;
}

function inspectionSay(text, who = "them") {
    const log = document.getElementById("insp-dialog");
    const name = inspection.item.person || "";

    log.insertAdjacentHTML("beforeend", messageHTML(
        { sender: who === "me" ? "player" : "ai", message: text, created_at: new Date().toISOString() },
        name
    ));
    log.scrollTop = log.scrollHeight;
}

function openInspection(item, opts = {}) {
    // Приехали на осмотр: сначала заставка на карте города, потом — сам осмотр.
    if (!opts.noRide && window.Ride && Ride.should(item)) {
        Ride.play(item).then(result => {
            if (result === "go") openInspection(item, { noRide: true, autoStart: true, noCine: true });
            else if (result === "meet") cinematicInspection(item);
        });
        return;
    }
    inspection.open = true;
    inspection.item = item;
    inspection.running = false;

    const modal = document.getElementById("inspection");
    const isSell = item.kind === "sell";

    document.getElementById("insp-title").textContent = isSell ? "Осмотр покупателем" : "Осмотр у продавца";
    const shot = opts.pre && opts.pre.shot;
    modal.classList.toggle("cine", !!shot);
    document.getElementById("insp-car").innerHTML = shot
        ? `<div class="insp-hero">
               <img src="${shot}" alt="">
               <div class="insp-hero-info">
                   <div><h3>${safe(item.car?.name || "")}</h3><p>${safe(item.car?.year || "")} год · ${km(item.car?.mileage)}</p></div>
                   <div class="insp-hero-who">${avatarHTML(item.person)}<span>${safe(item.person || "")}<small>${isSell ? "покупатель" : "продавец"}</small></span></div>
               </div>
           </div>`
        : `
        ${carImageHTML(item.car || {}, "small")}
        <div class="insp-car-row">
            <div>
                <h3>${safe(item.car?.name || "")}</h3>
                <p class="muted small">${safe(item.car?.year || "")} год · ${km(item.car?.mileage)}</p>
            </div>
            <div class="insp-person">${avatarHTML(item.person)}<span>${safe(item.person || "")}</span></div>
        </div>
    `;

    const startBtn = document.querySelector("#insp-start-block .primary-button");
    if (startBtn) { startBtn.disabled = false; startBtn.textContent = "🔍 Начать осмотр"; }
    document.getElementById("insp-intro").innerHTML = awayFrom(item) && item.status !== "inspecting"
        ? `<div class="insp-away">
               <div class="insp-away-ic">🚆</div>
               <b>Осмотр в городе ${safe(item.city)}</b>
               <p>Чтобы начать осмотр, приезжай в <strong>${safe(item.city)}</strong>${item.status === "scheduled" ? ` к ${safe(item.label)}` : ""}.
                  ${isSell ? "Покупатель" : "Продавец"} ждёт до <strong>${safe(item.deadline)}</strong> — опоздаешь больше чем на час, осмотр отменят.</p>
               <small>Сейчас ты в городе ${safe(item.player_city || "")}.</small>
               <button class="primary-button full" onclick="closeInspection(); World.tickets('${safe(item.city)}')">🎟️ Как добраться в ${safe(item.city)}</button>
           </div>`
        : isSell
        ? `<p><strong>${safe(item.person)}</strong> приехал посмотреть машину. Покажи ему автомобиль — он проверит все узлы и вынесет вердикт.</p>`
        : `<p>Ты приехал к продавцу <strong>${safe(item.person)}</strong>. Проверь машину по всем узлам перед покупкой.</p>`;

    document.getElementById("insp-stages").innerHTML = "";
    document.getElementById("insp-stages").classList.remove("tiles");
    document.getElementById("insp-verdict").innerHTML = "";
    ["stages", "tools", "chat"].forEach(k => document.getElementById(`insp-sec-${k}`).classList.add("hidden"));
    document.getElementById("insp-tools").innerHTML = "";
    document.getElementById("insp-progress-fill").style.width = "0%";
    document.getElementById("insp-progress-text").textContent = "0%";
    document.getElementById("insp-dialog").innerHTML = "";

    document.getElementById("insp-start-block").classList.remove("hidden");
    document.getElementById("insp-progress-block").classList.add("hidden");
    document.getElementById("insp-deal-block").classList.add("hidden");
    document.getElementById("insp-closed-block").classList.add("hidden");
    if (window.Exchange) Exchange.resetInspection();

    if (awayFrom(item) && item.status !== "inspecting" && startBtn) {
        startBtn.disabled = true;
        startBtn.textContent = `🔒 Осмотр начнётся в г. ${item.city}`;
    }
    modal.classList.remove("hidden");
    document.body.classList.add("locked");

    // Повторное открытие после осмотра — сразу к торгу; после 3D-осмотра — сразу итоги.
    if (opts.pre) startInspection(true, { pre: opts.pre });
    else if (item.status === "inspecting") startInspection(true);
    else if (opts.autoStart) startInspection(false, { noCine: opts.noCine });
}

// Осмотр в 3D: встреча и рукопожатие (после поездки), потом капот, подвеска, толщиномер,
// сканер в салоне и запуск мотора; итоги — в обычном окне осмотра. Механика та же.
async function cinematicInspection(item, quick = false) {
    let out;
    try {
        out = await Meet3D.run(item, {
            quick,
            begin: () => api(`/api/appointments/${item.id}/inspect`, { method: "POST" })
        });
    } catch (error) {
        console.warn("3D-осмотр не запустился:", error);
        Meet3D.close();
        if (quick && inspection.open) return startInspection(false, { noCine: true });
        return openInspection(item, { noRide: true, autoStart: true, noCine: true });
    }

    if (!out || out.later) { loadAppointments(); return; }
    if (out.error) {
        toast(out.error, "error");
        loadAppointments();
        return;
    }

    openInspection(item, { noRide: true, pre: out });
    Meet3D.close(true);
}

function closeInspection() {
    if (inspection.running) return;

    inspection.open = false;
    document.getElementById("inspection").classList.add("hidden");
    document.body.classList.remove("locked");
    loadAppointments();

    if (currentScreen === "chat" && currentCarId) openSellerChat(currentCarId);
    if (currentScreen === "buyerChat" && currentBuyerChatId) openBuyerChat(currentBuyerChatId);
}

function stageRowHTML(stage, state) {
    const icon = state === "pending"
        ? `<span class="stage-spinner"></span>`
        : state === "wait" ? "⏳" : stage.ok ? "✅" : "⚠️";

    return `
        <div class="stage-row ${state === "done" ? (stage.ok ? "ok" : "bad") : state}" id="stage-${stage.key}">
            <span class="stage-icon">${stage.icon}</span>
            <div class="stage-body">
                <div class="stage-title">${safe(stage.title)}</div>
                <div class="stage-note">${state === "done" ? safe(stage.note) : state === "pending" ? "Проверяем..." : "Ожидает"}</div>
            </div>
            <span class="stage-status">${icon}</span>
        </div>
    `;
}

async function startInspection(skipAnimation = false, opts = {}) {
    if (inspection.running) return;

    const item = inspection.item;

    // Новый осмотр — в 3D-сцене (если устройство тянет WebGL).
    if (!skipAnimation && !opts.pre && !opts.noCine && window.Meet3D && Meet3D.supported() && !awayFrom(item)) {
        cinematicInspection(item, true);
        return;
    }

    inspection.running = true;

    document.getElementById("insp-start-block").classList.add("hidden");
    document.getElementById("insp-progress-block").classList.remove("hidden");

    try {
        const result = opts.pre ? opts.pre.result : await api(`/api/appointments/${item.id}/inspect`, { method: "POST" });
        const stages = result.stages || [];
        const list = document.getElementById("insp-stages");
        const fill = document.getElementById("insp-progress-fill");
        const text = document.getElementById("insp-progress-text");

        list.innerHTML = stages.map(stage => stageRowHTML(stage, skipAnimation ? "done" : "wait")).join("");

        if (!skipAnimation) {
            for (let index = 0; index < stages.length; index++) {
                const stage = stages[index];
                document.getElementById(`stage-${stage.key}`).outerHTML = stageRowHTML(stage, "pending");
                await new Promise(resolve => setTimeout(resolve, 900 + Math.random() * 700));
                document.getElementById(`stage-${stage.key}`).outerHTML = stageRowHTML(stage, "done");

                const percent = Math.round((index + 1) / stages.length * 100);
                fill.style.width = `${percent}%`;
                text.textContent = `${percent}%`;

                if (!stage.ok) haptic("warning");
            }
        } else {
            fill.style.width = "100%";
            text.textContent = "100%";
        }

        renderInspectionTools(item, result);

        const problems = stages.filter(stage => !stage.ok && stage.key !== "drive").length;
        const fine = stages.filter(stage => stage.ok).length;
        document.getElementById("insp-verdict").innerHTML = `
            <div class="verdict ${problems ? "bad" : "good"}">
                <span class="verdict-ic">${problems ? "⚠️" : "✅"}</span>
                <div>
                    <b>${problems ? `Найдено проблем: ${(result.defects || []).length}` : "Серьёзных проблем не найдено"}</b>
                    <small>${fine} из ${stages.length} узлов в порядке</small>
                </div>
            </div>`;
        // итоги: плитки узлов, свои инструменты, разговор
        list.classList.add("tiles");
        document.getElementById("insp-sec-stages").classList.remove("hidden");
        document.getElementById("insp-sec-tools").classList.toggle("hidden", !document.getElementById("insp-tools").innerHTML.trim());
        const chatSec = document.getElementById("insp-sec-chat");
        chatSec.textContent = item.kind === "sell" ? "💬 Разговор с покупателем" : "💬 Разговор с продавцом";
        chatSec.classList.remove("hidden");

        if (result.message) inspectionSay(result.message);

        // Обмен: продавец в ответ осматривает машину игрока.
        const swap = item.kind === "buy" && result.exchange && window.Exchange ? await Exchange.inspectMine(result) : null;

        if (result.finished) {
            document.getElementById("insp-closed-text").textContent =
                item.kind === "sell" ? "Покупатель отказался от покупки и уехал." : "Осмотр завершён.";
            document.getElementById("insp-closed-block").classList.remove("hidden");
            haptic("error");
            return;
        }

        setInspectionPrice(result.price);
        document.getElementById("insp-offer-input").value = "";
        document.getElementById("insp-price-label").textContent =
            item.kind === "sell" ? "Предложение покупателя" : "Цена продавца";
        document.getElementById("insp-decline").textContent =
            item.kind === "sell" ? "Не продавать" : "Уехать без покупки";
        if (swap) Exchange.dealBlock(swap);
        document.getElementById("insp-deal-block").classList.remove("hidden");
    } catch (error) {
        toast(error.message, "error");
        document.getElementById("insp-start-block").classList.remove("hidden");
        document.getElementById("insp-progress-block").classList.add("hidden");
    } finally {
        inspection.running = false;
    }
}

let inspSending = false;

async function inspectionBargain() {
    const input = document.getElementById("insp-offer-input");
    const raw = String(input.value).trim();
    if (!raw || inspSending) return;
    if (inspection.exchange && window.Exchange && Exchange.parse(raw) !== null) { Exchange.bargain(raw); return; }

    // Просто число — это цена. Любой другой текст — разговор с человеком.
    const onlyPrice = /^[\d\s.,]+(к|тыс\.?|₽|р\.?|руб\.?)?$/i.test(raw);
    if (!onlyPrice) return inspectionTalk(raw);

    let price = Number(raw.replace(/[^\d]/g, ""));
    if (/к|тыс/i.test(raw)) price *= 1000;
    if (!price) return;

    const item = inspection.item;
    inspectionSay(
        item.kind === "sell" ? `Отдам за ${money(price)}` : `Отдадите за ${money(price)}?`,
        "me"
    );
    input.value = "";

    try {
        const result = await api(`/api/appointments/${item.id}/bargain`, {
            method: "POST",
            body: JSON.stringify({ price })
        });

        inspectionSay(result.reply);
        setInspectionPrice(result.price);

        if (result.accepted) haptic("success");

        if (result.finished) {
            document.getElementById("insp-deal-block").classList.add("hidden");
            document.getElementById("insp-closed-text").textContent = "Покупатель уехал. Сделка не состоялась.";
            document.getElementById("insp-closed-block").classList.remove("hidden");
            haptic("error");
        }
    } catch (error) {
        toast(error.message, "error");
    }
}

async function inspectionTalk(text) {
    const item = inspection.item;
    const input = document.getElementById("insp-offer-input");
    inspSending = true;
    input.value = "";
    inspectionSay(text, "me");
    try {
        const url = item.kind === "sell" ? `/api/buyer-chat/${item.chat_id}` : `/api/chat/${item.car_id}`;
        const result = await api(url, { method: "POST", body: JSON.stringify({ message: text }) });
        if ((result.disclosed_now || []).length) {
            document.getElementById("insp-dialog").insertAdjacentHTML("beforeend",
                messageHTML({ sender: "system", message: "📝 Покупатель запомнил: " + result.disclosed_now.map(d => d.toLowerCase()).join(", ") }, ""));
        }
        inspectionSay(result.reply);
        const price = item.kind === "sell" ? result.offer : (result.price || result.current_price);
        if (inspection.exchange && window.Exchange) {
            // Обмен: в окне — доплата, а не цена его машины.
            if (result.surcharge !== undefined) Exchange.sync({ price: result.price, appraisal: result.appraisal, surcharge: result.surcharge });
        } else if (price) setInspectionPrice(price);
        if (result.decision === "accepted") haptic("success");
        if (item.kind === "sell" && result.status && result.status !== "active") {
            document.getElementById("insp-deal-block").classList.add("hidden");
            document.getElementById("insp-closed-text").textContent = "Покупатель уехал. Сделка не состоялась.";
            document.getElementById("insp-closed-block").classList.remove("hidden");
            haptic("error");
        }
    } catch (error) {
        toast(error.message, "error");
    } finally {
        inspSending = false;
    }
}

async function inspectionAccept() {
    if (inspection.exchange && window.Exchange) return Exchange.accept();
    const item = inspection.item;
    const question = item.kind === "sell"
        ? `Продать ${item.car?.name || "машину"} за ${money(inspection.price)}?`
        : `Купить ${item.car?.name || "машину"} за ${money(inspection.price)}?`;

    if (!(await askConfirm(question))) return;

    try {
        const result = await api(`/api/appointments/${item.id}/accept`, { method: "POST" });

        haptic("success");
        document.getElementById("insp-deal-block").classList.add("hidden");
        document.getElementById("insp-closed-text").textContent = result.message || "Сделка завершена!";
        document.getElementById("insp-closed-block").classList.remove("hidden");
        if (result.museum != null && window.Empire && !window.LegendFX) setTimeout(() => Empire.preloadMuseum().then(() => Empire.legend(result.museum)), 1400);
        if (result.review_seller && window.Rating) Rating.askReview(result.review_seller);
        if (window.War) War.onDeal(result.war);

        await loadState().catch(() => {});
        refreshUnreadCounts();
    } catch (error) {
        toast(error.message, "error");
    }
}

async function inspectionDecline() {
    const item = inspection.item;
    const question = item.kind === "sell"
        ? "Отказаться от сделки? Покупатель уедет."
        : "Уехать без покупки? Позже машину можно будет купить из чата.";

    if (!(await askConfirm(question))) return;

    try {
        await api(`/api/appointments/${item.id}/decline`, { method: "POST" });
        inspection.running = false;
        closeInspection();
    } catch (error) {
        toast(error.message, "error");
    }
}


// --------------------------------------------------
// МАГАЗИН
// --------------------------------------------------

let shopTab = "tools";
let shopData = null;
let shopCls = null;          // для машин какой цены показаны запчасти; null — сервер выберет по гаражу

function focusPart(id) {
    const card = document.getElementById(`part-${id}`);
    if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.remove("pulse");
    void card.offsetWidth;
    card.classList.add("pulse");
}

function setShopTab(tab) {
    shopTab = tab;
    document.querySelectorAll(".shop-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
    renderShop();
}

async function loadShop() {
    const container = document.getElementById("shop-list");

    if (!container) return;

    if (!shopData) container.innerHTML = "<p class='muted'>Загружаем товары...</p>";

    try {
        shopData = await api("/api/shop" + (shopCls == null ? "" : `?cls=${Number(shopCls)}`));
        document.getElementById("shop-balance").textContent = money(shopData.balance);
        renderShop();
    } catch (error) {
        container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}

function renderShop() {
    const container = document.getElementById("shop-list");
    if (!container || !shopData) return;

    if (shopTab === "parts") {
        const parts = shopData.parts || [];
        const byId = Object.fromEntries(parts.map(p => [p.id, p]));
        let need = "";

        if (shopNeed && shopNeed.cls !== shopData.cls) {
            // переключились на другую машину — список мастерской остаётся под рукой
            need = `<div class="need-card"><div class="need-head">
                <div><small>🔧 Список из мастерской</small><b>${safe(shopNeed.carName)}</b></div>
                <button class="need-back" onclick="setShopClass(${Number(shopNeed.cls)})">Показать ›</button></div></div>`;
        } else if (shopNeed) {
            const rows = Object.entries(shopNeed.parts).map(([id, n]) => {
                const p = byId[id];
                if (!p) return "";
                const have = Math.min(p.qty, n);
                const ok = have >= n;
                return `
                    <div class="need-row ${ok ? "ok" : ""}" onclick="focusPart('${safe(id)}')">
                        <span class="need-icon">${p.icon}</span>
                        <span class="need-title">${safe(p.title)}<small>${have}/${n} на складе</small></span>
                        ${ok ? `<span class="need-ok">✓</span>`
                             : `<button class="primary-button small-button" onclick="event.stopPropagation(); buyTool('${safe(id)}', '${safe(p.title)}', ${Number(p.price)})">${money(p.price)}</button>`}
                    </div>`;
            }).join("");
            const allOk = Object.entries(shopNeed.parts).every(([id, n]) => (byId[id]?.qty || 0) >= n);
            const lack = neededParts();
            need = `
                <div class="need-card">
                    <div class="need-head">
                        <div><small>🔧 Список из мастерской</small><b>${safe(shopNeed.carName)}</b></div>
                        <button class="need-back" onclick="backToWorkshop()">${allOk ? "Всё есть — ставить ›" : "‹ В мастерскую"}</button>
                    </div>
                    ${rows}
                    ${lack.length > 1 ? `<button class="need-all" onclick="buyNeeded()">🛒 Купить всё · ${money(lack.reduce((sum, x) => sum + x.price, 0))}</button>` : ""}
                </div>`;
        }

        const cats = shopData.categories || [];
        container.innerHTML = need + shopClassHTML(shopData) + cats.map(cat => `
            <div class="part-cat">${safe(cat)}</div>
            <div class="part-grid">
                ${parts.filter(p => p.category === cat).map(p => `
                    <article class="part-card ${shopNeed?.parts[p.id] ? "needed" : ""}" id="part-${safe(p.id)}">
                        <div class="part-icon">${p.icon}</div>
                        <div class="part-name">${safe(p.title)}</div>
                        <div class="part-meta">
                            <strong>${money(p.price)}</strong>
                            ${p.qty ? `<span class="part-qty">×${Number(p.qty)}</span>` : ""}
                        </div>
                        <button class="part-buy" onclick="buyTool('${safe(p.id)}', '${safe(p.title)}', ${Number(p.price)})">Купить</button>
                        ${p.qty ? `<button class="part-back" onclick="returnPart('${safe(p.id)}', '${safe(p.title)}', ${Number(p.back)})">Вернуть · +${money(p.back)}</button>` : ""}
                    </article>
                `).join("")}
            </div>
        `).join("");

        const chips = container.querySelector(".pc-chips"), on = chips?.querySelector(".on");
        if (on) chips.scrollLeft = on.offsetLeft - (chips.clientWidth - on.offsetWidth) / 2;

        if (shopNeed?.focus) {
            const focus = shopNeed.focus;
            shopNeed.focus = null;
            setTimeout(() => focusPart(focus), 350);
        }
        return;
    }

    if (shopTab === "paint") {
        container.innerHTML = paintShopHTML(shopData);
        if (toolNeed?.tool && !toolNeed.scrolled) {
            toolNeed.scrolled = true;
            setTimeout(() => document.getElementById("tl-" + toolNeed?.tool)?.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
        }
        return;
    }

    container.innerHTML = toolsShopHTML(shopData.items);
    if (toolNeed?.tool && !toolNeed.scrolled) {
        toolNeed.scrolled = true;
        setTimeout(() => document.getElementById("tl-" + toolNeed?.tool)?.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
    }
}

// Для какой машины детали: чем дороже машина, тем дороже деталь — и на машину другого класса она не встанет.
function shopClassHTML(d) {
    const list = d.classes || [];
    if (!list.length) return "";
    const cur = list.find(c => c.cls === d.cls) || list[0];
    const chip = c => `
        <button class="pc-chip ${c.cls === d.cls ? "on" : ""}" onclick="setShopClass(${Number(c.cls)})">
            <b>${c.cars.length ? safe(c.cars[0]) + (c.cars.length + c.more > 1 ? ` +${c.cars.length + c.more - 1}` : "") : c.stock ? "Есть на складе" : "Любая машина"}</b>
            <small>${safe(c.label)}</small>
        </button>`;
    return `
        <div class="pc-box">
            <div class="pc-t">🚗 Для какой машины детали</div>
            <div class="pc-chips">${list.map(chip).join("")}</div>
            <p>Чем дороже машина, тем дороже детали. Эти подойдут машинам ${safe(cur.label)}.</p>
        </div>`;
}

function setShopClass(cls) {
    if (shopData && shopData.cls === cls) return;
    shopCls = cls;
    loadShop();
}

// Чего ещё не хватает из списка мастерской: по одной записи на каждую штуку.
function neededParts() {
    const byId = Object.fromEntries((shopData?.parts || []).map(p => [p.id, p]));
    return Object.entries(shopNeed?.parts || {}).flatMap(([id, n]) =>
        byId[id] ? Array(Math.max(0, n - byId[id].qty)).fill(byId[id]) : []);
}

let needBuying = false;
async function buyNeeded() {
    const lack = neededParts();
    if (!lack.length || needBuying) return;
    const sum = lack.reduce((a, x) => a + x.price, 0);
    if (!(await askConfirm(`Купить всё из списка за ${money(sum)}?`))) return;
    needBuying = true;
    try {
        for (const p of lack) await api("/api/shop/buy", { method: "POST", body: JSON.stringify({ item: p.id }) });
        toast("Все детали на складе — можно ставить", "success");
        haptic("success");
        try { window.Repair?.sfx?.coins(); } catch (e) {}
    } catch (error) {
        toast(error.message, "error");
    } finally {
        needBuying = false;
        loadShop();
        loadState().catch(() => {});
    }
}

async function returnPart(id, title, price) {
    if (!(await askConfirm(`Вернуть «${title}» в магазин за ${money(price)}? Это половина цены новой.`))) return;
    try {
        const result = await api("/api/shop/return", { method: "POST", body: JSON.stringify({ item: id }) });
        toast(result.message, "success");
        haptic("success");
        try { window.Repair?.sfx?.coins(); } catch (e) {}
        loadShop();
        loadState().catch(() => {});
    } catch (error) {
        toast(error.message, "error");
    }
}

const TOOL_ART = {
    defs: `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
        <linearGradient id="s-chromeV" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#666e77"/><stop offset=".28" stop-color="#f4f6f8"/><stop offset=".55" stop-color="#b9c0c7"/><stop offset="1" stop-color="#5a6169"/></linearGradient>
        <linearGradient id="s-chromeH" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#b8bec5"/><stop offset=".52" stop-color="#8f969e"/><stop offset="1" stop-color="#dfe3e7"/></linearGradient>
        <radialGradient id="s-head" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#fff"/><stop offset=".6" stop-color="#b6bcc3"/><stop offset="1" stop-color="#6b737c"/></radialGradient>
        <linearGradient id="s-red" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0534d"/><stop offset="1" stop-color="#a11d1d"/></linearGradient></defs></svg>`,
    ratchet: `<svg viewBox="0 0 300 92"><ellipse cx="160" cy="82" rx="130" ry="6" fill="rgba(0,0,0,.35)"/>
        <rect x="58" y="37" width="130" height="16" rx="8" fill="url(#s-chromeH)" stroke="#7d848c"/>
        <rect x="168" y="33" width="118" height="24" rx="12" fill="#1e2024"/><rect x="180" y="33" width="9" height="24" fill="#ff9f32"/>
        <rect x="168" y="33" width="118" height="7" rx="3.5" fill="rgba(255,255,255,.1)"/>
        <circle cx="44" cy="45" r="31" fill="url(#s-head)" stroke="#6b737c" stroke-width="1.5"/>
        <circle cx="44" cy="45" r="19" fill="none" stroke="rgba(0,0,0,.18)" stroke-width="2"/>
        <path d="M33,18 L55,18 L51,9 L37,9 Z" fill="#7b838b"/><rect x="38" y="39" width="12" height="12" fill="#5f666e"/></svg>`,
    jack: `<svg viewBox="0 0 300 130"><ellipse cx="150" cy="120" rx="132" ry="7" fill="rgba(0,0,0,.35)"/>
        <path d="M196,82 L100,40 L94,52 L190,94 Z" fill="url(#s-red)"/>
        <rect x="80" y="30" width="34" height="10" rx="3" fill="#2f3237"/><rect x="92" y="40" width="10" height="12" fill="#2f3237"/>
        <path d="M40,114 L252,114 L264,90 Q264,80 252,80 L62,80 Q42,82 38,98 Z" fill="url(#s-red)"/>
        <rect x="40" y="106" width="224" height="8" fill="rgba(0,0,0,.25)"/>
        <rect x="180" y="72" width="30" height="20" rx="6" fill="#a81b22"/>
        <circle cx="62" cy="116" r="10" fill="#17181b"/><circle cx="62" cy="116" r="3.5" fill="#a3aab2"/>
        <circle cx="238" cy="114" r="14" fill="#17181b"/><circle cx="238" cy="114" r="5" fill="#a3aab2"/>
        <path d="M254,86 L294,14" stroke="url(#s-chromeH)" stroke-width="8" stroke-linecap="round"/><path d="M284,32 L296,10" stroke="#1e2024" stroke-width="12" stroke-linecap="round"/>
        <text x="122" y="101" font-size="12" font-weight="900" fill="rgba(255,255,255,.85)">2T</text></svg>`,
    socket(size) {
        const deep = size === 16, w = 24 + size * 1.15, h = deep ? 70 : 50, x = 40 - w / 2, top = 84 - h, ry = w / 7, r1 = n => Math.round(n * 10) / 10;
        return `<svg viewBox="0 0 80 96"><ellipse cx="40" cy="89" rx="${r1(w / 2 + 5)}" ry="5" fill="rgba(0,0,0,.4)"/>
            <rect x="${r1(x)}" y="${top}" width="${r1(w)}" height="${h}" fill="url(#s-chromeV)"/>
            <ellipse cx="40" cy="${top + h}" rx="${r1(w / 2)}" ry="${r1(ry)}" fill="url(#s-chromeV)"/>
            <rect x="${r1(x)}" y="${top + h - 17}" width="${r1(w)}" height="9" fill="rgba(0,0,0,.14)"/>
            <ellipse cx="40" cy="${top}" rx="${r1(w / 2)}" ry="${r1(ry)}" fill="#e4e7ea" stroke="#8d949c"/>
            <ellipse cx="40" cy="${top}" rx="${r1(w / 2 * .7)}" ry="${r1(ry * .7)}" fill="#141619"/>
            ${deep ? `<ellipse cx="40" cy="${top + 2}" rx="${r1(w / 2 * .48)}" ry="${r1(ry * .42)}" fill="#b42525"/>` : ""}
            <text x="40" y="${top + h * .55}" text-anchor="middle" font-size="13" font-weight="900" fill="rgba(35,39,45,.6)">${size}</text></svg>`;
    }
};

function toolsShopHTML(items) {
    const by = Object.fromEntries(items.map(i => [i.id, i]));
    const f = toolNeed?.tool;
    const toolLv = gameState?.limits?.tools || {};
    const btn = it => it.owned ? `<span class="tl-have">✓ Есть</span>`
        : toolLv[it.id] && featureLevel() < toolLv[it.id]
            ? `<button class="tl-buy locked" onclick="showLocked(${Number(toolLv[it.id])}, '${safe(it.title)}')">🔒 ${Number(toolLv[it.id])} ур.</button>`
        : `<button class="tl-buy" onclick="buyTool('${safe(it.id)}', '${safe(it.title)}', ${Number(it.price)})">${money(it.price)}</button>`;
    const hero = (it, art) => it ? `
        <div class="tl-hero ${f === it.id ? "tl-focus" : ""}" id="tl-${safe(it.id)}">
            <div class="tl-art">${art}</div>
            <div class="tl-row"><div class="tl-txt"><b>${safe(it.title)}</b><span>${safe(it.description)}</span></div>${btn(it)}</div>
        </div>` : "";
    const need = f && by[f] ? `
        <div class="tl-need ${by[f].owned ? "ok" : ""}">
            <div><small>${by[f].owned ? "Куплено — можно чинить" : "Для ремонта не хватает"}</small><b>${safe(by[f].title)}</b></div>
            <button onclick="backToRepair()">${by[f].owned ? "К ремонту ›" : "‹ Назад"}</button>
        </div>` : "";
    const socks = items.filter(i => i.group === "socket");
    const diag = items.filter(i => i.group === "diag");
    const restore = items.filter(i => i.group === "restore");
    return TOOL_ART.defs + need + `
        <div class="tl-sec">Ключи и головки</div>
        ${hero(by.ratchet, TOOL_ART.ratchet)}
        <div class="tl-socks">${socks.map(s => `
            <div class="tl-sock ${f === s.id ? "tl-focus" : ""}" id="tl-${safe(s.id)}">
                ${TOOL_ART.socket(s.size)}<b>${s.size} мм</b><small>${safe(s.description)}</small>${btn(s)}
            </div>`).join("")}</div>
        <div class="tl-sec">Подъём</div>
        ${hero(by.jack, TOOL_ART.jack)}
        ${restore.length ? `<div class="tl-sec">Восстановление</div>
        <div class="tl-diag">${restore.map(d => `<div id="tl-${safe(d.id)}"><b>${d.icon} ${safe(d.title)}</b><small>${safe(d.description)}</small>${btn(d)}</div>`).join("")}</div>` : ""}
        <div class="tl-sec">Диагностика</div>
        <div class="tl-diag">${diag.map(d => `<div id="tl-${safe(d.id)}"><b>${d.icon} ${safe(d.title)}</b><small>${safe(d.description)}</small>${btn(d)}</div>`).join("")}</div>`;
}

const PAINT_ART = {
    sander: `<svg viewBox="0 0 300 92"><ellipse cx="150" cy="84" rx="110" ry="5" fill="rgba(0,0,0,.35)"/><rect x="118" y="20" width="110" height="34" rx="16" fill="#1f2228"/><rect x="200" y="24" width="10" height="26" fill="#ff9f32"/><rect x="118" y="20" width="110" height="9" rx="4" fill="rgba(255,255,255,.08)"/><ellipse cx="110" cy="62" rx="66" ry="16" fill="#17191d"/><ellipse cx="110" cy="58" rx="62" ry="14" fill="#c39a62"/><g fill="rgba(0,0,0,.35)"><ellipse cx="80" cy="58" rx="4" ry="1.6"/><ellipse cx="140" cy="58" rx="4" ry="1.6"/><ellipse cx="110" cy="52" rx="4" ry="1.6"/><ellipse cx="110" cy="64" rx="4" ry="1.6"/><ellipse cx="110" cy="58" rx="7" ry="2.6"/></g><rect x="96" y="30" width="34" height="28" rx="8" fill="#2a2e35"/><path d="M228,37 h40 q8,0 8,8 v2 q0,8 -8,8 h-40 z" fill="#2a2e35"/></svg>`,
    paint_gun: `<svg viewBox="0 0 300 92"><defs><linearGradient id="pgs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f6f8"/><stop offset=".5" stop-color="#b8bec5"/><stop offset="1" stop-color="#7d858e"/></linearGradient></defs><ellipse cx="160" cy="86" rx="90" ry="5" fill="rgba(0,0,0,.35)"/><path d="M130,6 h40 l-4,30 h-32 z" fill="rgba(220,230,240,.35)" stroke="#9aa3ad"/><path d="M134,14 h32 l-3,20 h-26 z" fill="#3c62c9" opacity=".8"/><rect x="100" y="34" width="110" height="20" rx="8" fill="url(#pgs)"/><rect x="86" y="38" width="20" height="12" rx="4" fill="#8d959e"/><circle cx="86" cy="44" r="9" fill="#b9c0c7" stroke="#6f777f"/><circle cx="86" cy="44" r="3" fill="#222"/><path d="M178,52 l14,32 q-8,6 -18,2 l-8,-34 z" fill="#23272e"/><path d="M160,54 q-6,14 4,18" stroke="#9aa2ab" stroke-width="4" fill="none"/></svg>`,
    polisher: `<svg viewBox="0 0 300 92"><ellipse cx="150" cy="86" rx="110" ry="5" fill="rgba(0,0,0,.35)"/><rect x="90" y="18" width="150" height="30" rx="14" fill="#1f2228"/><rect x="215" y="22" width="9" height="22" fill="#ff9f32"/><rect x="40" y="26" width="60" height="14" rx="7" fill="#2a2e35"/><rect x="112" y="44" width="30" height="16" fill="#2a2e35"/><ellipse cx="127" cy="72" rx="50" ry="12" fill="#f08a24"/><ellipse cx="127" cy="68" rx="50" ry="11" fill="#f7a14a"/></svg>`,
    ir_lamp: `<svg viewBox="0 0 300 92"><ellipse cx="150" cy="86" rx="80" ry="5" fill="rgba(0,0,0,.35)"/><rect x="146" y="44" width="8" height="40" fill="#555"/><rect x="110" y="80" width="80" height="6" rx="3" fill="#2a2e35"/><rect x="80" y="6" width="140" height="44" rx="10" fill="#262a31"/><rect x="92" y="14" width="116" height="7" rx="3.5" fill="#ff8a3a"/><rect x="92" y="25" width="116" height="7" rx="3.5" fill="#ff8a3a"/><rect x="92" y="36" width="116" height="7" rx="3.5" fill="#ff8a3a"/><rect x="80" y="6" width="140" height="44" rx="10" fill="none" stroke="rgba(255,140,60,.45)" stroke-width="6" opacity=".5"/></svg>`,
    spotter: `<svg viewBox="0 0 300 92"><ellipse cx="150" cy="86" rx="110" ry="5" fill="rgba(0,0,0,.35)"/><rect x="40" y="26" width="90" height="56" rx="8" fill="#2f63c9"/><rect x="50" y="36" width="40" height="14" rx="3" fill="#0d1a33"/><text x="70" y="47" font-size="10" fill="#7ee08f" text-anchor="middle" font-family="monospace">3.2kA</text><circle cx="110" cy="44" r="7" fill="#ffb028"/><path d="M130,60 q30,10 50,-8" stroke="#222" stroke-width="5" fill="none"/><path d="M178,44 l26,-6 l8,14 l-26,8 z" fill="#2f63c9"/><rect x="210" y="40" width="70" height="5" fill="#cfd4da"/><rect x="240" y="33" width="18" height="19" rx="3" fill="#ff9f32"/></svg>`
};
const SUP_DISC = c => `<svg viewBox="0 0 40 40" width="28" height="28"><circle cx="20" cy="20" r="17" fill="${c}"/><g fill="rgba(0,0,0,.35)"><circle cx="20" cy="9" r="1.8"/><circle cx="31" cy="20" r="1.8"/><circle cx="20" cy="31" r="1.8"/><circle cx="9" cy="20" r="1.8"/><circle cx="20" cy="20" r="3.4"/></g></svg>`;
const SUP_ICON = { "sup:p80": SUP_DISC("#9a6440"), "sup:p180": SUP_DISC("#c39a62"), "sup:p500": SUP_DISC("#a7afb6"), "sup:p1500": SUP_DISC("#5d646b") };

function paintShopHTML(data) {
    const items = (data.items || []).filter(i => i.group === "paint");
    const by = Object.fromEntries(items.map(i => [i.id, i]));
    const f = toolNeed?.tool;
    const btn = it => it.owned ? `<span class="tl-have">✓ Есть</span>`
        : `<button class="tl-buy" onclick="buyTool('${safe(it.id)}', '${safe(it.title)}', ${Number(it.price)})">${money(it.price)}</button>`;
    const back = toolNeed?.carId ? `
        <div class="tl-need ${f && by[f]?.owned ? "ok" : ""}">
            <div><small>${f && by[f] ? (by[f].owned ? "Куплено — можно красить" : "Для ремонта не хватает") : "Из мастерской"}</small><b>${safe(f && by[f] ? by[f].title : toolNeed.carName || "")}</b></div>
            <button onclick="backToRepair()">${f && by[f]?.owned ? "К ремонту ›" : "‹ В мастерскую"}</button>
        </div>` : "";
    const heroes = ["sander", "paint_gun", "polisher", "ir_lamp", "spotter"].filter(id => by[id]).map(id => `
        <div class="tl-hero ${f === id ? "tl-focus" : ""}" id="tl-${id}">
            <div class="tl-art">${PAINT_ART[id]}</div>
            <div class="tl-row"><div class="tl-txt"><b>${safe(by[id].title)}</b><span>${safe(by[id].description)}</span></div>${btn(by[id])}</div>
        </div>`).join("");
    const sup = (data.supplies || []).map(s => `
        <div class="tl-c" id="tl-${safe(s.id)}">
            <span class="ic">${SUP_ICON[s.id] || s.icon}</span><b>${safe(s.title)} ×${Number(s.pack)}</b><small>${safe(s.description)}</small>
            <span class="tl-qty ${s.qty <= 2 ? "low" : ""}">На складе: ${Number(s.qty)} шт</span>
            <button class="tl-buy" onclick="buyTool('${safe(s.id)}', '${safe(s.title)}', ${Number(s.price)})">${money(s.price)}</button>
        </div>`).join("");
    return back + `
        <div class="tl-sec">Инструмент для кузова и покраски</div>
        ${heroes}
        <div class="tl-sec">Расходники — тратятся на каждый ремонт</div>
        <div class="tl-grid">${sup}</div>
        <div class="tl-note">💡 Подкраска рыжика — около 3 000 ₽ расходников, а новая дверь — 22 000 ₽ и ещё покраска. Чем аккуратнее работа, тем дороже станет машина. А толщиномер покупателя покажет перекрас и шпаклёвку.</div>`;
}

async function buyTool(id, title, price) {
    const isPart = (shopData?.parts || []).some(p => p.id === id);
    if (price >= (isPart ? 300000 : 10000) && !(await askConfirm(`Купить «${title}» за ${money(price)}?`))) return;

    try {
        const result = await api("/api/shop/buy", {
            method: "POST",
            body: JSON.stringify({ item: id })
        });

        toast(result.message, "success");
        haptic("success");
        try { window.Repair?.sfx?.coins(); } catch (e) {}
        loadShop();
        loadState().catch(() => {});
    } catch (error) {
        toast(error.message, "error");
    }
}



// ---------- Диагностический сканер ----------

function scanToolHTML(item) {
    const scan = inspection.scan;
    const done = inspection.scanned[item.id];
    let body = `<p class="muted small">Подключи сканер к разъёму под рулём и проверь блоки управления.</p>`;

    if (done && scan) {
        const errors = scan.errors || [];
        body = errors.length
            ? `<p class="tool-summary bad">Найдено ошибок: ${errors.length}</p>
               <div class="scan-chips">${errors.map(error => `<span>${safe(error.code)}</span>`).join("")}</div>`
            : `<div class="scan-chips"><span class="okc">Ошибок не найдено</span></div>`;
        if (scan.mileage_rolled) body += `<p class="tool-summary bad">Пробег скручен: в блоке ${km(scan.ecu_mileage)}</p>`;
    }

    return `
        <div class="tool-title">🔌 Диагностика</div>
        ${body}
        <button class="primary-button full" onclick="openScanner()">${done ? "Открыть сканер ещё раз" : "🔌 Проверить ошибки"}</button>
    `;
}

function openScanner() {
    const item = inspection.item;
    if (!item || !inspection.scan || !window.Scanner) return;

    Scanner.open({
        carName: item.car?.name || "",
        scan: inspection.scan,
        onClose: finished => {
            if (finished) inspection.scanned[item.id] = true;
            const block = document.getElementById("scan-tool-block");
            if (block) block.innerHTML = scanToolHTML(item);
        }
    });
}

// ---------- 3D-осмотр кузова толщиномером ----------

function paintToolHTML(item) {
    const measured = inspection.paintMeasured[item.id] || {};
    const keys = Object.keys(measured);
    const total = (inspection.paint || []).length;
    const bad = keys.filter(key => measured[key] >= 180);
    const chips = keys.map(key => {
        const value = measured[key];
        const cls = value >= 500 ? "bad" : value >= 180 ? "warn" : "";
        return `<span class="${cls}">${safe(PAINT_SHORT[key] || key)} · ${value}</span>`;
    }).join("");

    return `
        <div class="tool-title">🧲 Толщиномер</div>
        <p class="muted small">${keys.length
            ? `Проверено деталей: ${keys.length} из ${total}`
            : "Приложи толщиномер к каждой детали и узнай, что красили."}</p>
        ${chips ? `<div class="paint-measured">${chips}</div>` : ""}
        ${keys.length ? `<p class="tool-summary ${bad.length ? "bad" : "good"}">${bad.length
            ? `Крашено деталей: ${bad.length}`
            : "Пока вся краска родная"}</p>` : ""}
        <button class="primary-button full" onclick="openPaint3D()">${keys.length ? "Продолжить замеры" : "🔍 Замерить кузов"}</button>
    `;
}

function openPaint3D() {
    const item = inspection.item;
    if (!item || !inspection.paint || !window.Inspect3D) return;

    const values = {};
    inspection.paint.forEach(panel => { values[panel.key] = Number(panel.value); });

    Inspect3D.open({
        car: item.car,
        title: item.car?.name || "Осмотр кузова",
        values,
        measured: inspection.paintMeasured[item.id] || (inspection.paintMeasured[item.id] = {}),
        onClose: () => {
            const block = document.getElementById("paint-tool-block");
            if (block) block.innerHTML = paintToolHTML(item);
        }
    });
}

// ---------- Инструменты на осмотре ----------

const PAINT_STATE = {
    factory: { label: "Родная краска", cls: "paint-ok" },
    repaint: { label: "Перекрас", cls: "paint-warn" },
    putty: { label: "Шпаклёвка", cls: "paint-bad" }
};

const PAINT_SHORT = {
    fl_fender: "ПЛ крыло", hood: "Капот", fr_fender: "ПП крыло",
    fl_door: "ПЛ дверь", roof: "Крыша", fr_door: "ПП дверь",
    rl_door: "ЗЛ дверь", trunk: "Багажник", rr_door: "ЗП дверь",
    rl_fender: "ЗЛ крыло", rr_fender: "ЗП крыло",
    fbumper: "Пер. бампер", rbumper: "Зад. бампер"
};

function paintCellHTML(panel) {
    if (!panel) return `<div class="paint-cell empty"></div>`;

    const state = PAINT_STATE[panel.state] || PAINT_STATE.factory;

    return `
        <div class="paint-cell ${state.cls}" style="grid-area:${panel.key}">
            <span>${safe(PAINT_SHORT[panel.key] || panel.title)}</span>
            <strong>${Number(panel.value)} мкм</strong>
        </div>
    `;
}

function renderInspectionTools(item, result) {
    const container = document.getElementById("insp-tools");

    if (!container || item.kind !== "buy") return;

    const tools = result.tools || [];
    let html = "";

    if (result.paint) {
        inspection.paint = result.paint;
        if (!inspection.paintMeasured[item.id]) inspection.paintMeasured[item.id] = {};
        html += `<div class="tool-block" id="paint-tool-block">${paintToolHTML(item)}</div>`;
    } else if (!tools.includes("thickness")) {
        html += `
            <div class="tool-block locked">
                <div class="tool-title">🧲 Толщиномер</div>
                <p class="muted small">Без толщиномера не узнать, красили ли кузов. Купи его в приложении «Магазин».</p>
            </div>
        `;
    }

    if (result.volt) {
        html += `
            <div class="tool-block">
                <div class="tool-title">📟 Мультиметр</div>
                <div class="volt-rows">${result.volt.map(r => `
                    <div class="volt-row ${safe(r.state)}"><span>${safe(r.title)}</span><b>${safe(r.value)}</b><small>${safe(r.note)}</small></div>`).join("")}</div>
            </div>`;
    } else if (!tools.includes("multimeter")) {
        html += `
            <div class="tool-block locked">
                <div class="tool-title">📟 Мультиметр</div>
                <p class="muted small">Без мультиметра не понять, что с электрикой: сажает ли что-то аккумулятор и заряжает ли генератор. Купи его в приложении «Магазин».</p>
            </div>
        `;
    }

    if (result.scan) {
        inspection.scan = result.scan;
        html += `<div class="tool-block" id="scan-tool-block">${scanToolHTML(item)}</div>`;
    } else if (!tools.includes("scanner")) {
        html += `
            <div class="tool-block locked">
                <div class="tool-title">🔌 Диагностика</div>
                <p class="muted small">Без сканера видно только горящий Check Engine — что именно сломано в двигателе или коробке, не узнать. Реальный пробег тоже не проверить. Купи сканер в приложении «Магазин».</p>
            </div>
        `;
    }

    container.innerHTML = html;
}


// --------------------------------------------------
// СОН: ПРОПУСТИТЬ НОЧЬ
// --------------------------------------------------

function isNight(date = gameNowDate()) {
    const hour = Number(fmtGame(date, { hour: "numeric", hour12: false }));
    return hour >= 21 || hour < 7;
}

function updateSleepWidget(now) {
    const widget = document.getElementById("sleep-widget");

    if (!widget || !gameClock) return;

    const night = isNight(now);
    widget.classList.toggle("hidden", !night);

    if (night) {
        const next = appointments.find(item => item.status === "scheduled");
        document.getElementById("sleep-hint").textContent = next
            ? `Осмотр ${next.label} — проснёшься прямо к нему`
            : "Проснёшься в 8:00 утра";
    }
}

let sleeping = false;

async function goToSleep() {
    if (sleeping) return;

    if (!isNight()) {
        toast("Спать можно только ночью — с 21:00 до 7:00", "error");
        return;
    }

    // Сон — перемотка времени, а она платная
    try {
        const q = await api("/api/skip/quote?kind=sleep");
        if (q.price > q.balance) { toast(`Не хватает денег на сон: перемотка ${q.hours} ч стоит ${money(q.price)}`, "error", 4500); return; }
        if (!(await askConfirm(`Поспать до утра (${q.hours} ч)? Перемотка времени стоит ${money(q.price)}.`))) return;
    } catch (error) { toast(error.message, "error"); return; }

    sleeping = true;

    const overlay = document.getElementById("sleep-overlay");
    const clock = document.getElementById("sleep-clock");
    const text = document.getElementById("sleep-text");
    const from = gameNowDate().getTime();

    text.textContent = "Спим... 😴";
    overlay.classList.remove("hidden", "waking");

    try {
        const result = await api("/api/sleep", { method: "POST" });
        const to = new Date(result.game_now).getTime();
        const started = Date.now();
        const duration = 2200;

        await new Promise(resolve => {
            const tick = () => {
                const k = Math.min(1, (Date.now() - started) / duration);
                const eased = 1 - Math.pow(1 - k, 3);
                clock.textContent = fmtGame(new Date(from + (to - from) * eased), { hour: "2-digit", minute: "2-digit" });

                if (k < 1) requestAnimationFrame(tick);
                else resolve();
            };
            tick();
        });

        syncClock(result);
        text.textContent = result.reason === "appointment" ? "Подъём! Пора на осмотр 🚗" : "Доброе утро! ☀️";
        haptic("success");

        await new Promise(resolve => setTimeout(resolve, 1100));
        overlay.classList.add("waking");
        await new Promise(resolve => setTimeout(resolve, 450));
        overlay.classList.add("hidden");

        promptedArrivals.clear();
        await sendHeartbeat();
        loadState().catch(() => {});
    } catch (error) {
        overlay.classList.add("hidden");
        toast(error.message, "error");
    } finally {
        sleeping = false;
    }
}


// --------------------------------------------------
// МАСТЕРСКАЯ
// --------------------------------------------------

async function loadWorkshop() {
    const container = document.getElementById("workshop-list");
    if (!container) return;
    container.innerHTML = "<p class='muted'>Открываем ворота...</p>";

    try {
        const state = await api("/api/state");
        const cars = state.garage || [];

        api("/api/storage").then(d => {
            const el = document.getElementById("ws-tab-count");
            const n = (d.items || []).length;
            if (el) el.textContent = n ? String(n) : "";
        }).catch(() => {});

        if (!cars.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">🔧</div>
                    <h3>Загнать нечего</h3>
                    <p>Купи машину — и в мастерской увидишь все её косяки.</p>
                    <button class="primary-button" onclick="openMarket()">На авторынок</button>
                </div>`;
            return;
        }

        let banner = "";
        if (state.world?.home_city && window.World) {
            const wd = await World.load().catch(() => null);
            const c = wd && wd.cities.find(x => x.name === wd.city);
            if (c && !c.workshop) banner = `<div class="ws-banner">🔧 В городе ${safe(c.name)} у тебя нет мастерской.<button class="primary-button small-button" onclick="showScreen('map'); setTimeout(() => World.place('workshop'), 300)">Открыть — ${money(c.workshop_price)}</button></div>`;
            else if (c && wd.place !== "workshop") banner = `<div class="ws-banner">📍 Ты сейчас не в мастерской — ремонт только там.<button class="primary-button small-button" onclick="showScreen('map'); setTimeout(() => World.place('workshop'), 300)">Доехать</button></div>`;
        }
        const SPOT = { garage: "🅿️ в гараже", workshop: "🔧 в мастерской", home: "🏠 у дома", station: "🚉 у вокзала", auction: "🔨 у аукциона" };
        const worldOn = !!state.world?.home_city;
        const here = state.world?.city;
        const inWs = car => !worldOn || (car.spot || "garage") === "workshop";
        // сначала те, что уже стоят в мастерской
        cars.sort((a, b) => inWs(b) - inWs(a));
        container.innerHTML = banner + cars.map(car => `
            <article class="car-card${inWs(car) ? "" : " ws-away"}">
                ${carImageHTML(car, "small")}
                <div class="car-card-top">
                    <div>
                        <h3>${safe(car.name)}</h3>
                        <p>${safe(car.year)} год · ${km(car.mileage)}${car.city && worldOn ? ` · 📍 ${safe(car.city)}` : ""}</p>
                        ${worldOn && !car.on_tow && car.city === here ? `<span class="ws-spot ${inWs(car) ? "in" : ""}">${SPOT[car.spot || "garage"] || "🅿️ в гараже"}</span>` : ""}
                    </div>
                </div>
                ${inWs(car) ? `<button class="primary-button full" onclick="openWorkshopCar(${Number(car.id)})">🔧 Загнать на подъёмник</button>`
                    : car.city === here && !car.on_tow
                    ? `<button class="secondary-button full" onclick="World.load().then(() => World.fetchCar(${Number(car.id)}, 'workshop'))">🚗 Перегнать в мастерскую</button>`
                    : `<button class="secondary-button full" disabled>${car.on_tow ? "🚛 Едет на эвакуаторе" : `📍 Машина в городе ${safe(car.city || "")}`}</button>`}
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}

let workshopCar = null;
const workshopDiagnosed = new Set(JSON.parse((() => { try { return localStorage.getItem("ws-diag") || "[]"; } catch (e) { return "[]"; } })()));
const DIAG_STEPS = ["Кузов и ЛКП", "Двигатель", "Коробка передач", "Ходовая", "Оптика и стёкла"];

function workshopJobs(car) {
    return (car.groups || []).flatMap(g => g.jobs);
}

function workshopListHTML(car) {
    const value = "";

    if (!workshopDiagnosed.has(car.id)) {
        return value + `
            <div class="ws-diag" id="ws-diag">
                <div class="ws-diag-icon">🔍</div>
                <div class="ws-diag-text"><b>Диагностика</b><span>Механики проверят машину и составят список запчастей</span></div>
                <button class="ws-diag-btn" onclick="runWorkshopDiag()">Начать</button>
            </div>` + bodySectionHTML(car);
    }

    const jobs = workshopJobs(car).filter(j => !j.blind);
    const left = jobs.filter(j => !j.done);
    const missing = left.filter(j => !j.qty);
    const ready = left.filter(j => j.qty);
    const sum = missing.reduce((s, j) => s + (j.price || 0), 0);
    const blindLeft = (car.groups || []).some(g => g.blind);

    const summary = !left.length && !blindLeft && !(car.groups || []).some(g => !g.fixable)
        ? `<div class="ws-ok">✅ Машина полностью исправна</div>`
        : !left.length && blindLeft ? ""
        : `<div class="ws-summary">
               <div><b>${left.length}</b><small>нужно<br>запчастей</small></div>
               <div><b class="g">${ready.length}</b><small>есть<br>на складе</small></div>
               <div><b class="r">${missing.length}</b><small>купить<br>в магазине</small></div>
           </div>
           ${missing.length ? `<button class="ws-shop-all" onclick="goPartsShop()">🛒 Купить недостающее · ${money(sum)}</button>` : ""}`;

    const groups = (car.groups || []).map(g => {
        if (!g.fixable) return `
            <div class="ws-group">
                <div class="ws-group-head"><span>⚠️ ${safe(g.defect)}</span><em class="na">не чинится</em></div>
                <p class="ws-note">Пробег уже не вернуть — учитывай при продаже.</p>
            </div>`;
        const doneN = g.jobs.filter(j => j.done).length;
        const elecNote = !g.elec ? "" : g.blind
            ? `<p class="ws-note ws-elec-note">⚡ Причина неизвестна — без прозвонки меняешь наугад. Поможет только нужная деталь</p>`
            : g.cause ? `<p class="ws-note ws-elec-note ok">🔎 ${safe(g.cause)}</p>` : "";
        return `
            <div class="ws-group${g.elec ? " elec" : ""}">
                <div class="ws-group-head"><span>${g.wreck ? "💥 " : g.elec ? "⚡ " : ""}${safe(g.defect)}</span><em>${g.blind ? "наугад" : `${doneN}/${g.jobs.length}`}</em></div>
                ${g.blind ? "" : `<div class="ws-progress"><i style="width:${Math.round(doneN / g.jobs.length * 100)}%"></i></div>`}
                ${elecNote}
                ${g.jobs.map(j => {
                    let state, cls;
                    const lacking = j.missing || [];
                    const rm = !j.done && !j.removed && !lacking.length && !j.locked && Number(car.level || 99) >= Number(car.storage_level || 0)
                        ? `<button class="ws-fix ghost" onclick="event.stopPropagation(); removePart('${safe(j.id)}')">Снять</button>` : "";
                    if (j.done) { cls = "done"; state = `<span class="ws-state done">✓ Стоит</span>`; }
                    else if (j.locked) { cls = "need locked"; state = `<button class="ws-fix tool" onclick="event.stopPropagation(); showLocked(${Number(j.need_level)}, '${safe(j.title)}', 'Эту работу в мастерской можно делать с ${Number(j.need_level)} уровня')">🔒 ${Number(j.need_level)} ур.</button>`; }
                    else if (!j.qty) { cls = "need"; state = `<span class="ws-state need">В магазин ›</span>`; }
                    else if (lacking.length) { cls = "need"; state = `<button class="ws-fix tool" onclick="event.stopPropagation(); openToolShop('${safe(lacking[0])}')">Инструмент ›</button>`; }
                    else { cls = "ready"; state = `<button class="ws-fix" onclick="event.stopPropagation(); startRepair('${safe(j.id)}')">${j.removed ? "Поставить" : "Заменить"}</button>`; }
                    const also = cls === "ready" ? repairCompanions(car, j) : [];
                    const alsoRow = also.length ? `<div class="ws-also">🔗 Заодно: ${also.map(x => safe(x.title)).join(", ")}</div>` : "";
                    if (j.removed) cls += " removed";
                    if (rm) state = `<div class="ws-acts">${state}${rm}</div>`;
                    const tap = !j.done && !j.qty ? `onclick="goPartsShop('${safe(j.buy || j.part)}')"` : "";
                    const toolsRow = j.done || !(j.tools || []).length ? "" : `<div class="ws-tools">${j.tools.map(t => `<span class="ws-tool ${lacking.includes(t) ? "miss" : ""}">${safe(toolShort(car, t))}</span>`).join("")}</div>`;
                    return `
                        <div class="ws-part ${cls}" ${tap}>
                            <div class="ws-part-icon">${j.icon}</div>
                            <div class="ws-part-body">
                                <b>${safe(j.title)}${j.blind && !j.done ? ` <i class="ws-blind">наугад</i>` : ""}</b>
                                <span>${j.done ? (j.blind ? "поставили — не помогло" : "установлено") : j.removed ? `снято — место пустое · ${j.qty ? `на складе: ${Number(j.qty)}` : `купить · ${money(j.price)}`}` : j.qty ? `на складе: ${Number(j.qty)}` : `нет на складе · ${money(j.price)}`}</span>
                                ${toolsRow}
                                ${alsoRow}
                            </div>
                            ${state}
                        </div>`;
                }).join("")}
            </div>`;
    }).join("");

    const cnt = document.getElementById("ws-store-count");
    if (cnt) cnt.textContent = car.storage_count ? String(Number(car.storage_count)) : "";
    return value + summary + elecHTML(car) + bodySectionHTML(car) + comboHTML(car) + groups;
}

// ---------- Электрика: прозвонка мультиметром ----------
function elecHTML(car) {
    const e = car.elec;
    if (!e || !(e.issues || []).length) return "";
    const lv = featureLevel();
    let txt, btn;
    if (e.diagnosed) {
        txt = "Причина найдена — в списке ровно та деталь, что нужна";
        btn = `<button class="ws-diag-btn ghost" onclick="runElectric()">Ещё раз</button>`;
    } else if (!e.multimeter) {
        txt = "Без мультиметра — только наугад: меняешь детали по очереди";
        btn = lv < Number(e.level || 1)
            ? `<button class="ws-diag-btn" onclick="showLocked(${Number(e.level)}, 'Мультиметр')">🔒 ${Number(e.level)} ур.</button>`
            : `<button class="ws-diag-btn" onclick="openToolShop('multimeter')">📟 ${money(e.price)}</button>`;
    } else {
        txt = "Прозвони мультиметром — найдёшь точную причину";
        btn = `<button class="ws-diag-btn" onclick="runElectric()">Прозвонка</button>`;
    }
    return `
        <div class="ws-diag ws-elec${e.diagnosed ? " done" : ""}">
            <div class="ws-diag-icon">${e.diagnosed ? "✅" : "⚡"}</div>
            <div class="ws-diag-text"><b>Электрика</b><span>${safe(txt)}</span></div>
            ${btn}
        </div>`;
}

let elecLoad = null;
function loadElectric3D() {
    if (window.Electric3D) return Promise.resolve();
    if (!elecLoad) elecLoad = new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = Assets.url("electric3d.js"); s.onload = res; s.onerror = () => { elecLoad = null; rej(new Error("Не загрузилось — проверь интернет")); };
        document.head.appendChild(s);
    });
    return elecLoad;
}

async function runElectric() {
    const car = workshopCar;
    if (!car || repairBusy) return;
    if (!car.elec?.multimeter) return openToolShop("multimeter");
    repairBusy = true;
    try {
        await loadElectric3D();
        if (!window.Meet3D || !Meet3D.supported()) throw new Error("Прозвонке нужен 3D — на этом устройстве он не работает");
        Workshop3D.pause();
        const res = await Electric3D.run({
            title: `${car.name} · ${car.year}`,
            load: () => api(`/api/electric/${car.id}`),
            finish: pulls => api(`/api/electric/${car.id}/done`, { method: "POST", body: JSON.stringify({ pulls }) })
        });
        if (res && res.car) {
            workshopCar = res.car;
            Workshop3D.update(workshopOpts(workshopCar));
            loadState().catch(() => {});
        }
    } catch (error) {
        toast(error.message, "error");
    } finally {
        Workshop3D.resume();
        repairBusy = false;
    }
}

// ---------- Несколько работ в одном месте — за один заход ----------
// Под капотом свечи, катушки и прокладку меняем, открыв капот один раз.
const ENGINE_VARIANT = { ignition_coil: "coil", spark_plugs: "plugs", valve_gasket: "valve" };
const jobReady = j => !j.locked && j.qty > 0 && !(j.missing || []).length;

function hoodJobs(car) {
    const seen = new Set();
    return workshopJobs(car).filter(j => !j.done && ENGINE_VARIANT[j.part] && !seen.has(j.part) && seen.add(j.part));
}

function comboHTML(car) {
    const jobs = hoodJobs(car);
    if (jobs.length < 2) return "";
    const ready = jobs.filter(jobReady);
    const lackTool = jobs.flatMap(j => j.missing || [])[0];
    const rows = jobs.map(j => `
        <div class="ws-combo-row ${jobReady(j) ? "ok" : ""}">
            <span>${j.icon} ${safe(j.title)}</span>
            <em>${jobReady(j) ? "✓ готово" : !j.qty ? "нет детали" : "нет инструмента"}</em>
        </div>`).join("");
    const btn = ready.length >= 2
        ? `<button class="primary-button full" onclick="startCombo()">🔧 Сделать за один заход · ${ready.length} ${ready.length < 5 ? "работы" : "работ"}</button>`
        : jobs.some(j => !j.qty)
            ? `<button class="ws-shop-all" onclick="goPartsShop()">🛒 Докупить детали для одного захода</button>`
            : `<button class="ws-shop-all" onclick="openToolShop('${safe(lackTool)}')">🧰 Докупить инструмент</button>`;
    return `
        <div class="ws-combo">
            <div class="ws-combo-head"><b>⚡ Под капотом — за один заход</b><small>Открываешь капот один раз и меняешь всё сразу</small></div>
            ${rows}
            ${btn}
        </div>`;
}

// Какие запчасти к какому месту на машине относятся (куда нажать, чтобы увидеть).
const PART_ZONES = {
    spark_plugs: ["hood"], ignition_coil: ["hood"], valve_gasket: ["hood"], oil_pan_gasket: ["hood"],
    crank_seal: ["hood"], gearbox_kit: ["hood"], gearbox_oil: ["hood"], ac_compressor: ["hood", "front"],
    arm_l: ["wheel_fl"], strut_l: ["wheel_fl"], arm_r: ["wheel_fr"], strut_r: ["wheel_fr"],
    brake_disc: ["wheel_fl", "wheel_fr"], brake_pads: ["wheel_fl", "wheel_fr"],
    tire: ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"],
    battery: ["hood"], alternator: ["hood"], relay: ["hood"], fuse: ["hood"], ground_strap: ["hood"]
};

function workshopIssues(car) {
    const diagnosed = workshopDiagnosed.has(car.id);
    const zones = {};   // zone → defect → {need: {title: n}, done: [titles], tire}

    for (const g of car.groups || []) {
        if (!g.fixable) continue;
        for (const j of g.jobs) {
            const idx = +String(j.id).split(":")[1] || 0;
            const zonesOf = j.part === "tire" ? ["wheel_" + ["fl", "fr", "rl", "rr"][idx % 4]]
                : j.part === "brake_disc" ? ["wheel_" + (idx % 2 ? "fr" : "fl")] : (PART_ZONES[j.part] || [j.part]);
            for (const zone of zonesOf) {
                const z = (zones[zone] = zones[zone] || {});
                const d = (z[g.defect] = z[g.defect] || { need: {}, done: [], tire: false, hood: (PART_ZONES[j.part] || [])[0] === "hood", blind: !!g.blind });
                const title = j.title.toLowerCase();
                if (j.done) { if (!d.done.includes(title)) d.done.push(title); }
                else { d.need[title] = (d.need[title] || 0) + 1; if (j.part === "tire") d.tire = true; }
            }
        }
    }

    const issues = {};
    for (const [zone, defects] of Object.entries(zones)) {
        issues[zone] = [];
        for (const [defect, d] of Object.entries(defects)) {
            const need = Object.entries(d.need).map(([t, n]) => n > 1 ? `${t} ×${n}` : t);
            if (need.length) {
                if (!diagnosed && d.hood) issues[zone].push({ state: "warn", text: "Под капотом что-то не так — сделай диагностику" });
                else if (d.blind) issues[zone].push({ state: "warn", text: `⚡ ${defect} — причина неизвестна, прозвони мультиметром` });
                else issues[zone].push({ state: "bad", tire: d.tire, text: `${defect}. Нужно: ${need.join(", ")}` });
            }
            if (d.done.length) issues[zone].push({ state: "done", text: `✓ Заменено: ${d.done.join(", ")}` });
        }
    }
    return issues;
}

// Битая машина на 3D: разбитые детали — во вмятинах, снятых деталей нет совсем.
function wreckView(car) {
    const jobs = workshopJobs(car);
    return {
        broken: jobs.filter(j => String(j.id).startsWith("wreck:") && !j.done && !j.removed).map(j => j.part),
        missing: jobs.filter(j => j.removed && !j.done).map(j => j.part)
    };
}

function workshopOpts(car) {
    return {
        car,                                   // своя 3D-модель машины, если она есть
        issues: workshopIssues(car),
        title: `${car.name} · ${car.color_name.toLowerCase()}`,
        color: car.color,
        paint: car.paint,
        defects: car.defects,
        body: car.body,
        wreck: wreckView(car),
        onBodyTap: bodyCardHTML,
        listHTML: workshopListHTML(car)
    };
}

async function openWorkshopCar(carId, panel = null) {
    try {
        workshopCar = await api(`/api/workshop/${carId}`);
        await Workshop3D.open(workshopOpts(workshopCar));
        if (panel) setTimeout(() => openBodyPanel(panel), 250);
    } catch (error) {
        toast(error.message, "error");
    }
}

function runWorkshopDiag() {
    const box = document.getElementById("ws-diag");
    if (!box || !workshopCar) return;
    const car = workshopCar;

    box.classList.add("running");
    box.innerHTML = `
        <div class="ws-scan-bar"><i id="ws-scan-fill"></i></div>
        <div class="ws-scan-steps">${DIAG_STEPS.map((s, i) => `<div class="ws-step" id="ws-step-${i}"><span class="dot"></span>${s}</div>`).join("")}</div>`;

    const total = 2600, t0 = performance.now();
    const tick = () => {
        const k = Math.min(1, (performance.now() - t0) / total);
        const fill = document.getElementById("ws-scan-fill");
        if (!fill) return;
        fill.style.width = `${Math.round(k * 100)}%`;
        DIAG_STEPS.forEach((_, i) => {
            const st = document.getElementById(`ws-step-${i}`);
            const a = i / DIAG_STEPS.length, b = (i + 1) / DIAG_STEPS.length;
            st.className = `ws-step ${k >= b ? "ok" : k >= a ? "run" : ""}`;
        });
        if (k < 1) requestAnimationFrame(tick);
        else setTimeout(() => {
            workshopDiagnosed.add(car.id);
            try { localStorage.setItem("ws-diag", JSON.stringify([...workshopDiagnosed])); } catch (e) {}
            haptic("success");
            Workshop3D.update(workshopOpts(car));
        }, 350);
    };
    requestAnimationFrame(tick);
}

function toolShort(car, id) {
    const t = car?.tools?.[id];
    if (id === "ratchet") return "трещотка";
    if (id === "jack") return "домкрат";
    return t?.size ? `${t.size} мм` : id;
}

// Куда наезжает камера перед ремонтом: поворот, наклон, приближение, точка на машине.
const REPAIR_FOCUS = (() => {
    const PI = Math.PI;
    return {
        hood: [PI / 2, .62, 1.75, [1.45, .85, 0]], front: [PI / 2, .12, 1.7, [2.0, .55, 0]], rear: [-PI / 2, .15, 1.7, [-2.0, .6, 0]],
        roof: [.85, 1.0, 1.25, [0, 1.2, 0]], under: [PI / 2 + .35, .02, 1.45, [.9, .25, 0]],
        wheel_fl: [PI - .4, .08, 2.1, [1.5, .34, -.86]], wheel_fr: [.4, .08, 2.1, [1.5, .34, .86]],
        wheel_rl: [PI + .4, .08, 2.1, [-1.26, .34, -.86]], wheel_rr: [-.4, .08, 2.1, [-1.26, .34, .86]],
        fl_door: [PI - .12, .1, 1.75, [.5, .7, -.88]], fr_door: [.12, .1, 1.75, [.5, .7, .88]],
        rl_door: [PI + .12, .1, 1.75, [-.5, .7, -.88]], rr_door: [-.12, .1, 1.75, [-.5, .7, .88]],
        fl_fender: [PI - .5, .15, 1.8, [1.55, .6, -.86]], fr_fender: [.5, .15, 1.8, [1.55, .6, .86]],
        rl_fender: [PI + .5, .15, 1.8, [-1.55, .6, -.86]], rr_fender: [-.5, .15, 1.8, [-1.55, .6, .86]],
        sill_l: [PI, .05, 1.6, [0, .3, -.88]], sill_r: [0, .05, 1.6, [0, .3, .88]]
    };
})();

let repairBusy = false;
const WHEEL_TITLE = { fl: "Переднее левое", fr: "Переднее правое", rl: "Заднее левое", rr: "Заднее правое" };

// Работы, которые удобно сделать в тот же заход: всё на том же колесе
// (шина, диск, колодки, рычаг, амортизатор) или всё под капотом.
function repairCompanions(car, job) {
    if (!window.Repair || !car || !job) return [];
    const [scene, o] = Repair.sceneFor(job);
    if (scene === "wheel") {
        const seen = new Set([o.variant]);
        return workshopJobs(car).filter(j => {
            if (j.id === job.id || j.done || !jobReady(j)) return false;
            const [s2, o2] = Repair.sceneFor(j);
            if (s2 !== "wheel" || o2.pos !== o.pos || seen.has(o2.variant)) return false;
            seen.add(o2.variant);
            return true;
        });
    }
    if (scene === "engine" && ENGINE_VARIANT[job.part]) {
        return hoodJobs(car).filter(j => j.id !== job.id && j.part !== job.part && jobReady(j));
    }
    return [];
}

async function startRepair(jobId) {
    const car = workshopCar;
    if (!car || repairBusy || !window.Repair) return;
    const job = workshopJobs(car).find(j => j.id === jobId);
    if (!job || job.done) return;
    if (!job.qty) return goPartsShop(job.buy || job.part);
    if ((job.missing || []).length) return openToolShop(job.missing[0]);

    const extra = repairCompanions(car, job);
    const all = [job, ...extra];
    const [scene, base] = Repair.sceneFor(job);
    let task = job;
    if (extra.length && scene === "wheel") {
        const order = ["pads", "disc", "arm", "strut", "tire"];
        const list = all.map(j => Repair.sceneFor(j)[1].variant).sort((a, b) => order.indexOf(a) - order.indexOf(b));
        task = { wheelList: list, pos: base.pos, title: `${WHEEL_TITLE[base.pos] || "Колесо"} · ${all.length} ${all.length < 5 ? "работы" : "работ"} за раз` };
    } else if (extra.length) {
        task = { combo: all.map(j => ENGINE_VARIANT[j.part]), title: `Под капотом · ${all.length} ${all.length < 5 ? "работы" : "работ"}` };
    }

    repairBusy = true;
    try {
        Repair.unlock();
        const [, opts] = Repair.sceneFor(task);
        const f = REPAIR_FOCUS[opts.zone] || REPAIR_FOCUS.hood;
        Workshop3D.focus(f[0], f[1], f[2], f[3]);
        await new Promise(r => setTimeout(r, 650));
        Workshop3D.pause();
        const res = await Repair.run(task, car);
        Workshop3D.resume();
        Workshop3D.unfocus();
        if (!res || !res.ok) return;

        applyRepairResult(await api("/api/workshop/repair", {
            method: "POST",
            body: JSON.stringify(extra.length ? { car_id: car.id, jobs: all.map(j => j.id) } : { car_id: car.id, job: jobId })
        }));
    } catch (error) {
        toast(error.message, "error");
    } finally {
        repairBusy = false;
    }
}

function applyRepairResult(result) {
    toast(result.message, result.missed ? "error" : "success");
    haptic(result.missed ? "warning" : "success");
    workshopCar = result.car;
    Workshop3D.update(workshopOpts(workshopCar));
    shopData = null;
    loadState().catch(() => {});
}

async function startCombo() {
    const car = workshopCar;
    if (!car || repairBusy || !window.Repair) return;
    const jobs = hoodJobs(car).filter(jobReady);
    if (jobs.length < 2) return;

    repairBusy = true;
    try {
        Repair.unlock();
        const f = REPAIR_FOCUS.hood;
        Workshop3D.focus(f[0], f[1], f[2], f[3]);
        await new Promise(r => setTimeout(r, 650));
        Workshop3D.pause();
        const combo = { combo: jobs.map(j => ENGINE_VARIANT[j.part]), title: `Под капотом · ${jobs.length} ${jobs.length < 5 ? "работы" : "работ"}` };
        const res = await Repair.run(combo, car);
        Workshop3D.resume();
        Workshop3D.unfocus();
        if (!res || !res.ok) return;

        applyRepairResult(await api("/api/workshop/repair", {
            method: "POST",
            body: JSON.stringify({ car_id: car.id, jobs: jobs.map(j => j.id) })
        }));
    } catch (error) {
        toast(error.message, "error");
    } finally {
        repairBusy = false;
    }
}

// Снять сломанную деталь без замены: старая уезжает на склад б/у, место остаётся пустым.
async function removePart(jobId) {
    const car = workshopCar;
    if (!car || repairBusy) return;
    const job = workshopJobs(car).find(j => j.id === jobId);
    if (!job || job.done || job.removed) return;
    if ((job.missing || []).length) return openToolShop(job.missing[0]);
    if (!(await askConfirm(`Снять «${job.title}» без замены? Старая деталь уедет на склад б/у, место останется пустым.`))) return;

    repairBusy = true;
    try {
        applyRepairResult(await api("/api/workshop/repair", {
            method: "POST",
            body: JSON.stringify({ car_id: car.id, job: jobId, mode: "remove" })
        }));
    } catch (error) {
        toast(error.message, "error");
    } finally {
        repairBusy = false;
    }
}

// Магазин инструментов с подсветкой того, чего не хватает для ремонта.
let toolNeed = null;
function openToolShop(toolId) {
    toolNeed = { tool: toolId, carId: workshopCar?.id, carName: workshopCar?.name };
    Workshop3D.close();
    shopTab = "tools";
    document.querySelectorAll(".shop-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === "tools"));
    showScreen("shop");
}

function backToRepair() {
    const id = toolNeed?.carId, panel = toolNeed?.panel;
    toolNeed = null;
    showScreen("workshop");
    if (id) setTimeout(() => openWorkshopCar(id, panel), 450);
}

// Список из мастерской, который показываем сверху вкладки «Запчасти».
let shopNeed = null;

function goPartsShop(focusPart = null) {
    if (workshopCar) {
        const count = {};
        workshopJobs(workshopCar).filter(j => !j.done && !j.blind).forEach(j => { const id = j.buy || j.part; count[id] = (count[id] || 0) + 1; });
        shopNeed = { carId: workshopCar.id, carName: workshopCar.name, parts: count, focus: focusPart, cls: workshopCar.parts_cls || 0 };
        shopCls = shopNeed.cls;
    }
    Workshop3D.close();
    shopTab = "parts";
    document.querySelectorAll(".shop-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === "parts"));
    showScreen("shop");
}

function backToWorkshop() {
    const id = shopNeed?.carId, panel = shopNeed?.panel;
    shopNeed = null;
    showScreen("workshop");
    if (id) setTimeout(() => openWorkshopCar(id, panel), 450);
}


// --------------------------------------------------
// КУЗОВ И ЛКП: мелкие дефекты, износ деталей, подкраска, восстановление, замена
// --------------------------------------------------

const BODY_FOCUS = (() => {
    const PI = Math.PI;
    return {
        hood: [PI / 2, .7, 2.1, [1.55, .85, 0]], roof: [.85, 1.0, 1.8, [-.3, 1.25, 0]], trunk: [-PI / 2, .62, 2.3, [-1.95, .92, 0]],
        fr_door: [.12, .1, 2.6, [.5, .58, .88]], rr_door: [-.12, .1, 2.6, [-.5, .6, .88]], fr_fender: [.5, .15, 2.5, [1.65, .6, .86]],
        fl_door: [PI - .12, .1, 2.6, [.5, .58, -.88]], rl_door: [PI + .12, .1, 2.6, [-.5, .6, -.88]], fl_fender: [PI - .5, .15, 2.5, [1.65, .6, -.86]],
        rl_fender: [PI + .5, .15, 2.5, [-1.6, .62, -.86]], rr_fender: [-.5, .15, 2.5, [-1.6, .62, .86]],
        fbumper: [PI / 2, .15, 2.2, [2.2, .38, 0]], rbumper: [-PI / 2, .18, 2.2, [-2.25, .4, 0]]
    };
})();
const BODY_ICON = { hood: "🚗", roof: "🏠", trunk: "🧳", fbumper: "🛡️", rbumper: "🛡️" };
const bodyIcon = key => BODY_ICON[key] || (/_door$/.test(key) ? "🚪" : "🛞");
const wearClass = w => w >= 70 ? 4 : w >= 40 ? 3 : w >= 15 ? 2 : 1;
const isPolish = flow => flow === "polish" || flow === "haze";
const PAINT_TOOL_SHORT = { sander: "шлифмашинка", paint_gun: "краскопульт", polisher: "полировалка", ir_lamp: "ИК-лампа", spotter: "споттер", ratchet: "трещотка", jack: "домкрат" };
const BODY_DONE = { paint: "Подкрашено", polish: "Отполировано", panel: "Покрашено целиком", restore: "Восстановлено", replace: "Заменено и покрашено", swap: "Заменена новой деталью" };

function bodyPanel(key) {
    return (workshopCar?.body?.panels || []).find(p => p.key === key) || null;
}

function bodyDoneText(p) {
    const kind = p.action === "paint" && isPolish(p.flow) ? "polish" : p.action === "restore" && p.flow === "rust_panel" ? "panel" : p.action;
    return BODY_DONE[kind] || "Сделано";
}

function paintToolShort(id) {
    const t = workshopCar?.tools?.[id];
    return PAINT_TOOL_SHORT[id] || (t?.size ? `${t.size} мм` : t?.title || id);
}

function bodySectionHTML(car) {
    const panels = (car.body?.panels || []).filter(p => (p.defects || []).length || (p.done && p.action !== "swap"));
    if (!panels.length) return `
        <div class="bw-sec">
            <div class="bw-sec-head"><b>🎨 Кузов и ЛКП</b><small>мелких дефектов нет</small></div>
            <button class="bw-shop" onclick="openPaintTool(null)">🎨 Малярка: инструмент и расходники ›</button>
        </div>`;
    const left = panels.filter(p => (p.defects || []).length);
    const potential = left.reduce((sum, p) => sum + (p.options?.[p.best]?.gain || 0), 0);
    const rows = panels.map(p => {
        const done = !(p.defects || []).length;
        const c = done ? 1 : wearClass(p.wear);
        const best = p.options?.[p.best];
        const sub = done
            ? `✓ ${bodyDoneText(p)} · качество ${Number(p.quality || 0)}%`
            : p.accident ? `⚠️ после ДТП — сначала замена · ${p.defects.map(d => d.label.toLowerCase()).join(", ")}`
            : `${p.defects.map(d => `${d.icon} ${d.label}`).join(" · ")}${best ? ` · лучше: ${(best.label || "").toLowerCase()}` : ""}`;
        return `
            <button class="bw-row ${done ? "done" : ""}" onclick="openBodyPanel('${safe(p.key)}')">
                <span class="bw-ico">${bodyIcon(p.key)}</span>
                <span class="bw-rb"><b>${safe(p.title)}</b><small>${safe(sub)}</small></span>
                <span class="bw-rw"><b class="bw-c${c}">${Number(p.wear)}%</b><i class="bw-bar"><i class="bw-bg${c}" style="width:${Math.max(4, Number(p.wear))}%"></i></i></span>
            </button>`;
    }).join("");
    return `
        <div class="bw-sec">
            <div class="bw-sec-head"><b>🎨 Кузов и ЛКП</b><small>${left.length ? `с дефектами: ${left.length}${potential ? ` · до +${money(potential)}` : ""}` : "всё сделано"}</small></div>
            ${rows}
            <button class="bw-shop" onclick="openPaintTool(null)">🎨 Малярка: инструмент и расходники ›</button>
        </div>`;
}

// Карточка детали в мастерской: износ, дефекты, толщиномер и три варианта ремонта.
function bodyCardHTML(key, lines = []) {
    const p = bodyPanel(key);
    if (!p) return null;
    const open = (p.defects || []).length;
    if (!open && !(p.done && p.action !== "swap")) return null;
    const c = open ? wearClass(p.wear) : 1;
    const info = lines.filter(l => l.text && !/Деталь в порядке/.test(l.text))
        .map(l => `<div class="ws-info-line ${safe(l.state)}">${safe(l.text)}</div>`).join("");
    const head = `
        <div class="bw-head"><span class="bw-ico">${bodyIcon(key)}</span>
            <div><b>${safe(p.title)}</b><small>${open ? "износ ЛКП — мелкие дефекты" : "износ ЛКП после ремонта"}</small></div>
            <em class="bw-w bw-c${c}">${Number(p.wear)}%</em></div>
        <i class="bw-bar"><i class="bw-bg${c}" style="width:${Math.max(3, Number(p.wear))}%"></i></i>`;
    if (!open) return `<div class="bw-card">${head}${info}
        <div class="bw-done">✓ ${safe(bodyDoneText(p))} · качество ${Number(p.quality || 0)}%${p.gain ? ` · +${money(p.gain)} к цене` : ""}</div></div>`;

    const defs = `<div class="bw-defs">${p.defects.map(d => `<em>${d.icon} ${safe(d.label)}</em>`).join("")}</div>`;
    if (p.accident) {
        const job = workshopJobs(workshopCar).find(j => (j.id === "panel:" + key || j.id === "wreck:" + key) && !j.done);
        const btn = !job ? ""
            : job.locked ? `<button class="bw-go dark" onclick="showLocked(${Number(job.need_level)}, '${safe(job.title)}', 'Эту работу в мастерской можно делать с ${Number(job.need_level)} уровня')">🔒 ${Number(job.need_level)} ур.</button>`
            : !job.qty ? `<button class="bw-go dark" onclick="goPartsShop('${safe(job.buy || job.part)}')">🔩 Купить деталь · ${money(job.price)}</button>`
            : (job.missing || []).length ? `<button class="bw-go dark" onclick="openToolShop('${safe(job.missing[0])}')">🧰 Нужен инструмент: ${safe(job.missing.map(paintToolShort).join(", "))}</button>`
            : `<button class="bw-go" onclick="startRepair('${safe(job.id)}')">${job.removed ? "🔧 Поставить деталь" : "🔁 Заменить деталь"}</button>`;
        return `<div class="bw-card">${head}${defs}${info}
            <div class="bw-op"><p class="bw-no">⚠️ Деталь после ДТП — её всё равно менять. Подкрашивать нет смысла: новая придёт без дефектов.</p>${btn}</div></div>`;
    }

    const ICON = { paint: "🎨", restore: "🛠️", replace: "🔁" };
    const ops = ["paint", "restore", "replace"].map(k => {
        const o = p.options?.[k];
        if (!o) return "";
        const label = o.label || { paint: "Подкрасить", restore: "Восстановить", replace: "Заменить" }[k];
        if (o.disabled) return `
            <div class="bw-op off"><div class="bw-op-t"><i>${ICON[k]}</i><b>${safe(label)}</b></div><p class="bw-no">${safe(o.disabled)}</p></div>`;
        const lackTools = o.missing_tools || [];
        const lackSup = Object.keys(o.missing_supplies || {});
        let btn;
        if (lackTools.length) btn = `<button class="bw-go dark" onclick="openPaintTool('${safe(lackTools[0])}', '${safe(key)}')">🧰 Нужно: ${safe(lackTools.map(paintToolShort).join(", "))}</button>`;
        else if (o.part && !o.part_qty) btn = `<button class="bw-go dark" onclick="goBodyPartShop('${safe(key)}')">🔩 Купить деталь · ${money(o.part_price)}</button>`;
        else if (lackSup.length) btn = `<button class="bw-go buy" onclick="buyBodySupplies('${safe(key)}', '${k}')">🛒 Докупить расходники · ${money(o.missing_cost)}</button>`;
        else btn = `<button class="bw-go" onclick="startBodyWork('${safe(key)}', '${k}')">${isPolish(o.flow) ? "Полировать" : k === "replace" ? "Заменить и покрасить" : "Начать"}${o.fee ? ` · −${money(o.fee)}` : ""}</button>`;
        return `
            <div class="bw-op ${p.best === k ? "best" : ""}">${p.best === k ? `<em class="bw-badge">выгоднее</em>` : ""}
                <div class="bw-op-t"><i>${ICON[k]}</i><b>${safe(label)}</b><em>до +${money(o.gain)}</em></div>
                <p>${safe(o.desc)}</p>
                <div class="bw-op-s"><em>износ ${Number(p.wear)}% → ${Number(o.to)}%</em>${o.part ? `<em>деталь ${money(o.part_price || 0)}</em>` : ""}${o.fee ? `<em>краска ${money(o.fee)}</em>` : ""}<em>расходники ~${money((o.cost || 0) - (o.fee || 0))}</em></div>
                <div class="bw-op-th">Толщиномер после: <u>${safe(o.thick)}</u></div>
                ${btn}
            </div>`;
    }).join("");
    return `<div class="bw-card">${head}${defs}${info}${ops}</div>`;
}

function openBodyPanel(key) {
    const f = BODY_FOCUS[key];
    if (f) Workshop3D.focus(f[0], f[1], f[2], f[3]);
    Workshop3D.tap(key);
    document.querySelector(".ws-sheet")?.scrollTo({ top: 0, behavior: "smooth" });
}

// Малярка в магазине: с подсветкой инструмента, которого не хватает для ремонта.
function openPaintTool(toolId, panel = null) {
    const paint = !toolId || ["sander", "paint_gun", "polisher", "ir_lamp", "spotter"].includes(toolId);
    toolNeed = { tool: toolId, carId: workshopCar?.id, carName: workshopCar?.name, panel };
    Workshop3D.close();
    shopTab = paint ? "paint" : "tools";
    document.querySelectorAll(".shop-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === shopTab));
    showScreen("shop");
}

function goBodyPartShop(key) {
    const id = workshopCar?.parts_cls ? `${key}@${workshopCar.parts_cls}` : key;     // деталь под класс этой машины
    goPartsShop(id);
    if (shopNeed) {
        shopNeed.parts[id] = Math.max(shopNeed.parts[id] || 0, 1);
        shopNeed.panel = key;
    }
}

// Докупить недостающие расходники упаковками — и сразу обновить карточку.
async function buyBodySupplies(key, action) {
    const o = bodyPanel(key)?.options?.[action];
    const info = workshopCar?.supplies_info || {};
    if (!o) return;
    const packs = Object.entries(o.missing_supplies || {}).map(([id, n]) => [id, Math.ceil(n / (info[id]?.pack || 1))]);
    if (!packs.length) return;
    if (!(await askConfirm(`Купить расходники за ${money(o.missing_cost)}?\n${packs.map(([id, n]) => `${info[id]?.title || id}${n > 1 ? ` ×${n}` : ""}`).join(", ")}`))) return;
    try {
        for (const [id, n] of packs) {
            for (let k = 0; k < n; k++) await api("/api/shop/buy", { method: "POST", body: JSON.stringify({ item: "sup:" + id }) });
        }
        haptic("success");
        try { window.Repair?.sfx?.coins(); } catch (e) {}
        toast("Расходники на складе — можно начинать", "success");
        shopData = null;
        workshopCar = await api(`/api/workshop/${workshopCar.id}`);
        Workshop3D.update(workshopOpts(workshopCar));
        Workshop3D.tap(key);
        loadState().catch(() => {});
    } catch (error) {
        toast(error.message, "error");
        try {
            workshopCar = await api(`/api/workshop/${workshopCar.id}`);
            Workshop3D.update(workshopOpts(workshopCar));
            Workshop3D.tap(key);
        } catch (e) {}
    }
}

async function startBodyWork(key, action) {
    const car = workshopCar;
    if (!car || repairBusy || !window.Paint) return;
    const p = bodyPanel(key), o = p?.options?.[action];
    if (!p || !o || o.disabled) return;
    if ((o.missing_tools || []).length) return openPaintTool(o.missing_tools[0], key);
    if (o.part && !o.part_qty) return goBodyPartShop(key);
    if (Object.keys(o.missing_supplies || {}).length) return buyBodySupplies(key, action);
    // краску под дорогую машину оплачиваем в конце работы — проверяем деньги заранее
    if (o.fee && Number(gameState?.balance ?? Infinity) < o.fee) return toast(`Не хватает денег на краску: нужно ${money(o.fee)}`, "error");

    repairBusy = true;
    let paused = false;
    try {
        const f = BODY_FOCUS[key];
        if (f) Workshop3D.focus(f[0], f[1], f[2], f[3]);
        await new Promise(r => setTimeout(r, 650));
        Workshop3D.pause(); paused = true;
        if (action === "replace" && window.Repair) {
            Repair.unlock();
            const swap = await Repair.run({ id: "body:" + key, part: key, title: p.title }, car);
            if (!swap || !swap.ok) return;
        }
        const polish = isPolish(o.flow);
        const res = await Paint.run(o.flow, {
            title: p.title, color: car.color, code: car.paint_code, colorName: car.color_name,
            doneTitle: polish ? "Отполировано!" : action === "replace" ? "Новая деталь покрашена!" : action === "restore" ? (o.flow === "dent" ? "Деталь восстановлена!" : "Деталь покрашена!") : "Подкрашено!",
            result: q => {
                const wearAfter = Math.round(o.to + (p.wear - o.to) * (1 - q / 100) * .55);
                const gain = Math.round(o.gain * (.45 + .55 * q / 100) / 500) * 500;
                return {
                    stats: [[`${p.wear}% → ${wearAfter}%`, "износ"], ["+" + money(gain), "к цене"], [Number(o.cost || 0).toLocaleString("ru-RU"), o.fee ? "краска и расходники, ₽" : "расходники, ₽"]],
                    used: Object.entries(o.supplies || {}).map(([id, n]) => `${(car.supplies_info?.[id]?.title || id).toLowerCase()}${n > 1 ? ` ×${n}` : ""}`).join(", ")
                };
            }
        });
        Workshop3D.resume(); paused = false;
        Workshop3D.unfocus();
        if (!res || !res.ok) { toast("Ремонт брошен — расходники не потрачены", "info"); return; }
        applyRepairResult(await api("/api/workshop/body", {
            method: "POST",
            body: JSON.stringify({ car_id: car.id, panel: key, action, quality: res.quality })
        }));
        setTimeout(() => openBodyPanel(key), 80);
    } catch (error) {
        toast(error.message, "error");
    } finally {
        if (paused) { Workshop3D.resume(); Workshop3D.unfocus(); }
        repairBusy = false;
    }
}


// --------------------------------------------------
// СКЛАД Б/У ДЕТАЛЕЙ: снятые детали, восстановление в ультразвуковой ванне, продажа
// --------------------------------------------------

let storageData = null;
let storageBackCar = null;
let storageBusy = false;

const wearColor = w => w >= 70 ? "#e5484d" : w >= 40 ? "#f29a00" : "#18a673";

const BATH_ART = `<svg viewBox="0 0 300 112"><ellipse cx="150" cy="104" rx="118" ry="6" fill="rgba(0,0,0,.18)"/>
    <rect x="44" y="36" width="212" height="64" rx="12" fill="url(#s-chromeH)" stroke="#7d848c"/>
    <rect x="58" y="20" width="132" height="26" rx="6" fill="#5c636b" stroke="#3f454c"/>
    <rect class="st-liq" x="64" y="25" width="120" height="16" rx="4" fill="#3aa0c8"/>
    <path d="M68,29 H180" stroke="rgba(255,255,255,.45)" stroke-width="2"/>
    <g fill="#bfe9ff">${[78, 96, 114, 132, 150, 168].map((x, i) => `<circle class="st-bub" cx="${x}" cy="${30 + (i % 2) * 4}" r="${2.5 + (i % 3)}" style="animation-delay:${(i * .17).toFixed(2)}s"/>`).join("")}</g>
    <rect x="204" y="50" width="42" height="42" rx="7" fill="#1e2024"/>
    <rect x="210" y="56" width="30" height="13" rx="2" fill="#0f2a22"/><text x="225" y="66" text-anchor="middle" font-size="9" font-weight="900" fill="#39c98a">40k</text>
    <circle class="st-led" cx="216" cy="81" r="4.5" fill="#5d646c"/><circle cx="234" cy="81" r="5.5" fill="url(#s-head)"/>
    <text x="124" y="80" text-anchor="middle" font-size="10" font-weight="900" letter-spacing="3" fill="rgba(35,39,45,.5)">ULTRASONIC</text>
    <rect x="62" y="98" width="16" height="6" rx="2" fill="#2f3237"/><rect x="222" y="98" width="16" height="6" rx="2" fill="#2f3237"/></svg>`;

function openStorageFromWorkshop() {
    storageBackCar = workshopCar?.id || null;
    Workshop3D.close();
    showScreen("storage");
}

function storageBack() {
    const id = storageBackCar;
    storageBackCar = null;
    showScreen("workshop");
    if (id) setTimeout(() => openWorkshopCar(id), 450);
}

async function loadStorage() {
    const box = document.getElementById("storage-list");
    if (!box) return;
    if (!storageData) box.innerHTML = "<p class='muted'>Открываем склад...</p>";
    try {
        storageData = await api("/api/storage");
        renderStorage();
    } catch (error) {
        box.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}

function storageVerdict(it) {
    const alt = it.price - it.sell;
    if (it.consumable) return `Расходник — не восстанавливается. Только сдать на лом за ${money(it.sell)}`;
    if (!it.can_restore) return `Убита в хлам — не восстановить. Продай и купи новую за ${money(it.price)}`;
    return it.best === "restore"
        ? `Выгоднее восстановить: ${money(it.restore)}. Продать и купить новую — ${money(alt)}`
        : `Выгоднее продать и купить новую: ${money(alt)}, а восстановление — ${money(it.restore)}`;
}

function storageItemHTML(it) {
    const col = wearColor(it.wear);
    return `
        <article class="st-item ${it.broken ? "bad" : it.wear >= 40 ? "mid" : ""}" id="st-${Number(it.id)}">
            <div class="st-head">
                <div class="st-icon">${it.icon}</div>
                <div class="st-name"><b>${safe(it.title)}</b><small>${it.car_name ? `с ${safe(it.car_name)} · ` : ""}б/у${it.for ? ` · ${safe(it.for)}` : ""}</small></div>
                ${it.broken ? `<span class="st-pill">Сломана</span>` : ""}
            </div>
            <div class="st-wear-row"><span>Износ</span><b style="color:${col}">${Number(it.wear)}%</b></div>
            <div class="st-wear"><i style="width:${Number(it.wear)}%;background:${col}"></i></div>
            <p class="st-verdict ${it.best}">${storageVerdict(it)}</p>
            <div class="st-btns">
                <button class="st-rest ${it.best === "restore" ? "best" : ""}" ${it.can_restore ? "" : "disabled"} onclick="restoreOldPart(${Number(it.id)})">Восстановить<small>${it.can_restore ? "−" + money(it.restore) : "нельзя"}</small></button>
                <button class="st-sell ${it.best === "sell" ? "best" : ""}" onclick="sellOldPart(${Number(it.id)})">Продать<small>+${money(it.sell)}</small></button>
            </div>
        </article>`;
}

function renderStorage() {
    const box = document.getElementById("storage-list");
    const d = storageData;
    if (!box || !d) return;
    const bal = document.getElementById("storage-balance");
    if (bal) bal.textContent = money(d.balance);

    if (Number(d.level || 99) < Number(d.storage_level || 0)) {
        box.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">🔒</div>
                <h3>Склад откроется на ${Number(d.storage_level)} уровне</h3>
                <p>Снятые детали можно будет восстанавливать в ультразвуковой ванне и продавать.${d.items.length ? ` Сейчас на складе ждут: ${d.items.length}.` : ""}</p>
                <button class="primary-button" onclick="showScreen('tasks')">🎯 К заданиям</button>
            </div>`;
        return;
    }

    const bath = `
        <div class="st-bath" id="st-bath">
            <div class="st-bath-art">${BATH_ART}</div>
            <div class="st-bath-row">
                <div><b>${safe(d.bath.title)}</b><span id="st-bath-state">${d.bath.owned ? "Готова. Нажми «Восстановить» на детали" : "Без неё детали не восстановить"}</span></div>
                ${d.bath.owned ? `<span class="tl-have">✓ Есть</span>` : `<button class="tl-buy" onclick="buyBath()">${money(d.bath.price)}</button>`}
            </div>
            <div class="st-bath-bar"><i id="st-bath-bar"></i></div>
        </div>`;

    const items = d.items.length
        ? d.items.map(storageItemHTML).join("")
        : `<div class="empty-state"><div class="empty-icon">📦</div><h3>Пусто</h3><p>Замени или сними сломанную деталь в мастерской — старая окажется здесь.</p></div>`;

    box.innerHTML = TOOL_ART.defs + bath +
        `<div class="tl-sec">Снятые детали · ${d.items.length}</div>` + items +
        `<p class="st-note">Красный контур — деталь сломана (износ от ${Number(d.broken_wear)}%). Чем меньше износ, тем дешевле восстановление. Сильно убитую выгоднее продать и купить новую.</p>`;
}

async function buyBath() {
    const b = storageData?.bath;
    if (!b || !(await askConfirm(`Купить «${b.title}» за ${money(b.price)}?`))) return;
    try {
        const result = await api("/api/shop/buy", { method: "POST", body: JSON.stringify({ item: "us_bath" }) });
        toast(result.message, "success");
        haptic("success");
        try { window.Repair?.sfx?.coins(); } catch (e) {}
        shopData = null;
        loadStorage();
        loadState().catch(() => {});
    } catch (error) {
        toast(error.message, "error");
    }
}

async function sellOldPart(id) {
    if (storageBusy) return;
    storageBusy = true;
    try {
        const result = await api("/api/storage/sell", { method: "POST", body: JSON.stringify({ id }) });
        try { window.Repair?.sfx?.coins(); } catch (e) {}
        haptic("success");
        toast(result.message, "success");
        const card = document.getElementById(`st-${id}`);
        if (card) { card.classList.add("gone"); await new Promise(r => setTimeout(r, 350)); }
        loadState().catch(() => {});
        await loadStorage();
    } catch (error) {
        toast(error.message, "error");
    } finally {
        storageBusy = false;
    }
}

async function restoreOldPart(id) {
    if (storageBusy || !storageData) return;
    const it = storageData.items.find(x => x.id === id);
    if (!it) return;
    if (!storageData.bath.owned) {
        toast("Сначала купи ультразвуковую ванну", "error");
        const bath = document.getElementById("st-bath");
        bath?.classList.add("focus");
        bath?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
    }

    storageBusy = true;
    try {
        const result = await api("/api/storage/restore", { method: "POST", body: JSON.stringify({ id }) });
        const card = document.getElementById(`st-${id}`);
        const bath = document.getElementById("st-bath");
        const bar = document.getElementById("st-bath-bar");
        const st = document.getElementById("st-bath-state");
        const fill = card?.querySelector(".st-wear i"), num = card?.querySelector(".st-wear-row b");
        bath?.classList.add("run");
        if (st) st.textContent = `В ванне: ${it.title.toLowerCase()}`;
        const btns = card?.querySelector(".st-btns");
        if (btns) btns.innerHTML = `<div class="st-busy">🫧 Восстанавливаю…</div>`;

        // Износ на карточке плавно падает, пока ванна работает.
        const w0 = it.wear, w1 = result.wear_after, t0 = performance.now(), dur = 2200;
        await new Promise(done => {
            const step = now => {
                const k = Math.min(1, (now - t0) / dur), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
                const w = Math.round(w0 + (w1 - w0) * e);
                if (fill) { fill.style.width = w + "%"; fill.style.background = wearColor(w); }
                if (num) { num.textContent = w + "%"; num.style.color = wearColor(w); }
                if (bar) bar.style.width = k * 100 + "%";
                k < 1 ? requestAnimationFrame(step) : done();
            };
            requestAnimationFrame(step);
        });

        bath?.classList.remove("run");
        if (card) {
            card.classList.remove("bad", "mid");
            card.classList.add("fixed");
            card.querySelector(".st-pill")?.remove();
            const v = card.querySelector(".st-verdict");
            if (v) { v.className = "st-verdict restore"; v.textContent = `Износ ${w1}% — лежит в запчастях, можно ставить на машину`; }
            if (btns) btns.innerHTML = "";
        }
        haptic("success");
        toast(result.message, "success");
        shopData = null;
        loadState().catch(() => {});
        await new Promise(r => setTimeout(r, 1300));
        await loadStorage();
    } catch (error) {
        toast(error.message, "error");
        loadStorage();
    } finally {
        storageBusy = false;
    }
}


// --------------------------------------------------
// УРОВНИ, ЗАДАНИЯ, ОТКРЫТИЕ ВОЗМОЖНОСТЕЙ
// --------------------------------------------------

function featureLevel() {
    return Number(gameState?.limits?.feature_level || gameState?.level || 1);
}

function applyProgressState(state) {
    const ready = Number(state.tasks_ready || 0);
    updateBadge("badge-tasks", ready);
    const sub = document.getElementById("menu-tasks-sub");
    if (sub) sub.textContent = ready ? "Награды ждут!" : "Опыт и награды";
    const achReady = Number(state.ach_ready || 0);
    updateBadge("badge-ach", achReady);
    const achSub = document.getElementById("menu-ach-sub");
    if (achSub) achSub.textContent = achReady ? "Награды ждут!" : "Большие цели";

    const need = Number(state.limits?.workshop || 2);
    const lock = document.getElementById("lock-workshop");
    if (lock) {
        const locked = featureLevel() < need;
        lock.textContent = locked ? `🔒 ${need}` : "";
        lock.classList.toggle("hidden", !locked);
        document.getElementById("menu-workshop")?.classList.toggle("locked", locked);
    }

    if ((state.levelups || []).length) showLevelUp(state.levelups);
    if (window.Unlock) Unlock.apply(state);
}

function applyWorldState(state) {
    const w = state?.world;
    if (!w) return;
    const sub = document.getElementById("menu-city");
    if (sub) sub.textContent = w.travel?.kind === "city" && w.travel.status === "road" ? `В пути → ${w.travel.to}` : (w.city || "Выбери город");
    if (window.World) {
        if (w.need_city) World.needCity(state);
        else if (!World.data() || JSON.stringify(World.data().travel || null) !== JSON.stringify(w.travel || null)) World.load().catch(() => {});
    }
    // Мастерская теперь не по уровню, а покупается.
    const lock = document.getElementById("lock-workshop");
    if (lock && w.home_city) {
        lock.classList.add("hidden");
        document.getElementById("menu-workshop")?.classList.remove("locked");
    }
}

function openWorkshopMenu() {
    if (gameState?.world?.home_city) return showScreen("workshop");
    const need = Number(gameState?.limits?.workshop || 2);
    if (featureLevel() < need) return showLocked(need, "Мастерская", "Чини машины своими руками и продавай дороже");
    showScreen("workshop");
}

function showLocked(level, what, why = "") {
    const box = document.getElementById("lvlpop");
    const cur = Number(gameState?.level || 1);
    box.innerHTML = `
        <div class="lp-card">
            <div class="lp-big lock">🔒</div>
            <h2>Откроется на ${level} уровне</h2>
            <p>${safe(what)}${why ? `<br><small>${safe(why)}</small>` : ""}</p>
            <div class="lp-list">
                <div><em>⭐</em>Сейчас ${cur} уровень · осталось ${Math.max(0, level - cur)}</div>
                <div><em>🎯</em>Быстрее всего — выполнять задания</div>
            </div>
            <button class="primary-button full" onclick="closeLvlPop(); showScreen('tasks')">К заданиям</button>
            <button class="lp-close" onclick="closeLvlPop()">Закрыть</button>
        </div>`;
    box.classList.remove("hidden");
}

function closeLvlPop() {
    document.getElementById("lvlpop").classList.add("hidden");
}

let levelUpShowing = false;
async function showLevelUp(levels) {
    if (levelUpShowing || !levels.length) return;
    levelUpShowing = true;
    let data;
    try { data = await api("/api/progress"); } catch (e) { levelUpShowing = false; return; }
    const top = Math.max(...levels);
    const got = data.levels.filter(l => levels.includes(l.level));
    const unlocks = got.flatMap(l => l.unlocks);
    const cash = got.reduce((a, l) => a + Number(l.reward.money || 0), 0);
    const tools = got.flatMap(l => l.reward.tools || []).map(t => data.tool_titles[t] || t);
    const box = document.getElementById("lvlpop");
    haptic("success");
    box.innerHTML = `
        <div class="lp-card up">
            <div class="lp-big">${top}</div>
            <h2>Новый уровень!</h2>
            <p>Ты теперь «${safe(data.levels.find(l => l.level === top)?.title || "")}»</p>
            ${unlocks.length ? `<div class="lp-head">Открылось</div><div class="lp-list">${unlocks.map(u => `<div>${safe(u)}</div>`).join("")}</div>` : ""}
            ${cash || tools.length ? `<div class="lp-head">Награда</div><div class="lp-list gold">
                ${cash ? `<div><em>💰</em>+${money(cash)} на счёт</div>` : ""}
                ${tools.map(t => `<div><em>🎁</em>${safe(t)}</div>`).join("")}
            </div>` : ""}
            <button class="primary-button full" onclick="closeLvlPop()">Круто!</button>
        </div>`;
    box.classList.remove("hidden");
    try { await api("/api/progress/seen", { method: "POST" }); } catch (e) {}
    if (gameState) gameState.levelups = [];
    setTimeout(() => { levelUpShowing = false; }, 500);
    if (typeof Repair !== "undefined" && Repair.sfx?.success) try { Repair.sfx.success(); } catch (e) {}
}

function xpLine(d) {
    const pct = Math.min(100, d.need ? d.xp / d.need * 100 : 0);
    return `<div class="tk-bar"><i style="width:${pct}%"></i></div><small>${d.xp} / ${d.need} XP до ${d.level + 1} уровня</small>`;
}

function taskRowHTML(t, kind) {
    const pct = Math.min(100, t.goal ? t.value / t.goal * 100 : 0);
    const prog = t.money_goal ? `${money(t.value)} / ${money(t.goal)}` : `${t.value} / ${t.goal}`;
    const reward = `+${t.xp} XP${t.money ? `<span>+${money(t.money)}</span>` : ""}`;
    const right = t.claimed ? `<div class="tk-rw done">✓</div>`
        : t.ready ? `<button class="tk-claim" onclick="claimTask('${safe(t.id)}', this)">Забрать</button>`
        : `<div class="tk-rw">${reward}</div>`;
    return `
        <div class="tk ${t.ready ? "ready" : ""} ${t.claimed ? "got" : ""} ${t.locked ? "locked" : ""} ${kind}">
            <div class="tk-ic">${t.locked ? "🔒" : t.icon}</div>
            <div class="tk-b">
                <b>${safe(t.title)}</b>
                <small>${t.locked ? "Откроется после предыдущего" : safe(t.sub || prog)}</small>
                ${!t.claimed && !t.locked ? `<div class="tk-pb"><i style="width:${pct}%"></i></div>${t.sub ? `<small class="tk-prog">${prog}</small>` : ""}` : ""}
            </div>
            ${right}
        </div>`;
}

function resetsIn(iso) {
    const ms = new Date(iso).getTime() - Date.now();
    const h = Math.max(0, Math.floor(ms / 3600000)), m = Math.max(0, Math.floor(ms % 3600000 / 60000));
    return `обновятся через ${h} ч ${m} мин`;
}

async function loadTasks() {
    const box = document.getElementById("tasks-body");
    if (!box.innerHTML) box.innerHTML = "<p class='muted'>Загружаем задания...</p>";
    try {
        const d = await api("/api/tasks");
        const story = d.story.filter(t => !t.claimed);
        const storyDone = d.story.length - story.length;
        box.innerHTML = `
            <div class="tk-level" onclick="showScreen('profile')">
                <div class="tk-num">${d.level}<small>УР.</small></div>
                <div class="tk-lv"><b>${safe(d.title)}</b>${xpLine(d)}</div>
                <span class="tk-more">›</span>
            </div>
            ${d.next_unlocks ? `<div class="tk-next"><em>🔓</em><div>На <b>${d.next_unlocks.level} уровне</b> откроется: ${d.next_unlocks.items.map(x => safe(x.replace(/^\S+\s/, ""))).join(", ")}</div></div>` : ""}
            ${story.length ? `<div class="tk-sec"><b>📖 Путь перекупа</b><small>${storyDone} / ${d.story.length}</small></div>
                ${story.slice(0, 3).map(t => taskRowHTML(t, "story")).join("")}` : ""}
            <div class="tk-sec"><b>☀️ На сегодня</b><small>${resetsIn(d.daily_resets_at)}</small></div>
            ${d.daily.map(t => taskRowHTML(t, "daily")).join("")}
            <p class="tk-note">Задания «На сегодня» меняются каждый день в полночь по Москве — три новых случайных.</p>`;
        updateBadge("badge-tasks", d.ready);
    } catch (error) {
        box.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}

async function claimTask(id, btn) {
    if (btn) btn.disabled = true;
    try {
        const r = await api("/api/tasks/claim", { method: "POST", body: JSON.stringify({ id }) });
        toast(r.message, "success");
        haptic("success");
        await loadState();
        if (currentScreen === "achievements") await loadAchievements(); else await loadTasks();
    } catch (error) {
        toast(error.message, "error");
        if (btn) btn.disabled = false;
    }
}

async function loadProfile() {
    const box = document.getElementById("profile-body");
    if (!box.innerHTML) box.innerHTML = "<p class='muted'>Загружаем профиль...</p>";
    try {
        const d = await api("/api/progress");
        const st = gameState || {};
        const nick = st.nickname || telegramNick() || "Игрок";
        const profit = Number(st.total_profit || 0);
        const toolName = t => d.tool_titles[t] || t;
        box.innerHTML = `
            <div class="pf-card">
                <div class="pf-ava">${safe(nick.trim().charAt(0).toUpperCase())}<em>${d.level}</em></div>
                <div class="pf-info">
                    <b>${safe(nick)}</b>
                    <span>${safe(d.title)}</span>
                    <button class="pf-edit" onclick="openNickname(false)">✏️ Изменить ник</button>
                </div>
            </div>
            ${window.Empire ? Empire.profileHTML() : ""}
            <div class="tk-level static">
                <div class="tk-num">${d.level}<small>УР.</small></div>
                <div class="tk-lv"><b>Опыт</b>${xpLine(d)}</div>
            </div>
            <div class="pf-stats">
                <div><span>Сделок</span><b>${st.deals || 0}</b></div>
                <div><span>Прибыль</span><b class="${profit > 0 ? "plus" : profit < 0 ? "minus" : ""}">${profit ? (profit > 0 ? "+" : "−") + money(Math.abs(profit)) : money(0)}</b></div>
                <div><span>Гараж</span><b>${d.garage_used} / ${d.garage_slots}</b></div>
                <div><span>Машины до</span><b>${d.price_cap ? money(d.price_cap) : "∞"}</b></div>
            </div>
            <div class="tk-sec"><b>⭐ Уровни и награды</b><small>опыт за всё время: ${d.total_xp}</small></div>
            <div class="pf-road">
                ${d.levels.filter(l => l.unlocks.length || l.reward.money || l.level <= d.level + 1).map(l => {
                    const state = l.level < d.level ? "ok" : l.level === d.level ? "cur" : "lockd";
                    const reward = [l.reward.money ? `💰 +${money(l.reward.money)}` : "", ...(l.reward.tools || []).map(t => `🎁 ${toolName(t)}`)].filter(Boolean);
                    return `
                        <div class="pf-lv ${state}" data-n="${l.level}">
                            <div class="pf-lt"><b>${safe(l.title)}</b><small>${state === "ok" ? "✓ открыто" : state === "cur" ? "ты здесь" : `${l.total_xp} XP`}</small></div>
                            ${l.unlocks.length ? `<div class="pf-un">${l.unlocks.map(u => `<span>${safe(u)}</span>`).join("")}</div>` : ""}
                            ${reward.length ? `<div class="pf-rw">${reward.map(r => `<span>${safe(r)}</span>`).join("")}</div>` : ""}
                        </div>`;
                }).join("")}
            </div>`;
    } catch (error) {
        box.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}


async function loadAchievements() {
    const box = document.getElementById("ach-body");
    if (!box.innerHTML) box.innerHTML = "<p class='muted'>Загружаем достижения...</p>";
    try {
        const d = await api("/api/tasks");
        const list = [...d.achievements].sort((a, b) => (b.ready - a.ready) || (a.claimed - b.claimed));
        const done = d.achievements.filter(t => t.claimed).length;
        const TIERS = [[1, "", ""], [2, "🔥 Очень сложные", "для тех, кто играет всерьёз"], [3, "💎 Легендарные", "почти недостижимо"]];
        box.innerHTML = `
            <div class="ach-head"><b>${done} / ${d.achievements.length}</b><span>достижений получено</span>
                <div class="tk-bar"><i style="width:${d.achievements.length ? done / d.achievements.length * 100 : 0}%"></i></div></div>
            ${TIERS.map(([tier, title, sub]) => {
                const rows = list.filter(t => (t.tier || 1) === tier);
                if (!rows.length) return "";
                return `${title ? `<div class="tk-sec ach-tier t${tier}"><b>${title}</b><small>${sub}</small></div>` : ""}${rows.map(t => taskRowHTML(t, `ach t${tier}`)).join("")}`;
            }).join("")}`;
        updateBadge("badge-ach", d.ach_ready);
    } catch (error) {
        box.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}

// Блокируем «резиновую» прокрутку всей игры (iOS): листается только то, что реально длиннее экрана,
// и не дальше своих краёв.
(function lockBounce() {
    let lastX = 0, lastY = 0, axis = "";
    const scroller = (el) => {
        for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
            const st = getComputedStyle(el);
            if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 1) return el;
        }
        return document.scrollingElement || document.documentElement;
    };
    document.addEventListener("touchstart", (e) => {
        lastX = e.touches[0].clientX; lastY = e.touches[0].clientY; axis = "";
    }, { passive: true });
    document.addEventListener("touchmove", (e) => {
        if (e.touches.length > 1) return;
        const t = e.target;
        if (t.closest && t.closest("input[type=range], canvas, .no-bounce-lock")) return;
        const x = e.touches[0].clientX, y = e.touches[0].clientY;
        const dx = x - lastX, dy = y - lastY;
        lastX = x; lastY = y;
        if (!axis) axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        if (axis === "x" || dy === 0) return;
        const el = scroller(t);
        const isDoc = el === document.scrollingElement || el === document.documentElement;
        const top = isDoc ? window.scrollY : el.scrollTop;
        const max = isDoc ? document.documentElement.scrollHeight - window.innerHeight : el.scrollHeight - el.clientHeight;
        if (max <= 1 || (dy > 0 && top <= 0) || (dy < 0 && top >= max - 1)) {
            if (e.cancelable) e.preventDefault();
        }
    }, { passive: false });
})();


// ---------- Друзья: реферальная ссылка ----------
let inviteData = null;
async function loadInvite() {
    const list = document.getElementById("inv-list");
    try {
        inviteData = await api("/api/referrals");
        document.getElementById("inv-link").textContent = inviteData.link.replace("https://", "");
        document.getElementById("inv-count").textContent = inviteData.invited;
        document.getElementById("inv-done").textContent = inviteData.rewarded;
        document.getElementById("inv-earned").textContent = money(inviteData.earned);
        list.innerHTML = inviteData.friends.length ? inviteData.friends.map(f => `
            <div class="inv-row"><span>👤 ${safe(f.nick)}</span>
            <em class="${f.rewarded ? "ok" : ""}">${f.rewarded ? `+${money(inviteData.reward)}` : "ждём первую покупку"}</em></div>`).join("")
            : `<p class="muted small inv-empty">Пока никого. Отправь ссылку — первый миллион ждёт 💰</p>`;
    } catch (e) {
        list.innerHTML = `<p class="muted small">${safe(e.message || "Не удалось загрузить")}</p>`;
    }
}
function inviteText() {
    return "Го в «Перекуп» — симулятор перекупа в Телеграме 🚗 Покупай вёдра, чини и продавай дороже. Заходи по моей ссылке 👇";
}
async function copyInvite() {
    if (!inviteData) return;
    const text = inviteData.link;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
        const ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        try { ok = document.execCommand("copy"); } catch (e2) {}
        ta.remove();
    }
    tg?.HapticFeedback?.notificationOccurred?.(ok ? "success" : "error");
    toast(ok ? "Ссылка скопирована" : "Не получилось — зажми ссылку и скопируй вручную", ok ? "success" : "error");
}
function shareInvite() {
    if (!inviteData) return;
    const url = `https://t.me/share/url?url=${encodeURIComponent(inviteData.link)}&text=${encodeURIComponent(inviteText())}`;
    if (tg?.openTelegramLink) tg.openTelegramLink(url); else window.open(url, "_blank");
}

// ---------- Промокоды ----------
function renderPromo(items) {
    document.getElementById("promo-list").innerHTML = items.map(p =>
        `<div class="inv-row"><span>🏷️ ${safe(p.code)}</span><em class="ok">+${money(p.amount)}</em></div>`).join("");
}
function promoMsg(text, kind = "") {
    const el = document.getElementById("promo-msg");
    el.textContent = text; el.className = `promo-msg ${kind}`;
}
async function loadPromo() {
    promoMsg("");
    try { renderPromo((await api("/api/promo")).items); } catch (e) {}
}
let promoBusy = false;
async function redeemPromo(event) {
    event.preventDefault();
    const input = document.getElementById("promo-input"), btn = document.getElementById("promo-btn");
    const code = input.value.trim();
    if (promoBusy) return;
    if (!code) { promoMsg("Введи промокод", "bad"); input.focus(); return; }
    promoBusy = true; btn.disabled = true; promoMsg("");
    try {
        const d = await api("/api/promo", {method: "POST", body: JSON.stringify({code})});
        input.value = ""; input.blur();
        renderPromo(d.items);
        promoMsg(`+${money(d.amount)} на счёт!`, "ok");
        tg?.HapticFeedback?.notificationOccurred?.("success");
        loadState().catch(() => {});
    } catch (e) {
        promoMsg(e.message || "Не получилось", "bad");
        tg?.HapticFeedback?.notificationOccurred?.("error");
    } finally {
        promoBusy = false; btn.disabled = false;
    }
}
function openPromoChannel() {
    const url = "https://t.me/perekupappgame";
    if (tg?.openTelegramLink) tg.openTelegramLink(url); else window.open(url, "_blank");
}

// ---------- Подписка на соцсети: +250 000 ₽ ----------
let socialItems = [], socialWait = 15;
const socialOpenedAt = {};
async function loadSocial() {
    try { const d = await api("/api/social"); socialItems = d.items; socialWait = d.wait || 15; renderSocial(); }
    catch (e) { const el = document.getElementById("soc-list"); if (el) el.innerHTML = `<p class="muted small">${safe(e.message || "Не удалось загрузить")}</p>`; }
}
function renderSocial() {
    const el = document.getElementById("soc-list");
    if (!el) return;
    el.innerHTML = socialItems.map(s => {
        let btn;
        if (s.claimed) btn = `<button class="soc-btn done" disabled>✓ Получено</button>`;
        else if (s.opened) btn = `<button class="soc-btn claim" onclick="claimSocial('${s.key}')">Забрать +${money(s.reward)}</button>`;
        else btn = `<button class="soc-btn" onclick="openSocial('${s.key}')">Подписаться</button>`;
        return `<div class="soc-row"><span class="soc-ic">${s.icon}</span><b>${safe(s.title)}</b>${btn}</div>`;
    }).join("");
}
async function openSocial(key) {
    const s = socialItems.find(x => x.key === key);
    if (!s) return;
    if (tg?.openLink) tg.openLink(s.url); else window.open(s.url, "_blank");
    socialOpenedAt[key] = Date.now();
    try { const d = await api(`/api/social/${key}/open`, {method: "POST"}); socialItems = d.items; renderSocial(); } catch (e) {}
}
async function claimSocial(key) {
    try {
        const d = await api(`/api/social/${key}/claim`, {method: "POST"});
        socialItems = d.items; renderSocial();
        tg?.HapticFeedback?.notificationOccurred?.("success");
        toast(`+${money(d.reward)} на счёт. Спасибо за подписку!`, "success");
        if (typeof loadState === "function") loadState();
    } catch (e) {
        toast(e.message || "Не получилось", "error");
    }
}
