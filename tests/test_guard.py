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
