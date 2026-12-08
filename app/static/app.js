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
let currentListingId = null;
let currentGarageCarId = null;
let boardTab = "selling";
let chatBusy = false;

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
    currentScreen = screen;

    document.querySelectorAll(".screen").forEach((element) => {
        element.classList.remove("active");
    });

    const target = $(screen);
    if (target) {
        target.classList.add("active");
    }

    document.querySelectorAll(".nav-btn").forEach((button) => {
        button.classList.toggle(
            "active",
            button.dataset.screen === screen
        );
    });

    if (screen === "home") {
        load();
    }

    if (screen === "market") {
        loadBoard();
    }

    if (screen === "garage") {
        loadGarage();
    }

    if (screen === "notifications") {
        loadNotifications();
    }
}

function setText(id, value) {
    const element = $(id);
    if (element) {
        element.textContent = value;
    }
}

function renderBalance(balance) {
    setText("balance", money(balance));
}

async function load() {
    try {
        state = await api("/api/state");

        renderBalance(state.balance);

        const progress = $("progressText");
        if (progress) {
            progress.textContent = state.level
                ? `Уровень ${state.level}`
                : "Начинающий перекуп";
        }

        const progressBar = $("progressBar");
        if (progressBar && state.xp !== undefined && state.next_level_xp) {
            const percent = Math.min(
                100,
                Math.round(state.xp / state.next_level_xp * 100)
            );
            progressBar.style.width = percent + "%";
        }

        renderHomeMarket(state.cars || state.market || []);
        renderHomeGarage(state.garage || []);
    } catch (error) {
        console.error(error);
        notify(error.message);
    }
}

function carCard(car, buttonText, buttonAction) {
    const element = document.createElement("div");
    element.className = "car-card";

    element.innerHTML = `
        <div class="car-card-info">
            <h3>${escapeHtml(car.name)}</h3>
            <p>${escapeHtml(car.year || "Год не указан")} год</p>
            <p>Пробег: ${Number(car.mileage || 0).toLocaleString("ru-RU")} км</p>
            <p>Состояние: ${escapeHtml(car.condition || "Не указано")}</p>
            <div class="car-price">${money(car.price)}</div>
        </div>
        <button class="primary-btn">${escapeHtml(buttonText)}</button>
    `;

    element.querySelector("button").addEventListener("click", buttonAction);

    return element;
}

function renderHomeMarket(cars) {
    const container = $("homeMarketList");
    if (!container) return;

    container.innerHTML = "";

    cars.slice(0, 3).forEach((car) => {
        container.appendChild(
            carCard(car, "Посмотреть", () => openSeller(car.id))
        );
    });
}

function renderHomeGarage(cars) {
    const container = $("homeGarageList");
    if (!container) return;

    container.innerHTML = "";

    if (!cars.length) {
        container.innerHTML = "<p class='empty-text'>Гараж пока пуст</p>";
        return;
    }

    cars.slice(0, 2).forEach((car) => {
        container.appendChild(
            carCard(car, "Выставить на продажу", () => openCreateListing(car))
        );
    });
}

/* ---------------------------
   ДОСКА ОБЪЯВЛЕНИЙ
---------------------------- */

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

    container.innerHTML = "<p class='loading-text'>Загружаем объявления...</p>";

    try {
        const data = await api("/api/listings?type=" + encodeURIComponent(boardTab));
        const listings = data.listings || data.items || [];

        container.innerHTML = "";

        if (!listings.length) {
            container.innerHTML = `
                <p class="empty-text">
                    ${boardTab === "selling"
                        ? "Пока нет объявлений о продаже"
                        : "Пока нет заявок на покупку"}
                </p>
            `;
            return;
        }

        listings.forEach((listing) => {
            container.appendChild(renderListing(listing));
        });
    } catch (error) {
        container.innerHTML = "";
        notify(error.message);
    }
}

function renderListing(listing) {
    const element = document.createElement("div");
    element.className = "car-card listing-card";

    const isWanted = boardTab === "buying";

    element.innerHTML = `
        <div class="car-card-info">
            <div class="listing-tag">
                ${isWanted ? "ИЩУ АВТОМОБИЛЬ" : "ПРОДАЁТСЯ"}
            </div>
            <h3>${escapeHtml(listing.car_name || listing.name || "Автомобиль")}</h3>
            <p>${escapeHtml(listing.year || "")}</p>
            ${listing.mileage !== undefined
                ? `<p>Пробег: ${Number(listing.mileage).toLocaleString("ru-RU")} км</p>`
                : ""}
            ${listing.condition
                ? `<p>Состояние: ${escapeHtml(listing.condition)}</p>`
                : ""}
            <div class="car-price">
                ${listing.price ? money(listing.price) : "Цена обсуждается"}
            </div>
            ${listing.description
                ? `<p>${escapeHtml(listing.description)}</p>`
                : ""}
            ${listing.seller_name
                ? `<p>Продавец: ${escapeHtml(listing.seller_name)}</p>`
                : ""}
        </div>
        <button class="primary-btn">
            ${isWanted ? "Подробнее" : "Написать"}
        </button>
    `;

    element.querySelector("button").addEventListener("click", () => {
        if (isWanted) {
            openWantedListing(listing);
        } else if (listing.owner_id === state?.player_id) {
            notify("Это ваше объявление");
        } else {
            openSeller(listing.car_id || listing.id);
        }
    });

    return element;
}

function openWantedListing(listing) {
    notify(
        `${listing.buyer_name || "Покупатель"} ищет: ` +
        `${listing.car_name || listing.name || "автомобиль"}.\n` +
        `Бюджет: ${listing.price ? money(listing.price) : "обсуждается"}`
    );
}

/* ---------------------------
   ПОКУПКА АВТОМОБИЛЕЙ
---------------------------- */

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

        const messages = $("chatMessages");
        if (messages) {
            messages.innerHTML = "";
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
    if (!input) return;

    const message = input.value.trim();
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
        await load();
    } catch (error) {
        notify(error.message);
    }
}

async function buyCurrentCar() {
    if (!currentCarId) return;

    const confirmed = confirm("Купить этот автомобиль?");
    if (!confirmed) return;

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

/* ---------------------------
   ГАРАЖ И СОЗДАНИЕ ОБЪЯВЛЕНИЯ
---------------------------- */

async function loadGarage() {
    const container = $("garageList");
    if (!container) return;

    container.innerHTML = "<p class='loading-text'>Загружаем гараж...</p>";

    try {
        const data = await api("/api/state");
        renderBalance(data.balance);

        const cars = data.garage || [];
        container.innerHTML = "";

        if (!cars.length) {
            container.innerHTML = "<p class='empty-text'>В гараже пока нет автомобилей</p>";
            return;
        }

        cars.forEach((car) => {
            const card = carCard(
                car,
                "Выставить на продажу",
                () => openCreateListing(car)
            );

            container.appendChild(card);
        });
    } catch (error) {
        container.innerHTML = "";
        notify(error.message);
    }
}

function openCreateListing(car) {
    currentGarageCarId = car.id;

    const carName = $("listingCarName");
    const priceInput = $("listingPrice");
    const descriptionInput = $("listingDescription");

    if (carName) {
        carName.textContent = car.name;
    }

    if (priceInput) {
        priceInput.value = car.price || "";
    }

    if (descriptionInput) {
        descriptionInput.value = "";
    }

    showScreen("createListing");
}

async function publishListing() {
    if (!currentGarageCarId) {
        notify("Сначала выберите автомобиль");
        return;
    }

    const price = Number($("listingPrice")?.value);
    const description = $("listingDescription")?.value?.trim() || "";

    if (!Number.isFinite(price) || price <= 0) {
        notify("Укажите правильную цену");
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
        showScreen("market");
    } catch (error) {
        notify(error.message);
    }
}

/* ---------------------------
   ЧАТ С ПОКУПАТЕЛЕМ
---------------------------- */

async function openBuyerChat(chatId) {
    currentBuyerChatId = chatId;

    try {
        const data = await api("/api/buyer-chat/open", {
            method: "POST",
            body: JSON.stringify({ chat_id: chatId })
        });

        setText("buyerChatName", data.buyer_name || "Покупатель");
        setText("buyerChatCarName", data.car_name || "Ваш автомобиль");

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
    if (!input) return;

    const message = input.value.trim();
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

        notify(data.message || "Покупатель осмотрел автомобиль");
    } catch (error) {
        notify(error.message);
    }
}

async function confirmBuyerDeal() {
    if (!currentBuyerChatId) return;

    const confirmed = confirm(
        "Подтвердить продажу автомобиля этому покупателю?"
    );

    if (!confirmed) return;

    try {
        const data = await api("/api/buyer/deal", {
            method: "POST",
            body: JSON.stringify({ chat_id: currentBuyerChatId })
        });

        notify(data.message || "Сделка завершена!");
        currentBuyerChatId = null;
        showScreen("garage");
    } catch (error) {
        notify(error.message);
    }
}

/* ---------------------------
   УВЕДОМЛЕНИЯ
---------------------------- */

async function loadNotifications() {
    const container = $("notificationsList");
    if (!container) return;

    container.innerHTML = "<p class='loading-text'>Загружаем уведомления...</p>";

    try {
        const data = await api("/api/notifications");
        const notifications = data.notifications || [];

        container.innerHTML = "";

        if (!notifications.length) {
            container.innerHTML = "<p class='empty-text'>Новых уведомлений нет</p>";
            return;
        }

        notifications.forEach((item) => {
            const element = document.createElement("div");
            element.className = "notification-card";

            element.innerHTML = `
                <h3>${escapeHtml(item.title || "Уведомление")}</h3>
                <p>${escapeHtml(item.message || "")}</p>
                <small>${escapeHtml(item.created_at || "")}</small>
            `;

            if (item.chat_id) {
                const button = document.createElement("button");
                button.className = "primary-btn";
                button.textContent = "Ответить";
                button.addEventListener("click", () => {
                    openBuyerChat(item.chat_id);
                });
                element.appendChild(button);
            }

            container.appendChild(element);
        });
    } catch (error) {
        container.innerHTML = "";
        notify(error.message);
    }
}

/* ---------------------------
   НАСТРОЙКА КНОПОК
---------------------------- */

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

    $("backToGarage")?.addEventListener("click", () => showScreen("garage"));
    $("backToBoard")?.addEventListener("click", () => showScreen("market"));

    showScreen("home");
});

window.showScreen = showScreen;
window.openSeller = openSeller;
window.openBuyerChat = openBuyerChat;
window.openCreateListing = openCreateListing;
window.publishListing = publishListing;
window.switchBoardTab = switchBoardTab;