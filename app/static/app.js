
const tg = window.Telegram?.WebApp;

if (tg) {
  tg.ready();
  tg.expand();
}

let state = null;
let currentCar = null;
let currentSeller = null;
let inspected = false;
let sending = false;

function show(id) {
  document.querySelectorAll(".screen").forEach(x =>
    x.classList.remove("active")
  );

  document.getElementById(id).classList.add("active");

  document.querySelectorAll("nav button").forEach(x => {
    x.classList.toggle("selected", x.dataset.screen === id);
  });
}

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";

  setTimeout(() => {
    el.style.display = "none";
  }, 2300);
}

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json"
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.detail || "Ошибка сервера");
  }

  return data;
}

function updateProgress(data) {
  const level = Number(data.level) || 1;
  const xp = Number(data.xp) || 0;
  const next = Number(data.next_level_xp) || 100;

  document.getElementById("levelValue").textContent = level;

  if (Number.isFinite(data.xp)) {
    document.getElementById("xpValue").textContent =
      `${xp.toLocaleString("ru-RU")} / ${next.toLocaleString("ru-RU")} XP`;

    document.getElementById("xpBar").style.width =
      `${Math.min(100, xp / next * 100)}%`;

    document.getElementById("nextReward").textContent =
      data.next_reward
        ? `Награда: ${Number(data.next_reward).toLocaleString("ru-RU")} ₽`
        : "Следующий уровень";
  } else {
    document.getElementById("xpValue").textContent =
      "Система опыта подключается";

    document.getElementById("nextReward").textContent =
      "Награды за уровни";

    document.getElementById("xpBar").style.width = "0%";
  }
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function card(c, fn, label) {
  return `
    <article class="car">
      <h3>${escapeHTML(c.name)} · ${escapeHTML(c.year)}</h3>
      <p>Пробег: ${Number(c.mileage).toLocaleString("ru-RU")} км</p>
      <p>Состояние: ${escapeHTML(c.condition)}</p>
      <div class="price">${Number(c.price).toLocaleString("ru-RU")} ₽</div>
      <button class="action" onclick="${fn}(${Number(c.id)})">${label}</button>
    </article>
  `;
}

async function load() {
  try {
    state = await api("/api/state");

    document.getElementById("balance").textContent =
      state.balance.toLocaleString("ru-RU") + " ₽";

    document.getElementById("garageCount").textContent =
      state.garage.length;

    updateProgress(state);

    document.getElementById("marketList").innerHTML =
      state.market.length
        ? state.market.map(c =>
            card(c, "openSeller", "Написать продавцу")
          ).join("")
        : "<p class='muted'>Пока нет объявлений.</p>";

    document.getElementById("garageList").innerHTML =
      state.garage.length
        ? state.garage.map(c =>
            card(c, "sellCar", "Продать автомобиль")
          ).join("")
        : "<p class='muted'>Гараж пока пуст. Загляни на авторынок!</p>";

  } catch (error) {
    toast(error.message);
  }
}

function updateChatPrice(price) {
  if (!currentCar) return;

  currentCar.price = Number(price);

  document.getElementById("chatCarPrice").textContent =
    `${Number(price).toLocaleString("ru-RU")} ₽`;

  if (state) {
    const marketCar = state.market.find(
      car => Number(car.id) === Number(currentCar.id)
    );

    if (marketCar) {
      marketCar.price = Number(price);
    }
  }
}

function renderMessages(history) {
  const box = document.getElementById("chatMessages");
  box.innerHTML = "";

  history.forEach(message => {
    const bubble = document.createElement("div");

    bubble.className =
      "chat-message " +
      (message.who === "seller" ? "seller" : "player");

    bubble.textContent = message.text;
    box.appendChild(bubble);
  });

  box.scrollTop = box.scrollHeight;
}

async function openSeller(id) {
  if (!state) return;

  currentCar = state.market.find(
    car => Number(car.id) === Number(id)
  );

  if (!currentCar) {
    toast("Объявление больше недоступно");
    return;
  }

  currentSeller = null;
  inspected = false;

  document.getElementById("chatCarTitle").textContent =
    `${currentCar.name} · ${currentCar.year}`;

  document.getElementById("chatCarDetails").textContent =
    `Пробег: ${Number(currentCar.mileage).toLocaleString("ru-RU")} км`;

  updateChatPrice(currentCar.price);

  document.getElementById("chatMessages").innerHTML =
    "<div class='chat-placeholder'>Продавец отвечает...</div>";

  const actionButton = document.querySelector(
    ".chat-bottom-actions button:first-child"
  );

  actionButton.textContent = "🔍 Перейти к осмотру";
  actionButton.onclick = inspectCar;

  show("chat");

  try {
    const result = await api("/api/chat/open", {
      car_id: currentCar.id
    });

    if (!currentCar) return;

    currentSeller = result.seller_name;
    inspected = result.inspected;

    document.getElementById("sellerName").textContent =
      result.seller_name;

    document.querySelector(".seller-avatar").textContent =
      result.seller_avatar;

    updateChatPrice(result.price);
    renderMessages(result.history);

    if (inspected) {
      actionButton.textContent = "🚗 Купить автомобиль";
      actionButton.onclick = buyCurrentCar;
    }

  } catch (error) {
    toast(error.message);
    document.getElementById("chatMessages").innerHTML =
      "<div class='chat-placeholder'>Не удалось связаться с продавцом. Попробуй ещё раз.</div>";
  }
}

async function sendChatMessage() {
  if (!currentCar || !currentSeller || sending) return;

  const input = document.getElementById("chatInput");
  const button = document.getElementById("sendChatMessage");
  const message = input.value.trim();

  if (!message) return;

  if (message.length > 500) {
    toast("Сообщение слишком длинное");
    return;
  }

  sending = true;
  input.value = "";
  button.disabled = true;

  try {
    const result = await api("/api/chat", {
      car_id: currentCar.id,
      message
    });

    if (!currentCar) return;

    updateChatPrice(result.price);
    renderMessages(result.history);

  } catch (error) {
    toast(error.message);
    input.value = message;

  } finally {
    sending = false;
    button.disabled = false;
  }
}

function sendQuickMessage(message) {
  if (!currentCar || sending) return;

  document.getElementById("chatInput").value = message;
  sendChatMessage();
}

async function inspectCar() {
  if (!currentCar || inspected) return;

  try {
    await api("/api/inspect", {
      car_id: currentCar.id
    });

    inspected = true;

    const actionButton = document.querySelector(
      ".chat-bottom-actions button:first-child"
    );

    actionButton.textContent = "🚗 Купить автомобиль";
    actionButton.onclick = buyCurrentCar;

    const box = document.getElementById("chatMessages");
    const message = document.createElement("div");

    message.className = "chat-message player";
    message.textContent = "Я осмотрел автомобиль.";

    box.appendChild(message);
    box.scrollTop = box.scrollHeight;

    toast("Осмотр завершён. Решение за тобой.");

  } catch (error) {
    toast(error.message);
  }
}

async function buyCurrentCar() {
  if (!currentCar || !inspected) {
    toast("Сначала осмотрите автомобиль");
    return;
  }

  const carId = currentCar.id;

  try {
    await api("/api/buy", {
      car_id: carId
    });

    toast("Автомобиль куплен и добавлен в гараж");

    currentCar = null;
    currentSeller = null;
    inspected = false;

    await load();
    show("garage");

  } catch (error) {
    toast(error.message);
  }
}

function leaveChat() {
  currentCar = null;
  currentSeller = null;
  inspected = false;

  show("market");
  toast("Вы завершили разговор");
}

async function sellCar(id) {
  try {
    const result = await api("/api/sell", {
      car_id: id
    });

    toast(
      "Продано за " +
      result.payout.toLocaleString("ru-RU") +
      " ₽"
    );

    await load();

  } catch (error) {
    toast(error.message);
  }
}

document.getElementById("chatInput").addEventListener(
  "keydown",
  event => {
    if (event.key === "Enter") {
      event.preventDefault();
      sendChatMessage();
    }
  }
);

load();
