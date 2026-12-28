"""Номера: пресс, коллекция, рынок, заказы, лот дня, альбом. Расчёты и шансы — в plates.py.

Где живёт номер:
- только что напечатан — в лотке пресса (plate_players.tray). Печатаешь дальше, не забрав, — уходит скупщику;
- забрал — строка в plates: own (в кейсе), sale (на рынке), car (на машине), me (личный, виден всем);
- номера самих машин лежат прямо в cars.plate: у объявлений рынка там пусто, номер считается по номеру объявления
  (plates.of_car), а когда машину купили — записывается. Снял — появилась строка в plates, на машине пустая строка.
Каждый номер в игре один: пока он у кого-то есть, второй такой не напечатать. А блатных вообще P.BLAT_ALL штук на всех.
"""
import html
import json
import random
import threading
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel

from . import empire as E
from . import empire_routes as R
from . import guard, haggle, live, progress, telegram_admin
from . import main as M
from . import plates as P

router = APIRouter()

LEVEL = 2                                # с этого уровня открыты «Номера»
TRADE_LEVEL = 5                          # с этого — покупать номера у живых игроков и ставить на лот дня
FREE = 3                                 # бесплатных печатей в день
SLOTS, SLOTS_STEP, SLOTS_MAX = 30, 10, 80
SLOTS_PRICE = [50_000, 150_000, 350_000, 750_000, 1_500_000]
LAST_MONEY = 30_000                      # с пустым гаражом пресс не даст потратить последнее
PRICE_MIN, PRICE_MAX = .5, 2.0           # цена на рынке — от половины до двух оценок: иначе через номера гоняли бы деньги между аккаунтами
NPC_ADS = 22                             # столько номеров держат на рынке обычные продавцы
PRESS_XP = [1, 1, 3, 8, 20, 50, 120]     # опыт тут копеечный: уровни растут от машин
rub, utcnow = R.rub, R.utcnow


# =====================================================================
# ТАБЛИЦЫ
# =====================================================================
def init_tables(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS plates (
            id BIGSERIAL PRIMARY KEY, num TEXT NOT NULL, value BIGINT NOT NULL, tier INTEGER NOT NULL,
            owner_id BIGINT, state TEXT NOT NULL DEFAULT 'own', car_id BIGINT, price BIGINT, listed_at TIMESTAMPTZ, next_at TIMESTAMPTZ,
            expires_at TIMESTAMPTZ, paid BIGINT NOT NULL DEFAULT 0, cap BIGINT, src TEXT NOT NULL DEFAULT 'press', hits INTEGER NOT NULL DEFAULT 0,
            dup BOOLEAN NOT NULL DEFAULT FALSE, npc TEXT, got_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )""")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS plates_num ON plates (num) WHERE NOT dup")
    conn.execute("CREATE INDEX IF NOT EXISTS plates_owner ON plates (owner_id, state)")
    conn.execute("CREATE INDEX IF NOT EXISTS plates_market ON plates (state, next_at) WHERE state IN ('sale', 'npc')")
    conn.execute("CREATE INDEX IF NOT EXISTS plates_car ON plates (car_id) WHERE car_id IS NOT NULL")
    conn.execute(f"CREATE INDEX IF NOT EXISTS plates_blat ON plates (owner_id, tier) WHERE tier >= {P.BLAT}")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS plate_players (
            player_id BIGINT PRIMARY KEY, tray TEXT NOT NULL DEFAULT '[]', keep INTEGER NOT NULL DEFAULT 3, slots INTEGER NOT NULL DEFAULT 30,
            pressed BIGINT NOT NULL DEFAULT 0, best TEXT, best_value BIGINT NOT NULL DEFAULT 0, free_day TEXT, free_used INTEGER NOT NULL DEFAULT 0,
            tx_day TEXT, tx_id BIGINT, tx_n INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS plate_marks (
            player_id BIGINT NOT NULL, mark TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (player_id, mark)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS plate_offers (
            id BIGSERIAL PRIMARY KEY, plate_id BIGINT NOT NULL, player_id BIGINT NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL, text TEXT NOT NULL,
            offer BIGINT NOT NULL, top BIGINT NOT NULL, asks INTEGER NOT NULL DEFAULT 0, until TIMESTAMPTZ NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS plate_offers_plate ON plate_offers (plate_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS plate_offers_player ON plate_offers (player_id)")
    # что случилось с хорошими номерами: лента, история владельцев
    conn.execute("""
        CREATE TABLE IF NOT EXISTS plate_log (
            id BIGSERIAL PRIMARY KEY, num TEXT NOT NULL, tier INTEGER NOT NULL, value BIGINT NOT NULL, player_id BIGINT, act TEXT NOT NULL,
            price BIGINT, at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS plate_log_num ON plate_log (num)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS plate_orders (
            player_id BIGINT NOT NULL, day TEXT NOT NULL, slot INTEGER NOT NULL, paid BIGINT, at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (player_id, day, slot)
        )""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS plate_lots (
            day TEXT PRIMARY KEY, num TEXT NOT NULL, start BIGINT NOT NULL, price BIGINT, leader BIGINT, bids INTEGER NOT NULL DEFAULT 0,
            ends_at TIMESTAMPTZ NOT NULL, done BOOLEAN NOT NULL DEFAULT FALSE
        )""")
    M.add_column(conn, "cars", "plate", "TEXT")              # NULL — считается по номеру объявления, '' — номер снят
    M.add_column(conn, "cars", "plate_add", "BIGINT")        # на сколько дороже возьмут машину с этим номером
    M.add_column(conn, "cars", "plate_cost", "BIGINT")       # во что номер обошёлся: вычитаем из прибыли при продаже
    if conn.execute("INSERT INTO app_settings (key, value) VALUES ('plates_old', '1') ON CONFLICT DO NOTHING RETURNING key").fetchone():
        move_old(conn)


def move_old(conn):
    """Один раз: номера, купленные в «Статусе и жизни», становятся личными номерами в коллекции. Скупщик и коллекционеры
    дадут за такой не больше, чем игрок когда-то заплатил, — иначе старая покупка превратилась бы в миллионы из воздуха."""
    seen = set()
    for r in conn.execute("SELECT player_id, plate FROM player_empire WHERE plate IS NOT NULL ORDER BY player_id").fetchall():
        num, pid = r["plate"], int(r["player_id"])
        a = P.appraise(num)
        if not a:
            continue
        paid = conn.execute("SELECT -amount AS n FROM transactions WHERE player_id=%s AND title=%s AND amount < 0 ORDER BY id DESC LIMIT 1",
                            (pid, f"Номер {num}")).fetchone()
        paid = int(paid["n"]) if paid else 0
        dup = num in seen or bool(conn.execute("SELECT 1 FROM plates WHERE num=%s AND NOT dup", (num,)).fetchone())
        seen.add(num)
        conn.execute("""INSERT INTO plates (num, value, tier, owner_id, state, paid, cap, src, hits, dup)
                        VALUES (%s,%s,%s,%s,'me',%s,%s,'old',%s,%s)""",
                     (num, a["value"], a["tier"], pid, paid, paid, P.MAX_HITS, dup))


# =====================================================================
# МЕЛОЧИ
# =====================================================================
def player_state(conn, pid, lock=False):
    q = "SELECT * FROM plate_players WHERE player_id=%s" + (" FOR UPDATE" if lock else "")
    r = conn.execute(q, (pid,)).fetchone()
    if not r:
        conn.execute("INSERT INTO plate_players (player_id, slots) VALUES (%s, %s) ON CONFLICT DO NOTHING", (pid, SLOTS))
        r = conn.execute(q, (pid,)).fetchone()
    return r


def gate(conn, pid, level=LEVEL, what="Номера"):
    if M.feature_level(conn, pid) < level:
        raise HTTPException(403, f"🔒 {what} — с {level} уровня")


def lock_player(conn, pid):
    return conn.execute("SELECT * FROM players WHERE id=%s FOR UPDATE", (pid,)).fetchone()


def pay(conn, pid, delta):
    """Деньги на счёт или со счёта. Не хватает — ошибка. Запись в банк делает тот, кто вызвал."""
    r = conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s AND balance+%s >= 0 RETURNING balance", (delta, pid, delta)).fetchone()
    if not r:
        raise HTTPException(400, f"Не хватает денег: нужно {rub(-delta)}")
    M.touch(conn, pid)
    return int(r["balance"])


def taken(conn, nums):
    """Какие из номеров уже есть в игре."""
    nums = list(nums)
    got = {r["num"] for r in conn.execute("SELECT num FROM plates WHERE num = ANY(%s)", (nums,)).fetchall()}
    return got | {r["num"] for r in conn.execute("SELECT num FROM plate_lots WHERE NOT done AND num = ANY(%s)", (nums,)).fetchall()}


def fresh(conn, roll):
    """Номер, которого в игре ещё нет. roll() — придумать ещё один."""
    for _ in range(8):
        batch = [roll() for _ in range(2)]
        busy = taken(conn, batch)
        for num in batch:
            if num and num not in busy:
                return num
    raise HTTPException(503, "Пресс заклинило, попробуй ещё раз")


def add_plate(conn, pid, num, state="own", paid=0, cap=None, src="press", hits=0):
    a = P.appraise(num)
    r = conn.execute("""INSERT INTO plates (num, value, tier, owner_id, state, paid, cap, src, hits) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                        ON CONFLICT (num) WHERE NOT dup DO NOTHING RETURNING *""",
                     (num, a["value"], a["tier"], pid, state, paid, cap, src, hits)).fetchone()
    if r:
        mark(conn, pid, num)
    return r


def mark(conn, pid, num):
    """Отметки в альбоме: достаточно, чтобы номер хоть раз побывал у игрока."""
    marks = P.album_marks(num)
    if marks:
        conn.execute("INSERT INTO plate_marks (player_id, mark) SELECT %s, m FROM unnest(%s::text[]) AS u(m) ON CONFLICT DO NOTHING", (pid, marks))


def note(conn, pid, num, act, price=None, least=3):
    """В ленту и историю — только номера от козырного."""
    a = P.appraise(num)
    if a["tier"] >= least:
        conn.execute("INSERT INTO plate_log (num, tier, value, player_id, act, price) VALUES (%s,%s,%s,%s,%s,%s)",
                     (num, a["tier"], a["value"], pid, act, price))
        conn.after.append(_feed.drop)


def bank_line(conn, pid, me, delta, n):
    """Пресс — это десятки операций в минуту. В «Банке» они — одна строка за день."""
    today = progress.today_key()
    if me["tx_day"] == today and me["tx_id"]:
        total = int(me["tx_n"]) + n
        done = conn.execute("""UPDATE transactions SET amount=amount+%s, title=%s, created_at=%s,
                                      balance_after=(SELECT balance FROM players WHERE id=%s) WHERE id=%s RETURNING id""",
                            (delta, press_title(total), M.now(), pid, me["tx_id"])).fetchone()
        if done:
            conn.execute("UPDATE plate_players SET tx_n=%s WHERE player_id=%s", (total, pid))
            return
    tx = conn.execute("""INSERT INTO transactions (player_id, kind, title, amount, balance_after, created_at)
                         VALUES (%s,'plates',%s,%s,(SELECT balance FROM players WHERE id=%s),%s) RETURNING id""",
                      (pid, press_title(n), delta, pid, M.now())).fetchone()
    conn.execute("UPDATE plate_players SET tx_day=%s, tx_id=%s, tx_n=%s WHERE player_id=%s", (today, tx["id"], n, pid))


def press_title(n):
    return f"Пресс: {n} {plural(n, 'номер', 'номера', 'номеров')}"


def plural(n, a, b, c):
    n = abs(int(n)) % 100
    k = n % 10
    return c if 10 < n < 20 else b if 1 < k < 5 else a if k == 1 else c


def case_count(conn, pid):
    return int(conn.execute("SELECT COUNT(*) AS n FROM plates WHERE owner_id=%s AND state IN ('own','sale')", (pid,)).fetchone()["n"])


def need_space(conn, pid, me=None):
    me = me or player_state(conn, pid)
    if case_count(conn, pid) >= int(me["slots"]):
        raise HTTPException(400, f"🧰 Кейс полный: {me['slots']} номеров. Продай лишние или расширь его")


def item_view(r, **extra):
    out = P.view(r["num"], id=r["id"], state=r["state"], hits=int(r["hits"]), hits_max=P.MAX_HITS, paid=int(r["paid"]), src=r["src"], **extra)
    if worth(r) < out["value"]:
        out.update(value=worth(r), old=True, sell=P.dealer_price(r["num"], r["cap"]))
    if r["state"] == "sale":
        out["price"] = int(r["price"])
    if r["car_id"]:
        out["car_id"] = int(r["car_id"])
    return out


def my_plate(conn, pid, plate_id, states=("own",), lock=True):
    r = conn.execute("SELECT * FROM plates WHERE id=%s AND owner_id=%s" + (" FOR UPDATE" if lock else ""), (plate_id, pid)).fetchone()
    if not r:
        raise HTTPException(404, "Этого номера у тебя уже нет")
    if r["state"] not in states:
        raise HTTPException(400, {"sale": "Номер выставлен на продажу: сначала сними его с рынка", "car": "Номер стоит на машине: сначала сними его",
                                  "me": "Это твой личный номер: сначала сними его"}.get(r["state"], "С этим номером так нельзя"))
    return r


# =====================================================================
# ПРЕСС
# =====================================================================
def warm():
    """Разложить все номера по рейтингам заранее: на слабом сервере это заметная пауза, игрок ждать не должен."""
    P.table()
    P.combos()


_blat = live.Keep(20)


def blat_used(conn):
    """Сколько блатных номеров уже в игре, по рейтингам."""
    got = {int(r["tier"]): int(r["n"]) for r in conn.execute("SELECT tier, COUNT(*) AS n FROM plates WHERE tier >= %s GROUP BY tier", (P.BLAT,)).fetchall()}
    return {t: got.get(t, 0) for t in P.LIMIT}


def blat_view(conn):
    """Для телефона: сколько блатных на всю игру и сколько ещё не выбили."""
    used = M.remember(conn, _blat, "all", lambda: blat_used(conn))
    left = {t: max(0, n - used[t]) for t, n in P.LIMIT.items()}
    return {"all": P.BLAT_ALL, "left": sum(left.values()), "tiers": [{"tier": t, "all": n, "left": left[t]} for t, n in P.LIMIT.items()]}


def free_left(me):
    return FREE - (int(me["free_used"]) if me["free_day"] == progress.today_key() else 0)


def tray_view(tray):
    return [P.view(t["num"], ref=f"t{i}", hits=t["hits"], hits_max=P.MAX_HITS, paid=t["paid"], kept=t.get("kept")) for i, t in enumerate(tray)]


class PressIn(BaseModel):
    n: int = 1
    free: bool = False
    reg: str | None = None               # свой регион: печать дороже во столько раз, во сколько он умножает цену


@router.post("/api/plates/press")
@M.retry_deadlock
def api_press(data: PressIn, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        p = lock_player(conn, pid)
        me = player_state(conn, pid, lock=True)
        reg = data.reg or None
        if data.n not in (1, 5) or (reg and reg not in P.REGION):
            raise HTTPException(400, "Так напечатать нельзя")
        free = data.free and data.n == 1 and not reg
        if free and free_left(me) <= 0:
            raise HTTPException(400, "Бесплатные заготовки на сегодня кончились: новые будут в полночь по Москве")
        cost = 0 if free else P.press_cost(reg) * data.n

        # что не забрал из лотка — уходит скупщику
        old = [t for t in json.loads(me["tray"]) if not t.get("kept")]
        sold = sum(P.dealer_price(t["num"]) for t in old)
        left = int(p["balance"]) + sold - cost
        if left < 0:
            raise HTTPException(400, f"Не хватает денег: печать стоит {rub(cost)}")
        if cost and left < LAST_MONEY and not M.garage_count(conn, pid):
            raise HTTPException(400, "🚘 Не спускай последнее: сначала купи машину. Бесплатные заготовки дают каждый день")

        rng, tray, space = random.SystemRandom(), [], int(me["slots"]) - case_count(conn, pid)
        used, serial = None, None
        for i in range(data.n):
            tier = P.roll(rng)
            if tier >= P.BLAT:
                used = used or blat_used(conn)
                if used[tier] >= P.LIMIT[tier]:          # тираж кончился: ждём, пока кто-нибудь сдаст такой скупщику
                    tier = P.BLAT - 1
            num = fresh(conn, lambda: P.of_tier(rng, tier, reg))
            t = {"num": num, "hits": 0, "paid": cost // data.n}
            if P.appraise(num)["tier"] >= int(me["keep"]) and space > 0:
                row = add_plate(conn, pid, num, paid=t["paid"])
                if row:
                    t["kept"], space = int(row["id"]), space - 1
            if not t.get("kept"):
                mark(conn, pid, num)
            if tier >= P.BLAT:
                used[tier] += 1
                serial = sum(used.values())
                conn.after.append(_blat.drop)
            tray.append(t)
        top = max(tray, key=lambda t: P.value_of(t["num"]))
        best = P.value_of(top["num"]) > int(me["best_value"])
        today = progress.today_key()
        conn.execute("""UPDATE plate_players SET tray=%s, pressed=pressed+%s, best=CASE WHEN %s THEN %s ELSE best END,
                               best_value=GREATEST(best_value, %s), free_day=CASE WHEN %s THEN %s ELSE free_day END,
                               free_used=CASE WHEN NOT %s THEN free_used WHEN free_day=%s THEN free_used+1 ELSE 1 END WHERE player_id=%s""",
                     (json.dumps(tray, ensure_ascii=False), data.n, best, top["num"], P.value_of(top["num"]), free, today, free, today, pid))
        balance = pay(conn, pid, sold - cost) if sold - cost else int(p["balance"])
        bank_line(conn, pid, me, sold - cost, data.n)
        for t in tray:
            note(conn, pid, t["num"], "press")
        tiers = [P.appraise(t["num"])["tier"] for t in tray]
        progress.track(conn, pid, "plate_press", data.n)
        progress.track(conn, pid, "plate_tier", max(tiers), mode="max")
        M.xp_reward(conn, pid, sum(PRESS_XP[t] for t in tiers))
        out = {"ok": True, "tray": tray_view(tray), "sold": sold, "sold_n": len(old), "cost": cost, "balance": balance, "best": best and int(me["pressed"]) > 0,
               "free": free_left(me) - (1 if free else 0), "case": int(me["slots"]) - space, "xp": sum(PRESS_XP[t] for t in tiers), "serial": serial, "blat_all": P.BLAT_ALL}
        if data.n == 1:
            out["cells"] = P.hits(tray[0]["num"])
        return out


# ---------------- найти номер: в лотке (t0…t4) или в кейсе ----------------
def by_ref(conn, pid, ref, me=None):
    """(где лежит, запись). Лоток — запись из JSON, кейс — строка таблицы."""
    ref = str(ref)
    if ref.startswith("t"):
        me = me or player_state(conn, pid, lock=True)
        tray = json.loads(me["tray"])
        i = int(ref[1:]) if ref[1:].isdigit() else -1
        if not 0 <= i < len(tray):
            raise HTTPException(404, "Этот номер уже ушёл скупщику")
        if tray[i].get("kept"):
            return "case", my_plate(conn, pid, tray[i]["kept"], ("own",))
        return "tray", (me, tray, i)
    return "case", my_plate(conn, pid, int(ref) if ref.isdigit() else 0, ("own",))


@router.get("/api/plates/cells")
def api_cells(ref: str, x_telegram_init_data: str | None = Header(default=None)):
    """Что будет, если перебить каждый из знаков."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        where, r = by_ref(conn, pid, ref)
        num, hits = (r[1][r[2]]["num"], r[1][r[2]]["hits"]) if where == "tray" else (r["num"], int(r["hits"]))
        return {"num": num, "hits": hits, "hits_max": P.MAX_HITS, "cells": P.hits(num)}


class HitIn(BaseModel):
    ref: str
    cell: int
    cost: int


@router.post("/api/plates/hit")
@M.retry_deadlock
def api_hit(data: HitIn, x_telegram_init_data: str | None = Header(default=None)):
    """Перебить один знак. Старый номер пропадает, новый — случайный."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        lock_player(conn, pid)
        me = player_state(conn, pid, lock=True)
        where, r = by_ref(conn, pid, data.ref, me)
        num, hits = (r[1][r[2]]["num"], r[1][r[2]]["hits"]) if where == "tray" else (r["num"], int(r["hits"]))
        if hits >= P.MAX_HITS:
            raise HTTPException(400, "Металл больше не выдержит: этот номер уже перебивали три раза")
        cell = next((c for c in P.hits(num) if c["i"] == data.cell), None)
        if not cell:
            raise HTTPException(400, "Этот знак не перебить")
        if data.cost != cell["cost"]:
            raise HTTPException(409, "Цена изменилась, посмотри ещё раз")
        res = P.outcomes(num, data.cell)
        busy, used = taken(conn, res), blat_used(conn)
        out_of = {t for t, n in P.LIMIT.items() if used[t] >= n and t != P.appraise(num)["tier"]}
        res = [x for x in res if x not in busy and P.appraise(x)["tier"] not in out_of]
        if not res:
            raise HTTPException(400, "Все такие номера уже у кого-то есть")
        new = random.SystemRandom().choice(res)
        balance = pay(conn, pid, -cell["cost"])
        bank_line(conn, pid, me, -cell["cost"], 0)
        a = P.appraise(new)
        if where == "tray":
            _, tray, i = r
            tray[i] = {**tray[i], "num": new, "hits": hits + 1, "paid": tray[i]["paid"] + cell["cost"]}
            if a["tier"] >= max(3, int(me["keep"])) and case_count(conn, pid) < int(me["slots"]):
                row = add_plate(conn, pid, new, paid=tray[i]["paid"], hits=hits + 1)
                if row:
                    tray[i]["kept"] = int(row["id"])
            conn.execute("UPDATE plate_players SET tray=%s WHERE player_id=%s", (json.dumps(tray, ensure_ascii=False), pid))
            item = tray_view(tray)[i]
        else:
            row = conn.execute("""UPDATE plates SET num=%s, value=%s, tier=%s, hits=hits+1, paid=paid+%s, got_at=NOW() WHERE id=%s RETURNING *""",
                               (new, a["value"], a["tier"], cell["cost"], r["id"])).fetchone()
            tray = json.loads(me["tray"])                 # он же мог лежать и в лотке
            for t in tray:
                if t.get("kept") == int(r["id"]):
                    t.update(num=new, hits=int(row["hits"]), paid=int(row["paid"]))
            conn.execute("UPDATE plate_players SET tray=%s WHERE player_id=%s", (json.dumps(tray, ensure_ascii=False), pid))
            item = item_view(row)
            if data.ref.startswith("t"):
                item = {**item, "ref": data.ref, "kept": int(r["id"])}
        mark(conn, pid, new)
        note(conn, pid, new, "hit")
        conn.execute("""UPDATE plate_players SET best=CASE WHEN %s > best_value THEN %s ELSE best END, best_value=GREATEST(best_value, %s)
                        WHERE player_id=%s""", (a["value"], new, a["value"], pid))
        progress.track(conn, pid, "plate_hit")
        progress.track(conn, pid, "plate_tier", a["tier"], mode="max")
        return {"ok": True, "item": item, "was": P.view(num), "up": a["value"] > P.value_of(num), "cost": cell["cost"], "balance": balance,
                "cells": P.hits(new)}


class RefIn(BaseModel):
    ref: str


@router.post("/api/plates/keep")
@M.retry_deadlock
def api_keep(data: RefIn, x_telegram_init_data: str | None = Header(default=None)):
    """Из лотка — в кейс."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        me = player_state(conn, pid, lock=True)
        where, r = by_ref(conn, pid, data.ref, me)
        if where == "case":
            return {"ok": True, "item": item_view(r), "message": "Номер уже в кейсе"}
        need_space(conn, pid, me)
        _, tray, i = r
        row = add_plate(conn, pid, tray[i]["num"], paid=tray[i]["paid"], hits=tray[i]["hits"])
        if not row:
            raise HTTPException(409, "Такой номер только что появился у другого игрока")
        tray[i]["kept"] = int(row["id"])
        conn.execute("UPDATE plate_players SET tray=%s WHERE player_id=%s", (json.dumps(tray, ensure_ascii=False), pid))
        return {"ok": True, "item": item_view(row), "case": case_count(conn, pid), "message": f"🧰 {row['num']} в кейсе"}


class SellIn(BaseModel):
    refs: list[str] = []
    below: int | None = None             # сдать всё, что хуже этого уровня


@router.post("/api/plates/sell")
@M.retry_deadlock
def api_sell(data: SellIn, x_telegram_init_data: str | None = Header(default=None)):
    """Скупщик: сразу, но за 70% оценки."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        lock_player(conn, pid)
        me = player_state(conn, pid, lock=True)
        tray, money, n = json.loads(me["tray"]), 0, 0
        ids = {int(x) for x in data.refs if x.isdigit()}
        for x in data.refs:
            if x[:1] == "t" and x[1:].isdigit() and int(x[1:]) < len(tray):
                t = tray[int(x[1:])]
                if t.get("kept"):
                    ids.add(t["kept"])
                elif not t.get("gone"):
                    t["gone"] = True
                    money, n = money + P.dealer_price(t["num"]), n + 1
        if data.below is not None:
            rows = conn.execute("SELECT * FROM plates WHERE owner_id=%s AND state='own' AND tier < %s FOR UPDATE", (pid, min(4, data.below))).fetchall()
        else:
            rows = conn.execute("SELECT * FROM plates WHERE owner_id=%s AND state='own' AND id = ANY(%s) FOR UPDATE", (pid, list(ids))).fetchall()
        for r in rows:
            money, n = money + P.dealer_price(r["num"], r["cap"]), n + 1
            note(conn, pid, r["num"], "dealer", P.dealer_price(r["num"], r["cap"]))
        if not n:
            raise HTTPException(404, "Продавать нечего: этих номеров у тебя уже нет")
        gone = [r["id"] for r in rows]
        conn.execute("DELETE FROM plates WHERE id = ANY(%s)", (gone,))
        tray = [t for t in tray if not t.get("gone") and t.get("kept") not in gone]
        conn.execute("UPDATE plate_players SET tray=%s WHERE player_id=%s", (json.dumps(tray, ensure_ascii=False), pid))
        balance = pay(conn, pid, money)
        if n == 1 and rows:
            M.log_transaction(conn, pid, "plates", f"Скупщик: номер {rows[0]['num']}", money)
        else:
            bank_line(conn, pid, me, money, 0)
        return {"ok": True, "money": money, "n": n, "balance": balance, "tray": tray_view(tray), "case": case_count(conn, pid),
                "message": f"💸 {'Номер' if n == 1 else f'{n} ' + plural(n, 'номер', 'номера', 'номеров')} у скупщика: +{rub(money)}"}


class KeepLevelIn(BaseModel):
    keep: int


@router.post("/api/plates/settings")
def api_settings(data: KeepLevelIn, x_telegram_init_data: str | None = Header(default=None)):
    """С какого уровня номер с пресса сам ложится в кейс."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        player_state(conn, pid)
        conn.execute("UPDATE plate_players SET keep=%s WHERE player_id=%s", (max(1, min(4, data.keep)), pid))
        return {"ok": True, "keep": max(1, min(4, data.keep))}


@router.post("/api/plates/expand")
@M.retry_deadlock
def api_expand(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        me = player_state(conn, pid, lock=True)
        price = expand_price(me)
        if price is None:
            raise HTTPException(400, "Кейс уже самый большой")
        slots = int(me["slots"]) + SLOTS_STEP
        balance = M.charge(conn, pid, price, f"Кейс для номеров на {slots} мест", kind="plates")
        conn.execute("UPDATE plate_players SET slots=%s WHERE player_id=%s", (slots, pid))
        return {"ok": True, "slots": slots, "expand": expand_price({"slots": slots}), "balance": balance, "message": f"🧰 Кейс теперь на {slots} номеров"}


def expand_price(me):
    i = (int(me["slots"]) - SLOTS) // SLOTS_STEP
    return SLOTS_PRICE[i] if int(me["slots"]) < SLOTS_MAX and i < len(SLOTS_PRICE) else None


# =====================================================================
# НОМЕР НА МАШИНЕ
# =====================================================================
def car_plate(car):
    """Какой номер сейчас на машине (строка или None). car — строка cars: id, plate, city, brand, year, legend."""
    if car.get("legend"):
        return (E.LEGEND_BY_KEY.get(car["legend"]) or {}).get("plate") or None
    if car.get("plate") is not None:
        return car["plate"] or None
    return P.of_car(int(car["id"]), car.get("city"))


def plate_of(conn, car):
    """То же для мастерской: там в строке машины не все поля."""
    if "plate" not in car:
        car = {**car, **conn.execute("SELECT plate, city, brand, year, legend FROM cars WHERE id=%s", (car["id"],)).fetchone()}
    return car_plate(car)


def worth(r):
    """Оценка номера из кейса. У купленных до номерного рынка — не выше того, что игрок когда-то заплатил."""
    return min(int(r["value"]), int(r["cap"])) if r["cap"] is not None else int(r["value"])


def car_plate_view(car):
    """Номер машины для телефона: сам номер, уровень и сколько он добавит к цене."""
    num = car_plate(car)
    a = P.appraise(num) if num else None
    if not a:
        return {"num": num} if num else None
    return {"num": num, "tier": a["tier"], "value": a["value"], "add": int(car.get("plate_add") or 0),
            "match": P.match(num, car.get("brand"), car.get("model"))}


def settle_cars(conn, pid, cars):
    """У машины, которую только что купили, номер ещё «считается» — записываем его, чтобы больше не менялся.
    Заодно хороший номер попадает в альбом, а о находке говорим игроку."""
    new = [c for c in cars if c.get("plate") is None and not c.get("legend")]
    if not new:
        return
    nums = {c["id"]: car_plate(c) for c in new}
    busy = taken(conn, nums.values())
    for c in new:
        num = nums[c["id"]]
        if num in busy:                                   # такой уже у кого-то есть: на этой машине — соседний регион
            p, rng = P.parse(num), random.Random(c["id"])
            num = fresh(conn, lambda: P.make(p["l"], p["d"], rng.choice(list(P.REGION))))
        add, why, _ = P.car_bonus(num, c.get("market_price") or c.get("price"), c.get("brand"), c.get("model"))
        c["plate"], c["plate_add"] = num, add
        conn.execute("UPDATE cars SET plate=%s, plate_add=%s, plate_cost=0 WHERE id=%s AND plate IS NULL", (num, add, c["id"]))
        a = P.appraise(num)
        if a["tier"] >= 2:
            mark(conn, pid, num)
            note(conn, pid, num, "find")


def on_sold(conn, pid, car_id):
    """Машина ушла — номер ушёл с ней."""
    r = conn.execute("DELETE FROM plates WHERE car_id=%s RETURNING num", (car_id,)).fetchone()
    if r:
        note(conn, pid, r["num"], "gone")


def busy_car(conn, car):
    """Почему номер на этой машине сейчас не поменять (или None)."""
    if car.get("legend"):
        return "🏛️ У легенды из музея номер не меняют"
    if car.get("quest"):
        return "🏚️ Эта машина готовится в музей, номер ей ни к чему"
    if car["status"] == "listed":
        return "Машина в продаже: сними объявление, поменяй номер и выставь снова"
    if conn.execute("""SELECT 1 FROM car_negotiations WHERE player_id=%s AND exchange_state IN ('offered', 'appraised')
                       AND exchange_cars LIKE %s LIMIT 1""", (car["owner_id"], f"%{car['id']}%")).fetchone():
        return "Эту машину ты предложил на обмен: сначала закончи его"
    return None


def my_car(conn, pid, car_id):
    car = conn.execute("SELECT * FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned','listed') FOR UPDATE", (car_id, pid)).fetchone()
    if not car:
        raise HTTPException(404, "Такой машины в гараже нет")
    why = busy_car(conn, car)
    if why:
        raise HTTPException(400, why)
    car = dict(car)
    settle_cars(conn, pid, [car])
    return car


def take_off(conn, pid, car, me=None, junk=True):
    """Снять номер с машины. Хороший — в кейс, обычный — скупщику. Возвращает (что стало с номером, деньги)."""
    num = car_plate(car)
    if not num:
        return None, 0
    r = conn.execute("SELECT * FROM plates WHERE car_id=%s FOR UPDATE", (car["id"],)).fetchone()
    conn.execute("UPDATE cars SET plate='', plate_add=0, plate_cost=0 WHERE id=%s", (car["id"],))
    car.update(plate="", plate_add=0)
    if r:
        conn.execute("UPDATE plates SET state='own', car_id=NULL WHERE id=%s", (r["id"],))
        return {**r, "state": "own", "car_id": None}, 0
    if junk and P.appraise(num)["tier"] < 1:
        money = P.dealer_price(num)
        pay(conn, pid, money)
        M.log_transaction(conn, pid, "plates", f"Скупщик: номер {num}", money)
        return None, money
    row = add_plate(conn, pid, num, src="car")
    return row, 0


class CarIn(BaseModel):
    car_id: int


class MountIn(BaseModel):
    id: int
    car_id: int


@router.post("/api/plates/unmount")
@M.retry_deadlock
def api_unmount(data: CarIn, x_telegram_init_data: str | None = Header(default=None)):
    """Снять номер с машины себе."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        lock_player(conn, pid)
        me = player_state(conn, pid, lock=True)
        car = my_car(conn, pid, data.car_id)
        num = car_plate(car)
        if not num:
            raise HTTPException(400, "На машине уже нет номера")
        if P.appraise(num)["tier"] >= 1:
            need_space(conn, pid, me)
        row, money = take_off(conn, pid, car, me)
        return {"ok": True, "item": item_view(row) if row else None, "money": money,
                "message": f"🧰 {num} снят и лежит в кейсе" if row else f"💸 Обычный номер {num} забрал скупщик: +{rub(money)}"}


@router.post("/api/plates/mount")
@M.retry_deadlock
def api_mount(data: MountIn, x_telegram_init_data: str | None = Header(default=None)):
    """Поставить номер из кейса на машину: с ним её возьмут дороже."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        lock_player(conn, pid)
        car = my_car(conn, pid, data.car_id)
        r = my_plate(conn, pid, data.id)
        old, money = take_off(conn, pid, car)
        add, why, capped = P.car_bonus(r["num"], M.car_base(car), car["brand"], car["model"], r["cap"])
        conn.execute("UPDATE plates SET state='car', car_id=%s WHERE id=%s", (car["id"], r["id"]))
        conn.execute("UPDATE cars SET plate=%s, plate_add=%s, plate_cost=%s WHERE id=%s", (r["num"], add, int(r["paid"]), car["id"]))
        if why:
            progress.track(conn, pid, "plate_match")
        said = [f"🔩 {r['num']} на {car['name']}" + (f", цена выше на {rub(add)}" if add else "")]
        said += ["В масть"] if why else []
        said += [f"Старый номер {'в кейсе' if old else 'забрал скупщик'}"] if old or money else []
        return {"ok": True, "add": add, "match": why, "capped": capped, "num": r["num"], "message": ". ".join(said)}


class PersonalIn(BaseModel):
    id: int | None = None


@router.post("/api/plates/personal")
@M.retry_deadlock
def api_personal(data: PersonalIn, x_telegram_init_data: str | None = Header(default=None)):
    """Личный номер: на личной тачке в меню, в профиле и в таблицах. Даёт статус."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        R.er_row(conn, pid, lock=True)
        new = my_plate(conn, pid, data.id) if data.id else None
        conn.execute("UPDATE plates SET state='own' WHERE owner_id=%s AND state='me'", (pid,))
        if new:
            conn.execute("UPDATE plates SET state='me' WHERE id=%s", (new["id"],))
        conn.execute("UPDATE player_empire SET plate=%s WHERE player_id=%s", (new["num"] if new else None, pid))
        extra = M.quests.on_status(conn, pid) if new else ""
        return {"ok": True, "message": (f"⭐ {new['num']} теперь твой личный номер" if new else "Личный номер снят и лежит в кейсе") + (extra or "")}


# =====================================================================
# РЫНОК
# =====================================================================
def ads_max(level):
    return min(10, 3 + int(level) // 4)


def price_range(value):
    return max(300, P.nice(value * PRICE_MIN)), max(1000, P.nice(value * PRICE_MAX))


SELL_TEXTS = ["Снял со своей ласточки: машину продал, номер остался", "Дедов номер, двадцать лет лежал в гараже", "Срочно нужны деньги на ремонт",
              "Жена сказала продать", "Оставил себе при продаже машины, теперь не нужен", "Переезжаю, распродаю всё из гаража",
              "Выиграл в споре, а сам езжу на автобусе", "Купил новую машину, на ней уже есть номер", "Коллекцию сокращаю, этот лишний",
              "Номер чистый, оформление за один день", "Брат оставил, а мне зачем", "Хотел на свадьбу, а свадьбу отменили",
              "Торг небольшой, цену знаю", "Гонял с ним пять лет, ни разу не тормозили", "Подарили на день рождения, не моё"]
CHEAP_TEXTS = ["Срочно! Отдам дёшево тому, кто заберёт сегодня", "В номерах не разбираюсь, сколько дадите", "Нашёл в бардачке, продаю за сколько не жалко",
               "Нужны деньги прямо сейчас"]


def new_npc(conn):
    """Обычный человек принёс номер на рынок. Иногда не знает, сколько он стоит, чаще — хочет лишнего."""
    rng = random
    tier = rng.choices([0, 1, 2, 3, 4, 5], [6, 36, 36, 17, 4.4, .6])[0]
    num = fresh(conn, lambda: P.of_tier(rng, tier, rng.choices(list(P.REG_W), list(P.REG_W.values()))[0]))
    v, cheap = P.value_of(num), rng.random() < .2
    if cheap:
        k = rng.uniform(.55, .78) if tier <= 2 else rng.uniform(.68, .82) if tier == 3 else rng.uniform(.80, .90)
    else:
        k = rng.uniform(.92, 1.08) if rng.random() < .45 else rng.uniform(1.08, 1.5)
    price = P.nice(v * k)
    low = P.nice(price * (rng.uniform(.93, .99) if cheap else rng.uniform(.82, .95)))
    life = timedelta(minutes=rng.uniform(6, 35) if cheap else rng.uniform(30, 180))
    who = {"name": haggle.random_name(), "text": rng.choice(CHEAP_TEXTS if cheap else SELL_TEXTS), "low": low}
    a = P.appraise(num)
    conn.execute("""INSERT INTO plates (num, value, tier, state, price, listed_at, expires_at, src, npc) VALUES (%s,%s,%s,'npc',%s,NOW(),%s,'npc',%s)
                    ON CONFLICT (num) WHERE NOT dup DO NOTHING""",
                 (num, a["value"], a["tier"], price, utcnow() + life, json.dumps(who, ensure_ascii=False)))


_ads = live.Keep(20)                       # объявления рынка — одни на всех
_haggle, _haggle_lock = {}, threading.Lock()      # (игрок, номер) → {"price", "until"} или {"no": True}


def ads(conn):
    return M.remember(conn, _ads, "all", lambda: [dict(r) for r in conn.execute("""
        SELECT id, num, value, cap, price, owner_id, npc, listed_at, expires_at FROM plates
        WHERE state='sale' OR (state='npc' AND expires_at > NOW()) ORDER BY listed_at DESC LIMIT 400""").fetchall()])


def ad_view(r, pid, nicks):
    npc = json.loads(r["npc"]) if r["npc"] else None
    own = int(r["owner_id"]) if r["owner_id"] else None
    out = P.view(r["num"], id=r["id"], price=int(r["price"]), npc=bool(npc), seller=npc["name"] if npc else nicks.get(own, "Игрок"),
                 text=npc["text"] if npc else None, mine=own == pid, player=own if own != pid else None,
                 at=r["listed_at"].isoformat() if r["listed_at"] else None)
    if worth(r) < out["value"]:
        out.update(value=worth(r), old=True)
    h = _haggle.get((pid, r["id"]))
    if h and npc:
        if h.get("no"):
            out["no_haggle"] = True
        elif h["until"] > time.time():
            out["deal"] = h["price"]
    return out


@router.get("/api/plates/market")
def api_market(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db(quiet=True) as conn:
        gate(conn, pid)
        rows = ads(conn)
        people = R.player_rows(conn, [r["owner_id"] for r in rows if r["owner_id"]])
        nicks = {i: v["nick"] for i, v in people.items()}
        level = M.feature_level(conn, pid)
        mine = conn.execute("SELECT * FROM plates WHERE owner_id=%s AND state='sale' ORDER BY listed_at DESC", (pid,)).fetchall()
        return {"items": [ad_view(r, pid, nicks) for r in rows if r["owner_id"] != pid], "mine": my_ads(conn, mine), "sales": last_sales(conn, pid), "ads_max": ads_max(level),
                "trade": level >= TRADE_LEVEL, "trade_level": TRADE_LEVEL, "fee": P.FEE, "lot": lot_view(conn, pid), "balance": int(M.player_seen(conn, pid)["balance"])}


def my_ads(conn, rows):
    offers = {}
    if rows:
        for o in conn.execute("SELECT * FROM plate_offers WHERE plate_id = ANY(%s) AND until > NOW() ORDER BY offer DESC", ([r["id"] for r in rows],)).fetchall():
            offers.setdefault(o["plate_id"], []).append({"id": o["id"], "name": o["name"], "icon": o["icon"], "text": o["text"], "offer": int(o["offer"]),
                                                         "final": int(o["offer"]) >= int(o["top"]) and int(o["asks"]) > 0, "until": o["until"].isoformat()})
    return [item_view(r, offers=offers.get(r["id"], []), at=r["listed_at"].isoformat()) for r in rows]


class ListIn(BaseModel):
    ref: str
    price: int


@router.post("/api/plates/list")
@M.retry_deadlock
def api_list(data: ListIn, x_telegram_init_data: str | None = Header(default=None)):
    """Выставить на рынок: купят игроки, а если цена не заоблачная — и обычные покупатели."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        me = player_state(conn, pid, lock=True)
        where, r = by_ref(conn, pid, data.ref, me)
        if where == "tray":
            need_space(conn, pid, me)
            _, tray, i = r
            row = add_plate(conn, pid, tray[i]["num"], paid=tray[i]["paid"], hits=tray[i]["hits"])
            if not row:
                raise HTTPException(409, "Такой номер только что появился у другого игрока")
            conn.execute("UPDATE plate_players SET tray=%s WHERE player_id=%s", (json.dumps([t for j, t in enumerate(tray) if j != i], ensure_ascii=False), pid))
            r = row
        n = int(conn.execute("SELECT COUNT(*) AS n FROM plates WHERE owner_id=%s AND state='sale'", (pid,)).fetchone()["n"])
        most = ads_max(M.feature_level(conn, pid))
        if n >= most:
            raise HTTPException(400, f"Больше {most} номеров сразу не выставить: место на рынке растёт с уровнем")
        lo, hi = price_range(worth(r))
        if not lo <= data.price <= hi:
            raise HTTPException(400, f"Цена должна быть от {rub(lo)} до {rub(hi)}")
        r = conn.execute("UPDATE plates SET state='sale', price=%s, listed_at=NOW(), next_at=%s WHERE id=%s RETURNING *",
                         (data.price, utcnow() + timedelta(seconds=random.uniform(40, 150)), r["id"])).fetchone()
        conn.after.append(_ads.drop)
        return {"ok": True, "item": my_ads(conn, [r])[0], "message": f"📢 {r['num']} на рынке за {rub(data.price)}"}


class IdIn(BaseModel):
    id: int


@router.post("/api/plates/unlist")
@M.retry_deadlock
def api_unlist(data: IdIn, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        r = my_plate(conn, pid, data.id, ("sale",))
        conn.execute("UPDATE plates SET state='own', price=NULL, listed_at=NULL, next_at=NULL WHERE id=%s", (r["id"],))
        conn.execute("DELETE FROM plate_offers WHERE plate_id=%s", (r["id"],))
        conn.after.append(_ads.drop)
        return {"ok": True, "message": f"🧰 {r['num']} снова в кейсе"}


class BuyIn(BaseModel):
    id: int
    price: int


@router.post("/api/plates/buy")
@M.retry_deadlock
def api_buy(data: BuyIn, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        me = player_state(conn, pid)
        r = conn.execute("SELECT * FROM plates WHERE id=%s AND state IN ('npc','sale') FOR UPDATE", (data.id,)).fetchone()
        if not r or (r["state"] == "npc" and r["expires_at"] < utcnow()):
            conn.after.append(_ads.drop)
            raise HTTPException(404, "Опоздал: этот номер уже забрали")
        if r["owner_id"] == pid:
            raise HTTPException(400, "Это твой же номер")
        price = int(r["price"])
        h = _haggle.get((pid, r["id"]))
        if r["state"] == "npc" and h and not h.get("no") and h["until"] > time.time():
            price = h["price"]
        if data.price != price:
            raise HTTPException(409, f"Цена изменилась: теперь {rub(price)}")
        need_space(conn, pid, me)
        a = P.appraise(r["num"])
        if r["state"] == "sale":
            gate(conn, pid, TRADE_LEVEL, "Покупка у игроков")
        # счета меняем по порядку номеров игроков: так две сделки не заблокируют друг друга
        seller = int(r["owner_id"]) if r["owner_id"] else None
        got = price - int(price * P.FEE)
        for who, delta in sorted([(pid, -price)] + ([(seller, got)] if seller else [])):
            pay(conn, who, delta)
        conn.execute("""UPDATE plates SET owner_id=%s, state='own', price=NULL, listed_at=NULL, next_at=NULL, expires_at=NULL, npc=NULL, paid=%s,
                               src='market', got_at=NOW() WHERE id=%s""", (pid, price, r["id"]))
        conn.execute("DELETE FROM plate_offers WHERE plate_id=%s", (r["id"],))
        M.log_transaction(conn, pid, "plates", f"Купил номер {r['num']}", -price)
        mark(conn, pid, r["num"])
        note(conn, pid, r["num"], "buy", price)
        progress.track(conn, pid, "plate_buy")
        if seller:
            sold(conn, seller, r, price, got, R.player_rows(conn, [pid]).get(pid, {}).get("nick") or "Игрок")
        conn.after.append(_ads.drop)
        row = conn.execute("SELECT * FROM plates WHERE id=%s", (r["id"],)).fetchone()
        return {"ok": True, "item": item_view(row), "balance": int(M.player_row(conn, pid)["balance"]), "tier": a["tier"],
                "message": f"🤝 {r['num']} твой за {rub(price)}"}


SOLD = "Продал номер "


def last_sales(conn, pid):
    rows = conn.execute("SELECT title, amount, created_at FROM transactions WHERE player_id=%s AND kind='plates' AND title LIKE %s ORDER BY id DESC LIMIT 6",
                        (pid, SOLD + "%")).fetchall()
    return [{"num": r["title"][len(SOLD):], "money": int(r["amount"]), "at": M.parse_datetime(r["created_at"]).isoformat()} for r in rows]


def sold(conn, pid, r, price, got, who):
    """Продавцу: деньги уже на счету. Говорим в игре, а если его нет — и в боте."""
    M.log_transaction(conn, pid, "plates", f"{SOLD}{r['num']}", got, profit=got - int(r["paid"]))
    if int(r["tier"]) >= 2:                               # мелочь уходит по нескольку штук в минуту: она видна в «Недавно продано»
        M.add_notification(conn, pid, f"🔢 {who} купил твой номер {r['num']} за {rub(price)}. На счёт пришло {rub(got)}")
    progress.track(conn, pid, "plate_sell")
    M.xp_reward(conn, pid, 1 + 2 * int(r["tier"]))
    if int(r["tier"]) >= 3 and not live.is_online(pid):
        text = f"🔢 <b>{html.escape(r['num'])}</b> продан: {html.escape(who)} отдал {rub(price)}.\nДеньги уже на твоём счету в игре."
        conn.after.append(lambda: telegram_admin.notify_user_threadsafe(guard.LOOP, pid, text))


class HaggleIn(BaseModel):
    id: int
    off: int                               # на сколько процентов просим скинуть


HAGGLE_SAY = {"yes": ["Ладно, забирай за {p}", "Уговорил. {p}, и по рукам", "Так и быть, {p}"],
              "mid": ["За столько не отдам. {p}, меньше никак", "Давай посередине: {p}", "Могу скинуть до {p}"],
              "no": ["Смешно. Цена та же, больше не обсуждаем", "За такие деньги себе оставлю", "Нет, цена окончательная"]}


@router.post("/api/plates/haggle")
def api_haggle(data: HaggleIn, x_telegram_init_data: str | None = Header(default=None)):
    """Поторговаться с обычным продавцом. Попытка одна: перегнул — разговор окончен."""
    pid = M.player_id_from_header(x_telegram_init_data)
    off = max(3, min(40, data.off))
    with M.db(quiet=True) as conn:
        gate(conn, pid)
        r = conn.execute("SELECT * FROM plates WHERE id=%s AND state='npc' AND expires_at > NOW()", (data.id,)).fetchone()
        if not r:
            raise HTTPException(404, "Опоздал: этот номер уже забрали")
        key = (pid, r["id"])
        with _haggle_lock:
            if key in _haggle:
                raise HTTPException(400, "Вы уже торговались: второй раз он разговаривать не станет")
            if len(_haggle) > 5000:
                _haggle.clear()
            price, low = int(r["price"]), int(json.loads(r["npc"])["low"])
            want, rng = P.nice(price * (100 - off) / 100), random.random()
            if want >= low:
                got, say = want, "yes"
            elif rng < max(.1, 1.15 - off / 25):         # чем наглее просьба, тем скорее обидится
                got, say = P.nice(max(low, (want + price) / 2)), "mid"
            else:
                got, say = price, "no"
            _haggle[key] = {"no": True} if say == "no" else {"price": got, "until": time.time() + 600}
        return {"ok": True, "result": say, "price": got, "say": random.choice(HAGGLE_SAY[say]).format(p=rub(got))}


# ---------------- покупатели, которых водит игра ----------------
BUYERS = [("🕶️", "Артур на Гелике", "Мне под чёрный цвет, статусный нужен"), ("🧐", "Лев Маркович", "Собираю коллекцию, такого у меня ещё нет"),
          ("💍", "Жених Слава", "Невесте обещал красивый номер к свадьбе"), ("📱", "Блогер Кирилл", "Для контента беру, скину в сторис"),
          ("👷", "Прораб Михалыч", "Бригаде показать, пусть уважают"), ("💅", "Анжелика", "К розовой машинке подойдёт"),
          ("🧔", "Ашот", "Дорогой, для брата беру, не обижай"), ("🏒", "Хоккеист Паша", "Цифры мои счастливые"),
          ("🎩", "Помощник Одного Человека", "Имени не спрашивайте, деньги сразу"), ("🧑‍💼", "Директор автосалона", "На витринную машину повесим"),
          ("🎤", "Рэпер MC Коробка", "Под клип, братан"), ("👴", "Дед Коля", "Внуку на первую машину"),
          ("🏎️", "Стритрейсер Макс", "На тачку для заездов"), ("🧑‍⚖️", "Нотариус Инна", "Люблю, когда всё ровно")]
WAIT = [(2, 5), (2, 6), (3, 9), (6, 18), (18, 50), (45, 130), (130, 420)]       # через сколько минут придёт следующий: дорогие берут редко


def buyers_tick(conn):
    """К выставленным номерам приходят покупатели: устроила цена — берут сразу, нет — предлагают свою."""
    rows = conn.execute("""SELECT * FROM plates WHERE state='sale' AND next_at <= NOW() ORDER BY next_at LIMIT 40 FOR UPDATE SKIP LOCKED""").fetchall()
    for r in rows:
        pid, tier, v = int(r["owner_id"]), int(r["tier"]), worth(r)
        lo, hi = WAIT[tier]
        conn.execute("UPDATE plates SET next_at=%s WHERE id=%s", (utcnow() + timedelta(minutes=random.uniform(lo, hi)), r["id"]))
        u = random.random()
        top = v * (random.uniform(.70, .88) if u < .7 else random.uniform(.88, 1.0) if u < .96 else random.uniform(1.0, P.BUYER_MAX))
        price = int(r["price"])
        icon, name, text = random.choice(BUYERS)
        if price <= top:
            got = price - int(price * P.FEE)
            pay(conn, pid, got)
            conn.execute("DELETE FROM plates WHERE id=%s", (r["id"],))
            conn.execute("DELETE FROM plate_offers WHERE plate_id=%s", (r["id"],))
            sold(conn, pid, r, price, got, f"{icon} {name}")
            note(conn, pid, r["num"], "npc", price)
            conn.after.append(_ads.drop)
            continue
        have = conn.execute("SELECT name FROM plate_offers WHERE plate_id=%s AND until > NOW()", (r["id"],)).fetchall()
        if top < price * .55 or len(have) >= 3 or name in {h["name"] for h in have}:
            continue
        offer = P.nice(top * random.uniform(.84, .95))
        conn.execute("""INSERT INTO plate_offers (plate_id, player_id, name, icon, text, offer, top, until) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                     (r["id"], pid, name, icon, text, offer, P.nice(top), utcnow() + timedelta(hours=random.uniform(1.5, 5))))
        if tier >= 3:                                     # о мелочи не звеним: счётчик предложений и так виден на рынке
            M.add_notification(conn, pid, f"{icon} {name} предлагает {rub(offer)} за номер {r['num']}")
        M.touch(conn, pid)


class OfferIn(BaseModel):
    id: int
    act: str                               # yes | no | more


@router.post("/api/plates/offer")
@M.retry_deadlock
def api_offer(data: OfferIn, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        o = conn.execute("SELECT * FROM plate_offers WHERE id=%s AND player_id=%s AND until > NOW() FOR UPDATE", (data.id, pid)).fetchone()
        r = o and conn.execute("SELECT * FROM plates WHERE id=%s AND owner_id=%s AND state='sale' FOR UPDATE", (o["plate_id"], pid)).fetchone()
        if not o or not r:
            raise HTTPException(404, "Покупатель уже ушёл")
        who = f"{o['icon']} {o['name']}"
        if data.act == "no":
            conn.execute("DELETE FROM plate_offers WHERE id=%s", (o["id"],))
            return {"ok": True, "result": "no"}
        if data.act == "more":
            offer, top, asks = int(o["offer"]), int(o["top"]), int(o["asks"])
            if offer >= top and asks:
                raise HTTPException(400, "Это его потолок, больше не даст")
            if asks and random.random() < .12 + .16 * asks:
                conn.execute("DELETE FROM plate_offers WHERE id=%s", (o["id"],))
                return {"ok": True, "result": "left", "message": f"{who} махнул рукой и ушёл"}
            new = top if top - offer < top * .02 or asks >= 2 else P.nice(offer + (top - offer) * random.uniform(.4, .8))
            new = min(top, max(new, offer))
            conn.execute("UPDATE plate_offers SET offer=%s, asks=asks+1 WHERE id=%s", (new, o["id"]))
            say = f"{who}: ладно, {rub(new)}" if new > offer else f"{who}: {rub(new)}, это мой потолок"
            return {"ok": True, "result": "more", "offer": new, "final": new >= top, "message": say}
        price = int(o["offer"])
        got = price - int(price * P.FEE)
        balance = pay(conn, pid, got)
        conn.execute("DELETE FROM plates WHERE id=%s", (r["id"],))
        conn.execute("DELETE FROM plate_offers WHERE plate_id=%s", (r["id"],))
        sold(conn, pid, r, price, got, who)
        note(conn, pid, r["num"], "npc", price)
        conn.after.append(_ads.drop)
        return {"ok": True, "result": "yes", "money": got, "balance": balance, "message": f"🤝 {r['num']} продан за {rub(price)}, на счёт пришло {rub(got)}"}


# =====================================================================
# ЗАКАЗЫ: каждый день три человека ищут конкретный номер
# =====================================================================
ORDER_PAY = [5_000, 15_000, 40_000]
ORDER_XP = [20, 40, 80]
WHO = [("💍", "Жених Артём", "невесте на свадьбу"), ("🏒", "Хоккеист Паша", "на счастье перед сезоном"), ("👮", "Полковник в отставке", "по старой памяти"),
       ("🧕", "Тётя Зина", "сыну в подарок"), ("🎤", "MC Коробка", "для клипа"), ("👨‍🍳", "Шашлычник Гиви", "на фургон, чтобы клиенты запомнили"),
       ("🧑‍🚀", "Космонавт Юра", "на удачу"), ("🕴️", "Человек в костюме", "кому — не говорит"), ("👨‍⚕️", "Доктор Лев", "на новую машину"),
       ("🎰", "Игрок Валера", "говорит, цифры приснились")]


def orders_for(pid, day, city):
    rng = random.Random(f"orders:{pid}:{day}")
    who = rng.sample(WHO, 3)
    ltr, dig = rng.choice("АВЕКМНОРСТУХ"), rng.choice("123456789")
    town = city if city in P.CITY_REG else "Москва"
    easy = [("city", f"Номер, регион: {P.CITY_REG[town]}", {"reg": P.CITY_REG[town]}), ("first", f"Номер на букву «{ltr}»", {"l": ltr}),
            ("tail", "Две одинаковые буквы в конце, как ААА или ТКК", {}), ("dig", f"В цифрах есть «{dig}»", {"d": dig})]
    mid = [("mirror", "Зеркальные цифры, как 252 или 808", {}), ("sum", "Сумма цифр ровно 21", {}), ("zero", "Ровный десяток: 010, 020 и так до 090", {}),
           ("ladder", "Лесенка: 123, 456, 987 и такие же", {}), ("word", "Серия, которая читается словом: КОТ, УРА, РОК и другие", {})]
    hard = [("same", "Три одинаковые цифры", {}), ("ten", "Первая десятка: от 001 до 009", {}), ("round", "Ровная сотня: 100, 200 и так до 900", {}),
            ("abc", "Три одинаковые буквы, как ААА", {})]
    out = []
    for slot, pool in enumerate((easy, mid, hard)):
        key, text, arg = rng.choice(pool)
        icon, name, why = who[slot]
        out.append({"slot": slot, "key": key, "text": text, "arg": arg, "icon": icon, "name": name, "why": why})
    return out


def order_fits(o, num):
    p = P.parse(num)
    if not p:
        return False
    d, l, k, arg = p["d"], p["l"], o["key"], o["arg"]
    return {"city": lambda: P.REGION.get(p["reg"]) == arg.get("reg"), "first": lambda: l[0] == arg.get("l"), "tail": lambda: l[1] == l[2],
            "dig": lambda: arg.get("d", "?") in d, "mirror": lambda: d[0] == d[2] and d[0] != d[1], "sum": lambda: sum(map(int, d)) == 21,
            "zero": lambda: d[0] == "0" and d[2] == "0" and d[1] != "0", "ladder": lambda: d in ("123", "234", "345", "456", "567", "678", "789",
                                                                                              "987", "876", "765", "654", "543", "432", "321", "210", "012"),
            "word": lambda: l in P.WORDS, "same": lambda: len(set(d)) == 1, "ten": lambda: d[:2] == "00", "round": lambda: d[1:] == "00",
            "abc": lambda: len(set(l)) == 1}[k]()


def order_bonus(slot, level):
    return P.nice(ORDER_PAY[slot] * min(2.0, 1 + max(0, level - 2) / 16))


def orders_view(conn, pid):
    day, p = progress.today_key(), M.player_seen(conn, pid)
    done = {int(r["slot"]): r["paid"] for r in conn.execute("SELECT slot, paid FROM plate_orders WHERE player_id=%s AND day=%s", (pid, day)).fetchall()}
    return [{**{k: o[k] for k in ("slot", "text", "icon", "name", "why")}, "bonus": order_bonus(o["slot"], int(p["level"] or 1)), "xp": ORDER_XP[o["slot"]],
             "done": o["slot"] in done, "paid": done.get(o["slot"])} for o in orders_for(pid, day, p["home_city"])]


@router.get("/api/plates/orders")
def api_orders(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db(quiet=True) as conn:
        gate(conn, pid)
        have = [dict(r) for r in conn.execute("SELECT * FROM plates WHERE owner_id=%s AND state='own' ORDER BY value", (pid,)).fetchall()]
        me, day, p = player_state(conn, pid), progress.today_key(), M.player_seen(conn, pid)
        raw, out = {o["slot"]: o for o in orders_for(pid, day, p["home_city"])}, orders_view(conn, pid)
        tray = [t for t in tray_view(json.loads(me["tray"])) if not t["kept"]]
        for o in out:
            fits = [] if o["done"] else [item_view(r) for r in have if order_fits(raw[o["slot"]], r["num"])] + [t for t in tray if order_fits(raw[o["slot"]], t["num"])]
            o["fits"] = [{"ref": str(f.get("id") or f["ref"]), "num": f["num"], "value": f["value"], "tier": f["tier"]} for f in fits[:6]]
        return {"orders": out, "resets_at": progress.daily_reset_at()}


class OrderIn(BaseModel):
    slot: int
    ref: str


@router.post("/api/plates/order")
@M.retry_deadlock
def api_order(data: OrderIn, x_telegram_init_data: str | None = Header(default=None)):
    """Отдать номер заказчику: полная оценка и надбавка."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        lock_player(conn, pid)
        me, day, p = player_state(conn, pid, lock=True), progress.today_key(), M.player_row(conn, pid)
        o = next((x for x in orders_for(pid, day, p["home_city"]) if x["slot"] == data.slot), None)
        if not o:
            raise HTTPException(404, "Такого заказа нет")
        where, r = by_ref(conn, pid, data.ref, me)
        num = r[1][r[2]]["num"] if where == "tray" else r["num"]
        if not order_fits(o, num):
            raise HTTPException(400, "Этот номер под заказ не подходит")
        money = (P.value_of(num) if where == "tray" else worth(r)) + order_bonus(o["slot"], int(p["level"] or 1))
        if not conn.execute("INSERT INTO plate_orders (player_id, day, slot, paid) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING slot",
                            (pid, day, o["slot"], money)).fetchone():
            raise HTTPException(400, "Этот заказ ты уже закрыл")
        tray = json.loads(me["tray"])
        if where == "tray":
            tray = [t for j, t in enumerate(tray) if j != r[2]]
        else:
            conn.execute("DELETE FROM plates WHERE id=%s", (r["id"],))
            tray = [t for t in tray if t.get("kept") != int(r["id"])]
        conn.execute("UPDATE plate_players SET tray=%s WHERE player_id=%s", (json.dumps(tray, ensure_ascii=False), pid))
        balance = pay(conn, pid, money)
        M.log_transaction(conn, pid, "plates", f"Заказ: номер {num}", money)
        M.xp_reward(conn, pid, ORDER_XP[o["slot"]])
        progress.track(conn, pid, "plate_order")
        return {"ok": True, "money": money, "balance": balance, "message": f"{o['icon']} {o['name']} доволен: +{rub(money)} и {ORDER_XP[o['slot']]} XP"}


# =====================================================================
# ЛОТ ДНЯ: один редкий номер на всю игру, торги до 21:00 по Москве
# =====================================================================
LOT_HOUR, LOT_STEP, LOT_EXTRA = 21, .05, 60
LOT_START = .8                           # с какой доли оценки начинаются торги
LOT_REGIONS = ["77", "777", "97", "99", "177", "197", "199", "78", "98", "95", "05", "23", "16", "61", "66", "50"]


def lot_day(at=None):
    """Торги, которые идут сейчас: до 21:00 — сегодняшние, после — завтрашние."""
    t = (at or utcnow()).astimezone(E.MSK)
    return (t + timedelta(hours=24 - LOT_HOUR)).strftime("%Y-%m-%d")


def lot_end(day):
    return datetime.strptime(day, "%Y-%m-%d").replace(hour=LOT_HOUR, tzinfo=E.MSK).astimezone(timezone.utc)


def lot_row(conn, lock=False):
    """Лот, который сейчас на торгах. Ставка в последнюю минуту продлевает торги, поэтому вчерашний мог ещё не кончиться."""
    q = " FOR UPDATE" if lock else ""
    r = conn.execute("SELECT * FROM plate_lots WHERE NOT done AND ends_at > NOW() ORDER BY day LIMIT 1" + q).fetchone()
    if r:
        return r
    day = lot_day()
    rng = random.SystemRandom()
    tier = rng.choices([5, 6], [65, 35])[0]
    num = fresh(conn, lambda: P.of_tier(rng, tier, rng.choice(LOT_REGIONS)))
    conn.execute("INSERT INTO plate_lots (day, num, start, ends_at) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                 (day, num, P.nice(P.value_of(num) * LOT_START), lot_end(day)))
    conn.after.append(_lot.drop)
    return conn.execute("SELECT * FROM plate_lots WHERE day=%s" + q, (day,)).fetchone()


_lot = live.Keep(10)


def lot_next(r):
    return int(r["start"]) if not r["leader"] else P.nice(int(r["price"]) * (1 + LOT_STEP))


def lot_view(conn, pid):
    r = M.remember(conn, _lot, "now", lambda: dict(lot_row(conn)))
    who = R.player_rows(conn, [r["leader"]]).get(int(r["leader"]), {}).get("nick") if r["leader"] else None
    return {**P.view(r["num"]), "start": int(r["start"]), "now": int(r["price"]) if r["leader"] else None, "next": lot_next(r), "bids": int(r["bids"]),
            "leader": who, "mine": r["leader"] is not None and int(r["leader"]) == pid, "ends_at": r["ends_at"].isoformat(), "at": utcnow().isoformat()}


class BidIn(BaseModel):
    price: int
    num: str                             # на какой номер ставит: в 21:00 лот меняется, и ставка не должна уйти на другой


@router.post("/api/plates/bid")
@M.retry_deadlock
def api_bid(data: BidIn, x_telegram_init_data: str | None = Header(default=None)):
    """Ставка на лот дня. Деньги сразу блокируются, перебили — тут же возвращаются."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid, TRADE_LEVEL, "Ставки на лот дня")
        r = lot_row(conn, lock=True)
        if r["num"] != data.num:
            raise HTTPException(409, "Эти торги уже кончились, на рынке новый лот")
        if r["leader"] is not None and int(r["leader"]) == pid:
            raise HTTPException(400, "Твоя ставка и так последняя")
        need = lot_next(r)
        if data.price < need:
            raise HTTPException(409, f"Уже перебили: теперь от {rub(need)}")
        if data.price > need * 3:
            raise HTTPException(400, "Не горячись: столько сразу не ставят")
        was, back = (int(r["leader"]), int(r["price"])) if r["leader"] is not None else (None, 0)
        for who, delta in sorted([(pid, -data.price)] + ([(was, back)] if was else [])):
            pay(conn, who, delta)
        ends = max(r["ends_at"], utcnow() + timedelta(seconds=LOT_EXTRA))
        conn.execute("UPDATE plate_lots SET price=%s, leader=%s, bids=bids+1, ends_at=%s WHERE day=%s", (data.price, pid, ends, r["day"]))
        M.log_transaction(conn, pid, "plates", f"Ставка на лот дня: {r['num']}", -data.price)
        if was:
            M.log_transaction(conn, was, "plates", f"Ставку на {r['num']} перебили", back)
            M.add_notification(conn, was, f"⚔️ Твою ставку на {r['num']} перебили: теперь {rub(data.price)}. Деньги вернулись")
            if not live.is_online(was):
                text = f"⚔️ Твою ставку на номер <b>{html.escape(r['num'])}</b> перебили: теперь {rub(data.price)}.\nТорги до 21:00 по Москве."
                conn.after.append(lambda: telegram_admin.notify_user_threadsafe(guard.LOOP, was, text))
        progress.track(conn, pid, "plate_bid")
        conn.after.append(_lot.drop)
        return {"ok": True, "message": f"🔨 Ставка принята: {rub(data.price)}", "lot": lot_view(conn, pid), "balance": int(M.player_row(conn, pid)["balance"])}


def lot_tick(conn):
    """Время вышло — номер победителю, даже если кейс полный."""
    for r in conn.execute("SELECT * FROM plate_lots WHERE NOT done AND ends_at <= NOW() FOR UPDATE SKIP LOCKED").fetchall():
        conn.execute("UPDATE plate_lots SET done=TRUE WHERE day=%s", (r["day"],))
        conn.after.append(_lot.drop)
        if not r["leader"]:
            continue
        pid, price, name = int(r["leader"]), int(r["price"]), r["num"]
        if not add_plate(conn, pid, r["num"], paid=price, src="lot"):
            pay(conn, pid, price)                         # такого не бывает: номер забронирован. Но деньги терять нельзя
            M.log_transaction(conn, pid, "plates", f"Лот дня {name} отменён", price)
            continue
        note(conn, pid, r["num"], "lot", price, least=0)
        progress.track(conn, pid, "plate_lot")
        M.xp_reward(conn, pid, 100)
        M.add_notification(conn, pid, f"🏆 Лот дня твой! Номер {name} за {rub(price)} уже в кейсе")
        if not live.is_online(pid):
            text = f"🏆 <b>Лот дня твой!</b>\nНомер <b>{html.escape(name)}</b> за {rub(price)} уже в твоём кейсе."
            conn.after.append(lambda p=pid, t=text: telegram_admin.notify_user_threadsafe(guard.LOOP, p, t))


# =====================================================================
# ФОНОВЫЙ ШАГ
# =====================================================================
def tick():
    """Раз в четверть минуты: новые номера от обычных продавцов, покупатели, лот дня."""
    with M.db(quiet=True) as conn:
        r = conn.execute("""SELECT COUNT(*) FILTER (WHERE state='npc' AND expires_at > NOW()) AS npc, COUNT(*) FILTER (WHERE state='npc' AND expires_at <= NOW()) AS old,
                                   COUNT(*) FILTER (WHERE state='sale' AND next_at <= NOW()) AS due FROM plates WHERE state IN ('npc','sale')""").fetchone()
        if r["old"]:
            conn.execute("DELETE FROM plates WHERE state='npc' AND expires_at <= NOW()")
            conn.after.append(_ads.drop)
        if int(r["npc"]) < NPC_ADS:
            for _ in range(min(12, NPC_ADS - int(r["npc"])) if int(r["npc"]) < NPC_ADS // 2 else 1):
                new_npc(conn)
            conn.after.append(_ads.drop)
        if r["due"]:
            buyers_tick(conn)
        lot_tick(conn)
        lot_row(conn)


def cleanup(conn):
    """Раз в сутки: лента старше месяца и ушедшие предложения."""
    conn.execute("DELETE FROM plate_log WHERE at < NOW() - INTERVAL '30 days' AND tier < 5")
    conn.execute("DELETE FROM plate_offers WHERE until < NOW() - INTERVAL '1 day'")
    conn.execute("DELETE FROM plate_orders WHERE at < NOW() - INTERVAL '7 days'")


# =====================================================================
# ЭКРАНЫ
# =====================================================================
_feed = live.Keep(120)
ACT = {"press": "выбил", "hit": "дожал", "find": "нашёл на машине", "buy": "купил", "lot": "забрал лот дня", "dealer": "сдал", "npc": "продал", "gone": "продал с машиной"}


def feed(conn):
    def load():
        rows = conn.execute("SELECT * FROM plate_log WHERE act IN ('press','hit','find','buy','lot') ORDER BY id DESC LIMIT 24").fetchall()
        who = R.player_rows(conn, [r["player_id"] for r in rows])
        return [{"num": r["num"], "tier": int(r["tier"]), "value": int(r["value"]), "act": r["act"], "say": ACT[r["act"]], "price": int(r["price"]) if r["price"] else None,
                 "id": int(r["player_id"]), "nick": who.get(int(r["player_id"]), {}).get("nick", "Игрок"), "at": r["at"].isoformat()} for r in rows]
    return M.remember(conn, _feed, "all", load)


def album_view(conn, pid):
    got = {r["mark"] for r in conn.execute("SELECT mark FROM plate_marks WHERE player_id=%s", (pid,)).fetchall()}
    out = []
    for s in P.SETS:
        items = [{"k": k, "t": t, "got": k in got} for k, t in s["items"]]
        n = sum(i["got"] for i in items)
        out.append({"id": s["id"], "icon": s["icon"], "title": s["title"], "sub": s["sub"], "money": s["money"], "xp": s["xp"], "items": items, "n": n,
                    "of": len(items), "claimed": f"set:{s['id']}" in got, "ready": n == len(items) and f"set:{s['id']}" not in got})
    return out


def brief(conn, pid):
    """Для главного меню: сколько предложений ждёт и есть ли бесплатные заготовки."""
    r = conn.execute("""SELECT (SELECT COUNT(*) FROM plate_offers WHERE player_id=%(p)s AND until > NOW()) AS offers,
                               (SELECT row_to_json(x) FROM (SELECT free_day, free_used FROM plate_players WHERE player_id=%(p)s) x) AS me""", {"p": pid}).fetchone()
    me = r["me"] or {"free_day": None, "free_used": 0}
    return {"offers": int(r["offers"]), "free": free_left(me)}


@router.get("/api/plates")
def api_home(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        R.ensure_er(conn, pid)
        level = M.feature_level(conn, pid)
        p = M.player_row(conn, pid)
        base = {"level": level, "need": LEVEL, "open": level >= LEVEL, "balance": int(p["balance"]), "tiers": P.TIERS}
        if level < LEVEL:
            return base
        me = player_state(conn, pid)
        tray = json.loads(me["tray"])
        album = album_view(conn, pid)
        return {**base, "cost": P.PRESS_COST, "odds": P.DROP, "from": P.FROM, "regs": P.REG_X, "blat": blat_view(conn), "combos": P.combos()["total"], "mean": P.nice(P.press_mean() * P.DEALER), "free": free_left(me), "free_max": FREE, "keep": int(me["keep"]), "tray": tray_view(tray),
                "cells": P.hits(tray[0]["num"]) if len(tray) == 1 else None, "pressed": int(me["pressed"]),
                "best": P.view(me["best"]) if me["best"] else None, "case": case_count(conn, pid), "slots": int(me["slots"]),
                "offers": brief(conn, pid)["offers"], "orders": orders_view(conn, pid), "feed": feed(conn), "lot": lot_view(conn, pid),
                "album": {"ready": sum(s["ready"] for s in album), "done": sum(s["claimed"] for s in album), "of": len(album)},
                "trade_level": TRADE_LEVEL, "link": M.ref_link(pid), "rub_last": LAST_MONEY, "resets_at": progress.daily_reset_at()}


@router.get("/api/plates/mine")
def api_mine(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        gate(conn, pid)
        me = player_state(conn, pid)
        cars = [dict(c) for c in conn.execute("""SELECT id, name, brand, model, year, city, color, color_hex, body, status, legend, quest, plate, plate_add, price, market_price
                                                 FROM cars WHERE owner_id=%s AND status IN ('owned','listed') ORDER BY id DESC""", (pid,)).fetchall()]
        settle_cars(conn, pid, cars)
        rows = conn.execute("SELECT * FROM plates WHERE owner_id=%s ORDER BY value DESC", (pid,)).fetchall()
        sale = {x["id"]: x for x in my_ads(conn, [r for r in rows if r["state"] == "sale"])}
        names = {c["id"]: c["name"] for c in cars}
        items = [sale.get(r["id"]) or item_view(r, car=names.get(r["car_id"])) for r in rows]
        for i in items:
            i["suits"] = P.suits(i["num"], 3) if i["state"] in ("own", "me") else []
        return {"items": items, "slots": int(me["slots"]), "used": sum(r["state"] in ("own", "sale") for r in rows), "expand": expand_price(me), "keep": int(me["keep"]),
                "ads": len(sale), "ads_max": ads_max(M.feature_level(conn, pid)), "fee": P.FEE,
                "cars": [{**{k: c[k] for k in ("id", "name", "brand", "model", "year", "color", "color_hex", "body", "status", "city")},
                          "plate": car_plate_view(c), "locked": bool(c["legend"] or c["quest"])} for c in cars]}


@router.get("/api/plates/fit")
def api_fit(id: int, x_telegram_init_data: str | None = Header(default=None)):
    """Куда поставить номер: сколько он добавит к цене каждой машины."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        r = my_plate(conn, pid, id, ("own", "me"), lock=False)
        cars = [dict(c) for c in conn.execute("SELECT * FROM cars WHERE owner_id=%s AND status IN ('owned','listed') AND legend IS NULL AND quest IS NULL ORDER BY id DESC",
                                              (pid,)).fetchall()]
        settle_cars(conn, pid, cars)
        out = []
        for c in cars:
            add, why, capped = P.car_bonus(r["num"], M.car_base(c), c["brand"], c["model"], r["cap"])
            out.append({"id": c["id"], "name": c["name"], "brand": c["brand"], "model": c["model"], "year": c["year"], "color_hex": c["color_hex"], "body": c["body"],
                        "add": add, "match": why, "capped": capped, "listed": c["status"] == "listed", "plate": car_plate_view(c)})
        out.sort(key=lambda x: (x["listed"], -x["add"]))
        return {"cars": out, "suits": P.suits(r["num"], 6)}


@router.get("/api/plates/album")
def api_album(x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db(quiet=True) as conn:
        gate(conn, pid)
        return {"sets": album_view(conn, pid)}


class SetIn(BaseModel):
    id: str


@router.post("/api/plates/album/claim")
@M.retry_deadlock
def api_album_claim(data: SetIn, x_telegram_init_data: str | None = Header(default=None)):
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        s = next((x for x in album_view(conn, pid) if x["id"] == data.id), None)
        if not s or not s["ready"]:
            raise HTTPException(400, "Награда уже получена" if s and s["claimed"] else "Серия ещё не собрана")
        if not conn.execute("INSERT INTO plate_marks (player_id, mark) VALUES (%s,%s) ON CONFLICT DO NOTHING RETURNING mark", (pid, f"set:{s['id']}")).fetchone():
            raise HTTPException(400, "Награда уже получена")
        balance = pay(conn, pid, s["money"])
        M.log_transaction(conn, pid, "plates", f"Серия «{s['title']}» собрана", s["money"])
        M.xp_reward(conn, pid, s["xp"])
        progress.track(conn, pid, "plate_sets")
        return {"ok": True, "balance": balance, "message": f"{s['icon']} Серия «{s['title']}» собрана: +{rub(s['money'])} и {s['xp']} XP"}


_top = live.Keep(60)


@router.get("/api/plates/top")
def api_top(x_telegram_init_data: str | None = Header(default=None)):
    """Самые дорогие номера игры и у кого они."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db(quiet=True) as conn:
        gate(conn, pid)

        def load():
            rows = conn.execute("SELECT id, num, owner_id, state FROM plates WHERE owner_id IS NOT NULL ORDER BY value DESC, id LIMIT 30").fetchall()
            who = R.player_rows(conn, [r["owner_id"] for r in rows])
            return [{**P.view(r["num"]), "owner": int(r["owner_id"]), "nick": who.get(int(r["owner_id"]), {}).get("nick", "Игрок"), "state": r["state"], "id": r["id"]} for r in rows]
        rows = M.remember(conn, _top, "all", load)
        return {"items": [{**r, "mine": r["owner"] == pid} for r in rows], "feed": feed(conn), "blat": blat_view(conn)}


@router.get("/api/plates/combos")
def api_combos(x_telegram_init_data: str | None = Header(default=None)):
    """Все комбинации и множители регионов: и для списка, и для выбора региона."""
    pid = M.player_id_from_header(x_telegram_init_data)
    with M.db(quiet=True) as conn:
        home = M.player_seen(conn, pid)["home_city"]
    return {**P.combos(), "home": P.CITY_CODES.get(home or "Москва", []), "cost": P.PRESS_COST}


@router.get("/api/plates/story")
def api_story(num: str = Query(max_length=20), x_telegram_init_data: str | None = Header(default=None)):
    """История номера: кто выбил, кому и за сколько ушёл."""
    pid = M.player_id_from_header(x_telegram_init_data)
    a = P.appraise(num)
    if not a:
        raise HTTPException(404, "Такого номера нет")
    with M.db(quiet=True) as conn:
        gate(conn, pid)
        rows = conn.execute("SELECT * FROM plate_log WHERE num=%s ORDER BY id DESC LIMIT 12", (num,)).fetchall()
        who = R.player_rows(conn, [r["player_id"] for r in rows if r["player_id"]])
        return {**P.view(num), "suits": P.suits(num, 6), "story": [{"say": ACT.get(r["act"], r["act"]), "nick": who.get(int(r["player_id"] or 0), {}).get("nick", "Игрок"),
                                                                   "price": int(r["price"]) if r["price"] else None, "at": r["at"].isoformat()} for r in rows]}
