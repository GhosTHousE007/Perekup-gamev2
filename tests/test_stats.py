"""/stats: максимум игроков за день и сколько подключено к уведомлениям."""
from datetime import datetime, timedelta

from conftest import needs_db


@needs_db
def test_peak_and_connected(client, M, player):
    from app import admin, live
    pid, _ = player
    live._seen.clear()
    live.take_peak()
    today = datetime.now(admin._MSK)
    with M.db() as conn:
        conn.execute("DELETE FROM app_settings WHERE key LIKE 'online_peak:%%'")
        conn.execute("INSERT INTO app_settings (key, value) VALUES (%s, '9 21:15')", (f"online_peak:{today - timedelta(days=1):%Y-%m-%d}",))
    for p in (pid, pid + 1, pid + 2):
        live.seen(p)
    try:
        st = admin.stats()
        assert st["peak"].startswith("3 (в ") and st["peak_yesterday"] == "9 (в 21:15)"
        live._seen.clear()                                  # ушли — максимум остаётся
        live.seen(pid)
        assert admin.stats()["peak"].startswith("3 (в ")
        was = st["bot"]
        with M.db() as conn:
            conn.execute("INSERT INTO bot_state (player_id, dead_at) VALUES (%s, NOW()) ON CONFLICT (player_id) DO UPDATE SET dead_at=NOW()", (pid,))
        assert admin.stats()["bot"] == was - 1
    finally:
        live._seen.clear()
        with M.db() as conn:
            conn.execute("DELETE FROM player_activity WHERE player_id IN (%s,%s)", (pid + 1, pid + 2))


@needs_db
def test_stats_show_people_at_every_auction(client, M, monkeypatch):
    """В /stats — все пять торгов за день: сколько взяли билет и сколько ставили; один игрок в двух залах в итоге один раз."""
    import json
    from app import admin, empire as E, torgi as T
    now = datetime.now(E.MSK).replace(hour=18, minute=30)
    monkeypatch.setattr(T, "datetime", type("D", (datetime,), {"now": classmethod(lambda cls, tz=None: now)}))
    monkeypatch.setattr(T, "mp_t", lambda hour: (now - E.mp_start(hour)).total_seconds())
    day = f"{now:%Y%m%d}"
    with M.db() as conn:
        old = conn.execute("SELECT * FROM mp_sessions WHERE hour LIKE %s", (day + "%",)).fetchall()
        regs = conn.execute("SELECT hour, player_id, paddle FROM mp_regs WHERE hour LIKE %s", (day + "%",)).fetchall()
        conn.execute("DELETE FROM mp_sessions WHERE hour LIKE %s", (day + "%",))
        conn.execute("DELETE FROM mp_regs WHERE hour LIKE %s", (day + "%",))
        for hour, pid in (("12", 71), ("12", 72), ("15", 71), ("20", 73)):
            conn.execute("INSERT INTO mp_regs (hour, player_id, paddle) VALUES (%s,%s,%s)", (day + hour, pid, pid))
        st = E.mp_new_state()
        st["lots"][0]["bids"] = [[1, 71, 100], [2, 71, 200]]
        conn.execute("INSERT INTO mp_sessions (hour, lots, state) VALUES (%s,'[]',%s)", (day + "12", json.dumps(st)))
    try:
        text = admin.stats()["torgi"]
        assert "12:00 — <b>2</b>, ставили 1" in text and "15:00 — <b>1</b>, ставили 0" in text and "18:00 — <b>0</b>" in text
        assert "20:00 — ещё не начались, билетов 1" in text and "22:00 — ещё не начались, билетов 0" in text
        assert "Всего разных игроков: <b>2</b>, ставили 1" in text and "Вчера:" in text
    finally:
        with M.db() as conn:
            conn.execute("DELETE FROM mp_sessions WHERE hour LIKE %s", (day + "%",))
            conn.execute("DELETE FROM mp_regs WHERE hour LIKE %s", (day + "%",))
            for r in old:
                conn.execute("INSERT INTO mp_sessions (hour, lots, state, created_at) VALUES (%s,%s,%s,%s)", (r["hour"], r["lots"], r["state"], r["created_at"]))
            for r in regs:
                conn.execute("INSERT INTO mp_regs (hour, player_id, paddle) VALUES (%s,%s,%s)", (r["hour"], r["player_id"], r["paddle"]))
