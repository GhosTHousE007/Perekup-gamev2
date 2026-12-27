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
