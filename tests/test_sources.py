"""Рекламные метки src_<имя> и приглашения: кого засчитываем и что показывают /src и /refs. Нужна пустая тестовая база."""
from datetime import datetime, timedelta, timezone

from conftest import needs_db, set_player

pytestmark = needs_db


def _buy(M, pid):
    with M.db() as conn:
        conn.execute("""INSERT INTO transactions (player_id, kind, title, amount, created_at)
                        VALUES (%s, 'buy', 'Тестовая покупка', -100000, %s)""", (pid, M.now()))


def test_source_is_remembered_once_and_only_for_new_players(client, M, player):
    pid, _ = player
    name = f"t{pid}"
    assert M.capture_start(pid, f"src_{name.upper()}") is True      # регистр не важен
    assert M.capture_start(pid, f"src_{name}") is False             # второй раз не считаем
    assert M.capture_start(pid, "src_other") is False               # метка уже есть — не перезаписываем
    with M.db() as conn:
        assert conn.execute("SELECT source FROM player_sources WHERE player_id=%s", (pid,)).fetchone()["source"] == name


def test_ad_network_macros_after_double_underscore_do_not_split_stats(client, M, player):
    pid, _ = player
    assert M.capture_start(pid, "src_AdsGram__98765_AbC-1") is True
    with M.db() as conn:
        r = conn.execute("SELECT source, click_id FROM player_sources WHERE player_id=%s", (pid,)).fetchone()
    assert (r["source"], r["click_id"]) == ("adsgram", "98765_AbC-1")
    assert M.source_name("adsgram__x") is None and M.source_name("ads_gram") == "ads_gram"


def test_source_ignores_old_players_and_bad_codes(client, M, player):
    pid, _ = player
    for bad in ("src_", "src_a b", "src_" + "x" * 41, "ref_abc", "hello", ""):
        assert M.capture_start(pid, bad) is False
    set_player(M, pid, joined_at=datetime.now(timezone.utc) - timedelta(hours=2))
    assert M.capture_start(pid, f"src_old{pid}") is False


def test_player_with_deals_is_not_new(client, M, player):
    pid, _ = player
    _buy(M, pid)
    assert M.capture_start(pid, f"src_deal{pid}") is False


def test_src_report_counts_funnel_and_price_per_player(client, M, player):
    from app import admin
    pid, h = player
    name = f"r{pid}"
    other = pid + 1
    with M.db() as conn:
        conn.execute("DELETE FROM players WHERE id=%s", (other,))
    assert client.get("/api/state", headers={"X-Telegram-Init-Data": f"dev:{other}"}).status_code == 200
    assert M.capture_source(pid, f"src_{name}")
    assert M.capture_source(other, f"src_{name}")
    set_player(M, pid, nickname=f"Ник{pid}")
    _buy(M, pid)

    text, err = admin.sources_report(f"{name} 1.5к")
    assert err is None
    assert f"startapp=src_{name}" in text and "1 500" in text
    with M.db() as conn:
        r = M.source_rows(conn, name)[0]
    assert (r["players"], r["named"], r["buyers"], r["cost"]) == (2, 1, 1, 1500)
    line = M.source_line(r)
    assert "750 ₽</b> за игрока" in line and "1 500 ₽ за купившего" in line

    summary, err = admin.sources_report("")
    assert err is None and f"<b>{name}</b>" in summary and "Новых игроков за 7 дней" in summary


def test_src_report_new_link_without_players_and_bad_name(client, M):
    from app import admin
    name = f"empty{datetime.now().microsecond}"
    text, err = admin.sources_report(name)
    assert err is None and "Пока никто не пришёл" in text and "запиши цену" in text
    text, err = admin.sources_report("плохое имя")
    assert text is None and "латиница" in err


def test_referral_still_counts_and_refs_top_shows_it(client, M, player):
    from app import admin
    inviter, _ = player
    set_player(M, inviter, nickname=f"Друг{inviter}")
    friend = inviter + 1
    with M.db() as conn:
        conn.execute("DELETE FROM players WHERE id=%s", (friend,))
        conn.execute("DELETE FROM referrals WHERE invited_id=%s", (friend,))
    assert M.capture_start(friend, f"ref_{inviter}") is True
    with M.db() as conn:
        assert conn.execute("SELECT inviter_id FROM referrals WHERE invited_id=%s", (friend,)).fetchone()["inviter_id"] == inviter
        assert not conn.execute("SELECT 1 FROM player_sources WHERE player_id=%s", (friend,)).fetchone()

    today = datetime.now(timezone(timedelta(hours=3)))
    text, err = admin.referrals_top(f"{today:%d.%m}")
    assert err is None and f"Друг{inviter}" in text and "0 / 1" in text
    assert "Всего пришло по ссылкам" in text and "приглашали" in text
    assert admin.referrals_top("завтра")[0] is None
