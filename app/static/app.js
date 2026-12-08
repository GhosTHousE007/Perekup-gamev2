
const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
}

let state = null;

function show(id) {
  document.querySelectorAll(".screen").forEach(x => x.classList.remove("active"));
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

function card(c, fn, label) {
  return `
    <article class="car">
      <h3>${c.name} · ${c.year}</h3>
      <p>Пробег: ${c.mileage.toLocaleString("ru-RU")} км</p>
      <p>Состояние: ${c.condition}</p>
      <div class="price">${c.price.toLocaleString("ru-RU")} ₽</div>
      <button class="action" onclick="${fn}(${c.id})">${label}</button>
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
        ? state.market.map(c => card(c, "buyCar", "Купить автомобиль")).join("")
        : "<p class='muted'>Пока нет объявлений.</p>";

    document.getElementById("garageList").innerHTML =
      state.garage.length
        ? state.garage.map(c => card(c, "sellCar", "Продать автомобиль")).join("")
        : "<p class='muted'>Гараж пока пуст. Загляни на авторынок!</p>";

  } catch (e) {
    toast(e.message);
  }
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

load();
