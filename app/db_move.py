"""Переезд базы на новый адрес — один раз, сам, при запуске сервера.

В Render добавляют DATABASE_URL_NEW (пустая база), старую DATABASE_URL не трогают. Сервер при запуске:
1. запрещает запись в старую базу — прежний сервер ещё работает, и его записи иначе потерялись бы;
2. переносит таблицы и данные, сверяет каждую таблицу по числу строк и контрольной сумме;
3. ставит в новой базе отметку «скопировано» — всё одной транзакцией;
4. когда сервер полностью поднялся и готов принимать игроков — отметку «переезд закончен» (finish).
Дальше игра всегда работает с новой базой. Любая ошибка до этого — сервер не запускается: Render оставляет прежний,
он продолжает работать со старой базой, а при следующей попытке копия делается заново. Двух живых баз не бывает.
"""
import json
import os
import re
import threading
import time
import urllib.request

import psycopg
from psycopg import sql

FENCE_FOR = 15 * 60          # сколько держим старую базу закрытой: прежний сервер за это время точно остановится
MARK = "db_moved"
_stop = threading.Event()
_now = {"url": None}          # переехали прямо сейчас, этим запуском: осталось подтвердить


def clean(text):
    return re.sub(r"(postgres(?:ql)?://|password=)\S+", r"\1***", str(text))[:400]


def name_of(url):
    return "Neon PostgreSQL" if "neon.tech" in url else "Render PostgreSQL" if re.search(r"@dpg-|\.render\.com", url) else "PostgreSQL"


def _connect(url, **kw):
    return psycopg.connect(url, connect_timeout=15, prepare_threshold=None, keepalives=1, keepalives_idle=20,
                           keepalives_interval=5, keepalives_count=3, **kw)


def _tables(conn):
    return [r[0] for r in conn.execute("""SELECT relname::text FROM pg_class
        WHERE relnamespace='public'::regnamespace AND relkind='r' AND relname<>%s ORDER BY 1""", (MARK,))]


def _tune(conn):
    """Одинаковый вид дат и чисел с обеих сторон — иначе контрольные суммы не сойдутся."""
    conn.execute("SET LOCAL TimeZone='UTC'; SET LOCAL DateStyle='ISO, YMD'; SET LOCAL extra_float_digits=3;"
                 "SET LOCAL statement_timeout=0; SET LOCAL idle_in_transaction_session_timeout=0")


def _lock(conn, wait="20s"):
    """Читать старую базу можно, писать нельзя — до конца этой транзакции."""
    _tune(conn)
    conn.execute(sql.SQL("SET LOCAL lock_timeout={}").format(sql.Literal(wait)))
    names = _tables(conn)
    if not names:
        raise RuntimeError("старая база пустая")
    conn.execute(sql.SQL("LOCK TABLE {} IN EXCLUSIVE MODE").format(sql.SQL(",").join(sql.Identifier("public", n) for n in names)))
    return names


def _check(conn, name):
    return conn.execute(sql.SQL("SELECT count(*), coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) FROM {} t")
                        .format(sql.Identifier("public", name))).fetchone()


def _sequences(old):
    return old.execute("""SELECT s.relname::text, t.relname::text, a.attname::text, format_type(q.seqtypid, NULL)
        FROM pg_class s JOIN pg_sequence q ON q.seqrelid=s.oid
        LEFT JOIN pg_depend d ON d.objid=s.oid AND d.classid='pg_class'::regclass AND d.deptype='a'
        LEFT JOIN pg_class t ON t.oid=d.refobjid LEFT JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=d.refobjsubid
        WHERE s.relkind='S' AND s.relnamespace='public'::regnamespace""").fetchall()


def _copy(old, new, names):
    odd = old.execute("""SELECT (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('v','m','p','f'))
        + (SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid WHERE c.relnamespace='public'::regnamespace
           AND c.relkind='r' AND a.attnum>0 AND (a.attgenerated<>'' OR a.attidentity<>''))
        + (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal)""").fetchone()[0]
    if odd:
        raise RuntimeError("в базе есть то, что переезд не умеет переносить")
    seqs = _sequences(old)
    for seq, _t, _c, kind in seqs:
        new.execute(sql.SQL("CREATE SEQUENCE {} AS " + kind).format(sql.Identifier("public", seq)))
    for name in names:
        cols = old.execute("""SELECT a.attname::text, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)
            FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
            WHERE a.attrelid=%s::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum""", (f'public."{name}"',)).fetchall()
        table = sql.Identifier("public", name)
        new.execute(sql.SQL("CREATE TABLE {} ({})").format(table, sql.SQL(", ").join(
            sql.SQL("{} " + kind.replace("{", "{{").replace("}", "}}")).format(sql.Identifier(col))
            + sql.SQL((" DEFAULT " + default if default else "").replace("{", "{{").replace("}", "}}")).format()
            + sql.SQL(" NOT NULL" if must else "") for col, kind, must, default in cols)))
        listed = sql.SQL(", ").join(sql.Identifier(c[0]) for c in cols)
        with old.cursor().copy(sql.SQL("COPY {} ({}) TO STDOUT").format(table, listed)) as src, \
                new.cursor().copy(sql.SQL("COPY {} ({}) FROM STDIN").format(table, listed)) as dst:
            for block in src:
                dst.write(block)
    for seq, table, col, _k in seqs:
        last, called = old.execute(sql.SQL("SELECT last_value, is_called FROM {}").format(sql.Identifier("public", seq))).fetchone()
        new.execute("SELECT setval(%s::regclass, %s, %s)", (f'public."{seq}"', last, called))
        if table and col:
            new.execute(sql.SQL("ALTER SEQUENCE {} OWNED BY {}").format(sql.Identifier("public", seq), sql.Identifier("public", table, col)))
    # сначала ключи, потом внешние ссылки на них; NOT NULL уже стоят
    for name, table, text in old.execute("""SELECT conname::text, conrelid::regclass::text, pg_get_constraintdef(oid) FROM pg_constraint
            WHERE connamespace='public'::regnamespace AND conrelid<>0 AND contype<>'n' ORDER BY contype='f', conname""").fetchall():
        new.execute(f"ALTER TABLE {table} ADD CONSTRAINT {sql.Identifier(name).as_string(new)} {text}".encode())
    for (text,) in old.execute("""SELECT pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid
            WHERE c.relnamespace='public'::regnamespace
            AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid=i.indexrelid AND k.contype IN ('p','u','x'))""").fetchall():
        new.execute(text.encode())


def _verify(old, new, names):
    if _tables(new) != names:
        raise RuntimeError("не сошёлся список таблиц")
    rows = 0
    for name in names:
        was, now = _check(old, name), _check(new, name)
        if was != now:
            raise RuntimeError(f"таблица {name} не сошлась: было {was[0]} строк, стало {now[0]}")
        rows += was[0]
    shape = """SELECT (SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid WHERE c.relnamespace='public'::regnamespace),
        (SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype<>'n'),
        (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='S')"""
    if old.execute(shape).fetchone() != new.execute(shape).fetchone():
        raise RuntimeError("не сошлись индексы или ключи")
    return rows


def _tidy(new_url):
    """Свежие таблицы сразу прибираем: иначе база делала бы это сама, пока люди играют."""
    try:
        with _connect(new_url, autocommit=True) as c:
            c.execute("VACUUM (FREEZE, ANALYZE)")
    except psycopg.Error as error:
        print(f"[DB MOVE] VACUUM: {clean(error)}")


def _fence(old_url, conn, until):
    """Держим старую базу закрытой для записи, пока прежний сервер не остановится, и помечаем её устаревшей."""
    try:
        while not _stop.is_set() and time.time() < until:
            try:
                if conn is None:
                    conn = _connect(old_url)
                    _lock(conn, "5s")
                conn.execute("SELECT 1")
            except psycopg.Error as error:
                print(f"[DB MOVE] запрет записи: {type(error).__name__}: {clean(error)}")
                if conn is not None:
                    conn.close()
                conn = None
                _stop.wait(1)
                continue
            _stop.wait(5)
        if conn is not None and not _stop.is_set():
            conn.execute("""INSERT INTO app_flags (key, value, updated_at) VALUES (%s, '1', now())
                            ON CONFLICT (key) DO UPDATE SET value='1', updated_at=now()""", (MARK,))
            conn.commit()
            print("[DB MOVE] старая база помечена устаревшей")
    except Exception as error:  # noqa: BLE001 — игра уже работает на новой базе
        print(f"[DB MOVE] {type(error).__name__}: {clean(error)}")
    finally:
        if conn is not None:
            conn.close()


def _start_fence(old_url, conn, seconds):
    _stop.clear()
    threading.Thread(target=_fence, args=(old_url, conn, time.time() + seconds), name="db-fence", daemon=True).start()


def stop():
    _stop.set()


def _marked(conn):
    """(сколько секунд назад скопировали, закончен ли переезд) или None."""
    if conn.execute("SELECT to_regclass(%s)", (f"public.{MARK}",)).fetchone()[0] is None:
        return None
    return conn.execute(f"SELECT extract(epoch FROM now()-at)::float, done FROM {MARK}").fetchone()


def _wipe(conn):
    """Копия, на которой сервер так и не поднялся: игроков в ней не было, а старая база с тех пор ушла вперёд."""
    for name in _tables(conn) + [MARK]:
        conn.execute(sql.SQL("DROP TABLE {} CASCADE").format(sql.Identifier("public", name)))
    for (name,) in conn.execute("SELECT relname::text FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='S'").fetchall():
        conn.execute(sql.SQL("DROP SEQUENCE {} CASCADE").format(sql.Identifier("public", name)))


def finish():
    """Сервер поднялся на новой базе и готов принимать игроков: переезд закончен, назад дороги нет."""
    url, _now["url"] = _now["url"], None
    if not url:
        return
    with _connect(url) as conn:
        conn.execute(f"UPDATE {MARK} SET done=true")
    print("[DB MOVE] переезд закончен")
    threading.Thread(target=_tidy, args=(url,), name="db-tidy", daemon=True).start()


def _move(old_url, new_url):
    old = None
    try:
        with _connect(new_url) as new:
            _tune(new)
            new.execute("SELECT pg_advisory_xact_lock(770077)")          # второй такой же сервер подождёт и увидит отметку
            mark = _marked(new)
            if mark and mark[1]:
                if mark[0] < FENCE_FOR:                                  # перезапустились сразу после переезда
                    _start_fence(old_url, None, FENCE_FOR - mark[0])
                return None
            if mark:
                _wipe(new)
            if _tables(new):
                raise RuntimeError("новая база не пустая")
            for attempt in range(4):
                old = _connect(old_url)
                try:
                    names = _lock(old)
                    break
                except (psycopg.errors.DeadlockDetected, psycopg.errors.LockNotAvailable):
                    old.close()
                    if attempt == 3:
                        raise
            began = time.time()
            _copy(old, new, names)
            rows = _verify(old, new, names)
            new.execute(f"CREATE TABLE {MARK} (at TIMESTAMPTZ NOT NULL DEFAULT now(), tables INTEGER, row_count BIGINT, done BOOLEAN NOT NULL DEFAULT false)")
            new.execute(f"INSERT INTO {MARK} (at, tables, row_count) VALUES (clock_timestamp(), %s, %s)", (len(names), rows))
        _start_fence(old_url, old, FENCE_FOR)
        _now["url"] = new_url
        old = None
        try:
            with _connect(new_url, autocommit=True) as new:
                new.execute("ANALYZE")
        except psycopg.Error as error:
            print(f"[DB MOVE] ANALYZE: {clean(error)}")
        return len(names), rows, time.time() - began
    finally:
        if old is not None:
            old.close()


def _tell(text):
    """Бот в этот момент ещё не запущен — пишем владельцу напрямую."""
    token, admin = os.getenv("BOT_TOKEN", "").strip(), os.getenv("ADMIN_ID", "").strip()
    if not token or not admin:
        return
    try:
        urllib.request.urlopen(urllib.request.Request(
            f"https://api.telegram.org/bot{token}/sendMessage", headers={"Content-Type": "application/json"},
            data=json.dumps({"chat_id": int(admin), "text": text}).encode()), timeout=10).close()
    except Exception as error:  # noqa: BLE001
        print(f"[DB MOVE] сообщение не ушло: {type(error).__name__}")


def resolve(old_url, new_url):
    """С какой базой работать. Если надо — сначала переезжает."""
    if not new_url or new_url == old_url:
        if old_url and "neon.tech" in old_url:
            with _connect(old_url) as conn:
                if conn.execute("SELECT to_regclass('public.app_flags')").fetchone()[0] and \
                        conn.execute("SELECT 1 FROM app_flags WHERE key=%s", (MARK,)).fetchone():
                    raise RuntimeError("Игра уже переехала, это старая база. Верни DATABASE_URL_NEW в Render")
        return old_url
    try:
        done = _move(old_url, new_url)
    except Exception as error:
        why = f"{type(error).__name__}: {clean(error)}"
        print(f"[DB MOVE ERROR] {why}")
        _tell(f"⚠️ Новая база не подключилась или переезд не прошёл, сервер с ней не запустился.\nПричина: {why}")
        raise RuntimeError(f"Переезд базы: {why}") from None
    if done:
        text = f"таблиц {done[0]}, записей {done[1]:,}, за {done[2]:.0f} с".replace(f"{done[1]:,}", f"{done[1]:,}".replace(",", " "))
        print(f"[DB MOVE OK] {text}")
        _tell(f"✅ База переехала: {text}. Всё сверено.")
    return new_url
