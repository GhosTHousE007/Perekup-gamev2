"""Война районов: команды, штурм и оборона, доход за район, вечерняя война.

Игрок выбирает район родного города. Все, кто выбрал один район, — одна команда.
Каждая продажа даёт «силу»: своему району (оборона) или соседнему (штурм) — куда игрок направил удар.
Районом владеет команда, у которой там больше силы; свой район команда держит сама, пока чужие её не перебили.
Каждую ночь сила тает на треть, поэтому лидера всегда можно догнать.
В 00:00 по Москве каждый, кто за день продал хоть одну машину, получает доход за все районы своей команды.

Сила лежит по дням (war_points) и считается на лету: ночью ничего пересчитывать не надо,
а итоги любого прошедшего дня можно получить и с опозданием — если сервер в полночь спал.
"""
import os
import threading
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel

from . import empire as E
from . import empire_routes as R
from . import guard, live, progress, telegram_admin, world
from . import main as M
from .live import per_tx

router = APIRouter()

# ---------------- настройки ----------------
WAR_SEASON = int(os.getenv("WAR_SEASON", "2"))    # с этого сезона идёт война; до него — старая карта сезона
OPEN_MIN = 3                   # столько районов открыто в каждом городе с самого начала
OPEN_PER = 10                  # следующий район открывается, когда в городе набирается по 10 игроков на район
HOLD_MIN = 30                  # меньше 30 силы — чужой район не удержать (≈ 2–3 продажи)
DECAY = 2 / 3                  # что остаётся от силы после каждой ночи
HOUR_FROM, HOUR_LEN = 20, 1    # вечерняя война: 20:00–21:00 по Москве
HOUR_MULT = 2
REMIND_MIN = 15                # за сколько минут до войны бот напоминает
FIRST_SALE = 30                # прибавка за первую продажу дня: важен каждый, а не только лидеры
TIRED_AFTER, TIRED_K = 10, 0.5  # после 10-й продажи за день очки вдвое меньше — один человек город не утащит
SMALL_PCT = ((3, 50), (2, 25))  # команда меньше самой большой в N раз → +столько процентов к силе
HELD_PCT = {0: 25, 1: 0, 2: -20}   # сколько районов в руках → поправка к силе; три и больше — HELD_PCT_MAX
HELD_PCT_MAX = -40
INCOME = 100_000               # доход в день за каждый район команды…
INCOME_MAX = 3                 # …но не больше чем за три
MOVE_DAYS = 7                  # район можно менять раз в неделю (в пустой — когда угодно)
JOIN_BONUS = 100_000           # подъёмные тому, кто при первом выборе идёт в самый малолюдный район
DISTRICT_PRIZE = 1_000_000     # конец сезона: каждому за каждый район команды
COUNTRY_PRIZE = 5_000_000      # конец сезона: каждому в лучшей команде страны
PRIZE_MIN = 50                 # призы команды — тем, кто набрал от 50 очков за сезон
ACTIVE_DAYS = 3                # «активный» — заходил в игру за последние три дня

COLORS = ["#4a8cff", "#ff5a67", "#2fc98a", "#a66cf0", "#f0c33c", "#23b9cf", "#ec6fb5", "#9aa6ba"]

# Польза района. Работает, пока район в руках своей команды.
PERKS = {
    "buyers": {"icon": "⚡", "title": "Проходное место", "text": "Покупатели пишут на 30% быстрее",
               "short": "Покупатели на 30% быстрее", "k": 0.7},
    "parts": {"icon": "🔧", "title": "Свои на разборке", "text": "Запчасти и краска дешевле на 15%",
              "short": "Запчасти и краска −15%", "k": 0.85},
    "wreck": {"icon": "💥", "title": "Берут битых", "text": "За битые машины дают на 6% больше",
              "short": "За битые машины +6%", "k": 1.06},
    "rich": {"icon": "💼", "title": "Богатые клиенты", "text": "За машины от 1 млн ₽ дают на 2% больше",
             "short": "Дорогие машины +2%", "k": 1.02},
    "xp": {"icon": "⭐", "title": "Школа перекупов", "text": "Опыт за сделки +25%", "short": "Опыт за сделки +25%", "k": 1.25},
    "skip": {"icon": "⏩", "title": "Без ожидания", "text": "Перемотка времени дешевле на 40%",
             "short": "Перемотка времени −40%", "k": 0.6},
}
PERK_ORDER = ["buyers", "parts", "wreck", "rich", "xp", "skip", "parts", "buyers"]
RICH_FROM = 1_000_000


# =====================================================================
# ТАБЛИЦЫ
# =====================================================================
def init_tables(conn):
    # target — район, куда идёт сила игрока; NULL — оборона своего
    conn.execute("""
        CREATE TABLE IF NOT EXISTS district_members (
            player_id BIGINT PRIMARY KEY, city TEXT NOT NULL, district TEXT NOT NULL, target TEXT,
            joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), notify BOOLEAN NOT NULL DEFAULT TRUE, pushed_at TIMESTAMPTZ
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS district_members_place ON district_members (city, district)")
    # district — за какой район бились, gang — чья это сила (команда = её район)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS war_points (
            city TEXT NOT NULL, district TEXT NOT NULL, gang TEXT NOT NULL, day DATE NOT NULL,
            points BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (city, district, gang, day)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS war_player_days (
            player_id BIGINT NOT NULL, day DATE NOT NULL, city TEXT NOT NULL, district TEXT NOT NULL,
            sales INTEGER NOT NULL DEFAULT 0, points BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (player_id, day)
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS war_player_days_day ON war_player_days (day)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS war_holders (
            city TEXT NOT NULL, district TEXT NOT NULL, gang TEXT, since TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (city, district)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS war_events (
            id BIGSERIAL PRIMARY KEY, season INTEGER NOT NULL, city TEXT NOT NULL, district TEXT NOT NULL,
            gang TEXT, was TEXT, player_id BIGINT, at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS war_events_city ON war_events (city, id)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS war_income (
            player_id BIGINT NOT NULL, day DATE NOT NULL, city TEXT NOT NULL, district TEXT NOT NULL,
            held INTEGER NOT NULL, amount BIGINT NOT NULL, claimed_at TIMESTAMPTZ, PRIMARY KEY (player_id, day)
        )""")
    conn.execute("CREATE TABLE IF NOT EXISTS war_cities (city TEXT PRIMARY KEY, n INTEGER NOT NULL)")
    # что уже сделано: day:2026-12-28 (доход посчитан), remind:… (бот напомнил), season:2 (карта сброшена)
    conn.execute("CREATE TABLE IF NOT EXISTS war_log (key TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT NOW())")
    # очередь сообщений бота: пишем в той же транзакции, отправляет фоновый поток
    conn.execute("""
        CREATE TABLE IF NOT EXISTS war_outbox (
            id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
            send_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL
        )""")


# =====================================================================
# ВРЕМЯ
# =====================================================================
def now_msk():
    return datetime.now(E.MSK)


def is_on(now=None):
    return E.season_now(now or now_msk())["n"] >= WAR_SEASON


def war_start():
    return E.SEASON_EPOCH + timedelta(days=E.SEASON_DAYS * (WAR_SEASON - 1))


def _season_of(day):
    return E.season_now(datetime(day.year, day.month, day.day, 12, tzinfo=E.MSK))


def war_hour(now=None):
    """Вечерняя война: идёт ли сейчас, а если нет — когда ближайшая."""
    now = now or now_msk()
    a = max(now, war_start()).astimezone(E.MSK).replace(hour=HOUR_FROM, minute=0, second=0, microsecond=0)
    if now >= a + timedelta(hours=HOUR_LEN):
        a += timedelta(days=1)
    b = a + timedelta(hours=HOUR_LEN)
    return {"now": now.isoformat(), "live": a <= now < b, "starts_at": a.isoformat(), "ends_at": b.isoformat(), "mult": HOUR_MULT,
            "label": f"{a:%H:%M}", "label_to": f"{b:%H:%M}"}


# =====================================================================
# СОСТОЯНИЕ ГОРОДА
# =====================================================================
_cache = live.Keep(30)          # город → состояние: бонусы районов спрашивают очень часто
_country = live.Keep(20)        # вся страна и общие для всех таблицы экрана «Районы»
_grown = live.Keep(600)         # сколько районов открыто сверх первых трёх
_mine = live.personal(900)      # игрок → его район, доход, продавал ли сегодня: меняется только от его дел


def _changed(conn, city):
    """В городе что-то поменялось: после commit все увидят новое."""
    conn.after.append(lambda: (_cache.drop(city), _country.drop()))


def _recheck():
    """Состав команд поменялся: на ближайшем шаге проверить, не пора ли открыть новый район."""
    global _last_sync
    _last_sync = 0.0


def perk_of(city, district):
    names = E.districts(city)
    i = names.index(district) if district in names else 0
    key = PERK_ORDER[i % len(PERK_ORDER)]
    return {"key": key, **{k: v for k, v in PERKS[key].items() if k != "k"}}


def color_of(city, district):
    names = E.districts(city)
    return COLORS[(names.index(district) if district in names else 0) % len(COLORS)]


@per_tx("district_members")
def _member(conn, pid):
    return conn.execute("SELECT * FROM district_members WHERE player_id=%s", (pid,)).fetchone()


def member(conn, pid, lock=False):
    if lock:
        return conn.execute("SELECT * FROM district_members WHERE player_id=%s FOR UPDATE", (pid,)).fetchone()
    return _member(conn, pid)


def own(conn, pid):
    """Район игрока и его дела — из памяти. {"me": строка district_members, "ready": доход, "today": продаж сегодня}."""
    day = now_msk().date()

    def load():
        me = member(conn, pid)
        if not me:
            return {"day": day, "me": None, "ready": 0, "today": 0}
        r = conn.execute("""
            SELECT (SELECT COALESCE(SUM(amount), 0) FROM war_income WHERE player_id=%s AND claimed_at IS NULL) AS ready,
                   COALESCE((SELECT sales FROM war_player_days WHERE player_id=%s AND day=%s), 0) AS today
        """, (pid, pid, day)).fetchone()
        return {"day": day, "me": me, "ready": int(r["ready"]), "today": int(r["today"])}

    got = M.remember(conn, _mine, pid, load)
    return got if got["day"] == day else load()


def _holders(opened, manned, power):
    """{район: команда-хозяин или None}. Свой район держат свои, пока чужие не набрали больше."""
    out = {}
    for d in opened:
        foes = sorted(((-v, g) for (dd, g), v in power.items() if dd == d and g != d and v >= HOLD_MIN))
        if foes and -foes[0][0] > power.get((d, d), 0):
            out[d] = foes[0][1]
        else:
            out[d] = d if d in manned else None
    return out


def states(conn, cities=None, day=None):
    """Полная картина по городам: открытые районы, люди, сила, хозяева. day — на конец этого дня."""
    cities = list(cities or world.CITIES)
    day = day or now_msk().date()
    grown = _grown.peek("all")           # меняет их только grow(), и он сам сбросит запомненное
    if grown is None:
        grown = M.remember(conn, _grown, "all", lambda: {
            r["city"]: int(r["n"]) for r in conn.execute("SELECT city, n FROM war_cities").fetchall()})
    out = {}
    for c in cities:
        names = E.districts(c)
        n = min(len(names), max(OPEN_MIN, grown.get(c, 0)))
        out[c] = {"city": c, "day": day, "opened": names[:n], "members": {}, "power": {}}
    for r in conn.execute(f"""
            SELECT m.city, m.district, COUNT(*) AS n,
                   COUNT(*) FILTER (WHERE a.online_until > NOW() - INTERVAL '{ACTIVE_DAYS} days') AS active,
                   COUNT(*) FILTER (WHERE m.player_id = ANY(%s)) AS online
            FROM district_members m LEFT JOIN player_activity a ON a.player_id=m.player_id
            WHERE m.city = ANY(%s) GROUP BY m.city, m.district""", (live.online_ids(), cities)).fetchall():
        out[r["city"]]["members"][r["district"]] = {"n": int(r["n"]), "active": int(r["active"]), "online": int(r["online"])}
    season = _season_of(day)
    if season["n"] >= WAR_SEASON:
        for r in conn.execute("""
                SELECT city, district, gang, SUM(points * power(%s::float8, (%s::date - day)::float8)) AS v
                FROM war_points WHERE city = ANY(%s) AND day BETWEEN %s AND %s
                GROUP BY city, district, gang""",
                              (DECAY, day, cities, season["start"].date(), day)).fetchall():
            out[r["city"]]["power"][(r["district"], r["gang"])] = int(float(r["v"]) + 0.5)
    for st in out.values():
        st["holders"] = _holders(st["opened"], {d for d, m in st["members"].items() if m["n"]}, st["power"])
        st["held"] = {}
        for d, g in st["holders"].items():
            if g:
                st["held"].setdefault(g, []).append(d)
    return out


def country(conn):
    """Все города разом, для просмотра: одно на всех, считаем раз в 20 секунд и после любой продажи."""
    return M.remember(conn, _country, (now_msk().date(), "states"), lambda: states(conn))


@per_tx("war_points", "district_members", "player_activity", "war_cities")
def _city_now(conn, city):
    return states(conn, [city])[city]


def city_state(conn, city, cached=False):
    return M.remember(conn, _cache, city, lambda: _city_now(conn, city)) if cached else _city_now(conn, city)


def boost(st, gang):
    """Поправка к силе команды: слабым помогаем, сильных притормаживаем. [(причина, процент)]."""
    active = {d: max(1, m["active"]) for d, m in st["members"].items() if m["n"] and d in st["opened"]}
    big, mine = max(active.values(), default=1), active.get(gang, 1)
    why = [("small", pct) for times, pct in SMALL_PCT if big >= mine * times][:1]
    held = len(st["held"].get(gang, []))
    pct = HELD_PCT.get(held, HELD_PCT_MAX)
    if pct:
        why.append(("lost" if held == 0 else "many", pct))
    return why


def boost_k(why):
    return 1 + sum(p for _, p in why) / 100


def need_to_take(st, district, gang):
    """Сколько силы не хватает команде, чтобы район стал её. 0 — уже её."""
    if st["holders"].get(district) == gang:
        return 0
    mine, home = st["power"].get((district, gang), 0), st["power"].get((district, district), 0)
    foes = [(v, g) for (d, g), v in st["power"].items() if d == district and g not in (gang, district)]
    if district == gang:               # свой район: достаточно сравняться с самым сильным чужаком
        goal = max((v for v, _ in foes), default=0)
    else:
        goal = max([HOLD_MIN, home + 1] + [v + (g < gang) for v, g in foes])
    return max(1, goal - mine)


def margin(st, district):
    """Запас хозяина района: сколько силы не хватает ближайшему сопернику, чтобы его забрать. (запас, соперник)."""
    holder = st["holders"].get(district)
    foes = [(need_to_take(st, district, g), g) for (d, g), v in st["power"].items() if d == district and g != holder and v > 0]
    return min(foes) if holder and foes else (None, None)


# =====================================================================
# БОНУСЫ РАЙОНА
# =====================================================================
def perk(conn, pid):
    """Какой бонус сейчас работает у игрока. None — района нет или его захватили."""
    me = own(conn, pid)["me"]
    if not me:
        return None
    if is_on() and city_state(conn, me["city"], cached=True)["holders"].get(me["district"]) != me["district"]:
        return None
    return perk_of(me["city"], me["district"])["key"]


def perk_k(conn, pid, key):
    """Множитель бонуса (1.0 — бонуса нет)."""
    try:
        with conn.transaction():
            return PERKS[key]["k"] if perk(conn, pid) == key else 1.0
    except M.psycopg.errors.DeadlockDetected:
        raise
    except Exception as error:  # бонус не должен ломать покупку или ремонт
        print(f"[WAR PERK] {type(error).__name__}: {error}")
        return 1.0


def buyer_k(perk_key, price, wrecked):
    """На сколько дороже покупатель готов взять машину у этого продавца."""
    if perk_key == "wreck" and wrecked:
        return PERKS["wreck"]["k"]
    if perk_key == "rich" and price >= RICH_FROM:
        return PERKS["rich"]["k"]
    return 1.0


def sale_price(price, k):
    """Цена запчасти со скидкой района, до десятков рублей. Бесплатное остаётся бесплатным."""
    return int(price) if k >= 1 or price <= 0 else max(10, int(round(price * k / 10)) * 10)


# =====================================================================
# ПРОДАЖА: очки игроку, сила району
# =====================================================================
def sale_score(price, profit, before_today, live):
    """Очки за продажу. before_today — сколько машин игрок уже продал сегодня."""
    v = E.sale_points(price, profit)
    if before_today == 0:
        v += FIRST_SALE
    if before_today >= TIRED_AFTER:
        v *= TIRED_K
    return v * (HOUR_MULT if live else 1)


def on_sale(conn, pid, price, profit):
    """Продал машину — район стал сильнее. Возвращает, что показать игроку."""
    me = member(conn, pid)
    if not me:
        return None
    now = now_msk()
    day, season = now.date(), E.season_now(now)["n"]
    city, gang = me["city"], me["district"]
    # карта до продажи обычно уже в памяти; вторая продажа в той же транзакции (обмен) — только из базы
    st = None if ("war", city) in conn.marks else _cache.peek(city)
    if not st or st["day"] != day:
        st = city_state(conn, city)
    conn.marks.add(("war", city))
    target = me["target"] if me["target"] in st["opened"] else gang
    today = conn.execute("""
        INSERT INTO war_player_days (player_id, day, city, district, sales) VALUES (%s,%s,%s,%s,1)
        ON CONFLICT (player_id, day) DO UPDATE SET sales=war_player_days.sales+1, city=EXCLUDED.city, district=EXCLUDED.district
        RETURNING sales""", (pid, day, city, gang)).fetchone()["sales"]
    live = war_hour(now)["live"]
    why = boost(st, gang)
    score = sale_score(price, profit, int(today) - 1, live)
    mine, power = int(score + 0.5), max(1, int(score * boost_k(why) + 0.5))
    conn.execute("UPDATE war_player_days SET points=points+%s WHERE player_id=%s AND day=%s", (mine, pid, day))
    conn.execute("""
        INSERT INTO season_points (season, city, district, player_id, points, sales, profit) VALUES (%s,%s,%s,%s,%s,1,%s)
        ON CONFLICT (season, city, district, player_id) DO UPDATE
        SET points=season_points.points+EXCLUDED.points, sales=season_points.sales+1,
            profit=season_points.profit+EXCLUDED.profit
    """, (season, city, gang, pid, mine, max(0, int(profit or 0))))
    conn.execute("""
        INSERT INTO war_points (city, district, gang, day, points) VALUES (%s,%s,%s,%s,%s)
        ON CONFLICT (city, district, gang, day) DO UPDATE SET points=war_points.points+EXCLUDED.points
    """, (city, target, gang, day, power))
    before = st["holders"].get(target)
    st = city_state(conn, city)
    after = st["holders"].get(target)
    sync_holders(conn, st, by=pid)
    _changed(conn, city)
    return {"district": target, "team": gang, "color": color_of(city, gang), "attack": target != gang, "points": mine,
            "power": power, "live": live, "first": int(today) == 1, "need": need_to_take(st, target, gang),
            "taken": after == gang and before != gang, "held": len(st["held"].get(gang, [])),
            "income": INCOME * min(INCOME_MAX, len(st["held"].get(gang, [])))}


def merge_sales(items):
    """Обмен отдаёт несколько машин сразу — показываем одной строкой."""
    items = [x for x in items if x]
    if not items:
        return None
    return {**items[-1], "points": sum(x["points"] for x in items), "power": sum(x["power"] for x in items),
            "first": any(x["first"] for x in items), "taken": any(x["taken"] for x in items) and items[-1]["need"] == 0}


# =====================================================================
# СМЕНА ХОЗЯИНА РАЙОНА
# =====================================================================
def _active(conn, city, district):
    """Кому из команды рассказывать новости: заходили в игру за последнюю неделю."""
    return [int(r["player_id"]) for r in conn.execute("""
        SELECT m.player_id FROM district_members m JOIN player_activity a ON a.player_id=m.player_id
        WHERE m.city=%s AND m.district=%s AND a.online_until > NOW() - INTERVAL '7 days'
        ORDER BY m.player_id""", (city, district)).fetchall()]


def sync_holders(conn, st, by=None, was=None):
    """Сверяем хозяев районов с записанными. Сменился — событие в ленту и новости обеим командам.
    was — записанные хозяева этого города, если их уже прочитали."""
    city = st["city"]
    if was is None:
        was = {r["district"]: r["gang"] for r in
               conn.execute("SELECT district, gang FROM war_holders WHERE city=%s", (city,)).fetchall()}
    for d in st["opened"]:
        g = st["holders"][d]
        if d in was and was[d] == g:
            continue
        changed = conn.execute("""
            INSERT INTO war_holders AS h (city, district, gang) VALUES (%s,%s,%s)
            ON CONFLICT (city, district) DO UPDATE SET gang=EXCLUDED.gang, since=NOW()
            WHERE h.gang IS DISTINCT FROM EXCLUDED.gang RETURNING district""", (city, d, g)).fetchone()
        old = was.get(d)
        # район просто заселили или впервые записали — это не захват
        if changed and old != g and not (old is None and g in (None, d)):
            _captured(conn, st, d, old, g, by)


def _captured(conn, st, d, old, g, by):
    city = st["city"]
    # в горячей битве район может переходить из рук в руки каждую минуту — рассказываем не чаще раза в 20 минут,
    # а в ленту и на карту попадает всё
    hot = conn.execute("SELECT 1 FROM war_events WHERE city=%s AND district=%s AND at > NOW() - INTERVAL '20 minutes' LIMIT 1",
                       (city, d)).fetchone()
    conn.execute("INSERT INTO war_events (season, city, district, gang, was, player_id) VALUES (%s,%s,%s,%s,%s,%s)",
                 (E.season_now(now_msk())["n"], city, d, g, old, by))
    if hot:
        return
    held = len(st["held"].get(g, [])) if g else 0
    daily = M.money_text(INCOME * min(INCOME_MAX, held))
    if g:
        text = (f"🛡️ Район «{d}» снова ваш! Бонус района опять работает" if g == d else
                f"⚔️ Команда «{g}» взяла район «{d}»! Теперь доход — {daily} ₽ в день")
        for pid in _active(conn, city, g):
            M.add_notification(conn, pid, text)
    if old and old in st["opened"]:
        if old == d:
            text = (f"🚨 Команда «{g}» захватила твой район «{d}»! Бонус района не работает, пока не отобьёте. "
                    f"Каждая продажа — удар в ответ")
        elif g == d:
            text = f"⚔️ Район «{d}» отбили — он снова у своей команды"
        elif g:
            text = f"⚔️ Команда «{g}» отбила у вас район «{d}»"
        else:
            text = f"⚔️ Район «{d}» снова ничей: его нужно удерживать продажами"
        for pid in _active(conn, city, old):
            M.add_notification(conn, pid, text)
        if old == d and g:
            _push(conn, city, d, "lost", f"🚨 <b>Твой район захвачен!</b>\n\nКоманда «{g}» взяла район «{d}» (г. {city}). "
                                         f"Бонус района не работает, и доход за него уходит им.\n\n"
                                         f"Продай машину — это удар в ответ. Пока район не ваш, у вас +{HELD_PCT[0]}% к силе.",
                  every_hours=4, ttl_min=120)


# =====================================================================
# СООБЩЕНИЯ БОТА
# =====================================================================
FOOTER = "\n\n<i>Выключить напоминания: Меню → Районы → 🔔</i>"
DAY_FROM, DAY_TO = 10, 23      # ночью не пишем


def _push(conn, city, district, kind, text, every_hours, ttl_min, days=7):
    """Сообщение всей команде: только тем, кто недавно играл, сейчас не в игре и не выключил напоминания."""
    if not DAY_FROM <= now_msk().hour < DAY_TO:
        return 0
    rows = conn.execute("""
        UPDATE district_members m SET pushed_at=NOW() FROM player_activity a
        WHERE m.city=%s AND m.district=%s AND m.notify AND a.player_id=m.player_id
          AND a.online_until < NOW() AND a.online_until > NOW() - make_interval(days => %s)
          AND NOT (m.player_id = ANY(%s))
          AND (m.pushed_at IS NULL OR m.pushed_at < NOW() - make_interval(hours => %s))
        RETURNING m.player_id""", (city, district, days, live.online_ids(), every_hours)).fetchall()
    for r in rows:
        _enqueue(conn, r["player_id"], kind, text, ttl_min)
    return len(rows)


def _enqueue(conn, pid, kind, text, ttl_min, send_at=None):
    at = send_at or datetime.now(timezone.utc)
    conn.execute("INSERT INTO war_outbox (player_id, kind, text, send_at, expires_at) VALUES (%s,%s,%s,%s,%s)",
                 (pid, kind, text + FOOTER, at, at + timedelta(minutes=ttl_min)))
    conn.after.append(lambda: _outbox_soon(at.timestamp()))


# Когда отправлять ближайшее сообщение, помним сами: раньше об этом каждые 5 секунд спрашивали базу.
_outbox = {"at": 0.0, "n": 0}               # 0 — после запуска ещё не смотрели
_outbox_lock = threading.Lock()


def _outbox_soon(at):
    with _outbox_lock:
        _outbox["at"], _outbox["n"] = min(_outbox["at"], at), _outbox["n"] + 1


def outbox_due():
    return time.time() >= _outbox["at"]


def send_outbox(limit=20):
    """Фоновый поток: понемногу, чтобы не упереться в лимиты Telegram."""
    seen = _outbox["n"]
    with M.db(quiet=True) as conn:
        rows = conn.execute("""
            DELETE FROM war_outbox WHERE id IN (
                SELECT id FROM war_outbox WHERE send_at <= NOW() ORDER BY send_at, id LIMIT %s FOR UPDATE SKIP LOCKED)
            RETURNING player_id, text, expires_at""", (limit,)).fetchall()
        left = conn.execute("SELECT MIN(send_at) AS at FROM war_outbox").fetchone()["at"]
    with _outbox_lock:
        at = left.timestamp() if left else float("inf")
        _outbox["at"] = at if _outbox["n"] == seen else min(at, _outbox["at"], time.time())   # пока читали, пришло новое
    sent = 0
    for r in rows:
        if r["expires_at"] > datetime.now(timezone.utc):      # опоздавшее напоминание хуже, чем никакого
            telegram_admin.notify_user_threadsafe(guard.LOOP, int(r["player_id"]), r["text"])
            sent += 1
    return sent


# =====================================================================
# ФОНОВЫЕ ДЕЛА: доход, новые районы, напоминания
# =====================================================================
_last_tick = 0.0
_last_sync, _synced_day = 0.0, None
_done = set()                  # про эти дела точно знаем, что они сделаны, — базу не спрашиваем


def alarm(now=None):
    """Есть ли дело, ради которого стоит разбудить базу, даже если в игре никого: отправить сообщение,
    напомнить о вечерней войне, до утра посчитать вчерашний доход."""
    if outbox_due():
        return True
    now = now or now_msk()
    if not is_on(now):
        return False
    h = war_hour(now)
    start = datetime.fromisoformat(h["starts_at"])
    if not h["live"] and start - timedelta(minutes=REMIND_MIN) <= now < start and f"remind:{now:%Y-%m-%d}" not in _done:
        return True
    yesterday = now.date() - timedelta(days=1)
    return (now.hour, now.minute) >= (DAY_FROM - 1, 50) and yesterday >= war_start().date() and f"day:{yesterday}" not in _done


def once(conn, key):
    """True — если это дело ещё не делали."""
    if key in _done:
        return False
    if conn.execute("INSERT INTO war_log (key) VALUES (%s) ON CONFLICT DO NOTHING RETURNING key", (key,)).fetchone():
        return True            # запоминать рано: транзакция ещё может откатиться
    _done.add(key)
    return False


def tick(conn, every=30):
    """Раз в минуту — только то, чему подошло время. Полная сверка всех городов — раз в 5 минут и в начале дня:
    между ними хозяев меняют только продажи, а они сверяют свой город сами."""
    global _last_tick, _last_sync, _synced_day
    if time.monotonic() - _last_tick < every:
        return
    now = now_msk()
    full = _last_tick == 0.0 or time.monotonic() - _last_sync >= 300 or _synced_day != now.date()
    _last_tick = time.monotonic()
    if full:
        _last_sync, _synced_day = _last_tick, now.date()
        grow(conn)
    if not is_on(now):
        return
    season = E.season_now(now)
    if once(conn, f"season:{season['n']}"):
        # новый сезон: карта чистая, каждый район снова у своих — без новостей «отбили»
        for st in states(conn).values():
            for d in st["opened"]:
                conn.execute("""INSERT INTO war_holders (city, district, gang) VALUES (%s,%s,%s)
                                ON CONFLICT (city, district) DO UPDATE SET gang=EXCLUDED.gang, since=NOW()""",
                             (st["city"], d, st["holders"][d]))
    close_days(conn, now)
    if full:
        was = {}
        for r in conn.execute("SELECT city, district, gang FROM war_holders").fetchall():
            was.setdefault(r["city"], {})[r["district"]] = r["gang"]
        for city, st in states(conn).items():
            sync_holders(conn, st, was=was.get(city, {}))
    remind(conn, now)
    if once(conn, f"clean:{now:%Y-%m-%d}"):
        conn.execute("DELETE FROM war_points WHERE day < %s", (now.date() - timedelta(days=60),))
        conn.execute("DELETE FROM war_player_days WHERE day < %s", (now.date() - timedelta(days=60),))
        conn.execute("DELETE FROM war_events WHERE at < NOW() - INTERVAL '60 days'")
        conn.execute("DELETE FROM war_log WHERE at < NOW() - INTERVAL '120 days' AND key NOT LIKE 'season:%'")


def grow(conn):
    """В городе набралось людей — открываем следующий район. Открытое больше не закрывается."""
    rows = conn.execute("SELECT city, COUNT(*) AS n FROM district_members GROUP BY city").fetchall()
    for r in rows:
        names = E.districts(r["city"])
        want = min(len(names), int(r["n"]) // OPEN_PER)
        if want <= OPEN_MIN:
            continue
        up = conn.execute("""INSERT INTO war_cities AS c (city, n) VALUES (%s,%s)
                             ON CONFLICT (city) DO UPDATE SET n=EXCLUDED.n WHERE c.n < EXCLUDED.n RETURNING n""",
                          (r["city"], want)).fetchone()
        if not up:
            continue
        _changed(conn, r["city"])
        conn.after.append(_grown.drop)
        conn.after.append(_recheck)          # новый район запишется в хозяева на ближайшем шаге
        new = names[want - 1]
        pk = perk_of(r["city"], new)
        for p in conn.execute("SELECT player_id FROM district_members WHERE city=%s ORDER BY player_id", (r["city"],)).fetchall():
            M.add_notification(conn, p["player_id"], f"🏗️ В городе открылся район «{new}». {pk['icon']} {pk['text']}. "
                                                     f"Он пустой — перейти можно прямо сейчас")


def close_days(conn, now):
    """Доход за прошедшие дни. Ждём полминуты после полуночи: последняя сделка дня должна успеть записаться."""
    today = (now - timedelta(seconds=30)).date()
    d = max(war_start().date(), today - timedelta(days=E.SEASON_DAYS))
    while d < today:
        if once(conn, f"day:{d}"):
            close_day(conn, d, now)
        d += timedelta(days=1)


def close_day(conn, d, now):
    rows = conn.execute("SELECT player_id, city, district FROM war_player_days WHERE day=%s AND sales>0 ORDER BY player_id",
                        (d,)).fetchall()
    if not rows:
        return 0
    all_states = states(conn, {r["city"] for r in rows}, d)
    morning = datetime(now.year, now.month, now.day, DAY_FROM, tzinfo=E.MSK)
    paid = 0
    for r in rows:
        held = len(all_states[r["city"]]["held"].get(r["district"], []))
        if not held:
            continue
        amount = INCOME * min(INCOME_MAX, held)
        if not conn.execute("""INSERT INTO war_income (player_id, day, city, district, held, amount) VALUES (%s,%s,%s,%s,%s,%s)
                               ON CONFLICT DO NOTHING RETURNING player_id""",
                            (r["player_id"], d, r["city"], r["district"], held, amount)).fetchone():
            continue
        paid += 1
        M.add_notification(conn, r["player_id"], f"💰 Доход района «{r['district']}» за день — {M.money_text(amount)} ₽. "
                                                 f"Забери его в разделе «Районы»")
        me = member(conn, r["player_id"])
        if me and me["notify"] and now.hour < DAY_FROM:
            _enqueue(conn, r["player_id"], "income",
                     f"💰 <b>Тебя ждут {M.money_text(amount)} ₽</b>\n\nКоманда района «{r['district']}» вчера держала районов: {held}. "
                     f"Забери доход: Меню → Районы.\n\nПродай сегодня хотя бы одну машину — и в полночь придёт новый.",
                     ttl_min=4 * 60, send_at=morning)
    return paid


def remind(conn, now):
    """За 15 минут до вечерней войны бот пишет тем, кто играл в последние дни."""
    h = war_hour(now)
    start = datetime.fromisoformat(h["starts_at"])
    if h["live"] or not start - timedelta(minutes=REMIND_MIN) <= now < start:
        return 0
    if not once(conn, f"remind:{now:%Y-%m-%d}"):
        return 0
    sent = 0
    for st in states(conn).values():
        for gang, m in st["members"].items():
            if not m["active"] or gang not in st["opened"]:
                continue
            held = len(st["held"].get(gang, []))
            left, foe = margin(st, gang)
            if st["holders"].get(gang) != gang:
                line = f"Твой район «{gang}» захвачен командой «{st['holders'].get(gang)}» — самое время его отбить."
            elif foe and left <= 100:
                line = f"Твой район «{gang}» под ударом: команде «{foe}» не хватает всего {left} силы."
            else:
                line = f"Твой район «{gang}» держится. У команды районов: {held} из {len(st['opened'])}."
            sent += _push(conn, st["city"], gang, "remind",
                          f"⚔️ <b>Война районов через {REMIND_MIN} минут</b>\n\nС {h['label']} до {h['label_to']} каждая продажа "
                          f"даёт вдвое больше силы.\n\n{line}", every_hours=1, ttl_min=REMIND_MIN + 20, days=ACTIVE_DAYS)
    return sent


# =====================================================================
# КОНЕЦ СЕЗОНА
# =====================================================================
def settle_season(conn, s):
    """Призы командам прошедшего сезона (личный топ города раздаёт season_settle)."""
    end = E.SEASON_EPOCH + timedelta(days=E.SEASON_DAYS * s)
    all_states = states(conn, day=(end - timedelta(days=1)).date())
    rows = conn.execute("""
        SELECT DISTINCT ON (player_id) player_id, city, district, points FROM season_points
        WHERE season=%s AND points >= %s ORDER BY player_id, points DESC, district""", (s, PRIZE_MIN)).fetchall()
    best = conn.execute("""SELECT city, district FROM season_points WHERE season=%s GROUP BY city, district
                           ORDER BY SUM(points) DESC, city, district LIMIT 1""", (s,)).fetchone()
    M.quests.on_season(conn, s, best)            # «Бумер» — лучшему в сильнейшей команде
    for r in rows:
        pid, st = r["player_id"], all_states.get(r["city"])
        held = st["held"].get(r["district"], []) if st else []
        if held:
            prize = DISTRICT_PRIZE * len(held)
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (prize, pid))
            M.log_transaction(conn, pid, "season", f"Сезон {s}: районы команды «{r['district']}» — {len(held)}", prize)
            M.add_notification(conn, pid, f"🏁 Сезон {s} завершён: команда «{r['district']}» удержала районов: {len(held)}. "
                                          f"Твой приз — {M.money_text(prize)} ₽")
            if len(held) == len(st["opened"]):
                progress.track(conn, pid, "city_king")
        if best and (best["city"], best["district"]) == (r["city"], r["district"]):
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (COUNTRY_PRIZE, pid))
            M.log_transaction(conn, pid, "season", f"Сезон {s}: лучшая команда страны", COUNTRY_PRIZE)
            M.add_notification(conn, pid, f"🏆 Команда «{r['district']}» — лучшая в стране по итогам сезона {s}! "
                                          f"+{M.money_text(COUNTRY_PRIZE)} ₽")


# =====================================================================
# ДЛЯ ДРУГИХ РАЗДЕЛОВ: меню, лидеры, карточка игрока
# =====================================================================
def team_districts(conn, pid):
    """Районы, которые сейчас держит команда игрока: [(город, район)]."""
    me = own(conn, pid)["me"]
    if not me:
        return []
    return [(me["city"], d) for d in city_state(conn, me["city"], cached=True)["held"].get(me["district"], [])]


_teams = live.personal(900, 20_000)      # игрок → (город, район) или None


def held_counts(conn, pids):
    """{игрок: сколько районов держит его команда} — для таблицы лидеров."""
    def load(want):
        got = {int(r["player_id"]): (r["city"], r["district"]) for r in conn.execute(
            "SELECT player_id, city, district FROM district_members WHERE player_id = ANY(%s)", (list(want),)).fetchall()}
        return {p: got.get(p) for p in want}

    pids = [int(p) for p in pids]
    teams = {p: t for p, t in (load(pids) if conn.wrote else _teams.many(pids, load)).items() if t}
    st = country(conn) if teams else {}
    return {p: len(st[city]["held"].get(district, [])) for p, (city, district) in teams.items()}


def brief(conn, pid):
    """Для /api/state: нужно ли выбирать район, как дела у команды, что забрать."""
    try:
        with conn.transaction():
            on = is_on()
            out = {"on": on, "need": False, "starts_at": war_start().isoformat(), "hour": war_hour() if on else None}
            my = own(conn, pid)
            me = my["me"]
            if not me:
                home = M.player_row(conn, pid)["home_city"]
                return {**out, "need": bool(home), "city": home}
            st = city_state(conn, me["city"], cached=True)
            gang = me["district"]
            held = len(st["held"].get(gang, []))
            left, foe = margin(st, gang) if on else (None, None)
            holder = st["holders"].get(gang)
            return {**out, "city": me["city"], "district": gang, "color": color_of(me["city"], gang),
                    "perk": perk_of(me["city"], gang), "perk_on": not on or holder == gang,
                    "held": held, "total": len(st["opened"]), "lost": on and holder != gang, "holder": holder,
                    "threat": foe if foe and left is not None and left <= 60 and holder == gang else None,
                    "people": st["members"].get(gang, {}).get("n", 1), "ready": my["ready"],
                    "sold_today": my["today"] > 0, "tonight": INCOME * min(INCOME_MAX, held)}
    except M.psycopg.errors.DeadlockDetected:
        raise
    except Exception as error:  # меню должно открыться в любом случае
        print(f"[WAR BRIEF] {type(error).__name__}: {error}")
        return {"on": False, "need": False}


# =====================================================================
# ЭНДПОИНТЫ
# =====================================================================
class DistrictInput(BaseModel):
    district: str


class NotifyInput(BaseModel):
    on: bool


def _bonus_districts(st):
    """Самые малолюдные открытые районы: за выбор такого — подъёмные."""
    n = {d: st["members"].get(d, {}).get("n", 0) for d in st["opened"]}
    low = min(n.values())
    return [d for d, v in n.items() if v == low and (low == 0 or low < max(n.values()))]


def _move_left(me, st, district=None):
    """Сколько секунд ждать до смены района. В пустой район можно сразу, после переезда в другой город — тоже:
    сам переезд и так не чаще раза в неделю."""
    if me["city"] != st["city"] or (district and not st["members"].get(district, {}).get("n")):
        return 0
    return max(0, int((me["joined_at"] + timedelta(days=MOVE_DAYS) - datetime.now(timezone.utc)).total_seconds()))


def _map(st, gang=None):
    """Карта города: контуры районов, цвета, люди, хозяева и сила."""
    city = st["city"]
    shapes = E.district_shapes(city)
    total = sum(m["n"] for m in st["members"].values())
    names, out = E.districts(city), []
    bonus = _bonus_districts(st)
    for d in shapes["districts"]:
        name = d["name"]
        m = st["members"].get(name, {"n": 0, "active": 0, "online": 0})
        item = {**d, "color": color_of(city, name), "perk": perk_of(city, name), "open": name in st["opened"],
                "people": m["n"], "online": m["online"], "home": name == gang}
        if not item["open"]:
            out.append({**item, "opens_at": OPEN_PER * (names.index(name) + 1)})
            continue
        holder = st["holders"].get(name)
        power = [{"team": g, "color": color_of(city, g), "v": v, "me": g == gang}
                 for (dd, g), v in st["power"].items() if dd == name and v > 0]
        left, foe = margin(st, name)
        out.append({**item, "holder": holder, "holder_color": color_of(city, holder) if holder else None,
                    "mine": bool(gang) and holder == gang, "power": sorted(power, key=lambda x: (-x["v"], x["team"])),
                    "need": need_to_take(st, name, gang) if gang else None, "margin": left, "rival": foe,
                    "bonus": JOIN_BONUS if name in bonus else 0})
    return {"city": city, "districts": out, "river": shapes["river"], "outline": shapes["outline"], "roads": shapes["roads"],
            "people": total}


@router.get("/api/war/pick")
def api_war_pick(x_telegram_init_data: str | None = Header(default=None)):
    """Экран выбора района: карта родного города."""
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        home = M.player_row(conn, me)["home_city"]
        if not home:
            raise HTTPException(400, "Сначала выбери город")
        row = member(conn, me)
        st = city_state(conn, home)
        cur = row["district"] if row and row["city"] == home else None
        out = _map(st, cur)
        for d in out["districts"]:
            if row:
                d["bonus"] = 0
                d["wait"] = _move_left(row, st, d["name"])
        return {**out, "on": is_on(), "starts_at": war_start().isoformat(), "current": cur, "move_days": MOVE_DAYS,
                "income": INCOME}


@router.post("/api/war/join")
@M.retry_deadlock
def api_war_join(data: DistrictInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        R.er_row(conn, pid)       # старт новичка (50 000 ₽ и долг) — раньше подъёмных
        home = conn.execute("SELECT home_city FROM players WHERE id=%s FOR UPDATE", (pid,)).fetchone()["home_city"]
        if not home:
            raise HTTPException(400, "Сначала выбери город")
        st = city_state(conn, home)
        if data.district not in E.districts(home):
            raise HTTPException(400, "Нет такого района")
        if data.district not in st["opened"]:
            raise HTTPException(400, "Этот район ещё закрыт — откроется, когда в городе станет больше игроков")
        me = member(conn, pid, lock=True)
        if me and me["district"] == data.district and me["city"] == home:
            return {"ok": True, "bonus": 0, "message": "Ты уже в этом районе", "war": brief(conn, pid)}
        if me:
            left = _move_left(me, st, data.district)
            if left:
                days = -(-left // 86400)
                raise HTTPException(409, f"Менять район можно раз в неделю. Осталось дней: {days}")
        bonus = JOIN_BONUS if not me and data.district in _bonus_districts(st) else 0
        conn.execute("""
            INSERT INTO district_members (player_id, city, district) VALUES (%s,%s,%s)
            ON CONFLICT (player_id) DO UPDATE SET city=EXCLUDED.city, district=EXCLUDED.district, target=NULL, joined_at=NOW()
        """, (pid, home, data.district))
        if bonus:
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (bonus, pid))
            M.log_transaction(conn, pid, "war", f"Подъёмные: район «{data.district}»", bonus)
        pk = perk_of(home, data.district)
        M.add_notification(conn, pid, f"🏳️ Твой район — «{data.district}». {pk['icon']} {pk['text']}")
        _changed(conn, home)
        conn.after.append(_recheck)
        st = city_state(conn, home)
        if is_on():
            sync_holders(conn, st)
        info = brief(conn, pid)
        return {"ok": True, "bonus": bonus, "message": f"Ты за район «{data.district}»!", "war": info}


@router.post("/api/war/target")
@M.retry_deadlock
def api_war_target(data: DistrictInput, x_telegram_init_data: str | None = Header(default=None)):
    """Куда идёт сила от продаж: свой район — оборона, соседний — штурм."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        me = member(conn, pid, lock=True)
        if not me:
            raise HTTPException(400, "Сначала выбери свой район")
        if data.district not in city_state(conn, me["city"], cached=True)["opened"]:
            raise HTTPException(400, "Этот район ещё закрыт")
        own = data.district == me["district"]
        conn.execute("UPDATE district_members SET target=%s WHERE player_id=%s", (None if own else data.district, pid))
        return {"ok": True, "message": (f"🛡️ Твои продажи защищают район «{data.district}»" if own else
                                        f"⚔️ Твои продажи бьют по району «{data.district}»")}


@router.post("/api/war/claim")
@M.retry_deadlock
def api_war_claim(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        rows = conn.execute("UPDATE war_income SET claimed_at=NOW() WHERE player_id=%s AND claimed_at IS NULL RETURNING amount",
                            (pid,)).fetchall()
        total = sum(int(r["amount"]) for r in rows)
        if not total:
            raise HTTPException(400, "Пока забирать нечего")
        bal = conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s RETURNING balance", (total, pid)).fetchone()["balance"]
        M.log_transaction(conn, pid, "war", "Доход района" + (f" · дней: {len(rows)}" if len(rows) > 1 else ""), total)
        conn.execute("DELETE FROM war_outbox WHERE player_id=%s AND kind='income'", (pid,))
        return {"ok": True, "amount": total, "balance": int(bal), "message": f"💰 +{M.money_text(total)} ₽ — доход района"}


@router.post("/api/war/notify")
@M.retry_deadlock
def api_war_notify(data: NotifyInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        conn.execute("UPDATE district_members SET notify=%s WHERE player_id=%s", (data.on, pid))
        if not data.on:
            conn.execute("DELETE FROM war_outbox WHERE player_id=%s", (pid,))
        return {"ok": True, "notify": data.on}


@router.get("/api/war")
def api_war(city: str = Query(default=""), x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        R.season_settle(conn)
        home = M.player_row(conn, pid)["home_city"]
        me = own(conn, pid)["me"]
        my_city = (me or {}).get("city") or home or "Москва"
        city = city if city in world.CITIES else my_city
        gang = me["district"] if me and me["city"] == city else None
        now = now_msk()
        s, day = E.season_now(now), now.date()
        # карта, сила и таблицы у всех одинаковые — держим их 20 секунд, а после любой продажи считаем заново
        shared = lambda key, load: M.remember(conn, _country, (day, *key), load)
        everyone = country(conn)
        st = everyone[city]
        out = _map(st, gang)
        aims = shared(("aims", city), lambda: conn.execute("""
            SELECT m.target, m.district, COUNT(*) AS n FROM district_members m JOIN player_activity a ON a.player_id=m.player_id
            WHERE m.city=%s AND m.target IS NOT NULL AND a.online_until > NOW() - INTERVAL '1 day' GROUP BY 1, 2""", (city,)).fetchall())
        for d in out["districts"]:       # нападают — все, кто целится в район, кроме его хозяев
            d["aimed"] = sum(int(r["n"]) for r in aims if r["target"] == d["name"] and r["district"] != d.get("holder"))
        attacks = [{"from": r["gang"], "to": r["district"], "v": int(r["points"]), "color": color_of(city, r["gang"])}
                   for r in shared(("attacks", city), lambda: conn.execute("""
                       SELECT district, gang, points FROM war_points
                       WHERE city=%s AND day=%s AND gang<>district AND points>0 ORDER BY points DESC""", (city, day)).fetchall())]
        top = shared(("top", city), lambda: conn.execute("""
            SELECT player_id, SUM(points) AS v, RANK() OVER (ORDER BY SUM(points) DESC) AS rk
            FROM season_points WHERE season=%s AND city=%s GROUP BY player_id ORDER BY rk, player_id""", (s["n"], city)).fetchall())
        top = [r for r in top if int(r["rk"]) <= 5 or int(r["player_id"]) == pid][:12]
        teams = shared(("teams",), lambda: conn.execute("""
            SELECT city, district, SUM(points) AS v, COUNT(*) AS n, RANK() OVER (ORDER BY SUM(points) DESC) AS rk
            FROM season_points WHERE season=%s GROUP BY city, district ORDER BY v DESC, city, district""", (s["n"],)).fetchall())
        events = shared(("events", city), lambda: conn.execute("""
            SELECT district, gang, was, player_id, at FROM war_events
            WHERE city=%s AND season=%s ORDER BY id DESC LIMIT 6""", (city, s["n"])).fetchall())
        crew = shared(("crew", me["city"], me["district"]), lambda: conn.execute("""
            SELECT m.player_id, m.target, COALESCE(sp.points, 0) AS points, COALESCE(pd.sales, 0) AS today,
                   ROW_NUMBER() OVER (ORDER BY COALESCE(sp.points, 0) DESC, a.online_until DESC NULLS LAST, m.player_id) AS rk
            FROM district_members m
            LEFT JOIN season_points sp ON sp.season=%s AND sp.city=m.city AND sp.district=m.district AND sp.player_id=m.player_id
            LEFT JOIN war_player_days pd ON pd.player_id=m.player_id AND pd.day=%s
            LEFT JOIN player_activity a ON a.player_id=m.player_id
            WHERE m.city=%s AND m.district=%s ORDER BY rk""",
                            (s["n"], day, me["city"], me["district"])).fetchall()) if me else []
        shown = [r for r in crew if int(r["rk"]) <= 6 or int(r["player_id"]) == pid]
        info = R.player_rows(conn, [r["player_id"] for r in [*top, *shown, *events] if r["player_id"]])
        who = lambda p: info.get(int(p or 0), {"pid": int(p or 0), "nick": "Игрок", "level": 1})
        view = {
            **out, "on": is_on(now), "starts_at": war_start().isoformat(), "season": s["n"], "days_left": R.days_left(s["end"]), "ends_at": s["end"].isoformat(), "hour": war_hour(now),
            "opened": len(st["opened"]), "attacks": attacks, "online_now": R.online_count(conn),
            "cities": [{"name": c, "home": c == my_city, "people": sum(m["n"] for m in everyone[c]["members"].values()),
                        "taken": sum(1 for d, g in everyone[c]["holders"].items() if g and g != d)} for c in world.CITIES],
            "legend": [{"team": d, "color": color_of(city, d), "held": len(st["held"].get(d, [])),
                        "people": st["members"].get(d, {}).get("n", 0), "me": d == gang} for d in st["opened"]],
            "events": [{"district": r["district"], "team": r["gang"], "was": r["was"], "color": color_of(city, r["gang"] or r["district"]),
                        "nick": who(r["player_id"])["nick"] if r["player_id"] else None, "at": r["at"].isoformat()} for r in events],
            "top": [{**who(r["player_id"]), "points": int(r["v"]), "rank": int(r["rk"]), "me": int(r["player_id"]) == pid} for r in top],
            "teams": [{"city": r["city"], "team": r["district"], "points": int(r["v"]), "people": int(r["n"]), "rank": int(r["rk"]),
                       "color": color_of(r["city"], r["district"]), "me": bool(me) and (r["city"], r["district"]) == (me["city"], me["district"])}
                      for i, r in enumerate(teams) if i < 5 or (me and (r["city"], r["district"]) == (me["city"], me["district"]))],
            "cfg": {"income": INCOME, "income_max": INCOME_MAX, "hold_min": HOLD_MIN, "first": FIRST_SALE, "tired": TIRED_AFTER,
                    "move_days": MOVE_DAYS, "district_prize": DISTRICT_PRIZE, "country_prize": COUNTRY_PRIZE, "prize_min": PRIZE_MIN,
                    "open_per": OPEN_PER, "lost_pct": HELD_PCT[0], "small_pct": SMALL_PCT[0][1], "many_pct": -HELD_PCT_MAX,
                    "city_prizes": [E.SEASON_PRIZE[i] for i in (1, 2, 3)]},
        }
        if me:
            hst = everyone[me["city"]]
            held = len(hst["held"].get(me["district"], []))
            inc = conn.execute("SELECT COALESCE(SUM(amount), 0) AS v, COUNT(*) AS n FROM war_income WHERE player_id=%s AND claimed_at IS NULL",
                               (pid,)).fetchone() if own(conn, pid)["ready"] else {"v": 0, "n": 0}
            row = next((r for r in crew if int(r["player_id"]) == pid), None)
            crowd = hst["members"].get(me["district"], {})
            view["me"] = {
                "city": me["city"], "district": me["district"], "color": color_of(me["city"], me["district"]),
                "perk": perk_of(me["city"], me["district"]), "perk_on": hst["holders"].get(me["district"]) == me["district"],
                "holder": hst["holders"].get(me["district"]), "target": me["target"] or me["district"],
                "held": held, "opened": len(hst["opened"]), "people": crowd.get("n", 1), "online": crowd.get("online", 0),
                "points": int(row["points"]) if row else 0, "rank": int(row["rk"]) if row else 1, "today": int(row["today"]) if row else 0,
                "boost": [{"why": w, "pct": p} for w, p in boost(hst, me["district"])],
                "ready": int(inc["v"]), "ready_days": int(inc["n"]), "tonight": INCOME * min(INCOME_MAX, held),
                "move_left": _move_left(me, hst), "notify": bool(me["notify"])}
            view["crew"] = [{**who(r["player_id"]), "points": int(r["points"]), "today": int(r["today"]), "rank": int(r["rk"]),
                             "attack": r["target"], "me": int(r["player_id"]) == pid} for r in shown]
        return view
