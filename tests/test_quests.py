"""Пути к легендам: у каждой свой способ, награда — один раз, уже полученную второй раз не дают."""
import pytest

from conftest import _ids, balance, needs_db, set_player

pytestmark = needs_db


@pytest.fixture
def me(client, M):
    pid = next(_ids)
    with M.db() as conn:
        conn.execute("DELETE FROM players WHERE id=%s", (pid,))
    h = {"X-Telegram-Init-Data": f"dev:{pid}"}
    assert client.get("/api/state", headers=h).status_code == 200
    set_player(M, pid, balance=50_000_000, level=30, home_city="Москва", city="Москва")
    with M.db() as conn:
        conn.execute("INSERT INTO player_property (player_id, city, kind, slots) VALUES (%s,'Москва','garage',3) ON CONFLICT DO NOTHING", (pid,))
    return pid, h


def paths(client, h):
    return {p["key"]: p for p in client.get("/api/paths", headers=h).json()["paths"]}


def act(client, h, what, code=200, **body):
    r = client.post(f"/api/paths/{what}", json=body, headers=h)
    assert r.status_code == code, r.text
    return r.json()


def museum(M, pid):
    with M.db() as conn:
        return {r["legend"] for r in conn.execute("SELECT legend FROM museum WHERE player_id=%s", (pid,)).fetchall()}


def test_every_path_is_shown(client, M, me):
    from app import empire as E
    p = paths(client, me[1])
    assert list(p) == ["detochkin", "vladivostok", "oom500", "w140", "smotra", "e38", "supra"] and all(k in E.LEGEND_BY_KEY for k in p)
    assert {x["state"] for x in p.values()} == {"open"} and all(x["name"] and x["text"] for x in p.values())
    assert client.post("/api/paths/claim", json={"key": "нет такого"}, headers=me[1]).status_code == 404
    for key in ("detochkin", "oom500", "w140", "smotra", "e38", "supra", "vladivostok"):         # даром ничего не отдаём
        assert client.post("/api/paths/claim", json={"key": key}, headers=me[1]).status_code == 400
    assert not museum(M, me[0])


def test_detochkin_gives_away_the_profit_of_ten_cars(client, M, me):
    pid, h = me
    with M.db() as conn:
        M.log_transaction(conn, pid, "sell", "Продажа: Старая", 900_000, profit=500_000)          # до начала — не считается
    act(client, h, "start", key="detochkin")
    act(client, h, "start", 400, key="detochkin")
    assert paths(client, h)["detochkin"]["sales"] == []
    with M.db() as conn:
        for i in range(12):
            M.log_transaction(conn, pid, "sell", f"Продажа: Машина {i}", 900_000, profit=99_999 if i == 11 else 150_000)
        ids = [r["id"] for r in conn.execute("SELECT id FROM transactions WHERE player_id=%s AND kind='sell' ORDER BY id", (pid,)).fetchall()]
    shown = paths(client, h)["detochkin"]["sales"]
    assert len(shown) == 6 and shown[0]["car"] == "Машина 10"
    act(client, h, "give", 400, id=ids[0])                                                       # старая
    act(client, h, "give", 400, id=ids[-1])                                                      # прибыль мала
    before = balance(M, pid)
    for n, i in enumerate(ids[1:10], 1):
        assert "message" in act(client, h, "give", id=i)
        act(client, h, "give", 400, id=i)                                                        # дважды одну не отдать
    assert balance(M, pid) == before - 9 * 150_000 and paths(client, h)["detochkin"]["lines"][0]["value"] == 9
    r = act(client, h, "give", id=ids[10])
    assert r["legend"] == "detochkin" and museum(M, pid) == {"detochkin"}
    assert paths(client, h)["detochkin"]["state"] == "done"
    act(client, h, "give", 400, id=ids[11])
    with M.db() as conn:
        car = conn.execute("SELECT legend, status FROM cars WHERE owner_id=%s", (pid,)).fetchone()
    assert car["legend"] == "detochkin" and car["status"] == "owned"


def test_garage_find_is_restored_and_goes_to_the_museum(client, M, me):
    pid, h = me
    set_player(M, pid, level=5)
    act(client, h, "start", 403, key="vladivostok")
    set_player(M, pid, level=9)
    before = balance(M, pid)
    act(client, h, "start", key="vladivostok")
    act(client, h, "start", 400, key="vladivostok")
    assert balance(M, pid) == before - 1_500_000
    with M.db() as conn:
        car = conn.execute("SELECT * FROM cars WHERE owner_id=%s", (pid,)).fetchone()
        assert M.garage_count(conn, pid) == 0                                                    # место в гараже не занимает
        conn.execute("UPDATE cars SET arrive_at=NULL WHERE id=%s", (car["id"],))
    assert client.post("/api/listings/create", json={"car_id": car["id"], "price": 3_000_000}, headers=h).status_code == 400
    act(client, h, "claim", 400, key="vladivostok")
    p = paths(client, h)["vladivostok"]
    assert p["state"] == "run" and p["lines"][1]["value"] == 0 and p["lines"][1]["goal"] == 6
    from app import quests as Q
    assert all(d in M.DEFECTS for d in Q.FIND_DEFECTS)
    with M.db() as conn:                                                                         # чиним настоящими работами мастерской
        row = dict(conn.execute("SELECT * FROM cars WHERE id=%s", (car["id"],)).fetchone())
        tools = set(M.SHOP_ITEMS)
        cls, news = M.car_class(row), []
        for job in M.repair_jobs(row):
            conn.execute("INSERT INTO player_parts (player_id, part, qty) VALUES (%s,%s,5) ON CONFLICT DO NOTHING",
                         (pid, list(M.part_keys(job["part"], cls))[0]))
            news.append(M.apply_job(conn, pid, row, job["id"], "install", tools).get("news"))
    assert news[-1] and not any(news[:-1])
    assert paths(client, h)["vladivostok"]["state"] == "ready"
    r = act(client, h, "claim", key="vladivostok")
    assert r["legend"] == "vladivostok" and museum(M, pid) == {"vladivostok"}
    with M.db() as conn:
        after = conn.execute("SELECT id, legend, quest, name, body_work FROM cars WHERE owner_id=%s", (pid,)).fetchall()
    assert len(after) == 1 and after[0]["id"] == car["id"] and after[0]["legend"] == "vladivostok" and after[0]["quest"] is None


def test_garage_find_becomes_ordinary_when_the_legend_came_from_the_auction(client, M, me):
    from app import admin
    pid, h = me
    act(client, h, "start", key="vladivostok")
    admin.give_legend(str(pid), "vladivostok")
    p = paths(client, h)["vladivostok"]
    assert p["state"] == "got" and "уже получена" in p["note"]
    with M.db() as conn:
        assert not conn.execute("SELECT 1 FROM cars WHERE owner_id=%s AND quest IS NOT NULL", (pid,)).fetchone()
        assert M.garage_count(conn, pid) == 1
    act(client, h, "claim", 400, key="vladivostok")


def test_engine_is_built_from_parts_of_wrecks(client, M, me):
    from app import quests as Q
    pid, h = me
    found = 0
    with M.db() as conn:
        for n in range(1, 40):
            text = Q.on_wreck(conn, pid, {"name": "Битая"})
            found += "Редкая деталь" in text
            if found == 5:
                break
        assert n <= 10                                                                           # пусто два раза подряд не бывает
        assert Q.on_wreck(conn, pid, {"name": "Битая"}) == ""                                    # всё собрано — больше не ищем
    p = paths(client, h)["oom500"]
    assert p["state"] == "ready" and all(x["have"] for x in p["parts"])
    before = balance(M, pid)
    r = act(client, h, "claim", key="oom500")
    assert r["legend"] == "oom500" and balance(M, pid) == before - 3_000_000
    act(client, h, "claim", 400, key="oom500")


def test_w140_for_penthouse_and_plate(client, M, me):
    pid, h = me
    from app import empire as E
    assert [E.plate_tier(p) for p in ("К274ТУ 36", "К274КК 36", "К001КА 36", "А123МР 77", "А001АА 77")] == [0, 2, 2, 3, 4]
    with M.db() as conn:
        conn.execute("UPDATE player_empire SET house='penthouse', plate='К274КК 36' WHERE player_id=%s", (pid,))
    act(client, h, "claim", 400, key="w140")
    with M.db() as conn:
        conn.execute("UPDATE player_empire SET plate='А123МР 77' WHERE player_id=%s", (pid,))
        assert "Шестисотый" in M.quests.on_status(conn, pid)
    assert paths(client, h)["w140"]["state"] == "ready"
    assert act(client, h, "claim", key="w140")["legend"] == "w140"


def _invite(M, pid, n):
    with M.db() as conn:
        for i in range(n):
            conn.execute("INSERT INTO referrals (invited_id, inviter_id, created_at, rewarded_at) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                         (pid * 100 + i, pid, M.now(), M.now()))


def test_ten_friends_bring_a_legend_even_if_it_is_already_there(client, M):
    from app import admin, empire as E
    for case in ("нет", "есть", "все"):
        pid = next(_ids)
        with M.db() as conn:
            conn.execute("DELETE FROM players WHERE id=%s", (pid,))
        h = {"X-Telegram-Init-Data": f"dev:{pid}"}
        client.get("/api/state", headers=h)
        have = {"нет": [], "есть": ["smotra"], "все": [lg["key"] for lg in E.AUCTION_LEGENDS]}[case]
        for key in have:
            admin.give_legend(str(pid), key)
        _invite(M, pid, 9)
        act(client, h, "claim", 400, key="smotra")
        _invite(M, pid, 10)
        assert paths(client, h)["smotra"]["state"] == "ready"
        before = balance(M, pid)
        r = act(client, h, "claim", key="smotra")
        got = museum(M, pid) - set(have)
        if case == "нет":
            assert got == {"smotra"}
        elif case == "есть":
            assert len(got) == 1 and r["legend"] in got
        else:
            assert not got and balance(M, pid) == before + 10_000_000
        act(client, h, "claim", 400, key="smotra")


def test_bumer_goes_to_the_best_player_of_the_best_team(client, M):
    from app import admin, quests as Q
    people = []
    for _ in range(3):
        pid = next(_ids)
        client.get("/api/state", headers={"X-Telegram-Init-Data": f"dev:{pid}"})
        people.append(pid)
    season = 9_000 + people[0] % 1000
    admin.give_legend(str(people[0]), "e38")
    with M.db() as conn:
        for pid, points in zip(people, (900, 700, 10)):
            conn.execute("""INSERT INTO season_points (season, city, district, player_id, points, sales, profit) VALUES (%s,'Казань','Центр',%s,%s,1,0)
                            ON CONFLICT DO NOTHING""", (season, pid, points))
        assert Q.on_season(conn, season, {"city": "Казань", "district": "Центр"}) == people[1]      # у первого он уже есть
        assert Q.on_season(conn, season, None) is None
        conn.execute("DELETE FROM season_points WHERE season=%s", (season,))
    assert museum(M, people[1]) == {"e38"} and not museum(M, people[2])


def test_saturday_is_the_day_of_supra(client, M, me):
    from datetime import datetime
    from app import empire as E
    p = paths(client, me[1])["supra"]
    at = datetime.fromisoformat(p["starts"]).astimezone(E.MSK)
    assert at.weekday() == 5 and at.hour == 20 and at > datetime.now(E.MSK)


def test_those_who_did_it_before_are_told_once(client, M, me):
    from app import quests as Q
    pid, _ = me
    _invite(M, pid, 10)
    with M.db() as conn:
        conn.execute("UPDATE player_empire SET house='penthouse', plate='А123МР 77' WHERE player_id=%s", (pid,))
        conn.execute("DELETE FROM notifications WHERE player_id=%s", (pid,))
        conn.execute("DELETE FROM app_settings WHERE key='paths_told'")
        Q.init_tables(conn)
        Q.init_tables(conn)
        texts = [r["message"] for r in conn.execute("SELECT message FROM notifications WHERE player_id=%s", (pid,)).fetchall()]
    assert len(texts) == 2 and any("Шестисотый" in t for t in texts) and any("10 друзей" in t for t in texts)
