"""Уровни, награды, задания и открытие возможностей по уровню."""
import hashlib
import json
from datetime import datetime, timedelta, timezone

from .live import per_tx

MSK = timezone(timedelta(hours=3))

# ---------------------------------------------------------
# УРОВНИ
# ---------------------------------------------------------

def xp_to_next(level):
    """Сколько опыта нужно, чтобы с уровня level перейти на следующий."""
    return 100 + 50 * (level - 1)


def total_for_level(level):
    return sum(xp_to_next(n) for n in range(1, level))


def level_from_total(total):
    level = 1
    while total >= total_for_level(level + 1):
        level += 1
    return level


def old_total(level, xp):
    """Сколько опыта игрок набрал по старой системе (уровень × 500)."""
    return sum(n * 500 for n in range(1, max(1, level))) + max(0, xp)


TITLES = {
    1: "Новичок", 2: "Стажёр", 3: "Перекуп", 4: "Уверенный перекуп", 5: "Опытный перекуп",
    6: "Профи", 7: "Знаток", 8: "Мастер сделки", 9: "Делец", 10: "Авторитет",
    11: "Бизнесмен", 12: "Барон", 13: "Магнат", 14: "Король рынка", 15: "Икона рынка",
}


def level_title(level):
    return TITLES.get(level, f"Икона рынка {level - 14}")


# Что открывается на уровне (текст для игрока).
UNLOCKS = {
    1: ["🚘 Авторынок: машины до 1 млн", "🅿️ 2 места в гараже", "🛒 Магазин запчастей и инструмента"],
    2: ["🔧 Мастерская: колёса, тормоза, подвеска", "📟 Мультиметр и ремонт электрики", "🔢 Номера: пресс, рынок и альбом"],
    3: ["📏 Толщиномер в магазине", "🚗 Ремонт кузова: двери, крылья, бампера, фары, капот"],
    4: ["🩺 Диагностический сканер в магазине", "⚙️ Ремонт под капотом: свечи, катушки, прокладки, сальник, кондиционер",
        "🔢 Чёрные советские номера"],
    5: ["🚙 Авторынок: машины 1–3 млн", "🅿️ 3-е место в гараже", "🤝 Сделки с номерами между игроками и лот дня"],
    6: ["📦 Склад б/у: снимать детали, восстанавливать и продавать", "🫧 Ультразвуковая ванна"],
    8: ["💎 Авторынок: машины 3–10 млн", "🏗️ Пороги, крыша, багажник, лобовое стекло, коробка", "🅿️ 4-е место в гараже"],
    10: ["🅿️ 5-е место в гараже"],
    12: ["👑 Авторынок: машины 10–30 млн", "🅿️ 6-е место в гараже", "🏝️ Дубайские номера"],
    15: ["🏎️ Авторынок: суперкары 30–100 млн", "🅿️ 8 мест в гараже"],
}

# Награда за уровень — деньги по номеру уровня: 2 уровень — 20 000 ₽, 10 — 100 000 ₽.
def level_reward(level):
    return {"money": level * 10_000 if level > 1 else 0}


# ---------------------------------------------------------
# ОГРАНИЧЕНИЯ ПО УРОВНЮ
# ---------------------------------------------------------

PRICE_CAPS = [(15, None), (12, 30_000_000), (8, 10_000_000), (5, 3_000_000), (1, 1_000_000)]
GARAGE_SLOTS = [(15, 8), (12, 6), (10, 5), (8, 4), (5, 3), (1, 2)]
TOOL_LEVEL = {"thickness": 3, "scanner": 4, "us_bath": 6, "multimeter": 2}
WORKSHOP_LEVEL = 2
STORAGE_LEVEL = 6

PART_LEVEL = {
    **{p: 2 for p in ["tire", "brake_disc", "brake_pads", "arm_l", "arm_r", "strut_l", "strut_r",
                      "battery", "alternator", "relay", "fuse", "ground_strap"]},
    **{p: 3 for p in ["fl_door", "fr_door", "rl_door", "rr_door", "fl_fender", "fr_fender", "rl_fender",
                      "rr_fender", "fbumper", "rbumper", "headlight_l", "headlight_r", "hood"]},
    **{p: 4 for p in ["spark_plugs", "ignition_coil", "valve_gasket", "oil_pan_gasket", "crank_seal",
                      "ac_compressor"]},
    **{p: 8 for p in ["sill_l", "sill_r", "roof", "trunk", "windshield", "gearbox_kit", "gearbox_oil"]},
}


def price_cap(level):
    for lvl, cap in PRICE_CAPS:
        if level >= lvl:
            return cap
    return 1_000_000


def level_for_price(price):
    for lvl, cap in reversed(PRICE_CAPS):
        if cap is None or price < cap:
            return lvl
    return 15


def garage_slots(level):
    for lvl, n in GARAGE_SLOTS:
        if level >= lvl:
            return n
    return 2


def next_slot_level(level):
    for lvl, _ in reversed(GARAGE_SLOTS):
        if lvl > level:
            return lvl
    return None


# ---------------------------------------------------------
# СЧЁТЧИКИ И ЗАДАНИЯ
# ---------------------------------------------------------

def today_key():
    return datetime.now(MSK).strftime("%Y-%m-%d")


def daily_reset_at():
    now = datetime.now(MSK)
    tomorrow = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return tomorrow.isoformat()


def ensure_tables(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS player_counters (
            player_id BIGINT NOT NULL,
            key TEXT NOT NULL,
            day TEXT NOT NULL DEFAULT '',
            value BIGINT NOT NULL DEFAULT 0,
            PRIMARY KEY (player_id, key, day)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS player_task_claims (
            player_id BIGINT NOT NULL,
            task_id TEXT NOT NULL,
            period TEXT NOT NULL DEFAULT '',
            claimed_at TEXT,
            PRIMARY KEY (player_id, task_id, period)
        )
    """)


def track(conn, pid, key, amount=1, mode="add"):
    """Счётчик: за всё время и за сегодня — одним запросом. mode=max — запоминаем максимум."""
    value = "GREATEST(player_counters.value, EXCLUDED.value)" if mode == "max" else "player_counters.value + EXCLUDED.value"
    conn.execute(f"""
        INSERT INTO player_counters (player_id, key, day, value) VALUES (%s, %s, '', %s), (%s, %s, %s, %s)
        ON CONFLICT (player_id, key, day) DO UPDATE SET value={value}
    """, (pid, key, int(amount), pid, key, today_key(), int(amount)))
    conn.touched.add(int(pid))          # могло выполниться задание — игра перечитает себя


@per_tx("player_counters")
def counters(conn, pid):
    rows = conn.execute("""
        SELECT key, day, value FROM player_counters
        WHERE player_id=%s AND day IN ('', %s)
    """, (pid, today_key())).fetchall()
    return split_counters((r["key"], r["day"], r["value"]) for r in rows)


def split_counters(rows):
    """[(ключ, день, значение)] → (за всё время, за сегодня)."""
    life, today = {}, {}
    for key, day, value in rows:
        (today if day else life)[key] = int(value)
    return life, today


# Путь перекупа — по порядку, как обучение.
STORY = [
    {"id": "s_inspect", "icon": "🔍", "title": "Осмотри машину у продавца",
     "sub": "Напиши продавцу на авторынке и съезди на осмотр", "key": "inspect", "goal": 1, "xp": 40, "money": 5_000},
    {"id": "s_buy", "icon": "🛒", "title": "Купи первую машину",
     "sub": "После осмотра можно торговаться и покупать", "key": "buy", "goal": 1, "xp": 60, "money": 10_000},
    {"id": "s_repair", "icon": "🔧", "title": "Почини деталь в мастерской",
     "sub": "Загони машину в мастерскую и замени сломанное", "key": "repair", "goal": 1, "xp": 80, "money": 10_000},
    {"id": "s_list", "icon": "📢", "title": "Выставь машину на продажу",
     "sub": "Гараж → выбери машину → «Выставить»", "key": "list", "goal": 1, "xp": 40, "money": 5_000},
    {"id": "s_sell", "icon": "🤝", "title": "Продай машину",
     "sub": "Договорись с покупателем и проведи осмотр", "key": "sell", "goal": 1, "xp": 80, "money": 15_000},
    {"id": "s_profit", "icon": "💰", "title": "Продай с прибылью от 50 000 ₽",
     "sub": "Купи дешевле, почини, продай дороже", "key": "profit_sale_50k", "goal": 1, "xp": 120, "money": 25_000},
    {"id": "s_level5", "icon": "⭐", "title": "Дорасти до 5 уровня",
     "sub": "Откроются машины 1–3 млн", "key": "@level", "goal": 5, "xp": 150, "money": 50_000},
    {"id": "s_sell5", "icon": "🏁", "title": "Продай 5 машин",
     "sub": "Ты уже настоящий перекуп", "key": "sell", "goal": 5, "xp": 250, "money": 75_000},
]

DAILY_POOL = [
    {"id": "d_buy", "icon": "🛒", "title": "Купи машину", "key": "buy", "goal": 1, "xp": 40, "money": 0},
    {"id": "d_repair", "icon": "🔩", "title": "Замени 3 детали", "key": "repair", "goal": 3, "xp": 50, "money": 0},
    {"id": "d_inspect", "icon": "🔍", "title": "Проведи 2 осмотра", "key": "inspect", "goal": 2, "xp": 40, "money": 0},
    {"id": "d_sell", "icon": "🤝", "title": "Продай машину", "key": "sell", "goal": 1, "xp": 60, "money": 0},
    {"id": "d_list", "icon": "📢", "title": "Выставь машину на продажу", "key": "list", "goal": 1, "xp": 30, "money": 0},
    {"id": "d_profit", "icon": "💰", "title": "Продай с прибылью от 50 000 ₽", "key": "profit_sale_50k", "goal": 1,
     "xp": 80, "money": 5_000},
    {"id": "d_buyer", "icon": "🙋", "title": "Покажи машину покупателю на осмотре", "key": "buyer_inspect", "goal": 1,
     "xp": 40, "money": 0},
]
# Ещё одно задание дня, каждый день — у тех, кому уже открыты онлайн-торги (как в unlock.js).
MP_DAILY = {"id": "d_mp", "icon": "🔨", "title": "Сделай ставку на онлайн-торгах", "key": "mp_bid", "goal": 1, "xp": 80, "money": 25_000}
MP_LEVEL, MP_CHAPTER = 5, 3
# …и про номера: бесплатных заготовок в день как раз хватает.
PLATE_DAILY = {"id": "d_plate", "icon": "🔢", "title": "Напечатай 3 номера", "key": "plate_press", "goal": 3, "xp": 40, "money": 0}
PLATE_LEVEL = 2

ACHIEVEMENTS = [
    {"id": "a_sell10", "icon": "🚗", "title": "Продай 10 машин", "key": "sell", "goal": 10, "xp": 300, "money": 50_000},
    {"id": "a_sell50", "icon": "🏆", "title": "Продай 50 машин", "key": "sell", "goal": 50, "xp": 1000, "money": 300_000},
    {"id": "a_profit1m", "icon": "💎", "title": "Заработай 1 000 000 ₽ прибыли", "key": "profit", "goal": 1_000_000,
     "xp": 500, "money": 100_000},
    {"id": "a_profit10m", "icon": "👑", "title": "Заработай 10 000 000 ₽ прибыли", "key": "profit", "goal": 10_000_000,
     "xp": 1500, "money": 500_000},
    {"id": "a_repair50", "icon": "🔧", "title": "Замени 50 деталей", "key": "repair", "goal": 50, "xp": 400, "money": 50_000},
    {"id": "a_elec10", "icon": "⚡", "title": "Электрик: найди мультиметром 10 неисправностей", "key": "elec_found", "goal": 10,
     "xp": 300, "money": 30_000},
    {"id": "a_buy10m", "icon": "🏎️", "title": "Купи машину дороже 10 млн", "key": "buy_price", "goal": 10_000_000,
     "xp": 400, "money": 0},
    {"id": "a_buy30m", "icon": "🚀", "title": "Купи суперкар дороже 30 млн", "key": "buy_price", "goal": 30_000_000,
     "xp": 800, "money": 0},
    {"id": "a_mpwin1", "icon": "🔨", "title": "Выиграй машину на онлайн-торгах", "key": "mp_win", "goal": 1, "xp": 300, "money": 0},
    {"id": "a_mpwin10", "icon": "🎟️", "title": "Выиграй 10 машин на онлайн-торгах", "key": "mp_win", "goal": 10,
     "xp": 1500, "money": 500_000},
    {"id": "a_mplegend", "icon": "❓", "title": "Забери легенду из-под покрывала", "key": "mp_legend", "goal": 1, "xp": 2000, "money": 0},
    {"id": "a_press100", "icon": "🔨", "title": "Напечатай 100 номеров", "key": "plate_press", "goal": 100, "xp": 300, "money": 50_000},
    {"id": "a_plblat", "icon": "🔢", "title": "Выбей блатной номер", "key": "plate_tier", "goal": 4, "xp": 500, "money": 0},
    {"id": "a_plmatch", "icon": "🎯", "title": "Поставь на машину номер в масть", "key": "plate_match", "goal": 1, "xp": 150, "money": 0},
    {"id": "a_plsell", "icon": "🤝", "title": "Продай 10 номеров на рынке", "key": "plate_sell", "goal": 10, "xp": 200, "money": 50_000},
]


# Очень сложные и легендарные достижения «империи» (empire.py) идут после обычных.
from .empire import HARD_ACHIEVEMENTS  # noqa: E402

ALL_ACHIEVEMENTS = ACHIEVEMENTS + HARD_ACHIEVEMENTS
MONEY_KEYS = ("profit", "buy_price", "best_profit", "@balance")


def daily_for(pid):
    seed = int(hashlib.md5(f"{pid}:{today_key()}".encode()).hexdigest(), 16)
    pool = list(DAILY_POOL)
    picked = []
    while len(picked) < 3 and pool:
        picked.append(pool.pop(seed % len(pool)))
        seed //= 7
    return picked + [MP_DAILY, PLATE_DAILY]


@per_tx("player_task_claims")
def claimed(conn, pid):
    rows = conn.execute("""
        SELECT task_id, period FROM player_task_claims
        WHERE player_id=%s AND period IN ('', %s)
    """, (pid, today_key())).fetchall()
    return {(r["task_id"], r["period"]) for r in rows}


def task_view(task, value, done_claimed):
    goal = task["goal"]
    v = min(value, goal)
    return {
        "id": task["id"], "icon": task["icon"], "title": task["title"], "sub": task.get("sub", ""),
        "goal": goal, "value": v, "ready": value >= goal and not done_claimed, "claimed": done_claimed,
        "xp": task["xp"], "money": task.get("money", 0), "money_goal": task["key"] in MONEY_KEYS,
        "tier": task.get("tier", 1),
    }


def tasks_state(conn, pid, level, extra=None):
    life, today = counters(conn, pid)
    got = claimed(conn, pid)
    life = dict(life)
    life["@level"] = level
    life.update(extra or {})      # вычисляемые значения: баланс, районы, жильё, музей…

    story, first_open = [], True
    for t in STORY:
        is_claimed = (t["id"], "") in got
        view = task_view(t, life.get(t["key"], 0), is_claimed)
        view["locked"] = not is_claimed and not first_open
        if not is_claimed:
            if view["locked"]:
                view["ready"] = False
            first_open = False
        story.append(view)

    mp = level >= MP_LEVEL or life.get("@chapter", 1) >= MP_CHAPTER
    daily = [task_view(t, today.get(t["key"], 0), (t["id"], today_key()) in got) for t in daily_for(pid)
             if (mp or t is not MP_DAILY) and (level >= PLATE_LEVEL or t is not PLATE_DAILY)]
    achievements = [task_view(t, life.get(t["key"], 0), (t["id"], "") in got) for t in ALL_ACHIEVEMENTS]
    ready = sum(1 for t in story + daily if t["ready"])
    ach_ready = sum(1 for t in achievements if t["ready"])

    return {"story": story, "daily": daily, "achievements": achievements,
            "daily_resets_at": daily_reset_at(), "ready": ready, "ach_ready": ach_ready}


def find_task(pid, task_id):
    for t in STORY:
        if t["id"] == task_id:
            return t, ""
    for t in daily_for(pid):
        if t["id"] == task_id:
            return t, today_key()
    for t in ALL_ACHIEVEMENTS:
        if t["id"] == task_id:
            return t, ""
    return None, None


def levels_view(level):
    out = []
    for n in range(1, max(16, level + 2)):
        reward = level_reward(n) if n > 1 else {}
        out.append({
            "level": n, "title": level_title(n), "total_xp": total_for_level(n),
            "unlocks": UNLOCKS.get(n, []),
            "reward": {"money": reward.get("money", 0), "tools": reward.get("tools", [])},
        })
    return out


def dump(value):
    return json.dumps(value, ensure_ascii=False)
