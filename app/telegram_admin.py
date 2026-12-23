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
    LinkPreviewOptions,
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
        payload = ((message.text or "").split(maxsplit=1) + [""])[1].strip()
        if payload:
            try:
                from . import main as M
                u = message.from_user
                await asyncio.to_thread(M.capture_start, u.id, payload,
                                        {"first_name": u.first_name, "last_name": u.last_name, "username": u.username})
            except Exception as error:
                print(f"[START PAYLOAD ERROR] {type(error).__name__}: {error}")

        keyboard = InlineKeyboardMarkup(inline_keyboard=[
            [InlineKeyboardButton(text="🚘 Играть", web_app=WebAppInfo(url=WEBAPP_URL))]
        ])

        lang = (message.from_user.language_code or "ru").lower()
        if not lang.startswith(("ru", "uk", "be", "kk")):
            keyboard = InlineKeyboardMarkup(inline_keyboard=[
                [InlineKeyboardButton(text="🚘 Play", web_app=WebAppInfo(url=WEBAPP_URL))]
            ])
            await message.answer(
                f"👋 Hi, {name}!\n\n"
                "🚗 <b>PEREKUP</b> — start your journey in the car business!\n\n"
                "💰 Buy cars from sellers and resell them for more.\n"
                "🔍 Inspect cars — many have hidden faults.\n"
                "🤝 Haggle with AI sellers and AI buyers.\n"
                "📈 Gain XP and level up.\n\n"
                "🇬🇧 English is in the game settings: ⚙️ → Language.\n\n"
                "Tap «Play» 👇",
                reply_markup=keyboard,
                parse_mode="HTML"
            )
            return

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

    # ---------------- АДМИН-КОМАНДЫ (только владелец игры, ADMIN_ID) ----------------
    def args_of(message):
        parts = (message.text or "").split(maxsplit=1)
        return parts[1].strip() if len(parts) > 1 else ""

    async def guard(message):
        if is_admin(message.from_user.id):
            return True
        await message.answer("⛔ Эта команда доступна только администратору.")
        return False

    def rub(v):
        from . import main as M
        return f"{M.money_text(int(v))} ₽"

    def who(r):
        nick = html.escape(r.get("nick") or "без ника")
        return f"<b>{nick}</b> <code>{r['id']}</code>"

    async def run(fn, *a):
        try:
            return await asyncio.to_thread(fn, *a)
        except Exception as error:
            print(f"[ADMIN CMD ERROR] {type(error).__name__}: {error}")
            return None, f"Ошибка: {type(error).__name__}: {error}"

    @dp.message(Command("admin"))
    async def admin_help(message: Message):
        if not await guard(message):
            return
        await message.answer(
            "🛠 <b>Админка ПЕРЕКУПа</b>\n\n"
            "/stats — статистика игры\n"
            "/player <code>ID или ник</code> — карточка игрока\n"
            "/give <code>ID|ник сумма [за что]</code> — выдать деньги (500к, 2.5м, 1млрд)\n"
            "/take <code>ID|ник сумма</code> — списать деньги\n"
            "/legend <code>ID|ник [ключ]</code> — подарить легенду (без ключа — случайную)\n"
            "/legends — ключи легенд\n"
            "/elcar <code>ID|ник [leak charge ground fuse nostart]</code> — машина с проблемами электрики\n"
            "/ban <code>ID|ник [причина]</code> · /unban <code>ID|ник</code>\n"
            "/msg <code>ID|ник текст</code> — уведомление игроку в игре\n"
            "/all <code>текст</code> — уведомление всем игрокам\n"
            "/src — рекламные ссылки: кто сколько привёл · /src <code>имя [цена]</code> — новая ссылка\n"
            "/refs <code>[с даты 24.12]</code> — топ пригласивших друзей\n"
            "/post — пост в канал · /tex — техработы",
            parse_mode="HTML")

    @dp.message(Command("stats"))
    async def admin_stats(message: Message):
        if not await guard(message):
            return
        from . import admin
        st = await run(admin.stats)
        if isinstance(st, tuple):
            await message.answer(st[1])
            return
        top = "\n".join(f"{i + 1}. {html.escape(t['nickname'] or str(t['id']))} — {rub(t['balance'])} · {t['level']} ур."
                        for i, t in enumerate(st["top"]))
        await message.answer(
            "📊 <b>Статистика</b>\n\n"
            f"👥 Игроков: <b>{st['players']}</b> (с ником {st['named']})\n"
            f"🆕 Новых за сутки: <b>{st['new_day']}</b>\n"
            f"🟢 Сейчас в игре: <b>{st['online']}</b>\n"
            f"📅 Заходили за сутки: <b>{st['active_day']}</b>\n"
            f"🚗 Покупок за сутки: <b>{st['buys_day']}</b> · продаж: <b>{st['sells_day']}</b>\n"
            f"💰 Денег у всех: <b>{rub(st['money'])}</b>\n"
            f"⛔ В бане: {st['banned']}\n\n"
            f"🏆 <b>Самые богатые</b>\n{top}",
            parse_mode="HTML")

    @dp.message(Command("player", "find"))
    async def admin_player(message: Message):
        if not await guard(message):
            return
        from . import admin
        q = args_of(message)
        r, err = await run(admin.player_info, q)
        if not r:
            await message.answer(f"⚠️ {err}")
            return
        seen = r["seen"].strftime("%d.%m %H:%M UTC") if r["seen"] else "—"
        await message.answer(
            f"👤 {who(r)}{' · 🟢 в игре' if r['online'] else ''}\n\n"
            f"⭐ Уровень: {r['level']}\n"
            f"💰 Баланс: <b>{rub(r['balance'])}</b>\n"
            + (f"🧾 Долг: {rub(r['debt'])}\n" if r["debt"] else "")
            + f"📍 Город: {html.escape(r['city'] or '—')} (родной: {html.escape(r['home'] or '—')})\n"
            f"🚗 В гараже: {r['garage']} (на продаже {r['listed']})\n"
            f"🤝 Продаж: {r['deals']} · прибыль {rub(r['profit'])}\n"
            f"🏛️ Музей: {r['museum']}/10\n"
            f"🕐 Был в игре: {seen}\n"
            + (f"⛔ <b>Забанен</b>{': ' + html.escape(r['banned']) if r['banned'] else ''}\n" if r["banned"] is not None else ""),
            parse_mode="HTML")

    async def money_cmd(message, sign):
        if not await guard(message):
            return
        from . import admin
        parts = args_of(message).split(maxsplit=2)
        amount = admin.parse_amount(parts[1]) if len(parts) > 1 else None
        if not parts or amount is None or amount == 0:
            await message.answer("Формат: /give <code>ID|ник сумма [за что]</code>\nНапример: /give 123456 500к за конкурс",
                                 parse_mode="HTML")
            return
        note = parts[2].strip()[:80] if len(parts) > 2 else None
        r, err = await run(admin.give_money, parts[0], sign * abs(amount), note)
        if not r:
            await message.answer(f"⚠️ {err}")
            return
        verb = "Выдал" if r["amount"] >= 0 else "Списал"
        await message.answer(f"✅ {verb} {rub(abs(r['amount']))} игроку {who(r)}\nБаланс теперь: <b>{rub(r['balance'])}</b>",
                             parse_mode="HTML")

    @dp.message(Command("give"))
    async def admin_give(message: Message):
        await money_cmd(message, 1)

    @dp.message(Command("take"))
    async def admin_take(message: Message):
        await money_cmd(message, -1)

    @dp.message(Command("legends"))
    async def admin_legends(message: Message):
        if not await guard(message):
            return
        from . import admin
        where = {"market": "рынок", "auction": "онлайн-торги"}
        lines = [f"<code>{k}</code> — {html.escape(n)} ({where.get(w, w)})" for k, n, w in admin.legends()]
        await message.answer("🏛️ <b>Легенды</b>\n\n" + "\n".join(lines) + "\n\nПодарить: /legend <code>ID|ник ключ</code>",
                             parse_mode="HTML")

    @dp.message(Command("legend"))
    async def admin_legend(message: Message):
        if not await guard(message):
            return
        from . import admin
        parts = args_of(message).split()
        if not parts:
            await message.answer("Формат: /legend <code>ID|ник [ключ]</code> · ключи: /legends", parse_mode="HTML")
            return
        r, err = await run(admin.give_legend, parts[0], parts[1] if len(parts) > 1 else None)
        if not r:
            await message.answer(f"⚠️ {err}")
            return
        await message.answer(f"🏛️ {who(r)} получил легенду «{html.escape(r['legend'])}» — она в гараже и в музее",
                             parse_mode="HTML")

    @dp.message(Command("elcar"))
    async def admin_elcar(message: Message):
        if not await guard(message):
            return
        from . import admin
        parts = args_of(message).split()
        if not parts:
            await message.answer("Формат: /elcar <code>ID|ник [leak charge ground fuse nostart]</code>\n"
                                 "Без ключей — leak + charge", parse_mode="HTML")
            return
        r, err = await run(admin.give_elec_car, parts[0], parts[1:])
        if not r:
            await message.answer(f"⚠️ {err}")
            return
        await message.answer(f"⚡ {who(r)}: BMW 525i в гараже ({html.escape(r['city'])}) — "
                             f"{html.escape(', '.join(r['defects']))}", parse_mode="HTML")

    @dp.message(Command("ban"))
    async def admin_ban(message: Message):
        if not await guard(message):
            return
        from . import admin
        parts = args_of(message).split(maxsplit=1)
        if not parts:
            await message.answer("Формат: /ban <code>ID|ник [причина]</code>", parse_mode="HTML")
            return
        r, err = await run(admin.set_ban, parts[0], (parts[1].strip()[:150] if len(parts) > 1 else ""))
        if not r:
            await message.answer(f"⚠️ {err}")
            return
        await message.answer(f"⛔ {who(r)} заблокирован. Снять — /unban {r['id']}", parse_mode="HTML")

    @dp.message(Command("unban"))
    async def admin_unban(message: Message):
        if not await guard(message):
            return
        from . import admin
        r, err = await run(admin.set_ban, args_of(message), None)
        if not r:
            await message.answer(f"⚠️ {err}")
            return
        await message.answer(f"✅ {who(r)} разблокирован", parse_mode="HTML")

    @dp.message(Command("msg"))
    async def admin_msg(message: Message):
        if not await guard(message):
            return
        from . import admin
        parts = args_of(message).split(maxsplit=1)
        if len(parts) < 2:
            await message.answer("Формат: /msg <code>ID|ник текст</code>", parse_mode="HTML")
            return
        r, err = await run(admin.notify, parts[0], parts[1].strip()[:300])
        if not r:
            await message.answer(f"⚠️ {err}")
            return
        await message.answer(f"✉️ Отправил {who(r)} уведомление в игре", parse_mode="HTML")

    @dp.message(Command("all"))
    async def admin_all(message: Message):
        if not await guard(message):
            return
        from . import admin
        text = args_of(message)[:300]
        if not text:
            await message.answer("Формат: /all <code>текст</code>", parse_mode="HTML")
            return
        n = await run(admin.notify_all, text)
        if isinstance(n, tuple):
            await message.answer(f"⚠️ {n[1]}")
            return
        await message.answer(f"📢 Уведомление получили {n} игроков")

    async def report_cmd(message, fn):
        if not await guard(message):
            return
        from . import admin
        text, err = await run(getattr(admin, fn), args_of(message))
        await message.answer(text or f"⚠️ {err}", parse_mode="HTML",
                             link_preview_options=LinkPreviewOptions(is_disabled=True))

    @dp.message(Command("src"))
    async def admin_sources(message: Message):
        await report_cmd(message, "sources_report")

    @dp.message(Command("refs"))
    async def admin_refs(message: Message):
        await report_cmd(message, "referrals_top")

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


def notify_user_threadsafe(loop, chat_id, text, play=True):
    """Сообщение игроку из любого потока (награда за друга и т. п.). Молча пропускаем, если бот не может писать."""
    if _bot is None or loop is None:
        return

    async def send():
        try:
            await _bot.send_message(chat_id, text, parse_mode="HTML", reply_markup=play_keyboard() if play else None)
        except Exception as error:
            print(f"[USER NOTIFY ERROR] {chat_id}: {type(error).__name__}: {error}")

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
    if ADMIN_ID is not None:
        # Меню команд видно только владельцу игры
        try:
            from aiogram.types import BotCommand, BotCommandScopeChat
            await _bot.set_my_commands([
                BotCommand(command="admin", description="Все админ-команды"),
                BotCommand(command="stats", description="Статистика игры"),
                BotCommand(command="player", description="Карточка игрока"),
                BotCommand(command="give", description="Выдать деньги"),
                BotCommand(command="take", description="Списать деньги"),
                BotCommand(command="legend", description="Подарить легенду"),
                BotCommand(command="ban", description="Забанить"),
                BotCommand(command="unban", description="Разбанить"),
                BotCommand(command="msg", description="Уведомление игроку"),
                BotCommand(command="all", description="Уведомление всем"),
                BotCommand(command="src", description="Реклама: кто сколько привёл"),
                BotCommand(command="refs", description="Топ пригласивших"),
                BotCommand(command="post", description="Пост в канал"),
                BotCommand(command="tex", description="Техработы вкл/выкл"),
            ], scope=BotCommandScopeChat(chat_id=ADMIN_ID))
        except Exception as error:
            print(f"[TELEGRAM BOT] меню админа не установлено: {type(error).__name__}: {error}")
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
