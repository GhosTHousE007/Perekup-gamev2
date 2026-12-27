"""Живая память сервера: кто сейчас в игре, у кого что изменилось, короткие кеши.

Раньше каждый телефон раз в 5 секунд отмечался записью в базе, а фоновый поток опрашивал её круглые сутки,
даже когда никого нет. Теперь «кто онлайн» и «что поменялось» живут здесь, а база нужна только для того,
что нельзя потерять: деньги, машины, переписки.

Сервер у игры один, поэтому память у всех запросов общая (если серверов станет несколько — это место менять первым).
После перезапуска всё собирается заново из отметок игроков за несколько секунд.
"""
import threading
import time
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
from functools import wraps

ONLINE_TTL = 45                     # игрок «в игре», пока отмечается; телефон делает это раз в 12 секунд
BOOT = f"{int(time.time()):x}"      # после перезапуска номера изменений начинаются заново — чтобы не совпали со старыми

_lock = threading.Lock()
_seen = {}                          # игрок → когда отметился в последний раз (monotonic)
_unsaved = {}                       # игрок → то же обычным временем: ещё не записано в базу
_rev = {}                           # игрок → номер изменений: деньги, машины, чаты, уведомления
_sales = {}                         # игрок → номер изменений в его объявлениях (просмотры, избранное)
_last_seen = time.monotonic()       # когда отмечался хоть кто-нибудь (запуск считаем за отметку)
_wake = threading.Event()


# ---------------- кто в игре ----------------
def seen(pid):
    """Игрок отметился. True — только что зашёл: до этого его не было."""
    global _last_seen
    now = time.monotonic()
    with _lock:
        fresh = now - _seen.get(pid, -1e9) > ONLINE_TTL
        _seen[pid] = _last_seen = now
        _unsaved[pid] = time.time()
    if fresh:
        note_peak()                 # больше всего игроков бывает в момент, когда кто-то зашёл
        _wake.set()                 # фоновый поток мог спать: в игре никого не было
    return fresh


_peak = {}                          # день по Москве → (сколько было сразу, во сколько): ещё не записано в базу


def note_peak():
    n, t = online_count(), datetime.now(timezone(timedelta(hours=3)))
    with _lock:
        if n > _peak.get(f"{t:%Y-%m-%d}", (0,))[0]:
            _peak[f"{t:%Y-%m-%d}"] = (n, f"{t:%H:%M}")


def take_peak():
    with _lock:
        got = dict(_peak)
        _peak.clear()
    return got


def put_peak(got):
    """Записать не вышло — вернуть до следующего раза."""
    with _lock:
        for day, was in got.items():
            _peak[day] = max(was, _peak.get(day, was), key=lambda x: x[0])


def is_online(pid):
    return time.monotonic() - _seen.get(int(pid), -1e9) <= ONLINE_TTL


def online_ids():
    cut = time.monotonic() - ONLINE_TTL
    with _lock:
        return sorted(p for p, t in _seen.items() if t >= cut)


def online_count():
    return len(online_ids())


def quiet_for():
    """Сколько секунд в игре нет ни одного человека."""
    return time.monotonic() - _last_seen


def take_unsaved():
    """[(игрок, когда был в игре)] — кого пора записать в базу. Не записалось — вернуть через put_back."""
    with _lock:
        out = list(_unsaved.items())
        _unsaved.clear()
        if len(_seen) > 20_000:
            cut = time.monotonic() - 3600
            for p in [p for p, t in _seen.items() if t < cut]:
                del _seen[p]
    return out


def put_back(items):
    with _lock:
        for pid, at in items:
            _unsaved.setdefault(pid, at)


def wait(seconds, stop=None):
    """Пауза фонового потока. Кто-то зашёл в пустую игру — просыпаемся сразу."""
    _wake.wait(seconds)
    _wake.clear()
    return bool(stop and stop.is_set())


def wake():
    _wake.set()


# ---------------- кеши ----------------
_keeps = []                         # все кеши: если неясно, кого задела запись, сбрасываем их целиком


class Keep:
    """Кеш: значение живёт ttl секунд или до drop().

    Прочитанное ДО сброса сюда не попадёт: медленный запрос не вернёт в кеш то, что уже устарело.
    Когда срок вышел, обновляет один — остальные в это время получают прошлое значение, а не толпятся у базы."""

    def __init__(self, ttl, size=5000):
        self.ttl, self.size = ttl, size
        self._data, self._gen, self._all = {}, {}, 0
        self._busy, self._lock = set(), threading.Lock()
        _keeps.append(self)

    def get(self, key, load, ttl=None):
        now = time.monotonic()
        with self._lock:
            hit = self._data.get(key)
            if hit and (hit[0] > now or key in self._busy):
                return hit[1]
            mark = (self._all, self._gen.get(key, 0))
            self._busy.add(key)
        try:
            value = load()
        finally:
            with self._lock:
                self._busy.discard(key)
        with self._lock:
            if (self._all, self._gen.get(key, 0)) == mark:
                if len(self._data) >= self.size:
                    self._trim(now)
                life = ttl(value) if callable(ttl) else self.ttl if ttl is None else ttl
                self._data[key] = (now + life, value)
        return value

    def many(self, keys, load):
        """Несколько ключей разом: чего нет в кеше — одним запросом. load(недостающие) → {ключ: значение}."""
        now, out, miss = time.monotonic(), {}, {}
        with self._lock:
            for k in keys:
                hit = self._data.get(k)
                if hit and hit[0] > now:
                    out[k] = hit[1]
                else:
                    miss[k] = (self._all, self._gen.get(k, 0))
        if miss:
            got = load(list(miss))
            with self._lock:
                for k, v in got.items():
                    out[k] = v
                    if (self._all, self._gen.get(k, 0)) == miss.get(k):
                        if len(self._data) >= self.size:
                            self._trim(now)
                        self._data[k] = (now + self.ttl, v)
        return out

    def peek(self, key):
        """Значение, если оно ещё годится, иначе None. Ничего не загружает."""
        hit = self._data.get(key)
        return hit[1] if hit and hit[0] > time.monotonic() else None

    def drop(self, key=None):
        with self._lock:
            if key is None:
                self._data.clear()
                self._gen.clear()
                self._all += 1
                return
            self._data.pop(key, None)
            self._gen[key] = self._gen.get(key, 0) + 1
            if len(self._gen) > 10 * self.size:
                self._gen.clear()
                self._all += 1          # всё, что сейчас читается, в кеш не попадёт

    clear = drop

    def _trim(self, now):
        for k in [k for k, v in self._data.items() if v[0] <= now]:
            del self._data[k]
        while len(self._data) >= self.size:
            self._data.pop(next(iter(self._data)))


def per_tx(*tables):
    """Один и тот же вопрос в одной транзакции задаём базе один раз. tables — из каких таблиц ответ: запись в них его
    сбрасывает, в другие — нет (таблицы не названы — сбрасывает любая). Блокировка строк сбрасывает всё: пока её ждали,
    поменяться могло что угодно. Ответ — общий: менять его на месте нельзя."""
    deps = frozenset(tables)

    def wrap(fn):
        @wraps(fn)
        def run(conn, *args):
            memo = getattr(conn, "memo", None)
            if memo is None:
                return fn(conn, *args)
            key = (fn.__name__, *args)
            if key not in memo:
                memo[key] = (deps, fn(conn, *args))
            return memo[key][1]

        def put(conn, value, *args):
            """Ответ узнали заодно с другими — одним запросом на всех."""
            conn.memo[(fn.__name__, *args)] = (deps, value)

        run.put = put
        return run
    return wrap


# ---------------- что изменилось ----------------
_personal = []                      # личные кеши игроков: сбрасываются, как только у игрока что-то поменялось


def personal(ttl, size=5000):
    """Кеш с ключом «игрок»: живёт, пока у этого игрока ничего не меняется."""
    k = Keep(ttl, size)
    _personal.append(k)
    return k


def rev(pid):
    """Номер изменений игрока. Телефон сравнивает его со своим и перечитывает игру, только если он другой."""
    return f"{BOOT}.{_rev.get(int(pid), 0)}"


def forget(pid):
    """Забыть всё запомненное об этом игроке."""
    for k in _personal:
        k.drop(int(pid))


def forget_all():
    """Забыть всё обо всех: записал кто-то не из игры (команда в боте), и неизвестно, кого это касается."""
    for k in _keeps:
        k.drop()


def changed(pid):
    """У игрока что-то изменилось: забыть запомненное и сказать об этом его телефону при ближайшей отметке."""
    pid = int(pid)
    with _lock:
        _rev[pid] = _rev.get(pid, 0) + 1
    forget(pid)


def sales_rev(pid):
    return f"{BOOT}.{_sales.get(int(pid), 0)}"


def sales_changed(pid):
    pid = int(pid)
    with _lock:
        _sales[pid] = _sales.get(pid, 0) + 1


# ---------------- как себя чувствует база ----------------
# Чьи запросы к базе: «GET /api/state», а у фонового потока — «фон». Ставит guard.middleware.
source = ContextVar("source", default="фон")


class Stats:
    """Сколько раз за минуту трогали базу и как быстро она отвечает — видно в /api/health."""

    def __init__(self):
        self.by, self.born = {}, time.monotonic()        # вид запроса → [сколько раз пришёл, сколько запросов к базе сделал]
        self.sql = self.tx = self.last_min = self.last_min_tx = 0
        self._at, self._sql0, self._tx0 = time.monotonic(), 0, 0
        self.ping_ms, self.ok_at, self.bad_at = None, 0.0, 0.0

    def begin(self, seconds):
        self.tx += 1
        self.ok_at = time.monotonic()
        ms = seconds * 1000
        self.ping_ms = ms if self.ping_ms is None else self.ping_ms * .95 + ms * .05
        now = self.ok_at
        if now - self._at >= 60:
            k = 60 / (now - self._at)
            self.last_min, self.last_min_tx = round((self.sql - self._sql0) * k), round((self.tx - self._tx0) * k)
            self._at, self._sql0, self._tx0 = now, self.sql, self.tx

    def count(self, sql=0, came=0):
        """Запрос к базе (sql) или приход запроса от телефона (came) — на счёт того, кто сейчас работает."""
        self.sql += sql
        k = source.get()
        row = self.by.get(k)
        if row is None:
            if len(self.by) > 300:
                return
            row = self.by.setdefault(k, [0, 0])
        row[0] += came
        row[1] += sql

    def top(self, n=20):
        """На что уходит база: [вид запроса, приходов в минуту, запросов к базе в минуту, запросов к базе за раз]."""
        k = 60 / max(60, time.monotonic() - self.born)
        rows = sorted(self.by.items(), key=lambda x: -x[1][1])[:n]
        return [[name, round(came * k, 1), round(sql * k, 1), round(sql / came, 1) if came else None] for name, (came, sql) in rows]

    def failed(self):
        self.bad_at = time.monotonic()

    @property
    def ok(self):
        """Последнее обращение к базе удалось. Давно не обращались (все спят) — тоже хорошо."""
        return self.bad_at <= self.ok_at

    def view(self):
        idle = time.monotonic() - self.ok_at if self.ok_at else None
        busy = idle is not None and idle < 120
        return {"ping_ms": round(self.ping_ms, 1) if self.ping_ms is not None else None,
                "sql_per_min": self.last_min if busy else 0, "tx_per_min": self.last_min_tx if busy else 0,
                "idle_s": round(idle) if idle is not None else None}


db = Stats()
