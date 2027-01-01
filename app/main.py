import os
import asyncio
import html
import re
import math
import json
import logging
import hmac
import time
import uuid
import hashlib
import threading
import contextvars
import random
import urllib.request
import urllib.error
import urllib.parse
import ssl

from contextlib import contextmanager, asynccontextmanager
from functools import lru_cache, wraps
from datetime import datetime, timezone, timedelta
from urllib.parse import parse_qsl

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel

from . import telegram_admin
from . import guard
from . import assets
from . import db_move
from . import maintenance
from . import reviews
from . import car_specs
from . import body as bodywork
from . import parts as pricing
from . import car_catalog
from . import progress
from . import haggle
from . import world
from . import auction
from . import electric
from . import promo
from . import live
from . import market
from .live import per_tx

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
DATABASE_URL_NEW = os.getenv("DATABASE_URL_NEW", "").strip()      # куда переехать (см. db_move)
BOT_TOKEN = os.getenv("BOT_TOKEN", "").strip()

GIGACHAT_AUTH_KEY = os.getenv("GIGACHAT_AUTH_KEY", "").strip()
GIGACHAT_MODEL = os.getenv("GIGACHAT_MODEL", "GigaChat-2-Max")

CHANNEL_USERNAME = "@perekupappgame"
CHANNEL_URL = "https://t.me/perekupappgame"

GIGACHAT_TOKEN_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth"
GIGACHAT_CHAT_URL = "https://api.giga.chat/v1/chat/completions"

# Сколько машин ИИ-продавцов всегда должно быть на рынке.
# Сколько объявлений держим на общем рынке. Меньше MARKET_FLOOR — сразу доливаем до MARKET_SIZE.
MARKET_SIZE = max(800, int(os.getenv("MARKET_TARGET") or 800))
MARKET_FLOOR = max(700, int(MARKET_SIZE * 0.875))
MARKET_LIFE_MIN = 330          # средняя жизнь объявления, минут (1–12 ч, часть уходит за 8–35 мин)
DB_POOL_SIZE = int(os.getenv("DB_POOL_SIZE", "10"))

# Кеш подписки: подписанных проверяем раз в 10 минут,
# неподписанных — раз в 20 секунд.
SUBSCRIPTION_TTL_OK = 600
SUBSCRIPTION_TTL_FAIL = 20

_gigachat_access_token = None
_gigachat_token_expires_at = 0
_gigachat_token_lock = threading.Lock()


# ---------------------------------------------------------
# DATABASE (пул соединений)
# ---------------------------------------------------------

_pool = None


DB_WAIT = 10                    # сколько запрос ждёт соединение: дольше — игрок всё равно уже закрыл
_db_error = {"at": 0.0, "text": ""}


def _note_db_error(text):
    _db_error.update(at=time.time(), text=re.sub(r"(postgres(?:ql)?://|password=)\S+", r"\1***", str(text))[:400])


class _PoolLog(logging.Handler):
    """Пул пишет настоящую причину («нет сети», «лимит базы») только в журнал — запоминаем её для уведомления."""
    def emit(self, record):
        try:
            text = record.getMessage()
            if "discarding" not in text:         # старое соединение уснувшей базы — не причина
                _note_db_error(text)
        except Exception:  # noqa: BLE001
            pass


logging.getLogger("psycopg.pool").addHandler(_PoolLog(level=logging.WARNING))


def db_reason():
    """Последняя настоящая ошибка подключения к базе (за 5 минут)."""
    return _db_error["text"] if time.time() - _db_error["at"] < 300 else ""


def open_pool():
    global _pool, DATABASE_URL

    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL не задан в Render")

    if _pool is not None:
        return

    DATABASE_URL = db_move.resolve(DATABASE_URL, DATABASE_URL_NEW)
    # База рядом и своя (не через посредника Neon): настройки задаём один раз на соединение, а не в каждой
    # транзакции, и держим пару соединений наготове — рукопожатие для слабого процессора базы дороже запроса.
    direct = "-pooler." not in DATABASE_URL
    _tx["start"] = b"BEGIN" if direct else TX_START
    _pool = ConnectionPool(
        DATABASE_URL,
        min_size=3 if direct else 1,
        max_size=DB_POOL_SIZE,
        max_idle=900 if direct else 240,
        max_lifetime=6 * 3600 if direct else 3600,
        timeout=DB_WAIT,
        kwargs={
            # Соединение умерло молча (база перезапустилась, пропала сеть) — узнаём за полминуты,
            # а не через четверть часа: иначе такие соединения занимают весь пул и игра встаёт.
            "keepalives": 1, "keepalives_idle": 20, "keepalives_interval": 5, "keepalives_count": 3,
            "tcp_user_timeout": 20_000,
            "row_factory": dict_row,
            "connect_timeout": 15,
            # через посредника Neon готовить запросы заранее нельзя
            "prepare_threshold": int(os.getenv("DB_PREPARE", "3")) if direct else None,
            **({"options": DIRECT_OPTIONS} if direct else {}),
        },
        open=True,
    )

    _pool.wait(timeout=30)


def close_pool():
    global _pool

    if _pool is not None:
        _pool.close()
        _pool = None


_tx = {"start": b"BEGIN"}             # чем начинать транзакцию: зависит от базы, см. open_pool
_current = threading.local()          # транзакция, с которой сейчас работает этот поток
_me = contextvars.ContextVar("me", default=None)      # чей запрос сейчас выполняется

# Одной командой: начать транзакцию и не дать застрявшему действию держать остальных —
# ни в очереди за строкой, ни с забытой транзакцией.
DIRECT_OPTIONS = "-c lock_timeout=12s -c idle_in_transaction_session_timeout=60s -c jit=off -c random_page_cost=1.1"
TX_START = b"BEGIN; SET LOCAL lock_timeout = '12s'; SET LOCAL idle_in_transaction_session_timeout = '60s'"


def _take():
    """Соединение, в котором уже начата транзакция. BEGIN заодно показывает, живо ли оно: когда никто не играет,
    база засыпает и рвёт старые соединения. Мёртвое выбрасываем и берём следующее — игрок этого не заметит."""
    give_up = time.monotonic() + DB_WAIT
    while True:
        try:
            conn = _pool.getconn(timeout=max(.05, give_up - time.monotonic()))
        except PoolTimeout:
            live.db.failed()
            raise
        began = time.monotonic()
        try:
            ok = conn.pgconn.exec_(_tx["start"]).status == psycopg.pq.ExecStatus.COMMAND_OK
            error = "" if ok else conn.pgconn.error_message.decode("utf-8", "replace").strip()
        except psycopg.Error as e:
            ok, error = False, str(e)
        except BaseException:
            conn.close()
            _pool.putconn(conn)
            raise
        if ok:
            live.db.begin(time.monotonic() - began)
            return conn
        conn.close()
        _pool.putconn(conn)
        if time.monotonic() >= give_up:
            live.db.failed()
            _note_db_error(error)
            raise PoolTimeout(f"база не отвечает: {error[:200]}")


_SQL_WRITE = re.compile(r"\s*(?:INSERT|UPDATE|DELETE|WITH\b.*?\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM))\b", re.I | re.S)
_SQL_CARS = re.compile(r"\s*(?:(INSERT\s+INTO|DELETE\s+FROM)\s+cars\b|UPDATE\s+cars\b(?:\s+\w+)?\s+SET\b(.*?)(?:\bWHERE\b|$))", re.I | re.S)
_SQL_TABLES = re.compile(r"\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?\"?([a-z_]\w*)", re.I)
_SQL_LISTED = re.compile(r"\b(?:status|owner_id|price|min_price|hidden_from|exchange|wreck)\s*=", re.I)


@lru_cache(maxsize=4096)
def sql_kind(query):
    """Что делает запрос: "" — читает, "lock" — блокирует строки, "write" — пишет, "market" — меняет объявления рынка."""
    if not _SQL_WRITE.match(query):
        return "lock" if "FOR UPDATE" in query else ""
    m = _SQL_CARS.match(query)
    return "market" if m and (m.group(1) or _SQL_LISTED.search(m.group(2) or "")) else "write"


@lru_cache(maxsize=4096)
def sql_writes(query):
    """В какие таблицы пишет запрос."""
    return frozenset(t.lower() for t in _SQL_TABLES.findall(query))


class Tx:
    """Транзакция, которая начинается с первого запроса: ответили из памяти — базу не тронули вовсе.

    Заодно помнит, изменилось ли что-нибудь (тогда сбрасываются кеши игрока и рынка), и ответы на вопросы,
    которые в одной транзакции задаются по многу раз (см. per_tx)."""
    __slots__ = ("raw", "closed", "wrote", "market", "touched", "noted", "after", "memo", "marks", "points")

    def __init__(self):
        self.raw, self.closed, self.wrote, self.market = None, False, False, False
        self.touched, self.noted, self.after, self.memo = set(), set(), [], {}
        self.marks = set()          # что уже поменяли в этой транзакции — для тех, кто хотел бы взять это из общей памяти
        self.points = []            # вложенные транзакции: None — точка возврата ещё не поставлена

    def _ready(self):
        """Настоящее соединение: транзакция начата, точки возврата стоят."""
        if self.raw is None:
            if self.closed:
                raise RuntimeError("Транзакция уже закончилась")
            self.raw = _take()
        for i, p in enumerate(self.points):
            if p is None:
                self.points[i] = p = self.raw.transaction()
                p.__enter__()
        return self.raw

    def execute(self, query, params=None, **kw):
        try:
            cur = self._ready().execute(query, params, **kw)
        except psycopg.errors.FeatureNotSupported as error:
            # новая версия сервера добавила колонку, а это соединение помнит запрос по-старому: выбрасываем его
            if "cached plan" in str(error) and self.raw is not None:
                self.raw.close()
            raise
        live.db.count(sql=1)
        kind = sql_kind(query)
        if kind:
            self._forget(kind, query)
            if kind != "lock" and cur.rowcount:
                self.wrote = True
                self.market = self.market or kind == "market"
        return cur

    def _forget(self, kind, query):
        """Запись сбрасывает то, что прочитано из изменённых таблиц, блокировка — всё."""
        tables = sql_writes(query) if kind != "lock" and self.memo else None
        if not tables:
            self.memo.clear()
            return
        for key in [k for k, (deps, _) in self.memo.items() if not deps or deps & tables]:
            del self.memo[key]

    @contextmanager
    def transaction(self):
        """Вложенная транзакция: ошибка внутри откатывает только её. Точку возврата ставим перед первым запросом —
        если внутри хватило того, что есть в памяти, базу не трогаем."""
        self.points.append(None)
        try:
            yield
        except BaseException as error:
            self.memo.clear()
            point = self.points.pop()
            if point is not None:
                point.__exit__(type(error), error, error.__traceback__)
            raise
        point = self.points.pop()
        if point is not None:
            point.__exit__(None, None, None)

    def commit(self):
        self.memo.clear()
        if self.raw is not None:
            self.raw.commit()

    def rollback(self):
        self.memo.clear()
        if self.raw is not None:
            self.raw.rollback()

    def __getattr__(self, name):
        return getattr(self._ready(), name)

    def finish(self, quiet=False):
        """После успешного commit: кому показать свежие данные и что перечитать."""
        if self.market:
            market.stale()
        who = _me.get()
        if self.wrote and who:
            if quiet:
                live.forget(who)          # запомненное устарело, но ответ с новыми данными у игрока уже есть
            else:
                self.touched.add(who)
        elif self.wrote and not quiet:
            live.forget_all()             # команда в боте: кого она коснулась, отсюда не видно
        for pid in self.touched:
            live.changed(pid)
        for pid in self.noted - self.touched:
            _beats.drop(pid)
        for fn in self.after:
            try:
                fn()
            except Exception as error:  # noqa: BLE001 — данные уже сохранены, ответ игроку не портим
                print(f"[AFTER COMMIT] {type(error).__name__}: {error}")


@contextmanager
def db(quiet=False):
    """Транзакция: commit при успехе, rollback при ошибке. quiet — служебная запись, у игрока ничего не поменялось."""
    if _pool is None:
        raise RuntimeError("База данных ещё не подключена")

    tx, before = Tx(), getattr(_current, "conn", None)
    _current.conn = tx
    try:
        yield tx
        if tx.raw is not None:
            tx.raw.commit()
    except BaseException:
        if tx.raw is not None:
            try:
                tx.raw.rollback()
            except Exception:  # noqa: BLE001 — соединение умерло, пул его выбросит
                pass
        raise
    finally:
        _current.conn = before
        tx.closed = True
        raw, tx.raw = tx.raw, None
        if raw is not None:
            _pool.putconn(raw)
    tx.finish(quiet)


def touch(conn, pid):
    """У игрока pid поменялись деньги или машины (не обязательно по его запросу) — после commit его игра
    это увидит и перечитает себя."""
    if pid:
        conn.touched.add(int(pid))


def remember(conn, keep, key, load, **kw):
    """Из кеша, а если там нет — из базы. Своё ещё не сохранённое в общий кеш не кладём: его могут откатить."""
    return load() if conn.wrote else keep.get(key, load, **kw)


@contextmanager
def db_read():
    """Дочитать что-то внутри уже открытой транзакции — тем же соединением. Второе из пула брать нельзя:
    при наплыве игроков все держат по одному, ждут второго, и сервер замирает."""
    conn = getattr(_current, "conn", None)
    if conn is not None:
        yield conn
    else:
        with db() as conn:
            yield conn


def retry_deadlock(fn):
    """Два игрока одновременно тронули одни и те же записи — база отменяет одно из действий целиком.
    Повторяем его сами. Только для функций, где пишет ОДИН db(): отменённая попытка не оставляет следов."""
    @wraps(fn)
    def run(*args, **kwargs):
        for attempt in range(3):
            try:
                return fn(*args, **kwargs)
            except psycopg.errors.DeadlockDetected:
                print(f"[DEADLOCK] {fn.__name__}: повтор {attempt + 1}")
                time.sleep(random.uniform(0.05, 0.25))
        return fn(*args, **kwargs)
    return run


@per_tx()
def columns(conn, table):
    rows = conn.execute("""
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema='public' AND table_name=%s
    """, (table,)).fetchall()

    return {row["column_name"] for row in rows}


def add_column(conn, table, name, definition):
    if name in columns(conn, table):
        return

    # При деплое старый сервер ещё работает и держит таблицы.
    # Каждую колонку добавляем отдельной короткой транзакцией:
    # не ждём блокировку дольше 3 секунд и пробуем снова, а не падаем в deadlock.
    conn.commit()
    last_error = None

    for attempt in range(10):
        try:
            conn.execute("SET LOCAL lock_timeout = '3s'")
            conn.execute(
                f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {name} {definition}"
            )
            conn.commit()
            return
        except (psycopg.errors.LockNotAvailable, psycopg.errors.DeadlockDetected) as error:
            conn.rollback()
            last_error = error
            print(f"[DB] {table}.{name}: таблица занята, повтор {attempt + 1}")
            time.sleep(1 + attempt)

    raise last_error


def backfill_exchange(conn):
    """Старым объявлениям проставляем отметку об обмене — отдельной короткой транзакцией.
    Внутри общей миграции это держало блокировки на всех машинах и при деплое ловило deadlock
    со старым сервером. Не получилось сейчас — не страшно, попробуем при следующем запуске."""
    conn.commit()
    for attempt in range(5):
        try:
            conn.execute("SET LOCAL lock_timeout = '2s'")
            conn.execute("""
                UPDATE cars SET exchange = CASE WHEN random() < 0.3 THEN 'yes'
                                                WHEN random() < 0.36 THEN 'no' ELSE 'none' END
                WHERE status='market' AND exchange IS NULL
            """)
            conn.commit()
            return
        except (psycopg.errors.LockNotAvailable, psycopg.errors.DeadlockDetected) as error:
            conn.rollback()
            print(f"[DB] обмен в объявлениях: таблица занята, повтор {attempt + 1} ({type(error).__name__})")
            time.sleep(1 + attempt)


def now():
    return datetime.now(timezone.utc).isoformat()


def parse_datetime(value):
    if not value:
        return None

    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)

    try:
        result = datetime.fromisoformat(
            str(value).replace("Z", "+00:00")
        )

        if result.tzinfo is None:
            result = result.replace(tzinfo=timezone.utc)

        return result.astimezone(timezone.utc)

    except (ValueError, TypeError):
        return None


def money_text(value):
    return f"{int(value):,}".replace(",", " ")


def round_price(value, step=1000):
    return int(round(value / step) * step)


# ---------------------------------------------------------
# ИГРОВОЕ ВРЕМЯ: 1 реальная минута = 1 игровой час
# ---------------------------------------------------------

GAME_SPEED = 60
GAME_TZ = timezone(timedelta(hours=3))
REAL_EPOCH = datetime(2026, 12, 11, 0, 0, tzinfo=timezone.utc)
GAME_EPOCH = datetime(2026, 12, 11, 6, 0, tzinfo=timezone.utc)  # 09:00 по Москве

MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"]


# У каждого игрока своё смещение времени: сон перематывает его вперёд.
_time_offset = contextvars.ContextVar("time_offset", default=(0, []))
# Язык игрока (заголовок X-Lang): на английском ИИ-продавцы и покупатели отвечают по-английски.
_lang = contextvars.ContextVar("lang", default="ru")
LANG_NOTE = ("\n\nIMPORTANT: the player is playing in English. Write your reply ONLY in natural, casual English "
             "(keep the same character, rules and numbers; prices in rubles, e.g. «850,000 ₽»).")


def game_now(real=None):
    real = real or datetime.now(timezone.utc)
    offset, _ = _time_offset.get()
    return GAME_EPOCH + (real - REAL_EPOCH) * GAME_SPEED + timedelta(seconds=offset)


_offsets = live.Keep(1800)      # смещение времени меняется только при перемотке — тогда и сбрасываем


def load_time_offset(pid):
    def load():
        with db() as conn:
            row = conn.execute(
                "SELECT time_offset, time_history FROM players WHERE id=%s", (pid,)
            ).fetchone()
        offset = int(row["time_offset"] or 0) if row else 0
        history = json.loads(row["time_history"]) if row and row["time_history"] else []
        return offset, history

    _time_offset.set(_offsets.get(pid, load))


def game_label(moment):
    local = moment.astimezone(GAME_TZ)
    today = game_now().astimezone(GAME_TZ).date()
    day = local.date()

    if day == today:
        prefix = "сегодня"
    elif day == today + timedelta(days=1):
        prefix = "завтра"
    else:
        prefix = f"{local.day} {MONTHS[local.month - 1]}"

    return f"{local:%H:%M} {prefix}"


def game_clock_info():
    return {
        "game_now": game_now().isoformat(),
        "speed": GAME_SPEED,
        "real_epoch": REAL_EPOCH.isoformat(),
        "game_epoch": GAME_EPOCH.isoformat(),
        "server_now": datetime.now(timezone.utc).isoformat(),
        # Когда игрок спал: [реальное время, смещение в секундах] — чтобы
        # время старых сообщений показывалось правильно.
        "offset_history": _time_offset.get()[1],
    }


@per_tx("cars")
def _car(conn, car_id):
    return conn.execute("SELECT * FROM cars WHERE id=%s", (car_id,)).fetchone()


def get_car(conn, car_id, lock=False):
    if lock:
        return conn.execute("SELECT * FROM cars WHERE id=%s FOR UPDATE", (car_id,)).fetchone()
    row = _car(conn, car_id)
    return dict(row) if row else None


def get_listing(conn, listing_id, player_id=None):
    query = """
        SELECT sl.*, c.name, c.year, c.mileage, c.condition,
               COALESCE(sl.ad_text, c.description) AS description, c.owner_id, c.status
        FROM sale_listings sl
        JOIN cars c ON c.id=sl.car_id
        WHERE sl.id=%s AND sl.active=1
    """

    args = [listing_id]

    if player_id is not None:
        query += " AND sl.player_id=%s"
        args.append(player_id)

    return conn.execute(query, args).fetchone()


def add_notification(conn, player_id, message, chat_id=None):
    conn.execute("""
        INSERT INTO notifications
        (player_id, message, created_at, is_read, chat_id)
        VALUES (%s, %s, %s, 0, %s)
    """, (player_id, message, now(), chat_id))
    conn.noted.add(int(player_id))        # его телефон обновит счётчик уведомлений


# ---------------------------------------------------------
# ПРИГЛАШЕНИЯ ДРУЗЕЙ
# ---------------------------------------------------------
# Ссылка t.me/<бот>?startapp=ref_<id>. Друг засчитывается, если пришёл впервые (новый игрок), а награда —
# 1 000 000 ₽ — приходит, когда он подписан на канал и купил первую машину, то есть правда играет.
REF_REWARD = 1_000_000
REF_RE = re.compile(r"^ref_?(\d{1,15})$")
BOT_USERNAME = os.getenv("BOT_USERNAME", "perekupcargamebot")


def ref_link(player_id):
    return f"https://t.me/{BOT_USERNAME}?startapp=ref_{player_id}"


def start_param_of(init_data):
    try:
        return dict(parse_qsl(init_data or "", keep_blank_values=True)).get("start_param") or ""
    except Exception:
        return ""


def tg_user_of(init_data):
    """Имя и username из подписанных данных Telegram (для сообщения админу)."""
    try:
        return json.loads(dict(parse_qsl(init_data or "", keep_blank_values=True)).get("user") or "{}")
    except Exception:
        return {}


def _who_html(uid, first=None, last=None, username=None, nick=None):
    name = " ".join(x for x in (first, last) if x) or nick or "Без имени"
    out = f'<a href="tg://user?id={uid}">{html.escape(name)}</a>'
    if username:
        out += f" (@{html.escape(username)})"
    if nick and nick != name:
        out += f" · в игре: <b>{html.escape(nick)}</b>"
    return out + f" <code>{uid}</code>"


def _notify_admin(text, team=False):
    """Сообщение владельцу в бот. team=True — ещё и команде из /team (рефералы, выплаты за друзей, подписки)."""
    try:
        if team:
            telegram_admin.notify_team_threadsafe(guard.LOOP, text)
        else:
            telegram_admin.notify_admin_threadsafe(guard.LOOP, text)
    except Exception as error:
        print(f"[ADMIN NOTIFY ERROR] {type(error).__name__}: {error}")


def is_new_player(conn, player_id):
    """Новичок: записи ещё нет, либо она создана меньше 30 минут назад и без единой сделки.
    Кто уже играл раньше — не новый друг и не новый игрок из рекламы."""
    p = conn.execute("SELECT joined_at FROM players WHERE id=%s", (player_id,)).fetchone()
    if not p:
        return True
    joined = p.get("joined_at")
    if not joined or joined < datetime.now(timezone.utc) - timedelta(minutes=30):
        return False
    return not conn.execute("SELECT 1 FROM transactions WHERE player_id=%s LIMIT 1", (player_id,)).fetchone()


def capture_start(player_id, code, user=None):
    """Параметр ссылки, по которой открыли игру или бота: ref_<id> — друг, src_<метка> — реклама."""
    if not code:
        return False
    if capture_referral(player_id, code, user):
        return True
    return capture_source(player_id, code, user)


def capture_referral(invited_id, code, user=None):
    m = REF_RE.match((code or "").strip())
    if not m:
        return False
    inviter_id = int(m.group(1))
    if inviter_id == int(invited_id):
        return False
    with db() as conn:
        if not conn.execute("SELECT 1 FROM players WHERE id=%s AND nickname IS NOT NULL", (inviter_id,)).fetchone():
            return False
        if not is_new_player(conn, invited_id):
            return False
        n = conn.execute("""INSERT INTO referrals (invited_id, inviter_id, created_at) VALUES (%s, %s, %s)
                            ON CONFLICT (invited_id) DO NOTHING""", (invited_id, inviter_id, now())).rowcount
    if n:
        print(f"[REFERRAL] {invited_id} приглашён {inviter_id}")
        try:
            with db() as conn:
                inv = conn.execute("SELECT nickname FROM players WHERE id=%s", (inviter_id,)).fetchone() or {}
                total = conn.execute("SELECT COUNT(*) n FROM referrals WHERE inviter_id=%s", (inviter_id,)).fetchone()["n"]
            u = user or {}
            _notify_admin(
                "🔗 <b>Новый игрок по реферальной ссылке</b>\n\n"
                f"👤 Пришёл: {_who_html(invited_id, u.get('first_name'), u.get('last_name'), u.get('username'))}\n"
                f"🎁 Пригласил: {_who_html(inviter_id, nick=inv.get('nickname'))}\n"
                f"👥 Всего приглашённых у него: {total}\n\n"
                f"Миллион придёт пригласившему, когда новичок купит первую машину.", team=True)
        except Exception as error:
            print(f"[REFERRAL NOTIFY ERROR] {type(error).__name__}: {error}")
    return bool(n)


def process_referrals(conn):
    """Выплаты за друзей, которые начали играть. Возвращает [(кто пригласил, ник друга)] для сообщений в боте."""
    rows = conn.execute("""
        SELECT r.invited_id, r.inviter_id FROM referrals r
        WHERE r.rewarded_at IS NULL
          AND EXISTS (SELECT 1 FROM transactions t WHERE t.player_id = r.invited_id AND t.kind = 'buy')
        ORDER BY r.created_at LIMIT 20
    """).fetchall()
    paid = []
    for r in rows:
        invited, inviter = int(r["invited_id"]), int(r["inviter_id"])
        if invited in BANNED or inviter in BANNED:
            continue
        if BOT_TOKEN and not check_subscription(invited):
            continue
        if not conn.execute("UPDATE referrals SET rewarded_at=%s WHERE invited_id=%s AND rewarded_at IS NULL",
                            (now(), invited)).rowcount:
            continue
        conn.execute("UPDATE players SET balance = balance + %s WHERE id=%s", (REF_REWARD, inviter))
        row = conn.execute("SELECT nickname FROM players WHERE id=%s", (invited,)).fetchone()
        nick = (row and row.get("nickname")) or "друг"
        log_transaction(conn, inviter, "referral", f"Друг в игре: {nick}", REF_REWARD)
        add_notification(conn, inviter, f"🎁 Твой друг {nick} начал играть — +{money_text(REF_REWARD)} ₽ за приглашение!")
        paid.append((inviter, nick))
        quests.on_friend(conn, inviter)
        inv = conn.execute("SELECT nickname, balance FROM players WHERE id=%s", (inviter,)).fetchone() or {}
        _notify_admin(
            "💰 <b>Выплата за друга</b>\n\n"
            f"🎁 {_who_html(inviter, nick=inv.get('nickname'))} получил +{money_text(REF_REWARD)} ₽\n"
            f"👤 Друг: {_who_html(invited, nick=nick)} купил первую машину\n"
            f"Баланс пригласившего: {money_text(int(inv.get('balance') or 0))} ₽", team=True)
    return paid


# ---------------------------------------------------------
# РЕКЛАМНЫЕ МЕТКИ: откуда пришёл игрок
# ---------------------------------------------------------
# У каждого рекламного поста своя ссылка t.me/<бот>?startapp=src_<метка> (или ?start=src_<метка> — через чат бота).
# Метка запоминается один раз и только у нового игрока. В боте /src по каждой метке видно, сколько людей открыли
# игру, сколько начали играть и купили машину, сколько друзей они позвали и почём вышел игрок.
# После «__» может идти служебный хвост рекламной сети (макросы {campaign_id}_{click_id} у AdsGram и т.п.):
# src_adsgram__123_abc → метка «adsgram», а хвост сохраняем отдельно, чтобы клики не дробили статистику.
SRC_RE = re.compile(r"^src_([a-z0-9_-]{1,40}?)(?:__([a-z0-9_-]{1,60}))?$", re.I)
SRC_NAME_RE = re.compile(r"^(?!.*__)[a-z0-9_-]{1,40}$")
SRC_MILESTONES = {1, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000}


def source_link(name):
    return f"https://t.me/{BOT_USERNAME}?startapp=src_{name}"


def source_name(text):
    """«src_Avto1», «avto1», «AVTO1» → «avto1». None — если метка не годится для ссылки."""
    s = (text or "").strip().lower()
    if s.startswith("src_"):
        s = s[4:]
    return s if SRC_NAME_RE.match(s) else None


def capture_source(player_id, code, user=None):
    m = SRC_RE.match((code or "").strip())
    if not m:
        return False
    name, click = m.group(1).lower().strip("_-"), m.group(2)
    if not name or "__" in name:
        return False
    with db() as conn:
        if not is_new_player(conn, player_id):
            return False
        n = conn.execute("""INSERT INTO player_sources (player_id, source, click_id, created_at) VALUES (%s, %s, %s, now())
                            ON CONFLICT (player_id) DO NOTHING""", (player_id, name, click)).rowcount
        total = conn.execute("SELECT COUNT(*) AS n FROM player_sources WHERE source=%s",
                             (name,)).fetchone()["n"] if n else 0
    if not n:
        return False
    print(f"[SOURCE] {player_id} пришёл по метке {name} (#{total})")
    if total in SRC_MILESTONES:
        try:
            if total == 1:
                u = user or {}
                _notify_admin(
                    f"📣 <b>Реклама заработала: {html.escape(name)}</b>\n\n"
                    f"Первый игрок по ссылке: {_who_html(player_id, u.get('first_name'), u.get('last_name'), u.get('username'))}\n\n"
                    "Все ссылки и цифры — /src")
            else:
                with db() as conn:
                    rows = source_rows(conn, name)
                _notify_admin(f"📣 <b>{html.escape(name)}: уже {total} игроков</b>\n\n"
                              + (source_line(rows[0]) if rows else "") + "\n\nВсе ссылки и цифры — /src")
        except Exception as error:
            print(f"[SOURCE NOTIFY ERROR] {type(error).__name__}: {error}")
    return True


def source_rows(conn, name=None):
    """Цифры по меткам: и тем, по которым уже пришли люди, и созданным в /src, но ещё без игроков."""
    return conn.execute("""
        WITH s AS (
            SELECT ps.source,
                   COUNT(*) AS players,
                   COUNT(p.nickname) AS named,
                   COUNT(b.x) AS buyers,
                   COUNT(*) FILTER (WHERE a.processed_at > now() - interval '1 day') AS active_day,
                   MIN(ps.created_at) AS first_at
            FROM player_sources ps
            LEFT JOIN players p ON p.id = ps.player_id
            LEFT JOIN player_activity a ON a.player_id = ps.player_id
            LEFT JOIN LATERAL (SELECT 1 AS x FROM transactions t
                               WHERE t.player_id = ps.player_id AND t.kind = 'buy' LIMIT 1) b ON true
            WHERE %(name)s::text IS NULL OR ps.source = %(name)s
            GROUP BY ps.source
        ), f AS (
            SELECT ps.source, COUNT(*) AS friends
            FROM referrals r JOIN player_sources ps ON ps.player_id = r.inviter_id
            WHERE %(name)s::text IS NULL OR ps.source = %(name)s
            GROUP BY ps.source
        )
        SELECT COALESCE(s.source, c.name) AS name,
               COALESCE(s.players, 0) AS players, COALESCE(s.named, 0) AS named,
               COALESCE(s.buyers, 0) AS buyers, COALESCE(s.active_day, 0) AS active_day,
               COALESCE(f.friends, 0) AS friends, COALESCE(c.cost, 0) AS cost, s.first_at
        FROM s
        FULL OUTER JOIN (SELECT * FROM ad_sources WHERE %(name)s::text IS NULL OR name = %(name)s) c
             ON c.name = s.source
        LEFT JOIN f ON f.source = COALESCE(s.source, c.name)
        ORDER BY COALESCE(s.players, 0) DESC, COALESCE(c.cost, 0) DESC, 1
    """, {"name": name}).fetchall()


def source_line(r):
    """Одна сводка по метке для бота: воронка, друзья и цена игрока."""
    out = (f"👥 Открыли игру: <b>{r['players']}</b> · 🎮 начали играть: <b>{r['named']}</b>\n"
           f"🚗 Купили машину: <b>{r['buyers']}</b> · 📅 заходили за сутки: {r['active_day']}")
    if r["friends"]:
        out += f"\n🔁 Позвали друзей: <b>{r['friends']}</b>"
    cost = int(r["cost"] or 0)
    if cost:
        out += f"\n💸 Потрачено {money_text(cost)} ₽"
        if r["players"]:
            out += f" → <b>{money_text(round(cost / r['players']))} ₽</b> за игрока"
        if r["buyers"]:
            out += f", {money_text(round(cost / r['buyers']))} ₽ за купившего"
    elif not r["players"]:
        out = "Пока никто не пришёл"
    return out


def log_transaction(conn, player_id, kind, title, amount, car_id=None, profit=None):
    """Запись для приложения «Банк»: доход, расход и прибыль со сделки."""
    conn.execute("""
        INSERT INTO transactions (player_id, kind, title, amount, car_id, profit, balance_after, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, (SELECT balance FROM players WHERE id=%s), %s)
    """, (player_id, kind, title, amount, car_id, profit, player_id, now()))
    touch(conn, player_id)
    if kind == "buy":
        conn.after.append(lambda: _refs.update(due=True))


def nickname_hint(player_id):
    """Подсказка для ИИ: как зовут игрока, чтобы иногда обращаться по имени."""
    try:
        with db() as conn:
            row = player_seen(conn, player_id)
    except Exception:
        return ""
    nick = (row or {}).get("nickname")
    if not nick:
        return ""
    return (f" Собеседника зовут {nick}. Иногда, но не в каждом сообщении, "
            f"обращайся к нему по имени — естественно, как в живой переписке.")


def xp_reward(conn, player_id, amount):
    """Начисляет опыт. За каждый новый уровень — награда и окно «Новый уровень»."""
    row = conn.execute("""
        UPDATE players SET total_xp=total_xp+%s WHERE id=%s
        RETURNING total_xp, level, levelup_queue
    """, (int(amount), player_id)).fetchone()

    if not row:
        return 0

    total = int(row["total_xp"])
    old_level = int(row["level"] or 1)
    level = max(old_level, progress.level_from_total(total))
    queue = json.loads(row["levelup_queue"] or "[]")

    for n in range(old_level + 1, level + 1):
        reward = progress.level_reward(n)
        if reward.get("money"):
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (reward["money"], player_id))
            log_transaction(conn, player_id, "level", f"Награда за {n} уровень", reward["money"])
        for tool in reward.get("tools", []):
            conn.execute("""
                INSERT INTO player_tools (player_id, tool, bought_at) VALUES (%s, %s, %s)
                ON CONFLICT (player_id, tool) DO NOTHING
            """, (player_id, tool, now()))
        add_notification(conn, player_id, f"⭐ Новый уровень {n} — «{progress.level_title(n)}»!")
        queue.append(n)

    conn.execute("""
        UPDATE players SET level=%s, xp=%s, levelup_queue=%s WHERE id=%s
    """, (level, total - progress.total_for_level(level), json.dumps(queue[-10:]), player_id))
    touch(conn, player_id)
    return level - old_level


@per_tx("players")
def player_row(conn, pid):
    """Строка игрока целиком: уровень, баланс, город, поездка — одним запросом на транзакцию, а не по одному на поле."""
    return conn.execute("SELECT * FROM players WHERE id=%s", (pid,)).fetchone()


_rows = live.personal(120)


def player_seen(conn, pid):
    """Строка игрока для экранов, которые только показывают (зал торгов опрашивают каждые полсекунды).
    Из памяти, пока у игрока ничего не менялось. Где тратятся деньги — player_row и проверка в самом запросе."""
    return remember(conn, _rows, pid, lambda: player_row(conn, pid))


def balance_of(conn, pid):
    return player_row(conn, pid)["balance"]


def player_level(conn, pid):
    row = player_row(conn, pid)
    return int(row["level"] or 1) if row else 1


def tasks_state(conn, pid, level):
    """Задания и достижения; для сложных достижений — вычисляемые значения (баланс, районы, жильё, музей)."""
    return progress.tasks_state(conn, pid, level, empire_routes.ach_extra(conn, pid))


def is_legacy(conn, pid):
    row = player_row(conn, pid)
    return bool(row and row["legacy"])


def feature_level(conn, pid):
    """Уровень для открытия функций. Старым игрокам всё, чем они пользовались, оставляем открытым."""
    return 99 if is_legacy(conn, pid) else player_level(conn, pid)


def slots_for(conn, pid):
    if player_row(conn, pid)["home_city"]:
        return world_slots(conn, pid)
    slots = progress.garage_slots(player_level(conn, pid))
    return max(slots, 5) if is_legacy(conn, pid) else slots


def need_level(conn, pid, level, what):
    if feature_level(conn, pid) < level:
        raise HTTPException(403, f"🔒 {what} откроется на {level} уровне")


# ---------------------------------------------------------
# МИР: где игрок, поездки, гаражи и мастерские
# ---------------------------------------------------------

class WorldError(HTTPException):
    def __init__(self, code, message, **extra):
        super().__init__(409, {"code": code, "message": message, **extra})


def _travel(row):
    try:
        return json.loads(row["travel"]) if row and row.get("travel") else None
    except Exception:  # noqa: BLE001
        return None


def resolve_travel(conn, pid):
    """Читает, где игрок. Если поездка закончилась — переносит его (и машину) в пункт назначения."""
    row = player_row(conn, pid)
    tr = _travel(row)
    if tr and game_now() >= parse_datetime(tr["arrive_at"]):
        conn.execute("UPDATE players SET city=%s, place=%s, travel=NULL WHERE id=%s",
                     (tr["to"], tr["to_place"], pid))
        if tr.get("car_id"):
            conn.execute("UPDATE cars SET city=%s, spot=%s, mileage=mileage+%s WHERE id=%s AND owner_id=%s",
                         (tr["to"], tr["to_place"], int(tr.get("km") or 0), tr["car_id"], pid))
        if tr["kind"] == "city":
            add_notification(conn, pid, f"🏁 Ты приехал: {tr['to']}")
        row = {**row, "city": tr["to"], "place": tr["to_place"], "travel": None}
        tr = None
    # «Центра» больше нет — кто там стоял, оказывается на вокзале.
    if row and row.get("city") and row.get("place") not in world.city_places(row["city"], row["home_city"]):
        fix = "home" if row["city"] == row["home_city"] else "station"
        conn.execute("UPDATE players SET place=%s WHERE id=%s", (fix, pid))
        row = {**row, "place": fix}
    return row, tr


def on_the_way(tr):
    return bool(tr) and game_now() >= parse_datetime(tr["depart_at"])


@per_tx("player_property")
def property_rows(conn, pid):
    return conn.execute("SELECT city, kind, slots FROM player_property WHERE player_id=%s ORDER BY bought_at",
                        (pid,)).fetchall()


def world_slots(conn, pid):
    return sum(int(r["slots"]) for r in property_rows(conn, pid) if r["kind"] == "garage")


def has_workshop(conn, pid, city):
    return any(r["city"] == city and r["kind"] == "workshop" for r in property_rows(conn, pid))


def car_arrived(car):
    at = car.get("arrive_at")
    return not at or parse_datetime(at) <= game_now()


def require_presence(conn, pid, city, what="Это"):
    """Осмотр, покупка, продажа — только лично: игрок должен быть в городе машины и не в дороге."""
    row, tr = resolve_travel(conn, pid)
    if not row.get("home_city") or not city or not world.is_city(city):
        return row
    if on_the_way(tr):
        raise WorldError("on_road", f"Ты в дороге до {tr['to']} — {what.lower()} можно будет после приезда",
                         city=city)
    if row["city"] != city:
        raise WorldError("away", f"{what} — только лично, в городе {city}. А ты сейчас: {row['city']}. "
                                 f"Доберись туда: билеты или своя машина.", city=city, here=row["city"])
    return row


SPOT_WHERE = {"garage": "в гараже", "home": "у дома", "station": "у вокзала", "workshop": "в мастерской",
              "auction": "на стоянке аукциона"}


def car_spot(car):
    return (car.get("spot") if hasattr(car, "get") else None) or "garage"


def require_workshop(conn, pid, car):
    """Ремонт — в своей мастерской того города, где стоит машина, и самому надо быть там."""
    row, tr = resolve_travel(conn, pid)
    if not row.get("home_city"):
        return
    city = car.get("city") or row["home_city"]
    if not car_arrived(car):
        raise WorldError("car_road", "Машина ещё едет на эвакуаторе")
    if not has_workshop(conn, pid, city):
        raise WorldError("no_workshop", f"В городе {city} у тебя нет мастерской",
                         city=city, price=world.workshop_price(city, row["home_city"]))
    if on_the_way(tr):
        raise WorldError("on_road", f"Ты в дороге до {tr['to']} — ремонт после приезда", city=city)
    if row["city"] != city:
        raise WorldError("away", f"Машина в городе {city} — ремонт там, в твоей мастерской. А ты сейчас: {row['city']}.",
                         city=city, here=row["city"])
    if row["place"] != "workshop":
        raise WorldError("go_place", "Ты не в мастерской — сначала доберись до неё", city=city, place="workshop",
                         here_place=row["place"])
    if "spot" not in car and car.get("id"):
        car = {**dict(car), "spot": conn.execute("SELECT spot FROM cars WHERE id=%s", (car["id"],)).fetchone()["spot"]}
    if car_spot(car) != "workshop":
        raise WorldError("car_place", f"{car.get('name') or 'Машина'} стоит {SPOT_WHERE.get(car_spot(car), 'не здесь')} — "
                                      f"съезди за ней и пригони в мастерскую", city=city, place=car_spot(car), car_id=car.get("id"))


@per_tx("cars")
def garage_count(conn, pid):
    return conn.execute("""
        SELECT COUNT(*) AS n FROM cars WHERE owner_id=%s AND status IN ('owned', 'listed') AND legend IS NULL AND quest IS NULL
    """, (pid,)).fetchone()["n"]


def check_price_level(conn, pid, price):
    cap = progress.price_cap(player_level(conn, pid))
    if cap is not None and price >= cap:
        raise HTTPException(403, f"🔒 Машины за {money_text(price)} ₽ откроются на "
                                 f"{progress.level_for_price(price)} уровне")


def check_can_buy(conn, pid, price, museum=False):
    level = player_level(conn, pid)
    cap = progress.price_cap(level)
    if cap is not None and price >= cap:
        raise HTTPException(403, f"🔒 Машины за {money_text(price)} ₽ откроются на "
                                 f"{progress.level_for_price(price)} уровне")
    if museum:          # легенда едет сразу в музей — место в гараже не нужно
        return
    slots = slots_for(conn, pid)
    if garage_count(conn, pid) >= slots:
        nxt = progress.next_slot_level(level)
        raise HTTPException(403, f"🅿️ Мест в гаражах: {slots} — все заняты. Продай машину или расширь гараж на карте")


# ---------------------------------------------------------
# ЗАЩИТА ОТ ДВОЙНЫХ СООБЩЕНИЙ
# ---------------------------------------------------------

_busy = set()
_busy_lock = threading.Lock()


@contextmanager
def busy(key):
    with _busy_lock:
        if key in _busy:
            raise HTTPException(
                429,
                "Подожди, собеседник ещё отвечает"
            )

        _busy.add(key)

    try:
        yield
    finally:
        with _busy_lock:
            _busy.discard(key)


# ---------------------------------------------------------
# СКРЫТЫЕ НЕИСПРАВНОСТИ И СТОИМОСТЬ МАШИНЫ
# ---------------------------------------------------------

DEFECTS = [
    "Скручен пробег",
    "Крашеное крыло после ДТП",
    "Подтекает масло из двигателя",
    "Изношены тормозные диски",
    "Стучит передняя подвеска",
    "Ржавчина на порогах",
    "Не работает кондиционер",
    "Трещина на лобовом стекле",
    "Горит Check Engine",
    "Проблемы с коробкой передач",
    "Битая фара",
    "Изношена резина",
    *electric.DEFECTS,
]

DEFECTS_BY_CONDITION = {
    "Отличное": (0, 1),
    "Хорошее": (0, 2),
    "Среднее": (1, 3),
    "Уставшее": (2, 4),
}


def generate_defects(condition):
    low, high = DEFECTS_BY_CONDITION.get(condition, (0, 2))
    count = random.randint(low, high)
    return random.sample(DEFECTS, count)


def parse_defects(value):
    if not value:
        return []

    try:
        result = json.loads(value)
        return result if isinstance(result, list) else []
    except (ValueError, TypeError):
        return []


# Запчасти продаются только в магазине, по отдельности. Ставятся в мастерской.
# (ключ, название, иконка, цена, раздел)
PARTS_LIST = [
    # Кузов
    ("hood", "Капот", "🚗", 24_000, "Кузов"),
    ("trunk", "Крышка багажника", "🚗", 18_000, "Кузов"),
    ("roof", "Крыша", "🚗", 45_000, "Кузов"),
    ("fbumper", "Передний бампер", "🚗", 14_000, "Кузов"),
    ("rbumper", "Задний бампер", "🚗", 13_000, "Кузов"),
    ("fl_fender", "Крыло переднее левое", "🚗", 12_000, "Кузов"),
    ("fr_fender", "Крыло переднее правое", "🚗", 12_000, "Кузов"),
    ("rl_fender", "Крыло заднее левое", "🚗", 26_000, "Кузов"),
    ("rr_fender", "Крыло заднее правое", "🚗", 26_000, "Кузов"),
    ("fl_door", "Дверь передняя левая", "🚪", 22_000, "Кузов"),
    ("fr_door", "Дверь передняя правая", "🚪", 22_000, "Кузов"),
    ("rl_door", "Дверь задняя левая", "🚪", 20_000, "Кузов"),
    ("rr_door", "Дверь задняя правая", "🚪", 20_000, "Кузов"),
    ("sill_l", "Порог левый", "🧱", 9_000, "Кузов"),
    ("sill_r", "Порог правый", "🧱", 9_000, "Кузов"),
    # Оптика и стёкла
    ("headlight_l", "Фара левая", "💡", 15_000, "Оптика и стёкла"),
    ("headlight_r", "Фара правая", "💡", 15_000, "Оптика и стёкла"),
    ("windshield", "Лобовое стекло", "🪟", 20_000, "Оптика и стёкла"),
    # Двигатель и коробка
    ("spark_plugs", "Свечи зажигания, комплект", "⚡", 4_000, "Двигатель и коробка"),
    ("ignition_coil", "Катушка зажигания", "⚡", 3_500, "Двигатель и коробка"),
    ("valve_gasket", "Прокладка клапанной крышки", "🛢️", 3_000, "Двигатель и коробка"),
    ("oil_pan_gasket", "Прокладка поддона", "🛢️", 2_000, "Двигатель и коробка"),
    ("crank_seal", "Сальник коленвала", "🛢️", 2_500, "Двигатель и коробка"),
    ("gearbox_kit", "Ремкомплект АКПП", "⚙️", 85_000, "Двигатель и коробка"),
    ("gearbox_oil", "Масло АКПП", "⚙️", 8_000, "Двигатель и коробка"),
    ("ac_compressor", "Компрессор кондиционера", "❄️", 35_000, "Двигатель и коробка"),
    # Ходовая
    ("arm_l", "Рычаг передний левый", "🔩", 9_000, "Ходовая"),
    ("arm_r", "Рычаг передний правый", "🔩", 9_000, "Ходовая"),
    ("strut_l", "Амортизатор передний левый", "🔩", 7_000, "Ходовая"),
    ("strut_r", "Амортизатор передний правый", "🔩", 7_000, "Ходовая"),
    ("brake_disc", "Тормозной диск передний", "🛞", 5_000, "Ходовая"),
    ("brake_pads", "Колодки передние, комплект", "🛞", 3_000, "Ходовая"),
    ("tire", "Шина", "⭕", 8_000, "Ходовая"),
    *electric.PARTS,
]

PARTS = {key: {"title": title, "icon": icon, "price": price, "category": cat}
         for key, title, icon, price, cat in PARTS_LIST}
PART_CATEGORIES = ["Кузов", "Оптика и стёкла", "Двигатель и коробка", "Ходовая", "Электрика"]


@lru_cache(maxsize=None)
def part_price(part, cls=0):
    """Цена новой детали для машин этого класса: чем дороже машина, тем дороже деталь (см. parts.py)."""
    return pricing.price(part, PARTS[part]["price"], cls)


def part_title(part, cls=0):
    return PARTS[part]["title"]


def part_name(part, cls=0):
    """Название с классом: «Капот для машин 8–15 млн ₽». У деталей на машины до миллиона — просто название."""
    return part_title(part, cls) + (f" {pricing.label(cls)}" if cls else "")


def car_class(car):
    """Класс запчастей этой машины. Считается от цены машины без поломок — за время владения не меняется."""
    return pricing.class_of(car_base(car))


# Какие запчасти нужны, чтобы убрать неисправность. Кузов и фара считаются отдельно — по машине.
DEFECT_PARTS = {
    "Проблемы с коробкой передач": ["gearbox_kit", "gearbox_oil"],
    "Горит Check Engine": ["spark_plugs", "ignition_coil"],
    "Подтекает масло из двигателя": ["valve_gasket", "oil_pan_gasket", "crank_seal"],
    "Стучит передняя подвеска": ["arm_l", "arm_r", "strut_l", "strut_r"],
    "Изношены тормозные диски": ["brake_disc", "brake_disc", "brake_pads"],
    "Изношена резина": ["tire", "tire", "tire", "tire"],
    "Не работает кондиционер": ["ac_compressor"],
    "Трещина на лобовом стекле": ["windshield"],
    "Ржавчина на порогах": ["sill_l", "sill_r"],
}

DEFECT_PENALTY = {
    "Проблемы с коробкой передач": 0.15, "Горит Check Engine": 0.06, "Подтекает масло из двигателя": 0.06,
    "Стучит передняя подвеска": 0.05, "Изношены тормозные диски": 0.03, "Изношена резина": 0.04,
    "Не работает кондиционер": 0.04, "Трещина на лобовом стекле": 0.03, "Ржавчина на порогах": 0.06,
    "Битая фара": 0.04, "Крашеное крыло после ДТП": 0.06, "Скручен пробег": 0.10,
    **electric.PENALTY,
}

# Пробег не вернуть — запчасти от этого нет.
UNFIXABLE = {"Скручен пробег"}

# ---------------------------------------------------------
# БИТЫЕ МАШИНЫ: после серьёзного ДТП части деталей нет, часть разбита
# ---------------------------------------------------------

WRECK_PREFIX = "wreck:"
WRECK_KINDS = {
    "front": ("удар спереди", ["fbumper", "hood", "headlight_l", "headlight_r", "fl_fender", "fr_fender", "windshield", "arm_l", "arm_r"]),
    "left": ("удар в левый бок", ["fl_door", "rl_door", "fl_fender", "rl_fender", "sill_l", "arm_l"]),
    "right": ("удар в правый бок", ["fr_door", "rr_door", "fr_fender", "rr_fender", "sill_r", "arm_r"]),
    "rear": ("удар сзади", ["rbumper", "trunk", "rl_fender", "rr_fender"]),
}
# Что может просто отсутствовать (сняли или потерялось). Остальное — на месте, но разбито.
WRECK_CAN_MISS = {"fbumper", "rbumper", "hood", "trunk", "headlight_l", "headlight_r",
                  "fl_fender", "fr_fender", "fl_door", "fr_door", "rl_door", "rr_door"}
WRECK_CHANCE = 0.1
NOSTART_CHANCE = 0.05


def parse_wreck(value):
    if isinstance(value, dict):
        return value
    try:
        res = json.loads(value) if value else None
        return res if isinstance(res, dict) and res.get("parts") else None
    except (ValueError, TypeError):
        return None


def active_wreck(car):
    w = parse_wreck(car.get("wreck"))
    return w if w and not w.get("fixed") else None


def wreck_title(w):
    return f"После ДТП: {w['title']}"


def make_wreck(price, rng=random):
    """Битая машина: что разбито и чего нет, сколько стоит как есть. None — если не выйдет выгодно.
    После восстановления машина стоит чуть меньше целой: история ДТП всё равно всплывёт."""
    full_price = int(price * 0.92)
    cls = pricing.class_of(full_price)
    kind = rng.choice(list(WRECK_KINDS))
    title, pool = WRECK_KINDS[kind]
    main = pool[:2]
    rest = rng.sample(pool[2:], rng.randint(1, min(4, len(pool) - 2)))
    chosen = main + rest
    # Детали не должны стоить больше 45% машины — иначе это хлам, а не машина под восстановление.
    while chosen and sum(part_price(p, cls) for p in chosen) > full_price * 0.45:
        chosen.pop()
    if len(chosen) < 2:
        return None
    parts = [{"part": p, "missing": p in WRECK_CAN_MISS and rng.random() < 0.4} for p in chosen]
    return {"kind": kind, "title": title, "full": int(full_price), "parts": parts, **wreck_price(full_price, parts, rng)}


def wreck_price(full_price, parts, rng=random):
    """Сколько просят за битую и на сколько она сейчас дешевле целой."""
    cost = sum(part_price(p["part"], pricing.class_of(full_price)) for p in parts)
    step = 5000 if full_price < 1_000_000 else 10000
    asking = max(5000, int(round(pricing.wreck_asking(full_price, cost, rng) / step) * step))
    return {"asking": asking, "loss": max(0, int(full_price) - int(asking * rng.uniform(1.04, 1.1)))}


def wreck_text(w):
    miss = [PARTS[p["part"]]["title"].lower() for p in w["parts"] if p["missing"]]
    broken = [PARTS[p["part"]]["title"].lower() for p in w["parts"] if not p["missing"]]
    lines = [f"Битая, {w['title']}."]
    if miss:
        lines.append("Нет: " + ", ".join(miss) + ".")
    if broken:
        lines.append("Разбито: " + ", ".join(broken) + ".")
    lines.append(random.choice([
        "Продаю как есть, под восстановление. Двигатель и коробка живые.",
        "Восстанавливать некогда — отдам дёшево. Мотор заводится.",
        "Кузов по геометрии ровный, остальное поменять на болтах. Торг у капота.",
        "Отдам за полцены, всё навесное купите — будет как новая.",
    ]))
    return " ".join(lines)


def wreck_public(w):
    """Что показываем в объявлении: список деталей."""
    if not w:
        return None
    return {"title": w["title"], "fixed": bool(w.get("fixed")),
            "parts": [{"part": p["part"], "title": PARTS[p["part"]]["title"], "icon": PARTS[p["part"]]["icon"],
                       "missing": p["missing"]} for p in w["parts"]],
            "parts_cost": sum(part_price(p["part"], pricing.class_of(w["full"])) for p in w["parts"])}


def car_base(car):
    """Цена машины «как целая»: у битой — сколько она стоит после восстановления."""
    w = parse_wreck(car.get("wreck"))
    return int(w["full"]) if w else int(car.get("price") or 0)



def nice_price(value):
    """Ровная цена для глаз: до миллиона — до тысяч, дальше — до десятков и сотен тысяч."""
    value = int(value or 0)
    step = 1000 if value < 1_000_000 else 10_000 if value < 10_000_000 else 100_000 if value < 1_000_000_000 else 1_000_000
    return int(round(value / step)) * step


def market_avg(car, mine=False):
    """Средний рынок: сколько стоит такая машина без скрытых поломок. Это та же цена, от которой считают покупатели.
    У чужого объявления — по городу продавца, у своей машины (mine) — по городу, где она сейчас, и вместе с её номером:
    красивый номер на чужой машине продавец не замечает, это находка для внимательных."""
    if mine:
        return nice_price(car_base(car) * city_factor(car) + int(car.get("plate_add") or 0))
    w = parse_wreck(car.get("wreck"))
    return nice_price(w["full"] if w else car.get("market_price") or car.get("price") or 0)


# Инструмент для замены каждой детали. Головка — под размер болтов этой детали.
_BODY10 = ["ratchet", "s10"]
_WHEEL = ["jack", "ratchet", "s17"]
PART_TOOLS = {
    **{k: _BODY10 for k in ["hood", "trunk", "roof", "fbumper", "rbumper", "fl_fender", "fr_fender", "rl_fender", "rr_fender",
                            "headlight_l", "headlight_r", "ignition_coil", "valve_gasket"]},
    **{k: ["ratchet", "s13"] for k in ["fl_door", "fr_door", "rl_door", "rr_door", "windshield", "ac_compressor"]},
    "sill_l": ["ratchet", "s8"], "sill_r": ["ratchet", "s8"],
    "spark_plugs": ["ratchet", "s16"],
    "oil_pan_gasket": ["jack", "ratchet", "s10"],
    **{k: ["jack", "ratchet", "s13"] for k in ["crank_seal", "gearbox_kit", "gearbox_oil"]},
    **{k: _WHEEL + ["s19"] for k in ["arm_l", "arm_r", "strut_l", "strut_r"]},
    **{k: _WHEEL for k in ["brake_disc", "brake_pads", "tire"]},
    **electric.PART_TOOLS,
}


def repairs_done(car):
    return set(parse_defects(car.get("repairs_done")))


def repairs_removed(car):
    """Работы, где сломанную деталь сняли, а новую ещё не поставили."""
    return set(parse_defects(car.get("repairs_removed")))


def repair_jobs(car):
    """Список работ по машине: что именно сломано и какая запчасть нужна. id работы стабилен."""
    defects = parse_defects(car.get("hidden_defects"))
    done = repairs_done(car)
    jobs = []

    def add(defect, job_id, part):
        jobs.append({"id": job_id, "defect": defect, "part": part, "done": job_id in done})

    _, cause = body_damage(car["id"], defects)

    for defect in defects:
        if defect in electric.ALL:
            k = electric.ALL.index(defect)
            if car.get("elec_known"):
                part = electric.cause(car["id"], defect)
                add(defect, f"{part}:e{k}", part)
                jobs[-1]["exact"] = True
            else:
                for part in electric.CANDIDATES[defect]:
                    add(defect, f"{part}:e{k}", part)
                    jobs[-1]["blind"] = True
            continue
        if defect in DEFECT_PARTS:
            for i, part in enumerate(DEFECT_PARTS[defect]):
                add(defect, f"{part}:{i}", part)
        elif defect == "Битая фара":
            side = random.Random(f"lamp:{car['id']}").choice(["l", "r"])
            add(defect, f"headlight_{side}:0", f"headlight_{side}")
        for panel, who in cause.items():
            if who == defect:
                add(defect, f"panel:{panel}", panel)

    w = active_wreck(car)
    if w:
        for p in w["parts"]:
            add(wreck_title(w), WRECK_PREFIX + p["part"], p["part"])
            jobs[-1]["wreck"] = True

    return jobs


def defect_loss(base, defect, jobs=(), car_id=None):
    """Насколько неисправность роняет цену. Ремонт всегда окупается: потеря не меньше 1.5 цены запчастей."""
    loss = base * (pricing.nostart_share(base) if defect == electric.NO_START else DEFECT_PENALTY.get(defect, 0.06))
    cls = pricing.class_of(base)
    if defect in electric.ALL and car_id is not None:
        # электрику чинит одна деталь — настоящая причина, а не всё, что можно поменять наугад
        parts_price = part_price(electric.cause(car_id, defect), cls)
    else:
        parts_price = sum(part_price(j["part"], cls) for j in jobs if j["defect"] == defect)
    if defect in electric.DEFECTS or defect == "Горит Check Engine":
        # копеечная деталь не добавляет дорогой машине миллионы
        loss = min(loss, max(parts_price * pricing.GAIN_MAX, loss * pricing.GAIN_FREE / max(1, base)))
    return max(loss, parts_price * 1.5)


def car_value(car, assume_repaired=False):
    """Реальная рыночная стоимость. Каждая поставленная запчасть возвращает часть цены."""
    base = car_base(car)
    cls = pricing.class_of(base)
    defects = parse_defects(car.get("hidden_defects"))
    jobs = repair_jobs(car) if car.get("id") is not None else []
    loss = 0
    w = active_wreck(car)
    floor = 0.25 if w else 0.5
    if w and not assume_repaired:
        mine = [j for j in jobs if j.get("wreck")]
        if mine:
            total = sum(part_price(j["part"], cls) for j in mine)
            left = sum(part_price(j["part"], cls) for j in mine if not j["done"])
            loss += w["loss"] * left / max(1, total)
        else:
            loss += w["loss"]
    for d in defects:
        mine = [j for j in jobs if j["defect"] == d]
        full = defect_loss(base, d, mine, car.get("id"))
        if d in electric.ALL:
            # электрика либо работает, либо нет: деталь «наугад» цену не возвращает
            loss += 0 if assume_repaired and car.get("id") is not None else full
            continue
        if not mine:
            loss += 0 if (assume_repaired and d not in UNFIXABLE and car.get("id") is not None) else full
            continue
        if assume_repaired:
            continue
        total = sum(part_price(j["part"], cls) for j in mine)
        left = sum(part_price(j["part"], cls) for j in mine if not j["done"])
        loss += full * left / max(1, total)
    value = max(base * floor, base - loss) + bodywork.bonus(car)
    # Цена задана в одном городе, а продаётся машина там, где стоит сейчас. Хороший номер стоит одинаково везде.
    value *= city_factor(car)
    return int(value) + int(car.get("plate_add") or 0)


def city_factor(car):
    city, pc = car.get("city"), car.get("price_city")
    if "city" not in car and car.get("id") is not None:
        with db_read() as c2:
            row = c2.execute("SELECT city, price_city FROM cars WHERE id=%s", (car["id"],)).fetchone()
        if row:
            city, pc = row["city"], row["price_city"]
    if not city or not world.is_city(city):
        return 1.0
    return world.price_k(city) / world.price_k(pc if pc and world.is_city(pc) else "Москва")


# ---------------------------------------------------------
# ГЕНЕРАЦИЯ РЫНКА
# ---------------------------------------------------------

# Каталог моделей лежит в app/data/cars.txt (500 моделей), см. car_catalog.py

CONDITION_FACTOR = {
    "Отличное": 1.08,
    "Хорошее": 1.0,
    "Среднее": 0.9,
    "Уставшее": 0.78,
}

DESCRIPTIONS = {
    "Отличное": [
        "Ухоженный автомобиль, один владелец.",
        "Гаражное хранение, вложений не требует.",
        "Один владелец, обслуживание у дилера, все чеки на руках.",
        "Не бита, не крашена. Торг только у капота.",
        "Состояние нового, ездили только летом.",
    ],
    "Хорошее": [
        "Обслуживался вовремя, есть мелкие сколы.",
        "Семейный автомобиль, всё работает.",
        "Продаю в связи с покупкой новой машины. Небольшой торг.",
        "Сел и поехал. Масло менял вовремя, расходники свежие.",
        "Пара мелких царапин, по технике вопросов нет.",
    ],
    "Среднее": [
        "Есть недочёты по кузову, на ходу.",
        "Требует небольших вложений, торг уместен.",
        "Пара элементов в окрасе, ходовую надо пройти. Цена с учётом этого.",
        "Есть рыжики на порогах, мотор и коробка в порядке.",
    ],
    "Уставшее": [
        "Машина на каждый день, нужен ремонт.",
        "Продаю как есть, торг у капота.",
        "Срочно! Нужны деньги. Много чего делать, но едет.",
        "Стояла во дворе два года. Заводится с толкача, остальное смотрите сами.",
    ],
}

SELLER_NAMES = [
    "Сергей", "Андрей", "Виктор", "Дмитрий", "Игорь",
    "Максим", "Олег", "Николай", "Артём", "Евгений",
    "Галина", "Ашот", "Руслан", "Тимур", "Наталья",
    "Ильдар", "Павел", "Константин", "Марина", "Вадим",
    "Гоша", "Рустам", "Светлана", "Кирилл", "Арсен",
]

MARKET_CONDITIONS = ["Отличное", "Хорошее", "Среднее", "Уставшее"]
MARKET_CONDITION_WEIGHTS = [15, 45, 28, 12]

# Сколько объявление висит на рынке, пока его не купит «кто-то другой»
# (реальные часы; 1 реальная минута = 1 игровой час, т.е. 2,5–30 игровых дней).
LISTING_LIFETIME_HOURS = (1, 12)


NEW_CAR_SQL = """
    INSERT INTO cars
    (owner_id, name, year, mileage, condition, price, min_price,
     status, seller_name, seller_id, description, hidden_defects,
     brand, model, body, gearbox, color, color_hex, city, owners, photos,
     tag, market_price, views, listed_at, expires_at, wreck, repairs_removed, price_city, exchange)
    VALUES """
NEW_CAR_ROW = "(NULL, %s, %s, %s, %s, %s, %s, 'market'" + ", %s" * 22 + ")"


def generate_market_cars(conn, specs):
    """Новые объявления пачкой: продавцы — одним запросом, машины — по сотне за раз.
    specs — [{listed_at, city, cheap}], всё необязательное."""
    specs = list(specs)
    rows = [new_market_car(seller, **spec) for seller, spec in zip(reviews.pick_sellers(conn, len(specs)), specs)]
    for i in range(0, len(rows), 100):
        part = rows[i:i + 100]
        conn.execute(NEW_CAR_SQL + ", ".join([NEW_CAR_ROW] * len(part)), [v for r in part for v in r])
    return len(rows)


def generate_market_car(conn, listed_at=None, city=None, cheap=False):
    generate_market_cars(conn, [{"listed_at": listed_at, "city": city, "cheap": cheap}])


def new_market_car(seller, listed_at=None, city=None, cheap=False):
    """Случайная машина этого продавца — значения для NEW_CAR_SQL."""
    # Город продавца: в каждом свой уровень цен (Москва = 1.0) и свои любимые марки.
    city = city or world.pick_city()
    car = car_catalog.make_listing(
        CONDITION_FACTOR, MARKET_CONDITIONS, MARKET_CONDITION_WEIGHTS, brands=world.CITY_BRANDS.get(city)
    )
    # «Ведро» для новичка с 50 000 ₽: дешёвая машина не дороже ~60 тыс.
    for _ in range(40 if cheap else 0):
        car = car_catalog.make_listing(CONDITION_FACTOR, MARKET_CONDITIONS, MARKET_CONDITION_WEIGHTS,
                                       brands=world.CITY_BRANDS.get(city), pool=car_catalog.CHEAP)
        if car["price"] <= BUCKET_PRICE:
            break
    car["city"] = city
    ck = world.price_k(car["city"])
    if ck != 1.0:
        step = 5000 if car["price"] >= 300_000 else 1000
        for key in ("price", "min_price", "market_price"):
            if car.get(key):
                car[key] = max(step, int(round(car[key] * ck / step) * step))
    market = int(car.get("market_price") or car["price"])
    wreck = make_wreck(market) if random.random() < WRECK_CHANCE and car["price"] >= 150_000 else None
    if wreck:
        car["tag"] = "wreck"
    now_dt = datetime.now(timezone.utc)
    listed_at = listed_at or now_dt
    expires_at = listed_at + timedelta(hours=random.uniform(*LISTING_LIFETIME_HOURS))
    # Часть машин уходит быстро: выгодные разбирают за минуты, кто-то передумал продавать.
    if random.random() < (0.35 if car.get("tag") in ("deal", "wreck") else 0.12):
        expires_at = listed_at + timedelta(minutes=random.uniform(8, 35))
    # Выложена «задним числом» (дозаполнение рынка) — пусть ещё повисит, а не исчезнет на следующем шаге.
    if listed_at < now_dt and expires_at < now_dt + timedelta(minutes=20):
        expires_at = now_dt + timedelta(minutes=random.uniform(20, 240))
    condition = car["condition"]
    defects, description = reviews.adjust_listing(
        seller, generate_defects(condition), DEFECTS, random.choice(DESCRIPTIONS[condition]))
    removed = []
    if wreck:
        car["price"] = wreck["asking"]
        car["min_price"] = max(5000, int(round(wreck["asking"] * random.uniform(0.84, 0.92) / 5000) * 5000))
        car["tag"] = "wreck"
        description = wreck_text(wreck)
        # Детали после ДТП: битую машину красить по-старому никто не будет — других «крашеных» нет.
        defects = [d for d in defects if d not in ("Крашеное крыло после ДТП", "Битая фара")]
        removed = [WRECK_PREFIX + p["part"] for p in wreck["parts"] if p["missing"]]
    elif car["price"] >= 80_000 and random.random() < NOSTART_CHANCE:
        # «Не заводится, продаю как есть»: продавец не искал причину и сбросил цену.
        # Часто там аккумулятор, предохранитель или масса — дёшево, если прозвонить мультиметром.
        car["price"], car["min_price"] = nostart_price(market)
        car["tag"] = "nostart"
        description = random.choice(electric.NOSTART_TEXTS)
        defects = [d for d in defects if d not in electric.ALL] + [electric.NO_START]

    return (
        car["name"], car["year"], car["mileage"], condition,
        car["price"], car["min_price"],
        seller["name"], seller["id"],
        description,
        json.dumps(defects, ensure_ascii=False),
        car["brand"], car["model"], car["body"], car["gearbox"],
        car["color"], car["color_hex"], car["city"], car["owners"], car["photos"],
        car["tag"], car["market_price"],
        int(random.uniform(0, 40) * max(0.0, (datetime.now(timezone.utc) - listed_at).total_seconds() / 3600 + 0.2)),
        listed_at, expires_at,
        json.dumps(wreck, ensure_ascii=False) if wreck else None, json.dumps(removed), car["city"],
        pick_exchange_flag(),
    )


def nostart_price(market, rng=random):
    """Цена и минимум для машины, которая не заводится: заметно ниже рынка."""
    step = 5000 if market < 1_000_000 else 10000
    price = max(step, int(round(market * (1 - pricing.nostart_share(market)) * rng.uniform(.98, 1.06) / step) * step))
    return price, max(5000, int(round(price * rng.uniform(.86, .93) / 5000) * 5000))


def market_share():
    """Сколько объявлений положено каждому городу — по населению."""
    total_pop = sum(c["pop"] for c in world.CITIES.values())
    return {name: int(MARKET_SIZE * c["pop"] / total_pop) for name, c in world.CITIES.items()}


def market_per_city(conn):
    return {r["city"]: int(r["n"]) for r in conn.execute(
        "SELECT city, COUNT(*) AS n FROM cars WHERE status='market' AND owner_id IS NULL GROUP BY city").fetchall()}


def ensure_market(conn):
    """Наполнить опустевший рынок (первый запуск, ночь без игроков): машины выкладываются «задним числом» —
    до 6 реальных часов, то есть до 15 игровых дней."""
    now_dt = datetime.now(timezone.utc)
    ago = lambda: now_dt - timedelta(minutes=6 * 60 * random.random() ** 1.6)
    per = market_per_city(conn)
    # Новый город (или опустевший) сразу получает свою долю объявлений.
    specs = [{"listed_at": ago(), "city": name} for name, want in market_share().items()
             for _ in range(max(0, want - per.get(name, 0)))]
    count = sum(per.values()) + len(specs)
    if count < MARKET_FLOOR:
        specs += [{"listed_at": ago()} for _ in range(MARKET_SIZE - count)]
    generate_market_cars(conn, specs)


BUCKET_PRICE = 60_000
BUCKETS = {"Москва": 5, "Санкт-Петербург": 3}     # сколько «вёдер» держим на рынке, в других городах — 2


def ensure_buckets(conn):
    """Сюжет «С нуля»: новичок с 50 000 ₽ должен найти, с чего начать. В каждом городе — пара дешёвых машин."""
    have = {r["city"]: r["n"] for r in conn.execute("""
        SELECT city, COUNT(*) AS n FROM cars WHERE status='market' AND owner_id IS NULL AND price <= %s GROUP BY city
    """, (BUCKET_PRICE,)).fetchall()}
    generate_market_cars(conn, [{"city": name, "cheap": True} for name in world.CITIES
                                for _ in range(max(0, BUCKETS.get(name, 2) - have.get(name, 0)))])


def reprice_special(conn):
    """Один раз после обновления цен на запчасти: битые и «не заводится» на рынке пересчитываем по новым правилам."""
    if not war.once(conn, "parts-electric-only"):
        return
    for car in conn.execute("""SELECT id, price, market_price, tag, wreck FROM cars
                               WHERE status='market' AND owner_id IS NULL AND legend IS NULL AND tag IN ('wreck', 'nostart')
                               FOR UPDATE SKIP LOCKED""").fetchall():
        market = int(car["market_price"] or car["price"])
        w = parse_wreck(car["wreck"])
        if w:
            full = int(market * .92)
            w.update(full=full, **wreck_price(full, w["parts"]))
            price, low = w["asking"], max(5000, int(round(w["asking"] * random.uniform(.84, .92) / 5000) * 5000))
        else:
            price, low = nostart_price(market)
        conn.execute("UPDATE cars SET price=%s, min_price=%s, wreck=%s WHERE id=%s",
                     (price, low, json.dumps(w, ensure_ascii=False) if w else None, car["id"]))


def undo_cheap_parts(conn):
    """Один раз: 26.12 после 13:15 детали на дорогие машины продавались за копейки. Кто купил и не поставил — деньги назад,
    деталь в магазин, иначе её вернули бы за полцены от настоящей и заработали миллионы."""
    if not war.once(conn, "parts-cheap-window"):
        return
    names = {f"Запчасть: {part_name(p, c)}": (p, c) for p in PARTS if p not in pricing.GROW for c in range(1, len(pricing.STEPS))}
    for t in conn.execute("""SELECT player_id, title, amount FROM transactions
                             WHERE kind='shop' AND amount < 0 AND created_at >= '2026-12-26T10:15:00+00:00' AND title = ANY(%s)""",
                          (list(names),)).fetchall():
        part, cls = names[t["title"]]
        if -t["amount"] >= part_price(part, cls) * .6:
            continue
        if conn.execute("UPDATE player_parts SET qty=qty-1 WHERE player_id=%s AND part=%s AND qty>0 RETURNING qty",
                        (t["player_id"], pricing.key(part, cls))).fetchone():
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (-t["amount"], t["player_id"]))
            log_transaction(conn, t["player_id"], "shop", f"Возврат в магазин: {part_name(part, cls)}", -t["amount"])


def fix_bodies(conn):
    """Один раз: у проданных и купленных машин — тот же кузов, что теперь в каталоге (от него зависят 3D-модель и фото)."""
    if not war.once(conn, "bodies-by-catalog"):
        return
    conn.execute("""UPDATE cars c SET body=t.body FROM unnest(%s::text[], %s::text[], %s::text[]) AS t(brand, model, body)
                    WHERE c.brand=t.brand AND c.model=t.model AND c.legend IS NULL AND c.body IS DISTINCT FROM t.body""",
                 tuple([t[k] for t in car_catalog.CATALOG] for k in ("brand", "model", "body")))


def heal_legends(conn):
    """Купленная легенда — всегда на постаменте и в гараже (раньше уезжала только в музей)."""
    conn.execute("UPDATE cars SET status='owned' WHERE status='museum' AND owner_id IS NOT NULL")
    for r in conn.execute("""SELECT id, owner_id, legend FROM cars
                             WHERE legend IS NOT NULL AND owner_id IS NOT NULL AND status IN ('owned', 'listed')""").fetchall():
        if r["legend"] in empire_routes.E.RETIRED:
            continue                              # её переносит retire_legends
        if not conn.execute("SELECT 1 FROM museum WHERE player_id=%s AND legend=%s", (r["owner_id"], r["legend"])).fetchone():
            empire_routes.put_in_museum(conn, r["owner_id"], r["legend"], r["id"])


def ensure_market_legends(conn):
    """Легенды музея, которые продаются на обычном рынке (у каждого игрока свой экземпляр — см. fork_listing)."""
    for lg in empire_routes.E.LEGENDS:
        if lg["where"] != "market":
            continue
        if conn.execute("SELECT 1 FROM cars WHERE legend=%s AND status='market' AND owner_id IS NULL LIMIT 1",
                        (lg["key"],)).fetchone():
            continue
        price = int(lg["value"])
        conn.execute("""
            INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, seller_name, description,
                              hidden_defects, brand, model, body, gearbox, color, color_hex, city, owners, photos, tag,
                              market_price, views, listed_at, expires_at, price_city, legend)
            VALUES (NULL,%s,%s,%s,'Отличное',%s,%s,'market','Коллекционер из Тольятти',%s,'[]',%s,%s,%s,'Механика',%s,%s,
                    'Москва',1,14,'legend',%s,0,NOW(),'2100-01-01','Москва',%s)
        """, (lg["name"], lg["year"], lg["mileage"], price, int(price * 0.95),
              "🏛️ Легенда для музея. " + lg["story"] + " Торг уместен, но в пределах разумного.",
              lg["brand"], lg["model"], lg["body"], lg["color"], lg["color_hex"], price, lg["key"]))


# ---------------------------------------------------------
# ЧИСТКА БАЗЫ: раз в сутки удаляем то, что никто больше не увидит
# ---------------------------------------------------------
CLEANUP_DAYS = 30
_cleanup_day = None


def cleanup_db(conn, days=CLEANUP_DAYS, batch=5000):
    """Ушедшие с рынка объявления (их купили «другие» или сняли) старше days дней — вместе с перепиской,
    торгом, избранным и отчётами по ним. Купленные игроками машины, банк и отзывы не трогаем.
    Плюс прочитанные уведомления старше 60 дней. Возвращает, сколько удалено."""
    removed = {"cars": 0, "notifications": 0}
    # Ушедшие объявления, которых не касался ни один игрок (без торга, чата, избранного, отчётов, записей),
    # не храним месяц: рынок большой, их тысячи в день.
    while True:
        n = conn.execute("""
            DELETE FROM cars c WHERE c.id IN (
                SELECT id FROM cars x
                WHERE x.status='gone' AND x.owner_id IS NULL AND COALESCE(x.expires_at, x.listed_at) < NOW() - INTERVAL '3 days'
                  AND NOT EXISTS (SELECT 1 FROM car_negotiations t WHERE t.car_id = x.id)
                  AND NOT EXISTS (SELECT 1 FROM chat_messages t WHERE t.car_id = x.id)
                  AND NOT EXISTS (SELECT 1 FROM favorites t WHERE t.car_id = x.id)
                  AND NOT EXISTS (SELECT 1 FROM car_reports t WHERE t.car_id = x.id)
                  AND NOT EXISTS (SELECT 1 FROM appointments t WHERE t.car_id = x.id)
                  AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.car_id = x.id)
                  AND NOT EXISTS (SELECT 1 FROM reviews t WHERE t.car_id = x.id)
                LIMIT %s)
        """, (batch,)).rowcount or 0
        removed["cars"] += n
        if n < batch:
            break
    while True:
        ids = [r["id"] for r in conn.execute("""
            SELECT id FROM cars
            WHERE status='gone' AND owner_id IS NULL AND COALESCE(expires_at, listed_at) < NOW() - make_interval(days => %s)
            LIMIT %s
        """, (days, batch)).fetchall()]
        if not ids:
            break
        for table in ("car_negotiations", "chat_messages", "favorites", "car_reports"):
            conn.execute(f"DELETE FROM {table} WHERE car_id = ANY(%s)", (ids,))
        conn.execute("DELETE FROM appointments WHERE car_id = ANY(%s) AND status NOT IN ('scheduled', 'arrived', 'inspecting')", (ids,))
        conn.execute("DELETE FROM cars WHERE id = ANY(%s) AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.car_id = cars.id)", (ids,))
        removed["cars"] += len(ids)
        if len(ids) < batch:
            break
    old = (datetime.now(timezone.utc) - timedelta(days=60)).isoformat()
    removed["notifications"] = conn.execute(
        "DELETE FROM notifications WHERE is_read=1 AND created_at < %s RETURNING id", (old,)).rowcount or 0
    return removed


def daily_cleanup(conn):
    global _cleanup_day
    today = datetime.now(timezone.utc).date()
    if _cleanup_day == today:
        return
    _cleanup_day = today
    r = cleanup_db(conn)
    plates_routes.cleanup(conn)
    print(f"[CLEANUP] удалено старых объявлений: {r['cars']}, уведомлений: {r['notifications']}")


def fix_old_listings(conn):
    """Один раз после запуска: объявления без срока или со слишком долгим сроком — к обычному."""
    conn.execute("""
        UPDATE cars SET listed_at=NOW() - (random() * INTERVAL '12 hours'),
                        expires_at=NOW() + (random() * INTERVAL '24 hours')
        WHERE status='market' AND owner_id IS NULL AND expires_at IS NULL
    """)
    conn.execute("""
        UPDATE cars SET expires_at = listed_at + (INTERVAL '1 hour' + random() * INTERVAL '11 hours')
        WHERE status='market' AND owner_id IS NULL AND legend IS NULL
          AND expires_at > listed_at + INTERVAL '12 hours'
    """)


# Фоновые дела рынка: раз в сколько секунд. 0 — шаг сам знает, когда ему пора, и зря базу не трогает.
MARKET_STEPS = (
    ("reprice", lambda conn: reprice_special(conn), 86400),                     # один раз: битые и «не заводится» — по новым ценам деталей
    ("fix_old", fix_old_listings, 86400),
    ("undo_cheap", lambda conn: undo_cheap_parts(conn), 86400),                 # один раз: детали, купленные по ошибочной цене
    ("one_bath", lambda conn: one_bath(conn), 86400),                           # ванна, купленная в другом городе, — на общий склад
    ("fix_bodies", lambda conn: fix_bodies(conn), 86400),                       # один раз: кузов старых машин — как в каталоге
    ("mp_tick", lambda conn: torgi.mp_tick(conn), 0),                           # онлайн-торги: закрываем лоты, даже если в зале никого
    ("season_settle", lambda conn: empire_routes.season_settle(conn), 0),       # награды прошедших сезонов
    ("war", lambda conn: war.tick(conn), 0),                                    # война районов: доход за день, новые районы, напоминания
    ("buckets", ensure_buckets, 300),                                           # дешёвые машины для старта с 50 000 ₽
    ("legends", ensure_market_legends, 900),                                    # «Копейка за миллиард» всегда ждёт на рынке
    ("retire_legends", lambda conn: empire_routes.retire_legends(conn), 3600),  # убранные из музея легенды → замена
    ("heal_legends", heal_legends, 1800),                                       # купленная легенда всегда на постаменте и в гараже
    ("hands", lambda conn: hands.cleanup(conn), 3600),                          # рынок легенд: объявления без легенды
    ("cleanup", daily_cleanup, 0),                                              # раз в сутки — чистка старого
    ("money_watch", guard.money_watch, 0),                                      # подозрительный рост денег → сообщение владельцу
)
_step_at = {}               # шаг → когда делали в последний раз (monotonic)


def market_tick(conn):
    """Живой рынок: старые объявления уходят (их купил кто-то другой),
    новые выкладываются в случайные моменты."""
    # Каждый шаг — отдельной вложенной транзакцией: ошибка в одном не откатывает остальные.
    for name, step, every in MARKET_STEPS:
        now_ = time.monotonic()
        if every and now_ - _step_at.get(name, -1e9) < every:
            continue
        _step_at[name] = now_
        try:
            with conn.transaction():
                step(conn)
        except Exception as error:
            _step_at.pop(name, None)
            print(f"[EMPIRE TICK] {name}: {type(error).__name__}: {error}")

    # Машину, по которой игрок недавно торговался или записан на осмотр, не трогаем.
    recent = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
    gone = {r["id"]: r for r in conn.execute("""
        UPDATE cars c SET status='gone',
            gone_reason=CASE WHEN c.tag='deal' OR random() < 0.65 THEN 'sold' ELSE 'removed' END
        WHERE c.status='market' AND c.owner_id IS NULL AND c.legend IS NULL
          AND c.expires_at < NOW()
          AND NOT EXISTS (
              SELECT 1 FROM car_negotiations n
              WHERE n.car_id=c.id AND n.updated_at > %s
          )
          AND NOT EXISTS (
              SELECT 1 FROM appointments a
              WHERE a.car_id=c.id AND a.status IN ('scheduled', 'arrived', 'inspecting')
          )
        RETURNING c.id, c.name, c.gone_reason
    """, (recent,)).fetchall()}

    # Кто добавил ушедшую машину в избранное — узнает об этом.
    if gone:
        for fav in conn.execute("SELECT player_id, car_id FROM favorites WHERE car_id = ANY(%s)", (list(gone),)).fetchall():
            car = gone[fav["car_id"]]
            add_notification(conn, fav["player_id"],
                             f"Из избранного: {car['name']} — " + ("продана" if car["gone_reason"] == "sold" else "снята с публикации"))

    per = market_per_city(conn)
    count = sum(per.values())
    if count < MARKET_FLOOR:
        ensure_market(conn)
        return

    # Новые объявления: столько, сколько в среднем уходит (≈2,5 в минуту при 800 машинах),
    # и быстрее, если рынок поредел. Приходят «пачками» случайно, как в жизни.
    deficit = max(0, MARKET_SIZE - count)
    lam = MARKET_SIZE / MARKET_LIFE_MIN * (MARKET_REFILL_INTERVAL / 60) * (1 + deficit / (MARKET_SIZE * 0.05))
    new, p, edge = 0, 1.0, math.exp(-lam)
    while new < 40:
        p *= random.random()
        if p <= edge:
            break
        new += 1
    # чаще — туда, где объявлений не хватает
    share = market_share()
    weights = [max(0, want - per.get(name, 0)) + want * .15 for name, want in share.items()]
    generate_market_cars(conn, [{"city": c} for c in random.choices(list(share), weights, k=new)])


# ---------------------------------------------------------
# СОЗДАНИЕ ТАБЛИЦ
# ---------------------------------------------------------

def init_db():
    with db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS players (
                id BIGINT PRIMARY KEY,
                balance BIGINT NOT NULL DEFAULT 1000000,
                level INTEGER NOT NULL DEFAULT 1,
                xp INTEGER NOT NULL DEFAULT 0
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS cars (
                id BIGSERIAL PRIMARY KEY,
                owner_id BIGINT,
                name TEXT NOT NULL,
                year INTEGER DEFAULT 2015,
                mileage INTEGER DEFAULT 150000,
                condition TEXT DEFAULT 'Хорошее',
                price BIGINT NOT NULL DEFAULT 300000,
                min_price BIGINT NOT NULL DEFAULT 250000,
                status TEXT NOT NULL DEFAULT 'market',
                seller_name TEXT DEFAULT 'Автосалон',
                description TEXT DEFAULT ''
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS car_negotiations (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                current_price BIGINT NOT NULL,
                original_price BIGINT NOT NULL,
                inspected INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT,
                UNIQUE(player_id, car_id)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS chat_messages (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                sender TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS auction_regs (
                player_id BIGINT NOT NULL,
                city TEXT NOT NULL,
                day TEXT NOT NULL,
                paddle INTEGER NOT NULL,
                paid BIGINT NOT NULL DEFAULT 0,
                reminded INTEGER NOT NULL DEFAULT 0,
                state TEXT,
                created_at TIMESTAMPTZ DEFAULT now(),
                PRIMARY KEY (player_id, city, day)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS car_reports (
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                created_at TIMESTAMPTZ DEFAULT now(),
                PRIMARY KEY (player_id, car_id)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS sale_listings (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                price BIGINT NOT NULL,
                created_at TEXT,
                views INTEGER NOT NULL DEFAULT 0,
                favorites INTEGER NOT NULL DEFAULT 0,
                active INTEGER NOT NULL DEFAULT 1
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS favorites (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                car_id BIGINT NOT NULL,
                created_at TEXT,
                UNIQUE(player_id, car_id)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS buyer_chats (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                listing_id BIGINT NOT NULL,
                buyer_name TEXT NOT NULL,
                budget BIGINT NOT NULL,
                offer BIGINT NOT NULL,
                inspected INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT,
                pending_offer BIGINT,
                buyer_accepted INTEGER NOT NULL DEFAULT 0,
                inspection_result TEXT NOT NULL DEFAULT 'pending',
                last_read_message_id BIGINT NOT NULL DEFAULT 0
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS buyer_chat_messages (
                id BIGSERIAL PRIMARY KEY,
                chat_id BIGINT NOT NULL,
                sender TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS notifications (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT,
                is_read INTEGER NOT NULL DEFAULT 0
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS purchase_requests (
                id BIGSERIAL PRIMARY KEY,
                buyer_name TEXT NOT NULL,
                car_name TEXT NOT NULL,
                budget BIGINT NOT NULL,
                description TEXT DEFAULT ''
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS player_activity (
                player_id BIGINT PRIMARY KEY,
                processed_at TIMESTAMPTZ NOT NULL
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS appointments (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                kind TEXT NOT NULL,
                chat_id BIGINT,
                car_id BIGINT,
                scheduled_at TIMESTAMPTZ NOT NULL,
                status TEXT NOT NULL DEFAULT 'scheduled',
                inspected INTEGER NOT NULL DEFAULT 0,
                created_at TEXT
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS player_tools (
                player_id BIGINT NOT NULL,
                tool TEXT NOT NULL,
                bought_at TEXT,
                PRIMARY KEY (player_id, tool)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS player_parts (
                player_id BIGINT NOT NULL,
                part TEXT NOT NULL,
                qty INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (player_id, part)
            )
        """)

        # Склад б/у: детали, снятые с машин игрока, со своим износом.
        conn.execute("""
            CREATE TABLE IF NOT EXISTS player_old_parts (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                part TEXT NOT NULL,
                wear INTEGER NOT NULL,
                car_name TEXT,
                created_at TEXT
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS old_parts_player ON player_old_parts (player_id, id DESC)")
        add_column(conn, "player_old_parts", "cls", "SMALLINT NOT NULL DEFAULT 0")   # от какой машины деталь (parts.py)

        # Старые «наборы» запчастей заменили отдельными деталями — возвращаем за них деньги.
        old_prices = {"gearbox_kit": None, "oil_seals": 12_000, "suspension": 28_000, "brakes": 14_000,
                      "tires": 32_000, "ignition": 16_000, "headlight": 15_000, "sills": 22_000, "paint": 18_000}
        for old, price in old_prices.items():
            if price is None:
                continue
            for row in conn.execute("SELECT player_id, qty FROM player_parts WHERE part=%s AND qty>0", (old,)).fetchall():
                conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (price * row["qty"], row["player_id"]))
            conn.execute("DELETE FROM player_parts WHERE part=%s", (old,))

        conn.execute("""
            CREATE TABLE IF NOT EXISTS transactions (
                id BIGSERIAL PRIMARY KEY,
                player_id BIGINT NOT NULL,
                kind TEXT NOT NULL,
                title TEXT NOT NULL,
                amount BIGINT NOT NULL,
                car_id BIGINT,
                profit BIGINT,
                balance_after BIGINT,
                created_at TEXT
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS transactions_player ON transactions (player_id, id DESC)")
        # Приглашения: кто кого позвал и когда выплачена награда
        conn.execute("""
            CREATE TABLE IF NOT EXISTS referrals (
                invited_id BIGINT PRIMARY KEY,
                inviter_id BIGINT NOT NULL,
                created_at TEXT,
                rewarded_at TEXT
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS referrals_inviter ON referrals (inviter_id)")
        # Рекламные метки: с какой ссылки пришёл новый игрок, и сколько заплатили за каждый пост (/src в боте)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS player_sources (
                player_id BIGINT PRIMARY KEY,
                source TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
        """)
        add_column(conn, "player_sources", "click_id", "TEXT")
        conn.execute("CREATE INDEX IF NOT EXISTS player_sources_source ON player_sources (source)")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS ad_sources (
                name TEXT PRIMARY KEY,
                cost BIGINT NOT NULL DEFAULT 0,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
        """)
        # Награды за подписку на соцсети игры: открыл ссылку → через 15 с можно забрать
        conn.execute("""
            CREATE TABLE IF NOT EXISTS social_rewards (
                player_id BIGINT NOT NULL,
                network TEXT NOT NULL,
                opened_at TIMESTAMPTZ,
                claimed_at TIMESTAMPTZ,
                PRIMARY KEY (player_id, network)
            )
        """)
        # Команда: кому, кроме владельца, приходят уведомления о рефералах и подписках (/team в боте)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS notify_team (
                chat_id BIGINT PRIMARY KEY,
                added_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
        """)
        promo.ensure_tables(conn)
        reviews.ensure_tables(conn, add_column)
        add_column(conn, "cars", "gone_reason", "TEXT")
        add_column(conn, "cars", "exchange", "TEXT")   # 'yes' — обмен уместен, 'no' — без обмена, 'none' — не указано
        backfill_exchange(conn)
        # Машинам, выставленным до системы рейтингов, назначаем продавцов.
        for row in conn.execute("""
            SELECT id, seller_name FROM cars
            WHERE status='market' AND owner_id IS NULL AND seller_id IS NULL
        """).fetchall():
            sel = reviews.new_seller(conn)
            if row["seller_name"] and row["seller_name"] != "Автосалон":
                conn.execute("UPDATE sellers SET name=%s WHERE id=%s", (row["seller_name"], sel["id"]))
            conn.execute("UPDATE cars SET seller_id=%s, seller_name=COALESCE(NULLIF(seller_name, 'Автосалон'), %s) WHERE id=%s",
                         (sel["id"], sel["name"], row["id"]))

        add_column(conn, "players", "nickname", "TEXT")
        add_column(conn, "players", "banned", "TEXT")            # причина бана (NULL — не забанен)
        add_column(conn, "players", "joined_at", "TIMESTAMPTZ")
        conn.execute("ALTER TABLE players ALTER COLUMN joined_at SET DEFAULT now()")
        BANNED.clear()
        BANNED.update({int(r["id"]): r["banned"] for r in conn.execute(
            "SELECT id, banned FROM players WHERE banned IS NOT NULL").fetchall()})
        add_column(conn, "players", "level", "INTEGER NOT NULL DEFAULT 1")
        add_column(conn, "players", "xp", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "players", "total_xp", "BIGINT NOT NULL DEFAULT 0")
        add_column(conn, "players", "levelup_queue", "TEXT NOT NULL DEFAULT '[]'")
        add_column(conn, "players", "progress_v", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "players", "legacy", "INTEGER NOT NULL DEFAULT 0")
        progress.ensure_tables(conn)

        # Переход на новую систему уровней: опыт сохраняем, уровень пересчитываем.
        for p in conn.execute("SELECT id, level, xp FROM players WHERE progress_v=0").fetchall():
            total = progress.old_total(int(p["level"] or 1), int(p["xp"] or 0))
            level = max(int(p["level"] or 1), progress.level_from_total(total))
            # Кто уже играл — оставляем открытым всё, чем он пользовался, и переносим статистику.
            stats = conn.execute("""
                SELECT COUNT(*) FILTER (WHERE kind='buy') AS buys,
                       COUNT(*) FILTER (WHERE kind='sell') AS sells,
                       COALESCE(SUM(profit) FILTER (WHERE profit > 0), 0) AS profit,
                       COUNT(*) FILTER (WHERE kind='sell' AND profit >= 50000) AS good
                FROM transactions WHERE player_id=%s
            """, (p["id"],)).fetchone()
            legacy = 1 if (stats["buys"] or stats["sells"]) else 0
            for key, value in (("buy", stats["buys"]), ("sell", stats["sells"]),
                               ("profit", stats["profit"]), ("profit_sale_50k", stats["good"])):
                if value:
                    conn.execute("""
                        INSERT INTO player_counters (player_id, key, day, value) VALUES (%s, %s, '', %s)
                        ON CONFLICT (player_id, key, day) DO NOTHING
                    """, (p["id"], key, int(value)))
            conn.execute("""
                UPDATE players SET total_xp=%s, level=%s, xp=%s, progress_v=1, legacy=%s WHERE id=%s
            """, (total, level, total - progress.total_for_level(level), legacy, p["id"]))
        add_column(conn, "players", "time_offset", "BIGINT NOT NULL DEFAULT 0")
        add_column(conn, "players", "time_history", "TEXT")
        # ---- мир: города, поездки, недвижимость ----
        add_column(conn, "players", "home_city", "TEXT")
        add_column(conn, "players", "city", "TEXT")
        add_column(conn, "players", "place", "TEXT")
        add_column(conn, "players", "travel", "TEXT")
        add_column(conn, "players", "home_moves", "INTEGER NOT NULL DEFAULT 0")      # сколько раз сменил постоянный город
        add_column(conn, "players", "home_moved_at", "TIMESTAMPTZ")
        add_column(conn, "cars", "price_city", "TEXT")
        add_column(conn, "cars", "arrive_at", "TIMESTAMPTZ")
        add_column(conn, "cars", "tow_from", "TEXT")            # эвакуатор: откуда везут
        add_column(conn, "cars", "tow_depart", "TIMESTAMPTZ")
        add_column(conn, "cars", "tow_group", "TEXT")
        add_column(conn, "cars", "spot", "TEXT")             # где в городе стоит: garage (NULL) / workshop / station / home        # один эвакуатор/автовоз — одна группа
        add_column(conn, "cars", "tow_kind", "TEXT")   # и когда погрузили — чтобы рисовать его на карте
        conn.execute("""
            CREATE TABLE IF NOT EXISTS player_property (
                player_id BIGINT NOT NULL,
                city TEXT NOT NULL,
                kind TEXT NOT NULL,
                slots INTEGER NOT NULL DEFAULT 1,
                bought_at TEXT,
                PRIMARY KEY (player_id, city, kind)
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS player_equipment (
                player_id BIGINT NOT NULL,
                city TEXT NOT NULL,
                tool TEXT NOT NULL,
                PRIMARY KEY (player_id, city, tool)
            )
        """)


        for name, definition in [
            ("year", "INTEGER DEFAULT 2015"),
            ("mileage", "INTEGER DEFAULT 150000"),
            ("condition", "TEXT DEFAULT 'Хорошее'"),
            ("min_price", "BIGINT DEFAULT 250000"),
            ("status", "TEXT DEFAULT 'market'"),
            ("seller_name", "TEXT DEFAULT 'Автосалон'"),
            ("description", "TEXT DEFAULT ''"),
            ("hidden_from", "BIGINT[] DEFAULT '{}'"),
            ("legend", "TEXT"),
            ("hidden_defects", "TEXT DEFAULT '[]'"),
            ("purchase_price", "BIGINT"),
            ("known_defects", "TEXT"),
            ("repairs_done", "TEXT DEFAULT '[]'"),
            ("repairs_removed", "TEXT DEFAULT '[]'"),
            ("body_work", "TEXT DEFAULT '{}'"),
            ("wreck", "TEXT"),
            ("brand", "TEXT"),
            ("model", "TEXT"),
            ("body", "TEXT"),
            ("gearbox", "TEXT"),
            ("color", "TEXT"),
            ("color_hex", "TEXT"),
            ("city", "TEXT"),
            ("owners", "INTEGER"),
            ("photos", "INTEGER"),
            ("tag", "TEXT"),
            ("market_price", "BIGINT"),
            ("views", "INTEGER NOT NULL DEFAULT 0"),
            ("listed_at", "TIMESTAMPTZ"),
            ("expires_at", "TIMESTAMPTZ"),
            ("elec_diag", "BIGINT"),          # кто прозвонил электрику (у нового хозяина — снова неизвестно)
        ]:
            add_column(conn, "cars", name, definition)

        # Индекс тоже отдельной короткой транзакцией: он ждёт блокировку всей таблицы cars.
        conn.commit()
        try:
            conn.execute("SET LOCAL lock_timeout = '3s'")
            conn.execute("CREATE INDEX IF NOT EXISTS cars_market_idx ON cars (status, owner_id)")
            conn.commit()
        except (psycopg.errors.LockNotAvailable, psycopg.errors.DeadlockDetected) as error:
            conn.rollback()
            print(f"[DB] индекс cars_market_idx отложен: {type(error).__name__}")
        # Старые объявления были «подмосковными» — разносим их по городам с местными ценами.
        legacy = conn.execute("""
            SELECT id, price, min_price, market_price, wreck FROM cars
            WHERE status='market' AND owner_id IS NULL AND price_city IS NULL
        """).fetchall()
        for car in legacy:
            city = world.pick_city()
            k = world.price_k(city)
            step = 5000 if int(car["price"] or 0) >= 300_000 else 1000
            sc = lambda v: max(step, int(round(int(v) * k / step) * step)) if v else v
            wreck = parse_wreck(car["wreck"])
            if wreck:
                for key in ("full", "asking", "loss"):
                    if wreck.get(key):
                        wreck[key] = int(wreck[key] * k)
            conn.execute("""UPDATE cars SET city=%s, price_city=%s, price=%s, min_price=%s, market_price=%s,
                            wreck=COALESCE(%s, wreck) WHERE id=%s""",
                         (city, city, sc(car["price"]), sc(car["min_price"]), sc(car["market_price"]),
                          json.dumps(wreck, ensure_ascii=False) if wreck else None, car["id"]))

        for name, definition in [
            ("views", "INTEGER NOT NULL DEFAULT 0"),
            ("favorites", "INTEGER NOT NULL DEFAULT 0"),
            ("active", "INTEGER NOT NULL DEFAULT 1"),
            ("created_at", "TEXT"),
            ("next_activity_at", "TIMESTAMPTZ"),
            ("next_views_at", "TIMESTAMPTZ"),
            ("next_buyer_at", "TIMESTAMPTZ"),
        ]:
            add_column(conn, "sale_listings", name, definition)

        for name, definition in [
            ("inspected", "INTEGER NOT NULL DEFAULT 0"),
            ("status", "TEXT NOT NULL DEFAULT 'active'"),
            ("pending_offer", "BIGINT"),
            ("buyer_accepted", "INTEGER NOT NULL DEFAULT 0"),
            ("inspection_result", "TEXT NOT NULL DEFAULT 'pending'"),
            ("last_read_message_id", "BIGINT NOT NULL DEFAULT 0"),
            ("rounds", "INTEGER NOT NULL DEFAULT 0"),
            ("patience", "INTEGER NOT NULL DEFAULT 4"),
            ("hidden", "INTEGER NOT NULL DEFAULT 0"),
            ("character", "TEXT"),
            ("mood", "INTEGER NOT NULL DEFAULT 0"),
            ("used_args", "TEXT NOT NULL DEFAULT '[]'"),
            ("weak_pushes", "INTEGER NOT NULL DEFAULT 0"),
            ("agreed_price", "BIGINT"),
            ("low_check", "BIGINT"),
        ]:
            add_column(conn, "buyer_chats", name, definition)
        add_column(conn, "sale_listings", "disclosed", "TEXT NOT NULL DEFAULT '[]'")
        # Свой текст объявления (раньше показывалось описание прошлого продавца со старыми косяками).
        add_column(conn, "sale_listings", "ad_text", "TEXT")
        add_column(conn, "sale_listings", "ad_custom", "INTEGER NOT NULL DEFAULT 0")
        for r in conn.execute("""
            SELECT sl.id, sl.disclosed, c.id AS car_id, c.hidden_defects, c.known_defects, c.repairs_done, c.body_work
            FROM sale_listings sl JOIN cars c ON c.id=sl.car_id WHERE sl.active=1 AND sl.ad_text IS NULL
        """).fetchall():
            conn.execute("UPDATE sale_listings SET ad_text=%s WHERE id=%s",
                         (listing_auto_text(dict(r), parse_defects(r["disclosed"])), r["id"]))

        for name, definition in [
            ("current_price", "BIGINT NOT NULL DEFAULT 0"),
            ("original_price", "BIGINT NOT NULL DEFAULT 0"),
            ("inspected", "INTEGER NOT NULL DEFAULT 0"),
            ("updated_at", "TEXT"),
            ("rounds", "INTEGER NOT NULL DEFAULT 0"),
            ("patience", "INTEGER NOT NULL DEFAULT 5"),
            ("min_price", "BIGINT"),
            ("found_defects", "TEXT"),
            ("hidden", "INTEGER NOT NULL DEFAULT 0"),
            ("last_read_message_id", "BIGINT NOT NULL DEFAULT 0"),
            ("mood", "INTEGER NOT NULL DEFAULT 0"),
            ("used_args", "TEXT NOT NULL DEFAULT '[]'"),
            ("weak_pushes", "INTEGER NOT NULL DEFAULT 0"),
            ("blocked", "INTEGER NOT NULL DEFAULT 0"),
            ("exchange_cars", "TEXT"),
            ("exchange_state", "TEXT"),
            ("exchange_wish", "BIGINT"),
            ("exchange_appraisal", "BIGINT"),
            ("exchange_appraisal_max", "BIGINT"),
            ("exchange_found", "TEXT"),
            ("exchange_rounds", "INTEGER NOT NULL DEFAULT 0"),
        ]:
            add_column(conn, "car_negotiations", name, definition)

        # Старые переписки с продавцами считаем прочитанными.
        conn.execute("""
            UPDATE car_negotiations n SET last_read_message_id=COALESCE((
                SELECT MAX(id) FROM chat_messages m
                WHERE m.player_id=n.player_id AND m.car_id=n.car_id), 0)
            WHERE last_read_message_id=0
        """)

        add_column(conn, "chat_messages", "created_at", "TEXT")
        add_column(conn, "buyer_chat_messages", "created_at", "TEXT")
        add_column(conn, "notifications", "chat_id", "BIGINT")
        add_column(conn, "player_activity", "online_until", "TIMESTAMPTZ")

        request_count = conn.execute(
            "SELECT COUNT(*) AS n FROM purchase_requests"
        ).fetchone()["n"]

        if request_count == 0:
            requests = [
                ("Алексей", "Toyota Camry", 1500000,
                 "Ищу ухоженную Camry без серьёзных ДТП."),
                ("Павел", "BMW 3 серии", 900000,
                 "Рассмотрю варианты с торгом."),
                ("Денис", "Kia Rio", 900000,
                 "Нужна машина на каждый день."),
                ("Михаил", "Volkswagen Passat", 1000000,
                 "Интересует Passat в хорошем состоянии."),
                ("Роман", "Любой автомобиль", 700000,
                 "Рассмотрю разные варианты до моего бюджета."),
            ]

            with conn.cursor() as cur:
                cur.executemany("""
                    INSERT INTO purchase_requests
                    (buyer_name, car_name, budget, description)
                    VALUES (%s, %s, %s, %s)
                """, requests)

        ensure_market(conn)
        empire_routes.init_tables(conn)
        war.init_tables(conn)
        torgi.init_tables(conn)
        quests.init_tables(conn)
        plates_routes.init_tables(conn)
        hands.init_tables(conn)
        ensure_indexes(conn)


# Без этих индексов база ради каждого чата и уведомления перечитывала таблицу целиком: чем больше игроков
# и переписок, тем дороже каждый запрос (список сообщений активного игрока занимал 0,4 с вместо 2 мс).
INDEXES = {
    "chat_messages_chat": "chat_messages (car_id, player_id, id)",
    "notifications_player": "notifications (player_id, id DESC)",
    "notifications_unread": "notifications (player_id) WHERE is_read=0",
    "buyer_chat_messages_chat": "buyer_chat_messages (chat_id, id)",
    "buyer_chats_player": "buyer_chats (player_id)",
    "buyer_chats_listing": "buyer_chats (listing_id)",
    "sale_listings_player": "sale_listings (player_id, active)",
    "sale_listings_car": "sale_listings (car_id)",
    "appointments_player": "appointments (player_id, status)",
    "appointments_car": "appointments (car_id)",
    "car_negotiations_car": "car_negotiations (car_id)",
    "favorites_car": "favorites (car_id)",
}


def ensure_indexes(conn):
    """Каждый индекс — отдельной короткой транзакцией: при деплое старый сервер ещё пишет в эти таблицы.
    Занято — не страшно, добавим при следующем запуске."""
    conn.commit()
    have = {r["indexname"] for r in conn.execute("SELECT indexname FROM pg_indexes WHERE schemaname='public'").fetchall()}
    conn.commit()
    for name, on in INDEXES.items():
        if name in have:
            continue
        for attempt in range(3):
            try:
                conn.execute("SET LOCAL lock_timeout = '3s'")
                conn.execute(f"CREATE INDEX IF NOT EXISTS {name} ON {on}")
                conn.commit()
                print(f"[DB] индекс {name} готов")
                break
            except (psycopg.errors.LockNotAvailable, psycopg.errors.DeadlockDetected) as error:
                conn.rollback()
                print(f"[DB] индекс {name}: таблица занята, повтор {attempt + 1} ({type(error).__name__})")
                time.sleep(1 + attempt)


# ---------------------------------------------------------
# LIVE ACTIVITY (просмотры и покупатели)
# ---------------------------------------------------------

BUYER_PROFILES = [
    {"name": "Алексей", "factor": 1.05},
    {"name": "Павел", "factor": 0.98},
    {"name": "Денис", "factor": 0.92},
    {"name": "Михаил", "factor": 0.88},
    {"name": "Роман", "factor": 0.82},
    {"name": "Ольга", "factor": 1.0},
    {"name": "Тимур", "factor": 0.95},
]

MARKET_WORKER_INTERVAL = 5      # как часто фоновый поток смотрит, не пора ли что-то сделать (сами проверки — в памяти)
MARKET_REFILL_INTERVAL = 60     # шаг рынка: уходят старые объявления, приходят новые
SALE_LOOK = 40                  # в объявления игрока заглядываем раз в столько секунд или к приходу покупателя
PRESENCE_SAVE = 120             # кто был в игре — в базу одной командой раз в столько секунд
IDLE_AFTER = 90                 # столько секунд в игре никого — базу больше не трогаем, и она засыпает

_market_worker_stop = threading.Event()
_market_worker_thread = None


def buyer_chance(ratio):
    if ratio <= 1.0:
        return 1.0
    if ratio <= 1.15:
        return 0.75
    if ratio <= 1.3:
        return 0.4
    if ratio <= 1.5:
        return 0.12
    return 0.03


_requests = live.Keep(3600)


def purchase_requests(conn):
    """Кто что ищет — несколько строк, они не меняются."""
    return _requests.get("all", lambda: [{**dict(r), "name": r["car_name"]} for r in conn.execute(
        "SELECT * FROM purchase_requests ORDER BY id DESC").fetchall()])


def matching_requests(conn, car_name):
    rows = purchase_requests(conn)
    name = car_name.lower()

    return [
        row for row in rows
        if row["car_name"].lower() in name
        or row["car_name"].lower().startswith("любой")
    ]


def create_live_buyer(conn, listing, profile, event_time, value):
    """Новый покупатель пишет игроку. Имя в profile — не из тех, кто уже писал (см. pick_buyer_profile)."""
    price = int(listing["price"])

    budget = round_price(
        value * profile["factor"] * random.uniform(1.02, 1.10)
    )

    if profile.get("budget_cap"):
        budget = min(budget, int(profile["budget_cap"]))

    budget = max(1000, budget)

    # Адекватный торг: первое предложение не ниже ~85% от цены в объявлении
    # и не ниже ~90% от того, сколько машина стоит. Кому такие деньги не по
    # карману — просто не пишет (без предложений «за полцены»).
    floor = round_price(max(price * random.uniform(0.84, 0.88), value * random.uniform(0.90, 0.94)))
    floor = min(floor, price)
    if budget < floor:
        return False

    offer = round_price(min(
        budget * random.uniform(0.93, 0.98),
        price * random.uniform(0.90, 0.96)
    ))
    offer = max(offer, floor)
    offer = min(offer, budget, price)

    marks = set(parse_defects(listing.get("disclosed"))) & set(parse_defects(listing.get("hidden_defects")))
    chat_id = conn.execute("""
        INSERT INTO buyer_chats
        (player_id, listing_id, buyer_name, budget, offer,
         inspected, status, created_at, patience, character, disclosed)
        VALUES (%s, %s, %s, %s, %s, 0, 'active', %s, %s, %s, %s)
        RETURNING id
    """, (
        listing["player_id"],
        listing["id"],
        profile["name"],
        budget,
        offer,
        event_time.isoformat(),
        random.randint(3, 6),
        profile.get("character") or haggle.pick_character(),
        json.dumps(sorted(marks), ensure_ascii=False),
    )).fetchone()["id"]

    formatted = money_text(offer)

    if profile.get("from_request"):
        message = (
            f"Здравствуйте! Давно ищу {listing['name']}, увидел ваше "
            f"объявление. Готов предложить {formatted} ₽. Ещё продаёте?"
        )
    else:
        message = random.choice([
            f"Здравствуйте! Увидел ваше объявление. Могу предложить {formatted} ₽. Машина ещё продаётся?",
            f"Добрый день! Заинтересовал ваш автомобиль. Моё предложение — {formatted} ₽.",
            f"Здравствуйте! Рассматриваю вашу машину. За {formatted} ₽ готовы разговаривать?",
        ])

    conn.execute("""
        INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
        VALUES (%s, 'buyer', %s, %s)
    """, (chat_id, message, event_time.isoformat()))

    add_notification(
        conn,
        listing["player_id"],
        f"{profile['name']} заинтересовался автомобилем {listing['name']} и написал вам",
        chat_id=chat_id
    )

    return True


def pick_buyer_profile(conn, listing, existing_names):
    requests = [
        row for row in matching_requests(conn, listing["name"])
        if row["buyer_name"] not in existing_names
    ]

    if requests and random.random() < 0.15:
        request = random.choice(requests)
        return {
            "name": request["buyer_name"],
            "factor": 1.03,
            "budget_cap": int(request["budget"]),
            "from_request": True,
            "character": haggle.pick_character(),
        }

    if len(existing_names) >= 8:
        return None

    character = haggle.pick_character()
    return {
        "name": haggle.random_name(existing_names),
        "factor": haggle.char(character)["budget"] * random.uniform(0.86, 1.06),
        "character": character,
    }


# Первые продажи: на недорогие машины покупатели приходят чаще и дают больше. С каждой продажей помощь тает.
NEWBIE_SALES = 10
NEWBIE_PRICE = 1_000_000


def newbie_help(conn, player_id):
    """1.0 — ещё ничего не продал, 0 — продал десять машин и играет наравне со всеми."""
    sold = conn.execute("SELECT COUNT(*) AS n FROM transactions WHERE player_id=%s AND kind='sell'", (player_id,)).fetchone()["n"]
    return max(0.0, 1 - sold / NEWBIE_SALES)


def newbie_k(help_, value):
    """На сколько дороже готовы взять машину у новичка: до +18%."""
    return 1 + .18 * help_ if help_ and value < NEWBIE_PRICE else 1.0


_sale_ctx = live.personal(300)       # игрок → (шанс покупателя, множитель предложения, помощь новичку)
_sale_at = {}                         # игрок → когда снова заглянуть в его объявления (monotonic)


def sales_soon(pid):
    """Игрок выставил машину или поменял цену — заглянуть в его объявления при первой возможности."""
    _sale_at.pop(int(pid), None)


def process_live_activity(conn, player_id):
    return live_activity(conn, [player_id])


def live_activity(conn, pids):
    """Просмотры и покупатели в объявлениях игроков, которые сейчас в игре.

    Просмотры: каждые 15–20 секунд, 1–4 просмотра. Покупатели: каждые 30–60 секунд, но реже, если цена завышена.
    Все игроки — одним запросом; просмотры, набежавшие с прошлого раза, добавляем разом.
    Возвращает {игрок: через сколько секунд заглянуть снова}."""

    current_time = datetime.now(timezone.utc)
    soon = lambda a, b, k=1.0: current_time + timedelta(seconds=random.randint(a, b) * k)

    listings, again, updates, seen_change = {}, {}, [], []
    for row in conn.execute("""
        SELECT sl.*, c.name, c.year, c.mileage, c.condition,
               c.price AS car_price, c.hidden_defects, c.repairs_done, c.body_work, c.wreck, c.city, c.price_city, c.plate, c.plate_add
        FROM sale_listings sl
        JOIN cars c ON c.id=sl.car_id
        WHERE sl.player_id = ANY(%s) AND sl.active=1
        ORDER BY sl.id
        FOR UPDATE OF sl SKIP LOCKED
    """, ([int(p) for p in pids],)).fetchall():
        listings.setdefault(int(row["player_id"]), []).append(dict(row))

    for player_id, mine in listings.items():
        rep_chance, rep_offer, help_ = remember(conn, _sale_ctx, player_id, lambda: (
            *reviews.market_effect(reviews.player_rating(conn, player_id)["effective"]), newbie_help(conn, player_id)))
        district_perk = war.perk(conn, player_id)
        buyer_wait = war.PERKS["buyers"]["k"] if district_perk == "buyers" else 1.0
        if help_:
            rep_chance, rep_offer = max(1.0, rep_chance), max(1.0, rep_offer)     # первый плохой отзыв не ставит на игре крест
            buyer_wait *= 1 - .4 * help_
        wake = SALE_LOOK

        for listing in mine:
            listing_id = listing["id"]

            # Реальная стоимость машины против цены в объявлении.
            car = {"id": listing["car_id"], "price": listing["car_price"],
                   **{k: listing[k] for k in ("hidden_defects", "repairs_done", "body_work", "wreck", "city", "price_city", "plate_add")}}
            value = max(1, car_value(car))
            # бонус района: битые и дорогие машины там берут охотнее
            perk_k = war.buyer_k(district_perk, value, bool(active_wreck(listing))) * newbie_k(help_, value)
            value = int(value * perk_k)
            ratio = int(listing["price"]) / value

            # ---------- ПРОСМОТРЫ ----------
            views = favorites = 0
            next_views = parse_datetime(listing["next_views_at"])

            if next_views is None or next_views < current_time - timedelta(minutes=5):
                next_views = soon(15, 20)            # игрока не было — просмотры считаем с этого момента

            elif next_views <= current_time:
                for _ in range(1 + int((current_time - next_views).total_seconds() // 17.5)):
                    views += random.randint(0, 2) if ratio > 1.3 else random.randint(1, 4)
                    favorites += random.random() < 0.25 * min(1.0, 1 / ratio)
                next_views = soon(15, 20)
                if favorites:
                    add_notification(conn, player_id, f"Кому-то понравилось ваше объявление: {listing['name']}")

            # ---------- ПОКУПАТЕЛИ ----------
            next_buyer = parse_datetime(listing["next_buyer_at"])

            if next_buyer is None or next_buyer < current_time - timedelta(minutes=5):
                next_buyer = soon(30, 60, buyer_wait)

            elif next_buyer <= current_time:
                existing_names = {
                    item["buyer_name"]
                    for item in conn.execute("""
                        SELECT buyer_name FROM buyer_chats
                        WHERE listing_id=%s AND player_id=%s
                    """, (listing_id, player_id)).fetchall()
                }
                profile = pick_buyer_profile(conn, listing, existing_names)

                if profile is None:
                    # Все покупатели уже написали — новых не будет.
                    next_buyer = current_time + timedelta(days=3650)
                else:
                    if random.random() < min(1.0, buyer_chance(ratio) * rep_chance):
                        create_live_buyer(conn, listing, profile, current_time, offer_value(car, listing, value, perk_k) * rep_offer)
                    next_buyer = soon(30, 60, buyer_wait)

            wake = min(wake, (next_buyer - current_time).total_seconds())
            if views or favorites or next_views != listing["next_views_at"] or next_buyer != listing["next_buyer_at"]:
                updates.append((listing_id, views, favorites, next_views, next_buyer))
            if views or favorites:
                seen_change.append(player_id)

        again[player_id] = max(MARKET_WORKER_INTERVAL, wake)

    if updates:
        conn.execute("""
            UPDATE sale_listings sl SET views=sl.views+u.v, favorites=sl.favorites+u.f, next_views_at=u.va, next_buyer_at=u.ba
            FROM unnest(%s::bigint[], %s::int[], %s::int[], %s::timestamptz[], %s::timestamptz[]) AS u(id, v, f, va, ba)
            WHERE sl.id=u.id
        """, [list(col) for col in zip(*updates)])
        conn.after.append(lambda: [live.sales_changed(p) for p in set(seen_change)])
    return again


def offer_value(car, listing, value, perk_k):
    """От чего отталкивается покупатель, пока не видел машину: скрытых дефектов он до осмотра не знает,
    в первом предложении ориентируется на то, как машина выглядит в объявлении."""
    out = max(value, 0.92 * perk_k * car_value(car, assume_repaired=True))
    marks = set(parse_defects(listing.get("disclosed"))) & set(parse_defects(listing["hidden_defects"]))
    if marks:
        told = car_value({**car, "hidden_defects": json.dumps(sorted(marks), ensure_ascii=False)})
        out = max(value, min(out, told * perk_k))
    return out


def sales_tick():
    """Объявления игроков онлайн, которым подошло время. Никому не подошло — базу не трогаем."""
    now_ = time.monotonic()
    due = [p for p in live.online_ids() if _sale_at.get(p, 0) <= now_]
    for i in range(0, len(due), 50):
        part = due[i:i + 50]
        for p in part:
            _sale_at[p] = now_ + 60           # нет объявлений (или заняты прямо сейчас) — проверим через минуту
        try:
            with db(quiet=True) as conn:
                again = live_activity(conn, part)
            for p, wait in again.items():
                _sale_at[p] = now_ + wait
        except Exception as error:
            print(f"[SALES WORKER ERROR] {type(error).__name__}: {error}")
    if len(_sale_at) > 5000:
        for p in [p for p, t in _sale_at.items() if t < now_ - 600]:
            _sale_at.pop(p, None)


def save_presence():
    """Кто был в игре — в базу одной командой. По этим отметкам считаются «заходил за последние дни» и статистика,
    а «кто онлайн сейчас» сервер помнит сам (live.py)."""
    items = live.take_unsaved()
    if not items:
        return 0
    live.note_peak()                      # сидят с прошлого дня и никто не заходил — новый день тоже считаем
    peaks = live.take_peak()
    try:
        with db(quiet=True) as conn:
            for day, (n, at) in peaks.items():
                conn.execute("""INSERT INTO app_settings (key, value) VALUES (%s, %s) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value
                                WHERE split_part(app_settings.value, ' ', 1)::int < split_part(EXCLUDED.value, ' ', 1)::int""",
                             (f"online_peak:{day}", f"{n} {at}"))
            conn.execute("""
                INSERT INTO player_activity (player_id, processed_at, online_until)
                SELECT p, to_timestamp(t), to_timestamp(t) FROM unnest(%s::bigint[], %s::float8[]) AS u(p, t) ORDER BY p
                ON CONFLICT (player_id) DO UPDATE SET processed_at=EXCLUDED.processed_at,
                    online_until=GREATEST(player_activity.online_until, EXCLUDED.online_until)
            """, ([p for p, _ in items], [t for _, t in items]))
    except Exception:
        live.put_back(items)
        live.put_peak(peaks)
        raise
    return len(items)


_refs = {"due": True}          # пора ли проверить выплаты за друзей: после запуска и после каждой покупки машины


def pay_referrals():
    with db() as conn:
        paid = process_referrals(conn)
    for inviter, nick in paid:
        telegram_admin.notify_user_threadsafe(guard.LOOP, inviter,
            f"🎁 Твой друг <b>{html.escape(str(nick))}</b> начал играть в «Перекуп»!\n\n"
            f"+{money_text(REF_REWARD)} ₽ уже на твоём счету. Зови ещё — за каждого друга ещё миллион.")


OVERLAP = 240                   # столько секунд после запуска рядом может дорабатывать прошлая версия сервера
_born = time.monotonic()


def recheck():
    """При выкладке старый и новый сервер какое-то время работают с одной базой, и друг о друге не знают.
    Пока старый не ушёл, запомненное живёт недолго: всё, что он успел записать, увидим сразу."""
    live.forget_all()
    market.stale()
    war._recheck()
    war._outbox_soon(time.time())
    torgi.recheck()


def worker_step(last):
    """Одно пробуждение фонового потока. last — когда что делали в последний раз."""
    def job(name, every, fn, due=False):
        now_ = time.monotonic()
        if not due and now_ - last.get(name, -1e9) < every:
            return
        last[name] = now_
        try:
            fn()
        except Exception as error:
            print(f"[MARKET WORKER ERROR] {name}: {type(error).__name__}: {error}")

    def tick():
        with db(quiet=True) as conn:
            market_tick(conn)

    def refs():
        _refs["due"] = False
        pay_referrals()

    if time.monotonic() - _born < OVERLAP:
        job("recheck", 20, recheck)
    job("tick", MARKET_REFILL_INTERVAL, tick)
    job("refs", 600, refs, due=_refs["due"])
    if war.outbox_due():
        job("outbox", 0, war.send_outbox)
    if torgi.cast_due():
        job("mp_remind", 10, torgi.remind_tick)
    if torgi.day_due():
        job("mp_day", 30, torgi.day_tick)
    job("sales", 0, sales_tick)
    job("plates", 15, plates_routes.tick)
    job("presence", PRESENCE_SAVE, save_presence)


def worker_turn(last):
    """Никто не играет — базу не трогаем: через 5 минут тишины она засыпает, и часы не идут.
    Будят её только дела с точным временем: сообщения бота, напоминания о торгах и вечерней войне, доход за вчера."""
    awake = live.quiet_for() < IDLE_AFTER
    if awake or war.alarm() or torgi.alarm():
        worker_step(last)
    else:
        save_presence()              # последние ушедшие; дальше писать нечего
    return awake


def market_worker_loop():
    print("[LIVE MARKET WORKER] Фоновая обработка запущена")
    last = {}
    while not _market_worker_stop.is_set():
        awake = True
        try:
            awake = worker_turn(last)
        except Exception as error:
            print(f"[MARKET WORKER ERROR] {type(error).__name__}: {error}")
        live.wait(MARKET_WORKER_INTERVAL if awake else 30)


def start_market_worker():
    global _market_worker_thread

    if _market_worker_thread and _market_worker_thread.is_alive():
        return

    _market_worker_stop.clear()

    _market_worker_thread = threading.Thread(
        target=market_worker_loop,
        daemon=True,
        name="market-activity-worker"
    )
    _market_worker_thread.start()


def stop_market_worker():
    _market_worker_stop.set()
    live.wake()
    if _market_worker_thread and _market_worker_thread.is_alive():
        _market_worker_thread.join(timeout=5)        # пусть закончит начатое, пока база ещё подключена
    try:
        save_presence()
    except Exception as error:
        print(f"[PRESENCE ERROR] {type(error).__name__}: {error}")


# ---------------------------------------------------------
# TELEGRAM AUTH И ПОДПИСКА
# ---------------------------------------------------------

ON_SERVER = bool(os.getenv("RENDER"))       # настоящий сервер: без BOT_TOKEN никого не пускаем, а не включаем локальный режим


def check_sign(init_data):
    """Подпись Telegram: (id игрока, None) или (None, почему нет): empty — без данных, old — старше суток, forged — подделана."""
    if not init_data:
        return None, "empty"
    try:
        data = dict(parse_qsl(init_data, keep_blank_values=True))
        received = data.pop("hash", None) or ""
        text = "\n".join(f"{key}={value}" for key, value in sorted(data.items()))
        secret = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(hmac.new(secret, text.encode(), hashlib.sha256).hexdigest().encode(), received.encode()):
            return None, "forged"
        if time.time() - int(data.get("auth_date", "0")) > 86400:
            return None, "old"
        return int(json.loads(data["user"])["id"]), None
    except Exception:
        return None, "forged"


guard.check_sign = lambda init_data: check_sign(init_data) if BOT_TOKEN else None


def get_player_id(init_data):
    # Без BOT_TOKEN — режим локальной разработки. «dev:N» — тестовый игрок N (проверка онлайна вдвоём-втроём).
    if not BOT_TOKEN:
        if ON_SERVER:
            raise HTTPException(503, "Игра настраивается, зайди чуть позже")
        if init_data and init_data.startswith("dev:") and init_data[4:].isdigit():
            return int(init_data[4:])
        return 1

    pid, why = check_sign(init_data)
    if why == "empty":
        raise HTTPException(401, "Открой игру через Telegram")
    if why:
        raise HTTPException(401, "Не удалось проверить Telegram. Перезапусти игру.")
    return pid


class SubscriptionCheckError(RuntimeError):
    """Telegram не ответил по делу. transient — сбой связи/лимит (повторить), иначе — настройка бота/канала."""
    def __init__(self, message, transient=True, retry_after=0):
        super().__init__(message)
        self.transient = transient
        self.retry_after = retry_after


# Так Telegram отвечает про человека, которого нет в канале и которого бот ещё «не видел»
# (открыл игру по ссылке, не нажимая /start). Это «не подписан», а не ошибка.
_NOT_MEMBER_ERRORS = ("user not found", "participant_id_invalid", "user_id_invalid", "member not found",
                      "user_not_participant", "participant not found")


def is_channel_subscribed(user_id):
    query = urllib.parse.urlencode({
        "chat_id": CHANNEL_USERNAME,
        "user_id": user_id
    })

    request = urllib.request.Request(
        f"https://api.telegram.org/bot{BOT_TOKEN}/getChatMember?{query}",
        headers={"Accept": "application/json", "User-Agent": "PerekupGame/1.0"},
        method="GET"
    )

    try:
        with urllib.request.urlopen(
            request, timeout=6, context=ssl.create_default_context()
        ) as response:
            result = json.loads(response.read().decode("utf-8"))

    except urllib.error.HTTPError as error:
        try:
            body = json.loads(error.read().decode("utf-8") or "{}")
        except Exception:
            body = {}
        desc = str(body.get("description") or "")
        print(f"[SUBSCRIPTION HTTP ERROR] status={error.code} {desc[:200]}")
        if error.code == 400 and any(k in desc.lower() for k in _NOT_MEMBER_ERRORS):
            return False
        if error.code == 429 or error.code >= 500:
            retry = int((body.get("parameters") or {}).get("retry_after") or 0)
            raise SubscriptionCheckError(f"Telegram {error.code}: {desc}", transient=True, retry_after=retry)
        # 400 «chat not found», 401, 403 «bot is not a member…» — что-то с ботом или каналом
        raise SubscriptionCheckError(f"Telegram {error.code}: {desc}", transient=False)

    except (urllib.error.URLError, TimeoutError, OSError) as error:
        print(f"[SUBSCRIPTION CONNECTION ERROR] {type(error).__name__}")
        raise SubscriptionCheckError("Не удалось связаться с Telegram", transient=True)

    if not result.get("ok"):
        desc = str(result.get("description", ""))
        print(f"[SUBSCRIPTION TELEGRAM ERROR] {desc[:300]}")
        if any(k in desc.lower() for k in _NOT_MEMBER_ERRORS):
            return False
        raise SubscriptionCheckError(f"Telegram: {desc}", transient=False)

    member = result.get("result") or {}
    status = member.get("status")

    if status in ("creator", "administrator", "member"):
        return True

    return status == "restricted" and member.get("is_member") is True


_subscription_cache = {}
_subscription_lock = threading.Lock()
SUBSCRIPTION_TTL_UNVERIFIED = 120     # Telegram не ответил — пускаем и скоро проверяем заново


def check_subscription(user_id, force=False):
    """Подписан ли игрок на канал. Сбой Telegram игрока не запирает: берём прошлый ответ,
    а если его нет — пускаем ненадолго и перепроверяем. Ошибка настройки бота — сообщение владельцу."""
    current = time.time()

    with _subscription_lock:
        cached = _subscription_cache.get(user_id)

    if cached and not force and cached["expires"] > current:
        return cached["subscribed"]

    subscribed = None
    for attempt in range(2):
        try:
            subscribed = is_channel_subscribed(user_id)
            break
        except SubscriptionCheckError as error:
            if not error.transient:
                guard.alert(f"⚠️ Бот не может проверить подписку на {CHANNEL_USERNAME}\n{str(error)[:200]}\n"
                            f"Проверь, что бот — админ канала. Пока игроков пускаем без проверки.",
                            key="sub-config", every=3600)
                break
            if attempt == 0 and error.retry_after <= 2:
                time.sleep(max(.4, error.retry_after))
                continue
            break
        except Exception as error:  # noqa: BLE001 — что угодно ещё: тоже не повод запирать игрока
            print(f"[SUBSCRIPTION CHECK ERROR] {type(error).__name__}: {error}")
            break

    if subscribed is None:
        if cached:
            return cached["subscribed"]
        with _subscription_lock:
            _subscription_cache[user_id] = {"subscribed": True, "expires": current + SUBSCRIPTION_TTL_UNVERIFIED}
        return True

    ttl = SUBSCRIPTION_TTL_OK if subscribed else SUBSCRIPTION_TTL_FAIL

    with _subscription_lock:
        _subscription_cache[user_id] = {
            "subscribed": subscribed,
            "expires": current + ttl,
        }

    return subscribed


_known_players = set()
_known_players_lock = threading.Lock()


def ensure_player(player_id):
    with _known_players_lock:
        if player_id in _known_players:
            return

    with db(quiet=True) as conn:
        conn.execute(
            "INSERT INTO players (id) VALUES (%s) ON CONFLICT (id) DO NOTHING",
            (player_id,)
        )

    with _known_players_lock:
        _known_players.add(player_id)


BANNED = {}      # id → причина; грузится при старте, меняется админ-командами /ban и /unban


def player_id_from_header(init_data):
    player_id = get_player_id(init_data)
    if player_id in BANNED:
        reason = BANNED.get(player_id) or ""
        raise HTTPException(403, "⛔ Аккаунт заблокирован администрацией" + (f": {reason}" if reason.strip() else ""))

    if BOT_TOKEN:
        subscribed = check_subscription(player_id)

        if not subscribed:
            raise HTTPException(
                403,
                "Для входа в игру подпишись на канал @perekupappgame"
            )

    ensure_player(player_id)
    _me.set(player_id)
    load_time_offset(player_id)
    return player_id


# ---------------------------------------------------------
# PRICE PARSING AND NEGOTIATION
# ---------------------------------------------------------

MILEAGE_UNIT = r"(?:тыс\w*\.?|т\.?|к|k|thousand)?"


def clean_price_text(text):
    """Убирает из текста пробег и годы, чтобы их не приняли за цену."""
    value = (
        str(text or "").lower()
        .replace("\u00a0", " ")
        .replace("ё", "е")
    )

    # «150 тыс км», «150000 км», «150k km», «150,000 miles»
    value = re.sub(r"\d+(?:[.,]\d+)*\s*" + MILEAGE_UNIT + r"\s*(?:км|km|kms|miles?|mi)\b", " ", value)
    # «mileage 160k», «only 160,000 on the clock»
    value = re.sub(r"(?:mileage|odometer|clock)\w*\s*(?:is|of|only|about|almost|under|just)?\s*\d+(?:[.,]\d+)*\s*" + MILEAGE_UNIT, " ", value)
    # «пробег 160 тыс», «пробег почти 160000»
    value = re.sub(
        r"пробег\w*\s*(?:у\s+нее|у\s+нeе|всего|около|почти|меньше|больше|под|до|чуть|примерно)?\s*"
        r"\d+(?:[.,]\d+)?\s*" + MILEAGE_UNIT,
        " ", value
    )
    # «160 тыс рабочий пробег», «160к пробега»
    value = re.sub(
        r"\d+(?:[.,]\d+)?\s*" + MILEAGE_UNIT + r"\s*(?:[а-я]+\s+){0,2}пробег\w*",
        " ", value
    )
    # «2014 года», «2014 г.», «2014 year», «a 2014»
    value = re.sub(r"\b(?:19|20)\d{2}\s*(?:г\.|г\b|год\w*|year\w*|yr\w*)", " ", value)
    value = re.sub(r"\b(?:from|in|since|built in|made in)\s+(?:19|20)\d{2}\b", " ", value)

    return value


def extract_prices(text):
    """Все суммы из текста, по порядку появления."""
    return [amount for _, _, amount in price_spans(text)]


DISCOUNT_BEFORE = re.compile(r"(скин\w*|скидк\w*|уступ\w*|сброс\w*|минус|снизил\w*|опустил\w*|дешевле на|разниц\w*)\s*(уже\s*)?(на\s*)?$")
DISCOUNT_AFTER = re.compile(r"^\s*(₽|руб\w*|р\.?)?\s*(уже\s*|и так\s*|итак\s*)?(скин\w*|скидк\w*|уступ\w*|сброс\w*|снизил\w*|опустил\w*|сверху|разниц\w*)")


def price_spans(text):
    """Суммы с позициями: [(начало, конец, сумма)] в порядке появления."""
    value = clean_price_text(text)
    found = []

    patterns = [
        (r"(\d+(?:[.,]\d+)?)\s*(?:млрд|миллиард|лярд)\w*", 1_000_000_000),
        (r"(\d+(?:[.,]\d+)?)\s*(?:billion|bln)", 1_000_000_000),
        (r"(\d+(?:[.,]\d+)?)\s*(?:млн|миллион)\w*", 1_000_000),
        (r"(\d+(?:[.,]\d+)?)\s*(?:mln|million|mil|m)(?![a-zа-я])", 1_000_000),
        (r"(\d+(?:[.,]\d+)?)\s*тыс\w*", 1000),
        (r"(\d+(?:[.,]\d+)?)\s*(?:thousand|grand)", 1000),
        (r"(\d+(?:[.,]\d+)?)\s*[кk](?![а-яa-z])", 1000),
    ]

    for pattern, multiplier in patterns:
        for match in re.finditer(pattern, value):
            try:
                amount = int(float(match.group(1).replace(",", ".")) * multiplier)
            except ValueError:
                continue

            if amount > 0:
                found.append((match.start(), match.end(), amount))

            value = value[:match.start()] + " " * (match.end() - match.start()) + value[match.end():]

    # Десять цифр подряд — это миллиарды, но только до 6 999 999 999: с семёрки, восьмёрки и девятки начинаются номера телефонов.
    for match in re.finditer(r"(?<![\d.,])(\d{1,3}(?: \d{3})+|\d{1,3}(?:,\d{3})+|[1-6]\d{9}|\d{4,9})(?![\d])", value):
        amount = int(re.sub(r"\D", "", match.group(1)))

        # Машины не стоят меньше 10 000 ₽ — меньшие числа это не цена.
        if amount >= 10_000:
            found.append((match.start(), match.end(), amount))

    return sorted(found)


def parse_price(text, ref=None):
    """Цена из сообщения. «Давайте 500 000, я и так 50к скинула» — цена 500 000, а не 50 000:
    суммы-скидки отбрасываем, из оставшихся берём ближайшую к текущему торгу (ref) или последнюю."""
    spans = price_spans(text)
    if not spans:
        return None
    low = clean_price_text(text)
    prices = [amount for a, b, amount in spans
              if not DISCOUNT_BEFORE.search(low[max(0, a - 24):a]) and not DISCOUNT_AFTER.search(low[b:b + 24])]
    prices = prices or [amount for _, _, amount in spans]
    if ref and len(prices) > 1:
        return min(prices, key=lambda p: abs(math.log(max(p, 1) / max(ref, 1))))
    return prices[-1]


PRICE_INTENT_WORDS = [
    # английский: игрок играет на английском (I18N) — торг тоже на английском
    "rub", "give", "for ", "price", "offer", "take it", "i'll take", "pay", "sell", "deal", "last", "final", "max",
    "lowest", "cheaper", "discount", "how about", "can do", "accept", "agree", "would you", "will you", "let's say",
    "₽", "руб", "р.", "отдам", "отдадите", "отдашь", "продам", "продаю", "за ", "беру", "заберу", "забира",
    "цена", "цену", "хочу", "давай", "могу", "прошу", "уступ", "минимум",
    "последн", "итог", "дадите", "дашь", "предлагаю", "согласен на", "возьмете",
    "возьмешь", "дешевле", "скинь", "скинете", "не меньше", "меньше не", "не ниже",
]


def has_price_intent(text):
    """Отличает предложение цены от упоминания числа в разговоре."""
    value = str(text or "").lower().replace("ё", "е").strip()

    if re.fullmatch(r"(?:(?:ну|ок|окей|а|и|ладно|хорошо|тогда|может|итого|всего|последняя|последнее|ok|okay|so|well|then|maybe|total|and|fine|alright)[\s,]+)*[\d\s.,]+(?:к|тыс\w*|млн\w*|млрд\w*|миллиард\w*|лярд\w*|₽|руб\w*|р|k|m|mln|bln|thousand|grand|million|billion|rub\w*)?\.?[?!]?", value):
        return True

    return any(word in value for word in PRICE_INTENT_WORDS)


def offered_price(text, ref=None):
    """Цена, которую игрок предлагает, или None, если он просто разговаривает."""
    return parse_price(text, ref) if has_price_intent(text) else None


def reply_mentions_wrong_price(reply, allowed):
    """ИИ назвал сумму, которой нет в решении сервера."""
    allowed = [int(item) for item in allowed if item]

    for amount in extract_prices(reply):
        # Допуск — только на округление в речи («45,3 млн»): лишняя тысяча на дешёвой машине — это уже другая цена.
        if not any(abs(amount - item) <= item * 0.002 for item in allowed):
            return True

    return False


# Сделку закрывает только кнопка. ИИ любит «оформить» машину словами — такие ответы заменяем.
SOLD_CLAIM = re.compile(
    r"\bоформил|\bпоздравля\w+ с (?:покупк|приобрет|сделк)|\bс покупк\w+ (?:тебя|вас)|\b(?:считай\w*,? |уже |теперь |она |машина )(?:твоя|ваша)\b"
    r"|\b(?:твоя|ваша) теперь\b|\bсделка (?:закрыта|состоялась|завершена)|\bбереги(?:те)? мою\b"
    r"|\bcongrat|\b(?:it'?s|she'?s|car is) (?:all )?yours\b", re.I)
AGREE_CLAIM = re.compile(
    r"\b(?:договорились|по рукам|забирай(?:те)?|уговорил\w*|так и быть)\b|(?<!не )\b(?:согласен|согласна)\b|\b(?:deal|agreed)\b", re.I)


def claims_sold(reply):
    return bool(SOLD_CLAIM.search(str(reply or "").replace("ё", "е")))


def claims_agreement(reply):
    return bool(AGREE_CLAIM.search(str(reply or "").replace("ё", "е")))


def seller_promised(history, message, current):
    """Продавец сам недавно назвал эту цену (раньше ИИ мог оговориться на тысячу) — слово держит."""
    proposed = offered_price(message)
    if proposed is None or not 0 < current - proposed <= max(1000, current * 0.01):
        return None
    said = [h["message"] for h in history if h["sender"] == "seller"][-6:]
    return proposed if any(proposed in extract_prices(m) for m in said) else None


BARGAIN_WORDS = [
    "скинь", "скинете", "уступи", "уступите", "дешевле", "торг",
    "дорого", "меньше", "снизь", "снизите", "заберу за",
    "cheaper", "discount", "lower", "too much", "expensive", "less", "bargain", "haggle", "knock off", "drop the price",
]


def negotiate_price(message, current_price, minimum_price, rounds, patience):
    """
    Решение продавца. Возвращает (новая_цена, результат, раунды).
    Продавец уступает постепенно, а его терпение ограничено.
    """
    text = message.lower()
    proposed = offered_price(message)
    bargaining = proposed is not None or any(
        word in text for word in BARGAIN_WORDS
    )

    if not bargaining:
        return current_price, "none", rounds

    if proposed is not None and proposed >= current_price:
        return current_price, "high", rounds

    if rounds >= patience:
        return current_price, "final", rounds

    if proposed is not None:
        if proposed < minimum_price * 0.9:
            # Слишком низкое предложение расходует терпение в двойном размере.
            return current_price, "insult", rounds + 2

        gap = current_price - proposed

        if gap <= max(1000, current_price * 0.02) and proposed >= minimum_price:
            return proposed, "accepted", rounds + 1

        counter = max(
            minimum_price,
            round_price(proposed + gap * random.uniform(0.55, 0.7))
        )

        if counter >= current_price:
            return current_price, "final", rounds + 1

        return counter, "counter", rounds + 1

    if current_price <= minimum_price:
        return current_price, "final", rounds

    reduction = max(
        1000,
        round_price(current_price * random.uniform(0.015, 0.03))
    )

    return max(minimum_price, current_price - reduction), "counter", rounds + 1


# Вес аргумента: насколько продавец может уступить, если покупатель ткнул в этот недостаток.
ARG_DROP = {"mileage": 0.02, "age": 0.012, "market": 0.02, "condition": 0.02}


def seller_args(car, found, inspected):
    """Какими доводами покупатель (игрок) может сбить цену у продавца."""
    age = max(1, datetime.now().year - int(car["year"]))
    args = {}
    for d in (found if inspected else []):
        args[d] = f"недостаток, найденный на осмотре: {d}"
    if int(car["mileage"]) > 200_000 or int(car["mileage"]) > age * 22_000:
        args["mileage"] = f"большой пробег ({car['mileage']} км)"
    if age >= 10:
        args["age"] = f"машине {age} лет"
    if car["condition"] in ("Среднее", "Уставшее"):
        args["condition"] = f"состояние «{car['condition']}», видно по объявлению"
    args["market"] = "сравнение с ценами похожих машин на рынке"
    return args


def seller_decide(message, verdict, neg, minimum, character):
    """Решение продавца с характером. Возвращает (цена, результат, причина, изменения)."""
    ch = haggle.char(character)
    current = int(neg["current_price"])
    original = int(neg["original_price"])
    used = set(json.loads(neg["used_args"] or "[]"))
    weak = int(neg["weak_pushes"] or 0)
    mood = haggle.mood_after(int(neg["mood"] or 0), verdict, character)
    upd = {"mood": mood}

    if haggle.offended(mood, character):
        upd["blocked"] = 1
        return current, "blocked", "", upd

    if verdict["tone"] in ("rude", "insult"):
        if character in ("touchy", "stubborn", "elder", "cunning"):
            up = min(round_price(original * 1.05), round_price(current * random.uniform(1.02, 1.04)))
            return max(current, up), "rude_up", "", upd
        return current, "rude", "", upd

    if verdict["apology"] and int(neg["mood"] or 0) < 0:
        return current, "apology", "", upd

    new_args = [a for a in verdict["args"] if a not in used]
    repeat = [a for a in verdict["args"] if a in used]
    proposed = offered_price(message)
    price = current
    reason = ""

    if new_args:
        drop = 0.0
        for a in new_args:
            drop += ARG_DROP.get(a, min(0.06, DEFECT_PENALTY.get(a, 0.04) * 0.7))
        drop *= ch["concede"] * random.uniform(0.85, 1.15)
        price = max(minimum, round_price(current * (1 - drop)))
        used.update(new_args)
        upd["used_args"] = json.dumps(sorted(used), ensure_ascii=False)
        reason = ", ".join(lower_first(a) if a in DEFECT_PENALTY else {
            "mileage": "большой пробег", "age": "возраст машины", "market": "цены на рынке",
            "condition": "состояние машины"}.get(a, a) for a in new_args)

    if proposed is not None:
        if proposed >= price:
            return price if new_args else current, "high" if not new_args else "argument", reason, upd
        if proposed < minimum * 0.9:
            upd["mood"] = mood - 1
            return price, "insult", reason, upd
        # на дешёвых машинах 2% — это копейки: из-за последней тысячи продавец не упирается
        if price - proposed <= max(1000, price * 0.02) and proposed >= minimum:
            return proposed, "accepted", reason, upd
        if new_args:
            counter = max(minimum, round_price(price - (price - proposed) * 0.3 * ch["concede"]))
            return min(price, counter), "argument", reason, upd
        upd["weak_pushes"] = weak + 1
        if weak >= ch["patience"]:
            return current, "final", "", upd
        if weak >= 1 + ch["weak"]:
            return current, "need_reason", "", upd
        counter = max(minimum, round_price(current - (current - proposed) * 0.18 * ch["concede"], 1000 if current >= 100_000 else 500))
        return (counter, "counter", "", upd) if counter < current else (current, "need_reason", "", upd)

    if new_args:
        return price, "argument" if price < current else "final", reason, upd

    if repeat:
        return current, "repeat", "", upd

    if verdict["bargain"]:
        upd["weak_pushes"] = weak + 1
        if weak >= ch["patience"]:
            upd["mood"] = mood - 1
            return current, "final", "", upd
        if weak < ch["weak"] * 2 and current > minimum:
            small = max(minimum, current - max(1000, round_price(current * random.uniform(0.008, 0.015))))
            return small, "counter", "", upd
        return current, "need_reason", "", upd

    if verdict["bluff"]:
        return current, "bluff", "", upd

    return current, "none", "", upd


PLAYER_AGREE_WORDS = [
    "согласен", "согласна", "договорились", "по рукам", "забирайте",
    "продаю", "идет", "давайте так",
]


def buyer_decision(message, offer, budget, rounds, patience):
    """
    Решение покупателя. Возвращает (решение, новое_предложение, раунды).
    Решения: talk, accepted, counter, over_budget, final, leave.
    """
    text = message.lower().replace("ё", "е")
    proposed = offered_price(message)

    if proposed is None:
        negative = any(word in text for word in ("не согласен", "не продам", "мало"))

        if not negative and any(word in text for word in PLAYER_AGREE_WORDS):
            return "accepted", offer, rounds

        return "talk", offer, rounds

    if proposed <= offer:
        return "accepted", proposed, rounds

    rounds += 1

    if rounds > patience + 1:
        return "leave", offer, rounds

    if rounds > patience:
        return "final", offer, rounds

    if proposed > budget:
        counter = min(budget, round_price(offer + (budget - offer) * 0.5))
        return "over_budget", max(offer, counter), rounds

    closeness = (proposed - offer) / max(1, budget - offer)

    if closeness <= 0.4:
        return "accepted", proposed, rounds

    counter = round_price(offer + (proposed - offer) * random.uniform(0.4, 0.6))
    return "counter", min(budget, max(offer, counter)), rounds


LEAVE_DECISIONS = ("leave", "leave_rude", "leave_deal")


def save_buyer_turn(conn, chat_id, chat, decision, new_offer, upd):
    """Записывает решение покупателя: предложение, договорённость, настроение. Возвращает статус."""
    rounds = int(chat["rounds"]) + (1 if decision in ("counter", "argument", "need_reason") else 0)
    status = "refused" if decision in LEAVE_DECISIONS else "active"
    if decision == "accepted":
        accepted_value = 1
    elif decision in ("talk", "apology", "need_reason", "agreed_hold", "check_low"):
        accepted_value = int(chat["buyer_accepted"])
    else:
        accepted_value = 0
    agreed = int(chat.get("agreed_price") or 0) or None
    if decision == "accepted":
        agreed = int(new_offer)
    elif agreed and new_offer < agreed:
        agreed = None   # покупатель сам снизил цену — договорённость нарушена, можно торговаться заново
    conn.execute("""
        UPDATE buyer_chats SET mood=%s, used_args=COALESCE(%s, used_args),
            weak_pushes=COALESCE(%s, weak_pushes), offer=%s, rounds=%s, status=%s,
            buyer_accepted=%s, pending_offer=NULL, agreed_price=%s, low_check=COALESCE(%s, low_check)
        WHERE id=%s
    """, (upd.get("mood", 0), upd.get("used_args"), upd.get("weak_pushes"), new_offer, rounds, status,
          accepted_value, agreed, upd.get("low_check"), chat_id))
    return status


def buyer_fallback(decision, offer, low=None):
    o = money_text(offer)
    return {
        "talk": f"Я пока думаю. Моё предложение — {o} ₽.",
        "accepted": f"Договорились, беру за {o} ₽.",
        "counter": f"Давайте за {o} ₽?",
        "over_budget": f"Столько у меня нет. Могу {o} ₽.",
        "final": f"{o} ₽ — моё последнее слово.",
        "leave": "Извините, я, пожалуй, посмотрю другие варианты.",
        "leave_rude": "С таким отношением я у вас ничего покупать не буду. До свидания.",
        "leave_deal": "Мы же договорились, а вы опять поднимаете. Так дела не делаются — всего доброго.",
        "argument": f"Ну, убедили. Могу {o} ₽.",
        "need_reason": f"А чем она лучше других? Пока моё предложение — {o} ₽.",
        "rude": f"Давайте повежливее. Моё предложение — {o} ₽.",
        "rude_down": f"С таким тоном — только {o} ₽.",
        "apology": f"Ладно, проехали. Моё предложение — {o} ₽.",
        "agreed_hold": f"Подождите, мы же договорились на {o} ₽. Больше я не дам.",
        "check_low": (f"Вы точно за {money_text(low)} ₽? Я и так предлагал {o} ₽. Если да — напишите ещё раз."
                      if low else f"Моё предложение — {o} ₽."),
    }[decision]


def buyer_args(chat):
    """Чем игрок-продавец может убедить покупателя добавить."""
    age = max(1, datetime.now().year - int(chat["year"]))
    defects = parse_defects(chat["hidden_defects"])
    done = parse_defects(chat.get("repairs_done"))
    args = {}
    if done:
        args["repairs"] = f"продавец реально заменил детали ({len(done)} шт.)"
    work = bodywork.parse_work(chat.get("body_work"))
    if work:
        args["body"] = f"кузов приведён в порядок: сделано деталей — {len(work)}"
    if not defects:
        args["condition"] = "машина без скрытых проблем, в хорошем состоянии"
    if int(chat["mileage"]) < age * 13_000:
        args["mileage"] = f"небольшой для своих лет пробег ({chat['mileage']} км)"
    if int(chat.get("plate_add") or 0):
        args["plate"] = f"на машине остаётся красивый номер {chat['plate']}"
    args["market"] = "сравнение с ценами похожих машин на рынке"
    return args


def buyer_decide(message, verdict, chat, character):
    """Решение покупателя с характером. Возвращает (решение, предложение, изменения)."""
    ch = haggle.char(character)
    offer, budget = int(chat["offer"]), int(chat["budget"])
    used = set(json.loads(chat.get("used_args") or "[]"))
    weak = int(chat.get("weak_pushes") or 0)
    mood = haggle.mood_after(int(chat.get("mood") or 0), verdict, character)
    upd = {"mood": mood}

    if haggle.offended(mood, character):
        return "leave_rude", offer, upd
    if verdict["tone"] in ("rude", "insult"):
        if character in ("touchy", "stubborn", "elder", "cunning"):
            return "rude_down", max(round_price(offer * random.uniform(0.96, 0.98)), 1000), upd
        return "rude", offer, upd
    if verdict["apology"] and int(chat.get("mood") or 0) < 0:
        return "apology", offer, upd

    text = message.lower().replace("ё", "е")
    proposed = offered_price(message, ref=offer)
    new_args = [a for a in verdict["args"] if a not in used]
    agreed = int(chat.get("agreed_price") or 0)

    # Цена сильно ниже нашего торга — скорее опечатка: переспрашиваем, а не хватаем.
    if proposed is not None and proposed < offer * 0.6:
        if int(chat.get("low_check") or 0) == proposed:
            upd["low_check"] = 0
            return "accepted", proposed, upd
        upd["low_check"] = proposed
        return "check_low", offer, upd

    # Уже договорились о цене: без новых обстоятельств больше не даём.
    if agreed and proposed is not None and proposed > agreed and not new_args:
        upd["weak_pushes"] = weak + 1
        if weak >= 2:
            return "leave_deal", agreed, upd
        if weak >= 1:
            upd["mood"] = mood - 1
        return "agreed_hold", agreed, upd

    if proposed is None and not new_args:
        negative = any(word in text for word in ("не согласен", "не продам", "мало"))
        if not negative and any(word in text for word in PLAYER_AGREE_WORDS):
            return "accepted", offer, upd

    raised = offer
    if new_args:
        k = 0.3 * len(new_args) * ch["concede"] * (0.5 if agreed else 1.0)
        raised = min(budget, round_price(offer + (budget - offer) * min(0.8, k)))
        used.update(new_args)
        upd["used_args"] = json.dumps(sorted(used), ensure_ascii=False)

    if proposed is not None:
        if proposed <= raised:
            return "accepted", proposed, upd
        if proposed > budget:
            return ("argument" if raised > offer else "over_budget"), raised, upd
        if proposed - raised <= raised * 0.02:
            return "accepted", proposed, upd
        if new_args:
            return "argument", min(budget, round_price(raised + (proposed - raised) * 0.35 * ch["concede"])), upd
        upd["weak_pushes"] = weak + 1
        if weak >= ch["patience"] + 1:
            return "leave", offer, upd
        if weak >= ch["patience"]:
            return "final", offer, upd
        if weak >= 1 + ch["weak"]:
            return "need_reason", offer, upd
        counter = min(budget, round_price(offer + (proposed - offer) * 0.2 * ch["concede"]))
        return ("counter", counter, upd) if counter > offer else ("need_reason", offer, upd)

    if new_args:
        return ("argument" if raised > offer else "final"), raised, upd

    if verdict["bargain"]:
        upd["weak_pushes"] = weak + 1
        if weak >= ch["patience"]:
            return "final", offer, upd
        return "need_reason", offer, upd

    return "talk", offer, upd


# ---------------------------------------------------------
# GIGACHAT
# ---------------------------------------------------------

def get_gigachat_access_token():
    global _gigachat_access_token
    global _gigachat_token_expires_at

    if not GIGACHAT_AUTH_KEY:
        raise RuntimeError("GIGACHAT_AUTH_KEY не задан в Render")

    with _gigachat_token_lock:
        if (
            _gigachat_access_token
            and time.time() < _gigachat_token_expires_at - 60
        ):
            return _gigachat_access_token

        body = urllib.parse.urlencode({"scope": "GIGACHAT_API_PERS"}).encode("utf-8")

        request = urllib.request.Request(
            GIGACHAT_TOKEN_URL,
            data=body,
            headers={
                "Authorization": f"Basic {GIGACHAT_AUTH_KEY}",
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
                "RqUID": str(uuid.uuid4()),
                "User-Agent": "PerekupGame/1.0"
            },
            method="POST"
        )

        try:
            with urllib.request.urlopen(
                request, timeout=30, context=ssl.create_default_context()
            ) as response:
                result = json.loads(response.read().decode("utf-8"))

            token = result.get("access_token")

            if not token:
                raise RuntimeError("GigaChat не вернул access_token")

            _gigachat_access_token = token

            expires_at = result.get("expires_at")

            if expires_at:
                expires_at = float(expires_at)
                # GigaChat отдаёт время в миллисекундах.
                if expires_at > 10_000_000_000:
                    expires_at /= 1000
                _gigachat_token_expires_at = expires_at
            else:
                _gigachat_token_expires_at = time.time() + 1700

            print("[GIGACHAT AUTH OK] Access token получен")
            return token

        except urllib.error.HTTPError as error:
            body_text = error.read().decode("utf-8", errors="replace")
            print(f"[GIGACHAT AUTH HTTP ERROR] status={error.code}; body={body_text[:1500]}")
            raise

        except urllib.error.URLError as error:
            print(f"[GIGACHAT AUTH CONNECTION ERROR] {error}")
            raise


GIGACHAT_FAST_MODEL = os.getenv("GIGACHAT_FAST_MODEL", "GigaChat-2")


def ai_quick(system_prompt, user_message):
    """Короткий служебный запрос к ИИ (оценка сообщения). Возвращает текст или ''."""
    if not GIGACHAT_AUTH_KEY:
        return ""
    try:
        payload = {
            "model": GIGACHAT_FAST_MODEL,
            "messages": [{"role": "system", "content": system_prompt}, {"role": "user", "content": user_message}],
            "temperature": 0.1, "max_tokens": 160, "stream": False,
        }
        request = urllib.request.Request(
            GIGACHAT_CHAT_URL,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Authorization": f"Bearer {get_gigachat_access_token()}", "Content-Type": "application/json",
                     "Accept": "application/json", "User-Agent": "PerekupGame/1.0"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=20, context=ssl.create_default_context()) as response:
            result = json.loads(response.read().decode("utf-8"))
        reply = result.get("choices", [{}])[0].get("message", {}).get("content", "")
        return str(reply or "")
    except Exception as error:  # noqa: BLE001
        print(f"[GIGACHAT QUICK ERROR] {type(error).__name__}: {error}")
        return ""


def get_ai_reply(system_prompt, history, user_message, ai_sender="seller", fallback=None):
    if fallback is None:
        fallback = (
            "Понял вас. Расскажите подробнее."
            if ai_sender == "buyer"
            else "Здравствуйте! Машина ещё продаётся. Что вас интересует?"
        )

    if not GIGACHAT_AUTH_KEY:
        print("[AI ERROR] GIGACHAT_AUTH_KEY не задан в Render")
        return fallback

    if _lang.get() == "en":
        system_prompt += LANG_NOTE
    messages = [{"role": "system", "content": system_prompt}]

    for item in history[-14:]:
        if item["sender"] == "system":
            continue

        content = str(item["message"]).strip()

        if content:
            messages.append({
                "role": "assistant" if item["sender"] == ai_sender else "user",
                "content": content
            })

    messages.append({"role": "user", "content": user_message})

    try:
        access_token = get_gigachat_access_token()

        payload = {
            "model": GIGACHAT_MODEL,
            "messages": messages,
            "temperature": 0.85,
            "max_tokens": 350,
            "top_p": 0.9,
            "stream": False
        }

        request = urllib.request.Request(
            GIGACHAT_CHAT_URL,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": "PerekupGame/1.0"
            },
            method="POST"
        )

        with urllib.request.urlopen(
            request, timeout=45, context=ssl.create_default_context()
        ) as response:
            result = json.loads(response.read().decode("utf-8"))

        reply = (
            result.get("choices", [{}])[0]
            .get("message", {})
            .get("content", "")
        )

        if isinstance(reply, list):
            reply = "".join(
                part.get("text", "") for part in reply if isinstance(part, dict)
            )

        reply = str(reply).strip()
        return reply[:2000] if reply else fallback

    except urllib.error.HTTPError as error:
        body_text = error.read().decode("utf-8", errors="replace")
        print(f"[GIGACHAT HTTP ERROR] status={error.code}; body={body_text[:2000]}")
        return fallback

    except Exception as error:
        print(f"[GIGACHAT ERROR] {type(error).__name__}: {error}")
        return fallback


# ---------------------------------------------------------
# APP
# ---------------------------------------------------------

# ---------------------------------------------------------
# ПИНГ: бесплатный Render усыпляет сервер после 15 минут тишины,
# и первый вход из Telegram тогда грузится до минуты. Стучимся к себе каждые 10 минут.
# ---------------------------------------------------------
KEEPALIVE_EVERY = 10 * 60


def keepalive_url():
    url = os.getenv("KEEPALIVE_URL") or os.getenv("RENDER_EXTERNAL_URL")
    if not url and os.getenv("RENDER"):
        url = "https://perekup-game.onrender.com"
    return url.rstrip("/") + "/api/health" if url else None


async def keepalive_loop():
    url = keepalive_url()
    if not url:
        print("[KEEPALIVE] не на Render — пинг выключен")
        return
    print(f"[KEEPALIVE] пингую {url} каждые {KEEPALIVE_EVERY // 60} мин")

    def ping():
        req = urllib.request.Request(url, headers={"User-Agent": "PerekupKeepAlive/1.0"})
        with urllib.request.urlopen(req, timeout=30, context=ssl.create_default_context()) as r:
            return r.status

    while True:
        await asyncio.sleep(KEEPALIVE_EVERY)
        try:
            await asyncio.to_thread(ping)
        except Exception as error:
            print(f"[KEEPALIVE] {type(error).__name__}: {error}")


@asynccontextmanager
async def lifespan(_app):
    open_pool()
    init_db()
    start_market_worker()

    print(f"[DATABASE OK] {db_move.name_of(DATABASE_URL)} подключена")
    print("[GAME OK] ПЕРЕКУП запущен")

    try:
        await telegram_admin.start_bot()
    except Exception as error:
        # Бот не должен ронять игру.
        print(f"[TELEGRAM BOT ERROR] {type(error).__name__}: {error}")

    try:
        loop = asyncio.get_running_loop()
        maintenance.setup(db, os.path.join(BASE_DIR, "static"),
                          notify=lambda text: telegram_admin.notify_admin_threadsafe(loop, text))
    except Exception as error:
        print(f"[MAINTENANCE ERROR] {type(error).__name__}: {error}")

    guard.setup(asyncio.get_running_loop(), telegram_admin.notify_admin_threadsafe)
    guard.db_reason = db_reason
    keepalive = asyncio.create_task(keepalive_loop())
    threading.Thread(target=assets.warm, args=(maintenance.build_id(),), name="assets-warm", daemon=True).start()
    threading.Thread(target=plates_routes.warm, name="plates-warm", daemon=True).start()
    db_move.finish()

    yield

    keepalive.cancel()
    maintenance.stop()

    try:
        await telegram_admin.stop_bot()
    except Exception as error:
        print(f"[TELEGRAM BOT STOP ERROR] {type(error).__name__}: {error}")

    stop_market_worker()
    db_move.stop()
    close_pool()
    print("[GAME STOPPED]")


app = FastAPI(title="ПЕРЕКУП", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)   # описание адресов наружу не показываем
app.add_middleware(GZipMiddleware, minimum_size=800, compresslevel=5)  # ответы уходят сжатыми; скрипты — см. assets


class _Quiet(logging.Filter):
    """Журнал запросов: отметки «я в игре» и проверки техработ — это половина строк, а смотреть в них не на что."""
    def filter(self, record):
        a = record.args
        return not (isinstance(a, tuple) and len(a) == 5 and a[4] == 200 and str(a[2]).startswith(("/api/heartbeat", "/api/maintenance", "/api/mp/hall")))


logging.getLogger("uvicorn.access").addFilter(_Quiet())


class MessageInput(BaseModel):
    message: str


class ListingInput(BaseModel):
    car_id: int
    price: int
    disclosed: list[str] | None = None
    description: str | None = None


class ListingEditInput(BaseModel):
    car_id: int
    price: int | None = None
    description: str | None = None     # "" — вернуть автоматический текст


class DefectsInput(BaseModel):
    car_id: int | None = None
    defects: list[str] = []


def clean_defect_marks(items):
    return sorted({d for d in (items or []) if d in DEFECTS or d == electric.NO_START})


AD_MAX = 600
AD_OPEN = ["Продаю свой автомобиль.", "Продаю машину, всё по-честному.", "Машина в продаже, без перекупских сказок.",
           "Продаю автомобиль, звоните — всё расскажу."]
AD_CLEAN = ["Технически полностью исправна, вложений не требует.", "Все неисправности устранены, сел и поехал.",
            "По технике замечаний нет, всё работает как надо.", "Проблем по машине нет, всё сделано."]
AD_CLOSE = ["Осмотр в любое время, торг у капота.", "Небольшой торг на месте.", "Пишите, покажу машину в удобное время.",
            "Звоните, отвечу на все вопросы."]


def clean_ad_text(text):
    text = re.sub(r"\s+\n", "\n", str(text or "")).strip()
    return re.sub(r"\n{3,}", "\n\n", text)[:AD_MAX]


def listing_auto_text(car, marks):
    """Текст объявления по тому, какая машина сейчас: что исправлено и о каких косяках игрок честно написал."""
    rng = random.Random(f"ad:{car.get('car_id') or car.get('id')}")
    left = set(car_known_defects(car))
    told = [d for d in marks if d in left]
    parts = [rng.choice(AD_OPEN)]
    if not left:
        parts.append(rng.choice(AD_CLEAN))
    if bodywork.parse_work(car.get("body_work")):
        parts.append("Кузов приведён в порядок, есть свежий окрас.")
    if told:
        parts.append("Честно о нюансах: " + ", ".join(lower_first(d) for d in told) + ". Цена с учётом этого.")
    parts.append(rng.choice(AD_CLOSE))
    return " ".join(parts)


def car_known_defects(car):
    """Что игрок знает о своей машине: найденное на осмотре или, если не осматривал, всё."""
    known = car.get("known_defects")
    return parse_defects(known if known is not None else car.get("hidden_defects"))


def spread_disclosed(conn, listing_id, marks, hidden):
    """Отмеченные в объявлении косяки — все покупатели этого объявления о них знают."""
    real = set(marks) & set(parse_defects(hidden))
    if not real:
        return
    for chat in conn.execute("SELECT id, disclosed FROM buyer_chats WHERE listing_id=%s AND status='active'", (listing_id,)).fetchall():
        merged = sorted(set(parse_defects(chat["disclosed"])) | real)
        conn.execute("UPDATE buyer_chats SET disclosed=%s WHERE id=%s", (json.dumps(merged, ensure_ascii=False), chat["id"]))


class FavoriteInput(BaseModel):
    car_id: int


class DealInput(BaseModel):
    chat_id: int


# ---------------------------------------------------------
# TELEGRAM WEBHOOK
# ---------------------------------------------------------

@app.post("/tg/webhook/{secret}")
async def tg_webhook(secret: str, request: Request):
    ok = await telegram_admin.process_webhook(
        secret,
        request.headers.get("X-Telegram-Bot-Api-Secret-Token"),
        await request.json()
    )

    if not ok:
        raise HTTPException(403, "Forbidden")

    return {"ok": True}


# ---------------------------------------------------------
# STATIC PAGES
# ---------------------------------------------------------

@app.middleware("http")
async def guard_requests(request: Request, call_next):
    # Лимиты запросов, одно действие игрока за раз, уведомления об ошибках — см. guard.py
    _lang.set("en" if (request.headers.get("x-lang") or "").lower().startswith("en") else "ru")
    return await guard.middleware(request, call_next)


@app.get("/")
def index(request: Request):
    # В страницу вшиты номер сборки (по нему игра понимает, что вышла обнова) и отпечатки всех файлов — см. assets.
    # Telegram сильно кеширует мини-апп, поэтому саму страницу телефон перепроверяет при каждом открытии.
    return assets.page_response(request, maintenance.build_id())


# ---------------------------------------------------------
# ТЕХРАБОТЫ
# ---------------------------------------------------------

@app.get("/api/maintenance")
def api_maintenance(x_telegram_init_data: str | None = Header(default=None)):
    st = maintenance.state()
    admin = False
    if st["on"]:
        try:
            admin = (not BOT_TOKEN) or telegram_admin.is_admin(get_player_id(x_telegram_init_data))
        except Exception:
            admin = False
    return {**st, "admin": admin}


@app.post("/api/maintenance/dev")
def api_maintenance_dev(text: str | None = Query(default=None), off: bool = False):
    # Только для локальной проверки (без BOT_TOKEN). На проде — команда /tex у бота.
    if BOT_TOKEN or ON_SERVER:
        raise HTTPException(404, "Not found")
    maintenance.set_manual(None if off else (text or ""))
    return maintenance.state()


app.mount(
    "/static",
    assets.Assets(directory=os.path.join(BASE_DIR, "static")),
    name="static"
)


# ---------------------------------------------------------
# SUBSCRIPTION AND HEARTBEAT
# ---------------------------------------------------------

@app.get("/api/subscription")
def api_subscription(background: BackgroundTasks, x_telegram_init_data: str | None = Header(default=None)):
    player_id = get_player_id(x_telegram_init_data)
    _me.set(player_id)
    code = start_param_of(x_telegram_init_data)
    if code:
        try:
            capture_start(player_id, code, tg_user_of(x_telegram_init_data))
        except Exception as error:
            print(f"[START PARAM ERROR] {type(error).__name__}: {error}")

    if not BOT_TOKEN:
        return {"subscribed": True, "channel_url": CHANNEL_URL}

    subscribed = check_subscription(player_id, force=True)
    if subscribed:
        background.add_task(torgi.can_write, player_id)        # уже после ответа: вход от этого не зависит и не ждёт
    return {"subscribed": subscribed, "channel_url": CHANNEL_URL}


# ---------------------------------------------------------
# ПОДПИСКА НА СОЦСЕТИ: 250 000 ₽ за каждую
# ---------------------------------------------------------
# Instagram, TikTok и YouTube не дают проверить подписку без входа в аккаунт, поэтому честный минимум:
# игрок открывает страницу из игры и забирает награду не раньше чем через 15 секунд, один раз на сеть.
SOCIAL_REWARD = 250_000
SOCIAL_WAIT = 15
SOCIALS = {
    "instagram": {"title": "Instagram", "icon": "📸", "url": "https://www.instagram.com/nepekyn1"},
    "tiktok": {"title": "TikTok", "icon": "🎵", "url": "https://www.tiktok.com/@perekupminiapp"},
    "youtube": {"title": "YouTube", "icon": "▶️", "url": "https://youtube.com/@perekupcargamebot"},
}


def socials_state(conn, pid):
    rows = {r["network"]: r for r in conn.execute(
        "SELECT network, opened_at, claimed_at FROM social_rewards WHERE player_id=%s", (pid,)).fetchall()}
    out = []
    for key, s_ in SOCIALS.items():
        r = rows.get(key) or {}
        out.append({"key": key, **s_, "reward": SOCIAL_REWARD, "opened": bool(r.get("opened_at")),
                    "claimed": bool(r.get("claimed_at"))})
    return out


@app.get("/api/social")
def api_social(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        return {"items": socials_state(conn, pid), "wait": SOCIAL_WAIT}


@app.post("/api/social/{network}/open")
def api_social_open(network: str, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if network not in SOCIALS:
        raise HTTPException(404, "Нет такой соцсети")
    with db() as conn:
        conn.execute("""INSERT INTO social_rewards (player_id, network, opened_at) VALUES (%s, %s, NOW())
                        ON CONFLICT (player_id, network) DO UPDATE SET opened_at = COALESCE(social_rewards.opened_at, NOW())""",
                     (pid, network))
        return {"items": socials_state(conn, pid)}


@app.post("/api/social/{network}/claim")
def api_social_claim(network: str, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if network not in SOCIALS:
        raise HTTPException(404, "Нет такой соцсети")
    with db() as conn:
        r = conn.execute("SELECT opened_at, claimed_at FROM social_rewards WHERE player_id=%s AND network=%s FOR UPDATE",
                         (pid, network)).fetchone()
        if not r or not r["opened_at"]:
            raise HTTPException(400, "Сначала открой страницу и подпишись")
        if r["claimed_at"]:
            raise HTTPException(400, "Награда за эту соцсеть уже получена")
        left = SOCIAL_WAIT - (datetime.now(timezone.utc) - r["opened_at"]).total_seconds()
        if left > 0:
            raise HTTPException(400, f"Подпишись и вернись — забрать можно через {int(left) + 1} с")
        conn.execute("UPDATE social_rewards SET claimed_at=NOW() WHERE player_id=%s AND network=%s", (pid, network))
        row = conn.execute("UPDATE players SET balance = balance + %s WHERE id=%s RETURNING balance", (SOCIAL_REWARD, pid)).fetchone()
        title = f"Подписка на {SOCIALS[network]['title']}"
        log_transaction(conn, pid, "bonus", title, SOCIAL_REWARD)
        add_notification(conn, pid, f"🎁 {title}: +{money_text(SOCIAL_REWARD)} ₽. Спасибо!")
        p = conn.execute("SELECT nickname FROM players WHERE id=%s", (pid,)).fetchone() or {}
        done = conn.execute("SELECT COUNT(*) n FROM social_rewards WHERE player_id=%s AND claimed_at IS NOT NULL", (pid,)).fetchone()["n"]
        u = tg_user_of(x_telegram_init_data)
        net = SOCIALS[network]
        _notify_admin(f"{net['icon']} <b>Подписка на {net['title']}</b>\n\n"
                      f"👤 {_who_html(pid, u.get('first_name'), u.get('last_name'), u.get('username'), p.get('nickname'))}\n"
                      f"🎁 Получил +{money_text(SOCIAL_REWARD)} ₽ · соцсетей у него: {done} из {len(SOCIALS)}", team=True)
        return {"ok": True, "reward": SOCIAL_REWARD, "balance": int(row["balance"]), "items": socials_state(conn, pid)}


# ---------------------------------------------------------
# ПРОМОКОДЫ: создаются в боте командой /promo
# ---------------------------------------------------------
class PromoIn(BaseModel):
    code: str


promo_tries = guard.Buckets(1 / 15, 8)      # 8 попыток подряд, дальше одна в 15 секунд — чтобы коды не подбирали


@app.get("/api/promo")
def api_promo(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        return {"items": promo.history(conn, pid)}


@app.post("/api/promo")
def api_promo_redeem(data: PromoIn, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if not promo_tries.take(pid):
        raise HTTPException(429, "Слишком много попыток. Подожди минуту и попробуй снова")
    with db() as conn:
        if not conn.execute("SELECT 1 FROM players WHERE id=%s AND nickname IS NOT NULL", (pid,)).fetchone():
            raise HTTPException(400, "Сначала начни игру и придумай ник")
        try:
            row = promo.redeem(conn, pid, data.code)
        except promo.PromoError as error:
            raise HTTPException(400, str(error))
        title = f"Промокод {row['code']}"
        if row["legend"]:
            bal = conn.execute("SELECT balance FROM players WHERE id=%s FOR UPDATE", (pid,)).fetchone()
            amount, lg = 0, empire_routes.grant_legend(conn, pid, source=title)
            if not lg:                        # выдать нечего — всё откатывается, активация остаётся другим
                raise HTTPException(400, "У тебя уже есть все легенды — код остался другим игрокам")
            promo.note_legend(conn, row["id"], pid, lg["name"])
        else:
            amount, lg = int(row["amount"]), None
            bal = conn.execute("UPDATE players SET balance = balance + %s WHERE id=%s RETURNING balance", (amount, pid)).fetchone()
            log_transaction(conn, pid, "bonus", title, amount)
            add_notification(conn, pid, f"🎟️ {title}: +{money_text(amount)} ₽")
        out = {"ok": True, "amount": amount, "legend": lg and lg["key"], "balance": int(bal["balance"]), "items": promo.history(conn, pid)}
    if row["used"] >= row["max_uses"] and not row["owner_id"]:
        _notify_admin(f"🎟️ <b>Промокод {html.escape(row['code'])} закончился</b>\n\n"
                      f"Все активации использованы: {row['used']} из {row['max_uses']}")
    return out


@app.get("/api/referrals")
def api_referrals(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        rows = conn.execute("""
            SELECT r.invited_id, r.created_at, r.rewarded_at, p.nickname FROM referrals r
            LEFT JOIN players p ON p.id = r.invited_id
            WHERE r.inviter_id=%s ORDER BY r.created_at DESC LIMIT 100
        """, (pid,)).fetchall()
    friends = [{"nick": r.get("nickname") or "Новичок", "rewarded": bool(r["rewarded_at"]), "since": r["created_at"]} for r in rows]
    done = sum(1 for f in friends if f["rewarded"])
    return {"link": ref_link(pid), "reward": REF_REWARD, "friends": friends,
            "invited": len(friends), "rewarded": done, "earned": done * REF_REWARD}


BEAT_KEEP = 600                # у игрока ничего не менялось — к базе не ходим до 10 минут
_beats = live.personal(BEAT_KEEP)


def beat_view(pid):
    """Всё, что телефон узнаёт из отметки: осмотры, непрочитанное, пришедшие отзывы. Живёт в памяти, пока у игрока
    ничего не поменялось или не подошло время (осмотр, приезд, отзыв)."""
    with db(quiet=True) as conn:
        row = conn.execute("""
            SELECT (SELECT COUNT(*) FROM notifications WHERE player_id=%(p)s AND is_read=0) AS notes,
                   (SELECT COUNT(*) FROM buyer_chats bc JOIN buyer_chat_messages m
                        ON m.chat_id=bc.id AND m.sender='buyer' AND m.id>bc.last_read_message_id
                    WHERE bc.player_id=%(p)s AND bc.hidden=0) +
                   (SELECT COUNT(*) FROM car_negotiations n JOIN chat_messages m
                        ON m.player_id=n.player_id AND m.car_id=n.car_id AND m.sender<>'player' AND m.id>n.last_read_message_id
                    WHERE n.player_id=%(p)s AND n.hidden=0) AS messages,
                   EXISTS (SELECT 1 FROM appointments WHERE player_id=%(p)s
                           AND status IN ('scheduled', 'arrived', 'inspecting')) AS meets,
                   (SELECT MIN(visible_at) FROM reviews
                    WHERE target_kind='player' AND target_id=%(p)s AND notified=0) AS review_at
        """, {"p": pid}).fetchone()
        now_, keep = datetime.now(timezone.utc), BEAT_KEEP
        if row["review_at"] and row["review_at"] <= now_:
            reviews.deliver(conn, pid, add_notification)
        elif row["review_at"]:
            keep = min(keep, (row["review_at"] - now_).total_seconds() + 1)
        meets = refresh_appointments(conn, pid) if row["meets"] else []
        if meets:
            # подписи «сегодня / завтра» и «ты в городе» зависят от времени: раз в 40 секунд и точно в срок осмотра
            left = [(parse_datetime(m["at" if m["status"] == "scheduled" else "deadline_at"]) - game_now()).total_seconds() / GAME_SPEED
                    for m in meets]
            keep = min([keep, 40] + [max(1, x + .5) for x in left if x > 0])
    # записали что-то (пришёл отзыв, подошёл осмотр) — кеш сброшен, и следующая отметка посчитает заново
    return {"appointments": meets, "notes": int(row["notes"]), "messages": int(row["messages"]), "keep": keep}


def beat_of(pid):
    return _beats.get(pid, lambda: beat_view(pid), ttl=lambda v: v["keep"])


@app.post("/api/heartbeat")
def api_heartbeat(x_telegram_init_data: str | None = Header(default=None)):
    """Отметка «я в игре» раз в 12 секунд. Обычно обходится без базы: онлайн и счётчики сервер держит в памяти."""
    pid = get_player_id(x_telegram_init_data)
    ensure_player(pid)
    _me.set(pid)
    load_time_offset(pid)
    live.seen(pid)
    view = beat_of(pid)
    appointments = view["appointments"]
    # когда телефону стоит отметиться раньше обычного: подходит время осмотра
    left = [(parse_datetime(m["at"]) - game_now()).total_seconds() / GAME_SPEED for m in appointments if m["status"] == "scheduled"]

    return {
        "ok": True,
        "online": True,
        # всплывашка «Пора на осмотр» — только когда осмотр ещё не начинали
        "arrived": [item for item in appointments if item["status"] == "arrived" and not item.get("inspected")],
        "appointments": appointments,
        "unread_notifications": view["notes"],
        "unread_messages": view["messages"],
        "mp": torgi.live_now(),               # идут ли онлайн-торги и какой лот на подиуме
        "rev": live.rev(pid),                 # изменилось — телефон перечитает игру; нет — незачем
        "sales": live.sales_rev(pid),         # просмотры и избранное в его объявлениях
        "next_in": round(min(left), 1) if left and min(left) > 0 else None,
        "players": live.online_count(),
        "maint": maintenance.brief(),         # техработы и новая версия: отдельно телефон об этом не спрашивает
        **game_clock_info(),
    }


# ---------------------------------------------------------
# PLAYER STATE
# ---------------------------------------------------------

@per_tx("transactions")
def profit_totals(conn, pid):
    """(чистая прибыль за всё время, сколько машин продал)."""
    r = conn.execute("""
        SELECT COALESCE(SUM(profit), 0) AS total, COUNT(*) FILTER (WHERE kind='sell') AS deals
        FROM transactions WHERE player_id=%s
    """, (pid,)).fetchone()
    return int(r["total"]), int(r["deals"])


def gather(conn, pid):
    """Всё для главного экрана одним вопросом вместо восьми: до базы далеко, и каждый поход игрок ждёт.
    Ответы кладём в память транзакции — дальше каждый берёт своё как обычно, а чего не нашёл, спросит сам."""
    day = auc_local().date().isoformat()
    r = conn.execute(f"""
        SELECT (SELECT json_agg(json_build_object('city', city, 'kind', kind, 'slots', slots) ORDER BY bought_at)
                FROM player_property WHERE player_id=%(p)s) AS property,
               (SELECT json_agg(json_build_array(key, day, value)) FROM player_counters
                WHERE player_id=%(p)s AND day IN ('', %(today)s)) AS counters,
               (SELECT json_agg(json_build_array(task_id, period)) FROM player_task_claims
                WHERE player_id=%(p)s AND period IN ('', %(today)s)) AS claims,
               (SELECT json_agg(json_build_array(legend, seen) ORDER BY placed_at) FROM museum WHERE player_id=%(p)s) AS museum,
               (SELECT json_build_array(COALESCE(SUM(profit), 0), COUNT(*) FILTER (WHERE kind='sell'))
                FROM transactions WHERE player_id=%(p)s) AS profit,
               (SELECT json_agg(json_build_object('city', city, 'day', day, 'paddle', paddle, 'reminded', reminded, 'state', state)
                                ORDER BY day, city)
                FROM auction_regs WHERE player_id=%(p)s AND day>=%(day)s) AS auction,
               (SELECT row_to_json(b) FROM bot_state b WHERE b.player_id=%(p)s) AS bell,
               (SELECT row_to_json(x) FROM ({reviews.RATING_SQL}) x) AS rating
    """, {"p": pid, "today": progress.today_key(), "day": day}).fetchone()
    museum = r["museum"] or []
    property_rows.put(conn, r["property"] or [], pid)
    progress.counters.put(conn, progress.split_counters(r["counters"] or []), pid)
    progress.claimed.put(conn, {(task, period) for task, period in r["claims"] or []}, pid)
    empire_routes.museum_count.put(conn, len(museum), pid)
    empire_routes.unseen_legends.put(conn, [legend for legend, seen in museum if seen is False], pid)
    profit_totals.put(conn, (int(r["profit"][0]), int(r["profit"][1])), pid)
    auc_regs.put(conn, r["auction"] or [], pid, day)
    reviews.player_rating.put(conn, reviews.rating_view(r["rating"]), pid)
    torgi.bell_row.put(conn, r["bell"] or {}, pid)


@app.get("/api/state")
@retry_deadlock
def api_state(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    rev = live.rev(pid)            # до чтения: изменится, пока читаем, — телефон заметит и перечитает

    with db(quiet=True) as conn:
        gather(conn, pid)
        # до чтения баланса: новичку тут выдаётся старт 50 000 ₽
        empire_info, empire_extra = empire_routes.brief_and_extra(conn, pid)
        player = player_row(conn, pid)

        garage = conn.execute("""
            SELECT c.id, c.name, c.year, c.mileage, c.condition,
                   c.description, c.status, c.purchase_price,
                   c.hidden_defects, c.known_defects, c.city, c.arrive_at, COALESCE(c.spot, 'garage') AS spot, c.legend, c.quest,
                   c.brand, c.model, c.body, c.color, c.color_hex, c.market_price,
                   c.price, c.price_city, c.wreck, c.repairs_done, c.body_work, c.plate, c.plate_add,
                   CASE WHEN sl.id IS NULL THEN 0 ELSE 1 END AS is_listed,
                   sl.price AS listing_price, pa.price AS hands_price
            FROM cars c
            LEFT JOIN sale_listings sl ON sl.car_id=c.id AND sl.active=1
            LEFT JOIN p2p_ads pa ON pa.car_id=c.id AND pa.seller_id=c.owner_id
            WHERE c.owner_id=%s AND c.status IN ('owned', 'listed', 'parked')
            ORDER BY c.id DESC
        """, (pid,)).fetchall()

        cars, parked = [], 0
        garage = [dict(car) for car in garage]
        plates_routes.settle_cars(conn, pid, garage)       # только что купленной машине — записать её номер

        for car in garage:
            if car["status"] == "parked":          # выиграл на торгах, а гараж полный: ждёт на стоянке
                parked += 1
                continue
            item = dict(car)
            item.update(own_worth(item))
            item["plate"] = plates_routes.car_plate_view(item)
            for secret in ("price", "price_city", "wreck", "repairs_done", "body_work", "plate_add"):
                item.pop(secret)
            # Игрок осматривал машину перед покупкой, поэтому знает дефекты.
            hidden = item.pop("hidden_defects")
            known = item.pop("known_defects")
            item["defects"] = parse_defects(known if known is not None else hidden)
            item["on_tow"] = not car_arrived(item)
            item["arrive_label"] = game_label(parse_datetime(item["arrive_at"])) if item["on_tow"] else None
            item["arrive_at"] = item["arrive_at"].isoformat() if item["arrive_at"] else None
            cars.append(item)

        profit, deals = profit_totals(conn, pid)
        rep = reviews.player_rating(conn, pid)
        tasks_now = progress.tasks_state(conn, pid, int(player["level"] or 1), empire_extra)

        return {
            "rating": rep["rating"],
            "rating_count": rep["count"],
            "balance": player["balance"],
            "level": player["level"],
            "xp": player["xp"],
            "next_level_xp": progress.xp_to_next(int(player["level"] or 1)),
            "level_title": progress.level_title(int(player["level"] or 1)),
            "levelups": json.loads(player.get("levelup_queue") or "[]"),
            **{k: v for k, v in tasks_now.items() if k in ("ready", "ach_ready")},
            "tasks_ready": tasks_now["ready"],
            "newbie_sales": max(0, NEWBIE_SALES - deals),      # сколько ещё продаж помогаем новичку
            "limits": {
                "price_cap": progress.price_cap(int(player["level"] or 1)),
                "garage_slots": slots_for(conn, pid),
                "feature_level": feature_level(conn, pid),
                "workshop": progress.WORKSHOP_LEVEL, "storage": progress.STORAGE_LEVEL,
                "tools": progress.TOOL_LEVEL, "parts": progress.PART_LEVEL,
            },
            "nickname": player.get("nickname"),
            "total_profit": profit,
            "deals": deals,
            "rev": rev,
            **game_clock_info(),
            "world": world_brief(conn, pid),
            "auction": auction_brief(conn, pid),
            "empire": empire_info,
            "bell": torgi.bell_view(conn, pid),
            "parked": parked,
            "garage": cars
        }


# ---------------------------------------------------------
# MARKET
# ---------------------------------------------------------

PUBLIC_CAR_FIELDS = """
    id, id AS car_id, name, year, mileage, condition,
    price, description, seller_name, seller_id, status,
    brand, model, body, gearbox, color, color_hex, city, owners, photos,
    tag, views, listed_at, wreck, exchange, market_price, plate, legend
"""

def market_car_json(row):
    item = dict(row)
    if not item.get("brand"):
        parts = str(item.get("name") or "").split(" ", 1)
        item["brand"] = parts[0]
        item["model"] = parts[1] if len(parts) > 1 else ""
    if item.get("listed_at") is not None and hasattr(item["listed_at"], "isoformat"):
        item["listed_at"] = item["listed_at"].isoformat()
    if "market_price" in item:
        item["avg"] = market_avg(item)
        item.pop("market_price")
    if "wreck" in item:
        item["wreck"] = wreck_public(parse_wreck(item["wreck"]))
    if "plate" in item:
        item["plate"] = plates_routes.car_plate(item)
        item.pop("legend", None)
    return item


# ---------------------------------------------------------
# СВОЙ РЫНОК У КАЖДОГО
# Объявление общее, но если игрок его купил — у остальных оно остаётся:
# под них ставим копию, а купившему эту копию не показываем (hidden_from).
# ---------------------------------------------------------
_CAR_COLS = None


def fork_listing(conn, pid, car_id):
    """Перед тем как игрок забирает машину с рынка: остальным оставляем такое же объявление."""
    global _CAR_COLS
    if _CAR_COLS is None:
        _CAR_COLS = [r["column_name"] for r in conn.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name='cars' AND column_name<>'id'").fetchall()]
    cols = ", ".join(_CAR_COLS)
    src = ", ".join("array_append(COALESCE(hidden_from, ARRAY[]::bigint[]), %s::bigint)" if c == "hidden_from" else c for c in _CAR_COLS)
    new = conn.execute(f"INSERT INTO cars ({cols}) SELECT {src} FROM cars WHERE id=%s RETURNING id",
                       (pid, car_id)).fetchone()["id"]
    # Торг, осмотры, переписка, избранное и отчёты других игроков переезжают на их копию.
    move = "UPDATE {} SET car_id=%(new)s WHERE car_id=%(old)s AND player_id<>%(pid)s{} RETURNING player_id"
    for r in conn.execute(f"""
            WITH n AS ({move.format("car_negotiations", "")}), m AS ({move.format("chat_messages", "")}),
                 f AS ({move.format("favorites", "")}), r AS ({move.format("car_reports", "")}),
                 a AS ({move.format("appointments", " AND kind='buy'")})
            SELECT player_id FROM n UNION SELECT player_id FROM m UNION SELECT player_id FROM f
            UNION SELECT player_id FROM r UNION SELECT player_id FROM a
        """, {"new": new, "old": car_id, "pid": pid}).fetchall():
        conn.noted.add(int(r["player_id"]))          # у него запомнен осмотр старого объявления
    return new


@app.get("/api/listings")
def api_listings(
    request: Request,
    type: str = Query(default="selling"),
    v: int = Query(default=1),
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)
    params = dict(request.query_params)

    with db() as conn:
        if type == "buying":
            return purchase_requests(conn)
        if v < 2:
            return market.search(conn, {}, pid, limit=100)["items"]
        try:
            offset = max(0, int(params.get("offset") or 0))
            limit = min(60, max(1, int(params.get("limit") or 20)))
        except ValueError:
            offset, limit = 0, 20
        return market.search(conn, params, pid, params.get("sort") or "date", offset, limit, counts=params.get("counts") == "1")


@app.get("/api/market/meta")
def api_market_meta(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        counts = market.by_model(conn, pid)

    brands = []
    for brand in car_catalog.brands():
        models = [
            {"model": t["model"], "y1": t["y1"], "y2": t["y2"], "p1": t["p1"], "p2": t["p2"],
             "n": counts.get((brand, t["model"]), 0)}
            for t in car_catalog.CATALOG if t["brand"] == brand
        ]
        brands.append({"brand": brand, "n": sum(m["n"] for m in models), "models": models})

    return {"brands": brands, "total": sum(counts.values())}


@app.get("/api/market/car/{car_id}")
def api_market_car(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        ad = market.get(conn, car_id, pid)
        car = mine = None
        if ad:
            market.opened(car_id)
        else:
            # Своя машина (купленная или выставленная) — показываем объявление только для просмотра.
            car = conn.execute(f"SELECT {PUBLIC_CAR_FIELDS} FROM cars WHERE id=%s AND owner_id=%s", (car_id, pid)).fetchone()
            if not car:
                gone = conn.execute(f"SELECT {PUBLIC_CAR_FIELDS}, gone_reason FROM cars WHERE id=%s AND status IN ('gone', 'sold')",
                                    (car_id,)).fetchone()
                if not gone:
                    raise HTTPException(404, "Объявление снято с публикации — машину уже купили")
                item = {**market_car_json(gone), "views": market.ad_views(gone)}
                item["specs"] = car_specs.for_car(car_catalog.CATALOG, item.get("brand"), item.get("model"), item.get("gearbox"))
                item["gone_reason"] = gone.get("gone_reason") or "sold"
                item["similar"] = []
                item["seller"] = seller_summary(conn, item.get("seller_id"))
                return item
            mine = conn.execute("""
                SELECT price, views, created_at, ad_text FROM sale_listings WHERE car_id=%s AND player_id=%s AND active=1
            """, (car_id, pid)).fetchone() or {}

        item = ad.view() if ad else market_car_json(car)
        if mine is not None:
            item["mine"] = True
            item["listed"] = bool(mine)
            item.update(own_worth(conn.execute("SELECT * FROM cars WHERE id=%s", (car_id,)).fetchone()))
            if mine:
                item["price"] = int(mine["price"])
                item["views"] = int(mine["views"] or 0)
                if mine.get("ad_text") is not None:
                    item["description"] = mine["ad_text"]
            player = conn.execute("SELECT nickname FROM players WHERE id=%s", (pid,)).fetchone()
            item["seller_name"] = (player and player["nickname"]) or "Вы"
            item["seller_id"] = None
            item["me"] = reviews.player_rating(conn, pid)
        seg = next((k for k, (lo, hi) in car_catalog.SEGMENTS.items() if lo <= item["price"] < hi), None)
        lo, hi = car_catalog.SEGMENTS.get(seg, (0, 10**12))
        item["similar"] = market.similar(conn, item, pid, lo, hi)
        item["seller"] = seller_summary(conn, item.get("seller_id"))
        item["specs"] = car_specs.for_car(car_catalog.CATALOG, item.get("brand"), item.get("model"), item.get("gearbox"))
        item["report_price"] = REPORT_PRICE
        item["report_bought"] = car_id in remember(conn, _reports, pid, lambda: {r["car_id"] for r in conn.execute(
            "SELECT car_id FROM car_reports WHERE player_id=%s", (pid,)).fetchall()})
        return item


_reports = live.personal(900)          # игрок → машины, на которые он купил отчёт


# ---------------- Автоистория: платный отчёт по VIN ----------------
REPORT_PRICE = 5000
_MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"]
_ORGS = ["ООО «Городское такси»", "ООО «Максимум Трансфер»", "ИП Гасанов А. Р.", "ООО «Сити Драйв»", "ООО «Таксопарк №1»"]
_SHARE = ["Делимобиль", "СитиДрайв", "Яндекс Драйв", "BelkaCar"]
_SIDES = [("передняя левая часть", ["Крыло переднее левое", "Фара левая"]), ("передняя правая часть", ["Крыло переднее правое", "Бампер передний"]),
          ("задняя часть", ["Бампер задний", "Крышка багажника"]), ("левый бок", ["Дверь передняя левая", "Дверь задняя левая"]),
          ("правый бок", ["Дверь задняя правая", "Крыло заднее правое"])]


def _rdate(d):
    return f"{d.day} {_MONTHS[d.month - 1]} {d.year}"


def build_report(car):
    """Отчёт по истории машины. Всё выводится из настоящих скрытых фактов машины —
    скрутка, ДТП, битьё, — плюс правдоподобная история вокруг (владельцы, продажи, ТО)."""
    rng = random.Random(f"report:{car['id']}")
    now_ = game_now()
    defects = parse_defects(car.get("hidden_defects"))
    wreck = parse_wreck(car.get("wreck"))
    year = int(car.get("year") or now_.year - 8)
    odo = int(car.get("mileage") or 0)
    rolled = "Скручен пробег" in defects
    true_km = scan_report(car)["ecu_mileage"] if rolled else odo
    start = datetime(year, rng.randint(2, 11), rng.randint(1, 27), tzinfo=now_.tzinfo)
    span_days = max(200, (now_ - start).days)
    at = lambda f: start + timedelta(days=int(span_days * f))
    km_at = lambda f: int(round(true_km * f / 100) * 100)
    price_now = car_base({**car, "price": car.get("market_price") or car.get("price")})
    price_at = lambda f: round_price(price_now * (1.09 ** ((1 - f) * span_days / 365)), 5000)
    issues = []

    # владельцы и продажи
    owners = max(1, int(car.get("owners") or 1))
    cuts = sorted(rng.uniform(.12, .92) for _ in range(owners - 1))
    marks = [0.0] + cuts + [1.0]
    owner_rows, sales = [], []
    for i in range(owners):
        legal = i == 0 and rng.random() < .25
        owner_rows.append({"n": i + 1, "who": "Юридическое лицо" if legal else "Частное лицо",
                           "from": _rdate(at(marks[i])), "to": "по н. в." if i == owners - 1 else _rdate(at(marks[i + 1])),
                           "years": round((marks[i + 1] - marks[i]) * span_days / 365, 1)})
    for f in cuts:
        sales.append({"date": _rdate(at(f - .01)), "price": price_at(f), "km": km_at(f - .01), "photos": rng.randint(5, 18)})

    # пробег: ТО, техосмотры, продажи
    pts = sorted({round(rng.uniform(.05, .97), 3) for _ in range(min(9, 3 + span_days // 400))} | {round(f - .01, 3) for f in cuts})
    mileage = [{"date": _rdate(at(f)), "km": km_at(f), "src": rng.choice(["Техосмотр", "Дилерское ТО", "Сервис", "Страховая"])} for f in pts]
    for m, f in zip(mileage, pts):
        if f in [round(c - .01, 3) for c in cuts]:
            m["src"] = "Объявление о продаже"
    if rolled:
        last = max(mileage, key=lambda m: m["km"])
        sp = lambda n: f"{n:,}".replace(",", " ")
        issues.append(f"Пробег скручен: {last['date']} было {sp(last['km'])} км, а в объявлении {sp(odo)} км")
    mileage.append({"date": "сейчас", "km": odo, "src": "Объявление", "bad": rolled})

    # ДТП
    crashes = []
    if "Крашеное крыло после ДТП" in defects:
        side, parts = rng.choice(_SIDES)
        crashes.append({"date": _rdate(at(rng.uniform(.3, .9))), "type": "Столкновение", "where": side, "parts": parts,
                        "cost": round_price(rng.uniform(45_000, 160_000), 1000), "gibdd": False,
                        "note": "В ГИБДД не оформлялось — найдено по расчёту ремонта страховой"})
    if "Битая фара" in defects:
        crashes.append({"date": _rdate(at(rng.uniform(.6, .97))), "type": "Наезд на препятствие", "where": "передняя часть",
                        "parts": ["Фара", "Бампер передний"], "cost": round_price(rng.uniform(18_000, 60_000), 1000), "gibdd": True, "note": ""})
    if wreck:
        crashes.append({"date": _rdate(now_ - timedelta(days=rng.randint(25, 70))), "type": "Столкновение", "where": wreck["title"],
                        "parts": [PARTS[p["part"]]["title"] for p in wreck["parts"]],
                        "cost": round_price(wreck_public(wreck)["parts_cost"] * rng.uniform(1.6, 2.4), 1000),
                        "gibdd": True, "note": "Оформлено в ГИБДД"})
    if crashes:
        issues.append(f"ДТП: {len(crashes)}" + (" — одно не оформлялось в ГИБДД" if any(not c["gibdd"] for c in crashes) else ""))

    # аварийные аукционы
    auctions = []
    if wreck:
        auctions.append({"date": _rdate(now_ - timedelta(days=rng.randint(8, 24))), "lot": f"№{rng.randint(100000, 999999)}",
                         "price": round_price(int(car.get("price") or 0) * rng.uniform(.7, .9), 5000), "site": "Аварийный аукцион страховой"})
        issues.append("Продавалась на аварийном аукционе")

    # такси и каршеринг — по тому, как машину гоняли
    per_year = true_km / max(1, span_days / 365)
    taxi = []
    if (per_year > 32_000 and rng.random() < .6) or rng.random() < .05:
        f0 = rng.uniform(.1, .6)
        taxi.append({"kind": "Такси", "org": rng.choice(_ORGS), "from": _rdate(at(f0)), "to": _rdate(at(min(.98, f0 + rng.uniform(.15, .35))))})
    elif per_year > 25_000 and price_now < 2_500_000 and rng.random() < .15:
        f0 = rng.uniform(.2, .7)
        taxi.append({"kind": "Каршеринг", "org": rng.choice(_SHARE), "from": _rdate(at(f0)), "to": _rdate(at(min(.98, f0 + .2)))})
    if taxi:
        issues.append(f"Работала в {'такси' if taxi[0]['kind'] == 'Такси' else 'каршеринге'}")

    # юридические риски: сейчас ограничений нет, но история бывает
    legal = []
    if rng.random() < .18:
        f0 = rng.uniform(.1, .7)
        legal.append({"type": "Залог", "text": f"Была в залоге у банка с {_rdate(at(f0))} по {_rdate(at(f0 + .12))} — снят"})
    if rng.random() < .1:
        legal.append({"type": "Ограничение", "text": f"Запрет на рег. действия (приставы) {_rdate(at(rng.uniform(.2, .8)))} — снят"})

    # сервис
    service = [{"date": _rdate(at(f)), "km": km_at(f), "work": rng.choice(["ТО: масло и фильтры", "Замена тормозных колодок",
                "Замена ремня ГРМ", "Диагностика подвески", "Замена свечей", "Развал-схождение"])}
               for f in sorted(rng.uniform(.05, .95) for _ in range(rng.randint(2, 5)))]
    if "Проблемы с коробкой передач" in defects:
        service.append({"date": _rdate(at(.96)), "km": km_at(.96), "work": "Диагностика АКПП: пинки при переключении", "bad": True})
    if "Горит Check Engine" in defects:
        service.append({"date": _rdate(at(.93)), "km": km_at(.93), "work": "Компьютерная диагностика двигателя: ошибки", "bad": True})

    vr = random.Random(f"vin:{car['id']}")
    vin = "".join(vr.choice("ABCDEFGHJKLMNPRSTUVWXYZ0123456789") for _ in range(17))
    return {"vin": vin[:11] + "******", "car": car.get("name"), "year": year, "issues": issues,
            "owners": owner_rows, "sales": sales, "mileage": mileage, "rolled": rolled, "crashes": crashes,
            "auctions": auctions, "taxi": taxi, "legal": legal, "service": service,
            "registration": _rdate(start), "checked": _rdate(now_)}


def _report_car(conn, pid, car_id):
    car = conn.execute("""SELECT id, name, year, mileage, price, market_price, owners, hidden_defects, wreck, status, owner_id
                          FROM cars WHERE id=%s""", (car_id,)).fetchone()
    if not car or (car["owner_id"] not in (None, pid)):
        raise HTTPException(404, "Объявление не найдено")
    return dict(car)


@app.get("/api/report/{car_id}")
def api_report(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        if not conn.execute("SELECT 1 FROM car_reports WHERE player_id=%s AND car_id=%s", (pid, car_id)).fetchone():
            raise HTTPException(402, "Отчёт ещё не куплен")
        return build_report(_report_car(conn, pid, car_id))


@app.post("/api/report/{car_id}")
def api_report_buy(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        car = _report_car(conn, pid, car_id)
        if not conn.execute("SELECT 1 FROM car_reports WHERE player_id=%s AND car_id=%s", (pid, car_id)).fetchone():
            charge(conn, pid, REPORT_PRICE, f"Отчёт об истории: {car['name']}")
            conn.execute("INSERT INTO car_reports (player_id, car_id) VALUES (%s, %s) ON CONFLICT DO NOTHING", (pid, car_id))
        balance = balance_of(conn, pid)
        return {**build_report(car), "balance": balance}


_sellers = live.Keep(300, 2000)       # продавец → он сам и последние отзывы: меняются только от отзывов


def seller_summary(conn, seller_id):
    if not seller_id:
        return None

    def load():
        return (conn.execute("SELECT * FROM sellers WHERE id=%s", (seller_id,)).fetchone(),
                conn.execute("""
                    SELECT author_name, stars, text, deal, tags FROM reviews
                    WHERE target_kind='seller' AND target_id=%s ORDER BY id DESC LIMIT 2
                """, (seller_id,)).fetchall())

    s, real = remember(conn, _sellers, seller_id, load)
    if not s:
        return None
    listings = market.by_seller(conn).get(seller_id, 0)
    last = [r for r in reviews.generated_reviews(s, 2)]
    preview = [{"author": r["author_name"], "stars": r["stars"], "text": r["text"], "deal": r["deal"],
                "tags": json.loads(r["tags"] or "[]"), "days_ago": 0} for r in real] + last
    return {
        "id": s["id"], "name": s["name"], "rating": round(float(s["rating"]), 1),
        "reviews": int(s["reviews"]), "listings": int(listings),
        "badge": reviews.badge(float(s["rating"]), int(s["reviews"])),
        "since_days": int(s["since_days"]), "preview": preview[:2], "kind": s.get("kind") or "seller",
    }


@app.get("/api/seller/{seller_id}")
def api_seller(seller_id: int, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        s = conn.execute("SELECT * FROM sellers WHERE id=%s", (seller_id,)).fetchone()
        if not s:
            raise HTTPException(404, "Продавец не найден")
        summary = seller_summary(conn, seller_id)
        cars = [a.view() for a in market.ordered(conn) if a.seller == seller_id and pid not in a.hidden][:12]
        real = conn.execute("""
            SELECT author_name, author_player, stars, text, deal, tags, created_at FROM reviews
            WHERE target_kind='seller' AND target_id=%s ORDER BY id DESC LIMIT 20
        """, (seller_id,)).fetchall()
        items = [{"author": r["author_name"], "stars": r["stars"], "text": r["text"], "deal": r["deal"],
                  "tags": json.loads(r["tags"] or "[]"), "days_ago": 0, "mine": r["author_player"] == pid}
                 for r in real]
        items += reviews.generated_reviews(s, 8)
        tags = json.loads(s["tags"] or "{}")
        return {
            **summary,
            "distribution": reviews.distribution(float(s["rating"]), int(s["reviews"]), s["id"]),
            "tags": sorted(tags.items(), key=lambda kv: -kv[1])[:6],
            "cars": cars,
            "items": items,
        }


class SellerReviewInput(BaseModel):
    car_id: int
    stars: int
    tags: list[str] = []
    text: str = ""


@app.post("/api/seller/review")
def api_seller_review(data: SellerReviewInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    stars = max(1, min(5, int(data.stars)))
    allowed = set(reviews.POS_TAGS + reviews.NEG_TAGS)
    tags = [t for t in data.tags if t in allowed][:5]
    text = data.text.strip()[:500]
    with db() as conn:
        car = conn.execute("SELECT id, name, seller_id FROM cars WHERE id=%s", (data.car_id,)).fetchone()
        bought = conn.execute("""
            SELECT 1 FROM transactions WHERE player_id=%s AND car_id=%s AND kind='buy' LIMIT 1
        """, (pid, data.car_id)).fetchone()
        if not car or not car["seller_id"] or not bought:
            raise HTTPException(400, "Отзыв можно оставить только после покупки")
        done = conn.execute("""
            SELECT 1 FROM reviews WHERE target_kind='seller' AND author_player=%s AND car_id=%s
        """, (pid, data.car_id)).fetchone()
        if done:
            raise HTTPException(400, "Ты уже оставил отзыв об этой сделке")
        player = conn.execute("SELECT nickname FROM players WHERE id=%s", (pid,)).fetchone()
        conn.execute("""
            INSERT INTO reviews (target_kind, target_id, author_name, author_player, role, stars, tags, text, deal, car_id)
            VALUES ('seller', %s, %s, %s, 'buyer', %s, %s, %s, %s, %s)
        """, (car["seller_id"], (player and player["nickname"]) or "Перекуп", pid, stars,
              json.dumps(tags, ensure_ascii=False), text, f"Купил {car['name']}", data.car_id))
        reviews.apply_review(conn, car["seller_id"], stars, tags)
        conn.after.append(lambda: _sellers.drop(car["seller_id"]))
        return {"ok": True, "message": "Спасибо! Отзыв опубликован"}


@app.get("/api/reputation")
def api_reputation(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        reviews.deliver(conn, pid, add_notification)
        r = reviews.player_rating(conn, pid)
        rows = conn.execute("""
            SELECT author_name, role, stars, tags, text, deal, visible_at FROM reviews
            WHERE target_kind='player' AND target_id=%s AND visible_at <= NOW()
            ORDER BY visible_at DESC LIMIT 40
        """, (pid,)).fetchall()
        return {
            **r,
            "badge": reviews.badge(r["rating"] or 0, r["count"]),
            "effect": reviews.effect_text(r["effective"]),
            "tags": list(reviews.tags_count(rows).items())[:6],
            "items": [{"author": x["author_name"], "role": x["role"], "stars": x["stars"],
                       "tags": json.loads(x["tags"] or "[]"), "text": x["text"], "deal": x["deal"],
                       "at": x["visible_at"].isoformat()} for x in rows],
        }


# ---------------------------------------------------------
# FAVORITES
# ---------------------------------------------------------

@app.get("/api/favorites")
def api_favorites(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        cars = conn.execute("""
            SELECT c.id, c.name, c.year, c.mileage, c.condition,
                   c.price, c.description, c.seller_name, c.status,
                   c.brand, c.model, c.body, c.gearbox, c.color, c.color_hex,
                   c.city, c.photos, c.tag, c.listed_at, c.views, c.market_price, c.wreck,
                   c.owner_id, c.gone_reason, f.created_at AS favorite_at
            FROM favorites f
            JOIN cars c ON c.id=f.car_id
            WHERE f.player_id=%s
            ORDER BY f.id DESC
        """, (pid,)).fetchall()

        result = []

        for car in cars:
            item = {**market_car_json(car), "views": market.ad_views(car)}
            item["available"] = item["status"] == "market" and item.pop("owner_id") is None
            result.append(item)

        return result


@app.post("/api/favorites/toggle")
def api_favorite_toggle(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db(quiet=True) as conn:
        if not get_car(conn, data.car_id):
            raise HTTPException(404, "Машина не найдена")

        deleted = conn.execute("""
            DELETE FROM favorites WHERE player_id=%s AND car_id=%s
            RETURNING id
        """, (pid, data.car_id)).fetchone()

        if deleted:
            return {"ok": True, "added": False}

        conn.execute("""
            INSERT INTO favorites (player_id, car_id, created_at)
            VALUES (%s, %s, %s)
            ON CONFLICT (player_id, car_id) DO NOTHING
        """, (pid, data.car_id, now()))

        return {"ok": True, "added": True}


# ---------------------------------------------------------
# PLAYER LISTINGS
# ---------------------------------------------------------

@app.get("/api/my-listings")
def api_my_listings(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        listings = conn.execute("""
            SELECT sl.id, sl.id AS listing_id, sl.car_id,
                   sl.price, sl.created_at, sl.views, sl.favorites,
                   c.name, c.year, c.mileage, c.condition, COALESCE(sl.ad_text, '') AS description, sl.ad_custom,
                   c.purchase_price, c.body, c.color_hex, sl.disclosed, c.known_defects, c.hidden_defects,
                   c.price AS car_price, c.city, c.price_city, c.wreck, c.repairs_done, c.body_work,
                   c.plate, c.plate_add, c.brand, c.model, c.legend,
                   (SELECT COUNT(*) FROM buyer_chats bc
                    WHERE bc.listing_id=sl.id) AS contacts
            FROM sale_listings sl
            JOIN cars c ON c.id=sl.car_id
            WHERE sl.player_id=%s AND sl.active=1
            ORDER BY sl.id DESC
        """, (pid,)).fetchall()

        out = []
        for item in listings:
            item = dict(item)
            item["car_defects"] = car_known_defects(item)
            item["disclosed"] = parse_defects(item["disclosed"])
            item.update(own_worth({**item, "id": item["car_id"], "price": item["car_price"]}))
            item["plate"] = plates_routes.car_plate_view({**item, "id": item["car_id"]})
            for secret in ("hidden_defects", "known_defects", "car_price", "price_city", "wreck", "repairs_done", "body_work", "plate_add", "legend"):
                item.pop(secret, None)
            out.append(item)
        return out


# Потолок цены в объявлении — только от лишних нулей. Самые дорогие машины с ремонтом и номером стоят полтора-два миллиарда.
ASK_MAX = 100_000_000_000


def check_ask(price):
    if price <= 0:
        raise HTTPException(400, "Укажи корректную цену")
    if price > ASK_MAX:
        raise HTTPException(400, "Слишком много нулей: цена не больше 100 млрд ₽")


@app.post("/api/listings/create")
def api_listing_create(
    data: ListingInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    check_ask(data.price)

    with db() as conn:
        car = get_car(conn, data.car_id, lock=True)

        if not car or car["owner_id"] != pid:
            raise HTTPException(403, "Это не твой автомобиль")

        if car["status"] not in ("owned", "listed"):
            raise HTTPException(400, "Этот автомобиль нельзя выставить")
        if car.get("legend"):
            raise HTTPException(400, "🏛️ Это легенда из твоего музея — её нельзя продать. Можно сделать личной машиной")
        if car.get("quest"):
            raise HTTPException(400, "🏚️ Эта машина готовится в музей: почини её и выставь там. Продать нельзя")
        if not car_arrived(car):
            raise HTTPException(400, "Машина ещё едет на эвакуаторе — выставишь, когда приедет")
        _, trip = resolve_travel(conn, pid)
        if trip and trip.get("car_id") == car["id"]:
            raise HTTPException(400, "Ты сейчас едешь на этой машине — выставишь после приезда")

        existing = conn.execute("""
            SELECT id FROM sale_listings
            WHERE car_id=%s AND player_id=%s AND active=1
        """, (data.car_id, pid)).fetchone()

        marks = clean_defect_marks(data.disclosed) if data.disclosed is not None else None
        custom = clean_ad_text(data.description)
        text = custom or listing_auto_text(car, marks or [])
        if existing:
            conn.execute(
                "UPDATE sale_listings SET price=%s, disclosed=COALESCE(%s, disclosed), ad_text=%s, ad_custom=%s WHERE id=%s",
                (data.price, json.dumps(marks, ensure_ascii=False) if marks is not None else None, text, 1 if custom else 0, existing["id"])
            )
            listing_id = existing["id"]

        else:
            listing_id = conn.execute("""
                INSERT INTO sale_listings
                (player_id, car_id, price, created_at, views, favorites, active, disclosed, ad_text, ad_custom)
                VALUES (%s, %s, %s, %s, 0, 0, 1, %s, %s, %s)
                RETURNING id
            """, (pid, data.car_id, data.price, now(), json.dumps(marks or [], ensure_ascii=False), text, 1 if custom else 0)).fetchone()["id"]
            progress.track(conn, pid, "list")
        if marks:
            spread_disclosed(conn, listing_id, marks, car["hidden_defects"])

        conn.execute("UPDATE cars SET status='listed' WHERE id=%s", (data.car_id,))
        conn.after.append(lambda: sales_soon(pid))

        return {"ok": True, "listing_id": listing_id}


@app.post("/api/listings/defects")
def api_listing_defects(data: DefectsInput, x_telegram_init_data: str | None = Header(default=None)):
    """Отметить косяки в уже опубликованном объявлении."""
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        row = conn.execute("""
            SELECT sl.id, sl.ad_custom, c.id AS car_id, c.hidden_defects, c.known_defects, c.body_work
            FROM sale_listings sl JOIN cars c ON c.id=sl.car_id
            WHERE sl.car_id=%s AND sl.player_id=%s AND sl.active=1
        """, (data.car_id, pid)).fetchone()
        if not row:
            raise HTTPException(404, "Объявление не найдено")
        marks = clean_defect_marks(data.defects)
        conn.execute("UPDATE sale_listings SET disclosed=%s WHERE id=%s", (json.dumps(marks, ensure_ascii=False), row["id"]))
        if not row["ad_custom"]:
            conn.execute("UPDATE sale_listings SET ad_text=%s WHERE id=%s", (listing_auto_text(dict(row), marks), row["id"]))
        spread_disclosed(conn, row["id"], marks, row["hidden_defects"])
        return {"ok": True, "disclosed": marks}


@app.post("/api/listings/edit")
def api_listing_edit(data: ListingEditInput, x_telegram_init_data: str | None = Header(default=None)):
    """Редактор объявления: цена и текст. Пустой текст — вернуть автоматический."""
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        row = conn.execute("""
            SELECT sl.id, sl.price, sl.disclosed, c.id AS car_id, c.hidden_defects, c.known_defects, c.body_work
            FROM sale_listings sl JOIN cars c ON c.id=sl.car_id
            WHERE sl.car_id=%s AND sl.player_id=%s AND sl.active=1
        """, (data.car_id, pid)).fetchone()
        if not row:
            raise HTTPException(404, "Объявление не найдено")
        price = row["price"]
        if data.price is not None:
            check_ask(data.price)
            price = data.price
        upd = {"price": price}
        if data.description is not None:
            custom = clean_ad_text(data.description)
            upd["ad_text"] = custom or listing_auto_text(dict(row), parse_defects(row["disclosed"]))
            upd["ad_custom"] = 1 if custom else 0
        sets = ", ".join(f"{k}=%s" for k in upd)
        conn.execute(f"UPDATE sale_listings SET {sets} WHERE id=%s", (*upd.values(), row["id"]))
        if price != row["price"]:
            conn.execute("""
                INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
                SELECT id, 'system', %s, %s FROM buyer_chats WHERE listing_id=%s AND status='active'
            """, (f"✏️ Продавец изменил цену: {price:,} ₽".replace(",", " "), now(), row["id"]))
        return {"ok": True, "price": price, "description": upd.get("ad_text")}


@app.post("/api/listings/remove")
def api_listing_remove(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        listing = conn.execute("""
            SELECT * FROM sale_listings
            WHERE car_id=%s AND player_id=%s AND active=1
        """, (data.car_id, pid)).fetchone()

        if not listing:
            raise HTTPException(404, "Объявление не найдено")

        conn.execute("UPDATE sale_listings SET active=0 WHERE id=%s", (listing["id"],))

        # Покупатели по снятому объявлению больше не пишут.
        conn.execute("""
            UPDATE buyer_chats SET status='closed', pending_offer=NULL
            WHERE listing_id=%s AND status='active'
        """, (listing["id"],))

        conn.execute(
            "UPDATE cars SET status='owned' WHERE id=%s AND owner_id=%s",
            (data.car_id, pid)
        )

        return {"ok": True}


# ---------------------------------------------------------
# BUYER CHATS
# ---------------------------------------------------------

@app.post("/api/buyer-chat/open")
def api_buyer_chat_open(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    # data.car_id здесь — это id объявления.
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        listing = get_listing(conn, data.car_id, pid)

        if not listing:
            raise HTTPException(404, "Твоё объявление не найдено")

        chats = conn.execute("""
            SELECT id, buyer_name, budget, offer, inspected,
                   status, buyer_accepted
            FROM buyer_chats
            WHERE listing_id=%s AND player_id=%s
            ORDER BY id DESC
        """, (listing["id"], pid)).fetchall()

        return {
            "listing": dict(listing),
            "chats": [dict(chat) for chat in chats]
        }


@app.get("/api/messages")
def api_messages(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        chats = conn.execute("""
            SELECT
                bc.id AS chat_id, bc.id, bc.listing_id, bc.buyer_name,
                bc.budget, bc.offer, bc.inspected, bc.status,
                bc.buyer_accepted, bc.inspection_result,
                sl.car_id, c.name AS car_name, c.body, c.color_hex, c.brand, c.model,
                lm.message AS last_message,
                lm.sender AS last_sender,
                lm.created_at AS last_message_at,
                lm.id AS last_id,
                COALESCE(unread.unread_count, 0) AS unread_count
            FROM buyer_chats bc
            JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            LEFT JOIN LATERAL (
                SELECT message, sender, created_at, id
                FROM buyer_chat_messages
                WHERE chat_id=bc.id
                ORDER BY id DESC LIMIT 1
            ) lm ON TRUE
            LEFT JOIN LATERAL (
                SELECT COUNT(*) AS unread_count
                FROM buyer_chat_messages
                WHERE chat_id=bc.id AND sender='buyer'
                  AND id>bc.last_read_message_id
            ) unread ON TRUE
            WHERE bc.player_id=%s AND bc.hidden=0
        """, (pid,)).fetchall()

        result = []
        for chat in chats:
            item = dict(chat)
            item["kind"] = "sell"
            result.append(item)

        sellers = conn.execute("""
            SELECT
                n.car_id, n.current_price, n.inspected,
                c.name AS car_name, c.seller_name, c.status AS car_status, c.owner_id,
                c.body, c.color_hex, c.brand, c.model, c.price,
                lm.message AS last_message, lm.sender AS last_sender,
                lm.created_at AS last_message_at, lm.id AS last_id,
                (SELECT COUNT(*) FROM chat_messages m
                 WHERE m.player_id=n.player_id AND m.car_id=n.car_id
                   AND m.sender<>'player' AND m.id>n.last_read_message_id) AS unread_count
            FROM car_negotiations n
            JOIN cars c ON c.id=n.car_id
            JOIN LATERAL (
                SELECT message, sender, created_at, id FROM chat_messages
                WHERE player_id=n.player_id AND car_id=n.car_id
                ORDER BY id DESC LIMIT 1
            ) lm ON TRUE
            WHERE n.player_id=%s AND n.hidden=0
        """, (pid,)).fetchall()

        for row in sellers:
            item = dict(row)
            if item["car_status"] == "market" and item["owner_id"] is None:
                status = "active"
            elif item["owner_id"] == pid:
                status = "bought"
            else:
                status = "gone"
            item.pop("owner_id", None)
            item.update({
                "kind": "buy", "id": item["car_id"], "chat_id": item["car_id"],
                "status": status, "offer": item["current_price"],
            })
            result.append(item)

        def sort_key(item):
            value = parse_datetime(item.get("last_message_at"))
            return value.timestamp() if value else 0

        result.sort(key=sort_key, reverse=True)
        return result


class ChatDeleteInput(BaseModel):
    items: list[dict]


@app.post("/api/messages/delete")
def api_messages_delete(
    data: ChatDeleteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)
    deleted = 0

    with db(quiet=True) as conn:
        for item in data.items[:200]:
            kind = item.get("kind")
            try:
                item_id = int(item.get("id"))
            except (TypeError, ValueError):
                continue

            if kind == "sell":
                row = conn.execute("""
                    UPDATE buyer_chats
                    SET hidden=1,
                        status=CASE WHEN status='active' THEN 'closed' ELSE status END
                    WHERE id=%s AND player_id=%s RETURNING id
                """, (item_id, pid)).fetchone()
                if row:
                    conn.execute("""
                        UPDATE appointments SET status='cancelled'
                        WHERE player_id=%s AND kind='sell' AND chat_id=%s
                          AND status IN ('scheduled', 'arrived', 'inspecting')
                    """, (pid, item_id))
                    deleted += 1
            elif kind == "buy":
                row = conn.execute("""
                    UPDATE car_negotiations SET hidden=1
                    WHERE player_id=%s AND car_id=%s RETURNING id
                """, (pid, item_id)).fetchone()
                if row:
                    conn.execute(
                        "DELETE FROM chat_messages WHERE player_id=%s AND car_id=%s",
                        (pid, item_id)
                    )
                    conn.execute("""
                        UPDATE appointments SET status='cancelled'
                        WHERE player_id=%s AND kind='buy' AND car_id=%s
                          AND status IN ('scheduled', 'arrived', 'inspecting')
                    """, (pid, item_id))
                    deleted += 1

    return {"ok": True, "deleted": deleted}


@app.get("/api/buyer-chat/{chat_id}")
def api_buyer_chat_history(
    chat_id: int,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db(quiet=True) as conn:
        chat = conn.execute("""
            SELECT bc.id, bc.listing_id, bc.buyer_name, bc.budget, bc.offer,
                   bc.inspected, bc.status, bc.buyer_accepted, bc.person_id,
                   bc.inspection_result, c.name AS car_name, bc.disclosed, bc.agreed_price,
                   c.known_defects, c.hidden_defects
            FROM buyer_chats bc
            JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            WHERE bc.id=%s AND bc.player_id=%s
        """, (chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Диалог не найден")

        messages = conn.execute("""
            SELECT id, sender, message, created_at
            FROM buyer_chat_messages
            WHERE chat_id=%s ORDER BY id
        """, (chat_id,)).fetchall()

        last_id = max([m["id"] for m in messages if m["sender"] == "buyer"] or [0])

        conn.execute("""
            UPDATE buyer_chats SET last_read_message_id=%s
            WHERE id=%s AND player_id=%s
        """, (last_id, chat_id, pid))

        person = reviews.buyer_person(conn, {"id": chat_id, "person_id": chat.get("person_id"),
                                             "buyer_name": chat["buyer_name"]})
        chat = dict(chat)
        car_defects = car_known_defects(chat)
        chat["disclosed"] = parse_defects(chat["disclosed"])
        chat.pop("hidden_defects", None); chat.pop("known_defects", None)
        return {
            "chat": chat,
            "car_defects": car_defects,
            "messages": [dict(message) for message in messages],
            "appointment": active_appointment(conn, pid, "sell", chat_id),
            "person": seller_summary(conn, person["id"]),
            "car": dict(conn.execute("""
                SELECT c.id, c.name, c.year, c.mileage, c.body, c.color_hex, sl.price
                FROM buyer_chats bc JOIN sale_listings sl ON sl.id=bc.listing_id JOIN cars c ON c.id=sl.car_id
                WHERE bc.id=%s
            """, (chat_id,)).fetchone()),
        }


@app.post("/api/buyer-chat/{chat_id}/disclose")
def api_buyer_chat_disclose(chat_id: int, data: DefectsInput, x_telegram_init_data: str | None = Header(default=None)):
    """Игрок честно отмечает косяки — покупатель это запоминает, потом не будет «скрыл дефекты»."""
    pid = player_id_from_header(x_telegram_init_data)
    marks = clean_defect_marks(data.defects)
    if not marks:
        raise HTTPException(400, "Отметь хотя бы один косяк")
    with db() as conn:
        chat = get_active_buyer_chat(conn, pid, chat_id, lock=True)
        if not chat:
            raise HTTPException(404, "Покупатель уже ушёл")
        before = set(parse_defects(chat.get("disclosed")))
        new = [d for d in marks if d not in before]
        if not new:
            return {"ok": True, "disclosed": sorted(before)}
        real = set(new) & set(parse_defects(chat["hidden_defects"]))
        merged = sorted(before | real)
        conn.execute("UPDATE buyer_chats SET disclosed=%s WHERE id=%s", (json.dumps(merged, ensure_ascii=False), chat_id))
        said = "Скажу честно, есть косяки: " + ", ".join(lower_first(d) for d in new) + "."
        reply = random.choice([
            "Спасибо, что честно сказали. Учту, посмотрю на осмотре.",
            "Ценю честность. Это учту, но машина всё равно интересна.",
            "Хорошо, что предупредили заранее. На осмотре гляну.",
        ])
        for sender, text in (("player", said), ("system", "📝 Покупатель запомнил: " + ", ".join(lower_first(d) for d in new)),
                             ("buyer", reply)):
            conn.execute("INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at) VALUES (%s, %s, %s, %s)",
                         (chat_id, sender, text, now()))
        return {"ok": True, "disclosed": merged, "said": said, "reply": reply}


BUYER_INSTRUCTIONS = {
    "argument": "Продавец привёл убедительный довод. Признай это и подними своё предложение до ровно {offer} рублей.",
    "need_reason": "Продавец просит больше денег, но не объясняет, почему машина того стоит. Не повышай ({offer} рублей). "
                   "Спроси, чем машина лучше других, — пусть назовёт конкретику.",
    "rude": "Продавец нагрубил. Сделай замечание, попроси общаться нормально. Твоё предложение {offer} рублей.",
    "rude_down": "Продавец нагрубил, тебе неприятно. Холодно скажи, что теперь готов дать только {offer} рублей.",
    "apology": "Продавец извинился. Прими извинения. Твоё предложение {offer} рублей.",
    "leave_rude": "Продавец тебя оскорбил. Резко скажи, что с таким человеком дела иметь не будешь, и уходи. Сумм не называй.",
    "talk": "Продавец не назвал цену. Просто поддержи разговор, цену не меняй, своё предложение не повышай.",
    "accepted": "Ты СОГЛАСЕН купить за {offer} рублей. Прямо скажи, что согласен на {offer} ₽, и предложи встретиться для осмотра или оформления.",
    "counter": "Цена продавца для тебя высоковата. Предложи ровно {offer} рублей.",
    "over_budget": "Цена продавца выше твоего бюджета. Скажи, что столько у тебя нет, и предложи ровно {offer} рублей.",
    "final": "Ты больше не повышаешь цену. Скажи, что {offer} рублей — твоё последнее предложение.",
    "leave": "Тебе надоело торговаться. Вежливо попрощайся и скажи, что купишь другую машину.",
    "agreed_hold": "Вы с продавцом уже договорились на {offer} рублей, а он без новых причин просит больше. "
                   "Возмутись: напомни, что договорились на {offer} ₽, и твёрдо скажи, что больше не дашь.",
    "leave_deal": "Продавец снова пытается поднять цену после договорённости. Скажи, что так дела не делаются, "
                  "и уходи. Сумм не называй.",
    "check_low": "Продавец назвал подозрительно низкую цену — {low} рублей, хотя ты предлагал {offer}. "
                 "Переспроси, точно ли он имел в виду {low} ₽, — возможно, опечатался. Других сумм не называй.",
}


@app.post("/api/buyer-chat/{chat_id}")
def api_buyer_chat_send(
    chat_id: int,
    data: MessageInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)
    message = data.message.strip()[:1000]

    if not message:
        raise HTTPException(400, "Напиши сообщение")

    with busy(("buyer", chat_id)):
        # ---------- ШАГ 0: оцениваем сообщение (тон, доводы) ----------
        with db(quiet=True) as conn:
            pre = conn.execute("""
                SELECT bc.id, bc.character, bc.buyer_name, c.name AS car_name, c.year, c.mileage,
                       c.condition, c.hidden_defects, c.repairs_done, c.body_work, c.wreck, c.plate, c.plate_add
                FROM buyer_chats bc
                JOIN sale_listings sl ON sl.id=bc.listing_id
                JOIN cars c ON c.id=sl.car_id
                WHERE bc.id=%s AND bc.player_id=%s
            """, (chat_id, pid)).fetchone()
        if not pre:
            raise HTTPException(404, "Диалог закрыт: покупатель ушёл или машина продана")
        character = pre["character"] or haggle.pick_character(f"buyer:{chat_id}")
        valid = buyer_args(dict(pre))
        facts = (f"{pre['car_name']} {pre['year']} г., пробег {pre['mileage']} км, состояние {pre['condition']}. "
                 f"Заменено деталей: {len(parse_defects(pre['repairs_done']))}.")
        verdict = haggle.classify(ai_quick, message, "продавец (хочет, чтобы покупатель заплатил больше)",
                                  facts, valid, "заплатить больше / поднять цену")

        # ---------- ШАГ 1: решение сервера (быстрая транзакция) ----------
        with db(quiet=True) as conn:
            chat = conn.execute("""
                SELECT bc.*, sl.price, c.name AS car_name,
                       c.year, c.mileage, c.condition, COALESCE(sl.ad_text, c.description) AS description,
                       c.hidden_defects, c.repairs_done
                FROM buyer_chats bc
                JOIN sale_listings sl ON sl.id=bc.listing_id
                JOIN cars c ON c.id=sl.car_id
                WHERE bc.id=%s AND bc.player_id=%s
                  AND bc.status='active' AND sl.active=1
                FOR UPDATE OF bc
            """, (chat_id, pid)).fetchone()

            if not chat:
                raise HTTPException(404, "Диалог закрыт: покупатель ушёл или машина продана")

            conn.execute("""
                INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
                VALUES (%s, 'player', %s, %s)
            """, (chat_id, message, now()))

            # Игрок сам рассказал о дефектах (или соврал, что их нет) — покупатель это запомнит.
            said, lie = reviews.disclosure(message, parse_defects(chat["hidden_defects"]))
            before = set(parse_defects(chat.get("disclosed")))
            disclosed_now = [d for d in said if d not in before]
            if said or lie:
                known_now = sorted(before | set(said))
                conn.execute("UPDATE buyer_chats SET disclosed=%s, lied=GREATEST(lied, %s) WHERE id=%s",
                             (json.dumps(known_now, ensure_ascii=False), 1 if lie else 0, chat_id))
            if disclosed_now:
                conn.execute("""
                    INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
                    VALUES (%s, 'system', %s, %s)
                """, (chat_id, "📝 Покупатель запомнил: " + ", ".join(lower_first(d) for d in disclosed_now), now()))
            disclosed_list = sorted(before | set(said))

            decision, new_offer, upd = buyer_decide(message, verdict, dict(chat), character)
            conn.execute("UPDATE buyer_chats SET character=%s WHERE id=%s", (character, chat_id))
            status = save_buyer_turn(conn, chat_id, dict(chat), decision, new_offer, upd)
            low = upd.get("low_check") or None

            history = conn.execute("""
                SELECT sender, message FROM buyer_chat_messages
                WHERE chat_id=%s AND sender <> 'system' ORDER BY id
            """, (chat_id,)).fetchall()

        defects = parse_defects(chat["hidden_defects"]) if chat["inspected"] else []

        prompt = (
            f"Ты — {chat['buyer_name']}, покупатель автомобиля в игре «ПЕРЕКУП». "
            f"Машина: {chat['car_name']}, {chat['year']} год, пробег {chat['mileage']} км, "
            f"состояние: {chat['condition']}. "
            f"Описание продавца: {chat['description'] or 'нет'}. "
            + (f"На осмотре ты нашёл: {', '.join(defects)}. " if defects else "")
            + f"Цена в объявлении: {chat['price']} рублей. "
            + haggle.char(character)["style"] + haggle.gender_hint(chat["buyer_name"]) + " "
            + ("Ты сейчас раздражён этим продавцом. " if upd.get("mood", 0) < 0 else "")
            + (f"Продавец заранее честно предупредил о недостатках: {', '.join(lower_first(d) for d in disclosed_list)}. "
               if disclosed_list else "")
            + (f"Вы уже договорились о цене {chat['agreed_price']} рублей. " if chat.get("agreed_price") and decision != "accepted" else "")
            + BUYER_INSTRUCTIONS[decision].format(offer=new_offer, low=low or 0)
            + " Не называй других сумм. Время встречи сам не назначай и не предлагай: "
            "если речь об осмотре — попроси продавца назначить время осмотра в приложении. "
            "Веди себя как живой человек, "
            "не выдумывай факты о машине. Пиши по-русски, 1–3 коротких предложения."
        ) + nickname_hint(pid)

        fallback = buyer_fallback(decision, new_offer, low)

        # ---------- ШАГ 2: ответ ИИ (без открытой транзакции) ----------
        reply = get_ai_reply(
            prompt, history[:-1], message,
            ai_sender="buyer", fallback=fallback
        )

        # ИИ не должен называть суммы, о которых не договаривались.
        asked = offered_price(message, ref=new_offer)
        if reply_mentions_wrong_price(reply, [new_offer, chat["price"], low]) or claims_sold(reply):
            reply = fallback
        elif decision not in ("accepted", "agreed_hold", "leave_deal") and asked is not None and asked > new_offer \
                and claims_agreement(reply):
            reply = fallback          # игрок просит больше, решения согласиться не было

        # ---------- ШАГ 3: сохраняем ответ ----------
        with db(quiet=True) as conn:
            reply_id = conn.execute("""
                INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
                VALUES (%s, 'buyer', %s, %s)
                RETURNING id
            """, (chat_id, reply, now())).fetchone()["id"]

            # Игрок сейчас в чате — ответ сразу считается прочитанным.
            conn.execute(
                "UPDATE buyer_chats SET last_read_message_id=%s WHERE id=%s",
                (reply_id, chat_id)
            )

            chat_state = conn.execute(
                "SELECT inspected, buyer_accepted, status FROM buyer_chats WHERE id=%s",
                (chat_id,)
            ).fetchone()

    return {
        "reply": reply,
        "offer": new_offer,
        "disclosed_now": disclosed_now,
        "budget": int(chat["budget"]),
        "decision": decision,
        "accepted": bool(chat_state["buyer_accepted"]),
        "buyer_accepted": bool(chat_state["buyer_accepted"]),
        "inspected": bool(chat_state["inspected"]),
        "status": chat_state["status"],
    }


# ---------------------------------------------------------
# МАГАЗИН И ИНСТРУМЕНТЫ
# ---------------------------------------------------------

SHOP_ITEMS = {
    # Ручной инструмент: без трещотки и нужной головки деталь не поставить.
    "ratchet": {"title": "Трещотка 1/2″", "icon": "🔧", "price": 3_500, "group": "hand",
                "description": "Основа для всех головок. Без неё ни один болт не открутить."},
    "impact": {"title": "Пневмогайковёрт 1/2″", "icon": "🛠️", "price": 60_000, "group": "hand",
               "description": "Срывает и закручивает болт почти в три раза быстрее трещотки. Можно не отрывать палец: веди по болтам."},
    "s8": {"title": "Головка 8 мм", "icon": "🔩", "price": 500, "group": "socket", "size": 8, "description": "пороги"},
    "s10": {"title": "Головка 10 мм", "icon": "🔩", "price": 500, "group": "socket", "size": 10,
            "description": "крылья, бамперы, капот, фары, мотор"},
    "s13": {"title": "Головка 13 мм", "icon": "🔩", "price": 600, "group": "socket", "size": 13,
            "description": "петли дверей, коробка, дворники"},
    "s16": {"title": "Свечная головка 16 мм", "icon": "🔩", "price": 1_200, "group": "socket", "size": 16,
            "description": "свечи зажигания"},
    "s17": {"title": "Головка 17 мм", "icon": "🔩", "price": 700, "group": "socket", "size": 17,
            "description": "колёсные болты, суппорта"},
    "s19": {"title": "Головка 19 мм", "icon": "🔩", "price": 800, "group": "socket", "size": 19,
            "description": "рычаги, амортизаторы"},
    "jack": {"title": "Домкрат подкатной 2 т", "icon": "🛠️", "price": 12_000, "group": "lift",
             "description": "Поднять машину, чтобы снять колесо, тормоза, подвеску или залезть под днище."},
    "thickness": {
        "group": "diag",
        "title": "Толщиномер",
        "icon": "🧲",
        "price": 30_000,
        "description": "Показывает толщину краски на каждой детали кузова. "
                       "Сразу видно, где машину перекрашивали после ДТП.",
    },
    "us_bath": {
        "group": "restore",
        "title": "Ультразвуковая ванна",
        "icon": "🫧",
        "price": 24_000,
        "description": "Отмывает нагар, масло и ржавчину со снятых деталей. "
                       "Восстанавливает детали со склада б/у — их можно ставить снова.",
    },
    "scanner": {
        "group": "diag",
        "title": "Диагностический сканер",
        "icon": "🔌",
        "price": 45_000,
        "description": "Подключается к машине и считывает ошибки двигателя и коробки, "
                       "а ещё реальный пробег из блока управления.",
    },
    "multimeter": {
        "group": "diag",
        "title": "Мультиметр",
        "icon": "📟",
        "price": 4_500,
        "description": "Прозвонить электрику: аккумулятор, зарядка, масса, утечка тока, предохранители. "
                       "Показывает точную причину — не придётся менять детали наугад.",
    },
}

SHOP_ITEMS.update(bodywork.TOOLS)

# Какие проблемы без инструмента на осмотре не увидеть.
DEFECT_TOOL = {
    "Крашеное крыло после ДТП": "thickness",
    "Скручен пробег": "scanner",
}

PANELS = [
    ("fl_fender", "Переднее левое крыло"), ("hood", "Капот"), ("fr_fender", "Переднее правое крыло"),
    ("fl_door", "Передняя левая дверь"), ("roof", "Крыша"), ("fr_door", "Передняя правая дверь"),
    ("rl_door", "Задняя левая дверь"), ("trunk", "Багажник"), ("rr_door", "Задняя правая дверь"),
    ("rl_fender", "Заднее левое крыло"), ("rr_fender", "Заднее правое крыло"),
    ("fbumper", "Передний бампер"), ("rbumper", "Задний бампер"),
]

ERROR_CODES = {
    "Горит Check Engine": [
        ("P0171", "Бедная топливная смесь"),
        ("P0300", "Пропуски зажигания"),
        ("P0420", "Низкая эффективность катализатора"),
        ("P0128", "Двигатель не прогревается до рабочей температуры"),
    ],
    "Проблемы с коробкой передач": [
        ("P0700", "Неисправность системы управления коробкой"),
        ("P0730", "Неверное передаточное отношение"),
    ],
    "Подтекает масло из двигателя": [
        ("P0520", "Датчик давления масла: сигнал вне диапазона"),
    ],
}


# Что показывает сканер по каждому коду: блок, серьёзность, описание, ремонт.
ERROR_INFO = {
    "P0171": ("DME", "mid", "В цилиндры идёт слишком мало топлива или слишком много воздуха. Частая причина — трещины в патрубках, грязный расходомер или слабый бензонасос.",
              "8 000 – 25 000 ₽", "Плавают обороты, мотор хуже тянет"),
    "P0300": ("DME", "hi", "Блок управления видит, что цилиндры работают с перебоями. Обычно виноваты свечи, катушки или подсос воздуха. Мотор троит, особенно на холостых.",
              "45 000 – 70 000 ₽", "Если ездить долго — сгорит катализатор"),
    "P0420": ("DME", "mid", "Катализатор плохо чистит выхлоп: датчики кислорода до и после показывают почти одно и то же. Катализатор забит или выгорел.",
              "30 000 – 90 000 ₽", "Растёт расход, не пройдёт техосмотр"),
    "P0128": ("DME", "mid", "Мотор слишком долго греется до рабочей температуры. Почти всегда это заклинивший открытым термостат или датчик температуры.",
              "5 000 – 12 000 ₽", "Повышенный расход и износ мотора зимой"),
    "P0700": ("EGS", "hi", "Блок управления коробкой сообщил о неисправности. Это общий код: за ним прячутся проблемы с датчиками, клапанами или самой АКПП.",
              "40 000 – 150 000 ₽", "Коробка может уйти в аварийный режим"),
    "P0730": ("EGS", "hi", "Коробка включает передачу, но обороты на входе и выходе не сходятся. Похоже на износ фрикционов или проблемы с давлением масла в АКПП.",
              "90 000 – 180 000 ₽", "Коробка может уйти в аварийный режим"),
    "P0520": ("DME", "hi", "Датчик давления масла выдаёт сигнал вне нормы. Это может быть сам датчик, а может — реально низкое давление из-за течи или износа.",
              "6 000 – 60 000 ₽", "При низком давлении мотор может заклинить"),
}


def one_bath(conn):
    """Склад б/у один на все города, а ванна, купленная не дома, оставалась в мастерской того города: деньги списались,
    а на складе её «нет». Переносим на склад, а за лишние ванны возвращаем деньги (один раз)."""
    conn.execute("""INSERT INTO player_tools (player_id, tool, bought_at) SELECT DISTINCT player_id, tool, %s FROM player_equipment WHERE tool='us_bath'
                    ON CONFLICT (player_id, tool) DO NOTHING""", (now(),))
    lost = {r["player_id"] for r in conn.execute("DELETE FROM player_equipment WHERE tool='us_bath' RETURNING player_id").fetchall()}
    twice = {}
    if conn.execute("INSERT INTO app_settings (key, value) VALUES ('bath_refund', '1') ON CONFLICT DO NOTHING RETURNING key").fetchone():
        item = SHOP_ITEMS["us_bath"]
        twice = {r["player_id"]: int(r["back"]) for r in conn.execute("""
            SELECT player_id, -SUM(amount) + MIN(amount) AS back FROM transactions WHERE kind='shop' AND title=%s AND amount < 0
            GROUP BY player_id HAVING COUNT(*) > 1""", (item["title"],)).fetchall()}
    for pid in sorted(lost | set(twice)):
        back = twice.get(pid, 0)
        if back:
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (back, pid))
            log_transaction(conn, pid, "shop", "Возврат за лишнюю ультразвуковую ванну", back)
        touch(conn, pid)
        add_notification(conn, pid, "🫧 Ультразвуковая ванна теперь стоит на складе б/у и работает из любого города"
                                    + (f". За лишнюю вернули {money_text(back)} ₽" if back else ""))


def player_tools(conn, pid, city=None):
    """Инструмент игрока. Ручной и диагностика всегда с собой; оборудование — в мастерской своего города."""
    base = {row["tool"] for row in conn.execute(
        "SELECT tool FROM player_tools WHERE player_id=%s", (pid,)).fetchall()}
    if not city:
        return base
    home = player_row(conn, pid)["home_city"]
    if not home or city == home:
        return base
    portable = {t for t in base if SHOP_ITEMS.get(t, {}).get("group") in world.PORTABLE_GROUPS}
    there = {row["tool"] for row in conn.execute(
        "SELECT tool FROM player_equipment WHERE player_id=%s AND city=%s", (pid, city)).fetchall()}
    return portable | there


# Без сканера видно только горящую лампу, а что именно сломалось — нет.
ENGINE_DEFECTS = {"Горит Check Engine", "Проблемы с коробкой передач"}
UNKNOWN_CHECK = "Горит Check Engine — причина неизвестна"


def visible_defects(defects, tools):
    visible = [
        item for item in defects
        if DEFECT_TOOL.get(item) is None or DEFECT_TOOL[item] in tools
    ]

    if "scanner" not in tools and any(item in ENGINE_DEFECTS for item in visible):
        visible = [item for item in visible if item not in ENGINE_DEFECTS] + [UNKNOWN_CHECK]

    if electric.TOOL not in tools and any(item in electric.DEFECTS for item in visible):
        visible = [item for item in visible if item not in electric.DEFECTS] + [electric.UNKNOWN]

    return visible


def body_damage(car_id, defects):
    """Толщина краски по деталям и какая неисправность её испортила."""
    rng = random.Random(f"paint:{car_id}")
    values = {key: rng.randint(95, 145) for key, _ in PANELS}
    cause = {}

    # Все случайные числа тянем всегда в одном порядке — тогда после ремонта
    # одной детали остальные замеры не «перескакивают».
    fender = rng.choice(["fl_fender", "fr_fender", "rl_fender", "rr_fender"])
    fender_value = rng.randint(260, 420)
    door_roll = rng.random()
    door_value = rng.choice([rng.randint(190, 320), rng.randint(900, 1400)])
    hood_roll, hood_value = rng.random(), rng.randint(180, 280)
    bumper_roll, bumper_value = rng.random(), rng.randint(200, 340)

    def hit(panel, value, defect):
        values[panel] = value
        cause[panel] = defect

    if "Крашеное крыло после ДТП" in defects:
        hit(fender, fender_value, "Крашеное крыло после ДТП")
        # Часто красят и соседнюю дверь, а иногда там шпаклёвка.
        door = {"fl_fender": "fl_door", "fr_fender": "fr_door",
                "rl_fender": "rl_door", "rr_fender": "rr_door"}[fender]
        if door_roll < 0.6:
            hit(door, door_value, "Крашеное крыло после ДТП")

    if "Битая фара" in defects and hood_roll < 0.5:
        hit("hood", hood_value, "Битая фара")

    # После мелких ДТП бамперы часто перекрашены.
    if "Битая фара" in defects and bumper_roll < 0.6:
        hit("fbumper", bumper_value, "Битая фара")

    return values, cause


def paint_report(car):
    """Толщина краски по деталям. Одинаковая при каждом замере. Заменённые детали — родные."""
    rng = random.Random(f"paint:{car['id']}")
    base = {key: rng.randint(95, 145) for key, _ in PANELS}
    values, _ = body_damage(car["id"], parse_defects(car["hidden_defects"]))
    for job in repairs_done(car):
        if job.startswith("panel:") and job[6:] in values:
            values[job[6:]] = base[job[6:]]
    for key, value in bodywork.thickness(car).items():
        if key in values:
            values[key] = value

    def verdict(value):
        if value < 180:
            return "factory"
        if value < 500:
            return "repaint"
        return "putty"

    return [
        {"key": key, "title": title, "value": values[key], "state": verdict(values[key])}
        for key, title in PANELS
    ]


def scan_report(car):
    rng = random.Random(f"scan:{car['id']}")
    defects = parse_defects(car["hidden_defects"])
    errors = []

    for defect, codes in ERROR_CODES.items():
        if defect in defects:
            errors.extend(rng.sample(codes, min(len(codes), rng.randint(1, 2))))

    odometer = int(car["mileage"])
    ecu = odometer

    if "Скручен пробег" in defects:
        ecu = round_price(odometer * rng.uniform(1.35, 1.8), 1000)

    return {
        "errors": [
            {
                "code": code, "text": text,
                "module": ERROR_INFO.get(code, ("DME",))[0],
                "severity": ERROR_INFO.get(code, ("", "mid"))[1],
                "description": ERROR_INFO.get(code, ("", "", text))[2],
                "repair": ERROR_INFO.get(code, ("", "", "", "—"))[3],
                "risk": ERROR_INFO.get(code, ("", "", "", "", "—"))[4],
            }
            for code, text in errors
        ],
        "odometer": odometer,
        "ecu_mileage": ecu,
        "mileage_rolled": ecu > odometer,
    }


CAR_COLORS = [
    ("Серебристый", [0.72, 0.73, 0.75]), ("Чёрный", [0.07, 0.07, 0.08]), ("Белый", [0.92, 0.92, 0.9]),
    ("Тёмно-синий", [0.09, 0.15, 0.34]), ("Красный", [0.62, 0.07, 0.08]), ("Тёмно-зелёный", [0.09, 0.24, 0.15]),
    ("Графитовый", [0.27, 0.28, 0.3]), ("Бежевый", [0.7, 0.62, 0.5]),
]


def car_color(car_id, name=None, hex_=None):
    """Цвет машины: название и RGB 0…1 — тот же, что в объявлении; у старых машин без цвета — по номеру."""
    if re.fullmatch(r"#[0-9a-fA-F]{6}", hex_ or ""):
        return name or "Свой цвет", [round(int(hex_[i:i + 2], 16) / 255, 3) for i in (1, 3, 5)]
    return CAR_COLORS[random.Random(f"color:{car_id}").randrange(len(CAR_COLORS))]


@app.get("/api/workshop/{car_id}")
def api_workshop_car(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    """Мастерская: вся правда о машине игрока — краска по деталям и скрытые неисправности."""
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        car = conn.execute("""
            SELECT id, name, year, mileage, condition, price, hidden_defects, repairs_done, repairs_removed, body_work, wreck, elec_diag,
                   brand, model, legend, body, color, color_hex, plate
            FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned', 'listed')
        """, (car_id, pid)).fetchone()

        if not car:
            raise HTTPException(404, "Машина не найдена в гараже")

        car = dict(car)
        loc = conn.execute("SELECT city, arrive_at FROM cars WHERE id=%s", (car_id,)).fetchone()
        car.update(loc)
        world_on = bool(player_row(conn, pid)["home_city"])
        if world_on:
            require_workshop(conn, pid, car)
        else:
            need_level(conn, pid, progress.WORKSHOP_LEVEL, "Мастерская")
        return workshop_view(conn, pid, car)


def workshop_gate(conn, pid, car):
    if player_row(conn, pid)["home_city"]:
        require_workshop(conn, pid, car)
    else:
        need_level(conn, pid, progress.WORKSHOP_LEVEL, "Мастерская")


def workshop_view(conn, pid, car):
    if "legend" not in car or "color_hex" not in car:      # марка, модель, легенда, кузов и цвет — для 3D-модели в мастерской
        car.update(conn.execute("SELECT brand, model, legend, body, color, color_hex FROM cars WHERE id=%s", (car["id"],)).fetchone() or {})
    color_name, rgb = car_color(car["id"], car.get("color"), car.get("color_hex"))
    stock = player_parts(conn, pid)
    owned = player_tools(conn, pid, car.get("city"))
    car["elec_known"] = car.get("elec_diag") == pid
    defects = parse_defects(car["hidden_defects"])
    base = car_base(car)
    jobs = repair_jobs(car)
    removed = repairs_removed(car)
    level = feature_level(conn, pid)
    groups = []
    wreck = active_wreck(car)
    k = war.perk_k(conn, pid, "parts")
    cls = pricing.class_of(base)
    mine_stock = class_stock(stock, cls)          # детали со склада, которые подходят этой машине

    def job_level(j):
        key = j["id"].split(":")[1] if j["id"].startswith(("panel:", WRECK_PREFIX)) else j["part"]
        return progress.PART_LEVEL.get(key, 1)

    for d in ([wreck_title(wreck)] if wreck else []) + defects:
        mine = [j for j in jobs if j["defect"] == d]
        if not mine:
            groups.append({"defect": d, "fixable": False, "jobs": []})
            continue
        total = sum(part_price(j["part"], cls) for j in mine)
        loss = wreck["loss"] if wreck and d == wreck_title(wreck) else defect_loss(base, d, mine, car["id"])
        elec = d in electric.ALL
        if elec:
            total = max(1, sum(part_price(j["part"], cls) for j in mine if j.get("exact")))
        groups.append({
            "defect": d, "fixable": True, "wreck": bool(wreck) and d == wreck_title(wreck),
            "elec": elec, "blind": elec and not car["elec_known"],
            "cause": next((f["text"] for f in electric.findings(car["id"], defects) if f["defect"] == d), None)
                     if elec and car["elec_known"] else None,
            "jobs": [{
                "id": j["id"], "part": j["part"], "title": part_title(j["part"], cls),
                "buy": pricing.key(j["part"], cls),       # под этим ключом деталь в магазине
                "icon": PARTS[j["part"]]["icon"], "done": j["done"], "price": war.sale_price(part_price(j["part"], cls), k),
                "removed": not j["done"] and j["id"] in removed,
                "qty": mine_stock.get(j["part"], 0),
                "tools": PART_TOOLS.get(j["part"], []),
                "missing": [t for t in PART_TOOLS.get(j["part"], []) if t not in owned],
                "gain": 0 if j.get("blind") else int(loss * part_price(j["part"], cls) / max(1, total)),
                "need_level": job_level(j),
                "locked": level < job_level(j),
                "blind": bool(j.get("blind")),
            } for j in mine],
        })

    return {
        "id": car["id"],
        "name": car["name"],
        "brand": car.get("brand"), "model": car.get("model"), "legend": car.get("legend"),   # своя 3D-модель в мастерской
        "plate": plates_routes.plate_of(conn, car),
        "body_type": car.get("body"),                          # "body" ниже — состояние кузова по деталям
        "year": car["year"],
        "mileage": car["mileage"],
        "color": rgb,
        "color_name": color_name,
        "paint": paint_report(car),
        "defects": defects,
        "wreck": wreck_public(wreck),
        "groups": groups,
        "value": car_value(car),
        "value_repaired": car_value(car, assume_repaired=True),
        "level": level,
        "storage_level": progress.STORAGE_LEVEL,
        "storage_count": conn.execute(
            "SELECT COUNT(*) AS n FROM player_old_parts WHERE player_id=%s", (pid,)).fetchone()["n"],
        "tools": {k: {"title": SHOP_ITEMS[k]["title"], "size": SHOP_ITEMS[k].get("size"), "owned": k in owned}
                  for k in SHOP_ITEMS if SHOP_ITEMS[k].get("group") in ("hand", "socket", "lift", "paint")},
        "elec": {
            "multimeter": electric.TOOL in owned, "price": SHOP_ITEMS[electric.TOOL]["price"],
            "level": progress.TOOL_LEVEL.get(electric.TOOL, 1), "diagnosed": car["elec_known"],
            "issues": [d for d in defects if d in electric.ALL],
        },
        "parts_cls": cls, "parts_for": pricing.label(cls),
        "body": body_view(conn, pid, car, stock, owned, k),
        "paint_code": PAINT_CODES.get(color_name, "303"),
        "supplies_info": {i: {"title": v[0], "icon": v[1], "price": war.sale_price(v[2], k), "pack": v[3]} for i, v in bodywork.SUPPLIES.items()},
    }


PAINT_CODES = {"Серебристый": "354", "Чёрный": "668", "Белый": "040", "Тёмно-синий": "303", "Красный": "3R3",
               "Тёмно-зелёный": "6V4", "Графитовый": "1G3", "Бежевый": "4T3", "Серый": "1F7", "Синий": "8B6", "Зелёный": "6W7",
               "Вишнёвый": "3N6", "Жёлтый": "5A7", "Оранжевый": "4R8", "Голубой": "8T5"}


def class_stock(stock, cls):
    """Склад глазами одной машины: под обычными именами — только детали её класса, расходники — все."""
    return {**{i: n for i, n in stock.items() if i.startswith(bodywork.SUP_KEY)},
            **{part: n for part in PARTS if (n := sum(stock.get(k, 0) for k in part_keys(part, cls)))}}


def part_keys(part, cls):
    """Какие детали со склада подходят машине: своего класса, а на «ведро» — ещё и обычные базовые."""
    return [pricing.key(part, cls)] + ([part] if cls in pricing.CHEAP_REF else [])


def take_part(conn, pid, part, cls):
    """Снять деталь со склада. False — подходящей нет."""
    return any(conn.execute("UPDATE player_parts SET qty=qty-1 WHERE player_id=%s AND part=%s AND qty>0 RETURNING qty",
                            (pid, key)).fetchone() for key in part_keys(part, cls))


def body_view(conn, pid, car, stock, owned, k):
    """Кузов машины для мастерской: цены деталей и материалов — по классу этой машины. k — скидка района."""
    base = car_base(car)
    cls = pricing.class_of(base)
    return bodywork.view({**car, "price": base}, {i: war.sale_price(part_price(i, cls), k) for i in PARTS},
                         class_stock(stock, cls), owned, PART_TOOLS, replaced_panels(car), accident_panels(car),
                         lambda price: war.sale_price(price, k),
                         lambda flow: war.sale_price(pricing.paint_fee(flow, base), k))


def replaced_panels(car):
    return {job.split(":", 1)[1] for job in repairs_done(car) if job.startswith(("panel:", WRECK_PREFIX))}


def accident_panels(car):
    """Детали после ДТП, которые ещё не заменили."""
    return {j["id"].split(":", 1)[1] for j in repair_jobs(car) if j["id"].startswith(("panel:", WRECK_PREFIX)) and not j["done"]}


class BodyWorkInput(BaseModel):
    car_id: int
    panel: str
    action: str                     # paint · restore · replace
    quality: int = 80


@app.post("/api/workshop/body")
def api_workshop_body(data: BodyWorkInput, x_telegram_init_data: str | None = Header(default=None)):
    """Кузовной ремонт детали: подкраска, полировка, восстановление или замена с покраской."""
    pid = player_id_from_header(x_telegram_init_data)
    quality = max(40, min(100, int(data.quality or 0)))

    with db() as conn:
        car = conn.execute("""
            SELECT id, name, year, mileage, condition, price, hidden_defects, known_defects, repairs_done, repairs_removed, body_work, wreck, elec_diag
            FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned', 'listed')
            FOR UPDATE
        """, (data.car_id, pid)).fetchone()
        if not car:
            raise HTTPException(404, "Машина не найдена в гараже")
        car = dict(car)
        car.update(conn.execute("SELECT city, arrive_at FROM cars WHERE id=%s", (car["id"],)).fetchone())
        workshop_gate(conn, pid, car)

        owned = player_tools(conn, pid, car.get("city"))
        stock = player_parts(conn, pid)
        view = body_view(conn, pid, car, stock, owned, war.perk_k(conn, pid, "parts"))
        cls = car_class(car)
        panel = next((p for p in view["panels"] if p["key"] == data.panel), None)
        if not panel or panel.get("done"):
            raise HTTPException(400, "С этой деталью делать нечего")
        opt = (panel.get("options") or {}).get(data.action)
        if not opt or opt.get("disabled"):
            raise HTTPException(400, (opt or {}).get("disabled") or "Так эту деталь не сделать")
        if opt.get("missing_tools"):
            raise HTTPException(400, "Не хватает инструмента: " + ", ".join(SHOP_ITEMS[t]["title"] for t in opt["missing_tools"] if t in SHOP_ITEMS))
        if opt.get("missing_supplies"):
            raise HTTPException(400, "Не хватает расходников: " + ", ".join(bodywork.SUPPLIES[s][0] for s in opt["missing_supplies"]))
        if opt.get("part") and not class_stock(stock, cls).get(opt["part"]):
            raise HTTPException(400, f"Нет детали на складе: {part_name(opt['part'], cls)}")
        fee = int(opt.get("fee") or 0)
        if fee:
            # краска по коду под дорогую машину — сверх обычных расходников
            if not conn.execute("UPDATE players SET balance=balance-%s WHERE id=%s AND balance>=%s RETURNING balance",
                                (fee, pid, fee)).fetchone():
                raise HTTPException(400, f"Не хватает денег на краску: нужно {money_text(fee)} ₽")
            log_transaction(conn, pid, "shop", f"Краска под машину: {car['name']}", -fee, car_id=car["id"])

        before = car_value(car)
        base_thick = next((p["value"] for p in paint_report(car) if p["key"] == data.panel), 120)
        for sup, n in opt.get("supplies", {}).items():
            conn.execute("UPDATE player_parts SET qty=qty-%s WHERE player_id=%s AND part=%s AND qty>=%s",
                         (n, pid, bodywork.SUP_KEY + sup, n))
        if opt.get("part"):
            job_id = next((j["id"] for j in repair_jobs(car) if j["id"] in (f"panel:{data.panel}", WRECK_PREFIX + data.panel) and not j["done"]), None)
            if job_id:
                # деталь после ДТП: обычная замена — старая уедет на склад б/у, неисправность закроется
                apply_job(conn, pid, car, job_id, "replace", owned)
            else:
                take_part(conn, pid, opt["part"], cls)

        rng = random.Random(f"bodyw:{car['id']}:{data.panel}:{quality}")
        gain = int(round(opt["gain"] * (.45 + .55 * quality / 100) / 500) * 500)
        wear_after = int(round(opt["to"] + (panel["wear"] - opt["to"]) * (1 - quality / 100) * .55))
        thick = bodywork.thick_after(opt["flow"], rng, base_thick)
        work = bodywork.parse_work(car.get("body_work"))
        work[data.panel] = {"a": data.action, "f": opt["flow"], "q": quality, "g": gain, "w": wear_after, "t": thick, "at": now()}
        car["body_work"] = json.dumps(work, ensure_ascii=False)
        conn.execute("UPDATE cars SET body_work=%s WHERE id=%s", (car["body_work"], car["id"]))
        gained = car_value(car) - before

        progress.track(conn, pid, "repair", 1)
        xp_reward(conn, pid, 12 if data.action == "paint" else 18)
        verb = {"paint": "Отполировано" if opt["flow"] in ("polish", "haze") else "Подкрашено",
                "restore": "Восстановлено", "replace": "Заменено и покрашено"}.get(data.action, "Готово")
        return {"ok": True, "gain": gained, "wear": wear_after, "thick": thick,
                "message": f"{verb}: {panel['title'].lower()} · +{money_text(gained)} ₽ к цене",
                "car": workshop_view(conn, pid, car)}


class TaskClaimInput(BaseModel):
    id: str


@app.get("/api/progress")
def api_progress(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        player = conn.execute(
            "SELECT level, xp, total_xp, levelup_queue FROM players WHERE id=%s", (pid,)
        ).fetchone()
        level = int(player["level"] or 1)
        return {
            "level": level,
            "title": progress.level_title(level),
            "xp": int(player["xp"] or 0),
            "need": progress.xp_to_next(level),
            "total_xp": int(player["total_xp"] or 0),
            "levels": progress.levels_view(level),
            "tool_titles": {k: v["title"] for k, v in SHOP_ITEMS.items()},
            "price_cap": progress.price_cap(level),
            "garage_slots": slots_for(conn, pid),
            "garage_used": garage_count(conn, pid),
            "feature_level": feature_level(conn, pid),
            "pending": json.loads(player["levelup_queue"] or "[]"),
        }


@app.post("/api/progress/seen")
def api_progress_seen(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        conn.execute("UPDATE players SET levelup_queue='[]' WHERE id=%s", (pid,))
        return {"ok": True}


@app.get("/api/tasks")
def api_tasks(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        player = conn.execute("SELECT level, xp FROM players WHERE id=%s", (pid,)).fetchone()
        level = int(player["level"] or 1)
        return {
            **tasks_state(conn, pid, level),
            "level": level, "title": progress.level_title(level),
            "xp": int(player["xp"] or 0), "need": progress.xp_to_next(level),
            "next_unlocks": next((
                {"level": n, "items": progress.UNLOCKS[n]}
                for n in sorted(progress.UNLOCKS) if n > level
            ), None),
        }


@app.post("/api/tasks/claim")
def api_tasks_claim(data: TaskClaimInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        level = player_level(conn, pid)
        state = tasks_state(conn, pid, level)
        view = next((t for group in ("story", "daily", "achievements") for t in state[group] if t["id"] == data.id), None)
        task, period = progress.find_task(pid, data.id)

        if not view or not task:
            raise HTTPException(404, "Задание не найдено")
        if view["claimed"]:
            raise HTTPException(400, "Награда уже получена")
        if not view["ready"]:
            raise HTTPException(400, "Задание ещё не выполнено")

        inserted = conn.execute("""
            INSERT INTO player_task_claims (player_id, task_id, period, claimed_at)
            VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING RETURNING task_id
        """, (pid, data.id, period, now())).fetchone()
        if not inserted:
            raise HTTPException(400, "Награда уже получена")

        if task.get("money"):
            conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (task["money"], pid))
            log_transaction(conn, pid, "task", f"Задание: {task['title']}", task["money"])
        ups = xp_reward(conn, pid, task["xp"])

        reward = f"+{task['xp']} XP" + (f" · +{money_text(task['money'])} ₽" if task.get("money") else "")
        return {"ok": True, "message": f"🎉 {reward}", "levelup": ups > 0}


@app.get("/api/bank")
def api_bank(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        player = conn.execute("SELECT balance, level, xp FROM players WHERE id=%s", (pid,)).fetchone()
        totals = conn.execute("""
            SELECT COALESCE(SUM(amount) FILTER (WHERE amount > 0), 0) AS income,
                   COALESCE(-SUM(amount) FILTER (WHERE amount < 0), 0) AS expenses,
                   COALESCE(SUM(profit), 0) AS profit,
                   COUNT(*) FILTER (WHERE kind='sell') AS deals
            FROM transactions WHERE player_id=%s
        """, (pid,)).fetchone()
        rows = conn.execute("""
            SELECT id, kind, title, amount, car_id, profit, balance_after, created_at
            FROM transactions WHERE player_id=%s
            ORDER BY id DESC LIMIT 60
        """, (pid,)).fetchall()

        return {
            "balance": player["balance"] if player else 0,
            "level": player["level"] if player else 1,
            "xp": player["xp"] if player else 0,
            "income": int(totals["income"]),
            "expenses": int(totals["expenses"]),
            "profit": int(totals["profit"]),
            "deals": int(totals["deals"]),
            "transactions": [dict(row) for row in rows],
        }


def equipment_city(conn, pid):
    """Куда ставится купленное оборудование: мастерская города, где ты сейчас, иначе — домашняя."""
    row, tr = resolve_travel(conn, pid)
    if not row.get("home_city"):
        return None
    if row["city"] and has_workshop(conn, pid, row["city"]):
        return row["city"]
    return row["home_city"]


def shop_classes(conn, pid, stock, want=None):
    """Для каких машин показать запчасти: классы машин из гаража и того, что уже лежит на складе.
    Возвращает (выбранный класс, список для переключателя)."""
    cars = conn.execute("""
        SELECT id, name, price, wreck, COALESCE(spot, 'garage') AS spot FROM cars
        WHERE owner_id=%s AND status IN ('owned', 'listed') AND legend IS NULL
        ORDER BY (COALESCE(spot, 'garage')='workshop') DESC, id DESC
    """, (pid,)).fetchall()
    names, have = {}, {}
    for car in cars:
        names.setdefault(car_class(dict(car)), []).append(car["name"])
    for item, qty in stock.items():
        part, cls = pricing.split(item)
        if part in PARTS and cls is not None:
            have[cls] = have.get(cls, 0) + int(qty)
    if want is None or not 0 <= want < len(pricing.LABELS):
        want = car_class(dict(cars[0])) if cars else max(have, default=0)
    return want, [{"cls": c, "label": pricing.LABELS[c], "cars": names.get(c, [])[:3], "more": max(0, len(names.get(c, [])) - 3),
                   "stock": have.get(c, 0)} for c in sorted({want, *names, *have}, key=pricing.order)]


@app.get("/api/shop")
def api_shop(cls: int | None = None, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        shop_city = equipment_city(conn, pid)
        owned = player_tools(conn, pid, shop_city)
        balance = balance_of(conn, pid)

        stock = player_parts(conn, pid)
        k = war.perk_k(conn, pid, "parts")
        cls, classes = shop_classes(conn, pid, stock, cls)

        return {
            "balance": balance,
            "cls": cls,
            "classes": classes,
            "discount": round((1 - k) * 100),
            "equipment_city": shop_city,
            "items": [
                {"id": key, **item, "owned": key in owned, "portable": item.get("group") in world.PORTABLE_GROUPS}
                for key, item in SHOP_ITEMS.items()
            ],
            "categories": PART_CATEGORIES,
            "parts": [
                {"id": pricing.key(key, cls), "title": part_title(key, cls), "icon": p["icon"], "category": p["category"],
                 "price": war.sale_price(part_price(key, cls), k), "back": part_back(key, cls),
                 "qty": stock.get(pricing.key(key, cls), 0)}
                for key, p in PARTS.items()
            ],
            "supplies": [
                {"id": bodywork.SUP_KEY + key, "title": v[0], "icon": v[1], "price": war.sale_price(v[2], k), "pack": v[3],
                 "description": v[4], "qty": stock.get(bodywork.SUP_KEY + key, 0)}
                for key, v in bodywork.SUPPLIES.items()
            ],
        }


class ProfileInput(BaseModel):
    nickname: str


@app.post("/api/profile")
def api_profile(data: ProfileInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    nick = re.sub(r"\s+", " ", data.nickname or "").strip()

    if not 2 <= len(nick) <= 20:
        raise HTTPException(400, "Ник должен быть от 2 до 20 символов")
    if not re.fullmatch(r"[\w .\-]+", nick):
        raise HTTPException(400, "В нике можно буквы, цифры, пробел, точку, дефис и _")

    with db() as conn:
        conn.execute("UPDATE players SET nickname=%s WHERE id=%s", (nick, pid))

    return {"ok": True, "nickname": nick}


class ShopInput(BaseModel):
    item: str


@app.post("/api/shop/buy")
def api_shop_buy(
    data: ShopInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    part, cls = pricing.split(data.item)
    if part in PARTS and cls is not None:
        return buy_part(pid, part, cls)
    if data.item.startswith(bodywork.SUP_KEY) and data.item[len(bodywork.SUP_KEY):] in bodywork.SUPPLIES:
        return buy_supply(pid, data.item[len(bodywork.SUP_KEY):])

    item = SHOP_ITEMS.get(data.item)

    if not item:
        raise HTTPException(404, "Такого товара нет")

    with db() as conn:
        shop_city = equipment_city(conn, pid)
        if data.item in player_tools(conn, pid, shop_city):
            raise HTTPException(400, "Уже куплено")

        need = progress.TOOL_LEVEL.get(data.item)
        if need:
            need_level(conn, pid, need, item["title"])

        paid = conn.execute("""
            UPDATE players SET balance=balance-%s
            WHERE id=%s AND balance>=%s
            RETURNING balance
        """, (item["price"], pid, item["price"])).fetchone()

        if not paid:
            raise HTTPException(400, "Недостаточно денег")

        home = player_row(conn, pid)["home_city"]
        if shop_city and home and shop_city != home and item.get("group") not in world.PORTABLE_GROUPS:
            # Оборудование едет в мастерскую того города, где ты сейчас.
            conn.execute("INSERT INTO player_equipment (player_id, city, tool) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                         (pid, shop_city, data.item))
        else:
            conn.execute("""
                INSERT INTO player_tools (player_id, tool, bought_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (player_id, tool) DO NOTHING
            """, (pid, data.item, now()))

        log_transaction(conn, pid, "shop", item["title"], -item["price"])
        add_notification(conn, pid, f"Куплено: {item['title']} за {money_text(item['price'])} ₽")

        return {"ok": True, "balance": paid["balance"], "message": f"{item['title']} куплен!"}


def player_parts(conn, pid):
    return {
        row["part"]: row["qty"] for row in conn.execute(
            "SELECT part, qty FROM player_parts WHERE player_id=%s AND qty>0", (pid,)
        ).fetchall()
    }


def buy_supply(pid, key):
    title, _, price, pack, _ = bodywork.SUPPLIES[key]
    with db() as conn:
        price = war.sale_price(price, war.perk_k(conn, pid, "parts"))
        paid = conn.execute("""
            UPDATE players SET balance=balance-%s
            WHERE id=%s AND balance>=%s
            RETURNING balance
        """, (price, pid, price)).fetchone()
        if not paid:
            raise HTTPException(400, "Недостаточно денег")
        conn.execute("""
            INSERT INTO player_parts (player_id, part, qty) VALUES (%s, %s, %s)
            ON CONFLICT (player_id, part) DO UPDATE SET qty=player_parts.qty+%s
        """, (pid, bodywork.SUP_KEY + key, pack, pack))
        log_transaction(conn, pid, "shop", f"Малярка: {title}", -price)
        return {"ok": True, "balance": paid["balance"], "message": f"{title} — +{pack} шт. на складе"}


def buy_part(pid, key, cls=0):
    name = part_name(key, cls)

    with db() as conn:
        price = war.sale_price(part_price(key, cls), war.perk_k(conn, pid, "parts"))
        paid = conn.execute("""
            UPDATE players SET balance=balance-%s
            WHERE id=%s AND balance>=%s
            RETURNING balance
        """, (price, pid, price)).fetchone()

        if not paid:
            raise HTTPException(400, "Недостаточно денег")

        conn.execute("""
            INSERT INTO player_parts (player_id, part, qty) VALUES (%s, %s, 1)
            ON CONFLICT (player_id, part) DO UPDATE SET qty=player_parts.qty+1
        """, (pid, pricing.key(key, cls)))

        log_transaction(conn, pid, "shop", f"Запчасть: {name}", -price)

        return {"ok": True, "balance": paid["balance"], "message": f"{part_title(key, cls)} — на складе!"}


def part_back(key, cls=0):
    """За сколько магазин заберёт новую деталь обратно."""
    return int(part_price(key, cls) * pricing.RETURN_K)


@app.post("/api/shop/return")
def api_shop_return(data: ShopInput, x_telegram_init_data: str | None = Header(default=None)):
    """Лишняя новая деталь (машину продал или купил не то) — обратно в магазин за полцены."""
    pid = player_id_from_header(x_telegram_init_data)
    key, cls = pricing.split(data.item)
    if key not in PARTS or cls is None:
        raise HTTPException(404, "Такой детали нет")

    with db() as conn:
        if not conn.execute("""UPDATE player_parts SET qty=qty-1 WHERE player_id=%s AND part=%s AND qty>0 RETURNING qty""",
                            (pid, pricing.key(key, cls))).fetchone():
            raise HTTPException(400, "Этой детали на складе нет")
        price = part_back(key, cls)
        paid = conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s RETURNING balance", (price, pid)).fetchone()
        log_transaction(conn, pid, "shop", f"Возврат в магазин: {part_name(key, cls)}", price)
        return {"ok": True, "balance": paid["balance"],
                "message": f"{part_title(key, cls)} — вернул в магазин, +{money_text(price)} ₽"}


class RepairInput(BaseModel):
    car_id: int
    job: str | None = None
    jobs: list[str] | None = None   # несколько работ в одном месте — за один заход
    mode: str = "replace"           # replace — поставить новую, remove — только снять сломанную


# ---------------------------------------------------------
# СКЛАД Б/У: снятые детали, восстановление и продажа
# ---------------------------------------------------------

# Расходники не восстанавливаются — их можно только сдать на лом.
NOT_RESTORABLE = {"valve_gasket", "oil_pan_gasket", "crank_seal", "gearbox_oil", "brake_pads", "windshield", "fuse"}
BROKEN_WEAR = 70      # с такого износа деталь считается сломанной (красная на складе)
RESTORED_WEAR = (8, 14)


def old_part_wear(car_id, job_id, part):
    """Износ снятой детали. Стабилен для машины и работы, чтобы перезаход ничего не менял."""
    rng = random.Random(f"wear:{car_id}:{job_id}")
    if part in NOT_RESTORABLE:
        return rng.randint(82, 97)
    if part == "tire":
        return rng.randint(45, 95)
    if str(job_id).startswith(WRECK_PREFIX):
        return rng.randint(84, 98)   # с битой машины — только на лом
    return rng.randint(25, 95)


def old_sell_price(part, wear, cls=0):
    """Б/у продаётся дешевле при большом износе, совсем убитую берут только на лом."""
    return round_price(part_price(part, cls) * max(.05, .42 * (1 - wear / 100)), 10)


def old_restore_cost(part, wear, cls=0):
    """Восстановление дорожает квадратично: слегка уставшую — дёшево, убитую — дороже новой."""
    return round_price(part_price(part, cls) * (.1 + 1.25 * (wear / 100) ** 2), 10)


def old_can_restore(part, wear):
    return part not in NOT_RESTORABLE and wear < 95


def old_best_way(part, wear, cls=0):
    if old_can_restore(part, wear) and old_restore_cost(part, wear, cls) < part_price(part, cls) - old_sell_price(part, wear, cls):
        return "restore"
    return "sell"


def store_old_part(conn, pid, car, job):
    wear = old_part_wear(car["id"], job["id"], job["part"])
    if job.get("elec_ok_part"):
        # поменяли наугад исправную деталь — она живая, её можно продать
        wear = random.Random(f"wear:{car['id']}:{job['id']}:ok").randint(12, 38)
    conn.execute("""
        INSERT INTO player_old_parts (player_id, part, wear, car_name, created_at, cls)
        VALUES (%s, %s, %s, %s, %s, %s)
    """, (pid, job["part"], wear, car["name"], now(), car_class(car)))
    return wear


def old_part_json(row):
    part, wear, cls = row["part"], int(row["wear"]), int(row.get("cls") or 0)
    can = old_can_restore(part, wear)
    return {
        "id": row["id"], "part": part, "title": part_title(part, cls), "icon": PARTS[part]["icon"], "price": part_price(part, cls),
        "for": pricing.label(cls),
        "wear": wear, "car_name": row["car_name"] or "", "broken": wear >= BROKEN_WEAR,
        "consumable": part in NOT_RESTORABLE, "can_restore": can,
        "sell": old_sell_price(part, wear, cls), "restore": old_restore_cost(part, wear, cls) if can else None,
        "best": old_best_way(part, wear, cls),
    }


def apply_job(conn, pid, car, job_id, mode, owned):
    """Одна работа над машиной в открытой транзакции. car — словарь, обновляется на месте."""
    jobs = repair_jobs(car)
    job = next((j for j in jobs if j["id"] == job_id), None)

    if not job:
        raise HTTPException(400, "Эта работа машине не нужна")
    if job["done"]:
        raise HTTPException(400, "Уже поставлено")

    cls = car_class(car)
    title = part_title(job["part"], cls)
    lacking = [t for t in PART_TOOLS.get(job["part"], []) if t not in owned]
    if lacking:
        raise HTTPException(400, "Не хватает инструмента: " + ", ".join(SHOP_ITEMS[t]["title"] for t in lacking))
    elec = job["defect"] in electric.ALL
    if elec:
        job["elec_ok_part"] = job["part"] != electric.cause(car["id"], job["defect"])

    removed = repairs_removed(car)
    was_removed = job["id"] in removed

    if mode == "remove":
        if was_removed:
            raise HTTPException(400, "Уже снято")
        store_old_part(conn, pid, car, job)
        removed.add(job["id"])
        car["repairs_removed"] = json.dumps(sorted(removed))
        conn.execute("UPDATE cars SET repairs_removed=%s WHERE id=%s", (car["repairs_removed"], car["id"]))
        return {"fixed": False, "stored": 1, "message": f"Снято: {title}"}

    if not take_part(conn, pid, job["part"], cls):
        raise HTTPException(400, f"Нет на складе: {part_name(job['part'], cls)}. Купи в магазине")

    # Старая деталь уезжает на склад б/у. Если её уже сняли раньше — снимать нечего.
    stored = 0
    if not was_removed:
        store_old_part(conn, pid, car, job)
        stored = 1
    removed.discard(job["id"])

    done = repairs_done(car) | {job["id"]}
    defect = job["defect"]
    panel_key = job["id"].split(":", 1)[1]
    if job["id"].startswith(("panel:", WRECK_PREFIX)) and panel_key in bodywork.PANELS:
        work = bodywork.parse_work(car.get("body_work"))
        if panel_key not in work:
            work[panel_key] = {"a": "swap", "q": 100, "g": 0, "w": 1}
            car["body_work"] = json.dumps(work, ensure_ascii=False)
            conn.execute("UPDATE cars SET body_work=%s WHERE id=%s", (car["body_work"], car["id"]))
    fixed = all(j["done"] or j["id"] == job["id"] for j in jobs if j["defect"] == defect)
    if elec:
        fixed = not job["elec_ok_part"]

    hidden = parse_defects(car["hidden_defects"])
    known = parse_defects(car["known_defects"]) if car["known_defects"] is not None else None

    if fixed and job.get("wreck"):
        # Битую машину восстановили целиком: дальше она стоит как целая.
        w = parse_wreck(car.get("wreck"))
        w["fixed"] = True
        car["wreck"] = json.dumps(w, ensure_ascii=False)
        conn.execute("UPDATE cars SET wreck=%s WHERE id=%s", (car["wreck"], car["id"]))
    if fixed:
        # Неисправность ушла целиком — убираем её и все её работы.
        mine = {x["id"] for x in jobs if x["defect"] == defect}
        hidden = [d for d in hidden if d != defect]
        done -= mine
        removed -= mine
        if known is not None:
            known = [d for d in known if d != defect and not (
                defect in ENGINE_DEFECTS and d == UNKNOWN_CHECK
                and not any(x in ENGINE_DEFECTS for x in hidden)) and not (
                defect in electric.DEFECTS and d == electric.UNKNOWN
                and not any(x in electric.DEFECTS for x in hidden))]

    car.update(
        hidden_defects=json.dumps(hidden, ensure_ascii=False),
        known_defects=json.dumps(known, ensure_ascii=False) if known is not None else None,
        repairs_done=json.dumps(sorted(done)),
        repairs_removed=json.dumps(sorted(removed)),
    )
    conn.execute(
        "UPDATE cars SET hidden_defects=%s, known_defects=%s, repairs_done=%s, repairs_removed=%s WHERE id=%s",
        (car["hidden_defects"], car["known_defects"], car["repairs_done"], car["repairs_removed"], car["id"])
    )

    if fixed:
        add_notification(conn, pid, f"🔧 {car['name']}: «{lower_first(defect)}» — исправлено!")
        news = [quests.on_wreck(conn, pid, car) if job.get("wreck") else "", "" if hidden else quests.on_repair(conn, pid, car["id"])]
        return {"fixed": True, "stored": stored, "message": f"Исправлено: {lower_first(defect)}!", "news": " ".join(x for x in news if x)}
    if elec:
        return {"fixed": False, "stored": stored, "missed": True,
                "message": f"Поставили: {title.lower()} — не помогло 🤷 Причина в другом"}
    return {"fixed": False, "stored": stored, "message": f"Поставили: {title}"}


@app.post("/api/workshop/repair")
def api_workshop_repair(data: RepairInput, x_telegram_init_data: str | None = Header(default=None)):
    """Поставить запчасть со склада или снять сломанную. Несколько работ — за один заход."""
    pid = player_id_from_header(x_telegram_init_data)
    ids = list(dict.fromkeys(data.jobs or ([data.job] if data.job else [])))
    mode = "remove" if data.mode == "remove" else "replace"

    if not ids:
        raise HTTPException(400, "Не выбрана работа")
    if len(ids) > 8:
        raise HTTPException(400, "Слишком много работ за раз")

    with db() as conn:
        car = conn.execute("""
            SELECT id, name, year, mileage, condition, price, hidden_defects, known_defects, repairs_done, repairs_removed, body_work, wreck, elec_diag
            FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned', 'listed')
            FOR UPDATE
        """, (data.car_id, pid)).fetchone()

        if not car:
            raise HTTPException(404, "Машина не найдена в гараже")

        car = dict(car)
        car.update(conn.execute("SELECT city, arrive_at FROM cars WHERE id=%s", (car["id"],)).fetchone())
        car["elec_known"] = car.get("elec_diag") == pid
        workshop_gate(conn, pid, car)
        owned = player_tools(conn, pid, car.get("city"))
        level = feature_level(conn, pid)
        if mode == "remove" and level < progress.STORAGE_LEVEL:
            raise HTTPException(403, f"🔒 Снимать детали на склад можно с {progress.STORAGE_LEVEL} уровня")
        for job_id in ids:
            part_key = job_id.split(":")[1] if job_id.startswith(("panel:", WRECK_PREFIX)) else job_id.split(":")[0]
            need = progress.PART_LEVEL.get(part_key, 1)
            if level < need:
                raise HTTPException(403, f"🔒 Эта работа откроется на {need} уровне")
        before = car_value(car)
        results = [apply_job(conn, pid, car, job_id, mode, owned) for job_id in ids]
        replaced = sum(1 for job_id in ids) if mode == "replace" else 0
        if replaced:
            progress.track(conn, pid, "repair", replaced)
            xp_reward(conn, pid, 10 * replaced)
        gain = car_value(car) - before
        stored = sum(r["stored"] for r in results)
        fixed = [r for r in results if r["fixed"]]

        if len(results) == 1:
            message = results[0]["message"]
        else:
            message = f"Готово за один заход: {len(results)} " + ("работы" if len(results) < 5 else "работ")
            if fixed:
                message += " · " + fixed[0]["message"].rstrip("!")
        if stored:
            message += " · старое — на склад б/у"
        for r in results:
            if r.get("news"):
                message += " · " + r["news"]

        return {"ok": True, "gain": gain, "fixed": bool(fixed), "stored": stored, "message": message,
                "missed": any(r.get("missed") for r in results), "car": workshop_view(conn, pid, car)}


# ---------------------------------------------------------
# ЭЛЕКТРИКА: прозвонка мультиметром в мастерской
# ---------------------------------------------------------

def elec_car(conn, pid, car_id, lock=False):
    car = conn.execute(f"""
        SELECT id, name, year, mileage, condition, price, hidden_defects, known_defects, repairs_done, repairs_removed,
               body_work, wreck, elec_diag, color_hex, city, arrive_at
        FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned', 'listed') {"FOR UPDATE" if lock else ""}
    """, (car_id, pid)).fetchone()
    if not car:
        raise HTTPException(404, "Машина не найдена в гараже")
    car = dict(car)
    workshop_gate(conn, pid, car)
    need_level(conn, pid, progress.TOOL_LEVEL.get(electric.TOOL, 1), "Прозвонка электрики")
    if electric.TOOL not in player_tools(conn, pid, car.get("city")):
        raise HTTPException(400, "Нужен мультиметр — он в магазине, в разделе «Диагностика»")
    return car


@app.get("/api/electric/{car_id}")
def api_electric(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    """Прозвонка: что покажет мультиметр на каждом шаге (аккумулятор, зарядка, масса, утечка, предохранители)."""
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        car = elec_car(conn, pid, car_id)
        defects = parse_defects(car["hidden_defects"])
        return {"car": {"id": car["id"], "name": car["name"], "color_hex": car.get("color_hex")},
                "scenario": electric.scenario(car["id"], defects),
                "diagnosed": car.get("elec_diag") == pid}


class ElecDoneInput(BaseModel):
    pulls: int = 0


@app.post("/api/electric/{car_id}/done")
def api_electric_done(car_id: int, data: ElecDoneInput, x_telegram_init_data: str | None = Header(default=None)):
    """Прозвонка закончена: теперь в мастерской видно точную причину и нужную деталь."""
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        car = elec_car(conn, pid, car_id, lock=True)
        defects = parse_defects(car["hidden_defects"])
        first = car.get("elec_diag") != pid
        car["elec_diag"] = pid
        conn.execute("UPDATE cars SET elec_diag=%s WHERE id=%s", (pid, car_id))
        found = electric.findings(car_id, defects)
        xp = 0
        if first:
            quick = any(f["defect"] == electric.LEAK for f in found) and 0 < int(data.pulls or 0) <= 2
            xp = 15 + 20 * len(found) + (10 if quick else 0)
            xp_reward(conn, pid, xp)
            progress.track(conn, pid, "elec", 1)
            if found:
                progress.track(conn, pid, "elec_found", len(found))
        # «с электрикой что-то не так» → теперь игрок знает точный диагноз
        if car["known_defects"] is not None:
            known = parse_defects(car["known_defects"])
            if electric.UNKNOWN in known:
                known = [d for d in known if d != electric.UNKNOWN] + [d for d in defects if d in electric.DEFECTS and d not in known]
                car["known_defects"] = json.dumps(known, ensure_ascii=False)
                conn.execute("UPDATE cars SET known_defects=%s WHERE id=%s", (car["known_defects"], car_id))
        stock = player_parts(conn, pid)
        k = war.perk_k(conn, pid, "parts")
        cls = car_class(car)
        return {
            "found": [{**f, "title": part_title(f["part"], cls), "icon": PARTS[f["part"]]["icon"],
                       "price": war.sale_price(part_price(f["part"], cls), k),
                       "qty": class_stock(stock, cls).get(f["part"], 0)} for f in found],
            "xp": xp, "first": first, "car": workshop_view(conn, pid, car),
        }


class OldPartInput(BaseModel):
    id: int


@app.get("/api/storage")
def api_storage(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        rows = conn.execute("""
            SELECT id, part, wear, car_name, cls FROM player_old_parts
            WHERE player_id=%s ORDER BY id DESC
        """, (pid,)).fetchall()
        balance = balance_of(conn, pid)
        bath = SHOP_ITEMS["us_bath"]

        return {
            "balance": balance,
            "level": feature_level(conn, pid),
            "storage_level": progress.STORAGE_LEVEL,
            "bath": {"owned": "us_bath" in player_tools(conn, pid), "title": bath["title"],
                     "price": bath["price"], "description": bath["description"]},
            "broken_wear": BROKEN_WEAR,
            "items": [old_part_json(r) for r in rows if r["part"] in PARTS],
        }


@app.post("/api/storage/sell")
def api_storage_sell(data: OldPartInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        need_level(conn, pid, progress.STORAGE_LEVEL, "Склад б/у")
        row = conn.execute("""
            DELETE FROM player_old_parts WHERE id=%s AND player_id=%s
            RETURNING part, wear, cls
        """, (data.id, pid)).fetchone()

        if not row or row["part"] not in PARTS:
            raise HTTPException(404, "Детали нет на складе")

        cls = int(row["cls"] or 0)
        price = old_sell_price(row["part"], row["wear"], cls)
        title = part_title(row["part"], cls)
        paid = conn.execute(
            "UPDATE players SET balance=balance+%s WHERE id=%s RETURNING balance", (price, pid)
        ).fetchone()
        log_transaction(conn, pid, "storage", f"Продана б/у: {title}", price)

        return {"ok": True, "balance": paid["balance"], "message": f"{title} — продано за {money_text(price)} ₽"}


@app.post("/api/storage/restore")
def api_storage_restore(data: OldPartInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        need_level(conn, pid, progress.STORAGE_LEVEL, "Склад б/у")
        if "us_bath" not in player_tools(conn, pid):
            raise HTTPException(400, "Нужна ультразвуковая ванна — купи в магазине")

        row = conn.execute("""
            SELECT id, part, wear, cls FROM player_old_parts
            WHERE id=%s AND player_id=%s FOR UPDATE
        """, (data.id, pid)).fetchone()

        if not row or row["part"] not in PARTS:
            raise HTTPException(404, "Детали нет на складе")
        if not old_can_restore(row["part"], row["wear"]):
            raise HTTPException(400, "Эту деталь не восстановить — только продать")

        cls = int(row["cls"] or 0)
        cost = old_restore_cost(row["part"], row["wear"], cls)
        title = part_title(row["part"], cls)
        paid = conn.execute("""
            UPDATE players SET balance=balance-%s
            WHERE id=%s AND balance>=%s
            RETURNING balance
        """, (cost, pid, cost)).fetchone()

        if not paid:
            raise HTTPException(400, "Недостаточно денег")

        conn.execute("DELETE FROM player_old_parts WHERE id=%s", (row["id"],))
        conn.execute("""
            INSERT INTO player_parts (player_id, part, qty) VALUES (%s, %s, 1)
            ON CONFLICT (player_id, part) DO UPDATE SET qty=player_parts.qty+1
        """, (pid, pricing.key(row["part"], cls)))
        log_transaction(conn, pid, "storage", f"Восстановлена: {title}", -cost)

        return {"ok": True, "balance": paid["balance"], "wear_after": random.randint(*RESTORED_WEAR),
                "message": f"{title} восстановлена — лежит в запчастях"}


# ---------------------------------------------------------
# ОСМОТР: УЗЛЫ МАШИНЫ
# ---------------------------------------------------------

INSPECTION_STAGES = [
    ("body", "Кузов и ЛКП", "🚗"),
    ("engine", "Двигатель", "⚙️"),
    ("gearbox", "Коробка передач", "🔧"),
    ("suspension", "Подвеска и тормоза", "🛞"),
    ("electric", "Электрика и диагностика", "🔌"),
    ("interior", "Салон", "💺"),
    ("drive", "Тест-драйв", "🏁"),
]

DEFECT_STAGE = {
    "Горит Check Engine — причина неизвестна": "electric",
    "Скручен пробег": "electric",
    "Крашеное крыло после ДТП": "body",
    "Подтекает масло из двигателя": "engine",
    "Изношены тормозные диски": "suspension",
    "Стучит передняя подвеска": "suspension",
    "Ржавчина на порогах": "body",
    "Не работает кондиционер": "interior",
    "Трещина на лобовом стекле": "body",
    "Горит Check Engine": "electric",
    "Проблемы с коробкой передач": "gearbox",
    "Битая фара": "body",
    "Изношена резина": "suspension",
    **{d: "electric" for d in electric.ALL},
    electric.UNKNOWN: "electric",
}


def lower_first(text):
    return text[:1].lower() + text[1:]


def build_stages(defects):
    stages = []

    for key, title, icon in INSPECTION_STAGES:
        issues = [item for item in defects if DEFECT_STAGE.get(item, "body") == key]

        if key == "drive":
            felt = [
                item for item in defects
                if DEFECT_STAGE.get(item) in ("engine", "gearbox", "suspension")
            ]
            issues = ["На ходу чувствуются проблемы"] if felt else []
            if electric.NO_START in defects:
                issues = ["Не заводится — тест-драйв не провести"]

        stages.append({
            "key": key,
            "title": title,
            "icon": icon,
            "issues": issues,
            "ok": not issues,
            "note": "Без замечаний" if not issues else "; ".join(issues),
        })

    return stages


# ---------------------------------------------------------
# ПРОДАЖА: ОСМОТР ПОКУПАТЕЛЕМ И СДЕЛКА
# ---------------------------------------------------------

def get_active_buyer_chat(conn, pid, chat_id, lock=False):
    return conn.execute(f"""
        SELECT bc.*, sl.car_id, sl.id AS listing_id, sl.price AS listing_price,
               c.name AS car_name, c.price AS car_price, c.hidden_defects, c.repairs_done, c.body_work, c.wreck,
               c.purchase_price, c.year, c.mileage, c.plate, c.plate_add
        FROM buyer_chats bc
        JOIN sale_listings sl ON sl.id=bc.listing_id
        JOIN cars c ON c.id=sl.car_id
        WHERE bc.id=%s AND bc.player_id=%s
          AND bc.status='active' AND sl.active=1
        {"FOR UPDATE OF bc" if lock else ""}
    """, (chat_id, pid)).fetchone()


def do_buyer_inspection(conn, pid, chat_id):
    require_presence(conn, pid, chat_car_city(conn, chat_id), "Показ машины")
    chat = get_active_buyer_chat(conn, pid, chat_id, lock=True)

    if not chat:
        raise HTTPException(404, "Покупатель не найден или уже ушёл")

    all_defects = parse_defects(chat["hidden_defects"])
    disclosed = set(parse_defects(chat.get("disclosed")))
    # Без подсказки продавца покупатель замечает не всё: что-то вылезет уже после покупки.
    rng = random.Random(f"miss:{chat_id}")
    missed = [d for d in all_defects if d not in disclosed and d != electric.NO_START and rng.random() < 0.35]
    defects = [d for d in all_defects if d not in missed]
    stages = build_stages(defects)

    if chat["inspected"]:
        return {
            "result": chat["inspection_result"],
            "accepted": bool(chat["buyer_accepted"]),
            "message": "Осмотр уже проведён.",
            "defects": defects,
            "stages": stages,
            "offer": int(chat["offer"]),
            "status": chat["status"],
        }

    # Покупатель оценивает машину только по тому, что сам нашёл (или о чём ему сказали).
    value = car_value({"id": chat["car_id"], "price": chat["car_price"],
                       "hidden_defects": json.dumps(defects, ensure_ascii=False), "repairs_done": chat["repairs_done"],
                       "body_work": chat.get("body_work"), "wreck": chat.get("wreck"), "plate_add": chat.get("plate_add")})
    help_ = newbie_help(conn, pid)
    value = int(value * newbie_k(help_, value))
    progress.track(conn, pid, "buyer_inspect")
    offer = int(chat["offer"])
    budget = int(chat["budget"])
    accepted = bool(chat["buyer_accepted"])
    result = "ok"

    # Злят только сюрпризы: о чём продавец честно сказал — то покупатель уже учёл.
    surprises = [d for d in defects if d not in disclosed]
    told = [d for d in defects if d in disclosed]

    eff = reviews.player_rating(conn, pid)["effective"]
    if len(surprises) >= 3 and help_ < .5 and random.random() < (0.35 if eff >= 3.5 else 0.55):
        result = "refused"

    elif surprises and offer > value * 1.1:
        offer = round_price(value * random.uniform(0.95, 1.02))
        budget = min(budget, round_price(value * 1.08))
        accepted = False
        result = "renegotiate"

    found = ", ".join(lower_first(item) for item in surprises)

    if result == "refused":
        message = f"Нашёл: {found}. Вы об этом не говорили. Слишком много проблем, я откажусь."
    elif result == "renegotiate":
        message = f"Нашёл: {found}. Вы об этом не говорили — готов дать только {money_text(offer)} ₽."
    elif told and not surprises:
        message = f"Всё как вы и говорили, спасибо за честность. Беру за {money_text(offer)} ₽."
    elif surprises:
        message = f"Есть нюансы: {found}. Но меня устраивает, предлагаю {money_text(offer)} ₽."
    elif defects:
        message = f"Есть нюансы: {found}. Но меня устраивает, предлагаю {money_text(offer)} ₽."
    else:
        message = f"Машина в порядке, всё понравилось. Готов взять за {money_text(offer)} ₽."

    status = "refused" if result == "refused" else "active"

    conn.execute("""
        UPDATE buyer_chats
        SET inspected=1, offer=%s, budget=%s,
            buyer_accepted=%s, inspection_result=%s, status=%s, missed=%s,
            agreed_price=CASE WHEN %s THEN NULL ELSE agreed_price END
        WHERE id=%s
    """, (offer, budget, 1 if accepted else 0, result, status, json.dumps(missed, ensure_ascii=False),
          result != "ok", chat_id))

    conn.execute("""
        INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
        VALUES (%s, 'buyer', %s, %s)
    """, (chat_id, "После осмотра: " + lower_first(message), now()))

    return {
        "result": result,
        "accepted": accepted,
        "message": message,
        "defects": defects,
        "stages": stages,
        "offer": offer,
        "status": status,
    }


def do_deal(conn, pid, chat_id):
    require_presence(conn, pid, chat_car_city(conn, chat_id), "Сделка")
    chat = conn.execute("""
        SELECT bc.*, sl.car_id, sl.id AS listing_id,
               c.name AS car_name, c.purchase_price + COALESCE(c.plate_cost, 0) AS purchase_price
        FROM buyer_chats bc
        JOIN sale_listings sl ON sl.id=bc.listing_id
        JOIN cars c ON c.id=sl.car_id
        WHERE bc.id=%s AND bc.player_id=%s
          AND bc.status='active' AND sl.active=1
        FOR UPDATE OF bc, sl
    """, (chat_id, pid)).fetchone()

    if not chat:
        raise HTTPException(404, "Сделка недоступна")

    if not chat["inspected"]:
        raise HTTPException(400, "Сначала покупатель должен осмотреть автомобиль")

    if not chat["buyer_accepted"]:
        raise HTTPException(400, "Покупатель ещё не согласился на цену")

    final_price = int(chat["offer"])

    if final_price <= 0 or final_price > int(chat["budget"]):
        raise HTTPException(400, "Некорректная цена сделки")

    updated = conn.execute("""
        UPDATE cars SET owner_id=NULL, status='sold', spot=NULL
        WHERE id=%s AND owner_id=%s
        RETURNING id
    """, (chat["car_id"], pid)).fetchone()

    if not updated:
        raise HTTPException(409, "Автомобиль уже продан или недоступен")

    plates_routes.on_sold(conn, pid, chat["car_id"])       # номер уезжает с машиной
    conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (final_price, pid))
    bought_for = chat["purchase_price"]
    log_transaction(
        conn, pid, "sell", f"Продажа: {chat['car_name']}", final_price, car_id=chat["car_id"],
        profit=final_price - int(bought_for) if bought_for is not None else None,
    )
    conn.execute("UPDATE sale_listings SET active=0 WHERE id=%s", (chat["listing_id"],))
    conn.execute("""
        UPDATE buyer_chats SET status='closed', pending_offer=NULL
        WHERE listing_id=%s
    """, (chat["listing_id"],))

    # Другие записи на осмотр этой машины больше не нужны.
    conn.execute("""
        UPDATE appointments SET status='cancelled'
        WHERE kind='sell' AND status IN ('scheduled', 'arrived', 'inspecting')
          AND chat_id IN (SELECT id FROM buyer_chats WHERE listing_id=%s)
    """, (chat["listing_id"],))

    profit = None
    profit_text = ""

    if chat["purchase_price"]:
        profit = final_price - int(chat["purchase_price"])
        sign = "+" if profit >= 0 else "−"
        profit_text = f" Прибыль: {sign}{money_text(abs(profit))} ₽."

    add_notification(
        conn, pid,
        f"Автомобиль {chat['car_name']} продан за {money_text(final_price)} ₽.{profit_text}"
    )

    # Покупатель оставит отзыв через какое-то время — когда поездит на машине.
    car_row = conn.execute("SELECT id, price, hidden_defects, repairs_done, body_work, wreck, plate_add FROM cars WHERE id=%s",
                           (chat["car_id"],)).fetchone()
    still = set(parse_defects(car_row["hidden_defects"])) if car_row else set()
    missed = [d for d in parse_defects(chat.get("missed")) if d in still]
    disclosed = [d for d in parse_defects(chat.get("disclosed")) if d in still]
    value = car_value(dict(car_row)) if car_row else final_price
    stars, rtags, rtext = reviews.review_after_sale(
        chat["buyer_name"], chat["car_name"], missed, disclosed, bool(chat.get("lied")),
        int(chat.get("mood") or 0), final_price / max(1, value))
    reviews.add_player_review(conn, pid, chat["buyer_name"], "buyer", stars, rtags, rtext,
                              f"Купил у тебя {chat['car_name']}", chat["car_id"],
                              random.uniform(4, 9) if missed else random.uniform(2, 5))

    progress.track(conn, pid, "sell")
    if profit and profit > 0:
        progress.track(conn, pid, "profit", profit)
        if profit >= 50_000:
            progress.track(conn, pid, "profit_sale_50k")
    fight = empire_routes.on_sale(conn, pid, chat["car_id"], final_price, profit)
    xp_reward(conn, pid, (60 + min(300, max(0, (profit or 0) // 5_000))) * war.perk_k(conn, pid, "xp"))

    return {
        "ok": True,
        "price": final_price,
        "profit": profit,
        "message": f"Сделка завершена! Получено {money_text(final_price)} ₽.{profit_text}",
        "war": fight,
    }


@app.post("/api/buyer/inspect")
def api_buyer_inspect(
    data: DealInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        return {"ok": True, **do_buyer_inspection(conn, pid, data.chat_id)}


@app.post("/api/buyer/deal")
@retry_deadlock
def api_buyer_deal(
    data: DealInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        return do_deal(conn, pid, data.chat_id)


# ---------------------------------------------------------
# AI SELLER CHAT
# ---------------------------------------------------------

def ensure_negotiation(conn, pid, car):
    patience = random.randint(3, 6)
    row = conn.execute("SELECT * FROM car_negotiations WHERE player_id=%s AND car_id=%s", (pid, car["id"])).fetchone()
    if row:
        return row

    conn.execute("""
        INSERT INTO car_negotiations
        (player_id, car_id, current_price, original_price,
         inspected, updated_at, rounds, patience)
        VALUES (%s, %s, %s, %s, 0, %s, 0, %s)
        ON CONFLICT (player_id, car_id) DO NOTHING
    """, (pid, car["id"], car["price"], car["price"], now(), patience))

    return conn.execute("""
        SELECT * FROM car_negotiations
        WHERE player_id=%s AND car_id=%s
    """, (pid, car["id"])).fetchone()


def check_market_car(car):
    if not car or car["status"] != "market" or car["owner_id"] is not None:
        raise HTTPException(404, "Машина больше не продаётся")


def public_car(car):
    return {
        **{key: car.get(key)
           for key in ("id", "name", "year", "mileage", "condition",
                       "price", "description", "seller_name", "status",
                       "brand", "model", "body", "color", "color_hex", "city", "gearbox")},
        "plate": plates_routes.car_plate(car),
        "avg": market_avg(car, mine=car.get("owner_id") is not None),
    }


@app.post("/api/chat/open")
def api_chat_open(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db(quiet=True) as conn:
        car = get_car(conn, data.car_id)
        if not car:
            raise HTTPException(404, "Машина не найдена")

        closed = car["status"] != "market" or car["owner_id"] is not None
        blocked_row = conn.execute(
            "SELECT blocked FROM car_negotiations WHERE player_id=%s AND car_id=%s", (pid, data.car_id)
        ).fetchone()
        blocked = bool(blocked_row and blocked_row["blocked"])
        if closed or blocked:
            negotiation = conn.execute("""
                SELECT * FROM car_negotiations WHERE player_id=%s AND car_id=%s
            """, (pid, data.car_id)).fetchone()
            if not negotiation:
                check_market_car(car)
        else:
            check_price_level(conn, pid, int(car["price"]))
            negotiation = ensure_negotiation(conn, pid, car)

        messages = conn.execute("""
            SELECT id, sender, message, created_at FROM chat_messages
            WHERE player_id=%s AND car_id=%s ORDER BY id
        """, (pid, data.car_id)).fetchall()

        last_id = max([m["id"] for m in messages] or [0])
        conn.execute("""
            UPDATE car_negotiations SET hidden=0, last_read_message_id=GREATEST(last_read_message_id, %s)
            WHERE player_id=%s AND car_id=%s
        """, (last_id, pid, data.car_id))

        closed_text = ""
        if blocked and not closed:
            closed = True
            closed_text = f"{car['seller_name']} обиделся и больше не хочет с тобой разговаривать. Эту машину тебе не продадут."
        elif closed:
            closed_text = ("Ты купил эту машину." if car["owner_id"] == pid
                           else "Объявление снято с публикации — машину уже купили.")

        return {
            "closed": closed,
            "closed_text": closed_text,
            "car": public_car(car),
            "seller": seller_summary(conn, car.get("seller_id")),
            "price": negotiation["current_price"],
            "current_price": negotiation["current_price"],
            "inspected": bool(negotiation["inspected"]),
            "defects": (
                parse_defects(negotiation["found_defects"])
                if negotiation["found_defects"] is not None
                else parse_defects(car["hidden_defects"])
            ) if negotiation["inspected"] else [],
            "messages": [dict(item) for item in messages],
            "appointment": active_appointment(conn, pid, "buy", data.car_id),
            "exchange": exchange_view(conn, pid, car, negotiation) if not closed else None,
        }


SELLER_INSTRUCTIONS = {
    "argument": "Покупатель привёл дельный довод ({reason}). Признай это и уступи: новая цена {price} рублей.",
    "need_reason": "Покупатель просит скинуть, но не объясняет почему. Цену не снижай ({price} рублей). "
                   "Спроси, с чего бы тебе уступать, — пусть назовёт конкретную причину.",
    "repeat": "Покупатель повторяет довод, который ты уже учёл в цене. Скажи, что это уже учтено, цена {price} рублей.",
    "rude": "Покупатель нагрубил. Сделай ему замечание и попроси общаться нормально. Цена {price} рублей.",
    "rude_up": "Покупатель нагрубил, и тебе это неприятно. Холодно скажи, что для него цена теперь {price} рублей.",
    "apology": "Покупатель извинился. Прими извинения, оттаивай. Цена {price} рублей.",
    "bluff": "Покупатель выдумывает недостаток, которого у машины нет. Не соглашайся, скажи что это неправда. Цена {price} рублей.",
    "blocked": "Покупатель тебя оскорбил. Ты больше не хочешь иметь с ним дела: резко скажи, что продавать ему не будешь, и прекрати разговор. Сумм не называй.",
    "none": "Покупатель не торгуется. Ответь на его вопрос, цена {price} рублей.",
    "high": "Покупатель готов заплатить не меньше цены. Подтверди цену {price} рублей.",
    "insult": "Покупатель предложил смешную сумму. Вежливо, но твёрдо откажи. Цена остаётся {price} рублей.",
    "accepted": "Ты согласился на цену покупателя: {price} рублей. Подтверди её.",
    "counter": "Ты немного уступаешь. Назови новую цену: {price} рублей.",
    "final": "Ты больше не уступаешь. Скажи, что {price} рублей — окончательная цена.",
}


@app.post("/api/chat/{car_id}")
def api_chat_send(
    car_id: int,
    data: MessageInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)
    message = data.message.strip()[:1000]

    if not message:
        raise HTTPException(400, "Напиши сообщение")

    with busy(("seller", pid, car_id)):
        # ---------- ШАГ 0: читаем и оцениваем сообщение (тон, доводы) ----------
        with db(quiet=True) as conn:
            car = get_car(conn, car_id)
            check_market_car(car)
            negotiation = ensure_negotiation(conn, pid, car)
            if negotiation["blocked"]:
                raise HTTPException(403, f"{car['seller_name']} не хочет с тобой разговаривать")
            # Обмен уже оценён: любая названная сумма — это доплата, а не цена его машины.
            if negotiation.get("exchange_state") == "appraised":
                low = message.lower().replace("ё", "е")
                cur_d = int(negotiation["current_price"]) - int(negotiation.get("exchange_appraisal") or 0)
                amount = parse_price(message, abs(cur_d) or None) if (has_price_intent(message) or "доплат" in low) else None
                if amount is not None:
                    to_me = re.search(r"\bмне\b|доплатите|доплатишь|вы доплат|ты доплат", low) is not None
                    res = exchange_bargain(conn, pid, car, -amount if to_me else amount, said=message)
                    return {"reply": res["reply"], "price": res["price"], "current_price": res["price"],
                            "negotiation_result": res["decision"], "surcharge": res["surcharge"],
                            "appraisal": res["appraisal"], "exchange": True, "blocked": False}

        character = haggle.seller_character(car_id)
        found0 = (parse_defects(negotiation["found_defects"]) if negotiation["found_defects"] is not None
                  else parse_defects(car["hidden_defects"])) if negotiation["inspected"] else []
        valid = seller_args(car, found0, negotiation["inspected"])
        facts = (f"{car['name']} {car['year']} г., пробег {car['mileage']} км, состояние {car['condition']}. "
                 f"Найдено на осмотре: {', '.join(found0) if found0 else 'ничего / осмотра не было'}.")
        verdict = haggle.classify(ai_quick, message, "покупатель (сбивает цену у продавца)", facts, valid,
                                  "снизить цену")

        # ---------- ШАГ 1: решение сервера ----------
        with db(quiet=True) as conn:
            car = get_car(conn, car_id)
            check_market_car(car)

            negotiation = ensure_negotiation(conn, pid, car)
            minimum = int(negotiation["min_price"] or car["min_price"])

            new_price, result, reason, upd = seller_decide(message, verdict, negotiation, minimum, character)
            if result not in ("blocked", "rude", "rude_up", "accepted") and negotiation.get("exchange_state") != "appraised":
                said = conn.execute("""SELECT sender, message FROM chat_messages WHERE player_id=%s AND car_id=%s
                                       ORDER BY id DESC LIMIT 30""", (pid, car_id)).fetchall()[::-1]
                promised = seller_promised(said, message, new_price)
                if promised and upd.get("mood", 0) >= 0:
                    new_price, result, reason = promised, "accepted", ""
            rounds = int(negotiation["rounds"]) + (1 if result in ("counter", "argument", "accepted") else 0)

            conn.execute("""
                UPDATE car_negotiations
                SET current_price=%s, rounds=%s, updated_at=%s,
                    mood=%s, used_args=COALESCE(%s, used_args),
                    weak_pushes=COALESCE(%s, weak_pushes), blocked=COALESCE(%s, blocked)
                WHERE player_id=%s AND car_id=%s
            """, (new_price, rounds, now(), upd.get("mood", 0), upd.get("used_args"),
                  upd.get("weak_pushes"), upd.get("blocked"), pid, car_id))

            if result == "blocked":
                conn.execute("""
                    UPDATE appointments SET status='cancelled'
                    WHERE player_id=%s AND kind='buy' AND car_id=%s
                      AND status IN ('scheduled', 'arrived', 'inspecting')
                """, (pid, car_id))

            conn.execute("""
                INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                VALUES (%s, %s, 'player', %s, %s)
            """, (pid, car_id, message, now()))

            history = conn.execute("""
                SELECT sender, message FROM chat_messages
                WHERE player_id=%s AND car_id=%s ORDER BY id
            """, (pid, car_id)).fetchall()
            at_meeting = conn.execute("""
                SELECT 1 FROM appointments WHERE player_id=%s AND kind='buy' AND car_id=%s
                  AND status IN ('arrived', 'inspecting') LIMIT 1
            """, (pid, car_id)).fetchone() is not None

        defects = parse_defects(car["hidden_defects"])
        found = (
            parse_defects(negotiation["found_defects"])
            if negotiation["found_defects"] is not None else defects
        ) if negotiation["inspected"] else []
        still_hidden = [item for item in defects if item not in found]

        defects_text = ""

        if found:
            defects_text += (
                f"Покупатель уже осмотрел машину и знает о проблемах: "
                f"{', '.join(found)}. Не отрицай их. "
            )

        if still_hidden:
            defects_text += (
                "У машины есть и другие скрытые проблемы, но ты о них сам не рассказываешь. "
                "Если спросят прямо — уходи от ответа. "
            )

        if not defects:
            defects_text = "Машина без скрытых проблем. "

        mood_now = upd.get("mood", 0)
        prompt = (
            f"Ты — {car['seller_name']}, частный продавец автомобиля "
            f"{car['name']} {car['year']} года. Пробег: {car['mileage']} км. "
            f"Состояние: {car['condition']}. "
            f"Описание: {car['description'] or 'нет'}. "
            + haggle.char(character)["style"] + haggle.gender_hint(car["seller_name"]) + " "
            + ("Ты сейчас раздражён этим покупателем. " if mood_now < 0 else "")
            + ("В объявлении ты написал: обмен уместен. " if car.get("exchange") == "yes" else
               "В объявлении ты написал: без обменов. " if car.get("exchange") == "no" else "")
            + exchange_seller_note(negotiation)
            + ("Вы с покупателем прямо сейчас встретились вживую — идёт осмотр, он стоит рядом с машиной. "
               "Не предлагай встретиться или посмотреть машину: вы уже на месте. " if at_meeting else "")
            + defects_text
            + SELLER_INSTRUCTIONS[result].format(price=new_price, reason=reason)
            + " Не называй других сумм и не соглашайся на другую цену. Машина ещё не продана: сделка оформляется только кнопкой "
            "«Купить» в приложении. Не говори, что вы всё оформили, и не поздравляй с покупкой — если покупатель готов, "
            + ("скажи нажать «Купить». " if negotiation["inspected"] else "позови его сначала на осмотр. ")
            + ("" if at_meeting else "Время встречи сам не назначай: если покупатель хочет посмотреть машину, "
               "предложи ему выбрать время осмотра в приложении. ")
            + 
            "Общайся как живой человек. Пиши по-русски, 1–3 коротких предложения."
        ) + nickname_hint(pid)

        fallback = {
            "blocked": "Знаете что, я вам продавать не буду. Всего доброго.",
            "need_reason": f"А с чего мне скидывать? Назовите причину. Пока цена — {money_text(new_price)} ₽.",
            "argument": f"Справедливо. Ладно, {money_text(new_price)} ₽.",
            "rude": f"Давайте без грубостей. Цена — {money_text(new_price)} ₽.",
            "rude_up": f"С таким тоном — {money_text(new_price)} ₽.",
            "accepted": f"Договорились, {money_text(new_price)} ₽.",
            "insult": f"Нет, это несерьёзно. Цена — {money_text(new_price)} ₽.",
            "final": f"{money_text(new_price)} ₽ — это моя последняя цена.",
        }.get(result, f"Цена — {money_text(new_price)} ₽. Что ещё хотите узнать?")
        if negotiation.get("exchange_state") == "appraised" and negotiation.get("exchange_appraisal") is not None \
                and result not in ("blocked", "rude", "rude_up"):
            ph = surcharge_phrase(new_price - int(negotiation["exchange_appraisal"]))
            fallback = (f"Ладно, учту. Тогда {ph}." if result in ("argument", "counter", "accepted")
                        else f"По обмену так: {ph}.")

        # ---------- ШАГ 2: ответ ИИ ----------
        reply = get_ai_reply(prompt, history[:-1], message, ai_sender="seller", fallback=fallback)

        allowed = [new_price, negotiation["original_price"]]
        if negotiation.get("exchange_state") == "appraised" and negotiation.get("exchange_appraisal") is not None:
            allowed += [int(negotiation["exchange_appraisal"]), abs(new_price - int(negotiation["exchange_appraisal"]))]
        asked = offered_price(message)
        if reply_mentions_wrong_price(reply, allowed):
            reply = fallback
        elif claims_sold(reply):
            reply = (f"Цена — {money_text(new_price)} ₽. Готов забрать — жми «Купить»." if negotiation["inspected"]
                     else f"Цена — {money_text(new_price)} ₽. Сначала приезжай на осмотр.")
        elif asked is not None and asked < new_price and claims_agreement(reply):
            reply = fallback          # игрок назвал меньше, решения уступить не было, а ИИ «согласился»

        # ---------- ШАГ 3: сохраняем ----------
        with db(quiet=True) as conn:
            conn.execute("""
                INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                VALUES (%s, %s, 'seller', %s, %s)
            """, (pid, car_id, reply, now()))
            conn.execute("""
                UPDATE car_negotiations SET hidden=0,
                    last_read_message_id=(SELECT COALESCE(MAX(id), 0) FROM chat_messages
                                           WHERE player_id=%s AND car_id=%s)
                WHERE player_id=%s AND car_id=%s
            """, (pid, car_id, pid, car_id))

    swap = negotiation.get("exchange_state") == "appraised" and negotiation.get("exchange_appraisal") is not None
    return {
        "reply": reply,
        "price": new_price,
        "current_price": new_price,
        "negotiation_result": result,
        "blocked": result == "blocked",
        **({"exchange": True, "appraisal": int(negotiation["exchange_appraisal"]),
            "surcharge": new_price - int(negotiation["exchange_appraisal"])} if swap else {}),
    }


def chat_car_city(conn, chat_id):
    return appointment_city(conn, "sell", chat_id)


def do_seller_inspection(conn, pid, car):
    require_presence(conn, pid, car.get("city"), "Осмотр")
    negotiation = ensure_negotiation(conn, pid, car)
    tools = player_tools(conn, pid)
    all_defects = parse_defects(car["hidden_defects"])
    old_price = int(negotiation["current_price"])
    price = old_price

    if not negotiation["inspected"]:
        # Без инструментов часть проблем не заметить.
        defects = visible_defects(all_defects, tools)
        minimum = int(car["min_price"])

        haggle_on = [d for d in defects if d != electric.NO_START]   # «не заводится» уже в цене объявления
        if haggle_on:
            # Найденные проблемы — повод для торга.
            minimum = round_price(minimum * (1 - 0.04 * len(haggle_on)))
            price = max(minimum, round_price(price * (1 - 0.03 * len(haggle_on))))

        conn.execute("""
            UPDATE car_negotiations
            SET inspected=1, min_price=%s, current_price=%s, updated_at=%s, found_defects=%s
            WHERE player_id=%s AND car_id=%s
        """, (minimum, price, now(), json.dumps(defects, ensure_ascii=False), pid, car["id"]))
        progress.track(conn, pid, "inspect")

        note = (
            "🔍 Осмотр: " + "; ".join(defects) + ". Продавец снизил цену до "
            + money_text(price) + " ₽."
            if defects else
            "🔍 Осмотр: серьёзных проблем не найдено."
        )

        conn.execute("""
            INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
            VALUES (%s, %s, 'system', %s, %s)
        """, (pid, car["id"], note, now()))
    else:
        defects = (
            parse_defects(negotiation["found_defects"])
            if negotiation["found_defects"] is not None
            else all_defects
        )

        # Вернулся с новым инструментом — нашёл то, что раньше не было видно.
        current = visible_defects(all_defects, tools)
        newly = [item for item in current if item not in defects]
        gone = [item for item in defects if item not in current]  # «причина неизвестна» → точный диагноз
        extra = len(newly) - len(gone)

        if newly:
            defects = current
            minimum = int(negotiation["min_price"] or car["min_price"])

            if extra > 0:
                minimum = round_price(minimum * (1 - 0.04 * extra))
                price = max(minimum, round_price(price * (1 - 0.03 * extra)))

            conn.execute("""
                UPDATE car_negotiations
                SET min_price=%s, current_price=%s, updated_at=%s, found_defects=%s
                WHERE player_id=%s AND car_id=%s
            """, (minimum, price, now(), json.dumps(defects, ensure_ascii=False), pid, car["id"]))

            note = "🔍 Повторная проверка: " + "; ".join(newly) + "."

            if price < old_price:
                note += " Продавец снизил цену до " + money_text(price) + " ₽."

            conn.execute("""
                INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                VALUES (%s, %s, 'system', %s, %s)
            """, (pid, car["id"], note, now()))

    if defects and price < old_price:
        message = (
            f"Да, есть такое… ({', '.join(lower_first(item) for item in defects)}). "
            f"Ладно, уступлю: {money_text(price)} ₽."
        )
    elif defects:
        message = f"Ну да, машина не новая. Цена — {money_text(price)} ₽."
    else:
        message = f"Как видите, машина в порядке. Цена — {money_text(price)} ₽."

    return {
        "defects": defects,
        "stages": build_stages(defects),
        "price": price,
        "old_price": old_price,
        "message": message,
        "condition": car["condition"],
        "mileage": car["mileage"],
        "description": car["description"],
        "tools": sorted(tools),
        "paint": paint_report(car) if "thickness" in tools else None,
        "scan": scan_report(car) if "scanner" in tools else None,
        "volt": electric.quick_report(car["id"], all_defects) if electric.TOOL in tools else None,
        "nostart": electric.NO_START in all_defects,
    }


def do_buy(conn, pid, car_id):
    # Блокируем машину: два игрока не купят её одновременно.
    car = get_car(conn, car_id, lock=True)

    if not car or car["status"] != "market" or car["owner_id"] is not None or pid in (car.get("hidden_from") or []):
        raise HTTPException(404, "Автомобиль уже недоступен")
    require_presence(conn, pid, car.get("city"), "Покупка")

    negotiation = conn.execute("""
        SELECT * FROM car_negotiations
        WHERE player_id=%s AND car_id=%s
    """, (pid, car_id)).fetchone()

    if not negotiation or not negotiation["inspected"]:
        raise HTTPException(400, "Сначала осмотри автомобиль")

    if negotiation["blocked"]:
        raise HTTPException(403, "Продавец отказался продавать тебе эту машину")

    final_price = int(negotiation["current_price"])
    check_can_buy(conn, pid, final_price, museum=bool(car.get("legend")))

    # Списание с проверкой баланса одной командой — двойная покупка невозможна.
    paid = conn.execute("""
        UPDATE players SET balance=balance-%s
        WHERE id=%s AND balance>=%s
        RETURNING balance
    """, (final_price, pid, final_price)).fetchone()

    if not paid:
        raise HTTPException(400, "Недостаточно денег")

    fork_listing(conn, pid, car_id)        # у других игроков это объявление остаётся
    conn.execute("""
        UPDATE cars
        SET owner_id=%s, status='owned', spot=NULL, purchase_price=%s, known_defects=%s, hidden_from='{}',
            -- дальше машина стоит как в среднем на рынке, а не сколько просил продавец (у битой цена целой — в wreck)
            price=CASE WHEN wreck IS NULL THEN COALESCE(market_price, price) ELSE price END
        WHERE id=%s
    """, (pid, final_price, negotiation["found_defects"], car_id))

    conn.execute("""
        UPDATE appointments SET status='cancelled'
        WHERE kind='buy' AND car_id=%s AND status IN ('scheduled', 'arrived', 'inspecting')
    """, (car_id,))
    museum = None
    if car.get("legend"):
        empire_routes.put_in_museum(conn, pid, car["legend"], car_id)
        museum = empire_routes.legend_slot(car["legend"])

    progress.track(conn, pid, "buy")
    progress.track(conn, pid, "buy_price", final_price, mode="max")
    xp_reward(conn, pid, 40 * war.perk_k(conn, pid, "xp"))
    log_transaction(conn, pid, "buy", f"Покупка: {car['name']}", -final_price, car_id=car_id)
    add_notification(conn, pid, f"Ты купил {car['name']} за {money_text(final_price)} ₽")

    # Продавец оставит отзыв о тебе как о покупателе (придёт чуть позже).
    original = int(negotiation["original_price"] or car["price"] or final_price)
    discount = 1 - final_price / max(1, original)
    stars, rtags, rtext = reviews.review_after_buy(car.get("seller_name") or "Продавец", car["name"],
                                                   int(negotiation["mood"] or 0), discount,
                                                   int(negotiation.get("weak_pushes") or 0))
    reviews.add_player_review(conn, pid, car.get("seller_name") or "Продавец", "seller", stars, rtags, rtext,
                              f"Купил у него {car['name']}", car_id, random.uniform(1, 3))
    seller_row = conn.execute("SELECT id, name, rating FROM sellers WHERE id=%s", (car.get("seller_id"),)).fetchone() \
        if car.get("seller_id") else None

    return {
        "ok": True,
        "price": final_price,
        "museum": museum,
        "message": (f"🏛️ {car['name']} куплена за {money_text(final_price)} ₽: она в гараже и на постаменте в музее"
                    if museum is not None else f"Автомобиль куплен за {money_text(final_price)} ₽"),
        "review_seller": {"car_id": car_id, "car_name": car["name"], "seller_id": seller_row["id"],
                          "name": seller_row["name"], "rating": round(float(seller_row["rating"]), 1)} if seller_row else None,
    }


@app.post("/api/inspect")
def api_inspect(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        car = get_car(conn, data.car_id)
        check_market_car(car)
        return {"ok": True, **do_seller_inspection(conn, pid, car)}


@app.post("/api/buy")
@retry_deadlock
def api_buy(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        return do_buy(conn, pid, data.car_id)


# ---------------------------------------------------------
# ОБМЕН АВТО
# ---------------------------------------------------------
# В объявлении продавец пишет: «рассмотрю обмен», «без обменов» или ничего.
# Игрок прикрепляет к переписке свою машину (на дорогие — несколько) и называет доплату.
# Продавец решает, смотреть ли вообще: «обмен уместен» — 80%, не указано — 50%, «без обмена» — никогда.
# Если согласен — встреча на осмотр: игрок смотрит его машину, он — машину игрока (её надо пригнать
# в город продавца). Продавец оценивает её ниже рынка, дальше торг уже за доплату.

EXCHANGE_CHANCE = {"yes": 0.8, None: 0.5, "no": 0.0}


def pick_exchange_flag():
    r = random.random()
    return "yes" if r < 0.3 else "no" if r < 0.55 else "none"


def exchange_limit(price):
    """Сколько машин можно отдать в зачёт: на дорогие — несколько."""
    price = int(price or 0)
    return 1 if price < 700_000 else 2 if price < 2_000_000 else 3


def exchange_cash_cap(price):
    """Больше этого продавец сам доплатить не может — у частника нет лишних миллионов."""
    return max(30_000, round_price(int(price) * 0.35, 5000))


def surcharge_phrase(d, who="seller"):
    d = int(d)
    if abs(d) < 1000:
        return "меняемся без доплаты"
    if who == "seller":
        return f"с вас доплата {money_text(d)} ₽" if d > 0 else f"я вам доплачиваю {money_text(-d)} ₽"
    return f"моя доплата {money_text(d)} ₽" if d > 0 else f"с вас доплата мне {money_text(-d)} ₽"


def own_worth(car):
    """Своя машина: средний рынок (avg), сколько она стоит сейчас с известными поломками и ремонтом (worth), за сколько куплена."""
    car = dict(car)
    known = car["known_defects"] if car.get("known_defects") is not None else car.get("hidden_defects")
    return {"avg": market_avg(car, mine=True), "worth": nice_price(car_value({**car, "hidden_defects": known})),
            "bought": int(car["purchase_price"]) if car.get("purchase_price") is not None else None}


def exchange_car_row(conn, pid, car_id):
    # Музейные легенды в обмен не отдаются.
    return conn.execute("SELECT * FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned','listed') AND legend IS NULL AND quest IS NULL",
                        (car_id, pid)).fetchone()


def exchange_car_brief(car, found=None):
    item = {k: car.get(k) for k in ("id", "name", "year", "mileage", "condition", "body", "color", "color_hex",
                                    "brand", "model", "city")}
    item["value"] = car_value(dict(car))
    if found is not None:
        item["found"] = found
    return item


def neg_exchange_ids(neg):
    try:
        return [int(x) for x in json.loads(neg.get("exchange_cars") or "[]")]
    except (TypeError, ValueError):
        return []


def exchange_view(conn, pid, car, neg):
    """Что видит игрок в переписке: какие машины предложены, что решил продавец, итоговая доплата."""
    if not neg:
        return {"flag": car.get("exchange"), "state": None, "limit": exchange_limit(car["price"])}
    ids = neg_exchange_ids(neg)
    found = json.loads(neg.get("exchange_found") or "{}")
    cars = []
    for cid in ids:
        row = conn.execute("SELECT * FROM cars WHERE id=%s", (cid,)).fetchone()
        if row:
            brief = exchange_car_brief(row, found.get(str(cid)) if found else None)
            brief["mine"] = row["owner_id"] == pid
            brief["here"] = row["city"] == car.get("city") and car_arrived(row)
            cars.append(brief)
    state = neg.get("exchange_state")
    price = int(neg["current_price"])
    view = {
        "flag": car.get("exchange"), "state": state, "limit": exchange_limit(car["price"]),
        "cars": cars, "wish": neg.get("exchange_wish"), "price": price, "city": car.get("city"),
    }
    if state == "appraised" and neg.get("exchange_appraisal") is not None:
        view["appraisal"] = int(neg["exchange_appraisal"])
        view["surcharge"] = price - int(neg["exchange_appraisal"])
    elif state == "offered" and cars:
        view["estimate"] = price - round_price(sum(c["value"] for c in cars) * 0.82, 5000)
    return view


def exchange_seller_note(neg):
    """Подсказка ИИ-продавцу, чтобы в переписке он не противоречил обмену."""
    state = neg.get("exchange_state") if neg else None
    if state == "refused":
        return "Покупатель предлагал обмен — ты отказался, тебе нужны только деньги. "
    if state == "offered":
        return ("Покупатель предложил обмен на свою машину с доплатой; ты согласился посмотреть его машину "
                "на осмотре, точную доплату назовёшь после осмотра. ")
    if state == "appraised":
        d = int(neg["current_price"]) - int(neg.get("exchange_appraisal") or 0)
        return (f"Вы договариваетесь об обмене: ты уже осмотрел машину покупателя и оценил её в "
                f"{money_text(neg.get('exchange_appraisal') or 0)} рублей; сейчас {surcharge_phrase(d)}. ")
    return ""


@app.get("/api/exchange/options")
def api_exchange_options(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        car = get_car(conn, car_id)
        check_market_car(car)
        neg = ensure_negotiation(conn, pid, car)
        chosen = set(neg_exchange_ids(neg))
        rows = conn.execute("SELECT * FROM cars WHERE owner_id=%s AND status IN ('owned','listed') ORDER BY id DESC",
                            (pid,)).fetchall()
        cars = []
        for row in rows:
            item = exchange_car_brief(row)
            reason = None
            if not car_arrived(row):
                reason = "Сейчас в пути"
            if row.get("legend"):
                reason = "🏛️ Музейную легенду можно продать только игрокам"
            if row.get("quest"):
                reason = "🏚️ Готовится в музей — не продаётся"
            item["far"] = row["city"] != car.get("city")
            item["listed"] = row["status"] == "listed"
            item["ok"] = reason is None
            item["reason"] = reason
            item["chosen"] = row["id"] in chosen
            cars.append(item)
        return {"limit": exchange_limit(car["price"]), "flag": car.get("exchange"), "price": int(neg["current_price"]),
                "city": car.get("city"), "cars": cars, "state": neg.get("exchange_state"),
                "wish": neg.get("exchange_wish")}


class ExchangeOfferInput(BaseModel):
    car_ids: list[int]
    surcharge: int = 0      # + игрок доплачивает, − доплачивают игроку


@app.post("/api/exchange/{car_id}/offer")
def api_exchange_offer(car_id: int, data: ExchangeOfferInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    ids = list(dict.fromkeys(int(x) for x in data.car_ids))
    if not ids:
        raise HTTPException(400, "Выбери машину для обмена")
    with busy(("seller", pid, car_id)):
        with db() as conn:
            car = get_car(conn, car_id)
            check_market_car(car)
            neg = ensure_negotiation(conn, pid, car)
            if neg["blocked"]:
                raise HTTPException(403, f"{car['seller_name']} не хочет с тобой разговаривать")
            if neg.get("exchange_state") == "appraised":
                raise HTTPException(400, "Продавец уже оценил твою машину — торгуйтесь за доплату на осмотре")
            limit = exchange_limit(car["price"])
            if len(ids) > limit:
                raise HTTPException(400, f"За эту машину можно предложить не больше {limit} "
                                         f"{'машины' if limit == 1 else 'машин'}")
            mine = []
            for cid in ids:
                row = exchange_car_row(conn, pid, cid)
                if not row:
                    raise HTTPException(404, "Этой машины уже нет в твоём гараже")
                mine.append(row)
            names = ", ".join(f"{c['name']} {c['year']}" for c in mine)
            wish = int(data.surcharge)
            player_text = f"🔁 Предлагаю обмен на мою {names}" + (
                "" if abs(wish) < 1000 else f" — {surcharge_phrase(wish, 'player')}") + ". Рассмотрите?"

            flag = car.get("exchange")
            state = neg.get("exchange_state")
            total = sum(car_value(dict(c)) for c in mine)
            price = int(neg["current_price"])
            if state == "refused":
                reply = random.choice(["Я же говорил — обмен не рассматриваю. Только деньги.",
                                       "Нет, обмен не интересен, я уже сказал."])
            elif flag == "no":
                state = "refused"
                reply = random.choice(["В объявлении же написано — без обменов. Только продажа.",
                                       "Нет, обмен не интересует. Мне нужны деньги.",
                                       "Без обменов, извините. Только за деньги."])
            elif state != "offered" and random.random() >= EXCHANGE_CHANCE.get(flag, 0.5):
                state = "refused"
                reply = random.choice(["Не, обмен не рассматриваю — мне вторая машина ни к чему.",
                                       "Спасибо, но мне нужны именно деньги. Обмен не интересен.",
                                       f"Честно, {mine[0]['name']} мне не нужна. Только продажа.",
                                       "Нет, на обмен не пойду. Если за деньги — пожалуйста."])
            else:
                state = "offered"
                estimate = price - round_price(total * 0.82, 5000)
                cap = exchange_cash_cap(price)
                if -estimate > cap:
                    reply = (f"Ваша машина дороже моей, а доплатить я смогу максимум {money_text(cap)} ₽. "
                             f"Если устраивает — приезжайте, посмотрю.")
                else:
                    pre = ("ровный обмен" if abs(estimate) < 10_000 else
                           f"с вас доплата где-то {money_text(estimate)} ₽" if estimate > 0 else
                           f"доплачу вам где-то {money_text(-estimate)} ₽")
                    reply = random.choice([
                        f"Можно рассмотреть. Приезжайте на ней — я посмотрю вашу, вы мою. Предварительно {pre}, "
                        f"точно скажу после осмотра.",
                        f"Давайте посмотрим. Пригоните машину на осмотр — оценю на месте. На глаз {pre}.",
                        f"Обмен можно. Только машину надо смотреть вживую: приезжайте на ней. Пока прикидываю — {pre}.",
                    ])
                    if len(mine) > 1:
                        reply += " Обе привозите." if len(mine) == 2 else " Все привозите."
            conn.execute("""
                UPDATE car_negotiations SET exchange_cars=%s, exchange_state=%s, exchange_wish=%s, updated_at=%s
                WHERE player_id=%s AND car_id=%s
            """, (json.dumps(ids), state, wish, now(), pid, car_id))
            for sender, text in (("player", player_text), ("seller", reply)):
                conn.execute("""
                    INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                    VALUES (%s, %s, %s, %s, %s)
                """, (pid, car_id, sender, text, now()))
            neg = ensure_negotiation(conn, pid, car)
            return {"ok": True, "state": state, "reply": reply, "player_text": player_text,
                    "exchange": exchange_view(conn, pid, car, neg)}


@app.post("/api/exchange/{car_id}/cancel")
def api_exchange_cancel(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        car = get_car(conn, car_id)
        check_market_car(car)
        neg = ensure_negotiation(conn, pid, car)
        refused = neg.get("exchange_state") == "refused"
        conn.execute("""
            UPDATE car_negotiations SET exchange_cars=NULL, exchange_state=%s, exchange_appraisal=NULL,
                   exchange_appraisal_max=NULL, exchange_found=NULL, exchange_wish=NULL
            WHERE player_id=%s AND car_id=%s
        """, ("refused" if refused else None, pid, car_id))
        if neg.get("exchange_state") in ("offered", "appraised"):
            for sender, text in (("player", "Давайте без обмена — просто куплю за деньги."),
                                 ("seller", "Хорошо, без обмена так без обмена.")):
                conn.execute("""
                    INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                    VALUES (%s, %s, %s, %s, %s)
                """, (pid, car_id, sender, text, now()))
        return {"ok": True, "exchange": exchange_view(conn, pid, car, ensure_negotiation(conn, pid, car))}


def exchange_appraise(conn, pid, car):
    """Продавец осматривает машину(ы) игрока на встрече. Повторный вызов возвращает ту же оценку."""
    neg = ensure_negotiation(conn, pid, car)
    state = neg.get("exchange_state")
    if state not in ("offered", "appraised"):
        return None
    ids = neg_exchange_ids(neg)
    rows = [exchange_car_row(conn, pid, cid) for cid in ids]
    gone = [cid for cid, r in zip(ids, rows) if not r]
    rows = [r for r in rows if r]
    far = [r for r in rows if r["city"] != car.get("city") or not car_arrived(r)]
    if gone or not rows or far:
        names = ", ".join(r["name"] for r in far) or "машину"
        where = f"{far[0]['city']}" if far else ""
        text = (f"А машину на обмен вы не привезли? {names.capitalize() if far else 'Машины'} тут нет"
                + (f" — она в городе {where}" if where and far[0]["city"] != car.get("city") else "")
                + ". Без неё обмен не получится — могу продать только за деньги.")
        last = conn.execute("SELECT message FROM chat_messages WHERE player_id=%s AND car_id=%s ORDER BY id DESC LIMIT 1",
                            (pid, car["id"])).fetchone()
        if not last or last["message"] != text:
            conn.execute("INSERT INTO chat_messages (player_id, car_id, sender, message, created_at) VALUES (%s,%s,'seller',%s,%s)",
                         (pid, car["id"], text, now()))
        return {"missing": True, "message": text, "city": car.get("city"),
                "cars": [exchange_car_brief(r) for r in far]}

    price = int(neg["current_price"])
    if state == "appraised" and neg.get("exchange_appraisal") is not None:
        found = json.loads(neg.get("exchange_found") or "{}")
        appraisal = int(neg["exchange_appraisal"])
        fresh = False
    else:
        found, appraisal, amax = {}, 0, 0
        rng = random.Random(f"ex:{pid}:{car['id']}:{','.join(map(str, ids))}")
        k0, kmax = rng.uniform(0.81, 0.87), rng.uniform(0.92, 0.96)
        for r in rows:
            seen = visible_defects(parse_defects(r["hidden_defects"]), set())   # частник смотрит «на глаз»
            found[str(r["id"])] = seen
            v = car_value(dict(r))
            appraisal += v * k0
            amax += v * kmax
        appraisal, amax = round_price(appraisal, 5000), round_price(amax, 5000)
        minimum = int(neg["min_price"] or car["min_price"])
        cap = exchange_cash_cap(price)
        amax = min(amax, minimum + cap)          # сверх этого продавцу доплачивать нечем
        appraisal = min(appraisal, amax, price + cap)
        conn.execute("""
            UPDATE car_negotiations SET exchange_state='appraised', exchange_appraisal=%s, exchange_appraisal_max=%s,
                   exchange_found=%s, exchange_rounds=0 WHERE player_id=%s AND car_id=%s
        """, (appraisal, amax, json.dumps(found, ensure_ascii=False), pid, car["id"]))
        fresh = True

    d = price - appraisal
    parts = []
    for r in rows:
        seen = found.get(str(r["id"])) or []
        parts.append(f"{r['name']} — " + (", ".join(lower_first(x) for x in seen) if seen else "по ней вопросов нет"))
    message = (("Посмотрел вашу: " if len(rows) == 1 else "Посмотрел ваши: ") + "; ".join(parts)
               + f". В зачёт беру за {money_text(appraisal)} ₽. Итого {surcharge_phrase(d)}.")
    if fresh:
        conn.execute("INSERT INTO chat_messages (player_id, car_id, sender, message, created_at) VALUES (%s,%s,'seller',%s,%s)",
                     (pid, car["id"], message, now()))
        conn.execute("INSERT INTO chat_messages (player_id, car_id, sender, message, created_at) VALUES (%s,%s,'system',%s,%s)",
                     (pid, car["id"], f"🔁 Продавец оценил твою машину в {money_text(appraisal)} ₽ · {surcharge_phrase(d)}", now()))
    return {
        "cars": [{**exchange_car_brief(r, found.get(str(r["id"])) or []),
                  "stages": build_stages(found.get(str(r["id"])) or [])} for r in rows],
        "appraisal": appraisal, "price": price, "surcharge": d, "message": message, "fresh": fresh,
    }


EXCHANGE_PHRASES = {
    "high": "Договорились: {d}.",
    "accepted": "Ладно, по рукам: {d}.",
    "counter": "Давайте так: {d}.",
    "insult": "Нет, это несерьёзно. {D}.",
    "final": "Больше не уступлю: {d}.",
    "none": "{D}.",
}


def exchange_bargain(conn, pid, car, surcharge, said=None):
    neg = ensure_negotiation(conn, pid, car)
    if neg.get("exchange_state") != "appraised":
        raise HTTPException(400, "Сначала продавец должен осмотреть твою машину")
    price, a = int(neg["current_price"]), int(neg["exchange_appraisal"])
    amax = max(a, int(neg.get("exchange_appraisal_max") or a))
    minimum = int(neg["min_price"] or car["min_price"])
    cap = exchange_cash_cap(price)
    # Торг за доплату сводим к обычному торгу за «цену»: E = доплата + максимальная оценка.
    cur_e = price - a + amax
    min_e = max(minimum, amax - cap, 1000)
    min_e = min(min_e, cur_e)
    new_e, result, rounds = negotiate_price(str(int(surcharge) + amax), cur_e, min_e,
                                            int(neg.get("exchange_rounds") or 0), int(neg["patience"]) + 1)
    delta = max(0, cur_e - new_e)
    da = min(delta, amax - a)
    a += da
    price -= delta - da
    conn.execute("""
        UPDATE car_negotiations SET current_price=%s, exchange_appraisal=%s, exchange_rounds=%s, updated_at=%s
        WHERE player_id=%s AND car_id=%s
    """, (price, a, rounds, now(), pid, car["id"]))
    d = price - a
    phrase = surcharge_phrase(d)
    reply = EXCHANGE_PHRASES.get(result, "{D}.").format(d=phrase, D=phrase[0].upper() + phrase[1:])
    for sender, text in (("player", said or f"Давайте так: {surcharge_phrase(int(surcharge), 'player')}?"), ("seller", reply)):
        conn.execute("INSERT INTO chat_messages (player_id, car_id, sender, message, created_at) VALUES (%s,%s,%s,%s,%s)",
                     (pid, car["id"], sender, text, now()))
    return {"ok": True, "decision": result, "price": price, "appraisal": a, "surcharge": d,
            "accepted": result in ("accepted", "high"), "finished": False, "reply": reply}


def do_exchange(conn, pid, car_id):
    car = get_car(conn, car_id, lock=True)
    if not car or car["status"] != "market" or car["owner_id"] is not None:
        raise HTTPException(404, "Автомобиль уже недоступен")
    require_presence(conn, pid, car.get("city"), "Обмен")
    neg = conn.execute("SELECT * FROM car_negotiations WHERE player_id=%s AND car_id=%s FOR UPDATE",
                       (pid, car_id)).fetchone()
    if not neg or neg.get("exchange_state") != "appraised" or not neg["inspected"]:
        raise HTTPException(400, "Обмен возможен после обоюдного осмотра")
    if neg["blocked"]:
        raise HTTPException(403, "Продавец отказался иметь с тобой дело")
    cap = progress.price_cap(player_level(conn, pid))
    if cap is not None and int(car["price"]) >= cap:
        raise HTTPException(403, f"🔒 Машины за {money_text(car['price'])} ₽ откроются на "
                                 f"{progress.level_for_price(int(car['price']))} уровне")
    ids = neg_exchange_ids(neg)
    rows = []
    for cid in ids:
        r = conn.execute("SELECT * FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned','listed') FOR UPDATE",
                         (cid, pid)).fetchone()
        if not r:
            raise HTTPException(409, "Одной из машин для обмена уже нет в гараже")
        if r["city"] != car.get("city") or not car_arrived(r):
            raise HTTPException(400, f"{r['name']} должна стоять в городе {car.get('city')} — обмен только вживую")
        rows.append(r)
    price, appraisal = int(neg["current_price"]), int(neg["exchange_appraisal"])
    d = price - appraisal
    if d > 0:
        paid = conn.execute("UPDATE players SET balance=balance-%s WHERE id=%s AND balance>=%s RETURNING balance",
                            (d, pid, d)).fetchone()
        if not paid:
            raise HTTPException(400, f"Не хватает денег на доплату {money_text(d)} ₽")
    elif d < 0:
        conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (-d, pid))

    # Отдаём свои машины: снимаем с продажи, закрываем переписки с покупателями.
    values = [max(1, car_value(dict(r))) for r in rows]
    total_v = sum(values)
    fights = []
    for r, v in zip(rows, values):
        share = round_price(appraisal * v / total_v)
        conn.execute("UPDATE cars SET owner_id=NULL, status='sold', spot=NULL WHERE id=%s", (r["id"],))
        plates_routes.on_sold(conn, pid, r["id"])
        listing = conn.execute("SELECT id FROM sale_listings WHERE car_id=%s AND active=1", (r["id"],)).fetchone()
        if listing:
            conn.execute("UPDATE sale_listings SET active=0 WHERE id=%s", (listing["id"],))
            conn.execute("UPDATE buyer_chats SET status='closed', pending_offer=NULL WHERE listing_id=%s", (listing["id"],))
            conn.execute("""UPDATE appointments SET status='cancelled' WHERE kind='sell' AND status IN ('scheduled','arrived','inspecting')
                            AND chat_id IN (SELECT id FROM buyer_chats WHERE listing_id=%s)""", (listing["id"],))
        profit = share - int(r["purchase_price"]) - int(r["plate_cost"] or 0) if r.get("purchase_price") is not None else None
        log_transaction(conn, pid, "sell", f"Обмен: отдал {r['name']}", share, car_id=r["id"], profit=profit)
        progress.track(conn, pid, "sell")
        if profit and profit > 0:
            progress.track(conn, pid, "profit", profit)
        fights.append(empire_routes.on_sale(conn, pid, r["id"], share, profit))

    fork_listing(conn, pid, car_id)        # у других игроков это объявление остаётся
    conn.execute("""UPDATE cars SET owner_id=%s, status='owned', spot=NULL, purchase_price=%s, known_defects=%s, hidden_from='{}',
                    price=CASE WHEN wreck IS NULL THEN COALESCE(market_price, price) ELSE price END WHERE id=%s""",
                 (pid, price, neg["found_defects"], car_id))
    if car.get("legend"):
        empire_routes.put_in_museum(conn, pid, car["legend"], car_id)
    conn.execute("""UPDATE appointments SET status='cancelled'
                    WHERE kind='buy' AND car_id=%s AND status IN ('scheduled','arrived','inspecting')""", (car_id,))
    conn.execute("UPDATE car_negotiations SET exchange_state='done' WHERE player_id=%s AND car_id=%s", (pid, car_id))
    log_transaction(conn, pid, "buy", f"Обмен: получил {car['name']}", -price, car_id=car_id)
    progress.track(conn, pid, "buy")
    progress.track(conn, pid, "buy_price", price, mode="max")
    xp_reward(conn, pid, 60 * war.perk_k(conn, pid, "xp"))
    given = ", ".join(r["name"] for r in rows)
    cash = ("без доплаты" if abs(d) < 1000 else
            f"с твоей доплатой {money_text(d)} ₽" if d > 0 else f"с доплатой тебе {money_text(-d)} ₽")
    add_notification(conn, pid, f"🔁 Обмен состоялся: {given} → {car['name']} {cash}")
    conn.execute("INSERT INTO chat_messages (player_id, car_id, sender, message, created_at) VALUES (%s,%s,'system',%s,%s)",
                 (pid, car_id, f"🔁 Обмен оформлен: {given} → {car['name']}, {cash}.", now()))

    original = int(neg["original_price"] or car["price"] or price)
    stars, rtags, rtext = reviews.review_after_buy(car.get("seller_name") or "Продавец", car["name"],
                                                   int(neg["mood"] or 0), 1 - price / max(1, original),
                                                   int(neg.get("weak_pushes") or 0))
    reviews.add_player_review(conn, pid, car.get("seller_name") or "Продавец", "seller", stars, rtags, rtext,
                              f"Обменялся с ним на {car['name']}", car_id, random.uniform(1, 3))
    seller_row = conn.execute("SELECT id, name, rating FROM sellers WHERE id=%s", (car.get("seller_id"),)).fetchone() \
        if car.get("seller_id") else None
    return {
        "ok": True, "price": price, "surcharge": d, "war": war.merge_sales(fights),
        "message": f"Обмен состоялся: {given} → {car['name']} {cash}",
        "review_seller": {"car_id": car_id, "car_name": car["name"], "seller_id": seller_row["id"],
                          "name": seller_row["name"], "rating": round(float(seller_row["rating"]), 1)} if seller_row else None,
    }


class SurchargeInput(BaseModel):
    surcharge: int


@app.post("/api/appointments/{appointment_id}/exchange-bargain")
@retry_deadlock
def api_appointment_exchange_bargain(appointment_id: int, data: SurchargeInput,
                                     x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        row = get_appointment(conn, pid, appointment_id)
        if row["status"] != "inspecting" or row["kind"] != "buy":
            raise HTTPException(400, "Сначала проведите осмотр")
        car = get_car(conn, row["car_id"])
        check_market_car(car)
        return exchange_bargain(conn, pid, car, data.surcharge)


@app.post("/api/exchange/{car_id}/deal")
@retry_deadlock
def api_exchange_deal(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        result = do_exchange(conn, pid, car_id)
        conn.execute("""UPDATE appointments SET status='done' WHERE player_id=%s AND kind='buy' AND car_id=%s
                        AND status IN ('arrived','inspecting')""", (pid, car_id))
        return result


# ---------------------------------------------------------
# ЗАПИСЬ НА ОСМОТР
# ---------------------------------------------------------

WORK_HOURS = range(9, 21)  # осмотры с 9:00 до 20:00 по игровому времени
SLOT_COUNT = 8


def available_slots(earliest=None):
    """earliest — раньше этого времени игрок до города продавца не доберётся."""
    current = game_now()
    base = max(current + timedelta(hours=1), earliest) if earliest else current + timedelta(hours=1)
    start = base.astimezone(GAME_TZ)
    start = start.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)

    slots = []
    moment = start

    while len(slots) < SLOT_COUNT:
        if moment.hour in WORK_HOURS:
            slots.append({
                "at": moment.astimezone(timezone.utc).isoformat(),
                "label": game_label(moment),
                "real_minutes": round((moment - current).total_seconds() / 60 / GAME_SPEED, 1),
            })
        moment += timedelta(hours=1)

    return slots


class AppointmentInput(BaseModel):
    kind: str
    target_id: int
    at: str


class PriceInput(BaseModel):
    price: int


BUYER_PHRASES = {
    "talk": "Я пока думаю. Моё предложение — {offer} ₽.",
    "accepted": "Договорились, беру за {offer} ₽!",
    "counter": "Давайте сойдёмся на {offer} ₽?",
    "over_budget": "Столько у меня нет. Максимум — {offer} ₽.",
    "final": "{offer} ₽ — моё последнее слово.",
    "leave": "Извините, так не пойдёт. Поищу другую машину.",
}

SELLER_PHRASES = {
    "none": "Цена — {price} ₽.",
    "high": "Хорошо, {price} ₽ меня устраивает.",
    "insult": "Нет, это несерьёзно. Цена — {price} ₽.",
    "accepted": "Ладно, по рукам: {price} ₽.",
    "counter": "Могу уступить до {price} ₽.",
    "final": "Ниже не опущусь. {price} ₽ — окончательно.",
}


@per_tx("buyer_chats", "sale_listings", "cars")
def _buyer_meet(conn, chat_id):
    """Покупатель и машина, которую он едет смотреть."""
    return conn.execute("""
        SELECT bc.buyer_name, bc.offer, bc.status AS chat_status,
               bc.buyer_accepted, c.id AS car_id, c.name, c.year, c.mileage,
               c.city, c.body, c.color, c.color_hex, c.brand, c.model, c.plate, c.legend
        FROM buyer_chats bc
        JOIN sale_listings sl ON sl.id=bc.listing_id
        JOIN cars c ON c.id=sl.car_id
        WHERE bc.id=%s
    """, (chat_id,)).fetchone()


@per_tx("car_negotiations")
def _deal_price(conn, pid, car_id):
    """На какой цене остановился торг с продавцом. None — ещё не торговались."""
    r = conn.execute("SELECT current_price FROM car_negotiations WHERE player_id=%s AND car_id=%s", (pid, car_id)).fetchone()
    return int(r["current_price"]) if r else None


def _load_meets(conn, pid, rows):
    """Машины и цены по всем встречам с продавцами — двумя запросами на всех, а не по пять на каждую."""
    ids = sorted({r["car_id"] for r in rows if r["kind"] != "sell" and r["car_id"]})
    if len(ids) < 2:
        return
    cars = {r["id"]: r for r in conn.execute("SELECT * FROM cars WHERE id = ANY(%s)", (ids,)).fetchall()}
    price = {r["car_id"]: int(r["current_price"]) for r in conn.execute(
        "SELECT car_id, current_price FROM car_negotiations WHERE player_id=%s AND car_id = ANY(%s)", (pid, ids)).fetchall()}
    for i in ids:
        _car.put(conn, cars.get(i), i)
        _deal_price.put(conn, price.get(i), pid, i)


def appointment_view(conn, row, where=None):
    city = appointment_city(conn, row["kind"], row["chat_id"] if row["kind"] == "sell" else row["car_id"])
    if where is None:
        w = player_where(conn, row["player_id"])
        where = (w[0], w[1])
    deadline = parse_datetime(row["scheduled_at"]) + LATE_GRACE
    item = {
        "city": city,
        "player_city": where[0],
        "here": bool(city) and where[0] == city and not where[1],
        "deadline": game_label(deadline),
        "deadline_at": deadline.isoformat(),
        "id": row["id"],
        "kind": row["kind"],
        "status": row["status"],
        "at": parse_datetime(row["scheduled_at"]).isoformat(),
        "label": game_label(parse_datetime(row["scheduled_at"])),
        "inspected": bool(row["inspected"]),
        "chat_id": row["chat_id"],
        "car_id": row["car_id"],
    }

    if row["kind"] == "sell":
        chat = _buyer_meet(conn, row["chat_id"])

        if chat:
            item.update({
                "person": chat["buyer_name"],
                "car": {"id": chat["car_id"], "name": chat["name"], "year": chat["year"], "mileage": chat["mileage"],
                        **{k: chat[k] for k in ("city", "body", "color", "color_hex", "brand", "model")},
                        "plate": plates_routes.car_plate({**chat, "id": chat["car_id"]})},
                "price": int(chat["offer"]),
                "accepted": bool(chat["buyer_accepted"]),
                "chat_status": chat["chat_status"],
            })
    else:
        car = _car(conn, row["car_id"])
        price = _deal_price(conn, row["player_id"], row["car_id"]) if car else None

        if car:
            item.update({
                "person": car["seller_name"],
                "car": {"id": car["id"], "name": car["name"], "year": car["year"], "mileage": car["mileage"],
                        **{k: car.get(k) for k in ("city", "body", "color", "color_hex", "brand", "model", "legend")},
                        "plate": plates_routes.car_plate(car)},
                "price": price if price is not None else int(car["price"]),
            })

    return item


def refresh_appointments(conn, pid):
    """Отменяет неактуальные записи и отмечает приезд, когда подошло время."""
    current = game_now()

    rows = conn.execute("""
        SELECT * FROM appointments
        WHERE player_id=%s AND status IN ('scheduled', 'arrived', 'inspecting')
        ORDER BY scheduled_at
    """, (pid,)).fetchall()

    result = []
    w = player_where(conn, pid)
    where = (w[0], w[1])
    _load_meets(conn, pid, rows)

    for row in rows:
        valid = True

        if row["kind"] == "sell":
            valid = get_active_buyer_chat(conn, pid, row["chat_id"]) is not None
        else:
            car = _car(conn, row["car_id"])
            valid = bool(car and car["status"] == "market" and car["owner_id"] is None)

        if not valid:
            conn.execute("UPDATE appointments SET status='cancelled' WHERE id=%s", (row["id"],))
            continue

        row = dict(row)

        # Опоздал больше чем на час и тебя всё ещё нет в городе — человек уехал.
        city = appointment_city(conn, row["kind"], row["chat_id"] if row["kind"] == "sell" else row["car_id"])
        if (row["status"] in ("scheduled", "arrived") and not row["inspected"] and city
                and parse_datetime(row["scheduled_at"]) + LATE_GRACE <= current
                and (where[0] != city or where[1])):
            conn.execute("UPDATE appointments SET status='cancelled' WHERE id=%s", (row["id"],))
            view = appointment_view(conn, row, where)
            name = view.get("person", "")
            car_name = view.get("car", {}).get("name", "")
            if row["kind"] == "sell":
                text = random.choice(["Я приехал, а вас нет. Прождал час — уезжаю. Видимо, не судьба.",
                                      "Час простоял у гаража, вас так и не было. Ищу другую машину."])
                conn.execute("INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at) VALUES (%s,'buyer',%s,%s)",
                             (row["chat_id"], text, now()))
                conn.execute("UPDATE buyer_chats SET status='refused' WHERE id=%s AND status='active'", (row["chat_id"],))
            else:
                text = random.choice([f"Я вас час ждал в {city} — так и не приехали. Осмотр отменяю.",
                                      "Прождал больше часа, вы не приехали и не предупредили. Ищите другую машину."])
                conn.execute("INSERT INTO chat_messages (player_id, car_id, sender, message, created_at) VALUES (%s,%s,'seller',%s,%s)",
                             (pid, row["car_id"], text, now()))
            add_notification(conn, pid, f"⌛ Ты опоздал на осмотр в городе {city}: {name} не дождался ({car_name})",
                             chat_id=row["chat_id"] if row["kind"] == "sell" else None)
            continue

        if row["status"] == "scheduled" and parse_datetime(row["scheduled_at"]) <= current:
            conn.execute("UPDATE appointments SET status='arrived' WHERE id=%s", (row["id"],))
            row["status"] = "arrived"

            view = appointment_view(conn, row, where)
            text = (
                f"{view.get('person', 'Покупатель')} приехал на осмотр {view.get('car', {}).get('name', '')}"
                if row["kind"] == "sell" else
                f"Пора на осмотр: {view.get('car', {}).get('name', '')} у продавца {view.get('person', '')}"
            )
            if not view.get("here") and view.get("city"):
                text = (f"⏰ {view.get('person', '')} ждёт тебя на осмотре в городе {view['city']} до {view['deadline']}. "
                        f"Ты сейчас: {view.get('player_city') or '—'} — опоздаешь больше чем на час, осмотр отменят")
            add_notification(conn, pid, text, chat_id=row["chat_id"] if row["kind"] == "sell" else None)

        result.append(appointment_view(conn, row, where))

    return result


def active_appointment(conn, pid, kind, target_id):
    column = "chat_id" if kind == "sell" else "car_id"
    row = conn.execute(f"""
        SELECT * FROM appointments
        WHERE player_id=%s AND kind=%s AND {column}=%s
          AND status IN ('scheduled', 'arrived', 'inspecting')
        ORDER BY id DESC LIMIT 1
    """, (pid, kind, target_id)).fetchone()

    return appointment_view(conn, row) if row else None


def get_appointment(conn, pid, appointment_id):
    row = conn.execute("""
        SELECT * FROM appointments
        WHERE id=%s AND player_id=%s
        FOR UPDATE
    """, (appointment_id, pid)).fetchone()

    if not row:
        raise HTTPException(404, "Запись на осмотр не найдена")

    return row


@app.get("/api/time")
def api_time():
    return game_clock_info()


LATE_GRACE = timedelta(hours=1)   # опоздал больше чем на час — продавец/покупатель уезжает


def appointment_city(conn, kind, target_id):
    """В каком городе встреча: машина продавца или твоя выставленная машина."""
    row = _buyer_meet(conn, target_id) if kind == "sell" else _car(conn, target_id)
    return row["city"] if row else None


def player_where(conn, pid):
    """(город, в дороге ли, поездка) — где игрок прямо сейчас."""
    row, tr = resolve_travel(conn, pid)
    return row.get("city"), on_the_way(tr) and tr.get("kind") == "city", tr, row


def travel_options(conn, pid, city):
    """Все способы добраться в город встречи: каждый вид транспорта (ближайший рейс) и свои машины.
    [{icon, title, hours, price, arrive (utc), arrive_label, depart_label}] — по времени приезда."""
    here, road, tr, row = player_where(conn, pid)
    if not row.get("home_city") or not city or not world.is_city(city):
        return [], None
    current = game_now()
    if tr and tr.get("kind") == "city":
        if tr["to"] == city:
            arr = parse_datetime(tr["arrive_at"])
            return [{"icon": "🎫", "title": "Твой билет", "hours": None, "price": 0, "arrive": arr,
                     "arrive_label": game_label(arr), "ticket": True}], tr.get("from")
        start, frm = max(current, parse_datetime(tr["arrive_at"])), tr["to"]
    else:
        if here == city:
            return [], here
        start, frm = current, here
    opts, seen = [], set()
    for d in world.departures(frm, city, start.astimezone(GAME_TZ), days=2):
        if d["mode"] in seen:
            continue
        seen.add(d["mode"])
        opts.append({"icon": d["icon"], "title": d["title"], "hours": d["hours"], "price": d["price"],
                     "arrive": d["arrive"].astimezone(timezone.utc), "arrive_label": game_label(d["arrive"]),
                     "depart_label": game_label(d["depart"])})
    if not (tr and tr.get("kind") == "city"):
        km = world.distance(frm, city)
        for c in conn.execute("SELECT * FROM cars WHERE owner_id=%s AND status IN ('owned','listed') AND city=%s",
                              (pid, frm)).fetchall():
            if not car_arrived(c) or not car_drives(c):
                continue
            try:
                trip = world.car_trip({**dict(c), **car_spec_info(dict(c))}, km)
            except Exception:
                continue
            arr = start + timedelta(hours=trip["hours"] + 0.25)
            opts.append({"icon": "🚗", "title": f"На своей {c['name']}", "hours": trip["hours"], "price": trip["fuel"],
                         "arrive": arr, "arrive_label": game_label(arr), "depart_label": "когда захочешь", "car": True})
    opts.sort(key=lambda o: o["arrive"])
    if opts:
        opts[0]["fastest"] = True
        cheap = min(opts, key=lambda o: o["price"])
        if cheap is not opts[0]:
            cheap["cheapest"] = True
    return opts, frm


def earliest_arrival(conn, pid, city):
    """Когда игрок сможет быть в городе: по уже купленному билету, ближайшим рейсом или на своей машине.
    Возвращает (время, как, откуда) или (None, None, None), если он уже там."""
    here, road, tr, row = player_where(conn, pid)
    if not row.get("home_city") or not city or not world.is_city(city):
        return None, None, None
    current = game_now()
    if tr and tr.get("kind") == "city":
        if tr["to"] == city:
            return parse_datetime(tr["arrive_at"]), "ticket", tr.get("from")
        start, frm = max(current, parse_datetime(tr["arrive_at"])), tr["to"]
    else:
        if here == city:
            return None, None, None
        start, frm = current, here
    best, how = None, None
    for d in world.departures(frm, city, start.astimezone(GAME_TZ), days=2):
        arr = d["arrive"]
        if best is None or arr < best:
            best, how = arr, d["title"].lower()
    if not (tr and tr.get("kind") == "city"):
        mine = conn.execute("SELECT * FROM cars WHERE owner_id=%s AND status IN ('owned','listed') AND city=%s",
                            (pid, frm)).fetchall()
        for c in mine:
            if not car_arrived(c):
                continue
            try:
                trip = world.car_trip({**dict(c), **car_spec_info(dict(c))}, world.distance(frm, city))
            except Exception:
                continue
            arr = start + timedelta(hours=trip["hours"] + 0.25)
            if best is None or arr < best:
                best, how = arr, f"на своей {c['name']}"
    return (best.astimezone(timezone.utc) if best else None), how, frm


@app.get("/api/slots")
def api_slots(kind: str | None = None, target_id: int | None = None,
              x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    note, city, here = None, None, None
    earliest = None
    if kind in ("buy", "sell") and target_id:
        with db() as conn:
            city = appointment_city(conn, kind, target_id)
            here = player_where(conn, pid)[0]
            opts, frm = travel_options(conn, pid, city)
        if opts:
            # +1 час: доехать от вокзала до продавца
            earliest = opts[0]["arrive"] + timedelta(hours=1)
            for o in opts:
                o["slot_from"] = game_label(o["arrive"] + timedelta(hours=1))
                o.pop("arrive", None)
            note = {"city": city, "from": frm, "options": opts, "ticket": bool(opts[0].get("ticket")),
                    "how": opts[0]["title"].lower(), "arrive_label": opts[0]["arrive_label"]}
    return {"slots": available_slots(earliest), "travel": note, "city": city, "here": here, **game_clock_info()}


NIGHT_START = 21
NIGHT_END = 7
WAKE_HOUR = 8


# ---------------------------------------------------------
# ПЕРЕМОТКА ВРЕМЕНИ — ПЛАТНАЯ (сон, ⏩ в дороге, ожидание эвакуатора)
# ---------------------------------------------------------
def skip_rate(conn, pid):
    """Цена игрового часа перемотки: новичку 1 000 ₽, дальше дороже, но не больше 5 000 ₽."""
    return min(5000, 1000 + 250 * (player_level(conn, pid) - 1))


def skip_price(conn, pid, seconds):
    return max(100, -(-int(max(0, seconds) / 3600 * skip_rate(conn, pid) * war.perk_k(conn, pid, "skip")) // 100) * 100)


def pay_skip(conn, pid, seconds, what):
    price = skip_price(conn, pid, seconds)
    charge(conn, pid, price, f"Перемотка времени: {what}", kind="skip")
    return price


def sleep_plan(conn, pid):
    """До какого момента спать: до 8 утра или к утреннему осмотру."""
    current = game_now()
    local = current.astimezone(GAME_TZ)
    if NIGHT_END <= local.hour < NIGHT_START:
        raise HTTPException(400, f"Спать можно только ночью — с {NIGHT_START}:00 до {NIGHT_END}:00")
    wake = local.replace(hour=WAKE_HOUR, minute=0, second=0, microsecond=0)
    if local.hour >= NIGHT_START:
        wake += timedelta(days=1)
    # Если утром назначен осмотр — просыпаемся прямо к нему.
    first = conn.execute("""
        SELECT scheduled_at FROM appointments
        WHERE player_id=%s AND status='scheduled' AND scheduled_at > %s
        ORDER BY scheduled_at LIMIT 1
    """, (pid, current)).fetchone()
    reason = "morning"
    if first:
        at = parse_datetime(first["scheduled_at"]).astimezone(GAME_TZ)
        if at <= wake.replace(hour=12):
            wake = at
            reason = "appointment"
    return wake, reason, int((wake - local).total_seconds())


@app.get("/api/skip/quote")
def api_skip_quote(kind: str = Query(...), car_id: int | None = Query(default=None),
                   x_telegram_init_data: str | None = Header(default=None)):
    """Сколько стоит перемотать время: сон, приезд из поездки, приезд эвакуатора."""
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        if kind == "sleep":
            _, _, left = sleep_plan(conn, pid)
        elif kind == "travel":
            row, tr = resolve_travel(conn, pid)
            if not tr:
                raise HTTPException(400, "Поездки нет")
            left = (parse_datetime(tr["arrive_at"]) - game_now()).total_seconds()
        elif kind == "tow":
            car = conn.execute("SELECT arrive_at FROM cars WHERE id=%s AND owner_id=%s", (car_id, pid)).fetchone()
            if not car or not car["arrive_at"]:
                raise HTTPException(404, "Машина не найдена")
            left = (parse_datetime(car["arrive_at"]) - game_now()).total_seconds()
        else:
            raise HTTPException(400, "Неизвестная перемотка")
        left = max(0, left)
        balance = balance_of(conn, pid)
        return {"price": skip_price(conn, pid, left) if left > 0 else 0, "hours": round(left / 3600, 1),
                "rate": skip_rate(conn, pid), "balance": int(balance)}


@app.post("/api/sleep")
def api_sleep(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        wake, reason, skipped = sleep_plan(conn, pid)
        price = pay_skip(conn, pid, skipped, "сон до утра")
        offset, history = _time_offset.get()
        offset += skipped
        history = history + [[datetime.now(timezone.utc).isoformat(), offset]]

        conn.execute("""
            UPDATE players SET time_offset=%s, time_history=%s WHERE id=%s
        """, (offset, json.dumps(history[-50:]), pid))
        conn.after.append(lambda: _offsets.drop(pid))

    _time_offset.set((offset, history[-50:]))

    return {
        "ok": True,
        "slept_hours": round(skipped / 3600, 1),
        "price": price,
        "wake_label": game_label(wake),
        "reason": reason,
        **game_clock_info(),
    }


@app.get("/api/appointments")
@retry_deadlock
def api_appointments(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    return {"appointments": beat_of(pid)["appointments"], **game_clock_info()}


@app.post("/api/appointments")
@retry_deadlock
def api_appointment_create(
    data: AppointmentInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    if data.kind not in ("sell", "buy"):
        raise HTTPException(400, "Неизвестный тип осмотра")

    with db() as conn:
        arrive = earliest_arrival(conn, pid, appointment_city(conn, data.kind, data.target_id))[0]
    slot = next((item for item in available_slots(arrive + timedelta(hours=1) if arrive else None)
                 if item["at"] == data.at), None)

    if not slot:
        raise HTTPException(400, "К этому времени ты не успеешь доехать — выбери время позже")

    with db() as conn:
        if data.kind == "sell":
            chat = get_active_buyer_chat(conn, pid, data.target_id)

            if not chat:
                raise HTTPException(404, "Покупатель не найден или уже ушёл")

            if chat["inspected"]:
                raise HTTPException(400, "Этот покупатель уже осматривал машину")

            active = conn.execute("""
                SELECT id FROM appointments
                WHERE kind='sell' AND chat_id=%s
                  AND status IN ('scheduled', 'arrived', 'inspecting')
            """, (data.target_id,)).fetchone()
        else:
            car = get_car(conn, data.target_id)
            check_market_car(car)
            check_price_level(conn, pid, int(car["price"]))
            if ensure_negotiation(conn, pid, car)["blocked"]:
                raise HTTPException(403, "Продавец не хочет с тобой встречаться")

            active = conn.execute("""
                SELECT id FROM appointments
                WHERE kind='buy' AND car_id=%s AND player_id=%s
                  AND status IN ('scheduled', 'arrived', 'inspecting')
            """, (data.target_id, pid)).fetchone()

        if active:
            conn.execute("UPDATE appointments SET status='cancelled' WHERE id=%s", (active["id"],))

        appointment_id = conn.execute("""
            INSERT INTO appointments
            (player_id, kind, chat_id, car_id, scheduled_at, status, created_at)
            VALUES (%s, %s, %s, %s, %s, 'scheduled', %s)
            RETURNING id
        """, (
            pid, data.kind,
            data.target_id if data.kind == "sell" else None,
            data.target_id if data.kind == "buy" else None,
            parse_datetime(slot["at"]), now()
        )).fetchone()["id"]

        label = slot["label"]

        if data.kind == "sell":
            for sender, text in (
                ("player", f"Приезжайте на осмотр в {label}?"),
                ("buyer", f"Хорошо, подъеду в {label} 👍"),
            ):
                conn.execute("""
                    INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
                    VALUES (%s, %s, %s, %s)
                """, (data.target_id, sender, text, now()))
        else:
            neg_x = ensure_negotiation(conn, pid, get_car(conn, data.target_id))
            swap = neg_x.get("exchange_state") in ("offered", "appraised")
            from_city = player_where(conn, pid)[0]
            far_city = car.get("city") if from_city and car.get("city") and from_city != car.get("city") else None
            for sender, text in (
                ("player", f"Можно подъехать посмотреть машину в {label}?" + (f" Я из города {from_city}, успею добраться." if far_city else "")
                 + (" Приеду на своей — заодно оцените для обмена." if swap else "")),
                ("seller", f"Да, жду вас в {label}. Адрес скину перед выездом."
                           + (" Машину на обмен не забудьте — посмотрю обе." if swap else "")),
            ):
                conn.execute("""
                    INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                    VALUES (%s, %s, %s, %s, %s)
                """, (pid, data.target_id, sender, text, now()))

        row = conn.execute("SELECT * FROM appointments WHERE id=%s", (appointment_id,)).fetchone()

        return {"ok": True, "appointment": appointment_view(conn, row)}


@app.post("/api/appointments/{appointment_id}/inspect")
@retry_deadlock
def api_appointment_inspect(
    appointment_id: int,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        refresh_appointments(conn, pid)
        row = get_appointment(conn, pid, appointment_id)

        if row["status"] == "scheduled":
            raise HTTPException(400, "Ещё рано: осмотр в " + game_label(parse_datetime(row["scheduled_at"])))

        if row["status"] not in ("arrived", "inspecting"):
            raise HTTPException(400, "Этот осмотр уже завершён")

        if row["kind"] == "sell":
            result = do_buyer_inspection(conn, pid, row["chat_id"])
            price = result["offer"]
            finished = result["status"] != "active"
        else:
            car = get_car(conn, row["car_id"])
            check_market_car(car)
            result = do_seller_inspection(conn, pid, car)
            # Обоюдный осмотр: продавец смотрит машину, которую игрок привёз на обмен.
            swap = exchange_appraise(conn, pid, car)
            if swap:
                result["exchange"] = swap
            price = result["price"]
            finished = False

        conn.execute("""
            UPDATE appointments SET status=%s, inspected=1 WHERE id=%s
        """, ("cancelled" if finished else "inspecting", appointment_id))

        row = conn.execute("SELECT * FROM appointments WHERE id=%s", (appointment_id,)).fetchone()

        return {
            "ok": True,
            **result,
            "price": price,
            "finished": finished,
            "appointment": appointment_view(conn, row),
        }


@app.post("/api/appointments/{appointment_id}/bargain")
@retry_deadlock
def api_appointment_bargain(
    appointment_id: int,
    data: PriceInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    if data.price <= 0:
        raise HTTPException(400, "Укажи цену")

    with db() as conn:
        row = get_appointment(conn, pid, appointment_id)

        if row["status"] != "inspecting":
            raise HTTPException(400, "Сначала проведите осмотр")

        if row["kind"] == "sell":
            chat = get_active_buyer_chat(conn, pid, row["chat_id"], lock=True)

            if not chat:
                raise HTTPException(404, "Покупатель уже ушёл")

            # Тот же покупатель, что и в чате: с характером и памятью о договорённости.
            said = f"Отдам за {money_text(data.price)} ₽"
            chat = dict(chat)
            character = chat.get("character") or haggle.pick_character(f"buyer:{row['chat_id']}")
            verdict = haggle.heuristic(said, buyer_args(chat))
            decision, offer, upd = buyer_decide(said, verdict, chat, character)
            status = save_buyer_turn(conn, row["chat_id"], chat, decision, offer, upd)
            accepted = decision == "accepted"
            reply = buyer_fallback(decision, offer, upd.get("low_check") or None)

            for sender, text in (("player", said), ("buyer", reply)):
                conn.execute("""
                    INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
                    VALUES (%s, %s, %s, %s)
                """, (row["chat_id"], sender, text, now()))

            if status != "active":
                conn.execute("UPDATE appointments SET status='cancelled' WHERE id=%s", (appointment_id,))

            return {
                "ok": True, "decision": decision, "price": offer,
                "accepted": accepted, "finished": status != "active", "reply": reply,
            }

        car = get_car(conn, row["car_id"])
        check_market_car(car)
        negotiation = ensure_negotiation(conn, pid, car)
        minimum = int(negotiation["min_price"] or car["min_price"])

        price, result, rounds = negotiate_price(
            str(data.price), int(negotiation["current_price"]), minimum,
            int(negotiation["rounds"]), int(negotiation["patience"])
        )

        conn.execute("""
            UPDATE car_negotiations SET current_price=%s, rounds=%s, updated_at=%s
            WHERE player_id=%s AND car_id=%s
        """, (price, rounds, now(), pid, car["id"]))

        reply = SELLER_PHRASES[result].format(price=money_text(price))

        for sender, text in (("player", f"Отдадите за {money_text(data.price)} ₽?"), ("seller", reply)):
            conn.execute("""
                INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                VALUES (%s, %s, %s, %s, %s)
            """, (pid, car["id"], sender, text, now()))

        return {
            "ok": True, "decision": result, "price": price,
            "accepted": result in ("accepted", "high"), "finished": False, "reply": reply,
        }


@app.post("/api/appointments/{appointment_id}/accept")
@retry_deadlock
def api_appointment_accept(
    appointment_id: int,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        row = get_appointment(conn, pid, appointment_id)

        if row["status"] != "inspecting":
            raise HTTPException(400, "Сначала проведите осмотр")

        if row["kind"] == "sell":
            # Игрок соглашается на текущее предложение покупателя.
            conn.execute(
                "UPDATE buyer_chats SET buyer_accepted=1 WHERE id=%s AND player_id=%s",
                (row["chat_id"], pid)
            )
            result = do_deal(conn, pid, row["chat_id"])
        else:
            result = do_buy(conn, pid, row["car_id"])

        conn.execute("UPDATE appointments SET status='done' WHERE id=%s", (appointment_id,))
        return result


@app.post("/api/appointments/{appointment_id}/decline")
@retry_deadlock
def api_appointment_decline(
    appointment_id: int,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        row = get_appointment(conn, pid, appointment_id)

        if row["status"] in ("done", "cancelled"):
            return {"ok": True}

        label = game_label(parse_datetime(row["scheduled_at"]))

        # Отказ до приезда / до начала осмотра: просто отменяем встречу, сделка не срывается.
        if row["status"] in ("scheduled", "arrived") and not row["inspected"]:
            if row["kind"] == "sell":
                if get_active_buyer_chat(conn, pid, row["chat_id"]):
                    for sender, text in (
                        ("player", f"Извините, осмотр в {label} отменяется." if row["status"] == "scheduled"
                         else "Извините, сегодня показать машину не получится."),
                        ("buyer", random.choice([
                            "Жаль. Если что — пишите, договоримся на другое время.",
                            "Понял, без проблем. Напишите, когда будет удобно.",
                        ])),
                    ):
                        conn.execute("""
                            INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
                            VALUES (%s, %s, %s, %s)
                        """, (row["chat_id"], sender, text, now()))
            else:
                for sender, text in (
                    ("player", f"Извините, на осмотр в {label} не приеду." if row["status"] == "scheduled"
                     else "Извините, не смогу подъехать на осмотр."),
                    ("seller", random.choice([
                        "Хорошо. Если надумаете — пишите.",
                        "Понял. Машину пока не держу, кто первый — того и тапки.",
                    ])),
                ):
                    conn.execute("""
                        INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                        VALUES (%s, %s, %s, %s, %s)
                    """, (pid, row["car_id"], sender, text, now()))

            conn.execute("UPDATE appointments SET status='cancelled' WHERE id=%s", (appointment_id,))
            return {"ok": True, "cancelled": True}

        if row["kind"] == "sell":
            chat = get_active_buyer_chat(conn, pid, row["chat_id"])

            if chat:
                conn.execute("UPDATE buyer_chats SET status='refused' WHERE id=%s", (row["chat_id"],))
                conn.execute("""
                    INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at)
                    VALUES (%s, 'buyer', %s, %s)
                """, (row["chat_id"], "Жаль, что не договорились. Удачи с продажей!", now()))
        else:
            conn.execute("""
                INSERT INTO chat_messages (player_id, car_id, sender, message, created_at)
                VALUES (%s, %s, 'system', %s, %s)
            """, (pid, row["car_id"], "Ты уехал с осмотра без покупки.", now()))

        conn.execute("UPDATE appointments SET status='cancelled' WHERE id=%s", (appointment_id,))
        return {"ok": True}


# ---------------------------------------------------------
# NOTIFICATIONS
# ---------------------------------------------------------

@app.get("/api/notifications/unread-count")
def api_notifications_unread_count(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        count = conn.execute("""
            SELECT COUNT(*) AS n FROM notifications
            WHERE player_id=%s AND is_read=0
        """, (pid,)).fetchone()["n"]

        return {"count": count, "unread": count}


@app.get("/api/notifications")
def api_notifications(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db(quiet=True) as conn:
        items = conn.execute("""
            SELECT * FROM notifications
            WHERE player_id=%s ORDER BY id DESC LIMIT 50
        """, (pid,)).fetchall()

        conn.execute(
            "UPDATE notifications SET is_read=1 WHERE player_id=%s AND is_read=0",
            (pid,)
        )

        return [dict(item) for item in items]


# ---------------------------------------------------------
# HEALTH CHECK
# ---------------------------------------------------------

# ---------------------------------------------------------
# МИР: API карты, билетов, поездок и недвижимости
# ---------------------------------------------------------

def advance_time(conn, pid, seconds):
    """Перемотать время игрока вперёд (как сон)."""
    offset, history = _time_offset.get()
    offset += int(seconds)
    history = history + [[datetime.now(timezone.utc).isoformat(), offset]]
    conn.execute("UPDATE players SET time_offset=%s, time_history=%s WHERE id=%s",
                 (offset, json.dumps(history[-50:]), pid))
    conn.after.append(lambda: _offsets.drop(pid))
    _time_offset.set((offset, history[-50:]))


def car_spec_info(car):
    brand, model = car.get("brand"), car.get("model")
    if not brand and car.get("name"):
        brand, _, model = str(car["name"]).partition(" ")
    sp = car_specs.for_car(car_catalog.CATALOG, brand, model, car.get("gearbox")) or {}
    if not sp and brand and model:
        t = next((x for x in car_catalog.CATALOG if x["brand"] == brand and x["model"].startswith(model)), None)
        sp = car_specs.specs(t, car.get("gearbox")) if t else {}
    cons = None
    m = re.search(r"([\d,.]+)", str(sp.get("consumption") or ""))
    if m:
        try:
            cons = float(m.group(1).replace(",", "."))
        except ValueError:
            cons = None
    return {"hp": sp.get("hp"), "fuel": sp.get("fuel") or "Бензин", "consumption": cons,
            "engine": sp.get("engine")}


def travel_view(tr):
    if not tr:
        return None
    now_ = game_now()
    dep, arr = parse_datetime(tr["depart_at"]), parse_datetime(tr["arrive_at"])
    return {**tr, "status": "road" if now_ >= dep else "waiting",
            "depart_label": game_label(dep), "arrive_label": game_label(arr),
            "seconds_left": max(0, int((arr - now_).total_seconds())),
            "seconds_to_depart": max(0, int((dep - now_).total_seconds())),
            "real_seconds_left": max(0, round((arr - now_).total_seconds() / GAME_SPEED))}


def world_brief(conn, pid):
    row, tr = resolve_travel(conn, pid)
    return {"home_city": row["home_city"], "city": row["city"], "place": row["place"] or "home",
            "need_city": not row["home_city"], "travel": travel_view(tr)}


@app.get("/api/world")
def api_world(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        me = world_brief(conn, pid)
        here = me["city"] or "Москва"
        props = property_rows(conn, pid)
        mine = {}
        for r in props:
            mine.setdefault(r["city"], {})[r["kind"]] = int(r["slots"])
        counts = market.by_city(conn)
        my_cars = conn.execute("""
            SELECT c.id, c.name, c.city, c.brand, c.model, c.gearbox, c.arrive_at, c.tow_from, c.tow_depart, c.tow_group, c.tow_kind, c.color_hex, c.body, COALESCE(c.spot, 'garage') AS spot, c.hidden_defects,
                   EXISTS(SELECT 1 FROM sale_listings sl WHERE sl.car_id=c.id AND sl.active=1) AS listed
            FROM cars c WHERE c.owner_id=%s AND c.status IN ('owned','listed') ORDER BY c.id DESC
        """, (pid,)).fetchall()
        cars = []
        for c in my_cars:
            item = {"id": c["id"], "name": c["name"], "city": c["city"] or me["home_city"], "listed": bool(c["listed"]),
                    "nostart": not car_drives(c),
                    "arrive_at": c["arrive_at"].isoformat() if c["arrive_at"] else None,
                    "color_hex": c["color_hex"], "body": c["body"], "spot": c["spot"],
                    "on_tow": not car_arrived(c), **car_spec_info(c)}
            if item["on_tow"]:
                item["arrive_label"] = game_label(parse_datetime(c["arrive_at"]))
                if c["tow_from"] and c["tow_depart"]:
                    item["tow_from"] = c["tow_from"]
                    item["tow_depart"] = c["tow_depart"].isoformat()
                    item["tow_group"] = c["tow_group"] or f"c{c['id']}"
                    item["tow_kind"] = c["tow_kind"] or "single"
            cars.append(item)
        cities = []
        for name, c in world.CITIES.items():
            x, y = world.map_xy(c["lat"], c["lon"])
            m = mine.get(name, {})
            cities.append({
                "name": name, "short": c["short"], "x": x, "y": y, "lat": c["lat"], "lon": c["lon"],
                "k": c["k"], "prop": c["prop"], "perk": c["perk"], "pop": c["pop"],
                "dist": world.distance(here, name), "market": counts.get(name, 0),
                "garage": m.get("garage", 0), "workshop": bool(m.get("workshop")), "auction": auction.is_city(name),
                "garage_next": world.garage_next(name, m.get("garage", 0)) if m.get("garage") else None,
                "garage_price": None if m.get("garage") else world.prop_price(name, world.NEW_GARAGE),
                "workshop_price": None if m.get("workshop") else world.workshop_price(name, me["home_city"] or name),
            })
        places = []
        for key in world.city_places(here, me["home_city"]):
            pl = world.PLACES[key]
            places.append({"id": key, **pl})
        # уехать на машине можно только на той, что стоит рядом с тобой
        cars_here = [c for c in cars if c["city"] == here and not c["on_tow"] and not c["listed"] and not c["nostart"] and c["spot"] == me["place"]]
        moves = {}
        if me["city"]:
            for key in world.city_places(here, me["home_city"]):
                moves[key] = world.move_options(here, me["place"], key, cars_here)
        return {
            **me, "cities": cities, "places": places, "moves": moves, "cars": cars,
            "slots": slots_for(conn, pid) if me["home_city"] else 0, "used": garage_count(conn, pid),
            "balance": balance_of(conn, pid),
            **game_clock_info(),
        }


class HomeInput(BaseModel):
    city: str


@app.post("/api/world/home")
def api_world_home(data: HomeInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if not world.is_city(data.city):
        raise HTTPException(400, "Такого города нет")
    with db() as conn:
        row = conn.execute("SELECT home_city FROM players WHERE id=%s FOR UPDATE", (pid,)).fetchone()
        if row["home_city"]:
            raise HTTPException(400, "Родной город уже выбран")
        owned = garage_count(conn, pid)
        veteran = owned > 0 or conn.execute("SELECT 1 FROM transactions WHERE player_id=%s LIMIT 1", (pid,)).fetchone()
        slots = 1
        if veteran:   # кто уже играл — не теряет гараж и мастерскую
            slots = max(1, owned, progress.garage_slots(player_level(conn, pid)), 5 if is_legacy(conn, pid) else 1)
        conn.execute("UPDATE players SET home_city=%s, city=%s, place='home', travel=NULL WHERE id=%s",
                     (data.city, data.city, pid))
        conn.execute("INSERT INTO player_property (player_id, city, kind, slots, bought_at) VALUES (%s,%s,'garage',%s,%s) "
                     "ON CONFLICT DO NOTHING", (pid, data.city, slots, now()))
        if veteran and feature_level(conn, pid) >= progress.WORKSHOP_LEVEL:
            conn.execute("INSERT INTO player_property (player_id, city, kind, slots, bought_at) VALUES (%s,%s,'workshop',1,%s) "
                         "ON CONFLICT DO NOTHING", (pid, data.city, now()))
        conn.execute("""UPDATE cars SET city=%s, price_city=COALESCE(price_city, %s)
                        WHERE owner_id=%s AND status IN ('owned','listed')""", (data.city, data.city, pid))
        add_notification(conn, pid, f"🏠 Твой город — {data.city}. Здесь дом и гараж.")
        if not auction.is_city(data.city):
            add_notification(conn, pid, f"🔨 В г. {data.city} аукциона нет. Торги проходят в Москве, Петербурге и Сочи — каждый день "
                                        f"в 12:00, 5 машин разного класса. Записаться можно в приложении «Аукцион» на телефоне, "
                                        f"вход {money_text(auction.FEE)} ₽.")
        return {"ok": True, **world_brief(conn, pid)}


# Переезд: постоянный город можно сменить. Первый раз бесплатно, дальше за деньги и не чаще раза в неделю —
# иначе за лучшим районом войны и дешёвыми гаражами бегали бы каждый день.
REHOME_PRICE = 500_000
REHOME_DAYS = 7


def rehome_plan(conn, pid, city):
    """Что будет при переезде: цена, сколько ждать, что и какие машины поедут."""
    row = player_row(conn, pid)
    old = row["home_city"]
    have = {(r["city"], r["kind"]): int(r["slots"]) for r in property_rows(conn, pid)}
    wait = 0
    if row["home_moved_at"]:
        wait = max(0, int((row["home_moved_at"] + timedelta(days=REHOME_DAYS) - datetime.now(timezone.utc)).total_seconds()))
    go = {k: (old, k) in have and (city, k) not in have for k in ("garage", "workshop")}
    cars = [c for c in conn.execute("SELECT * FROM cars WHERE owner_id=%s AND status IN ('owned','listed') AND city=%s ORDER BY id DESC", (pid, old)).fetchall()
            if car_arrived(c)]
    return {"from": old, "to": city, "price": REHOME_PRICE if row["home_moves"] else 0, "next_price": REHOME_PRICE, "days": REHOME_DAYS, "wait": wait,
            "garage": have[(old, "garage")] if go["garage"] else 0, "workshop": go["workshop"],
            "stays": [k for k in ("garage", "workshop") if (old, k) in have and not go[k]],
            "cars": [c for c in cars if c["status"] == "owned" and not c["legend"]], "legends": [c for c in cars if c["legend"]],
            "on_sale": [c for c in cars if c["status"] == "listed"]}


@app.get("/api/world/rehome")
def api_rehome_plan(city: str = Query(...), x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if not world.is_city(city):
        raise HTTPException(400, "Такого города нет")
    with db() as conn:
        row, tr = resolve_travel(conn, pid)
        if not row["home_city"] or row["home_city"] == city:
            raise HTTPException(400, "Это и так твой город")
        plan = rehome_plan(conn, pid, city)
        names = lambda k: [c["name"] for c in plan[k]]
        meets = conn.execute("SELECT COUNT(*) AS n FROM appointments WHERE player_id=%s AND status='scheduled'", (pid,)).fetchone()["n"]
        return {**plan, "meets": int(meets), "cars": names("cars"), "legends": len(plan["legends"]), "on_sale": names("on_sale"), "busy": bool(tr), "balance": balance_of(conn, pid)}


class RehomeInput(BaseModel):
    city: str
    price: int
    cars: bool = True


@app.post("/api/world/rehome")
@retry_deadlock
def api_rehome(data: RehomeInput, x_telegram_init_data: str | None = Header(default=None)):
    """Сменить постоянный город: дом, гараж, мастерская с оборудованием и машины едут вместе с игроком."""
    pid = player_id_from_header(x_telegram_init_data)
    city = data.city
    if not world.is_city(city):
        raise HTTPException(400, "Такого города нет")
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        row, tr = resolve_travel(conn, pid)
        old = row["home_city"]
        if not old:
            raise HTTPException(400, "Сначала выбери свой город")
        if old == city:
            raise HTTPException(400, "Это и так твой город")
        if tr:
            raise HTTPException(400, "Сначала закончи или отмени поездку, потом переезжай")
        plan = rehome_plan(conn, pid, city)
        if plan["wait"]:
            days = -(-plan["wait"] // 86400)
            raise HTTPException(400, f"Переезжать можно раз в неделю. Осталось дней: {days}")
        if data.price != plan["price"]:
            raise HTTPException(409, f"Переезд стоит {money_text(plan['price'])} ₽. Открой окно ещё раз")
        charge(conn, pid, plan["price"], f"Переезд: {old} → {city}")
        for kind in ("garage", "workshop"):
            if plan[kind]:
                conn.execute("UPDATE player_property SET city=%s WHERE player_id=%s AND city=%s AND kind=%s", (city, pid, old, kind))
        if "workshop" not in plan["stays"]:            # оборудование стоит в мастерской — едет, только если едет она
            conn.execute("""INSERT INTO player_equipment (player_id, city, tool) SELECT player_id, %s, tool FROM player_equipment
                            WHERE player_id=%s AND city=%s ON CONFLICT DO NOTHING""", (city, pid, old))
            conn.execute("DELETE FROM player_equipment WHERE player_id=%s AND city=%s", (pid, old))
        conn.execute("""UPDATE players SET home_city=%s, city=%s, place='home', travel=NULL, home_moves=home_moves+1, home_moved_at=now()
                        WHERE id=%s""", (city, city, pid))
        if plan["legends"]:                            # экспонаты музея переезжают сразу
            conn.execute("UPDATE cars SET city=%s, spot=NULL WHERE id = ANY(%s)", (city, [c["id"] for c in plan["legends"]]))
        towed = dispatch_tow(conn, pid, plan["cars"], old, city, game_now(), "carrier", free=True) if data.cars and plan["cars"] else []
        add_notification(conn, pid, f"🏠 Переезд: {old} → {city}. Теперь здесь твой дом" + (f", машины в пути: {len(towed)}" if towed else ""))
        conn.after.append(lambda: empire_routes._people.drop(pid))
        return {"ok": True, "balance": balance_of(conn, pid), "tow": towed, "message": f"🏠 Теперь твой город — {city}", **world_brief(conn, pid)}


@app.get("/api/tickets")
def api_tickets(to: str = Query(...), x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if not world.is_city(to):
        raise HTTPException(400, "Такого города нет")
    with db() as conn:
        me = world_brief(conn, pid)
        here = me["city"]
        if not here or here == to:
            return {"from": here, "to": to, "items": [], **me}
        local = game_now().astimezone(GAME_TZ)
        items = [{**d, "depart": d["depart"].astimezone(timezone.utc).isoformat(),
                  "arrive": d["arrive"].astimezone(timezone.utc).isoformat(),
                  "depart_label": game_label(d["depart"]), "arrive_label": game_label(d["arrive"])}
                 for d in world.departures(here, to, local)][:18]
        return {"from": here, "to": to, "km": world.distance(here, to), "items": items,
                "tow": world.tow_quote(here, to), **me}


class TravelInput(BaseModel):
    to: str
    mode: str
    depart: str | None = None
    car_id: int | None = None
    tow_ids: list[int] = []      # другие свои машины — везём следом на эвакуаторе
    tow_kind: str = "single"     # single — отдельные эвакуаторы, carrier — автовоз на несколько мест


def charge(conn, pid, amount, title, kind="world"):
    if amount <= 0:
        return balance_of(conn, pid)
    paid = conn.execute("UPDATE players SET balance=balance-%s WHERE id=%s AND balance>=%s RETURNING balance",
                        (amount, pid, amount)).fetchone()
    if not paid:
        raise HTTPException(400, f"Не хватает денег: нужно {money_text(amount)} ₽")
    log_transaction(conn, pid, kind, title, -amount)
    return paid["balance"]


def car_drives(car):
    """Машина своим ходом едет — если заводится."""
    return electric.NO_START not in parse_defects(car.get("hidden_defects"))


def my_free_car(conn, pid, car_id, city, drive=False):
    car = conn.execute("SELECT * FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned','listed')",
                       (car_id, pid)).fetchone()
    if not car:
        raise HTTPException(404, "Машина не найдена")
    if drive and not car_drives(car):
        raise HTTPException(400, "Машина не заводится — сначала почини электрику или вези на эвакуаторе")
    if (car["city"] or city) != city:
        raise HTTPException(400, f"Эта машина в городе {car['city']}")
    if not car_arrived(car):
        raise HTTPException(400, "Машина ещё едет на эвакуаторе")
    if conn.execute("SELECT 1 FROM sale_listings WHERE car_id=%s AND active=1", (car_id,)).fetchone():
        raise HTTPException(400, "Машина выставлена на продажу — сними объявление, чтобы на ней ехать")
    return car


def dispatch_tow(conn, pid, tcars, frm, to, depart, kind="single", free=False):
    """Грузим машины на эвакуаторы: отдельные (каждый следующий выезжает позже) или автовоз. free — переезд: уже оплачено."""
    plan = world.tow_plan(frm, to, len(tcars), kind)
    out, i = [], 0
    for trip in plan:
        group = uuid.uuid4().hex[:12]
        load = tcars[i:i + trip["seats"]]
        i += trip["seats"]
        dep = depart + timedelta(hours=trip["delay"])
        arrive = dep + timedelta(hours=trip["hours"])
        names = ", ".join(c["name"] for c in load)
        what = "Автовоз" if trip["seats"] > 1 else "Эвакуатор"
        if not free:
            charge(conn, pid, trip["price"], f"{what} {frm} → {to}: {names}")
        for c in load:
            conn.execute("UPDATE cars SET city=%s, arrive_at=%s, tow_from=%s, tow_depart=%s, tow_group=%s, tow_kind=%s, spot=NULL WHERE id=%s",
                         (to, arrive, frm, dep, group, "carrier" if trip["seats"] > 1 else "single", c["id"]))
            out.append({"id": c["id"], "name": c["name"], "arrive_label": game_label(arrive), "depart_label": game_label(dep),
                        "price": trip["price"] if trip["seats"] == 1 else round(trip["price"] / trip["seats"]), "group": group})
        add_notification(conn, pid, f"{'🚚' if trip['seats'] > 1 else '🚛'} {names}: {what.lower()} {frm} → {to}"
                         + (f", выезд {game_label(dep)}" if trip["delay"] else "") + f" — прибудет {game_label(arrive)}")
    return out


@app.post("/api/travel")
def api_travel(data: TravelInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if not world.is_city(data.to):
        raise HTTPException(400, "Такого города нет")
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        row, tr = resolve_travel(conn, pid)
        if not row["home_city"]:
            raise HTTPException(400, "Сначала выбери свой город")
        if tr:
            raise HTTPException(400, "У тебя уже есть поездка — отмени её или дождись приезда")
        here = row["city"]
        if here == data.to:
            raise HTTPException(400, "Ты уже здесь")
        km = world.distance(here, data.to)
        now_ = game_now()
        has_garage = bool(conn.execute("SELECT 1 FROM player_property WHERE player_id=%s AND city=%s AND kind='garage'",
                                       (pid, data.to)).fetchone())
        if data.mode == "car":
            car = my_free_car(conn, pid, data.car_id, here, drive=True)
            trip = world.car_trip(car_spec_info(car), km)
            balance = charge(conn, pid, trip["fuel"], f"Бензин: {here} → {data.to}")
            tr = {"kind": "city", "mode": "car", "title": car["name"], "from": here, "to": data.to, "km": km,
                  "depart_at": now_.isoformat(), "arrive_at": (now_ + timedelta(hours=trip["hours"])).isoformat(),
                  "to_place": "garage" if has_garage else "station", "price": trip["fuel"], "car_id": car["id"]}
        else:
            want = parse_datetime(data.depart) if data.depart else None
            local = now_.astimezone(GAME_TZ)
            dep = next((d for d in world.departures(here, data.to, local)
                        if d["mode"] == data.mode and want and abs((d["depart"] - want).total_seconds()) < 90), None)
            if not dep:
                raise HTTPException(400, "Этот рейс уже недоступен — выбери другой")
            balance = charge(conn, pid, dep["price"], f"Билет: {dep['title'].lower()} {here} → {data.to}")
            tr = {"kind": "city", "mode": data.mode, "title": dep["title"], "from": here, "to": data.to, "km": km,
                  "depart_at": dep["depart"].astimezone(timezone.utc).isoformat(),
                  "arrive_at": dep["arrive"].astimezone(timezone.utc).isoformat(),
                  "to_place": "station", "price": dep["price"]}
        # Свои машины из этого города — следом на эвакуаторе (грузят, когда ты выезжаешь).
        towed = []
        tcars = [my_free_car(conn, pid, cid, here) for cid in dict.fromkeys(int(x) for x in (data.tow_ids or []))
                 if not (data.mode == "car" and cid == data.car_id)]
        if tcars:
            towed = dispatch_tow(conn, pid, tcars, here, data.to, parse_datetime(tr["depart_at"]), data.tow_kind)
            balance = balance_of(conn, pid)
            tr["tow"] = towed
        conn.execute("UPDATE players SET travel=%s WHERE id=%s", (json.dumps(tr, ensure_ascii=False), pid))
        return {"ok": True, "balance": balance, "travel": travel_view(tr), "tow": towed}


@app.post("/api/travel/cancel")
def api_travel_cancel(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        row, tr = resolve_travel(conn, pid)
        if not tr:
            raise HTTPException(400, "Поездки нет")
        if on_the_way(tr):
            raise HTTPException(400, "Ты уже в пути — отменить нельзя")
        refund = int(round(int(tr.get("price") or 0) * 0.9 / 10) * 10)
        conn.execute("UPDATE players SET travel=NULL, balance=balance+%s WHERE id=%s", (refund, pid))
        if refund:
            log_transaction(conn, pid, "world", "Возврат билета (90%)", refund)
        return {"ok": True, "refund": refund}


@app.post("/api/travel/skip")
def api_travel_skip(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        row, tr = resolve_travel(conn, pid)
        if not tr:
            raise HTTPException(400, "Поездки нет")
        left = (parse_datetime(tr["arrive_at"]) - game_now()).total_seconds()
        price = 0
        if left > 0:
            price = pay_skip(conn, pid, left, "приехать сразу")
            advance_time(conn, pid, left + 1)
        me = world_brief(conn, pid)
        return {"ok": True, "price": price, "skipped_hours": round(max(0, left) / 3600, 1), **me, **game_clock_info()}


@app.post("/api/tow/{car_id}/skip")
def api_tow_skip(car_id: int, x_telegram_init_data: str | None = Header(default=None)):
    """Промотать время до прибытия эвакуатора."""
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        car = conn.execute("SELECT id, city, arrive_at FROM cars WHERE id=%s AND owner_id=%s", (car_id, pid)).fetchone()
        if not car:
            raise HTTPException(404, "Машина не найдена")
        left = (parse_datetime(car["arrive_at"]) - game_now()).total_seconds() if car["arrive_at"] else 0
        if left <= 0:
            raise HTTPException(400, "Машина уже на месте")
        price = pay_skip(conn, pid, left, "дождаться эвакуатора")
        advance_time(conn, pid, left + 1)
        return {"ok": True, "price": price, "city": car["city"], "skipped_hours": round(left / 3600, 1), **game_clock_info()}


class MoveInput(BaseModel):
    place: str
    mode: str
    car_id: int | None = None


@app.post("/api/city/move")
def api_city_move(data: MoveInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        row, tr = resolve_travel(conn, pid)
        if not row["home_city"]:
            raise HTTPException(400, "Сначала выбери свой город")
        if tr:
            raise HTTPException(400, "Ты уже в дороге")
        here = row["city"]
        if data.place not in world.city_places(here, row["home_city"]):
            raise HTTPException(400, "Сюда не доехать")
        car = None
        if data.mode == "car":
            cars = conn.execute("SELECT * FROM cars WHERE owner_id=%s AND status IN ('owned','listed') AND city=%s ORDER BY id DESC",
                                (pid, here)).fetchall()
            at = row["place"] or "home"
            free = [c for c in cars if car_arrived(c) and car_drives(c) and car_spot(c) == at and not conn.execute(
                "SELECT 1 FROM sale_listings WHERE car_id=%s AND active=1", (c["id"],)).fetchone()]
            car = next((c for c in free if data.car_id is None or c["id"] == data.car_id), None)
            if not car:
                raise HTTPException(400, f"Здесь ({world.PLACES.get(at, {}).get('title', at)}) нет твоей машины — "
                                         f"доберись до неё пешком, на такси или автобусе")
            car = {**dict(car), **car_spec_info(car)}
        opt = next((o for o in world.move_options(here, row["place"] or "home", data.place, [car] if car else None) if o["mode"] == data.mode), None)
        if not opt:
            raise HTTPException(400, "Так не доехать")
        balance = charge(conn, pid, opt["price"], f"{opt['title']}: {world.PLACES[data.place]['title']}")
        now_ = game_now()
        tr = {"kind": "move", "mode": data.mode, "title": opt["title"], "from": here, "to": here, "km": 0,
              "from_place": row["place"], "to_place": data.place, "depart_at": now_.isoformat(),
              "arrive_at": (now_ + timedelta(minutes=opt["minutes"])).isoformat(), "price": opt["price"],
              "car_id": car["id"] if car else None}
        conn.execute("UPDATE players SET travel=%s WHERE id=%s", (json.dumps(tr, ensure_ascii=False), pid))
        return {"ok": True, "balance": balance, "travel": travel_view(tr)}


class FetchInput(BaseModel):
    car_id: int
    mode: str          # как добраться до машины: walk | bus | taxi
    to: str            # куда её перегнать


def fetch_plan(conn, pid, row, car_id, mode, to):
    """Перегон: добираешься до машины (пешком/автобус/такси) и едешь на ней куда нужно."""
    here = row["city"]
    car = conn.execute("SELECT * FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned','listed') AND city=%s",
                       (car_id, pid, here)).fetchone()
    if not car or not car_arrived(car):
        raise HTTPException(400, "Этой машины нет в городе")
    if conn.execute("SELECT 1 FROM sale_listings WHERE car_id=%s AND active=1", (car_id,)).fetchone():
        raise HTTPException(400, "Машина выставлена на продажу")
    at, spot = row["place"] or "home", car_spot(car)
    places = world.city_places(here, row["home_city"])
    if to not in places or to == spot:
        raise HTTPException(400, "Машина уже там")
    car = {**dict(car), **car_spec_info(car)}
    if car_drives(car):
        leg2 = next(o for o in world.move_options(here, spot, to, [car]) if o["mode"] == "car")
    else:
        d = world.place_dist(spot, to)
        prop = world.CITIES[here]["prop"]
        leg2 = dict(mode="tow", title="Эвакуатор", icon="🚛", minutes=int(30 + d * .3),
                    price=int(round((2000 + d * 40) * prop / 100) * 100), tow=True)
    if at == spot:
        leg1 = {"minutes": 0, "price": 0, "title": ""}
    else:
        leg1 = next((o for o in world.move_options(here, at, spot) if o["mode"] == mode), None)
        if not leg1:
            raise HTTPException(400, "Так до машины не добраться")
    return car, spot, leg1, leg2


@app.get("/api/city/fetch")
def api_city_fetch_quote(car_id: int, to: str, x_telegram_init_data: str | None = Header(default=None)):
    """Варианты перегона: как добраться до машины + сколько ехать на ней."""
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        row, tr = resolve_travel(conn, pid)
        if tr:
            raise HTTPException(400, "Ты уже в дороге")
        at = row["place"] or "home"
        car, spot, _, leg2 = fetch_plan(conn, pid, row, car_id, "taxi", to)
        legs = [{"mode": "here", "icon": "🔑", "title": "Ты рядом с ней", "minutes": 0, "price": 0}] if at == spot \
            else world.move_options(row["city"], at, spot)
        return {"car": car["name"], "spot": spot, "to": to, "drive": leg2["minutes"], "fuel": leg2["price"], "tow": bool(leg2.get("tow")),
                "options": [{"mode": o["mode"], "icon": o["icon"], "title": o["title"], "minutes": o["minutes"] + leg2["minutes"],
                             "price": o["price"] + leg2["price"], "leg1": o["minutes"]} for o in legs]}


@app.post("/api/city/fetch")
def api_city_fetch(data: FetchInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        row, tr = resolve_travel(conn, pid)
        if not row["home_city"]:
            raise HTTPException(400, "Сначала выбери свой город")
        if tr:
            raise HTTPException(400, "Ты уже в дороге")
        car, spot, leg1, leg2 = fetch_plan(conn, pid, row, data.car_id, data.mode, data.to)
        price, minutes = leg1["price"] + leg2["price"], leg1["minutes"] + leg2["minutes"]
        to_title = world.PLACES[data.to]["title"]
        balance = charge(conn, pid, price, f"Перегон {car['name']}: {world.PLACES[spot]['title']} → {to_title}")
        now_ = game_now()
        tr = {"kind": "move", "mode": "car", "title": f"Перегон {car['name']}", "from": row["city"], "to": row["city"], "km": 0,
              "from_place": spot, "real_from": row["place"], "via_mode": data.mode, "to_place": data.to,
              "depart_at": now_.isoformat(), "arrive_at": (now_ + timedelta(minutes=minutes)).isoformat(),
              "price": price, "car_id": car["id"]}
        conn.execute("UPDATE players SET travel=%s WHERE id=%s", (json.dumps(tr, ensure_ascii=False), pid))
        return {"ok": True, "balance": balance, "travel": travel_view(tr), "leg1": leg1["minutes"], "leg2": leg2["minutes"]}


# ---------------------------------------------------------
# АУКЦИОН: Москва, Петербург, Сочи — каждый день в 12:00, 5 лотов, вход по записи
# ---------------------------------------------------------
DAY_WORDS = ["Сегодня", "Завтра", "Послезавтра"]


def auc_local():
    return game_now().astimezone(GAME_TZ)


def auc_noon(day):
    y, m, d = map(int, day.split("-"))
    return datetime(y, m, d, auction.HOUR, 0, tzinfo=GAME_TZ)


def auc_t(day):
    """Секунды торгов: одна реальная секунда = одна игровая минута, 0 — 12:00."""
    return (game_now() - auc_noon(day)).total_seconds() / GAME_SPEED


def auc_lots(city, day):
    return auction.lots_for(city, day, CONDITION_FACTOR, DEFECTS)


def auc_day_label(day):
    d = datetime.strptime(day, "%Y-%m-%d").date()
    k = (d - auc_local().date()).days
    return (DAY_WORDS[k].lower() if 0 <= k < 3 else f"{d.day} {MONTHS[d.month - 1]}"), f"{d.day} {MONTHS[d.month - 1]}"


def auc_days():
    local = auc_local()
    out = []
    for k in range(3):
        d = (local + timedelta(days=k)).date()
        out.append({"day": d.isoformat(), "label": DAY_WORDS[k], "date": f"{d.day} {MONTHS[d.month - 1]}",
                    "reg_open": k > 0 or local.hour < auction.DOORS})
    return out


def auc_paddle(pid):
    return 10 + int(pid) % 89


def auc_phase(reg_state, t):
    if t < (auction.DOORS - auction.HOUR) * 60:
        return "early"
    if t < 0:
        return "waiting"
    if reg_state and json.loads(reg_state).get("done"):
        return "done"
    return "live"


@per_tx("auction_regs")
def auc_regs(conn, pid, day):
    return conn.execute("SELECT city, day, paddle, reminded, state FROM auction_regs WHERE player_id=%s AND day>=%s ORDER BY day, city",
                        (pid, day)).fetchall()


def auction_brief(conn, pid):
    """Ближайшая запись — для рабочего стола и напоминаний."""
    today = auc_local().date().isoformat()
    items = []
    for r in auc_regs(conn, pid, today):
        t = auc_t(r["day"])
        phase = auc_phase(r["state"], t)
        if r["day"] == today and phase == "done":
            continue
        when, date = auc_day_label(r["day"])
        items.append({"city": r["city"], "day": r["day"], "when": when, "date": date, "paddle": r["paddle"], "phase": phase,
                      "today": r["day"] == today})
        # напоминание: в день торгов с 9:00
        if r["day"] == today and not r["reminded"] and t >= -3 * 60:
            add_notification(conn, pid, f"🔨 Сегодня в 12:00 аукцион в г. {r['city']} — ты записан, табличка №{r['paddle']}. "
                                        f"Зал открывается в 11:00, не опоздай!")
            conn.execute("UPDATE auction_regs SET reminded=1 WHERE player_id=%s AND city=%s AND day=%s", (pid, r["city"], r["day"]))
    return {"cities": auction.CITIES, "hour": auction.HOUR, "fee": auction.FEE, "regs": items}


@app.get("/api/auction")
def api_auction(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        me = world_brief(conn, pid)
        regs = {(r["city"], r["day"]): r for r in conn.execute(
            "SELECT city, day, paddle, state FROM auction_regs WHERE player_id=%s AND day>=%s",
            (pid, auc_local().date().isoformat())).fetchall()}
        days = auc_days()
        cities = []
        for name in auction.CITIES:
            items = []
            for d in days:
                reg = regs.get((name, d["day"]))
                t = auc_t(d["day"])
                items.append({**d, "registered": bool(reg), "paddle": reg["paddle"] if reg else None,
                              "phase": auc_phase(reg["state"] if reg else None, t),
                              "lots": [auction.public_lot(x) for x in auc_lots(name, d["day"])]})
            cities.append({"name": name, "here": name == me["city"], "dist": world.distance(me["city"] or name, name),
                           "days": items})
        return {"fee": auction.FEE, "hour": auction.HOUR, "doors": auction.DOORS, "paddle": auc_paddle(pid),
                "city": me["city"], "place": me["place"], "cities": cities,
                "balance": balance_of(conn, pid),
                **game_clock_info()}


class AuctionRegInput(BaseModel):
    city: str
    day: str


@app.post("/api/auction/register")
def api_auction_register(data: AuctionRegInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if not auction.is_city(data.city):
        raise HTTPException(400, "В этом городе аукциона нет")
    day = next((d for d in auc_days() if d["day"] == data.day), None)
    if not day:
        raise HTTPException(400, "На эти торги записи нет")
    if not day["reg_open"]:
        raise HTTPException(400, f"Запись на сегодня закрыта — она идёт до {auction.DOORS}:00. Запишись на завтра")
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        if conn.execute("SELECT 1 FROM auction_regs WHERE player_id=%s AND city=%s AND day=%s",
                        (pid, data.city, data.day)).fetchone():
            raise HTTPException(400, "Ты уже записан на эти торги")
        balance = charge(conn, pid, auction.FEE, f"Запись на аукцион: {data.city}, {day['date']}")
        paddle = auc_paddle(pid)
        conn.execute("INSERT INTO auction_regs (player_id, city, day, paddle, paid) VALUES (%s,%s,%s,%s,%s)",
                     (pid, data.city, data.day, paddle, auction.FEE))
        conn.after.append(lambda: _halls.drop((pid, data.city, data.day)))
        add_notification(conn, pid, f"🔨 Ты записан на аукцион: г. {data.city}, {day['date']} в 12:00. Табличка №{paddle}. "
                                    f"Зал открывается в 11:00 — приезжай заранее.")
        return {"ok": True, "balance": balance, "paddle": paddle}


class AuctionBidInput(BaseModel):
    jump: int = 1


def auc_presence(conn, pid, look=False):
    """look — игрок просто смотрит: где он стоит, помним сами, пока он не в дороге."""
    row = player_seen(conn, pid) if look else None
    me = world_brief(conn, pid) if not row or row["travel"] else {"city": row["city"], "place": row["place"] or "home", "travel": None}
    city = me["city"]
    if not auction.is_city(city):
        raise HTTPException(400, "В этом городе аукциона нет — торги идут в Москве, Петербурге и Сочи")
    if me["travel"]:
        raise HTTPException(400, "Ты в дороге")
    if me["place"] != "auction":
        raise WorldError("go_place", "Сначала доберись до здания аукциона", city=city, place="auction", here_place=me["place"])
    return me, city


def auc_win(conn, pid, city, day):
    """Игрок выиграл лот: списываем деньги и ставим машину на стоянку аукциона."""
    def on_win(ls, lot):
        price = int(ls["price"])
        if garage_count(conn, pid) >= slots_for(conn, pid):
            add_notification(conn, pid, f"🔨 Лот «{lot['name']}» ушёл другому: в гаражах нет свободных мест")
            return False
        paid = conn.execute("UPDATE players SET balance=balance-%s WHERE id=%s AND balance>=%s RETURNING balance",
                            (price, pid, price)).fetchone()
        if not paid:
            add_notification(conn, pid, f"🔨 Лот «{lot['name']}» ушёл другому: не хватило денег на оплату")
            return False
        row = conn.execute("""
            INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, seller_name, description,
                              hidden_defects, brand, model, body, gearbox, color, color_hex, city, owners, photos, tag,
                              market_price, purchase_price, known_defects, price_city, spot)
            VALUES (%s,%s,%s,%s,%s,%s,%s,'owned','Аукцион',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'',%s,%s,'[]',%s,'auction')
            RETURNING id
        """, (pid, lot["name"], lot["year"], lot["mileage"], lot["condition"], lot["value"], round_price(lot["value"] * 0.85, 5000),
              f"Куплен на аукционе ({lot['source'].lower()}). Продавался как есть, без осмотра.",
              json.dumps(lot["defects"], ensure_ascii=False), lot["brand"], lot["model"], lot["body"], lot["gearbox"],
              lot["color"], lot["color_hex"], city, lot["owners"], 8, lot["value"], price, city)).fetchone()
        ls["car_id"] = row["id"]
        progress.track(conn, pid, "buy")
        progress.track(conn, pid, "buy_price", price, mode="max")
        xp_reward(conn, pid, 60)
        log_transaction(conn, pid, "buy", f"Аукцион: {lot['name']}", -price, car_id=row["id"])
        add_notification(conn, pid, f"🔨 Лот твой! {lot['name']} за {money_text(price)} ₽ — машина на стоянке аукциона в г. {city}")
        return True
    return on_win


def auc_hall_view(conn, pid, city, day, reg, st, t):
    lots = auc_lots(city, day)
    paddle = reg["paddle"]

    def who(ls, wid):
        if wid is None:
            return None
        if wid == "me":
            return {"id": "me", "me": True, "name": "Ты", "paddle": paddle, "color": "#ff9f32"}
        b = next((x for x in ls["bidders"] if x["id"] == wid), None)
        return {"id": wid, "name": b["name"], "paddle": b["paddle"], "color": b["color"]} if b else None

    out = []
    for ls in st["lots"]:
        lot = lots[ls["i"]]
        res = ls.get("result")
        out.append({**auction.public_lot(lot), "status": ls["status"], "price": ls["price"],
                    "winner": who(ls, res["winner"]) if res else None, "failed": bool(res and res.get("failed")),
                    "car_id": ls.get("car_id")})
    cur = auction.current(st)
    now_live = None
    if cur:
        lot = lots[cur["i"]]
        now_live = {"i": cur["i"], "status": cur["status"], "open": cur["open"], "deadline": cur["deadline"], "price": cur["price"],
                "leader": who(cur, cur["leader"]), "n": len(cur["bids"]),
                "bids": [{"t": b[0], "who": who(cur, b[1]), "price": b[2]} for b in cur["bids"][-12:]],
                "bidders": [who(cur, b["id"]) for b in cur["bidders"]],
                "next_price": auction.next_price(cur, lot["start"], lot["step"]), "step": lot["step"]}
    row = player_seen(conn, pid)
    return {"status": "waiting" if t < 0 else ("done" if cur is None else "live"), "t": round(t, 2),
            "city": city, "day": day, "paddle": paddle, "lots": out, "live": now_live,
            "balance": row["balance"],
            "cap": progress.price_cap(int(row["level"] or 1)), "counts": {"intro": auction.INTRO, "count": auction.COUNT, "after": auction.AFTER},
            **game_clock_info()}


_halls = live.Keep(3600, 1000)     # (игрок, город, день) → запись на торги и сохранённый ход


class _NeedSave(Exception):
    pass


def auc_reg(conn, pid, city, day):
    return remember(conn, _halls, (pid, city, day), lambda: conn.execute(
        "SELECT * FROM auction_regs WHERE player_id=%s AND city=%s AND day=%s", (pid, city, day)).fetchone())


def auc_look(conn, pid, city, day, t):
    """Зал на эту секунду, для просмотра. Соперники играют по seed, поэтому между ставками игрока ход торгов
    всегда один и тот же: считаем его в памяти, а в базу пишем только ставку, выигрыш игрока и конец торгов."""
    reg = auc_reg(conn, pid, city, day)
    if reg:
        lots = auc_lots(city, day)
        st = json.loads(reg["state"]) if reg["state"] else auction.new_state(city, day, pid, lots, reg["paddle"])

        def mine(ls, lot):
            raise _NeedSave          # игрок выиграл лот: деньги и машину — через базу

        try:
            auction.advance(st, lots, t, mine)
            if auction.current(st) is not None or st.get("done"):
                return reg, st, lots
        except _NeedSave:
            pass
    reg, st, lots = auc_load(conn, pid, city, day, t)
    auc_save(conn, pid, city, day, st)
    return reg, st, lots


def auc_load(conn, pid, city, day, t):
    reg = conn.execute("SELECT * FROM auction_regs WHERE player_id=%s AND city=%s AND day=%s FOR UPDATE",
                       (pid, city, day)).fetchone()
    if not reg:
        raise WorldError("no_reg", "Вас нет в списке участников. На торги пускают только по записи — "
                                   "записаться нужно заранее в приложении «Аукцион» на телефоне.", city=city)
    lots = auc_lots(city, day)
    st = json.loads(reg["state"]) if reg["state"] else auction.new_state(city, day, pid, lots, reg["paddle"])
    auction.advance(st, lots, t, auc_win(conn, pid, city, day))
    if auction.current(st) is None:
        st["done"] = True
    return reg, st, lots


def auc_save(conn, pid, city, day, st):
    conn.execute("UPDATE auction_regs SET state=%s WHERE player_id=%s AND city=%s AND day=%s",
                 (json.dumps(st, ensure_ascii=False), pid, city, day))
    conn.after.append(lambda: _halls.drop((pid, city, day)))


@app.get("/api/auction/hall")
def api_auction_hall(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        me, city = auc_presence(conn, pid, look=True)
        day = auc_local().date().isoformat()
        t = auc_t(day)
        if t < (auction.DOORS - auction.HOUR) * 60:
            # до 11:00 зал закрыт — но без записи всё равно не пустят
            if not auc_reg(conn, pid, city, day):
                raise WorldError("no_reg", "Вас нет в списке участников. На торги пускают только по записи — "
                                           "записаться нужно заранее в приложении «Аукцион» на телефоне.", city=city)
            return {"status": "early", "city": city, "day": day, "opens": f"{auction.DOORS}:00", "t": round(t, 2), **game_clock_info()}
        reg, st, lots = auc_look(conn, pid, city, day, t)
        return auc_hall_view(conn, pid, city, day, reg, st, t)


@app.post("/api/auction/bid")
def api_auction_bid(data: AuctionBidInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        me, city = auc_presence(conn, pid)
        day = auc_local().date().isoformat()
        t = auc_t(day)
        reg, st, lots = auc_load(conn, pid, city, day, t)
        cur = auction.current(st)
        if not cur or cur["status"] != "live":
            auc_save(conn, pid, city, day, st)
            raise HTTPException(400, "Сейчас ставки не принимаются")
        lot = lots[cur["i"]]
        price = auction.next_price(cur, lot["start"], lot["step"], max(1, min(5, data.jump)))
        cap = progress.price_cap(player_level(conn, pid))
        if cap is not None and price >= cap:
            auc_save(conn, pid, city, day, st)
            raise HTTPException(403, f"🔒 Ставки от {money_text(cap)} ₽ откроются на {progress.level_for_price(price)} уровне")
        bal = balance_of(conn, pid)
        if bal < price:
            auc_save(conn, pid, city, day, st)
            raise HTTPException(400, f"Не хватит денег: на счету {money_text(bal)} ₽")
        if garage_count(conn, pid) >= slots_for(conn, pid):
            auc_save(conn, pid, city, day, st)
            raise HTTPException(403, "🅿️ В гаражах нет мест — выигранную машину некуда будет поставить")
        try:
            auction.player_bid(st, lots, t, data.jump)
        except ValueError as e:
            auc_save(conn, pid, city, day, st)
            raise HTTPException(400, str(e))
        auc_save(conn, pid, city, day, st)
        return auc_hall_view(conn, pid, city, day, reg, st, t)


class PropertyInput(BaseModel):
    city: str
    kind: str   # garage | expand | workshop


@app.post("/api/property/buy")
def api_property_buy(data: PropertyInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if not world.is_city(data.city):
        raise HTTPException(400, "Такого города нет")
    with db() as conn:
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        row = require_presence(conn, pid, data.city, "Покупка")
        mine = {r["kind"]: int(r["slots"]) for r in property_rows(conn, pid) if r["city"] == data.city}
        if data.kind == "garage":
            if "garage" in mine:
                raise HTTPException(400, "Гараж здесь уже есть")
            price = world.prop_price(data.city, world.NEW_GARAGE)
            balance = charge(conn, pid, price, f"Гараж в городе {data.city}")
            conn.execute("INSERT INTO player_property (player_id, city, kind, slots, bought_at) VALUES (%s,%s,'garage',1,%s)",
                         (pid, data.city, now()))
            msg = f"🅿️ Куплен гараж в городе {data.city}"
        elif data.kind == "expand":
            if "garage" not in mine:
                raise HTTPException(400, "Сначала купи гараж")
            nxt = world.garage_next(data.city, mine["garage"])
            if not nxt:
                raise HTTPException(400, "Гараж уже максимальный")
            balance = charge(conn, pid, nxt["price"], f"Расширение гаража ({data.city}) до {nxt['slots']} мест")
            conn.execute("UPDATE player_property SET slots=%s WHERE player_id=%s AND city=%s AND kind='garage'",
                         (nxt["slots"], pid, data.city))
            msg = f"🅿️ Гараж расширен: {nxt['slots']} {'места' if nxt['slots'] < 5 else 'мест'}"
        elif data.kind == "workshop":
            if "workshop" in mine:
                raise HTTPException(400, "Мастерская здесь уже есть")
            price = world.workshop_price(data.city, row["home_city"])
            balance = charge(conn, pid, price, f"Мастерская в городе {data.city}")
            conn.execute("INSERT INTO player_property (player_id, city, kind, slots, bought_at) VALUES (%s,%s,'workshop',1,%s)",
                         (pid, data.city, now()))
            msg = f"🔧 Мастерская открыта: {data.city}"
        else:
            raise HTTPException(400, "Неизвестная покупка")
        add_notification(conn, pid, msg)
        return {"ok": True, "balance": balance, "message": msg}


class TowInput(BaseModel):
    car_id: int
    to: str


@app.post("/api/tow")
def api_tow(data: TowInput, x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if not world.is_city(data.to):
        raise HTTPException(400, "Такого города нет")
    with db() as conn:
        car = conn.execute("SELECT * FROM cars WHERE id=%s AND owner_id=%s AND status IN ('owned','listed') FOR UPDATE",
                           (data.car_id, pid)).fetchone()
        if not car:
            raise HTTPException(404, "Машина не найдена")
        frm = car["city"]
        my_free_car(conn, pid, data.car_id, frm)
        if frm == data.to:
            raise HTTPException(400, "Машина уже там")
        q = world.tow_quote(frm, data.to)
        balance = charge(conn, pid, q["price"], f"Эвакуатор {frm} → {data.to}: {car['name']}")
        arrive = game_now() + timedelta(hours=q["hours"])
        conn.execute("UPDATE cars SET city=%s, arrive_at=%s, tow_from=%s, tow_depart=%s, tow_group=%s, tow_kind='single', spot=NULL WHERE id=%s",
                     (data.to, arrive, frm, game_now(), uuid.uuid4().hex[:12], data.car_id))
        add_notification(conn, pid, f"🚛 {car['name']} едет на эвакуаторе в {data.to} — прибудет {game_label(arrive)}")
        return {"ok": True, "balance": balance, "arrive_label": game_label(arrive), "price": q["price"]}


_deep_at = 0.0


@app.get("/api/health")
def health(deep: bool = False, top: bool = False, x_telegram_init_data: str | None = Header(default=None)):
    """Живы ли сервер и база. Отвечаем по последнему настоящему обращению к базе: сюда каждые 10 минут стучится
    наш же пинг, и он не должен её будить. ?deep=1 — проверить базу прямо сейчас (не чаще раза в полминуты)."""
    global _deep_at
    if deep and time.monotonic() - _deep_at > 30:
        _deep_at = time.monotonic()
        try:
            with db(quiet=True) as conn:
                conn.execute("SELECT 1")
        except Exception as error:
            print(f"[DATABASE HEALTH ERROR] {type(error).__name__}: {error}")
    database_ok = live.db.ok
    try:
        owner = (not BOT_TOKEN and not ON_SERVER) or telegram_admin.is_admin(get_player_id(x_telegram_init_data))
    except HTTPException:
        owner = False
    if not owner:                     # чужим — только «жив ли»: внутренности сервера им знать незачем
        return {"ok": database_ok, "build": maintenance.build_id(), "game": "ПЕРЕКУП"}

    return {
        "ok": database_ok,
        "build": maintenance.build_id(),
        "online": live.online_count(),
        "db": {**live.db.view(), **({"top": live.db.top()} if top else {})},       # ?top=1 — на что уходит база
        **({"traffic": assets.Traffic.view()} if top else {}),                     # … и трафик
        "game": "ПЕРЕКУП",
        "ai": "GigaChat",
        "model": GIGACHAT_MODEL,
        "configured": bool(GIGACHAT_AUTH_KEY),
        "bot": telegram_admin.bot_status(),
        "database": db_move.name_of(DATABASE_URL) if database_ok else "не подключена"
    }


# ---------------------------------------------------------
# «С НУЛЯ ДО ИМПЕРИИ»: сюжет, статус, музей, лидеры, сезон, онлайн-аукцион
# ---------------------------------------------------------
from . import empire_routes, war, torgi, quests, plates_routes, hands  # noqa: E402

app.include_router(empire_routes.router)
app.include_router(war.router)
app.include_router(torgi.router)
app.include_router(quests.router)
app.include_router(plates_routes.router)
app.include_router(hands.router)
app.add_middleware(guard.Limits)
app.add_middleware(assets.Traffic)           # последним — значит, снаружи всех: считает то, что правда уходит
