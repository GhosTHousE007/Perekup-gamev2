const tg = window.Telegram?.WebApp;

if (tg) {
    tg.ready();
    tg.expand();
}

const API = "";
const CHANNEL_URL = "https://t.me/perekupappgame";

let gameState = null;
let currentMarketTab = "selling";
let currentCarId = null;
let currentListingId = null;
let currentBuyerChatId = null;
let currentBuyerChats = [];
let currentBuyerInspected = false;
let currentBuyerState = {
    inspected: false,
    accepted: false,
    status: "active"
};
let gameUnlocked = false;
let subscriptionChecking = false;
let listingCarId = null;
let unreadMessagesCount = 0;
let unreadNotificationsCount = 0;

let liveUpdateTimer = null;
let liveUpdateRunning = false;
let previousMessagesCount = null;
let previousNotificationsCount = null;

let heartbeatTimer = null;
let heartbeatRunning = false;

// --------------------------------------------------
// ФОТОГРАФИИ АВТОМОБИЛЕЙ
// --------------------------------------------------

const CAR_IMAGES = {
    "ваз 2114": "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=900&auto=format&fit=crop",
    "ваз 2110": "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?w=900&auto=format&fit=crop",
    "ваз 2107": "https://images.unsplash.com/photo-1503736334956-4c8f8e92946d?w=900&auto=format&fit=crop",
    "лада": "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=900&auto=format&fit=crop",
    "bmw": "https://images.unsplash.com/photo-1555215695-3004980ad54e?w=900&auto=format&fit=crop",
    "mercedes": "https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?w=900&auto=format&fit=crop",
    "passat": "https://images.unsplash.com/photo-1542282088-72c9c27ed0cd?w=900&auto=format&fit=crop",
    "volkswagen": "https://images.unsplash.com/photo-1542282088-72c9c27ed0cd?w=900&auto=format&fit=crop",
    "camry": "https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb?w=900&auto=format&fit=crop",
    "toyota": "https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb?w=900&auto=format&fit=crop",
    "kia": "https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?w=900&auto=format&fit=crop",
    "rio": "https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?w=900&auto=format&fit=crop",
    "hyundai": "https://images.unsplash.com/photo-1507136566006-cfc505b114fc?w=900&auto=format&fit=crop",
    "audi": "https://images.unsplash.com/photo-1603584173870-7f23fdae1b7a?w=900&auto=format&fit=crop",
    "ford": "https://images.unsplash.com/photo-1494976388531-d1058494cdd8?w=900&auto=format&fit=crop",
    "honda": "https://images.unsplash.com/photo-1594070319944-7c0cbebb6f58?w=900&auto=format&fit=crop",
    "renault": "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=900&auto=format&fit=crop",
    "nissan": "https://images.unsplash.com/photo-1511919884226-fd3cad34687c?w=900&auto=format&fit=crop",
    "skoda": "https://images.unsplash.com/photo-1507136566006-cfc505b114fc?w=900&auto=format&fit=crop",
    "mazda": "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?w=900&auto=format&fit=crop",
    "chevrolet": "https://images.unsplash.com/photo-1552519507-da3b142c6e3d?w=900&auto=format&fit=crop",
    "default": "https://images.unsplash.com/photo-1503736334956-4c8f8e92946d?w=900&auto=format&fit=crop"
};

function getCarImage(car) {
    const name = String(car?.name || "").toLowerCase();

    for (const [model, url] of Object.entries(CAR_IMAGES)) {
        if (model !== "default" && name.includes(model)) {
            return url;
        }
    }

    return CAR_IMAGES.default;
}

function carImageHTML(car, className = "car-photo") {
    const url = getCarImage(car);

    return `
        <div class="${className}-wrap">
            <img
                class="${className}"
                src="${url}"
                alt="${safe(car?.name || "Автомобиль")}"
                loading="lazy"
                onerror="this.onerror=null;this.src='${CAR_IMAGES.default}'"
            >
        </div>
    `;
}

function createCarPhotoStyles() {
    if (document.getElementById("game-car-photo-styles")) return;

    const style = document.createElement("style");
    style.id = "game-car-photo-styles";

    style.textContent = `
        .car-photo-wrap {
            width: 100%;
            height: 185px;
            overflow: hidden;
            border-radius: 13px;
            margin-bottom: 13px;
            background: #20232a;
        }

        .car-photo {
            display: block;
            width: 100%;
            height: 100%;
            object-fit: cover;
            transition: transform .25s ease;
        }

        .car-card:active .car-photo {
            transform: scale(1.02);
        }

        .garage-car-photo-wrap,
        .favorite-car-photo-wrap,
        .listing-car-photo-wrap {
            width: 100%;
            height: 165px;
            overflow: hidden;
            border-radius: 13px;
            margin-bottom: 13px;
            background: #20232a;
        }

        .garage-car-photo,
        .favorite-car-photo,
        .listing-car-photo {
            display: block;
            width: 100%;
            height: 100%;
            object-fit: cover;
        }

        .listing-preview-photo-wrap {
            width: 100%;
            height: 180px;
            overflow: hidden;
            border-radius: 13px;
            margin-bottom: 14px;
            background: #20232a;
        }

        .listing-preview-photo {
            width: 100%;
            height: 100%;
            display: block;
            object-fit: cover;
        }

        .car-image-placeholder {
            display: flex;
            width: 100%;
            height: 100%;
            align-items: center;
            justify-content: center;
            color: #777;
            font-size: 45px;
        }

        @media (max-width: 380px) {
            .car-photo-wrap {
                height: 155px;
            }

            .garage-car-photo-wrap,
            .favorite-car-photo-wrap,
            .listing-car-photo-wrap {
                height: 145px;
            }
        }
    `;

    document.head.appendChild(style);
}

// --------------------------------------------------
// API И ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// --------------------------------------------------

function headers() {
    const result = { "Content-Type": "application/json" };

    if (tg?.initData) {
        result["X-Telegram-Init-Data"] = tg.initData;
    }

    return result;
}

async function api(path, options = {}) {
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
        throw new Error(data.detail || data.message || "Ошибка сервера");
    }

    return data;
}

function money(value) {
    return `${Number(value || 0).toLocaleString("ru-RU")} ₽`;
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

function dateText(value) {
    if (!value) return "Неизвестно";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Неизвестно";
    }

    return date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function shortDateText(value) {
    if (!value) return "";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "";
    }

    return date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
    });
}

// --------------------------------------------------
// СЧЁТЧИКИ НЕПРОЧИТАННОГО
// --------------------------------------------------

function updateBadge(elementId, count) {
    const element = document.getElementById(elementId);

    if (!element) return;

    const value = Number(count || 0);

    element.textContent = value > 99 ? "99+" : String(value);
    element.style.display = value > 0 ? "flex" : "none";
}

function updateUnreadBadges() {
    updateBadge("game-notification-badge", unreadNotificationsCount);
    updateBadge("game-messages-badge", unreadMessagesCount);
}

async function refreshUnreadCounts(showToasts = false) {
    try {
        const [messagesResult, notificationsResult] = await Promise.all([
            api("/api/messages"),
            api("/api/notifications/unread-count")
        ]);

        const chats = Array.isArray(messagesResult)
            ? messagesResult
            : (messagesResult.chats || messagesResult.messages || []);

        const newMessagesCount = chats.reduce((total, chat) => {
            return total + Number(chat.unread_count || 0);
        }, 0);

        const newNotificationsCount = Number(
            notificationsResult.count ??
            notificationsResult.unread_count ??
            notificationsResult.total ??
            0
        );

        if (
            showToasts &&
            previousMessagesCount !== null &&
            newMessagesCount > previousMessagesCount
        ) {
            toast("У тебя новое сообщение от покупателя!", "info");
        }

        if (
            showToasts &&
            previousNotificationsCount !== null &&
            newNotificationsCount > previousNotificationsCount
        ) {
            toast("У тебя новое игровое уведомление!", "info");
        }

        previousMessagesCount = newMessagesCount;
        previousNotificationsCount = newNotificationsCount;

        unreadMessagesCount = newMessagesCount;
        unreadNotificationsCount = newNotificationsCount;

        updateUnreadBadges();

    } catch (error) {
        console.warn("Не удалось обновить счётчики:", error);
    }
}

// --------------------------------------------------
// HEARTBEAT
// --------------------------------------------------

async function sendHeartbeat() {
    if (!gameUnlocked || heartbeatRunning) return;
    if (document.visibilityState === "hidden") return;

    heartbeatRunning = true;

    try {
        await api("/api/heartbeat", {
            method: "POST"
        });
    } catch (error) {
        console.warn("Не удалось отправить heartbeat:", error);
    } finally {
        heartbeatRunning = false;
    }
}

function startHeartbeat() {
    if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
    }

    sendHeartbeat();

    heartbeatTimer = setInterval(() => {
        sendHeartbeat();
    }, 5000);
}

// --------------------------------------------------
// АВТОМАТИЧЕСКОЕ ОБНОВЛЕНИЕ ИГРЫ
// --------------------------------------------------

async function updateGameLive() {
    if (!gameUnlocked || liveUpdateRunning) return;
    if (document.visibilityState === "hidden") return;

    liveUpdateRunning = true;

    try {
        await refreshUnreadCounts(true);

        const marketScreen = document.getElementById("screen-market");
        const listingsScreen = document.getElementById("screen-myListings");

        if (
            marketScreen?.classList.contains("active") &&
            currentMarketTab === "mine"
        ) {
            await loadMyListings(true);
        }

        if (listingsScreen?.classList.contains("active")) {
            await loadMyListings(true);
        }

        if (
            document.getElementById("screen-messages")
                ?.classList.contains("active")
        ) {
            await loadMessages(true);
        }

        if (
            document.getElementById("screen-notifications")
                ?.classList.contains("active")
        ) {
            await loadNotifications(true);
        }

    } catch (error) {
        console.warn("Ошибка автоматического обновления:", error);
    } finally {
        liveUpdateRunning = false;
    }
}

function startLiveUpdates() {
    if (liveUpdateTimer) {
        clearInterval(liveUpdateTimer);
    }

    liveUpdateTimer = setInterval(updateGameLive, 15000);
}

document.addEventListener("visibilitychange", () => {
    if (
        document.visibilityState === "visible" &&
        gameUnlocked
    ) {
        sendHeartbeat();
        updateGameLive();
    }
});

// --------------------------------------------------
// ВСПЛЫВАЮЩИЕ УВЕДОМЛЕНИЯ
// --------------------------------------------------

function createToastContainer() {
    if (document.getElementById("game-toast-container")) return;

    const style = document.createElement("style");

    style.textContent = `
        #game-toast-container {
            position: fixed;
            top: max(14px, env(safe-area-inset-top));
            left: 50%;
            transform: translateX(-50%);
            z-index: 999998;
            width: calc(100% - 28px);
            max-width: 430px;
            display: flex;
            flex-direction: column;
            gap: 9px;
            pointer-events: none;
        }

        .game-toast {
            display: flex;
            align-items: center;
            gap: 11px;
            padding: 14px 16px;
            border-radius: 15px;
            background: #252830;
            border: 1px solid #41444e;
            color: #fff;
            box-shadow: 0 8px 28px rgba(0,0,0,.35);
            font-size: 14px;
            line-height: 1.4;
            animation: toast-in .25s ease-out;
            pointer-events: auto;
        }

        .game-toast-icon {
            flex: 0 0 27px;
            width: 27px;
            height: 27px;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: 9px;
            background: rgba(231,167,43,.16);
            font-size: 16px;
        }

        .game-toast-message {
            flex: 1;
            min-width: 0;
            overflow-wrap: anywhere;
        }

        .game-toast-close {
            border: 0;
            background: transparent;
            color: #aeb1ba;
            font-size: 20px;
            padding: 0 2px;
            cursor: pointer;
        }

        .game-toast.toast-error {
            border-color: #8d4141;
        }

        .game-toast.toast-success {
            border-color: #527d56;
        }

        @keyframes toast-in {
            from {
                opacity: 0;
                transform: translateY(-12px);
            }
            to {
                opacity: 1;
                transform: translateY(0);
            }
        }

        @keyframes toast-out {
            to {
                opacity: 0;
                transform: translateY(-10px);
            }
        }
    `;

    document.head.appendChild(style);

    const container = document.createElement("div");
    container.id = "game-toast-container";

    document.body.appendChild(container);
}

function toast(message, type = "info", duration = 3500) {
    createToastContainer();

    const container = document.getElementById("game-toast-container");
    const element = document.createElement("div");

    const icons = {
        info: "🔔",
        success: "✅",
        error: "⚠️"
    };

    element.className = `game-toast toast-${type}`;

    element.innerHTML = `
        <div class="game-toast-icon">${icons[type] || icons.info}</div>
        <div class="game-toast-message">${safe(message)}</div>
        <button class="game-toast-close" type="button" aria-label="Закрыть">×</button>
    `;

    element.querySelector(".game-toast-close").addEventListener("click", () => {
        element.remove();
    });

    container.appendChild(element);

    while (container.children.length > 4) {
        container.firstElementChild.remove();
    }

    setTimeout(() => {
        if (!element.isConnected) return;

        element.style.animation = "toast-out .2s ease forwards";

        setTimeout(() => element.remove(), 220);
    }, duration);
}

function notify(message) {
    toast(message, "info");
}

// --------------------------------------------------
// КНОПКА УВЕДОМЛЕНИЙ В ШАПКЕ
// --------------------------------------------------

function createNotificationButton() {
    if (document.getElementById("game-notification-button")) return;

    const topbar = document.querySelector(".topbar");

    if (!topbar) return;

    const style = document.createElement("style");

    style.textContent = `
        .game-notification-button {
            position: relative;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 42px;
            height: 42px;
            margin-left: auto;
            margin-right: 8px;
            border: 1px solid #3b3e47;
            border-radius: 12px;
            background: #24262d;
            color: #fff;
            font-size: 19px;
            cursor: pointer;
            flex-shrink: 0;
        }

        .game-notification-button:active {
            transform: scale(.95);
        }

        .game-unread-badge {
            position: absolute;
            top: -5px;
            right: -5px;
            min-width: 19px;
            height: 19px;
            padding: 0 5px;
            display: none;
            align-items: center;
            justify-content: center;
            border-radius: 20px;
            background: #e34d4d;
            color: #fff;
            border: 2px solid #17191e;
            font-size: 10px;
            line-height: 1;
            font-weight: 900;
        }

        .message-card {
            position: relative;
            display: flex;
            align-items: center;
            gap: 13px;
            padding: 15px;
            margin-bottom: 11px;
            border-radius: 15px;
            background: #24262d;
            border: 1px solid #393c45;
            cursor: pointer;
            transition: border-color .2s, transform .15s;
        }

        .message-card:active {
            transform: scale(.99);
        }

        .message-card.unread {
            border-color: #9b762d;
            background: #292820;
        }

        .message-avatar {
            width: 45px;
            height: 45px;
            flex: 0 0 45px;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: 14px;
            background: #353842;
            font-size: 22px;
        }

        .message-card-content {
            flex: 1;
            min-width: 0;
        }

        .message-card-title {
            color: #fff;
            font-weight: 800;
            font-size: 15px;
            margin-bottom: 4px;
        }

        .message-card-preview {
            color: #aeb1ba;
            font-size: 13px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .message-card-car {
            color: #d7a744;
            font-size: 11px;
            margin-top: 5px;
        }

        .message-card-time {
            color: #858994;
            font-size: 10px;
            white-space: nowrap;
            align-self: flex-start;
        }

        .message-card-badge {
            min-width: 19px;
            height: 19px;
            padding: 0 5px;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: 20px;
            background: #e34d4d;
            color: #fff;
            font-size: 10px;
            font-weight: 900;
        }

        .message-card-side {
            display: flex;
            flex-direction: column;
            align-items: flex-end;
            gap: 8px;
        }

        .game-messages-nav-badge {
            position: absolute;
            top: -5px;
            right: -5px;
            min-width: 18px;
            height: 18px;
            padding: 0 4px;
            display: none;
            align-items: center;
            justify-content: center;
            border-radius: 20px;
            background: #e34d4d;
            color: #fff;
            font-size: 10px;
            font-weight: 900;
        }
    `;

    document.head.appendChild(style);

    const button = document.createElement("button");

    button.id = "game-notification-button";
    button.type = "button";
    button.className = "game-notification-button";
    button.title = "Уведомления";
    button.setAttribute("aria-label", "Открыть уведомления");

    button.innerHTML = `
        <span class="game-notification-icon">🔔</span>
        <span id="game-notification-badge" class="game-unread-badge"></span>
    `;

    button.addEventListener("click", () => {
        showScreen("notifications");
    });

    const settingsButton = topbar.querySelector("button");

    if (settingsButton) {
        topbar.insertBefore(button, settingsButton);
    } else {
        topbar.appendChild(button);
    }

    createMessagesNavBadge();
    updateUnreadBadges();
}

function createMessagesNavBadge() {
    const navItems = document.querySelectorAll(".nav-item");
    const messagesNav = navItems[3];

    if (!messagesNav || document.getElementById("game-messages-badge")) {
        return;
    }

    if (getComputedStyle(messagesNav).position === "static") {
        messagesNav.style.position = "relative";
    }

    const badge = document.createElement("span");

    badge.id = "game-messages-badge";
    badge.className = "game-messages-nav-badge";

    messagesNav.appendChild(badge);
}

// --------------------------------------------------
// ОБЯЗАТЕЛЬНАЯ ПОДПИСКА И ЗАГРУЗКА
// --------------------------------------------------

function createSubscriptionScreen() {
    if (document.getElementById("subscription-gate")) return;

    const style = document.createElement("style");

    style.textContent = `
        #subscription-gate {
            position: fixed;
            inset: 0;
            z-index: 999999;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 24px;
            box-sizing: border-box;
            background: #101114;
            color: #ffffff;
            font-family: inherit;
            overflow-y: auto;
        }

        #subscription-gate * {
            box-sizing: border-box;
        }

        .subscription-card {
            width: 100%;
            max-width: 420px;
            padding: 30px 22px;
            border-radius: 22px;
            background: #1b1d22;
            border: 1px solid #34363d;
            text-align: center;
            box-shadow: 0 15px 50px rgba(0,0,0,.35);
        }

        .subscription-logo {
            font-size: 55px;
            margin-bottom: 12px;
        }

        .subscription-title {
            font-size: 25px;
            line-height: 1.2;
            font-weight: 900;
            margin: 0 0 14px;
        }

        .subscription-description {
            color: #b7bac3;
            font-size: 15px;
            line-height: 1.55;
            margin: 0 0 24px;
        }

        .subscription-button {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 100%;
            min-height: 52px;
            border: 0;
            border-radius: 13px;
            padding: 13px 16px;
            margin-top: 12px;
            font-size: 16px;
            font-weight: 800;
            cursor: pointer;
            text-decoration: none;
        }

        .subscription-button:disabled {
            opacity: .6;
            cursor: wait;
        }

        .subscription-button-primary {
            background: #e7a72b;
            color: #171717;
        }

        .subscription-button-secondary {
            background: #30333b;
            color: #ffffff;
        }

        .subscription-status {
            min-height: 24px;
            margin-top: 17px;
            color: #c3c6ce;
            font-size: 13px;
            line-height: 1.4;
        }

        .subscription-progress-wrap {
            display: none;
            margin-top: 28px;
        }

        .subscription-progress-title {
            font-size: 17px;
            font-weight: 800;
            margin-bottom: 15px;
        }

        .subscription-progress-track {
            width: 100%;
            height: 13px;
            border-radius: 20px;
            background: #383b43;
            overflow: hidden;
        }

        .subscription-progress-fill {
            width: 0%;
            height: 100%;
            border-radius: 20px;
            background: linear-gradient(90deg, #e49b20, #ffd36a);
            transition: width .12s linear;
        }

        .subscription-progress-percent {
            margin-top: 11px;
            font-size: 22px;
            font-weight: 900;
            color: #ffd36a;
        }

        .subscription-loading-text {
            margin-top: 9px;
            font-size: 13px;
            color: #aeb1ba;
        }

        .subscription-spinner {
            display: inline-block;
            width: 15px;
            height: 15px;
            border: 2px solid rgba(255,255,255,.25);
            border-top-color: #ffffff;
            border-radius: 50%;
            animation: subscription-spin .7s linear infinite;
            vertical-align: middle;
            margin-right: 7px;
        }

        @keyframes subscription-spin {
            to { transform: rotate(360deg); }
        }
    `;

    document.head.appendChild(style);

    const gate = document.createElement("div");

    gate.id = "subscription-gate";

    gate.innerHTML = `
        <div class="subscription-card">
            <div class="subscription-logo">🚨🚘</div>

            <h1 class="subscription-title">ПЕРЕКУП</h1>

            <p class="subscription-description">
                Чтобы играть, подпишись на наш Telegram-канал.
                После проверки подписки откроется игра.
            </p>

            <a
                id="subscription-channel-button"
                class="subscription-button subscription-button-primary"
                href="${CHANNEL_URL}"
            >
                Подписаться на канал
            </a>

            <button
                id="subscription-check-button"
                class="subscription-button subscription-button-secondary"
                type="button"
            >
                Проверить подписку
            </button>

            <div
                id="subscription-status"
                class="subscription-status"
            >
                После подписки нажми кнопку проверки.
            </div>

            <div
                id="subscription-progress-wrap"
                class="subscription-progress-wrap"
            >
                <div class="subscription-progress-title">
                    Подготавливаем игру...
                </div>

                <div class="subscription-progress-track">
                    <div
                        id="subscription-progress-fill"
                        class="subscription-progress-fill"
                    ></div>
                </div>

                <div
                    id="subscription-progress-percent"
                    class="subscription-progress-percent"
                >
                    0%
                </div>

                <div class="subscription-loading-text">
                    Загружаем твой игровой профиль
                </div>
            </div>
        </div>
    `;

    document.body.appendChild(gate);
    document.body.style.overflow = "hidden";

    document.getElementById("subscription-channel-button")
        .addEventListener("click", event => {
            event.preventDefault();

            if (tg?.openTelegramLink) {
                tg.openTelegramLink(CHANNEL_URL);
            } else {
                window.open(CHANNEL_URL, "_blank");
            }
        });

    document.getElementById("subscription-check-button")
        .addEventListener("click", checkSubscription);
}

function setSubscriptionStatus(message) {
    const element = document.getElementById("subscription-status");

    if (element) {
        element.textContent = message;
    }
}

async function checkSubscription() {
    if (subscriptionChecking || gameUnlocked) return;

    subscriptionChecking = true;

    const button = document.getElementById("subscription-check-button");

    if (button) {
        button.disabled = true;
        button.innerHTML = `
            <span class="subscription-spinner"></span>
            Проверяем...
        `;
    }

    setSubscriptionStatus("Проверяем подписку через Telegram...");

    try {
        if (!tg?.initData) {
            throw new Error("Открой игру через Telegram, чтобы проверить подписку.");
        }

        const result = await api("/api/subscription");

        if (!result.subscribed) {
            setSubscriptionStatus(
                "Подписка не найдена. Подпишись на канал и попробуй ещё раз."
            );

            if (button) {
                button.disabled = false;
                button.textContent = "Проверить подписку";
            }

            return;
        }

        setSubscriptionStatus("Подписка подтверждена!");

        await startGameLoading();

    } catch (error) {
        console.error("Ошибка проверки подписки:", error);

        setSubscriptionStatus(error.message || "Не удалось проверить подписку.");

        if (button) {
            button.disabled = false;
            button.textContent = "Проверить подписку";
        }
    } finally {
        subscriptionChecking = false;
    }
}

async function startGameLoading() {
    const channelButton = document.getElementById("subscription-channel-button");
    const checkButton = document.getElementById("subscription-check-button");
    const status = document.getElementById("subscription-status");
    const progressWrap = document.getElementById("subscription-progress-wrap");
    const progressFill = document.getElementById("subscription-progress-fill");
    const progressPercent = document.getElementById("subscription-progress-percent");

    if (channelButton) channelButton.style.display = "none";
    if (checkButton) checkButton.style.display = "none";
    if (status) status.style.display = "none";
    if (progressWrap) progressWrap.style.display = "block";

    let progress = 0;

    const progressTimer = setInterval(() => {
        if (progress < 90) {
            progress += Math.random() * 5 + 1;
            progress = Math.min(progress, 90);

            if (progressFill) progressFill.style.width = `${progress}%`;
            if (progressPercent) progressPercent.textContent = `${Math.floor(progress)}%`;
        }
    }, 100);

    try {
        await loadState();
        await refreshUnreadCounts();

        progress = 100;

        if (progressFill) progressFill.style.width = "100%";
        if (progressPercent) progressPercent.textContent = "100%";

        await new Promise(resolve => setTimeout(resolve, 450));

        gameUnlocked = true;

        startHeartbeat();

        const gate = document.getElementById("subscription-gate");

        if (gate) {
            gate.remove();
        }

        document.body.style.overflow = "";

        createCarPhotoStyles();
        createBuyerStatusStyles();
        createNotificationButton();
        showScreen("home");
        startLiveUpdates();

    } catch (error) {
        console.error("Ошибка загрузки игры:", error);
        setSubscriptionStatus("Не удалось загрузить игру. Попробуй ещё раз.");

        if (channelButton) channelButton.style.display = "";
        if (checkButton) {
            checkButton.style.display = "";
            checkButton.disabled = false;
            checkButton.textContent = "Проверить подписку";
        }

        if (status) status.style.display = "";
        if (progressWrap) progressWrap.style.display = "none";
    } finally {
        clearInterval(progressTimer);
    }
}

// --------------------------------------------------
// ПЕРЕКЛЮЧЕНИЕ ЭКРАНОВ
// --------------------------------------------------

function showScreen(name) {
    if (!gameUnlocked) return;

    document.querySelectorAll(".screen").forEach(screen => {
        screen.classList.remove("active");
    });

    const screen = document.getElementById(`screen-${name}`);

    if (screen) {
        screen.classList.add("active");
    }

    document.querySelectorAll(".nav-item").forEach(item => {
        item.classList.remove("active");
    });

    const nav = {
        home: 0,
        market: 2,
        messages: 3
    };

    if (nav[name] !== undefined) {
        document.querySelectorAll(".nav-item")[nav[name]]?.classList.add("active");
    }

    if (name === "home") loadState();
    if (name === "market") loadMarket();
    if (name === "garage") loadGarage();
    if (name === "favorites") loadFavorites();
    if (name === "notifications") loadNotifications();
    if (name === "messages") loadMessages();
}

function showScreenWithoutReload(name) {
    document.querySelectorAll(".screen").forEach(screen => {
        screen.classList.remove("active");
    });

    document.getElementById(`screen-${name}`)?.classList.add("active");
}

// --------------------------------------------------
// ГЛАВНЫЙ ЭКРАН
// --------------------------------------------------

async function loadState() {
    try {
        gameState = await api("/api/state");

        const balance = document.getElementById("balance");
        const level = document.getElementById("level");
        const xpText = document.getElementById("xp-text");
        const xpBar = document.getElementById("xp-bar");

        if (balance) balance.textContent = money(gameState.balance);
        if (level) level.textContent = gameState.level;

        const xp = Number(gameState.xp || 0);
        const next = Number(gameState.next_level_xp || 500);
        const percent = Math.min(100, next ? xp / next * 100 : 0);

        if (xpText) xpText.textContent = `${xp} / ${next} XP`;
        if (xpBar) xpBar.style.width = `${percent}%`;

        return true;
    } catch (error) {
        console.error(error);

        if (gameUnlocked) {
            notify(error.message);
        }

        throw error;
    }
}

// --------------------------------------------------
// ДОСКА ОБЪЯВЛЕНИЙ
// --------------------------------------------------

function switchMarketTab(tab) {
    currentMarketTab = tab;

    const sellingTab = document.getElementById("market-tab-selling");
    const mineTab = document.getElementById("market-tab-mine");
    const marketList = document.getElementById("market-list");
    const myListings = document.getElementById("my-listings");
    const title = document.getElementById("market-section-title");
    const description = document.getElementById("market-section-description");

    sellingTab?.classList.toggle("active", tab === "selling");
    mineTab?.classList.toggle("active", tab === "mine");

    marketList?.classList.toggle("hidden", tab !== "selling");
    myListings?.classList.toggle("hidden", tab !== "mine");

    if (title) {
        title.textContent =
            tab === "selling" ? "Машины ИИ-продавцов" : "Твои объявления";
    }

    if (description) {
        description.textContent =
            tab === "selling"
                ? "Выбирай автомобиль и торгуйся с продавцом"
                : "Просмотры, избранное и обращения ИИ-покупателей";
    }

    if (tab === "selling") {
        loadMarketCars();
    } else {
        loadMyListings();
    }
}

async function loadMarket() {
    showScreenWithoutReload("market");
    switchMarketTab(currentMarketTab);
}

async function loadMarketCars() {
    const container = document.getElementById("market-list");

    if (!container) return;

    container.innerHTML = "<p class='muted'>Загружаем автомобили...</p>";

    try {
        const cars = await api("/api/listings?type=selling");
        const favorites = await api("/api/favorites");
        const favoriteIds = new Set(favorites.map(car => Number(car.id)));

        if (!cars.length) {
            container.innerHTML = "<p class='muted'>Пока нет автомобилей от ИИ-продавцов.</p>";
            return;
        }

        container.innerHTML = cars.map(car => `
            <article class="car-card">
                ${carImageHTML(car)}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(car.name)}</h3>
                        <p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p>
                    </div>

                    <button
                        class="favorite-toggle ${favoriteIds.has(Number(car.id)) ? "selected" : ""}"
                        onclick="toggleFavorite(${Number(car.id)})"
                        aria-label="Добавить в избранное"
                    >
                        ${favoriteIds.has(Number(car.id)) ? "♥" : "♡"}
                    </button>
                </div>

                <div class="car-condition">${safe(car.condition || "Состояние не указано")}</div>

                <p class="muted">${safe(car.description || "")}</p>

                <div class="car-card-bottom">
                    <strong>${money(car.price)}</strong>

                    <button class="primary-button" onclick="openSellerChat(${Number(car.id)})">
                        Связаться с продавцом
                    </button>
                </div>

                <p class="muted">Продавец: ${safe(car.seller_name || "ИИ-продавец")}</p>
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}

// --------------------------------------------------
// МОИ ОБЪЯВЛЕНИЯ И СТАТИСТИКА
// --------------------------------------------------

async function loadMyListings(silent = false) {
    const container = document.getElementById("my-listings");

    if (!container) return;

    if (!silent) {
        container.innerHTML = "<p class='muted'>Загружаем твои объявления...</p>";
    }

    try {
        const listings = await api("/api/my-listings");

        if (!listings.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">📢</div>
                    <h3>У тебя пока нет объявлений</h3>
                    <p>Выставь автомобиль из гаража. Его смогут увидеть ИИ-покупатели.</p>

                    <button class="primary-button" onclick="showScreen('garage')">
                        Перейти в гараж
                    </button>
                </div>
            `;
            return;
        }

        container.innerHTML = listings.map(item => `
            <article class="car-card">
                ${carImageHTML(item, "listing-car-photo")}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(item.name)}</h3>
                        <p>${safe(item.year)} год · ${Number(item.mileage || 0).toLocaleString("ru-RU")} км</p>
                    </div>

                    <span class="listing-status">Опубликовано</span>
                </div>

                <strong class="listing-price">${money(item.price)}</strong>

                <div class="listing-stat-grid">
                    <div class="listing-stat">
                        <span>👁 Просмотры</span>
                        <strong>${Number(item.views || 0)}</strong>
                    </div>

                    <div class="listing-stat">
                        <span>♥ Избранное</span>
                        <strong>${Number(item.favorites || 0)}</strong>
                    </div>

                    <div class="listing-stat">
                        <span>💬 Обращения</span>
                        <strong>${Number(item.contacts || 0)}</strong>
                    </div>
                </div>

                <p class="muted">Опубликовано: ${dateText(item.created_at)}</p>

                <div class="car-card-actions">
                    <button
                        class="primary-button"
                        onclick="openBuyerChats(${Number(item.listing_id || item.id)})"
                    >
                        Покупатели
                    </button>

                    <button
                        class="secondary-button"
                        onclick="removeListing(${Number(item.car_id)})"
                    >
                        Снять объявление
                    </button>
                </div>
            </article>
        `).join("");
    } catch (error) {
        if (!silent) {
            container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
        } else {
            console.warn("Не удалось обновить объявления:", error);
        }
    }
}

// --------------------------------------------------
// ИЗБРАННОЕ
// --------------------------------------------------

async function toggleFavorite(carId) {
    try {
        const result = await api("/api/favorites/toggle", {
            method: "POST",
            body: JSON.stringify({ car_id: carId })
        });

        toast(
            result.added ? "Добавлено в избранное" : "Удалено из избранного",
            "success"
        );

        if (currentMarketTab === "selling") {
            loadMarketCars();
        }
    } catch (error) {
        toast(error.message, "error");
    }
}

function showFavorites() {
    showScreen("favorites");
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
            <article class="car-card">
                ${carImageHTML(car, "favorite-car-photo")}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(car.name)}</h3>
                        <p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p>
                    </div>

                    <button
                        class="favorite-toggle selected"
                        onclick="toggleFavorite(${Number(car.id)}); setTimeout(loadFavorites, 250);"
                    >
                        ♥
                    </button>
                </div>

                <strong>${money(car.price)}</strong>

                <p class="muted">${safe(car.description || "")}</p>

                ${car.status === "market"
                    ? `<button class="primary-button" onclick="openSellerChat(${Number(car.id)})">Открыть продавца</button>`
                    : `<p class="muted">Этот автомобиль больше не продаётся.</p>`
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

                    <button class="primary-button" onclick="showScreen('market')">
                        На доску объявлений
                    </button>
                </div>
            `;
            return;
        }

        container.innerHTML = cars.map(car => `
            <article class="car-card">
                ${carImageHTML(car, "garage-car-photo")}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(car.name)}</h3>
                        <p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p>
                    </div>

                    <span class="listing-status">
                        ${car.is_listed ? "На продаже" : "В гараже"}
                    </span>
                </div>

                <p class="muted">${safe(car.condition || "")}</p>

                <div class="car-card-actions">
                    ${car.is_listed
                        ? `<button class="secondary-button" onclick="openMyOffers()">Статистика объявления</button>`
                        : `<button class="primary-button" onclick="prepareListing(${Number(car.id)})">Выставить на продажу</button>`
                    }
                </div>
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<p class='muted'>${safe(error.message)}</p>`;
    }
}

function openMyOffers() {
    showScreen("market");
    switchMarketTab("mine");
}

// --------------------------------------------------
// СОЗДАНИЕ ОБЪЯВЛЕНИЯ
// --------------------------------------------------

async function prepareListing(carId) {
    try {
        const state = await api("/api/state");
        const car = (state.garage || []).find(
            item => Number(item.id) === Number(carId)
        );

        if (!car) {
            notify("Автомобиль не найден в гараже");
            return;
        }

        listingCarId = carId;

        const info = document.getElementById("listing-car-info");
        const priceInput = document.getElementById("listing-price");

        if (info) {
            info.innerHTML = `
                ${carImageHTML(car, "listing-preview-photo")}
                <h3>${safe(car.name)}</h3>
                <p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p>
                <p>${safe(car.condition || "")}</p>
            `;
        }

        if (priceInput) priceInput.value = "";

        showScreen("createListing");
    } catch (error) {
        notify(error.message);
    }
}

async function createListing() {
    const priceInput = document.getElementById("listing-price");
    const price = Number(priceInput?.value);

    if (!listingCarId) {
        notify("Сначала выбери автомобиль");
        return;
    }

    if (!Number.isFinite(price) || price <= 0) {
        notify("Укажи корректную цену");
        return;
    }

    try {
        await api("/api/listings/create", {
            method: "POST",
            body: JSON.stringify({
                car_id: listingCarId,
                price
            })
        });

        listingCarId = null;

        toast("Объявление опубликовано!", "success");

        showScreen("market");
        switchMarketTab("mine");
    } catch (error) {
        toast(error.message, "error");
    }
}

async function removeListing(carId) {
    const confirmed = confirm("Снять автомобиль с продажи?");

    if (!confirmed) return;

    try {
        await api("/api/listings/remove", {
            method: "POST",
            body: JSON.stringify({ car_id: carId })
        });

        toast("Объявление снято", "success");

        loadMyListings();
        loadGarage();
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// ПЕРЕГОВОРЫ С ИИ-ПРОДАВЦОМ
// --------------------------------------------------

async function openSellerChat(carId) {
    try {
        currentCarId = carId;

        const result = await api("/api/chat/open", {
            method: "POST",
            body: JSON.stringify({ car_id: carId })
        });

        const title = document.getElementById("chat-title");

        if (title) {
            title.textContent = result.car.seller_name || "ИИ-продавец";
        }

        const info = document.getElementById("chat-car-info");

        if (info) {
            info.innerHTML = `
                ${carImageHTML(result.car, "listing-preview-photo")}
                <h3>${safe(result.car.name)}</h3>
                <p>${safe(result.car.year)} год · ${Number(result.car.mileage || 0).toLocaleString("ru-RU")} км</p>
                <p>${safe(result.car.description || "")}</p>
            `;
        }

        updateSellerPrice(result.current_price ?? result.price);

        const messages = result.messages || [];
        const container = document.getElementById("chat-messages");

        if (container) {
            container.innerHTML = messages.map(renderMessage).join("");
        }

        showScreen("chat");
        scrollChat("chat-messages");
    } catch (error) {
        toast(error.message, "error");
    }
}

function updateSellerPrice(price) {
    const element = document.getElementById("chat-price");

    if (element) {
        element.textContent = money(price);
    }
}

function renderMessage(message) {
    const isPlayer = message.sender === "player";

    return `
        <div class="message ${isPlayer ? "message-player" : "message-ai"}">
            <div class="message-author">${isPlayer ? "Ты" : "ИИ-продавец"}</div>
            <div>${safe(message.message)}</div>
        </div>
    `;
}

function scrollChat(id) {
    const element = document.getElementById(id);

    if (element) {
        element.scrollTop = element.scrollHeight;
    }
}

async function sendChatMessage() {
    const input = document.getElementById("chat-input");
    const message = input?.value.trim();

    if (!message || !currentCarId) return;

    input.value = "";

    const container = document.getElementById("chat-messages");

    if (container) {
        container.insertAdjacentHTML("beforeend", renderMessage({
            sender: "player",
            message
        }));

        scrollChat("chat-messages");
    }

    try {
        const result = await api(`/api/chat/${currentCarId}`, {
            method: "POST",
            body: JSON.stringify({ message })
        });

        if (container) {
            container.insertAdjacentHTML("beforeend", renderMessage({
                sender: "seller",
                message: result.reply
            }));
        }

        updateSellerPrice(result.current_price ?? result.price);

        scrollChat("chat-messages");
    } catch (error) {
        toast(error.message, "error");
    }
}

async function inspectCar() {
    if (!currentCarId) return;

    try {
        const result = await api("/api/inspect", {
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
        });

        toast(
            `Осмотр завершён. Состояние: ${result.condition}. Пробег: ${Number(result.mileage).toLocaleString("ru-RU")} км. ${result.description || ""}`,
            "success",
            6000
        );
    } catch (error) {
        toast(error.message, "error");
    }
}

async function buyCar() {
    if (!currentCarId) return;

    const priceElement = document.getElementById("chat-price");
    const price = priceElement?.textContent || "указанную цену";

    if (!confirm(`Купить автомобиль за ${price}?`)) return;

    try {
        const result = await api("/api/buy", {
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
        });

        toast(result.message || "Автомобиль куплен!", "success");

        currentCarId = null;

        await loadState();
        showScreen("garage");
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// СПИСОК ПОКУПАТЕЛЕЙ ПО ОБЪЯВЛЕНИЮ
// --------------------------------------------------

async function openBuyerChats(listingId) {
    try {
        currentListingId = listingId;

        const result = await api("/api/buyer-chat/open", {
            method: "POST",
            body: JSON.stringify({ car_id: listingId })
        });

        currentBuyerChats = result.chats || [];

        const container = document.getElementById("buyer-chats-list");

        if (!container) return;

        if (!currentBuyerChats.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">💬</div>
                    <h3>Пока нет покупателей</h3>
                    <p>ИИ-покупатели будут находить объявление постепенно.</p>
                </div>
            `;
        } else {
            container.innerHTML = currentBuyerChats.map(chat => `
                <article class="car-card">
                    <h3>${safe(chat.buyer_name)}</h3>
                    <p>Бюджет: ${money(chat.budget)}</p>
                    <strong>Предложение: ${money(chat.offer)}</strong>

                    <button
                        class="primary-button"
                        onclick="openBuyerChat(${Number(chat.id)})"
                    >
                        Открыть диалог
                    </button>
                </article>
            `).join("");
        }

        showScreen("buyerChats");
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// ОБЩИЙ СПИСОК СООБЩЕНИЙ
// --------------------------------------------------

async function loadMessages(silent = false) {
    const container = document.getElementById("messages-list");

    if (!container) return;

    if (!silent) {
        container.innerHTML = "<p class='muted'>Загружаем диалоги...</p>";
    }

    try {
        const result = await api("/api/messages");

        const chats = Array.isArray(result)
            ? result
            : (result.chats || result.messages || []);

        const newCount = chats.reduce((total, chat) => {
            return total + Number(chat.unread_count || 0);
        }, 0);

        unreadMessagesCount = newCount;
        updateUnreadBadges();

        if (!chats.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">💬</div>
                    <h3>Пока нет сообщений</h3>
                    <p>
                        Когда ИИ-покупатели заинтересуются твоими автомобилями,
                        здесь появятся отдельные диалоги с ними.
                    </p>
                </div>
            `;
            return;
        }

        container.innerHTML = chats.map(chat => {
            const unread = Number(chat.unread_count || 0);
            const buyerName = chat.buyer_name || "ИИ-покупатель";
            const preview =
                chat.last_message ||
                chat.last_message_text ||
                "Начните общение";

            const carName =
                chat.car_name ||
                chat.listing_name ||
                chat.vehicle_name ||
                "Автомобиль";

            return `
                <article
                    class="message-card ${unread > 0 ? "unread" : ""}"
                    onclick="openBuyerChat(${Number(chat.id)})"
                >
                    <div class="message-avatar">👤</div>

                    <div class="message-card-content">
                        <div class="message-card-title">${safe(buyerName)}</div>
                        <div class="message-card-preview">${safe(preview)}</div>
                        <div class="message-card-car">🚗 ${safe(carName)}</div>
                    </div>

                    <div class="message-card-side">
                        <div class="message-card-time">
                            ${shortDateText(chat.updated_at || chat.last_message_at || chat.created_at)}
                        </div>

                        ${unread > 0
                            ? `<span class="message-card-badge">${unread > 99 ? "99+" : unread}</span>`
                            : ""
                        }
                    </div>
                </article>
            `;
        }).join("");

    } catch (error) {
        console.error("Ошибка загрузки сообщений:", error);

        if (!silent) {
            container.innerHTML = `
                <div class="empty-state">
                    <h3>Не удалось загрузить сообщения</h3>
                    <p>${safe(error.message)}</p>
                    <button class="primary-button" onclick="loadMessages()">
                        Повторить
                    </button>
                </div>
            `;
        }
    }
}

// --------------------------------------------------
// ЧАТ С ИИ-ПОКУПАТЕЛЕМ
// --------------------------------------------------

function createBuyerStatusStyles() {
    if (document.getElementById("buyer-status-styles")) return;

    const style = document.createElement("style");
    style.id = "buyer-status-styles";

    style.textContent = `
        .buyer-deal-status {
            margin-top: 10px;
            padding: 11px 13px;
            border-radius: 12px;
            font-size: 13px;
            line-height: 1.4;
            border: 1px solid #41444e;
            background: #252830;
            color: #d5d8e0;
        }

        .buyer-deal-status.accepted {
            border-color: #527d56;
            background: #20301f;
            color: #b9f0bd;
        }

        .buyer-deal-status.waiting {
            border-color: #9b762d;
            background: #292820;
            color: #ffd36a;
        }

        .buyer-deal-status.refused {
            border-color: #8d4141;
            background: #321f1f;
            color: #ffb9b9;
        }
    `;

    document.head.appendChild(style);
}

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
        text = "🔒 Автомобиль уже продан";
    } else if (accepted && inspected) {
        cls = "accepted";
        text = "✅ Покупатель согласен на цену. Можно завершать сделку";
    } else if (accepted) {
        cls = "waiting";
        text = "🤝 Покупатель согласен на цену. Теперь он должен осмотреть автомобиль, после осмотра цену нужно будет подтвердить ещё раз";
    } else if (inspected) {
        cls = "waiting";
        text = "🔍 Осмотр проведён. Обсуди окончательную цену в чате, покупатель ещё не согласился";
    } else {
        text = "💬 Договорись о цене, затем покупатель осмотрит автомобиль";
    }

    element.className = `buyer-deal-status ${cls}`;
    element.textContent = text;
}

async function openBuyerChat(chatId) {
    try {
        currentBuyerChatId = chatId;

        const result = await api(`/api/buyer-chat/${chatId}`);

        currentBuyerInspected = Boolean(result.chat.inspected);

        currentBuyerState = {
            inspected: currentBuyerInspected,
            accepted: Boolean(result.chat.buyer_accepted),
            status: result.chat.status || "active"
        };

        const title = document.getElementById("buyer-chat-title");

        if (title) {
            title.textContent = result.chat.buyer_name || "ИИ-покупатель";
        }

        const info = document.getElementById("buyer-chat-info");

        if (info) {
            info.innerHTML = `
                <p>Бюджет покупателя: <strong>${money(result.chat.budget)}</strong></p>
                <div id="buyer-deal-status" class="buyer-deal-status"></div>
            `;

            updateBuyerDealStatus();
        }

        const offer = document.getElementById("buyer-offer");

        if (offer) {
            offer.textContent = money(result.chat.offer);
        }

        const messages = document.getElementById("buyer-chat-messages");

        if (messages) {
            messages.innerHTML = (result.messages || []).map(message => `
                <div class="message ${message.sender === "player" ? "message-player" : "message-ai"}">
                    <div class="message-author">
                        ${message.sender === "player" ? "Ты" : safe(result.chat.buyer_name || "ИИ-покупатель")}
                    </div>
                    <div>${safe(message.message)}</div>
                </div>
            `).join("");
        }

        await refreshUnreadCounts();

        showScreen("buyerChat");
        scrollChat("buyer-chat-messages");

    } catch (error) {
        toast(error.message, "error");
    }
}

async function sendBuyerMessage() {
    const input = document.getElementById("buyer-chat-input");
    const message = input?.value.trim();

    if (!message || !currentBuyerChatId) return;

    input.value = "";

    const container = document.getElementById("buyer-chat-messages");

    if (container) {
        container.insertAdjacentHTML("beforeend", `
            <div class="message message-player">
                <div class="message-author">Ты</div>
                <div>${safe(message)}</div>
            </div>
        `);

        scrollChat("buyer-chat-messages");
    }

    try {
        const result = await api(`/api/buyer-chat/${currentBuyerChatId}`, {
            method: "POST",
            body: JSON.stringify({ message })
        });

        if (container) {
            container.insertAdjacentHTML("beforeend", `
                <div class="message message-ai">
                    <div class="message-author">ИИ-покупатель</div>
                    <div>${safe(result.reply)}</div>
                </div>
            `);
        }

        const offer = document.getElementById("buyer-offer");

        if (offer) {
            offer.textContent = money(result.offer);
        }

        currentBuyerState.accepted = Boolean(result.buyer_accepted);
        updateBuyerDealStatus();

        scrollChat("buyer-chat-messages");
        await refreshUnreadCounts();

    } catch (error) {
        toast(error.message, "error");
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
            result.message || "Покупатель осмотрел автомобиль",
            "success",
            5000
        );

        // Перезагружаем диалог: появится сообщение об осмотре
        // и обновится плашка статуса сделки.
        await openBuyerChat(currentBuyerChatId);

    } catch (error) {
        toast(error.message, "error");
    }
}

async function completeBuyerDeal() {
    if (!currentBuyerChatId) return;

    if (!currentBuyerInspected) {
        toast("Сначала покупатель должен осмотреть автомобиль", "error");
        return;
    }

    if (!currentBuyerState.accepted) {
        toast("Покупатель ещё не согласился на цену. Продолжи переговоры", "error");
        return;
    }

    const priceElement = document.getElementById("buyer-offer");
    const price = priceElement?.textContent || "предложенную цену";

    if (!confirm(`Подтвердить продажу автомобиля за ${price}?`)) return;

    try {
        const result = await api("/api/buyer/deal", {
            method: "POST",
            body: JSON.stringify({ chat_id: currentBuyerChatId })
        });

        toast(result.message || "Автомобиль продан!", "success");

        currentBuyerChatId = null;
        currentBuyerInspected = false;
        currentBuyerState = {
            inspected: false,
            accepted: false,
            status: "active"
        };

        await loadState();
        await refreshUnreadCounts();

        showScreen("garage");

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
            return;
        }

        container.innerHTML = items.map(item => {
            const chatId = Number(item.chat_id || item.buyer_chat_id || 0);

            return `
                <article
                    class="car-card"
                    ${chatId > 0 ? `style="cursor:pointer" onclick="openBuyerChat(${chatId})"` : ""}
                >
                    <p>${safe(item.message)}</p>
                    <small class="muted">${dateText(item.created_at)}</small>
                    ${chatId > 0 ? `<p class="muted">Нажми, чтобы открыть диалог →</p>` : ""}
                </article>
            `;
        }).join("");

        await refreshUnreadCounts();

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
    if (event.key === "Enter") {
        sendChatMessage();
    }
});

document.getElementById("buyer-chat-input")?.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        sendBuyerMessage();
    }
});

createToastContainer();
createSubscriptionScreen();

if (!tg?.initData) {
    setSubscriptionStatus("Открой игру через Telegram, чтобы проверить подписку.");
} else {
    checkSubscription();
}