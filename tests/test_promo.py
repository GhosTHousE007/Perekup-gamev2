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
