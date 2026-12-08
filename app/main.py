
import os
import re
import json
import hmac
import time
import hashlib
import sqlite3
import urllib.request
import urllib.error
from contextlib import contextmanager
from datetime import datetime, timezone
from urllib.parse import parse_qsl

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "game.db")

BOT_TOKEN = os.getenv("BOT_TOKEN", "")
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")
GROQ_MODEL = os.getenv("GROQ_MODEL", "qwen/qwen3.5-32b")

app = FastAPI(title="ПЕРЕКУП")


# ---------------------------------------------------------
# DATABASE
# ---------------------------------------------------------

@contextmanager
def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def columns(conn, table):
    return {
        row["name"]
        for row in conn.execute(f"PRAGMA table_info({table})").fetchall()
    }


def add_column(conn, table, name, definition):
    if name not in columns(conn, table):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")


def init_db():
    with db() as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS players (
            id INTEGER PRIMARY KEY,
            balance INTEGER NOT NULL DEFAULT 1000000,
            level INTEGER NOT NULL DEFAULT 1,
            xp INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS cars (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner_id INTEGER,
            name TEXT NOT NULL,
            year INTEGER DEFAULT 2015,
            mileage INTEGER DEFAULT 150000,
            condition TEXT DEFAULT 'Хорошее',
            price INTEGER NOT NULL DEFAULT 300000,
            min_price INTEGER NOT NULL DEFAULT 250000,
            status TEXT NOT NULL DEFAULT 'market',
            seller_name TEXT DEFAULT 'Автосалон',
            description TEXT DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS car_negotiations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL,
            car_id INTEGER NOT NULL,
            current_price INTEGER NOT NULL,
            original_price INTEGER NOT NULL,
            inspected INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL,
            car_id INTEGER NOT NULL,
            sender TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT
        );

        CREATE TABLE IF NOT EXISTS sale_listings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL,
            car_id INTEGER NOT NULL,
            price INTEGER NOT NULL,
            created_at TEXT,
            views INTEGER NOT NULL DEFAULT 0,
            favorites INTEGER NOT NULL DEFAULT 0,
            active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS favorites (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL,
            car_id INTEGER NOT NULL,
            created_at TEXT,
            UNIQUE(player_id, car_id)
        );

        CREATE TABLE IF NOT EXISTS buyer_chats (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL,
            listing_id INTEGER NOT NULL,
            buyer_name TEXT NOT NULL,
            budget INTEGER NOT NULL,
            offer INTEGER NOT NULL,
            inspected INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT
        );

        CREATE TABLE IF NOT EXISTS buyer_chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chat_id INTEGER NOT NULL,
            sender TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT
        );

        CREATE TABLE IF NOT EXISTS notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT,
            is_read INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS purchase_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            buyer_name TEXT NOT NULL,
            car_name TEXT NOT NULL,
            budget INTEGER NOT NULL,
            description TEXT DEFAULT ''
        );
        """)

        # Миграции для старых баз данных
        add_column(conn, "players", "level", "INTEGER NOT NULL DEFAULT 1")
        add_column(conn, "players", "xp", "INTEGER NOT NULL DEFAULT 0")

        add_column(conn, "cars", "year", "INTEGER DEFAULT 2015")
        add_column(conn, "cars", "mileage", "INTEGER DEFAULT 150000")
        add_column(conn, "cars", "condition", "TEXT DEFAULT 'Хорошее'")
        add_column(conn, "cars", "min_price", "INTEGER DEFAULT 250000")
        add_column(conn, "cars", "status", "TEXT DEFAULT 'market'")
        add_column(conn, "cars", "seller_name", "TEXT DEFAULT 'Автосалон'")
        add_column(conn, "cars", "description", "TEXT DEFAULT ''")

        add_column(conn, "sale_listings", "views", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "sale_listings", "favorites", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "sale_listings", "active", "INTEGER NOT NULL DEFAULT 1")
        add_column(conn, "sale_listings", "created_at", "TEXT")

        add_column(conn, "buyer_chats", "inspected", "INTEGER NOT NULL DEFAULT 0")
        add_column(conn, "buyer_chats", "status", "TEXT NOT NULL DEFAULT 'active'")

        # Игровой NPC-автопарк создаётся только при пустом рынке.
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
                    VALUES (NULL, ?, ?, ?, ?, ?, ?, 'market', ?, ?)
                """, (
                    name, year, mileage, condition, price, minimum,
                    sellers[i], description
                ))

        # Заявки покупателей — только персонажи ИИ.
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
            conn.executemany("""
                INSERT INTO purchase_requests
                (buyer_name, car_name, budget, description)
                VALUES (?, ?, ?, ?)
            """, requests)


init_db()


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

 
def player_id_from_header(x_telegram_init_data: str | None):
    player_id = get_player_id(x_telegram_init_data)

    with db() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO players (id) VALUES (?)",
            (player_id,)
        )

    return player_id


# ---------------------------------------------------------
# HELPERS
# ---------------------------------------------------------

def now():
    return datetime.now(timezone.utc).isoformat()


def row_dict(row):
    return dict(row) if row else None


def get_car(conn, car_id):
    return conn.execute(
        "SELECT * FROM cars WHERE id=?",
        (car_id,)
    ).fetchone()


def get_listing(conn, listing_id, player_id=None):
    query = """
        SELECT sl.*, c.name, c.year, c.mileage, c.condition,
               c.description, c.owner_id, c.status
        FROM sale_listings sl
        JOIN cars c ON c.id=sl.car_id
        WHERE sl.id=? AND sl.active=1
    """
    args = [listing_id]

    if player_id is not None:
        query += " AND sl.player_id=?"
        args.append(player_id)

    return conn.execute(query, args).fetchone()


def add_notification(conn, player_id, message):
    conn.execute("""
        INSERT INTO notifications (player_id, message, created_at)
        VALUES (?, ?, ?)
    """, (player_id, message, now()))


def xp_reward(conn, player_id, amount):
    conn.execute(
        "UPDATE players SET xp=xp+? WHERE id=?",
        (amount, player_id)
    )

    player = conn.execute(
        "SELECT xp, level FROM players WHERE id=?",
        (player_id,)
    ).fetchone()

    xp = player["xp"]
    level = player["level"]

    while xp >= level * 500:
        xp -= level * 500
        level += 1

    conn.execute(
        "UPDATE players SET xp=?, level=? WHERE id=?",
        (xp, level, player_id)
    )


def parse_price(text):
    if not text:
        return None

    cleaned = text.replace(" ", "").replace(",", ".")
    numbers = re.findall(r"\d{4,9}", cleaned)

    if not numbers:
        return None

    try:
        return int(numbers[-1])
    except ValueError:
        return None


def negotiate_price(message, current_price, minimum_price):
    """
    Сервер сам рассчитывает новую цену.
    ИИ не может самостоятельно менять стоимость машины.
    """
    text = message.lower()
    proposed = parse_price(text)

    if proposed is not None:
        if proposed < minimum_price:
            return current_price, "low"

        if proposed < current_price:
            # Принимаем реальное предложение игрока.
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


def get_ai_reply(system_prompt, history, user_message):
    if not GROQ_API_KEY:
        return "Давайте обсудим цену. Какое ваше предложение?"

    messages = [{"role": "system", "content": system_prompt}]

    for item in history[-12:]:
        messages.append({
            "role": "assistant" if item["sender"] == "seller" else "user",
            "content": item["message"]
        })

    messages.append({"role": "user", "content": user_message})

    payload = {
        "model": GROQ_MODEL,
        "messages": messages,
        "temperature": 0.8,
        "max_tokens": 250
    }

    request = urllib.request.Request(
        "https://api.groq.com/openai/v1/chat/completions",
        data=json.dumps(payload).encode(),
        headers={
            "Authorization": f"Bearer {GROQ_API_KEY}",
            "Content-Type": "application/json"
        },
        method="POST"
    )

    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            result = json.loads(response.read().decode())
            return result["choices"][0]["message"]["content"].strip()
    except Exception:
        return "Я вас услышал. Давайте продолжим торг."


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
            "SELECT * FROM players WHERE id=?",
            (pid,)
        ).fetchone()

        garage = conn.execute("""
            SELECT c.*,
                   CASE WHEN sl.id IS NULL THEN 0 ELSE 1 END AS is_listed
            FROM cars c
            LEFT JOIN sale_listings sl
              ON sl.car_id=c.id AND sl.active=1
            WHERE c.owner_id=? AND c.status IN ('owned', 'listed')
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
            # Только ИИ-покупатели. Игроки не создают эти заявки.
            requests = conn.execute("""
                SELECT id, buyer_name, car_name AS name,
                       budget, description
                FROM purchase_requests
                ORDER BY id DESC
            """).fetchall()

            return [dict(item) for item in requests]

        # В разделе «Продают» показываются исключительно NPC-продавцы.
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
            WHERE f.player_id=?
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
            WHERE player_id=? AND car_id=?
        """, (pid, data.car_id)).fetchone()

        if existing:
            conn.execute(
                "DELETE FROM favorites WHERE player_id=? AND car_id=?",
                (pid, data.car_id)
            )
            added = False
        else:
            conn.execute("""
                INSERT OR IGNORE INTO favorites
                (player_id, car_id, created_at)
                VALUES (?, ?, ?)
            """, (pid, data.car_id, now()))
            added = True

        # Счётчик избранного в статистике объявления игрока.
        listing = conn.execute("""
            SELECT id FROM sale_listings
            WHERE car_id=? AND active=1
        """, (data.car_id,)).fetchone()

        if listing:
            count = conn.execute("""
                SELECT COUNT(*) AS n FROM favorites f
                JOIN sale_listings sl ON sl.car_id=f.car_id
                WHERE sl.id=?
            """, (listing["id"],)).fetchone()["n"]

            conn.execute(
                "UPDATE sale_listings SET favorites=? WHERE id=?",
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
            WHERE sl.player_id=? AND sl.active=1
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
            WHERE car_id=? AND player_id=? AND active=1
        """, (data.car_id, pid)).fetchone()

        if existing:
            conn.execute("""
                UPDATE sale_listings SET price=? WHERE id=?
            """, (data.price, existing["id"]))
            listing_id = existing["id"]
        else:
            cursor = conn.execute("""
                INSERT INTO sale_listings
                (player_id, car_id, price, created_at, views, favorites, active)
                VALUES (?, ?, ?, ?, 0, 0, 1)
            """, (pid, data.car_id, data.price, now()))
            listing_id = cursor.lastrowid

        conn.execute(
            "UPDATE cars SET status='listed' WHERE id=?",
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
            WHERE car_id=? AND player_id=? AND active=1
        """, (data.car_id, pid)).fetchone()

        if not listing:
            raise HTTPException(404, "Объявление не найдено")

        conn.execute(
            "UPDATE sale_listings SET active=0 WHERE id=?",
            (listing["id"],)
        )
        conn.execute(
            "UPDATE cars SET status='owned' WHERE id=? AND owner_id=?",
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

        # Владелец не накручивает просмотры собственного объявления.
        if listing["player_id"] != pid:
            conn.execute(
                "UPDATE sale_listings SET views=views+1 WHERE id=?",
                (listing_id,)
            )

        return {"ok": True}


# ---------------------------------------------------------
# AI BUYERS CONTACT PLAYER
# ---------------------------------------------------------

def generate_buyer_chats(conn, pid, listing):
    existing = conn.execute("""
        SELECT COUNT(*) AS n FROM buyer_chats
        WHERE listing_id=? AND player_id=?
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

    # ИИ-покупатели появляются с бюджетом, близким к цене машины.
    # Не создаём заведомо невозможные предложения.
    for name, factor in buyers:
        budget = int(listing["price"] * factor)

        if budget < int(listing["price"] * 0.72):
            continue

        offer = min(budget, int(listing["price"] * 0.94))

        conn.execute("""
            INSERT INTO buyer_chats
            (player_id, listing_id, buyer_name, budget, offer,
             inspected, status, created_at)
            VALUES (?, ?, ?, ?, ?, 0, 'active', ?)
        """, (pid, listing["id"], name, budget, offer, now()))

        chat_id = conn.execute(
            "SELECT last_insert_rowid()"
        ).fetchone()[0]

        conn.execute("""
            INSERT INTO buyer_chat_messages
            (chat_id, sender, message, created_at)
            VALUES (?, 'buyer', ?, ?)
        """, (
            chat_id,
            f"Здравствуйте! Увидел ваше объявление. Готов обсудить покупку. Могу предложить {offer:,} ₽.".replace(",", " "),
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
            WHERE listing_id=? AND player_id=?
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
            WHERE id=? AND player_id=?
        """, (chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Диалог не найден")

        messages = conn.execute("""
            SELECT * FROM buyer_chat_messages
            WHERE chat_id=? ORDER BY id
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
                   c.name AS car_name, c.min_price
            FROM buyer_chats bc
            JOIN sale_listings sl ON sl.id=bc.listing_id
            JOIN cars c ON c.id=sl.car_id
            WHERE bc.id=? AND bc.player_id=? AND bc.status='active'
        """, (chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Диалог не найден или закрыт")

        conn.execute("""
            INSERT INTO buyer_chat_messages
            (chat_id, sender, message, created_at)
            VALUES (?, 'player', ?, ?)
        """, (chat_id, message, now()))

        # Сервер контролирует бюджет покупателя и его предложение.
        proposed = parse_price(message)
        current_offer = chat["offer"]

        if proposed is not None:
            new_offer = min(proposed, chat["budget"])
            new_offer = max(current_offer, new_offer)
        elif any(word in message.lower() for word in
                 ["добавь", "повысь", "побольше", "уступи", "договоримся"]):
            new_offer = min(
                chat["budget"],
                current_offer + max(1000, int(chat["budget"] * 0.02))
            )
        else:
            new_offer = current_offer

        conn.execute(
            "UPDATE buyer_chats SET offer=? WHERE id=?",
            (new_offer, chat_id)
        )

        history = conn.execute("""
            SELECT sender, message FROM buyer_chat_messages
            WHERE chat_id=? ORDER BY id
        """, (chat_id,)).fetchall()

        prompt = (
            f"Ты покупатель автомобиля {chat['car_name']} в игре ПЕРЕКУП. "
            f"Твой максимальный бюджет {chat['budget']} рублей. "
            f"Твоё текущее предложение {new_offer} рублей. "
            "Общайся естественно, как реальный покупатель. "
            "Не обещай заплатить больше своего бюджета. "
            "Не утверждай, что сделка завершена. "
            "Решение о сделке принимает сервер."
        )

        reply = get_ai_reply(prompt, history[:-1], message)

        conn.execute("""
            INSERT INTO buyer_chat_messages
            (chat_id, sender, message, created_at)
            VALUES (?, 'buyer', ?, ?)
        """, (chat_id, reply, now()))

        return {
            "reply": reply,
            "offer": new_offer,
            "budget": chat["budget"]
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
            WHERE id=? AND player_id=? AND status='active'
        """, (data.chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Покупатель не найден")

        conn.execute(
            "UPDATE buyer_chats SET inspected=1 WHERE id=?",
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
            WHERE bc.id=? AND bc.player_id=? AND bc.status='active'
        """, (data.chat_id, pid)).fetchone()

        if not chat:
            raise HTTPException(404, "Сделка недоступна")

        if not chat["inspected"]:
            raise HTTPException(400, "Сначала покупатель должен осмотреть автомобиль")

        final_price = chat["offer"]

        conn.execute(
            "UPDATE players SET balance=balance+? WHERE id=?",
            (final_price, pid)
        )

        conn.execute("""
            UPDATE cars SET owner_id=NULL, status='sold'
            WHERE id=? AND owner_id=?
        """, (chat["car_id"], pid))

        conn.execute(
            "UPDATE sale_listings SET active=0 WHERE id=?",
            (chat["listing_id"],)
        )

        conn.execute("""
            UPDATE buyer_chats SET status='closed'
            WHERE listing_id=?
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
            WHERE player_id=? AND car_id=?
        """, (pid, data.car_id)).fetchone()

        if not negotiation:
            conn.execute("""
                INSERT INTO car_negotiations
                (player_id, car_id, current_price, original_price,
                 inspected, updated_at)
                VALUES (?, ?, ?, ?, 0, ?)
            """, (pid, data.car_id, car["price"], car["price"], now()))

        messages = conn.execute("""
            SELECT * FROM chat_messages
            WHERE player_id=? AND car_id=? ORDER BY id
        """, (pid, data.car_id)).fetchall()

        negotiation = conn.execute("""
            SELECT * FROM car_negotiations
            WHERE player_id=? AND car_id=?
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
            WHERE player_id=? AND car_id=?
        """, (pid, car_id)).fetchone()

        if not negotiation:
            conn.execute("""
                INSERT INTO car_negotiations
                (player_id, car_id, current_price, original_price,
                 inspected, updated_at)
                VALUES (?, ?, ?, ?, 0, ?)
            """, (pid, car_id, car["price"], car["price"], now()))

            negotiation = conn.execute("""
                SELECT * FROM car_negotiations
                WHERE player_id=? AND car_id=?
            """, (pid, car_id)).fetchone()

        # ВАЖНО: новая цена записывается в базу до ответа ИИ.
        # Именно она затем используется при покупке.
        new_price, result = negotiate_price(
            message,
            negotiation["current_price"],
            car["min_price"]
        )

        conn.execute("""
            UPDATE car_negotiations
            SET current_price=?, updated_at=?
            WHERE player_id=? AND car_id=?
        """, (new_price, now(), pid, car_id))

        conn.execute("""
            INSERT INTO chat_messages
            (player_id, car_id, sender, message, created_at)
            VALUES (?, ?, 'player', ?, ?)
        """, (pid, car_id, message, now()))

        history = conn.execute("""
            SELECT sender, message FROM chat_messages
            WHERE player_id=? AND car_id=? ORDER BY id
        """, (pid, car_id)).fetchall()

        seller_prompt = (
            f"Ты продавец по имени {car['seller_name']}. "
            f"Продаёшь {car['name']} {car['year']} года. "
            f"Начальная цена была {negotiation['original_price']} рублей. "
            f"Текущая цена, которую установил сервер: {new_price} рублей. "
            f"Минимальная цена продавца: {car['min_price']} рублей. "
            f"Результат последнего предложения игрока: {result}. "
            "Общайся естественно, короткими сообщениями. "
            "Не называй цену ниже установленной сервером. "
            "Не придумывай новую цену и не меняй цену самостоятельно. "
            "Если предложение принято, подтверди текущую цену сервера. "
            "Не утверждай, что автомобиль уже куплен."
        )

        reply = get_ai_reply(seller_prompt, history[:-1], message)

        conn.execute("""
            INSERT INTO chat_messages
            (player_id, car_id, sender, message, created_at)
            VALUES (?, ?, 'seller', ?, ?)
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
            UPDATE car_negotiations SET inspected=1, updated_at=?
            WHERE player_id=? AND car_id=?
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
            WHERE player_id=? AND car_id=?
        """, (pid, data.car_id)).fetchone()

        if not negotiation or not negotiation["inspected"]:
            raise HTTPException(400, "Сначала осмотри автомобиль")

        # Покупка проходит по последней сохранённой цене торга.
        final_price = negotiation["current_price"]

        player = conn.execute(
            "SELECT balance FROM players WHERE id=?",
            (pid,)
        ).fetchone()

        if player["balance"] < final_price:
            raise HTTPException(400, "Недостаточно денег")

        conn.execute(
            "UPDATE players SET balance=balance-? WHERE id=?",
            (final_price, pid)
        )

        conn.execute("""
            UPDATE cars SET owner_id=?, status='owned'
            WHERE id=? AND owner_id IS NULL AND status='market'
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
            WHERE player_id=?
            ORDER BY id DESC LIMIT 50
        """, (pid,)).fetchall()

        conn.execute(
            "UPDATE notifications SET is_read=1 WHERE player_id=?",
            (pid,)
        )

        return [dict(item) for item in items]


# ---------------------------------------------------------
# HEALTH CHECK
# ---------------------------------------------------------

@app.get("/api/health")
def health():
    return {"ok": True, "game": "ПЕРЕКУП"}
