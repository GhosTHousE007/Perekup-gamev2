"""Переезд базы: всё доезжает, прежний сервер во время переезда писать не может, ошибка ничего не ломает."""
import time

import psycopg
import pytest

from conftest import TEST_DB, needs_db

pytestmark = needs_db


@pytest.fixture
def pair(client):
    base = TEST_DB.rsplit("/", 1)[0]
    with psycopg.connect(TEST_DB, autocommit=True) as c:
        for n in ("move_old", "move_new"):
            c.execute(f"DROP DATABASE IF EXISTS {n} WITH (FORCE)")
            c.execute(f"CREATE DATABASE {n}")
    old, new = f"{base}/move_old", f"{base}/move_new"
    with psycopg.connect(old) as c:
        c.execute("""CREATE TABLE app_flags (key TEXT PRIMARY KEY, value TEXT, updated_at TIMESTAMPTZ DEFAULT now());
            CREATE TABLE p (id BIGSERIAL PRIMARY KEY, nick TEXT NOT NULL DEFAULT 'Имя {x} 100%', bal BIGINT CHECK (bal >= 0),
                            gone TEXT, tags BIGINT[] DEFAULT '{}', r REAL, d DATE, at TIMESTAMPTZ DEFAULT now(), UNIQUE (nick, bal));
            ALTER TABLE p DROP COLUMN gone;
            CREATE TABLE "Kid" (id SERIAL PRIMARY KEY, p_id BIGINT REFERENCES p(id) ON DELETE CASCADE, t TEXT);
            CREATE INDEX kid_part ON "Kid" (p_id DESC) WHERE t IS NOT NULL;
            INSERT INTO p (nick, bal, tags, r, d) SELECT 'и'||g||E'\\t\\n\\\\N ''"', g, ARRAY[g, NULL], g/3.0, '2026-12-25' FROM generate_series(1,3000) g;
            INSERT INTO "Kid" (p_id, t) SELECT id, CASE WHEN id%2=0 THEN 'x' END FROM p; DELETE FROM p WHERE id=3000""")
    from app import db_move
    yield db_move, old, new
    db_move.stop()
    time.sleep(.2)


def one(url, q):
    with psycopg.connect(url) as c:
        return c.execute(q).fetchone()


def test_moves_everything_and_blocks_old(pair):
    mv, old, new = pair
    assert mv.resolve(old, new) == new
    assert one(new, "SELECT count(*), sum(bal) FROM p") == one(old, "SELECT count(*), sum(bal) FROM p")
    assert one(new, "INSERT INTO p (bal) VALUES (5) RETURNING id, nick") == (3001, "Имя {x} 100%")   # счётчик не сбился
    with pytest.raises(psycopg.errors.LockNotAvailable):          # прежний сервер уже ничего не запишет
        with psycopg.connect(old) as c:
            c.execute("SET LOCAL lock_timeout='300ms'")
            c.execute("UPDATE p SET bal=1 WHERE id=1")
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        one(new, 'INSERT INTO "Kid" (p_id) VALUES (999999) RETURNING id')
    one(new, "UPDATE p SET bal=777777 WHERE id=1 RETURNING id")
    mv.finish()
    mv.stop()
    assert mv.resolve(old, new) == new                            # второй запуск ничего не копирует заново
    assert one(new, "SELECT bal FROM p WHERE id=1") == (777777,)


def test_failed_check_leaves_new_empty(pair, monkeypatch):
    mv, old, new = pair
    real = mv._check
    monkeypatch.setattr(mv, "_check", lambda c, n: (1, 1) if c.info.dbname == "move_new" and n == "p" else real(c, n))
    with pytest.raises(RuntimeError, match="не сошлась"):
        mv.resolve(old, new)
    assert one(new, "SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace") == (0,)
    one(old, "UPDATE p SET bal=9999 WHERE id=1 RETURNING id")     # старая снова принимает записи
    monkeypatch.undo()
    assert mv.resolve(old, new) == new


def test_not_empty_or_dead_new_is_refused(pair):
    mv, old, new = pair
    with psycopg.connect(new) as c:
        c.execute("CREATE TABLE x (id INT)")
    with pytest.raises(RuntimeError, match="не пустая"):
        mv.resolve(old, new)
    with pytest.raises(RuntimeError) as e:
        mv.resolve(old, "postgresql://u:secretpw@localhost:1/none")
    assert "secretpw" not in str(e.value)


def test_old_base_is_marked(pair):
    mv, old, new = pair
    mv._stop.clear()
    mv._fence(old, None, time.time() + .1)
    assert one(old, "SELECT value FROM app_flags WHERE key='db_moved'") == ("1",)


def test_unfinished_move_is_done_again(pair):
    """Скопировали, но сервер не поднялся: прежний играл дальше на старой базе — его записи не теряем."""
    mv, old, new = pair
    mv.resolve(old, new)
    mv.stop()
    time.sleep(.3)
    mv._now["url"] = None
    one(old, "UPDATE p SET bal=123456 WHERE id=2 RETURNING id")
    one(old, "INSERT INTO p (bal) VALUES (7) RETURNING id")
    assert mv.resolve(old, new) == new
    assert one(new, "SELECT bal FROM p WHERE id=2") == (123456,)
    assert one(new, "SELECT count(*), max(id) FROM p") == (3000, 3001)
    mv.finish()
    assert one(new, "SELECT done FROM db_moved") == (True,)
