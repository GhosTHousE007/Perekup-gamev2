"""Рынок легенд между игроками и переезд в другой город."""
from concurrent.futures import ThreadPoolExecutor

import pytest
from conftest import balance, needs_db, set_player


def new_player(client, M, pid, level=20, money=100_000_000, home="Москва"):
    h = {"X-Telegram-Init-Data": f"dev:{pid}"}
    assert client.get("/api/state", headers=h).status_code == 200
    set_player(M, pid, nickname=f"Рука{pid % 100000}", level=level, balance=money, home_city=home, city=home, place="home")
    with M.db() as conn:
        conn.execute("""INSERT INTO player_property (player_id, city, kind, slots, bought_at) VALUES (%s,%s,'garage',10,%s)
                        ON CONFLICT (player_id, city, kind) DO UPDATE SET slots=10""", (pid, home, M.now()))
    return pid, h


@pytest.fixture
def two(client, M, player):
    """Продавец и покупатель из одного города."""
    return new_player(client, M, player[0]), new_player(client, M, player[0] + 1)


def own_car(M, pid, price=1_000_000, city="Москва", **extra):
    with M.db() as conn:
        cid = conn.execute("""
            INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status, market_price, body, color,
                              color_hex, city, price_city, hidden_defects, known_defects, purchase_price, owners)
            VALUES (%s, 'Lada Vesta', 'Lada', 'Vesta', 2019, 60000, 'Хорошее', %s, %s, 'owned', %s, 'sedan', 'Белый', '#e9ecef', %s, %s, '[]', '[]', %s, 1)
            RETURNING id""", (pid, price, price, price, city, city, price)).fetchone()["id"]
        for k, v in extra.items():
            conn.execute(f"UPDATE cars SET {k}=%s WHERE id=%s", (v, cid))
        return cid


def car_row(M, cid):
    with M.db() as conn:
        return dict(conn.execute("SELECT * FROM cars WHERE id=%s", (cid,)).fetchone())


def legend(M, pid, key="w140"):
    """Легенда в музее игрока, как после торгов. Возвращает номер машины."""
    with M.db() as conn:
        M.empire_routes.grant_legend(conn, pid, key=key)
        return conn.execute("SELECT car_id FROM museum WHERE player_id=%s AND legend=%s", (pid, key)).fetchone()["car_id"]


def in_museum(M, pid, key="w140"):
    with M.db() as conn:
        row = conn.execute("SELECT car_id FROM museum WHERE player_id=%s AND legend=%s", (pid, key)).fetchone()
        return row and row["car_id"]


def market(client, h):
    return client.get("/api/hands", headers=h).json()


def sell(client, h, cid, price):
    return client.post("/api/hands/sell", headers=h, json={"car_id": cid, "price": price})


def buy(client, h, cid, price):
    return client.post("/api/hands/buy", headers=h, json={"car_id": cid, "price": price})


# ---------------------------------------------------------------- рынок легенд
@needs_db
def test_legend_moves_to_the_buyers_museum(client, M, two):
    (a, ha), (b, hb) = two
    cid = legend(M, a)
    set_player(M, b, home_city="Сочи", city="Сочи")
    with M.db() as conn:
        conn.execute("UPDATE player_empire SET car_id=%s WHERE player_id=%s", (cid, a))             # личная тачка продавца
        xp = [conn.execute("SELECT total_xp FROM players WHERE id=%s", (p,)).fetchone()["total_xp"] for p in (a, b)]
    assert [x["id"] for x in market(client, ha)["free"]] == [cid]
    assert sell(client, ha, cid, 60_000_000).status_code == 200
    mine = market(client, ha)
    assert mine["free"] == [] and mine["mine"][0]["price"] == 60_000_000 and cid not in [x["id"] for x in mine["items"]]
    ad = next(x for x in market(client, hb)["items"] if x["id"] == cid)
    assert ad["price"] == 60_000_000 and ad["worth"] == 40_000_000 and ad["nick"] == f"Рука{a % 100000}" and ad["story"]
    was = balance(M, a), balance(M, b)
    r = buy(client, hb, cid, 60_000_000)
    assert r.status_code == 200 and r.json()["slot"] is not None, r.text
    assert balance(M, b) == was[1] - 60_000_000 and balance(M, a) == was[0] + 57_000_000            # рынок берёт 5%
    car = car_row(M, cid)
    assert car["owner_id"] == b and car["status"] == "owned" and car["city"] == "Сочи" and car["arrive_at"] is None and car["purchase_price"] == 60_000_000
    assert in_museum(M, b) == cid and in_museum(M, a) is None
    with M.db() as conn:
        assert conn.execute("SELECT car_id FROM player_empire WHERE player_id=%s", (a,)).fetchone()["car_id"] is None
        M.heal_legends(conn)                                                                       # «лечение» музея не возвращает её продавцу
        rows = conn.execute("SELECT player_id, kind, amount, profit FROM transactions WHERE car_id=%s AND kind='p2p' ORDER BY amount", (cid,)).fetchall()
        assert [(t["player_id"], int(t["amount"]), t["profit"]) for t in rows] == [(b, -60_000_000, None), (a, 57_000_000, None)]
        assert [conn.execute("SELECT total_xp FROM players WHERE id=%s", (p,)).fetchone()["total_xp"] for p in (a, b)] == xp     # рейтинги так не накрутить
        assert "купил твою легенду" in conn.execute("SELECT message FROM notifications WHERE player_id=%s ORDER BY id DESC LIMIT 1", (a,)).fetchone()["message"]
    assert in_museum(M, a) is None and buy(client, ha, cid, 60_000_000).status_code == 404
    for h in (ha, hb):
        assert client.get("/api/state", headers=h).status_code == 200
    assert [d["money"] for d in market(client, hb)["deals"]] == [-60_000_000] and [d["money"] for d in market(client, ha)["deals"]] == [57_000_000]


@needs_db
def test_any_price_but_only_legends(client, M, two):
    (a, ha), (b, hb) = two
    cid = legend(M, a)
    for price in (1, 777, 999_999_999_999, 1_000_000_000_000):
        assert sell(client, ha, cid, price).status_code == 200, price
        assert market(client, ha)["mine"][0]["price"] == price
    assert sell(client, ha, cid, 0).status_code == 400 and sell(client, ha, cid, 1_000_000_000_001).status_code == 400
    plain = own_car(M, a)
    r = sell(client, ha, plain, 1_000_000)
    assert r.status_code == 400 and "только легенды" in r.json()["detail"]
    assert sell(client, hb, cid, 5).status_code == 404                                            # чужую не выставить
    assert sell(client, ha, cid, 1).status_code == 200                                            # и за рубль тоже можно
    was = balance(M, a), balance(M, b)
    assert buy(client, hb, cid, 1).status_code == 200
    assert (balance(M, a), balance(M, b)) == (was[0] + 1, was[1] - 1) and in_museum(M, b) == cid


@needs_db
def test_who_cannot_buy(client, M, two):
    (a, ha), (b, hb) = two
    cid = legend(M, a)
    sell(client, ha, cid, 40_000_000)
    assert buy(client, ha, cid, 40_000_000).status_code == 400                                    # свою не купить
    r = buy(client, hb, cid, 39_000_000)
    assert r.status_code == 409 and "40 000 000" in r.json()["detail"].replace("\u00a0", " ")       # цену показали старую
    set_player(M, b, level=4)
    assert client.get("/api/hands", headers=hb).status_code == 403
    set_player(M, b, level=5)
    assert buy(client, hb, cid, 40_000_000).status_code == 403                                    # дороже лимита уровня
    set_player(M, b, level=20, balance=1000)
    assert buy(client, hb, cid, 40_000_000).status_code == 400 and balance(M, b) == 1000
    set_player(M, b, balance=100_000_000)
    twin = legend(M, b)
    r = buy(client, hb, cid, 40_000_000)
    assert r.status_code == 400 and "уже есть" in r.json()["detail"]                              # вторую такую же не купить
    assert in_museum(M, a) == cid and in_museum(M, b) == twin and balance(M, b) == 100_000_000


@needs_db
def test_two_buyers_one_legend(client, M, player):
    a, ha = new_player(client, M, player[0])
    cid = legend(M, a)
    sell(client, ha, cid, 50_000_000)
    hs = [new_player(client, M, player[0] + 50_000_000 + i)[1] for i in range(6)]
    was = balance(M, a)
    with ThreadPoolExecutor(6) as ex:
        codes = list(ex.map(lambda h: buy(client, h, cid, 50_000_000).status_code, hs))
    assert sorted(codes) == [200] + [404] * 5
    assert balance(M, a) == was + 47_500_000


@needs_db
def test_mutual_deals_do_not_deadlock(client, M, two):
    (a, ha), (b, hb) = two
    x, y = legend(M, a, "w140"), legend(M, b, "e38")
    sell(client, ha, x, 10_000_000), sell(client, hb, y, 10_000_000)
    with ThreadPoolExecutor(2) as ex:
        assert list(ex.map(lambda z: buy(client, z[0], z[1], 10_000_000).status_code, [(hb, x), (ha, y)])) == [200, 200]
    assert in_museum(M, b, "w140") == x and in_museum(M, a, "e38") == y


@needs_db
def test_three_deals_a_day_between_the_same_two(client, M, two):
    (a, ha), (b, hb) = two
    for i, key in enumerate(("w140", "e38", "smotra", "supra")):
        cid = legend(M, a, key)
        sell(client, ha, cid, 1_000_000)
        r = buy(client, hb, cid, 1_000_000)
        assert r.status_code == (200 if i < 3 else 400), r.text
    assert "Завтра" in r.json()["detail"]
    assert client.post("/api/hands/unsell", headers=ha, json={"car_id": cid}).status_code == 200
    assert client.post("/api/hands/unsell", headers=ha, json={"car_id": cid}).status_code == 404
    assert [x["id"] for x in market(client, ha)["free"]] == [cid]


@needs_db
def test_new_price_does_not_bump_and_dead_ads_go_away(client, M, two):
    (a, ha), (b, hb) = two
    cid = legend(M, a)
    sell(client, ha, cid, 40_000_000)
    state = client.get("/api/state", headers=ha).json()
    assert next(c for c in state["garage"] if c["id"] == cid)["hands_price"] == 40_000_000
    with M.db() as conn:
        conn.execute("UPDATE p2p_ads SET listed_at=now() - interval '5 hours' WHERE car_id=%s", (cid,))
    assert "Новая цена" in sell(client, ha, cid, 45_000_000).json()["message"]
    with M.db() as conn:
        assert conn.execute("SELECT price FROM p2p_ads WHERE car_id=%s AND listed_at < now() - interval '4 hours'", (cid,)).fetchone()["price"] == 45_000_000
        conn.execute("UPDATE p2p_ads SET seller_id=%s WHERE car_id=%s", (b, cid))                   # объявление не того, у кого легенда
        M.hands.cleanup(conn)
        assert not conn.execute("SELECT 1 FROM p2p_ads WHERE car_id=%s", (cid,)).fetchone()


# ---------------------------------------------------------------- переезд
def plan(client, h, city):
    return client.get("/api/world/rehome", headers=h, params={"city": city})


def move(client, h, city, price, cars=True):
    return client.post("/api/world/rehome", headers=h, json={"city": city, "price": price, "cars": cars})


@needs_db
def test_move_takes_everything_along(client, M, two):
    (a, ha), _ = two
    with M.db() as conn:
        conn.execute("DELETE FROM player_property WHERE player_id=%s", (a,))
        conn.execute("INSERT INTO player_property (player_id, city, kind, slots, bought_at) VALUES (%s,'Москва','garage',6,%s), (%s,'Москва','workshop',0,%s)",
                     (a, M.now(), a, M.now()))
        conn.execute("INSERT INTO player_equipment (player_id, city, tool) VALUES (%s,'Москва','lift')", (a,))
        M.empire_routes.grant_legend(conn, a, key="w140")
    here, listed, far = own_car(M, a), own_car(M, a), own_car(M, a, city="Сочи")
    assert client.post("/api/listings/create", headers=ha, json={"car_id": listed, "price": 1_000_000}).status_code == 200
    sell(client, ha, in_museum(M, a), 90_000_000)                                                 # легенда на продаже всё равно переезжает с музеем
    p = plan(client, ha, "Казань").json()
    assert p["meets"] == 0 and p["price"] == 0 and p["garage"] == 6 and p["workshop"] and p["cars"] == ["Lada Vesta"] and p["legends"] == 1 and p["on_sale"] == ["Lada Vesta"]
    was = balance(M, a)
    r = move(client, ha, "Казань", 0)
    assert r.status_code == 200, r.text
    assert r.json()["home_city"] == "Казань" and balance(M, a) == was
    with M.db() as conn:
        me = conn.execute("SELECT home_city, city, place FROM players WHERE id=%s", (a,)).fetchone()
        assert (me["home_city"], me["city"], me["place"]) == ("Казань", "Казань", "home")
        assert {(x["city"], x["kind"], x["slots"]) for x in conn.execute("SELECT city, kind, slots FROM player_property WHERE player_id=%s", (a,)).fetchall()} \
            == {("Казань", "garage", 6), ("Казань", "workshop", 0)}
        assert conn.execute("SELECT city FROM player_equipment WHERE player_id=%s AND tool='lift'", (a,)).fetchone()["city"] == "Казань"
        assert conn.execute("SELECT city FROM cars WHERE owner_id=%s AND legend='w140'", (a,)).fetchone()["city"] == "Казань"
    assert car_row(M, here)["city"] == "Казань" and car_row(M, here)["arrive_at"] is not None
    assert car_row(M, listed)["city"] == "Москва" and car_row(M, far)["city"] == "Сочи"
    assert client.get("/api/state", headers=ha).status_code == 200 and client.get("/api/world", headers=ha).status_code == 200


@needs_db
def test_second_move_costs_money_and_waits_a_week(client, M, two):
    (a, ha), _ = two
    assert move(client, ha, "Москва", 0).status_code == 400
    assert move(client, ha, "Казань", 0, cars=False).status_code == 200
    r = move(client, ha, "Сочи", 500_000)
    assert r.status_code == 400 and "раз в неделю" in r.json()["detail"]
    with M.db() as conn:
        conn.execute("UPDATE players SET home_moved_at=now() - interval '8 days' WHERE id=%s", (a,))
    assert plan(client, ha, "Сочи").json()["price"] == 500_000
    assert move(client, ha, "Сочи", 0).status_code == 409                                         # цену показали старую
    was = balance(M, a)
    assert move(client, ha, "Сочи", 500_000).status_code == 200 and balance(M, a) == was - 500_000


@needs_db
def test_move_keeps_property_where_there_already_is_one(client, M, two):
    (a, ha), _ = two
    with M.db() as conn:
        conn.execute("DELETE FROM player_property WHERE player_id=%s", (a,))
        conn.execute("""INSERT INTO player_property (player_id, city, kind, slots, bought_at) VALUES
                        (%s,'Москва','garage',5,%s), (%s,'Казань','garage',3,%s), (%s,'Москва','workshop',0,%s), (%s,'Казань','workshop',0,%s)""", (a, M.now()) * 4)
        conn.execute("INSERT INTO player_equipment (player_id, city, tool) VALUES (%s,'Москва','lift')", (a,))
    p = plan(client, ha, "Казань").json()
    assert p["garage"] == 0 and p["workshop"] is False and sorted(p["stays"]) == ["garage", "workshop"]
    car = own_car(M, a)
    assert move(client, ha, "Казань", 0, cars=False).status_code == 200
    with M.db() as conn:
        assert {(x["city"], x["slots"]) for x in conn.execute("SELECT city, slots FROM player_property WHERE player_id=%s AND kind='garage'", (a,)).fetchall()} == {("Москва", 5), ("Казань", 3)}
        assert conn.execute("SELECT city FROM player_equipment WHERE player_id=%s AND tool='lift'", (a,)).fetchone()["city"] == "Москва"
    assert car_row(M, car)["city"] == "Москва"                                                    # машины оставил


@needs_db
def test_new_district_right_after_the_move(client, M, two):
    from app import empire as E
    (a, ha), _ = two
    pick = client.get("/api/war/pick", headers=ha).json()
    first = next(d["name"] for d in pick["districts"] if d.get("opened", True) and not d.get("locked"))
    assert client.post("/api/war/join", headers=ha, json={"district": first}).status_code == 200
    assert move(client, ha, "Казань", 0).status_code == 200
    pick = client.get("/api/war/pick", headers=ha).json()
    assert pick["city"] == "Казань" and all(d["wait"] == 0 for d in pick["districts"])
    codes = [client.post("/api/war/join", headers=ha, json={"district": d}).status_code for d in E.districts("Казань")[:1]]
    assert codes == [200]
