"""Защита: лимит запросов, одно действие игрока за раз, уведомления о деньгах."""
import threading

from conftest import balance, needs_db, set_player
from test_money import inspected, market_car

pytestmark = needs_db


def test_rate_limit_kicks_in(client, M, player):
    pid, h = player
    codes = [client.get("/api/skip/quote?kind=sleep", headers=h).status_code for _ in range(80)]
    assert 429 in codes                     # 80 запросов разом — часть отбита
    assert codes[0] != 429                   # обычные запросы проходят


def test_parallel_purchases_cannot_overspend(client, M, player):
    """Пять покупок одновременно, денег хватает на одну: куплена ровно одна, баланс не уходит в минус."""
    pid, h = player
    set_player(M, pid, balance=150_000)
    cars = [market_car(M, 120_000) for _ in range(5)]
    for c in cars:
        inspected(M, pid, c, 100_000)
    codes = []
    def buy(c):
        codes.append(client.post("/api/buy", json={"car_id": c}, headers=h).status_code)
    threads = [threading.Thread(target=buy, args=(c,)) for c in cars]
    for t in threads: t.start()
    for t in threads: t.join()
    assert codes.count(200) == 1, codes
    assert balance(M, pid) == 50_000


def test_money_watch_alerts_on_sudden_wealth(client, M, player, monkeypatch):
    from app import guard
    pid, _ = player
    sent = []
    monkeypatch.setattr(guard, "alert", lambda text, key=None, every=600: sent.append(text) or True)
    set_player(M, pid, balance=1_000_000)
    guard._snap.update(at=0.0, bal={})
    with M.db() as conn:
        guard.money_watch(conn)                       # первый снимок
        conn.execute("UPDATE players SET balance=balance+200000000 WHERE id=%s", (pid,))
        guard._snap["at"] -= 700                      # «прошло 10 минут»
        guard.money_watch(conn)
    assert any(str(pid) in s for s in sent)


def test_many_deals_at_once_do_not_freeze_server(client, M, monkeypatch):
    """Вечерняя война: все продают в одну минуту. Сделка не должна брать второе соединение с базой —
    иначе десять одновременных продаж занимают весь пул и ждут друг друга."""
    from concurrent.futures import ThreadPoolExecutor

    from conftest import _ids
    n = M.DB_POOL_SIZE + 6
    ready = threading.Barrier(M.DB_POOL_SIZE, timeout=3)
    jobs = []
    for _ in range(n):
        pid = next(_ids)
        h = {"X-Telegram-Init-Data": f"dev:{pid}"}
        M.guard.ips.state.clear()
        assert client.get("/api/state", headers=h).status_code == 200
        car = market_car(M, 300_000, owner_id=pid, status="listed")
        with M.db() as conn:
            lid = conn.execute("""INSERT INTO sale_listings (player_id, car_id, price, created_at, views, favorites, active)
                                  VALUES (%s,%s,300000,%s,0,0,1) RETURNING id""", (pid, car, M.now())).fetchone()["id"]
            chat = conn.execute("""INSERT INTO buyer_chats (player_id, listing_id, buyer_name, budget, offer, inspected, status,
                                                            created_at, patience, buyer_accepted)
                                   VALUES (%s,%s,'Иван',300000,300000,1,'active',%s,5,1) RETURNING id""",
                                (pid, lid, M.now())).fetchone()["id"]
        jobs.append((chat, h))
    real = M.city_factor

    def together(car):                     # весь пул занят, и каждый хочет ещё прочитать город машины
        if "city" not in car:
            try:
                ready.wait()
            except threading.BrokenBarrierError:
                pass
        return real(car)

    monkeypatch.setattr(M, "city_factor", together)
    M.guard.ips.state.clear()
    with ThreadPoolExecutor(n) as ex:
        codes = list(ex.map(lambda j: client.post("/api/buyer/deal", json={"chat_id": j[0]}, headers=j[1]).status_code, jobs))
    assert codes == [200] * n


def test_db_down_is_one_clear_alert(M, monkeypatch):
    """База не отвечает: одно сообщение с причиной, без пароля."""
    import logging
    from psycopg_pool import PoolTimeout
    sent = []
    monkeypatch.setattr(M.guard, "alert", lambda text, key=None, every=600: sent.append((key, text)))
    monkeypatch.setattr(M.guard, "db_reason", M.db_reason)
    logging.getLogger("psycopg.pool").warning("error connecting: %s", "quota exceeded postgresql://u:secret@host/db")
    req = type("R", (), {"method": "GET", "url": type("U", (), {"path": "/api/x"})()})()
    M.guard._report(req, PoolTimeout("couldn't get a connection"))
    assert sent[0][0] == "db-pool" and "quota exceeded" in sent[0][1] and "secret" not in sent[0][1]


def test_stuck_lock_does_not_hang(M):
    with M.db() as conn:
        assert conn.execute("SHOW lock_timeout").fetchone()["lock_timeout"] == "12s"
        assert conn.execute("SHOW idle_in_transaction_session_timeout").fetchone()["idle_in_transaction_session_timeout"] == "1min"
