"""Промокоды: одна активация на игрока, общий лимит, срок, выключение, подбор."""
import itertools
import time
from concurrent.futures import ThreadPoolExecutor

from conftest import balance, needs_db, set_player

_n = itertools.count(int(time.time() * 1000) % 10**9)


def new_code():
    return f"TEST{next(_n)}"


def use(client, h, code):
    return client.post("/api/promo", headers=h, json={"code": code})


def ready(M, player):
    set_player(M, player[0], nickname=f"Промо{player[0]}")
    return player


def test_clean_and_lookalikes():
    from app import promo
    assert promo.clean(" новый год ") == "НОВЫЙГОД"
    assert promo.clean("аб") is None and promo.clean("<b>x</b>") is None and promo.clean(None) is None
    assert promo.key_of(promo.clean("ТЕСТ")) == promo.key_of(promo.clean("tect"))


@needs_db
def test_redeem_once(client, M, player):
    from app import admin
    pid, h = ready(M, player)
    code = new_code()
    assert admin.promo_create(code, 500_000, 5)[1] is None
    assert admin.promo_create(code, 1, 1)[0] is None              # повтор кода нельзя
    before = balance(M, pid)
    r = use(client, h, f" {code.lower()} ")
    assert r.status_code == 200 and r.json()["amount"] == 500_000
    assert use(client, h, code).status_code == 400
    assert balance(M, pid) == before + 500_000
    assert client.get("/api/promo", headers=h).json()["items"][0]["code"] == code


@needs_db
def test_last_activation_goes_to_one_player(client, M):
    from app import admin
    code = new_code()
    admin.promo_create(code, 1000, 1)
    ids = [880_000_000 + next(_n) for _ in range(6)]
    hs = [{"X-Telegram-Init-Data": f"dev:{i}"} for i in ids]
    for i, h in zip(ids, hs):
        client.get("/api/state", headers=h)
        set_player(M, i, nickname=f"Гонка{i}")
    with ThreadPoolExecutor(6) as ex:
        codes = list(ex.map(lambda h: use(client, h, code).status_code, hs))
    assert sorted(codes) == [200] + [400] * 5


@needs_db
def test_off_expired_and_bad_values(client, M, player):
    from app import admin
    pid, h = ready(M, player)
    a, b = new_code(), new_code()
    admin.promo_create(a, 1000, 5)
    assert admin.promo_off(a)[1] is None
    admin.promo_create(b, 1000, 5, 1)
    with M.db() as conn:
        conn.execute("UPDATE promo_codes SET expires_at=now() - interval '1 minute' WHERE code=%s", (b,))
    before = balance(M, pid)
    assert use(client, h, a).status_code == 400 and use(client, h, b).status_code == 400
    assert balance(M, pid) == before
    for bad in ((new_code(), 0, 5), (new_code(), -5, 5), (new_code(), 100, 0), ("я!", 100, 1), (new_code(), 100, 1, 0)):
        assert admin.promo_create(*bad)[1]
    assert admin.promo_off("НЕТТАКОГО")[1]


@needs_db
def test_guessing_is_limited(client, M, player):
    _, h = ready(M, player)
    assert [use(client, h, "НЕТКОДА").status_code for _ in range(10)][-1] == 429


@needs_db
def test_legend_code(client, M, player):
    from app import admin
    pid, h = ready(M, player)
    code = new_code()
    r, err = admin.promo_create(code, 1, 20, None, True)
    assert err is None and r["legend"] and r["max_uses"] == 20
    before = balance(M, pid)
    d = use(client, h, code)
    assert d.status_code == 200 and d.json()["legend"] and d.json()["legend"] != "kopeika"
    assert balance(M, pid) == before and d.json()["items"][0]["legend"]
    assert use(client, h, code).status_code == 400                # второй раз тот же человек не может
    with M.db() as conn:
        assert conn.execute("SELECT count(*) AS n FROM museum WHERE player_id=%s", (pid,)).fetchone()["n"] == 1
        assert conn.execute("SELECT count(*) AS n FROM cars WHERE owner_id=%s AND legend IS NOT NULL", (pid,)).fetchone()["n"] == 1
    shown = client.get("/api/state", headers=h).json()["empire"]["new_legends"]
    assert [x["key"] for x in shown] == [d.json()["legend"]]      # праздник «Новая легенда!» запустится


@needs_db
def test_legend_code_never_repeats_and_is_not_wasted(client, M, player):
    from app import admin
    from app.empire import AUCTION_LEGENDS
    pid, h = ready(M, player)

    for lg in AUCTION_LEGENDS[1:]:
        admin.give_legend(str(pid), lg["key"])
    code = new_code()
    admin.promo_create(code, 1, 2, None, True)
    assert use(client, h, code).json()["legend"] == AUCTION_LEGENDS[0]["key"]   # выпала единственная, которой не было
    code = new_code()
    admin.promo_create(code, 1, 2, None, True)
    assert use(client, h, code).status_code == 400                # собраны все — активация не сгорает
    with M.db() as conn:
        assert conn.execute("SELECT used FROM promo_codes WHERE code=%s", (code,)).fetchone()["used"] == 0


@needs_db
def test_twenty_legends_for_thirty_players(client, M):
    from app import admin
    code = new_code()
    admin.promo_create(code, 1, 20, None, True)
    ids = [881_000_000 + next(_n) for _ in range(30)]
    hs = [{"X-Telegram-Init-Data": f"dev:{i}"} for i in ids]
    for i, h in zip(ids, hs):
        client.get("/api/state", headers=h)
        set_player(M, i, nickname=f"Ёлка{i}")
    with ThreadPoolExecutor(10) as ex:
        codes = list(ex.map(lambda h: use(client, h, code).status_code, hs))
    assert codes.count(200) == 20 and codes.count(400) == 10
    with M.db() as conn:
        assert conn.execute("SELECT count(*) AS n FROM museum WHERE player_id = ANY(%s)", (ids,)).fetchone()["n"] == 20


@needs_db
def test_bot_command(client, monkeypatch):
    import asyncio
    from aiogram import Bot
    from aiogram.types import Message, Update
    from app import telegram_admin as T
    monkeypatch.setattr(T, "ADMIN_ID", 111)
    out = []

    async def answer(self, text, **k):
        out.append(text)

    monkeypatch.setattr(Message, "answer", answer)
    bot = Bot("123456:ABCDEFabcdefghijklmnopqrstuvwxyz12345")

    def say(text):
        upd = Update.model_validate({"update_id": 1, "message": {
            "message_id": 1, "date": 0, "chat": {"id": 111, "type": "private"},
            "from": {"id": 111, "is_bot": False, "first_name": "Т"}, "text": text,
            "entities": [{"type": "bot_command", "offset": 0, "length": 6}]}}, context={"bot": bot})
        asyncio.run(T.build_dispatcher(bot).feed_update(bot, upd))
        return out[-1]

    a, b = new_code(), new_code()
    r = say(f"/promo {a} легенда 20")
    assert "случайная легенда" in r and "Активаций: <b>20</b>" in r and "раздаст" not in r
    r = say(f"/promo {b} 500к 100 7")
    assert "500 000 ₽" in r and "50 000 000 ₽" in r and "Действует до" in r
    assert "случайная легенда · 0 из 20" in say("/promo")
