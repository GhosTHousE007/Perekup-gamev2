"""Общие настройки тестов.

Тесты с базой запускаются на ОТДЕЛЬНОЙ пустой базе — никогда не на боевой:
    TEST_DATABASE_URL=postgresql://user:pass@localhost/perekup_test python -m pytest -q
Без TEST_DATABASE_URL выполняются только тесты без базы (разбор цен и т.п.).
"""
import itertools
import os
import sys
import time

import pytest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)

TEST_DB = os.getenv("TEST_DATABASE_URL", "")
if TEST_DB:
    os.environ["DATABASE_URL"] = TEST_DB
os.environ.pop("BOT_TOKEN", None)          # без токена: вход по заголовку dev:<id>, бот не стартует
os.environ.pop("RENDER", None)             # пинг сервера выключен
os.environ.pop("GIGACHAT_AUTH_KEY", None)  # ИИ не дёргаем — работают запасные ответы

needs_db = pytest.mark.skipif(not TEST_DB, reason="нужен TEST_DATABASE_URL (пустая тестовая база)")
_ids = itertools.count(int(os.getenv("TEST_PID_BASE", 10_000_000 + (int(time.time()) % 100_000) * 100)), 2)


@pytest.fixture(scope="session")
def client():
    if not TEST_DB:
        pytest.skip("нужен TEST_DATABASE_URL")
    from fastapi.testclient import TestClient
    from app import main as M
    with TestClient(M.app) as c:
        yield c


@pytest.fixture
def M():
    from app import main as M
    return M


@pytest.fixture(autouse=True)
def plain_plates(request, monkeypatch):
    """Номер на чужой машине случайный, а хороший ещё и делает её дороже. Там, где проверяют другие цены, на всех машинах номера обычные."""
    if request.node.path.name != "test_plates.py":
        from app import plates
        monkeypatch.setattr(plates, "of_car", lambda *a, **k: "Н852УТ 45")


@pytest.fixture
def player(client, M):
    """Свежий игрок: возвращает (id, заголовки). Баланс и уровень можно задать через set_player."""
    pid = next(_ids)
    with M.db() as conn:
        conn.execute("DELETE FROM players WHERE id=%s", (pid,))
    h = {"X-Telegram-Init-Data": f"dev:{pid}"}
    assert client.get("/api/state", headers=h).status_code == 200
    return pid, h


def set_player(M, pid, **fields):
    with M.db() as conn:
        for k, v in fields.items():
            conn.execute(f"UPDATE players SET {k}=%s WHERE id=%s", (v, pid))


def balance(M, pid):
    with M.db() as conn:
        return int(conn.execute("SELECT balance FROM players WHERE id=%s", (pid,)).fetchone()["balance"])


@pytest.fixture(autouse=True)
def fresh_limits():
    """Все тесты идут с одного адреса: лимит запросов у каждого свой, иначе быстрый прогон в него упирается."""
    guard = sys.modules.get("app.guard")
    if guard:
        guard.ips.state.clear()
        guard.players.state.clear()
    yield
