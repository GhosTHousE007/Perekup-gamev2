"""Пути к легендам: у каждой машины музея есть свой способ её добыть.

На онлайн-торгах легенды выпадают как раньше, а здесь — для тех, кому не везёт под покрывалом. Легенда уже стоит
в музее — путь закрыт: «уже получена». Исключение — путь за друзей: награда будет в любом случае, просто другая.
"""
import json
import random
from datetime import timedelta

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from . import empire as E
from . import empire_routes as R
from . import live, telegram_admin, guard
from . import main as M

router = APIRouter()

GIVE_CARS, GIVE_MIN = 10, 100_000           # «Волга»: прибыль со скольких машин отдать и с какой суммы продажа считается
FIND_PRICE, FIND_LEVEL = 1_500_000, 8       # Mark II из старого гаража
FIND_VALUE, FIND_HOURS = 2_400_000, 10      # сколько он стоит целым и сколько игровых часов едет на эвакуаторе
FIND_DEFECTS = ["Проблемы с коробкой передач", "Подтекает масло из двигателя", "Стучит передняя подвеска",
                "Ржавчина на порогах", "Трещина на лобовом стекле", "Изношена резина"]
ENGINE_PRICE, ENGINE_CHANCE = 3_000_000, 0.5     # M5: сборка мотора и шанс редкой детали в битой машине
ENGINE = [("block", "🧱", "Блок цилиндров"), ("crank", "⚙️", "Коленвал"), ("head", "🔩", "Головка с распредвалами"),
          ("throttle", "🌬️", "Шесть дросселей"), ("ecu", "🧠", "Мозги Motronic")]
FRIENDS = 10
ALL_GOT_BONUS = E.SEASON_LEGEND_FALLBACK    # друзья собраны, а легенды уже все — деньгами

PATHS = [
    {"key": "detochkin", "icon": "🧒", "title": "Берегись перекупа",
     "text": "Хозяин этой «Волги» продавал чужие машины, а деньги отправлял детям. Продавай свои честно, а прибыль отдай: "
             f"{GIVE_CARS} машин — и она твоя."},
    {"key": "vladivostok", "icon": "🏚️", "title": "Находка в старом гараже",
     "text": "Дед из Калининграда двадцать лет не открывал гараж. Под слоем пыли стоит праворульный Mark II, приплывший когда-то на пароме. "
             "Не на ходу, зато целый. Забери, восстанови в своей мастерской, и он встанет в музей."},
    {"key": "oom500", "icon": "🧩", "title": "Сердце «пятёрки»",
     "text": "Целых моторов от той самой M5 почти не осталось, но по частям они ещё лежат в битых машинах. Восстанавливай битые, "
             "находи редкие детали и собери мотор заново."},
    {"key": "w140", "icon": "💼", "title": "Хозяин девяностых",
     "text": "До «шестисотого» надо дорасти. Он приезжает к тому, кто живёт в пентхаусе и ездит с номером, который знают на постах."},
    {"key": "smotra", "icon": "🤝", "title": "Своя тусовка",
     "text": f"Эту M5 узнавали по ночной Москве: за ней всегда ехала толпа своих. Позови {FRIENDS} друзей. Когда каждый купит в игре "
             "первую машину, она твоя."},
    {"key": "e38", "icon": "⚔️", "title": "Чей район",
     "text": "«Бумер» достаётся самому сильному: лучшему игроку команды, которая за неделю станет первой в стране в войне районов."},
    {"key": "supra", "icon": "🏁", "title": "Большие торги",
     "text": "Раз в неделю, в субботу в 20:00 по Москве, под покрывалом на онлайн-торгах стоит именно она."},
]
PATH = {p["key"]: p for p in PATHS}


def init_tables(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS legend_paths (
            player_id BIGINT NOT NULL, path TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', started_at TEXT, done_at TEXT,
            PRIMARY KEY (player_id, path)
        )""")
    M.add_column(conn, "cars", "quest", "TEXT")       # машина из пути к легенде: не продаётся и не занимает место в гараже
    if conn.execute("INSERT INTO app_settings (key, value) VALUES ('paths_told', '1') ON CONFLICT DO NOTHING RETURNING key").fetchone():
        tell_ready(conn)


def tell_ready(conn):
    """Один раз, при появлении путей: кто уже всё выполнил раньше — пусть об этом узнает."""
    for r in conn.execute("SELECT player_id FROM player_empire WHERE house='penthouse'").fetchall():
        on_status(conn, int(r["player_id"]))
    for r in conn.execute("""SELECT inviter_id FROM referrals WHERE rewarded_at IS NOT NULL
                             GROUP BY inviter_id HAVING COUNT(*) >= %s""", (FRIENDS,)).fetchall():
        tell_friends(conn, int(r["inviter_id"]))


# =====================================================================
# ЗАПИСИ
# =====================================================================
def rows_of(conn, pid):
    return {r["path"]: {**r, "data": json.loads(r["data"])} for r in
            conn.execute("SELECT path, data, started_at, done_at FROM legend_paths WHERE player_id=%s", (pid,)).fetchall()}


def save(conn, pid, key, data, done=False):
    conn.execute("""INSERT INTO legend_paths (player_id, path, data, started_at, done_at) VALUES (%s,%s,%s,%s,%s)
                    ON CONFLICT (player_id, path) DO UPDATE SET data=EXCLUDED.data, done_at=COALESCE(legend_paths.done_at, EXCLUDED.done_at)""",
                 (pid, key, json.dumps(data, ensure_ascii=False), M.now(), M.now() if done else None))


def owned(conn, pid):
    return {r["legend"] for r in conn.execute("SELECT legend FROM museum WHERE player_id=%s", (pid,)).fetchall()}


def grant(conn, pid, key, data):
    """Путь пройден: легенда в гараж и на постамент."""
    lg = R.grant_legend(conn, pid, key=key, source=f"Путь к легенде «{PATH[key]['title']}»")
    if not lg:
        raise HTTPException(400, "✅ Эта легенда уже получена")
    save(conn, pid, key, data, done=True)
    return lg


# =====================================================================
# ЧТО ВИДИТ ИГРОК
# =====================================================================
def line(text, value, goal, money=False):
    return {"text": text, "value": min(int(value), int(goal)), "goal": int(goal), "ok": value >= goal, "money": money}


def car_name(title):
    return title.split(": ", 1)[-1].removeprefix("отдал ")


def view_detochkin(conn, pid, me, row):
    data = row["data"] if row else {}
    given = data.get("done", [])
    out = {"lines": [line("Отдай прибыль детскому дому", len(given), GIVE_CARS)], "note": f"Считаются продажи с прибылью от {R.rub(GIVE_MIN)}"}
    if not row:
        return {**out, "button": {"act": "start", "label": "Взяться"}}
    sales = conn.execute("""SELECT id, title, profit FROM transactions
                            WHERE player_id=%s AND kind='sell' AND profit >= %s AND created_at >= %s AND NOT (id = ANY(%s))
                            ORDER BY id DESC LIMIT 6""", (pid, GIVE_MIN, row["started_at"], given)).fetchall()
    out["sales"] = [{"id": r["id"], "car": car_name(r["title"]), "profit": int(r["profit"])} for r in sales]
    if given:
        out["note"] = f"Детям отправлено {R.rub(data.get('sum', 0))}. " + out["note"]
    return out


def view_vladivostok(conn, pid, me, row):
    car = found_car(conn, pid) if row else None
    if not car:
        low = int(me["level"] or 1) < FIND_LEVEL and not me["legacy"]
        return {"lines": [], "note": "Поломок шесть: коробка, масло, подвеска, пороги, лобовое и резина",
                "button": {"act": "start", "label": f"Позвонить деду · {R.rub(FIND_PRICE)}", "cost": FIND_PRICE,
                           "need": f"🔒 С {FIND_LEVEL} уровня" if low else None}}
    left = len(M.parse_defects(car["hidden_defects"]))
    n = len(FIND_DEFECTS)
    out = {"lines": [line("Выкупи машину", 1, 1), line("Исправь поломки", n - left, n)]}
    if not M.car_arrived(car):
        out["note"] = f"🚛 Эвакуатор уже везёт её в г. {car['city']}"
    elif left:
        out["note"] = f"Машина стоит в г. {car['city']}. Пригони её в мастерскую и почини"
        out["button"] = {"act": "garage", "label": "🚗 В гараж"}
    else:
        out["button"] = {"act": "claim", "label": "🏛️ Выставить в музей"}
    return out


def view_oom500(conn, pid, me, row):
    have = (row["data"] if row else {}).get("parts", [])
    out = {"lines": [line("Найди детали мотора", len(have), len(ENGINE))],
           "parts": [{"icon": icon, "title": title, "have": key in have} for key, icon, title in ENGINE],
           "note": "Деталь может найтись в каждой битой машине, которую ты восстановишь целиком"}
    if len(have) >= len(ENGINE):
        out.update(note="Все детали на месте, осталось собрать",
                   button={"act": "claim", "label": f"🔧 Собрать мотор · {R.rub(ENGINE_PRICE)}", "cost": ENGINE_PRICE})
    return out


def w140_lines(er):
    top = E.HOUSE_IDX["penthouse"]
    return [line("Живи в пентхаусе", E.HOUSE_IDX.get(er["house"], 0), top), line("Сделай личным блатной номер", min(3, E.plate_tier(er["plate"])), 3)]


def view_w140(conn, pid, me, row):
    lines = w140_lines(R.er_row(conn, pid))
    ready = all(x["ok"] for x in lines)
    return {"lines": lines, "note": "Номер можно выбить на прессе, найти на машине или купить на рынке, а потом сделать личным",
            "button": {"act": "claim", "label": "🏛️ Забрать «Шестисотый»"} if ready else
                      {"act": "life", "label": "🏠 К жилью"} if not lines[0]["ok"] else {"act": "plates", "label": "🔢 К номерам"}}


def friends(conn, pid):
    return int(conn.execute("SELECT COUNT(*) AS n FROM referrals WHERE inviter_id=%s AND rewarded_at IS NOT NULL", (pid,)).fetchone()["n"])


def view_smotra(conn, pid, me, row):
    n, have = friends(conn, pid), "smotra" in me["have"]
    return {"lines": [line("Друзья, купившие машину", n, FRIENDS)],
            "note": ("Такая M5 у тебя уже есть, поэтому приедет другая легенда, которой ещё нет в музее" if have else
                     "За каждого друга, как и раньше, ещё и миллион на счёт"),
            "button": {"act": "claim", "label": "🎁 Забрать легенду"} if n >= FRIENDS else {"act": "invite", "label": "🤝 Позвать друзей"}}


_teams = live.Keep(60)


def view_e38(conn, pid, me, row):
    war = M.war
    if not war.is_on():
        return {"lines": [], "note": f"Первая война районов начнётся {war.war_start():%d.%m} в 00:00", "button": {"act": "war", "label": "⚔️ Районы"}}
    s = E.season_now()
    out = {"lines": [], "button": {"act": "war", "label": "⚔️ Районы"}}
    mine = war.own(conn, pid)["me"]
    if not mine:
        return {**out, "note": "Сначала выбери район: воюют командами"}
    teams = M.remember(conn, _teams, s["n"], lambda: [(r["city"], r["district"]) for r in conn.execute("""
        SELECT city, district FROM season_points WHERE season=%s GROUP BY city, district ORDER BY SUM(points) DESC, city, district""",
                                                                                                    (s["n"],)).fetchall()])
    team = (mine["city"], mine["district"])
    ranks = conn.execute("SELECT player_id FROM season_points WHERE season=%s AND city=%s AND district=%s ORDER BY points DESC, player_id",
                         (s["n"], *team)).fetchall()
    place = next((i + 1 for i, r in enumerate(ranks) if int(r["player_id"]) == pid), None)
    if team not in teams or not place:
        out["note"] = "Продай хотя бы одну машину, и ты в деле"
    else:
        out["note"] = (f"Сейчас твоя команда на {teams.index(team) + 1} месте в стране, а ты в ней на {place}-м. "
                       f"Итоги {s['end'] - timedelta(minutes=1):%d.%m} в полночь")
    return out


def next_big():
    return next(h for h in E.mp_halls(n=8 * len(E.MP_HALLS)) if E.mp_is_big(h))


def view_supra(conn, pid, me, row):
    return {"lines": [], "starts": E.mp_start(next_big()).isoformat(), "note": "Ставить можно с билетом, первый бесплатно",
            "button": {"act": "mp", "label": "🔨 К торгам"}}


VIEWS = {"detochkin": view_detochkin, "vladivostok": view_vladivostok, "oom500": view_oom500, "w140": view_w140, "smotra": view_smotra,
         "e38": view_e38, "supra": view_supra}


def paths_view(conn, pid):
    rows, have, me = rows_of(conn, pid), owned(conn, pid), dict(M.player_row(conn, pid))
    me["have"] = have
    out = []
    for p in PATHS:
        key, row = p["key"], rows.get(p["key"])
        base = {**p, "name": E.LEGEND_BY_KEY[key]["name"], "lines": []}
        if row and row["done_at"]:
            out.append({**base, "state": "done", "note": "✅ Путь пройден"})
        elif key in have and key != "smotra":
            out.append({**base, "state": "got", "note": "✅ Легенда уже получена"})
        else:
            v = VIEWS[key](conn, pid, me, row)
            ready = (v.get("button") or {}).get("act") == "claim"
            out.append({**base, "state": "ready" if ready else "run" if row or any(x["value"] for x in v["lines"]) else "open", **v})
    return out


@router.get("/api/paths")
def api_paths(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        R.ensure_er(conn, pid)
        paths = paths_view(conn, pid)
        return {"now": R.utcnow().isoformat(), "paths": paths, "closed": sum(p["state"] in ("done", "got") for p in paths), "total": len(paths),
                "balance": int(M.player_row(conn, pid)["balance"]), "chance": int(E.LEGEND_CHANCE * 100), "times": list(E.MP_HALLS), "prime": E.MP_PRIME}


# =====================================================================
# ДЕЙСТВИЯ
# =====================================================================
class PathInput(BaseModel):
    key: str


class GiveInput(BaseModel):
    id: int


def begin(conn, pid, key):
    """Одно действие за раз: пока держим строку игрока, вторую легенду за один путь не получить."""
    if key not in PATH:
        raise HTTPException(404, "Нет такого пути")
    conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
    row = rows_of(conn, pid).get(key)
    if row and row["done_at"]:
        raise HTTPException(400, "✅ Этот путь уже пройден")
    if key != "smotra" and key in owned(conn, pid):
        raise HTTPException(400, "✅ Легенда уже получена")
    return row


def done(conn, pid, lg):
    return {"ok": True, "legend": lg["key"], "slot": R.legend_slot(lg["key"]), "message": f"🏛️ {lg['name']} — твоя! Она в гараже и на постаменте в музее"}


@router.post("/api/paths/start")
def api_path_start(data: PathInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        if begin(conn, pid, data.key):
            raise HTTPException(400, "Ты уже взялся за это")
        if data.key == "detochkin":
            save(conn, pid, data.key, {"done": [], "sum": 0})
            return {"ok": True, "message": "🧒 Договорились. Продай машину с прибылью, вернись сюда и отдай её детям"}
        if data.key == "vladivostok":
            return start_find(conn, pid)
        raise HTTPException(400, "Здесь ничего начинать не нужно")


@router.post("/api/paths/give")
def api_path_give(data: GiveInput, x_telegram_init_data: str | None = Header(default=None)):
    """Отдать детскому дому прибыль с одной проданной машины."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        row = begin(conn, pid, "detochkin")
        if not row:
            raise HTTPException(400, "Сначала возьмись за это дело")
        given = row["data"].get("done", [])
        sale = conn.execute("""SELECT id, title, profit FROM transactions
                               WHERE id=%s AND player_id=%s AND kind='sell' AND profit >= %s AND created_at >= %s""",
                            (data.id, pid, GIVE_MIN, row["started_at"])).fetchone()
        if not sale or sale["id"] in given:
            raise HTTPException(400, "Эту продажу уже не отдать")
        profit = int(sale["profit"])
        M.charge(conn, pid, profit, f"Детскому дому: прибыль с {car_name(sale['title'])}", kind="legend")
        new = {"done": given + [sale["id"]], "sum": int(row["data"].get("sum", 0)) + profit}
        if len(new["done"]) >= GIVE_CARS:
            return done(conn, pid, grant(conn, pid, "detochkin", new))
        save(conn, pid, "detochkin", new)
        return {"ok": True, "message": f"🧒 {R.rub(profit)} уехали детям. Ещё {GIVE_CARS - len(new['done'])}, и «Волга» твоя"}


@router.post("/api/paths/claim")
def api_path_claim(data: PathInput, x_telegram_init_data: str | None = Header(default=None)):
    pid, key = M.player_id_from_header(x_telegram_init_data), data.key
    with M.db() as conn:
        row = begin(conn, pid, key)
        if key == "vladivostok":
            return finish_find(conn, pid)
        if key == "oom500":
            parts = (row["data"] if row else {}).get("parts", [])
            if len(parts) < len(ENGINE):
                raise HTTPException(400, f"Деталей пока {len(parts)} из {len(ENGINE)}")
            M.charge(conn, pid, ENGINE_PRICE, "Сборка мотора M5", kind="legend")
            return done(conn, pid, grant(conn, pid, key, row["data"]))
        if key == "w140":
            missing = [x["text"].lower() for x in w140_lines(R.er_row(conn, pid)) if not x["ok"]]
            if missing:
                raise HTTPException(400, "Ещё не всё: " + ", ".join(missing))
            return done(conn, pid, grant(conn, pid, key, {}))
        if key == "smotra":
            return claim_friends(conn, pid)
        raise HTTPException(400, "Эту легенду так не забрать")


def claim_friends(conn, pid):
    n = friends(conn, pid)
    if n < FRIENDS:
        raise HTTPException(400, f"Друзей, купивших машину, пока {n} из {FRIENDS}")
    source = f"Путь к легенде «{PATH['smotra']['title']}»"
    lg = R.grant_legend(conn, pid, key="smotra", source=source) or R.grant_legend(conn, pid, source=source)
    save(conn, pid, "smotra", {"legend": lg["key"] if lg else None}, done=True)
    if lg:
        return done(conn, pid, lg)
    conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (ALL_GOT_BONUS, pid))
    M.log_transaction(conn, pid, "legend", f"{source}: все легенды уже собраны", ALL_GOT_BONUS)
    return {"ok": True, "message": f"🏛️ Все легенды у тебя уже есть, поэтому вместо машины +{R.rub(ALL_GOT_BONUS)}"}


# ---------------- Mark II из старого гаража ----------------
def found_car(conn, pid):
    return conn.execute("SELECT * FROM cars WHERE owner_id=%s AND quest='vladivostok' AND status IN ('owned','listed') LIMIT 1", (pid,)).fetchone()


def start_find(conn, pid):
    p = M.player_row(conn, pid)
    if not p["home_city"]:
        raise HTTPException(400, "Сначала выбери свой город на карте")
    if M.feature_level(conn, pid) < FIND_LEVEL:
        raise HTTPException(403, f"🔒 Дед отдаст машину тому, кто умеет чинить: приходи с {FIND_LEVEL} уровня")
    M.charge(conn, pid, FIND_PRICE, "Mark II из старого гаража", kind="legend")
    city, defects, now_ = p["home_city"], json.dumps(FIND_DEFECTS, ensure_ascii=False), M.game_now()
    car = conn.execute("""
        INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, seller_name, description, hidden_defects,
                          brand, model, body, gearbox, color, color_hex, city, owners, photos, tag, market_price, purchase_price,
                          known_defects, price_city, quest, arrive_at, tow_from, tow_depart, tow_kind)
        VALUES (%s,'Toyota Mark II JZX100',1998,230000,'Уставшее',%s,%s,'owned','Дед из Калининграда',
                'Двадцать лет простоял в гараже. Кузов целый, остальное перебрать.',%s,'Toyota','Mark II JZX100','sedan','Автомат',
                'Белый','#e9ecef',%s,1,8,'',%s,%s,%s,%s,'vladivostok',%s,'Калининград',%s,'single')
        RETURNING id""", (pid, FIND_VALUE, FIND_VALUE, defects, city, FIND_VALUE, FIND_PRICE, defects, city,
                          now_ + timedelta(hours=FIND_HOURS), now_)).fetchone()
    save(conn, pid, "vladivostok", {"car": car["id"]})
    M.add_notification(conn, pid, f"🏚️ Дед согласился: Mark II едет на эвакуаторе в г. {city}. Почини все {len(FIND_DEFECTS)} поломок "
                                  f"в своей мастерской и выставь её в музей")
    return {"ok": True, "message": f"🏚️ Mark II твой! Эвакуатор привезёт его в г. {city} через {FIND_HOURS} игровых часов"}


def finish_find(conn, pid):
    car = found_car(conn, pid)
    if not car:
        raise HTTPException(400, "Сначала забери машину у деда")
    left = len(M.parse_defects(car["hidden_defects"]))
    if left:
        raise HTTPException(400, f"Машина ещё не готова: осталось поломок — {left}")
    lg = E.LEGEND_BY_KEY["vladivostok"]
    v = int(lg["value"])
    conn.execute("""UPDATE cars SET name=%s, model=%s, year=%s, mileage=%s, condition='Отличное', color=%s, color_hex=%s, price=%s, min_price=%s,
                           market_price=%s, description=%s, body_work=NULL, tag='legend', legend=%s, quest=NULL WHERE id=%s""",
                 (lg["name"], lg["model"], lg["year"], lg["mileage"], lg["color"], lg["color_hex"], v, v, v, "🏛️ " + lg["story"], lg["key"], car["id"]))
    M.log_transaction(conn, pid, "legend", f"Путь к легенде «{PATH['vladivostok']['title']}»: {lg['name']}", 0, car_id=car["id"])
    R.put_in_museum(conn, pid, lg["key"], car["id"])
    save(conn, pid, "vladivostok", {"car": car["id"]}, done=True)
    return done(conn, pid, lg)


# =====================================================================
# СОБЫТИЯ В ИГРЕ: сделал шаг на пути — скажем об этом сразу
# =====================================================================
WHERE = "Музей → Пути к легендам"


def on_legend(conn, pid, key):
    """Легенда встала на постамент. Если её же восстанавливали из старого гаража — та машина становится обычной."""
    if conn.execute("UPDATE cars SET quest=NULL WHERE owner_id=%s AND quest=%s RETURNING id", (pid, key)).fetchone():
        M.add_notification(conn, pid, "🏚️ Такая легенда у тебя уже есть, поэтому машину из старого гаража теперь можно продать")


def on_wreck(conn, pid, car):
    """Битую машину восстановили целиком: в ней могла найтись деталь редкого мотора. Возвращает, что показать."""
    if "oom500" in owned(conn, pid):
        return ""
    row = rows_of(conn, pid).get("oom500")
    data = row["data"] if row else {"parts": [], "miss": 0}
    left = [p for p in ENGINE if p[0] not in data["parts"]]
    if not left or (row and row["done_at"]):
        return ""
    if not data["miss"] and random.random() >= ENGINE_CHANCE:
        save(conn, pid, "oom500", {**data, "miss": 1})
        return "Редких деталей в ней не нашлось, в следующей битой точно будет"
    key, icon, title = random.choice(left)
    data = {"parts": data["parts"] + [key], "miss": 0}
    save(conn, pid, "oom500", data)
    n = len(data["parts"])
    M.add_notification(conn, pid, f"🧩 В {car['name']} нашлась деталь мотора той самой M5: {title.lower()}. Собрано {n} из {len(ENGINE)}. "
                                  + (f"Пора собирать мотор: {WHERE}" if n == len(ENGINE) else f"Что это: {WHERE}"))
    return f"🧩 Редкая деталь: {title.lower()} ({n} из {len(ENGINE)})"


def on_repair(conn, pid, car_id):
    """У машины не осталось поломок."""
    if conn.execute("SELECT 1 FROM cars WHERE id=%s AND quest='vladivostok'", (car_id,)).fetchone():
        M.add_notification(conn, pid, f"🏚️ Mark II из старого гаража как новый. Выставляй его в музей: {WHERE}")
        return "Готово, выставляй её в музей"
    return ""


def on_status(conn, pid):
    """Переехал или сменил номер: не хватает ли теперь до «Шестисотого» ничего."""
    if "w140" in owned(conn, pid) or not all(x["ok"] for x in w140_lines(R.er_row(conn, pid))):
        return ""
    M.add_notification(conn, pid, f"💼 Пентхаус и блатной номер есть — «Шестисотый» ждёт тебя: {WHERE}")
    return " «Шестисотый» ждёт в музее!"


def tell_friends(conn, pid):
    M.add_notification(conn, pid, f"🤝 {FRIENDS} друзей уже в деле — забирай легенду: {WHERE}")


def on_friend(conn, pid):
    """Засчитан ещё один друг."""
    if friends(conn, pid) == FRIENDS:
        tell_friends(conn, pid)
        text = f"🤝 <b>{FRIENDS} друзей купили в игре первую машину</b>\n\nЗа это тебе положена легенда. Забери её: {WHERE}."
        conn.after.append(lambda: telegram_admin.notify_user_threadsafe(guard.LOOP, pid, text))


def on_season(conn, season, team):
    """Итоги войны районов: «Бумер» — лучшему игроку сильнейшей команды страны, у кого его ещё нет."""
    if not team:
        return None
    for i, r in enumerate(conn.execute("""SELECT player_id FROM season_points WHERE season=%s AND city=%s AND district=%s AND points >= %s
                                          ORDER BY points DESC, player_id""",
                                       (season, team["city"], team["district"], M.war.PRIZE_MIN)).fetchall()):
        pid = int(r["player_id"])
        lg = R.grant_legend(conn, pid, key="e38", source=f"Война районов, сезон {season}")
        if lg:
            save(conn, pid, "e38", {"season": season}, done=True)
            M.add_notification(conn, pid, f"⚔️ Команда «{team['district']}» — первая в стране, и ты в ней "
                                          + ("лучший" if not i else "лучший из тех, у кого «Бумера» ещё не было") + ". Он твой!")
            return pid
        M.add_notification(conn, pid, f"⚔️ Ты среди лучших в команде «{team['district']}», первой в стране. «Бумер» у тебя уже есть: "
                                      "легенда уже получена, и он уходит следующему в команде")
    return None
