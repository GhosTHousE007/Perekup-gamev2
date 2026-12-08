
const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
}

let state = null;
let currentCar = null;
let currentSeller = null;
let inspected = false;

// История каждого продавца отдельно.
// Пока хранится в памяти открытой сессии.
const conversations = {};

const sellers = [
  {
    name: "Сергей",
    type: "Честный продавец",
    avatar: "👨",
    style: "honest"
  },
  {
    name: "Андрей",
    type: "Хитрый продавец",
    avatar: "🧔",
    style: "sly"
  },
  {
    name: "Виктор",
    type: "Наглый продавец",
    avatar: "😎",
    style: "bold"
  },
  {
    name: "Дмитрий",
    type: "Осторожный продавец",
    avatar: "👨‍🔧",
    style: "careful"
  }
];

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
  setTimeout(() => el.style.display = "none", 2300);
}

async function api(path, body) {
  const r = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });

  const d = await r.json();
  if (!r.ok) throw new Error(d.detail || "Ошибка");
  return d;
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

  } catch (e) {
    toast(e.message);
  }
}

// Открываем диалог с продавцом выбранного автомобиля.
function openSeller(id) {
  if (!state) return;

  currentCar = state.market.find(c => Number(c.id) === Number(id));

  if (!currentCar) {
    toast("Объявление больше недоступно");
    return;
  }

  // Один и тот же автомобиль всегда имеет одного продавца.
  currentSeller = sellers[Math.abs(Number(id)) % sellers.length];
  inspected = false;

  document.getElementById("sellerName").textContent =
    currentSeller.name;

  document.getElementById("sellerMeta").textContent =
    currentSeller.type;

  document.querySelector(".seller-avatar").textContent =
    currentSeller.avatar;

  document.getElementById("chatCarTitle").textContent =
    `${currentCar.name} · ${currentCar.year}`;

  document.getElementById("chatCarDetails").textContent =
    `Пробег: ${Number(currentCar.mileage).toLocaleString("ru-RU")} км`;

  document.getElementById("chatCarPrice").textContent =
    `${Number(currentCar.price).toLocaleString("ru-RU")} ₽`;

  const actionButton = document.querySelector(
    ".chat-bottom-actions button:first-child"
  );

  actionButton.textContent = "🔍 Перейти к осмотру";

  const historyKey = String(currentCar.id);

  if (!conversations[historyKey]) {
    conversations[historyKey] = [
      {
        who: "seller",
        text: getGreeting()
      }
    ];
  }

  renderMessages();
  show("chat");
}

function getGreeting() {
  const greetings = {
    honest: "Здравствуйте! Да, автомобиль ещё продаётся. Спрашивайте, расскажу всё как есть.",
    sly: "О, покупатель! Машина интересная, долго не задержится. Что вас интересует?",
    bold: "Привет! Машина хорошая, цена соответствует. Если есть вопросы — задавайте.",
    careful: "Здравствуйте. Автомобиль продаю сам. Давайте обсудим, что именно хотите узнать."
  };

  return greetings[currentSeller.style];
}

// Добавляем сообщение в историю конкретного автомобиля.
function addMessage(who, text) {
  const historyKey = String(currentCar.id);

  if (!conversations[historyKey]) {
    conversations[historyKey] = [];
  }

  conversations[historyKey].push({ who, text });
  renderMessages();
}

function renderMessages() {
  const box = document.getElementById("chatMessages");
  box.innerHTML = "";

  const history = conversations[String(currentCar.id)] || [];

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

// Бесплатные демонстрационные ответы.
// Это не настоящий генеративный ИИ.
function getSellerReply(message) {
  const text = message.toLowerCase();
  const price = Number(currentCar.price);
  const name = currentCar.name;

  if (
    text.includes("здрав") ||
    text.includes("привет")
  ) {
    return "Здравствуйте! Да, слушаю вас. Что интересует по машине?";
  }

  if (
    text.includes("пробег") ||
    text.includes("километр")
  ) {
    return `По объявлению пробег ${Number(currentCar.mileage).toLocaleString("ru-RU")} км. Можете проверить всё при осмотре.`;
  }

  if (
    text.includes("состояни") ||
    text.includes("неисправ") ||
    text.includes("проблем")
  ) {
    if (currentSeller.style === "honest") {
      return `В объявлении указано состояние: ${currentCar.condition}. Лучше лично посмотреть автомобиль, чтобы составить полное впечатление.`;
    }

    if (currentSeller.style === "sly") {
      return "На первый взгляд всё нормально. Но сами понимаете, подержанная машина требует внимательного осмотра.";
    }

    if (currentSeller.style === "bold") {
      return "Машина не новая, но за свои деньги вполне достойная. Приезжайте и смотрите.";
    }

    return "Не хочу ничего обещать по переписке. Лучше внимательно осмотреть машину.";
  }

  if (
    text.includes("цен") ||
    text.includes("уступ") ||
    text.includes("скид") ||
    text.includes("торг") ||
    text.includes("дешев")
  ) {
    if (currentSeller.style === "honest") {
      return `В объявлении цена ${price.toLocaleString("ru-RU")} ₽. Небольшой разумный торг готов обсудить после осмотра.`;
    }

    if (currentSeller.style === "sly") {
      return "Сразу цену сбивать не будем. Сначала посмотрите автомобиль, а там поговорим.";
    }

    if (currentSeller.style === "bold") {
      return "Цена и так нормальная. Большую скидку не ждите.";
    }

    return "Я не люблю торговаться вслепую. Сначала осмотр, потом разговор о цене.";
  }

  if (
    text.includes("документ") ||
    text.includes("владелец") ||
    text.includes("птс")
  ) {
    return "Документы обязательно обсудим при встрече. Перед покупкой советую всё внимательно проверить.";
  }

  if (
    text.includes("обмен")
  ) {
    return "Пока рассматриваю продажу за деньги. Но можете предложить свой вариант.";
  }

  const replies = {
    honest: [
      "Хороший вопрос. Я постараюсь ответить честно, спрашивайте подробнее.",
      "Могу рассказать подробнее. Лучше всё проверить при личной встрече.",
      "Я не хочу ничего скрывать от покупателя. Что именно вас интересует?"
    ],
    sly: [
      "Тут всё не так однозначно. Давайте сначала посмотрим, насколько вы заинтересованы.",
      "Машина интересная, поверьте. Такие объявления долго не висят.",
      "Давайте не будем торопиться. Есть ещё желающие."
    ],
    bold: [
      "Я уже всё написал в объявлении. Приезжайте и смотрите.",
      "Если заинтересованы — можем продолжить разговор.",
      "Машина стоит своих денег. Решать вам."
    ],
    careful: [
      "Давайте по порядку. Что конкретно хотите узнать?",
      "Я готов ответить на вопросы, но предпочитаю обсуждать детали лично.",
      "Хорошо, давайте обсудим подробнее."
    ]
  };

  const options = replies[currentSeller.style];
  return options[Math.floor(Math.random() * options.length)];
}

function sendChatMessage() {
  if (!currentCar || !currentSeller) return;

  const input = document.getElementById("chatInput");
  const message = input.value.trim();

  if (!message) return;

  if (message.length > 500) {
    toast("Сообщение слишком длинное");
    return;
  }

  addMessage("player", message);
  input.value = "";

  const reply = getSellerReply(message);
  addMessage("seller", reply);
}

function sendQuickMessage(message) {
  if (!currentCar) return;

  document.getElementById("chatInput").value = message;
  sendChatMessage();
}

// Осмотр пока демонстрационный.
// После него игрок может купить автомобиль или уйти.
function inspectCar() {
  if (!currentCar) return;

  inspected = true;

  const actionButton = document.querySelector(
    ".chat-bottom-actions button:first-child"
  );

  actionButton.textContent = "🚗 Купить автомобиль";
  actionButton.onclick = buyCurrentCar;

  addMessage(
    "seller",
    "Хорошо, осматривайте автомобиль. Если всё устраивает, можем обсудить сделку."
  );

  toast("Осмотр завершён. Решение за вами.");
}

async function buyCurrentCar() {
  if (!currentCar || !inspected) {
    toast("Сначала осмотрите автомобиль");
    return;
  }

  await buyCar(currentCar.id);

  currentCar = null;
  currentSeller = null;
  inspected = false;

  show("market");
}

function leaveChat() {
  currentCar = null;
  currentSeller = null;
  inspected = false;
  show("market");
  toast("Вы завершили разговор");
}

async function buyCar(id) {
  try {
    await api("/api/buy", { car_id: id });
    toast("Автомобиль куплен и добавлен в гараж");
    await load();
  } catch (e) {
    toast(e.message);
  }
}

async function sellCar(id) {
  try {
    const r = await api("/api/sell", { car_id: id });
    toast("Продано за " + r.payout.toLocaleString("ru-RU") + " ₽");
    await load();
  } catch (e) {
    toast(e.message);
  }
}

// Отправка сообщения нажатием Enter.
document.getElementById("chatInput").addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    sendChatMessage();
  }
});

load();
