import os
import re
import json
import hmac
import time
import uuid
import hashlib
import threading
import urllib.request
import urllib.error
import urllib.parse
import ssl
import random

from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from urllib.parse import parse_qsl

import psycopg
from psycopg.rows import dict_row
from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
BOT_TOKEN = os.getenv("BOT_TOKEN", "")
GIGACHAT_AUTH_KEY = os.getenv("GIGACHAT_AUTH_KEY", "").strip()
GIGACHAT_MODEL = os.getenv("GIGACHAT_MODEL", "GigaChat-2-Max")
CHANNEL_USERNAME = "@perekupappgame"
CHANNEL_URL = "https://t.me/perekupappgame"
GIGACHAT_TOKEN_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth"
GIGACHAT_CHAT_URL = "https://api.giga.chat/v1/chat/completions"
_gigachat_access_token = None
_gigachat_token_expires_at = 0
_gigachat_token_lock = threading.Lock()
app = FastAPI(title="ÐÐÐ ÐÐÐ£Ð")

BUYER_NAMES = ["ÐÐ»ÐµÐºÑÐµÐ¹", "ÐÐ°Ð²ÐµÐ»", "ÐÐµÐ½Ð¸Ñ", "ÐÐ¸ÑÐ°Ð¸Ð»", "Ð Ð¾Ð¼Ð°Ð½", "ÐÐ»ÑÑ", "ÐÐ³Ð¾Ñ", "Ð¡ÑÐ°Ð½Ð¸ÑÐ»Ð°Ð²"]
BUYER_FACTORS = [1.02, 0.98, 0.95, 0.92, 0.89, 0.86, 0.83, 0.80]
ONLINE_SECONDS = 90
BUYER_SPAWN_SECONDS = 75
MAX_BUYERS_PER_LISTING = 5


@contextmanager
def db():
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL Ð½Ðµ Ð·Ð°Ð´Ð°Ð½ Ð² Render")
    conn = psycopg.connect(DATABASE_URL, row_factory=dict_row, connect_timeout=15)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def columns(conn, table):
    rows = conn.execute("""
        SELECT column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name=%s
    """, (table,)).fetchall()
    return {r["column_name"] for r in rows}


def add_column(conn, table, name, definition):
    if name not in columns(conn, table):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")


def now():
    return datetime.now(timezone.utc).isoformat()


def parse_dt(value):
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except Exception:
        return datetime.now(timezone.utc) - timedelta(days=1)


def is_online(last_seen):
    return bool(last_seen and
                datetime.now(timezone.utc) - parse_dt(last_seen) < timedelta(seconds=ONLINE_SECONDS))


def init_db():
    with db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS players (
                id BIGINT PRIMARY KEY, balance BIGINT NOT NULL DEFAULT 1000000,
                level INTEGER NOT NULL DEFAULT 1, xp INTEGER NOT NULL DEFAULT 0
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS cars (
                id BIGSERIAL PRIMARY KEY, owner_id BIGINT, name TEXT NOT NULL,
                year INTEGER DEFAULT 2015, mileage INTEGER DEFAULT 150000,
                condition TEXT DEFAULT 'Ð¥Ð¾ÑÐ¾ÑÐµÐµ', price BIGINT NOT NULL DEFAULT 300000,
                min_price BIGINT NOT NULL DEFAULT 250000, status TEXT NOT NULL DEFAULT 'market',
                seller_name TEXT DEFAULT 'ÐÐ²ÑÐ¾ÑÐ°Ð»Ð¾Ð½', description TEXT DEFAULT ''
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS car_negotiations (
                id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL, car_id BIGINT NOT NULL,
                current_price BIGINT NOT NULL, original_price BIGINT NOT NULL,
                inspected INTEGER NOT NULL DEFAULT 0, updated_at TEXT,
                UNIQUE(player_id, car_id)
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS chat_messages (
                id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL, car_id BIGINT NOT NULL,
                sender TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS sale_listings (
                id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL, car_id BIGINT NOT NULL,
                price BIGINT NOT NULL, created_at TEXT, views INTEGER NOT NULL DEFAULT 0,
                favorites INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS favorites (
                id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL, car_id BIGINT NOT NULL,
                created_at TEXT, UNIQUE(player_id, car_id)
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS buyer_chats (
                id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL, listing_id BIGINT NOT NULL,
                buyer_name TEXT NOT NULL, budget BIGINT NOT NULL, offer BIGINT NOT NULL,
                inspected INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT, pending_offer BIGINT
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS buyer_chat_messages (
                id BIGSERIAL PRIMARY KEY, chat_id BIGINT NOT NULL, sender TEXT NOT NULL,
                message TEXT NOT NULL, created_at TEXT
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS notifications (
                id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL, message TEXT NOT NULL,
                created_at TEXT, is_read INTEGER NOT NULL DEFAULT 0
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS purchase_requests (
                id BIGSERIAL PRIMARY KEY, buyer_name TEXT NOT NULL, car_name TEXT NOT NULL,
                budget BIGINT NOT NULL, description TEXT DEFAULT ''
            )
        """)

        # Ð¢Ð¾Ð»ÑÐºÐ¾ Ð´Ð¾Ð±Ð°Ð²Ð¾ÑÐ½ÑÐµ Ð¼Ð¸Ð³ÑÐ°ÑÐ¸Ð¸: ÑÑÑÐµÑÑÐ²ÑÑÑÐ¸Ðµ ÑÐ°Ð±Ð»Ð¸ÑÑ Ð¸ Ð´Ð°Ð½Ð½ÑÐµ Ð½Ðµ ÑÐ´Ð°Ð»ÑÑÑÑÑ.
        for name, definition in [
            ("level", "INTEGER NOT NULL DEFAULT 1"), ("xp", "INTEGER NOT NULL DEFAULT 0"),
            ("last_seen_at", "TEXT")
        ]:
            add_column(conn, "players", name, definition)
        for name, definition in [
            ("year", "INTEGER DEFAULT 2015"), ("mileage", "INTEGER DEFAULT 150000"),
            ("condition", "TEXT DEFAULT 'Ð¥Ð¾ÑÐ¾ÑÐµÐµ'"), ("min_price", "BIGINT DEFAULT 250000"),
            ("status", "TEXT DEFAULT 'market'"), ("seller_name", "TEXT DEFAULT 'ÐÐ²ÑÐ¾ÑÐ°Ð»Ð¾Ð½'"),
            ("description", "TEXT DEFAULT ''")
        ]:
            add_column(conn, "cars", name, definition)
        for name, definition in [
            ("views", "INTEGER NOT NULL DEFAULT 0"), ("favorites", "INTEGER NOT NULL DEFAULT 0"),
            ("active", "INTEGER NOT NULL DEFAULT 1"), ("created_at", "TEXT"),
            ("last_buyer_spawn_at", "TEXT")
        ]:
            add_column(conn, "sale_listings", name, definition)
        for name, definition in [
            ("inspected", "INTEGER NOT NULL DEFAULT 0"),
            ("status", "TEXT NOT NULL DEFAULT 'active'"), ("pending_offer", "BIGINT"),
            ("decision", "TEXT NOT NULL DEFAULT 'pending'"),
            ("next_activity_at", "TEXT"), ("unread_count", "INTEGER NOT NULL DEFAULT 0"),
            ("inspection_result", "TEXT")
        ]:
            add_column(conn, "buyer_chats", name, definition)
        for name, definition in [
            ("current_price", "BIGINT NOT NULL DEFAULT 0"),
            ("original_price", "BIGINT NOT NULL DEFAULT 0"),
            ("inspected", "INTEGER NOT NULL DEFAULT 0"), ("updated_at", "TEXT")
        ]:
            add_column(conn, "car_negotiations", name, definition)
        add_column(conn, "chat_messages", "created_at", "TEXT")
        add_column(conn, "buyer_chat_messages", "created_at", "TEXT")

        count = conn.execute("SELECT COUNT(*) AS n FROM cars WHERE status='market'").fetchone()["n"]
        if count == 0:
            npc_cars = [
                ("ÐÐÐ 2114", 2008, 185000, "Ð£ÑÑÐ°Ð²ÑÐµÐµ", 145000, 110000, "ÐÑÑÑ Ð¼ÐµÐ»ÐºÐ¸Ðµ Ð½ÐµÐ´Ð¾ÑÑÑÑ Ð¿Ð¾ ÐºÑÐ·Ð¾Ð²Ñ. ÐÐ° ÑÐ¾Ð´Ñ."),
                ("BMW 3 ÑÐµÑÐ¸Ð¸", 2012, 210000, "Ð¥Ð¾ÑÐ¾ÑÐµÐµ", 780000, 680000, "ÐÑÐ¶Ð½Ð° Ð½ÐµÐ±Ð¾Ð»ÑÑÐ°Ñ ÐºÐ¾ÑÐ¼ÐµÑÐ¸ÐºÐ°. ÐÐ²Ð¸Ð³Ð°ÑÐµÐ»Ñ ÑÐ°Ð±Ð¾ÑÐ°ÐµÑ ÑÐ¾Ð²Ð½Ð¾."),
                ("Volkswagen Passat", 2015, 165000, "Ð¥Ð¾ÑÐ¾ÑÐµÐµ", 950000, 830000, "Ð¡ÐµÐ¼ÐµÐ¹Ð½ÑÐ¹ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ, ÐµÑÑÑ Ð¸ÑÑÐ¾ÑÐ¸Ñ Ð¾Ð±ÑÐ»ÑÐ¶Ð¸Ð²Ð°Ð½Ð¸Ñ."),
                ("Toyota Camry", 2014, 190000, "ÐÑÐ»Ð¸ÑÐ½Ð¾Ðµ", 1450000, 1300000, "Ð£ÑÐ¾Ð¶ÐµÐ½Ð½ÑÐ¹ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ, Ð±ÐµÐ· ÑÐµÑÑÑÐ·Ð½ÑÑ Ð²Ð»Ð¾Ð¶ÐµÐ½Ð¸Ð¹."),
                ("Kia Rio", 2017, 120000, "Ð¥Ð¾ÑÐ¾ÑÐµÐµ", 850000, 740000, "Ð­ÐºÐ¾Ð½Ð¾Ð¼Ð¸ÑÐ½ÑÐ¹ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ Ð´Ð»Ñ Ð³Ð¾ÑÐ¾Ð´Ð°."),
                ("Mercedes-Benz E-Class", 2011, 230000, "Ð¡ÑÐµÐ´Ð½ÐµÐµ", 1100000, 920000, "ÐÑÑÑ Ð²Ð¾Ð¿ÑÐ¾ÑÑ Ð¿Ð¾ Ð¿Ð¾Ð´Ð²ÐµÑÐºÐµ, ÑÐ¾ÑÐ³ Ñ ÐºÐ°Ð¿Ð¾ÑÐ°.")
            ]
            sellers = ["Ð¡ÐµÑÐ³ÐµÐ¹", "ÐÐ½Ð´ÑÐµÐ¹", "ÐÐ¸ÐºÑÐ¾Ñ", "ÐÐ¼Ð¸ÑÑÐ¸Ð¹", "ÐÐ³Ð¾ÑÑ", "ÐÐ°ÐºÑÐ¸Ð¼"]
            for i, car in enumerate(npc_cars):
                name, year, mileage, condition, price, minimum, description = car
                conn.execute("""
                    INSERT INTO cars (owner_id,name,year,mileage,condition,price,min_price,status,seller_name,description)
                    VALUES (NULL,%s,%s,%s,%s,%s,%s,'market',%s,%s)
                """, (name, year, mileage, condition, price, minimum, sellers[i], description))

        request_count = conn.execute("SELECT COUNT(*) AS n FROM purchase_requests").fetchone()["n"]
        if request_count == 0:
            requests = [
                ("ÐÐ»ÐµÐºÑÐµÐ¹", "Toyota Camry", 1500000, "ÐÑÑ ÑÑÐ¾Ð¶ÐµÐ½Ð½ÑÑ Camry Ð±ÐµÐ· ÑÐµÑÑÑÐ·Ð½ÑÑ ÐÐ¢Ð."),
                ("ÐÐ°Ð²ÐµÐ»", "BMW 3 ÑÐµÑÐ¸Ð¸", 900000, "Ð Ð°ÑÑÐ¼Ð¾ÑÑÑ Ð²Ð°ÑÐ¸Ð°Ð½ÑÑ Ñ ÑÐ¾ÑÐ³Ð¾Ð¼."),
                ("ÐÐµÐ½Ð¸Ñ", "Kia Rio", 900000, "ÐÑÐ¶Ð½Ð° Ð¼Ð°ÑÐ¸Ð½Ð° Ð½Ð° ÐºÐ°Ð¶Ð´ÑÐ¹ Ð´ÐµÐ½Ñ."),
                ("ÐÐ¸ÑÐ°Ð¸Ð»", "Volkswagen Passat", 1000000, "ÐÐ½ÑÐµÑÐµÑÑÐµÑ Passat Ð² ÑÐ¾ÑÐ¾ÑÐµÐ¼ ÑÐ¾ÑÑÐ¾ÑÐ½Ð¸Ð¸."),
                ("Ð Ð¾Ð¼Ð°Ð½", "ÐÑÐ±Ð¾Ð¹ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ", 700000, "Ð Ð°ÑÑÐ¼Ð¾ÑÑÑ ÑÐ°Ð·Ð½ÑÐµ Ð²Ð°ÑÐ¸Ð°Ð½ÑÑ Ð´Ð¾ Ð¼Ð¾ÐµÐ³Ð¾ Ð±ÑÐ´Ð¶ÐµÑÐ°.")
            ]
            with conn.cursor() as cur:
                cur.executemany("""
                    INSERT INTO purchase_requests (buyer_name,car_name,budget,description)
                    VALUES (%s,%s,%s,%s)
                """, requests)


def get_player_id(init_data: str | None):
    if not BOT_TOKEN:
        return 1
    if not init_data:
        raise HTTPException(401, "ÐÑÐºÑÐ¾Ð¹ Ð¸Ð³ÑÑ ÑÐµÑÐµÐ· Telegram")
    try:
        data = dict(parse_qsl(init_data, keep_blank_values=True))
        received_hash = data.pop("hash", None)
        if not received_hash:
            raise ValueError("ÐÐµÑ hash")
        check_string = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
        secret_key = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
        calculated_hash = hmac.new(secret_key, check_string.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(calculated_hash, received_hash):
            raise ValueError("ÐÐµÐ²ÐµÑÐ½Ð°Ñ Ð¿Ð¾Ð´Ð¿Ð¸ÑÑ")
        if time.time() - int(data.get("auth_date", "0")) > 86400:
            raise ValueError("Ð¡ÑÐ¾Ðº Ð°Ð²ÑÐ¾ÑÐ¸Ð·Ð°ÑÐ¸Ð¸ Ð¸ÑÑÑÐº")
        return int(json.loads(data["user"])["id"])
    except Exception:
        raise HTTPException(401, "ÐÐµ ÑÐ´Ð°Ð»Ð¾ÑÑ Ð¿ÑÐ¾Ð²ÐµÑÐ¸ÑÑ Telegram")


def is_channel_subscribed(user_id):
    if not BOT_TOKEN:
        raise RuntimeError("BOT_TOKEN Ð½Ðµ Ð·Ð°Ð´Ð°Ð½ Ð² Render")
    query = urllib.parse.urlencode({"chat_id": CHANNEL_USERNAME, "user_id": user_id})
    request = urllib.request.Request(
        f"https://api.telegram.org/bot{BOT_TOKEN}/getChatMember?{query}",
        headers={"Accept": "application/json", "User-Agent": "PerekupGame/1.0"}
    )
    try:
        with urllib.request.urlopen(request, timeout=15, context=ssl.create_default_context()) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        print(f"[SUBSCRIPTION HTTP ERROR] status={error.code}")
        raise RuntimeError("Telegram Ð½Ðµ ÑÐ¼Ð¾Ð³ Ð¿ÑÐ¾Ð²ÐµÑÐ¸ÑÑ Ð¿Ð¾Ð´Ð¿Ð¸ÑÐºÑ")
    except urllib.error.URLError as error:
        print(f"[SUBSCRIPTION CONNECTION ERROR] {type(error).__name__}")
        raise RuntimeError("ÐÐµ ÑÐ´Ð°Ð»Ð¾ÑÑ ÑÐ²ÑÐ·Ð°ÑÑÑÑ Ñ Telegram")
    if not result.get("ok"):
        print(f"[SUBSCRIPTION TELEGRAM ERROR] {str(result.get('description',''))[:300]}")
        raise RuntimeError("Telegram Ð²ÐµÑÐ½ÑÐ» Ð¾ÑÐ¸Ð±ÐºÑ Ð¿ÑÐ¾Ð²ÐµÑÐºÐ¸ Ð¿Ð¾Ð´Ð¿Ð¸ÑÐºÐ¸")
    member = result.get("result") or {}
    status = member.get("status")
    return status in ("creator", "administrator", "member") or (
        status == "restricted" and member.get("is_member") is True
    )


def player_id_from_header(x_telegram_init_data: str | None):
    pid = get_player_id(x_telegram_init_data)
    try:
        subscribed = is_channel_subscribed(pid)
    except Exception as error:
        print(f"[SUBSCRIPTION CHECK ERROR] {type(error).__name__}: {error}")
        raise HTTPException(503, "ÐÐµ ÑÐ´Ð°Ð»Ð¾ÑÑ Ð¿ÑÐ¾Ð²ÐµÑÐ¸ÑÑ Ð¿Ð¾Ð´Ð¿Ð¸ÑÐºÑ. ÐÐ¾Ð¿ÑÐ¾Ð±ÑÐ¹ ÐµÑÑ ÑÐ°Ð·.")
    if not subscribed:
        raise HTTPException(403, "ÐÐ»Ñ Ð²ÑÐ¾Ð´Ð° Ð² Ð¸Ð³ÑÑ Ð¿Ð¾Ð´Ð¿Ð¸ÑÐ¸ÑÑ Ð½Ð° ÐºÐ°Ð½Ð°Ð» @perekupappgame")
    with db() as conn:
        conn.execute("INSERT INTO players (id) VALUES (%s) ON CONFLICT (id) DO NOTHING", (pid,))
    return pid


@app.get("/api/subscription")
def api_subscription(x_telegram_init_data: str | None = Header(default=None)):
    pid = get_player_id(x_telegram_init_data)
    try:
        subscribed = is_channel_subscribed(pid)
    except Exception as error:
        print(f"[SUBSCRIPTION API ERROR] {type(error).__name__}: {error}")
        raise HTTPException(503, "ÐÐµ ÑÐ´Ð°Ð»Ð¾ÑÑ Ð¿ÑÐ¾Ð²ÐµÑÐ¸ÑÑ Ð¿Ð¾Ð´Ð¿Ð¸ÑÐºÑ. ÐÐ¾Ð¿ÑÐ¾Ð±ÑÐ¹ ÐµÑÑ ÑÐ°Ð·.")
    return {"subscribed": subscribed, "channel_url": CHANNEL_URL}


def row_dict(row):
    return dict(row) if row else None


def get_car(conn, car_id):
    return conn.execute("SELECT * FROM cars WHERE id=%s", (car_id,)).fetchone()


def get_listing(conn, listing_id, player_id=None):
    query = """
        SELECT sl.*,c.name,c.year,c.mileage,c.condition,c.description,c.owner_id,c.status
        FROM sale_listings sl JOIN cars c ON c.id=sl.car_id
        WHERE sl.id=%s AND sl.active=1
    """
    args = [listing_id]
    if player_id is not None:
        query += " AND sl.player_id=%s"
        args.append(player_id)
    return conn.execute(query, args).fetchone()


def add_notification(conn, player_id, message):
    conn.execute(
        "INSERT INTO notifications (player_id,message,created_at) VALUES (%s,%s,%s)",
        (player_id, message, now())
    )


def xp_reward(conn, player_id, amount):
    conn.execute("UPDATE players SET xp=xp+%s WHERE id=%s", (amount, player_id))
    player = conn.execute("SELECT xp,level FROM players WHERE id=%s", (player_id,)).fetchone()
    xp, level = player["xp"], player["level"]
    while xp >= level * 500:
        xp -= level * 500
        level += 1
    conn.execute("UPDATE players SET xp=%s,level=%s WHERE id=%s", (xp, level, player_id))


def parse_price(text):
    if not text:
        return None
    value = str(text).lower().replace("\u00a0", " ").replace("Ñ", "Ðµ")
    for pattern, multiplier in [
        (r"(\d+(?:[.,]\d+)?)\s*(?:Ð¼Ð»Ð½|Ð¼Ð¸Ð»Ð»Ð¸Ð¾Ð½(?:Ð°|Ð¾Ð²)?)\b", 1000000),
        (r"(\d+(?:[.,]\d+)?)\s*(?:ÑÑÑ(?:ÑÑ)?\.?|ÑÑÑÑÑÐ¸|ÑÑÑÑÑ)\b", 1000),
        (r"(\d+(?:[.,]\d+)?)\s*Ðº\b", 1000)
    ]:
        matches = re.findall(pattern, value)
        if matches:
            try:
                result = int(float(matches[-1].replace(",", ".")) * multiplier)
                if result > 0:
                    return result
            except ValueError:
                pass
    matches = re.findall(r"(?<!\d)(\d{1,3}(?:[ \u00a0]\d{3})+|\d{4,9})(?!\d)", value)
    if matches:
        try:
            result = int(re.sub(r"\D", "", matches[-1]))
            return result if result > 0 else None
        except ValueError:
            pass
    return None


def buyer_accepts_offer(reply):
    text = str(reply or "").lower().replace("Ñ", "Ðµ")
    negatives = ["Ð½Ðµ ÑÐ¾Ð³Ð»Ð°ÑÐµÐ½", "Ð½Ðµ ÑÐ¾Ð³Ð»Ð°ÑÐ½Ð°", "Ð½Ðµ ÑÑÑÑÐ°Ð¸Ð²Ð°ÐµÑ", "Ð½Ðµ Ð¿Ð¾Ð´ÑÐ¾Ð´Ð¸Ñ",
                 "Ð½Ðµ Ð³Ð¾ÑÐ¾Ð²", "Ð½Ðµ Ð³Ð¾ÑÐ¾Ð²Ð°", "Ð½Ðµ Ð´Ð¾Ð³Ð¾Ð²Ð¾ÑÐ¸Ð»Ð¸ÑÑ", "ÑÐ»Ð¸ÑÐºÐ¾Ð¼ Ð´Ð¾ÑÐ¾Ð³Ð¾",
                 "Ð½Ðµ Ð¿Ð¾ÑÑÐ½Ñ", "Ð²ÑÑÐµ Ð¼Ð¾ÐµÐ³Ð¾ Ð±ÑÐ´Ð¶ÐµÑÐ°"]
    if any(p in text for p in negatives):
        return False
    positives = ["ÑÐ¾Ð³Ð»Ð°ÑÐµÐ½", "ÑÐ¾Ð³Ð»Ð°ÑÐ½Ð°", "Ð´Ð¾Ð³Ð¾Ð²Ð¾ÑÐ¸Ð»Ð¸ÑÑ", "Ð¿Ð¾ ÑÑÐºÐ°Ð¼", "ÑÑÑÑÐ°Ð¸Ð²Ð°ÐµÑ",
                 "Ð±ÐµÑÑ Ð·Ð°", "Ð³Ð¾ÑÐ¾Ð² ÐºÑÐ¿Ð¸ÑÑ Ð·Ð°", "Ð³Ð¾ÑÐ¾Ð² Ð²Ð·ÑÑÑ Ð·Ð°", "Ð¿ÑÐ¸Ð½Ð¸Ð¼Ð°Ñ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶ÐµÐ½Ð¸Ðµ"]
    return any(p in text for p in positives)


def buyer_counter_offer(reply, current_offer, budget):
    text = str(reply or "").lower()
    phrases = ["Ð¼Ð¾Ð³Ñ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶Ð¸ÑÑ", "Ð¿ÑÐµÐ´Ð»Ð°Ð³Ð°Ñ", "Ð¿Ð¾Ð´Ð½Ð¸Ð¼Ñ Ð´Ð¾", "Ð¿Ð¾Ð²ÑÑÑ Ð´Ð¾",
               "Ð³Ð¾ÑÐ¾Ð² Ð´Ð°ÑÑ", "Ð¼Ð¾Ñ ÑÐµÐ½Ð°", "Ð¼Ð¾Ð³Ñ Ð´Ð°ÑÑ", "Ð´Ð°Ð¼ Ð·Ð°", "Ð¿ÑÐµÐ´Ð»Ð°Ð³Ð°Ñ Ð·Ð°"]
    if not any(p in text for p in phrases):
        return None
    amount = parse_price(text)
    return amount if amount and current_offer < amount <= budget else None


def negotiate_price(message, current_price, minimum_price):
    text = message.lower()
    proposed = parse_price(message)
    if proposed is not None:
        if proposed < minimum_price:
            return current_price, "low"
        if proposed < current_price:
            return proposed, "accepted"
        return current_price, "high"
    if any(w in text for w in ["ÑÐºÐ¸Ð½Ñ", "ÑÑÑÑÐ¿Ð¸", "Ð´ÐµÑÐµÐ²Ð»Ðµ", "ÑÐ¾ÑÐ³", "Ð´Ð¾ÑÐ¾Ð³Ð¾", "Ð¼ÐµÐ½ÑÑÐµ", "ÑÐ½Ð¸Ð·Ñ", "Ð·Ð°Ð±ÐµÑÑ Ð·Ð°"]):
        return max(minimum_price, current_price - max(1000, int(current_price * 0.02))), "counter"
    return current_price, "none"


def get_gigachat_access_token():
    global _gigachat_access_token, _gigachat_token_expires_at
    if not GIGACHAT_AUTH_KEY:
        raise RuntimeError("GIGACHAT_AUTH_KEY Ð½Ðµ Ð·Ð°Ð´Ð°Ð½ Ð² Render")
    with _gigachat_token_lock:
        if _gigachat_access_token and time.time() < _gigachat_token_expires_at - 60:
            return _gigachat_access_token
        body = urllib.parse.urlencode({"scope": "GIGACHAT_API_PERS"}).encode("utf-8")
        request = urllib.request.Request(
            GIGACHAT_TOKEN_URL, data=body,
            headers={"Authorization": f"Basic {GIGACHAT_AUTH_KEY}",
                     "Content-Type": "application/x-www-form-urlencoded",
                     "Accept": "application/json", "RqUID": str(uuid.uuid4()),
                     "User-Agent": "PerekupGame/1.0"}, method="POST"
        )
        try:
            with urllib.request.urlopen(request, timeout=30, context=ssl.create_default_context()) as response:
                result = json.loads(response.read().decode("utf-8"))
            token = result.get("access_token")
            if not token:
                raise RuntimeError(f"GigaChat Ð½Ðµ Ð²ÐµÑÐ½ÑÐ» access_token: {result}")
            _gigachat_access_token = token
            _gigachat_token_expires_at = float(result.get("expires_at") or time.time() + 1700)
            print("[GIGACHAT AUTH OK] Access token Ð¿Ð¾Ð»ÑÑÐµÐ½")
            return token
        except urllib.error.HTTPError as error:
            print(f"[GIGACHAT AUTH HTTP ERROR] status={error.code}; body={error.read().decode('utf-8',errors='replace')[:1500]}")
            raise


def get_ai_reply(system_prompt, history, user_message, ai_sender="seller", fallback=None):
    if fallback is None:
        fallback = ("ÐÐ¾Ð½ÑÐ» Ð²Ð°Ñ. ÐÐ°ÑÐ¸Ð½Ð° Ð¼ÐµÐ½Ñ Ð·Ð°Ð¸Ð½ÑÐµÑÐµÑÐ¾Ð²Ð°Ð»Ð°. Ð Ð°ÑÑÐºÐ°Ð¶Ð¸ÑÐµ Ð¿Ð¾Ð´ÑÐ¾Ð±Ð½ÐµÐµ Ð¾ ÑÐ¾ÑÑÐ¾ÑÐ½Ð¸Ð¸."
                    if ai_sender == "buyer" else
                    "ÐÐ´ÑÐ°Ð²ÑÑÐ²ÑÐ¹ÑÐµ! ÐÐ°ÑÐ¸Ð½Ð° ÐµÑÑ Ð¿ÑÐ¾Ð´Ð°ÑÑÑÑ. Ð§ÑÐ¾ Ð¸Ð¼ÐµÐ½Ð½Ð¾ Ð²Ð°Ñ Ð¸Ð½ÑÐµÑÐµÑÑÐµÑ?")
    if not GIGACHAT_AUTH_KEY:
        print("[AI ERROR] GIGACHAT_AUTH_KEY Ð½Ðµ Ð·Ð°Ð´Ð°Ð½ Ð² Render")
        return fallback
    messages = [{"role": "system", "content": system_prompt}]
    for item in history[-14:]:
        sender, content = item["sender"], str(item["message"]).strip()
        if content:
            messages.append({"role": "assistant" if sender == ai_sender else "user", "content": content})
    messages.append({"role": "user", "content": user_message})
    try:
        payload = {"model": GIGACHAT_MODEL, "messages": messages, "temperature": 0.85,
                   "max_tokens": 350, "top_p": 0.9, "stream": False}
        request = urllib.request.Request(
            GIGACHAT_CHAT_URL,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Authorization": f"Bearer {get_gigachat_access_token()}",
                     "Content-Type": "application/json", "Accept": "application/json",
                     "User-Agent": "PerekupGame/1.0"}, method="POST"
        )
        with urllib.request.urlopen(request, timeout=60, context=ssl.create_default_context()) as response:
            result = json.loads(response.read().decode("utf-8"))
        reply = result.get("choices", [{}])[0].get("message", {}).get("content", "")
        if isinstance(reply, list):
            reply = "".join(part.get("text", "") for part in reply if isinstance(part, dict))
        reply = str(reply).strip()
        if not reply:
            return fallback
        print(f"[AI OK] provider=GigaChat, model={GIGACHAT_MODEL}, role={ai_sender}")
        return reply[:2000]
    except urllib.error.HTTPError as error:
        print(f"[GIGACHAT HTTP ERROR] status={error.code}; model={GIGACHAT_MODEL}; body={error.read().decode('utf-8',errors='replace')[:2000]}")
        return fallback
    except Exception as error:
        print(f"[GIGACHAT ERROR] {type(error).__name__}: {error}")
        return fallback


class MessageInput(BaseModel):
    message: str


class ListingInput(BaseModel):
    car_id: int
    price: int


class FavoriteInput(BaseModel):
    car_id: int


class DealInput(BaseModel):
    chat_id: int


@app.get("/")
def index():
    return FileResponse(os.path.join(BASE_DIR, "static", "index.html"))


app.mount("/static", StaticFiles(directory=os.path.join(BASE_DIR, "static")), name="static")


# ---------------------------------------------------------
# ONLINE ACTIVITY: NPCs act only while the player is online.
# Frontend should POST /api/presence every 25-30 seconds.
# ---------------------------------------------------------

def add_buyer_message(conn, chat_id, player_id, message):
    conn.execute("""
        INSERT INTO buyer_chat_messages (chat_id,sender,message,created_at)
        VALUES (%s,'buyer',%s,%s)
    """, (chat_id, message, now()))
    conn.execute("""
        UPDATE buyer_chats SET unread_count=COALESCE(unread_count,0)+1
        WHERE id=%s
    """, (chat_id,))
    add_notification(conn, player_id, message[:180])


def online_activity_tick(conn, pid):
    player = conn.execute("SELECT last_seen_at FROM players WHERE id=%s", (pid,)).fetchone()
    if not player or not is_online(player["last_seen_at"]):
        return

    # ÐÐ¾ÑÑÐµÐ¿ÐµÐ½Ð½Ð¾ ÑÐ¾Ð·Ð´Ð°ÑÐ¼ Ð½Ðµ Ð±Ð¾Ð»ÐµÐµ Ð¾Ð´Ð½Ð¾Ð³Ð¾ Ð½Ð¾Ð²Ð¾Ð³Ð¾ NPC Ð·Ð° Ð¸Ð½ÑÐµÑÐ²Ð°Ð».
    listings = conn.execute("""
        SELECT sl.*,c.name,c.year,c.mileage,c.condition,c.description
        FROM sale_listings sl JOIN cars c ON c.id=sl.car_id
        WHERE sl.player_id=%s AND sl.active=1
        ORDER BY sl.id
    """, (pid,)).fetchall()

    current = datetime.now(timezone.utc)
    for listing in listings:
        total = conn.execute(
            "SELECT COUNT(*) AS n FROM buyer_chats WHERE listing_id=%s AND player_id=%s",
            (listing["id"], pid)
        ).fetchone()["n"]
        last_spawn = listing.get("last_buyer_spawn_at")
        if total < MAX_BUYERS_PER_LISTING and (
            not last_spawn or current - parse_dt(last_spawn) >= timedelta(seconds=BUYER_SPAWN_SECONDS)
        ):
            idx = total % len(BUYER_NAMES)
            name = BUYER_NAMES[idx]
            factor = BUYER_FACTORS[idx]
            budget = max(1, int(listing["price"] * factor))
            offer = min(budget, int(listing["price"] * random.uniform(0.88, 0.96)))
            chat_id = conn.execute("""
                INSERT INTO buyer_chats
                (player_id,listing_id,buyer_name,budget,offer,inspected,status,created_at,
                 decision,next_activity_at,unread_count)
                VALUES (%s,%s,%s,%s,%s,0,'active',%s,'pending',%s,1)
                RETURNING id
            """, (pid, listing["id"], name, budget, offer, now(),
                  (current + timedelta(seconds=random.randint(55, 100))).isoformat())).fetchone()["id"]
            greeting = (
                f"ÐÐ´ÑÐ°Ð²ÑÑÐ²ÑÐ¹ÑÐµ! Ð£Ð²Ð¸Ð´ÐµÐ» Ð²Ð°ÑÐµ Ð¾Ð±ÑÑÐ²Ð»ÐµÐ½Ð¸Ðµ Ð¾ {listing['name']}. "
                f"ÐÐ¾Ð³Ñ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶Ð¸ÑÑ {offer:,} â½. ÐÐ²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ ÐµÑÑ Ð¿ÑÐ¾Ð´Ð°ÑÑÑÑ?"
            ).replace(",", " ")
            conn.execute("""
                INSERT INTO buyer_chat_messages (chat_id,sender,message,created_at)
                VALUES (%s,'buyer',%s,%s)
            """, (chat_id, greeting, now()))
            conn.execute("UPDATE sale_listings SET last_buyer_spawn_at=%s WHERE id=%s", (now(), listing["id"]))
            add_notification(conn, pid, f"ÐÐ¾Ð²ÑÐ¹ Ð¿Ð¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ: {name} Ð¸Ð½ÑÐµÑÐµÑÑÐµÑÑÑ {listing['name']}")
            return

    # Ð¡ÑÑÐµÑÑÐ²ÑÑÑÐ¸Ðµ NPC Ð¿ÑÐ¾Ð´Ð¾Ð»Ð¶Ð°ÑÑ Ð´Ð¸Ð°Ð»Ð¾Ð³ Ð½ÐµÐ±Ð¾Ð»ÑÑÐ¸Ð¼Ð¸ Ð¿Ð¾ÑÑÐ¸ÑÐ¼Ð¸ ÑÐ¾Ð»ÑÐºÐ¾ Ð¿ÑÐ¸ Ð°ÐºÑÐ¸Ð²Ð½Ð¾Ð¹ Ð¸Ð³ÑÐµ.
    due = conn.execute("""
        SELECT bc.*,sl.price AS listing_price,sl.car_id,c.name AS car_name,c.year,c.mileage,c.condition,c.description
        FROM buyer_chats bc
        JOIN sale_listings sl ON sl.id=bc.listing_id
        JOIN cars c ON c.id=sl.car_id
        WHERE bc.player_id=%s AND bc.status='active' AND sl.active=1
          AND bc.next_activity_at IS NOT NULL
        ORDER BY bc.next_activity_at LIMIT 1
    """, (pid,)).fetchone()
    if not due or parse_dt(due["next_activity_at"]) > current:
        return
    history = conn.execute(
        "SELECT sender,message FROM buyer_chat_messages WHERE chat_id=%s ORDER BY id",
        (due["id"],)
    ).fetchall()
    last = history[-1] if history else None
    # ÐÐµ Ð¾ÑÐ¿ÑÐ°Ð²Ð»ÑÐµÐ¼ Ð½ÐµÑÐºÐ¾Ð»ÑÐºÐ¾ ÑÐµÐ¿Ð»Ð¸Ðº Ð¿Ð¾Ð´ÑÑÐ´: NPC Ð¶Ð´ÑÑ Ð¾ÑÐ²ÐµÑÐ° Ð¸Ð³ÑÐ¾ÐºÐ°.
    if last and last["sender"] == "player":
        conn.execute("UPDATE buyer_chats SET next_activity_at=%s WHERE id=%s",
                     ((current + timedelta(seconds=90)).isoformat(), due["id"]))
        return
    prompt = (
        f"Ð¢Ñ Ð¿Ð¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ {due['buyer_name']} Ð² Ð¸Ð³ÑÐµ ÐÐÐ ÐÐÐ£Ð. ÐÐ½ÑÐµÑÐµÑÑÐµÑÑÑÑ {due['car_name']} "
        f"{due['year']} Ð³Ð¾Ð´Ð°, Ð¿ÑÐ¾Ð±ÐµÐ³ {due['mileage']} ÐºÐ¼, ÑÐ¾ÑÑÐ¾ÑÐ½Ð¸Ðµ {due['condition']}. "
        f"Ð¢Ð²Ð¾Ð¹ Ð±ÑÐ´Ð¶ÐµÑ {due['budget']} ÑÑÐ±Ð»ÐµÐ¹, ÑÐµÐºÑÑÐµÐµ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶ÐµÐ½Ð¸Ðµ {due['offer']} ÑÑÐ±Ð»ÐµÐ¹. "
        "ÐÐ°Ð¿Ð¸ÑÐ¸ ÐºÐ¾ÑÐ¾ÑÐºÐ¾Ðµ ÐµÑÑÐµÑÑÐ²ÐµÐ½Ð½Ð¾Ðµ ÑÐ¾Ð¾Ð±ÑÐµÐ½Ð¸Ðµ Ð¿ÑÐ¾Ð´Ð¾Ð»Ð¶ÐµÐ½Ð¸Ñ Ð¿ÐµÑÐµÐ¿Ð¸ÑÐºÐ¸. ÐÐµ Ð¿Ð¾Ð²ÑÐ¾ÑÑÐ¹ Ð¿ÑÐ¸Ð²ÐµÑÑÑÐ²Ð¸Ðµ. "
        "ÐÐ¾Ð¶Ð½Ð¾ ÑÑÐ¾ÑÐ½Ð¸ÑÑ Ð¾Ð´Ð¸Ð½ Ð²Ð¾Ð¿ÑÐ¾Ñ Ð¾ Ð¼Ð°ÑÐ¸Ð½Ðµ Ð¸Ð»Ð¸ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶Ð¸ÑÑ Ð¾ÑÐ¼Ð¾ÑÑ. ÐÐµ Ð²ÑÐ´ÑÐ¼ÑÐ²Ð°Ð¹ ÑÐ°ÐºÑÑ."
    )
    last_text = last["message"] if last else "ÐÑÐ¾Ð´Ð¾Ð»Ð¶Ð¸ ÑÐ°Ð·Ð³Ð¾Ð²Ð¾Ñ"
    reply = get_ai_reply(prompt, history[:-1], last_text, ai_sender="buyer",
                         fallback="ÐÐ¾Ð´ÑÐºÐ°Ð¶Ð¸ÑÐµ, Ð¿Ð¾Ð¶Ð°Ð»ÑÐ¹ÑÑÐ°, ÐºÐ¾Ð³Ð´Ð° Ð¼Ð¾Ð¶Ð½Ð¾ Ð¿Ð¾ÑÐ¼Ð¾ÑÑÐµÑÑ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ?")
    add_buyer_message(conn, due["id"], pid, reply)
    conn.execute("UPDATE buyer_chats SET next_activity_at=%s WHERE id=%s",
                 ((current + timedelta(seconds=random.randint(90, 160))).isoformat(), due["id"]))


@app.post("/api/presence")
def api_presence(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("UPDATE players SET last_seen_at=%s WHERE id=%s", (now(), pid))
        online_activity_tick(conn, pid)
    return {"ok": True, "online": True, "heartbeat_seconds": 30}


@app.post("/api/offline")
def api_offline(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        conn.execute("UPDATE players SET last_seen_at=%s WHERE id=%s", ((datetime.now(timezone.utc)-timedelta(days=1)).isoformat(), pid))
    return {"ok": True, "online": False}


@app.get("/api/messages")
def api_messages(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        chats = conn.execute("""
            SELECT bc.id AS chat_id,bc.listing_id,bc.buyer_name,bc.budget,bc.offer,
                   bc.status,bc.inspected,bc.decision,bc.unread_count,
                   c.name AS car_name,
                   (SELECT message FROM buyer_chat_messages m WHERE m.chat_id=bc.id ORDER BY m.id DESC LIMIT 1) AS last_message,
                   (SELECT created_at FROM buyer_chat_messages m WHERE m.chat_id=bc.id ORDER BY m.id DESC LIMIT 1) AS last_message_at
            FROM buyer_chats bc JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            WHERE bc.player_id=%s
            ORDER BY last_message_at DESC NULLS LAST,bc.id DESC
        """, (pid,)).fetchall()
        return [dict(x) for x in chats]


@app.get("/api/state")
def api_state(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        player = conn.execute("SELECT * FROM players WHERE id=%s", (pid,)).fetchone()
        garage = conn.execute("""
            SELECT c.*,CASE WHEN sl.id IS NULL THEN 0 ELSE 1 END AS is_listed
            FROM cars c LEFT JOIN sale_listings sl ON sl.car_id=c.id AND sl.active=1
            WHERE c.owner_id=%s AND c.status IN ('owned','listed') ORDER BY c.id DESC
        """, (pid,)).fetchall()
        return {"balance": player["balance"], "level": player["level"], "xp": player["xp"],
                "next_level_xp": player["level"]*500, "garage": [dict(x) for x in garage]}


@app.get("/api/listings")
def api_listings(type: str = Query(default="selling"),
                 x_telegram_init_data: str | None = Header(default=None)):
    player_id_from_header(x_telegram_init_data)
    with db() as conn:
        if type == "buying":
            rows = conn.execute("""
                SELECT id,buyer_name,car_name AS name,budget,description
                FROM purchase_requests ORDER BY id DESC
            """).fetchall()
            return [dict(x) for x in rows]
        rows = conn.execute("""
            SELECT id,id AS car_id,name,year,mileage,condition,price,description,seller_name
            FROM cars WHERE status='market' AND owner_id IS NULL ORDER BY id DESC
        """).fetchall()
        return [dict(x) for x in rows]


@app.get("/api/favorites")
def api_favorites(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        rows = conn.execute("""
            SELECT c.*,f.created_at AS favorite_at FROM favorites f
            JOIN cars c ON c.id=f.car_id WHERE f.player_id=%s ORDER BY f.id DESC
        """, (pid,)).fetchall()
        return [dict(x) for x in rows]


@app.post("/api/favorites/toggle")
def api_favorite_toggle(data: FavoriteInput,
                        x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        if not get_car(conn, data.car_id):
            raise HTTPException(404, "ÐÐ°ÑÐ¸Ð½Ð° Ð½Ðµ Ð½Ð°Ð¹Ð´ÐµÐ½Ð°")
        existing = conn.execute("SELECT id FROM favorites WHERE player_id=%s AND car_id=%s",
                                (pid, data.car_id)).fetchone()
        if existing:
            conn.execute("DELETE FROM favorites WHERE player_id=%s AND car_id=%s", (pid, data.car_id))
            added = False
        else:
            conn.execute("""
                INSERT INTO favorites (player_id,car_id,created_at) VALUES (%s,%s,%s)
                ON CONFLICT (player_id,car_id) DO NOTHING
            """, (pid, data.car_id, now()))
            added = True
        listing = conn.execute("SELECT id FROM sale_listings WHERE car_id=%s AND active=1",
                               (data.car_id,)).fetchone()
        if listing:
            n = conn.execute("""
                SELECT COUNT(*) AS n FROM favorites f JOIN sale_listings sl ON sl.car_id=f.car_id
                WHERE sl.id=%s
            """, (listing["id"],)).fetchone()["n"]
            conn.execute("UPDATE sale_listings SET favorites=%s WHERE id=%s", (n, listing["id"]))
        return {"ok": True, "added": added}


@app.get("/api/my-listings")
def api_my_listings(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        rows = conn.execute("""
            SELECT sl.id,sl.id AS listing_id,sl.car_id,sl.price,sl.created_at,sl.views,sl.favorites,
                   c.name,c.year,c.mileage,c.condition,c.description,
                   (SELECT COUNT(*) FROM buyer_chats bc WHERE bc.listing_id=sl.id) AS contacts
            FROM sale_listings sl JOIN cars c ON c.id=sl.car_id
            WHERE sl.player_id=%s AND sl.active=1 ORDER BY sl.id DESC
        """, (pid,)).fetchall()
        return [dict(x) for x in rows]


@app.post("/api/listings/create")
def api_listing_create(data: ListingInput,
                       x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    if data.price <= 0:
        raise HTTPException(400, "Ð£ÐºÐ°Ð¶Ð¸ ÐºÐ¾ÑÑÐµÐºÑÐ½ÑÑ ÑÐµÐ½Ñ")
    with db() as conn:
        car = get_car(conn, data.car_id)
        if not car or car["owner_id"] != pid:
            raise HTTPException(403, "Ð­ÑÐ¾ Ð½Ðµ ÑÐ²Ð¾Ð¹ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ")
        if car["status"] not in ("owned", "listed"):
            raise HTTPException(400, "Ð­ÑÐ¾Ñ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ Ð½ÐµÐ»ÑÐ·Ñ Ð²ÑÑÑÐ°Ð²Ð¸ÑÑ")
        old = conn.execute("""
            SELECT id FROM sale_listings WHERE car_id=%s AND player_id=%s AND active=1
        """, (data.car_id, pid)).fetchone()
        if old:
            conn.execute("UPDATE sale_listings SET price=%s WHERE id=%s", (data.price, old["id"]))
            listing_id = old["id"]
        else:
            listing_id = conn.execute("""
                INSERT INTO sale_listings (player_id,car_id,price,created_at,views,favorites,active)
                VALUES (%s,%s,%s,%s,0,0,1) RETURNING id
            """, (pid, data.car_id, data.price, now())).fetchone()["id"]
        conn.execute("UPDATE cars SET status='listed' WHERE id=%s", (data.car_id,))
        return {"ok": True, "listing_id": listing_id}


@app.post("/api/listings/remove")
def api_listing_remove(data: FavoriteInput,
                       x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        listing = conn.execute("""
            SELECT * FROM sale_listings WHERE car_id=%s AND player_id=%s AND active=1
        """, (data.car_id, pid)).fetchone()
        if not listing:
            raise HTTPException(404, "ÐÐ±ÑÑÐ²Ð»ÐµÐ½Ð¸Ðµ Ð½Ðµ Ð½Ð°Ð¹Ð´ÐµÐ½Ð¾")
        conn.execute("UPDATE sale_listings SET active=0 WHERE id=%s", (listing["id"],))
        conn.execute("UPDATE cars SET status='owned' WHERE id=%s AND owner_id=%s", (data.car_id, pid))
        conn.execute("UPDATE buyer_chats SET status='closed' WHERE listing_id=%s", (listing["id"],))
        return {"ok": True}


@app.post("/api/listings/view/{listing_id}")
def api_listing_view(listing_id: int,
                     x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        listing = get_listing(conn, listing_id)
        if not listing:
            raise HTTPException(404, "ÐÐ±ÑÑÐ²Ð»ÐµÐ½Ð¸Ðµ Ð½Ðµ Ð½Ð°Ð¹Ð´ÐµÐ½Ð¾")
        if listing["player_id"] != pid:
            conn.execute("UPDATE sale_listings SET views=views+1 WHERE id=%s", (listing_id,))
        return {"ok": True}


@app.post("/api/buyer-chat/open")
def api_buyer_chat_open(data: FavoriteInput,
                        x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        listing = get_listing(conn, data.car_id, pid)
        if not listing:
            raise HTTPException(404, "Ð¢Ð²Ð¾Ñ Ð¾Ð±ÑÑÐ²Ð»ÐµÐ½Ð¸Ðµ Ð½Ðµ Ð½Ð°Ð¹Ð´ÐµÐ½Ð¾")
        # ÐÐ´ÐµÑÑ NPC Ð¼Ð°ÑÑÐ¾Ð²Ð¾ Ð½Ðµ ÑÐ¾Ð·Ð´Ð°ÑÑÑÑ. ÐÐ¾ÑÐ²Ð»ÐµÐ½Ð¸Ðµ Ð¸Ð´ÑÑ Ð¿Ð¾ÑÑÐµÐ¿ÐµÐ½Ð½Ð¾ ÑÐµÑÐµÐ· /api/presence.
        chats = conn.execute("""
            SELECT * FROM buyer_chats WHERE listing_id=%s AND player_id=%s ORDER BY id DESC
        """, (listing["id"], pid)).fetchall()
        return {"listing": dict(listing), "chats": [dict(x) for x in chats]}


@app.get("/api/buyer-chat/{chat_id}")
def api_buyer_chat_history(chat_id: int,
                           x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        chat = conn.execute("SELECT * FROM buyer_chats WHERE id=%s AND player_id=%s",
                            (chat_id, pid)).fetchone()
        if not chat:
            raise HTTPException(404, "ÐÐ¸Ð°Ð»Ð¾Ð³ Ð½Ðµ Ð½Ð°Ð¹Ð´ÐµÐ½")
        messages = conn.execute("SELECT * FROM buyer_chat_messages WHERE chat_id=%s ORDER BY id",
                                (chat_id,)).fetchall()
        conn.execute("UPDATE buyer_chats SET unread_count=0 WHERE id=%s", (chat_id,))
        return {"chat": dict(chat), "messages": [dict(x) for x in messages]}


@app.post("/api/buyer-chat/{chat_id}")
def api_buyer_chat_send(chat_id: int, data: MessageInput,
                        x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    message = data.message.strip()
    if not message:
        raise HTTPException(400, "ÐÐ°Ð¿Ð¸ÑÐ¸ ÑÐ¾Ð¾Ð±ÑÐµÐ½Ð¸Ðµ")
    with db() as conn:
        chat = conn.execute("""
            SELECT bc.*,sl.price,sl.car_id,sl.id AS listing_id,c.name AS car_name,c.min_price,
                   c.year,c.mileage,c.condition,c.description
            FROM buyer_chats bc JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            WHERE bc.id=%s AND bc.player_id=%s AND bc.status='active' AND sl.active=1
        """, (chat_id, pid)).fetchone()
        if not chat:
            raise HTTPException(404, "ÐÐ¸Ð°Ð»Ð¾Ð³ Ð½Ðµ Ð½Ð°Ð¹Ð´ÐµÐ½ Ð¸Ð»Ð¸ Ð·Ð°ÐºÑÑÑ")
        conn.execute("""
            INSERT INTO buyer_chat_messages (chat_id,sender,message,created_at)
            VALUES (%s,'player',%s,%s)
        """, (chat_id, message, now()))
        conn.execute("UPDATE buyer_chats SET next_activity_at=%s WHERE id=%s",
                     ((datetime.now(timezone.utc)+timedelta(seconds=random.randint(8, 18))).isoformat(), chat_id))
        current_offer, budget = int(chat["offer"]), int(chat["budget"])
        proposed = parse_price(message)
        pending = proposed if proposed and proposed <= budget else None
        conn.execute("UPDATE buyer_chats SET pending_offer=%s WHERE id=%s", (pending, chat_id))
        history = conn.execute("""
            SELECT sender,message FROM buyer_chat_messages WHERE chat_id=%s ORDER BY id
        """, (chat_id,)).fetchall()
        if pending:
            instruction = f"ÐÐ»Ð°Ð´ÐµÐ»ÐµÑ Ð½Ð°Ð·Ð²Ð°Ð» ÑÐµÐ½Ñ {pending} ÑÑÐ±Ð»ÐµÐ¹. Ð ÐµÑÐ¸, ÑÐ¾Ð³Ð»Ð°ÑÐµÐ½ Ð»Ð¸ ÑÑ. ÐÑÐ»Ð¸ ÑÐ¾Ð³Ð»Ð°ÑÐµÐ½, ÑÑÐ½Ð¾ Ð½Ð°Ð¿Ð¸ÑÐ¸ Â«ÐÐ¾Ð³Ð¾Ð²Ð¾ÑÐ¸Ð»Ð¸ÑÑÂ». ÐÑÐ»Ð¸ Ð½ÐµÑ â Ð¾ÑÐºÐ°Ð¶Ð¸ÑÑ Ð¸Ð»Ð¸ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶Ð¸ Ð²ÑÑÑÐµÑÐ½ÑÑ ÑÑÐ¼Ð¼Ñ Ð½Ðµ Ð²ÑÑÐµ Ð±ÑÐ´Ð¶ÐµÑÐ°. "
        elif proposed and proposed > budget:
            instruction = f"Ð¦ÐµÐ½Ð° Ð²Ð»Ð°Ð´ÐµÐ»ÑÑÐ° {proposed} Ð²ÑÑÐµ ÑÐ²Ð¾ÐµÐ³Ð¾ Ð±ÑÐ´Ð¶ÐµÑÐ° {budget}. ÐÐµ ÑÐ¾Ð³Ð»Ð°ÑÐ°Ð¹ÑÑ, Ð¾Ð±ÑÑÑÐ½Ð¸ Ð¾Ð³ÑÐ°Ð½Ð¸ÑÐµÐ½Ð¸Ðµ Ð¸ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶Ð¸ ÑÑÐ¼Ð¼Ñ Ð´Ð¾ Ð±ÑÐ´Ð¶ÐµÑÐ°. "
        else:
            instruction = "ÐÑÐ¾Ð´Ð¾Ð»Ð¶Ð°Ð¹ ÐµÑÑÐµÑÑÐ²ÐµÐ½Ð½ÑÐµ Ð¿ÐµÑÐµÐ³Ð¾Ð²Ð¾ÑÑ, Ð¼Ð¾Ð¶ÐµÑÑ Ð·Ð°Ð´Ð°ÑÑ Ð²Ð¾Ð¿ÑÐ¾Ñ Ð¸Ð»Ð¸ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶Ð¸ÑÑ Ð¾ÑÐ¼Ð¾ÑÑ. "
        prompt = (
            f"Ð¢Ñ {chat['buyer_name']}, Ð¿Ð¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ {chat['car_name']} {chat['year']} Ð³Ð¾Ð´Ð°. "
            f"ÐÑÐ¾Ð±ÐµÐ³ {chat['mileage']} ÐºÐ¼, ÑÐ¾ÑÑÐ¾ÑÐ½Ð¸Ðµ {chat['condition']}. ÐÐ¿Ð¸ÑÐ°Ð½Ð¸Ðµ: {chat['description'] or 'Ð½ÐµÑ'}. "
            f"Ð¦ÐµÐ½Ð° Ð¾Ð±ÑÑÐ²Ð»ÐµÐ½Ð¸Ñ {chat['price']} ÑÑÐ±Ð»ÐµÐ¹, ÑÐ²Ð¾Ð¹ Ð±ÑÐ´Ð¶ÐµÑ {budget}, ÑÐµÐºÑÑÐµÐµ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶ÐµÐ½Ð¸Ðµ {current_offer}. "
            + instruction +
            "ÐÐµÐ´Ð¸ ÑÐµÐ±Ñ ÐºÐ°Ðº Ð¶Ð¸Ð²Ð¾Ð¹ ÑÐµÐ»Ð¾Ð²ÐµÐº. ÐÐµ Ð²ÑÐ´ÑÐ¼ÑÐ²Ð°Ð¹ ÑÐ°ÐºÑÑ. ÐÐµ ÑÑÐ²ÐµÑÐ¶Ð´Ð°Ð¹, ÑÑÐ¾ ÑÐ´ÐµÐ»ÐºÐ° Ð·Ð°Ð²ÐµÑÑÐµÐ½Ð°. "
            "ÐÐ¸ÑÐ¸ Ð¿Ð¾-ÑÑÑÑÐºÐ¸, 1â3 ÐºÐ¾ÑÐ¾ÑÐºÐ¸Ñ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶ÐµÐ½Ð¸Ñ."
        )
        fallback = f"ÐÐ¾Ð½ÑÐ». ÐÐ¾Ð³Ñ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶Ð¸ÑÑ {current_offer:,} ÑÑÐ±Ð»ÐµÐ¹. ÐÐ°Ð²Ð°Ð¹ÑÐµ Ð¾Ð±ÑÑÐ´Ð¸Ð¼ ÑÐ¾ÑÑÐ¾ÑÐ½Ð¸Ðµ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ.".replace(",", " ")
        reply = get_ai_reply(prompt, history[:-1], message, "buyer", fallback)
        accepted = bool(pending and buyer_accepts_offer(reply))
        new_offer = pending if accepted else current_offer
        counter = buyer_counter_offer(reply, current_offer, budget)
        if not accepted and counter:
            new_offer = counter
        decision = "accepted" if accepted else "pending"
        conn.execute("""
            UPDATE buyer_chats SET offer=%s,pending_offer=NULL,decision=%s,next_activity_at=%s
            WHERE id=%s
        """, (new_offer, decision, (datetime.now(timezone.utc)+timedelta(seconds=90)).isoformat(), chat_id))
        if accepted and not re.search(r"\d", reply):
            reply += f" ÐÐ¾Ð³Ð¾Ð²Ð¾ÑÐ¸Ð»Ð¸ÑÑ Ð½Ð° {new_offer:,} ÑÑÐ±Ð»ÐµÐ¹.".replace(",", " ")
        conn.execute("""
            INSERT INTO buyer_chat_messages (chat_id,sender,message,created_at)
            VALUES (%s,'buyer',%s,%s)
        """, (chat_id, reply, now()))
        return {"reply": reply, "offer": new_offer, "budget": budget, "accepted": accepted,
                "decision": decision}


@app.post("/api/buyer/inspect")
def api_buyer_inspect(data: DealInput,
                      x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        chat = conn.execute("""
            SELECT bc.*,sl.price AS asking_price,c.name AS car_name,c.condition,c.mileage
            FROM buyer_chats bc JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            WHERE bc.id=%s AND bc.player_id=%s AND bc.status='active' AND sl.active=1
        """, (data.chat_id, pid)).fetchone()
        if not chat:
            raise HTTPException(404, "ÐÐ¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ Ð½Ðµ Ð½Ð°Ð¹Ð´ÐµÐ½")
        conn.execute("UPDATE buyer_chats SET inspected=1 WHERE id=%s", (data.chat_id,))
        budget, offer, ask = int(chat["budget"]), int(chat["offer"]), int(chat["asking_price"])
        condition = str(chat["condition"] or "").lower()
        if any(x in condition for x in ["Ð¿Ð»Ð¾Ñ", "ÑÑÑÐ°Ð²Ñ"]):
            decision = "counter" if budget >= offer * 1.08 else "declined"
            result = "ÐÑÐ¸ Ð¾ÑÐ¼Ð¾ÑÑÐµ Ð¾Ð±Ð½Ð°ÑÑÐ¶Ð¸Ð»Ð¸ÑÑ Ð·Ð°Ð¼ÐµÑÐ½ÑÐµ Ð½ÐµÐ´Ð¾ÑÑÑÑ. ÐÐ¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ ÑÐ¾Ð¼Ð½ÐµÐ²Ð°ÐµÑÑÑ Ð¸ ÑÐ¾ÑÐµÑ Ð´Ð¾Ð¿Ð¾Ð»Ð½Ð¸ÑÐµÐ»ÑÐ½ÑÑ ÑÐºÐ¸Ð´ÐºÑ." if decision == "counter" else "ÐÐ¾ÑÐ»Ðµ Ð¾ÑÐ¼Ð¾ÑÑÐ° Ð¿Ð¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ Ð¾ÑÐºÐ°Ð·Ð°Ð»ÑÑ: ÑÐ¾ÑÑÐ¾ÑÐ½Ð¸Ðµ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ Ð½Ðµ Ð¿Ð¾Ð´Ð¾ÑÐ»Ð¾."
        elif offer <= budget and offer >= int(ask * 0.78):
            decision = "accepted"
            result = f"ÐÑÐ¼Ð¾ÑÑ Ð¿ÑÐ¾ÑÑÐ» ÑÐ¾ÑÐ¾ÑÐ¾. ÐÐ¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ ÑÐ¾Ð³Ð»Ð°ÑÐµÐ½ ÐºÑÐ¿Ð¸ÑÑ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ Ð·Ð° {offer:,} â½.".replace(",", " ")
        else:
            decision = "counter"
            result = f"ÐÐ¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ Ð·Ð°Ð¸Ð½ÑÐµÑÐµÑÐ¾Ð²Ð°Ð½, Ð½Ð¾ ÑÐ¾ÑÐµÑ Ð¾Ð±ÑÑÐ´Ð¸ÑÑ ÑÐµÐ½Ñ. ÐÐ³Ð¾ Ð¿ÑÐµÐ´ÐµÐ» â {budget:,} â½.".replace(",", " ")
        conn.execute("""
            UPDATE buyer_chats SET decision=%s,inspection_result=%s,next_activity_at=NULL
            WHERE id=%s
        """, (decision, result, data.chat_id))
        conn.execute("""
            INSERT INTO buyer_chat_messages (chat_id,sender,message,created_at)
            VALUES (%s,'buyer',%s,%s)
        """, (data.chat_id, result, now()))
        add_notification(conn, pid, f"{chat['car_name']}: Ð¿Ð¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ Ð·Ð°Ð²ÐµÑÑÐ¸Ð» Ð¾ÑÐ¼Ð¾ÑÑ")
        return {"ok": True, "decision": decision, "accepted": decision == "accepted",
                "message": result, "offer": offer, "budget": budget}


@app.post("/api/buyer/deal")
def api_buyer_deal(data: DealInput,
                   x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        chat = conn.execute("""
            SELECT bc.*,sl.car_id,sl.id AS listing_id,c.name AS car_name
            FROM buyer_chats bc JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            WHERE bc.id=%s AND bc.player_id=%s AND bc.status='active' AND sl.active=1
        """, (data.chat_id, pid)).fetchone()
        if not chat:
            raise HTTPException(404, "Ð¡Ð´ÐµÐ»ÐºÐ° Ð½ÐµÐ´Ð¾ÑÑÑÐ¿Ð½Ð°")
        if not chat["inspected"]:
            raise HTTPException(400, "Ð¡Ð½Ð°ÑÐ°Ð»Ð° Ð¿Ð¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ Ð´Ð¾Ð»Ð¶ÐµÐ½ Ð¾ÑÐ¼Ð¾ÑÑÐµÑÑ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ")
        if chat["decision"] != "accepted":
            raise HTTPException(400, "ÐÐ¾ÐºÑÐ¿Ð°ÑÐµÐ»Ñ ÐµÑÑ Ð½Ðµ ÑÐ¾Ð³Ð»Ð°ÑÐ¸Ð»ÑÑ Ð½Ð° ÑÐ´ÐµÐ»ÐºÑ")
        price, budget = int(chat["offer"]), int(chat["budget"])
        if price <= 0 or price > budget:
            raise HTTPException(400, "ÐÐµÐºÐ¾ÑÑÐµÐºÑÐ½Ð°Ñ ÑÐµÐ½Ð° ÑÐ´ÐµÐ»ÐºÐ¸")
        conn.execute("UPDATE players SET balance=balance+%s WHERE id=%s", (price, pid))
        conn.execute("UPDATE cars SET owner_id=NULL,status='sold' WHERE id=%s AND owner_id=%s",
                     (chat["car_id"], pid))
        conn.execute("UPDATE sale_listings SET active=0 WHERE id=%s", (chat["listing_id"],))
        conn.execute("UPDATE buyer_chats SET status='closed',pending_offer=NULL WHERE listing_id=%s",
                     (chat["listing_id"],))
        add_notification(conn, pid, f"ÐÐ²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ {chat['car_name']} Ð¿ÑÐ¾Ð´Ð°Ð½ Ð·Ð° {price:,} â½".replace(",", " "))
        xp_reward(conn, pid, 50)
        return {"ok": True, "price": price,
                "message": f"Ð¡Ð´ÐµÐ»ÐºÐ° Ð·Ð°Ð²ÐµÑÑÐµÐ½Ð°! ÐÐ¾Ð»ÑÑÐµÐ½Ð¾ {price:,} â½".replace(",", " ")}


@app.post("/api/chat/open")
def api_chat_open(data: FavoriteInput,
                  x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        car = get_car(conn, data.car_id)
        if not car or car["status"] != "market" or car["owner_id"] is not None:
            raise HTTPException(404, "ÐÐ°ÑÐ¸Ð½Ð° Ð±Ð¾Ð»ÑÑÐµ Ð½Ðµ Ð¿ÑÐ¾Ð´Ð°ÑÑÑÑ")
        negotiation = conn.execute("SELECT * FROM car_negotiations WHERE player_id=%s AND car_id=%s",
                                   (pid, data.car_id)).fetchone()
        if not negotiation:
            conn.execute("""
                INSERT INTO car_negotiations (player_id,car_id,current_price,original_price,inspected,updated_at)
                VALUES (%s,%s,%s,%s,0,%s) ON CONFLICT (player_id,car_id) DO NOTHING
            """, (pid, data.car_id, car["price"], car["price"], now()))
        messages = conn.execute("SELECT * FROM chat_messages WHERE player_id=%s AND car_id=%s ORDER BY id",
                                (pid, data.car_id)).fetchall()
        negotiation = conn.execute("SELECT * FROM car_negotiations WHERE player_id=%s AND car_id=%s",
                                   (pid, data.car_id)).fetchone()
        return {"car": dict(car), "price": negotiation["current_price"],
                "current_price": negotiation["current_price"], "messages": [dict(x) for x in messages]}


@app.post("/api/chat/{car_id}")
def api_chat_send(car_id: int, data: MessageInput,
                  x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    message = data.message.strip()
    if not message:
        raise HTTPException(400, "ÐÐ°Ð¿Ð¸ÑÐ¸ ÑÐ¾Ð¾Ð±ÑÐµÐ½Ð¸Ðµ")
    with db() as conn:
        car = get_car(conn, car_id)
        if not car or car["status"] != "market" or car["owner_id"] is not None:
            raise HTTPException(404, "ÐÐ°ÑÐ¸Ð½Ð° Ð±Ð¾Ð»ÑÑÐµ Ð½Ðµ Ð¿ÑÐ¾Ð´Ð°ÑÑÑÑ")
        negotiation = conn.execute("SELECT * FROM car_negotiations WHERE player_id=%s AND car_id=%s",
                                   (pid, car_id)).fetchone()
        if not negotiation:
            conn.execute("""
                INSERT INTO car_negotiations (player_id,car_id,current_price,original_price,inspected,updated_at)
                VALUES (%s,%s,%s,%s,0,%s) ON CONFLICT (player_id,car_id) DO NOTHING
            """, (pid, car_id, car["price"], car["price"], now()))
            negotiation = conn.execute("SELECT * FROM car_negotiations WHERE player_id=%s AND car_id=%s",
                                       (pid, car_id)).fetchone()
        new_price, result = negotiate_price(message, negotiation["current_price"], car["min_price"])
        conn.execute("UPDATE car_negotiations SET current_price=%s,updated_at=%s WHERE player_id=%s AND car_id=%s",
                     (new_price, now(), pid, car_id))
        conn.execute("""
            INSERT INTO chat_messages (player_id,car_id,sender,message,created_at)
            VALUES (%s,%s,'player',%s,%s)
        """, (pid, car_id, message, now()))
        history = conn.execute("SELECT sender,message FROM chat_messages WHERE player_id=%s AND car_id=%s ORDER BY id",
                               (pid, car_id)).fetchall()
        prompt = (
            f"Ð¢Ñ {car['seller_name']}, Ð¿ÑÐ¾Ð´Ð°Ð²ÐµÑ {car['name']} {car['year']} Ð³Ð¾Ð´Ð°. ÐÑÐ¾Ð±ÐµÐ³ {car['mileage']} ÐºÐ¼. "
            f"Ð¡Ð¾ÑÑÐ¾ÑÐ½Ð¸Ðµ {car['condition']}. ÐÐ¿Ð¸ÑÐ°Ð½Ð¸Ðµ: {car['description'] or 'Ð½ÐµÑ'}. "
            f"ÐÐ·Ð½Ð°ÑÐ°Ð»ÑÐ½Ð°Ñ ÑÐµÐ½Ð° {negotiation['original_price']}, ÑÐµÐºÑÑÐ°Ñ ÑÐµÐ½Ð° ÑÐµÑÐ²ÐµÑÐ° {new_price}, "
            f"Ð¼Ð¸Ð½Ð¸Ð¼Ð°Ð»ÑÐ½Ð°Ñ ÑÐµÐ½Ð° {car['min_price']}. Ð ÐµÐ·ÑÐ»ÑÑÐ°Ñ ÑÐ¾ÑÐ³Ð°: {result}. "
            "ÐÑÐ²ÐµÑÐ°Ð¹ ÐµÑÑÐµÑÑÐ²ÐµÐ½Ð½Ð¾ Ð¸ Ð¿Ð¾ ÑÑÑÐµÑÑÐ²Ñ, Ð½Ðµ Ð²ÑÐ´ÑÐ¼ÑÐ²Ð°Ð¹ ÑÐ°ÐºÑÑ Ð¾ Ð¼Ð°ÑÐ¸Ð½Ðµ, Ð½Ðµ Ð¼ÐµÐ½ÑÐ¹ ÑÐµÐ½Ñ ÑÐ°Ð¼. "
            "ÐÐµ ÑÑÐ²ÐµÑÐ¶Ð´Ð°Ð¹, ÑÑÐ¾ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ ÑÐ¶Ðµ ÐºÑÐ¿Ð»ÐµÐ½. ÐÐ¸ÑÐ¸ Ð¿Ð¾-ÑÑÑÑÐºÐ¸, 1â3 ÐºÐ¾ÑÐ¾ÑÐºÐ¸Ñ Ð¿ÑÐµÐ´Ð»Ð¾Ð¶ÐµÐ½Ð¸Ñ."
        )
        fallback = f"ÐÐ´ÑÐ°Ð²ÑÑÐ²ÑÐ¹ÑÐµ! ÐÑÐ¾Ð´Ð°Ñ {car['name']}. Ð¦ÐµÐ½Ð° ÑÐµÐ¹ÑÐ°Ñ {new_price:,} ÑÑÐ±Ð»ÐµÐ¹. Ð§ÑÐ¾ ÑÐ¾ÑÐ¸ÑÐµ ÑÐ·Ð½Ð°ÑÑ?".replace(",", " ")
        reply = get_ai_reply(prompt, history[:-1], message, "seller", fallback)
        conn.execute("""
            INSERT INTO chat_messages (player_id,car_id,sender,message,created_at)
            VALUES (%s,%s,'seller',%s,%s)
        """, (pid, car_id, reply, now()))
        return {"reply": reply, "price": new_price, "current_price": new_price,
                "negotiation_result": result}


@app.post("/api/inspect")
def api_inspect(data: FavoriteInput,
                x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        car = get_car(conn, data.car_id)
        if not car or car["status"] != "market" or car["owner_id"] is not None:
            raise HTTPException(404, "ÐÐ°ÑÐ¸Ð½Ð° Ð½Ðµ Ð½Ð°Ð¹Ð´ÐµÐ½Ð°")
        conn.execute("""
            UPDATE car_negotiations SET inspected=1,updated_at=%s
            WHERE player_id=%s AND car_id=%s
        """, (now(), pid, data.car_id))
        return {"ok": True, "condition": car["condition"], "mileage": car["mileage"],
                "description": car["description"]}


@app.post("/api/buy")
def api_buy(data: FavoriteInput,
            x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        car = get_car(conn, data.car_id)
        if not car or car["status"] != "market" or car["owner_id"] is not None:
            raise HTTPException(404, "ÐÐ²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ ÑÐ¶Ðµ Ð½ÐµÐ´Ð¾ÑÑÑÐ¿ÐµÐ½")
        negotiation = conn.execute("SELECT * FROM car_negotiations WHERE player_id=%s AND car_id=%s",
                                   (pid, data.car_id)).fetchone()
        if not negotiation or not negotiation["inspected"]:
            raise HTTPException(400, "Ð¡Ð½Ð°ÑÐ°Ð»Ð° Ð¾ÑÐ¼Ð¾ÑÑÐ¸ Ð°Ð²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ")
        price = int(negotiation["current_price"])
        player = conn.execute("SELECT balance FROM players WHERE id=%s", (pid,)).fetchone()
        if player["balance"] < price:
            raise HTTPException(400, "ÐÐµÐ´Ð¾ÑÑÐ°ÑÐ¾ÑÐ½Ð¾ Ð´ÐµÐ½ÐµÐ³")
        changed = conn.execute("""
            UPDATE cars SET owner_id=%s,status='owned'
            WHERE id=%s AND owner_id IS NULL AND status='market' RETURNING id
        """, (pid, data.car_id)).fetchone()
        if not changed:
            raise HTTPException(409, "ÐÐ²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ ÑÐ¶Ðµ ÐºÑÐ¿Ð»ÐµÐ½")
        conn.execute("UPDATE players SET balance=balance-%s WHERE id=%s", (price, pid))
        xp_reward(conn, pid, 25)
        add_notification(conn, pid, f"Ð¢Ñ ÐºÑÐ¿Ð¸Ð» {car['name']} Ð·Ð° {price:,} â½".replace(",", " "))
        return {"ok": True, "price": price,
                "message": f"ÐÐ²ÑÐ¾Ð¼Ð¾Ð±Ð¸Ð»Ñ ÐºÑÐ¿Ð»ÐµÐ½ Ð·Ð° {price:,} â½".replace(",", " ")}


@app.get("/api/notifications")
def api_notifications(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)
    with db() as conn:
        rows = conn.execute("""
            SELECT * FROM notifications WHERE player_id=%s ORDER BY id DESC LIMIT 50
        """, (pid,)).fetchall()
        # ÐÑÐ¼ÐµÑÐ°ÐµÐ¼ Ð¿ÑÐ¾ÑÐ¸ÑÐ°Ð½Ð½ÑÐ¼Ð¸ ÑÐ¾Ð»ÑÐºÐ¾ ÑÐµ ÑÐ²ÐµÐ´Ð¾Ð¼Ð»ÐµÐ½Ð¸Ñ, ÐºÐ¾ÑÐ¾ÑÑÐµ ÑÐµÐ°Ð»ÑÐ½Ð¾ Ð²ÐµÑÐ½ÑÐ»Ð¸ ÐºÐ»Ð¸ÐµÐ½ÑÑ.
        ids = [x["id"] for x in rows]
        if ids:
            conn.execute("UPDATE notifications SET is_read=1 WHERE player_id=%s AND id=ANY(%s)",
                         (pid, ids))
        return [dict(x) for x in rows]


@app.get("/api/health")
def health():
    ok = False
    try:
        with db() as conn:
            conn.execute("SELECT 1")
        ok = True
    except Exception as error:
        print(f"[DATABASE HEALTH ERROR] {type(error).__name__}: {error}")
    return {"ok": ok, "game": "ÐÐÐ ÐÐÐ£Ð", "ai": "GigaChat", "model": GIGACHAT_MODEL,
            "configured": bool(GIGACHAT_AUTH_KEY),
            "database": "Neon PostgreSQL" if ok else "Ð½Ðµ Ð¿Ð¾Ð´ÐºÐ»ÑÑÐµÐ½Ð°"}


@app.on_event("startup")
def startup():
    init_db()
    print("[DATABASE OK] Neon PostgreSQL Ð¿Ð¾Ð´ÐºÐ»ÑÑÐµÐ½Ð°")
    print("[GAME OK] ÐÐÐ ÐÐÐ£Ð Ð·Ð°Ð¿ÑÑÐµÐ½")
    print("[SUBSCRIPTION OK] ÐÑÐ¾Ð²ÐµÑÐºÐ° ÐºÐ°Ð½Ð°Ð»Ð° @perekupappgame Ð²ÐºÐ»ÑÑÐµÐ½Ð°")