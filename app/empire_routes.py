"""«С нуля до империи»: эндпоинты и работа с базой.

Сюжет и долг, жильё / номера / личная машина, бизнес (СТО и автосалон), музей легенд,
таблица лидеров, сезон с картой районов и онлайн-аукцион только для живых игроков.
Чистая логика и данные — в empire.py.
"""
import json
import os
import random
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel

from . import auction, car_catalog, live, progress
from . import empire as E
from . import main as M
from .live import per_tx

STATIC_MODELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "models")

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
    # seen — игрок уже видел праздник «Новая легенда!» (новые экспонаты встают с FALSE)
    if "seen" not in M.columns(conn, "museum"):
        M.add_column(conn, "museum", "seen", "BOOLEAN NOT NULL DEFAULT TRUE")
        # кто выбил легенду за пару дней до обновления — праздник тоже покажем
        conn.execute("UPDATE museum SET seen=FALSE WHERE placed_at > %s", ((utcnow() - timedelta(days=2)).isoformat(),))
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
        CREATE TABLE IF NOT EXISTS season_winners (
            season INTEGER NOT NULL, city TEXT NOT NULL, rank INTEGER NOT NULL, player_id BIGINT NOT NULL, points BIGINT,
            PRIMARY KEY (season, city, rank)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS mp_sessions (
            hour TEXT PRIMARY KEY, lots TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS mp_regs (
            hour TEXT NOT NULL, player_id BIGINT NOT NULL, paddle INTEGER NOT NULL, created_at TEXT,
            PRIMARY KEY (hour, player_id)
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS mp_regs_player ON mp_regs (player_id, hour)")


def days_left(end):
    """Сколько дней осталось, с округлением вверх: в начале недели — «7 дней»."""
    return max(0, -(-int((end - datetime.now(E.MSK)).total_seconds()) // 86400))


def utcnow():
    return datetime.now(timezone.utc)


def rub(v):
    return f"{M.money_text(int(v))} ₽"


# =====================================================================
# ИГРОК: запись империи
# =====================================================================
@per_tx("player_empire")
def _er(conn, pid):
    return conn.execute("SELECT * FROM player_empire WHERE player_id=%s", (pid,)).fetchone()


def er_row(conn, pid, lock=False):
    q = "SELECT * FROM player_empire WHERE player_id=%s" + (" FOR UPDATE" if lock else "")
    r = conn.execute(q, (pid,)).fetchone() if lock else _er(conn, pid)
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


_has_er = set()                 # у кого запись империи точно есть — на каждом экране заново не проверяем


def ensure_er(conn, pid):
    if pid not in _has_er:
        er_row(conn, pid)
        conn.after.append(lambda: _has_er.add(pid))


def grant_legend(conn, pid, key=None, source="Подарок"):
    """Выдать легенду: машина в гараж (родной город) + постамент в музее. key=None — случайная из тех, что ещё нет."""
    have = {r["legend"] for r in conn.execute("SELECT legend FROM museum WHERE player_id=%s", (pid,)).fetchall()}
    if key:
        pool = [E.LEGEND_BY_KEY[key]] if key in E.LEGEND_BY_KEY and key not in have else []
    else:
        pool = [lg for lg in E.AUCTION_LEGENDS if lg["key"] not in have]   # «Копейку» не дарим — её покупают за миллиард
    if not pool:
        return None
    lg = random.choice(pool)
    p = M.player_row(conn, pid)
    city = (p and (p["home_city"] or p["city"])) or "Москва"
    v = int(lg["value"])
    car = conn.execute("""
        INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, seller_name, description,
                          hidden_defects, brand, model, body, gearbox, color, color_hex, city, owners, photos, tag,
                          market_price, purchase_price, known_defects, price_city, legend)
        VALUES (%s,%s,%s,%s,'Отличное',%s,%s,'owned',%s,%s,'[]',%s,%s,%s,%s,%s,%s,%s,1,10,'legend',%s,0,'[]',%s,%s)
        RETURNING id
    """, (pid, lg["name"], lg["year"], lg["mileage"], v, v, source, "🏛️ " + lg["story"], lg["brand"], lg["model"],
          lg["body"], "Механика" if lg["year"] < 2000 else "Автомат", lg["color"], lg["color_hex"], city, v, city, lg["key"])).fetchone()
    M.log_transaction(conn, pid, "legend", f"{source}: {lg['name']}", 0, car_id=car["id"])
    put_in_museum(conn, pid, lg["key"], car["id"])
    return lg


def legend_slot(key):
    return next((i for i, lg in enumerate(E.LEGENDS) if lg["key"] == key), None)


def put_in_museum(conn, pid, legend, car_id):
    """Легенда на постаменте: машина остаётся в гараже (можно сделать личной), но продать её нельзя."""
    lg = E.LEGEND_BY_KEY.get(legend)
    new = conn.execute("INSERT INTO museum (player_id, legend, car_id, placed_at, seen) VALUES (%s,%s,%s,%s,FALSE) "
                       "ON CONFLICT DO NOTHING RETURNING legend", (pid, legend, car_id, M.now())).fetchone()
    if not new:
        return False
    n = museum_count(conn, pid)
    M.add_notification(conn, pid, f"🏛️ Новый экспонат: {lg['name'] if lg else legend}. В музее {n} из {E.MUSEUM_SLOTS}")
    return True


@per_tx("museum")
def unseen_legends(conn, pid):
    return [r["legend"] for r in conn.execute(
        "SELECT legend FROM museum WHERE player_id=%s AND NOT seen ORDER BY placed_at", (pid,)).fetchall()]


def new_legends(conn, pid):
    """Легенды, которые игрок выбил, но праздник «Новая легенда!» ещё не видел (по порядку, как выбивал)."""
    out = []
    for key in unseen_legends(conn, pid):
        lg = E.LEGEND_BY_KEY.get(key)
        if lg:
            out.append({"key": lg["key"], "slot": legend_slot(lg["key"]), "name": lg["name"], "year": lg["year"],
                        "brand": lg["brand"], "model": lg["model"], "legend": lg["key"], "color_hex": lg["color_hex"],
                        "plate": lg.get("plate") or "", "mileage": lg["mileage"], "value": lg["value"], "story": lg["story"]})
    return out


@per_tx("museum")
def museum_count(conn, pid):
    return int(conn.execute("SELECT COUNT(*) AS n FROM museum WHERE player_id=%s", (pid,)).fetchone()["n"])


def retire_legends(conn):
    """Легенды, которые убрали из музея (E.RETIRED): машины, постаменты и ещё не раскрытые лоты торгов
    переезжают на легенду-замену. Если её у игрока уже нет места — на любую другую новую, иначе машина
    становится обычной (её можно продать). Заплатил за старую больше, чем стоит новая, — разницу возвращаем."""
    old = list(E.RETIRED)
    if not old:
        return
    # 1) лоты торгов этого и следующего часа: под покрывалом легенда ещё не раскрыта — меняем молча
    for hour in mp_hours():
        row = conn.execute("SELECT lots, state FROM mp_sessions WHERE hour=%s", (hour,)).fetchone()
        if not row or not any(f'"{k}"' in row["lots"] for k in old):
            continue
        row = conn.execute("SELECT lots, state FROM mp_sessions WHERE hour=%s FOR UPDATE", (hour,)).fetchone()
        lots, st, changed = json.loads(row["lots"]), json.loads(row["state"]), False
        for lot in lots:
            if lot.get("legend") in E.RETIRED and st["lots"][lot["i"]]["status"] not in ("sold", "unsold"):
                lot.update(E.legend_lot(E.LEGEND_BY_KEY[E.RETIRED[lot["legend"]]]))
                changed = True
        if changed:
            conn.execute("UPDATE mp_sessions SET lots=%s WHERE hour=%s", (json.dumps(lots, ensure_ascii=False), hour))
            conn.after.append(_sessions.drop)
    # 2) машины-легенды и постаменты
    cars = conn.execute("SELECT id, owner_id, legend, purchase_price FROM cars WHERE legend = ANY(%s) AND owner_id IS NOT NULL",
                        (old,)).fetchall()
    rows = conn.execute("SELECT player_id, legend, car_id FROM museum WHERE legend = ANY(%s)", (old,)).fetchall()
    if not cars and not rows:
        return
    fresh = [k for k in dict.fromkeys(list(E.RETIRED.values()) + [lg["key"] for lg in E.AUCTION_LEGENDS])]
    done = set()
    for r in [*({"pid": c["owner_id"], "legend": c["legend"], "car": c} for c in cars),
              *({"pid": m["player_id"], "legend": m["legend"], "car": None} for m in rows)]:
        pid, key = int(r["pid"]), r["legend"]
        if (pid, key) in done:
            continue
        done.add((pid, key))
        car = r["car"] or conn.execute("SELECT id, owner_id, legend, purchase_price FROM cars WHERE owner_id=%s AND legend=%s LIMIT 1",
                                       (pid, key)).fetchone()
        have = {x["legend"] for x in conn.execute("SELECT legend FROM museum WHERE player_id=%s", (pid,)).fetchall()}
        pref = [E.RETIRED[key]] + [k for k in fresh if k != E.RETIRED[key]]
        new = next((k for k in pref if k not in have), None)
        was = E.RETIRED_NAMES.get(key, key)
        conn.execute("DELETE FROM museum WHERE player_id=%s AND legend=%s", (pid, key))
        if new is None:
            if car:
                conn.execute("UPDATE cars SET legend=NULL WHERE id=%s", (car["id"],))
            M.add_notification(conn, pid, f"🏛️ {was} больше не экспонат музея — машина осталась в гараже, её можно продать")
            continue
        lg = E.LEGEND_BY_KEY[new]
        v = int(lg["value"])
        car_id = None
        if car:
            car_id = car["id"]
            conn.execute("""UPDATE cars SET name=%s, brand=%s, model=%s, year=%s, mileage=%s, body=%s, gearbox=%s, color=%s,
                                   color_hex=%s, price=%s, min_price=%s, market_price=%s, description=%s, legend=%s
                            WHERE id=%s""",
                         (lg["name"], lg["brand"], lg["model"], lg["year"], lg["mileage"], lg["body"],
                          "Механика" if lg["year"] < 2000 else "Автомат", lg["color"], lg["color_hex"], v, v, v,
                          "🏛️ " + lg["story"], new, car_id))
        conn.execute("INSERT INTO museum (player_id, legend, car_id, placed_at) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                     (pid, new, car_id, M.now()))
        comp = max(0, int((car or {}).get("purchase_price") or 0) - v)
        if comp:
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (comp, pid))
            M.log_transaction(conn, pid, "legend", f"Музей: компенсация за {was}", comp, car_id=car_id)
        M.add_notification(conn, pid, f"🏛️ {was} ушёл из коллекции музея. На его постаменте теперь {lg['name']}"
                                      + (f" и {rub(comp)} компенсации" if comp else ""))


def district_owner(conn, season, city, district):
    r = conn.execute("""SELECT player_id FROM season_points WHERE season=%s AND city=%s AND district=%s AND points >= %s
                        ORDER BY points DESC, player_id LIMIT 1""", (season, city, district, E.DISTRICT_MIN)).fetchone()
    return int(r["player_id"]) if r else None


_owned = live.Keep(60)          # сезон → хозяева районов (до войны районов)


def owned_districts(conn, season, pid=None):
    """Кто сейчас владеет районами: {(город, район): (игрок, очки)}."""
    out = M.remember(conn, _owned, season, lambda: {
        (r["city"], r["district"]): (int(r["player_id"]), int(r["points"])) for r in conn.execute("""
            SELECT DISTINCT ON (city, district) city, district, player_id, points
            FROM season_points WHERE season=%s AND points >= %s
            ORDER BY city, district, points DESC, player_id
        """, (season, E.DISTRICT_MIN)).fetchall()})
    if pid is None:
        return out
    return [k for k, v in out.items() if v[0] == pid]


def my_districts(conn, season, pid):
    """Районы игрока: в войне районов — всё, что держит его команда, раньше — его личные."""
    return M.war.team_districts(conn, pid) if season >= M.war.WAR_SEASON else owned_districts(conn, season, pid)


def city_full(conn, season, pid, owned, life=None):
    """Для достижения «Хозяева города». В войне районов засчитывается по итогам сезона."""
    if season >= M.war.WAR_SEASON:
        life = progress.counters(conn, pid)[0] if life is None else life
        return int(int(life.get("city_king", 0)) > 0)
    by_city = {}
    for city, _ in owned:
        by_city[city] = by_city.get(city, 0) + 1
    return int(any(n >= len(E.districts(c)) for c, n in by_city.items()))


def car_brief(conn, car_id, pid):
    if not car_id:
        return None
    c = conn.execute("""SELECT id, name, year, color, color_hex, brand, model, body, legend FROM cars
                        WHERE id=%s AND owner_id=%s AND status IN ('owned','listed')""", (car_id, pid)).fetchone()
    if not c:
        return None
    lg = E.LEGEND_BY_KEY.get(c["legend"] or "")
    return {**dict(c), "plate": (lg or {}).get("plate") or None}       # у легенды свой номер (ООМ 500)


def biz_view(er):
    per_day = (E.STO_DAY if er["sto"] else 0) + (E.SALON_DAY if er["salon"] else 0)
    ready = 0
    if per_day and er["biz_at"]:
        days = max(0.0, (M.game_now() - M.parse_datetime(er["biz_at"])).total_seconds() / 86400)
        ready = int(per_day * min(days, E.BIZ_CAP_DAYS))
    return {"sto": bool(er["sto"]), "salon": bool(er["salon"]), "per_day": per_day, "ready": ready,
            "cap": per_day * E.BIZ_CAP_DAYS, "sto_price": E.STO_PRICE, "salon_price": E.SALON_PRICE,
            "sto_day": E.STO_DAY, "salon_day": E.SALON_DAY}


def status_view(conn, pid, er, mus=None):
    h = E.HOUSES[E.HOUSE_IDX.get(er["house"], 0)]
    biz = int(bool(er["sto"])) + int(bool(er["salon"]))
    mus = museum_count(conn, pid) if mus is None else mus
    pts = E.prestige(er["house"], er["plate"], biz, mus)
    return {"house": h["key"], "house_icon": h["icon"], "house_title": h["title"], "house_n": E.HOUSE_IDX.get(h["key"], 0),
            "plate": er["plate"], "plate_tier": E.plate_tier(er["plate"]),
            "car": car_brief(conn, er["car_id"], pid), "prestige": pts, "prestige_title": E.prestige_title(pts),
            "title": er["title"], "museum": mus}


def story_values(conn, pid, er, mus=None):
    life, _ = progress.counters(conn, pid)
    ws = sum(1 for r in M.property_rows(conn, pid) if r["kind"] == "workshop")
    return {"debt": int(er["debt"]), "debt_total": int(er["debt_total"]), "slots": M.slots_for(conn, pid),
            "sold": int(life.get("sell", 0)), "repairs": int(life.get("repair", 0)), "workshops": int(ws),
            "sto": bool(er["sto"]), "salon": bool(er["salon"]), "museum": museum_count(conn, pid) if mus is None else mus}


def story_view(conn, pid, er, mus=None):
    v = story_values(conn, pid, er, mus)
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
    return brief_and_extra(conn, pid)[0]


def brief_and_extra(conn, pid):
    """Для главного меню (/api/state) — одним проходом: сюжет, статус, онлайн и значения для сложных достижений."""
    er = er_row(conn, pid)
    mus = museum_count(conn, pid)
    st = story_view(conn, pid, er, mus)
    s = status_view(conn, pid, er, mus)
    cur = st["current"]
    season = E.season_now()
    owned = my_districts(conn, season["n"], pid)
    bal = int(M.player_row(conn, pid)["balance"])
    info = {"chapter": st["chapter"], "chapter_title": cur["title"] if cur else "Империя построена",
            "chapter_icon": cur["icon"] if cur else "👑", "pct": st["pct"], "ready": bool(cur and cur["ready"]),
            "goal": (cur["goals"][0]["title"] if cur and cur["goals"] else ""),
            "debt": st["debt"], "debt_total": st["debt_total"], **s,
            "biz_ready": biz_view(er)["ready"], "online": online_count(conn),
            "season": season["n"], "season_days": days_left(season["end"]),
            "districts": len(owned), "war": M.war.brief(conn, pid),
            "mp_ticket": mp_brief(conn, pid), "new_legends": new_legends(conn, pid)}
    extra = {"@balance": bal, "@districts": len(owned),
             "@city_full": city_full(conn, season["n"], pid, owned),
             "@house": E.HOUSE_IDX.get(er["house"], 0), "@plate": E.plate_tier(er["plate"]), "@museum": mus}
    return info, extra


def need_free(er):
    if int(er["debt"]) > 0:
        raise HTTPException(400, f"🔒 Сначала верни долг Ашоту — осталось {rub(er['debt'])}")


# ---------------- хук продажи ----------------
def on_sale(conn, pid, car_id, price, profit):
    """После каждой продажи: сила району (или очки сезона) и рекорд прибыли. Возвращает, что показать про войну районов."""
    war = None
    try:
        with conn.transaction():
            if M.war.is_on():
                war = M.war.on_sale(conn, pid, price, profit)
            else:
                old_season_sale(conn, pid, car_id, price, profit)
            if profit and profit > 0:
                progress.track(conn, pid, "best_profit", int(profit), mode="max")
            er = er_row(conn, pid)
            if int(er["debt"]) > 0:
                M.add_notification(conn, pid, f"📞 Ашот: «Слышал, ты машину продал. Молодец! Только про долг не забывай — "
                                               f"осталось {rub(er['debt'])}». Вернуть можно в «Сюжете» на главном экране.")
    except M.psycopg.errors.DeadlockDetected:
        raise                     # сделку повторит retry_deadlock — очки не потеряются
    except Exception as error:
        print(f"[EMPIRE SALE HOOK] {type(error).__name__}: {error}")
        return None
    return war


def old_season_sale(conn, pid, car_id, price, profit):
    """Сезоны до войны районов: каждый сам за себя, очки — в город, где стояла машина."""
    car = conn.execute("SELECT city FROM cars WHERE id=%s", (car_id,)).fetchone()
    city = (car and car["city"]) or M.player_row(conn, pid)["home_city"] or "Москва"
    s = E.season_now()["n"]
    f = conn.execute("SELECT district FROM season_focus WHERE season=%s AND city=%s AND player_id=%s", (s, city, pid)).fetchone()
    district = f["district"] if f and f["district"] in E.districts(city) else E.default_district(city, car_id)
    before = district_owner(conn, s, city, district)
    conn.execute("""
        INSERT INTO season_points (season, city, district, player_id, points, sales, profit)
        VALUES (%s, %s, %s, %s, %s, 1, %s)
        ON CONFLICT (season, city, district, player_id) DO UPDATE
        SET points=season_points.points+EXCLUDED.points, sales=season_points.sales+1,
            profit=season_points.profit+EXCLUDED.profit
    """, (s, city, district, pid, E.sale_points(price, profit), max(0, int(profit or 0))))
    conn.after.append(lambda: _owned.drop(s))
    after = district_owner(conn, s, city, district)
    if after == pid and before != pid:
        me = player_rows(conn, [pid]).get(pid, {}).get("nick", "Игрок")
        M.add_notification(conn, pid, f"🏳️ Район {district} (г. {city}) теперь твой! Держи оборону до конца сезона")
        if before:
            M.add_notification(conn, before, f"⚔️ {me} отбил у тебя район {district} (г. {city}). "
                                              f"Продавай там — и забери его обратно")


# ---------------- сложные достижения ----------------
def ach_extra(conn, pid):
    try:
        er = er_row(conn, pid)
        bal = int(M.player_row(conn, pid)["balance"])
        season = E.season_now()["n"]
        owned = my_districts(conn, season, pid)
        return {"@balance": bal, "@districts": len(owned), "@city_full": city_full(conn, season, pid, owned),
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
        bal = M.player_row(conn, pid)["balance"]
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
        bal = int(M.player_row(conn, pid)["balance"])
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
        p = M.player_row(conn, pid)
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
        p = M.player_row(conn, pid)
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


def online_count(conn=None):
    return live.online_count()


_people = live.personal(300, 20_000)      # игрок → как он выглядит в таблицах: их смотрят все и постоянно


def player_rows(conn, ids):
    """Ник, уровень, жильё, номер, онлайн ли сейчас и корона «Топ перекуп города» за прошлый сезон."""
    ids = list({int(i) for i in ids if i is not None})
    load = lambda want: _player_rows(conn, want)
    got = (load(ids) if conn.wrote else _people.many(ids, load)) if ids else {}
    return {i: {**r, "online": live.is_online(i)} for i, r in got.items()}


def _player_rows(conn, ids):
    rows = conn.execute("""
        SELECT p.id, p.nickname, p.level, p.home_city, e.house, e.plate, e.title, w.city AS crown
        FROM players p
        LEFT JOIN player_empire e ON e.player_id=p.id
        LEFT JOIN LATERAL (SELECT city FROM season_winners
                           WHERE player_id=p.id AND season=%s AND rank=1 LIMIT 1) w ON true
        WHERE p.id = ANY(%s)
    """, (E.season_now()["n"] - 1, ids)).fetchall()
    out = {}
    for r in rows:
        h = E.HOUSES[E.HOUSE_IDX.get(r["house"] or "dorm", 0)]
        out[int(r["id"])] = {"pid": int(r["id"]), "nick": nick_of(r), "level": int(r["level"] or 1), "city": r["home_city"],
                             "house_icon": h["icon"], "plate": r["plate"], "title": r["title"],
                             "crown": r["crown"]}
    return out


@router.get("/api/museum")
def api_museum(pid: int = Query(default=0), x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    owner = pid or me
    with M.db() as conn:
        if not conn.execute("SELECT 1 FROM players WHERE id=%s", (owner,)).fetchone():
            raise HTTPException(404, "Игрок не найден")
        ensure_er(conn, owner)
        have = {r["legend"]: r for r in conn.execute("SELECT legend, placed_at FROM museum WHERE player_id=%s", (owner,)).fetchall()}
        slots = []
        for i in range(E.MUSEUM_SLOTS):
            lg = E.LEGENDS[i] if i < len(E.LEGENDS) else None
            got = bool(lg and lg["key"] in have)
            m3d = E.legend_model(lg["key"]) if got else None
            slots.append({"n": i + 1, "known": bool(lg), "have": got, "key": lg["key"] if got else None,
                          "name": lg["name"] if got else None, "story": lg.get("story") if got else None,
                          "year": lg["year"] if got else None, "color_hex": lg["color_hex"] if got else None,
                          "plate": lg.get("plate") if got else None, "value": lg["value"] if got else None,
                          "brand": lg["brand"] if got else None, "model": lg["model"] if got else None,
                          "body": lg["body"] if got else None, "mileage": lg["mileage"] if got else None,
                          "placed": (have[lg["key"]]["placed_at"] or "")[:10] if got else None,
                          "m3d": m3d, "restoring": got and not m3d,
                          "where": lg["where"] if lg else None,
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


class LegendSeenInput(BaseModel):
    key: str = ""


@router.post("/api/museum/seen")
def api_museum_seen(data: LegendSeenInput, x_telegram_init_data: str | None = Header(default=None)):
    """Праздник «Новая легенда!» показан: больше не всплывает."""
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        if data.key:
            conn.execute("UPDATE museum SET seen=TRUE WHERE player_id=%s AND legend=%s", (me, data.key))
        else:
            conn.execute("UPDATE museum SET seen=TRUE WHERE player_id=%s", (me,))
        return {"ok": True}


@router.post("/api/museum/like")
def api_museum_like(data: CarPickInput, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    owner = int(data.car_id or 0)   # тут car_id = id владельца музея
    if not owner or owner == me:
        raise HTTPException(400, "Свой музей лайкать нельзя 🙂")
    with M.db() as conn:
        gone = conn.execute("DELETE FROM museum_likes WHERE owner_id=%s AND player_id=%s RETURNING owner_id", (owner, me)).fetchone()
        if not gone:
            new = conn.execute("INSERT INTO museum_likes (owner_id, player_id, at) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING "
                               "RETURNING owner_id", (owner, me, M.now())).fetchone()
            if new:
                nick = player_rows(conn, [me]).get(me, {}).get("nick", "Игрок")
                M.add_notification(conn, owner, f"❤️ {nick} лайкнул твой музей")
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


_boards = live.Keep(60, 300)     # таблица → места всех игроков: считаем раз в минуту на всех, а не каждому заново


@router.get("/api/leaders")
def api_leaders(board: str = Query(default="profit"), scope: str = Query(default="all"), city: str = Query(default=""),
                x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    if board not in BOARDS:
        board = "profit"
    with M.db() as conn:
        ensure_er(conn, me)
        my_city = M.player_seen(conn, me)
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
        places = M.remember(conn, _boards, (board, season, city if scope == "city" else None), lambda: [
            (int(r["id"]), int(r["v"] or 0), int(r["v2"] or 0), int(r["rank"])) for r in conn.execute(f"""
                WITH b AS ({base}) SELECT id, v, v2, RANK() OVER (ORDER BY v DESC, v2 DESC) AS rank FROM b ORDER BY rank, id
            """, {"city": city, "season": season}).fetchall()])
        rows = [r for r in places if r[3] <= 50 or r[0] == me]
        info = player_rows(conn, [r[0] for r in rows])
        if season >= M.war.WAR_SEASON:
            dist_n = M.war.held_counts(conn, [r[0] for r in rows])
        else:
            dist_n = {}
            for (c, _), (p, _) in owned_districts(conn, season).items():
                if scope != "city" or c == city:
                    dist_n[p] = dist_n.get(p, 0) + 1
        out, mine = [], None
        for pid, value, v2, rank in rows:
            row = {**info.get(pid, {"pid": pid, "nick": "Игрок", "level": 1}), "rank": rank,
                   "value": value, "v2": v2, "me": pid == me, "districts": dist_n.get(pid, 0)}
            if pid == me:
                mine = row
            if row["rank"] <= 50:
                out.append(row)
        cities = [c for c in M.world.CITIES]
        return {"board": board, "scope": scope, "city": city, "rows": out, "me": mine, "boards": BOARDS,
                "cities": cities, "season": season, "ach_total": len(progress.ALL_ACHIEVEMENTS),
                "museum_total": E.MUSEUM_SLOTS, "online_now": online_count(conn)}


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
        owned = my_districts(conn, season, other)
        team = M.war.member(conn, other)
        sp = conn.execute("SELECT COALESCE(SUM(points),0) AS p FROM season_points WHERE season=%s AND player_id=%s",
                          (season, other)).fetchone()["p"]
        likes = int(conn.execute("SELECT COUNT(*) AS n FROM museum_likes WHERE owner_id=%s", (other,)).fetchone()["n"])
        pr = player_rows(conn, [other]).get(other, {})
        return {"pid": other, "me": other == me, "nick": nick_of(p), "level": int(p["level"] or 1),
                "online": bool(pr.get("online")), "crown": pr.get("crown"),
                "level_title": progress.level_title(int(p["level"] or 1)), "city": p["home_city"], "balance": int(p["balance"]),
                **st, "chapter": int(er["chapter"]), "chapter_title": next((c["title"] for c in E.CHAPTERS if c["n"] == int(er["chapter"])), "Империя"),
                "profit": int(prof["total"]), "deals": int(prof["deals"]), "best_deal": int(life.get("best_profit", 0)),
                "ach": len(ach), "ach_hard": sum(1 for a in ach if a.get("tier", 1) > 1), "ach_total": len(progress.ALL_ACHIEVEMENTS),
                "ach_icons": [a["icon"] for a in ach if a.get("tier", 1) > 1][:8],
                "districts": [{"city": c, "name": d} for c, d in owned], "season_points": int(sp), "likes": likes,
                "team": {"city": team["city"], "name": team["district"], "color": M.war.color_of(team["city"], team["district"])} if team else None}


# =====================================================================
# СЕЗОН И КАРТА РАЙОНОВ
# =====================================================================
class FocusInput(BaseModel):
    city: str
    district: str


_settled = None                 # для какого сезона уже точно знаем, что все прошлые закрыты


def season_settle(conn):
    """Раздаём награды прошедших сезонов (один раз, лениво)."""
    cur = E.season_now()["n"]
    if _settled == cur:
        return
    _settle_past(conn, cur)

    def done():
        global _settled
        _settled = cur
    conn.after.append(done)


def _settle_past(conn, cur):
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
            if int(t["pts"]) < E.SEASON_PRIZE_MIN:
                continue
            prize = E.SEASON_PRIZE.get(int(t["rk"]), 0)
            pid = int(t["player_id"])
            conn.execute("INSERT INTO season_winners (season, city, rank, player_id, points) VALUES (%s,%s,%s,%s,%s) "
                         "ON CONFLICT DO NOTHING", (s, t["city"], int(t["rk"]), pid, int(t["pts"])))
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (prize, pid))
            M.log_transaction(conn, pid, "season", f"Сезон {s}: топ-{t['rk']} г. {t['city']}", prize)
            if int(t["rk"]) == 1:
                progress.track(conn, pid, "season_wins")
            rank = int(t["rk"])
            label = "🥇 Топ перекуп" if rank == 1 else f"топ-{rank}"
            crown = " и корона 👑 рядом с ником на всю неделю" if rank == 1 else ""
            M.add_notification(conn, pid, f"🏁 Сезон {s} завершён: ты {label} г. {t['city']}! +{rub(prize)}{crown}")
            if rank == 1:
                # Победителю города — случайная легенда, которой у него ещё нет
                lg = grant_legend(conn, pid, source=f"Награда за сезон {s}")
                if not lg:
                    bonus = E.SEASON_LEGEND_FALLBACK
                    conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (bonus, pid))
                    M.log_transaction(conn, pid, "season", f"Сезон {s}: все легенды уже собраны — бонус", bonus)
                    M.add_notification(conn, pid, f"🏛️ Все легенды у тебя уже есть — вместо экспоната +{rub(bonus)}")
        if s >= M.war.WAR_SEASON:
            M.war.settle_season(conn, s)
            continue
        for (city, district), (pid, _) in owned_districts(conn, s).items():
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (E.DISTRICT_PRIZE, pid))
            M.log_transaction(conn, pid, "season", f"Сезон {s}: район {district} ({city})", E.DISTRICT_PRIZE)


def season_brief(conn, pid):
    s = E.season_now()
    owned = my_districts(conn, s["n"], pid)
    pts = conn.execute("SELECT COALESCE(SUM(points),0) AS p FROM season_points WHERE season=%s AND player_id=%s",
                       (s["n"], pid)).fetchone()["p"]
    return {"n": s["n"], "ends_at": s["end"].isoformat(), "days_left": days_left(s["end"]),
            "points": int(pts), "districts": len(owned)}


@router.get("/api/season")
def api_season(city: str = Query(default=""), x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        season_settle(conn)
        ensure_er(conn, me)
        p = M.player_seen(conn, me)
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
                "days_left": days_left(s["end"]), "city": city, "districts": out,
                "river": shapes["river"], "outline": shapes["outline"], "focus": focus["district"] if focus else None,
                "rewards": E.SEASON_REWARDS, "min_points": E.DISTRICT_MIN, "cities": cities,
                "top": [{**info.get(pp, {"nick": "Игрок"}), "points": v, "rank": i + 1, "me": pp == me} for i, (pp, v) in enumerate(ranking[:5])],
                "my_rank": my_rank, "my_points": city_top.get(me, 0), "online_now": online_count(conn),
                "sale_points": "10 очков за продажу + 1 за каждые 100 000 ₽ прибыли (до +40)",
                "prize_min": E.SEASON_PRIZE_MIN}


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
# ОНЛАЙН-ТОРГИ: каждый час — зал, как на обычном аукционе (подиум, кулисы, «раз… два… продано!»),
# но ставят только живые игроки. Вход по билету. Последняя машина — под покрывалом до удара молотка.
# Состояние торгов общее для всех (mp_sessions), каждый запрос «докручивает» его до текущей секунды.
# =====================================================================
class MpHourInput(BaseModel):
    hour: str


class MpBidInput(BaseModel):
    hour: str
    jump: int = 1


PADDLE_COLORS = ["#5b8def", "#3ccf7a", "#e04b6b", "#a66cf0", "#2bb6b0", "#d4a72c", "#e0703d", "#8a96a8"]


def mp_label(hour):
    return E.mp_start(hour).strftime("%H:00")


def mp_t(hour):
    """Секунды от начала торгов (до начала — отрицательные)."""
    return (utcnow() - E.mp_start(hour)).total_seconds()


def mp_hours():
    """Торги этого часа и следующего."""
    hour, start = E.mp_hour()
    return hour, (start + timedelta(hours=1)).strftime("%Y%m%d%H")


def mp_session(conn, hour, lock=False):
    q = "SELECT * FROM mp_sessions WHERE hour=%s" + (" FOR UPDATE" if lock else "")
    row = conn.execute(q, (hour,)).fetchone()
    if row:
        return row
    lots = E.mp_catalog(hour, M.CONDITION_FACTOR, M.DEFECTS, car_catalog.make_listing, auction.SEGMENTS, auction.SOURCES)
    conn.execute("INSERT INTO mp_sessions (hour, lots, state, created_at) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                 (hour, json.dumps(lots, ensure_ascii=False), json.dumps(E.mp_new_state()), M.now()))
    return conn.execute(q, (hour,)).fetchone()


# Зал опрашивают каждые полсекунды, а меняется он только от ставок и ударов молотка: между ними хватает памяти.
_sessions = live.Keep(7200, 100)      # час торгов → (лоты, ход торгов текстом)
_tickets = live.Keep(600, 100)        # час торгов → {игрок: табличка} в порядке покупки билетов
_open = {"hours": None}               # часы с билетами, где торги ещё не закрыты (None — после запуска не смотрели)


def mp_read(conn, hour):
    def load():
        row = mp_session(conn, hour)
        return json.loads(row["lots"]), row["state"]

    lots, state = M.remember(conn, _sessions, hour, load)
    return lots, json.loads(state)


def mp_tickets(conn, hour):
    return M.remember(conn, _tickets, hour, lambda: {int(r["player_id"]): int(r["paddle"]) for r in conn.execute(
        "SELECT player_id, paddle FROM mp_regs WHERE hour=%s ORDER BY created_at", (hour,)).fetchall()})


def mp_sync(conn, hour, skip_locked=False):
    """Торги на эту секунду. Если лот пора закрыть — закрываем под блокировкой и сохраняем."""
    lots, st = mp_read(conn, hour)
    t = mp_t(hour)
    if E.mp_advance(st, t) != "due":
        return lots, st, t
    conn.after.append(lambda: _sessions.drop(hour))
    row = conn.execute("SELECT * FROM mp_sessions WHERE hour=%s FOR UPDATE" + (" SKIP LOCKED" if skip_locked else ""),
                       (hour,)).fetchone()
    if not row:
        return lots, st, t                       # закрывает другой запрос
    st, t = json.loads(row["state"]), mp_t(hour)
    if E.mp_advance(st, t, lambda ls: mp_close(conn, hour, lots[ls["i"]], ls)):
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (json.dumps(st, ensure_ascii=False), hour))
    return lots, st, t


def mp_close(conn, hour, lot, ls):
    """Удар молотка. Деньги победителя уже заблокированы ставкой — отдаём ему машину."""
    if not ls["leader"]:
        ls["status"], ls["result"] = "unsold", {"winner": None, "price": None}
        return
    pid, price = int(ls["leader"]), int(ls["price"])
    p = M.player_row(conn, pid)
    city = p["home_city"] or p["city"] or "Москва"
    # Легенда, которой ещё нет в музее победителя, едет прямо на постамент (не в гараж).
    to_museum = bool(lot.get("legend")) and not conn.execute(
        "SELECT 1 FROM museum WHERE player_id=%s AND legend=%s", (pid, lot["legend"])).fetchone()
    car = conn.execute("""
        INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, seller_name, description,
                          hidden_defects, brand, model, body, gearbox, color, color_hex, city, owners, photos, tag,
                          market_price, purchase_price, known_defects, price_city, legend)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'Онлайн-торги',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'',%s,%s,'[]',%s,%s)
        RETURNING id
    """, (pid, lot["name"], lot["year"], lot["mileage"], lot["condition"], lot["value"], M.round_price(lot["value"] * 0.85, 5000),
          "owned",
          f"Куплен на онлайн-торгах ({lot['source'].lower()}). Продавался как есть, без осмотра.",
          json.dumps(lot["defects"], ensure_ascii=False), lot["brand"], lot["model"], lot["body"], lot["gearbox"],
          lot["color"], lot["color_hex"], city, lot["owners"], 8, lot["value"], price, city,
          lot["legend"] if to_museum else None)).fetchone()
    ls["status"], ls["result"], ls["car_id"] = "sold", {"winner": pid, "price": price}, car["id"]
    M.log_transaction(conn, pid, "buy", f"Онлайн-торги: {lot['name']}", -price, car_id=car["id"])
    progress.track(conn, pid, "buy")
    progress.track(conn, pid, "buy_price", price, mode="max")
    M.xp_reward(conn, pid, 80)
    what = f"«Тёмная лошадка» оказалась: {lot['name']}" if lot.get("hidden") else lot["name"]
    if to_museum:
        put_in_museum(conn, pid, lot["legend"], car["id"])
        M.add_notification(conn, pid, f"🌐 Онлайн-торги {mp_label(hour)}: лот твой! {what} за {rub(price)}. "
                                       f"🏛️ Легенда встала на постамент в музее и стоит в гараже, г. {city}")
    else:
        M.add_notification(conn, pid, f"🌐 Онлайн-торги {mp_label(hour)}: лот твой! {what} за {rub(price)}. "
                                       f"Машина уже в гараже, г. {city}")
    for other in {b[1] for b in ls["bids"]} - {pid}:
        M.add_notification(conn, int(other), f"🌐 Онлайн-торги {mp_label(hour)}: {what} ушёл другому игроку за {rub(price)}")


def mp_who(pid, me, regs, info, paddle):
    if pid is None:
        return None
    pid = int(pid)
    if pid == me:
        return {"id": "me", "me": True, "name": "Ты", "paddle": paddle, "color": "#ff9f32"}
    r = info.get(pid, {})
    return {"id": f"p{pid}", "pid": pid, "name": r.get("nick", "Игрок"), "paddle": regs.get(pid, 0),
            "color": PADDLE_COLORS[pid % len(PADDLE_COLORS)], "online": bool(r.get("online"))}


def mp_hall_view(conn, me, hour, lots, st, t, paddle):
    """Тот же формат, что у зала обычного аукциона — зал рисует один и тот же код."""
    regs = mp_tickets(conn, hour)
    ids = set(regs) | {b[1] for ls in st["lots"] for b in ls["bids"]} \
        | {ls["result"]["winner"] for ls in st["lots"] if ls.get("result") and ls["result"]["winner"]}
    info = player_rows(conn, ids)
    who = lambda p: mp_who(p, me, regs, info, paddle)
    out = []
    for ls in st["lots"]:
        lot = lots[ls["i"]]
        res = ls.get("result")
        item = {**E.mp_public(lot, reveal=ls["status"] in ("sold", "unsold")), "status": ls["status"], "price": ls["price"],
                "winner": who(res["winner"]) if res else None, "failed": False, "car_id": ls.get("car_id")}
        if item.get("hidden"):
            # под покрывалом — сама машина: зал берёт её модель по номеру лота, имени в ответе нет
            item["cover"] = f"/api/mp/cover?hour={hour}&i={ls['i']}"
        out.append(item)
    cur = E.mp_current(st)
    live_lot = None
    if cur:
        lot = lots[cur["i"]]
        live_lot = {"i": cur["i"], "status": cur["status"], "open": cur["open"], "deadline": cur["deadline"], "price": cur["price"],
                "leader": who(cur["leader"]), "n": len(cur["bids"]),
                "bids": [{"t": b[0], "who": who(b[1]), "price": b[2]} for b in cur["bids"][-12:]],
                "bidders": [who(p) for p in regs if p != me][:14],
                "next_price": E.mp_next_price(cur, lot, 1), "step": lot["step"]}
    row = M.player_seen(conn, me)
    return {"online": True, "status": "waiting" if t < 0 else ("done" if cur is None else "live"), "t": round(t, 2),
            "hour": hour, "city": "Онлайн-торги", "day": hour, "start_label": mp_label(hour), "paddle": paddle,
            "lots": out, "live": live_lot, "players": len(regs), "balance": int(row["balance"]),
            "cap": progress.price_cap(int(row["level"] or 1)),
            "counts": {"intro": E.MP_INTRO, "count": E.MP_COUNT, "after": E.MP_AFTER, "open": E.MP_OPEN},
            **M.game_clock_info()}


def mp_card(conn, me, hour):
    """Торги для приложения «Аукцион» → «Онлайн»: каталог, запись, что сейчас на подиуме."""
    lots, st, t = mp_sync(conn, hour)
    tickets = mp_tickets(conn, hour)
    cur = E.mp_current(st)
    phase = "waiting" if t < 0 else ("done" if cur is None else "live")
    won = {int(ls["result"]["winner"]) for ls in st["lots"] if ls.get("result") and ls["result"]["winner"]}
    names = player_rows(conn, won)
    out = []
    for ls in st["lots"]:
        closed = ls["status"] in ("sold", "unsold")
        item = {**E.mp_public(lots[ls["i"]], reveal=closed), "status": ls["status"] if t >= 0 else "wait"}
        if closed and ls["result"]["winner"]:
            w = int(ls["result"]["winner"])
            item.update(price=ls["price"], winner=names.get(w, {}).get("nick", "Игрок"), mine=w == me)
        out.append(item)
    return {"hour": hour, "label": mp_label(hour), "starts": E.mp_start(hour).isoformat(), "t": round(t, 1), "phase": phase,
            "lot_now": (cur["i"] + 1) if cur and phase == "live" else None, "registered": me in tickets,
            "paddle": tickets.get(me), "players": len(tickets), "lots": out}


def mp_tick(conn):
    """Фоновый воркер: закрыть лоты, даже если в зале никого нет (машина должна приехать к победителю) —
    и даже если сервер несколько часов спал, потому что никто не играл."""
    if _open["hours"] is None:
        since = (E.mp_hour()[1] - timedelta(days=2)).strftime("%Y%m%d%H")
        _open["hours"] = {r["hour"] for r in conn.execute("""
            SELECT hour, state FROM mp_sessions s WHERE hour >= %s AND EXISTS (SELECT 1 FROM mp_regs r WHERE r.hour=s.hour)
        """, (since,)).fetchall() if E.mp_current(json.loads(r["state"])) is not None}
    for hour in sorted(_open["hours"]):
        if mp_t(hour) >= 0 and E.mp_current(mp_sync(conn, hour, skip_locked=True)[1]) is None:
            conn.after.append(lambda h=hour: _open["hours"].discard(h))


def mp_brief(conn, pid):
    """Для главного меню: билет на ближайшие торги, которые ещё не закончились."""
    for hour in mp_hours():
        if pid in mp_tickets(conn, hour) and E.mp_current(mp_read(conn, hour)[1]) is not None:
            return mp_label(hour)
    return None


@router.get("/api/mp")
def api_mp(x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        ensure_er(conn, me)
        cur, nxt = mp_hours()
        bal = M.player_seen(conn, me)["balance"]
        return {"now": utcnow().isoformat(), "ticket": E.MP_TICKET, "sessions": [mp_card(conn, me, cur), mp_card(conn, me, nxt)],
                "balance": int(bal), "online": online_count(conn), "legend_chance": int(E.LEGEND_CHANCE * 100),
                "timing": {"intro": E.MP_INTRO, "open": E.MP_OPEN, "count": E.MP_COUNT, "after": E.MP_AFTER}}


@router.post("/api/mp/register")
def api_mp_register(data: MpHourInput, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        if data.hour not in mp_hours():
            raise HTTPException(400, "Запись на эти торги закрыта")
        lots, st, t = mp_sync(conn, data.hour)
        if E.mp_current(st) is None:
            raise HTTPException(400, "Эти торги уже закончились — бери билет на следующие")
        taken = {int(r["paddle"]) for r in conn.execute("SELECT paddle FROM mp_regs WHERE hour=%s", (data.hour,)).fetchall()}
        free = [n for n in range(3, 200) if n not in taken]
        paddle = random.Random(f"pad:{data.hour}:{me}").choice(free)
        M.charge(conn, me, E.MP_TICKET, f"Билет на онлайн-торги {mp_label(data.hour)}", kind="auction")
        if not conn.execute("INSERT INTO mp_regs (hour, player_id, paddle, created_at) VALUES (%s,%s,%s,%s) "
                            "ON CONFLICT DO NOTHING RETURNING paddle", (data.hour, me, paddle, M.now())).fetchone():
            raise HTTPException(400, "Билет на эти торги у тебя уже есть")
        conn.after.append(lambda: (_tickets.drop(data.hour), _open["hours"] is not None and _open["hours"].add(data.hour)))
        return {"ok": True, "paddle": paddle, "label": mp_label(data.hour),
                "message": f"🎟️ Билет на онлайн-торги {mp_label(data.hour)} куплен · табличка №{paddle}"}


@router.get("/api/mp/hall")
def api_mp_hall(hour: str = Query(default=""), x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        hour = hour or mp_hours()[0]
        paddle = mp_tickets(conn, hour).get(me)
        if not paddle:
            raise M.WorldError("no_ticket", f"Без билета в зал не пускают. Билет на онлайн-торги стоит {rub(E.MP_TICKET)} — "
                                            f"купить можно в приложении «Аукцион» → «Онлайн».")
        lots, st, t = mp_sync(conn, hour)
        return mp_hall_view(conn, me, hour, lots, st, t, paddle)


@router.get("/api/mp/cover")
def api_mp_cover(hour: str = Query(...), i: int = Query(...)):
    """3D-модель «тёмной лошадки» для покрывала в зале: только пока лот скрыт, без названия машины."""
    with M.db() as conn:
        if hour in mp_hours():
            lots = mp_read(conn, hour)[0]
        else:
            row = conn.execute("SELECT lots FROM mp_sessions WHERE hour=%s", (hour,)).fetchone()
            lots = json.loads(row["lots"]) if row else []
    if not (0 <= i < len(lots)) or not lots[i].get("hidden"):
        raise HTTPException(404, "Нет такого лота")
    lot = lots[i]
    path = os.path.join(STATIC_MODELS, E.game_model_file(lot.get("brand"), lot.get("model"), lot.get("legend")))
    return FileResponse(path, media_type="application/octet-stream", headers={"Cache-Control": "private, max-age=7200"})


@router.post("/api/mp/bid")
def api_mp_bid(data: MpBidInput, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        reg = conn.execute("SELECT paddle FROM mp_regs WHERE hour=%s AND player_id=%s", (data.hour, me)).fetchone()
        if not reg:
            raise HTTPException(403, "Без билета ставить нельзя")
        # сначала блокируем торги, потом трогаем балансы — так две ставки не сцепятся друг с другом
        row = mp_session(conn, data.hour, lock=True)
        lots, st, t = json.loads(row["lots"]), json.loads(row["state"]), mp_t(data.hour)
        E.mp_advance(st, t, lambda ls: mp_close(conn, data.hour, lots[ls["i"]], ls))
        ls = E.mp_current(st)
        if not ls or ls["status"] != "live":
            raise HTTPException(400, "Сейчас ставки не принимаются")
        if ls["leader"] == me:
            raise HTTPException(400, "Твоя ставка и так лидирует")
        lot = lots[ls["i"]]
        price = E.mp_next_price(ls, lot, data.jump)
        cap = progress.price_cap(M.player_level(conn, me))
        if cap is not None and price >= cap:
            raise HTTPException(403, f"🔒 Ставки от {M.money_text(cap)} ₽ откроются на {progress.level_for_price(price)} уровне")
        if M.garage_count(conn, me) >= M.slots_for(conn, me):
            raise HTTPException(403, "🅿️ В гаражах нет мест — выигранную машину некуда будет поставить")
        paid = conn.execute("UPDATE players SET balance=balance-%s WHERE id=%s AND balance>=%s RETURNING balance",
                            (price, me, price)).fetchone()
        if not paid:
            raise HTTPException(400, f"Не хватит денег: ставка {rub(price)} блокируется на счету, пока тебя не перебьют")
        if ls["leader"]:
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (int(ls["price"]), int(ls["leader"])))
            M.touch(conn, ls["leader"])
        E.mp_bid(st, t, me, price)
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (json.dumps(st, ensure_ascii=False), data.hour))
        conn.after.append(lambda: _sessions.drop(data.hour))
        return mp_hall_view(conn, me, data.hour, lots, st, t, int(reg["paddle"]))


@router.post("/api/mp/dev/restart")
def api_mp_dev_restart(delay: float = Query(default=5), skip: int = Query(default=0)):
    """Только для локальной проверки (без BOT_TOKEN): торги этого часа начинаются заново через delay секунд
    (skip — сколько первых лотов пропустить, чтобы сразу посмотреть «тёмную лошадку»)."""
    if M.BOT_TOKEN:
        raise HTTPException(404, "Not found")
    with M.db() as conn:
        hour = mp_hours()[0]
        mp_session(conn, hour, lock=True)
        st = E.mp_new_state()
        skip = max(0, min(E.MP_LOTS - 1, skip))
        for ls in st["lots"][:skip]:
            ls["status"], ls["result"] = "unsold", {"winner": None, "price": None}
        st["lots"][0]["open"] = None
        st["lots"][skip]["open"] = mp_t(hour) + delay + E.MP_INTRO
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (json.dumps(st), hour))
        conn.after.append(lambda: _sessions.drop(hour))
        return {"ok": True, "hour": hour, "opens_in": delay + E.MP_INTRO}
