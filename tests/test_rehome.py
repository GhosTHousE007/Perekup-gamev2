"""Переезд: смена постоянного города."""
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
    """Игрок из Москвы и ещё один рядом."""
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
