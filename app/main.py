
import asyncio
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from aiogram import Bot, Dispatcher
from aiogram.filters import CommandStart
from aiogram.types import Message, InlineKeyboardMarkup, InlineKeyboardButton, WebAppInfo
from fastapi import FastAPI, HTTPException, Request, Depends
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field


BASE = Path(__file__).resolve().parent
DB = BASE / "game.db"

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "qwen/qwen3.8-27b").strip()
BOT_TOKEN = os.getenv("BOT_TOKEN", "").strip()


# --------------------------------------------------
# БАЗА ДАННЫХ
# --------------------------------------------------

def connect():
    con = sqlite3.connect(DB, timeout=20)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


def columns(con, table):
    return {
        row["name"]
        for row in con.execute(f"PRAGMA table_info({table})").fetchall()
    }


def init_db():
    with connect() as con:
        con.execute("""
            CREATE TABLE IF NOT EXISTS players (
                id INTEGER PRIMARY KEY,
                balance INTEGER NOT NULL DEFAULT 500000
            )
        """)

        con.execute("""
            CREATE TABLE IF NOT EXISTS cars (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                year INTEGER NOT NULL,
                mileage INTEGER NOT NULL,
                price INTEGER NOT NULL,
                condition TEXT NOT NULL,
                owner_id INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'market'
            )
        """)

        con.execute("""
            CREATE TABLE IF NOT EXISTS car_negotiations (
                car_id INTEGER PRIMARY KEY,
                original_price INTEGER NOT NULL,
                min_price INTEGER NOT NULL,
                inspected INTEGER NOT NULL DEFAULT 0
            )
        """)

        con.execute("""
            CREATE TABLE IF NOT EXISTS chat_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                car_id INTEGER NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)

        if "player_id" not in columns(con, "chat_messages"):
            con.execute(
                "ALTER TABLE chat_messages ADD COLUMN player_id INTEGER NOT NULL DEFAULT 1"
            )

        con.execute("""
            CREATE TABLE IF NOT EXISTS car_listings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                car_id INTEGER NOT NULL,
                owner_id INTEGER NOT NULL,
                asking_price INTEGER NOT NULL,
                market_price INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)

        con.execute("""
            CREATE TABLE IF NOT EXISTS buyer_chats (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                listing_id INTEGER NOT NULL,
                buyer_name TEXT NOT NULL,
                buyer_avatar TEXT NOT NULL,
                personality TEXT NOT NULL,
                buyer_budget INTEGER NOT NULL,
                inspected INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)

        con.execute("""
            CREATE TABLE IF NOT EXISTS buyer_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)

        con.execute("""
            CREATE TABLE IF NOT EXISTS wanted_listings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner_id INTEGER NOT NULL,
                description TEXT NOT NULL,
                budget INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)

        con.execute(
            "INSERT OR IGNORE INTO players(id, balance) VALUES(1, 500000)"
        )

        count = con.execute("SELECT COUNT(*) FROM cars").fetchone()[0]
        if count == 0:
            con.executemany("""
                INSERT INTO cars
                (name, year, mileage, price, condition, owner_id, status)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, [
                ("LADA Granta", 2014, 186000, 245000, "Требует внимания", 0, "market"),
                ("Ford Focus", 2012, 210000, 390000, "Среднее", 0, "market"),
                ("Kia Rio", 2017, 132000, 890000, "Хорошее", 0, "market"),
                ("Toyota Camry", 2019, 98000, 2150000, "Хорошее", 0, "market"),
            ])


init_db()


# --------------------------------------------------
# TELEGRAM AUTH
# --------------------------------------------------

def verify_telegram_data(init_data):
    if not BOT_TOKEN:
        raise HTTPException(503, "На сервере не настроен BOT_TOKEN")

    if not init_data:
        raise HTTPException(401, "Открой игру через Telegram")

    try:
        values = dict(urllib.parse.parse_qsl(init_data, keep_blank_values=True))
        received_hash = values.pop("hash", None)

        if not received_hash:
            raise ValueError("Нет hash")

        auth_date = int(values.get("auth_date", "0"))
        if time.time() - auth_date > 86400:
            raise ValueError("Данные Telegram устарели")

        data_check_string = "\n".join(
            f"{key}={value}" for key, value in sorted(values.items())
        )

        secret_key = hmac.new(
            b"WebAppData",
            BOT_TOKEN.encode(),
            hashlib.sha256,
        ).digest()

        calculated_hash = hmac.new(
            secret_key,
            data_check_string.encode(),
            hashlib.sha256,
        ).hexdigest()

        if not hmac.compare_digest(calculated_hash, received_hash):
            raise ValueError("Неверная подпись")

        user = json.loads(values["user"])
        user_id = int(user["id"])

        if user_id <= 0:
            raise ValueError("Неверный ID")

        return user_id, user

    except Exception:
        raise HTTPException(
            401,
            "Не удалось подтвердить аккаунт Telegram. Перезапусти игру.",
        )


def current_player(request: Request):
    init_data = request.headers.get("X-Telegram-Init-Data", "")
    player_id, user = verify_telegram_data(init_data)

    with connect() as con:
        con.execute(
            "INSERT OR IGNORE INTO players(id, balance) VALUES(?, 500000)",
            (player_id,),
        )

    return player_id


# --------------------------------------------------
# GROQ
# --------------------------------------------------

def get_groq_reply(messages):
    if not GROQ_API_KEY:
        raise HTTPException(503, "ИИ не настроен: проверь GROQ_API_KEY")

    payload = {
        "model": GROQ_MODEL,
        "messages": messages,
        "temperature": 0.85,
        "max_tokens": 350,
    }

    request = urllib.request.Request(
        GROQ_URL,
        data=json.dumps(payload).encode(),
        headers={
            "Authorization": f"Bearer {GROQ_API_KEY}",
            "Content-Type": "application/json",
            "User-Agent": "PerekupGame/1.0",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=35) as response:
            result = json.loads(response.read().decode())

        reply = result["choices"][0]["message"]["content"].strip()
        if not reply:
            raise ValueError("Пустой ответ ИИ")
        return reply

    except urllib.error.HTTPError as error:
        print("Groq HTTP error:", error.code, error.read().decode(errors="replace")[:1000])
        raise HTTPException(502, "ИИ временно не ответил")

    except (urllib.error.URLError, TimeoutError, KeyError, ValueError, IndexError, TypeError) as error:
        print("Groq error:", str(error))
        raise HTTPException(502, "Не удалось получить ответ ИИ")


# --------------------------------------------------
# ПРОДАВЦЫ NPC
# --------------------------------------------------

SELLERS = [
    {
        "name": "Сергей",
        "avatar": "👨",
        "style": "honest",
        "personality": "Ты спокойный и честный продавец. Готов к разумному торгу.",
    },
    {
        "name": "Андрей",
        "avatar": "🧔",
        "style": "sly",
        "personality": "Ты хитрый и осторожный продавец. Не спешишь уступать.",
    },
    {
        "name": "Виктор",
        "avatar": "😎",
        "style": "bold",
        "personality": "Ты самоуверенный продавец. Не любишь большие скидки.",
    },
    {
        "name": "Дмитрий",
        "avatar": "👨‍🔧",
        "style": "careful",
        "personality": "Ты осторожный продавец. Сначала присматриваешься к покупателю.",
    },
]


def get_seller(car_id):
    return SELLERS[abs(int(car_id)) % len(SELLERS)]


def get_car(car_id):
    with connect() as con:
        car = con.execute(
            "SELECT * FROM cars WHERE id=? AND status='market'",
            (car_id,),
        ).fetchone()

    if not car:
        raise HTTPException(404, "Объявление больше недоступно")
    return dict(car)


def ensure_negotiation(car):
    seller = get_seller(car["id"])
    minimum = {
        "honest": 0.93,
        "sly": 0.96,
        "bold": 0.985,
        "careful": 0.95,
    }[seller["style"]]

    with connect() as con:
        con.execute("""
            INSERT OR IGNORE INTO car_negotiations
            (car_id, original_price, min_price, inspected)
            VALUES (?, ?, ?, 0)
        """, (car["id"], car["price"], int(car["price"] * minimum)))

        row = con.execute(
            "SELECT * FROM car_negotiations WHERE car_id=?",
            (car["id"],),
        ).fetchone()

    return dict(row)


def get_system_prompt(car, seller, price, note=""):
    return (
        "Ты играешь роль частного продавца подержанного автомобиля "
        "в реалистичном симуляторе перекупа.\n"
        f"{seller['personality']}\n"
        "Общайся естественно и коротко. Не говори, что ты ИИ. "
        "Не выдумывай технические факты. Не завершай сделку самостоятельно. "
        "Игровая система сама определяет цену и оплату.\n"
        f"Автомобиль: {car['name']} {car['year']} года. "
        f"Пробег: {car['mileage']} км. "
        f"Состояние: {car['condition']}. "
        f"Актуальная цена: {price} рублей.\n"
        f"{note}\n"
        "Помни контекст переписки."
    )


def get_seller_history(car_id, player_id):
    with connect() as con:
        rows = con.execute("""
            SELECT role, content FROM chat_messages
            WHERE car_id=? AND player_id=?
            ORDER BY id DESC LIMIT 30
        """, (car_id, player_id)).fetchall()

    return [
        {"role": row["role"], "content": row["content"]}
        for row in reversed(rows)
    ]


def save_seller_message(car_id, player_id, role, content):
    with connect() as con:
        con.execute("""
            INSERT INTO chat_messages(car_id, player_id, role, content)
            VALUES (?, ?, ?, ?)
        """, (car_id, player_id, role, content))


def format_seller_history(car_id, player_id):
    return [
        {
            "who": "seller" if item["role"] == "assistant" else "player",
            "text": item["content"],
        }
        for item in get_seller_history(car_id, player_id)
    ]


def negotiate_price(car, message, negotiation):
    current = int(car["price"])
    minimum = int(negotiation["min_price"])

    words = (
        "торг", "уступ", "скид", "дешев", "предлагаю",
        "заберу за", "готов дать", "могу дать", "моя цена",
    )

    if not any(word in message.lower() for word in words):
        return current, ""

    numbers = re.findall(r"\d[\d\s.,]{3,}", message)
    offer = None

    for raw in numbers:
        cleaned = re.sub(r"[^\d]", "", raw)
        if cleaned:
            candidate = int(cleaned)
            if candidate >= int(current * 0.5):
                offer = candidate
                break

    if offer is not None and offer < current:
        if offer >= minimum:
            new_price = offer
            note = f"Согласись на цену {new_price} рублей."
        else:
            new_price = max(minimum, int(current * 0.99))
            note = f"Предложение слишком низкое. Текущая цена {new_price} рублей."
    else:
        new_price = max(minimum, int(current * 0.985))
        note = f"Новая цена после небольшой уступки: {new_price} рублей."

    if new_price != current:
        with connect() as con:
            con.execute(
                "UPDATE cars SET price=? WHERE id=? AND status='market'",
                (new_price, car["id"]),
            )

    return new_price, note


# --------------------------------------------------
# ИИ-ПОКУПАТЕЛИ
# --------------------------------------------------

BUYERS = [
    ("Максим", "🧑", "Ты молодой покупатель. Считаешь деньги, активно торгуешься."),
    ("Олег", "👨‍💼", "Ты практичный покупатель. Ищешь надёжную машину для семьи."),
    ("Илья", "😎", "Ты любишь автомобили и задаёшь много вопросов о состоянии."),
    ("Антон", "🧔", "Ты осторожный покупатель. Подозреваешь скрытые дефекты и проверяешь детали."),
    ("Павел", "👨‍🔧", "Ты разбираешься в ремонте и внимательно оцениваешь пробег."),
]


def create_buyer_chats(listing_id, asking_price, market_price):
    # Сильно завышенные цены не привлекают покупателей.
    if asking_price > market_price * 1.25:
        return

    candidates = []
    for buyer in BUYERS:
        budget_factor = secrets.choice([0.88, 0.95, 1.0, 1.08, 1.15])
        budget = int(market_price * budget_factor)

        # Покупатель пишет только если цена укладывается в его бюджет
        # с небольшим запасом для торга.
        if asking_price <= budget * 1.08 and asking_price <= market_price * 1.20:
            candidates.append((buyer, budget))

    # При низкой цене интерес выше.
    if asking_price < market_price * 0.85:
        candidates = candidates[:3]
    else:
        candidates = candidates[:2]

    with connect() as con:
        for (name, avatar, personality), budget in candidates:
            con.execute("""
                INSERT INTO buyer_chats
                (listing_id, buyer_name, buyer_avatar, personality, buyer_budget)
                VALUES (?, ?, ?, ?, ?)
            """, (listing_id, name, avatar, personality, budget))


def get_listing(listing_id):
    with connect() as con:
        row = con.execute("""
            SELECT l.*, c.name, c.year, c.mileage, c.condition
            FROM car_listings l
            JOIN cars c ON c.id=l.car_id
            WHERE l.id=? AND l.status='active'
        """, (listing_id,)).fetchone()

    if not row:
        raise HTTPException(404, "Объявление больше не активно")
    return dict(row)


def get_buyer_chat(chat_id, player_id):
    with connect() as con:
        row = con.execute("""
            SELECT b.*, l.owner_id, l.asking_price, l.market_price,
                   l.car_id, c.name, c.year, c.mileage, c.condition
            FROM buyer_chats b
            JOIN car_listings l ON l.id=b.listing_id
            JOIN cars c ON c.id=l.car_id
            WHERE b.id=? AND l.owner_id=? AND l.status='active'
        """, (chat_id, player_id)).fetchone()

    if not row:
        raise HTTPException(404, "Чат или объявление не найдено")
    return dict(row)


def buyer_history(chat_id):
    with connect() as con:
        rows = con.execute("""
            SELECT role, content FROM buyer_messages
            WHERE chat_id=? ORDER BY id DESC LIMIT 30
        """, (chat_id,)).fetchall()

    return [
        {"role": row["role"], "content": row["content"]}
        for row in reversed(rows)
    ]


def save_buyer_message(chat_id, role, content):
    with connect() as con:
        con.execute("""
            INSERT INTO buyer_messages(chat_id, role, content)
            VALUES (?, ?, ?)
        """, (chat_id, role, content))


def buyer_prompt(chat, note=""):
    return (
        "Ты покупатель подержанного автомобиля в реалистичном симуляторе перекупа. "
        f"Тебя зовут {chat['buyer_name']}. "
        f"Твой характер: {chat['personality']} "
        "Общайся естественно, как живой человек в мессенджере. "
        "Задавай вопросы, торгуйся, можешь отказаться от покупки. "
        "Не говори, что ты ИИ. Не утверждай, что сделка завершена. "
        "Ты не можешь сам менять деньги или владение машиной. "
        f"Автомобиль: {chat['name']} {chat['year']}. "
        f"Пробег: {chat['mileage']} км. "
        f"Состояние: {chat['condition']}. "
        f"Цена продавца: {chat['asking_price']} рублей. "
        f"Твой максимальный бюджет: {chat['buyer_budget']} рублей. "
        f"Рыночная цена: {chat['market_price']} рублей. "
        f"{note}"
    )


# --------------------------------------------------
# TELEGRAM BOT
# --------------------------------------------------

@asynccontextmanager
async def lifespan(app):
    url = os.getenv("WEBAPP_URL", "").strip()
    bot = None
    task = None

    if BOT_TOKEN and url.startswith("https://"):
        bot = Bot(BOT_TOKEN)
        dp = Dispatcher()

        @dp.message(CommandStart())
        async def start(message: Message):
            name = message.from_user.first_name or "игрок"
            keyboard = InlineKeyboardMarkup(inline_keyboard=[[
                InlineKeyboardButton(
                    text="🚗 Играть",
                    web_app=WebAppInfo(url=url),
                )
            ]])

            await message.answer(
                f"👋 Привет, {name}!\n\n"
                "🚗 Добро пожаловать в ПЕРЕКУП!\n"
                "Покупай, ремонтируй и продавай автомобили.\n"
                "Общайся с продавцами и покупателями.\n\n"
                "Жми «Играть» 👇",
                reply_markup=keyboard,
            )

        task = asyncio.create_task(
            dp.start_polling(bot, handle_signals=False)
        )
        print("Telegram bot started")
    else:
        print("Telegram bot is not configured")

    try:
        yield
    finally:
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        if bot:
            await bot.session.close()


app = FastAPI(title="ПЕРЕКУП API", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")


@app.get("/")
def index():
    return FileResponse(BASE / "static" / "index.html")


# --------------------------------------------------
# МОДЕЛИ
# --------------------------------------------------

class CarAction(BaseModel):
    car_id: int = Field(gt=0)


class ChatRequest(BaseModel):
    car_id: int = Field(gt=0)
    message: str = Field(min_length=1, max_length=500)


class ListingCreate(BaseModel):
    car_id: int = Field(gt=0)
    asking_price: int = Field(gt=0, le=100000000)


class BuyerChatRequest(BaseModel):
    chat_id: int = Field(gt=0)
    message: str = Field(min_length=1, max_length=500)


class BuyerDealRequest(BaseModel):
    chat_id: int = Field(gt=0)
    price: int = Field(gt=0)


class WantedCreate(BaseModel):
    description: str = Field(min_length=3, max_length=300)
    budget: int = Field(gt=0, le=100000000)


# --------------------------------------------------
# СОСТОЯНИЕ ИГРЫ
# --------------------------------------------------

@app.get("/api/state")
def state(player_id: int = Depends(current_player)):
    with connect() as con:
        player = con.execute(
            "SELECT balance FROM players WHERE id=?",
            (player_id,),
        ).fetchone()

        market = con.execute("""
            SELECT * FROM cars WHERE status='market' ORDER BY price
        """).fetchall()

        garage = con.execute("""
            SELECT * FROM cars
            WHERE status='garage' AND owner_id=?
        """, (player_id,)).fetchall()

        listings = con.execute("""
            SELECT l.*, c.name, c.year, c.mileage, c.condition
            FROM car_listings l
            JOIN cars c ON c.id=l.car_id
            WHERE l.status='active'
            ORDER BY l.created_at DESC
        """).fetchall()

        my_listings = con.execute("""
            SELECT l.*, c.name, c.year, c.mileage, c.condition
            FROM car_listings l
            JOIN cars c ON c.id=l.car_id
            WHERE l.owner_id=? AND l.status='active'
            ORDER BY l.created_at DESC
        """, (player_id,)).fetchall()

        buyer_chats = con.execute("""
            SELECT b.id AS chat_id, b.buyer_name, b.buyer_avatar,
                   b.status, b.inspected, l.asking_price,
                   c.name, c.year
            FROM buyer_chats b
            JOIN car_listings l ON l.id=b.listing_id
            JOIN cars c ON c.id=l.car_id
            WHERE l.owner_id=? AND l.status='active'
            ORDER BY b.created_at DESC
        """, (player_id,)).fetchall()

        wanted = con.execute("""
            SELECT * FROM wanted_listings
            WHERE status='active'
            ORDER BY created_at DESC
        """).fetchall()

    return {
        "balance": player["balance"],
        "market": [dict(x) for x in market],
        "garage": [dict(x) for x in garage],
        "listings": [dict(x) for x in listings],
        "my_listings": [dict(x) for x in my_listings],
        "buyer_chats": [dict(x) for x in buyer_chats],
        "wanted": [dict(x) for x in wanted],
    }


# --------------------------------------------------
# ЧАТ С ПРОДАВЦОМ NPC
# --------------------------------------------------

@app.post("/api/chat/open")
async def open_chat(action: CarAction, player_id: int = Depends(current_player)):
    car = get_car(action.car_id)
    negotiation = ensure_negotiation(car)
    seller = get_seller(car["id"])
    history = get_seller_history(car["id"], player_id)

    if not history:
        prompt = get_system_prompt(
            car, seller, car["price"],
            "Покупатель только открыл диалог. Поздоровайся и предложи обсудить автомобиль.",
        )
        greeting = await asyncio.to_thread(
            get_groq_reply,
            [
                {"role": "system", "content": prompt},
                {"role": "user", "content": "Здравствуйте! Расскажите об автомобиле."},
            ],
        )
        save_seller_message(car["id"], player_id, "assistant", greeting)
        history = get_seller_history(car["id"], player_id)

    return {
        "seller_name": seller["name"],
        "seller_avatar": seller["avatar"],
        "price": car["price"],
        "inspected": bool(negotiation["inspected"]),
        "history": [
            {
                "who": "seller" if x["role"] == "assistant" else "player",
                "text": x["content"],
            }
            for x in history
        ],
    }


@app.post("/api/chat")
async def chat(action: ChatRequest, player_id: int = Depends(current_player)):
    message = action.message.strip()
    car = get_car(action.car_id)
    negotiation = ensure_negotiation(car)
    seller = get_seller(car["id"])

    new_price, note = negotiate_price(car, message, negotiation)
    save_seller_message(car["id"], player_id, "user", message)

    history = get_seller_history(car["id"], player_id)
    messages = [
        {
            "role": "system",
            "content": get_system_prompt(car, seller, new_price, note),
        }
    ] + history[-20:]

    reply = await asyncio.to_thread(get_groq_reply, messages)
    save_seller_message(car["id"], player_id, "assistant", reply)

    return {
        "reply": reply,
        "price": new_price,
        "history": format_seller_history(car["id"], player_id),
    }


@app.post("/api/inspect")
def inspect(action: CarAction, player_id: int = Depends(current_player)):
    car = get_car(action.car_id)
    ensure_negotiation(car)

    with connect() as con:
        con.execute("""
            UPDATE car_negotiations SET inspected=1 WHERE car_id=?
        """, (action.car_id,))

    return {"ok": True}


@app.post("/api/buy")
def buy(action: CarAction, player_id: int = Depends(current_player)):
    with connect() as con:
        con.execute("BEGIN IMMEDIATE")

        car = con.execute("""
            SELECT * FROM cars WHERE id=? AND status='market'
        """, (action.car_id,)).fetchone()

        if not car:
            raise HTTPException(404, "Автомобиль уже недоступен")

        negotiation = con.execute("""
            SELECT inspected FROM car_negotiations WHERE car_id=?
        """, (action.car_id,)).fetchone()

        if not negotiation or not negotiation["inspected"]:
            raise HTTPException(400, "Сначала осмотрите автомобиль")

        player = con.execute(
            "SELECT balance FROM players WHERE id=?",
            (player_id,),
        ).fetchone()

        if player["balance"] < car["price"]:
            raise HTTPException(400, "Недостаточно средств")

        con.execute(
            "UPDATE players SET balance=balance-? WHERE id=?",
            (car["price"], player_id),
        )
        con.execute("""
            UPDATE cars SET owner_id=?, status='garage' WHERE id=?
        """, (player_id, action.car_id))
        con.commit()

    return {"ok": True}


# --------------------------------------------------
# ПУБЛИКАЦИЯ ОБЪЯВЛЕНИЯ О ПРОДАЖЕ
# --------------------------------------------------

@app.post("/api/listings/create")
def create_listing(
    action: ListingCreate,
    player_id: int = Depends(current_player),
):
    with connect() as con:
        con.execute("BEGIN IMMEDIATE")

        car = con.execute("""
            SELECT * FROM cars
            WHERE id=? AND owner_id=? AND status='garage'
        """, (action.car_id, player_id)).fetchone()

        if not car:
            raise HTTPException(404, "Машина не найдена в твоём гараже")

        active = con.execute("""
            SELECT id FROM car_listings
            WHERE car_id=? AND status='active'
        """, (action.car_id,)).fetchone()

        if active:
            raise HTTPException(400, "Эта машина уже выставлена на продажу")

        cursor = con.execute("""
            INSERT INTO car_listings
            (car_id, owner_id, asking_price, market_price)
            VALUES (?, ?, ?, ?)
        """, (
            action.car_id,
            player_id,
            action.asking_price,
            car["price"],
        ))

        listing_id = cursor.lastrowid
        con.commit()

    create_buyer_chats(
        listing_id,
        action.asking_price,
        car["price"],
    )

    return {"ok": True, "listing_id": listing_id}


@app.post("/api/listings/cancel")
def cancel_listing(
    action: ListingCreate,
    player_id: int = Depends(current_player),
):
    with connect() as con:
        row = con.execute("""
            SELECT id FROM car_listings
            WHERE car_id=? AND owner_id=? AND status='active'
        """, (action.car_id, player_id)).fetchone()

        if not row:
            raise HTTPException(404, "Активное объявление не найдено")

        con.execute(
            "UPDATE car_listings SET status='cancelled' WHERE id=?",
            (row["id"],),
        )

    return {"ok": True}


# --------------------------------------------------
# ЧАТ С ИИ-ПОКУПАТЕЛЕМ
# --------------------------------------------------

@app.post("/api/buyer/open")
async def buyer_open(
    action: BuyerChatRequest,
    player_id: int = Depends(current_player),
):
    chat = get_buyer_chat(action.chat_id, player_id)
    history = buyer_history(action.chat_id)

    if not history:
        greeting = await asyncio.to_thread(
            get_groq_reply,
            [
                {"role": "system", "content": buyer_prompt(chat)},
                {
                    "role": "user",
                    "content": "Ты увидел объявление автомобиля. Напиши владельцу первым.",
                },
            ],
        )
        save_buyer_message(action.chat_id, "assistant", greeting)
        history = buyer_history(action.chat_id)

    return {
        "chat_id": action.chat_id,
        "buyer_name": chat["buyer_name"],
        "buyer_avatar": chat["buyer_avatar"],
        "asking_price": chat["asking_price"],
        "budget": chat["buyer_budget"],
        "inspected": bool(chat["inspected"]),
        "history": [
            {
                "who": "buyer" if x["role"] == "assistant" else "player",
                "text": x["content"],
            }
            for x in history
        ],
    }


@app.post("/api/buyer/chat")
async def buyer_chat(
    action: BuyerChatRequest,
    player_id: int = Depends(current_player),
):
    chat = get_buyer_chat(action.chat_id, player_id)
    message = action.message.strip()

    save_buyer_message(action.chat_id, "user", message)
    history = buyer_history(action.chat_id)

    reply = await asyncio.to_thread(
        get_groq_reply,
        [{"role": "system", "content": buyer_prompt(chat)}] + history[-20:],
    )

    save_buyer_message(action.chat_id, "assistant", reply)

    return {
        "reply": reply,
        "history": [
            {
                "who": "buyer" if x["role"] == "assistant" else "player",
                "text": x["content"],
            }
            for x in buyer_history(action.chat_id)
        ],
    }


@app.post("/api/buyer/inspect")
def buyer_inspect(
    action: BuyerChatRequest,
    player_id: int = Depends(current_player),
):
    get_buyer_chat(action.chat_id, player_id)

    with connect() as con:
        con.execute(
            "UPDATE buyer_chats SET inspected=1 WHERE id=?",
            (action.chat_id,),
        )

    return {"ok": True}


@app.post("/api/buyer/deal")
def buyer_deal(
    action: BuyerDealRequest,
    player_id: int = Depends(current_player),
):
    with connect() as con:
        con.execute("BEGIN IMMEDIATE")

        chat = con.execute("""
            SELECT b.*, l.car_id, l.owner_id, l.asking_price, l.status AS listing_status
            FROM buyer_chats b
            JOIN car_listings l ON l.id=b.listing_id
            WHERE b.id=? AND l.owner_id=?
        """, (action.chat_id, player_id)).fetchone()

        if not chat or chat["listing_status"] != "active":
            raise HTTPException(404, "Объявление уже недоступно")

        if chat["status"] != "active":
            raise HTTPException(400, "Этот покупатель больше не ведёт переговоры")

        if not chat["inspected"]:
            raise HTTPException(400, "Покупатель ещё не осмотрел автомобиль")

        if action.price > chat["buyer_budget"]:
            raise HTTPException(400, "Цена выше бюджета покупателя")

        if action.price <= 0:
            raise HTTPException(400, "Некорректная цена")

        car = con.execute("""
            SELECT * FROM cars
            WHERE id=? AND owner_id=? AND status='garage'
        """, (chat["car_id"], player_id)).fetchone()

        if not car:
            raise HTTPException(404, "Автомобиль больше не принадлежит тебе")

        con.execute(
            "UPDATE players SET balance=balance+? WHERE id=?",
            (action.price, player_id),
        )

        con.execute("""
            UPDATE cars SET owner_id=0, status='sold'
            WHERE id=?
        """, (chat["car_id"],))

        con.execute("""
            UPDATE car_listings SET status='sold' WHERE id=(
                SELECT listing_id FROM buyer_chats WHERE id=?
            )
        """, (action.chat_id,))

        con.execute(
            "UPDATE buyer_chats SET status='completed' WHERE id=?",
            (action.chat_id,),
        )

        con.commit()

    return {"ok": True, "payout": action.price}


# --------------------------------------------------
# ОБЪЯВЛЕНИЯ «ПОКУПАЮ»
# --------------------------------------------------

@app.post("/api/wanted/create")
def wanted_create(
    action: WantedCreate,
    player_id: int = Depends(current_player),
):
    with connect() as con:
        con.execute("""
            INSERT INTO wanted_listings(owner_id, description, budget)
            VALUES (?, ?, ?)
        """, (player_id, action.description.strip(), action.budget))

    return {"ok": True}


# Старую мгновенную продажу отключаем:
# теперь машина продаётся через объявление и подтверждение сделки.
@app.post("/api/sell")
def sell_disabled():
    raise HTTPException(
        400,
        "Быстрая продажа отключена. Выставь автомобиль на доску объявлений.",
    )
