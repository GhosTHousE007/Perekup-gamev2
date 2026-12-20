"""«С нуля до империи» (бета): эндпоинты и работа с базой.

Сюжет и долг, жильё / номера / личная машина, бизнес (СТО и автосалон), музей легенд,
таблица лидеров, сезон с картой районов и онлайн-аукцион только для живых игроков.
Чистая логика и данные — в empire.py.
"""
import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel

from . import auction, car_catalog, progress
from . import empire as E
from . import main as M

router = APIRouter()


# =====================================================================
# ТАБЛИЦЫ
# =====================================================================
def init_tables(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS player_empire (
            player_id BIGINT PRIMARY KEY,
            debt BIGINT NOT NULL DEFAULT 0,
            debt_total BIGINT NOT NULL DEFAULT 0,
            chapter INTEGER NOT NULL DEFAULT 1,
            house TEXT NOT NULL DEFAULT 'dorm',
            plate TEXT,
            car_id BIGINT,
            sto INTEGER NOT NULL DEFAULT 0,
            salon INTEGER NOT NULL DEFAULT 0,
            biz_at TIMESTAMPTZ,
            title TEXT,
            created_at TEXT
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS museum (
            player_id BIGINT NOT NULL, legend TEXT NOT NULL, car_id BIGINT, placed_at TEXT,
            PRIMARY KEY (player_id, legend)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS museum_likes (
            owner_id BIGINT NOT NULL, player_id BIGINT NOT NULL, at TEXT, PRIMARY KEY (owner_id, player_id)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS museum_visits (
            owner_id BIGINT NOT NULL, player_id BIGINT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (owner_id, player_id, day)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS season_points (
            season INTEGER NOT NULL, city TEXT NOT NULL, district TEXT NOT NULL, player_id BIGINT NOT NULL,
            points BIGINT NOT NULL DEFAULT 0, sales INTEGER NOT NULL DEFAULT 0, profit BIGINT NOT NULL DEFAULT 0,
            PRIMARY KEY (season, city, district, player_id)
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS season_points_pl ON season_points (season, player_id)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS season_focus (
            season INTEGER NOT NULL, city TEXT NOT NULL, player_id BIGINT NOT NULL, district TEXT NOT NULL, at TEXT,
            PRIMARY KEY (season, city, player_id)
        )""")
    conn.execute("CREATE TABLE IF NOT EXISTS season_done (season INTEGER PRIMARY KEY, at TEXT)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS mp_lots (
            hour TEXT NOT NULL, i INTEGER NOT NULL, data TEXT NOT NULL,
            price BIGINT, leader BIGINT, bids INTEGER NOT NULL DEFAULT 0,
            ends_at TIMESTAMPTZ NOT NULL, status TEXT NOT NULL DEFAULT 'open', car_id BIGINT,
            PRIMARY KEY (hour, i)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS mp_bids (
            id BIGSERIAL PRIMARY KEY, hour TEXT NOT NULL, i INTEGER NOT NULL, player_id BIGINT NOT NULL,
            amount BIGINT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS mp_bids_lot ON mp_bids (hour, i, id)")
    conn.execute("CREATE INDEX IF NOT EXISTS mp_lots_open ON mp_lots (status, ends_at)")


def utcnow():
    return datetime.now(timezone.utc)


def rub(v):
    return f"{M.money_text(int(v))} ₽"


# =====================================================================
# ИГРОК: запись империи
# =====================================================================
def er_row(conn, pid, lock=False):
    q = "SELECT * FROM player_empire WHERE player_id=%s" + (" FOR UPDATE" if lock else "")
    r = conn.execute(q, (pid,)).fetchone()
    if r:
        return r
    p = conn.execute("SELECT balance FROM players WHERE id=%s", (pid,)).fetchone()
    fresh = bool(p) and int(p["balance"]) == 1_000_000 and M.garage_count(conn, pid) == 0 and not conn.execute(
        "SELECT 1 FROM transactions WHERE player_id=%s LIMIT 1", (pid,)).fetchone()
    debt = E.START_DEBT if fresh else 0
    ins = conn.execute("""
        INSERT INTO player_empire (player_id, debt, debt_total, chapter, created_at)
        VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING RETURNING player_id
    """, (pid, debt, debt, 1 if fresh else 2, M.now())).fetchone()
    if ins and fresh:
        conn.execute("UPDATE players SET balance=%s WHERE id=%s", (E.START_MONEY, pid))
        M.add_notification(conn, pid, "📖 «С нуля до империи». У тебя 50 000 ₽, нет машины и долг 200 000 ₽ перед Ашотом. "
                                       "Начни с дешёвых машин на авторынке: купи, почини, продай дороже.")
    return conn.execute(q, (pid,)).fetchone()


def museum_count(conn, pid):
    return int(conn.execute("SELECT COUNT(*) AS n FROM museum WHERE player_id=%s", (pid,)).fetchone()["n"])


def owned_districts(conn, season, pid=None):
    """Кто сейчас владеет районами: {(город, район): (игрок, очки)}."""
    rows = conn.execute("""
        SELECT DISTINCT ON (city, district) city, district, player_id, points
        FROM season_points WHERE season=%s AND points >= %s
        ORDER BY city, district, points DESC, player_id
    """, (season, E.DISTRICT_MIN)).fetchall()
    out = {(r["city"], r["district"]): (int(r["player_id"]), int(r["points"])) for r in rows}
    if pid is None:
        return out
    return [k for k, v in out.items() if v[0] == pid]


def car_brief(conn, car_id, pid):
    if not car_id:
        return None
    c = conn.execute("""SELECT id, name, year, color, color_hex, brand, model, body FROM cars
                        WHERE id=%s AND owner_id=%s AND status IN ('owned','listed')""", (car_id, pid)).fetchone()
    return dict(c) if c else None


def biz_view(er):
    per_day = (E.STO_DAY if er["sto"] else 0) + (E.SALON_DAY if er["salon"] else 0)
    ready = 0
    if per_day and er["biz_at"]:
        days = max(0.0, (M.game_now() - M.parse_datetime(er["biz_at"])).total_seconds() / 86400)
        ready = int(per_day * min(days, E.BIZ_CAP_DAYS))
    return {"sto": bool(er["sto"]), "salon": bool(er["salon"]), "per_day": per_day, "ready": ready,
            "cap": per_day * E.BIZ_CAP_DAYS, "sto_price": E.STO_PRICE, "salon_price": E.SALON_PRICE,
            "sto_day": E.STO_DAY, "salon_day": E.SALON_DAY}


def status_view(conn, pid, er):
    h = E.HOUSES[E.HOUSE_IDX.get(er["house"], 0)]
    biz = int(bool(er["sto"])) + int(bool(er["salon"]))
    mus = museum_count(conn, pid)
    pts = E.prestige(er["house"], er["plate"], biz, mus)
    return {"house": h["key"], "house_icon": h["icon"], "house_title": h["title"], "house_n": E.HOUSE_IDX.get(h["key"], 0),
            "plate": er["plate"], "plate_tier": E.plate_tier(er["plate"]),
            "car": car_brief(conn, er["car_id"], pid), "prestige": pts, "prestige_title": E.prestige_title(pts),
            "title": er["title"], "museum": mus}


def story_values(conn, pid, er):
    life, _ = progress.counters(conn, pid)
    ws = conn.execute("SELECT COUNT(*) AS n FROM player_property WHERE player_id=%s AND kind='workshop'", (pid,)).fetchone()["n"]
    return {"debt": int(er["debt"]), "debt_total": int(er["debt_total"]), "slots": M.slots_for(conn, pid),
            "sold": int(life.get("sell", 0)), "repairs": int(life.get("repair", 0)), "workshops": int(ws),
            "sto": bool(er["sto"]), "salon": bool(er["salon"]), "museum": museum_count(conn, pid)}


def story_view(conn, pid, er):
    v = story_values(conn, pid, er)
    cur = int(er["chapter"])
    out = []
    for ch in E.CHAPTERS:
        if ch["key"] == "debt" and not v["debt_total"]:
            goals = [{"title": "Ты в игре с самого начала — долгов нет", "value": 1, "goal": 1}]
        else:
            goals = E.chapter_goals(ch["key"], v)
        goals = [{**g, "value": min(int(g["value"]), int(g["goal"]))} for g in goals]
        state = "done" if ch["n"] < cur else "cur" if ch["n"] == cur else "lock"
        out.append({**ch, "goals": goals, "state": state,
                    "ready": state == "cur" and all(g["value"] >= g["goal"] for g in goals)})
    current = next((c for c in out if c["state"] == "cur"), None)
    pct = 0
    if current:
        pct = round(sum(min(1, g["value"] / max(1, g["goal"])) for g in current["goals"]) / max(1, len(current["goals"])) * 100)
    return {"chapter": cur, "chapters": out, "current": current, "pct": pct, "debt": v["debt"], "debt_total": v["debt_total"],
            "done": cur > len(E.CHAPTERS)}


def brief(conn, pid):
    """Коротко для главного меню (/api/state)."""
    er = er_row(conn, pid)
    st = story_view(conn, pid, er)
    s = status_view(conn, pid, er)
    cur = st["current"]
    return {"chapter": st["chapter"], "chapter_title": cur["title"] if cur else "Империя построена",
            "chapter_icon": cur["icon"] if cur else "👑", "pct": st["pct"], "ready": bool(cur and cur["ready"]),
            "goal": (cur["goals"][0]["title"] if cur and cur["goals"] else ""),
            "debt": st["debt"], "debt_total": st["debt_total"], **s,
            "biz_ready": biz_view(er)["ready"]}


def need_free(er):
    if int(er["debt"]) > 0:
        raise HTTPException(400, f"🔒 Сначала верни долг Ашоту — осталось {rub(er['debt'])}")


# ---------------- хук продажи ----------------
def on_sale(conn, pid, car_id, price, profit):
    """После каждой продажи: очки сезона в район и рекорд прибыли со сделки."""
    try:
        with conn.transaction():
            car = conn.execute("SELECT city FROM cars WHERE id=%s", (car_id,)).fetchone()
            city = (car and car["city"]) or conn.execute("SELECT home_city FROM players WHERE id=%s", (pid,)).fetchone()["home_city"] or "Москва"
            s = E.season_now()["n"]
            f = conn.execute("SELECT district FROM season_focus WHERE season=%s AND city=%s AND player_id=%s",
                             (s, city, pid)).fetchone()
            district = f["district"] if f and f["district"] in E.districts(city) else E.default_district(city, car_id)
            pts = E.sale_points(price, profit)
            conn.execute("""
                INSERT INTO season_points (season, city, district, player_id, points, sales, profit)
                VALUES (%s, %s, %s, %s, %s, 1, %s)
                ON CONFLICT (season, city, district, player_id) DO UPDATE
                SET points=season_points.points+EXCLUDED.points, sales=season_points.sales+1,
                    profit=season_points.profit+EXCLUDED.profit
            """, (s, city, district, pid, pts, max(0, int(profit or 0))))
            if profit and profit > 0:
                progress.track(conn, pid, "best_profit", int(profit), mode="max")
            er = er_row(conn, pid)
            if int(er["debt"]) > 0:
                M.add_notification(conn, pid, f"📞 Ашот: «Слышал, ты машину продал. Молодец! Только про долг не забывай — "
                                               f"осталось {rub(er['debt'])}». Вернуть можно в «Сюжете» на главном экране.")
    except Exception as error:
        print(f"[EMPIRE SALE HOOK] {type(error).__name__}: {error}")


# ---------------- сложные достижения ----------------
def ach_extra(conn, pid):
    try:
        er = er_row(conn, pid)
        bal = int(conn.execute("SELECT balance FROM players WHERE id=%s", (pid,)).fetchone()["balance"])
        owned = owned_districts(conn, E.season_now()["n"], pid)
        by_city = {}
        for city, _ in owned:
            by_city[city] = by_city.get(city, 0) + 1
        full = any(n >= len(E.districts(c)) for c, n in by_city.items())
        return {"@balance": bal, "@districts": len(owned), "@city_full": int(full),
                "@house": E.HOUSE_IDX.get(er["house"], 0), "@plate": E.plate_tier(er["plate"]),
                "@museum": museum_count(conn, pid)}
    except Exception as error:
        print(f"[EMPIRE ACH] {type(error).__name__}: {error}")
        return {}


# =====================================================================
# СЮЖЕТ, ДОЛГ, БИЗНЕС
# =====================================================================
class RepayInput(BaseModel):
    amount: int


class KeyInput(BaseModel):
    key: str


class PlateInput(BaseModel):
    plate: str


class CarPickInput(BaseModel):
    car_id: int | None = None


@router.get("/api/empire")
def api_empire(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er = er_row(conn, pid)
        bal = conn.execute("SELECT balance FROM players WHERE id=%s", (pid,)).fetchone()["balance"]
        return {"story": story_view(conn, pid, er), "status": status_view(conn, pid, er), "biz": biz_view(er),
                "balance": int(bal), "season": season_brief(conn, pid)}


@router.post("/api/story/repay")
def api_story_repay(data: RepayInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er = er_row(conn, pid, lock=True)
        debt = int(er["debt"])
        if debt <= 0:
            raise HTTPException(400, "Долга нет")
        bal = int(conn.execute("SELECT balance FROM players WHERE id=%s", (pid,)).fetchone()["balance"])
        amount = min(int(data.amount), debt, bal)
        if amount < min(1000, debt):
            raise HTTPException(400, "Минимум 1 000 ₽" if bal >= 1000 else "На счету нет денег")
        M.charge(conn, pid, amount, "Вернул долг Ашоту", kind="debt")
        left = debt - amount
        conn.execute("UPDATE player_empire SET debt=%s WHERE player_id=%s", (left, pid))
        if left == 0:
            M.add_notification(conn, pid, "🤝 Ашот: «Уважаю, брат. Долг закрыт — дальше ты сам себе хозяин». "
                                           "Глава «Долг» пройдена — забери награду в «Сюжете».")
            msg = "🤝 Долг закрыт полностью!"
        else:
            msg = f"💸 Отдал {rub(amount)}. Осталось {rub(left)}"
        return {"ok": True, "message": msg, "debt": left}


@router.post("/api/story/claim")
def api_story_claim(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er = er_row(conn, pid, lock=True)
        st = story_view(conn, pid, er)
        cur = st["current"]
        if not cur:
            raise HTTPException(400, "Сюжет уже пройден")
        if not cur["ready"]:
            raise HTTPException(400, "Цели главы ещё не выполнены")
        rw = cur["reward"]
        if rw.get("money"):
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (rw["money"], pid))
            M.log_transaction(conn, pid, "task", f"Сюжет: глава «{cur['title']}»", rw["money"])
        if rw.get("title"):
            conn.execute("UPDATE player_empire SET title=%s WHERE player_id=%s", (rw["title"], pid))
        conn.execute("UPDATE player_empire SET chapter=chapter+1 WHERE player_id=%s", (pid,))
        ups = M.xp_reward(conn, pid, int(rw.get("xp", 0)))
        nxt = next((c for c in E.CHAPTERS if c["n"] == cur["n"] + 1), None)
        reward = " · ".join(x for x in [f"+{rw['xp']} XP" if rw.get("xp") else "", f"+{rub(rw['money'])}" if rw.get("money") else "",
                                         f"титул «{rw['title']}»" if rw.get("title") else ""] if x)
        return {"ok": True, "levelup": ups > 0,
                "message": f"📖 Глава «{cur['title']}» пройдена! {reward}" + (f". Дальше — «{nxt['title']}»" if nxt else "")}


@router.post("/api/biz/buy")
def api_biz_buy(data: KeyInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er = er_row(conn, pid, lock=True)
        need_free(er)
        if data.key == "sto":
            if er["sto"]:
                raise HTTPException(400, "СТО уже твоя")
            if int(er["chapter"]) < 3:
                raise HTTPException(400, "🔒 Лицензия СТО откроется в главе 3")
            if not conn.execute("SELECT 1 FROM player_property WHERE player_id=%s AND kind='workshop'", (pid,)).fetchone():
                raise HTTPException(400, "Сначала открой мастерскую — СТО работает на её базе")
            M.charge(conn, pid, E.STO_PRICE, "Лицензия СТО", kind="empire")
            col, msg = "sto", f"🔧 СТО открыта! Клиенты пошли — +{rub(E.STO_DAY)} за игровые сутки"
        elif data.key == "salon":
            if er["salon"]:
                raise HTTPException(400, "Автосалон уже твой")
            if int(er["chapter"]) < 4:
                raise HTTPException(400, "🔒 Автосалон откроется в главе 4")
            M.charge(conn, pid, E.SALON_PRICE, "Свой автосалон", kind="empire")
            col, msg = "salon", f"🏬 Автосалон открыт! +{rub(E.SALON_DAY)} за игровые сутки"
        else:
            raise HTTPException(400, "Нет такого бизнеса")
        # Доход, накопленный до покупки, сохраняем: сначала начисляем его, потом обнуляем отсчёт.
        ready = biz_view(er)["ready"]
        if ready:
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (ready, pid))
            M.log_transaction(conn, pid, "empire", "Доход бизнеса", ready)
        conn.execute(f"UPDATE player_empire SET {col}=1, biz_at=%s WHERE player_id=%s", (M.game_now(), pid))
        return {"ok": True, "message": msg}


@router.post("/api/biz/collect")
def api_biz_collect(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er = er_row(conn, pid, lock=True)
        ready = biz_view(er)["ready"]
        if ready < 1000:
            raise HTTPException(400, "Пока копится — загляни попозже")
        conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (ready, pid))
        M.log_transaction(conn, pid, "empire", "Доход бизнеса: СТО и автосалон", ready)
        conn.execute("UPDATE player_empire SET biz_at=%s WHERE player_id=%s", (M.game_now(), pid))
        return {"ok": True, "message": f"💼 Забрал выручку: +{rub(ready)}", "amount": ready}


# =====================================================================
# СТАТУС И ЖИЗНЬ: жильё, номера, личная машина
# =====================================================================
@router.get("/api/status/shop")
def api_status_shop(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er = er_row(conn, pid)
        p = conn.execute("SELECT balance, home_city, city FROM players WHERE id=%s", (pid,)).fetchone()
        cur = E.HOUSE_IDX.get(er["house"], 0)
        old_back = E.HOUSES[cur]["price"] // 2
        houses = []
        for i, h in enumerate(E.HOUSES):
            houses.append({**h, "n": i, "state": "own" if i == cur else "past" if i < cur else "buy",
                           "pay": max(0, h["price"] - old_back) if i > cur else 0})
        plates = [{**pl, "mine": pl["plate"] == er["plate"]} for pl in E.plate_offers(pid, progress.today_key(), p["home_city"] or p["city"])]
        cars = conn.execute("""SELECT id, name, year, color, color_hex, body FROM cars WHERE owner_id=%s AND status IN ('owned','listed')
                               ORDER BY id DESC""", (pid,)).fetchall()
        return {"status": status_view(conn, pid, er), "houses": houses, "old_back": old_back, "plates": plates,
                "cars": [dict(c) for c in cars], "car_id": er["car_id"], "balance": int(p["balance"]),
                "locked": int(er["debt"]) > 0, "debt": int(er["debt"]),
                "prestige_titles": [{"points": a, "title": b} for a, b in E.PRESTIGE_TITLES]}


@router.post("/api/status/house")
def api_status_house(data: KeyInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er = er_row(conn, pid, lock=True)
        need_free(er)
        if data.key not in E.HOUSE_IDX:
            raise HTTPException(400, "Нет такого жилья")
        cur, new = E.HOUSE_IDX.get(er["house"], 0), E.HOUSE_IDX[data.key]
        if new <= cur:
            raise HTTPException(400, "Переезжать можно только наверх")
        h = E.HOUSES[new]
        pay = max(0, h["price"] - E.HOUSES[cur]["price"] // 2)
        M.charge(conn, pid, pay, f"Переезд: {h['title']}", kind="empire")
        conn.execute("UPDATE player_empire SET house=%s WHERE player_id=%s", (h["key"], pid))
        return {"ok": True, "message": f"{h['icon']} Новоселье! Теперь ты живёшь: {h['title']}"}


@router.post("/api/status/plate")
def api_status_plate(data: PlateInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er = er_row(conn, pid, lock=True)
        need_free(er)
        p = conn.execute("SELECT home_city, city FROM players WHERE id=%s", (pid,)).fetchone()
        offer = next((o for o in E.plate_offers(pid, progress.today_key(), p["home_city"] or p["city"]) if o["plate"] == data.plate), None)
        if not offer:
            raise HTTPException(400, "Этот номер уже ушёл — загляни в новые предложения")
        if er["plate"] == offer["plate"]:
            raise HTTPException(400, "Этот номер уже твой")
        M.charge(conn, pid, offer["price"], f"Номер {offer['plate']}", kind="empire")
        conn.execute("UPDATE player_empire SET plate=%s WHERE player_id=%s", (offer["plate"], pid))
        return {"ok": True, "message": f"🔢 Номер {offer['plate']} твой!"}


@router.post("/api/status/car")
def api_status_car(data: CarPickInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er_row(conn, pid)
        if data.car_id and not car_brief(conn, data.car_id, pid):
            raise HTTPException(400, "Это не твоя машина")
        conn.execute("UPDATE player_empire SET car_id=%s WHERE player_id=%s", (data.car_id, pid))
        return {"ok": True, "message": "🚗 Личная тачка выбрана — она теперь стоит в главном меню" if data.car_id else "Личная тачка снята"}


# =====================================================================
# МУЗЕЙ ЛЕГЕНД
# =====================================================================
def nick_of(r):
    return (r.get("nickname") or "").strip() or f"Игрок #{str(r['id'])[-4:]}"


def player_rows(conn, ids):
    ids = [int(i) for i in ids if i is not None]
    if not ids:
        return {}
    rows = conn.execute("""
        SELECT p.id, p.nickname, p.level, p.home_city, e.house, e.plate, e.title
        FROM players p LEFT JOIN player_empire e ON e.player_id=p.id WHERE p.id = ANY(%s)
    """, (ids,)).fetchall()
    out = {}
    for r in rows:
        h = E.HOUSES[E.HOUSE_IDX.get(r["house"] or "dorm", 0)]
        out[int(r["id"])] = {"pid": int(r["id"]), "nick": nick_of(r), "level": int(r["level"] or 1), "city": r["home_city"],
                             "house_icon": h["icon"], "plate": r["plate"], "title": r["title"]}
    return out


@router.get("/api/museum")
def api_museum(pid: int = Query(default=0), x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    owner = pid or me
    with M.db() as conn:
        if not conn.execute("SELECT 1 FROM players WHERE id=%s", (owner,)).fetchone():
            raise HTTPException(404, "Игрок не найден")
        er_row(conn, owner)
        have = {r["legend"]: r for r in conn.execute("SELECT legend, placed_at FROM museum WHERE player_id=%s", (owner,)).fetchall()}
        slots = []
        for i in range(E.MUSEUM_SLOTS):
            lg = E.LEGENDS[i] if i < len(E.LEGENDS) else None
            got = bool(lg and lg["key"] in have)
            slots.append({"n": i + 1, "known": bool(lg), "have": got,
                          "name": lg["name"] if got else None, "story": lg.get("story") if got else None,
                          "hint": (lg.get("hint") if lg else None)})
        if owner != me:
            conn.execute("INSERT INTO museum_visits (owner_id, player_id, day) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                         (owner, me, progress.today_key()))
        likes = int(conn.execute("SELECT COUNT(*) AS n FROM museum_likes WHERE owner_id=%s", (owner,)).fetchone()["n"])
        visits = int(conn.execute("SELECT COUNT(*) AS n FROM museum_visits WHERE owner_id=%s", (owner,)).fetchone()["n"])
        liked = bool(conn.execute("SELECT 1 FROM museum_likes WHERE owner_id=%s AND player_id=%s", (owner, me)).fetchone())
        info = player_rows(conn, [owner]).get(owner)
        rank = conn.execute("""
            SELECT COUNT(*) + 1 AS r FROM (SELECT player_id, COUNT(*) AS n FROM museum GROUP BY player_id) m
            WHERE m.n > %s
        """, (len(have),)).fetchone()["r"]
        return {"owner": info, "mine": owner == me, "slots": slots, "count": len(have), "total": E.MUSEUM_SLOTS,
                "likes": likes, "visits": visits, "liked": liked, "rank": int(rank), "title": "Легенда рынка",
                "legends_ready": len(E.LEGENDS), "legend_chance": int(E.LEGEND_CHANCE * 100)}


@router.post("/api/museum/like")
def api_museum_like(data: CarPickInput, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    owner = int(data.car_id or 0)   # тут car_id = id владельца музея
    if not owner or owner == me:
        raise HTTPException(400, "Свой музей лайкать нельзя 🙂")
    with M.db() as conn:
        gone = conn.execute("DELETE FROM museum_likes WHERE owner_id=%s AND player_id=%s RETURNING owner_id", (owner, me)).fetchone()
        if not gone:
            conn.execute("INSERT INTO museum_likes (owner_id, player_id, at) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                         (owner, me, M.now()))
        likes = int(conn.execute("SELECT COUNT(*) AS n FROM museum_likes WHERE owner_id=%s", (owner,)).fetchone()["n"])
        return {"ok": True, "liked": not gone, "likes": likes}


@router.get("/api/museums")
def api_museums(x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        rows = conn.execute("""
            SELECT p.id, COALESCE(m.n, 0) AS n, COALESCE(l.n, 0) AS likes, COALESCE(v.n, 0) AS visits
            FROM players p
            LEFT JOIN (SELECT player_id, COUNT(*) AS n FROM museum GROUP BY player_id) m ON m.player_id=p.id
            LEFT JOIN (SELECT owner_id, COUNT(*) AS n FROM museum_likes GROUP BY owner_id) l ON l.owner_id=p.id
            LEFT JOIN (SELECT owner_id, COUNT(*) AS n FROM museum_visits GROUP BY owner_id) v ON v.owner_id=p.id
            WHERE p.id<>%s AND EXISTS (SELECT 1 FROM transactions t WHERE t.player_id=p.id)
            ORDER BY n DESC, likes DESC, visits DESC, p.id LIMIT 30
        """, (me,)).fetchall()
        info = player_rows(conn, [r["id"] for r in rows])
        return {"rows": [{**info.get(int(r["id"]), {"pid": int(r["id"]), "nick": "Игрок"}), "count": int(r["n"]),
                          "likes": int(r["likes"]), "visits": int(r["visits"])} for r in rows], "total": E.MUSEUM_SLOTS}


# =====================================================================
# ТАБЛИЦА ЛИДЕРОВ
# =====================================================================
BOARDS = {"ach": "Достижения", "museum": "Музей", "balance": "Баланс", "profit": "Прибыль", "season": "Сезон"}


def ach_points_sql():
    items = [(a["id"], E.TIER_POINTS.get(a.get("tier", 1), 1), int(a.get("tier", 1) > 1)) for a in progress.ALL_ACHIEVEMENTS]
    vals = ", ".join(f"('{i}', {p}, {h})" for i, p, h in items)
    return f"(VALUES {vals}) AS a(id, pts, hard)"


@router.get("/api/leaders")
def api_leaders(board: str = Query(default="profit"), scope: str = Query(default="all"), city: str = Query(default=""),
                x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    if board not in BOARDS:
        board = "profit"
    with M.db() as conn:
        er_row(conn, me)
        my_city = conn.execute("SELECT home_city, city FROM players WHERE id=%s", (me,)).fetchone()
        if scope == "city" and not city:
            city = my_city["home_city"] or my_city["city"] or "Москва"
        season = E.season_now()["n"]
        active = "EXISTS (SELECT 1 FROM transactions t0 WHERE t0.player_id=p.id)"
        cw = "AND p.home_city=%(city)s" if scope == "city" else ""
        if board == "balance":
            base = f"SELECT p.id, p.balance AS v, 0::bigint AS v2 FROM players p WHERE {active} {cw}"
        elif board == "profit":
            base = f"""SELECT p.id, COALESCE(SUM(t.profit), 0) AS v, COALESCE(MAX(t.profit), 0) AS v2
                       FROM players p JOIN transactions t ON t.player_id=p.id AND t.kind='sell'
                       WHERE true {cw} GROUP BY p.id"""
        elif board == "ach":
            base = f"""SELECT p.id, COALESCE(SUM(a.pts), 0) AS v, COALESCE(SUM(a.hard), 0) AS v2
                       FROM players p JOIN player_task_claims c ON c.player_id=p.id JOIN {ach_points_sql()} ON a.id=c.task_id
                       WHERE true {cw} GROUP BY p.id"""
        elif board == "museum":
            base = f"""SELECT p.id, COALESCE(m.n, 0) AS v, COALESCE(l.n, 0) AS v2 FROM players p
                       LEFT JOIN (SELECT player_id, COUNT(*) AS n FROM museum GROUP BY player_id) m ON m.player_id=p.id
                       LEFT JOIN (SELECT owner_id, COUNT(*) AS n FROM museum_likes GROUP BY owner_id) l ON l.owner_id=p.id
                       WHERE {active} {cw}"""
        else:   # сезон
            sc = "AND s.city=%(city)s" if scope == "city" else ""
            base = f"""SELECT s.player_id AS id, SUM(s.points) AS v, SUM(s.sales) AS v2 FROM season_points s
                       WHERE s.season=%(season)s {sc} GROUP BY s.player_id"""
        rows = conn.execute(f"""
            WITH b AS ({base}), r AS (SELECT id, v, v2, RANK() OVER (ORDER BY v DESC, v2 DESC) AS rank FROM b)
            SELECT * FROM r WHERE rank <= 50 OR id=%(me)s ORDER BY rank, id
        """, {"city": city, "season": season, "me": me}).fetchall()
        info = player_rows(conn, [r["id"] for r in rows])
        owned = owned_districts(conn, season)
        dist_n = {}
        for (c, _), (p, _) in owned.items():
            if scope != "city" or c == city:
                dist_n[p] = dist_n.get(p, 0) + 1
        out, mine = [], None
        for r in rows:
            pid = int(r["id"])
            row = {**info.get(pid, {"pid": pid, "nick": "Игрок", "level": 1}), "rank": int(r["rank"]),
                   "value": int(r["v"] or 0), "v2": int(r["v2"] or 0), "me": pid == me, "districts": dist_n.get(pid, 0)}
            if pid == me:
                mine = row
            if row["rank"] <= 50:
                out.append(row)
        cities = [c for c in M.world.CITIES]
        return {"board": board, "scope": scope, "city": city, "rows": out, "me": mine, "boards": BOARDS,
                "cities": cities, "season": season, "ach_total": len(progress.ALL_ACHIEVEMENTS),
                "museum_total": E.MUSEUM_SLOTS}


@router.get("/api/players/{other}")
def api_player_card(other: int, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        p = conn.execute("SELECT id, nickname, level, balance, home_city FROM players WHERE id=%s", (other,)).fetchone()
        if not p:
            raise HTTPException(404, "Игрок не найден")
        er = er_row(conn, other)
        st = status_view(conn, other, er)
        life, _ = progress.counters(conn, other)
        prof = conn.execute("""SELECT COALESCE(SUM(profit),0) AS total, COUNT(*) FILTER (WHERE kind='sell') AS deals
                               FROM transactions WHERE player_id=%s""", (other,)).fetchone()
        claimed = {r["task_id"] for r in conn.execute("SELECT task_id FROM player_task_claims WHERE player_id=%s AND period=''",
                                                      (other,)).fetchall()}
        ach = [a for a in progress.ALL_ACHIEVEMENTS if a["id"] in claimed]
        season = E.season_now()["n"]
        owned = owned_districts(conn, season, other)
        sp = conn.execute("SELECT COALESCE(SUM(points),0) AS p FROM season_points WHERE season=%s AND player_id=%s",
                          (season, other)).fetchone()["p"]
        likes = int(conn.execute("SELECT COUNT(*) AS n FROM museum_likes WHERE owner_id=%s", (other,)).fetchone()["n"])
        return {"pid": other, "me": other == me, "nick": nick_of(p), "level": int(p["level"] or 1),
                "level_title": progress.level_title(int(p["level"] or 1)), "city": p["home_city"], "balance": int(p["balance"]),
                **st, "chapter": int(er["chapter"]), "chapter_title": next((c["title"] for c in E.CHAPTERS if c["n"] == int(er["chapter"])), "Империя"),
                "profit": int(prof["total"]), "deals": int(prof["deals"]), "best_deal": int(life.get("best_profit", 0)),
                "ach": len(ach), "ach_hard": sum(1 for a in ach if a.get("tier", 1) > 1), "ach_total": len(progress.ALL_ACHIEVEMENTS),
                "ach_icons": [a["icon"] for a in ach if a.get("tier", 1) > 1][:8],
                "districts": [{"city": c, "name": d} for c, d in owned], "season_points": int(sp), "likes": likes}


# =====================================================================
# СЕЗОН И КАРТА РАЙОНОВ
# =====================================================================
class FocusInput(BaseModel):
    city: str
    district: str


def season_settle(conn):
    """Раздаём награды прошедших сезонов (один раз, лениво)."""
    cur = E.season_now()["n"]
    past = conn.execute("""SELECT DISTINCT season FROM season_points WHERE season < %s
                           AND season NOT IN (SELECT season FROM season_done)""", (cur,)).fetchall()
    for r in past:
        s = int(r["season"])
        if not conn.execute("INSERT INTO season_done (season, at) VALUES (%s,%s) ON CONFLICT DO NOTHING RETURNING season",
                            (s, M.now())).fetchone():
            continue
        tops = conn.execute("""
            SELECT city, player_id, pts, rk FROM (
                SELECT city, player_id, SUM(points) AS pts,
                       RANK() OVER (PARTITION BY city ORDER BY SUM(points) DESC, player_id) AS rk
                FROM season_points WHERE season=%s GROUP BY city, player_id) x
            WHERE rk <= 3
        """, (s,)).fetchall()
        for t in tops:
            prize = E.SEASON_PRIZE.get(int(t["rk"]), 0)
            pid = int(t["player_id"])
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (prize, pid))
            M.log_transaction(conn, pid, "season", f"Сезон {s}: топ-{t['rk']} г. {t['city']}", prize)
            if int(t["rk"]) == 1:
                progress.track(conn, pid, "season_wins")
            rank = int(t["rk"])
            label = "🥇 Топ перекуп" if rank == 1 else f"топ-{rank}"
            M.add_notification(conn, pid, f"🏁 Сезон {s} завершён: ты {label} г. {t['city']}! +{rub(prize)}")
        for (city, district), (pid, _) in owned_districts(conn, s).items():
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (E.DISTRICT_PRIZE, pid))
            M.log_transaction(conn, pid, "season", f"Сезон {s}: район {district} ({city})", E.DISTRICT_PRIZE)


def season_brief(conn, pid):
    s = E.season_now()
    owned = owned_districts(conn, s["n"], pid)
    pts = conn.execute("SELECT COALESCE(SUM(points),0) AS p FROM season_points WHERE season=%s AND player_id=%s",
                       (s["n"], pid)).fetchone()["p"]
    return {"n": s["n"], "ends_at": s["end"].isoformat(), "days_left": max(0, (s["end"] - datetime.now(E.MSK)).days),
            "points": int(pts), "districts": len(owned)}


@router.get("/api/season")
def api_season(city: str = Query(default=""), x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        season_settle(conn)
        er_row(conn, me)
        p = conn.execute("SELECT home_city, city FROM players WHERE id=%s", (me,)).fetchone()
        city = city if city in M.world.CITIES else (p["city"] or p["home_city"] or "Москва")
        s = E.season_now()
        rows = conn.execute("""SELECT district, player_id, points, sales FROM season_points WHERE season=%s AND city=%s
                               ORDER BY points DESC, player_id""", (s["n"], city)).fetchall()
        info = player_rows(conn, [r["player_id"] for r in rows])
        shapes = E.district_shapes(city)
        focus = conn.execute("SELECT district FROM season_focus WHERE season=%s AND city=%s AND player_id=%s",
                             (s["n"], city, me)).fetchone()
        palette = ["#5b8def", "#e04b6b", "#a66cf0", "#2bb6b0", "#d4a72c", "#3ccf7a", "#e0703d", "#8a96a8"]
        colors, ci = {}, 0
        out = []
        for d in shapes["districts"]:
            here = [r for r in rows if r["district"] == d["name"]]
            top = here[0] if here and int(here[0]["points"]) >= E.DISTRICT_MIN else None
            mine = next((r for r in here if int(r["player_id"]) == me), None)
            owner = None
            if top:
                opid = int(top["player_id"])
                if opid != me and opid not in colors:
                    colors[opid] = palette[ci % len(palette)]
                    ci += 1
                owner = {**info.get(opid, {"pid": opid, "nick": "Игрок"}), "points": int(top["points"]),
                         "color": None if opid == me else colors[opid]}
            my_pts = int(mine["points"]) if mine else 0
            need = (int(top["points"]) - my_pts + 1) if top and int(top["player_id"]) != me else max(0, E.DISTRICT_MIN - my_pts) if not top else 0
            out.append({**d, "owner": owner, "mine": bool(top and int(top["player_id"]) == me), "my_points": my_pts,
                        "need": need, "players": len(here),
                        "top": [{**info.get(int(r["player_id"]), {"nick": "Игрок"}), "points": int(r["points"]), "sales": int(r["sales"]),
                                 "me": int(r["player_id"]) == me} for r in here[:3]]})
        city_top = {}
        for r in rows:
            city_top[int(r["player_id"])] = city_top.get(int(r["player_id"]), 0) + int(r["points"])
        ranking = sorted(city_top.items(), key=lambda x: (-x[1], x[0]))
        my_rank = next((i + 1 for i, (pp, _) in enumerate(ranking) if pp == me), None)
        cities = []
        all_owned = owned_districts(conn, s["n"])
        for c in M.world.CITIES:
            cities.append({"name": c, "mine": sum(1 for (cc, _), (pp, _) in all_owned.items() if cc == c and pp == me),
                           "total": len(E.districts(c))})
        return {"season": s["n"], "starts": s["start"].isoformat(), "ends_at": s["end"].isoformat(),
                "days_left": max(0, (s["end"] - datetime.now(E.MSK)).days), "city": city, "districts": out,
                "river": shapes["river"], "outline": shapes["outline"], "focus": focus["district"] if focus else None,
                "rewards": E.SEASON_REWARDS, "min_points": E.DISTRICT_MIN, "cities": cities,
                "top": [{**info.get(pp, {"nick": "Игрок"}), "points": v, "rank": i + 1, "me": pp == me} for i, (pp, v) in enumerate(ranking[:5])],
                "my_rank": my_rank, "my_points": city_top.get(me, 0), "sale_points": "10 очков за продажу + 1 за каждые 100 000 ₽ прибыли (до +40)"}


@router.post("/api/season/focus")
def api_season_focus(data: FocusInput, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    if data.city not in M.world.CITIES or data.district not in E.districts(data.city):
        raise HTTPException(400, "Нет такого района")
    with M.db() as conn:
        s = E.season_now()["n"]
        conn.execute("""INSERT INTO season_focus (season, city, player_id, district, at) VALUES (%s,%s,%s,%s,%s)
                        ON CONFLICT (season, city, player_id) DO UPDATE SET district=EXCLUDED.district, at=EXCLUDED.at""",
                     (s, data.city, me, data.district, M.now()))
        return {"ok": True, "message": f"📍 Точка продаж — {data.district}. Все продажи в г. {data.city} теперь идут в этот район"}


# =====================================================================
# ОНЛАЙН-АУКЦИОН (бета): каждый час 5 лотов, ставят только живые игроки
# =====================================================================
class MpBidInput(BaseModel):
    hour: str
    i: int
    steps: int = 1


def mp_rows(conn, hour, hstart):
    rows = conn.execute("SELECT * FROM mp_lots WHERE hour=%s ORDER BY i", (hour,)).fetchall()
    if len(rows) >= E.MP_LOTS:
        return rows
    lots = E.mp_catalog(hour, M.CONDITION_FACTOR, M.DEFECTS, car_catalog.make_listing, auction.SEGMENTS)
    ends = hstart + timedelta(minutes=E.MP_CLOSE_MIN)
    for lot in lots:
        conn.execute("INSERT INTO mp_lots (hour, i, data, ends_at) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                     (hour, lot["i"], json.dumps(lot, ensure_ascii=False), ends))
    return conn.execute("SELECT * FROM mp_lots WHERE hour=%s ORDER BY i", (hour,)).fetchall()


def mp_close(conn, lot):
    d = json.loads(lot["data"])
    if not lot["leader"]:
        conn.execute("UPDATE mp_lots SET status='unsold' WHERE hour=%s AND i=%s", (lot["hour"], lot["i"]))
        return
    pid, price = int(lot["leader"]), int(lot["price"])
    p = conn.execute("SELECT home_city, city FROM players WHERE id=%s", (pid,)).fetchone()
    city = p["home_city"] or p["city"] or "Москва"
    car = conn.execute("""
        INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, seller_name, description,
                          hidden_defects, brand, model, body, gearbox, color, color_hex, city, owners, photos, tag,
                          market_price, purchase_price, known_defects, price_city)
        VALUES (%s,%s,%s,%s,%s,%s,%s,'owned','Онлайн-аукцион',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'',%s,%s,'[]',%s)
        RETURNING id
    """, (pid, d["name"], d["year"], d["mileage"], d["condition"], d["value"], M.round_price(d["value"] * 0.85, 5000),
          "Куплен на онлайн-аукционе у живых игроков. Продавался как есть, без осмотра.",
          json.dumps(d["defects"], ensure_ascii=False), d["brand"], d["model"], d["body"], d["gearbox"],
          d["color"], d["color_hex"], city, d["owners"], 8, d["value"], price, city)).fetchone()
    conn.execute("UPDATE mp_lots SET status='sold', car_id=%s WHERE hour=%s AND i=%s", (car["id"], lot["hour"], lot["i"]))
    M.log_transaction(conn, pid, "buy", f"Онлайн-аукцион: {d['name']}", -price, car_id=car["id"])
    progress.track(conn, pid, "buy")
    progress.track(conn, pid, "buy_price", price, mode="max")
    M.xp_reward(conn, pid, 80)
    if d.get("legend"):
        conn.execute("INSERT INTO museum (player_id, legend, car_id, placed_at) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                     (pid, d["legend"], car["id"], M.now()))
    what = f"«Тёмная лошадка» оказалась: {d['name']}" if d.get("mystery") else d["name"]
    M.add_notification(conn, pid, f"🌐 Онлайн-аукцион: лот твой! {what} за {rub(price)}. Машину пригнали в гараж, г. {city}")
    for r in conn.execute("SELECT DISTINCT player_id FROM mp_bids WHERE hour=%s AND i=%s AND player_id<>%s",
                          (lot["hour"], lot["i"], pid)).fetchall():
        M.add_notification(conn, int(r["player_id"]), f"🌐 Онлайн-аукцион: {what} ушёл другому игроку за {rub(price)}")


def mp_close_due(conn):
    for lot in conn.execute("""SELECT * FROM mp_lots WHERE status='open' AND ends_at <= NOW()
                               ORDER BY hour, i FOR UPDATE SKIP LOCKED""").fetchall():
        mp_close(conn, lot)


def mp_lot_view(conn, r, me, nicks):
    d = json.loads(r["data"])
    closed = r["status"] != "open"
    pub = E.mp_public(d, reveal=closed)
    hist = conn.execute("SELECT player_id, amount, at FROM mp_bids WHERE hour=%s AND i=%s ORDER BY id DESC LIMIT 5",
                        (r["hour"], r["i"])).fetchall()
    bidders = conn.execute("SELECT COUNT(DISTINCT player_id) AS n FROM mp_bids WHERE hour=%s AND i=%s",
                           (r["hour"], r["i"])).fetchone()["n"]
    mine = conn.execute("SELECT MAX(amount) AS a FROM mp_bids WHERE hour=%s AND i=%s AND player_id=%s",
                        (r["hour"], r["i"], me)).fetchone()["a"]
    price = int(r["price"]) if r["price"] is not None else None
    leader = int(r["leader"]) if r["leader"] else None
    return {**pub, "price": price, "next": d["start"] if price is None else price + d["step"], "bids": int(r["bids"]),
            "bidders": int(bidders), "leader": nicks.get(leader, {}).get("nick") if leader else None, "leader_pid": leader,
            "me_leading": leader == me, "my_bid": int(mine) if mine else None, "ends_at": r["ends_at"].isoformat(),
            "status": r["status"], "legend": bool(d.get("legend")), "est": [M.round_price(d["value"] * 0.8, 5000), M.round_price(d["value"] * 1.05, 5000)] if not pub.get("mystery") else None,
            "hist": [{"nick": nicks.get(int(h["player_id"]), {}).get("nick", "Игрок"), "me": int(h["player_id"]) == me,
                      "amount": int(h["amount"]), "at": h["at"].isoformat()} for h in hist]}


def mp_state(conn, me):
    mp_close_due(conn)
    hour, hstart = E.mp_hour()
    rows = mp_rows(conn, hour, hstart)
    prev_key = (hstart - timedelta(hours=1)).strftime("%Y%m%d%H")
    prev = conn.execute("SELECT * FROM mp_lots WHERE hour=%s ORDER BY i", (prev_key,)).fetchall()
    ids = {r["leader"] for r in list(rows) + list(prev) if r["leader"]}
    ids |= {h["player_id"] for h in conn.execute("SELECT DISTINCT player_id FROM mp_bids WHERE hour=%s", (hour,)).fetchall()}
    nicks = player_rows(conn, list(ids))
    held = conn.execute("SELECT COALESCE(SUM(price),0) AS s FROM mp_lots WHERE leader=%s AND status='open'", (me,)).fetchone()["s"]
    online = conn.execute("SELECT COUNT(*) AS n FROM player_activity WHERE online_until > NOW()").fetchone()["n"]
    bal = conn.execute("SELECT balance FROM players WHERE id=%s", (me,)).fetchone()["balance"]
    return {"hour": hour, "now": utcnow().isoformat(), "starts": hstart.isoformat(),
            "closes": (hstart + timedelta(minutes=E.MP_CLOSE_MIN)).isoformat(),
            "next_at": (hstart + timedelta(hours=1)).isoformat(), "hour_label": hstart.strftime("%H:00"),
            "next_label": (hstart + timedelta(hours=1)).strftime("%H:00"),
            "lots": [mp_lot_view(conn, r, me, nicks) for r in rows],
            "prev": [{**E.mp_public(json.loads(r["data"]), reveal=True), "price": r["price"], "status": r["status"],
                      "leader": nicks.get(int(r["leader"]), {}).get("nick") if r["leader"] else None,
                      "me": r["leader"] == me} for r in prev],
            "held": int(held), "balance": int(bal), "online": int(online), "legend_chance": int(E.LEGEND_CHANCE * 100),
            "snipe": E.MP_SNIPE}


@router.get("/api/mp")
def api_mp(x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        er_row(conn, me)
        return mp_state(conn, me)


@router.post("/api/mp/bid")
def api_mp_bid(data: MpBidInput, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        mp_close_due(conn)
        hour, hstart = E.mp_hour()
        if data.hour != hour:
            raise HTTPException(409, "Торги этого часа уже закончились — начались новые")
        mp_rows(conn, hour, hstart)
        lot = conn.execute("SELECT * FROM mp_lots WHERE hour=%s AND i=%s FOR UPDATE", (hour, data.i)).fetchone()
        if not lot:
            raise HTTPException(404, "Лот не найден")
        t = utcnow()
        if lot["status"] != "open" or lot["ends_at"] <= t:
            raise HTTPException(400, "Лот уже закрыт")
        if lot["leader"] == me:
            raise HTTPException(400, "Твоя ставка и так первая — ждём, перебьёт ли кто-нибудь")
        d = json.loads(lot["data"])
        steps = max(1, min(10, int(data.steps or 1)))
        price = d["start"] if lot["price"] is None else int(lot["price"]) + d["step"] * steps
        M.check_price_level(conn, me, price)
        leading = conn.execute("SELECT COUNT(*) AS n FROM mp_lots WHERE hour=%s AND leader=%s AND status='open'",
                               (hour, me)).fetchone()["n"]
        if M.garage_count(conn, me) + int(leading) >= M.slots_for(conn, me):
            raise HTTPException(400, "В гараже нет свободного места: выигранную машину некуда поставить")
        paid = conn.execute("UPDATE players SET balance=balance-%s WHERE id=%s AND balance>=%s RETURNING balance",
                            (price, me, price)).fetchone()
        if not paid:
            raise HTTPException(400, f"Не хватает денег: ставка {rub(price)} блокируется на счету до конца торгов")
        if lot["leader"]:
            prev = int(lot["leader"])
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (int(lot["price"]), prev))
            name = "«Тёмную лошадку»" if d.get("mystery") else f"«{d['name']}»"
            M.add_notification(conn, prev, f"🌐 Твою ставку на {name} перебили: теперь {rub(price)}. "
                                           f"{rub(lot['price'])} вернулись на счёт")
        ends = lot["ends_at"]
        hard = hstart + timedelta(seconds=E.MP_HARD_STOP_SEC)
        if (ends - t).total_seconds() < E.MP_SNIPE:
            ends = min(hard, t + timedelta(seconds=E.MP_SNIPE))
        conn.execute("UPDATE mp_lots SET price=%s, leader=%s, bids=bids+1, ends_at=%s WHERE hour=%s AND i=%s",
                     (price, me, ends, hour, data.i))
        conn.execute("INSERT INTO mp_bids (hour, i, player_id, amount, at) VALUES (%s,%s,%s,%s,%s)",
                     (hour, data.i, me, price, t))
        return {"ok": True, "message": f"🙋 Ставка {rub(price)} — ты лидируешь", **mp_state(conn, me)}
