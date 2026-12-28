"""Запчасти по цене машины и средний рынок: чем дороже машина, тем дороже деталь, и наоборот её не обмануть."""
import json
import random

import pytest

from app import body as B
from app import electric as E
from app import parts as P
from conftest import balance, needs_db, set_player

TOOLS = ["ratchet", "jack", "s8", "s10", "s13", "s16", "s17", "s19", "multimeter", "us_bath", "sander", "paint_gun", "polisher", "ir_lamp", "spotter"]


# ---------------- без базы: цены ----------------
def test_cheap_cars_keep_old_prices(M):
    for part, p in M.PARTS.items():
        assert M.part_price(part, 0) == p["price"] and M.part_title(part, 0) == M.part_title(part, 9) == p["title"]
    assert P.class_of(600_000) == P.class_of(999_999) == 0 and P.class_of(1_000_000) == 1
    assert P.class_of(0) == P.class_of(99_999) == 14 and P.class_of(100_000) == P.class_of(299_999) == 15 and P.class_of(400_000) == 16
    assert len(P.STEPS) + len(P.CHEAP) == len(P.LABELS) and P.STEPS == sorted(P.STEPS)
    assert set(P.SHARE) == set(M.PARTS), "у каждой детали должна быть своя доля"


def test_price_follows_the_car(M):
    # пример игрока: капот на машину за 500 миллионов больше не стоит 13 тысяч
    cls = P.class_of(500_000_000)
    assert 8_000_000 < M.part_price("hood", cls) < 20_000_000
    for part in M.PARTS:
        prices = [M.part_price(part, c) for c in range(len(P.STEPS))]
        assert prices == sorted(prices), part
        for c in range(3, len(P.STEPS)):
            if part not in P.GROW:
                assert prices[c] == pytest.approx(P.STEPS[c] * P.REF * P.SHARE[part], rel=.06), (part, c)
    assert {k for k, p in M.PARTS.items() if p["category"] == "Электрика"} | {"ignition_coil", "spark_plugs"} == set(P.GROW)


def test_small_parts_are_not_millions(M):
    """Жалоба игрока: аккумулятор, катушка и предохранитель на дорогой машине стоили больше миллиона."""
    top = len(P.STEPS) - 1
    for part in ("battery", "alternator", "relay", "fuse", "ground_strap", "ignition_coil", "spark_plugs"):
        assert M.part_price(part, top) < 1_000_000, part
    cls = P.class_of(100_000_000)
    assert M.part_price("fuse", cls) < 3_000 and M.part_price("ignition_coil", cls) < 30_000 and 30_000 < M.part_price("battery", cls) < 80_000


def test_part_never_gives_crazy_profit(M):
    """Деталь всегда окупается, но не возвращает больше шести своих цен (кроме «не заводится») — на любой машине дороже миллиона."""
    rng = random.Random(4)
    for price in (1_000_000, 1_900_000, 7_900_000, 45_000_000, 505_000_000, 990_000_000):
        for _ in range(250):
            car_id, defect = rng.randint(1, 10**7), rng.choice([d for d in M.DEFECTS if d not in M.UNFIXABLE] + [E.NO_START])
            car = {"id": car_id, "price": price, "hidden_defects": json.dumps([defect]), "elec_known": True, "city": None}
            jobs = M.repair_jobs(car)
            cost = sum(M.part_price(j["part"], M.car_class(car)) for j in jobs)
            gain = M.defect_loss(price, defect, jobs, car_id)
            assert cost * 1.45 <= gain <= (price if defect == E.NO_START else max(cost * 6.01, 150_000)), (price, defect, cost, gain)


def test_wreck_and_nostart_leave_profit_at_any_price(M):
    rng = random.Random(8)
    for market in (200_000, 700_000, 3_000_000, 38_000_000, 505_000_000):
        for _ in range(200):
            w = M.make_wreck(market, rng)
            if w:
                cost = M.wreck_public(w)["parts_cost"]
                assert w["asking"] + cost < w["full"] * .93 and w["asking"] >= w["full"] * .25
                assert w["loss"] >= 0 and w["full"] == int(market * .92)
            price, low = M.nostart_price(market, rng)
            assert low < price < market * .97 and price > market * .7


def test_keys(M):
    assert P.key("hood", 0) == "hood" and P.split("hood") == ("hood", 0)
    assert P.split(P.key("hood", 5)) == ("hood", 5)
    for bad in ("hood@99", "hood@0", "hood@-1", "hood@x"):
        assert P.split(bad)[1] is None, bad


def test_only_paint_costs_more_on_expensive_cars(M):
    """Краска под дорогую машину дороже, но не миллионы. Полировке краска не нужна — там только паста."""
    for price in (900_000, 45_000_000, 567_000_000, 5_000_000_000):
        assert P.paint_fee("polish", price) == P.paint_fee("haze", price) == 0
    assert all(P.paint_fee(f, 900_000) == 0 for f in P.PAINT_FLOWS)            # дешевле миллиона хватает банки из магазина
    assert 140_000 <= P.paint_fee("rust", 567_000_000) <= 160_000              # пример игрока: Aston Martin DB4 GT Zagato
    fees = [P.paint_fee("rust", x) for x in (2_000_000, 10_000_000, 50_000_000, 200_000_000, 1_000_000_000, 5_000_000_000)]
    assert fees == sorted(fees) and fees[0] < 2_000 and fees[1] < 7_000 and fees[-1] < 1_000_000
    assert P.PAINT_FLOWS == {f for f, (need, _) in B.FLOW_NEEDS.items() if "paint" in need}
    # скидка района не превращает бесплатное в «10 ₽»
    sale = M.war.sale_price
    assert sale(P.paint_fee("polish", 567_000_000), .85) == 0 and sale(40, .85) == 30 and sale(3, .85) == 10


# ---------------- с базой ----------------
def own_car(M, pid, price, defects=(), cond="Хорошее", wreck=None):
    with M.db() as conn:
        return conn.execute("""
            INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status,
                              market_price, body, color, color_hex, hidden_defects, purchase_price, wreck, city, price_city)
            VALUES (%s, 'Тест Гипер', 'Тест', 'Гипер', 2020, 12000, %s, %s, %s, 'owned',
                    %s, 'coupe', 'Белый', '#e9ecef', %s, %s, %s, 'Москва', 'Москва')
            RETURNING id
        """, (pid, cond, price, price, price, json.dumps(list(defects), ensure_ascii=False), int(price * .8),
              json.dumps(wreck, ensure_ascii=False) if wreck else None)).fetchone()["id"]


def ready(M, pid, money=3_000_000_000):
    set_player(M, pid, level=20, total_xp=90_000, balance=money)
    with M.db() as conn:
        for t in TOOLS:
            conn.execute("INSERT INTO player_tools (player_id, tool, bought_at) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING", (pid, t, M.now()))


def stock(M, pid):
    with M.db() as conn:
        return M.player_parts(conn, pid)


@needs_db
def test_cheap_part_does_not_fit_expensive_car(client, M, player):
    pid, h = player
    ready(M, pid)
    car = own_car(M, pid, 505_000_000, ["Трещина на лобовом стекле"])
    view = client.get(f"/api/workshop/{car}", headers=h).json()
    job = view["groups"][0]["jobs"][0]
    assert job["part"] == "windshield" and job["buy"] == "windshield@10" and job["price"] > 5_000_000 and job["qty"] == 0
    assert view["parts_for"] == "для машин 500 млн – 1 млрд ₽"

    # деталь для дешёвой машины на гиперкар не ставится
    assert client.post("/api/shop/buy", json={"item": "windshield"}, headers=h).status_code == 200
    assert client.get(f"/api/workshop/{car}", headers=h).json()["groups"][0]["jobs"][0]["qty"] == 0
    r = client.post("/api/workshop/repair", json={"car_id": car, "job": job["id"]}, headers=h)
    assert r.status_code == 400 and "для машин 500 млн" in r.json()["detail"]

    before = balance(M, pid)
    assert client.post("/api/shop/buy", json={"item": job["buy"]}, headers=h).status_code == 200
    assert before - balance(M, pid) == job["price"]
    r = client.post("/api/workshop/repair", json={"car_id": car, "job": job["id"]}, headers=h).json()
    assert r["fixed"] and job["price"] * 1.4 < r["gain"] < job["price"] * 6.1
    left = stock(M, pid)
    assert left.get("windshield") == 1 and "windshield@10" not in left

    # снятая деталь помнит, от какой она машины
    old = client.get("/api/storage", headers=h).json()["items"][0]
    assert old["part"] == "windshield" and old["price"] == M.part_price("windshield", 10) and "500 млн" in old["for"]
    before = balance(M, pid)
    client.post("/api/storage/sell", json={"id": old["id"]}, headers=h)
    assert balance(M, pid) - before == old["sell"] < old["price"] * .43


@needs_db
def test_old_stock_still_works_on_cheap_cars_and_restored_part_keeps_class(client, M, player):
    pid, h = player
    ready(M, pid)
    cheap = own_car(M, pid, 700_000, ["Не работает кондиционер"])
    with M.db() as conn:
        conn.execute("INSERT INTO player_parts VALUES (%s, 'ac_compressor', 1)", (pid,))              # запас до обновления
        conn.execute("""INSERT INTO player_old_parts (player_id, part, wear, car_name, created_at, cls)
                        VALUES (%s, 'hood', 30, 'Тест', %s, 7)""", (pid, M.now()))
    job = client.get(f"/api/workshop/{cheap}", headers=h).json()["groups"][0]["jobs"][0]
    assert job["qty"] == 1 and job["buy"] == "ac_compressor" and job["price"] == M.PARTS["ac_compressor"]["price"]
    assert client.post("/api/workshop/repair", json={"car_id": cheap, "job": job["id"]}, headers=h).json()["fixed"]

    old = next(x for x in client.get("/api/storage", headers=h).json()["items"] if x["part"] == "hood")
    assert client.post("/api/storage/restore", json={"id": old["id"]}, headers=h).status_code == 200
    assert stock(M, pid).get("hood@7") == 1 and "hood" not in stock(M, pid)


@needs_db
def test_shop_shows_prices_for_garage_cars_and_takes_parts_back(client, M, player):
    pid, h = player
    ready(M, pid)
    d = client.get("/api/shop", headers=h).json()
    assert d["cls"] == 0 and [c["cls"] for c in d["classes"]] == [0]                    # гараж пуст — базовые цены
    own_car(M, pid, 38_000_000)
    own_car(M, pid, 720_000)
    d = client.get("/api/shop?cls=6", headers=h).json()
    assert d["cls"] == 6 and [c["cls"] for c in d["classes"]] == [0, 6] and d["classes"][1]["cars"] == ["Тест Гипер"]
    hood = next(p for p in d["parts"] if p["id"] == "hood@6")
    assert hood["price"] == M.part_price("hood", 6) and hood["back"] == hood["price"] // 2
    assert client.get("/api/shop?cls=99", headers=h).json()["cls"] in (0, 6)

    # лишнюю деталь магазин берёт обратно за полцены, а чужую или несуществующую — нет
    assert client.post("/api/shop/return", json={"item": "hood@6"}, headers=h).status_code == 400
    client.post("/api/shop/buy", json={"item": "hood@6"}, headers=h)
    before = balance(M, pid)
    assert client.post("/api/shop/return", json={"item": "hood@6"}, headers=h).status_code == 200
    assert balance(M, pid) - before == hood["back"] and "hood@6" not in stock(M, pid)
    assert client.post("/api/shop/return", json={"item": "hood@6"}, headers=h).status_code == 400
    for bad in ("hood@77", "нет такой", "sup:paint"):
        assert client.post("/api/shop/return", json={"item": bad}, headers=h).status_code == 404
    assert client.post("/api/shop/buy", json={"item": "hood@77"}, headers=h).status_code == 404


def body_options(client, h, car):
    panels = client.get(f"/api/workshop/{car}", headers=h).json()["body"]["panels"]
    return [(p["key"], a, o) for p in panels for a, o in (p.get("options") or {}).items() if not o.get("disabled") and not o.get("part")]


def paint_paid(M, pid):
    with M.db() as conn:
        return [t["amount"] for t in conn.execute(
            "SELECT amount FROM transactions WHERE player_id=%s AND title LIKE 'Краска под машину%%' ORDER BY id", (pid,)).fetchall()]


@needs_db
def test_polish_is_free_and_paint_is_reasonable(client, M, player):
    pid, h = player
    ready(M, pid)
    with M.db() as conn:
        for s in B.SUPPLIES:
            conn.execute("INSERT INTO player_parts VALUES (%s, %s, 99)", (pid, B.SUP_KEY + s))
    polish = paint = None
    for _ in range(40):
        car = own_car(M, pid, 567_000_000, cond="Уставшее")
        for key, action, o in body_options(client, h, car):
            if o["flow"] in ("polish", "haze"):
                polish = polish or (car, key, action, o)
            else:
                paint = paint or (car, key, action, o)
        if polish and paint and polish[0] != paint[0]:
            break
        with M.db() as conn:
            conn.execute("UPDATE cars SET spot='garage' WHERE id=%s", (car,))
    M.guard.players.state.clear()         # машин перебрали много и быстро, живой игрок так не умеет

    def work(job):
        return client.post("/api/workshop/body", json={"car_id": job[0], "panel": job[1], "action": job[2], "quality": 100}, headers=h)

    # полировка: только паста, денег не берут
    assert polish[3]["fee"] == 0 and polish[3]["cost"] == B.supply_cost({"paste": 1}) < 200
    r = work(polish)
    assert r.status_code == 200, r.text
    assert paint_paid(M, pid) == []

    # покраска: краска под машину + обычные расходники по цене магазина
    opt = paint[3]
    assert opt["fee"] == 150_000 and opt["cost"] == opt["fee"] + B.supply_cost(opt["supplies"]) and opt["cost"] - opt["fee"] < 6_000
    set_player(M, pid, balance=1000)
    r = work(paint)
    assert r.status_code == 400 and "на краску: нужно 150 000" in r.json()["detail"] and balance(M, pid) == 1000
    set_player(M, pid, balance=1_000_000)
    r = work(paint)
    assert r.status_code == 200, r.text
    assert paint_paid(M, pid) == [-150_000]


@needs_db
def test_average_market_is_the_price_buyers_use(client, M, player):
    """«Средний рынок» в объявлении — не картинка: после покупки машина столько и стоит."""
    pid, h = player
    ready(M, pid)
    with M.db() as conn:
        conn.execute("UPDATE players SET home_city=NULL, city=NULL WHERE id=%s", (pid,))
        car = conn.execute("""
            INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status, seller_name, market_price,
                              body, color_hex, hidden_defects, city, price_city, expires_at, listed_at)
            VALUES (NULL, 'Тест Рынок', 'Тест', 'Рынок', 2015, 90000, 'Хорошее', 930000, 800000, 'market', 'Олег', 1000000,
                    'sedan', '#ffffff', '[]', 'Москва', 'Москва', NOW() + INTERVAL '5 hours', NOW()) RETURNING id""").fetchone()["id"]
    ad = client.get(f"/api/market/car/{car}", headers=h).json()
    assert ad["avg"] == 1_000_000 and ad["price"] == 930_000 and "market_price" not in ad
    row = next(c for c in client.get("/api/listings?q=Тест Рынок&v=2", headers=h).json()["items"] if c["id"] == car)
    assert row["avg"] == 1_000_000
    client.post("/api/chat/open", json={"car_id": car}, headers=h)
    client.post("/api/inspect", json={"car_id": car}, headers=h)
    r = client.post("/api/buy", json={"car_id": car}, headers=h)
    assert r.status_code == 200, r.text
    mine = next(c for c in client.get("/api/state", headers=h).json()["garage"] if c["id"] == car)
    assert mine["avg"] == mine["worth"] == 1_000_000 and mine["purchase_price"] == 930_000
    assert not {"wreck", "price_city", "body_work", "repairs_done"} & set(mine)
    with M.db() as conn:
        assert M.car_value(dict(conn.execute("SELECT * FROM cars WHERE id=%s", (car,)).fetchone())) == 1_000_000
    own = client.get(f"/api/market/car/{car}", headers=h).json()
    assert own["mine"] and own["avg"] == 1_000_000 and own["bought"] == 930_000


@needs_db
def test_worth_counts_only_what_player_knows(client, M, player):
    pid, h = player
    ready(M, pid)
    car = own_car(M, pid, 10_000_000, ["Изношена резина", "Скручен пробег"])
    with M.db() as conn:
        conn.execute("UPDATE cars SET known_defects=%s WHERE id=%s", (json.dumps(["Изношена резина"], ensure_ascii=False), car))
    mine = next(c for c in client.get("/api/state", headers=h).json()["garage"] if c["id"] == car)
    assert mine["defects"] == ["Изношена резина"]
    assert 9_300_000 < mine["worth"] < mine["avg"] == 10_000_000          # про скрутку игрок не знает — и мы не подсказываем


@needs_db
def test_special_listings_are_repriced_once(client, M, player):
    with M.db() as conn:
        conn.execute("DELETE FROM war_log WHERE key='parts-electric-only'")
        w = M.make_wreck(40_000_000)
        w.update(asking=1_000_000, loss=1)
        ids = [conn.execute("""
            INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status, seller_name, market_price, tag, wreck,
                              body, color_hex, hidden_defects, city, price_city, expires_at, listed_at)
            VALUES (NULL, 'Тест Особая', 'Тест', 'Особая', 2015, 90000, 'Хорошее', 1000000, 900000, 'market', 'Олег', 40000000, %s, %s,
                    'sedan', '#ffffff', '[]', 'Москва', 'Москва', NOW() + INTERVAL '5 hours', NOW()) RETURNING id""", (tag, wr)).fetchone()["id"]
               for tag, wr in (("wreck", json.dumps(w, ensure_ascii=False)), ("nostart", None))]
        M.war._done.discard("parts-electric-only")
        M.reprice_special(conn)
        rows = [conn.execute("SELECT price, min_price, wreck FROM cars WHERE id=%s", (i,)).fetchone() for i in ids]
        assert 20_000_000 < rows[0]["price"] < 34_000_000 and json.loads(rows[0]["wreck"])["asking"] == rows[0]["price"]
        assert 32_000_000 < rows[1]["price"] < 39_000_000 and all(r["min_price"] < r["price"] for r in rows)
        M.reprice_special(conn)
        assert conn.execute("SELECT price FROM cars WHERE id=%s", (ids[0],)).fetchone()["price"] == rows[0]["price"]
        conn.execute("UPDATE cars SET status='gone' WHERE id = ANY(%s)", (ids,))


def test_bucket_is_not_eaten_by_repairs(M):
    """«Ведро» за 40 тысяч с поломками не стоит полцены, а ремонт дешевле, чем он вернёт."""
    rng = random.Random(3)
    for price in (25_000, 45_000, 99_000, 150_000, 290_000, 310_000, 590_000):
        for _ in range(200):
            car_id, defect = rng.randint(1, 10**7), rng.choice([d for d in M.DEFECTS if d not in M.UNFIXABLE])
            car = {"id": car_id, "price": price, "hidden_defects": json.dumps([defect]), "elec_known": True, "city": None}
            cost = sum(M.part_price(j["part"], M.car_class(car)) for j in M.repair_jobs(car))
            lost = price - M.car_value(car)
            assert lost <= price * .23 and cost < lost, (price, defect, cost, lost)


def test_newbie_help_fades(M):
    assert M.newbie_k(1, 50_000) > M.newbie_k(.5, 50_000) > M.newbie_k(0, 50_000) == 1
    assert M.newbie_k(1, 5_000_000) == 1


@needs_db
def test_first_car_sells(client, M, player):
    """Жалоба игрока: купил за 40, выставил за 60 — и никто не пишет."""
    pid, h = player
    with M.db() as conn:
        assert M.newbie_help(conn, pid) == 1
    car = own_car(M, pid, 48_000, ["Изношена резина", "Горит Check Engine"], cond="Среднее")
    assert client.get("/api/state", headers=h).json()["newbie_sales"] == 10
    r = client.post("/api/listings/create", json={"car_id": car, "price": 60_000}, headers=h)
    assert r.status_code == 200, r.text
    for _ in range(25):
        with M.db() as conn:
            conn.execute("UPDATE sale_listings SET next_buyer_at=NOW() - INTERVAL '1 second' WHERE car_id=%s", (car,))
            M.process_live_activity(conn, pid)
    with M.db() as conn:
        offers = [r["offer"] for r in conn.execute("""SELECT bc.offer FROM buyer_chats bc JOIN sale_listings sl ON sl.id=bc.listing_id
                                                      WHERE sl.car_id=%s""", (car,)).fetchall()]
    assert offers and max(offers) > 48_000 * .8 * 1.2


@needs_db
def test_car_dearer_than_a_billion_sells(client, M, player):
    """Жалоба игрока: машина дороже миллиарда не выставляется на продажу."""
    pid, h = player
    car = own_car(M, pid, 1_500_000_000)
    ask = lambda price, how="create": client.post(f"/api/listings/{how}", json={"car_id": car, "price": price}, headers=h)
    for bad in (0, -5, 100_000_000_001):
        assert ask(bad).status_code == 400, bad
    r = ask(1_650_000_000)
    assert r.status_code == 200, r.text
    assert ask(1_600_000_000, "edit").json()["price"] == 1_600_000_000 and ask(10 ** 12, "edit").status_code == 400
    mine = client.get("/api/my-listings", headers=h).json()
    assert [x["price"] for x in mine] == [1_600_000_000]
    for _ in range(40):
        with M.db() as conn:
            conn.execute("UPDATE sale_listings SET next_buyer_at=NOW() - INTERVAL '1 second' WHERE car_id=%s", (car,))
            M.process_live_activity(conn, pid)
    with M.db() as conn:
        chats = conn.execute("""SELECT bc.id, bc.offer FROM buyer_chats bc JOIN sale_listings sl ON sl.id=bc.listing_id
                                WHERE sl.car_id=%s ORDER BY bc.offer DESC""", (car,)).fetchall()
    assert chats and chats[0]["offer"] > 1_000_000_000
    chat, price = chats[0]["id"], 1_550_000_000
    was = balance(M, pid)
    with M.db() as conn:
        conn.execute("UPDATE buyer_chats SET inspected=1, buyer_accepted=1, offer=%s, budget=%s WHERE id=%s", (price, price, chat))
    r = client.post("/api/buyer/deal", json={"chat_id": chat}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["price"] == price and balance(M, pid) >= was + price       # сверху может лечь награда за первую продажу
    with M.db() as conn:
        assert [t["amount"] for t in conn.execute("SELECT amount FROM transactions WHERE player_id=%s AND kind='sell'", (pid,)).fetchall()] == [price]


@needs_db
def test_base_part_from_old_stock_fits_a_bucket(client, M, player):
    pid, h = player
    ready(M, pid)
    car = own_car(M, pid, 60_000, ["Не работает кондиционер"])
    with M.db() as conn:
        conn.execute("INSERT INTO player_parts VALUES (%s, 'ac_compressor', 1)", (pid,))
    job = client.get(f"/api/workshop/{car}", headers=h).json()["groups"][0]["jobs"][0]
    assert job["qty"] == 1 and job["buy"] == "ac_compressor@14" and job["price"] < 5_000
    assert client.post("/api/workshop/repair", json={"car_id": car, "job": job["id"]}, headers=h).json()["fixed"]
    assert not stock(M, pid).get("ac_compressor")


@needs_db
def test_part_from_lada_never_becomes_a_hypercar_part(client, M, player):
    """Жалоба игрока: снял предохранитель с Лады, а на складе он стоит как на гиперкар."""
    pid, h = player
    ready(M, pid)
    lada = own_car(M, pid, 700_000, [E.FUSE])
    hyper = own_car(M, pid, 1_500_000_000, [E.FUSE])
    with M.db() as conn:
        conn.execute("UPDATE cars SET elec_diag=%s WHERE id = ANY(%s)", (pid, [lada, hyper]))
    jobs = client.get(f"/api/workshop/{lada}", headers=h).json()["groups"][0]["jobs"]
    for j in jobs:
        r = client.post("/api/workshop/repair", json={"car_id": lada, "job": j["id"], "mode": "remove"}, headers=h)
        assert r.status_code == 200, r.text
    old = client.get("/api/storage", headers=h).json()["items"]
    assert len(old) == len(jobs)
    for o in old:
        assert o["price"] == M.PARTS[o["part"]]["price"] and o["sell"] < o["price"] and o["for"] == "для машин 600 тыс. – 1 млн ₽"
    # восстановленная — тоже только на свой класс машин
    for o in old:
        if o["can_restore"]:
            assert client.post("/api/storage/restore", json={"id": o["id"]}, headers=h).status_code == 200
    client.post("/api/shop/buy", json={"item": "fuse"}, headers=h)
    view = client.get(f"/api/workshop/{hyper}", headers=h).json()
    for j in view["groups"][0]["jobs"]:
        assert j["qty"] == 0 and j["price"] < 40_000
        assert client.post("/api/workshop/repair", json={"car_id": hyper, "job": j["id"]}, headers=h).status_code == 400


@needs_db
def test_parts_bought_by_mistake_price_are_refunded(client, M, player):
    pid, h = player
    ready(M, pid, 100_000_000)
    with M.db() as conn:
        conn.execute("DELETE FROM war_log WHERE key='parts-cheap-window'")
        M.war._done.discard("parts-cheap-window")
        for part, paid in (("gearbox_kit", 4_150_000), ("brake_disc", 2_900_000)):          # первая — за копейки, вторая — по честной цене
            conn.execute("INSERT INTO player_parts VALUES (%s, %s, 1)", (pid, P.key(part, 10)))
            M.log_transaction(conn, pid, "shop", f"Запчасть: {M.part_name(part, 10)}", -paid)
        M.undo_cheap_parts(conn)
        M.undo_cheap_parts(conn)
    assert not stock(M, pid).get("gearbox_kit@10") and stock(M, pid)["brake_disc@10"] == 1
    assert balance(M, pid) == 104_150_000
