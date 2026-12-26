"""Тип кузова: от него зависят 3D-модель во всех сценах, фото в объявлении и фильтр рынка."""
from conftest import needs_db, set_player
from test_electric import own_car
from test_money import market_car


def body(M, car):
    with M.db() as conn:
        return conn.execute("SELECT body FROM cars WHERE id=%s", (car,)).fetchone()["body"]


@needs_db
def test_old_cars_get_the_catalogue_body_once(client, M, player):
    """После обновы у уже купленных машин — кузов из каталога; легенды и машины не из каталога не трогаем, второй раз — никого."""
    pid, _ = player
    mine = market_car(M, 900_000, owner_id=pid, status="owned", brand="Hongqi", model="H9", body="suv")
    legend = market_car(M, 900_000, owner_id=pid, status="owned", brand="BMW", model="X5 G05", body="sedan", legend="e38")
    other = market_car(M, 900_000, owner_id=pid, status="owned", body="coupe")
    with M.db() as conn:
        conn.execute("DELETE FROM war_log WHERE key='bodies-by-catalog'")
        M.war._done.discard("bodies-by-catalog")
        M.fix_bodies(conn)
    assert (body(M, mine), body(M, legend), body(M, other)) == ("sedan", "sedan", "coupe")
    with M.db() as conn:
        conn.execute("UPDATE cars SET body='suv' WHERE id=%s", (mine,))
        M.fix_bodies(conn)
    assert body(M, mine) == "suv"


@needs_db
def test_workshop_shows_the_real_colour_and_body(client, M, player):
    """В мастерской машина того же цвета, что в объявлении, и с моделью своего кузова."""
    pid, h = player
    set_player(M, pid, level=3, total_xp=400)
    car = own_car(M, pid, [])
    with M.db() as conn:
        conn.execute("UPDATE cars SET color='Зелёный', color_hex='#2e7d4f', body='wagon' WHERE id=%s", (car,))
    r = client.get(f"/api/workshop/{car}", headers=h).json()
    assert r["color"] == [0.18, 0.49, 0.31] and r["color_name"] == "Зелёный" and r["body_type"] == "wagon"


def test_every_car_has_a_packed_model():
    """Правила «какая модель у какой машины» сервер берёт из carmodel.js: у каждой машины каталога есть файл, и правил прочитано столько же, сколько написано."""
    import os, re
    from app import assets, car_catalog, empire as E
    js = open(os.path.join(assets.ROOT, "carmodel.js"), encoding="utf-8").read()
    block = js.split("const MAP = [", 1)[1].split("\n];", 1)[0]
    assert len(E.MODEL_RULES) == len(re.findall(r'/i, "\w+"\]', block)) > 60
    used = {E.game_model_file(c["brand"], c["model"], None, c["body"]) for c in car_catalog.CATALOG}
    missing = [f for f in used if not os.path.exists(os.path.join(assets.ROOT, "models", f.replace(".bin", ".pk.gz")))]
    assert not missing
    assert "e34.bin" in used and len(used) > 20
    assert E.game_model_file("Lamborghini", "Urus", None, "suv") == "bodies/suv.bin"            # не суперкар, а внедорожник
    assert E.game_model_file("Ferrari", "Purosangue", None, "suv") == "bodies/suv.bin"
