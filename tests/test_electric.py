"""Электрика: причины неисправностей, прозвонка мультиметром и ремонт наугад."""
import json

from app import electric as E
from conftest import needs_db, set_player


# ---------------- без базы: логика причин и замеров ----------------

def test_causes_are_stable_and_scenario_matches_defects():
    for car_id in range(1, 60):
        assert E.cause(car_id, E.NO_START) == E.cause(car_id, E.NO_START)
        sc = E.scenario(car_id, [E.LEAK])
        assert sc["leak"] > .3 and sc["rest"] < 12.3 and sc["starts"]
        assert sum(f["leak"] for f in sc["fuses"]) == 1
        ok = E.scenario(car_id, [])
        assert ok["rest"] >= 12.5 and ok["run"] >= 14 and ok["leak"] < .05 and ok["drop"] < .05
        assert not any(f["leak"] or f["blown"] for f in ok["fuses"])
        assert E.scenario(car_id, [E.CHARGE])["run"] < 12.5
        assert E.scenario(car_id, [E.GROUND])["drop"] > .5
        assert sum(f["blown"] for f in E.scenario(car_id, [E.FUSE])["fuses"]) == 1
        ns = E.scenario(car_id, [E.NO_START])
        assert not ns["starts"] and ns["run"] is None
        if E.cause(car_id, E.NO_START) == "battery":
            assert ns["rest"] < 11.2
        if E.cause(car_id, E.NO_START) == "fuse":
            assert sum(f["blown"] for f in ns["fuses"]) == 1
        found = E.findings(car_id, E.ALL)
        assert [f["defect"] for f in found] == E.ALL
        assert all(f["part"] in E.CANDIDATES[f["defect"]] for f in found)


def test_without_multimeter_inspection_sees_only_unknown(M):
    seen = M.visible_defects([E.LEAK, E.GROUND, "Изношена резина"], set())
    assert E.UNKNOWN in seen and E.LEAK not in seen and "Изношена резина" in seen
    assert E.LEAK in M.visible_defects([E.LEAK], {E.TOOL})
    # «не заводится» видно всем
    assert E.NO_START in M.visible_defects([E.NO_START], set())
    assert not M.car_drives({"hidden_defects": json.dumps([E.NO_START], ensure_ascii=False)})
    assert M.car_drives({"hidden_defects": "[]"})


# ---------------- с базой: прозвонка и ремонт ----------------

def own_car(M, pid, defects):
    with M.db() as conn:
        row = conn.execute("""
            INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status,
                              market_price, body, color, color_hex, hidden_defects, purchase_price)
            VALUES (%s, 'Тест Электро', 'Тест', 'Электро', 2008, 190000, 'Среднее', 400000, 320000, 'owned',
                    400000, 'sedan', 'Белый', '#e9ecef', %s, 300000)
            RETURNING id
        """, (pid, json.dumps(defects, ensure_ascii=False))).fetchone()
        return row["id"]


def give(M, pid, tools=(), parts=()):
    with M.db() as conn:
        for t in tools:
            conn.execute("INSERT INTO player_tools (player_id, tool, bought_at) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                         (pid, t, M.now()))
        for p in parts:
            conn.execute("""INSERT INTO player_parts (player_id, part, qty) VALUES (%s, %s, 1)
                            ON CONFLICT (player_id, part) DO UPDATE SET qty=player_parts.qty+1""", (pid, p))


@needs_db
def test_blind_repair_then_multimeter_shows_exact_part(client, M, player):
    pid, h = player
    set_player(M, pid, level=3, total_xp=400)
    car = own_car(M, pid, [E.LEAK])
    give(M, pid, tools=["ratchet", "s10"], parts=["battery", "relay"])
    before = client.get(f"/api/workshop/{car}", headers=h).json()
    g = next(x for x in before["groups"] if x["defect"] == E.LEAK)
    assert g["blind"] and sorted(j["part"] for j in g["jobs"]) == ["battery", "relay"]

    # новый аккумулятор наугад: деталь ушла, а утечка осталась
    r = client.post("/api/workshop/repair", json={"car_id": car, "job": "battery:e0"}, headers=h)
    assert r.status_code == 200, r.text
    assert not r.json()["fixed"] and "не помогло" in r.json()["message"]
    with M.db() as conn:
        assert E.LEAK in json.loads(conn.execute("SELECT hidden_defects FROM cars WHERE id=%s", (car,)).fetchone()["hidden_defects"])

    # без мультиметра прозвонить нельзя
    assert client.get(f"/api/electric/{car}", headers=h).status_code == 400
    give(M, pid, tools=["multimeter"])
    sc = client.get(f"/api/electric/{car}", headers=h).json()["scenario"]
    assert sc["leak"] > .3
    done = client.post(f"/api/electric/{car}/done", json={"pulls": 2}, headers=h).json()
    assert [f["part"] for f in done["found"]] == ["relay"] and done["xp"] > 0
    g = next(x for x in done["car"]["groups"] if x["defect"] == E.LEAK)
    assert not g["blind"] and [j["part"] for j in g["jobs"]] == ["relay"] and g["cause"]
    # второй раз опыт не дают
    assert client.post(f"/api/electric/{car}/done", json={"pulls": 1}, headers=h).json()["xp"] == 0

    r = client.post("/api/workshop/repair", json={"car_id": car, "job": "relay:e0"}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["fixed"]
    with M.db() as conn:
        assert E.LEAK not in json.loads(conn.execute("SELECT hidden_defects FROM cars WHERE id=%s", (car,)).fetchone()["hidden_defects"])


@needs_db
def test_no_start_repair_returns_value(client, M, player):
    pid, h = player
    set_player(M, pid, level=3, total_xp=400)
    car = own_car(M, pid, [E.NO_START])
    part = E.cause(car, E.NO_START)
    give(M, pid, tools=["ratchet", "s10", "multimeter"], parts=[part])
    with M.db() as conn:
        row = dict(conn.execute("SELECT * FROM cars WHERE id=%s", (car,)).fetchone())
    broken = M.car_value(row)
    client.post(f"/api/electric/{car}/done", json={}, headers=h)
    r = client.post("/api/workshop/repair", json={"car_id": car, "job": f"{part}:e{E.ALL.index(E.NO_START)}"}, headers=h)
    assert r.status_code == 200 and r.json()["fixed"], r.text
    with M.db() as conn:
        row = dict(conn.execute("SELECT * FROM cars WHERE id=%s", (car,)).fetchone())
    assert M.car_drives(row)
    assert M.car_value(row) > broken + M.PARTS[part]["price"]
