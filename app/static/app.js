
const tg = window.Telegram?.WebApp;

if (tg) {
    tg.ready();
    tg.expand();
}

const API = "";

let state = null;
let currentScreen = "home";
let currentCarId = null;
let currentBuyerChatId = null;
let currentGarageCarId = null;
let boardTab = "selling";
let chatBusy = false;
let marketListings = [];

const $ = (id) => document.getElementById(id);

function money(value) {
    return new Intl.NumberFormat("ru-RU").format(Number(value) || 0) + " ₽";
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

async function api(url, options = {}) {
    const headers = {
        "Content-Type": "application/json",
        ...(options.headers || {})
    };

    if (tg?.initData) {
        headers["X-Telegram-Init-Data"] = tg.initData;
    }

    const response = await fetch(API + url, {
        ...options,
        headers
    });

    let data = {};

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

function notify(message) {
    if (tg?.showAlert) {
        tg.showAlert(String(message));
    } else {
        alert(String(message));
    }
}

function showScreen(screen) {
    const target = $(screen);
    if (!target) {
        console.warn("Экран не найден:", screen);
        return;
    }

    currentScreen = screen;

    document.querySelectorAll(".screen").forEach((element) => {
        element.classList.remove("active");
    });

    target.classList.add("active");

    document.querySelectorAll(".nav-btn").forEach((button) => {
        button.classList.toggle(
            "active",
            button.dataset.screen === screen
        );
    });

    if (screen === "home") loadHome();
    if (screen === "market") loadBoard();
    if (screen === "garage") loadGarage();
    if (screen === "sales") loadSales();
    if (screen === "notifications") loadNotifications();
}

function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value;
}

/* =========================
   ГЛАВНАЯ
========================= */

async function loadHome() {
    try {
        state = await api("/api/state");

        setText("balance", money(state.balance));

        const level = Number(state.level || 1);
        const xp = Number(state.xp || 0);
        const nextXp = Number(state.next_level_xp || 100);

        setText("progressText", `Уровень ${level}`);
        setText("xpText", `Опыт: ${xp} XP`);
        setText("levelBadge", `${level} LVL`);

        const progressBar = $("progressBar");
        if (progressBar) {
            const percent = Math.max(
                0,
                Math.min(100, nextXp > 0 ? xp / nextXp * 100 : 0)
            );
            progressBar.style.width = percent + "%";
        }

        const garage = state.garage || [];
        setText("garageCount", `${garage.length} автомобилей`);

        const workshopStatus = $("workshopStatus");
        if (workshopStatus) {
            workshopStatus.textContent = "Мастерская готова к работе";
        }

        renderHomeEvents(state.events || []);
    } catch (error) {
        console.error(error);
        notify(error.message);
    }
}

function renderHomeEvents(events) {
    const container = $("homeEvents");
    if (!container) return;

    container.innerHTML = "";

    if (!events.length) {
        container.innerHTML = `
            <div class="empty-text">
                Здесь будут отображаться события твоего бизнеса
            </div>
        `;
        return;
    }

    events.slice(0, 5).forEach((event) => {
        const card = document.createElement("div");
        card.className = "notification-card";
        card.innerHTML = `
            <h3>${escapeHtml(event.title || "Событие")}</h3>
            <p>${escapeHtml(event.message || "")}</p>
        `;
        container.appendChild(card);
    });
}

/* =========================
   ДОСКА ОБЪЯВЛЕНИЙ
========================= */

function switchBoardTab(tab) {
    boardTab = tab;

    document.querySelectorAll("[data-board-tab]").forEach((button) => {
        button.classList.toggle(
            "active",
            button.dataset.boardTab === tab
        );
    });

    loadBoard();
}

async function loadBoard() {
    const container = $("marketList");
    if (!container) return;

    container.innerHTML = `
        <div class="loading-text">Загружаем объявления...</div>
    `;

    try {
        const data = await api(
            "/api/listings?type=" + encodeURIComponent(boardTab)
        );

        marketListings = data.listings || data.items || [];
        renderBoard();
    } catch (error) {
        container.innerHTML = "";
        notify(error.message);
    }
}

function renderBoard() {
    const container = $("marketList");
    if (!container) return;

    const search = ($("marketSearch")?.value || "").trim().toLowerCase();
    const condition = $("marketCondition")?.value || "all";
    const sort = $("marketSort")?.value || "default";

    let listings = [...marketListings];

    if (search) {
        listings = listings.filter((item) => {
            const name = (
                item.car_name ||
                item.name ||
                ""
            ).toLowerCase();

            return name.includes(search);
        });
    }

    if (condition !== "all") {
        listings = listings.filter(
            (item) => item.condition === condition
        );
    }

    if (sort === "cheap") {
        listings.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
    } else if (sort === "expensive") {
        listings.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
    } else if (sort === "new") {
        listings.sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
    }

    container.innerHTML = "";

    if (!listings.length) {
        container.innerHTML = `
            <div class="empty-text">
                ${boardTab === "selling"
                    ? "Подходящих объявлений о продаже пока нет"
                    : "Заявок на покупку пока нет"}
            </div>
        `;
        return;
    }

    listings.forEach((listing) => {
        container.appendChild(createListingCard(listing));
    });
}

function createListingCard(listing) {
    const isWanted = boardTab === "buying";
    const element = document.createElement("div");

    element.className = "car-card listing-card";

    const name = listing.car_name || listing.name || "Автомобиль";
    const price = Number(listing.price || 0);

    element.innerHTML = `
        <div class="listing-tag">
            ${isWanted ? "ИЩУ АВТОМОБИЛЬ" : "ПРОДАЁТСЯ"}
        </div>

        <div class="car-card-info">
            <h3>${escapeHtml(name)}</h3>
            ${listing.year ? `<p>Год: ${escapeHtml(listing.year)}</p>` : ""}
            ${listing.mileage !== undefined
                ? `<p>Пробег: ${Number(listing.mileage).toLocaleString("ru-RU")} км</p>`
                : ""}
            ${listing.condition
                ? `<p>Состояние: ${escapeHtml(listing.condition)}</p>`
                : ""}
            <div class="car-price">
                ${price > 0 ? money(price) : "Цена обсуждается"}
            </div>
            ${listing.description
                ? `<p>${escapeHtml(listing.description)}</p>`
                : ""}
            ${listing.seller_name
                ? `<p>Продавец: ${escapeHtml(listing.seller_name)}</p>`
                : ""}
        </div>

        <button class="primary-btn">
            ${isWanted ? "Подробнее" : "Связаться с продавцом"}
        </button>
    `;

    element.querySelector("button").addEventListener("click", () => {
        if (isWanted) {
            notify(
                `${listing.buyer_name || "Покупатель"} ищет ${name}. ` +
                `Бюджет: ${price ? money(price) : "обсуждается"}`
            );
        } else {
            openSeller(listing.car_id || listing.id);
        }
    });

    return element;
}

/* =========================
   МОИ ПРОДАЖИ
========================= */

async function loadSales() {
    const container = $("salesList");
    if (!container) return;

    container.innerHTML = `
        <div class="loading-text">Загружаем твои объявления...</div>
    `;

    try {
        const data = await api("/api/my-listings");
        const listings = data.listings || [];

        setText("salesCount", listings.length);

        const offers = listings.reduce(
            (sum, item) => sum + Number(item.offers_count || 0),
            0
        );

        setText("salesOffersCount", offers);

        container.innerHTML = "";

        if (!listings.length) {
            container.innerHTML = `
                <div class="empty-text">
                    У тебя пока нет объявлений.<br>
                    Выбери автомобиль в гараже и выставь его на продажу.
                </div>
            `;
            return;
        }

        listings.forEach((listing) => {
            const card = document.createElement("div");
            card.className = "car-card";

            card.innerHTML = `
                <div class="listing-tag">ТВОЁ ОБЪЯВЛЕНИЕ</div>
                <div class="car-card-info">
                    <h3>${escapeHtml(listing.car_name || listing.name)}</h3>
                    <p>Статус: ${escapeHtml(listing.status_label || "Активно")}</p>
                    <div class="car-price">${money(listing.price)}</div>
                    <p>Предложений покупателей: ${Number(listing.offers_count || 0)}</p>
                </div>
                <button class="secondary-btn full-btn">Снять с продажи</button>
            `;

            card.querySelector("button").addEventListener("click", () => {
                removeListing(listing.id);
            });

            container.appendChild(card);
        });
    } catch (error) {
        container.innerHTML = "";
        notify(error.message);
    }
}

async function removeListing(listingId) {
    if (!confirm("Снять объявление с продажи?")) return;

    try {
        const data = await api("/api/listings/remove", {
            method: "POST",
            body: JSON.stringify({ listing_id: listingId })
        });

        notify(data.message || "Объявление снято");
        loadSales();
    } catch (error) {
        notify(error.message);
    }
}

/* =========================
   ГАРАЖ
========================= */

async function loadGarage() {
    const container = $("garageList");
    if (!container) return;

    container.innerHTML = `
        <div class="loading-text">Загружаем гараж...</div>
    `;

    try {
        state = await api("/api/state");

        const cars = state.garage || [];
        setText("garageCount", `${cars.length} автомобилей`);

        container.innerHTML = "";

        if (!cars.length) {
            container.innerHTML = `
                <div class="empty-text">
                    Гараж пока пуст.<br>
                    Купи автомобиль на доске объявлений.
                </div>
            `;
            return;
        }

        cars.forEach((car) => {
            const card = document.createElement("div");
            card.className = "car-card";

            card.innerHTML = `
                <div class="car-card-info">
                    <h3>${escapeHtml(car.name)}</h3>
                    <p>Год: ${escapeHtml(car.year || "Не указан")}</p>
                    <p>Пробег: ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p>
                    <p>Состояние: ${escapeHtml(car.condition || "Не указано")}</p>
                    <div class="car-price">${money(car.price)}</div>
                </div>
                <button class="primary-btn">Выставить на продажу</button>
            `;

            card.querySelector("button").addEventListener("click", () => {
                openCreateListing(car);
            });

            container.appendChild(card);
        });
    } catch (error) {
        container.innerHTML = "";
        notify(error.message);
    }
}

/* =========================
   СОЗДАНИЕ ОБЪЯВЛЕНИЯ
========================= */

function openCreateListing(car) {
    currentGarageCarId = car.id;

    setText("listingCarName", car.name);

    const priceInput = $("listingPrice");
    const descriptionInput = $("listingDescription");

    if (priceInput) priceInput.value = car.price || "";
    if (descriptionInput) descriptionInput.value = "";

    showScreen("createListing");
}

async function publishListing() {
    if (!currentGarageCarId) {
        notify("Сначала выбери автомобиль в гараже");
        return;
    }

    const price = Number($("listingPrice")?.value);
    const description = $("listingDescription")?.value?.trim() || "";

    if (!Number.isFinite(price) || price <= 0) {
        notify("Укажи правильную цену автомобиля");
        return;
    }

    try {
        const data = await api("/api/listings/create", {
            method: "POST",
            body: JSON.stringify({
                car_id: currentGarageCarId,
                price,
                description
            })
        });

        notify(data.message || "Объявление опубликовано!");

        currentGarageCarId = null;
        showScreen("sales");
    } catch (error) {
        notify(error.message);
    }
}

/* =========================
   ЧАТ С ПРОДАВЦОМ
========================= */

async function openSeller(carId) {
    currentCarId = carId;

    try {
        const data = await api("/api/chat/open", {
            method: "POST",
            body: JSON.stringify({ car_id: carId })
        });

        const seller = data.seller || {};

        setText("chatSellerName", seller.name || "Продавец");
        setText("chatCarName", data.car?.name || "Автомобиль");

        const container = $("chatMessages");
        if (container) {
            container.innerHTML = "";

            (data.messages || []).forEach((message) => {
                addChatMessage(message.role, message.content);
            });

            if (!data.messages?.length && data.reply) {
                addChatMessage("assistant", data.reply);
            }
        }

        showScreen("chat");
    } catch (error) {
        notify(error.message);
    }
}

function addChatMessage(role, content) {
    const container = $("chatMessages");
    if (!container) return;

    const message = document.createElement("div");
    message.className = role === "user"
        ? "chat-message user-message"
        : "chat-message seller-message";

    message.textContent = content;
    container.appendChild(message);
    container.scrollTop = container.scrollHeight;
}

async function sendChatMessage() {
    if (chatBusy || !currentCarId) return;

    const input = $("chatInput");
    const message = input?.value.trim();

    if (!message) return;

    input.value = "";
    addChatMessage("user", message);

    chatBusy = true;

    try {
        const data = await api("/api/chat", {
            method: "POST",
            body: JSON.stringify({
                car_id: currentCarId,
                message
            })
        });

        addChatMessage("assistant", data.reply || "Продавец не ответил.");
    } catch (error) {
        notify(error.message);
    } finally {
        chatBusy = false;
    }
}

async function inspectCar() {
    if (!currentCarId) return;

    try {
        const data = await api("/api/inspect", {
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
        });

        notify(data.message || "Автомобиль осмотрен");
    } catch (error) {
        notify(error.message);
    }
}

async function buyCurrentCar() {
    if (!currentCarId) return;
    if (!confirm("Купить этот автомобиль?")) return;

    try {
        const data = await api("/api/buy", {
            method: "POST",
            body: JSON.stringify({ car_id: currentCarId })
        });

        notify(data.message || "Автомобиль куплен!");
        showScreen("garage");
    } catch (error) {
        notify(error.message);
    }
}

/* =========================
   ЧАТ С ПОКУПАТЕЛЕМ
========================= */

async function openBuyerChat(chatId) {
    currentBuyerChatId = chatId;

    try {
        const data = await api("/api/buyer-chat/open", {
            method: "POST",
            body: JSON.stringify({ chat_id: chatId })
        });

        setText("buyerChatName", data.buyer_name || "Покупатель");
        setText("buyerChatCarName", data.car_name || "Твой автомобиль");

        const container = $("buyerChatMessages");
        if (container) {
            container.innerHTML = "";

            (data.messages || []).forEach((message) => {
                addBuyerMessage(message.role, message.content);
            });
        }

        showScreen("buyerChat");
    } catch (error) {
        notify(error.message);
    }
}

function addBuyerMessage(role, content) {
    const container = $("buyerChatMessages");
    if (!container) return;

    const message = document.createElement("div");
    message.className = role === "user"
        ? "chat-message user-message"
        : "chat-message seller-message";

    message.textContent = content;
    container.appendChild(message);
    container.scrollTop = container.scrollHeight;
}

async function sendBuyerMessage() {
    if (chatBusy || !currentBuyerChatId) return;

    const input = $("buyerChatInput");
    const message = input?.value.trim();

    if (!message) return;

    input.value = "";
    addBuyerMessage("user", message);

    chatBusy = true;

    try {
        const data = await api("/api/buyer-chat", {
            method: "POST",
            body: JSON.stringify({
                chat_id: currentBuyerChatId,
                message
            })
        });

        addBuyerMessage("assistant", data.reply || "Покупатель пока молчит.");
    } catch (error) {
        notify(error.message);
    } finally {
        chatBusy = false;
    }
}

async function inspectForBuyer() {
    if (!currentBuyerChatId) return;

    try {
        const data = await api("/api/buyer/inspect", {
            method: "POST",
            body: JSON.stringify({ chat_id: currentBuyerChatId })
        });

        if (data.reply) {
            addBuyerMessage("assistant", data.reply);
        }

        notify(data.message || "Осмотр завершён");
    } catch (error) {
        notify(error.message);
    }
}

async function confirmBuyerDeal() {
    if (!currentBuyerChatId) return;

    if (!confirm("Подтвердить продажу автомобиля?")) return;

    try {
        const data = await api("/api/buyer/deal", {
            method: "POST",
            body: JSON.stringify({ chat_id: currentBuyerChatId })
        });

        notify(data.message || "Сделка завершена!");

        currentBuyerChatId = null;
        showScreen("sales");
    } catch (error) {
        notify(error.message);
    }
}

/* =========================
   УВЕДОМЛЕНИЯ
========================= */

async function loadNotifications() {
    const container = $("notificationsList");
    if (!container) return;

    container.innerHTML = `
        <div class="loading-text">Загружаем уведомления...</div>
    `;

    try {
        const data = await api("/api/notifications");
        const notifications = data.notifications || [];

        container.innerHTML = "";

        if (!notifications.length) {
            container.innerHTML = `
                <div class="empty-text">Новых уведомлений пока нет</div>
            `;
            return;
        }

        notifications.forEach((item) => {
            const card = document.createElement("div");
            card.className = "notification-card";

            card.innerHTML = `
                <h3>${escapeHtml(item.title || "Уведомление")}</h3>
                <p>${escapeHtml(item.message || "")}</p>
                <small>${escapeHtml(item.created_at || "")}</small>
            `;

            if (item.chat_id) {
                const button = document.createElement("button");
                button.className = "primary-btn full-btn";
                button.textContent = "Ответить покупателю";
                button.addEventListener("click", () => {
                    openBuyerChat(item.chat_id);
                });
                card.appendChild(button);
            }

            container.appendChild(card);
        });
    } catch (error) {
        container.innerHTML = "";
        notify(error.message);
    }
}

/* =========================
   НАСТРОЙКИ
========================= */

function setupSettings() {
    const settings = [
        "soundSetting",
        "notificationSetting",
        "animationSetting"
    ];

    settings.forEach((id) => {
        const input = $(id);
        if (!input) return;

        const saved = localStorage.getItem(id);
        if (saved !== null) {
            input.checked = saved === "true";
        }

        input.addEventListener("change", () => {
            localStorage.setItem(id, String(input.checked));
        });
    });
}

/* =========================
   ЗАПУСК И ОБРАБОТЧИКИ
========================= */

document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("[data-screen]").forEach((button) => {
        button.addEventListener("click", () => {
            showScreen(button.dataset.screen);
        });
    });

    document.querySelectorAll("[data-board-tab]").forEach((button) => {
        button.addEventListener("click", () => {
            switchBoardTab(button.dataset.boardTab);
        });
    });

    $("chatSend")?.addEventListener("click", sendChatMessage);
    $("buyerChatSend")?.addEventListener("click", sendBuyerMessage);

    $("chatInput")?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") sendChatMessage();
    });

    $("buyerChatInput")?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") sendBuyerMessage();
    });

    $("inspectButton")?.addEventListener("click", inspectCar);
    $("buyButton")?.addEventListener("click", buyCurrentCar);

    $("publishListingButton")?.addEventListener("click", publishListing);
    $("buyerInspectButton")?.addEventListener("click", inspectForBuyer);
    $("buyerDealButton")?.addEventListener("click", confirmBuyerDeal);

    $("marketSearch")?.addEventListener("input", renderBoard);
    $("marketSort")?.addEventListener("change", renderBoard);
    $("marketCondition")?.addEventListener("change", renderBoard);

    setupSettings();
    showScreen("home");
});

window.showScreen = showScreen;
window.openSeller = openSeller;
window.openBuyerChat = openBuyerChat;
window.switchBoardTab = switchBoardTab;
