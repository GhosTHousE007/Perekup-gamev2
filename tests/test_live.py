"""База не нагружается зря: память сервера, засыпание без игроков, рынок из памяти — и ничего при этом не теряется."""
import json
import random
import threading
from datetime import datetime, timedelta, timezone

import pytest

from conftest import _ids, balance, needs_db, set_player
from test_money import inspected, market_car

pytestmark = needs_db


@pytest.fixture
def sql(M, monkeypatch):
    """Счётчик транзакций запросов (фоновый поток не в счёт). sql.n — сколько раз трогали базу."""
    class Count:
        n = 0

    real = M._take

    def take():
        if threading.current_thread().name != "market-activity-worker":
            Count.n += 1
        return real()

    monkeypatch.setattr(M, "_take", take)
    return Count


@pytest.fixture
def quiet(client, M):
    """Фоновый поток на время теста остановлен — шаги делаем сами."""
    M.stop_market_worker()
    M.guard.ips.state.clear()
    yield
    M.start_market_worker()


def newcomer(client):
    pid = next(_ids)
    h = {"X-Telegram-Init-Data": f"dev:{pid}"}
    assert client.get("/api/state", headers=h).status_code == 200
    return pid, h


def beat(client, h):
    r = client.post("/api/heartbeat", headers=h)
    assert r.status_code == 200, r.text
    return r.json()


# ---------------- отметка игрока ----------------
def test_heartbeat_is_free_until_something_changes(client, M, player, sql):
    pid, h = player
    beat(client, h)
    first = beat(client, h)
    before = sql.n
    for _ in range(5):
        r = beat(client, h)
    assert sql.n == before                                       # пять отметок — ни одного обращения к базе
    assert r["rev"] == first["rev"] and r["online"] is True
    assert client.get("/api/appointments", headers=h).status_code == 200 and sql.n == before


def test_gift_reaches_the_phone(client, M, player):
    """Подарок из бота: у игрока меняется номер изменений и растёт счётчик уведомлений."""
    from app import admin
    pid, h = player
    a = beat(client, h)
    assert admin.give_money(str(pid), 777)[1] is None
    b = beat(client, h)
    assert b["rev"] != a["rev"] and b["unread_notifications"] == a["unread_notifications"] + 1
    assert client.get("/api/state", headers=h).json()["rev"] == b["rev"]


def test_reading_does_not_look_like_a_change(client, M, player):
    """Прочитал уведомления — счётчик обнулился, но всю игру из-за этого не перечитываем."""
    pid, h = player
    with M.db() as conn:
        M.add_notification(conn, pid, "Привет")
    a = beat(client, h)
    assert a["unread_notifications"] >= 1
    assert client.get("/api/notifications", headers=h).status_code == 200
    b = beat(client, h)
    assert b["unread_notifications"] == 0 and b["rev"] == a["rev"]


def test_unread_messages_match_the_messages_screen(client, M, player):
    pid, h = player
    car = market_car(M, 300_000, owner_id=pid, status="listed")
    with M.db() as conn:
        lid = conn.execute("""INSERT INTO sale_listings (player_id, car_id, price, created_at, active) VALUES (%s,%s,300000,%s,1)
                              RETURNING id""", (pid, car, M.now())).fetchone()["id"]
        chat = conn.execute("""INSERT INTO buyer_chats (player_id, listing_id, buyer_name, budget, offer, status, created_at)
                               VALUES (%s,%s,'Иван',300000,280000,'active',%s) RETURNING id""", (pid, lid, M.now())).fetchone()["id"]
        for text in ("Продаёте?", "Ау"):
            conn.execute("INSERT INTO buyer_chat_messages (chat_id, sender, message, created_at) VALUES (%s,'buyer',%s,%s)",
                         (chat, text, M.now()))
    chats = client.get("/api/messages", headers=h).json()
    assert beat(client, h)["unread_messages"] == sum(c["unread_count"] for c in chats) == 2
    client.get(f"/api/buyer-chat/{chat}", headers=h)
    assert beat(client, h)["unread_messages"] == 0


def test_meeting_arrives_on_time(client, M, player):
    """Осмотр в памяти не «застревает»: в срок отметка сама показывает, что пора."""
    pid, h = player
    car = market_car(M, 300_000)
    soon = M.game_now() + timedelta(seconds=60 * M.GAME_SPEED / 40)          # полторы реальные секунды
    with M.db() as conn:
        conn.execute("INSERT INTO appointments (player_id, kind, car_id, scheduled_at, status, created_at) VALUES (%s,'buy',%s,%s,'scheduled',%s)",
                     (pid, car, soon, M.now()))
    a = beat(client, h)
    assert a["appointments"][0]["status"] == "scheduled" and 0 < a["next_in"] < 2 and not a["arrived"]
    import time
    time.sleep(a["next_in"] + .6)
    b = beat(client, h)
    assert b["appointments"][0]["status"] == "arrived" and len(b["arrived"]) == 1


# ---------------- кто онлайн ----------------
def test_presence_lives_in_memory_and_is_saved_in_one_go(client, M, quiet, sql):
    who = [newcomer(client) for _ in range(3)]
    for _, h in who:
        beat(client, h)
    ids = [p for p, _ in who]
    assert all(M.live.is_online(p) for p in ids) and set(ids) <= set(M.live.online_ids())
    before = sql.n
    assert M.save_presence() >= 3 and sql.n == before + 1
    assert M.save_presence() == 0 and sql.n == before + 1                    # писать нечего — базу не трогаем
    with M.db() as conn:
        rows = conn.execute("SELECT online_until FROM player_activity WHERE player_id = ANY(%s)", (ids,)).fetchall()
    now = datetime.now(timezone.utc)
    assert len(rows) == 3 and all(abs((now - r["online_until"]).total_seconds()) < 20 for r in rows)


def test_nobody_playing_means_no_queries(client, M, quiet, sql, monkeypatch):
    M.save_presence()
    M.live._seen.clear()
    monkeypatch.setattr(M.live, "_last_seen", M.time.monotonic() - 1000)
    M.war._outbox.update(at=float("inf"))
    monkeypatch.setattr(M.war, "is_on", lambda now=None: False)
    before = sql.n
    last = {}
    for _ in range(5):
        assert M.worker_turn(last) is False
    assert client.get("/api/health").json()["ok"] is True and client.get("/api/maintenance").status_code == 200
    assert sql.n == before                       # база может уснуть
    M.live.seen(next(_ids))                      # кто-то зашёл — работа пошла
    assert M.worker_turn(last) is True and sql.n > before


def test_new_server_notices_what_the_old_one_wrote(client, M, player, quiet, monkeypatch):
    """Выкладка: рядом минуту дорабатывает прошлая версия. То, что она записала мимо нас, не теряется."""
    import psycopg
    pid, h = player
    a = beat(client, h)
    client.get("/api/market/meta", headers=h)
    with psycopg.connect(M.DATABASE_URL, autocommit=True) as old:            # пишет другой процесс
        old.execute("INSERT INTO notifications (player_id, message, created_at, is_read) VALUES (%s,'От старого сервера',%s,0)", (pid, M.now()))
        gone = old.execute("UPDATE cars SET status='expired' WHERE id=(SELECT MAX(id) FROM cars WHERE status='market' AND owner_id IS NULL AND legend IS NULL) RETURNING id").fetchone()[0]
    monkeypatch.setattr(M, "_born", M.time.monotonic())
    last = {}
    M.worker_step(last)
    assert beat(client, h)["unread_notifications"] == a["unread_notifications"] + 1
    assert client.get(f"/api/market/car/{gone}", headers=h).status_code == 404
    monkeypatch.setattr(M, "_born", M.time.monotonic() - M.OVERLAP - 1)      # старый ушёл — больше не перечитываем
    last.pop("recheck")
    M.worker_step(last)
    assert "recheck" not in last


def test_worker_wakes_at_once_when_someone_enters(M):
    M.live._wake.clear()
    t = M.time.monotonic()
    threading.Timer(.2, lambda: M.live.seen(next(_ids))).start()
    M.live.wait(10)
    assert M.time.monotonic() - t < 3


def test_war_reminder_wakes_the_base(client, M, monkeypatch):
    """Без игроков базу будят только дела с точным временем."""
    W = M.war
    from app import empire as E
    day = E.season_now()["start"] + timedelta(days=2)
    monkeypatch.setattr(W, "WAR_SEASON", 1)
    monkeypatch.setattr(W, "_done", set())
    monkeypatch.setattr(W, "_outbox", {"at": float("inf"), "n": 0})
    at = lambda h, m=0: W.alarm(day.replace(hour=h, minute=m))
    yesterday = f"day:{(day - timedelta(days=1)).date()}"
    assert not at(3) and not at(9, 30)
    assert at(9, 50) and at(14)                  # доход за вчера ещё не посчитан
    W._done.add(yesterday)
    assert not at(9, 50) and not at(14) and not at(19, 40)
    assert at(19, 46)
    W._done.add(f"remind:{day:%Y-%m-%d}")
    assert not at(19, 46) and not at(20, 10)
    W._outbox_soon(M.time.time() - 1)
    assert at(3)                                 # есть сообщение, которому пора


# ---------------- рынок из памяти ----------------
def old_where(params, pid, skip_price=False):
    """Прежний отбор запросом к базе — с ним сверяем отбор в памяти."""
    from app import car_catalog
    where, args = ["status='market'", "owner_id IS NULL", "NOT (%s = ANY(COALESCE(hidden_from, ARRAY[]::bigint[])))"], [pid]
    csv = lambda v: [x for x in (v or "").split(",") if x.strip()]
    if csv(params.get("brand")):
        where.append("COALESCE(brand, split_part(name, ' ', 1)) = ANY(%s)"); args.append(csv(params["brand"]))
    models = [m for m in (params.get("model") or "").split(";;") if "|" in m]
    if models:
        where.append("(COALESCE(brand,'') || '|' || COALESCE(model,'')) = ANY(%s)"); args.append(models)
    if not skip_price:
        seg = car_catalog.SEGMENTS.get(params.get("seg") or "")
        if seg:
            where.append("price >= %s AND price < %s"); args += list(seg)
        for key, op in (("pmin", ">="), ("pmax", "<=")):
            if params.get(key):
                where.append(f"price {op} %s"); args.append(int(params[key]))
    for key, col, op in (("ymin", "year", ">="), ("ymax", "year", "<="), ("kmax", "mileage", "<=")):
        if params.get(key):
            where.append(f"{col} {op} %s"); args.append(int(params[key]))
    conds = csv(params.get("cond"))
    if conds:
        parts, normal = [], [c for c in conds if c != "Битая"]
        if normal:
            parts.append("(condition = ANY(%s) AND COALESCE(tag, '') <> 'wreck')"); args.append(normal)
        if "Битая" in conds:
            parts.append("tag = 'wreck'")
        where.append("(" + " OR ".join(parts) + ")")
    if csv(params.get("city")):
        where.append("city = ANY(%s)"); args.append(csv(params["city"]))
    if params.get("box"):
        where.append("gearbox = %s"); args.append(params["box"])
    if params.get("deal"):
        where.append("tag = 'deal'")
    for w in (params.get("q") or "").lower().split():
        where.append("LOWER(name || ' ' || year::text) LIKE %s"); args.append(f"%{w}%")
    return " AND ".join(where), args


def test_market_in_memory_equals_the_database(client, M, player, quiet):
    from app import car_catalog, market
    pid, h = player
    order = {"date": "listed_at DESC NULLS LAST, id DESC", "cheap": "price ASC, id DESC", "expensive": "price DESC, id DESC",
             "mileage": "mileage ASC, id DESC", "year": "year DESC, id DESC"}
    rng = random.Random(4)
    with M.db() as conn:
        some = conn.execute("SELECT brand, model, year FROM cars WHERE status='market' AND owner_id IS NULL AND brand IS NOT NULL LIMIT 60").fetchall()
        for i in range(80):
            c, p = rng.choice(some), {}
            for key, val in (("brand", f"{c['brand']},{rng.choice(some)['brand']}"), ("model", f"{c['brand']}|{c['model']}"),
                             ("seg", rng.choice(list(car_catalog.SEGMENTS))), ("pmin", "300000"), ("pmax", "2500000"),
                             ("ymin", str(c["year"] - 3)), ("ymax", str(c["year"] + 3)), ("kmax", "150000"),
                             ("cond", rng.choice(["Битая", "Хорошее", "Хорошее,Битая", "Отличное,Среднее"])),
                             ("city", rng.choice(["Москва", "Казань,Сочи"])), ("box", rng.choice(["Автомат", "Механика"])),
                             ("deal", "1"), ("q", str(c["brand"])[:3])):
                if rng.random() < .16:
                    p[key] = val
            sort = rng.choice(list(order))
            w, a = old_where(p, pid)
            want = [r["id"] for r in conn.execute(f"SELECT id FROM cars WHERE {w} ORDER BY {order[sort]}", a).fetchall()]
            got = market.search(conn, p, pid, sort, 0, 5000, counts=True)
            assert [x["id"] for x in got["items"]] == want and got["total"] == len(want), (p, sort)
            w, a = old_where(p, pid, skip_price=True)
            assert sum(got["seg_counts"].values()) == conn.execute(f"SELECT COUNT(*) AS n FROM cars WHERE {w}", a).fetchone()["n"]


def test_market_browsing_is_free(client, M, player, quiet, sql):
    pid, h = player
    r = client.get("/api/listings?v=2&limit=20&counts=1", headers=h).json()
    assert r["total"] > 500 and len(r["items"]) == 20
    before = sql.n
    for q in ("sort=cheap", "sort=year&offset=20", "city=Казань&counts=1", "q=бмв", "seg=s2"):
        assert client.get(f"/api/listings?v=2&limit=20&{q}", headers=h).status_code == 200
    assert client.get("/api/market/meta", headers=h).json()["total"] == r["total"]
    assert sql.n == before


def test_bought_car_leaves_only_the_buyers_market(client, M, player, quiet):
    """Купил — у тебя объявление исчезло сразу, у остальных осталась такая же машина."""
    pid, h = player
    other, h2 = newcomer(client)
    set_player(M, pid, balance=900_000)
    car = market_car(M, 120_000)
    ids = lambda hh: {c["id"] for c in client.get("/api/listings?v=2&limit=60&pmin=120000&pmax=120000", headers=hh).json()["items"]}
    assert car in ids(h) and car in ids(h2)
    inspected(M, pid, car, 100_000)
    assert client.post("/api/buy", json={"car_id": car}, headers=h).status_code == 200
    mine, theirs = ids(h), ids(h2)
    assert car not in mine and car not in theirs and theirs - mine and not mine - theirs
    copy = (theirs - mine).pop()
    assert client.get(f"/api/market/car/{copy}", headers=h2).json()["price"] == 120_000
    assert client.get(f"/api/market/car/{copy}", headers=h).status_code == 404


def test_opening_an_ad_adds_a_view_without_writing(client, M, player, quiet, sql):
    pid, h = player
    with M.db() as conn:                                             # тестовые машины других тестов — без продавца
        car = conn.execute("SELECT id FROM cars WHERE status='market' AND owner_id IS NULL AND seller_id IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone()["id"]
    a = client.get(f"/api/market/car/{car}", headers=h).json()
    before = sql.n
    b = client.get(f"/api/market/car/{car}", headers=h).json()
    assert b["views"] == a["views"] + 1 and sql.n == before and b["seller"] and len(b["similar"]) <= 4


def test_empty_market_refills_quickly(client, M, quiet):
    """Ночь без игроков: почти все объявления вышли по сроку. Первый же шаг наполняет рынок, и не по одному запросу на машину."""
    with M.db() as conn:
        conn.execute("UPDATE cars SET expires_at=NOW() - INTERVAL '1 hour' WHERE status='market' AND owner_id IS NULL AND legend IS NULL")
        last = conn.execute("SELECT MAX(id) AS id FROM cars").fetchone()["id"]
    before = M.live.db.sql
    with M.db() as conn:
        M.market_tick(conn)
        per = M.market_per_city(conn)
    assert M.live.db.sql - before < 90
    assert sum(per.values()) >= 700 and set(per) >= set(M.world.CITIES)
    with M.db() as conn:
        new = conn.execute("""SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE expires_at < NOW() OR listed_at > NOW() OR seller_id IS NULL
                                     OR price <= 0 OR min_price > price OR brand IS NULL OR hidden_defects IS NULL) AS bad
                              FROM cars WHERE id > %s""", (last,)).fetchone()
    assert new["n"] >= 500 and new["bad"] == 0


# ---------------- объявления игроков ----------------
def listing(M, pid, price=300_000, **cols):
    car = market_car(M, 300_000, owner_id=pid, status="listed")
    with M.db() as conn:
        lid = conn.execute("""INSERT INTO sale_listings (player_id, car_id, price, created_at, views, favorites, active)
                              VALUES (%s,%s,%s,%s,0,0,1) RETURNING id""", (pid, car, price, M.now())).fetchone()["id"]
        for k, v in cols.items():
            conn.execute(f"UPDATE sale_listings SET {k}=%s WHERE id=%s", (v, lid))
    return lid


def row_of(M, lid):
    with M.db() as conn:
        return conn.execute("SELECT * FROM sale_listings WHERE id=%s", (lid,)).fetchone()


def test_views_catch_up_and_buyers_come(client, M, quiet):
    now = datetime.now(timezone.utc)
    a, _ = newcomer(client)
    b, _ = newcomer(client)
    la = listing(M, a, next_views_at=now - timedelta(seconds=36), next_buyer_at=now - timedelta(seconds=1))
    lb = listing(M, b, next_views_at=now + timedelta(seconds=9), next_buyer_at=now + timedelta(seconds=25))
    away, _ = newcomer(client)
    lc = listing(M, away, next_views_at=now - timedelta(hours=3), next_buyer_at=now - timedelta(hours=3))
    with M.db(quiet=True) as conn:
        again = M.live_activity(conn, [a, b, away])
    ra, rb, rc = row_of(M, la), row_of(M, lb), row_of(M, lc)
    assert 3 <= ra["views"] <= 12                                   # три просмотра по 1–4 набежали разом
    assert rb["views"] == 0 and rb["next_views_at"] == now + timedelta(seconds=9)
    assert rc["views"] == 0 and rc["next_views_at"] > now           # пока игрока не было, просмотры не копились
    with M.db() as conn:
        chats = conn.execute("SELECT COUNT(*) AS n FROM buyer_chats WHERE listing_id=%s", (la,)).fetchone()["n"]
    assert chats == 1 and ra["next_buyer_at"] > now                 # цена по рынку — новичку покупатель пишет наверняка
    assert 20 <= again[b] <= 26 and again[a] <= M.SALE_LOOK and set(again) == {a, b, away}
    assert M.live.sales_rev(a) != M.live.sales_rev(b)


def test_players_without_listings_cost_one_query(client, M, quiet, sql):
    M.live._seen.clear()
    M._sale_at.clear()
    for _ in range(5):
        M.live.seen(newcomer(client)[0])
    before = sql.n
    M.sales_tick()
    assert sql.n == before + 1
    M.sales_tick()
    assert sql.n == before + 1                                       # следующая проверка — через минуту


# ---------------- торги ----------------
def test_auction_of_a_sleeping_server_still_pays_out(client, M, quiet):
    """Игрок поставил и ушёл, сервер несколько часов без людей: машина всё равно приезжает к победителю."""
    from app import empire as E, torgi as T
    pid, h = newcomer(client)
    hour = E.mp_halls(n=0, back=2)[0]
    with M.db() as conn:                                             # база тестов живёт между прогонами
        conn.execute("DELETE FROM mp_regs WHERE hour=%s", (hour,))
        conn.execute("DELETE FROM mp_sessions WHERE hour=%s", (hour,))
        conn.execute("DELETE FROM mp_sales WHERE hour=%s", (hour,))
    T._sessions.clear()
    T._tickets.clear()
    with M.db() as conn:
        T.mp_session(conn, hour)
        conn.execute("INSERT INTO mp_regs (hour, player_id, paddle, created_at) VALUES (%s,%s,7,%s) ON CONFLICT DO NOTHING", (hour, pid, M.now()))
        lots, st = T.mp_read(conn, hour)
        E.mp_advance(st, E.MP_INTRO + 1, lambda ls: None)
        E.mp_bid(st, E.MP_INTRO + 1, pid, lots[0]["start"])
        conn.execute("UPDATE mp_sessions SET state=%s WHERE hour=%s", (json.dumps(st), hour))
    T._open["hours"] = None
    with M.db() as conn:
        T.mp_tick(conn)
    with M.db() as conn:
        cars = conn.execute("SELECT name FROM cars WHERE owner_id=%s", (pid,)).fetchall()
        T.mp_tick(conn)
    assert [c["name"] for c in cars] == [lots[0]["name"]] and hour not in T._open["hours"]


def test_hall_is_free_between_bids(client, M, quiet, sql):
    """Пока ставок нет, зал не трогает базу вообще: своё игроку приходит из памяти."""
    from app import torgi as T
    pid, h = newcomer(client)
    other, h2 = newcomer(client)
    for p in (pid, other):
        set_player(M, p, balance=900_000_000, level=30, home_city="Москва", city="Москва")
        with M.db() as conn:
            conn.execute("INSERT INTO player_property (player_id, city, kind, slots) VALUES (%s,'Москва','garage',5) ON CONFLICT DO NOTHING", (p,))
    hour = T.mp_hours()[0]
    assert client.post("/api/mp/dev/restart?delay=-20").status_code == 200           # первый лот уже открыт
    for hh in (h, h2):
        assert client.post("/api/mp/register", json={"hour": hour}, headers=hh).status_code == 200

    def look(hh):
        r = client.get(f"/api/mp/hall?hour={hour}", headers=hh)
        return r.json(), json.loads(r.headers["x-me"])
    v, mine = look(h)
    assert v["live"]["status"] == "live" and v["players"] >= 2 and mine["paddle"] and mine["ticket"] == 0
    look(h2)
    before = sql.n
    for _ in range(6):
        look(h), look(h2)
    assert sql.n == before
    money = mine["balance"]
    r = client.post("/api/mp/bid", json={"hour": hour, "jump": 1}, headers=h)
    bid = r.json()
    assert bid["live"]["leader"]["pid"] == pid and look(h2)[0]["live"]["leader"]["pid"] == pid
    assert look(h)[1]["balance"] == money - bid["live"]["price"] == json.loads(r.headers["x-me"])["balance"]
    assert client.post("/api/mp/bid", json={"hour": hour, "jump": 1}, headers=h2).status_code == 200
    after, mine = look(h)                                                            # ставку перебили — деньги вернулись, и зал это показывает
    assert mine["balance"] == money and after["live"]["leader"]["pid"] == other


def test_city_auction_plays_the_same_without_saving(client, M):
    """Ход торгов между ставками игрока предсказуем: смотреть каждые полсекунды и заглянуть один раз — одно и то же."""
    from app import auction
    lots = M.auc_lots("Москва", "2026-12-25")
    never = lambda ls, lot: pytest.fail("игрок не ставил")
    step = auction.new_state("Москва", "2026-12-25", 5, lots, 15)
    for i in range(0, 700):
        auction.advance(step, lots, i * .5, never)
    jump = auction.advance(auction.new_state("Москва", "2026-12-25", 5, lots, 15), lots, 699 * .5, never)
    assert step == jump and any(ls["status"] == "sold" for ls in jump["lots"])


# ---------------- соединение и транзакции ----------------
def test_answers_from_memory_do_not_open_a_transaction(M, sql):
    with M.db() as conn:
        with conn.transaction():
            pass
    assert sql.n == 0


def test_nested_error_rolls_back_only_itself(M, player):
    pid, _ = player
    was = balance(M, pid)
    with M.db() as conn:
        conn.execute("UPDATE players SET balance=balance+1 WHERE id=%s", (pid,))
        with pytest.raises(M.psycopg.Error):
            with conn.transaction():
                conn.execute("UPDATE players SET balance=balance+100 WHERE id=%s", (pid,))
                assert M.balance_of(conn, pid) == was + 101
                conn.execute("SELECT nonsense")
        assert M.balance_of(conn, pid) == was + 1                    # запомненное внутри отката забыто
    assert balance(M, pid) == was + 1


def test_write_forgets_only_its_own_table(M, player, sql):
    """Записали сообщение — строку игрока заново не читаем; поменяли баланс — читаем; дождались блокировки — читаем всё."""
    pid, _ = player
    with M.db() as conn:
        first = M.player_row(conn, pid)
        conn.execute("INSERT INTO notifications (player_id, message, created_at, is_read) VALUES (%s,'x',%s,0)", (pid, M.now()))
        n = M.live.db.sql
        assert M.player_row(conn, pid) is first and M.live.db.sql == n
        conn.execute("UPDATE players SET balance=balance+5 WHERE id=%s", (pid,))
        assert M.player_row(conn, pid)["balance"] == first["balance"] + 5
        M.property_rows(conn, pid)
        conn.execute("SELECT id FROM players WHERE id=%s FOR UPDATE", (pid,))
        assert not conn.memo
    assert M.sql_writes("WITH n AS (UPDATE car_negotiations SET car_id=1 RETURNING 1), a AS (DELETE FROM favorites) SELECT 1") == {
        "car_negotiations", "favorites"}


def test_one_question_gives_the_same_as_eight(client, M, player, quiet):
    """Главный экран спрашивает всё разом — и получает ровно то же, что по отдельности."""
    from app import empire_routes as R
    from app import progress, reviews
    pid, h = player
    day = M.auc_local().date()
    with M.db() as conn:
        for legend, at, seen in (("w140", "2026-12-02", False), ("supra", "2026-12-01", False), ("e38", "2026-12-03", True)):
            conn.execute("INSERT INTO museum (player_id, legend, placed_at, seen) VALUES (%s,%s,%s,%s)", (pid, legend, at, seen))
        for role, stars in (("buyer", 5), ("buyer", 4), ("seller", 2), ("buyer", 4)):
            conn.execute("""INSERT INTO reviews (target_kind, target_id, author_name, role, stars, tags, text, deal, visible_at, notified)
                            VALUES ('player',%s,'Иван',%s,%s,'[]','норм','Продал',now() - interval '1 hour',1)""", (pid, role, stars))
        progress.track(conn, pid, "sell", 7)
        conn.execute("INSERT INTO player_task_claims (player_id, task_id, period) VALUES (%s,'s_buy',''), (%s,'d_x',%s)", (pid, pid, progress.today_key()))
        for n, profit in enumerate((15_000, -4_000, None)):
            M.log_transaction(conn, pid, "sell" if n < 2 else "buy", "Сделка", 100, profit=profit)
        for city, d in (("Сочи", day + timedelta(days=1)), ("Москва", day + timedelta(days=1)), ("Москва", day - timedelta(days=3))):
            conn.execute("INSERT INTO auction_regs (player_id, city, day, paddle) VALUES (%s,%s,%s,7)", (pid, city, d.isoformat()))
        conn.execute("INSERT INTO player_property (player_id, city, kind, slots, bought_at) VALUES (%s,'Казань','garage',3,'2026-12-01'), (%s,'Казань','workshop',1,'2026-12-02') ON CONFLICT DO NOTHING", (pid, pid))
    ask = lambda conn: [M.property_rows(conn, pid), progress.counters(conn, pid), progress.claimed(conn, pid), R.museum_count(conn, pid),
                        R.unseen_legends(conn, pid), M.profit_totals(conn, pid), M.auc_regs(conn, pid, day.isoformat()), reviews.player_rating(conn, pid)]
    with M.db(quiet=True) as conn:
        apart = ask(conn)
    with M.db(quiet=True) as conn:
        M.gather(conn, pid)
        before = M.live.db.sql
        assert ask(conn) == apart and M.live.db.sql == before
    assert apart[3:6] == [3, ["supra", "w140"], (11_000, 2)] and len(apart[6]) == 2 and apart[7]["count"] == 4
    client.get("/api/state", headers=h)
    before = M.live.db.sql
    assert client.get("/api/state", headers=h).json()["total_profit"] == 11_000
    assert M.live.db.sql - before <= 5


def test_many_meetings_cost_a_few_queries(client, M, player, quiet):
    """Пять записей к продавцам — те же несколько запросов, что и одна."""
    pid, h = player
    soon = M.game_now() + timedelta(hours=5)
    cars = [market_car(M, 300_000 + i) for i in range(5)]
    with M.db() as conn:
        for c in cars:
            conn.execute("INSERT INTO appointments (player_id, kind, car_id, scheduled_at, status, created_at) VALUES (%s,'buy',%s,%s,'scheduled',%s)",
                         (pid, c, soon, M.now()))
        conn.execute("""INSERT INTO car_negotiations (player_id, car_id, current_price, original_price, inspected, updated_at)
                        VALUES (%s,%s,250000,300000,0,%s)""", (pid, cars[0], M.now()))
    before = M.live.db.sql
    meets = beat(client, h)["appointments"]
    assert M.live.db.sql - before <= 6
    assert sorted(m["price"] for m in meets) == [250_000, 300_001, 300_002, 300_003, 300_004]
    assert all(m["car"]["name"] and m["status"] == "scheduled" for m in meets)


def test_rolled_back_data_never_gets_into_memory(client, M, player):
    pid, h = player
    was = balance(M, pid)
    with pytest.raises(RuntimeError):
        with M.db() as conn:
            conn.execute("UPDATE players SET balance=1 WHERE id=%s", (pid,))
            assert M.player_seen(conn, pid)["balance"] == 1          # внутри транзакции — своё
            raise RuntimeError
    with M.db() as conn:
        assert M.player_seen(conn, pid)["balance"] == was


def test_slow_reader_does_not_bring_back_old_data(M):
    keep = M.live.Keep(60)
    def slow():
        keep.drop("k")                       # пока читали, данные поменялись
        return "старое"
    assert keep.get("k", slow) == "старое" and keep.get("k", lambda: "новое") == "новое"
    assert keep.get("k", lambda: "третье") == "новое"
    assert keep.many(["k", "x"], lambda want: {k: "из базы" for k in want}) == {"k": "новое", "x": "из базы"}


def test_health_shows_what_uses_the_base(client, M, player):
    pid, h = player
    client.get("/api/state", headers=h)
    r = client.get("/api/health?top=1").json()["db"]
    top = {name: per for name, _, _, per in r["top"]}
    assert top["GET /api/state"] >= 2 and "фон" in top and str(pid) not in json.dumps(r, ensure_ascii=False)
    assert "top" not in client.get("/api/health").json()["db"]


def test_dead_connections_are_replaced_silently(client, M, player):
    """База уснула и порвала все соединения — следующий запрос игрока проходит как ни в чём не бывало."""
    import psycopg
    pid, h = player
    with psycopg.connect(M.DATABASE_URL, autocommit=True) as c:
        c.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()")
    M.live.forget_all()
    assert client.get("/api/state", headers=h).status_code == 200
    assert client.get("/api/health?deep=1").json()["ok"] is True


def test_maintenance_works_without_the_base(client, M, monkeypatch):
    from app import maintenance
    def dead(*a, **k):
        raise M.PoolTimeout("база не отвечает")
    monkeypatch.setattr(maintenance, "_db", dead)
    assert maintenance.set_manual("Чиним базу") is False            # не записалось, но уже включено
    st = client.get("/api/maintenance").json()
    assert st["on"] is True and st["text"] == "Чиним базу"
    maintenance.set_manual(None)
    assert client.get("/api/maintenance").json()["on"] is False


def test_leaders_are_counted_once_for_everyone(client, M, player, sql):
    pid, h = player
    other, h2 = newcomer(client)
    with M.db() as conn:
        top = conn.execute("SELECT MAX(balance) AS m FROM players").fetchone()["m"]
    set_player(M, pid, balance=int(top) + 1_000_000)
    with M.db() as conn:
        M.log_transaction(conn, pid, "sell", "Продажа", 10, profit=10)
    r = client.get("/api/leaders?board=balance", headers=h).json()
    assert r["me"]["rank"] == 1 and r["rows"][0]["pid"] == pid and r["rows"][0]["me"] is True
    client.get("/api/leaders?board=balance", headers=h2)
    before = sql.n
    r2 = client.get("/api/leaders?board=balance", headers=h2).json()
    assert sql.n == before and r2["rows"][0]["pid"] == pid and r2["rows"][0]["me"] is False
