
import os

from aiogram import Bot, Dispatcher, F
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    Message,
    CallbackQuery,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    WebAppInfo,
)


BOT_TOKEN = os.getenv("BOT_TOKEN", "").strip()
ADMIN_ID = int(os.getenv("ADMIN_ID", "0") or "0")
CHANNEL_ID = os.getenv("CHANNEL_ID", "@perekupappgame")
WEBAPP_URL = os.getenv(
    "WEBAPP_URL",
    "https://perekup-game.onrender.com"
).strip()

PLAY_URL = "https://t.me/perekupcargamebot?startapp"

drafts = {}


def admin_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [
            InlineKeyboardButton(
                text="🚀 Опубликовать",
                callback_data="post_publish"
            )
        ],
        [
            InlineKeyboardButton(
                text="❌ Отменить",
                callback_data="post_cancel"
            )
        ]
    ])


def play_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [
            InlineKeyboardButton(
                text="🚘 ИГРАТЬ",
                url=PLAY_URL
            )
        ]
    ])


def create_dispatcher():
    if not BOT_TOKEN:
        raise RuntimeError("BOT_TOKEN не задан в Render")

    if ADMIN_ID <= 0:
        raise RuntimeError("ADMIN_ID не задан в Render")

    bot = Bot(BOT_TOKEN)
    dp = Dispatcher()

    @dp.message(CommandStart())
    async def start(message: Message):
        keyboard = InlineKeyboardMarkup(inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="🚘 Играть",
                    web_app=WebAppInfo(url=WEBAPP_URL)
                )
            ]
        ])

        await message.answer(
            "👋 Добро пожаловать в игру «ПЕРЕКУП»!\n\n"
            "Покупай автомобили, торгуйся, ремонтируй и продавай "
            "машины, чтобы построить свой автомобильный бизнес.\n\n"
            "Нажимай кнопку и начинай игру!",
            reply_markup=keyboard
        )

    @dp.message(Command("myid"))
    async def my_id(message: Message):
        await message.answer(
            f"Твой Telegram ID: {message.from_user.id}"
        )

    @dp.message(Command("post"))
    async def create_post(message: Message):
        if message.from_user.id != ADMIN_ID:
            await message.answer("⛔ Эта команда доступна только администратору.")
            return

        drafts[ADMIN_ID] = {"waiting": True}

        await message.answer(
            "📝 Отправь мне текст поста или фотографию с подписью.\n\n"
            "После этого я покажу предварительный просмотр.\n"
            "Для отмены отправь /cancel."
        )

    @dp.message(Command("cancel"))
    async def cancel_post(message: Message):
        if message.from_user.id != ADMIN_ID:
            return

        drafts.pop(ADMIN_ID, None)
        await message.answer("❌ Создание поста отменено.")

    @dp.message(F.photo | (F.text & ~F.text.startswith("/")))
    async def receive_post(message: Message):
        if message.from_user.id != ADMIN_ID:
            return

        draft = drafts.get(ADMIN_ID)

        if not draft or not draft.get("waiting"):
            return

        if message.photo:
            photo_id = message.photo[-1].file_id
            caption = (message.caption or "").strip()

            drafts[ADMIN_ID] = {
                "waiting": False,
                "photo": photo_id,
                "text": caption
            }

            await message.answer_photo(
                photo=photo_id,
                caption=caption or None,
                reply_markup=admin_keyboard()
            )

        elif message.text:
            text = message.text.strip()

            if not text:
                await message.answer("Пост пустой. Отправь текст или фотографию.")
                return

            drafts[ADMIN_ID] = {
                "waiting": False,
                "photo": None,
                "text": text
            }

            await message.answer(
                "👀 Предварительный просмотр:\n\n" + text,
                reply_markup=admin_keyboard()
            )

    @dp.callback_query(F.data == "post_cancel")
    async def cancel_preview(callback: CallbackQuery):
        if callback.from_user.id != ADMIN_ID:
            await callback.answer("Нет доступа", show_alert=True)
            return

        drafts.pop(ADMIN_ID, None)

        try:
            await callback.message.edit_reply_markup(
                reply_markup=None
            )
        except Exception:
            pass

        await callback.answer("Публикация отменена")
        await callback.message.answer("❌ Пост не опубликован.")

    @dp.callback_query(F.data == "post_publish")
    async def publish_post(callback: CallbackQuery):
        if callback.from_user.id != ADMIN_ID:
            await callback.answer("Нет доступа", show_alert=True)
            return

        draft = drafts.get(ADMIN_ID)

        if not draft or draft.get("waiting"):
            await callback.answer(
                "Сначала создай пост заново.",
                show_alert=True
            )
            return

        try:
            if draft.get("photo"):
                await bot.send_photo(
                    chat_id=CHANNEL_ID,
                    photo=draft["photo"],
                    caption=draft.get("text") or None,
                    reply_markup=play_keyboard()
                )
            else:
                await bot.send_message(
                    chat_id=CHANNEL_ID,
                    text=draft["text"],
                    reply_markup=play_keyboard()
                )

            drafts.pop(ADMIN_ID, None)

            try:
                await callback.message.edit_reply_markup(
                    reply_markup=None
                )
            except Exception:
                pass

            await callback.answer("Опубликовано!")
            await callback.message.answer(
                "✅ Пост опубликован в канале @perekupappgame."
            )

        except Exception as error:
            print(
                f"[CHANNEL POST ERROR] "
                f"{type(error).__name__}: {error}"
            )

            await callback.answer(
                "Не удалось опубликовать. Проверь права бота в канале.",
                show_alert=True
            )

    return bot, dp
