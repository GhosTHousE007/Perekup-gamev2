"""Пост в канал: форматирование — своё или тегами в тексте, снизу зелёная кнопка «Играть»."""
import asyncio

from aiogram import Bot
from aiogram.types import Message, Update

TEXT = "<b>Обнова!</b>\n\n<blockquote>📸 <b>Фото</b> — у каждой машины</blockquote>"


def bot_for(monkeypatch, fail=False):
    from app import telegram_admin as T
    monkeypatch.setattr(T, "ADMIN_ID", 111)
    T.drafts.clear()
    bot, log = Bot("123456:ABCDEFabcdefghijklmnopqrstuvwxyz12345"), []

    async def send(chat_id, text, **k):
        if fail:
            raise RuntimeError("can't parse entities")
        log.append(("send", chat_id, text, k.get("parse_mode"), k.get("reply_markup")))

    async def copy(chat_id, from_chat_id, message_id, **k):
        log.append(("copy", chat_id, k.get("caption"), k.get("parse_mode"), k.get("reply_markup")))

    async def answer(self, text, **k):
        log.append(("answer", self.chat.id, text, None, None))

    async def quiet(*a, **k):
        return True

    object.__setattr__(bot, "send_message", send)
    object.__setattr__(bot, "copy_message", copy)
    monkeypatch.setattr(Message, "answer", answer)
    monkeypatch.setattr(Message, "edit_reply_markup", quiet)
    monkeypatch.setattr("aiogram.types.CallbackQuery.answer", quiet)
    dp, n = T.build_dispatcher(bot), [0]

    def feed(**u):
        n[0] += 1
        log.clear()
        asyncio.run(dp.feed_update(bot, Update.model_validate({"update_id": n[0], **u}, context={"bot": bot})))
        return list(log)
    return feed


def msg(uid=111, **k):
    return {"message": {"message_id": 5, "date": 0, "chat": {"id": uid, "type": "private"}, "from": {"id": uid, "is_bot": False, "first_name": "А"}, **k}}


def press(data):
    return {"callback_query": {"id": "1", "chat_instance": "1", "data": data, "from": {"id": 111, "is_bot": False, "first_name": "А"},
                               "message": {"message_id": 6, "date": 1, "chat": {"id": 111, "type": "private"}, "text": "Публикуем?"}}}


def start(feed):
    feed(**msg(text="/post", entities=[{"type": "bot_command", "offset": 0, "length": 5}]))


def test_tags_become_formatting_and_button_is_green(monkeypatch):
    feed = bot_for(monkeypatch)
    start(feed)
    shown = [x for x in feed(**msg(text=TEXT)) if x[0] == "send"]
    assert [x[:4] for x in shown] == [("send", 111, TEXT, "HTML")]
    button = shown[0][4].inline_keyboard[0][0]
    assert button.text == "🚘 Играть" and button.style == "success" and button.url.startswith("https://t.me/perekupcargamebot")
    posted = [x for x in feed(**press("post_publish")) if x[0] == "send"]
    assert [x[:4] for x in posted] == [("send", "@perekupappgame", TEXT, "HTML")]
    assert not [x for x in feed(**press("post_publish")) if x[0] in ("send", "copy")]          # второй раз тот же пост не уходит


def test_picture_with_tags_and_plain_post(monkeypatch):
    feed = bot_for(monkeypatch)
    photo = [{"file_id": "f", "file_unique_id": "u", "width": 10, "height": 10}]
    start(feed)
    assert [x[:4] for x in feed(**msg(photo=photo, caption=TEXT)) if x[0] == "copy"] == [("copy", 111, TEXT, "HTML")]
    start(feed)                                                                                # без тегов — копия со своим форматированием
    assert [x[:4] for x in feed(**msg(text="Скидки 5 < 10 до конца дня")) if x[0] == "copy"] == [("copy", 111, None, None)]


def test_broken_tags_are_explained(monkeypatch):
    feed = bot_for(monkeypatch, fail=True)
    start(feed)
    out = feed(**msg(text="<b>Обнова"))
    assert any("не принял" in x[2] for x in out) and not any("Публикуем" in x[2] for x in out)
