"""Авторынок в памяти: 800 объявлений, которые смотрят все игроки.

Раньше каждая прокрутка ленты и каждый фильтр заставляли базу трижды перебирать все объявления.
Теперь они лежат здесь, а с базой сверяемся, только если рынок менялся: берём номера объявлений с версией строки
(xmin — база сама меняет её при любой правке) и дочитываем лишь новые и изменённые.
Покупка по-прежнему идёт через базу: там и проверяется, что машина ещё продаётся.
"""
import random
import threading
import time
from datetime import datetime, timedelta, timezone

from . import car_catalog, world

FULL_EVERY = 600                # даже если никто не сказал, что рынок менялся, — сверяемся раз в 10 минут
_lock = threading.Lock()
_ads, _ver = {}, {}             # номер → объявление, номер → версия строки
_sorted = {}                    # порядок → готовый список
_want, _have, _at = 1, 0, -1e9
_opened = {}                    # номер → сколько раз игроки открыли объявление

VIEWS_FROM = datetime(2026, 12, 25, 3, 0, tzinfo=timezone.utc)   # с этого момента просмотры считаются по времени, а не в базе


def ad_views(row):
    """Просмотры чужого объявления: растут сами, 14–40 в час, у каждой машины со своей скоростью.
    Раньше ради этого база переписывала сотню строк каждые 20 секунд."""
    base = int(row.get("views") or 0)
    listed = row.get("listed_at")
    if not listed:
        return base
    hours = (datetime.now(timezone.utc) - max(listed, VIEWS_FROM)) / timedelta(hours=1)
    rate = 14 + (int(row.get("mileage") or 0) * 31 + int(row.get("year") or 0)) % 27
    return base + int(max(0.0, min(hours, 12.0)) * rate) + _opened.get(row["id"], 0)


def opened(car_id):
    """Игрок открыл объявление — плюс один просмотр."""
    if len(_opened) > 5000:
        _opened.clear()
    _opened[car_id] = _opened.get(car_id, 0) + 1


class Ad:
    __slots__ = ("row", "json", "id", "price", "brand", "model", "pair", "text", "listed", "hidden", "year", "mileage",
                 "condition", "tag", "city", "gearbox", "body", "seller")

    def __init__(self, row):
        from . import main as M
        row = dict(row)
        self.hidden = frozenset(row.pop("hidden_from", None) or ())
        row.pop("v", None)
        self.row = row
        self.json = M.market_car_json(row)
        self.id, self.price = int(row["id"]), int(row["price"])
        self.year, self.mileage = row["year"], row["mileage"]
        self.condition, self.tag, self.city = row["condition"], row["tag"] or "", row["city"]
        self.gearbox, self.body, self.seller = row["gearbox"], row["body"], row["seller_id"]
        self.brand = row["brand"] if row["brand"] is not None else str(row["name"] or "").split(" ")[0]
        self.model = row["model"] or ""
        self.pair = f"{row['brand'] or ''}|{row['model'] or ''}"
        self.text = f"{row['name']} {row['year']}".lower()
        self.listed = row["listed_at"].timestamp() if row["listed_at"] else float("-inf")

    def view(self):
        return {**self.json, "views": ad_views(self.row)}


# ---------------- сверка с базой ----------------
def stale():
    """Рынок изменился (новое объявление, покупка, снятие) — при следующем показе сверимся с базой."""
    global _want
    _want += 1


def _sync(conn):
    global _ads, _ver, _sorted, _have, _at
    from . import main as M
    goal = _want
    ver = {r["id"]: r["v"] for r in conn.execute(
        "SELECT id, xmin::text AS v FROM cars WHERE status='market' AND owner_id IS NULL").fetchall()}
    need = [i for i, v in ver.items() if _ver.get(i) != v]
    ads = {i: a for i, a in _ads.items() if i in ver}
    if need:
        for i in need:
            ads.pop(i, None)
        for r in conn.execute(f"""SELECT {M.PUBLIC_CAR_FIELDS}, hidden_from, xmin::text AS v FROM cars
                                  WHERE id = ANY(%s) AND status='market' AND owner_id IS NULL""", (need,)).fetchall():
            ads[r["id"]] = Ad(r)
            ver[r["id"]] = r["v"]
    _ads, _ver, _sorted = ads, {i: ver[i] for i in ads}, {}
    _have, _at = goal, time.monotonic()


def ads(conn):
    """{номер: объявление} — всё, что сейчас на рынке. conn — текущая транзакция: второе соединение не берём."""
    if (_have != _want or time.monotonic() - _at > FULL_EVERY) and not conn.wrote:
        # сверяет один, остальные в это время смотрят прошлый список; ждём только самый первый раз
        if _lock.acquire(blocking=not _ads):
            try:
                if _have != _want or time.monotonic() - _at > FULL_EVERY:
                    _sync(conn)
            finally:
                _lock.release()
    return _ads


ORDER = {
    "date": lambda a: (-a.listed, -a.id),
    "cheap": lambda a: (a.price, -a.id),
    "expensive": lambda a: (-a.price, -a.id),
    "mileage": lambda a: (a.mileage or 0, -a.id),
    "year": lambda a: (-(a.year or 0), -a.id),
}


def ordered(conn, sort="date"):
    have = ads(conn)
    key = sort if sort in ORDER else "date"
    ready = _sorted.get(key)
    if ready is None or ready[0] is not have:
        ready = _sorted[key] = (have, sorted(have.values(), key=ORDER[key]))
    return ready[1]


def get(conn, car_id, pid=None):
    """Объявление с рынка или None: снято, куплено или этому игроку не показывается."""
    a = ads(conn).get(int(car_id))
    return a if a and (pid is None or pid not in a.hidden) else None


# ---------------- фильтры ----------------
def _csv(value):
    return [v for v in (value or "").split(",") if v.strip()]


def _num(params, key):
    v = params.get(key)
    return int(v) if v and str(v).isdigit() else None


def matcher(params, pid=None, skip_price=False):
    """Проверка объявления по фильтрам игрока — одна функция на все условия."""
    tests = []
    if pid is not None:
        tests.append(lambda a: pid not in a.hidden)
    brands = set(_csv(params.get("brand")))
    if brands:
        tests.append(lambda a: a.brand in brands)
    models = {m for m in (params.get("model") or "").split(";;") if "|" in m}
    if models:
        tests.append(lambda a: a.pair in models)
    if not skip_price:
        seg = car_catalog.SEGMENTS.get(params.get("seg") or "")
        if seg:
            tests.append(lambda a: seg[0] <= a.price < seg[1])
        lo, hi = _num(params, "pmin"), _num(params, "pmax")
        if lo is not None:
            tests.append(lambda a: a.price >= lo)
        if hi is not None:
            tests.append(lambda a: a.price <= hi)
    y1, y2, km = _num(params, "ymin"), _num(params, "ymax"), _num(params, "kmax")
    if y1 is not None:
        tests.append(lambda a: a.year is not None and a.year >= y1)
    if y2 is not None:
        tests.append(lambda a: a.year is not None and a.year <= y2)
    if km is not None:
        tests.append(lambda a: a.mileage is not None and a.mileage <= km)
    conds = _csv(params.get("cond"))
    if conds:
        # «Битая» — не состояние, а метка объявления; битые не попадают в обычные состояния
        wreck, normal = "Битая" in conds, {c for c in conds if c != "Битая"}
        tests.append(lambda a: (wreck if a.tag == "wreck" else a.condition in normal))
    cities = {c for c in _csv(params.get("city")) if world.is_city(c)}
    if cities:
        tests.append(lambda a: a.city in cities)
    if params.get("box") in ("Автомат", "Механика"):
        tests.append(lambda a: a.gearbox == params["box"])
    if params.get("deal") in ("1", "true"):
        tests.append(lambda a: a.tag == "deal")
    words = [w for w in (params.get("q") or "").strip().lower().split() if w][:6]
    if words:
        tests.append(lambda a: all(w in a.text for w in words))
    return lambda a: all(t(a) for t in tests)


SEG_COUNTS = [("s1", 0, 300_000), ("s2", 300_000, 1_000_000), ("s3", 1_000_000, 3_000_000), ("s4", 3_000_000, 10_000_000),
              ("s5", 10_000_000, 50_000_000), ("s6", 50_000_000, 100_000_000), ("s7", 100_000_000, 300_000_000),
              ("s8", 300_000_000, float("inf"))]


def search(conn, params, pid, sort="date", offset=0, limit=20, counts=False):
    """Лента рынка: {"total", "items"} и, если просят, сколько объявлений в каждом ценовом классе."""
    everything = ordered(conn, sort)
    found = list(filter(matcher(params, pid), everything))
    out = {"total": len(found), "items": [a.view() for a in found[offset:offset + limit]]}
    if counts:
        prices = [a.price for a in filter(matcher(params, pid, skip_price=True), everything)]
        out["seg_counts"] = {k: sum(1 for p in prices if lo <= p < hi) for k, lo, hi in SEG_COUNTS}
    return out


def similar(conn, item, pid, lo, hi, n=4):
    """Похожие: та же цена и та же марка или кузов."""
    pool = [a for a in ads(conn).values()
            if a.id != item["id"] and pid not in a.hidden and lo <= a.price < hi
            and (a.brand == item.get("brand") or (a.body is not None and a.body == item.get("body")))]
    return [a.view() for a in random.sample(pool, min(n, len(pool)))]


def by_city(conn):
    out = {}
    for a in ads(conn).values():
        out[a.city] = out.get(a.city, 0) + 1
    return out


def by_model(conn, pid):
    out = {}
    for a in ads(conn).values():
        if pid not in a.hidden:
            out[(a.brand, a.model)] = out.get((a.brand, a.model), 0) + 1
    return out


def by_seller(conn):
    out = {}
    for a in ads(conn).values():
        out[a.seller] = out.get(a.seller, 0) + 1
    return out
