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


def peak(conn, days_ago=0):
    """Максимум игроков сразу за день по Москве: «14 (в 22:05)»."""
    day = datetime.now(_MSK) - timedelta(days=days_ago)
    row = conn.execute("SELECT value FROM app_settings WHERE key=%s", (f"online_peak:{day:%Y-%m-%d}",)).fetchone()
    return "{} (в {})".format(*row["value"].split()) if row else "нет данных"


def stats():
    M.save_presence()                     # максимум за сегодня — вместе с последней минутой
    with M.db() as conn:
        one = lambda sql, *a: conn.execute(sql, a).fetchone()["n"]
        day = datetime.now(timezone.utc) - timedelta(days=1)
        return {
            "players": int(one("SELECT COUNT(*) AS n FROM players")),
            "named": int(one("SELECT COUNT(*) AS n FROM players WHERE nickname IS NOT NULL")),
            "new_day": int(one("SELECT COUNT(*) AS n FROM players WHERE joined_at > %s", day)),
            "online": R.online_count(conn),
            "peak": peak(conn), "peak_yesterday": peak(conn, 1),
            "bot": int(one("""SELECT COUNT(*) AS n FROM players p LEFT JOIN bot_state b ON b.player_id=p.id
                              WHERE p.banned IS NULL AND b.dead_at IS NULL AND b.muted IS NOT TRUE""")),
            "torgi": M.torgi.day_text(M.torgi.day_people(conn), M.torgi.day_people(conn, 1)),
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
        act = conn.execute("SELECT processed_at FROM player_activity WHERE player_id=%s", (pid,)).fetchone()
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
            "online": M.live.is_online(pid),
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
        M.touch(conn, pid)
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
        conn.after.append(M.live.forget_all)          # у всех обновится счётчик уведомлений
        return len(n)


def legends():
    return [(lg["key"], lg["name"], lg["where"]) for lg in E.LEGENDS]


# ---------------- РЕКЛАМНЫЕ МЕТКИ И ПРИГЛАШЕНИЯ (/src, /refs) ----------------
_MSK = timezone(timedelta(hours=3))


def sources_report(args=""):
    """/src — все метки; /src имя — ссылка для поста; /src имя 1500 — записать, сколько заплатили за пост."""
    import html
    parts = (args or "").split()
    if parts:
        name = M.source_name(parts[0])
        if not name:
            return None, "Имя метки — латиница, цифры, _ или -, до 40 символов. Например: /src avto1"
        cost = None
        if len(parts) > 1:
            cost = parse_amount(parts[1])
            if cost is None or cost < 0:
                return None, "Цена поста — число в рублях. Например: /src avto1 1500"
        with M.db() as conn:
            if cost is None:
                conn.execute("INSERT INTO ad_sources (name) VALUES (%s) ON CONFLICT (name) DO NOTHING", (name,))
            else:
                conn.execute("""INSERT INTO ad_sources (name, cost) VALUES (%s, %s)
                                ON CONFLICT (name) DO UPDATE SET cost = EXCLUDED.cost""", (name, cost))
            rows = M.source_rows(conn, name)
        text = (f"📣 <b>{html.escape(name)}</b>\n\n"
                f"Ссылка для поста (нажми, чтобы скопировать):\n<code>{M.source_link(name)}</code>\n\n"
                + (M.source_line(rows[0]) if rows else "Пока никто не пришёл"))
        if "adsgram" in name:
            text += ("\n\nЕсли AdsGram просит макросы — ставь их после двойного подчёркивания:\n"
                     f"<code>{M.source_link(name)}__{{campaign_id}}_{{click_id}}</code>")
        if cost is not None:
            text += f"\n\n✅ Записал цену поста: {M.money_text(cost)} ₽"
        elif not (rows and rows[0]["cost"]):
            text += f"\n\nКогда оплатишь пост, запиши цену: /src {html.escape(name)} 1500"
        return text, None

    with M.db() as conn:
        rows = M.source_rows(conn)
        week = conn.execute("""
            SELECT (SELECT COUNT(*) FROM players WHERE joined_at > now() - interval '7 days') AS new,
                   (SELECT COUNT(*) FROM player_sources s JOIN players p ON p.id = s.player_id
                     WHERE s.created_at > now() - interval '7 days') AS ads,
                   (SELECT COUNT(*) FROM referrals r JOIN players p ON p.id = r.invited_id
                     WHERE r.created_at::timestamptz > now() - interval '7 days') AS refs
        """).fetchone()
    lines = ["📣 <b>Рекламные ссылки</b>"]
    if not rows:
        lines.append("\nПока ни одной. Создай ссылку для поста: /src <code>имя</code> — например /src avto1")
    for r in rows[:15]:
        lines.append(f"\n<b>{html.escape(r['name'])}</b>\n{M.source_line(r)}")
    if len(rows) > 15:
        lines.append(f"\n…и ещё {len(rows) - 15}. Одна метка: /src <code>имя</code>")
    new, ads, refs = int(week["new"]), int(week["ads"]), int(week["refs"])
    lines.append(f"\n📅 Новых игроков за 7 дней: <b>{new}</b>\n"
                 f"из рекламы {ads} · по приглашениям {refs} · сами {max(0, new - ads - refs)}")
    lines.append("\nНовая ссылка: /src <code>имя</code>\nЦена поста: /src <code>имя 1500</code>")
    return "\n".join(lines), None


def _promo(fn, *a):
    from . import promo
    try:
        with M.db() as conn:
            return getattr(promo, fn)(conn, *a), None
    except promo.PromoError as error:
        return None, str(error)


def promo_create(code, amount, max_uses, days=None, legend=False):
    return _promo("create", code, amount, max_uses, days, legend)


def boost_code(pid):
    """Личный код за голос за канал. Если человек уже играет — код придёт и в уведомления игры."""
    from . import promo
    with M.db() as conn:
        row, new = promo.boost_code(conn, pid)
        if new and conn.execute("SELECT 1 FROM players WHERE id=%s AND nickname IS NOT NULL", (pid,)).fetchone():
            M.add_notification(conn, pid, f"⚡ Спасибо за голос за канал! Твой промокод на {M.money_text(int(row['amount']))} ₽: "
                                          f"{row['code']}. Введи его в приложении «Промокод»")
        return row, new


def promo_off(code):
    return _promo("turn_off", code)


def promo_list():
    return _promo("listing")


def team_list():
    """/team — кому, кроме владельца, приходят уведомления о рефералах и подписках (ник — если человек играет)."""
    with M.db() as conn:
        return conn.execute("""SELECT t.chat_id, p.nickname AS nick FROM notify_team t
                               LEFT JOIN players p ON p.id = t.chat_id ORDER BY t.added_at""").fetchall()


def team_add(chat_id):
    with M.db() as conn:
        return conn.execute("INSERT INTO notify_team (chat_id) VALUES (%s) ON CONFLICT DO NOTHING",
                            (int(chat_id),)).rowcount > 0


def team_remove(chat_id):
    with M.db() as conn:
        return conn.execute("DELETE FROM notify_team WHERE chat_id=%s", (int(chat_id),)).rowcount > 0


def referrals_top(args=""):
    """/refs — кто привёл больше всех друзей; /refs 24.12 — только с этой даты (для конкурса)."""
    import html
    since, label = None, "за всё время"
    a = (args or "").strip()
    if a:
        m = re.fullmatch(r"(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?", a)
        if not m:
            return None, "Формат: /refs или /refs 24.12 — считать с этой даты"
        today = datetime.now(_MSK)
        year = int(m.group(3)) if m.group(3) else today.year
        year = year + 2000 if year < 100 else year
        try:
            since = datetime(year, int(m.group(2)), int(m.group(1)), tzinfo=_MSK)
        except ValueError:
            return None, "Нет такой даты"
        if not m.group(3) and since > today:
            since = since.replace(year=year - 1)
        label = f"с {since:%d.%m.%Y}"
    with M.db() as conn:
        rows = conn.execute("""
            SELECT r.inviter_id AS id, p.nickname AS nick, COUNT(*) AS invited, COUNT(r.rewarded_at) AS done
            FROM referrals r LEFT JOIN players p ON p.id = r.inviter_id
            WHERE %(since)s::timestamptz IS NULL OR r.created_at::timestamptz >= %(since)s
            GROUP BY r.inviter_id, p.nickname
            ORDER BY COUNT(r.rewarded_at) DESC, COUNT(*) DESC, r.inviter_id
            LIMIT 20
        """, {"since": since}).fetchall()
        total = conn.execute("""
            SELECT COUNT(*) AS invited, COUNT(rewarded_at) AS done, COUNT(DISTINCT inviter_id) AS inviters FROM referrals
            WHERE %(since)s::timestamptz IS NULL OR created_at::timestamptz >= %(since)s
        """, {"since": since}).fetchone()
    if not rows:
        return f"🔗 <b>Приглашения {label}</b>\n\nПока никого.", None
    lines = [f"🔗 <b>Топ пригласивших {label}</b>",
             f"Всего пришло по ссылкам: <b>{total['invited']}</b>, купили машину: <b>{total['done']}</b>, приглашали: <b>{total['inviters']}</b>",
             "", "засчитано (друг купил машину) / всего пришло", ""]
    medals = ["🥇", "🥈", "🥉"]
    for i, r in enumerate(rows):
        nick = html.escape(r["nick"] or "без ника")
        lines.append(f"{medals[i] if i < 3 else f'{i + 1}.'} <b>{nick}</b> <code>{r['id']}</code> — "
                     f"{r['done']} / {r['invited']}")
    lines.append("\nНаградить: /legend <code>ID</code> или /give <code>ID 5м за конкурс</code>")
    return "\n".join(lines), None


def war_report(args=""):
    """/war — сколько людей выбрали район, кто что держит, что было сегодня."""
    import html
    W = M.war
    with M.db() as conn:
        total = conn.execute("SELECT COUNT(*) AS n FROM players WHERE home_city IS NOT NULL").fetchone()["n"]
        chosen = conn.execute("SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE NOT notify) AS quiet FROM district_members").fetchone()
        day = W.now_msk().date()
        sold = conn.execute("SELECT COUNT(*) AS n, COALESCE(SUM(sales), 0) AS s FROM war_player_days WHERE day=%s", (day,)).fetchone()
        taken = conn.execute("SELECT COUNT(*) AS n FROM war_events WHERE at > NOW() - INTERVAL '24 hours'").fetchone()["n"]
        cities = W.states(conn)
    lines = ["⚔️ <b>Война районов</b>" + ("" if W.is_on() else f" — начнётся {W.war_start():%d.%m в %H:%M} МСК"), "",
             f"Выбрали район: <b>{chosen['n']}</b> из {total}",
             f"Сегодня продавали: <b>{sold['n']}</b> (машин: {sold['s']})", f"Районов перешло за сутки: <b>{taken}</b>",
             f"Выключили напоминания: {chosen['quiet']}"]
    for city, st in sorted(cities.items(), key=lambda x: -sum(m["n"] for m in x[1]["members"].values())):
        people = sum(m["n"] for m in st["members"].values())
        if not people:
            continue
        lines += ["", f"<b>{html.escape(city)}</b> — {people} чел., открыто районов: {len(st['opened'])}"]
        for d in st["opened"]:
            m, held = st["members"].get(d, {"n": 0, "active": 0}), st["held"].get(d, [])
            lines.append(f"{W.perk_of(city, d)['icon']} {html.escape(d)} — {m['n']} чел. (активных {m['active']})"
                         + (f" · держит: {html.escape(', '.join(held))}" if held else " · района лишились" if m["n"] else ""))
    return "\n".join(lines)[:4000], None
