"""Админ-команды владельца игры (вызываются из Telegram-бота, только для ADMIN_ID).

Здесь только работа с базой: бот сам решает, кто админ, и форматирует ответы.
"""
import re
from datetime import datetime, timedelta, timezone

from . import main as M
from . import empire as E
from . import empire_routes as R

_UNITS = {"к": 1_000, "k": 1_000, "тыс": 1_000, "т": 1_000,
          "м": 1_000_000, "m": 1_000_000, "млн": 1_000_000, "kk": 1_000_000, "кк": 1_000_000,
          "млрд": 1_000_000_000, "b": 1_000_000_000, "ккк": 1_000_000_000, "kkk": 1_000_000_000}


def parse_amount(text):
    """«1млрд», «500к», «2.5м», «-100 000», «1kk» → число. None, если не похоже на сумму."""
    s = str(text or "").strip().lower().replace(" ", "").replace("\u00a0", "").replace("_", "").replace("₽", "")
    m = re.fullmatch(r"([+-]?)(\d+(?:[.,]\d+)?)([a-zа-яё]*)", s)
    if not m:
        return None
    sign, num, unit = m.groups()
    if unit and unit not in _UNITS:
        return None
    value = float(num.replace(",", ".")) * _UNITS.get(unit, 1)
    value = int(round(value))
    return -value if sign == "-" else value


def find_player(conn, query):
    """По Telegram ID или нику (точно, иначе по части ника — если найден ровно один)."""
    q = str(query or "").strip().lstrip("@")
    if not q:
        return None, "Укажи ID или ник игрока"
    if q.isdigit():
        row = conn.execute("SELECT * FROM players WHERE id=%s", (int(q),)).fetchone()
        return (row, None) if row else (None, f"Игрок с ID {q} не найден")
    rows = conn.execute("SELECT * FROM players WHERE LOWER(nickname)=LOWER(%s) LIMIT 2", (q,)).fetchall()
    if len(rows) == 1:
        return rows[0], None
    rows = conn.execute("SELECT * FROM players WHERE nickname ILIKE %s ORDER BY id LIMIT 6", (f"%{q}%",)).fetchall()
    if len(rows) == 1:
        return rows[0], None
    if not rows:
        return None, f"Игрок «{q}» не найден"
    names = ", ".join(f"{r['nickname']} ({r['id']})" for r in rows[:5])
    return None, f"Нашлось несколько: {names}. Уточни ID"


def stats():
    with M.db() as conn:
        one = lambda sql, *a: conn.execute(sql, a).fetchone()["n"]
        day = datetime.now(timezone.utc) - timedelta(days=1)
        return {
            "players": int(one("SELECT COUNT(*) AS n FROM players")),
            "named": int(one("SELECT COUNT(*) AS n FROM players WHERE nickname IS NOT NULL")),
            "new_day": int(one("SELECT COUNT(*) AS n FROM players WHERE joined_at > %s", day)),
            "online": R.online_count(conn),
            "active_day": int(one("SELECT COUNT(*) AS n FROM player_activity WHERE processed_at > %s", day)),
            "buys_day": int(one("SELECT COUNT(*) AS n FROM transactions WHERE kind='buy' AND created_at > %s", day.isoformat())),
            "sells_day": int(one("SELECT COUNT(*) AS n FROM transactions WHERE kind='sell' AND created_at > %s", day.isoformat())),
            "money": int(one("SELECT COALESCE(SUM(balance),0) AS n FROM players")),
            "banned": int(one("SELECT COUNT(*) AS n FROM players WHERE banned IS NOT NULL")),
            "top": [dict(r) for r in conn.execute(
                "SELECT id, nickname, balance, level FROM players ORDER BY balance DESC LIMIT 5").fetchall()],
        }


def player_info(query):
    with M.db() as conn:
        p, err = find_player(conn, query)
        if not p:
            return None, err
        pid = int(p["id"])
        cars = conn.execute("""SELECT COUNT(*) FILTER (WHERE status IN ('owned','listed')) AS garage,
                                      COUNT(*) FILTER (WHERE status='listed') AS listed
                               FROM cars WHERE owner_id=%s""", (pid,)).fetchone()
        act = conn.execute("SELECT processed_at, online_until FROM player_activity WHERE player_id=%s", (pid,)).fetchone()
        deals = conn.execute("SELECT COUNT(*) AS n, COALESCE(SUM(profit),0) AS p FROM transactions "
                             "WHERE player_id=%s AND kind='sell'", (pid,)).fetchone()
        er = conn.execute("SELECT * FROM player_empire WHERE player_id=%s", (pid,)).fetchone()
        return {
            "id": pid, "nick": p.get("nickname"), "level": int(p.get("level") or 1), "balance": int(p["balance"]),
            "city": p.get("city") or p.get("home_city"), "home": p.get("home_city"),
            "garage": int(cars["garage"] or 0), "listed": int(cars["listed"] or 0),
            "deals": int(deals["n"] or 0), "profit": int(deals["p"] or 0),
            "museum": R.museum_count(conn, pid),
            "debt": int(er["debt"]) if er and er.get("debt") is not None else None,
            "seen": act["processed_at"] if act else None,
            "online": bool(act and act.get("online_until") and act["online_until"] > datetime.now(timezone.utc)),
            "banned": p.get("banned"), "joined": p.get("joined_at"),
        }, None


def give_money(query, amount, note=None):
    with M.db() as conn:
        p, err = find_player(conn, query)
        if not p:
            return None, err
        pid = int(p["id"])
        if amount < 0 and int(p["balance"]) + amount < 0:
            amount = -int(p["balance"])          # в минус не уводим
        row = conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s RETURNING balance", (amount, pid)).fetchone()
        title = note or ("Подарок от администрации" if amount >= 0 else "Списание администрацией")
        M.log_transaction(conn, pid, "admin", title, amount)
        sign = "+" if amount >= 0 else "−"
        M.add_notification(conn, pid, f"{'🎁' if amount >= 0 else '💸'} {title}: {sign}{M.money_text(abs(amount))} ₽")
        return {"id": pid, "nick": p.get("nickname"), "amount": amount, "balance": int(row["balance"])}, None


def give_legend(query, key=None):
    with M.db() as conn:
        p, err = find_player(conn, query)
        if not p:
            return None, err
        if key and key not in E.LEGEND_BY_KEY:
            return None, "Нет такой легенды. Список: /legends"
        lg = R.grant_legend(conn, int(p["id"]), key=key, source="Подарок от администрации")
        if not lg:
            return None, "У игрока уже есть эта легенда" if key else "У игрока уже есть все легенды"
        return {"id": int(p["id"]), "nick": p.get("nickname"), "legend": lg["name"]}, None


ELEC_KEYS = {"leak": "Садится аккумулятор", "charge": "Не заряжает генератор", "ground": "Плохая масса",
             "fuse": "Сгорел предохранитель", "nostart": "Не заводится"}


def give_elec_car(query, keys=()):
    """Тестовая машина с неисправностями электрики — в гараж родного города."""
    import json
    defects = [ELEC_KEYS[k] for k in keys if k in ELEC_KEYS] or list(ELEC_KEYS.values())[:2]
    with M.db() as conn:
        p, err = find_player(conn, query)
        if not p:
            return None, err
        pid = int(p["id"])
        city = p.get("home_city") or p.get("city") or "Москва"
        car = conn.execute("""
            INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status, seller_name,
                              description, hidden_defects, known_defects, body, gearbox, color, color_hex, city, owners, photos,
                              market_price, purchase_price, price_city)
            VALUES (%s, 'BMW 525i', 'BMW', '525i', 1993, 287000, 'Среднее', 350000, 300000, 'owned', 'Администрация',
                    'Тестовая машина для прозвонки', %s, %s, 'sedan', 'Механика', 'Тёмно-синий', '#2f4f8f', %s, 3, 6,
                    350000, 0, %s)
            RETURNING id
        """, (pid, json.dumps(defects, ensure_ascii=False), json.dumps(defects, ensure_ascii=False), city, city)).fetchone()
        M.add_notification(conn, pid, f"🎁 В гараже ({city}) тестовая BMW 525i: {', '.join(d.lower() for d in defects)}")
        return {"id": pid, "nick": p.get("nickname"), "car": car["id"], "defects": defects, "city": city}, None


def set_ban(query, reason):
    """reason=None — разбан."""
    with M.db() as conn:
        p, err = find_player(conn, query)
        if not p:
            return None, err
        pid = int(p["id"])
        conn.execute("UPDATE players SET banned=%s WHERE id=%s", (reason, pid))
        if reason is None:
            M.BANNED.pop(pid, None)
        else:
            M.BANNED[pid] = reason
        return {"id": pid, "nick": p.get("nickname")}, None


def notify(query, text):
    with M.db() as conn:
        p, err = find_player(conn, query)
        if not p:
            return None, err
        M.add_notification(conn, int(p["id"]), f"✉️ Администрация: {text}")
        return {"id": int(p["id"]), "nick": p.get("nickname")}, None


def notify_all(text):
    with M.db() as conn:
        n = conn.execute("""INSERT INTO notifications (player_id, message, created_at, is_read)
                            SELECT id, %s, %s, 0 FROM players WHERE banned IS NULL RETURNING id""",
                         (f"📢 {text}", M.now())).fetchall()
        return len(n)


def legends():
    return [(lg["key"], lg["name"], lg["where"]) for lg in E.LEGENDS]
