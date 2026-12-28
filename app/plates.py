"""Номера: разбор, оценка, шансы, «в масть». Чистая логика — без базы и без сети.

Номер — это строка, по ней видно всё остальное:
    «А777АА 77»   — обычный российский (ru)
    «12-34 МОК»   — чёрный советский (ussr)
    «DXB A 7»     — Дубай (uae): чем короче, тем дороже

Цена = основа × множители, и дороже VALUE_MAX номеров не бывает. Заготовка одна и стоит PRESS_COST; каким по рейтингу
выйдет номер, решают проценты DROP. Номера — украшение, а не заработок: печатать в среднем всегда в минус, куда бы
напечатанное ни продавал (скупщику, на рынке или вместе с машиной). Это правило проверяют тесты: поменял число здесь —
запусти tests/test_plates.py.
"""
import hashlib
import random
import re
from bisect import bisect_left
from functools import lru_cache
from itertools import accumulate

from . import car_catalog, world

L = "АВЕКМНОРСТУХ"                       # буквы, которые бывают на российских номерах
L_USSR = "АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЭЮЯ"   # у советских — почти весь алфавит
L_UAE = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
BAD = {"ХУЕ", "АУЕ", "ХУН", "СУК"}       # такие серии не печатаем

DEALER = .70                              # скупщик берёт сразу, но за 70% оценки
FEE = .05                                 # комиссия рынка номеров с продавца
BUYER_MAX = 1.10                          # дороже этого обычный покупатель не возьмёт никогда: больше даст только живой игрок
CAR_K, CAR_K_MATCH = .8, 1.05             # какую часть оценки номера добавит покупатель машины; в масть — чуть больше самой оценки
CAR_CAP, CAR_CAP_RETRO = .10, .50         # но не больше десятой части цены машины (у советских с чёрными номерами — половины)
VALUE_MAX = 2_500_000                     # самый дорогой номер в игре

TIERS = [
    {"n": 0, "key": "plain", "name": "Рядовой", "from": 0},
    {"n": 1, "key": "note", "name": "Приметный", "from": 2_500},
    {"n": 2, "key": "nice", "name": "Красивый", "from": 8_000},
    {"n": 3, "key": "trump", "name": "Козырный", "from": 25_000},
    {"n": 4, "key": "blat", "name": "Блатной", "from": 85_000},
    {"n": 5, "key": "legend", "name": "Легендарный", "from": 300_000},
    {"n": 6, "key": "untouch", "name": "Неприкасаемый", "from": 800_000},
]
TOP = len(TIERS) - 1
FROM = [t["from"] for t in TIERS]
KINDS = {
    "ru": {"title": "Россия", "base": 1_000},
    "ussr": {"title": "СССР", "base": 1_250},
    "uae": {"title": "Дубай", "base": 8_000},       # простых дубайских не бывает: даже пятизначный — уже «Красивый»
}

# Пресс: заготовка одна для всех. Сначала по процентам решается рейтинг, потом — чей это номер, потом сам номер.
PRESS_COST = 10_000
DROP = [.50, .28, .15, .055, .013, .0017, .0003]
KIND_MIX = [{"ru": 91, "ussr": 9}, {"ru": 91, "ussr": 9}, {"ru": 82, "ussr": 8, "uae": 10}, {"ru": 80, "ussr": 8, "uae": 12},
            {"ru": 79, "ussr": 8, "uae": 13}, {"ru": 80, "ussr": 7, "uae": 13}, {"ru": 85, "ussr": 3, "uae": 12}]
HOME = .30                                # столько российских номеров выходит с местным регионом: пресс стоит в твоём городе


def _mild(k, p=.694):
    """Множители прикинуты по жизни, где «три семёрки» дороже обычных в сотни раз. В игре разброс сжат: иначе одна удача
    обесценивала бы всю торговлю машинами."""
    v = k ** p
    return round(v) if v >= 10 else round(v, 1)


def _tamed(f):
    def g(*a):
        m = f(*a)
        return (m[0], _mild(m[1])) if m else None
    return g


# ---------------- регионы ----------------
# код → (название, доля номеров). Доля — по населению, у региона с несколькими кодами делится поровну.
_REG = [
    ("Москва", 13.0, "77 97 99 177 197 199 777 797 799 977"), ("Московская область", 8.6, "50 90 150 190 750 790"),
    ("Санкт-Петербург", 5.6, "78 98 178 198"), ("Краснодарский край", 5.8, "23 93 123 193"), ("Свердловская область", 4.2, "66 96 196"),
    ("Ростовская область", 4.2, "61 161 761"), ("Татарстан", 4.0, "16 116 716"), ("Башкортостан", 4.1, "02 102 702"),
    ("Челябинская область", 3.4, "74 174 774"), ("Нижегородская область", 3.1, "52 152 252"), ("Самарская область", 3.1, "63 163 763"),
    ("Ставропольский край", 2.9, "26 126"), ("Дагестан", 3.2, "05 105"), ("Красноярский край", 2.8, "24 124"),
    ("Новосибирская область", 2.8, "54 154 754"), ("Пермский край", 2.5, "59 159"), ("Воронежская область", 2.3, "36 136"),
    ("Саратовская область", 2.4, "64 164"), ("Волгоградская область", 2.5, "34 134"), ("Иркутская область", 2.3, "38 138"),
    ("Кемеровская область", 2.5, "42 142"), ("Алтайский край", 2.1, "22 122"), ("Омская область", 1.8, "55 155"),
    ("Оренбургская область", 1.8, "56 156"), ("Приморский край", 1.8, "25 125"), ("Ленинградская область", 2.0, "47 147"),
    ("Белгородская область", 1.5, "31"), ("Тульская область", 1.5, "71"), ("Чечня", 1.5, "95"), ("Удмуртия", 1.4, "18 118"),
    ("Тюменская область", 1.6, "72 172"), ("ХМАО — Югра", 1.7, "86 186"), ("Ульяновская область", 1.2, "73 173"),
    ("Владимирская область", 1.3, "33"), ("Хабаровский край", 1.3, "27"), ("Пензенская область", 1.2, "58 158"),
    ("Тверская область", 1.2, "69 169"), ("Ярославская область", 1.2, "76"), ("Чувашия", 1.2, "21 121"), ("Липецкая область", 1.1, "48"),
    ("Кировская область", 1.1, "43"), ("Брянская область", 1.1, "32"), ("Рязанская область", 1.1, "62"), ("Курская область", 1.0, "46"),
    ("Вологодская область", 1.1, "35"), ("Томская область", 1.0, "70"), ("Калужская область", 1.0, "40"), ("Калининградская область", 1.0, "39 91 139"),
    ("Якутия", 1.0, "14"), ("Бурятия", 1.0, "03 103"), ("Тамбовская область", 0.9, "68"), ("Ивановская область", 0.9, "37"),
    ("Архангельская область", 0.9, "29"), ("Астраханская область", 0.9, "30"), ("Забайкальский край", 0.9, "75"),
    ("Кабардино-Балкария", 0.9, "07"), ("Смоленская область", 0.8, "67"), ("Мордовия", 0.7, "13 113"), ("Курганская область", 0.7, "45"),
    ("Коми", 0.7, "11 111"), ("Орловская область", 0.7, "57"), ("Амурская область", 0.7, "28"), ("Северная Осетия", 0.7, "15"),
    ("Марий Эл", 0.6, "12"), ("Мурманская область", 0.6, "51"), ("Псковская область", 0.6, "60"), ("Новгородская область", 0.6, "53"),
    ("Костромская область", 0.6, "44"), ("Карелия", 0.5, "10"), ("Хакасия", 0.5, "19"), ("Адыгея", 0.5, "01 101"),
    ("Ингушетия", 0.5, "06"), ("ЯНАО", 0.5, "89"), ("Сахалинская область", 0.5, "65"), ("Карачаево-Черкесия", 0.5, "09 109"),
    ("Тыва", 0.3, "17"), ("Камчатский край", 0.3, "41"), ("Калмыкия", 0.3, "08"), ("Алтай", 0.2, "04"), ("Магаданская область", 0.2, "49"),
    ("Еврейская АО", 0.2, "79"), ("Чукотка", 0.1, "87"), ("Ненецкий АО", 0.1, "83"),
]
REGION, REG_W = {}, {}
for _name, _pop, _codes in _REG:
    for _c in _codes.split():
        REGION[_c] = _name
        REG_W[_c] = _pop / len(_codes.split())
CITY_REG = {"Москва": "Москва", "Санкт-Петербург": "Санкт-Петербург", "Нижний Новгород": "Нижегородская область", "Казань": "Татарстан",
            "Екатеринбург": "Свердловская область", "Воронеж": "Воронежская область", "Ростов-на-Дону": "Ростовская область",
            "Краснодар": "Краснодарский край", "Ставрополь": "Ставропольский край", "Сочи": "Краснодарский край",
            "Калининград": "Калининградская область"}
CITY_CODES = {city: [c for c in REGION if REGION[c] == name] for city, name in CITY_REG.items()}
_REG_X = {"777": (2.5, "Регион 777"), "77": (2, "Старая Москва, 77"), "78": (1.6, "Питер, 78"), "01": (1.5, "Первый регион"), "95": (1.4, "Регион 95"),
          "05": (1.3, "Регион 05"), "07": (1.4, "Регион 07"), "16": (1.3, "Казань, 16"), "23": (1.3, "Юг, 23"),
          **{c: (1.5, "Московский регион") for c in "97 99 177 197 199 797 799 977".split()},
          **{c: (1.35, "Питерский регион") for c in "98 178 198".split()}, **{c: (1.25, "Подмосковье") for c in "50 90 150 190 750 790".split()},
          **{c: (1.2, "Краснодарский край") for c in "93 123 193".split()}}
_REG_X = {c: (_mild(x), t) for c, (x, t) in _REG_X.items()}
SAME_REG = _mild(2.5)                     # цифры совпали с регионом

# ---------------- буквы ----------------
# Серии: буквы → (что это, множитель, к каким машинам в масть — «марка модель» по регулярке)
_LUX = r"^(Rolls-Royce|Bentley|Lamborghini|Ferrari|Bugatti|McLaren|Aston Martin|Porsche|Mercedes|Maybach|Brabus|Koenigsegg|Pagani|Rimac|Maserati|Aurus|" \
       r"Lucid|Cadillac Escalade|Land Rover Range|Lexus LX|Audi RS|Audi R8|BMW M|BMW XM|BMW i7|Lotus|Gordon Murray|Hennessey|SSC|Zenvo|Czinger|Pininfarina)"
SERIES = {
    "ЕКХ": ("Серия «ЕКХ»: еду как хочу", 50, None), "АМР": ("Серия «АМР»: такие не тормозят", 45, None),
    "ТОР": ("Буквы «ТОР» читаются как TOP", 15, None), "ВМВ": ("Серия «ВМВ»: BMW кириллицей", 18, r"^BMW"),
    "МЕР": ("Серия «МЕР»: под Мерседес", 10, r"^(Mercedes|Maybach|Brabus)"), "ВОР": ("Серия «ВОР»", 11, None),
    "МУР": ("Серия «МУР»", 10, None), "МАХ": ("Серия «МАХ»: на максималках", 10, None), "КОТ": ("Серия «КОТ»: мур!", 9, None),
    "УРА": ("Серия «УРА»", 8, None), "СТО": ("Серия «СТО»", 8, None), "МКС": ("Серия «МКС»: космос", 8, None),
    "КВН": ("Серия «КВН»", 9, None), "ВАХ": ("Серия «ВАХ»: вах, какой номер!", 9, None), "КЕК": ("Серия «КЕК»", 9, None),
    "ХАМ": ("Серия «ХАМ»", 9, None), "КУМ": ("Серия «КУМ»", 7, None), "САМ": ("Серия «САМ»: под Камри", 8, r"Camry"),
    "САУ": ("Буквы «САУ»: CAY, под Кайен", 9, r"Cayenne"), "РАВ": ("Серия «РАВ»: под РАВ4", 7, r"RAV4"),
    "ТАН": ("Буквы «ТАН»: TAH, под Тахо", 7, r"Tahoe"), "ЕСК": ("Серия «ЕСК»: под Эскалейд", 9, r"Escalade"),
    "КРУ": ("Серия «КРУ»: под Крузак", 9, r"(Land Cruiser|Cruze)"), "КОР": ("Серия «КОР»: под Короллу и Корвет", 6, r"(Corolla|Corvette|Corona)"),
    "СКУ": ("Буквы «СКУ»: SKY, под Скайлайн", 9, r"Skyline"), "АУР": ("Серия «АУР»: под Аурус", 9, r"^Aurus"),
    "ТЕС": ("Серия «ТЕС»: под Теслу", 7, r"^Tesla"), "МАС": ("Серия «МАС»: под Мазерати", 8, r"^(Maserati|Aston Martin)"),
    "МАК": ("Серия «МАК»: под Макларен и Макан", 9, r"(^McLaren|Macan)"), "МУС": ("Серия «МУС»: под Мустанг", 8, r"Mustang"),
    "КАМ": ("Серия «КАМ»: под Камаро", 7, r"(Camaro|Camry)"), "ХОН": ("Серия «ХОН»: под Хонду", 6, r"^Honda"),
    "МАР": ("Серия «МАР»: под Марка", 6, r"(Mark II|Mark X|^Marussia)"), "ОРЕ": ("Буквы «ОРЕ»: OPE, под Опель", 5, r"^Opel"),
    "КРЕ": ("Серия «КРЕ»: под Крету", 5, r"Creta"), "ТУА": ("Серия «ТУА»: под Туарег", 7, r"Touareg"), "УРУ": ("Серия «УРУ»: под Урус", 10, r"Urus"),
    "ХУР": ("Серия «ХУР»: под Хуракан", 9, r"Huracan"), "АВЕ": ("Серия «АВЕ»: под Авентадор", 9, r"Aventador"),
    "РЕВ": ("Серия «РЕВ»: под Ревуэльто", 9, r"(Revuelto|Reventon)"), "РОВ": ("Серия «РОВ»: под Ровер", 8, r"^Land Rover"),
    "ХАВ": ("Серия «ХАВ»: под Хавал", 5, r"^Haval"), "АСТ": ("Серия «АСТ»: под Астон и Астру", 6, r"(^Aston Martin|Astra)"),
    "НОС": ("Серия «НОС»", 5, None), "РОТ": ("Серия «РОТ»", 5, None), "УХО": ("Серия «УХО»", 5, None), "СОН": ("Серия «СОН»", 5, None),
    "СОК": ("Серия «СОК»", 5, None), "ТОК": ("Серия «ТОК»", 5, None), "РОК": ("Серия «РОК»: рок жив", 7, None), "УХА": ("Серия «УХА»", 5, None),
    "МЕХ": ("Серия «МЕХ»", 5, None), "МОХ": ("Серия «МОХ»", 4, None), "НЕТ": ("Серия «НЕТ»", 5, None), "СОМ": ("Серия «СОМ»", 5, None),
    "ТОМ": ("Серия «ТОМ»", 5, None), "РОМ": ("Серия «РОМ»: под Рому", 6, r"Ferrari Roma"), "НАМ": ("Серия «НАМ»", 4, None),
    "СМС": ("Серия «СМС»", 5, None), "АВС": ("Буквы «АВС»: как алфавит", 6, None), "АКМ": ("Серия «АКМ»", 7, None),
}
_SAME = {"А": 35, "О": 35, "М": 35, "Х": 35, "Е": 32, "В": 30}

# ---------------- «в масть»: цифры номера совпали с моделью машины ----------------
_YEARS = re.compile(r"\((?:19|20)\d\d\)")


@lru_cache(maxsize=4096)
def car_digits(brand, model):
    """Какие цифры на номере подходят этой машине: 911 — Порше 911, 107 — «семёрке» ВАЗ-2107, 063 — AMG G 63, 005 — BMW X5."""
    out = set()
    if brand in ("ВАЗ", "Москвич", "ГАЗ", "ИЖ"):
        m = re.match(r"(\d{2})(\d{2})\b", model or "")
        if m and m[1] in ("21", "27"):
            out.add(m[0][1:])                             # 2107 → 107
    for t in re.findall(r"(?<![\d.])\d{1,3}(?![\d.]|\s*-е|-е)", _YEARS.sub("", model or "")):
        if int(t):
            out.add(t.zfill(3))
    return frozenset(out)


def _price_mid(t):
    return (t["p1"] + t["p2"]) / 2


def _models():
    """Цифры → самая дорогая машина каталога, которой они подходят."""
    best = {}
    for t in car_catalog.CATALOG:
        for d in car_digits(t["brand"], t["model"]):
            if d not in best or _price_mid(best[d]) < _price_mid(t):
                best[d] = t
    return best


MODELS = _models()
# короткие имена для подписи: «911 — под Porsche 911»
_NICK = {"600": "«шестисотый» Мерседес", "140": "«кабана» W140", "124": "«Волчок» W124", "911": "Porsche 911", "500": "S500 и G500", "063": "AMG 63", "300": "Крузак 300",
         "200": "Крузак 200", "034": "BMW E34 и Скайлайн R34", "039": "BMW E39", "038": "BMW E38", "046": "BMW E46", "080": "Супру A80", "035": "GT-R R35",
         "107": "«семёрку» ВАЗ-2107", "109": "«девятку» ВАЗ-2109", "106": "«шестёрку» ВАЗ-2106", "101": "«копейку» ВАЗ-2101", "110": "«десятку» ВАЗ-2110",
         "114": "«четырку» ВАЗ-2114", "108": "«восьмёрку» ВАЗ-2108", "105": "«пятёрку» ВАЗ-2105", "040": "Ferrari F40",
         "002": "BMW M2", "003": "BMW M3", "004": "BMW M4", "005": "BMW M5", "006": "Audi RS 6", "007": "«семёрку» BMW", "008": "Audi R8", "222": "W222", "100": "Крузак 100"}

_HOT = {"911": 10, "063": 8, "140": 6, "080": 6, "035": 6, "124": 5, "034": 5, "039": 4.5, "038": 4, "046": 4}     # за ними гоняются


@_tamed
def _model_mark(d):
    t = MODELS.get(d)
    if not t and d not in ("600", "500"):
        return None
    p = _price_mid(t) if t else 60_000_000
    x = _HOT.get(d) or (6 if p >= 90_000_000 else 5 if p >= 20_000_000 else 3.5 if p >= 6_000_000 else 2.2 if p >= 1_500_000 else 1.6)
    name = _NICK.get(d) or re.sub(r"\s*[(«].*", "", f"{t['brand']} {t['model']}")
    if int(d) < 10 or len(set(d)) == 1 or d.endswith("00"):
        if d not in _NICK:
            return None
        x = 1.5 if d.endswith("00") else 1.25             # и так дорогие цифры: надбавка поменьше
    return f"Цифры {d}: под {name}", x


@_tamed
def _digits(d):
    """Главное, чем хороши три цифры: (подпись, множитель) или None."""
    n = int(d)
    if d == "777":
        return "Три семёрки", 250
    if d == "001":
        return "Номер один", 180
    if d == "007":
        return "Агент 007", 110
    if len(set(d)) == 1:
        return {"5": ("Три пятёрки", 75), "8": ("Три восьмёрки", 80), "9": ("Три девятки", 85), "6": ("Число зверя", 70)}.get(
            d[0], ("Три одинаковые цифры", 65))
    if n < 10:
        return "Первая десятка", 28
    if n % 100 == 0:
        return ("Ровная сотка", 35) if n == 100 else ("Круглая сотня", 18)
    if d == "123":
        return "Раз, два, три", 25
    step = {int(d[1]) - int(d[0]), int(d[2]) - int(d[1])}
    if step in ({1}, {-1}):
        return "Лесенка", 9
    if d[0] == "0" and d[2] == "0":
        return "Ровный десяток", 8
    if d[0] == d[2]:
        return ("Зеркало через ноль", 7) if d[1] == "0" else ("Зеркальные цифры", 4.5)
    if len(set(d)) == 2:
        return ("Две семёрки", 2.5) if d.count("7") == 2 else ("Две одинаковые цифры", 1.5)
    if sum(map(int, d)) == 21:
        return "Очко: сумма 21", 2
    return None


@_tamed
def _letters(s):
    """Чем хороши три буквы (первая + две после цифр)."""
    if len(set(s)) == 1:
        return f"Три «{s[0]}»", _SAME.get(s[0], 25)
    if s in SERIES:
        return SERIES[s][:2]
    if s[1] == s[2]:
        return "Двойная буква", 1.8
    if s[0] == s[2]:
        return "Зеркальные буквы", 2
    if s[0] == s[1]:
        return "Две одинаковые буквы", 1.4
    return None


# ---------------- СССР ----------------
SERIES_USSR = {"ГАИ": ("Серия «ГАИ»", 30), "МУР": ("Серия «МУР»", 24), "МИР": ("Серия «МИР»", 20), "ЗИЛ": ("Серия «ЗИЛ»", 20),
               "ГАЗ": ("Серия «ГАЗ»: под Волгу", 14), "ВАЗ": ("Серия «ВАЗ»: под Жигули", 14), "УАЗ": ("Серия «УАЗ»", 12), "ЗАЗ": ("Серия «ЗАЗ»", 12),
               "МОС": ("Серия «МОС»", 9), "КОТ": ("Серия «КОТ»", 9), "ЛЕН": ("Серия «ЛЕН»", 9), "САМ": ("Серия «САМ»", 6), "ТОК": ("Серия «ТОК»", 6),
               "ДЕД": ("Серия «ДЕД»: дедова машина", 12), "УРА": ("Серия «УРА»", 12), "ПАР": ("Серия «ПАР»", 6), "КИТ": ("Серия «КИТ»", 8)}
_USSR_REG = ["МК", "МО", "МН", "МЕ", "ЛЕ", "ЛО", "ГО", "ТА", "СВ", "ВО", "РД", "КК", "СТ", "КЛ", "СО", "ЧБ", "КУ", "НБ", "ПЕ", "СА"]
USSR_CITY = {"Москва": ["МК", "МО", "МН"], "Санкт-Петербург": ["ЛЕ", "ЛО"], "Нижний Новгород": ["ГО"], "Казань": ["ТА"], "Екатеринбург": ["СВ"],
             "Воронеж": ["ВО"], "Ростов-на-Дону": ["РД"], "Краснодар": ["КК"], "Ставрополь": ["СТ"], "Сочи": ["СО"], "Калининград": ["КЛ"]}


@_tamed
def _digits_ussr(d):
    a, b = d[:2], d[2:]
    if d == "7777":
        return "Четыре семёрки", 350
    if d == "0001":
        return "Номер один", 260
    if d == "0007":
        return "Агент 007", 130
    if len(set(d)) == 1:
        return "Четыре одинаковые цифры", 180
    if d[:3] == "000":
        return "Первая десятка", 60
    if d in ("1234", "2345", "3456", "4567", "5678", "6789", "9876", "4321"):
        return "Лесенка", 60
    if d == "1961":
        return "1961: полёт Гагарина", 40
    if d == "1980":
        return "1980: Олимпиада", 30
    if d[1:] == "000" or (a != "00" and b == "00"):
        return "Ровный счёт", 24
    if a == b:
        return "Двойник", 16
    if a == b[::-1]:
        return "Зеркало", 14
    if a[0] == a[1] and b[0] == b[1]:
        return "Две пары", 12
    if a == "19" and 46 <= int(b) <= 91:
        return f"Год 19{b}", 5
    if a[0] == a[1] or b[0] == b[1]:
        return "Пара", 2.4
    return None


@_tamed
def _letters_ussr(s):
    if len(set(s)) == 1:
        return f"Три «{s[0]}»", 40
    if s in SERIES_USSR:
        return SERIES_USSR[s]
    if s[0] == s[2]:
        return "Зеркальные буквы", 2
    if s[1] == s[2] or s[0] == s[1]:
        return "Двойная буква", 1.6
    return None


# ---------------- Дубай ----------------
_UAE_POW = .557
_UAE_LEN = {5: None, **{n: (t, _mild(x, _UAE_POW)) for n, t, x in ((4, "Четыре цифры", 12), (3, "Трёхзначный", 130), (2, "Двузначный", 900),
                                                                   (1, "Однозначный: таких единицы", 6000))}}


def _tamed_uae(f):
    def g(*a):
        m = f(*a)
        return (m[0], _mild(m[1], _UAE_POW)) if m else None
    return g


@_tamed_uae
def _digits_uae(d):
    n = len(d)
    if n == 1:
        return ("Счастливая семёрка", 1.6) if d == "7" else ("Номер один", 2) if d == "1" else None
    if len(set(d)) == 1:
        return "Все цифры одинаковые", {2: 3, 3: 7, 4: 14, 5: 40}[n]
    if n >= 3 and {int(b) - int(a) for a, b in zip(d, d[1:])} in ({1}, {-1}):
        return "Лесенка", {3: 3, 4: 6, 5: 14}[n]
    if n >= 3 and d == d[::-1]:
        return "Зеркало", {3: 1.6, 4: 3, 5: 5}[n]
    if n >= 3 and set(d[1:]) == {"0"}:
        return "Ровный счёт", {3: 2.2, 4: 5, 5: 12}[n]
    if n >= 4 and len(set(d)) == 2:
        return "Всего две разные цифры", {4: 1.8, 5: 3}[n]
    return None


@_tamed_uae
def _letters_uae(s):
    if len(s) == 2:
        return f"Двойной код {s}", 2.5
    return ("Код A: самый первый", 1.8) if s == "A" else ("Код D: Дубай", 1.4) if s == "D" else None


# =====================================================================
# РАЗБОР И ОЦЕНКА
# =====================================================================
_RU = re.compile(rf"^([{L}])(\d{{3}})([{L}]{{2}}) (\d{{2,3}})$")
_USSR = re.compile(rf"^(\d\d)-(\d\d) ([{L_USSR}]{{3}})$")
_UAE = re.compile(r"^DXB ([A-Z]{1,2}) ([1-9]\d{0,4})$")


def parse(num):
    """Номер → {kind, l, d, reg} или None, если это не номер."""
    s = str(num or "")
    m = _RU.match(s)
    if m:
        return {"kind": "ru", "l": m[1] + m[3], "d": m[2], "reg": m[4]} if m[2] != "000" else None
    m = _USSR.match(s)
    if m:
        return {"kind": "ussr", "l": m[3], "d": m[1] + m[2], "reg": ""} if m[1] + m[2] != "0000" else None
    m = _UAE.match(s)
    if m:
        return {"kind": "uae", "l": m[1], "d": m[2], "reg": ""}
    return None


def make(kind, l, d, reg=""):
    if kind == "ru":
        return f"{l[0]}{d}{l[1:]} {reg}"
    return f"{d[:2]}-{d[2:]} {l}" if kind == "ussr" else f"DXB {l} {d}"


def tier_of(value):
    return max(n for n, low in enumerate(FROM) if value >= low)


def nice(v):
    """Цена, как её пишут на ценнике: 15 000, 270 000, 1 450 000."""
    v = max(0, int(v))
    if v < 1000:
        return int(round(v / 10) * 10)
    step = 10 ** (len(str(v)) - 2)
    return int(round(v / step) * step) if str(v)[0] != "1" else int(round(v / (step / 2)) * (step / 2))


def _marks(p):
    out = []
    if p["kind"] == "ru":
        out += [_digits(p["d"]), _model_mark(p["d"]), _letters(p["l"])]
        x = _REG_X.get(p["reg"])
        out.append((x[1], x[0]) if x else None)
        if p["reg"].zfill(3) == p["d"]:
            out.append(("Цифры как регион", SAME_REG))
    elif p["kind"] == "ussr":
        out += [_digits_ussr(p["d"]), _letters_ussr(p["l"])]
    else:
        out += [_UAE_LEN[len(p["d"])], _digits_uae(p["d"]), _letters_uae(p["l"])]
    return sorted((m for m in out if m), key=lambda m: m[1])


def _noise(num):
    """Одинаково хороших номеров не бывает: ±10%, у каждого номера своё."""
    return .9 + int(hashlib.md5(num.encode()).hexdigest()[:4], 16) / 65535 * .2


@lru_cache(maxsize=5000)
def _appraise(num):
    p = parse(num)
    if not p:
        return None
    marks, x = _marks(p), 1.0
    for _, k in marks:
        x *= k
    pure = KINDS[p["kind"]]["base"] * x
    tier = tier_of(pure)
    v = min(max(pure * _noise(num), FROM[tier]), FROM[tier + 1] - 1 if tier < TOP else VALUE_MAX)      # цена не выходит за свой рейтинг
    step = 10 if v < 100_000 else 100 if v < 1_000_000 else 1000
    return {"num": num, "kind": p["kind"], "value": int(v // step * step), "tier": tier, "marks": tuple(marks),
            "region": REGION.get(p["reg"], "") if p["kind"] == "ru" else "Советский номер" if p["kind"] == "ussr" else "ОАЭ, Дубай", "reg": p["reg"]}


def appraise(num):
    """Оценка: {num, kind, value, tier, marks: [(подпись, множитель) по возрастанию], region, reg}."""
    return _appraise(num)


def value_of(num):
    a = _appraise(num)
    return a["value"] if a else 0


def view(num, **extra):
    """То же для телефона."""
    a = _appraise(num)
    if not a:
        return None
    return {**a, "marks": [{"t": t, "x": x} for t, x in a["marks"]], "sell": dealer_price(num), **extra}


def dealer_price(num, cap=None):
    v = value_of(num)
    v = min(v, cap) if cap is not None else v
    return max(100, int(v * DEALER / 100) * 100)


# =====================================================================
# ШАНСЫ: все исходы, сложенные в классы
# =====================================================================
class Table:
    """Все номера одного вида, разложенные по классам «группа цифр × группа букв × группа регионов».
    Классы стоят по возрастанию цены, поэтому «не хуже блатного» — это просто хвост списка."""

    def __init__(self, kind):
        self.kind, base = kind, KINDS[kind]["base"]
        rows = []
        D, Ls = _groups(kind)
        for (dx, code), ds in D.items():
            for r_x, codes, w_r, same in _reg_groups(kind, code):
                for lx, ls in Ls.items():
                    rows.append((base * dx * lx * r_x * (SAME_REG if same else 1), ds["w"] * ls["w"] * w_r, ds["v"], ls["v"], codes))
        rows.sort(key=lambda r: r[0])
        self.value = [r[0] for r in rows]
        self.parts = [r[2:] for r in rows]
        self.cum = list(accumulate(r[1] for r in rows))
        self.money = list(accumulate(r[0] * r[1] for r in rows))
        self.start = [bisect_left(self.value, low) for low in FROM] + [len(rows)]

    def _upto(self, arr, i):
        return arr[i - 1] if i else 0.0

    def mean(self, tier):
        """Сколько в среднем стоит номер этого рейтинга."""
        a, b = self.start[tier], self.start[tier + 1]
        w = self._upto(self.cum, b) - self._upto(self.cum, a)
        return (self._upto(self.money, b) - self._upto(self.money, a)) / w if w > 0 else 0.0

    def has(self, tier):
        return self.start[tier] < self.start[tier + 1]

    def pick(self, rng, floor=0, ceil=None):
        """Случайный номер: не хуже floor и не лучше ceil."""
        lo = self._upto(self.cum, self.start[floor])
        hi = self._upto(self.cum, self.start[(TOP if ceil is None else ceil) + 1])
        if hi <= lo:
            return None
        i = min(len(self.cum) - 1, bisect_left(self.cum, lo + (hi - lo) * rng.random() * .999999999))
        ds, ls, codes = self.parts[i]
        reg = rng.choices([c for c, _ in codes], [w for _, w in codes])[0] if codes else ""
        return make(self.kind, _one(rng, ls), _one(rng, ds), reg)


def _one(rng, group):
    """Группа — список или правило, как получить её случайного представителя."""
    return group(rng) if callable(group) else group[int(rng.random() * len(group))]


@lru_cache(maxsize=None)
def _groups(kind):
    """Цифры и буквы, сложенные по множителю: {множитель: {"w": сколько их, "v": сами}}."""
    D, Ls = {}, {}

    def add(to, key, v, w=1.0):
        g = to.setdefault(key, {"w": 0.0, "v": []})
        g["w"] += w
        g["v"].append(v)
    mul = lambda *ms: _prod(m[1] for m in ms if m)
    if kind == "ru":
        codes = {c.zfill(3) for c in REGION}
        for n in range(1, 1000):
            d = f"{n:03d}"
            add(D, (mul(_digits(d), _model_mark(d)), d if d in codes else ""), d)
        for a in L:
            for b in L:
                for c in L:
                    if a + b + c not in BAD:
                        add(Ls, mul(_letters(a + b + c)), a + b + c)
    elif kind == "ussr":
        for n in range(1, 10_000):
            d = f"{n:04d}"
            add(D, (mul(_digits_ussr(d)), ""), d)
        # серия — это регион и буква; «говорящие» серии попадаются чаще, чем вышло бы по алфавиту
        for r in _USSR_REG:
            for c in L_USSR:
                add(Ls, mul(_letters_ussr(r + c)), r + c, 1.0)
        n = len(_USSR_REG) * len(L_USSR)
        for s in SERIES_USSR:
            add(Ls, mul(_letters_ussr(s)), s, n * .04 / len(SERIES_USSR))
        for c in L_USSR:
            add(Ls, mul(_letters_ussr(c * 3)), c * 3, n * .004 / len(L_USSR))
    else:
        for n in range(1, 6):
            own = {d for d in _uae_special(n) if _digits_uae(d)}
            for d in own:
                add(D, (mul(_UAE_LEN[n], _digits_uae(d)), ""), d)
            left = 9 * 10 ** (n - 1) - len(own)
            if left:                    # остальные — обычные: их десятки тысяч, хранить незачем
                D[(mul(_UAE_LEN[n]), f"обычные {n}")] = {"w": float(left), "v": _uae_plain(n)}
        for c in L_UAE:
            add(Ls, mul(_letters_uae(c)), c)
        for c in L_UAE:
            add(Ls, mul(_letters_uae(c * 2)), c * 2, .15)
    return D, Ls


def _uae_special(n):
    """Дубайские номера, в которых может быть рисунок: одинаковые цифры, пары, зеркала, лесенки."""
    if n <= 3:
        return [str(x) for x in range(10 ** (n - 1), 10 ** n)]
    out = {str(x) for x in (int("123456789"[i:i + n]) for i in range(10 - n))} | {"9876543210"[i:i + n] for i in range(11 - n)}
    for a in "0123456789":
        for b in "0123456789":
            out |= {"".join(b if m >> i & 1 else a for i in range(n)) for m in range(2 ** n)}
    half = (n + 1) // 2
    out |= {h + h[::-1][n % 2:] for h in map(str, range(10 ** (half - 1), 10 ** half))}
    return [d for d in out if d[0] != "0"]


def _uae_plain(n):
    def one(rng):
        while True:
            d = str(rng.randrange(10 ** (n - 1), 10 ** n))
            if not _digits_uae(d):
                return d
    return one


def _prod(xs):
    out = 1.0
    for x in xs:
        out *= x
    return out


def _reg_groups(kind, match):
    """Регионы по множителю: (множитель, [(код, вес)], общий вес, совпал ли с цифрами)."""
    if kind != "ru":
        return [(1.0, None, 1.0, False)]
    groups = {}
    for c, w in REG_W.items():
        same = c.zfill(3) == match
        g = groups.setdefault((_REG_X.get(c, (1.0,))[0], same), [])
        g.append((c, w))
    return [(x, codes, sum(w for _, w in codes), same) for (x, same), codes in groups.items()]


@lru_cache(maxsize=None)
def table(kind):
    return Table(kind)


def press(rng, city=None):
    """Один номер с пресса: рейтинг решают проценты."""
    return of_tier(rng, rng.choices(range(TOP + 1), DROP)[0], city)


def of_tier(rng, tier, city=None):
    """Случайный номер этого рейтинга: сначала — чей он, потом какой."""
    mix = KIND_MIX[tier]
    kind = rng.choices(list(mix), list(mix.values()))[0]
    num = table(kind).pick(rng, tier, tier)
    if kind == "ru" and city in CITY_CODES and rng.random() < HOME:
        p = parse(num)
        home = make("ru", p["l"], p["d"], rng.choice(CITY_CODES[city]))
        if appraise(home)["tier"] == tier:            # проценты обещаны игроку: местный регион не должен их менять
            num = home
    return num


def press_mean():
    """Сколько в среднем стоит напечатанный номер."""
    return sum(DROP[t] * sum(w * table(k).mean(t) for k, w in mix.items()) / sum(mix.values()) for t, mix in enumerate(KIND_MIX))


# =====================================================================
# ПЕРЕБИТЬ ЗНАК
# =====================================================================
MAX_HITS = 3                             # металл не железный: больше трёх раз один номер не перебить
HIT_K = 1.2                              # удар стоит на пятую часть дороже того, что в среднем прибавит


def cells(num):
    """Знаки, которые можно перебить: [(место в номере, что там сейчас, чем может стать)]."""
    p = parse(num)
    if not p:
        return []
    dig = "0123456789"
    if p["kind"] == "ru":
        s = p["l"][0] + p["d"] + p["l"][1:]
        return [(i, ch, L if i in (0, 4, 5) else dig) for i, ch in enumerate(s)]
    if p["kind"] == "ussr":
        return [(i, ch, dig if i < 4 else L_USSR) for i, ch in enumerate(p["d"] + p["l"])]
    return [(0, p["l"], [c * len(p["l"]) for c in L_UAE])] + [(i + 1, ch, dig) for i, ch in enumerate(p["d"])]


def with_cell(num, i, ch):
    """Номер с другим знаком на месте i (или None, если такого не бывает)."""
    p = parse(num)
    if p["kind"] == "ru":
        s = list(p["l"][0] + p["d"] + p["l"][1:])
        s[i] = ch
        l, d = s[0] + s[4] + s[5], "".join(s[1:4])
        if d == "000" or l in BAD:
            return None
        return make("ru", l, d, p["reg"])
    if p["kind"] == "ussr":
        s = list(p["d"] + p["l"])
        s[i] = ch
        d = "".join(s[:4])
        return make("ussr", "".join(s[4:]), d) if d != "0000" else None
    if i == 0:
        return make("uae", ch, p["d"])
    d = p["d"][:i - 1] + ch + p["d"][i:]
    return make("uae", p["l"], d) if d[0] != "0" else None


def outcomes(num, i):
    """Чем может стать номер, если перебить знак i. Все исходы равновероятны."""
    now, letters = next((c, s) for k, c, s in cells(num) if k == i)
    return [w for w in (with_cell(num, i, ch) for ch in letters if ch != now) if w]


@lru_cache(maxsize=300)
def hits(num):
    """Что будет, если перебить каждый из знаков: цена удара, лучший исход и его шанс."""
    v, out = value_of(num), []
    for i, ch, _ in cells(num):
        res = sorted(outcomes(num, i), key=value_of)
        vals = [value_of(r) for r in res]
        mean = sum(vals) / len(vals)
        cost = max(1_000, v * .02, (mean - v) * HIT_K)
        top = max(vals)
        out.append({"i": i, "ch": ch, "cost": nice(cost), "best": res[-1], "best_value": top, "best_tier": appraise(res[-1])["tier"],
                    "n": len(vals), "up": sum(1 for x in vals if x > v)})
    return tuple(out)


# =====================================================================
# НОМЕР НА МАШИНЕ
# =====================================================================
SOVIET = {"ВАЗ", "ГАЗ", "УАЗ", "Москвич", "ЗАЗ", "ЗИЛ", "ЗИС", "ИЖ"}


def is_soviet(brand, year):
    return brand in SOVIET and int(year or 0) <= 1992


def match(num, brand, model, year=None):
    """Номер в масть этой машине? Возвращает, чем именно, или None."""
    p = parse(num)
    if not p:
        return None
    name = f"{brand or ''} {model or ''}"
    if p["kind"] == "ussr":
        if is_soviet(brand, year):
            return f"год выпуска 19{p['d'][2:]}" if p["d"] == str(year) else "чёрные номера на советской машине"
        return None
    if p["kind"] == "uae":
        return "дубайский номер на люксовой машине" if re.search(_LUX, name) else None
    if p["d"] in car_digits(brand, model):
        return f"цифры {p['d']} как у модели"
    s = SERIES.get(p["l"])
    if s and s[2] and re.search(s[2], name):
        return f"буквы «{p['l']}» под марку"
    return None


def car_bonus(num, base, brand, model, year=None, cap=None):
    """На сколько дороже возьмут машину с этим номером: (сколько ₽, чем в масть или None, упёрлись ли в потолок)."""
    a = _appraise(num) if num else None
    if not a or a["tier"] < 1:
        return 0, None, False
    why = match(num, brand, model, year)
    v = min(a["value"], cap) if cap is not None else a["value"]
    want = v * (CAR_K_MATCH if why else CAR_K)
    top = max(0, int(base or 0)) * (CAR_CAP_RETRO if a["kind"] == "ussr" and why else CAR_CAP)
    return int(round(min(want, top) / 100) * 100), why, want > top


def suits(num, n=4):
    """К каким машинам номер в масть — для подсказки. Сначала самые доступные из тех, что заберут его полную цену."""
    p = parse(num)
    if not p:
        return []
    if p["kind"] == "ussr":
        return ["ВАЗ, ГАЗ, Москвич и другие советские до 1992 года"]
    if p["kind"] == "uae":
        return ["Rolls-Royce, Ferrari, Lamborghini, Bentley и другой люкс"]
    names, s = [], SERIES.get(p["l"])
    for t in car_catalog.CATALOG:
        name = f"{t['brand']} {t['model']}"
        if p["d"] in car_digits(t["brand"], t["model"]) or (s and s[2] and re.search(s[2], name)):
            names.append((_price_mid(t), name))
    need = value_of(num) * CAR_K_MATCH / CAR_CAP
    names.sort(key=lambda x: (x[0] < need, x[0] if x[0] >= need else -x[0]))
    return [x for _, x in names[:n]]


# Номера машин на авторынке: почти все обычные, но изредка продавец не знает, что у него на бампере.
_FIND = [(4, .0004), (3, .0030), (2, .0150), (1, .0600)]


@lru_cache(maxsize=6000)
def of_car(car_id, city=None, brand=None, year=None):
    """Номер, с которым машина стоит на рынке. Всегда один и тот же для этого объявления."""
    rng = random.Random(f"plate:{car_id}")
    u, tier, acc = rng.random(), 0, 0.0
    for t, chance in _FIND:
        acc += chance
        if u < acc:
            tier = t
            break
    if is_soviet(brand, year) and rng.random() < .14:
        num = table("ussr").pick(rng, min(tier, 3), min(tier, 3))
        p = parse(num)
        if tier == 0 and city in USSR_CITY:
            num = make("ussr", rng.choice(USSR_CITY[city]) + p["l"][2], p["d"])
        return num
    num = table("ru").pick(rng, tier, tier)
    p = parse(num)
    if p["reg"].zfill(3) != p["d"] and rng.random() < .8:
        num = make("ru", p["l"], p["d"], rng.choice(CITY_CODES.get(city) or CITY_CODES["Москва"]))
    return num


# =====================================================================
# АЛЬБОМ
# =====================================================================
WORDS = ["КОТ", "ВОР", "ХАМ", "КУМ", "МУР", "УРА", "СТО", "КВН", "ВАХ", "КЕК", "МАХ", "ТОР"]
SETS = [
    {"id": "cities", "icon": "📍", "title": "Вся страна", "sub": "Номер из региона каждого города игры", "money": 25_000, "xp": 100,
     "items": [(f"c:{c}", c) for c in ("Москва", "Санкт-Петербург", "Нижний Новгород", "Казань", "Екатеринбург", "Воронеж", "Ростов-на-Дону", "Краснодар",
                                      "Ставрополь", "Калининград")]},
    {"id": "tens", "icon": "🔟", "title": "Ровные десятки", "sub": "010, 020 и так до 090", "money": 50_000, "xp": 150,
     "items": [(f"d:0{i}0", f"0{i}0") for i in range(1, 10)]},
    {"id": "ladder", "icon": "🪜", "title": "Лесенка", "sub": "Цифры по порядку", "money": 60_000, "xp": 150,
     "items": [(f"d:{a}", a) for a in ("123", "234", "345", "456", "567", "678", "789")]},
    {"id": "models", "icon": "🚘", "title": "В масть", "sub": "Цифры, как у легендарных машин", "money": 75_000, "xp": 200,
     "items": [(f"d:{a}", a) for a in ("911", "140", "124", "600", "063", "034", "080", "107")]},
    {"id": "hundreds", "icon": "💯", "title": "Все сотни", "sub": "100, 200 и до 900", "money": 100_000, "xp": 250,
     "items": [(f"d:{i}00", f"{i}00") for i in range(1, 10)]},
    {"id": "words", "icon": "🔤", "title": "Говорящие", "sub": "Серии, которые читаются словом", "money": 125_000, "xp": 300,
     "items": [(f"l:{w}", w) for w in WORDS]},
    {"id": "ten", "icon": "🥇", "title": "Первая десятка", "sub": "От 001 до 009", "money": 200_000, "xp": 400,
     "items": [(f"d:00{i}", f"00{i}") for i in range(1, 10)]},
    {"id": "same", "icon": "🎰", "title": "Три одинаковые", "sub": "От 111 до 999", "money": 300_000, "xp": 500,
     "items": [(f"d:{i}{i}{i}", str(i) * 3) for i in range(1, 10)]},
    {"id": "abc", "icon": "👑", "title": "Именные серии", "sub": "Три одинаковые буквы, все двенадцать", "money": 500_000, "xp": 700,
     "items": [(f"l:{c * 3}", c * 3) for c in L]},
    {"id": "dubai", "icon": "🏝️", "title": "Дубай", "sub": "От пяти цифр до одной", "money": 750_000, "xp": 1000,
     "items": [(f"u:{n}", "1" * n if n > 1 else "7") for n in (5, 4, 3, 2, 1)]},
]
SET_BY_ID = {s["id"]: s for s in SETS}
_ALL_MARKS = {k for s in SETS for k, _ in s["items"]}
_CITY_OF_REGION = {}
for _city, _r in CITY_REG.items():
    _CITY_OF_REGION.setdefault(_r, _city)


def album_marks(num):
    """Какие клетки альбома закрывает номер."""
    p = parse(num)
    if not p:
        return []
    if p["kind"] == "ru":
        got = [f"d:{p['d']}", f"l:{p['l']}", f"c:{_CITY_OF_REGION.get(REGION.get(p['reg']), '')}"]
    elif p["kind"] == "uae":
        got = [f"u:{len(p['d'])}"]
    else:
        got = []
    return [k for k in got if k in _ALL_MARKS]


# =====================================================================
# СТАРЫЕ УРОВНИ: статус, «Шестисотый», достижения считали по пяти ступеням
# =====================================================================
_OLD = {0: 0, 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 4}


def old_tier(num):
    """0 обычный … 3 блатной, 4 легендарный — как считалось до номерного рынка (никто не должен потерять статус)."""
    a = _appraise(num) if num else None
    if not a:
        return 0
    was = 0
    p = parse(num)
    if p["kind"] == "ru":
        if p["d"] == "001" and len(set(p["l"])) == 1:
            was = 4
        elif p["l"] in ("АМР", "ЕКХ", "ООО", "ВОР", "ННН", "ХХХ"):
            was = 3
        elif len(set(p["l"])) == 1:
            was = 2
        elif len(set(p["d"])) == 1:
            was = 1
    return max(was, _OLD[a["tier"]])


def city_of(num):
    p = parse(num)
    return _CITY_OF_REGION.get(REGION.get(p["reg"])) if p and p["kind"] == "ru" else None


assert set(CITY_REG) == set(world.CITIES)
