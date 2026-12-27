"""Деньги: покупка, сон, онлайн-торги, легенды, сезон, админка, чистка базы. Нужна пустая тестовая база."""
import json

from conftest import balance, needs_db, set_player

pytestmark = needs_db


def market_car(M, price=100_000, **extra):
    with M.db() as conn:
        row = conn.execute("""
            INSERT INTO cars (owner_id, name, brand, model, year, mileage, condition, price, min_price, status,
                              market_price, listed_at, expires_at, body, color, color_hex)
            VALUES (NULL, 'Тест Седан', 'Тест', 'Седан', 2010, 150000, 'Хорошее', %s, %s, 'market',
                    %s, NOW(), NOW() + INTERVAL '1 day', 'sedan', 'Белый', '#e9ecef')
            RETURNING id
        """, (price, int(price * 0.8), price)).fetchone()
        for k, v in extra.items():
            conn.execute(f"UPDATE cars SET {k}=%s WHERE id=%s", (v, row["id"]))
        return row["id"]


def inspected(M, pid, car_id, price):
    with M.db() as conn:
        conn.execute("""INSERT INTO car_negotiations (player_id, car_id, current_price, original_price, inspected, updated_at)
                        VALUES (%s, %s, %s, %s, 1, %s)""", (pid, car_id, price, price, M.now()))


def test_buy_charges_exact_price_and_keeps_listing_for_others(client, M, player):
    pid, h = player
    set_player(M, pid, balance=500_000)
    car = market_car(M, 120_000)
    inspected(M, pid, car, 100_000)
    r = client.post("/api/buy", json={"car_id": car}, headers=h)
    assert r.status_code == 200, r.text
    assert balance(M, pid) == 400_000
    with M.db() as conn:
        c = conn.execute("SELECT owner_id, status FROM cars WHERE id=%s", (car,)).fetchone()
        assert (c["owner_id"], c["status"]) == (pid, "owned")
        tr = conn.execute("SELECT amount FROM transactions WHERE player_id=%s AND kind='buy'", (pid,)).fetchone()
        assert int(tr["amount"]) == -100_000
        # свой рынок у каждого: у остальных объявление осталось (копия, скрытая от купившего)
        copy = conn.execute("SELECT hidden_from FROM cars WHERE status='market' AND name='Тест Седан' AND %s = ANY(hidden_from)",
                            (pid,)).fetchone()
        assert copy is not None


def test_buy_without_money_changes_nothing(client, M, player):
    pid, h = player
    set_player(M, pid, balance=50_000)
    car = market_car(M, 120_000)
    inspected(M, pid, car, 100_000)
    r = client.post("/api/buy", json={"car_id": car}, headers=h)
    assert r.status_code == 400
    assert balance(M, pid) == 50_000
    with M.db() as conn:
        assert conn.execute("SELECT status FROM cars WHERE id=%s", (car,)).fetchone()["status"] == "market"


def test_buy_requires_inspection(client, M, player):
    pid, h = player
    set_player(M, pid, balance=500_000)
    car = market_car(M, 120_000)
    r = client.post("/api/buy", json={"car_id": car}, headers=h)
    assert r.status_code == 400
    assert balance(M, pid) == 500_000


def test_sleep_costs_money(client, M, player):
    pid, h = player
    set_player(M, pid, balance=1_000_000)
    quote = None
    for _ in range(25):                    # двигаем часы игрока до ночи
        q = client.get("/api/skip/quote?kind=sleep", headers=h)
        if q.status_code == 200:
            quote = q.json()
            break
        with M.db() as conn:
            conn.execute("UPDATE players SET time_offset=time_offset+3600 WHERE id=%s", (pid,))
    assert quote and quote["price"] > 0
    r = client.post("/api/sleep", headers=h)
    assert r.status_code == 200, r.text
    paid = r.json()["price"]
    assert paid > 0 and balance(M, pid) == 1_000_000 - paid


def test_legend_cannot_be_sold_and_takes_no_garage_spot(client, M, player):
    from app import admin
    pid, h = player
    r, err = admin.give_legend(str(pid), "smotra")
    assert r and not err
    with M.db() as conn:
        car = conn.execute("SELECT id FROM cars WHERE owner_id=%s AND legend='smotra'", (pid,)).fetchone()["id"]
        assert M.garage_count(conn, pid) == 0
        assert conn.execute("SELECT 1 FROM museum WHERE player_id=%s AND legend='smotra'", (pid,)).fetchone()
    res = client.post("/api/listings/create", json={"car_id": car, "price": 1_000_000}, headers=h)
    assert res.status_code == 400
    assert "легенд" in res.json()["detail"]


def test_online_auction_outbid_refunds_previous_leader(client, M, player):
    from app import empire as E
    from app import torgi as T
    a_pid, a = player
    b_pid = a_pid + 1
    b = {"X-Telegram-Init-Data": f"dev:{b_pid}"}
    with M.db() as conn:
        conn.execute("DELETE FROM players WHERE id=%s", (b_pid,))
    client.get("/api/state", headers=b)
    for p in (a_pid, b_pid):
        set_player(M, p, balance=9_000_000, level=30)
    with M.db() as conn:                                          # первый билет бесплатный — пусть у обоих он уже был
        for p in (a_pid, b_pid):
            conn.execute("DELETE FROM mp_regs WHERE player_id=%s", (p,))
            conn.execute("INSERT INTO mp_regs (hour, player_id, paddle, back) VALUES ('2026010112',%s,5,0)", (p,))
    assert client.post(f"/api/mp/dev/restart?delay={-(E.MP_INTRO + 1)}", headers=a).status_code == 200
    hour = T.mp_hours()[0]
    for h in (a, b):
        assert client.post("/api/mp/register", json={"hour": hour}, headers=h).status_code == 200, "билет"
    assert balance(M, a_pid) == balance(M, b_pid) == 9_000_000 - E.MP_TICKET
    ra = client.post("/api/mp/bid", json={"hour": hour, "jump": 1}, headers=a)
    assert ra.status_code == 200, ra.text
    assert balance(M, a_pid) < 9_000_000 - E.MP_TICKET          # ставка заблокирована
    rb = client.post("/api/mp/bid", json={"hour": hour, "jump": 1}, headers=b)
    assert rb.status_code == 200, rb.text
    assert balance(M, a_pid) == 9_000_000 - E.MP_TICKET         # перебили — деньги вернулись
    assert balance(M, b_pid) < 9_000_000 - E.MP_TICKET


def test_admin_money_never_goes_negative(client, M, player):
    from app import admin
    pid, _ = player
    set_player(M, pid, balance=100_000)
    r, _ = admin.give_money(str(pid), 1_000_000)
    assert r["balance"] == 1_100_000
    r, _ = admin.give_money(str(pid), -5_000_000)
    assert r["balance"] == 0 and balance(M, pid) == 0


def test_season_prize_and_random_legend(client, M, player):
    from app import empire as E
    from app import empire_routes as R
    pid, _ = player
    season = -(pid % 100000)                # свой «прошлый» сезон, чтобы не мешать другим тестам
    before = balance(M, pid)
    with M.db() as conn:
        conn.execute("INSERT INTO season_points (season, city, district, player_id, points, sales) VALUES (%s,'Москва','Центр',%s,120,12)",
                     (season, pid))
        R._settled = None                        # сервер помнит, что прошлые сезоны закрыты
        R.season_settle(conn)
        legends = conn.execute("SELECT COUNT(*) AS n FROM museum WHERE player_id=%s", (pid,)).fetchone()["n"]
    assert balance(M, pid) - before == E.SEASON_PRIZE[1] + E.DISTRICT_PRIZE
    assert legends == 1


def test_cleanup_removes_only_old_gone_listings(client, M, player):
    pid, _ = player
    old = market_car(M, 90_000)
    fresh = market_car(M, 90_000)
    with M.db() as conn:
        conn.execute("UPDATE cars SET status='gone', expires_at=NOW() - INTERVAL '40 days' WHERE id=%s", (old,))
        conn.execute("UPDATE cars SET status='gone', expires_at=NOW() - INTERVAL '2 days' WHERE id=%s", (fresh,))
        conn.execute("INSERT INTO favorites (player_id, car_id, created_at) VALUES (%s,%s,%s)", (pid, old, M.now()))
        M.cleanup_db(conn)
        assert conn.execute("SELECT 1 FROM cars WHERE id=%s", (old,)).fetchone() is None
        assert conn.execute("SELECT 1 FROM favorites WHERE car_id=%s", (old,)).fetchone() is None
        assert conn.execute("SELECT 1 FROM cars WHERE id=%s", (fresh,)).fetchone() is not None


def test_background_tick_has_no_errors(client, M, capsys):
    """Фоновые задачи рынка (торги, сезон, вёдра, легенды, чистка) отрабатывают без ошибок."""
    M._cleanup_day = None
    with M.db() as conn:
        M.market_tick(conn)
    out = capsys.readouterr().out
    assert "[EMPIRE TICK]" not in out, out
