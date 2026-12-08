
import asyncio
import os
import sqlite3
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from aiogram import Bot, Dispatcher
from aiogram.filters import CommandStart
from aiogram.types import Message, InlineKeyboardMarkup, InlineKeyboardButton, WebAppInfo

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field


BASE = Path(__file__).resolve().parent
DB = BASE / "game.db"


def connect():
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    return con


def init_db():
    with connect() as con:
        con.execute(
            "CREATE TABLE IF NOT EXISTS players "
            "(id INTEGER PRIMARY KEY, balance INTEGER NOT NULL)"
        )
        con.execute(
            "CREATE TABLE IF NOT EXISTS cars "
            "(id INTEGER PRIMARY KEY AUTOINCREMENT, "
            "name TEXT NOT NULL, year INTEGER NOT NULL, "
            "mileage INTEGER NOT NULL, price INTEGER NOT NULL, "
            "condition TEXT NOT NULL, owner_id INTEGER NOT NULL, "
            "status TEXT NOT NULL DEFAULT 'market')"
        )
        con.execute("INSERT OR IGNORE INTO players(id,balance) VALUES(1,500000)")

        count = con.execute("SELECT COUNT(*) FROM cars").fetchone()[0]
        if count == 0:
            con.executemany(
                "INSERT INTO cars(name,year,mileage,price,condition,owner_id,status) "
                "VALUES(?,?,?,?,?,?,?)",
                [
                    ("LADA Granta", 2014, 186000, 245000, "Требует внимания", 0, "market"),
                    ("Ford Focus", 2012, 210000, 390000, "Среднее", 0, "market"),
                    ("Kia Rio", 2017, 132000, 890000, "Хорошее", 0, "market"),
                    ("Toyota Camry", 2019, 98000, 2150000, "Хорошее", 0, "market"),
                ],
            )


init_db()


@asynccontextmanager
async def lifespan(app: FastAPI):
    token = os.getenv("BOT_TOKEN")
    url = os.getenv("WEBAPP_URL")

    bot = None
    bot_task = None

    if token and url and url.startswith("https://"):
        bot = Bot(token=token)
        dp = Dispatcher()

        @dp.message(CommandStart())
        async def start(message: Message):
            name = message.from_user.first_name or "игрок"

            keyboard = InlineKeyboardMarkup(inline_keyboard=[
                [
                    InlineKeyboardButton(
                        text="🚗 Играть",
                        web_app=WebAppInfo(url=url)
                    )
                ]
            ])

            welcome_text = (
                f"👋 Привет, {name}!\n\n"
                "🚗 **ПЕРЕКУП** — начни свой путь в мире автомобильного бизнеса!\n\n"
                "💰 Покупай и продавай автомобили.\n"
                "🔧 Ремонтируй машины и меняй запчасти.\n"
                "🔍 Ищи скрытые неисправности и выгодные предложения.\n"
                "🤝 Торгуйся с продавцами и покупателями.\n"
                "🏙 Путешествуй между городами.\n"
                "🧠 Общайся с NPC и другими игроками.\n"
                "🏆 Стань лучшим перекупом!\n\n"
                "Ну что, готов начать свою историю?\n"
                "Жми «Играть» 👇"
            )

            await message.answer(
                welcome_text,
                reply_markup=keyboard,
                parse_mode="Markdown"
            )

        bot_task = asyncio.create_task(
            dp.start_polling(bot, handle_signals=False)
        )
        print("Telegram-бот запускается")

    else:
        print("BOT_TOKEN или WEBAPP_URL не настроены. Бот не запущен.")

    try:
        yield
    finally:
        if bot_task:
            bot_task.cancel()
            with suppress(asyncio.CancelledError):
                await bot_task

        if bot:
            await bot.session.close()


app = FastAPI(title="ПЕРЕКУП API", lifespan=lifespan)

app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")


@app.get("/")
def index():
    return FileResponse(BASE / "static" / "index.html")


@app.get("/api/state")
def state():
    with connect() as con:
        player = con.execute("SELECT balance FROM players WHERE id=1").fetchone()
        market = con.execute(
            "SELECT * FROM cars WHERE status='market' ORDER BY price"
        ).fetchall()
        garage = con.execute(
            "SELECT * FROM cars WHERE status='garage' AND owner_id=1"
        ).fetchall()

    return {
        "balance": player["balance"],
        "market": [dict(x) for x in market],
        "garage": [dict(x) for x in garage]
    }


class CarAction(BaseModel):
    car_id: int = Field(gt=0)


@app.post("/api/buy")
def buy(action: CarAction):
    with connect() as con:
        con.execute("BEGIN IMMEDIATE")

        car = con.execute(
            "SELECT * FROM cars WHERE id=? AND status='market'",
            (action.car_id,)
        ).fetchone()

        if not car:
            raise HTTPException(404, "Автомобиль уже недоступен")

        player = con.execute(
            "SELECT balance FROM players WHERE id=1"
        ).fetchone()

        if player["balance"] < car["price"]:
            raise HTTPException(400, "Недостаточно средств")

        con.execute(
            "UPDATE players SET balance=balance-? WHERE id=1",
            (car["price"],)
        )
        con.execute(
            "UPDATE cars SET owner_id=1,status='garage' WHERE id=?",
            (action.car_id,)
        )
        con.commit()

    return {"ok": True}


@app.post("/api/sell")
def sell(action: CarAction):
    with connect() as con:
        con.execute("BEGIN IMMEDIATE")

        car = con.execute(
            "SELECT * FROM cars WHERE id=? AND status='garage' AND owner_id=1",
            (action.car_id,)
        ).fetchone()

        if not car:
            raise HTTPException(404, "Автомобиль не найден в гараже")

        payout = int(car["price"] * 0.95)

        con.execute(
            "UPDATE players SET balance=balance+? WHERE id=1",
            (payout,)
        )
        con.execute(
            "UPDATE cars SET owner_id=0,status='market' WHERE id=?",
            (action.car_id,)
        )
        con.commit()

    return {"ok": True, "payout": payout}
