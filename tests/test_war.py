"""Война районов: выбор района, сила, штурм, доход, вечерняя война, бонусы, призы сезона."""
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest

from conftest import _ids, balance, needs_db, set_player
from test_money import market_car

pytestmark = needs_db
CITY, A, B, C = "Казань", "Вахитовский", "Ново-Савиновский", "Приволжский"      # ⚡ покупатели, 🔧 запчасти, 💥 битые
TABLES = ["district_members", "war_points", "war_player_days", "war_holders", "war_events", "war_income", "war_cities",
          "war_log", "war_outbox"]


@pytest.fixture
def W(client, M, monkeypatch):
    """Война уже идёт, среда этой недели, полдень. W.at(день недели, час, минуты) — перевести часы."""
    from app import empire as E
    war = M.war
    start = E.season_now()["start"]
    clock = {"t": start + timedelta(days=2, hours=12)}

    def at(d, h=12, m=0):
        clock["t"] = start + timedelta(days=d, hours=h, minutes=m)
        M.live.forget_all()             # настоящее время так не прыгает — запомненное за полминуты не устаревает на сутки

    monkeypatch.setattr(war, "WAR_SEASON", 1)
    monkeypatch.setattr(war, "now_msk", lambda: clock["t"])
    monkeypatch.setattr(war, "at", at, raising=False)
    with M.db() as conn:
        for t in TABLES:
            conn.execute(f"DELETE FROM {t}")
        conn.execute("DELETE FROM season_points WHERE season=%s", (E.season_now()["n"],))
    war._cache.clear()
    war._done.clear()
    war._last_tick = 0.0
    M.guard.ips.state.clear()          # все тесты идут с одного «IP» — лимит запросов тут не при чём
    yield war
    with M.db() as conn:
        for t in TABLES:
            conn.execute(f"DELETE FROM {t}")
    war._cache.clear()
    war._done.clear()


def mk(client, M, district=None, city=CITY, money=1_000_000):
    pid = next(_ids)
    h = {"X-Telegram-Init-Data": f"dev:{pid}"}
    assert client.get("/api/state", headers=h).status_code == 200
    set_player(M, pid, home_city=city, city=city, balance=money, nickname=f"Игрок{pid % 1000}")
    client.post("/api/heartbeat", headers=h)
    M.save_presence()                   # обычно это делает фоновый поток раз в пару минут
    if district:
        r = client.post("/api/war/join", json={"district": district}, headers=h)
        assert r.status_code == 200, r.text
        set_player(M, pid, balance=money)
    return pid, h


def sell(M, pid, times=1, price=100_000, profit=0):
    from app import empire_routes as R
    out = None
    for _ in range(times):
        with M.db() as conn:
            out = R.on_sale(conn, pid, 0, price, profit)
    return out


def tick(M, W):
    W._last_tick = 0.0
    with M.db() as conn:
        W.tick(conn)


def notes(M, pid):
    with M.db() as conn:
        return [r["message"] for r in conn.execute("SELECT message FROM notifications WHERE player_id=%s ORDER BY id", (pid,)).fetchall()]


# ---------------- выбор района ----------------
def test_choice_is_required_and_bonus_goes_to_empty_district(client, M, W):
    pid, h = mk(client, M)
    st = client.get("/api/state", headers=h).json()["empire"]["war"]
    assert st["need"] is True and st["city"] == CITY
    pick = client.get("/api/war/pick", headers=h).json()
    assert [d["name"] for d in pick["districts"] if d["open"]] == [A, B, C]
    assert all(d["bonus"] == W.JOIN_BONUS for d in pick["districts"] if d["open"])
    assert {d["opens_at"] for d in pick["districts"] if not d["open"]} == {40, 50, 60}
    r = client.post("/api/war/join", json={"district": A}, headers=h).json()
    assert r["bonus"] == W.JOIN_BONUS and balance(M, pid) == 1_000_000 + W.JOIN_BONUS
    st = client.get("/api/state", headers=h).json()["empire"]["war"]
    assert st["need"] is False and st["district"] == A and st["held"] == 1 and st["perk_on"]
    # второй раз в тот же район — ничего не меняется и денег не даёт
    assert client.post("/api/war/join", json={"district": A}, headers=h).json()["bonus"] == 0
    assert balance(M, pid) == 1_000_000 + W.JOIN_BONUS
    # второй игрок: в занятом районе подъёмных нет
    p2, h2 = mk(client, M)
    assert client.post("/api/war/join", json={"district": A}, headers=h2).json()["bonus"] == 0
    assert balance(M, p2) == 1_000_000


def test_no_city_no_choice_and_closed_or_foreign_district_rejected(client, M, W, player):
    pid, h = player
    assert client.get("/api/state", headers=h).json()["empire"]["war"]["need"] is False      # сначала город
    assert client.get("/api/war/pick", headers=h).status_code == 400
    assert client.post("/api/war/join", json={"district": A}, headers=h).status_code == 400
    _, h = mk(client, M)
    assert client.post("/api/war/join", json={"district": "Кировский"}, headers=h).status_code == 400   # ещё закрыт
    assert client.post("/api/war/join", json={"district": "Арбат"}, headers=h).status_code == 400       # чужой город
    assert client.post("/api/war/target", json={"district": A}, headers=h).status_code == 400            # района ещё нет


def test_newbie_keeps_starting_money(client, M, W):
    """Подъёмные не ломают старт новичка: 50 000 ₽ и долг, даже если район выбран раньше всего остального."""
    from app import empire as E
    pid = next(_ids)
    h = {"X-Telegram-Init-Data": f"dev:{pid}"}
    client.post("/api/heartbeat", headers=h)
    set_player(M, pid, home_city=CITY, city=CITY)
    r = client.post("/api/war/join", json={"district": A}, headers=h)
    assert r.status_code == 200
    assert balance(M, pid) == E.START_MONEY + W.JOIN_BONUS


def test_move_once_a_week_but_empty_district_is_always_open(client, M, W):
    mk(client, M, B)
    pid, h = mk(client, M, A)
    r = client.post("/api/war/join", json={"district": B}, headers=h)
    assert r.status_code == 409 and "раз в неделю" in r.json()["detail"]
    before = balance(M, pid)
    assert client.post("/api/war/join", json={"district": C}, headers=h).status_code == 200      # пустой — сразу
    assert balance(M, pid) == before                                                              # подъёмные один раз
    with M.db() as conn:
        conn.execute("UPDATE district_members SET joined_at=NOW() - INTERVAL '8 days', target=%s WHERE player_id=%s", (A, pid))
    assert client.post("/api/war/join", json={"district": B}, headers=h).status_code == 200
    with M.db() as conn:
        me = W.member(conn, pid)
    assert me["district"] == B and me["target"] is None


# ---------------- очки и сила ----------------
def test_score_first_sale_tired_and_war_hour(client, M, W):
    assert W.sale_score(100_000, 0, 0, False) == 10 + W.FIRST_SALE
    assert W.sale_score(100_000, 0, 1, False) == 10
    assert W.sale_score(100_000, 750_000, 1, False) == 17
    assert W.sale_score(100_000, 90_000_000, 1, False) == 50
    assert W.sale_score(100_000, 0, 10, False) == 5
    assert W.sale_score(100_000, 0, 1, True) == 20
    pid, h = mk(client, M, A)
    r = sell(M, pid)
    assert (r["points"], r["power"], r["district"], r["attack"], r["first"], r["live"]) == (40, 40, A, False, True, False)
    W.at(2, 20, 30)
    r = sell(M, pid)
    assert r["live"] and r["points"] == 20 and r["power"] == 20
    d = client.get("/api/war", headers=h).json()
    assert d["hour"]["live"] and d["me"]["points"] == 60 and d["me"]["today"] == 2
    assert next(x for x in d["districts"] if x["name"] == A)["power"] == [{"team": A, "color": W.COLORS[0], "v": 60, "me": True}]


def test_war_hour_bounds(W):
    W.at(2, 19, 59); assert not W.war_hour()["live"]
    W.at(2, 20, 0); assert W.war_hour()["live"]
    W.at(2, 20, 59); assert W.war_hour()["live"]
    W.at(2, 21, 0)
    h = W.war_hour()
    assert not h["live"] and h["starts_at"][:10] == (W.now_msk() + timedelta(days=1)).strftime("%Y-%m-%d")


def test_boost_helps_small_and_slows_down_big(client, M, W):
    for _ in range(3):
        mk(client, M, A)
    small, _ = mk(client, M, B)
    with M.db() as conn:
        st = W.city_state(conn, CITY)
        assert W.boost(st, A) == [] and W.boost(st, B) == [("small", 50)]
    assert sell(M, small)["power"] == 60                 # 40 очков × 1,5
    st = {"members": {A: {"n": 1, "active": 1}}, "opened": [A, B, C], "held": {A: [A, B, C]}}
    assert W.boost(st, A) == [("many", -40)] and W.boost_k(W.boost(st, A)) == 0.6
    st["held"] = {A: [A, B]}
    assert W.boost(st, A) == [("many", -20)]
    st["held"] = {}
    assert W.boost(st, A) == [("lost", 25)]


# ---------------- штурм ----------------
def test_capture_and_recapture(client, M, W):
    a, ha = mk(client, M, A)
    b, hb = mk(client, M, B)
    sell(M, b)                                             # оборона Б: 40
    assert client.post("/api/war/target", json={"district": B}, headers=ha).status_code == 200
    r = sell(M, a)                                         # 40 против 40 — свой район ещё держится
    assert r["attack"] and not r["taken"] and r["need"] == 1
    assert client.get("/api/state", headers=hb).json()["empire"]["war"]["perk_on"]
    aimed = lambda h: next(x for x in client.get("/api/war", headers=h).json()["districts"] if x["name"] == B)["aimed"]
    assert aimed(hb) == 1
    r = sell(M, a)
    assert r["taken"] and r["held"] == 2 and r["income"] == 200_000 and r["need"] == 0
    assert aimed(hb) == 0                                  # район уже наш: это не нападение, а оборона
    st = client.get("/api/state", headers=hb).json()["empire"]["war"]
    assert st["lost"] and not st["perk_on"] and st["holder"] == A and st["held"] == 0
    assert any("захватила твой район" in x for x in notes(M, b)) and any("взяла район" in x for x in notes(M, a))
    d = client.get("/api/war", headers=hb).json()
    assert d["events"][0]["team"] == A and d["events"][0]["district"] == B and len(d["events"]) == 1
    assert d["attacks"] == [{"from": A, "to": B, "v": 50, "color": W.COLORS[0]}]
    mine = next(x for x in d["districts"] if x["name"] == B)
    assert mine["need"] == 10 and mine["holder"] == A
    # ответный удар: у команды без района +25% к силе, и сравняться достаточно
    with M.db() as conn:
        conn.execute("UPDATE war_events SET at=NOW() - INTERVAL '1 hour'")
    r = sell(M, b)
    assert r["power"] == 13 and r["taken"] and r["held"] == 1
    assert client.get("/api/state", headers=hb).json()["empire"]["war"]["perk_on"]
    assert any("снова ваш" in x for x in notes(M, b)) and any("отбили" in x for x in notes(M, a))
    # снова переходит из рук в руки сразу же: в ленте это есть, а уведомлениями не засыпаем
    before = len(notes(M, b))
    assert sell(M, a)["taken"]
    assert len(notes(M, b)) == before and len(client.get("/api/war", headers=hb).json()["events"]) == 3


def test_need_is_exact(client, M, W):
    """«Ещё N силы» — ровно столько и нужно, чтобы район перешёл."""
    for own, foe, mine in [(0, 0, 0), (100, 0, 0), (100, 130, 40), (10, 0, 5), (55, 54, 54)]:
        for district, gang in ((A, B), (A, A)):
            power = {(A, A): own, (A, C): foe, (A, B): mine}
            st = {"power": power, "holders": W._holders([A], {A}, power)}
            need = W.need_to_take(st, district, gang)
            if not need:
                assert st["holders"][A] == gang
                continue
            less = {**power, (A, gang): power[(A, gang)] + need - 1}
            more = {**power, (A, gang): power[(A, gang)] + need}
            assert W._holders([A], {A}, more)[A] == gang, (own, foe, mine, gang, need)
            assert W._holders([A], {A}, less)[A] != gang, (own, foe, mine, gang, need)


def test_empty_district_must_be_fed(client, M, W):
    a, ha = mk(client, M, A)
    tick(M, W)
    client.post("/api/war/target", json={"district": C}, headers=ha)
    assert sell(M, a)["taken"]                             # 40 ≥ 30 — пустой район взят
    with M.db() as conn:
        conn.execute("UPDATE war_events SET at=NOW() - INTERVAL '9 hours'")
    W.at(3)                                                # ночью 40 → 27: уже не удержать
    tick(M, W)
    with M.db() as conn:
        st = W.city_state(conn, CITY)
    assert st["power"][(C, A)] == 27 and st["holders"][C] is None
    assert any("снова ничей" in x for x in notes(M, a))


def test_power_melts_by_a_third_every_night_and_resets_with_season(client, M, W):
    a, _ = mk(client, M, A)
    with M.db() as conn:
        for back, pts in ((0, 90), (1, 90), (2, 90), (9, 900)):
            conn.execute("INSERT INTO war_points (city, district, gang, day, points) VALUES (%s,%s,%s,%s,%s)",
                         (CITY, A, A, W.now_msk().date() - timedelta(days=back), pts))
        st = W.city_state(conn, CITY)
        assert st["power"][(A, A)] == 90 + 60 + 40          # прошлый сезон не считается
        past = W.states(conn, [CITY], W.now_msk().date() - timedelta(days=1))[CITY]
        assert past["power"][(A, A)] == 90 + 60


def test_two_teammates_sell_at_once(client, M, W):
    pids = [mk(client, M, A)[0] for _ in range(4)]
    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(lambda p: sell(M, p), pids))
    assert all(r and r["points"] == 40 for r in res)
    with M.db() as conn:
        assert W.city_state(conn, CITY)["power"][(A, A)] == 160


# ---------------- доход ----------------
def test_daily_income_for_everyone_who_sold(client, M, W):
    a, ha = mk(client, M, A)
    lazy, hl = mk(client, M, A)
    b, hb = mk(client, M, B)
    client.post("/api/war/target", json={"district": B}, headers=ha)
    sell(M, a, 2)
    W.at(2, 23, 59)
    sell(M, b)                                              # Б продал, но отбить не успел: 40·1,25 = 50 = 50 → сравнял!
    W.at(3, 0, 0)
    tick(M, W)                                              # первые полминуты ждём
    with M.db() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM war_income").fetchone()["n"] == 0
    W.at(3, 0, 1)
    tick(M, W); tick(M, W)                                  # второй раз ничего не начислит
    with M.db() as conn:
        inc = {r["player_id"]: (r["held"], r["amount"]) for r in conn.execute("SELECT * FROM war_income").fetchall()}
    assert inc == {a: (1, 100_000), b: (1, 100_000)}
    assert client.get("/api/state", headers=ha).json()["empire"]["war"]["ready"] == 100_000
    r = client.post("/api/war/claim", headers=ha)
    assert r.status_code == 200 and r.json()["amount"] == 100_000 and balance(M, a) == 1_100_000
    assert client.post("/api/war/claim", headers=ha).status_code == 400
    assert client.post("/api/war/claim", headers=hl).status_code == 400          # не продавал — не в доле
    assert balance(M, a) == 1_100_000


def test_income_counts_districts_and_is_capped(client, M, W):
    a, ha = mk(client, M, A)
    with M.db() as conn:
        conn.execute("INSERT INTO war_cities VALUES (%s, 5)", (CITY,))
        for d in (B, C, "Советский", "Авиастроительный"):
            conn.execute("INSERT INTO war_points VALUES (%s,%s,%s,%s,100)", (CITY, d, A, W.now_msk().date()))
    sell(M, a)
    assert client.get("/api/war", headers=ha).json()["me"]["tonight"] == 300_000
    W.at(5, 9)                                              # сервер спал двое суток — доход за среду всё равно придёт
    tick(M, W)
    with M.db() as conn:
        rows = conn.execute("SELECT * FROM war_income").fetchall()
    assert len(rows) == 1 and rows[0]["held"] == 5 and rows[0]["amount"] == 300_000


# ---------------- бот ----------------
def test_bot_reminds_once_and_respects_switch(client, M, W, monkeypatch):
    on, _ = mk(client, M, A)
    off, hoff = mk(client, M, A)
    online, _ = mk(client, M, A)
    old, _ = mk(client, M, A)
    assert client.post("/api/war/notify", json={"on": False}, headers=hoff).json()["notify"] is False
    M.live._seen.clear()                # все ушли из игры…
    M.live.seen(online)                 # …кроме одного
    with M.db() as conn:
        conn.execute("UPDATE player_activity SET online_until=NOW() - INTERVAL '1 hour' WHERE player_id = ANY(%s)", ([on, off],))
        conn.execute("UPDATE player_activity SET online_until=NOW() - INTERVAL '10 days' WHERE player_id=%s", (old,))
    W.at(2, 19, 40); tick(M, W)
    W.at(2, 19, 50); tick(M, W); tick(M, W)
    with M.db() as conn:
        rows = conn.execute("SELECT player_id, text FROM war_outbox").fetchall()
    assert [r["player_id"] for r in rows] == [on] and "через 15 минут" in rows[0]["text"] and A in rows[0]["text"]
    got = []
    monkeypatch.setattr(W.telegram_admin, "notify_user_threadsafe", lambda loop, pid, text, play=True: got.append(pid))
    assert W.send_outbox() == 1 and got == [on] and W.send_outbox() == 0


def test_lost_district_push_only_in_daytime(client, M, W):
    a, ha = mk(client, M, A)
    b, _ = mk(client, M, B)
    M.live._seen.clear()
    with M.db() as conn:
        conn.execute("UPDATE player_activity SET online_until=NOW() - INTERVAL '1 hour' WHERE player_id=%s", (b,))
    client.post("/api/war/target", json={"district": B}, headers=ha)
    W.at(2, 3)
    assert sell(M, a)["taken"]
    with M.db() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM war_outbox").fetchone()["n"] == 0
        conn.execute("DELETE FROM war_points"); conn.execute("DELETE FROM war_holders"); conn.execute("DELETE FROM war_events")
    W.at(2, 15)
    assert sell(M, a, 3)["need"] == 0
    with M.db() as conn:
        rows = conn.execute("SELECT player_id, kind FROM war_outbox").fetchall()
    assert [(r["player_id"], r["kind"]) for r in rows] == [(b, "lost")]


# ---------------- новые районы ----------------
def test_new_district_opens_when_city_grows(client, M, W):
    pid, h = mk(client, M, A)
    with M.db() as conn:
        conn.execute("""INSERT INTO district_members (player_id, city, district)
                        SELECT -g, %s, %s FROM generate_series(1, 38) g""", (CITY, A))
    tick(M, W)
    assert sum(d["open"] for d in client.get("/api/war", headers=h).json()["districts"]) == 3
    with M.db() as conn:
        conn.execute("INSERT INTO district_members (player_id, city, district) VALUES (-39, %s, %s)", (CITY, A))
    tick(M, W); tick(M, W)
    d = client.get("/api/war", headers=h).json()
    assert [x["name"] for x in d["districts"] if x["open"]] == [A, B, C, "Советский"]
    assert sum("открылся район «Советский»" in x for x in notes(M, pid)) == 1
    with M.db() as conn:
        conn.execute("DELETE FROM district_members WHERE player_id < 0")
    tick(M, W)
    assert d["opened"] == client.get("/api/war", headers=h).json()["opened"] == 4      # открытое не закрывается


# ---------------- бонусы ----------------
def test_parts_discount_matches_shop_and_workshop(client, M, W):
    pid, h = mk(client, M, B)                                # 🔧 запчасти −15%
    other, ho = mk(client, M, A)
    shop, base = client.get("/api/shop", headers=h).json(), client.get("/api/shop", headers=ho).json()
    assert shop["discount"] == 15 and base["discount"] == 0
    for mine, full in zip(shop["parts"] + shop["supplies"], base["parts"] + base["supplies"]):
        assert mine["price"] == W.sale_price(full["price"], 0.85) and mine["price"] <= full["price"]
    for item in (shop["parts"][0], shop["supplies"][0]):
        before = balance(M, pid)
        assert client.post("/api/shop/buy", json={"item": item["id"]}, headers=h).status_code == 200
        assert before - balance(M, pid) == item["price"]
    # район захвачен — скидка пропала
    client.post("/api/war/target", json={"district": B}, headers=ho)
    sell(M, other)
    W._cache.clear()
    assert client.get("/api/shop", headers=h).json()["discount"] == 0


def test_other_perks(client, M, W):
    with M.db() as conn:
        conn.execute("INSERT INTO war_cities VALUES (%s, 6)", (CITY,))
    skip, hs = mk(client, M, "Кировский")
    xp, _ = mk(client, M, "Авиастроительный")
    none, hn = mk(client, M, A)
    with M.db() as conn:
        assert W.perk(conn, skip) == "skip" and W.perk(conn, xp) == "xp" and W.perk(conn, none) == "buyers"
        assert M.skip_price(conn, skip, 36_000) == 6_000 and M.skip_price(conn, none, 36_000) == 10_000
        assert W.perk_k(conn, xp, "xp") == 1.25 and W.perk_k(conn, none, "xp") == 1.0
    assert W.buyer_k("wreck", 100_000, True) == 1.06 and W.buyer_k("wreck", 100_000, False) == 1.0
    assert W.buyer_k("rich", 1_000_000, False) == 1.02 and W.buyer_k("rich", 999_999, False) == 1.0
    assert W.buyer_k(None, 5_000_000, True) == 1.0


def test_buyers_perk_speeds_up_real_listing(client, M, W, monkeypatch):
    """Покупатели на объявление: с бонусом следующий приходит через 21–42 с, без него — через 30–60."""
    from datetime import datetime, timezone
    monkeypatch.setattr(M, "newbie_help", lambda *a: 0.0)      # без помощи новичкам
    waits = {}
    for district in (A, C):
        pid, _ = mk(client, M, district)
        car = market_car(M, 300_000, owner_id=pid, status="listed", city=CITY)
        got = []
        for _ in range(25):
            with M.db() as conn:
                conn.execute("DELETE FROM sale_listings WHERE player_id=%s", (pid,))
                conn.execute("""INSERT INTO sale_listings (player_id, car_id, price, created_at, views, favorites, active, next_views_at)
                                VALUES (%s,%s,300000,%s,0,0,1,NOW() + INTERVAL '1 hour')""", (pid, car, M.now()))
                M.process_live_activity(conn, pid)
                at = conn.execute("SELECT next_buyer_at FROM sale_listings WHERE player_id=%s", (pid,)).fetchone()["next_buyer_at"]
                got.append((M.parse_datetime(at) - datetime.now(timezone.utc)).total_seconds())
        waits[district] = got
    assert max(waits[A]) <= 42 and min(waits[A]) >= 19 and max(waits[C]) > 42


# ---------------- настоящая сделка ----------------
def test_real_deal_returns_war_result(client, M, W):
    pid, h = mk(client, M, A)
    car = market_car(M, 300_000, owner_id=pid, status="listed", purchase_price=250_000, city=CITY)
    with M.db() as conn:
        lid = conn.execute("""INSERT INTO sale_listings (player_id, car_id, price, created_at, views, favorites, active)
                              VALUES (%s,%s,300000,%s,0,0,1) RETURNING id""", (pid, car, M.now())).fetchone()["id"]
        chat = conn.execute("""INSERT INTO buyer_chats (player_id, listing_id, buyer_name, budget, offer, inspected, status, created_at,
                                                        patience, buyer_accepted)
                               VALUES (%s,%s,'Иван',300000,290000,1,'active',%s,5,1) RETURNING id""", (pid, lid, M.now())).fetchone()["id"]
    r = client.post("/api/buyer/deal", json={"chat_id": chat}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["war"]["power"] == 40 and r.json()["war"]["district"] == A


# ---------------- сезон ----------------
def test_season_prizes_for_teams(client, M, W):
    from app import empire as E
    a, ha = mk(client, M, A)
    quiet, _ = mk(client, M, A)
    b, _ = mk(client, M, B)
    season = E.season_now()["n"]
    last = (E.season_now()["end"] - timedelta(days=1)).date()
    with M.db() as conn:
        for d in (A, B, C):
            conn.execute("INSERT INTO war_points VALUES (%s,%s,%s,%s,500)", (CITY, d, A, last))
        for pid, d, pts in ((a, A, 400), (quiet, A, 10), (b, B, 60)):
            conn.execute("INSERT INTO season_points (season, city, district, player_id, points, sales) VALUES (%s,%s,%s,%s,%s,3)",
                         (season, CITY, d, pid, pts))
        W.settle_season(conn, season)
        assert int(M.progress.counters(conn, a)[0].get("city_king", 0)) == 1
    assert balance(M, a) == 1_000_000 + 3 * W.DISTRICT_PRIZE + W.COUNTRY_PRIZE
    assert balance(M, quiet) == 1_000_000 and balance(M, b) == 1_000_000
    ach = {x["id"]: x for x in client.get("/api/tasks", headers=ha).json()["achievements"]}
    assert ach["h_city"]["ready"]


def test_before_start_old_season_still_works(client, M, W, monkeypatch):
    """До понедельника: район выбран, бонус работает, но очки идут по старым правилам."""
    from app import empire as E
    monkeypatch.setattr(W, "WAR_SEASON", E.season_now()["n"] + 1)
    pid, h = mk(client, M, B)
    st = client.get("/api/state", headers=h).json()["empire"]["war"]
    assert st["on"] is False and st["need"] is False and st["perk_on"] and st["hour"] is None
    assert client.get("/api/shop", headers=h).json()["discount"] == 15
    car = market_car(M, 100_000, city="Сочи")
    from app import empire_routes as R
    with M.db() as conn:
        assert R.on_sale(conn, pid, car, 100_000, 0) is None
        row = conn.execute("SELECT city, points FROM season_points WHERE player_id=%s", (pid,)).fetchone()
        assert (row["city"], int(row["points"])) == ("Сочи", 10)
        assert conn.execute("SELECT COUNT(*) AS n FROM war_points").fetchone()["n"] == 0
    tick(M, W)
    with M.db() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM war_log").fetchone()["n"] == 0
    assert client.get("/api/season", headers=h).status_code == 200


# ---------------- экраны ----------------
def test_views_for_every_city_and_leaders(client, M, W):
    pid, h = mk(client, M, A)
    sell(M, pid)
    for city in M.world.CITIES:
        d = client.get("/api/war", params={"city": city}, headers=h).json()
        assert d["city"] == city and d["me"]["district"] == A and json.dumps(d)
        assert (d["districts"][0]["need"] is None) == (city != CITY)
    d = client.get("/api/war", headers=h).json()
    assert d["city"] == CITY and d["top"][0]["me"] and d["crew"][0]["today"] == 1 and d["teams"][0]["me"]
    rows = client.get("/api/leaders?board=season&scope=city", headers=h).json()["rows"]
    assert rows[0]["me"] and rows[0]["districts"] == 1
    card = client.get(f"/api/players/{pid}", headers=h).json()
    assert card["team"]["name"] == A and card["districts"] == [{"city": CITY, "name": A}]


def test_market_tick_with_war_has_no_errors(client, M, W, capsys):
    mk(client, M, A)
    W._last_tick = 0.0
    with M.db() as conn:
        M.market_tick(conn)
    out = capsys.readouterr().out
    assert "[EMPIRE TICK]" not in out and "[WAR" not in out, out


def test_owner_report(client, M, W):
    from app import admin
    pid, _ = mk(client, M, A)
    mk(client, M, B)
    sell(M, pid)
    text, err = admin.war_report()
    assert not err and "Выбрали район: <b>2</b>" in text and f"{A} — 1 чел." in text and "Сегодня продавали: <b>1</b>" in text


def test_new_map_is_visible_before_the_start(client, M, W, monkeypatch):
    """До понедельника экран «Районы» уже показывает команды и открытые районы, но войны ещё нет."""
    from app import empire as E
    monkeypatch.setattr(W, "WAR_SEASON", E.season_now()["n"] + 1)
    pid, h = mk(client, M, A)
    d = client.get("/api/war", headers=h).json()
    assert d["on"] is False and d["starts_at"] == W.war_start().isoformat()
    assert sum(x["open"] for x in d["districts"]) == W.OPEN_MIN and d["me"]["district"] == A and d["me"]["perk_on"]
    assert d["attacks"] == [] and any(r["me"] for r in d["crew"])
    monkeypatch.setattr(W, "WAR_SEASON", E.season_now()["n"])
    assert client.get("/api/war", headers=h).json()["on"] is True


def test_bumer_path_shows_where_the_team_stands(client, M, W):
    """Путь к «Бумеру»: видно, какая по счёту команда в стране и какой ты в ней; в конце сезона он едет лучшему."""
    from app import empire as E
    (a, ha), (b, hb), (c, hc) = mk(client, M, A), mk(client, M, A), mk(client, M, B)
    note = lambda h: next(p for p in client.get("/api/paths", headers=h).json()["paths"] if p["key"] == "e38")["note"]
    assert "Продай хотя бы одну машину" in note(ha)
    sell(M, a, 3), sell(M, b, 1), sell(M, c, 2)
    M.quests._teams.clear()
    assert "команда на 1 месте в стране, а ты в ней на 1-м" in note(ha) and "а ты в ней на 2-м" in note(hb)
    assert "команда на 2 месте в стране, а ты в ней на 1-м" in note(hc)
    s = E.season_now()["n"]
    with M.db() as conn:
        conn.execute("UPDATE season_points SET points=points+500 WHERE season=%s AND player_id IN (%s,%s)", (s, a, b))
        W.settle_season(conn, s)
        got = {r["player_id"] for r in conn.execute("SELECT player_id FROM museum WHERE legend='e38' AND player_id IN (%s,%s,%s)", (a, b, c)).fetchall()}
    assert got == {a}
