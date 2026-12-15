import asyncio
import hashlib
import html
import os

from aiogram import Bot, Dispatcher, F
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    ChatMemberUpdated,
    Message,
    CallbackQuery,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    WebAppInfo,
    Update,
)


BOT_TOKEN = os.getenv("BOT_TOKEN", "").strip()
CHANNEL_ID = os.getenv("CHANNEL_ID", "@perekupappgame")
WEBAPP_URL = os.getenv(
    "WEBAPP_URL",
    "https://perekup-game.onrender.com"
).strip().rstrip("/")

# polling — бот сам опрашивает Telegram (как раньше).
# webhook — Telegram сам присылает сообщения на сервер.
# На бесплатном Render лучше webhook: он будит уснувший сервер.
BOT_MODE = os.getenv("BOT_MODE", "polling").strip().lower()

PLAY_URL = "https://t.me/perekupcargamebot?startapp"


def _parse_admin_id():
    try:
        value = int(os.getenv("ADMIN_ID", "0") or "0")
        return value if value > 0 else None
    except ValueError:
        return None


ADMIN_ID = _parse_admin_id()

# Секрет для webhook вычисляется из токена — отдельная переменная не нужна.
WEBHOOK_SECRET = (
    hashlib.sha256(f"webhook:{BOT_TOKEN}".encode()).hexdigest()[:48]
    if BOT_TOKEN else ""
)

_bot = None
_dp = None
_polling_task = None
_last_error = None

# Черновик поста: {"chat_id": ..., "message_id": ...} или {"waiting": True}
drafts = {}


def is_admin(user_id):
    return ADMIN_ID is not None and user_id == ADMIN_ID


def admin_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="🚀 Опубликовать", callback_data="post_publish")],
        [InlineKeyboardButton(text="❌ Отменить", callback_data="post_cancel")],
    ])


def play_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="🚘 ИГРАТЬ", url=PLAY_URL)]
    ])


def build_dispatcher(bot):
    dp = Dispatcher()

    @dp.message(CommandStart())
    async def start(message: Message):
        name = html.escape(message.from_user.first_name or "игрок")

        keyboard = InlineKeyboardMarkup(inline_keyboard=[
            [InlineKeyboardButton(text="🚘 Играть", web_app=WebAppInfo(url=WEBAPP_URL))]
        ])

        await message.answer(
            f"👋 Привет, {name}!\n\n"
            "🚗 <b>ПЕРЕКУП</b> — начни свой путь в автобизнесе!\n\n"
            "💰 Покупай машины у продавцов и перепродавай дороже.\n"
            "🔍 Осматривай авто — у многих есть скрытые неисправности.\n"
            "🤝 Торгуйся с ИИ-продавцами и ИИ-покупателями.\n"
            "📈 Получай опыт и расти в уровне.\n\n"
            "Жми «Играть» 👇",
            reply_markup=keyboard,
            parse_mode="HTML"
        )

    @dp.message(Command("myid"))
    async def my_id(message: Message):
        await message.answer(f"Твой Telegram ID: {message.from_user.id}")

    @dp.message(Command("post"))
    async def create_post(message: Message):
        if ADMIN_ID is None:
            await message.answer("⚠️ ADMIN_ID не задан в настройках Render.")
            return

        if not is_admin(message.from_user.id):
            await message.answer("⛔ Эта команда доступна только администратору.")
            return

        drafts[ADMIN_ID] = {"waiting": True}

        await message.answer(
            "📝 Отправь мне пост одним сообщением: текст, фото, видео "
            "или гифку с подписью. Форматирование сохранится.\n\n"
            "Для отмены отправь /cancel."
        )

    @dp.message(Command("cancel"))
    async def cancel_post(message: Message):
        if not is_admin(message.from_user.id):
            return

        drafts.pop(ADMIN_ID, None)
        await message.answer("❌ Создание поста отменено.")

    @dp.message(Command("tex"))
    async def tech_works(message: Message):
        # /tex — включить техработы у всех; ещё раз /tex — выключить.
        # После /tex можно написать текст для игроков: /tex Обновляем рынок, 10 минут
        if not is_admin(message.from_user.id):
            await message.answer("⛔ Эта команда доступна только администратору.")
            return
        from . import maintenance
        st = maintenance.state()
        if st["on"]:
            maintenance.set_manual(None)
            maintenance.skip_deploy()
            await message.answer("✅ Техработы выключены — игра снова открыта для всех.")
            return
        text = (message.text or "").split(maxsplit=1)
        note = text[1].strip()[:200] if len(text) > 1 else ""
        maintenance.set_manual(note)
        await message.answer(
            "🛠 Техработы включены у всех игроков."
            + (f"\n📝 Текст: {html.escape(note)}" if note else "")
            + "\n\nВыключить — снова /tex.\nЕсли выйдет обновление, игра у всех сама перезагрузится.",
            parse_mode="HTML",
        )

    @dp.message(F.chat.type == "private")
    async def receive_post(message: Message):
        if not is_admin(message.from_user.id):
            return

        draft = drafts.get(ADMIN_ID)

        if not draft or not draft.get("waiting"):
            return

        if message.text and message.text.startswith("/"):
            return

        if message.media_group_id:
            await message.answer(
                "Альбомы пока не поддерживаются. Отправь одно фото или видео."
            )
            return

        drafts[ADMIN_ID] = {
            "waiting": False,
            "chat_id": message.chat.id,
            "message_id": message.message_id,
        }

        await message.answer("👀 Так пост будет выглядеть в канале:")

        # Копия сохраняет форматирование, медиа и подпись.
        await bot.copy_message(
            chat_id=message.chat.id,
            from_chat_id=message.chat.id,
            message_id=message.message_id,
            reply_markup=play_keyboard()
        )

        await message.answer("Публикуем?", reply_markup=admin_keyboard())

    @dp.callback_query(F.data == "post_cancel")
    async def cancel_preview(callback: CallbackQuery):
        if not is_admin(callback.from_user.id):
            await callback.answer("Нет доступа", show_alert=True)
            return

        drafts.pop(ADMIN_ID, None)

        try:
            await callback.message.edit_reply_markup(reply_markup=None)
        except Exception:
            pass

        await callback.answer("Публикация отменена")
        await callback.message.answer("❌ Пост не опубликован.")

    @dp.callback_query(F.data == "post_publish")
    async def publish_post(callback: CallbackQuery):
        if not is_admin(callback.from_user.id):
            await callback.answer("Нет доступа", show_alert=True)
            return

        draft = drafts.get(ADMIN_ID)

        if not draft or draft.get("waiting"):
            await callback.answer("Сначала создай пост заново: /post", show_alert=True)
            return

        try:
            await bot.copy_message(
                chat_id=CHANNEL_ID,
                from_chat_id=draft["chat_id"],
                message_id=draft["message_id"],
                reply_markup=play_keyboard()
            )

            drafts.pop(ADMIN_ID, None)

            try:
                await callback.message.edit_reply_markup(reply_markup=None)
            except Exception:
                pass

            await callback.answer("Опубликовано!")
            await callback.message.answer(f"✅ Пост опубликован в канале {CHANNEL_ID}.")

        except Exception as error:
            print(f"[CHANNEL POST ERROR] {type(error).__name__}: {error}")
            await callback.answer(
                "Не удалось опубликовать. Проверь, что бот — админ канала.",
                show_alert=True
            )

    @dp.chat_member()
    async def channel_member(event: ChatMemberUpdated):
        # Уведомление админу о новом подписчике канала
        if ADMIN_ID is None or event.chat.type != "channel":
            return
        username = (event.chat.username or "").lower()
        if CHANNEL_ID.startswith("@") and username != CHANNEL_ID[1:].lower():
            return
        was_in = event.old_chat_member.status in ("member", "administrator", "creator")
        now_in = event.new_chat_member.status in ("member", "administrator", "creator")
        if was_in or not now_in:
            return
        user = event.new_chat_member.user
        name = html.escape(" ".join(x for x in (user.first_name, user.last_name) if x) or "Без имени")
        who = f'<a href="tg://user?id={user.id}">{name}</a>'
        if user.username:
            who += f" (@{html.escape(user.username)})"
        try:
            total = await bot.get_chat_member_count(event.chat.id)
            total_line = f"\n👥 Всего подписчиков: {total}"
        except Exception:
            total_line = ""
        try:
            await bot.send_message(
                ADMIN_ID,
                f"🎉 Новый подписчик в канале!\n\n👤 {who}{total_line}",
                parse_mode="HTML",
            )
        except Exception as error:
            print(f"[CHANNEL JOIN NOTIFY ERROR] {type(error).__name__}: {error}")

    return dp


def notify_admin_threadsafe(loop, text):
    """Сообщение админу из любого потока (например, из слежения за обновлениями)."""
    if _bot is None or ADMIN_ID is None or loop is None:
        return

    async def send():
        try:
            await _bot.send_message(ADMIN_ID, text, parse_mode="HTML")
        except Exception as error:
            print(f"[ADMIN NOTIFY ERROR] {type(error).__name__}: {error}")

    asyncio.run_coroutine_threadsafe(send(), loop)


def _on_polling_done(task):
    global _last_error

    if task.cancelled():
        return

    error = task.exception()

    if error:
        _last_error = f"{type(error).__name__}: {error}"
        print(f"[TELEGRAM BOT CRASHED] {_last_error}")
    else:
        print("[TELEGRAM BOT] polling завершён")


async def start_bot():
    global _bot, _dp, _polling_task

    if not BOT_TOKEN:
        print("[TELEGRAM BOT] BOT_TOKEN не задан — бот не запущен")
        return

    if ADMIN_ID is None:
        print("[TELEGRAM BOT] ADMIN_ID не задан — /post отключён, остальное работает")

    _bot = Bot(BOT_TOKEN)
    _dp = build_dispatcher(_bot)
    allowed = _dp.resolve_used_update_types()

    if BOT_MODE == "webhook":
        url = f"{WEBAPP_URL}/tg/webhook/{WEBHOOK_SECRET}"

        await _bot.set_webhook(
            url,
            secret_token=WEBHOOK_SECRET,
            allowed_updates=allowed,
        )

        print("[TELEGRAM BOT OK] webhook установлен")
        return

    # Polling не работает, пока установлен webhook.
    await _bot.delete_webhook(drop_pending_updates=False)

    _polling_task = asyncio.create_task(
        _dp.start_polling(
            _bot,
            allowed_updates=allowed,
            handle_signals=False,
            close_bot_session=False,
        )
    )
    _polling_task.add_done_callback(_on_polling_done)

    print("[TELEGRAM BOT OK] polling запущен")


async def stop_bot():
    global _polling_task

    if _polling_task:
        _polling_task.cancel()

        try:
            await _polling_task
        except (asyncio.CancelledError, Exception):
            pass

        _polling_task = None

    if _bot:
        await _bot.session.close()

    print("[TELEGRAM BOT STOPPED]")


async def process_webhook(path_secret, header_secret, data):
    if (
        not _bot
        or not _dp
        or BOT_MODE != "webhook"
        or path_secret != WEBHOOK_SECRET
        or header_secret != WEBHOOK_SECRET
    ):
        return False

    update = Update.model_validate(data, context={"bot": _bot})
    await _dp.feed_update(_bot, update)
    return True


def bot_status():
    if not BOT_TOKEN:
        return "нет BOT_TOKEN"

    if BOT_MODE == "webhook":
        return "webhook" if _bot else "не запущен"

    if _polling_task and not _polling_task.done():
        return "polling работает"

    return f"остановлен: {_last_error}" if _last_error else "не запущен"
