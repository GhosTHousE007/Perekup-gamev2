"""/del — удаление служебных надписей канала: обычные посты без подтверждения не трогаем."""
import asyncio
from types import SimpleNamespace

from aiogram import Bot
from aiogram.types import Message, Update


def _run(monkeypatch, text, uid=111, forward_error=None):
    from app import telegram_admin as T
    monkeypatch.setattr(T, "ADMIN_ID", 111)
    deleted, answers = [], []
    bot = Bot("123456:ABCDEFabcdefghijklmnopqrstuvwxyz12345")

    async def get_chat(*a, **k):
        return SimpleNamespace(has_protected_content=False)

    async def forward(*a, **k):
        if forward_error:
            raise RuntimeError(forward_error)

    async def delete(chat, mid, **k):
        deleted.append(mid)

    async def answer(self, text, **k):
        answers.append(text)

    for name, fn in (("get_chat", get_chat), ("forward_message", forward), ("delete_message", delete)):
        object.__setattr__(bot, name, fn)
    monkeypatch.setattr(Message, "answer", answer)
    upd = Update.model_validate({"update_id": 1, "message": {
        "message_id": 1, "date": 0, "chat": {"id": uid, "type": "private"},
        "from": {"id": uid, "is_bot": False, "first_name": "Т"}, "text": text,
        "entities": [{"type": "bot_command", "offset": 0, "length": 4}]}}, context={"bot": bot})
    asyncio.run(T.build_dispatcher(bot).feed_update(bot, upd))
    assert answers
    return deleted


SERVICE = "Bad Request: the message can't be forwarded"


def test_del(monkeypatch):
    assert _run(monkeypatch, "/del 33", forward_error=SERVICE) == [33]
    assert _run(monkeypatch, "/del https://t.me/perekupappgame/33", forward_error=SERVICE) == [33]
    assert _run(monkeypatch, "/del 35") == []                 # обычный пост — только с «да»
    assert _run(monkeypatch, "/del 35 да") == [35]
    assert _run(monkeypatch, "/del 99", forward_error="Bad Request: message to forward not found") == []
    assert _run(monkeypatch, "/del абв") == []
    assert _run(monkeypatch, "/del 33", uid=222, forward_error=SERVICE) == []
