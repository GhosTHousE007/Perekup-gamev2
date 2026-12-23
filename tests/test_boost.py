"""Голос за канал → личный промокод на 500 000 ₽, один на человека."""
import asyncio
import time
from types import SimpleNamespace

from aiogram import Bot
from aiogram.types import Message, Update

from conftest import balance, needs_db, set_player


def _bot(monkeypatch, premium=True, blocked=False):
    from app import telegram_admin as T
    monkeypatch.setattr(T, "ADMIN_ID", 111)
    sent = []
    bot = Bot("123456:ABCDEFabcdefghijklmnopqrstuvwxyz12345")

    async def send(chat_id, text, **k):
        if blocked and chat_id != 111:
            raise RuntimeError("Forbidden: bot can't initiate conversation with a user")
        sent.append((chat_id, text))

    async def boosts(*a, **k):
        return SimpleNamespace(boosts=[SimpleNamespace(source=SimpleNamespace(source="premium"))] if premium else [])

    async def answer(self, text, **k):
        sent.append((self.chat.id, text))

    object.__setattr__(bot, "send_message", send)
    object.__setattr__(bot, "get_user_chat_boosts", boosts)
    monkeypatch.setattr(Message, "answer", answer)
    dp = T.build_dispatcher(bot)
    assert "chat_boost" in dp.resolve_used_update_types()

    def feed(**u):
        sent.clear()
        asyncio.run(dp.feed_update(bot, Update.model_validate({"update_id": 1, **u}, context={"bot": bot})))
        return list(sent)
    return feed


def vote(uid, source="premium", chat="perekupappgame"):
    return {"chat_boost": {"chat": {"id": -100, "type": "channel", "username": chat}, "boost": {
        "boost_id": "b", "add_date": int(time.time()), "expiration_date": int(time.time()) + 9999,
        "source": {"source": source, "user": {"id": uid, "is_bot": False, "first_name": "Т"}}}}}


def say(uid, text):
    return {"message": {"message_id": 1, "date": 0, "chat": {"id": uid, "type": "private"},
                        "from": {"id": uid, "is_bot": False, "first_name": "Т"}, "text": text,
                        "entities": [{"type": "bot_command", "offset": 0, "length": len(text.split()[0])}]}}


def code_of(M, pid):
    with M.db() as conn:
        r = conn.execute("SELECT c.code FROM boost_rewards b JOIN promo_codes c ON c.id=b.promo_id WHERE player_id=%s", (pid,)).fetchone()
        return r and r["code"]


@needs_db
def test_vote_gives_one_personal_code(client, M, player, monkeypatch):
    from app import admin
    pid, h = player
    set_player(M, pid, nickname=f"Буст{pid}")
    feed = _bot(monkeypatch)
    out = feed(**vote(pid))
    code = code_of(M, pid)
    assert out[0][0] == pid and code in out[0][1] and out[1][0] == 111
    assert feed(**vote(pid)) == []                                 # второй голос — без второго кода
    assert code in feed(**say(pid, "/boost"))[0][1]                # код можно посмотреть ещё раз
    assert code not in [r["code"] for r in admin.promo_list()[0]]

    other = pid + 1
    ho = {"X-Telegram-Init-Data": f"dev:{other}"}
    client.get("/api/state", headers=ho)
    set_player(M, other, nickname=f"Чужой{other}")
    assert client.post("/api/promo", headers=ho, json={"code": code}).status_code == 400
    before = balance(M, pid)
    assert client.post("/api/promo", headers=h, json={"code": code}).status_code == 200
    assert balance(M, pid) == before + 500_000
    assert "уже получил" in feed(**say(pid, "/boost"))[0][1]


@needs_db
def test_vote_when_bot_cannot_write(client, M, player, monkeypatch):
    pid, _ = player
    out = _bot(monkeypatch, blocked=True)(**vote(pid))
    assert len(out) == 1 and "/boost" in out[0][1]                 # владелец узнал, код ждёт
    code = code_of(M, pid)
    assert code and code in _bot(monkeypatch)(**say(pid, "/start boost"))[0][1]


@needs_db
def test_no_code_without_real_vote(client, M, player, monkeypatch):
    pid, _ = player
    assert "Проголосуй" in _bot(monkeypatch, premium=False)(**say(pid, "/boost"))[0][1]
    feed = _bot(monkeypatch)
    assert feed(**vote(pid, source="gift_code")) == []
    assert feed(**vote(pid, chat="chuzhoy")) == []
    assert code_of(M, pid) is None
