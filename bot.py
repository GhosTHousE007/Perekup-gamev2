
import asyncio
import os

from aiogram import Bot, Dispatcher
from aiogram.filters import CommandStart
from aiogram.types import (
    Message,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    WebAppInfo
)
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

    await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
