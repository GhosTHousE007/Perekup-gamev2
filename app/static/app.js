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
let gameUnlocked = false;
let subscriptionChecking = false;

let presenceTimer = null;
let inboxTimer = null;
let messagesCache = [];
let activeMessageChatId = null;
let messagesPanelCreated = false;
let lastInboxSignature = "";

function headers() {
    const result = { "Content-Type": "application/json" };
    if (tg?.initData) result["X-Telegram-Init-Data"] = tg.initData;
    return result;
}

async function api(path, options = {}) {
    const response = await fetch(API + path, {
        ...options,
        headers: { ...headers(), ...(options.headers || {}) }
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
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    })[char]);
}

function dateText(value) {
    if (!value) return "Неизвестно";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Неизвестно";
    return date.toLocaleString("ru-RU", {
        day: "2-digit", month: "2-digit", year: "numeric",
        hour: "2-digit", minute: "2-digit"
    });
}

function shortDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function notify(message) {
    if (tg?.showAlert) tg.showAlert(message);
    else alert(message);
}

// --------------------------------------------------
// АКТИВНОСТЬ ИГРОКА: heartbeat раз в 30 секунд
// --------------------------------------------------

async function sendPresence() {
    if (!gameUnlocked || !tg?.initData || document.visibilityState === "hidden") return;
    try {
        await api("/api/presence", { method: "POST", body: "{}" });
    } catch (error) {
        console.warn("Не удалось обновить присутствие:", error);
    }
}

function startPresence() {
    stopPresence();
    sendPresence();
    presenceTimer = setInterval(sendPresence, 30000);
}

function stopPresence() {
    if (presenceTimer) clearInterval(presenceTimer);
    presenceTimer = null;
}

function sendOffline() {
    if (!tg?.initData) return;
    const url = API + "/api/offline";
    const body = "{}";
    try {
        fetch(url, {
            method: "POST",
            headers: headers(),
            body,
            keepalive: true
        }).catch(() => {});
    } catch (_) {}
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && gameUnlocked) {
        sendPresence();
        refreshMessagesQuietly();
    }
});

window.addEventListener("pagehide", () => {
    stopPresence();
    sendOffline();
});

// --------------------------------------------------
// ОБЯЗАТЕЛЬНАЯ ПОДПИСКА И ЗАГРУЗКА
// --------------------------------------------------

function createSubscriptionScreen() {
    if (document.getElementById("subscription-gate")) return;

    const style = document.createElement("style");
    style.textContent = `
        #subscription-gate{position:fixed;inset:0;z-index:999999;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:#101114;color:#fff;font-family:inherit;overflow-y:auto}
        #subscription-gate *{box-sizing:border-box}
        .subscription-card{width:100%;max-width:420px;padding:30px 22px;border-radius:22px;background:#1b1d22;border:1px solid #34363d;text-align:center;box-shadow:0 15px 50px rgba(0,0,0,.35)}
        .subscription-logo{font-size:55px;margin-bottom:12px}
        .subscription-title{font-size:25px;line-height:1.2;font-weight:900;margin:0 0 14px}
        .subscription-description{color:#b7bac3;font-size:15px;line-height:1.55;margin:0 0 24px}
        .subscription-button{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;border:0;border-radius:13px;padding:13px 16px;margin-top:12px;font-size:16px;font-weight:800;cursor:pointer;text-decoration:none}
        .subscription-button:disabled{opacity:.6;cursor:wait}
        .subscription-button-primary{background:#e7a72b;color:#171717}
        .subscription-button-secondary{background:#30333b;color:#fff}
        .subscription-status{min-height:24px;margin-top:17px;color:#c3c6ce;font-size:13px;line-height:1.4}
        .subscription-progress-wrap{display:none;margin-top:28px}
        .subscription-progress-title{font-size:17px;font-weight:800;margin-bottom:15px}
        .subscription-progress-track{width:100%;height:13px;border-radius:20px;background:#383b43;overflow:hidden}
        .subscription-progress-fill{width:0%;height:100%;border-radius:20px;background:linear-gradient(90deg,#e49b20,#ffd36a);transition:width .12s linear}
        .subscription-progress-percent{margin-top:11px;font-size:22px;font-weight:900;color:#ffd36a}
        .subscription-loading-text{margin-top:9px;font-size:13px;color:#aeb1ba}
        .subscription-spinner{display:inline-block;width:15px;height:15px;border:2px solid rgba(255,255,255,.25);border-top-color:#fff;border-radius:50%;animation:subscription-spin .7s linear infinite;vertical-align:middle;margin-right:7px}
        @keyframes subscription-spin{to{transform:rotate(360deg)}}
    `;
    document.head.appendChild(style);

    const gate = document.createElement("div");
    gate.id = "subscription-gate";
    gate.innerHTML = `
        <div class="subscription-card">
            <div class="subscription-logo">🚨🚘</div>
            <h1 class="subscription-title">ПЕРЕКУП</h1>
            <p class="subscription-description">Чтобы играть, подпишись на наш Telegram-канал. После проверки подписки откроется игра.</p>
            <a id="subscription-channel-button" class="subscription-button subscription-button-primary" href="${CHANNEL_URL}">Подписаться на канал</a>
            <button id="subscription-check-button" class="subscription-button subscription-button-secondary" type="button">Проверить подписку</button>
            <div id="subscription-status" class="subscription-status">После подписки нажми кнопку проверки.</div>
            <div id="subscription-progress-wrap" class="subscription-progress-wrap">
                <div class="subscription-progress-title">Подготавливаем игру...</div>
                <div class="subscription-progress-track"><div id="subscription-progress-fill" class="subscription-progress-fill"></div></div>
                <div id="subscription-progress-percent" class="subscription-progress-percent">0%</div>
                <div class="subscription-loading-text">Загружаем твой игровой профиль</div>
            </div>
        </div>
    `;
    document.body.appendChild(gate);
    document.body.style.overflow = "hidden";

    document.getElementById("subscription-channel-button").addEventListener("click", event => {
        event.preventDefault();
        if (tg?.openTelegramLink) tg.openTelegramLink(CHANNEL_URL);
        else window.open(CHANNEL_URL, "_blank");
    });
    document.getElementById("subscription-check-button").addEventListener("click", checkSubscription);
}

function setSubscriptionStatus(message) {
    const element = document.getElementById("subscription-status");
    if (element) element.textContent = message;
}

async function checkSubscription() {
    if (subscriptionChecking || gameUnlocked) return;
    subscriptionChecking = true;

    const button = document.getElementById("subscription-check-button");
    if (button) {
        button.disabled = true;
        button.innerHTML = `<span class="subscription-spinner"></span>Проверяем...`;
    }
    setSubscriptionStatus("Проверяем подписку через Telegram...");

    try {
        if (!tg?.initData) throw new Error("Открой игру через Telegram, чтобы проверить подписку.");
        const result = await api("/api/subscription");

        if (!result.subscribed) {
            setSubscriptionStatus("Подписка не найдена. Подпишись на канал и попробуй ещё раз.");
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
            progress = Math.min(90, progress + Math.random() * 5 + 1);
            progressFill.style.width = `${progress}%`;
            progressPercent.textContent = `${Math.floor(progress)}%`;
        }
    }, 100);

    try {
        await loadState();
        progress = 100;
        progressFill.style.width = "100%";
        progressPercent.textContent = "100%";
        await new Promise(resolve => setTimeout(resolve, 450));

        gameUnlocked = true;
        document.getElementById("subscription-gate")?.remove();
        document.body.style.overflow = "";
        showScreen("home");
        startPresence();
        startInboxPolling();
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
    document.querySelectorAll(".screen").forEach(screen => screen.classList.remove("active"));

    const screen = document.getElementById(`screen-${name}`);
    if (screen) screen.classList.add("active");

    document.querySelectorAll(".nav-item").forEach(item => item.classList.remove("active"));
    const nav = { home: 0, market: 1, garage: 2, notifications: 3 };
    if (nav[name] !== undefined) {
        document.querySelectorAll(".nav-item")[nav[name]]?.classList.add("active");
    }

    if (name === "home") loadState();
    if (name === "market") loadMarket();
    if (name === "garage") loadGarage();
    if (name === "favorites") loadFavorites();
    if (name === "notifications") loadNotifications();
}

function showScreenWithoutReload(name) {
    document.querySelectorAll(".screen").forEach(screen => screen.classList.remove("active"));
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
        if (gameUnlocked) notify(error.message);
        throw error;
    }
}

// --------------------------------------------------
// ДОСКА ОБЪЯВЛЕНИЙ + РАЗДЕЛ СООБЩЕНИЙ
// --------------------------------------------------

function ensureMessagesPanel() {
    if (messagesPanelCreated) return;

    const market = document.getElementById("screen-market");
    if (!market) return;

    const tabMine = document.getElementById("market-tab-mine");
    const tabParent = tabMine?.parentElement;
    if (tabParent && !document.getElementById("market-tab-messages")) {
        const button = document.createElement("button");
        button.id = "market-tab-messages";
        button.type = "button";
        button.className = tabMine.className || "";
        button.textContent = "Сообщения";
        button.addEventListener("click", () => switchMarketTab("messages"));
        tabParent.appendChild(button);
    }

    const panel = document.createElement("section");
    panel.id = "market-messages-panel";
    panel.className = "hidden";
    panel.innerHTML = `
        <div id="market-messages-inbox">
            <h3>Сообщения</h3>
            <p class="muted">Загружаем переписки...</p>
            <div id="market-messages-list"></div>
        </div>
        <div id="market-message-chat" class="hidden">
            <button type="button" class="secondary-button" id="messages-back-button">← Все сообщения</button>
            <h3 id="market-message-title"></h3>
            <p class="muted" id="market-message-info"></p>
            <div id="market-message-history" class="chat-messages"></div>
            <div class="chat-input-row">
                <input id="market-message-input" type="text" placeholder="Напиши покупателю..." autocomplete="off">
                <button type="button" class="primary-button" id="market-message-send">Отправить</button>
            </div>
            <div class="car-card-actions">
                <button type="button" class="secondary-button" id="market-message-inspect">Предложить осмотр</button>
                <button type="button" class="primary-button" id="market-message-deal">Подтвердить сделку</button>
            </div>
        </div>
    `;

    const marketList = document.getElementById("market-list");
    const myListings = document.getElementById("my-listings");
    (myListings?.parentElement || marketList?.parentElement || market).appendChild(panel);

    document.getElementById("messages-back-button")?.addEventListener("click", showMessagesInbox);
    document.getElementById("market-message-send")?.addEventListener("click", sendMarketBuyerMessage);
    document.getElementById("market-message-inspect")?.addEventListener("click", inspectMarketBuyer);
    document.getElementById("market-message-deal")?.addEventListener("click", completeMarketBuyerDeal);
    document.getElementById("market-message-input")?.addEventListener("keydown", event => {
        if (event.key === "Enter") sendMarketBuyerMessage();
    });

    messagesPanelCreated = true;
}

function switchMarketTab(tab) {
    currentMarketTab = tab;
    ensureMessagesPanel();

    const selling = document.getElementById("market-tab-selling");
    const mine = document.getElementById("market-tab-mine");
    const messages = document.getElementById("market-tab-messages");
    selling?.classList.toggle("active", tab === "selling");
    mine?.classList.toggle("active", tab === "mine");
    messages?.classList.toggle("active", tab === "messages");

    document.getElementById("market-list")?.classList.toggle("hidden", tab !== "selling");
    document.getElementById("my-listings")?.classList.toggle("hidden", tab !== "mine");
    document.getElementById("market-messages-panel")?.classList.toggle("hidden", tab !== "messages");

    const title = document.getElementById("market-section-title");
    const description = document.getElementById("market-section-description");
    if (title) title.textContent = tab === "selling" ? "Машины ИИ-продавцов" : tab === "mine" ? "Твои объявления" : "Сообщения";
    if (description) description.textContent = tab === "selling"
        ? "Выбирай автомобиль и торгуйся с продавцом"
        : tab === "mine"
            ? "Просмотры и обращения ИИ-покупателей"
            : "Переписки с ИИ-покупателями";

    if (tab === "selling") loadMarketCars();
    if (tab === "mine") loadMyListings();
    if (tab === "messages") loadMessagesInbox();
}

async function loadMarket() {
    showScreenWithoutReload("market");
    ensureMessagesPanel();
    switchMarketTab(currentMarketTab);
}

// --------------------------------------------------
// МАШИНЫ ИИ-ПРОДАВЦОВ
// --------------------------------------------------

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
                <div class="car-card-top">
                    <div><h3>${safe(car.name)}</h3><p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p></div>
                    <button class="favorite-toggle ${favoriteIds.has(Number(car.id)) ? "selected" : ""}" onclick="toggleFavorite(${Number(car.id)})" aria-label="Добавить в избранное">${favoriteIds.has(Number(car.id)) ? "♥" : "♡"}</button>
                </div>
                <div class="car-condition">${safe(car.condition || "Состояние не указано")}</div>
                <p class="muted">${safe(car.description || "")}</p>
                <div class="car-card-bottom"><strong>${money(car.price)}</strong><button class="primary-button" onclick="openSellerChat(${Number(car.id)})">Связаться с продавцом</button></div>
                <p class="muted">Продавец: ${safe(car.seller_name || "ИИ-продавец")}</p>
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}

// --------------------------------------------------
// МОИ ОБЪЯВЛЕНИЯ
// --------------------------------------------------

async function loadMyListings() {
    const container = document.getElementById("my-listings");
    if (!container) return;
    container.innerHTML = "<p class='muted'>Загружаем твои объявления...</p>";

    try {
        const listings = await api("/api/my-listings");
        if (!listings.length) {
            container.innerHTML = `
                <div class="empty-state"><div class="empty-icon">📢</div><h3>У тебя пока нет объявлений</h3>
                <p>Выставь автомобиль из гаража. Его смогут увидеть ИИ-покупатели.</p>
                <button class="primary-button" onclick="showScreen('garage')">Перейти в гараж</button></div>`;
            return;
        }

        container.innerHTML = listings.map(item => `
            <article class="car-card">
                <div class="car-card-top"><div><h3>${safe(item.name)}</h3><p>${safe(item.year)} год · ${Number(item.mileage || 0).toLocaleString("ru-RU")} км</p></div><span class="listing-status">Опубликовано</span></div>
                <strong class="listing-price">${money(item.price)}</strong>
                <div class="listing-stat-grid">
                    <div class="listing-stat"><span>👁 Просмотры</span><strong>${Number(item.views || 0)}</strong></div>
                    <div class="listing-stat"><span>♥ Избранное</span><strong>${Number(item.favorites || 0)}</strong></div>
                    <div class="listing-stat"><span>💬 Обращения</span><strong>${Number(item.contacts || 0)}</strong></div>
                </div>
                <p class="muted">Опубликовано: ${dateText(item.created_at)}</p>
                <div class="car-card-actions">
                    <button class="primary-button" onclick="openBuyerChats(${Number(item.listing_id || item.id)})">Покупатели</button>
                    <button class="secondary-button" onclick="removeListing(${Number(item.car_id)})">Снять объявление</button>
                </div>
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
    }
}
// --------------------------------------------------
// ИЗБРАННОЕ
// --------------------------------------------------

async function toggleFavorite(carId) {
    try {
        const result = await api("/api/favorites/toggle", {
            method: "POST", body: JSON.stringify({ car_id: carId })
        });
        notify(result.added ? "Добавлено в избранное" : "Удалено из избранного");
        if (currentMarketTab === "selling") loadMarketCars();
    } catch (error) {
        notify(error.message);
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
            <article class="car-card"><div class="car-card-top"><div><h3>${safe(car.name)}</h3><p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p></div>
            <button class="favorite-toggle selected" onclick="toggleFavorite(${Number(car.id)}); loadFavorites();">♥</button></div>
            <strong>${money(car.price)}</strong><p class="muted">${safe(car.description || "")}</p>
            ${car.status === "market" ? `<button class="primary-button" onclick="openSellerChat(${Number(car.id)})">Открыть продавца</button>` : `<p class="muted">Этот автомобиль больше не продаётся.</p>`}</article>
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
            container.innerHTML = `<div class="empty-state"><div class="empty-icon">🚗</div><h3>Гараж пока пуст</h3><p>Купи автомобиль у ИИ-продавца, и он появится здесь.</p><button class="primary-button" onclick="showScreen('market')">На доску объявлений</button></div>`;
            return;
        }

        container.innerHTML = cars.map(car => `
            <article class="car-card"><div class="car-card-top"><div><h3>${safe(car.name)}</h3><p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p></div><span class="listing-status">${car.is_listed ? "На продаже" : "В гараже"}</span></div>
            <p class="muted">${safe(car.condition || "")}</p><div class="car-card-actions">
            ${car.is_listed ? `<button class="secondary-button" onclick="openMyOffers()">Статистика объявления</button>` : `<button class="primary-button" onclick="prepareListing(${Number(car.id)})">Выставить на продажу</button>`}
            </div></article>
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

let listingCarId = null;

async function prepareListing(carId) {
    try {
        const state = await api("/api/state");
        const car = (state.garage || []).find(item => Number(item.id) === Number(carId));
        if (!car) return notify("Автомобиль не найден в гараже");

        listingCarId = carId;
        document.getElementById("listing-car-info").innerHTML = `
            <h3>${safe(car.name)}</h3><p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p><p>${safe(car.condition || "")}</p>`;
        document.getElementById("listing-price").value = "";
        showScreen("createListing");
    } catch (error) {
        notify(error.message);
    }
}

async function createListing() {
    const price = Number(document.getElementById("listing-price").value);
    if (!listingCarId) return notify("Сначала выбери автомобиль");
    if (!Number.isFinite(price) || price <= 0) return notify("Укажи корректную цену");

    try {
        await api("/api/listings/create", {
            method: "POST", body: JSON.stringify({ car_id: listingCarId, price })
        });
        listingCarId = null;
        notify("Объявление опубликовано!");
        showScreen("market");
        switchMarketTab("mine");
    } catch (error) {
        notify(error.message);
    }
}

async function removeListing(carId) {
    if (!confirm("Снять автомобиль с продажи?")) return;
    try {
        await api("/api/listings/remove", {
            method: "POST", body: JSON.stringify({ car_id: carId })
        });
        notify("Объявление снято");
        loadMyListings();
        loadGarage();
        loadMessagesInbox();
    } catch (error) {
        notify(error.message);
    }
}

// --------------------------------------------------
// ПЕРЕГОВОРЫ С ИИ-ПРОДАВЦОМ
// --------------------------------------------------

async function openSellerChat(carId) {
    try {
        currentCarId = carId;
        const result = await api("/api/chat/open", {
            method: "POST", body: JSON.stringify({ car_id: carId })
        });

        document.getElementById("chat-title").textContent = result.car.seller_name || "ИИ-продавец";
        document.getElementById("chat-car-info").innerHTML = `
            <h3>${safe(result.car.name)}</h3><p>${safe(result.car.year)} год · ${Number(result.car.mileage || 0).toLocaleString("ru-RU")} км</p><p>${safe(result.car.description || "")}</p>`;
        updateSellerPrice(result.current_price ?? result.price);
        document.getElementById("chat-messages").innerHTML = (result.messages || []).map(renderMessage).join("");
        showScreen("chat");
        scrollChat("chat-messages");
    } catch (error) {
        notify(error.message);
    }
}

function updateSellerPrice(price) {
    const element = document.getElementById("chat-price");
    if (element) element.textContent = money(price);
}

function renderMessage(message) {
    const isPlayer = message.sender === "player";
    return `<div class="message ${isPlayer ? "message-player" : "message-ai"}"><div class="message-author">${isPlayer ? "Ты" : "ИИ-продавец"}</div><div>${safe(message.message)}</div></div>`;
}

function scrollChat(id) {
    const element = document.getElementById(id);
    if (element) element.scrollTop = element.scrollHeight;
}

async function sendChatMessage() {
    const input = document.getElementById("chat-input");
    const message = input?.value.trim();
    if (!message || !currentCarId) return;
    input.value = "";

    const container = document.getElementById("chat-messages");
    container.insertAdjacentHTML("beforeend", renderMessage({ sender: "player", message }));
    scrollChat("chat-messages");

    try {
        const result = await api(`/api/chat/${currentCarId}`, {
            method: "POST", body: JSON.stringify({ message })
        });
        container.insertAdjacentHTML("beforeend", renderMessage({ sender: "seller", message: result.reply }));
        updateSellerPrice(result.current_price ?? result.price);
        scrollChat("chat-messages");
    } catch (error) {
        notify(error.message);
    }
}

async function inspectCar() {
    if (!currentCarId) return;
    try {
        const result = await api("/api/inspect", {
            method: "POST", body: JSON.stringify({ car_id: currentCarId })
        });
        notify(`Осмотр завершён.\nСостояние: ${result.condition}\nПробег: ${Number(result.mileage).toLocaleString("ru-RU")} км\n${result.description || ""}`);
    } catch (error) {
        notify(error.message);
    }
}

async function buyCar() {
    if (!currentCarId) return;
    const price = document.getElementById("chat-price").textContent;
    if (!confirm(`Купить автомобиль за ${price}?`)) return;

    try {
        const result = await api("/api/buy", {
            method: "POST", body: JSON.stringify({ car_id: currentCarId })
        });
        notify(result.message || "Автомобиль куплен!");
        currentCarId = null;
        await loadState();
        showScreen("garage");
    } catch (error) {
        notify(error.message);
    }
}

// --------------------------------------------------
// ПОКУПАТЕЛИ ПО ОБЪЯВЛЕНИЮ
// --------------------------------------------------

async function openBuyerChats(listingId) {
    try {
        currentListingId = listingId;
        const result = await api("/api/buyer-chat/open", {
            method: "POST", body: JSON.stringify({ car_id: listingId })
        });
        currentBuyerChats = result.chats || [];
        const container = document.getElementById("buyer-chats-list");

        if (!currentBuyerChats.length) {
            container.innerHTML = "<p class='muted'>Пока нет покупателей. Новые покупатели будут появляться, пока игра открыта.</p>";
        } else {
            container.innerHTML = currentBuyerChats.map(chat => `
                <article class="car-card"><h3>${safe(chat.buyer_name)}</h3><p>Бюджет: ${money(chat.budget)}</p><strong>Предложение: ${money(chat.offer)}</strong>
                <button class="primary-button" onclick="openBuyerChat(${Number(chat.id)})">Открыть диалог</button></article>
            `).join("");
        }
        showScreen("buyerChats");
    } catch (error) {
        notify(error.message);
    }
}

async function openBuyerChat(chatId) {
    try {
        currentBuyerChatId = chatId;
        currentBuyerInspected = false;
        const result = await api(`/api/buyer-chat/${chatId}`);

        document.getElementById("buyer-chat-title").textContent = result.chat.buyer_name;
        document.getElementById("buyer-chat-info").innerHTML = `<p>Бюджет покупателя: <strong>${money(result.chat.budget)}</strong></p>`;
        document.getElementById("buyer-offer").textContent = money(result.chat.offer);
        currentBuyerInspected = Boolean(result.chat.inspected);

        document.getElementById("buyer-chat-messages").innerHTML = (result.messages || []).map(message => `
            <div class="message ${message.sender === "player" ? "message-player" : "message-ai"}">
                <div class="message-author">${message.sender === "player" ? "Ты" : safe(result.chat.buyer_name)}</div>
                <div>${safe(message.message)}</div>
            </div>`).join("");

        showScreen("buyerChat");
        scrollChat("buyer-chat-messages");
        refreshMessagesQuietly();
    } catch (error) {
        notify(error.message);
    }
}

async function sendBuyerMessage() {
    const input = document.getElementById("buyer-chat-input");
    const message = input?.value.trim();
    if (!message || !currentBuyerChatId) return;
    input.value = "";

    const container = document.getElementById("buyer-chat-messages");
    container.insertAdjacentHTML("beforeend", `<div class="message message-player"><div class="message-author">Ты</div><div>${safe(message)}</div></div>`);
    scrollChat("buyer-chat-messages");

    try {
        const result = await api(`/api/buyer-chat/${currentBuyerChatId}`, {
            method: "POST", body: JSON.stringify({ message })
        });
        container.insertAdjacentHTML("beforeend", `<div class="message message-ai"><div class="message-author">ИИ-покупатель</div><div>${safe(result.reply)}</div></div>`);
        document.getElementById("buyer-offer").textContent = money(result.offer);
        scrollChat("buyer-chat-messages");
        refreshMessagesQuietly();
    } catch (error) {
        notify(error.message);
    }
}

async function inspectBuyerCar() {
    if (!currentBuyerChatId) return;
    try {
        const result = await api("/api/buyer/inspect", {
            method: "POST", body: JSON.stringify({ chat_id: currentBuyerChatId })
        });
        currentBuyerInspected = true;
        notify(result.message || "Покупатель осмотрел автомобиль");
        openBuyerChat(currentBuyerChatId);
    } catch (error) {
        notify(error.message);
    }
}

async function completeBuyerDeal() {
    if (!currentBuyerChatId) return;
    if (!currentBuyerInspected) return notify("Сначала покупатель должен осмотреть автомобиль");
    const price = document.getElementById("buyer-offer").textContent;
    if (!confirm(`Подтвердить продажу автомобиля за ${price}?`)) return;

    try {
        const result = await api("/api/buyer/deal", {
            method: "POST", body: JSON.stringify({ chat_id: currentBuyerChatId })
        });
        notify(result.message || "Автомобиль продан!");
        currentBuyerChatId = null;
        await loadState();
        showScreen("garage");
    } catch (error) {
        notify(error.message);
    }
}
// --------------------------------------------------
// СООБЩЕНИЯ — ВСЕ ДИАЛОГИ С ИИ-ПОКУПАТЕЛЯМИ
// --------------------------------------------------

async function loadMessagesInbox() {
    const container = document.getElementById("messages-inbox");
    if (!container) return;

    try {
        const result = await api("/api/messages");
        const chats = Array.isArray(result) ? result : (result.chats || []);

        if (!chats.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">💬</div>
                    <h3>Сообщений пока нет</h3>
                    <p>Когда покупатели заинтересуются твоими автомобилями, переписки появятся здесь.</p>
                </div>`;
            return;
        }

        container.innerHTML = chats.map(chat => {
            const chatId = Number(chat.id);
            const unread = Number(chat.unread_count || 0);

            return `
                <article class="car-card message-preview" onclick="openBuyerChat(${chatId})">
                    <div class="car-card-top">
                        <div>
                            <h3>${safe(chat.buyer_name || "Покупатель")}</h3>
                            <p>${safe(chat.car_name || chat.car_title || "Автомобиль")}</p>
                        </div>
                        ${unread ? `<span class="notification-count">${unread}</span>` : ""}
                    </div>
                    <p class="muted">${safe(chat.last_message || "Открой диалог")}</p>
                    <div class="car-card-bottom">
                        <strong>${money(chat.offer || 0)}</strong>
                        <span class="muted">Открыть переписку →</span>
                    </div>
                </article>`;
        }).join("");
    } catch (error) {
        container.innerHTML = `<p class="muted">Не удалось загрузить сообщения.</p>`;
    }
}

// Обновление списка сообщений без уведомлений об ошибках
async function refreshMessagesQuietly() {
    try {
        await loadMessagesInbox();
    } catch (error) {
        console.error("Ошибка обновления сообщений:", error);
    }
}

// --------------------------------------------------
// УВЕДОМЛЕНИЯ
// --------------------------------------------------

async function loadNotifications() {
    try {
        const result = await api("/api/notifications");
        const notifications = Array.isArray(result)
            ? result
            : (result.notifications || []);

        const unread = notifications.filter(item => !item.is_read && !item.read);
        updateNotificationBadge(unread.length);

        const container = document.getElementById("notifications-list");
        if (!container) return;

        if (!notifications.length) {
            container.innerHTML = "<p class='muted'>Уведомлений пока нет.</p>";
            return;
        }

        container.innerHTML = notifications.map(item => `
            <article class="notification-item">
                <strong>${safe(item.title || "Уведомление")}</strong>
                <p>${safe(item.message || item.text || "")}</p>
                <span class="muted">${safe(item.created_at || "")}</span>
            </article>
        `).join("");
    } catch (error) {
        console.error("Ошибка загрузки уведомлений:", error);
    }
}

function updateNotificationBadge(count) {
    const badge = document.getElementById("notification-badge");
    if (!badge) return;

    badge.textContent = count > 99 ? "99+" : String(count);
    badge.style.display = count > 0 ? "inline-flex" : "none";
}

function showNotifications() {
    showScreen("notifications");
    loadNotifications();
}

// --------------------------------------------------
// ПЕРИОДИЧЕСКОЕ ОБНОВЛЕНИЕ
// --------------------------------------------------

let messagesRefreshTimer = null;

function startMessagesRefresh() {
    if (messagesRefreshTimer) {
        clearInterval(messagesRefreshTimer);
    }

    messagesRefreshTimer = setInterval(() => {
        if (document.visibilityState !== "visible") return;

        refreshMessagesQuietly();
        loadNotifications();

        if (currentBuyerChatId) {
            refreshCurrentBuyerChat();
        }
    }, 15000);
}

// Проверяем, появились ли новые сообщения в открытом диалоге
async function refreshCurrentBuyerChat() {
    if (!currentBuyerChatId) return;

    const container = document.getElementById("buyer-chat-messages");
    if (!container) return;

    try {
        const result = await api(`/api/buyer-chat/${currentBuyerChatId}`);
        const messages = result.messages || [];

        container.innerHTML = messages.map(message => `
            <div class="message ${message.sender === "player" ? "message-player" : "message-ai"}">
                <div class="message-author">${message.sender === "player" ? "Ты" : safe(result.chat.buyer_name || "ИИ-покупатель")}</div>
                <div>${safe(message.message)}</div>
            </div>
        `).join("");

        if (result.chat) {
            document.getElementById("buyer-offer").textContent = money(result.chat.offer || 0);
        }

        scrollChat("buyer-chat-messages");
    } catch (error) {
        console.error("Ошибка обновления диалога:", error);
    }
}

// --------------------------------------------------
// ОБНОВЛЕНИЕ ДАННЫХ ИГРЫ
// --------------------------------------------------

async function refreshGame() {
    try {
        await loadState();
        await loadNotifications();
        await refreshMessagesQuietly();
    } catch (error) {
        console.error("Ошибка обновления игры:", error);
    }
}

// --------------------------------------------------
// ЗАПУСК
// --------------------------------------------------

function setupGameEvents() {
    const chatInput = document.getElementById("chat-input");
    if (chatInput) {
        chatInput.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                sendChatMessage();
            }
        });
    }

    const buyerInput = document.getElementById("buyer-chat-input");
    if (buyerInput) {
        buyerInput.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                sendBuyerMessage();
            }
        });
    }

    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            refreshGame();
        }
    });
}

async function startGame() {
    setupGameEvents();

    try {
        await loadState();
        await loadNotifications();
        await refreshMessagesQuietly();
    } catch (error) {
        console.error("Ошибка запуска игры:", error);
    }

    startMessagesRefresh();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startGame, { once: true });
} else {
    startGame();
}