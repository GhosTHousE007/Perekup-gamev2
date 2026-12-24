"""Два игрока в одну секунду покупают одну и ту же машину на осмотре: база рвёт взаимную блокировку,
а сервер должен повторить действие сам — без «Ошибки на сервере»."""
import threading
from concurrent.futures import ThreadPoolExecutor

import psycopg
import pytest

from conftest import balance, needs_db, set_player


@needs_db
def test_two_players_accept_same_car(client, M, player, monkeypatch):
    from test_money import market_car
    a, ha = player
    b = a + 1
    hb = {"X-Telegram-Init-Data": f"dev:{b}"}
    client.get("/api/state", headers=hb)
    car, ids = market_car(M, 600_000), {}
    with M.db() as conn:
        for pid in (a, b):
            conn.execute("""INSERT INTO car_negotiations (player_id, car_id, current_price, original_price, inspected, updated_at)
                        VALUES (%s,%s,500000,500000,1,%s)""", (pid, car, M.now()))
            ids[pid] = conn.execute("""INSERT INTO appointments (player_id, kind, car_id, scheduled_at, status, created_at)
                                       VALUES (%s,'buy',%s,%s,'inspecting',%s) RETURNING id""",
                                    (pid, car, M.now(), M.now())).fetchone()["id"]
    for pid in (a, b):
        set_player(M, pid, balance=2_000_000)

    # оба сначала берут свою запись на осмотр и только потом идут к машине — так и вышло у игроков
    real, gate, first = M.get_appointment, threading.Barrier(2, timeout=10), set()

    def together(conn, pid, appointment_id):
        row = real(conn, pid, appointment_id)
        if pid not in first:
            first.add(pid)
            gate.wait()
        return row

    monkeypatch.setattr(M, "get_appointment", together)
    with ThreadPoolExecutor(2) as ex:
        out = list(ex.map(lambda p: client.post(f"/api/appointments/{ids[p[0]]}/accept", headers=p[1]), ((a, ha), (b, hb))))
    assert [r.status_code for r in out] == [200, 200], [r.text for r in out]
    assert balance(M, a) == 1_500_000 and balance(M, b) == 1_500_000      # деньги списаны ровно один раз
    with M.db() as conn:
        own = conn.execute("SELECT owner_id, count(*) AS n FROM cars WHERE owner_id = ANY(%s) GROUP BY owner_id", ([a, b],)).fetchall()
        st = conn.execute("SELECT status FROM appointments WHERE id = ANY(%s)", (list(ids.values()),)).fetchall()
    assert sorted((r["owner_id"], r["n"]) for r in own) == [(a, 1), (b, 1)]
    assert [r["status"] for r in st] == ["done", "done"]


def test_retry_gives_up_and_passes_other_errors(M, monkeypatch):
    monkeypatch.setattr(M.time, "sleep", lambda s: None)
    calls = []

    @M.retry_deadlock
    def always():
        calls.append(1)
        raise psycopg.errors.DeadlockDetected("x")

    with pytest.raises(psycopg.errors.DeadlockDetected):
        always()
    assert len(calls) == 4

    @M.retry_deadlock
    def other():
        calls.append(1)
        raise ValueError

    calls.clear()
    with pytest.raises(ValueError):
        other()
    assert len(calls) == 1
