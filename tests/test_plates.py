"""Номера: шансы пресса, кейс, перебить знак, рынок между игроками и с обычными людьми, машины, лот дня, заказы, альбом."""
import base64
import json
import os
import random
import re
import shutil
import subprocess
from datetime import timedelta

import pytest

from conftest import ROOT, balance, needs_db, set_player
from app import plates as P

STATIC = os.path.join(ROOT, "app/static")
PLAIN = "М583ЕТ 45"                      # ничем не примечательный номер


# ---------------------------------------------------------------------
# Без базы: разбор, оценка, шансы
# ---------------------------------------------------------------------
def test_numbers_are_parsed_and_priced():
    tier = lambda n: P.appraise(n)["tier"]
    assert tier("А777АА 77") == 6 and tier(PLAIN) == 0 and tier("О777РЕ 86") == 4
    assert P.value_of("А777АА 77") > P.value_of("А777АА 45") > P.value_of("А777ВЕ 45") > P.value_of("А776ВЕ 45")
    for bad in ("ООМ 500", "Ю001ЯЯ 77", "А000АА 77", "А777АА 20", "12-34 МОК", "DXB A 7", "просто текст"):       # легенды музея и чужие номера на рынок не попадают
        assert P.parse(bad) is None and P.appraise(bad) is None and P.value_of(bad) == 0
    rng = random.Random(9)
    for i in range(700):                                                       # множители чека сходятся с ценой на табло
        v = P.view(P.of_tier(rng, i % 7))
        mult = P.BASE
        for m in v["marks"]:
            mult *= m["x"]
        p = P.parse(v["num"])
        assert abs(min(mult, P.VALUE_MAX) - v["value"]) <= mult * .12 + 10 and v["tier"] == i % 7 == P.tier_of(P.score_of(p["l"], p["d"])) and v["sell"] < v["value"]


def test_region_multiplies_the_price_and_the_press():
    """Регион не меняет рейтинг, зато умножает цену номера — и во столько же раз цену печати."""
    for reg, x in P.REG_X.items():
        assert 1 <= x <= 3 and P.press_cost(reg) == P.PRESS_COST * x
        a, b = P.appraise(f"М583ЕТ {reg}"), P.appraise(PLAIN)
        assert a["tier"] == b["tier"] == 0 and .8 * x < a["value"] / b["value"] < 1.25 * x * 1.4
    assert P.REG_X["777"] == max(P.REG_X.values()) and P.press_cost() == P.PRESS_COST
    rng = random.Random(6)
    assert all(P.parse(P.of_tier(rng, t, "05"))["reg"] == "05" for t in range(7) for _ in range(20))


def test_combinations_are_many_and_real():
    """Комбинаций сотни, у каждой есть живой пример, а серии «под машину» — для машин, которые есть в игре."""
    from app import car_catalog
    names = [f"{t['brand']} {t['model']}" for t in car_catalog.CATALOG]
    for s, v in P.SERIES.items():
        assert len(s) == 3 and set(s) <= set(P.L) and s not in P.BAD and v[1] > 1
        assert len(v) == 2 or any(re.search(v[2], n) for n in names), s
    assert all(len(d) == 3 and 0 < int(d) < 1000 for d in P.NUMBERS) and all(n in P.REGION.values() for v in P.HOMELAND.values() for n in v)
    c = P.combos()
    assert c["total"] > 600 and len(c["digits"]) > 250 and len(c["letters"]) > 150 and len(c["regions"]) == len(P.REGION)
    for row in c["mix"]:                                                       # у связок примеры — номера, где они и правда есть
        num = row["ex"] if " " in row["ex"] else f"{row['ex']} 45"
        assert any(t == row["t"] or (row["t"].startswith("Буквы под свой") and t.endswith(": свой регион")) for t, _ in P.appraise(num)["marks"]), row
    for row in c["letters"]:
        assert row["t"] in [t for t, _ in P.letter_marks(row["ex"])], row
    for row in c["digits"]:
        assert any(t.startswith(row["t"]) for t, _ in P.digit_marks(row["ex"])), row


def test_drop_follows_the_promised_odds():
    """Проценты на экране — те самые, по которым печатает пресс."""
    assert len(P.DROP) == len(P.TIERS) and abs(sum(P.DROP) - 1) < 1e-9 and P.DROP == sorted(P.DROP, reverse=True)
    rng, n = random.Random(1), 60_000
    got = [P.roll(rng) for _ in range(n)]
    for t, x in enumerate(P.DROP):
        assert abs(got.count(t) / n - x) < 4 * (x * (1 - x) / n) ** .5 + 1e-4, (t, got.count(t) / n)
        assert all(P.appraise(P.of_tier(rng, t))["tier"] == t for _ in range(50))


def test_blat_run_is_limited_but_there_are_enough_of_them():
    assert P.BLAT_ALL == sum(P.LIMIT.values()) == 10_000 and set(P.LIMIT) == set(range(P.BLAT, len(P.TIERS)))
    for t, n in P.LIMIT.items():                                               # разных номеров хватает, чтобы набрать тираж
        assert P.table().count(t) * len(P.REGION) > n * 5


@pytest.mark.parametrize("reg", [None, "777", "77", "78", "97", "95", "05", "07", "23", "16", "50", "55", "12", "15", "21", "11", "45"])
def test_press_is_never_a_money_machine(reg):
    """Куда ни продавай напечатанное — скупщику, на рынке, вместе с машиной, — печатать в среднем в минус. С любым регионом."""
    rng, n = random.Random(4), 1500
    mean = sum(x * sum(P.value_of(P.of_tier(rng, t, reg)) for _ in range(n)) / n for t, x in enumerate(P.DROP))
    best = max(P.DEALER, P.BUYER_MAX * (1 - P.FEE), P.CAR_K, P.CAR_K_MATCH)
    assert mean * best < P.press_cost(reg) and mean * P.DEALER > .45 * P.press_cost(reg), mean


def test_nobody_gets_rich_on_one_plate():
    """У цены номера есть потолок, а у машины — доля, которую он может к ней добавить."""
    assert max(map(P.value_of, ("Е777КХ 777", "А777АА 777", "О777ОО 77", "Х001ХХ 777", "В001МВ 77"))) <= P.VALUE_MAX <= 2_500_000
    assert sum(s["money"] for s in P.SETS) <= 2_500_000 and sum(s["xp"] for s in P.SETS) <= 4_500


def test_hit_costs_more_than_it_gives_on_average():
    rng = random.Random(3)
    for num in [P.of_tier(rng, t, reg) for t in range(7) for reg in (None, "77", "45") for _ in range(6)]:
        for c in P.hits(num):
            res = P.outcomes(num, c["i"])
            assert len(res) == c["n"] and num not in res and all(sum(a != b for a, b in zip(num, x)) == 1 for x in res)
            assert c["best_value"] == max(map(P.value_of, res))
            # удар в среднем не приносит денег, даже если каждый номер продавать в масть
            assert (sum(map(P.value_of, res)) / len(res) - P.value_of(num)) * P.CAR_K_MATCH <= c["cost"] * 1.01


def test_car_takes_a_good_plate_but_not_for_any_money():
    add, why, capped = P.car_bonus("К777КК 16", 1_000_000, "Lada", "Приора")
    assert add == 100_000 and capped and not why
    add, why, _ = P.car_bonus("Р911СВ 45", 20_000_000, "Porsche", "911 Turbo S")
    assert why and P.value_of("Р911СВ 45") < add <= P.value_of("Р911СВ 45") * 1.11       # в масть — чуть дороже оценки
    assert P.match("В500МВ 45", "BMW", "M5 F90") and P.car_bonus(PLAIN, 900_000, "Lada", "Гранта")[0] == 0


# ---------------------------------------------------------------------
# С базой
# ---------------------------------------------------------------------
@pytest.fixture
def R(M):
    from app import plates_routes
    return plates_routes


@pytest.fixture
def rich(player, M):
    pid, h = player
    set_player(M, pid, balance=100_000_000, level=30, home_city="Москва", city="Москва")
    return pid, h


def get(client, h, what, code=200):
    r = client.get(f"/api/plates{what}", headers=h)
    assert r.status_code == code, r.text
    return r.json()


def act(client, h, what, code=200, **body):
    r = client.post(f"/api/plates/{what}", json=body, headers=h)
    assert r.status_code == code, r.text
    return r.json()


def give(M, R, pid, num=None, tier=None, **kw):
    """Положить номер в кейс: заданный или любой свободный нужной ступени."""
    with M.db() as conn:
        num = num or R.fresh(conn, lambda: P.of_tier(random, tier))
        conn.execute("DELETE FROM plates WHERE num=%s", (num,))
        return int(R.add_plate(conn, pid, num, **kw)["id"]), num


def only(monkeypatch, tier):
    """Пресс, который печатает номера одного рейтинга: чтобы редкая удача не ломала проверку."""
    monkeypatch.setattr(P, "roll", lambda rng: tier)


def own_car(M, pid, price=5_000_000, brand="Тест", model="Седан", **extra):
    with M.db() as conn:
        cid = conn.execute("""INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status, market_price, body, color, color_hex, city, plate)
                              VALUES (%s,%s,%s,%s,2015,90000,'Хорошее',%s,%s,'owned',%s,'sedan','Белый','#e9ecef','Москва',%s) RETURNING id""",
                           (pid, f"{brand} {model}", brand, model, price, price, price, PLAIN)).fetchone()["id"]
        for k, v in extra.items():
            conn.execute(f"UPDATE cars SET {k}=%s WHERE id=%s", (v, cid))
        return cid


@needs_db
def test_press_needs_level_two(client, M, player):
    pid, h = player
    assert get(client, h, "")["open"] is False
    act(client, h, "press", 403, n=1, free=True)
    set_player(M, pid, level=2)
    home = get(client, h, "")
    assert home["open"] and home["free"] == home["free_max"] == 3 and home["odds"] == P.DROP and home["cost"] == P.PRESS_COST
    act(client, h, "press", 400, n=3)


@needs_db
def test_press_takes_money_and_the_dealer_takes_the_rest(client, M, R, rich, monkeypatch):
    pid, h = rich
    only(monkeypatch, 1)
    cost = P.PRESS_COST
    a = act(client, h, "press", n=1)
    first = a["tray"][0]
    assert a["cost"] == cost and a["balance"] == balance(M, pid) == 100_000_000 - cost and first["tier"] == 1 and not first["kept"] and len(a["cells"]) == 6
    b = act(client, h, "press", n=5)
    assert len(b["tray"]) == 5 and b["sold"] == first["sell"]
    assert balance(M, pid) == 100_000_000 - 6 * cost + b["sold"]
    with M.db() as conn:                                                       # десятки нажатий — одна строка в банке
        rows = conn.execute("SELECT title, amount FROM transactions WHERE player_id=%s AND kind='plates'", (pid,)).fetchall()
    assert [r["title"] for r in rows] == ["Пресс: 6 номеров"] and int(rows[0]["amount"]) == balance(M, pid) - 100_000_000


@needs_db
def test_own_region_costs_its_multiplier(client, M, R, rich, monkeypatch):
    pid, h = rich
    only(monkeypatch, 0)
    act(client, h, "press", 400, n=1, reg="20")                                # такого региона нет
    a = act(client, h, "press", n=5, reg="77")
    assert a["cost"] == 5 * P.press_cost("77") == 125_000 and {t["reg"] for t in a["tray"]} == {"77"}
    b = act(client, h, "press", n=1, reg="45", free=True)                      # бесплатные заготовки — без выбора региона
    assert b["cost"] == P.press_cost("45") and b["free"] == 3 and b["tray"][0]["reg"] == "45"
    c = get(client, h, "/combos")
    assert "77" in c["home"] and c["total"] == P.combos()["total"]


@needs_db
def test_blat_plates_run_out(client, M, R, rich, monkeypatch):
    """Блатных на всю игру столько, сколько обещано: кончились — пресс печатает козырные, сдал скупщику — место освободилось."""
    pid, h = rich
    with M.db() as conn:
        used = R.blat_used(conn)
    monkeypatch.setattr(P, "LIMIT", {**P.LIMIT, 5: used[5] + 1})
    only(monkeypatch, 5)
    a = act(client, h, "press", n=1)
    assert a["tray"][0]["tier"] == 5 and a["serial"] == sum(used.values()) + 1 and a["tray"][0]["kept"]
    b = act(client, h, "press", n=1)
    assert b["tray"][0]["tier"] == 3 and b["serial"] is None
    act(client, h, "sell", refs=[str(a["tray"][0]["kept"])])
    assert act(client, h, "press", n=1)["tray"][0]["tier"] == 5


@needs_db
def test_leaders_count_blat_plates(client, M, R, rich, player):
    pid, h = rich
    for t in (4, 5, 6, 3, 1):
        ref, num = give(M, R, pid, tier=t)
    best = max((x for x in get(client, h, "/mine")["items"]), key=lambda x: x["value"])
    R.R._boards.drop()
    d = client.get("/api/leaders?board=plates", headers=h).json()
    assert d["boards"]["plates"] == "Номера" and d["me"]["value"] == 3 and d["me"]["plate"] == best["num"]
    assert [r["value"] for r in d["rows"]] == sorted((r["value"] for r in d["rows"]), reverse=True) and all(r["value"] > 0 for r in d["rows"])
    assert client.get(f"/api/players/{pid}", headers=h).json()["blat"] == 3


@needs_db
def test_free_blanks_end_and_last_money_is_safe(client, M, R, player, monkeypatch):
    pid, h = player
    only(monkeypatch, 0)
    set_player(M, pid, balance=40_000, level=2)
    for left in (2, 1, 0):
        assert act(client, h, "press", n=1, free=True)["free"] == left
    act(client, h, "press", 400, n=1, free=True)
    set_player(M, pid, balance=35_000)
    before = balance(M, pid)
    assert "Не спускай последнее" in act(client, h, "press", 400, n=1)["detail"]
    act(client, h, "press", 400, n=5)                                          # на пять сразу денег нет
    assert balance(M, pid) == before


@needs_db
def test_keep_sell_and_full_case(client, M, R, rich, monkeypatch):
    pid, h = rich
    only(monkeypatch, 2)
    t = act(client, h, "press", n=1)["tray"][0]
    kept = act(client, h, "keep", ref="t0")["item"]
    assert kept["num"] == t["num"] and get(client, h, "")["tray"][0]["kept"] == kept["id"]
    pid_id, _ = give(M, R, pid, tier=3)
    with M.db() as conn:
        conn.execute("UPDATE plate_players SET slots=2 WHERE player_id=%s", (pid,))
    act(client, h, "press", n=1)
    assert "Кейс полный" in act(client, h, "keep", 400, ref="t0")["detail"]
    slots = act(client, h, "expand")["slots"]
    assert slots == 12
    act(client, h, "keep", ref="t0")
    was, item = balance(M, pid), next(x for x in get(client, h, "/mine")["items"] if x["id"] == pid_id)
    assert act(client, h, "sell", refs=[str(pid_id)])["money"] == item["sell"] and balance(M, pid) == was + item["sell"]
    act(client, h, "sell", 404, refs=[str(pid_id)])
    assert act(client, h, "sell", below=4)["n"] == 2 and get(client, h, "/mine")["items"] == []


@needs_db
def test_hit_changes_one_sign_three_times_at_most(client, M, R, rich):
    pid, h = rich
    ref, num = give(M, R, pid, tier=1)
    for i in range(3):
        cells = get(client, h, f"/cells?ref={ref}")
        c = cells["cells"][i]
        act(client, h, "hit", 409, ref=str(ref), cell=c["i"], cost=c["cost"] + 1)
        was = balance(M, pid)
        r = act(client, h, "hit", ref=str(ref), cell=c["i"], cost=c["cost"])
        assert balance(M, pid) == was - c["cost"] and sum(a != b for a, b in zip(num, r["item"]["num"])) == 1 and r["item"]["hits"] == i + 1
        num = r["item"]["num"]
    c = get(client, h, f"/cells?ref={ref}")["cells"][0]
    assert "Металл" in act(client, h, "hit", 400, ref=str(ref), cell=c["i"], cost=c["cost"])["detail"]


@needs_db
def test_deal_between_players(client, M, R, rich, player):
    from conftest import _ids
    a, ha = rich
    b = next(_ids)
    hb = {"X-Telegram-Init-Data": f"dev:{b}"}
    assert client.get("/api/state", headers=hb).status_code == 200
    set_player(M, b, balance=50_000_000, level=4)
    ref, num = give(M, R, a, tier=3, paid=100_000)
    v = P.value_of(num)
    act(client, ha, "list", 400, ref=str(ref), price=v * 4)
    act(client, ha, "list", 400, ref=str(ref), price=v // 5)
    price = P.nice(v * 1.2)
    act(client, ha, "list", ref=str(ref), price=price)
    act(client, ha, "sell", 404, refs=[str(ref)])                              # с рынка скупщику не сдать
    ad = next(x for x in get(client, hb, "/market")["items"] if x["id"] == ref)
    assert ad["price"] == price and not ad["npc"]
    act(client, hb, "buy", 403, id=ref, price=price)                           # у игроков — с пятого уровня
    set_player(M, b, level=5)
    act(client, ha, "buy", 400, id=ref, price=price)
    act(client, hb, "buy", 409, id=ref, price=price - 1000)
    was_a, was_b = balance(M, a), balance(M, b)
    act(client, hb, "buy", id=ref, price=price)
    assert balance(M, b) == was_b - price and balance(M, a) == was_a + price - int(price * P.FEE)
    act(client, hb, "buy", 404, id=ref, price=price)
    assert [x["num"] for x in get(client, hb, "/mine")["items"]] == [num] and get(client, ha, "/mine")["items"] == []
    with M.db() as conn:
        assert "купил твой номер" in conn.execute("SELECT message FROM notifications WHERE player_id=%s ORDER BY id DESC LIMIT 1", (a,)).fetchone()["message"]
    assert {s["say"] for s in get(client, hb, f"/story?num={num}")["story"]} == {"купил"}


@needs_db
def test_npc_haggles_once(client, M, R, rich):
    pid, h = rich
    with M.db() as conn:
        R._ads.drop()
        conn.execute("DELETE FROM plates WHERE state='npc'")
        for _ in range(12):
            R.new_npc(conn)
    items = [x for x in get(client, h, "/market")["items"] if x["npc"]]
    assert len(items) == 12 and all(x["seller"] and x["text"] for x in items)
    x = items[0]
    r = act(client, h, "haggle", id=x["id"], off=5)
    assert r["result"] in ("yes", "mid", "no") and r["price"] <= x["price"]
    act(client, h, "haggle", 400, id=x["id"], off=5)
    was = balance(M, pid)
    act(client, h, "buy", id=x["id"], price=r["price"])
    assert balance(M, pid) == was - r["price"]
    act(client, h, "buy", 404, id=x["id"], price=r["price"])


@needs_db
def test_buyers_come_and_bargain(client, M, R, rich, monkeypatch):
    pid, h = rich
    cheap, n1 = give(M, R, pid, tier=2)
    dear, n2 = give(M, R, pid, tier=2)
    act(client, h, "list", ref=str(cheap), price=P.nice(P.value_of(n1) * .6))
    act(client, h, "list", ref=str(dear), price=P.nice(P.value_of(n2) * 1.1))
    monkeypatch.setattr(R.random, "random", lambda: .5)
    with M.db() as conn:
        conn.execute("UPDATE plates SET next_at=NOW() - INTERVAL '1 minute' WHERE owner_id=%s", (pid,))
    was = balance(M, pid)
    R.tick()
    price = P.nice(P.value_of(n1) * .6)
    assert balance(M, pid) == was + price - int(price * P.FEE)                 # дешевле оценки — забрали сразу
    d = get(client, h, "/market")
    assert [(s["num"], s["money"]) for s in d["sales"]] == [(n1, price - int(price * P.FEE))]
    mine = d["mine"]
    assert [x["id"] for x in mine] == [dear] and len(mine[0]["offers"]) == 1   # за дорогой — предложили свою цену
    with M.db() as conn:                                                       # о проданной мелочи говорим, о каждом предложении на неё — нет
        said = [r["message"] for r in conn.execute("SELECT message FROM notifications WHERE player_id=%s AND message LIKE %s", (pid, "%номер%")).fetchall()]
    assert len(said) == 1 and "купил твой номер" in said[0]
    o = mine[0]["offers"][0]
    more = act(client, h, "offer", id=o["id"], act="more")
    assert more["result"] == "more" and o["offer"] <= more["offer"] <= P.value_of(n2)
    was = balance(M, pid)
    got = act(client, h, "offer", id=o["id"], act="yes")
    assert balance(M, pid) == was + got["money"] == was + more["offer"] - int(more["offer"] * P.FEE)
    act(client, h, "offer", 404, id=o["id"], act="yes")


@needs_db
def test_plate_goes_to_a_car_and_leaves_with_it(client, M, R, rich):
    pid, h = rich
    car = own_car(M, pid)
    ref, num = give(M, R, pid, tier=3)
    garage = lambda: next(c for c in client.get("/api/state", headers=h).json()["garage"] if c["id"] == car)
    before = garage()
    assert before["plate"]["num"] == PLAIN
    fit = next(c for c in get(client, h, f"/fit?id={ref}")["cars"] if c["id"] == car)
    r = act(client, h, "mount", id=ref, car_id=car)
    after = garage()
    assert r["add"] == fit["add"] == after["plate"]["add"] > 0 and after["plate"]["num"] == num
    assert abs(after["avg"] - before["avg"] - r["add"]) <= before["avg"] * .02                    # средняя цена машины выросла на номер
    act(client, h, "list", 400, ref=str(ref), price=P.value_of(num))                              # с машины на рынок сразу нельзя
    act(client, h, "unmount", car_id=car)
    assert garage()["plate"] is None and next(x for x in get(client, h, "/mine")["items"] if x["id"] == ref)["state"] == "own"
    act(client, h, "mount", id=ref, car_id=car)
    with M.db() as conn:
        conn.execute("UPDATE cars SET status='listed' WHERE id=%s", (car,))
    act(client, h, "unmount", 400, car_id=car)                                                    # выставленной машине номер не меняем
    with M.db() as conn:
        R.on_sold(conn, pid, car)
    assert get(client, h, "/mine")["items"] == []


@needs_db
def test_bought_car_keeps_its_plate(client, M, R, rich):
    """Номер в объявлении и номер купленной машины — один и тот же, и хорошему находится место в альбоме."""
    pid, h = rich
    car = own_car(M, pid, plate="", brand="Toyota", model="Camry XV70")
    with M.db() as conn:
        conn.execute("UPDATE cars SET plate=NULL WHERE id=%s", (car,))
        row = dict(conn.execute("SELECT * FROM cars WHERE id=%s", (car,)).fetchone())
        shown = R.car_plate(row)
    assert shown and shown == R.car_plate(row)
    g = next(c for c in client.get("/api/state", headers=h).json()["garage"] if c["id"] == car)
    with M.db() as conn:
        saved = conn.execute("SELECT plate FROM cars WHERE id=%s", (car,)).fetchone()["plate"]
    assert g["plate"]["num"] == saved and P.parse(saved)["d"] == P.parse(shown)["d"]


@needs_db
def test_every_number_is_single(client, M, R, rich, player):
    pid, _ = rich
    _, num = give(M, R, pid, tier=4)
    with M.db() as conn:
        assert R.add_plate(conn, pid + 1, num) is None and R.taken(conn, [num]) == {num}
        other = R.fresh(conn, lambda: P.of_tier(random, 0))
        assert all(R.fresh(conn, lambda: random.choice([num, other])) == other for _ in range(5))


@needs_db
def test_personal_plate_gives_status(client, M, R, rich):
    pid, h = rich
    ref, num = give(M, R, pid, tier=4)
    status = lambda: client.get("/api/status/shop", headers=h).json()["status"]
    before = status()["prestige"]
    act(client, h, "personal", id=ref)
    s = status()
    assert s["plate"] == num and s["prestige"] > before
    act(client, h, "sell", 404, refs=[str(ref)])
    act(client, h, "personal", id=None)
    assert status()["plate"] is None and status()["prestige"] == before


@needs_db
def test_old_plate_is_worth_what_was_paid(client, M, R, rich):
    """Номер, купленный в «Статусе» до рынка, скупщик берёт от цены покупки, а не от новой оценки."""
    pid, h = rich
    with M.db() as conn:
        conn.execute("DELETE FROM plates WHERE num='А001АА 77'")
        ref = int(R.add_plate(conn, pid, "А001АА 77", paid=500_000, cap=500_000, src="old", hits=3)["id"])
    x = next(i for i in get(client, h, "/mine")["items"] if i["id"] == ref)
    assert x["old"] and x["value"] == 500_000 and x["sell"] == P.dealer_price("А001АА 77", 500_000) <= 500_000
    act(client, h, "list", 400, ref=str(ref), price=20_000_000)
    act(client, h, "hit", 400, ref=str(ref), cell=0, cost=1)


@needs_db
def test_lot_of_the_day(client, M, R, rich):
    from conftest import _ids
    a, ha = rich
    b = next(_ids)
    hb = {"X-Telegram-Init-Data": f"dev:{b}"}
    client.get("/api/state", headers=hb)
    for p in (a, b):
        set_player(M, p, balance=4_000_000_000, level=10)
    with M.db() as conn:
        conn.execute("DELETE FROM plate_lots")
        R._lot.drop()
    lot = get(client, ha, "/market")["lot"]
    assert lot["now"] is None and lot["next"] == lot["start"]
    n = lot["num"]
    act(client, ha, "bid", 409, price=lot["next"] - 1, num=n)
    act(client, ha, "bid", 409, price=lot["next"], num="А001АА 77" if n != "А001АА 77" else "В001ВВ 77")     # лот сменился, пока палец летел к кнопке
    assert balance(M, a) == 4_000_000_000
    act(client, ha, "bid", price=lot["next"], num=n)
    act(client, ha, "bid", 400, price=lot["next"] * 2, num=n)                  # сам себя не перебиваешь
    assert balance(M, a) == 4_000_000_000 - lot["next"]
    up = get(client, hb, "/market")["lot"]
    assert up["now"] == lot["next"] < up["next"] and not up["mine"]
    act(client, hb, "bid", price=up["next"], num=n)
    assert balance(M, a) == 4_000_000_000 and balance(M, b) == 4_000_000_000 - up["next"]          # перебили — деньги вернулись
    with M.db() as conn:
        conn.execute("UPDATE plate_lots SET day='2026-01-01', ends_at=NOW() - INTERVAL '1 second'")
    R.tick()
    R.tick()
    assert [(x["num"], x["paid"]) for x in get(client, hb, "/mine")["items"]] == [(lot["num"], up["next"])] and balance(M, b) == 4_000_000_000 - up["next"]
    assert get(client, ha, "/market")["lot"]["num"] != lot["num"]


@needs_db
def test_order_pays_value_and_bonus_once(client, M, R, rich):
    pid, h = rich
    o = R.orders_for(pid, R.progress.today_key(), "Москва")[0]
    rng = random.Random(5)
    num = next(n for n in (P.make("".join(rng.choices("АВЕКМНОРСТУХ", k=3)), "%03d" % rng.randint(1, 999), rng.choice(["77", "99", "45", "52"])) for _ in range(200_000)) if R.order_fits(o, n))
    ref, _ = give(M, R, pid, num)
    wrong, _ = give(M, R, pid, next(n for n in (PLAIN, "Т864КХ 52", "Р390НУ 45") if not R.order_fits(o, n)))
    shown = get(client, h, "/orders")["orders"][0]
    assert str(ref) in [f["ref"] for f in shown["fits"]] and str(wrong) not in [f["ref"] for f in shown["fits"]]
    act(client, h, "order", 400, slot=0, ref=str(wrong))
    was = balance(M, pid)
    assert act(client, h, "order", slot=0, ref=str(ref))["money"] == P.value_of(num) + shown["bonus"] == balance(M, pid) - was
    again, _ = give(M, R, pid, num)
    act(client, h, "order", 400, slot=0, ref=str(again))


@needs_db
def test_album_pays_once(client, M, R, rich):
    pid, h = rich
    s = P.SETS[0]
    act(client, h, "album/claim", 400, id=s["id"])
    with M.db() as conn:
        for k, _ in s["items"]:
            conn.execute("INSERT INTO plate_marks (player_id, mark) VALUES (%s,%s) ON CONFLICT DO NOTHING", (pid, k))
    view = next(x for x in get(client, h, "/album")["sets"] if x["id"] == s["id"])
    assert view["ready"] and view["n"] == view["of"]
    was = balance(M, pid)
    act(client, h, "album/claim", id=s["id"])
    act(client, h, "album/claim", 400, id=s["id"])
    assert balance(M, pid) == was + s["money"]


@needs_db
def test_market_ads_show_the_same_plate(client, M, R, rich):
    """На фото в списке, в объявлении и на встрече — один и тот же номер."""
    pid, h = rich
    with M.db() as conn:
        cid = conn.execute("""INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status, market_price, listed_at, expires_at, body, color, color_hex, city)
                              VALUES (NULL,'Тест Купе','Тест','Купе',2010,150000,'Хорошее',700000,600000,'market',700000,NOW(),NOW()+INTERVAL '1 day','coupe','Белый','#e9ecef','Казань') RETURNING id""").fetchone()["id"]
    ad = client.get(f"/api/market/car/{cid}", headers=h).json()
    assert P.parse(ad["plate"]) and client.get(f"/api/market/car/{cid}", headers=h).json()["plate"] == ad["plate"]
    assert client.post("/api/chat/open", json={"car_id": cid}, headers=h).json()["car"]["plate"] == ad["plate"]


# ---------------------------------------------------------------------
# Телефон
# ---------------------------------------------------------------------
@pytest.mark.skipif(not shutil.which("node"), reason="нет node")
def test_phone_understands_every_number():
    """plate.js разбирает всё, что умеет сервер, и номера легенд."""
    from app import empire as E
    rng = random.Random(2)
    nums = [P.of_tier(rng, t) for t in range(7) for _ in range(60)] + [x["plate"] for x in E.LEGENDS if x.get("plate")]
    js = open(f"{STATIC}/plate.js", encoding="utf-8").read()
    code = "global.window = global; global.Path2D = class {}; global.HTMLElement = class {};" + js + f";const bad = {json.dumps(nums, ensure_ascii=False)}.filter(n => !Plate.parse(n)); console.log(JSON.stringify(bad))"
    out = subprocess.run(["node", "-e", code], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0 and json.loads(out.stdout) == [], (out.stdout[:300], out.stderr[:300])


def test_photo_spots_match_the_catalog():
    """Файл с местами номеров — по записи на каждую машину с фото, в том же порядке; углы внутри кадра."""
    names = re.search(r'"front": "([0-9a-f]+)"', open(f"{STATIC}/carphotos.js", encoding="utf-8").read())[1]
    spots = json.loads(re.search(r"window\.PLATE_SPOTS\s*=\s*(\{.*\})", open(f"{STATIC}/platespots.js", encoding="utf-8").read())[1])
    n = len(names) // 6
    for side, least in (("front", .8), ("back", .95)):
        raw = base64.b64decode(spots[side])
        assert len(raw) == n * 15
        recs = [raw[i * 15:i * 15 + 15] for i in range(n)]
        seen = [r for r in recs if r[12]]
        assert len(seen) >= n * least
        for r in seen:
            q = [((r[k] << 4 | r[k + 1] >> 4) / 4095, ((r[k + 1] & 15) << 8 | r[k + 2]) / 4095) for k in range(0, 12, 3)]
            wide = ((q[1][0] - q[0][0]) ** 2 + (q[1][1] - q[0][1]) ** 2) ** .5
            assert .04 < wide < .4 and q[1][0] > q[0][0] and q[3][1] > q[0][1] and q[2][1] > q[1][1], q


def test_screen_is_wired():
    """Экран номеров подключён: разметка, стили, скрипты, а его цвета тема не перекрашивает."""
    page = open(f"{STATIC}/index.html", encoding="utf-8").read()
    for x in ('id="screen-plates"', "plates.css", "plates.js", "plate.js", 'id="menu-nmr"'):
        assert x in page
    assert page.index("/plate.js") < page.index("/carmodel.js") and page.index("/plates.js") < page.index("/app.js")
    assert r"\.nmr-" in open(f"{STATIC}/theme.js", encoding="utf-8").read()
    js = open(f"{STATIC}/plates.js", encoding="utf-8").read()
    shown = json.loads(re.search(r"const EXAMPLE = (\[.*?\]);", js)[1])         # примеры в таблице шансов — из своих рейтингов
    assert [P.appraise(n)["tier"] for n in shown] == list(range(len(P.TIERS)))
    used, have = set(re.findall(r'data-a="(\w+)"', js)), set(re.findall(r"(?:^|[\s,{])(\w+): (?:async )?(?:\(|\w+ =>|[a-zA-Z]+,)", js[js.index("const ACT = {"):js.index("function click(e)")]))
    short = set(re.findall(r"\b(share|story|haggle|buy|offer)\b", js[js.index("const ACT = {"):js.index("function click(e)")]))
    assert used <= have | short, used - have - short
