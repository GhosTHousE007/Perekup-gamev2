"""Ультразвуковая ванна: куплена в любом городе — работает на складе б/у, который один на все города."""
from conftest import balance, needs_db, set_player


@needs_db
def test_bath_bought_in_another_city_works(client, M, player):
    pid, h = player
    set_player(M, pid, balance=100_000, level=30, home_city="Москва", city="Казань")
    with M.db() as conn:
        for city in ("Москва", "Казань"):
            conn.execute("INSERT INTO player_property (player_id, city, kind, slots) VALUES (%s,%s,'workshop',1) ON CONFLICT DO NOTHING", (pid, city))
    owned = lambda: client.get("/api/storage", headers=h).json()["bath"]["owned"]
    assert not owned()
    assert client.post("/api/shop/buy", json={"item": "us_bath"}, headers=h).status_code == 200
    assert owned() and balance(M, pid) == 76_000
    assert client.post("/api/shop/buy", json={"item": "us_bath"}, headers=h).status_code == 400
    set_player(M, pid, city="Москва")
    assert owned() and client.post("/api/shop/buy", json={"item": "us_bath"}, headers=h).status_code == 400


@needs_db
def test_lost_baths_are_returned(client, M, player):
    pid, h = player
    set_player(M, pid, balance=0)
    with M.db() as conn:
        conn.execute("DELETE FROM app_settings WHERE key='bath_refund'")
        for city in ("Казань", "Сочи"):
            conn.execute("INSERT INTO player_equipment (player_id, city, tool) VALUES (%s,%s,'us_bath')", (pid, city))
            M.log_transaction(conn, pid, "shop", "Ультразвуковая ванна", -24_000)
        M.one_bath(conn)
        M.one_bath(conn)
    assert client.get("/api/storage", headers=h).json()["bath"]["owned"] and balance(M, pid) == 24_000
