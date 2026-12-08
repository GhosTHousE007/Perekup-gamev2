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

from contextlib import contextmanager
from datetime import datetime, timezone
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

# Канал, на который нужно подписаться для входа в игру.
CHANNEL_USERNAME = "@perekupappgame"
CHANNEL_URL = "https://t.me/perekupappgame"

GIGACHAT_TOKEN_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth"
GIGACHAT_CHAT_URL = "https://api.giga.chat/v1/chat/completions"

_gigachat_access_token = None
_gigachat_token_expires_at = 0
_gigachat_token_lock = threading.Lock()

app = FastAPI(title="ПЕРЕКУП")


# ---------------------------------------------------------
# DATABASE — NEON POSTGRESQL
# ---------------------------------------------------------

@contextmanager
def db():
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL не задан в Render")

    conn = psycopg.connect(
        DATABASE_URL,
        row_factory=dict_row,
        connect_timeout=15
    )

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
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = %s
    """, (table,)).fetchall()

    return {row["column_name"] for row in rows}


def add_column(conn, table, name, definition):
    if name not in columns(conn, table):
        conn.execute(
            f"ALTER TABLE {table} ADD COLUMN {name} {definition}"
        )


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
                pending_offer BIGINT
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

        # Совместимость с более ранними версиями базы.
        add_column(conn, "players", "level", "INTEGER NOT NULL DEFAULT 1")
        add_column(conn, "players", "xp", "INTEGER NOT NULL DEFAULT 0")

        add_column(conn, "cars", "year", "INTEGER DEFAULT 2015")
        add_column(conn, "cars", "mileage", "INTEGER DEFAULT 150000")
        add_column(conn, "cars", "condition", "TEXT DEFAULT 'Хорошее'")
        add_column(conn, "cars", "min_price", "BIGINT DEFAULT 250000")
        add_column(conn, "cars", "status", "TEXT DEFAULT 'market'")
        add_column(conn, "cars", "seller_name", "TEXT DEFAULT 'Автосалон'")
        add_column(conn, "cars", "description", "TEXT DEFAULT ''")

        add_column(conn, "sale_listings", "views", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "sale_listings", "favorites", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "sale_listings", "active", "INTEGER NOT NULL DEFAULT 1")
        add_column(conn, "sale_listings", "created_at", "TEXT")

        add_column(conn, "buyer_chats", "inspected", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "buyer_chats", "status", "TEXT NOT NULL DEFAULT 'active'")
        add_column(conn, "buyer_chats", "pending_offer", "BIGINT")

        add_column(conn, "car_negotiations", "current_price", "BIGINT NOT NULL DEFAULT 0")
        add_column(conn, "car_negotiations", "original_price", "BIGINT NOT NULL DEFAULT 0")
        add_column(conn, "car_negotiations", "inspected", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "car_negotiations", "updated_at", "TEXT")

        add_column(conn, "chat_messages", "created_at", "TEXT")
        add_column(conn, "buyer_chat_messages", "created_at", "TEXT")

        count = conn.execute(
            "SELECT COUNT(*) AS n FROM cars WHERE status='market'"
        ).fetchone()["n"]

        if count == 0:
            npc_cars = [
                ("ВАЗ 2114", 2008, 185000, "Уставшее", 145000, 110000,
                 "Есть мелкие недочёты по кузову. На ходу."),
                ("BMW 3 серии", 2012, 210000, "Хорошее", 780000, 680000,
                 "Нужна небольшая косметика. Двигатель работает ровно."),
                ("Volkswagen Passat", 2015, 165000, "Хорошее", 950000, 830000,
                 "Семейный автомобиль, есть история обслуживания."),
                ("Toyota Camry", 2014, 190000, "Отличное", 1450000, 1300000,
                 "Ухоженный автомобиль, без серьёзных вложений."),
                ("Kia Rio", 2017, 120000, "Хорошее", 850000, 740000,
                 "Экономичный автомобиль для города."),
                ("Mercedes-Benz E-Class", 2011, 230000, "Среднее", 1100000, 920000,
                 "Есть вопросы по подвеске, торг у капота."),
            ]

            sellers = ["Сергей", "Андрей", "Виктор", "Дмитрий", "Игорь", "Максим"]

            for i, car in enumerate(npc_cars):
                name, year, mileage, condition, price, minimum, description = car

                conn.execute("""
                    INSERT INTO cars
                    (owner_id, name, year, mileage, condition, price,
                     min_price, status, seller_name, description)
                    VALUES (NULL, %s, %s, %s, %s, %s, %s, 'market', %s, %s)
                """, (
                    name, year, mileage, condition, price, minimum,
                    sellers[i], description
                ))

        request_count = conn.execute(
            "SELECT COUNT(*) AS n FROM purchase_requests"
        ).fetchone()["n"]

        if request_count == 0:
            requests = [
                ("Алексей", "Toyota Camry", 1500000, "Ищу ухоженную Camry без серьёзных ДТП."),
                ("Павел", "BMW 3 серии", 900000, "Рассмотрю варианты с торгом."),
                ("Денис", "Kia Rio", 900000, "Нужна машина на каждый день."),
                ("Михаил", "Volkswagen Passat", 1000000, "Интересует Passat в хорошем состоянии."),
                ("Роман", "Любой автомобиль", 700000, "Рассмотрю разные варианты до моего бюджета."),
            ]

            # В Psycopg 3 executemany вызывается у курсора.
            with conn.cursor() as cur:
                cur.executemany("""
                    INSERT INTO purchase_requests
                    (buyer_name, car_name, budget, description)
                    VALUES (%s, %s, %s, %s)
                """, requests)


# ---------------------------------------------------------
# TELEGRAM AUTH
# ---------------------------------------------------------

def get_player_id(init_data: str | None):
    if not BOT_TOKEN:
        return 1

    if not init_data:
        raise HTTPException(401, "Открой игру через Telegram")

    try:
        data = dict(parse_qsl(init_data, keep_blank_values=True))
        received_hash = data.pop("hash", None)

        if not received_hash:
            raise ValueError("Нет hash")

        check_string = "\n".join(
            f"{key}={value}" for key, value in sorted(data.items())
        )

        secret_key = hmac.new(
            b"WebAppData",
            BOT_TOKEN.encode(),
            hashlib.sha256
        ).digest()

        calculated_hash = hmac.new(
            secret_key,
            check_string.encode(),
            hashlib.sha256
        ).hexdigest()

        if not hmac.compare_digest(calculated_hash, received_hash):
            raise ValueError("Неверная подпись")

        auth_date = int(data.get("auth_date", "0"))

        if time.time() - auth_date > 86400:
            raise ValueError("Срок авторизации истёк")

        user = json.loads(data["user"])
        return int(user["id"])

    except Exception:
        raise HTTPException(401, "Не удалось проверить Telegram")


# ---------------------------------------------------------
# CHANNEL SUBSCRIPTION CHECK
# ---------------------------------------------------------

def is_channel_subscribed(user_id):
    """
    Проверяет подписку пользователя через Telegram Bot API.
    Бот должен быть администратором канала.
    """

    if not BOT_TOKEN:
        raise RuntimeError("BOT_TOKEN не задан в Render")

    query = urllib.parse.urlencode({
        "chat_id": CHANNEL_USERNAME,
        "user_id": user_id
    })

    url = (
        f"https://api.telegram.org/bot{BOT_TOKEN}/getChatMember?"
        f"{query}"
    )

    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "PerekupGame/1.0"
        },
        method="GET"
    )

    try:
        context = ssl.create_default_context()

        with urllib.request.urlopen(
            request,
            timeout=15,
            context=context
        ) as response:
            result = json.loads(response.read().decode("utf-8"))

    except urllib.error.HTTPError as error:
        print(
            f"[SUBSCRIPTION HTTP ERROR] "
            f"status={error.code}"
        )
        raise RuntimeError("Telegram не смог проверить подписку")

    except urllib.error.URLError as error:
        print(
            f"[SUBSCRIPTION CONNECTION ERROR] "
            f"{type(error).__name__}"
        )
        raise RuntimeError("Не удалось связаться с Telegram")

    if not result.get("ok"):
        description = str(result.get("description", ""))
        print(
            f"[SUBSCRIPTION TELEGRAM ERROR] "
            f"{description[:300]}"
        )
        raise RuntimeError("Telegram вернул ошибку проверки подписки")

    member = result.get("result") or {}
    status = member.get("status")

    if status in ("creator", "administrator", "member"):
        return True

    if status == "restricted" and member.get("is_member") is True:
        return True

    return False


def player_id_from_header(x_telegram_init_data: str | None):
    player_id = get_player_id(x_telegram_init_data)

    # Сначала проверяем подписку. Без неё игровые API недоступны.
    try:
        subscribed = is_channel_subscribed(player_id)
    except Exception as error:
        print(
            f"[SUBSCRIPTION CHECK ERROR] "
            f"{type(error).__name__}: {error}"
        )
        raise HTTPException(
            503,
            "Не удалось проверить подписку. Попробуй ещё раз."
        )

    if not subscribed:
        raise HTTPException(
            403,
            "Для входа в игру подпишись на канал @perekupappgame"
        )

    with db() as conn:
        conn.execute("""
            INSERT INTO players (id)
            VALUES (%s)
            ON CONFLICT (id) DO NOTHING
        """, (player_id,))

    return player_id


# ---------------------------------------------------------
# PUBLIC SUBSCRIPTION ENDPOINT
# ---------------------------------------------------------

@app.get("/api/subscription")
def api_subscription(
    x_telegram_init_data: str | None = Header(default=None)
):
    # Проверяем подлинность Telegram-пользователя,
    # но пока не создаём запись игрока в базе.
    player_id = get_player_id(x_telegram_init_data)

    try:
        subscribed = is_channel_subscribed(player_id)
    except Exception as error:
        print(
            f"[SUBSCRIPTION API ERROR] "
            f"{type(error).__name__}: {error}"
        )
        raise HTTPException(
            503,
            "Не удалось проверить подписку. Попробуй ещё раз."
        )

    return {
        "subscribed": subscribed,
        "channel_url": CHANNEL_URL
    }


# ---------------------------------------------------------
# HELPERS
# ---------------------------------------------------------

def now():
    return datetime.now(timezone.utc).isoformat()


def row_dict(row):
    return dict(row) if row else None


def get_car(conn, car_id):
    return conn.execute(
        "SELECT * FROM cars WHERE id=%s",
        (car_id,)
    ).fetchone()


def get_listing(conn, listing_id, player_id=None):
    query = """
        SELECT sl.*, c.name, c.year, c.mileage, c.condition,
               c.description, c.owner_id, c.status
        FROM sale_listings sl
        JOIN cars c ON c.id=sl.car_id
        WHERE sl.id=%s AND sl.active=1
    """
    args = [listing_id]

    if player_id is not None:
        query += " AND sl.player_id=%s"
        args.append(player_id)

    return conn.execute(query, args).fetchone()


def add_notification(conn, player_id, message):
    conn.execute("""
        INSERT INTO notifications (player_id, message, created_at)
        VALUES (%s, %s, %s)
    """, (player_id, message, now()))


def xp_reward(conn, player_id, amount):
    conn.execute(
        "UPDATE players SET xp=xp+%s WHERE id=%s",
        (amount, player_id)
    )

    player = conn.execute(
        "SELECT xp, level FROM players WHERE id=%s",
        (player_id,)
    ).fetchone()

    xp = player["xp"]
    level = player["level"]

    while xp >= level * 500:
        xp -= level * 500
        level += 1

    conn.execute(
        "UPDATE players SET xp=%s, level=%s WHERE id=%s",
        (xp, level, player_id)
    )


def parse_price(text):
    if not text:
        return None

    value = str(text).lower().replace("\u00a0", " ")
    value = value.replace("ё", "е")

    million_matches = re.findall(
        r"(\d+(?:[.,]\d+)?)\s*(?:млн|миллион(?:а|ов)?)\b",
        value
    )

    if million_matches:
        try:
            number = float(million_matches[-1].replace(",", "."))
            result = int(number * 1_000_000)
            if result > 0:
                return result
        except ValueError:
            pass

    thousand_matches = re.findall(
        r"(\d+(?:[.,]\d+)?)\s*(?:тыс(?:яч)?\.?|тысячи|тысяч)\b",
        value
    )

    if thousand_matches:
        try:
            number = float(thousand_matches[-1].replace(",", "."))
            result = int(number * 1000)
            if result > 0:
                return result
        except ValueError:
            pass

    k_matches = re.findall(
        r"(\d+(?:[.,]\d+)?)\s*к\b",
        value
    )

    if k_matches:
        try:
            number = float(k_matches[-1].replace(",", "."))
            result = int(number * 1000)
            if result > 0:
                return result
        except ValueError:
            pass

    plain_matches = re.findall(
        r"(?<!\d)(\d{1,3}(?:[ \u00a0]\d{3})+|\d{4,9})(?!\d)",
        value
    )

    if plain_matches:
        digits = re.sub(r"\D", "", plain_matches[-1])
        try:
            result = int(digits)
            if result > 0:
                return result
        except ValueError:
            pass

    return None


def buyer_accepts_offer(reply):
    text = str(reply or "").lower().replace("ё", "е")

    negative_phrases = [
        "не согласен", "не согласна", "не могу согласиться",
        "не устраивает", "не подходит", "не готов", "не готова",
        "не договорились", "не получится", "выше моего бюджета",
        "слишком дорого", "это дорого", "не потяну",
        "не могу столько", "не могу такую сумму",
    ]

    if any(phrase in text for phrase in negative_phrases):
        return False

    positive_phrases = [
        "согласен", "согласна", "договорились", "по рукам",
        "устраивает", "меня устраивает", "беру за",
        "готов купить за", "готов взять за", "ладно, за",
        "хорошо, за", "да, за", "окей, за", "согласен на",
        "согласна на", "принимаю ваше предложение",
        "принимаю предложение",
    ]

    return any(phrase in text for phrase in positive_phrases)


def buyer_counter_offer(reply, current_offer, budget):
    text = str(reply or "").lower().replace("ё", "е")

    counter_phrases = [
        "могу предложить", "предлагаю", "подниму до",
        "повышу до", "готов дать", "готов предложить",
        "моя цена", "мое предложение", "мое последнее предложение",
        "могу дать", "дам за", "предлагаю за",
    ]

    if not any(phrase in text for phrase in counter_phrases):
        return None

    amount = parse_price(text)

    if amount is None:
        return None

    if amount <= current_offer or amount > budget:
        return None

    return amount


def negotiate_price(message, current_price, minimum_price):
    text = message.lower()
    proposed = parse_price(message)

    if proposed is not None:
        if proposed < minimum_price:
            return current_price, "low"

        if proposed < current_price:
            return proposed, "accepted"

        return current_price, "high"

    bargain_words = [
        "скинь", "уступи", "дешевле", "торг", "дорого",
        "меньше", "снизь", "заберу за"
    ]

    if any(word in text for word in bargain_words):
        reduction = max(1000, int(current_price * 0.02))
        new_price = max(minimum_price, current_price - reduction)
        return new_price, "counter"

    return current_price, "none"


# ---------------------------------------------------------
# GIGACHAT AUTHORIZATION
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

        body = urllib.parse.urlencode({
            "scope": "GIGACHAT_API_PERS"
        }).encode("utf-8")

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

        context = ssl.create_default_context()

        try:
            with urllib.request.urlopen(
                request,
                timeout=30,
                context=context
            ) as response:
                result = json.loads(response.read().decode("utf-8"))

            token = result.get("access_token")
            expires_at = result.get("expires_at")

            if not token:
                raise RuntimeError(
                    f"GigaChat не вернул access_token: {result}"
                )

            _gigachat_access_token = token

            if expires_at:
                _gigachat_token_expires_at = float(expires_at)
            else:
                _gigachat_token_expires_at = time.time() + 1700

            print("[GIGACHAT AUTH OK] Access token получен")
            return _gigachat_access_token

        except urllib.error.HTTPError as error:
            body_text = error.read().decode("utf-8", errors="replace")
            print(
                f"[GIGACHAT AUTH HTTP ERROR] "
                f"status={error.code}; body={body_text[:1500]}"
            )
            raise

        except urllib.error.URLError as error:
            print(f"[GIGACHAT AUTH CONNECTION ERROR] {error}")
            raise

        except Exception as error:
            print(
                f"[GIGACHAT AUTH UNKNOWN ERROR] "
                f"{type(error).__name__}: {error}"
            )
            raise


# ---------------------------------------------------------
# AI DIALOGUE — GIGACHAT
# ---------------------------------------------------------

def get_ai_reply(
    system_prompt,
    history,
    user_message,
    ai_sender="seller",
    fallback=None
):
    if fallback is None:
        if ai_sender == "buyer":
            fallback = (
                "Понял вас. Машина меня заинтересовала. "
                "Расскажите, пожалуйста, подробнее о её состоянии."
            )
        else:
            fallback = (
                "Здравствуйте! Машина ещё продаётся. "
                "Что именно вас интересует?"
            )

    if not GIGACHAT_AUTH_KEY:
        print("[AI ERROR] GIGACHAT_AUTH_KEY не задан в Render")
        return fallback

    messages = [{"role": "system", "content": system_prompt}]

    for item in history[-14:]:
        sender = item["sender"]
        content = str(item["message"]).strip()

        if not content:
            continue

        role = "assistant" if sender == ai_sender else "user"
        messages.append({"role": role, "content": content})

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
            data=json.dumps(
                payload,
                ensure_ascii=False
            ).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": "PerekupGame/1.0"
            },
            method="POST"
        )

        context = ssl.create_default_context()

        with urllib.request.urlopen(
            request,
            timeout=60,
            context=context
        ) as response:
            result = json.loads(response.read().decode("utf-8"))

        reply = (
            result.get("choices", [{}])[0]
            .get("message", {})
            .get("content", "")
        )

        if isinstance(reply, list):
            reply = "".join(
                part.get("text", "")
                for part in reply
                if isinstance(part, dict)
            )

        reply = str(reply).strip()

        if not reply:
            print("[GIGACHAT ERROR] Модель вернула пустой ответ")
            return fallback

        print(
            f"[AI OK] provider=GigaChat, "
            f"model={GIGACHAT_MODEL}, role={ai_sender}"
        )

        return reply[:2000]

    except urllib.error.HTTPError as error:
        error_body = error.read().decode("utf-8", errors="replace")
        print(
            f"[GIGACHAT HTTP ERROR] "
            f"status={error.code}; "
            f"model={GIGACHAT_MODEL}; "
            f"body={error_body[:2000]}"
        )
        return fallback

    except urllib.error.URLError as error:
        print(f"[GIGACHAT CONNECTION ERROR] {error}")

        if "CERTIFICATE_VERIFY_FAILED" in str(error):
            print(
                "[GIGACHAT SSL NOTE] Возможно, для подключения "
                "нужен сертификат НУЦ Минцифры."
            )

        return fallback

    except Exception as error:
        print(
            f"[GIGACHAT UNKNOWN ERROR] "
            f"{type(error).__name__}: {error}"
        )
        return fallback


# ---------------------------------------------------------
# REQUEST MODELS
# ---------------------------------------------------------

class MessageInput(BaseModel):
    message: str


class ListingInput(BaseModel):
    car_id: int
    price: int


class FavoriteInput(BaseModel):
    car_id: int


class DealInput(BaseModel):
    chat_id: int


# ---------------------------------------------------------
# STATIC PAGES
# ---------------------------------------------------------

@app.get("/")
def index():
    return FileResponse(os.path.join(BASE_DIR, "static", "index.html"))


app.mount(
    "/static",
    StaticFiles(directory=os.path.join(BASE_DIR, "static")),
    name="static"
)


# ---------------------------------------------------------
# PLAYER STATE
# ---------------------------------------------------------

@app.get("/api/state")
def api_state(x_telegram_init_data: str | None = Header(default=None)):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        player = conn.execute(
            "SELECT * FROM players WHERE id=%s",
            (pid,)
        ).fetchone()

        garage = conn.execute("""
            SELECT c.*,
                   CASE WHEN sl.id IS NULL THEN 0 ELSE 1 END AS is_listed
            FROM cars c
            LEFT JOIN sale_listings sl
              ON sl.car_id=c.id AND sl.active=1
            WHERE c.owner_id=%s AND c.status IN ('owned', 'listed')
            ORDER BY c.id DESC
        """, (pid,)).fetchall()

        return {
            "balance": player["balance"],
            "level": player["level"],
            "xp": player["xp"],
            "next_level_xp": player["level"] * 500,
            "garage": [dict(car) for car in garage]
        }


# ---------------------------------------------------------
# BOARD: AI SELLERS ONLY
# ---------------------------------------------------------

@app.get("/api/listings")
def api_listings(
    type: str = Query(default="selling"),
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        if type == "buying":
            requests = conn.execute("""
                SELECT id, buyer_name, car_name AS name,
                       budget, description
                FROM purchase_requests
                ORDER BY id DESC
            """).fetchall()

            return [dict(item) for item in requests]

        cars = conn.execute("""
            SELECT id, id AS car_id, name, year, mileage,
                   condition, price, description, seller_name
            FROM cars
            WHERE status='market' AND owner_id IS NULL
            ORDER BY id DESC
        """).fetchall()

        return [dict(car) for car in cars]


# ---------------------------------------------------------
# FAVORITES
# ---------------------------------------------------------

@app.get("/api/favorites")
def api_favorites(
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        cars = conn.execute("""
            SELECT c.*, f.created_at AS favorite_at
            FROM favorites f
            JOIN cars c ON c.id=f.car_id
            WHERE f.player_id=%s
            ORDER BY f.id DESC
        """, (pid,)).fetchall()

        return [dict(car) for car in cars]


@app.post("/api/favorites/toggle")
def api_favorite_toggle(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        car = get_car(conn, data.car_id)

        if not car:
            raise HTTPException(404, "Машина не найдена")

        existing = conn.execute("""
            SELECT id FROM favorites
            WHERE player_id=%s AND car_id=%s
        """, (pid, data.car_id)).fetchone()

        if existing:
            conn.execute(
                "DELETE FROM favorites WHERE player_id=%s AND car_id=%s",
                (pid, data.car_id)
            )
            added = False
        else:
            conn.execute("""
                INSERT INTO favorites (player_id, car_id, created_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (player_id, car_id) DO NOTHING
            """, (pid, data.car_id, now()))
            added = True

        listing = conn.execute("""
            SELECT id FROM sale_listings
            WHERE car_id=%s AND active=1
        """, (data.car_id,)).fetchone()

        if listing:
            count = conn.execute("""
                SELECT COUNT(*) AS n FROM favorites f
                JOIN sale_listings sl ON sl.car_id=f.car_id
                WHERE sl.id=%s
            """, (listing["id"],)).fetchone()["n"]

            conn.execute(
                "UPDATE sale_listings SET favorites=%s WHERE id=%s",
                (count, listing["id"])
            )

        return {"ok": True, "added": added}


# ---------------------------------------------------------
# PLAYER'S OWN OFFERS
# ---------------------------------------------------------

@app.get("/api/my-listings")
def api_my_listings(
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        listings = conn.execute("""
            SELECT sl.id, sl.id AS listing_id, sl.car_id,
                   sl.price, sl.created_at, sl.views, sl.favorites,
                   c.name, c.year, c.mileage, c.condition,
                   c.description,
                   (SELECT COUNT(*) FROM buyer_chats bc
                    WHERE bc.listing_id=sl.id) AS contacts
            FROM sale_listings sl
            JOIN cars c ON c.id=sl.car_id
            WHERE sl.player_id=%s AND sl.active=1
            ORDER BY sl.id DESC
        """, (pid,)).fetchall()

        return [dict(item) for item in listings]


@app.post("/api/listings/create")
def api_listing_create(
    data: ListingInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    if data.price <= 0:
        raise HTTPException(400, "Укажи корректную цену")

    with db() as conn:
        car = get_car(conn, data.car_id)

        if not car or car["owner_id"] != pid:
            raise HTTPException(403, "Это не твой автомобиль")

        if car["status"] not in ("owned", "listed"):
            raise HTTPException(400, "Этот автомобиль нельзя выставить")

        existing = conn.execute("""
            SELECT id FROM sale_listings
            WHERE car_id=%s AND player_id=%s AND active=1
        """, (data.car_id, pid)).fetchone()

        if existing:
            conn.execute("""
                UPDATE sale_listings SET price=%s WHERE id=%s
            """, (data.price, existing["id"]))
            listing_id = existing["id"]
        else:
            listing_id = conn.execute("""
                INSERT INTO sale_listings
                (player_id, car_id, price, created_at, views, favorites, active)
                VALUES (%s, %s, %s, %s, 0, 0, 1)
                RETURNING id
            """, (pid, data.car_id, data.price, now())).fetchone()["id"]

        conn.execute(
            "UPDATE cars SET status='listed' WHERE id=%s",
            (data.car_id,)
        )

        return {"ok": True, "listing_id": listing_id}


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

        conn.execute(
            "UPDATE sale_listings SET active=0 WHERE id=%s",
            (listing["id"],)
        )

        conn.execute(
            "UPDATE cars SET status='owned' WHERE id=%s AND owner_id=%s",
            (data.car_id, pid)
        )

        return {"ok": True}


@app.post("/api/listings/view/{listing_id}")
def api_listing_view(
    listing_id: int,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        listing = get_listing(conn, listing_id)

        if not listing:
            raise HTTPException(404, "Объявление не найдено")

        if listing["player_id"] != pid:
            conn.execute(
                "UPDATE sale_listings SET views=views+1 WHERE id=%s",
                (listing_id,)
            )

        return {"ok": True}


# ---------------------------------------------------------
# AI BUYERS CONTACT PLAYER
# ---------------------------------------------------------

def generate_buyer_chats(conn, pid, listing):
    existing = conn.execute("""
        SELECT COUNT(*) AS n FROM buyer_chats
        WHERE listing_id=%s AND player_id=%s
    """, (listing["id"], pid)).fetchone()["n"]

    if existing:
        return

    buyers = [
        ("Алексей", 1.05),
        ("Павел", 0.98),
        ("Денис", 0.92),
        ("Михаил", 0.88),
        ("Роман", 0.82),
    ]

    for name, factor in buyers:
        budget = int(listing["price"] * factor)

        if budget < int(listing["price"] * 0.72):
            continue

        offer = min(budget, int(listing["price"] * 0.94))

        chat_id = conn.execute("""
            INSERT INTO buyer_chats
            (player_id, listing_id, buyer_name, budget, offer,
             inspected, status, created_at)
            VALUES (%s, %s, %s, %s, %s, 0, 'active', %s)
            RETURNING id
        """, (pid, listing["id"], name, budget, offer, now())).fetchone()["id"]

        conn.execute("""
            INSERT INTO buyer_chat_messages
            (chat_id, sender, message, created_at)
            VALUES (%s, 'buyer', %s, %s)
        """, (
            chat_id,
            f"Здравствуйте! Увидел ваше объявление. "
            f"Готов обсудить покупку. Могу предложить "
            f"{offer:,} ₽.".replace(",", " "),
            now()
        ))


@app.post("/api/buyer-chat/open")
def api_buyer_chat_open(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        listing = get_listing(conn, data.car_id, pid)

        if not listing:
            raise HTTPException(404, "Твоё объявление не найдено")

        generate_buyer_chats(conn, pid, listing)

        chats = conn.execute("""
            SELECT * FROM buyer_chats
            WHERE listing_id=%s AND player_id=%s
            ORDER BY id DESC
        """, (listing["id"], pid)).fetchall()

        return {
            "listing": dict(listing),
            "chats": [dict(chat) for chat in chats]
        }


@app.get("/api/buyer-chat/{chat_id}")
def api_buyer_chat_history(
    chat_id: int,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        chat = conn.execute("""
            SELECT * FROM buyer_chats
            WHERE id=%s AND player_id=%s
        """, (chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Диалог не найден")

        messages = conn.execute("""
            SELECT * FROM buyer_chat_messages
            WHERE chat_id=%s ORDER BY id
        """, (chat_id,)).fetchall()

        return {
            "chat": dict(chat),
            "messages": [dict(message) for message in messages]
        }


@app.post("/api/buyer-chat/{chat_id}")
def api_buyer_chat_send(
    chat_id: int,
    data: MessageInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)
    message = data.message.strip()

    if not message:
        raise HTTPException(400, "Напиши сообщение")

    with db() as conn:
        chat = conn.execute("""
            SELECT bc.*, sl.price, sl.car_id, sl.id AS listing_id,
                   c.name AS car_name, c.min_price,
                   c.year, c.mileage, c.condition, c.description
            FROM buyer_chats bc
            JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            WHERE bc.id=%s AND bc.player_id=%s AND bc.status='active'
              AND sl.active=1
        """, (chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Диалог не найден или закрыт")

        conn.execute("""
            INSERT INTO buyer_chat_messages
            (chat_id, sender, message, created_at)
            VALUES (%s, 'player', %s, %s)
        """, (chat_id, message, now()))

        current_offer = int(chat["offer"])
        budget = int(chat["budget"])

        proposed = parse_price(message)
        pending_offer = None

        if proposed is not None and proposed > 0:
            if proposed <= budget:
                pending_offer = proposed

        conn.execute(
            "UPDATE buyer_chats SET pending_offer=%s WHERE id=%s",
            (pending_offer, chat_id)
        )

        history = conn.execute("""
            SELECT sender, message FROM buyer_chat_messages
            WHERE chat_id=%s ORDER BY id
        """, (chat_id,)).fetchall()

        if pending_offer is not None:
            negotiation_instruction = (
                f"Владелец предложил продать автомобиль за "
                f"{pending_offer} рублей. "
                "Это его конкретная цена. "
                "Реши, согласен ли ты на эту сумму. "
                "Если согласен, обязательно напиши ясную фразу "
                "«Согласен на эту сумму» или «Договорились». "
                "Если не согласен, прямо откажись и при желании "
                "предложи свою сумму, не превышая бюджет. "
            )
        elif proposed is not None and proposed > budget:
            negotiation_instruction = (
                f"Владелец назвал сумму {proposed} рублей, "
                f"но твой бюджет составляет только {budget} рублей. "
                "Не соглашайся на сумму выше бюджета. "
                "Объясни это и предложи сумму в пределах бюджета. "
            )
        else:
            negotiation_instruction = (
                "Продолжай обычный разговор и переговоры. "
                "Если хочешь повысить своё предложение, назови "
                "конкретную сумму и не превышай свой бюджет. "
            )

        prompt = (
            f"Ты — {chat['buyer_name']}, покупатель автомобиля в игре «ПЕРЕКУП». "
            f"Ты общаешься с владельцем машины {chat['car_name']} "
            f"{chat['year']} года выпуска. "
            f"Пробег: {chat['mileage']} км. "
            f"Состояние: {chat['condition']}. "
            f"Описание: {chat['description'] or 'Дополнительных сведений нет'}. "
            f"Цена объявления: {chat['price']} рублей. "
            f"Твой максимальный бюджет: {budget} рублей. "
            f"Твоё текущее предложение: {current_offer} рублей. "
            + negotiation_instruction +
            "Твоя цель — купить автомобиль выгодно, но не выше бюджета. "
            "Веди себя как живой человек, а не как бот. "
            "Отвечай именно на смысл последнего сообщения владельца. "
            "Если он задаёт вопрос — отвечай на вопрос. "
            "Если он рассказывает о машине — реагируй на информацию. "
            "Не повторяй одну и ту же фразу в каждом сообщении. "
            "Не выдумывай факты о машине, которых нет в описании. "
            "Не говори, что сделка завершена: её подтверждает только сервер. "
            "Пиши по-русски, естественно, обычно 1–3 коротких предложения."
        )

        fallback = (
            f"Я пока рассматриваю вашу {chat['car_name']}. "
            f"Моё предложение сейчас — {current_offer:,} рублей. "
            "Что можете сказать о состоянии автомобиля?".replace(",", " ")
        )

        reply = get_ai_reply(
            prompt,
            history[:-1],
            message,
            ai_sender="buyer",
            fallback=fallback
        )

        new_offer = current_offer
        accepted = False

        if pending_offer is not None and buyer_accepts_offer(reply):
            new_offer = pending_offer
            accepted = True
        else:
            counter = buyer_counter_offer(reply, current_offer, budget)

            if counter is not None:
                new_offer = counter

        conn.execute("""
            UPDATE buyer_chats
            SET offer=%s, pending_offer=NULL
            WHERE id=%s
        """, (new_offer, chat_id))

        if accepted:
            formatted_offer = f"{new_offer:,}".replace(",", " ")
            if not re.search(r"\d", reply):
                reply = (
                    reply.rstrip()
                    + f" Договорились на {formatted_offer} рублей."
                )

        conn.execute("""
            INSERT INTO buyer_chat_messages
            (chat_id, sender, message, created_at)
            VALUES (%s, 'buyer', %s, %s)
        """, (chat_id, reply, now()))

        return {
            "reply": reply,
            "offer": new_offer,
            "budget": budget,
            "accepted": accepted
        }


@app.post("/api/buyer/inspect")
def api_buyer_inspect(
    data: DealInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        chat = conn.execute("""
            SELECT * FROM buyer_chats
            WHERE id=%s AND player_id=%s AND status='active'
        """, (data.chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Покупатель не найден")

        conn.execute(
            "UPDATE buyer_chats SET inspected=1 WHERE id=%s",
            (data.chat_id,)
        )

        return {
            "ok": True,
            "message": "Покупатель осмотрел автомобиль. Теперь можно обсуждать сделку."
        }


@app.post("/api/buyer/deal")
def api_buyer_deal(
    data: DealInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        chat = conn.execute("""
            SELECT bc.*, sl.car_id, sl.id AS listing_id,
                   c.name AS car_name
            FROM buyer_chats bc
            JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            WHERE bc.id=%s AND bc.player_id=%s AND bc.status='active'
              AND sl.active=1
        """, (data.chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Сделка недоступна")

        if not chat["inspected"]:
            raise HTTPException(400, "Сначала покупатель должен осмотреть автомобиль")

        final_price = int(chat["offer"])

        if final_price <= 0 or final_price > int(chat["budget"]):
            raise HTTPException(400, "Некорректная цена сделки")

        conn.execute(
            "UPDATE players SET balance=balance+%s WHERE id=%s",
            (final_price, pid)
        )

        conn.execute("""
            UPDATE cars SET owner_id=NULL, status='sold'
            WHERE id=%s AND owner_id=%s
        """, (chat["car_id"], pid))

        conn.execute(
            "UPDATE sale_listings SET active=0 WHERE id=%s",
            (chat["listing_id"],)
        )

        conn.execute("""
            UPDATE buyer_chats SET status='closed', pending_offer=NULL
            WHERE listing_id=%s
        """, (chat["listing_id"],))

        add_notification(
            conn, pid,
            f"Автомобиль {chat['car_name']} продан за {final_price:,} ₽".replace(",", " ")
        )

        xp_reward(conn, pid, 50)

        return {
            "ok": True,
            "price": final_price,
            "message": f"Сделка завершена! Получено {final_price:,} ₽".replace(",", " ")
        }


# ---------------------------------------------------------
# AI SELLER CHAT
# ---------------------------------------------------------

@app.post("/api/chat/open")
def api_chat_open(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        car = get_car(conn, data.car_id)

        if not car or car["status"] != "market" or car["owner_id"] is not None:
            raise HTTPException(404, "Машина больше не продаётся")

        negotiation = conn.execute("""
            SELECT * FROM car_negotiations
            WHERE player_id=%s AND car_id=%s
        """, (pid, data.car_id)).fetchone()

        if not negotiation:
            conn.execute("""
                INSERT INTO car_negotiations
                (player_id, car_id, current_price, original_price,
                 inspected, updated_at)
                VALUES (%s, %s, %s, %s, 0, %s)
                ON CONFLICT (player_id, car_id) DO NOTHING
            """, (pid, data.car_id, car["price"], car["price"], now()))

        messages = conn.execute("""
            SELECT * FROM chat_messages
            WHERE player_id=%s AND car_id=%s ORDER BY id
        """, (pid, data.car_id)).fetchall()

        negotiation = conn.execute("""
            SELECT * FROM car_negotiations
            WHERE player_id=%s AND car_id=%s
        """, (pid, data.car_id)).fetchone()

        return {
            "car": dict(car),
            "price": negotiation["current_price"],
            "current_price": negotiation["current_price"],
            "messages": [dict(item) for item in messages]
        }


@app.post("/api/chat/{car_id}")
def api_chat_send(
    car_id: int,
    data: MessageInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)
    message = data.message.strip()

    if not message:
        raise HTTPException(400, "Напиши сообщение")

    with db() as conn:
        car = get_car(conn, car_id)

        if not car or car["status"] != "market" or car["owner_id"] is not None:
            raise HTTPException(404, "Машина больше не продаётся")

        negotiation = conn.execute("""
            SELECT * FROM car_negotiations
            WHERE player_id=%s AND car_id=%s
        """, (pid, car_id)).fetchone()

        if not negotiation:
            conn.execute("""
                INSERT INTO car_negotiations
                (player_id, car_id, current_price, original_price,
                 inspected, updated_at)
                VALUES (%s, %s, %s, %s, 0, %s)
                ON CONFLICT (player_id, car_id) DO NOTHING
            """, (pid, car_id, car["price"], car["price"], now()))

            negotiation = conn.execute("""
                SELECT * FROM car_negotiations
                WHERE player_id=%s AND car_id=%s
            """, (pid, car_id)).fetchone()

        new_price, result = negotiate_price(
            message,
            negotiation["current_price"],
            car["min_price"]
        )

        conn.execute("""
            UPDATE car_negotiations
            SET current_price=%s, updated_at=%s
            WHERE player_id=%s AND car_id=%s
        """, (new_price, now(), pid, car_id))

        conn.execute("""
            INSERT INTO chat_messages
            (player_id, car_id, sender, message, created_at)
            VALUES (%s, %s, 'player', %s, %s)
        """, (pid, car_id, message, now()))

        history = conn.execute("""
            SELECT sender, message FROM chat_messages
            WHERE player_id=%s AND car_id=%s ORDER BY id
        """, (pid, car_id)).fetchall()

        seller_prompt = (
            f"Ты — {car['seller_name']}, частный продавец автомобиля "
            f"{car['name']} {car['year']} года выпуска. "
            f"Пробег автомобиля: {car['mileage']} км. "
            f"Состояние: {car['condition']}. "
            f"Описание: {car['description'] or 'Дополнительных сведений нет'}. "
            f"Изначальная цена: {negotiation['original_price']} рублей. "
            f"Текущая цена, установленная сервером: {new_price} рублей. "
            f"Твоя нижняя граница: {car['min_price']} рублей. "
            f"Результат последнего предложения игрока: {result}. "
            "Ты хочешь продать машину выгодно, но не ниже своей нижней границы. "
            "Общайся как настоящий продавец на автомобильном рынке. "
            "Отвечай конкретно на вопрос игрока. "
            "Если спрашивают о причине продажи — придумай обычную бытовую причину, "
            "не противоречащую описанию. "
            "Если спрашивают о состоянии, пробеге или ремонте — используй только "
            "известные сведения из описания и характеристик. "
            "Если игрок торгуется — реагируй на предложенную сумму. "
            "Если предложение принято сервером, подтверди именно текущую цену. "
            "Если предложение слишком низкое — вежливо откажи и объясни почему. "
            "Если игрок просто здоровается — поздоровайся в ответ. "
            "Не повторяй одинаковые фразы. Не отвечай постоянно только про торг. "
            "Не придумывай цену и не меняй её самостоятельно. "
            "Не утверждай, что автомобиль уже куплен. "
            "Пиши по-русски, естественно, обычно 1–3 коротких предложения."
        )

        fallback = (
            f"Здравствуйте! Я продаю {car['name']}. "
            f"Сейчас цена составляет {new_price:,} рублей. "
            "Что именно хотите узнать об автомобиле?".replace(",", " ")
        )

        reply = get_ai_reply(
            seller_prompt,
            history[:-1],
            message,
            ai_sender="seller",
            fallback=fallback
        )

        conn.execute("""
            INSERT INTO chat_messages
            (player_id, car_id, sender, message, created_at)
            VALUES (%s, %s, 'seller', %s, %s)
        """, (pid, car_id, reply, now()))

        return {
            "reply": reply,
            "price": new_price,
            "current_price": new_price,
            "negotiation_result": result
        }


@app.post("/api/inspect")
def api_inspect(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        car = get_car(conn, data.car_id)

        if not car or car["status"] != "market" or car["owner_id"] is not None:
            raise HTTPException(404, "Машина не найдена")

        conn.execute("""
            UPDATE car_negotiations
            SET inspected=1, updated_at=%s
            WHERE player_id=%s AND car_id=%s
        """, (now(), pid, data.car_id))

        return {
            "ok": True,
            "condition": car["condition"],
            "mileage": car["mileage"],
            "description": car["description"]
        }


@app.post("/api/buy")
def api_buy(
    data: FavoriteInput,
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        car = get_car(conn, data.car_id)

        if not car or car["status"] != "market" or car["owner_id"] is not None:
            raise HTTPException(404, "Автомобиль уже недоступен")

        negotiation = conn.execute("""
            SELECT * FROM car_negotiations
            WHERE player_id=%s AND car_id=%s
        """, (pid, data.car_id)).fetchone()

        if not negotiation or not negotiation["inspected"]:
            raise HTTPException(400, "Сначала осмотри автомобиль")

        final_price = negotiation["current_price"]

        player = conn.execute(
            "SELECT balance FROM players WHERE id=%s",
            (pid,)
        ).fetchone()

        if player["balance"] < final_price:
            raise HTTPException(400, "Недостаточно денег")

        conn.execute(
            "UPDATE players SET balance=balance-%s WHERE id=%s",
            (final_price, pid)
        )

        conn.execute("""
            UPDATE cars SET owner_id=%s, status='owned'
            WHERE id=%s AND owner_id IS NULL AND status='market'
        """, (pid, data.car_id))

        xp_reward(conn, pid, 25)

        add_notification(
            conn, pid,
            f"Ты купил {car['name']} за {final_price:,} ₽".replace(",", " ")
        )

        return {
            "ok": True,
            "price": final_price,
            "message": f"Автомобиль куплен за {final_price:,} ₽".replace(",", " ")
        }


# ---------------------------------------------------------
# NOTIFICATIONS
# ---------------------------------------------------------

@app.get("/api/notifications")
def api_notifications(
    x_telegram_init_data: str | None = Header(default=None)
):
    pid = player_id_from_header(x_telegram_init_data)

    with db() as conn:
        items = conn.execute("""
            SELECT * FROM notifications
            WHERE player_id=%s
            ORDER BY id DESC LIMIT 50
        """, (pid,)).fetchall()

        conn.execute(
            "UPDATE notifications SET is_read=1 WHERE player_id=%s",
            (pid,)
        )

        return [dict(item) for item in items]


# ---------------------------------------------------------
# HEALTH CHECK
# ---------------------------------------------------------

@app.get("/api/health")
def health():
    database_ok = False

    try:
        with db() as conn:
            conn.execute("SELECT 1")
        database_ok = True
    except Exception as error:
        print(f"[DATABASE HEALTH ERROR] {type(error).__name__}: {error}")

    return {
        "ok": database_ok,
        "game": "ПЕРЕКУП",
        "ai": "GigaChat",
        "model": GIGACHAT_MODEL,
        "configured": bool(GIGACHAT_AUTH_KEY),
        "database": "Neon PostgreSQL" if database_ok else "не подключена"
    }


# ---------------------------------------------------------
# STARTUP
# ---------------------------------------------------------

@app.on_event("startup")
def startup():
    init_db()
    print("[DATABASE OK] Neon PostgreSQL подключена")
    print("[GAME OK] ПЕРЕКУП запущен")
    print("[SUBSCRIPTION OK] Проверка канала @perekupappgame включена")