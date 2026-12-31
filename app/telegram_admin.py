import asyncio
import hashlib
import hmac
import html
import os
import re
from datetime import timedelta

from aiogram import Bot, Dispatcher, F
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    ChatBoostUpdated,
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
MP_URL = "https://t.me/perekupcargamebot?startapp=mp"      # сразу открывает онлайн-торги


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

# Черновик поста: {"chat_id": ..., "message_id": ..., "html": текст с тегами или None, "media": есть ли фото} или {"waiting": True}
drafts = {}

MSK = timedelta(hours=3)

def _boost_link():
    return f"https://t.me/boost/{CHANNEL_ID.lstrip('@')}"


def _boost_text(row, new):
    if row["used"]:
        return "⚡ Ты уже получил промокод за голос и активировал его. Спасибо, что поддерживаешь канал!"
    amount = f"{int(row['amount']):,}".replace(",", " ")
    return (("⚡ <b>Спасибо за голос за наш канал!</b>" if new else "⚡ <b>Твой промокод за голос</b>")
            + f"\n\nЛичный промокод на <b>{amount} ₽</b>:\n<code>{html.escape(row['code'])}</code>\n\n"
              "Нажми на код, чтобы скопировать, и введи его в игре: телефон → «Промокод».")


# Команда (/team): кроме владельца, им тоже приходят уведомления о рефералах и подписках.
# Список хранится в базе (notify_team), здесь — копия, чтобы не ходить в базу на каждое уведомление.
TEAM_IDS = set()

TEAM_NOTE = ("✅ Ты в команде игры <b>ПЕРЕКУП</b>. Сюда будут приходить уведомления: кто пришёл по реферальной "
             "ссылке, кому начислили за друга, кто подписался на канал, Instagram, TikTok и YouTube.")


def is_admin(user_id):
    return ADMIN_ID is not None and user_id == ADMIN_ID


def admin_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="🚀 Опубликовать", callback_data="post_publish")],
        [InlineKeyboardButton(text="❌ Отменить", callback_data="post_cancel")],
    ])


def play_keyboard():
    """Зелёная кнопка «Играть» под постом."""
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="🚘 Играть", url=PLAY_URL, style="success")]
    ])


# Пост с разметкой прямо в тексте: <b>жирный</b>, <blockquote>цитата</blockquote>. Удобно вставить готовый текст с телефона.
_TAGS = re.compile(r"</?(b|strong|i|em|u|s|code|pre|a|blockquote|tg-spoiler|tg-emoji)(\s[^>]*)?>", re.I)


def post_markup(message):
    """Текст поста, если в нём теги, иначе None — тогда пост копируется как есть, со своим форматированием."""
    text = message.text or message.caption or ""
    return text if _TAGS.search(text) else None


async def send_post(bot, chat_id, draft):
    """Предпросмотр и публикация — одинаково."""
    markup = draft.get("html")
    if markup and not draft.get("media"):
        return await bot.send_message(chat_id, markup, parse_mode="HTML", reply_markup=play_keyboard(),
                                      link_preview_options=LinkPreviewOptions(is_disabled=True))
    extra = {"caption": markup, "parse_mode": "HTML"} if markup else {}
    # копия сохраняет форматирование, медиа и подпись
    return await bot.copy_message(chat_id=chat_id, from_chat_id=draft["chat_id"], message_id=draft["message_id"],
                                  reply_markup=play_keyboard(), **extra)


def build_dispatcher(bot):
    dp = Dispatcher()

    async def send_boost_code(message):
        """/boost: забрать код, если бот не смог написать сам (человек ещё не нажимал «Запустить»)."""
        from . import admin
        uid = message.from_user.id
        try:
            boosts = (await bot.get_user_chat_boosts(CHANNEL_ID, uid)).boosts
        except Exception as error:
            print(f"[BOOST CHECK ERROR] {type(error).__name__}: {error}")
            await message.answer("⚠️ Не получилось проверить голос. Попробуй ещё раз через минуту.")
            return
        if not any(b.source.source == "premium" for b in boosts):
            await message.answer(
                "⚡ Проголосуй за наш канал и получи личный промокод на <b>500 000 ₽</b>.\n\n"
                "Голосовать могут пользователи с Telegram Premium. После голоса код придёт сюда сам, "
                "а если не пришёл — отправь /boost.",
                parse_mode="HTML",
                reply_markup=InlineKeyboardMarkup(inline_keyboard=[
                    [InlineKeyboardButton(text="⚡ Проголосовать", url=_boost_link())]]))
            return
        row, new = await asyncio.to_thread(admin.boost_code, uid)
        await message.answer(_boost_text(row, new), parse_mode="HTML", reply_markup=play_keyboard())

    @dp.message(Command("boost"))
    async def my_boost(message: Message):
        await send_boost_code(message)

    @dp.chat_boost()
    async def channel_boost(event: ChatBoostUpdated):
        # Голос за канал → личный промокод в личку. Бусты от розыгрышей и подарков каналу не считаем.
        username = (event.chat.username or "").lower()
        if CHANNEL_ID.startswith("@") and username != CHANNEL_ID[1:].lower():
            return
        source = event.boost.source
        if source.source != "premium":
            return
        from . import admin
        user = source.user
        row, new = await asyncio.to_thread(admin.boost_code, user.id)
        if not new:
            return
        try:
            await bot.send_message(user.id, _boost_text(row, True), parse_mode="HTML", reply_markup=play_keyboard())
            state = "промокод отправлен в личку"
        except Exception as error:
            print(f"[BOOST DM ERROR] {type(error).__name__}: {error}")
            state = "бот не может ему написать: пусть отправит боту /boost"
        if ADMIN_ID is not None:
            name = html.escape(" ".join(x for x in (user.first_name, user.last_name) if x) or "Без имени")
            who_ = f'<a href="tg://user?id={user.id}">{name}</a>' + (f" (@{html.escape(user.username)})" if user.username else "")
            try:
                await bot.send_message(ADMIN_ID, f"⚡ <b>Голос за канал</b>\n\n👤 {who_}\n🎟️ 500 000 ₽ — {state}", parse_mode="HTML")
            except Exception as error:
                print(f"[BOOST ADMIN NOTIFY ERROR] {type(error).__name__}: {error}")

    @dp.message(CommandStart())
    async def start(message: Message):
        name = html.escape(message.from_user.first_name or "игрок")
        payload = ((message.text or "").split(maxsplit=1) + [""])[1].strip()
        try:                                  # раз написал сам — боту снова можно слать ему напоминания
            from . import torgi
            await asyncio.to_thread(torgi.bot_alive, message.from_user.id)
        except Exception as error:
            print(f"[BOT ALIVE ERROR] {type(error).__name__}: {error}")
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

        if payload == "boost":
            await send_boost_code(message)
            return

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
            if message.from_user.id in TEAM_IDS:
                await message.answer(TEAM_NOTE, parse_mode="HTML")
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
        if message.from_user.id in TEAM_IDS:
            await message.answer(TEAM_NOTE, parse_mode="HTML")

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
            "Можно и тегами: <b>жирный</b>, <blockquote>цитата</blockquote>.\n\n"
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
        lost = "\n\n⚠️ База данных сейчас не отвечает: если сервер перезапустится, переключить придётся ещё раз."
        if st["on"]:
            saved = await asyncio.to_thread(maintenance.set_manual, None)
            await asyncio.to_thread(maintenance.skip_deploy)
            await message.answer("✅ Техработы выключены — игра снова открыта для всех." + ("" if saved else lost))
            return
        text = (message.text or "").split(maxsplit=1)
        note = text[1].strip()[:200] if len(text) > 1 else ""
        saved = await asyncio.to_thread(maintenance.set_manual, note)
        await message.answer(
            "🛠 Техработы включены у всех игроков."
            + (f"\n📝 Текст: {html.escape(note)}" if note else "")
            + "\n\nВыключить — снова /tex.\nЕсли выйдет обновление, игра у всех сама перезагрузится."
            + ("" if saved else lost),
            parse_mode="HTML",
        )

    # ---------------- АДМИН-КОМАНДЫ (только владелец игры, ADMIN_ID) ----------------
    def args_of(message):
        parts = (message.text or "").split(maxsplit=1)
        return parts[1].strip() if len(parts) > 1 else ""

    async def guard(message):
        if is_admin(message.from_user.id):
            return True
        print(f"[AUTH] команда владельца от чужого: {message.from_user.id} {(message.text or '')[:40]!r}")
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
            "/war — война районов: кто что выбрал и держит\n"
            "/torgi — онлайн-торги: сколько пришло, напоминания и итог дня в канал\n"
            "/promo <code>[код сумма активации]</code> — промокоды на деньги или легенду\n"
            "/del <code>номер или ссылка</code> — удалить служебную надпись из канала\n"
            "/team <code>[ID]</code> — кому ещё приходят уведомления о рефералах и подписках\n"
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
            f"📈 Максимум сегодня: <b>{st['peak']}</b> · вчера: <b>{st['peak_yesterday']}</b>\n"
            f"📅 Заходили за сутки: <b>{st['active_day']}</b>\n"
            f"🔔 Подключены к уведомлениям: <b>{st['bot']}</b>\n"
            f"🚗 Покупок за сутки: <b>{st['buys_day']}</b> · продаж: <b>{st['sells_day']}</b>\n"
            f"💰 Денег у всех: <b>{rub(st['money'])}</b>\n"
            f"⛔ В бане: {st['banned']}\n\n"
            f"{st['torgi']}\n\n"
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

    @dp.message(Command("war"))
    async def admin_war(message: Message):
        await report_cmd(message, "war_report")

    # ---------------- онлайн-торги ----------------
    @dp.callback_query(F.data == "mp_mute")
    async def mp_mute(callback: CallbackQuery):
        """Кнопка «Не напоминать» под сообщением о торгах."""
        from . import main as M, torgi

        def off():
            with M.db(quiet=True) as conn:
                torgi.set_notify(conn, callback.from_user.id, False)
        try:
            await asyncio.to_thread(off)
        except Exception as error:
            print(f"[MP MUTE ERROR] {type(error).__name__}: {error}")
            await callback.answer("Не получилось, попробуй ещё раз", show_alert=True)
            return
        await callback.answer("🔕 Больше не напомню о торгах. Включить обратно: игра → Торги → колокольчик", show_alert=True)
        try:
            await callback.message.edit_reply_markup(reply_markup=InlineKeyboardMarkup(inline_keyboard=[
                [InlineKeyboardButton(text="🔨 Открыть торги", web_app=WebAppInfo(url=f"{WEBAPP_URL}/?go=mp"))]]))
        except Exception:
            pass

    def mp_keyboard(cast, post):
        return InlineKeyboardMarkup(inline_keyboard=[
            [InlineKeyboardButton(text="🔕 Выключить напоминания всем" if cast else "🔔 Включить напоминания всем", callback_data="mp_adm:cast")],
            [InlineKeyboardButton(text="📢 Выключить итог дня в канал" if post else "📢 Включить итог дня в канал", callback_data="mp_adm:post")]])

    @dp.message(Command("torgi"))
    async def admin_torgi(message: Message):
        if not await guard(message):
            return
        from . import torgi
        r = await run(torgi.admin_view)
        if r[0] is None:
            await message.answer(r[1])
            return
        await message.answer(r[0], parse_mode="HTML", reply_markup=mp_keyboard(r[1], r[2]))

    @dp.callback_query(F.data.startswith("mp_adm:"))
    async def admin_torgi_toggle(callback: CallbackQuery):
        if not is_admin(callback.from_user.id):
            await callback.answer("Нет доступа", show_alert=True)
            return
        from . import torgi
        await asyncio.to_thread(torgi.admin_toggle, callback.data.split(":")[1])
        text, cast, post = await asyncio.to_thread(torgi.admin_view)
        await callback.answer("Готово")
        try:
            await callback.message.edit_text(text, parse_mode="HTML", reply_markup=mp_keyboard(cast, post))
        except Exception:
            pass

    @dp.message(Command("promo"))
    async def admin_promo(message: Message):
        # /promo — список; /promo НОВЫЙГОД 500к 100 [дней] — создать; /promo del НОВЫЙГОД — выключить
        if not await guard(message):
            return
        from . import admin
        a = args_of(message).split()
        how = ("Создать: /promo <code>КОД СУММА АКТИВАЦИИ [ДНЕЙ]</code>\n"
               "Например: /promo <code>НОВЫЙГОД 500к 100</code> — 500 000 ₽ первым ста игрокам\n"
               "Со сроком: /promo <code>НОВЫЙГОД 500к 100 7</code> — ещё и только 7 дней\n"
               "На случайную легенду: /promo <code>НОВЫЙГОД легенда 20</code>\n"
               "Выключить: /promo del <code>КОД</code>")
        prize = lambda r: "случайная легенда" if r["legend"] else rub(r["amount"])
        if not a:
            rows, err = await run(admin.promo_list)
            if err:
                await message.answer(f"⚠️ {html.escape(err)}")
                return
            lines = ["🎟️ <b>Промокоды</b>", ""]
            for r in rows:
                off = ("выключен" if not r["active"] else "закончился" if r["used"] >= r["max_uses"]
                       else "срок вышел" if r["expired"] else "")
                till = f" · до {(r['expires_at'] + MSK):%d.%m %H:%M} МСК" if r["expires_at"] and not off else ""
                lines.append(f"{'⚪️' if off else '🟢'} <code>{html.escape(r['code'])}</code> — {prize(r)} · "
                             f"{r['used']} из {r['max_uses']}{till}{f' · {off}' if off else ''}")
            if not rows:
                lines.append("Пока ни одного.")
            await message.answer("\n".join(lines + ["", how]), parse_mode="HTML")
            return
        if a[0].lower() in ("del", "off", "удалить", "выключить") and len(a) == 2:
            r, err = await run(admin.promo_off, a[1])
            await message.answer(f"⚠️ {html.escape(err)}" if err else
                                 f"🗑 Промокод <code>{html.escape(r['code'])}</code> выключен. "
                                 f"Успели активировать: {r['used']} из {r['max_uses']}.", parse_mode="HTML")
            return
        legend = len(a) > 1 and a[1].lower() in ("легенда", "легенды", "легенду", "legend")
        amount = 1 if legend else admin.parse_amount(a[1]) if len(a) > 1 else None
        nums = a[2:]
        if amount is None or not 1 <= len(nums) <= 2 or not all(x.isascii() and x.isdigit() for x in nums):
            await message.answer(how + "\n\nСумму пиши без пробелов: 500к, 2.5м, 1000000", parse_mode="HTML")
            return
        r, err = await run(admin.promo_create, a[0], amount, int(nums[0]), int(nums[1]) if len(nums) > 1 else None, legend)
        if err:
            await message.answer(f"⚠️ {html.escape(err)}")
            return
        till = f"\nДействует до {(r['expires_at'] + MSK):%d.%m %H:%M} МСК" if r["expires_at"] else "\nБез срока"
        await message.answer(f"✅ Промокод создан: <code>{html.escape(r['code'])}</code>\n\n"
                             f"Награда: <b>{prize(r)}</b>\nАктиваций: <b>{r['max_uses']}</b>, по одной на игрока{till}\n"
                             + ("" if legend else f"Всего раздаст: {rub(int(r['amount']) * r['max_uses'])}\n") + "\n"
                             "Вводить в игре: телефон → «Промокод».", parse_mode="HTML")

    @dp.message(Command("del"))
    async def admin_del(message: Message):
        # /del 33 или /del <ссылка> — убрать из канала служебную карточку, которую приложение не даёт стереть.
        # Обычный пост без слова «да» не удаляем: сначала показываем его владельцу.
        if not await guard(message):
            return
        a = args_of(message).split()
        num = a[0].split("?")[0].rstrip("/").rsplit("/", 1)[-1] if a else ""
        if not (num.isascii() and num.isdigit()) or int(num) < 1:
            await message.answer("Формат: /del <code>номер или ссылка на сообщение канала</code>", parse_mode="HTML")
            return
        mid = int(num)
        if not (len(a) > 1 and a[1].lower() == "да"):
            try:
                chat = await bot.get_chat(CHANNEL_ID)
                protected = bool(chat.has_protected_content)
                if not protected:
                    await bot.forward_message(message.chat.id, CHANNEL_ID, mid)
                ordinary = True
            except Exception as error:
                # Служебные сообщения Телеграм не пересылает — по этому их и отличаем от постов
                if "can't be forwarded" not in str(error).lower():
                    await message.answer(f"⚠️ Не нашёл сообщение №{mid}: {html.escape(str(error))}", parse_mode="HTML")
                    return
                ordinary = False
            if ordinary:
                await message.answer(f"Сообщение №{mid} — похоже, обычный пост, а не служебная надпись. Я его не тронул.\n"
                                     f"Точно удалить: /del {mid} да")
                return
        try:
            await bot.delete_message(CHANNEL_ID, mid)
        except Exception as error:
            await message.answer(f"⚠️ Не получилось удалить №{mid}: {html.escape(str(error))}\n\n"
                                 "Проверь, что у бота в админах канала включено «Удаление сообщений». "
                                 "Сообщения старше 48 часов бот может не удалить.", parse_mode="HTML")
            return
        await message.answer(f"🗑 Сообщение №{mid} удалено из канала.")

    @dp.message(Command("team"))
    async def admin_team(message: Message):
        # /team — список; /team 565233120 — добавить; /team del 565233120 (или /team -565233120) — убрать
        if not await guard(message):
            return
        from . import admin
        a = args_of(message).replace(",", " ").split()
        if not a:
            rows = await run(admin.team_list)
            if isinstance(rows, tuple):
                await message.answer(f"⚠️ {rows[1]}")
                return
            lines = ["👥 <b>Кому приходят уведомления</b>",
                     "рефералы, выплаты за друзей, подписки на канал и соцсети", "", "• ты — владелец"]
            lines += [f"• {html.escape(r['nick'] or 'без ника')} <code>{r['chat_id']}</code>" for r in rows]
            lines += ["", "Добавить: /team <code>ID</code>", "Убрать: /team del <code>ID</code>",
                      "Свой ID человек узнаёт в боте командой /myid"]
            await message.answer("\n".join(lines), parse_mode="HTML")
            return
        remove = False
        if a[0].lower() in ("del", "rm", "-", "убрать", "удалить"):
            remove, a = True, a[1:]
        elif a[0].startswith("-"):
            remove, a[0] = True, a[0][1:]
        if len(a) != 1 or not a[0].isdigit() or not 4 <= len(a[0]) <= 15:
            await message.answer("Формат: /team <code>ID</code> — добавить, /team del <code>ID</code> — убрать.\n"
                                 "Свой ID человек узнаёт в боте командой /myid", parse_mode="HTML")
            return
        chat_id = int(a[0])
        if remove:
            ok = await run(admin.team_remove, chat_id)
            if isinstance(ok, tuple):
                await message.answer(f"⚠️ {ok[1]}")
                return
            TEAM_IDS.discard(chat_id)
            await message.answer(f"🗑 <code>{chat_id}</code> больше не получает уведомления." if ok
                                 else f"<code>{chat_id}</code> и так нет в списке.", parse_mode="HTML")
            return
        if chat_id == ADMIN_ID:
            await message.answer("Это ты — тебе уведомления и так приходят.")
            return
        ok = await run(admin.team_add, chat_id)
        if isinstance(ok, tuple):
            await message.answer(f"⚠️ {ok[1]}")
            return
        TEAM_IDS.add(chat_id)
        try:
            await bot.send_message(chat_id, TEAM_NOTE, parse_mode="HTML")
            delivered = True
        except Exception as error:
            print(f"[TEAM ADD] {chat_id}: {type(error).__name__}: {error}")
            delivered = False
        if delivered:
            await message.answer(f"✅ <code>{chat_id}</code> в команде — проверочное сообщение ему дошло. "
                                 "Теперь уведомления о рефералах и подписках приходят и ему.", parse_mode="HTML")
        else:
            await message.answer(f"✅ <code>{chat_id}</code> в команде, но бот пока не может ему написать.\n\n"
                                 "Пусть откроет @perekupcargamebot и нажмёт «Запустить» — после этого уведомления "
                                 "начнут приходить сами, повторять /team не нужно.", parse_mode="HTML")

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

        draft = {
            "waiting": False,
            "chat_id": message.chat.id,
            "message_id": message.message_id,
            "html": post_markup(message),
            "media": not message.text,
        }

        await message.answer("👀 Так пост будет выглядеть в канале:")
        try:
            await send_post(bot, message.chat.id, draft)
        except Exception as error:
            print(f"[POST PREVIEW ERROR] {type(error).__name__}: {error}")
            await message.answer("⚠️ Telegram не принял пост: " + str(error)[:300]
                                 + "\n\nПоправь текст и отправь ещё раз.")
            return

        drafts[ADMIN_ID] = draft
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
            await send_post(bot, CHANNEL_ID, draft)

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
        # Уведомление владельцу и команде (/team) о новом подписчике канала
        if (ADMIN_ID is None and not TEAM_IDS) or event.chat.type != "channel":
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
        await _send_team(bot, f"🎉 Новый подписчик в канале!\n\n👤 {who}{total_line}")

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


def _recipients():
    """Владелец первым, дальше команда из /team — без повторов."""
    ids = [ADMIN_ID] if ADMIN_ID is not None else []
    return ids + [i for i in sorted(TEAM_IDS) if i != ADMIN_ID]


async def _send_team(bot, text):
    for chat_id in _recipients():
        try:
            await bot.send_message(chat_id, text, parse_mode="HTML")
        except Exception as error:
            # Чаще всего человек ещё не нажал «Запустить» в боте — остальным всё равно отправляем
            print(f"[TEAM NOTIFY ERROR] {chat_id}: {type(error).__name__}: {error}")


def notify_team_threadsafe(loop, text):
    """Владельцу и команде из /team (рефералы, выплаты за друзей, подписки) — из любого потока."""
    if _bot is None or loop is None:
        return
    asyncio.run_coroutine_threadsafe(_send_team(_bot, text), loop)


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


def notify_channel_threadsafe(loop, text):
    """Пост в канал из любого потока: итог онлайн-торгов за день."""
    if _bot is None or loop is None:
        return

    async def send():
        for wait in (20, 60, 0):                 # пост один за день: Telegram моргнул — попробуем ещё
            try:
                await _bot.send_message(CHANNEL_ID, text, parse_mode="HTML", link_preview_options=LinkPreviewOptions(is_disabled=True),
                                        reply_markup=InlineKeyboardMarkup(inline_keyboard=[
                                            [InlineKeyboardButton(text="🔨 На торги", url=MP_URL, style="success")]]))
                return
            except Exception as error:
                print(f"[CHANNEL AUTO POST ERROR] {type(error).__name__}: {error}")
                await asyncio.sleep(wait)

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
    try:
        from . import admin
        rows = await asyncio.to_thread(admin.team_list)
        TEAM_IDS.clear()
        TEAM_IDS.update(int(r["chat_id"]) for r in rows)
        print(f"[TELEGRAM BOT] команда для уведомлений: {len(TEAM_IDS)} чел.")
    except Exception as error:
        print(f"[TELEGRAM BOT] команда для уведомлений не загружена: {type(error).__name__}: {error}")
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
                BotCommand(command="war", description="Война районов: кто где"),
                BotCommand(command="torgi", description="Онлайн-торги: залы и напоминания"),
                BotCommand(command="promo", description="Промокоды: создать и список"),
                BotCommand(command="team", description="Кому ещё приходят уведомления"),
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
        or not WEBHOOK_SECRET
        or not hmac.compare_digest(path_secret.encode(), WEBHOOK_SECRET.encode())
        or not hmac.compare_digest((header_secret or "").encode(), WEBHOOK_SECRET.encode())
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
