"""Аукцион автомобилей: каталог лотов и торги с ИИ-участниками.

Торги идут в «секундах аукциона»: t = (игровое время − 12:00) / 60, то есть одна
реальная секунда = одна игровая минута. Перемотка времени (сон, ⏩) двигает и торги.
Всё состояние — один JSON на запись игрока; события считаются лениво, когда игрок
смотрит зал или делает ставку.
"""
import random
from functools import lru_cache

from . import car_catalog, world

CITIES = world.AUCTION_CITIES
HOUR = 12            # начало торгов, игровое время
DOORS = 11           # зал открывается и закрывается запись на сегодня
FEE = 25_000         # вход по записи
LOTS = 5

INTRO = 7.0          # машина выезжает на подиум
OPEN_WAIT = 12.0     # сколько ждём первую ставку
COUNT = 9.0          # «раз… два… продано!» после последней ставки
AFTER = 8.0          # молоток, кулисы закрываются, за ними меняют машину

SEGMENTS = [
    ("Эконом", 150_000, 500_000),
    ("Комфорт", 500_000, 1_200_000),
    ("Бизнес", 1_200_000, 3_000_000),
    ("Премиум", 3_000_000, 8_000_000),
    ("Топ-лот", 8_000_000, 40_000_000),
]
SOURCES = ["Лизинговый возврат", "Корпоративный парк", "Изъят банком за долги", "Конфискат",
           "От частного владельца", "Из коллекции", "Таможенный конфискат", "После судебного спора",
           "Возврат от дилера", "Срочная продажа"]
CONDITIONS = ["Отличное", "Хорошее", "Среднее", "Уставшее"]
COND_W = [12, 40, 33, 15]
NAMES = ["Армен", "Дилер «Авто-Плюс»", "Коллекционер", "Перекуп Стас", "Салон «Мотор»", "Гоша", "Тимур",
         "Илья Сергеевич", "Рустам", "Дама в красном", "Автохаус «Север»", "Вадим", "Олег Палыч", "Ашот",
         "Таксопарк «Город»", "Эдуард", "Лиза", "Пётр из Твери"]
COLORS = ["#5b8def", "#3ccf7a", "#e0703d", "#a66cf0", "#e04b6b", "#2bb6b0", "#d4a72c", "#8a96a8"]


def is_city(city):
    return city in CITIES


NICE_STEPS = [5_000, 10_000, 20_000, 25_000, 50_000, 100_000, 200_000, 250_000, 500_000, 1_000_000]


def step_for(value):
    """Шаг ставки ≈ 2% от оценки, «круглый»: от старта до оценки — 15–25 поднятий табличек."""
    want = value * 0.02
    return min(NICE_STEPS, key=lambda s: abs(s - want))


def _round(v, st):
    return int(round(v / st) * st)


@lru_cache(maxsize=256)
def catalog(city, day, condition_factor_items, defects):
    """5 лотов разного сегмента на (город, день). Одинаковый каталог для всех игроков."""
    cf = dict(condition_factor_items)
    rng = random.Random(f"auction:{city}:{day}")
    k = world.price_k(city)
    lots = []
    for i, (seg, lo, hi) in enumerate(SEGMENTS):
        best = None
        for _ in range(400):
            car = car_catalog.make_listing(cf, CONDITIONS, COND_W, rng)
            v = car["market_price"] * k
            if lo <= v < hi:
                best = car
                break
            if best is None or abs(v - (lo + hi) / 2) < abs(best["market_price"] * k - (lo + hi) / 2):
                best = car
        car = best
        value = _round(car["market_price"] * k, 5000)
        st = step_for(value)
        low, high = {"Отличное": (0, 1), "Хорошее": (0, 2), "Среднее": (1, 3), "Уставшее": (2, 4)}[car["condition"]]
        lots.append({
            "i": i, "segment": seg, "name": car["name"], "brand": car["brand"], "model": car["model"],
            "year": car["year"], "mileage": car["mileage"], "condition": car["condition"], "body": car["body"],
            "gearbox": car["gearbox"], "color": car["color"], "color_hex": car["color_hex"],
            "owners": car["owners"], "value": value, "step": st,
            "start": max(st, _round(value * rng.uniform(0.5, 0.62), st)),
            "est": [_round(value * 0.82, st), _round(value * 1.02, st)],
            "source": rng.choice(SOURCES),
            "defects": rng.sample(list(defects), rng.randint(low, high)),
        })
    return lots


def lots_for(city, day, condition_factor, defects):
    return catalog(city, day, tuple(sorted(condition_factor.items())), tuple(defects))


def public_lot(lot):
    return {k: v for k, v in lot.items() if k != "defects"}


# ---------------- ИИ-участники ----------------
def new_state(city, day, pid, lots, my_paddle):
    rng = random.Random(f"aucai:{pid}:{city}:{day}")
    used = {my_paddle}
    st = {"seed": f"{pid}:{city}:{day}", "lots": []}
    for lot in lots:
        n = rng.randint(3, 6)
        mood = rng.random()
        bidders = []
        for j in range(n):
            if mood < 0.12:                      # вялый лот — шанс забрать дёшево
                f = rng.uniform(0.5, 0.78)
            else:
                f = rng.uniform(0.58, 0.97)
            bidders.append(f)
        if mood > 0.7:                           # азартный покупатель разгонит цену
            bidders[rng.randrange(n)] = rng.uniform(0.98, 1.12)
        people = []
        names = rng.sample(NAMES, n)
        for j, f in enumerate(bidders):
            pad = rng.randint(3, 99)
            while pad in used:
                pad = rng.randint(3, 99)
            used.add(pad)
            people.append({"id": f"b{j}", "name": names[j], "paddle": pad, "color": rng.choice(COLORS),
                           "max": _round(lot["value"] * f, lot["step"])})
        st["lots"].append({"i": lot["i"], "status": "wait", "open": None, "price": None, "leader": None,
                           "bids": [], "deadline": None, "next": None, "bidders": people, "result": None})
    st["lots"][0]["open"] = INTRO
    return st


def _rng(st, lot, tag):
    return random.Random(f"{st['seed']}:{lot['i']}:{len(lot['bids'])}:{tag}")


def next_price(lot, start, step, jump=1):
    return start if lot["price"] is None else lot["price"] + step * jump


def _candidates(lot, start, step):
    need = next_price(lot, start, step)
    return [b for b in lot["bidders"] if b["id"] != lot["leader"] and b["max"] >= need]


def _schedule(st, lot, start, step, at, react=False):
    cand = _candidates(lot, start, step)
    if not cand:
        lot["next"] = None
        return
    rng = _rng(st, lot, "delay")
    top = max(b["max"] for b in cand)
    price = lot["price"] if lot["price"] is not None else start
    r = max(0.0, min(1.0, (price - start) / max(1, top - start)))
    d = (0.8 + 5.2 * r ** 1.7) * rng.uniform(0.65, 1.3)
    if lot["price"] is None:
        d = rng.uniform(1.2, 4.0)                 # кто-то откроет торги
    elif rng.random() < 0.12:
        d = COUNT - rng.uniform(0.3, 1.0)         # в последнюю секунду
    if react:
        d = max(d, 1.0)
    lot["next"] = at + max(0.5, min(COUNT - 0.25, d))


def _ai_bid(st, lot, start, step, at):
    cand = _candidates(lot, start, step)
    if not cand:
        lot["next"] = None
        return
    rng = _rng(st, lot, "who")
    need = next_price(lot, start, step)
    b = rng.choices(cand, weights=[(c["max"] - need) + step for c in cand])[0]
    jump = 2 if lot["price"] is not None and rng.random() < 0.1 and b["max"] >= need + step else 1
    price = next_price(lot, start, step, jump)
    lot["price"] = price
    lot["leader"] = b["id"]
    lot["bids"].append([round(at, 2), b["id"], price])
    lot["deadline"] = at + COUNT
    _schedule(st, lot, start, step, at)


def advance(st, lots, t, on_win):
    """Прокрутить торги до момента t. on_win(lot_state, catalog_lot) → True, если игрок оплатил."""
    for ls in st["lots"]:
        if ls["status"] in ("sold", "unsold"):
            continue
        if ls["open"] is None:
            break
        lot = lots[ls["i"]]
        start, step = lot["start"], lot["step"]
        if t < ls["open"]:
            ls["status"] = "intro" if t >= ls["open"] - INTRO else "wait"
            break
        if ls["status"] in ("wait", "intro"):
            ls["status"] = "live"
            ls["deadline"] = ls["open"] + OPEN_WAIT
            _schedule(st, ls, start, step, ls["open"])
        while True:
            nxt = ls["next"]
            if nxt is not None and nxt <= ls["deadline"] and nxt <= t:
                _ai_bid(st, ls, start, step, nxt)
                continue
            if ls["deadline"] <= t:
                _close(st, ls, lot, on_win)
                if ls["i"] + 1 < len(st["lots"]):
                    st["lots"][ls["i"] + 1]["open"] = ls["deadline"] + AFTER + INTRO
            break
        if ls["status"] == "live":
            break
    return st


def _close(st, ls, lot, on_win):
    if ls["leader"] is None:
        ls["status"] = "unsold"
        ls["result"] = {"winner": None, "price": None}
        return
    if ls["leader"] == "me" and not on_win(ls, lot):
        # не хватило денег — лот уходит лучшему из остальных
        ai = [b for b in ls["bids"] if b[1] != "me"]
        if ai:
            best = max(ai, key=lambda b: b[2])
            ls["leader"], ls["price"] = best[1], best[2]
            ls["result"] = {"winner": best[1], "price": best[2], "failed": True}
        else:
            ls["leader"] = None
            ls["result"] = {"winner": None, "price": None, "failed": True}
        ls["status"] = "sold" if ai else "unsold"
        return
    ls["status"] = "sold"
    ls["result"] = {"winner": ls["leader"], "price": ls["price"]}


def player_bid(st, lots, t, jump=1):
    """Ставка игрока в момент t (торги уже прокручены до t). Возвращает новую цену."""
    ls = current(st)
    if not ls or ls["status"] != "live":
        raise ValueError("Сейчас ставки не принимаются")
    if ls["leader"] == "me":
        raise ValueError("Твоя ставка и так лидирует")
    lot = lots[ls["i"]]
    price = next_price(ls, lot["start"], lot["step"], max(1, min(5, int(jump))))
    ls["price"] = price
    ls["leader"] = "me"
    ls["bids"].append([round(t, 2), "me", price])
    ls["deadline"] = t + COUNT
    _schedule(st, ls, lot["start"], lot["step"], t, react=True)
    return price


def current(st):
    for ls in st["lots"]:
        if ls["status"] not in ("sold", "unsold"):
            return ls
    return None
