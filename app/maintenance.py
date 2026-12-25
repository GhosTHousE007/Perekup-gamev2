# Технические работы.
# 1) Вручную: админ шлёт боту /tex — плашка у всех игроков (ещё раз /tex — выключить).
# 2) Сами при обновлении: сервер раз в 20 секунд смотрит последний коммит в GitHub.
#    Если он новее того, на котором сервер запущен, — значит Render уже собирает обнову:
#    включаем плашку. Новый сервер стартует на свежем коммите — плашка гаснет,
#    а игра у игроков видит новую сборку и сама перезагружается.
import hashlib
import os
import re
import threading
import time
import urllib.request

REFS_URL = os.getenv(
    "UPDATE_REFS_URL",
    "https://github.com/GhosTHousE007/Perekup-gamev2.git/info/refs?service=git-upload-pack",
)
OWN_COMMIT = (os.getenv("RENDER_GIT_COMMIT") or "").strip()
BRANCH = (os.getenv("RENDER_GIT_BRANCH") or "main").strip()
CHECK_EVERY = 20            # секунд
DEPLOY_TIMEOUT = 20 * 60    # если обнова так и не приехала — через 20 минут плашка сама уходит

_db = None
_notify = None
_build = "dev"
_flags = {"manual": None, "skip": None}     # что включено прямо сейчас; в базе — копия на случай перезапуска сервера
_auto = {"sha": None, "since": 0.0}
_thread = None
_stop = threading.Event()


def build_id():
    return _build


def _calc_build(static_dir):
    if OWN_COMMIT:
        return OWN_COMMIT[:12]
    h = hashlib.sha1()
    for root, _dirs, files in os.walk(static_dir):
        for name in sorted(files):
            path = os.path.join(root, name)
            try:
                st = os.stat(path)
            except OSError:
                continue
            h.update(f"{name}:{st.st_size}:{int(st.st_mtime)}".encode())
    return "dev-" + h.hexdigest()[:10]


# ---------- хранение в базе ----------

def _ensure_table(conn):
    conn.execute("CREATE TABLE IF NOT EXISTS app_flags (key TEXT PRIMARY KEY, value TEXT, updated_at TIMESTAMPTZ DEFAULT now())")


def _set(key, value):
    with _db() as conn:
        if value is None:
            conn.execute("DELETE FROM app_flags WHERE key=%s", (key,))
        else:
            conn.execute(
                "INSERT INTO app_flags (key, value, updated_at) VALUES (%s, %s, now()) "
                "ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()",
                (key, value),
            )


def _save(key, value):
    """Плашка уже переключилась; база нужна, только чтобы пережить перезапуск сервера. False — не записалось."""
    try:
        _set(key, value)
        return True
    except Exception as error:
        print(f"[MAINTENANCE] {type(error).__name__}: {error}")
        return False


def set_manual(text):
    """text=None — выключить; строка (можно пустую) — включить. Работает, даже если база не отвечает:
    тогда вернёт False — после перезапуска сервера переключать придётся заново."""
    _flags["manual"] = None if text is None else (text or "-")
    return _save("maintenance", _flags["manual"])


def skip_deploy():
    """Админ выключил плашку во время ожидания обновы — текущий коммит больше не ждём."""
    if _auto["sha"]:
        _flags["skip"] = _auto["sha"]
        _save("deploy_skip", _auto["sha"])


def state():
    manual = _flags["manual"]
    deploy = bool(
        _auto["sha"] and _auto["sha"] != _flags["skip"]
        and time.time() - _auto["since"] < DEPLOY_TIMEOUT
    )
    text = manual if manual and manual != "-" else ""
    return {
        "on": bool(manual) or deploy,
        "reason": "deploy" if deploy and not manual else ("manual" if manual else None),
        "text": text,
        "build": _build,
    }


def brief():
    """Для отметки игрока: идут ли техработы и какая сборка сейчас на сервере."""
    return {"on": state()["on"], "build": _build}


# ---------- слежение за GitHub ----------

def _remote_head():
    req = urllib.request.Request(REFS_URL, headers={"User-Agent": "git/2.40 perekup-game"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = resp.read(200_000)
    m = re.search(rb"([0-9a-f]{40}) refs/heads/" + re.escape(BRANCH.encode()) + rb"\b", data)
    return m.group(1).decode() if m else None


def _watch():
    while not _stop.wait(CHECK_EVERY):
        try:
            head = _remote_head()
        except Exception as error:
            print(f"[MAINTENANCE WATCH] {type(error).__name__}: {error}")
            continue
        if not head:
            continue
        if head.startswith(OWN_COMMIT) or OWN_COMMIT.startswith(head):
            _auto.update(sha=None, since=0.0)
            continue
        if _auto["sha"] != head:
            _auto.update(sha=head, since=time.time())
            print(f"[MAINTENANCE] вышла обнова {head[:7]} — включаю техработы")
            try:
                _set("deploy_pending", head)
            except Exception as error:
                print(f"[MAINTENANCE] {type(error).__name__}: {error}")
            _say(f"🚀 Пришло обновление <code>{head[:7]}</code>.\n🛠 Включил техработы у всех игроков — как только новая версия запустится, игра у всех сама перезагрузится.")


def _say(text):
    if _notify:
        try:
            _notify(text)
        except Exception as error:
            print(f"[MAINTENANCE NOTIFY] {type(error).__name__}: {error}")


def setup(db, static_dir, notify=None):
    """Вызывается при старте сервера."""
    global _db, _notify, _build, _thread
    _db, _notify = db, notify
    _build = _calc_build(static_dir)
    with _db() as conn:
        _ensure_table(conn)
        saved = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM app_flags").fetchall()}
    _flags.update(manual=saved.get("maintenance"), skip=saved.get("deploy_skip"))
    # Новый сервер поднялся на том коммите, которого ждали, — сообщаем админу.
    try:
        pending = saved.get("deploy_pending")
        if pending and OWN_COMMIT and pending.startswith(OWN_COMMIT[:12]):
            _set("deploy_pending", None)
            _say(f"✅ Обновление <code>{OWN_COMMIT[:7]}</code> выложено. Техработы сняты, игра у игроков перезагружается.")
    except Exception as error:
        print(f"[MAINTENANCE] {type(error).__name__}: {error}")
    if OWN_COMMIT and _thread is None:
        _stop.clear()
        _thread = threading.Thread(target=_watch, name="update-watch", daemon=True)
        _thread.start()
    print(f"[MAINTENANCE OK] сборка {_build}")


def stop():
    _stop.set()
