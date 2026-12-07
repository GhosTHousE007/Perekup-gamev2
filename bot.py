import asyncio, os
from aiogram import Bot, Dispatcher
from aiogram.filters import CommandStart
from aiogram.types import Message, InlineKeyboardMarkup, InlineKeyboardButton, WebAppInfo
from dotenv import load_dotenv

load_dotenv()

async def main():
    token = os.getenv("BOT_TOKEN")
    url = os.getenv("WEBAPP_URL")
    if not token:
        raise RuntimeError("Укажи BOT_TOKEN в .env")
    if not url or not url.startswith("https://"):
        raise RuntimeError("Укажи публичный HTTPS-адрес в WEBAPP_URL")
    bot = Bot(token)
    dp = Dispatcher()

    @dp.message(CommandStart())
    async def start(message: Message):
        keyboard = InlineKeyboardMarkup(inline_keyboard=[[
            InlineKeyboardButton(text="🚗 Открыть ПЕРЕКУП", web_app=WebAppInfo(url=url))
        ]])
        await message.answer(
            "Добро пожаловать в «ПЕРЕКУП»! Покупай автомобили и развивай свой автопарк.",
            reply_markup=keyboard
        )
    await dp.start_polling(bot)

if __name__ == "__main__":
    asyncio.run(main())
