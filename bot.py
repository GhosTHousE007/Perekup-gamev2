
import asyncio
import os

from aiogram import Bot, Dispatcher, F
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    Message,
    CallbackQuery,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    WebAppInfo
)
from dotenv import load_dotenv

load_dotenv()

CHANNEL_ID = os.getenv("CHANNEL_ID", "@perekupappgame")
GAME_BOT_URL = "https://t.me/perekupcargamebot?startapp"

drafts = {}


def get_admin_id():
    value = os.getenv("ADMIN_ID", "").strip()
    try:
        return int(value)
    except (ValueError, TypeError):
        return None


def is_admin(user_id):
    admin_id = get_admin_id()
    return admin_id is not None and user_id == admin_id


def publish_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [
            InlineKeyboardButton(
                text="🚘 ИГРАТЬ",
                url=GAME_BOT_URL
            )
        ]
    ])


def preview_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [
            InlineKeyboardButton(
                text="✅ Опубликовать",
                callback_data="post_publish"
            )
        ],
        [
            InlineKeyboardButton(
                text="❌ Отмена",
                callback_data="post_cancel"
            )
        ]
    ])


async def main():
    token = os.getenv("BOT_TOKEN")
    url = os.getenv("WEBAPP_URL")

    if not token:
        raise RuntimeError("Укажи BOT_TOKEN в настройках")

    if not url or not url.startswith("https://"):
        raise RuntimeError("Укажи HTTPS-адрес в WEBAPP_URL")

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
            "🏆 Стань лучшим перекупом!\n\n"
            "Ну что, готов начать свою историю?\n"
            "Жми «Играть» 👇"
        )

        await message.answer(
            welcome_text,
            reply_markup=keyboard,
            parse_mode="Markdown"
        )

    @dp.message(Command("myid"))
    async def show_my_id(message: Message):
        await message.answer(
            f"Твой Telegram ID: {message.from_user.id}"
        )

    @dp.message(Command("post"))
    async def create_post(message: Message):
        if not is_admin(message.from_user.id):
            await message.answer("⛔ У тебя нет доступа к публикациям.")
            return

        drafts.pop(message.from_user.id, None)

        await message.answer(
            "📝 Создание публикации\n\n"
            "Отправь мне текст поста.\n"
            "Если хочешь добавить фотографию, отправь её с подписью.\n\n"
            "Для отмены введи /cancel"
        )

    @dp.message(Command("cancel"))
    async def cancel_post(message: Message):
        if not is_admin(message.from_user.id):
            return

        drafts.pop(message.from_user.id, None)
        await message.answer("❌ Создание публикации отменено.")

    @dp.message(F.photo | F.text)
    async def receive_post(message: Message):
        user_id = message.from_user.id

        if not is_admin(user_id):
            return

        if user_id not in drafts:
            return

        if message.photo:
            text = message.caption or ""
            photo_id = message.photo[-1].file_id
        else:
            text = message.text or ""
            photo_id = None

        if not text.strip():
            await message.answer(
                "Добавь текст публикации. "
                "Фотографию можно отправить вместе с подписью."
            )
            return

        if photo_id and len(text) > 1024:
            await message.answer(
                "Подпись к фотографии слишком длинная. "
                "Максимум 1024 символа."
            )
            return

        if not photo_id and len(text) > 4096:
            await message.answer(
                "Текст слишком длинный. Максимум 4096 символов."
            )
            return

        drafts[user_id] = {
            "text": text,
            "photo": photo_id
        }

        if photo_id:
            await message.answer_photo(
                photo=photo_id,
                caption=text,
                reply_markup=preview_keyboard()
            )
        else:
            await message.answer(
                text,
                reply_markup=preview_keyboard()
            )

    @dp.callback_query(F.data == "post_cancel")
    async def cancel_preview(callback: CallbackQuery):
        if not is_admin(callback.from_user.id):
            await callback.answer("Нет доступа", show_alert=True)
            return

        drafts.pop(callback.from_user.id, None)

        await callback.answer("Публикация отменена")

        try:
            await callback.message.edit_reply_markup(
                reply_markup=None
            )
        except Exception:
            pass

        await callback.message.answer(
            "❌ Публикация отменена."
        )

    @dp.callback_query(F.data == "post_publish")
    async def publish_post(callback: CallbackQuery):
        user_id = callback.from_user.id

        if not is_admin(user_id):
            await callback.answer("Нет доступа", show_alert=True)
            return

        draft = drafts.get(user_id)

        if not draft:
            await callback.answer(
                "Черновик не найден. Создай пост заново.",
                show_alert=True
            )
            return

        await callback.answer("Публикую...")

        try:
            if draft["photo"]:
                await bot.send_photo(
                    chat_id=CHANNEL_ID,
                    photo=draft["photo"],
                    caption=draft["text"],
                    reply_markup=publish_keyboard()
                )
            else:
                await bot.send_message(
                    chat_id=CHANNEL_ID,
                    text=draft["text"],
                    reply_markup=publish_keyboard()
                )

            drafts.pop(user_id, None)

            try:
                await callback.message.edit_reply_markup(
                    reply_markup=None
                )
            except Exception:
                pass

            await callback.message.answer(
                "✅ Пост успешно опубликован в канале!\n\n"
                "Кнопка «🚘 ИГРАТЬ» добавлена."
            )

        except Exception as error:
            print(f"[CHANNEL POST ERROR] {error}")

            await callback.message.answer(
                "❌ Не удалось опубликовать пост.\n\n"
                "Проверь, что бот добавлен администратором "
                "канала и имеет право публиковать сообщения."
            )

    await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
