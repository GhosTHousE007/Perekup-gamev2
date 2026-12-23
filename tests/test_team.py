"""Команда для уведомлений (/team): кому, кроме владельца, приходят сообщения о рефералах и подписках."""
import os

from conftest import needs_db, set_player


def test_owner_first_then_team_without_repeats(monkeypatch):
    from app import telegram_admin as T
    monkeypatch.setattr(T, "ADMIN_ID", 111)
    monkeypatch.setattr(T, "TEAM_IDS", {333, 111, 222})
    assert T._recipients() == [111, 222, 333]
    monkeypatch.setattr(T, "ADMIN_ID", None)
    assert T._recipients() == [111, 222, 333]


def _record(monkeypatch, M):
    calls = []
    monkeypatch.setattr(M, "_notify_admin", lambda text, team=False: calls.append((text, team)))
    return calls


@needs_db
def test_team_add_list_remove(client):
    from app import admin
    cid = 900_000_000 + os.getpid()
    admin.team_remove(cid)
    assert admin.team_add(cid) is True
    assert admin.team_add(cid) is False                       # второй раз не дублируем
    assert cid in [int(r["chat_id"]) for r in admin.team_list()]
    assert admin.team_remove(cid) is True
    assert admin.team_remove(cid) is False
    assert cid not in [int(r["chat_id"]) for r in admin.team_list()]


@needs_db
def test_referral_and_social_alerts_go_to_team_but_ads_stay_with_owner(client, M, player, monkeypatch):
    inviter, h = player
    set_player(M, inviter, nickname=f"Команда{inviter}")
    friend = inviter + 1
    with M.db() as conn:
        conn.execute("DELETE FROM players WHERE id=%s", (friend,))
        conn.execute("DELETE FROM referrals WHERE invited_id=%s", (friend,))
    calls = _record(monkeypatch, M)
    assert M.capture_start(friend, f"ref_{inviter}") is True
    assert calls and calls[-1][1] is True and "реферальной" in calls[-1][0]

    monkeypatch.setattr(M, "SOCIAL_WAIT", 0)
    assert client.post("/api/social/youtube/open", headers=h).status_code == 200
    assert client.post("/api/social/youtube/claim", headers=h).status_code == 200
    assert calls[-1][1] is True and "YouTube" in calls[-1][0]

    newbie = inviter + 3
    with M.db() as conn:
        conn.execute("DELETE FROM players WHERE id=%s", (newbie,))
    assert M.capture_start(newbie, f"src_team{inviter}") is True    # первый по рекламной ссылке — только владельцу
    assert calls[-1][1] is False and "Реклама заработала" in calls[-1][0]
