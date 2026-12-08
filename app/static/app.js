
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

function notify(message) {
    if (tg?.showAlert) {
        tg.showAlert(message);
    } else {
        alert(message);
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

        showScreen("home");

    } catch (error) {
        console.error("Ошибка загрузки игры:", error);
        setSubscriptionStatus("Не удалось загрузить игру. Попробуй ещё раз.");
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

// --------------------------------------------------
// ГЛАВНЫЙ ЭКРАН
// --------------------------------------------------

async function loadState() {
    try {
        gameState = await api("/api/state");

        document.getElementById("balance").textContent = money(gameState.balance);
        document.getElementById("level").textContent = gameState.level;

        const xp = Number(gameState.xp || 0);
        const next = Number(gameState.next_level_xp || 500);
        const percent = Math.min(100, next ? xp / next * 100 : 0);

        document.getElementById("xp-text").textContent = `${xp} / ${next} XP`;
        document.getElementById("xp-bar").style.width = `${percent}%`;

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

    document.getElementById("market-tab-selling").classList.toggle(
        "active",
        tab === "selling"
    );

    document.getElementById("market-tab-mine").classList.toggle(
        "active",
        tab === "mine"
    );

    document.getElementById("market-list").classList.toggle(
        "hidden",
        tab !== "selling"
    );

    document.getElementById("my-listings").classList.toggle(
        "hidden",
        tab !== "mine"
    );

    document.getElementById("market-section-title").textContent =
        tab === "selling" ? "Машины ИИ-продавцов" : "Твои объявления";

    document.getElementById("market-section-description").textContent =
        tab === "selling"
            ? "Выбирай автомобиль и торгуйся с продавцом"
            : "Просмотры, избранное и обращения ИИ-покупателей";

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

function showScreenWithoutReload(name) {
    document.querySelectorAll(".screen").forEach(screen => {
        screen.classList.remove("active");
    });

    document.getElementById(`screen-${name}`)?.classList.add("active");
}

async function loadMarketCars() {
    const container = document.getElementById("market-list");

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
// МОИ ПРЕДЛОЖЕНИЯ И СТАТИСТИКА
// --------------------------------------------------

async function loadMyListings() {
    const container = document.getElementById("my-listings");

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

        notify(result.added ? "Добавлено в избранное" : "Удалено из избранного");

        if (currentMarketTab === "selling") {
            loadMarketCars();
        }
    } catch (error) {
        notify(error.message);
    }
}

function showFavorites() {
    showScreen("favorites");
}

async function loadFavorites() {
    const container = document.getElementById("favorites-list");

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
                        onclick="toggleFavorite(${Number(car.id)}); loadFavorites();"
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

let listingCarId = null;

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

        notify("Объявление опубликовано!");

        showScreen("market");
        switchMarketTab("mine");
    } catch (error) {
        notify(error.message);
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

        notify("Объявление снято");

        loadMyListings();
        loadGarage();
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
        notify(error.message);
    }
}

function updateSellerPrice(price) {
    document.getElementById("chat-price").textContent = money(price);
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
        notify(error.message);
    }
}

async function inspectCar() {
    if (!currentCarId) return;

    try {
        const result = await api("/api/inspect", {
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
        });

        notify(
            `Осмотр завершён.\nСостояние: ${result.condition}\nПробег: ${Number(result.mileage).toLocaleString("ru-RU")} км\n${result.description || ""}`
        );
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
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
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

        if (!currentBuyerChats.length) {
            container.innerHTML = "<p class='muted'>Пока нет покупателей.</p>";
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
        notify(error.message);
    }
}

async function openBuyerChat(chatId) {
    try {
        currentBuyerChatId = chatId;
        currentBuyerInspected = false;

        const result = await api(`/api/buyer-chat/${chatId}`);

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
        notify(error.message);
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
        notify(error.message);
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

        notify(result.message || "Покупатель осмотрел автомобиль");
    } catch (error) {
        notify(error.message);
    }
}

async function completeBuyerDeal() {
    if (!currentBuyerChatId) return;

    if (!currentBuyerInspected) {
        notify("Сначала покупатель должен осмотреть автомобиль");
        return;
    }

    const price = document.getElementById("buyer-offer").textContent;

    if (!confirm(`Подтвердить продажу автомобиля за ${price}?`)) return;

    try {
        const result = await api("/api/buyer/deal", {
            method: "POST",
            body: JSON.stringify({ chat_id: currentBuyerChatId })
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
// УВЕДОМЛЕНИЯ
// --------------------------------------------------

async function loadNotifications() {
    const container = document.getElementById("notifications-list");

    container.innerHTML = "<p class='muted'>Загружаем уведомления...</p>";

    try {
        const items = await api("/api/notifications");

        if (!items.length) {
            container.innerHTML = "<p class='muted'>Пока нет уведомлений.</p>";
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

createSubscriptionScreen();

if (!tg?.initData) {
    setSubscriptionStatus("Открой игру через Telegram, чтобы проверить подписку.");
} else {
    checkSubscription();
}
