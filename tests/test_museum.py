"""Музей легенд: убранные легенды переезжают на замену, API отдаёт всё для 3D-зала."""
import json

from conftest import needs_db


def _stalin_car(M, pid, paid):
    """Старая легенда в гараже и на постаменте — как было до обновления."""
    with M.db() as conn:
        car = conn.execute("""
            INSERT INTO cars (owner_id, name, year, mileage, condition, price, min_price, status, seller_name, description,
                              hidden_defects, brand, model, body, gearbox, color, color_hex, city, owners, photos, tag,
                              market_price, purchase_price, known_defects, price_city, legend)
            VALUES (%s,'ЗИС-115С «Сталинский броневик»',1949,18000,'Отличное',250000000,250000000,'owned','Онлайн-торги','',
                    '[]','ЗИС','115С «Сталинский броневик»','sedan','Механика','Чёрный','#26282d','Москва',1,8,'',
                    250000000,%s,'[]','Москва','stalin')
            RETURNING id""", (pid, paid)).fetchone()["id"]
        conn.execute("INSERT INTO museum (player_id, legend, car_id, placed_at) VALUES (%s,'stalin',%s,%s)",
                     (pid, car, M.now()))
    return car


def _balance(M, pid):
    with M.db() as conn:
        return int(conn.execute("SELECT balance FROM players WHERE id=%s", (pid,)).fetchone()["balance"])


@needs_db
def test_retired_legend_moves_to_replacement_with_refund(client, M, player):
    from app import empire_routes as R
    pid, h = player
    car = _stalin_car(M, pid, 100_000_000)
    before = _balance(M, pid)
    with M.db() as conn:
        R.retire_legends(conn)
        row = conn.execute("SELECT legend, name, brand, market_price FROM cars WHERE id=%s", (car,)).fetchone()
        mus = {r["legend"] for r in conn.execute("SELECT legend FROM museum WHERE player_id=%s", (pid,)).fetchall()}
        R.retire_legends(conn)                           # второй раз ничего не меняет
    assert row["legend"] == "w140" and row["brand"] == "Mercedes-Benz" and int(row["market_price"]) == 40_000_000
    assert mus == {"w140"}
    assert _balance(M, pid) == before + 100_000_000 - 40_000_000

    m = client.get("/api/museum", headers=h).json()
    slot = m["slots"][5]
    assert slot["have"] and slot["key"] == "w140" and slot["restoring"] is False
    assert slot["m3d"]["hd"].startswith("legends/w140.bin") and slot["m3d"]["ld"].startswith("legends/w140_ld.bin")
    assert slot["m3d"]["credit"]["author"] == "Black Snow" and "CC BY" in slot["m3d"]["credit"]["license"]
    assert len(slot["placed"]) == 10 and m["count"] == 1
    assert m["legends_ready"] == 8 and m["total"] == 10
    assert all(not s["known"] for s in m["slots"][8:])


@needs_db
def test_retired_legend_goes_to_next_new_one_if_replacement_owned(client, M, player):
    from app import admin
    from app import empire_routes as R
    pid, h = player
    r, err = admin.give_legend(str(pid), "w140")
    assert r and not err
    car = _stalin_car(M, pid, 0)                         # подарок за сезон — компенсации нет
    before = _balance(M, pid)
    with M.db() as conn:
        R.retire_legends(conn)
        legend = conn.execute("SELECT legend FROM cars WHERE id=%s", (car,)).fetchone()["legend"]
        mus = sorted(r["legend"] for r in conn.execute("SELECT legend FROM museum WHERE player_id=%s", (pid,)).fetchall())
    assert legend != "w140" and legend != "stalin" and legend in {lg["key"] for lg in R.E.AUCTION_LEGENDS}
    assert mus == sorted(["w140", legend])
    assert _balance(M, pid) == before


@needs_db
def test_hidden_auction_lot_with_retired_legend_is_swapped(client, M):
    from app import empire_routes as R
    hour, _ = R.mp_hours()
    with M.db() as conn:
        row = R.mp_session(conn, hour)
        lots, old = json.loads(row["lots"]), row["lots"]
        lots[-1].update({"legend": "stalin", "name": "ЗИС-115С «Сталинский броневик»", "brand": "ЗИС"})
        conn.execute("UPDATE mp_sessions SET lots=%s WHERE hour=%s", (json.dumps(lots, ensure_ascii=False), hour))
        R.retire_legends(conn)
        got = json.loads(conn.execute("SELECT lots FROM mp_sessions WHERE hour=%s", (hour,)).fetchone()["lots"])
        conn.execute("UPDATE mp_sessions SET lots=%s WHERE hour=%s", (old, hour))
    last = got[-1]
    assert last["legend"] == "w140" and last["brand"] == "Mercedes-Benz" and last["value"] == 40_000_000


@needs_db
def test_guest_museum_counts_visit_and_hides_missing(client, M, player):
    from app import admin
    owner, _ = player
    admin.give_legend(str(owner), "oom500")
    guest = {"X-Telegram-Init-Data": "dev:" + str(owner + 1)}
    assert client.get("/api/state", headers=guest).status_code == 200
    m = client.get(f"/api/museum?pid={owner}", headers=guest).json()
    assert m["mine"] is False and m["visits"] >= 1
    s = m["slots"][1]
    assert s["have"] and s["m3d"] and s["m3d"]["hd"].startswith("legends/oom500.bin") and s["restoring"] is False
    assert s["plate"] == "ООМ 500"
    hidden = m["slots"][2]
    assert not hidden["have"] and hidden["name"] is None and hidden["where"] == "auction"


@needs_db
def test_dark_horse_cover_serves_its_own_model_without_name(client, M):
    """Под покрывалом «тёмной лошадки» — сама машина: зал берёт её модель по номеру лота, имени в ответе нет."""
    from app import empire as E, empire_routes as R
    hour, _ = R.mp_hours()
    with M.db() as conn:
        row = R.mp_session(conn, hour)
        lots, old = json.loads(row["lots"]), row["lots"]
        lots[-1].update({**E.legend_lot(E.LEGEND_BY_KEY["detochkin"]), "hidden": True, "legend": "detochkin"})
        conn.execute("UPDATE mp_sessions SET lots=%s WHERE hour=%s", (json.dumps(lots, ensure_ascii=False), hour))
    try:
        r = client.get(f"/api/mp/cover?hour={hour}&i={len(lots) - 1}")
        assert r.status_code == 200
        import gzip, os
        from app import assets
        want = os.path.join(assets.ROOT, "models", "legends", "detochkin_md.pk.gz")
        assert r.content == gzip.decompress(open(want, "rb").read())
        assert client.get(f"/api/mp/cover?hour={hour}&i=0").status_code == 404        # открытый лот — модель и так видна
        pub = E.mp_public(lots[-1])
        assert pub["hidden"] and pub["name"] == "Тёмная лошадка" and not pub["brand"] and not pub["model"]
    finally:
        with M.db() as conn:
            conn.execute("UPDATE mp_sessions SET lots=%s WHERE hour=%s", (old, hour))
    assert E.game_model_file("ВАЗ", "2101 «Копейка»") == "legends/kopeika_md.bin"
    assert E.game_model_file("BMW", "M5 E34 «ООМ 500»", "oom500") == "legends/oom500_md.bin"
    assert E.game_model_file("BMW", "5 серии E34") == "legends/oom500_md.bin"
    # без своей модели — самая похожая по форме и возрасту
    assert E.game_model_file("ВАЗ", "2107") == "legends/kopeika_md.bin"
    assert E.game_model_file("ВАЗ", "2114") == "bodies/samara.bin"
    assert E.game_model_file("Lada", "Веста", None, "sedan") == "bodies/priora.bin"
    assert E.game_model_file("Lada", "Vesta") == "e34.bin"                                   # кузов неизвестен
    assert E.game_model_file("Porsche", "911 GT3 RS", None, "coupe") == "bodies/p911rs.bin"
    # у остальных — общая модель по кузову; легковой минивэн отдельно от грузового фургона
    assert E.game_model_file("BMW", "X5 G05", None, "suv") == "bodies/suv.bin"
    assert E.game_model_file("Ferrari", "812 Superfast", None, "coupe") == "bodies/coupe.bin"
    assert E.game_model_file("Mercedes-Benz", "Sprinter", None, "van") == "bodies/van.bin"
    assert E.game_model_file("Toyota", "Alphard", None, "van") == "bodies/alphard.bin"
    assert E.game_model_file("Volkswagen", "Multivan T6", None, "van") == "bodies/minivan.bin"
    assert E.game_model_file("Skoda", "Octavia A7", None, "sedan") == "bodies/camry.bin"
    assert E.game_model_file("BMW", "5 серии E34", None, "sedan") == "legends/oom500_md.bin"


@needs_db
def test_new_legend_celebration_shows_once(client, M, player):
    """Выбил легенду — в состоянии игры она в new_legends (праздник «Новая легенда!»), после показа — больше нет."""
    from app import admin
    owner, headers = player
    admin.give_legend(str(owner), "oom500")
    st = client.get("/api/state", headers=headers).json()
    new = st["empire"]["new_legends"]
    assert [n["key"] for n in new] == ["oom500"]
    assert new[0]["plate"] == "ООМ 500" and new[0]["slot"] == 1 and new[0]["brand"] == "BMW"
    assert client.post("/api/museum/seen", json={"key": "oom500"}, headers=headers).json()["ok"]
    assert client.get("/api/state", headers=headers).json()["empire"]["new_legends"] == []
