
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
let listingCarId = null;
let toastTimer = null;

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

    const button = document.createElement("button");

    button.id = "game-notification-button";
    button.type = "button";
    button.className = "game-notification-button";
    button.title = "Уведомления";
    button.setAttribute("aria-label", "Открыть уведомления");

    button.innerHTML = `
        <span class="game-notification-icon">🔔</span>
    `;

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
    `;

    document.head.appendChild(style);

    button.addEventListener("click", () => {
        showScreen("notifications");
    });

    const settingsButton = topbar.querySelector("button");

    if (settingsButton) {
        topbar.insertBefore(button, settingsButton);
    } else {
        topbar.appendChild(button);
    }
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

            progressFill.style.width = `${progress}%`;
            progressPercent.textContent = `${Math.floor(progress)}%`;
        }
    }, 100);

    try {
        // Сервер обрабатывает накопившуюся активность игрока
        // при загрузке профиля. Здесь не запускается фоновый расчёт.
        await loadState();

        progress = 100;
        progressFill.style.width = "100%";
        progressPercent.textContent = "100%";

        await new Promise(resolve => setTimeout(resolve, 450));

        gameUnlocked = true;

        const gate = document.getElementById("subscription-gate");

        if (gate) {
            gate.remove();
        }

        document.body.style.overflow = "";

        createNotificationButton();
        showScreen("home");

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
        market: 1,
        garage: 2,
        notifications: 3
    };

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

async function loadMyListings() {
    const container = document.getElementById("my-listings");

    if (!container) return;

    container.innerHTML = "<p class='muted'>Загружаем твои объявления...</p>";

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
        container.innerHTML = `<p class="muted">${safe(error.message)}</p>`;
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

        document.getElementById("listing-car-info").innerHTML = `
            <h3>${safe(car.name)}</h3>
            <p>${safe(car.year)} год · ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p>
            <p>${safe(car.condition || "")}</p>
        `;

        document.getElementById("listing-price").value = "";

        showScreen("createListing");
    } catch (error) {
        notify(error.message);
    }
}

async function createListing() {
    const price = Number(document.getElementById("listing-price").value);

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

        document.getElementById("chat-title").textContent =
            result.car.seller_name || "ИИ-продавец";

        document.getElementById("chat-car-info").innerHTML = `
            <h3>${safe(result.car.name)}</h3>
            <p>${safe(result.car.year)} год · ${Number(result.car.mileage || 0).toLocaleString("ru-RU")} км</p>
            <p>${safe(result.car.description || "")}</p>
        `;

        updateSellerPrice(result.current_price ?? result.price);

        const messages = result.messages || [];

        document.getElementById("chat-messages").innerHTML =
            messages.map(renderMessage).join("");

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
    const message = input.value.trim();

    if (!message || !currentCarId) return;

    input.value = "";

    const container = document.getElementById("chat-messages");

    container.insertAdjacentHTML("beforeend", renderMessage({
        sender: "player",
        message
    }));

    scrollChat("chat-messages");

    try {
        const result = await api(`/api/chat/${currentCarId}`, {
            method: "POST",
            body: JSON.stringify({ message })
        });

        container.insertAdjacentHTML("beforeend", renderMessage({
            sender: "seller",
            message: result.reply
        }));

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

    const price = document.getElementById("chat-price").textContent;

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
// ИИ-ПОКУПАТЕЛИ И ПРОДАЖА СВОЕЙ МАШИНЫ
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

async function openBuyerChat(chatId) {
    try {
        currentBuyerChatId = chatId;

        const result = await api(`/api/buyer-chat/${chatId}`);

        currentBuyerInspected = Boolean(
            result.chat.inspected ||
            result.chat.is_inspected
        );

        document.getElementById("buyer-chat-title").textContent =
            result.chat.buyer_name;

        document.getElementById("buyer-chat-info").innerHTML = `
            <p>Бюджет покупателя: <strong>${money(result.chat.budget)}</strong></p>
        `;

        document.getElementById("buyer-offer").textContent =
            money(result.chat.offer);

        document.getElementById("buyer-chat-messages").innerHTML =
            (result.messages || []).map(message => `
                <div class="message ${message.sender === "player" ? "message-player" : "message-ai"}">
                    <div class="message-author">
                        ${message.sender === "player" ? "Ты" : safe(result.chat.buyer_name)}
                    </div>
                    <div>${safe(message.message)}</div>
                </div>
            `).join("");

        showScreen("buyerChat");
        scrollChat("buyer-chat-messages");
    } catch (error) {
        toast(error.message, "error");
    }
}

async function sendBuyerMessage() {
    const input = document.getElementById("buyer-chat-input");
    const message = input.value.trim();

    if (!message || !currentBuyerChatId) return;

    input.value = "";

    const container = document.getElementById("buyer-chat-messages");

    container.insertAdjacentHTML("beforeend", `
        <div class="message message-player">
            <div class="message-author">Ты</div>
            <div>${safe(message)}</div>
        </div>
    `);

    scrollChat("buyer-chat-messages");

    try {
        const result = await api(`/api/buyer-chat/${currentBuyerChatId}`, {
            method: "POST",
            body: JSON.stringify({ message })
        });

        container.insertAdjacentHTML("beforeend", `
            <div class="message message-ai">
                <div class="message-author">ИИ-покупатель</div>
                <div>${safe(result.reply)}</div>
            </div>
        `);

        document.getElementById("buyer-offer").textContent =
            money(result.offer);

        scrollChat("buyer-chat-messages");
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

        currentBuyerInspected = true;

        toast(
            result.message || "Покупатель осмотрел автомобиль",
            "success",
            5000
        );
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

    const price = document.getElementById("buyer-offer").textContent;

    if (!confirm(`Подтвердить продажу автомобиля за ${price}?`)) return;

    try {
        const result = await api("/api/buyer/deal", {
            method: "POST",
            body: JSON.stringify({ chat_id: currentBuyerChatId })
        });

        toast(result.message || "Автомобиль продан!", "success");

        currentBuyerChatId = null;
        currentBuyerInspected = false;

        await loadState();
        showScreen("garage");
    } catch (error) {
        toast(error.message, "error");
    }
}

// --------------------------------------------------
// УВЕДОМЛЕНИЯ
// --------------------------------------------------

async function loadNotifications() {
    const container = document.getElementById("notifications-list");

    if (!container) return;

    container.innerHTML = "<p class='muted'>Загружаем уведомления...</p>";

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

        container.innerHTML = items.map(item => `
            <article class="car-card">
                <p>${safe(item.message)}</p>
                <small class="muted">${dateText(item.created_at)}</small>
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<p class='muted'>${safe(error.message)}</p>`;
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
