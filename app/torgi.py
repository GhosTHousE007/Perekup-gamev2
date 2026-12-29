"""Онлайн-торги: пять залов в день, ставят только живые игроки.

Зал общий для всех: лоты и ход торгов лежат в mp_sessions, каждый запрос «докручивает» их до текущей секунды.
Смотреть может любой, ставить — с билетом. Билет — это залог: ничего не выиграл, деньги вернутся.
За 15 минут до начала бот пишет всем игрокам, а после последнего зала в канал уходит один пост — итог дня.

Телефоны в зале не спрашивают сервер по кругу: запрос ждёт, пока что-нибудь поменяется, и все получают одну и ту же
заготовленную страницу (своё — баланс и табличка — едет в заголовке). Иначе слабый сервер не выдержал бы полный зал.
"""
import asyncio
import gzip
import html
import json
import os
import random
import re
import secrets
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta

import aiohttp
from fastapi import APIRouter, Header, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from . import auction, car_catalog, guard, live, progress, telegram_admin
from . import empire as E
from . import empire_routes as R
from . import main as M

router = APIRouter()

PARK_MAX = 5                    # столько выигранных машин подождут на стоянке, если гараж полный
XP_WIN, XP_TRY = 80, 50         # опыт за выигранный лот и за участие (была хоть одна ставка)
DAY_FROM, DAY_TO = (22, 20), 12  # итог дня: не раньше 22:20 и пока не начались торги следующего дня (сервер мог спать)
FEED = 12                       # последних покупок в ленте
PADDLE_COLORS = ["#5b8def", "#3ccf7a", "#e04b6b", "#a66cf0", "#2bb6b0", "#d4a72c", "#e0703d", "#8a96a8"]
rub, utcnow = R.rub, R.utcnow


# =====================================================================
# ТАБЛИЦЫ И НАСТРОЙКИ
# =====================================================================
def init_tables(conn):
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
    # paid — залог за билет (0 — первый, бесплатный), back — сколько вернули после торгов
    M.add_column(conn, "mp_regs", "paid", "BIGINT")
    M.add_column(conn, "mp_regs", "back", "BIGINT")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS mp_sales (
            hour TEXT NOT NULL, i INTEGER NOT NULL, player_id BIGINT NOT NULL, name TEXT NOT NULL, price BIGINT NOT NULL,
            legend TEXT, hidden BOOLEAN NOT NULL DEFAULT FALSE, at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (hour, i)
        )""")
    conn.execute("CREATE INDEX IF NOT EXISTS mp_sales_at ON mp_sales (at DESC)")
    # рассылка «торги через 15 минут»: докуда дошли (сервер перезапустился — продолжим, а не начнём сначала)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS mp_cast (
            hour TEXT PRIMARY KEY, stage INTEGER NOT NULL DEFAULT 0, last_id BIGINT NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0,
            dead INTEGER NOT NULL DEFAULT 0, done BOOLEAN NOT NULL DEFAULT FALSE, worker TEXT, beat TIMESTAMPTZ, at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )""")
    # muted — игрок выключил напоминания, dead_at — бот не может ему написать (не запускал бота или заблокировал)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bot_state (
            player_id BIGINT PRIMARY KEY, muted BOOLEAN NOT NULL DEFAULT FALSE, dead_at TIMESTAMPTZ
        )""")
    M.add_column(conn, "bot_state", "ok_at", "TIMESTAMPTZ")       # когда последний раз убедились, что писать можно
    M.add_column(conn, "bot_state", "gift_at", "TIMESTAMPTZ")     # когда забрал подарок за уведомления: он один на игрока
    conn.execute("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    conn.execute("INSERT INTO app_settings (key, value) VALUES ('mp_secret', %s) ON CONFLICT DO NOTHING", (secrets.token_hex(16),))
    if conn.execute("INSERT INTO app_settings (key, value) VALUES ('mp_past', '1') ON CONFLICT DO NOTHING RETURNING key").fetchone():
        remember_past(conn)


def remember_past(conn):
    """Один раз: прошлые покупки — в ленту и в достижения, чтобы у тех, кто уже ходил на торги, ничего не обнулилось."""
    for row in conn.execute("SELECT hour, lots, state FROM mp_sessions ORDER BY hour DESC LIMIT 60").fetchall():
        lots, st = json.loads(row["lots"]), json.loads(row["state"])
        for ls in st["lots"]:
            res = ls.get("result") or {}
            if ls["status"] == "sold" and res.get("winner"):
                lot = lots[ls["i"]]
                conn.execute("""INSERT INTO mp_sales (hour, i, player_id, name, price, legend, hidden, at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                                ON CONFLICT DO NOTHING""", (row["hour"], ls["i"], int(res["winner"]), lot["name"], int(res["price"]), lot.get("legend"),
                                                            bool(lot.get("hidden")), E.mp_start(row["hour"]) + timedelta(seconds=30 * (ls["i"] + 1))))
    for key, extra in (("mp_win", ""), ("mp_legend", "AND substr(title, 15) = ANY(%(names)s)")):
        conn.execute(f"""
            INSERT INTO player_counters (player_id, key, day, value)
            SELECT player_id, %(key)s, '', COUNT(*) FROM transactions
            WHERE kind='buy' AND title LIKE 'Онлайн-торги: %%' {extra} GROUP BY player_id
            ON CONFLICT (player_id, key, day) DO NOTHING""", {"key": key, "names": [lg["name"] for lg in E.LEGENDS]})


_settings = live.Keep(300)


def setting(conn, key):
    return M.remember(conn, _settings, key, lambda: (
        conn.execute("SELECT value FROM app_settings WHERE key=%s", (key,)).fetchone() or {}).get("value"))


def set_setting(conn, key, value):
    if value is None:
        conn.execute("DELETE FROM app_settings WHERE key=%s", (key,))
    else:
        conn.execute("INSERT INTO app_settings (key, value) VALUES (%s,%s) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", (key, value))
    conn.after.append(lambda: _settings.drop(key))


# =====================================================================
# ЛОТЫ И ХОД ТОРГОВ
# =====================================================================
def mp_label(hour):
    return E.mp_start(hour).strftime("%H:00")


def mp_t(hour):
    """Секунды от начала торгов (до начала — отрицательные)."""
    return (utcnow() - E.mp_start(hour)).total_seconds()


def mp_hours():
    """Последний начавшийся зал и два следующих: в них можно войти и взять билет."""
    return E.mp_halls(n=2, back=1)


def build_lots(conn, hour):
    again = None
    if E.mp_is_prime(hour) and not E.mp_is_big(hour):
        # вчерашнюю обещанную легенду никто не купил — сегодня в 20:00 она же, но дешевле
        was = conn.execute("SELECT lots, state FROM mp_sessions WHERE hour=%s",
                           (E.mp_key(E.mp_start(hour) - timedelta(days=1)),)).fetchone()
        top = json.loads(was["lots"])[-1] if was else {}
        if top.get("legend") and top.get("rules") and json.loads(was["state"])["lots"][-1]["status"] == "unsold":
            again = {"legend": top["legend"], "start": top["start"]}
    return E.mp_catalog(hour, setting(conn, "mp_secret"), M.CONDITION_FACTOR, M.DEFECTS, car_catalog.make_listing,
                        auction.SOURCES, car_catalog.CATALOG, again)


def _outdated(row, hour):
    """Каталог собран по старым правилам, а торги ещё не начались."""
    return mp_t(hour) < -1 and f'"rules": {E.MP_RULES}' not in row["lots"]


def mp_session(conn, hour, lock=False):
    q = "SELECT * FROM mp_sessions WHERE hour=%s" + (" FOR UPDATE" if lock else "")
    row = conn.execute(q, (hour,)).fetchone()
    if row and not _outdated(row, hour):
        return row
    lots, state = json.dumps(build_lots(conn, hour), ensure_ascii=False), json.dumps(E.mp_new_state())
    if row:
        conn.execute("UPDATE mp_sessions SET lots=%s, state=%s WHERE hour=%s AND lots=%s", (lots, state, hour, row["lots"]))
    else:
        conn.execute("INSERT INTO mp_sessions (hour, lots, state, created_at) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                     (hour, lots, state, M.now()))
    return conn.execute(q, (hour,)).fetchone()


# Меняется зал только от ставок и ударов молотка: между ними хватает памяти.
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


def _changed(hour):
    """После commit: забыть старый ход торгов и разбудить всех, кто смотрит зал."""
    _sessions.drop(hour)
    hall = _halls.get(hour)
    if hall:
        hall.poke()


def _roll(conn, hour, lots, st, t):
    """Докрутить торги под блокировкой: удары молотка, а после последнего — расчёт."""
    closed = E.mp_advance(st, t, lambda ls: mp_close(conn, hour, lots[ls["i"]], ls))
    if closed and E.mp_current(st) is None:
        mp_finish(conn, hour, st)
    return closed


def mp_sync(conn, hour, skip_locked=False):
    """Торги на эту секунду. Если лот пора закрыть — закрываем под блокировкой и сохраняем."""
    lots, st = mp_read(conn, hour)
    t = mp_t(hour)
    if E.mp_advance(st, t) != "due":
        return lots, st, t
    conn.after.append(lambda: _changed(hour))
    row = conn.execute("SELECT * FROM mp_sessions WHERE hour=%s FOR UPDATE" + (" SKIP LOCKED" if skip_locked else ""),
                       (hour,)).fetchone()
    if not row:
        return lots, st, t                       # закрывает другой запрос
    st, t = json.loads(row["state"]), mp_t(hour)
    if _roll(conn, hour, lots, st, t):
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (json.dumps(st, ensure_ascii=False), hour))
    return lots, st, t


def parked_count(conn, pid):
    return int(conn.execute("SELECT COUNT(*) AS n FROM cars WHERE owner_id=%s AND status='parked'", (pid,)).fetchone()["n"])


def garage_full(conn, pid):
    return M.garage_count(conn, pid) >= M.slots_for(conn, pid)


def mp_close(conn, hour, lot, ls):
    """Удар молотка. Деньги победителя уже заблокированы ставкой — отдаём ему машину."""
    if not ls["leader"]:
        ls["status"], ls["result"] = "unsold", {"winner": None, "price": None}
        return
    pid, price = int(ls["leader"]), int(ls["price"])
    p = M.player_row(conn, pid)
    city = p["home_city"] or p["city"] or "Москва"
    # Легенда, которой ещё нет в музее победителя, едет прямо на постамент и места в гараже не занимает.
    to_museum = bool(lot.get("legend")) and not conn.execute(
        "SELECT 1 FROM museum WHERE player_id=%s AND legend=%s", (pid, lot["legend"])).fetchone()
    # Вторая такая же — обычная машина: её можно продать, но не дороже, чем примерно за неё отдали.
    twin = bool(lot.get("legend")) and not to_museum
    value = min(lot["value"], M.round_price(max(price, lot["start"]) * 1.15, 50_000)) if twin else lot["value"]
    parked = not to_museum and garage_full(conn, pid)
    car = conn.execute("""
        INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, seller_name, description,
                          hidden_defects, brand, model, body, gearbox, color, color_hex, city, owners, photos, tag,
                          market_price, purchase_price, known_defects, price_city, legend)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'Онлайн-торги',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'',%s,%s,'[]',%s,%s)
        RETURNING id
    """, (pid, lot["name"], lot["year"], lot["mileage"], lot["condition"], value, M.round_price(value * 0.85, 5000),
          "parked" if parked else "owned",
          f"Куплен на онлайн-торгах ({lot['source'].lower()}). Продавался как есть, без осмотра.",
          json.dumps(lot["defects"], ensure_ascii=False), lot["brand"], lot["model"], lot["body"], lot["gearbox"],
          lot["color"], lot["color_hex"], city, lot["owners"], 8, value, price, city,
          lot["legend"] if to_museum else None)).fetchone()
    ls["status"], ls["result"], ls["car_id"] = "sold", {"winner": pid, "price": price}, car["id"]
    conn.execute("""INSERT INTO mp_sales (hour, i, player_id, name, price, legend, hidden) VALUES (%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT DO NOTHING""", (hour, ls["i"], pid, lot["name"], price, lot.get("legend"), bool(lot.get("hidden"))))
    conn.after.append(_feed.drop)
    M.log_transaction(conn, pid, "buy", f"Онлайн-торги: {lot['name']}", -price, car_id=car["id"])
    progress.track(conn, pid, "buy")
    progress.track(conn, pid, "buy_price", price, mode="max")
    progress.track(conn, pid, "mp_win")
    if lot.get("legend"):
        progress.track(conn, pid, "mp_legend")
    M.xp_reward(conn, pid, XP_WIN)
    what = f"«Тёмная лошадка» оказалась: {lot['name']}" if lot.get("hidden") else lot["name"]
    if to_museum:
        R.put_in_museum(conn, pid, lot["legend"], car["id"])
        where = f"🏛️ Легенда встала на постамент в музее и стоит в гараже, г. {city}"
    elif parked:
        where = "🅿️ Гараж полный, поэтому машина ждёт на стоянке торгов: Аукцион → Онлайн"
    else:
        where = f"Машина уже в гараже, г. {city}" + (". Такая легенда у тебя уже есть, эту можно продать" if twin else "")
    M.add_notification(conn, pid, f"🌐 Онлайн-торги {mp_label(hour)}: лот твой! {what} за {rub(price)}. {where}")
    for other in {b[1] for b in ls["bids"]} - {pid}:
        M.add_notification(conn, int(other), f"🌐 Онлайн-торги {mp_label(hour)}: {what} ушёл другому игроку за {rub(price)}")


def mp_finish(conn, hour, st):
    """Зал закончился: залог — тем, кто ничего не выиграл, опыт — всем, кто ставил."""
    sold = [ls for ls in st["lots"] if ls["status"] == "sold"]
    winners = {int(ls["leader"]) for ls in sold}
    bidders = {int(b[1]) for ls in st["lots"] for b in ls["bids"]}
    label = mp_label(hour)
    back = {int(r["player_id"]): int(r["back"]) for r in conn.execute("""
        UPDATE mp_regs SET back=COALESCE(paid, %s) WHERE hour=%s AND back IS NULL AND NOT (player_id = ANY(%s))
        RETURNING player_id, back""", (E.MP_TICKET, hour, list(winners))).fetchall()}
    for pid in sorted(set(back) | bidders):          # по порядку: так две записи не заблокируют друг друга
        money, xp = back.get(pid, 0), XP_TRY if pid in bidders else 0
        if money:
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (money, pid))
            M.log_transaction(conn, pid, "auction", f"Залог за торги {label} вернулся", money)
        if xp:
            M.xp_reward(conn, pid, xp)
        if pid in back and (money or xp):
            M.add_notification(conn, pid, f"🎟️ Онлайн-торги {label}: в этот раз без покупки."
                                          + (f" Залог {rub(money)} снова на счету." if money else "")
                                          + (f" +{xp} XP за участие" if xp else ""))


def drop_old_hours(conn):
    """Торги идут пять раз в день. Билеты на часы, которых больше нет, — вернуть."""
    for r in conn.execute("""
            UPDATE mp_regs SET back=COALESCE(paid, %s) WHERE hour > %s AND back IS NULL AND NOT (right(hour, 2)::int = ANY(%s))
            RETURNING player_id, hour, back""",
                          (E.MP_TICKET, E.mp_key(datetime.now(E.MSK)), list(E.MP_HALLS))).fetchall():
        pid = int(r["player_id"])
        conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (r["back"], pid))
        M.log_transaction(conn, pid, "auction", f"Билет на торги {mp_label(r['hour'])} вернули", int(r["back"]))
        M.add_notification(conn, pid, f"🎟️ Онлайн-торги теперь идут пять раз в день: {', '.join(f'{h}:00' for h in E.MP_HALLS)} по Москве. "
                                      f"Билет на {mp_label(r['hour'])} отменён, {rub(r['back'])} снова на счету")
        conn.after.append(lambda h=r["hour"]: _tickets.drop(h))


_born = time.monotonic()


def mp_tick(conn):
    """Фоновый поток: закрыть лоты, даже если в зале никого нет (машина должна приехать к победителю, залог — вернуться), —
    и даже если сервер несколько часов спал, потому что никто не играл."""
    if time.monotonic() - _born < 900:
        drop_old_hours(conn)                 # первые минуты рядом дорабатывает прошлая версия и может продать старый билет
    if _open["hours"] is None:
        since = E.mp_key(datetime.now(E.MSK) - timedelta(days=2))
        _open["hours"] = {r["hour"] for r in conn.execute("""
            SELECT hour, state FROM mp_sessions s WHERE hour >= %s AND EXISTS
                (SELECT 1 FROM mp_regs r WHERE r.hour=s.hour AND r.back IS NULL)""", (since,)).fetchall()
                          if E.mp_current(json.loads(r["state"])) is not None}
    for hour in sorted(_open["hours"]):
        if mp_t(hour) >= 0 and E.mp_current(mp_sync(conn, hour, skip_locked=True)[1]) is None:
            conn.after.append(lambda h=hour: _open["hours"].discard(h))


# =====================================================================
# ЗАЛ: общий вид для всех, кто смотрит
# =====================================================================
HOLD = 12.0                     # столько запрос ждёт новостей; не дождался — телефон спросит снова
SLOW = 1.5                      # зрителям без билета — не чаще: ставки в горячем зале идут каждую секунду
WATCHING = 25.0                 # кто отметился за столько секунд — в зале


class Hall:
    """Вид зала, один на всех: собираем его, только когда что-то поменялось, и будим тех, кто ждёт.

    Будим, когда новый вид уже ГОТОВ (номер v вырос), а не когда о переменах только узнали: иначе проснувшийся увидел бы
    старый номер и уснул снова, пропустив ставку."""

    def __init__(self, hour):
        self.hour = hour
        # номер вида растёт и после перезапуска сервера — телефон поймёт, что новый ответ свежее
        self.v, self.body, self.packed = int(time.time() * 10), b"", b""
        self.until, self.dirty, self.made, self.people = -1e9, True, 0.0, 0
        self.lock = threading.Lock()
        self.seen = {}                       # игрок → когда смотрел в последний раз
        self.waiting, self.task = 0, None    # сколько запросов ждут новостей и сборка вида, которая уже идёт
        self.fast, self.slow = asyncio.Event(), asyncio.Event()
        self.slow_at, self.slow_soon = 0.0, False

    def watching(self):
        cut = time.monotonic() - WATCHING
        for p in [p for p, t in list(self.seen.items()) if t < cut]:
            self.seen.pop(p, None)
        return len(self.seen)

    def stale(self):
        if self.dirty or mp_t(self.hour) >= self.until:
            return True
        # пока ждём начала, показываем, как собираются люди
        return time.monotonic() - self.made > 4 and self.watching() != self.people

    def refresh(self):
        with self.lock:
            if not self.stale():
                return
            self.dirty, self.people = False, self.watching()
            try:
                with M.db(quiet=True) as conn:
                    lots, st, t = mp_sync(conn, self.hour)
                    view = hall_view(conn, self.hour, lots, st, t, self.people)
            except BaseException:
                self.dirty = True
                raise
            body = json.dumps(view, ensure_ascii=False, separators=(",", ":")).encode()
            until = E.mp_until(st)
            self.until = until if until > t else t + 0.4       # лот закрывает кто-то другой — заглянем через миг
            self.made = time.monotonic()
            if body != self.body:
                self.body, self.packed, self.v = body, gzip.compress(body, 5, mtime=0), self.v + 1
                self._soon(self._wake)

    async def fresh(self):
        """Собрать новый вид — один раз на всех, кто его сейчас просит."""
        if self.task is None or self.task.done():
            self.task = asyncio.ensure_future(run_in_threadpool(self.refresh))
        await asyncio.shield(self.task)

    def poke(self):
        """Из любого потока: в зале что-то поменялось."""
        self.dirty = True
        self._soon(self._renew)

    @staticmethod
    def _soon(fn):
        loop = guard.LOOP
        if loop and loop.is_running():
            loop.call_soon_threadsafe(fn)

    def _renew(self):
        if self.waiting and self.stale() and (self.task is None or self.task.done()):
            self.task = asyncio.ensure_future(run_in_threadpool(self.refresh))
            self.task.add_done_callback(self._renewed)

    def _renewed(self, task):
        if not task.cancelled() and task.exception():          # база моргнула — попробуем ещё раз
            print(f"[MP HALL] {type(task.exception()).__name__}")
            asyncio.get_running_loop().call_later(1, self._renew)
        elif self.dirty:                                       # пока собирали, поменялось снова
            self._renew()

    def _wake(self):
        old, self.fast = self.fast, asyncio.Event()
        old.set()
        left = self.slow_at + SLOW - time.monotonic()
        if left <= 0:
            self._wake_slow()
        elif not self.slow_soon:
            self.slow_soon = True
            asyncio.get_running_loop().call_later(left, self._wake_slow)

    def _wake_slow(self):
        self.slow_at, self.slow_soon = time.monotonic(), False
        old, self.slow = self.slow, asyncio.Event()
        old.set()


_halls = {}


def hall_of(hour):
    hall = _halls.get(hour)
    if hall is None:
        if hour not in mp_hours():
            raise HTTPException(404, "Эти торги уже закончились")
        for old in [h for h in list(_halls) if h < E.mp_halls(n=1, back=3)[0]]:
            _halls.pop(old, None)
        hall = _halls.setdefault(hour, Hall(hour))
    return hall


def recheck():
    """Рядом дорабатывает прошлая версия сервера: всё, что она записала, увидим сразу."""
    _open["hours"] = None
    for hall in list(_halls.values()):
        hall.poke()


def hall_view(conn, hour, lots, st, t, people):
    regs = mp_tickets(conn, hour)
    ids = set(regs) | {b[1] for ls in st["lots"] for b in ls["bids"]} \
        | {ls["result"]["winner"] for ls in st["lots"] if ls.get("result") and ls["result"]["winner"]}
    info = R.player_rows(conn, ids)

    def who(pid):
        if pid is None:
            return None
        pid = int(pid)
        return {"pid": pid, "name": info.get(pid, {}).get("nick", "Игрок"), "paddle": regs.get(pid, 0),
                "color": PADDLE_COLORS[pid % len(PADDLE_COLORS)]}

    prime, out, live_lot = E.mp_is_prime(hour), [], None
    for ls in st["lots"]:
        res = ls.get("result")
        # «лошадку», которую никто не купил, увозят под покрывалом: что это было — секрет
        out.append({**E.mp_public(lots[ls["i"]], reveal=ls["status"] == "sold", prime=prime), "status": ls["status"], "price": ls["price"],
                    "winner": who(res["winner"]) if res else None})
    cur = E.mp_current(st)
    if cur:
        lot = lots[cur["i"]]
        live_lot = {"i": cur["i"], "status": cur["status"], "open": cur["open"], "deadline": cur["deadline"], "price": cur["price"],
                    "leader": who(cur["leader"]), "n": len(cur["bids"]),
                    "bids": [{"who": who(b[1]), "price": b[2]} for b in cur["bids"][-12:]],
                    "bidders": [who(p) for p in regs][:16],
                    "next_price": E.mp_next_price(cur, lot, 1), "next3": E.mp_next_price(cur, lot, 3), "step": E.mp_step(lot, cur["price"])}
    return {**E.mp_view(hour), "online": True, "status": "waiting" if t < 0 else ("done" if cur is None else "live"),
            "city": "Онлайн-торги", "day": hour, "start_label": mp_label(hour), "lots": out, "live": live_lot,
            "players": len(regs), "people": people, "next": E.mp_view(E.mp_halls(n=1)[0]),
            "counts": {"intro": E.MP_INTRO, "count": E.MP_COUNT, "after": E.MP_AFTER, "open": E.MP_OPEN}}


def personal(conn, me, hour):
    """Своё для игрока в зале: табличка, деньги, до какой цены пускает уровень, сколько стоит билет."""
    row = M.player_seen(conn, me)
    paddle = mp_tickets(conn, hour).get(me)
    return {"pid": me, "paddle": paddle, "balance": int(row["balance"]), "cap": progress.price_cap(int(row["level"] or 1)),
            "ticket": 0 if paddle else ticket_price(conn, me)}


def _peek_personal(me, hour):
    """То же самое, но только если всё уже в памяти: тогда к базе и в другой поток можно не ходить."""
    row, regs = M._rows.peek(me), _tickets.peek(hour)
    if row is None or regs is None:
        return None
    paddle, price = regs.get(me), _first.peek(me)
    if not paddle and price is None:
        return None
    return {"pid": me, "paddle": paddle, "balance": int(row["balance"]), "cap": progress.price_cap(int(row["level"] or 1)),
            "ticket": 0 if paddle else price}


def hall_response(hall, mine, accept):
    packed = "gzip" in (accept or "")
    head = {"cache-control": "no-store", "vary": "accept-encoding", "x-t": f"{mp_t(hall.hour):.2f}", "x-v": str(hall.v),
            "x-me": json.dumps(mine, separators=(",", ":"))}
    if packed:
        head["content-encoding"] = "gzip"
    return Response(hall.packed if packed else hall.body, media_type="application/json", headers=head)


_passes = {}                    # подпись Telegram → (игрок, до какого времени верим без новой проверки)


async def player_of(raw):
    hit = _passes.get(raw)
    if hit and hit[1] > time.monotonic() and hit[0] not in M.BANNED:
        return hit[0]
    pid = await run_in_threadpool(M.player_id_from_header, raw)
    if len(_passes) > 5000:
        _passes.clear()
    _passes[raw] = (pid, time.monotonic() + 60)
    return pid


@router.get("/api/mp/hall")
async def api_mp_hall(request: Request, hour: str = Query(...), v: int = Query(default=0),
                      x_telegram_init_data: str | None = Header(default=None)):
    """Зал. v — какой вид уже есть у телефона: ответим, когда появится новый (или через HOLD секунд — «ничего нового»)."""
    me = await player_of(x_telegram_init_data)
    hall = hall_of(hour)
    end = time.monotonic() + HOLD

    def mine():
        with M.db(quiet=True) as conn:
            return personal(conn, me, hour)

    while True:
        hall.seen[me] = time.monotonic()
        if hall.stale():
            await hall.fresh()
        info = _peek_personal(me, hour) or await run_in_threadpool(mine)
        if hall.v != v:
            return hall_response(hall, info, request.headers.get("accept-encoding"))
        left = end - time.monotonic()
        if left <= 0:
            return Response(status_code=204, headers={"cache-control": "no-store", "x-t": f"{mp_t(hour):.2f}", "x-v": str(hall.v)})
        event = hall.fast if info["paddle"] else hall.slow
        t = mp_t(hour)
        nap = min(left if t >= 0 else min(left, 4.5), max(0.05, hall.until - t) + random.uniform(0, .08))
        hall.waiting += 1
        try:
            await asyncio.wait_for(event.wait(), nap)
        except asyncio.TimeoutError:
            pass
        finally:
            hall.waiting -= 1


# =====================================================================
# БИЛЕТ, СТАВКА, СТОЯНКА
# =====================================================================
class MpHourInput(BaseModel):
    hour: str


class MpBidInput(BaseModel):
    hour: str
    jump: int = 1


class MpCarInput(BaseModel):
    car_id: int


class MpNotifyInput(BaseModel):
    on: bool


_first = live.personal(3600)          # игрок → сколько стоит его следующий билет: 0, пока ни одного не брал


def ticket_price(conn, pid):
    return M.remember(conn, _first, pid, lambda: E.MP_TICKET if conn.execute(
        "SELECT 1 FROM mp_regs WHERE player_id=%s LIMIT 1", (pid,)).fetchone() else 0)


@router.post("/api/mp/register")
def api_mp_register(data: MpHourInput, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        if data.hour not in mp_hours():
            raise HTTPException(400, "Билетов на эти торги уже нет")
        lots, st, t = mp_sync(conn, data.hour)
        if E.mp_current(st) is None:
            raise HTTPException(400, "Эти торги уже закончились — бери билет на следующие")
        taken = {int(r["paddle"]) for r in conn.execute("SELECT paddle FROM mp_regs WHERE hour=%s", (data.hour,)).fetchall()}
        paddle = random.Random(f"pad:{data.hour}:{me}").choice([n for n in range(3, 1000) if n not in taken][:200])
        cap = progress.price_cap(M.player_level(conn, me))
        if cap is not None and cap <= E.MP_MIN_START:
            raise HTTPException(403, f"🔒 Машины на торгах от {M.money_text(E.MP_MIN_START)} ₽, а такие ставки открываются на "
                                     f"{progress.level_for_price(E.MP_MIN_START)} уровне. Смотреть можно и без билета")
        label, price = mp_label(data.hour), ticket_price(conn, me)
        M.charge(conn, me, price, f"Залог за билет на торги {label}", kind="auction")
        if not conn.execute("INSERT INTO mp_regs (hour, player_id, paddle, created_at, paid) VALUES (%s,%s,%s,%s,%s) "
                            "ON CONFLICT DO NOTHING RETURNING paddle", (data.hour, me, paddle, M.now(), price)).fetchone():
            raise HTTPException(400, "Билет на эти торги у тебя уже есть")
        conn.after.append(lambda: (_tickets.drop(data.hour), _changed(data.hour),
                                   _open["hours"] is not None and _open["hours"].add(data.hour)))
        return {"ok": True, "paddle": paddle, "label": label, "paid": price,
                "message": f"🎟️ Билет на {label} твой · табличка №{paddle}. "
                           + (f"Не выиграешь — {rub(price)} вернутся" if price else "Первый — бесплатно")}


@router.post("/api/mp/bid")
def api_mp_bid(data: MpBidInput, request: Request, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    hall = hall_of(data.hour)
    with M.db() as conn:
        if not conn.execute("SELECT 1 FROM mp_regs WHERE hour=%s AND player_id=%s", (data.hour, me)).fetchone():
            raise HTTPException(403, "Без билета ставить нельзя")
        # сначала блокируем торги, потом трогаем балансы — так две ставки не сцепятся друг с другом
        row = mp_session(conn, data.hour, lock=True)
        lots, st, t = json.loads(row["lots"]), json.loads(row["state"]), mp_t(data.hour)
        _roll(conn, data.hour, lots, st, t)
        ls = E.mp_current(st)
        if not ls or ls["status"] != "live":
            raise HTTPException(400, "Сейчас ставки не принимаются")
        if ls["leader"] == me:
            raise HTTPException(400, "Твоя ставка и так лидирует")
        price = E.mp_next_price(ls, lots[ls["i"]], data.jump)
        cap = progress.price_cap(M.player_level(conn, me))
        if cap is not None and price >= cap:
            raise HTTPException(403, f"🔒 Ставки от {M.money_text(cap)} ₽ откроются на {progress.level_for_price(price)} уровне")
        if garage_full(conn, me) and parked_count(conn, me) >= PARK_MAX:
            raise HTTPException(403, f"🅿️ И гараж, и стоянка торгов заняты: на стоянке уже {PARK_MAX} твоих машин. Забери хотя бы одну")
        paid = conn.execute("UPDATE players SET balance=balance-%s WHERE id=%s AND balance>=%s RETURNING balance",
                            (price, me, price)).fetchone()
        if not paid:
            raise HTTPException(400, f"Не хватит денег: ставка {rub(price)} блокируется на счету, пока тебя не перебьют")
        if ls["leader"]:
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (int(ls["price"]), int(ls["leader"])))
            M.touch(conn, ls["leader"])
        E.mp_bid(st, t, me, price)
        progress.track(conn, me, "mp_bid")
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (json.dumps(st, ensure_ascii=False), data.hour))
        conn.after.append(lambda: _changed(data.hour))
    hall.refresh()
    with M.db(quiet=True) as conn:
        mine = personal(conn, me, data.hour)
    return hall_response(hall, mine, request.headers.get("accept-encoding"))


@router.post("/api/mp/unpark")
def api_mp_unpark(data: MpCarInput, x_telegram_init_data: str | None = Header(default=None)):
    """Забрать выигранную машину со стоянки торгов: в гараже появилось место."""
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (me,))
        car = conn.execute("SELECT id, name, city FROM cars WHERE id=%s AND owner_id=%s AND status='parked' FOR UPDATE",
                           (data.car_id, me)).fetchone()
        if not car:
            raise HTTPException(404, "Такой машины на стоянке нет")
        if garage_full(conn, me):
            raise HTTPException(403, "🅿️ В гаражах всё ещё нет мест. Продай машину или расширь гараж на карте")
        conn.execute("UPDATE cars SET status='owned' WHERE id=%s", (car["id"],))
        return {"ok": True, "message": f"🚗 {car['name']} уже в гараже, г. {car['city']}"}


@router.post("/api/mp/notify")
def api_mp_notify(data: MpNotifyInput, x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db(quiet=True) as conn:
        turned = set_notify(conn, me, data.on)
    if turned:
        tell_owner(me, "в торгах", M.tg_user_of(x_telegram_init_data))
    return {"ok": True, "on": data.on}


@router.post("/api/bell")
@M.retry_deadlock
def api_bell(x_telegram_init_data: str | None = Header(default=None)):
    """Карточка «Включи уведомления» в меню: проверяем у Telegram, что бот правда может писать, включаем и даём подарок."""
    me = M.player_id_from_header(x_telegram_init_data)
    ok = ask_telegram(me) if telegram_admin.BOT_TOKEN else True      # соединение с базой на это время не держим
    if ok is None:
        raise HTTPException(503, "Telegram не ответил, попробуй ещё раз")
    if not ok:
        return {"ok": False}                                         # бот заблокирован или разрешения нет: поможет «Старт»
    with M.db() as conn:
        turned = set_notify(conn, me, True)
        paid = bool(conn.execute("UPDATE bot_state SET gift_at=NOW(), ok_at=NOW() WHERE player_id=%s AND gift_at IS NULL RETURNING player_id", (me,)).fetchone())
        if paid:
            conn.execute("UPDATE players SET balance = balance + %s WHERE id=%s", (BELL_GIFT, me))
            M.log_transaction(conn, me, "bonus", "Подарок за уведомления", BELL_GIFT)
    if turned:
        tell_owner(me, "карточка в меню", M.tg_user_of(x_telegram_init_data), paid)
    return {"ok": True, "paid": BELL_GIFT if paid else 0}


# =====================================================================
# ПРИЛОЖЕНИЕ «АУКЦИОН» → «ОНЛАЙН» И ГЛАВНОЕ МЕНЮ
# =====================================================================
def mp_card(conn, me, hour):
    """Зал в приложении: каталог, запись, что сейчас на подиуме."""
    lots, st, t = mp_sync(conn, hour)
    tickets = mp_tickets(conn, hour)
    cur = E.mp_current(st)
    phase = "waiting" if t < 0 else ("done" if cur is None else "live")
    names = R.player_rows(conn, {int(ls["result"]["winner"]) for ls in st["lots"] if ls.get("result") and ls["result"]["winner"]})
    out, prime = [], E.mp_is_prime(hour)
    for ls in st["lots"]:
        item = {**E.mp_public(lots[ls["i"]], reveal=ls["status"] == "sold", prime=prime), "status": ls["status"] if t >= 0 else "wait"}
        if ls["status"] == "sold":
            w = int(ls["result"]["winner"])
            item.update(price=ls["price"], winner=names.get(w, {}).get("nick", "Игрок"), mine=w == me)
        out.append(item)
    hall = _halls.get(hour)
    return {**E.mp_view(hour), "t": round(t, 1), "phase": phase, "lot_now": (cur["i"] + 1) if cur and phase == "live" else None,
            "registered": me in tickets, "paddle": tickets.get(me), "players": len(tickets), "people": hall.watching() if hall else 0, "lots": out}


_feed = live.Keep(300)


def feed(conn, me):
    """Кто что купил на последних торгах."""
    rows = M.remember(conn, _feed, "all", lambda: [dict(r) for r in conn.execute(
        "SELECT hour, player_id, name, price, legend, hidden, at FROM mp_sales ORDER BY at DESC LIMIT %s", (FEED,)).fetchall()])
    who = R.player_rows(conn, {r["player_id"] for r in rows})
    return [{"label": mp_label(r["hour"]), "at": r["at"].isoformat(), "name": r["name"], "price": int(r["price"]), "legend": bool(r["legend"]),
             "hidden": r["hidden"], "pid": int(r["player_id"]), "nick": who.get(int(r["player_id"]), {}).get("nick", "Игрок"),
             "mine": int(r["player_id"]) == me} for r in rows]


def parked_view(conn, pid):
    return [dict(r) for r in conn.execute("""
        SELECT id, name, year, mileage, condition, brand, model, body, color, color_hex, market_price, purchase_price, city
        FROM cars WHERE owner_id=%s AND status='parked' ORDER BY id""", (pid,)).fetchall()]


BELL_GIFT = 100_000                   # подарок за включённые уведомления


@live.per_tx("bot_state")
def bell_row(conn, pid):
    return conn.execute("SELECT muted, dead_at, gift_at FROM bot_state WHERE player_id=%s", (pid,)).fetchone() or {}


def bell_view(conn, pid):
    """Для карточки в меню: включены ли уведомления и сколько за них дадут (0 — подарок уже забрал)."""
    row = bell_row(conn, pid)
    return {"on": not row.get("muted") and not row.get("dead_at"), "gift": 0 if row.get("gift_at") else BELL_GIFT}


def tell_owner(pid, how, user=None, paid=False):
    """Владельцу в бот: игрок включил уведомления. Только если до этого они у него были выключены."""
    try:
        with M.db(quiet=True) as conn:
            nick = (conn.execute("SELECT nickname FROM players WHERE id=%s", (pid,)).fetchone() or {}).get("nickname")
            total = conn.execute("""SELECT COUNT(*) AS n FROM players p LEFT JOIN bot_state b ON b.player_id=p.id
                                    WHERE p.banned IS NULL AND b.dead_at IS NULL AND b.muted IS NOT TRUE""").fetchone()["n"]
        u = user or {}
        M._notify_admin(f"🔔 <b>Включил уведомления</b>\n\n👤 {M._who_html(pid, u.get('first_name'), u.get('last_name'), u.get('username'), nick)}\n"
                        f"📍 Где: {how}{f' · подарок {M.money_text(BELL_GIFT)} ₽' if paid else ''}\n📊 Всего подключено: <b>{total}</b>")
    except Exception as error:  # noqa: BLE001 — сообщение владельцу не повод ломать игроку кнопку
        print(f"[BELL NOTIFY ERROR] {type(error).__name__}: {error}")


_mine = live.personal(600)            # игрок → его машины на стоянке, есть ли место в гараже, напоминания


def my_things(conn, pid):
    def load():
        bot = conn.execute("SELECT muted, dead_at FROM bot_state WHERE player_id=%s", (pid,)).fetchone() or {}
        return {"parked": parked_view(conn, pid), "garage_full": garage_full(conn, pid), "notify": not bot.get("muted"), "bot_dead": bool(bot.get("dead_at"))}
    return M.remember(conn, _mine, pid, load)


@router.get("/api/mp")
def api_mp(x_telegram_init_data: str | None = Header(default=None)):
    me = M.player_id_from_header(x_telegram_init_data)
    with M.db(quiet=True) as conn:
        R.ensure_er(conn, me)
        hours = mp_hours()
        cards = [mp_card(conn, me, h) for h in hours]
        # закончившийся зал показываем ещё час: посмотреть, кто что купил
        if cards[0]["phase"] == "done" and mp_t(hours[0]) > 3600:
            cards = cards[1:]
        return {"now": utcnow().isoformat(), "ticket": E.MP_TICKET, "price": ticket_price(conn, me), "sessions": cards,
                "halls": [E.mp_view(h) for h in E.mp_halls(n=len(E.MP_HALLS))], "times": list(E.MP_HALLS),
                "balance": int(M.player_seen(conn, me)["balance"]), "online": R.online_count(conn), "legend_chance": int(E.LEGEND_CHANCE * 100),
                **my_things(conn, me), "park_max": PARK_MAX, "feed": feed(conn, me), "remind": E.MP_REMIND,
                "timing": {"intro": E.MP_INTRO, "open": E.MP_OPEN, "count": E.MP_COUNT, "after": E.MP_AFTER}}


def mp_brief(conn, pid):
    """Для главного меню: ближайшие залы и билет на тот, что ещё не закончился."""
    mine = None
    for hour in mp_hours():
        if pid in mp_tickets(conn, hour) and E.mp_current(mp_read(conn, hour)[1]) is not None:
            mine = mp_label(hour)
            break
    return {"at": utcnow().isoformat(), "ticket": mine, "halls": [E.mp_view(h) for h in E.mp_halls(n=3, back=1)], "now": live_now()}


def live_now():
    """Идут ли торги прямо сейчас и какой лот на подиуме — из памяти, для каждой отметки телефона."""
    hour = E.mp_halls(n=0, back=1)[0]
    t = mp_t(hour)
    if t > 2 * 3600:
        return None
    hit = _sessions.peek(hour)
    if hit is None:
        return {"hour": hour, "lot": 1} if t < 120 else None
    st = json.loads(hit[1])
    E.mp_advance(st, t)
    cur = E.mp_current(st)
    # ставок не было и никто не смотрит — лоты закрываются сами собой, по времени
    return {"hour": hour, "lot": cur["i"] + 1} if cur and t < (cur["deadline"] or cur["open"] or 0) + 200 else None


# =====================================================================
# НАПОМИНАНИЕ: за 15 минут до торгов бот пишет каждому игроку
# =====================================================================
TG_API = os.getenv("TG_API", "https://api.telegram.org")
CAST_RATE = int(os.getenv("CAST_RATE") or 20)          # сообщений в секунду: лимит Telegram — 30
CAST_PART = 200                                        # столько игроков читаем из базы за раз
ACTIVE_FIRST = 14                                      # сначала — кто играл за последние две недели
WORKER = f"{live.BOOT}-{secrets.token_hex(3)}"
_cast = {"hour": None, "done": set()}


def set_notify(conn, pid, on):
    """Включить или выключить напоминания. Включил — значит, и боту писать можно: снова пробуем.
    True — были выключены или не доходили, а теперь включены."""
    was = conn.execute("SELECT muted, dead_at FROM bot_state WHERE player_id=%s FOR UPDATE", (pid,)).fetchone() or {}
    conn.execute("""INSERT INTO bot_state (player_id, muted, dead_at) VALUES (%s,%s,NULL)
                    ON CONFLICT (player_id) DO UPDATE SET muted=EXCLUDED.muted, dead_at=CASE WHEN EXCLUDED.muted THEN bot_state.dead_at END""",
                 (pid, not on))
    conn.after.append(lambda: live.changed(pid))
    return bool(on and (was.get("muted") or was.get("dead_at")))


def bot_alive(pid):
    """Игрок написал боту /start — теперь ему снова можно писать."""
    with M.db(quiet=True) as conn:
        back = conn.execute("UPDATE bot_state SET dead_at=NULL WHERE player_id=%s AND dead_at IS NOT NULL RETURNING muted", (pid,)).fetchone()
        conn.after.append(lambda: live.changed(pid))
    if back and not back["muted"]:
        tell_owner(pid, "нажал «Старт» в боте")


def ask_telegram(pid):
    """Может ли бот написать игроку. Тихая проверка: «печатает…» вместо сообщения. None — Telegram не ответил по делу."""
    request = urllib.request.Request(f"{TG_API}/bot{telegram_admin.BOT_TOKEN}/sendChatAction", method="POST",
                                     data=json.dumps({"chat_id": pid, "action": "typing"}).encode(), headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=5) as r:
            return bool(json.loads(r.read()).get("ok")) or None
    except urllib.error.HTTPError as error:
        text = error.read().decode("utf-8", "replace").lower()
        return False if error.code == 403 or "chat not found" in text else None
    except Exception as error:  # noqa: BLE001 — сеть моргнула
        print(f"[BOT ACCESS] {type(error).__name__}")
        return None


def can_write(pid):
    """Разрешил ли игрок боту писать: для колокольчика и /stats, вход в игру от этого не зависит. Telegram молчит — считаем, что да."""
    if not telegram_admin.BOT_TOKEN:
        return True
    with M.db(quiet=True) as conn:
        if conn.execute("SELECT 1 FROM bot_state WHERE player_id=%s AND dead_at IS NULL AND ok_at > NOW() - INTERVAL '1 day'", (pid,)).fetchone():
            return True
    ok = ask_telegram(pid)              # соединение с базой на это время не держим
    if ok is None:
        return True
    with M.db(quiet=True) as conn:
        was = conn.execute("SELECT muted, dead_at FROM bot_state WHERE player_id=%s FOR UPDATE", (pid,)).fetchone() or {}
        conn.execute("""INSERT INTO bot_state (player_id, dead_at, ok_at) VALUES (%(p)s, CASE WHEN %(ok)s THEN NULL ELSE NOW() END, CASE WHEN %(ok)s THEN NOW() END)
                        ON CONFLICT (player_id) DO UPDATE SET dead_at=EXCLUDED.dead_at, ok_at=EXCLUDED.ok_at""", {"p": pid, "ok": ok})
        if bool(was.get("dead_at")) == ok:                         # стало иначе, чем телефон думает
            conn.after.append(lambda: live.changed(pid))
    if ok and was.get("dead_at") and not was.get("muted"):
        tell_owner(pid, "разрешил при входе в игру")
    return ok


def cast_due():
    """Зал, о котором пора рассказать: за 15 минут до начала — и до самого начала."""
    hour = E.mp_halls(n=1)[0]
    return hour if -mp_t(hour) <= E.MP_REMIND * 60 and hour not in _cast["done"] and _cast["hour"] != hour else None


def alarm():
    """Есть ли дело, ради которого стоит разбудить базу, даже если в игре никого: напомнить о торгах, подвести итог дня или закрыть зал."""
    return bool(telegram_admin._bot is not None and (cast_due() or day_due())) or any(mp_t(h) >= 0 for h in _open["hours"] or ())


def remind_tick():
    """Фоновый поток: пора — берём рассылку себе и отправляем её из цикла событий сервера."""
    hour = cast_due()
    if not hour or telegram_admin._bot is None or guard.LOOP is None:
        return
    with M.db(quiet=True) as conn:
        if setting(conn, "mp_cast_off"):
            _cast["done"].add(hour)
            return
        row = _claim(conn, hour)
        if not row:
            return                               # рассылает другой сервер (идёт выкладка) или уже разослали
        lots = mp_read(conn, hour)[0]
    if row["done"]:
        _cast["done"].add(hour)
        return
    _cast["hour"] = hour
    asyncio.run_coroutine_threadsafe(cast_run(hour, dict(row), lots), guard.LOOP)


def _claim(conn, hour):
    """Рассылку ведёт один сервер. Замолчал на 40 секунд — продолжает другой, с того же места."""
    conn.execute("INSERT INTO mp_cast (hour) VALUES (%s) ON CONFLICT DO NOTHING", (hour,))
    return conn.execute("""UPDATE mp_cast SET worker=%s, beat=NOW()
                           WHERE hour=%s AND (done OR worker IS NULL OR worker=%s OR beat < NOW() - INTERVAL '40 seconds')
                           RETURNING stage, last_id, sent, dead, done""", (WORKER, hour, WORKER)).fetchone()


def _soon(minutes):
    m = max(1, minutes)
    return f"через {m} " + ("минуту" if m % 10 == 1 and m != 11 else "минуты" if m % 10 in (2, 3, 4) and m not in (12, 13, 14) else "минут")


def cast_text(hour, lots, ticket, minutes=E.MP_REMIND):
    v = E.mp_view(hour)
    names = " · ".join(html.escape(x["name"]) for x in lots if not x.get("hidden"))
    top = ("🏛️ Под покрывалом — «Супра», легенда музея. Так бывает раз в неделю." if v["big"] else
           "🏛️ Под покрывалом сегодня точно легенда. Какая — секрет." if v["prime"] else
           f"❓ Последней выедет «тёмная лошадка»: с шансом {int(E.LEGEND_CHANCE * 100)}% под покрывалом легенда.")
    how = ("🎟️ <b>Билет у тебя есть</b> — заходи в зал." if ticket else
           f"🎟️ Первый билет бесплатно, дальше {rub(E.MP_TICKET)}: ничего не выиграл — деньги вернутся. Смотреть можно без билета.")
    return (f"🔨 <b>Онлайн-торги {_soon(minutes)} — в {v['label']} по Москве</b>\n\n"
            f"{v['icon']} <b>{v['title']}</b>\n<blockquote>{names}</blockquote>\nСтарт от {rub(min(x['start'] for x in lots))}, ставят только живые игроки.\n\n"
            f"{top}\n\n{how}")


def cast_markup():
    return {"inline_keyboard": [
        [{"text": "🔨 Открыть торги", "web_app": {"url": f"{telegram_admin.WEBAPP_URL}/?go=mp"}, "style": "success"}],
        [{"text": "🔕 Не напоминать", "callback_data": "mp_mute"}]]}


def _cast_part(hour, stage, last_id):
    """Следующие игроки по порядку. stage 0 — играли недавно, 1 — все остальные."""
    with M.db(quiet=True) as conn:
        return [(int(r["id"]), r["ticket"]) for r in conn.execute(f"""
            SELECT p.id, r.player_id IS NOT NULL AS ticket FROM players p
            LEFT JOIN player_activity a ON a.player_id=p.id LEFT JOIN bot_state b ON b.player_id=p.id
            LEFT JOIN mp_regs r ON r.player_id=p.id AND r.hour=%s
            WHERE p.id > %s AND NOT COALESCE(b.muted, FALSE) AND b.dead_at IS NULL
              AND COALESCE(a.online_until > NOW() - INTERVAL '{ACTIVE_FIRST} days', FALSE) = %s AND NOT (p.id = ANY(%s))
            ORDER BY p.id LIMIT %s""", (hour, last_id, stage == 0, list(M.BANNED), CAST_PART)).fetchall()]


def _cast_save(hour, stage, last_id, sent, dead, done=False):
    with M.db(quiet=True) as conn:
        if dead:
            conn.execute("""INSERT INTO bot_state (player_id, dead_at) SELECT p, NOW() FROM unnest(%s::bigint[]) AS u(p)
                            ON CONFLICT (player_id) DO UPDATE SET dead_at=NOW()""", (dead,))
        return conn.execute("""UPDATE mp_cast SET stage=%s, last_id=%s, sent=sent+%s, dead=dead+%s, done=%s, beat=NOW()
                               WHERE hour=%s AND worker=%s RETURNING sent, dead""",
                            (stage, last_id, sent, len(dead), done, hour, WORKER)).fetchone()


def _cast_body(hour, lots, ticket, minutes):
    """Сообщение без первой скобки: номер чата дописываем перед ним — остальное у всех одинаковое."""
    return json.dumps({"text": cast_text(hour, lots, ticket, minutes), "parse_mode": "HTML", "reply_markup": cast_markup(),
                       "link_preview_options": {"is_disabled": True}}, ensure_ascii=False).encode()[1:]


async def cast_run(hour, row, lots):
    """Рассылка: по CAST_RATE сообщений в секунду, одним соединением на всех. Торги начались — остальным уже не пишем."""
    tail, minute = None, None
    url, stage, last_id = f"{TG_API}/bot{telegram_admin.BOT_TOKEN}/sendMessage", row["stage"], row["last_id"]
    result = {"sent": row["sent"], "dead": row["dead"]}

    async def send(session, pid, ticket):
        """True — дошло, False — боту туда нельзя, None — не вышло сейчас."""
        for _ in range(3):
            try:
                async with session.post(url, data=b'{"chat_id":%d,' % pid + tail[bool(ticket)],
                                        headers={"content-type": "application/json"}, timeout=aiohttp.ClientTimeout(total=20)) as r:
                    if r.status == 200:
                        return True
                    answer = await r.json(content_type=None)
            except Exception as error:  # noqa: BLE001 — сеть моргнула: одно сообщение не повод бросать остальных
                print(f"[MP CAST] {type(error).__name__}")
                await asyncio.sleep(1)
                continue
            if r.status == 429:
                await asyncio.sleep(1 + float((answer.get("parameters") or {}).get("retry_after") or 1))
                continue
            return False if r.status == 403 or "chat not found" in str(answer.get("description")).lower() else None
        return None

    try:
        session = await telegram_admin._bot.session.create_session()
        while stage < 2 and mp_t(hour) < 0:
            part = await run_in_threadpool(_cast_part, hour, stage, last_id)
            if not part:
                stage, last_id = stage + 1, 0
                continue
            sent, dead, i = 0, [], 0
            while i < len(part):
                began, left = time.monotonic(), -int(mp_t(hour) // 60)
                # в 19:45 бот пишет ещё и о войне районов: лимит Telegram один на всё
                rate = max(1, CAST_RATE // 2) if M.war.outbox_due() else CAST_RATE
                if left != minute:               # «через 15 минут», а последним — уже «через 11»
                    minute, tail = left, [_cast_body(hour, lots, ticket, left) for ticket in (False, True)]
                some = part[i:i + rate]
                i += rate
                for (pid, _), ok in zip(some, await asyncio.gather(*(send(session, *x) for x in some))):
                    sent += ok is True
                    if ok is False:
                        dead.append(pid)
                    last_id = pid
                if mp_t(hour) >= 0:
                    break
                await asyncio.sleep(max(0, 1 - (time.monotonic() - began)))
            result = await run_in_threadpool(_cast_save, hour, stage, last_id, sent, dead)
            if not result:
                return                           # рассылку забрал другой сервер
        result = await run_in_threadpool(_cast_save, hour, stage, last_id, 0, [], True) or result
        _cast["done"].add(hour)
        print(f"[MP CAST] {hour}: отправлено {result['sent']}, не доставить {result['dead']}")
    except Exception as error:  # noqa: BLE001
        print(f"[MP CAST ERROR] {type(error).__name__}: {str(error).replace(telegram_admin.BOT_TOKEN or '-', '…')}")
    finally:
        _cast["hour"] = None


# =====================================================================
# КАНАЛ И КОМАНДА /torgi
# =====================================================================
def safe_nick(nick):
    """Ник для канала: без ссылок и упоминаний — из них Telegram сделал бы рекламу."""
    if re.search(r"https?:|t\.me|www\.|@|\.(ru|com|me|net|org|io|xyz)\b", nick or "", re.I):
        return "Игрок"
    return html.escape(re.sub(r"\s+", " ", nick or "").strip()[:24]) or "Игрок"


_day = {"done": None}           # за какой день итог уже в канале


def day_due(now=None):
    """За какой день пора подвести итог торгов (20261229) или None."""
    now = now or datetime.now(E.MSK)
    if (now.hour, now.minute) >= DAY_FROM:
        day = f"{now:%Y%m%d}"
    elif now.hour < DAY_TO:
        day = f"{now - timedelta(days=1):%Y%m%d}"
    else:
        return None
    return None if _day["done"] == day else day


def day_tick():
    """Фоновый поток: все залы дня закрыты — один пост с итогом в канал."""
    day = day_due()
    if not day or telegram_admin._bot is None or guard.LOOP is None:
        return
    with M.db(quiet=True) as conn:
        text = day_claim(conn, day)
        if text:
            conn.after.append(lambda: telegram_admin.notify_channel_threadsafe(guard.LOOP, text))


def day_claim(conn, day):
    """Итог дня — ровно один раз, даже если рядом работают два сервера. Зал ещё идёт — подождём."""
    rows = conn.execute("""SELECT state FROM mp_sessions s WHERE left(hour, 8)=%s
                           AND EXISTS (SELECT 1 FROM mp_regs r WHERE r.hour=s.hour)""", (day,)).fetchall()
    if any(E.mp_current(json.loads(r["state"])) is not None for r in rows):
        return None
    mine = not setting(conn, "mp_post_off") and conn.execute("""
        INSERT INTO app_settings (key, value) VALUES ('mp_day_post', %s)
        ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value WHERE app_settings.value < EXCLUDED.value RETURNING key""", (day,)).fetchone()
    conn.after.append(lambda: _day.update(done=day))
    return channel_text(conn, day) if mine else None


def channel_text(conn, day):
    """Итог дня: только «тёмные лошадки» — кто что вытянул и на сколько всего. Ни одну не купили — молчим."""
    sales = conn.execute("""SELECT hour, player_id, name, price, legend FROM mp_sales WHERE left(hour, 8)=%s AND hidden
                            ORDER BY hour, i""", (day,)).fetchall()
    if not sales:
        return None
    who = R.player_rows(conn, {int(r["player_id"]) for r in sales})
    lines = [f"{'🏛️' if r['legend'] else '🚗'} <b>{html.escape(r['name'])}</b>\n{rub(r['price'])} · забрал "
             f"{safe_nick(who.get(int(r['player_id']), {}).get('nick'))}" for r in sales]
    nxt = E.mp_view(E.mp_halls(n=1)[0])
    return (f"🔨 <b>Тёмные лошадки за {day[6:]}.{day[4:6]}</b>\n\n<blockquote>" + "\n\n".join(lines) + "</blockquote>\n\n"
            f"На сумму: <b>{rub(sum(int(r['price']) for r in sales))}</b>\n\n"
            f"Следующие торги в {nxt['label']} по Москве: {nxt['icon']} «{nxt['title']}»")


def admin_view():
    """Для команды /torgi: как прошли последние залы и что включено."""
    with M.db(quiet=True) as conn:
        rows = conn.execute("""
            SELECT s.hour, s.state, (SELECT COUNT(*) FROM mp_regs r WHERE r.hour=s.hour) AS tickets, c.sent, c.dead
            FROM mp_sessions s LEFT JOIN mp_cast c ON c.hour=s.hour WHERE s.hour <= %s ORDER BY s.hour DESC LIMIT 10
        """, (E.mp_key(datetime.now(E.MSK)),)).fetchall()
        lines = []
        for r in rows:
            st = json.loads(r["state"])
            people = {b[1] for ls in st["lots"] for b in ls["bids"]}
            sold = sum(ls["status"] == "sold" for ls in st["lots"])
            lines.append(f"<b>{E.mp_start(r['hour']):%d.%m %H:00}</b> {E.mp_theme(r['hour'])['icon']} билетов {r['tickets']}, ставили {len(people)}, "
                         f"продано {sold}/5" + (f", напомнили {r['sent']}" if r["sent"] is not None else ""))
        reach = conn.execute("""SELECT COUNT(*) AS n, COUNT(b.dead_at) AS dead, COUNT(*) FILTER (WHERE b.muted) AS muted
                                FROM players p LEFT JOIN bot_state b ON b.player_id=p.id""").fetchone()
        cast, post = not setting(conn, "mp_cast_off"), not setting(conn, "mp_post_off")
    text = ("🔨 <b>Онлайн-торги</b>\n\n" + ("\n".join(lines) or "Пока ни одного зала") + f"\n\nИгроков {reach['n']}, бот не может написать: {reach['dead']}, "
            f"выключили напоминания: {reach['muted']}\n\nНапоминания всем: <b>{'включены' if cast else 'выключены'}</b>\n"
            f"Итог дня в канал: <b>{'включены' if post else 'выключены'}</b>")
    return text, cast, post


def day_people(conn, back=0):
    """Для /stats: кто был на торгах за день по Москве. Участник — взял билет в зал; ставил — поднял табличку хоть раз.
    Зал ещё не начался — у него live=None и только проданные билеты."""
    now = datetime.now(E.MSK)
    keys = [f"{now - timedelta(days=back):%Y%m%d}{h:02d}" for h in E.MP_HALLS]
    regs, bids = {k: set() for k in keys}, {k: set() for k in keys}
    for r in conn.execute("SELECT hour, player_id FROM mp_regs WHERE hour = ANY(%s)", (keys,)).fetchall():
        regs[r["hour"]].add(int(r["player_id"]))
    for r in conn.execute("SELECT hour, state FROM mp_sessions WHERE hour = ANY(%s)", (keys,)).fetchall():
        bids[r["hour"]] = {int(b[1]) for ls in json.loads(r["state"])["lots"] for b in ls["bids"]}
    return {"halls": [{"label": f"{E.mp_start(k):%H:00}", "began": mp_t(k) >= 0, "tickets": len(regs[k]), "bid": len(bids[k])} for k in keys],
            "tickets": len(set().union(*(v for k, v in regs.items() if mp_t(k) >= 0))), "bid": len(set().union(*bids.values()))}


def day_text(today, yesterday):
    rows = [f"{h['label']} — <b>{h['tickets']}</b>, ставили {h['bid']}" if h["began"] else f"{h['label']} — ещё не начались, билетов {h['tickets']}"
            for h in today["halls"]]
    return ("🔨 <b>Участвовали в торгах сегодня</b>\n" + "\n".join(rows) + f"\nВсего разных игроков: <b>{today['tickets']}</b>, ставили {today['bid']}\n"
            f"Вчера: {yesterday['tickets']}, ставили {yesterday['bid']}")


def admin_toggle(key):
    with M.db(quiet=True) as conn:
        name = {"cast": "mp_cast_off", "post": "mp_post_off"}[key]
        set_setting(conn, name, None if setting(conn, name) else "1")


# =====================================================================
# ЛОКАЛЬНАЯ ПРОВЕРКА
# =====================================================================
@router.post("/api/mp/dev/restart")
def api_mp_dev_restart(delay: float = Query(default=5), skip: int = Query(default=0)):
    """Только для локальной проверки (без BOT_TOKEN): последний начавшийся зал идёт заново через delay секунд
    (skip — сколько первых лотов пропустить, чтобы сразу посмотреть «тёмную лошадку»)."""
    if M.BOT_TOKEN or M.ON_SERVER:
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
        conn.execute("UPDATE mp_regs SET back=NULL WHERE hour=%s", (hour,))
        conn.after.append(lambda: _changed(hour))
        return {"ok": True, "hour": hour, "opens_in": delay + E.MP_INTRO}
