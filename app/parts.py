"""Цены запчастей по цене машины.

Раньше капот стоил 24 тысячи и на «ведро» за сто тысяч, и на гиперкар за полмиллиарда. Теперь деталь стоит
соразмерно машине: примерно половину того, что добавит к её цене. Но так дорожает только кузов. Аккумулятор, катушка,
предохранитель, масло и прочее на гиперкар дороже обычных в разы, а не в тысячи раз (см. GROW).

Машины поделены на классы — по цене машины без поломок. Деталь для одного класса на другой не ставится: иначе капот
покупали бы для «ведра», а ставили на гиперкар. Класс 0 — машины до миллиона: у них базовые цены, как и были.
Машины дешевле 600 тысяч — классы 14–16 (номера 1–13 уже лежат на складах игроков): детали с разборки, дешевле базовых.
Иначе ремонт «ведра» стоил бы дороже самой машины, а поломки съедали бы полцены — новичку было не заработать.
"""
import bisect
import math

# С какой цены машины начинается класс.
STEPS = [0, 1_000_000, 2_000_000, 4_000_000, 8_000_000, 15_000_000, 30_000_000, 60_000_000, 120_000_000,
         250_000_000, 500_000_000, 1_000_000_000, 2_000_000_000, 4_000_000_000]
CHEAP = [(100_000, 14, 50_000), (300_000, 15, 130_000), (600_000, 16, 340_000)]     # (машины дешевле, класс, по какой машине считаем детали)
CHEAP_REF = {cls: ref for _, cls, ref in CHEAP}
LABELS = ["600 тыс. – 1 млн ₽", "1–2 млн ₽", "2–4 млн ₽", "4–8 млн ₽", "8–15 млн ₽", "15–30 млн ₽", "30–60 млн ₽", "60–120 млн ₽",
          "120–250 млн ₽", "250–500 млн ₽", "500 млн – 1 млрд ₽", "1–2 млрд ₽", "2–4 млрд ₽", "от 4 млрд ₽",
          "до 100 тыс. ₽", "100–300 тыс. ₽", "300–600 тыс. ₽"]
REF = 1.3              # цены класса считаем по машине чуть дороже его нижней границы

# Какую часть цены машины стоит деталь.
SHARE = {
    # Кузов
    "hood": .020, "trunk": .016, "roof": .030, "fbumper": .013, "rbumper": .012,
    "fl_fender": .017, "fr_fender": .017, "rl_fender": .019, "rr_fender": .019,
    "fl_door": .017, "fr_door": .017, "rl_door": .016, "rr_door": .016, "sill_l": .013, "sill_r": .013,
    # Оптика и стёкла
    "headlight_l": .015, "headlight_r": .015, "windshield": .015,
    # Двигатель и коробка
    "spark_plugs": .013, "ignition_coil": .013, "valve_gasket": .011, "oil_pan_gasket": .007, "crank_seal": .009,
    "gearbox_kit": .064, "gearbox_oil": .006, "ac_compressor": .020,
    # Ходовая
    "arm_l": .007, "arm_r": .007, "strut_l": .006, "strut_r": .006, "brake_disc": .0045, "brake_pads": .005, "tire": .005,
    # Электрика
    "battery": .018, "alternator": .024, "relay": .015, "fuse": .015, "ground_strap": .015,
}
# Всё, кроме кузова: цена = базовая × (цена машины в миллионах) ^ степень. При .4 машина дороже в 10 раз — деталь дороже в 2,5.
GROW = {
    "headlight_l": .60, "headlight_r": .60, "windshield": .55,
    "spark_plugs": .40, "ignition_coil": .40, "valve_gasket": .40, "oil_pan_gasket": .40, "crank_seal": .40,
    "gearbox_kit": .60, "gearbox_oil": .35, "ac_compressor": .45,
    "arm_l": .50, "arm_r": .50, "strut_l": .55, "strut_r": .55, "brake_disc": .55, "brake_pads": .50, "tire": .45,
    "battery": .40, "alternator": .45, "relay": .40, "fuse": .35, "ground_strap": .40,
}
GAIN_MAX = 6           # ремонт поднимает цену машины не больше чем на шесть цен деталей…
GAIN_FREE = 1_000_000  # …но и не меньше, чем на машине за миллион

RETURN_K = .5          # новую деталь магазин забирает обратно за полцены

# Краска по коду для дорогой машины. Расходники (круги, грунт, пасты) стоят одинаково для любой машины — по цене магазина.
PAINT_PRICE, PAINT_CAR = 150_000, 570_000_000      # на машину за 570 млн краска — 150 тысяч
PAINT_FLOWS = {"rust", "chip", "scratch", "rust_panel", "dent", "newpart"}      # полировке краска не нужна


def class_of(price):
    """Класс запчастей для машины такой цены."""
    price = int(price or 0)
    for limit, cls, _ in CHEAP:
        if price < limit:
            return cls
    return max(0, bisect.bisect_right(STEPS, price) - 1)


def order(cls):
    """Для сортировки: от дешёвых машин к дорогим."""
    return cls - 100 if cls in CHEAP_REF else cls


def nice(value):
    """Ровная цена: 13 270 000 → 13 500 000, 28 640 → 28 500."""
    value = int(value)
    if value < 1000:
        return max(10, int(round(value / 10)) * 10)
    step = 10 ** int(math.log10(value) - 1) // 2 or 1
    return int(round(value / step)) * step


def price(part, base, cls):
    """Цена новой детали. base — базовая цена из списка запчастей, дешевле неё деталь не бывает."""
    if cls <= 0:
        return int(base)
    if cls in CHEAP_REF:
        return min(int(base), nice(CHEAP_REF[cls] * SHARE.get(part, .015)))
    ref = STEPS[min(cls, len(STEPS) - 1)] * REF
    return max(int(base), nice(base * (ref / 1_000_000) ** GROW[part] if part in GROW else ref * SHARE.get(part, .015)))


def label(cls):
    """«для машин 8–15 млн ₽»."""
    return f"для машин {LABELS[cls]}"


def key(part, cls):
    """Под каким ключом деталь лежит на складе. Детали класса 0 — без хвоста: так лежали все старые запасы."""
    return f"{part}@{cls}" if cls > 0 else part


def split(item):
    """«hood@5» → («hood», 5). None — если класс невозможный."""
    part, _, tail = str(item).partition("@")
    if not tail:
        return part, 0
    if not tail.isdigit() or not 0 < int(tail) < len(LABELS):
        return part, None
    return part, int(tail)


def paint_fee(flow, car_price):
    """Доплата за краску по коду под дорогую машину. Дешевле миллиона хватает обычной банки из магазина."""
    if flow not in PAINT_FLOWS or car_price < STEPS[1]:
        return 0
    fee = PAINT_PRICE * (car_price / PAINT_CAR) ** .8
    return nice(fee) if fee >= 1000 else 0


# ---------------------------------------------------------
# ЦЕНЫ ОСОБЫХ ОБЪЯВЛЕНИЙ
# ---------------------------------------------------------
def nostart_share(price_):
    """На сколько дешевле машина, которая не заводится: простую — на 20%, дорогую — на 12%."""
    k = min(1.0, max(0.0, math.log10(max(1, price_ or 1) / 1_000_000) / math.log10(30)))
    return .20 - .08 * k


def wreck_asking(full, cost, rng):
    """Сколько просят за битую. Вместе с деталями выходит заметно дешевле целой — за это и берут под восстановление."""
    k = 0 if full < STEPS[1] else min(1.0, class_of(full) / 3)
    asking = full * rng.uniform(.72 + .05 * k, .80 + .04 * k) - cost * rng.uniform(.9, 1.2)
    return max(full * .3, asking)
