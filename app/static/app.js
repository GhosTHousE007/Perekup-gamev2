const tg = window.Telegram?.WebApp;

if (tg) {
    tg.ready();
    tg.expand();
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

let liveUpdateTimer = null;
let liveUpdateRunning = false;
let heartbeatTimer = null;
let heartbeatRunning = false;

// --------------------------------------------------
// ФОТОГРАФИИ АВТОМОБИЛЕЙ
// --------------------------------------------------

const CAR_IMAGES = {
    "ваз": "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=900&auto=format&fit=crop",
    "лада": "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=900&auto=format&fit=crop",
    "lada": "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=900&auto=format&fit=crop",
    "bmw": "https://images.unsplash.com/photo-1555215695-3004980ad54e?w=900&auto=format&fit=crop",
    "mercedes": "https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?w=900&auto=format&fit=crop",
    "volkswagen": "https://images.unsplash.com/photo-1542282088-72c9c27ed0cd?w=900&auto=format&fit=crop",
    "toyota": "https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb?w=900&auto=format&fit=crop",
    "kia": "https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?w=900&auto=format&fit=crop",
    "hyundai": "https://images.unsplash.com/photo-1507136566006-cfc505b114fc?w=900&auto=format&fit=crop",
    "skoda": "https://images.unsplash.com/photo-1507136566006-cfc505b114fc?w=900&auto=format&fit=crop",
    "ford": "https://images.unsplash.com/photo-1494976388531-d1058494cdd8?w=900&auto=format&fit=crop",
    "renault": "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=900&auto=format&fit=crop",
    "nissan": "https://images.unsplash.com/photo-1511919884226-fd3cad34687c?w=900&auto=format&fit=crop",
    "mazda": "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?w=900&auto=format&fit=crop",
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

function carImageHTML(car, size = "") {
    return `
        <div class="car-photo-wrap ${size}">
            <img
                class="car-photo"
                src="${getCarImage(car)}"
                alt="${safe(car?.name || "Автомобиль")}"
                loading="lazy"
                onerror="this.onerror=null;this.src='${CAR_IMAGES.default}'"
            >
        </div>
    `;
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

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return short ? "" : "Неизвестно";
    }

    const options = {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
    };

    if (!short) options.year = "numeric";

    return date.toLocaleString("ru-RU", options);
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
    updateBadge("notification-badge", unreadNotificationsCount);
    updateBadge("messages-badge", unreadMessagesCount);
}

function countUnread(chats) {
    return chats.reduce((total, chat) => total + Number(chat.unread_count || 0), 0);
}

async function refreshUnreadCounts(showToasts = false) {
    try {
        const [chats, notifications] = await Promise.all([
            api("/api/messages"),
            api("/api/notifications/unread-count")
        ]);

        const newMessagesCount = countUnread(chats);
        const newNotificationsCount = Number(notifications.count || 0);

        if (
            showToasts &&
            previousMessagesCount !== null &&
            newMessagesCount > previousMessagesCount
        ) {
            toast("Новое сообщение от покупателя!", "info");
            haptic("success");
        } else if (
            showToasts &&
            previousNotificationsCount !== null &&
            newNotificationsCount > previousNotificationsCount
        ) {
            toast("Новое игровое уведомление!", "info");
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
// HEARTBEAT И АВТООБНОВЛЕНИЕ
// --------------------------------------------------

async function sendHeartbeat() {
    if (!gameUnlocked || heartbeatRunning) return;
    if (document.visibilityState === "hidden") return;

    heartbeatRunning = true;

    try {
        await api("/api/heartbeat", { method: "POST" });
    } catch (error) {
        console.warn("Не удалось отправить heartbeat:", error);
    } finally {
        heartbeatRunning = false;
    }
}

function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);

    sendHeartbeat();
    heartbeatTimer = setInterval(sendHeartbeat, 5000);
}

async function updateGameLive() {
    if (!gameUnlocked || liveUpdateRunning) return;
    if (document.visibilityState === "hidden") return;

    liveUpdateRunning = true;

    try {
        await refreshUnreadCounts(true);

        if (currentScreen === "market" && currentMarketTab === "mine") {
            await loadMyListings(true);
        }

        if (currentScreen === "messages") {
            await loadMessages(true);
        }

        if (currentScreen === "notifications") {
            await loadNotifications(true);
        }
    } catch (error) {
        console.warn("Ошибка автоматического обновления:", error);
    } finally {
        liveUpdateRunning = false;
    }
}

function startLiveUpdates() {
    if (liveUpdateTimer) clearInterval(liveUpdateTimer);

    liveUpdateTimer = setInterval(updateGameLive, 15000);
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && gameUnlocked) {
        sendHeartbeat();
        updateGameLive();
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

async function checkSubscription() {
    if (subscriptionChecking || gameUnlocked) return;

    subscriptionChecking = true;

    const button = document.getElementById("subscription-check-button");

    if (button) {
        button.disabled = true;
        button.innerHTML = `<span class="spinner"></span> Проверяем...`;
    }

    setSubscriptionStatus("Проверяем подписку через Telegram...");

    try {
        if (!tg?.initData) {
            throw new Error("Открой игру через Telegram, чтобы проверить подписку.");
        }

        const result = await api("/api/subscription");

        if (!result.subscribed) {
            setSubscriptionStatus("Подписка не найдена. Подпишись на канал и попробуй ещё раз.");
            resetCheckButton();
            return;
        }

        setSubscriptionStatus("Подписка подтверждена!");
        await startGameLoading();
    } catch (error) {
        console.error("Ошибка проверки подписки:", error);
        setSubscriptionStatus(error.message || "Не удалось проверить подписку.");
        resetCheckButton();
    } finally {
        subscriptionChecking = false;
    }
}

async function startGameLoading() {
    const ids = [
        "subscription-channel-button",
        "subscription-check-button",
        "subscription-status"
    ];

    const progressWrap = document.getElementById("subscription-progress-wrap");
    const progressFill = document.getElementById("subscription-progress-fill");
    const progressPercent = document.getElementById("subscription-progress-percent");

    ids.forEach(id => document.getElementById(id)?.classList.add("hidden"));
    progressWrap?.classList.remove("hidden");

    let progress = 0;

    const setProgress = value => {
        if (progressFill) progressFill.style.width = `${value}%`;
        if (progressPercent) progressPercent.textContent = `${Math.floor(value)}%`;
    };

    const progressTimer = setInterval(() => {
        if (progress < 90) {
            progress = Math.min(90, progress + Math.random() * 5 + 1);
            setProgress(progress);
        }
    }, 100);

    try {
        // Открываем игру до первой загрузки, иначе loadState не покажет ошибки.
        gameUnlocked = true;

        await loadState();
        await refreshUnreadCounts();

        setProgress(100);
        await new Promise(resolve => setTimeout(resolve, 450));

        document.getElementById("subscription-gate")?.remove();
        document.body.classList.remove("locked");

        startHeartbeat();
        showScreen("home");
        startLiveUpdates();
    } catch (error) {
        gameUnlocked = false;
        console.error("Ошибка загрузки игры:", error);

        ids.forEach(id => document.getElementById(id)?.classList.remove("hidden"));
        progressWrap?.classList.add("hidden");

        setSubscriptionStatus("Не удалось загрузить игру. Попробуй ещё раз.");
        resetCheckButton();
    } finally {
        clearInterval(progressTimer);
    }
}

// --------------------------------------------------
// ПЕРЕКЛЮЧЕНИЕ ЭКРАНОВ
// --------------------------------------------------

// Какая кнопка нижнего меню подсвечивается на каком экране.
const NAV_FOR_SCREEN = {
    home: "home",
    garage: "home",
    workshop: "home",
    settings: "home",
    notifications: "home",
    market: "market",
    favorites: "market",
    chat: "market",
    createListing: "listings",
    buyerChats: "listings",
    messages: "messages",
    buyerChat: "messages"
};

function setActiveNav(key) {
    document.querySelectorAll(".nav-item").forEach(item => {
        item.classList.toggle("active", item.dataset.nav === key);
    });
}

function activateScreen(name) {
    document.querySelectorAll(".screen").forEach(screen => {
        screen.classList.toggle("active", screen.id === `screen-${name}`);
    });

    currentScreen = name;
    window.scrollTo(0, 0);
}

function showScreen(name) {
    if (!gameUnlocked) return;

    activateScreen(name);

    let navKey = NAV_FOR_SCREEN[name] || "home";

    if (name === "market" && currentMarketTab === "mine") {
        navKey = "listings";
    }

    setActiveNav(navKey);

    if (name === "home") loadState().catch(() => {});
    if (name === "market") switchMarketTab(currentMarketTab);
    if (name === "garage") loadGarage();
    if (name === "favorites") loadFavorites();
    if (name === "notifications") loadNotifications();
    if (name === "messages") loadMessages();
}

function openMarket() {
    currentMarketTab = "selling";
    showScreen("market");
}

function openMyOffers() {
    currentMarketTab = "mine";
    showScreen("market");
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

async function loadState() {
    try {
        gameState = await api("/api/state");

        const xp = Number(gameState.xp || 0);
        const next = Number(gameState.next_level_xp || 500);
        const percent = Math.min(100, next ? xp / next * 100 : 0);

        document.getElementById("balance").textContent = money(gameState.balance);
        document.getElementById("level").textContent = gameState.level;
        document.getElementById("xp-text").textContent = `${xp} / ${next} XP`;
        document.getElementById("xp-bar").style.width = `${percent}%`;

        return gameState;
    } catch (error) {
        console.error(error);

        if (gameUnlocked) toast(error.message, "error");

        throw error;
    }
}

// --------------------------------------------------
// АВТОРЫНОК
// --------------------------------------------------

function switchMarketTab(tab) {
    currentMarketTab = tab;

    document.getElementById("market-tab-selling")?.classList.toggle("active", tab === "selling");
    document.getElementById("market-tab-mine")?.classList.toggle("active", tab === "mine");
    document.getElementById("market-list")?.classList.toggle("hidden", tab !== "selling");
    document.getElementById("my-listings")?.classList.toggle("hidden", tab !== "mine");

    const title = document.getElementById("market-section-title");
    const description = document.getElementById("market-section-description");

    if (title) {
        title.textContent = tab === "selling" ? "Машины ИИ-продавцов" : "Мои объявления";
    }

    if (description) {
        description.textContent = tab === "selling"
            ? "Выбирай автомобиль и торгуйся с продавцом"
            : "Просмотры, избранное и обращения ИИ-покупателей";
    }

    if (currentScreen === "market") {
        setActiveNav(tab === "mine" ? "listings" : "market");
    }

    if (tab === "selling") {
        loadMarketCars();
    } else {
        loadMyListings();
    }
}

async function loadMarketCars() {
    const container = document.getElementById("market-list");

    if (!container) return;

    container.innerHTML = "<p class='muted'>Загружаем автомобили...</p>";

    try {
        const [cars, favorites] = await Promise.all([
            api("/api/listings?type=selling"),
            api("/api/favorites")
        ]);

        const favoriteIds = new Set(favorites.map(car => Number(car.id)));

        if (!cars.length) {
            container.innerHTML = "<p class='muted'>Пока нет автомобилей. Загляни чуть позже.</p>";
            return;
        }

        container.innerHTML = cars.map(car => {
            const isFavorite = favoriteIds.has(Number(car.id));

            return `
                <article class="car-card">
                    ${carImageHTML(car)}

                    <div class="car-card-top">
                        <div>
                            <h3>${safe(car.name)}</h3>
                            <p>${safe(car.year)} год · ${km(car.mileage)}</p>
                        </div>

                        <button
                            class="favorite-toggle ${isFavorite ? "selected" : ""}"
                            onclick="toggleFavorite(${Number(car.id)})"
                            aria-label="Избранное"
                        >${isFavorite ? "♥" : "♡"}</button>
                    </div>

                    <div class="car-condition">${safe(car.condition || "Состояние не указано")}</div>
                    <p class="muted small">${safe(car.description || "")}</p>

                    <div class="car-card-bottom">
                        <strong>${money(car.price)}</strong>

                        <button class="primary-button" onclick="openSellerChat(${Number(car.id)})">
                            Связаться с продавцом
                        </button>
                    </div>

                    <p class="muted small">Продавец: ${safe(car.seller_name || "ИИ-продавец")}</p>
                </article>
            `;
        }).join("");
    } catch (error) {
        container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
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
                ${item.purchase_price ? `<p class="muted small">Куплено за ${money(item.purchase_price)}</p>` : ""}

                <div class="listing-stat-grid">
                    <div class="listing-stat"><span>👁 Просмотры</span><strong>${Number(item.views || 0)}</strong></div>
                    <div class="listing-stat"><span>♥ Избранное</span><strong>${Number(item.favorites || 0)}</strong></div>
                    <div class="listing-stat"><span>💬 Обращения</span><strong>${Number(item.contacts || 0)}</strong></div>
                </div>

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
        } else if (currentScreen === "market" && currentMarketTab === "selling") {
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
            <article class="car-card">
                ${carImageHTML(car, "small")}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(car.name)}</h3>
                        <p>${safe(car.year)} год · ${km(car.mileage)}</p>
                    </div>

                    <button class="favorite-toggle selected" onclick="toggleFavorite(${Number(car.id)}, true)">♥</button>
                </div>

                <strong class="listing-price">${money(car.price)}</strong>
                <p class="muted small">${safe(car.description || "")}</p>

                ${car.available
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
                    <button class="primary-button" onclick="openMarket()">На авторынок</button>
                </div>
            `;
            return;
        }

        container.innerHTML = cars.map(car => `
            <article class="car-card">
                ${carImageHTML(car, "small")}

                <div class="car-card-top">
                    <div>
                        <h3>${safe(car.name)}</h3>
                        <p>${safe(car.year)} год · ${km(car.mileage)}</p>
                    </div>
                    <span class="listing-status ${car.is_listed ? "" : "neutral"}">
                        ${car.is_listed ? "На продаже" : "В гараже"}
                    </span>
                </div>

                <div class="car-condition">${safe(car.condition || "")}</div>
                ${car.purchase_price ? `<p class="muted small">Куплено за ${money(car.purchase_price)}</p>` : ""}
                ${car.is_listed ? `<p class="muted small">Цена в объявлении: ${money(car.listing_price)}</p>` : ""}
                ${defectsHTML(car.defects)}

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

        document.getElementById("listing-price").value = "";

        showScreen("createListing");
    } catch (error) {
        toast(error.message, "error");
    }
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
            body: JSON.stringify({ car_id: listingCarId, price })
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

function messageHTML(message, aiName) {
    if (message.sender === "system") {
        return `<div class="message message-system">${safe(message.message)}</div>`;
    }

    const isPlayer = message.sender === "player";

    return `
        <div class="message ${isPlayer ? "message-player" : "message-ai"}">
            <div class="message-author">${isPlayer ? "Ты" : safe(aiName)}</div>
            <div>${safe(message.message)}</div>
        </div>
    `;
}

function scrollChat(id) {
    const element = document.getElementById(id);

    if (element) element.scrollTop = element.scrollHeight;
}

function showTyping(containerId, name) {
    const container = document.getElementById(containerId);

    if (!container) return;

    container.insertAdjacentHTML("beforeend", `
        <div class="message message-ai typing" data-typing>
            <div class="message-author">${safe(name)}</div>
            <div class="typing-dots"><span></span><span></span><span></span></div>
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
        : `<div class="defects defects-unknown">🔍 Машина не осмотрена. Перед покупкой обязательно осмотри её — у многих машин есть скрытые проблемы.</div>`;
}

async function openSellerChat(carId) {
    try {
        currentCarId = carId;

        const result = await api("/api/chat/open", {
            method: "POST",
            body: JSON.stringify({ car_id: carId })
        });

        currentSellerName = result.car.seller_name || "Продавец";

        document.getElementById("chat-title").textContent = currentSellerName;

        document.getElementById("chat-car-info").innerHTML = `
            ${carImageHTML(result.car, "small")}
            <h3>${safe(result.car.name)}</h3>
            <p>${safe(result.car.year)} год · ${km(result.car.mileage)} · ${safe(result.car.condition || "")}</p>
            <p>${safe(result.car.description || "")}</p>
            <div id="chat-inspection"></div>
        `;

        renderSellerInspection(result.inspected, result.defects);
        updateSellerPrice(result.current_price ?? result.price);

        const messages = result.messages || [];
        const container = document.getElementById("chat-messages");

        container.innerHTML = messages.length
            ? messages.map(item => messageHTML(item, currentSellerName)).join("")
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

        if (result.negotiation_result === "accepted" || result.negotiation_result === "counter") {
            haptic("success");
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

        document.getElementById("chat-messages").innerHTML =
            (chat.messages || []).map(item => messageHTML(item, currentSellerName)).join("");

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
            container.innerHTML = chats.map(chat => `
                <article class="car-card">
                    <div class="car-card-top">
                        <h3>${safe(chat.buyer_name)}</h3>
                        ${chat.status !== "active" ? `<span class="listing-status refused">${CHAT_STATUS_TEXT[chat.status] || chat.status}</span>` : ""}
                        ${chat.status === "active" && chat.buyer_accepted ? `<span class="listing-status">Согласен</span>` : ""}
                    </div>
                    <strong class="listing-price">Предлагает: ${money(chat.offer)}</strong>

                    <div class="car-card-actions">
                        <button class="primary-button" onclick="openBuyerChat(${Number(chat.id)}, 'buyerChats')">Открыть диалог</button>
                    </div>
                </article>
            `).join("");
        }

        showScreen("buyerChats");
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// СПИСОК ДИАЛОГОВ
// --------------------------------------------------

async function loadMessages(silent = false) {
    const container = document.getElementById("messages-list");

    if (!container) return;

    if (!silent) {
        container.innerHTML = "<p class='muted'>Загружаем диалоги...</p>";
    }

    try {
        const chats = await api("/api/messages");

        unreadMessagesCount = countUnread(chats);
        updateUnreadBadges();

        if (!chats.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">💬</div>
                    <h3>Пока нет сообщений</h3>
                    <p>Когда ИИ-покупатели заинтересуются твоими автомобилями, здесь появятся диалоги.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = chats.map(chat => {
            const unread = Number(chat.unread_count || 0);
            const statusText = CHAT_STATUS_TEXT[chat.status] || "";

            return `
                <article class="message-card ${unread > 0 ? "unread" : ""}" onclick="openBuyerChat(${Number(chat.id)}, 'messages')">
                    <div class="message-avatar">👤</div>

                    <div class="message-card-content">
                        <div class="message-card-title">${safe(chat.buyer_name || "Покупатель")}${statusText ? ` <span class="muted small">· ${statusText}</span>` : ""}</div>
                        <div class="message-card-preview">${safe(chat.last_message || "Начните общение")}</div>
                        <div class="message-card-car">🚗 ${safe(chat.car_name || "Автомобиль")}</div>
                    </div>

                    <div class="message-card-side">
                        <div class="message-card-time">${dateText(chat.last_message_at || chat.created_at, true)}</div>
                        ${unread > 0 ? `<span class="unread-badge">${unread > 99 ? "99+" : unread}</span>` : ""}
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
        text = "🤝 Цена согласована. Теперь покажи машину — нажми «Осмотр»";
    } else if (inspected) {
        cls = "waiting";
        text = "🔍 Осмотр проведён. Договорись о цене в чате";
    } else {
        text = "💬 Договорись о цене, затем покажи машину на осмотре";
    }

    element.className = `deal-status ${cls}`;
    element.textContent = text;

    const closed = status !== "active";

    document.getElementById("buyer-chat-input").disabled = closed;
    document.getElementById("buyer-send").disabled = closed;
    document.getElementById("buyer-inspect").disabled = closed || inspected;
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
        document.getElementById("buyer-chat-info").innerHTML = `
            <p>🚗 ${safe(chat.car_name || "")}</p>
            <div id="buyer-deal-status" class="deal-status"></div>
        `;

        document.getElementById("buyer-offer").textContent = money(chat.offer);
        document.getElementById("buyer-chat-messages").innerHTML =
            (result.messages || []).map(item => messageHTML(item, currentBuyerName)).join("");

        updateBuyerDealStatus();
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
document.getElementById("subscription-check-button")?.addEventListener("click", checkSubscription);

if (!tg?.initData) {
    setSubscriptionStatus("Открой игру через Telegram, чтобы проверить подписку.");
} else {
    checkSubscription();
}
