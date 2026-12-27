"""Мир «Перекупа»: города России, расстояния, транспорт, места в городе, недвижимость."""
import hashlib
import math
import random
from datetime import timedelta

# k — уровень цен на машины (Москва = 1.0: старые цены считались по Москве),
# prop — во сколько обходится недвижимость, pop — население, млн: от него зависит, сколько в городе объявлений.
CITIES = {
    "Москва": dict(lat=55.756, lon=37.617, k=1.00, prop=1.6, pop=13.15, short="МСК",
                   perk="Больше всего машин и богатых покупателей. Дорогие гаражи."),
    "Санкт-Петербург": dict(lat=59.939, lon=30.316, k=0.98, prop=1.4, pop=5.6, short="СПБ",
                            perk="Много иномарок. Покупатели платят почти как в Москве."),
    "Нижний Новгород": dict(lat=56.327, lon=44.006, k=0.92, prop=0.9, pop=1.2, short="НН",
                            perk="Недорогие машины и гаражи — хороший старт."),
    "Казань": dict(lat=55.796, lon=49.106, k=0.93, prop=1.0, pop=1.32, short="КЗН",
                   perk="Крепкий рынок, средние цены."),
    "Екатеринбург": dict(lat=56.838, lon=60.605, k=0.94, prop=1.0, pop=1.55, short="ЕКБ",
                         perk="Столица Урала: далеко от всех, зато свой большой рынок."),
    "Воронеж": dict(lat=51.661, lon=39.200, k=0.91, prop=0.8, pop=1.05, short="ВРН",
                    perk="Машины дешевле Москвы, до столицы — ночь на поезде."),
    "Ростов-на-Дону": dict(lat=47.222, lon=39.720, k=0.92, prop=0.9, pop=1.14, short="РНД",
                           perk="Ворота юга: рядом Краснодар, Ставрополь и Сочи."),
    "Краснодар": dict(lat=45.035, lon=38.975, k=0.93, prop=1.0, pop=1.15, short="КРД",
                      perk="Южные машины — меньше ржавчины, много предложений."),
    "Ставрополь": dict(lat=45.044, lon=41.969, k=0.88, prop=0.75, pop=0.55, short="СТВ",
                       perk="Самые низкие цены на машины и самые дешёвые гаражи."),
    "Сочи": dict(lat=43.585, lon=39.723, k=1.03, prop=1.4, pop=0.47, short="СОЧ",
                 perk="Курорт: покупатели при деньгах, машины дороже, чем в Москве."),
    "Калининград": dict(lat=54.710, lon=20.452, k=0.90, prop=0.95, pop=0.49, short="КЛД",
                        perk="Ворота в Европу: много «немцев», пригнанных из Европы, — BMW, Audi, Mercedes, VW дешевле, "
                             "чем на большой земле. Отдельно от России: туда — самолётом или поездом транзитом через Литву."),
}
# Какие марки чаще встречаются в городе (множитель к частоте). Калининград — пригон из Европы.
CITY_BRANDS = {
    "Калининград": {"BMW": 3.0, "Audi": 3.0, "Mercedes-Benz": 2.6, "Volkswagen": 3.0, "Opel": 3.5, "Porsche": 1.8,
                    "Skoda": 2.2, "Volvo": 2.2, "Peugeot": 2.5, "Renault": 1.6, "Ford": 1.6, "Mercedes-AMG": 1.6,
                    "Lada": 0.35, "ВАЗ": 0.3, "ГАЗ": 0.25, "УАЗ": 0.3, "Москвич": 0.3, "ЗАЗ": 0.3},
}
CITY_NAMES = list(CITIES)


def is_city(name):
    return name in CITIES


def price_k(city):
    return CITIES.get(city or "Москва", CITIES["Москва"])["k"]


def pick_city(rng=random):
    return rng.choices(CITY_NAMES, weights=[c["pop"] for c in CITIES.values()])[0]


def distance(a, b):
    """Километры по дороге (по прямой × 1.2), округлено до 10."""
    if a == b:
        return 0
    A, B = CITIES[a], CITIES[b]
    p1, p2 = math.radians(A["lat"]), math.radians(B["lat"])
    dp, dl = p2 - p1, math.radians(B["lon"] - A["lon"])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    km = 2 * 6371 * math.asin(math.sqrt(h)) * 1.2
    return int(round(km / 10) * 10)


# ---------------- места в городе ----------------
# x, y — положение на схеме города (0..100)
PLACES = {
    "home": dict(title="Дом", icon="🏠", x=15, y=17),
    "garage": dict(title="Гараж", icon="🅿️", x=38, y=21),
    "workshop": dict(title="Мастерская", icon="🔧", x=69, y=16),
    "station": dict(title="Вокзал", icon="🚉", x=69, y=82),
    "auction": dict(title="Аукцион", icon="🔨", x=64, y=57),
}
AUCTION_CITIES = ["Москва", "Санкт-Петербург", "Сочи"]   # торги только здесь


def city_places(city, home_city):
    return [p for p in PLACES if (p != "home" or city == home_city) and (p != "auction" or city in AUCTION_CITIES)]


def place_dist(a, b):
    A, B = PLACES[a], PLACES[b]
    return math.hypot(A["x"] - B["x"], A["y"] - B["y"])


def move_options(city, a, b, cars=None):
    """Как добраться между местами одного города: [{mode, title, minutes, price}]."""
    if a == b:
        return []
    d = place_dist(a, b)
    prop = CITIES[city]["prop"]
    out = []
    if d < 30:
        out.append(dict(mode="walk", title="Пешком", icon="🚶", minutes=int(3 + d * 0.6), price=0))
    out.append(dict(mode="bus", title="Автобус", icon="🚌", minutes=int(14 + d * 0.45), price=int(round(55 * prop / 5) * 5)))
    out.append(dict(mode="taxi", title="Такси", icon="🚕", minutes=int(6 + d * 0.18), price=int(round((180 + d * 7) * prop / 10) * 10)))
    if isinstance(cars, dict):
        cars = [cars]
    for car in cars or []:
        fuel = car_trip(car, max(2, d * 0.25))["fuel"]
        out.append(dict(mode="car", title=f"На {car['name']}", icon="🚗", minutes=int(5 + d * 0.16), price=fuel, car_id=car["id"]))
    return out


# ---------------- между городами ----------------
FUEL_PRICE = {"Бензин": 62, "Дизель": 68, "Электро": 9}


def car_trip(car, km):
    """Своя машина: чем мощнее, тем быстрее и прожорливее. car: {hp, consumption, fuel}."""
    hp = max(50, int(car.get("hp") or 110))
    fuel = car.get("fuel") or "Бензин"
    cons = car.get("consumption")
    if not cons:
        cons = 4.5 + hp * 0.035 if fuel != "Электро" else 16 + hp * 0.02
    speed = max(68, min(118, 58 + hp * 0.13))
    hours = km / speed * 1.12 + (km // 450) * 0.5        # остановки на отдых
    price = int(round(km / 100 * cons * FUEL_PRICE.get(fuel, 62) / 10) * 10)
    return dict(hours=round(hours, 2), fuel=max(10, price), speed=int(speed), liters=round(km / 100 * cons, 1))


def _route_seed(a, b, mode):
    return int(hashlib.md5(f"{a}|{b}|{mode}".encode()).hexdigest()[:8], 16)


EXCLAVE = "Калининград"     # отрезан от большой земли: электричек нет, поезд идёт транзитом через Литву


def transports(a, b):
    """Виды транспорта между городами с ценой, временем в пути и расписанием (минуты от полуночи)."""
    km = distance(a, b)
    out = []
    exclave = EXCLAVE in (a, b)
    if km <= 320 and not exclave:
        out.append(dict(mode="elektrichka", title="Электричка", icon="🚈", km=km,
                        hours=round(km / 62 + 0.2, 2), price=max(180, int(round(km * 3.0 / 10) * 10)),
                        times=[5 * 60 + 40 + i * 100 for i in range(11)]))
    seed = _route_seed(a, b, "train")
    shift = seed % 50
    out.append(dict(mode="train", title="Поезд" + (" через Литву" if exclave else ""), icon="🚆", km=km,
                    hours=round(km / 78 + 0.6 + (3 if exclave else 0), 2), price=int(round((650 + km * 3.4 + (1500 if exclave else 0)) / 10) * 10),
                    times=sorted({(7 * 60 + 5 + shift) % 1440, (15 * 60 + 25 + shift * 2) % 1440, (22 * 60 + 40 - shift) % 1440})))
    if km >= 800 or exclave:
        s2 = _route_seed(a, b, "air") % 70
        out.append(dict(mode="plane", title="Самолёт", icon="✈️", km=km,
                        hours=round(km / 720 + 2.5, 2), price=int(round((3900 + km * 4.6) / 100) * 100),
                        times=[9 * 60 + 10 + s2, 18 * 60 + 35 - s2]))
    return out


def departures(a, b, now_local, days=2):
    """Ближайшие рейсы: [{mode, title, depart (datetime), arrive, price, hours}] — в часовом поясе now_local."""
    res = []
    base = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    for t in transports(a, b):
        for d in range(days + 1):
            for m in t["times"]:
                dep = base + timedelta(days=d, minutes=m)
                if dep < now_local + timedelta(minutes=20):
                    continue
                res.append(dict(mode=t["mode"], title=t["title"], icon=t["icon"], km=t["km"],
                                depart=dep, arrive=dep + timedelta(hours=t["hours"]),
                                price=t["price"], hours=t["hours"]))
    res.sort(key=lambda r: r["depart"])
    return res


def tow_quote(a, b):
    km = distance(a, b)
    return dict(km=km, price=int(round((3000 + km * 35) / 100) * 100), hours=round(km / 55 + 6, 1))


TOW_GAP_HOURS = 1.5      # следующий свободный эвакуатор выезжает позже
CARRIER_SEATS = 4


def tow_plan(a, b, n, kind):
    """Как везти n машин: kind='single' — отдельные эвакуаторы (каждый следующий выезжает позже),
    'carrier' — автовоз на несколько мест (все вместе, дешевле, чуть дольше: погрузка).
    Возвращает список рейсов: [{seats, price, delay, hours}]."""
    q = tow_quote(a, b)
    if kind != "carrier" or n < 2:
        return [dict(seats=1, price=q["price"], delay=i * TOW_GAP_HOURS, hours=q["hours"]) for i in range(n)]
    out, left, i = [], n, 0
    while left > 0:
        k = min(CARRIER_SEATS, left)
        if k == 1:
            out.append(dict(seats=1, price=q["price"], delay=i * TOW_GAP_HOURS, hours=q["hours"]))
        else:
            out.append(dict(seats=k, price=int(round((2000 + q["price"] * 0.65 * k) / 100) * 100),
                            delay=i * TOW_GAP_HOURS, hours=round(q["hours"] * 1.15 + 1, 1)))
        left -= k
        i += 1
    return out


# ---------------- недвижимость ----------------
# Расширение гаража: (сколько мест станет, базовая цена). Цена × «дороговизна» города.
GARAGE_STEPS = [(2, 40_000), (3, 90_000), (4, 160_000), (5, 250_000), (6, 380_000), (8, 600_000), (10, 950_000)]
NEW_GARAGE = 120_000
WORKSHOP_HOME = 50_000
WORKSHOP_OTHER = 120_000


def prop_price(city, base):
    return int(round(base * CITIES[city]["prop"] / 1000) * 1000)


def garage_next(city, slots):
    for n, base in GARAGE_STEPS:
        if n > slots:
            return dict(slots=n, price=prop_price(city, base))
    return None


def workshop_price(city, home_city):
    return WORKSHOP_HOME if city == home_city else prop_price(city, WORKSHOP_OTHER)


# Инструмент, который носишь с собой. Остальное — оборудование конкретной мастерской.
PORTABLE_GROUPS = {"hand", "socket", "diag", "restore"}      # restore — ванна для склада б/у: склад один на все города, и она тоже


def map_xy(lat, lon):
    """Проекция для схемы европейской России (viewBox 0..346 × 0..364)."""
    x = (lon - 26.0) * math.cos(math.radians(53)) * 14
    y = (66.5 - lat) * 14
    return round(x, 1), round(y, 1)
